# 37 — Recuperação durable de dispatch local

> **Estado:** primeira fatia implementada pela ADR-0027: Runtime Session v2, replay,
> `interrupted`, fencing e reparo de auditoria. A nova tentativa explícita após `interrupted`
> foi implementada na Frente 6/13 pela ADR-0028/`docs/38` (abaixo); reconnect, workers de
> provider e dispatch distribuído continuam fora do escopo; GUB-005 permanece parcial.

## 1. Resultado da menor fatia

A primeira implementação de GUB-005 deve permitir que um operador:

1. inicie uma tarefa elegível por `gubern runtime run` com uma identidade de dispatch persistida;
2. repita o mesmo comando sem criar outra Runtime Session nem executar outra vez o worker;
3. depois de um reinício, reconcilie explicitamente uma sessão não final como `interrupted`;
4. repita a recuperação e os comandos de leitura/replay sem perder evidências, alterar timestamps
   ou duplicar eventos, dispatches ou efeitos do worker.

Esta fatia prova recuperação consistente do **estado local de dispatch**. Ela não prova retomada
do trabalho dentro do worker nem exactly-once de seus efeitos. A implementação será considerada
concluída somente quando os testes de reinício, replay, falhas e fencing da seção 8 passarem.

## 2. Fronteiras e não objetivos

### Dentro do escopo

- Runtime Sessions locais `schema_version: 2` e leitura compatível dos registros v1.
- Identidade estável de dispatch e fingerprint do request antes da chamada ao host de execução.
- Replay idempotente de `runtime run` e de uma reconciliação explícita.
- Estado de sessão `interrupted`, fencing contra finalização tardia e auditoria metadata-only.
- Testes com worker fake e efeitos confinados a diretórios temporários/worktrees de teste.

### Fora do escopo

- Worker de provider, daemon, supervisor, reconnect, resume de stdout ou nova tentativa após
  `interrupted`.
- Leases, heartbeats, workers remotos, control plane remoto ou dispatch automático pelo scheduler.
- Mudanças nos estados/transições do Task Envelope, conclusão de tarefa, gates ou integração.
- Mudanças no protocolo NDJSON `gubern.runtime.v1`, nos perfis autorizados ou no sandbox.
- Rede, credenciais, OAuth, egress, billing, conectores, GUB-008, GUB-013 ou GUB-016.
- Limpeza automática de locks, sinais baseados em PID, expurgo ou migração de registros v1.

## 3. Estado atual e janelas de falha

A sequência atual cria o lock e uma sessão UUID nova, persiste `starting` e chama o host de
execução. O ledger é escrito pela CLI depois que o adapter já pôde iniciar o worker. A sessão e o
ledger são persistidos com durabilidade independente, sem transação única.

| Janela de interrupção | Evidência persistida possível | Decisão da fatia |
|---|---|---|
| Antes da sessão v2 estar durável | Lock residual pode existir; nenhuma sessão v2 válida | Não limpar automaticamente; após reconciliação manual do lock, uma nova criação é permitida porque o host ainda não pode ter sido chamado nessa sequência |
| Depois da sessão v2 e antes do host | Sessão `starting`; nenhum efeito do worker | Replay não inicia automaticamente; recuperação explícita marca `interrupted` |
| Durante o host/spawn | Sessão `starting`; dispatch e efeitos são incertos | Recuperação explícita marca `interrupted`; nunca redispatch automático |
| Depois de evento/efeito do worker e antes do registro final | Sessão `starting`, `running` ou `waiting`; resultado desconhecido | Preservar incerteza como `interrupted`; não inventar resultado nem reexecutar |
| Depois do registro final e antes do evento final no ledger | Sessão terminal; evento pode faltar | Replay conserva a sessão e repara os eventos com as mesmas chaves |
| Depois de `interrupted` e antes do evento de recuperação | Sessão terminal recuperada; evento pode faltar | Replay da recuperação conserva bytes/timestamps e repara o evento |
| Finalização tardia após recuperação | O processo anterior pode tentar gravar um resultado | Fencing preserva `interrupted`; a escrita tardia não reabre a sessão |

Um registro ou lock não final nunca será tratado, por si só, como prova de crash.

## 4. Contrato de identidade e persistência

### 4.1 Runtime Session v2

A sessão v2 manterá os metadados atuais e acrescentará, no mínimo:

- `schema_version: 2`;
- `dispatch_id`: SHA-256 do objeto canônico
  `{domain: "gubern.runtime.dispatch.v1", task_id, plan_revision}`. `plan_revision` usa
  `updated_at` quando presente; usa `created_at` somente quando `updated_at` e `last_transition`
  estão ausentes no envelope `queued` legado aceito pela ADR-0025;
- `request_sha256`: SHA-256 do objeto canônico
  `{domain: "gubern.runtime.request.v1", task, profile_id, command_sha256, limits, working_directory}`.
  `task` é o envelope limitado atual, `command_sha256` cobre executável/argumentos e `limits` contém
  timeout, CPU, memória, processos, tamanho de arquivo e saída efetivamente restringidos. Perfil e
  comando entram no hash, não em novos campos do protocolo NDJSON;
- `limits`: objeto obrigatório com os mesmos seis limites usados no fingerprint, incluindo
  `timeout_seconds`; seus valores permitem reconstruir o evento de início sem recarregar ou
  recalcular o perfil;
- `status`, agora admitindo `interrupted`;
- `recovered_at` e `recovery_reason: operator_confirmed_process_stopped` somente quando aplicáveis.

A canonicalização usa JSON UTF-8 sem whitespace, chaves de objetos ordenadas lexicograficamente de
forma recursiva e arrays na ordem existente; números precisam ser finitos e representáveis pelo
JSON. O UUID da sessão não participa de nenhum dos hashes. Ambos são hex SHA-256 minúsculo e terão
vetores fixos de teste. Objetivo, critérios, prompt, stdout, summary e demais conteúdos continuarão
fora do registro; somente seus hashes e metadados allowlisted serão persistidos. O leitor aceitará
v1 e v2 sem regravar v1. Campos desconhecidos, combinações inválidas ou timestamps contraditórios
falham fechados.

O `dispatch_id` limita a fatia a **um dispatch por revisão enfileirada da tarefa**. Se o mesmo
`dispatch_id` for encontrado com outro `request_sha256`, o comando falhará sem criar sessão, sem
evento novo e sem chamar o host. Uma tentativa adicional intencional exigirá outra decisão de
contrato; trocar o perfil não será um atalho para contornar essa regra.

Sessões v1 terminais permanecem apenas como histórico e não participam do replay v2; uma chamada
explícita posterior pode criar a primeira sessão v2 daquela revisão, mas não haverá deduplicação
retroativa contra o histórico v1. Uma v1 não final bloqueia essa criação até reconciliação manual
que produza um registro terminal válido. Nenhum comando v2 reescreverá ou declarará o resultado de
uma v1 incerta.

### 4.2 Ordem obrigatória

A consulta de identidade e o replay ocorrerão **antes do probe do sandbox**, de locks residuais ou
de qualquer chamada ao host. Para um dispatch novo:

1. validar plano, DAG, workspace, worktree, perfil e limites como já ocorre;
2. calcular `dispatch_id` e `request_sha256` e procurar uma sessão v2 correspondente;
3. se não houver sessão, verificar a cadeia atual do ledger; uma cadeia inválida impede criar a
   sessão, adquirir o lock de execução, sondar o sandbox ou chamar o host;
4. adquirir a exclusão mútua de execução por tarefa e repetir a consulta de identidade;
5. sondar o sandbox; indisponibilidade libera o lock sem criar sessão nem chamar o worker;
6. criar e sincronizar a sessão v2, incluindo `limits`, antes de qualquer chamada ao host;
7. acrescentar `task.runtime.session.started` pelo caminho estrito de auditoria, que verifica
   novamente a cadeia sob o lock do ledger; se esse append falhar, o host não será chamado;
8. somente após sessão e evento de início duráveis, chamar o host com as restrições atuais;
9. finalizar sob o lock de mutação por sessão, persistir o resultado autorizado e só então emitir
   o evento terminal derivado do registro relido; liberar os locks segundo a política existente.

Falha no probe, na criação da sessão ou no append de `started` seguirá um `finally` que remove a
sessão do mapa ativo em memória e tenta liberar o lock de execução sem chamar o host. A sessão já
persistida não será apagada: ela permanece como evidência `starting` para replay/recuperação. Se a
liberação também falhar, o erro e o lock residual serão reportados sem limpeza forçada.

Uma sessão existente será lida antes da tentativa de adquirir um lock residual, para que replay e
recuperação não dependam de apagar evidências. Locks de mutação/fencing terão validação estrita e
permanecerão visíveis ao diagnóstico; nenhum stale-lock detection automático será introduzido.

As etapas 3 e 7 fecham o caminho para escritas concorrentes feitas pelas APIs GUBERN: o append sob
o lock do ledger é a segunda verificação antes do host. Como não há transação entre arquivos,
corrupção externa posterior ao append pode deixar a auditoria pendente e será detectada na próxima
leitura/escrita; o desenho não promete detectar adulteração que também reconstrua validamente a
cadeia nem elimina esse risco de integridade já documentado para o ledger local.

### 4.3 Estados e fencing

`interrupted` será terminal para a sessão, não para o Task Envelope. A tarefa continuará `queued`;
`eligible` no scheduler continuará significando apenas que o DAG está satisfeito, não que existe
uma tentativa despachável. `runtime run` recusará nova execução dessa revisão enquanto o contrato
não tiver uma operação explícita de nova tentativa.

Finalização e recuperação usarão a mesma exclusão mútua por sessão. Antes de uma escrita final, o
emissor relerá o registro sob esse lock e só poderá gravar se `session_id`, `dispatch_id`,
`request_sha256` e um estado ainda não final corresponderem à sua sessão. A recuperação fará a
mesma validação antes de gravar `interrupted`. Essa comparação de identidade/estado persistidos é
o fence: se a finalização vencer, a recuperação recusa o terminal conhecido; se a recuperação
vencer, a finalização tardia não grava. Uma vez observada como `interrupted`, nenhum evento
tardio, close do processo ou retry de escrita poderá mudar seu estado, recuperar um resultado ou
apagar `recovered_at`. PID não participa do fence.

O lock de mutação ficará em `.gubern/runtime-locks/<session-id>.lock`, separado do lock de
execução `.gubern/runner-locks/<workspace-id>-<task-id>.lock`. O diretório terá modo `0700`; o
arquivo será criado com `wx`, modo `0600`, limite de 16 KiB e JSON estrito com `schema_version: 1`,
`operation_id` UUID, `session_id`, `task_id`, `workspace_id`, `operation` (`finish` ou `recover`)
e `started_at`. A liberação verificará a identidade/`operation_id` do lock adquirido. Um resíduo
bloqueia nova finalização/recuperação até inspeção manual; nenhum PID será usado para invalidá-lo.

A finalização mantém o lock de execução e depois adquire o lock de mutação. A recuperação adquire
somente o lock de mutação: ela pode operar com lock de execução residual e não o remove. Nenhum
caminho adquire esses locks em ordem inversa. `doctor` e `recovery plan` passarão a reconhecer o
tipo `runtime-session`, validar seus metadados e exibi-lo junto dos locks atuais, ainda somente
leitura e com os mesmos limites de varredura.

## 5. Replay e recuperação explícita

### 5.1 `gubern runtime run <task-id> --profile <id>`

- **Sem sessão correspondente:** segue a ordem da seção 4.2 e pode criar exatamente uma sessão.
- **Sessão v2 não final e mesmo fingerprint:** não chama o host; informa a sessão existente e a
  necessidade de reconciliação após confirmar o processo. Pode reparar somente o evento de início.
- **Sessão terminal e mesmo fingerprint:** não chama o host nem regrava a sessão; informa o estado
  persistido e repara os eventos aplicáveis. Texto e summary não serão reconstruídos, pois não são
  persistidos.
- **Fingerprint divergente, sessão malformada ou v1 não final na tarefa:** falha fechada, sem
  despachar e sem inventar replay/migração.
- **Chamadas concorrentes:** no máximo uma pode alcançar o host; as demais podem observar a mesma
  sessão ou receber o erro explícito de trabalho ativo, mas nunca criar outro dispatch.

### 5.2 `gubern runtime recover <session-id> --confirm-process-stopped yes`

A operação será deliberadamente estreita:

- para a primeira mutação, aceitará somente uma sessão v2 válida em `starting`, `running` ou
  `waiting`; uma sessão já `interrupted` será aceita exclusivamente como replay idempotente;
- aceitará somente o valor literal `yes` na flag de confirmação; ausência ou outro valor não
  alterará sessão, ledger ou lock. O valor confirma que o operador verificou que o processo
  anterior terminou;
- não testará PID, não enviará sinais e não afirmará ter verificado a afirmação do operador;
- verificará a cadeia do ledger sob o lock de mutação antes de alterar a sessão; uma cadeia já
  inválida impede a mutação. O append de recuperação ainda poderá falhar depois da gravação, caso
  tratado como auditoria pendente e reparável por replay;
- gravará `interrupted` e `recovered_at`, preservando os demais metadados válidos e sem criar
  `finished_at`, `result_status`, duração ou exit code desconhecidos;
- não removerá o lock de execução e não mudará o estado da tarefa;
- ao ser repetida, retornará a mesma recuperação sem regravar a sessão e reenviará somente os
  eventos necessários;
- recusará uma sessão já `succeeded`, `failed`, `cancelled` ou em outro terminal conhecido
  diferente de `interrupted`, cuja repetição é o replay descrito acima.

O diagnóstico continuará alertando sobre locks residuais. Uma política posterior de nova tentativa
precisará tratar locks e evidências sem reutilizar silenciosamente esta confirmação.

## 6. Auditoria e reparo

As chaves serão estáveis e exclusivas por sessão/operação:

| Evento | Idempotency key | Momento de ocorrência persistido |
|---|---|---|
| `task.runtime.session.started` | `runtime:v2:start:<session-id>` | `started_at` |
| `task.runtime.session.finished` | `runtime:v2:finish:<session-id>` | `finished_at` do término conhecido |
| `task.runtime.session.recovered` | `runtime:v2:recover:<session-id>` | `recovered_at` |

O append de `started` usa o caminho estrito de auditoria e precisa terminar com sucesso antes do
host; o helper best-effort que apenas emite aviso não pode autorizar essa transição. Replay usa os
mesmos payloads e timestamps do registro, incluindo `limits.timeout_seconds` no evento de início,
não valores recarregados ou recalculados do perfil.

Somente para as chaves com prefixo `runtime:v2:start:`, `runtime:v2:finish:` e
`runtime:v2:recover:`, o Event Ledger deverá comparar também `occurred_at`, `correlation_id` e
`actor`, além de tipo, workspace, proveniência e payload já comparados. Para essas chaves, apenas
`event_id`, `recorded_at`, `source_received_at`, sequência e hashes podem diferir no novo candidato.
Reutilizá-las com qualquer campo imutável divergente será erro, coberto por teste direto do ledger.

O prefixo v2 impede mudança retroativa do contrato: `task-transition:*`, `runtime:start:*`,
`runtime:finish:*` e demais chaves históricas conservam sua comparação atual, sem preencher ou
reescrever `occurred_at`. Em particular, o replay da ADR-0025 continuará sem exigir timestamp
estável novo, e seus testes existentes devem permanecer verdes. A Frente 4 não ampliará a
comparação estrita para todas as idempotency keys nem migrará eventos antigos.

Sessões `interrupted` emitem `recovered`, não um `finished` que fingiria observar o término do
worker. Se o append falhar **depois** de uma mutação já durável, a CLI informará auditoria
pendente; uma repetição válida repara a lacuna. Uma cadeia inválida **antes** da operação impede
novo dispatch ou recuperação. Essas duas situações não serão confundidas.

A memória do adapter não será autoridade para status ou auditoria. Uma finalização só atualizará o
registro em memória depois da escrita persistida e autorizada pelo fence; depois ela relerá o
registro. Se a recuperação vencer, a finalização tardia retornará o estado `interrupted` persistido
e não emitirá `finished`. Se a gravação final falhar, inclusive quando rename tiver ocorrido mas
`fsync` falhar, a CLI relerá o arquivo: só auditará um terminal se a leitura o confirmar; se o estado
continuar não final ou estiver ilegível, não emitirá evento terminal e informará persistência
incerta. `session_end`, output e eventos de auditoria refletirão esse registro autoritativo; texto
eventualmente já exibido antes da falha não será tratado como resultado persistido.

Não haverá payload com objetivo, critérios, prompt, summary, texto, tool arguments, paths do host,
credenciais ou conteúdo do worker. `ledger verify` deverá continuar válido após todos os replays.

## 7. Definition of Ready para a Frente 4/13

| Item | Decisão pronta para implementação |
|---|---|
| Objetivo observável | Uma sessão v2 sobrevive ao restart; replay não gera nova sessão/spawn/efeito; incerteza vira `interrupted` somente por ação explícita e auditável |
| Owner e workspace | GUBERN Core; workspace técnico local `gubern`; nenhum workspace de negócio ou tenant é acessado |
| Dependências | GUB-003; ADR-0009, ADR-0011, ADR-0022, ADR-0024, ADR-0025 e ADR-0027; runner e Runtime Adapter locais existentes |
| Risco e autoridade | L1, mutação local restrita a estado de teste/implementação; a operação futura `runtime recover` exige confirmação humana explícita. Nenhuma mudança de RBAC, grant, credencial ou autoridade |
| Dados/caminhos permitidos | Código e testes do core; `.gubern/runtime-sessions`, locks e ledger somente em fixtures temporárias. Nenhum `.env`, sessão de CLI, segredo ou dado de cliente |
| Caminhos proibidos | Providers/redes, configurações privadas, worktrees de usuário, estados reais `.gubern`, lifecycle de negócio e integrações externas |
| Write set esperado | `src/runtime-adapter.ts`, um módulo de recuperação somente se separar a invariante, `src/cli.ts`, `src/event-ledger.ts`, `src/recovery-inspection.ts`, `contracts/runtime-session.schema.json`, testes focados (incluindo `test/event-ledger.test.ts`) e documentos/comandos afetados |
| Write set excluído | `contracts/task-envelope.schema.json`, transições de `src/task-scheduler.ts`, runner profiles, sandbox, providers, conectores e APIs remotas; qualquer exceção exige nova revisão de escopo/ADR |
| Runtime, budget e timeout | Node.js 22.16+ e `node:test`, sem provider, tokens ou custo de modelo; workers fake locais, sem rede; cada teste que controla processos terá timeout determinístico de até 30 segundos e cleanup obrigatório |
| Conexões/grants/aprovações | Nenhuma conexão ou grant. Push/PR seguem o fluxo L2 normal. A confirmação de processo parado pertence ao operador da recuperação e não é aprovada pelo agente |
| Critérios e testes | Matriz da seção 8, `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes |
| Condição de parada | Entregar somente identidade v2, replay, `interrupted`, fencing, auditoria e testes. Não iniciar retry/reconnect nem declarar GUB-005 completo |

## 8. Matriz obrigatória de aceite

Os testes unitários de falha usarão injeção no host de execução. Pelo menos um teste de integração
usará um processo CLI separado e um worker fake local, com cleanup garantido do grupo de processos;
nenhum teste dependerá de provider, rede ou estado real do usuário.

| ID | Cenário e prova exigida |
|---|---|
| R1 | Sucesso + replay: sessão e `started` são duráveis antes do host; há uma sessão e uma chamada ao host. Repetir retorna o mesmo UUID/status sem probe nem novo spawn, mantém os bytes e deixa um único evento de início e um de término |
| R2 | Concorrência: duas chamadas para o mesmo dispatch produzem no máximo uma sessão/spawn; a outra observa a mesma sessão ou trabalho ativo; retry posterior é replay |
| R3 | Crash depois da sessão e antes do host, incluindo falha no append de `started`: o host nunca é chamado; após nova instância/processo, a recuperação exige `--confirm-process-stopped yes`, marca `interrupted` e repara os eventos aplicáveis |
| R4 | Crash depois que o host iniciou e antes do resultado persistido: um marcador de efeito local permanece com contagem 1; recuperar e repetir `runtime run` não cria nova sessão nem incrementa o efeito |
| R5 | Reinício real: encerrar o processo controlador de forma abrupta nos pontos R3 e R4; limpar somente os processos fake remanescentes; recuperar sem duplicar dispatch/efeito e sem apagar evidências |
| R6 | Ledger ausente: simular a janela persistindo o estado sem o append correspondente, sem remover eventos intermediários de uma cadeia válida; replay repara início/término/recuperação com os mesmos timestamps, ator, correlação, payloads e chaves, inclusive `timeout_seconds`, sem regravar sessão |
| R7 | Recuperação repetida: mesmo `recovered_at`, bytes inalterados, um único evento `recovered`, nenhum evento `finished` inventado e ledger íntegro |
| R8 | Finalização tardia: depois de `interrupted`, a escrita de sucesso/falha é bloqueada; memória, `session_end` e output usam o registro recuperado, nenhum `finished` contraditório é anexado e não há novo efeito. Falha de I/O cuja releitura não confirma um terminal igualmente não emite evento terminal |
| R9 | Falha fechada: confirmação ausente/diferente de `yes`, fingerprint divergente, JSON/campos inválidos, v1 não final ou lock de mutação residual impedem a operação. Cadeia inválida antes de dispatch/recuperação impede sessão, probe, host e mutação; falha de append após mutação segue R6/R7 |
| R10 | Terminal conhecido: recuperação de `succeeded`, `failed`, `cancelled` e demais terminais é recusada sem escrita; replay de um terminal válido não reexecuta o worker |
| R11 | Privacidade/diagnóstico: registros/eventos não contêm conteúdo proibido; `doctor`/`recovery plan` continuam read-only, tratam `interrupted` como terminal e exibem locks residuais de execução e `runtime-session` com metadados validados |
| R12 | Contrato: vetores fixos de `dispatch_id`/`request_sha256`, persistência estrita de `limits`, leitura v1/v2 e validação de `interrupted`/recuperação passam; o protocolo NDJSON e o Task Envelope permanecem inalterados. O ledger rejeita divergência de `occurred_at`, ator ou correlação somente nas três chaves `runtime:v2:*` definidas na seção 6; replays históricos da ADR-0025 e das chaves v1 continuam compatíveis |

A contagem de spawns e efeitos será observada por instrumentação do host fake e por arquivos de
fixture, não inferida apenas da saída da CLI. Todo teste deverá afirmar também ausência de sessões,
eventos e efeitos adicionais, e não apenas a presença do estado esperado.

## 9. Evolução posterior

Reconnect/resume exigirá protocolo de worker com identidade durável, reconciliação de resultado e
idempotência de efeitos. Nova tentativa após `interrupted` exigirá prova de término da anterior,
política explícita de retry e tratamento de locks. Daemon, leases e heartbeats distribuídos
pertencem a GUB-016. Nenhum desses itens é pré-requisito para a menor fatia, mas nenhum poderá ser
introduzido implicitamente por ela.

A política de nova tentativa foi desenhada na Frente 5/13 pela ADR-0028 e por
[`docs/38`](38-runtime-retry-after-interrupted.md): operação explícita e singular por sessão
`interrupted`, identidade de tentativa v3, duas confirmações literais do operador, locks residuais
fail-closed e limite honesto de que efeitos do worker não têm exactly-once nesta fatia. A
implementação foi entregue na Frente 6/13 (registro em `docs/38` seção 12): identidade v3 e
cadeia de tentativas, `runtime retry` singular com duas confirmações literais, interação de
`runtime run` com a tentativa mais recente, fencing, locks residuais fail-closed e auditoria
`runtime:v3:*`.

## 10. Registro da implementação local

- O contrato persistido está em `contracts/runtime-session.schema.json`; o leitor aceita v1/v2
  sem regravação, o writer cria v2 no dispatch inicial e v3 somente pelo retry explícito da
  ADR-0028. O protocolo NDJSON e o Task Envelope não mudaram.
- `gubern runtime retry <session-id> --profile <id> --confirm-process-stopped yes
  --confirm-unknown-effects yes` cria no máximo uma tentativa v3 por sessão `interrupted`
  anterior; repetir é replay sem probe/spawn. `runtime run` relata a tentativa mais recente da
  cadeia válida e nunca retrya implicitamente (detalhe e matriz N1–N12 em `docs/38`).
- `gubern runtime run` calcula `dispatch_id`/`request_sha256`, repara eventos por replay e só chama
  o host depois que sessão e `runtime:v2:start:<session-id>` estão duráveis.
- `gubern runtime recover <session-id> --confirm-process-stopped yes` grava somente `interrupted`,
  sem `finished_at`, resultado, exit code ou duração inventados. A repetição preserva bytes e
  `recovered_at` e repara somente os eventos aplicáveis.
- A finalização e a recuperação usam `.gubern/runtime-locks/<session-id>.lock`; o fence relê a
  identidade e o estado antes de autorizar escrita/evento. `doctor` e `recovery plan` exibem esse
  lock como `runtime-session` e continuam somente leitura.
- `test/runtime-recovery.test.ts`, `test/runtime-restart.test.ts`, `test/runtime-adapter.test.ts`,
  `test/event-ledger.test.ts` e `test/cli.test.ts` cobrem a matriz R1–R12, incluindo dois processos
  CLI separados, encerramento abrupto e worker fake local sem rede. O fixture de restart injeta um
  host fake no `runCli`: ele **não exercita Bubblewrap** e não é evidência de sandbox suportado.
  A execução sandboxed real continua condicionada aos pré-requisitos de `runner doctor` em um
  ambiente Linux suportado.
