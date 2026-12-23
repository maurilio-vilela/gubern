import {
  summarizeEventRecords, summarizeSourceFreshness,
  type LedgerRecord, type SourceFreshnessEntry,
} from './event-ledger.js';
import {
  EXECUTIVE_GOAL_METRIC_SOURCE,
  parseExecutiveGoals,
  type ExecutiveGoalDirection,
  type ExecutiveGoalMetric,
  type ExecutiveGoalsDocument,
} from './executive-goals.js';
import type { OperationalAlert, OperationalAlertsReport } from './operational-alerts.js';
import { parseUnambiguousInstantMs, validateClockToleranceSeconds } from './producer-clock.js';
import { TASK_ENVELOPE_STATUSES, type TaskPlan, type TaskStatus } from './task-scheduler.js';

// GUB-023 recorte local somente leitura (ADR-0055, C8-31..C8-36): projeção
// executiva pura sobre registros locais já verificados — nenhum arquivo é
// lido ou escrito aqui, nenhum evento é anexado e nenhum texto livre de
// plano/payload é projetado. Cada seção nomeia a fonte e o instante da
// avaliação (`as_of`); contagens de alertas são derivadas da lista projetada,
// nunca dos contadores do relatório de entrada. Vazio é `sem_observacoes`,
// nunca saúde inventada. Entrada estruturalmente impossível falha fechada
// com erro estável PT — nunca TypeError cru nem coerção silenciosa.

export interface ExecutiveBriefingInput {
  readonly records: readonly LedgerRecord[];
  readonly plans: readonly TaskPlan[];
  readonly alerts: OperationalAlertsReport;
  readonly now: Date;
  readonly staleAfterSeconds: number;
  readonly clockToleranceSeconds?: number;
  readonly workspaceId?: string;
  readonly since?: string;
  readonly until?: string;
  readonly goals?: ExecutiveGoalsDocument;
  readonly goalsSourcePath?: string;
}

export type ExecutiveGoalProgressStatus = 'met' | 'below_target' | 'above_limit' | 'sem_observacoes';

export interface ExecutiveGoalProgressItem {
  readonly goal_id: string;
  readonly workspace_id: string | null;
  readonly metric: ExecutiveGoalMetric;
  readonly direction: ExecutiveGoalDirection;
  readonly target: number;
  readonly label: string;
  readonly defined_by: string;
  readonly defined_at: string;
  readonly period_start: string | null;
  readonly period_end: string | null;
  readonly source: string;
  readonly as_of: string;
  readonly observed: number | null;
  readonly status: ExecutiveGoalProgressStatus;
  readonly observation: 'com observações' | 'sem observações';
}

export interface ExecutiveGoalsProgressReport {
  readonly source: string;
  readonly as_of: string;
  readonly total: number;
  readonly counts_by_status: Readonly<Record<ExecutiveGoalProgressStatus, number>>;
  readonly items: readonly ExecutiveGoalProgressItem[];
}

export interface ExecutiveAlert {
  readonly code: OperationalAlert['code'];
  readonly workspace_id?: string;
  readonly task_id?: string;
  readonly session_id?: string;
  readonly run_id?: string;
  readonly status?: string;
  readonly started_at?: string;
  readonly age_seconds?: number;
  readonly lock_kind?: string;
  readonly lock_name?: string;
  readonly lock_metadata?: string;
  readonly total_gaps?: number;
  readonly counts_by_code?: Readonly<Record<string, number>>;
  readonly source_system?: string;
  readonly connection_id?: string;
  readonly observed_at?: string;
  readonly received_at?: string;
  readonly observed_age_seconds?: number;
  readonly received_age_seconds?: number;
  readonly source_status?: string;
  readonly reason?: string;
}

export interface ExecutiveBriefingReport {
  readonly id: 'gubern.executive-briefing.v1';
  readonly read_only: true;
  readonly evaluated_at: string;
  readonly workspace_id: string | null;
  readonly period: { readonly since: string | null; readonly until: string | null };
  readonly stale_after_seconds: number;
  readonly clock_tolerance_seconds: number | null;
  readonly observation: 'com_observacoes' | 'sem_observacoes';
  readonly provenance: {
    readonly ledger_events_checked: number;
    readonly ledger_head_hash: string | null;
    readonly task_plans_checked: number;
    readonly alerts_checked: number;
    readonly sources_checked: number;
  };
  readonly tasks: {
    readonly source: 'task-plans';
    readonly as_of: string;
    readonly total: number;
    readonly by_status: Readonly<Record<TaskStatus, number>>;
    readonly by_workspace: readonly {
      readonly workspace_id: string;
      readonly total: number;
      readonly by_status: Readonly<Record<TaskStatus, number>>;
    }[];
  };
  readonly ledger: {
    readonly source: 'event-ledger';
    readonly as_of: string;
    readonly total_events: number;
    readonly first_recorded_at: string | null;
    readonly last_recorded_at: string | null;
    readonly by_event_type: Readonly<Record<string, number>>;
    readonly by_workspace: Readonly<Record<string, number>>;
  };
  readonly freshness: readonly SourceFreshnessEntry[];
  readonly executive_alerts: {
    readonly source: 'operational-alerts';
    readonly as_of: string;
    readonly total: number;
    readonly counts_by_code: Readonly<Record<string, number>>;
    readonly by_workspace: readonly {
      readonly workspace_id: string;
      readonly total: number;
      readonly counts_by_code: Readonly<Record<string, number>>;
    }[];
    readonly alerts: readonly ExecutiveAlert[];
  };
  readonly goals_progress?: ExecutiveGoalsProgressReport;
}

const WORKSPACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const STATUSES = new Set<string>(TASK_ENVELOPE_STATUSES);
const ALERT_CODES = new Set<string>([
  'runtime_session_stale', 'runner_run_stale', 'local_lock_present', 'local_lock_stale',
  'audit_gaps_present', 'source_stale', 'source_future_dated', 'delegation_dispatch_blocked',
]);

const INVALID_INPUT = 'Entrada do briefing executivo inválida.';
const INVALID_PLANS = 'Planos de tarefas inválidos para o briefing executivo.';
const INVALID_ALERTS = 'Alertas operacionais inválidos para o briefing executivo.';
const INVALID_WORKSPACE = 'Filtro de workspace inválido para o briefing executivo.';
const INVALID_PERIOD = 'Filtro de período inválido para o briefing executivo.';
const INVALID_TIME = 'Referência temporal ou limite de frescor inválido.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(message);
}

function assertDenseArray(value: unknown, message: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(message);
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) fail(message);
  }
  return value;
}

function emptyStatusCounts(): Record<TaskStatus, number> {
  const counts = {} as Record<TaskStatus, number>;
  for (const status of TASK_ENVELOPE_STATUSES) counts[status] = 0;
  return counts;
}

function parsePeriodBound(value: unknown): number {
  // C9-07: só ISO inequívoco (zona explícita ou date-only UTC, sem rolagem
  // de componente impossível) — o mesmo instante julgado em qualquer host.
  const ms = parseUnambiguousInstantMs(value);
  if (ms === null) fail(INVALID_PERIOD);
  return ms;
}

function validatePlans(plans: unknown): readonly TaskPlan[] {
  const entries = assertDenseArray(plans, INVALID_PLANS);
  for (const entry of entries) {
    if (!isRecord(entry)
      || typeof entry.task_id !== 'string' || entry.task_id.length === 0
      || typeof entry.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(entry.workspace_id)
      || typeof entry.status !== 'string' || !STATUSES.has(entry.status)
      || parseUnambiguousInstantMs(entry.created_at) === null) {
      fail(INVALID_PLANS);
    }
  }
  return entries as readonly TaskPlan[];
}

const ALERT_STRING_FIELDS = [
  'workspace_id', 'task_id', 'session_id', 'run_id', 'status', 'started_at',
  'lock_kind', 'lock_name', 'lock_metadata', 'source_system', 'connection_id',
  'observed_at', 'received_at', 'source_status', 'reason',
] as const;
const ALERT_NUMBER_FIELDS = [
  'age_seconds', 'observed_age_seconds', 'received_age_seconds', 'total_gaps',
] as const;

function validateAlerts(report: unknown): readonly OperationalAlert[] {
  if (!isRecord(report)) fail(INVALID_ALERTS);
  const entries = assertDenseArray(report.alerts, INVALID_ALERTS);
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry.code !== 'string' || !ALERT_CODES.has(entry.code)) {
      fail(INVALID_ALERTS);
    }
    for (const field of ALERT_STRING_FIELDS) {
      if (entry[field] !== undefined && typeof entry[field] !== 'string') fail(INVALID_ALERTS);
    }
    for (const field of ALERT_NUMBER_FIELDS) {
      if (entry[field] !== undefined
        && (typeof entry[field] !== 'number' || !Number.isSafeInteger(entry[field]))) {
        fail(INVALID_ALERTS);
      }
    }
    // C9-07: contador é contagem (nunca negativo) e workspace projetado é
    // chave de agrupamento — fora do formato do registry, falha fechado.
    if (entry.total_gaps !== undefined && (entry.total_gaps as number) < 0) fail(INVALID_ALERTS);
    if (entry.workspace_id !== undefined && !WORKSPACE_PATTERN.test(entry.workspace_id as string)) {
      fail(INVALID_ALERTS);
    }
    if (entry.counts_by_code !== undefined) {
      if (!isRecord(entry.counts_by_code)) fail(INVALID_ALERTS);
      for (const value of Object.values(entry.counts_by_code)) {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(INVALID_ALERTS);
      }
    }
  }
  return entries as readonly OperationalAlert[];
}

function projectAlert(alert: OperationalAlert): ExecutiveAlert {
  const projected: Record<string, unknown> = { code: alert.code };
  for (const field of ALERT_STRING_FIELDS) {
    const value = alert[field];
    if (value !== undefined) projected[field] = value;
  }
  for (const field of ALERT_NUMBER_FIELDS) {
    const value = alert[field];
    if (value !== undefined) projected[field] = value;
  }
  if (alert.counts_by_code !== undefined) {
    projected.counts_by_code = Object.fromEntries(
      Object.entries(alert.counts_by_code).sort(([a], [b]) => a.localeCompare(b)),
    );
  }
  return projected as unknown as ExecutiveAlert;
}

function compareAlerts(a: ExecutiveAlert, b: ExecutiveAlert): number {
  const key = (alert: ExecutiveAlert): readonly string[] => [
    alert.code, alert.workspace_id ?? '', alert.task_id ?? '', alert.session_id ?? '',
    alert.run_id ?? '', alert.started_at ?? '', alert.source_system ?? '', alert.reason ?? '',
  ];
  const ka = key(a);
  const kb = key(b);
  for (let index = 0; index < ka.length; index += 1) {
    const diff = ka[index]!.localeCompare(kb[index]!);
    if (diff !== 0) return diff;
  }
  return JSON.stringify(a).localeCompare(JSON.stringify(b));
}

function countsByCode(alerts: readonly ExecutiveAlert[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const alert of alerts) counts.set(alert.code, (counts.get(alert.code) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function ledgerHeadHash(records: readonly LedgerRecord[]): string | null {
  let best: { sequence: number; hash: string } | null = null;
  for (const record of records) {
    const sequence: unknown = record.sequence;
    const hash: unknown = record.record_hash;
    if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence)
      || typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash)) continue;
    if (!best || sequence > best.sequence
      || (sequence === best.sequence && hash > best.hash)) {
      best = { sequence, hash };
    }
  }
  return best?.hash ?? null;
}

export function buildExecutiveBriefing(input: ExecutiveBriefingInput): ExecutiveBriefingReport {
  if (!isRecord(input)) fail(INVALID_INPUT);
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())
    || typeof input.staleAfterSeconds !== 'number' || !Number.isSafeInteger(input.staleAfterSeconds)
    || input.staleAfterSeconds < 1 || input.staleAfterSeconds > 31_536_000) {
    fail(INVALID_TIME);
  }
  const clockTolerance = validateClockToleranceSeconds(input.clockToleranceSeconds);
  if (input.workspaceId !== undefined
    && (typeof input.workspaceId !== 'string' || !WORKSPACE_PATTERN.test(input.workspaceId))) {
    fail(INVALID_WORKSPACE);
  }
  const workspaceId = input.workspaceId;
  const sinceMs = input.since === undefined ? null : parsePeriodBound(input.since);
  const untilMs = input.until === undefined ? null : parsePeriodBound(input.until);
  if (sinceMs !== null && untilMs !== null && sinceMs > untilMs) fail(INVALID_PERIOD);
  const inPeriod = (ms: number): boolean =>
    (sinceMs === null || ms >= sinceMs) && (untilMs === null || ms < untilMs);

  const recordEntries = assertDenseArray(input.records, INVALID_INPUT);
  // C9-07: todo campo que vira número, rótulo ou `as_of` na projeção é
  // conferido na entrada — os resumos do ledger classificam forma inválida
  // como 'invalid'/'unscoped' e pulam timestamp/hash inválidos para uso
  // tolerante legado, o que aqui apresentaria contagem e âncora inventadas
  // sobre registro que nunca foi verificado (ADR-0055 §§1–2). Registros do
  // CLI vêm do leitor verificado, cujos invariantes são exatamente estes.
  for (const entry of recordEntries) {
    if (!isRecord(entry) || !isRecord(entry.event)) fail(INVALID_INPUT);
    const event = entry.event;
    if (typeof entry.sequence !== 'number' || !Number.isSafeInteger(entry.sequence) || entry.sequence < 1
      || typeof entry.record_hash !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.record_hash)
      || typeof event.event_type !== 'string'
      || !/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*){1,4}$/.test(event.event_type)
      || (event.workspace_id !== undefined
        && (typeof event.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(event.workspace_id)))
      || parseUnambiguousInstantMs(event.recorded_at) === null) {
      fail(INVALID_INPUT);
    }
    for (const field of ['source_observed_at', 'source_received_at'] as const) {
      if (event[field] !== undefined && parseUnambiguousInstantMs(event[field]) === null) {
        fail(INVALID_INPUT);
      }
    }
    if (event.producer_id !== undefined
      && (typeof event.producer_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(event.producer_id))) {
      fail(INVALID_INPUT);
    }
  }
  const records = recordEntries as readonly LedgerRecord[];
  const plans = validatePlans(input.plans);
  const alerts = validateAlerts(input.alerts);

  const filteredRecords = records.filter((record) => {
    if (workspaceId !== undefined && record.event.workspace_id !== workspaceId) return false;
    if (sinceMs !== null || untilMs !== null) {
      return inPeriod(Date.parse(record.event.recorded_at));
    }
    return true;
  });
  const filteredPlans = plans.filter((plan) => {
    if (workspaceId !== undefined && plan.workspace_id !== workspaceId) return false;
    return inPeriod(Date.parse(plan.created_at));
  });

  const evaluatedAt = input.now.toISOString();
  const ledgerSummary = summarizeEventRecords(filteredRecords, workspaceId);
  const freshness = summarizeSourceFreshness(
    filteredRecords, input.now, input.staleAfterSeconds, workspaceId,
    clockTolerance === null ? undefined : clockTolerance,
  );

  const byStatus = emptyStatusCounts();
  const workspaceBuckets = new Map<string, { total: number; by_status: Record<TaskStatus, number> }>();
  for (const plan of filteredPlans) {
    byStatus[plan.status] += 1;
    const bucket = workspaceBuckets.get(plan.workspace_id)
      ?? { total: 0, by_status: emptyStatusCounts() };
    bucket.total += 1;
    bucket.by_status[plan.status] += 1;
    workspaceBuckets.set(plan.workspace_id, bucket);
  }

  const projectedAlerts = alerts
    .filter((alert) => workspaceId === undefined || alert.workspace_id === workspaceId)
    .map(projectAlert)
    .sort(compareAlerts);
  const alertWorkspaceBuckets = new Map<string, ExecutiveAlert[]>();
  for (const alert of projectedAlerts) {
    const key = alert.workspace_id ?? 'unscoped';
    const bucket = alertWorkspaceBuckets.get(key) ?? [];
    bucket.push(alert);
    alertWorkspaceBuckets.set(key, bucket);
  }

  const goalsDoc = input.goals !== undefined ? parseExecutiveGoals(input.goals) : null;
  if (input.goalsSourcePath !== undefined
    && (typeof input.goalsSourcePath !== 'string' || input.goalsSourcePath.trim().length === 0
      || /[\u0000-\u001f]/.test(input.goalsSourcePath))) {
    fail(INVALID_INPUT);
  }

  let goalsProgress: ExecutiveGoalsProgressReport | undefined;
  if (goalsDoc !== null) {
    const countsByStatus: Record<ExecutiveGoalProgressStatus, number> = {
      met: 0,
      below_target: 0,
      above_limit: 0,
      sem_observacoes: 0,
    };
    const items: ExecutiveGoalProgressItem[] = [];
    const sortedGoals = [...goalsDoc.goals]
      .filter((goal) => workspaceId === undefined || goal.workspace_id === null || goal.workspace_id === workspaceId)
      .sort((a, b) => a.goal_id.localeCompare(b.goal_id));

    for (const goal of sortedGoals) {
      const effectiveWs = goal.workspace_id ?? workspaceId;
      const gStart = goal.period_start !== undefined ? parsePeriodBound(goal.period_start) : null;
      const gEnd = goal.period_end !== undefined ? parsePeriodBound(goal.period_end) : null;
      const inGoalPeriod = (ms: number): boolean =>
        inPeriod(ms) && (gStart === null || ms >= gStart) && (gEnd === null || ms < gEnd);

      const goalRecords = records.filter((record) =>
        (effectiveWs === undefined || record.event.workspace_id === effectiveWs)
        && inGoalPeriod(Date.parse(record.event.recorded_at)));
      const goalPlans = plans.filter((plan) =>
        (effectiveWs === undefined || plan.workspace_id === effectiveWs)
        && inGoalPeriod(Date.parse(plan.created_at)));
      const goalAlerts = projectedAlerts.filter((alert) =>
        effectiveWs === undefined || alert.workspace_id === effectiveWs);
      const goalFreshness = summarizeSourceFreshness(
        goalRecords, input.now, input.staleAfterSeconds, effectiveWs,
        clockTolerance === null ? undefined : clockTolerance,
      );

      let observed: number | null = null;
      let asOf = evaluatedAt;
      if (goal.metric === 'tasks_completed') {
        if (goalPlans.length > 0) {
          observed = goalPlans.filter((plan) => plan.status === 'completed').length;
        }
      } else if (goal.metric === 'tasks_failed_max') {
        if (goalPlans.length > 0) {
          observed = goalPlans.filter((plan) => plan.status === 'failed').length;
        }
      } else if (goal.metric === 'ledger_events_min') {
        if (goalRecords.length > 0) {
          const summary = summarizeEventRecords(goalRecords, effectiveWs);
          observed = summary.total_events;
          asOf = summary.last_recorded_at ?? evaluatedAt;
        }
      } else if (goal.metric === 'alerts_max') {
        if (goalRecords.length > 0 || goalPlans.length > 0 || goalAlerts.length > 0) {
          observed = goalAlerts.length;
        }
      } else if (goal.metric === 'stale_sources_max') {
        if (goalFreshness.length > 0) {
          observed = goalFreshness.filter((entry) => entry.status === 'stale' || entry.status === 'future-dated').length;
        }
      }

      let status: ExecutiveGoalProgressStatus;
      if (observed === null) {
        status = 'sem_observacoes';
      } else if (goal.direction === 'at_least') {
        status = observed >= goal.target ? 'met' : 'below_target';
      } else {
        status = observed <= goal.target ? 'met' : 'above_limit';
      }
      countsByStatus[status] += 1;
      items.push({
        goal_id: goal.goal_id,
        workspace_id: goal.workspace_id,
        metric: goal.metric,
        direction: goal.direction,
        target: goal.target,
        label: goal.label,
        defined_by: goal.defined_by,
        defined_at: goal.defined_at,
        period_start: goal.period_start ?? null,
        period_end: goal.period_end ?? null,
        source: EXECUTIVE_GOAL_METRIC_SOURCE[goal.metric],
        as_of: asOf,
        observed,
        status,
        observation: observed === null ? 'sem observações' : 'com observações',
      });
    }

    goalsProgress = {
      source: input.goalsSourcePath ?? 'local-goals-file',
      as_of: evaluatedAt,
      total: items.length,
      counts_by_status: countsByStatus,
      items,
    };
  }

  return {
    id: 'gubern.executive-briefing.v1',
    read_only: true,
    evaluated_at: evaluatedAt,
    workspace_id: workspaceId ?? null,
    period: { since: input.since ?? null, until: input.until ?? null },
    stale_after_seconds: input.staleAfterSeconds,
    clock_tolerance_seconds: clockTolerance,
    // Observação mede as fontes de KPI (ledger + planos) sob o filtro; os
    // alertas são diagnóstico de estado corrente avaliado em `evaluated_at`
    // e não são reescritos pelo período.
    observation: filteredRecords.length === 0 && filteredPlans.length === 0
      ? 'sem_observacoes' : 'com_observacoes',
    provenance: {
      ledger_events_checked: filteredRecords.length,
      ledger_head_hash: ledgerHeadHash(filteredRecords),
      task_plans_checked: filteredPlans.length,
      alerts_checked: projectedAlerts.length,
      sources_checked: freshness.length,
    },
    tasks: {
      source: 'task-plans',
      as_of: evaluatedAt,
      total: filteredPlans.length,
      by_status: byStatus,
      by_workspace: [...workspaceBuckets.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([workspace_id, bucket]) => ({
          workspace_id, total: bucket.total, by_status: bucket.by_status,
        })),
    },
    ledger: {
      source: 'event-ledger',
      as_of: ledgerSummary.last_recorded_at ?? evaluatedAt,
      total_events: ledgerSummary.total_events,
      first_recorded_at: ledgerSummary.first_recorded_at,
      last_recorded_at: ledgerSummary.last_recorded_at,
      by_event_type: ledgerSummary.by_event_type,
      by_workspace: ledgerSummary.by_workspace,
    },
    freshness,
    executive_alerts: {
      source: 'operational-alerts',
      as_of: evaluatedAt,
      total: projectedAlerts.length,
      counts_by_code: countsByCode(projectedAlerts),
      by_workspace: [...alertWorkspaceBuckets.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([workspace_id, bucket]) => ({
          workspace_id, total: bucket.length, counts_by_code: countsByCode(bucket),
        })),
      alerts: projectedAlerts,
    },
    ...(goalsProgress !== undefined ? { goals_progress: goalsProgress } : {}),
  };
}
