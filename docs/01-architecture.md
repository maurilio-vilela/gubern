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
       Office workspace ──┘
                              │
                 CEO / Department Managers
                              │
          Connector Manager / Work Hub / Briefings
                              │
     Docs · Sheets · Calendar · Email · CRM · Projects · MCP · Browser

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


## 6. Office e camada executiva

O GUBERN Office é a superfície executiva de coordenação da empresa. O proprietário interage
principalmente com o CEO virtual. O CEO consulta fontes autorizadas, compõe briefings, chama
gestores de departamento e líderes de projeto e acompanha work requests até a entrega.

- **CEO Orchestrator:** interpreta objetivos, consolida estado, pede análises a gestores,
  organiza prioridades, delega e escala decisões humanas.
- **Department Agents:** gestores e especialistas com fila, budget, skills, fontes e grants
  limitados ao departamento.
- **Project Leads:** agentes que operam dentro dos workspaces de FIRMVS, Dialogix e outros
  produtos; publicam status por Context Bridge.
- **Office UI:** Executive Desk (conversa/briefings/aprovações), Organization View (mapa
  ilustrado/eventos) e Work Hub (aplicativos conectados).

O CEO pode coordenar a empresa sem ser administrador de todos os sistemas. Cada produto
continua dono de seus dados e da sua autorização; Office Owner não herda papéis Master.

## 7. Connector Manager e Work Hub

O Connector Manager centraliza descoberta, instalação, autorização, teste, saúde, uso e
revogação de ferramentas externas.

### Tipos de adapter

- API oficial/SDK: preferencial quando cobre as operações necessárias.
- MCP client: descoberta de resources/tools e chamadas com scopes, timeout, rate limit e
  auditoria.
- OAuth connector: OAuth 2.1/PKCE quando suportado pelo fornecedor, com grants separados
  por identidade, workspace/departamento e recurso.
- Browser adapter: execução web delimitada quando não existe API adequada; exigir política
  explícita, domínio allowlisted, sessão aprovada e confirmação para efeitos externos.

Todos os adapters implementam contrato normalizado de capabilities, auth, health,
discover, invoke, cancel quando suportado, usage e audit. Não esconder diferenças dos
fornecedores: declarar limitações e nível de confiabilidade de cada integração.

### Modelo de ferramentas

Uma ferramenta é definida por fornecedor, conexão, recurso, ação, schema de entrada/saída,
escopos, efeito colateral, classificação de risco, idempotência, timeout, quota e política de
aprovação. Ferramentas de leitura e escrita são separadas. O agente recebe apenas o conjunto
permitido ao seu departamento e tarefa.

O vault guarda referências a segredos cifrados e nunca disponibiliza token em prompt,
manifesto de descoberta ou log. Revogar grant ou desconectar conta invalida novas chamadas.
Nenhum conector recebe acesso total só porque o proprietário iniciou a conexão.

### Event ingestion

Os conectores podem entregar eventos por webhook, subscription, polling ou workflow
agendado. Normalizar os eventos para o ledger do GUBERN, preservando source system,
source event ID, timestamp de origem, received_at, connection ID e correlation ID.
Deduplicar quando possível e mostrar frescor da informação na UI. Source systems continuam
sendo a fonte da verdade para seus próprios dados.

## 8. Authority gateway para Office

O CEO atua com autoridade GUBERN Owner para coordenar o GUBERN Office, seus agentes,
workflows e conexões explicitamente concedidas. Essa autoridade não equivale a Tenant
Admin nem a Master de Dialogix/FIRMVS.

Toda ação deve ser autorizada em duas dimensões:
1. identidade/autoridade sobre o workspace, departamento e conexão;
2. política para a ferramenta/ação, dados, destino e risco.

Uma ferramenta administrativa de produto só pode ser chamada por uma conexão Master daquele
produto, com audience, grant e confirmação próprios. Context Bridge não fornece escrita em
console Master. A aprovação humana é ligada ao hash da ação final, à conexão e ao alvo.

## 9. Event Ledger e Organization View

O Event Ledger registra transições de tarefas, estados de agentes, chamadas a ferramentas,
sincronizações, aprovações e falhas. O primeiro corte implementado é local, em NDJSON,
com metadados allowlisted, eventos de discovery/context/plan e cadeia SHA-256 verificável.
Ele não guarda conteúdo bruto, conversas, dados de viajantes ou credenciais. A Organization
View será uma projeção do ledger e dos status publicados pelos sistemas conectados, nunca
uma fonte primária de dados.

Cada indicador apresentado informa origem e última atualização. Se um conector perder
sincronização, a UI sinaliza dado desatualizado; não pode manter visualmente um estado
"verde/ao vivo" sem evidência recente. Eventos críticos devem permitir drill-down para a
execução, ferramenta, resposta, artefato e fonte original.


## 10. Local Task Worktree Manager

O Worktree Manager cria um branch dedicado e um Git worktree por plano, sob
`.gubern/worktrees/<workspace>/<task-id>`. O branch é gerado pelo GUBERN
(`gubern/<workspace>/<task-id>`) e parte do commit da branch base configurada no registry.

O primeiro corte oferece `gubern worktree create <task-id>`, `gubern worktree list` e
`gubern worktree remove <task-id>`. A remoção exige que o worktree esteja limpo, valida
seu registro no Git e preserva a branch. Não há remoção forçada ou exclusão automática
de branches.

O gerenciador chama somente subcomandos Git fixos por `execFile`, sem shell, com timeout,
buffer limitado e hooks desabilitados durante criação/remoção. Os caminhos são derivados
do registry, plano e diretório de estado local; não há parâmetro para caminho arbitrário.
Se o diretório de estado estiver dentro do repositório do workspace, o caminho de worktrees
precisa estar ignorado pelo Git (por exemplo, via `.gubern/` no `.gitignore`).

Criar um worktree **não executa agente nem comandos do projeto**. Sandbox, runtime adapter,
execução de tarefas e scheduler permanecem etapas posteriores de P2.
