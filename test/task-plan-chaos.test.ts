import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { listTaskPlans, saveNewTaskPlan, type TaskPlan } from '../src/task-scheduler.js';

// Offline chaos/recovery suite for the persisted plan envelopes
// (GUB-004/GUB-017, Frente 77): the envelopes in `plans/` are validated as
// a whole listing (envelope + filename binding + dependency graph) before
// any filtered projection is composed, and the single-envelope readers
// (`plan show`/`task show`) read the addressed envelope only after that
// same whole-listing validation — so corruption, truncation or
// cross-workspace tampering, in the addressed workspace or in any other,
// must close every existing read of the affected pair fail-closed:
// non-zero exit, empty stdout and byte-identical local state, without
// exposing another workspace's plan. Individually-parseable but
// cross-bound records (task_id divergente do nome do arquivo, dependência
// inexistente/circular/cross-workspace, workspace ecoado divergente) must
// likewise close the graph readings. The healthy paths stay readable and
// isolated per workspace. No new command, verb or dispatch is introduced
// here. See docs/20.

const A_ROOT = 'task_11111111-1111-4111-8111-111111111111';
const A_CHILD = 'task_22222222-2222-4222-8222-222222222222';
const B_ROOT = 'task_33333333-3333-4333-8333-333333333333';
const B_CHILD = 'task_44444444-4444-4444-8444-444444444444';
const GHOST_DEP = 'task_77777777-7777-4777-8777-777777777777';
const HARDLINK_NAME = 'task_55555555-5555-4555-8555-555555555555';
const DIRECTORY_NAME = 'task_66666666-6666-4666-8666-666666666666';
const FIRMVS_SENTINEL = 'CHAOS77FIRMVS';
const DIALOGIX_SENTINEL = 'CHAOS77DIALOGIX';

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
  version: 1, platform: 'gubern', workspaces: [
    {
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
    {
      id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'dialogix-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

function makePlan(
  taskId: string,
  workspaceId: string,
  status: TaskPlan['status'],
  dependencies: string[],
  objective: string,
  createdAt: string,
): TaskPlan {
  return {
    task_id: taskId,
    workspace_id: workspaceId,
    status,
    dependencies,
    objective,
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only chaos fixture'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: createdAt,
  };
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly directory: string;
  readonly env: NodeJS.ProcessEnv;
  readonly aRootPath: string;
  readonly aChildPath: string;
  readonly bRootPath: string;
  readonly bChildPath: string;
}

// Seeds two healthy intra-workspace chains through the store API itself:
// firmvs A_ROOT (draft) <- A_CHILD (queued, blocked by A_ROOT) and
// dialogix B_ROOT (draft) <- B_CHILD (draft). Both chains are independent:
// the firmvs pair is the addressed pair, the dialogix pair is the other
// workspace whose plans must never be exposed by firmvs readings.
async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-task-plan-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  await saveNewTaskPlan(state, makePlan(A_ROOT, 'firmvs', 'draft', [], FIRMVS_SENTINEL + ' root objective', '2026-12-15T10:00:00.000Z'));
  await saveNewTaskPlan(state, makePlan(A_CHILD, 'firmvs', 'queued', [A_ROOT], FIRMVS_SENTINEL + ' child objective', '2026-12-15T10:05:00.000Z'));
  await saveNewTaskPlan(state, makePlan(B_ROOT, 'dialogix', 'draft', [], DIALOGIX_SENTINEL + ' root objective', '2026-12-15T10:10:00.000Z'));
  await saveNewTaskPlan(state, makePlan(B_CHILD, 'dialogix', 'draft', [B_ROOT], DIALOGIX_SENTINEL + ' child objective', '2026-12-15T10:15:00.000Z'));

  const directory = join(state, 'plans');
  return {
    root,
    state,
    directory,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    aRootPath: join(directory, A_ROOT + '.json'),
    aChildPath: join(directory, A_CHILD + '.json'),
    bRootPath: join(directory, B_ROOT + '.json'),
    bChildPath: join(directory, B_CHILD + '.json'),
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

const READERS: Record<string, string[]> = {
  planListFirmvs: ['plan', 'list', '--workspace', 'firmvs'],
  planListStatusQueued: ['plan', 'list', '--status', 'queued'],
  taskListFirmvs: ['task', 'list', '--workspace', 'firmvs', '--output', 'json'],
  planDagFirmvs: ['plan', 'dag', '--workspace', 'firmvs', '--output', 'json'],
  schedulerFirmvs: ['task', 'scheduler', '--workspace', 'firmvs', '--output', 'json'],
  planShowAChild: ['plan', 'show', A_CHILD],
  taskShowAChild: ['task', 'show', A_CHILD],
  planShowBChild: ['plan', 'show', B_CHILD],
};

const LISTING_READERS = ['planListFirmvs', 'planListStatusQueued', 'taskListFirmvs', 'planDagFirmvs', 'schedulerFirmvs'];
const ALL_FIRMVS_READERS = [...LISTING_READERS, 'planShowAChild', 'taskShowAChild'];

async function runReader(fixture: ChaosFixture, reader: string) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(READERS[reader]!, run.io);
  return { run, code };
}

async function assertReaderHealthy(fixture: ChaosFixture, reader: string): Promise<string> {
  const { run, code } = await runReader(fixture, reader);
  assert.equal(code, 0, reader + ': ' + run.output().stderr);
  return run.output().stdout;
}

// Runs the healthy read, applies the corruption, proves every listed
// reader closes fail-closed (non-zero exit, empty stdout, dialogix
// sentinel never exposed in stdout or stderr, byte-identical state),
// restores the original bytes and proves the healthy path again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  readers: string[],
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
): Promise<void> {
  await assertReaderHealthy(fixture, 'planListFirmvs');

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of readers) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 1, reader + ' deveria falhar fechado; stdout=' + JSON.stringify(run.output().stdout));
    assert.equal(run.output().stdout, '', reader);
    assert.notEqual(run.output().stderr, '', reader);
    assert.equal(run.output().stderr.includes(DIALOGIX_SENTINEL), false, reader);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  const again = await assertReaderHealthy(fixture, 'planListFirmvs');
  assert.match(again, new RegExp(FIRMVS_SENTINEL));
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

async function rewritten(
  path: string,
  mutate: (record: Record<string, any>) => void,
): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  const record = JSON.parse(original) as Record<string, any>;
  mutate(record);
  await writeJson(path, record);
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

test('chaos control: healthy readings stay read-only and isolate each workspace', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.state);

  const planList = await assertReaderHealthy(fixture, 'planListFirmvs');
  const envelopes = JSON.parse(planList) as Array<Record<string, unknown>>;
  assert.deepEqual(envelopes.map((plan) => plan.task_id).sort(), [A_CHILD, A_ROOT].sort());
  assert.equal(planList.includes(DIALOGIX_SENTINEL), false);
  assert.equal(planList.includes(B_ROOT), false);
  assert.equal(planList.includes(B_CHILD), false);

  const taskList = JSON.parse(await assertReaderHealthy(fixture, 'taskListFirmvs')) as Record<string, any>;
  assert.deepEqual(taskList.tasks.map((task: Record<string, unknown>) => task.task_id).sort(), [A_CHILD, A_ROOT].sort());
  assert.equal(taskList.read_only, true);

  const dag = JSON.parse(await assertReaderHealthy(fixture, 'planDagFirmvs')) as Record<string, any>;
  assert.equal(dag.total_tasks, 2);
  assert.deepEqual(dag.levels, [[A_ROOT], [A_CHILD]]);
  assert.equal(JSON.stringify(dag).includes(DIALOGIX_SENTINEL), false);

  const scheduler = JSON.parse(await assertReaderHealthy(fixture, 'schedulerFirmvs')) as Record<string, any>;
  assert.equal(scheduler.queue.length, 1);
  assert.equal(scheduler.queue[0].task_id, A_CHILD);
  assert.deepEqual(scheduler.queue[0].blocked_by, [A_ROOT]);
  assert.equal(scheduler.queue[0].eligible, false);

  const planShow = await assertReaderHealthy(fixture, 'planShowAChild');
  assert.equal(planShow, await readFile(fixture.aChildPath, 'utf8'));

  const taskShow = JSON.parse(await assertReaderHealthy(fixture, 'taskShowAChild')) as Record<string, unknown>;
  assert.equal(taskShow.task_id, A_CHILD);
  assert.deepEqual(taskShow.dependencies, [A_ROOT]);

  // The dialogix pair is readable only when addressed exactly.
  const bShow = await assertReaderHealthy(fixture, 'planShowBChild');
  assert.match(bShow, new RegExp(DIALOGIX_SENTINEL));
  assert.equal(bShow.includes(FIRMVS_SENTINEL), false);

  assert.equal((await listTaskPlans(fixture.state)).length, 4);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

test('chaos: malformed addressed envelope closes every firmvs reading', async (t) => {
  const cases: Array<{ name: string; corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>> }> = [
    {
      name: 'JSON truncado pela metade',
      corrupt: async (f) => {
        const original = await readFile(f.aChildPath, 'utf8');
        await writeFile(f.aChildPath, original.slice(0, Math.floor(original.length / 2)), { mode: 0o600 });
        return async () => { await writeFile(f.aChildPath, original, { mode: 0o600 }); };
      },
    },
    {
      name: 'arquivo vazio',
      corrupt: async (f) => {
        const original = await readFile(f.aChildPath, 'utf8');
        await writeFile(f.aChildPath, '', { mode: 0o600 });
        return async () => { await writeFile(f.aChildPath, original, { mode: 0o600 }); };
      },
    },
    {
      name: 'JSON válido mas não-objeto',
      corrupt: async (f) => {
        const original = await readFile(f.aChildPath, 'utf8');
        await writeFile(f.aChildPath, '[1, 2, 3]\n', { mode: 0o600 });
        return async () => { await writeFile(f.aChildPath, original, { mode: 0o600 }); };
      },
    },
    {
      name: 'envelope acima do tamanho máximo',
      corrupt: async (f) => {
        const original = await readFile(f.aChildPath, 'utf8');
        const record = JSON.parse(original) as Record<string, any>;
        record.objective = 'x'.repeat(1024 * 1024 + 64);
        await writeJson(f.aChildPath, record);
        return async () => { await writeFile(f.aChildPath, original, { mode: 0o600 }); };
      },
    },
    { name: 'campo obrigatório removido', corrupt: async (f) => rewritten(f.aChildPath, (r) => { delete r.budget; }) },
    { name: 'campo extra', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.sentinel_extra = 'EXTRA77'; }) },
    { name: 'status inválido', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.status = 'archived77'; }) },
    { name: 'nível de risco inválido', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.risk_level = 'L9'; }) },
    { name: 'objetivo vazio', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.objective = '   '; }) },
    { name: 'critérios de aceite vazios', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.acceptance_criteria = []; }) },
    { name: 'context_refs não é lista', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.context_refs = 'README.md'; }) },
    { name: 'workspace_id fora do padrão', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.workspace_id = 'Firmvs WS!'; }) },
    { name: 'task_id divergente do nome do arquivo', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.task_id = A_ROOT; }) },
    { name: 'dependência duplicada', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.dependencies = [A_ROOT, A_ROOT]; }) },
    { name: 'autorreferência', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.dependencies = [A_CHILD]; }) },
    { name: 'dependência em formato inválido', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.dependencies = ['not-a-task']; }) },
    { name: 'created_at inválido', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.created_at = 'not-a-date'; }) },
    { name: 'moeda do orçamento inválida', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.budget.currency = 'usd'; }) },
    { name: 'teto de custo negativo', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.budget.max_estimated_cost = -5; }) },
    { name: 'tempo de execução zero', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.budget.max_runtime_seconds = 0; }) },
    { name: 'campo extra no orçamento', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.budget.sentinel_extra = 1; }) },
    { name: 'max_model_calls zero', corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.budget.max_model_calls = 0; }) },
    {
      name: 'last_transition inconsistente com o estado',
      corrupt: async (f) => rewritten(f.aChildPath, (r) => {
        r.updated_at = '2026-12-15T11:00:00.000Z';
        r.last_transition = { from: 'draft', to: 'queued', at: '2026-12-15T11:00:00.000Z' };
      }),
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async (t2) => {
      const fixture = await seed(t2);
      await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
        const restore = await chaosCase.corrupt(fixture);
        await assert.rejects(listTaskPlans(fixture.state));
        return restore;
      });
    });
  }
});

test('chaos: graph breaks close the listing readings', async (t) => {
  const cases: Array<{ name: string; corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>> }> = [
    {
      name: 'dependência para tarefa inexistente',
      corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.dependencies = [GHOST_DEP]; }),
    },
    {
      name: 'dependência cross-workspace',
      corrupt: async (f) => rewritten(f.aChildPath, (r) => { r.dependencies = [B_ROOT]; }),
    },
    {
      name: 'raiz do par endereçado com workspace adulterado',
      corrupt: async (f) => rewritten(f.aRootPath, (r) => { r.workspace_id = 'dialogix'; }),
    },
    {
      name: 'ciclo no outro workspace',
      corrupt: async (f) => rewritten(f.bRootPath, (r) => { r.dependencies = [B_CHILD]; }),
    },
    {
      name: 'arquivo da dependência removido',
      corrupt: async (f) => {
        const original = await readFile(f.aRootPath, 'utf8');
        await rm(f.aRootPath);
        return async () => { await writeFile(f.aRootPath, original, { mode: 0o600 }); };
      },
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async (t2) => {
      const fixture = await seed(t2);
      await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
        const restore = await chaosCase.corrupt(fixture);
        await assert.rejects(listTaskPlans(fixture.state));
        return restore;
      });
    });
  }
});

test('chaos: tampering the other workspace closes the firmvs readings', async (t) => {
  await t.test('plano do outro workspace com campo extra', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      return rewritten(fixture.bChildPath, (r) => { r.sentinel_extra = 'EXTRA77'; });
    });
  });

  await t.test('plano do outro workspace truncado', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      const original = await readFile(fixture.bRootPath, 'utf8');
      await writeFile(fixture.bRootPath, original.slice(0, 40), { mode: 0o600 });
      return async () => { await writeFile(fixture.bRootPath, original, { mode: 0o600 }); };
    });
  });

  await t.test('arquivos de A_CHILD e B_CHILD trocados', async (t2) => {
    const fixture = await seed(t2);
    const originalA = await readFile(fixture.aChildPath, 'utf8');
    const originalB = await readFile(fixture.bChildPath, 'utf8');
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await writeFile(fixture.aChildPath, originalB, { mode: 0o600 });
      await writeFile(fixture.bChildPath, originalA, { mode: 0o600 });
      return async () => {
        await writeFile(fixture.aChildPath, originalA, { mode: 0o600 });
        await writeFile(fixture.bChildPath, originalB, { mode: 0o600 });
      };
    });
  });
});

test('chaos: filename and filesystem tampering closes the readings', async (t) => {
  await t.test('plano substituído por symlink', async (t2) => {
    const fixture = await seed(t2);
    const original = await readFile(fixture.aChildPath, 'utf8');
    const outside = join(fixture.root, 'outside.json');
    await writeFile(outside, original, { mode: 0o600 });
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await rm(fixture.aChildPath);
      await symlink(outside, fixture.aChildPath);
      return async () => {
        await rm(fixture.aChildPath);
        await writeFile(fixture.aChildPath, original, { mode: 0o600 });
      };
    });
  });

  await t.test('plano com permissões amplas', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await chmod(fixture.aChildPath, 0o644);
      return async () => { await chmod(fixture.aChildPath, 0o600); };
    });
  });

  await t.test('diretório de planos com permissões amplas', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await chmod(fixture.directory, 0o755);
      return async () => { await chmod(fixture.directory, 0o700); };
    });
  });

  await t.test('segundo nome por hardlink divergente do conteúdo', async (t2) => {
    const fixture = await seed(t2);
    const twin = join(fixture.directory, HARDLINK_NAME + '.json');
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await link(fixture.aChildPath, twin);
      return async () => { await rm(twin); };
    });
  });

  await t.test('arquivo task_* com nome inválido fecha as listagens', async (t2) => {
    const fixture = await seed(t2);
    const stray = join(fixture.directory, 'task_not-a-uuid.json');
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await writeFile(stray, '{}\n', { mode: 0o600 });
      return async () => { await rm(stray); };
    });
  });

  await t.test('diretório com nome de plano fecha as listagens', async (t2) => {
    const fixture = await seed(t2);
    const stray = join(fixture.directory, DIRECTORY_NAME + '.json');
    await assertChaosCloses(fixture, ALL_FIRMVS_READERS, async () => {
      await mkdir(stray, { mode: 0o700 });
      return async () => { await rm(stray, { recursive: true, force: true }); };
    });
  });
});

test('chaos: stray non-plan files are never exposed as plans', async (t) => {
  const fixture = await seed(t);
  await writeFile(join(fixture.directory, 'rascunho.json'), JSON.stringify({ sentinel: 'STRAY77' }) + '\n', { mode: 0o600 });
  await writeFile(join(fixture.directory, '.' + A_CHILD + '.11111111-1111-4111-8111-111111111111.tmp'), await readFile(fixture.aChildPath, 'utf8'), { mode: 0o600 });
  await writeFile(join(fixture.directory, 'notes.txt'), 'STRAY77\n', { mode: 0o600 });
  const before = await snapshotTree(fixture.state);

  for (const reader of ALL_FIRMVS_READERS) {
    const stdout = await assertReaderHealthy(fixture, reader);
    assert.equal(stdout.includes('STRAY77'), false, reader);
    assert.equal(stdout.includes(DIALOGIX_SENTINEL), false, reader);
  }
  assert.equal((await listTaskPlans(fixture.state)).length, 4);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});
