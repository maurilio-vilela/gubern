import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAuditGaps } from '../src/audit-gaps.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { RuntimeSessionRecord } from '../src/runtime-session.js';
import type { TaskPlan } from '../src/task-scheduler.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const UNKNOWN_TASK = 'task_99999999-9999-4999-8999-999999999999';
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UNKNOWN_SESSION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'legacy objective that must never leak',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['criterion'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function record(
  sequence: number,
  event: Partial<LedgerRecord['event']>,
): LedgerRecord {
  return {
    sequence,
    previous_hash: sequence === 1 ? null : 'hash-' + String(sequence - 1),
    record_hash: 'hash-' + String(sequence),
    event: {
      event_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee' + String(sequence),
      event_type: 'task.plan.created',
      occurred_at: '2026-12-15T10:00:00.000Z',
      recorded_at: '2026-12-15T10:00:00.000Z',
      source: 'gubern-cli',
      actor: { type: 'cli', id: 'test' },
      payload: {},
      ...event,
    },
  };
}

function creationEvent(sequence: number, taskId = TASK, workspaceId: string | undefined = 'firmvs'): LedgerRecord {
  return record(sequence, {
    event_type: 'task.plan.created',
    correlation_id: taskId,
    ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    payload: { risk_level: 'L1' },
  });
}

function startedEvent(sequence: number, sessionId = SESSION, taskId = TASK): LedgerRecord {
  return record(sequence, {
    event_type: 'task.runtime.session.started',
    workspace_id: 'firmvs',
    correlation_id: taskId,
    payload: { session_id: sessionId },
  });
}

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

test('audit gaps: empty project and consistent trio report zero gaps', () => {
  const empty = evaluateAuditGaps({ plans: [], records: [], sessions: [] });
  assert.equal(empty.total_gaps, 0);
  assert.equal(empty.plans_checked, 0);
  assert.equal(empty.sessions_checked, 0);
  assert.equal(empty.events_checked, 0);
  assert.deepEqual(empty.counts_by_code, {});
  assert.deepEqual(empty.counts_by_workspace, {});
  assert.equal(empty.workspace_filter, null);
  assert.equal(empty.read_only, true);
  assert.equal(empty.evidence_backfilled, false);

  const consistent = evaluateAuditGaps({
    plans: [plan()],
    records: [creationEvent(1), startedEvent(2)],
    sessions: [session()],
  });
  assert.equal(consistent.total_gaps, 0);
  assert.equal(consistent.plans_checked, 1);
  assert.equal(consistent.sessions_checked, 1);
  assert.equal(consistent.events_checked, 2);
});

test('audit gaps: plan without creation event and creation without plan are paired findings', () => {
  const missing = evaluateAuditGaps({ plans: [plan()], records: [], sessions: [] });
  assert.deepEqual(missing.gaps, [{
    code: 'plan_missing_creation_event',
    workspace_id: 'firmvs',
    task_id: TASK,
    sources: ['plan', 'ledger'],
  }]);

  // Duplicated creation events for an unknown task are one finding.
  const orphan = evaluateAuditGaps({
    plans: [],
    records: [creationEvent(1, UNKNOWN_TASK), creationEvent(2, UNKNOWN_TASK)],
    sessions: [],
  });
  assert.deepEqual(orphan.gaps, [{
    code: 'creation_event_without_plan',
    workspace_id: 'firmvs',
    task_id: UNKNOWN_TASK,
    sources: ['ledger', 'plan'],
  }]);
});

test('audit gaps: workspace mismatches between artifacts are reported', () => {
  const creationMismatch = evaluateAuditGaps({
    plans: [plan()],
    records: [creationEvent(1, TASK, 'other-workspace')],
    sessions: [],
  });
  assert.deepEqual(creationMismatch.gaps.map((gap) => gap.code), ['creation_event_workspace_mismatch']);
  assert.equal(creationMismatch.gaps[0]!.workspace_id, 'firmvs');

  const sessionMismatch = evaluateAuditGaps({
    plans: [plan()],
    records: [creationEvent(1), startedEvent(2)],
    sessions: [session({ workspace_id: 'other-workspace' })],
  });
  assert.deepEqual(sessionMismatch.gaps.map((gap) => gap.code), ['session_workspace_mismatch']);
  assert.equal(sessionMismatch.gaps[0]!.workspace_id, 'other-workspace');
});

test('audit gaps: v2+ session without start event, v1 exemption, start without session, session without plan', () => {
  const missingStart = evaluateAuditGaps({
    plans: [plan()],
    records: [creationEvent(1)],
    sessions: [session(), session({
      schema_version: 1, session_id: SESSION2, dispatch_id: undefined,
      request_sha256: undefined, limits: undefined, status: undefined,
    })],
  });
  assert.deepEqual(missingStart.gaps, [{
    code: 'session_missing_start_event',
    workspace_id: 'firmvs',
    task_id: TASK,
    session_id: SESSION,
    sources: ['session', 'ledger'],
  }]);

  const orphans = evaluateAuditGaps({
    plans: [plan()],
    records: [creationEvent(1), startedEvent(2, UNKNOWN_SESSION)],
    sessions: [session({ task_id: UNKNOWN_TASK })],
  });
  assert.deepEqual(orphans.gaps.map((gap) => gap.code), [
    'session_missing_start_event',
    'session_without_plan',
    'start_event_without_session',
  ]);
  assert.deepEqual(orphans.counts_by_code, {
    session_missing_start_event: 1,
    session_without_plan: 1,
    start_event_without_session: 1,
  });
});

test('audit gaps: exact workspace filter applies after full comparison and output stays metadata-only', () => {
  const input = {
    plans: [
      plan(),
      plan({ task_id: TASK2, workspace_id: 'dialogix' }),
    ],
    records: [creationEvent(1, TASK2, 'dialogix')],
    sessions: [],
  };
  const snapshot = JSON.stringify(input);
  const filtered = evaluateAuditGaps({ ...input, workspaceId: 'firmvs' });
  assert.equal(filtered.workspace_filter, 'firmvs');
  assert.equal(filtered.plans_checked, 2);
  assert.deepEqual(filtered.gaps.map((gap) => gap.task_id), [TASK]);
  assert.deepEqual(filtered.counts_by_workspace, { firmvs: 1 });

  const unfiltered = evaluateAuditGaps({
    ...input,
    plans: [...input.plans].reverse(),
  });
  assert.deepEqual(unfiltered.gaps.map((gap) => gap.code), ['plan_missing_creation_event']);
  // Ordering is deterministic regardless of input order and inputs are not mutated.
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(JSON.stringify(unfiltered).includes('legacy objective'), false);
  assert.equal(JSON.stringify(unfiltered).includes('risk_level'), false);
});
