# 29 — Catálogo de perfis lógicos de roteamento

## Comandos

```bash
gubern route list
gubern route validate
gubern route resolve <perfil-logico> [--task <task-id>] [--config <path>] [--output json]
gubern route reserve <perfil-logico> --task <task-id> [--ttl-seconds <segundos>] [--config <path>] [--output json]
gubern route release <perfil-logico> --task <task-id> [--config <path>] [--output json]
gubern route consume <perfil-logico> --task <task-id> --amount <valor> --currency <ISO> [--config <path>] [--output json]
gubern route budget <perfil-logico> --task <task-id> [--config <path>] [--output json]
```

`config/model-routing.yaml` descreve cinco perfis lógicos e suas capabilities. Candidate
references são referências opacas opcionais a configuração de adapter/provider; este catálogo
não interpreta seus IDs. `route list` não exibe os valores de candidates. `route validate`
confere schema, perfis esperados, capabilities e regras de segurança obrigatórias.

O `gubern init` cria essa configuração sem candidates, com o conjunto de regras fail-closed.
Arquivos existentes não são sobrescritos.

## Resolução local de perfil (`route resolve`, GUB-014)

`route resolve` é uma avaliação pura e determinística sobre o catálogo local já validado
(`src/route-resolution.ts`): dado um perfil lógico explícito, resolve para a capability do
catálogo e trata os candidates na ordem declarada como referências opacas — o selecionado é o
primeiro e os fallbacks são os seguintes, com motivos estáveis por regra. Nunca seleciona um
provider ou modelo concreto, nunca despacha, nunca executa fallback e nunca persiste reserva:
`dispatch_authorized: false` e `reservation_persisted: false` são constantes da decisão.

Decisões fixadas nesta fatia:

1. **Exibição de candidate refs.** As referências aparecem somente com `--output json`, para o
   operador local (o catálogo é configuração local do operador e `safeReference` já rejeita
   padrões de credencial na carga). A forma texto mostra apenas contadores e a posição ordinal
   (`candidate #1 (ordem do catálogo)`), para permanecer segura em logs. `route list` continua
   omitindo os valores, como antes.
2. **Forma do comando.** `gubern route resolve <perfil-logico> [--task <task-id>] [--config]
   [--output json]`, somente leitura quanto ao estado: sem `--task` nada é lido de `.gubern` e
   nenhum estado é criado; com `--task`, o envelope persistido é lido pela assertiva somente
   leitura. Opções fora do conjunto fechado, repetidas, perfil sintaticamente inválido, perfil
   não catalogado, `--output` diferente de `json` e Task ID inválido falham antes de qualquer
   decisão, com exit não-zero e stdout vazio.
3. **Vinculação por `--task` para budget/risco.** O perfil sozinho basta para resolver a
   capability, com o orçamento declarado **ausente** (`source: "absent"`, valores `null`):
   nenhum teto é inferido. Com `--task`, o orçamento do envelope
   (`max_estimated_cost`/`currency`/`max_runtime_seconds`/`max_model_calls`) é validado e ecoado
   somente como **teto declarado**, junto do `risk_level` e do workspace da tarefa; custo
   permanece `unverified` porque não há tabela de preços versionada, e a reserva permanece
   `none` — teto declarado não é reserva, quota nem fatura (ver `docs/06`).

Estados da decisão (exit `0` somente em `resolved_unverified`):

- `resolved_unverified`: há candidates válidos e nenhuma regra impeditiva. Capability support,
  habilitação do provider e estado de quota são sempre `unverified` — o catálogo não interpreta
  os IDs nem confirma provider instalado/habilitado/autenticado, e nenhuma chamada externa é feita.
- `unresolved`: nenhum candidate declarado (`no_candidates`), sem seleção honesta.
- `blocked`: motivos ordenados e estáveis — `invalid_candidate_set` (duplicados/vazios/espacos),
  `invalid_task_risk_level`, `invalid_task_budget` (qualquer campo do teto fora do contrato do
  envelope; valores inválidos nunca são ecoados como teto) e
  `high_risk_unknown_provider_quota`: tarefas `L3`/`L4` falham fechadas enquanto quota/política
  do provider for desconhecida, aplicando a regra obrigatória do catálogo
  `fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks`. `blocked`
  tem precedência sobre `unresolved` quando ambos se aplicam.

Catálogo inválido continua falhando fechado na carga (schema, perfis exatos, capabilities e
regras obrigatórias), antes de qualquer decisão. As flags do catálogo
(`require_independent_review`, `require_different_runtime_or_model`) são copiadas para a
decisão, sem efeito de execução nesta fatia.

## Reserva local persistida do teto declarado (`route reserve`, GUB-014)

`route reserve` é o verbo distinto e explícito que persiste a reserva **local** do teto
declarado de uma tarefa para um perfil lógico já resolvido deterministicamente
(`src/route-budget-reservation.ts` sobre `resolveLogicalRoute`, sem duplicar
catálogo/validador). `route resolve` permanece somente leitura e intacto: o verbo, e não
uma flag sobre ele, é a confirmação. Nenhuma chamada externa é feita, nenhuma quota oficial
é consultada, nenhum provider/modelo concreto é selecionado e nenhum dispatch é autorizado.

Decisões fixadas nesta fatia:

1. **Validação completa antes de qualquer escrita.** Opções fechadas
   (`--config`/`--task`/`--ttl-seconds`/`--output json`, cada uma no máximo uma vez; o TTL
   opcional, quando informado, é inteiro de 1 a 31536000 segundos validado antes de carregar
   o projeto — seção de expiração da Frente 99 adiante), perfil sintático e
   catalogado, Task ID válido, envelope lido pelo caminho validado em modo somente leitura
   e resolução pura `resolved_unverified` são pré-condições. Sem `--task` não há orçamento
   e nada se reserva (nunca inferir); resolução `blocked`/`unresolved` — incluindo L3/L4 por
   quota desconhecida, orçamento inválido ou perfil sem candidates — falha fechada sem
   registro, sem evento e sem criar o diretório de reservas.
2. **Semântica honesta da reserva.** O registro metadata-only guarda somente perfil,
   capability, workspace/`task_id`, risco, o teto declarado (custo/moeda/segundos/chamadas)
   com `cost_verification: "unverified"` e `quota_state: "unverified"`, e
   `declared_ceiling_is_not_official_quota: true`. Teto declarado **não é** quota oficial,
   fatura nem garantia de preço, e nenhuma referência opaca de candidate é persistida: a
   reserva vale como registro local do teto declarado, não como seleção de
   provider/modelo (somente `candidate_count` é registrado).
3. **Persistência privada e idempotência auditável.** Um único arquivo JSON `0600` sob
   `route-reservations/` (diretório `0700` sob o estado do projeto, mesmo portão dos demais
   stores privados), publicado por escrita exclusiva sem sobrescrever (temporário `0600` +
   hard link + fsync de arquivo e diretório), mais um evento metadata-only
   `route.budget_reserved` no Event Ledger (chave de idempotência
   `route-reservation:<reservation_id>`, onde o ID é o SHA-256 de
   `gubern.route-reservation.v1|<task_id>|<perfil>`). Repetir a mesma reserva — mesma
   tarefa, perfil e fingerprint canônico da resolução/orçamento persistida — devolve o
   registro existente **sem duplicar arquivo nem evento**; divergência de fingerprint
   para a mesma chave (teto, moeda, segundos, chamadas, risco, capability, flags ou
   contagem de candidates alterados) falha fechada sem registro novo. A leitura de
   registros recalcula o fingerprint a partir dos campos persistidos, de modo que um
   registro editado à mão é detectado e falha fechado em vez de ser confiado.
4. **Sem consumo nesta fatia.** Sem baixa por uso, teto efetivo, fallback executado ou
   dispatch: `status: "reserved_unverified"` e `dispatch_authorized: false` são constantes
   do registro. Reservar não autoriza executar. A liberação explícita local é o verbo
   separado `route release` e o consumo parcial local explícito é o verbo separado
   `route consume` (seções seguintes). A expiração determinística opcional por TTL é
   aditiva posterior (Frente 99, seção própria adiante) e nunca automática por escrita.

Saída: texto revisável ou `--output json` com o registro persistido
(`reserved_unverified`, teto declarado, `cost_verification`/`quota_state` `unverified`)
acrescido de `reservation_created`/`reservation_replayed`; nenhum candidate ref aparece em
nenhum formato. Como na materialização de planos, não há transação ACID entre o arquivo da
reserva e o Event Ledger: uma falha de I/O entre os dois pode deixar o registro visível sem
o evento correspondente (ou o aviso de `recordLocalEvent`), inspecionável por
`ledger gaps`/`alerts` — nunca o inverso silencioso de um evento sem registro.

## Baixa local auditável da reserva (`route release`, GUB-014)

`route release` é o verbo explícito e singular que libera localmente uma reserva persistida
pela seção anterior quando o trabalho não será mais despachado contra aquele teto declarado,
fechando o ciclo de vida local da reserva sem nenhum efeito financeiro, sem selecionar
provider/modelo e sem dispatch (`src/route-budget-reservation.ts`, mesma família do motor da
reserva). Nunca é expiração automática por tempo nesta fatia e nunca é `route resolve` com
outra flag.

Decisões fixadas nesta fatia:

1. **Compatibilidade de replay da reserva é inviolável.** A baixa é um **registro separado**
   vinculado à reserva persistida por `reservation_id` + fingerprint canônico
   `gubern.route-reservation.v1`: registros `reserved_unverified` já persistidos continuam
   validando e replaying byte-idênticos, o arquivo da reserva nunca é reescrito pela baixa e
   a listagem de reservas continua ignorando os arquivos de baixa (prefixo `release-`, que
   nunca casa o padrão de ID da reserva). Um campo aditivo versionado no mesmo registro foi
   descartado justamente porque mudaria o replay da reserva antiga.
2. **Baixa explícita e singular por reserva, sem resolução fresca.** O vínculo é somente o
   par tarefa+perfil (ID determinístico `routeBudgetReservationId`) e o fingerprint
   persistido: a baixa **não** exige envelope atual, resolução fresca nem presença do perfil
   no catálogo — um envelope revisado ou um catálogo alterado não bloqueiam liberar o teto
   antigo (é justamente o uso). Somente a reserva existente do mesmo par pode ser liberada;
   sem reserva, nada é criado — nem estado em projeto vazio — e nenhuma reserva de outra
   tarefa/perfil é liberada por inferência.
3. **Persistência privada e idempotência auditáveis.** Um único arquivo JSON `0600`
   (`release-<release_id>.json`) no mesmo diretório privado `route-reservations/` (`0700`),
   publicado sem sobrescrever (temporário `0600` + hard link + fsync de arquivo e
   diretório), mais um único evento metadata-only `route.budget_released` no Event Ledger
   (chave `route-release:<release_id>`, onde o ID é o SHA-256 de
   `gubern.route-release.v1|<reservation_id>|<fingerprint>`). O registro guarda somente
   metadados (perfil, capability, workspace/`task_id`, risco, `reservation_id`, fingerprint,
   `status: "released_unverified"`, `cost_verification`/`quota_state: "unverified"`,
   `released_at`, `dispatch_authorized: false`): nenhuma referência de candidate, nenhum
   provider/modelo concreto e nenhum consumo. Repetir a mesma baixa devolve o registro
   existente **sem duplicar arquivo nem evento**; fingerprint divergente — contra a reserva
   persistida ou contra uma baixa já persistida — falha fechado sem escrita, e a leitura
   recalcula os vínculos (ID da reserva a partir de tarefa+perfil e ID da baixa a partir de
   reserva+fingerprint), de modo que um registro editado à mão é detectado e falha fechado.
4. **Nenhuma inferência nem reutilização.** A baixa não consome, não transfere nem reaproveita
   teto de outra reserva, não altera envelopes de tarefa nem a resolução de rotas e não tem
   TTL/expiração automática. Uma nova reserva para o mesmo par após a baixa só ocorre pelo
   `route reserve` existente em invocação nova e explícita; o replay da reserva antiga
   continua devolvendo o registro original byte-idêntico e **não desfaz** a baixa persistida
   (as duas leituras são independentes e auditáveis). Como na reserva, não há transação ACID
   entre o arquivo da baixa e o Event Ledger: uma falha de I/O entre os dois pode deixar o
   registro sem o evento correspondente (ou o aviso de `recordLocalEvent`), inspecionável por
   `ledger gaps`/`alerts`.

Saída: texto revisável ou `--output json` com o registro de baixa persistido
(`released_unverified`, `cost_verification`/`quota_state` `unverified`) acrescido de
`release_created`/`release_replayed`; nenhum candidate ref aparece em nenhum formato. Opções
fechadas (`--config`/`--task`/`--output json`, cada uma no máximo uma vez); perfil inválido,
Task ID inválido, `--output` diferente de `json`, opção estranha/repetida e ausência de
reserva falham antes de qualquer escrita, com exit não-zero e stdout vazio.

## Consumo parcial local auditável da reserva (`route consume`, GUB-014)

`route consume` é o verbo explícito e append-only que registra um consumo parcial **local**
do teto declarado contra uma reserva já persistida (`src/route-budget-reservation.ts`, mesma
família do motor da reserva e da baixa), fechando o ciclo local reserva→consumo→baixa sem
nenhuma chamada externa, sem selecionar provider/modelo concreto e sem dispatch.

Decisões fixadas nesta fatia:

1. **Registro separado append-only por invocação.** Cada consumo explícito é um registro
   próprio (`consumption-<consumption_id>.json`, `0600`) no mesmo diretório privado
   `route-reservations/` (`0700`), vinculado à reserva por `reservation_id` + fingerprint
   canônico `gubern.route-reservation.v1` e encadeado por `sequence` (1-based) e
   `accumulated_before`/`accumulated_after`. Reserva e baixa persistidas nunca são reescritas
   e as três listagens se ignoram pelos padrões de arquivo (nenhum registro de consumo casa o
   padrão de ID da reserva nem o `release-` da baixa). **Repetir o mesmo valor é um novo
   consumo, não replay**: o ID determinístico é o SHA-256 de
   `gubern.route-consumption.v1|<reservation_id>|<fingerprint>|<sequence>|<accumulated_before>|<amount>|<currency>`.
2. **Teto declarado como limite local fail-closed.** O vínculo é somente a reserva persistida
   do mesmo par tarefa+perfil (sem resolução fresca, catálogo ou envelope atual, como na
   baixa): `--amount` exige valor finito maior que zero e `--currency` (normalizada para
   maiúsculas, como na criação de plano) igual à declarada na reserva; a soma do acumulado já
   persistido validado com o novo valor **não pode exceder** `max_estimated_cost` — o valor
   exatamente no teto é permitido e o excedente falha fechado antes de qualquer escrita.
   Desde a Frente 100 esse limite vale sobre o acumulado **líquido** (bruto
   menos estornado): o teto liberado por um estorno pode ser reconsumido até
   o teto declarado, e o bruto da cadeia pode passar do teto somente pelo
   total já estornado.
   Consumo contra reserva já liberada por `route release` é recusado; sem reserva persistida,
   nada é criado — nem estado em projeto vazio.
3. **Escrita privada auditável e cadeia recalculada.** Publicação exclusiva no padrão
   existente (temporário `0600` + hard link + fsync de arquivo e diretório); colisão
   concorrente pelo mesmo ID falha fechado sem escrita parcial e sem retry automático, e um
   consumo que não continue exatamente a sequência/acumulado persistidos é recusado como
   divergente. Um único evento metadata-only `route.budget_consumed` no Event Ledger (chave
   `route-consumption:<consumption_id>`, `cost_verification`/`quota_state` `unverified`, sem
   candidate refs). Antes de qualquer novo consumo, a cadeia inteira é relida e recalculada
   (sequências contíguas desde 1, moeda única igual à declarada, acumulado recomputado das
   quantias, teto nunca excedido) — registro adulterado é detectado e falha fechado sem
   afetar as listagens de reserva/baixa. Dois consumos concorrentes de valores distintos
   continuando o mesmo predecessor podem ambos publicar, deixando sequência duplicada que a
   releitura integral detecta e recusa (falha fechada, nunca silenciosa).
4. **Nenhuma inferência.** Consumir não altera reserva, teto, envelope nem baixa, não libera
   o restante (a liberação continua o verbo `route release`, permitido após consumos parciais
   com o acumulado permanecendo visível), **não importa** o relatório `runtime cost` nem
   nenhum dado reportado por worker — somente o valor explícito da invocação entra na cadeia
   — e não alega quota oficial, teto efetivo ou preço verificado. O estorno
   do consumo é um registro separado append-only (Frente 100, seção própria
   adiante), nunca a reescrita de um registro de consumo, e sem dispatch; com TTL persistido, consumo no instante ou após
   `expires_at` é recusado (Frente 99, seção própria adiante). Como na reserva e na baixa, não há
   transação ACID entre o arquivo do consumo e o Event Ledger: uma falha de I/O entre os dois
   pode deixar o registro sem o evento correspondente (ou o aviso de `recordLocalEvent`),
   inspecionável por `ledger gaps`/`alerts`.

Saída: texto revisável ou `--output json` com o registro de consumo persistido
(`consumed_unverified`, `cost_verification`/`quota_state` `unverified`) acrescido de
`consumption_created: true`, `accumulated_amount`, `remaining_amount` (restante local do
teto declarado) e `declared_ceiling`; nenhum candidate ref aparece em nenhum formato. Opções
fechadas (`--config`/`--task`/`--amount`/`--currency`/`--output json`, cada uma no máximo uma
vez, validadas antes de ler); perfil inválido, Task ID inválido, valor ausente/não positivo/
não numérico, moeda divergente ou sintaticamente inválida, opção estranha/repetida, reserva
ausente ou já liberada e excedente do teto falham antes de qualquer escrita, com exit
não-zero e stdout vazio.

## Estorno auditável de consumo local (`route refund`, GUB-014, Frente 100, Camada 3 C3-3)

`route refund` é o verbo explícito e append-only que estorna parcial ou totalmente um
consumo local **já efetivamente registrado** contra uma reserva ativa persistida
(`src/route-budget-reservation.ts`, mesma família do motor da reserva, da baixa e do
consumo), sem nenhuma chamada externa, sem selecionar provider/modelo concreto e sem
dispatch. Nenhum valor é movido: o estorno é um lançamento local auditável sobre o teto
*declarado*, sempre `unverified`, nunca quota oficial, fatura ou garantia de preço.

Decisões fixadas nesta fatia:

1. **Registro separado append-only por invocação, nunca reescrita.** Cada estorno
   explícito é um registro próprio (`refund-<refund_id>.json`, `0600`) no mesmo diretório
   privado `route-reservations/` (`0700`), vinculado à reserva por `reservation_id` +
   fingerprint canônico `gubern.route-reservation.v1` e encadeado por sua própria
   `sequence` (1-based) e `refunded_before`/`refunded_after`. Reserva, consumo e baixa
   persistidas nunca são reescritos e as quatro listagens se ignoram pelos padrões de
   arquivo. **Repetir o mesmo valor é um novo estorno, não replay** (exatamente como no
   consumo): o ID determinístico é o SHA-256 de
   `gubern.route-refund.v1|<reservation_id>|<fingerprint>|<sequence>|<refunded_before>|<amount>|<currency>`,
   e submeter o mesmo registro duas vezes falha fechado porque a cadeia já avançou.
2. **Limite é o bruto efetivamente consumido.** O vínculo é somente a reserva persistida
   do mesmo par tarefa+perfil (sem resolução fresca, catálogo ou envelope atual, como no
   consumo e na baixa): `--amount` exige valor finito maior que zero e `--currency`
   (normalizada para maiúsculas) igual à declarada na reserva; o total estornado validado
   mais o novo valor **nunca pode exceder** o bruto efetivamente consumido da cadeia de
   consumos persistida — estorno parcial e estorno total (até o bruto inteiro) são
   permitidos e o excedente falha fechado antes de qualquer escrita, inclusive quando o
   registro é montado à mão contra um instantâneo mais rico que o persistido.
3. **Reserva ativa é pré-condição fail-closed.** Reserva ausente, já liberada por
   `route release` ou expirada no instante do estorno (`refunded_at >= expires_at`, com a
   mesma fronteira inclusiva da Frente 99, recusada no construtor puro **e** na loja)
   recusam o estorno sem criar estado — nem estado em projeto vazio. A cadeia inteira de
   consumos e de estornos é relida e recalculada antes de cada novo estorno (sequências
   contíguas desde 1, moeda única igual à declarada, ecos vinculados à reserva, totais
   recomputados das quantias, estornado nunca acima do bruto consumido): registro
   adulterado é detectado e falha fechado.
4. **Escrita privada auditável, sem replay e sem retry.** Publicação exclusiva no padrão
   existente (temporário `0600` + hard link + fsync de arquivo e diretório); colisão
   concorrente pelo mesmo ID falha fechado sem escrita parcial e sem retry automático, e
   um estorno que não continue exatamente a sequência/total persistidos é recusado como
   divergente. Um único evento metadata-only `route.budget_refunded` no Event Ledger
   (chave `route-refund:<refund_id>`, `cost_verification`/`quota_state` `unverified`, sem
   candidate refs, com total estornado, bruto consumido, líquido e restante locais).
   Como na reserva, na baixa e no consumo, não há transação ACID entre o arquivo do
   estorno e o Event Ledger: uma falha de I/O entre os dois pode deixar o registro sem o
   evento correspondente (ou o aviso de `recordLocalEvent`), inspecionável por
   `ledger gaps`/`alerts`.
5. **Efeito líquido em toda a superfície.** O acumulado efetivo passa a ser
   **líquido = bruto consumido − total estornado** em todos os lugares: o resultado de
   `route consume` expõe `refunded_amount`, `net_consumed_amount` e um
   `remaining_amount` de teto menos líquido (o `accumulated_amount` do consumo continua
   sendo o bruto da cadeia de consumos), o consumo novo volta a ser limitado pelo
   líquido — o teto liberado por um estorno pode ser reconsumido até o teto declarado,
   podendo o bruto da cadeia passar do teto somente pelo total já estornado — e a
   projeção somente leitura (abaixo) expõe `gross_consumed_amount`, `refunded_amount`,
   `accumulated_amount` líquido, `remaining_amount` e `refund_count`. Um consumo
   totalmente estornado volta a `remaining_amount` igual ao teto, mas o estado derivado
   permanece `partially_consumed` enquanto houver histórico de consumo (o histórico é
   um fato auditável que o estorno não apaga). Consumidores antigos que não informam
   estornos ao construtor/projeção puros mantêm exatamente o comportamento bruto
   anterior (estornado zero). A validação de histórico verifica os totais finais
   (estornado ≤ bruto consumido e líquido ≤ teto); a garantia de nunca exceder vale em
   cada escrita, imposta pelos escritores no momento de cada invocação.
6. **Nenhuma inferência.** Estornar não altera reserva, consumo, baixa nem envelope, não
   libera a reserva (a liberação continua o verbo `route release`), não move dinheiro,
   não importa `runtime cost` nem nenhum dado reportado por worker — somente o valor
   explícito da invocação entra na cadeia — e não alega quota oficial, teto efetivo,
   estorno financeiro ou preço verificado.

Saída: texto revisável ou `--output json` com o registro de estorno persistido
(`refunded_unverified`, `cost_verification`/`quota_state` `unverified`) acrescido de
`refund_created: true`, `refunded_amount` (total estornado após o registro),
`gross_consumed_amount`, `net_consumed_amount`, `remaining_amount` (restante local do
teto declarado sobre o líquido) e `declared_ceiling`; nenhum candidate ref aparece em
nenhum formato. Opções fechadas (`--config`/`--task`/`--amount`/`--currency`/`--output json`,
cada uma no máximo uma vez, validadas antes de ler); perfil inválido, Task ID inválido,
valor ausente/não positivo/não numérico, moeda divergente ou sintaticamente inválida,
opção estranha/repetida, reserva ausente, liberada ou expirada e excedente do bruto
consumido falham antes de qualquer escrita, com exit não-zero e stdout vazio. Suítes:
`test/route-budget-refund.test.ts` (unidade, loja, projeção e CLI) e
`test/route-budget-refund-chaos.test.ts` (caos offline sobre os registros persistidos).

## Projeção local somente leitura do teto efetivo (`route budget`, GUB-014, Frente 67)

`route budget` compõe, **somente leitura e sem nenhuma escrita**, os registros já persistidos
de reserva, baixa e consumos de um par perfil+tarefa e relata o acumulado local, o restante do
teto declarado e o estado derivado — sempre `unverified`. Nenhum uso reportado por worker é
importado, nenhum evento é gravado e nenhuma resolução fresca de catálogo/envelope é feita.

Decisões de entrada fixadas antes do código (definição da Frente 67 no handoff):

1. **Somente leitura real.** O verbo usa apenas as listagens já existentes
   (`listRouteBudgetReservations`, `listRouteBudgetReleases`, `listRouteBudgetConsumptions`),
   que validam **todos** os registros persistidos antes da seleção: adulteração de qualquer
   registro falha fechado antes da saída. Nunca cria `.gubern` em projeto vazio e nunca escreve
   registro, evento ou transição.
2. **Seleção determinística do par exato.** A reserva é localizada por
   `routeBudgetReservationId(task, perfil)` derivada do par informado; reserva ausente falha
   fechado com erro estável sem criar estado (nada é inferido como zero) e registros de outro
   perfil/tarefa nunca são somados ao escopo.
3. **Cadeia de consumos revalidada na projeção.** Sequência contígua a partir de 1,
   `accumulated_before`/`accumulated_after` coerentes com a soma das quantias, moeda igual à do
   teto declarado, `reservation_id`+fingerprint iguais aos da reserva selecionada e nenhum
   consumo posterior à baixa (`consumed_at` estritamente após `released_at`): qualquer
   divergência — incluindo baixa duplicada/divergente do par — falha fechado antes da saída,
   sem saída parcial. Com estornos persistidos (Frente 100) a cadeia de estornos é
   revalidada na projeção com a mesma régua — sequência contígua, moeda do teto, ecos
   vinculados, total estornado nunca acima do bruto consumido e líquido nunca acima do
   teto — e nenhum estorno posterior à baixa ou no instante/após `expires_at` é aceito;
   chamadas legadas sem estornos mantêm a projeção bruta anterior.
4. **Projeção honesta e sempre rotulada.** Teto declarado, acumulado local, restante
   (= teto − acumulado, nunca negativo por construção validada) e contadores — com
   estornos (Frente 100), o acumulado local é o **líquido** (bruto menos estornado) e o
   bruto consumido, o total estornado e `refund_count` são expostos ao lado, sem apagar
   o histórico — saem com
   `cost_verification`/`quota_state` `unverified` e
   `declared_ceiling_is_not_official_quota: true`; o estado derivado é um de `reserved` (sem
   consumos), `partially_consumed`, `fully_consumed` (acumulado igual ao teto) ou `released`
   (baixa persistida vinculada; o restante relatado é o do momento da baixa, pois consumo
   posterior à baixa é recusado). Com TTL persistido soma-se o estado `expired` entre
   `released` e os demais (seção própria adiante, Frente 99).
5. **Nenhuma autoridade nova.** Sem permissão nova, sem seleção de provider/modelo/candidate,
   sem reserva/baixa/consumo novo, sem importar `runtime cost`/uso de worker e sem dispatch;
   o perfil lógico é validado como referência opaca contra o par informado, nunca resolvido
   contra preços externos.

Saída: texto revisável ou `--output json` com a projeção (`status`, teto declarado, acumulado,
restante, moeda, `consumption_count`, `release_id`/`released_at` quando houver, e os rótulos
`unverified` acima); nenhum candidate ref aparece em nenhum formato. Opções fechadas
(`--config`/`--task`/`--output json`, cada uma no máximo uma vez, validadas antes de ler);
perfil inválido, Task ID inválido, `--output` diferente de `json`, opção estranha/repetida e
reserva ausente falham antes de qualquer saída, com exit não-zero e stdout vazio.

## Expiração determinística local da reserva — TTL opcional (`route reserve --ttl-seconds`, GUB-014, Frente 99)

`--ttl-seconds` é o suporte **opcional e aditivo** de validade à reserva local: sem ele, nada
muda no registro, no replay nem nas projeções anteriores. Com ele, a reserva persiste a janela
local de forma canônica e o restante do ciclo a trata deterministicamente, sempre
`unverified`, sem preço oficial, sem rede e sem dispatch
(`src/route-budget-reservation.ts`; suíte de caos offline `test/route-budget-ttl-chaos.test.ts`).

Decisões fixadas nesta fatia:

1. **Persistência canônica aditiva, compatível com o legado.** `--ttl-seconds` exige inteiro
   de 1 a 31536000 segundos (um ano), validado na CLI antes de carregar o projeto/criar estado
   e no construtor puro; zero, fracionário, não numérico ou acima do teto falha fechado sem
   escrita. O registro ganha `ttl_seconds` e `expires_at` **juntos ou nenhum dos dois**, com
   `expires_at` sendo o instante canônico de `toISOString()` exatamente
   `created_at + ttl_seconds`. Registros legados sem os dois campos continuam validando e
   replaying byte-idênticos — por isso o fingerprint `v1` permanece calculado somente sobre os
   campos do teto declarado, e a releitura exige a relação exata
   `expires_at = created_at + ttl_seconds` (forma canônica, inteiro na faixa): campo editado à
   mão, campo solitário ou janela incoerente é detectado e falha fechado em vez de confiado.
2. **Replay e divergência de TTL.** Repetir a reserva com o mesmo TTL em instante posterior é
   replay idempotente: devolve o registro persistido com o seu `expires_at` original, sem
   duplicar arquivo ou evento. TTL diferente do já persistido — incluindo informar TTL sobre
   reserva legada, ou omiti-lo sobre reserva com TTL — é divergência para a mesma chave e falha
   fechado antes de qualquer escrita.
3. **Classificação determinística, nunca escrita automática.** A reserva está expirada no
   instante avaliado quando `expires_at <= avaliado` (fronteira inclusiva: no instante exato
   de `expires_at` já está expirada); sem TTL, nunca expira. A passagem da janela **não**
   cria baixa, evento, débito nem nenhuma outra escrita: é apenas uma classificação pura
   sobre os registros persistidos (`routeBudgetReservationExpiredAt`).
4. **Escritores fail-closed após a expiração.** Consumo com `consumed_at` no instante ou após
   `expires_at` é recusado no construtor puro **e** na loja (`consumeRouteBudget`), mesmo que
   o registro seja montado à mão; baixa **nova** com `released_at` no instante ou após
   `expires_at` é recusada na loja (`releaseRouteBudget`), que é a autoridade de expiração
   desse verbo porque o construtor puro não enxerga as baixas persistidas. Baixa já persistida
   enquanto a reserva era válida segue replay idempotente após a expiração — expiração nunca
   reescreve o passado auditável.
5. **Projeção honesta sem mutar disco.** `route budget` (somente leitura, `evaluated_at`
   explícito na projeção) classifica reservas expiradas sem criar `.gubern`, sem escrever
   registro ou evento e sem criar estado, expondo `ttl_seconds`/`expires_at` (ou `null` no
   legado), `expired` (fato temporal) e `evaluated_at`. Na precedência do estado derivado,
   `released` permanece sobre `expired` (fato persistido), seguido por `expired` sobre
   `fully_consumed`/`partially_consumed`/`reserved`. `remaining_amount` continua sendo o
   restante aritmético do teto declarado em todos os estados; quando `expired`, o relatório
   declara esse restante **liberado e não consumível** em vez de apresentá-lo como disponível.
   Consumo ou baixa com timestamp no instante ou após `expires_at` não podem ser produzidos
   pelos escritores, portanto sua presença fecha a projeção.

Saída: `route reserve --output json` acresce `ttl_seconds`/`expires_at` ao registro somente
quando informados (o evento `route.budget_reserved` registra os dois campos apenas nesse
caso); o texto de `route reserve`/`route budget` declara a janela e, quando expirada, que o
restante está liberado e que consumo e baixa nova são recusados.

## Limites

- Validação local não confirma que provider/runtime está instalado, habilitado, autenticado ou
  suporta a capability. Não chama API e não seleciona modelo.
- Nenhum dispatch ou fallback executado acontece: `route resolve` apenas ordena as
  referências opacas do catálogo e declara motivos, `route reserve` persiste somente o
  registro local do teto **declarado** (`unverified`), `route release` persiste somente a
  baixa explícita desse registro e `route consume` persiste somente consumos parciais
  locais explícitos contra o mesmo teto declarado — o TTL opcional é somente classificação
  local determinística da janela declarada (sem baixa automática, débito ou escrita ao
  expirar), sem importar uso reportado por worker e sem seleção de provider/modelo;
  `route budget` apenas projeta esses registros persistidos em leitura, sem escrever nada;
  nenhum dos cinco contata provider algum.
- Não adicionar IDs de modelo sem verificar a interface e documentação oficial do provider no
  momento da integração.
- Quota oficial, uso observado, custo estimado e billing oficial são métricas distintas; este
  catálogo não as calcula nem as altera.

Schema: [`contracts/model-routing.schema.json`](../contracts/model-routing.schema.json).
