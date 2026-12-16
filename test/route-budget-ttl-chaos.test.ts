import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS,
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
  routeBudgetReservationExpiredAt,
} from '../src/route-budget-reservation.js';
import type { RouteBudgetReservationRecord } from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Offline chaos suite for the deterministic local TTL of persisted budget
// reservations (GUB-014, Frente 99, Camada 3 C3-2): the additive
// `ttl_seconds`/`expires_at` pair must persist canonically, legacy records
// without the pair must keep validating byte-identically, tampered expiry
// fields must close every listing/projection fail-closed, an expired
// reservation must refuse new consumption and new release in both the pure
// builders/store and the CLI without mutating state, and the read-only
// `route budget` projection must classify expiry deterministically at the
// boundary instant. No official price, no network, no dispatch. See docs/29.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const TASK_C = 'task_33333333-3333-4333-8333-833333333333';
const RESERVED_AT = '2026-12-16T01:30:00.000Z';
const TTL_SECONDS = 3600;
const EXPIRES_AT = '2026-12-16T02:30:00.000Z';
const BEFORE_EXPIRY = '2026-12-16T02:29:59.999Z';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [{
    id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
    default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
    authority_domain: 'product_workspace', enabled: true,
  }],
});

const routingYaml = [
  'version: 1',
  'routes:',
  '  architecture-planning:',
  '    capability: high_reasoning',
  '    candidates: []',
  '    require_independent_review: true',
  '  complex-engineering:',
  '    capability: coding_and_tool_use',
  '    candidates: [adapter-complex]',
  '    require_independent_review: true',
  '  routine-engineering:',
  '    capability: coding_and_tool_use',
  '    candidates: [adapter-a, adapter-b]',
  '  tests-and-documentation:',
  '    capability: coding_and_validation',
  '    candidates: []',
  '  independent-review:',
  '    capability: code_review_and_security_analysis',
  '    candidates: []',
  '    require_different_runtime_or_model: true',
  'routing_rules:',
  '  - provider_and_runtime_must_be_explicitly_enabled',
  '  - validate_model_capabilities_at_dispatch',
  '  - never_route_trial_provider_to_real_customer_data',
  '  - never_route_trial_provider_to_production_business_actions',
  '  - never_proxy_consumer_subscription_credentials',
  '  - require_budget_reservation_before_start',
  '  - require_independent_review_for_security_sensitive_changes',
  '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  '  - record_route_decision_and_fallback_reason',
  '',
].join('\n');

function route(): LogicalModelRoute {
  return { profile: 'routine-engineering', capability: 'coding_and_tool_use', candidates: ['adapter-a', 'adapter-b'] };
}

function plan(taskId: string, ceiling: number): TaskPlan {
  return {
    task_id: taskId, workspace_id: 'firmvs', status: 'draft', dependencies: [],
    objective: 'TTL chaos fixture for the persisted route budget ceiling',
    context_refs: [], constraints: [], acceptance_criteria: ['metadata-only'],
    risk_level: 'L2',
    budget: { max_estimated_cost: ceiling, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  };
}

function reservationFor(taskId: string, ceiling: number, ttlSeconds?: number, reservedAt: string = RESERVED_AT) {
  return buildRouteBudgetReservation({
    resolution: resolveLogicalRoute({ route: route(), task: plan(taskId, ceiling) }),
    reserved_at: reservedAt,
    ...(ttlSeconds !== undefined ? { ttl_seconds: ttlSeconds } : {}),
  });
}

async function tempState(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-route-ttl-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  return state;
}

interface ProjectFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly directory: string;
}

async function seedProject(t: test.TestContext): Promise<ProjectFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-route-ttl-cli-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const state = join(root, '.gubern');
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  return {
    root,
    state,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') },
    directory: join(state, 'route-reservations'),
  };
}

async function writePlan(fixture: ProjectFixture, taskId: string, ceiling: number): Promise<void> {
  const content = JSON.stringify({
    task_id: taskId, workspace_id: 'firmvs', objective: 'Reserve a declared budget ceiling locally',
    status: 'draft', dependencies: [], context_refs: [], constraints: [],
    acceptance_criteria: ['metadata-only reservation'], risk_level: 'L2',
    budget: { max_estimated_cost: ceiling, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  }) + '\n';
  await writeFile(join(fixture.state, 'plans', taskId + '.json'), content, { mode: 0o600 });
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.set(relative(directory, path), await readFile(path, 'utf8'));
      else files.set(relative(directory, path), '<non-regular>');
    }
  };
  await walk(directory);
  return files;
}

async function run(fixture: ProjectFixture, args: readonly string[]) {
  const invocation = capture(fixture.root, fixture.env);
  const code = await runCli([...args], invocation.io);
  return { code, ...invocation.output() };
}

test('ttl builder: canonical expires_at, absence without ttl, bounds and boundary classification', () => {
  const withTtl = reservationFor(TASK_A, 10, TTL_SECONDS);
  assert.equal(withTtl.ttl_seconds, TTL_SECONDS);
  assert.equal(withTtl.expires_at, EXPIRES_AT);
  assert.equal(withTtl.created_at, RESERVED_AT);

  const legacy = reservationFor(TASK_A, 10);
  assert.equal('ttl_seconds' in legacy, false);
  assert.equal('expires_at' in legacy, false);
  // The v1 fingerprint covers only the ceiling fields: TTL never changes it.
  assert.equal(withTtl.fingerprint_sha256, legacy.fingerprint_sha256);
  assert.equal(withTtl.reservation_id, legacy.reservation_id);

  for (const bad of [0, -1, 1.5, Number.NaN, ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS + 1]) {
    assert.throws(() => reservationFor(TASK_A, 10, bad), /TTL da reserva inválido/);
  }
  assert.doesNotThrow(() => reservationFor(TASK_A, 10, 1));
  assert.doesNotThrow(() => reservationFor(TASK_A, 10, ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS));

  assert.equal(routeBudgetReservationExpiredAt(withTtl, BEFORE_EXPIRY), false);
  assert.equal(routeBudgetReservationExpiredAt(withTtl, EXPIRES_AT), true);
  assert.equal(routeBudgetReservationExpiredAt(withTtl, '2026-12-16T02:30:00.001Z'), true);
  assert.equal(routeBudgetReservationExpiredAt(legacy, '2999-01-01T00:00:00.000Z'), false);
  assert.throws(() => routeBudgetReservationExpiredAt(withTtl, 'não é data'), /inválido/);
});

test('ttl store: persists the window, replays with the original expires_at and refuses TTL divergence', async (t) => {
  const state = await tempState(t);
  const record = reservationFor(TASK_A, 10, TTL_SECONDS);
  const created = await reserveRouteBudget(state, record);
  assert.equal(created.created, true);
  assert.equal(created.record.expires_at, EXPIRES_AT);

  // Same TTL at a later instant: idempotent replay of the stored window.
  const replay = await reserveRouteBudget(state, reservationFor(TASK_A, 10, TTL_SECONDS, '2026-12-16T02:00:00.000Z'));
  assert.equal(replay.created, false);
  assert.equal(replay.record.expires_at, EXPIRES_AT);
  assert.equal(replay.record.created_at, RESERVED_AT);

  // Different TTL, or TTL against a legacy reservation, diverges fail-closed.
  await assert.rejects(
    reserveRouteBudget(state, reservationFor(TASK_A, 10, 7200, '2026-12-16T02:00:00.000Z')),
    /TTL difere da reserva já persistida/,
  );
  const legacyState = await tempState(t);
  await reserveRouteBudget(legacyState, reservationFor(TASK_A, 10));
  await assert.rejects(reserveRouteBudget(legacyState, record), /TTL difere da reserva já persistida/);
  await assert.rejects(reserveRouteBudget(state, reservationFor(TASK_A, 10)), /TTL difere da reserva já persistida/);

  const listed = await listRouteBudgetReservations(state);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.expires_at, EXPIRES_AT);
});

test('ttl parser chaos: tampered expiry fields close the listing fail-closed, healthy bytes recover', async (t) => {
  const state = await tempState(t);
  const record = reservationFor(TASK_A, 10, TTL_SECONDS);
  await reserveRouteBudget(state, record);
  const path = join(state, 'route-reservations', record.reservation_id + '.json');
  const healthyBytes = await readFile(path, 'utf8');

  const mutations: ReadonlyArray<readonly [string, (value: Record<string, unknown>) => void]> = [
    ['expires_at não canônico (offset)', (v) => { v.expires_at = '2026-12-16T02:30:00.000+00:00'; }],
    ['expires_at um segundo além da janela', (v) => { v.expires_at = '2026-12-16T02:30:01.000Z'; }],
    ['expires_at igual a created_at', (v) => { v.expires_at = RESERVED_AT; }],
    ['expires_at anterior a created_at', (v) => { v.expires_at = '2026-12-16T01:00:00.000Z'; }],
    ['somente ttl_seconds', (v) => { delete v.expires_at; }],
    ['somente expires_at', (v) => { delete v.ttl_seconds; }],
    ['ttl_seconds zero', (v) => { v.ttl_seconds = 0; }],
    ['ttl_seconds fracionário', (v) => { v.ttl_seconds = 3600.5; }],
    ['ttl_seconds acima do teto', (v) => { v.ttl_seconds = ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS + 1; }],
    ['ttl_seconds como string', (v) => { v.ttl_seconds = '3600'; }],
    ['expires_at como número', (v) => { v.expires_at = 1766466600000; }],
  ];
  for (const [label, mutate] of mutations) {
    const tampered = JSON.parse(healthyBytes) as Record<string, unknown>;
    mutate(tampered);
    await writeFile(path, JSON.stringify(tampered, null, 2) + '\n', { mode: 0o600 });
    await assert.rejects(listRouteBudgetReservations(state), /Registro de reserva de orçamento de rota inválido/, label);
    await writeFile(path, healthyBytes, { mode: 0o600 });
    const recovered = await listRouteBudgetReservations(state);
    assert.equal(recovered.length, 1, label);
    assert.equal(recovered[0]!.expires_at, EXPIRES_AT, label);
  }

  // Legacy bytes (Frente 57 shape, no TTL keys) keep validating identically.
  const legacyRecord = reservationFor(TASK_B, 10);
  await reserveRouteBudget(state, legacyRecord);
  const legacyBytes = await readFile(join(state, 'route-reservations', legacyRecord.reservation_id + '.json'), 'utf8');
  assert.equal(legacyBytes.includes('ttl_seconds'), false);
  assert.equal(legacyBytes.includes('expires_at'), false);
  assert.equal((await listRouteBudgetReservations(state)).length, 2);
});

test('ttl consume: builder and store refuse at/after expires_at and accept before', async (t) => {
  const state = await tempState(t);
  const reservation = reservationFor(TASK_A, 10, TTL_SECONDS);
  await reserveRouteBudget(state, reservation);

  const ok = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 2, currency: 'USD', consumed_at: BEFORE_EXPIRY,
  });
  await consumeRouteBudget(state, ok);

  assert.throws(() => buildRouteBudgetConsumption({
    reservation, consumptions: [ok], amount: 1, currency: 'USD', consumed_at: EXPIRES_AT,
  }), /Reserva de orçamento expirada não aceita consumo/);
  assert.throws(() => buildRouteBudgetConsumption({
    reservation, consumptions: [ok], amount: 1, currency: 'USD', consumed_at: '2026-12-16T03:00:00.000Z',
  }), /Reserva de orçamento expirada não aceita consumo/);

  // Store-level authority: a record built before expiry but timestamped at
  // the boundary (the consumption id does not cover `consumed_at`) is still
  // refused by the store and persists nothing.
  const bypass = buildRouteBudgetConsumption({
    reservation, consumptions: [ok], amount: 1, currency: 'USD', consumed_at: '2026-12-16T02:00:00.000Z',
  });
  await assert.rejects(
    consumeRouteBudget(state, { ...bypass, consumed_at: EXPIRES_AT }),
    /Reserva de orçamento expirada não aceita consumo/,
  );
  assert.equal((await listRouteBudgetConsumptions(state)).length, 1);
});

test('ttl release: store refuses new release at expires_at, pre-expiry release replay stays idempotent', async (t) => {
  const state = await tempState(t);
  const reservationA = reservationFor(TASK_A, 10, TTL_SECONDS);
  await reserveRouteBudget(state, reservationA);
  const releaseA = buildRouteBudgetRelease({ reservation: reservationA, released_at: BEFORE_EXPIRY });
  const created = await releaseRouteBudget(state, releaseA);
  assert.equal(created.created, true);

  const replay = await releaseRouteBudget(
    state,
    buildRouteBudgetRelease({ reservation: reservationA, released_at: '2026-12-16T05:00:00.000Z' }),
  );
  assert.equal(replay.created, false);
  assert.equal(replay.record.release_id, releaseA.release_id);
  assert.equal(replay.record.released_at, BEFORE_EXPIRY);

  const reservationB = reservationFor(TASK_B, 10, TTL_SECONDS);
  await reserveRouteBudget(state, reservationB);
  // The pure builder is a projection and does not throw; the store is the
  // expiry authority for new releases.
  const lateRelease = buildRouteBudgetRelease({ reservation: reservationB, released_at: EXPIRES_AT });
  await assert.rejects(releaseRouteBudget(state, lateRelease), /Reserva de orçamento expirada não aceita baixa nova/);
  const releases = await listRouteBudgetReleases(state);
  assert.equal(releases.some((record) => record.reservation_id === reservationB.reservation_id), false);
});

test('ttl projection: deterministic boundary, status precedence and honest fields', () => {
  const reservation = reservationFor(TASK_A, 10, TTL_SECONDS);
  const consumption = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 4, currency: 'USD', consumed_at: '2026-12-16T02:00:00.000Z',
  });
  const release = buildRouteBudgetRelease({ reservation, released_at: '2026-12-16T02:10:00.000Z' });

  const before = buildRouteBudgetStatus({
    reservation, releases: [], consumptions: [consumption], evaluated_at: BEFORE_EXPIRY,
  });
  assert.equal(before.status, 'partially_consumed');
  assert.equal(before.expired, false);
  assert.equal(before.ttl_seconds, TTL_SECONDS);
  assert.equal(before.expires_at, EXPIRES_AT);
  assert.equal(before.evaluated_at, BEFORE_EXPIRY);
  assert.equal(before.remaining_amount, 6);

  const atBoundary = buildRouteBudgetStatus({
    reservation, releases: [], consumptions: [consumption], evaluated_at: EXPIRES_AT,
  });
  assert.equal(atBoundary.status, 'expired');
  assert.equal(atBoundary.expired, true);
  assert.equal(atBoundary.remaining_amount, 6);

  // A release persisted while valid is a fact: status stays released even
  // when evaluated after the window, while `expired` remains the temporal fact.
  const released = buildRouteBudgetStatus({
    reservation, releases: [release], consumptions: [consumption], evaluated_at: '2026-12-16T09:00:00.000Z',
  });
  assert.equal(released.status, 'released');
  assert.equal(released.expired, true);
  assert.equal(released.release_id, release.release_id);

  // Expired takes precedence over fully_consumed; legacy carries nulls.
  const fullReservation = reservationFor(TASK_B, 4, TTL_SECONDS);
  const fullConsumption = buildRouteBudgetConsumption({
    reservation: fullReservation, consumptions: [], amount: 4, currency: 'USD', consumed_at: '2026-12-16T02:00:00.000Z',
  });
  const fullExpired = buildRouteBudgetStatus({
    reservation: fullReservation, releases: [], consumptions: [fullConsumption], evaluated_at: EXPIRES_AT,
  });
  assert.equal(fullExpired.status, 'expired');

  const legacy = buildRouteBudgetStatus({
    reservation: reservationFor(TASK_C, 10), releases: [], consumptions: [], evaluated_at: EXPIRES_AT,
  });
  assert.equal(legacy.status, 'reserved');
  assert.equal(legacy.ttl_seconds, null);
  assert.equal(legacy.expires_at, null);
  assert.equal(legacy.expired, false);

  assert.throws(() => buildRouteBudgetStatus({
    reservation, releases: [], consumptions: [], evaluated_at: 'amanhã',
  }), /Timestamp de avaliação/);

  // A consumption timestamped at/after expiry cannot be produced by the
  // writers; its presence closes the projection fail-closed.
  const tamperedConsumption = { ...consumption, consumed_at: EXPIRES_AT };
  assert.throws(() => buildRouteBudgetStatus({
    reservation, releases: [], consumptions: [tamperedConsumption], evaluated_at: BEFORE_EXPIRY,
  }), /projeção do teto declarado/);
  const lateRelease = buildRouteBudgetRelease({ reservation, released_at: EXPIRES_AT });
  assert.throws(() => buildRouteBudgetStatus({
    reservation, releases: [lateRelease], consumptions: [], evaluated_at: BEFORE_EXPIRY,
  }), /projeção do teto declarado/);
});

test('ttl CLI: reserve persists the window, invalid TTL writes nothing, divergent replay fails closed', async (t) => {
  const fixture = await seedProject(t);
  await writePlan(fixture, TASK_A, 10);

  for (const bad of ['0', 'abc', '1.5', '-1', '31536001', '999999999999999999999']) {
    const before = await snapshotTree(fixture.state);
    const rejected = await run(fixture, [
      'route', 'reserve', 'routine-engineering', '--task', TASK_A, '--ttl-seconds', bad,
    ]);
    assert.equal(rejected.code, 1, bad);
    assert.match(rejected.stderr, /--ttl-seconds deve ser um número inteiro/);
    assert.deepEqual(await snapshotTree(fixture.state), before, bad);
  }

  const created = await run(fixture, [
    'route', 'reserve', 'routine-engineering', '--task', TASK_A,
    '--ttl-seconds', '3600', '--output', 'json',
  ]);
  assert.equal(created.code, 0, created.stderr);
  const record = JSON.parse(created.stdout) as Record<string, unknown>;
  assert.equal(record.status, 'reserved_unverified');
  assert.equal(record.ttl_seconds, 3600);
  assert.equal(typeof record.expires_at, 'string');
  assert.equal(
    Date.parse(record.expires_at as string) - Date.parse(record.created_at as string),
    3600 * 1000,
  );
  assert.equal(record.reservation_created, true);
  const originalExpiresAt = record.expires_at;

  const replay = await run(fixture, [
    'route', 'reserve', 'routine-engineering', '--task', TASK_A,
    '--ttl-seconds', '3600', '--output', 'json',
  ]);
  assert.equal(replay.code, 0, replay.stderr);
  const replayRecord = JSON.parse(replay.stdout) as Record<string, unknown>;
  assert.equal(replayRecord.reservation_created, false);
  assert.equal(replayRecord.expires_at, originalExpiresAt);

  const before = await snapshotTree(fixture.state);
  const divergent = await run(fixture, [
    'route', 'reserve', 'routine-engineering', '--task', TASK_A, '--ttl-seconds', '7200',
  ]);
  assert.equal(divergent.code, 1);
  assert.match(divergent.stderr, /TTL difere da reserva já persistida/);
  assert.deepEqual(await snapshotTree(fixture.state), before);

  const budget = await run(fixture, ['route', 'budget', 'routine-engineering', '--task', TASK_A, '--output', 'json']);
  assert.equal(budget.code, 0, budget.stderr);
  const projection = JSON.parse(budget.stdout) as Record<string, unknown>;
  assert.equal(projection.status, 'reserved');
  assert.equal(projection.ttl_seconds, 3600);
  assert.equal(projection.expires_at, originalExpiresAt);
  assert.equal(projection.expired, false);
});

test('ttl CLI: expired reservation is classified read-only and refuses consume/release without mutating state', async (t) => {
  const fixture = await seedProject(t);
  await writePlan(fixture, TASK_A, 10);
  // Window entirely in the past (2020), whatever the run instant is.
  const reservation = reservationFor(TASK_A, 10, 60, '2020-01-01T00:00:00.000Z') as RouteBudgetReservationRecord;
  await reserveRouteBudget(fixture.state, reservation);
  const consumption = buildRouteBudgetConsumption({
    reservation, consumptions: [], amount: 3, currency: 'USD', consumed_at: '2020-01-01T00:00:30.000Z',
  });
  await consumeRouteBudget(fixture.state, consumption);

  const before = await snapshotTree(fixture.state);

  const budget = await run(fixture, ['route', 'budget', 'routine-engineering', '--task', TASK_A, '--output', 'json']);
  assert.equal(budget.code, 0, budget.stderr);
  const projection = JSON.parse(budget.stdout) as Record<string, unknown>;
  assert.equal(projection.status, 'expired');
  assert.equal(projection.expired, true);
  assert.equal(projection.expires_at, '2020-01-01T00:01:00.000Z');
  assert.equal(projection.ttl_seconds, 60);
  assert.equal(projection.accumulated_amount, 3);
  assert.equal(projection.remaining_amount, 7);
  assert.equal(typeof projection.evaluated_at, 'string');
  assert.deepEqual(await snapshotTree(fixture.state), before);

  const budgetText = await run(fixture, ['route', 'budget', 'routine-engineering', '--task', TASK_A]);
  assert.equal(budgetText.code, 0, budgetText.stderr);
  assert.match(budgetText.stdout, /expirada: restante do teto declarado liberado e não consumível/);
  assert.deepEqual(await snapshotTree(fixture.state), before);

  const consume = await run(fixture, [
    'route', 'consume', 'routine-engineering', '--task', TASK_A, '--amount', '1', '--currency', 'USD',
  ]);
  assert.equal(consume.code, 1);
  assert.match(consume.stderr, /expirada não aceita consumo/);
  assert.deepEqual(await snapshotTree(fixture.state), before);

  const release = await run(fixture, ['route', 'release', 'routine-engineering', '--task', TASK_A]);
  assert.equal(release.code, 1);
  assert.match(release.stderr, /expirada não aceita baixa nova/);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});
