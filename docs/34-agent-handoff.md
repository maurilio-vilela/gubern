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


## Frente 183-AUTO — C8-31..C8-37: GUB-023 recorte local somente leitura — briefing executivo com fonte e timestamp em cada número (GUB-017, Camada 8 Bloco 8G) — 2026-12-18

- **Entrega (`src/executive-briefing.ts` novo; `src/cli.ts` comando `briefing`; ADR-0055 Aceita só neste recorte; `docs/59`; ponteiros em `docs/03`, `docs/11` (linha GUB-023), `docs/25`, `docs/adr/README.md`, `README.md`; suítes novas `test/executive-briefing.test.ts` (5) e `test/executive-briefing-chaos.test.ts` (3); inventários de HELP/comandos atualizados em `test/help-all-commands-conformance.test.ts` (107 frases) e `test/command-output-conformance.test.ts`):** projeção pura `buildExecutiveBriefing` sobre ledger verificado + planos persistidos + alertas operacionais já compostos — KPIs de tarefas por status/workspace, resumo do ledger e frescor de fontes (par declarado × local do ADR-0053), cada seção com `source` e `as_of` e âncora `provenance.ledger_head_hash` determinística (maior `sequence`, desempate pelo hash). Alertas executivos são **derivados** da lista projetada por allowlist (contadores do relatório de entrada ignorados e pinados como forjáveis sem efeito) e validados contra o conjunto fechado de códigos na superfície direta. Filtros fail-closed: workspace por formato + registry, período `[since, until)` sobre `recorded_at`/`created_at` (`since == until` = janela vazia honesta, `since > until` recusa), `--stale-after` obrigatório 1..31536000 e tolerância de relógio só a explícita do avaliador. Vazio projeta `sem_observacoes` (observação mede as fontes de KPI; alertas são estado corrente e não são reescritos pelo período); fonte futura nomeia `future-dated` + desvio em segundos inteiros; payload/objetivo nunca projetam. O comando usa a assertiva somente leitura, não cria estado nem anexa evento; ledger corrompido falha fechado sem stdout e sem escrever (árvore byte-idêntica pinada). HELP ganha a frase `briefing`, Example executável e `--since`/`--until` documentados (documentadas == `ALLOWED_OPTIONS`). Metas/previsões/fontes externas/briefing agendado ficam fora do recorte, `PENDENTE DE APROVAÇÃO HUMANA`.
- **Validações:** suítes novas 8/8; vizinhas help-all (107 frases) + help-exit (Example executado) + contract + command-docs 25/25; command-output 8/8; `npm run check`: paralelos 2429/2429 verdes nas duas corridas, seriais 39/40 com a única falha no flake de probe B11 (`runtime-real-bridge`, sandbox sob carga) — verde isolado 11/11 nas duas verificações, padrão já documentado das Frentes 118/133; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 134-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhuma autorização muda — o briefing é diagnóstico somente leitura sobre registros locais já verificados do próprio projeto; filtro de workspace é leitura, nunca permissão de consumo entre workspaces, e `producer_*` segue classificação diagnóstica do ADR-0053. Sem rede, credencial, efeito externo, servidor ou escrita nova. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 na sessão supervisionada e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-38 — GUB-020 recorte local somente leitura: desenho curto (doc + ADR **Aceito** neste recorte) de projeção organizacional do ledger/frescor + relatório HTML estático local, SEM servidor e SEM porta.

## Frente 184-AUTO — C8-38..C8-43: GUB-020 recorte local somente leitura — Organization View com HTML estático sem servidor/porta (GUB-017, Camada 8 Bloco 8H) — 2026-12-18

- **Entrega (`src/organization-view.ts` novo; `src/cli.ts` comando `org-view`; ADR-0056 Aceita só neste recorte; `docs/60`; ponteiros em `docs/03` §4, `docs/11` (linha GUB-020), `docs/25`, `docs/adr/README.md`, `README.md`; suítes novas `test/organization-view.test.ts` (6) e `test/organization-view-chaos.test.ts` (3); inventários de HELP/comandos atualizados em `test/help-all-commands-conformance.test.ts` (108 frases), `test/command-output-conformance.test.ts` e `test/help-exit-conformance.test.ts` via Example executável):** projeção pura `buildOrganizationView` sobre registry ∪ observados → projeto local invocado (`local-invoked`, fonte `invoked-project`) → tarefas/agentes → frescor do ADR-0053, cada nó com `source`/`as_of` e âncora `provenance.ledger_head_hash`; workspace só observado é nomeado (`origin: observed`, `enabled: null`), fontes sem workspace ficam em `unscoped_freshness`; vazio projeta `sem_observacoes` com nós do registry zerados, futuro nomeia o desvio em segundos inteiros, e objetivo/persona/payload nunca são projetados. O renderer `renderOrganizationViewHtml` gera HTML estático autocontido (nenhum `<script>`, URL externa ou recurso referenciado; todo texto escapado) com drill-down por âncoras (índice → workspace → projeto → tarefas/agentes/frescor, volta ao topo/workspace). `gubern org-view --stale-after <s> [--workspace <id>] [--clock-tolerance-seconds <n>] [--output json]` é somente leitura sem criar estado; `--output html` exige `--output-file <path>` dentro da raiz real do projeto (pai existente, destino ausente ou arquivo regular não-symlink — fora/traversal/symlink recusam fechado antes da projeção, sem escrever nada). Ledger corrompido falha fechado sem stdout e sem gravar o HTML (árvore byte-idêntica pinada). HELP ganha a frase `org-view` (108), Example executável e `--output-file` documentado (documentadas == `ALLOWED_OPTIONS`). UI servida, tempo real por rede e drill-down multi-projeto/remoto ficam fora do recorte, `PENDENTE DE APROVAÇÃO HUMANA`.
- **Validações:** suítes novas 9/9; conformidades help-all (108 frases) + help-exit (Example executado) + command-output + command-docs + contract + briefing 46/46 com as novas; `npm run check` completo exit 0 (paralelos + seriais 40/40, sem falhas); `bash ./scripts/validate-blueprint.sh` verde (`GUBERN documentation structure OK`); `git diff --check` limpo. Rotação mínima verbatim da Frente 135-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhuma autorização muda — a projeção é diagnóstico somente leitura sobre registros locais já verificados do próprio projeto; filtro de workspace é leitura, nunca permissão de consumo entre workspaces, e `producer_*` segue classificação diagnóstica do ADR-0053. Sem rede, credencial, efeito externo ou servidor/porta; a única escrita é o arquivo HTML explicitamente pedido dentro do projeto. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 na sessão supervisionada e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-44 — `docs/25` e `docs/11`: status real de GUB-005/012/016/019/020/023 após a Camada 8; em seguida C8-45 (rotação do handoff se > 300 KB — hoje não dispara) e C8-INV (inventários AUTO nº 2, 3 e 4 em `.Codex/coord/fila-auto.md`).

## Frente 185-AUTO — C8-44/C8-45: status real de GUB-005/012/016/019/020/023 em `docs/25` e `docs/11` após a Camada 8 (só documentação, GUB-017, Camada 8 Bloco 8I) — 2026-12-18

- **Verificação primeiro:** as linhas de GUB-012 (rotação ADR-0050 + ADR-0051/0054), GUB-016 (lock ADR-0052, Frentes 175) e GUB-019 (auto-dispatch ADR-0048, Frente 179) em `docs/25` e `docs/11` já estavam sincronizadas pela Frente 180/PR #250; GUB-020/GUB-023 já estavam corretos nas linhas de `docs/11` e nos bullets de `docs/25` pelas Frentes 183–184 (PRs `#253`/`#254`); as linhas de GUB-005 já diziam parcial local com distribuído/reconnect/`v2` pendentes, sem alegação desatualizada. Nada disso foi refeito.
- **Entrega (somente `docs/25-project-management.md` e `docs/11-initial-backlog.md`):** (1) a nota da Fase 2 do ADR-0053 estava desatualizada nos dois docs ("bloqueada por pré-requisito aguardando `C8-25..C8-30` na `main`") — corrigida: pré-requisito satisfeito com PRs `#251`/`#252`; a implementação segue `PENDENTE DE APROVAÇÃO HUMANA` sob `GUB-012`/`GUB-013` e a Fase 3 permanece bloqueada por `GUB-013`; (2) a intro da Camada 8 em `docs/25` foi posta no passado, registrando a integração do ADR-0049 (C8-01 a C8-06) e dos recortes `GUB-023`/`GUB-020` com seus PRs; (3) linhas de tabela para `GUB-020` e `GUB-023` acrescentadas em `docs/25` (antes só bullets narrativos), espelhando o estado e a evidência de `docs/11`. Nenhum `src/`/`test/` tocado.
- **C8-45 verificado:** `docs/34` estava em 258.009 bytes antes desta entrada (< 300 KB e abaixo do teto de rotação de 262.144 bytes) — a rotação integral não dispara; nenhuma rotação nesta frente além da conferência de tamanho após o registro.
- **Validações:** `npm run check` completo verde (exit 0; 2438 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — sincronização somente documental de status; nenhum comportamento, autorização ou contrato muda. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 e das Fases 2–3 fora desta sprint).
- **Próxima frente exata desta fila:** C8-INV nº 2 — inventário AUTO em `.Codex/coord/fila-auto.md` (fontes: menor cobertura de `src/` incluindo os módulos novos da Camada 8, flakes, resíduos honestos novos e promessas não gated; um item por iteração; inventário com menos de 3 itens com evidência encerra a reposição).

## Frente 186-AUTO — C8-INV nº 2: inventário AUTO com evidência, 9 itens novos (AUTO-05..AUTO-13); cobertura de `src/` re-medida incluindo os módulos da Camada 8 (GUB-017, Camada 8 Bloco 8I) — 2026-12-18

- **Verificação primeiro:** Camadas 3–8 integradas na `main` até `fd70013` (#255, C8-44/C8-45); `fila-auto.md` tinha AUTO-01..AUTO-04 marcados `[x]` com PRs #234–#237 e nenhuma frente da fila C8 pendente além do C8-INV. Nenhum item abaixo toca módulo sob gate fora da régua somente-testes/desenho.
- **Método/evidência:** rodada completa com `node --experimental-test-coverage --test` nas duas fases de `scripts/run-tests.mjs` (161 arquivos em paralelo + 3 seriais; exit 0 nas duas; método e ressalvas de denominador idênticos aos da Frente 166-AUTO/C7-29; agregado paralelo 94,05% de linhas). Menores uniões: `control-plane-lock.ts` 79,77% (125/~618 não-cobertas), `delegation-auto-dispatch.ts` 86,80% (96/~727), `execution-report.ts` 91,10% (46/~517), `workspace-discovery.ts` 91,27% (37/~424), `local-record-transaction.ts` 92,46% (54/~716), `task-transition-transaction.ts` 93,20% (35/~515); módulos novos `producer-clock.ts` 100% e `executive-briefing.ts` 99,63% não geram item. Resíduos: locks `wx`→`writeFile` em `worktree-manager.ts:486`, `runtime-backoff-supervisor.ts:624`, `sandbox-runner.ts:868` (Frente 154-AUTO) e branch órfã no rollback do worktree-manager (Frente 173-AUTO, `docs/34:2352`). Flakes: R5/R3 no Node 26 do run 50228547746 (#255) e B11 na Frente 183-AUTO, ambos verdes isolados/rerun.
- **Entrega:** inventário nº 2 em `.Codex/coord/fila-auto.md` (arquivo local ignorado pelo git, como no inventário nº 1) com 9 itens no formato da fila — AUTO-05 locks `wx` dos três escritores restantes; AUTO-06 branch órfã no rollback; AUTO-07 caça aos flakes R5/R3+B11 sob carga sem afrouxar; AUTO-08 `control-plane-lock.ts` somente testes; AUTO-09 `delegation-auto-dispatch.ts` somente testes; AUTO-10 `local-record-transaction.ts`; AUTO-11 `task-transition-transaction.ts`; AUTO-12 `execution-report.ts` verificação-primeiro; AUTO-13 `workspace-discovery.ts` verificação-primeiro. Um item por iteração, marcado `[x]` com a PR; inventário com menos de 3 itens com evidência encerraria a reposição — este tem 9. Nenhum `src/`/`test/` tocado.
- **Validações:** rodada de cobertura verde (exit 0 nas duas fases); `npm run check` completo, `bash ./scripts/validate-blueprint.sh` e `git diff --check` na árvore desta frente. Rotação mínima verbatim da Frente 136-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente medição, inventário e registro; nenhum comportamento, autorização ou contrato muda. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-05 — fechar a janela `wx`→`writeFile` nos locks de `src/worktree-manager.ts`, `src/runtime-backoff-supervisor.ts` e `src/sandbox-runner.ts` (publicar via `link(tmp,payload)`; roubar vazio estável após grace com reconferência, espelhando AUTO-01), com suíte direta nova provando crash-na-janela nas três escritoras.

## Frente 187-AUTO — AUTO-05: janela `wx`→`writeFile` fechada nos três locks restantes (worktree-manager, supervisor, runner) via publicação por `link` + roubo de vazio estável (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** os três alvos seguiam `open(lockPath,'wx')` vazio + `writeFile({pid,...})` depois (`acquireWorktreeRemovalLock`, `acquireSupervisorLifeLock`, `acquireRunnerLock`), e o padrão AUTO-01/C7-17 já estava íntegro em `src/event-ledger.ts`/`src/task-scheduler.ts`. Claims idle relidos antes de editar/push/merge; nenhum `claimed_path` da Trilha B tocado.
- **Entrega (`src/sandbox-runner.ts`, `src/runtime-backoff-supervisor.ts`, `src/worktree-manager.ts`; suíte nova `test/lock-wx-window.test.ts` com 11 testes; pin migrado em `test/runtime-recovery.test.ts`):** mesmo protocolo do AUTO-01 nos três módulos — o payload completo é gravado num temporário `<lock>.tmp.<uuid>` (0600, com o `sync` de antes) e publicado via `link` (atômico, `EEXIST` se já existe), de modo que o lock nunca nasce vazio; em contenção, um lock vazio com identidade estável (dev:ino:size:mtimeMs; arquivo regular, não-symlink, nlink 1, sem bits de grupo/outros) é roubado após grace de 250 ms + reconferência de 30 ms por rename verificado e a aquisição retenta (teto de 4 tentativas nos locks single-shot; o supervisor mantém o teto existente de 3 e a classificação dono vivo/morto comprovado via ESRCH). Seguem fail-closed sem mutação e com as mensagens estáveis atuais: lock não-vazio (vivo ou malformado), vazio instável/permissivo/symlink e qualquer erro não-`EEXIST` mapeado como antes. A liberação dos locks de runner/worktree passou a conferir dev/ino antes de remover (nunca apaga lock substituído); a do supervisor mantém a releitura com pid conferido. Payloads byte-idênticos aos anteriores; nenhum byte muda no caminho feliz além da publicação atômica. A suíte nova prova a recuperação do vazio estável, a corrida entre dois contendentes com exatamente um vencedor e os pins fail-closed nos três módulos, incluindo a remoção real de worktree gerenciado com lock vazio residual.
- **Migração de pin honesta:** o teste N8(a) de `test/runtime-recovery.test.ts` semeava um lock de runner vazio esperando bloqueio eterno do retry — exatamente o defeito que o AUTO-05 fecha; migrado para o payload fiel do escritor `acquireRunnerLock` (mesma migração feita no AUTO-01 em `makeStartingV2`), preservando o contrato ainda válido de que um lock residual de escritor vivo bloqueia o retry sem remoção nem escrita.
- **Validações:** suíte nova 11/11 (caminhos de recuperação vermelhos pré-fix); vizinhos dos três módulos 344/344; `npm run check` — 1ª corrida 2448/2449 com a única falha no pin N8 migrado acima, reexecução final exit 0 (2449 paralelos + 40 seriais, 0 falhas, 0 skips); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 137-AUTO ao archive (teto de 256 KiB; total dos dois arquivos inalterado).
- **Impacto de segurança/autorização e multi-workspace:** nenhuma autorização muda — os três locks seguem fail-closed e a única mudança é deixar de prender para sempre um resíduo comprovadamente estável de escritor morto, sem jamais roubar lock ocupado, instável, permissivo ou symlink e sem efeito entre workspaces (cada lock é sempre o do próprio estado/tarefa). Sem rede, credencial real, provider ou efeito externo. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 e das Fases 2–3 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-06 — `src/worktree-manager.ts`: no rollback por falha ao registrar metadados, apagar também a branch `gubern/...` criada pelo `git worktree add -b` desta chamada (evidência/id na fila `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 188-AUTO — AUTO-06: rollback da criação de worktree apaga também a branch criada nesta chamada (GUB-017, C8-INV nº 2) — 2026-12-18

- **Entrega (`src/worktree-manager.ts`; teste novo em `test/worktree-manager-chaos.test.ts`):** resíduo honesto da Frente 173-AUTO/AUTO-04 fechado. Nos dois rollbacks de `createManagedWorktree` (worktree resolveu para fora do estado; falha ao registrar metadados), o helper local `rollbackCreatedWorktree` agora remove o worktree **e apaga a branch `gubern/<workspace>/<task>` criada pelo `git worktree add -b` desta chamada** — mas somente quando `refs/heads/<branch>` ainda aponta exatamente para o `baseCommit` desta chamada (o pré-check provou que a branch não existia antes). Branch divergente ou ilegível é **retida** com nota honesta acrescentada à mensagem de erro estável vigente ("A branch gerenciada foi retida porque não aponta mais para o commit base."), sem apagar trabalho alheio e sem mudar o prefixo das mensagens atuais. Resultado: o retry após falha de metadados converge em vez de recusar para sempre pela branch pré-existente órfã. A remoção normal (`removeManagedWorktree`) segue inalterada — ela não apaga branch, que é o comportamento esperado para trabalho já registrado.
- **Validações:** teste novo vermelho pré-fix (branch sobrevivia ao rollback) e verde pós-fix, incluindo retry convergindo após liberar o tmp bloqueado; suíte do módulo 21/21; vizinhos (worktree-manager, metadata-chaos, lock-wx-window) 75/75; `npm run check` completo verde; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de autorização muda; a branch apagada é exclusivamente a criada e ainda não divergida por esta chamada (conferência por ponteiro exato antes do `branch -D`, tolerante a falha do Git como os demais rollbacks), sem rede, credencial real, provider ou efeito externo além do repositório local do próprio workspace. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 e das Fases 2–3 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-07 — caçar os flakes sob carga R5/R3 (`test/runtime-restart.test.ts`) + B11 (`test/runtime-real-bridge.test.ts`) sem afrouxar asserção nem timeout (evidência/id na fila `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 189-AUTO — AUTO-07: flakes R5/R3 e B11 sob carga eliminados na causa, sem afrouxar asserção nem timeout (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** o R5/R3 histórico (lock vazio do ledger) já estava fechado duas vezes (Frente 98/C3-1 e AUTO-01); restava a janela do próprio teste em `test/runtime-restart.test.ts`: entre a sessão aparecer e o SIGKILL do grupo, o controlador podia avançar até o spawn, e o worker fake nasce `detached` — sobrevivia ao kill do grupo e escrevia `host-started`/`effects.ndjson` depois da morte do controlador, furando as asserções "sem efeito" e "`starting`" sob carga. No B11, `probeSandboxTools` lia a contagem de baseline do `/proc` fora do `try`: qualquer falha nessa leitura escapava como erro em vez de `available:false`, e a segunda sondagem do adapter no `start()` derrubava o teste que a primeira sondagem tinha liberado (o título do B11 contrata "skip honesto do probe").
- **Entrega (`test/fixtures/runtime-cli-process.ts`; `test/runtime-restart.test.ts`; `src/sandbox-runner.ts`; `test/runtime-real-bridge.test.ts`):** gate opt-in no host fake (`GUBERN_RUNTIME_RESTART_SPAWN_GATE=1` bloqueia `execute()` antes do spawn até existir `<worktree>/spawn-gate` ou o sinal abortar; sem a variável, nenhum byte muda nos demais testes do fixture) e o R5/R3 passa a segurá-lo com uma janela de observação de 1,2 s assertindo que nenhum efeito aparece antes do kill — "após a sessão, antes do efeito" vira garantia do harness, não corrida de relógio; todas as asserções originais intactas. No probe, a contagem de baseline agora é envolvida: falhou, o probe relata indisponibilidade honesta (fail-closed como antes em todos os chamadores); `getCurrentRealUidProcessCount` direto mantém o erro estável PT pinado. No B11, o adapter recebe probe injetado que embrulha a sondagem real e converte a recusa da segunda sondagem no skip honesto contratado; host, limites e asserções de sucesso inalterados.
- **Validações:** R5/R3 vermelho pré-fix de forma determinística (efeito apareceu na janela do gate com o fixture antigo) e verde pós-fix; arquivo `runtime-restart` 5/5; `runtime-real-bridge` 11/11 em repetição (uma corrida intermediária registrou o skip honesto em uma das sondagens, verde nas isoladas seguintes 3/3); sob carga (8 hogs de CPU + 4 cópias paralelas do restart e 2 do bridge) tudo verde; vizinhos `sandbox-runner`+`runtime-adapter` 31/31; `npm run check` completo verde (2450 paralelos + 40 seriais, 0 falhas, 0 skips); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de autorização muda — o probe segue fail-closed (indisponível recusa em todo chamador, nunca executa), o gate existe só no fixture de teste local e nenhum limite de produção (`--nproc`, timeouts, margens) foi alterado. Sem rede, credencial real, provider ou efeito externo. Resíduo honesto: S12/E12 repetem o padrão de sonda dupla (suas falhas de segunda sondagem seguem teste vermelho, não skip) — fora do escopo nomeado do AUTO-07, para inventário futuro. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-08 — `src/control-plane-lock.ts` somente testes (79,77% na medição da Frente 186-AUTO; módulo sob gate GUB-016, régua verificação-primeiro).

## Frente 190-AUTO — AUTO-08: ramos não cobertos de `control-plane-lock.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 5 suítes do módulo (`control-plane-lock/-chaos/-leases/-events/-frames`, 49 testes verdes): `src/control-plane-lock.ts` em 81,07% de linhas no JS compilado (faixa da Frente 186-AUTO: 79,77% na união da suíte completa). Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; módulo sob gate GUB-016/ADR-0052 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/control-plane-lock-cov.test.ts`, 19 testes):** diretório de estado inexistente/arquivo/tipo inválido/vazio (três mensagens estáveis de `invalid_state_directory`); opções temporais inválidas do construtor recusadas antes de qualquer efeito; getters `null` em instância não adquirida e `lock_not_held` de `assertHeld`/`assertHeldFor` (instância fresca, diretório irresolúvel, posse removida externamente, disco ilegível 000 no diretório e no arquivo); `cpDir` somente leitura recusando a preparação do temporário e a criação do diretório (`lock_io_error` estável, sem resíduo); lock vazio removido durante a graça e durante a reconferência devolvendo `lock_held` sem publicar nada; lock vazio alterado na reconferência falhando `lock_tampered` sem mutação; órfão substituído na reconferência e dono que "ressuscita" na reconferência (probe injetado) nunca roubados; guarda de roubo com PID morto limpa e permite o roubo, com PID vivo ou ilegível (diretório no lugar) recusa sem mutação; `release()` sob `cpDir` somente leitura resolvendo em silêncio sem apagar posse alheia; `openControlPlaneCore` liberando o lock quando a abertura seguinte (leases) falha. Cobertura do módulo nas 6 suítes: 81,07% → 88,51% de linhas.
- **Resíduo honesto (não pinado de propósito):** restam faixas que só executam com injeção de falha entre duas operações do sistema de arquivos e não têm gancho determinístico — `lstat` pós-`realpath` (97-98), `lstat` do `cpDir` pós-`mkdir` (121-122), estatísticas divergentes na inspeção (158-159/167-168), confirmação de publicação (346-350/362-368/371-380), erro não-`EEXIST` no `link` de publicação (390-391), lock que some entre o `link` e a inspeção (423-433) e o miolo do rename verificado sob corrida (535-580). Piná-las por loop de relógio seria flake (lição do AUTO-07); ficam para uma frente com gancho de falha injetável, se um dia ela existir.
- **Validações:** suíte nova 19/19 (repetições sob carga de CPU verdes após alargar as margens dos pins temporais — um flake em corrida inicial foi corrigido por margem maior, nunca por afrouxar asserção); vizinhas `control-plane-lock`+`-chaos` verdes; `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 139-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o módulo do lock; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (sem roubo de PID vivo, sem publicação parcial, sem apagar posse alheia). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-09 — `src/delegation-auto-dispatch.ts` somente testes (86,80% na medição da Frente 186-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 191-AUTO — AUTO-09: ramos não cobertos de `delegation-auto-dispatch.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição com as suítes existentes do módulo (`delegation-auto-dispatch` + `help-all-commands-conformance`, 11 testes verdes) confirmou os 86,80% de linhas da Frente 186-AUTO, com as 31 faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo sob gate ADR-0048/GUB-012-013 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/delegation-auto-dispatch-cov.test.ts`, 12 testes):** política pura (kill switch por config e por ambiente vence workspace habilitado; `invalid_policy` para limites 0/11/1.5/NaN nos dois tetos; defaults 2/2); guardas do operador (dono inválido — vazio/caixa/espaço/65 chars/não-string — com erro estável PT antes de qualquer efeito, `task_not_found` com e sem filtro de workspace, `not_delegated_child` por `requested_by` adulterado, `status_not_queued` com evento de recusa auditável, `workspace_mismatch` pelo workspace do plano); tetos rechecados no despacho (`ceiling_risk_exceeded` L2×destinatário L1 e pela mãe rebaixada para L1 após delegação L2 legítima, `ceiling_currency_mismatch`, `ceiling_cost_exceeded`, `ceiling_runtime_exceeded`); `authority_domain_mismatch` por destinatário registrado legitimamente com outro patrocinador; replay anti-forja do livro (`batch_index` 0 e `currency` ausente → `malformed`, proposta de outra filha → `proposal_not_applied`, despacho válido achado por `getByDispatchId` com stage/ator/lote conferidos); filha criada direto pelo `DelegationBook` sem proposta → `proposal_not_applied` sem nomear proposta; proposta forjada com `digest` vazio → `proposal_not_applied` nomeando a proposta; integridade estrutural do texto (arquivo 0644, ausente, diretório no lugar e oversized → `proposal_text_tampered` nas quatro filhas); sessão prévia `succeeded` sem reivindicação → replay sem executar; reivindicação já presente com mesmo conteúdo (`duplicate:true`, ator forjado rejeitado no replay) e com conteúdo divergente (erro de idempotência) → replay sem executar nos dois casos; falha não-idempotente no append da reivindicação (diretório de eventos somente leitura via gancho determinístico do quota gate) sobe como erro sem executar nem reivindicar; ledger truncado na cauda → `sync()` do livro diverge com erro estável. Cobertura do módulo nas 3 suítes: 86,80% → 98,62% de linhas.
- **Resíduo honesto (não pinado de propósito):** restam 5 faixas sem caminho determinístico lícito — divergência `lstat`→`stat` na inspeção do texto (296-297, corrida entre duas leituras sem gancho), `delegator_not_found` (648-649; o livro só aceita delegação cujo delegante está ativo no mesmo replay do ledger, logo a entrada sempre existe para o dispatcher), `ceiling_risk_invalid` (664-665; o parser do plano e `validateAgentProfile` já recusam risco fora de L0–L4 a montante das duas entradas do `try`), `ceiling_fanout_exceeded` (678-679; o livro capa filhas em 10 e a guarda é `> 10`) e `ceiling_parent_budget_exceeded` (682-683; a aceitação no livro garante soma das filhas ≤ `parent_max_cost` registrado). Piná-las exigiria afrouxar invariante de outro módulo ou loop de corrida — flake (lição do AUTO-07); ficam registradas como defesas em profundidade já cobertas pelas invariantes a montante.
- **Validações:** suíte nova 12/12 (com repetição verde); cobertura re-medida 98,62% (23 testes nas 3 suítes, 0 falhas); vizinhas `delegation-auto-dispatch` + `delegation-assignment-chaos` + `agent-delegation` 17/17; `npm run check` completo verde (2481 paralelos + 40 seriais, exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 140-AUTO e 141-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o módulo de despacho; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (forjas rejeitadas no replay com razões estáveis, tetos e autoridade rechecados no instante do despacho, idempotência sem reexecução). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-10 — `src/local-record-transaction.ts` (92,46% na medição da Frente 186-AUTO; núcleo do ADR-0049, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 192-AUTO — AUTO-10: ramos não cobertos de `local-record-transaction.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 6 suítes do módulo (`local-record-transaction`, `transaction-chaos`, `transaction-journal-quarantine`, `transaction-retention`, `task-transition-transaction`, `task-transition-recovery`; 65 testes verdes) confirmou os 92,46% de linhas da Frente 186-AUTO, com as 20 faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; o módulo é o núcleo do ADR-0049 (Aceito e implementado nas Frentes 176–180-AUTO, sem gate) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/local-record-transaction-cov.test.ts`, 13 testes):** `hashTaskPlanContent` recusa protótipo não-plano (Date, instância de classe, `Object.create({...})`), chave simbólica própria (no topo e aninhada) e `toJSON` não-enumerável que lança — todos com o erro estável PT sem vazar a mensagem do getter — e aceita objeto de protótipo nulo com o mesmo hash do plano equivalente; acima do teto de 1 MiB recusa com a mensagem própria de limite. `listTaskTransitionIntents` devolve as válidas em ordem de nome ignorando resíduo `.tmp` e arquivo já quarentenado; erros do SO da listagem (`lstat` EACCES com o estado 000; `readdir` EACCES com o diretório 000) viram o embrulho estável sem caminho nem código. `quarantineCorruptTaskTransitionIntent` recusa nome hostil/impossível (vazio, `.`/`..`, traversal, separadores, sem extensão, NUL, >128, não-string) com `campo arquivo` antes de tocar o disco; nome já quarentenado mas ausente devolve ENOENT estável sem criar o diretório; fonte ausente com alvo presente devolve o alvo com bytes intactos e sem alvo é não-encontrada; EACCES ao verificar a quarentena e ao ler a fonte, e o `link` sob diretório 0500, viram os embrulhos estáveis próprios com a fonte preservada. `rewriteIntentState` recusa intenção não preparada por verbo (confirmação/aborto/quarentena) preservando os bytes, e falha de IO ao reescrever sob diretório 0500 embrulha com a mensagem do verbo sem deixar `.tmp` nem mudar o journal. `removeTaskTransitionIntentIfUnchanged` de journal ausente devolve `true` sem criar estado e o `rm` sob diretório 0500 falha embrulhado preservando o arquivo. Cobertura do módulo nas 7 suítes: 92,46% → 99,16% de linhas.
- **Resíduo honesto (não pinado de propósito):** restam somente as três guardas de corrida da leitura estrita em `readIntentFile` — divergência do `stat` pós-`open` (JS 306-307), `bytesRead` acima do teto (311-312) e divergência do `stat` pós-leitura (316-317). Todas exigem mutação do arquivo entre duas operações sem gancho determinístico de injeção; piná-las por loop de escrita concorrente seria flake (lição do AUTO-07). São defesas em profundidade sobre leituras já validadas por `lstat` (modo/nlink/tamanho) antes da abertura.
- **Validações:** suíte nova 13/13 (três repetições verdes); vizinhas 78/78 nas 7 suítes do módulo; `npm run check` completo verde na reexecução (2494 paralelos + 40 seriais, exit 0; a 1ª corrida teve 39/40 seriais só no S12 de `runtime-backoff-supervisor` — flake de probe sob carga já documentado no AUTO-07, módulo intocado pelo diff, verde isolado 14/14); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 142-AUTO ao archive (teto de 256 KiB; docs/34 em 260588 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o journal de transações; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho/código do SO, quarentena sem sobrescrita, remoção só do esperado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-11 — `src/task-transition-transaction.ts` (93,20% na medição da Frente 186-AUTO; núcleo do ADR-0049, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 193-AUTO — AUTO-11: ramos não cobertos de `task-transition-transaction.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 7 suítes do módulo (`task-transition-transaction`, `task-transition-recovery`, `transaction-chaos`, `transaction-journal-quarantine`, `transaction-retention`, `local-record-transaction` + `-cov`; 78 testes verdes) confirmou os 93,20% de linhas da Frente 186-AUTO, com as 11 faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; o módulo é o par plano+ledger do ADR-0049 (Aceito e implementado nas Frentes 176–180-AUTO, sem gate) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/task-transition-transaction-cov.test.ts`, 11 testes):** re-derivação impossível (`queued→ready` fora das transições permitidas do envelope) quarenta mesmo com plano==before e evento coerente; plano ausente na reconciliação quarenta sem inventar efeito; plano gigante em JSON compacto (cabe no teto de leitura de 1 MiB, estoura o teto da serialização canônica do hash) quarenta na reconciliação e retém na poda como `resources_do_not_match`, bytes intactos nos dois casos; plano==`after_hash` com metadado divergente da intenção (`updated_at` ≠ `at`) quarenta sem commitar. As janelas "sob os locks" foram pinadas com sincronia real, sem loop de corrida: o teste detém o lock da tarefa, dispara a escritora e espera a contenção observável (atime do lock e/ou `<lock>.tmp.<uuid>` de cada retry da sonda) antes de mutar o estado e só então solta o lock — corrompido surgido sob os locks é quarentenado com bytes preservados antes da recusa, plano intacto; pendência `prepared` surgida sob os locks reconcilia por roll-forward e a transição pedida vira replay idempotente sem journal novo; pendência que quarentena sob os locks recusa a transição com o erro estável de quarentena, sem sobrepor intenção nem tocar o terceiro estado do plano. Na poda, ledger ilegível retém como `resources_do_not_match` com journal e plano byte-idênticos; journal que volta a `prepared` entre a inspeção e a poda sob o lock é retido como `not_completed` e o que diverge do snapshot (`committed→aborted`) como `resources_do_not_match`, sem auditoria inventada. Cobertura do módulo nas 8 suítes: 93,20% → 99,61% de linhas.
- **Resíduo honesto (não pinado de propósito):** resta somente o JS 330-331 — após o efeito 1, o plano relido diverge do `after_hash` registrado. Entre `saveExistingTaskPlan` e o `getTaskPlan` de conferência não há ponto de sincronia (microsegundos sob os dois locks, sem gancho de injeção); mutar o plano nessa janela exigiria loop de escrita concorrente — flake (lição do AUTO-07). É defesa em profundidade sobre uma escrita que acabou de acontecer com o conteúdo conferido contra o hash da intenção.
- **Validações:** suíte nova 11/11 em sete execuções (incluindo quatro cópias paralelas sob carga, todas verdes); vizinhas 89/89 nas 8 suítes do módulo; cobertura re-medida 99,61% (89 testes); `npm run check` completo verde (exit 0; serial 40/40 na cauda); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 143-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o protocolo transacional; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (quarentena sem aplicar nem desfazer, reconciliação só com hashes conferidos, poda só com os dois recursos conferindo). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-12 — `src/execution-report.ts` (91,10% na medição da Frente 186-AUTO; re-sonda dos ramos não cobertos após o hardening da C7-05, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 194-AUTO — AUTO-12: ramos não cobertos de `execution-report.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 8 suítes exercitantes do módulo (`execution-report-chaos`, `execution-report-direct-chaos`, `gate-review-chaos`, `integration-evaluation`, `review-integration-chaos`, `cli`, `command-output-conformance`, `cli-raw-error-sweep`; 242 testes verdes) mediu `src/execution-report.ts` em 90,72% de linhas no JS compilado (faixa 91,10% da união da suíte completa na Frente 186-AUTO), com 23 faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; módulo local sem gate (relatórios de worktree) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente, com uma exceção honesta de desenho registrada abaixo: dois ramos provaram-se inalcançáveis pela superfície pública).
- **Entrega (suíte nova `test/execution-report-cov.test.ts`, 12 testes):** `collectExecutionReport` direto sobre repositório git local real em diretório temporário — arquivo rastreado apagado do worktree inventariado como `deleted` com hash nulo; arquivo esparso acima de 64 MiB recusado pelo limite de tamanho antes de ser lido; arquivo alterado modo 000 recusado com erro estável PT de leitura sem vazar caminho; `worktree_path` como arquivo, symlink para o repo e caminho atrás de pai symlink recusados como "diretório real" exigido. `saveExecutionReport`: diretório `reports` permissivo (0755), symlink e arquivo comum recusados fechados sem escrever nada; diretório sem escrita (0500) falha com a mensagem estável própria e não deixa `.tmp` nem alvo. `readExecutionReport`: diretório `reports` permissivo ou symlink recusado antes de tocar o relatório; arquivo afrouxado para 0644 recusado como inválido por permissões amplas com bytes intactos; arquivo modo 000 que passa pela guarda de modo e falha estável no `open`; caminho através de subdiretório 000 falha estável no `lstat` sem vazar caminho; conteúdo renomeado para o nome de outro `report_id` recusado pela vinculação id×arquivo (e o caminho original segue ENOENT, sem mutação dos bytes renomeados).
- **Sonda honesta que mudou o desenho (não pinada como sucesso):** os ramos de caminho inválido em `parsePorcelain` (JS 84-85) e `parseDiffNames` (JS 99-100) provaram-se **inalcançáveis** através de `collectExecutionReport`: os dois gatilhos (caminho > 4096 bytes e nome com U+FFFD pós-decodificação) são pré-emptados por `assertRunnerWorkspaceSafe`, que roda antes de qualquer chamada git — para nomes inválidos, o `lstat` do nome decodificado falha; para árvores profundas, a varredura por caminhos absolutos morre em `ENAMETOOLONG` (PATH_MAX) antes do git. O pin correspondente registra o comportamento real da superfície (recusa estável na inspeção de segurança, antes do git, com nome de byte 0xFF criado/removido por subprocesso com caminhos Buffer). Os parsers seguem como defesa em profundidade.
- **Resíduo honesto (não pinado de propósito):** além dos JS 84-85/99-100 acima, restam o guarda lexical de saída do worktree em `describePath` (189-190, inalcançável após `validateRelativePath` + raiz realpath), os dois guardas de "arquivo mudou durante a leitura" de `describePath` (215-216, 223-224, corrida sem gancho), o `catch` do `realpath(gitRoot)` (284-285) e o regex de `HEAD` inválido (290-291) — ambos exigiriam um `git` falso, impossível sem escrever em `/usr/bin` porque `safeGitEnvironment` fixa o PATH; o `catch` do `realpath(path)` no leitor (413-414, corrida entre `lstat` e `realpath`); o "relatório mudou durante a leitura" (430-431, corrida); e o `catch` pós-`open` do leitor (435-436, sem injeção de falha). Cobertura do módulo nas suítes exercitantes: 90,72% → 96,13% de linhas (254 testes, 0 falhas).
- **Validações:** suíte nova 12/12 em quatro execuções (incluindo três repetições); vizinhas do módulo 140/140; `npm run check` completo verde (2517 paralelos + 39/40 seriais, 1 skip honesto de probe, exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 144-AUTO e 145-AUTO ao archive (teto de 256 KiB; docs/34 em 258830 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o relatório de execução; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (recusas estáveis PT sem caminho/código do SO, nenhuma escrita parcial, remoção só do esperado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-13 — `src/workspace-discovery.ts` (91,27% na medição da Frente 186-AUTO; re-sonda após C7-02/C7-18, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 195-AUTO — AUTO-13: ramos não cobertos de `workspace-discovery.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 5 suítes exercitantes do módulo (`workspace-discovery-chaos`, `plan-decompose-workspace-chaos`, `worktree-manager-chaos`, `cli`, `command-output-conformance`; 163 testes verdes) mediu `src/workspace-discovery.ts` em 91,98% de linhas no JS compilado (faixa 91,27% da união da suíte completa na Frente 186-AUTO), com 11 faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo local sem gate (descoberta de workspace) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/workspace-discovery-cov.test.ts`, 4 testes):** categoria `reference` (ramo final de `categoryFor`) para `notes.txt` e `guides/deep/page.md` casados por padrões exato e `guides/**`; raiz com modo 000 — o `readdir` da raiz falha com `A raiz configurada do workspace não pôde ser lida.` estável PT, sem caminho nem código do SO (permissão restaurada no `finally`); diretório pai `inner/` com modo 0400 (legível, sem execução) — o `lstat` do filho no recheck do `walk` falha fechado, `truncated=true`, `AGENTS.md` inventariado e `inner/deep/note.md` ausente sem lançar exceção (permissão restaurada); teto `MAX_CONTEXT_FILES` — 405 arquivos sob `docs/**` viram exatamente 400 inventariados (`f000`–`f399`), `candidate_files` 401, `truncated=true`, `directories_scanned` 2. Cobertura do módulo nas suítes exercitantes: 91,98% → 93,40% de linhas (167 testes, 0 falhas).
- **Resíduo honesto (não pinado de propósito):** restam somente guardas de corrida entre enumeração e recheck, sem gancho de sincronia observável — diretório trocado por symlink/não-diretório ou para fora da raiz entre a enumeração e o `lstat`/`realpath` do `walk` (JS 230-232, 235-237), arquivo trocado por symlink/não-arquivo/fora da raiz entre a enumeração e o `lstat`/`realpath` (300-302, 304-307, 310-312), drift de caminho entre os dois `realpath` (323-326), encolhimento entre o `stat` e a leitura (335-338, oscilou entre as duas medições conforme a corrida do teste concorrente já existente), e divergência da releitura reconferida (363-366). Piná-las exigiria loop de mutação concorrente sem ponto de sincronia — flake (lição do AUTO-07); são defesas em profundidade sobre leituras já vinculadas por dev/ino/nlink/tamanho e dupla leitura reconferida (C7-18).
- **Validações:** suíte nova 4/4 em três execuções; vizinhas 37/37 (`workspace-discovery-chaos` + `plan-decompose-workspace-chaos`); `npm run check` completo verde (2521 paralelos + 39/40 seriais, 1 skip honesto de probe, exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 146-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre a descoberta de workspace; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erro estável PT sem caminho/código do SO, truncamento honesto em vez de exceção crua, tetos nomeados). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-INV nº 3 — inventário AUTO nº 3 com evidência em `.Codex/coord/fila-auto.md` (fontes: menor cobertura de `src/` pós-AUTO-05..13, flakes, resíduos honestos, promessas não gated); inventário com menos de 3 itens com evidência encerra a reposição.

## Frente 196-AUTO — C8-INV nº 3: inventário AUTO nº 3 com evidência — 2026-12-18

- **Verificação primeiro:** `fila-auto.md` tinha AUTO-01..13 todos marcados `[x]` (inventários nº 1 e nº 2 esgotados); claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; `docs/34` em 259094 bytes (< 262144; rotação integral da C8-45 segue sem disparar). Medição de cobertura refeita do zero nesta frente (duas fases com `--experimental-test-coverage`, método das Frentes 166/186-AUTO): fase paralela 2520/2521 testes, 94,77% de linhas; a única falha foi o flake conhecido do `control-plane-lock` ("roubo determinístico após SIGKILL", 640 ms), módulo intocado pelo diff — verde no `npm run check` completo desta frente (2521 paralelos + 39/40 seriais, 1 skip honesto de probe, exit 0).
- **Entrega (inventário nº 3 em `.Codex/coord/fila-auto.md`, local; nenhum `src/`/`test/` tocado):** 10 itens com evidência, AUTO-14..23 — menores coberturas pós-AUTO-05..13 (`durable-connector-grants` 90,02% SOMENTE TESTES/gate GUB-012; `runtime-session` 91,42%; `runtime-adapter` 93,00% SOMENTE TESTES/gate GUB-008; `context-bridge-work-request` 93,55%; `file-secret-vault` 93,69% SOMENTE TESTES/gate GUB-012; `recovery-inspection` 92,83% + `gate-registry` 93,29%; `organization-view` 95,34% faixas 108-117/477-489; `cli.ts` 91,48% por invocação direta), o flake recorrente do `control-plane-lock` Fase 2 (falhou nesta medição e nos reruns dos PRs #261/#263/#264, sempre verde na reexecução) e o resíduo S12/E12 do AUTO-07 (sonda dupla → skip honesto como o B11). O menor percentual bruto, `control-plane-lock` 88,51%, coincide faixa a faixa com o resíduo honesto já registrado na Frente 190-AUTO (guardas de corrida sem gancho de injeção) — não vira item novo de pinagem; seu flake vira o AUTO-16.
- **Validações:** `npm run check` completo verde (exit 0; serial com 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — inventário local com evidência; módulos sob gate nomeados com régua somente testes/desenho nos próprios itens. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-14 — `src/durable-connector-grants.ts` somente testes (90,02% na medição desta frente; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 197-AUTO — AUTO-14: ramos não cobertos de `durable-connector-grants.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 3 suítes exercitantes do módulo (`durable-connector-grants`, `connector-grant-chaos`, `durable-grants-incremental-sync`; 29 testes verdes) reproduziu exatamente os 90,02% de linhas da Frente 196-AUTO, com as faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo sob gate GUB-012 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/durable-connector-grants-cov.test.ts`, 9 testes):** cauda incremental com forma/proveniência inválida (event_id fora do formato, `producer_id` inválido espelhando ADR-0053, proveniência parcial e cada campo do grupo de fonte inválido, linha não-JSON, linha JSON não-canônica, sequência divergente, chave de topo inesperada e `previous_hash` divergente — todos com erro estável PT nomeado e cursor sem avançar; controle positivo com grupo completo + `producer_id` válido sincroniza); fallback incremental (ledger 0644/ausente/acima de 16 MiB, âncora sem `\n` final, âncora substituída por registro válido de mesmo tamanho com hash interno coerente e divergente do cursor, diretório `events` trocado por arquivo — replay completo denuncia, sem caminho absoluto); `persistence_failed` em issue/revoke com ledger 0400 e conflito de idempotência determinístico (evento forjado rejeitado no replay ocupando a chave -> `grant_conflict` no issue); `applyIssued` malformed por campo ausente (`text()` lança) e por domínio inválido ao hashear a emissão; checkpoint estruturalmente adulterado descartado em favor do replay (chave de topo/âncora inesperada, sequência zero da âncora, domínio inválido que faz `grantIssuanceHash` lançar na re-verificação, `recorded_at` anterior à aprovação com assinatura íntegra), checkpoint sem âncora verificável (ledger ausente/truncado -> descarte sem inventar grant), varreduras de caminho (diretório 0755, arquivo ausente sem descarte, diretório 0000 com EACCES no lstat, arquivo 0000 com falha no open) e restauração de grant revogado do checkpoint na abertura fria; persistência de checkpoint best-effort (diretório 0500 e caminho `grants` como arquivo regular nunca derrubam o sync já aplicado). Cobertura do módulo nas suítes exercitantes: 90,02% -> 97,70% de linhas (38 testes, 0 falhas).
- **Achado [ABERTA] para decisão humana (gate GUB-012 proíbe corrigir `src/` nesta frente):** no conflito de idempotência do `revoke` (chave ocupada por revogação forjada rejeitada no replay), o ramo devolve `already_revoked` com `ok=true` mesmo com o grant ainda ativo — pinado como comportamento atual no quarto subcaso de `persistence_failed e conflito de idempotência` da suíte nova.
- **Resíduo honesto (não pinado de propósito):** restam somente guardas de corrida entre `lstat`/`open`/`stat` sem gancho de sincronia observável (JS 479-480, 482-483, 485-486, 512-513, 515-516 na sync incremental; 606-608, 610-612, 620-622 em `refreshCursorFromRecords` — sondados: ledger 0644 e linha em branco extra são recusados antes pelo `readEventLedger`, logo inalcançáveis por essa via; 682-684 na abertura do checkpoint; 876-877 no `verifyLedgerAnchor`) e o descarte por capacidade no restore do checkpoint (727-729, exigiria checkpoint válido com 4097 grants assinados). Piná-las exigiria loop de mutação concorrente sem ponto de sincronia — flake (lição do AUTO-07); são defesas em profundidade com fallback para caminhos já pinados (replay completo/checkpoint descartado).
- **Validações:** suíte nova 9/9 em três execuções; vizinhas do módulo 47/47; `npm run check` completo verde (exit 0; seriais 39/40, 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 147-AUTO e 148-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre os grants duráveis; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho, cursor/telemetria nomeados, checkpoint adulterado descartado com replay completo, nenhuma escrita parcial). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-15 — `src/runtime-session.ts` somente testes/ramo (91,42% na medição da Frente 196-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 198-AUTO — AUTO-15: ramos não cobertos de `runtime-session.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 2 suítes diretas do módulo (`runtime-session-chaos`, `runtime-session-direct-chaos`; verdes) mediu `src/runtime-session.ts` em 73,40% de linhas no JS compilado, com as faixas da união da Frente 196-AUTO (58, 83, 254-255, 289-290, 339-356, 388-441, 578-589) mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo local sem gate (sessões de runtime) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/runtime-session-cov.test.ts`, 7 testes):** retorno direto de `isRuntimeSessionV4` (v2 falso, v4 verdadeiro) e `hasAttemptLineage` com throw estável PT para não-registros; fingerprinter canônico recusando valor não serializável (função na tarefa), valor indefinido e número não finito com erros estáveis nomeados (controle positivo determinístico); guardas de `sessionRecordFromUnknown` exercitadas via `saveRuntimeSessionRecord` (valida antes de qualquer efeito) — campos de protocolo v2 do v4 inválidos (`protocol_version`, `effect_scope`, `effect_attestation` forjado), `finished_at` inválido, sessão não-final com campos terminais, sessão terminal conhecida incompleta (sem `runner_status`), atestado `contract worker` inválido em sessão starting e resumo de reconciliação presente em sessão não-final, com controles positivos salvando e relendo; ramos de erro de `readRuntimeSessionRecord` — diretório 0755, arquivo 0644 e arquivo >64 KiB recusados com mensagens estáveis, arquivo 0000 (open falha) embrulhado sem código/caminho do SO, conteúdo não-JSON nomeado sem vazar `SyntaxError`; ramos de `saveRuntimeSessionRecord` — `runtime-sessions` como arquivo regular (mkdir embrulhado) e diretório pré-criado 0755 recusado sem escrita. Cobertura do módulo nas 3 suítes diretas: 73,40% -> 81,12% de linhas (58 testes, 0 falhas).
- **Resíduo honesto (não pinado de propósito):** restam somente guardas de corrida entre `lstat`/`realpath`/`open`/`stat` sem gancho de sincronia observável — falha do `realpath` do diretório (JS 395-396), arquivo que muda durante a leitura (425-426), falha do `readFile` do handle aberto (430-431), falha do `lstat` do diretório no save (585-586) e falha do `realpath` do diretório no save (595-596). Piná-las exigiria loop de mutação concorrente sem ponto de sincronia — flake (lição do AUTO-07); são defesas em profundidade com fallback para os caminhos já pinados.
- **Validações:** suíte nova 7/7 em três execuções; vizinhas diretas 58/58 e `runtime-recovery`+`runtime-restart` 26/26; `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 149-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre as sessões de runtime; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho absoluto nem código do SO, validações antes de qualquer escrita, nenhuma escrita parcial). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-16 — `test/control-plane-lock.test.ts` (Fase 2, "roubo determinístico após SIGKILL"): eliminar o flake de timing sob carga sem afrouxar asserção nem timeout, SOMENTE TESTES (módulo GUB-016/ADR-0052 sob gate; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 199-AUTO — AUTO-16: flake da Fase 2 do `control-plane-lock` eliminado por sincronia observável, somente testes (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** evidência do item AUTO-16 em `.Codex/coord/fila-auto.md` (inventário nº 3) e reprodução sob carga antes de escrever: 6 cópias paralelas ×6 da Fase 2 falharam 2/36 no `readdir` final (`control-plane.lock` sobrando), e uma sonda instrumentada da corrida (marcadores síncronos no filho) provou dois mecanismos distintos — (A) o vencedor morria pelo SIGTERM padrão antes de registrar o handler (sinal SIGTERM no `close`, marcador pós-`WON` ausente, lock órfão restante) e (B) um perdedor legítimo recebia `lock_tampered` durante a publicação do vencedor (janela `link(tmp,lock)`→`rm(tmp)` ou inspeção cruzando o `rename` do roubo) e saía com exit 2 sem WON/HELD. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo sob gate GUB-016/ADR-0052 — régua somente testes, **nenhum `src/` tocado**, nenhuma asserção afrouxada.
- **Entrega (só `test/control-plane-lock.test.ts`):** o helper `runSynchronizedRace` (usado pela corrida de 6 da Fase 1 e pela de 4 da Fase 2) passa a registrar o handler de SIGTERM **antes** de anunciar `WON` — o pai só mata o vencedor depois de ver `WON`, então o handler já está armado e o `release()` roda sempre; perdedor que recebe `lock_tampered` só retenta a aquisição depois de **observar em disco** o lock estável do vencedor (arquivo regular 0600, `nlink=1`, dono parseável com PID vivo distinto do próprio) — condição observável relida até estabilizar, sem margem de tempo nova; sem essa observação o erro segue fatal com stack e exit 2, então adulteração persistente continua falhando alto e nunca vira HELD. A pré-condição do roubo na Fase 2 passa a ser asserida por observação (ESRCH no PID do órfão após o SIGKILL), não presumida do evento `close`.
- **Resíduo honesto:** o módulo pode classificar um perdedor legítimo como `lock_tampered` espúrio (fail-closed — nunca dupla posse, nunca roubo de PID vivo) durante as janelas de publicação acima; o helper de teste reclassifica somente após observar o dono vivo estável em disco. Corrigir essa classificação dentro do módulo é matéria do ADR-0052/GUB-016 sob gate e fica registrado aqui para decisão humana futura, fora desta frente somente-testes.
- **Validações:** arquivo focado 10/10; Fase 2 sob o mesmo regime que reproduziu o flake (6 cópias paralelas ×8) 48/48 e arquivo inteiro em 4 cópias ×3 12/12; vizinhas 51/51 (`control-plane-lock` + `-cov` + `-chaos` + leases/events/frames); `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 150-AUTO ao archive (teto de 256 KiB; docs/34 em 255772 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o lock do control plane; nenhum comportamento, autorização ou contrato muda. Os pins mantidos provam que o roubo continua exigindo ESRCH nas duas inspeções e que adulteração persistente segue exit 2 alto no filho. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-17 — `test/runtime-backoff-supervisor.test.ts` (S12) + `test/runtime-effect-identity.test.ts` (E12): converter a falha da segunda sondagem do probe em skip honesto espelhando o B11 do AUTO-07, sem afrouxar asserção de sucesso (evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 200-AUTO — AUTO-17: falha da segunda sondagem do probe em S12/E12 vira skip honesto (espelha B11/AUTO-07), somente testes (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** evidência do item AUTO-17 em `.Codex/coord/fila-auto.md` (inventário nº 3) e leitura dos três pontos de sondagem dupla — B11 (`test/runtime-real-bridge.test.ts`, já com o padrão do AUTO-07: probe injetado embrulhando a sondagem real e sentinela no `start()`), S12 (`test/runtime-backoff-supervisor.test.ts:1150`, sondagem real no `autoRetry` dentro do delegate do supervisor) e E12 (`test/runtime-effect-identity.test.ts:609`, novo `start()`). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhuma asserção de sucesso afrouxada.
- **Mecanismo provado:** em E12 a segunda sondagem falha dentro de `adapter.start()` (host real) e estourava como falha vermelha; em S12 o erro da segunda sondagem é capturado pelo supervisor como desfecho `failed-closed` no delegate, por isso o flag da segunda sondagem viaja por canal lateral (`secondProbeDetail`): presente, o teste assera o desfecho `failed-closed` honesto (sem sessão nova) e termina em `t.skip` ao final — depois da decomposição honesta com probe indisponível fake, que segue sempre executada e asserida. Ausente o flag, todas as asserções do caminho feliz (`created`, sessão `succeeded` v4, atestado, efeito único, journal) permanecem intactas.
- **Prova determinística da segunda sondagem:** sonda temporária com a segunda sondagem forçada a indisponível (sem tocar os arquivos finais): S12 e E12 reportaram `skipped 2, pass 0, fail 0` com a mensagem honesta, e a decomposição do S12 com probe fake indisponível seguiu verde antes do skip. Restaurado o wrapper real, S12/E12 voltaram a passar no caminho feliz (2/2).
- **Validações:** focados S12+E12 2/2 e arquivos vizinhos completos 29/29 (`runtime-effect-identity` + `runtime-backoff-supervisor`, incluindo B11 na fase serial); `npm run check` completo verde (exit 0; 2537 paralelos + 40 seriais, 0 falhas, 0 skips nesta corrida); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Somente testes (`test/runtime-backoff-supervisor.test.ts`, `test/runtime-effect-identity.test.ts`); docs/34 abaixo do teto de 262144 (sem rotação nesta frente).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; o probe segue fail-closed em produção e nenhum comportamento, autorização ou contrato muda. Os pins mantidos provam que a recusa da segunda sondagem nunca cria sessão nem efeito e que o caminho feliz com bwrap/prlimit reais continua integralmente asserido. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-18 — `src/runtime-adapter.ts` somente testes com fakes locais (93,00% na medição da Frente 196-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 201-AUTO — AUTO-18: ramos não cobertos de `runtime-adapter.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-18 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição completa antes de escrever: `node --experimental-test-coverage --test dist/test/*.test.js` sobre a árvore limpa — 2577 testes, 0 falhas, `runtime-adapter.js` em **92,63%** de linhas (faixas residuais do item + 247-252/568-569/596-597/772-776/789/801-802/807-811/822-823/994-995/1057-1058/1073). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo GUB-008 sob gate — régua somente testes, **nenhum `src/` tocado**.
- **Entrega:** suíte nova `test/runtime-adapter-cov.test.ts` (26 testes) — `parseEffectKeys` v2 (ausente/não-lista/membro malformado/>1024/duplicada → protocol_error sem result); catch de `automaticRetryPoliciesMatch` (política com campo desconhecido); getter de política que lança exatamente na leitura do `createRetryAttempt` (2 leituras anteriores sondadas: match + identidade) embrulhado em erro estável PT; `mapRunnerStatus` default via runner `failed`; host padrão do adapter com ferramentas inutilizáveis (`/usr/bin/true` como bwrap/prlimit) → `spawn_error` terminal; worktree symlink/arquivo e sem metadados recusados antes de sessão; envelope >256 KiB → `protocol_error` persistido + rejeição estável; stream/status/cancel/getSession com handle adulterado ou de outra instância (inclui replay não-terminal exigindo recuperação explícita e stream de replay vazio); janelas sob o lock com **sincronia observável** — lock vazio do runner pré-criado + `fs.watch` na primeira publicação do tmp (início da grace de roubo de 250 ms+30 ms) para mutar o registro antes da releitura: dispatch concorrente no `start` (replay sem executar), fingerprint divergente só na releitura, tentativa manual inserida bloqueando o automático na ponta, `recovered_at` futuro → `not-due` na releitura; `finish` com terminal persistido vencendo o resultado tardio do host, identidade divergente bloqueando a finalização (aviso de fence, nenhum terminal presumido), ledger corrompido no append → aviso de auditoria pendente com terminal preservado, e lock de mutação adulterado durante a espera do lock do ledger (dono vivo) → aviso de lock não removido, lock alheio nunca removido.
- **Resíduos honestos (documentados no cabeçalho da suíte, com prova):** JS 491-492 (outcome manual ≠ 'attempt' é guarda defensiva; o caminho manual só retorna 'attempt' ou lança); 519-520 (filename≠session_id é rejeitado na leitura antes da resolução da cadeia — pinado); 568-569 (`recovered_at` ausente/inválido é rejeitado pelo parser de `runtime-session.ts` antes do retry — pinado); 618-625 (exhausted sob o lock: a contagem só cresce com descendentes, mas a checagem de concorrência precede e devolve replay; sem concorrente a contagem é a da checagem pré-lock já coberta em A2/A3); 1073 (catch do release do runner lock no `finally` do finish: o release do AUTO-05 nunca lança — close com catch e remoção com catch interno).
- **Validações:** nova 26/26 ×3 (janelas de grace estáveis); focados 104/104 (adapter+chaos+cov+automatic-retry+effect-identity); `npm run check` exit 0 (2563 paralelos + seriais 39/40, 1 skip honesto de probe); blueprint verde; `git diff --check` limpo. Cobertura do módulo **92,63% → 98,62%** de linhas na união completa pós-suíte (2603 testes na medição; única falha da rodada foi o flake conhecido AUTO-08 do `control-plane-lock-cov`, módulo intocado, verde isolado 19/19) — restam só as 5 faixas residuais acima (491-492, 519-520, 568-569, 618-625, 1073).
- **Próxima frente exata desta fila:** AUTO-19 — `src/context-bridge-work-request.ts` (93,55% na medição da Frente 196-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).
- **Gates humanos preservados:** PENDENTE DE APROVAÇÃO HUMANA (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo — esta frente é somente testes com fakes locais, nenhum `src/` tocado, GUB-016 além da fatia local, promoção do v2, implementação dos ADR-0048..0053 fora do escopo da sprint).

## Frente 202-AUTO — AUTO-19: ramos não cobertos de `context-bridge-work-request.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-19 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição antes de escrever nas suítes exercitantes sobre esta árvore: 102 testes, `context-bridge-work-request.js` em **93,55%** de linhas (faixas 54-57, 229-230, 301-302, 307-308, 311-312, 361-375, 382-386, 403-404, 465-466, 557-577, 684-685, 782-802, 967-968, 1048-1049, 1173-1176, 1183-1187). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega:** suíte nova `test/context-bridge-work-request-cov.test.ts` (13 testes) — embrulho de erro do SO nas listagens (ENOTDIR vira PT estável sem caminho nem código cru; create contra estado ausente preserva só ENOENT sobre o erro embrulhado); diretório de registros permissivo (0755) ou symlink pré-criados recusados antes de qualquer escrita; catches dos quatro parsers de registro (request com título de borda/par igual, review com decisão inválida, plan com par igual, comment com texto de borda) via adulteração em disco; guardas de campos dos fingerprints de decisão/comentário por chamada direta; catches de criação dos quatro escritores via EACCES no `open` (diretório 0500: rm do tmp + rethrow, nenhum resíduo); corridas EEXIST com **sincronia observável** (`fs.watch` no tmp privado + rename do registro encenado, nlink=1): request idêntico→replay `created:false`, TTL divergente na releitura→fail-closed, fingerprint adulterado no alvo→recusado no parser antes da comparação, review idêntico/divergente, plan idêntico/divergente (task_id distinto) e comment perdendo a corrida de link→erro estável sem sobrescrita.
- **Resíduos honestos (documentados no cabeçalho da suíte, com prova):** JS 306-312 (guarda de modo/symlink/fora-da-raiz em `privateRecordsDirectory`) inalcançável pela superfície pública — toda criação lista antes via `readPrivateJsonRecords` com critérios idênticos e erro PT estável (comportamento pinado na camada equivalente); JS 365-366/561-562/786-787 (`!raced` após EEXIST) sem ponto observável entre o link falho e a releitura; JS 367-368 (fingerprint divergente na corrida) morto por invariante (mesmo id ⇒ mesmo fingerprint para registro válido; adulterado morre no parser, pinado); sub-ramos `if (handle) close` dos catches sem gatilho determinístico (falha de write/sync após open em tmp O_EXCL privado). Na contabilidade de linhas da união das suítes exercitantes restam só 307-308/311-312.
- **Validações:** nova 13/13 ×3; vizinhos 54/54 + união exercitante 115/115; `npm run check` exit 0 (2576 paralelos + 40 seriais, 0 falhas); blueprint verde; `git diff --check` limpo. Cobertura do módulo **93,55% → 99,68%** de linhas na união das suítes exercitantes pós-suíte. Rotação mínima verbatim da Frente 152-AUTO ao archive (docs/34 em 258857 bytes).
- **Próxima frente exata desta fila:** AUTO-20 — `src/file-secret-vault.ts` somente testes (93,69% na medição da Frente 196-AUTO; módulo GUB-012 sob gate, chaves só em diretório temporário; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).
- **Gates humanos preservados:** PENDENTE DE APROVAÇÃO HUMANA (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além da fatia local, promoção do v2, implementação dos ADR-0048..0053 fora do escopo da sprint).

## Frente 203-AUTO — AUTO-20: ramos não cobertos de `file-secret-vault.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-20 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição antes de escrever nas suítes exercitantes sobre esta árvore: 34 testes, `file-secret-vault.js` em **93,69%** de linhas (faixas 73-74, 102, 134-135, 238-242, 268-272, 381-382, 440-445, 468-472, 490-494, 497, 531-532, 577-578, 607-608, 624-625, 629, 640-643). Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo GUB-012 sob gate — régua somente testes, **nenhum `src/` tocado**, chaves só em diretório temporário, nenhum fail-open provado.
- **Entrega:** suíte nova `test/file-secret-vault-cov.test.ts` (11 testes) — `loadVaultKey` com caminho inexistente vira erro estável PT sem caminho e `createVaultKey` sem diretório pai relança o erro cru do SO (ENOENT, contrato atual pinado); `open` com `keyId` inválido/não-string recusa antes de ler a chave; `remove` em arquivo v2 preservando version/keys com auditoria só de metadados; `rotateMasterKey` com `initialKeyId`/`currentKeyId` inválidos recusando sem tocar disco nem ledger; migração v1 com `newKeyId` explícito igual ao `initialKeyId` recusada; rotação v2 de chave única ativa com `currentKeyId` divergente e com chave aberta divergente (mensagens distintas); estado misto (2 ativas) com divergências de `currentKeyId`/chave aberta e retomada correta concluindo; arquivo v2 sem chave ativa recusando rotação sem alteração; `put` em v2 com `keyId` divergente recusando sem gravar nem auditar; `read` com `vault` como arquivo regular relançando ENOTDIR cru; variantes de arquivo inválido na leitura (meta de chave com status fora do conjunto, entrada v2 sem `created_by`, versão desconhecida) falhando fechadas e restaurando o arquivo íntegro.
- **Resíduos honestos (documentados no cabeçalho da suíte, com prova):** JS 381-382 (inconsistência pós-recifra) morto por invariante — o passo 4 recifra no snapshot em memória toda entrada fora da nova chave e o gancho de teste só recebe contadores, então nenhuma entrada resta fora da nova chave ao fim do passo; corpo do while de colisão de `newKeyId` gerado (JS 443-444) sem controle do `randomBytes(8)` interno (colisão explícita pinada); JS 640-643 (catch de write/sync do tmp) sem gatilho determinístico após o open O_EXCL privado (diretório somente leitura falha antes, no open). Na contabilidade da união exercitante restam só 381-382 e 640-643.
- **Validações:** nova 11/11 ×3; vizinhos 43/43 (file-secret-vault + secret-vault + vault-key-rotation + vault-rotate-cli + vault-webhook-chaos + cov); `npm run check` completo e `bash ./scripts/validate-blueprint.sh` nesta frente; `git diff --check` limpo. Cobertura do módulo **93,69% → 99,14%** de linhas na união das suítes exercitantes pós-suíte.
- **Próxima frente exata desta fila:** AUTO-21 — `src/recovery-inspection.ts` + `src/gate-registry.ts` somente testes (92,83%/93,29% na medição da Frente 196-AUTO; verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).
- **Gates humanos preservados:** PENDENTE DE APROVAÇÃO HUMANA (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro além desta disciplina de testes, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além da fatia local, promoção do v2, implementação dos ADR-0048..0053 fora do escopo da sprint).

## Frente 204-AUTO — AUTO-21: ramos não cobertos de `recovery-inspection.ts` e `gate-registry.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-21 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição antes de escrever nas suítes exercitantes sobre esta árvore (recovery-inspection + recovery-locks-chaos + gate-registry + gate-registry-chaos + gate-review-chaos): `recovery-inspection.js` em **92,83%** de linhas (faixas 36-37, 47-48, 60-61, 65-68, 186-187, 211-212, 239-243) e `gate-registry.js` em **92,01%** (43-44, 127-128, 145-146, 172-173, 180-181, 187-192, 206-214). Claims relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado — cada gatilho foi sondado antes da suíte (lock 0000, diretórios 0400, registry 0000, YAML malformado, estado inexistente/through-file, gate-checks 0755/symlink/arquivo/0500, rename sobre diretório, parser direto) e todos devolveram erro estável PT sem caminho nem código cru do SO.
- **Entrega:** suítes novas `test/recovery-inspection-cov.test.ts` (3 testes — lock de execução 0000 recusado no open após controle positivo `available`, diretório de locks 0400 recusado no lstat do nome, estado 0400 fechando a inspeção sem erro cru, sem escrita) e `test/gate-registry-cov.test.ts` (8 testes — parser direto recusando identidade/`required` inválidos no índice exato sem coerção, `gates.yaml` 0000 recusado no open e 0600 recarregando, YAML malformado nomeado sem trecho do arquivo, save com estado inexistente/através de arquivo sem criar nada, `gate-checks` 0755 ou symlink recusados antes de escrever, `gate-checks` como arquivo embrulhando a falha do mkdir, temporário em diretório 0500 sem resíduo, rename sobre alvo-diretório com temporário limpo). Cobertura na união exercitante pós-suítes: `gate-registry` **92,01% -> 100%** de linhas (branches 97,60%) e `recovery-inspection` **92,83% -> 96,60%** de linhas (branches 93,87%).
- **Resíduos honestos (documentados nos cabeçalhos das suítes, com prova):** em `recovery-inspection` restam só JS 36-37 (lstat do lock em `readLockFile`, imediatamente após o lstat do scan já pinado com o mesmo texto), 186-187 (realpath do diretório de locks) e 239-243 (realpath do estado) — todos exigem apagar/trocar a entrada entre dois lstats/realpaths consecutivos bem-sucedidos, corrida sem ponto de sincronia observável (piná-los exigiria loop de mutação concorrente, flake da lição do AUTO-07; os lstats iniciais equivalentes já estão pinados). Em `gate-registry` resta só o sub-ramo verdadeiro do `if (handle)` no catch de escrita (branches): falha de write/sync com o handle do temporário ainda aberto não tem gatilho determinístico — o open falha antes (0500, pinado) e o rename falha já com o handle fechado (pinado), e em ambos o catch limpa o temporário e embrulha em erro estável.
- **Validações:** suítes novas 11/11 em três execuções; união exercitante 173/173 com cobertura medida; `npm run check` completo em duas corridas com 2597 paralelos + 40 seriais verdes e uma única falha de flake sob carga por corrida em módulo intocado pelo diff (1ª: AUTO-08 `control-plane-lock-cov` lock_tampered vs lock_held, verde isolado 1/1 e arquivo inteiro 19/19 em três execuções; 2ª: `runtime-adapter-cov` spawn_error vs protocol_error, verde isolado 26/26) — nota honesta: nenhuma corrida local completa saiu exit 0, ambas as falhas são dos flakes conhecidos sob carga em módulos fora desta frente; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 154-AUTO ao archive (teto de 256 KiB; docs/34 em 255283 bytes antes deste registro).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre a inspeção de recuperação e o registry de gates; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho absoluto nem código do SO, recusas antes de qualquer escrita, nenhuma escrita parcial nem resíduo de temporário). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro além desta disciplina de testes, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além da fatia local, promoção do `v2`, implementação dos ADR-0048..0053 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-22 — `src/organization-view.ts` somente testes (95,34% na medição da Frente 196-AUTO; ordenação de frescor `compareFreshness` JS 108-117 e seção "fontes sem workspace" do renderer JS 477-489; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 205-AUTO — AUTO-22: ramos não cobertos de `organization-view.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-22 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição antes de escrever nas suítes exercitantes sobre esta árvore (`organization-view` + `organization-view-chaos`): `organization-view.js` em **95,34%** de linhas, não cobertas só as faixas 108-117 (`compareFreshness`) e 477-489 (seção "fontes sem workspace" do renderer). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega:** suíte nova `test/organization-view-cov.test.ts` (3 testes) — ordenação de frescor pela tupla completa `[workspace_id ?? '', source_system, connection_id, observed_at, producer_id ?? '']` com seis fontes de chaves de deduplicação distintas exercitando cada nível (workspace null antes de `firmvs`; fonte; conexão; `observed_at` decidindo antes do produtor; produtor null antes de `prod-a` no mesmo observado), determinística sob permutação dos registros de entrada; renderer emitindo a seção `id="sem-workspace"` ("Fontes sem workspace") com as entradas sem escopo (incl. produtor declarado entre parênteses) e omitindo-a sob filtro por workspace e sem nenhuma fonte; entrada sem escopo forjada (campo numérico onde o contrato exige string) recusada com o erro estável PT da projeção inválida, sem `TypeError` cru. Cobertura do módulo **95,34% -> 99,80%** de linhas na união exercitante pós-suíte.
- **Resíduo honesto (documentado no cabeçalho da suíte, com prova):** resta só o `return 0` do `compareFreshness` (JS 116), inalcançável pela superfície pública — a tupla de ordenação inclui os cinco campos e o resumo de frescor deduplica por (workspace, produtor, fonte, conexão) mantendo uma única entrada por chave, logo duas entradas sobreviventes nunca empatam nos cinco campos.
- **Validações:** suíte nova 3/3 em três execuções; união exercitante 12/12 com cobertura medida; `npm run check` completo exit 0 (paralelos + seriais 40/40, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 155-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre a projeção organizacional local somente leitura; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a ordem canônica determinística do frescor, a ausência honesta da seção sem escopo quando não há fontes sem workspace e a recusa fechada de projeção forjada no renderer. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro além desta disciplina de testes, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além da fatia local, promoção do `v2`, implementação dos ADR-0048..0053 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-23 — `src/cli.ts` somente testes por invocação direta sem subprocesso (91,48% na medição da Frente 196-AUTO; `src/cli.ts` liberado pela Trilha B em 2026-12-17 05:20; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 206-AUTO — AUTO-23: ramos de despacho/erro de `cli.ts` pinados por invocação direta, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-23 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição antes de escrever na união direta (`runCli` em 42 suítes + suítes via fixture `agent-project`: agent-assignment, ceo-conversation, delegation-*): `cli.js` em **90,17%** de linhas (1321 testes verdes). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge (`src/cli.ts` liberado pela Trilha B em 2026-12-17 05:20); **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega:** suíte nova `test/cli-cov.test.ts` (14 testes) — guardas de opção/argumento de todos os subcomandos `bridge` (brief/request/requests/request-review/request-plan/request-comment/request-comments/request-decision/request-plan-link/capabilities/metrics + uso final) antes de qualquer estado; usos e guardas dos comandos de topo (ledger, connector, route, task, worktree, gate, review, skill, report, integration, runtime supervisor com `--interval-ms` inválido/faixa e status parado, `supervisor stop` sem estado); filtros de histórico (`parseHistoryFilters`: opção não aceita, status, limite); `briefing`/`org-view`/`status`/`coherence` (stale-after, workspace inválido/não registrado); `route release/reserve` (perfil, `--task`, TTL); projeções texto pinadas (briefing com fonte sem escopo + `runner_run_stale` task/age + `delegation_dispatch_blocked` reason; org-view `fonte sem-workspace`; coerência com reserva órfã workspace/task/reservation/event; doctor `path-not-found`; `workspace inspect` raiz ausente/arquivo/sucesso + catch com diretório de descoberta 0500 virando o genérico estável sem vazar caminho/código; `recovery plan` sem estado; `skill list` tabela); `gate checks --limit 1` (rodapé "Exibindo 1 de 2"); guardas de arquivo de plano (não encontrado, permissões amplas, JSON corrompido sem `TypeError` cru, catch de salvar com `plans/` 0500); guardas pré-execução dos executores (não-queued em runtime/gate/review/runner, bloqueado por dependência nos três + texto "Aguardando dependências", perfil runner/reviewer não autorizado, gate→perfil inexistente, worktree gerenciado ausente); mismatch (worktree substituído por arquivo) e resolve-para-fora (pai symlink) em runner/runtime/gate/report; streaming via adapter falso (text_delta/tool/result com `files_changed`/`checks`), propostas malformadas virando aviso sem mudar o desfecho, resposta do CEO gravada + catch com conversa somente leitura, notas de memória do agente entrando no prompt; `init` com `config/` 0500 falhando fechado; `route reserve` texto com TTL + `route consume` texto + reserva adulterada recusada em consume/refund/release. Cobertura do módulo **90,17% -> 92,87%** de linhas na união direta pós-suíte (1335 testes verdes na medição).
- **Resíduos honestos (documentados no cabeçalho da suíte, com prova):** JS 593-594 (configuração mudou durante a leitura) e 684-685 (raiz do state_dir) — corridas sem sincronia observável; 939-940 (doctor com >30 pendentes); corpos de execução `runner run`/`gate check`/`review run` (2071-2377, 2472-2500, 2648-2794) — executam sandbox real, fora da disciplina "sem subprocesso" desta frente (guardas pré-execução pinadas); 3265-3266 (build da reserva, inalcançável após a resolução recusada); 4429-4446/4477-4480 (persistência do request-plan) e 4079-4081 (texto do request com TTL) — fluxo bridge completo; 5177-5252 (`waitForSupervisorReady`/auto-retry do supervisor — spawn a partir do argv[1] lançaria o processo de teste); 5696-5739 (status do supervisor vivo, só "não em execução" pinado); 6817-6818 (guarda de script, inalcançável sem subprocesso); partes `producer=`/`request=`/`record=` dos achados de coerência (1859-1876 parcial). Nota honesta de medição: na união, algumas faixas executadas pela suíte nova seguem listadas como não cobertas (ex.: tabela do `skill list`, JS 2937-2946, coberta ao rodar a suíte isolada — 14,05%→linhas fora do não-coberto) — artefato do merge de cobertura entre processos do runner, não lacuna de teste; os pins são azuis nas duas execuções.
- **Validações:** suíte nova 14/14 em duas execuções; vizinhos da CLI 129/129; `npm run check` completo em duas corridas com 2614 paralelos + 40 seriais verdes e uma única falha de flake sob carga por corrida em módulo intocado pelo diff (1ª: `runtime-adapter-cov` spawn_error vs protocol_error, verde isolado 26/26; 2ª: `control-plane-lock-cov` AUTO-08 lock_held, verde isolado) — nota honesta: nenhuma corrida local completa saiu exit 0, ambas são dos flakes conhecidos sob carga em módulos fora desta frente (mesmo padrão da Frente 204-AUTO); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 156-AUTO ao archive (teto de 256 KiB; docs/34 em 255013 bytes antes deste registro).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o despacho da CLI; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho absoluto nem código cru do SO, recusas antes de escritas, projeções texto honestas). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro além desta disciplina de testes, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além da fatia local, promoção do `v2`, implementação dos ADR-0048..0053 fora do escopo da sprint).
- **Próxima frente exata desta fila:** C8-INV nº 4 — inventário AUTO nº 4 com evidência em `.Codex/coord/fila-auto.md` (re-medição de cobertura pós-AUTO-14..23 + resíduos desta frente).

## Frente 207-AUTO — C8-INV nº 4: inventário AUTO nº 4 com evidência (GUB-017) — 2026-12-18
- **Verificação primeiro:** próximo passo exato da Frente 206-AUTO de `docs/34` e inventário nº 3 fechado em `.Codex/coord/fila-auto.md` (AUTO-14..23 entregues, PRs #267–#276). Claims `claim-human`/`claim-sprint` relidos idle e `claim-sprint-auto` ativado nesta frente; **nenhum `src/` ou `test/` tocado**.
- **Medição:** cobertura re-medida com `--experimental-test-coverage` nas duas fases de `scripts/run-tests.mjs` sobre esta árvore em 2026-12-18: fase paralela 2615/2615 testes verdes (96,24% de linhas), fase serial 40/40 verde — ambas exit 0, sem flake nesta rodada; percentual de união = interseção dos não-cobertos das fases, denominador estimado (mesmo método das Frentes 166/186/196-AUTO). Amostras das faixas dos candidatos conferidas no `.js` compilado antes de listar.
- **Entrega:** inventário nº 4 em `.Codex/coord/fila-auto.md` (AUTO-24..33, 10 itens com evidência): `sandbox-runner` (93,33%), `event-ledger` (94,02%), `runtime-session` (94,09%), `worktree-manager` (94,81%), `runtime-backoff-supervisor` (95,00% na união), `route-budget-reservation` (95,06%), `skill-integrity`+`context-bridge-access` (95,49%/95,65%), `review-adapter` (95,58%), `task-scheduler` (96,28%) e os flakes de timing das suítes `-cov` AUTO-08/AUTO-18. Excluídos com justificativa registrada no inventário: `control-plane-lock.js` (88,51%; resíduo de corrida sem gancho documentado na Frente 190-AUTO) e `cli.js` (AUTO-23/Frente 206-AUTO). Rotação mínima verbatim da Frente 157-AUTO ao archive (teto de 256 KiB).
- **Validações:** medição de cobertura verde nas duas fases (2615+40); `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` na frente (ver texto da PR).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente inventário e handoff; nenhum comportamento, autorização ou contrato muda. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além do recorte local, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-24 — `src/sandbox-runner.ts` somente testes (93,33% na medição da Frente 207-AUTO; módulo GUB-008 sob gate, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 208-AUTO — AUTO-24: ramos não cobertos de `sandbox-runner.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição prévia com 15 suítes exercitantes do módulo (231 testes verdes) mediu `src/sandbox-runner.ts` em 84,19% de linhas no JS compilado, com as faixas do inventário nº 4 mapeadas linha a linha antes de escrever qualquer teste (284-289 EACCES do nproc, 391-392 modo de acesso, 405-406 teto prlimit, 567-575 fingerprint/stdout, 595-606 fallback de sinal, 683-705 save de registros, 225-228/421-433/447-448/823-839). Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; módulo sob gate GUB-008 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/sandbox-runner-cov.test.ts`, 18 testes):** baseline nproc sobre `/proc` falso — `status` ilegível (EACCES) do próprio UID falha fechado com erro estável PT sem caminho/código, EACCES de terceiro é ignorado e a entrada válida conta, entrada numérica como arquivo (ENOTDIR) e `status` como diretório (EISDIR) viram o mesmo erro estável; `buildSandboxArguments` recusa modo de acesso fora do conjunto fechado e caminho relativo; `runnerCommandFingerprint` direto (determinístico, sensível a executável/args); `runSandboxedCommand` com fakes locais — teto de processos acima da faixa recusado antes do spawn (spawn nunca invocado), filho sem stdout e canal stdin ausente mortos por SIGKILL com mensagens estáveis, abort após o início termina `cancelled` com fallback para `kill` direto (grupo sinalizador lançante e filho sem pid), erro do filho e erro de stdin classificados `spawn_error`, `owner_plan` de outro usuário recusado antes do spawn; `loadRunnerProfiles` — executável ausente, fora de `/usr|/bin|/sbin` e não-regular recusados por nome, YAML inválido nomeado, registry symlink e com hardlink (`nlink=2`) recusados como arquivo inválido; `assertRunnerWorkspaceSafe` — profundidade >32 recusada e preview de achados além de oito com `…`; `saveRunnerRunRecord` — `runs/` permissivo ou symlink recusados sem escrever e `.tmp` limpo nas falhas de escrita (diretório 0500 e registro circular); `listRunnerRunRecords` em estado inexistente devolve `[]` sem criar estado. Cobertura do módulo na união exercitante: 84,19% → 88,28% de linhas (231 → 249 testes, 0 falhas); todas as faixas-alvo alcançáveis do inventário nº 4 cobertas.
- **Achados [ABERTA] para decisão humana (gate GUB-008 proíbe corrigir `src/` nesta frente; registrados em `.Codex/coord/inbox-human.md`):** (1) `saveRunnerRunRecord` não valida `run_id` — id forjado com `../../` grava o JSON fora do diretório de estado (pin contido em sandbox temporário; o caminho de produção usa `createRunnerRunId()`, a superfície direta aceita o escape); (2) `loadRunnerProfiles` com estado sob arquivo regular propaga ENOTDIR cru com caminho absoluto, em vez de erro estável PT como os demais ramos do registry.
- **Resíduo honesto (não pinado de propósito):** guarda "registry mudou durante a leitura" (JS 184-185, corrida `lstat`/`open`/`stat` sem gancho); `findSystemExecutable` catch/retorno vazio e ramos do probe para root/não-Linux/dependências ausentes/falha de baseline (JS 225-228, 421-433, 447-448 — diretórios de sistema fixos e condições do host); recuperações de corrida do roubo do lock vazio (JS 830-839); teto de 50.000 entradas da varredura do worktree (exigiria 50.001 arquivos por execução; sonda local mediu ~2,7 s só de criação); `isWithinRoot` do registry pré-emptado pela rejeição de symlink no `lstat`.
- **Validações:** suíte nova 18/18 em três execuções; união exercitante 249/249; `npm run check` com 2632/2633 paralelos + 39/40 seriais (1 skip honesto de probe) — única falha o flake conhecido sob carga da suíte AUTO-18 ("default sandbox host with unusable tools fails closed as spawn_error", duas corridas completas locais), verde isolado 26/26 em três execuções, módulo intocado pelo diff (mesmo regime registrado na Frente 206-AUTO; item AUTO-33); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 158-AUTO e 159-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o runner sandbox; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho/código do SO, recusas antes de spawn/escrita, nenhuma escrita parcial) e nomeiam os dois escapes atuais da superfície direta como [ABERTA]. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 além do recorte local, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-25 — `src/event-ledger.ts` (94,02% na medição da Frente 207-AUTO; re-sonda pós-AUTO-01, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).
## Frente 209-AUTO — AUTO-25: ramos não cobertos de `event-ledger.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas 4 suítes diretas (`event-ledger`, `event-ledger-chaos`, `event-ledger-direct-chaos`, `event-ledger-empty-lock`; 89 testes verdes) mediu `src/event-ledger.ts` em 91,68% de linhas no JS compilado (união completa da Frente 207-AUTO: 94,02%), com todas as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Nenhum fail-open provado; **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/event-ledger-cov.test.ts`, 8 testes):** writer recusa chave de payload proibida (`Token`/`auth_token`) e valor escalar suspeito ou >1024 caracteres sem gravar (JS 186-187, 217-218); `summarizeSourceFreshness` recusa `producer_id` inválido (string fora do padrão ou array) e ignora o registro quando filtrado por outro workspace (JS 53-54); produtor inválido na forma gravada é recusado na leitura mesmo com a hash recomputada pela cadeia (JS 291-292); leitura com arquivo `0000` e com diretório `events` `0000` vira erro estável PT sem caminho, preservando só o código `EACCES` (JS 432-433, 453-454); append sobre ledger `0400` falha fechado pelo open de escrita sem escrita parcial (JS 916-917); lock `0000` (open negado no inspect) segue contendendo até `LEDGER_LOCK_BUSY` sem mutar o lock alheio (JS 552-553); `withLedgerLock` recusa seção crítica não-função antes de criar estado, devolve o valor da seção, propaga erro lançando-a liberando o lock, e `appendLedgerEventLocked` anexa e deduplica sob o lock detido (JS 835-846, 854-857); cadeia sintética válida de 16 MiB−100 bytes (hashes recomputados, conferida por `verifyEventLedger`) recusa append novo pelo teto de gravação com a cadeia intacta (JS 903-904). Cobertura na união direta: 91,68% → 95,30% de linhas (89 → 97 testes, 0 falhas); restam só os resíduos de corrida abaixo.
- **Achados novos:** nenhum fail-open provado — todos os pins confirmam o comportamento fail-closed vigente; nenhuma mensagem nova em `inbox-human.md` nesta frente.
- **Resíduo honesto (não pinado de propósito):** "mudou durante a leitura" (JS 443-444/448-449) e "mudou durante a gravação" (910-911) e o mismatch do inspect do lock (537-538, 541-543) — substituição concorrente entre duas chamadas de fs sem gancho de sincronia; recuperações de corrida do roubo stale/vazio (590-610, 638-647: rename/lstat falhos/restauração por dev/ino) e o pós-`link` do acquire (720-733); latch não-`ENOENT` da persistência (897-898), pré-emptado pela fase de leitura do mesmo append. Exigiriam mutação exatamente entre duas chamadas — flake, não pin (lição AUTO-07).
- **Validações:** suíte nova 8/8 em três execuções; vizinhos pinados (`ledger-trace`, `producer-identity`, `operational-alerts`, `local-record-transaction`, `task-transition-transaction`) 44/44; união direta 97/97; `npm run check` (corrida com log) 2640/2641 paralelos + 40/40 seriais — única falha o flake conhecido AUTO-08 (`control-plane-lock-cov`, módulo intocado pelo diff), verde em 2 de 3 execuções isoladas (19/19, 18/19, 19/19); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 160-AUTO e 161-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam recusa fail-closed (erros estáveis PT sem caminho absoluto, nenhuma escrita parcial, lock alheio intacto). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-26 — `src/runtime-session.ts` (re-sondar os ramos restantes após a suíte direta do AUTO-15; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 210-AUTO — AUTO-26: ramos não cobertos de `runtime-session.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas 8 suítes diretas (`runtime-session`, `runtime-session-cov`, `runtime-session-chaos`, `runtime-session-direct-chaos`, `runtime-recovery`, `runtime-restart`, `runtime-effect-identity`, `runtime-adapter-cov`; 125 testes verdes) mediu `src/runtime-session.ts` em 93,14% de linhas no JS compilado (união da Frente 207-AUTO: 94,09%), com todas as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (9 testes novos em `test/runtime-session-cov.test.ts`, total 16):** guardas v4 de origem automática (trigger manual com as três chaves; `automatic_attempt_number` 3 > orçamento 2), duração inválida (`duration_ms` −1) e exit code inválido (1.5) recusadas via `saveRuntimeSessionRecord` antes de escrever (JS 286-287, 295-296, 298-299); save sobre `runtime-sessions` 0500 falha fechado pelo open do temporário sem escrita parcial nem `.tmp` órfão (JS 612-616); save e escritor de auditoria (`appendRuntimeSessionStarted`) recusam registro circular com o erro estável PT sem criar estado (JS 760-761); `runtimeSessionMutationLockExists` devolve `false` sem criar nada para estado ausente e para `runtime-locks` ausente, recusa `runtime-locks` 0755 por nome e recusa lock bem-formado de OUTRA sessão gravado sob o nome desta (JS 853-859, 879-880); `acquireRuntimeSessionMutationLock` recusa estado inexistente (realpath, JS 896-897), estado 0500 (mkdir de `runtime-locks`, JS 903-904) e `runtime-locks` 0755 (JS 913-914) sem reter nada; release recusa lock sumido (JS 970-971 via read-back) e lock substituído por outra operação (`operação_id` estranha) sem remover o arquivo alheio, e recusa quando o `rm` falha com `runtime-locks` 0500 no momento da remoção (JS 977-978); `recoverRuntimeSession` com `runtime-sessions` 0500 relata "Persistência da recuperação incerta; nenhum evento terminal foi emitido" com o registro intacto e o lock liberado (JS 1018-1022), e sobre registro já `interrupted` com ledger corrompido (`ledger.ndjson` não-JSON) relata "Recuperação persistida, mas a auditoria está pendente" preservando o registro (JS 1040-1042). Cobertura na união direta: 93,14% → 97,14% de linhas (125 → 133 testes); restam só os resíduos de corrida abaixo.
- **Achados novos:** nenhum fail-open provado — todos os pins confirmam o comportamento fail-closed vigente; nenhuma mensagem nova em `inbox-human.md` nesta frente.
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da seção AUTO-26 da suíte):** "resolve para outro caminho" da leitura (JS 395-396 — precedido pela recusa de symlink no `lstat`, inalcançável sem corrida); "mudou durante a leitura" (JS 425-426 recheck, 430-431 catch do open/stat, 810-811/818-819 leitura do mutation lock) e "mudou durante a gravação" — substituição concorrente entre duas chamadas de fs sem gancho de sincronia; janelas mkdir→lstat→realpath do save/acquire (JS 585-586, 595-596, 910-911, 920-921) e do `runtimeSessionMutationLockExists` (865-866); catch de `writeFile`/`sync` do acquire (JS 950-953 — sem injeção de falha de escrita); identidade trocada e terminal-na-releitura da recuperação (JS 1000-1001, 1004-1005 — escritor concorrente entre as duas leituras sem gancho determinístico) e o sub-ramo de sucesso após save falho confirmado (JS 1018-1025 lado sucesso, 1029-1030).
- **Validações:** suíte nova 16/16 em três execuções; vizinhos pinados (`runtime-session`, `runtime-session-chaos`, `runtime-session-direct-chaos`, `runtime-recovery`, `runtime-restart`, `runtime-effect-identity`, `runtime-real-bridge`) 103/103; união direta 133/134 com a única falha no flake conhecido AUTO-18 (`runtime-adapter-cov` spawn_error vs protocol_error sob carga, módulo intocado pelo diff; verde isolado 26/26 em três execuções); `npm run check` exit 0 (2650 paralelos + 39 seriais, 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 162-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erros estáveis PT sem caminho absoluto nem código cru do SO, nenhuma escrita parcial, lock alheio preservado, nenhum evento terminal emitido sob persistência incerta). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-27 — `src/worktree-manager.ts` (re-sondar os ramos restantes após AUTO-04/AUTO-06; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 211-AUTO — AUTO-27: ramos não cobertos de `worktree-manager.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas 4 suítes diretas (`worktree-manager`, `worktree-manager-chaos`, `worktree-metadata-chaos`, `lock-wx-window`; 75 testes verdes) mediu `src/worktree-manager.ts` em 94,52% de linhas no JS compilado, com as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (6 testes novos em `test/worktree-manager-cov.test.ts`):** metadados duplicados plantados entre a pré-checagem e a gravação recusam na segunda guarda do escritor sem sobrescrever o arquivo plantado e revertem o worktree apagando também a branch criada nesta chamada (JS 99-100); worktree que resolve para fora do estado local por symlink trocado durante o `worktree add` é revertido com a branch apagada (JS 301-304, lado revertido) e, com a branch divergente do commit base, é retido com a retenção nomeada na mensagem (JS 301-304, lado retido); `inspectWorkspaceRepository` fora de repositório reporta o objeto-falso sem lançar, com branch válida e inválida (JS 350-351); toplevel inexistente resolvido pelo Git reporta não-repositório sem tocar o estado (JS 354-355); `removeManagedWorktree` com `runner-locks` 0500 falha na publicação do lock de remoção e preserva worktree e metadado, convergindo após restaurar 0700 (JS 511-513). A janela entre pré-checagem e gravação é exercitada com shim local de `git` em `PATH` delegando fielmente ao git real — nenhum provider, rede ou credencial real. Cobertura na união direta: 94,52% → 96,44% de linhas (75 → 81 testes).
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da suíte):** identidade trocada na releitura dos metadados (JS 150-151 e seu rethrow não-SO 159-162), rethrow não-SO da aquisição do lock (JS 514-516), esgotamento das tentativas do loop do lock (JS 529-530), inspeção `missing` do lock vazio (JS 557-558) e os retornos `false` do roubo do lock vazio estável (JS 582-583, 589-590, 592-598) — substituições concorrentes entre duas chamadas de fs sem gancho de sincronia, mesmo padrão dos resíduos dos AUTO-25/AUTO-26.
- **Validações:** suíte nova 6/6; união direta 81/81; `npm run check` local com 2655/2656 na paralela e 40/40 (38 pass + 2 skips honestos de probe) na serial nas duas rodadas completas — única falha no flake conhecido AUTO-18 ("mutation lock tampered during finish…", `test/runtime-adapter-cov.test.ts`, módulo intocado pelo diff; verde isolado 26/26 em duas execuções); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 163–164-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erros estáveis PT sem caminho absoluto nem código cru do SO, rollback sem apagar trabalho alheio, branch divergente sempre retida e nomeada). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-28 — `src/runtime-backoff-supervisor.ts` somente testes (evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 212-AUTO — AUTO-28: ramos não cobertos de `runtime-backoff-supervisor.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas 3 suítes diretas (`runtime-backoff-supervisor`, `runtime-backoff-supervisor-chaos`, `lock-wx-window`; 37 testes verdes) mediu `src/runtime-backoff-supervisor.ts` em 92,61% de linhas no JS compilado (união da Frente 207-AUTO: 95,00%), com as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (suíte nova `test/runtime-backoff-supervisor-cov.test.ts`, 10 testes):** `run()` recusa intervalo inválido (-1, fracionário, NaN, ∞) com erro estável antes de qualquer tick e sai pela parada que vence o `sleep` injetado (JS 475-476, 490-492); `delegationAutoDispatch` que lança vira `failed-closed` auditável com dispatch/sessão nulos e contador incrementado, o que sucede roda uma única vez em tick saudável e não roda em tick parado de imediato (JS 462-467); diretório de estado inexistente no caminho global (enumeração lançando) devolve `failed_closed_global` sem erro cru e sem criar o diretório (`stateRoot`, JS 248-250); `acquireSupervisorLifeLock` recusa pid inválido (0, -1, fracionário, NaN) sem escrever nada (JS 574-576) e, em diretório 0500, falha fechado na publicação do temporário sem resíduo (JS 596-597 + limpeza 622-626); `release()` não apaga lock de outro dono publicado por cima nem falha com lock deletado, e a segunda chamada é no-op (JS 631-641); `requestSupervisorStop` nomeia o próprio processo, o pid morto comprovado (filho encerrado) e embrulha pid 0 canônico, JSON quebrado e JSON não-canônico no mesmo erro estável "nenhum supervisor" (JS 135-136, 164-165, 169-170 internos + 804-809), com `waitForSupervisorStop(dir, 0)` falso sob lock vivo do próprio processo; `readSupervisorStatus` degrada a zeros sem criar estado para `tick_count` -1, contagens com chave forjada extra e status compacto não-canônico, e para estado inexistente (JS 185, 195-196, 747-748, 725-726); `writeSupervisorStatus` recusa diretório inexistente com o erro estável de resolução (JS 689-691) e rejeita em diretório 0500 sem arquivo nem `.tmp` (JS 704-709). Cobertura na união direta: 92,61% → 96,14% de linhas (37 → 47 testes nas 4 suítes).
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da suíte):** "lock/status mudou durante a leitura" entre o `lstat` e o `stat` do handle aberto (JS 153-154, 741-742); corridas do roubo do lock vazio (rename/lstat do `.stale` falhando, divergência de identidade, JS 547-563); falha de escrita/sync do temporário do lock (JS 604-607) e erro não-`EEXIST` do `link` de publicação (JS 614-616) — substituição/falha concorrente entre duas chamadas ao SO sem gancho de sincronia determinístico, mesmo padrão dos resíduos AUTO-25/26/27. Na medição da união direta restam ainda JS 376-405 (branches de elegibilidade da cadeia), cobertos na união completa por outras suítes (fora do escopo desta frente, sem refazer).
- **Validações:** suíte nova 10/10 em execuções repetidas; vizinhos 91/91 (`chaos`, `lock-wx-window`, `supervisor-state-chaos`); `npm run check` com 2665/2666 paralelos + 40/40 seriais — única falha o flake sob carga da suíte AUTO-24 (`sandbox-runner-cov`, módulo intocado pelo diff; verde isolado 18/18); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 165-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erros estáveis PT sem caminho absoluto nem código cru do SO, nenhuma escrita parcial, lock alheio preservado, parada nunca sinalizada ao próprio processo). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-29 — `src/route-budget-reservation.ts` (re-sondar os ramos restantes após a C7-08; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 213-AUTO — AUTO-29: ramos não cobertos de `route-budget-reservation.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas suítes exercitantes (`route-budget-reservation`, `-direct-chaos`, `route-budget-chaos`, `route-budget-refund`, `route-budget-refund-chaos`, `route-budget-ttl-chaos`, `coherence-diagnostic`(+chaos), `cli-cov`, `help-all-commands-conformance`; 144 testes verdes) mediu `src/route-budget-reservation.ts` em 94,48% de linhas no JS compilado (união da Frente 207-AUTO: 95,06%), com as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (suíte nova `test/route-budget-reservation-cov.test.ts`, 10 testes):** `buildRouteBudgetReservation` recusa teto forjado (source alheia, custo null/negativo/Infinity/string, moeda null/minúscula/curta, runtime null/0/fracionário, chamadas 0/fracionárias, teto não-objeto) e `candidate_count` inválido (0/-1/fracionário/string/null) numa resolução já `resolved_unverified` forjada por clonagem, sem passar pelo resolver (JS 213-217); `buildRouteBudgetRelease` recusa entrada/reserva não-objeto, `released_at` inválido/não-string e anterior à reserva, sem mutar a entrada (JS 489-496); `releaseRouteBudget` recusa registro não-objeto e baixa com timestamp anterior à reserva persistida (JS 584-585, 609-610); as quatro listagens recusam diretório de estado impossível (`''`/null/número com erro estável) e embrulham `<arquivo>/sub` em "inacessível" (JS 567-570, 1178-1181 e correspondentes), com diretório inexistente devolvendo `[]`; `reservationsDirectory` via `reserveRouteBudget` recusa estado-arquivo e `route-reservations`-arquivo em "inacessível" (JS 406-407) e subdiretório 0755 e symlink em "inválido ou com permissões amplas", sem escrever fora do estado (JS 410-411); `buildRouteBudgetConsumption` recusa moeda divergente do teto e consumo/estorno de outra reserva nas cadeias (JS 803-804, 809-810); `buildRouteBudgetRefund` recusa consumo e estorno de outra reserva (JS 1126-1127, 1131-1132); `consumeRouteBudget` recusa consumo forjado (id recomputado) acima do teto declarado sem escrever arquivo (JS 937-938); publicação concorrente idêntica (3× consumo, 2× estorno, 3× baixa) deixa exatamente um registro, um único `created:true` na baixa e nenhum `.tmp` residual (JS 954-957, 1275-1278, ramo `EEXIST` da baixa); publicação com o diretório 0500 falha fechada nos quatro escritores sem arquivo parcial nem `.tmp` (JS 970-974 e correspondentes). Cobertura na união direta: 94,48% → 99,86% de linhas.
- **Achados [ABERTA] em `inbox-human.md` (pinados como comportamento atual, sem afrouxar):** (1) a publicação 0500 propaga o `EACCES` cru do SO com o caminho absoluto do temporário nos quatro escritores; (2) `listRouteBudget*` com o estado apontando para um arquivo propaga o `ENOTDIR` cru com caminho absoluto de `readPrivateJsonRecords`, embora `<arquivo>/sub` seja embrulhado. Ambos falham fechados; a CLI sanitiza a exibição (C7-19), a superfície direta não — embrulhar exige frente própria com correção em `src/`.
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da suíte):** a guarda "resolve para fora do estado local" de `reservationsDirectory` (JS 413-414, única faixa de linha restante) — inalcançável sem corrida entre `lstat` e `realpath`, pois o symlink direto é recusado antes na guarda de permissões; um ramo de `stableOsError` sem `code` que nenhum erro real do SO alcança; e o fechamento do handle no catch de publicação quando a falha ocorre depois do `open` (só a falha do `open` é reproduzível deterministicamente).
- **Validações:** suíte nova 10/10 em execuções repetidas; vizinhos 108/108; `npm run check` com 2674/2676 paralelos + 39/40 seriais (1 skip honesto de probe) — as 2 falhas são os flakes sob carga conhecidos AUTO-08 (`control-plane-lock-cov` vazio removido na graça) e AUTO-18 (`runtime-adapter-cov` spawn_error), módulos intocados pelo diff, verdes isolados 45/45 na reexecução; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 166-AUTO e 167-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erros estáveis PT nos caminhos pinados como estáveis, nenhuma escrita parcial, exatamente um vencedor nas corridas) e nomeiam honestamente os dois vazamentos de erro cru da superfície direta como decisão humana pendente. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-30 — `src/skill-integrity.ts` (95,49%) + `src/context-bridge-access.ts` (95,65%) somente testes (evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 214-AUTO — AUTO-30: ramos não cobertos de `context-bridge-access.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas suítes diretas (`context-bridge-access-chaos` + `context-bridge`; 31 testes verdes) mediu `src/context-bridge-access.ts` em 94,57% de linhas no JS compilado (faixas 145-146, 156-157, 163-164, 168-171) e `src/skill-integrity.ts` em 95,49% nas suas suítes diretas (`skill-integrity-direct-chaos` + `skill-tree-chaos` + `skill-registry`; faixas JS 23, 27, 109), com todas as faixas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (suíte nova `test/context-bridge-access-cov.test.ts`, 2 testes):** o `lstat` de `<estado>/bridge-access.yaml` falhando com erro não-`ENOENT` (ENOTDIR com o diretório de estado sendo um arquivo regular) é embrulhado no erro estável PT de `policyReadFailure` — sem código cru do SO, sem caminho absoluto e sem criar estado (JS 145-146); a policy somente-escrita (`0200`, passa na pré-checagem de arquivo privado) falha fechada no `open(O_RDONLY)` com o mesmo erro estável, sem mutar o arquivo, e carrega intacta após restaurar `0600` (JS 156-157; skip honesto sob uid 0, que ignora permissões). Cobertura na união direta: 94,57% → 96,74% de linhas (31 → 33 testes). `src/skill-integrity.ts`: verificado sem modificação — as três faixas restantes são da mesma classe de resíduo abaixo.
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da suíte):** em `context-bridge-access.ts`, "mudou durante a leitura" (JS 163-164) e o catch interno (JS 168-171) exigem substituir a policy entre o `lstat` e o `open`/`stat` da mesma leitura; em `skill-integrity.ts`, "cresceu durante a verificação" (JS 23), "mudou durante a verificação" pós-leitura (JS 27) e no `stat` do handle aberto (JS 109) exigem mutar o arquivo entre duas chamadas de fs — substituição concorrente sem gancho de sincronia determinístico, mesmo padrão dos resíduos AUTO-25/26/27. Pin por loop de mutação seria flake de timing (lição AUTO-07), não cobertura.
- **Validações:** suíte nova 2/2; união direta 33/33; `npm run check` exit 0 de primeira (2678 paralelos + 40 seriais, 3 skips honestos de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 168-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erro estável PT sem caminho absoluto nem código cru do SO, nenhuma mutação sob falha de leitura). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-31 — `src/review-adapter.ts` somente testes (evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 215-AUTO — AUTO-31: ramos não cobertos de `review-adapter.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas suítes exercitantes (`review-adapter`, `review-adapter-chaos`, `review-integration-chaos`, `gate-review-chaos`, `review-registry`; 85 testes verdes) mediu `src/review-adapter.ts` em 95,58% de linhas no JS compilado, com as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (suíte nova `test/review-adapter-cov.test.ts`, 7 testes):** `buildReviewRequest` recusa pedido serializado acima de 256 KiB (10.000 arquivos válidos na projeção; JS 152-153); `parseReviewResult` recusa saída bruta não-string (número/null/undefined/objeto/array), JSON inválido com o erro estável próprio e JSON válido não-objeto (JS 166-167 e guardas adjacentes); `saveReviewRecord` recusa registro final sem registro `running` prévio com "precisa começar em running" e sem publicar arquivo (JS 370-371); publicação com diretório `reviews` 0500 falha fechada embrulhada em "não pôde ser gravado" (sem caminho absoluto, sem `.tmp` residual) e converge após restaurar 0700 (JS 384-388); leitura recusa diretório `reviews` 0755 (JS 404-405) e arquivo de registro 0644 (JS 420-421 na medição inicial) com os erros estáveis PT, sem mutar o estado; arquivo de registro com JSON inválido recusa com "Arquivo de review contém JSON inválido" (JS 432-433 inicial). Cobertura na união exercitante: 95,58% → 99,16% de linhas (85 → 92 testes, 0 falhas).
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da suíte):** "Diretório de reviews resolve para fora do estado local" do save (JS 345-346) e "Arquivo de review mudou durante a leitura" (JS 420-421) — substituição concorrente entre `lstat`/`realpath` (ou `lstat`/`stat` do handle) sem gancho de sincronia determinístico, mesmo padrão dos resíduos AUTO-25/26/27/29/30. Pin por corrida seria flake, não cobertura.
- **Validações:** suíte nova 7/7; união exercitante 92/92; `npm run check` exit 0 de primeira (2685 paralelos + 38/40 seriais, 2 skips honestos de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 169-AUTO ao archive (docs/34 em 259931 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erros estáveis PT sem caminho absoluto nem código cru do SO, nenhuma escrita parcial, nenhum `.tmp` residual, registro `running` intacto sob falha). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-32 — `src/task-scheduler.ts` somente testes (evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 216-AUTO — AUTO-32: ramos não cobertos de `task-scheduler.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** medição inicial nas suítes diretas (`task-scheduler-direct-chaos` + `task-lock-recovery`; 19 testes verdes) mediu `src/task-scheduler.ts` em 76,51% de linhas no JS compilado (união completa da Frente 207-AUTO: 96,28%), com as faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhum fail-open provado.
- **Entrega (suíte nova `test/task-scheduler-cov.test.ts`, 3 testes):** `listTaskPlans` embrulha o erro cru do SO de um diretório `plans` 0000 na mensagem estável PT "Não foi possível listar os planos." — sem caminho absoluto nem código cru (JS 36 de `wrapOsError`, ramo com `code`); arquivo de plano com JSON inválido falha fechado com "Plano contém JSON inválido." sem mutar o arquivo (JS 215-216, catch do `JSON.parse`); `assertTaskTransitionAllowed` recusa estruturas impossíveis (plano null/undefined/string, `status` inválido ou não-string, `next_status` null/inválido/numérico) com "Plano inválido para transição de tarefa.", nunca `TypeError` cru (JS 865-866). Cobertura na união direta: 76,51% → 77,39% de linhas (19 → 22 testes).
- **Resíduo honesto (não pinado de propósito, documentado no cabeçalho da suíte):** repasse do erro sem `code` em `wrapOsError` (JS 38 — todo chamador embrulha fs do POSIX, que sempre carrega `code` string); catch do `readFile` em `readPlanFile` (JS 209-210 — o `lstat` já aprovou o arquivo; falhar depois exige trocar/remover entre as duas chamadas); catches do `rename` e `lstat` do stale nos roubos de lock morto/vazio e restauração por divergência de identidade (JS 473-474, 480-481, 483-492, 519-520, 522-528); `open`/`stat` do lock recém-publicado (JS 601-602, 605-614 — substituir/remover entre o `link` e o `open`); guarda de identidade em `buildRevisedTaskPlan` (JS 816-817 — morta por construção: o plano revisado nasce do spread do envelope já validado e só campos editáveis são sobrescritos; defesa em profundidade inalcançável pela API pública). Substituições concorrentes entre duas chamadas de fs sem gancho de sincronia determinístico, mesmo padrão dos resíduos AUTO-25/26/27/29/30. Pin por corrida seria flake, não cobertura.
- **Achados novos:** nenhum fail-open provado — todos os pins confirmam o comportamento fail-closed vigente; nenhuma mensagem nova em `inbox-human.md` nesta frente.
- **Validações:** suíte nova 3/3; união direta 22/22; `npm run check` exit 0 (2688 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo; suíte de rotação do handoff verde dentro do `check`. Rotação mínima verbatim da Frente 170-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Os pins confirmam a recusa fail-closed (erros estáveis PT sem caminho absoluto nem código cru do SO, nenhuma mutação sob JSON inválido, `TypeError` cru nunca exposto). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** AUTO-33 — `test/control-plane-lock-cov.test.ts` + `test/runtime-adapter-cov.test.ts` somente testes (flakes de timing sob carga das suítes `-cov`; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 4).

## Frente 217-AUTO — AUTO-33: flakes de timing sob carga das suítes `-cov` eliminados por sincronia observável, SOMENTE TESTES (GUB-017, C8-INV nº 4) — 2026-12-18

- **Verificação primeiro:** os mecanismos dos três flakes foram provados por leitura do código e por sonda antes de editar. (1) `control-plane-lock-cov` (AUTO-08): os testes de janela mutavam o lock após `delay(400/500)` fixo contado da criação da promessa; sob carga em `npm run check` a partida do `acquire` (realpath/mkdir/tmp+fsync/link/1ª inspeção) estica além do ponto fixo e a mutação caía antes da 1ª inspeção (o link-retry da recuperação sucedia) ou depois da reconferência (o roubo sucedia) — `lock_held` vs `lock_tampered`/sucesso registrados nas Frentes 204/206/209/213-AUTO. (2) `runtime-adapter-cov` (AUTO-18), teste do host padrão: ferramentas falsas `/usr/bin/true` — a escrita do stdin compete com a saída imediata do `true`; sonda desta frente com 300 spawns idênticos ao runner mediu 107 `spawn_error` (EPIPE no stdin) × 193 `completed` sem frame (→ `protocol_error`), ou seja, o desfecho esperado era uma corrida de escalonamento. (3) `runtime-adapter-cov`, teste do lock de mutação adulterado: a sondagem por `existsSync` via o arquivo vazio criado pelo `open(wx)` antes de o dono escrever o JSON; o tamper podia ser sobrescrito pela escrita legítima posterior (primeira abordagem com fd async serial perdeu o ciclo por polling lento demais para a vida do fd — corrigida antes do fechamento). Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhuma asserção, timeout, deadline ou opção temporal de teste afrouxada.
- **Entrega (`test/control-plane-lock-cov.test.ts`):** os quatro testes de janela agora sincronizam pela própria 1ª inspeção — ciclo abertura→fechamento do fd do lock em `/proc/self/fd` (bursts síncronos de 2 ms alternados com yield: o fd não fecha enquanto o loop sonda, e a ausência pós-fechamento cai na janela de graça/reconferência antes da próxima sondagem do acquire) para as duas remoções e para a alteração do lock vazio (nesta, fechar antes de mutar garante o ramo da reconferência, não o da 1ª inspeção); mutar durante a inspeção foi provado errado em sessão (o unlink deixa `nlink 0` no fd aberto e a inspeção classifica `lock_tampered` em vez de `lock_held` — comportamento pinado pela correção). O órfão substituído sincroniza pela 1ª chamada da sonda `isProcessDead` injetada (disparada após a 1ª inspeção completa, antes da reconferência; a escrita do substituto no ato da sonda diverge pelo token na reconferência). Sem `/proc`, os helpers caem para os delays anteriores (400/500 ms) como reserva honesta. **`test/runtime-adapter-cov.test.ts`:** o teste do host padrão aponta as ferramentas falsas para caminhos inexistentes (`missing-bwrap`/`missing-prlimit` na raiz temporária) — o spawn falha `ENOENT` deterministicamente no mesmo ramo `spawn_error` pinado; o teste do lock de mutação adulterado sonda o conteúdo parseável do lock (operação `finish`) em vez da mera existência, sob o mesmo deadline de 10 s. A janela de ~2 s do lock do ledger que ancora o teste segue intacta.
- **Validações:** suítes focadas 45/45 em três execuções e em 12 execuções sob carga (6 cópias paralelas × 2 rodadas, 0 falhas); `npm run check` com 2687/2688 paralelos + 40/40 seriais na 1ª corrida — única falha no flake sob carga da suíte AUTO-24 (`sandbox-runner-cov`, módulo intocado pelo diff; verde isolado 18/18 em três execuções) — e exit 0 (2688+40) na reexecução; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo; suíte de rotação do handoff verde dentro do `check`. Rotação mínima verbatim das Frentes 171-AUTO e 172-AUTO ao archive (docs/34 em 262108 bytes após este registro; teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; nenhum comportamento, autorização ou contrato muda. Nenhum fail-open provado; nenhuma mensagem nova em `inbox-human.md` nesta frente. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e ADR-0053 Fases 2–3 fora do escopo da sprint).
- **Próxima frente exata desta fila:** nenhuma — AUTO-33 era o último item do inventário nº 4; com ele concluído, a reposição C8-INV está encerrada (inventários nº 2, 3 e 4 executados integralmente) e a Camada 8 (C8-00..C8-06, C8-25..C8-45, C8-INV) está completa. Itens futuros exigem nova definição do operador.

## Frente 218-AG — AG-01: convite de enrollment assinado (Ed25519) e prova de posse (GUB-016 Fatia 2b) — 2026-12-22

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-22 (gate GUB-016 Fatia 2b; sem CLI, sem porta, sem rede).
- **Entrega (`src/control-plane-enrollment.ts`, `test/control-plane-enrollment.test.ts`, `test/agent-handoff-rotation.test.ts`):**
  - Convite de enrollment estruturado e congelado (`version: 1`, `worker_id`, `authority_domain`, `allowed_workspaces`, `allowed_runtime_profiles`, `max_concurrent_leases`, `issued_at`, `expires_at` <= 15 min, `nonce`, `approved_by`) assinado por Ed25519 sob o contexto separado `gubern.worker-enrollment.v1:` no esquema do ADR-0040 (`ApproverRegistry`).
  - Verificação fail-closed (`verifyWorkerEnrollmentInvite`): valida forma fechada, limite de TTL (15 min -> `ttl_exceeded`), existência/aprovador/revogação da chave no `ApproverRegistry`, assinatura Ed25519 e janela `[issued_at, expires_at)`.
  - Prova de posse da chave Ed25519 do worker (`signWorkerKeyProof` / `verifyWorkerKeyProof` sob contexto `gubern.worker-key-proof.v1:` vinculando `worker_id`, `key_id` e `nonce`) e validação completa da submissão (`verifyWorkerEnrollmentSubmission`).
  - Suporte ao sufixo `-AG` na contagem de rótulos de `test/agent-handoff-rotation.test.ts`, mais rotação mínima verbatim das Frentes 173-AUTO, 174-AUTO, 175-AUTO e 175 para `docs/34-agent-handoff-archive.md`.
- **Validações:** suítes focadas `control-plane-enrollment.test.ts` (7/7) e `agent-handoff-rotation.test.ts` (3/3); `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no worktree dedicado.
- **Impacto de segurança/autorização e multi-workspace:** somente módulo novo de verificação criptográfica e validação pura, sem escrita em disco, sem porta/rede, sem `src/cli.ts` e sem leitura de credenciais reais. Separação de domínio (`tenant`/`product_master`/`gubern_owner`) preservada no convite.
- **Próxima frente desta fila:** AG-02 — `WorkerRegistry` por replay do Event Ledger (registro, revogação, rotação e chave por `key_id`).

## Frente 218-AUTO — C9-01: revisão adversarial de `delegation-auto-dispatch.ts` × ADR-0048 (correções mínimas fail-closed) — 2026-12-22

- **Verificação primeiro:** leitura integral do ADR-0048 (§§1–8) e do módulo, da fiação em `cli-governance.ts` (`delegation dispatch`, Etapa 1) e do gancho `delegationAutoDispatch` do `RuntimeBackoffSupervisor` (Etapa 2), do replay `DelegationDispatchLedger`, do `canStart` do `DurableOwnerQuotaGate` (conferência sem reserva) e da idempotência do `appendLedgerEvent` sob lock do ledger. Claims `claim-human` (ativa, Trilha B) e `claim-sprint` relidos antes de editar; `docs/58` e `scripts/owner-runtime-task.mjs` intocados.
- **Achado 1 — CORRIGIDO (fail-open, kill switch):** todos os documentos (ADR-0048 cabeçalho/§7/Consequências, `docs/58` §14, `docs/25`) nomeiam a env do interruptor global como `GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1`, mas o código honrava apenas `GUBERN_DELEGATION_AUTO_DISPATCH_DISABLED` — um operador seguindo a documentação montava um kill switch inerte e a Etapa 2 seguia despachando. Correção mínima: `isGlobalKillSwitchActive` aceita os dois nomes (legado preservado via `DELEGATION_AUTO_DISPATCH_KILL_ENV`; novo `DELEGATION_AUTO_DISPATCH_DOCUMENTED_KILL_ENV`), qualquer um ligado vence, mesma tabela de valores (`1/true/yes/on` com trim/caixa).
- **Achado 2 — CORRIGIDO (fail-open, tetos da mãe):** quando o plano da mãe estava ausente de `planById`, a rechecagem de risco/tempo da mãe (§2) era silenciosamente pulada e a filha despachava. Agora: mãe ausente ⇒ recusa auditada `ceiling_parent_not_found`; risco da mãe inválido ⇒ `ceiling_risk_invalid` embrulhado (antes `riskRank` cru abortava o lote). A filha nasce com `dependencies: []`, então o cenário é alcançável (estado sem o arquivo do plano pai).
- **Achados registrados SEM correção (exigem desenho/decisão; recado `[ABERTA]` em `inbox-human.md`, pois a Trilha B usa o módulo na prova do host):** (a) reivindicação órfã — executor que lança após o evento `agent.delegation_dispatched` deixa a filha `queued` para sempre em replay (nunca reexecuta pelo despacho automático; escape só pelo caminho manual); semântica pinada pela Frente 179, recuperação conforme ADR-0048 §5/docs/37 exige desenho de nova tentativa; (b) Etapa 2 não fiada na CLI — `runtime supervisor start` não passa `delegationAutoDispatch` ao supervisor (direção fail-closed, mais restritivo que o ADR); fiar exige fonte de configuração/executor/quota, decisão humana; (c) o replay do ledger confere proposta/delegação no estado final, não na sequência do evento de despacho, e não valida tetos de `batch_index`/`batch_limit` além de ≥1; (d) Etapa 1 sem limite de lote grava `batch_limit: 10` mesmo despachando mais (auditoria diverge do limite aplicado) e recusas são re-auditadas a cada tick sem deduplicação; (e) `findBlockedDelegationChildrenFromRecords` projeta `reason` do payload sem validar ator/tamanho para `status`/`alerts`.
- **Sem aprovação automática (núcleo são):** elegível só com proposta `delegated` de texto íntegro (digest conferido contra o ledger), `status: queued`, origem `agent:<delegante>` válida no replay, destinatário ativo no mesmo workspace/domínio, patrocinador conferido na Etapa 1, quota do dono aceitando, tetos rechecados e reivindicação idempotente antes do executor — nenhum caminho aprova proposta pendente nem portão L3/L4.
- **Validações:** testes novos falharam antes da correção (kill documentado `false`; filha despachada com plano pai removido) e passam depois; focados `delegation-auto-dispatch` + `-cov` 20/20, vizinho `runtime-backoff-supervisor` 13 pass + 1 skip; `npm run check` 2690/2691 paralelos + 39/40 seriais (1 skip de probe) — única falha no flake sob carga conhecido AUTO-24 (`sandbox-runner-cov`, módulo intocado, verde isolado 18/18); `validate-blueprint.sh` verde. Rotação verbatim das Frentes 173-AUTO, 174-AUTO e 175-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** as duas correções só estreitam o comportamento (uma env adicional reconhecida pelo kill switch; uma recusa a mais quando o estado conferido está ausente); nenhum caminho é afrouxado, nenhuma autorização, quota ou workspace muda. Este módulo é usado pela prova da Trilha B no host do dono — correções mínimas e recado `[ABERTA]` deixado conforme a regra de coordenação. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-02 — rotação do cofre (`src/file-secret-vault.ts` + `gubern vault rotate`) × ADR-0050 (somente cofres temporários dos testes; nunca o cofre real).

## Frente 219-AG — AG-02: WorkerRegistry por replay do Event Ledger (GUB-016 Fatia 2b) — 2026-12-22

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-22 (gate GUB-016 Fatia 2b; sem CLI, sem porta, sem rede).
- **Entrega (`src/control-plane-worker-registry.ts`, `test/control-plane-worker-registry.test.ts`):**
  - `WorkerRegistry` derivado por replay do Event Ledger verificado (`worker.enrolled`, `worker.revoked`, `worker.key_rotated`), com `sync()` idempotente, consulta de chave por `key_id` (`getWorkerKey` / `getActiveKey`), guarda opcional de lock ADR-0052 (`processLock`) e listeners de revogação (`onRevoked`).
  - Enrollment grava primeiro no ledger e aplica via replay; eventos `worker.enrolled` forjados, sem assinatura válida de aprovador, expirados, com chave de aprovador revogada, prova de posse inválida ou `nonce` repetido são rejeitados no replay (`rejections`) e nunca entram no estado ativo (cobre A1).
  - Revogação é terminal (marca o worker e todas as suas chaves como `revoked`, propaga via `sync()` para listeners e recusa revogações forjadas por `actor.type: agent`).
  - Rotação de chave exige assinatura Ed25519 da chave ativa atual sob `gubern.worker-key-rotation.v1:` + prova de posse da nova chave + `rotation_nonce` único, aposentando a chave anterior (`rotated`) sem permitir reuso de `key_id` ou rotação após revogação.
  - Ledger adulterado falha fechado em `open()`/`sync()` (F12).
- **Validações:** suítes focadas `control-plane-worker-registry.test.ts` (5/5) + `control-plane-enrollment.test.ts` (7/7) + `agent-handoff-rotation.test.ts` (3/3); `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes.
- **Impacto de segurança/autorização e multi-workspace:** somente módulo novo de registro de workers sobre o Event Ledger local; sem `src/cli.ts`, sem porta/rede, sem credenciais reais.
- **Próxima frente desta fila:** AG-03 — verificação de requisição assinada do worker (`nonce` único, janela de tempo ±120 s, chave revogada/rotacionada recusada).
## Frente 219-AUTO — C9-02: revisão adversarial da rotação do cofre × ADR-0050 (correção mínima fail-closed) — 2026-12-22

- **Verificação primeiro:** leitura integral do ADR-0050 (§§1–8) e de `rotateMasterKey`/`planRotation`/`withLock`/`decryptWithKey` em `src/file-secret-vault.ts`, do comando `gubern vault rotate` em `src/cli-governance.ts` e das suítes `vault-key-rotation`/`vault-rotate-cli`/`file-secret-vault*`; sonda executada somente sobre cofres temporários em `/tmp` (nunca o cofre real). Claims `claim-human` (ativa) e `claim-sprint` (Antigravity) relidos; nenhum caminho reivindicado tocado (`docs/58`, `scripts/owner-runtime-task.mjs` intocados).
- **Achado 1 — CORRIGIDO (erro cru vazando na decifragem, contrato §4 violado):** `decryptWithKey` construía o decipher e chamava `setAuthTag` fora do `try`; entrada com tag adulterada em tamanho decodificado (≠16 bytes) lançava `TypeError: Invalid authentication tag length` cru (código `ERR_CRYPTO_INVALID_AUTH_TAG`, em `resolve` e no passo 4 da rotação), em vez do `vault_unavailable` estável que o ADR-0050 §4 promete para arquivo adulterado em qualquer janela. Correção mínima: `createDecipheriv`/`setAAD`/`setAuthTag` movidos para dentro do mesmo `try` que embrulha em `SecretVaultError('vault_unavailable')`. Provado por teste vermelho→verde em `test/file-secret-vault-c9-02.test.ts` (2 testes: `resolve` com tag de 1 byte e rotação sobre entrada adulterada recusando sem `vault.key_rotated` e sem recifrar a entrada; terceiro pin: tag de 16 bytes errada já embrulhava).
- **Achado 2 — registrado SEM correção (auditoria × janela de crash):** o evento `vault.key_rotation_started` é emitido depois da escrita de registro da chave nova (§3.3→§3.6); um crash entre a escrita e o evento deixa arquivo `version: 2` misto sem `started`, enfraquecendo a assinatura "started sem rotated = incompleta" do §4 apenas nesse sentido inverso. A recuperação segue idempotente pelo `key_id` registrado no próprio arquivo; mover o evento para antes da escrita só troca a janela (started sem registro). Decisão de desenho, não correção mínima.
- **Achado 3 — registrado FORA DE ESCOPO por ADR expresso (§6, gate GUB-012):** `JSON.parse` cru na lectura do arquivo do cofre (SyntaxError do SO/JS) e erros crus de SO em `write()` seguem como a taxonomia de erro adiada que o ADR-0050 §6 declara não endurecer nesta fatia; a correção do Achado 1 não mistura as duas coisas porque ela alinha a decifragem ao contrato `vault_unavailable` que o próprio §4 já promete.
- **Verificado sem lacuna:** pré-condições puras antes de tocar o disco (chave nova sob todas as recusas de ADR-0046 via `loadVaultKey`, toda entrada referenciando `key_id` ativo registrado) com revalidação sob o lock; lock exclusivo de rotação (`resolve`/`put`/`remove` e segunda rotação recusam de imediato falando o motivo, roubo apenas de PID morto comprovado, `put` em estado misto recusa pedindo concluir a rotação); decifragem escolhida exclusivamente pelo `key_id` da entrada, sem tentativa com a outra chave; recifra entrada a entrada sob escrita atômica com retry idempotente exigindo o mesmo `newKeyId` ativo; aposentadoria por último na escrita final, arquivo da chave antiga nunca apagado/movido pelo programa; buffers de valor/chave zerados; auditoria só com metadados (nenhum valor, chave, IV ou ciphertext em evento); CLI exige `--confirm-rotate yes` antes de abrir o cofre, recusa chave idêntica à atual, e imprime apenas ids públicos e contagens.
- **Resíduo honesto:** a liberação do lock do cofre (`rm` incondicional no `finally` de `withLock`) não confere posse do conteúdo, mesmo padrão dos locks por arquivo do projeto; como o roubo exige PID morto comprovado, a janela residual é a conhecida de substituição externa do arquivo de lock — endurecer exigiria token no payload, fora da correção mínima desta revisão.
- **Validações:** suíte nova `file-secret-vault-c9-02.test.ts` 2/2 (vermelha antes da correção com o TypeError cru); focados `file-secret-vault-c9-02` + `vault-key-rotation` + `vault-rotate-cli` + `file-secret-vault` + `file-secret-vault-cov` + `secret-vault` 29/29; `npm run check` exit 0 (2700 paralelos + 40 seriais, de primeira); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** a única mudança em `src/` só estreita a superfície de erro (TypeError cru de cripto → `vault_unavailable` estável já contratado); nenhum caminho é afrouxado, nenhuma autorização, escopo por workspace/domínio ou contrato de formato muda. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 restante incl. taxonomia de erro do cofre fora do Achado 1, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-03 — `src/durable-connector-grants.ts` sync incremental + checkpoint × ADR-0051/0054 (paridade com o replay completo, checkpoint adulterado).


## Frente 220-AG — AG-03: requisição assinada do worker (GUB-016 Fatia 2b) — 2026-12-22

- **Aprovação:** operador em 2026-12-22 (GUB-016 Fatia 2b; sem CLI/porta/rede).
- **Entrega (`src/control-plane-request-auth.ts`, `test/control-plane-request-auth.test.ts`):** forma canônica Ed25519 (`gubern.worker-request.v1`, `docs/55` §5); `WorkerRequestAuthenticator` fail-closed (limite 1 MiB, janela ±120 s, worker/chave revogada/rotacionada, assinatura, `nonce` único por worker gravado só após assinatura válida em cache limitado); helpers `signWorkerRequest` e cabeçalhos HTTP.
- **Validações:** focados 15/15 + `agent-handoff-rotation` 3/3; `npm run check` exit 0 (2706+40); blueprint e `diff --check` verdes.
- **Impacto:** módulo novo sem rede/CLI/credenciais reais; cobre A2 (`docs/55` §12). Próxima: AG-04 (worker × lease, A3/A9).
## Frente 220-AUTO — C9-03: revisão adversarial do sync incremental + checkpoint de grants × ADR-0051/0054 (correções mínimas fail-closed; 1 achado de desenho registrado) — 2026-12-23

- **Verificação primeiro:** leitura integral do ADR-0051 (Fases 0–2, §2 incremental, §4 limites, questões abertas), do ADR-0054 (§§1–5: formato, hash canônico, regras de carga, gravação) e das 1.234 linhas de `src/durable-connector-grants.ts`, mais as suítes `durable-grants-incremental-sync`, `durable-connector-grants(-cov)`, `connector-grants` e `connector-grant-chaos`. Claims relidos antes de editar: Trilha B (`scripts/owner-runtime-task.mjs`, `docs/58`, `docs/34`) e Antigravity (`src/control-plane-request-auth.ts`, `docs/34`) ativos — nenhum caminho reivindicado tocado; `docs/34` apenas acréscimo da própria seção + rotação verbatim. Sondas executadas somente sobre estados temporários em `/tmp` (nunca estado real).
- **Achado 1 — CORRIGIDO (`revoked_at` não-canônico derrubava `open()` em vez de descartar o checkpoint):** o parser aceitava o trio de revogação com qualquer string em `revoked_at`/`revoked_by`; a verificação criptográfica não olha esses campos e `restoreRevoked` lança `Revogação persistida inválida.` — `tryLoadCheckpoint` não capturava, e `open()` rejeitava, violando o ADR-0054 §1 ("nenhuma leitura falha por checkpoint corrompido") e §4 (descartar + replay completo). Correção mínima: o trio só é aceito com `revoked_at` canônico (`isCanonicalTimestamp`), `revoked_by` no formato de ID e motivo no enum — exatamente os predicados que `restoreRevoked` exige, logo um documento parseado não lança mais na restauração.
- **Achado 2 — CORRIGIDO (registro/prova do checkpoint sem conjunto fechado de campos):** `record` e `proof` interiores não tinham as chaves conferidas (só o invólucro `{record, proof}`), e `issued_at` não era validado; campo extra e `issued_at: "banana"` entravam no estado via spread de `restoreIssued`, divergindo do replay completo. Correção mínima no mesmo parser: chaves exatas de `ConnectorGrantRecord` (23) e de `GrantIssuanceProof` (7), `issued_at` canônico, rejeições com `reason` não-vazia ≤128 e `grant_id` ≤1024, e teto de 4096 grants (espelho de `MAX_GRANTS` do motor) descartando antes de qualquer restauração — com isso as duas únicas vias de falha da restauração (duplicidade já excluída pelo parser; capacidade agora pré-checada sobre loja nova) ficam inalcançáveis e a carga volta a ser tudo-ou-nada. Nenhuma mudança de formato: o escritor legítimo já produz exatamente esse esquema.
- **Achado 3 — REGISTRADO SEM CORREÇÃO, pinado como `[ABERTA]` (desenho; exige emenda ao ADR-0054, gate GUB-012):** remover `revoked_at`/`revoked_by`/`revocation_reason` de um grant revogado no checkpoint e recomputar o `state_sha256` (hash **sem chave**, recalculável por qualquer escritor local) faz o checkpoint ser **aceito** e o grant voltar `active`, enquanto o replay completo do mesmo ledger intacto diz `revoked` — provado por teste vermelho→pinado em `test/durable-connector-grants-c9-03.test.ts` (linha de base íntegra carrega e lê `revoked`; adulterado diverge). A re-verificação Ed25519 do ADR-0054 §4.4 cobre somente a emissão assinada (campos do `issuance_hash`), não o estado de revogação, que é posterior e não assinado. Não há correção mínima honesta: provar a negativa ("não houve revogação no prefixo") exige compromisso externo ao arquivo adulterável — ex.: ancorar o hash do estado derivado num evento do próprio ledger no momento da gravação, ou assinar o checkpoint — desenho próprio com aprovação do operador. Recado `[ABERTA]` em `.Codex/coord/inbox-human.md`. Nota de modelo de adversário: quem escreve o checkpoint (dir `0700` do dono) é o mesmo principal que reescreve o ledger inteiro entre reinícios sem cabeça de confiança externa, limite honesto já declarado no ADR-0054 §4/ADR-0040; o achado diverge da promessa estreita do §1 item 1 do ADR-0054 e do critério de paridade desta frente, sem exceder esse limite.
- **Verificado sem lacuna:** paridade incremental × replay completo (emissões, ruído, rejeições lembradas, revogações) e notificação de invalidação idênticas; cauda verificada por inteiro antes de aplicar (lote atômico, cursor só avança após aplicar), registro parcial na EOF com a mesma semântica do replay (falha fechado sem avançar cursor); âncora relida a cada `sync()` (reescrita de mesmo tamanho detectada), identidade dev/ino/tamanho/modo/`nlink` conferidas, teto de 16 MiB nos dois caminhos; divergência de prefixo no replay completo falha fechado contra `#headHash`; checkpoint com permissões/symlink/tamanho/`state_sha256`/`registry_fingerprint` divergentes, grant forjado sem Ed25519 válido, janela de aprovação e autoemissão conferidos antes de restaurar; expiração derivada do relógio na consulta (checkpoint não congela validade); checkpoint só gravado após avanço + notificação, publicação atômica (`wx`+fsync+rename+fsync do diretório), nunca sobrescreve checkpoint de sequência maior (corrida residual entre peek e rename reconhecida pelo ADR-0054 §5, com âncora antiga ainda válida), falha de gravação é best-effort e não derruba o `sync()` aplicado.
- **Resíduos honestos (sem correção nesta frente):** (a) a âncora do checkpoint/incremental confere sequência + `record_hash` da própria linha, não o `previous_hash` contra o predecessor real — reescrita do histórico preservando a linha âncora byte a byte escapa à detecção incremental (o replay completo detecta na reconferência da cadeia); sem efeito no estado de um processo vivo, cuja cauda continua encadeada pela âncora; (b) `readFile` do checkpoint após o `stat` não relimita tamanho se o arquivo crescer entre as duas chamadas (adulterador local; o parser rejeita forma inválida, mas a alocação já ocorreu) — mesmo padrão no `peek`; (c) `issued_at` e demais campos fora do `issuance_hash` não têm vínculo criptográfico nem no replay (vêm do payload do evento) — paridade mantida, honestidade depende da cadeia do ledger.
- **Validações:** suíte nova `durable-connector-grants-c9-03.test.ts` 4/4 (os achados 1 e 2 vermelhos antes da correção: `open()` lançava `Revogação persistida inválida.`; campo extra/`issued_at` lixo aceitos com `checkpoint_discards=0`; o achado 3 pinado como `[ABERTA]`); focados `durable-connector-grants-c9-03` + `durable-connector-grants` + `-cov` + `durable-grants-incremental-sync` + `connector-grants` + `connector-grant-chaos` 60/60; rotação do handoff 3/3; `npm run check` exit 0 de primeira (2709 paralelos + 37/40 seriais com 3 skips de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação verbatim das Frentes 176 e 177-AUTO ao archive (docs/34 em 255363 bytes).
- **Impacto de segurança/autorização e multi-workspace:** as duas correções só estreitam a aceitação do checkpoint (documentos fora do esquema estrito agora descartam para o replay completo, que é a fonte da verdade); nenhum caminho de emissão, revogação, assinatura ou decisão é afrouxado, nenhum formato de arquivo muda, nenhum escritor novo. O achado 3 fica registrado e pinado, não corrigido por exigir desenho/aprovação (gate GUB-012). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-04 — `src/control-plane-lock.ts` × ADR-0052 (roubo só de PID morto, posse na liberação, nenhuma porta).

## Trilha B — ADR-0048 Etapa 1 no host de dono (2026-12-22)

- **Entrega:** branch `feat/human-dispatch-owner`. `scripts/owner-runtime-task.mjs dispatch` chama
  `gubern delegation dispatch <task> --as <dono> --profile <runner>` com o `OwnerRuntimeExecutionHost`
  injetado (mesma quota e mesma recusa fora de `gubern_owner` de `run`/`retry`); docs/58 §14.
- **Por quê:** a Etapa 2 da ADR-0048 exige a Etapa 1 provada em uso real; no VPS o runtime de
  assinatura só entra pelo script.
- **Validações:** `npm run check` verde (2688 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Próxima frente:** prova real da Etapa 1 no firmvs (exige aprovação do dono).


## Frente 221-AG — AG-04: worker × lease (GUB-016 Fatia 2b) — 2026-12-23
- **Aprovação:** operador 2026-12-22 (sem CLI/porta/rede).
- **Entrega:** `src/control-plane-worker-leases.ts` + aditivos `listActive`/`findByLeaseId`/`expireWorkerLeases` em `src/control-plane-leases.ts` + `test/control-plane-worker-leases.test.ts` (A3/A9/F8/F9).
- **Checks:** focados 44/44, `npm run check`, blueprint, `diff --check`. Próx: AG-05.

## Frente 221-AUTO — C9-04: revisão adversarial do lock de processo do CP × ADR-0052 (correções mínimas fail-closed) — 2026-12-23

- **Verificação primeiro:** leitura integral do ADR-0052 (Decisão §§1–5, Recuperação, Fases 1–3) e das 734 linhas de `src/control-plane-lock.ts`, das suítes `control-plane-lock`/`control-plane-lock-cov` e dos consumidores (`control-plane-leases.ts`, `control-plane-events.ts`, `control-plane-worker-registry.ts`: `assertHeldFor` na abertura e `assertHeld` síncrono nas operações). Claims relidos antes de editar: Trilha B ativa (`scripts/owner-runtime-task.mjs`, `docs/58`, `docs/34`) e Antigravity AG-04 ativa (`src/control-plane-leases.ts`, `src/control-plane-worker-leases.ts` ainda não mergeada, `docs/34`) — nenhum caminho reivindicado tocado; `docs/34` apenas acréscimo da própria seção + rotação verbatim. Nenhuma porta/rede: o módulo não importa `net`/`http` (grep limpo, conforme o gate da Fatia 3).
- **Achado 1 — CORRIGIDO (erro cru vazando + prova de morte frouxa):** a sonda injetável `isProcessDead` era chamada sem proteção: sonda que lançava fazia o erro cru escapar de `acquire()` no meio do roubo, e sonda retornando truthy não-booleano (ex.: `1`) era aceita como prova de morte, roubando o lock de um dono potencialmente vivo — violação direta do ADR-0052 §3 ("roubar somente se `kill(pid, 0)` lança `ESRCH`"). Correção mínima: `#probeDead` embrulha a sonda — exceção vira "dono vivo" e somente o literal `true` prova morte; os três pontos de chamada (dupla inspeção do roubo e limpeza da guarda) passam por ela.
- **Achado 2 — CORRIGIDO (erro cru do relógio injetado):** `acquired_at` era montado com `new Date(this.#now()).toISOString()` sem validar a sonda de relógio: `now()` retornando `NaN`/data inválida vazava `RangeError` cru de `acquire()`, e `now`/`isProcessDead` não-função só explodiriam como `TypeError` cru no uso. Correção mínima: o construtor recusa opções não-função com `invalid_state_directory` (mesmo código das demais opções inválidas) e `acquire()` valida o instante (finito e data válida) antes de publicar qualquer lock.
- **Achado 3 — CORRIGIDO (corrida na limpeza da guarda de roubo):** `acquireStealGuard` lia a guarda de um PID morto e a removia por `rename` sem conferir a identidade lida: um concorrente que recriasse a guarda entre a leitura e o rename tinha a guarda **viva** movida para o nome `.dead` e apagada, e o perdedor seguia acreditando deter a serialização do roubo (duas posses da guarda; o roubo do lock alheio de vencedor ficava contido pela reconferência dev/ino em `renameVerifiedAndPublish`, mas a exclusão mútua do roubo estava quebrada). Correção mínima no mesmo esqueleto já usado para o lock: `lstat` da guarda antes da leitura, conferência de `dev`/`ino` no arquivo movido; divergindo, restaura com `link` (nunca sobrescreve), remove só o link extra e recusa o roubo (`lock_held`). A liberação da guarda no `finally` também passou a conferir a identidade publicada antes do `rm`.
- **Verificado sem lacuna:** publicação completa via `link(tmp, lock)` (nunca nasce vazio; temporário `wx`+fsync+`0600`), contenção recusa seca sem enfileirar e sem roubar de PID vivo em nenhuma das duas inspeções (PID reutilizado bloqueia sempre, testado), roubo de órfão só com `ESRCH` nas duas inspeções com identidade idêntica + `rename` verificado + restauração do órfão se a publicação falha, lock vazio estável só após graça + reconferência, adulterações (symlink, permissão ampla, `nlink>1` persistente, payload malformado, diretório `control-plane` inválido) fail-closed sem mutação, segunda instância no mesmo processo recusada (PID próprio vivo), `openControlPlaneCore` adquire o lock antes de abrir leases/journal/cunhar epoch e libera em caso de falha, liberação confere `dev`/`ino`/`token`/`pid` antes de remover. Provado por suíte nova `test/control-plane-lock-c9-04.test.ts` (5 testes, todos vermelhos antes da correção: erro cru da sonda, roubo com sonda `1`, `RangeError` do relógio, ausência de recusa do construtor e guarda viva deletada no cenário do concorrente simulado por `renameSync` dentro da sonda).
- **Resíduos honestos (sem correção nesta frente):** (a) a liberação confere posse por inspeção seguida de `rm` não-atômico — substituição externa do arquivo entre as duas chamadas ainda é a janela residual conhecida dos locks por arquivo do projeto (mesmo padrão registrado na C9-02 para o cofre; fechar exige desenho próprio); (b) falha de escrita/sync da guarda recém-criada deixa arquivo vazio permanente — futuros roubos recusam `lock_held` sem limpar (fail-closed, disponibilidade; remoção manual do resíduo pelo operador); (c) `release()` durante `acquiring` é no-op e a aquisição em curso conclui normalmente (nenhum fluxo atual chama `release()` nesse estado).
- **Validações:** suíte nova 5/5 (vermelha antes da correção); focados `control-plane-lock-c9-04` + `control-plane-lock` + `control-plane-lock-cov` + `control-plane-leases` + `control-plane-events` + `control-plane-worker-registry` + `agent-handoff-rotation` 55/55; `npm run check` exit 0 (cadeia completa até a fase serial: 38 pass + 2 skips honestos de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação verbatim da Frente 178-AUTO ao archive (docs/34 em 259361 bytes).
- **Impacto de segurança/autorização e multi-workspace:** as correções só estreitam o comportamento (sonda que falha/não prova morte recusa o roubo; relógio inválido recusa a subida; guarda alheia nunca é removida); nenhum caminho é afrouxado, nenhuma semântica de lease/journal/epoch muda, nenhuma porta é aberta. Módulo sob o gate GUB-016 (Fases 1–2 aprovadas; servidor HTTP da Fatia 3 segue fora). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016 restante incl. Fatia 3/servidor, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-05 — `src/local-record-transaction.ts` + `src/task-transition-transaction.ts` × ADR-0049 (crash em cada janela, quarentena, retenção).

## Frente 222-AG — AG-05: caos/matriz A1, A2, A3, A9 e docs/55 atualizado (GUB-016 Fatia 2b fechada) — 2026-12-23

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-22 (gate GUB-016 Fatia 2b; sem CLI, sem porta, sem rede).
- **Entrega (`test/control-plane-fatia2b-chaos.test.ts`, `docs/55-remote-control-plane-design.md`, `scripts/validate-blueprint.sh`):** suíte integrada de caos cobrindo A1/F12 (reuso de assinatura cross-context, storm de enrollment concorrente, linha do tempo de revogação de aprovador, injeções forjadas e truncamento do ledger), A2/F7 (rotação, janela ±120 s, replay em múltiplos offsets e entradas hostis), A3/F9 (matriz 3×3 de domínios e corrida competitiva multi-worker sem revelar lease alheio) e A9/F8 (expiração imediata de leases na revogação + reinício do CP com `fence` crescente); `docs/55` §10/§12 e `validate-blueprint.sh` atualizados.
- **Validações:** suítes `control-plane-*` 48/48 + `agent-handoff-rotation` 3/3; `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check`.
- **Impacto:** somente testes e documentação; Fatia 2b completa sem CLI/porta/rede. Próxima: AG-06 (ADR da Fatia 3 em loopback com `node:http`).

## Frente 222-AUTO — C9-05: revisão adversarial do journal de intenção e da transação plano+ledger × ADR-0049 (correções mínimas fail-closed) — 2026-12-23

- **Verificação primeiro:** leitura integral do ADR-0049 (§§2–5, tabela de recuperação do §4, implementação C8-01..C8-06), de `src/local-record-transaction.ts` (769 linhas) e `src/task-transition-transaction.ts` (703), e das suítes `local-record-transaction(-cov)`, `task-transition-transaction(-cov)`, `task-transition-recovery`, `transaction-journal-quarantine`, `transaction-retention`, `transaction-chaos`. Claims relidos: Trilha B ativa (`docs/58`) e Antigravity AG-05 ativa (`src/control-plane-worker-registry.ts`, `test/control-plane-fatia2b-chaos.test.ts`, `docs/55`, `scripts/validate-blueprint.sh`, `docs/34`) — nenhum caminho reivindicado tocado; `docs/34` apenas acréscimo da própria seção + rotação verbatim. Sondas somente sobre estados temporários em `/tmp`.
- **Achado 1 — CORRIGIDO (corrida nas reescritas terminais pela API pública):** `rewriteIntentState` lia o journal `prepared`, validava e renomeava por cima sem revalidar: `commit` × `abort` e `commit` × `quarantine` concorrentes (sem os locks tarefa→ledger do chamador, que a API pública não impõe) tiveram **ambas as chamadas fulfilled em 30/30 e 30/30 rodadas**, com o disco guardando estado terminal contraditório — inclusive revertendo `committed` recém-reportado para `aborted`, contra a invariante dos docstrings ("terminal nunca volta"). Correção mínima: claim exclusivo por `tx_id` via `link(tmp, lock)` com token aleatório e retry limitado (200×10 ms, depois erro estável `ocupada por outra reescrita`), re-leitura e re-validação de `prepared` sob o claim, liberação conferindo o token; o mesmo claim serializa a reconferência de `removeTaskTransitionIntentIfUnchanged` antes do unlink. Commits concorrentes idempotentes seguem ambos com sucesso (o segundo relê `committed` sob o claim).
- **Achado 2 — CORRIGIDO (leitura estrita não validava o diretório):** `loadTaskTransitionIntent` lia o arquivo sem conferir `transactions` (a listagem e a publicação conferem): aceitava diretório `0755` e diretório **symlink** apontando para fora do estado. Pior: `removeTaskTransitionIntentIfUnchanged` via diretório symlink **apagou o arquivo externo** e só então errou no `syncDirectory`. Correção mínima: helper `statTransactionsDirectory` (diretório real, não symlink, sem bits de grupo/outros; ausente = `ENOENT` estável como antes) reutilizado por `list` (mesmas mensagens), `load` e `remove`.
- **Verificado sem lacuna:** protocolo §3 (validação pura sem deixar intenção/lock, locks tarefa→ledger sempre nessa ordem, intenção durável antes dos efeitos, sucesso só após o commit), tabela do §4 em cada janela (abort sem nada aplicado, roll-forward re-derivando a imagem `depois` e conferindo `after_hash`, quarentena para qualquer combinação fora da tabela, journal ilegível quarentenado pela C8-04 sem aplicar/apagar), retenção §5 (só terminais conferidos por hash + evento coerente único, janela explícita por chamada, auditoria no ledger antes do unlink, crash auditoria↔unlink idempotente), esquema fechado v1 e derivação de `tx_id` sem coerção, publicação por `link` sem sobrescrita com conflito fail-closed preservando o original.
- **Resíduos honestos (sem correção nesta frente):** (a) crash entre `link(tmp, target)` e `rm(tmp)` do publish deixa o journal válido com `nlink=2`, que a leitura estrita trata como inválido e a recuperação quarentena como corrompido (fail-closed, bytes preservados; endurecer exigiria distinguir hardlink forjado, impossível localmente); (b) crash do dono do claim de reescrita deixa `.tx_id.rewrite-lock` órfão — reescritas seguintes recusam estável até reparo humano (§8.4, fora de escopo); a inspeção somente leitura não nomeia o claim (ele não termina em `.json`); (c) escrita externa não-cooperativa ao arquivo do journal entre conferência e `rename`/`rm` finais segue a janela conhecida dos locks por arquivo do projeto (os chamadores internos detêm tarefa→ledger).
- **Validações:** suíte nova `test/local-record-transaction-c9-05.test.ts` 5/5 (4 vermelhos antes da correção; commits idempotentes concorrentes já verdes, pinados contra regressão do claim); vizinhos `local-record-transaction` + `-cov` + `task-transition-transaction` + `-cov` + `task-transition-recovery` + `transaction-journal-quarantine` + `transaction-retention` + `transaction-chaos` 89/89; `local-records` 8/8; rotação do handoff (Frente 179-AUTO verbatim ao archive) com `agent-handoff-rotation` na suíte completa.
- **Impacto de segurança/autorização e multi-workspace:** as correções só estreitam (reescrita terminal serializada e revalidada; leitura/remoção recusam diretório symlink/amplo); nenhuma autorização, par de transição, formato de journal/ledger ou semântica de recuperação muda; nenhum arquivo novo persistido além do claim transitório removido ao liberar. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-06 — `src/producer-clock.ts` + `producer_id` no bridge/ledger × ADR-0053 Fases 0–1 (nada fingindo verificação).

## Frente 223-AG — AG-06: ADR-0057 Fatia 3 loopback (GUB-016) — 2026-12-23
- **Aprovação:** 2026-12-22 (loopback `127.0.0.1:0`). **Entrega:** `ADR-0057` (`node:http`, lock ADR-0052, rotas §9, spool), `adr/README`, `validate-blueprint.sh`. Próx: AG-07.

## Frente 223-AUTO — C9-06: revisão adversarial de `producer-clock.ts` + `producer_id` no bridge/ledger × ADR-0053 Fases 0–1 (correções mínimas fail-closed) — 2026-12-23

- **Verificação primeiro:** leitura integral do ADR-0053 (Fases 0–1, §§1–5 e rollout), de `src/producer-clock.ts`, das projeções em `src/context-bridge.ts` (`describePublishedClock`, parsers dos três pacotes), de `src/event-ledger.ts` (writer, leitor estrutural, hash/idempotência, `summarizeSourceFreshness`), do espelho no replay de grants (`src/durable-connector-grants.ts`), dos três schemas JSON do bridge em `contracts/` e das suítes `producer-clock`/`producer-identity` e vizinhas. Claims relidos antes de editar: Trilha B ativa (`docs/58`) e Antigravity AG-06 ativa (`docs/adr/ADR-0057*`, `docs/adr/README.md`, `scripts/validate-blueprint.sh`, `docs/34`) — nenhum caminho reivindicado tocado; `docs/34` apenas acréscimo da própria seção + rotação verbatim da Frente 180-AUTO ao archive; `validate-blueprint.sh` apenas executado. Sondas somente sobre o módulo compilado e diretórios temporários.
- **Achado 1 — CORRIGIDO (atribuição fingida na superfície direta):** `producerClassificationFor` projetava `producer_declared` para qualquer valor presente não-`undefined` — sonda provou `null`, `''`, `'BAD ID'`, `42`, `{}`, 65 caracteres todos como declarados, sem nenhuma validação. Correção mínima: valor presente passa por `validateProducerId` (mesmo erro estável `Produtor declarado inválido.`) antes de declarar; os chamadores internos já validavam, logo nenhum caminho legítimo muda.
- **Achado 2 — CORRIGIDO (juízo de relógio dependente do fuso do avaliador):** `classifyDeclaredClock` aceitava qualquer string com `Date.parse` finito — naive sem zona e linguagem natural incluídos; a sonda em `America/Sao_Paulo` mediu o naive `2026-12-18T12:00:30` com desvio de 10830 s (parse no fuso local), ou seja, a mesma declaração recebia desvio e classe distintos em hosts distintos, podendo emitir `clock_ok` sobre um instante que o produtor nunca afirmou. Correção mínima: o instante declarado exige ISO inequívoco — zona explícita `Z`/`±HH:MM` ou date-only (UTC por especificação) — com round-trip de componentes (30 de fevereiro, mês 13, hora 25 e offset impossível recusam com o mesmo `INVALID_CLOCK_INPUT` estável); frações além de milissegundos truncam como no `Date.parse` anterior. O writer e o leitor do ledger seguem com o invariante Frente 83 (parse finito): registro histórico continua legível e verificável; apenas a projeção de frescor/recusa a julgar o que não é inequívoco.
- **Achado 3 — CORRIGIDO (tolerância zero atribuída ao operador sem declaração dele):** `--clock-tolerance-seconds ' '` (espaços) passava pelo parser (`''` já era recusado) e `Number(' ') === 0` convertia o branco em tolerância zero silenciosa. Correção mínima em `clockToleranceOption`: valor só com espaços recusa com a mesma mensagem de faixa inteira já usada para `-1`/`abc`. Literais numéricos alternativos (`0x10`, `1e3`) seguem aceitos como o número inequívoco que o operador escreveu, sob a mesma faixa de inteiros seguros.
- **Verificado sem lacuna:** `producer_verified`/`producer_revoked` não são emitidos por nenhum código (grep limpo fora de comentário e teste que nega a igualdade) — Fase 1 projeta só `producer_declared` × `producer_unverified`, e ausência projeta `producer_id: null` nomeado, nunca preenchido por inferência; `producer_id` inválido recusa no writer, no leitor estrutural (mesmo com hash refeito), nos três parsers do bridge, na projeção direta e no agrupamento do frescor, sem coerção nem erro cru; no ledger o campo é coberto pela hash, exigido na coincidência de idempotência e independente do grupo `source_*` completo-ou-ausente, e o espelho do replay de grants aceita a mesma forma; o frescor agrupa pelo par (produtor, fonte) com desempate canônico independente da ordem; schemas/builders sincronizados no mesmo padrão de 64 caracteres; sem tolerância a classe é `clock_unverified` com o desvio exibido (juízo nunca fingido), passado distante segue `clock_ok` na classe de relógio com a idade governada pelo status, e a coexistência `status=future-dated` (ADR-0019, §5 inalterado) × `clock_ok` sob tolerância foi pinada como desenho, não absorção mútua.
- **Resíduos honestos (sem correção nesta frente):** (a) no `bridge brief`, o `producer_id`/`producer_classification` de topo espelham o pacote de capabilities e, quando capabilities e metrics declaram produtores distintos (ou só metrics declara), o topo subdeclara — nunca superdeclara; os dois produtores estão nomeados em `clock_evaluation.capabilities|metrics` e no texto, e mudar a semântica do topo é decisão de contrato, não correção mínima; (b) registros de ledger gravados por chamadores antigos com `source_observed_at` naive/natural continuam íntegros e verificáveis, mas o frescor agora recusa julgá-los com erro estável até reparo da fonte — troca deliberada de disponibilidade da projeção por não fingir um instante; (c) a linha residual `>>>>>>> a0d5de2` herdada no fim da seção da Frente 222-AUTO foi preservada verbatim (docs/34 é só de acréscimo entre sessões) e registrada aqui para a sessão dona daquela frente.
- **Validações:** suíte nova `test/producer-clock-c9-06.test.ts` 6/6, vermelha antes das correções nos três achados (classificação direta, instantes ambíguos aceitos, tolerância em branco seguindo para o erro de configuração) e verde depois, repetida sob `TZ=UTC`, `America/Sao_Paulo`, `America/New_York` e `Pacific/Kiritimati` (juízo independente de fuso); vizinhos 44/44 + 95/95 + 38/38 (producer/bridge/ledger/alerts/briefing/org-view/cli-cov/grants e caos correspondentes); `npm run check` exit 0 (cadeia completa até a fase serial: 37 pass + 3 skips honestos de probe); `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes. Rotação verbatim das Frentes 180-AUTO e 181-AUTO ao archive.
- **Impacto de segurança/autorização e multi-workspace:** as três correções só estreitam (produtor presente inválido jamais vira declarado; instante ambíguo jamais recebe juízo; tolerância em branco jamais vira zero); nenhuma autorização, grant, formato gravado ou semântica de frescor muda, e nenhuma verificação é fingida onde a Fase 2 (gate GUB-012/GUB-013) ainda não existe. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-07 — `src/executive-briefing.ts` × ADR-0055 (todo número com fonte e timestamp, nada inventado com ledger vazio/corrompido).


## Frente 224-AG — AG-07: servidor HTTP loopback 127.0.0.1:0 com lock ADR-0052 (GUB-016 Fatia 3) — 2026-12-23

- **Aprovação:** operador em 2026-12-22 (GUB-016 Fatia 3, somente loopback).
- **Entrega (`src/control-plane-http-server.ts`, `test/control-plane-http-server.test.ts`):** `ControlPlaneHttpServer` sobre `node:http` aceitando apenas `127.0.0.1` com porta efêmera `0` (`loopback_only`), condicionado à posse do `ControlPlaneProcessLock` ADR-0052 (`lock_required`), checagem de lock a cada requisição (`503 lock_lost`), leitura de corpo em fluxo <= 1 MiB (`413 body_too_large`) e fechamento gracioso idempotente liberando o lock.
- **Validações:** focados 4/4 + `agent-handoff-rotation` 3/3; `npm run check`, blueprint e `diff --check`. Próx: AG-08 (rotas da API v1).

## Frente 224-AUTO — C9-07: revisão adversarial do briefing executivo × ADR-0055 (correções mínimas fail-closed) — 2026-12-23

- **Verificação primeiro:** leitura integral do ADR-0055 (Decisão §§1–7), de `src/executive-briefing.ts` (377 linhas), das suítes `executive-briefing`/`executive-briefing-chaos`, dos resumos do ledger que o briefing consome (`summarizeEventRecords`/`summarizeSourceFreshness`), do parser de relógio do ADR-0053 (`src/producer-clock.ts`, pós-C9-06) e do comando `briefing` no CLI (alimentado só por `readEventLedger` verificado, `listTaskPlans` validado e `evaluateOperationalAlerts` interno). Claims relidos antes de editar: Trilha B ativa (`docs/58`) e Antigravity AG-07 ativa (`src/control-plane-http-server.ts`, `test/control-plane-http-server.test.ts`, `docs/34`) — nenhum caminho reivindicado tocado; `docs/34` apenas acréscimo da própria seção + rotação verbatim; `validate-blueprint.sh` apenas executado. Sondas somente sobre o módulo compilado com entradas forjadas em memória.
- **Achado 1 — CORRIGIDO (registro forjado virava número):** a pré-validação de `records` conferia só `entry`/`event` objetos; evento vazio ou adulterado projetava `com_observacoes` com `total_events=1`, tipo `invalid`, workspace `unscoped`, `ledger_head_hash` nulo ou presente sobre `recorded_at` lixo e `as_of` emprestado do relógio de avaliação — os resumos do ledger classificam forma inválida tolerantemente para uso legado, e o briefing apresentava o resultado como fato verificado (ADR-0055 §§1–2: só registros verificados; âncora determinística). Correção mínima: todo campo que vira número, rótulo ou `as_of` é conferido na entrada do briefing — `sequence` inteiro seguro ≥1, `record_hash` hex de 64, `event_type` no padrão do writer, `workspace_id` presente no padrão do registry, `recorded_at` sempre presente e inequívoco, par `source_observed_at`/`source_received_at` inequívoco quando presente e `producer_id` no padrão quando presente — falha fechada com o erro estável `Entrada do briefing executivo inválida.`; os invariantes espelham exatamente o leitor verificado, logo o caminho do CLI não muda.
- **Achado 2 — CORRIGIDO (juízo de instante dependente do avaliador):** limites `--since`/`--until`, `created_at` de plano e `recorded_at`/`source_received_at` de registro eram julgados por `Date.parse` finito: linguagem natural (`December 18, 2026`), naive sem zona (interpretado no fuso do host — a sonda mediu `received_age_seconds` divergente do instante afirmado) e componentes impossíveis (30 de fevereiro, hora 25, offset `+99:00`) eram aceitos, com rolagem silenciosa ou desvio dependente do host. Correção mínima: os três pontos passam pelo mesmo `parseUnambiguousInstantMs` da C9-06 (exportado de `src/producer-clock.ts`, semântica idêntica: zona explícita ou date-only UTC + round-trip de componentes), recusando com os erros estáveis existentes de período/planos/entrada; date-only e offset explícito seguem aceitos e pinados.
- **Achado 3 — CORRIGIDO (alerta impossível projetado como fato):** `total_gaps` negativo e `workspace_id` fora do formato do registry (inclusive vazio) passavam pela validação de alertas e eram projetados/agrupados verbatim. Correção mínima: `total_gaps < 0` e workspace presente fora de `/^[a-z0-9][a-z0-9-]{0,62}$/` recusam com `Alertas operacionais inválidos para o briefing executivo.`; idades negativas de fonte futura seguem nomeáveis (pinado desde a C8-36).
- **Verificado sem lacuna:** cada seção nomeia `source`+`as_of` (tarefas e alertas no instante da avaliação; ledger no último `recorded_at` sob o filtro, ou no instante da avaliação somente quando o filtro está vazio — nunca sobre registro sem timestamp válido, agora impossível pela validação); vazio sob o filtro é `sem_observacoes` com zeros nomeados, inclusive com alertas presentes (observação mede ledger+planos, ADR-0055 §4); contadores executivos recomputados da lista projetada allowlist (contadores do relatório ignorados, provado por `total_alerts: 999`/`forjado` na suíte C8); payload de evento e objetivo de plano nunca projetados; determinismo sob permutação e cópias destacadas; ledger corrompido no disco falha fechado no CLI sem stdout nem escrita (suíte chaos, intocada); nenhuma escrita, rede ou credencial — projeção pura sobre listas em memória.
- **Resíduos honestos (sem correção nesta frente):** (a) duplicidade de identidade na superfície direta (dois registros de mesma `sequence`, dois planos de mesmo `task_id`) conta duas vezes — unicidade é garantida pelas fontes do CLI (cadeia verificada do ledger; planos chaveados por arquivo em `listTaskPlans`), e deduplicar inventaria semântica que o ADR-0055 não define; (b) chaves de `counts_by_code` aninhado em alerta são ecoadas do relatório de entrada sem conjunto fechado próprio (os códigos de lacuna nascem no avaliador de auditoria, fora deste módulo) — o contador executivo derivado da lista não usa essas chaves; (c) strings livres de alerta (ex.: `lock_metadata`, `reason`) são projetadas sem teto de tamanho — bounded pelas fontes internas do CLI, não por este módulo.
- **Validações:** suíte nova `test/executive-briefing-c9-07.test.ts` 3/3 (vermelha antes das três correções), repetida sob `TZ=UTC`, `America/Sao_Paulo` e `Pacific/Kiritimati`; vizinhos briefing+chaos+producer-clock+producer-identity 22/22 e event-ledger/alerts/org-view/status/producer-clock-c9-06 35/35; `npm run check` exit 0 (cadeia completa até a fase serial: 37 pass + 3 skips honestos de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo; rotação do handoff 3/3. Rotações verbatim das Frentes 180 e 182-AUTO ao archive (docs/34 abaixo do teto de 262144 bytes com esta seção).
- **Impacto de segurança/autorização e multi-workspace:** as correções só estreitam a superfície direta do briefing (registro/plano/alerta estruturalmente impossível ou instante ambíguo recusam em vez de projetar); o caminho do CLI — ledger verificado, planos validados, alertas internos — recebe exatamente os mesmos números de antes, nenhuma autorização, formato gravado ou semântica de frescor muda, e nenhuma fonte externa, meta ou previsão entra no recorte local do GUB-023. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, ADR-0053 Fases 2–3).
- **Próxima frente exata desta fila:** C9-08 — `src/organization-view.ts` × ADR-0056 (escape de HTML em TODO texto, sem recurso externo, caminho de saída).

## Frente 225-AG — AG-08: rotas da API de workers v1 (GUB-016 Fatia 3) — 2026-12-23

- **Aprovação:** operador em 2026-12-22 (GUB-016 Fatia 3, somente loopback).
- **Entrega (`src/control-plane-api.ts`, `test/control-plane-api.test.ts`):** `createControlPlaneApiHandler` e `startControlPlaneLoopbackApi` sobre `WorkerRegistry`, `ControlPlaneLeaseStore`, `WorkerLeaseDispatcher`, `EventJournal` e `ControlPlaneHttpServer` cobrindo todas as 8 rotas do `docs/55` §9 (`/v1/enroll`, `leases:acquire`, `GET leases/{id}`, `:heartbeat`, `/events` + auditoria tardia `task.runtime.late_events`, `:complete` idempotente + verificação de artefato A10, `:release`, `workers/{id}:rotate-key`), isolamento 404 F9 e rate limit 429.
- **Validações:** focados 6/6 + `agent-handoff-rotation` 3/3; `npm run check`, blueprint, `diff --check`. Próx: AG-09 (cliente de worker + spool durável).
