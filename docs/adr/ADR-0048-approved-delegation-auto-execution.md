# ADR-0048 — Execução automática das filhas de delegação aprovadas

- **Status:** Implementada (Etapas 1 e 2, §§1–7 — `src/delegation-auto-dispatch.ts`, `gubern delegation dispatch`, gancho opt-in em `RuntimeBackoffSupervisor` e visibilidade em `gubern status`/`gubern alerts`)
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (Camada 8, C8-00); implementação aprovada pelo operador em 2026-12-17 (Frente 179).
- **Contexto:** completa ADR-0045/ADR-0047 (docs/58 §3 e §13). A filha de delegação nasce `queued`
  e agora pode ser despachada em duas etapas opt-in desligadas por padrão — mantendo patrocínio,
  tetos, `DurableOwnerQuotaGate` e aprovação humana exatamente onde estão.
- **Implementação:** implementação aprovada pelo operador em 2026-12-17 (Frente 179, §§1–7):
  `src/delegation-auto-dispatch.ts` (`DelegationAutoDispatcher`, `DelegationDispatchLedger`,
  `delegationDispatchId`, `resolveWorkspaceAutoDispatchPolicy`, `findBlockedDelegationChildrenFromRecords`),
  Etapa 1 na CLI (`gubern delegation dispatch [task] --as <owner> --profile <id> [--workspace <ws>] [--output json]`,
  reusando integralmente o caminho `runtime run` existente), gancho opt-in da Etapa 2 em
  `src/runtime-backoff-supervisor.ts` (desligado por padrão), kill switch global via
  `GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1` ou `config.global_kill_switch`, visibilidade de recusas
  em `src/operational-alerts.ts` (`delegation_dispatch_blocked`) exposta em `gubern status` e
  `gubern alerts`, e suíte ponta-a-ponta offline em `test/delegation-auto-dispatch.test.ts` (apenas
  runtime/worker FAKE, sem chamada de provider real).

## Contexto

A cadeia atual já decide tudo antes da execução: a proposta nasce do agente em execução (§13), o
`DelegationBook` confere hierarquia, risco e orçamento compartilhado (§3) e cria a filha `queued`
atribuída ao subordinado. O que falta é só o último passo — quem inicia a execução — e é justamente
o passo com efeito externo (chama provider/worker). Automatizá-lo sem redesenhar as fronteiras
existentes é o objetivo deste desenho.

## Decisão

### 1. Quem dispara — duas etapas, desligadas por padrão

- **Etapa 1 (comando explícito do operador):** um comando novo despacha filhas elegíveis sob demanda,
  reusando integralmente o caminho `runtime run` atual (mesmo preparo de sessão, mesmo
  `DurableOwnerQuotaGate`, mesmos portões L3/L4). Nenhum laço novo.
- **Etapa 2 (tick do supervisor):** somente depois que a Etapa 1 estiver provada em uso real, o tick
  do supervisor local (`runtime supervisor start`, já single-instance e iniciado pelo operador)
  ganha uma fase de despacho de filhas elegíveis, limitada por lote e pelo kill switch (§7).
  A Etapa 2 nunca liga sozinha: exige desligar o padrão (§7) por configuração explícita do workspace.
- **Ligação no supervisor (2026-12-23):** a fase roda em `runtime supervisor run`, depois do backoff.
  A configuração é `.gubern/delegation-auto-dispatch.yaml` (0600, escrita só pelo operador; modelo em
  `config/delegation-auto-dispatch.example.yaml`), com perfil de runner e limites por workspace.
  Arquivo ausente = desligado; inválido = o supervisor não inicia. O arquivo é relido a cada tick.
  Com algum workspace ligado, o controle de cota do dono é obrigatório (§2): sem ele o supervisor
  recusa iniciar. O tick cria o worktree da filha quando falta, porque não há operador para fazê-lo.

### 2. De qual estado — elegibilidade rechecada no despacho, fail-closed

Uma tarefa só é candidata se, no instante do despacho (não só na criação):

- `status` está `queued` (nunca `draft`, `ready`, `waiting_approval`, `running` ou terminal);
- nasceu de delegação: `requested_by: agent:<delegante>` com evento `agent.delegated` válido no
  replay do ledger, sem `lost_race` nem `request_conflict` posterior;
- a proposta correspondente está resolvida como aplicada — automaticamente (`external_content: none`,
  ADR-0047) ou aprovada pelo dono patrocinador. Proposta pendente, rejeitada ou com texto adulterado
  (`text_tampered`) nunca despacha ninguém;
- o agente destinatário segue ativo, no mesmo workspace e no mesmo domínio de autoridade do
  patrocinador, e o delegante segue conferível no replay (aposentadoria posterior do delegante não
  invalida filha já aprovada — decide-se aqui: vale o estado do replay, não o quadro atual);
- os tetos seguem válidos agora: risco e moeda inalterados, custo estimado ≤ teto por tarefa do
  destinatário, soma das filhas ≤ custo máximo da mãe, tempo ≤ o da mãe e fan-out ≤ 10 por tarefa
  (replay de `agent.delegated` continua decidindo disputas);
- o portão de quota do dono aceita uma nova reserva (reserva recusada ⇒ a filha fica `queued` e o
  despacho é adiado, nunca forçado).

Qualquer divergência = recusa fail-closed: a tarefa permanece `queued`, nada executa e o motivo vai
para a auditoria (§6). Não existe caminho de "despachar mesmo assim" fora do despacho manual atual,
que continua existindo sem mudanças.

### 3. Aprovação humana preservada

- Este desenho **não** muda os modos do ADR-0047: perfil com `external_content: none` aplica sozinho
  dentro dos tetos; qualquer outro perfil continua exigindo `gubern delegation approve` do dono.
  Despacho automático ≠ aprovação automática da proposta.
- Filha que o caminho normal marcaria `waiting_approval` (L3/L4) continua esperando aprovação
  interativa (ADR-0043); o despacho automático não aprova nada — no máximo, quando a Etapa 2 estiver
  ativa, inicia a execução de filhas já liberadas por todos os portões.
- Nenhuma delegação nova nasce do despacho: não há cascata automática de propostas (a filha, ao
  executar, pode propor — §13 — mas isso é a execução dela, não o despacho).

### 4. Tetos e orçamento

- Os tetos são rechecados no despacho (§2) por cima dos tetos de criação, porque quadro, quota e
  ledger mudam entre criar e despachar.
- Limite adicional proposto para a Etapa 2: no máximo **N** despachos automáticos por tick e **M**
  filhas em execução automática simultâneas por workspace (valores de configuração do workspace,
  com padrão conservador; valores exatos são decisão da frente de implementação, não deste ADR).
- Falha de execução da filha segue as regras vigentes (retry/backoff do supervisor, docs/40–42);
  o despacho automático não concede retries extras nem amplia orçamento.

### 5. Idempotência e recuperação

- O despacho é reivindicado por um evento no ledger (§6) com id determinístico derivado de
  (proposta, tarefa filha): uma segunda tentativa com o mesmo id é replay e não executa de novo —
  mesmo padrão de `prop-<hash>` e do Task ID derivado de (mãe, `request_id`) do §3/§13.
- Crash entre reivindicar e iniciar a sessão usa a recuperação de dispatch existente (docs/37):
  a tarefa volta a ser despachável ou terminal conforme o journal, nunca duplicada em silêncio.
- **Liberação (2026-12-23):** `agent.delegation_dispatch_released` devolve a reivindicação que nunca
  virou sessão. A sessão é gravada antes de qualquer chamada ao host (docs/37 §4.2); sem sessão da
  filha, nada executou. Motivos: `prepare_failed` (o preparo lançou erro) e `orphan_claim`
  (reivindicação sem liberação nem sessão por mais de 10 minutos, como num crash). A tentativa
  seguinte grava nova reivindicação com `attempt` incrementado. Com qualquer sessão existente, mesmo
  falha, segue valendo o replay. O tick tenta até 3 vezes e depois recusa com
  `dispatch_attempts_exhausted`; o dono pode despachar de novo pelo comando da Etapa 1. O replay só
  aceita liberação da reivindicação vigente, feita pelo sistema ou pelo patrocinador do destinatário.
- Reiniciar o supervisor nunca reexecuta filha já `running`/`completed`/`failed`.

### 6. Auditoria no Event Ledger

- Novo evento proposto `agent.delegation_dispatched` (ator: `system` na Etapa 2, operador na
  Etapa 1), guardando só ids, teto de risco/custo conferido e contadores de lote — sem texto livre.
- O replay recusa despacho forjado: ator que não é sistema/operador, tarefa sem delegação válida,
  proposta não aplicada, teto divergente do `agent.delegated` e despacho duplicado para a mesma
  filha. Recusas são auditáveis sem executar nada (mesmo espírito das recusas de segunda ordem
  da C5-2).
- `gubern status`/alertas devem enxergar filhas despacháveis paradas por recusa (fail-closed
  visível, não silencioso).

### 7. Kill switch

- Configuração explícita por workspace, **desligada por padrão**, nos dois sentidos:
  desligar a Etapa 2 volta o supervisor ao comportamento atual (backoff + rotinas) sem migração;
  um interruptor global do processo (flag do supervisor/env) desliga qualquer despacho automático
  mesmo com o workspace ligado.
- Desligar não cancela filhas já `running` (elas seguem o ciclo de vida normal) nem apaga auditoria.

### 8. Falhas

- Toda falha de conferência (§2) é fail-closed e deixa a filha `queued` para o operador — o caminho
  manual atual permanece como escape auditável, sem atalho novo.
- Erro de provider/worker durante a execução não é falha do despacho: vale o tratamento vigente.

## Consequências

- **Autonomia:** no máximo, o passo mecânico "iniciar o que já foi aprovado e conferido" some do
  caminho manual. Quem pode delegar, para quem, com que teto e com que aprovação não muda.
- **Risco novo principal:** volume — filhas aprovadas em lote virando execuções sem um humano no
  meio. Mitigado por desligado-por-padrão, limites por tick/concorrência (§4), rechecagem de tetos
  (§2) e pelo fato de a Etapa 2 exigir prova prévia da Etapa 1.
- **Desligado por padrão preservado:** com a configuração padrão (`workspaces: {}`) ou com o kill
  switch global (`GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1` / `global_kill_switch: true`), o
  comportamento segue exatamente o de ADR-0047 ("nada roda sozinho").
- **Implementado em 2026-12-17 (Frente 179):** §§1–7 entregues e provados offline com runtime FAKE;
  nenhum provider real é chamado fora do caminho `runtime run` existente, nenhuma proposta ou gate
  L3/L4 é aprovado automaticamente.

## Alternativas consideradas

- **Despacho direto no fim da execução da mãe (sem fila):** pula a fila `queued`, a rechecagem no
  despacho e a janela do operador; recusada por concentrar decisão e efeito no mesmo instante.
- **Supervisor genérico de fila (despacha qualquer tarefa `queued`):** transformaria todo o backlog
  em execução automática, incluindo tarefas que hoje esperam despacho humano deliberado; fora de
  escopo. Este desenho cobre só filhas de delegação aprovadas.
- **Manter só o manual:** é o estado atual; fica como comportamento com o kill switch desligado.

## Fora de escopo

- Qualquer mudança nos modos de aplicação do ADR-0047, nos tetos do `DelegationBook` (§3) ou no
  formato de propostas (§13).
- Despacho automático de tarefas que não nasceram de delegação (rotinas já têm seu tick, docs/57;
  tarefas de usuário seguem manuais).
- Control plane remoto (GUB-016), promoção do protocolo `v2`, P8 fora do arranjo provado e qualquer
  chamada nova de provider fora do caminho `runtime run` vigente.
- Aprovação automática de propostas, de aprovações L3/L4 ou de qualquer portão humano existente.

## Documentos afetados

- `docs/58-persistent-agents-and-delegation.md` §3 (delegação), §13 (propostas) e §14 (implementação aprovada pelo operador em 2026-12-17, Frente 179).
- ADR-0045 (agentes persistentes e delegação), ADR-0047 (propostas do agente em execução).
- Docs de runtime citados: 37 (dispatch recovery), 40–42 (retry/backoff/supervisor), 56/ADR-0043
  (aprovação interativa).
