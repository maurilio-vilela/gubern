import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLedgerCorrelationTrace, validateLedgerCorrelationId } from '../src/ledger-trace.js';
import type { LedgerRecord } from '../src/event-ledger.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';

function record(
  sequence: number,
  event: { [K in keyof LedgerRecord['event']]?: LedgerRecord['event'][K] | undefined },
): LedgerRecord {
  const merged: Record<string, unknown> = {
    event_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee' + String(sequence),
    event_type: 'task.plan.created',
    occurred_at: '2026-12-15T10:00:00.000Z',
    recorded_at: '2026-12-15T10:00:00.000Z',
    source: 'gubern-cli',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: { objective_hint: 'payload must never leak into trace' },
    correlation_id: TASK,
    workspace_id: 'firmvs',
    ...event,
  };
  // Overrides com `undefined` removem o campo (evento sem correlação/workspace).
  for (const [key, value] of Object.entries(merged)) {
    if (value === undefined) delete merged[key];
  }
  return {
    sequence,
    previous_hash: sequence === 1 ? null : 'hash-' + String(sequence - 1),
    record_hash: 'hash-' + String(sequence),
    event: merged as unknown as LedgerRecord['event'],
  };
}

function trail(): LedgerRecord[] {
  return [
    record(1, {}),
    record(2, {
      event_type: 'task.runtime.session.started',
      correlation_id: OTHER,
      workspace_id: 'dialogix',
      recorded_at: '2026-12-15T10:00:30.000Z',
    }),
    record(3, {
      event_type: 'task.transitioned',
      recorded_at: '2026-12-15T10:01:00.000Z',
      occurred_at: '2026-12-15T09:59:00.000Z',
      actor: { type: 'agent', id: 'worker-1' },
    }),
    record(4, {
      event_type: 'task.plan.created',
      correlation_id: undefined,
      workspace_id: undefined,
    }),
    record(5, {
      event_type: 'task.transitioned',
      recorded_at: '2026-12-15T10:02:30.000Z',
      actor: { type: 'agent', id: 'worker-1' },
    }),
  ];
}

test('ledger trace: exact correlation selects events in ledger order with counters and derived duration', () => {
  const input = trail();
  const snapshot = JSON.stringify(input);
  const trace = evaluateLedgerCorrelationTrace(input, TASK);

  assert.equal(trace.correlation_id, TASK);
  assert.equal(trace.events_checked, 5);
  assert.equal(trace.total_events, 3);
  assert.deepEqual(trace.events.map((event) => event.sequence), [1, 3, 5]);
  assert.deepEqual(trace.events[0], {
    sequence: 1,
    event_type: 'task.plan.created',
    occurred_at: '2026-12-15T10:00:00.000Z',
    recorded_at: '2026-12-15T10:00:00.000Z',
    workspace_id: 'firmvs',
    actor: { type: 'cli', id: 'gubern-cli' },
  });
  assert.equal(trace.first_recorded_at, '2026-12-15T10:00:00.000Z');
  assert.equal(trace.last_recorded_at, '2026-12-15T10:02:30.000Z');
  assert.equal(trace.duration_seconds, 150);
  assert.deepEqual(trace.workspaces, ['firmvs']);
  assert.deepEqual(trace.counts_by_event_type, {
    'task.plan.created': 1,
    'task.transitioned': 2,
  });
  assert.deepEqual(trace.counts_by_workspace, { firmvs: 3 });
  assert.deepEqual(trace.counts_by_actor, {
    'agent:worker-1': 2,
    'cli:gubern-cli': 1,
  });
  assert.equal(trace.read_only, true);
  // Metadata-only: nenhum payload vaza e a entrada não é mutada.
  assert.equal(JSON.stringify(trace).includes('payload must never leak'), false);
  assert.equal(JSON.stringify(trace).includes('objective_hint'), false);
  assert.equal(JSON.stringify(input), snapshot);
});

test('ledger trace: unknown correlation and empty ledger report zero events without inference', () => {
  const unknown = evaluateLedgerCorrelationTrace(trail(), 'task_99999999-9999-4999-8999-999999999999');
  assert.equal(unknown.total_events, 0);
  assert.equal(unknown.events_checked, 5);
  assert.deepEqual(unknown.events, []);
  assert.equal(unknown.first_recorded_at, null);
  assert.equal(unknown.last_recorded_at, null);
  assert.equal(unknown.duration_seconds, null);
  assert.deepEqual(unknown.workspaces, []);
  assert.deepEqual(unknown.counts_by_event_type, {});
  assert.deepEqual(unknown.counts_by_workspace, {});
  assert.deepEqual(unknown.counts_by_actor, {});

  const empty = evaluateLedgerCorrelationTrace([], TASK);
  assert.equal(empty.total_events, 0);
  assert.equal(empty.events_checked, 0);
  assert.equal(empty.duration_seconds, null);
});

test('ledger trace: unscoped events count as unscoped and single event has zero duration', () => {
  const trace = evaluateLedgerCorrelationTrace([
    record(1, { correlation_id: 'corr-1', workspace_id: undefined }),
    record(2, { correlation_id: 'corr-1', workspace_id: 'dialogix' }),
  ], 'corr-1');
  assert.equal(trace.total_events, 2);
  assert.deepEqual(trace.workspaces, ['dialogix']);
  assert.deepEqual(trace.counts_by_workspace, { dialogix: 1, unscoped: 1 });
  assert.equal(trace.events[0]!.workspace_id, undefined);

  const single = evaluateLedgerCorrelationTrace([record(1, {})], TASK);
  assert.equal(single.total_events, 1);
  assert.equal(single.duration_seconds, 0);
  assert.equal(single.first_recorded_at, single.last_recorded_at);
});

test('ledger trace: invalid timestamps and decreasing recorded_at yield null duration, never clock-derived', () => {
  const invalid = evaluateLedgerCorrelationTrace([
    record(1, { recorded_at: 'not-a-date' }),
    record(2, { recorded_at: '2026-12-15T10:00:00.000Z' }),
  ], TASK);
  assert.equal(invalid.first_recorded_at, null);
  assert.equal(invalid.last_recorded_at, '2026-12-15T10:00:00.000Z');
  assert.equal(invalid.duration_seconds, null);

  const decreasing = evaluateLedgerCorrelationTrace([
    record(1, { recorded_at: '2026-12-15T10:05:00.000Z' }),
    record(2, { recorded_at: '2026-12-15T10:00:00.000Z' }),
  ], TASK);
  assert.equal(decreasing.duration_seconds, null);
});

test('ledger trace: correlation validation mirrors ledger identifier rules and fails closed', () => {
  for (const invalid of ['', ' corr', 'corr ', 'a'.repeat(129), 'corr\nid', 'corr\u0000id']) {
    assert.throws(() => validateLedgerCorrelationId(invalid), /Correlation ID inválido para ledger trace/);
    assert.throws(() => evaluateLedgerCorrelationTrace([], invalid), /Correlation ID inválido para ledger trace/);
  }
  assert.doesNotThrow(() => validateLedgerCorrelationId('a'.repeat(128)));
  assert.doesNotThrow(() => validateLedgerCorrelationId(TASK));
});
