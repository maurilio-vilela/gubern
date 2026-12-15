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
