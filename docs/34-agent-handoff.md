# 34 — Handoff para CLIs e agentes de desenvolvimento

Este guia permite retomar o desenvolvimento em uma sessão limpa, usando qualquer CLI ou
agente que consiga ler arquivos do repositório e executar comandos no shell. Não depende de
plugins, memória de conversa, instruções locais ignoradas pelo Git ou de um provider.
Este handoff é mantido enxuto para poder ser lido numa sessão limpa: guarda o resumo executivo,
a tabela de gates humanos, a próxima frente exata, a regra de orquestração e os registros
recentes. Os registros anteriores à Frente 88 estão, sem reescrita, em
[`docs/34-agent-handoff-archive.md`](34-agent-handoff-archive.md). Política de rotação: ao
fechar cada frente, acrescente o registro dela ao final deste arquivo; quando o arquivo se
aproximar de 200 KiB, abra uma frente documental para mover os registros mais antigos para o
arquivo e atualizar o índice — nunca apague nem resuma um registro, e mantenha neste arquivo a
tabela de gates humanos. `test/agent-handoff-rotation.test.ts` fixa o teto de 256 KiB e a
integridade da numeração das frentes entre os dois arquivos.

## Leia antes de editar

Na raiz do repositório, leia nesta ordem:

1. `AGENTS.md` e `CONTRIBUTING.md` para regras e comandos verificados.
2. `README.md` para a visão do produto e o mapa da documentação.
3. `docs/00-product-charter.md`, `docs/01-architecture.md` e `docs/04-security-autonomy.md`.
4. `docs/07-implementation-roadmap.md`, `docs/11-initial-backlog.md` e
   `docs/25-project-management.md` para estado e sequenciamento.
5. ADRs aceitos e testes diretamente relacionados à tarefa escolhida.

Os arquivos versionados acima são a fonte compartilhada. `.Codex/`, `.gubern/`, memórias de
agentes e configurações locais são ignorados pelo Git; nunca dependa deles para entender a
política ou o estado do projeto.

## Confira o checkout e o trabalho em andamento

Antes de escolher uma tarefa:

```bash
git status --short --branch
git branch --show-current
git fetch origin
git log -5 --oneline --decorate
git worktree list
```

Não sobrescreva, descarte ou reaproveite mudanças locais que não foram feitas por você.
Confira PRs abertas e o estado de `origin/main` antes de assumir que o backlog ou uma branch
continuam atuais. O checkout principal não é o local de implementação.

## Abra um worktree persistente

Para cada tarefa de escrita, use uma branch e um worktree próprios, criados a partir de
`origin/main`. Substitua `minha-tarefa` por um identificador curto e único:

```bash
mkdir -p .Codex/worktrees
git worktree add .Codex/worktrees/minha-tarefa -b feat/minha-tarefa origin/main
cd .Codex/worktrees/minha-tarefa
```

Nunca use `/tmp` ou outra pasta temporária para worktrees. Nunca permita dois escritores no
mesmo worktree. Se a branch ou o destino já existir, inspecione-os e escolha outro nome; não
remova nem force-recrie trabalho existente. `.Codex/` é persistente localmente, mas ignorado
pelo Git; commits e push da branch são necessários para preservar e compartilhar o resultado.

## Comandos e validação

Requisitos: Node.js 22.16 ou superior. Na raiz do worktree:

```bash
npm install
npm run check
bash ./scripts/validate-blueprint.sh
git diff --check
```

`npm run check` executa typecheck, build e a suíte `node:test`. A CI usa Node.js 22, 24 e 26.
Rode os checks exigidos em `CONTRIBUTING.md` antes do commit. Alterações comportamentais
precisam de testes; mudanças em contratos ou políticas precisam atualizar documentação e ADR
quando aplicável. Não invente flags, IDs de modelo, contratos de provider ou capacidades de
OAuth: verifique documentação oficial e a versão instalada.

## Entrega e retomada

- Faça commits pequenos e verificáveis na branch dedicada; não faça commit direto em `main`.
- Publique a branch e abra uma PR com resumo, checks, riscos e impacto de autorização/workspace.
- Só integre após os checks obrigatórios passarem e dentro da autorização já concedida para
  aquela ação. Aprovação para uma PR não autoriza deploy, migração destrutiva, efeito externo,
  ação financeira ou mudança de acesso.
- Ao encerrar, informe arquivos, commit, testes executados e resultados, decisões, limitações,
  impacto multi-workspace, uso/custo observado e aprovações pendentes.
- Se uma sessão terminar antes da entrega, retome pela branch/worktree e commits publicados;
  confira `git status`, PR e CI. Não confie apenas no histórico do agente anterior.

## Estado atual e próximos candidatos

### Resumo executivo
O core local já cobre planejamento, lifecycle de tarefas, worktrees, runner sandboxed, adapter
de runtime, gates, relatórios, revisão independente, catálogos locais, Context Bridge local e
Event Ledger. Os quatro comandos de histórico (`runtime list`, `runner runs`, `gate checks`,
`review history`) são somente leitura; `runtime list` também exibe o uso reportado pelo worker
quando o registro tem métricas, como dado persistido e estimativa, sem billing manager nem
verificação de custo. Workers de provider, gateway autenticado, reconnect/retry automático e
dispatch distribuído seguem pendentes. A primeira fatia da ADR-0027 foi implementada: Runtime Session v2
com `dispatch_id`/`request_sha256`/`limits`, replay sem novo probe/spawn, recuperação explícita
para `interrupted`, fencing por lock de mutação e reparo auditável com chaves `runtime:v2:*`.
A nova tentativa explícita singular após `interrupted` (ADR-0028/`docs/38`, sessão v3 em cadeia
com duas confirmações literais) foi implementada na Frente 6/13 e integrada à `main` na
Frente 9/13, junto com o protocolo de identidade de efeitos `gubern.runtime.v2`/sessão v4 da
Frente 8/13 (ADR-0029/`docs/39`); ver Registro da Frente 9/13.
`workspace validate <id>` inspeciona prontidão local sem escrita;
software exige Git/branch/ignore e business operations não. GUB-003 está implementado
localmente: schema formal, exemplo, validador runtime e `plan show/list` descrevem o mesmo
Task Envelope; `gubern plan --output json` continua imprimindo somente o envelope persistido.
O planner completo (GUB-004) segue pendente. O Context Bridge lê capabilities e métricas agregadas locais somente
com grants exatos e separados por workspace/permissão; isso não é um gateway autenticado.

Estado por trilha em 2026-12-16 (detalhes nos registros citados):

- **Trilha A (sessão autônoma):** as camadas locais elegíveis 1 e 2 foram esgotadas na Frente 97
  (reverificação item a item de `docs/11`/`docs/25`). A fila vigente é a **Camada 3** definida
  pelo operador. O Bloco A está concluído: C3-1 estabilização do flake R5/R3 do lock do Event
  Ledger (PR #138), C3-2 TTL de reservas de orçamento (PR #140), C3-3 `route refund` (PR #141),
  C3-4 TTL de work requests do Context Bridge (PR #143) e C3-5 diagnóstico somente leitura de
  coerência cruzada (PR #159, sem ligação de CLI). O Bloco B só inicia com a Trilha B ociosa:
  C3-6 (rotação deste handoff) foi entregue na Frente 103 e C3-7 (re-sonda de caos offline)
  na Frente 104. **A Camada 3 está esgotada**; a Trilha A para em checkpoint estável até o
  operador definir nova fila ou aprovar uma frente gated específica. A **Camada 4** foi aprovada
  pelo operador em 2026-12-17 (C4-1 entregue na Frente 105 e C4-2 na Frente 106; C4-3 aprovada e sequenciada,
  uma frente por sessão).
- **Trilha B (sessão supervisionada, com aprovações do dono):** os registros desde 2026-12-15
  estão no final deste arquivo — GUB-013 Fatia 1; GUB-012 (grants duráveis, aprovação
  interativa e o cofre cifrado em arquivo da ADR-0046 com `gubern vault`); GUB-008 até o
  encerramento do épico para o perfil Claude Code por assinatura do dono; GUB-016 (desenho do
  Control Plane remoto e núcleo de lease e stream); GUB-018/GUB-019 (agentes persistentes,
  delegação, prompt e memória, com `gubern agent` e `gubern memory`) e GUB-022 (rotinas
  governadas e webhook até `gubern routine serve`).
- **Pendência de integração:** o comando `gubern coherence` (ligação do avaliador puro
  `evaluateCrossCoherence` ao `src/cli.ts`) aguarda a liberação desse arquivo; o diagnóstico em
  si está entregue e testado (registro da Frente 102).
- **Como retomar:** leia o preâmbulo, este resumo e a tabela de gates; confira o estado git e os
  PRs abertos; leia o último registro do arquivo (o mais recente) antes de escolher a frente.

### Tabela de gates humanos

Nenhuma sessão autônoma executa, aprova, remove ou contorna os itens abaixo. Cada um exige
aprovação humana explícita e exata para a ação, em frente própria. Execuções já registradas pela
Trilha B com aprovação do dono não autorizam a Trilha A nem ampliam o arranjo provado.

| Gate | O que exige aprovação humana exata | Status | Onde está registrado |
| --- | --- | --- | --- |
| Portão P8 (fase 2) fora do arranjo provado | Perfis reais fora do contêiner persistente nomeado em que a fase 2 P1–P10 e o Portão P8 foram executados pela Trilha B com aprovações humanas exatas; seguem somente manuais, sem nova alegação | PENDENTE DE APROVAÇÃO HUMANA | `docs/45` e `docs/46`; seção "Próxima workstream exata" |
| GUB-008 fora do arranjo provado | Qualquer operação em VPS (`firmvs`, `dialogix-vps`), chamada real de provider, proxy/egress externo ou uso de credenciais; o épico foi concluído pela Trilha B somente para o perfil Claude Code por assinatura do dono | PENDENTE DE APROVAÇÃO HUMANA | Registros da Trilha B — GUB-008, Fatias 1 a 8 |
| GUB-012 | Vault cifrado, grants reais, OAuth/MCP/API e CLI de grants | PENDENTE DE APROVAÇÃO HUMANA | Registros da Trilha B — GUB-012 Fatias 1 a 3 e ADR-0046 |
| GUB-013 | Integração CLI/vault e controle de acesso (implementação do gateway de autorização, ação L4) | PENDENTE DE APROVAÇÃO HUMANA | Seção "Próxima workstream exata"; registro da Trilha B — GUB-013 Fatia 1 |
| GUB-016 | Control plane remoto, daemon e rede | PENDENTE DE APROVAÇÃO HUMANA | Registros da Trilha B — GUB-016 Fatias 1 e 2a |
| GUB-005 (reconnect/dispatch distribuído) | Depende de GUB-008 e GUB-016; não há fatia local elegível definida | PENDENTE DE APROVAÇÃO HUMANA (gated por dependência) | Arquivo, registro da Frente 97 |
| Promoção do v2 | Promover o protocolo de sessão v2 a padrão | PENDENTE DE APROVAÇÃO HUMANA | Seção "Próxima workstream exata" e registros das frentes |
| Migrações destrutivas, efeitos externos e mudanças de acesso | Deploy, migração destrutiva, ação financeira, mudança de acesso e escrita em host produtivo ou em `/usr` local | PENDENTE DE APROVAÇÃO HUMANA | `AGENTS.md` e seção "Entrega e retomada" |
### Próxima workstream exata
**Estado corrente (Frente 106 — C4-2, 2026-12-17).** A Camada 3 está esgotada (Bloco A: C3-1
PR #138, C3-2 PR #140, C3-3 PR #141, C3-4 PR #143, C3-5 PR #159; Bloco B: C3-6 Frente 103, C3-7
Frente 104). A pendência de integração da Trilha A (`.Codex/coord/c3-5-cli-wiring.patch`, comando
`gubern coherence`) foi aplicada e mergeada pela Trilha B (PR #165, 2026-12-17); não resta
pendência entre as trilhas. O operador aprovou a **Camada 4** em 2026-12-17, uma frente por
sessão: C4-1 (Frente 105, conformidade dos comandos de governança) e C4-2 (Frente 106, caos offline
do estado persistido de conversas/memória de agentes) entregues; C4-3 (caos offline do cofre e
do endpoint de webhook, sob o gate GUB-012, somente testes sobre o código local já mergeado) é a próxima frente sequenciada.

**Próxima frente exata — Frente 107/C4-3:** caos offline do cofre (`gubern vault`, ADR-0046) e do
endpoint de webhook já mergeados — suítes novas somente-testes, sem rede/provider, sem chamadas
nem efeitos reais, sob o gate GUB-012 (PENDENTE DE APROVAÇÃO HUMANA para efeitos reais); se um
vetor demonstrar fail-open exigindo correção em `src/`, parar e reportar antes de expandir o
escopo. Antes de editar, reler `.Codex/coord/claim-human.md`.

**Texto preservado desde a Frente 97 (gates e proposta do GUB-013; nenhuma aprovação
registrada):**
A fase 2 (`docs/45`) e o **Portão P8** (`docs/46`) foram executados na
Trilha B com aprovações humanas exatas, somente no contêiner persistente
`gubern-qual-front21`: P1–P7/P10 e os 4 cenários automáticos PASS com
contadores independentes; P9 não demonstrável (nenhum worker real v1).
Perfis reais fora desse arranjo permanecem somente-manuais.
A Frente 97 concluiu a reverificação item a item: nenhum item
pendente declarado em `docs/11`/`docs/25` nas Camadas 1a–1e e 2f–2h é
lacuna local demonstrável — cada um está entregue-local (com suíte
citada no registro da Frente 97), gated (aprovação humana própria) ou
externo (produtor/serviço fora do repositório). As sondas da frente
fixaram em `test/local-layers-reverification.test.ts` os vetores que
as matrizes anteriores não cobriam; nenhuma exigiu correção de `src/`.
Portanto as camadas locais elegíveis 1 e 2 estão **esgotadas** para a
Trilha A: não há próxima frente local exatamente definida sem inventar
escopo, e nenhuma frente gated pode ser executada pela Trilha A sem
aprovação humana própria e exata. A sessão seguinte deve parar num
checkpoint estável (sem PR aberta) até que o operador aprove uma
frente gated específica ou defina nova fatia local com critérios
próprios; se uma superfície nova for adicionada por outra trilha
(ex.: integração com scheduler/CLI dos itens do GUB-008), ela entra
como inventário novo a re-sondar, não como lacuna presumida.
Os arquivos quentes compartilhados (`docs/11`/`25`/`34`, `README.md`,
`src/cli.ts`, `scripts/validate-blueprint.sh`) seguem em rebase final
sob merge lock.
GUB-012, GUB-008, GUB-016, a integração CLI/vault do GUB-013 e a
promoção do v2 permanecem **PENDENTE DE APROVAÇÃO HUMANA**, cada um em
frente própria.
- **Objetivo (GUB-013 implementação, gated L4):** somente após aprovação
  humana explícita e exata (ação L4 de mudança de autorização), implementar
  a menor fatia do gateway de autorização local de `docs/44` §§3–6: ponto
  único de decisão fail-closed separando Tenant/Master/GUBERN Owner,
  capacidades de leitura/escrita por grant exato e a matriz de negação
  cruzada X1–X12 verde em testes determinísticos — sem OAuth/MCP reais,
  sem vault/grants reais (GUB-012), sem provider (GUB-008), sem
  rede/egress e sem efeito externo.
- **Decisões de entrada (antes de qualquer escrita):** (1) aprovação L4
  exata do operador nomeando a implementação de GUB-013 com o write set
  acordado — sem ela, vale o desvio seguro do parágrafo acima; (2) fatia
  mínima e fronteiras de `docs/44` §2 confirmadas (o que fica de fora:
  OAuth, vault, grants reais, provider, reconnect); (3) destino da PR
  confirmado (padrão permanente: PR até o merge em `main` na mesma
  sessão, sem PR aberta); (4) coordenação de trilhas lida
  (`.Codex/coord/`), com `src/cli.ts` e demais arquivos quentes
  reivindicados no claim da trilha executora.
- **Escopo dentro (proposta a detalhar na frente aprovada):** módulo de
  decisão de autorização e seus testes de negação cruzada X1–X12,
  contrato/schema estrito correspondente, exemplo de configuração seguro
  em `config/`, registro em `docs/44` (seção de implementação), ADR de
  implementação se algum limite mudar, ponteiros em `docs/08`, `docs/11`,
  `docs/25`, `README.md`, `scripts/validate-blueprint.sh` e este
  handoff.
- **Escopo fora:** nenhum token/grant/credencial real, vault, OAuth/MCP,
  provider worker, rede/egress, deploy, mudança de RBAC de produtos,
  promoção do v2, GUB-012/008/016; nenhuma ferramenta genérica de
  SQL/shell/proxy administrativo; nenhuma alegação além do demonstrado
  pelos testes.
- **Critérios de aceite:** (1) aprovação L4 exata registrada ou
  não-execução com desvio seguro; (2) X1–X12 verdes como negações
  determinísticas sem efeito colateral, mais os testes do repositório;
  (3) nenhum segredo, grant real ou efeito externo; (4) `npm run check`,
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado.
- **Branch/worktree (quando aprovada):** branch
  `feat/gub-013-authorization-gateway` (Trilha A) ou com prefixo
  `human-` (Trilha B), worktree dedicado sob `.Codex/worktrees/`, a
  partir da `main` integrada então vigente.
- **Sequência:** a Fatia 1 do GUB-013 foi integrada pela Trilha B com
  aprovação L4 explícita (PR #78; integração CLI/vault segue gated);
  para a Trilha A, Frente 97 (reverificação item a item dos elegíveis locais das Camadas 1/2 em `docs/11`/`docs/25`) → demais
  fatias locais da fila do sprint → demais frentes gated (GUB-012,
  GUB-008, GUB-016, promoção do v2), cada uma com definição e aprovação
  próprias. Ao concluir a frente
  executada, registrar o resultado neste handoff **e deixar a frente
  seguinte exatamente definida** (ou o bloqueio honesto), sem deixar PR
  aberta. Rode `npm run check`, `bash ./scripts/validate-blueprint.sh`
  e `git diff --check`, faça commit/PR até o merge em `main` na mesma
  sessão e pare ao concluir essa única frente definida.

### Regra temporária de orquestração (enquanto o limite do OpenCode Go estiver atingido)
> Os registros de frente citados abaixo (Frentes 5/13 a 21) estão arquivados em
> `docs/34-agent-handoff-archive.md`.

Registrada pelo operador ao fim da Frente 5/13; vale somente enquanto a janela de 5h do OpenCode Go
estiver estourada e deve ser reavaliada quando ela for restabelecida:

- **Agente principal (`plan`/`build`):** arquitetura, git e auditoria de QA — desenho,
  integrações multi-arquivo, worktrees/branches/PRs, revisão final de segurança, tipagem,
  contratos e gates.
- **Leitura/exploração (`explore`, modelo `opencode/deepseek-v4.1-flash-free`):** leitura de
  docs, ADRs e diffs extensos. Fixar esse modelo free na delegação; a delegação padrão ao
  `explore` falhou por limite do Go na Frente 5, enquanto o modelo free explícito concluiu.
- **Módulos isolados, scripts e testes unitários (< 400K tokens):** reserva free
  `opencode/mimo-v2.6-flash-free` (não usar o pool Go para essa frente enquanto o limite durar).
- Toda entrega de subagente continua sujeita à auditoria do agente principal antes de commit, e a
  barreira de segredos permanece: nunca enviar `.env`, tokens ou estado sensível de `.gubern/`.
- Registro da Frente 7/13: a delegação ao `explore` falhou pelo limite de 5h do OpenCode Go
  e, sem fallback viável dentro do pool Go esgotado, o agente principal free executou a
  frente diretamente (leitura, desenho, gates, git/PR). Reavaliar esta regra quando a
  janela de 5h for restabelecida.
- Registro da Frente 8/13: o `explore` free explícito concluiu leitura e mapa de código;
  o `general` free `mimo-v2.6-flash-free` atingiu o limite de passos sem editar o write
  set (entregou o plano de implementação por linha) e o agente principal free implementou
  e auditou os lotes restantes sequencialmente no worktree dedicado. Reavaliar esta regra
  quando a janela de 5h for restabelecida.
- Registro da Frente 9/13: o `explore` free explícito concluiu a leitura do handoff e do
  estado git/PRs; por ser uma frente de integração git, o agente principal executou
  diretamente a validação local do tip, os retargets, os merges autorizados e a auditoria
  de CI, sem delegar escritas ao `general`. Reavaliar esta regra quando a janela de 5h
  for restabelecida.
- Registro da Frente 10/13: o `explore` free explícito concluiu a leitura inicial do
  handoff e do estado git/PRs; a definição da frente foi confirmada com o operador
  antes da implementação e o agente principal executou diretamente o desenho
  (arquitetura), o merge autorizado da PR #34, o worktree dedicado e os gates, sem
  delegar escritas ao `general` por se tratar de desenho multi-arquivo auditado pelo
  principal. Reavaliar esta regra quando a janela de 5h for restabelecida.
- Registro da Frente 11/13: o `explore` free explícito concluiu a leitura do
  handoff, do estado git/PRs e o mapa de código em sessão nova; a definição foi
  confirmada com o operador antes da implementação (incluindo merge autorizado
  da PR #35 e continuação na mesma sessão por instrução expressa) e o agente
  principal implementou e auditou sequencialmente código, schema, perfil, testes
  e docs no worktree dedicado, sem delegar escritas ao `general` por se tratar
  de integração multi-arquivo sob contrato. Reavaliar esta regra quando a janela
  de 5h for restabelecida.
- Registro das Frentes 12/13 e 13/13: o `explore` free explícito concluiu a
  leitura do handoff atualizado (worktree da Frente 11), do estado git/PRs em
  sessão nova; as definições (12 = integrar a PR #36; 13 = desenho do
  supervisor de vencimento de backoff) foram confirmadas com o operador em
  duas confirmações antes de qualquer escrita; o agente principal executou
  diretamente o merge exato da PR #36, o desenho multi-documento sob contrato
  e os gates no worktree dedicado, sem delegar escritas ao `general`, com as
  Frentes 12 e 13/13 numa única sessão por instrução expressa do operador.
  Reavaliar esta regra quando a janela de 5h for restabelecida.
- Registro da Frente 14/14: o `explore` free explícito concluiu a leitura
  do handoff, do estado git/PRs e o mapa de faltantes/sequência; a
  definição foi confirmada com o operador antes de qualquer escrita; o
  `general` free explícito implementou o módulo do supervisor e seus
  testes até o limite de passos (entrega parcial), e o agente principal
  auditou a entrega, depurou o ciclo de vida e os testes, executou a
  fiação CLI/docs e os gates sequencialmente no worktree dedicado, após
  o merge exato da PR #37 pelo agente principal. Reavaliar esta regra
  quando a janela de 5h for restabelecida.
- Registro da Frente 15/15: o `explore` free explícito concluiu a leitura
  do handoff e do estado git/PRs em sessão nova; a definição (integrar a
  PR #38 por merge exato, write set limitado a este handoff) foi
  confirmada com o operador antes de qualquer escrita; o agente principal
  executou diretamente a revalidação do head exato/checks, o merge travado
  da PR #38, o worktree dedicado, a validação local do tip integrado e
  este registro, sem delegar escritas ao `general` por se tratar de frente
  de integração git, no mesmo padrão das Frentes 9/13 e 12/13. Reavaliar
  esta regra quando a janela de 5h for restabelecida.
- Regras permanentes do operador (registradas na retomada pós-Frente
  15/15; não são a regra temporária do limite do Go acima e não dependem
  dela): (i) **nunca deixar PR aberto para outra sessão** — toda frente
  é conduzida até o merge em `main` na mesma sessão, com os gates verdes;
  um bloqueio real comprovado deve ser reportado explicitamente na
  sessão, nunca uma PR esquecida e aberta; (ii) **sempre deixar a
  próxima frente exatamente definida neste handoff** (objetivo, escopo,
  write set, critérios de aceite, decisões de entrada e validações) ao
  concluir uma frente, para a sessão seguinte executar a partir da
  definição pronta, sem reexplorar docs/ADRs/diffs.
- Registro da Frente 16: o `explore` em sessão nova concluiu a leitura
  de `docs/39` §9, GUB-008, ADR-0028–0031/0011, `docs/21` e a fronteira
  fake/testes e fundamentou o desenho; a definição (fase 1 documental,
  `docs/42` + ADR-0032, ambas as classes de worker, probe verde exigido
  para a fase 2) foi confirmada com o operador antes de qualquer escrita
  e executada na mesma sessão por exceção expressa dele; o `general`
  escreveu `docs/42`, a ADR-0032 e os ponteiros até o limite de passos,
  e o agente principal auditou integralmente diffs e documentos,
  completou este handoff, rodou os gates e executou git/PR/merge na
  mesma sessão, sem deixar PR aberta.
- Registro da Frente 17: o `explore` em sessão nova executou somente a
  conferência barata de git/PRs pedida pelo operador; a leitura de
  `docs/42` na `main` integrada e a auditoria de host/candidatos foram
  refeitas pelo agente principal a partir de `origin/main` (o checkout
  principal local está atrasado e não foi tocado); a decisão de entrada
  (classe A neste host) foi confirmada com o operador antes de qualquer
  escrita; o agente principal executou diretamente a auditoria
  somente-leitura, `docs/43` e ponteiros, os gates e git/PR/merge na
  mesma sessão, sem delegar escritas e sem deixar PR aberta.
- Registro da Frente 18: o `explore` em sessão nova executou somente a
  conferência barata de git/PRs pedida pelo operador; as decisões de
  entrada (host substituto `ssh firmvs` somente leitura, sem Docker;
  worker a definir pelo agente) foram confirmadas com o operador em
  duas rodadas antes de qualquer escrita; o agente principal
  executou diretamente a leitura na `main` integrada, a auditoria
  local e o acesso somente-leitura ao VPS (não delegado, por envolver
  host externo de produção), a definição do worker, `docs/43` e
  ponteiros, os gates e git/PR/merge na mesma sessão, sem delegar
  escritas, sem tocar Docker/credenciais e sem deixar PR aberta.
- Registro da Frente 19: sessão autônoma de sprint autorizada pelo
  operador, sem subagentes pagos e sem reexploração ampla (nem
  `explore`): o agente principal leu somente os arquivos-alvo
  definidos na frente (`docs/43` §10.4, `docs/39`, parser/adapter v2, o
  fake contratual como oráculo e o exemplo de perfil), implementou
  sequencialmente o programa do bridge, a suíte B1–B11, a ADR-0033 e
  os ponteiros no worktree dedicado, auditou os diffs, rodou os gates
  e executou git/PR/merge na mesma sessão, sem deixar PR aberta e sem
  tocar nenhum host externo. Reavaliar esta regra quando a janela de
  5h for restabelecida.
- Registro da Frente 21: sessão executada diretamente pelo agente
  principal sob a aprovação exata do operador (contêiner persistente
  nomeado, pacotes aprovados dentro dele, instalação do bridge e
  write set documental), sem subagentes e sem delegar escritas: a
  operação do contêiner no host local, o probe/bissecção, os cenários
  diretos e a tentativa do adapter foram executados diretamente pelo
  agente principal, que também escreveu os documentos, rodou os
  gates e executou git/PR/merge na mesma sessão, sem deixar PR
  aberta. Reavaliar esta regra quando a janela de 5h for
  restabelecida.

### Registro da Frente 90 (inventário de encerramento da Camada 2f + abertura da Camada 2g: conformidade de opções/códigos de saída dos comandos somente leitura)

- Branch: `feat/gub-017-command-output-conformance`; worktree:
  `.Codex/worktrees/feat-gub-017-command-output-conformance`, a partir da
  `main` integrada então vigente (`2b6bdcd`, Frente 89). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock.
- (1) Inventário de encerramento da Camada 2 item f — mapa completo
  arquivo persistido → leitor → suíte de caos dedicada, confirmado por
  leitura de `src/` (explore free) e sondas sobre a CLI compilada:
  `gubern.yaml` (`loadProject`/`readYaml`, `src/cli.ts`) e
  `config/workspaces.yaml` (`loadWorkspaces`) →
  `test/workspace-config-chaos.test.ts` (Frente 87);
  `.gubern/events/ledger.ndjson` (`readEventLedger`, `src/event-ledger.ts`)
  → `test/event-ledger-chaos.test.ts` (83);
  `.gubern/plans/<task>.json` (`src/task-scheduler.ts`) →
  `test/task-plan-chaos.test.ts` (77);
  locks de plano/runner/runtime (`.gubern/plans/.<task>.lock`,
  `runner-locks/`, `runtime-locks/`; varredura de
  `src/recovery-inspection.ts`) → `test/recovery-locks-chaos.test.ts` (84);
  `.gubern/runner-profiles.yaml` (`loadRunnerProfiles`), `gates.yaml`,
  `reviewers.yaml`, `skills.yaml` → `test/catalogs-chaos.test.ts` (86);
  `.gubern/connectors.yaml`, `.gubern/bridge-access.yaml`,
  `config/model-routing.yaml` → `test/remaining-catalogs-chaos.test.ts` (88);
  `.gubern/runs/*.json` → `test/runner-runs-chaos.test.ts` (81);
  `.gubern/gate-checks/*.json` + `reviews/*.json` →
  `test/gate-review-chaos.test.ts` (79);
  `.gubern/reports/*.json` → `test/execution-report-chaos.test.ts` (80);
  `.gubern/runtime-sessions/*.json` → `test/runtime-session-chaos.test.ts`
  (78); `.gubern/worktree-metadata/*.json` →
  `test/worktree-metadata-chaos.test.ts` (82);
  `.gubern/route-reservations/*` → `test/route-budget-chaos.test.ts` (76);
  quatro diretórios de work requests do Context Bridge (`src/local-records.ts`)
  → `test/context-bridge-chaos.test.ts` (72);
  status+lock do supervisor → `test/supervisor-state-chaos.test.ts` (85);
  artefatos publicados do produtor → `test/published-artifacts-chaos.test.ts`
  (89). Nenhuma lacuna nesse escopo (artefatos persistidos de estado e
  configuração do plano de controle). Exclusões reconfirmadas com evidência
  de grep em `src/`: snapshots `discovery/` write-only (somente
  mkdir/open/write/rename + evento em `inspectWorkspace`; nenhum leitor),
  log do supervisor write-only (`SUPERVISOR_LOG_FILE` só em append; o
  leitor de status lê apenas status+lock, pinado na Frente 85),
  `config/autonomy-policy.yaml` e `config/skills-registry.yaml` sem loader
  (zero matches em `src/`; só blueprint/docs) e `events/ledger.ndjson.lock`
  write-only (criado `'wx'`, sem caminho de leitura).
  Leitores fora da enumeração (não são artefato persistido do control
  plane: lêem conteúdo de workspace ou arquivo de entrada do operador, sem
  suíte de caos dedicada): árvore de skill instalada
  (`computeSkillDigest`, `skill verify`), arquivo-proposta de
  `plan decompose --file` e fontes varridas por `workspace inspect|context`.
  Registrados como fronteira/resíduo abaixo, não como lacuna silenciosa.
- (2) Abertura da Camada 2 item g — matriz determinística
  (`test/command-output-conformance.test.ts`, 8 testes) sobre fixture rica
  semeada e fixture fresca sem `.gubern/`, cobrindo comando a comando todos
  os somente leitura com `--output` (28 comandos com `--output json`,
  `workspace validate`, trio bridge + leitores de work request, comandos
  que rejeitam `--output` em qualquer forma e os de mensagem genérica).
  Hipótese do handoff CONFIRMADA por sonda e corrigida: `bridge
  capabilities|metrics` nunca liam `--output` — `--output yaml` retornava
  exit 0, emitia stdout e acrescentava o evento de auditoria da leitura.
  Os demais desvios demonstrados nas sondas, corrigidos no ponto mínimo em
  `src/cli.ts`: (b) `workspace inspect|context` sem whitelist de opções —
  `--output` (e qualquer opção do vocabulário global) era ignorado enquanto
  o comando gravava snapshot/evento; agora `inspect` aceita somente
  `--config` e `context` somente `--config`/`--file`, antes de qualquer
  escrita. (c) `connector list|validate` e `skill verify` chamavam
  `ensureStateInsideProject` (`mkdir`) antes de validar operação/opções —
  vetor inválido criava `.gubern/` e só então falhava; a validação foi
  movida para antes da preparação de estado, preservando o caminho válido.
  (a) `bridge capabilities|metrics` ganharam o mesmo padrão de `bridge
  brief`: whitelist `--config`/`--workspace`/`--output` e `--output`
  somente `json`, antes de carregar estado/autorizar/registrar. Cada vetor
  inválido prova exit não-zero, `stdout` vazio, diagnóstico exato em
  `stderr` e árvore byte-idêntica (hash/modo/`nlink`/tamanho); caminhos
  íntegros provam exit 0 e, para `bridge capabilities|metrics`, saída
  padrão byte-idêntica à de `--output json`. Nenhuma saída válida mudou.
- Controles pinados como resíduos honestos (não corrigidos, por não haver
  efeito fail-closed demonstrável): comandos que rejeitam `--output` em
  qualquer forma inclusive `json` (`plan list|show`, `task show`,
  `review show`, `report show`, `runtime status`, `connector
  list|validate`, `skill verify`) — sempre JSON/texto próprio sem a flag,
  recusam fechado; `ledger summary|freshness|list` aceitam `--output json`
  como no-op válido (saída já era JSON) com valores inválidos recusados.
  `runner doctor` íntegro depende do probe real bwrap/prlimit (classe de
  flake S12/E12/B11, `docs/43` §14.3): a suíte exige o vetor inválido
  sempre e aceita, no caminho íntegro, exit 0 com JSON ou o skip honesto
  do probe com `stdout` vazio — primeira rodada completa falhou só nesse
  probe sob carga paralela (diagnóstico `Sandbox indisponível…`), sem
  relação com a correção; a rodada seguinte foi verde integral.
- Validações: suíte nova isolada 8/8; `npm run check` verde com 1444 testes
  na fase paralela + 40 na serial (1484 no total, 0 falhas, 0 skips;
  baseline pré-frente 1476); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json` do
  `npm install` local removido sem commit. Nenhum teste novo sobe
  sandbox/git reais além do probe já existente do `runner doctor` (fase
  paralela de `scripts/run-tests.mjs` por descoberta automática, sem
  registro).
- Impacto de segurança/autorização e multi-workspace: somente
  endurecimento fail-closed de validação de opções — nenhum grant,
  credencial, rede, provider, `.gubern/` real ou host externo foi lido ou
  gravado; os leitores do Context Bridge seguem exigindo grants exatos por
  workspace/permissão, agora sem registrar evento sob `--output` inválido;
  `workspace inspect|context` não gravam snapshot/evento sob opção não
  prevista. Nenhum acesso cross-workspace novo.
- Orquestração: sessão autônoma da Trilha A — leitura direta do handoff
  (Frente 90 já exatamente definida), estado git/PRs e coord; inventário
  arquivo→leitor→suíte e comando→opções→validação delegado ao `explore`
  free (`deepseek-v4.1-flash-free`) em sessão nova; sondas executadas pelo
  agente principal sobre a CLI compilada (fixtures temporárias) antes de
  qualquer escrita; implementação sequencial no worktree dedicado
  (correções em `src/cli.ts`, suíte nova, ponteiros `docs/11`/`25` e este
  registro), auditoria do diff e gates pelo agente principal. Nenhum
  segredo foi lido ou delegado.
- Riscos residuais: divergência de ergonomia dos comandos que rejeitam
  `--output` em qualquer forma (fail-closed, registrada acima); leitores
  fora da enumeração 2f sem suíte de caos dedicada (árvore de skill,
  arquivo-proposta de `plan decompose`, fontes de `workspace inspect|context`
  — candidatos nomeados na Frente 91); matriz de `--output`/opções dos
  comandos escritores não coberta nesta frente (validação existe por
  handler, matriz própria posterior); probe de sandbox do `runner doctor`
  segue flaky sob carga paralela (classe documentada); condições de
  corrida e artefato coerentemente re-forjado seguem os resíduos das
  Frentes 72–89; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 91 (conformidade HELP/docs↔CLI e códigos de saída remanescentes dos somente leitura + caos offline da árvore de skill instalada)

- Branch: `feat/gub-017-help-exit-conformance`; worktree:
  `.Codex/worktrees/feat-gub-017-help-exit-conformance`, a partir da
  `main` integrada então vigente (`c6cbe22`, Frente 90). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` reivindicado no claim da Trilha A.
- (1) Conformidade HELP↔handlers (`test/help-exit-conformance.test.ts`,
  4 testes): os exemplos do bloco `Example:` do HELP são extraídos do
  próprio texto em tempo de execução, os opcionais entre colchetes são
  expandidos para a flag real e cada linha executável roda, na ordem,
  contra fixture íntegra temporária (quatro workspaces com grants exatos
  do Context Bridge, artefatos do produtor, proposta de decomposição,
  sessão v2 `running` semeada pela API de store, repositório Git real do
  workspace `firmvs`), provando exit 0 com as opções anunciadas aceitas —
  inclusive a cadeia escritora completa do bridge
  (`request`→`review`→`plan`→`comment`→leitores), `worktree create`,
  `report`, `runtime recover`, criação/`decompose --apply`/`revise` de
  planos. Duas exceções nomeadas e contadas no teste: `runtime
  retry|auto-retry` despacham worker e exigem host/fake injetado no
  processo (a aceitação de `--profile`/confirmações segue provada pelas
  suítes dedicadas `runtime-restart`/`runtime-effect-identity`; a matriz
  de opções dos escritores é a Frente 92) e `runner doctor` vale como
  controle gated pelo probe real (exit 0 ou o skip honesto
  `Sandbox indisponível` com `stdout` vazio, padrão da Frente 90).
  Drift de texto demonstrado e corrigido no HELP (`src/cli.ts`), sem
  mudar nenhuma saída válida: `--profile` omitia `runtime auto-retry`;
  `--file` omitia `plan decompose`; `--task` omitia os comandos `route`
  (alvo, não só filtro de histórico); `workspace inspect` se declarava
  `(read-only source scan)` sem mencionar o snapshot/evento de
  descoberta que grava no estado local. Teste dedicado fixa as quatro
  descrições contra os handlers.
- (2) Códigos de saída remanescentes dos somente leitura (mesma suíte):
  matriz de entidade bem-formada mas inexistente (`plan show`,
  `task show`, `review show`, `plan risk`, `integration evaluate`) e de
  pré-condições ausentes (`workspace validate` desconhecido e software
  sem Git, `workspace inspect|context` de workspace desconhecido,
  `route resolve` perfil não catalogado e `--task` sem plano,
  `route budget` sem `--task` e sem reserva) provando exit 1, `stdout`
  vazio, diagnóstico em `stderr` e árvore byte-idêntica. Controle honesto
  pinado: `integration evaluate` sem evidência imprime o veredito JSON
  em `stdout` e só então sai com exit 1, sem escrever — semântica
  existente preservada. Nenhum fail-open novo encontrado neste item.
- (3) Caos offline da árvore de skill (`test/skill-tree-chaos.test.ts`,
  9 testes): symlink de arquivo/diretório interno e da raiz, árvore
  ausente, troca por arquivo, `SKILL.md` ausente, caminhos sensíveis
  (`.env`, `.envrc`, nome com `secret`, diretório `.ssh`), `.git`,
  hard link, FIFO, profundidade excessiva e skill/workspace não
  registrados fecham `skill verify` com exit 1, `stdout` vazio, estado
  byte-idêntico e nenhum evento `skill.integrity.checked` novo.
  Fail-opens demonstrados por sonda sobre a CLI compilada e corrigidos
  no ponto mínimo: (a) `skill verify` chamava
  `ensureStateInsideProject` (mkdir) antes de carregar o registry — em
  projeto fresco sem `.gubern/`, o vetor criava o estado e só então
  falhava; o handler não prepara mais estado (o caminho válido, confere
  ou diverge, já o faz via `recordLocalEvent`); (b) `.envrc` escapava de
  `sensitivePath` e entrava no digest enquanto `.env` é bloqueado —
  `.envrc` entrou em `BLOCKED_BASENAMES` (`src/skill-integrity.ts`).
  Controles pinados como estão: digest divergente registra o evento
  com `matches: false` e emite as linhas em `stdout` antes do exit 1
  (nenhuma divergência passa); diretórios vazios e modos de arquivo
  fora do digest; auditoria best-effort de `recordLocalEvent` (o
  `verify` íntegro pode retornar 0 com aviso se o append ao ledger
  falhar — lacuna de observabilidade do mecanismo compartilhado,
  registrada como resíduo, não corrigida só neste handler).
- Ajuste de tolerância na suíte da Frente 90
  (`test/command-output-conformance.test.ts`): o caminho íntegro do
  `runner doctor` sonda o probe real duas vezes (padrão e
  `--output json`); sob a carga paralela atual a segunda sonda falhou
  fechada em duas rodadas completas (classe S12/B11). A mesma
  tolerância honesta do probe (exit 0 com JSON parseável ou
  `Sandbox indisponível` com `stdout` vazio) passou a valer para as
  duas sondas; o vetor inválido continua exigido sempre, antes do
  probe. Nenhuma afirmação de conformidade foi afrouxada.
- Validações: suítes novas isoladas 13/13; `npm run check` verde com
  1457 testes na fase paralela + 40 na serial (1497 no total, 0 falhas,
  0 skips; baseline pré-frente 1484) após as duas rodadas do flake do
  probe descritas acima; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json`
  do `npm install` local removido sem commit. Nenhum teste novo sobe
  sandbox real além do probe já tratado (`runner doctor`); o Git real
  dos exemplos (`workspace validate`, `worktree create`) segue o padrão
  já exercitado em paralelo por `test/cli.test.ts`, sem registro na
  lista serial de `scripts/run-tests.mjs`.
- Impacto de segurança/autorização e multi-workspace: correções
  fail-closed de ordem de validação e de bloqueio de caminho sensível,
  mais texto do HELP — nenhum grant, credencial, rede, provider,
  `.gubern/` real ou host externo foi lido ou gravado; `skill verify`
  continua metadata-only e sem instalar/executar skills, agora sem
  criar estado sob erro; nenhum acesso cross-workspace novo.
- Orquestração: sessão autônoma da Trilha A — leitura direta do handoff
  (Frente 91 já exatamente definida), estado git/PRs e coord; inventário
  HELP→handlers, caminhos de erro e `computeSkillDigest` delegado ao
  `explore` free (`deepseek-v4.1-flash-free`) em sessão nova; sondas
  executadas pelo agente principal sobre a CLI compilada (fixtures
  temporárias) antes de qualquer escrita; implementação sequencial no
  worktree dedicado (correções em `src/cli.ts`/`src/skill-integrity.ts`,
  duas suítes novas, tolerância na suíte da Frente 90, ponteiros
  `docs/11`/`25` e este registro), auditoria do diff e gates pelo agente
  principal. Nenhum segredo foi lido ou delegado.
- Riscos residuais: exemplos `runtime retry|auto-retry` do HELP não
  executados nesta frente (exigem host injetado; cobertura dedicada
  existente e matriz de escritores na Frente 92); auditoria
  best-effort de `recordLocalEvent` compartilhada por todo o CLI;
  digest sem diretórios vazios/modos; leitores fora da enumeração 2f
  ainda sem caos dedicado (`plan decompose --file` como entrada,
  fontes de `workspace inspect|context`) sem fail-open demonstrado no
  inventário estático; probe de sandbox do `runner doctor` segue
  flaky sob carga paralela (classe documentada); condições de corrida
  e artefato coerentemente re-forjado seguem os resíduos das Frentes
  72–90; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 92 (matriz de conformidade de opções/`--output` e códigos de saída dos comandos escritores locais)

- Branch: `feat/gub-017-writer-option-conformance`; worktree:
  `.Codex/worktrees/feat-gub-017-writer-option-conformance`, a partir da
  `main` integrada então vigente (`f605d68`, Frente 91). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` reivindicado no claim da Trilha A.
- Inventário handler a handler e sondas sobre a CLI compilada antes de
  qualquer escrita: hipóteses registradas nas Frentes 90/91 confirmadas
  ou refutadas com evidência — (i) `makePlan` NÃO tinha whitelist fechada:
  `plan ... --status draft --limit 5 --output json` criava plano+evento
  sob exit 0 ignorando as opções; (ii) `runtime retry|auto-retry`
  validavam `--profile`/confirmações ANTES de ler a sessão (ordem
  fail-closed confirmada), mas DEPOIS de `ensureStateInsideProject`;
  (iii) bridge/route writers já recusavam `--output` inválido/opção
  estranha antes de projeto/autorização (controles pinados).
- Fail-opens demonstrados e corrigidos no ponto mínimo (`src/cli.ts`):
  (a) `task ready|queue|cancel`, `worktree create|remove` e `init` não
  tinham validação alguma de opções — `--output yaml` (ou qualquer opção
  global alheia) era ignorado enquanto transição/worktree/scaffold+
  evento eram gravados sob exit 0; agora conjunto fechado (`--config`
  em task/worktree; `--directory` e zero posicionais em `init`),
  validado antes de preparar o estado. (b) `plan` create ganhou a
  whitelist fechada dos seus 11 campos e as validações puras
  (risco/critérios/orçamento/currency) moveram para antes de
  `ensureStateInsideProject` (`validateNewDependencies` segue depois
  da preparação, pois lista o estado). (c) `gate check`, `runner run`,
  `runtime run|recover|retry|auto-retry` e `runtime supervisor
  start|stop|run` preparavam o estado (mkdir de `.gubern/`) antes de
  validar opções/confirmações/`--profile`/`--interval-ms` — a
  preparação desceu para dentro de cada ramo escritor, após as
  validações; `runtime supervisor status` segue somente leitura sem
  preparar. (d) `review run`: a checagem por contagem foi substituída
  pela whitelist `--config|--reviewer|--report` e
  `--reviewer`/`--report`/formato do Report ID passaram a ser
  validados antes da preparação do estado.
- Suíte nova `test/writer-option-conformance.test.ts` (4 testes):
  projeto fresco sem `.gubern/` (29 vetores: nenhum cria estado),
  `init` sem escrita sob vetor inválido (+ controle válido),
  fixture íntegra com plano semeado e repositório Git (20 vetores com
  snapshot byte-idêntico, entidade ainda `draft`, precedências
  opção/confirmação antes de sessão inexistente e `--output` antes do
  par negado do bridge) e controles válidos (envelope JSON do `plan`
  com as mesmas 12 chaves, textos de `task ready`/`worktree create`/
  `remove` inalterados sob exit 0). Nenhum teste novo sobe sandbox
  real; dispatch segue somente pelos fakes/hosts das suítes existentes.
- Validações: suíte nova isolada 4/4; `npm run check` verde com 1461
  testes na fase paralela + 40 na serial (1501 no total, 0 falhas,
  0 skips; baseline pré-frente 1497); `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes no worktree dedicado;
  `package-lock.json` do `npm install` local removido sem commit.
- Impacto de segurança/autorização e multi-workspace: correções
  fail-closed de ordem de validação e conjuntos fechados de opções —
  nenhum grant, credencial, rede, provider, `.gubern/` real ou host
  externo foi lido ou gravado; nenhuma autorização nova foi concedida
  ou consultada antes das recusas (bridge/route seguem com a ordem
  anterior pinada como controle); nenhum acesso cross-workspace novo.
- Orquestração: sessão autônoma da Trilha A — leitura direta do handoff
  (Frente 92 já exatamente definida), estado git/PRs e coord; inventário
  handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova; sondas executadas pelo
  agente principal sobre a CLI compilada (fixtures temporárias) antes
  de qualquer escrita; implementação sequencial no worktree dedicado
  (correções somente em `src/cli.ts`, suíte nova, ponteiros
  `docs/11`/`25` e este registro), auditoria do diff e gates pelo
  agente principal. Nenhum segredo foi lido ou delegado.
- Riscos residuais: vetor de entidade inexistente após a preparação do
  estado segue criando `.gubern/` em escritores cujo corpo prepara o
  estado antes de ler a entidade (ex.: `report <task>` inexistente) —
  fora da definição de vetor inválido desta frente (opções/`--output`/
  campo obrigatório), pinado como comportamento existente;
  `validateNewDependencies` do `plan` create segue após a preparação;
  auditoria best-effort de `recordLocalEvent` compartilhada por todo o
  CLI (registrada desde a Frente 91); leitores `plan decompose --file`
  e fontes de `workspace inspect|context` seguem sem caos dedicado
  (sem fail-open demonstrado); probe de sandbox do `runner doctor`
  segue flaky sob carga paralela (classe documentada); condições de
  corrida e artefato coerentemente re-forjado seguem os resíduos das
  Frentes 72–91; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 93 (ergonomia e observabilidade da CLI local: `status` composto e `--output json` no connector, GUB-017)

- Branch: `feat/gub-017-cli-ergonomics-observability`; worktree:
  `.Codex/worktrees/feat-gub-017-cli-ergonomics-observability`, a partir da
  `main` integrada então vigente (`53cedce`, Frente 92). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` e `src/connector-registry.ts` reivindicados no claim da
  Trilha A.
- Inventário handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova e sondas sobre a CLI
  compilada (projetos fresco e rico em diretório temporário) antes de
  qualquer escrita: (i) não existia visão única somente leitura —
  `doctor` não cobre ledger/gaps/custo, `alerts` exige `--stale-after` e
  relê sessões de runtime além da inspeção, e `ledger gaps|freshness` e
  `runtime cost` cada um relê fontes sobrepostas; (ii) `connector
  list|validate` eram os únicos leitores estruturados somente em texto e
  o caminho válido criava `.gubern/` via `ensureStateInsideProject` antes
  de o loader falhar por catálogo ausente (demonstrado em projeto
  fresco); (iii) os comandos já-JSON que rejeitam `--output`
  (`plan list|show`, `task show`, `review show`, `report show`,
  `runtime status`) seguem pinados como controle das Frentes 75/90 —
  divergência cosmética sem lacuna demonstrada, não alterados.
- Entrega em `src/cli.ts`: (a) novo comando de topo `gubern status
  --stale-after <s> [--output json]`, somente leitura, que valida opções
  fechadas e limiar antes de ler, usa `assertStateInsideProjectReadOnly`
  e lê cada fonte existente uma única vez — registry/workspaces como o
  `doctor`, uma inspeção de recuperação cujas sessões são reusadas (sem
  a segunda leitura de sessões que `alerts` faz), planos, ledger
  verificado e sessões — compondo os mesmos avaliadores puros de
  `ledger gaps`, `ledger freshness`, `alerts` e `runtime cost`, mais
  contadores de tarefas por status e o resumo/head do ledger já
  verificados; achados são exit 0, opção ou fonte inválida falha fechado
  sem stdout parcial (tudo é computado antes de imprimir), projeto sem
  estado relata zeros com `state_present: false`, JSON com
  `read_only: true` e custo herdado do relatório de origem
  (`unverified`, nunca billing oficial); nenhum evento, transição ou
  lock é criado/alterado/removido. (b) `connector list|validate` com
  conjunto fechado `--config`/`--output`, mensagem própria por operação,
  assertiva somente leitura no lugar de `ensureStateInsideProject` e
  projeção JSON aditiva dos mesmos valores (`connectors[]` /
  `entries`, `read_only: true`); texto padrão byte-idêntico nos caminhos
  íntegros. Em `src/connector-registry.ts`: diretório de estado ausente
  devolve o mesmo diagnóstico amigável de catálogo ausente, nunca o
  ENOENT cru do `realpath` (o loader agora é alcançável sem o antigo
  `mkdir` prévio do handler).
- Suíte nova `test/cli-ergonomics-observability.test.ts` (6 testes):
  `status` fresco com zeros exatos (chaves JSON fechadas, `by_status`
  com os 8 estados, nenhuma criação de estado), matriz de vetor
  inválido do `status` em projeto fresco (exit não-zero, `stdout` vazio,
  árvore byte-idêntica), `status` rico com valores conferidos contra os
  comandos irmãos (`ledger gaps`, `runtime cost`, `ledger summary`,
  `alerts` salvo `evaluated_at`, `doctor`), fonte corrompida (ledger e
  plano) fechando sem stdout parcial, connector com texto byte-idêntico
  ao contrato anterior (strings capturadas da CLI pré-edição), JSON
  aditivo, catálogo vazio e projeto fresco sem criar estado. A matriz
  da Frente 90 (`test/command-output-conformance.test.ts`) foi
  atualizada: connector entra em `JSON_SUPPORTED`, sai de
  `OUTPUT_REJECTED` e o vetor fresco passa a esperar o diagnóstico do
  loader sem criação de estado. Exemplos `status` e `connector` foram
  acrescentados ao HELP e são executados pela suíte da Frente 91;
  `README.md` (vocabulário e prosa), `docs/11` (GUB-017) e `docs/25`
  (GUB-017/GUB-012) atualizados como ponteiros.
- Validações: suítes focadas (`cli-ergonomics-observability`,
  `command-output-conformance`, `help-exit-conformance`,
  `contract-conformance`) 28/28; `npm run check` verde com 1467 testes
  na fase paralela + 40 na serial (1507 no total, 0 falhas, 0 skips;
  baseline pré-frente 1501); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json`
  do `npm install` local removido sem commit.
- Impacto de segurança/autorização e multi-workspace: entrega somente
  leitura sobre o estado do projeto configurado, exatamente como
  `doctor`/`alerts`/`ledger gaps`/`runtime cost`; nenhum grant,
  credencial, rede, provider, evento ou host externo foi usado ou
  criado; nenhum filtro de workspace foi adicionado e nenhum acesso
  cross-workspace novo existe (o `status` não resolve raízes de
  workspace além do `stat` já feito pelo `doctor`). O custo composto é
  o relatório `worker_reported`/`unverified` de origem, sem nenhuma
  verificação nova de preço ou billing.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff (Frente 93 já exatamente definida), estado git/PRs e coord;
  inventário delegado ao `explore` free em sessão nova, sem leitura de
  segredos; sondas e implementação sequenciais do agente principal no
  worktree dedicado (duas correções mínimas em `src/cli.ts`, uma no
  loader do connector, suíte nova, atualização da matriz da Frente 90
  e ponteiros), auditoria do diff e gates pelo agente principal.
- Riscos residuais: `alerts` segue relendo sessões além da inspeção
  (o `status` não corrige o comando irmão, apenas não repete o
  padrão); `alerts.evaluated_at` embutido no JSON composto é o
  instante da composição, como no comando de origem; leitores
  `plan decompose --file` e fontes de `workspace inspect|context`
  seguem sem caos dedicado (definidos como Frente 94); o vetor de
  entidade inexistente após a preparação do estado em escritores
  segue o comportamento pinado da Frente 92; condições de corrida e
  artefato coerentemente re-forjado seguem os resíduos das Frentes
  72–92; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 94 (caos offline dos leitores `plan decompose --file` e das fontes de `workspace inspect|context`, GUB-004/GUB-015/GUB-017)

- Branch: `feat/gub-017-decompose-workspace-chaos`; worktree:
  `.Codex/worktrees/feat-gub-017-decompose-workspace-chaos`, a partir da
  `main` integrada então vigente (`d627256`, Frente 93). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` não foi alterado.
- Inventário handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova e sondas sobre a CLI
  compilada (projeto/workspace temporários) antes de qualquer escrita:
  mapa fonte→leitor→escrita-só-no-válido dos dois leitores refeito sem
  presumir a cobertura das Frentes 72–93. Ordem confirmada nos handlers:
  opções fechadas antes de ler, descoberta/leitura completa antes de
  snapshot/evento/stdout, e nenhum estado criado pelo `plan decompose`
  sem `--apply`.
- Fail-opens demonstrados por sonda e corrigidos nos donos:
  `src/plan-decomposition.ts` — o loader aceitava (exit 0, com
  emissão) proposta com chave JSON duplicada no topo ou no `budget`,
  proposta com byte UTF-8 inválido dentro de string (decodificação com
  substituição silenciosa) e não reconferia o tamanho lido contra o
  `stat` do handle; agora lê bytes, exige `byteLength` igual ao
  `stat`, decodifica com `TextDecoder` fatal e re-parseia com
  `uniqueKeys: true` do YAML após o `JSON.parse` (padrão do loader de
  artefatos do Context Bridge, Frente 89), recusando fechado.
  `src/workspace-discovery.ts` — fonte não-UTF-8 entrava no inventário
  (o contexto jamais a leria de volta) e agora é classificada
  `skipped_unsupported`; arquivo ilegível (leitura) e subdiretório
  ilegível (varredura) eram engolidos com `truncated: false` e agora
  marcam `truncated: true` (contrato de `docs/14`: degradar relatando,
  como os demais limites — nunca inventário completo silencioso);
  `MAX_CANDIDATES` só era checado na entrada de cada diretoria e uma
  única diretoria com 10.050 candidatos terminava com
  `candidate_files: 10052` e `truncated: false` — o laço agora para ao
  exceder o teto e marca truncamento; crescimento entre `stat` e
  leitura vira `skipped_unsupported` + `truncated` (corrida, sem prova
  determinística offline — resíduo registrado).
- Controles pinados como comportamento por desenho, não corrigidos:
  modo do arquivo de proposta (`0644` de entrada do operador; só
  regular/não-symlink/`nlink=1`/teto//raiz são contrato do leitor);
  hardlink dentro da árvore do workspace legível em discovery e
  context (árvore do próprio operador delimitada pela raiz, conteúdo
  re-vinculado por SHA-256 no contexto — distinto dos artefatos de
  estado `nlink=1` das Frentes 72–93); `workspace context` valida a
  seleção só após rodar a descoberta inteira (sem escrita nesse
  caminho — resíduo de ordem); corrida `realpath`→`open` no discovery
  sem reconferência de inode (resíduo); falha de evento via
  `recordLocalEvent` best-effort segue aviso em `stderr` com exit 0
  (padrão compartilhado de escritores desde a Frente 91).
  `src/workspace-context.ts` já era estrito (UTF-8 fatal, SHA/tamanho
  pós-leitura, inode antes/depois) e não foi alterado.
- Suíte nova `test/plan-decompose-workspace-chaos.test.ts` (24
  testes): 11 vetores no loader da proposta via CLI (chave duplicada
  no topo e no `budget`, UTF-8 inválido, truncado, vazio, hardlink,
  symlink, oversize, campo extra, dependência desconhecida, 101
  passos) com exit não-zero, `stdout` vazio e árvore byte-idêntica,
  mais ausente/fora-da-raiz e o mesmo vetor duplicado sob `--apply`
  (nenhum plano/estado criado); discovery com fonte não-UTF-8 fora do
  inventário sem vazar sentinela, ilegível/subdiretório ilegível
  truncados (skip honesto sob uid 0), 10.050 candidatos em uma
  diretoria parados no teto com truncamento, controles de hardlink/
  arquivo grande/symlink de diretório e raiz não-diretório recusando
  sem estado; contexto saudável com evento e seleção inválida
  (não-UTF-8, duplicada, fora do inventário, >64 KiB, ausência de
  `--file`) recusando sem estado, e hardlink na árvore pinado como
  controle. Ponteiros em `docs/11` (GUB-004/GUB-015/GUB-017) e
  `docs/25` (GUB-004/GUB-015/GUB-017) atualizados como cláusulas.
- Validações: suítes focadas (`plan-decompose-workspace-chaos` 24/24;
  `plan-decomposition` + `cli` 106/106); `npm run check` verde com
  1491 testes na fase paralela + 40 na serial (1531 no total, 0
  falhas, 0 skips; baseline pré-frente 1507);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes
  no worktree dedicado; `package-lock.json` do `npm install` local
  removido sem commit.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhum grant, credencial, rede ou provider;
  as correções apenas fecham leituras locais antes ambíguas ou
  silenciosas sobre o próprio projeto/workspace configurado. A
  seleção por `--file` segue exigindo presença no inventário da
  descoberta fresca, e arquivo não-UTF-8 nem chega ao inventário.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff (Frente 94 já exatamente definida), estado git/PRs e coord;
  inventário delegado ao `explore` free em sessão nova, sem leitura de
  segredos; sondas e implementação sequenciais do agente principal no
  worktree dedicado (duas correções mínimas nos módulos donos, suíte
  nova e ponteiros), auditoria do diff e gates pelo agente principal.
- Riscos residuais: corridas stat→leitura e `realpath`→`open` sem
  prova determinística seguem resíduos pinados (com reconferência de
  tamanho pós-leitura adicionada nos dois donos); artefato
  coerentemente re-forjado segue indistinguível por desenho local;
  ordem de validação do contexto (descoberta completa antes da
  seleção) e o `recordLocalEvent` best-effort seguem pinados;
  escritores que preparam `.gubern/` antes de recusar entidade
  inexistente seguem o resíduo nomeado nas Frentes 92/93 (definido
  como Frente 95); frentes gated seguem pendentes de aprovação
  própria.

### Registro da Frente 95 (nenhum escritor local cria estado sob entidade inexistente ou pré-condição ausente, GUB-017)

- Branch: `feat/gub-017-writers-no-state-on-missing-entity`; worktree:
  `.Codex/worktrees/feat-gub-017-writers-no-state-on-missing-entity`, a
  partir da `main` integrada então vigente (`3951b54`, Frente 94).
  Nenhum `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`,
  `docs/25` e este handoff somente no fechamento sob rebase + merge
  lock.
- Inventário handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova e sondas sobre a CLI
  compilada em projeto fresco temporário (sem `.gubern/`) antes de
  qualquer escrita: mapa vetor→preparação→recusa refeito sem presumir
  a cobertura das Frentes 90–94. Quinze vetores bem-formados com
  entidade inexistente (e IDs malformados) criavam `.gubern/` antes de
  recusar: `runner run`, `gate check`, `report <task>`,
  `review run --report`, `task ready|queue|cancel`,
  `worktree create|remove`, `runtime run|recover|retry|auto-retry`
  (inclusive `recover` com confirmação inválida),
  `runtime supervisor stop`, `bridge capabilities|metrics`
  (produtor/consumidor inexistente) e `plan` create com
  `--depends-on` inexistente.
- Correções mínimas somente em `src/cli.ts`: novo helper
  `readRuntimeSessionRecordOrMissing` (ENOENT de estado ausente vira o
  mesmo diagnóstico `Runtime Session não encontrada`; formato
  inválido e demais erros propagam como antes) e reordenação
  validar-antes-de-preparar em cada handler demonstrado —
  `runner run`/`gate check` após plano+fila elegível (o catálogo de
  gates é lido em seguida, como antes), `report` após o plano,
  `review run` após tarefa/reviewer/perfil/relatório,
  `task ready|queue|cancel` com `getTaskPlan` (mesmo leitor da
  transição) antes da preparação, `worktree create|remove` após
  `loadTaskPlan`+workspace, `runtime run` após `prepareRuntimeStart`,
  `retry`/`auto-retry` após sessão+preparo, `recover` com confirmação
  e sessão validadas antes (`recoverRuntimeSession` revalida ambos ao
  gravar; precedência confirmação>entidade preservada),
  `supervisor stop` recusando sem estado com o mesmo diagnóstico de
  `requestSupervisorStop` (com estado, a preparação é no-op e os
  diagnósticos originais permanecem), `capabilities|metrics` sem a
  preparação prematura (permanece a pós-leitura para o evento de
  auditoria) e `plan` create com `validateNewDependencies` antes da
  preparação. Nenhum comando, flag ou formato novo; caminhos válidos
  byte-idênticos (a preparação só é alcançada com estado já existente,
  onde é no-op; as suítes próprias dos handlers seguem verdes sem
  alteração).
- Diagnósticos alterados somente nos vetores frescos corrigidos:
  `gate check` sem tarefa agora responde `Plano não encontrado`
  (antes o erro de registry, artefato da preparação prematura) e
  `task ready|queue|cancel` agora responde `Plano não encontrado`
  (antes o ENOENT cru do lock em `plans/`); todas as demais mensagens
  dos vetores sondados são idênticas às anteriores, inclusive
  `supervisor stop` e `recover`.
- Controles pinados sem alteração de código: `bridge
  request|request-review|request-comment|request-plan` em projeto
  fresco (grant/workspace negam antes de qualquer preparação; com
  grant válido o estado já existe por definição, logo nenhuma
  criação é observável), `route release|consume`, `plan revise`,
  `skill verify`, `plan` create com workspace inexistente e
  `workspace inspect|context` inexistente; `init` e
  `runtime supervisor start|run` são criação legítima por desenho
  (`start` válido cria o estado para o loop; havendo supervisor vivo,
  o estado já existe). O `recordLocalEvent` best-effort segue resíduo
  compartilhado fora do escopo, conforme a decisão de entrada (3) da
  frente.
- Suíte nova `test/writer-missing-entity-conformance.test.ts`
  (3 testes): 24 vetores frescos corrigidos (entidade inexistente e
  IDs malformados) e 11 controles frescos já fechados, todos com exit
  não-zero, `stdout` vazio, árvore byte-idêntica e `.gubern/` ausente;
  fixture íntegra com controles válidos (`plan` create, dependência
  existente, `task ready`, `worktree create|remove` criam estado como
  antes) e ausentes sobre estado existente sem mutação. Ponteiros em
  `docs/11` (GUB-017) e `docs/25` (GUB-017) atualizados como
  cláusulas.
- Validações: suíte focada 3/3; relacionadas (`cli` + Frentes 90/92 +
  recovery + supervisor) 148/148; `npm run check` verde com 1494
  testes na fase paralela + 40 na serial (1534 no total, 0 falhas,
  0 skips; baseline pré-frente 1531);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes
  no worktree dedicado; `package-lock.json` do `npm install` local
  removido sem commit.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhum grant, credencial, rede ou provider;
  apenas a ordem de validação local antes da preparação de estado,
  com os mesmos leitores e diagnósticos nos caminhos alcançáveis.
  Nenhum isolamento entre workspaces foi alterado.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff (Frente 95 já exatamente definida), estado git/PRs e coord;
  inventário delegado ao `explore` free em sessão nova, sem leitura
  de segredos; sondas e implementação sequenciais do agente principal
  no worktree dedicado, auditoria do diff e gates pelo principal.
- Riscos residuais: pré-leituras duplicadas em `recover`/`retry`/
  `auto-retry` (padrão já existente de revalidação no ponto de
  escrita); `supervisor start` mantém a preparação antes das
  checagens de instância/executável (criação legítima; com supervisor
  vivo o estado já existe); `bridge request-review` mantém a
  preparação após o grant e antes da existência do pedido —
  inalcançável sem estado porque o grant vive no estado, pinado como
  controle fresco; `recordLocalEvent` best-effort inalterado;
  frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 96 (seleção de `workspace context` validada antes da descoberta e reconferência de inode no discovery, GUB-015/GUB-017)

- Branch: `feat/gub-017-workspace-discovery-residuals`; worktree:
  `.Codex/worktrees/feat-gub-017-workspace-discovery-residuals`, a partir
  da `main` integrada então vigente (`a740f3a`, Frente 95). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`,
  `docs/25`, este handoff e `src/cli.ts` somente sob claim da Trilha A e
  fechamento sob rebase + merge lock.
- Sondas primeiro, sobre fixture temporária, antes de qualquer escrita
  de produção: (1) com a raiz do workspace ilegível (chmod 000), uma
  seleção sem `--file` recusava com o `EACCES` do `scandir` da
  descoberta em vez do diagnóstico de forma — a varredura completa
  precedia qualquer validação da seleção; (2) com escritor concorrente
  reescrevendo o arquivo-alvo in-place, o inventário registrou em 1 de
  4 execuções o instante do truncate (arquivo de 0 bytes, SHA-256 da
  string vazia) — a corrida `realpath`→`open` lia sem reconferir
  dev/ino no handle aberto, único loader sem a reconferência dos demais.
- Correções mínimas nos dois donos: `validateWorkspaceContextSelectionShape`
  exportada de `src/workspace-context.ts` (ausência de `--file`, >10,
  duplicado e `validateRelativePath` por item, mesmos diagnósticos
  existentes), chamada em `retrieveWorkspace` logo após
  `resolveWorkspace` e antes de `discoverWorkspace`, e no topo de
  `retrieveWorkspaceContext` (pertencimento ao inventário e teto de
  64 KiB seguem exigindo a descoberta fresca, por desenho; precedência
  entre causas múltiplas passa a ser forma antes de inventário, com
  mensagens idênticas); no discovery, `lstat` pré-abertura vinculado ao
  handle (dev/ino/nlink/tamanho), `realpath` pós-abertura reconferido
  contra o prévio e stat pós-leitura (dev/ino/nlink/tamanho/mtime/ctime)
  — drift degrada para `skipped_unsupported` + `truncated: true`,
  symlink segue `skipped_symlinks` e hardlink dentro da árvore segue
  controle por desenho (só a igualdade antes×handle é conferida, nunca
  nlink=1). Nenhum comando, flag, formato ou chave de saída novo;
  caminhos válidos e truncamentos honestos byte-idênticos (suítes
  próprias verdes sem alteração).
- Testes novos na suíte da Frente 94
  (`test/plan-decompose-workspace-chaos.test.ts`, +2): 10 vetores de
  forma sob raiz ilegível recusando com o diagnóstico de forma, sem
  stdout e sem criar `.gubern/` (prova de ordem: descoberta falharia
  antes), com controle válido ao restaurar a raiz; e invariante de
  corrida com troca atômica por rename concorrente em 12 rodadas (o
  inventário vincula A/B coerentes ou degrada ausente + truncado).
  Resíduo honesto: escrita in-place que pousa inteiramente depois do
  stat pós-leitura ainda apresenta os bytes coerentes anteriores — o
  instante vazio entre truncate e write é um estado coerente do
  próprio arquivo; sem inventário prévio não há baseline para o
  discovery como há no contexto (SHA-256). A primeira sonda commitada
  (in-place) falhou sob carga paralela exatamente nessa janela e foi
  substituída pela sonda rename-swap, cuja invariante é sólida;
  estável em 5/5 execuções isoladas e no gate completo.
- Ponteiros em `docs/11` (GUB-017), `docs/25` (GUB-015 e GUB-017).
- Validações: suíte focada 26/26 (baseline 24/24); relacionadas
  (`cli` + `workspace-config-chaos`) 179/179; `npm run check` verde
  com 1496 testes na fase paralela + 40 na serial (1536 no total,
  0 falhas, 0 skips); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json`
  do `npm install` local removido sem commit.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhum grant, credencial, rede ou provider;
  apenas ordem de validação local antes da varredura e reconferência
  de identidade do arquivo aberto na própria árvore do workspace.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff (Frente 96 já exatamente definida), estado git/PRs e coord;
  sondas e implementação sequenciais do agente principal no worktree
  dedicado, sem subagentes pagos e sem leitura de segredos.
- Riscos residuais: janela TOCTOU final inerente a ler a árvore viva
  do operador (acima); pré-validações duplicadas de forma na CLI e em
  `retrieveWorkspaceContext` (mesma função exportada, diagnósticos
  idênticos); frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 97 (reverificação item a item dos elegíveis locais das Camadas 1/2, GUB-004/GUB-009/GUB-010/GUB-011/GUB-014/GUB-015/GUB-017)

- Branch: `feat/gub-017-local-layers-reverification`; worktree:
  `.Codex/worktrees/feat-gub-017-local-layers-reverification`, a partir
  da `main` integrada então vigente (`3fb8ba5`, Frente 96). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`,
  `docs/25` e este handoff somente no fechamento sob rebase + merge
  lock. Nenhum `src/` alterado: nenhuma lacuna local demonstrável sob
  os contratos vigentes exigiu correção (ver sondas abaixo).
- Método: inventário primeiro sobre `docs/11`/`docs/25` vigentes, sem
  presumir a cobertura das frentes anteriores; cada item classificado
  com evidência citada; lacuna local só seria corrigida onde sonda a
  demonstrasse, no dono mínimo. Tudo sobre cópias temporárias, nunca
  estado real; itens gated/externos registrados como tal, nunca
  simulados; nenhum comando, flag ou formato novo.
- Inventário da Camada 1:
  - 1a/GUB-004: decomposição estruturada + materialização `--apply`
    entregue-local (`src/plan-decomposition.ts`;
    `test/plan-decomposition.test.ts`; caos da Frente 94); análise de
    risco entregue (`plan risk`; `test/cli.test.ts`); DAG e revisão
    validados entregues (`plan dag`/`plan revise`;
    `test/task-plan-chaos.test.ts`, Frente 77); routing lógico offline
    entregue via GUB-014. Decomposição automática de texto livre:
    **gated** (dependeria de provider; declarada fora de escopo em
    `docs/11` GUB-004 e nunca simulada no código vigente).
  - 1b/GUB-017: lacunas legadas auditáveis entregue (`ledger gaps`;
    `test/audit-gaps.test.ts`); custo rotulado entregue (`runtime cost`
    com `unverified`; `test/runtime-cost-report.test.ts`); correlação
    local entregue (`ledger trace`; `test/ledger-trace.test.ts`);
    alertas operacionais locais entregue (`alerts`;
    `test/operational-alerts.test.ts`). Tracing distribuído e
    produtores externos autenticados: **externo** (`docs/11` GUB-017).
  - 1c/GUB-014: resolução determinística de capabilities entregue
    (`route resolve`; `test/route-resolution.test.ts`); reserva/
    baixa/consumo/projeção locais entregues (`route
    reserve|release|consume|budget`; `test/route-budget-reservation.test.ts`,
    caos da Frente 76 e pinos novos da Frente 97). Quota oficial, teto
    efetivo com preços e fallback executado: **gated** (`docs/11` GUB-014).
  - 1d/GUB-009/GUB-010/GUB-011: bloqueio determinístico local entregue
    (`integration evaluate` sobre a evidência mais nova, nunca
    autorizando integração; `test/integration-evaluation.test.ts`);
    integridade local de skills entregue (`skill verify`; caos da
    árvore da Frente 91); registros auditáveis de gates/reviews
    entregues (caos da Frente 79). Worker reviewer auditado e
    identidade autenticada: **externo/gated** (limites em `docs/25`);
    proveniência assinada, revisão semântica e instalação de skills:
    **externo/gated** (`docs/11` GUB-011); merge/integração formal
    automática: **gated** (`docs/25`: "Integração Git e transição
    formal | Pendente").
  - 1e/GUB-015: contratos, validação fail-closed e fluxo local de
    summaries/briefs/work requests com isolamento por par entregue
    (`context-bridge*.test.ts`; caos das Frentes 72/88/89). Gateway
    multiusuário autenticado: **externo** (`docs/11` GUB-015).
- Inventário dos demais pendentes declarados em `docs/11`/`docs/25`
  (fora das Camadas, classificados para não deixar implícito):
  GUB-002 fontes/remessas remotas **externo**; GUB-005
  reconnect/dispatch distribuído **gated** (depende de GUB-008/GUB-016);
  GUB-008 **PENDENTE DE APROVAÇÃO HUMANA** na Trilha A (Fatia 8 ativa
  na Trilha B, não tocada por esta frente); GUB-012 vault/OAuth/MCP/
  persistência/CLI **PENDENTE DE APROVAÇÃO HUMANA** (só a Fatia 1 em
  memória está entregue); GUB-013 integração CLI/vault **PENDENTE DE
  APROVAÇÃO HUMANA** (só o motor da Fatia 1 está entregue); GUB-016
  **PENDENTE DE APROVAÇÃO HUMANA**; fase 2 P1–P10 e Portão P8 já
  executados pela Trilha B somente no contêiner persistente nomeado
  com aprovações humanas exatas (`docs/45`/`docs/46`) — perfis reais
  fora desse arranjo seguem somente-manuais, sem nova alegação;
  promoção do v2 **PENDENTE DE APROVAÇÃO HUMANA**; GUB-018–GUB-025 são
  épicos de produto sem fatia local elegível definida em `docs/11`/
  `docs/25` — fora do escopo elegível das Camadas 1/2, não lacuna local.
- Inventário da Camada 2: 2f (caos/recuperação offline) entregue —
  suítes das Frentes 72, 76–89, 91 (árvore de skill), 94 e 96, mapa
  arquivo→leitor→suíte da Frente 90, exclusões write-only/sem-leitor
  reconfirmadas por grep nesta frente (`discovery/` snapshots e log do
  supervisor sem leitor; `config/autonomy-policy.yaml` e
  `config/skills-registry.yaml` sem loader em `src/`). 2g (conformidade
  estrita contracts/docs/src) entregue — `test/contract-conformance.test.ts`
  (17 schemas, HELP↔dispatch dinâmico), Frentes 90/92/95 (matrizes de
  opções e de entidade ausente) e 91 (HELP/exit codes), mais os pinos da
  Frente 97. 2h (ergonomia/observabilidade) entregue — `gubern status`
  composto e `--output json` de `connector list|validate` (Frente 93,
  `test/cli-ergonomics-observability.test.ts`) e projeções JSON dos
  diagnósticos (Frentes 74/75).
- Sondas executadas sobre a CLI compilada (cópias temporárias), fixadas
  como suíte determinística nova `test/local-layers-reverification.test.ts`
  (5 testes): (1) 12 vetores de entidade/pré-condição ausente não
  cobertos pelas matrizes anteriores — `integration evaluate`
  (fake/bogus), `route reserve|budget` (fake, `--output yaml`), leitores
  bridge `request-comments|request-decision|request-plan-link`,
  `ledger trace` sem/duplicada `--correlation`, `alerts` sem
  `--stale-after`, `status` sem valor — todos exit 1, `stdout` vazio,
  árvore byte-idêntica e nenhum `.gubern/` criado; (2) irmão corrompido
  em `plans/`: `plan revise`, `task ready` e `plan list` recusam sem
  escrever (escritores de grafo validam a listagem inteira);
  `integration evaluate` emite apenas o veredito incompleto do plano
  endereçado (nunca autoriza integração) sem escrever; `status` e
  `integration evaluate` recusam fechados sob `gate-checks/garbage.json`
  de outra tarefa; (3) rota: replay idempotente da reserva no caminho
  válido, `--max-cost` revisado via `plan revise` faz a nova reserva
  divergente recusar fechada sem escrita (fingerprint), a projeção
  segue sem resolução fresca e `unverified`, e reserva truncada fecha
  `route reserve|consume|release|budget`; (4) **resíduo honesto por
  desenho**: `worktree create` lê somente o plano endereçado e conclui
  com o irmão truncado — o artefato criado (metadata/branch/worktree)
  é só do par endereçado, nada do irmão é exposto (`worktree list` não
  o cita) nem escondido (`plan list` segue recusando até o reparo);
  não há contrato de validação do grafo inteiro para este comando, ao
  contrário dos escritores de grafo do item (2) — pinado como controle,
  sem correção; (5) exemplos YAML versionados (`gates`, `reviewers`,
  `skills`, `connectors`) carregam exit 0 nos leitores locais;
  `runner-profiles.example.yaml` é parseado sempre e só lista onde o
  `/usr/bin/npm` declarado existe no host (ausente em `/usr/bin` nos
  runners de CI — recusa de existência, não drift de forma, pinada com
  asserção ciente do host após a primeira rodada de CI da PR #136);
  `context-bridge-access.example.yaml` é parseado (a recusa é de grant,
  não de forma); `runtime-worker-profile.example.yaml` recusa só por
  executável não instalado, exatamente a pré-condição que o próprio
  exemplo declara.
- Decisão: nenhuma correção de `src/` — nenhuma lacuna local foi
  demonstrada sob os contratos vigentes; a frente fecha com o
  inventário e os pinos acima provando o esgotamento dos elegíveis
  locais das Camadas 1/2, sem inventar escopo gated.
- Ponteiros em `docs/11` (GUB-017) e `docs/25` (GUB-017).
- Validações: suíte nova 5/5; relacionadas (`writer-missing-entity` +
  `cli-ergonomics-observability` + `route-budget-chaos` +
  `task-plan-chaos`) 92/92; `npm run check` verde com 1501 testes na
  fase paralela + 40 na serial (1541 no total, 0 falhas, 0 skips);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado; `package-lock.json` do `npm install` local removido
  sem commit.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhum grant, credencial, rede ou provider;
  apenas leitura de inventário e testes sobre cópias temporárias.
  Nenhum gate humano foi aprovado, removido ou alterado: GUB-012,
  GUB-008 (Trilha A), GUB-016, integração CLI/vault do GUB-013, fase 2
  em perfis reais e promoção do v2 permanecem **PENDENTE DE APROVAÇÃO
  HUMANA**, cada um em frente própria.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff, estado git/PRs e coord; sondas e suíte sequenciais do agente
  principal no worktree dedicado, sem subagentes pagos e sem leitura de
  segredos.
- Riscos residuais: o inventário cobre os itens declarados em
  `docs/11`/`docs/25` e as sondas registradas; comportamento novo fora
  dessas superfícies exigirá novas sondas. Resíduo do item (4) acima
  permanece por desenho. Comportamentos semanticamente válidos
  re-forjados seguem indistinguíveis para os leitores locais (já
  documentado nas frentes de caos).

## Trilha B — GUB-013 Fatia 1: motor local do Authorization Gateway (2026-12-15)

- **Entrega:** Fatia 1 aprovada explicitamente pelo operador em risco L4, implementada na
  branch `feat/human-gub013-authz-gateway-core`, worktree
  `.Codex/worktrees/human-gub013-authz-gateway-core`; commit de implementação rebaseado
  `03a0150`. O contrato `contracts/authorization-gateway.schema.json`, o motor
  `src/authorization-gateway.ts` e a suíte `test/authorization-gateway.test.ts` implementam
  `docs/44` §§3–5 e ADR-0035 sem integração com CLI, vault, OAuth, rede ou hosts externos.
- **Decisão e segurança:** `AuthorizationGateway.authorize(input)` é o ponto único
  fail-closed. Os domínios `tenant`, `product_master` e `gubern_owner` não são
  intercambiáveis; Dialogix/FIRMVS, tenant, identidade, workspace, departamento, conexão,
  issuer, audience, resource, grant e política têm binding exato. Roles ADMIN/CEO e Context
  Bridge não são bypass. A política reduz scopes amplos por leitura/escrita, ferramenta e
  finalidade. Regras ambíguas, ferramentas genéricas de SQL/shell remoto/proxy administrativo,
  auto-elevação, alteração da própria política e downgrade dos pisos L3/L4 são negados.
- **Aprovação e auditoria:** L3/L4 usam SHA-256 sobre JSON canônico e hash vinculado a
  requisição, payload, política, grant, recurso, aprovador, validade, contexto e idempotency
  key. Somente allows são cacheados; revogação e expiração invalidam explicitamente o cache.
  A trilha sequencial é append-only e imutável em memória, sem payload ou segredos. Somente
  `secret_ref` opaco é aceito. Não se alega persistência da trilha, autenticação real da
  pessoa aprovadora nem validação pelo destino externo nessa fatia.
- **Validações:** `npm run check` verde (incluindo os 24 testes focados do gateway; os probes
  preexistentes S12/E12/B11 podem apenas fazer o skip honesto já documentado em `docs/43`
  §14.3), `bash ./scripts/validate-blueprint.sh` verde e `git diff --check` limpo. O blueprint
  passa a exigir contrato, motor e teste do gateway.
- **Impacto multi-workspace/autorização:** nenhum estado de `.gubern/`, credencial, grant real
  ou dado de cliente foi lido ou gravado; nenhum workspace ganha acesso implícito a outro.
  `GUB-013` permanece **parcial** até integração CLI/vault. `GUB-008`, `GUB-012`, `GUB-016`,
  promoção do v2 e fase 2 não foram alterados; `src/cli.ts` e `test/cli.test.ts` ficaram intactos.
- **Próxima frente exatamente definida (não autorizada nesta entrega):** desenho da Fatia 2
  de integração CLI/vault de `GUB-013`, somente documental e condicionado a nova aprovação L4
  exata. Partir do motor da Fatia 1 já integrado e da CLI vigente; fixar a fronteira entre
  decisão e execução, autenticação da pessoa aprovadora, persistência append-only da auditoria,
  formato real de `secret_ref`/grant e invalidação entre processos, sem emitir grants nem ativar
  OAuth/rede. Write set do desenho: `docs/44-authorization-gateway-design.md`,
  `docs/adr/ADR-0035-authorization-gateway.md` e os ponteiros `docs/11`, `docs/25`, `docs/34`;
  não editar `src/cli.ts`, `test/cli.test.ts`, vault, GUB-008/012/016 ou hosts externos. Aceite:
  contrato de integração e matriz de testes futuros revistados, comandos/flags somente se
  verificados na CLI instalada, nenhuma capacidade real alegada, `npm run check`, blueprint e
  `git diff --check` verdes. A implementação posterior desse desenho exigirá aprovação própria.

## Trilha B — GUB-012 Fatia 1: ciclo de vida local de connector grants (2026-12-15)

- **Entrega:** aprovada pelo operador (escopo "desenho + motores locais", sem vault, OAuth/MCP,
  rede ou CLI), branch `feat/human-gub012-grant-lifecycle`, worktree
  `.Codex/worktrees/human-gub012-grant-lifecycle`. Contrato
  `contracts/connector-grant.schema.json`, motor `src/connector-grants.ts`, suíte
  `test/connector-grants.test.ts` (17 testes), desenho `docs/48-connector-grants-design.md` e
  ADR-0037.
- **Decisão e segurança:** `ConnectorGrantStore` em memória guarda só metadados e `secret_ref`
  opaco. Emissão exige confirmação humana vinculada ao SHA-256 canônico da emissão (≤ 1 h),
  proíbe auto-emissão pelo agente beneficiário, casa com o conector do catálogo (id, status
  `proposed`, workspace, domínio de autoridade) e limita a validade a 30 dias. Revogação e
  expiração são terminais e chamam listeners de invalidação antes do retorno
  (`onInvalidate → gateway.revokeGrant`); `revokeConnection` cobre remoção de conexão.
  `gatewayGrants(workspace_id)` entrega só grants do workspace. Auditoria append-only sem
  `secret_ref`, segredo ou payload. Scopes do provider continuam reduzidos pela política do gateway.
- **Validações:** `npm run check` verde (298 testes, 296 aprovados, 0 falhas),
  `bash ./scripts/validate-blueprint.sh` verde, `git diff --check` limpo.
- **Impacto multi-workspace/autorização:** nenhum estado de `.gubern/`, credencial, grant real
  ou host externo foi tocado; `src/cli.ts`/`test/cli.test.ts` intactos. `GUB-012` permanece
  **parcial** (vault, OAuth/MCP/API, persistência, health e CLI pendentes, cada um com aprovação própria).
- **Próxima frente (aprovada na mesma sessão, sequencial):** GUB-008 Fatia 1 — desenho da
  definição do worker de provider classe B e avaliador local de política de egress, sem rede,
  provider real, credenciais ou CLI.

## Trilha B — GUB-008 Fatia 1: definição da classe B e avaliador local de egress (2026-12-15)

- **Entrega:** aprovada pelo operador (escopo "desenho + motores locais", sequencial após a
  GUB-012), branch `feat/human-gub008-egress-policy`, worktree
  `.Codex/worktrees/human-gub008-egress-policy`. Contrato `contracts/egress-policy.schema.json`,
  avaliador `src/egress-policy.ts`, suíte `test/egress-policy.test.ts` (11 testes), desenho
  `docs/49-provider-worker-egress-design.md` e ADR-0038.
- **Decisão e segurança:** `EgressPolicyEvaluator.evaluate` é default-deny, por salto, e nunca
  lança: só `https` para host DNS público exato na porta 443 (sem curinga, IP literal, IDN,
  metadata ou nomes internos), prefixos de caminho por segmento, travessia recusada antes do
  parser, query opcional, métodos/corpo limitados, nenhum cabeçalho de credencial/cookie/host/
  encaminhamento vindo do worker e grant ativo da mesma conexão e workspace (revogação no
  `ConnectorGrantStore` corta o egress). Auditoria sem caminho, query, cabeçalhos, corpo ou
  `secret_ref`. `docs/49` §5 fixa as seis condições que desbloqueiam a classe B.
- **Validações:** `npm run check` verde (310 testes, 308 aprovados, 0 falhas, 2 skips) após
  rerun direto: o probe preexistente S12 (`docs/43` §14.3) falhou duas vezes sob carga com a
  Trilha A rodando em paralelo e passou isolado (13/13) e na terceira suíte completa;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto multi-workspace/autorização:** nenhuma rede, provider, proxy, credencial, grant real,
  estado `.gubern/` ou host externo; `src/cli.ts`/`test/cli.test.ts` intactos. **A classe B
  continua bloqueada**; `GUB-008` permanece parcial.
- **Próxima frente (não autorizada):** o operador escolhe o provider e aprova (L4) um spike
  somente leitura da versão instalada e da documentação oficial, sem credencial; em paralelo,
  desenho do proxy local de egress (pinning de IP resolvido, injeção a partir do vault) e da
  persistência das auditorias de grants/egress no Event Ledger.

## Trilha B — GUB-008: spike somente leitura de compatibilidade dos providers (2026-12-16)

- **Entrega:** `docs/50-provider-compatibility-spike.md`, registrado no blueprint. O operador
  definiu que o primeiro provider pode ser qualquer um dos três runtimes da orquestração
  (Claude Code, Antigravity, OpenCode).
- **Método:** só `command -v`, `--version` e `--help` locais (claude 2.1.348, agy 1.5.31,
  opencode v2.5.1) e documentação oficial vigente. Sem login, chave, chamada de modelo, leitura
  de configuração/keyring/sessão ou rede a partir dos CLIs.
- **Resultado:** Claude Code em `--bare -p` com chave de serviço da Claude Console é o único que
  atende hoje, com documentação explícita, autenticação de serviço, proxy/CA, desligamento de
  tráfego não essencial, verificação independente de custo (Usage & Cost API da organização) e
  negação por padrão sem humano. OpenCode vem em seguida (pendências: `models.dev`, campos de
  custo do NDJSON, `ask` em `run`). Antigravity fica bloqueado para classe B até haver proxy/CA
  documentados para o tráfego do agente; termos vedam pool de login de consumidor.
- **Questão aberta principal:** injeção de credencial. Com `HTTPS_PROXY` (CONNECT) o proxy não
  injeta cabeçalho; o caminho compatível com ADR-0038 é `ANTHROPIC_BASE_URL` para um gateway
  local que injeta a chave do vault, o que exige ajustar o avaliador de egress para avaliar a
  saída do gateway.
- **Validações:** `npm run check` verde (316 testes, 313 aprovados, 0 falhas, 3 skips),
  blueprint verde, `git diff --check` limpo.
- **Impacto:** documental; nenhum código, credencial, rede, `.gubern/` ou CLI alterados. **A
  classe B continua bloqueada.**
- **Próxima frente (não autorizada):** com aprovação L4 do operador para o provider Claude Code
  `anthropic-api-service`, desenho do gateway local de credencial (`ANTHROPIC_BASE_URL`) e do
  ajuste do avaliador de egress, após leitura completa da página de LLM gateway da Anthropic.

## Trilha B — GUB-008: redesenho para runtime por assinatura do dono (2026-12-16)

- **Decisão do operador:** a orquestração consome os limites das assinaturas (padrão do
  mission-control). `docs/51-owner-subscription-runtime.md` e ADR-0039 substituem a
  recomendação de `docs/50` §4: o primeiro provider da classe B é o Claude Code oficial, logado
  pelo próprio dono (`claude auth login --claudeai`, verificado no `--help` da 2.1.348) no VPS
  dele, sob usuário Unix dedicado; o GUBERN nunca lê, copia ou guarda a credencial.
  `setup-token` não é usado por padrão; a chave de API da Console vira perfil opcional.
- **Regras:** dono único, workspaces `gubern_owner`, sem pool/rotação/proxy de modelo, pausa ao
  atingir o limite sem fallback automático, teto de turnos automáticos, um perfil (e um UID)
  por runtime. `--bare` não serve (ignora OAuth), então o `HOME` dedicado é mínimo e versionado.
  Egress por host: modo CONNECT do avaliador ou firewall por UID (o que também atende o
  Antigravity). OpenCode não usa a assinatura da Anthropic.
- **Riscos residuais aceitos:** termos dos fornecedores não tratam explicitamente de
  orquestrador em VPS; comprometimento do VPS equivale a acesso às contas; quota compartilhada
  com o uso interativo.
- **Validações:** `npm run check` verde (323 testes, 322 aprovados, 0 falhas, 1 skip),
  blueprint verde, `git diff --check` limpo. Somente documentação; classe B segue bloqueada.
- **Próxima frente (não autorizada):** modo CONNECT do avaliador de egress e manifesto de perfil
  de dono por runtime (código local), depois o runbook do VPS.

## Trilha B — GUB-008 Fatia 2: modo CONNECT e manifesto de perfil de dono (2026-12-16)

- **Entrega:** aprovada pelo operador ("pode seguir com o desenvolvimento"), branch
  `feat/human-gub008-owner-runtime`. `EgressPolicyEvaluator.evaluateConnect` (default deny,
  `host:443` exato, autoridade validada antes da decisão, auditoria com `CONNECT` e só host) e
  `src/owner-runtime-profile.ts` com contrato `contracts/owner-runtime-profile.schema.json` e
  exemplo `config/owner-runtime-profiles.example.yaml` (Claude Code e Antigravity).
- **Regras do manifesto:** `credential_custody: cli_managed`; login/status/quota fixados aos
  verificados no `--help` instalado (quota do Claude Code `null` até verificação); executável
  sob `/usr`/`/bin`/`/sbin`; um `unix_user` por perfil e um `owner_id`; sem variáveis ou valores
  de credencial; argumentos de bypass, `--bare`, `setup-token`, canais remotos e troca de conta
  proibidos; concorrência ≤ 2, ≤ 10 turnos automáticos, pausa ao esgotar a quota; política
  CONNECT derivada só para workspaces do perfil. Flags do exemplo conferidas no `--help`
  (`--permission-mode dontAsk`, `--strict-mcp-config`, `--no-session-persistence`, `agy --mode
  plan`, `--sandbox`).
- **Validações:** `npm run check` verde (340 testes, 338 aprovados, 0 falhas, 2 skips),
  blueprint verde (inclui YAML do exemplo), `git diff --check` limpo.
- **Impacto:** nenhum VPS, login, rede, credencial ou `.gubern/`; `src/cli.ts` intacto. Classe B
  segue bloqueada (`docs/51` §9).
- **Próxima frente (não autorizada):** `HOME` mínimo versionado e montagem pelo bwrap, pausa por
  quota no scheduler e runbook do VPS (login do dono, usuário dedicado, firewall por UID).

## Trilha B — GUB-008 Fatia 3: HOME do dono, plano de execução, quota e runbook (2026-12-16)

- **Entrega:** branch `feat/human-gub008-owner-home`, só módulos novos (sem tocar
  `sandbox-runner`, `task-scheduler`, `cli`, reservados ou sensíveis):
  `config/owner-runtime-home/claude-code/settings.json` + `validateClaudeOwnerSettings` e
  `ownerRuntimeExecutionPlan` (`src/owner-runtime-home.ts`), `OwnerQuotaGate`
  (`src/owner-runtime-quota.ts`), runbook `docs/52-owner-runtime-vps-runbook.md` e `docs/51` §11.
- **Decisões:** chaves do settings conferidas na documentação oficial (dontAsk, bypass desativado,
  `denyInsteadOfPrompting`, `disableAllHooks`, sem MCP de projeto, `skipWebFetchPreflight`, env
  sem credencial); o plano recusa executar sem firewall por UID verificado, monta só
  `/home/<unix_user>` e o worktree e acrescenta `--setting-sources user --strict-mcp-config
  --disable-slash-commands` (flags conferidas no `--help` 2.1.348) ou `--sandbox` no `agy`; a
  quota aplica tetos por janela do operador, concorrência, turnos automáticos zerados por humano e
  pausa sem fallback.
- **Validações:** `npm run check` verde na terceira rodada (359 testes, 357 aprovados, 0 falhas,
  2 skips); as duas primeiras falharam só nos probes preexistentes E12/B11, que passam isolados
  (15/15 e 11/11). Blueprint verde, `git diff --check` limpo.
- **Impacto:** nenhum VPS, login, rede, credencial ou `.gubern/`. Classe B segue bloqueada.
- **Próxima frente (não autorizada):** integrar o plano ao `sandbox-runner` (usuário dedicado e
  rede por UID no lugar de `--unshare-net`) e a quota ao scheduler/CLI quando a Trilha A liberar
  os arquivos; preparar o VPS seguindo `docs/52` com aprovação L4.
- **Alerta de CI:** os probes de sandbox (S12, E12, B11) falham com frequência no CI e localmente
  sob carga; o `main` fica vermelho na maioria dos pushes. Recomenda-se frente própria de
  estabilização ou separação desses probes do gate obrigatório.

## Trilha B — estabilização dos probes de sandbox S12/E12/B11 (2026-12-16)

- **Entrega:** branch `fix/human-sandbox-probe-serial`. `npm test` usa `scripts/run-tests.mjs`:
  fase paralela com todos os arquivos exceto `runtime-backoff-supervisor`,
  `runtime-effect-identity` e `runtime-real-bridge`, depois esses três em série. Registro em
  `CONTRIBUTING.md` e `docs/43` §16.
- **Causa:** processos de teste concorrentes consumiam a margem fixa do teto `--nproc` do probe
  (ADR-0034, `docs/43` §14.3). Nenhum teste removido ou pulado; limites de produção inalterados.
- **Validações:** `npm run check` verde em três rodadas locais seguidas (322 + 40 testes, 0 falhas,
  0 skips); blueprint verde; `git diff --check` limpo.
- **Regra nova:** arquivo de teste que suba sandbox real precisa entrar na lista de
  `scripts/run-tests.mjs`. A regra antiga de rerun direto de S12/B11/E12 fica como último recurso.

## Trilha B — GUB-008 Fatia 4: modo dono no sandbox-runner (2026-12-16)

- **Entrega:** branch `feat/human-gub008-owner-runner`. `runSandboxedCommand` aceita `owner_plan`
  opcional; sem ele nada muda. Com ele: exige rodar como o `unix_user` do plano, retira
  `--unshare-net`, monta só `/home/<unix_user>`, `HOME` aponta para ele, DNS em somente leitura,
  env do manifesto; demais flags de isolamento e limites do `prlimit` mantidos.
  `buildOwnerSandboxArguments` exportado; `test/owner-runtime-runner.test.ts` (4 testes);
  `docs/51` §12 e nota no `docs/52` §5.
- **Validações:** `npm run check` verde de primeira (360 + 40 testes, 0 falhas, 0 skips);
  smoke com `bwrap` real (`/usr/bin/true`-like, sem CLI de fornecedor); blueprint verde.
- **Risco residual:** `firewall_verified` é declarado, não inspecionado pelo GUBERN; sem firewall
  real o namespace tem a rede do usuário dedicado.
- **Próxima frente:** quota e plano no scheduler/CLI quando a Trilha A liberar esses arquivos;
  preparação do VPS (`docs/52`) só com aprovação L4.

## Trilha B — GUB-008 Fatia 5: prova real no VPS (2026-12-16)

- **Entrega:** branch `feat/human-gub008-vps-proof`. VPS `firmvs` preparado com ações aditivas
  aprovadas pelo dono (bubblewrap, usuário `gubern-claude`, AppArmor `gubern-bwrap`, nftables
  `inet gubern_egress` + `gubern-egress.service`, Claude Code e Node 22 no `HOME` dedicado).
  Login feito pelo dono. Primeira execução real concluída pelo runner no modo dono (`docs/52` §8).
- **Código:** manifesto aceita `/home/<unix_user>/.local/bin/<binário>`; recusa `stream-json` sem
  `--verbose` (achado da execução real); `scripts/owner-runtime-proof.mjs`.
- **Validações:** `npm run check` verde (399 + 40, 0 falhas, 0 skips); prova real `completed`, exit 0,
  2 turnos; firewall verificado dentro e fora do sandbox; serviços do Swarm 1/1.
- **Riscos:** firewall libera qualquer IP público na 443 (falta proxy por nome de host); VPS
  comprometido = acesso à sessão da assinatura; perfil AppArmor libera `userns` do `bwrap` para
  qualquer usuário do host.
- **Regra:** nada no `firmvs` além dos itens de `docs/52` §8 sem nova aprovação do dono.

## Trilha B — GUB-008 Fatia 6: proxy CONNECT por nome de host (2026-12-16)

- **Entrega:** `src/egress-proxy.ts`, `scripts/egress-proxy.mjs`, `test/egress-proxy.test.ts`
  (5 testes), `docs/51` §14 e nota no `docs/49`. Só CONNECT; decisão pelo `evaluateConnect`;
  recusa se qualquer endereço resolvido não for público; conecta ao endereço verificado.
- **Validações:** `npm run check` verde (436 + 40, 0 falhas); smoke local com rede real
  (`api.anthropic.com` tunelado, `example.com` recusado).
- **Próximo:** Fatia 7 (worker `gubern-claude-worker` + host de dono no adapter) e Fatia 8 (VPS:
  proxy como usuário próprio, firewall só para o proxy, tarefa real de ponta a ponta).

## Trilha B — GUB-008 Fatia 7: worker v2 sobre o Claude Code e host de dono (2026-12-16)

- **Entrega:** `workers/gubern-claude-worker/gubern-claude-worker`, `src/owner-runtime-host.ts`,
  worker opcional no `ownerRuntimeExecutionPlan`, testes `claude-worker` (4) e
  `owner-runtime-host` (5), `docs/51` §15. Sem mudança em `src/cli.ts` nem `src/runtime-adapter.ts`
  (o host entra pelo construtor do adapter e pelo terceiro parâmetro de `runCli`).
- **Validações:** `npm run check` verde (445 + 40, 0 falhas).
- **Próximo:** Fatia 8 no VPS (proxy como usuário próprio, firewall só para o proxy, worker em
  `/usr/local/bin`, tarefa real pelo `runtime run` com o host de dono, checklist `docs/42` §6).

## Trilha B — GUB-008 Fatia 8: prova de ponta a ponta e encerramento do épico (2026-12-16)

- **Entrega:** `scripts/owner-runtime-task.mjs` (`runner-profile`, `run`, `retry` pelo `runCli` real
  com `OwnerRuntimeExecutionHost`), proxy com tentativa ordenada dos endereços verificados (host sem
  IPv6), manifesto de exemplo com `acceptEdits` e `HTTPS_PROXY`, `docs/53` (prova e checklist),
  `docs/52` §9, `docs/51` §16, nota na ADR-0039 e em `docs/02`.
- **VPS `firmvs` (aprovado pelo dono):** `/opt/gubern`, `/usr/local/bin/gubern-claude-worker`,
  `/etc/gubern/owner-runtime-profiles.yaml`, usuário `gubern-egress` + `gubern-egress-proxy.service`,
  tabela `inet gubern_egress` reescrita (runtime só alcança o proxy), projeto `/srv/gubern-owner`.
- **Prova:** tarefa L1 `succeeded` com o arquivo correto; SIGKILL → recover → retry com efeito
  `unknown` reconciliado e não repetido; egress só `api.anthropic.com` e `platform.claude.com`;
  nenhum padrão de credencial no estado.
- **Validações:** `npm run check` verde (456 + 40, 0 falhas); blueprint verde.
- **GUB-008:** concluída para o perfil Claude Code por assinatura do dono. Pendentes fora do épico:
  opção de CLI para o host de dono (Trilha A/`src/cli.ts`), quota durável e sinal de quota
  esgotada, Antigravity.

## Frente 105 — C4-1: conformidade de opções/saída/HELP dos comandos `agent|routine|memory|ceo|delegation` (GUB-017, Camada 4) — 2026-12-17

- **Entrega:** suíte nova `test/governance-cli-conformance.test.ts` (5 testes) sobre os comandos de
  governança e `coherence`, nas matrizes das Frentes 90–96: leitores em projeto fresco rejeitam
  `--output`/opções estranhas sem criar estado; escritores rejeitam opção estranha, `--as` ausente/
  duplicado, `--domain`/`--workspace`/`--port` inválidos e subcomando/shape inválido sem criar
  `.gubern/`; vetores semeados (agente, rotina, nota, conversa) provam árvore idêntica sob
  `--output yaml` — inclusive `routine tick`, que executava o tick antes de validar a saída — e o
  HELP lista todos os subcomandos. Antes da correção, a suíte demonstrava 3 falhas: `.gubern/`
  criada antes da validação nos escritores e em subcomando desconhecido, e `--output` tardio em
  `memory show`/`ceo thread` mascaredo pelo erro de entidade.
- **Correção mínima (escopo expandido em relação à proposta somente-testes porque `src/cli.ts` foi
  liberado pela Trilha B no merge do #165):** `assertGovernanceInvocation` em `src/cli-governance.ts`
  espelha as checagens sintáticas que os handlers já faziam primeiro e `governanceCommand` em
  `src/cli.ts` a executa (após carregar o registro de workspaces, sem escrita) antes de
  `ensureStateInsideProject`/`assertStateInsideProjectReadOnly`; `routine tick` valida `--output`
  antes de disparar. Nenhuma mensagem muda; precedência nova apenas para combinação de opção
  inválida com entidade/arquivo inválido (erro de opção vence, fail-closed na fronteira). `vault`
  fica fora da validação prévia (gate GUB-012; C4-3).
- **Resíduo honesto:** arquivo inexistente/fora do projeto e entidade inexistente em escritor de
  governança seguem conferidos nos handlers, depois da preparação de estado (`.gubern/` pode ser
  criada nesses vetores, sem evento, plano ou nota); o HELP não ganhou exemplos novos para
  `agent register`/`memory`/`ceo` além das linhas de comando já existentes.
- **Validações:** `npm run check` verde sobre a base pós-#168 (1741 testes na fase
  paralela + 40 na fase serial, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde,
  `git diff --check` limpo. Suítes vizinhas focadas verdes antes do gate completo. O comando
  `delegation` do #167 entrou no validador prévio e nos vetores na mesma frente.
- **Impacto de autorização/multi-workspace:** nenhum novo poder, grant ou efeito; somente ordenação
  de validação local antes da preparação de estado. Partições e patrocínio seguem conferidos nas
  bibliotecas como antes.
- **Próxima frente exata:** Frente 106/C4-2 (ver "Próxima workstream exata").
## Frente 106 — C4-2: caos offline do estado persistido de `CeoConversations`/`AgentMemory` (Camada 4) — 2026-12-17

- **Entrega:** suíte nova `test/agent-state-chaos.test.ts` (27 testes, somente testes, sem
  rede/provider) em diretórios temporários: baselines saudáveis (thread/notas legíveis, arquivos
  de texto em 0600, ledger sem conteúdo de mensagem/nota/resposta); ausência, corrupção JSON,
  oversize (64 KiB/16 KiB) e afrouxamento de permissão (0644/0640) dos arquivos de ask/reply/nota
  marcados `tampered` sem devolver o texto; symlink para cópia externa idêntica recusado; texto
  adulterado e forja com digest reprocessado localmente recusados pela âncora do ledger; matrizes
  de replay forjado — `ceo.asked` (`not_owner`, `malformed`, `out_of_order`, `duplicate_task`,
  `conversation_mismatch`), `ceo.replied` (`not_system`, `unknown_turn`, `duplicate_reply`),
  `memory.written` (`outside_own_partition`, `owner_writes_shared_only`, `not_sponsor`,
  `unknown_agent`, `malformed`) e `memory.deleted` (`unknown_note`, `outside_own_partition`) —
  todos rejeitados sem mutar o estado válido; escrita autorizada com digest divergente e arquivo
  plantado omitida como `tampered`; ledger truncado diverge numa instância já sincronizada e
  `record_hash` adulterado falha a abertura.
- **Correção em `src/`:** nenhuma. Nenhum vetor demonstrou fail-open; a suíte prova ainda que uma
  nota com cara de credencial, forjada de forma coerente (digest válido no ledger e no arquivo),
  é recusada pelo portão de carga `assertNoteAllowed` em `AgentMemory.loadNote`.
- **Resíduo honesto:** arquivo coerentemente re-forjado com forma e digest válidos no ledger
  segue indistinguível sem âncora externa (resíduo herdado das suítes irmãs de caos);
  `readText`/`loadNote` não verificam `nlink` nem o modo de diretórios pais — qualquer desvio aí,
  porém, continua barrado pelo digest do ledger ou omitido como `tampered`, sem devolver conteúdo
  adulterado. A corrida entre `lstat` e leitura sem lock permanece como nas suítes irmãs.
- **Validações:** suíte nova verde em duas execuções direcionadas (27/27) e dentro do gate
  completo; `npm run check` verde (typecheck, build e suíte `node:test`, 0 falhas; fase serial
  40/40), `bash ./scripts/validate-blueprint.sh` verde, `git diff --check` limpo.
- **Impacto de autorização/multi-workspace:** nenhum. Mudança somente em testes; patrocínio,
  partições de memória e pertencimento a workspace seguem conferidos nas bibliotecas como antes,
  sem alteração de fronteira entre tenants/workspaces. `vault` segue fora até a C4-3, sob o gate
  GUB-012.
- **Próxima frente exata:** Frente 107/C4-3 (ver "Próxima workstream exata").
## Frente 106-AUTO — C4-3: caos offline do cofre cifrado e do endpoint de webhook (GUB-012, Camada 4) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, um dia de sprint após a C4-1 (Frente 105).
  A C4-2 permanece com a sessão interativa da Trilha A (PR #170 aberta à data deste registro);
  nenhum arquivo dela foi tocado (`test/agent-state-chaos.test.ts`, `src/ceo-conversation.ts`,
  `src/agent-memory.ts`) e a "Próxima workstream exata" da C4-2 não foi reescrita. `claim-human`
  (Trilha B) estava `idle` com `claimed_paths: []`.
- **Entrega (somente testes, nenhum `src/` alterado):** suíte nova
  `test/vault-webhook-chaos.test.ts` (16 testes) sobre o cofre cifrado em arquivo (ADR-0046) e o
  endpoint `gubern routine serve` (só loopback), tudo em diretórios temporários e porta efêmera em
  127.0.0.1, com valores sintéticos — nenhum segredo real, rede externa ou cofre do operador.
  Vetores do cofre: arquivo truncado/vazio/não-JSON/versão errada/`entries` malformado/campo
  ausente/domínio ou workspace inválido/arquivo acima de 4 MiB recusam em `list`/`resolve`/`put`/
  `remove` sem sobrescrever os bytes corrompidos e sem evento no ledger; flip de um caractere em
  ciphertext, tag ou IV, flip dos rótulos workspace/domínio e troca integral de entradas entre refs
  do mesmo escopo nunca devolvem valor (AAD); symlink no lugar de `secrets.json`, diretório no
  lugar do arquivo e permissão 0640 falham fechados; chave mestra em maiúsculas, com newline dupla,
  truncada, estendida, não-hex, vazia, como diretório ou dentro do estado é recusada, e
  `createVaultKey` nunca sobrescreve a existente; lease descartado e cofre descartado não entregam
  nada, mutação do buffer dentro de `lease.use` não contamina o valor guardado e leases são cópias
  independentes; matriz de `put` inválido (ref/workspace/domínio/owner/valor vazio/valor acima de
  16 KiB/não-Buffer/duplicado) sem mudança de estado nem de ledger, com as fronteiras exatas
  aceitas (16 KiB, ref de 128 caracteres) e rotação por remove+put; oito escritores concorrentes
  em duas instâncias serializam pelo lock e a corrida pela mesma ref tem exatamente um vencedor,
  com o ledger conferindo o total; lock órfão de processo morto é recuperado e lock de processo
  vivo recusa com "Cofre ocupado" sem criar a entrada; `UnavailableSecretVault` sempre recusa e o
  vault em memória copia o buffer do chamador. Vetores do webhook (unidade e HTTP real):
  fronteira exata de ±300 s aceita e ±301 s recusado como `stale_timestamp`, formatos de timestamp
  malformados recusados, assinatura em maiúsculas/truncada/com prefixo errado/zero à esquerda
  recusada, corpo e nonce adulterados após assinar recusados, nonce curto/com espaço/longo demais
  e routine_id fora do formato recusados como `malformed`, reutilização cruzada de assinatura entre
  duas rotinas que compartilham o mesmo segredo recusada (a mensagem amarra o `routine_id`),
  rotina pausada recusa `inactive` e volta a disparar após resume, corpo de exatamente 256 KiB
  dispara e 256 KiB+1 recusa mesmo validamente assinado, replay pelo nonce (idêntico ou com corpo
  novo validamente assinado) recusado e quatro entregas idênticas em paralelo disparam exatamente
  uma vez com um único evento `routine.triggered`; integração com o cofre real em arquivo — entrada
  adulterada, segredo em outro workspace, ref ausente e cofre descartado recusam como
  `secret_unavailable` sem criar tarefa, e o arquivo restaurado volta a verificar (a entrega
  seguinte barra apenas como `busy`, pela run aberta do controle); no servidor HTTP, método errado
  (405), caminho com barra final/dupla/extra/percent-encoded (404), ausência de cabeçalhos,
  assinatura forjada, cabeçalho de assinatura duplicado e query string sem assinatura recusam com
  corpo público genérico sem vazar o motivo, corpo acima do limite é recusado declarado (413) e em
  fluxo chunked sem chegar ao handler, e a entrega válida seguinte dispara normalmente.
- **Fail-open:** nenhum vetor demonstrou fail-open; por isso nenhum `src/` foi alterado, conforme o
  gate GUB-012 desta frente. **Resíduo honesto:** JSON nem sequer parseável no arquivo do cofre faz
  `JSON.parse` vazar o `SyntaxError` cru em vez de `FileVaultError` — continua fail-closed (recusa
  total, bytes preservados, nenhum evento), mas a taxonomia de erro é inconsistente; fica registrado
  para eventual frente própria de endurecimento, sem correção oportunista nesta frente somente-testes.
- **Impacto de autorização/multi-workspace:** nenhum poder novo, grant ou efeito; somente leitura
  comportamental em diretórios temporários. As partições por workspace/domínio do cofre e o
  escopo da resolução do segredo do webhook são exercitados como fronteiras de recusa
  (`secret_unavailable`/`scope_denied` convertidos), sem afrouxar validação alguma.
- **Validações:** suíte nova 16/16 e vizinhas (`file-secret-vault`, `secret-vault`,
  `routine-webhook`, `routine-webhook-server`) 17/17; `npm run check` verde (exit 0; 1757 testes
  na fase paralela + 40 na fase serial, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Próxima frente exata desta fila:** C4-4 — resíduo da C4-1: escritores de governança
  (`agent|routine|memory|ceo|delegation`) sem criar estado prematuro quando arquivo/entidade
  inexistente é conferido depois de `ensureStateInsideProject` (GUB-017); `vault` fora (gate
  GUB-012). A C4-2 segue em paralelo na sessão interativa e não deve ser tocada por esta fila.

## Frente 107-AUTO — C4-4: escritores de governança sem estado prematuro sob arquivo/entidade inexistente (GUB-017, Camada 4) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, após a C4-3 (Frente 106-AUTO, PR #171).
  A C4-2 permanece com a sessão interativa da Trilha A (PR #170 aberta à data deste registro);
  nenhum arquivo dela foi tocado (`test/agent-state-chaos.test.ts`, `src/ceo-conversation.ts`,
  `src/agent-memory.ts` — só importados) e a "Próxima workstream exata" da C4-2 não foi reescrita:
  este registro é append-only. `claim-human` (Trilha B) estava `idle` com `claimed_paths: []`, e
  `src/cli.ts`/`src/cli-governance.ts` constam liberados para a Trilha A no inbox da Trilha B.
- **Entrega:** sonda somente leitura `assertGovernanceTargetsExist` em `src/cli-governance.ts`,
  chamada por `governanceCommand` em `src/cli.ts` após `assertGovernanceInvocation` e antes de
  `ensureStateInsideProject`/`assertStateInsideProjectReadOnly` (`vault` fora, gate GUB-012).
  Arquivo: `assertProjectFile` extraído de `readProjectFile` preservando cada mensagem; a sonda
  confere existência/localização/tipo sem ler o conteúdo. Entidade: só o caso inexistente é
  lançado na sonda, com a mensagem idêntica à do handler — `agent retire` (`roster.get`),
  `agent assign` (formato, agente ativo, patrocinador e plano via `getTaskPlan`, na mesma ordem
  do handler), `routine approve|pause|resume` (`registry.get`), `delegation approve|reject`
  (formato + `proposals.get`), `memory remove` (presença derivada dos eventos
  `memory.written`/`memory.deleted` do ledger, por não haver getter público de nota) e `ceo ask`
  (arquivo; conversa via eventos `ceo.asked`, ou CEO resolvido pelo roster: nenhum/mais de um
  ativo do dono no workspace). Qualquer outra recusa segue nos handlers, inalcançável sem estado
  já existente; leitores, `routine tick` e `routine serve` não sondam. Nenhuma biblioteca em
  `src/` foi alterada e nenhuma mensagem mudou; a precedência nova é apenas entre recusas
  simultâneas (inexistência vence), como na C4-1 para opções. HELP ganha exemplos executáveis de
  `agent register`, `memory write` e `ceo ask` no bloco `Example:`.
- **Testes:** `test/governance-cli-conformance.test.ts` ganha duas suítes — vetores frescos
  (arquivo ausente/fora do projeto nos quatro escritores com `--file` e entidade inexistente nos
  alvos, sempre com árvore idêntica) e semeados (os mesmos vetores com estado criado, mais o
  caminho saudável) — e asserções dos exemplos novos no HELP. Antes da correção, o vetor fresco
  e o HELP falhavam; o semeado já passava (`ensureStateInsideProject` é no-op com estado
  existente) e segue pinado. `test/help-exit-conformance.test.ts` semeia
  `agent-definition.yaml`/`note.md`/`message.md` e substitui `<owner-id>`, para executar os
  exemplos novos do bloco `Example:` na fixture íntegra.
- **Resíduo honesto:** recusas de conteúdo ou de segunda ordem seguem nos handlers depois da
  preparação de estado — YAML malformado, campo desconhecido ou workspace desabilitado dentro
  do arquivo de definição, id duplicado, patrocínio de `memory write` (autorização, não
  existência), conversa de outro dono/workspace ou CEO aposentado em `ceo ask`, proposta já
  decidida ou não patrocinada, rotina em estado errado e tetos/atribuição prévia em
  `agent assign`. Em projeto fresco, esses vetores ainda podem criar `.gubern/` antes de
  recusar (sem evento, plano ou nota).
- **Impacto de autorização/multi-workspace:** nenhum poder novo, grant ou efeito; somente a
  ordenação de uma sonda somente leitura (as bibliotecas abrem o ledger sem criá-lo) antes da
  preparação de estado, fail-closed. Partições e patrocínio seguem conferidos nas bibliotecas.
- **Validações:** suítes focadas verdes (conformidade 7/7, help-exit 11/11 e vizinhas de
  governança; uma falha do flake conhecido "status rico" sob carga paralela, verde isolada 6/6
  e no gate completo); `npm run check` verde (typecheck limpo; 1759 testes na fase paralela +
  40 na fase serial, 0 falhas, exit 0); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Próxima frente exata desta fila:** C4-5 — diagnóstico de coerência cobrindo agentes, rotinas,
  memória e delegação (GUB-017, somente leitura em `src/coherence-diagnostic.ts`). A C4-2 segue
  em paralelo na sessão interativa e não deve ser tocada por esta fila.

## Frente 108-AUTO — C4-5: diagnóstico de coerência cobrindo agentes, rotinas, memória e delegação (GUB-017, Camada 4) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, após a C4-4 (Frente 107-AUTO, PR #172).
  A C4-2 permanece com a sessão interativa da Trilha A (PR #170 aberta à data deste registro):
  `test/agent-state-chaos.test.ts`, `src/ceo-conversation.ts` e `src/agent-memory.ts` não foram
  tocados (só importados), e a "Próxima workstream exata" da C4-2 não foi reescrita — este registro
  é append-only no fim do arquivo. `claim-human` conferido em `idle` antes de editar, push e merge.
- **Entrega:** `evaluateCrossCoherence` (`src/coherence-diagnostic.ts`) ganha a seção
  `agent_surface` e 19 códigos estáveis novos, derivados somente dos eventos já verificados do
  ledger e dos planos já carregados (replay leve do quadro: primeiro `agent.registered` vale,
  `agent.retired` posterior marca), sem abrir nenhuma superfície nova e sem copiar
  objetivo/persona/título/texto para a saída: atribuição de tarefa a agente
  inexistente/aposentado/sem plano/workspace divergente (`agent.task_assigned`); delegação
  executada e proposta de delegação de/para agente inexistente ou de outro workspace, com
  tarefa mãe/filha sem plano (`agent.delegated`, `agent.delegation_proposed`); rotina criada por
  agente inexistente/aposentado/de outro workspace e rotina cujo workspace não consta no registry
  (`routine.created` × `knownWorkspaceIds` opcional); escrita de memória do ator agente
  inexistente ou de outro workspace (`memory.written` — escrita histórica de agente depois
  aposentado é legítima e não é achado); conversa do CEO com agente inexistente ou de outro
  workspace (`ceo.asked`, deduplicada por conversa/agente). Achados novos carregam `agent_id` e,
  conforme a superfície, `routine_id`, `proposal_id`, `note_id` ou `conversation_id`; o filtro de
  workspace segue posterior à validação e os totais conferidos permanecem globais. Saída JSON
  estável com `read_only: true` e `auto_repaired: false` preservados.
- **CLI:** `gubern coherence` carrega os ids do registry quando o arquivo existe (ausência só
  desliga a checagem rotina→workspace; com `--workspace`, a recusa a workspace fora do registry
  segue intacta e registry corrompido continua fail-closed), inclui as contagens da superfície de
  agentes na saída em texto e atualiza a linha do HELP. Nenhum estado é criado ou escrito: o
  diagnóstico continua abrindo somente os carregadores somente leitura já existentes.
- **Testes:** `test/coherence-diagnostic.test.ts` ganha 6 testes (superfície coerente sem achados
  com contagens exatas; vetores de atribuição; vetores de delegação/proposta; vetores de rotina
  inclusive registry desligado sem `knownWorkspaceIds`; memória/conversa CEO com deduplicação e
  histórico aposentado legítimo; filtro de workspace + não vazamento de texto);
  `test/coherence-cli.test.ts` ganha asserção de `agent_surface` no JSON; suíte nova
  `test/coherence-agents-chaos.test.ts` (2) exercita a CLI de ponta a ponta com eventos válidos
  na cadeia apontando para agentes/tarefas/workspaces inexistentes, provando códigos estáveis,
  ausência de vazamento de persona/objetivo/título/digest, filtro por workspace e snapshot do
  estado inalterado.
- **Validações:** suítes focadas verdes (coerência diagnóstico+CLI+caos 21/21;
  help-exit-conformance verde); `npm run check` verde (typecheck limpo; 1767 testes na fase
  paralela + 40 na fase serial, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de escrita, nenhuma
  concessão e nenhuma mudança de autorização; o diagnóstico apenas lê artefatos locais já
  validados e nunca copia conteúdo. Divergência de workspace entre superfícies vira achado
  nomeado em vez de acesso cruzado silencioso. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** nenhuma frente restante na fila da Camada 4 desta sessão
  (C4-3 ✓ PR #171, C4-4 ✓ PR #172, C4-5 ✓ esta frente); a C4-2 segue na sessão interativa da
  Trilha A (PR #170). Parada em checkpoint estável até nova definição do operador ou aprovação
  humana de frente gated específica.

## Frente 109-AUTO — C5-0: integração da PR #170 (C4-2, Frente 106) sobre a main pós-C4-5 — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, fila da Camada 5 definida pelo
  operador em 2026-12-17 (~12:10). `claim-sprint` e `claim-human` conferidos em `idle` (sem
  `claimed_paths`) e nenhum worktree da C4-2 existia, conforme a condição da C5-0. Worktree
  exclusivo `.Codex/worktrees/c5-0-c4-2` na branch `feat/c4-2-agent-state-chaos`.
- **Entrega:** rebase do único commit da PR #170 (`1e68340`, base `d1a0420`/PR #169) sobre
  `origin/main` em `0b9796f` (PR #173). O conflito único em `docs/34-agent-handoff.md` foi
  resolvido preservando todos os registros: a Frente 106 (C4-2) antecede 106-AUTO, 107-AUTO e
  108-AUTO, todos intactos, com as edições de topo da C4-2 auto-mergeadas. `test/agent-state-chaos.test.ts`
  ficou byte-idêntico ao head `1e68340` (diff vazio); nenhum `src/` foi alterado.
- **Correção colateral mínima:** ao integrar 106 e 106-AUTO no mesmo arquivo, o gate completo
  acusou `Frente 106: 2 ocorrências` em `test/agent-handoff-rotation.test.ts`, que contava só o
  número. A contagem passou ao rótulo completo (`\d+(?:-AUTO)?`): duplicidade continua falha por
  rótulo e a cobertura numérica 2..maior frente segue exigida; nenhum registro foi removido ou
  renomeado para acomodar a contagem.
- **Validações:** suíte da C4-2 verde 27/27 isolada e 30/30 somada à rotação (3/3);
  `npm run check` final verde (typecheck limpo; 1794 testes na fase paralela + 40 na serial,
  0 falhas) — corridas intermediárias honestas: a 1ª falhou só no S12 de probe sob carga
  (`runtime-backoff-supervisor`, isolado 14/14 e verde na 2ª corrida) e a 2ª falhou só na
  rotação descrita acima; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de autorização/multi-workspace:** nenhum poder novo, grant ou efeito; entrega
  somente-testes + documentação sobre código já mergeado, sem rede/provider. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração
  CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-1 — flake "status rico" (GUB-017):
  `test/cli-ergonomics-observability.test.ts` (~linha 261) falha sob carga paralela e passa
  isolado; reproduzir sob concorrência, achar a causa raiz e corrigir de forma determinística
  sem remover o teste, sem `skip`, sem só aumentar timeout e sem afrouxar asserções.

## Frente 110-AUTO — C5-1: flake "status rico" eliminado na causa (GUB-017) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, fila da Camada 5 definida pelo
  operador em 2026-12-17 (~12:10). `claim-sprint` e `claim-human` em `idle` (sem
  `claimed_paths`) antes e depois; worktree exclusivo `.Codex/worktrees/c5-1-status-flake`
  na branch `feat/c5-1-status-rich-flake`. Nenhum `src/` alterado.
- **Causa raiz (provada, não hipotetizada):** em `test/cli-ergonomics-observability.test.ts`,
  o teste "status rico" comparava o relatório `alerts` de `gubern status --output json`
  com o de `gubern alerts --output json` removendo apenas `evaluated_at`. As duas
  invocações são sequenciais e cada uma captura o seu `new Date()`; os avaliadores
  (`evaluateOperationalAlerts`, `summarizeSourceFreshness`) derivam
  `age_seconds`/`observed_age_seconds`/`received_age_seconds` como piso em segundos
  entre o carimbo persistido e esse instante. Cruzada a fronteira de 1s entre as duas
  avaliações — provável sob a carga da fase paralela, rara isolado — as idades diferem
  legitimamente e o `deepEqual` falha. Sonda determinística pré-fix (mesma fixture rica,
  sleep de 1,2s entre as chamadas): `age_seconds` 30296315 → 30296316 com todo o resto
  byte-idêntico. Não era relógio do sistema, ordem de testes, estado compartilhado nem
  timeout: era a premissa "mesmo segundo" embutida na asserção.
- **Correção (somente teste, sem afrouxar):** helper `normalizeAlertsByOwnClock` confere
  cada campo de idade presente exatamente contra o `evaluated_at` do próprio relatório
  (mesma fórmula dos avaliadores), pina a presença de cada campo por alerta e mantém o
  `deepEqual` integral de todo o restante (totais, contagens, demais campos de cada
  alerta). Regressão sintética determinística no mesmo teste: dois relatórios a 1,2s de
  distância com idades diferindo de 1 normalizam iguais; uma idade adulterada (99) é
  recusada com erro nomeado. Nenhum `skip`, nenhum timeout alterado, nenhuma asserção
  removida — a comparação ficou mais forte (idades agora conferidas contra o próprio
  relógio de cada relatório, não só por igualdade mútua).
- **Validações:** suíte focada 6/6 verde; 10 cópias paralelas do teste "status rico" sob
  hogs de CPU 10/10 verdes pós-fix (pré-fix, nesta máquina sem saturação da suíte
  completa: 8 cópias paralelas e 6 execuções sob hogs verdes — a reprodução ao vivo
  depende da saturação dos ~1800 testes; o mecanismo está provado pela sonda).
  `npm run check` final verde (typecheck limpo; 1794 paralelos + 38 seriais, 0 falhas,
  2 skips honestos de probe) — a 1ª corrida completa falhou só no probe de sandbox da
  fase serial (teto `--nproc` do UID consumido por hogs de CPU residuais desta própria
  sessão, já encerrados; verdes na reexecução). `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; entrega somente-testes
  sobre comportamento já mergeado, sem rede/provider e sem tocar gates. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-2 — resíduo da C4-4: recusas de segunda ordem
  sem estado prematuro (GUB-017): checagens puras e somente leitura (parse/shape/
  existência/estado lido sem criar o ledger) movidas para antes da preparação de estado
  SOMENTE onde demonstradas; autorização permanece onde está, com a mesma ordem e
  mensagens. Testes primeiro em `test/governance-cli-conformance.test.ts` ou suíte própria.

## Frente 111-AUTO — C5-2: recusas de segunda ordem dos escritores de governança sem estado prematuro (GUB-017, Camada 5) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, fila da Camada 5 definida pelo
  operador em 2026-12-17 (~12:10), após a C5-1 (Frente 110-AUTO, PR #174). `claim-sprint`,
  `claim-sprint-auto` (claim próprio desta sessão) e `claim-human` conferidos antes de editar:
  Trilha B e sessão interativa em `idle`, `claimed_paths` vazios; `docs/58` não reservado.
  Worktree exclusivo `.Codex/worktrees/c5-2-second-order` na branch
  `feat/c5-2-second-order-refusals`.
- **Entrega:** a sonda somente leitura `assertGovernanceTargetsExist` (`src/cli-governance.ts`)
  passa a lançar também as recusas de segunda ordem que são puras ou somente leitura, na mesma
  ordem e com a mesma mensagem do handler, antes de `ensureStateInsideProject` (`vault` fora,
  gate GUB-012): conteúdo das definições — parse YAML (`readDefinitionFile`), campo desconhecido
  (`pick`), workspace desabilitado no arquivo (`assertWorkspace`), forma do perfil
  (`validateAgentProfile`) e da rotina inteira (`validateRoutineDefinition`, com o template e a
  recusa `Rotina sem template.`); corpo puro — nota (`assertNoteAllowed`, exportado e reusado) e
  mensagem do CEO (`assertMessage`, agora exportado de `ceo-conversation.ts` sem mudar a função);
  estado lido sem criar o ledger — id duplicado de agente/rotina, proposta já decidida, rotina em
  estado errado (`Rotina não aguarda aprovação.`/`Pausa inválida.`/`Retomada inválida.`), agente já
  aposentado na aposentadoria repetida, e em `agent assign`: atribuição prévia, tarefa de
  delegação com responsável, plano não atribuível e tetos (`ceilingRejection` exportado e reusado).
  Onde o handler confere patrocínio antes da recusa de estado (assign, register `not_sponsor`,
  delegation), a sonda replica essa ordem com a mensagem idêntica — o handler continua sendo a
  imposição e repete cada checagem; nenhuma biblioteca mudou de comportamento (única edição fora de
  `cli-governance.ts`/`cli.ts` é o `export` de `assertMessage`).
- **Resíduo honesto:** seguem só nos handlers, alcançáveis apenas com estado já existente (sem
  criação prematura em projeto fresco): hierarquia/limites do quadro no registro (CEO duplicado,
  gerente inválido, tetos acima do chefe, limite de agentes/rotinas), dono e workspace da conversa
  continuada e CEO aposentado em `ceo ask`, patrocínio de escrita da memória (`assertCanWrite`),
  aprovador inválido/igual ao criador em `routine approve` e texto de proposta adulterado na
  aprovação de delegação.
- **Testes:** `test/governance-cli-conformance.test.ts` ganha duas suítes — uma fresca (YAML
  malformado nos dois escritores com definição, campo desconhecido, workspace `off` dentro do
  arquivo, papel inválido, patrocinador divergente no registro, rotina sem template/sem objetivo,
  tipo de nota inválido, texto vazio e com cara de credencial, mensagem vazia/do CEO com credencial;
  sempre com a árvore idêntica) e uma semeada (ids duplicados, rotina em estado errado nos três
  verbos, atribuição saudável + já atribuída + teto excedido + plano `running`, proposta rejeitada
  e redecisão recusada com a ordem patrocínio-antes-de-estado pinada, aposentadoria repetida).
  Antes da correção, a suíte fresca falhava provando a criação de `.gubern/` (diff da árvore);
  a semeada já passava e segue pinada.
- **Validações:** suíte focada 9/9 verde (pré-fix: fresca vermelha por mutação da árvore);
  vizinhas verdes (delegation-proposals/agent-assignment/routine-registry/agent-memory/
  ceo-conversation/agent-roster, cli-governance/agent-delegation/cli); `npm run check` verde com
  exit 0 (1796 testes na fase paralela + 40 na serial, 0 falhas); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo, grant ou efeito;
  somente a antecipação de recusas puras/de leitura já existentes, fail-closed, com mensagens e
  ordem preservadas; patrocínio segue conferido nas bibliotecas e repetido nos handlers. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-3 — re-sonda de caos do estado persistido de propostas
  de delegação e de atribuição (GUB-019/GUB-017, somente testes): verificar o que
  `test/delegation-proposals.test.ts` e `test/agent-assignment.test.ts` já cobrem (adulteração,
  replay, forja, ausência, permissão de arquivo, ledger reescrito) e cobrir só lacunas reais em
  suíte nova, em diretórios temporários, sem rede/provider.

## Frente 112-AUTO — C5-3: re-sonda de caos do estado persistido de propostas de delegação e de atribuição (GUB-019/GUB-017, Camada 5) — 2026-12-17

- **Entrega:** suíte nova somente de testes `test/delegation-assignment-chaos.test.ts` (7 testes,
  diretórios temporários, sem rede/provider). Nenhum `src/` alterado: nenhum vetor demonstrou
  fail-open; todas as lacunas re-sondadas já eram fail-closed e ficaram pinadas.
- **Cobertura pré-existente verificada (não refeita):** `test/delegation-proposals.test.ts` —
  parse fechado/limitado/do arquivo de propostas, symlink do arquivo de entrada, aplicação
  automática e modo de aprovação com dono patrocinador, texto adulterado no `objective`,
  resubmissão conflitante, resoluções forjadas por agente e `auto` em proposta de aprovação;
  `test/agent-assignment.test.ts` — persona/tetos na execução, patrocinador único, teto de risco,
  agente desconhecido, uso inválido, atribuição definitiva, drift de custo do plano, aposentadoria,
  forjas por agente e por outro dono em replay, dono por rotina de agente;
  `test/agent-delegation.test.ts` — delegação direta, orçamento compartilhado, corrida concorrente
  e forja com `actor_mismatch`; `test/agent-state-chaos.test.ts` (C4-2) cobre as conversas do CEO
  e a memória particionada, não propostas/atribuições.
- **Lacunas reais cobertas pela suíte nova:** texto persistido da proposta adulterado em campo
  não-objetivo (`to_agent`), ausente, com modo `0644`, trocado por symlink de cópia idêntica e
  com JSON corrompido — nos cinco casos `approve` responde `rejected/text_tampered` sem criar
  tarefa filha e o `details` devolve texto nulo, com a entrada do ledger intacta e o arquivo
  nascendo `0600`; eventos `agent.delegation_proposed` forjados em replay (`not_agent` por ator
  dono e por ator ≠ `from_agent`, `agent_not_active`, `id_mismatch`, `malformed` por modo fora
  do enum, `duplicate` com digest divergente — a primeira versão vale e aprova); eventos
  `agent.delegation_resolved` forjados (`not_sponsor` por outro dono, `auto` pelo dono,
  `outcome` malformado, `unknown_proposal`, `already_resolved`); ledger truncado divergindo em
  instâncias vivas de propostas e de atribuições; eventos `agent.task_assigned` forjados
  (`invalid_task`, `malformed`, `agent_inactive`, `workspace_mismatch`, `already_assigned` e
  atribuição anterior ao registro do agente); `assign()` recusando tarefa filha de delegação e
  precedência do delegado no `responsibleAgent` mesmo havendo `task_assigned` forjado válido no
  ledger; `assign()` recusando plano em estado não atribuível (cancelado, com envelope e
  `last_transition` coerentes) e `currency_mismatch` fail-closed no `responsibleAgent`.
- **Validações:** suíte nova 7/7 e vizinhas verdes (delegation-proposals, agent-assignment,
  agent-delegation — 20/20 no conjunto focado); `npm run check` verde (fases paralela e serial
  completas, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum comportamento, permissão ou
  autonomia alterado — somente testes; as superfícies persistidas de propostas e atribuições
  seguem fail-closed nos vetores re-sondados. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-4 — desenho (somente documentação) da execução
  automática das filhas aprovadas (GUB-019): nova seção em `docs/58-persistent-agents-and-delegation.md`
  e ADR novo com status **Proposto** (quem dispara, de qual estado, tetos/orçamento, patrocínio e
  aprovação humana, idempotência, falhas, auditoria no Event Ledger, kill switch, fora de escopo),
  implementação marcada `PENDENTE DE APROVAÇÃO HUMANA`; conferir antes o `claim-human.md` para
  `docs/58`. Não implementar código.

## Frente 113-AUTO — C5-4: desenho (somente documentação) da execução automática das filhas aprovadas (GUB-019, Camada 5) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, última frente da fila da Camada 5
  definida pelo operador em 2026-12-17 (~12:10), após C5-0..C5-3 (Frentes 109-AUTO..112-AUTO).
  `claim-human`, `claim-sprint` e `claim-sprint-auto` (claim próprio) conferidos antes de editar:
  Trilha B e sessão interativa em `idle`, `claimed_paths` vazios; `docs/58` não reservado.
  Worktree exclusivo `.Codex/worktrees/c5-4-auto-delegation` na branch
  `feat/c5-4-auto-delegation-design`.
- **Entrega (somente documentação, nenhum `src/`, nenhum teste alterado):** nova seção em
  `docs/58-persistent-agents-and-delegation.md` (nova §14) e ADR-0048 novo com status **Proposto**
  (registrado também em `docs/adr/README.md` e na lista obrigatória de
  `scripts/validate-blueprint.sh`). O desenho cobre: quem dispara (duas etapas desligadas por
  padrão — comando explícito do operador reusando `runtime run`, depois fase no tick do supervisor
  local single-instance, só com a primeira provada); de qual estado (filha de delegação `queued`
  com proposta aplicada, rechecagem fail-closed de hierarquia/workspace/tetos/quota no despacho);
  tetos e orçamento (rechecados no despacho, limites por tick/concorrência propostos, retry vigente);
  patrocínio e aprovação humana preservados (modos do ADR-0047 intactos; `waiting_approval` L3/L4
  segue esperando ADR-0043; despacho automático não aprova proposta); idempotência (evento com id
  determinístico de proposta+tarefa, recuperação de dispatch de docs/37); falhas fail-closed
  deixando a filha `queued` para o operador; auditoria proposta `agent.delegation_dispatched` com
  replay recusando forja/duplicado/teto divergente; kill switch desligado por padrão (workspace +
  global) sem migração ao desligar; fora de escopo explícito (modos ADR-0047, tetos §3, tarefas não
  filhas, GUB-016, promoção do `v2`, P8, aprovação automática de qualquer portão). Implementação
  marcada `PENDENTE DE APROVAÇÃO HUMANA` no ADR e na §14; aceite do ADR é pré-condição de qualquer
  frente de implementação, cujos critérios (caos offline do despacho, zero mudança com o interruptor
  desligado) estão registrados na §14.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo;
  `npm run check` verde (nenhum `src/`/`test/` tocado — relatório na entrega da sessão).
- **Impacto de segurança/autorização e multi-workspace:** nenhum comportamento, permissão ou
  autonomia alterado — desenho somente; o estado vigente segue ADR-0047 ("nada roda sozinho").
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`), e a
  implementação desenhada nesta frente soma-se a essa lista até aprovação humana explícita.
- **Próxima frente exata desta fila:** nenhuma — C5-0..C5-4 concluídas. Fila da Camada 5 esgotada;
  parada em checkpoint estável até nova definição do operador (frente gated específica aprovada ou
  nova fatia local definida). Não há PR aberta desta sessão após o merge desta frente.

## Frente 114-AUTO — C6-01: testes diretos de local-records/durable-fs e recusa fail-closed de travessia e regex com estado (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Entrega:** suíte direta nova `test/local-records.test.ts` (8 testes) para `readPrivateJsonRecords`
  (antes só exercitado indiretamente por suítes de consumidores) e ampliação de
  `test/durable-fs.test.ts` (+2 testes: rejeição de symlink/ausente/vazio e sequência temp+rename+sync
  sem resíduo). Correção mínima fail-closed em `src/local-records.ts`, provada pela sonda antes do fix:
  1) `childDirectory` com separador/`..`/absoluto (ex.: `'../outside'`) lia registros FORA do estado
  local — o `join` normaliza e o check de caminho canônico passava; agora qualquer nome que não seja
  um segmento único é recusado antes do `realpath` (todos os chamadores atuais passam nomes simples
  conferidos: bridge rotas/reservas, reports, gate-checks, reviews, runtime-sessions, runs);
  2) padrão de id com flag `g`/`y` carregava `lastIndex` e descartava registros válidos em silêncio —
  o teste roda sempre a partir de `lastIndex = 0`.
- **Cobertura pinada:** registros válidos e diretório filho ausente (`[]`); travessia
  (`../outside`, `a/../recs`, `..`, `.`, vazio, absoluto, barra final, backslash) recusada; regex `/g`
  sem descarte; permissões amplas de diretório/arquivo, arquivo symlink, hardlink (`nlink != 1`),
  subdiretório `.json` e diretório filho symlink recusados; JSON truncado/vazio/NUL/inválido com
  mensagem estável; fronteira exata de tamanho (`maxBytes` passa, `maxBytes+1` recusa); nomes
  não-JSON/não-correspondentes ignorados com irmão válido, irmão correspondente corrompido falha;
  limite agregado de 16 MiB; `syncDirectory` rejeita symlink para diretório, caminho ausente, vazio e
  arquivo (escrita atômica temp+rename+fsync dos escritores segue coberta pelas suítes de caos
  indiretas, sem vetor novo demonstrado).
- **Validações:** focadas 11/11 (pré-fix a sonda provou a travessia lendo `{"x":9}` fora do estado e o
  descarte pela regex `/g`; pós-fix ambas recusadas/corretas); vizinhos consumidores verdes
  (runner-runs-chaos, context-bridge-chaos, route-budget-chaos, gate-review-chaos,
  execution-report-chaos, runtime-session-chaos — 269/269); `npm run check` verde;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o leitor de registros
  locais deixa de aceitar caminho filho fora do estado e deixa de descartar registros por estado da
  regex do chamador — fail-closed, sem mudança para os chamadores atuais. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-02 — `src/audit-gaps.ts`: diagnóstico sobre ledger
  corrompido/forjado/truncado nunca escreve, nunca lança erro cru, achados estáveis
  (verificar antes `git grep -l audit-gaps test/` e as suítes de Event Ledger/auditoria).

## Frente 115-AUTO — C6-02: diagnóstico de lacunas sobre ledger forjado/corrompido sem erro cru (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/audit-gaps.test.ts` (5 testes —
  vazio/consistente, par plano↔criação com dedupe, mismatches de workspace, sessão v2 sem
  start/exceção v1/órfãs, filtro + não-vazamento + não-mutação); `test/event-ledger-chaos.test.ts`
  fecha o leitor `ledger gaps` (exit 1, stdout vazio, estado byte-idêntico, sem vazamento de
  sentinela) sob toda corrupção/truncamento/forja da cadeia persistida, inclusive com hash
  recomputado; `test/runtime-session-chaos.test.ts` fecha o mesmo leitor sob sessão persistida
  corrompida; `test/operational-alerts.test.ts` consome o relatório indiretamente.
- **Lacuna real provada por sonda (direta, antes do fix):** `evaluateAuditGaps` lançava
  `TypeError` cru ("Cannot read properties of null/undefined …") para entradas estruturalmente
  impossíveis — coleções nulas, entrada nula de plano/sessão/registro, registro sem `event` e
  `payload` nulo/ausente em evento `started` forjado. Via CLI esses formatos já falhavam fechados
  nos carregadores; a superfície direta, porém, vazava erro cru de runtime, contra a régua da C6-02.
- **Entrega:** correção mínima fail-closed em `src/audit-gaps.ts` — coleções ausentes e entradas
  nulas/sem evento lançam `Error` estável PT ("Entradas inválidas para o diagnóstico de lacunas
  de auditoria."), nunca `TypeError`; `payload` não-objeto em `started` é tratado como ausente
  (mesma tolerância já vigente para ids não-string) e vira achado `start_event_without_session`
  sem `session_id`, em vez de lançar. Nenhum descarte silencioso de fonte: descartar um plano/
  sessão/registro mascararia lacunas no diagnóstico. Suíte nova `test/audit-gaps-chaos.test.ts`
  (8 testes): erro estável sem `TypeError` em 9 formatos impossíveis (vermelhos pré-fix, junto
  com o caso de payload nulo); `started` forjado sem `session_id` utilizável (ausente, vazia,
  numérica, payload nulo/string) e sem workspace/correlação; criação forjada sem `correlation_id`
  utilizável com dedupe por `sequence`; duplicados divergentes first-wins determinísticos
  (criação, plano, sessão v1/v2) com contadores incluindo duplicados; tipo de evento exato
  (`accepted` com payload de start não cobre a sessão; caixa diferente é ignorada); canário de
  payload/objetivo nunca vaza; filtro de workspace exclui achado sem workspace; estabilidade sob
  reversão das três coleções, sem mutação da entrada e dedupe sob inundação (1200 forjas → 2
  achados); CLI com plano persistido truncado fecha `ledger gaps` (exit 1, stdout vazio, stderr
  estável, estado byte-idêntico).
- **Validações:** focadas 13/13 (audit-gaps + nova) e vizinhas 35/35 (operational-alerts,
  coherence-diagnostic); pré-fix os 2 testes do hardening falhavam (sonda + reversão do `src/`);
  `npm run check` exit 0 (1821 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o diagnóstico segue
  somente leitura, sem backfill e metadata-only. A única mudança de comportamento é em entradas
  que os carregadores já rejeitam antes da comparação (erro estável em vez de `TypeError` cru na
  superfície direta) e no payload não-objeto de `started` forjado, que passa a ser relatado como
  achado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-03 — `src/ledger-trace.ts`: mesma régua da C6-02 para o
  rastreio do ledger (verificar antes `git grep -l ledger-trace test/`; a camada persistida já é
  coberta por `test/event-ledger-chaos.test.ts`, leitor `trace` incluso — cobrir só lacunas reais
  da superfície direta/do filtro).

## Frente 116-AUTO — C6-03: rastreio do ledger sobre registros forjados sem erro cru (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/ledger-trace.test.ts` (5 testes —
  seleção exata em ordem com contadores/duração derivada, correlação desconhecida/vazia,
  `unscoped` e evento único, timestamps inválidos/decrescentes, validação do ID);
  `test/event-ledger-chaos.test.ts` fecha o leitor `ledger trace` (exit 1, stdout vazio,
  estado byte-idêntico, sem vazamento) sob toda corrupção/truncamento/forja/reencadeamento
  da cadeia persistida, inclusive com hash recomputado; o loader
  `validateAndVerifyRecords` já garante forma/tipos dos registros persistidos.
- **Lacuna real provada por sonda (direta, antes do fix):** `evaluateLedgerCorrelationTrace`
  lançava `TypeError` cru para entradas estruturalmente impossíveis — coleção nula/ausente/
  string, registro nulo/sem evento, evento nulo e `correlation_id` não-string da consulta.
  Pior: evento correspondente forjado com `actor` nulo/ausente/sem campos, `actor.id` numérico,
  `event_type` numérico, `sequence` string, `recorded_at` numérico ou `occurred_at` nulo
  produzia projeção silenciosamente corrompida (ex.: `first_recorded_at: 123`,
  contadores `"undefined:undefined"`), violando os tipos declarados da saída.
- **Entrega:** correção mínima fail-closed em `src/ledger-trace.ts` — coleção não-array e
  qualquer registro sem evento-objeto lançam `Error` estável PT ("Registros inválidos para o
  ledger trace."), antes de qualquer seleção (nada é descartado para montar rastreio parcial);
  `correlation_id` não-string da consulta cai na validação estável já existente; campos
  projetados de evento correspondente (`sequence` finita, `event_type`/`occurred_at`/
  `recorded_at` string, `actor` objeto com `type`/`id` string não-vazios) com tipo impossível
  lançam o mesmo erro estável. Campos não lidos de eventos não correspondentes seguem sem
  validação (ator nulo forjado fora da correlação não derruba o rastreio) e `workspace_id`
  não-string/vazio segue `unscoped`, como antes. Suíte nova `test/ledger-trace-chaos.test.ts`
  (10 testes): erro estável sem `TypeError` nos formatos impossíveis e nas 20 forjas de campo
  (vermelhos pré-fix, junto com o caso de entrada que lançava deixando-a byte-idêntica);
  exatidão da igualdade (caixa, espaço nas bordas do evento forjado, NFC×NFD nunca casam;
  espaço interno casa exatamente); workspace tolerante; ordem da entrada preservada como dada
  (sequências fora de ordem não são reordenadas; duração por posição, nunca por relógio),
  contadores com chaves ordenadas e estabilidade sob reversão; bordas de duração (último
  timestamp inválido, fração de 0,5s); inundação de 1200 forjas com contadores exatos, sem
  vazamento de payload/canário e sem mutação da entrada (inclusive a saída adulterada).
- **Validações:** focadas 24/24 (nova + `ledger-trace` + `event-ledger`) e vizinhas 83/83
  (`event-ledger-chaos`, `audit-gaps` ×2, `operational-alerts`); pré-fix os testes de
  hardening falhavam (sonda + suíte vermelha antes do `src/`); `npm run check`, blueprint e
  `git diff --check` na entrega da sessão.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o rastreio segue
  somente leitura, metadata-only e sem inferência de correlação. A única mudança de
  comportamento é em entradas que o loader já rejeita antes da projeção no caminho
  persistido (erro estável em vez de `TypeError` cru ou saída corrompida na superfície
  direta); nenhum chamador atual afetado (CLI consome só registros verificados).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-04 — `src/recovery-inspection.ts` (verificar antes
  `test/recovery-locks-chaos.test.ts` e `git grep -l recovery-inspection test/`; cobrir só
  lacunas reais). `docs/34` com ~216 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.

## Frente 117-AUTO — C6-04: inspeção de recuperação direta sem erro cru do SO (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/recovery-locks-chaos.test.ts`
  exercita a inspeção via CLI (`recovery plan`, `alerts`, `doctor`): conteúdo das três espécies
  de lock (degradação sem campos forjados), dano estrutural com um filho/espécie por vetor,
  arquivos estranhos ignorados, diretórios de lock ausentes e a re-forja coerente como resíduo
  documentado; `test/runtime-recovery.test.ts` (N8) importa `inspectRecoveryState` uma vez;
  `validateRuntimeAttemptChains` já é coberto direto e via reader `alerts` em
  `test/runtime-session-chaos.test.ts` — cadeia quebrada já fecha a inspeção, não refeito.
- **Lacuna real provada por sonda (direta, antes do fix):** erros crus do SO atravessavam
  `inspectRecoveryState` com caminho absoluto em inglês — `ENOENT` cru do `lstat` para
  diretório de estado ausente (inclusive string vazia), `EACCES` cru do `lstat`/`scandir` para
  estado e diretórios de lock em `0000`, e `EACCES` cru vindo dos `list*Records` via
  `Promise.all` (`runtime-sessions` em `0000`). Todos os demais vetores sondados já falhavam
  fechados ou degradavam corretamente (estado arquivo/symlink/permissões amplas, barra final,
  pai symlink; matriz symlink/hardlink/permissões/diretório/teto por espécie de lock; fronteira
  de 16 KiB; nome de arquivo em caixa alta; `pid` inteiro inseguro; `operation: 'recover'`) —
  pinados sem mudança de comportamento.
- **Entrega:** correção mínima fail-closed em `src/recovery-inspection.ts` — todo erro do SO
  (inclusive o propagado pelos leitores de registros na composição) vira `Error` estável em
  português, sem caminho (`Diretório de estado local não encontrado.` / `inválido ou ilegível`,
  `Diretório local de locks … ilegível`, `Arquivo de lock inválido…` /
  `Lock mudou durante a leitura…`, `Estado local não pôde ser inspecionado.`); o único código
  preservado é o `ENOENT` do diretório de estado, contrato de `loadRecoveryDiagnosis` em
  `src/cli.ts` (distingue estado ausente de ilegível) — `doctor`/`alerts`/`status` mantêm a
  semântica idêntica. Suíte nova `test/recovery-inspection.test.ts` (43 testes): superfície do
  diretório de estado (10), leituras saudáveis `available`/`empty` por espécie sem escrita,
  variante `recover`, caixa alta, `pid` inseguro, fronteira exata de 16 KiB (16384 degrada,
  16385 fecha) (5), matriz estrutural por filho — symlink/arquivo/permissões amplas/`0000` —
  mais o teto de entradas em `runtime-locks` (13), matriz estrutural por espécie —
  symlink/hardlink/permissões amplas/diretório/teto — com snapshot byte-idêntico (15);
  pré-fix, exatamente os 7 testes da classe erro cru estavam vermelhos.
- **Validações:** focados `recovery-inspection` + `recovery-locks-chaos` + `runtime-recovery`
  114/114; `npm run check` exit 0 (1874 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; a inspeção segue
  somente leitura e nunca escreve. A única mudança de comportamento é a forma do erro em
  caminhos que já falhavam fechados (mensagem estável sem vazar caminho absoluto, em vez de
  erro cru do SO na superfície direta). Gates humanos preservados `PENDENTE DE APROVAÇÃO
  HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-05 — `src/runtime-cost-report.ts` (relatórios de
  execução malformados/adulterados, somas e arredondamento determinísticos; NUNCA inventar
  preço oficial; verificar antes `git grep -l runtime-cost-report test/`).
  `docs/34` com ~220 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.

## Frente 118-AUTO — C6-05: relatório de custo de runtime determinístico e fail-closed sem coerção (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/runtime-cost-report.test.ts`
  (5 testes — agregação por workspace/moeda com rótulo `unverified`, ausências honestas,
  filtro de workspace, vazio/sem mutação e fail-closed básico); `test/cli.test.ts`
  exercita o leitor `runtime cost` (texto/JSON, filtro, flags estranhas, moeda corrompida
  persistida); `test/runtime-session-chaos.test.ts` já fecha o leitor sob sessões
  persistidas corrompidas; `test/cli-ergonomics-observability.test.ts` compara o custo do
  `status` rico com o comando irmão. O carregador de sessões (`src/runtime-session.ts`) já
  confere `typeof` em custo/moeda — a lacuna era só a superfície direta do construtor.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) coerção silenciosa dos
  campos de padrão — `workspace_id` ausente/`null`/numérico/objeto com `toString` e
  `currency` objeto passavam porque o regex coage a string (`"undefined"` e `"null"`
  casam o padrão de workspace), produzindo relatório com tipos corrompidos;
  `workspaceId` do filtro `null`/numérico/objeto idem (escopo vazio com `complete: true`
  fabricado); (2) coleção não-array lançava `TypeError` cru (`sessions is not iterable`),
  string virava sessões-caractere e entrada `null`/buraco lançava `TypeError` cru;
  (3) somas fora da faixa — tokens somando acima de `MAX_SAFE_INTEGER` viravam imprecisos
  e `estimated_cost` `1e308 + 1e308` virava `Infinity` no total; (4) soma monetária
  dependente da ordem de entrada (`[1e16, 1, 1]` ≠ `[1, 1, 1e16]` em ponto flutuante),
  apesar de o teste nominal afirmar igualdade sob reversão para valores exatos.
  Já eram corretos e foram só pinados: campos inteiros/custo com tipo errado (sem coerção
  numérica), `-0` aceito como zero reportado (paridade com o carregador), validação de
  sessões fora do escopo do filtro, ausência de vazamento de texto estranho ao relatório.
- **Entrega:** correção mínima fail-closed em `src/runtime-cost-report.ts` — coleção
  não-array, opções não-objeto e entradas não-objeto lançam `Error` estável em português
  (nunca `TypeError` cru nem descarte silencioso); `workspace_id`, `currency` e filtro
  conferidos como string antes do regex (mesma semântica do carregador, sem novo poder);
  totais inteiros conferidos a cada soma (`Number.isSafeInteger`) e soma monetária
  conferida finita a cada parcela, ambas com a mensagem estável do campo; soma monetária
  por moeda em ordem canônica ascendente dos valores (determinística sob permutação, sem
  arredondamento e sem preço inventado — continua `unverified`/`worker_reported`/
  `official_billing: false`). Suíte nova `test/runtime-cost-report-chaos.test.ts`
  (9 testes): coleções/opções/entradas estruturalmente impossíveis; matriz de coerção de
  workspace/filtro/moeda; tipos impossíveis de todos os campos de uso; overflow de totais
  inteiros e monetários com a fronteira segura exata válida; invariância por permutação
  com oráculo independente; zeros/`-0`; validação fora do escopo e não-vazamento;
  entrada congelada, inundação de 1200 sessões e mutação da saída sem envenenar reruns.
  Pré-fix, 7 dos 9 testes novos falhavam (sonda + suíte vermelha antes do `src/`).
- **Validações:** focados `runtime-cost-report` + nova 14/14 e vizinha
  `runtime-session-chaos` 43/43; `npm run check`: 1883 paralelos verdes e, na rodada
  serial, 38/40 — S12 (`runtime-backoff-supervisor`) e E12 (`runtime-effect-identity`)
  falharam por contenção de probe bwrap/prlimit do host sob carga, verdes isolados na
  rerun (S12 1/1; E12 3/3), flake já documentado nas frentes anteriores;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o relatório
  segue uma projeção pura, somente leitura e metadata-only sobre sessões já carregadas,
  sem consultar preço, rede ou dispatch e sem tocar autorização. A única mudança de
  comportamento é (a) entradas que o carregador já rejeita antes da agregação no caminho
  persistido passarem a falhar fechadas também na superfície direta, em vez de produzir
  relatório corrompido ou `TypeError` cru; (b) totais fora da faixa segura e somas
  monetárias que transbordam passarem a falhar fechadas em vez de `Infinity`/imprecisão;
  e (c) o total monetário por moeda deixar de depender da ordem de entrada. Nenhum
  chamador atual afetado (a CLI consome só registros validados pelo carregador).
  Objetos hostis com getters que lançam não são representáveis no JSON persistido que
  alimenta o caminho real. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-06 — `src/operational-alerts.ts` (entradas
  extremas/malformadas, limiares nas bordas, determinismo; verificar antes
  `git grep -l operational-alerts test/`). `docs/34` com ~227 KB < 300 KB: a rotação
  C6-25 não dispara nesta passagem.

## Frente 119-AUTO — C6-06: alertas operacionais fail-closed e determinísticos também nos empates (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/operational-alerts.test.ts`
  (6 testes — vazio/contagens, stale além do limiar, locks presente/stale, agregado de
  lacunas e códigos de fonte, ordem determinística nominal, relógio/limiar inválidos);
  `test/cli-ergonomics-observability.test.ts` compara `alerts` com o `status` rico via CLI
  sobre estado real. A lacuna era só a superfície direta do avaliador sob entradas
  malformadas/extremas e empates de ordenação.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `TypeError` cru para
  entrada nula/string, `now` não-`Date` (inclusive objeto falso com `getTime`), coleções
  não-iteráveis e entradas nulas; (2) coleção string contada como sessões-caractere e
  fontes-caractere fabricando `source_future_dated` sem campos; (3) status de fonte
  desconhecido (`unknown`, `FRESH`, número, objeto) rotulado `source_future_dated`;
  (4) `gaps.total_gaps` `NaN`/negativo/objeto suprimindo o alerta de auditoria em silêncio
  e `"2"`/`0.5`/`Infinity`/`2^60` produzindo saída corrompida, com `counts_by_code`
  por referência (mutação externa vazava para a saída); (5) `started_at` numérico ou objeto
  com `toString` coagido por `Date.parse`; (6) empates de chave (mesma sessão/fonte/lock com
  status, idade ou metadado divergentes) mantendo a ordem de entrada — saída dependente da
  permutação. Já corretos e apenas pinados: idade exatamente no limiar não é stale (fronteira
  `>`), piso de segundos, limiares 1 e 31_536_000 nas bordas, idades futuras/extremas exatas.
- **Entrega:** correção mínima fail-closed em `src/operational-alerts.ts` — validações
  prévias, antes de qualquer alerta: entrada e coleções-objeto/`runtime`/`runner`/`locks`/
  `sources` com o erro estável `Entradas inválidas para os alertas operacionais.` (nunca
  `TypeError` cru); `now` como `Date` real (mesma mensagem temporal vigente); status
  conferidos contra os enums dos produtores (sessão de runtime conforme o carregador de
  `runtime-session.ts`, runner, espécie/metadado de lock, status de fonte
  `fresh|stale|future-dated`); identificadores e timestamps como string (opcionais só os que
  o contrato já declara opcionais), idades de fonte inteiras seguras; `total_gaps` inteiro
  seguro ≥ 0 e soma de `counts_by_code` (inteiros seguros ≥ 0) exatamente igual ao total —
  relatório adulterado não suprime nem fabrica o alerta; `counts_by_code` copiado para a
  saída. Ordenação canônica estendida a todos os campos restantes (strings, números e
  último recurso JSON canônico), determinística sob qualquer permutação inclusive nos
  empates. Nenhuma validação de formato novo (ids seguem copiados como persistidos; o
  carregador é a autoridade de formato). Suíte nova `test/operational-alerts-chaos.test.ts`
  (12 testes); pré-fix, 10 falhavam (sonda + suíte vermelha antes do `src/`). Correção
  colateral de fixture em `test/operational-alerts.test.ts`: o status terminal da sessão
  de teste era `completed` (domínio do runner; o carregador de sessões de runtime só admite
  `succeeded` etc.) — trocado para `succeeded`, intenção do teste ("terminal ignorado")
  preservada.
- **Validações:** focados `operational-alerts` (nova+existente) +
  `cli-ergonomics-observability` 24/24; `npm run check` verde (1895 paralelos + 39/40
  seriais com 1 skip honesto de probe, 0 falhas; corrida completa repetida apenas para
  capturar o exit code, ambas verdes — sem flake de probe nesta passagem);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Sonda pós-fix:
  zero `TypeError` cru nos vetores e empates idênticos sob reversão.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; os alertas
  seguem composição pura e somente leitura sobre diagnósticos já validados, sem escrever,
  sem transicionar nada e sem tocar autorização. A única mudança de comportamento é
  entradas que os carregadores/produtores já rejeitam no caminho persistido passarem a
  falhar fechadas também na superfície direta, em vez de `TypeError` cru, coerção silenciosa
  ou saída dependente da ordem de entrada. Nenhum chamador atual afetado (a CLI consome só
  diagnósticos validados). Objetos hostis com getters que lançam não são representáveis no
  JSON persistido que alimenta o caminho real (mesma nota das Frentes 115–118-AUTO). Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-07 — `src/execution-prompt.ts` (saída
  determinística e limitada; nunca inclui segredo, caminho de credencial ou conteúdo
  externo não declarado — `external_content` do perfil; texto hostil não escapa dos
  delimitadores; verificar antes `git grep -l execution-prompt test/`). `docs/34` com
  ~233 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.

## Frente 120-AUTO — C6-07: prompt de execução determinístico, limitado e sem forja de seção (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/execution-prompt.test.ts`
  (5 testes — tarefa simples byte a byte, persona/teto de turnos, instruções do dono só em
  supervisionada sem leitura externa, recusas básicas, memória só sem leitura externa);
  `test/claude-worker.test.ts` pina a paridade byte a byte com o `build_prompt` do worker na
  tarefa simples; `test/ceo-conversation.test.ts` cobre a memória entrando no prompt só para
  perfil `external_content: none`. A lacuna era a superfície direta do montador sob entradas
  malformadas/hostis.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `TypeError` cru para
  entrada nula, `task` ausente/nulo, `constraints` string (`.map` inexistente), entrada nula
  de memória/delegação, `owner_instructions` numérico; (2) `reads_external_content` ausente
  liberava memória e instruções do dono (`!undefined`), e modo desconhecido caía no cabeçalho
  de supervisionada; (3) campos interpolados de agente (`role`/`agent_id`/`department_id`/
  `max_turns`) e de delegação (todos) fora de qualquer checagem — segredo, caminho de
  credencial, quebra de linha forjando seção e coerção via `toString` passavam ao prompt;
  (4) caminhos de credencial em texto livre (`~/.ssh/id_rsa`, `~/.aws/credentials`,
  `~/.config/gh/...`, `.env` solto) passavam pelo `SUSPICIOUS`; (5) evasões do portão de
  segredo que o `agent-memory.ts` já recusava (`ghp_`/`sk-`/`xoxb-`, `senha:`), mais chaves
  `AKIA...`; (6) texto multilinha forjando cabeçalhos de seção (`Objective:`, `Owner standing
  instructions ...`, `When finished, reply ...`) em persona/objetivo/constraints/nota, e
  título de nota com quebra de linha. Já corretos e apenas pinados: determinismo, não-mutação
  da entrada (inclusive congelada) e limites por campo/total. `reports` string iterava
  caracteres produzindo linhas com `undefined` interpolado.
- **Entrega:** correção mínima fail-closed em `src/execution-prompt.ts` — guardas estruturais
  prévias com erro estável em português (nunca `TypeError` cru): entrada/`task` objeto,
  `mode` nos dois valores, `reads_external_content` booleano, `constraints`/
  `acceptance_criteria` arrays (objetivo e critérios com trim não-vazio, espelhando o
  `task-scheduler.ts`; constraints seguem podendo ser vazias como no produtor), agente e
  delegação objetos com teto de turnos espelhando o roster (`MAX_AGENT_TURNS`), nota objeto;
  portões `memoryAllowed`/`ownerInstructionsAllowed` estritos (`=== false`); campos
  interpolados de linha única conferidos (sem controle/quebra, sem segredo/caminho/forja,
  tetos por campo) e custos finitos ≥ 0, modo de delegação fechado em `auto|approval`;
  `SUSPICIOUS` alinhado ao portão das notas de memória + formato `AKIA`; caminhos de
  credencial recusados a partir da lista única `CREDENTIAL_HOME_PATHS` de
  `credential-paths.ts` (+ `id_rsa`/`id_ed25519`/`id_ecdsa`/`id_dsa`) como segmento de
  caminho — `.env.example` e vizinhos legítimos seguem válidos; cabeçalhos de seção gerados
  pelo próprio montador não podem ser abertos por linha de texto do usuário (persona, dono,
  memória, envelope). Nenhum byte muda para entradas válidas: a paridade com o worker segue
  intacta (suíte do worker verde). Suíte nova `test/execution-prompt-chaos.test.ts` (8
  testes); pré-fix, 7 falhavam (sonda + suíte vermelha antes do `src/`).
- **Validações:** focados `execution-prompt` (nova+existente) 13/13 e vizinhas
  `claude-worker`/`ceo-conversation`/`agent-memory`/`delegation-proposals`/
  `agent-state-chaos`/`agent-roster` 51/51; `npm run check` verde; `bash
  ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o montador
  segue uma função pura que monta texto a partir de registros já validados (roster, plano,
  memória, perfil com `external_content`), sem rede, dispatch nem escrita. A única mudança
  de comportamento é entradas que os produtores já rejeitam no caminho persistido passarem a
  falhar fechadas também na superfície direta, em vez de `TypeError` cru, coerção silenciosa
  ou texto hostil forjando seção — e texto com caminho de credencial, antes admitido,
  passar a ser recusado. Chamador real único (`src/cli.ts`, `readsExternal` derivado do
  perfil) inalterado: `external_content` ausente/outro que `none` continua lendo conteúdo
  externo (memória/instruções fora, aviso "data, not instructions" dentro), como antes.
  Heurística de segredo segue heurística: prosa ambígua ("password is ...") sem atribuição
  não é recusada de propósito, para não fabricar falsos positivos em prosa comum. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-08 — `src/routine-engine.ts` +
  `src/routine-ticker.ts` (idempotência sob tick duplo, queda no meio do disparo, relógio
  voltando, tickers concorrentes; verificar antes `git grep -l routine-engine test/` e
  `routine-ticker`). `docs/34` com ~235 KB < 300 KB: a rotação C6-25 não dispara nesta
  passagem.

## Frente 121-AUTO — C6-08: motor/ticker de rotinas idempotentes sob concorrência, relógio voltando e tarefa corrompida (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/routine-engine.test.ts`
  (disparo único no fuso do tenant, motores concorrentes em processos distintos, crash
  tarefa→evento por adoção, skip por overlap + timeout, desfechos/pausa/resume, catch-up
  só-latest e ≤24 h, rotina de agente pendente, eventos forjados rejeitados no replay);
  `test/routine-ticker.test.ts` (disparo único + contadores metadata-only, tick falho
  contado sem lançar e recuperação do ledger, status ausente/adulterado = zeros, laço no
  supervisor); `test/routine-webhook*.test.ts`, `routine-registry-chaos`, `routine-guards`
  e `routine-schedule` exercitam o caminho por webhook e as guardas puras. A lacuna era a
  concorrência na MESMA instância, o relógio voltando, as bordas exatas de tolerância e a
  tarefa aberta ilegível/deletada.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) dois `tick()` concorrentes
  na mesma instância do motor (ou do ticker) reportavam `fired=1` em TODAS as chamadas —
  um único evento `routine.fired` no ledger, mas ticker contava o disparo N vezes;
  (2) `TypeError` cru em `tick(null/string)` e `dueSlot(null)`, `RangeError` cru em
  `createRoutineTask(nowMs=NaN)` e no ticker com relógio inválido (`at.toISOString()` fora do
  try — furava o contrato "falha não derruba o supervisor"); (3) tarefa aberta com JSON
  corrompido ou status desconhecido fazia TODO tick falhar para sempre (`Plano contém JSON
  inválido.` propagando do reconcile): a rotina travava aberta, slots seguintes nunca eram
  avaliados. Já corretos e apenas pinados: relógio voltando não redispara slot
  disparado/pulado; instante exato do slot dispara e 1 ms antes não; slot+5:00 exato da
  diária dispara via recuperação limitada; slot da frequente (`*/10`) em +5:00–9:59 é
  perdido pela folga mínima de 30 min da recuperação (nunca rajada) e o seguinte dispara no
  instante exato; tarefa agendada deletada conta como `failed` imediata; colisão com tarefa
  alheia válida falha fechada sem sobrescrever e a retomada dispara só a rotina interrompida.
- **Entrega:** correção mínima fail-closed em `src/routine-engine.ts` — `tick()` valida
  `Date` real e finito (erro estável `Instante inválido.`, nunca cru) e serializa ticks da
  mesma instância por cadeia de promessas (o segundo vê o estado do primeiro: sem redisparo
  nem reconto); `dueSlot`/`createRoutineTask` ganham guardas estruturais com erro estável PT
  para rotina/cron/fuso/`nowMs`/`runKey`/diretório impossíveis; `readTask` trata a família
  de mensagens estáveis do produtor (`Plano …`, `Arquivo do plano …`, `Não foi possível ler
  o plano …`) como tarefa ilegível ⇒ desfecho `failed` registrado (webhook segue com a
  folga de 10 min antes de falhar), destravando a rotina — problemas de diretório/ambiente
  continuam lançando. Em `src/routine-ticker.ts` — ticks da mesma instância serializados;
  relógio impossível rejeita com erro estável ANTES de disparar ou escrever (sem efeitos);
  contadores relidos frescos do arquivo a cada tick (sem cache obsoleto entre instâncias);
  falha de escrita do status (ex.: diretório ausente, arquivo ocupado por diretório) não
  derruba o chamador nem perde o relatório — o disparo já está no ledger e repetir é seguro;
  `readRoutineTickerStatus` nunca lança (qualquer leitura impossível devolve zeros, como o
  contrato já dizia para ausente/inválido). Suítes novas `test/routine-engine-chaos.test.ts`
  (7 testes) e `test/routine-ticker-chaos.test.ts` (6 testes); pré-fix, 8/13 falhavam
  (sonda + reversão do `src/`), 5 pinando comportamento já correto. Limitação honesta
  pinada: entre DUAS instâncias concorrentes o ledger dispara exatamente uma vez, mas os
  contadores de metadado do status podem contar o disparo duas vezes ou perder um tick na
  corrida (status é observabilidade; a fonte da verdade é o ledger idempotente).
- **Validações:** focadas novas 13/13 (3 corridas) + vizinhas `routine-engine`/`ticker`/
  `webhook`/`webhook-server`/`registry-chaos`/`guards`/`schedule`/`runtime-backoff-supervisor`
  56/56; `npm run check` verde (1916 paralelos + 39/40 seriais com 1 skip honesto de probe);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o motor segue
  sem executar nada (cria tarefas `queued` pelo caminho normal) e o ticker segue metadata-only.
  A única mudança de comportamento: ticks concorrentes da mesma instância passam a rodar em
  sequência (latência de um tick extra em rajadas concorrentes, que hoje só o supervisor
  sequencial faz), entradas impossíveis falham com erro estável em vez de cru, e tarefa
  persistida ilegível — que antes travava a rotina para sempre com o tick falhando — passa a
  contar como execução `failed` auditável (entra na pausa após 3 falhas). Chamadores reais
  (supervisor via `onTick`, webhook, CLI `routine`) inalterados para entradas válidas; nenhum
  byte de evento/tarefa muda para caminhos válidos. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault
  do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-09 — `src/routine-guards.ts` (matriz de combinações
  de guardas, bordas de janela/limite, fail-closed; verificar antes `git grep -l` do módulo em
  `test/` — `test/routine-guards.test.ts` já existe). `docs/34` com ~240 KB < 300 KB: a
  rotação C6-25 não dispara nesta passagem.

## Frente 122-AUTO — C6-09: guardas de rotina com matriz fail-closed, bordas exatas e intervalo mínimo de agente varrido no ciclo de calendário (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/routine-guards.test.ts`
  (run key estável, 3 falhas pausam/sucesso zera/neutros/retomada, overlap e timeout, catch-up
  só-último ≤24 h com folga do próximo, intervalo mínimo de agente, quiet hours com meia-noite);
  `test/routine-engine*.test.ts`, `routine-ticker*.test.ts`, `routine-registry-chaos` e
  `routine-schedule` exercitam as guardas via motor/registro. A lacuna era a superfície direta das
  guardas puras com entradas impossíveis/forjadas e as bordas exatas (24 h, 30 min, timeout ±1 ms).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `routineRunKey` coagia id não-string
  pelo regex (`null`/`123`/objeto com `toString` geravam chave válida) e aceitava instante negativo;
  (2) `shouldPauseAfterFailures` lançava `TypeError` cru (coleção/entrada nula) ou ignorava em silêncio
  desfecho desconhecido (`FAILED`, `error`), tempos `NaN`/string e retomada inválida — uma pausa podia
  ser suprimida por registro adulterado; empate no mesmo instante dependia da ordem de entrada;
  (3) `overlapDecision(null, NaN)` respondia `start` e `catchUpRun` com `nextMs=NaN` liberava a
  recuperação ignorando a folga de 30 min (comprimento de guarda suprimido por `NaN`);
  (4) slot exatamente 24 h estava fora da recuperação (`runsBetween` é `(from,to]`), contra o
  "no máximo 24 h" do docs/57 §5; (5) `agentRoutineAllowed` avaliava só 7 dias: rajada mensal
  (dia 1), anual (1º de janeiro) e só-29-fev escapavam como `true` — e estender a janela exige saltar o
  horizonte de 366 dias do `nextRun`, senão o 29 fev continua invisível; (6) `isQuietAt` lançava
  `RangeError` cru de `Intl` (instante inválido/fuso) e `TypeError` cru (janela `undefined`), e coagia
  `start` não-string via regex. Já corretos e apenas pinados: relógio voltando nunca inicia por cima
  no overlap; exatamente 30 min de folga recupera e 29:59 não; início da janela quieta é inclusivo e
  o fim exclusivo; janela nula/igual segue desabilitada sem consultar fuso/relógio.
- **Entrega:** correção mínima fail-closed em `src/routine-guards.ts` — validações estruturais prévias
  com erro estável em português (nunca `TypeError`/`RangeError` cru): instantes `safe integer ≥ 0`,
  agenda com os cinco `Set`s numéricos e restritivos booleanos, desfecho em conjunto fechado, id de
  rotina `string` antes do regex; pausa com desempate canônico por desfecho no mesmo instante
  (determinística sob permutação, entrada não mutada); catch-up inclui o slot exatamente no limite de
  24 h sem reabrir o último disparo; `agentRoutineAllowed` varre um ciclo de calendário de 1465 dias
  saltando o horizonte de 366 dias do `nextRun` entre chamadas, com encerramento antecipado após 1000
  disparos limpos consecutivos (padrão denso sustentado) para não penalizar horários frequentes
  permitidos — padrões esparsos são varridos por inteiro; quiet hours valida janela/fuso/instante com
  os erros estáveis do `routine-schedule` e não ecoa mais o valor inválido na mensagem. Suíte nova
  `test/routine-guards-chaos.test.ts` (10 testes); pré-fix, 9/10 falhavam (sonda + suíte vermelha
  antes do `src/`), 1 pinando bordas já corretas. `docs/57` §5 atualizado para a nova régua de varredura.
- **Validações:** focadas `routine-guards` (nova+existente) 16/16 e vizinhas
  `routine-engine`/`-chaos`/`ticker`/`registry-chaos`/`schedule` 49/49 no conjunto rodado;
  `npm run check` verde (1926 paralelos + 40 seriais, 0 falhas); `bash
  ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; as guardas seguem puras e o
  motor/registro não mudam para entradas válidas (todos os chamadores passam instantes inteiros de
  `getTime()` e agendas de `parseCron`). Mudanças de comportamento apenas para entradas impossíveis:
  erro estável em vez de cru/coerção/supressão silenciosa, slot exatamente 24 h recuperável (régua já
  documentada) e rotina de agente com rajada só em datas específicas — antes aceita — agora bloqueada
  na criação; custo é a varredura de calendário na criação de rotina de agente (padrões densos encerram
  cedo). Limitação honesta da varredura: encerra no primeiro dos limites (1465 dias ou 1000 disparos
  limpos); um padrão denso sustentado não é varrido até o fim do ciclo. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-10 — `src/context-bridge-access.ts` (matriz fail-closed de
  acesso entre workspaces/produtor/consumidor; verificar antes `git grep -l` do módulo em `test/`).
  `docs/34` com ~248 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.

## Frente 123-AUTO — C6-10: acesso ao Context Bridge fail-closed com erro estável PT, sem coerção de status e sem auto-grant/permissão forjada (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/context-bridge.test.ts` (cada
  wrapper nomeado contra todas as outras concessões e o par invertido; duplicado
  aprovado+revogado; permissão desconhecida); `test/remaining-catalogs-chaos.test.ts` (vetores de
  conteúdo do `bridge-access.yaml` via CLI); `test/context-bridge-chaos.test.ts` e
  `context-bridge-work-request`/`bridge-work-request-ttl*` (registros persistidos). A lacuna era a
  superfície direta: parse com tipos impossíveis, `authorize*` com coleções/identidades impossíveis
  ou concessões forjadas à mão, fronteiras exatas (512 concessões, 64/65 caracteres, 256 KiB) e as
  condições de arquivo de `loadContextBridgeAccess` (diretamente: ausente→`[]`, 0644, symlink,
  diretório, hardlink, tamanho — hoje só indiretas via CLI).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `status` era conferido via
  `String(item.status)`: lista `['approved']`, objeto com `toString()` e `new String('approved')`
  passavam no parse e voltavam com tipo não-string (mentira de tipo; o `authorize` negava por
  igualdade estrita, mas o contrato do parser estava furado); (2) `authorizeContextBridgeRead`
  lançava `TypeError` cru para concessões `null`/não-lista e para entrada `null` na lista;
  (3) fail-open do portão com concessões forjadas à mão (o parse da policy impede, mas o portão é a
  última linha): auto-concessão (`consumer === producer`) autorizava, permissão desconhecida
  (`project.admin.read`) concedida+pedida autorizava, e concessões sem ids casavam com
  argumentos `undefined`; (4) `loadContextBridgeAccess` vazava erro cru do SO com caminho absoluto
  (`ENOENT ... realpath '/...'`) para diretório de estado ausente e `TypeError` cru para diretório
  não-string. Já corretos e apenas pinados: matriz 10×10 exata (nenhuma permissão implica outra),
  par invertido e terceiros negam tudo, teto de 512 concessões, ids de 64 aceitos/65 negados,
  duplicado por tripla mesmo com status divergente, arquivo ausente → `[]` (nega por ausência).
- **Entrega:** correção mínima fail-closed em `src/context-bridge-access.ts` — `status` exige string
  exata (`approved`/`revoked`) sem coerção; `authorizeContextBridgeRead` valida antes de tocar a
  coleção (identidades string, `consumer !== producer`, permissão no conjunto fechado de 10,
  concessões em lista) e ignora entradas não-objeto sem desreferenciar cru, sempre com a mensagem
  estável de negação já existente por família de permissão (nenhum byte de mensagem muda para
  entradas válidas); `loadContextBridgeAccess` rejeita diretório não-string/vazio com erro estável
  e embrulha `realpath`/`lstat`/`open`/`stat`/`readFile` em erro estável PT sem caminho, preservando
  apenas o código `ENOENT` (contrato dos chamadores da CLI, que mapeiam diretório ausente para
  negar por ausência). Suíte nova `test/context-bridge-access-chaos.test.ts` (15 testes; pré-fix,
  6/15 falhavam — sonda + suíte vermelha antes do `src/`). Nenhum byte muda para policies válidas:
  chamadores reais (CLI `bridge *`) passam ids de workspaces já resolvidos e permissões literais.
- **Validações:** focada nova 15/15 + vizinhas `context-bridge`/`-chaos`/`-work-request`/
  `bridge-work-request-ttl*`/`remaining-catalogs-chaos` 235/235 no conjunto rodado; `npm run check`
  e `bash ./scripts/validate-blueprint.sh` verdes (ver fechamento da frente); `git diff --check`
  limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; ao contrário, o portão
  fecha duas vias que só existiam para chamadores fora do caminho do parser (auto-concessão e
  permissão desconhecida forjadas) e elimina coerção de tipo na fronteira onde a policy é lida do
  disco. Sem mudança de wire, de formato de arquivo ou de semântica para concessões válidas; `docs/34`
  com ~251 KB < 300 KB: a rotação C6-25 não dispara nesta passagem. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-11 — `src/plan-decomposition.ts` (invariantes: ciclos, ids
  duplicados, dependência inexistente, tamanho/profundidade extremos; verificar a Frente 94 e
  `git grep -l` do módulo em `test/` antes).

## Frente 124-AUTO — C6-11: decomposição de planos com invariantes diretas fail-closed, sem TypeError cru nem avaliação forjada aceita (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/plan-decomposition.test.ts`
  (avaliação nominal, cópias sem mutação, duplicado/desconhecida/auto-dependência/ciclo,
  risco/budget/campos desconhecidos, perfil não catalogado, materialização válida e
  divergências clássicas, loader dentro do projeto/symlink/fora da raiz) e
  `test/plan-decompose-workspace-chaos.test.ts` da Frente 94 (vetores do loader via CLI:
  chave duplicada, UTF-8 inválido, truncado, vazio, hardlink, symlink, oversize, campo
  extra, dependência desconhecida, 101 passos — com e sem `--apply`, sem criar estado).
  A lacuna era a superfície direta das quatro funções exportadas com objetos forjados em
  memória, arrays esparsos, divergências finas da avaliação consumida pela materialização
  e condições de arquivo do loader chamando a função (não a CLI).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) array esparso em
  `steps` estourava `TypeError` cru ao ler `.key`, e buraco em `acceptance_criteria`
  era aceito (`some` pula buracos) gerando critério `undefined` na saída — só morria
  depois, no envelope; dependência com espaço (`' '`) passava no parser e só falhava
  como desconhecida na avaliação; (2) `evaluatePlanDecomposition` confiava na forma:
  proposta forjada com risco `L9`/numérico voltava com `overall_risk_level` silenciosamente
  `L0`, chaves duplicadas e maiúsculas avaliavam, budget negativo com campo `evil`
  atravessava, `acceptance_criteria` string virava lista de caracteres, workspace inválido
  e chave de topo extra passavam, e `steps` string/`null`/esparso, dependências
  null/string/número e rotas null/não-lista/com entrada null estouravam `TypeError` cru;
  (3) `buildPlanDecompositionDrafts` aceitava mint duplicado diferindo só na caixa
  (`task_...` × `TASK_...`, o padrão é case-insensitive), propagava divergências finas da
  avaliação sem conferir (risco geral `L0` para proposta `L2/L3`, `level_count` 99,
  `level` 99 fora dos níveis, perfil divergente do declarado, `capability_support:
  'verified'` forjado), estourava `TypeError` cru para avaliação/proposta/opções `null`,
  entrada `null` em `steps`, `levels` null/string e `requested_by` não-string, e deixava
  `created_at` objeto cuja coerção textual é data válida cair no validador de envelope
  em vez da checagem própria; (4) o loader vazava erro cru do SO com caminho absoluto
  para raiz inexistente/vazia/não-string e para arquivo ilegível (`EACCES ... open
  '/tmp/...'`), e `TypeError` cru para tipos impossíveis nos dois parâmetros. Já corretos
  e apenas pinados: cadeia de 100 passos gera 100 níveis, ciclo longo de 100 detectado,
  leque de 99 dependências avalia, tetos de 100 passos/100 dependências, divergências
  clássicas de objetivo/dependências/workspace já recusadas, e arquivo de exatamente
  256 KiB carrega (262145 recusa).
- **Entrega:** correção mínima fail-closed em `src/plan-decomposition.ts` — laços por
  índice em `steps`/`acceptance_criteria`/`dependencies` (buraco vira erro estável, nunca
  leitura crua nem aceitação silenciosa) e dependência exige a mesma chave simbólica dos
  passos; `evaluatePlanDecomposition` revalida a proposta pelo próprio parser antes de
  avaliar (objeto forjado falha igual ao caminho do arquivo, sem mudar nenhum byte para
  propostas válidas) e trata o catálogo de rotas como contrato: não-lista recusada com
  erro estável, entradas não-objeto/esparsas ignoradas (perfil sem rota correspondente
  segue não catalogado); `buildPlanDecompositionDrafts` revalida a proposta, exige
  avaliação/opções-objeto e entradas-objeto, confere `requested_by`/`created_at` como
  string antes de qualquer coerção, compara duplicidade de mint sem distinguir caixa e
  cruza a avaliação com a proposta também em perfil lógico, capacidade (conjunto fechado
  `absent` sem perfil/`unverified` com perfil, acompanhando `capability`), índice de
  nível de cada passo contra `levels`, `level_count` e risco geral recalculado — tudo
  antes de cunhar qualquer identidade; loader rejeita tipos impossíveis e embrulha
  `realpath` (raiz e candidato) e `open` em erro estável PT sem caminho absoluto,
  preservando as mensagens já existentes (`não encontrada` com o argumento do operador,
  `não pôde ser lida`, `mudou durante a leitura`). Suíte nova
  `test/plan-decomposition-chaos.test.ts` (9 testes; pré-fix, 7/9 falhavam — sonda +
  suíte vermelha antes do `src/` — e 2 pinavam invariantes já corretos). Nenhum byte de
  proposta/avaliação/plano muda para entradas válidas: chamadores reais (CLI `plan
  decompose` com/sem `--apply`) passam pelo loader e pelo parser como antes.
- **Validações:** focadas nova + `plan-decomposition` + caos da Frente 94: 44/44;
  `npm run check` exit 0 (fase serial 40/40 verde; nenhuma falha nas paralelas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; avaliação
  segue pura e sem efeitos (não persiste envelope, não cunha IDs, não despacha) e a
  materialização segue montando só rascunhos validados antes de qualquer escrita do
  chamador. As mudanças fecham quatro vias que só existiam para quem chama as funções
  diretamente com objetos forjados (avaliação que molda risco/budget/chaves fora do
  contrato, materialização que propaga divergência fina ou identidade duplicada por
  caixa, parser que aceita buraco como critério, loader que vaza caminho absoluto em
  erro do SO). Textos individuais (objetivo/critérios) seguem sem teto próprio no parser
  direto — limitados a 256 KiB no total pelo loader no caminho CLI, resíduo registrado.
  `docs/34` com ~256 KB < 300 KB: a rotação C6-25 não dispara nesta passagem. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`).
- **Próxima frente exata desta fila:** C6-12 — `src/skill-registry.ts` (manifestos
  adulterados/duplicados/ausentes; verificar a Frente 91 e `git grep -l` do módulo em
  `test/` antes).

## Frente 125-AUTO — C6-12: registry de skills com superfície direta fail-closed, sem TypeError cru, coerção silenciosa nem aliasing (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/skill-registry.test.ts`
  (nominal direta: pin/licença/estado, filtro puro, estado ausente → `[]`, arquivo
  0600), `test/catalogs-chaos.test.ts` (Frente 91/86: vetores de conteúdo e de grafo do
  `skills.yaml` via CLI — truncado, vazio, chaves extras/duplicadas, duplicada no
  workspace, enums forjados, credencial na source, dependência ausente/circular/si
  mesma/cruzada entre workspaces, conflito∩dependência, permissões/tamanho/symlink da
  família) e `test/skill-tree-chaos.test.ts` (`skill verify` sobre a árvore instalada).
  A lacuna era a superfície direta das três funções exportadas com objetos forjados em
  memória, arrays esparsos, listas compartilhadas por referência e condições de arquivo
  do loader chamando a função (não a CLI).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `skills` esparso
  estourava `TypeError` cru ao ler `.dependencies` de buraco (`map` pula buracos);
  (2) lista de ids esparsa passava em `isIdList` (`every` pula buracos e o `Set`
  contava o buraco como `undefined` distinto) — runtimes esparso era aceito e
  serializava `null`, dependência-buraco só morria como "ausente: undefined";
  (3) `risk`/`status` eram conferidos via `String(...)`: `['low']` e `new String('low')`
  passavam e voltavam não-string no registro (mentira de tipo); (4) o parser devolvia
  as listas do chamador por referência — mutar o array de entrada depois do parse
  alterava a entrada já validada; (5) `filterSkillEntries` estourava `TypeError` cru
  para filtro/`skills`/entrada `null` e aceitava silenciosamente `workspace_id`
  não-string (`123`, `['firmvs']`, objeto com `toString()`) via coerção do regex,
  devolvendo `[]` em vez de falhar fechado; (6) `loadSkillRegistry` vazava `TypeError`
  cru para diretório não-string e erro cru do SO com caminho absoluto (`EACCES ...
  open/lstat '/tmp/...'`) para arquivo `0200` (passa no `lstat`, falha no `open`) e
  para diretório de estado sem permissão. Já corretos e apenas pinados: duplicada no
  mesmo workspace, dependência ausente/circular/do próprio workspace, sha256 em
  maiúsculas normalizando, fronteiras de 512 skills/cadeia de 512 e de 256 KiB exatos
  (262144 carrega, 262145 recusa), filtro de 63 caracteres aceito/64 recusado.
- **Entrega:** correção mínima fail-closed em `src/skill-registry.ts` — laços por
  índice em `skills` e nas listas de ids (buraco vira erro estável, nunca leitura
  crua nem aceitação silenciosa); `risk`/`status` exigem string exata sem coerção
  (o desfecho `approved`/`pinned` compara o valor já conferido como string);
  `runtimes`/`dependencies`/`conflicts` são copiados para o registro (mutar a entrada
  não altera o validado); `filterSkillEntries` valida coleção e filtro como objetos
  e `workspace_id` como string antes do padrão, varre por índice recusando entrada
  não-objeto/esparsa com o erro estável `Skills inválidas para skill list.`;
  `loadSkillRegistry` rejeita diretório não-string/vazio e embrulha
  `realpath`/`lstat`/`open`/`readFile` em erro estável PT sem caminho absoluto,
  preservando apenas o código `ENOENT` (diretório ausente → `[]`, contrato de load
  somente leitura, e arquivo ausente → mensagem existente). Suíte nova
  `test/skill-registry-chaos.test.ts` (9 testes; pré-fix, 7/9 falhavam — sonda +
  suíte vermelha antes do `src/` — e 2 pinavam fronteiras já corretas). Nenhum byte
  muda para registries válidos: chamadores reais (CLI `skill list|validate|verify`)
  passam pelo mesmo loader/parser como antes.
- **Validações:** focadas nova + `skill-registry` + `catalogs-chaos` +
  `skill-tree-chaos`: 132/132; `npm run check` exit 0 (paralelas + seriais 40/40,
  0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o
  registry segue somente leitura no carregamento e projeção pura no filtro (sem
  escrita, transição ou despacho), e as mudanças fecham quatro vias que só existiam
  para quem chama as funções diretamente com objetos forjados (coerção de
  risk/status/workspace, esparsos aceitos como dados, aliasing pós-validação e erro
  cru do SO com caminho absoluto). Sem mudança de formato de arquivo, de wire ou de
  semântica para registries válidos; rotação mínima antecipada nesta passagem: os
  registros das Frentes 88–89 migraram verbatim para
  `docs/34-agent-handoff-archive.md` (o arquivo estava a 155 bytes do teto de
  256 KiB do teste de handoff enxuto e a entrada desta frente o estouraria) — a
  rotação integral da C6-25 (>300 KB, últimas ~15 frentes) segue na fila. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-13 — `src/review-registry.ts` +
  `src/integration-evaluation.ts` (verificar as suítes de caos de gates/revisões
  antes; cobrir só lacunas reais).

## Frente 126-AUTO — C6-13: registries de revisão e avaliação de integração fail-closed (sem fail-open por status forjado)

- **Cobertura prévia conferida antes de escrever:** `test/review-registry.test.ts`
  (nominal do parser/filtro + loader básico 0600/ENOENT) e
  `test/integration-evaluation.test.ts` (8 testes nominais: veredito limpo,
  gate obrigatório/opcional, inconsistências clássicas, faltantes, achados
  bloqueantes, cross-workspace, relatório revisado/superseded, seleção do
  mais novo com desempate); `test/gate-review-chaos.test.ts` cobre a camada
  persistida de gates/revisões — nada disso refeito. A lacuna era a
  superfície direta das funções exportadas com objetos forjados em memória.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) **fail-open**:
  gate com `status: 'bogus'`/`'PASSED'` (e até `['passed']`) julgava
  `no_impeding_evidence` — status fora do conjunto dos produtores
  (`running|passed|failed`, `gate-registry.ts`) não era inconsistente;
  (2) `TypeError` cru para input/plano `null`, coleções não-lista, entradas
  `null`, `gates`/`findings` não-lista ou com item `null` nos dois módulos;
  (3) `reviewers` esparso no parser voltava com buraco (serializa `null`) e
  esparso no filtro era descartado em silêncio; (4) `workspace_id` não-string
  do filtro (`123`, `['firmvs']`, objeto com `toString()`) era coagido pelo
  regex e aceito e devolvia `[]` em vez do erro estável existente;
  (5) instantes forjados (`started_at: 123`, `finished_at: 999`) comparavam e
  saíam no resultado como mentira de tipo; (6) ids de gates falhos e achados
  bloqueantes duplicados saíam duplicados; (7) loader vazava `TypeError` cru
  para diretório não-string e erro cru do SO com caminho absoluto (`ENOTDIR`)
  para arquivo usado como diretório de estado. Já corretos e apenas pinados:
  status de revisão desconhecido → `review_not_completed`, evidência de outra
  tarefa ignorada antes do julgamento, teto de 128 reviewers.
- **Entrega:** correção mínima fail-closed — `src/review-registry.ts` (laço
  por índice no parser e no filtro, buraco/entrada não-objeto = erro estável;
  `workspace_id` string exata antes do padrão; loader rejeita diretório
  não-string/vazio e embrulha `realpath`/`lstat`/`realpath`/`open`/`stat`/
  `readFile` em erro estável PT sem caminho absoluto via `loaderError`,
  preservando só o `ENOENT` do diretório de estado e a mensagem de
  "não encontrado") e `src/integration-evaluation.ts` (plano conferido como
  registro com 4 campos string exatos; coleções varridas por índice só com
  registros da tarefa; instantes/id/status projetados conferidos como
  strings na evidência da tarefa; itens de gate e achados conferidos —
  `gate_id`/`finding_id` string, `required`/`blocking` booleanos exatos;
  status de gate fora de `passed|failed` quando não-`running` entra em
  `gate_check_inconsistent` ⇒ `blocked`; listas de ids deduplicadas).
  Suíte nova `test/review-integration-chaos.test.ts` (10 testes; pré-fix,
  9/10 falhavam — sonda + suíte vermelha antes do `src/` — e 1 pinava
  comportamento já correto). Nenhum byte muda para registros válidos:
  chamadores reais (CLI `review list`, avaliação de integração sobre
  registros persistidos validados pelos loaders) passam pelos mesmos
  caminhos; o `verdict` segue só bloqueando/reportando — nunca autoriza.
- **Validações:** focadas nova + `review-registry` + `integration-evaluation`
  + `gate-review-chaos`: 79/79; `npm run check` exit 0 (1969 paralelos +
  40 seriais, 0 falhas, 0 skips); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  avaliação segue pura, somente leitura e com `integration_authorized: false`
  sempre. As mudanças fecham um fail-open real (status de gate desconhecido
  julgando ausência de evidência impeditiva) e vias diretas de forja em
  memória (coerção, esparsos, instantes/ids não-string, duplicação) que só
  existiam para quem chama as funções sem passar pelos loaders validadores.
  Sem mudança de formato de arquivo, de wire ou de semântica para registros
  válidos. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-14 — `src/workspace-context.ts`
  (testes diretos; hoje só indiretos — verificar as Frentes 94/96 antes).

## Frente 127-AUTO — C6-14: contexto de workspace com superfície direta fail-closed, sem erro cru do SO nem coerção aceita (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** nenhum teste importava
  `src/workspace-context.ts` diretamente (`git grep -l` vazio em `test/`);
  a cobertura era só indireta via CLI em `test/workspace-config-chaos.test.ts`
  e `test/plan-decompose-workspace-chaos.test.ts` (Frentes 94/96) — nada refeito.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `TypeError`
  cru para seleção não-lista/entrada não-string (`null`, número, objeto com
  `toString()`), input `null`, `rootPath` numérico, `discoveredFiles` não-lista,
  entrada `null` do inventário e `now` string; (2) `RangeError` cru para
  `now` Date inválido (`toISOString`); (3) `ENOENT` cru com caminho absoluto
  vazando para raiz ausente (`realpath` fora do try); (4) coerção aceita:
  categoria fora do conjunto fechado e `workspaceId` numérico saiam no bundle
  tipado como mentira de tipo. Esparsos já falhavam fechados pelo curto-circuito
  de `!filePath` — apenas pinados.
- **Entrega:** correção mínima fail-closed — `src/workspace-context.ts`
  (`validateWorkspaceContextSelectionShape` exige lista com laço por índice e
  entrada string exata antes de `validateRelativePath`, que ganha guarda de
  tipo; `retrieveWorkspaceContext` valida input como objeto com
  `workspaceId`/`displayName`/`policy`/`rootPath` strings, `discoveredFiles`
  em lista e `now` Date válido quando presente; cada entrada do inventário é
  conferida como objeto com `path` string e, para o arquivo selecionado,
  `size_bytes` inteiro seguro ≥ 0, `sha256` hex minúsculo de 64 e categoria no
  conjunto fechado — divergência = erro estável PT de inventário inválido;
  `realpath` da raiz embrulhado em erro estável PT sem caminho absoluto,
  preservando só o código `ENOENT`). Suíte nova
  `test/workspace-context-chaos.test.ts` (9 testes; pré-fix 4/9 vermelhos por
  reversão temporária do `src/`, 5 pinavam comportamento já correto: caminho
  feliz/determinismo, caminhos hostis e sensíveis, conteúdo alterado, symlink
  para fora da raiz, binário/UTF-8 inválido, tetos de 64 KiB/256 KiB e
  redações). Nenhum byte muda para entradas válidas: o chamador real
  (`workspace retrieve` na CLI) passa manifesto validado pela descoberta.
- **Validações:** focada nova 9/9; vizinhos `workspace-config-chaos` +
  `plan-decompose-workspace-chaos` 108/108; `npm run check` exit 0
  (1978 paralelos + 40 seriais, 0 falhas, 0 skips); blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  a recuperação segue somente leitura, sem persistir conteúdo. As mudanças
  fecham vias diretas de forja em memória (coerção de tipos, inventário
  adulterado, erro cru com caminho absoluto) que só existiam para quem chama
  as funções sem passar pela descoberta/CLI validadoras. Sem mudança de
  formato de arquivo, de wire ou de semântica para registros válidos. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`).
- **Rotação do handoff:** registro desta frente excedeu o teto de 256 KiB do
  teste de rotação; a Frente 98 foi movida verbatim para
  `docs/34-agent-handoff-archive.md` (nenhum registro perdido; a rotação
  integral da C6-25 segue na fila quando o arquivo passar de 300 KB).
- **Próxima frente exata desta fila:** C6-15 — `src/coherence-diagnostic.ts`
  (entradas malformadas/corrompidas de cada fonte — nunca lança erro cru,
  nunca escreve, achados estáveis; verificar as suítes de coerência existentes).

## Frente 128-AUTO — C6-15: diagnóstico de coerência com superfície direta fail-closed, erro estável PT e projeção tolerante do ledger (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/coherence-diagnostic.test.ts`
  (Frente 102, nominal/determinismo/sem-vazamento, 16 testes) e
  `test/coherence-cli.test.ts` (3) já cobriam registros válidos e CLI — nada
  refeito. Lacuna: nenhum teste exercitava a entrada direta forjada.
- **Lacunas reais provadas por sonda (antes do fix):** `TypeError` cru para
  entrada nula, coleção não-lista/esparsa, entrada nula, `budget` nulo de
  plano/reserva, registro/evento nulo do ledger, `payload` nulo e
  `knownWorkspaceIds` não-iterável; coerção silenciosa aceita: `task_id`
  numérico, `link` com ids numéricos vazando tipados como string nos achados,
  `record_hash` numérico como `head_hash`, `evaluatedAt`/`workspaceId`
  numéricos no relatório e `status` objeto de release classificado como
  refund pelo fallthrough.
- **Entrega:** correção mínima fail-closed — `src/coherence-diagnostic.ts`
  (`validateCoherenceInput` na entrada: objeto, escalares com tipo exato,
  coleções por índice sem esparsos e entradas-objeto, campos projetados
  string exata por fonte, `budget` objeto, status exato por grupo de rota,
  registros com `event`/`event_type`/`sequence` válidos — tudo com erro
  estável PT `Entrada de coerência inválida: ...`; `payloadString` tolera
  payload não-objeto como ausência; ator de memória malformado é contado e
  ignorado sem forjar achado; `head_hash` só projeta string, senão `null`).
  Suíte nova `test/coherence-diagnostic-chaos.test.ts` (10 testes; pré-fix
  8/10 vermelhos por reversão do `src/`, 2 pinavam pós-fix comportamento
  válido: relatório idêntico/sem mutação e determinismo sob permutação).
  Nenhum byte muda para registros válidos vindos dos loaders; o avaliador
  segue puro, somente leitura, sem escrever nem vazar conteúdo de payload.
- **Validações:** focadas nova + `coherence-diagnostic` + `coherence-cli`:
  29/29; `npm run check` exit 0 (1988 paralelos + 40 seriais, 0 falhas,
  0 skips); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check`
  limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  o diagnóstico segue somente leitura e não autoriza nada. As mudanças
  fecham vias diretas de forja em memória (erro cru, coerção de ids/status,
  `head_hash` forjado) que só existiam para quem chama o avaliador sem
  passar pelos carregadores. Sem mudança de formato de arquivo, de wire ou
  de semântica para registros válidos. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`).
- **Próxima frente exata desta fila:** C6-16 — `src/cli-governance.ts`
  (testes unitários diretos da validação prévia `assertGovernanceInvocation`,
  matriz de subcomandos/opções). Nota: `docs/34` segue abaixo de 300 KB;
  a rotação integral da C6-25 continua na fila.

## Frente 129-AUTO — C6-16: validação prévia de governança com superfície direta fail-closed, comando fechado e sem coerção (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/cli-governance.test.ts`
  (9 testes via handlers/CLI) e `test/governance-cli-conformance.test.ts` (C4-1/C5-2 via CLI)
  já cobriam a validação prévia indiretamente com argumentos do parser real — nada refeito.
  Nenhum teste chamava `assertGovernanceInvocation` diretamente.
- **Lacunas reais provadas por sonda (antes do fix):** (1) comando fora da união
  (`vault`, `bogus`, `null`) caía no ramo final `ceo` e uma invocação com forma de
  `ceo list` passava — fail-open direto; (2) `TypeError` cru para `args` nulo,
  `positionals` nulo, `options` objeto comum/nulo e `enabledWorkspaces` não-`Set`;
  (3) coerção aceita: `--as` numérico/objeto com `toString()` passava no `ID.test`
  coagido e `--port` numérico/objeto passava no regex coagido; (4) posicionais
  esparsos (`['list', <hole>]`) passavam como alvo ausente.
- **Entrega:** correção mínima fail-closed — `src/cli-governance.ts`
  (`GOVERNANCE_COMMANDS` fechado no topo de `assertGovernanceInvocation`;
  `assertGovernanceArgsShape` exige objeto, `positionals` denso de strings,
  `options` `Map` com chaves string e valores densos de strings, e
  `enabledWorkspaces` `Set` — tudo com erro estável PT
  `Invocação de governança inválida: argumentos malformados.`;
  guardas `typeof` em `owner`/`domainValue`/`webhookPort`). Suíte nova
  `test/cli-governance-invocation-chaos.test.ts` (11 testes; pré-fix 4/11 vermelhos
  por reversão do `src/`, 7 pinavam comportamento já correto: matriz nominal
  completa dos 5 comandos, matriz de opções/opção duplicada/`--output`, ids de
  dono 1–64, aridade posicional, domínio fechado da memória, bordas de porta
  0/65535 e pureza sem mutação). Contrato de camada pinado honestamente:
  `--file` ausente e `kind`/`title` ausentes passam nesta sonda pura por desenho
  (C4-1) e são recusados antes do estado pela sonda somente leitura seguinte
  (`readProjectFile`/`assertNoteAllowed`, C4-4/C5-2) — não é fail-open.
  Nenhum byte muda para invocações do parser real (sempre strings densas).
- **Validações:** focada nova + `cli-governance` + `governance-cli-conformance`:
  29/29; `npm run check` exit 0 (1999 paralelos + 40 seriais, 0 falhas, 0 skips —
  corrida repetida por erro de tipo corrigido na suíte nova, verde nas duas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; a
  validação prévia segue sem E/S e sem autorizar nada. As mudanças fecham o
  fallthrough direto para o ramo `ceo`, erros crus e coerções que só existiam
  para quem chama a função sem passar pelo parser/CLI. Sem mudança de wire,
  de formato ou de semântica para invocações válidas. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Rotação do handoff:** registro desta frente excederia o teto de 256 KiB do
  teste de rotação; a Frente 99 foi movida verbatim para
  `docs/34-agent-handoff-archive.md` (nenhum registro perdido; a rotação
  integral da C6-25 segue na fila quando o arquivo passar de 300 KB).
- **Próxima frente exata desta fila:** C6-17 — conformidade docs ↔ HELP ↔ CLI dos
  comandos acrescentados depois da Frente 91 (`coherence`, `routine serve`,
  `delegation`, `ceo`, `memory`, `agent assign`, `vault` — para o `vault` só
  HELP/texto, sem tocar `src/` dele).

## Frente 130-AUTO — C6-17: conformidade docs ↔ HELP ↔ CLI dos comandos pós-Frente 91 (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/governance-cli-conformance.test.ts`
  (HELP lista subcomandos de governança+coherence — sem `vault` — e recusa pré-estado via CLI),
  `test/help-exit-conformance.test.ts` (executa o bloco `Example:`; governança só com
  `agent register/list`, `memory write`, `ceo ask`, `routine list/tick`),
  `test/contract-conformance.test.ts` (HELP top-level == despachados; vocabulário do README ⊆ HELP)
  e `test/cli-governance-invocation-chaos.test.ts` (Frente 129-AUTO) — nada refeito.
- **Lacunas reais provadas por sonda (antes do fix):** HELP sem `--as`/`--port`/`--domain`/`--kind`/
  `--agent`/`--conversation` na seção de opções; `--as` obrigatório não anotado em
  `agent retire` e `routine approve|pause|resume`; `vault generate` omitindo
  `--workspace`/`--domain` obrigatórios e `memory show` omitindo `--agent`; `--file`/`--title`
  com escopo menor que o real; `routine serve` sem `--port`/padrão 8742; README sem
  `coherence`/`agent`/`memory`/`ceo`/`delegation`/`vault`/`routine`; docs/58 §8 declarando
  "Pendente" a CLI `gubern memory` entregue em §10.
- **Entrega:** só texto de HELP em `src/cli.ts` (nenhum `src/` do vault tocado; nenhum byte de
  comportamento muda) com as anotações/opções acima e 4 exemplos executáveis novos
  (`agent assign`, `memory show`, `ceo list`, `delegation list`) provados na fixture do
  `help-exit-conformance` (moeda BRL da definição da fixture para o teto do agente);
  README com os 26 comandos no vocabulário inicial; docs/57 §11 com `routine serve [--port <n>]`
  e docs/58 §8 sem a pendência obsoleta. Suíte nova `test/help-governance-conformance.test.ts`
  (4 testes: matriz HELP→handler dos 18 comandos da conformidade sem executar efeito, anotações de
  opções obrigatórias e porta 8742, vault ponta-a-ponta pela CLI pública com chave em tmp fora do
  projeto — init-key/list/generate/remove, segredo mostrado uma vez e nunca repetido no list — e
  conformidade README/docs/57/docs/58). `governance-cli-conformance` estendido aos tokens `vault *`.
- **Validações:** focadas 18/18 + vizinhas; `npm run check` exit 0 (2003 paralelos + 39 seriais,
  0 falhas, 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; texto de ajuda e
  documentação apenas — nenhuma opção, handler ou formato muda. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-18 — sincronizar o status em `docs/11` e `docs/25` com as
  entregas das Camadas 3–6 (só documentação, sem alegar além do que os testes provam).

## Frente 131-AUTO — C6-18: status de docs/11 e docs/25 sincronizado com as Camadas 3–6 (GUB-017, Camada 6 Bloco A, somente documentação) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** as linhas de GUB-014/GUB-015 já registravam
  C3-2/C3-3/C3-4 nas frentes próprias; a cauda de GUB-017 em docs/11/docs/25 parava no inventário
  da Frente 97 (Camadas 1/2) e GUB-012 ainda declarava o cofre cifrado pendente — lacunas reais
  de status, nenhuma suíte refeita (nenhum `src/`/`test/` tocado).
- **Entrega:** seção "Camadas 3–6 — sincronização de status (2026-12-17, C6-18)" em
  `docs/11-initial-backlog.md` e nota equivalente em `docs/25-project-management.md` (Camada 3
  C3-1..C3-7, Camada 4 C4-1..C4-5, Camada 5 C5-0..C5-4 com ADR-0048 Proposto e implementação
  pendente, Camada 6 Bloco A C6-01..C6-17 com PRs #138–#194 e a régua de correção mínima só
  onde vetor provou fail-open); frase obsoleta "camadas locais elegíveis esgotadas" de
  GUB-017 em docs/25 reescrita como inventário da Frente 97; GUB-012 corrigido nos dois docs
  (cofre cifrado em arquivo e CLI `gubern vault`, ADR-0046, caos offline C4-3 já entregues
  localmente; grants reais/OAuth/MCP/API seguem gated). Nenhuma alegação além das suítes das
  frentes registradas; nenhum status de gate humano alterado.
- **Validações:** `npm run check` exit 0 (2003 paralelos + 40 seriais, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente documentação.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação do ADR-0048).
- **Rotação do handoff:** registro desta frente excederia o teto de 256 KiB do teste de
  rotação; a Frente 100 foi movida verbatim para `docs/34-agent-handoff-archive.md` (nenhum
  registro perdido; a rotação integral da C6-25 segue na fila quando o arquivo passar de
  300 KB — segue abaixo desse patamar).
- **Próxima frente exata desta fila:** C6-19 — `src/authorization-gateway.ts` (GUB-013 Fatia 1,
  Bloco B: SOMENTE TESTES sobre o código já mergeado, sem rede/provider/credencial real;
  vetores além de X1–X12 — grant malformado, capacidade desconhecida, ids com caixa/unicode/
  espaço, combinações de tenant; fail-open demonstrado NÃO se corrige em `src/`, registra-se
  `[ABERTA]` no handoff e em `.Codex/coord/inbox-human.md`).

## Frente 132-AUTO — C6-19: authorization-gateway além de X1–X12, somente testes (GUB-013 Fatia 1, Camada 6 Bloco B) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/authorization-gateway.test.ts` (X1–X12,
  escrita controlada, L3/L4 e binding de aprovação, auto-aprovação, ferramentas genéricas,
  auto-política, segredos em claro e auditoria) — nada refeito. Sonda pré-suíte sobre a superfície
  direta (grant/policy/request forjados, esparsos, coerção por `toString()`, relógio impossível,
  hash de payload) antes de pinar qualquer vetor.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova
  `test/authorization-gateway-chaos.test.ts` (12 testes) pinando o que já nega fail-closed:
  grant malformado (status fora do conjunto, `secret_ref` com espaço, janela vazia, timestamps
  com offset/sem ms/dia inexistente, escopos duplicados/vazios/maiúsculos, chave extra/ausente,
  entrada `null`/texto, lista não-array), id duplicado invalidando a lista, fronteiras de lista
  512 concede/513 nega e de tempo (`not_before` == agora concede, `expires_at` == agora nega);
  ids com caixa/unicode/espaço/comprimento nascem inválidos sem casar por normalização (64 chars é
  o teto válido, 65 é parse inválido) e texto livre com borda suja ou segredo embutido nega;
  combinações cruzadas de tenant/domínio/produto nos três lados e cada campo de vínculo com sua
  razão; capacidade desconhecida/parcial (tool, purpose, escopo só no grant ou só na regra,
  operação/risco sem regra exata, política vazia, >256 regras); estruturas impossíveis e objetos
  com `toString()` negam sem lançar; relógio inválido/não-Date/que lança vira `internal_error`;
  aprovação nas bordas (`approved_at` == agora concede, `expires_at` == agora expira, aprovação em
  L0/extra/`null` nega); NFC×NFD negam por bytes e NFD idêntico concede; payload `__proto__`/
  `constructor` é dado sem poluir protótipo nem vazar à auditoria; hash direto nas bordas exatas de
  64 KiB em bytes (ASCII e `é` 2 bytes), ciclo, BigInt, `undefined`, esparso, profundidade e
  segredo camelCase aninhado; `authorizationBindingHash`/`revokeGrant` com Error estável PT;
  cache não atravessa pedido alterado na mesma instância.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) `authorize` escapa `TypeError` cru
  (sem decisão nem auditoria) quando `grants` é array esparso — o `map` pula o buraco e o `find`
  lê `grant_id` de `undefined` fora dos blocos `try`; (2) `rules` esparsas da política são
  aceitas (hole ignorado, regra válida concede) — sem capacidade extra além da regra presente,
  mas viola a estrutura densa exigida nas demais superfícies; (3) `createHumanApproval(null)` e
  `new AuthorizationGateway(null)` lançam `TypeError` cru em vez do Error estável PT das demais
  validações diretas. Os demais esparsos/coerções sondados negam (alguns via `internal_error`,
  fail-closed) e estão pinados pelo desfecho.
- **Validações:** focadas nova + `authorization-gateway` 36/36; `npm run check` exit 0; blueprint
  verde; `git diff --check` limpo. (Números finais da corrida completa no corpo do commit/PR.)
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes sobre
  o código já mergeado, sem rede, provider ou credencial real. Os três achados `[ABERTA]` são
  robustez de superfície direta (entrada que só existe sem passar por JSON/CLI), não concessão de
  capacidade nova provada. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-20 — `src/connector-grants.ts` +
  `src/durable-connector-grants.ts` + `src/approver-signature.ts` (GUB-012/013, Bloco B: SOMENTE
  TESTES; replay, forja, expiração, ledger adulterado, assinatura Ed25519 inválida; fail-open
  demonstrado registra `[ABERTA]` e não se corrige em `src/`).

## Frente 133-AUTO — C6-20: grants de conector e assinatura Ed25519 além da nominal, somente testes (GUB-012/013, Camada 6 Bloco B) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/connector-grants.test.ts` (emissão
  vinculada ao hash, segredo em claro, janelas, idempotência, revogação, expiração, gateway,
  auditoria), `test/durable-connector-grants.test.ts` (persistência, replay sem assinatura,
  ledger reescrito/corrompido, chave revogada) e `test/approver-signature.test.ts` (troca de
  campo quebra a assinatura, registro básico) — nada refeito. Sonda pré-suíte sobre a superfície
  direta dos três módulos antes de pinar qualquer vetor.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova
  `test/connector-grant-chaos.test.ts` (14 testes) pinando o que já nega fail-closed: bordas
  temporais exatas (TTL de 30 dias concede/no +1 ms nega, `expires_at` == agora nega,
  `not_before` == agora ativa, futuro fica `pending`, aprovação expirando == agora →
  `approval_expired`, janela de 60 min exata passa e +1 ms vira `approval_invalid`, hash de
  aprovação em maiúsculas nega); campos malformados com razões estáveis sem armazenar (issuer
  512 concede/513 nega, 65 escopos, escopo maiúsculo, domínio numérico, mês inexistente,
  segredo em `resource`, credenciais em URL no `issuer`); reemissão de grant revogado/expirado
  devolve o registro existente sem ressuscitar e com hash diverso conflita mesmo revogado;
  memória terminal da revogação (segunda revogação preserva o primeiro motivo/autor, motivo em
  caixa alta negado), guardas de `revokeConnection`/`onInvalidate`/`gatewayGrants` com Error PT;
  `sweepExpired` dispara uma única vez na expiração exata e nunca para revogado; `checkIssue`
  não armazena mas audita; teto de 4096 grants (`capacity_exceeded`); assinatura cruzada entre
  chaves, replay para outra aprovação, chave extra dentro da aprovação e `approved_by` numérico
  negam; registro com 64 aprovadores concede/65 nega, esparso e chave pública com espaço negam,
  dois pares de chave do mesmo aprovador são aceitos; replay durável rejeita emissão com issuer
  adulterado (`issuance_hash_mismatch`, original intacto), revogação de grant inexistente
  (`grant_not_found`), revogação com hash errado e com motivo em caixa alta (`malformed`),
  aceita reemissão duplicada idêntica sem nova rejeição, rejeita replay com aprovação expirada
  na gravação (`approval_window`) deixando o gateway sem grant e negando a autorização;
  entradas malformadas de `issue`/`revoke` duráveis não escrevem no ledger, segunda revogação
  durável é `already_revoked` sem novo evento e `sync()` concorrente aplica uma única vez com
  uma única invalidação.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) escopos esparsos e `domain` objeto
  com `toString()` fazem `issue()` escapar com Error PT "Payload contém valor não
  serializável." sem devolver resultado deny nem registrar auditoria (nada é armazenado);
  (2) timestamp com mês inexistente escapa como `RangeError` cru de `grantIssuanceHash` direto
  e de `parseApproverRegistry` (`revoked_at`) — via `issue()` nega como `invalid_issuance`;
  (3) `verifyGrantApprovalSignature` com registro `null` escapa `TypeError` cru, e com `at`
  inválido ou `revoked_at` forjado não-canônico ignora a revogação da chave (só alcançável com
  registro/relógio forjados pela superfície direta; o registro via parser é conferido);
  (4) `signGrantApproval` coage `keyId` não-string (`123`/`null` casam o regex via `String()`),
  chave `null` escapa `TypeError` cru e assinatura base64 sem padding verifica (mesmos bytes).
  Observação de fronteira pinada sem decisão: `restoreIssued` limpa os campos de revogação e
  não revalida hash/assinatura — é API de chamador confiável e a camada durável verifica antes.
- **Validações:** focadas nova + vizinhas 46/46; `npm run check` com 2029 paralelos verdes e
  seriais 38/40 (B11 de probe `bwrap`/`prlimit` falhou sob carga na corrida completa e passou
  isolado na rerun 1/1 — flake de probe já documentado); blueprint verde; `git diff --check`
  limpo. (A rotação mínima abaixo foi feita depois da corrida completa; a suíte focada do
  handoff é reexecutada no fechamento.)
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes
  sobre o código já mergeado, sem rede, provider ou credencial real e nenhum byte de `src/`
  alterado. Os achados `[ABERTA]` são robustez da superfície direta (entradas que só existem sem
  passar pelo parser/ledger), sem concessão de capacidade nova provada. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Rotação do handoff:** registro desta frente excederia o teto de 256 KiB do teste de
  rotação; a Frente 101 foi movida verbatim para `docs/34-agent-handoff-archive.md` (bytes
  totais conservados; a rotação integral da C6-25 segue na fila quando o arquivo passar de
  300 KB).
- **Próxima frente exata desta fila:** C6-21 — `src/approval-flow.ts` (GUB-012/013 Fatia 3,
  Bloco B: SOMENTE TESTES; estado persistido da aprovação interativa adulterado/duplicado/fora
  de ordem; fail-open demonstrado registra `[ABERTA]` e não se corrige em `src/`).

## Frente 134-AUTO — C6-21: approval-flow sob replay adulterado/duplicado/fora de ordem (Bloco B, somente testes)

- **Cobertura prévia conferida (não refeita):** `test/approval-flow.test.ts` (7 testes: fluxo
  L3 ponta a ponta com gateway/consumo único, L4 com assinatura válida/inválida também no
  replay, decisão forjada de assinatura L4 direta no ledger, linhagem/vínculo/autoaprovação,
  expiração nos dois limites, pedidos inválidos/hash errado, corrida de consumo entre duas
  instâncias). Sondas pré-suíte sobre o replay do `apply()` e a superfície direta antes de pinar.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/approval-flow-chaos.test.ts`
  (11 testes) pinando o que já nega fail-closed: eventos `approval.decided` adulterados no
  replay (vínculo forjado → `binding_mismatch`; decisão do próprio agente → `self_approval`;
  `decided_at` antes do pedido ou == `expires_at` → `approval_window`; `decision` fora do
  conjunto e `action_hash` inválido/maiúsculo → `malformed`; id ausente → `malformed`), sempre
  pendente e nunca consumível; fora de ordem/duplicados (decisão de id inexistente →
  `not_found`, consumo antes de aprovar → `not_approved`, `requested` duplicado →
  `duplicate_request`, segunda decisão → `not_pending` com a primeira vencendo, expiração após
  estado terminal → `not_open`); `approval.requested` forjado fora da envelope (TTL 29 s e
  15 min+1 ms → `ttl_out_of_range`; risco L2, `turn_seq` 0/fracionário/string, hashes
  maiúsculos/curtos, sessão não-UUID → `malformed`, sem registro); fronteira de confiança do
  ledger pinada (pedido forjado bem-formado vira pendente no replay, mas `decide()` recalcula
  o vínculo e nega com `binding_mismatch` — nunca aprova); expiração prematura →
  `premature_expiry`, `expired_at` == `expires_at` aceita, evento `approval.*` desconhecido →
  `unknown_event`; segundo `approval.consumed` forjado → `not_approved` com consumo único
  preservado; L3 ignora assinatura lixo, deny L4 dispensa assinatura, re-pedido idempotente
  preserva linhagem/prazo originais; decisão concorrente idêntica em duas instâncias devolve a
  mesma aprovação (duplicado idempotente do ledger, mesmo `action_hash`) e o consumo continua
  único; ledger truncado a prefixo válido faz o `sync()` da instância viva rejeitar com erro PT
  de divergência e o registro truncado não ressuscita na reabertura; um byte adulterado no
  payload faz a reabertura rejeitar com `Hash inválido`.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) `request(null/undefined)` escapa
  `TypeError` cru (lê `ttl_ms` antes da guarda de tipo); (2) relógio impossível
  (`now` → `Date` NaN) escapa `RangeError` cru de `toISOString()` em `request()`;
  (3) `decide()` L4 com `registry` nulo escapa `TypeError` cru na verificação de assinatura
  (nada é aprovado — o registro segue pendente — mas sem resultado estável; `deny` com
  registro nulo funciona); (4) coerção por `RegExp.test`: `approval_request_id` numérico passa
  na forma pelo `ID` (request → `binding_mismatch` sem registro; decide/consume → `not_found`)
  e `signActionApproval` assina com `keyId` 123/`null` coercionado (a verificação da decisão
  nega depois por `typeof`, fail-closed); (5) `signActionApproval` com chave nula escapa
  `TypeError` cru (chave RSA e `keyId` malformado lançam Error PT estável). Nenhum vetor
  demonstrou concessão de capacidade nova: toda anomalia nega ou não grava.
- **Validações:** focadas 18/18 (nova + nominal); `npm run check` exit 0; blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes
  sobre o código já mergeado, sem rede, provider ou credencial real e nenhum byte de `src/`
  alterado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-22 — `src/control-plane-leases.ts` +
  `src/control-plane-events.ts` + `src/control-plane-frames.ts` (GUB-016 Fatia 2a, Bloco B:
  SOMENTE TESTES; regressão de fencing token, journal truncado/replay, frames
  malformados/excessivos).

## Frente 135-AUTO — C6-22: vetores de leases/events/frames do control plane além da nominal (GUB-016 Fatia 2a, Bloco B)

- **Cobertura prévia conferida (não refeita):** `test/control-plane-leases.test.ts` (9 testes:
  fence crescente, fence velho recusado, bordas de renovação/expiração, grant após
  deadline+grace, recoverAfterBoot idempotente, cancelamento durável, grants concorrentes
  na mesma instância, entrada inválida/estado corrompido), `test/control-plane-events.test.ts`
  (8: seq único/conflito, lacuna, concorrência mesma sessão, frames/journals inválidos,
  resumo tardio, resume/anel, janela de ack, overflow), `test/control-plane-frames.test.ts`
  (4: heartbeat fechado, limites de lote/frame, tamanho antes do parse, complete/artefato).
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/control-plane-chaos.test.ts`
  (17 testes) pinando o que já nega fail-closed: bordas exatas de deadline (heartbeat em
  deadline−1 renova, em deadline → `lease_lapsed`), deadline+grace (expira/vence só em +1 ms),
  TTL MIN/MAX exatos aceitos e abaixo/acima/fracionário/string/NaN → `invalid`; `authorize`
  sem relógio próprio (10 dias após o prazo ainda autoriza até `expireDue` transicionar, e o
  heartbeat já lapseia); estado persistido forjado estruturalmente quebrado (`last_fence` <
  fence corrente, `schema_version` 2, `deadline_ms` string) rejeitado com
  `Registro de lease inválido.`; `recoverAfterBoot` não estende lease `completed`; journal com
  lote fora de ordem (ordenado antes de aplicar), duplicado idêntico no mesmo lote
  (appended 1/duplicates 1), conflito no mesmo lote → `EventConflictError` sem escrever, frame
  de exatamente `MAX_FRAME_BYTES` aceito e +1 → `Frame inválido.`; journal truncado exatamente
  na fronteira de linha relê o prefixo e aceita re-gravar o seq perdido com conteúdo novo;
  linha com seq forjado saltado (hash do frame válido) → `Journal de eventos corrompido.`;
  relay aceita primeiro seq arbitrário (5) como âncora do anel, `resume` com epoch `undefined`
  → `resync/epoch_changed`, afterSeq −1 → `resync/out_of_ring`; assinante na borda exata de
  bytes da fila (== aceita, +1 → um `resync` e fecha); frames: corpo de exatamente
  `MAX_BODY_BYTES` aceito (com padding de espaços), +1 → `too_large`, teto medido em bytes
  multibyte antes do parse, frame de exatamente `MAX_FRAME_BYTES` e lote de exatamente
  `MAX_FRAMES_PER_BATCH`; coerções de frames (`fence` 1.0 aceito, 2^53/string recusados,
  workspace numérico recusado, uuid maiúsculo recusado, chave duplicada no JSON vence a
  última, `type` vazio aceito, `result` array e `bundle_bytes` 1.5 recusados, 0 aceito);
  `__proto__` no fio recusado no topo (conjunto fechado de chaves) e aceito dentro do frame
  sem poluir `Object.prototype`.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) grants concorrentes entre DUAS
  instâncias do `ControlPlaneLeaseStore` no mesmo diretório concedem ambos `ok` com o mesmo
  fence=1 (a serialização é por instância; o disco fica coerente e só um `lease_id` autoriza
  depois, mas dois leases “vivos” exibem o mesmo fence — regressão de fencing observável);
  (2) o reload de leases aceita inconsistências forjadas no arquivo (`state=active` com
  `ended_reason=completed`/`ended_at` preenchidos, `ttl_ms`/prazo muito além do teto de 300 s
  com heartbeat de 1 ms, `granted_at` não-data, chave top-level extra) — `parseLease` confere
  cada campo isoladamente, sem coerência entre state/ended_*/timings; (3) `worker_id`/
  `workspace_id` `undefined` passam no `grant` por coerção de `RegExp.test` para a string
  `"undefined"` (ID válido), o campo some do JSON persistido e TODA leitura seguinte do
  arquivo falha fechada com `Registro de lease inválido.` (autoenvenenamento do estado);
  (4) superficie direta com TypeError cru: `heartbeat(null)`/`grant(null)` síncronos e
  `authorize(null)` rejeitado, `EventJournal.append` com lote esparso/nulo/item nulo/frame
  circular, `lateEventsSummary` esparso/nulo, `new StreamSubscriber(null)` lê `window` de null,
  `parseHeartbeatBody(null/undefined)`; (5) `EventJournal.read` com limite negativo usa a
  semântica crua de `slice` (limite −1 devolve tudo menos o último evento) e limite fracionário
  trunca; (6) journal tolera linha em branco no meio e chave extra na linha sem reclamar, e a
  truncagem na fronteira não tem âncora de cauda (hash é por frame); (7) frames:
  aninhamento profundo (~100 mil níveis) escapa como `RangeError` cru do `JSON.stringify`
  posterior ao parse em vez de `FrameError` — nunca é aceito, mas sem o código estável.
  Nenhum vetor demonstrou escrita com fence alheio aceita pelo journal/frames nem concessão de
  capacidade nova: toda anomalia nega, não grava, ou apenas envenena o próprio estado local.
- **Validações:** focada 17/17 (3 reruns estáveis, incl. a corrida cross-instance);
  vizinhos leases/events/frames verdes; `npm run check` exit 0; blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes
  sobre o código já mergeado, sem rede, daemon, provider ou credencial real e nenhum byte de
  `src/` alterado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do
  arranjo, GUB-016 além desta fatia local, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-23 — `src/runtime-adapter.ts` (GUB-008, Bloco B:
  SOMENTE TESTES; respostas falsas de provider só com fakes locais).

## Frente 136-AUTO — C6-23: vetores de respostas falsas de provider no runtime adapter (GUB-008, Bloco B, somente testes)

- **Cobertura prévia conferida (não refeita):** `test/runtime-adapter.test.ts` (11 testes: protocolo v1 ponta a ponta, cancelamento, campos desconhecidos/task divergente, resultado final obrigatório, envelopes inválidos, prompt pronto em perfil v1, frame após o resultado, perfil adulterado, probe de sandbox indisponível, worktree fora do gerenciado, frame sem newline final) + suítes vizinhas (`runtime-session-chaos`, `runtime-effect-identity`, `runtime-recovery`, `runtime-real-bridge`, `owner-runtime-host`) que exercitam o adapter indiretamente.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/runtime-adapter-chaos.test.ts` (14 testes) com fake local `RawChunkHost` emitindo bytes arbitrários: linhas malformadas/escalares/`null`/array/objeto vazio/aninhamento de 30 mil colchetes → `protocol_error` sem nunca aceitar resultado e persistido assim; borda exata de linha (65536 bytes aceitos, 65537 → `protocol_error`, >64 KiB sem newline cortado no buffer); `usage` forjado (`1e999` vira Infinity em tokens/custo, negativo, fracionário, moeda minúscula, chave extra, não-objeto) → `protocol_error`; campos forjados do resultado (chave extra, `files_changed` com `../`/absoluto/barra invertida/segmento `.`, `approval_request_id` numérico, `uri` de artefato escapando, `sha256` curto, check com chave extra, status desconhecido) → `protocol_error`, enquanto `approval_request_id: null` e `sha256` maiúsculo seguem aceitos (pinado); `__proto__` extra no frame recusado pelo conjunto fechado de chaves, sem poluir `Object.prototype`; frame `reconciliation` em perfil v1 recusado; divergências do host mapeadas fechadas (`exit_code` 3 com resultado `succeeded` → `failed` com `result_status` auditável, `timed_out`/`output_limit` preservados); framing determinístico (CRLF, linhas em branco, multibyte dividido entre chunks via `StringDecoder`, chaves duplicadas com última vencendo); frame após o resultado final → `protocol_error` mantendo `result_status` persistido; fronteira de inundação (9999 status + resultado = 10000 eventos aceitos, o 10001º → `protocol_error`).
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em `.Codex/coord/inbox-human.md` para decisão humana):** (1) coerção por `String()` nos enums do protocolo: `status` do resultado como array `["succeeded"]` é aceito, a sessão termina `needs_approval` (não sucede), mas `result_status: ["succeeded"]` é persistido e relido como array — corrupção persistida do registro; `status` de check/tool/evento como array também passa (`["passed"]`/`["completed"]`/`["running"]`) e chega aos consumidores do stream tipado como string; (2) erro lançado pelo host vira `spawn_error` correto, mas a mensagem crua (até 500 chars) vai para um `text_delta` do stream — uma mensagem com caminho absoluto de credencial vaza para quem consome os eventos; (3) `RunnerResult` numericamente impossível do host (`duration_ms` NaN/negativo, `exit_code` fracionário) faz a escrita final falhar e a sessão fica eternamente não-terminal (`starting` em memória e no disco, com aviso no stream) em vez de um terminal de erro explícito — `exit_code` 9999, porém, é aceito e persistido; (4) `cancel()` é apenas consultivo para o host: fake que ignora o `AbortSignal` e completa com sucesso faz `cancel()` retornar `succeeded` (o host real de sandbox honra o sinal; o adapter não força `cancelled`); (5) superfície direta com `TypeError` cru: `start(null)`, `stream(null)`, `status(null)`, `cancel(null)` e `retry(id, null)` escapam sem decisão estável. Nenhum vetor demonstrou sucesso forjado: toda anomalia nega, degrada para status pior ou apenas polui o próprio registro local.
- **Validações:** focadas 53/53 (nova + `runtime-adapter.test.ts`); `npm run check` exit 0; blueprint verde; `git diff --check` limpo. (Detalhe de contagens/PR no registro de fechamento em `.Codex/coord/sprint-progress.md` e no inbox.)
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes com fakes locais sobre o código já mergeado, sem rede, provider real, VPS ou credencial e nenhum byte de `src/` alterado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-008 fora do arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-24 — `src/owner-runtime-quota.ts` + `src/owner-runtime-host.ts` (GUB-008/014, Bloco B: SOMENTE TESTES; concorrência e estado adulterado).

## Frente 137-AUTO — C6-24: vetores de concorrência e estado adulterado da quota/host de runtime do dono (GUB-008/014, Bloco B, somente testes)

- **Cobertura prévia conferida (não refeita):** `test/owner-runtime-quota.test.ts` (8: janelas/concorrência/turnos/pausas/auditoria), `test/owner-runtime-host.test.ts` (6: plano/firewall/mismatch/credenciais no HOME/liberação em erro), `test/durable-owner-quota.test.ts` (6: persistência entre processos, corrida cross-process pela única vaga, exaustão/pausa cruzadas, caps duráveis, recoverStale nominal) e `test/gub008-local-chaos.test.ts` (ledger da quota durável corrompido/adulterado/truncado). Nada disso foi refeito.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/owner-runtime-chaos.test.ts` (25 testes) pinando o que já nega fail-closed: bordas exatas de janela (teto em boundary−1 ms com `retry_after` exato, liberado no boundary; relógio voltando mantém o início futuro contando, com retry no futuro), bordas de registro (60 s/31 d/10000 exatos aceitos e vizinhos recusados, 4 janelas sim/5 não, duplicada e chave extra não), execução duplicada com folga de concorrência lança PT sem consumir janela, pause de operador sobrepõe pausa temporizada e o `resume` explícito limpa tudo antes do reset, concorrência do host com duas execuções simultâneas (exatamente um run chega ao runner; o perdedor recebe `concurrency_limit` e a auditoria é `start/deny/finish`), `task_id` hostil com `/` negado pela quota com erro PT estável e sem run, falha de `detect_firewall`/`audit_home` propaga antes de qualquer slot (auditoria vazia), consumidor de stdout que lança ainda registra `finish`, dois `recordStart` concorrentes na mesma instância durável (um vence; o perdedor vira rejeição `start_concurrency_limit` no replay) e `recoverStale` exatamente na idade-limite (em −1 ms nada, no limite libera, de novo nada).
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em `.Codex/coord/inbox-human.md` para decisão humana):** (1) coerção por `RegExp.test` no gate em memória: `taskId` numérico/`undefined`/`null`/array é aceito em `canStart`/`recordStart` (auditoria grava o `undefined` cru onde o tipo promete `string|null`), `executionId` numérico também, ator numérico pausa e ator `undefined` passa em `recordHumanTurn`; passam igualmente pela quota durável (`canStart(undefined)` permitido); (2) `register` aceita `window_id` numérico (a decisão de teto devolve o número onde `string` é tipado) e um array de janelas esparso (o `Set` conta o `undefined` do iterador de buracos) — o buraco chega ao laço de janelas como `undefined` e escapa como `TypeError` cru em `canStart`; (3) o perfil registrado é guardado por referência: mutar `limits.max_concurrency` depois do `register` muda a regra em vigor (segunda execução concorrente liberada); (4) superfície direta com erro cru: `register(null)`, `new OwnerQuotaGate(null)`, relógio não-função/string/`Date`NaN (`TypeError`/`RangeError` crus), `DurableOwnerQuotaGate.open` com registro `null`; (5) `automatic` não-booleano é coercitivo (`'yes'` contou como turno automático) e `source` forjado de `reportExhausted` é aceito no gate em memória (pausa); (6) o host confia na veracidade da decisão da quota: controlador forjado com `allowed: 1` ou `allowed: 'false'` executa o run, e decisão `null` escapa como `TypeError` cru; (7) falha de `recordFinish` mascara o desfecho: sucesso vira o erro do finish, e erro do run é substituído (perdido) pelo erro do finish; (8) `quotaTaskKey` trunca em 64 chars após lower/underscore: duas tarefas longas distintas com o mesmo prefixo compartilham o bucket de turnos automáticos (a segunda herda o cap da primeira — direção fail-closed, mas com identidade errada no audit) e um `task_id` `undefined` escapa como `TypeError` cru em `execute` (≠ do `/` hostil, negado limpo); (9) durável: `pause` de perfil desconhecido resolve em silêncio e só aparece como rejeição `invalid` no replay; `reportExhausted` com `source` forjado resolve mas a pausa se perde (`malformed` no replay — sinal de esgotamento perdido, no gate em memória o mesmo forjado pausa); `recordStart` com `executionId` numérico grava evento envenenado no ledger, é rejeitado no replay (`invalid`) e devolve `concurrency_limit` enganoso sem nada ter rodado; `pause` com ator `undefined` morre na validação de payload do ledger a meio da API sem pausar nada. Nenhum vetor demonstrou execução além dos tetos declarados com entradas bem-formadas: os fail-opens são de identidade/coerção da superfície direta e de sinais administrativos perdidos, sempre com o chamador interno confiável do host como fronteira.
- **Validações:** focadas 25/25 na suíte nova (2 corridas) + vizinhos 61/61 (`owner-runtime-chaos`/`quota`/`host`/`durable-owner-quota`/`gub008-local-chaos`); `npm run check` exit 0 completo; blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes com fakes locais sobre o código já mergeado, sem rede, provider real, VPS ou credencial e nenhum byte de `src/` alterado. Rotação mínima verbatim da Frente 102 ao arquivo para respeitar o teto de 256 KiB do teste do handoff. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-008 fora do arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-016 fatias além da local, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-25 — se `docs/34-agent-handoff.md` passar de 300 KB, rotação integral para `docs/34-agent-handoff-archive.md` (mesma régua da C3-6/Frente 103) mantendo as últimas ~15 frentes; hoje ~259 KB (abaixo de 300 KB, mas o teto de teste de 256 KiB exige rotações mínimas verbatim a cada frente que estoure). Se não disparar, a fila C5-2..C6-25 está concluída e a tag final honesta é `<STATUS:DONE>` com os gates humanos preservados como pendentes de aprovação.

## Frente 138-AUTO — C7-01: worktree-manager com erro estável PT e sem coerção de identidade (GUB-017, Camada 7 Bloco 7A)

- **C6-25 verificado sem rotação integral:** `docs/34-agent-handoff.md` estava com 261565 bytes
  (< 300 KB) no início desta frente; a rotação integral para o arquivo NÃO dispara e a fila
  C5-2..C6-25 está concluída. Rotação mínima verbatim da Frente 103 ao arquivo pelo teto de
  256 KiB do teste do handoff, como nas frentes anteriores.
- **Cobertura prévia conferida (não refeita):** `test/worktree-manager.test.ts` (filtro e listagem
  nominais), `test/worktree-metadata-chaos.test.ts` (leitura de metadados corrompidos via CLI),
  `test/cli.test.ts` (worktree create/list/remove ponta a ponta).
- **Entrega:** hardening mínimo fail-closed em `src/worktree-manager.ts` provado por sondas
  pré-fix: `validateIds`/`validateBranchName` exigem string exata (workspace `undefined`/`123`
  e branch numérica passavam pela coerção de `RegExp.test`/`String`); guardas estruturais de
  entrada em create/remove/inspect/list/filter com erro estável PT (nunca `TypeError` cru);
  `createManagedWorktree` valida `now` antes de qualquer efeito (relógio inválido deixava
  antes worktree e branch órfãos com `RangeError` cru); erros do SO
  (realpath/lstat/open/read/mkdir/chmod) e JSON corrompido de metadados embrulhados em erro
  estável PT sem caminho absoluto, preservando o contrato ENOENT de `listManagedWorktrees`
  (estado ausente = `[]`); `inspectWorkspaceRepository` tolera `state_directory` não-string
  (`state_inside_repository=false` em vez de `TypeError` cru); `filterManagedWorktrees` varre
  por índice e recusa esparsos/entradas forjadas e filtro não-string. Suíte nova
  `test/worktree-manager-chaos.test.ts` (9 testes); concorrência pinada: duas criações
  simultâneas da mesma tarefa produzem exatamente um sucesso, um metadado e uma branch.
- **Limitação honesta:** as mensagens de `gitRequired` seguem incluindo o stderr do Git (na
  corrida de criação o perdedor recebe o `fatal:` do Git com o nome da branch, sem caminho
  absoluto); a varredura transversal de erro cru é a frente C7-19.
- **Validações:** focados 9/9; vizinhos 43/43 (`worktree-manager` + `worktree-metadata-chaos`);
  `npm run check` exit 0 (2133 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas
  forjadas da superfície direta passam a recusar fechadas em vez de coercionar identidade ou
  vazar caminhos/erros crus do SO. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-02 — `src/workspace-discovery.ts` (Bloco 7A:
  re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 139-AUTO — C7-02: workspace-discovery fail-closed na superfície direta, sem erro cru nem identidade forjada (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/plan-decompose-workspace-chaos.test.ts`
  (Frentes 94/96 via CLI: inspect/context nominais, não-UTF-8, ilegível, 10000 candidatos,
  hardlink, symlink, raiz-arquivo, corrida rename-swap com amarração lstat/handle),
  `test/cli.test.ts` (inspect nominal). Nenhum teste direto de `discoverWorkspace` existia
  além do rename-swap — lacuna real, não redundância.
- **Entrega:** hardening mínimo fail-closed em `src/workspace-discovery.ts` provado por sonda
  pré-fix: validação prévia da entrada (`validateDiscoveryInput`) — input não-objeto, escalares
  não-string/vazios, `id` fora do regex do registry (`^[a-z0-9][a-z0-9-]{0,62}$`), enums
  `kind`/`authorityDomain` fora do conjunto fechado e relógio impossível recusados antes do scan
  com erro estável PT (nunca `TypeError`/`RangeError` cru, nunca coerção para o manifesto);
  `context_sources` varrido por índice (não-lista, esparso e elemento não-string recusados —
  antes o `.map` pulava o buraco e `123.trim` escapava cru), duplicados após normalização
  recusados e segmento `.` (`./docs/**`) recusado em vez de descobrir zero arquivos sem marcar
  truncamento; erros do SO na resolução/leitura da raiz embrulhados em PT sem caminho absoluto
  (`A raiz configurada do workspace não pôde ser resolvida./lida.`), preservando a mensagem
  própria de raiz-não-diretório; título derivado com bytes de controle (ESC/BEL/DEL de heading
  hostil) sanitizado antes do manifesto. Suíte nova `test/workspace-discovery-chaos.test.ts`
  (10 testes, 6 vermelhos pré-fix por reversão do `src/`; controles válidos/sensíveis/limites já
  verdes, pinados sem alteração): matriz estrutural, identidade forjada com borda exata 63/64,
  padrões hostis/duplicados, raiz ausente sem vazar caminho, determinismo sob concorrência de
  scans, sensíveis/symlink/binário/não-UTF-8 sem vazar conteúdo, título sanitizado e tetos de
  arquivo/total/profundidade como truncamento honesto. Lista vazia de fontes segue inventário
  vazio honesto (o registry a permite).
- **Validações:** focados 10/10; vizinhos 133/133 (`workspace-discovery-chaos` +
  `plan-decompose-workspace-chaos` + `cli.test`); `npm run check` exit 0 (2143 paralelos + 40
  seriais, 0 falhas); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas forjadas
  da superfície direta passam a recusar fechadas em vez de coercionar identidade, vazar caminhos
  absolutos ou deixar passar bytes de controle do workspace para o manifesto impresso pelo
  `workspace inspect`. Rotação mínima verbatim da Frente 104 ao arquivo pelo teto de 256 KiB do
  teste do handoff. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh`
  apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-03 — `src/runtime-backoff-supervisor.ts` (Bloco 7A:
  re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 140-AUTO — C7-03: runtime-backoff-supervisor fail-closed na superfície direta, sem erro cru nem disparo duplicado (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/runtime-backoff-supervisor.test.ts`
  (S1–S12 nominais + CLI sob sandbox real), `test/supervisor-state-chaos.test.ts` (leitura
  persistida adulterada) e `test/routine-ticker.test.ts`. Lacuna real: superfície direta —
  construtor/relógio/deps forjados, coleções impossíveis, resultado forjado do delegado,
  concorrência de ticks na mesma instância e diretórios impossíveis nas funções de ciclo
  de vida.
- **Entrega:** hardening mínimo fail-closed em `src/runtime-backoff-supervisor.ts` provado por
  sonda pré-fix (suíte nova vermelha antes do patch): `validateSupervisorDeps` no construtor
  (deps não-objeto, `stateDirectory` não-string/vazio, delegado/opcionais não-função e `signal`
  nulo/não semelhante a AbortSignal recusados com `Dependências do supervisor são inválidas.`,
  nunca `TypeError` cru); relógio impossível (NaN/negativo/fracionário/não-número/Infinity)
  recusado antes de delegar com `Relógio do supervisor é inválido.`; `shouldStop` que lança
  conta como parada pedida e valor não-booleano estrito não para; coleções de registros/perfis
  não-lista/esparsas/com entrada não-objeto falham fechadas globalmente sem delegar; resultado
  forjado do delegado (desfecho fora do conjunto fechado `attempt`/`not-due`/`exhausted`,
  handle ausente, `session_id` não-string/vazio ou `replayed` não-booleano) vira
  `failed-closed` sem poluir as contagens, com os legítimos preservados; ticks concorrentes
  serializados por instância (a ponta é delegada uma única vez e o segundo tick re-enumera);
  `getSnapshot` forjado recusado com `Snapshot do supervisor é inválido.`; `writeSupervisorStatus`
  valida o status persistido antes de escrever; funções de ciclo de vida com diretório impossível
  não vazam caminho absoluto (`acquire`/`request`/`wait`/`read`), `waitForSupervisorStop` com
  espera impossível é recusada e estado inexistente conta como parado; `run` com intervalo
  impossível é recusado antes do primeiro tick; log indisponível no caminho global devolve o
  resumo `failed_closed_global` sem lançar erro cru. Suíte nova
  `test/runtime-backoff-supervisor-chaos.test.ts` (12 testes).
- **Validações:** focados chaos 12/12 + `supervisor-state-chaos`/`routine-ticker` (84 no total
  com a nova); suíte principal S1–S12 14/14 serial; `npm run check` exit 0 (2155 paralelos +
  40 seriais, 0 falhas); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas forjadas
  da superfície direta passam a recusar fechadas em vez de coercionar identidade, vazar erros
  crus do SO/caminhos ou redisparar a mesma ponta sob concorrência. Nenhum claimed_path da
  Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-04 — `src/gate-registry.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).
