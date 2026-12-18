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

## Fora do contrato

Metas versus realizado, previsões, indicadores comerciais de fontes externas,
briefing agendado ou entregue por canal e qualquer escrita/assinatura de
produtor são o restante do GUB-023 e permanecem `PENDENTE DE APROVAÇÃO
HUMANA`. Este comando não cria `.gubern/`, não anexa evento ao ledger, não
transiciona tarefa e não remove lock; ledger corrompido falha fechado sem
stdout parcial.
