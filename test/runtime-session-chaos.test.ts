import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import {
  createRuntimeAttemptId,
  GUBERN_RUNTIME_PROTOCOL,
  listRuntimeSessionRecords,
  saveRuntimeSessionRecord,
  validateRuntimeAttemptChains,
  type RuntimeSessionLimits,
  type RuntimeSessionRecordV2,
  type RuntimeSessionRecordV3,
} from '../src/runtime-session.js';

// Offline chaos/recovery suite for the persisted runtime sessions
// (GUB-005/GUB-017, Frente 78): every existing read-only projection
// (`runtime list`/`cost`/`status`, `ledger gaps`, `alerts`) validates the
// whole persisted listing — each record against its filename, plus every
// attempt chain per dispatch — before emitting anything, filtered or
// addressed. Corruption, truncation, filesystem tampering or a broken
// attempt chain, in the addressed workspace or in any other, must therefore
// close every reading fail-closed: non-zero exit, empty stdout and
// byte-identical local state, without exposing another workspace's session.
// `doctor` is the deliberate exception: it degrades to inspected=false
// without emitting any session record. No `run`/`recover`/`retry` path is
// exercised over tampered state here; the chaos proves the readings, as in
// Frentes 72/76/77. See docs/37-39.

// Seeds two healthy intra-workspace chains through the store API itself:
// firmvs A_BASE (v2 interrupted, recovered) <- A_RETRY (v3 succeeded) is the
// addressed chain; dialogix B_BASE (v2 succeeded alone) is the other
// workspace whose session must never be exposed by firmvs readings.

const A_BASE = '11111111-1111-4111-8111-111111111111';
const A_RETRY = '22222222-2222-4222-8222-222222222222';
const B_BASE = '33333333-3333-4333-8333-333333333333';
const EXTRA_BASE = '44444444-4444-4444-8444-444444444444';
const HARDLINK_TWIN = '55555555-5555-4555-8555-555555555555';
const DIRECTORY_NAME = '66666666-6666-4666-8666-666666666666';
const UNKNOWN_SESSION = '77777777-7777-4777-8777-777777777777';
const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_33333333-3333-4333-8333-333333333333';
const DISPATCH_A = 'a'.repeat(64);
const REQUEST_A = 'b'.repeat(64);
const DISPATCH_B = 'c'.repeat(64);
const REQUEST_B = 'd'.repeat(64);
const COMMAND_SHA = 'e'.repeat(64);
const LIMITS: RuntimeSessionLimits = {
  timeout_seconds: 600, cpu_seconds: 600, memory_mb: 512,
  process_limit: 64, file_size_mb: 100, max_output_bytes: 65536,
};

function baseA(): RuntimeSessionRecordV2 {
  return {
    schema_version: 2, protocol: GUBERN_RUNTIME_PROTOCOL, session_id: A_BASE,
    task_id: TASK_A, workspace_id: 'firmvs', profile_id: 'fake-contract',
    command_sha256: COMMAND_SHA, dispatch_id: DISPATCH_A, request_sha256: REQUEST_A,
    limits: LIMITS, status: 'interrupted', started_at: '2026-12-15T10:00:00.000Z',
    recovered_at: '2026-12-15T10:05:00.000Z', recovery_reason: 'operator_confirmed_process_stopped',
  };
}

function retryA(): RuntimeSessionRecordV3 {
  return {
    schema_version: 3, protocol: GUBERN_RUNTIME_PROTOCOL, session_id: A_RETRY,
    task_id: TASK_A, workspace_id: 'firmvs', profile_id: 'fake-contract',
    command_sha256: COMMAND_SHA, dispatch_id: DISPATCH_A, request_sha256: REQUEST_A,
    limits: LIMITS, status: 'succeeded', started_at: '2026-12-15T10:10:00.000Z',
    finished_at: '2026-12-15T10:11:00.000Z', duration_ms: 60000, exit_code: 0,
    runner_status: 'completed', result_status: 'succeeded',
    attempt_id: createRuntimeAttemptId({
      dispatch_id: DISPATCH_A, retry_of_session_id: A_BASE, request_sha256: REQUEST_A,
    }),
    attempt_number: 2, retry_of_session_id: A_BASE,
    input_tokens: 10, output_tokens: 20, estimated_cost: 1.5, currency: 'USD', runtime_seconds: 60,
  };
}

function baseB(): RuntimeSessionRecordV2 {
  return {
    schema_version: 2, protocol: GUBERN_RUNTIME_PROTOCOL, session_id: B_BASE,
    task_id: TASK_B, workspace_id: 'dialogix', profile_id: 'fake-contract',
    command_sha256: COMMAND_SHA, dispatch_id: DISPATCH_B, request_sha256: REQUEST_B,
    limits: LIMITS, status: 'succeeded', started_at: '2026-12-15T09:00:00.000Z',
    finished_at: '2026-12-15T09:01:00.000Z', duration_ms: 60000, exit_code: 0,
    runner_status: 'completed', result_status: 'succeeded',
    input_tokens: 5, output_tokens: 5, estimated_cost: 0.5, currency: 'USD', runtime_seconds: 60,
  };
}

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

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly directory: string;
  readonly env: NodeJS.ProcessEnv;
  readonly aBasePath: string;
  readonly aRetryPath: string;
  readonly bBasePath: string;
}

async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-session-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  await saveRuntimeSessionRecord(state, baseA());
  await saveRuntimeSessionRecord(state, retryA());
  await saveRuntimeSessionRecord(state, baseB());

  const directory = join(state, 'runtime-sessions');
  return {
    root,
    state,
    directory,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    aBasePath: join(directory, A_BASE + '.json'),
    aRetryPath: join(directory, A_RETRY + '.json'),
    bBasePath: join(directory, B_BASE + '.json'),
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
  runtimeList: ['runtime', 'list', '--output', 'json'],
  runtimeListFirmvs: ['runtime', 'list', '--workspace', 'firmvs', '--output', 'json'],
  runtimeListTaskStatus: ['runtime', 'list', '--task', TASK_A, '--status', 'succeeded', '--output', 'json'],
  runtimeCost: ['runtime', 'cost', '--output', 'json'],
  runtimeCostFirmvs: ['runtime', 'cost', '--workspace', 'firmvs', '--output', 'json'],
  runtimeStatusARetry: ['runtime', 'status', A_RETRY],
  runtimeStatusBBase: ['runtime', 'status', B_BASE],
  ledgerGaps: ['ledger', 'gaps', '--output', 'json'],
  ledgerGapsFirmvs: ['ledger', 'gaps', '--workspace', 'firmvs', '--output', 'json'],
  alerts: ['alerts', '--stale-after', '3600', '--output', 'json'],
};

const FAIL_CLOSED_READERS = Object.keys(READERS);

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
// reader closes fail-closed (non-zero exit, empty stdout, no session of
// the other workspace exposed in stdout or stderr, byte-identical state),
// restores the original bytes and proves the healthy path again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
): Promise<void> {
  await assertReaderHealthy(fixture, 'runtimeList');

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of FAIL_CLOSED_READERS) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 1, reader + ' deveria falhar fechado; stdout=' + JSON.stringify(run.output().stdout));
    assert.equal(run.output().stdout, '', reader);
    assert.notEqual(run.output().stderr, '', reader);
    // O erro pode nomear o arquivo corrompido; nunca vaza conteúdo alheio.
    assert.equal(run.output().stderr.includes(TASK_B), false, reader);
    assert.equal(run.output().stderr.includes(DISPATCH_B), false, reader);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  const again = await assertReaderHealthy(fixture, 'runtimeList');
  assert.match(again, new RegExp(A_RETRY));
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

async function replacedWith(
  path: string,
  content: (original: string) => string,
): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  await writeFile(path, content(original), { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

test('chaos control: healthy readings stay read-only and isolate each workspace', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.state);

  const list = JSON.parse(await assertReaderHealthy(fixture, 'runtimeList')) as Record<string, any>;
  assert.equal(list.read_only, true);
  assert.deepEqual(list.sessions.map((s: Record<string, unknown>) => s.session_id).sort(), [A_BASE, A_RETRY, B_BASE].sort());

  const listFirmvs = JSON.parse(await assertReaderHealthy(fixture, 'runtimeListFirmvs')) as Record<string, any>;
  assert.deepEqual(listFirmvs.sessions.map((s: Record<string, unknown>) => s.session_id).sort(), [A_BASE, A_RETRY].sort());
  assert.equal(JSON.stringify(listFirmvs).includes(B_BASE), false);

  const listTask = JSON.parse(await assertReaderHealthy(fixture, 'runtimeListTaskStatus')) as Record<string, any>;
  assert.deepEqual(listTask.sessions.map((s: Record<string, unknown>) => s.session_id), [A_RETRY]);

  const cost = JSON.parse(await assertReaderHealthy(fixture, 'runtimeCost')) as Record<string, any>;
  assert.equal(cost.sessions_checked, 3);
  assert.equal(cost.cost_verification, 'unverified');
  assert.equal(cost.workspaces.find((w: Record<string, unknown>) => w.workspace_id === 'firmvs').sessions_total, 2);
  assert.equal(cost.workspaces.find((w: Record<string, unknown>) => w.workspace_id === 'dialogix').sessions_total, 1);

  const costFirmvs = JSON.parse(await assertReaderHealthy(fixture, 'runtimeCostFirmvs')) as Record<string, any>;
  assert.equal(costFirmvs.sessions_in_scope, 2);

  // The addressed single-session reader echoes the persisted file exactly.
  const statusA = await assertReaderHealthy(fixture, 'runtimeStatusARetry');
  assert.equal(statusA, await readFile(fixture.aRetryPath, 'utf8'));

  const statusB = JSON.parse(await assertReaderHealthy(fixture, 'runtimeStatusBBase')) as Record<string, unknown>;
  assert.equal(statusB.workspace_id, 'dialogix');
  assert.equal(statusB.session_id, B_BASE);

  const gaps = JSON.parse(await assertReaderHealthy(fixture, 'ledgerGaps')) as Record<string, any>;
  assert.equal(gaps.sessions_checked, 3);

  const alerts = JSON.parse(await assertReaderHealthy(fixture, 'alerts')) as Record<string, any>;
  assert.equal(alerts.runtime_sessions_checked, 3);

  const doctorRun = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['doctor', '--output', 'json'], doctorRun.io), 0);
  const doctor = JSON.parse(doctorRun.output().stdout) as Record<string, any>;
  assert.equal(doctor.recovery.inspected, true);
  assert.equal(doctor.recovery.state_present, true);
  assert.equal(doctor.recovery.pending_total, 0);

  // Unknown addressed session stays a plain not-found on healthy state.
  const missing = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['runtime', 'status', UNKNOWN_SESSION], missing.io), 1);
  assert.equal(missing.output().stdout, '');
  assert.match(missing.output().stderr, /não encontrada/);

  const records = await listRuntimeSessionRecords(fixture.state);
  assert.equal(records.length, 3);
  validateRuntimeAttemptChains(records);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

test('chaos: malformed addressed session closes every reading', async (t) => {
  const cases: Array<{ name: string; corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>> }> = [
    {
      name: 'JSON truncado pela metade',
      corrupt: async (f) => replacedWith(f.aRetryPath, (o) => o.slice(0, Math.floor(o.length / 2))),
    },
    {
      name: 'arquivo vazio',
      corrupt: async (f) => replacedWith(f.aRetryPath, () => ''),
    },
    {
      name: 'JSON válido mas não-objeto',
      corrupt: async (f) => replacedWith(f.aRetryPath, () => '[1, 2, 3]\n'),
    },
    {
      name: 'registro acima do tamanho máximo',
      corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.profile_id = 'x'.repeat(70 * 1024); }),
    },
    { name: 'campo obrigatório removido', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { delete r.request_sha256; }) },
    { name: 'campo extra', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.sentinel_extra = 'CHAOS78EXTRA'; }) },
    { name: 'session_id divergente do nome do arquivo', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.session_id = B_BASE; }) },
    { name: 'request_sha256 fora do formato', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.request_sha256 = 'zz'; }) },
    { name: 'status inválido', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.status = 'done78'; }) },
    { name: 'workspace_id fora do padrão', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.workspace_id = 'Firmvs WS!'; }) },
    { name: 'limits fora das faixas', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.limits.timeout_seconds = 99999; }) },
    { name: 'limits com campo extra', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.limits.sentinel_extra = 1; }) },
    { name: 'estimated_cost negativo adulterado', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.estimated_cost = -1; }) },
    { name: 'currency inválida adulterada', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.currency = 'usd'; }) },
    { name: 'input_tokens negativo adulterado', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.input_tokens = -3; }) },
    { name: 'finished_at anterior ao início', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.finished_at = '2026-12-15T10:00:00.000Z'; }) },
    { name: 'sessão terminal sem runner_status', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { delete r.runner_status; }) },
    {
      name: 'sessão interrupted com campos terminais',
      corrupt: async (f) => rewritten(f.aBasePath, (r) => { r.finished_at = '2026-12-15T10:20:00.000Z'; }),
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async (t2) => {
      const fixture = await seed(t2);
      await assertChaosCloses(fixture, async () => {
        const restore = await chaosCase.corrupt(fixture);
        await assert.rejects(listRuntimeSessionRecords(fixture.state));
        return restore;
      });
    });
  }
});

test('chaos: broken attempt chain closes every reading', async (t) => {
  const cases: Array<{ name: string; corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>> }> = [
    { name: 'attempt_number saltado', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.attempt_number = 3; }) },
    {
      name: 'attempt_id adulterado',
      corrupt: async (f) => rewritten(f.aRetryPath, (r) => {
        r.attempt_id = (r.attempt_id.startsWith('a') ? 'b' : 'a') + r.attempt_id.slice(1);
      }),
    },
    { name: 'retry_of para sessão alheia', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.retry_of_session_id = B_BASE; }) },
    { name: 'fingerprint da tentativa divergente', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.request_sha256 = REQUEST_B; }) },
    { name: 'workspace da tentativa divergente', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.workspace_id = 'dialogix'; }) },
    { name: 'tarefa da tentativa divergente', corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.task_id = TASK_B; }) },
    {
      name: 'elo anterior não-interrupted',
      corrupt: async (f) => rewritten(f.aBasePath, (r) => {
        delete r.recovered_at;
        delete r.recovery_reason;
        r.status = 'succeeded';
        r.finished_at = '2026-12-15T10:02:00.000Z';
        r.duration_ms = 120000;
        r.exit_code = 0;
        r.runner_status = 'completed';
        r.result_status = 'succeeded';
      }),
    },
    {
      name: 'tentativa anterior ao elo',
      corrupt: async (f) => rewritten(f.aRetryPath, (r) => { r.started_at = '2026-12-15T09:00:00.000Z'; }),
    },
    {
      name: 'base duplicada do mesmo dispatch',
      corrupt: async (f) => {
        const twinPath = join(f.directory, EXTRA_BASE + '.json');
        const record = JSON.parse(await readFile(f.aBasePath, 'utf8')) as Record<string, unknown>;
        record.session_id = EXTRA_BASE;
        await writeJson(twinPath, record);
        return async () => { await rm(twinPath); };
      },
    },
    {
      name: 'base removida deixa tentativa órfã',
      corrupt: async (f) => {
        const original = await readFile(f.aBasePath, 'utf8');
        await rm(f.aBasePath);
        return async () => { await writeFile(f.aBasePath, original, { mode: 0o600 }); };
      },
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async (t2) => {
      const fixture = await seed(t2);
      await assertChaosCloses(fixture, async () => {
        const restore = await chaosCase.corrupt(fixture);
        // Individually parseable: only the chain validation closes these.
        const records = await listRuntimeSessionRecords(fixture.state);
        assert.throws(() => validateRuntimeAttemptChains(records), /Cadeia de tentativas/);
        return restore;
      });
    });
  }
});

test('chaos: tampering the other workspace closes the firmvs readings', async (t) => {
  await t.test('sessão do outro workspace com campo extra', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, async () => {
      return rewritten(fixture.bBasePath, (r) => { r.sentinel_extra = 'CHAOS78EXTRA'; });
    });
  });

  await t.test('sessão do outro workspace truncada', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, async () => {
      return replacedWith(fixture.bBasePath, (o) => o.slice(0, 40));
    });
  });

  await t.test('arquivos da tentativa firmvs e da sessão dialogix trocados', async (t2) => {
    const fixture = await seed(t2);
    const originalA = await readFile(fixture.aRetryPath, 'utf8');
    const originalB = await readFile(fixture.bBasePath, 'utf8');
    await assertChaosCloses(fixture, async () => {
      await writeFile(fixture.aRetryPath, originalB, { mode: 0o600 });
      await writeFile(fixture.bBasePath, originalA, { mode: 0o600 });
      return async () => {
        await writeFile(fixture.aRetryPath, originalA, { mode: 0o600 });
        await writeFile(fixture.bBasePath, originalB, { mode: 0o600 });
      };
    });
  });
});

test('chaos: filename and filesystem tampering closes the readings', async (t) => {
  await t.test('sessão substituída por symlink', async (t2) => {
    const fixture = await seed(t2);
    const original = await readFile(fixture.aRetryPath, 'utf8');
    const outside = join(fixture.root, 'outside.json');
    await writeFile(outside, original, { mode: 0o600 });
    await assertChaosCloses(fixture, async () => {
      await rm(fixture.aRetryPath);
      await symlink(outside, fixture.aRetryPath);
      return async () => {
        await rm(fixture.aRetryPath);
        await writeFile(fixture.aRetryPath, original, { mode: 0o600 });
      };
    });
  });

  await t.test('sessão com permissões amplas', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, async () => {
      await chmod(fixture.aRetryPath, 0o644);
      return async () => { await chmod(fixture.aRetryPath, 0o600); };
    });
  });

  await t.test('diretório de sessões com permissões amplas', async (t2) => {
    const fixture = await seed(t2);
    await assertChaosCloses(fixture, async () => {
      await chmod(fixture.directory, 0o755);
      return async () => { await chmod(fixture.directory, 0o700); };
    });
  });

  await t.test('segundo nome por hardlink para o mesmo conteúdo', async (t2) => {
    const fixture = await seed(t2);
    const twin = join(fixture.directory, HARDLINK_TWIN + '.json');
    await assertChaosCloses(fixture, async () => {
      await link(fixture.aRetryPath, twin);
      return async () => { await rm(twin); };
    });
  });

  await t.test('diretório com nome de sessão fecha as listagens', async (t2) => {
    const fixture = await seed(t2);
    const stray = join(fixture.directory, DIRECTORY_NAME + '.json');
    await assertChaosCloses(fixture, async () => {
      await mkdir(stray, { mode: 0o700 });
      return async () => { await rm(stray, { recursive: true, force: true }); };
    });
  });
});

test('chaos: doctor degrades to not-inspected without emitting sessions', async (t) => {
  for (const corrupt of [
    async (f: ChaosFixture) => rewritten(f.aRetryPath, (r) => { r.sentinel_extra = 'CHAOS78EXTRA'; }),
    async (f: ChaosFixture) => rewritten(f.aRetryPath, (r) => { r.attempt_number = 3; }),
  ]) {
    const fixture = await seed(t);
    const restore = await corrupt(fixture);
    const run = capture(fixture.root, fixture.env);
    assert.equal(await runCli(['doctor', '--output', 'json'], run.io), 0);
    const doctor = JSON.parse(run.output().stdout) as Record<string, any>;
    assert.equal(doctor.recovery.inspected, false);
    assert.equal(run.output().stdout.includes(A_RETRY), false);
    assert.equal(run.output().stdout.includes(B_BASE), false);
    assert.equal(run.output().stderr.includes(A_RETRY), false);
    await restore();
  }
});

test('chaos: stray non-session files are never exposed as sessions', async (t) => {
  const fixture = await seed(t);
  await writeFile(join(fixture.directory, 'rascunho.json'), JSON.stringify({ sentinel: 'STRAY78' }) + '\n', { mode: 0o600 });
  await writeFile(join(fixture.directory, '.' + A_RETRY + '.11111111-1111-4111-8111-111111111111.tmp'), await readFile(fixture.aRetryPath, 'utf8'), { mode: 0o600 });
  await writeFile(join(fixture.directory, 'notes.txt'), 'STRAY78\n', { mode: 0o600 });
  const before = await snapshotTree(fixture.state);

  for (const reader of FAIL_CLOSED_READERS) {
    const stdout = await assertReaderHealthy(fixture, reader);
    assert.equal(stdout.includes('STRAY78'), false, reader);
  }
  assert.equal((await listRuntimeSessionRecords(fixture.state)).length, 3);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});
