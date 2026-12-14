# ADR-0029 — Identidade durable de efeitos do worker (protocolo NDJSON v2)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Owners:** GUBERN Core
- **Implementation:** Desenho fechado na Frente 7/13; menor fatia a implementar na Frente 8/13 sobre a base empilhada das PRs #29/#30/#31 ou sua integração na `main` (registro em `docs/39`). Escopo, contrato e Definition of Ready estão em [Identidade durable de efeitos do worker](../39-worker-effect-identity.md). Esta ADR sucede **parcialmente** a ADR-0011 apenas quanto ao versionamento do protocolo; a ADR-0011 permanece vigente para o protocolo v1.

## Contexto

A ADR-0028 instituiu a nova tentativa explícita e singular após `interrupted` (sessão v3 em
cadeia, duas confirmações literais), mas fixou o limite honesto: o GUBERN garante no máximo
um novo dispatch por retry e não garante exactly-once nem at-most-once dos efeitos do
worker, porque o protocolo NDJSON `gubern.runtime.v1` entrega apenas o envelope limitado e
um `session_id` novo por sessão — não expõe `dispatch_id`, identidade de tentativa nem
chave de idempotência de efeitos (`docs/22`; `docs/38` seções 8 e 11). A tentativa anterior
pode ter produzido efeitos antes da interrupção e a nova pode repeti-los.

A seção 11 de `docs/38` condiciona qualquer evolução segura a um contrato de worker com
identidade durable de efeitos e reconciliação de resultado, em revisão de protocolo própria,
mantendo a ADR-0011 vigente até lá. Este desenho é essa revisão: fecha o contrato antes de
qualquer código, sem alterar o NDJSON v1, o Task Envelope, o scheduler ou o sandbox.

## Decisão

Adotar, como desenho da próxima fatia de GUB-005, uma revisão **aditiva e versionada** do
protocolo NDJSON desenhada em `docs/39`, com as garantias abaixo. Esta ADR decide a política
de protocolo; a implementação é uma frente posterior e não está autorizada por esta decisão
isolada.

1. **Protocolo v2 opt-in por perfil, v1 intacto.** Perfis que declararem suporte recebem
   `gubern.runtime.v2`; perfis v1 recebem o wire atual sem alteração. Nenhum frame v2 é
   aceito em sessão v1 e nenhum campo v1 muda de significado. A ADR-0011 continua vigente
   para o v1; esta ADR a sucede apenas no versionamento.
2. **Escopo de efeitos estável por dispatch.** O request v2 entrega `dispatch_id`,
   `attempt_id`, `attempt_number` e `effect_scope`, onde `effect_scope` é o SHA-256
   canônico de `{domain: "gubern.runtime.effect-scope.v1", dispatch_id,
   request_sha256}`. Como `dispatch_id` e `request_sha256` são constantes em toda a cadeia
   (ADR-0027/ADR-0028), o escopo é o mesmo na tentativa base e em todos os retries — é essa
   estabilidade que permite deduplicar entre tentativas. O escopo não é segredo nem
   autoridade: não concede acesso, não substitui grants e não autentica o worker.
3. **Chaves por operação do worker, validadas pelo GUBERN.** Cada efeito externo sob o v2
   é anunciado com `effect_key` estável por operação lógica (derivada pelo worker de
   `effect_scope` + identificador estável da intenção). O parser rejeita fail-closed
   (`protocol_error`): eco de escopo divergente, chave duplicada ou malformada, efeito
   declarado sem chave em perfil v2 e campo v2 em sessão v1. Argumentos de ferramenta
   continuam fora do protocolo e de qualquer persistência (ADR-0011).
4. **Journal cooperativo do worker.** A não repetição de efeitos só é contratável para
   workers v2 que persistam, **antes** do efeito, a intenção (`effect_key`) em journal
   metadata-only dentro do worktree montado, com `fsync` equivalente ao padrão ADR-0022, e
   o desfecho depois dele; efeito sem desfecho é `unknown` por definição. O GUBERN não lê
   o journal, não o inclui em relatórios e não o trata como prova.
5. **Reconciliação obrigatória em retry v2.** A primeira tentativa v2 de um retry emite
   frame `reconciliation` antes de qualquer efeito, com um desfecho por chave —
   `completed`, `failed` ou `unknown`. `completed` nunca é reexecutado (repetição é
   `protocol_error`); `failed` pode ser reexecutado uma vez sob a mesma chave; `unknown`
   bloqueia reexecução pelo protocolo e só prossegue com as confirmações humanas já
   exigidas em `runtime retry`. O GUBERN persiste apenas o resumo metadata-only
   auditável; nunca consulta sistemas externos em nome do worker.
6. **Sessão v4 e auditoria `runtime:v4:*`.** Sessões despachadas sob perfil v2 usam
   `schema_version: 4` com `protocol_version: 2` e `effect_scope` persistido; a forma de
   retry acrescenta os campos de linhagem da ADR-0028. Leitores aceitam v1–v4
   estritamente, sem regravar o passado; divergência de escopo dentro da cadeia invalida
   a resolução. Não há transação ACID nova entre sessão e ledger.
7. **Limite honesto de efeitos.** O campo auditável `effect_attestation` distingue
   `contract worker` (perfil v2 com reconciliação válida) de `none`. Exactly-once só
   poderá ser afirmado para worker contratual provado pela matriz de `docs/39` — nunca
   para workers arbitrários, v1 ou não cooperativos. Retry automático, backoff,
   reconnect/resume e qualquer alegação sobre sistemas externos ficam fora desta fatia.

Nenhuma mudança de Task Envelope, transições do scheduler, perfis de runner, sandbox,
grants, credenciais ou autoridade está decidida nesta ADR. `runtime run` e `runtime retry`
mantêm suas confirmações e semânticas das ADR-0027/0028.

## Consequências

- Um worker que implemente o v2 poderá, após `interrupted` e retry, saber quais efeitos já
  concluiu e não repeti-los — com evidência auditável no control plane, sem o GUBERN
  precisar enxergar argumentos, conteúdo ou sistemas externos do worker.
- Workers e perfis atuais continuam funcionando exatamente como hoje, com o limite de
  `docs/38` seção 8 explicitamente registrado em suas sessões (`effect_attestation: none`
  quando a forma v4 não se aplica).
- GUB-005 permanece parcial: reconnect/resume (GUB-016), retry automático e workers reais
  continuam pendentes e exigem decisões próprias.
- O custo principal é de protocolo: todo worker futuro que quiser a garantia precisa
  implementar journal + reconciliação; o GUBERN não pode concedê-la unilateralmente.

## Alternativas consideradas

1. **Entregar apenas o `attempt_id` existente como chave de idempotência:** rejeitada. Ele
   muda a cada tentativa por desenho (ADR-0028), logo não deduplica nada entre a tentativa
   interrompida e seu retry — exatamente a janela em que a duplicação acontece.
2. **Journal de deduplicação mantido pelo GUBERN:** rejeitada. O GUBERN só observa
   resumos de ferramenta sem argumentos (ADR-0011, por privacidade); não conhece os
   efeitos externos do worker nem pode deduplicá-los por conta própria.
3. **Estender o protocolo v1 com campos opcionais:** rejeitada. Campos opcionais novos em
   perfis antigos criariam ambiguidade de garantia (a sessão pareceria v2 sem o contrato
   v2). Uma versão explícita por perfil torna a garantia auditável e o v1 byte-estável.
4. **Declarar a sessão v1/v2/v3 com escopo retroativo:** rejeitada. Reinterpretaria
   registros históricos validados sob outra semântica; `schema_version: 4` marca a forma
   nova sem tocar nos bytes anteriores, como nas ADR-0027/0028.
5. **Reconciliação consultiva externa pelo GUBERN (perguntar aos sistemas afetados):**
   rejeitada nesta fatia. Exigiria conectores, egress e credenciais que o sandbox
   deliberadamente não tem (ADR-0011); a reconciliação contratual é do worker sobre os
   próprios efeitos.
6. **Adiar retry seguro até existir worker real:** rejeitada como desenho, aceita como
   limite de alegação. O contrato e sua prova com fake local fecham agora; nenhuma
   garantia sobre worker real será declarada sem auditoria própria posterior.

## Referências

- [Identidade durable de efeitos do worker](../39-worker-effect-identity.md)
- [Nova tentativa local após `interrupted`](../38-runtime-retry-after-interrupted.md)
- [Recuperação durable de dispatch local](../37-durable-local-dispatch-recovery.md)
- [Protocolo Runtime Adapter local](../22-runtime-adapter-protocol.md)
- [ADR-0011 — Protocolo NDJSON de Runtime Adapter local](ADR-0011-runtime-adapter-protocol.md)
- [ADR-0022 — Persistência durável de arquivos locais](ADR-0022-durable-local-file-entries.md)
- [ADR-0025 — Idempotência de transições locais de tarefas](ADR-0025-local-task-transition-idempotency.md)
- [ADR-0027 — Recuperação durable de dispatch local após reinício](ADR-0027-durable-local-dispatch-recovery.md)
- [ADR-0028 — Nova tentativa explícita após `interrupted`](ADR-0028-runtime-retry-after-interrupted.md)
