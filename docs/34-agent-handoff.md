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

## Frente 141-AUTO — C7-04: gate-registry fail-closed na superfície direta, sem traversal pelo `check_id` nem erro cru do SO (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/gate-registry.test.ts` (nominal: parser,
  filtro válido, loader permissões/ENOENT, save+list roundtrip), `test/gate-review-chaos.test.ts`
  (persistido via CLI: trocas de conteúdo/workspace, symlink/permissões/hardlink/diretório
  disfarçado, doctor degrada), `test/review-integration-chaos.test.ts` e
  `test/execution-report-chaos.test.ts` (consumidores). Lacuna real provada por sonda pré-fix:
  `saveGateCheckRecord` com `check_id="../../outside"` escrevia fora do diretório de estado
  (traversal confirmado em disco); `parseQualityGates` aceitava array esparso como nulls
  silenciosos; `filterQualityGates` coagia `workspace_id` não-string via `RegExp.test`
  (array/objeto/número virando filtro silencioso) e vazava `TypeError` cru; loaders vazavam
  `ENOTDIR` cru com caminho absoluto.
- **Entrega:** hardening mínimo fail-closed em `src/gate-registry.ts`:
  `parseQualityGates` itera por índice (buraco = `Gate N precisa ser um objeto.`);
  `filterQualityGates` exige lista, filtro objeto e `workspace_id` string exata antes do regex,
  além de entradas-objeto com `workspace_id` string (erro estável PT, nunca coerção nem
  `TypeError` cru); `saveGateCheckRecord` valida `check_id` como segmento único do contrato de
  leitura (`/^[a-z0-9][a-z0-9-]{0,47}$/i`, o mesmo de `listGateCheckRecords`) antes de qualquer
  fs e pré-serializa o registro (circular recusado sem temporário), embrulhando erros do SO em
  erro estável PT sem caminho; `loadQualityGates`/`listGateCheckRecords` embrulham
  `ENOTDIR`/`EACCES` em PT preservando só o contrato `ENOENT` (estado ausente = `[]`). Suíte nova
  `test/gate-registry-chaos.test.ts` (8 testes, 7 vermelhos pré-fix; o de paridade nas bordas
  48/caixa/UUID verde nos dois lados).
- **Validações:** focados 125/125 (nova + `gate-registry` + `gate-review-chaos` +
  `review-integration-chaos` + `execution-report-chaos`); suíte nova pré-fix 7/8 vermelha com o
  `src/` revertido; `npm run check` exit 0 (2163 paralelos + 40 seriais, 0 falhas); blueprint
  verde; `git diff --check` limpo. Nota honesta: a 1ª rodada de CI da PR falhou nos três nós no
  teste da Frente 97 (`local-layers-reverification`), que espera `inválido` no stderr sob gate
  checks corrompidos — o primeiro embrulho substituía também os erros estáveis PT do
  `local-records`; corrigido para deixar passar todo `Error` estável sem código do SO e embrulhar
  só o erro cru, com `npm run check` completo verde sobre a árvore corrigida antes do merge.
  Rotação mínima verbatim das Frentes 105–106 ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; a escrita de
  evidência de gates não sai mais do diretório `gate-checks` do estado local sob `check_id`
  hostil, e leituras/filtros forjados recusam fechados em vez de coercionar ou vazar erro cru.
  Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-05 — `src/execution-report.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 142-AUTO — C7-05: execution-report fail-closed na superfície direta, sem erro cru do SO nem coerção de `kind`/identidades (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/execution-report-chaos.test.ts`
  (Frente 80 via CLI: persistido corrompido/trocado, symlink/permissões/hardlink, vínculo
  `report_id`×arquivo, integration evaluate) e o `report create` nominal em `cli.test.ts`.
  Lacuna real provada por sonda pré-fix na superfície direta: `executionReportFingerprint(null)`
  hasheava `"null"`, snapshot/`undefined` vazavam `TypeError` cru (circular idem); `list/save/read`
  com diretório `null`/número vazavam `TypeError` cru e estado ausente vazava `ENOENT` com caminho
  absoluto; `read` com JSON corrompido vazava `SyntaxError` cru; `collect(null)`/worktree
  impossível vazava `TypeError`/`ENOENT` cru, `base_commit` em array era coagido pelo regex até o
  git, e o erro do git vazava comando/stderr com caminho; `kind` em array passava por `String()`
  no parser e podia ser persistido coagido.
- **Entrega:** hardening mínimo fail-closed em `src/execution-report.ts`: `kind` exige string exata
  (`typeof` antes do conjunto fechado) e `files` é varrido por índice (esparso recusado); helper
  `wrapOsError` converte erro cru do SO em erro estável PT sem caminho absoluto em
  collect/describe/save/read/list, preservando só o código `ENOENT` (contrato do CLI
  "não encontrado" e o `[]` de listagem sem estado); `collectExecutionReport` valida a entrada
  antes de qualquer efeito (task/workspace/branch/base/worktree sem coerção), embrulha a falha do
  git em `Comando Git falhou; relatório bloqueado.` e devolve o relatório pelo parser fechado;
  `read` embrulha `JSON.parse` em `Relatório inválido.`; fingerprints recusam não-objeto/circular
  com erro estável PT. Suíte nova `test/execution-report-direct-chaos.test.ts` (7 testes, 6
  vermelhos pré-fix; o de esparso já fechava e foi pinado). Nenhum byte muda para entradas válidas.
- **Validações:** focados 57/57 (nova + `execution-report-chaos` + `review-adapter`);
  `npm run check` exit 0 (2170 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 106-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas forjadas da
  superfície direta passam a recusar fechadas em vez de coercionar `kind`/identidades, hashear
  `null` ou vazar caminhos/erros crus do SO e do git. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-06 — `src/review-adapter.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 143-AUTO — C7-06: review-adapter fail-closed na superfície direta, sem vazamento por projeção, coerção de identidade/severity/status nem avanço duplo (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/review-adapter.test.ts` (nominal:
  request/result/independência/persistência), `test/gate-review-chaos.test.ts` (persistido
  via CLI), `test/review-integration-chaos.test.ts` e `test/execution-report-chaos.test.ts`
  (consumidores). Lacuna real provada por sonda pré-fix na superfície direta:
  `buildReviewRequest` serializava a entrada verbatim — campo extra com sentinela no
  topo/task/report/arquivo saía no JSON enviado ao reviewer, ids em array passavam pelo
  `RegExp.test` coagido e eram serializados como array, constraints/critérios/arquivos
  esparsos viravam `null`, `files:[null]`/string eram aceitos e entrada circular vazava
  `TypeError` cru; `parseReviewResult` vazava `TypeError` cru com raw/expected impossíveis
  e devolvia `severity` em array coagida por `String()`; `validateReviewRecord` aceitava
  `status`/`runner_status` em array (registro adulterado lido de volta com o tipo trocado)
  e `findings:[null]` vazava `TypeError` cru no read/list; `assertIndependentReviewer`
  vazava `TypeError` cru e era evadido por identidade/fingerprint em array; save/read/list
  vazavam `ENOENT` cru com caminho absoluto; dois saves finais concorrentes do mesmo
  review avançavam juntos em 8/8 rodadas da sonda.
- **Entrega:** hardening mínimo fail-closed em `src/review-adapter.ts`:
  `buildReviewRequest` serializa por projeção allowlist (só os campos do protocolo, por
  índice, sem `JSON.stringify(input)` verbatim — extras e circulares nunca saem), exige
  `typeof string` antes de todo regex/`includes` e valida cada entrada de `files` (objeto,
  caminho relativo seguro sem segmento `.`/`..`/vazio/controle, `git_status`/`kind`
  fechados, `size_bytes` inteiro seguro, `sha256` hex ou nulo); `parseReviewResult` exige
  raw string e `expected` com ids string e `changed_paths` `Set`, com `severity` string
  exata (sem `String()`); `validateReviewRecord` idem para `status`/`runner_status` e
  embrulha a revalidação de findings (mapa tolerante a entrada não-objeto e
  `JSON.stringify` circular viram erro estável PT, nunca `TypeError` cru);
  `createReviewRecord`/`createInitialReviewRecord` recusam entrada/resultado não-objeto;
  `assertIndependentReviewer` valida escalares string e varre sessões por índice (esparso,
  não-objeto ou campo não-string recusa fechado); save/read/list validam o diretório
  (`typeof string` não-vazio) e embrulham erros do SO em PT sem caminho absoluto
  preservando só o código `ENOENT` (contrato "não encontrada" da CLI); saves do mesmo
  review são serializados por chave diretório+review_id (no avanço duplo concorrente,
  exatamente um vence). Suíte nova `test/review-adapter-chaos.test.ts` (11 testes, 10
  vermelhos pré-fix; o roundtrip verde nos dois lados). Nenhum byte muda para entradas
  válidas (paridade pinada na suíte).
- **Validações:** focados 127/127 (nova + nominal + `gate-review-chaos` +
  `review-integration-chaos` + `execution-report-chaos`); suíte nova pré-fix 10/11
  vermelha com o `src/` revertido; `npm run check` exit 0 (2181 paralelos + 40 seriais,
  0 falhas); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o JSON
  enviado ao reviewer não carrega mais campos fora do protocolo, identidades/severity/
  status forjados recusam fechados em vez de coercionar ou vazar erro cru com caminho, e
  a transição running→final não avança duas vezes sob concorrência. Nenhum claimed_path
  da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação
  do ADR-0048).
- **Próxima frente exata desta fila:** C7-07 — `src/context-bridge.ts` +
  `src/context-bridge-work-request.ts` (Bloco 7A: re-sonda de entradas
  corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 144-AUTO — C7-07: context-bridge e work-requests fail-closed na superfície direta, sem coerção de enum, sem esparso silencioso, sem erro cru do SO nem leitura na janela do link (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/context-bridge.test.ts` (nominal +
  leitura de publicação), `test/context-bridge-chaos.test.ts` (via CLI),
  `test/context-bridge-work-request.test.ts` + `test/bridge-work-request-ttl(-chaos).test.ts`
  (persistido/TTL), `test/context-bridge-access-chaos.test.ts` (C6-10, módulo irmão, não
  refeito). Lacuna real provada por sonda pré-fix na superfície direta:
  `classification`/`status` de métrica em array ou objeto com `toString` passavam por
  `String()` e eram devolvidos com o tipo trocado; `metrics` esparsa era aceita (buracos
  viraram `null`); `readPublished*` vazava `ENOENT` cru com caminho absoluto e `TypeError`
  cru para raiz não-string; builders/fingerprints/seletores/criações com entrada `null`
  vazavam `TypeError` cru (e fingerprint de campos ausentes hasheava `undefined` em
  silêncio); `contextBridgeWorkRequestExpiredAt` com `expires_at` forjado em array era
  coercionado por `Date.parse`; duas criações concorrentes idênticas falhavam porque o
  perdedor lia o registro na janela entre o `link` e o `rm` do temporário (nlink=2).
- **Entrega:** hardening mínimo fail-closed em `src/context-bridge.ts` (classification e
  status de métrica como string exata sem `String()`; capabilities/metrics por índice
  recusando buracos; `readPublishedArtifact` valida raiz/workspace como string não-vazia
  e embrulha todo erro do SO em PT sem caminho absoluto preservando só o código `ENOENT`,
  contrato da CLI) e em `src/context-bridge-work-request.ts` (guardas estruturais com
  erro estável PT em builders, fingerprints — nenhum campo ausente é hasheado —, seletores
  por índice recusando coleção impossível/esparsa/entrada não-objeto, `expiredAt` com
  `expires_at` timestamp exato, diretório de estado validado e erros do SO embrulhados
  preservando só `ENOENT`; criações serializadas por diretório+espécie via cadeia de
  promessas no mesmo padrão da C7-06 — concorrentes idênticas produzem exatamente um
  registro, uma vencedora e um replay limpo). Suíte nova
  `test/context-bridge-direct-chaos.test.ts` (8 testes, 8 vermelhos pré-fix).
- **Validações:** focada 8/8 (3 rodadas); vizinhos 284/284 (context-bridge, -chaos,
  work-request, TTL, TTL-chaos, access-chaos, coherence, published-artifacts);
  `npm run check` exit 0 (2189 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 107-AUTO ao archive
  (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; enums de
  publicação forjados não são mais coercionados a valores válidos, a superfície direta
  não vaza mais erro cru com caminho absoluto nem aceita ausência como fingerprint, e a
  criação concorrente não quebra mais na janela do link. Nenhum claimed_path da Trilha B
  tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-08 — `src/route-budget-reservation.ts`
  (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru;
  inclui o resíduo do histórico com intercalação temporal impossível).

## Frente 145-AUTO — C7-08: route-budget-reservation fail-closed na superfície direta, sem coerção de identidade nos ids, sem TypeError cru e com recusa keyless do histórico temporalmente impossível (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/route-budget-reservation.test.ts` (19),
  `test/route-budget-chaos.test.ts` (30), `test/route-budget-refund.test.ts` (9),
  `test/route-budget-refund-chaos.test.ts` (15), `test/route-budget-ttl-chaos.test.ts` (8) —
  todos via CLI/persistido com entradas bem-tipadas. Lacuna real provada por sonda pré-fix na
  superfície direta: `RegExp.test` coercionava array/objeto/`undefined` nos ids (aliasing da
  chave legítima por coerção); builders, fingerprint, `expiredAt` e stores vazavam `TypeError`
  cru para input/resolução/reserva/coleções `null`, listas esparsas e diretório não-string; a
  projeção aceitava consumo antes de `created_at`, timestamps decrescentes na cadeia e estorno
  intercalado antes do consumo que reverte.
- **Entrega:** hardening mínimo fail-closed em `src/route-budget-reservation.ts` (`typeof`
  string antes dos regexes nos quatro ids e nos campos interpolados — sem aliasing por coerção;
  guardas estruturais com erro estável PT em builders/fingerprint/`expiredAt`/stores/listagens —
  nunca `TypeError` cru; cadeias parseadas por índice, esparso recusado em vez de descartado em
  silêncio; diretório de estado validado e erros do SO embrulhados em PT sem caminho absoluto
  preservando só o `ENOENT` do diretório de estado; `assertTemporalHistory` keyless — evento
  anterior a `created_at`, timestamps decrescentes na cadeia e cumulativo estornado maior que o
  consumido em qualquer instante recusam na projeção, nos escritores de consumo/estorno e na
  baixa (`released_at < created_at`); instantes iguais seguem legítimos, com o consumo contando
  antes do estorno no mesmo milissegundo; teto e expiração mantêm precedência de mensagem sobre
  a checagem temporal nos builders). Suíte nova
  `test/route-budget-reservation-direct-chaos.test.ts` (7 testes, 7 vermelhos pré-fix com o
  `src/` revertido).
- **Resíduo do histórico (item C7-08):** a intercalação temporal impossível **é recusável sem
  chave** — os timestamps persistidos são conferidos entre si (`created_at` ≤ consumos,
  cadeias monotônicas, cumulativo de estornos nunca acima do consumido em qualquer instante).
  O que não se prova sem assinatura é a autoria de um histórico temporalmente coerente forjado;
  isso continua dependendo da integridade do diretório de estado privado, ameaça fora do modelo
  local — nenhum poder novo criado.
- **Validações:** focados 124/124 (nova + as cinco suítes pré-existentes + coerência);
  suíte nova pré-fix 7/7 vermelha com o `src/` revertido; `npm run check` exit 0; blueprint
  verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 108-AUTO ao archive
  (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidades
  forjadas por coerção não aliasam mais chaves legítimas de reserva/consumo/estorno, a
  superfície direta não vaza mais erro cru com caminho, e históricos temporalmente impossíveis
  recusam fechados na projeção e nos escritores. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-09 — `src/task-scheduler.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).
## Frente 146-AUTO — C7-09: task-scheduler fail-closed na superfície direta, sem esparso silencioso, sem coerção de identidade/status e sem sobrescrita concorrente (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/task-envelope.test.ts` (envelope nominal,
  DAG/risco nominais, filtros nominais), `test/task-plan-chaos.test.ts` (persistido via CLI) e as
  suítes consumidoras (delegação, coerência, rotinas) — todas com entradas bem-tipadas. Lacuna
  real provada por sonda pré-fix na superfície direta: listas esparsas aceitas no envelope
  (buraco em `acceptance_criteria`/`context_refs`/`constraints`/`dependencies` passava pelo
  `.some` e serializava `null`); `transitionTask` com `nextStatus` em array persistia
  `status:["ready"]`; `saveNewTaskPlan` concorrente do mesmo id cumpria duas vezes e a segunda
  sobrescrevia a primeira; `filterTaskPlans`/`filterSchedulerQueue` coercionavam `workspace_id`
  em array para `[]` silencioso; DAG/risco/filtros vazavam `TypeError` cru para coleções,
  entradas ou campos impossíveis (`null`, `created_at` numérico, `task_id` em array projetado
  no DAG); estado em arquivo vazava `ENOTDIR` cru com caminho absoluto.
- **Entrega:** hardening mínimo fail-closed em `src/task-scheduler.ts` (`typeof` string exata em
  `validateTaskId` e nos ids de dependências — sem aliasing por coerção; `listHasHole` recusa
  esparsos no envelope em vez de descartar buracos; guarda de `nextStatus` ∈
  {ready, queued, cancelled} antes de lock/IO em `transitionTask`; guardas estruturais com erro
  estável PT em `filterTaskPlans`/`filterSchedulerQueue`/`validateNewDependencies`/
  `buildTaskPlanDag`/`buildTaskPlanRisk` — coleções, entradas, `workspace_id`, `created_at`,
  `dependencies` e `deadline` conferidos antes de uso, mensagens existentes preservadas;
  `saveNewTaskPlan` valida sem ler `plan.task_id` antes do parser e serializa por
  diretório+id (mesma cadeia de `review-adapter`) — concorrentes do mesmo id: exatamente um
  vence, o outro recebe "já existe"; erros do SO embrulhados em PT sem caminho absoluto nem
  código cru, preservando `ENOENT` do diretório de estado e os erros estáveis do módulo).
  Suíte nova `test/task-scheduler-direct-chaos.test.ts` (9 testes, 9 vermelhos pré-fix com o
  `src/` revertido). Resíduo honesto: a corrida entre **processos** distintos no
  `saveNewTaskPlan` ainda pode sobrescrever via `rename` — a serialização é por instância,
  como nas cadeias das Frentes C7-06/C7-07; lock cross-process só existe em
  transição/revisão, e a recuperação de lock órfão é a C7-16 da fila.
- **Validações:** focados 25/25 (nova 9 + `task-envelope` 16); vizinhos 117/117
  (`task-plan-chaos`, `recovery-locks-chaos`, `coherence-diagnostic`, `routine-engine`);
  `npm run check` exit 0; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim
  da Frente 109-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidades e
  status forjados por coerção não executam mais transição nem aliasam planos, o envelope
  direto não aceita mais buracos que virariam `null` persistido, e a criação concorrente não
  sobrescreve mais um plano já gravado. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-10 — `src/model-routing.ts` + `src/route-resolution.ts`
  (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).
## Frente 147-AUTO — C7-10: model-routing + route-resolution fail-closed na superfície direta, sem esparso silencioso, sem candidato/perfil forjado e sem erro cru do SO (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/model-routing.test.ts` (parse nominal, regras/capacidade enfraquecidas, candidato com segredo, loader feliz + symlink), `test/route-resolution.test.ts` (resolução nominal, risco/orçamento/candidatos malformados bem-tipados, cópia de flags), `test/remaining-catalogs-chaos.test.ts` (Frente 88, via CLI) e as suítes consumidoras de route-budget — todas com entradas bem-tipadas vindas do catálogo/envelope validados. Lacunas reais provadas por sonda pré-fix na superfície direta: `parseModelRoutingConfig` aceitava candidates **esparsos** (buraco serializava `null`) e devolvia rotas cujo array de candidates **aliasava** o objeto de entrada; `resolveLogicalRoute` aceitava par perfil/capacidade forjado, `task_id`/`workspace_id` em array/objeto ecoados verbatim, flags de política não-booleanas (`'false'`/`1` passavam), candidatos que o próprio loader recusaria (segredo `token=`, userinfo `user:pass@`, byte de controle, >256 chars, esparso virando fallback `null`) e lançava `TypeError` cru para input/route `null`; `loadModelRoutingConfig` vazava `ENOENT` cru com caminho absoluto e `TypeError` cru para raiz não-string.
- **Entrega:** hardening mínimo fail-closed nos dois módulos. Em `src/model-routing.ts`: `listHasHole` recusa esparsos em candidates e routing_rules (mensagens existentes preservadas); candidates devolvidos são **cópia** (mutar entrada ou rota não reescreve o outro lado); o loader valida a raiz não-string/vazia com erro estável PT e embrulha erros do SO em PT sem caminho absoluto (`wrapOsError` preservando só o código `ENOENT`), passando intactos os erros estáveis do módulo. Em `src/route-resolution.ts`: input/route estruturalmente impossíveis viram resultado `blocked` com razão `invalid_route_input` (nunca `TypeError` cru); perfil fora do conjunto fechado dos 5 perfis ou capacidade divergente do catálogo bloqueiam (`invalid_route_profile`/`invalid_route_capability`, sem ecoar não-string); candidatos passam pela **mesma régua do loader** (`validCandidateRef`: string 1–256, sem controles, sem forma de segredo/userinfo) e por índice sem buracos; identidade da tarefa exige os dois ids string e é ecoada atomicamente (metade forjada apaga os dois, razão `invalid_route_identity`); flags não-booleanas bloqueiam (`invalid_route_policy`) e são emitidas `false`. Suíte nova `test/model-route-direct-chaos.test.ts` (9 testes, 8 vermelhos pré-fix). Nenhum byte muda para entradas válidas do catálogo/envelope (consumidores de route-budget verdes).
- **Validações:** suíte nova 9/9 + `model-routing`/`route-resolution` nominais; vizinhos 170/170 no conjunto focado (`remaining-catalogs-chaos`, `route-budget-reservation-direct-chaos`, `plan-decomposition` + chaos); `npm run check` completo e blueprint antes do merge (ver registro do fechamento no inbox). Rotação mínima verbatim da Frente 110-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; uma rota forjada pela superfície direta não resolve mais como se fosse do catálogo, candidato com forma de segredo não é ecoado como referência selecionada, e o loader não vaza caminhos absolutos do host em erro. `dispatch_authorized`/`reservation_persisted` seguem `false` sempre. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-11 — `src/skill-integrity.ts` (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).
## Frente 148-AUTO — C7-11: skill-integrity fail-closed na superfície direta, erro estável PT sem caminho, variantes sensíveis bloqueadas e limites exatos pinados (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/skill-registry.test.ts` (digest nominal determinístico, `.env` e symlink recusados) e `test/skill-tree-chaos.test.ts` (Frente 91, via CLI `skill verify`: symlink de arquivo/diretório/raiz, FIFO, hard link, profundidade 18, `.env`/`.envrc`/`secret`/`.ssh`/`.git`, ausências e ledger inapto) + `test/cli.test.ts` (verify nominal). Lacunas reais provadas por sonda pré-fix na superfície direta: `computeSkillDigest(null/undefined/número/objeto/array)` vazava `TypeError` cru; diretório ausente, string vazia e arquivo/diretório ilegível vazavam `ENOENT`/`EACCES` cru com caminho absoluto; barra final, `sub/..` e caminho relativo eram recusados espuriamente (`root !== directory` sem normalizar); `prod.env`/`Prod.ENV` (extensão `.env` fora do prefixo), `.GIT` em maiúsculas e `my-creds.json` escapavam do bloqueio de caminho sensível/metadados e entravam no digest. Limites 2048 arquivos/32 MiB/profundidade 16 existiam sem pin direto de borda.
- **Entrega:** hardening mínimo fail-closed em `src/skill-integrity.ts` (nenhum byte muda para a árvore válida do CLI: digest idêntico). Validação prévia de entrada (string não-vazia, erro estável PT) + embrulho único no estilo das frentes recentes (erros estáveis do módulo passam intactos; o resto — SO cru com caminho — vira `Falha ao inspecionar o diretório da skill.`, sem código nem caminho); `resolve()` antes da comparação canônica (barra final/relativo/`..` aceitos, symlink em qualquer componente segue recusado porque `realpath` diverge); `sensitivePath` bloqueia também `*.env` (qualquer prefixo) e `creds` no basename, com controles benignos pinados (`environment.md`, `prod.env.md`, `credit.md` seguem válidos); `.git` comparado sem caixa; `handle.close()` best-effort não mascara erro de leitura. Suíte nova `test/skill-integrity-direct-chaos.test.ts` (11 testes, 4 vermelhos pré-fix: tipos impossíveis, formas canônicas, variantes sensíveis, EACCES cru) pinando ainda: symlink no pai, `SKILL.md` minúsculo/em subdiretório/como diretório, 2048 aceito × 2049 recusado, >32 MiB esparso recusado antes de ler, profundidade 16 aceita × 17 recusada, determinismo sob ordem inversa de criação e `SKILL.md` vazio aceito.
- **Validações:** focados 26/26 (nova 11 + `skill-registry` + `skill-tree-chaos`); `npm run check` exit 0 completo; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 111-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; um chamador direto não obtém mais `TypeError`/caminho absoluto do host nem inclui arquivo `.env`/`creds`/`.GIT` no digest pinado de uma skill, e erro de permissão não vaza a árvore instalada. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-12 — `src/runtime-session.ts` (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 149-AUTO — C7-12: runtime-session fail-closed na superfície direta, sem coerção de identidade/status, sem TypeError cru e sem caminho absoluto vazando (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/runtime-session-chaos.test.ts` (persistido via CLI), `test/runtime-recovery.test.ts`, `test/runtime-restart.test.ts`, `test/runtime-adapter.test.ts`, `test/runtime-effect-identity.test.ts`, `test/runtime-automatic-retry.test.ts` e `test/recovery-inspection.test.ts` — todas com entradas bem-tipadas vindas do parser/escritores validados. Lacunas reais provadas por sonda pré-fix na superfície direta: o parser coercionava `task_id`/`workspace_id` em array pela régua do `String()` (aliasing da chave legítima) e aceitava `runner_status`/`result_status` em array, persistindo o registro com arrays recarregados como válidos; `read`/`list`/`save`/`lockExists`/`recover` vazavam `ENOENT` cru com caminho absoluto e `TypeError` cru para diretório/`sessionId` não-string; `save` vazava `TypeError` cru para registro circular/`null`; predicados (`hasAttemptLineage`, `isRuntimeSessionV4`, `runtimeAttemptNumber`, `isRuntimeSessionTerminal`), `countAutomaticAttempts`, `resolveRuntimeAttemptChain`/`validateRuntimeAttemptChains` (inclusive cadeias esparsas aceitas em silêncio), builders de identidade/escopo/hash de reconciliação e os escritores `appendRuntimeSession*`/`auditRuntimeSessionReplay` vazavam `TypeError` cru para entradas impossíveis; `acquireRuntimeSessionMutationLock` aceitava operação forjadas (`'bogus'`) e gravava lock órfão ilegível antes de recusar na liberação.
- **Entrega:** hardening mínimo fail-closed em `src/runtime-session.ts` (nenhum byte muda para registros válidos). `typeof` string exata em `task_id`/`workspace_id`/`runner_status`/`result_status` no parser e nos campos do lock de mutação (sem aliasing por coerção); guardas estruturais com erro estável PT em predicados, contagem de tentativas automáticas, resolução/validação de cadeias (listas densas de registros, `dispatch_id` string), `runtimeLimits`, builders de dispatch/tentativa/escopo e hash de reconciliação (efeitos densos com `effect_key` string e desfecho no conjunto fechado); `requireSessionId`/`requireStateDirectory` pré-efeito em leitura/listagem/save/locks/recuperação; `wrapOsError` único — erros estáveis do módulo passam intactos, SO cru vira mensagem PT sem caminho absoluto preservando só o `code` original (o `recovery-inspection` distingue erro codificado); leitura de arquivo/sessão ausente vira "não encontrada" com `ENOENT`; `save` valida registro e serialização antes de criar estado; `appendRuntimeSession*`/`auditRuntimeSessionReplay` só aceitam o que o parser fechado aceita (registro forjado recusa antes de tocar o ledger); `acquire` valida sessão/tarefa/workspace/operação ∈ {finish, recover} antes de qualquer escrita — operação forjada não deixa mais lock órfão. Suíte nova `test/runtime-session-direct-chaos.test.ts` (8 testes, 8 vermelhos pré-fix com o `src/` revertido). O pin da C6-23 em `test/runtime-adapter-chaos.test.ts` ("String() coercion … pollutes the persisted record") foi atualizado para o comportamento corrigido: a coerção na camada do adapter (gateado, intocado) agora recusa na persistência — a sessão fica `starting`, sem registro poluído recarregado; o resíduo da coerção no adapter segue `[ABERTA]` do Bloco B.
- **Validações:** focada 8/8; vizinhos 182 no conjunto (direct-chaos + session-chaos + recovery + restart + adapter + effect-identity + automatic-retry + recovery-inspection + backoff-supervisor[+chaos]): 181 verdes, 1 skip honesto de probe; `npm run check` com 1 falha no flake conhecido de probe B11 (`runtime-real-bridge`, bwrap/prlimit sob carga da suíte completa) — verde isolado 11/11 na rerun, sem relação com o módulo; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 112-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidade/status forjados por coerção não aliasam mais sessões legítimas nem são recarregados como válidos, a superfície direta não vaza mais `TypeError` cru nem caminho absoluto do host, e escritores de auditoria não gravam mais eventos a partir de registro que o próprio parser recusaria. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-13 — `src/routine-registry.ts` + `src/routine-schedule.ts` (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).
## Frente 150-AUTO — C7-13: routine-registry + routine-schedule fail-closed na superfície direta, sem erro cru de Intl/Date, sem coerção de identidade, snapshots destacados e replay cross-workspace recusado (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/routine-schedule.test.ts` (cron estrito,
  fusos IANA, DST, agenda impossível), `test/routine-registry-chaos.test.ts` (persistido:
  truncamento, hash adulterado, duplicado, auto-aprovação, pausa inválida),
  `test/routine-engine(-chaos).test.ts`, `test/routine-ticker(-chaos).test.ts`,
  `test/routine-webhook(-server).test.ts`, `test/routine-guards(-chaos).test.ts` (C6-08/C6-09) e
  `test/vault-webhook-chaos.test.ts` — todos com entradas bem-tipadas vindas do parser/CLI/Motor.
  Lacunas reais provadas por sonda pré-fix na superfície direta: `wallClock` vazava `RangeError`
  cru para instante inválido e fuso inválido e coercionava `null`→época e string de data;
  `nextRun` vazava `TypeError` cru para agenda forjada (`null`, sem Sets, Sets como arrays) e
  varria o horizonte em silêncio para Sets de strings; `runsBetween` fabricava disparos com
  `toMs` `NaN`/string e aceitava `max` fracionário/string por coerção; `routineTaskId(null)`
  vazava `TypeError` cru e `webhookRunKey` hasheava array/`null`/`123` como se fossem o id/nonce
  legítimos (aliasing); `validateRoutineDefinition` vazava `TypeError` cru para
  definição/template `null` e espalhava string de `context_refs` em caracteres;
  `webhookRunRejection` vazava `TypeError` cru para estado forjado; `open` vazava `TypeError` cru
  (`path`, `options.now`) e `ENOTDIR` cru com caminho absoluto, e relógio mentiroso vazava
  `TypeError`/`RangeError`; atores em array passavam pelo `ID.test` coercitivo e vazavam
  `TypeError` cru do ledger; `get`/`routines`/`create` devolviam o estado vivo mutável (status,
  `runs`, Sets de cron saltaram pelo chamador); `recordFinished` com desfecho bogus, corrida
  desconhecida e `recordSkipped` com motivo forjado "sucedia" sem aplicar (rejeição silenciosa no
  replay), `recordFailurePause` aceitava run key forjada; replay aceitava criação com
  `workspace_id` do payload divergente do evento e pausa com `actor` do payload divergente do
  ator do evento; duas aprovações concorrentes "venciam", e o motor relia o objeto vivo para
  saber o desfecho aplicado.
- **Entrega:** hardening mínimo fail-closed em `src/routine-schedule.ts`,
  `src/routine-registry.ts` e no consumidor `src/routine-engine.ts` (nenhum byte de ledger muda
  para entradas válidas). Agenda: `assertScheduleShape` (Sets densos não-vazios com inteiros nas
  faixas de cada campo — domingo 7 forjado recusa em vez de nunca casar — e booleanos de
  restrição), `assertInstantMs` (inteiro seguro dentro do intervalo de `Date`) em
  `wallClock`/`nextRun`/`runsBetween`, fuso validado antes do cache, mensagens de fuso sem ecoar
  valor não-string, `runsBetween` recusando `max` não-inteiro/negativo (0 segue []), candidatura
  além do último instante de `Date` devolve `null` sem `RangeError`. Registro: `typeof` string
  exata em `routineTaskId`, `webhookRunKey` (sem aliasing por coerção), `require`, atores de
  approve/pause/resume e listas por índice (sem buraco) no parser e na definição;
  `validateRoutineDefinition` recusa definição/template/orçamento não-objeto, listas não-lista
  (string não vira caracteres) e relógio não-inteiro com erro estável PT;
  `webhookRunRejection` devolve `malformed` para estado estruturalmente impossível (nunca lança);
  `open` valida diretório/opções/relógio e `#nowMs` embrulha qualquer desvio do relógio em
  `Relógio inválido.` sem vazar a causa; erros do SO na leitura/escrita do ledger embrulhados em
  PT sem caminho preservando só o `code`. Escritores: `recordFinished` valida desfecho fechado e
  formato/existência da execução antes de escrever (a remota já terminada resolve: vale o
  primeiro, semântica preservada); `recordSkipped` valida o motivo literal e o instante;
  `recordFailurePause` exige run existente; `recordTriggered` valida instante seguro e digest
  hex-64 antes de escrever; approve/pause/resume/skip/autopause conferem a rejeição da própria
  sequência no replay e lançam erro estável quando recusados — concorrentes determinísticas:
  exatamente um aprovador vence, creates idênticas seguem uma pela chave de idempotência.
  Leituras devolvem snapshots destacados (`get`/`routines`/`create`/`recordFired`/
  `recordTriggered`): mutar o retorno não pausa, inventa execução nem reescreve o cronograma
  vivo; o motor passou a reler o estado fresco depois de reconciliar (incluindo o desfecho
  efetivamente aplicado que reporta) em vez de depender de aliasing. Replay: evento de criação
  com workspace do payload divergente do evento e qualquer evento `routine.*` com workspace
  divergente da rotina recusam `workspace_mismatch`; campo `actor` presente em pausa/retomada
  confere com o ator do evento (ausente segue compatível com o histórico). Suíte nova
  `test/routine-registry-schedule-direct-chaos.test.ts` (10 testes, 10 vermelhos pré-fix com o
  `src/` revertido).
- **Validações:** focados 91/91 (nova + schedule + registry-chaos + engine/engine-chaos +
  ticker/ticker-chaos + webhook/webhook-server + guards/guards-chaos + vault-webhook-chaos);
  suíte nova pré-fix 10/10 vermelha com o `src/` revertido; `npm run check` exit 0 (2243+40);
  blueprint verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 113-AUTO e
  114-AUTO ao archive (teto de 256 KiB; `docs/34` em 261058 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidade e nonce
  forjados por coerção não aliasam mais chaves legítimas de disparo/webhook, estado devolvido não
  pode ser mutado para pausar rotina alheia nem inventar execução ocupada, escritores não
  reportam mais sucesso por evento que o replay recusou, e evento forjado de outro workspace não
  cria nem pausa rotina neste registro. O motor apenas relê o estado que já sincronizava — nenhuma
  regra de disparo, guarda ou teto mudou. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-14 — `src/agent-roster.ts` + `src/agent-assignment.ts`
  (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 151-AUTO — C7-14: roster e atribuição de agentes fail-closed na superfície direta (GUB-017, Camada 7 Bloco 7A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/agent-roster.test.ts` (nominal),
  `test/agent-assignment.test.ts` (nominal + CLI + rotina), `test/agent-state-chaos.test.ts`
  (CEO/memória — não é roster), `test/delegation-assignment-chaos.test.ts` (C5-3, persistido) e
  `test/delegation-proposals.test.ts`. A superfície direta forjada não era exercitada.
- **Sonda pré-fix provou:** `get`/`active`/`all` devolviam os objetos **vivos** do quadro — mutar o
  retorno escalava `max_risk_level` L2→L4, trocava `sponsor_id` e aposentava o agente na instância;
  `validateAgentProfile(null)` e `register`/`retire` com ator `null` vazavam `TypeError` cru;
  `currency: ['USD']` passava pela coerção do `RegExp.test` como se fosse a moeda legítima;
  `ingest(null)`/`ingest({})`, `open(123)`, `ceilingRejection` com plano/orçamento `null` e
  `responsibleAgent(state, null)` vazavam `TypeError` cru; custo `NaN` escapava do teto porque
  `NaN > teto` é falso; `riskRank` ecoava o valor forjado na mensagem (`[object Object]`);
  `requested_by` em array casava o regex do dono de rotina por coerção e nomeava o agente errado.
  Registro concorrente idêntico resolvia dos dois lados com um só evento (idempotente — pinado).
- **Entrega:** hardening mínimo fail-closed em `src/agent-roster.ts` e `src/agent-assignment.ts`
  (nenhum byte de ledger muda para entradas válidas). Roster: `validateAgentProfile` recusa perfil
  não-objeto e confere `currency` como string exata antes do regex; `riskRank` exige string exata e
  falha com mensagem estável sem ecoar o valor; `register`/`retire` validam o ator (objeto com
  `type`/`id` strings) antes de qualquer leitura/escrita; `get`/`active`/`all` devolvem snapshots
  congelados destacados; `ingest` recusa registro estruturalmente impossível (sequência não inteira
  segura, evento ausente) com erro estável sem avançar o cursor; construtor recusa diretório de estado
  não-string/vazio. Atribuição: `assign` exige `typeof` string exata nos três ids antes dos regexes;
  `ceilingRejection` recusa plano/agente/orçamento impossíveis com erro estável e trata custo
  não-finito/não-numérico como `budget_above_agent_ceiling` (nunca passa pelo teto);
  `responsibleAgent` recusa plano impossível antes de abrir os livros e `routineOwner` só casa
  `requested_by` string exata. Suíte nova `test/agent-roster-assignment-direct-chaos.test.ts`
  (9 testes, 8 vermelhos pré-fix com o `src/` original; o de concorrência idêntica já era verde e
  foi pinado).
- **Validações:** focados 49/49 (nova + roster + assignment + state-chaos + delegation-assignment);
  vizinhos agent-delegation/delegation-proposals/ceo/agent-memory/execution-prompt 40/40;
  `npm run check` exit 0 (2252+40); blueprint verde; `git diff --check` limpo. Rotação mínima
  verbatim da Frente 115-AUTO ao archive (teto de 256 KiB; `docs/34` ~257 KB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; mutar o perfil devolvido
  por uma leitura não escala mais risco, orçamento nem patrocinador do agente na instância viva,
  identidade forjada por array/objeto não aliasa ids, moeda, ator nem dono de rotina legítimos, e
  custo impossível não escorrega pelo teto do agente. Nenhuma regra de hierarquia, patente ou teto
  mudou para entradas válidas. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-15 — `src/event-ledger.ts` (leitura/reescrita concorrente
  além da Frente 98; Bloco 7A).

## Frente 152-AUTO — C7-15: Event Ledger fail-closed na superfície direta (sem envenenamento por coerção, sem erro cru do SO) (GUB-017, Camada 7 Bloco 7A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/event-ledger.test.ts` (nominal, lock da
  Frente 98 — concorrência, roubo de lock órfão, PID vivo, lock vazio/corrompido),
  `test/event-ledger-chaos.test.ts` (persistido forjado: truncamento, hash/cadeia, forma bruta) e
  consumidores (`audit-gaps`, `ledger-trace`, `operational-alerts`, `runtime-session`). A superfície
  direta forjada não era exercitada.
- **Sonda pré-fix provou fail-open com envenenamento:** `event_type`/`workspace_id` em array e
  `occurred_at` numérico passavam pelos regexes/`Date.parse` por coerção e eram persistidos — o
  próprio leitor fechado recusava a escrita (`Estrutura inválida na sequência 1`) e todo append
  seguinte falhava para sempre; `actor_id` em array vazava `TypeError` cru (`value.trim`);
  `summarizeSourceFreshness`/`filterEventRecords`/`summarizeEventRecords` com registros
  nulos/esparsos/forjados vazavam `TypeError` cru, aceitavam filtro em array em silêncio (regex
  coagido, casamento vazio) e ecoavam `workspace_id` não-string no resumo; estado em arquivo vazava
  `ENOTDIR` com caminho absoluto em leitura e append; empate de proveniência no frescor dependia da
  ordem de entrada; lista de payload do chamador ficava aliasada no evento gravado.
- **Entrega:** hardening mínimo fail-closed em `src/event-ledger.ts` (nenhum byte de ledger muda
  para entradas válidas). `appendLedgerEvent` exige input-objeto, diretório string e `typeof` string
  exata em `event_type`/`workspace_id`/`actor_type`/`occurred_at` e nos quatro campos de
  proveniência antes de qualquer escrita — identidade forjada recusa sem tocar o disco;
  `validateIdentifier` confere string exata; `normalizePayload` copia listas por índice (buraco
  recusado, sem aliasing com o chamador). As três superfícies puras conferem a coleção por índice
  (não-lista/buraco/não-objeto = erro estável PT), `now` exige `Date`, `workspace_id` de
  filtro/resumo/frescor exige string exata, proveniência parcial ou com tipo/impossível no frescor
  recusa em vez de comparar via `NaN`, e o desempate do frescor é canônico (recebido, observado, id
  de origem). Leitura e escrita embrulham todo erro do SO em PT sem caminho na mensagem (só o `code` na
  propriedade, contrato dos embrulhos consumidores como o routine-registry), preservando só o
  contrato `ENOENT` de estado ausente (ledger vazio sem criar estado). Suíte nova
  `test/event-ledger-direct-chaos.test.ts` (10 testes, 9 vermelhos pré-fix; leitura durante escritas
  concorrentes já era prefixo-válido e foi pinada). Concorrência idempotente pinada: 5 appends
  simultâneos com a mesma chave runtime v2 geram exatamente um registro.
- **Validações:** focados 10/10 + vizinhos 162/162 (`event-ledger`, `-chaos`, `audit-gaps(-chaos)`,
  `ledger-trace(-chaos)`, `operational-alerts(-chaos)`, `runtime-session(-chaos)`);
  `npm run check` exit 0; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da
  Frente 116-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; uma identidade forjada
  por array/objeto não é mais gravada no ledger compartilhado (antes envenenava o estado de todos os
  workspaces leitores), e nenhum caminho absoluto do host vaza em erro de leitura/escrita. Nenhuma
  regra de hash/cadeia, idempotência, lock ou formato gravado mudou para entradas válidas. Nenhum
  claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-16 — lock residual após crash da fila de tarefas
  (ADR-0009: "recuperação automática fica para etapa futura"): conferir se já existe; se não,
  recuperação determinística do lock órfão como a Frente 98 fez no ledger (Bloco 7B).

## Frente 153-AUTO — C7-16: lock residual da fila de tarefas recuperado deterministicamente (ADR-0009) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/task-envelope.test.ts`,
  `test/task-plan-chaos.test.ts` e `test/task-scheduler-direct-chaos.test.ts` (C7-09) exercitam
  envelope/transições bem-tipadas e a superfície direta, mas nenhum exercício de lock residual:
  `transitionTask`/`reviseDraftTaskPlan` abriam `.lock` vazio com `wx` e recusavam qualquer
  `EEXIST` — um crash deixava o lock órfão indistinguível de escritor vivo para sempre
  (ADR-0009: "recuperação automática fica para etapa futura"). O padrão da Frente 98 no ledger
  já provava a solução; não existia para a fila de tarefas.
- **Sonda/suíte pré-fix (4 vermelhos):** lock órfão com dono de PID morto bloqueava transição e
  revisão; duas transições concorrentes idênticas faziam a segunda falhar por contenção em vez
  de replay idempotente; a inspeção de recuperação classificava o lock de tarefa com dono
  canônico como `invalid`.
- **Entrega:** helper único de lock por tarefa em `src/task-scheduler.ts` (nenhum byte de plano
  muda para entradas válidas): detentor grava `{pid, token, acquired_at}` logo após o `wx`;
  contendente aguarda escritor vivo até 2 s (polls de 10 ms), rouba somente com PID
  comprovadamente morto (ESRCH — EPERM/PID reutilizado tratam como vivo), inode/conteúdo
  reconferidos estáveis e rename verificado com restauração por `link`; lock
  vazio/corrompido/forjado/symlink/designação divergente falha fechado após grace de 250 ms sem
  mutação; liberação só remove se dev/ino conferem (nunca apaga lock alheio). As duas escritoras
  compartilham o helper. `src/recovery-inspection.ts` passa a classificar o lock de tarefa com
  dono canônico como `available` (pid, `started_at` projetado de `acquired_at`, task_id do nome);
  vazio segue `empty`, demais formas `invalid` sem campos. ADR-0009 atualizado. Suíte nova
  `test/task-lock-recovery.test.ts` (7 testes: órfão morto recuperado nas duas escritoras, vivo/
  próprio fail-closed intocado, 9 variantes malformadas sem roubo, symlink sem seguir o alvo,
  concorrência idêntica serializada com um avanço + um replay, diagnóstico available/empty).
  Resíduo honesto e já pinado: lock vazio (crash entre o `wx` e a gravação do dono) segue
  fail-closed sem roubo — é o escopo da C7-17.
- **Validações:** focados 168/168 (nova + task-scheduler-direct-chaos + task-envelope +
  task-plan-chaos + recovery-inspection + recovery-locks-chaos); `npm run check` exit 0
  (serial 40/40); blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da
  Frente 117-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; um crash durante
  transição/revisão não trava mais a tarefa para sempre, e nenhum caminho de roubo abre para
  PID vivo, próprio, reutilizado ou dono incerto — contenção segue fail-closed com a mesma
  mensagem estável. Nenhuma regra de transição, envelope ou grafo mudou para entradas válidas.
  Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-17 — resíduo registrado no handoff: "SIGKILL entre o
  `wx` e a gravação do dono deixa lock vazio" — localizar o registro, reproduzir e tratar o
  lock vazio de forma determinística e fail-closed (Bloco 7B).

## Frente 154-AUTO — C7-17: lock vazio da fila de tarefas tratado deterministicamente (nunca nasce vazio; vazio estável recuperado fail-closed) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo localizado (registrado na Frente 153-AUTO):** a C7-16 deixou pinado que um lock
  vazio (SIGKILL entre o `wx` e a gravação do dono `{pid,token,acquired_at}`) seguia
  fail-closed para sempre — indistinguível de um escritor lento, bloqueava transição e
  revisão da tarefa eternamente. O mesmo desenho `wx`→write existe no lock do ledger e em
  outros escritores; o escopo desta frente é o lock de tarefa, onde o resíduo estava
  registrado.
- **Entrega:** em `src/task-scheduler.ts` (nenhum byte de plano muda para entradas válidas),
  o lock passa a ser publicado completo via `link(tmp_<uuid>, lock)` (atômico, `EEXIST` se
  ocupado) — nunca existe lock vazio de um detentor vivo dos escritores atuais, e o tmp é
  removido em sucesso e em contenção. `inspectTaskLock` marca `empty` só para arquivo
  regular 0600, nlink 1, conteúdo exatamente vazio. O contendente rouba o lock vazio somente
  quando a identidade (dev/ino/tamanho/mtime) fica estável por toda a grace de 250 ms e numa
  reconferência de 30 ms, com rename verificado e restauração por `link` em corrida (mesmo
  protocolo do dono morto da C7-16). Vazio instável, com permissões amplas, symlink ou
  conteúdo não-vazio malformado (incl. só-espaços) segue fail-closed sem mutação; o handle
  adquirido é conferido por dev/ino contra o tmp publicado antes de devolver. ADR-0009
  atualizado. Suíte `test/task-lock-recovery.test.ts` atualizada (10 testes: recuperação do
  vazio na transição e na revisão sem resíduo tmp/stale, vazio 0644 fail-closed, dois
  contendentes com exatamente um avanço; variante de só-espaços entra no conjunto
  malformado). Pré-fix: os 2 testes novos de recuperação vermelhos (reversão do `src/`).
- **Validações:** focada 10/10; vizinhos 161/161 (task-scheduler-direct-chaos, task-envelope,
  task-plan-chaos, recovery-inspection, recovery-locks-chaos); `npm run check` exit 0 na
  reexecução (serial 40/40; a 1ª corrida falhou em runtime-backoff-supervisor sob carga —
  14/14 isolado, flake de probe conhecido); blueprint verde; `git diff --check` limpo.
  Rotação mínima verbatim da Frente 118-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; um crash na
  janela de publicação não trava mais a tarefa para sempre, e nenhum caminho de roubo abre
  para lock instável, permissivo, symlink ou conteúdo malformado — contenção segue
  fail-closed com a mesma mensagem estável. Resíduo honesto fora de escopo: a mesma janela
  `wx`→write existe no lock do Event Ledger (e em outros escritores); tratar fica para frente
  própria com evidência. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-18 — resíduo registrado no handoff: "escrita
  in-place que pousa inteiramente depois…" — localizar o registro completo
  (`grep -n 'in-place' docs/34-agent-handoff.md`), avaliar e corrigir se local e sem gate;
  senão documentar (Bloco 7B).

## Frente 155-AUTO — C7-18: escrita in-place concorrente no discovery — dupla leitura reconferida (bytes misturados nunca inventariados; instante vazio coerente documentado) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo localizado (Registro da Frente 96):** escrita in-place que pousa
  inteiramente depois do stat pós-leitura apresenta os bytes coerentes
  anteriores; a sonda original in-place falhou exatamente na janela do
  truncate e foi substituída pela rename-swap. Sem inventário prévio não há
  baseline para o discovery como há no contexto (SHA-256).
- **Sonda pré-fix (writer in-place no mesmo inode, conteúdo A/B de mesmo
  tamanho alternando sem parar, 60 rodadas de `discoverWorkspace` x10
  execuções sobre o módulo atual):** bytes misturados inventariados: **0/600**
  (a reconferência dev/ino/nlink/tamanho/mtime/ctime da Frente 96 sustenta a
  invariante neste filesystem); instante de truncate inventariado como
  arquivo vazio (0 bytes, SHA da string vazia): 6–11 por 60 rodadas em todas
  as execuções — a sequência inteira de leitura cabe na janela
  truncate→write do escritor (na sonda, mesmo processo disputa o threadpool;
  entre processos exige o escritor pausado exatamente aí).
- **Entrega:** em `src/workspace-discovery.ts`, após a leitura posicionada e
  o stat pós-leitura existentes, o discovery relê o handle do início
  (`readHandleFromStart`, leituras posicionadas — `readFile` avança a
  posição) e exige igualdade byte a byte com a primeira leitura mais um
  segundo stat estável; divergência degrada para
  `skipped_unsupported` + `truncated: true` (mesma degradação honesta da
  Frente 96). Isso fecha a leitura misturada por construção (duas leituras
  iguais + stat estável), sem depender da granularidade de timestamp do
  filesystem. Nenhum byte muda para entradas válidas sem escrita concorrente.
  **Resíduo irredutível documentado (não é fail-open):** escritor pausado
  entre truncate e write durante ambas as leituras apresenta um arquivo
  vazio coerente, indistinguível de arquivo genuinamente vazio sem baseline;
  e escrita que pousa inteiramente depois da última reconferência resta um
  snapshot coerente anterior, por desenho. O consumo fecha: `workspace
  context` recusa conteúdo cujo SHA/tamanho diverge do inventário
  (`src/workspace-context.ts`, conferência por hash pré-emissão), então um
  inventário do instante vazio nunca entrega conteúdo errado ao consumidor.
  Suíte `test/plan-decompose-workspace-chaos.test.ts` ganha o teste in-place
  (12 rodadas; invariante: presente = A/B coerente ou o instante vazio
  documentado, ausente ⇒ `truncated: true`) e o cabeçalho registra a sonda
  C7-18; a rename-swap da Frente 96 segue intacta. Sonda temporária removida
  (o teste commitado é a forma estável da mesma sonda).
- **Validações:** focados 37/37 (plan-decompose-workspace-chaos +
  workspace-discovery-chaos) com o teste in-place verde em 3/3 repetições
  isoladas; vizinhos 91/91 (workspace-context-chaos + workspace-config-chaos);
  `npm run check` exit 0 (2273 paralelos + 40 seriais, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
  Rotação mínima verbatim da Frente 119-AUTO ao archive (teto de 256 KiB;
  docs/34 em 257916 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  a árvore continua sendo a do próprio workspace do operador, symlink e
  drift seguem degradando como na Frente 96, e a única mudança observável
  sob escrita concorrente é degradar mais (nunca entregar bytes de duas
  escritas). Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado); `node_modules` local do
  worktree foi symlink apenas para build/teste e removido sem commit.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-19 — varredura transversal: nenhum
  comando da CLI expõe erro cru (`SyntaxError`, `ENOENT`, `EACCES`, stack) ao
  usuário — teste de varredura sobre os comandos com estado corrompido;
  corrigir os não-gated (o cofre fica fora: gate GUB-012) (Bloco 7B).

## Frente 156-AUTO — C7-19: varredura transversal de erro cru na CLI — código do SO, SyntaxError/stack e caminho absoluto nunca chegam ao usuário (cofre fora, gate GUB-012) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Sonda pré-fix (45 comandos × cenários: estado JSON corrompido, lixo
  binário, ledger como diretório, diretório de estado 000, config ausente/
  ilegível/YAML inválido, `--file` ausente):** estado corrompido em conteúdo
  já era tratado sem vazamento; os vazamentos reais eram (1) `readYaml` da
  CLI embutindo caminho absoluto + mensagem crua do SO/parser — o erro de
  YAML ainda ecoava trecho do arquivo; (2) erros crus do SO propagados ao
  catch central (`workspace inspect` mkdir, `connector list|validate`
  lstat, `runner profiles|runs` lstat); (3) `--file` ausente em
  agent/routine/memory/ceo vazando `ENOENT ... lstat '/absoluto'`; (4) o
  detalhe do probe do sandbox embutindo o comando/caminhos do erro cru.
- **Entrega (sem tocar no cofre, gate GUB-012):** `src/cli.ts` — `readYaml`
  com mensagens estáveis PT só com o basename (nunca caminho absoluto,
  código do SO ou trecho do arquivo); `validateConfig`/`validateRegistry`
  nomeiam só o basename; sanitizador central `publicErrorMessage` no catch
  de `runCli` e em todos os avisos `Aviso:` de stderr (código do SO,
  `SyntaxError/TypeError/RangeError/YAMLParseError`, framing de stack ou
  caminho absoluto viram um erro genérico honesto; mensagem PT estável
  passa intacta). `src/cli-governance.ts` — `assertProjectFile`/
  `readProjectFile` embrulham lstat/read em
  `Não foi possível ler o arquivo informado.` e `readDefinitionFile`
  embrulha o parse em `Arquivo de definição inválido.` (erros estáveis de
  localização, ex. "dentro do projeto", preservados). `src/sandbox-runner.ts`
  — o detalhe de indisponibilidade do sandbox não embute mais a mensagem
  crua do probe (o probe continua falhando fechado; a 1ª corrida do check
  pegou exatamente esse caso nos pins de `runner doctor`, corrigido na
  fonte, não no sanitizador). Pins atualizados em
  `test/governance-cli-conformance.test.ts` (`/ENOENT/` →
  `/Não foi possível ler o arquivo informado/`; detalhe cru do parser YAML
  → `/Arquivo de definição inválido/`): são a antiga exposição crua agora
  proibida pela C7-19, não afrouxamento.
- **Validações:** suíte nova `test/cli-raw-error-sweep.test.ts` (9 testes;
  6 vermelhos pré-fix por reversão do `src/` — os 3 cenários de conteúdo
  corrompido já eram limpos); sonda independente pós-fix com 0 vazamentos;
  focados 9/9; vizinhos 225/225 (governance, cli-governance, help, cli,
  workspace-config) e sandbox/runtime-restart 22/22; `npm run check` exit 0
  (2282 paralelos + 40 seriais, 0 falhas) na corrida final;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
  Rotação mínima verbatim da Frente 120-AUTO ao archive (teto de 256 KiB;
  docs/34 em ~256 KB após a entrada).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder
  novo; o operador perde o caminho absoluto e o código cru nas mensagens,
  mas nenhum caminho de decisão muda — toda recusa segue recusa, só que
  dita em português estável. Nenhum comportamento para entradas válidas
  muda. Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado); `node_modules` local
  do worktree foi symlink apenas para build/teste e removido sem commit.
  O cofre (`vault`) ficou fora por gate: o resíduo já conhecido da frente
  própria de taxonomia de erro do cofre segue `PENDENTE DE APROVAÇÃO
  HUMANA` (GUB-012), sem aprová-lo nem removê-lo.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-20 — `docs/23-quality-gates.md`
  (~linha 55, "ainda não existe registry de…"): conferir o que falta;
  implementar se for local e sem gate, senão registrar (Bloco 7B).

## Frente 157-AUTO — C7-20: docs/23 sincronizada — o registry de reviewers independentes já existe (só documentação) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo conferido (`docs/23-quality-gates.md:55`):** a frase "ainda não
  existe registry de reviewers independentes" era falsa: o registry existe
  e é exercitado por suítes (`src/review-registry.ts`, `review
  list/run/show/history` na CLI, `reviewers.yaml` criado pelo `init` com
  `0600`, validação fechada ≤128 reviewers/128 KiB/ids únicos — cobertura
  nominal em `test/review-registry.test.ts` e caos em
  `test/gate-review-chaos.test.ts`). Nada faltava implementar porque nada
  faltava no código: só a documentação estava desatualizada.
- **Entrega (somente `docs/23-quality-gates.md`):** a frase removida e o
  parágrafo substituído pela descrição fiel do registry real (criação pelo
  `init`, subconjunto fechado, limites, comandos `review list/run/show/
  history`, independência exigida no `run`, ponteiro para a docs/47) — sem
  alegar além do que as suítes provam. Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde ("GUBERN
  documentation structure OK"); `npm run check` exit 0 (serial 40/40 na
  corrida final); `git diff --check` limpo. `node_modules` local do
  worktree foi symlink apenas para o check e removido sem commit.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só
  documentação. Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-21 —
  `docs/adr/ADR-0013-local-worktree-change-reports.md` (~linha 34, "não
  implementada"): conferir o que falta; implementar se for local e sem
  gate, senão registrar (Bloco 7B).
## Frente 158-AUTO — C7-21: ADR-0013 sincronizado — a leitura de conteúdo para review já existe como etapa separada (só documentação) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo conferido (`docs/adr/ADR-0013-local-worktree-change-reports.md:32-34`):** o bullet de Consequências dizia que "a leitura do conteúdo para review é uma etapa separada e ainda não implementada" — falso hoje. Evidência: `gubern review run` (src/cli.ts) monta o worktree gerenciado somente-leitura em `/workspace` (`workspace_access: 'read-only'`; `--ro-bind` em `src/sandbox-runner.ts`, pinado em `test/sandbox-runner.test.ts` "reviewer sandbox mounts the task worktree read-only"), falha fechado sem sandbox disponível (probe) e o pedido `gubern.review.v1` (`src/review-adapter.ts`) referencia caminhos/tamanhos/hashes sem copiar conteúdo; `docs/10` marca [x] o protocolo de revisão de conteúdo. A decisão do ADR (relatório metadata-only, sem conteúdo persistido centralmente) não muda.
- **Entrega (somente `docs/adr/ADR-0013-local-worktree-change-reports.md`):** bullet substituído pela descrição fiel da etapa separada já implementada, com o limite honesto preservado: identidade autenticada do worker reviewer e enforcement de findings na integração continuam pendentes (docs/10, sem alegar além do provado). Nenhum `src/` ou teste tocado.
- **Validações:** focados 20/20 (`agent-handoff-rotation` + `sandbox-runner` via `dist/test`); `npm run check` exit 0 (2282 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 121-AUTO ao archive (teto de 256 KiB; docs/34 em ~255 KB após a entrada).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só documentação de um comportamento já existente e provado por suíte. Nenhum `claimed_path` da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-22 — `docs/40-runtime-automatic-retry.md` §4.6 ("operação proposta, não implementada"): conferir se é local (GUB-005 local) ou distribuída (gated); só implementar se local e sem gate, senão registrar (Bloco 7B).
## Frente 159-AUTO — C7-22: docs/40 §4.6 sincronizada — a operação de retry automático local já existe (Frente 11/13); só o P8 em perfil real segue gated (só documentação) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo conferido (`docs/40-runtime-automatic-retry.md` §4.6):** a seção
  dizia "Operação proposta (não implementada nesta frente)" e "`gubern runtime
  auto-retry` — **não existe no código atual**". Verdade apenas como foto da
  Frente 10/13 (desenho): a operação foi implementada na Frente 11/13 somente
  sobre o worker fake contratual local (registro na própria seção 12 do
  documento; `src/runtime-adapter.ts` núcleo `autoRetry`/`createRetryAttempt`,
  `src/cli.ts` despacho, política `automatic_retry` em `src/sandbox-runner.ts`,
  suíte `test/runtime-automatic-retry.test.ts`) e o supervisor da Frente 14/14
  delega ao mesmo núcleo (seção 13). Classificação do resíduo: a parte local
  (GUB-005 local) já está implementada e provada sobre o fake — nada faltava
  codar; a parte distribuída/real (habilitar `automatic_retry` em perfil real
  fora do arranjo provado, Portão P8) permanece gated e **não** foi tocada.
- **Entrega (somente `docs/40-runtime-automatic-retry.md`):** título e
  parágrafo de abertura da §4.6 reescritos descrevendo o comando real
  (`--config`/`--profile`, confirmações manuais rejeitadas, supervisor
  delegando), com os limites honestos no mesmo parágrafo (P8 fora do arranjo
  provado `PENDENTE DE APROVAÇÃO HUMANA`, GUB-005 parcial); referências
  presentes no §4.3 (nome `automatic_retry` já fixado) e no §4.8 (trio de
  origem já implementado) e as menções "operação proposta" ajustadas. As
  seções históricas (Frentes 10/13 e 11/13, §§9/11/12) ficam intactas. Nenhum
  `src/` ou teste tocado; nenhuma alegação além do provado sobre o fake.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check`
  exit 0 na reexecução (2282 paralelos + 39 seriais, 1 skip honesto; a 1ª
  corrida falhou só no S12 de probe sob carga, verde isolado 14/14);
  `git diff --check` limpo.
  Rotação mínima verbatim da Frente 122-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só
  documentação de comportamento já existente e provado por suíte. Nenhum
  `claimed_path` da Trilha B tocado (`scripts/validate-blueprint.sh` apenas
  executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8
  fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do
  ADR-0048).
- **Próxima frente exata desta fila:** C7-23 — desenho (só documentação, ADR
  com status **Proposto**, implementação `PENDENTE DE APROVAÇÃO HUMANA`, zero
  código) da transação/consistência entre registros locais (`docs/20`
  ~linha 318: "ainda não existe transação ACID entre eles") (Bloco 7C).
## Frente 160-AUTO — C7-23: transação entre registros locais desenhada no ADR-0049 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/20` §Persistência, ~linha 318):** "cada escrita é atômica
  isoladamente, mas ainda não existe transação ACID entre eles" — o arquivo de plano e o Event
  Ledger são dois recursos locais sem coordenação. A ADR-0025 já registrou as saídas adiadas
  (outbox local / transação única) e mitiga a janela do par canônico por repetição idempotente
  do comando; nada reconcilia divergência na próxima escrita de outro caminho, e o diagnóstico
  de coerência expõe sem reparar.
- **Entrega (somente documentação):** ADR-0049 novo com status **Proposto** — journal de
  intenção write-ahead (`.gubern/transactions/<tx-id>.json`, esquema fechado metadata-only com
  `before_hash`/`after_hash`, `tx_id` determinístico sobre a idempotency key vigente),
  protocolo ordenado (validação pura → locks em ordem global fixa → intenção durável → plano →
  ledger → commit durável), tabela de recuperação determinística por janela de crash
  (abort/roll-forward/quarentena fail-closed, journal adulterado nunca avança), retenção do
  journal, limites honestos (não é ACID: estados intermediários visíveis fora do protocolo,
  vale só onde `fsync` é honrado) e rollout em fases (Fase 0 detecção somente leitura; Fase 1
  só transição de tarefa atrás de habilitação explícita; pares além desse sob evidência própria).
  Implementação `PENDENTE DE APROVAÇÃO HUMANA`; quatro questões abertas registradas no ADR
  (abort vs roll-forward no caso nada-aplicado, retenção, nome/esquema da habilitação, futuro
  comando de reparo de quarentena). Índice em `docs/adr/README.md`, ponteiro em `docs/20` §Persistência
  e entrada na lista do `validate-blueprint.sh` (ninguém reivindicava o script; claims idle
  conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde ("GUBERN documentation
  structure OK"); `npm run check` exit 0 na corrida única (typecheck + paralelos + seriais
  40/40); `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que preserva
  integralmente pares de transição, recusas puras e autorização onde estão — só ordenaria a
  persistência do que já foi decidido. Gates humanos preservados `PENDENTE DE APROVAÇÃO
  HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048 e ADR-0049).
- **Próxima frente exata desta fila:** C7-24 — rotação da chave mestra do cofre (ADR-0046):
  desenho somente documentação, ADR **Proposto**, gate GUB-012, zero código (Bloco 7C).
## Frente 161-AUTO — C7-24: rotação da chave mestra do cofre desenhada no ADR-0050 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/adr/ADR-0046-encrypted-file-vault.md`, Consequências):** "Rotação
  da chave mestra (recifrar tudo) fica para uma fatia futura." Hoje há uma única chave de 32
  bytes fora do projeto/estado (`GUBERN_VAULT_KEY_FILE`, `src/file-secret-vault.ts`), o arquivo
  é `{ version: 1, entries }` sem identificação de chave por entrada, e trocar a chave pelo
  arquivo do operador torna todas as entradas ilegíveis de uma vez — sem recifra nem transição.
- **Entrega (somente documentação):** ADR-0050 novo com status **Proposto** — arquivo
  `version: 2` com `keys` registradas e `key_id` público não-secreto por entrada (a decifragem
  escolhe a chave só pelo `key_id`; desconhecida/ausente = `vault_unavailable`, nunca tentativa
  cruzada), protocolo ordenado (pré-condições puras com as recusas integrais de ADR-0046 →
  lock exclusivo do cofre com indisponibilidade declarada → registrar a chave nova → recifrar
  entrada a entrada com escrita atômica por entrada → aposentar a antiga por último, sem o
  código apagar o arquivo de chave do operador), eventos `vault.key_rotation_started`/`rotated`
  só com metadados, tabela de recuperação por janela de crash (misto nomeado, reexecução
  idempotente, adulterado fail-closed) e migração v1→v2 só na primeira rotação, nunca na
  abertura. Limites honestos no ADR: não recupera chave perdida, não apaga cópias antigas do
  arquivo, não rotaciona outros estados, não endurece a taxonomia de erro do cofre (gate
  próprio). Rollout em fases (Fase 1 API sob aprovação; Fase 2 comando sob aprovação própria
  GUB-012) e quatro questões abertas registradas. Implementação `PENDENTE DE APROVAÇÃO HUMANA`;
  ponteiro em ADR-0046, índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh`
  (ninguém reivindicava o script; claims idle conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que preserva crifra,
  AAD, escopo e eventos de ADR-0046 — só ordenaria a troca da chave que cifra o já decidido.
  O cofre segue sob gate: nenhuma superfície nova é criada por este ADR. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012
  cofre/rotação/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação dos ADR-0048, ADR-0049 e ADR-0050).
- **Próxima frente exata desta fila:** C7-25 — índice incremental do `sync()` de grants
  (`docs/54` ~linha 98): desenho somente documentação, ADR **Proposto**, gate GUB-012, zero
  código (Bloco 7C).
## Frente 162-AUTO — C7-25: índice incremental do `sync()` de grants desenhado no ADR-0051 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/54-durable-grants-and-vault.md` §8 e ADR-0040, Consequências):**
  "`sync()` relê o ledger inteiro (limite de 16 MiB do ledger); índice incremental fica para
  quando o volume pedir" / "O custo do `sync()` cresce com o ledger até haver índice
  incremental." Hoje `syncOnce` (`src/durable-connector-grants.ts`) chama `readEventLedger`
  inteiro a cada decisão (parse + reverificação da cadeia de todos os registros), confere o
  prefixo já sincronizado por `#lastSequence`/`#headHash` e aplica só a cauda
  `records.slice(#lastSequence)` com verificação de assinatura Ed25519/`issuance_hash` por
  evento novo — o custo dominante é reler o histórico para descobrir que quase nada mudou.
- **Entrega (somente documentação):** ADR-0051 novo com status **Proposto** — Fase 1: leitura
  incremental em memória (cursor offset+sequência+`record_hash` no processo que já verificou o
  prefixo, conferência de identidade/tamanho por `stat`, verificação da cadeia a partir da
  âncora, divergência cai no erro fechado vigente; nenhum estado persistido novo). Fase 2
  (checkpoint persistido) registrada só como requisitos para decisão própria: cache descartável
  com âncora sequência+hash no ledger e hash canônico do estado derivado, divergência ⇒ descarte
  e replay completo, nunca confiança no derivado. Rollout condicionado à Fase 0 (medir o custo e
  confirmar que o volume pede); 4 questões abertas (handle mantido vs reaberto, sinal de "nada
  mudou", registro parcial na EOF a pinar por teste, reverificação periódica na Fase 2).
  Implementação `PENDENTE DE APROVAÇÃO HUMANA` (gate GUB-012); ponteiros em ADR-0040 e docs/54
  §8, índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh` (ninguém reivindicava
  o script; claims idle conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 123-AUTO ao archive
  (teto de 256 KiB; docs/34 volta a ~257 KB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que preserva
  integralmente a verificação de assinatura, as recusas do replay e a ordem total do ledger —
  só mudaria como o `sync()` encontra os eventos novos, e só sob aprovação. Nenhum
  `claimed_path` da Trilha B tocado (`scripts/validate-blueprint.sh` apenas editado nesta
  frente por estar livre, como nas C7-23/C7-24). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants/sync/taxonomia de
  erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048, ADR-0049, ADR-0050 e ADR-0051).
- **Próxima frente exata desta fila:** C7-26 — lock de processo do control plane (ADR-0042,
  "fica para a Fatia 3"): desenho somente documentação, ADR **Proposto**, gate GUB-016, zero
  código (Bloco 7C).

## Frente 163-AUTO — C7-26: lock de processo do control plane desenhado no ADR-0052 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/adr/ADR-0042`, Consequências; `docs/55` §13):** "O CP é o único
  escritor; a serialização é por processo. Dois processos de CP sobre o mesmo estado não são
  suportados (o lock de processo fica para a Fatia 3, junto com o servidor)" / "arquivo + processo
  único limita a um CP". Hoje nada impõe a premissa: dois processos divergem em silêncio (fence
  duplicado entre instâncias registrado na C6-22, journal intercalado, epochs concorrentes).
- **Entrega (somente documentação):** ADR-0052 novo com status **Proposto** — lock único por
  diretório de estado (`.gubern/control-plane/control-plane.lock`, `0600`), publicado completo via
  `link(tmp, lock)` com payload `{pid, token, acquired_at}` (nunca nasce vazio, padrão C7-17),
  adquirido antes de qualquer escrita na subida; contenção = recusa estável sem escrever; roubo de
  órfão só com `ESRCH` comprovado nas duas inspeções + reconferência dev/ino/conteúdo + `rename`
  verificado (régua das Frentes 98/C7-16/C7-17, sem mecanismo novo); PID vivo bloqueia sempre
  (PID reciclado custa disponibilidade, nunca corretude); liberação só com posse conferida
  (dev/ino + token); crash deixa resíduo nomeado resolvido determinísticamente na subida seguinte.
  Semântica de leases/journal/epoch/worker intocada (§5). Rollout em fases (aquisição/recusa →
  roubo → servidor da Fatia 3 sob gate) e 4 questões abertas (esperar vs recusar, `flock` do kernel
  vs arquivo com dono, CP travado sem roubo por relógio, escopo por diretório vs workspace).
  Implementação `PENDENTE DE APROVAÇÃO HUMANA` (gate GUB-016); ponteiros em ADR-0042 e docs/55 §13,
  índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh` (ninguém reivindicava o
  script; claims idle conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que só tornaria
  explícita a premissa de escritor único que leases/journal/relay já supõem — nenhuma superfície
  nova, nenhuma porta, nenhum worker afetado. Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas editado nesta frente por estar livre, como nas
  C7-23/C7-24/C7-25). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 grants/sync/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016 servidor/lock de processo, promoção do `v2`, implementação dos ADR-0048, ADR-0049,
  ADR-0050, ADR-0051 e ADR-0052).
- **Próxima frente exata desta fila:** C7-27 — identidade do produtor e correção de relógio no
  Context Bridge (ADR-0019): desenho somente documentação, ADR **Proposto**, zero código (Bloco 7C).

## Frente 164-AUTO — C7-27: identidade do produtor e correção de relógio desenhadas no ADR-0053 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (ADR-0019, Consequências; docs/31 §Limites; docs/32 §Limites):**
  "A classificação não é prova de saúde, autenticidade ou sincronização; depende da
  identidade/autorização do produtor e da correção do relógio, ainda não implementadas."
  Hoje `workspace_id`/`source_system` são autodeclarados por formato (regex de
  identificador) em `src/context-bridge.ts` e na proveniência `source_*` de
  `src/event-ledger.ts`; `published_at`/`source_observed_at` são relógios alheios aceitos
  como declarados, avaliados contra o relógio local sem tolerância nomeada na bridge.
- **Entrega (somente documentação):** ADR-0053 novo com status **Proposto** — três papéis
  nomeados (sujeito `workspace_id` ≠ autor `producer_id` ≠ fonte `source_system`),
  identidade verificável por assinatura sobre o pacote + registro de produtores como
  relação de grant (idioma de ADR-0040; chave válida sem registro vigente =
  `producer_unverified`, revogado lê `producer_revoked` sem reescrever artefato), e
  relógio por par de observações declarado × local com desvio em segundos sempre exibido,
  tolerância explícita do consumidor (sem SLA universal, régua de ADR-0019) e classes
  `clock_ok`/`future-dated`/`clock_unverified` exibidas juntas às `producer_*` — nenhuma
  célula autoriza acesso. Rollout em fases (0 observação; 1 `producer_id` declarado sem
  verificação; 2 assinatura+registro sob GUB-012/013; 3 consumo remoto fora deste ADR) e
  5 questões abertas. Implementação `PENDENTE DE APROVAÇÃO HUMANA`; ponteiros em ADR-0019,
  docs/31 e docs/32, índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh`
  (claims idle conferidos; script editado por estar livre, como nas C7-23..C7-26). Nenhum
  `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 124-AUTO ao archive
  (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que tornaria
  visíveis autoria e desvio de relógio sem conceder acesso — autorização continua no
  gateway/grants (GUB-012/GUB-013), a que este ADR não dá nenhuma via. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012
  grants/identidade/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação dos ADR-0048..ADR-0053).
- **Próxima frente exata desta fila:** C7-28 — caça a flakes: `npm run check` 5 vezes
  seguidas registrando tempos; cada falha intermitente vira correção determinística
  (Bloco 7D). CSV: 260578 bytes iniciais < 300 KB, rotação integral C6-25/C7-32 não dispara.

## Frente 165-AUTO — C7-28: caça a flakes (5× `npm run check`) — B11/ESRCH do probe corrigido deterministicamente (GUB-017, Camada 7 Bloco 7D) — 2026-12-17

- **Corridas (worktree da frente, `npm run check` = typecheck + suíte completa):**
  run1 exit 0 (93s) · **run2 exit 1 (104s)** · run3 exit 0 (105s) · run4 exit 0 (105s) ·
  run5 exit 0 (105s). Única falha: `B11 sandbox real` (test/runtime-real-bridge.test.ts)
  com `Error: ESRCH: no such process, read` cru em
  `getCurrentRealUidProcessCount → probeSandboxTools` — o flake de probe
  documentado (S12/E12/B11 sob carga), aqui reproduzido com stack completa.
- **Causa provada pelo stack:** `getCurrentRealUidProcessCount`
  (`src/sandbox-runner.ts`) varre `/proc/<pid>/status` de todos os processos;
  um processo do UID que morre entre o `readdir` e o `readFile` responde
  `ESRCH` (não `ENOENT`), e só `ENOENT` era tolerado — o erro cru vazava do
  probe em vez de virar skip honesto/run normal.
- **Correção mínima (fail-closed preservado):** `ESRCH` passa a `continue`
  como o `ENOENT` já fazia — processo sumido não consome mais
  `RLIMIT_NPROC`, então sair da baseline é correto no instante da aplicação;
  `EACCES` de processo do próprio UID continua lançando a recusa estável, e
  a guarda final `count >= 1` (processo corrente vivo) segue intacta.
- **Testes (+2 em `test/sandbox-runner.test.ts`):** fixture de processo
  sumido (status como symlink pendente → a entrada viva conta sozinha) e
  churn real intercalado (60× spawn `/bin/true` + contagem, nunca lança).
  Nota honesta: isolado, o churn pré-fix também passou — a janela da corrida
  depende da saturação da suíte completa; a prova do mecanismo é o stack da
  corrida 2 acima. Pós-fix o caminho tolerante está pinado deterministicamente.
- **Validações:** focados `nproc baseline` 5/5 e `B11` 1/1;
  `npm run check` final exit 0 (2284 paralelos + 40 seriais, 0 falhas, 105s);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; a baseline
  de `RLIMIT_NPROC` só deixa de contar um processo já morto, e nenhum caminho
  de autorização, probe skip ou execução muda para entradas vivas. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-29 — cobertura: rodar a suíte com
  `node --test --experimental-test-coverage` (sem dependência nova) e registrar
  no handoff os 15 arquivos de `src/` com menor cobertura de linhas (Bloco 7D).

## Frente 166-AUTO — C7-29: inventário de cobertura por arquivo de `src/` (Bloco 7D) — 2026-12-17

- **Método:** `npm run build` + `node --experimental-test-coverage --test`,
  replicando as duas fases de `scripts/run-tests.mjs` (140 arquivos em paralelo;
  os 3 de sandbox real em série com `--test-concurrency=1`), sem dependência
  nova. A rodada de cobertura executou a suíte completa verde (2284 + 40
  testes, 0 falhas). O relatório do Node mede o JS compilado em `dist/`; abaixo,
  cada percentual de linhas é o do `.js` homônimo em `dist/src/` apresentado
  pelo nome do `.ts` em `src/`. A combinação entre as fases é a união das
  linhas executadas (interseção dos conjuntos de linhas não cobertas reportados
  por fase; denominador estimado a partir da fase com mais linhas não cobertas —
  erro de ±1 linha por arredondamento do relatório). Nenhum arquivo de `src/`
  ficou ausente das duas fases; o agregado `all files` da fase 1 (só arquivos
  de `src/`), 94,56% de linhas.
- **15 arquivos de `src/` com menor cobertura de linhas (união das fases):**

  1. `src/worktree-manager.ts` — 87,75%
  2. `src/execution-report.ts` — 91,10%
  3. `src/runtime-session.ts` — 91,23%
  4. `src/cli.ts` — 91,39%
  5. `src/runtime-adapter.ts` — 92,81%
  6. `src/recovery-inspection.ts` — 92,83%
  7. `src/workspace-discovery.ts` — 93,16%
  8. `src/gate-registry.ts` — 93,29%
  9. `src/context-bridge-work-request.ts` — 93,55%
  10. `src/durable-connector-grants.ts` — 93,98%
  11. `src/sandbox-runner.ts` — 94,26%
  12. `src/event-ledger.ts` — 95,04%
  13. `src/route-budget-reservation.ts` — 95,06%
  14. `src/task-scheduler.ts` — 95,12%
  15. `src/skill-integrity.ts` — 95,49%

- **Leitura honesta:** não há arquivo de `src/` com cobertura baixa — o menor
  está em 87,75% e o agregado em 94,56% de linhas. Esta lista é evidência de
  ordenação para o inventário C7-INV (menores primeiro), não alegação de lacuna
  de comportamento em nenhum arquivo. Três dos 15 estão sob gate e qualquer
  cobertura adicional deles segue a régua própria (somente testes/desenho):
  `src/cli.ts`, `src/runtime-adapter.ts` (GUB-008) e
  `src/durable-connector-grants.ts` (GUB-012/GUB-013). Nenhum `src/` ou teste
  foi tocado nesta frente.
- **Validações:** rodada com cobertura verde (2284 + 40, 0 falhas);
  `npm run check` final exit 0 (2284 paralelos + 40 seriais, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  medição e registro. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013
  CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação
  dos ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-30 — conformidade de toda a
  documentação de comandos: cada comando citado em `README.md`,
  `CONTRIBUTING.md` e `docs/13-cli-bootstrap.md` existe no HELP e roda como
  descrito num projeto temporário (Bloco 7D).

## Frente 167-AUTO — C7-30: conformidade de toda a documentação de comandos (README/CONTRIBUTING/docs/13 ↔ HELP/CLI num projeto temporário) (GUB-017, Camada 7 Bloco 7D) — 2026-12-17

- **Cobertura prévia verificada (não refeita):** `contract-conformance`
  (vocabulário do README ⊆ HELP ou planejados `audit`/`run`/`wave status`,
  HELP top-level == despachados, exit codes, `--output json` selecionados),
  `help-exit-conformance` (Examples do HELP executados) e
  `help-governance-conformance` (governança no HELP/README). Lacunas provadas
  por sonda: (1) menções `gubern ...` de CONTRIBUTING\docs/13 nunca conferidas
  contra o HELP; (2) o bloco de vocabulário do README omitia 10 comandos
  implementados — `workspace inspect`, `workspace context`, `task cancel`,
  `integration evaluate`, `route consume`, `route refund`, `route budget`,
  `runtime auto-retry`, `runtime supervisor start/stop` (citei em prosa, mas
  fora do bloco); (3) claims de efeito do docs/13 nunca executados como fluxo;
  (4) bullets present-tense do docs/13 falsos hoje ("Não há shell runner,
  runtime adapter, Git write ou dispatch" e "ainda não lê arquivos internos
  do workspace").
- **Entrega (só texto de docs + suíte; nenhum `src/` tocado):** README ganha
  as 10 linhas no bloco de vocabulário (assinaturas do HELP); docs/13 ganha
  nota de escopo do slice inicial (GUB-001) na tabela e os dois bullets
  reescritos como limites daquele slice, com ponteiros para runner/runtime/
  worktree e `workspace inspect/context` entregues depois. Suíte nova
  `test/command-docs-conformance.test.ts` (5 testes, 3 vermelhos pré-fix):
  cada menção `gubern ...` dos três docs existe no HELP ou é planejado
  declarado; vocabulário do README == HELP implementado (bidirecional, sem
  omissão silenciosa); scripts `npm run` citados ∈ `package.json`, bin do
  `npm link`, `validate-blueprint.sh` existe e a fase serial do CONTRIBUTING
  == `run-tests.mjs` (3 nomes); docs/13 sem as negações present-tense falsas;
  fluxo do docs/13 executado num projeto temporário (`init` cria e não
  sobrescreve `gubern.yaml`, `doctor`/`workspace list`/`validate` exit 0,
  `plan --output json` == arquivo persistido draft, `plan show` == arquivo,
  `plan list` array, históricos `runtime list`/`runner runs`/`gate checks`/
  `review history`/`recovery plan` exit 0).
- **Validações:** focados+vizinhos 23/23 (nova suíte + contract/help-exit/
  help-governance); `npm run check` exit 0 (2289+40, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  texto de documentação e testes sobre CLI pública com fixture temporária.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-31 — conformidade de HELP de TODOS
  os comandos (C6-17 cobriu só os novos): exemplos executáveis, exit codes e
  `--output json` coerentes (Bloco 7D). CSV: docs/34 abaixo do teto de
  262144 bytes após esta frente; rotação integral C6-25/C7-32 não dispara
  (< 300 KB).

## Frente 168-AUTO — C7-31: conformidade de HELP de TODOS os comandos (exemplos executáveis, exit codes e --output json) (GUB-017, Camada 7 Bloco 7D) — 2026-12-17

- **Cobertura prévia verificada (não refeita):** `help-exit`
  (Examples existentes executados, `runtime retry|auto-retry` pulados
  nomeados, `runner doctor` tolerado pelo probe), `command-output`
  (readers com `--output json` + rejeitadas), `contract` (top-level do
  HELP == despachados, exit 1 selecionados), `help-governance`
  (governança + vault), `writer-option`/`writer-missing` (escritores) e
  `governance-cli` C6-17/C5-2.
- **Lacunas provadas por sonda de texto+execução:** (1) cinco opções
  aceitas pelo parser fora da seção de opções do HELP (`--directory`,
  `--report`, `--reviewer`, `--output`, `--amount`) e `--workspace`
  descrito só para `plan`, embora exigido por bridge, `memory write`,
  `ceo ask` e `vault generate`; (2) obrigatórios sem anotação na linha
  do comando nem em Example — `runner run`/`runtime run` (`--profile`),
  `review run` (`--reviewer`/`--report`), `route
  resolve|reserve|release|consume|refund|budget` (`--task`;
  consume/refund também `--amount`/`--currency`), `workspace context`
  (`--file`) e `routine create` (`--file`); (3) nenhum inventário
  fechado frase a frase (o contract só conferia o top-level) nem matriz
  de despacho/`--output yaml` para todas as frases; (4) leitores que
  aceitam `--output json` sem anunciá-lo (`bridge capabilities|metrics`,
  `memory show`, `ceo list`, `delegation list`).
- **Entrega (só texto do HELP em `src/cli.ts`; nenhum handler tocado):**
  cinco linhas de opção com escopo fiel ao handler, `--workspace` com
  escopo corrigido (plan: fallback de `default_workspace`; bridge/
  memory write/ceo ask/vault generate: required; filtro opcional onde a
  linha do comando diz), anotações de obrigatórios nas 11 frases acima,
  `[--output json]` anunciado nos 5 Examples (executados expandidos
  pelo `help-exit`) e nota **Exit codes** (0 sucesso; 1 recusa/falha com
  diagnóstico em stderr sem stdout — exceto comandos de execução que já
  imprimiram o resultado, como `runner run`/`gate check`/`review run`,
  e o `integration evaluate`, que imprime o veredito antes do exit 1).
  Suíte nova `test/help-all-commands-conformance.test.ts` (6 testes):
  inventário fechado de 106 frases == HELP e opções documentadas ==
  `ALLOWED_OPTIONS` (39); matriz de obrigatórios anotados;
  Example-ou-exceção nomeada (39 frases sem Example, cada uma com suíte
  existente que menciona seus tokens); publicidade de `[--output json]`
  == inventário de 54 frases e disjunta das 41 que rejeitam `--output`;
  matriz de despacho nas 105 frases despacháveis (opção estrangeira →
  exit 1, stdout vazio, diagnóstico da própria frase, nunca
  `Comando desconhecido`; exceção honesta `route validate`, cujo
  handler responde com o uso combinado do `route` — o ramo próprio é
  provado pela matriz `--output`, específica); matriz `--output yaml`
  nas 105 (nenhum handler aceita `yaml` silenciosamente — sonda pré-fix
  idêntica à suíte). `vault list` à parte, com chave temporária fora do
  projeto: `yaml` recusa `--output aceita somente json.` e `json`
  projeta `{entries, read_only}` (só CLI pública; nenhum `src/` do
  cofre tocado).
- **Validações:** focada 6/6 (3 vermelhos pré-fix: opções, anotações,
  publicidade); vizinhos 37/37 + 33/33;
  `npm run check` exit 0; `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum;
  somente texto de HELP e testes sobre a CLI pública com fixture
  temporária. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro,
  GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do
  `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-32 — rotação integral só se
  `docs/34` passar de 300 KB ao abrir a frente (hoje ~256 KB, não
  dispara; conferir o tamanho e declarar verificado); não disparando,
  **C7-INV** — inventário em `.Codex/coord/fila-auto.md` de até 10 itens
  novos com evidência (menores coberturas da C7-29, flakes novos,
  resíduos honestos, promessas não-gated), seguido dos itens AUTO um
  por iteração (Bloco 7E).

## Frente 169-AUTO — C7-INV: inventário AUTO com evidência (4 itens) e C7-32 verificado sem rotação integral (GUB-017, Camada 7 Blocos 7D/7E) — 2026-12-17

- **C7-32 verificado:** `docs/34-agent-handoff.md` abriu esta frente com
  260.714 bytes (< 300 KB) — a rotação integral NÃO dispara. Rotação mínima
  verbatim da Frente 127-AUTO para `docs/34-agent-handoff-archive.md` pelo
  teto de 256 KiB do teste de rotação (handoff em 256.870 bytes antes do
  registro desta frente).
- **Inventário C7-INV** (`.Codex/coord/fila-auto.md`, 4 itens com evidência
  direta, nenhum sob gate além da régua própria): AUTO-01 — janela
  `wx`→`writeFile` do lock do Event Ledger (`src/event-ledger.ts:506-512`,
  `:632-656`; lock vazio após SIGKILL nunca roubável, resíduo da Frente
  154-AUTO) espelhando a publicação via `link` da C7-17; AUTO-02 —
  `saveNewTaskPlan` cross-process (`src/task-scheduler.ts:638-649` +
  `rename` na `:358`; resíduo da Frente 146-AUTO/C7-09); AUTO-03 —
  `readdir(procRoot)` cru da sonda do sandbox
  (`src/sandbox-runner.ts:328` vs `:347-359` da C7-28); AUTO-04 — ramos não
  cobertos de `src/worktree-manager.ts` (87,75%, menor da C7-29). Promessas
  de docs sob gate já desenhadas (ADR-0049..0053) ficaram fora pela régua;
  nenhum `src/` ou teste tocado nesta frente.
- **Validações:** `npm run check` exit 0; `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  inventário, registro e rotação mínima verbatim do handoff. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** AUTO-01 — `src/event-ledger.ts`:
  fechar a janela `wx`→`writeFile` do lock do ledger (publicar o dono via
  `link(tmp,payload)`; roubar lock vazio estável após grace com
  reconferência; suíte direta nova provando lock vazio órfão recuperado e
  lock vivo/instável fail-closed), marcando `- [x]` com o PR.

## Frente 170-AUTO — AUTO-01: lock vazio do Event Ledger recuperado deterministicamente (publicação via link, roubo estável após grace) (GUB-017, Camada 7 Bloco 7E) — 2026-12-17

- **Entrega (`src/event-ledger.ts`):** o detentor do lock do ledger agora
  publica o payload completo `{pid, token, acquired_at}` gravando um
  temporário `<lock>.tmp.<uuid>` (mode 0600) e o linkando atomicamente para
  `ledger.ndjson.lock` — nunca nasce vazio — e confere o handle aberto por
  dev/ino (mesma régua da C7-17 na fila de tarefas). O lock vazio legado
  (SIGKILL entre o `wx` e a gravação do dono, antes incapaz de ser roubado e
  bloqueando todo append para sempre) tem a identidade estável conferida por
  toda a grace de 250 ms e numa reconferência de 30 ms e é removido por
  rename verificado, com restauração best-effort via `link` se a corrida
  mover um lock novo. Vazio instável, com permissões amplas, symlink e
  malformado não-vazio seguem fail-closed sem mutação; dono morto (ESRCH)
  e escritor vivo seguem a régua da Frente 98. Suíte nova
  `test/event-ledger-empty-lock.test.ts` (6 testes, 2 vermelhos pré-fix:
  recuperação do vazio estável e disputa de dois contendentes com exatamente
  um append); o pin antigo "lock vazio fail-closed" de
  `test/event-ledger.test.ts` passou a cobrir só corruptos não-vazios, e os
  helpers R3 de `runtime-recovery`, `runtime-effect-identity` e
  `runtime-real-bridge` (que simulavam escritor ativo com lock vazio)
  passaram a usar dono vivo canônico `{pid: process.pid, ...}`.
- **Validações:** focados ledger 89/89 (nova suíte 6/6) + vizinhos
  runtime-recovery/effect-identity/real-bridge/restart 52/52 + locks de
  recuperação 154/154; `npm run check` completo e
  `bash ./scripts/validate-blueprint.sh` no fechamento (ver registro de CI).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; o conteúdo
  do lock segue dica volátil de contenção, nunca confiança para dados do
  ledger. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora
  do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048..0053).
- **Próxima frente exata desta fila:** AUTO-02 — `src/task-scheduler.ts`:
  `saveNewTaskPlan` atômico entre processos via `link` (EEXIST atômico) em
  vez de `lstat`+`rename`, marcando `- [x]` em `.Codex/coord/fila-auto.md`.
