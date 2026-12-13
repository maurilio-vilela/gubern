# ADR-0021 — Leitura local allowlist de capabilities do Context Bridge

**Estado:** Accepted  
**Data:** 2026-12-13

## Contexto

O contrato local de publicação permite validar capabilities e métricas agregadas, mas o
Office precisa de uma primeira leitura verificável entre workspaces. O Authorization
Gateway multiusuário e os grants de produto ainda não existem.

## Decisão

Implementar `gubern bridge capabilities <producer> --workspace <consumer>` para ler apenas
`.gubern/bridge/capabilities.json` do producer, após verificar um grant exato
consumer→producer para `project.capabilities.read` na policy local privada
`.gubern/bridge-access.yaml`. A policy inicia vazia. O pacote tem contrato próprio para
capabilities sem métricas e exige IDs compatíveis, timestamps UTC e classificação public
ou internal. A leitura é registrada no Event Ledger sem copiar os IDs de capability.

## Consequências

- O comando oferece uma primeira verificação local fail-closed e um caminho fixo do
  artefato, sem leitura arbitrária.
- A policy local não autentica a identidade humana nem protege contra quem possui acesso ao
  filesystem; não é autorização multiusuário nem grant do sistema de origem.
- Não estão implementados produtor, gateway remoto, OAuth, grants de produto, métricas,
  summaries, work requests ou execução de ferramentas.

## Referências

- [Modelo de autoridade e acesso](../08-authority-and-mcp-access.md)
- [Contrato de publicação](../32-context-bridge-publication-contract.md)
- [Leitura local de capabilities](../33-context-bridge-local-capabilities-read.md)
