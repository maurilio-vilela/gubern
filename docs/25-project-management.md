# 25 — Gestão local do projeto

## Fontes de verdade

- `docs/00-product-charter.md` define missão e fronteiras do produto.
- `docs/01-architecture.md` e os ADRs aceitos definem contratos e decisões técnicas.
- `docs/07-implementation-roadmap.md` define fases e critérios de passagem.
- `docs/11-initial-backlog.md` define épicos, outputs verificáveis e Definition of Ready/Done.
- `AGENTS.md` e `CONTRIBUTING.md` definem as regras de execução e validação no repositório.

Não mantenha um segundo backlog concorrente. Atualize esses documentos junto com cada
incremento que altera status, dependências ou critérios de aceite.

## Status atual

**Fase:** P4 — gates, revisão, verificação local de skills, catálogo proposto de conectores, profiles lógicos de roteamento, resumo agregado do ledger e primeira fatia de recuperação local de dispatch.

Os registros locais essenciais sincronizam o diretório após rename/append para persistir a
entrada em filesystems que suportam `fsync` de diretório; consulte ADR-0022.

`gubern runtime list`, `runner runs`, `gate checks` e `review history` oferecem inspeção
local pós-interrupção, sem recuperação automática ou alteração de estado (ADR-0023).
`doctor` agrega estados não finais e locks encontrados; `recovery plan` mostra passos de
conferência manual. A reconciliação de uma Runtime Session v2 para `interrupted` é uma ação
explícita e separada (`runtime recover --confirm-process-stopped yes`), sem retry/reconnect.
Retenção é indefinida e não há expurgo automático (ADR-0024).

| Fatia | Estado | Evidência |
|---|---|---|
| GUB-002 workspace readiness | Implementado localmente | `gubern workspace validate <id>` verifica raiz/state e, para software, Git/branch/ignore sem escrita; Git é `not-required` para business operations |
| GUB-006 Git worktree manager | Parcial local | `gubern worktree create/list/remove` por plano com branches gerenciadas; `worktree list --workspace` filtra os metadados validados por workspace exato do registry (somente leitura, sem escrita/transição/dispatch); remoção bloqueada se dirty |
| GUB-009 quality gate registry | Implementado localmente | `gubern gate list/check`, perfis estáticos, lock compartilhado e registros metadata-only; `gate list --workspace` filtra os gates validados por workspace exato do registry (somente leitura, sem escrita/transição/dispatch nem criação de estado); `integration evaluate <task-id>` bloqueia deterministicamente sobre o gate check mais novo (obrigatório falho/inconsistente/ausente/em execução) sem executar gates nem autorizar integração |
| Relatório do worktree | Implementado localmente | `gubern report/show`, caminhos, status Git, tamanhos e SHA-256 sem copiar conteúdo; `report show` lê sem criar estado (somente `--config`, UUID antes de ler; estado/relatório ausente falha fechado sem artefato) |
| GUB-010 revisão independente | Adapter local implementado (enforcement local somente-bloqueante via `integration evaluate`, somente leitura) | `gubern review list/run/show`, processo separado, worktree read-only e findings validados; `review show` lê sem criar estado (somente `--config`, UUID antes de ler; sem estado ou revisão ausente falha fechado sem artefato); `review list --workspace` filtra os reviewers validados por workspace exato do registry (somente leitura, sem escrita/transição/dispatch nem criação de estado) |
| GUB-011 registry de skills | Metadata e verificação local implementados | `gubern skill list/validate/verify`, pin, hash comparado ao diretório canônico e escopo por workspace; `skill list --workspace` filtra as skills validadas por workspace exato do registry (somente leitura, sem escrita/transição/dispatch nem criação de estado); `skill validate` lê sem criar estado (somente `--config`, aridade validada antes de ler; projeto vazio valida 0 entradas sem criar `.gubern`; estado sem `skills.yaml` falha fechado; `verify` mantém preparação de estado e evento no ledger) |
| GUB-012 Connector Manager | Catálogo local proposto implementado | `gubern connector list/validate`, metadados por workspace sem autenticação ou grants |
| GUB-014 Model Router | Catálogo lógico local implementado | `gubern route list/validate`, regras e capabilities sem candidates selecionados ou dispatch; `gubern route resolve <perfil> [--task <id>] [--output json]` resolve deterministicamente o perfil contra o catálogo local (selecionado = primeiro candidate, fallbacks = seguintes, refs opacas somente no JSON, orçamento ausente sem `--task` e teto declarado sem reserva com `--task`, tudo `unverified` quanto a capability/habilitação/quota/custo, L3/L4 bloqueado por quota desconhecida, somente leitura) |
| GUB-015 Office Context Bridge | Parcial local | `gubern bridge capabilities/metrics <producer> --workspace <consumer>` lê somente o artefato permitido por grant exato e separado; grants iniciam vazios, sem gateway autenticado, briefs ou work requests |
| GUB-017 Observability and audit | Parcial local | `gubern ledger summary`, `ledger list --workspace/--event-type` (filtro exato somente leitura, `--limit` após o filtro) e `ledger freshness --stale-after <s>`; `runtime list` exibe o uso reportado pelo worker (tokens, custo estimado, moeda, runtime) quando presente e `runtime list --workspace` filtra as sessões validadas por workspace exato do registry, combinado a `--task`/`--status`/`--limit` (somente leitura, sem escrita nem criação de estado), assim como `runner runs --workspace` filtra as execuções runner validadas pelo mesmo critério, `gate checks --workspace` filtra os gate checks validados pelo mesmo critério e `review history --workspace` filtra as revisões validadas pelo mesmo critério; `runner profiles` lê os perfis sem criar estado (sem `--workspace`, pois perfis não têm `workspace_id`; registry ausente com estado existente continua falhando fechado); `runner doctor` sonda o sandbox sem criar estado (aceita somente `--config`); `ledger verify` verifica a cadeia sem criar estado (aceita somente `--config`; sem estado, ledger vazio válido); `ledger summary` resume sem criar estado (aceita somente `--config`/`--workspace`, workspace sintaticamente válido e no registry; sem estado, resumo de ledger vazio válido); `ledger freshness` indica o frescor sem criar estado (aceita somente `--config`/`--stale-after`/`--workspace`, limiar validado e workspace no registry; sem estado, `sources` vazio válido); `ledger list` lista sem criar estado (aceita somente `--config`/`--limit`/`--workspace`/`--event-type`, cada um no máximo uma vez, limite inteiro entre 1 e 200, workspace sintaticamente válido e no registry e tipo no formato `domínio.acao`, validados antes de ler e `--limit` aplicado após o filtro; sem estado, saída de ledger vazio inalterada); `report show` lê sem criar estado (somente `--config`, UUID antes de ler; sem estado ou relatório ausente, falha fechado sem artefato); `review show` lê sem criar estado (somente `--config`, UUID antes de ler; sem estado ou revisão ausente, falha fechado sem artefato); `runtime status` lê sem criar estado (somente `--config`, UUID `[1-5]` antes de ler; sem estado ou sessão ausente, falha fechado sem artefato); metadados de proveniência validados e comparação estrita somente nas chaves `runtime:v2:*`, sem produtor/consulta de origem |
| GUB-005 estado durável local | Parcial local | replay de ready/queue/cancel com metadado `last_transition` validado fail-closed e reparo do evento no ledger (ADR-0025); primeira fatia de dispatch local com Runtime Session v2, replay, `interrupted` explícito, fencing e reparo auditável (ADR-0027/`docs/37`); nova tentativa explícita singular após `interrupted` implementada (ADR-0028/`docs/38`, sessão v3 em cadeia com replay sem novo spawn). Retomada de workers, reconnect e dispatch distribuído permanecem pendentes; contrato de identidade durable de efeitos implementado para perfis v2 com worker contratual na ADR-0029/`docs/39` (protocolo v2 aditivo, sessão v4, reconciliação fail-closed provada com fake local; E12 de sandbox real pelo adapter registrado como indisponível neste ambiente, sem alegação de suporte); desenho do retry automático local com orçamento/backoff fechado na Frente 10/13 (ADR-0030/`docs/40`) e implementado na Frente 11/13 somente sobre o fake local (opt-in por perfil v2, orçamento/backoff derivados da cadeia, portão `unknown` fail-closed, matriz A1–A12); desenho do supervisor local observador-disparador do vencimento de backoff fechado na Frente 13/13 (ADR-0031/`docs/41`) e implementado na Frente 14/14 somente sobre o fake local (`runtime supervisor start|stop|status` iniciados pelo operador, instância única por estado, delegação integral ao núcleo de auto-retry sem redesenhar orçamento/portão, matriz S1–S12 com S12 indisponível neste host sem alegação de suporte); prova por worker real auditado, reconnect e promoção do v2 continuam pendentes (critérios dessa prova desenhados na Frente 16 em `docs/42`/ADR-0032 — definição operacional de worker real auditado, classes A/B, checklist v2, probe verde no host-alvo, evidência independente da CLI e matriz P1–P10; qualificação da Frente 17 em `docs/43` concluída como **não qualificado** na classe A deste host — probe indisponível (`available: false` executado) e nenhum worker real v2 local instalado; Frente 18 tentou o desbloqueio/requalificação (`docs/43` seção 10) e também concluiu **não qualificado** — VPS substituto examinado só por leitura sem `bwrap` e com acesso UID 0 (probe de código real não executado lá) e nenhum worker real existente nos dois hosts, com o worker `gubern-agent-bridge` definido pelo agente e implementado na Frente 19 como fonte real versionada (ADR-0033/`docs/43` §11: testes diretos e pelo adapter em sessão v4 sobre o próprio programa; execução sandboxed real com skip honesto neste host), ainda **não instalado nem qualificado**; Frente 20 tentou a requalificação em contêiner Docker descartável aprovado (`docs/43` §12) — bridge instalado sob `/usr/local/bin` no contêiner com digest/versão conferidos e comportamento direto demonstrado como UID 1000, mas o vetor do probe falhou no contêiner (`EAGAIN` sob o teto `--nproc` derivado do `/proc` do contêiner e `EPERM` ao montar `/proc` com `--unshare-pid` sobre o `/proc` mascarado do Docker) e o probe pelo código real e o adapter v4 atrás do sandbox não foram executados no contêiner (Node fora do conjunto de pacotes autorizado), concluindo **não qualificado** e com o contêiner destruído; Frente 21 tentou a requalificação corretiva em contêiner Docker persistente nomeado `gubern-qual-front21` (`docs/43` §13) — bridge instalado persistentemente sob `/usr/local/bin` no contêiner (mantido UP, digest/versão conferidos, comportamento direto demonstrado como UID 2000) e bloqueios B1/B2 do arranjo corrigidos (UID dedicado; `/proc` sem mascaramento, vetor fiel exit 0), mas o probe pelo código real (Node) continuou vermelho por B3 residual (o kernel conta as threads do Node no `RLIMIT_NPROC`; o baseline do probe conta processos + margem 8) e o adapter atrás do sandbox falhou fechado no portão do probe, concluindo **não qualificado**; fase 2 bloqueada até a correção do probe pelo código real em frente própria de código e a requalificação no host-alvo persistente nomeado (auditoria e probe verde pelo código real); nada provado atrás do sandbox, GUB-005 permanece parcial; Frente 22 corrigiu o probe por tasks (ADR-0034) com probe verde pelo código real no contêiner persistente nomeado e tentativa inicial do bridge instalado atrás do sandbox pelo adapter real, sem demonstrar reconciliação/attestation/malformados atrás do sandbox — ainda não qualificado, docs/43 §14; Frente 23 demonstrou reconciliação/attestation/malformados de entrada/args atrás do sandbox no mesmo contêiner persistente com o bridge instalado — qualificado somente neste arranjo, docs/43 §15; fase 2 P1–P10 executada na Trilha B com aprovação humana exata no mesmo contêiner (docs/45): P1–P7 e P10 PASS com contadores independentes, P9 não demonstrável sem worker real v1, P8 preservado PENDENTE DE APROVAÇÃO HUMANA; Portão P8 executado na Trilha B com aprovação humana exata no mesmo contêiner (docs/46): 4/4 cenários PASS com contadores independentes, somente para o bridge 0.1.0 neste arranjo, sem promover v2 nem habilitar perfis fora do contêiner; GUB-005 permanece parcial) |
| GUB-003 Task Envelope | Implementado localmente | Schema formal, exemplo e validador runtime em conformidade; `plan show/list` lê envelopes completos sem criar estado |
| GUB-004 Planner | Parcial local | `gubern plan dag` projeta os planos persistidos validados em níveis topológicos determinísticos com `dependencies`/`blocked_by` (somente leitura, sem dispatch) e `gubern plan list --status/--workspace` filtra os envelopes validados por estado exato e workspace do registry (somente leitura), assim como `gubern task list --status/--workspace` pela mesma projeção (somente leitura, sem transição nem dispatch) e `gubern plan dag --workspace` sobre o grafo já validado (somente leitura, sem dispatch; grafo inválido fora do filtro continua falhando fechado) e `gubern task scheduler --workspace` sobre a fila já validada (somente leitura, sem escrita/transição/dispatch nem criação de estado; grafo inválido fora do filtro continua falhando fechado) e `gubern task show <task-id>` lê sem criar estado (somente `--config`; Task ID validado antes de ler; sem estado ou plano ausente, falha fechado sem artefato); decomposição automática de objetivos e proposta de runtime continuam pendentes |
| Integração Git e transição formal | Pendente | Depende de gates e revisão; ainda sem aprovação/merge automático |
| Worker de provider | Pendente | Requer spike de compatibilidade, autenticação suportada e egress mediado |

Os resultados de gates, relatórios e revisão não autorizam merge e não mudam o estado da
tarefa. O adapter de GUB-010 está implementado, mas ainda não há worker reviewer auditado
nem identidade de provider autenticada. O limite é: processo separado do executor, acesso
somente de leitura ao worktree, findings estruturados e nenhuma permissão de edição,
aprovação de integração ou transição de tarefa.

## Planejamento de cada fatia

Antes de implementar:

1. Selecione o item do backlog e escreva o resultado observável e os critérios de aceite.
2. Confirme workspace, autoridade, caminhos permitidos, dependências, risco e necessidade de
   aprovação.
3. Inspecione o código, testes, contrato e ADR aplicáveis; escolha um write set pequeno.
4. Registre ou atualize o ADR quando alterar limites de autoridade, protocolo, persistência
   ou dependências.

Ao concluir:

1. Rode os checks correspondentes à implementação e à documentação.
2. Atualize backlog/roadmap/status e documentação de configuração, sem marcar trabalho
   apenas planejado como entregue.
3. Revise isolamento, permissões, dados persistidos e efeitos externos.
4. Faça commit verificado e reporte hash, arquivos, comandos/resultados, autorização,
   impacto multi-workspace, uso/custo e riscos restantes.

## Estado local e dados

`.Codex/` e `.gubern/` são ignorados pelo Git. `.Codex/worktrees/` guarda worktrees locais
persistentes; `.Codex/skills/` e `.Codex/agents/` guardam material local do projeto. Nunca
use `/tmp` para worktrees. `.gubern/` pode conter planos, locks, resultados e relatórios locais.
Não inclua sua configuração privada em commits. Os exemplos versionados em `config/` não
devem conter paths pessoais, credenciais ou dados de clientes. A ausência de um arquivo
local de configuração deve falhar de forma clara; não invente caminhos de workspace.
