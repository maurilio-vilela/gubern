# 07 — Roadmap de implementação

O roadmap é orientado por critérios de aceite, não por datas. O GUBERN Core, o Office e
seus conectores evoluem em camadas; nenhuma tela deve simular capacidades que ainda não
estão suportadas pelo backend.

## Fase 0 — Fundação e baseline
- Consolidar charter, arquitetura, authority model e ADRs.
- Criar repositório remoto, branches protegidas e CI.
- Confirmar ambientes e inventariar runtimes/skills sem sobrescrever configurações.
- Validar spikes de CLI, workflow durável, sandbox e runtime adapter.

**Saída:** decisões técnicas validadas, riscos conhecidos e baseline reprodutível.

## Fase 1 — GUBERN Core local
- CLI, configuração, workspace registry e identidade local.
- Workspace discovery somente leitura e manifestos de contexto permitidos.
- Recuperação explícita de arquivos allowlisted, limitada por tamanho, hash, origem e redaction.
- Registro da Mundo das Dunas como workspace empresarial ligado aos workspaces Dialogix/FIRMVS.
- Event Ledger local metadata-only com cadeia SHA-256, lista e verificação de integridade.
- Task envelope, Planner, planos persistidos e DAG inicial.
- Primeiro ciclo read-only: planejar, inspecionar e gerar relatório.

**Saída:** workspaces técnicos e de negócio inspecionados; contexto selecionado recuperado com proveniência e limites; eventos locais verificáveis; tarefa planejada/consultável após reiniciar.

## Fase 2 — Execução isolada
- [x] Git branch/worktree manager local: criar/listar/remover worktrees gerenciados por plano.
- [x] Lifecycle persistente da tarefa, DAG validado e fila local com elegibilidade por dependências (sem dispatch).
- [x] Runner Linux para perfis estáticos via Bubblewrap + prlimit; worktree gravável, rede isolada, filesystem mínimo e limites de processo/tempo/saída.
- [x] Contrato de Runtime Adapter e adapter local de processo `gubern.runtime.v1` (start/stream/status/cancel), com frames NDJSON validados e persistência metadata-only.
- [ ] Worker/vendor específico para Claude, OpenCode, Antigravity ou outro provider, após spike de compatibilidade, autenticação e política de egress.
- [x] Recuperação local de dispatch após restart (primeira fatia da ADR-0027): Runtime Session v2, replay sem novo probe/spawn, `interrupted` explícito com confirmação do operador, fencing e reparo de auditoria. Reconnect e retry ficam fora dessa menor fatia.
- [x] Eventos normalizados, timeout, cancelamento e captura de uso quando reportado pelo worker.
- [x] Relatório metadata-only de caminhos alterados, tamanhos e hashes no worktree gerenciado.
- [x] Adapter local de reviewer separado, worktree somente leitura, findings estruturados e resultado sem autoridade de lifecycle.
- [ ] Worker reviewer auditado com identidade/provider separada e transição formal da tarefa seguem pendentes.

**Saída:** tarefa de engenharia roda em worktree isolada, sob sandbox e limites de execução, sem tocar no checkout principal. O gerenciador de worktrees, lifecycle/fila, runner estático e contrato/adapter local NDJSON estão implementados. Um worker compatível deve ser instalado separadamente; integração com providers, retry/reconnect e dispatch distribuído permanecem pendentes.

## Fase 3 — Integração e Quality Gates
- [x] Gate registry local com perfis estáticos, execução sandboxed e evidência metadata-only.
- [x] Protocolo/adapter local de reviewer e findings estruturados, sem permissão de escrita ou aprovação.
- [ ] Configurar worker reviewer com identidade independente; bloquear integração por findings impeditivas.
- Integração de branches e PRs sob política.
- Evidências, relatórios e auditoria append-only.

**Saída:** entrega só integra quando os gates obrigatórios passam e findings impeditivas são resolvidas.

## Fase 4 — Connectors e Model Router
- [x] Catálogo local metadata-only de conectores propostos, sem autenticação ou grants.
- [x] Validação dos profiles lógicos de roteamento e regras de segurança sem dispatch ou IDs de modelo inventados.
- Connector Manager com OAuth, MCP e API oficial.
- Vault cifrado, grants por departamento/workspace e revogação.
- Scopes, allowlists, rate limits, SSRF defense e redaction.
- Aliases de modelos, capabilities e budget manager.

**Saída:** ferramentas e runtimes são consumidos apenas por grants autorizados e auditáveis.

## Fase 5 — Control Plane remoto
- API autenticada, workflows duráveis e registro de workers.
- Leases, heartbeats, reconnect e console operacional.
- Backups, restore, health, tracing, alertas e runbooks.

**Saída:** control plane suporta restart e workers remotos autenticados.

## Fase 6 — Office Foundation
- [x] Contrato local validado para publicação de capabilities e métricas agregadas; consumo autenticado entre workspaces permanece pendente.
- [x] Leitura local de capabilities por grant exato e fail-closed; gateway autenticado e consumo remoto de dados agregados seguem pendentes.
- [x] Leitura local de métricas agregadas por grant exato (`project.metrics.read`) e fail-closed, com trilha metadata-only; distinta do consumo remoto autenticado por gateway, que segue pendente.
- CEO virtual como interface executiva conversacional.
- Gestores de departamento e líderes de projeto como agentes delegados.
- Três frentes de negócio separadas: Mundo das Dunas, Dialogix SaaS e FIRMVS SaaS.
- Coordenação dos agentes comerciais separada dos agentes líderes de engenharia dos produtos.
- Briefings com dados autorizados, fonte, timestamp e lacunas.
- Work requests para workspaces e acompanhamento até a conclusão.
- GUBERN Owner separado de Master identities dos produtos.

**Saída:** proprietário pergunta sobre as três frentes e os projetos, recebe panorama rastreável e delega
trabalho; nenhuma escrita externa acontece sem grant e política.

## Fase 7 — Organization View e Work Hub
- Mapa ilustrado de departamentos, agentes, tarefas, projetos e conectores.
- Event stream, estado real e indicação de frescor/última sincronização.
- Connector UI para instalar, testar, escopar, auditar e revogar conexões.
- Work Hub com documentos, planilhas, arquivos, agenda, e-mail, tarefas e comunicação.
- Aprovações e abertura do artefato/sistema de origem.

**Saída:** Office visualiza a operação e agentes executam trabalho nas ferramentas conectadas
com permissões específicas.

## Fase 8 — Business workflows e inteligência executiva
- Rotinas agendadas e event-driven com idempotência, retries e alertas.
- Workflows compostos entre departamentos e sistemas autorizados.
- KPIs, metas, previsões, análise de anomalias e briefings recorrentes.
- Avaliação de capacidade, custos e qualidade dos agentes.

**Saída:** operação coordenada proativamente com evidências, supervisão e limites.

## Fase 9 — Escala e hardening
- Workers distribuídos isolados por risco.
- SLOs, tracing, auditoria, custos, backup e disaster recovery.
- Testes de abuso de autorização e isolamento cruzado.
- Runbooks e resposta a incidentes.

**Saída:** operação remota estável, monitorada e recuperável.

## Regra de passagem

Não ativar autonomia de efeitos externos antes de aprovação vinculada à ação, idempotência,
auditoria e rollback estarem comprovados. O Office nunca herda implicitamente a autoridade
Master dos produtos conectados.
