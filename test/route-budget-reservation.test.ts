import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetReservation,
  listRouteBudgetReservations,
  reserveRouteBudget,
  routeBudgetReservationFingerprint,
  routeBudgetReservationId,
} from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const RESERVED_AT = '2026-12-16T01:30:00.000Z';

function route(overrides: Partial<LogicalModelRoute> = {}): LogicalModelRoute {
  return {
    profile: 'routine-engineering',
    capability: 'coding_and_tool_use',
    candidates: ['adapter-a', 'adapter-b'],
    ...overrides,
  };
}

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'Reserve a declared budget ceiling locally',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only reservation'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function resolved(overrides: Partial<TaskPlan> = {}, routeOverrides: Partial<LogicalModelRoute> = {}) {
  return resolveLogicalRoute({ route: route(routeOverrides), task: plan(overrides) });
}

test('budget reservation projects only honest metadata from a resolved task-bound resolution', () => {
  const record = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  assert.equal(record.schema_version, 1);
  assert.equal(record.logical_profile, 'routine-engineering');
  assert.equal(record.capability, 'coding_and_tool_use');
  assert.equal(record.workspace_id, 'firmvs');
  assert.equal(record.task_id, TASK);
  assert.equal(record.risk_level, 'L2');
  assert.deepEqual(record.budget, {
    source: 'task_envelope', max_estimated_cost: 10, currency: 'USD',
    max_runtime_seconds: 600, max_model_calls: 5, cost_verification: 'unverified',
  });
  assert.equal(record.cost_verification, 'unverified');
  assert.equal(record.quota_state, 'unverified');
  assert.equal(record.declared_ceiling_is_not_official_quota, true);
  assert.equal(record.status, 'reserved_unverified');
  assert.equal(record.resolution_status, 'resolved_unverified');
  assert.equal(record.candidate_count, 2);
  assert.equal(record.dispatch_authorized, false);
  assert.equal(record.created_at, RESERVED_AT);
  assert.match(record.reservation_id, /^[a-f0-9]{64}$/);
  assert.match(record.fingerprint_sha256, /^[a-f0-9]{64}$/);
  // No opaque candidate reference is persisted anywhere in the record.
  const serialized = JSON.stringify(record);
  assert.doesNotMatch(serialized, /adapter-a|adapter-b|selected_candidate|fallback/);
});

test('budget reservation refuses blocked, unresolved, task-less and ceiling-less resolutions', () => {
  // L4: blocked by unknown provider quota in the pure resolver.
  assert.throws(
    () => buildRouteBudgetReservation({ resolution: resolved({ risk_level: 'L4' }), reserved_at: RESERVED_AT }),
    /resolved_unverified/,
  );
  // No candidates: unresolved, never reservable.
  assert.throws(
    () => buildRouteBudgetReservation({ resolution: resolved({}, { candidates: [] }), reserved_at: RESERVED_AT }),
    /resolved_unverified/,
  );
  // Invalid budget: blocked (and values never echoed) in the resolver.
  assert.throws(
    () => buildRouteBudgetReservation({
      resolution: resolved({ budget: { max_estimated_cost: -1, currency: 'USD', max_runtime_seconds: 60 } as TaskPlan['budget'] }),
      reserved_at: RESERVED_AT,
    }),
    /resolved_unverified/,
  );
  // Profile alone resolves, but without a task there is no ceiling to reserve.
  const taskLess = resolveLogicalRoute({ route: route() });
  assert.equal(taskLess.status, 'resolved_unverified');
  assert.throws(
    () => buildRouteBudgetReservation({ resolution: taskLess, reserved_at: RESERVED_AT }),
    /exige --task/,
  );
  assert.throws(
    () => buildRouteBudgetReservation({ resolution: resolved(), reserved_at: 'not-a-date' }),
    /Timestamp da reserva inválido/,
  );
});

test('budget reservation fingerprint and id are stable and diverge on any persisted field change', () => {
  const base = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const sameAtDifferentTime = buildRouteBudgetReservation({
    resolution: resolved(), reserved_at: '2027-01-01T00:00:00.000Z',
  });
  assert.equal(base.reservation_id, sameAtDifferentTime.reservation_id);
  assert.equal(base.fingerprint_sha256, sameAtDifferentTime.fingerprint_sha256);
  assert.notEqual(base.created_at, sameAtDifferentTime.created_at);

  for (const variant of [
    resolved({ budget: { max_estimated_cost: 11, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 } }),
    resolved({ budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 600, max_model_calls: 5 } }),
    resolved({ budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 601, max_model_calls: 5 } }),
    resolved({ budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 6 } }),
    resolved({ budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600 } }),
    resolved({ risk_level: 'L1' }),
    resolved({}, { candidates: ['adapter-a'] }),
    resolved({}, { require_independent_review: true }),
  ]) {
    const divergent = buildRouteBudgetReservation({ resolution: variant, reserved_at: RESERVED_AT });
    assert.equal(divergent.reservation_id, base.reservation_id);
    assert.notEqual(divergent.fingerprint_sha256, base.fingerprint_sha256);
  }

  // The exported fingerprint helper agrees with the projection.
  assert.equal(routeBudgetReservationFingerprint({
    logical_profile: base.logical_profile,
    capability: base.capability,
    workspace_id: base.workspace_id,
    task_id: base.task_id,
    risk_level: base.risk_level,
    budget: base.budget,
    candidate_count: base.candidate_count,
    require_independent_review: base.require_independent_review,
    require_different_runtime_or_model: base.require_different_runtime_or_model,
  }), base.fingerprint_sha256);
  assert.throws(() => routeBudgetReservationId('not-a-task', 'routine-engineering'), /Task ID inválido/);
  assert.throws(() => routeBudgetReservationId(TASK, 'Bad_Profile'), /Perfil lógico inválido/);
});

test('budget reservation store persists one private record, replays identically and refuses divergence', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-reservation-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const record = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });

  const created = await reserveRouteBudget(state, record);
  assert.equal(created.created, true);
  assert.deepEqual(created.record, record);
  const directory = join(state, 'route-reservations');
  assert.equal((await stat(directory)).mode & 0o077, 0);
  const names = await readdir(directory);
  assert.deepEqual(names, [record.reservation_id + '.json']);
  const file = await stat(join(directory, names[0]!));
  assert.equal(file.mode & 0o077, 0);
  const persisted = JSON.parse(await readFile(join(directory, names[0]!), 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.cost_verification, 'unverified');
  assert.equal(persisted.quota_state, 'unverified');
  assert.doesNotMatch(JSON.stringify(persisted), /adapter-a|adapter-b/);

  // Identical replay (even with a later clock): same record, no new file.
  const replayInput = buildRouteBudgetReservation({
    resolution: resolved(), reserved_at: '2026-12-16T02:00:00.000Z',
  });
  const replay = await reserveRouteBudget(state, replayInput);
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, record);
  assert.deepEqual(await readdir(directory), [record.reservation_id + '.json']);

  // Same task+profile with a divergent ceiling: fail closed, nothing new.
  const divergent = buildRouteBudgetReservation({
    resolution: resolved({ budget: { max_estimated_cost: 99, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 } }),
    reserved_at: '2026-12-16T03:00:00.000Z',
  });
  await assert.rejects(reserveRouteBudget(state, divergent), /Reserva divergente/);
  assert.deepEqual(await readdir(directory), [record.reservation_id + '.json']);

  const listed = await listRouteBudgetReservations(state);
  assert.deepEqual(listed, [record]);
});

test('budget reservation store fails closed on a tampered stored record', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-reservation-tamper-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const record = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  await reserveRouteBudget(state, record);
  const path = join(state, 'route-reservations', record.reservation_id + '.json');
  const tampered = { ...record, budget: { ...record.budget, max_estimated_cost: 999 } };
  await writeFile(path, JSON.stringify(tampered, null, 2) + '\n', { mode: 0o600 });
  await assert.rejects(listRouteBudgetReservations(state), /inválido/);
  // A reservation attempt against the tampered store also fails closed
  // instead of silently replaying the edited record.
  await assert.rejects(reserveRouteBudget(state, record), /inválido/);
});

test('budget reservation listing is empty without state and creates nothing', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'gubern-route-reservation-empty-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(parent, { recursive: true, force: true });
  });
  const missing = join(parent, 'no-state');
  assert.deepEqual(await listRouteBudgetReservations(missing), []);
  await mkdir(join(parent, 'present'), { mode: 0o700 });
  assert.deepEqual(await listRouteBudgetReservations(join(parent, 'present')), []);
  await assert.rejects(stat(join(parent, 'no-state')));
});
