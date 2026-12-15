# 11 — Backlog inicial do GUBERN

O backlog é uma sequência de épicos e fatias. Não é autorização para implementar sem ADR,
critérios de aceite e revisão de segurança.

| ID | Épico | Escopo principal | Saída verificável |
|---|---|---|---|
| GUB-001 | CLI bootstrap | binário `gubern`, `init`, `doctor`, config loader | CLI instala, inicia e reporta diagnóstico |
| GUB-002 | Workspace discovery and retrieval | [parcial] inventário/recuperação allowlisted e validação read-only de prontidão local por tipo de workspace; gateways e fontes remotas seguem pendentes | contexto e prerequisitos verificáveis sem alterar workspace |
| GUB-024 | Tourism business workspace | operação Mundo das Dunas; modelo de cliente/participante, catálogo/pacote/serviço, orçamento versionado, venda, reserva/item, fornecedores e financeiro; contrato de eventos Dialogix ↔ FIRMVS, idempotência e cutover por domínio | workspace empresarial com autoridade por domínio, reservas compostas rastreáveis e migração auditável |
| GUB-025 | Dual SaaS commercial operations | separar operação comercial Dialogix SaaS e FIRMVS SaaS dos workspaces técnicos dos produtos | funis, clientes, receitas, metas e agentes comerciais segregados por produto |
| GUB-003 | Task envelope | [x] schema formal alinhado ao validador runtime, exemplo e leitura completa por `plan show/list`; criação também aceita `--output json` | plano validado, versionado e consultável localmente |
| GUB-004 | Planner | decomposição, dependências, risco e proposta de runtime | DAG legível e revisável antes do dispatch |
| GUB-005 | Durable execution state | [parcial] idempotência local de transições implementada (ADR-0025); primeira fatia de recuperação local de dispatch implementada (ADR-0027): identidade v2, replay, `interrupted` explícito, fencing e reparo de auditoria; nova tentativa explícita singular após `interrupted` implementada (ADR-0028/`docs/38`, sessão v3 em cadeia, duas confirmações literais, replay sem novo spawn); retomada/reconnect de workers continuam pendentes; contrato de identidade durable de efeitos do worker implementado para perfis v2 com worker contratual (ADR-0029/`docs/39`, protocolo v2 aditivo, sessão v4, reconciliação fail-closed provada com fake local); retry automático local opt-in implementado para perfis v2 somente sobre fake local (ADR-0030/`docs/40`, Frente 11/13); desenho do supervisor local observador-disparador do vencimento de backoff fechado na Frente 13/13 e implementado na Frente 14/14 somente sobre fake local (ADR-0031/`docs/41` §12, sem redesenhar orçamento/portão); workers reais sob v2 continuam pendentes (prova auditada; critérios dessa auditoria desenhados na Frente 16 em `docs/42`/ADR-0032; qualificação da Frente 17 em `docs/43` concluída como **não qualificado** na classe A deste host — probe indisponível e nenhum worker real v2 local instalado, somente o fake contratual; Frente 18 tentou o desbloqueio/requalificação (`docs/43` seção 10) e também concluiu **não qualificado** — VPS substituto examinado só por leitura sem `bwrap` e com acesso UID 0 (probe de código real não executado lá) e nenhum worker real existente nos dois hosts, com o worker `gubern-agent-bridge` definido pelo agente e implementado na Frente 19 como fonte real versionada (ADR-0033/`docs/43` §11: testes diretos e pelo adapter em sessão v4 sobre o próprio programa; execução sandboxed real com skip honesto neste host), ainda **não instalado nem qualificado**; Frente 20 tentou a requalificação em contêiner Docker descartável aprovado (`docs/43` §12) — bridge instalado sob `/usr/local/bin` no contêiner com digest/versão conferidos e comportamento direto demonstrado como UID 1000, mas o vetor do probe falhou no contêiner (`EAGAIN` sob o teto `--nproc` derivado do `/proc` do contêiner e `EPERM` ao montar `/proc` com `--unshare-pid` sobre o `/proc` mascarado do Docker) e o probe pelo código real e o adapter v4 atrás do sandbox não foram executados no contêiner (Node fora do conjunto de pacotes autorizado), concluindo **não qualificado** e com o contêiner destruído; Frente 21 tentou a requalificação corretiva em contêiner Docker persistente nomeado `gubern-qual-front21` (`docs/43` §13) — bridge instalado persistentemente sob `/usr/local/bin` no contêiner (mantido UP, digest/versão conferidos, comportamento direto demonstrado como UID 2000) e bloqueios B1/B2 do arranjo corrigidos (UID dedicado; `/proc` sem mascaramento, vetor fiel exit 0), mas o probe pelo código real (Node) continuou vermelho por B3 residual (o kernel conta as threads do Node no `RLIMIT_NPROC`; o baseline do probe conta processos + margem 8) e o adapter atrás do sandbox falhou fechado no portão do probe, concluindo **não qualificado**; fase 2 bloqueada até a correção do probe pelo código real em frente própria de código e a requalificação no host-alvo persistente nomeado (auditoria e probe verde pelo código real) — nada provado atrás do sandbox, GUB-005 permanece parcial) | replay local consistente e run consistente após restart local sem novo spawn/efeito; reconnect continua fora dela |
| GUB-006 | Git worktree manager | criar/listar/remover worktrees por plano; branches gerenciadas; remoção bloqueada se dirty | cada tarefa de escrita possui checkout isolado e rastreável |
| GUB-007 | Runtime adapter contract | start, events, status, cancel, usage e artifacts | contrato `gubern.runtime.v1` e adapter local NDJSON com testes de lifecycle |
| GUB-008 | First supported vendor runtime | bridge/provider específico após spike de compatibilidade, auth e política de egress (critérios de auditoria do worker real de provider — classe B — desenhados em `docs/42`/ADR-0032; a classe B permanece bloqueada até esta definição ser concluída e aprovada) | tarefa de teste conclui por runtime suportado sem expor credenciais |
| GUB-009 | Quality gate registry | [x] registry local de workspace → perfil estático, execução sandboxed e evidência metadata-only; reviewer/integração seguem separados | gates reproduzíveis com evidência |
| GUB-010 | Independent review | [x] adapter local, processo separado, sandbox read-only e findings estruturados; worker auditado, identidade autenticada e enforcement de integração continuam pendentes | protocolo validado; integração aguarda reviewer/provider configurado e política de aprovação |
| GUB-011 | Skill registry | [x] registry metadata-only local e comparação de checksum com conteúdo instalado; proveniência assinada, revisão semântica e instalação continuam pendentes | metadata estrita e verificação local limitada; nenhuma skill é instalada ou executada |
| GUB-012 | Connector Manager | [x] catálogo local metadata-only com isolamento de workspace/autoridade; OAuth/MCP/API, grants, vault, health e revogação permanecem pendentes | definições propostas validadas sem conexão ou acesso externo |
| GUB-013 | Authorization gateway | separação Tenant/Master/GUBERN Owner e confirmação humana | testes de negação cruzada passam |
| GUB-014 | Model router and budget | [x] perfis lógicos e regras locais validadas sem dispatch; capability resolution, quota, reserva e teto efetivos continuam pendentes | policy local validada; nenhum provider/model ID selecionado |
| GUB-015 | Office Context Bridge | [parcial] contrato e leitura local allowlist de capabilities e métricas agregadas publicadas; gateway multiusuário, briefs e work requests seguem pendentes | leitura somente após grant exato por workspace e por permissão, negação por padrão e trilha metadata-only |
| GUB-016 | Remote worker/control plane | worker enrollment, lease, heartbeat e reconnect | tarefa distribuída retoma com segurança |
| GUB-017 | Observability and audit | [parcial] Event Ledger encadeado, resumo payload-free, proveniência/frescor local de snapshots e visibilidade local de uso reportado em `runtime list`; tracing distribuído e produtores externos permanecem pendentes | atividade local consultável sem payload; uso exibido é dado reportado pelo worker, sem billing oficial; fontes só indicam frescor após produtor autenticado e autorizado |
| GUB-018 | Office CEO | CEO conversacional, briefings, delegação e coordenação de gestores | owner pergunta e delega através de um único ponto |
| GUB-019 | Department agents | gestores e especialistas, filas, skills e orçamento | departamentos operam com fronteiras explícitas |
| GUB-020 | Organization View | mapa visual ligado ao event ledger e frescor das fontes | UI reflete operação real com drill-down |
| GUB-021 | Work Hub | conectores de documentos, planilhas, agenda, e-mail, arquivos e comunicação | agentes executam operações externas autorizadas |
| GUB-022 | Business workflows | rotinas, triggers, schedules, retries e aprovações | workflow recorrente/even-driven auditável |
| GUB-023 | Executive intelligence | metas, KPIs, alertas, briefings e análise por projeto/setor | resumo executivo com fontes e timestamps |

## Definition of Ready

- Objetivo, workspace/departamento e owner definidos.
- Dados, sistemas e caminhos permitidos/proibidos explícitos.
- Dependências e write set sem conflito.
- Critérios de aceite e testes definidos.
- Risco, budget, timeout e runtime profile definidos.
- Conexões, grants e necessidade de aprovação identificados.

## Definition of Done

- Código/documentação revisados e commit criado.
- Gates obrigatórios executados com evidência.
- Auditoria, atribuição de fonte e redaction verificadas.
- Sem regressão de isolamento ou permissões.
- Relatório final contém arquivos, commit, testes, limitações e riscos remanescentes.
