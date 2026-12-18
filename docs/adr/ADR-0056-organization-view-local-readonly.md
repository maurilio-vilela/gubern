# ADR-0056 — Organization View local somente leitura (GUB-020, recorte Camada 8)

- **Status:** Aceita
- **Data:** 2026-12-18
- **Aceite:** 2026-12-18, pelo operador, **somente neste recorte local e somente leitura**
  (Camada 8, C8-38; aprovação registrada no roteiro do sprint autônomo). UI servida,
  tempo real por rede, multi-projeto remoto e qualquer escrita de estado ficam fora
  deste recorte e seguem `PENDENTE DE APROVAÇÃO HUMANA`.
- **Contexto:** o GUB-020 pede "mapa visual ligado ao event ledger e frescor das fontes"
  com a evidência "UI reflete operação real com drill-down" (`docs/11`), e o desenho do
  Office (`docs/03` §4, ADR-0006) exige uma projeção navegável do ledger com indicação de
  frescor — representação, nunca fonte de verdade. Os blocos locais já provados para
  responder sem inventar nada são o Event Ledger verificado (`summarizeEventRecords`/
  `summarizeSourceFreshness`, ADR-0018/0019, docs/31, par declarado × local do ADR-0053),
  os planos persistidos validados (`listTaskPlans`), o quadro de agentes do ledger
  (`DurableAgentRoster.all`, ADR-0045) e o registry de workspaces (`loadWorkspaces`).
- **Implementação:** autorizada pelo operador para o recorte local somente leitura
  (C8-38..C8-43): projeção pura `buildOrganizationView` + renderer
  `renderOrganizationViewHtml` em `src/organization-view.ts`, comando `gubern org-view`
  somente leitura (o único arquivo escrito é o HTML explicitamente pedido, dentro do
  projeto) e suítes `test/organization-view.test.ts` +
  `test/organization-view-chaos.test.ts`. Nenhuma fonte externa, rede, credencial,
  servidor, porta, script ou escrita de estado.

## Decisão

1. **Só registros locais verificados.** Os nós derivam exclusivamente do registry de
   workspaces configurado, dos planos persistidos validados, do quadro de agentes
   reconstruído do ledger verificado e dos eventos do ledger — contagens e frescor
   recomputados dos registros, nunca de contadores confiados de entrada. Nenhum texto
   livre é projetado: objetivo de plano, persona de agente e payload de evento nunca
   aparecem na projeção nem no HTML.
2. **Hierarquia local honesta.** Uma invocação enxerga exatamente um projeto (a raiz
   invocada), então a cadeia é workspaces (registry ∪ observados nos registros, com
   `origin` nomeada) → `local-invoked` ("Projeto local invocado", fonte
   `invoked-project`) → tarefas/agentes → estado/frescor. Workspace só observado aparece
   com o próprio id como nome e `enabled: null` — nunca promovido a registry nem
   inventado como habilitado.
3. **Fonte e timestamp em cada nó.** Todo nó nomeia `source` e `as_of`: registry
   (`workspace-registry`/`observed-records`), projeto (`invoked-project`), tarefas
   (`task-plans`), agentes (`agent-roster`), ledger e frescor (`event-ledger`, par
   declarado × local do ADR-0053). O bloco `provenance` registra quantos registros foram
   conferidos por fonte e a âncora do ledger (`ledger_head_hash` determinística).
4. **HTML estático autocontido, sem exceção.** O relatório é um único arquivo: nenhum
   `<script>`, nenhuma URL externa, CDN ou recurso referenciado — só HTML/CSS inline.
   Todo texto interpolado é escapado (`&<>"'`), inclusive nomes do registry, e a
   navegação é por âncoras no próprio arquivo (índice → workspace → projeto →
   tarefas/agentes/frescor, com volta ao topo/workspace). Abrir o arquivo não executa
   nada nem contata rede alguma.
5. **Escrita mínima e fronteiriça.** `--output html` exige `--output-file` dentro da raiz
   real do projeto (pai existente, destino ausente ou arquivo regular não-symlink);
   caminho fora, traversal, symlink ou pai inexistente recusa fechado antes da projeção,
   sem criar arquivo nem estado. JSON e texto não escrevem nada.
6. **Vazio é ausência nomeada; futuro é desvio nomeado.** Sem planos, eventos nem agentes
   sob o filtro, `observation` é `sem_observacoes` (nós do registry aparecem zerados;
   nunca "saudável"). Fonte com relógio futuro aparece `future-dated` com o desvio em
   segundos inteiros sob a tolerância explícita do avaliador; sem tolerância, a classe é
   `clock_unverified` (ADR-0053). Nenhuma tolerância concede frescor ou permissão.
7. **Filtros fail-closed.** `--workspace` exige formato válido e presença no registry;
   `--stale-after` é obrigatório como em `alerts`/`status`/`briefing` (sem SLA universal
   presumido); combinações `--output`/`--output-file` inválidas recusam antes de ler.

## Consequências

- O dono passa a ter o mapa organizacional local (`gubern org-view [--output json]` e o
  relatório HTML estático) cujos nós são reproduzíveis a partir dos registros do próprio
  projeto, cada um com fonte e instante — a fatia local do GUB-020. A UI viva servida, o
  drill-down multi-projeto/remoto, estações/conectores como nós de primeira classe e
  qualquer atualização contínua **não** foram implementados e permanecem fora do recorte.
- `producer_unverified`/`producer_declared` do ADR-0053 continuam classificação
  diagnóstica: a Organization View não concede permissão de consumo entre workspaces nem
  prova autoria de fonte alguma.

## Documentos afetados

- `docs/60-organization-view-local-readonly.md` (contrato de saída, HTML e filtros)
- `docs/03-office-and-context-bridge.md` §4 (ponteiro para o recorte local)
- `docs/11-initial-backlog.md` (linha GUB-020) e `docs/25-project-management.md` (Camada 8)
- `src/organization-view.ts`, `src/cli.ts` (comando `org-view`)
