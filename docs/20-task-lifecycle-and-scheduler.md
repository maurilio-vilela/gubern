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
leitura abaixo e este filtro de listagem; decomposição automática a partir de texto livre
e qualquer dispatch continuam separados (a avaliação somente leitura de proposta
estruturada e sua materialização explícita em planos `draft` com `--apply` estão na seção
de decomposição abaixo).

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

## Decomposição estruturada proposta (`plan decompose`, GUB-004)

`gubern plan decompose --file <path-dentro-do-projeto> [--config] [--apply] [--output json]`
avalia uma proposta **estruturada e fornecida pelo operador** — nunca uma
decomposição automática a partir de texto livre. Sem `--apply`, a avaliação é
somente leitura quanto ao estado: nunca cria `.gubern`, nunca persiste envelope,
nunca cunha Task ID, nunca transiciona e nunca despacha; a criação posterior de
cada passo continua pelo fluxo existente `gubern plan`, com revisão humana antes
de `ready`/`queue`. Com a flag explícita `--apply` (ver **Materialização
validada** abaixo), somente essa avaliação já validada vira planos `draft` —
ainda sem transição, seleção de provider/modelo ou dispatch.

A proposta é um JSON estrito de forma fechada (`version: 1`, `objective`,
`workspace_id` e `steps` de 1 a 100; ver
[`config/plan-decomposition.example.json`](../config/plan-decomposition.example.json)).
Cada passo declara `key` simbólica estável e única, `objective`,
`dependencies` por chave (opcional, padrão vazio), `risk_level`,
`acceptance_criteria` não vazios e `budget` pelo mesmo contrato do envelope;
`logical_profile` é opcional. Campos desconhecidos, objetivo ou critérios
vazios, risco/orçamento fora do contrato do envelope, chave duplicada,
dependência desconhecida, dependência de si mesmo, ciclo e perfil lógico não
catalogado falham fechados na avaliação pura (`src/plan-decomposition.ts`).

O arquivo é lido somente dentro da raiz do projeto: arquivo regular
não-symlink de até 256 KiB, aberto com `O_NOFOLLOW`, com identidade
(revalidada no handle) e caminho canônico dentro do projeto; JSON inválido,
arquivo fora do projeto, symlink ou diretório falham fechados sem criar
estado. O `workspace_id` da proposta precisa constar no registry
configurado. A avaliação expõe níveis topológicos determinísticos (ordem de
entrada preservada dentro do nível), o risco geral como máximo dos passos e,
por passo com perfil, a capability do catálogo local com as flags de
política copiadas sem efeito de execução — sempre `unverified`, sem
selecionar provider/modelo concreto, nos termos de `docs/29`; o orçamento é
ecoado apenas como teto declarado (`cost_verification: unverified`,
`reservation: none`). `--output json` emite
`{objective, workspace_id, overall_risk_level, total_steps, level_count, levels, steps, dispatch_authorized: false, envelope_persisted: false, task_ids_minted: false}`.

Desenho futuro, **não implementado**: um roteiro estruturado com `defaults`
declarados pelo operador expandindo deterministicamente para esta proposta v1 está
desenhado em [ADR-0058](adr/ADR-0058-deterministic-script-decomposition.md) (**Proposto**),
com implementação `PENDENTE DE APROVAÇÃO HUMANA`. Até lá, nada além desta seção existe.

### Materialização validada (`plan decompose --apply`, Frente 56)

Decisões de entrada fixadas antes da escrita: **(1) validação completa antes
de qualquer escrita** — a proposta inteira (parser estrito, ciclo,
dependências, risco/orçamento pelo contrato do envelope, perfil lógico contra
o catálogo local, `workspace_id` no registry configurado, além do grafo de
planos já persistido quando ele existe) é avaliada antes de cunhar o primeiro
Task ID; proposta inválida não cria estado nem envelope parcial conferível.
**(2) Fronteira de escrita mínima e auditável** — cada passo vira um envelope
`draft` no mesmo workspace, com `dependencies` já remapeadas das chaves
simbólicas para os Task IDs cunhados (ordem das dependências declaradas
preservada), `context_refs`/`constraints` vazios e o mesmo formato,
persistência atômica por arquivo e evento metadata-only `task.plan.created`
(mesma chave de idempotência `plan:<task-id>`) do fluxo `gubern plan`. O
`logical_profile` avaliado **não** é persistido como `runtime_profile` (são
conceitos distintos) nem seleciona provider/modelo. Não há transação ACID
entre os vários planos nem entre planos e ledger: uma falha de I/O no meio é
relatada com a contagem já persistida, sem alegar atomicidade, e o estado
parcial resultante deve continuar visível em `ledger gaps`/`alerts`. Reaplicar
a mesma proposta cunha IDs novos (não há idempotência alegada nesta fatia) e
nunca envolve dispatch. **(3) Confirmação explícita por flag** — sem `--apply`
nada é persistido nem cunhado; a flag é aceita somente sem valor (`--apply`),
como `--apply=yes` ou `--apply yes`, exatamente uma vez — valor estranho,
repetição ou opção desconhecida falham fechados antes de qualquer escrita.

A materialização persiste em ordem topológica determinística (mesma ordem de
`steps` da avaliação), cria cada envelope somente se o arquivo alvo ainda não
existe (nunca sobrescreve), e não transiciona nenhum passo: todos nascem
`draft` para revisão humana antes de `ready`/`queue` pelo fluxo existente. Com
`--output json`, emite `{objective, workspace_id, overall_risk_level,
total_steps, level_count, levels, materialized: true, envelope_persisted:
true, task_ids_minted: true, dispatch_authorized: false, atomic: false,
task_ids_by_key, steps}` — onde `task_ids_by_key` é o mapa chave simbólica →
Task ID criado e cada `steps[]` traz `key`, `task_id`, `level`, `status:
"draft"`, dependências já remapeadas para Task IDs, risco, perfil lógico,
capability (`unverified`/`absent`) e orçamento declarado
(`cost_verification: unverified`, `reservation: none`). A forma texto lista o
mesmo mapa por nível e lembra que revisão humana precede `ready`/`queue`.

### Revisão validada de plano `draft` (`plan revise`, Frente 58)

`gubern plan revise <task-id> [--config] [--output json] [--objective <texto>]
[--risk <L0-L4>] [--accept <texto>]... [--constraint <texto>]...
[--context-ref <ref>]... [--depends-on <task-id>]... [--max-cost <número>]
[--currency <ISO>] [--timeout <segundos>]` corrige, no próprio arquivo do
plano, um envelope que ainda está em `draft` — criado por `gubern plan` ou
pela materialização de `plan decompose --apply` — antes de qualquer
transição para `ready`/`queue`. É a revisão humana do DAG antes do dispatch
que faltava ao GUB-004; não decompõe texto livre, não seleciona
provider/modelo, não reserva orçamento e não despacha nada.

Decisões de entrada fixadas antes da escrita: **(1) somente `draft` é
editável** — plano ausente, qualquer outro estado, Task ID inválido, opção
fora do conjunto fechado, opção simples repetida ou revisão sem nenhum
campo editável falham fechados sem escrita nem evento; nenhuma revisão
transiciona o plano, e a reserva de orçamento da Frente 57 continua
exigindo uma resolução fresca sobre o envelope revisado. **(2) Validação
completa antes da escrita** — o envelope resultante inteiro passa por
`validateTaskEnvelope` e o grafo de todos os planos persistidos é validado
com o envelope revisado aplicado em memória (`listTaskPlans` sobre o estado
existente, dependência cancelada recusada como na criação, depois a
validação de referências, fronteira de workspace e ciclos); entrada que
introduza ciclo, dependência ausente, cancelada ou de outro workspace,
duplicidade ou campo inválido é recusada sem tocar o arquivo persistido.
**(3) Escrita única e auditável** — substituição pelo mesmo formato e pela
persistência atômica por arquivo dos planos (temporário `0600` + `fsync` +
rename + `fsync` do diretório, sob o lock exclusivo por tarefa já usado
pelas transições), preservando `task_id`, `workspace_id`, `status: draft`,
`created_at` e todos os campos não editados, com `updated_at` novo; em
seguida, um único evento metadata-only `task.plan.revised` no ledger
(correlation = Task ID; chave de idempotência vinculada ao `updated_at` da
revisão, para que revisões sucessivas do mesmo plano gerem eventos
distintos), contendo somente os nomes dos campos alterados
(`changed_fields`/`changed_field_count`) e contadores — nunca o objetivo ou
os critérios novos. Não há transação ACID entre plano e ledger: se o
registro do evento falhar depois da escrita do plano, o aviso é relatado e
a lacuna segue visível em `ledger gaps`/`alerts`, sem retrofabricar
evidência. **(4) Nenhuma inferência** — campos não editáveis (inclusive
qualquer `runtime_profile`, `requested_by`, `deadline` e
`budget.max_model_calls`) permanecem exatamente como persistidos e nada é
preenchido por ausência.

Semântica das opções: os campos editáveis são nomeados pelas opções já
existentes de criação, acrescidas de `--objective` (nomeado porque o
positional de `plan revise` é o Task ID). `--objective`, `--risk`,
`--max-cost`, `--currency` (normalizada para maiúsculas, como na criação) e
`--timeout` valem no máximo uma vez cada. As listas `--accept`,
`--depends-on`, `--constraint` e `--context-ref` são repetíveis e, quando
presentes, **substituem** o campo inteiro (`acceptance_criteria`,
`dependencies`, `constraints`, `context_refs`); quando ausentes, o campo é
preservado. Limitação explícita: esvaziar uma lista (`dependencies: []`)
não é expressível por estas opções — para remover todas as dependências, o
operador corrige o plano por outro meio antes do dispatch, e a leitura
continua validando o grafo. Uma revisão cujos valores são idênticos aos já
persistidos é recusada sem escrita (não altera nenhum campo), evitando
churn de `updated_at` e eventos vazios. `--output json` imprime exatamente
o envelope persistido após a revisão, no mesmo formato de `plan show`;
sem ele, a saída texto lista os campos alterados e declara que o plano
permanece `draft` sem transição, reserva ou dispatch. A forma exata de
dois posicionais `revise <task-id>` é o subcomando; qualquer outra forma
começando por "revise" (por exemplo, um objetivo de três palavras) continua
criando um plano pelo fluxo de `gubern plan`.

### Análise de risco estruturada de plano persistido (`plan risk`, Frente 64)

`gubern plan risk <task-id> [--config] [--output json]` é um diagnóstico local
somente leitura dos riscos estruturais de um plano já persistido, derivado
somente dos campos do contrato do envelope e do grafo já validado. Não
transiciona, não despacha, não reserva orçamento e não inventa score, peso,
probabilidade nem limiar fora do contrato.

Decisões de entrada fixadas antes da escrita: **(1) somente leitura
fail-closed** — nunca cria `.gubern` em projeto vazio, nunca escreve
plano/evento e nunca transiciona; o Task ID é validado (mesmo formato do
envelope) antes de ler qualquer estado, e plano ausente falha fechado com
`Plano não encontrado: <id>.` sem artefato, no precedente de `plan show`;
as opções são fechadas (`--config` e `--output json`, cada uma no máximo uma
vez) e validadas antes da leitura. **(2) Fonte e determinismo** — os achados
saem somente de `risk_level` frente ao teto declarado
`budget.max_estimated_cost`, de `deadline` frente ao instante de referência,
de `dependencies` e dos estados das dependências no mesmo workspace
(semântica `blocked_by` do DAG/scheduler) e da presença de `runtime_profile`,
sobre os planos validados por `listTaskPlans`. O relógio é injetável no
núcleo puro (`buildTaskPlanRisk(plans, taskId, reference)`); a CLI usa o
instante atual e projeta esse instante como `reference_at`. Semântica do
limiar fixada: `deadline_overdue` somente quando `deadline` é
**estritamente anterior** ao instante de referência — um `deadline` igual à
referência ainda não está vencido. **(3) Conjunto fechado de achados** com
severidade local explícita, nesta ordem determinística: uma entrada
`dependency_not_completed` (`blocking`) por dependência declarada cujo
estado persistido não é `completed` (ordem declarada preservada, com
`dependency_id`/`dependency_status`); `high_risk_zero_budget_ceiling`
(`blocking`) quando `risk_level` é `L3`/`L4` e o teto declarado
`budget.max_estimated_cost` é zero ou ausente (o valor declarado continua
`unverified`, nunca quota oficial); `high_risk_without_runtime_profile`
(`warning`) quando `risk_level` é `L3`/`L4` e `runtime_profile` está ausente
ou vazio após `trim`; `deadline_overdue` (`warning`) no limiar acima. A
projeção é `{task_id, workspace_id, status, risk_level, blocked_by,
deadline, reference_at, findings, counts {total, blocking, warning,
by_code}, cost_verification: "unverified", dispatch_authorized: false}` —
contadores são contagem dos achados, nunca score, autorização ou alegação
de custo/quota; nenhum achado altera `plan dag`, `task ready` ou qualquer
transição, e a projeção é estrutural, sem supressão por estado do próprio
plano. **(4) Grafo/envelope inválido falha fechado antes de qualquer
saída** — além da validação da lista, a projeção pura revalida o grafo via
`buildTaskPlanDag` (duplicidade, referência ausente, dependência fora do
workspace, autorreferência e ciclo), inclusive para planos fora do alvo.
**(5) Nenhuma inferência** — diagnosticar não transiciona para `ready`, não
cria plano novo, não reserva orçamento (`route reserve` continua o verbo
próprio, com resolução fresca) e não seleciona runtime/provider/modelo.

Com `--output json`, a saída é exatamente a projeção acima; sem ele, o
texto lista tarefa, workspace/estado/risco, referência, `blocked_by`, os
achados por severidade e declara que o diagnóstico é somente leitura. A
forma exata de dois posicionais `risk <task-id>` é o subcomando; qualquer
outra forma começando por "risk" continua criando um plano pelo fluxo de
`gubern plan`, como os demais subcomandos de plano.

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
locais: cada escrita é atômica isoladamente, mas **não existe transação ACID entre eles** —
o que existe é recuperação determinística e auditável dos estados intermediários visíveis
(ADR-0049 §6), nunca atomicidade instantânea entre arquivos.

A transição transacional do par plano+ledger (ADR-0049, Camada 8 C8-01 a C8-06) roda **somente
por chamada explícita** à API `transitionTaskTransactional` — o caminho vigente
(`transitionTask`, ADR-0025) permanece o padrão desligado e inalterado. O protocolo ordena:
validação pura, locks em ordem fixa tarefa → ledger, intenção durável em
`.gubern/transactions/<tx-id>.json` (`prepared`, 0600, metadata-only: ids, par de estados,
timestamps e hashes do plano) **antes** de qualquer efeito, efeito no plano, evento no ledger
com a mesma idempotency key e commit durável do journal como último passo — sucesso nunca é
reportado antes dele. Na convergência (abertura da escritora e recuperações explícitas
`recoverTaskTransitionIntent`/`recoverPendingTaskTransitionIntents`), cada janela de crash é
reconciliada pela tabela do §4 do ADR: abort sem efeito, roll-forward re-derivado conferindo
`after_hash`, anexo do evento faltante ou simples commit quando os dois efeitos já pousaram;
qualquer outra combinação — inclusive journal corrompido/adulterado, quarentenado por
renomeação preservando os bytes originais (C8-04) — é quarentena fail-closed com erro estável
PT, sem aplicar, desfazer ou inventar estado. O comando explícito de reparo de quarentena
segue fora de escopo (§8.4). A inspeção somente leitura
(`inspectTaskTransitionIntents`/`listTaskTransitionIntents`) nomeia pendências e corrompidos
sem escrever nada nem criar o diretório.

**Retenção dos journals (ADR-0049 §5, C8-06):** não há limpeza automática nem valor universal —
a retenção permanece indefinida até decisão explícita do operador (ADR-0024/`docs/35`). A
única remoção implementada é a poda explícita `pruneCompletedTaskTransitionIntents`, que exige
`retention_seconds` informado na chamada (sem padrão) e só remove intenções `committed`/
`aborted` quando **os dois recursos conferem com os hashes registrados** (plano em
`after_hash` com o evento coerente único, ou em `before_hash` sem evento) **e** a janela
decorreu desde `created_at`; plano ausente/ilegível, divergência de hash ou de evento retêm o
journal nomeado pelo desfecho. `prepared`, `quarantined` e arquivos corrompidos/quarentenados
nunca são removidos por esta via. A remoção é escrita auditável: o evento
`task.transaction_journal.removed` (idempotente por `tx_id`, com os dois hashes) é gravado no
ledger **antes** do unlink do journal — crash entre os dois se conclui por deduplicação na
repetição, exatamente uma auditoria.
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
gubern plan decompose --file <path-dentro-do-projeto> [--apply] [--output json]
gubern plan revise <task-id> [--objective <texto>] [--risk <L0-L4>] [--accept <texto>] [--constraint <texto>] [--context-ref <ref>] [--depends-on <task-id>] [--max-cost <número>] [--currency <ISO>] [--timeout <segundos>] [--output json]
gubern plan risk <task-id> [--output json]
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
- `plan decompose` avalia somente leitura uma proposta estruturada por chaves
  simbólicas: níveis, risco geral e capability `unverified` por passo com
  perfil são expostos sem persistir envelope, cunhar Task ID nem despachar;
  passo sem objetivo/critérios, chave duplicada, dependência desconhecida ou
  de si mesmo, ciclo, risco/orçamento fora do contrato do envelope, perfil não
  catalogado e arquivo fora do projeto/symlink/JSON inválido falham fechados
  sem criar estado.
- `plan decompose --apply` materializa somente a proposta já avaliada como
  envelopes `draft` validados pelo contrato do envelope, com dependências
  remapeadas por chave no mesmo workspace, ordem topológica preservada, os
  mesmos eventos de criação de `gubern plan` conferíveis e `plan dag`/
  scheduler enxergando o grafo — sem `ready`/`queue`, transição, seleção de
  provider/modelo nem dispatch; sem `--apply` nada muda nem `.gubern` é criado;
  proposta inválida, workspace fora do registry, `--apply` repetido/valor
  estranho ou opção desconhecida falham fechados sem envelope parcial; falha
  de I/O no meio é relatada sem alegar atomicidade (sem transação ACID entre
  planos e ledger).
- `plan revise` edita somente plano `draft`, somente pelos campos nomeados
  das opções fechadas, preservando identidade, workspace, estado e
  `created_at`, sem mutar a entrada na projeção pura; estado não-`draft`,
  campo inválido, opção estranha/repetida, revisão sem campo ou sem
  alteração efetiva, e ciclo/dependência ausente, cancelada ou
  cross-workspace introduzidos falham fechados sem escrita no arquivo nem
  novo evento no ledger; revisão válida persiste o envelope substituído
  (com `plan dag`/`task list` enxergando o grafo revisado) e registra um
  único evento metadata-only `task.plan.revised` sem objetivo nem
  critérios — sem transição, reserva de orçamento, seleção de
  provider/modelo nem dispatch, e sem transação ACID entre plano e ledger.
- `plan risk` projeta somente leitura, de forma determinística e sem mutar
  a entrada, os achados estruturais do conjunto fechado fixado (dependência
  não concluída bloqueante pela semântica `blocked_by`, risco `L3`/`L4` com
  teto declarado zero/ausente, risco `L3`/`L4` sem `runtime_profile`,
  `deadline` estritamente anterior à referência — igual à referência não é
  vencido), cada um demonstrado isolado e em combinação, com plano limpo
  de achados vazios e exit `0`; Task ID inválido, plano ausente, opções
  inválidas/repetidas, envelope ou grafo inválido (ausente, cross-workspace,
  ciclo) falham fechados sem criar estado, e os persistidos permanecem
  byte-idênticos após a leitura — sem transição, reserva, seleção de
  runtime/provider/modelo nem dispatch.
- Transições ilegais e reabertura de tarefa cancelada são rejeitadas.
- Estado sobrevive ao encerramento do processo CLI.
- A fila informa elegibilidade e dependências bloqueadoras sem iniciar processos.
- Eventos são metadata-only e não incluem objetivos ou critérios.
- Repetir ready/queue/cancel no estado alvo é replay idempotente e repara evento ausente no
  ledger sem duplicar nem alterar timestamps do plano (ADR-0025).
