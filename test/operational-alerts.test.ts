import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOperationalAlerts } from '../src/operational-alerts.js';
import { evaluateAuditGaps } from '../src/audit-gaps.js';
import type { SourceFreshnessEntry } from '../src/event-ledger.js';
import type { RecoveryInspection } from '../src/recovery-inspection.js';
import type { RuntimeSessionRecord } from '../src/runtime-session.js';
import type { RunnerRunRecord } from '../src/sandbox-runner.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NOW = new Date('2026-12-15T12:00:00.000Z');

function session(overrides: Record<string, unknown> = {}): RuntimeSessionRecord {
  return {
    protocol: 'gubern.runtime.v1',
    schema_version: 2,
    session_id: SESSION,
    task_id: TASK,
    workspace_id: 'firmvs',
    profile_id: 'profile',
    command_sha256: 'a'.repeat(64),
    started_at: '2026-12-15T11:00:00.000Z',
    dispatch_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    request_sha256: 'b'.repeat(64),
    limits: {
      timeout_seconds: 60, cpu_seconds: 60, memory_mb: 512, process_limit: 64,
      file_size_mb: 16, max_output_bytes: 65536,
    },
    status: 'running',
    ...overrides,
  } as unknown as RuntimeSessionRecord;
}

function runnerRun(overrides: Partial<RunnerRunRecord> = {}): RunnerRunRecord {
  return {
    schema_version: 1,
    run_id: RUN,
    task_id: TASK,
    workspace_id: 'firmvs',
    profile_id: 'profile',
    command_sha256: 'a'.repeat(64),
    status: 'running',
    started_at: '2026-12-15T11:00:00.000Z',
    ...overrides,
  };
}

function recovery(overrides: Partial<RecoveryInspection> = {}): RecoveryInspection {
  return { runtime: [], runner: [], gates: [], reviews: [], locks: [], ...overrides };
}

function gapsWithPlan(): ReturnType<typeof evaluateAuditGaps> {
  // One plan without creation event -> exactly one audit gap.
  return evaluateAuditGaps({
    plans: [{
      task_id: TASK, workspace_id: 'firmvs', status: 'draft', dependencies: [],
      objective: 'must never leak', context_refs: [], constraints: [],
      acceptance_criteria: ['criterion'], risk_level: 'L1',
      budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
      created_at: '2026-12-15T10:00:00.000Z',
    }],
    records: [],
    sessions: [],
  });
}

function emptyGaps(): ReturnType<typeof evaluateAuditGaps> {
  return evaluateAuditGaps({ plans: [], records: [], sessions: [] });
}

function source(overrides: Partial<SourceFreshnessEntry> = {}): SourceFreshnessEntry {
  return {
    workspace_id: 'firmvs',
    source_system: 'external-system',
    connection_id: 'conn-1',
    observed_at: '2026-12-15T09:00:00.000Z',
    received_at: '2026-12-15T09:00:00.000Z',
    observed_age_seconds: 10800,
    received_age_seconds: 10800,
    status: 'stale',
    evaluated_at: '2026-12-15T12:00:00.000Z',
    observed_deviation_seconds: -10800,
    clock_tolerance_seconds: null,
    clock_classification: 'clock_unverified',
    producer_id: null,
    producer_classification: 'producer_unverified',
    ...overrides,
  };
}

test('operational alerts: empty state reports zero alerts with checked counts', () => {
  const report = evaluateOperationalAlerts({
    recovery: recovery(), gaps: emptyGaps(), sources: [], now: NOW, staleAfterSeconds: 3600,
  });
  assert.equal(report.total_alerts, 0);
  assert.deepEqual(report.alerts, []);
  assert.deepEqual(report.counts_by_code, {});
  assert.equal(report.runtime_sessions_checked, 0);
  assert.equal(report.runner_runs_checked, 0);
  assert.equal(report.locks_checked, 0);
  assert.equal(report.audit_gaps_checked, 0);
  assert.equal(report.sources_checked, 0);
  assert.equal(report.stale_after_seconds, 3600);
  assert.equal(report.evaluated_at, NOW.toISOString());
  assert.equal(report.read_only, true);
});

test('operational alerts: stale runtime/runner beyond threshold, fresh within threshold ignored', () => {
  const stale = evaluateOperationalAlerts({
    recovery: recovery({
      runtime: [
        session({ started_at: '2026-12-15T10:59:59.000Z' }), // 3601s > 3600
        session({ session_id: SESSION2, status: 'waiting', started_at: '2026-12-15T11:00:01.000Z' }), // 3599s
        session({ session_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', status: 'succeeded', started_at: '2026-12-15T08:00:00.000Z' }),
      ],
      runner: [
        runnerRun({ started_at: '2026-12-15T10:00:00.000Z' }), // 7200s
        runnerRun({ run_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', status: 'completed', started_at: '2026-12-15T08:00:00.000Z' }),
      ],
    }),
    gaps: emptyGaps(), sources: [], now: NOW, staleAfterSeconds: 3600,
  });
  assert.deepEqual(stale.alerts, [
    {
      code: 'runner_run_stale', workspace_id: 'firmvs', task_id: TASK, run_id: RUN,
      status: 'running', started_at: '2026-12-15T10:00:00.000Z', age_seconds: 7200,
    },
    {
      code: 'runtime_session_stale', workspace_id: 'firmvs', task_id: TASK, session_id: SESSION,
      status: 'running', started_at: '2026-12-15T10:59:59.000Z', age_seconds: 3601,
    },
  ]);
  assert.deepEqual(stale.counts_by_code, { runner_run_stale: 1, runtime_session_stale: 1 });
  assert.equal(stale.runtime_sessions_checked, 3);
  assert.equal(stale.runner_runs_checked, 2);
});

test('operational alerts: lock present always, stale only with parseable old started_at', () => {
  const report = evaluateOperationalAlerts({
    recovery: recovery({
      locks: [
        {
          kind: 'execution', name: 'profile-' + TASK + '.lock', task_id: TASK,
          workspace_id: 'firmvs', pid: 424242, metadata: 'available',
          started_at: '2026-12-15T08:00:00.000Z',
        },
        {
          kind: 'task-transition', name: '.' + TASK2 + '.lock', task_id: TASK2,
          workspace_id: 'dialogix', metadata: 'invalid',
        },
        {
          kind: 'runtime-session', name: SESSION + '.lock', session_id: SESSION,
          task_id: TASK, workspace_id: 'firmvs', metadata: 'empty',
          started_at: 'not-a-date',
        },
      ],
    }),
    gaps: emptyGaps(), sources: [], now: NOW, staleAfterSeconds: 3600,
  });
  assert.deepEqual(report.alerts.map((alert) => alert.code), [
    'local_lock_present', 'local_lock_present', 'local_lock_present', 'local_lock_stale',
  ]);
  assert.deepEqual(report.counts_by_code, { local_lock_present: 3, local_lock_stale: 1 });
  const stale = report.alerts.find((alert) => alert.code === 'local_lock_stale')!;
  assert.equal(stale.age_seconds, 14400);
  assert.equal(stale.lock_kind, 'execution');
  // PID is never carried into the alert (no life claim) and illegible/fresh
  // locks yield only the present alert.
  assert.equal(JSON.stringify(report).includes('424242'), false);
  assert.equal(report.locks_checked, 3);
});

test('operational alerts: audit gaps aggregate and source freshness codes', () => {
  const report = evaluateOperationalAlerts({
    recovery: recovery(),
    gaps: gapsWithPlan(),
    sources: [
      source(),
      source({ connection_id: 'conn-2', status: 'future-dated', observed_age_seconds: -5, received_age_seconds: -5 }),
      source({ connection_id: 'conn-3', status: 'fresh', observed_age_seconds: 10, received_age_seconds: 10 }),
      source({ workspace_id: null, connection_id: 'conn-4', status: 'stale' }),
    ],
    now: NOW, staleAfterSeconds: 3600,
  });
  assert.deepEqual(report.alerts.map((alert) => alert.code), [
    'audit_gaps_present', 'source_future_dated', 'source_stale', 'source_stale',
  ]);
  const aggregated = report.alerts[0]!;
  assert.equal(aggregated.total_gaps, 1);
  assert.deepEqual(aggregated.counts_by_code, { plan_missing_creation_event: 1 });
  assert.equal(JSON.stringify(report).includes('must never leak'), false);
  const future = report.alerts.find((alert) => alert.code === 'source_future_dated')!;
  assert.equal(future.connection_id, 'conn-2');
  assert.equal(future.source_status, 'future-dated');
  const unscoped = report.alerts.filter((alert) => alert.code === 'source_stale')
    .find((alert) => alert.connection_id === 'conn-4')!;
  assert.equal('workspace_id' in unscoped, false);
  assert.equal(report.audit_gaps_checked, 1);
  assert.equal(report.sources_checked, 4);
});

test('operational alerts: ordering is deterministic regardless of input order and inputs unchanged', () => {
  const input = {
    recovery: recovery({
      runtime: [session({ started_at: '2026-12-15T08:00:00.000Z' })],
      runner: [runnerRun({ started_at: '2026-12-15T08:00:00.000Z' })],
      locks: [{
        kind: 'execution' as const, name: 'profile-' + TASK + '.lock', task_id: TASK,
        workspace_id: 'firmvs', metadata: 'available' as const,
        started_at: '2026-12-15T08:00:00.000Z',
      }],
    }),
    gaps: gapsWithPlan(),
    sources: [source(), source({ connection_id: 'conn-0' })],
    now: NOW,
    staleAfterSeconds: 3600,
  };
  const snapshot = JSON.stringify({ recovery: input.recovery, sources: input.sources });
  const first = evaluateOperationalAlerts(input);
  const second = evaluateOperationalAlerts({
    ...input,
    recovery: recovery({
      runtime: [...input.recovery.runtime].reverse(),
      runner: [...input.recovery.runner].reverse(),
      locks: [...input.recovery.locks].reverse(),
    }),
    sources: [...input.sources].reverse(),
  });
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify({ recovery: input.recovery, sources: input.sources }), snapshot);
});

test('operational alerts: invalid clock or threshold fail closed', () => {
  const base = { recovery: recovery(), gaps: emptyGaps(), sources: [] as SourceFreshnessEntry[] };
  for (const bad of [
    { now: new Date('invalid'), staleAfterSeconds: 3600 },
    { now: NOW, staleAfterSeconds: 0 },
    { now: NOW, staleAfterSeconds: -1 },
    { now: NOW, staleAfterSeconds: 31_536_001 },
    { now: NOW, staleAfterSeconds: 1.5 },
    { now: NOW, staleAfterSeconds: Number.NaN },
  ]) {
    assert.throws(
      () => evaluateOperationalAlerts({ ...base, ...bad }),
      /Referência temporal ou limite de frescor inválido/,
    );
  }
  // Boundary values are accepted.
  assert.equal(evaluateOperationalAlerts({ ...base, now: NOW, staleAfterSeconds: 1 }).total_alerts, 0);
  assert.equal(evaluateOperationalAlerts({ ...base, now: NOW, staleAfterSeconds: 31_536_000 }).total_alerts, 0);
});
