import type { LedgerRecord } from './event-ledger.js';
import type { RuntimeSessionRecord } from './runtime-session.js';
import type { TaskPlan } from './task-scheduler.js';

// Diagnóstico local somente leitura de lacunas legadas auditáveis (GUB-017,
// Frente 52): cruza os artefatos locais já persistidos e validados — planos
// (`listTaskPlans`), Event Ledger já verificado por `readEventLedger` e
// registros de Runtime Session já carregáveis — e relata referências
// pendentes com códigos estáveis. O avaliador é puro: nunca escreve estado,
// nunca retrofabrica evidência nem timestamps e nunca copia payload ou
// objetivo para a saída; identificadores e workspace já persistidos são os
// únicos dados carregados. A validação completa das fontes é responsabilidade
// dos carregadores (cadeia do ledger, grafo de planos e registros de sessão
// falham fechados antes desta comparação); o filtro de workspace, quando
// presente, é aplicado depois dessa validação, sobre as lacunas encontradas.
// Entradas estruturalmente impossíveis (coleção ausente, entrada nula ou
// registro sem evento) falham fechadas com erro estável — nunca erro cru de
// runtime — em vez de descartar silenciosamente uma fonte do diagnóstico;
// valores de campo não-string seguem tratados como ausentes, como antes.

export const PLAN_CREATION_EVENT_TYPE = 'task.plan.created';
export const RUNTIME_SESSION_STARTED_EVENT_TYPE = 'task.runtime.session.started';

export type AuditGapCode =
  | 'plan_missing_creation_event'
  | 'creation_event_without_plan'
  | 'creation_event_workspace_mismatch'
  | 'session_missing_start_event'
  | 'start_event_without_session'
  | 'session_without_plan'
  | 'session_workspace_mismatch';

export interface AuditGap {
  readonly code: AuditGapCode;
  readonly workspace_id?: string;
  readonly task_id?: string;
  readonly session_id?: string;
  // As duas coleções comparadas que evidenciam a lacuna, nesta ordem.
  readonly sources: readonly ('plan' | 'ledger' | 'session')[];
}

export interface AuditGapsReport {
  readonly workspace_filter: string | null;
  readonly plans_checked: number;
  readonly sessions_checked: number;
  readonly events_checked: number;
  readonly total_gaps: number;
  readonly counts_by_code: Readonly<Record<string, number>>;
  readonly counts_by_workspace: Readonly<Record<string, number>>;
  readonly gaps: readonly AuditGap[];
  readonly read_only: true;
  readonly evidence_backfilled: false;
}

export interface AuditGapsInput {
  readonly plans: readonly TaskPlan[];
  readonly records: readonly LedgerRecord[];
  readonly sessions: readonly RuntimeSessionRecord[];
  readonly workspaceId?: string;
}

const AUDITED_SESSION_SCHEMA_VERSION = 2;

const INVALID_AUDIT_GAPS_INPUT = 'Entradas inválidas para o diagnóstico de lacunas de auditoria.';

function assertObjectEntry(value: unknown): void {
  if (typeof value !== 'object' || value === null) throw new Error(INVALID_AUDIT_GAPS_INPUT);
}

function payloadString(record: LedgerRecord, key: string): string | undefined {
  const payload: unknown = record.event.payload;
  if (typeof payload !== 'object' || payload === null) return undefined;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function eventString(record: LedgerRecord, key: 'correlation_id' | 'workspace_id'): string | undefined {
  const value = record.event[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function compareGaps(left: AuditGap, right: AuditGap): number {
  const keys: readonly ((gap: AuditGap) => string)[] = [
    (gap) => gap.code,
    (gap) => gap.workspace_id ?? '',
    (gap) => gap.task_id ?? '',
    (gap) => gap.session_id ?? '',
  ];
  for (const key of keys) {
    const a = key(left);
    const b = key(right);
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

function countBy(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sorted: Record<string, number> = {};
  for (const key of [...counts.keys()].sort()) sorted[key] = counts.get(key)!;
  return sorted;
}

export function evaluateAuditGaps(input: AuditGapsInput): AuditGapsReport {
  if (typeof input !== 'object' || input === null
    || !Array.isArray(input.plans) || !Array.isArray(input.records) || !Array.isArray(input.sessions)) {
    throw new Error(INVALID_AUDIT_GAPS_INPUT);
  }
  for (const plan of input.plans) assertObjectEntry(plan);
  for (const session of input.sessions) assertObjectEntry(session);
  for (const record of input.records) {
    assertObjectEntry(record);
    assertObjectEntry((record as LedgerRecord).event);
  }

  const plansByTaskId = new Map<string, TaskPlan>();
  for (const plan of input.plans) {
    if (!plansByTaskId.has(plan.task_id)) plansByTaskId.set(plan.task_id, plan);
  }
  const sessionsById = new Map<string, RuntimeSessionRecord>();
  for (const session of input.sessions) {
    if (!sessionsById.has(session.session_id)) sessionsById.set(session.session_id, session);
  }

  const creationEvents = input.records.filter(
    (record) => record.event.event_type === PLAN_CREATION_EVENT_TYPE,
  );
  const creationByTaskId = new Map<string, LedgerRecord>();
  for (const record of creationEvents) {
    const taskId = eventString(record, 'correlation_id');
    if (taskId !== undefined && !creationByTaskId.has(taskId)) creationByTaskId.set(taskId, record);
  }

  const startedEvents = input.records.filter(
    (record) => record.event.event_type === RUNTIME_SESSION_STARTED_EVENT_TYPE,
  );
  const startedSessionIds = new Set<string>();
  for (const record of startedEvents) {
    const sessionId = payloadString(record, 'session_id');
    if (sessionId !== undefined) startedSessionIds.add(sessionId);
  }

  const gaps: AuditGap[] = [];

  for (const plan of plansByTaskId.values()) {
    const creation = creationByTaskId.get(plan.task_id);
    if (creation === undefined) {
      gaps.push({
        code: 'plan_missing_creation_event',
        workspace_id: plan.workspace_id,
        task_id: plan.task_id,
        sources: ['plan', 'ledger'],
      });
      continue;
    }
    const creationWorkspace = eventString(creation, 'workspace_id');
    if (creationWorkspace !== undefined && creationWorkspace !== plan.workspace_id) {
      gaps.push({
        code: 'creation_event_workspace_mismatch',
        workspace_id: plan.workspace_id,
        task_id: plan.task_id,
        sources: ['plan', 'ledger'],
      });
    }
  }

  const reportedCreationWithoutPlan = new Set<string>();
  for (const record of creationEvents) {
    const taskId = eventString(record, 'correlation_id');
    if (taskId !== undefined && plansByTaskId.has(taskId)) continue;
    // Criação sem plano correspondente (ou sem vínculo `correlation_id`
    // a um plano): a referência existe só no ledger. Duplicatas do mesmo
    // vínculo são um único achado.
    const dedupeKey = taskId ?? `sequence:${record.sequence}`;
    if (reportedCreationWithoutPlan.has(dedupeKey)) continue;
    reportedCreationWithoutPlan.add(dedupeKey);
    const workspaceId = eventString(record, 'workspace_id');
    gaps.push({
      code: 'creation_event_without_plan',
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
      ...(taskId !== undefined ? { task_id: taskId } : {}),
      sources: ['ledger', 'plan'],
    });
  }

  for (const session of sessionsById.values()) {
    // Sessões v1 não são auditadas no ledger por desenho (ADR-0027): a
    // ausência do evento de início não é lacuna para elas.
    if (session.schema_version >= AUDITED_SESSION_SCHEMA_VERSION
      && !startedSessionIds.has(session.session_id)) {
      gaps.push({
        code: 'session_missing_start_event',
        workspace_id: session.workspace_id,
        task_id: session.task_id,
        session_id: session.session_id,
        sources: ['session', 'ledger'],
      });
    }
    const plan = plansByTaskId.get(session.task_id);
    if (plan === undefined) {
      gaps.push({
        code: 'session_without_plan',
        workspace_id: session.workspace_id,
        task_id: session.task_id,
        session_id: session.session_id,
        sources: ['session', 'plan'],
      });
      continue;
    }
    if (session.workspace_id !== plan.workspace_id) {
      gaps.push({
        code: 'session_workspace_mismatch',
        workspace_id: session.workspace_id,
        task_id: session.task_id,
        session_id: session.session_id,
        sources: ['session', 'plan'],
      });
    }
  }

  const reportedStartWithoutSession = new Set<string>();
  for (const record of startedEvents) {
    const sessionId = payloadString(record, 'session_id');
    if (sessionId !== undefined && sessionsById.has(sessionId)) continue;
    const dedupeKey = sessionId ?? `sequence:${record.sequence}`;
    if (reportedStartWithoutSession.has(dedupeKey)) continue;
    reportedStartWithoutSession.add(dedupeKey);
    const workspaceId = eventString(record, 'workspace_id');
    const taskId = eventString(record, 'correlation_id');
    gaps.push({
      code: 'start_event_without_session',
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
      ...(taskId !== undefined ? { task_id: taskId } : {}),
      ...(sessionId !== undefined ? { session_id: sessionId } : {}),
      sources: ['ledger', 'session'],
    });
  }

  gaps.sort(compareGaps);
  const workspaceFilter = input.workspaceId ?? null;
  const reported = workspaceFilter === null
    ? gaps
    : gaps.filter((gap) => gap.workspace_id === workspaceFilter);

  return {
    workspace_filter: workspaceFilter,
    plans_checked: input.plans.length,
    sessions_checked: input.sessions.length,
    events_checked: input.records.length,
    total_gaps: reported.length,
    counts_by_code: countBy(reported.map((gap) => gap.code)),
    counts_by_workspace: countBy(
      reported.flatMap((gap) => (gap.workspace_id !== undefined ? [gap.workspace_id] : [])),
    ),
    gaps: reported,
    read_only: true,
    evidence_backfilled: false,
  };
}
