# 10 — Plano de implementação inicial

## Premissas do primeiro ciclo

- Não iniciar como coleção de microserviços. Começar com monólito modular e workers bem
  delimitados; separar serviços quando escala, isolamento ou disponibilidade justificar.
- CLI `gubern` é a porta de entrada prioritária. Web console acompanha o mesmo contrato API.
- O estado de execução deve ser durável; não pode depender da memória do processo CLI.
- Provider, runtime e modelo são entidades diferentes e precisam ser configuradas separadamente.
- Um único agente por worktree com escrita; paralelismo acontece por worktrees separadas.
- FIRMVS e Dialogix são sistemas externos e donos de seus dados, autorização e regras de negócio.

## Baseline de stack (proposta, a validar por spikes)

| Domínio | Proposta inicial | Validação necessária |
|---|---|---|
| CLI | Node.js + TypeScript | empacotamento multiplataforma, UX, update e completion |
| API | Fastify + TypeScript + Zod | autenticação, versionamento, streaming e contratos |
| Web | SvelteKit + Svelte | necessidade real do painel no MVP e acessibilidade |
| Workflow durável | Temporal TypeScript | retry, cancelamento, heartbeat, replay, operação local |
| Persistência | PostgreSQL | schema de tarefas, auditoria, grants e workspaces |
| Cache/locks | Redis opcional | só dados efêmeros e coordenação auxiliar |
| Artefatos | filesystem local no MVP; S3/MinIO depois | checksum, retenção, tamanho e acesso |
| Telemetria | OpenTelemetry + logs estruturados | correlação end-to-end e redaction |
| Contratos | JSON Schema + Zod | interoperabilidade CLI/API/workers |

Nenhuma tecnologia acima é irreversível. Cada dependência crítica exige spike, ADR e teste
operacional antes de virar compromisso de produção.

## Fases e entregáveis

### P0 — Fundação documental e riscos (agora)
- [x] Escolher o nome de trabalho GUBERN e CLI `gubern`.
- [x] Registrar visão, limites do produto, workspaces e modelo de autoridade.
- [x] Registrar política de autonomia, runtime adapters, integração MCP e roadmap.
- [ ] Finalizar decisão de visibilidade/licença do repositório.
- [ ] Verificar marca, domínios, namespace e pacotes.

**Saída:** arquitetura e limites suficientemente claros para implementar o primeiro slice.

### P1 — CLI e núcleo local
- [x] Criar `gubern init`, `gubern doctor`, `gubern workspace list` e `gubern plan`.
- [x] Carregar config YAML validada e registry de workspaces.
- [x] Criar Task Envelope com ID, escopo, dependências, critérios, risco e orçamento.
- [x] Persistir planos locais atomicamente em `.gubern/plans/` com permissões restritas.
- [x] Manter o plano em estado `draft`; nenhum dispatch de escrita neste primeiro slice.
- [ ] Validar instalação multiplataforma e experiência de distribuição/atualização.

**Aceite técnico do primeiro slice:** a CLI inicializa sem sobrescrever arquivos existentes,
valida configuração, identifica disponibilidade de workspaces, gera planos rastreáveis e
permite consultá-los após reinício. Dispatch, shell e escrita em workspaces seguem bloqueados.

### P2 — Execução isolada e runtime adapter
- Task DAG e scheduler por dependências/waves.
- Git branch/worktree manager e sandbox de execução.
- Primeiro runtime adapter escolhido por spike; contrato comum de start/stream/status/cancel.
- Eventos normalizados, timeouts, cancellation e usage capture.
- Relatório de execução com diff e artefatos.

**Aceite:** uma tarefa de engenharia pode rodar em worktree isolada, ser cancelada e produzir
resultado auditável sem tocar no checkout principal.

### P3 — Quality Gates e integração Git
- Gate registry: lint, tests, typecheck, build, security e checks específicos do workspace.
- Revisor independente e registro de findings.
- Aprovação de merge/PR conforme policy; nenhum auto-merge em branch protegida sem regra.
- Coleta de diff, testes e artefatos por tarefa.

**Aceite:** uma entrega só é elegível para integração quando todos os gates obrigatórios
passarem e as findings impeditivas estiverem resolvidas.

### P4 — Registry de skills, tools e Model Router
- Catálogo de skills com pin de versão/commit e checksum.
- Catálogo de MCP servers/tools com owner, scopes, classificação e risco.
- Aliases lógicos de modelo e perfis de runtime.
- Budget reservations, circuit breaker e telemetry separada de cobrança oficial.

**Aceite:** cada tarefa seleciona somente runtimes/modelos/tools permitidos e respeita limites.

### P5 — Control Plane remoto e workers
- API autenticada, registro de workers e leases de execução.
- Workflow engine durável e console de execução.
- Runner local conecta-se por canal de saída autenticado.
- Runner VPS só com credenciais e modalidades permitidas pelo provider.
- Backup/restore, health, SLO, tracing e runbook.

**Aceite:** o control plane reinicia sem perder workflow e distribui tarefa somente a workers
com workspace/capacidade/autorização compatíveis.

### P6 — Escritório e Context Bridge
- Workflows e departamentos do Escritório.
- Context Bridge de leitura restrita para FIRMVS e Dialogix.
- Criação de work requests para a fila do workspace correto.
- Identidades Master para cada SaaS como grants independentes e opt-in.
- GUBERN Owner separado das identidades Master dos produtos.

**Aceite:** o Escritório consulta status e abre demandas sem ter acesso amplo ao código,
dados privados ou autoridade administrativa dos produtos.

## Critérios de passagem

Não avançar por calendário. Cada fase exige testes, documentação, telemetria, rollback e
aprovação dos riscos residuais. P1 não deve depender de OAuth Master; P2/P3 não dependem de
Office; integração com produção fica depois de controles e aprovações comprovados.
