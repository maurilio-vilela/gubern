# ADR-0027 — Recuperação durable de dispatch local após reinício

- **Status:** Accepted
- **Date:** 2026-12-14
- **Owners:** GUBERN Core
- **Implementation:** Primeira fatia local implementada; escopo e evidências estão em [Recuperação durable de dispatch local](../37-durable-local-dispatch-recovery.md)

## Contexto

O Runtime Adapter local persiste uma Runtime Session antes de chamar o worker, mas a sessão
recebe um UUID novo em cada `gubern runtime run`. O mapa de sessões ativas existe apenas na
memória do processo. Após um encerramento abrupto, uma sessão pode permanecer em `starting`,
`running` ou `waiting`, o lock pode permanecer no disco e não há como distinguir, somente pelo
arquivo, se o worker chegou a ser iniciado ou produziu efeitos. Remover o lock e repetir o
comando pode criar outra sessão e despachar o mesmo trabalho novamente.

A ADR-0025 tornou `ready`, `queue` e `cancel` reexecutáveis sem alterar o plano e com reparo do
Event Ledger. Ela não cobre dispatch, execução ou recuperação de workers. A ADR-0024 mantém
`doctor` e `recovery plan` somente leitura, pois PID e registros não finais não provam que um
processo terminou. O protocolo `gubern.runtime.v1` não possui reconnect, lease, heartbeat ou
confirmação idempotente de efeitos do worker.

## Decisão

Adotar como primeira fatia de GUB-005 uma recuperação **local, explícita e fail-closed**, com as
seguintes garantias:

1. **Identidade durable antes do dispatch.** Uma Runtime Session `schema_version: 2` terá um
   `dispatch_id` estável para a tarefa/revisão do plano, um `request_sha256` do request efetivo e
   os limites necessários para reconstruir sua auditoria. Todos serão persistidos antes que o host
   de execução possa iniciar um worker. O UUID continuará identificando a sessão, e o protocolo de
   fio `gubern.runtime.v1` não mudará.
2. **Replay sem novo efeito.** Repetir `gubern runtime run` com o mesmo dispatch e request
   reutilizará a sessão persistida. O comando não criará outra sessão nem chamará novamente o
   host de execução. Divergência de fingerprint, envelope, perfil ou estado falhará fechada.
3. **Recuperação sem redispatch automático.** Um comando explícito
   `gubern runtime recover <session-id> --confirm-process-stopped yes` reconciliará uma sessão v2
   não final como `interrupted`. A confirmação representa uma decisão do operador; o GUBERN não
   inferirá morte do processo por PID, timestamp ou lock. Nenhum worker será iniciado, morto ou
   reconectado por esse comando.
4. **Incerteza preservada.** `interrupted` será terminal somente para a Runtime Session. Não
   significa sucesso, falha do worker ou conclusão da tarefa; não receberá `result_status`, exit
   code ou duração inventados. `recovered_at` registra a reconciliação, não o término do worker.
   O Task Envelope permanecerá `queued` nesta fatia, sem novo estado ou transição de lifecycle.
5. **Fencing de finalização.** Finalização normal e recuperação serão serializadas por um lock de
   mutação por sessão, distinto do lock de execução por tarefa. Uma sessão recuperada como
   `interrupted` não poderá ser sobrescrita posteriormente por uma finalização tardia, e essa
   finalização não poderá emitir um evento `finished` contraditório. Locks residuais não serão
   removidos automaticamente.
6. **Reparo auditável.** O evento de início será validado e persistido antes da chamada ao host;
   falha nesse append impede o dispatch. Término e recuperação usarão o registro persistido como
   autoridade e chaves estáveis `runtime:v2:*` por sessão. Somente nesse novo namespace,
   timestamps, ator, correlação, proveniência e payload serão protegidos contra reutilização
   divergente da mesma chave; chaves históricas e o replay da ADR-0025 não mudam. Replay reenviará
   somente os eventos aplicáveis, sem regravar a sessão nem duplicar eventos. Não se afirmará
   transação ACID entre sessão e Event Ledger.
7. **Compatibilidade sem migração inventada.** Registros `schema_version: 1` continuarão
   legíveis e não serão reescritos automaticamente. Sessões v1 não finais bloquearão novo
   dispatch da mesma tarefa; sua reconciliação continuará manual. Terminais v1 permanecem só como
   histórico e não oferecem deduplicação retroativa para uma futura chamada v2 explícita. A
   recuperação v2 não migra nem reconstrói histórico legado.

`doctor` e `recovery plan` continuam somente leitura. A confirmação explícita de recuperação não
autoriza limpeza genérica de locks, retry, alteração da tarefa ou qualquer efeito externo.

## Consequências

- A fatia poderá provar **no máximo um dispatch por identidade v2**, inclusive sob replay e
  reinício, sem prometer exactly-once para efeitos de um worker arbitrário.
- Uma interrupção cuja ocorrência de dispatch ou efeito seja incerta terminará como `interrupted`
  e exigirá uma decisão futura explícita; não haverá retomada automática nem retry nesta fatia.
- Uma nova tentativa após `interrupted` ficará fora do escopo até existir política que comprove
  que a tentativa anterior terminou e definir idempotência dos efeitos. Assim, GUB-005 continuará
  parcial após a implementação desta fatia.
- O registro local de sessão evoluirá de forma aditiva e versionada; o contrato NDJSON trocado
  com o worker não mudará.
- O operador terá uma ação local mutável e estreita para reconciliar uma sessão v2, sem alterar o
  caráter read-only do diagnóstico ou do plano de recuperação.
- Eventos ausentes na janela entre a gravação da sessão e o append do ledger poderão ser
  reparados por replay, como já ocorre nas transições da ADR-0025.

## Alternativas consideradas

1. **Reexecutar automaticamente toda sessão não final após restart:** rejeitada. A sessão não
   prova se o worker iniciou ou se produziu efeitos; redispatch poderia duplicá-los.
2. **Reconectar ao processo pelo PID persistido:** rejeitada. PID pode ser reutilizado, o processo
   está fora de um supervisor durable e o protocolo atual não oferece reconnect.
3. **Marcar a tarefa como `running` ou `failed`:** rejeitada nesta fatia. Isso mudaria o lifecycle
   e confundiria incerteza de recuperação com resultado verificado de runtime/gates.
4. **Introduzir daemon, leases e heartbeats remotos:** adiado para GUB-016 e revisões próprias de
   autenticação, autoridade e egress.
5. **Exigir uma transação única entre sessão, plano e ledger:** adiada. A identidade estável e o
   replay permitem fechar as janelas de duplicidade desta fatia sem alegar ACID entre arquivos.

## Referências

- [Desenho e Definition of Ready da recuperação local](../37-durable-local-dispatch-recovery.md)
- [Task lifecycle e scheduler local](../20-task-lifecycle-and-scheduler.md)
- [Protocolo Runtime Adapter local](../22-runtime-adapter-protocol.md)
- [Diagnóstico e retenção local](../35-local-recovery-and-retention.md)
- [ADR-0011 — Protocolo NDJSON de Runtime Adapter local](ADR-0011-runtime-adapter-protocol.md)
- [ADR-0022 — Persistência durável de arquivos locais](ADR-0022-durable-local-file-entries.md)
- [ADR-0024 — Reconciliação local assistida e retenção](ADR-0024-read-only-recovery-and-retention.md)
- [ADR-0025 — Idempotência de transições locais de tarefas](ADR-0025-local-task-transition-idempotency.md)
