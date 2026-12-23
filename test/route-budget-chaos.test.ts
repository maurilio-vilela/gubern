import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetConsumption,
  buildRouteBudgetRelease,
  buildRouteBudgetReservation,
  consumeRouteBudget,
  listRouteBudgetConsumptions,
  listRouteBudgetReservations,
  releaseRouteBudget,
  reserveRouteBudget,
  routeBudgetConsumptionId,
} from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Offline chaos/recovery suite for the persisted route-budget records
// (GUB-014/GUB-017, Frente 76): the reservation, release and consumption
// records of `route-reservations/` are validated as whole listings before
// any `route budget` projection is composed, so corruption, truncation or
// cross-pair tampering — in the addressed pair or in any other pair — must
// close the read fail-closed: non-zero exit, empty stdout and byte-identical
// local state. Individually-parseable but cross-bound records (divergent
// fingerprint, echoed workspace/currency, duplicated release, consumption
// after the release, chain over the declared ceiling) must likewise close
// the projection of the affected pair. The healthy paths stay readable and
// isolated per task+profile pair. No new command, verb or selection is
// introduced here. See docs/29.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const TASK_C = 'task_33333333-3333-4333-8333-333333333333';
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
    objective: 'Chaos fixture for the persisted route budget ceiling',
    context_refs: [], constraints: [], acceptance_criteria: ['metadata-only'],
    risk_level: 'L2',
    budget: { max_estimated_cost: ceiling, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  };
}

function reservationFor(taskId: string, ceiling: number) {
  return buildRouteBudgetReservation({
    resolution: resolveLogicalRoute({ route: route(), task: plan(taskId, ceiling) }),
    reserved_at: RESERVED_AT,
  });
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly directory: string;
  readonly env: NodeJS.ProcessEnv;
  readonly reservationAPath: string;
  readonly reservationBPath: string;
  readonly releaseCPath: string;
  readonly consumptionA1Path: string;
  readonly consumptionA2Path: string;
  readonly consumptionB1Path: string;
  readonly consumptionC1Path: string;
  readonly reservationIdA: string;
  readonly reservationIdB: string;
  readonly reservationIdC: string;
  readonly fingerprintB: string;
  readonly fingerprintC: string;
  readonly reservationC: ReturnType<typeof reservationFor>;
}

// Seeds three healthy pairs through the store APIs themselves: A (ceiling
// 10, two partial consumptions of 2.5), B (ceiling 20, one consumption of
// 4, never addressed by the chaos vectors except as the other pair) and C
// (ceiling 10, one consumption of 1 followed by an explicit release).
// AUTO-42 (C9-INV nº 2, método C9-22/AUTO-34): one shared fixture for the
// whole file instead of a fresh seed per vector. Top-level tests and
// subtests in this file run sequentially and every vector restores the
// bytes it corrupted (assertChaosCloses + the residual-files cleanup at
// the end of its test), so the healthy pass that opens each vector
// re-proves the previous restore; the file-level after() hook removes
// the tree once at the end. No assertion weakened: before/corrupted/
// after healthy passes are unchanged.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  const fixture = await sharedSeed?.catch(() => undefined);
  if (fixture) await rm(fixture.root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= seed();
  return sharedSeed;
}

async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-route-budget-chaos-'));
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

  const reservationB = reservationFor(TASK_B, 20);
  await reserveRouteBudget(state, reservationB);
  const consumptionB1 = buildRouteBudgetConsumption({
    reservation: reservationB, consumptions: [], amount: 4, currency: 'USD', consumed_at: '2026-12-16T04:30:00.000Z',
  });
  await consumeRouteBudget(state, consumptionB1);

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
    reservationAPath: join(directory, reservationA.reservation_id + '.json'),
    reservationBPath: join(directory, reservationB.reservation_id + '.json'),
    releaseCPath: join(directory, 'release-' + releaseC.release_id + '.json'),
    consumptionA1Path: join(directory, 'consumption-' + consumptionA1.consumption_id + '.json'),
    consumptionA2Path: join(directory, 'consumption-' + consumptionA2.consumption_id + '.json'),
    consumptionB1Path: join(directory, 'consumption-' + consumptionB1.consumption_id + '.json'),
    consumptionC1Path: join(directory, 'consumption-' + consumptionC1.consumption_id + '.json'),
    reservationIdA: reservationA.reservation_id,
    reservationIdB: reservationB.reservation_id,
    reservationIdC: reservationC.reservation_id,
    fingerprintB: reservationB.fingerprint_sha256,
    fingerprintC: reservationC.fingerprint_sha256,
    reservationC,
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

function flipHex(value: string): string {
  return (value[0] === '0' ? '1' : '0') + value.slice(1);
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

test('chaos control: healthy projections stay read-only and isolate each pair', async () => {
  const fixture = await sharedFixture();
  const before = await snapshotTree(fixture.state);

  const a = await readBudget(fixture, TASK_A);
  assert.equal(a.code, 0, a.run.output().stderr);
  const projectionA = JSON.parse(a.run.output().stdout) as Record<string, unknown>;
  assert.equal(projectionA.status, 'partially_consumed');
  assert.equal(projectionA.declared_ceiling, 10);
  assert.equal(projectionA.accumulated_amount, 5);
  assert.equal(projectionA.remaining_amount, 5);
  assert.equal(projectionA.consumption_count, 2);
  assert.equal(projectionA.reservation_id, fixture.reservationIdA);
  assert.equal(a.run.output().stdout.includes(TASK_B), false);
  assert.equal(a.run.output().stdout.includes(TASK_C), false);
  assert.equal(a.run.output().stdout.includes(fixture.reservationIdB), false);

  const b = await readBudget(fixture, TASK_B);
  assert.equal(b.code, 0, b.run.output().stderr);
  const projectionB = JSON.parse(b.run.output().stdout) as Record<string, unknown>;
  assert.equal(projectionB.declared_ceiling, 20);
  assert.equal(projectionB.accumulated_amount, 4);
  assert.equal(projectionB.remaining_amount, 16);
  assert.equal(projectionB.consumption_count, 1);
  assert.equal(projectionB.reservation_id, fixture.reservationIdB);
  assert.equal(b.run.output().stdout.includes(TASK_A), false);

  const c = await readBudget(fixture, TASK_C);
  assert.equal(c.code, 0, c.run.output().stderr);
  const projectionC = JSON.parse(c.run.output().stdout) as Record<string, unknown>;
  assert.equal(projectionC.status, 'released');
  assert.equal(projectionC.accumulated_amount, 1);
  assert.match(String(projectionC.release_id), /^[a-f0-9]{64}$/);
  assert.equal(c.run.output().stdout.includes(TASK_A), false);

  assert.deepEqual(await snapshotTree(fixture.state), before);
  assert.equal((await listRouteBudgetReservations(fixture.state)).length, 3);
  assert.equal((await listRouteBudgetConsumptions(fixture.state)).length, 4);
});

test('chaos: malformed reservation files close the addressed projection', async (t) => {
  const cases: Array<{ name: string; mutate: (original: string) => string }> = [
    { name: 'JSON truncado pela metade', mutate: (o) => o.slice(0, Math.floor(o.length / 2)) },
    { name: 'arquivo vazio', mutate: () => '' },
    { name: 'JSON válido mas não-objeto', mutate: () => '[1, 2, 3]\n' },
    {
      name: 'campo obrigatório removido',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; delete r.fingerprint_sha256; return JSON.stringify(r, null, 2) + '\n'; },
    },
    {
      name: 'campo extra',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; r.sentinel_extra = 'EXTRA76'; return JSON.stringify(r, null, 2) + '\n'; },
    },
    {
      name: 'teto declarado adulterado sem recalcular o fingerprint',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; (r.budget as Record<string, unknown>).max_estimated_cost = 999; return JSON.stringify(r, null, 2) + '\n'; },
    },
    {
      name: 'fingerprint adulterado',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; r.fingerprint_sha256 = flipHex(r.fingerprint_sha256 as string); return JSON.stringify(r, null, 2) + '\n'; },
    },
    {
      name: 'task_id trocado pela tarefa de outro par',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; r.task_id = TASK_B; return JSON.stringify(r, null, 2) + '\n'; },
    },
    {
      name: 'reservation_id divergente do nome do arquivo',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; r.reservation_id = flipHex(r.reservation_id as string); return JSON.stringify(r, null, 2) + '\n'; },
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async () => {
      const fixture = await sharedFixture();
      const original = await readFile(fixture.reservationAPath, 'utf8');
      await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
        await writeFile(fixture.reservationAPath, chaosCase.mutate(original), { mode: 0o600 });
        await assert.rejects(listRouteBudgetReservations(fixture.state));
        return async () => { await writeFile(fixture.reservationAPath, original, { mode: 0o600 }); };
      }, [TASK_B, TASK_C]);
    });
  }
});

test('chaos: swapping reservation filenames and tampering another pair close the projection', async (t) => {
  await t.test('nomes de arquivo das reservas A e B trocados', async () => {
    const fixture = await sharedFixture();
    const originalA = await readFile(fixture.reservationAPath, 'utf8');
    const originalB = await readFile(fixture.reservationBPath, 'utf8');
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await writeFile(fixture.reservationAPath, originalB, { mode: 0o600 });
      await writeFile(fixture.reservationBPath, originalA, { mode: 0o600 });
      return async () => {
        await writeFile(fixture.reservationAPath, originalA, { mode: 0o600 });
        await writeFile(fixture.reservationBPath, originalB, { mode: 0o600 });
      };
    }, [TASK_B]);
  });

  await t.test('fingerprint da reserva de outro par adulterado fecha a leitura de A', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      return rewritten(fixture.reservationBPath, (r) => {
        r.fingerprint_sha256 = flipHex(r.fingerprint_sha256 as string);
      });
    }, [TASK_B, TASK_C]);
  });
});

test('chaos: malformed consumption files close the addressed projection', async (t) => {
  const cases: Array<{ name: string; mutate: (original: string) => string }> = [
    { name: 'consumo truncado', mutate: (o) => o.slice(0, 40) },
    {
      name: 'campo extra no consumo',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; r.sentinel_extra = 'EXTRA76'; return JSON.stringify(r, null, 2) + '\n'; },
    },
    {
      name: 'quantia adulterada sem recalcular o vínculo',
      mutate: (o) => { const r = JSON.parse(o) as Record<string, unknown>; r.amount = 9; r.accumulated_after = 9; return JSON.stringify(r, null, 2) + '\n'; },
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async () => {
      const fixture = await sharedFixture();
      const original = await readFile(fixture.consumptionA1Path, 'utf8');
      await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
        await writeFile(fixture.consumptionA1Path, chaosCase.mutate(original), { mode: 0o600 });
        await assert.rejects(listRouteBudgetConsumptions(fixture.state));
        return async () => { await writeFile(fixture.consumptionA1Path, original, { mode: 0o600 }); };
      }, [TASK_B]);
    });
  }

  await t.test('consumo do outro par com campo extra fecha a listagem inteira', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      return rewritten(fixture.consumptionB1Path, (r) => { r.sentinel_extra = 'EXTRA76'; });
    }, [TASK_B]);
  });
});

test('chaos: consumption chain breaks close the projection', async (t) => {
  await t.test('primeiro consumo removido deixa sequência com lacuna', async () => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.consumptionA1Path, 'utf8');
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await rm(fixture.consumptionA1Path);
      await assert.rejects(listRouteBudgetConsumptions(fixture.state));
      return async () => { await writeFile(fixture.consumptionA1Path, original, { mode: 0o600 }); };
    });
  });

  await t.test('consumo rival duplicando a sequência 1 fecha a listagem', async () => {
    const fixture = await sharedFixture();
    const reservations = await listRouteBudgetReservations(fixture.state);
    const reservationA = reservations.find((r) => r.reservation_id === fixture.reservationIdA)!;
    const rival = buildRouteBudgetConsumption({
      reservation: reservationA, consumptions: [], amount: 3, currency: 'USD', consumed_at: '2026-12-16T04:30:00.000Z',
    });
    const path = join(fixture.directory, 'consumption-' + rival.consumption_id + '.json');
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await writeJson(path, rival);
      return async () => { await rm(path); };
    });
  });

  await t.test('consumo vinculado ao fingerprint da reserva de outro par', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      return rewritten(fixture.consumptionA1Path, (r) => {
        r.fingerprint_sha256 = fixture.fingerprintB;
        r.consumption_id = routeBudgetConsumptionId({
          reservation_id: r.reservation_id as string, fingerprint_sha256: fixture.fingerprintB,
          sequence: r.sequence as number, accumulated_before: r.accumulated_before as number,
          amount: r.amount as number, currency: r.currency as string,
        });
      });
    }, [TASK_B]);
  });

  await t.test('workspace ecoado divergente no consumo', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      return rewritten(fixture.consumptionA1Path, (r) => { r.workspace_id = 'dialogix'; });
    });
  });

  await t.test('moeda divergente do teto com vínculo recalculado', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      return rewritten(fixture.consumptionA1Path, (r) => {
        r.currency = 'BRL';
        r.consumption_id = routeBudgetConsumptionId({
          reservation_id: r.reservation_id as string, fingerprint_sha256: r.fingerprint_sha256 as string,
          sequence: r.sequence as number, accumulated_before: r.accumulated_before as number,
          amount: r.amount as number, currency: 'BRL',
        });
      });
    });
  });

  await t.test('cadeia coerente acima do teto declarado', async () => {
    const fixture = await sharedFixture();
    const second = JSON.parse(await readFile(fixture.consumptionA2Path, 'utf8')) as Record<string, unknown>;
    const over = {
      ...second,
      sequence: 3, amount: 99, accumulated_before: 5, accumulated_after: 104,
      consumed_at: '2026-12-16T05:00:00.000Z',
      consumption_id: routeBudgetConsumptionId({
        reservation_id: second.reservation_id as string, fingerprint_sha256: second.fingerprint_sha256 as string,
        sequence: 3, accumulated_before: 5, amount: 99, currency: 'USD',
      }),
    };
    const path = join(fixture.directory, 'consumption-' + over.consumption_id + '.json');
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await writeJson(path, over);
      return async () => { await rm(path); };
    });
  });

  await t.test('arquivos de consumo de A e B trocados', async () => {
    const fixture = await sharedFixture();
    const originalA = await readFile(fixture.consumptionA1Path, 'utf8');
    const originalB = await readFile(fixture.consumptionB1Path, 'utf8');
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await writeFile(fixture.consumptionA1Path, originalB, { mode: 0o600 });
      await writeFile(fixture.consumptionB1Path, originalA, { mode: 0o600 });
      return async () => {
        await writeFile(fixture.consumptionA1Path, originalA, { mode: 0o600 });
        await writeFile(fixture.consumptionB1Path, originalB, { mode: 0o600 });
      };
    }, [TASK_B]);
  });
});

test('chaos: release corruption and post-release consumption close the projection', async (t) => {
  await t.test('baixa truncada', async () => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.releaseCPath, 'utf8');
    await assertChaosCloses(fixture, TASK_C, 'released', async () => {
      await writeFile(fixture.releaseCPath, original.slice(0, 30), { mode: 0o600 });
      return async () => { await writeFile(fixture.releaseCPath, original, { mode: 0o600 }); };
    }, [TASK_A]);
  });

  await t.test('fingerprint da baixa adulterado', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_C, 'released', async () => {
      return rewritten(fixture.releaseCPath, (r) => {
        r.fingerprint_sha256 = flipHex(r.fingerprint_sha256 as string);
      });
    });
  });

  await t.test('reservation_id da baixa adulterado', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_C, 'released', async () => {
      return rewritten(fixture.releaseCPath, (r) => {
        r.reservation_id = flipHex(r.reservation_id as string);
      });
    });
  });

  await t.test('workspace ecoado divergente na baixa', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_C, 'released', async () => {
      return rewritten(fixture.releaseCPath, (r) => { r.workspace_id = 'dialogix'; });
    });
  });

  await t.test('segunda baixa divergente para a mesma reserva', async () => {
    const fixture = await sharedFixture();
    const divergentReservation = reservationFor(TASK_C, 99);
    assert.equal(divergentReservation.reservation_id, fixture.reservationIdC);
    assert.notEqual(divergentReservation.fingerprint_sha256, fixture.fingerprintC);
    const divergentRelease = buildRouteBudgetRelease({
      reservation: divergentReservation, released_at: '2026-12-16T03:30:00.000Z',
    });
    const path = join(fixture.directory, 'release-' + divergentRelease.release_id + '.json');
    await assertChaosCloses(fixture, TASK_C, 'released', async () => {
      await writeJson(path, divergentRelease);
      return async () => { await rm(path); };
    });
  });

  await t.test('consumo com timestamp posterior à baixa', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_C, 'released', async () => {
      return rewritten(fixture.consumptionC1Path, (r) => {
        r.consumed_at = '2999-01-01T00:00:00.000Z';
      });
    }, [TASK_A]);
  });
});

test('chaos: filesystem-level tampering of the records directory closes the projection', async (t) => {
  await t.test('reserva substituída por symlink', async () => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.reservationAPath, 'utf8');
    const outside = join(fixture.root, 'outside.json');
    await writeFile(outside, original, { mode: 0o600 });
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await rm(fixture.reservationAPath);
      await symlink(outside, fixture.reservationAPath);
      return async () => {
        await rm(fixture.reservationAPath);
        await writeFile(fixture.reservationAPath, original, { mode: 0o600 });
      };
    });
  });

  await t.test('reserva com permissões amplas', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await chmod(fixture.reservationAPath, 0o644);
      return async () => { await chmod(fixture.reservationAPath, 0o600); };
    });
  });

  await t.test('diretório de registros com permissões amplas', async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await chmod(fixture.directory, 0o755);
      return async () => { await chmod(fixture.directory, 0o700); };
    });
  });

  await t.test('segundo nome por hardlink para a mesma reserva', async () => {
    const fixture = await sharedFixture();
    const twin = join(fixture.directory, 'f'.repeat(64) + '.json');
    await assertChaosCloses(fixture, TASK_A, 'partially_consumed', async () => {
      await link(fixture.reservationAPath, twin);
      return async () => { await rm(twin); };
    });
  });
});

test('chaos: residual temporary and stray files are never exposed as records', async () => {
  const fixture = await sharedFixture();
  const directory = fixture.directory;
  const temporary = join(directory, '.' + fixture.reservationIdB + '.11111111-1111-4111-8111-111111111111.tmp');
  const stray = join(directory, 'rascunho.json');
  await writeFile(temporary, await readFile(fixture.reservationBPath, 'utf8'), { mode: 0o600 });
  await writeFile(stray, JSON.stringify({ sentinel: 'STRAY76' }) + '\n', { mode: 0o600 });
  const before = await snapshotTree(fixture.state);

  const healthy = await readBudget(fixture, TASK_A);
  assert.equal(healthy.code, 0, healthy.run.output().stderr);
  assert.equal(healthy.run.output().stdout.includes('STRAY76'), false);
  assert.equal(healthy.run.output().stdout.includes(TASK_B), false);
  assert.equal(healthy.run.output().stdout.includes(fixture.reservationIdB), false);
  assert.deepEqual(await snapshotTree(fixture.state), before);
  assert.equal((await stat(directory)).mode & 0o077, 0);
  // AUTO-42: shared fixture — remove this vector's own stray files so the
  // seeded state is healthy again for any later vector.
  await rm(temporary);
  await rm(stray);
});
