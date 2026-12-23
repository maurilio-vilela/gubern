# 55 — Control Plane remoto: enrollment, lease, heartbeat e reconnect (GUB-016 Fatia 1)

- **Estado:** desenho aceito (ADR-0041); Fatia 2a ([ADR-0042](adr/ADR-0042-control-plane-event-stream.md)),
  lock de processo ([ADR-0052](adr/ADR-0052-control-plane-process-lock.md)), **Fatia 2b**
  (identidade do worker, replay no ledger, autenticação por requisição assinada e compatibilidade
  worker × lease) e **Fatia 3 em loopback** ([ADR-0057](adr/ADR-0057-control-plane-loopback-http-and-spool.md):
  servidor `node:http` em `127.0.0.1:0` sob lock ADR-0052, rotas v1 do §9, cliente com spool
  durável e prova e2e com worker fake em outro processo; **implementação aprovada pelo operador
  em 2026-12-22**) entregues sem exposição de rede. Fatia 4 (`firmvs`/porta fixa/TLS/DNS/rede)
  segue `PENDENTE DE APROVAÇÃO HUMANA`.
- **ADR:** [ADR-0041](adr/ADR-0041-remote-control-plane.md)
- **Base:** fencing por identidade persistida ([ADR-0027](adr/ADR-0027-durable-local-dispatch-recovery.md),
  [docs/37](37-durable-local-dispatch-recovery.md)), retry explícito
  ([ADR-0028](adr/ADR-0028-runtime-retry-after-interrupted.md)), identidade de efeitos e
  reconciliação v2 ([ADR-0029](adr/ADR-0029-worker-effect-identity.md), [docs/39](39-worker-effect-identity.md)),
  retry automático ([ADR-0030](adr/ADR-0030-runtime-automatic-retry.md)), runtime do dono
  ([ADR-0039](adr/ADR-0039-owner-subscription-runtime.md)), grants duráveis e assinatura Ed25519
  ([ADR-0040](adr/ADR-0040-durable-grants-approver-proof.md), [docs/54](54-durable-grants-and-vault.md)).
  Metas: [docs/07](07-implementation-roadmap.md) Fase 5 e [docs/10](10-implementation-plan.md) P5.

## 1. Problema

Hoje o GUBERN é um processo de CLI que despacha e espera: o worker é filho do processo, a
sessão morre com ele e a recuperação é `recover` + `retry` manuais. O runtime do dono já roda num
VPS (`docs/53`), mas é disparado por quem está logado nele. Falta um control plane (CP) que:

1. distribua uma tentativa a um worker remoto autenticado e compatível;
2. saiba, com regra explícita, quando uma tentativa deixou de ser do worker (lease);
3. aceite queda de rede e reinício de qualquer lado sem duplicar efeito nem perder estado;
4. nunca deixe um evento tardio alterar um estado terminal.

Critério de aceite do backlog: **tarefa distribuída retoma com segurança**. Da P5: o CP reinicia
sem perder workflow e só distribui a workers com workspace, capacidade e autorização compatíveis.

## 2. Escopo

**Dentro desta fatia:** topologia, identidades, enrollment, autenticação de requisição, registro
de workers, lease e fencing, heartbeat, entrega de eventos, reconnect/resume, reinício do CP,
API versionada, matriz de falhas, matriz de aceite e Definition of Ready das fatias seguintes.

**Fora:** código; abrir porta, DNS, TLS ou host público (cada um exige aprovação do dono para a
ação exata); console web; workflow engine externo; transferência de código além do contrato da
seção 8; conectores e OAuth; distribuição para mais de um CP; mudanças em `src/cli.ts`.

## 3. Topologia e decisões estruturais

- **Um CP autoritativo, monólito modular** ([docs/01](01-architecture.md) §5). Ele é o único
  escritor do estado de tarefas, sessões, leases, Event Ledger e grants. Workers nunca escrevem
  esse estado; só pedem, e o CP decide.
- **Workers discam para o CP** (canal de saída, P5). O host do worker não abre porta de entrada.
  O CP expõe uma API de workers separada da API de operador; as duas nunca compartilham
  credencial nem rota.
- **Transporte:** HTTPS com requisição/resposta e long-poll para pedir trabalho. Atravessa proxy
  e firewall, e cada chamada é idempotente ou cercada por fencing. WebSocket fica para quando a
  latência do long-poll for um problema medido.
- **Persistência na primeira implementação:** os primitivos duráveis em arquivo que já existem
  (registros privados com fsync, locks `wx`, Event Ledger com cadeia de hash), com um único
  processo de CP. **Temporal e PostgreSQL ([docs/10](10-implementation-plan.md)) ficam adiados**
  até haver mais de um CP ou volume que os justifique. O estado do CP fica atrás de interfaces
  (`LeaseStore`, `WorkerRegistry`) para que a troca não mude o contrato da API. Justificativa: os
  primitivos atuais já têm replay, fencing e testes de caos; um motor de workflow agora traria
  infraestrutura e uma segunda fonte de verdade antes de existir carga.
- **Relógio:** prazos de lease são do relógio do CP. O worker recebe **durações** (TTL relativo)
  e as mede no seu relógio monotônico a partir do envio da requisição, nunca por timestamp
  absoluto. Isso dispensa sincronia de relógios.

## 4. Identidades e enrollment

| Identidade | Material | Onde fica |
|---|---|---|
| Worker | par Ed25519 gerado no host do worker | chave privada só no host (`0600`, usuário do worker); pública no registro do CP |
| Aprovador humano | par Ed25519 do ADR-0040 | chave privada com o humano; registro de aprovadores fora do alcance de agentes |
| CP | certificado TLS do endpoint | terminação TLS do CP |

**Fluxo de enrollment (mudança de controle de acesso → aprovação humana exata):**

1. O dono emite um **convite de enrollment**: `worker_id`, `authority_domain`, workspaces
   permitidos, perfis de runtime permitidos, `max_concurrent_leases`, `expires_at` (≤ 15 min) e
   `nonce`. O convite é **assinado** com a chave de aprovador (mesmo esquema do ADR-0040, com
   contexto `gubern.worker-enrollment.v1:`).
2. No host do worker, o operador gera o par de chaves e envia ao CP: convite assinado, chave
   pública e uma prova de posse (assinatura do `nonce` com a chave nova).
3. O CP verifica a assinatura do aprovador, a janela, o uso único do `nonce`, a prova de posse e
   grava `worker.enrolled` no Event Ledger. O que vale é o que o **convite** concede; nada que o
   worker declarar sobre si amplia isso.
4. Revogação: `worker.revoked` no ledger (qualquer operador; revogar só reduz acesso). A revogação
   expira imediatamente todos os leases do worker (seção 6.4).
5. Rotação de chave: requisição assinada pela chave atual com a nova chave pública e prova de
   posse da nova; grava `worker.key_rotated`. Chave comprometida → revogar, não rotacionar.

O registro de workers é derivado por replay do ledger, como os grants (ADR-0040): um
`worker.enrolled` sem assinatura válida de aprovador é rejeitado no replay.

## 5. Autenticação das requisições do worker

Cada requisição é assinada pela chave do worker sobre uma forma canônica:

```text
gubern.worker-request.v1
<método>\n<caminho>\n<sha256 do corpo>\n<worker_id>\n<key_id>\n<timestamp do worker>\n<nonce>
```

- O CP rejeita assinatura inválida, chave desconhecida ou revogada, `nonce` repetido dentro da
  janela e timestamp fora de ±120 s do relógio do CP. A janela de replay vem do timestamp; o
  cache de `nonce` cobre a janela.
- Sem bearer token: um token vazado permitiria se passar pelo worker. A assinatura por requisição
  vale independente de onde o TLS termina. mTLS é alternativa equivalente se a infraestrutura
  pedir; não substitui a autorização da seção 6.
- Limites: corpo ≤ 1 MiB, lote de eventos ≤ 256 frames, taxa por worker; excesso → 413/429 sem
  efeito.
- Toda decisão de autorização (workspace, domínio, perfil, lease) é do CP, a cada chamada.

## 6. Lease, fencing e heartbeat

### 6.1 Concessão

`POST /v1/leases:acquire` (long-poll ≤ 25 s) devolve no máximo uma tentativa compatível com o
worker. **Compatível** significa, todos verificados no CP:

- tarefa `queued` e elegível no scheduler, sem lease vivo e sem execução local em curso;
- `workspace_id` e `authority_domain` dentro do convite do worker; um worker de `gubern_owner`
  nunca recebe tarefa de tenant/produto, e vice-versa (ADR-0039);
- perfil de runtime da tarefa entre os perfis do convite e com protocolo suportado;
- orçamento e quota (GUB-014, `OwnerQuotaGate`) liberados;
- `max_concurrent_leases` do worker respeitado.

O lease carrega: `lease_id` (UUID), `fence` (inteiro estritamente crescente por tarefa,
persistido antes da resposta), `session_id`, `dispatch_id`, `attempt_number`, `effect_scope`
(mesmos significados de ADR-0027/0029), o request `gubern.runtime.v2` da tentativa, `ttl_ms` e
`heartbeat_interval_ms` (= `ttl_ms`/3). Valores iniciais: TTL 30 s, intervalo 10 s.

A sessão é criada pelo CP no momento da concessão, com o mesmo registro v4 de hoje e o campo
novo `lease_id`/`fence`. Concessão e criação da sessão são uma única escrita fenceada: se o CP
cair entre as duas, o replay vê um lease sem sessão e o expira (seção 7).

### 6.2 Fencing

Toda chamada do worker sobre um lease envia `lease_id` e `fence`. O CP só aceita se o par é o do
lease vivo da sessão e o estado da sessão não é final; senão responde `409 fenced` e não grava
nada. É o mesmo fence por identidade persistida do ADR-0027, sem PID. Uma tentativa nova recebe
`fence` maior; o worker antigo é recusado em qualquer escrita, inclusive no resultado.

### 6.3 Heartbeat

`POST /v1/leases/{id}:heartbeat` com `fence`, maior sequência de evento já gravada localmente e
estado resumido. O CP renova o prazo e responde o próximo TTL, além de `cancel_requested` se o
operador cancelou. Heartbeat não carrega eventos; eventos têm rota própria.

### 6.4 Expiração e autoencerramento do worker

Expirar um lease **não prova** que o processo parou: pode ser só partição de rede. Por isso:

- **Autoencerramento (fail-stop) do worker:** se o worker não renovar até `ttl_ms − margem`
  (margem = `heartbeat_interval_ms`), contado no relógio monotônico desde o envio do último
  heartbeat aceito, ele encerra o runtime (SIGTERM → SIGKILL no grupo, como o sandbox já faz) e
  para de produzir efeitos.
- **Carência no CP:** o CP só declara a sessão `interrupted` (motivo `lease_expired`) depois de
  `ttl_ms + carência`, com carência ≥ 2 × intervalo. Com o autoencerramento, isso dá uma garantia
  **operacional**: o worker para antes do CP considerar a tentativa perdida, desde que o relógio
  do host funcione e o processo do worker esteja vivo para se encerrar.
- **Honestidade:** se o host congelar (suspensão, pausa de VM), o autoencerramento atrasa. Para
  perfis v1 o retry continua exigindo as duas confirmações humanas do ADR-0028. Para perfis v2, a
  reconciliação pelo journal do worker (ADR-0029) decide os efeitos; o retry automático só segue
  a política do ADR-0030.
- `interrupted` por lease é terminal para a sessão, igual ao ADR-0027. A tarefa continua `queued`.

## 7. Eventos, reconnect/resume e reinício do CP

### 7.1 Entrega de eventos

O worker grava cada frame NDJSON do runtime num spool local durável (append + fsync) com
`seq` crescente por sessão, antes de enviar. `POST /v1/leases/{id}/events` manda lotes; o CP grava
de forma idempotente por `(session_id, seq)` e responde o maior `seq` contíguo gravado. O worker
reenvia a partir daí. Entrega pelo menos uma vez + deduplicação = cada frame registrado uma vez.
Um `seq` já gravado com conteúdo diferente → `409 conflict` e a sessão vai para revisão humana
(nunca se sobrescreve).

### 7.2 Reconnect/resume (dentro do lease)

Queda de rede ou reinício do processo do worker, com o lease ainda vivo:

1. o worker relê o spool e o journal de efeitos;
2. `GET /v1/leases/{id}` (assinado) devolve estado do lease, `fence` e maior `seq` gravado;
3. se o lease segue vivo com o mesmo `fence`, o worker reenvia os frames faltantes e volta ao
   heartbeat; se o processo do runtime morreu junto, o worker relata o fim como falha da tentativa
   (nunca relança o runtime sob o mesmo lease) e o caminho é o retry normal;
4. se o CP responde `fenced`/expirado, o worker não executa mais nada daquele lease, envia os
   frames restantes como **tardios** (seção 7.3) e apaga o spool só após o ACK.

Retomar o **processo** do runtime depois de perdido não é suportado: o que se retoma é o fluxo de
eventos e a decisão sobre efeitos, nunca a execução.

### 7.3 Eventos tardios

Frames de um lease já fenceado são aceitos só como auditoria (`task.runtime.late_events` no
ledger, com contagem e hash), sem tocar a sessão terminal. Isso mantém a regra do ADR-0027: nada
tardio muda um terminal.

### 7.4 Reinício do CP

Leases, sessões e o registro de workers são duráveis. No boot, o CP reconstrói o estado e
**mantém os prazos persistidos**, com um acréscimo único de `ttl_ms` em todos os leases vivos
(o worker pode ter falhado o heartbeat enquanto o CP estava fora). Workers reconectam pela seção
7.2. Leases sem sessão correspondente (queda entre as escritas) são expirados. Nenhum trabalho
se perde e nenhuma tentativa é duplicada: o `fence` só cresce.

## 8. Resultado e artefatos

`POST /v1/leases/{id}:complete` envia o frame `result` (mesma forma do protocolo v2), uso
reportado e um **manifesto de artefatos**: o diff da worktree como bundle git com SHA-256, mais o
relatório de mudanças metadata-only (ADR-0013). O CP verifica hash e tamanho e grava o resultado
na sessão. Integração, gates e revisão continuam no CP (GUB-009/GUB-010); o worker nunca
integra, faz push ou mexe na tarefa. Transferência do bundle em pedaços e retenção ficam para a
fatia 4.

## 9. API de workers (v1)

| Rota | Efeito | Idempotência |
|---|---|---|
| `POST /v1/enroll` | registra worker com convite assinado | `nonce` de uso único |
| `POST /v1/leases:acquire` | concede no máximo um lease | `request_nonce`: repetir devolve o mesmo lease |
| `GET /v1/leases/{id}` | estado, `fence`, maior `seq` | leitura |
| `POST /v1/leases/{id}:heartbeat` | renova prazo | fenceado |
| `POST /v1/leases/{id}/events` | grava frames por `seq` | `(session_id, seq)` |
| `POST /v1/leases/{id}:complete` | grava resultado e manifesto | fenceado; repetir igual → mesmo resultado |
| `POST /v1/leases/{id}:release` | devolve sem executar (antes do primeiro efeito) | fenceado |
| `POST /v1/workers/{id}:rotate-key` | troca chave | assinado pela chave atual |

Erros fechados: `401` assinatura, `403` autorização, `404` lease de outro worker (não revela
existência), `409 fenced`/`conflict`, `413`, `429`. Respostas nunca incluem credenciais,
segredos de vault ou conteúdo de outros workspaces.

## 10. Fatias de implementação (Definition of Ready)

| Fatia | Entrega | Pré-requisitos e limites |
|---|---|---|
| 2a | **Entregue** ([ADR-0042](adr/ADR-0042-control-plane-event-stream.md)): `ControlPlaneLeaseStore` (`src/control-plane-leases.ts`: concessão, fence durável, renovação, expiração com carência, acréscimo no boot, cancelamento durável), `EventJournal`/`StreamRelay`/`StreamSubscriber` (`src/control-plane-events.ts`: `seq` gravado uma vez, conflito sem sobrescrita, `epoch` + anel com `resync`, fila limitada com janela de acks), validação de corpos (`src/control-plane-frames.ts`). Cobre A4-A8 com relógio injetado. | Só módulos novos; sem `src/cli.ts`; sem porta. |
| 2b | **Entregue** (implementação aprovada pelo operador em 2026-12-22, Frentes 218-AG..222-AG): convite de enrollment Ed25519 + prova de posse (`src/control-plane-enrollment.ts`), `WorkerRegistry` por replay do Event Ledger com revogação terminal e rotação de chave (`src/control-plane-worker-registry.ts`), autenticação por requisição assinada `gubern.worker-request.v1` com janela ±120 s e cache limitado de `nonce` (`src/control-plane-request-auth.ts`), compatibilidade worker × lease e expiração imediata de leases na revogação (`src/control-plane-worker-leases.ts` + métodos aditivos em `src/control-plane-leases.ts`), e suíte de caos/matriz (`test/control-plane-fatia2b-chaos.test.ts`). Cobre A1, A2, A3, A9, F7, F8, F9 e F12. | Só módulos novos; sem `src/cli.ts`; sem porta. |
| 3 | **Entregue — somente loopback** ([ADR-0057](adr/ADR-0057-control-plane-loopback-http-and-spool.md), implementação aprovada pelo operador em 2026-12-22, Frentes 223-AG..227-AG): servidor HTTP `node:http` em `127.0.0.1:0` condicionado ao lock ADR-0052 (`src/control-plane-http-server.ts`), rotas da API de workers v1 do §9 (`src/control-plane-api.ts`), cliente de worker com spool durável e reconexão idempotente (`src/control-plane-worker-client.ts`), e e2e multi-processo com worker fake cobrindo queda, reconnect, reinício do CP e eventos tardios (`test/control-plane-fatia3-e2e.test.ts`). | Biblioteca `node:http` registrada em ADR-0057; sem `0.0.0.0`/porta fixa/daemon; ligação em `src/commands/` adiada para AG-20 (após C9-18). |
| 4 | Worker do dono no `firmvs` falando com um CP no mesmo host (loopback), depois CP remoto. | Aprovação do dono para cada exposição de rede (porta, TLS, DNS, firewall); bundle de artefatos em pedaços. |

## 11. Matriz de falhas

| # | Falha | Comportamento esperado |
|---|---|---|
| F1 | Rede cai < TTL | Reconnect, reenvio por `seq`, mesma sessão. |
| F2 | Rede cai > TTL | Worker se autoencerra; CP declara `interrupted` após carência; retry pelas regras atuais. |
| F3 | Worker reinicia com lease vivo | Relê spool; runtime perdido → falha da tentativa; sem relançar sob o mesmo lease. |
| F4 | CP reinicia | Prazos mantidos + um TTL; workers reconectam; nenhum lease duplicado. |
| F5 | CP cai entre lease e sessão | Replay expira o lease órfão. |
| F6 | Worker antigo escreve depois de novo lease | `409 fenced`; só auditoria tardia. |
| F7 | Requisição repetida/replay | `nonce`/timestamp recusam; operações idempotentes devolvem o mesmo efeito. |
| F8 | Worker revogado no meio | Leases expirados na hora; próximas chamadas `401`. |
| F9 | Worker pede workspace fora do convite | Nunca recebe; tentativa de escrita `404`. |
| F10 | `seq` repetido com conteúdo diferente | `409 conflict`, revisão humana, nada sobrescrito. |
| F11 | Host congela além do TTL | Limite declarado; v1 exige confirmações humanas, v2 reconcilia pelo journal. |
| F12 | Ledger adulterado | CP não sobe/decide (fail-closed, como ADR-0040). |

## 12. Matriz de aceite das fatias 2–3

| # | Prova |
|---|---|
| A1 | **Provado (Fatia 2b):** `test/control-plane-enrollment.test.ts`, `test/control-plane-worker-registry.test.ts`, `test/control-plane-fatia2b-chaos.test.ts` — convite sem assinatura válida, contexto trocado, TTL > 15 min, expirado, aprovador revogado ou `nonce` reutilizado não registra worker; `worker.enrolled` injetado é rejeitado no replay. |
| A2 | **Provado (Fatia 2b):** `test/control-plane-request-auth.test.ts`, `test/control-plane-fatia2b-chaos.test.ts` — requisição com assinatura inválida, chave rotacionada/revogada, `nonce` repetido, cache saturado ou timestamp fora de ±120 s não tem efeito e não envenena o cache. |
| A3 | **Provado (Fatia 2b):** `test/control-plane-worker-leases.test.ts`, `test/control-plane-fatia2b-chaos.test.ts` — lease só para worker compatível (matriz 3×3 de domínios, workspace, perfil, protocolo, `OwnerQuotaGate`/orçamento, concorrência serializada); `gubern_owner`, `tenant` e `product_master` nunca se cruzam. |
| A4 | **Provado (Fatia 2a):** `fence` estritamente crescente e persistido antes da resposta; escrita com `fence` velho → `409` sem efeito. |
| A5 | **Provado (Fatia 2a):** sem heartbeat: worker para antes de `ttl − margem`; CP declara `interrupted` só após `ttl + carência`. |
| A6 | **Provado (Fatia 2a + e2e Fatia 3):** `test/control-plane-worker-client.test.ts`, `test/control-plane-fatia3-e2e.test.ts` — reconnect dentro do TTL reenvia só o que falta; cada `seq` gravado uma vez mesmo após crash do worker em subprocesso. |
| A7 | **Provado (Fatia 2a + e2e Fatia 3):** `test/control-plane-fatia3-e2e.test.ts` — reinício do CP em nova porta efêmera preserva leases e sessões e acrescenta um TTL uma vez por `bootId`; reinício entre lease e sessão expira o órfão. |
| A8 | **Provado (Fatia 2a + e2e Fatia 3):** `test/control-plane-api.test.ts`, `test/control-plane-fatia3-e2e.test.ts` — evento tardio de subprocesso em lease terminal vira auditoria `task.runtime.late_events` no Event Ledger e não altera lease nem journal. |
| A9 | **Provado (Fatia 2b + e2e Fatia 3):** `test/control-plane-worker-leases.test.ts`, `test/control-plane-fatia2b-chaos.test.ts`, `test/control-plane-fatia3-e2e.test.ts` — revogação de worker expira seus leases imediatamente em disco, bloqueia próximas requisições assinadas com `401` e preserva `last_fence` crescente após reinício. |
| A10 | **Provado na API v1 (Fatia 3); bundle em pedaços na Fatia 4:** `test/control-plane-api.test.ts` recusa `400 artifact_hash_mismatch` quando o verificador de artefato diverge sem completar o lease nem transicionar a tarefa. |

## 13. Riscos e decisões em aberto

- **Exposição do CP:** fatia 4 decide onde o CP roda e como fica acessível; cada passo de rede
  precisa de aprovação do dono.
- **Garantia operacional, não absoluta:** o autoencerramento depende do host funcionar; a
  reconciliação de efeitos (v2) é a proteção de fundo.
- **Escala:** arquivo + processo único limita a um CP; a troca para banco/motor de workflow muda
  a implementação das interfaces, não a API.
  A guarda de instância única (lock de processo publicado completo, roubo só com dono morto
  comprovado, recusa estável ao segundo processo) está implementada nas Fases 1–2 e como
  pré-condição do núcleo pelo [ADR-0052](adr/ADR-0052-control-plane-process-lock.md)
  (implementação aprovada pelo operador em 2026-12-17, gate GUB-016: `src/control-plane-lock.ts` e
  guarda `processLock` em leases/journal); o servidor HTTP da Fatia 3 segue pendente de aprovação.
- **Chave do worker no host:** comprometimento do host = comprometimento do worker; mitigação é
  revogação rápida e escopo mínimo no convite.
