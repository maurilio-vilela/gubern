import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GUBERN_RUNTIME_PROTOCOL,
  SandboxedNdjsonRuntimeAdapter,
  readRuntimeSessionRecord,
  listRuntimeSessionRecords,
  type RuntimeAgentTask,
  type RuntimeExecutionHost,
  type RuntimeExecutionOptions,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import type { RunnerResult, RunnerResultStatus } from '../src/sandbox-runner.js';

function task(overrides: Partial<RuntimeAgentTask> = {}): RuntimeAgentTask {
  return {
    task_id: 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31',
    workspace_id: 'firmvs',
    objective: 'Add a safe customer search endpoint',
    constraints: ['Keep tenant scoping server-side'],
    context_refs: ['AGENTS.md', 'src/customers'],
    acceptance_criteria: ['Search results are tenant-scoped'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
    ...overrides,
  };
}

function options(root: string, overrides: Partial<RuntimeStartOptions> = {}): RuntimeStartOptions {
  const worktreePath = join(root, 'worktrees', 'firmvs', task().task_id);
  return {
    state_directory: root,
    worktree_path: worktreePath,
    profile: {
      id: 'local-bridge',
      executable: '/usr/bin/true',
      args: ['--version'],
      timeout_seconds: 300,
      cpu_seconds: 240,
      memory_mb: 2048,
      process_limit: 64,
      file_size_mb: 512,
      max_output_bytes: 262144,
    },
    task: task(),
    plan_revision: '2026-12-14T12:00:00.000Z',
    ...overrides,
  };
}



async function writeManagedWorktree(root: string): Promise<void> {
  const targetTask = task();
  const worktreePath = join(root, 'worktrees', targetTask.workspace_id, targetTask.task_id);
  await mkdir(worktreePath, { recursive: true, mode: 0o700 });
  const metadataDirectory = join(root, 'worktree-metadata');
  await mkdir(metadataDirectory, { recursive: true, mode: 0o700 });
  const metadata = {
    workspace_id: targetTask.workspace_id,
    task_id: targetTask.task_id,
    repository_root: root,
    worktree_path: worktreePath,
    branch: 'gubern/' + targetTask.workspace_id + '/' + targetTask.task_id,
    base_branch: 'main',
    base_commit: 'a'.repeat(40),
    created_at: new Date().toISOString(),
  };
  await writeFile(join(metadataDirectory, targetTask.workspace_id + '-' + targetTask.task_id + '.json'),
    JSON.stringify(metadata, null, 2) + '\n', { mode: 0o600 });
}

async function writeAuthorizedProfile(root: string): Promise<void> {
  await writeFile(join(root, 'runner-profiles.yaml'), [
    'version: 1',
    'profiles:',
    '  - id: local-bridge',
    '    executable: /usr/bin/true',
    '    args: ["--version"]',
    '    timeout_seconds: 300',
    '    cpu_seconds: 240',
    '    memory_mb: 2048',
    '    process_limit: 64',
    '    file_size_mb: 512',
    '    max_output_bytes: 262144',
    '',
  ].join('\n'), { mode: 0o600 });
}

const testSandboxProbe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fake sandbox for contract tests',
});

function runnerResult(status: RunnerResultStatus = 'completed'): RunnerResult {
  return {
    status,
    exit_code: status === 'completed' ? 0 : null,
    signal: status === 'cancelled' ? 'SIGTERM' : null,
    duration_ms: 1250,
    stdout: '',
    stderr: '',
    stdout_bytes: 0,
    stderr_bytes: 0,
    command_sha256: 'a'.repeat(64),
  };
}

class ScriptedRuntimeHost implements RuntimeExecutionHost {
  request: Record<string, unknown> | undefined;

  constructor(private readonly frames: readonly unknown[], private readonly finalStatus: RunnerResultStatus = 'completed') {}

  async execute(
    _options: RuntimeExecutionOptions,
    requestLine: string,
    signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    this.request = JSON.parse(requestLine.trim()) as Record<string, unknown>;
    for (const frame of this.frames) {
      onStdout(Buffer.from(JSON.stringify(frame) + '\n', 'utf8'));
    }
    return runnerResult(signal.aborted ? 'cancelled' : this.finalStatus);
  }
}

function resultFrame(taskId: string, status: string = 'succeeded') {
  return {
    type: 'result',
    result: {
      task_id: taskId,
      status,
      summary: 'Implemented and validated the scoped search endpoint.',
      files_changed: ['src/customers/search.ts', 'test/customers/search.test.ts'],
      checks: [{ name: 'tenant scope tests', status: 'passed' }],
      artifacts: [{ kind: 'diff', uri: 'artifacts/search.diff', sha256: 'b'.repeat(64) }],
      usage: { input_tokens: 1200, output_tokens: 300, runtime_seconds: 12 },
    },
  };
}

test('runtime adapter speaks gubern.runtime.v1, streams safe events, validates result and persists metadata only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-adapter-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const targetTask = task();
  const host = new ScriptedRuntimeHost([
    { type: 'status', status: 'running' },
    { type: 'status', status: 'waiting' },
    { type: 'text_delta', text: 'Checking the workspace.\n' },
    { type: 'tool', name: 'read_file', status: 'completed' },
    { type: 'usage', usage: { input_tokens: 900 } },
    resultFrame(targetTask.task_id),
  ]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const handle = await adapter.start(options(root, { task: targetTask }));
  const events = [];
  for await (const event of adapter.stream(handle)) events.push(event);

  assert.equal(host.request?.protocol, GUBERN_RUNTIME_PROTOCOL);
  assert.equal(host.request?.type, 'start');
  assert.equal(host.request?.session_id, handle.session_id);
  const requestTask = host.request?.task as Record<string, unknown>;
  assert.equal(requestTask.working_directory, '/workspace');
  assert.equal(requestTask.task_id, targetTask.task_id);
  assert.equal(JSON.stringify(host.request).includes(root), false);
  assert.ok(events.some((event) => event.type === 'text_delta'));
  assert.ok(events.some((event) => event.type === 'status' && event.status === 'waiting'));
  assert.ok(events.some((event) => event.type === 'tool' && event.name === 'read_file'));
  const result = events.find((event) => event.type === 'result');
  assert.ok(result && result.type === 'result');
  assert.equal(result.result.status, 'succeeded');

  const record = await adapter.status(handle);
  assert.equal(record.status, 'succeeded');
  assert.equal(record.result_status, 'succeeded');
  assert.equal(record.input_tokens, 1200);
  assert.equal(record.output_tokens, 300);
  assert.equal(record.currency, undefined);
  const persisted = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(persisted.status, 'succeeded');
  assert.equal((await listRuntimeSessionRecords(root))[0]?.session_id, handle.session_id);
  const stored = await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8');
  assert.equal(stored.includes(targetTask.objective), false);
  assert.equal(stored.includes('Implemented and validated'), false);
  assert.equal(stored.includes('Checking the workspace'), false);
  const contaminated = JSON.parse(stored) as Record<string, unknown>;
  contaminated['prompt'] = 'this field is not part of a Runtime Session record';
  const sessionPath = join(root, 'runtime-sessions', handle.session_id + '.json');
  await writeFile(sessionPath, JSON.stringify(contaminated), { mode: 0o600 });
  await assert.rejects(readRuntimeSessionRecord(root, handle.session_id), /Registro de Runtime Session inválido/);
});

test('runtime adapter cancellation terminates an active session and exposes cancelled status', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-cancel-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const host: RuntimeExecutionHost = {
    execute: async (_options, _requestLine, signal) => {
      if (signal.aborted) return runnerResult('cancelled');
      return new Promise<RunnerResult>((resolve) => {
        signal.addEventListener('abort', () => resolve(runnerResult('cancelled')), { once: true });
      });
    },
  };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const handle = await adapter.start(options(root));
  const lockPath = join(root, 'runner-locks', 'firmvs-' + task().task_id + '.lock');
  assert.match(await readFile(lockPath, 'utf8'), /runtime|started_at/);
  const competingAdapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const replay = await competingAdapter.start(options(root));
  assert.equal(replay.session_id, handle.session_id);
  assert.equal(replay.replayed, true);
  assert.equal((await competingAdapter.status(replay)).status, 'starting');
  const record = await adapter.cancel(handle);
  await assert.rejects(readFile(lockPath, 'utf8'));
  assert.equal(record.status, 'cancelled');
  assert.equal(record.runner_status, 'cancelled');
  assert.equal(record.task_id, task().task_id);
});

test('runtime adapter fails closed on unknown event fields and mismatched result task IDs', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-invalid-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const host = new ScriptedRuntimeHost([
    { type: 'text_delta', text: 'This should not be accepted.', extra: 'unexpected' },
    resultFrame('task_11111111-1111-4111-8111-111111111111'),
  ]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const handle = await adapter.start(options(root));
  for await (const _event of adapter.stream(handle)) { /* drain the session */ }
  const record = await adapter.status(handle);
  assert.equal(record.status, 'protocol_error');
  assert.equal(record.runner_status, 'cancelled');
});

test('runtime adapter requires a final result event before a session can succeed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-incomplete-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const host = new ScriptedRuntimeHost([{ type: 'status', status: 'running' }]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const handle = await adapter.start(options(root));
  for await (const _event of adapter.stream(handle)) { /* drain the session */ }
  assert.equal((await adapter.status(handle)).status, 'protocol_error');
});

test('runtime adapter rejects Task Envelopes with invalid identity, missing acceptance or excessive budgets', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-input-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const adapter = new SandboxedNdjsonRuntimeAdapter(new ScriptedRuntimeHost([]), testSandboxProbe);
  await assert.rejects(adapter.start(options(root, { task: task({ task_id: 'not-a-task-id' }) })), /Task Envelope inválido/);
  await assert.rejects(adapter.start(options(root, { task: task({ acceptance_criteria: [] }) })), /Task Envelope inválido/);
  await assert.rejects(adapter.start(options(root, { task: task({ budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 5000 } }) })), /Task Envelope inválido/);
});


test('runtime adapter refuses a ready-made prompt on a v1 profile or an empty one, before dispatch', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-prompt-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const host = new ScriptedRuntimeHost([]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  await assert.rejects(adapter.start(options(root, { prompt: 'Objective:\nx\n' })), /Prompt de execução/);
  await assert.rejects(adapter.start(options(root, { prompt: '   ' })), /Prompt de execução/);
  assert.equal(host.request, undefined, 'nothing was dispatched');
});

test('runtime adapter rejects any protocol frame after the final result', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-after-result-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const targetTask = task();
  const host = new ScriptedRuntimeHost([
    resultFrame(targetTask.task_id),
    { type: 'text_delta', text: 'A result must be the final protocol event.' },
  ]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const handle = await adapter.start(options(root, { task: targetTask }));
  for await (const _event of adapter.stream(handle)) { /* drain the session */ }
  assert.equal((await adapter.status(handle)).status, 'protocol_error');
});


test('runtime adapter rejects an unregistered or widened profile before sandbox probing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-profile-policy-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  let probed = false;
  const adapter = new SandboxedNdjsonRuntimeAdapter(new ScriptedRuntimeHost([]), async () => {
    probed = true;
    return await testSandboxProbe();
  });
  const base = options(root).profile;
  await assert.rejects(adapter.start(options(root, {
    profile: { ...base, args: ['--help'] },
  })), /Perfil runtime não corresponde/);
  await assert.rejects(adapter.start(options(root, {
    profile: { ...base, timeout_seconds: base.timeout_seconds + 1 },
  })), /Perfil runtime não corresponde/);
  assert.equal(probed, false);
  await assert.rejects(readFile(join(root, 'runner-locks', 'firmvs-' + task().task_id + '.lock')));
});

test('runtime adapter fails closed when the sandbox probe is unavailable', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-no-sandbox-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const host = new ScriptedRuntimeHost([]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => ({
    available: false,
    detail: 'sandbox unavailable in test',
  }));
  await assert.rejects(adapter.start(options(root)), /sandbox unavailable in test/);
  await assert.rejects(readFile(join(root, 'runner-locks', 'firmvs-' + task().task_id + '.lock')));
});


test('runtime adapter refuses any worktree path outside managed task storage before probing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-worktree-path-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeAuthorizedProfile(root);
  let probed = false;
  const adapter = new SandboxedNdjsonRuntimeAdapter(new ScriptedRuntimeHost([]), async () => {
    probed = true;
    return await testSandboxProbe();
  });
  await assert.rejects(adapter.start(options(root, { worktree_path: root })), /worktree gerenciado exato/);
  assert.equal(probed, false);
  await assert.rejects(readFile(join(root, 'runner-locks', 'firmvs-' + task().task_id + '.lock')));
});


test('runtime adapter rejects NDJSON frames without a terminating newline', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-partial-frame-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeManagedWorktree(root);
  await writeAuthorizedProfile(root);
  const host: RuntimeExecutionHost = {
    execute: async (_options, _requestLine, _signal, onStdout) => {
      onStdout(Buffer.from('{"type":"status","status":"running"}', 'utf8'));
      return runnerResult('completed');
    },
  };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, testSandboxProbe);
  const handle = await adapter.start(options(root));
  for await (const _event of adapter.stream(handle)) { /* drain the session */ }
  assert.equal((await adapter.status(handle)).status, 'protocol_error');
});
