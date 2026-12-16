import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetConsumption,
  buildRouteBudgetRelease,
  buildRouteBudgetReservation,
  buildRouteBudgetStatus,
  consumeRouteBudget,
  listRouteBudgetConsumptions,
  listRouteBudgetReleases,
  listRouteBudgetReservations,
  releaseRouteBudget,
  reserveRouteBudget,
  routeBudgetConsumptionId,
  routeBudgetReleaseId,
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

const RELEASED_AT = '2026-12-16T04:00:00.000Z';

test('budget release projects a separate record bound to the persisted reservation fingerprint', () => {
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const snapshot = JSON.parse(JSON.stringify(reservation)) as unknown;
  const release = buildRouteBudgetRelease({ reservation, released_at: RELEASED_AT });
  assert.equal(release.schema_version, 1);
  assert.equal(release.reservation_id, reservation.reservation_id);
  assert.equal(release.fingerprint_sha256, reservation.fingerprint_sha256);
  assert.equal(release.logical_profile, 'routine-engineering');
  assert.equal(release.capability, 'coding_and_tool_use');
  assert.equal(release.workspace_id, 'firmvs');
  assert.equal(release.task_id, TASK);
  assert.equal(release.risk_level, 'L2');
  assert.equal(release.status, 'released_unverified');
  assert.equal(release.cost_verification, 'unverified');
  assert.equal(release.quota_state, 'unverified');
  assert.equal(release.declared_ceiling_is_not_official_quota, true);
  assert.equal(release.dispatch_authorized, false);
  assert.equal(release.released_at, RELEASED_AT);
  assert.match(release.release_id, /^[a-f0-9]{64}$/);
  // Deterministic in reservation id + fingerprint, independent of the clock,
  // and the input reservation is never mutated.
  const later = buildRouteBudgetRelease({ reservation, released_at: '2027-01-01T00:00:00.000Z' });
  assert.equal(later.release_id, release.release_id);
  assert.equal(routeBudgetReleaseId(reservation.reservation_id, reservation.fingerprint_sha256), release.release_id);
  assert.deepEqual(reservation, snapshot);
  const serialized = JSON.stringify(release);
  assert.doesNotMatch(serialized, /adapter-a|adapter-b|selected_candidate|fallback/);
});

test('budget release refuses a tampered, divergent-shaped or badly timestamped reservation without mutating it', () => {
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const tampered = { ...reservation, budget: { ...reservation.budget, max_estimated_cost: 999 } };
  const tamperedSnapshot = JSON.stringify(tampered);
  assert.throws(
    () => buildRouteBudgetRelease({ reservation: tampered, released_at: RELEASED_AT }),
    /Registro de reserva de orçamento de rota inválido/,
  );
  assert.equal(JSON.stringify(tampered), tamperedSnapshot);
  assert.throws(
    () => buildRouteBudgetRelease({ reservation: { ...reservation, status: 'released_unverified' } as unknown as typeof reservation, released_at: RELEASED_AT }),
    /Registro de reserva de orçamento de rota inválido/,
  );
  assert.throws(
    () => buildRouteBudgetRelease({ reservation, released_at: 'not-a-date' }),
    /Timestamp da baixa inválido/,
  );
  assert.throws(() => routeBudgetReleaseId('not-an-id', reservation.fingerprint_sha256), /inválida para baixa/);
  assert.throws(() => routeBudgetReleaseId(reservation.reservation_id, 'not-a-fingerprint'), /Fingerprint de reserva inválido/);
});

test('budget release store persists one private record, preserves the Frente 57 reservation byte-identically and replays idempotently', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-release-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  await reserveRouteBudget(state, reservation);
  const directory = join(state, 'route-reservations');
  const reservationPath = join(directory, reservation.reservation_id + '.json');
  const reservationBytesBefore = await readFile(reservationPath, 'utf8');

  const release = buildRouteBudgetRelease({ reservation, released_at: RELEASED_AT });
  const created = await releaseRouteBudget(state, release);
  assert.equal(created.created, true);
  assert.deepEqual(created.record, release);
  const releaseName = 'release-' + release.release_id + '.json';
  assert.equal((await stat(directory)).mode & 0o077, 0);
  assert.deepEqual((await readdir(directory)).sort(), [releaseName, reservation.reservation_id + '.json'].sort());
  assert.equal((await stat(join(directory, releaseName))).mode & 0o077, 0);
  const persisted = JSON.parse(await readFile(join(directory, releaseName), 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.status, 'released_unverified');
  assert.equal(persisted.fingerprint_sha256, reservation.fingerprint_sha256);
  assert.doesNotMatch(JSON.stringify(persisted), /adapter-a|adapter-b/);

  // The Frente 57 reservation is untouched and still replays identically,
  // and reservation/release listings ignore each other's files.
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);
  const reserveReplay = await reserveRouteBudget(state, buildRouteBudgetReservation({
    resolution: resolved(), reserved_at: '2026-12-16T05:00:00.000Z',
  }));
  assert.equal(reserveReplay.created, false);
  assert.deepEqual(reserveReplay.record, reservation);
  assert.deepEqual(await listRouteBudgetReservations(state), [reservation]);
  assert.deepEqual(await listRouteBudgetReleases(state), [release]);

  // Repeating the same release (even with a later clock) is a replay: same
  // record, no new file.
  const replay = await releaseRouteBudget(state, buildRouteBudgetRelease({
    reservation, released_at: '2026-12-16T06:00:00.000Z',
  }));
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, release);
  assert.deepEqual((await readdir(directory)).sort(), [releaseName, reservation.reservation_id + '.json'].sort());
});

test('budget release store refuses absent and divergent reservations without creating state', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-release-refuse-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const release = buildRouteBudgetRelease({ reservation, released_at: RELEASED_AT });

  // No reservation in the store: fail closed and create nothing.
  await assert.rejects(releaseRouteBudget(state, release), /não encontrada para baixa/);
  await assert.rejects(stat(join(state, 'route-reservations')));

  await reserveRouteBudget(state, reservation);
  await releaseRouteBudget(state, release);
  const directory = join(state, 'route-reservations');
  const namesBefore = (await readdir(directory)).sort();

  // Same task+profile but a divergent ceiling/fingerprint: the release built
  // from that divergent reservation is refused against both the persisted
  // reservation and the persisted release, with no new file.
  const divergentReservation = buildRouteBudgetReservation({
    resolution: resolved({ budget: { max_estimated_cost: 99, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 } }),
    reserved_at: RESERVED_AT,
  });
  assert.equal(divergentReservation.reservation_id, reservation.reservation_id);
  assert.notEqual(divergentReservation.fingerprint_sha256, reservation.fingerprint_sha256);
  await assert.rejects(
    releaseRouteBudget(state, buildRouteBudgetRelease({ reservation: divergentReservation, released_at: RELEASED_AT })),
    /Baixa divergente/,
  );
  assert.deepEqual((await readdir(directory)).sort(), namesBefore);

  // A reservation of another task has a different deterministic id and is
  // absent from the store: also refused without new files.
  const otherReservation = buildRouteBudgetReservation({
    resolution: resolved({ task_id: 'task_22222222-2222-4222-8222-222222222222' }),
    reserved_at: RESERVED_AT,
  });
  await assert.rejects(
    releaseRouteBudget(state, buildRouteBudgetRelease({ reservation: otherReservation, released_at: RELEASED_AT })),
    /não encontrada para baixa/,
  );
  assert.deepEqual((await readdir(directory)).sort(), namesBefore);
});

test('budget release store fails closed on a tampered stored release', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-release-tamper-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  await reserveRouteBudget(state, reservation);
  const release = buildRouteBudgetRelease({ reservation, released_at: RELEASED_AT });
  await releaseRouteBudget(state, release);
  const path = join(state, 'route-reservations', 'release-' + release.release_id + '.json');
  const tampered = { ...release, task_id: 'task_22222222-2222-4222-8222-222222222222' };
  await writeFile(path, JSON.stringify(tampered, null, 2) + '\n', { mode: 0o600 });
  await assert.rejects(listRouteBudgetReleases(state), /Registro de baixa de orçamento de rota inválido/);
  await assert.rejects(releaseRouteBudget(state, release), /Registro de baixa de orçamento de rota inválido/);
  // The reservation listing is unaffected by the tampered release file.
  assert.deepEqual(await listRouteBudgetReservations(state), [reservation]);
});

const CONSUMED_AT = '2026-12-16T04:30:00.000Z';

test('budget consumption projects a separate chained record bound to the persisted reservation', () => {
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const first = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 2.5, currency: 'usd', consumed_at: CONSUMED_AT,
  });
  assert.equal(first.schema_version, 1);
  assert.equal(first.reservation_id, reservation.reservation_id);
  assert.equal(first.fingerprint_sha256, reservation.fingerprint_sha256);
  assert.equal(first.logical_profile, 'routine-engineering');
  assert.equal(first.capability, 'coding_and_tool_use');
  assert.equal(first.workspace_id, 'firmvs');
  assert.equal(first.task_id, TASK);
  assert.equal(first.risk_level, 'L2');
  assert.equal(first.sequence, 1);
  assert.equal(first.amount, 2.5);
  assert.equal(first.currency, 'USD');
  assert.equal(first.accumulated_before, 0);
  assert.equal(first.accumulated_after, 2.5);
  assert.equal(first.status, 'consumed_unverified');
  assert.equal(first.cost_verification, 'unverified');
  assert.equal(first.quota_state, 'unverified');
  assert.equal(first.declared_ceiling_is_not_official_quota, true);
  assert.equal(first.dispatch_authorized, false);
  assert.equal(first.consumed_at, CONSUMED_AT);
  assert.match(first.consumption_id, /^[a-f0-9]{64}$/);
  assert.equal(routeBudgetConsumptionId({
    reservation_id: first.reservation_id, fingerprint_sha256: first.fingerprint_sha256,
    sequence: 1, accumulated_before: 0, amount: 2.5, currency: 'USD',
  }), first.consumption_id);
  assert.doesNotMatch(JSON.stringify(first), /adapter-a|adapter-b|selected_candidate|fallback/);

  // A second partial consumption chains over the validated accumulated
  // total; repeating the same value is a new consumption, never a replay.
  const second = buildRouteBudgetConsumption({
    reservation, consumptions: [first], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });
  assert.equal(second.sequence, 2);
  assert.equal(second.accumulated_before, 2.5);
  assert.equal(second.accumulated_after, 5);
  assert.notEqual(second.consumption_id, first.consumption_id);
});

test('budget consumption refuses non-positive amounts, divergent currency, ceiling excess and bad timestamps', () => {
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const base = { reservation, consumptions: [] as const, consumed_at: CONSUMED_AT };
  for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => buildRouteBudgetConsumption({ ...base, amount, currency: 'USD' }),
      /valor finito maior que zero/,
      String(amount),
    );
  }
  assert.throws(
    () => buildRouteBudgetConsumption({ ...base, amount: 1, currency: 'BRL' }),
    /Moeda divergente/,
  );
  assert.throws(
    () => buildRouteBudgetConsumption({ ...base, amount: 1, currency: 'US' }),
    /Moeda inválida/,
  );
  assert.throws(
    () => buildRouteBudgetConsumption({ ...base, amount: 10.01, currency: 'USD' }),
    /excede o teto declarado/,
  );
  // Exactly at the declared ceiling is allowed.
  const atCeiling = buildRouteBudgetConsumption({ ...base, amount: 10, currency: 'USD' });
  assert.equal(atCeiling.accumulated_after, 10);
  assert.throws(
    () => buildRouteBudgetConsumption({ reservation, consumptions: [atCeiling], amount: 0.01, currency: 'USD', consumed_at: CONSUMED_AT }),
    /excede o teto declarado/,
  );
  assert.throws(
    () => buildRouteBudgetConsumption({ ...base, amount: 1, currency: 'USD', consumed_at: 'not-a-date' }),
    /Timestamp do consumo inválido/,
  );
  // A tampered existing consumption in the chain is refused, not trusted.
  const tampered = { ...atCeiling, amount: 9 };
  assert.throws(
    () => buildRouteBudgetConsumption({ reservation, consumptions: [tampered], amount: 1, currency: 'USD', consumed_at: CONSUMED_AT }),
    /Registro de consumo de orçamento de rota inválido/,
  );
});

test('budget consumption store persists chained private records, preserves reservation and release bytes, and refuses excess', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-consume-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  await reserveRouteBudget(state, reservation);
  const directory = join(state, 'route-reservations');
  const reservationPath = join(directory, reservation.reservation_id + '.json');
  const reservationBytesBefore = await readFile(reservationPath, 'utf8');

  const first = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: CONSUMED_AT,
  });
  const createdFirst = await consumeRouteBudget(state, first);
  assert.deepEqual(createdFirst.record, first);
  assert.equal(createdFirst.accumulated_amount, 2.5);
  assert.equal(createdFirst.remaining_amount, 7.5);
  const firstName = 'consumption-' + first.consumption_id + '.json';
  assert.deepEqual((await readdir(directory)).sort(), [firstName, reservation.reservation_id + '.json'].sort());
  assert.equal((await stat(join(directory, firstName))).mode & 0o077, 0);
  const persisted = JSON.parse(await readFile(join(directory, firstName), 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.status, 'consumed_unverified');
  assert.equal(persisted.accumulated_after, 2.5);
  assert.doesNotMatch(JSON.stringify(persisted), /adapter-a|adapter-b/);

  // Second consumption sums over the accumulated persisted total.
  const second = buildRouteBudgetConsumption({
    reservation, consumptions: [first], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });
  const createdSecond = await consumeRouteBudget(state, second);
  assert.equal(createdSecond.accumulated_amount, 5);
  assert.equal(createdSecond.remaining_amount, 5);
  assert.deepEqual(await listRouteBudgetConsumptions(state), [first, second]);
  assert.deepEqual(await listRouteBudgetReservations(state), [reservation]);
  assert.deepEqual(await listRouteBudgetReleases(state), []);
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);

  // Exceeding the accumulated ceiling fails closed with no new file.
  assert.throws(
    () => buildRouteBudgetConsumption({ reservation, consumptions: [first, second], amount: 5.01, currency: 'USD', consumed_at: CONSUMED_AT }),
    /excede o teto declarado/,
  );
  assert.equal((await readdir(directory)).length, 3);

  // Exactly to the ceiling is allowed and leaves nothing remaining.
  const third = buildRouteBudgetConsumption({
    reservation, consumptions: [first, second], amount: 5, currency: 'USD', consumed_at: '2026-12-16T05:00:00.000Z',
  });
  const createdThird = await consumeRouteBudget(state, third);
  assert.equal(createdThird.accumulated_amount, 10);
  assert.equal(createdThird.remaining_amount, 0);
  assert.deepEqual(await listRouteBudgetConsumptions(state), [first, second, third]);
});

test('budget consumption store refuses absent, released, divergent and stale-chain consumptions without writing', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-consume-refuse-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const first = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: CONSUMED_AT,
  });

  // No persisted reservation: fail closed and create nothing.
  await assert.rejects(consumeRouteBudget(state, first), /não encontrada para consumo/);
  await assert.rejects(stat(join(state, 'route-reservations')));

  await reserveRouteBudget(state, reservation);
  const directory = join(state, 'route-reservations');

  // A hand-diverged echoed field is refused against the persisted reservation.
  await assert.rejects(
    consumeRouteBudget(state, { ...first, risk_level: 'L1' }),
    /divergente da reserva persistida/,
  );
  assert.deepEqual(await readdir(directory), [reservation.reservation_id + '.json']);

  // Stale chain: a second consumption built over the same snapshot as an
  // already persisted one no longer continues the chain.
  const rival = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 3, currency: 'USD', consumed_at: CONSUMED_AT,
  });
  await consumeRouteBudget(state, rival);
  await assert.rejects(consumeRouteBudget(state, first), /divergente do acumulado persistido/);
  assert.deepEqual(await listRouteBudgetConsumptions(state), [rival]);

  // A released reservation refuses consumption, even a well-formed one built
  // over the persisted chain.
  const namesBefore = (await readdir(directory)).sort();
  const release = buildRouteBudgetRelease({ reservation, released_at: RELEASED_AT });
  await releaseRouteBudget(state, release);
  const afterRelease = buildRouteBudgetConsumption({
    reservation, consumptions: [rival], amount: 1, currency: 'USD', consumed_at: '2026-12-16T06:00:00.000Z',
  });
  await assert.rejects(consumeRouteBudget(state, afterRelease), /já liberada não aceita consumo/);
  assert.deepEqual(await listRouteBudgetConsumptions(state), [rival]);
  assert.equal((await readdir(directory)).length, namesBefore.length + 1);
});

test('budget consumption store fails closed on tampered consumption and tampered reservation without affecting other listings', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-consume-tamper-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  await reserveRouteBudget(state, reservation);
  const release = buildRouteBudgetRelease({ reservation, released_at: RELEASED_AT });
  const first = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: CONSUMED_AT,
  });
  await consumeRouteBudget(state, first);
  const directory = join(state, 'route-reservations');
  const path = join(directory, 'consumption-' + first.consumption_id + '.json');
  const tampered = { ...first, amount: 9.5, accumulated_after: 9.5 };
  await writeFile(path, JSON.stringify(tampered, null, 2) + '\n', { mode: 0o600 });
  await assert.rejects(listRouteBudgetConsumptions(state), /Registro de consumo de orçamento de rota inválido/);
  await assert.rejects(consumeRouteBudget(state, first), /Registro de consumo de orçamento de rota inválido/);
  // The reservation and (empty) release listings are unaffected by the
  // tampered consumption file.
  assert.deepEqual(await listRouteBudgetReservations(state), [reservation]);
  assert.deepEqual(await listRouteBudgetReleases(state), []);

  // Restoring the consumption, a tampered reservation is detected by the
  // consumption path as well, and the release listing still parses.
  await writeFile(path, JSON.stringify(first, null, 2) + '\n', { mode: 0o600 });
  await releaseRouteBudget(state, release);
  const reservationPath = join(directory, reservation.reservation_id + '.json');
  await writeFile(reservationPath, JSON.stringify({ ...reservation, budget: { ...reservation.budget, max_estimated_cost: 999 } }, null, 2) + '\n', { mode: 0o600 });
  await assert.rejects(consumeRouteBudget(state, first), /Registro de reserva de orçamento de rota inválido/);
  assert.deepEqual(await listRouteBudgetReleases(state), [release]);
  assert.deepEqual(await listRouteBudgetConsumptions(state), [first]);
});

test('budget consumption listing is empty without state and creates nothing', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'gubern-route-consume-empty-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(parent, { recursive: true, force: true });
  });
  const missing = join(parent, 'no-state');
  assert.deepEqual(await listRouteBudgetConsumptions(missing), []);
  await mkdir(join(parent, 'present'), { mode: 0o700 });
  assert.deepEqual(await listRouteBudgetConsumptions(join(parent, 'present')), []);
  await assert.rejects(stat(join(parent, 'no-state')));
});

test('budget status projects reserved, partial, full and released states from persisted records only', () => {
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const reserved = buildRouteBudgetStatus({ reservation, releases: [], consumptions: [] });
  assert.equal(reserved.status, 'reserved');
  assert.equal(reserved.declared_ceiling, 10);
  assert.equal(reserved.currency, 'USD');
  assert.equal(reserved.accumulated_amount, 0);
  assert.equal(reserved.remaining_amount, 10);
  assert.equal(reserved.consumption_count, 0);
  assert.equal(reserved.release_id, null);
  assert.equal(reserved.released_at, null);
  assert.equal(reserved.cost_verification, 'unverified');
  assert.equal(reserved.quota_state, 'unverified');
  assert.equal(reserved.declared_ceiling_is_not_official_quota, true);
  assert.equal(reserved.dispatch_authorized, false);

  const first = buildRouteBudgetConsumption({ reservation, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: CONSUMED_AT });
  const partial = buildRouteBudgetStatus({ reservation, releases: [], consumptions: [first] });
  assert.equal(partial.status, 'partially_consumed');
  assert.equal(partial.accumulated_amount, 2.5);
  assert.equal(partial.remaining_amount, 7.5);
  assert.equal(partial.consumption_count, 1);

  const second = buildRouteBudgetConsumption({ reservation, consumptions: [first], amount: 7.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z' });
  const full = buildRouteBudgetStatus({ reservation, releases: [], consumptions: [first, second] });
  assert.equal(full.status, 'fully_consumed');
  assert.equal(full.accumulated_amount, 10);
  assert.equal(full.remaining_amount, 0);
  assert.equal(full.consumption_count, 2);

  const release = buildRouteBudgetRelease({ reservation, released_at: '2026-12-16T05:00:00.000Z' });
  const released = buildRouteBudgetStatus({ reservation, releases: [release], consumptions: [first] });
  assert.equal(released.status, 'released');
  assert.equal(released.accumulated_amount, 2.5);
  assert.equal(released.remaining_amount, 7.5);
  assert.equal(released.release_id, release.release_id);
  assert.equal(released.released_at, '2026-12-16T05:00:00.000Z');
});

test('budget status fails closed on chain, currency, binding and post-release divergences and ignores other pairs', () => {
  const reservation = buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
  const first = buildRouteBudgetConsumption({ reservation, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: CONSUMED_AT });
  const second = buildRouteBudgetConsumption({ reservation, consumptions: [first], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z' });
  // Sequence gap: the chain does not start at 1 for this reservation.
  assert.throws(
    () => buildRouteBudgetStatus({ reservation, releases: [], consumptions: [second] }),
    /cadeia de consumos da reserva/,
  );
  // Tampered amount/currency no longer recompute the consumption id.
  assert.throws(
    () => buildRouteBudgetStatus({ reservation, releases: [], consumptions: [{ ...first, amount: 9 }] }),
    /Registro de consumo de orçamento de rota inválido/,
  );
  assert.throws(
    () => buildRouteBudgetStatus({ reservation, releases: [], consumptions: [{ ...first, currency: 'BRL' }] }),
    /Registro de consumo de orçamento de rota inválido/,
  );
  // Consumption posted after the release timestamp is refused.
  const release = buildRouteBudgetRelease({ reservation, released_at: '2026-12-16T04:15:00.000Z' });
  assert.throws(
    () => buildRouteBudgetStatus({ reservation, releases: [release], consumptions: [first] }),
    /projeção do teto declarado da reserva/,
  );
  // Duplicated or tampered release binding fails closed.
  const okRelease = buildRouteBudgetRelease({ reservation, released_at: '2026-12-16T05:00:00.000Z' });
  assert.throws(
    () => buildRouteBudgetStatus({ reservation, releases: [okRelease, okRelease], consumptions: [] }),
    /projeção do teto declarado da reserva/,
  );
  assert.throws(
    () => buildRouteBudgetStatus({ reservation, releases: [{ ...okRelease, fingerprint_sha256: 'a'.repeat(64) }], consumptions: [] }),
    /Registro de baixa de orçamento de rota inválido/,
  );
  // Tampered reservation (ceiling edited without the fingerprint) is refused.
  const tamperedReservation = {
    ...reservation,
    budget: { ...reservation.budget, max_estimated_cost: 999 },
  };
  assert.throws(
    () => buildRouteBudgetStatus({ reservation: tamperedReservation, releases: [], consumptions: [] }),
    /Registro de reserva de orçamento de rota inválido/,
  );
  // Records of another task+profile pair are parsed but never summed in.
  const otherReservation = buildRouteBudgetReservation({
    resolution: resolved({ task_id: 'task_22222222-2222-4222-8222-222222222222' }),
    reserved_at: RESERVED_AT,
  });
  const otherConsumption = buildRouteBudgetConsumption({
    reservation: otherReservation, consumptions: [], amount: 4, currency: 'USD', consumed_at: CONSUMED_AT,
  });
  const otherRelease = buildRouteBudgetRelease({ reservation: otherReservation, released_at: '2026-12-16T05:00:00.000Z' });
  const scoped = buildRouteBudgetStatus({
    reservation, releases: [otherRelease], consumptions: [first, otherConsumption],
  });
  assert.equal(scoped.status, 'partially_consumed');
  assert.equal(scoped.accumulated_amount, 2.5);
  assert.equal(scoped.remaining_amount, 7.5);
  assert.equal(scoped.consumption_count, 1);
  assert.equal(scoped.release_id, null);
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
