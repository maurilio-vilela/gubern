# 38 — Nova tentativa local após `interrupted`

> **Estado:** desenho e Definition of Ready fechados na Frente 5/13 pela ADR-0028; menor fatia
> implementada na Frente 6/13 sobre a base empilhada das PRs #29 (ADR-0027) e #30 (este desenho),
> sem integração automática dessas PRs. GUB-005 permanece parcial: reconnect/resume, retry
> automático, idempotência de efeitos do worker e dispatch distribuído continuam fora do escopo.
> Registro da implementação na seção 12.

## 1. Resultado da menor fatia

Após a implementação, um operador poderá:

1. identificar uma Runtime Session v2/v3 em estado `interrupted` (já reconciliada por
   `runtime recover`);
2. confirmar explicitamente que o processo anterior terminou e que efeitos anteriores desconhecidos
   podem se repetir;
3. despachar **uma** nova tentativa com o mesmo `dispatch_id` e o mesmo `request_sha256`, criando
   uma nova sessão v3 ligada à anterior;
4. repetir o comando de retry ou o `runtime run` e obter replay da tentativa mais recente, sem nova
   sessão, sem novo probe/spawn e sem duplicar eventos;
5. em caso de nova interrupção, recuperar a tentativa mais recente e repetir o ciclo a partir dela.

A fatia prova singularidade do **dispatch de controle**: no máximo uma sessão nova e uma chamada ao
host por retry explícito de uma sessão anterior elegível. Ela não prova exactly-once de efeitos do
worker (seção 8).

## 2. Fronteiras e não objetivos

### Dentro do escopo

- Operação explícita `gubern runtime retry <session-id>` para sessão v2/v3 `interrupted` válida.
- Identidade de tentativa v3 (`attempt_id`, `attempt_number`, `retry_of_session_id`) e resolução da
  cadeia de tentativas de um `dispatch_id`.
- Replay idempotente do retry e de `runtime run` sobre a tentativa mais recente.
- Tratamento fail-closed de locks residuais, cadeia de ledger inválida, fingerprint divergente e
  linhagem inválida.
- Auditoria metadata-only da tentativa no namespace `runtime:v3:*`.
- Testes com worker fake local sem rede, incluindo subprocessos CLI separados em pelo menos um
  cenário de restart/replay.

### Fora do escopo

- Retry automático, backoff, contagem de tentativas configurável, fila de retry pelo scheduler ou
  qualquer despacho sem comando explícito do operador.
- Reconnect, resume de stdout, lease, heartbeat, daemon, supervisor ou worker remoto (GUB-016).
- Retry de sessões v1, de sessões não finais ou de terminais conhecidos (`succeeded`, `failed`,
  `cancelled` etc.). Falha conhecida segue o lifecycle/revisão de plano existentes.
- Troca de perfil, comando, limites, diretório de trabalho ou revisão do plano como “retry”.
- Mudanças no Task Envelope, nas transições do scheduler, nos perfis de runner, no sandbox ou no
  protocolo NDJSON `gubern.runtime.v1`.
- Limpeza automática de locks, invalidação por PID, sinais a processos, migração/reescrita de
  registros v1/v2 ou expurgo.
- Provider worker, rede, credenciais, OAuth, egress, billing, conectores, gateway autenticado,
  GUB-008, GUB-013 ou GUB-016.

## 3. Estado atual provado

Na base desta frente (PR #29, Frente 4/13):

- `runtime run` resolve um único `dispatch_id` por revisão; mais de uma sessão v2 com o mesmo
  `dispatch_id` é erro em `findRuntimeDispatch` (`src/runtime-adapter.ts`). Repetir `run` após
  `interrupted` repara o evento `recovered` e falha fechado sem novo dispatch.
- `runtime recover` exige `--confirm-process-stopped yes`, grava somente `interrupted` na sessão e
  não remove o lock de execução nem muda a tarefa (`docs/37` seção 5.2). A tarefa permanece
  `queued`; `eligible` significa apenas DAG satisfeito (`docs/37` seção 4.3).
- Os locks são não bloqueantes (`wx`/`0600`, diretórios `0700`): execução em
  `.gubern/runner-locks/<workspace>-<task>.lock` e mutação por sessão em
  `.gubern/runtime-locks/<session-id>.lock`. Resíduo bloqueia; nenhuma limpeza automática existe
  (ADR-0022/ADR-0024). A ordem execução → mutação é a única ordem de aquisição.
- O worker recebe o envelope limitado e o `session_id` da sessão; `dispatch_id`, tentativa e chave
  de efeitos não fazem parte do NDJSON (`docs/22`, `src/runtime-adapter.ts`).

## 4. Identidade de tentativa e Runtime Session v3

### 4.1 Campos novos

Somente sessões criadas por `runtime retry` usam `schema_version: 3`. Além de todos os campos
obrigatórios da v2 (`dispatch_id`, `request_sha256`, `limits`, status e combinações válidas), a v3
exige:

- `attempt_number`: inteiro `>= 2`. A sessão v2 anterior é a tentativa implícita `1`; cada retry
  soma 1 ao número da sessão anterior da cadeia.
- `retry_of_session_id`: `session_id` da sessão imediatamente anterior, que deve estar
  `interrupted`.
- `attempt_id`: SHA-256 minúsculo do objeto canônico
  `{domain: "gubern.runtime.attempt.v1", dispatch_id, retry_of_session_id, request_sha256}`, com a
  mesma canonicalização JSON de `docs/37` seção 4.1 (UTF-8 sem whitespace, chaves ordenadas
  recursivamente, arrays na ordem existente, números finitos representáveis em JSON). Vetores fixos
  são obrigatórios na implementação.

`dispatch_id` e `request_sha256` são herdados da sessão anterior e devem ser idênticos; o UUID da
sessão nova continua fora de todos os hashes. `schema_version: 3` não altera o wire:
`protocol` permanece `gubern.runtime.v1`.

### 4.2 Leitura e cadeia

- O leitor aceita v1, v2 e v3 estritamente (`additionalProperties: false`, combinações
  status/campos como na v2). Campos desconhecidos, `attempt_number < 2`, linhagem ausente ou
  timestamps contraditórios falham fechados. Nenhum comando reescreve registros v1/v2.
- Uma cadeia de tentativas para um `dispatch_id` é válida somente se: começa em exatamente uma
  sessão v2 (tentativa implícita 1); cada v3 aponta `retry_of_session_id` para a sessão imediatamente
  anterior da mesma cadeia; `attempt_number` incrementa exatamente 1 por elo; `dispatch_id` e
  `request_sha256` são constantes em toda a cadeia; e cada elo anterior está `interrupted` (um elo
  não final ou terminal conhecido só pode ser a ponta da cadeia).
- Duas sessões com o mesmo `retry_of_session_id`, dois `attempt_id` iguais com conteúdo divergente,
  elo ausente, ciclo, troca de fingerprint no meio da cadeia ou mais de uma v2 para o mesmo
  `dispatch_id` invalidam a resolução: falha fechada, sem sessão nova, sem probe e sem host, até
  inspeção manual.
- A tentativa mais recente é o elo de maior `attempt_number` da cadeia válida. Não existe
  arquivo-contador: o número deriva dos registros persistidos, relidos sob o lock de execução antes
  de criar a sessão nova.

### 4.3 Por que v3, e não estender a v2

A v2 foi validada sob a semântica “uma sessão por dispatch” (inclusive o erro de multiplicidade em
`findRuntimeDispatch`). Acrescentar campos opcionais reinterpretaria registros históricos; a v3
marca a forma nova sem tocar nos bytes v1/v2, no mesmo padrão aditivo da ADR-0027.

## 5. Operação `runtime retry`

### 5.1 Comando e confirmações

```text
gubern runtime retry <session-id> --profile <id> \
  --confirm-process-stopped yes --confirm-unknown-effects yes
```

- `<session-id>` é a sessão anterior elegível (`interrupted`), nunca a tarefa.
- `--profile` é obrigatório e deve produzir o mesmo `request_sha256` da sessão anterior; as regras
  atuais de validação de plano `queued`, elegibilidade, workspace/worktree gerenciado e limites
  aplicam-se antes de qualquer escrita.
- As duas flags aceitam somente o literal `yes`. `--confirm-process-stopped` declara que o operador
  verificou o término do processo anterior; `--confirm-unknown-effects` declara que o operador
  aceita repetir trabalho cujo efeito anterior é desconhecido. Ausência ou valor diferente aborta
  sem alterar sessão, ledger ou lock e sem chamar o host. Nenhuma confirmação é inferida de
  `runtime recover`, de PID, de timestamp ou de lock residual.
- Opções fora da lista fechada (`config`, `profile`, `confirm-process-stopped`,
  `confirm-unknown-effects`) são rejeitadas, no mesmo padrão de `runtime run`/`runtime recover`.

### 5.2 Ordem obrigatória

A resolução de replay ocorre antes de probe, locks de execução e host, como em `runtime run`:

1. validar flags literais, plano, DAG, workspace, worktree, perfil e limites;
2. ler estritamente a sessão anterior e resolver a cadeia do `dispatch_id`; cadeia inválida ou
   sessão anterior inelegível aborta sem escrita;
3. se já existe tentativa com `retry_of_session_id` igual à sessão anterior, é replay: retornar
   essa sessão, reparar somente eventos aplicáveis dela e não sondar nem chamar o host (seções
   5.3 e 7);
4. verificar a cadeia do ledger; cadeia inválida impede sessão, lock, probe e host;
5. verificar ausência de lock de mutação residual da sessão anterior (existência validada no mesmo
   padrão de `doctor`/`recovery plan`); resíduo aborta sem removê-lo;
6. adquirir o lock de execução por tarefa (não bloqueante; resíduo aborta sem removê-lo) e, sob o
   lock, reler a cadeia: a sessão anterior continua `interrupted` e ainda não existe tentativa
   dela; concorrente que perdeu observa a tentativa criada ou o erro de trabalho ativo;
7. sondar o sandbox; indisponibilidade libera o lock sem criar sessão nem chamar o worker;
8. derivar `attempt_id`/`attempt_number`, criar e sincronizar a sessão v3 `starting`;
9. acrescentar `task.runtime.session.started` pelo caminho estrito, sob o lock do ledger; falha
   impede o host, e a sessão v3 permanece como evidência `starting` (recuperável/retryable);
10. somente então chamar o host e finalizar sob o lock de mutação da sessão nova, com o fence da
    ADR-0027 comparando `session_id`, `dispatch_id`, `request_sha256` e estado não final.

A verificação do passo 5 é apenas leitura de existência/metadados: não adquire o lock de mutação da
sessão anterior e não inverte a ordem de aquisição. Um processo tardio da sessão anterior não pode
mutá-la (`interrupted` é fence terminal), logo a corrida não cria estado divergente; o lock de
execução serializa a criação entre processos GUBERN.

### 5.3 Casos

| Caso | Resultado exigido |
|---|---|
| Anterior v2/v3 `interrupted`, mesma cadeia, sem tentativa dela | Cria exatamente uma v3 e despacha uma vez |
| Tentativa dela já existe (qualquer estado) | Replay: retorna a tentativa, sem probe/spawn/sessão nova; repara eventos dela |
| Tentativa nova não final | Replay informa a sessão e a necessidade de `runtime recover <tentativa>` após confirmar o processo; nunca despacha outra |
| Anterior não final ou terminal conhecido ≠ `interrupted` | Falha fechada, sem escrita nem host |
| Anterior v1 (qualquer estado) | Falha fechada manual; sem migração inventada |
| Fingerprint divergente (perfil, comando, limites, envelope, diretório ou revisão) | Falha fechada; trocar o request exige nova decisão de dispatch/revisão, fora desta fatia |
| Cadeia inválida, elo duplicado/ausente ou fingerprint não constante | Falha fechada manual |
| Confirmação ausente ou ≠ `yes` | Falha fechada, sem escrita nem host |
| Lock de execução ou de mutação da anterior residual | Falha fechada; lock permanece para inspeção manual |
| Cadeia do ledger inválida antes da criação | Falha fechada antes de sessão/probe/host |
| Falha do append `started` após a v3 persistida | Host não é chamado; sessão `starting` permanece e o replay do retry repara o evento |

## 6. Interação com `runtime run`

`runtime run` continua sem poder retryar implicitamente:

- sem tentativa além da v2 inicial: comportamento atual (replay da v2; `interrupted` instrui
  `runtime recover`/`runtime retry`, nunca despacha);
- com cadeia válida e tentativas v3: `run` resolve a cadeia, relata a tentativa mais recente e
  repara somente os eventos dela, sem probe nem host — inclusive se a mais recente estiver
  `interrupted`, caso em que aponta `runtime retry <sessão-mais-recente>` com as duas confirmações;
- cadeia inválida ou multiplicidade ilegítima: o erro atual de “mais de uma sessão” é substituído
  pela falha fechada de linhagem da seção 4.2, sem criar sessão nem chamar o host.

O helper durable de leitura (`runtime-session.ts`) e os caminhos de `finish`/`recover` passam a
tratar v3 com as mesmas invariantes da v2 (fence por sessão, `recover` somente de não final para
`interrupted`, replay sem regravação), rejeitando v1 como hoje. `runtime list`/`status` continuam
leitura de todos os registros persistidos, sem reescrever nada.

## 7. Auditoria

Eventos da tentativa v3 reutilizam os tipos atuais, com namespace novo por sessão:

| Evento | Idempotency key | Payload metadata-only adicional |
|---|---|---|
| `task.runtime.session.started` | `runtime:v3:start:<session-id>` | `attempt_id`, `attempt_number`, `retry_of_session_id` |
| `task.runtime.session.finished` | `runtime:v3:finish:<session-id>` | idem |
| `task.runtime.session.recovered` | `runtime:v3:recover:<session-id>` | idem |

Para as chaves `runtime:v3:*`, o Event Ledger aplica a mesma comparação estrita das chaves
`runtime:v2:*` (também `occurred_at`, `correlation_id`, `actor`, proveniência e payload); somente
`event_id`, `recorded_at`, `source_received_at`, sequência e hashes podem diferir no replay. Prefixos
históricos (`runtime:v2:*`, `task-transition:*`, `runtime:start:*`, `runtime:finish:*`) conservam a
comparação atual, e os replays da ADR-0025 permanecem verdes.

O evento `started` da tentativa nova, com a linhagem no payload, é a trilha do retry: não se cria um
tipo `session.retry_authorized` nesta fatia. Nenhum payload carrega objetivo, critérios, prompt,
summary, texto, paths do host, credenciais ou conteúdo do worker. Sessão anterior nunca é reaudita
como `finished`: `interrupted` emite somente `recovered`.

## 8. Efeitos do worker e limite de idempotência

| Garantia | Quem sustenta | Limite |
|---|---|---|
| No máximo uma sessão nova e um host por retry explícito da sessão anterior | Lock de execução + reconsulta sob o lock + replay por `retry_of_session_id` | Processos fora do GUBERN podem adulterar arquivos; fora do modelo de ameaça local |
| Sessão anterior `interrupted` imutável | Fence da ADR-0027 por lock de mutação | Lock residual exige inspeção manual |
| Efeitos do worker exactly-once/at-most-once | **Ninguém nesta fatia** | O NDJSON atual não entrega `dispatch_id`/attempt ao worker nem receipt de efeitos; a tentativa anterior pode ter efeitos desconhecidos e a nova pode repeti-los |

Consequentemente, o `--confirm-unknown-effects yes` não é burocracia: é a fronteira entre o que o
control plane prova e o que o operador aceita. Antes de qualquer retry automático ou de afirmar
retry seguro para workers efetivos, será exigido contrato de worker com identidade durable de
efeitos (ex.: chave estável por tentativa disponível ao worker e reconciliação de resultado), em
revisão de protocolo própria (ADR-0011 permanece vigente até lá). Este desenho não muda o NDJSON.

## 9. Definition of Ready para a Frente 6/13

| Item | Decisão pronta para implementação |
|---|---|
| Objetivo observável | Retry explícito de sessão `interrupted` cria exatamente uma tentativa v3 com o mesmo request; replay de `retry`/`run` não gera nova sessão/spawn/efeito; locks e incerteza falham fechados |
| Owner e workspace | GUBERN Core; workspace técnico local `gubern`; nenhum workspace de negócio/tenant é acessado |
| Dependências | Frente 4/13 integrada (ADR-0027/`docs/37`); ADR-0028/`docs/38`; ADR-0009, ADR-0011, ADR-0022, ADR-0024, ADR-0025 |
| Risco e autoridade | L1 local; cada retry exige duas declarações literais do operador. Nenhuma mudança de RBAC, grant, credencial, egress ou autoridade |
| Dados/caminhos permitidos | Código e testes do core; `.gubern/runtime-sessions`, `runtime-locks`, `runner-locks` e ledger somente em fixtures temporárias. Nenhum `.env`, sessão de CLI ou dado de cliente |
| Caminhos proibidos | Providers/redes, configurações privadas, worktrees de usuário, estados reais `.gubern`, lifecycle de negócio, integrações externas |
| Write set esperado | `src/runtime-adapter.ts`, `src/runtime-session.ts`, `src/cli.ts`, `src/event-ledger.ts`, `src/recovery-inspection.ts` (somente se v3 exigir), `contracts/runtime-session.schema.json`, testes focados (`runtime-recovery`, `runtime-restart`, `runtime-adapter`, `event-ledger`, `cli`) e documentos afetados (`docs/22`, `docs/37`, `docs/38`, backlog, handoff) |
| Write set excluído | `contracts/task-envelope.schema.json`, `contracts/runtime-protocol.schema.json`, transições de `src/task-scheduler.ts`, perfis de runner/sandbox, providers, conectores e APIs remotas |
| Runtime, budget e timeout | Node.js 22.16+ e `node:test`, sem provider, tokens ou custo de modelo; workers fake locais sem rede; timeouts determinísticos e cleanup obrigatórios |
| Conexões/grants/aprovações | Nenhuma conexão ou grant. Push/PR pelo fluxo normal; merge da Frente 4 é pré-requisito de base, não efeito desta fatia |
| Critérios e testes | Matriz da seção 10, `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes |
| Condição de parada | Entregar somente retry singular, identidade v3, replay da cadeia, fencing, locks fail-closed e auditoria v3. Não iniciar retry automático/reconnect, não alterar o NDJSON e não declarar GUB-005 completo |

## 10. Matriz obrigatória de aceite da Frente 6

| ID | Cenário e prova exigida |
|---|---|
| N1 | Retry feliz de v2 `interrupted`: exatamente uma v3 (`attempt_number: 2`), `attempt_id` de vetor fixo, sessão anterior byte-idêntica, `started` durável antes do host, uma chamada ao host, mesmo `dispatch_id`/`request_sha256` |
| N2 | Replay do retry: repetir o comando retorna a mesma tentativa sem probe, sessão, spawn ou evento duplicado; janela com `started` ausente é reparada com o mesmo payload/timestamps |
| N3 | Concorrência: dois retries da mesma anterior produzem no máximo uma v3 e um spawn; o perdedor observa a tentativa criada ou trabalho ativo |
| N4 | Cadeia: retry da v2 → `recover` da v3 tentativa 2 → `retry` dela cria tentativa 3 com `retry_of_session_id` da tentativa 2; tentativas 1 e 2 inalteradas |
| N5 | Confirmações: ausência ou valor ≠ `yes` em qualquer das duas flags não cria sessão/evento, não chama host e não remove lock |
| N6 | Fingerprint divergente: perfil/comando/limites/envelope diferentes, ou sessão anterior com outro `request_sha256`, bloqueiam sem escrita nem host |
| N7 | Elegibilidade: anterior não final, terminal conhecido, v1, cadeia com elo duplicado/ausente/ciclo ou fingerprint não constante falham fechados sem escrita |
| N8 | Locks residuais: lock de execução presente bloqueia na aquisição; lock de mutação da anterior presente bloqueia antes da criação; nenhum dos dois é removido e `doctor`/`recovery plan` seguem read-only exibindo-os |
| N9 | Ledger: cadeia inválida antes da criação impede sessão/probe/host; falha do append `started` após a v3 não chama o host e o replay repara o evento |
| N10 | Fencing tardio: finalização tardia da anterior após o retry não altera `interrupted` nem emite `finished` contraditório; idem para a tentativa nova após seu próprio `recover` |
| N11 | `runtime run` com cadeia: relata e repara a tentativa mais recente sem novo spawn; `interrupted` mais recente aponta o `runtime retry` correto; sem retry, comportamento da ADR-0027 intacto |
| N12 | Compatibilidade/privacidade: leitores v1/v2 e replays históricos (ADR-0025, chaves `runtime:v2:*`) verdes; NDJSON e Task Envelope inalterados; divergência de campos imutáveis em chave `runtime:v3:*` é rejeitada pelo ledger; nenhum conteúdo proibido em registros/eventos |

Todo teste deve afirmar também a ausência de sessões, eventos, spawns e efeitos extras — contagem
observada por instrumentação do host fake e arquivos de fixture, não só pela saída da CLI.

## 11. Evolução posterior

Retry automático/scheduler, backoff e orçamento de tentativas pertencem a outra decisão (com
GUB-014/GUB-022 quando existirem). Idempotência de efeitos do worker exige revisão do protocolo
NDJSON ou contrato equivalente com identidade durable e reconciliação de resultado — desenho fechado na ADR-0029 e em `docs/39` (Frente 7/13; implementação na Frente 8/13). Reconnect/resume,
leases, heartbeats e dispatch distribuído são GUB-016. Nenhum desses itens foi introduzido
implicitamente pela Frente 6.

## 12. Registro da implementação (Frente 6/13)

- `gubern runtime retry <session-id> --profile <id> --confirm-process-stopped yes
  --confirm-unknown-effects yes` cria no máximo uma sessão v3 por sessão anterior `interrupted`
  v2/v3 válida, com mesmo `dispatch_id`/`request_sha256`, `attempt_number = anterior + 1` e
  `attempt_id` determinístico (vetor fixo em teste). Repetir o comando é replay da tentativa:
  sem probe, sessão, spawn ou evento duplicado, reparando somente eventos dela.
- A cadeia é resolvida dos registros persistidos (`resolveRuntimeAttemptChain`): exatamente uma
  v2 base, elos `interrupted`, fingerprint constante e `attempt_id` recomputado por elo;
  duplicidade, ausência, ciclo ou divergência falham fechados antes de probe/host.
  `runtime run` resolve a cadeia e relata/repara somente a tentativa mais recente; com ela
  `interrupted`, aponta o `runtime retry` correto com as duas confirmações.
- Ordem fail-closed: confirmações literais e validações de plano/perfil/worktree → cadeia →
  replay → ledger → lock de mutação residual da anterior (somente leitura) → lock de execução →
  releitura sob o lock → probe → sessão v3 `starting` + `runtime:v3:start:*` duráveis → host →
  `finish`/`recover` sob lock de mutação da sessão com o fence da ADR-0027. Nenhum lock é
  removido automaticamente; resíduo exige inspeção/remoção manual do operador após confirmar o
  término (os testes N4/N10/restart exercem essa remoção manual com o host fake ainda pendente
  para exercitar a corrida tardia contra o fence).
- Auditoria `runtime:v3:start|finish|recover:<session-id>` com payload metadata-only de
  linhagem e comparação estrita no ledger; chaves históricas e ADR-0025 intactas. Contrato em
  `contracts/runtime-session.schema.json` (`sessionV3`); NDJSON, Task Envelope, transições,
  perfis e sandbox inalterados. `doctor`/`recovery plan` seguem somente leitura e passam a ler
  v3 sem alteração em `recovery-inspection.ts`.
- Matriz N1–N12 coberta em `test/runtime-recovery.test.ts`, com cenário de processo CLI
  separado em `test/runtime-restart.test.ts` (worker fake local sem rede; o fixture injeta host
  fake no `runCli` e **não exercita Bubblewrap**, como na Frente 4) e comparação estrita `v3` em
  `test/event-ledger.test.ts`. Validação local da frente: 129/129 testes, typecheck, build,
  blueprint e `git diff --check` verdes.
- GUB-005 permanece parcial: efeitos de worker arbitrário continuam sem exactly-once; a garantia
  é somente singularidade do dispatch de controle por retry explícito.
- Atualização pela Frente 8/13 (`docs/39` seção 10): o contrato de identidade durable de
  efeitos do worker (protocolo v2 opt-in, sessão v4, reconciliação fail-closed) foi
  implementado somente para perfis v2 com worker contratual provado pelo fake local.
  Para perfis v1 e workers não contratuais, o limite honesto desta seção 8 e da seção 12
  permanece integralmente vigente; retry automático continua proibido.
- Atualização pela Frente 10/13 (`docs/40`/ADR-0030): o desenho do retry automático
  (orçamento/backoff determinístico sobre a cadeia v3/v4, somente perfis v2, sem
  daemon/reconnect) foi fechado como desenho/Definition of Ready. O retry manual
  continua sendo o único caminho implementado, e nenhum retry automático está
  implementado nem autorizado pelo desenho isolado.
- Atualização pela Frente 11/13 (`docs/40` seção 12): o retry automático local
  opt-in sobre cadeias v2 foi implementado somente sobre o fake contratual local,
  compartilhando a resolução de cadeia, as confirmações herdadas apenas do
  `recover` registrado e todas as guardas desta fatia; o `runtime retry` manual
  permanece inalterado e continua sendo o único caminho que aceita efeitos
  `unknown`. Nenhum worker real, daemon ou exactly-once fora do fake é alegado.
