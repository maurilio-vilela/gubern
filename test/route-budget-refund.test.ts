import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetConsumption,
  buildRouteBudgetRefund,
  buildRouteBudgetRelease,
  buildRouteBudgetReservation,
  buildRouteBudgetStatus,
  consumeRouteBudget,
  listRouteBudgetConsumptions,
  listRouteBudgetRefunds,
  listRouteBudgetReleases,
  listRouteBudgetReservations,
  refundRouteBudget,
  releaseRouteBudget,
  reserveRouteBudget,
  routeBudgetRefundId,
} from '../src/route-budget-reservation.js';
import type { RouteBudgetConsumptionRecord } from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Auditable local refund of persisted budget consumption (GUB-014, Frente
// 100, Camada 3 C3-3): `route refund` is a separate append-only record
// chain reversing part of the effectively consumed amount against an active
// persisted reservation — never rewriting a consumption, never exceeding
// the gross consumed total, fail-closed under released/expired/corrupt
// reservations, reflected as net (gross minus refunded) in consumption
// results and in the read-only `route budget` projection. No money moves,
// no official price, no network, no dispatch. See docs/29.

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const RESERVED_AT = '2026-12-16T01:30:00.000Z';
const CONSUMED_AT = '2026-12-16T04:30:00.000Z';
const REFUNDED_AT = '2026-12-16T05:30:00.000Z';
const RELEASED_AT = '2026-12-16T06:00:00.000Z';

function route(): LogicalModelRoute {
  return {
    profile: 'routine-engineering',
    capability: 'coding_and_tool_use',
    candidates: ['adapter-a', 'adapter-b'],
  };
}

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'Refund a declared budget consumption locally',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only refund'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function resolved() {
  return resolveLogicalRoute({ route: route(), task: plan() });
}

function reservation(ttlSeconds?: number) {
  return buildRouteBudgetReservation({
    resolution: resolved(),
    reserved_at: RESERVED_AT,
    ...(ttlSeconds !== undefined ? { ttl_seconds: ttlSeconds } : {}),
  });
}

function consumptionOf(record: ReturnType<typeof reservation>, amount: number, prior: readonly RouteBudgetConsumptionRecord[] = []) {
  return buildRouteBudgetConsumption({
    reservation: record, consumptions: prior, amount, currency: 'USD', consumed_at: CONSUMED_AT,
  });
}

async function tempState(t: test.TestContext): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-refund-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(state, { recursive: true, force: true });
  });
  return state;
}

test('budget refund projects a chained append-only metadata-only record bound to the persisted reservation', () => {
  const record = reservation();
  const first = consumptionOf(record, 2.5);
  const second = buildRouteBudgetConsumption({
    reservation: record, consumptions: [first], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });

  const refund = buildRouteBudgetRefund({
    reservation: record, consumptions: [first, second], refunds: [], amount: 2, currency: 'usd', refunded_at: REFUNDED_AT,
  });
  assert.equal(refund.schema_version, 1);
  assert.equal(refund.reservation_id, record.reservation_id);
  assert.equal(refund.fingerprint_sha256, record.fingerprint_sha256);
  assert.equal(refund.logical_profile, 'routine-engineering');
  assert.equal(refund.capability, 'coding_and_tool_use');
  assert.equal(refund.workspace_id, 'firmvs');
  assert.equal(refund.task_id, TASK);
  assert.equal(refund.risk_level, 'L2');
  assert.equal(refund.sequence, 1);
  assert.equal(refund.amount, 2);
  assert.equal(refund.currency, 'USD');
  assert.equal(refund.refunded_before, 0);
  assert.equal(refund.refunded_after, 2);
  assert.equal(refund.status, 'refunded_unverified');
  assert.equal(refund.cost_verification, 'unverified');
  assert.equal(refund.quota_state, 'unverified');
  assert.equal(refund.declared_ceiling_is_not_official_quota, true);
  assert.equal(refund.refunded_at, REFUNDED_AT);
  assert.equal(refund.dispatch_authorized, false);
  assert.match(refund.refund_id, /^[a-f0-9]{64}$/);
  assert.equal(routeBudgetRefundId({
    reservation_id: refund.reservation_id, fingerprint_sha256: refund.fingerprint_sha256,
    sequence: 1, refunded_before: 0, amount: 2, currency: 'USD',
  }), refund.refund_id);
  assert.doesNotMatch(JSON.stringify(refund), /adapter-a|adapter-b|selected_candidate|fallback/);

  // A second partial refund chains over the validated refunded total;
  // repeating the same value is a new refund, never a replay. Refunding the
  // whole gross consumed amount is allowed (total refund, never above gross).
  const chained = buildRouteBudgetRefund({
    reservation: record, consumptions: [first, second], refunds: [refund], amount: 3, currency: 'USD',
    refunded_at: '2026-12-16T05:45:00.000Z',
  });
  assert.equal(chained.sequence, 2);
  assert.equal(chained.refunded_before, 2);
  assert.equal(chained.refunded_after, 5);
  assert.notEqual(chained.refund_id, refund.refund_id);
});

test('budget refund refuses invalid amounts, divergent currency, excess over gross consumed and tampered chains', () => {
  const record = reservation();
  const consumed = consumptionOf(record, 2.5);
  const base = { reservation: record, consumptions: [consumed], refunds: [], refunded_at: REFUNDED_AT };
  for (const amount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => buildRouteBudgetRefund({ ...base, amount, currency: 'USD' }),
      /valor finito maior que zero/,
      String(amount),
    );
  }
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, amount: 1, currency: 'BRL' }),
    /Moeda divergente/,
  );
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, amount: 1, currency: 'US' }),
    /Moeda inválida/,
  );
  // Above the gross effectively consumed (2.5) fails closed; exactly the
  // gross amount is a permitted total refund.
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, amount: 2.51, currency: 'USD' }),
    /excede o valor efetivamente consumido/,
  );
  const total = buildRouteBudgetRefund({ ...base, amount: 2.5, currency: 'USD' });
  assert.equal(total.refunded_after, 2.5);
  // No consumption at all: any refund exceeds the effectively consumed zero.
  assert.throws(
    () => buildRouteBudgetRefund({ reservation: record, consumptions: [], refunds: [], amount: 0.01, currency: 'USD', refunded_at: REFUNDED_AT }),
    /excede o valor efetivamente consumido/,
  );
  // The refunded chain total is bounded too: a second refund past gross fails.
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, refunds: [total], amount: 0.01, currency: 'USD' }),
    /excede o valor efetivamente consumido/,
  );
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, amount: 1, currency: 'USD', refunded_at: 'not-a-date' }),
    /Timestamp do estorno inválido/,
  );
  // Tampered existing records in either chain are refused, not trusted.
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, consumptions: [{ ...consumed, amount: 9 }], amount: 1, currency: 'USD' }),
    /Registro de consumo de orçamento de rota inválido/,
  );
  assert.throws(
    () => buildRouteBudgetRefund({ ...base, refunds: [{ ...total, amount: 1 }], amount: 1, currency: 'USD' }),
    /Registro de estorno de orçamento de rota inválido/,
  );
});

test('budget refund builder and store refuse refunds at or after deterministic expiry', async (t) => {
  const record = reservation(3600); // expires 2026-12-16T02:30:00.000Z
  assert.equal(record.expires_at, '2026-12-16T02:30:00.000Z');
  const consumed = buildRouteBudgetConsumption({
    reservation: record, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T02:00:00.000Z',
  });
  assert.throws(
    () => buildRouteBudgetRefund({
      reservation: record, consumptions: [consumed], refunds: [], amount: 1, currency: 'USD',
      refunded_at: '2026-12-16T02:30:00.000Z',
    }),
    /expirada não aceita estorno/,
  );
  assert.doesNotThrow(() => buildRouteBudgetRefund({
    reservation: record, consumptions: [consumed], refunds: [], amount: 1, currency: 'USD',
    refunded_at: '2026-12-16T02:29:59.999Z',
  }));

  // The store is the expiry authority for hand-mounted records too: the
  // refund id does not cover `refunded_at`, so a mutated timestamp that
  // only the store can judge against the persisted window is refused.
  const state = await tempState(t);
  await reserveRouteBudget(state, record);
  await consumeRouteBudget(state, consumed);
  const valid = buildRouteBudgetRefund({
    reservation: record, consumptions: [consumed], refunds: [], amount: 1, currency: 'USD',
    refunded_at: '2026-12-16T02:15:00.000Z',
  });
  await assert.rejects(
    refundRouteBudget(state, { ...valid, refunded_at: '2026-12-16T02:30:00.000Z' }),
    /expirada não aceita estorno/,
  );
  assert.deepEqual(await listRouteBudgetRefunds(state), []);
});

test('budget refund store persists chained private records and returns net totals without rewriting other records', async (t) => {
  const state = await tempState(t);
  const record = reservation();
  await reserveRouteBudget(state, record);
  const directory = join(state, 'route-reservations');
  const reservationBytesBefore = await readFile(join(directory, record.reservation_id + '.json'), 'utf8');

  const first = consumptionOf(record, 2.5);
  await consumeRouteBudget(state, first);
  const second = buildRouteBudgetConsumption({
    reservation: record, consumptions: [first], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });
  await consumeRouteBudget(state, second);
  const consumptionBytesBefore = await readFile(join(directory, 'consumption-' + second.consumption_id + '.json'), 'utf8');

  const refund = buildRouteBudgetRefund({
    reservation: record, consumptions: [first, second], refunds: [], amount: 2, currency: 'USD', refunded_at: REFUNDED_AT,
  });
  const created = await refundRouteBudget(state, refund);
  assert.deepEqual(created.record, refund);
  assert.equal(created.refunded_amount, 2);
  assert.equal(created.gross_consumed_amount, 5);
  assert.equal(created.net_consumed_amount, 3);
  assert.equal(created.remaining_amount, 7);
  const refundName = 'refund-' + refund.refund_id + '.json';
  assert.deepEqual((await readdir(directory)).sort(), [
    'consumption-' + first.consumption_id + '.json',
    'consumption-' + second.consumption_id + '.json',
    refundName,
    record.reservation_id + '.json',
  ].sort());
  assert.equal((await stat(join(directory, refundName))).mode & 0o077, 0);
  const persisted = JSON.parse(await readFile(join(directory, refundName), 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.status, 'refunded_unverified');
  assert.equal(persisted.refunded_after, 2);
  assert.doesNotMatch(JSON.stringify(persisted), /adapter-a|adapter-b/);
  assert.deepEqual(await listRouteBudgetRefunds(state), [refund]);
  assert.deepEqual(await listRouteBudgetConsumptions(state), [first, second]);
  assert.deepEqual(await listRouteBudgetReservations(state), [record]);
  assert.equal(await readFile(join(directory, record.reservation_id + '.json'), 'utf8'), reservationBytesBefore);
  assert.equal(await readFile(join(directory, 'consumption-' + second.consumption_id + '.json'), 'utf8'), consumptionBytesBefore);

  // Submitting the very same record again is not an idempotent replay: the
  // chain already moved, so it fails closed with no new file.
  await assert.rejects(refundRouteBudget(state, refund), /divergente do acumulado persistido/);
  assert.deepEqual(await listRouteBudgetRefunds(state), [refund]);

  // A second refund chains over the persisted refunded total to a total
  // refund of everything effectively consumed.
  const chained = buildRouteBudgetRefund({
    reservation: record, consumptions: [first, second], refunds: [refund], amount: 3, currency: 'USD',
    refunded_at: '2026-12-16T05:45:00.000Z',
  });
  const createdChained = await refundRouteBudget(state, chained);
  assert.equal(createdChained.refunded_amount, 5);
  assert.equal(createdChained.net_consumed_amount, 0);
  assert.equal(createdChained.remaining_amount, 10);
  assert.deepEqual(await listRouteBudgetRefunds(state), [refund, chained]);
});

test('budget refund store refuses absent, released, divergent, stale-chain and gross-exceeding refunds without writing', async (t) => {
  const state = await tempState(t);
  const record = reservation();
  const consumed = consumptionOf(record, 2.5);
  const refund = buildRouteBudgetRefund({
    reservation: record, consumptions: [consumed], refunds: [], amount: 1, currency: 'USD', refunded_at: REFUNDED_AT,
  });

  // No persisted reservation: fail closed and create nothing.
  await assert.rejects(refundRouteBudget(state, refund), /não encontrada para estorno/);
  await assert.rejects(stat(join(state, 'route-reservations')));

  await reserveRouteBudget(state, record);
  await consumeRouteBudget(state, consumed);
  const directory = join(state, 'route-reservations');

  // A hand-diverged echoed field is refused against the persisted reservation.
  await assert.rejects(
    refundRouteBudget(state, { ...refund, risk_level: 'L1' }),
    /divergente da reserva persistida/,
  );
  assert.deepEqual((await readdir(directory)).sort(), [
    'consumption-' + consumed.consumption_id + '.json',
    record.reservation_id + '.json',
  ].sort());

  // Stale chain: a refund built over an empty snapshot no longer continues
  // the persisted refund chain after a rival refund lands first.
  const rival = buildRouteBudgetRefund({
    reservation: record, consumptions: [consumed], refunds: [], amount: 0.5, currency: 'USD', refunded_at: REFUNDED_AT,
  });
  await refundRouteBudget(state, rival);
  await assert.rejects(refundRouteBudget(state, refund), /divergente do acumulado persistido/);
  assert.deepEqual(await listRouteBudgetRefunds(state), [rival]);

  // A refund claiming more than the persisted gross consumed fails closed
  // at the store even though it was well-formed over a richer snapshot.
  const second = buildRouteBudgetConsumption({
    reservation: record, consumptions: [consumed], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });
  const tooMuch = buildRouteBudgetRefund({
    reservation: record, consumptions: [consumed, second], refunds: [rival], amount: 4.5, currency: 'USD', refunded_at: REFUNDED_AT,
  });
  await assert.rejects(refundRouteBudget(state, tooMuch), /excede o valor efetivamente consumido/);
  assert.deepEqual(await listRouteBudgetRefunds(state), [rival]);

  // A released reservation refuses refunds, even a well-formed one built
  // over the persisted chains.
  const release = buildRouteBudgetRelease({ reservation: record, released_at: RELEASED_AT });
  await releaseRouteBudget(state, release);
  const afterRelease = buildRouteBudgetRefund({
    reservation: record, consumptions: [consumed], refunds: [rival], amount: 1, currency: 'USD',
    refunded_at: '2026-12-16T07:00:00.000Z',
  });
  await assert.rejects(refundRouteBudget(state, afterRelease), /já liberada não aceita estorno/);
  assert.deepEqual(await listRouteBudgetRefunds(state), [rival]);
});

test('budget projection composes gross, refunded and net amounts and refuses incoherent refund chains', () => {
  const record = reservation();
  const first = consumptionOf(record, 2.5);
  const second = buildRouteBudgetConsumption({
    reservation: record, consumptions: [first], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });
  const refund = buildRouteBudgetRefund({
    reservation: record, consumptions: [first, second], refunds: [], amount: 2, currency: 'USD', refunded_at: REFUNDED_AT,
  });

  const partial = buildRouteBudgetStatus({ reservation: record, releases: [], consumptions: [first, second], refunds: [refund] });
  assert.equal(partial.status, 'partially_consumed');
  assert.equal(partial.gross_consumed_amount, 5);
  assert.equal(partial.refunded_amount, 2);
  assert.equal(partial.accumulated_amount, 3);
  assert.equal(partial.remaining_amount, 7);
  assert.equal(partial.consumption_count, 2);
  assert.equal(partial.refund_count, 1);

  // Legacy callers that pass no refunds keep the gross-only projection.
  const legacy = buildRouteBudgetStatus({ reservation: record, releases: [], consumptions: [first, second] });
  assert.equal(legacy.gross_consumed_amount, 5);
  assert.equal(legacy.refunded_amount, 0);
  assert.equal(legacy.accumulated_amount, 5);
  assert.equal(legacy.refund_count, 0);

  // Fully refunded: net zero with consumption history stays
  // partially_consumed (history is a fact), nothing remains consumed.
  const total = buildRouteBudgetRefund({
    reservation: record, consumptions: [first, second], refunds: [refund], amount: 3, currency: 'USD',
    refunded_at: '2026-12-16T05:45:00.000Z',
  });
  const fullyRefunded = buildRouteBudgetStatus({
    reservation: record, releases: [], consumptions: [first, second], refunds: [refund, total],
  });
  assert.equal(fullyRefunded.status, 'partially_consumed');
  assert.equal(fullyRefunded.accumulated_amount, 0);
  assert.equal(fullyRefunded.remaining_amount, 10);
  assert.equal(fullyRefunded.refund_count, 2);

  // A coherent-looking refund above the gross consumed fails closed.
  const overGross = {
    ...refund, amount: 99, refunded_after: 99,
    refund_id: routeBudgetRefundId({
      reservation_id: refund.reservation_id, fingerprint_sha256: refund.fingerprint_sha256,
      sequence: 1, refunded_before: 0, amount: 99, currency: 'USD',
    }),
  };
  assert.throws(
    () => buildRouteBudgetStatus({ reservation: record, releases: [], consumptions: [first, second], refunds: [overGross] }),
    /inválido/,
  );
  // A refund timestamped after the release cannot exist through the
  // writers, so its presence fails the projection closed.
  const release = buildRouteBudgetRelease({ reservation: record, released_at: RELEASED_AT });
  assert.throws(
    () => buildRouteBudgetStatus({
      reservation: record, releases: [release], consumptions: [first],
      refunds: [{ ...refund, refunded_at: '2026-12-16T07:00:00.000Z' }],
    }),
    /inválido/,
  );
});

test('refunded headroom can be consumed again up to the declared ceiling on the net amount', async (t) => {
  const state = await tempState(t);
  const record = reservation();
  await reserveRouteBudget(state, record);
  const full = consumptionOf(record, 10);
  await consumeRouteBudget(state, full);

  // Without refunds known, the gross bound still refuses any new consumption.
  assert.throws(
    () => buildRouteBudgetConsumption({
      reservation: record, consumptions: [full], amount: 0.01, currency: 'USD', consumed_at: '2026-12-16T05:00:00.000Z',
    }),
    /excede o teto declarado/,
  );

  const refund = buildRouteBudgetRefund({
    reservation: record, consumptions: [full], refunds: [], amount: 4, currency: 'USD', refunded_at: REFUNDED_AT,
  });
  await refundRouteBudget(state, refund);

  // Net is 6: consuming 4 more reaches exactly the ceiling on the net
  // amount (gross chain total 14), while 4.01 exceeds it.
  assert.throws(
    () => buildRouteBudgetConsumption({
      reservation: record, consumptions: [full], refunds: [refund], amount: 4.01, currency: 'USD',
      consumed_at: '2026-12-16T05:45:00.000Z',
    }),
    /excede o teto declarado/,
  );
  const again = buildRouteBudgetConsumption({
    reservation: record, consumptions: [full], refunds: [refund], amount: 4, currency: 'USD',
    consumed_at: '2026-12-16T05:45:00.000Z',
  });
  assert.equal(again.accumulated_before, 10);
  assert.equal(again.accumulated_after, 14);
  const created = await consumeRouteBudget(state, again);
  assert.equal(created.accumulated_amount, 14);
  assert.equal(created.refunded_amount, 4);
  assert.equal(created.net_consumed_amount, 10);
  assert.equal(created.remaining_amount, 0);

  const projection = buildRouteBudgetStatus({
    reservation: record, releases: [], consumptions: [full, again], refunds: [refund],
  });
  assert.equal(projection.status, 'fully_consumed');
  assert.equal(projection.gross_consumed_amount, 14);
  assert.equal(projection.refunded_amount, 4);
  assert.equal(projection.accumulated_amount, 10);
});

// --- CLI surface --------------------------------------------------------------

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

interface CliProject {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
}

async function seedCliProject(t: test.TestContext): Promise<CliProject> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-route-refund-cli-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const state = join(root, '.gubern');
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const planContent = JSON.stringify({
    task_id: TASK, workspace_id: 'firmvs', objective: 'Refund a declared budget consumption locally',
    status: 'draft', dependencies: [], context_refs: [], constraints: [],
    acceptance_criteria: ['metadata-only refund'], risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  }) + '\n';
  await writeFile(join(state, 'plans', TASK + '.json'), planContent, { mode: 0o600 });
  return { root, state, env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') } };
}

function capture(cwd: string, env: NodeJS.ProcessEnv) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

async function runCliArgs(project: CliProject, args: readonly string[]) {
  const invocation = capture(project.root, project.env);
  const code = await runCli([...args], invocation.io);
  return { code, ...invocation.output() };
}

test('route refund CLI validates options before writing and refuses absent reservations without creating state', async (t) => {
  const project = await seedCliProject(t);
  const cases: ReadonlyArray<readonly [readonly string[], RegExp]> = [
    [['route', 'refund', 'routine-engineering'], /exige --task/],
    [['route', 'refund'], /Uso inválido/],
    [['route', 'refund', 'routine-engineering', 'extra', '--task', TASK, '--amount', '1', '--currency', 'USD'], /Uso inválido/],
    [['route', 'refund', 'Routine_Engineering', '--task', TASK, '--amount', '1', '--currency', 'USD'], /Perfil lógico inválido/],
    [['route', 'refund', 'routine-engineering', '--task', 'not-a-task-id', '--amount', '1', '--currency', 'USD'], /Task ID inválido/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--currency', 'USD'], /exige --amount/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '0', '--currency', 'USD'], /número finito maior que zero/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '-1', '--currency', 'USD'], /número finito maior que zero/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', 'abc', '--currency', 'USD'], /número finito maior que zero/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1'], /exige --currency/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'US'], /três letras/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD', '--workspace', 'firmvs'], /route refund aceita somente/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD', '--output', 'yaml'], /--output aceita somente/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--amount', '1', '--currency', 'USD'], /só pode ser informad/],
    [['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD'], /não encontrada para estorno/],
    [['route', 'refund', 'unknown-profile', '--task', TASK, '--amount', '1', '--currency', 'USD'], /não encontrada para estorno/],
  ];
  for (const [args, pattern] of cases) {
    const result = await runCliArgs(project, args);
    assert.equal(result.code, 1, args.join(' '));
    assert.equal(result.stdout, '', args.join(' '));
    assert.match(result.stderr, pattern, args.join(' '));
  }
  // No failed validation created refund state (the plans seed pre-exists).
  await assert.rejects(stat(join(project.state, 'route-reservations')));
});

test('route refund CLI persists chained refunds, reflects net in budget JSON and text, and refuses excess and released refunds', async (t) => {
  const project = await seedCliProject(t);

  const reserved = await runCliArgs(project, ['route', 'reserve', 'routine-engineering', '--task', TASK]);
  assert.equal(reserved.code, 0, reserved.stderr);

  const consumed = await runCliArgs(project, ['route', 'consume', 'routine-engineering', '--task', TASK, '--amount', '6', '--currency', 'usd', '--output', 'json']);
  assert.equal(consumed.code, 0, consumed.stderr);
  const consumedJson = JSON.parse(consumed.stdout) as Record<string, unknown>;
  assert.equal(consumedJson.accumulated_amount, 6);
  assert.equal(consumedJson.refunded_amount, 0);
  assert.equal(consumedJson.net_consumed_amount, 6);
  assert.equal(consumedJson.remaining_amount, 4);

  const refunded = await runCliArgs(project, ['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '4', '--currency', 'USD', '--output', 'json']);
  assert.equal(refunded.code, 0, refunded.stderr);
  const refundJson = JSON.parse(refunded.stdout) as Record<string, unknown>;
  assert.equal(refundJson.status, 'refunded_unverified');
  assert.equal(refundJson.refund_created, true);
  assert.equal(refundJson.amount, 4);
  assert.equal(refundJson.refunded_amount, 4);
  assert.equal(refundJson.gross_consumed_amount, 6);
  assert.equal(refundJson.net_consumed_amount, 2);
  assert.equal(refundJson.remaining_amount, 8);
  assert.equal(refundJson.declared_ceiling, 10);
  assert.equal(refundJson.dispatch_authorized, false);
  assert.doesNotMatch(JSON.stringify(refundJson), /adapter-a|adapter-b|selected_candidate/);

  const budget = await runCliArgs(project, ['route', 'budget', 'routine-engineering', '--task', TASK, '--output', 'json']);
  assert.equal(budget.code, 0, budget.stderr);
  const budgetJson = JSON.parse(budget.stdout) as Record<string, unknown>;
  assert.equal(budgetJson.status, 'partially_consumed');
  assert.equal(budgetJson.accumulated_amount, 2);
  assert.equal(budgetJson.gross_consumed_amount, 6);
  assert.equal(budgetJson.refunded_amount, 4);
  assert.equal(budgetJson.remaining_amount, 8);
  assert.equal(budgetJson.consumption_count, 1);
  assert.equal(budgetJson.refund_count, 1);

  const budgetText = await runCliArgs(project, ['route', 'budget', 'routine-engineering', '--task', TASK]);
  assert.equal(budgetText.code, 0, budgetText.stderr);
  assert.match(budgetText.stdout, /acumulado local: 2 USD/);
  assert.match(budgetText.stdout, /estornado local: 4 USD/);

  // Refunding past the gross consumed amount (4 + 3 > 6) fails closed.
  const directory = join(project.state, 'route-reservations');
  const namesBefore = (await readdir(directory)).sort();
  const excess = await runCliArgs(project, ['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '3', '--currency', 'USD']);
  assert.equal(excess.code, 1);
  assert.equal(excess.stdout, '');
  assert.match(excess.stderr, /excede o valor efetivamente consumido/);
  assert.deepEqual((await readdir(directory)).sort(), namesBefore);

  // Divergent currency fails closed too.
  const divergent = await runCliArgs(project, ['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'BRL']);
  assert.equal(divergent.code, 1);
  assert.match(divergent.stderr, /Moeda divergente/);

  // The refunded headroom can be consumed again on the net amount.
  const reconsumed = await runCliArgs(project, ['route', 'consume', 'routine-engineering', '--task', TASK, '--amount', '8', '--currency', 'USD', '--output', 'json']);
  assert.equal(reconsumed.code, 0, reconsumed.stderr);
  const reconsumedJson = JSON.parse(reconsumed.stdout) as Record<string, unknown>;
  assert.equal(reconsumedJson.accumulated_amount, 14);
  assert.equal(reconsumedJson.refunded_amount, 4);
  assert.equal(reconsumedJson.net_consumed_amount, 10);
  assert.equal(reconsumedJson.remaining_amount, 0);

  // After release, refunds are refused.
  const released = await runCliArgs(project, ['route', 'release', 'routine-engineering', '--task', TASK]);
  assert.equal(released.code, 0, released.stderr);
  const afterRelease = await runCliArgs(project, ['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD']);
  assert.equal(afterRelease.code, 1);
  assert.equal(afterRelease.stdout, '');
  assert.match(afterRelease.stderr, /já liberada não aceita estorno/);
});
