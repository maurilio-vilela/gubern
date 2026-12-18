import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {
  assertRunnerWorkspaceSafe,
  buildSandboxArguments,
  getCurrentRealUidProcessCount,
  loadRunnerProfiles,
  parseRunnerProfiles,
  runSandboxedCommand,
  runnerCommandFingerprint,
  saveRunnerRunRecord,
  listRunnerRunRecords,
  type RunnerProfile,
} from '../src/sandbox-runner.js';

function profile(overrides: Partial<RunnerProfile> = {}): RunnerProfile {
  return {
    id: 'node-tests',
    executable: '/usr/bin/node',
    args: ['--version'],
    timeout_seconds: 30,
    cpu_seconds: 20,
    memory_mb: 1024,
    process_limit: 32,
    file_size_mb: 128,
    max_output_bytes: 16_384,
    ...overrides,
  };
}

function profileRegistry(value: RunnerProfile): unknown {
  return { version: 1, profiles: [{ ...value, args: [...value.args] }] };
}

test('runner profile parser accepts a bounded static command profile', () => {
  const parsed = parseRunnerProfiles(profileRegistry(profile()));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.id, 'node-tests');
  assert.deepEqual(parsed[0]?.args, ['--version']);
});

test('runner profile parser rejects shells, interpolated args and excessive limits', () => {
  assert.throws(() => parseRunnerProfiles(profileRegistry(profile({ executable: '/bin/bash' }))), /shell ou de elevação bloqueado/);
  assert.throws(() => parseRunnerProfiles(profileRegistry(profile({ args: ['${TASK_ID}'] }))), /interpolação dinâmica/);
  assert.throws(() => parseRunnerProfiles(profileRegistry(profile({ timeout_seconds: 0 }))), /Limites inválidos/);
  assert.throws(() => parseRunnerProfiles(profileRegistry(profile({ max_output_bytes: 2 * 1024 * 1024 }))), /Limites inválidos/);
});

test('automatic retry policy parsing: opt-in, default 2, hard cap 3 and fail-closed invalid forms (ADR-0030)', () => {
  const raw = (automatic_retry: unknown): unknown => ({ version: 1, profiles: [{ ...profile(), automatic_retry }] });
  assert.equal(parseRunnerProfiles(profileRegistry(profile()))[0]?.automatic_retry, undefined);
  assert.deepEqual(parseRunnerProfiles(raw({}))[0]?.automatic_retry, { max_automatic_attempts: 2 });
  assert.deepEqual(parseRunnerProfiles(raw({ max_automatic_attempts: 1 }))[0]?.automatic_retry, { max_automatic_attempts: 1 });
  assert.deepEqual(parseRunnerProfiles(raw({ max_automatic_attempts: 3 }))[0]?.automatic_retry, { max_automatic_attempts: 3 });
  for (const invalid of [
    { max_automatic_attempts: 0 },
    { max_automatic_attempts: 4 },
    { max_automatic_attempts: 1.5 },
    { max_automatic_attempts: '2' },
    { max_automatic_attempts: 2, unexpected: true },
    { unexpected: true },
    null,
    'enabled',
  ]) {
    assert.throws(
      () => parseRunnerProfiles(raw(invalid)),
      /Política de retry automático inválida no perfil runner 0\./,
    );
  }
});

test('nproc baseline counts tasks (threads) of the real UID only, matching RLIMIT_NPROC (ADR-0034/B3)', async (t) => {
  const proc = await mkdtemp(join(tmpdir(), 'gubern-fake-proc-'));
  t.after(async () => rm(proc, { recursive: true, force: true }));
  const procEntry = async (pid: string, uid: number, taskCount: number): Promise<void> => {
    await mkdir(join(proc, pid, 'task'), { recursive: true });
    await writeFile(join(proc, pid, 'status'), `Name:\tp\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
    for (let index = 0; index < taskCount; index += 1) {
      await writeFile(join(proc, pid, 'task', String(index + 1)), '');
    }
  };
  // Um processo multithread do UID conta todas as suas tasks, não 1;
  // processos de outro UID não entram no baseline.
  await procEntry('111', 1000, 3);
  await procEntry('222', 1000, 1);
  await procEntry('333', 999, 5);
  await mkdir(join(proc, 'self'), { recursive: true });
  assert.equal(await getCurrentRealUidProcessCount(proc, 1000), 4);
});

test('nproc baseline fails closed on unreadable own-UID task counts and rejects UID 0 (ADR-0034)', async (t) => {
  const proc = await mkdtemp(join(tmpdir(), 'gubern-fake-proc-fail-'));
  t.after(async () => rm(proc, { recursive: true, force: true }));
  await mkdir(join(proc, '111', 'task'), { recursive: true });
  await writeFile(join(proc, '111', 'status'), 'Uid:\t1000\t1000\t1000\t1000\n');
  // Diretório task/ vazio para processo do próprio UID: contagem ilegível
  // não pode virar baseline 0 silencioso.
  await assert.rejects(getCurrentRealUidProcessCount(proc, 1000), /Contagem de tarefas do usuário inválida/);
  await writeFile(join(proc, '111', 'status'), 'Name:\tsem-uid\n');
  await assert.rejects(
    getCurrentRealUidProcessCount(proc, 1000),
    /Não foi possível identificar o UID real/,
  );
  await assert.rejects(getCurrentRealUidProcessCount(proc, 0), /sem privilégios/);
});

test('nproc baseline on the real /proc counts at least the current process tasks', async (t) => {
  if (process.platform !== 'linux' || process.getuid?.() === 0) return t.skip('Linux non-root only');
  const count = await getCurrentRealUidProcessCount();
  assert.ok(Number.isSafeInteger(count) && count >= 1);
});

test('nproc baseline skips a process that vanished between listing and reading its status', async (t) => {
  const proc = await mkdtemp(join(tmpdir(), 'gubern-fake-proc-vanish-'));
  t.after(async () => rm(proc, { recursive: true, force: true }));
  // Processo morto entre o readdir e a leitura: status vira ENOENT/ESRCH e
  // sai da contagem sem derrubar o baseline dos processos vivos do UID.
  await mkdir(join(proc, '111', 'task'), { recursive: true });
  await symlink(join(proc, 'does-not-exist'), join(proc, '111', 'status'));
  await mkdir(join(proc, '222', 'task'), { recursive: true });
  await writeFile(join(proc, '222', 'status'), 'Uid:\t1000\t1000\t1000\t1000\n');
  await writeFile(join(proc, '222', 'task', '1'), '');
  await writeFile(join(proc, '222', 'task', '2'), '');
  assert.equal(await getCurrentRealUidProcessCount(proc, 1000), 2);
});

test('nproc baseline tolerates short-lived processes dying during the /proc scan (C7-28)', async (t) => {
  if (process.platform !== 'linux' || process.getuid?.() === 0) return t.skip('Linux non-root only');
  // Regressão do flake B11 (corrida 2 da C7-28): ESRCH cru vazava do probe
  // quando um processo do UID morria no meio da varredura. Sob churn real,
  // a contagem nunca lança e sempre inclui o processo corrente.
  const exits: Array<Promise<void>> = [];
  try {
    for (let index = 0; index < 60; index += 1) {
      const child = spawn('/bin/true', [], { stdio: 'ignore' });
      exits.push(new Promise<void>((resolve) => child.once('close', () => resolve())));
      const count = await getCurrentRealUidProcessCount();
      assert.ok(Number.isSafeInteger(count) && count >= 1);
    }
  } finally {
    await Promise.all(exits);
  }
});

test('nproc baseline wraps raw OS errors from the /proc root and per-process reads in a stable PT error (AUTO-03)', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'gubern-fake-proc-root-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const capture = async (promise: Promise<number>): Promise<NodeJS.ErrnoException> => {
    try {
      await promise;
    } catch (error) {
      return error as NodeJS.ErrnoException;
    }
    throw new Error('esperava rejeição do baseline');
  };
  const assertStable = (error: NodeJS.ErrnoException): void => {
    assert.equal(error.code, undefined);
    assert.match(error.message, /Não foi possível (enumerar|contar).*limite de processos não pode ser aplicado com segurança/);
    assert.ok(!error.message.includes(base), `caminho absoluto vazou: ${error.message}`);
    assert.ok(!/ENOENT|ENOTDIR|EACCES|ESRCH/.test(error.message), `código cru vazou: ${error.message}`);
  };
  // Raiz inexistente (ENOENT cru) e raiz que é arquivo (ENOTDIR cru) viram
  // o mesmo erro estável PT, sem código nem caminho absoluto.
  assertStable(await capture(getCurrentRealUidProcessCount(join(base, 'missing'), 1000)));
  await writeFile(join(base, 'file'), 'x');
  assertStable(await capture(getCurrentRealUidProcessCount(join(base, 'file'), 1000)));
  // task/ como arquivo regular: ENOTDIR por-processo também não vaza cru.
  const proc = join(base, 'proc');
  await mkdir(join(proc, '111'), { recursive: true });
  await writeFile(join(proc, '111', 'status'), 'Uid:\t1000\t1000\t1000\t1000\n');
  await writeFile(join(proc, '111', 'task'), 'not-a-dir');
  assertStable(await capture(getCurrentRealUidProcessCount(proc, 1000)));
});

test('sandbox arguments disable network, keep system files read-only and bind only the managed worktree writable', () => {
  const args = buildSandboxArguments('/state/worktrees/firmvs/task_example', profile());
  assert.ok(args.includes('--unshare-net'));
  assert.ok(args.includes('--unshare-user'));
  assert.ok(args.includes('--unshare-pid'));
  assert.ok(args.includes('--clearenv'));
  const tmpSizeIndex = args.indexOf('--size');
  assert.ok(tmpSizeIndex >= 0);
  assert.equal(args[tmpSizeIndex + 1], '134217728');
  assert.equal(args[tmpSizeIndex + 2], '--tmpfs');
  assert.ok(args.some((value, index) => value === '--ro-bind-try' && args[index + 1] === '/usr'));
  assert.ok(args.some((value, index) => value === '--bind'
    && args[index + 1] === '/state/worktrees/firmvs/task_example'
    && args[index + 2] === '/workspace'));
  assert.ok(args.includes('--tmpfs'));
  assert.ok(args.includes('/tmp'));
  assert.ok(args.includes('--chdir'));
  assert.equal(args.at(-2), '/usr/bin/node');
  assert.equal(args.at(-1), '--version');
});

test('reviewer sandbox mounts the task worktree read-only', () => {
  const args = buildSandboxArguments('/state/worktrees/firmvs/task_example', profile(), 'read-only');
  assert.ok(args.some((value, index) => value === '--ro-bind'
    && args[index + 1] === '/state/worktrees/firmvs/task_example'
    && args[index + 2] === '/workspace'));
  assert.equal(args.some((value, index) => value === '--bind'
    && args[index + 1] === '/state/worktrees/firmvs/task_example'), false);
  assert.ok(args.includes('--unshare-net'));
});

test('runner security scan allows example env templates but blocks real environment files and key material', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-sensitive-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, '.env.example'), 'API_URL=https://example.invalid\\n');
  await assertRunnerWorkspaceSafe(root);
  await writeFile(join(root, '.env'), 'API_TOKEN=must-not-be-read\\n');
  await assert.rejects(assertRunnerWorkspaceSafe(root), /potencialmente sensíveis/);
  await rm(join(root, '.env'));
  await writeFile(join(root, 'service.pem'), 'PRIVATE KEY MATERIAL');
  await assert.rejects(assertRunnerWorkspaceSafe(root), /service.pem/);
  await rm(join(root, 'service.pem'));
  await mkdir(join(root, '.aws'));
  await assert.rejects(assertRunnerWorkspaceSafe(root), /\.aws/);
  await rm(join(root, '.aws'), { recursive: true, force: true });
  const externalRoot = await mkdtemp(join(tmpdir(), 'gubern-runner-outside-'));
  t.after(async () => rm(externalRoot, { recursive: true, force: true }));
  const externalSecret = join(externalRoot, 'host-private-data.txt');
  await writeFile(externalSecret, 'host-private-data');
  const { link } = await import('node:fs/promises');
  await link(externalSecret, join(root, 'linked-data.txt'));
  await assert.rejects(assertRunnerWorkspaceSafe(root), /hard link/);
});

test('runner registry requires a private local file and an executable in a system mount', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-profiles-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'runner-profiles.yaml');
  await writeFile(path, [
    'version: 1',
    'profiles:',
    '  - id: node-tests',
    '    executable: /usr/bin/true',
    '    args: []',
    '    timeout_seconds: 30',
    '    cpu_seconds: 20',
    '    memory_mb: 512',
    '    process_limit: 16',
    '    file_size_mb: 16',
    '    max_output_bytes: 16384',
    '',
  ].join('\n'), { mode: 0o600 });
  const loaded = await loadRunnerProfiles(root);
  assert.equal(loaded[0]?.id, 'node-tests');
  await chmod(path, 0o644);
  await assert.rejects(loadRunnerProfiles(root), /permissões 0600/);
});

test('runner registry reads empty when the state directory does not exist yet and fails closed when it exists without the registry', async (t) => {
  const missingRoot = await mkdtemp(join(tmpdir(), 'gubern-runner-profiles-missing-'));
  t.after(async () => rm(missingRoot, { recursive: true, force: true }));
  const missingState = join(missingRoot, 'does-not-exist');
  assert.deepEqual(await loadRunnerProfiles(missingState), []);
  const { stat: statFs } = await import('node:fs/promises');
  await assert.rejects(statFs(missingState));

  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-profiles-nofile-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await assert.rejects(loadRunnerProfiles(root), /Registry de perfis não encontrado/);
});

test('runner rejects a worktree symlink and never invokes the process launcher', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-link-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const link = join(root, 'worktree-link');
  const { symlink } = await import('node:fs/promises');
  await symlink(root, link);
  let invoked = false;
  const spawnProcess = (() => {
    invoked = true;
    throw new Error('must not spawn');
  }) as unknown as typeof spawn;
  await assert.rejects(runSandboxedCommand(link, profile(), {
    bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit',
  }, { spawn_process: spawnProcess }), /diretório real/);
  assert.equal(invoked, false);
});

test('sandbox runner invokes prlimit with a fixed argument vector and captures bounded output', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-worktree-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  let capturedCommand = '';
  let capturedArgs: readonly string[] = [];
  let capturedOptions: Record<string, unknown> = {};
  const fakeSpawn = ((command: string, args: string[], options: Record<string, unknown>) => {
    capturedCommand = command;
    capturedArgs = args;
    capturedOptions = options;
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough; stderr: PassThrough; pid: number; kill: (signal?: NodeJS.Signals) => boolean;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = 12345;
    child.kill = () => true;
    queueMicrotask(() => {
      child.stdout.write('sandbox-ok\n');
      child.stderr.write('bounded-stderr\n');
      child.stdout.end();
      child.stderr.end();
      child.emit('close', 0, null);
    });
    return child;
  }) as unknown as typeof spawn;
  const result = await runSandboxedCommand(root, profile(), {
    bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit',
  }, { spawn_process: fakeSpawn });
  assert.equal(result.status, 'completed');
  assert.match(result.stdout, /sandbox-ok/);
  assert.match(result.stderr, /bounded-stderr/);
  assert.equal(capturedCommand, '/usr/bin/prlimit');
  assert.ok(capturedArgs.some((value) => value === '--unshare-net'));
  assert.ok(capturedArgs.includes('--cpu=20:20'));
  assert.ok(capturedArgs.includes('--as=1073741824:1073741824'));
  const processLimit = capturedArgs.find((value) => /^--nproc=\d+:\d+$/.test(value));
  assert.ok(processLimit);
  const processLimitValue = Number(processLimit.match(/^--nproc=(\d+):/)?.[1]);
  assert.ok(processLimitValue >= profile().process_limit);
  assert.equal(capturedOptions.shell, undefined);
  assert.equal(capturedOptions.detached, true);
  assert.equal(result.command_sha256, runnerCommandFingerprint(profile()));
});

test('runner terminates the process group when combined output exceeds the profile limit', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-output-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const signals: string[] = [];
  const fakeSpawn = (() => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough; stderr: PassThrough; pid: number; kill: (signal?: NodeJS.Signals) => boolean;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = 9876;
    child.kill = () => true;
    queueMicrotask(() => {
      child.stdout.write(Buffer.alloc(4096, 65));
      child.stdout.end();
      child.stderr.end();
      child.emit('close', null, 'SIGTERM');
    });
    return child;
  }) as unknown as typeof spawn;
  const result = await runSandboxedCommand(root, profile({ max_output_bytes: 1024 }), {
    bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit',
  }, {
    spawn_process: fakeSpawn,
    signal_process_group: (_pid, signal) => { signals.push(signal); },
  });
  assert.equal(result.status, 'output_limit');
  assert.ok(signals.includes('SIGTERM'));
  assert.ok(result.stdout_bytes > 1024);
  assert.ok(Buffer.byteLength(result.stdout) <= 1024);
});

test('runner run records are atomically persisted with private permissions and no process output', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-run-record-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const record = {
    schema_version: 1 as const,
    run_id: '8f87113b-43cc-45ad-9fe5-6af8f14f2c31',
    task_id: 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31',
    workspace_id: 'firmvs',
    profile_id: 'node-tests',
    command_sha256: 'a'.repeat(64),
    status: 'running' as const,
    started_at: new Date().toISOString(),
  };
  const path = await saveRunnerRunRecord(root, record);
  const info = await stat(path);
  assert.equal(info.mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), record);
  assert.deepEqual(await listRunnerRunRecords(root), [record]);
});

test('sandbox runner can send one bounded protocol request on stdin and forward stdout chunks', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-stdin-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  let capturedArgs: readonly string[] = [];
  let capturedOptions: Record<string, unknown> = {};
  let receivedInput = '';
  const streamed: string[] = [];
  const fakeSpawn = ((_command: string, args: string[], options: Record<string, unknown>) => {
    capturedArgs = args;
    capturedOptions = options;
    const child = new EventEmitter() as EventEmitter & {
      stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; pid: number; kill: (signal?: NodeJS.Signals) => boolean;
    };
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = 12346;
    child.kill = () => true;
    child.stdin.on('data', (chunk: Buffer) => { receivedInput += chunk.toString('utf8'); });
    child.stdin.on('end', () => {
      queueMicrotask(() => {
        child.stdout.write('{"type":"status","status":"running"}\n');
        child.stdout.end();
        child.stderr.end();
        child.emit('close', 0, null);
      });
    });
    return child;
  }) as unknown as typeof spawn;
  const input = JSON.stringify({ protocol: 'gubern.runtime.v1', type: 'start' }) + '\n';
  const result = await runSandboxedCommand(root, profile(), {
    bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit',
  }, {
    spawn_process: fakeSpawn,
    stdin_data: input,
    on_stdout: (chunk) => { streamed.push(chunk.toString('utf8')); },
  });
  assert.equal(result.status, 'completed');
  assert.equal(receivedInput, input);
  assert.equal((capturedOptions.stdio as string[])[0], 'pipe');
  assert.ok(streamed.join('').includes('"gubern.runtime.v1"') === false);
  assert.ok(streamed.join('').includes('"status":"running"'));
  assert.ok(capturedArgs.includes('--unshare-net'));
});

test('sandbox runner rejects oversized protocol input before invoking the process', async () => {
  let invoked = false;
  const fakeSpawn = (() => {
    invoked = true;
    throw new Error('must not spawn');
  }) as unknown as typeof spawn;
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-big-stdin-'));
  try {
    await assert.rejects(runSandboxedCommand(root, profile(), {
      bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit',
    }, { spawn_process: fakeSpawn, stdin_data: 'x'.repeat(256 * 1024 + 1) }), /256 KiB/);
    assert.equal(invoked, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
