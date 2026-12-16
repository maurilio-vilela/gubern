import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdtemp, mkdir, readFile, readdir, readlink, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';

// Offline chaos/recovery suite for the persisted lock files read by the
// recovery inspection (GUB-005/GUB-017, Frente 84): `runner-locks/`
// (execution locks), `runtime-locks/` (runtime-session mutation locks) and
// the plan-transition locks in `plans/`. The only read-only readers are
// `recovery plan`, `alerts` and `doctor`, all fed by `inspectRecoveryState`
// (`src/recovery-inspection.ts`). Structural damage (symlink, hardlink,
// broad permissions, oversize, aggregate/count overflow, bad lock
// directory) makes the inspection throw: `recovery plan` and `alerts` fail
// closed (non-zero exit, empty stdout) and `doctor` degrades explicitly to
// not-inspected without emitting any lock. Content damage that the reader
// classifies `invalid`/`empty` is emitted only as a name-only degraded
// diagnostic — never with forged task/workspace/pid/timestamps. The
// write-path lock acquirers/removers (`sandbox-runner`, `runtime-session`,
// `task-scheduler`, supervisor) are intentionally NOT exercised over
// tampered state. A lock file coherently re-forged in the exact writer
// format for its own filename is indistinguishable from legitimate state
// for a local reader — that residue is documented and pinned as a control,
// not demanded as rejection. No lock is acquired or removed and no real
// sandbox/git is exercised; seeding is a direct 0600 write in the exact
// writer formats (execution: workspace/task/pid/started_at compact JSON;
// runtime-session: the seven `RuntimeSessionMutationLock` fields; plan
// lock: empty file). As in Frentes 72/76–83, the chaos runs only over
// copies in a test temp directory, never over real `.gubern/`.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const TASK_TWIN = 'task_44444444-4444-4444-8444-444444444444';
const SESSION_A = '31111111-1111-4111-8111-111111111111';
const SESSION_B = '32222222-2222-4222-8222-222222222222';
const OPERATION_A = '34444444-4444-4444-8444-444444444444';
const STARTED = '2026-12-15T10:00:00.000Z';
const SENTINEL = 'CHAOS84SENTINEL';
const JUNK = 'CHAOS84JUNKMARKER';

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
  readonly runnerLocks: string;
  readonly runtimeLocks: string;
  readonly plans: string;
  readonly env: NodeJS.ProcessEnv;
  readonly pathExecA: string;
  readonly pathExecB: string;
  readonly pathRuntimeA: string;
  readonly pathPlanA: string;
}

const execName = (workspaceId: string, taskId: string) => workspaceId + '-' + taskId + '.lock';
const runtimeName = (sessionId: string) => sessionId + '.lock';
const planLockName = (taskId: string) => '.' + taskId + '.lock';

// Writer-faithful lock contents: `acquireRunnerLock` writes compact
// {workspace_id, task_id, pid, started_at}; the runtime mutation lock writes
// its seven fields in declaration order; the plan-transition lock is an
// empty file created with `open(wx, 0o600)`.
function executionLock(workspaceId: string, taskId: string, pid: number): string {
  return JSON.stringify({ workspace_id: workspaceId, task_id: taskId, pid, started_at: STARTED }) + '\n';
}

function runtimeLock(sessionId: string, taskId: string, workspaceId: string): string {
  return JSON.stringify({
    schema_version: 1, operation_id: OPERATION_A, session_id: sessionId, task_id: taskId,
    workspace_id: workspaceId, operation: 'finish', started_at: STARTED,
  }) + '\n';
}

// Seeds healthy locks in both workspaces: firmvs execution + runtime-session
// + plan-transition locks are the addressed side; the dialogix execution
// lock is the other workspace whose attribution must never be forged onto
// the firmvs files (and vice versa).
async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-recovery-locks-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const runnerLocks = join(state, 'runner-locks');
  const runtimeLocks = join(state, 'runtime-locks');
  const plans = join(state, 'plans');
  await mkdir(runnerLocks, { mode: 0o700 });
  await mkdir(runtimeLocks, { mode: 0o700 });
  await mkdir(plans, { mode: 0o700 });
  const pathExecA = join(runnerLocks, execName('firmvs', TASK_A));
  const pathExecB = join(runnerLocks, execName('dialogix', TASK_B));
  const pathRuntimeA = join(runtimeLocks, runtimeName(SESSION_A));
  const pathPlanA = join(plans, planLockName(TASK_A));
  await writeFile(pathExecA, executionLock('firmvs', TASK_A, 12345), { mode: 0o600 });
  await writeFile(pathExecB, executionLock('dialogix', TASK_B, 23456), { mode: 0o600 });
  await writeFile(pathRuntimeA, runtimeLock(SESSION_A, TASK_A, 'firmvs'), { mode: 0o600 });
  await writeFile(pathPlanA, '', { mode: 0o600 });
  return {
    root, state, runnerLocks, runtimeLocks, plans,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    pathExecA, pathExecB, pathRuntimeA, pathPlanA,
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      const rel = relative(directory, path);
      const info = await lstat(path);
      const kind = entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'link' : 'file';
      let digest = '';
      if (kind === 'file') digest = createHash('sha256').update(await readFile(path)).digest('hex');
      if (kind === 'link') digest = await readlink(path);
      files.set(rel, kind + '|' + (info.mode & 0o777).toString(8) + '|' + info.nlink + '|' + info.size + '|' + digest);
      if (kind === 'dir') await walk(path);
    }
  };
  await walk(directory);
  return files;
}

interface LockEntry {
  readonly kind?: string;
  readonly name?: string;
  readonly task_id?: string;
  readonly workspace_id?: string;
  readonly pid?: number;
  readonly started_at?: string;
  readonly metadata?: string;
  readonly guidance?: string;
}

async function runArgs(fixture: ChaosFixture, args: string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(args, run.io);
  return { run, code };
}

const RECOVERY_TEXT = ['recovery', 'plan'];
const RECOVERY_JSON = ['recovery', 'plan', '--output', 'json'];
const ALERTS_TEXT = ['alerts', '--stale-after', '3600'];
const ALERTS_JSON = ['alerts', '--stale-after', '3600', '--output', 'json'];
const DOCTOR_TEXT = ['doctor'];
const DOCTOR_JSON = ['doctor', '--output', 'json'];
const FAIL_CLOSED_READERS = [RECOVERY_TEXT, RECOVERY_JSON, ALERTS_TEXT, ALERTS_JSON];

async function recoveryLocks(fixture: ChaosFixture): Promise<LockEntry[]> {
  const { run, code } = await runArgs(fixture, RECOVERY_JSON);
  assert.equal(code, 0, run.output().stderr);
  const parsed = JSON.parse(run.output().stdout) as { locks: LockEntry[]; locks_total: number };
  assert.equal(parsed.locks_total, 4);
  return parsed.locks;
}

async function assertHealthyReadings(fixture: ChaosFixture): Promise<void> {
  const recovery = await runArgs(fixture, RECOVERY_TEXT);
  assert.equal(recovery.code, 0, recovery.run.output().stderr);
  for (const expected of [execName('firmvs', TASK_A), execName('dialogix', TASK_B), runtimeName(SESSION_A), planLockName(TASK_A), 'pid 12345', 'pid 23456']) {
    assert.ok(recovery.run.output().stdout.includes(expected), 'recovery plan sem ' + expected);
  }
  const locks = await recoveryLocks(fixture);
  const byName = new Map(locks.map((lock) => [lock.name, lock]));
  assert.deepEqual(byName.get(execName('firmvs', TASK_A)),
    { name: execName('firmvs', TASK_A), kind: 'execution', task_id: TASK_A, workspace_id: 'firmvs', pid: 12345, started_at: STARTED, guidance: byName.get(execName('firmvs', TASK_A))!.guidance } as LockEntry);
  assert.equal(byName.get(execName('dialogix', TASK_B))!.workspace_id, 'dialogix');
  assert.equal(byName.get(execName('dialogix', TASK_B))!.pid, 23456);
  assert.equal(byName.get(runtimeName(SESSION_A))!.kind, 'runtime-session');
  assert.equal(byName.get(runtimeName(SESSION_A))!.started_at, STARTED);
  assert.equal(byName.get(planLockName(TASK_A))!.kind, 'task-transition');
  assert.equal(byName.get(planLockName(TASK_A))!.task_id, undefined);

  const alerts = await runArgs(fixture, ALERTS_JSON);
  assert.equal(alerts.code, 0, alerts.run.output().stderr);
  const alertsReport = JSON.parse(alerts.run.output().stdout) as { locks_checked: number };
  assert.equal(alertsReport.locks_checked, 4);

  const doctor = await runArgs(fixture, DOCTOR_TEXT);
  assert.equal(doctor.code, 0, doctor.run.output().stderr);
  assert.ok(doctor.run.output().stdout.includes('Locks encontrados: 4'));
  assert.ok(doctor.run.output().stdout.includes('metadados available'));
  assert.ok(doctor.run.output().stdout.includes('metadados empty'));

  const doctorJson = await runArgs(fixture, DOCTOR_JSON);
  assert.equal(doctorJson.code, 0, doctorJson.run.output().stderr);
  const doctorReport = JSON.parse(doctorJson.run.output().stdout) as {
    recovery: { inspected: boolean; locks_total: number; locks: LockEntry[] };
  };
  assert.equal(doctorReport.recovery.inspected, true);
  assert.equal(doctorReport.recovery.locks_total, 4);
  assert.equal(doctorReport.recovery.locks.find((lock) => lock.name === planLockName(TASK_A))!.metadata, 'empty');
  assert.equal(doctorReport.recovery.locks.find((lock) => lock.name === execName('firmvs', TASK_A))!.metadata, 'available');
}

async function assertStateUnchanged(fixture: ChaosFixture, corrupted: Map<string, string>): Promise<void> {
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);
}

// Structural damage: the inspection throws — `recovery plan`/`alerts` fail
// closed with empty stdout; `doctor` degrades explicitly (exit 0,
// not-inspected, zero locks, no lock data at all).
async function assertThrowChaos(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
  forbidden: string[] = [SENTINEL, JUNK],
): Promise<void> {
  await assertHealthyReadings(fixture);
  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const args of FAIL_CLOSED_READERS) {
    const { run, code } = await runArgs(fixture, args);
    assert.notEqual(code, 0, args[0] + ' deveria falhar fechado');
    assert.equal(run.output().stdout, '', args.join(' '));
  }
  const doctor = await runArgs(fixture, DOCTOR_TEXT);
  assert.equal(doctor.code, 0, doctor.run.output().stderr);
  assert.ok(doctor.run.output().stdout.includes('não foi possível inspecionar'), doctor.run.output().stdout);
  const doctorJson = await runArgs(fixture, DOCTOR_JSON);
  assert.equal(doctorJson.code, 0, doctorJson.run.output().stderr);
  const doctorReport = JSON.parse(doctorJson.run.output().stdout) as {
    recovery: { inspected: boolean; state_present: boolean; locks_total: number; locks: LockEntry[] };
  };
  assert.equal(doctorReport.recovery.inspected, false);
  assert.equal(doctorReport.recovery.locks_total, 0);
  assert.deepEqual(doctorReport.recovery.locks, []);
  for (const marker of forbidden) {
    assert.equal(doctor.run.output().stdout.includes(marker), false, 'doctor vazou ' + marker);
    assert.equal(doctorJson.run.output().stdout.includes(marker), false, 'doctor json vazou ' + marker);
  }
  await assertStateUnchanged(fixture, corrupted);
  await restore();
  await assertHealthyReadings(fixture);
}

interface InvalidVector {
  readonly restore: () => Promise<void>;
  readonly name: string;
  readonly metadata: 'invalid' | 'empty';
  readonly forbidden: string[];
}

// Content damage classified by the reader: every reader still succeeds, but
// the damaged lock is emitted only as a name-only degraded diagnostic
// (`invalid`/`empty`, no task/workspace/pid/started fields), forged values
// never appear, the other locks stay intact and state is byte-identical.
async function assertInvalidChaos(fixture: ChaosFixture, vector: () => Promise<InvalidVector>): Promise<void> {
  await assertHealthyReadings(fixture);
  const { restore, name, metadata, forbidden } = await vector();
  const corrupted = await snapshotTree(fixture.state);
  const stdouts: string[] = [];
  for (const args of [RECOVERY_TEXT, ALERTS_TEXT, DOCTOR_TEXT]) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, args.join(' ') + ': ' + run.output().stderr);
    stdouts.push(run.output().stdout);
  }
  // `recovery plan --output json` does not project `metadata`; the degraded
  // classification itself is asserted through doctor/alerts below, and here
  // only the absence of forged fields on the addressed lock.
  const locks = await recoveryLocks(fixture);
  const entry = locks.find((lock) => lock.name === name);
  assert.ok(entry, 'diagnóstico do lock ' + name + ' ausente');
  assert.equal(entry.task_id, undefined, name + ' vazou task_id forjado');
  assert.equal(entry.workspace_id, undefined, name + ' vazou workspace_id forjado');
  assert.equal(entry.pid, undefined, name + ' vazou pid forjado');
  assert.equal(entry.started_at, undefined, name + ' vazou started_at forjado');
  const others = locks.filter((lock) => lock.name !== name);
  assert.equal(others.length, 3);
  assert.ok(stdouts[2]!.includes('metadados ' + metadata), 'doctor sem metadados ' + metadata + ' para ' + name);
  const alerts = await runArgs(fixture, ALERTS_JSON);
  assert.equal(alerts.code, 0, alerts.run.output().stderr);
  const alertsReport = JSON.parse(alerts.run.output().stdout) as {
    locks_checked: number;
    alerts: { lock_name?: string; lock_metadata?: string; started_at?: string }[];
  };
  assert.equal(alertsReport.locks_checked, 4);
  const lockAlerts = alertsReport.alerts.filter((alert) => alert.lock_name === name);
  assert.ok(lockAlerts.length > 0, 'alertas sem o lock degradado ' + name);
  for (const alert of lockAlerts) {
    assert.equal(alert.lock_metadata, metadata, name);
    assert.equal(alert.started_at, undefined, name + ' gerou alerta stale forjado');
  }
  const doctorJson = await runArgs(fixture, DOCTOR_JSON);
  assert.equal(doctorJson.code, 0, doctorJson.run.output().stderr);
  const doctorReport = JSON.parse(doctorJson.run.output().stdout) as {
    recovery: { inspected: boolean; locks_total: number; locks: LockEntry[] };
  };
  assert.equal(doctorReport.recovery.inspected, true);
  assert.equal(doctorReport.recovery.locks_total, 4);
  const doctorEntry = doctorReport.recovery.locks.find((lock) => lock.name === name)!;
  assert.equal(doctorEntry.metadata, metadata, name);
  assert.equal(doctorEntry.task_id, undefined, name);
  assert.equal(doctorEntry.workspace_id, undefined, name);
  assert.equal(doctorEntry.pid, undefined, name);
  for (const marker of forbidden) {
    for (const stdout of stdouts) assert.equal(stdout.includes(marker), false, 'leitura vazou ' + marker);
    assert.equal(alerts.run.output().stdout.includes(marker), false, 'alerts vazou ' + marker);
    assert.equal(doctorJson.run.output().stdout.includes(marker), false, 'doctor vazou ' + marker);
  }
  await assertStateUnchanged(fixture, corrupted);
  await restore();
  await assertHealthyReadings(fixture);
}

async function rewriteRaw(path: string, content: string) {
  const original = await readFile(path);
  await writeFile(path, content, { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

async function rewriteLockJson(path: string, mutate: (value: Record<string, unknown>) => void) {
  const original = await readFile(path);
  const value = JSON.parse(original.toString('utf8')) as Record<string, unknown>;
  mutate(value);
  await writeFile(path, JSON.stringify(value) + '\n', { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

test('healthy lock readings are readable across both workspaces', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.state);
  await assertHealthyReadings(fixture);
  await assertStateUnchanged(fixture, before);
});

// ---------------------------------------------------------------------------
// Content damage per lock kind (degraded diagnostic, never forged fields).
// ---------------------------------------------------------------------------

const execVectors: Record<string, { corrupt: (f: ChaosFixture) => Promise<() => Promise<void>>; metadata: 'invalid' | 'empty'; forbidden: string[] }> = {
  'JSON truncado': { corrupt: (f) => rewriteRaw(f.pathExecA, '{"workspace_id":"firmvs","task_id":"task_1111'), metadata: 'invalid', forbidden: [] },
  'não-objeto (array)': { corrupt: (f) => rewriteRaw(f.pathExecA, '[]\n'), metadata: 'invalid', forbidden: [] },
  'não-objeto (string)': { corrupt: (f) => rewriteRaw(f.pathExecA, '"lock"\n'), metadata: 'invalid', forbidden: [] },
  'arquivo vazio': { corrupt: (f) => rewriteRaw(f.pathExecA, ''), metadata: 'empty', forbidden: [] },
  'pid removido': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { delete v.pid; }), metadata: 'invalid', forbidden: [] },
  'workspace_id removido': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { delete v.workspace_id; }), metadata: 'invalid', forbidden: [] },
  'started_at removido': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { delete v.started_at; }), metadata: 'invalid', forbidden: [] },
  'campo extra': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.extra = SENTINEL; }), metadata: 'invalid', forbidden: [SENTINEL] },
  'campo operation estranho ao escritor': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.operation = 'finish'; }), metadata: 'invalid', forbidden: [] },
  'workspace divergente do nome do arquivo': {
    corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.workspace_id = 'dialogix'; v.pid = 987651; }),
    metadata: 'invalid', forbidden: ['987651'],
  },
  'task divergente do nome do arquivo': {
    corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.task_id = TASK_B; v.pid = 987652; }),
    metadata: 'invalid', forbidden: ['987652'],
  },
  'pid zero': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.pid = 0; }), metadata: 'invalid', forbidden: [] },
  'pid negativo': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.pid = -3; }), metadata: 'invalid', forbidden: [] },
  'pid fracionário': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.pid = 12345.5; }), metadata: 'invalid', forbidden: [] },
  'pid como string': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.pid = '987653'; }), metadata: 'invalid', forbidden: ['987653'] },
  'pid nulo': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.pid = null; }), metadata: 'invalid', forbidden: [] },
  'started_at só a data': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.started_at = '2026-12-12'; }), metadata: 'invalid', forbidden: ['2026-12-12'] },
  'started_at sem milissegundos': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.started_at = '2026-12-15T10:00:00Z'; }), metadata: 'invalid', forbidden: ['2026-12-15T10:00:00Z'] },
  'started_at inválido': { corrupt: (f) => rewriteLockJson(f.pathExecA, (v) => { v.started_at = 'nunca'; }), metadata: 'invalid', forbidden: ['nunca'] },
  'chave JSON duplicada (pid)': {
    corrupt: (f) => rewriteRaw(f.pathExecA, '{"workspace_id":"firmvs","task_id":"' + TASK_A + '","pid":111,"pid":987654,"started_at":"' + STARTED + '"}\n'),
    metadata: 'invalid', forbidden: ['987654'],
  },
  'espaçamento não-canônico': {
    corrupt: async (f) => {
      const value = JSON.parse(executionLock('firmvs', TASK_A, 12345)) as Record<string, unknown>;
      return rewriteRaw(f.pathExecA, JSON.stringify(value, null, 2) + '\n');
    },
    metadata: 'invalid', forbidden: [],
  },
  'escape unicode não-canônico': {
    corrupt: (f) => rewriteRaw(f.pathExecA, executionLock('firmvs', TASK_A, 12345).replace('firmvs', 'firm\\u0076s')),
    metadata: 'invalid', forbidden: [],
  },
  'outro workspace forja campo extra': { corrupt: (f) => rewriteLockJson(f.pathExecB, (v) => { v.extra = SENTINEL; }), metadata: 'invalid', forbidden: [SENTINEL] },
};

for (const [name, vector] of Object.entries(execVectors)) {
  test('execution lock chaos degrades without forged fields: ' + name, async (t) => {
    const fixture = await seed(t);
    const target = name.includes('outro workspace') ? execName('dialogix', TASK_B) : execName('firmvs', TASK_A);
    await assertInvalidChaos(fixture, async () => ({
      restore: await vector.corrupt(fixture), name: target, metadata: vector.metadata, forbidden: vector.forbidden,
    }));
  });
}

const runtimeVectors: Record<string, { corrupt: (f: ChaosFixture) => Promise<() => Promise<void>>; forbidden: string[] }> = {
  'JSON truncado': { corrupt: (f) => rewriteRaw(f.pathRuntimeA, '{"schema_version":1,"operation_id":"34'), forbidden: [] },
  'não-objeto (número)': { corrupt: (f) => rewriteRaw(f.pathRuntimeA, '42\n'), forbidden: [] },
  'operation_id removido': { corrupt: (f) => rewriteLockJson(f.pathRuntimeA, (v) => { delete v.operation_id; }), forbidden: [] },
  'campo extra': { corrupt: (f) => rewriteLockJson(f.pathRuntimeA, (v) => { v.extra = SENTINEL; }), forbidden: [SENTINEL] },
  'schema_version 2': { corrupt: (f) => rewriteLockJson(f.pathRuntimeA, (v) => { v.schema_version = 2; }), forbidden: [] },
  'operação desconhecida': { corrupt: (f) => rewriteLockJson(f.pathRuntimeA, (v) => { v.operation = 'retry'; }), forbidden: [] },
  'session_id divergente do nome do arquivo': { corrupt: (f) => rewriteLockJson(f.pathRuntimeA, (v) => { v.session_id = SESSION_B; }), forbidden: [SESSION_B] },
  'started_at só a data': { corrupt: (f) => rewriteLockJson(f.pathRuntimeA, (v) => { v.started_at = '2026-12-12'; }), forbidden: ['2026-12-12'] },
  'chave JSON duplicada (operation_id)': {
    corrupt: (f) => rewriteRaw(f.pathRuntimeA,
      '{"schema_version":1,"operation_id":"' + OPERATION_A + '","operation_id":"99999999-9999-4999-8999-999999999999","session_id":"' + SESSION_A
      + '","task_id":"' + TASK_A + '","workspace_id":"firmvs","operation":"finish","started_at":"' + STARTED + '"}\n'),
    forbidden: ['99999999-9999-4999-8999-999999999999'],
  },
};

for (const [name, vector] of Object.entries(runtimeVectors)) {
  test('runtime-session lock chaos degrades without forged fields: ' + name, async (t) => {
    const fixture = await seed(t);
    await assertInvalidChaos(fixture, async () => ({
      restore: await vector.corrupt(fixture), name: runtimeName(SESSION_A), metadata: 'invalid', forbidden: vector.forbidden,
    }));
  });
}

const planVectors: Record<string, { corrupt: (f: ChaosFixture) => Promise<() => Promise<void>>; metadata: 'invalid' | 'empty'; forbidden: string[] }> = {
  'conteúdo JSON forjado': {
    corrupt: (f) => rewriteRaw(f.pathPlanA, JSON.stringify({ task_id: TASK_B, workspace_id: 'dialogix', pid: 987655, started_at: STARTED }) + '\n'),
    metadata: 'invalid', forbidden: ['987655'],
  },
  'conteúdo não-objeto': { corrupt: (f) => rewriteRaw(f.pathPlanA, '123\n'), metadata: 'invalid', forbidden: [] },
  'JSON truncado': { corrupt: (f) => rewriteRaw(f.pathPlanA, '{"task_id":'), metadata: 'invalid', forbidden: [] },
  'só espaços': { corrupt: (f) => rewriteRaw(f.pathPlanA, ' \n'), metadata: 'empty', forbidden: [] },
};

for (const [name, vector] of Object.entries(planVectors)) {
  test('task-transition lock chaos degrades without forged fields: ' + name, async (t) => {
    const fixture = await seed(t);
    await assertInvalidChaos(fixture, async () => ({
      restore: await vector.corrupt(fixture), name: planLockName(TASK_A), metadata: vector.metadata, forbidden: vector.forbidden,
    }));
  });
}

// ---------------------------------------------------------------------------
// Structural damage (inspection throws; doctor degrades explicitly).
// ---------------------------------------------------------------------------

test('execution lock as symlink closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const original = await readFile(fixture.pathExecA);
    const target = join(fixture.root, 'outside-target.lock');
    await writeFile(target, executionLock('firmvs', TASK_A, 45678), { mode: 0o600 });
    await rm(fixture.pathExecA);
    await symlink(target, fixture.pathExecA);
    return async () => {
      await rm(fixture.pathExecA);
      await writeFile(fixture.pathExecA, original, { mode: 0o600 });
      await rm(target, { force: true });
    };
  });
});

test('execution lock with hardlink closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const twin = join(fixture.runnerLocks, execName('firmvs', TASK_TWIN));
    await link(fixture.pathExecA, twin);
    return async () => { await rm(twin, { force: true }); };
  });
});

test('execution lock with broad permissions closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    await chmod(fixture.pathExecA, 0o644);
    return async () => { await chmod(fixture.pathExecA, 0o600); };
  });
});

test('execution lock above the per-file ceiling closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => rewriteRaw(fixture.pathExecA, 'x'.repeat(17 * 1024)));
});

test('runner-locks aggregate above 16 MiB closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const created: string[] = [];
    for (let index = 0; index < 1100; index += 1) {
      const taskId = 'task_00000000-0000-4000-8000-' + String(index).padStart(12, '0');
      const path = join(fixture.runnerLocks, execName('firmvs', taskId));
      await writeFile(path, '', { mode: 0o600 });
      await truncate(path, 16 * 1024);
      created.push(path);
    }
    return async () => { for (const path of created) await rm(path, { force: true }); };
  });
});

test('runner-locks with too many entries closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const created: string[] = [];
    for (let index = 0; index < 10_001; index += 1) {
      const path = join(fixture.runnerLocks, 'junk-' + index);
      await writeFile(path, '', { mode: 0o600 });
      created.push(path);
    }
    return async () => { for (const path of created) await rm(path, { force: true }); };
  });
});

test('runner-locks directory with broad permissions closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    await chmod(fixture.runnerLocks, 0o755);
    return async () => { await chmod(fixture.runnerLocks, 0o700); };
  });
});

test('runtime-locks directory as symlink closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const backup = fixture.runtimeLocks + '-backup';
    const elsewhere = join(fixture.root, 'elsewhere');
    await mkdir(elsewhere, { mode: 0o700 });
    await rename(fixture.runtimeLocks, backup);
    await symlink(elsewhere, fixture.runtimeLocks);
    return async () => {
      await rm(fixture.runtimeLocks);
      await rename(backup, fixture.runtimeLocks);
      await rm(elsewhere, { recursive: true, force: true });
    };
  });
});

test('plans directory as regular file closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const backup = fixture.plans + '-backup';
    await rename(fixture.plans, backup);
    await writeFile(fixture.plans, 'not a directory', { mode: 0o600 });
    return async () => {
      await rm(fixture.plans, { force: true });
      await rename(backup, fixture.plans);
    };
  });
});

test('execution lock replaced by a directory closes readings', async (t) => {
  const fixture = await seed(t);
  await assertThrowChaos(fixture, async () => {
    const original = await readFile(fixture.pathExecA);
    await rm(fixture.pathExecA);
    await mkdir(fixture.pathExecA, { mode: 0o700 });
    return async () => {
      await rm(fixture.pathExecA, { recursive: true, force: true });
      await writeFile(fixture.pathExecA, original, { mode: 0o600 });
    };
  });
});

// ---------------------------------------------------------------------------
// Controls: foreign files ignored, absent directories, coherent re-forge.
// ---------------------------------------------------------------------------

test('foreign files in lock directories are ignored without exposure', async (t) => {
  const fixture = await seed(t);
  await writeFile(join(fixture.runnerLocks, 'notes.txt'), JUNK, { mode: 0o600 });
  await writeFile(join(fixture.runtimeLocks, 'README'), JUNK, { mode: 0o600 });
  await writeFile(join(fixture.plans, 'notes.txt'), JUNK, { mode: 0o600 });
  const before = await snapshotTree(fixture.state);
  await assertHealthyReadings(fixture);
  await assertStateUnchanged(fixture, before);
  for (const args of [RECOVERY_TEXT, ALERTS_TEXT, DOCTOR_TEXT]) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, run.output().stderr);
    assert.equal(run.output().stdout.includes(JUNK), false, args.join(' '));
  }
});

test('absent lock directories read as zero locks', async (t) => {
  const fixture = await seed(t);
  await rm(fixture.runnerLocks, { recursive: true, force: true });
  await rm(fixture.runtimeLocks, { recursive: true, force: true });
  await rm(fixture.plans, { recursive: true, force: true });
  const before = await snapshotTree(fixture.state);
  const recovery = await runArgs(fixture, RECOVERY_JSON);
  assert.equal(recovery.code, 0, recovery.run.output().stderr);
  const parsed = JSON.parse(recovery.run.output().stdout) as { locks_total: number; locks: LockEntry[] };
  assert.equal(parsed.locks_total, 0);
  assert.deepEqual(parsed.locks, []);
  const doctor = await runArgs(fixture, DOCTOR_TEXT);
  assert.equal(doctor.code, 0, doctor.run.output().stderr);
  assert.ok(doctor.run.output().stdout.includes('Locks encontrados: 0'));
  const alerts = await runArgs(fixture, ALERTS_JSON);
  assert.equal(alerts.code, 0, alerts.run.output().stderr);
  assert.equal((JSON.parse(alerts.run.output().stdout) as { locks_checked: number }).locks_checked, 0);
  await assertStateUnchanged(fixture, before);
  // `state` must remain a real directory for the snapshot helper above.
  assert.ok((await lstat(fixture.state)).isDirectory());
  assert.ok(await realpath(fixture.state));
});

// Documented residue: a lock file rewritten coherently in the exact writer
// format for its own filename (here a new firmvs/TASK_TWIN execution lock)
// is indistinguishable from legitimate state for any local reader — there
// is no signature outside the local state. Pinned as exact reader behavior.
test('coherently re-forged lock in writer format for its filename is indistinguishable (documented residue)', async (t) => {
  const fixture = await seed(t);
  const twin = join(fixture.runnerLocks, execName('firmvs', TASK_TWIN));
  await writeFile(twin, executionLock('firmvs', TASK_TWIN, 34567), { mode: 0o600 });
  const { run, code } = await runArgs(fixture, RECOVERY_JSON);
  assert.equal(code, 0, run.output().stderr);
  const parsed = JSON.parse(run.output().stdout) as { locks_total: number; locks: LockEntry[] };
  assert.equal(parsed.locks_total, 5);
  const entry = parsed.locks.find((lock) => lock.name === execName('firmvs', TASK_TWIN))!;
  assert.equal(entry.pid, 34567);
  assert.equal(entry.workspace_id, 'firmvs');
  assert.equal(entry.task_id, TASK_TWIN);
});
