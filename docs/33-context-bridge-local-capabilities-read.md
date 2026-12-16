# 33 — Leitura local de capabilities pelo Context Bridge

```bash
gubern bridge capabilities <producer-workspace> --workspace <consumer-workspace>
```

O comando procura o pacote fixo `.gubern/bridge/capabilities.json` na raiz local do
workspace produtor e retorna apenas workspace, classificação, origem, timestamps e IDs de
capabilities. O arquivo deve ser privado, regular, sem symlink/hard link e limitado a
256 KiB. O `workspace_id` do pacote precisa corresponder ao produtor consultado. Um
exemplo válido está em [`config/published-capabilities.example.json`](../config/published-capabilities.example.json).

## Allowlist

`gubern init` cria `.gubern/bridge-access.yaml` com `grants: []`, permissão `0600`. Uma
entrada permite somente o par exato consumer/producer para `project.capabilities.read`:

```yaml
version: 1
grants:
  - consumer_workspace_id: mundo-das-dunas
    producer_workspace_id: dialogix
    permission: project.capabilities.read
    status: approved
```

`revoked` bloqueia a leitura; grants ausentes, inválidos, duplicados, workspaces
desabilitados ou pares não cadastrados falham fechados. O arquivo de exemplo e o schema
estão em [`config/context-bridge-access.example.yaml`](../config/context-bridge-access.example.yaml)
e [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json).
Schema do pacote: [`contracts/context-bridge-capabilities.schema.json`](../contracts/context-bridge-capabilities.schema.json).

Cada leitura só retorna os dados após registrar no Event Ledger consumer, producer,
classification, quantidade de capabilities e timestamps/origem do pacote; os IDs de
capability não são copiados para a auditoria. Se o registro de auditoria falhar, a leitura
falha antes de exibir o pacote.

## Brief local composto (`bridge brief`)

```bash
gubern bridge brief <producer-workspace> --workspace <consumer-workspace> [--output json]
```

O `bridge brief` compõe, numa única leitura auditável, os dois artefatos já publicados e
já legíveis separadamente: as capabilities deste documento e as métricas agregadas de
[`docs/36`](36-context-bridge-local-metrics-read.md). As opções são fechadas (`--config`,
`--workspace` e `--output json`, cada uma no máximo uma vez) e validadas antes de qualquer
leitura; workspace consumidor/produtor sintaticamente inválidos falham fechados antes de
carregar o projeto.

- **Fail-closed simétrico:** os dois grants exatos e separados
  (`project.capabilities.read` e `project.metrics.read`, via
  `authorizeContextBridgeRead`) são exigidos **antes** de ler qualquer artefato. Falta de
  qualquer um deles, grant `revoked`, grant de outro par consumer/producer ou workspace
  fora do registry/desabilitado nega o brief inteiro com a mesma mensagem genérica, sem
  saída parcial e sem criar estado. Nenhum grant novo, implícito ou cruzado entre
  workspaces/permissões é criado ou aceito; os grants continuam iniciando vazios.
- **Composição sem fabricação:** cada seção mantém a proveniência do seu próprio artefato
  já validado pelos parsers existentes (`readPublishedCapabilities`/
  `readPublishedMetrics`) — se `published_at`, `source_system`, `source_updated_at` ou
  `classification` divergirem entre os dois pacotes, as duas proveniências são exibidas
  separadamente, nunca mescladas num cabeçalho inventado. Artefato ausente, malformado ou
  com `workspace_id` divergente falha fechado antes de qualquer saída ou auditoria; nenhum
  campo é preenchido com valor presumido. A forma padrão é texto revisável por seção;
  `--output json` emite um objeto com `capabilities` e `metrics` aninhados e
  `reported_data_verification: "unverified"` — as métricas (inclusive qualquer custo/uso
  que o produtor publique como métrica) permanecem dado reportado com o `status` do
  pacote (`observed`/`estimated`/`unavailable`), nunca billing oficial verificado.
- **Auditoria:** uma única leitura grava um único evento `contextbridge.brief.read` no
  workspace do consumidor, metadata-only no padrão dos eventos existentes: producer,
  `capability_count`, `metric_count` e, por artefato, classification, source_system,
  source_updated_at e publication_time. Nenhum ID de capability/métrica, valor de métrica
  ou caminho de workspace é copiado para a auditoria; se o registro falhar, o brief falha
  antes de exibir qualquer conteúdo. Nenhuma escrita ocorre no workspace produtor além da
  leitura dos dois artefatos fixos.

## Work request local (`bridge request`, Frente 62)

```bash
gubern bridge request <producer-workspace> --workspace <consumer-workspace> --title <texto> [--ttl-seconds <segundos>] [--output json]
```

O `bridge request` abre, como registro explícito e auditável, um work request de um
workspace consumidor para um workspace produtor — o ciclo local
capabilities/metrics/brief → work request, no sentido de `docs/03` §2/§6 ("o Office pode
abrir um work request; o líder do projeto avalia e transforma a solicitação em plano
local"). As decisões de entrada desta fatia, fixadas antes do código:

1. **Permissão nova e exata:** `project.work_request.create` (o nome da ferramenta já
   listada em `docs/03` §6), separada de `project.capabilities.read`/
   `project.metrics.read`. O grant exato consumer→producer com `status: approved` é
   exigido **antes** de qualquer escrita, registro ou auditoria; grants de leitura não
   autorizam abrir pedido, grant revogado/ausente,
   par invertido, outro par ou workspace fora do registry/desabilitado negam com a mesma
   mensagem genérica, sem criar estado, registro ou evento. Os grants continuam vazios
   por padrão e nenhum grant é criado ou inferido por esta fatia.
2. **Persistência no consumidor, sem escrita no produtor:** o registro mora no estado
   local do operador que executa a CLI (o mesmo estado da policy e do ledger já usados
   por capabilities/metrics/brief), em `bridge-work-requests/<request_id>.json` privado
   (`0700`/`0600`, publicação exclusiva por temporário + hard link + fsync, no padrão de
   `src/route-budget-reservation.ts`). Nenhum arquivo é escrito na raiz do produtor e a
   raiz do produtor nem é resolvida nesta fatia: o vínculo é o par exato do registry +
   grant, e um produtor outro que o endereçado não é nomeado pelo registro. A leitura
   posterior pelo produtor (sob grant exato e verbo explícito) é frente posterior; até
   lá o pedido fica somente no lado consumidor.
3. **Conteúdo metadata-only limitado:** o registro versionado guarda somente
   `consumer_workspace_id`, `producer_workspace_id`, `title` (1–160 caracteres, sem
   espaços nas bordas e sem caracteres de controle), `status: pending_local_review`,
   `dispatch_authorized: false`, `plan_created: false`, `created_at` persistido e
   `fingerprint_sha256` recalculado na releitura. Não há payload livre além do título,
   segredo, candidate ref, instrução executável nem transformação em plano/tarefa; abrir
   o pedido não despacha nem alega entrega.
4. **Idempotência determinística e auditoria sem o título:** `request_id` é o SHA-256 de
   `gubern.context-bridge-work-request.v1|<consumer>|<producer>|<title>`. Repetir o mesmo
   par + título devolve o registro existente (`request_replayed: true`) sem novo arquivo
   nem evento; o mesmo ID com fingerprint divergente (ou registro adulterado) falha
   fechado. Limitação explícita: dois pedidos legitimamente distintos com o mesmo título
   exato colidem nesta fatia local. Somente a criação grava um único evento
   `contextbridge.work_request.created` metadata-only (consumer/producer, `request_id`,
   status, `title_length`; **sem** o texto do título), falhando fechado se nome/validação
   divergirem; não há transação ACID entre registro e ledger — uma falha de I/O entre os
   dois deixa o registro inspecionável pelas consultas locais, nunca uma alegação falsa.
5. **Nenhuma inferência:** abrir o pedido não concede grant, não publica
   capabilities/metrics novas, não cria tarefa/plano, não reserva orçamento e não
   despacha. Schema: [`contracts/context-bridge-work-request.schema.json`](../contracts/context-bridge-work-request.schema.json);
   exemplo seguro: [`config/bridge-work-request.example.json`](../config/bridge-work-request.example.json).
   As opções são fechadas (`--config`, `--workspace`, `--title`, `--ttl-seconds`, `--output json`, cada uma
   no máximo uma vez) e validadas antes de ler/escrever; workspace/título inválidos falham
   fechados antes da leitura da policy. A janela opcional `--ttl-seconds` é a Frente 101
   (seção própria abaixo).

## Leitura local pelo produtor endereçado (`bridge requests`, Frente 63)

```bash
gubern bridge requests <producer-workspace> --workspace <consumer-workspace> [--output json]
```

A listagem fecha o ciclo aberto na Frente 62: o operador lê, somente leitura e sob
grant exato, os work requests registrados no estado local endereçados ao produtor
consultado. Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.read`:** separada de
   `project.work_request.create` e das permissões de leitura já existentes — ler
   pedidos endereçados a um produtor não é a mesma autoridade que abrir pedidos nem
   que ler capabilities/métricas publicadas. O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestRead` exige o grant exato
   consumer→producer `approved` **antes** de ler qualquer registro; grant de create
   nunca autoriza a leitura e vice-versa, e grant ausente/`revoked`, par invertido,
   outro par ou workspace fora do registry/desabilitado negam com a mesma mensagem
   genérica, sem saída parcial. Os grants continuam vazios por padrão.
2. **Isolamento por par exato:** somente registros cujo par persistido
   `consumer_workspace_id`/`producer_workspace_id` casa exatamente com o par
   consultado são listados (`selectContextBridgeWorkRequestsForPair`, projeção pura
   sobre `listContextBridgeWorkRequests`); registros de outros pares ficam
   invisíveis. Como a listagem existente valida e relê **todos** os registros antes
   da seleção, um registro adulterado/inválido de qualquer par falha fechado antes
   de qualquer saída — nenhuma saída parcial e nenhum caminho resolvido para fora
   do estado local.
3. **Somente leitura, sem escrita alguma:** o verbo nunca cria `.gubern` em projeto
   vazio (negação sem grant, sem criar estado), nunca escreve registro, evento ou
   transição e nunca resolve nem lê a raiz do produtor (os registros moram no
   estado local do consumidor; o produtor é validado somente no registry). Em
   projeto com o grant aprovado mas sem pedidos do par, relata zero com exit `0`.
   Os persistidos permanecem byte-idênticos após a leitura.
4. **Sem evento de auditoria da leitura (decisão explícita):** diferente das
   leituras de artefatos publicados do produtor (`capabilities`/`metrics`/`brief`,
   que auditam porque leem artefatos externos), esta listagem lê somente registros
   locais já validados e já auditados na criação (`contextbridge.work_request.created`).
   Gravar um evento `work_request.read` exigiria escrita no ledger — e, em projeto
   vazio, a criação de estado — quebrando a garantia somente-leitura acima; por isso
   nenhum evento é gravado e nenhuma saída depende de escrita.
5. **Nenhuma inferência:** listar não aceita nem rejeita o pedido, não comenta,
   não marca como lido no sentido de negócio, não o transforma em plano/tarefa, não
   reserva orçamento e não despacha; o estado persistido permanece
   `pending_local_review`. O título continua metadado delimitado exibido somente ao
   operador local. As opções são fechadas (`--config`, `--workspace`, `--output json`,
   cada uma no máximo uma vez) e validadas antes de ler; `--output json` emite
   `{consumer_workspace_id, producer_workspace_id, evaluated_at, request_count, requests}`
   (Frente 101), com `expired` somente leitura por registro classificado no instante da
   invocação.

## Decisão local do produtor sobre o pedido (`bridge request-review`, Frente 65)

```bash
gubern bridge request-review <producer-workspace> --workspace <consumer-workspace> --request <request-id> --decision accepted|rejected [--output json]
```

O produtor endereçado aceita ou rejeita um work request pendente por `request_id`,
fechando o ciclo local abrir (`bridge request`, Frente 62) → listar (`bridge requests`,
Frente 63) → decidir. Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.review`:** separada de
   `project.work_request.create`, de `project.work_request.read` e das permissões de
   leitura de capabilities/métricas — decidir não é a mesma autoridade que abrir,
   listar nem ler artefatos publicados. O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestReview` exige o grant exato
   consumer→producer `approved` **antes** de ler ou decidir; grant ausente/`revoked`,
   par invertido, outro par ou workspace fora do registry/desabilitado negam com a
   mesma mensagem genérica, sem saída e sem escrita, e sem criar estado em projeto
   vazio. Os grants continuam vazios por padrão e nenhum é inferido.
2. **Registro append-only separado, original intacto:** a decisão **nunca** reescreve
   `bridge-work-requests/<request_id>.json`, que permanece `pending_local_review`
   byte-idêntico. O registro de decisão mora no diretório privado irmão
   `bridge-work-request-reviews/<request_id>.json` (`0700`/`0600`, publicação exclusiva
   por temporário + hard link + fsync, no mesmo padrão das reservas e dos pedidos),
   com `consumer_workspace_id`, `producer_workspace_id`, `decision: accepted|rejected`,
   `request_fingerprint_sha256` recalculado do pedido persistido do par exato,
   `dispatch_authorized: false`, `plan_created: false`, `decided_at` e fingerprint
   próprio recalculado na releitura. Nenhum arquivo é escrito na raiz do produtor e a
   raiz do produtor nem é resolvida: registros moram no estado local do consumidor e o
   produtor é validado somente no registry.
3. **Alvo validado na listagem do par exato:** o pedido precisa existir em
   `listContextBridgeWorkRequests` (que valida **todos** os registros persistidos antes
   da seleção por par): `request_id` desconhecido, de outro par ou do par invertido, e
   qualquer registro adulterado de qualquer par, falham fechados antes de qualquer
   escrita. Um pedido legitimamente distinto é uma nova decisão; registro de decisão
   adulterado também falha fechado na releitura, sem sobrescrita.
4. **Singularidade, replay e auditoria sem o título:** somente a primeira decisão
   persiste. Repetir a mesma decisão devolve o registro existente
   (`review_replayed: true`), sem novo arquivo nem evento; uma decisão divergente sobre
   o mesmo pedido falha fechado, preservando arquivo e evento originais. Somente a
   primeira decisão grava um único evento `contextbridge.work_request.reviewed`
   metadata-only (`consumer_workspace_id` no envelope, `producer_workspace_id`,
   `request_id`, `decision`, fingerprints; **sem** o título). Não há transação ACID
   entre registro e ledger — falha relatada deixa o estado inspecionável pelas
   consultas locais, nunca uma alegação falsa. Com a Frente 101, um aceite (`accepted`)
   novo sobre pedido expirado falha fechado, enquanto replay da decisão já persistida
   segue devolvendo o original após a janela e `rejected` continua registrável (seção
   própria abaixo).
5. **Nenhuma inferência:** aceitar não cria plano/tarefa (a transformação em plano
   local do líder é frente posterior exatamente definida), não reserva orçamento, não
   despacha nem concede grant; rejeitar também não cria
   nada além do próprio registro. As opções são fechadas (`--config`, `--workspace`,
   `--request`, `--decision`, `--output json`, cada uma no máximo uma vez) e validadas
   antes de ler/escrever; `--output json` emite o registro de decisão acrescido de
   `review_created`/`review_replayed`.

## Transformação em plano local do líder (`bridge request-plan`, Frente 66)

```bash
gubern bridge request-plan <producer-workspace> --workspace <consumer-workspace> --request <request-id> --risk <L0-L4> --accept <texto> [--constraint <texto>] [--max-cost <n>] [--currency <ISO>] [--timeout <s>] [--output json]
```

Somente um work request com decisão `accepted` persistida do par exato pode virar um plano
`draft` local do produtor (líder que executará), pelo verbo próprio e explícito, com vínculo
auditável pedido↔plano. Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.plan`:** separada de create/read/review e
   das leituras de capabilities/métricas — decidir não é planejar, e nenhuma implica outra.
   O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestPlan` exige o grant exato
   consumer→producer `approved` **antes** de ler ou escrever; grant ausente/`revoked`, par
   invertido, outro par ou workspace fora do registry/desabilitado negam com a mesma
   mensagem genérica, sem criar estado em projeto vazio. Os grants continuam vazios por padrão.
2. **Plano `draft` no produtor, sem campo inventado:** o envelope nasce `draft` com
   `workspace_id` do produtor, `objective` igual ao título delimitado do pedido (sem texto
   livre novo), sem dependências e sem `runtime_profile`. Risco, critérios de aceite,
   restrições, teto e timeout são opções explícitas do operador no mesmo precedente de
   `gubern plan` (`--risk` e ao menos um `--accept` obrigatórios; `--max-cost` padrão `0`,
   `--currency` padrão `BRL` e `--timeout` padrão `1800` são os defaults já existentes do
   criador de plano, nunca defaults novos silenciosos). O teto declarado continua
   `unverified`: criar o `draft` não reserva orçamento.
3. **Pré-condição verificável e originais intactos:** pedido e decisão são revalidados pelas
   listagens persistidas (que validam **todos** os registros antes da seleção por par):
   o alvo precisa estar no par exato, a decisão do par exato precisa existir com
   `decision: accepted` e `request_fingerprint_sha256` recalculado do pedido persistido
   igual ao vínculo da decisão. Rejeitado, sem decisão, outro par/invertido ou registro
   adulterado de qualquer par falham fechados antes de qualquer escrita. Pedido e decisão
   permanecem byte-idênticos (`pending_local_review` e `accepted` persistidos); nenhum
   arquivo é escrito na raiz do produtor — plano e vínculo moram no estado local do operador,
   com o `workspace_id` do produtor somente no envelope. Com a Frente 101, a primeira
   conversão de pedido já expirado no instante da invocação falha fechado antes de qualquer
   escrita (seção própria abaixo); o replay de vínculo já persistido não reavalia a janela.
4. **Singularidade, vínculo e replay:** um pedido aceito gera no máximo um plano. O vínculo é
   um registro append-only privado e singular em
   `bridge-work-request-plans/<request_id>.json` (`0700`/`0600`, temporário + hard link +
   fsync), com `request_id`, `task_id`, par exato, fingerprints recalculados do pedido e da
   decisão, `status: draft_plan_created`, `dispatch_authorized: false`, `created_at` e
   fingerprint próprio recalculado na releitura. O plano reutiliza o formato/persistência de
   `gubern plan` (`saveNewTaskPlan`, nunca sobrescreve) e o evento `task.plan.created`;
   a primeira criação grava ainda um único evento metadata-only
   `contextbridge.work_request.plan_created` (sem o título). Repetir a transformação com as
   mesmas opções devolve o plano e o vínculo existentes (`plan_replayed: true`) sem novo
   arquivo nem evento; opções divergentes das persistidas no plano, divergência de
   fingerprint ou plano vinculado ausente/divergente falham fechados — nunca um segundo
   plano. Não há transação ACID entre plano, vínculo e ledger: falha de I/O no meio é
   relatada como interrupção com o parcial inspecionável no padrão de
   `plan decompose --apply`.
5. **Nenhuma inferência:** criar o `draft` não transiciona para `ready`, não entra em
   `queue`, não reserva orçamento, não seleciona provider/modelo/runtime e não despacha.
   As opções são fechadas (`--config`, `--workspace`, `--request`, `--risk`, `--accept`,
   `--constraint`, `--max-cost`, `--currency`, `--timeout` e `--output json`) e validadas
   antes de ler/escrever; `--output json` emite o vínculo acrescido do envelope completo em
   `plan` e de `plan_created`/`plan_replayed`.

## Comentário local do produtor endereçado (`bridge request-comment`, Frente 68)

```bash
gubern bridge request-comment <producer-workspace> --workspace <consumer-workspace> --request <request-id> --comment <texto> [--output json]
```

O produtor endereçado anexa um comentário textual delimitado a um work request já persistido
(Frentes 62/63/65/66), pendente ou já decidido, sem mudar o estado do pedido nem o da decisão.
Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.comment`:** separada de create/read/review/plan
   e das leituras de capabilities/métricas — comentar não implica nenhuma outra autoridade.
   O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestComment` exige o grant exato
   consumer→producer `approved` **antes** de ler ou escrever; grant ausente/`revoked`, par
   invertido, outro par ou workspace fora do registry/desabilitado negam com a mesma mensagem
   genérica, sem criar estado em projeto vazio. Os grants continuam vazios por padrão.
2. **Texto delimitado e limitado:** valor único de `--comment`, após trim de 1 a 500 caracteres,
   sem caracteres de controle nem quebra de linha, persistido somente no campo `comment` do
   próprio registro (nunca no evento do ledger, que carrega apenas `comment_length`).
3. **Pré-condição verificável e originais intactos:** o pedido precisa existir nas listagens
   persistidas (que validam **todos** os registros antes da seleção por par) endereçado
   exatamente ao par informado: desconhecido, de outro par, do par invertido ou adulterado
   falha fechado antes de qualquer escrita, com pedido e decisão (se houver) byte-idênticos.
   O comentário é permitido com o pedido `pending_local_review` ou já decidido e nunca altera
   esse estado. Nenhum arquivo é escrito na raiz do produtor — registros moram no estado local.
4. **Append-only por invocação, encadeado por sequência:** repetir o mesmo texto é um comentário
   novo, nunca replay. Cada registro mora em
   `bridge-work-request-comments/comment-<comment_id>.json` (`0700`/`0600`, publicação exclusiva
   por temporário + hard link + fsync), com `sequence` contígua a partir de 1 por pedido,
   `request_id`, par exato, `request_fingerprint_sha256` recalculado do pedido persistido,
   `dispatch_authorized: false`, `plan_created: false`, `commented_at` e fingerprint próprio
   recalculado na releitura; lacuna de sequência, vínculo divergente ou adulteração de qualquer
   comentário falha fechado na listagem e antes de nova escrita. Cada comentário grava um único
   evento metadata-only `contextbridge.work_request.commented` (sem o texto nem o título).
   Não há transação ACID entre registro e ledger — falha relatada deixa o estado inspecionável
   pelas consultas locais, nunca uma alegação falsa.
5. **Nenhuma inferência:** comentar não transiciona o pedido nem a decisão, não cria plano/tarefa
   (isso é `bridge request-plan`, Frente 66), não reserva orçamento, não concede grant e não
   despacha. As opções são fechadas (`--config`, `--workspace`, `--request`, `--comment`,
   `--output json`, cada uma no máximo uma vez) e validadas antes de ler/escrever;
   `--output json` emite o registro do comentário acrescido de `comment_created: true`.

## Leitura dos comentários do pedido pelo par exato (`bridge request-comments`, Frente 69)

```bash
gubern bridge request-comments <producer-workspace> --workspace <consumer-workspace> --request <request-id> [--output json]
```

O par exato lê somente leitura os comentários já persistidos (Frente 68) de um work request,
com a cadeia por sequência revalidada, sem escrever nada, sem criar estado, sem evento novo
e sem resolver a raiz do produtor. Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.comment.read`:** separada de
   create/read/review/plan/comment e das leituras de capabilities/métricas — ler comentários não
   implica comentar nem ser autorizado por nenhuma delas. O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestCommentRead` exige o grant exato
   consumer→producer `approved` **antes** de ler qualquer registro; grant ausente/`revoked`,
   par invertido, outro par ou workspace fora do registry/desabilitado negam com a mesma
   mensagem genérica, sem criar estado em projeto vazio. Os grants continuam vazios por padrão.
2. **Pré-condição verificável:** o pedido precisa existir nas listagens persistidas (que
   validam **todos** os registros antes da seleção por par) endereçado exatamente ao par
   informado — pedido de outro par, invertido, desconhecido ou adulterado falha fechado antes
   de qualquer saída, e nenhum comentário de outro pedido/par é exposto (seleção pura por
   `request_id`+par sobre os registros já validados, no padrão de `bridge requests`). A cadeia
   de comentários do pedido é revalidada como um todo (sequências contíguas desde 1, par e
   fingerprint únicos; comentário com o mesmo `request_id` sob outro par ou com vínculo
   divergente do fingerprint recalculado do pedido falha fechado em vez de ser ocultado;
   adulteração de qualquer comentário — do pedido ou de outro já validado na listagem — também
   falha fechado antes da saída). Pedido existente sem comentários relata zero com exit 0.
3. **Somente leitura real:** nunca cria `.gubern` em projeto vazio, nunca escreve
   registro/evento/transição, nunca resolve a raiz do produtor e não comenta, decide, planeja
   nem despacha. As opções são fechadas (`--config`, `--workspace`, `--request`, `--output json`,
   cada uma no máximo uma vez) e validadas antes de ler; `--output json` emite par, `request_id`,
   `comment_count` e os registros completos dos comentários em ordem de sequência.
4. **Nenhuma inferência:** ler comentários não transiciona pedido, decisão ou comentários, não
   cria plano (isso é `bridge request-plan`, Frente 66) e não concede gateway autenticado.

## Leitura da decisão do pedido pelo par exato (`bridge request-decision`, Frente 70)

```bash
gubern bridge request-decision <producer-workspace> --workspace <consumer-workspace> --request <request-id> [--output json]
```

O par exato lê somente leitura a decisão já persistida (`bridge request-review`, Frente 65)
de um work request — `accepted` ou `rejected` —, sem escrever nada, sem criar estado, sem
evento novo e sem resolver a raiz do produtor. Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.review.read`:** separada de
   create/read/review/plan/comment/comment.read e das leituras de capabilities/métricas —
   ler a decisão não implica decidir, comentar nem ser autorizado por nenhuma delas. O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestReviewRead` exige o grant exato
   consumer→producer `approved` **antes** de ler qualquer registro; grant ausente/`revoked`,
   par invertido, outro par ou workspace fora do registry/desabilitado negam com a mesma
   mensagem genérica, sem criar estado em projeto vazio. Os grants continuam vazios por padrão.
2. **Pré-condição verificável:** o pedido precisa existir nas listagens persistidas (que
   validam **todos** os registros antes da seleção por par) endereçado exatamente ao par
   informado e a decisão desse mesmo par precisa estar vinculada por `request_id` +
   fingerprint recalculado do pedido persistido — pedido/decisão de outro par, invertido,
   desconhecido, divergente ou adulterado falha fechado antes de qualquer saída, com seleção
   pura sobre os registros já validados no padrão de `bridge requests`/`request-comments`
   (decisão com o mesmo `request_id` sob outro par, com vínculo divergente ou duplicada falha
   fechado em vez de ser ocultada ou escolhida; adulteração de qualquer registro — do pedido
   ou de outro já validado nas listagens — também fecha antes da saída). `rejected` também é
   uma decisão legível: esta leitura não exige `accepted` (isso é a pré-condição do
   `bridge request-plan`, Frente 66). Pedido existente do par exato ainda sem decisão relata
   honestamente a ausência (`decision_count: 0`, `decision: null`) com exit 0, sem inferir
   estado a partir do pedido `pending_local_review`, que nunca é reescrito.
3. **Somente leitura real:** nunca cria `.gubern` em projeto vazio, nunca escreve
   registro/evento/transição, nunca resolve a raiz do produtor e não decide, comenta, planeja
   nem despacha. As opções são fechadas (`--config`, `--workspace`, `--request`, `--output json`,
   cada uma no máximo uma vez) e validadas antes de ler; `--output json` emite par, `request_id`,
   `decision_count` e o registro completo da decisão ou `null`.
4. **Nenhuma inferência:** ler a decisão não transiciona pedido ou decisão, não cria plano
   (isso é `bridge request-plan`, Frente 66) e não concede gateway autenticado.

## Leitura do vínculo de plano do pedido pelo par exato (`bridge request-plan-link`, Frente 71)

```bash
gubern bridge request-plan-link <producer-workspace> --workspace <consumer-workspace> --request <request-id> [--output json]
```

O par exato lê somente leitura o vínculo de plano já persistido (`bridge request-plan`, Frente 66)
de um work request, sem escrever nada, sem criar estado, sem evento novo e sem resolver a raiz
do produtor. Decisões de entrada fixadas antes do código:

1. **Permissão nova e exata `project.work_request.plan.read`:** separada de
   create/read/review/plan/comment/comment.read/review.read e das leituras de
   capabilities/métricas — ler o vínculo não implica planejar, decidir, comentar nem ser
   autorizado por nenhuma delas. O enum de
   [`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json)
   é estendido e `authorizeContextBridgeWorkRequestPlanRead` exige o grant exato
   consumer→producer `approved` **antes** de ler qualquer registro; grant ausente/`revoked`,
   par invertido, outro par ou workspace fora do registry/desabilitado negam com a mesma
   mensagem genérica, sem criar estado em projeto vazio. Os grants continuam vazios por padrão.
2. **Pré-condição verificável:** o pedido precisa existir nas listagens persistidas (que
   validam **todos** os registros antes da seleção por par) endereçado exatamente ao par
   informado e sua decisão — reusando o seletor da Frente 70 sobre as mesmas listagens —
   vinculada por `request_id` + fingerprint recalculado do pedido persistido. Pedido ainda sem
   decisão, rejeitado ou aceito ainda não transformado relata honestamente a ausência do vínculo
   (`plan_link_count: 0`, `plan_link: null`) com exit 0, sem inferir estado. Um vínculo presente
   exige decisão `accepted` do mesmo par vinculada por fingerprint (rechecada por
   `assertContextBridgeWorkRequestPlanLinkMatches`): vínculo com o mesmo `request_id` sob outro
   par, com vínculo divergente ou duplicado falha fechado em vez de ser ocultado ou escolhido;
   adulteração de qualquer registro — do pedido, da decisão, do vínculo ou de outro já validado
   nas listagens — também fecha antes da saída.
3. **Somente leitura real:** nunca cria `.gubern` em projeto vazio, nunca escreve
   registro/evento/transição, nunca resolve a raiz do produtor e não planeja, decide, comenta
   nem despacha. As opções são fechadas (`--config`, `--workspace`, `--request`, `--output json`,
   cada uma no máximo uma vez) e validadas antes de ler; esta leitura emite somente o registro
   do vínculo (ou `null`), nunca o envelope do plano — o `task_id` permite a leitura existente
   `plan show`.
4. **Nenhuma inferência:** ler o vínculo não transiciona pedido, decisão ou vínculo, não cria
   plano (isso é `bridge request-plan`, Frente 66) e não concede gateway autenticado.

## Caos e recuperação offline das listagens persistidas (`test/context-bridge-chaos.test.ts`, Frente 72)

Suíte determinística somente-local sobre os quatro diretórios privados persistidos (pedidos,
decisões, vínculos de plano e comentários) e sobre os seletores puros, sem comando, permissão ou
capacidade novos. Decisões de entrada fixadas antes dos testes:

1. **Nenhuma capacidade nova:** a suíte injeta corrupção, truncamento e adulteração cruzada nas
   listagens já existentes e prova o fechamento das leituras existentes
   (`bridge requests`/`request-comments`/`request-decision`/`request-plan-link`); correção mínima
   somente quando um vetor demonstrasse fail-open.
2. **Matriz coberta:** JSON truncado/vazio/não-objeto, fingerprint adulterado, campo obrigatório
   removido, campo extra, título adulterado sem recalcular o vínculo, nomes de arquivo trocados
   entre dois pedidos, symlink no lugar do registro, permissões amplas de arquivo e de diretório,
   segundo nome por hardlink (mesmo inode), lacuna na cadeia de comentários, corrupção de registro
   de outro pedido/par (a listagem inteira fecha antes da saída), comentário cruzado
   pedido↔fingerprint, decisão divergente ou sob o par invertido, vínculo de pedido rejeitado e
   vínculo com fingerprint de outra decisão. Nos seletores puros: registro singular duplicado
   (decisão, vínculo e comentário) e vínculo cruzado pedido↔decisão↔plano↔comentário.
3. **Fechamento honesto por vetor:** exit não-zero, `stdout` vazio, estado local (ledger, registros
   e policy) byte-idêntico ao anterior à leitura corrompida, nenhum registro de outro par/pedido na
   saída; restaurados os bytes originais, o caminho íntegro volta a responder com exit 0. Arquivo
   temporário residual de escrita interrompida (`.<id>.<uuid>.tmp`) e arquivo fora do esquema
   `<id>.json` nunca são expostos como registro válido — o leitor reconhece somente registros
   privados `<id>.json` do seu diretório e ignora os demais nomes; um `.json` renomeado para outro
   nome válido do esquema falha na conferência nome↔`request_id`/`comment_id`.
4. **Único fail-open encontrado e corrigido:** `selectAcceptedContextBridgeWorkRequest` escolhia a
   primeira decisão do par exato com `find`, ignorando silenciosamente uma segunda decisão do mesmo
   pedido (aceita+rejeitada, duplicada) ou uma decisão do mesmo pedido sob outro par. O seletor
   passou a aplicar a mesma regra da leitura de decisão (Frente 70): qualquer decisão com o
   `request_id` do pedido sob outro par, com fingerprint divergente ou duplicada falha fechado como
   divergente, antes de qualquer seleção. As listagens persistidas já garantiam um único arquivo por
   `request_id`; a correção fecha o contrato do seletor puro para qualquer entrada. Nenhum outro
   vetor falhou aberto.

## TTL e expiração determinística de work requests (`bridge request --ttl-seconds`, Frente 101)

```bash
gubern bridge request <producer-workspace> --workspace <consumer-workspace> --title <texto> [--ttl-seconds <segundos>] [--output json]
```

Janela opcional e aditiva sobre o pedido da Frente 62 (Camada 3, C3-4), no mesmo desenho do
TTL de reservas de orçamento da Frente 99 (`docs/29`), sem preço oficial, sem rede e sem
dispatch. Decisões de entrada fixadas antes do código:

1. **Janela opcional aditiva, fingerprint v1 preservado:** `--ttl-seconds` aceita somente
   inteiro de 1 a 31536000, validado na CLI (texto `^[0-9]+$`, antes de carregar o projeto) e
   no construtor puro `buildContextBridgeWorkRequest`. O registro persiste aditivamente
   `ttl_seconds` + `expires_at` canônico (`created_at + ttl`, ida-e-volta de `toISOString()` na
   releitura), juntos ou ausentes; registros legados sem os campos (inclusive o exemplo
   versionado) seguem validando e replaying byte-idênticos. `request_id` e o fingerprint v1
   continuam somente sobre par/título/status — nunca cobrem TTL — e a divergência de TTL no
   replay é verificada explicitamente na loja: mesmo TTL devolve o `expires_at` original,
   TTL diferente ou presente/ausente em relação ao persistido falha fechado. O evento
   `contextbridge.work_request.created` registra `ttl_seconds`/`expires_at` somente quando
   informados. O schema declara os dois campos como opcionais (a parser impõe a presença
   conjunta e a igualdade exata `expires_at = created_at + ttl_seconds`).
2. **Classificação pura e inclusiva na fronteira:** `contextBridgeWorkRequestExpiredAt`
   (`expires_at <=` instante avaliado; sem `expires_at`, nunca expira) e
   `assertContextBridgeWorkRequestNotExpiredAt` são projeções puras: classificar nunca
   escreve baixa, evento ou transição, e não há avaliações retroativas — o instante avaliado
   é sempre o da invocação (`decided_at` da revisão, instante da conversão ou `created_at`
   do vínculo em construção).
3. **Escritores positivos fail-closed, resto intacto:** um `accepted` novo no instante ou
   após `expires_at` é recusado na revisão orquestrada e na loja de decisões (quando o
   pedido persistido do par exato é encontrado pelo fingerprint recalculado); `rejected`
   continua registrável após a janela (recusar não é aceite) e o replay de uma decisão já
   persistida devolve o original mesmo após a janela. A primeira conversão em plano de
   pedido expirado falha fechado antes de qualquer escrita ou criação de estado
   (`selectAcceptedContextBridgeWorkRequest` aceita o instante avaliado opcional; a CLI o
   impõe após o replay e antes de persistir plano ou vínculo; a loja do vínculo reafirma com
   o `created_at` do link), enquanto o replay de vínculo já persistido compara o plano e
   devolve `plan_replayed: true` sem reavaliar a janela. Comentários não são bloqueados:
   comentar não aceita nem converte o pedido.
4. **Leitura somente leitura intacta e auditável:** pedidos expirados permanecem visíveis
   em `bridge requests` (que expõe `evaluated_at` e `expired` por registro somente leitura,
   sem criar `.gubern/`, sem evento e sem escrita), `bridge request-decision`,
   `bridge request-plan-link`, `bridge brief` e nas demais listagens. Campos de TTL
   adulterados (somente um dos campos, `ttl_seconds` fora da faixa/não inteiro,
   `expires_at` divergente de `created_at + ttl`, forma não canônica) fecham todas as
   listagens na releitura, sem afrouxar nenhuma invariante anterior.
5. **Suítes:** `test/bridge-work-request-ttl.test.ts` (9 testes: builder legível/legado,
   limites, classificador inclusivo, asserção, loja/replay/divergência, parser com nove
   vetores, revisão orquestrada e de loja, plano com instante avaliado e replay, isolamento
   entre pares e caminho legado) e `test/bridge-work-request-ttl-chaos.test.ts` (7 testes:
   CLI pedido/evento/replay/divergência, `--ttl-seconds` inválido sem criar estado,
   aceite bloqueado sem escrita com `rejected` persistente, conversão bloqueada com todas
   as leituras saudáveis, caminho feliz dentro da janela, adulteração com recuperação e
   replay de vínculo pós-expiração). Nenhum teste removido ou afrouxado; a única expectativa
   atualizada é a mensagem de opções do `bridge request` e o JSON aditivo de
   `bridge requests`.
6. **Resíduo honesto:** a relação exata `expires_at = created_at + ttl_seconds` é exigida na
   releitura, mas o fingerprint é público e sem chave (como o v1 sempre foi): quem edita o
   estado local pode recomputar campos coerentes — a proteção é contra corrupção/divergência
   acidental, não contra editor deliberado do próprio estado, mesmo modelo das Frentes
   57/59/61/99. As lojas standalone de decisão e de vínculo impõem a expiração quando o
   pedido persistido correspondente é encontrado; o caminho orquestrado e a CLI sempre
   resolvem o alvo antes de escrever. A expiração nunca autoriza nem executa nada: apenas
   recusa os escritores positivos e classifica em leitura.

## Limites de autoridade

- O grant é configuração local do operador GUBERN, não consentimento OAuth nem grant do
  produto produtor.
- A CLI local não autentica múltiplos usuários. Um usuário com acesso ao filesystem pode
  editar a policy ou ler os arquivos diretamente; isto não substitui o Authorization
  Gateway nem é uma fronteira para usuários hostis no mesmo sistema.
- O comando `capabilities` não lê métricas (o `bridge brief` composto é a única leitura que
  combina os dois artefatos, sob os dois grants exatos, na seção acima), summaries textuais,
  dados de cliente, issues, repositórios ou qualquer caminho arbitrário; não faz escrita no
  workspace produtor.
- Não há comando para criar grants. A policy local deve ser editada pelo operador e os
  grants devem iniciar vazios.
- O `bridge request` grava somente no estado local do consumidor e não toca o produtor;
  o `bridge requests` lê somente esse estado local sob o grant exato de leitura e
  também não toca o produtor; o `bridge request-review` decide sob o grant exato e
  separado de revisão, gravando somente o registro de decisão no mesmo estado local;
  o `bridge request-plan` transforma somente o pedido `accepted` do par exato, sob o
  grant exato e separado de planejamento, num plano `draft` do produtor persistido no
  mesmo estado local (sem escrita na raiz do produtor, sem transição nem dispatch);
  o `bridge request-comment` anexa somente o comentário delimitado do produtor
  endereçado, sob o grant exato e separado de comentário, num registro append-only
  encadeado no mesmo estado local, sem mudar o estado do pedido ou da decisão e
  sem criar plano ou dispatch; o `bridge request-comments` lê somente leitura, sob o grant
  exato e separado de leitura de comentários, a cadeia revalidada dos comentários do pedido
  do par exato, sem escrever nada nem resolver a raiz do produtor; o `bridge request-decision`
  lê somente leitura, sob o grant exato e separado de leitura da decisão, a decisão já
  persistida do pedido do par exato (ou a ausência honesta dela), sem escrever nada nem
  resolver a raiz do produtor; o `bridge request-plan-link` lê somente leitura, sob o grant
  exato e separado de leitura do vínculo, o vínculo de plano já persistido do pedido do par
  exato (ou a ausência honesta dele), emitindo só o registro do vínculo e nunca o envelope do
  plano, sem escrever nada nem resolver a raiz do produtor. Um work request com TTL expirado
  (Frente 101) não aceita aceite novo nem primeira conversão em plano, mas permanece
  auditável por todas as leituras somente leitura; pedidos sem TTL não mudam de comportamento.
  Qualquer gateway autenticado segue pendente.
