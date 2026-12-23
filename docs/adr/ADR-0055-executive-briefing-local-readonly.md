# ADR-0055 — Briefing executivo local somente leitura (GUB-023, recorte Camada 8)

- **Status:** Aceita
- **Data:** 2026-12-18
- **Aceite:** 2026-12-18, pelo operador, **somente neste recorte local e somente leitura**
  (Camada 8, C8-31; aprovação registrada no roteiro do sprint autônomo). Metas comerciais,
  previsões, fontes externas e qualquer entrega/agendamento de briefing ficam fora deste
  recorte e seguem `PENDENTE DE APROVAÇÃO HUMANA`.
- **Contexto:** o GUB-023 pede "metas, KPIs, alertas, briefings e análise por projeto/setor"
  com a evidência "resumo executivo com fontes e timestamps" (`docs/11`). Os blocos locais
  já provados para responder sem inventar nada são o Event Ledger verificado
  (`summarizeEventRecords`/`summarizeSourceFreshness`, ADR-0018/0019, docs/31), os planos
  persistidos validados (`listTaskPlans`) e os alertas operacionais compostos
  (`evaluateOperationalAlerts`, GUB-017). O desenho do Office (`docs/03` §Briefings) exige
  "fontes consultadas e horário de atualização" e proíbe "texto gerado sem trilha de
  origem" — inclusive para briefing agendado, que é workflow com destinatários e canais,
  fora deste recorte.
- **Implementação:** autorizada pelo operador para o recorte local somente leitura
  (C8-31..C8-37): projeção pura `buildExecutiveBriefing` em
  `src/executive-briefing.ts`, comando `gubern briefing` somente leitura e suítes
  `test/executive-briefing.test.ts` + `test/executive-briefing-chaos.test.ts`. Nenhuma
  fonte externa, rede, credencial, servidor, porta, envio ou escrita de estado.
- **Extensão — metas locais do operador (2026-12-23, AG-15/AG-16, implementação aprovada
  pelo operador em 2026-12-22):** acréscimo local somente leitura de metas definidas pelo
  operador em arquivo versionado (`version: 1`, `src/executive-goals.ts`) e projeção de
  progresso (`goals_progress`) em `buildExecutiveBriefing`, com `source` e `as_of` em cada
  meta e classificação explícita `"sem observações"` quando a fonte local está vazia.
  Previsões, fontes externas e envio agendado continuam `PENDENTE DE APROVAÇÃO HUMANA`.

## Decisão

1. **Só registros locais verificados.** Os KPIs derivam exclusivamente dos registros do
   Event Ledger já verificados pela cadeia, dos planos persistidos já validados e do
   relatório de alertas operacionais já computado pelos mesmos avaliadores de
   `gubern alerts`. Nenhum número vem de fonte externa, de preço oficial presumido ou de
   texto livre: payload de evento e objetivo de plano nunca são projetados.
2. **Fonte e timestamp em cada número.** Toda seção nomeia `source` e `as_of`: tarefas
   (`task-plans`, instante da avaliação), ledger (`event-ledger`, último `recorded_at`
   sob o filtro ou o instante da avaliação se vazio), alertas executivos
   (`operational-alerts`, instante da avaliação). O bloco `provenance` registra quantos
   registros foram conferidos por fonte e a âncora do ledger (`ledger_head_hash`:
   maior `sequence`, desempate pelo hash — determinística sob permutação).
3. **Alertas executivos são derivados, não confiados.** Os contadores executivos são
   recomputados da lista de alertas projetada (projeção allowlist, ordenação canônica);
   contadores do relatório de entrada são ignorados, e a lista é validada contra o
   conjunto fechado de códigos antes de projetar (superfície direta fail-closed).
4. **Vazio é ausência nomeada.** Sem planos nem eventos sob o filtro, `observation` é
   `sem_observacoes` e as contagens são zero — nunca "fresco", "saudável" ou meta
   presumida. Observação mede as fontes de KPI (ledger + planos); alertas são diagnóstico
   de estado corrente em `evaluated_at` e não são reescritos pelo período.
5. **Relógio futuro é desvio nomeado.** O frescor das fontes reutiliza o par
   declarado × local do ADR-0053 (Fases 0–1): sem tolerância declarada a classe é
   `clock_unverified`; com tolerância explícita do avaliador, `future-dated` nomeia o
   desvio em segundos inteiros e o alerta `source_future_dated` aparece nos alertas
   executivos. Nenhuma tolerância concede frescor nem permissão.
6. **Filtros fail-closed.** `--workspace` exige formato válido e presença no registry;
   `--since`/`--until` exigem timestamps ISO válidos, com janela semiaberta
   `[since, until)` sobre `recorded_at` (ledger) e `created_at` (planos);
   `since == until` é a janela vazia honesta e `since > until` recusa. `--stale-after`
   é obrigatório como em `alerts`/`status` (sem SLA universal presumido).
7. **Somente leitura de ponta a ponta.** O comando usa a assertiva somente leitura sem
   criar estado, não anexa evento, não transiciona tarefa e não escreve arquivo; ledger
   corrompido falha fechado (exit 1, sem stdout) em vez de projetar números parciais.

## Consequências

- O dono passa a ter um resumo executivo local (`gubern briefing [--output json]`) cujos
  números são reproduzíveis a partir do ledger/planos do projeto, cada um com fonte e
  instante — a fatia local do GUB-023. Metas versus realizado, previsões, análise por
  setor com fontes externas, briefing agendado/entregue e qualquer canal de distribuição
  **não** foram implementados e permanecem fora do recorte.
- `producer_unverified`/`producer_declared` do ADR-0053 continuam classificação
  diagnóstica: o briefing não concede permissão de consumo entre workspaces nem prova
  autoria de fonte alguma.

## Documentos afetados

- `docs/59-executive-intelligence-local-readonly.md` (contrato de saída e filtros)
- `docs/03-office-and-context-bridge.md` §Briefings (ponteiro para o recorte local)
- `docs/11-initial-backlog.md` (linha GUB-023) e `docs/25-project-management.md` (Camada 8)
- `src/executive-briefing.ts`, `src/cli.ts` (comando `briefing`)
