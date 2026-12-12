# 01 — Arquitetura lógica

> **Estado:** arquitetura de referência inicial. As tecnologias da tabela §5 são propostas para validação por spike e ADR; não são decisões irreversíveis.

## 1. Visão geral

```text
                           GUBERN CONTROL PLANE
┌──────────────────────────────────────────────────────────────────────┐
│ Web UI (SvelteKit) │ API (Fastify) │ Auth/RBAC │ Audit │ Budget       │
│ Workspace Registry │ Agent/Skill Registry │ Model Router             │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ Commands / Events
                    ┌───────────▼───────────┐
                    │ Temporal Workflows   │
                    │ Durable task state   │
                    └───────────┬───────────┘
                                │ Activities / Task Queues
          ┌─────────────────────┼──────────────────────┐
          ▼                     ▼                      ▼
  Claude Adapter        Antigravity Adapter       OpenCode Adapter
  CLI / Agent SDK       CLI / ACP                 ACP / HTTP API
          └─────────────────────┼──────────────────────┘
                                ▼
                    Isolated Runner / Worktree
                                │
                    Git / Test / Build / Artifact

       FIRMVS workspace ─┐
       Dialogix workspace ├── Workspace & Context Bridge (scoped)
       Escritório workspace┘

  Authority boundaries: Tenant/Company | Product Master | GUBERN Owner
```

## 2. Componentes

### Control plane
- **Web:** SvelteKit 2 + Svelte 5 + TypeScript + Tailwind CSS.
- **API:** Node 22 + TypeScript + Fastify + Zod + Pino.
- **Identity & policy:** inicialmente um administrador humano; projetar desde já usuários, papéis, service identities e escopos por workspace.
- **Registry:** projetos, agentes, skills, providers, runtime adapters, tools/MCPs e políticas.
- **Model Router:** resolve alias lógico → runtime/provider/model/effort de acordo com capacidade, quota, custo permitido e política.
- **Budget Manager:** autoriza ou rejeita novas execuções com base em limites internos.
- **Audit:** trilha imutável append-only para decisões, permissões, execuções, aprovações e ações externas.

### Workflow engine
Temporal TypeScript coordena workflows duráveis. O histórico do workflow permite retomar a orquestração depois de reinício de worker, sem depender da memória de um processo de agente. Activities chamam runtimes, Git, CI, MCPs e notificações. Uma activity que dispara uma operação não idempotente deve usar uma chave de idempotência e registrar o resultado antes de ser repetida.

**Não** colocar chamadas LLM diretamente no código determinístico de Workflow. LLMs, CLIs e APIs externas devem ser Activities com timeout, heartbeat quando aplicável, retry policy e limites explícitos.

### Agent Gateway / Runtime Adapters
Interface interna comum:
- `startRun(task, runtimeProfile, workspace, sandbox)`
- `streamEvents(runId)`
- `getRun(runId)`
- `cancelRun(runId)`
- `collectUsage(runId)`
- `collectArtifacts(runId)`

Cada adapter converte o protocolo nativo do runtime para eventos GUBERN. Não deve traduzir autenticação privada de um fornecedor para um proxy comum.

### Persistência
- PostgreSQL: workspaces, tarefas, DAGs, agentes, perfis, aprovações, custos observados, configurações e auditoria.
- Temporal persistence: banco próprio ou cluster Temporal gerenciado; manter separado logicamente do schema operacional do GUBERN.
- Redis: cache, rate limit, locks temporários e presença de workers. Não usar Redis como fonte da verdade de workflows.
- MinIO/S3: relatórios, screenshots, logs compactados e artefatos gerados.

### Mensageria
Temporal já oferece coordenação durável de tarefas. Não introduzir RabbitMQ no MVP apenas para duplicar a fila do orquestrador. RabbitMQ pode ser adicionado para integrações event-driven com sistemas existentes quando houver um caso real, com outbox/inbox e idempotência.

## 3. Workspaces e isolamento

Cada workspace possui:
- identidade e diretório raiz próprios;
- instruções e base de conhecimento próprias;
- agentes e skills autorizados;
- catálogo de MCP/tools permitido;
- orçamento e concorrência;
- política de autonomia;
- repositórios, branches e worktrees permitidos.

O agente recebe apenas o workspace e escopos que foram atribuídos à tarefa. O contexto entre workspaces passa por APIs/MCPs explícitos, não por compartilhamento geral de diretórios ou memória.

## 4. Modelo de tarefas

A solicitação do usuário vira uma tarefa com:
- objetivo e resultado esperado;
- workspace;
- classificação de risco;
- restrições e critérios de aceite;
- contexto permitido e referências;
- DAG de subtarefas e dependências;
- runtime/modelo sugerido e alternativa;
- orçamento máximo e deadline;
- política de aprovação;
- artefatos e relatório final.

## 5. Seleção de tecnologias (proposta)

| Camada | Escolha inicial | Motivo |
|---|---|---|
| UI | SvelteKit 2 / Svelte 5 | Consistência com o stack do FIRMVS e domínio do usuário |
| API | Fastify + TypeScript | Integração natural com CLIs/SDKs, leve e tipável |
| Workflow | Temporal TypeScript | Estado durável, timers, retries e retomada |
| DB | PostgreSQL | Estado transacional, consultas e auditoria |
| Cache | Redis opcional | Dados efêmeros, não estado crítico |
| Artefatos | MinIO/S3 | Arquivos fora do banco relacional |
| Contratos | Zod + JSON Schema | Validação em boundaries e contratos interoperáveis |
| Telemetria | OpenTelemetry | Traces entre workflow, adapter, provider e ferramentas |

Não iniciar com microserviços. O control plane pode começar como um **monólito modular** e separar workers/serviços quando o volume, isolamento ou escala justificar.
