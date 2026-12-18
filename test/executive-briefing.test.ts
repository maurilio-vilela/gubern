import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildExecutiveBriefing, type ExecutiveBriefingInput } from '../src/executive-briefing.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { OperationalAlertsReport } from '../src/operational-alerts.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// C8-31..C8-36 (GUB-023, Camada 8 Bloco 8G): briefing executivo local e
// somente leitura. Cada número carrega fonte e timestamp; ledger vazio é
// "sem observações", nunca zeros inventados como saúde; desvio de relógio
// futuro é nomeado, nunca absorvido; payload/texto livre nunca projeta.

function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read'));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const at = (iso: string): string => iso;
const TASK1 = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const TASK3 = 'task_33333333-3333-4333-8333-333333333333';

function record(sequence: number, overrides: Record<string, unknown> = {}): LedgerRecord {
  const event = {
    event_id: '00000000-0000-4000-8000-000000000001',
    event_type: 'task.created',
    occurred_at: '2026-12-18T10:00:00.000Z',
    recorded_at: '2026-12-18T10:00:00.000Z',
    source: 'gubern-cli',
    workspace_id: 'firmvs',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: { nota: 'nunca-projetar' },
    ...overrides,
  };
  return {
    sequence, previous_hash: sequence === 1 ? null : 'a'.repeat(64),
    record_hash: String(sequence).repeat(64).slice(0, 64), event,
  } as unknown as LedgerRecord;
}

function sourcedRecord(sequence: number, observedAt: string): LedgerRecord {
  return record(sequence, {
    source_system: 'firmvs-erp', source_event_id: 'sync-' + sequence,
    source_observed_at: observedAt, source_received_at: '2026-12-18T11:59:00.000Z',
    connection_id: 'finance-readonly',
  });
}

function plan(task_id: string, workspace_id: string, status: string, created_at: string): TaskPlan {
  return {
    task_id, workspace_id, status, dependencies: [], objective: 'objetivo-secreto-nunca-projetar',
    context_refs: [], constraints: [], acceptance_criteria: ['c'], risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 }, created_at,
  } as unknown as TaskPlan;
}

function alertsReport(alerts: OperationalAlertsReport['alerts'], overrides: Record<string, unknown> = {}): OperationalAlertsReport {
  return {
    stale_after_seconds: 3600, evaluated_at: NOW.toISOString(),
    runtime_sessions_checked: 0, runner_runs_checked: 0, locks_checked: 0,
    audit_gaps_checked: 0, sources_checked: 0, total_alerts: 999,
    counts_by_code: { forjado: 999 }, alerts, read_only: true, ...overrides,
  } as unknown as OperationalAlertsReport;
}

function nominalInput(overrides: Partial<ExecutiveBriefingInput> = {}): ExecutiveBriefingInput {
  return {
    records: [
      record(1),
      record(2, { event_type: 'task.completed', recorded_at: '2026-12-18T11:00:00.000Z' }),
      sourcedRecord(3, '2026-12-18T11:30:00.000Z'),
    ],
    plans: [
      plan(TASK1, 'firmvs', 'completed', '2026-12-18T09:00:00.000Z'),
      plan(TASK2, 'firmvs', 'running', '2026-12-18T09:30:00.000Z'),
      plan(TASK3, 'dialogix', 'draft', '2026-12-18T09:45:00.000Z'),
    ],
    alerts: alertsReport([
      { code: 'source_stale', workspace_id: 'firmvs', source_system: 'firmvs-erp', connection_id: 'finance-readonly', observed_age_seconds: 7200 },
      { code: 'audit_gaps_present', total_gaps: 2, counts_by_code: { missing_started_event: 1, platform_only: 1 } },
    ]),
    now: NOW,
    staleAfterSeconds: 3600,
    ...overrides,
  };
}

test('C8-32/34: KPIs por projeto/estado e alertas executivos derivados, com fonte e timestamp em cada seção', () => {
  const briefing = buildExecutiveBriefing(nominalInput());
  assert.equal(briefing.id, 'gubern.executive-briefing.v1');
  assert.equal(briefing.read_only, true);
  assert.equal(briefing.evaluated_at, NOW.toISOString());
  assert.equal(briefing.observation, 'com_observacoes');
  // Cada seção nomeia a fonte e o instante da avaliação.
  assert.equal(briefing.tasks.source, 'task-plans');
  assert.equal(briefing.tasks.as_of, NOW.toISOString());
  assert.equal(briefing.tasks.total, 3);
  assert.equal(briefing.tasks.by_status.completed, 1);
  assert.equal(briefing.tasks.by_status.running, 1);
  assert.equal(briefing.tasks.by_status.draft, 1);
  assert.equal(briefing.tasks.by_status.failed, 0);
  assert.deepEqual(briefing.tasks.by_workspace.map((w) => w.workspace_id), ['dialogix', 'firmvs']);
  assert.equal(briefing.ledger.source, 'event-ledger');
  assert.equal(briefing.ledger.as_of, '2026-12-18T11:00:00.000Z');
  assert.equal(briefing.ledger.total_events, 3);
  assert.equal(briefing.ledger.first_recorded_at, '2026-12-18T10:00:00.000Z');
  assert.equal(briefing.ledger.by_event_type['task.completed'], 1);
  assert.equal(briefing.freshness.length, 1);
  assert.equal(briefing.freshness[0]?.producer_classification, 'producer_unverified');
  assert.equal(briefing.freshness[0]?.clock_classification, 'clock_unverified');
  // Alertas executivos são DERIVADOS da lista, nunca dos contadores do relatório.
  assert.equal(briefing.executive_alerts.total, 2);
  assert.equal(briefing.executive_alerts.counts_by_code.audit_gaps_present, 1);
  assert.equal(briefing.executive_alerts.counts_by_code.source_stale, 1);
  assert.equal(briefing.executive_alerts.by_workspace[0]?.workspace_id, 'firmvs');
  // Texto livre (objetivo de plano, payload) nunca vaza para a projeção.
  const serialized = JSON.stringify(briefing);
  assert.ok(!serialized.includes('objetivo-secreto'));
  assert.ok(!serialized.includes('nunca-projetar'));
  assert.ok(!serialized.includes('forjado'));
});

test('C8-35: filtros de workspace e período são exatos — [since, until) — e fail-closed', () => {
  const scoped = buildExecutiveBriefing(nominalInput({ workspaceId: 'firmvs' }));
  assert.equal(scoped.workspace_id, 'firmvs');
  assert.equal(scoped.tasks.total, 2);
  assert.equal(scoped.ledger.total_events, 3);
  assert.equal(scoped.executive_alerts.total, 1); // alerta sem workspace não é atribuído a firmvs
  assert.equal(scoped.executive_alerts.alerts[0]?.code, 'source_stale');

  const period = buildExecutiveBriefing(nominalInput({
    since: at('2026-12-18T11:00:00.000Z'), until: at('2026-12-18T12:00:00.000Z'),
  }));
  assert.equal(period.ledger.total_events, 1); // evento em `since` entra; período é [since, until)
  assert.equal(period.tasks.total, 0); // planos de 09h fora da janela, sem inventar presença
  assert.equal(period.observation, 'com_observacoes');
  const emptyPeriod = buildExecutiveBriefing(nominalInput({
    since: at('2026-12-18T11:00:00.000Z'), until: at('2026-12-18T11:00:00.000Z'),
  }));
  assert.equal(emptyPeriod.ledger.total_events, 0); // janela vazia honesta
  assert.equal(emptyPeriod.observation, 'sem_observacoes');

  for (const bad of [
    { workspaceId: '' }, { workspaceId: 'Firmvs' }, { workspaceId: 'a'.repeat(64) },
    { workspaceId: 42 }, { workspaceId: null },
    { since: 'não-data' }, { since: 42 }, { until: null }, { since: undefined, until: 'x' },
    { since: at('2026-12-18T12:00:00.000Z'), until: at('2026-12-18T11:00:00.000Z') },
  ]) {
    assertStablePt(() => buildExecutiveBriefing(nominalInput(bad as Partial<ExecutiveBriefingInput>)));
  }
});

test('C8-36: vazio é "sem observações" e futuro é desvio nomeado — nunca número inventado', () => {
  const empty = buildExecutiveBriefing({
    records: [], plans: [], alerts: alertsReport([]), now: NOW, staleAfterSeconds: 3600,
  });
  assert.equal(empty.observation, 'sem_observacoes');
  assert.equal(empty.ledger.total_events, 0);
  assert.equal(empty.ledger.first_recorded_at, null);
  assert.equal(empty.ledger.last_recorded_at, null);
  assert.equal(empty.ledger.as_of, NOW.toISOString());
  assert.deepEqual(empty.freshness, []);
  assert.equal(empty.tasks.total, 0);
  assert.equal(empty.provenance.ledger_head_hash, null);

  const future = buildExecutiveBriefing(nominalInput({
    records: [sourcedRecord(1, '2026-12-18T12:02:00.000Z')],
    plans: [],
    alerts: alertsReport([{ code: 'source_future_dated', workspace_id: 'firmvs', source_system: 'firmvs-erp', observed_age_seconds: -120 }]),
    clockToleranceSeconds: 30,
  }));
  assert.equal(future.freshness[0]?.status, 'future-dated');
  assert.equal(future.freshness[0]?.clock_classification, 'future-dated');
  assert.equal(future.freshness[0]?.observed_deviation_seconds, 120);
  assert.equal(future.executive_alerts.alerts[0]?.code, 'source_future_dated');
});

test('C8-36: entradas forjadas/impossíveis falham fechadas com erro estável PT, sem coerção nem TypeError cru', () => {
  const sparseRecords = [record(1)] as unknown[];
  sparseRecords.length = 3;
  const sparsePlans = [plan(TASK1, 'firmvs', 'draft', '2026-12-18T09:00:00.000Z')] as unknown[];
  sparsePlans.length = 2;
  for (const bad of [
    { records: null }, { records: {} }, { records: sparseRecords }, { records: [null] },
    { records: [record(1, { recorded_at: 42 })], since: at('2026-12-18T00:00:00.000Z') },
    { plans: null }, { plans: sparsePlans }, { plans: [null] },
    { plans: [plan(TASK1, 'firmvs', 'concluida', '2026-12-18T09:00:00.000Z')] },
    { plans: [plan('', 'firmvs', 'draft', '2026-12-18T09:00:00.000Z')] },
    { plans: [plan(TASK1, 42 as never, 'draft', '2026-12-18T09:00:00.000Z')] },
    { plans: [plan(TASK1, 'firmvs', 'draft', 'não-data')] },
    { alerts: null }, { alerts: {} }, { alerts: alertsReport(null as never) },
    { alerts: alertsReport([{ code: 'codigo_inventado' } as never]) },
    { alerts: alertsReport([{ code: 'source_stale', workspace_id: 42 } as never]) },
    { alerts: alertsReport([{ code: 'runtime_session_stale', age_seconds: Number.NaN } as never]) },
    { now: new Date('invalid') }, { now: '2026-12-18' }, { now: null },
    { staleAfterSeconds: 0 }, { staleAfterSeconds: 31_536_001 },
    { staleAfterSeconds: 1.5 }, { staleAfterSeconds: '3600' },
    { clockToleranceSeconds: -1 }, { clockToleranceSeconds: '30' },
  ]) {
    assertStablePt(() => buildExecutiveBriefing(nominalInput(bad as Partial<ExecutiveBriefingInput>)));
  }
  assertStablePt(() => buildExecutiveBriefing(null as never));
  assertStablePt(() => buildExecutiveBriefing([] as never));
});

test('C8-32: determinismo sob permutação e cópias destacadas (mutar a entrada não altera a saída)', () => {
  const input = nominalInput();
  const base = buildExecutiveBriefing(input);
  const permuted = buildExecutiveBriefing(nominalInput({
    records: [...input.records].reverse(),
    plans: [...input.plans].reverse(),
    alerts: alertsReport([...(input.alerts.alerts)].reverse()),
  }));
  assert.deepEqual(permuted, base);
  // Mutar as entradas depois da chamada não altera a projeção já produzida.
  (input.plans[0] as { status: string }).status = 'failed';
  (input.alerts.alerts[0] as { code: string }).code = 'local_lock_present';
  assert.equal(base.tasks.by_status.failed, 0);
  assert.equal(base.tasks.by_status.completed, 1);
  assert.equal(base.executive_alerts.alerts.some((a) => a.code === 'local_lock_present'), false);
});
