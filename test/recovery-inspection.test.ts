import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { inspectRecoveryState, type LocalLockDiagnostic } from '../src/recovery-inspection.js';

// Direct-surface suite for `inspectRecoveryState` (C6-04, GUB-017). The CLI
// compositions over this reader (`recovery plan`, `alerts`, `doctor` — and
// the lock content/structural chaos) are already covered in
// `test/recovery-locks-chaos.test.ts`; this file pins only what that suite
// parameterized by a single child/kind left unpinned: the state directory
// itself (absent, file, symlink, broad permissions, path resolving
// elsewhere, unreadable), the per-child directory matrix, the per-kind
// lock-file structural matrix, the 16 KiB boundary, the healthy
// opposite-operation runtime lock, and the stable-error contract (never a
// raw OS error leaking an absolute path). The inspection must never write:
// every reading is bracketed by a byte-identical tree snapshot.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_TWIN = 'task_44444444-4444-4444-8444-444444444444';
const SESSION_A = '31111111-1111-4111-8111-111111111111';
const SESSION_B = '32222222-2222-4222-8222-222222222222';
const OPERATION_A = '34444444-4444-4444-8444-444444444444';
const STARTED = '2026-12-15T10:00:00.000Z';

const execName = (workspaceId: string, taskId: string) => workspaceId + '-' + taskId + '.lock';
const runtimeName = (sessionId: string) => sessionId + '.lock';
const planLockName = (taskId: string) => '.' + taskId + '.lock';

function executionLock(workspaceId: string, taskId: string, pid: number): string {
  return JSON.stringify({ workspace_id: workspaceId, task_id: taskId, pid, started_at: STARTED }) + '\n';
}

function runtimeLock(sessionId: string, taskId: string, workspaceId: string, operation: string): string {
  return JSON.stringify({
    schema_version: 1, operation_id: OPERATION_A, session_id: sessionId, task_id: taskId,
    workspace_id: workspaceId, operation, started_at: STARTED,
  }) + '\n';
}

interface Fixture {
  readonly base: string;
  readonly state: string;
  readonly runnerLocks: string;
  readonly runtimeLocks: string;
  readonly plans: string;
  readonly execPath: string;
  readonly runtimePath: string;
  readonly planPath: string;
}

async function seed(t: test.TestContext): Promise<Fixture> {
  const base = await mkdtemp(join(tmpdir(), 'gubern-recovery-inspection-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const state = join(base, 'state');
  await mkdir(state, { mode: 0o700 });
  const runnerLocks = join(state, 'runner-locks');
  const runtimeLocks = join(state, 'runtime-locks');
  const plans = join(state, 'plans');
  await mkdir(runnerLocks, { mode: 0o700 });
  await mkdir(runtimeLocks, { mode: 0o700 });
  await mkdir(plans, { mode: 0o700 });
  const execPath = join(runnerLocks, execName('firmvs', TASK_A));
  const runtimePath = join(runtimeLocks, runtimeName(SESSION_A));
  const planPath = join(plans, planLockName(TASK_A));
  await writeFile(execPath, executionLock('firmvs', TASK_A, 12345), { mode: 0o600 });
  await writeFile(runtimePath, runtimeLock(SESSION_A, TASK_A, 'firmvs', 'finish'), { mode: 0o600 });
  await writeFile(planPath, '', { mode: 0o600 });
  return { base, state, runnerLocks, runtimeLocks, plans, execPath, runtimePath, planPath };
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
      files.set(rel, kind + '|' + (info.mode & 0o777).toString(8) + '|' + info.nlink + '|' + info.size + '|' + digest);
      if (kind === 'dir') await walk(path);
    }
  };
  await walk(directory);
  return files;
}

function lockByName(locks: readonly LocalLockDiagnostic[], name: string): LocalLockDiagnostic {
  const entry = locks.find((lock) => lock.name === name);
  assert.ok(entry, 'lock ausente na inspeção: ' + name);
  return entry;
}

/** Asserts a stable failure: Portuguese message, no raw OS error, no path leak. */
async function assertStableFailure(run: () => Promise<unknown>, fixture: { readonly base: string; readonly state: string }, pattern: RegExp): Promise<Error & { code?: string }> {
  let caught: unknown;
  try { await run(); } catch (error) { caught = error; }
  assert.ok(caught instanceof Error, 'inspeção deveria rejeitar');
  const error = caught as Error & { code?: string };
  assert.match(error.message, pattern);
  assert.equal(error.message.includes(fixture.base), false, 'mensagem vazou o caminho base: ' + error.message);
  assert.equal(error.message.includes(fixture.state), false, 'mensagem vazou o caminho de estado: ' + error.message);
  assert.equal(error.message.includes('EACCES'), false, 'mensagem vazou erro cru do SO: ' + error.message);
  assert.equal(error.message.includes('permission denied'), false, 'mensagem vazou erro cru do SO: ' + error.message);
  assert.equal(error.message.includes('ENOENT: no such file'), false, 'mensagem vazou erro cru do SO: ' + error.message);
  return error;
}

// ---------------------------------------------------------------------------
// The state directory itself.
// ---------------------------------------------------------------------------

test('absent state directory keeps the ENOENT code under a stable message (doctor distinguishes absent from unreadable by code)', async (t) => {
  const fixture = await seed(t);
  const error = await assertStableFailure(
    () => inspectRecoveryState(join(fixture.base, 'nao-existe')),
    fixture,
    /Diretório de estado local não encontrado\./,
  );
  assert.equal(error.code, 'ENOENT');
});

test('empty-string state directory is the absent-state code under a stable message', async (t) => {
  const fixture = await seed(t);
  const error = await assertStableFailure(
    () => inspectRecoveryState(''),
    fixture,
    /Diretório de estado local não encontrado\./,
  );
  assert.equal(error.code, 'ENOENT');
});

test('state directory as a regular file fails stably', async (t) => {
  const fixture = await seed(t);
  const file = join(fixture.base, 'arquivo');
  await writeFile(file, 'x', { mode: 0o600 });
  await assertStableFailure(() => inspectRecoveryState(file), fixture, /Diretório de estado local inválido ou com permissões amplas\./);
});

test('state directory as a symlink fails stably', async (t) => {
  const fixture = await seed(t);
  const linkPath = join(fixture.base, 'atalho');
  await symlink(fixture.state, linkPath);
  await assertStableFailure(() => inspectRecoveryState(linkPath), fixture, /Diretório de estado local inválido ou com permissões amplas\./);
});

test('state directory with broad permissions fails stably', async (t) => {
  const fixture = await seed(t);
  await chmod(fixture.state, 0o755);
  try {
    await assertStableFailure(() => inspectRecoveryState(fixture.state), fixture, /Diretório de estado local inválido ou com permissões amplas\./);
  } finally { await chmod(fixture.state, 0o700); }
});

test('state directory with a trailing slash fails stably (no silent canonicalization)', async (t) => {
  const fixture = await seed(t);
  await assertStableFailure(() => inspectRecoveryState(fixture.state + '/'), fixture, /Diretório de estado local resolve para outro caminho\./);
});

test('state directory reached through a symlinked parent fails stably', async (t) => {
  const fixture = await seed(t);
  const parentLink = join(fixture.base, 'pai');
  await symlink(fixture.base, parentLink);
  await assertStableFailure(() => inspectRecoveryState(join(parentLink, 'state')), fixture, /Diretório de estado local resolve para outro caminho\./);
});

test('empty state directory inspects as all-empty without writing', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'gubern-recovery-inspection-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const state = join(base, 'state');
  await mkdir(state, { mode: 0o700 });
  const before = await snapshotTree(state);
  const inspection = await inspectRecoveryState(state);
  assert.deepEqual(inspection.runtime, []);
  assert.deepEqual(inspection.runner, []);
  assert.deepEqual(inspection.gates, []);
  assert.deepEqual(inspection.reviews, []);
  assert.deepEqual(inspection.locks, []);
  assert.deepEqual(await snapshotTree(state), before);
});

test('unreadable (0000) state directory fails with a stable message, never a raw OS error', async (t) => {
  const fixture = await seed(t);
  await chmod(fixture.state, 0o000);
  try {
    const error = await assertStableFailure(
      () => inspectRecoveryState(fixture.state),
      fixture,
      /inválido ou ilegível|não pôde ser inspecionado/,
    );
    assert.equal(error.code, undefined);
  } finally { await chmod(fixture.state, 0o700); }
});

test('unreadable (0000) runtime-sessions directory fails with a stable message, never a raw OS error', async (t) => {
  const fixture = await seed(t);
  const sessions = join(fixture.state, 'runtime-sessions');
  await mkdir(sessions, { mode: 0o700 });
  await chmod(sessions, 0o000);
  try {
    const error = await assertStableFailure(
      () => inspectRecoveryState(fixture.state),
      fixture,
      /inválido ou ilegível|ilegível|não pôde ser inspecionado/,
    );
    assert.equal(error.code, undefined);
  } finally { await chmod(sessions, 0o700); }
});

// ---------------------------------------------------------------------------
// Healthy direct readings and content boundaries.
// ---------------------------------------------------------------------------

test('healthy locks read available/empty per kind and the inspection writes nothing', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.state);
  const inspection = await inspectRecoveryState(fixture.state);
  assert.deepEqual(inspection.runtime, []);
  assert.deepEqual(inspection.runner, []);
  assert.deepEqual(inspection.gates, []);
  assert.deepEqual(inspection.reviews, []);
  assert.equal(inspection.locks.length, 3);
  assert.deepEqual(lockByName(inspection.locks, execName('firmvs', TASK_A)), {
    kind: 'execution', name: execName('firmvs', TASK_A), metadata: 'available',
    task_id: TASK_A, workspace_id: 'firmvs', pid: 12345, started_at: STARTED,
  });
  assert.deepEqual(lockByName(inspection.locks, runtimeName(SESSION_A)), {
    kind: 'runtime-session', name: runtimeName(SESSION_A), metadata: 'available',
    task_id: TASK_A, workspace_id: 'firmvs', operation: 'finish',
    operation_id: OPERATION_A, session_id: SESSION_A, started_at: STARTED,
  });
  assert.deepEqual(lockByName(inspection.locks, planLockName(TASK_A)), {
    kind: 'task-transition', name: planLockName(TASK_A), metadata: 'empty',
  });
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

test('runtime-session lock with operation recover reads available', async (t) => {
  const fixture = await seed(t);
  await writeFile(fixture.runtimePath, runtimeLock(SESSION_A, TASK_A, 'firmvs', 'recover'), { mode: 0o600 });
  const inspection = await inspectRecoveryState(fixture.state);
  const entry = lockByName(inspection.locks, runtimeName(SESSION_A));
  assert.equal(entry.metadata, 'available');
  assert.equal(entry.operation, 'recover');
  assert.equal(entry.session_id, SESSION_A);
});

test('execution lock under an uppercase filename degrades without forged fields', async (t) => {
  const fixture = await seed(t);
  await rm(fixture.execPath);
  await writeFile(join(fixture.runnerLocks, 'FIRMVS-' + TASK_A.toUpperCase() + '.lock'), executionLock('firmvs', TASK_A, 222), { mode: 0o600 });
  const inspection = await inspectRecoveryState(fixture.state);
  const entry = lockByName(inspection.locks, 'FIRMVS-' + TASK_A.toUpperCase() + '.lock');
  assert.deepEqual(entry, { kind: 'execution', name: 'FIRMVS-' + TASK_A.toUpperCase() + '.lock', metadata: 'invalid' });
});

test('execution lock with an unsafe-integer pid degrades without forged fields', async (t) => {
  const fixture = await seed(t);
  await writeFile(fixture.execPath, executionLock('firmvs', TASK_A, 9007199254740993), { mode: 0o600 });
  const inspection = await inspectRecoveryState(fixture.state);
  assert.deepEqual(lockByName(inspection.locks, execName('firmvs', TASK_A)), {
    kind: 'execution', name: execName('firmvs', TASK_A), metadata: 'invalid',
  });
});

test('lock content at exactly 16 KiB degrades as invalid; one byte over closes the inspection', async (t) => {
  const fixture = await seed(t);
  await writeFile(fixture.execPath, 'x'.repeat(16 * 1024), { mode: 0o600 });
  const inspection = await inspectRecoveryState(fixture.state);
  assert.deepEqual(lockByName(inspection.locks, execName('firmvs', TASK_A)), {
    kind: 'execution', name: execName('firmvs', TASK_A), metadata: 'invalid',
  });
  await writeFile(fixture.execPath, 'x'.repeat(16 * 1024 + 1), { mode: 0o600 });
  await assertStableFailure(
    () => inspectRecoveryState(fixture.state),
    fixture,
    /Arquivo de lock inválido ou com permissões amplas/,
  );
});

// ---------------------------------------------------------------------------
// Per-child lock-directory structural matrix (single-child vectors were only
// exercised through the CLI suite until now).
// ---------------------------------------------------------------------------

const CHILDREN = [
  { child: 'runner-locks', dir: (f: Fixture) => f.runnerLocks },
  { child: 'runtime-locks', dir: (f: Fixture) => f.runtimeLocks },
  { child: 'plans', dir: (f: Fixture) => f.plans },
] as const;

for (const { child, dir } of CHILDREN) {
  test(child + ' directory as a symlink closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    const elsewhere = join(fixture.base, 'elsewhere');
    await mkdir(elsewhere, { mode: 0o700 });
    await rm(dir(fixture), { recursive: true, force: true });
    await symlink(elsewhere, dir(fixture));
    await assertStableFailure(
      () => inspectRecoveryState(fixture.state),
      fixture,
      new RegExp('Diretório local de locks inválido ou com permissões amplas: ' + child + '\\.'),
    );
  });

  test(child + ' directory as a regular file closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    await rm(dir(fixture), { recursive: true, force: true });
    await writeFile(dir(fixture), 'not a directory', { mode: 0o600 });
    await assertStableFailure(
      () => inspectRecoveryState(fixture.state),
      fixture,
      new RegExp('Diretório local de locks inválido ou com permissões amplas: ' + child + '\\.'),
    );
  });

  test(child + ' directory with broad permissions closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    await chmod(dir(fixture), 0o755);
    try {
      await assertStableFailure(
        () => inspectRecoveryState(fixture.state),
        fixture,
        new RegExp('Diretório local de locks inválido ou com permissões amplas: ' + child + '\\.'),
      );
    } finally { await chmod(dir(fixture), 0o700); }
  });

  test(child + ' directory unreadable (0000) fails with a stable message, never a raw OS error', async (t) => {
    const fixture = await seed(t);
    await chmod(dir(fixture), 0o000);
    try {
      const error = await assertStableFailure(
        () => inspectRecoveryState(fixture.state),
        fixture,
        /Diretório local de locks/,
      );
      assert.equal(error.code, undefined);
    } finally { await chmod(dir(fixture), 0o700); }
  });
}

test('runtime-locks directory above the entry ceiling closes the inspection', async (t) => {
  const fixture = await seed(t);
  for (let index = 0; index < 10_001; index += 1) {
    await writeFile(join(fixture.runtimeLocks, 'junk-' + index), '', { mode: 0o600 });
  }
  await assertStableFailure(
    () => inspectRecoveryState(fixture.state),
    fixture,
    /Diretório local excede o limite de inspeção de locks\./,
  );
});

// ---------------------------------------------------------------------------
// Per-kind lock-file structural matrix.
// ---------------------------------------------------------------------------

const KINDS = [
  {
    kind: 'execution', name: execName('firmvs', TASK_A), twinName: execName('firmvs', TASK_TWIN),
    path: (f: Fixture) => f.execPath, dirPath: (f: Fixture) => f.runnerLocks,
  },
  {
    kind: 'runtime-session', name: runtimeName(SESSION_A), twinName: runtimeName(SESSION_B),
    path: (f: Fixture) => f.runtimePath, dirPath: (f: Fixture) => f.runtimeLocks,
  },
  {
    kind: 'task-transition', name: planLockName(TASK_A), twinName: planLockName(TASK_TWIN),
    path: (f: Fixture) => f.planPath, dirPath: (f: Fixture) => f.plans,
  },
] as const;

for (const { kind, name, twinName, path, dirPath } of KINDS) {
  const pattern = new RegExp('Arquivo de lock inválido ou com permissões amplas: ' + name.replaceAll('.', '\\.') + '\\.');

  test(kind + ' lock as a symlink closes the inspection stably and writes nothing', async (t) => {
    const fixture = await seed(t);
    const original = await readFile(path(fixture));
    const target = join(fixture.base, 'target.lock');
    await writeFile(target, original, { mode: 0o600 });
    await rm(path(fixture));
    await symlink(target, path(fixture));
    const corrupted = await snapshotTree(fixture.state);
    await assertStableFailure(() => inspectRecoveryState(fixture.state), fixture, pattern);
    assert.deepEqual(await snapshotTree(fixture.state), corrupted);
  });

  test(kind + ' lock with a hardlink twin closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    await link(path(fixture), join(dirPath(fixture), twinName));
    const corrupted = await snapshotTree(fixture.state);
    await assertStableFailure(() => inspectRecoveryState(fixture.state), fixture, pattern);
    assert.deepEqual(await snapshotTree(fixture.state), corrupted);
  });

  test(kind + ' lock with broad permissions closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    await chmod(path(fixture), 0o644);
    try {
      await assertStableFailure(() => inspectRecoveryState(fixture.state), fixture, pattern);
    } finally { await chmod(path(fixture), 0o600); }
  });

  test(kind + ' lock replaced by a directory closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    await rm(path(fixture));
    await mkdir(path(fixture), { mode: 0o700 });
    await assertStableFailure(() => inspectRecoveryState(fixture.state), fixture, pattern);
  });

  test(kind + ' lock above the per-file ceiling closes the inspection stably', async (t) => {
    const fixture = await seed(t);
    await writeFile(path(fixture), 'x'.repeat(16 * 1024 + 1), { mode: 0o600 });
    await assertStableFailure(() => inspectRecoveryState(fixture.state), fixture, pattern);
  });
}
