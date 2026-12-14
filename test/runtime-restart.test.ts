import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readEventLedger } from '../src/event-ledger.js';
import { listRuntimeSessionRecords } from '../src/runtime-session.js';

const execFileAsync = promisify(execFile);
const CLI = join(process.cwd(), 'dist', 'test', 'fixtures', 'runtime-cli-process.js');
const PROFILE = 'local-agent';

interface CliProcessResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function cli(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<CliProcessResult> {
  const child = spawn(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...env, USER: 'runtime-restart-test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
  const [code] = await once(child, 'close') as [number | null];
  return { code: code ?? 1, stdout, stderr };
}

async function git(cwd: string, args: readonly string[]): Promise<void> {
  await execFileAsync('git', [...args], { cwd, timeout: 20_000, maxBuffer: 1024 * 1024 });
}

async function setupProject(t: test.TestContext): Promise<{ root: string; taskId: string; worktree: string; env: NodeJS.ProcessEnv }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-restart-'));
  t.after(async () => {
    await delay(750);
    await rm(root, { recursive: true, force: true });
  });
  const repository = join(root, 'firmvs');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(repository);
  await git(repository, ['init', '--initial-branch=main']);
  await git(repository, ['config', 'user.name', 'GUBERN Runtime Restart Test']);
  await git(repository, ['config', 'user.email', 'gubern-runtime@example.invalid']);
  await writeFile(join(repository, 'README.md'), '# Runtime restart fixture\n');
  await git(repository, ['add', 'README.md']);
  await git(repository, ['commit', '-m', 'fixture']);
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null,
  }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS fixture', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['README.md'], policy: 'runtime-restart-test',
      authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  const env: NodeJS.ProcessEnv = { GUBERN_WORKSPACE_FIRMVS: repository };
  const planned = await cli(root, [
    'plan', 'Exercise durable local dispatch', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'A crash never duplicates the local effect', '--timeout', '30',
  ], env);
  assert.equal(planned.code, 0, planned.stderr);
  const taskId = planned.stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  for (const args of [['task', 'ready', taskId], ['task', 'queue', taskId], ['worktree', 'create', taskId]] as const) {
    const result = await cli(root, args, env);
    assert.equal(result.code, 0, result.stderr + result.stdout);
  }
  const worktree = join(root, '.gubern', 'worktrees', 'firmvs', taskId);
  await writeFile(join(worktree, 'fake-worker.py'), String.raw`
import json
import os
import sys
import time

root = os.getcwd()
request = json.loads(sys.stdin.read().strip())
with open(os.path.join(root, 'effects.ndjson'), 'a', encoding='utf-8') as handle:
    handle.write(json.dumps({'session_id': request['session_id']}) + '\n')
with open(os.path.join(root, 'host-started'), 'w', encoding='utf-8') as handle:
    handle.write(request['session_id'])
time.sleep(0.4)
result = {
    'task_id': request['task']['task_id'],
    'status': 'succeeded',
    'summary': 'fake worker completed',
    'checks': [],
    'artifacts': [],
    'usage': {},
}
with open(os.path.join(root, 'worker-done'), 'w', encoding='utf-8') as handle:
    handle.write('done')
try:
    sys.stdout.write(json.dumps({'type': 'result', 'result': result}) + '\n')
    sys.stdout.flush()
except BrokenPipeError:
    pass
`, { mode: 0o600 });
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  await writeFile(join(root, '.gubern', 'runner-profiles.yaml'), [
    'version: 1', 'profiles:', `  - id: ${PROFILE}`, '    executable: /usr/bin/python3',
    '    args: ["/workspace/fake-worker.py"]', '    timeout_seconds: 30', '    cpu_seconds: 30',
    '    memory_mb: 512', '    process_limit: 32', '    file_size_mb: 16',
    '    max_output_bytes: 65536', '',
  ].join('\n'), { mode: 0o600 });
  return { root, taskId, worktree, env };
}

async function waitForFile(path: string, timeoutMs = 10_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await readFile(path, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await delay(2);
    }
  }
  throw new Error('Arquivo esperado não apareceu: ' + path);
}

async function startDetached(root: string, taskId: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [CLI, 'runtime', 'run', taskId, '--profile', PROFILE], {
    cwd: root,
    env: { ...env, USER: 'runtime-restart-test' },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
  const closed = once(child, 'close');
  return { child, closed, output: () => ({ stdout, stderr }) };
}

async function killController(child: ChildProcess): Promise<void> {
  if (!child.pid || child.killed) return;
  try { process.kill(-child.pid, 'SIGKILL'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

async function recoveredSession(root: string) {
  const sessions = await listRuntimeSessionRecords(join(root, '.gubern'));
  assert.equal(sessions.length, 1);
  return sessions[0]!;
}

test('R5/R4: reinício real após efeito do host não duplica sessão/spawn/efeito', { timeout: 30_000 }, async (t) => {
  const { root, taskId, worktree, env } = await setupProject(t);
  const running = await startDetached(root, taskId, env);
  t.after(async () => killController(running.child));
  await waitForFile(join(worktree, 'host-started'));
  await killController(running.child);
  await running.closed;

  const session = await recoveredSession(root);
  assert.equal(['starting', 'running', 'waiting'].includes(session.status), true);
  const replay = await cli(root, ['runtime', 'run', taskId, '--profile', PROFILE], env);
  assert.equal(replay.code, 1);
  assert.match(replay.stdout, /requer reconciliação|não final/);
  assert.equal((await readFile(join(worktree, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);
  await waitForFile(join(worktree, 'worker-done'));

  const recovered = await cli(root, ['runtime', 'recover', session.session_id, '--confirm-process-stopped', 'yes'], env);
  assert.equal(recovered.code, 0, recovered.stderr + recovered.stdout);
  const afterRecovery = await recoveredSession(root);
  assert.equal(afterRecovery.status, 'interrupted');
  const bytes = await readFile(join(root, '.gubern', 'runtime-sessions', session.session_id + '.json'), 'utf8');
  const recoveredReplay = await cli(root, ['runtime', 'recover', session.session_id, '--confirm-process-stopped', 'yes'], env);
  assert.equal(recoveredReplay.code, 0, recoveredReplay.stderr);
  assert.equal(await readFile(join(root, '.gubern', 'runtime-sessions', session.session_id + '.json'), 'utf8'), bytes);

  const terminalReplay = await cli(root, ['runtime', 'run', taskId, '--profile', PROFILE], env);
  assert.equal(terminalReplay.code, 1);
  assert.match(terminalReplay.stdout, /interrupted|Replay de Runtime Session/);
  assert.equal((await readFile(join(worktree, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);
  assert.equal((await listRuntimeSessionRecords(join(root, '.gubern'))).length, 1);
  const eventTypes = (await readEventLedger(join(root, '.gubern'))).map((record) => record.event.event_type);
  assert.equal(eventTypes.filter((type) => type === 'task.runtime.session.started').length, 1);
  assert.equal(eventTypes.filter((type) => type === 'task.runtime.session.recovered').length, 1);
  assert.equal(eventTypes.filter((type) => type === 'task.runtime.session.finished').length, 0);
  await waitForFile(join(worktree, 'worker-done'));
});

test('R5/R3: encerramento abrupto após sessão e antes do efeito permite recuperação sem redispatch', { timeout: 30_000 }, async (t) => {
  const { root, taskId, worktree, env } = await setupProject(t);
  const running = await startDetached(root, taskId, env);
  t.after(async () => killController(running.child));
  const sessionsDirectory = join(root, '.gubern', 'runtime-sessions');
  const deadline = Date.now() + 10_000;
  let names: string[] = [];
  while (Date.now() < deadline) {
    try {
      names = (await readdir(sessionsDirectory)).filter((name) => name.endsWith('.json'));
      if (names.length === 1) break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await delay(1);
  }
  assert.equal(names.length, 1, running.output().stderr + running.output().stdout);
  await killController(running.child);
  await running.closed;
  await assert.rejects(readFile(join(worktree, 'host-started'), 'utf8'));
  const session = await recoveredSession(root);
  assert.equal(session.status, 'starting');
  const recovered = await cli(root, ['runtime', 'recover', session.session_id, '--confirm-process-stopped', 'yes'], env);
  assert.equal(recovered.code, 0, recovered.stderr + recovered.stdout);
  const replay = await cli(root, ['runtime', 'run', taskId, '--profile', PROFILE], env);
  assert.equal(replay.code, 1);
  await assert.rejects(readFile(join(worktree, 'effects.ndjson'), 'utf8'));
  assert.equal((await listRuntimeSessionRecords(join(root, '.gubern'))).length, 1);
});

test('GUB-005: retry via CLI após interrupted de processo real cria uma v3, sem duplicar sessão ou efeito', { timeout: 30_000 }, async (t) => {
  const { root, taskId, worktree, env } = await setupProject(t);
  const running = await startDetached(root, taskId, env);
  t.after(async () => killController(running.child));
  await waitForFile(join(worktree, 'host-started'));
  await killController(running.child);
  await running.closed;
  await waitForFile(join(worktree, 'worker-done'));

  const session = await recoveredSession(root);
  assert.equal(['starting', 'running', 'waiting'].includes(session.status), true);
  const recovered = await cli(root, ['runtime', 'recover', session.session_id, '--confirm-process-stopped', 'yes'], env);
  assert.equal(recovered.code, 0, recovered.stderr + recovered.stdout);
  const afterRecovery = await recoveredSession(root);
  assert.equal(afterRecovery.schema_version, 2);
  assert.equal(afterRecovery.status, 'interrupted');
  const v2Path = join(root, '.gubern', 'runtime-sessions', session.session_id + '.json');
  const v2Bytes = await readFile(v2Path, 'utf8');
  const effectLines = async (): Promise<string[]> => (await readFile(join(worktree, 'effects.ndjson'), 'utf8')).trim().split('\n');
  const effectsBefore = await effectLines();
  assert.equal(effectsBefore.length, 1);
  assert.equal(JSON.parse(effectsBefore[0]!).session_id, session.session_id);

  // (a) Sem as duas confirmações: falha fechada, nenhuma sessão nova.
  const denied = await cli(root, ['runtime', 'retry', session.session_id, '--profile', PROFILE], env);
  assert.notEqual(denied.code, 0);
  assert.match(denied.stdout + denied.stderr, /confirm-.*yes/);
  assert.equal((await listRuntimeSessionRecords(join(root, '.gubern'))).length, 1);
  assert.equal((await effectLines()).length, 1);

  // O worker terminou (worker-done); o operador remove manualmente o lock de execução
  // residual deixado pelo processo morto (docs/23) — o retry nunca o remove sozinho (N8).
  const residualRunnerLock = join(root, '.gubern', 'runner-locks', 'firmvs-' + taskId + '.lock');
  assert.equal(typeof await readFile(residualRunnerLock, 'utf8'), 'string');
  await rm(residualRunnerLock, { force: true });

  // (b) Com as duas confirmações: exatamente uma sessão nova v3 succeeded.
  const retryArgs = [
    'runtime', 'retry', session.session_id, '--profile', PROFILE,
    '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes',
  ] as const;
  const retried = await cli(root, [...retryArgs], env);
  assert.equal(retried.code, 0, retried.stderr + retried.stdout);
  const records = await listRuntimeSessionRecords(join(root, '.gubern'));
  assert.equal(records.length, 2);
  const v3 = records.find((record) => record.schema_version === 3);
  assert.ok(v3);
  if (v3!.schema_version !== 3) throw new Error('esperado registro v3 via CLI');
  assert.equal(v3!.status, 'succeeded');
  assert.equal(v3!.attempt_number, 2);
  assert.equal(v3!.retry_of_session_id, session.session_id);
  const v3Path = join(root, '.gubern', 'runtime-sessions', v3!.session_id + '.json');
  const v3Bytes = await readFile(v3Path, 'utf8');
  assert.equal(await readFile(v2Path, 'utf8'), v2Bytes);
  const effectsAfterRetry = await effectLines();
  assert.equal(effectsAfterRetry.length, 2);
  assert.equal(effectsAfterRetry.filter((line) => JSON.parse(line).session_id === session.session_id).length, 1);
  assert.equal(effectsAfterRetry.filter((line) => JSON.parse(line).session_id === v3!.session_id).length, 1);
  const runtimeEvents = (ledger: Awaited<ReturnType<typeof readEventLedger>>): number =>
    ledger.filter((record) => record.event.event_type.startsWith('task.runtime.session.')).length;
  const ledgerAfterRetry = await readEventLedger(join(root, '.gubern'));
  assert.equal(runtimeEvents(ledgerAfterRetry), 4);
  assert.equal(ledgerAfterRetry.filter((record) => record.event.idempotency_key === 'runtime:v3:start:' + v3!.session_id).length, 1);
  assert.equal(ledgerAfterRetry.filter((record) => record.event.idempotency_key === 'runtime:v3:finish:' + v3!.session_id).length, 1);
  assert.equal(ledgerAfterRetry.filter((record) => record.event.event_type === 'task.runtime.session.finished').length, 1);

  // (c) Repetir o mesmo retry via CLI: replay, sem sessão nem efeito novos.
  const replayedRetry = await cli(root, [...retryArgs], env);
  assert.equal(replayedRetry.code, 0, replayedRetry.stderr + replayedRetry.stdout);
  assert.equal((await listRuntimeSessionRecords(join(root, '.gubern'))).length, 2);
  assert.equal(await readFile(v3Path, 'utf8'), v3Bytes);
  assert.equal(await readFile(v2Path, 'utf8'), v2Bytes);
  const effectsAfterReplay = await effectLines();
  assert.equal(effectsAfterReplay.length, 2);
  assert.equal(effectsAfterReplay.filter((line) => JSON.parse(line).session_id === v3!.session_id).length, 1);
  assert.equal(runtimeEvents(await readEventLedger(join(root, '.gubern'))), 4);
  assert.equal((await readEventLedger(join(root, '.gubern')))
    .filter((record) => record.event.event_type === 'task.runtime.session.finished').length, 1);
});
