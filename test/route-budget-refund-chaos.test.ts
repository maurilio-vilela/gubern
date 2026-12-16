import test from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetConsumption,
  buildRouteBudgetRefund,
  buildRouteBudgetRelease,
  buildRouteBudgetReservation,
  consumeRouteBudget,
  listRouteBudgetRefunds,
  refundRouteBudget,
  releaseRouteBudget,
  reserveRouteBudget,
  routeBudgetRefundId,
} from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Offline chaos suite for persisted budget refund records (GUB-014/GUB-017,
// Frente 100, C3-3): the refund chain of `route-reservations/` is validated
// as a whole listing before any projection or writer composes it, so
// corruption, truncation, cross-pair swaps, recomputed-but-incoherent
// chains (sequence gaps, refunded above gross consumed, divergent
// fingerprint/currency echoes, post-release refunds) must close the read of
// the affected pair fail-closed: non-zero exit, empty stdout and
// byte-identical local state, without leaking the other pair. Writers
// (`route refund`, and `route consume` which now reads the refund chain)
// likewise refuse to compose over a corrupted chain. No money movement, no
// network, no dispatch. See docs/29.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const TASK_C = 'task_33333333-3333-4333-8333-833333333333';
const RESERVED_AT = '2026-12-16T01:30:00.000Z';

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

function route(): LogicalModelRoute {
  return { profile: 'routine-engineering', capability: 'coding_and_tool_use', candidates: ['adapter-a', 'adapter-b'] };
}

function plan(taskId: string, ceiling: number): TaskPlan {
  return {
    task_id: taskId, workspace_id: 'firmvs', status: 'draft', dependencies: [],
    objective: 'Chaos fixture for persisted route budget refunds',
    context_refs: [], constraints: [], acceptance_criteria: ['metadata-only'],
    risk_level: 'L2',
    budget: { max_estimated_cost: ceiling, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  };
}

function reservationFor(taskId: string, ceiling: number, ttlSeconds?: number) {
  return buildRouteBudgetReservation({
    resolution: resolveLogicalRoute({ route: route(), task: plan(taskId, ceiling) }),
    reserved_at: RESERVED_AT,
    ...(ttlSeconds !== undefined ? { ttl_seconds: ttlSeconds } : {}),
  });
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly directory: string;
  readonly env: NodeJS.ProcessEnv;
  readonly refundA1Path: string;
  readonly refundA2Path: string;
  readonly refundB1Path: string;
  readonly reservationA: ReturnType<typeof reservationFor>;
  readonly reservationC: ReturnType<typeof reservationFor>;
  readonly releaseCPath: string;
}

// Seeds three healthy pairs through the store APIs themselves: A (ceiling
// 10, consumptions 2.5+2.5, refunds 1+1 -> net 3), B (ceiling 20,
// consumption 4, refund 1 -> net 3, the other pair) and C (ceiling 10,
// consumption 1, explicit release, no refunds).
async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-route-refund-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const directory = join(state, 'route-reservations');

  const reservationA = reservationFor(TASK_A, 10);
  await reserveRouteBudget(state, reservationA);
  const consumptionA1 = buildRouteBudgetConsumption({
    reservation: reservationA, consumptions: [], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:30:00.000Z',
  });
  await consumeRouteBudget(state, consumptionA1);
  const consumptionA2 = buildRouteBudgetConsumption({
    reservation: reservationA, consumptions: [consumptionA1], amount: 2.5, currency: 'USD', consumed_at: '2026-12-16T04:45:00.000Z',
  });
  await consumeRouteBudget(state, consumptionA2);
  const refundA1 = buildRouteBudgetRefund({
    reservation: reservationA, consumptions: [consumptionA1, consumptionA2], refunds: [], amount: 1, currency: 'USD',
    refunded_at: '2026-12-16T05:00:00.000Z',
  });
  await refundRouteBudget(state, refundA1);
  const refundA2 = buildRouteBudgetRefund({
    reservation: reservationA, consumptions: [consumptionA1, consumptionA2], refunds: [refundA1], amount: 1, currency: 'USD',
    refunded_at: '2026-12-16T05:15:00.000Z',
  });
  await refundRouteBudget(state, refundA2);

  const reservationB = reservationFor(TASK_B, 20);
  await reserveRouteBudget(state, reservationB);
  const consumptionB1 = buildRouteBudgetConsumption({
    reservation: reservationB, consumptions: [], amount: 4, currency: 'USD', consumed_at: '2026-12-16T04:30:00.000Z',
  });
  await consumeRouteBudget(state, consumptionB1);
  const refundB1 = buildRouteBudgetRefund({
    reservation: reservationB, consumptions: [consumptionB1], refunds: [], amount: 1, currency: 'USD',
    refunded_at: '2026-12-16T05:00:00.000Z',
  });
  await refundRouteBudget(state, refundB1);

  const reservationC = reservationFor(TASK_C, 10);
  await reserveRouteBudget(state, reservationC);
  const consumptionC1 = buildRouteBudgetConsumption({
    reservation: reservationC, consumptions: [], amount: 1, currency: 'USD', consumed_at: '2026-12-16T02:00:00.000Z',
  });
  await consumeRouteBudget(state, consumptionC1);
  const releaseC = buildRouteBudgetRelease({ reservation: reservationC, released_at: '2026-12-16T03:00:00.000Z' });
  await releaseRouteBudget(state, releaseC);

  return {
    root,
    state,
    directory,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') },
    refundA1Path: join(directory, 'refund-' + refundA1.refund_id + '.json'),
    refundA2Path: join(directory, 'refund-' + refundA2.refund_id + '.json'),
    refundB1Path: join(directory, 'refund-' + refundB1.refund_id + '.json'),
    reservationA,
    reservationC,
    releaseCPath: join(directory, 'release-' + releaseC.release_id + '.json'),
  };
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

const budgetArgs = (taskId: string) => ['route', 'budget', 'routine-engineering', '--task', taskId, '--output', 'json'];

async function readBudget(fixture: ChaosFixture, taskId: string) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(budgetArgs(taskId), run.io);
  return { run, code };
}

// Runs the healthy read, applies the corruption, proves the closed failure
// (non-zero exit, empty stdout, byte-identical state, no other-pair task
// leakage), restores the original bytes and proves the healthy path again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  taskId: string,
  healthySentinel: string,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
  forbiddenSentinels: string[] = [],
): Promise<void> {
  const healthy = await readBudget(fixture, taskId);
  assert.equal(healthy.code, 0, healthy.run.output().stderr);
  assert.match(healthy.run.output().stdout, new RegExp(healthySentinel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  const closed = await readBudget(fixture, taskId);
  assert.equal(closed.code, 1);
  assert.equal(closed.run.output().stdout, '');
  assert.notEqual(closed.run.output().stderr, '');
  for (const sentinel of forbiddenSentinels) {
    assert.equal(closed.run.output().stdout.includes(sentinel), false);
    assert.equal(closed.run.output().stderr.includes(sentinel), false);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  const again = await readBudget(fixture, taskId);
  assert.equal(again.code, 0, again.run.output().stderr);
  assert.match(again.run.output().stdout, new RegExp(healthySentinel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

async function rewritten(
  path: string,
  mutate: (record: Record<string, unknown>) => void,
): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  const record = JSON.parse(original) as Record<string, unknown>;
  mutate(record);
  await writeJson(path, record);
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

function flipHex(value: string): string {
  return (value[0] === '0' ? '1' : '0') + value.slice(1);
}

function recomputeRefundId(record: Record<string, unknown>): void {
  record.refund_id = routeBudgetRefundId({
    reservation_id: record.reservation_id as string,
    fingerprint_sha256: record.fingerprint_sha256 as string,
    sequence: record.sequence as number,
    refunded_before: record.refunded_before as number,
    amount: record.amount as number,
    currency: record.currency as string,
  });
}

test('chaos control: healthy refund projections stay read-only and isolate each pair', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.state);

  const a = await readBudget(fixture, TASK_A);
  assert.equal(a.code, 0, a.run.output().stderr);
  const projectionA = JSON.parse(a.run.output().stdout) as Record<string, unknown>;
  assert.equal(projectionA.status, 'partially_consumed');
  assert.equal(projectionA.gross_consumed_amount, 5);
  assert.equal(projectionA.refunded_amount, 2);
  assert.equal(projectionA.accumulated_amount, 3);
  assert.equal(projectionA.remaining_amount, 7);
  assert.equal(projectionA.consumption_count, 2);
  assert.equal(projectionA.refund_count, 2);

  const b = await readBudget(fixture, TASK_B);
  assert.equal(b.code, 0, b.run.output().stderr);
  const projectionB = JSON.parse(b.run.output().stdout) as Record<string, unknown>;
  assert.equal(projectionB.gross_consumed_amount, 4);
  assert.equal(projectionB.refunded_amount, 1);
  assert.equal(projectionB.accumulated_amount, 3);
  assert.equal(projectionB.remaining_amount, 17);

  const c = await readBudget(fixture, TASK_C);
  assert.equal(c.code, 0, c.run.output().stderr);
  assert.match(c.run.output().stdout, /"status": "released"/);
  const projectionC = JSON.parse(c.run.output().stdout) as Record<string, unknown>;
  assert.equal(projectionC.refund_count, 0);
  assert.equal(projectionC.refunded_amount, 0);

  assert.deepEqual(await snapshotTree(fixture.state), before);
});

test('chaos: refund record corruption closes the affected projection', async (t) => {
  await t.test('estorno truncado', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      const original = await readFile(fixture.refundA1Path, 'utf8');
      await writeFile(fixture.refundA1Path, original.slice(0, 30), { mode: 0o600 });
      return async () => { await writeFile(fixture.refundA1Path, original, { mode: 0o600 }); };
    }, [TASK_B]);
  });

  await t.test('valor editado sem recalcular o id', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      return rewritten(fixture.refundA1Path, (r) => { r.amount = 2; });
    }, [TASK_B]);
  });

  await t.test('acumulado editado com id recalculado não recomputa', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      return rewritten(fixture.refundA1Path, (r) => {
        r.refunded_before = 0;
        r.amount = 2;
        r.refunded_after = 99;
        recomputeRefundId(r);
      });
    }, [TASK_B]);
  });

  await t.test('campo desconhecido no estorno', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      return rewritten(fixture.refundA1Path, (r) => { r.nota = 'adulterado'; });
    }, [TASK_B]);
  });

  await t.test('estorno com link físico extra', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      const extra = fixture.refundA1Path + '.link';
      await link(fixture.refundA1Path, extra);
      return async () => { await rm(extra); };
    }, [TASK_B]);
  });
});

test('chaos: coherent-looking but incoherent refund chains close the projection', async (t) => {
  await t.test('elo removido deixa sequência lacunar', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      const original = await readFile(fixture.refundA1Path, 'utf8');
      await rm(fixture.refundA1Path);
      return async () => { await writeFile(fixture.refundA1Path, original, { mode: 0o600 }); };
    }, [TASK_B]);
  });

  await t.test('total estornado acima do bruto consumido com ids recalculados', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      // Rewrite refund A1 as a single coherent 99 refund (id recomputed,
      // chain arithmetic coherent) and drop A2: only the gross bound fails.
      const original1 = await readFile(fixture.refundA1Path, 'utf8');
      const original2 = await readFile(fixture.refundA2Path, 'utf8');
      const record = JSON.parse(original1) as Record<string, unknown>;
      record.amount = 99;
      record.refunded_before = 0;
      record.refunded_after = 99;
      recomputeRefundId(record);
      const overPath = join(fixture.directory, 'refund-' + record.refund_id + '.json');
      await rm(fixture.refundA1Path);
      await rm(fixture.refundA2Path);
      await writeJson(overPath, record);
      return async () => {
        await rm(overPath);
        await writeFile(fixture.refundA1Path, original1, { mode: 0o600 });
        await writeFile(fixture.refundA2Path, original2, { mode: 0o600 });
      };
    }, [TASK_B]);
  });

  await t.test('fingerprint divergente com id recalculado', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      return rewritten(fixture.refundA1Path, (r) => {
        r.fingerprint_sha256 = flipHex(r.fingerprint_sha256 as string);
        recomputeRefundId(r);
      });
    }, [TASK_B]);
  });

  await t.test('moeda divergente do teto com id recalculado', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      return rewritten(fixture.refundA1Path, (r) => {
        r.currency = 'BRL';
        recomputeRefundId(r);
      });
    }, [TASK_B]);
  });

  await t.test('arquivos de estorno de A e B trocados', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_A, '"refunded_amount": 2', async () => {
      const originalA = await readFile(fixture.refundA1Path, 'utf8');
      const originalB = await readFile(fixture.refundB1Path, 'utf8');
      await writeFile(fixture.refundA1Path, originalB, { mode: 0o600 });
      await writeFile(fixture.refundB1Path, originalA, { mode: 0o600 });
      return async () => {
        await writeFile(fixture.refundA1Path, originalA, { mode: 0o600 });
        await writeFile(fixture.refundB1Path, originalB, { mode: 0o600 });
      };
    }, [TASK_B]);
  });

  await t.test('estorno posterior à baixa persistida', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, TASK_C, '"status": "released"', async () => {
      // Hand-write a chain-coherent refund for the released pair C with a
      // timestamp after the persisted release (03:00): writers refuse this,
      // so the projection must close instead of netting it.
      const refund = {
        schema_version: 1,
        refund_id: '',
        reservation_id: fixture.reservationC.reservation_id,
        fingerprint_sha256: fixture.reservationC.fingerprint_sha256,
        logical_profile: fixture.reservationC.logical_profile,
        capability: fixture.reservationC.capability,
        workspace_id: fixture.reservationC.workspace_id,
        task_id: fixture.reservationC.task_id,
        risk_level: fixture.reservationC.risk_level,
        sequence: 1,
        amount: 1,
        currency: 'USD',
        refunded_before: 0,
        refunded_after: 1,
        status: 'refunded_unverified',
        cost_verification: 'unverified',
        quota_state: 'unverified',
        declared_ceiling_is_not_official_quota: true,
        refunded_at: '2026-12-16T04:00:00.000Z',
        dispatch_authorized: false,
      } as Record<string, unknown>;
      recomputeRefundId(refund);
      const path = join(fixture.directory, 'refund-' + refund.refund_id + '.json');
      await writeJson(path, refund);
      return async () => { await rm(path); };
    }, [TASK_A]);
  });
});

test('chaos: writers refuse to compose over a corrupted refund chain without mutating state', async (t) => {
  const fixture = await seed(t);
  const original = await readFile(fixture.refundA1Path, 'utf8');
  await writeFile(fixture.refundA1Path, original.slice(0, 30), { mode: 0o600 });
  const corrupted = await snapshotTree(fixture.state);
  try {
    await assert.rejects(listRouteBudgetRefunds(fixture.state), /inválido/);

    const refundRun = capture(fixture.root, fixture.env);
    const refundCode = await runCli(
      ['route', 'refund', 'routine-engineering', '--task', TASK_A, '--amount', '1', '--currency', 'USD'],
      refundRun.io,
    );
    assert.equal(refundCode, 1);
    assert.equal(refundRun.output().stdout, '');
    assert.match(refundRun.output().stderr, /inválido/);

    const consumeRun = capture(fixture.root, fixture.env);
    const consumeCode = await runCli(
      ['route', 'consume', 'routine-engineering', '--task', TASK_A, '--amount', '1', '--currency', 'USD'],
      consumeRun.io,
    );
    assert.equal(consumeCode, 1);
    assert.equal(consumeRun.output().stdout, '');
    assert.match(consumeRun.output().stderr, /inválido/);

    assert.deepEqual(await snapshotTree(fixture.state), corrupted);
  } finally {
    await writeFile(fixture.refundA1Path, original, { mode: 0o600 });
  }
  assert.equal((await listRouteBudgetRefunds(fixture.state)).length, 3);
});
