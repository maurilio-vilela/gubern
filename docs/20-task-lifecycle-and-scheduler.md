# 20 — Task lifecycle e scheduler local

## Objetivo e escopo

Esta entrega transforma os planos persistidos em tarefas consultáveis e numa fila local
dependente de DAG. Ela é uma camada de coordenação e controle, não um executor. Não inicia
agentes, workers, scripts, shells, testes de projeto nem chamadas de rede.

## Estados e transições expostas na CLI

| Estado | Significado |
|---|---|
| `draft` | Plano recém-criado, ainda não revisado |
| `ready` | Operador local revisou e aceitou o plano para a fila |
| `queued` | Tarefa persistida na fila local |
| `running` | Reservado para um runtime futuro |
| `waiting_approval` | Reservado para o gateway de aprovação futuro |
| `completed` | Reservado para confirmação do runtime e quality gates |
| `failed` | Reservado para falha reportada pelo runtime |
| `cancelled` | Tarefa cancelada antes do dispatch nesta primeira fatia |

Transições que a CLI permite:

- `draft → ready`: revisão explícita pelo operador; exige objetivo, nível de risco e ao
  menos um critério de aceite.
- `ready → queued`: adiciona a tarefa à fila local.
- `draft/ready/queued → cancelled`: cancela uma tarefa que ainda não foi despachada.

A CLI não permite simular estados de execução, aprovação, sucesso ou falha. Esses estados
são definidos para compatibilidade do contrato e só poderão ser escritos por componentes
de runtime/gateway autorizados em fatias futuras. Estados finais não podem ser reabertos
pela CLI atual.
Repetir o comando com a tarefa já no estado alvo é replay idempotente (ADR-0025), não erro.
Com `last_transition` válida correspondente ao estado atual, o plano não é regravado, nenhum
timestamp muda e o evento do ledger é reenviado com a mesma idempotency key — o ledger
deduplica o evento existente ou preenche o evento ausente da janela entre a gravação do plano
e o append. Planos legados sem `last_transition` aceitam a repetição sem escrita e sem
inventar evento; auditoria histórica não é reconstruída.

## Envelope formal e leitura

`contracts/task-envelope.schema.json` descreve o contrato completo persistido, com os mesmos
campos e estados aplicados por `validateTaskEnvelope` em toda leitura. O exemplo versionado em
`config/task-envelope.example.json` e testes estruturais verificam required, propriedades,
status, orçamento, dependências e metadados de transição. Não há validador JSON Schema genérico
ou dependência adicional: a conformidade é entre schema, validador runtime e fixtures.

Campos ausentes ou desconhecidos, valores inválidos e estados legados fora do lifecycle atual
falham fechados. `gubern plan show <task-id>` retorna um envelope completo e `gubern plan list`
retorna um array JSON ordenado. Ambos são read-only e não criam `.gubern`; somente as formas
posicionais exatas são subcomandos. `plan list` aceita somente `--config`, `--status <status>`
(um dos estados do envelope, exatamente uma vez) e `--workspace <id>` (uma vez, validado no
registry configurado, mesmo precedente de `ledger summary`): o filtro é somente leitura sobre
os envelopes já validados, preserva a ordem de `created_at`/Task ID e não transiciona nem
despacha nada. A primeira fatia local do planner GUB-004 é somente a projeção DAG somente
leitura abaixo e este filtro de listagem; decomposição automática, proposta de runtime e
qualquer dispatch continuam separados e não são autorizados por esta documentação.

## Dependências e integridade do DAG

O plano aceita `--depends-on <task-id>` repetido. Na criação, toda dependência deve:
- existir no diretório local de planos;
- pertencer ao mesmo workspace da nova tarefa;
- não estar cancelada;
- ser única e referenciar um Task ID válido.

A leitura da lista e o scheduler validam referências, fronteiras de workspace e ciclos do
grafo. O DAG é validado novamente antes de uma transição para `ready`. Alterar diretamente
os JSONs locais pode invalidar o grafo e bloquear a consulta até a correção.

`gubern plan dag` (somente leitura; aceita apenas `--config`, `--output json` e
`--workspace <id>` uma vez, validado no registry configurado) projeta esse
grafo já validado em níveis topológicos determinísticos: nível 0 sem dependências, nível `n`
com dependências em níveis menores, desempate por `created_at` e Task ID. Cada nó expõe
workspace, estado, risco, objetivo, `dependencies`, `blocked_by` (dependências ainda não
`completed`, mesma semântica do scheduler) e `level`. A forma texto é a revisão legível antes
do dispatch; `--output json` emite `{total_tasks, level_count, levels, nodes}`. A projeção não
cria estado, não transiciona tarefas, não despacha workers e falha fechada sobre envelope ou
grafo inválido pela mesma validação da lista de planos. O filtro por workspace é aplicado
depois dessa validação completa (`listTaskPlans`): um grafo inválido fora do workspace
filtrado continua falhando fechado, e um filtro sem casamento em texto é distinto do estado
vazio.

## Fila e elegibilidade

A tarefa em `queued` continua na fila mesmo quando dependências não foram concluídas. O
scheduler calcula:

- **eligible**: todas as dependências estão em `completed` (ou a tarefa não tem dependências);
- **blocked**: uma ou mais dependências ainda não estão em `completed`.

A saída identifica as dependências bloqueadoras. Não há dispatch automático, reserva de
worker, concorrência, lease, retry nem wave execution nesta versão.

`gubern task scheduler --workspace <id>` (somente leitura; aceita apenas `--config` e
`--workspace <id>` uma vez, validado no registry configurado) projeta somente a fila do
workspace exato sobre a fila já derivada por `getSchedulerQueue`/`listTaskPlans` — a mesma
validação completa do grafo: um grafo inválido fora do workspace filtrado continua falhando
fechado, e um filtro sem casamento na fila é distinto da fila vazia. Não escreve, não
transiciona, não despacha e não cria `.gubern` em projeto vazio; as demais operações de
`task` preservam a preparação de estado existente.

A ADR-0027 e [`docs/37-durable-local-dispatch-recovery.md`](37-durable-local-dispatch-recovery.md)
definem o desenho e a Definition of Ready de uma futura recuperação local de Runtime Sessions.
Esse desenho não altera o lifecycle implementado: a tarefa permanece `queued`, `interrupted` é um
estado proposto somente para a sessão e nenhuma nova tentativa ou transição está autorizada por
esta documentação.

## Persistência, concorrência e auditoria

O estado atual permanece no arquivo `.gubern/plans/<task-id>.json`, preservando o Task
Envelope original. Transições são gravadas com arquivo temporário, `fsync` e rename
atômico, com permissões `0600`. Um lock exclusivo por tarefa impede duas transições
simultâneas. Após o rename, o diretório de planos também recebe `fsync` para persistir a
entrada do arquivo em filesystems que honram essa operação. Lock remanescente após encerramento abrupto exige inspeção manual, sem
remoção automática.

O Event Ledger registra apenas workspace, correlation/idempotency IDs, estado anterior e
seguinte e quantidade de dependências. Objetivo, critérios de aceite, contexto e conteúdo
do plano não são copiados para o ledger. Arquivo de estado e Event Ledger são dois recursos
locais: cada escrita é atômica isoladamente, mas ainda não existe transação ACID entre eles.
Cada transição real grava atomicamente no plano `updated_at` e o metadado estrito
`last_transition` (`from`, `to`, `at`, com `at === updated_at`). A leitura valida esse
metadado de forma fail-closed: campos exatos, estados e timestamps válidos, `to` igual ao
estado atual e apenas os pares permitidos; metadado malformado bloqueia a leitura até correção
manual e nunca autoriza replay (ADR-0025).

## Comandos

```bash
gubern plan show <task-id>
gubern plan list [--status <status>] [--workspace <id>]
gubern plan dag [--output json] [--workspace <id>]
gubern task list [--status <status>] [--workspace <id>]
gubern task show <task-id>
gubern task ready <task-id>
gubern task queue <task-id>
gubern task cancel <task-id>
gubern task scheduler [--workspace <id>]
```

## Critérios de aceite cobertos

- Dependência inexistente, duplicada, cancelada ou de outro workspace é rejeitada.
- Ciclos e referências inconsistentes bloqueiam leitura/scheduler.
- `plan dag` atribui níveis topológicos determinísticos com `blocked_by` coerente, sem escrita;
  duplicidade, referência ausente, cross-workspace e ciclo falham fechados na projeção pura.
- `plan dag --workspace` filtra somente leitura pelo workspace do registry sobre os planos já
  validados; um grafo inválido fora do filtro continua falhando fechado antes da projeção.
- `plan list --status/--workspace` filtra somente leitura por estado exato e workspace do
  registry, preservando a ordem validada; status/workspace inválidos, repetidos ou opção
  desconhecida falham fechados sem escrita.
- `task list --status/--workspace` reutiliza a mesma projeção pura de `plan list`, com a
  mesma validação fail-closed e leitura somente leitura sem criar estado; um grafo
  inválido continua bloqueando a leitura antes do filtro e nenhum envelope é
  transicionado.
- `task show <task-id>` lê somente leitura sem criar estado: aceita somente `--config`
  (no máximo uma vez) e valida o Task ID antes de qualquer leitura; sem estado ou sem
  plano, falha fechado com `Plano não encontrado: <id>.` sem criar artefato, e a saída
  (projeção de identidade/status/dependências do envelope) não muda; `ready`/`queue`/
  `cancel` mantêm a preparação de estado existente.
- `task scheduler --workspace` filtra somente leitura por workspace exato do registry
  sobre a fila já validada pela lista completa; um grafo inválido fora do filtro continua
  falhando fechado antes da projeção e nenhum envelope é escrito ou transicionado.
- Transições ilegais e reabertura de tarefa cancelada são rejeitadas.
- Estado sobrevive ao encerramento do processo CLI.
- A fila informa elegibilidade e dependências bloqueadoras sem iniciar processos.
- Eventos são metadata-only e não incluem objetivos ou critérios.
- Repetir ready/queue/cancel no estado alvo é replay idempotente e repara evento ausente no
  ledger sem duplicar nem alterar timestamps do plano (ADR-0025).
