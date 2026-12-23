# 13 — Contrato da CLI inicial (GUB-001)

## Objetivo

Entregar uma CLI local utilizável para iniciar o GUBERN, validar o ambiente, consultar
workspaces cadastrados e materializar planos revisáveis. Esta fase não despacha agentes.

## Comandos implementados

Tabela do slice inicial (GUB-001). Comandos acrescentados depois estão no
`--help` e no bloco "Initial command vocabulary" do `README.md`; esta tabela
não é o inventário completo atual da CLI.

| Comando | Comportamento | Efeitos permitidos |
|---|---|---|
| `gubern init` | Cria `gubern.yaml`, um registry vazio quando não existe e `.gubern/plans/` | Cria somente arquivos locais do GUBERN; não sobrescreve `gubern.yaml` |
| `gubern doctor` | Verifica versão do Node, configuração e registry; mostra disponibilidade local dos workspaces | Somente leitura |
| `gubern workspace list` | Lista workspaces habilitados e status da variável de caminho | Somente leitura; não exibe caminhos absolutos |
| `gubern workspace validate <id>` | Valida raiz/state e prerequisitos Git conforme o tipo do workspace | Somente leitura; não cria estado nem exibe caminhos absolutos |
| `gubern plan <objective>` | Valida workspace, risco, critérios e orçamento e salva um Task Envelope | Escreve somente em `.gubern/plans/`; estado inicial `draft`; `--output json` imprime somente o envelope persistido em stdout |
| `gubern plan show <task-id>` | Exibe um envelope completo validado | Somente leitura; JSON sem campos derivados ou caminhos absolutos |
| `gubern plan list` | Lista todos os envelopes em ordem persistida | Somente leitura; array JSON, sem criar estado |
| `gubern runtime list`, `runner runs`, `gate checks`, `review history` | Inspeciona registros locais recentes | Somente leitura; metadados limitados, até 200 itens exibidos |
| `gubern doctor`, `gubern recovery plan` | Diagnostica registros/locks locais e orienta conferência manual | Somente leitura; não tenta inferir processo morto nem reconcilia estado |

Históricos aceitam `--task`, `--status` e `--limit` (1–200, padrão 200); consulte
[diagnóstico e retenção local](35-local-recovery-and-retention.md) para status e limites.

`gubern init` sincroniza os diretórios da configuração inicial após as gravações. As
listagens ajudam a localizar registros `running` após uma interrupção; não removem locks
nem alteram status, tarefas ou evidências.

## Configuração raiz

`gubern.yaml`:

```yaml
version: 1
workspace_registry: config/workspaces.yaml
state_dir: .gubern
default_workspace: null
```

- `workspace_registry` é resolvido em relação ao diretório de `gubern.yaml`.
- `state_dir` deve permanecer dentro da raiz do projeto; symlinks que escapem da raiz são recusados.
- `default_workspace` é opcional; quando não definido, `plan` exige `--workspace`.
- O registry mantém `root_path_env` como referência, não como caminho persistido.
  As variáveis precisam conter caminhos absolutos e não são impressas pela CLI.

## Plano e estado local

`gubern plan` exige `--workspace`, `--risk` e ao menos um `--accept`, salvo se um
workspace padrão estiver configurado. O plano contém ID, objetivo, workspace, risco,
critérios, restrições, referências de contexto, dependências e teto de custo/tempo.

Os arquivos são gravados atomicamente em `.gubern/plans/<task_id>.json`, com modo
`0600`; a pasta local usa modo `0700` em sistemas POSIX. `.gubern/` é ignorado pelo Git.
`--output json` aceita somente o valor `json` e imprime em stdout exatamente o mesmo Task
Envelope persistido, sem texto adicional ou caminho absoluto. Qualquer outro valor, ou a opção
duplicada, é recusado antes de criar o plano. Sem a opção, a saída textual é preservada.

O contrato formal está em `contracts/task-envelope.schema.json`, com exemplo em
`config/task-envelope.example.json`. `validateTaskEnvelope` aplica o mesmo contrato em toda
leitura; testes estruturais verificam conformidade entre schema, validador e fixtures sem
introduzir um validador JSON Schema genérico. `plan show` e `plan list` usam essa validação e
não criam estado local.

## Limites de segurança

- Neste slice inicial não havia shell runner, runtime adapter, Git write ou
  dispatch; runner (`runner`), runtime adapter (`runtime`) e worktrees Git
  (`worktree create`) foram entregues depois — ver `--help` e os guias
  específicos (`docs/21`, `docs/22`).
- Criar ou consultar um plano não executa trabalho.
- O registry é validado antes de listar ou planejar.
- Workspace desabilitado ou inexistente é recusado.
- A raiz do workspace precisa estar configurada e apontar para diretório absoluto existente.
- Falhas de configuração são fail-closed; status de diretório ausente é mostrado sem revelar
  caminho local.
- Neste slice inicial o GUBERN não lia arquivos internos do workspace;
  descoberta e leitura allowlisted de contexto chegaram depois com
  `workspace inspect`/`workspace context` (ver `docs/14` e `docs/16`).

## Critérios de aceite do primeiro slice

1. `init` cria arquivos somente quando ainda não existem.
2. `doctor` identifica configuração válida e sinaliza workspace não configurado.
3. `workspace list` não revela caminho absoluto nem segredo.
4. `plan` exige risco e critérios, persiste `draft` e não executa trabalho.
5. Plano sobre workspace desabilitado ou sem raiz configurada é recusado.
6. Testes cobrem inicialização, validação, persistência, symlink de escape e ausência de dispatch.

## Próximos incrementos

- Avaliar distribuição multiplataforma, completions e atualização.
- Introduzir uma interface de state store antes de adotar SQLite/PostgreSQL.

## Modularização da CLI (Camada 9, Bloco 9B) — mapa de extração

`src/cli.ts` (6.515 linhas na main `da210dd`) foi modularizado **sem
mudança de comportamento** — hoje são 440 linhas só de despacho:
uma extração por PR, movendo código sem
reescrevê-lo — nenhuma mudança de mensagem, opção, código de saída ou
ordem de validação, e a autorização permanece exatamente onde está. Se
o golden mudar, a PR está errada.

O pino é `test/cli-help-golden.test.ts` + `test/golden/help.txt`
(gerado da CLI compilada com a flag de ajuda; sha256
`3c50b84d326bb913952859139a0d872707f209e46377c15461c19c11cf99ab2e`).
Ele grava, byte a byte (código de saída + stdout + stderr), a flag de
ajuda de **todas** as frases de comandos/subcomandos e um conjunto de
erros estáveis anteriores a qualquer leitura de estado. Hoje não existe
ajuda por subcomando: qualquer posição da flag imprime o HELP global
único — o golden pina essa realidade. Regenerar o golden só cabe em PR
que mude o texto do HELP intencionalmente, com o diff revisado como
contrato; nunca para acomodar desvio de uma extração.

Mapa (linhas = início da função na main `da210dd`; os nomes são a âncora
— as linhas divergem a cada extração):

| Frente | Destino (`src/commands/`) | Funções movidas de `src/cli.ts` |
|---|---|---|
| C9-10 | `plan.ts`, `task.ts` | `makePlan` (:5952), `showPlanEnvelope` (:6041), `listPlanEnvelopes` (:6056), `decomposePlan` (:6089), `revisePlan` (:6227), `showPlanDag` (:6318), `showPlanRisk` (:6372), `assertPlanReadOptions` (:6036); `manageTasks` (:5531) |
| C9-11 | `worktree.ts`, `gate.ts`, `review.ts`, `integration.ts` | `manageWorktree` (:5736); `gateCommand` (:2121); `reviewCommand` (:2449); `integrationCommand` (:3025) |
| C9-12 | `runner.ts`, `runtime.ts`, `recovery.ts` | `runnerCommand` (:1891); `runtimeCommand` (:5017), `prepareRuntimeStart` (:4759), `afterAgentResult` (:4846), `recordCeoReply` (:4872), `agentMemoryForPrompt` (:4885), `streamRuntimeEvents` (:4898), `parseSupervisorIntervalMs` (:4918), `delegateSupervisorAutoRetry` (:4936), `waitForSupervisorReady` (:4970), `readRuntimeSessionRecordOrMissing` (:1870); `recoveryCommand` (:954). (`taskRuntimeRecords` saiu na C9-11 com `review.ts` — único chamador.) **Entregue** (Frente 229-AUTO): `RecoveryEntry`/`pendingRecoveryEntries`/`loadRecoveryDiagnosis` (usados por doctor/alerts/status/recovery) movidos verbatim para `src/cli-shared.ts`; `collectDoctorRecovery`/`printRecoveryDiagnosis` ficam em `cli.ts` para a C9-13 (doctor). |
| C9-13 | `ledger.ts`, `alerts.ts`, `doctor.ts`, `status.ts`, `report.ts` | `ledgerCommand` (:1097); `alertsCommand` (:1332); `doctor` (:821) com `collectDoctorRecovery`/`printRecoveryDiagnosis` (:872–:952 na main de referência); `statusCommand` (:1639); `reportCommand` (:2332). (`recordLocalEvent` já estava em `cli-shared.ts` desde a C9-10.) **Entregue** (Frente 230-AUTO): `workspaceStatus` (doctor/status/`listWorkspaces`) e `clockToleranceOption` (ledger e comandos restantes) movidos verbatim para `src/cli-shared.ts`; `pendingRecoveryEntries`/`loadRecoveryDiagnosis` já estavam lá desde a C9-12. |
| C9-14 | `connector.ts`, `bridge.ts` (vault já externo) | `connectorCommand` (:2964); `contextBridgeCommand` (:4637) e os nove handlers `contextBridge*Command` (:3716–:4565). Na época o comando `vault` vivia em `src/cli-governance.ts` (hoje em `src/commands/vault.ts`, desde o AUTO-40); aqui só se conferiu o despacho. **Entregue** (Frente 231-AUTO): `connector.ts` (`connectorCommand` exportado, com o comentário da Frente 93) e `bridge.ts` (`contextBridgeCommand` exportado; os nove handlers `contextBridge*Command` internos ao módulo) movidos verbatim; nenhum auxiliar precisou sair para `cli-shared.ts` (todos os compartilhados consumidos já estavam lá desde C9-10..C9-13); despacho de `vault` conferido inalterado em `governanceCommand`/`cli-governance.ts` |
| C9-15 | `agent`, `delegation`, `memory`, `ceo` (já externos) | Na época os handlers viviam em `src/cli-governance.ts` (hoje em `src/commands/{agent, delegation, memory, ceo}.ts`, desde o AUTO-40); em `src/cli.ts` restava publicar `governanceCommand` (:2893), o despacho compartilhado — mover só esse despacho, sem tocar a governança. **Entregue** (Frente 232-AUTO): `governance.ts` (`governanceCommand` exportado, corpo verbatim vs fc2d525 — só `export` + imports) movido de `src/cli.ts`; os imports de `cli-governance.ts`, `prepareRuntimeStart`/`afterAgentResult` (de `runtime.ts`) e `auditRuntimeSessionReplay` saíram de `cli.ts` junto (único chamador era o despacho); `cli.ts` 1932→1858 linhas; handlers em `cli-governance.ts` intocados |
| C9-16 | `routine.ts` | `routineCommand` (:193 na main de referencia). **Entregue** (Frente 233-AUTO): `routineCommand` (111 linhas, corpo verbatim) movido de `src/cli-governance.ts` para `src/commands/routine.ts`; os auxiliares compartilhados consumidos (`single`/`onlyOptions`/`owner`/`jsonOutput`/`readDefinitionFile`/`assertWorkspace`/`pick`, além de `ROUTINE_KEYS`/`TEMPLATE_KEYS`/`webhookPort`) ficam em `cli-governance.ts` — `assertGovernanceInvocation`/`assertGovernanceTargetsExist` os usam para espelhar as checagens do handler — e passaram a ser exportados; os imports exclusivos do handler (`RoutineEngine`, `readRoutineTickerStatus`, servidor webhook) saíram de `cli-governance.ts` junto; `governanceCommand` importa `routineCommand` de `./routine.js` |
| C9-17 | `briefing.ts`, `org-view.ts`, `coherence.ts`, `workspace.ts`, `skill.ts`, `route.ts`, `init.ts` | `briefingCommand` (:1408); `orgViewCommand` (:1540), `resolveOrgViewOutputFile` (:1505), `insideProjectRelative` (:1499); `coherenceCommand` (:1751); `listWorkspaces` (:1019), `workspaceStatus` (:1012), `validateWorkspace` (:1036), `inspectWorkspace` (:5847), `retrieveWorkspace` (:5911); `skillCommand` (:2735); `routeCommand` (:3667) e `routeResolve/Reserve/Release/Consume/Refund/BudgetCommand` (:3080–:3594); `initialize` (:742). **Entregue** (Frente 234-AUTO): todos os handlers movidos verbatim byte a byte vs `d565d88` (únicas diferenças: prefixo `export` nos handlers despachados e as linhas de import); nenhum auxiliar novo para `cli-shared.ts` (`workspaceStatus` já estava lá desde a C9-13); `cli.ts` 1858→546 linhas, restando só despacho/utilitários/comentários órfãos pré-existentes para a C9-18 |
| C9-18 | `src/cli.ts` (só despacho + compartilhados) | `HELP`/`VERSION`, `GubernError`/`publicErrorMessage`, o parser de args (`parseArgs`, `option`, `repeated`, `parseNumber`, `clockToleranceOption`, `parseHistoryFilters`, `jsonOutputOption`, `selectHistory`, `validateRisk`, `requireText`, `isRecord`), a configuração do projeto (`validateConfig`, `validateRegistry`, `readYaml`, `loadProject`, `loadWorkspaces`, `resolveWorkspace`, `ensureStateInsideProject`, `assertStateInsideProjectReadOnly`) e os compartilhados `resolveTaskWorkspace`/`loadTaskPlan`; `runCli` despacha para os módulos. **Entregue** (Frente 235-AUTO): `src/cli.ts` 546→433 linhas só com `HELP`/`VERSION`, `ALLOWED_OPTIONS`/`BOOLEAN_OPTIONS`/`parseArgs`, `runCli` (despacho puro para `src/commands/*`) e a guarda de invocação; todos os compartilhados já estavam em `src/cli-shared.ts` desde C9-10..C9-13 (o mapa acima descreve o estado na C9-09); imports mortos podados (restam só os símbolos consumidos pelo despacho) e removidos os cinco comentários órfãos cujos códigos já vivem em `src/commands/*` desde C9-10..C9-17 (spec preservada em ADRs/`docs/34`/git); cauda `VERSION`→fim conferida byte a byte vs `a3d5290` fora esses comentários; golden C9-09 verde sem alteração de expectativa. Fecha o Bloco 9B e libera a AG-20 |
| AUTO-40 | `agent.ts`, `memory.ts`, `vault.ts`, `ceo.ts`, `delegation.ts` (de `src/cli-governance.ts`) | **Entregue** (Frente 254-AUTO, PR #347): os cinco handlers de governança (`agentCommand`, `memoryCommand`, `vaultCommand`, `ceoCommand`, `delegationCommand`) extraídos verbatim de `src/cli-governance.ts` (862→508 linhas) para `src/commands/{agent, memory, vault, ceo, delegation}.ts`, sob o golden da C9-09 byte-idêntico; corpos conferidos byte a byte. Em `src/cli-governance.ts` ficam os auxiliares compartilhados (`single`/`onlyOptions`/`owner`/`jsonOutput`/`readProjectFile`/`domainValue`, `ID`/`AGENT_KEYS`/`DOMAINS`/`TASK_ID`) e as sondas `assertGovernanceInvocation`/`assertGovernanceTargetsExist`, agora exportados; `governanceCommand` importa os handlers de `./agent.js` etc. |

Auxiliares compartilhados sem dono único (ex.: diagnóstico de recovery
entre doctor/recovery, `recordLocalEvent` entre ledger e runtime)
vivem hoje em `src/cli-shared.ts` (movidos nas frentes C9-10..C9-13,
com o golden verde) — mover é permitido, mudar semântica não.

## Guia do operador (C9-26)

A seção *Operator guide* do `README.md` é o guia vigente do operador para
`briefing` (ADR-0055), `org-view` (ADR-0056), `coherence`, `vault rotate`
(ADR-0050) e `delegation dispatch` (ADR-0048): opções obrigatórias, o que é
somente leitura, o que recusa antes de mutar, e os limites honestos (Etapa 2
do ADR-0048 é gancho de biblioteca sem flag na CLI; rotação não troca os
valores dos segredos nem apaga a chave antiga). Cada exemplo foi executado num
projeto temporário — comanda o teste `test/operator-guide-c9-26.test.ts`
(briefing/org-view/coherence em projeto recém-inicializado, vault só com
chaves temporárias fora do projeto, delegation dispatch só com runtime FAKE
em processo, incluindo kill switch e replay). Mudança de comando voltada ao
operador atualiza o guia na mesma PR e executa o exemplo novo no mesmo padrão.
