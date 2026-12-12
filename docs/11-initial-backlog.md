# 11 — Backlog inicial do GUBERN

O backlog abaixo é uma sequência de épicos e fatias. Não é uma autorização para implementar
sem ADR, critérios de aceite e revisão de segurança.

| ID | Épico | Escopo principal | Saída verificável |
|---|---|---|---|
| GUB-001 | CLI bootstrap | binário/command `gubern`, `init`, `doctor`, config loader | CLI instala, inicia e reporta diagnóstico |
| GUB-002 | Workspace registry | cadastro, validação, isolamento e política por workspace | só workspaces autorizados são listados/abertos |
| GUB-003 | Task envelope | schemas, constraints, acceptance criteria, dependencies | plano validado e versionado |
| GUB-004 | Planner | decomposição, dependências, risco e proposta de runtime | DAG legível e revisável antes do dispatch |
| GUB-005 | Durable execution state | estados, transições, cancelamento, retomada e idempotência | run continua consistente após restart |
| GUB-006 | Git worktree manager | branches, worktrees e limpeza segura | cada tarefa de escrita isolada |
| GUB-007 | Runtime adapter contract | start, events, status, cancel, usage e artifacts | adaptador fake cobre contrato e lifecycle |
| GUB-008 | First supported runtime | adapter real após spike de compatibilidade | tarefa de teste conclui por runtime suportado |
| GUB-009 | Quality gate registry | comandos declarativos, condições, resultados e políticas | gates reproduzíveis com evidência |
| GUB-010 | Independent review | reviewer separado do executor e findings estruturados | entrega bloqueada por finding crítica |
| GUB-011 | Skill registry | pin, checksum, licença, compatibilidade e aprovação | skills não são instaladas sem aprovação |
| GUB-012 | MCP connection manager | discovery, grants, scopes, vault e tool policy | chamadas MCP limitadas e auditáveis |
| GUB-013 | Authorization gateway | separação tenant/Master/Owner e confirmação humana | testes de negação cruzada passam |
| GUB-014 | Model router and budget | profiles, capability, quotas observáveis e teto interno | dispatch respeita política e orçamento |
| GUB-015 | Office Context Bridge | resumos e work requests entre workspaces | Office só vê dados publicados/permitidos |
| GUB-016 | Remote worker/control plane | worker enrollment, lease, heartbeats e reconnect | tarefa distribuída retoma com segurança |
| GUB-017 | Observability and audit | correlation IDs, tracing, event ledger, redaction | execução reconstruível sem expor segredos |

## Definition of Ready

- Objetivo, workspace e owner definidos.
- Paths/repositórios permitidos e proibidos explícitos.
- Dependências e write set sem conflito.
- Critérios de aceite e testes definidos.
- Risco, budget, timeout e runtime profile definidos.
- Autorizações externas e necessidade de aprovação identificadas.

## Definition of Done

- Código/documentação revisados e commit criado.
- Gates obrigatórios executados com evidência.
- Auditoria e redaction verificadas.
- Sem regressão de isolamento ou permissões.
- Relatório final contém arquivos, commit, testes, limitações e riscos remanescentes.
