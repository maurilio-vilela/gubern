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
- [x] Implementar `gubern workspace inspect <id>` com descoberta somente leitura e manifesto de metadados.
- [x] Implementar `gubern workspace context <id> --file <path>` para recuperação local, allowlisted, limitada e com proveniência.
- [x] Registrar Mundo das Dunas como workspace empresarial, ligado a Dialogix (operação atual) e FIRMVS (destino de migração).
- [x] Registrar eventos locais metadata-only para discovery, recuperação de contexto e criação de planos.
- [x] Verificar integridade da cadeia SHA-256 com `gubern ledger verify`.
- [ ] Validar instalação multiplataforma e experiência de distribuição/atualização.

**Aceite técnico do primeiro slice:** a CLI inicializa sem sobrescrever arquivos existentes,
valida configuração, identifica disponibilidade de workspaces, gera planos rastreáveis e
permite consultá-los após reinício. Dispatch, shell e escrita em workspaces seguem bloqueados.

### P2 — Execução isolada e runtime adapter
- [x] Implementar Git Worktree Manager com branch gerenciada por plano e diretório isolado.
- [x] Implementar listagem e remoção segura de worktrees limpos, preservando branches.
- [x] Lifecycle persistente (`draft` → `ready` → `queued`, cancelamento), validação de DAG e fila local elegível/bloqueada por dependências.
- [x] Runner Linux de comandos estáticos por perfil, com Bubblewrap, `prlimit`, timeout, limite de saída, cancelamento de grupo e registro metadata-only.
- [x] Contrato de Runtime Adapter e adapter de processo `gubern.runtime.v1` com start/stream/status/cancel, NDJSON estrito e registro de sessão metadata-only.
- [ ] Worker/vendor específico após spike de compatibilidade e autenticação; não há adapter Claude/OpenCode/Antigravity neste slice.
- [x] Eventos normalizados, timeouts, cancelamento e captura de usage reportado pelo worker.
- [x] Relatório metadata-only de caminhos alterados, tamanhos e hashes de artefatos do worktree.

O scheduler local apenas inspeciona a fila. O runner executa perfis estáticos; o adapter inicia um worker local instalado que implementa `gubern.runtime.v1`. Nenhum prompt, texto de saída ou argumento do worker é persistido no ledger/sessão. A tarefa permanece `queued`: resultado do worker não substitui gates nem revisão independente. Provider-specific runtime, egress controlado e dispatch multi-processo continuam pendentes.

**Aceite:** uma tarefa de engenharia pode rodar em worktree isolada, ser cancelada e produzir
resultado auditável sem tocar no checkout principal.

### P3 — Quality Gates e integração Git
- [x] Gate registry local: lint, tests, typecheck, build, security e checks específicos do workspace por perfil fixo.
- [x] Adapter local de reviewer e registro privado de findings estruturados, em processo separado e sandbox somente leitura.
- [ ] Worker reviewer auditado com identidade/provider independente e enforcement de findings na integração.
- Aprovação de merge/PR conforme policy; nenhum auto-merge em branch protegida sem regra.
- [x] Inventário metadata-only de caminhos alterados, status Git, tamanhos e hashes por tarefa.
- [x] Protocolo local para revisão de conteúdo e findings estruturados por reviewer independente.

**Aceite:** uma entrega só é elegível para integração quando todos os gates obrigatórios
passarem e as findings impeditivas estiverem resolvidas.

### P4 — Registry de skills, tools e Model Router
- [x] Registry local metadata-only de skills com pin, checksum declarado, licença, runtimes, dependências, conflitos e aprovação registrada.
- [x] Verificação local do checksum declarado sobre a árvore instalada, com limites e rejeição de caminhos sensíveis/symlinks.
- [ ] Proveniência assinada, revisão semântica de scripts e instalação controlada de skills.
- [x] Catálogo local metadata-only por workspace para conectores propostos, classificação e risco; não concede acesso.
- [ ] Integrações autenticadas, grants, vault e validação de scopes com contratos oficiais.
- [x] Catálogo e validação local de perfis lógicos de roteamento sem IDs de modelo concretos.
- [ ] Adapter/provider capability resolution e dispatch testado com contratos oficiais.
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

### P6 — Office Foundation
- CEO virtual como interface executiva conversacional.
- Gestores de departamento e líderes de projeto como agentes delegados.
- Briefings sobre operação e projetos com fonte, timestamp e lacunas explícitos.
- Work requests para os workspaces corretos e acompanhamento até a entrega.
- Separação entre GUBERN Owner e Master identities dos produtos.

**Aceite:** o proprietário conversa com o CEO, consulta o estado dos setores/projetos e delega
trabalho sem que Office herde autoridade administrativa dos produtos.

### P7 — Organization View e Work Hub
- Mapa ilustrado ligado ao Event Ledger, com estado real e frescor de cada fonte.
- Connector Manager para OAuth, MCP e APIs oficiais, com vault, scopes, health e revogação.
- Work Hub com documentos, planilhas, agenda, e-mail, arquivos, tarefas e comunicação.
- Browser adapter delimitado para fluxos sem API, sujeito a política e aprovação.
- Workflows agendados e event-driven com idempotência, retries e auditoria.

**Aceite:** o Office visualiza a operação e agentes executam ferramentas externas autorizadas,
com grants por departamento/workspace e confirmações humanas para efeitos externos.

## Critérios de passagem

Não avançar por calendário. Cada fase exige testes, documentação, telemetria, rollback e
aprovação dos riscos residuais. P1 não deve depender de OAuth Master; P2/P3 não dependem de
Office; integração com produção fica depois de controles e aprovações comprovados.
