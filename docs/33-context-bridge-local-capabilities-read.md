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

## Limites de autoridade

- O grant é configuração local do operador GUBERN, não consentimento OAuth nem grant do
  produto produtor.
- A CLI local não autentica múltiplos usuários. Um usuário com acesso ao filesystem pode
  editar a policy ou ler os arquivos diretamente; isto não substitui o Authorization
  Gateway nem é uma fronteira para usuários hostis no mesmo sistema.
- A fatia não lê métricas, summaries textuais, dados de cliente, issues, repositórios ou
  qualquer caminho arbitrário; não faz escrita no workspace produtor.
- Não há comando para criar grants. A policy local deve ser editada pelo operador e os
  grants devem iniciar vazios.
