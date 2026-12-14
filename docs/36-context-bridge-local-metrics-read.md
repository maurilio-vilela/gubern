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

## Limites de autoridade

- O grant é configuração local do operador GUBERN, não consentimento OAuth nem grant do
  produto produtor (ADR-0026).
- A CLI local não autentica múltiplos usuários; quem tem acesso ao filesystem pode editar a
  policy ou ler os arquivos diretamente. Isto não substitui o Authorization Gateway nem é
  fronteira para usuários hostis no mesmo sistema.
- A fatia não lê summaries textuais, dados de cliente, issues, repositórios ou caminhos
  arbitrários; não faz escrita no workspace produtor.
- Não há comando para criar grants; briefs, work requests e o gateway remoto seguem
  pendentes.
