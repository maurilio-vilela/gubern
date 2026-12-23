# 59 — Executive intelligence local somente leitura (GUB-023, recorte)

Este documento fixa o contrato do recorte local e somente leitura do GUB-023
(ADR-0055, Aceita pelo operador em 2026-12-18 só neste recorte): um briefing
executivo derivado **apenas** do Event Ledger verificado, dos planos persistidos
e dos alertas operacionais já compostos pelos avaliadores de `gubern alerts`.
Nada externo é consultado; nenhum estado é criado; nenhum texto livre (payload
de evento, objetivo de plano) é projetado.

## Comando

```bash
gubern briefing --stale-after <segundos> [--workspace <id>] \
  [--since <iso>] [--until <iso>] [--clock-tolerance-seconds <n>] [--output json]
```

- `--stale-after` é obrigatório (inteiro 1..31536000), como em `alerts`/`status`:
  não há SLA universal presumido.
- `--workspace` exige formato válido e presença no registry configurado.
- `--since`/`--until` são timestamps ISO válidos e definem a janela **semiaberta**
  `[since, until)` sobre `recorded_at` dos eventos e `created_at` dos planos.
  `since == until` projeta a janela vazia honesta; `since > until` recusa.
- `--clock-tolerance-seconds` segue a regra do ADR-0053: ausente significa
  `clock_unverified` (o desvio é exibido, o juízo não é fingido); presente é a
  tolerância explícita do avaliador para classificar `future-dated`.
- Valor de `--output` diferente de `json`, opção não prevista ou filtro inválido:
  exit 1, nenhuma saída em stdout e nenhuma escrita — a validação precede a projeção.

## Saída (`gubern.executive-briefing.v1`)

```json
{
  "id": "gubern.executive-briefing.v1",
  "read_only": true,
  "evaluated_at": "<instante da avaliação>",
  "workspace_id": "firmvs | null",
  "period": { "since": null, "until": null },
  "stale_after_seconds": 3600,
  "clock_tolerance_seconds": null,
  "observation": "com_observacoes | sem_observacoes",
  "provenance": {
    "ledger_events_checked": 0,
    "ledger_head_hash": "<sha256 da maior sequence sob o filtro | null>",
    "task_plans_checked": 0,
    "alerts_checked": 0,
    "sources_checked": 0
  },
  "tasks": {
    "source": "task-plans", "as_of": "<evaluated_at>",
    "total": 0,
    "by_status": { "draft": 0, "ready": 0, "queued": 0, "running": 0,
                   "waiting_approval": 0, "completed": 0, "failed": 0, "cancelled": 0 },
    "by_workspace": [ { "workspace_id": "firmvs", "total": 0, "by_status": { "…": 0 } } ]
  },
  "ledger": {
    "source": "event-ledger", "as_of": "<último recorded_at sob o filtro | evaluated_at>",
    "total_events": 0, "first_recorded_at": null, "last_recorded_at": null,
    "by_event_type": {}, "by_workspace": {}
  },
  "freshness": [ "…SourceFreshnessEntry do ADR-0053 (pares declarado×local)…" ],
  "executive_alerts": {
    "source": "operational-alerts", "as_of": "<evaluated_at>",
    "total": 0, "counts_by_code": {}, "by_workspace": [],
    "alerts": [ "projeção allowlist dos OperationalAlert, ordenação canônica" ]
  }
}
```

Regras de leitura:

- Cada seção carrega `source` e `as_of`; nenhum número é exibido sem a fonte
  local de onde derivou e sem o instante contra o qual foi avaliado.
- `observation: "sem_observacoes"` quando não há planos nem eventos sob o
  filtro — contagens zero são ausência nomeada, nunca saúde presumida. Os
  alertas são diagnóstico de estado corrente em `evaluated_at` e não são
  reescritos pelo período (alerta sem `workspace_id` não é atribuído a um
  filtro de workspace).
- Alertas executivos são **derivados** da lista projetada: contadores do
  relatório de entrada são ignorados, e código fora do conjunto fechado de
  `OperationalAlertCode` recusa a projeção na superfície direta.
- Fonte com relógio futuro aparece com `status: "future-dated"`,
  `clock_classification: "future-dated"` (sob tolerância declarada) e o desvio
  em `observed_deviation_seconds` — nomeado, nunca absorvido nem corrigido.
- O formato texto projeta os mesmos valores; sem observações, a linha
  "Sem observações locais sob o filtro informado" substitui qualquer juízo.

## Metas locais do operador (`goals_progress`, AG-15/AG-16)

Com **implementação aprovada pelo operador em 2026-12-22** (GUB-023, metas locais
somente leitura), `src/executive-goals.ts` e `src/executive-briefing.ts` passam a
suportar um arquivo local versionado (`version: 1`, YAML ou JSON dentro da raiz do
projeto, regular, sem symlink, `nlink === 1`, até 64 KiB) onde o próprio operador
declara metas sobre o conjunto fechado de métricas locais verificáveis
(`tasks_completed`, `tasks_failed_max`, `ledger_events_min`, `alerts_max`,
`stale_sources_max`), cada uma com `defined_by`, `defined_at` inequívoco e período
opcional.

Quando o documento de metas é fornecido a `buildExecutiveBriefing`, a saída inclui
o bloco aditivo `goals_progress` com `source`, `as_of`, `counts_by_status` e
`items[]`. Cada item projeta sua própria `source` e `as_of`; quando a fonte local
está vazia no escopo/período da meta, o resultado é sempre `observed: null`,
`status: "sem_observacoes"` e `observation: "sem observações"` — ausência nunca é
convertida em meta batida. Sem arquivo de metas, `goals_progress` é omitido.

## Fora do contrato

Previsões/forecasts, indicadores comerciais de fontes externas, briefing agendado
ou entregue por canal e qualquer escrita de estado continuam fora do contrato e
permanecem `PENDENTE DE APROVAÇÃO HUMANA`. Este comando não cria `.gubern/`, não
anexa evento ao ledger, não transiciona tarefa e não remove lock; ledger corrompido
falha fechado sem stdout parcial.
