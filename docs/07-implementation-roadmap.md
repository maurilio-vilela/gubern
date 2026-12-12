# 07 — Roadmap de implementação

O roadmap é orientado por critérios de aceite, não por datas. A ordem evita construir UI,
Office e integrações administrativas antes de validar o núcleo de execução.

## Fase 0 — Fundação e baseline
- Consolidar charter, arquitetura, authority model e ADRs.
- Criar repositório remoto, branches protegidas e CI documental.
- Confirmar ambientes locais e inventariar versões de runtimes e skills sem sobrescrever
  configurações existentes.
- Fazer spikes curtos para CLI, workflow durável, sandbox e primeiro runtime adapter.

**Saída:** decisões técnicas validadas, riscos conhecidos e baseline reprodutível.

## Fase 1 — GUBERN Core local
- CLI `gubern` e carregamento de configuração.
- Workspace registry e identidade humana inicial.
- Task envelope, Planner e DAG de dependências.
- Persistência de runs e eventos.
- Primeiro ciclo read-only: planejar, inspecionar e gerar relatório.

**Saída:** tarefa de engenharia planejada e consultável após reiniciar o CLI.

## Fase 2 — Execução isolada
- Git branch/worktree manager.
- Runner local com sandbox, limites e allowlists.
- Primeiro adapter de runtime após spike e contrato comum.
- Streaming de eventos, timeout, cancelamento e coleta de uso/artefatos.

**Saída:** executar tarefa localizada em worktree isolada e recuperar seu relatório.

## Fase 3 — Integração e Quality Gates
- Gates determinísticos por workspace.
- Reviewer independente e findings estruturados.
- Integração de branches e PRs sob política.
- Auditoria append-only e evidências.

**Saída:** entrega só passa quando os gates obrigatórios forem aprovados.

## Fase 4 — Registry, MCP e Model Router
- Registry de skills, MCP servers e ferramentas.
- Vault cifrado para credenciais e OAuth grants.
- Scopes, allowlists, rate limits, SSRF defense e redaction.
- Model Router por perfil lógico e orçamento interno.

**Saída:** cada tarefa só usa ferramentas e runtimes permitidos.

## Fase 5 — Control Plane remoto
- API e workflow durável.
- Registro de workers, leases, heartbeat e reconnect.
- Console operacional para runs, diffs, gates e aprovações.
- Backups, restore, health, tracing, alertas e runbooks.

**Saída:** control plane suporta restart e workers autenticados remotos.

## Fase 6 — Escritório e Context Bridge
- Departamentos, filas, gestores e especialistas.
- Resumos publicados de FIRMVS/Dialogix e criação controlada de work requests.
- Conectar MCP operacional e, em fase própria, MCP Master de cada SaaS.
- Manter GUBERN Owner separado dos papéis Master dos produtos.

**Saída:** o Escritório coordena atividades sem acessar dados ou privilégios fora dos grants.

## Fase 7 — Escala e hardening
- Workers distribuídos isolados por classe de risco.
- SLOs, tracing, auditoria, custos, backups e disaster recovery.
- Testes de abuso de autorização e isolamento cruzado.
- Plano formal de operação e resposta a incidentes.

**Saída:** operação remota estável, monitorada e recuperável.

## Regra de passagem

Não ativar autonomia de efeitos externos antes de aprovação vinculada à ação, idempotência,
auditoria e rollback estarem comprovados. Não tratar a fase MCP Master como extensão
implícita do cliente MCP operacional.
