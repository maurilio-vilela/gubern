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
gubern bridge request <producer-workspace> --workspace <consumer-workspace> --title <texto> [--output json]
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
   As opções são fechadas (`--config`, `--workspace`, `--title`, `--output json`, cada uma
   no máximo uma vez) e validadas antes de ler/escrever; workspace/título inválidos falham
   fechados antes da leitura da policy.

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
   `{consumer_workspace_id, producer_workspace_id, request_count, requests}`.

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
   consultas locais, nunca uma alegação falsa.
5. **Nenhuma inferência:** aceitar não cria plano/tarefa (a transformação em plano
   local do líder é frente posterior exatamente definida), não reserva orçamento, não
   despacha, não concede grant e não comenta em texto livre; rejeitar também não cria
   nada além do próprio registro. As opções são fechadas (`--config`, `--workspace`,
   `--request`, `--decision`, `--output json`, cada uma no máximo uma vez) e validadas
   antes de ler/escrever; `--output json` emite o registro de decisão acrescido de
   `review_created`/`review_replayed`.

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
  separado de revisão, gravando somente o registro de decisão no mesmo estado local.
  Transformar o pedido aceito em plano local do líder, comentar o pedido com texto
  livre e qualquer gateway autenticado seguem pendentes.
