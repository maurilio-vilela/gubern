import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GUBERN_RUNTIME_PROTOCOL,
  SandboxedNdjsonRuntimeAdapter,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  type RuntimeAgentTask,
  type RuntimeEvent,
  type RuntimeExecutionHost,
  type RuntimeSessionHandle,
  type RuntimeSessionRecordV2,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import { createRuntimeDispatchIdentity } from '../src/runtime-session.js';
import { readEventLedger, verifyEventLedger, type LedgerEvent } from '../src/event-ledger.js';
import type { RunnerResult } from '../src/sandbox-runner.js';

const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const SESSION_ID = '7e2c0b8a-23e5-4bb9-aaf5-e7a31d2c9f65';
const PLAN_REVISION = '2026-12-14T12:00:00.000Z';

function task(overrides: Partial<RuntimeAgentTask> = {}): RuntimeAgentTask {
  return {
    task_id: TASK_ID,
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
  return {
    state_directory: root,
    worktree_path: join(root, 'worktrees', 'firmvs', TASK_ID),
    profile: {
      id: 'local-bridge', executable: '/usr/bin/true', args: ['--version'],
      timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048,
      process_limit: 64, file_size_mb: 512, max_output_bytes: 262144,
    },
    task: task(),
    plan_revision: PLAN_REVISION,
    ...overrides,
  };
}

async function setup(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-recovery-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktree = join(root, 'worktrees', 'firmvs', TASK_ID);
  await mkdir(worktree, { recursive: true, mode: 0o700 });
  await mkdir(join(root, 'worktree-metadata'), { mode: 0o700 });
  await writeFile(join(root, 'worktree-metadata', 'firmvs-' + TASK_ID + '.json'), JSON.stringify({
    workspace_id: 'firmvs', task_id: TASK_ID, repository_root: root, worktree_path: worktree,
    branch: 'gubern/firmvs/' + TASK_ID, base_branch: 'main', base_commit: 'a'.repeat(40),
    created_at: '2026-12-14T11:00:00.000Z',
  }), { mode: 0o600 });
  await writeFile(join(root, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:', '  - id: local-bridge', '    executable: /usr/bin/true',
    '    args: ["--version"]', '    timeout_seconds: 300', '    cpu_seconds: 240',
    '    memory_mb: 2048', '    process_limit: 64', '    file_size_mb: 512',
    '    max_output_bytes: 262144', '',
  ].join('\n'), { mode: 0o600 });
  return root;
}

const availableProbe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fake sandbox',
});

function runnerResult(): RunnerResult {
  return {
    status: 'completed', exit_code: 0, signal: null, duration_ms: 1250,
    stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'a'.repeat(64),
  };
}

function resultFrame() {
  return {
    type: 'result',
    result: {
      task_id: TASK_ID, status: 'succeeded', summary: 'Implemented and validated.',
      checks: [], artifacts: [], usage: { input_tokens: 12, output_tokens: 3 },
    },
  };
}

function successfulHost(onExecute?: () => Promise<void>): RuntimeExecutionHost & { calls: number } {
  return {
    calls: 0,
    async execute(options, _requestLine, _signal, onStdout) {
      this.calls += 1;
      await onExecute?.();
      const record = await readRuntimeSessionRecord(options.state_directory, JSON.parse(_requestLine).session_id);
      assert.equal(record.status, 'starting');
      const events = await readEventLedger(options.state_directory);
      assert.equal(events.filter((event) => event.event.event_type === 'task.runtime.session.started').length, 1);
      onStdout(Buffer.from(JSON.stringify(resultFrame()) + '\n'));
      return runnerResult();
    },
  };
}

async function drain(adapter: SandboxedNdjsonRuntimeAdapter, handle: RuntimeSessionHandle): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  return events;
}

function eventShape(event: LedgerEvent): unknown {
  return {
    event_type: event.event_type,
    occurred_at: event.occurred_at,
    workspace_id: event.workspace_id,
    actor: event.actor,
    correlation_id: event.correlation_id,
    idempotency_key: event.idempotency_key,
    payload: event.payload,
    source: event.source,
  };
}

test('R1: sucesso persiste sessão/started antes do host e replay não gera probe, spawn, bytes ou eventos novos', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const host = successfulHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(options(root));
  await drain(adapter, handle);
  const terminal = await adapter.status(handle);
  assert.equal(terminal.schema_version, 2);
  assert.equal(terminal.status, 'succeeded');
  assert.equal(host.calls, 1);
  const path = join(root, 'runtime-sessions', handle.session_id + '.json');
  const before = await readFile(path, 'utf8');
  const ledgerBefore = await readEventLedger(root);
  assert.deepEqual(ledgerBefore.map((record) => record.event.event_type), [
    'task.runtime.session.started', 'task.runtime.session.finished',
  ]);
  assert.equal(ledgerBefore[0]?.event.occurred_at, terminal.started_at);
  assert.equal(ledgerBefore[1]?.event.occurred_at, terminal.finished_at);
  assert.equal(before.includes(task().objective), false);
  assert.equal(JSON.stringify(ledgerBefore).includes(task().objective), false);
  assert.equal(JSON.stringify(ledgerBefore).includes('Implemented and validated'), false);

  let probes = 0;
  const replayAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => {
    probes += 1;
    return availableProbe();
  });
  const replay = await replayAdapter.start(options(root));
  assert.equal(replay.session_id, handle.session_id);
  assert.equal(replay.replayed, true);
  assert.equal((await drain(replayAdapter, replay)).length, 0);
  assert.equal((await replayAdapter.status(replay)).status, 'succeeded');
  assert.equal(probes, 0);
  assert.equal(host.calls, 1);
  assert.equal(await readFile(path, 'utf8'), before);
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
  assert.equal((await readEventLedger(root)).length, 2);
  assert.equal((await verifyEventLedger(root)).valid, true);
});

test('R2: chamadas concorrentes produzem no máximo uma sessão e um host', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  let complete: () => void = () => undefined;
  let calls = 0;
  const host: RuntimeExecutionHost = {
    async execute(_options, _request, _signal, onStdout) {
      calls += 1;
      await new Promise<void>((resolve) => {
        complete = () => {
          onStdout(Buffer.from(JSON.stringify(resultFrame()) + '\n'));
          resolve();
        };
      });
      return runnerResult();
    },
  };
  const firstAdapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const secondAdapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const settled = await Promise.allSettled([firstAdapter.start(options(root)), secondAdapter.start(options(root))]);
  const handles = settled.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  assert.ok(handles.length >= 1);
  assert.equal(new Set(handles.map((handle) => handle.session_id)).size, 1);
  const active = handles.find((handle) => !handle.replayed);
  assert.ok(active);
  const activeAdapter = settled[0]?.status === 'fulfilled' && settled[0].value === active ? firstAdapter : secondAdapter;
  const draining = drain(activeAdapter, active);
  complete();
  await draining;
  assert.equal(calls, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
  const replay = await new SandboxedNdjsonRuntimeAdapter(host, availableProbe).start(options(root));
  assert.equal(replay.session_id, active.session_id);
  assert.equal(replay.replayed, true);
  assert.equal(calls, 1);
});

test('R3/R7/R9: falha no started impede host; confirmação, recuperação e replay preservam bytes/eventos', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  await mkdir(join(root, 'events'), { mode: 0o700 });
  const ledgerLock = join(root, 'events', 'ledger.ndjson.lock');
  await writeFile(ledgerLock, '', { mode: 0o600 });
  let calls = 0;
  const host: RuntimeExecutionHost = { async execute() { calls += 1; return runnerResult(); } };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  await assert.rejects(adapter.start(options(root)), /Event Ledger está sendo atualizado/);
  assert.equal(calls, 0);
  const sessions = await listRuntimeSessionRecords(root);
  assert.equal(sessions.length, 1);
  const session = sessions[0]!;
  assert.equal(session.status, 'starting');
  const path = join(root, 'runtime-sessions', session.session_id + '.json');
  const startingBytes = await readFile(path, 'utf8');
  await assert.rejects(readFile(join(root, 'runner-locks', 'firmvs-' + TASK_ID + '.lock')));
  await assert.rejects(recoverRuntimeSession(root, session.session_id, undefined), /confirm-process-stopped yes/);
  await assert.rejects(recoverRuntimeSession(root, session.session_id, 'no'), /confirm-process-stopped yes/);
  assert.equal(await readFile(path, 'utf8'), startingBytes);
  await assert.rejects(readdir(join(root, 'runtime-locks')));

  await rm(ledgerLock);
  const recovered = await recoverRuntimeSession(root, session.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  assert.equal(recovered.finished_at, undefined);
  assert.equal(recovered.result_status, undefined);
  const recoveredBytes = await readFile(path, 'utf8');
  const replayed = await recoverRuntimeSession(root, session.session_id, 'yes');
  assert.equal(replayed.recovered_at, recovered.recovered_at);
  assert.equal(await readFile(path, 'utf8'), recoveredBytes);
  const ledger = await readEventLedger(root);
  assert.deepEqual(ledger.map((record) => record.event.event_type), [
    'task.runtime.session.started', 'task.runtime.session.recovered',
  ]);
  assert.equal(ledger.filter((record) => record.event.event_type === 'task.runtime.session.finished').length, 0);
  const runReplay = await adapter.start(options(root));
  assert.equal(runReplay.replayed, true);
  assert.equal((await adapter.status(runReplay)).status, 'interrupted');
  assert.equal(calls, 0);
  assert.equal(await readFile(path, 'utf8'), recoveredBytes);
  assert.equal((await readEventLedger(root)).length, 2);

  const originalRecoveryEvents = ledger.map((record) => eventShape(record.event));
  await writeFile(join(root, 'events', 'ledger.ndjson'), '', { mode: 0o600 });
  await recoverRuntimeSession(root, session.session_id, 'yes');
  assert.deepEqual((await readEventLedger(root)).map((record) => eventShape(record.event)), originalRecoveryEvents);
  assert.equal(await readFile(path, 'utf8'), recoveredBytes);
});

test('R4/R8: efeito anterior conta uma vez e finalização tardia não supera interrupted', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  let calls = 0;
  let hostStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { hostStarted = resolve; });
  let complete: () => void = () => undefined;
  const host: RuntimeExecutionHost = {
    async execute(_options, _request, _signal, onStdout) {
      calls += 1;
      await appendFile(join(root, 'effects.ndjson'), JSON.stringify({ effect: 'local-marker' }) + '\n', { mode: 0o600 });
      hostStarted();
      await new Promise<void>((resolve) => {
        complete = () => {
          onStdout(Buffer.from(JSON.stringify(resultFrame()) + '\n'));
          resolve();
        };
      });
      return runnerResult();
    },
  };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(options(root));
  const eventsPromise = drain(adapter, handle);
  await started;
  const replayAdapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const replay = await replayAdapter.start(options(root));
  assert.equal(replay.session_id, handle.session_id);
  assert.equal(replay.replayed, true);
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  complete();
  const events = await eventsPromise;
  const end = events.find((event) => event.type === 'session_end');
  assert.ok(end && end.type === 'session_end');
  assert.equal(end.status, 'interrupted');
  assert.equal((await adapter.status(handle)).status, 'interrupted');
  assert.equal(calls, 1);
  assert.equal((await readFile(join(root, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);
  assert.equal((await readEventLedger(root)).filter((record) => record.event.event_type === 'task.runtime.session.finished').length, 0);
  await adapter.start(options(root));
  assert.equal(calls, 1);
  assert.equal((await readFile(join(root, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);
});

test('R8: falha de I/O sem terminal relido não emite finished nem session_end terminal', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  let complete: () => void = () => undefined;
  const host: RuntimeExecutionHost = {
    async execute(_options, _request, _signal, onStdout) {
      await new Promise<void>((resolve) => {
        complete = () => {
          onStdout(Buffer.from(JSON.stringify(resultFrame()) + '\n'));
          resolve();
        };
      });
      return runnerResult();
    },
  };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(options(root));
  const sessionPath = join(root, 'runtime-sessions', handle.session_id + '.json');
  await rm(sessionPath);
  await mkdir(sessionPath, { mode: 0o700 });
  const draining = drain(adapter, handle);
  complete();
  const events = await draining;
  const end = events.find((event) => event.type === 'session_end');
  assert.ok(end && end.type === 'session_end');
  assert.equal(['starting', 'running', 'waiting'].includes(end.status), true);
  assert.equal((await readEventLedger(root)).filter((record) => record.event.event_type === 'task.runtime.session.finished').length, 0);
});

test('R6: replay repara eventos ausentes com identidade, timestamps, payload e timeout originais', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const host = successfulHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(options(root));
  await drain(adapter, handle);
  const sessionPath = join(root, 'runtime-sessions', handle.session_id + '.json');
  const sessionBytes = await readFile(sessionPath, 'utf8');
  const original = (await readEventLedger(root)).map((record) => eventShape(record.event));
  await writeFile(join(root, 'events', 'ledger.ndjson'), '', { mode: 0o600 });
  const replay = await new SandboxedNdjsonRuntimeAdapter(host, availableProbe).start(options(root));
  assert.equal(replay.session_id, handle.session_id);
  const repaired = await readEventLedger(root);
  assert.deepEqual(repaired.map((record) => eventShape(record.event)), original);
  assert.equal(repaired[0]?.event.payload.timeout_seconds, 300);
  assert.equal(await readFile(sessionPath, 'utf8'), sessionBytes);
  assert.equal(host.calls, 1);
});

test('R9/R10: fingerprint, JSON, v1 não final, lock e cadeia inválida falham sem novo efeito', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const host = successfulHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(options(root));
  await drain(adapter, handle);
  const sessionsBefore = await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8');
  const changedProfile = { ...options(root).profile, timeout_seconds: 299, cpu_seconds: 239 };
  let probes = 0;
  const blockedAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
  await assert.rejects(blockedAdapter.start(options(root, { profile: changedProfile })), /outro fingerprint/);
  assert.equal(probes, 0);
  assert.equal(host.calls, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
  await assert.rejects(recoverRuntimeSession(root, handle.session_id, 'yes'), /terminal conhecido/);
  assert.equal(await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8'), sessionsBefore);
  for (const status of ['failed', 'cancelled', 'timed_out'] as const) {
    const terminal = JSON.parse(sessionsBefore) as Record<string, unknown>;
    terminal.status = status;
    const terminalPath = join(root, 'runtime-sessions', handle.session_id + '.json');
    await writeFile(terminalPath, JSON.stringify(terminal, null, 2) + '\n', { mode: 0o600 });
    const terminalBytes = await readFile(terminalPath, 'utf8');
    await assert.rejects(recoverRuntimeSession(root, handle.session_id, 'yes'), /terminal conhecido/);
    assert.equal(await readFile(terminalPath, 'utf8'), terminalBytes);
    assert.equal(host.calls, 1);
  }

  const malformedRoot = await setup(t);
  const malformedAdapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const malformedHandle = await malformedAdapter.start(options(malformedRoot));
  await drain(malformedAdapter, malformedHandle);
  await writeFile(join(malformedRoot, 'runtime-sessions', malformedHandle.session_id + '.json'), '{bad', { mode: 0o600 });
  await assert.rejects(malformedAdapter.start(options(malformedRoot)), /JSON local inválido/);

  const legacyRoot = await setup(t);
  await mkdir(join(legacyRoot, 'runtime-sessions'), { mode: 0o700 });
  await writeFile(join(legacyRoot, 'runtime-sessions', SESSION_ID + '.json'), JSON.stringify({
    schema_version: 1, protocol: GUBERN_RUNTIME_PROTOCOL, session_id: SESSION_ID, task_id: TASK_ID,
    workspace_id: 'firmvs', profile_id: 'local-bridge', command_sha256: 'a'.repeat(64),
    status: 'running', started_at: '2026-12-14T11:00:00.000Z',
  }), { mode: 0o600 });
  let legacyProbes = 0;
  const legacyAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { legacyProbes += 1; return availableProbe(); });
  await assert.rejects(legacyAdapter.start(options(legacyRoot)), /v1 não final/);
  assert.equal(legacyProbes, 0);

  const invalidChainRoot = await setup(t);
  await mkdir(join(invalidChainRoot, 'events'), { mode: 0o700 });
  await writeFile(join(invalidChainRoot, 'events', 'ledger.ndjson'), '{invalid}\n', { mode: 0o600 });
  let invalidProbes = 0;
  const invalidAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { invalidProbes += 1; return availableProbe(); });
  await assert.rejects(invalidAdapter.start(options(invalidChainRoot)), /JSON inválido/);
  assert.equal(invalidProbes, 0);
  assert.equal((await listRuntimeSessionRecords(invalidChainRoot)).length, 0);
  await assert.rejects(readdir(join(invalidChainRoot, 'runner-locks')));
});

test('R9: lock de mutação residual e cadeia inválida bloqueiam recuperação sem alterar sessão', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  await mkdir(join(root, 'events'), { mode: 0o700 });
  const ledgerLock = join(root, 'events', 'ledger.ndjson.lock');
  await writeFile(ledgerLock, '', { mode: 0o600 });
  const host: RuntimeExecutionHost = { async execute() { return runnerResult(); } };
  await assert.rejects(new SandboxedNdjsonRuntimeAdapter(host, availableProbe).start(options(root)));
  await rm(ledgerLock);
  const session = (await listRuntimeSessionRecords(root))[0]!;
  const path = join(root, 'runtime-sessions', session.session_id + '.json');
  const before = await readFile(path, 'utf8');
  await mkdir(join(root, 'runtime-locks'), { mode: 0o700 });
  const lockPath = join(root, 'runtime-locks', session.session_id + '.lock');
  await writeFile(lockPath, JSON.stringify({
    schema_version: 1, operation_id: SESSION_ID, session_id: session.session_id, task_id: TASK_ID,
    workspace_id: 'firmvs', operation: 'recover', started_at: '2026-12-14T12:00:00.000Z',
  }), { mode: 0o600 });
  await assert.rejects(recoverRuntimeSession(root, session.session_id, 'yes'), /lock de mutação/);
  assert.equal(await readFile(path, 'utf8'), before);
  assert.equal(JSON.parse(await readFile(lockPath, 'utf8')).operation_id, SESSION_ID);
  await rm(lockPath);
  await writeFile(join(root, 'events', 'ledger.ndjson'), '{invalid}\n', { mode: 0o600 });
  await assert.rejects(recoverRuntimeSession(root, session.session_id, 'yes'), /JSON inválido/);
  assert.equal(await readFile(path, 'utf8'), before);
});

test('R12: vetores fixos, limites estritos e leitura v1/v2 não alteram NDJSON ou Task Envelope', async (t) => {
  const identity = createRuntimeDispatchIdentity({
    task: task(), plan_revision: PLAN_REVISION, profile: options('/unused').profile,
  });
  assert.deepEqual(identity, {
    dispatch_id: '178ea95e77100f259ee75c1cef4ecf34acc45a0408bd012be99016036ec35241',
    request_sha256: '4fb4add3af2d149112138bc673ba8ae1bf6c5f5ec4de83775741a365900ffff3',
    limits: {
      timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048,
      process_limit: 64, file_size_mb: 512, max_output_bytes: 262144,
    },
  });
  const root = await setup(t);
  const host = successfulHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(options(root));
  await drain(adapter, handle);
  const v2 = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(v2.schema_version, 2);
  assert.deepEqual(v2.limits, identity.limits);
  await writeFile(join(root, 'runtime-sessions', SESSION_ID + '.json'), JSON.stringify({
    schema_version: 1, protocol: GUBERN_RUNTIME_PROTOCOL, session_id: SESSION_ID, task_id: TASK_ID,
    workspace_id: 'firmvs', profile_id: 'local-bridge', command_sha256: 'a'.repeat(64),
    status: 'succeeded', started_at: '2026-12-14T11:00:00.000Z',
  }, null, 2) + '\n', { mode: 0o600 });
  const v1Path = join(root, 'runtime-sessions', SESSION_ID + '.json');
  const v1Bytes = await readFile(v1Path, 'utf8');
  assert.equal((await readRuntimeSessionRecord(root, SESSION_ID)).schema_version, 1);
  assert.equal(await readFile(v1Path, 'utf8'), v1Bytes);
  const invalid = JSON.parse(await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8')) as Record<string, unknown>;
  invalid.limits = { ...(invalid.limits as Record<string, unknown>), extra: 1 };
  await writeFile(join(root, 'runtime-sessions', handle.session_id + '.json'), JSON.stringify(invalid), { mode: 0o600 });
  await assert.rejects(readRuntimeSessionRecord(root, handle.session_id), /Limites inválidos/);
  invalid.limits = identity.limits;
  invalid.status = 'interrupted';
  for (const key of ['finished_at', 'duration_ms', 'exit_code', 'runner_status', 'result_status']) delete invalid[key];
  await writeFile(join(root, 'runtime-sessions', handle.session_id + '.json'), JSON.stringify(invalid), { mode: 0o600 });
  await assert.rejects(readRuntimeSessionRecord(root, handle.session_id), /Recuperação inválida/);
  const protocolSchema = await readFile(join(process.cwd(), 'contracts/runtime-protocol.schema.json'), 'utf8');
  const taskSchema = await readFile(join(process.cwd(), 'contracts/task-envelope.schema.json'), 'utf8');
  assert.equal(protocolSchema.includes('dispatch_id'), false);
  assert.equal(protocolSchema.includes('request_sha256'), false);
  assert.equal(taskSchema.includes('dispatch_id'), false);
  assert.equal(taskSchema.includes('interrupted'), false);
});
