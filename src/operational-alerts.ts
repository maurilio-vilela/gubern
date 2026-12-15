import type { AuditGapsReport } from './audit-gaps.js';
import type { SourceFreshnessEntry } from './event-ledger.js';
import type { RecoveryInspection } from './recovery-inspection.js';

// Alertas operacionais locais (GUB-017, Frente 55): composição pura e
// somente leitura sobre diagnósticos locais já existentes — inspeção de
// recuperação (`inspectRecoveryState`), lacunas de auditoria
// (`evaluateAuditGaps`) e frescor de fontes (`summarizeSourceFreshness`).
// O avaliador nunca escreve estado, nunca remove locks, nunca transiciona
// tarefa/sessão e nunca sinaliza processo: toda idade é derivada de
// timestamps já persistidos contra o relógio injetado `now`. Timestamp
// ilegível não gera alerta de stale por idade (o lock continua relatado
// como presente) e nenhum PID é usado para alegar vida. A validação das
// fontes é responsabilidade dos carregadores; qualquer fonte inválida
// falha fechado antes de qualquer alerta ser produzido.

export type OperationalAlertCode =
  | 'runtime_session_stale'
  | 'runner_run_stale'
  | 'local_lock_present'
  | 'local_lock_stale'
  | 'audit_gaps_present'
  | 'source_stale'
  | 'source_future_dated';

export interface OperationalAlert {
  readonly code: OperationalAlertCode;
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
}

export interface OperationalAlertsReport {
  readonly stale_after_seconds: number;
  readonly evaluated_at: string;
  readonly runtime_sessions_checked: number;
  readonly runner_runs_checked: number;
  readonly locks_checked: number;
  readonly audit_gaps_checked: number;
  readonly sources_checked: number;
  readonly total_alerts: number;
  readonly counts_by_code: Readonly<Record<string, number>>;
  readonly alerts: readonly OperationalAlert[];
  readonly read_only: true;
}

export interface OperationalAlertsInput {
  readonly recovery: RecoveryInspection;
  readonly gaps: AuditGapsReport;
  readonly sources: readonly SourceFreshnessEntry[];
  readonly now: Date;
  readonly staleAfterSeconds: number;
}

const RUNTIME_NONTERMINAL = new Set(['starting', 'running', 'waiting']);

function ageSeconds(startedAt: string | undefined, nowMs: number): number | null {
  if (startedAt === undefined) return null;
  const startedMs = Date.parse(startedAt);
  if (!Number.isFinite(startedMs)) return null;
  return Math.floor((nowMs - startedMs) / 1000);
}

function isStale(age: number | null, threshold: number): boolean {
  return age !== null && age > threshold;
}

function compareAlerts(left: OperationalAlert, right: OperationalAlert): number {
  const keys: readonly ((alert: OperationalAlert) => string)[] = [
    (alert) => alert.code,
    (alert) => alert.workspace_id ?? '',
    (alert) => alert.task_id ?? '',
    (alert) => alert.session_id ?? '',
    (alert) => alert.run_id ?? '',
    (alert) => alert.lock_name ?? '',
    (alert) => alert.source_system ?? '',
    (alert) => alert.connection_id ?? '',
  ];
  for (const key of keys) {
    const a = key(left);
    const b = key(right);
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

function countByCode(alerts: readonly OperationalAlert[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const alert of alerts) counts.set(alert.code, (counts.get(alert.code) ?? 0) + 1);
  const sorted: Record<string, number> = {};
  for (const key of [...counts.keys()].sort()) sorted[key] = counts.get(key)!;
  return sorted;
}

export function evaluateOperationalAlerts(input: OperationalAlertsInput): OperationalAlertsReport {
  const { staleAfterSeconds, now } = input;
  if (!Number.isFinite(now.getTime()) || !Number.isSafeInteger(staleAfterSeconds)
    || staleAfterSeconds < 1 || staleAfterSeconds > 31_536_000) {
    throw new Error('Referência temporal ou limite de frescor inválido.');
  }
  const nowMs = now.getTime();
  const alerts: OperationalAlert[] = [];

  for (const session of input.recovery.runtime) {
    if (!RUNTIME_NONTERMINAL.has(session.status)) continue;
    const age = ageSeconds(session.started_at, nowMs);
    if (!isStale(age, staleAfterSeconds)) continue;
    alerts.push({
      code: 'runtime_session_stale',
      workspace_id: session.workspace_id,
      task_id: session.task_id,
      session_id: session.session_id,
      status: session.status,
      started_at: session.started_at,
      age_seconds: age!,
    });
  }

  for (const run of input.recovery.runner) {
    if (run.status !== 'running') continue;
    const age = ageSeconds(run.started_at, nowMs);
    if (!isStale(age, staleAfterSeconds)) continue;
    alerts.push({
      code: 'runner_run_stale',
      workspace_id: run.workspace_id,
      task_id: run.task_id,
      run_id: run.run_id,
      status: run.status,
      started_at: run.started_at,
      age_seconds: age!,
    });
  }

  for (const lock of input.recovery.locks) {
    alerts.push({
      code: 'local_lock_present',
      ...(lock.workspace_id !== undefined ? { workspace_id: lock.workspace_id } : {}),
      ...(lock.task_id !== undefined ? { task_id: lock.task_id } : {}),
      ...(lock.session_id !== undefined ? { session_id: lock.session_id } : {}),
      lock_kind: lock.kind,
      lock_name: lock.name,
      lock_metadata: lock.metadata,
      ...(lock.started_at !== undefined ? { started_at: lock.started_at } : {}),
    });
    const age = ageSeconds(lock.started_at, nowMs);
    if (!isStale(age, staleAfterSeconds)) continue;
    alerts.push({
      code: 'local_lock_stale',
      ...(lock.workspace_id !== undefined ? { workspace_id: lock.workspace_id } : {}),
      ...(lock.task_id !== undefined ? { task_id: lock.task_id } : {}),
      ...(lock.session_id !== undefined ? { session_id: lock.session_id } : {}),
      lock_kind: lock.kind,
      lock_name: lock.name,
      lock_metadata: lock.metadata,
      started_at: lock.started_at!,
      age_seconds: age!,
    });
  }

  if (input.gaps.total_gaps > 0) {
    alerts.push({
      code: 'audit_gaps_present',
      total_gaps: input.gaps.total_gaps,
      counts_by_code: input.gaps.counts_by_code,
    });
  }

  for (const source of input.sources) {
    if (source.status === 'fresh') continue;
    alerts.push({
      code: source.status === 'stale' ? 'source_stale' : 'source_future_dated',
      ...(source.workspace_id !== null ? { workspace_id: source.workspace_id } : {}),
      source_system: source.source_system,
      connection_id: source.connection_id,
      observed_at: source.observed_at,
      received_at: source.received_at,
      observed_age_seconds: source.observed_age_seconds,
      received_age_seconds: source.received_age_seconds,
      source_status: source.status,
    });
  }

  alerts.sort(compareAlerts);

  return {
    stale_after_seconds: staleAfterSeconds,
    evaluated_at: now.toISOString(),
    runtime_sessions_checked: input.recovery.runtime.length,
    runner_runs_checked: input.recovery.runner.length,
    locks_checked: input.recovery.locks.length,
    audit_gaps_checked: input.gaps.total_gaps,
    sources_checked: input.sources.length,
    total_alerts: alerts.length,
    counts_by_code: countByCode(alerts),
    alerts,
    read_only: true,
  };
}
