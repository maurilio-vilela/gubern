# Architecture Decision Records

ADRs registram decisões que afetam limites de domínio, contratos, segurança e dependências.

- Use um arquivo por decisão: `ADR-NNNN-short-title.md`.
- Estados: Proposed, Accepted, Superseded ou Deprecated.
- Não edite uma decisão Accepted para alterar seu sentido; registre uma ADR substituta.
- Toda ADR deve conter contexto, decisão, consequências e links para documentos afetados.
- [ADR-0005 — CLI e persistência local inicial](ADR-0005-cli-and-local-state.md)
- [ADR-0006 — Office executivo e conectores de produtividade](ADR-0006-office-and-connectors.md)
- [ADR-0007 — Event Ledger local e cadeia de integridade](ADR-0007-local-event-ledger.md)
- [ADR-0008 — Git Worktree Manager local e isolamento por tarefa](ADR-0008-git-worktree-manager.md)
- [ADR-0009 — Lifecycle de tarefas e fila local por dependências](ADR-0009-task-lifecycle-and-local-queue.md)
- [ADR-0010 — Runner Linux com Bubblewrap e prlimit](ADR-0010-linux-sandboxed-command-runner.md)
- [ADR-0011 — Protocolo NDJSON de Runtime Adapter local](ADR-0011-runtime-adapter-protocol.md)
- [ADR-0012 — Registry local de quality gates](ADR-0012-local-quality-gate-registry.md)
- [ADR-0013 — Relatórios locais de mudanças do worktree](ADR-0013-local-worktree-change-reports.md)
- [ADR-0014 — Protocolo local de revisão independente](ADR-0014-local-independent-review-protocol.md)
- [ADR-0015 — Registry local de metadados de skills](ADR-0015-local-skill-metadata-registry.md)
- [ADR-0016 — Catálogo local metadata-only de conectores](ADR-0016-local-connector-metadata-catalog.md)
- [ADR-0017 — Catálogo local de perfis lógicos de roteamento](ADR-0017-local-logical-routing-catalog.md)
- [ADR-0018 — Resumo local agregado do Event Ledger](ADR-0018-local-event-ledger-summary.md)
- [ADR-0019 — Proveniência local e avaliação de frescor do Event Ledger](ADR-0019-local-event-source-freshness.md)
- [ADR-0020 — Contrato local de publicação do Context Bridge](ADR-0020-local-context-bridge-publication-contract.md)
- [ADR-0021 — Leitura local allowlist de capabilities do Context Bridge](ADR-0021-local-context-bridge-capabilities-read.md)
- [ADR-0022 — Persistência durável de arquivos locais](ADR-0022-durable-local-file-entries.md)
- [ADR-0023 — Inspeção local de registros de execução](ADR-0023-local-execution-record-inspection.md)
- [ADR-0024 — Reconciliação local assistida e retenção](ADR-0024-read-only-recovery-and-retention.md)
- [ADR-0025 — Idempotência de transições locais de tarefas](ADR-0025-local-task-transition-idempotency.md)
- [ADR-0026 — Leitura local allowlist de métricas do Context Bridge](ADR-0026-local-context-bridge-metrics-read.md)
- [ADR-0027 — Recuperação durable de dispatch local após reinício](ADR-0027-durable-local-dispatch-recovery.md)
- [ADR-0028 — Nova tentativa explícita após `interrupted`](ADR-0028-runtime-retry-after-interrupted.md)
- [ADR-0029 — Identidade durable de efeitos do worker](ADR-0029-worker-effect-identity.md)
- [ADR-0030 — Retry automático local com orçamento e backoff](ADR-0030-runtime-automatic-retry.md)
- [ADR-0031 — Supervisor local de vencimento de backoff](ADR-0031-runtime-backoff-supervisor.md)
- [ADR-0032 — Critérios de auditoria de worker real e prova da fase 2](ADR-0032-real-worker-audit-proof.md)
- [ADR-0033 — Worker real `gubern-agent-bridge` de classe A (implementação)](ADR-0033-real-bridge-worker.md)
- [ADR-0034 — Baseline do probe de sandbox por tasks do UID real (correção B3)](ADR-0034-sandbox-probe-task-baseline.md)
- [ADR-0035 — Gateway de autorização local: desenho e critérios (GUB-013)](ADR-0035-authorization-gateway.md)
- [ADR-0036 — Avaliação local determinística de evidência para integração (GUB-009/GUB-010)](ADR-0036-local-integration-evidence-evaluation.md)
