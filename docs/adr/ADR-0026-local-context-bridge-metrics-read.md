# ADR-0026 — Leitura local allowlist de métricas do Context Bridge

**Estado:** Accepted  
**Data:** 2026-12-13

## Contexto

O ADR-0021 entregou a leitura local de capabilities publicadas, mas o pacote completo de
publicação (ADR-0020) também valida métricas numéricas agregadas. O Office ainda precisa de
uma primeira leitura verificável dessas métricas entre workspaces sem gateway autenticado,
sem produtor remoto e sem expor IDs ou valores de métricas na auditoria.

## Decisão

Implementar `gubern bridge metrics <producer> --workspace <consumer>` para ler apenas
`.gubern/bridge/metrics.json` do producer, após um grant exato consumer→producer para
`project.metrics.read`, `approved`, na policy local privada `.gubern/bridge-access.yaml`
existente. `project.capabilities.read` não autoriza métricas e `project.metrics.read` não
autoriza capabilities; default deny. Consumer e producer precisam existir e estar
habilitados no registry, como no comando de capabilities.

O artefato é um objeto version 1 com `workspace_id`, `published_at`, `source_system`,
`source_updated_at`, `classification` (`public`|`internal`) e `metrics`, sem capabilities. A
validação estrita de métricas é reutilizada de `parsePublishedProjectContext` (IDs,
timestamps, campos desconhecidos, status, value, períodos e limites idênticos); o
`workspace_id` precisa corresponder exatamente ao producer. Texto livre, records, contatos,
URLs, tokens, grants ou payloads continuam rejeitados. A leitura local compartilha o mesmo
reader fixo protegido de `capabilities.json` (diretório privado sem symlink, arquivo regular
privado com `nlink` 1, até 256 KiB, `O_NOFOLLOW`, dev/ino estáveis e conteúdo validado); o
caminho não é escolhido pelo usuário.

O Event Ledger registra `contextbridge.metrics.read` com consumer como workspace,
`producer_workspace_id`, `metric_count`, `classification`, `source_system`,
`source_updated_at` e `publication_time`; nenhum ID ou valor de métrica é copiado. A saída
JSON inclui consumer, producer, provenância, classificação, timestamps e métricas, sem
capabilities. A operação não executa ferramenta e não muda task/worker.

## Consequências

- Métricas agregadas passam a ser consumíveis localmente com fail-closed, trilha
  metadata-only e o mesmo padrão de proteção de arquivo do ADR-0021.
- A policy local continua sem autenticar identidade humana nem proteger contra quem tem
  acesso ao filesystem; segue não sendo Authorization Gateway, grant de produto ou
  fronteira multiusuário (ADR-0021).

## Limites

- Não há produtor remoto, gateway autenticado, OAuth, grants de produto, briefs, work
  requests, summaries ou execução de ferramentas.
- Não há comando para criar grants; a policy inicia vazia e é editada pelo operador.
- `internal` classifica o dado, mas não autoriza compartilhamento.

## Referências

- [ADR-0021 — Leitura local allowlist de capabilities](ADR-0021-local-context-bridge-capabilities-read.md)
- [ADR-0020 — Contrato local de publicação do Context Bridge](ADR-0020-local-context-bridge-publication-contract.md)
- [Leitura local de métricas](../36-context-bridge-local-metrics-read.md)
- [Contrato de publicação](../32-context-bridge-publication-contract.md)
