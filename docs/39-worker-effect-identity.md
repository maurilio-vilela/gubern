# 39 — Identidade durable de efeitos do worker (protocolo v2)

## 1. Resultado da menor fatia

Esta frente fecha o desenho e a Definition of Ready do contrato de identidade durable de
efeitos do worker, exigido pelas seções 8 e 11 de `docs/38` como condição para qualquer
alegação de retry seguro. A decisão está registrada na ADR-0029; a menor fatia foi
implementada na Frente 8/13 (registro na seção 10), sem declarar GUB-005 completo nem
exactly-once fora do worker fake contratual.

O desenho introduz uma revisão **aditiva e versionada** do protocolo NDJSON
(`gubern.runtime.v1` → `gubern.runtime.v2` para perfis que declararem suporte): o GUBERN
passa a entregar ao worker um escopo de efeitos estável em toda a cadeia de tentativas do
mesmo dispatch, e o worker contratual devolve chaves por operação e reconciliação de
resultado antes de repetir trabalho. Perfis v1 continuam válidos e **não** ganham nenhuma
garantia de efeitos: para eles, `docs/38` seção 8` continua integralmente vigente.

Na Frente 7 nenhum código de produção, schema, Task Envelope, lifecycle, sandbox ou ledger
foi alterado; a Frente 8 alterou somente o write set da seção 7.

## 2. Fronteiras e não objetivos

- **Dentro:** revisão de protocolo NDJSON (request/frames), identidade de sessão v4,
  auditoria `runtime:v4:*`, contrato de reconciliação worker→GUBERN, matriz de aceite da
  implementação e Definition of Ready.
- **Fora:** retry automático/backoff/orçamento de tentativas (outra decisão, com
  GUB-014/GUB-022 quando existirem); reconnect/resume, leases e heartbeats (GUB-016);
  qualquer worker/provider real, rede/egress, credenciais, grants ou vault; mudanças no
  Task Envelope, scheduler, perfis de runner ou sandbox.
- **Nenhuma alegação nova sobre workers arbitrários.** Exactly-once só pode ser afirmado,
  após a Frente 8, para workers que implementem integralmente este contrato e sejam
  provados com o worker fake local da matriz da seção 9. Para qualquer outro worker, o
  limite honesto de `docs/38` seção 8 permanece.

## 3. Estado atual provado

- O wire atual é `gubern.runtime.v1`: o request entrega apenas o envelope limitado e um
  `session_id` novo por sessão — não expõe `dispatch_id`, `attempt_id` nem qualquer chave
  de efeitos (`docs/22`, seção "Request enviado ao worker").
- A sessão v3 já persiste `attempt_id` determinístico por tentativa (`docs/38` seção 4.1),
  mas o valor nunca chega ao worker; e, por desenho, ele **muda a cada tentativa**, logo
  não pode servir sozinho como chave de deduplicação entre tentativas.
- Os frames atuais do worker são `status`, `text_delta`, `tool`, `usage` e `result`; o
  parser é estrito e rejeita campos desconhecidos. Argumentos de ferramenta não são
  aceitos nem persistidos (ADR-0011).
- O sandbox do runner já é exercitado por testes no Linux com os binários reais
  `/usr/bin/bwrap` e `/usr/bin/prlimit` quando presentes; nesta Frente 7, ambos foram
  confirmados presentes no ambiente de desenvolvimento (`command -v bwrap` →
  `/usr/bin/bwrap`; `prlimit` → `/usr/bin/prlimit`). Presença do probe não é prova de
  execução sandboxed por meio do adapter: a sessão pelo adapter com worker fake por trás
  do sandbox real continua item explícito da matriz (E12).
- A ADR-0011 permanece vigente para o protocolo v1; esta revisão a sucede parcialmente
  quanto ao versionamento do protocolo, sem reinterpretar frames ou registros v1 (ADR-0029).

## 4. Contrato proposto — protocolo `gubern.runtime.v2`

### 4.1 Entrega pelo GUBERN (request v2)

Somente perfis que declararem suporte ao protocolo v2 recebem o request v2. Um perfil v1
recebe exatamente o wire atual, byte a byte no que o contrato v1 define. O request v2 é o
request v1 acrescido de:

- `protocol`: `gubern.runtime.v2`.
- `dispatch_id`: o mesmo `dispatch_id` persistido na sessão (ADR-0027); constante em toda
  a cadeia de tentativas.
- `attempt_number` e, somente em retry, `attempt_id`: a identidade da tentativa corrente.
  Decisão fixada na implementação: a tentativa base v4 recebe `attempt_number: 1` **sem**
  `attempt_id` (não há derivação com `retry_of_session_id: null`); retries v4 recebem
  `attempt_id` + `attempt_number >= 2` (seção 5.2).
- `effect_scope`: escopo de efeitos estável do dispatch, definido como o SHA-256 minúsculo
  do objeto canônico `{domain: "gubern.runtime.effect-scope.v1", dispatch_id,
  request_sha256}`, com a mesma canonicalização JSON de `docs/37` seção 4.1. Vetores
  fixos são obrigatórios na implementação.

`effect_scope` é idêntico na tentativa 1 e em todas as tentativas v3 do mesmo dispatch
porque deriva apenas de `dispatch_id` + `request_sha256`, que a cadeia já exige
constantes. Ele não é segredo: não concede autoridade, não substitui grants e não deve
ser tratado como token. Sua função é dar ao worker (e a sistemas externos por ele
mediados) um nome estável para deduplicar/reconciliar os efeitos de **um** dispatch
lógico, mesmo quando cada tentativa tem `session_id`/`attempt_id` novos.

### 4.2 Chaves por operação (worker → GUBERN)

- Cada efeito externo que o worker executar sob o protocolo v2 MUST ser anunciado com uma
  chave estável por operação, `effect_key`, derivada pelo worker a partir de
  `effect_scope` + um identificador de operação estável que o próprio worker atribua à
  intenção lógica (não ao índice da tentativa em que ela é executada).
- `effect_key` viaja nos frames `tool` e no `result` v2, que passa a ecoar `effect_scope` e
  a lista metadata-only das `effect_key` concluídas/reconciliadas. Regra fixada na
  implementação: no v2, `effect_key` é opcional no frame `tool` — a presença declara um
  efeito externo (formato SHA-256 minúsculo, exatamente um frame `tool` por execução do
  efeito); um frame `tool` sem `effect_key` é ferramenta interna sem garantia de efeitos.
  No v1, qualquer `effect_key` é campo desconhecido e falha fechado.
- O parser v2 rejeita (fail-closed, `protocol_error`): `effect_scope` ecoado divergente,
  `effect_key` malformada ou duplicada na mesma sessão, frame sem `effect_key` quando o
  perfil é v2 e o efeito é declarado externo, e qualquer campo v2 em sessão v1.
- O GUBERN não vê nem persiste argumentos de ferramenta: apenas nomes de campo validados,
  hashes e metadados allowlisted, como na ADR-0011.

### 4.3 Journal de deduplicação do worker

A cooperação do worker é parte do contrato, não um detalhe de implementação:

1. **Antes** de executar um efeito externo, o worker registra a intenção
   (`effect_key` + operação) em journal persistente dentro do worktree montado, com
   `fsync` equivalente ao padrão de `docs/22`/ADR-0022, em caminho fixo contratado
   (proposta para a Frente 8: `.gubern-worker/effect-journal.jsonl`, um registro por
   linha, metadata-only: `effect_key`, `attempt_id`, `phase: started|completed|failed`).
2. **Depois** do efeito, registra o desfecho; efeito sem desfecho é `unknown` por
   definição.
3. O journal é estado do worker dentro do mesmo worktree gerenciado, que sobrevive entre
   tentativas do dispatch. O GUBERN não lê nem interpreta esse arquivo, não o inclui em
   relatórios e não o trata como prova: adulteração dentro do modelo de ameaça local
   continua fora de escopo, como em `docs/38` seção 8.
4. Um worker v2 que não mantiver o journal é simplemente um worker v1 para fins de
   garantia: o GUBERN valida os frames, mas nenhuma alegação de deduplicação se aplica e
   a sessão é auditada como sem atestado de efeitos (seção 6).

### 4.4 Reconciliação de resultado

- No início de uma tentativa v2 que **não** é a primeira do dispatch (cadeia v3), o
  worker MUST emitir um frame `reconciliation` antes de qualquer `tool`/`result`,
  reportando, para cada `effect_key` presente no journal, exatamente um desfecho:
  `completed`, `failed` ou `unknown`.
- Com base apenas nesses metadados, o GUBERN persiste resumo auditável (contagens por
  desfecho e hashes das chaves) e aplica as regras:
  - `completed`: o worker não deve reexecutar a operação; repetir o frame `tool` com a
    mesma `effect_key` já reconciliada como `completed` é `protocol_error`.
  - `failed` conhecido: a operação pode ser reexecutada na tentativa nova sob a mesma
    `effect_key`.
  - `unknown`: nenhuma reexecução é autorizada pelo protocolo; a tentativa só prossegue
    com as confirmações humanas já exigidas por `runtime retry`
    (`--confirm-unknown-effects yes`), e o resumo auditado registra quantos efeitos estão
    nessa classe. Retry automático permanece proibido mesmo com reconciliação completa.
- `reconciliation` fora do início da sessão, em tentativa inicial, ou divergente das
  chaves do journal que o worker alegar ter concluído no `result`, falha fechado.
- A reconciliação prova apenas o que worker contratual reporta sobre seus próprios
  efeitos. O GUBERN não consulta sistemas externos, não emite consultas de idempotência
  a terceiros e não transforma o resumo em garantia exactly-once sobre o mundo externo.

## 5. Sessão v4 e auditoria

### 5.1 Registro

Somente sessões despachadas com perfil v2 usam `schema_version: 4`, acrescendo à forma da
sessão de origem (v2 base ou v3 de retry) os campos:

- `protocol_version: 2` (ausente ou `1` nas sessões v1/v2/v3 existentes);
- `effect_scope`: hash canônico da seção 4.1, persistido para conferência de igualdade
  entre tentativas da cadeia.

Registros v1/v2/v3 nunca são regravados; o leitor aceita v1–v4 estritamente
(`additionalProperties: false`, combinações status/campos validadas como nas versões
anteriores). Vetores fixos cobrem `effect_scope` e a invalidação de cadeia quando o
escopo diverge entre elos do mesmo `dispatch_id`.

### 5.2 Tentativa 1 sob o protocolo v2

Uma sessão base despachada já sob perfil v2 nasce v4 com `attempt_number: 1` implícito
(sem `retry_of_session_id`/`attempt_id` de retry), e seus retries nascem v4 na forma v3
(com `attempt_number >= 2`, `retry_of_session_id`, `attempt_id`). Em ambos os casos,
`effect_scope` é o mesmo. Esta é a única novidade de forma sobre as ADR-0027/0028 e não
reescreve nenhum registro existente.

### 5.3 Auditoria

A sessão v4 usa o namespace `runtime:v4:*` por sessão, com comparação estrita equivalente
à de `runtime:v2:*`/`runtime:v3:*` e payload metadata-only acrescido de
`protocol_version` e `effect_scope`. O evento de `started` continua persistido antes do
host. Decisão fixada na Frente 8: o resumo de reconciliação é registrado em evento próprio
`runtime:v4:reconciled:<session-id>` (`task.runtime.session.reconciled`), anexado no
`finish` antes do evento `finished`, e persistido no registro da sessão
(`reconciliation_summary`: contagens por desfecho, `reconciliation_sha256` agregado e
`reconciled_at`) para que o replay o repare de forma determinística e idempotente. O
payload de `started` nunca carrega o atestado (ele é anterior ao host e não pode mudar no
replay); carrega somente `protocol_version` e `effect_scope` (imutáveis). Sem transação
ACID nova: sessão e ledger continuam sem atomicidade única, e o replay repara eventos
como hoje. Chaves históricas e o replay da ADR-0025 não mudam.

## 6. Atestado de efeitos e limite honesto

| Garantia | Quem sustenta | Limite |
|---|---|---|
| Mesma identidade de escopo entregue em toda tentativa v2 do dispatch | GUBERN (derivação determinística + sessão v4 + auditoria) | Worker pode ignorar o escopo |
| Detecção de eco divergente, chave duplicada e reconciliação tardia | Parser estrito do protocolo v2 | Frames forjados por worker malicioso estão fora do modelo local |
| Não repetição de efeito `completed` entre tentativas | Worker contratual v2 (journal + reconciliação) | Só vale para worker que implemente a seção 4.3/4.4; provado apenas com o fake local da matriz |
| Efeitos exactly-once/at-most-once de worker arbitrário ou v1 | **Ninguém** | Inalterado: `docs/38` seção 8 continua valendo para v1 e para workers não contratuais |

Consequentemente, sessão v4 registra um campo de auditoria `effect_attestation`
no registro da sessão (inicialmente `none`) e no payload do evento `finished`.
Regra fixada na Frente 8: `contract worker` somente em sessão v4 **de retry** que
persiste `reconciliation_summary` e termina por `result` válido; nos demais casos
(incluindo toda sessão base v4 e términos `protocol_error` após reconciliar, nos quais
o resumo ainda é persistido para auditoria) o valor permanece `none`. Esse campo é
declaração auditável do que foi contratado e validado nos frames — nunca uma garantia
do GUBERN sobre sistemas externos.

## 7. Definition of Ready para a Frente 8/13

| Item | Decisão pronta para implementação |
|---|---|
| Objetivo observável | Perfil v2 recebe escopo estável por dispatch; worker fake contratual não repete efeito `completed` após `interrupted`+retry; reconciliação `unknown` bloqueia reexecução automática; perfil v1 byte-idêntico ao comportamento atual |
| Owner e workspace | GUBERN Core; workspace técnico local `gubern`; nenhum workspace de negócio/tenant é acessado |
| Dependências | Pilha #29/#30/#31 integrada na `main` **ou** base empilhada equivalente confirmada; ADR-0029/`docs/39`; ADR-0011, ADR-0022, ADR-0024, ADR-0025, ADR-0027, ADR-0028 |
| Risco e autoridade | L1 local; nenhuma flag nova de confirmação nesta fatia (`runtime retry` mantém as duas declarações literais). Nenhuma mudança de RBAC, grant, credencial, egress ou autoridade |
| Dados/caminhos permitidos | Código e testes do core; `.gubern/runtime-sessions`, locks e ledger somente em fixtures temporárias; journal do worker fake somente nos worktrees de fixture. Nenhum `.env`, sessão de CLI ou dado de cliente |
| Caminhos proibidos | Providers/redes, configurações privadas, worktrees de usuário, estados reais `.gubern`, journal fora das fixtures |
| Write set esperado | `src/runtime-adapter.ts`, `src/runtime-session.ts`, `src/event-ledger.ts`, `contracts/runtime-protocol.schema.json`, `contracts/runtime-session.schema.json`, `config/runtime-worker-profile.example.yaml` (somente campo de versão de protocolo), testes focados (`runtime-adapter`, `runtime-session`/ `runtime-recovery`, `runtime-restart`, `event-ledger`, `cli`) e documentos afetados (`docs/22`, `docs/38`, `docs/39`, backlog, handoff) |
| Write set excluído | `contracts/task-envelope.schema.json`, transições de `src/task-scheduler.ts`, execução e perfis de sandbox em `src/sandbox-runner.ts`, providers, conectores, APIs remotas, `runtime run`/`retry` além do necessário para entregar v2. **Exceção mínima registrada na implementação:** parsing opcional de `protocol_version` em `RunnerProfile` dentro de `src/sandbox-runner.ts` (ausente = 1, fora do fingerprint de request — o tipo do perfil vive nesse módulo e é a mesma lista lida de `.gubern/runner-profiles.yaml`), sem qualquer mudança de execução sandboxed; e a impressão do protocolo derivado da sessão em `src/cli.ts` |
| Runtime, budget e timeout | Node.js 22.16+ e `node:test`, sem provider/tokens/custo; worker fake local sem rede implementando as seções 4.2–4.4; processo CLI separado em pelo menos um cenário |
| Conexões/grants/aprovações | Nenhuma conexão ou grant. Integração da pilha #29/#30/#31 é pré-requisito de base com autorização explícita por merge; push/PR pelo fluxo normal |
| Critérios e testes | Matriz da seção 8, `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes |
| Condição de parada | Entregar somente protocolo v2 aditivo, sessão v4, reconciliação fail-closed e prova com fake. Não alegar exactly-once fora do fake contratual, não introduzir retry automático/reconnect e não declarar GUB-005 completo |

## 8. Matriz obrigatória de aceite da Frente 8/13

| ID | Cenário e prova exigida |
|---|---|
| E1 | Vetores fixos: `effect_scope` estável entre sessão base v4 e retries v4 do mesmo dispatch; divergência de escopo na cadeia invalida a resolução sem escrita/host |
| E2 | Request v2 entrega `dispatch_id`, `attempt_id`, `attempt_number` e `effect_scope` corretos; perfil v1 recebe wire v1 inalterado e sessão na forma atual |
| E3 | Worker fake contratual: efeito anunciado com `effect_key`, journal anterior ao efeito, desfecho `completed`; `interrupted` + `runtime recover` + `runtime retry` reconcilia `completed` e **não** repete o efeito (contagem de efeitos observada no fake) |
| E4 | Efeito `failed` conhecido pode ser reexecutado sob a mesma `effect_key` na tentativa nova, exatamente uma vez |
| E5 | Efeito `unknown` (journal sem desfecho): reconciliação bloqueia reexecução; sem `--confirm-unknown-effects yes` nada prossegue, e o resumo auditado reflete a classe |
| E6 | Frames inválidos fail-closed: eco de `effect_scope` divergente, `effect_key` duplicada/malformada, `reconciliation` tardia ou em tentativa inicial, campo v2 em sessão v1 — `protocol_error` sem alterar tarefa nem reutilizar sessão |
| E7 | Replay/restart: repetir `runtime run`/`runtime retry` não gera nova sessão/spawn/efeito; restart real de processo CLI preserva cadeia, journal do fake e auditoria `runtime:v4:*` |
| E8 | Fencing mantido: finalização tardia de tentativa anterior não altera `interrupted` nem reexecuta efeito reconciliado |
| E9 | Ledger: divergência de campos imutáveis em chave `runtime:v4:*` é rejeitada; reparo de eventos `started`/`reconciled` idempotente; chaves históricas e replay ADR-0025 intactos |
| E10 | Privacidade: nenhum argumento de ferramenta, texto, diff ou caminho de host em sessão/eventos; journal do fake confinado ao worktree de fixture |
| E11 | Compatibilidade: leitores v1/v2/v3 verdes sobre fixtures históricas; nenhum comando regrava registros antigos |
| E12 | Sandbox real pelo adapter: um cenário `runtime run` com worker fake executado por trás do probe `bwrap`+`prlimit` reais do host (sem skip silencioso quando o probe existe); ausência de probe é registrada, nunca convertida em alegação de suporte |

Todo teste deve afirmar também a ausência de sessões, eventos, spawns e efeitos extras —
contagem observada por instrumentação do host/worker fake e arquivos de fixture, não só
pela saída da CLI.

## 9. Evolução posterior

Com E1–E12 verdes sobre o fake contratual, um retry automático ainda exigirá decisão
própria de orçamento/backoff e prova por worker real auditado — nada disso está decidido
aqui. Reconnect/resume e retomada de stdout são GUB-016. Promover a ADR-0029 a
`gubern.runtime.v2` como protocolo obrigatório de novos perfis é decisão posterior,
tomada com evidência de worker real, não por esta fatia.

Atualização da Frente 10/13: o desenho dessa decisão (orçamento/backoff
determinístico, opt-in por perfil v2, portão fail-closed de reconciliação
`unknown`) foi fechado em `docs/40`/ADR-0030, somente como desenho/Definition of
Ready. Atualização da Frente 11/13: a implementação sobre o fake local foi
entregue (registro em `docs/40` seção 12); a prova por worker real auditado
continua pendente e nenhuma alegação deste documento muda.

Atualização da Frente 16: os critérios de auditoria do worker real e da
prova da fase 2 foram desenhados em `docs/42`/ADR-0032 — definição
operacional de “worker real auditado” (identidade, procedência, versão,
digest, auditoria e re-auditoria), critérios por classe (A: worker local
sem rede/credenciais; B: worker de provider, bloqueado até a GUB-008),
checklist contra este contrato v2, política de probe verde no host-alvo,
modelo de evidência independente da CLI, matriz P1–P10 e Definition of
Ready da fase 2. Continua pendente: qualificar um worker concreto e um
host com probe verde e executar a prova — nada foi implementado ou provado
por esse desenho, e nenhuma alegação deste documento muda.

Atualização da Frente 19: o worker concreto definido em `docs/43` §10.4 foi
implementado como programa real versionado (`workers/gubern-agent-bridge/`,
ADR-0033), cumprindo integralmente este contrato v2 para a operação única
`append-record`, com testes diretos e pelo adapter em sessão v4 sobre o
próprio programa. Isso **não** o qualifica para a fase 2 nem executa
P1–P10: faltam instalar sob `/usr` num host com probe verde, auditar os 9
itens de `docs/42` §4 e demonstrar o checklist da §6 (Frente 20). Nenhuma
alegação deste documento muda; GUB-005 permanece parcial.

## 10. Registro da implementação (Frente 8/13)

- Base empilhada equivalente confirmada sobre a pilha das PRs #29/#30/#31/#32 (Frente 7),
  sem nenhum merge executado nesta frente; cada integração continua exigindo autorização
  explícita do operador para a ação exata, na ordem #29 → #30 → #31 → #32 → esta frente.
- Sessão v4 (base sem linhagem e retry com linhagem) com `protocol_version: 2`,
  `effect_scope` canônico (vetor fixo em teste), `effect_attestation` e
  `reconciliation_summary` somente no save terminal de retry v4; leitores aceitam v1–v4
  estritamente e a cadeia aceita elos mistos v2/v3/v4 com escopo recomputado por elo v4.
  `protocol` do registro local permanece `gubern.runtime.v1` (contrato do registro);
  `protocol_version` marca o wire. Perfil declara `protocol_version: 2` opcional
  (ausente = 1), fora do `request_sha256` e comparado contra o registry aprovado.
- Wire `gubern.runtime.v2` opt-in: request com `dispatch_id`/`attempt_number`/
  `effect_scope` (e `attempt_id` somente em retry); parser estrito por versão com frame
  `reconciliation` obrigatório como primeiro frame de retry v2, `effect_key` SHA-256 por
  execução anunciada, bloqueio de reexecução de `completed`/`unknown` reconciliados,
  eco de escopo e cobertura de chaves no `result`. Perfil v1 mantém o wire atual e
  rejeita qualquer campo v2. Auditoria `runtime:v4:start|finish|recover|reconciled:*`
  com comparação estrita no ledger e reparo determinístico do evento `reconciled`
  a partir do resumo persistido na sessão.
- Matriz E1–E12 em `test/runtime-effect-identity.test.ts` (fake contratual com journal
  anterior ao efeito, contagem de execuções observada no fake) e cenário de restart real
  de processo CLI com reconciliação `completed` em `test/runtime-restart.test.ts` (E7/E3).
  **E12 neste ambiente:** os binários `/usr/bin/bwrap` e `/usr/bin/prlimit` estão
  presentes, mas `probeSandboxTools` retorna indisponível (a criação de namespaces sob
  `RLIMIT_NPROC` falha neste container: o contador do kernel para o UID excede a
  contagem visível em `/proc`). O teste E12 registra esse skip explicitamente com o
  motivo do probe e **não** alega suporte de sandbox pelo adapter; nenhum comando de
  projeto foi iniciado pelo probe. Em host onde o probe está disponível, o mesmo teste
  executa o worker fake real pelo adapter atrás de `bwrap`+`prlimit`.
- Validação local da frente: `npm run check` com 145 testes (144 pass, 1 skip registrado
  do E12 neste ambiente), typecheck e build verdes; `validate-blueprint.sh` e
  `git diff --check` verdes.
- GUB-005 permanece parcial: a garantia de não repetição vale somente para o worker fake
  contratual que implementa journal + reconciliação; workers v1/arbitrários seguem sob
  o limite honesto de `docs/38` seção 8. Retry automático, reconnect/resume, worker real,
  rede/credenciais e exactly-once fora do fake continuam fora desta fatia.
