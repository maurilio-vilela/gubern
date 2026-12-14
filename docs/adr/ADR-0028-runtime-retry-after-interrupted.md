# ADR-0028 — Nova tentativa explícita após `interrupted`

- **Status:** Accepted
- **Date:** 2026-12-14
- **Owners:** GUBERN Core
- **Implementation:** Desenho fechado na Frente 5/13; menor fatia implementada na Frente 6/13 sobre a base empilhada das PRs #29/#30 (registro em `docs/38` seção 12). Escopo, contrato e Definition of Ready estão em [Nova tentativa local após `interrupted`](../38-runtime-retry-after-interrupted.md)

## Contexto

A ADR-0027 implementou uma única identidade de dispatch por revisão enfileirada da tarefa:
`runtime run` repete a mesma sessão v2 sem novo probe/spawn e uma sessão `interrupted` é terminal
somente para a sessão, permanecendo a tarefa `queued`. O comando não tem hoje uma operação de nova
tentativa: repetir `runtime run` apenas repara eventos e falha fechado para `interrupted`
(`docs/37` seções 4.3 e 5.1). A seção 9 de `docs/37` condiciona qualquer nova tentativa a prova do
término da anterior, política explícita e tratamento de locks; a confirmação usada em
`runtime recover` não pode ser reutilizada silenciosamente para autorizar outro dispatch
(`docs/37` seção 5.2).

O protocolo NDJSON `gubern.runtime.v1` entrega ao worker apenas o envelope limitado e um
`session_id` novo por sessão; não expõe `dispatch_id`, identidade de tentativa ou chave de
idempotência de efeitos (`docs/22`). Portanto, mesmo com identidade de dispatch durable no
control plane, efeitos de um worker arbitrário não têm exactly-once entre tentativas.

## Decisão

Adotar, como próxima fatia de GUB-005, uma nova tentativa **local, explícita, singular por
tentativa anterior e fail-closed**, desenhada em `docs/38`, com as garantias abaixo. Esta ADR decide
a política; a implementação é uma frente posterior e não está autorizada por esta decisão isolada.

1. **Somente após `interrupted` verificado.** Uma nova tentativa só pode nascer de uma Runtime
   Session v2/v3 válida em estado `interrupted`, com `recovered_at` e `recovery_reason` presentes.
   Sessões não finais, terminais conhecidos (`succeeded`, `failed`, `cancelled` etc.) e qualquer
   sessão v1 não são retryable nesta fatia. `interrupted` continua terminal para a sessão anterior:
   ela nunca é reaberta, regravada ou marcada com resultado.
2. **Operação separada e singular.** `gubern runtime run` continua sendo replay/idempotência, nunca
   retry implícito. A nova operação explícita
   `gubern runtime retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes`
   cria **no máximo uma** nova sessão por sessão anterior elegível. Repetir o comando com a mesma
   sessão anterior é replay dessa tentativa: sem nova sessão, sem probe e sem spawn. Concorrência é
   serializada pelo lock de execução por tarefa, com reconsulta sob o lock antes de criar a sessão.
3. **Mesmo request, sem atalho.** O fingerprint `request_sha256` da nova tentativa deve ser o mesmo
   da sessão anterior (mesma revisão do plano, envelope limitado, perfil, comando, limites e
   diretório de trabalho). Trocar perfil, comando, limites ou tarefa é outro dispatch e falha
   fechado aqui; não contorna a regra de um dispatch por revisão de `docs/37` seção 4.1.
4. **Duas confirmações frescas e literais.** O retry exige, a cada invocação, confirmação literal
   `yes` de que o processo anterior terminou e aceitação literal `yes` de que efeitos anteriores
   desconhecidos podem se repetir. Ausência ou outro valor não altera sessão, ledger ou lock e não
   chama o host. As confirmações são declarações do operador: o GUBERN não infere morte por PID,
   timestamp ou lock residual, não envia sinais e não reutiliza a confirmação do `runtime recover`.
5. **Identidade de tentativa em registro v3.** Somente a sessão criada pelo retry usa
   `schema_version: 3`, com `attempt_number` (2 para o primeiro retry de uma v2, que é a tentativa
   implícita 1; incrementos subsequentes seguem a cadeia), `retry_of_session_id` e `attempt_id`
   determinístico derivado de `dispatch_id`, sessão anterior e `request_sha256`. Registros v1/v2
   nunca são regravados; o leitor aceita v1/v2/v3 estritamente. Múltiplas sessões com o mesmo
   `dispatch_id` passam a ser legítimas somente como cadeia de tentativas válida; qualquer outra
   multiplicidade falha fechada.
6. **Locks residuais bloqueiam, nunca são limpos.** Lock de execução residual impede adquirir o lock
   e aborta a criação; lock de mutação residual da sessão anterior impede o retry. Nenhum lock é
   removido, invalidado por PID ou tratado como prova de crash por esta operação. A ordem
   execução → mutação da sessão nova permanece a única ordem de aquisição.
7. **Auditoria por tentativa.** A tentativa nova persiste a sessão e o evento `started` antes do
   host, como na ADR-0027, usando o namespace `runtime:v3:*` por sessão, comparação estrita
   equivalente à de `runtime:v2:*` e payload metadata-only com a linhagem (`attempt_id`,
   `attempt_number`, `retry_of_session_id`). Chaves históricas e o replay da ADR-0025 não mudam. Não
   há transação ACID entre sessão e ledger.
8. **Limite honesto de efeitos.** O GUBERN garante no máximo uma nova sessão/dispatch por retry
   explícito e o fencing das sessões anteriores. Não garante exactly-once nem at-most-once dos
   efeitos do worker: a tentativa anterior pode ter produzido efeitos antes da interrupção, e a nova
   tentativa pode repeti-los. Retry automático, backoff, reconnect/resume e qualquer alegação de
   idempotência de efeitos ficam fora desta fatia até existir contrato de worker com identidade
   durable de efeitos, em ADR própria.

`doctor` e `recovery plan` continuam somente leitura, continuam exibindo locks residuais e passam a
tratar sessões v3 `interrupted` como terminais. Nenhuma mudança de Task Envelope, transições do
scheduler, perfis de runner, sandbox, protocolo NDJSON, grants, credenciais ou autoridade está
decidida nesta ADR.

## Consequências

- Um operador poderá, após confirmar o término e aceitar efeitos desconhecidos, despachar uma vez
  mais a mesma revisão pelo mesmo request, sem apagar a evidência da interrupção nem reabrir a
  sessão anterior.
- Cada retry é uma decisão humana auditável por sessão; não existe contagem automática, fila de
  retry ou retomada de stdout/processo. GUB-005 permanece parcial após a implementação desta fatia.
- A ausência de chave de idempotência no worker permanece um risco residual explícito, mitigado
  apenas pelas confirmações, pelo mesmo fingerprint, pelo sandbox/worktree existentes e pela
  singularidade do novo dispatch — não eliminado.
- `runtime run` após um retry existente deve relatar a tentativa mais recente da cadeia, sem novo
  spawn; ele não substitui `runtime retry` da sessão `interrupted` mais recente.

## Alternativas consideradas

1. **Repetir `runtime run` como retry implícito:** rejeitada. Confundiria replay idempotente com
   novo dispatch e poderia repetir efeitos sem as confirmações próprias da nova tentativa.
2. **Reabrir ou reusar a sessão `interrupted`:** rejeitada. Destruiria o fencing e a evidência de
   que o resultado da tentativa anterior é desconhecido.
3. **Permitir retry de qualquer terminal, inclusive `failed`:** rejeitada nesta fatia. Falha
   conhecida é uma decisão de negócio/lifecycle distinta (nova revisão do plano), não recuperação de
   incerteza.
4. **Permitir trocar perfil/comando no retry:** rejeitada. Seria um novo request disfarçado de
   retry, violando `request_sha256` e a regra de um dispatch por revisão.
5. **Estender a sessão v2 com campos opcionais de tentativa:** rejeitada. Reinterpretaria registros
   históricos validados sob outra semântica; `schema_version: 3` marca a nova forma sem reescrever
   v1/v2.
6. **Arquivo-contador para o próximo número de tentativa:** rejeitado. Criaria uma segunda
   autoridade divergente; o número é derivado da cadeia persistida de sessões sob o lock de execução.
7. **Provar término por PID ou remover lock “stale”:** rejeitada pelas ADR-0024/ADR-0027. PID pode
   ser reutilizado e lock residual não prova crash nem ausência de processo.
8. **Introduzir chave de idempotência de efeitos no NDJSON agora:** adiada. Exige revisão de
   protocolo e de workers reais; esta fatia não pode alegar o que o protocolo atual não entrega.

## Referências

- [Desenho e Definition of Ready do retry após `interrupted`](../38-runtime-retry-after-interrupted.md)
- [Recuperação durable de dispatch local](../37-durable-local-dispatch-recovery.md)
- [Protocolo Runtime Adapter local](../22-runtime-adapter-protocol.md)
- [Diagnóstico e retenção local](../35-local-recovery-and-retention.md)
- [ADR-0011 — Protocolo NDJSON de Runtime Adapter local](ADR-0011-runtime-adapter-protocol.md)
- [ADR-0022 — Persistência durável de arquivos locais](ADR-0022-durable-local-file-entries.md)
- [ADR-0024 — Reconciliação local assistida e retenção](ADR-0024-read-only-recovery-and-retention.md)
- [ADR-0025 — Idempotência de transições locais de tarefas](ADR-0025-local-task-transition-idempotency.md)
- [ADR-0027 — Recuperação durable de dispatch local após reinício](ADR-0027-durable-local-dispatch-recovery.md)
