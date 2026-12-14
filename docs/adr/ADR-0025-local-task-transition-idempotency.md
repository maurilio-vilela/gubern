# ADR-0025 — Idempotência de transições locais de tarefas
- **Status:** Accepted
- **Date:** 2026-12-13
- **Owners:** GUBERN Core
## Contexto
Repetir `gubern task ready|queue|cancel <task-id>` em uma tarefa já no estado alvo falhava com
"Transição não permitida". O arquivo de plano e o Event Ledger são dois recursos locais sem
transação ACID única (ADR-0009): um encerramento entre o rename do plano e o append do ledger
deixa a tarefa no estado novo sem o evento correspondente, e não havia forma de repetir o
comando para reparar essa janela sem inventar estado.
## Decisão
Toda transição real grava atomicamente no próprio plano o `updated_at` e o metadado estrito
`last_transition` com `from`, `to` e `at`, sendo `at === updated_at`. O payload do ledger
permanece metadata-only: `previous_status`, `next_status` e `dependency_count`; objetivo e
critérios de aceite não entram no ledger.
Repetir o comando com a tarefa já no estado alvo e `last_transition` válida correspondente ao
estado atual e a `updated_at` é replay idempotente: o plano não é regravado e nenhum timestamp
muda. A CLI reenvia o evento ao ledger usando a mesma idempotency key existente, baseada em
task/status/updated_at; o ledger deduplica o evento já gravado ou preenche o evento ausente da
janela de interrupção. O output indica replay e estado inalterado.
Planos legados já em ready/queued/cancelled sem `last_transition` aceitam a repetição como
replay legado, sem escrita no plano e sem inventar evento ou transição anterior; auditoria
histórica não é reconstruída. Transições para estado diferente seguem as regras de ADR-0009;
cancelled não é reaberto e `draft → queued` permanece proibido.
A leitura de planos valida `last_transition` de forma fail-closed: campos exatos, estados e
timestamps válidos, `to` igual ao estado atual, `at === updated_at` e apenas os pares
`draft → ready`, `ready → queued` e `draft/ready/queued → cancelled`. Metadado malformado não
autoriza replay e bloqueia a leitura até correção manual.
## Limites explícitos
Este contrato cobre apenas idempotência de transições locais de estado. Não é recuperação de
execução, retomada de runtime/worker, dispatch, lease, lock novo, limpeza de locks nem
transação ACID entre plano e ledger; cada escrita permanece atomicamente isolada (ADR-0022).
## Consequências
- Repetir ready/queue/cancel é seguro e converge: o evento do ledger é reparado ou deduplicado.
- Planos com metadado inconsistente falham ao ler (fail-closed) até correção manual.
- Planos legados não ganham auditoria histórica retroativa.
- A CLI relata replay e estado inalterado em vez de erro.
## Alternatives considered
1. **Comparar timestamps na escrita (compare-and-swap):** exigiria reescrever o caminho de
   lock/escrita e não resolve o evento ausente no ledger.
2. **Outbox local de eventos pendentes:** adiciona estado novo, limpeza e reconciliação fora do
   escopo desta fatia.
3. **Transação única plano+ledger:** exigiria migrar os dois recursos para um único meio
   transacional; adiado para a fatia de dispatch durável.
## References
- [Task lifecycle e scheduler local](../20-task-lifecycle-and-scheduler.md)
- [ADR-0007 — Event Ledger local e cadeia de integridade](ADR-0007-local-event-ledger.md)
- [ADR-0009 — Lifecycle de tarefas e fila local por dependências](ADR-0009-task-lifecycle-and-local-queue.md)
- [ADR-0022 — Persistência durável de arquivos locais](ADR-0022-durable-local-file-entries.md)
- [ADR-0024 — Reconciliação local assistida e retenção](ADR-0024-read-only-recovery-and-retention.md)
