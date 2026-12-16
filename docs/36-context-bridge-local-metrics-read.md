# 36 — Leitura local de métricas pelo Context Bridge

```bash
gubern bridge metrics <producer-workspace> --workspace <consumer-workspace>
```

O comando procura o pacote fixo `.gubern/bridge/metrics.json` na raiz local do workspace
produtor e retorna apenas workspace, classificação, origem, timestamps e as métricas
agregadas (id, valor, unidade, período e status). Nenhuma capability é retornada. O arquivo
deve ser privado, regular, sem symlink/hard link e limitado a 256 KiB — as mesmas proteções
da leitura de capabilities, compartilhadas pelo mesmo reader fixo; o caminho não é escolhido
pelo usuário. O `workspace_id` do pacote precisa corresponder exatamente ao produtor
consultado. Um exemplo válido está em
[`config/published-metrics.example.json`](../config/published-metrics.example.json).

## Contrato do pacote

O pacote é um objeto version 1 com `workspace_id`, `published_at`, `source_system`,
`source_updated_at`, `classification` (`public`|`internal`) e `metrics`, sem `capabilities`
— o campo é rejeitado como desconhecido. As métricas reutilizam a validação estrita do
contrato de publicação (ADR-0020): IDs compatíveis, valor numérico finito ou `null` apenas
com status `unavailable`, timestamps UTC, períodos coerentes e no máximo 128 entradas com
IDs únicos. Texto livre, records, contatos, URLs, tokens, grants ou payloads são rejeitados.
Schema: [`contracts/context-bridge-metrics.schema.json`](../contracts/context-bridge-metrics.schema.json).

## Allowlist

A policy é a mesma `.gubern/bridge-access.yaml` de [`docs/33`](33-context-bridge-local-capabilities-read.md),
com grants vazios por padrão. A permissão `project.metrics.read` autoriza somente a leitura
de métricas para o par exato consumer→producer; `project.capabilities.read` não autoriza
métricas e vice-versa:

```yaml
version: 1
grants:
  - consumer_workspace_id: mundo-das-dunas
    producer_workspace_id: dialogix
    permission: project.metrics.read
    status: approved
```

`revoked` bloqueia; grants ausentes, inválidos, duplicados, workspaces desabilitados ou pares
não cadastrados falham fechados. O schema estendido está em
[`contracts/context-bridge-access.schema.json`](../contracts/context-bridge-access.schema.json).

Cada leitura só retorna os dados após registrar no Event Ledger o evento
`contextbridge.metrics.read` com consumer, producer, classification, `metric_count` e
timestamps/origem do pacote. Nenhum ID ou valor de métrica é copiado para a auditoria. Se o
registro falhar, a leitura falha antes de exibir o pacote. A operação não executa ferramenta
e não muda task/worker.

## Brief local composto (`bridge brief`)

```bash
gubern bridge brief <producer-workspace> --workspace <consumer-workspace> [--output json]
```

O `bridge brief` compõe, numa única leitura auditável, as métricas deste documento com as
capabilities de [`docs/33`](33-context-bridge-local-capabilities-read.md), reutilizando os
mesmos parsers validados e exigindo os dois grants exatos separados
(`project.capabilities.read` e `project.metrics.read`) antes de ler qualquer artefato —
qualquer negação nega o brief inteiro, sem saída parcial. Cada seção preserva a
proveniência do seu próprio pacote (sem mesclar cabeçalhos) e as métricas permanecem dado
reportado com o `status` publicado (`reported_data_verification: "unverified"` no JSON;
nunca billing oficial). A leitura grava um único evento metadata-only
`contextbridge.brief.read` (contagens e proveniência dos dois artefatos, sem IDs/valores
de métrica). Contrato completo, decisões e limites:
[`docs/33`](33-context-bridge-local-capabilities-read.md) seção “Brief local composto”.

## Work request local (`bridge request`)

```bash
gubern bridge request <producer-workspace> --workspace <consumer-workspace> --title <texto> [--output json]
```

Na sequência capabilities/metrics/brief, o consumidor pode abrir um work request
local para o produtor sob o grant exato e separado `project.work_request.create`
(grants de leitura nunca autorizam escrita). O registro privado fica somente no
estado local do consumidor (`bridge-work-requests/`, `0600`), com estado inicial
`pending_local_review`, `dispatch_authorized: false` e `plan_created: false`; o
evento `contextbridge.work_request.created` não copia o título. Nada é escrito no
produtor, nenhum plano/tarefa é criado e nenhum dispatch é autorizado. Contrato
completo e decisões: [`docs/33`](33-context-bridge-local-capabilities-read.md)
seção “Work request local”. A leitura dos pedidos pelo produtor endereçado
(`bridge requests`, Frente 63) usa o grant separado `project.work_request.read`
— o de create nunca a autoriza — e é somente leitura: seleção pura por par exato,
sem evento, sem escrita e sem resolver a raiz do produtor; listar não aceita,
planeja nem despacha. Contrato completo: [`docs/33`](33-context-bridge-local-capabilities-read.md)
seção “Leitura local pelo produtor endereçado”. A decisão do produtor endereçado
(`bridge request-review`, Frente 65) usa o grant separado `project.work_request.review`
— o de create/read nunca a autoriza — e persiste um registro de decisão append-only
vinculado ao pedido do par exato, sem reescrever o pedido original, sem criar
plano/tarefa e sem despachar; aceitar não transforma o pedido em plano (frente
posterior). Contrato completo: [`docs/33`](33-context-bridge-local-capabilities-read.md)
seção “Decisão local do produtor sobre o pedido”. A transformação do pedido aceito
em plano local `draft` do líder (`bridge request-plan`, Frente 66) usa o grant
separado `project.work_request.plan` — o de create/read/review nunca a autoriza —
e persiste o envelope `draft` no workspace produtor no mesmo estado local, com
vínculo append-only singular pedido↔plano, sem reescrever pedido ou decisão, sem
transição, reserva ou dispatch. Contrato completo: [`docs/33`](33-context-bridge-local-capabilities-read.md)
seção “Transformação em plano local do líder”. O comentário local do produtor
endereçado (`bridge request-comment`, Frente 68) usa o grant separado
`project.work_request.comment` — o de create/read/review/plan nunca o autoriza —
e persiste um registro append-only encadeado por sequência por pedido, sem mudar
o estado do pedido ou da decisão e sem criar plano ou despachar. Contrato completo:
[`docs/33`](33-context-bridge-local-capabilities-read.md) seção “Comentário local
do produtor endereçado”. A leitura somente leitura dos comentários do pedido pelo par
exato (`bridge request-comments`, Frente 69) usa o grant separado
`project.work_request.comment.read` — o de create/read/review/plan/comment nunca a
autoriza — e revalida a cadeia inteira sobre as listagens já validadas, sem escrever
nada, sem evento e sem resolver a raiz do produtor. Contrato completo:
[`docs/33`](33-context-bridge-local-capabilities-read.md) seção “Leitura dos comentários
do pedido pelo par exato”. A leitura somente leitura da decisão do pedido pelo par exato
(`bridge request-decision`, Frente 70) usa o grant separado
`project.work_request.review.read` — o de create/read/review/plan/comment/comment.read nunca a
autoriza — e revalida pedido e decisão sobre as listagens já validadas, relatando
`accepted`/`rejected` ou a ausência honesta de decisão, sem escrever nada, sem evento e sem
resolver a raiz do produtor. Contrato completo:
[`docs/33`](33-context-bridge-local-capabilities-read.md) seção “Leitura da decisão do pedido
pelo par exato”. A leitura somente leitura do vínculo de plano do pedido pelo par exato
(`bridge request-plan-link`, Frente 71) usa o grant separado
`project.work_request.plan.read` — o de create/read/review/plan/comment/comment.read/review.read nunca a
autoriza — e revalida pedido, decisão e vínculo sobre as listagens já validadas, exigindo
decisão `accepted` vinculada para expor um vínculo presente e relatando a ausência honesta
sem decisão/rejeitado/não transformado, sem escrever nada, sem evento e sem
resolver a raiz do produtor; emite somente o registro do vínculo, nunca o envelope do plano.
Contrato completo:
[`docs/33`](33-context-bridge-local-capabilities-read.md) seção “Leitura do vínculo de plano do pedido
pelo par exato”.

## Limites de autoridade

- O grant é configuração local do operador GUBERN, não consentimento OAuth nem grant do
  produto produtor (ADR-0026).
- A CLI local não autentica múltiplos usuários; quem tem acesso ao filesystem pode editar a
  policy ou ler os arquivos diretamente. Isto não substitui o Authorization Gateway nem é
  fronteira para usuários hostis no mesmo sistema.
- A fatia não lê summaries textuais, dados de cliente, issues, repositórios ou caminhos
  arbitrários; não faz escrita no workspace produtor.
- Não há comando para criar grants; o brief local composto (`bridge brief`, com os dois
  grants exatos), o registro local de work request (`bridge request`, Frente 62) e sua
  leitura somente leitura pelo produtor endereçado (`bridge requests`, Frente 63) e sua
  decisão local pelo produtor endereçado (`bridge request-review`, Frente 65) e sua
  transformação em plano `draft` do líder (`bridge request-plan`, Frente 66) e o
  comentário local do produtor endereçado (`bridge request-comment`, Frente 68) e sua
  leitura somente leitura dos comentários pelo par exato (`bridge request-comments`,
  Frente 69) e sua leitura somente leitura da decisão pelo par exato
  (`bridge request-decision`, Frente 70) e sua leitura somente leitura do vínculo de plano
  pelo par exato (`bridge request-plan-link`, Frente 71)
  estão implementados, e o gateway remoto segue pendente.
