import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRuntimeAttemptId,
  GUBERN_RUNTIME_PROTOCOL,
  resolveRuntimeAttemptChain,
  SandboxedNdjsonRuntimeAdapter,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  type DurableRuntimeSessionRecord,
  type RuntimeAgentTask,
  type RuntimeEvent,
  type RuntimeExecutionHost,
  type RuntimeRetryOptions,
  type RuntimeSessionHandle,
  type RuntimeSessionRecordV2,
  type RuntimeSessionRecordV3,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import { createRuntimeDispatchIdentity } from '../src/runtime-session.js';
import { inspectRecoveryState } from '../src/recovery-inspection.js';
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

function retryOptions(
  root: string,
  overrides: Partial<RuntimeStartOptions> & {
    readonly confirm_process_stopped?: string | undefined;
    readonly confirm_unknown_effects?: string | undefined;
  } = {},
): RuntimeRetryOptions {
  const { confirm_process_stopped, confirm_unknown_effects, ...startOverrides } = overrides;
  return {
    ...options(root, startOverrides),
    confirm_process_stopped: Object.hasOwn(overrides, 'confirm_process_stopped') ? confirm_process_stopped : 'yes',
    confirm_unknown_effects: Object.hasOwn(overrides, 'confirm_unknown_effects') ? confirm_unknown_effects : 'yes',
  };
}

function sessionPath(root: string, sessionId: string): string {
  return join(root, 'runtime-sessions', sessionId + '.json');
}

function runnerLockPath(root: string): string {
  return join(root, 'runner-locks', 'firmvs-' + TASK_ID + '.lock');
}

/** Sessão v2 `starting` determinística: lock do ledger bloqueia o append de `started` no start (padrão R3). Dono vivo (pid próprio): desde a AUTO-01 um lock vazio estável é recuperado, então o escritor ativo é simulado com {pid,token,acquired_at} canônico. */
async function makeStartingV2(root: string): Promise<{ readonly session_id: string; readonly path: string }> {
  await mkdir(join(root, 'events'), { recursive: true, mode: 0o700 });
  const ledgerLock = join(root, 'events', 'ledger.ndjson.lock');
  await writeFile(ledgerLock, JSON.stringify({ pid: process.pid, token: '11111111-1111-4111-8111-111111111111', acquired_at: new Date().toISOString() }) + '\n', { mode: 0o600 });
  let calls = 0;
  const host: RuntimeExecutionHost = { async execute() { calls += 1; return runnerResult(); } };
  await assert.rejects(
    new SandboxedNdjsonRuntimeAdapter(host, availableProbe).start(options(root)),
    /Event Ledger está sendo atualizado/,
  );
  assert.equal(calls, 0);
  const sessions = await listRuntimeSessionRecords(root);
  assert.equal(sessions.length, 1);
  const session = sessions[0]!;
  assert.equal(session.schema_version, 2);
  assert.equal(session.status, 'starting');
  await rm(ledgerLock);
  return { session_id: session.session_id, path: sessionPath(root, session.session_id) };
}

/** v2 `interrupted` determinística: `starting` via padrão R3 + `recoverRuntimeSession(..., 'yes')`. */
async function makeInterruptedV2(root: string): Promise<{
  readonly session_id: string;
  readonly path: string;
  readonly bytes: string;
  readonly record: DurableRuntimeSessionRecord;
}> {
  const starting = await makeStartingV2(root);
  const recovered = await recoverRuntimeSession(root, starting.session_id, 'yes');
  assert.equal(recovered.schema_version, 2);
  assert.equal(recovered.status, 'interrupted');
  return {
    session_id: starting.session_id,
    path: starting.path,
    bytes: await readFile(starting.path, 'utf8'),
    record: recovered,
  };
}

/** Host de sucesso para retry: afirma dentro de `execute` o registro `starting` e o único evento `started` da sessão. */
function countingSuccessHost(
  onExecute?: (request: Record<string, unknown>, requestLine: string, stateDirectory: string) => Promise<void>,
): RuntimeExecutionHost & { calls: number; requests: string[] } {
  const host: RuntimeExecutionHost & { calls: number; requests: string[] } = {
    calls: 0,
    requests: [],
    async execute(executionOptions, requestLine, _signal, onStdout) {
      host.calls += 1;
      host.requests.push(requestLine);
      const parsed = JSON.parse(requestLine) as Record<string, unknown>;
      const record = await readRuntimeSessionRecord(executionOptions.state_directory, String(parsed.session_id));
      assert.equal(record.status, 'starting');
      const expectedKey = 'runtime:v' + record.schema_version + ':start:' + record.session_id;
      const events = await readEventLedger(executionOptions.state_directory);
      assert.equal(events.filter((event) => event.event.idempotency_key === expectedKey).length, 1);
      await onExecute?.(parsed, requestLine, executionOptions.state_directory);
      onStdout(Buffer.from(JSON.stringify(resultFrame()) + '\n'));
      return runnerResult();
    },
  };
  return host;
}

/** Host pendente (padrão R2/R4): sinaliza entrada e só conclui quando `complete()` é chamado. */
function pendingHost(onExecute?: (requestLine: string) => Promise<void>): {
  readonly host: RuntimeExecutionHost & { calls: number; requests: string[] };
  readonly started: Promise<void>;
  readonly complete: () => void;
} {
  let completeFn: () => void = () => undefined;
  let signalStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const host: RuntimeExecutionHost & { calls: number; requests: string[] } = {
    calls: 0,
    requests: [],
    async execute(_options, requestLine, _signal, onStdout) {
      host.calls += 1;
      host.requests.push(requestLine);
      await onExecute?.(requestLine);
      signalStarted();
      await new Promise<void>((resolve) => {
        completeFn = () => {
          onStdout(Buffer.from(JSON.stringify(resultFrame()) + '\n'));
          resolve();
        };
      });
      return runnerResult();
    },
  };
  return { host, started, complete: () => completeFn() };
}

/** Lock de mutação residual válido de uma sessão (arquivo artesanal como no teste R9). */
async function writeMutationLock(root: string, sessionId: string): Promise<{ readonly path: string; readonly content: string }> {
  await mkdir(join(root, 'runtime-locks'), { recursive: true, mode: 0o700 });
  const path = join(root, 'runtime-locks', sessionId + '.lock');
  const content = JSON.stringify({
    schema_version: 1, operation_id: SESSION_ID, session_id: sessionId, task_id: TASK_ID,
    workspace_id: 'firmvs', operation: 'recover', started_at: '2026-12-14T12:00:00.000Z',
  });
  await writeFile(path, content, { mode: 0o600 });
  return { path, content };
}

async function writeSessionRecord(root: string, record: Record<string, unknown>): Promise<string> {
  await mkdir(join(root, 'runtime-sessions'), { recursive: true, mode: 0o700 });
  const path = sessionPath(root, String(record.session_id));
  await writeFile(path, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  return path;
}

/** Campos da v3 artesanal a partir da base v2 real, válidos no parser estrito (status `starting`, sem campos terminais). */
function craftedV3(
  base: DurableRuntimeSessionRecord,
  input: {
    readonly session_id: string;
    readonly retry_of_session_id: string;
    readonly attempt_number: number;
    readonly started_at: string;
  },
): Record<string, unknown> {
  return {
    schema_version: 3,
    protocol: GUBERN_RUNTIME_PROTOCOL,
    session_id: input.session_id,
    task_id: base.task_id,
    workspace_id: base.workspace_id,
    profile_id: base.profile_id,
    command_sha256: base.command_sha256,
    dispatch_id: base.dispatch_id,
    request_sha256: base.request_sha256,
    limits: base.limits,
    attempt_id: createRuntimeAttemptId({
      dispatch_id: base.dispatch_id,
      retry_of_session_id: input.retry_of_session_id,
      request_sha256: base.request_sha256,
    }),
    attempt_number: input.attempt_number,
    retry_of_session_id: input.retry_of_session_id,
    status: 'starting',
    started_at: input.started_at,
  };
}

function plusMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString();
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
  await writeFile(ledgerLock, JSON.stringify({ pid: process.pid, token: '11111111-1111-4111-8111-111111111111', acquired_at: new Date().toISOString() }) + '\n', { mode: 0o600 });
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
  await writeFile(ledgerLock, JSON.stringify({ pid: process.pid, token: '11111111-1111-4111-8111-111111111111', acquired_at: new Date().toISOString() }) + '\n', { mode: 0o600 });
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
  // Frente 8: dispatch_id existe somente no ramo aditivo gubern.runtime.v2 do schema;
  // o ramo v1 permanece sem dispatch_id/request_sha256 (wire inalterado para perfis v1).
  assert.equal(protocolSchema.includes('"const": "gubern.runtime.v2"'), true);
  assert.equal(protocolSchema.includes('dispatch_id'), true);
  assert.equal(protocolSchema.includes('request_sha256'), false);
  assert.equal(taskSchema.includes('dispatch_id'), false);
  assert.equal(taskSchema.includes('interrupted'), false);
});

test('N1: retry feliz de v2 interrupted cria exatamente uma v3 tentativa 2 durável antes do host', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const v2BytesBefore = await readFile(previous.path, 'utf8');
  let hostSaw: { readonly schema_version: number; readonly requestKeys: string[] } | undefined;
  const host = countingSuccessHost(async (request, _requestLine, stateDirectory) => {
    const record = await readRuntimeSessionRecord(stateDirectory, String(request.session_id));
    if (record.schema_version !== 3) throw new Error('esperado registro v3 dentro do host');
    assert.equal(record.status, 'starting');
    assert.equal(record.attempt_number, 2);
    assert.equal(record.retry_of_session_id, previous.session_id);
    const events = await readEventLedger(stateDirectory);
    const started = events.filter((event) => event.event.idempotency_key === 'runtime:v3:start:' + record.session_id);
    assert.equal(started.length, 1);
    assert.equal(started[0]!.event.event_type, 'task.runtime.session.started');
    assert.equal(started[0]!.event.payload.attempt_number, 2);
    assert.equal(started[0]!.event.payload.retry_of_session_id, previous.session_id);
    assert.equal(started[0]!.event.payload.attempt_id, record.attempt_id);
    hostSaw = { schema_version: record.schema_version, requestKeys: Object.keys(request).sort() };
  });
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.retry(previous.session_id, retryOptions(root));
  assert.equal(handle.replayed, false);
  await drain(adapter, handle);
  assert.ok(hostSaw);
  assert.equal(hostSaw!.schema_version, 3);
  assert.equal(host.calls, 1);

  // O NDJSON ao worker não carrega dispatch/attempt: somente protocol/type/session_id/task.
  const request = JSON.parse(host.requests[0]!) as Record<string, unknown>;
  assert.deepEqual(Object.keys(request).sort(), ['protocol', 'session_id', 'task', 'type']);
  assert.equal(Object.hasOwn(request, 'dispatch_id'), false);
  assert.equal(Object.hasOwn(request, 'attempt_id'), false);
  assert.equal(Object.hasOwn(request, 'attempt_number'), false);
  assert.equal(Object.hasOwn(request, 'retry_of_session_id'), false);
  assert.equal(host.requests[0]!.includes('dispatch_id'), false);
  assert.equal(host.requests[0]!.includes('attempt'), false);
  assert.equal(request.session_id, handle.session_id);

  const terminal = await adapter.status(handle);
  if (terminal.schema_version !== 3) throw new Error('esperado terminal v3');
  assert.equal(terminal.status, 'succeeded');
  assert.equal(terminal.attempt_number, 2);
  assert.equal(terminal.retry_of_session_id, previous.session_id);
  assert.equal(terminal.dispatch_id, previous.record.dispatch_id);
  assert.equal(terminal.request_sha256, previous.record.request_sha256);
  assert.equal(terminal.attempt_id, createRuntimeAttemptId({
    dispatch_id: previous.record.dispatch_id,
    retry_of_session_id: previous.session_id,
    request_sha256: previous.record.request_sha256,
  }));
  assert.equal(await readFile(previous.path, 'utf8'), v2BytesBefore);
  assert.equal((await listRuntimeSessionRecords(root)).length, 2);
  const ledger = await readEventLedger(root);
  assert.deepEqual(ledger.map((record) => record.event.event_type), [
    'task.runtime.session.started', 'task.runtime.session.recovered',
    'task.runtime.session.started', 'task.runtime.session.finished',
  ]);
  assert.equal(ledger.filter((record) => record.event.idempotency_key === 'runtime:v3:start:' + handle.session_id).length, 1);
  assert.equal(ledger.filter((record) => record.event.idempotency_key === 'runtime:v3:finish:' + handle.session_id).length, 1);
  assert.equal((await verifyEventLedger(root)).valid, true);
});

test('N2: replay do retry não sonda/chama host nem duplica eventos e repara started/finished da v3 após wipe do ledger', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const host = countingSuccessHost();
  const first = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await first.retry(previous.session_id, retryOptions(root));
  await drain(first, handle);
  assert.equal(host.calls, 1);
  const ledgerBefore = (await readEventLedger(root)).map((record) => eventShape(record.event));
  const v3ShapesBefore = (await readEventLedger(root))
    .filter((record) => record.event.payload.session_id === handle.session_id)
    .map((record) => eventShape(record.event));
  assert.equal(v3ShapesBefore.length, 2);
  const v3Bytes = await readFile(sessionPath(root, handle.session_id), 'utf8');

  let probes = 0;
  const replayAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
  const replay = await replayAdapter.retry(previous.session_id, retryOptions(root));
  assert.equal(replay.replayed, true);
  assert.equal(replay.session_id, handle.session_id);
  assert.equal((await drain(replayAdapter, replay)).length, 0);
  assert.equal(probes, 0);
  assert.equal(host.calls, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 2);
  assert.deepEqual((await readEventLedger(root)).map((record) => eventShape(record.event)), ledgerBefore);
  assert.equal(await readFile(sessionPath(root, handle.session_id), 'utf8'), v3Bytes);
  assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);

  // Wipe do ledger: o replay repara somente started/finished da tentativa v3, sem nova sessão/host/probe.
  await writeFile(join(root, 'events', 'ledger.ndjson'), '', { mode: 0o600 });
  let probesAfterWipe = 0;
  const repairAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probesAfterWipe += 1; return availableProbe(); });
  const repaired = await repairAdapter.retry(previous.session_id, retryOptions(root));
  assert.equal(repaired.replayed, true);
  assert.equal(repaired.session_id, handle.session_id);
  assert.equal(probesAfterWipe, 0);
  assert.equal(host.calls, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 2);
  const repairedLedger = await readEventLedger(root);
  assert.deepEqual(repairedLedger.map((record) => eventShape(record.event)), v3ShapesBefore);
  assert.deepEqual(repairedLedger.map((record) => record.event.idempotency_key), [
    'runtime:v3:start:' + handle.session_id, 'runtime:v3:finish:' + handle.session_id,
  ]);
  assert.equal(await readFile(sessionPath(root, handle.session_id), 'utf8'), v3Bytes);
});

test('N3: retries concorrentes da mesma anterior produzem no máximo uma v3 e um spawn', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const pending = pendingHost();
  const firstAdapter = new SandboxedNdjsonRuntimeAdapter(pending.host, availableProbe);
  const secondAdapter = new SandboxedNdjsonRuntimeAdapter(pending.host, availableProbe);
  const settled = await Promise.allSettled([
    firstAdapter.retry(previous.session_id, retryOptions(root)),
    secondAdapter.retry(previous.session_id, retryOptions(root)),
  ]);
  const handles = settled.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  assert.ok(handles.length >= 1);
  assert.equal(new Set(handles.map((handle) => handle.session_id)).size, 1);
  const active = handles.find((handle) => !handle.replayed);
  assert.ok(active);
  const activeAdapter = settled[0]?.status === 'fulfilled' && settled[0].value === active ? firstAdapter : secondAdapter;
  await pending.started;
  const draining = drain(activeAdapter, active);
  pending.complete();
  await draining;
  assert.equal(pending.host.calls, 1);
  const records = await listRuntimeSessionRecords(root);
  assert.equal(records.length, 2);
  const v3 = records.find((record) => record.session_id === active.session_id);
  assert.ok(v3);
  assert.equal(v3!.schema_version, 3);
  assert.equal(v3!.status, 'succeeded');
  assert.equal((await readEventLedger(root)).filter((record) => record.event.event_type === 'task.runtime.session.finished').length, 1);
});

test('N4/N10: cadeia v2→v3→v3 com recover da tentativa 2 e fence da finalização tardia', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const v2Bytes = await readFile(previous.path, 'utf8');

  // Tentativa 2 com host pendente; recover a marca interrupted antes de o host concluir.
  const pending = pendingHost();
  const firstAdapter = new SandboxedNdjsonRuntimeAdapter(pending.host, availableProbe);
  const handle2 = await firstAdapter.retry(previous.session_id, retryOptions(root));
  assert.equal(handle2.replayed, false);
  const draining2 = drain(firstAdapter, handle2);
  await pending.started;
  const recovered2 = await recoverRuntimeSession(root, handle2.session_id, 'yes');
  assert.equal(recovered2.schema_version, 3);
  assert.equal(recovered2.status, 'interrupted');
  const v3BytesAfterRecover = await readFile(sessionPath(root, handle2.session_id), 'utf8');
  const ledgerAfterRecover = await readEventLedger(root);
  assert.equal(ledgerAfterRecover.filter((record) => record.event.idempotency_key === 'runtime:v3:recover:' + handle2.session_id).length, 1);
  assert.equal(ledgerAfterRecover.filter((record) => record.event.idempotency_key === 'runtime:v3:start:' + handle2.session_id).length, 1);

  // O operador confirmou o término e remove manualmente o lock de execução residual
  // (docs/23); o host pendente continua sendo a corrida tardia exercida pelo fence.
  await rm(runnerLockPath(root));
  const host3 = countingSuccessHost();
  const secondAdapter = new SandboxedNdjsonRuntimeAdapter(host3, availableProbe);
  const handle3 = await secondAdapter.retry(handle2.session_id, retryOptions(root));
  assert.equal(handle3.replayed, false);
  await drain(secondAdapter, handle3);
  assert.equal(host3.calls, 1);
  const record3 = await readRuntimeSessionRecord(root, handle3.session_id);
  if (record3.schema_version !== 3) throw new Error('esperado registro v3 da tentativa 3');
  assert.equal(record3.status, 'succeeded');
  assert.equal(record3.attempt_number, 3);
  assert.equal(record3.retry_of_session_id, handle2.session_id);
  assert.equal(record3.dispatch_id, previous.record.dispatch_id);
  assert.equal(record3.request_sha256, previous.record.request_sha256);
  assert.equal(record3.attempt_id, createRuntimeAttemptId({
    dispatch_id: previous.record.dispatch_id,
    retry_of_session_id: handle2.session_id,
    request_sha256: previous.record.request_sha256,
  }));
  assert.equal((await listRuntimeSessionRecords(root)).length, 3);
  assert.equal(await readFile(previous.path, 'utf8'), v2Bytes);
  assert.equal(await readFile(sessionPath(root, handle2.session_id), 'utf8'), v3BytesAfterRecover);

  // A conclusão tardia da tentativa 2 não a altera nem emite finished dela.
  pending.complete();
  const events2 = await draining2;
  const end2 = events2.find((event) => event.type === 'session_end');
  assert.ok(end2 && end2.type === 'session_end');
  assert.equal(end2.status, 'interrupted');
  assert.equal(await readFile(sessionPath(root, handle2.session_id), 'utf8'), v3BytesAfterRecover);
  assert.equal(await readFile(previous.path, 'utf8'), v2Bytes);
  const ledger = await readEventLedger(root);
  assert.equal(ledger.filter((record) => record.event.payload.session_id === handle2.session_id
    && record.event.event_type === 'task.runtime.session.finished').length, 0);
  assert.equal(ledger.filter((record) => record.event.idempotency_key === 'runtime:v3:finish:' + handle3.session_id).length, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 3);
});

test('N5: confirmações ausentes ou diferentes de yes abortam sem sessão/evento/host e preservam lock de mutação residual', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const mutationLock = await writeMutationLock(root, previous.session_id);
  const ledgerBefore = (await readEventLedger(root)).map((record) => eventShape(record.event));
  const host = countingSuccessHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const cases: readonly { readonly confirm_process_stopped?: string | undefined; readonly confirm_unknown_effects?: string | undefined }[] = [
    { confirm_process_stopped: undefined, confirm_unknown_effects: 'yes' },
    { confirm_process_stopped: 'yes', confirm_unknown_effects: undefined },
    { confirm_process_stopped: 'no', confirm_unknown_effects: 'yes' },
    { confirm_process_stopped: 'yes', confirm_unknown_effects: 'no' },
  ];
  for (const confirmations of cases) {
    await assert.rejects(
      adapter.retry(previous.session_id, retryOptions(root, confirmations)),
      /confirm-.*yes/,
    );
    assert.equal((await listRuntimeSessionRecords(root)).length, 1);
    assert.deepEqual((await readEventLedger(root)).map((record) => eventShape(record.event)), ledgerBefore);
    assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
    assert.equal(await readFile(mutationLock.path, 'utf8'), mutationLock.content);
  }
  assert.equal(host.calls, 0);
  assert.equal(host.requests.length, 0);
});

test('N6: fingerprint divergente no retry bloqueia sem probe, host, sessão nova ou escrita', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const ledgerBefore = (await readEventLedger(root)).map((record) => eventShape(record.event));
  const changedProfile = { ...options(root).profile, timeout_seconds: 299, cpu_seconds: 239 };
  const host = countingSuccessHost();
  let probes = 0;
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
  await assert.rejects(
    adapter.retry(previous.session_id, retryOptions(root, { profile: changedProfile })),
    /fingerprint/,
  );
  assert.equal(probes, 0);
  assert.equal(host.calls, 0);
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
  assert.deepEqual((await readEventLedger(root)).map((record) => eventShape(record.event)), ledgerBefore);
  assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
});

test('N7: elegibilidade e linhagem — não final, terminal conhecido, v1, duplicado, elo ausente e ciclo falham fechados', { timeout: 30_000 }, async (t) => {
  // (a) Anterior `starting` não final.
  const startingRoot = await setup(t);
  const starting = await makeStartingV2(startingRoot);
  {
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(starting.session_id, retryOptions(startingRoot)), /não está interrupted/);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(startingRoot)).length, 1);
    assert.equal((await readEventLedger(startingRoot)).length, 0);
    assert.equal((await readRuntimeSessionRecord(startingRoot, starting.session_id)).status, 'starting');
  }

  // (b) Anterior `succeeded` (terminal conhecido).
  const succeededRoot = await setup(t);
  {
    const host = countingSuccessHost();
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
    const handle = await adapter.start(options(succeededRoot));
    await drain(adapter, handle);
    assert.equal(host.calls, 1);
    const bytes = await readFile(sessionPath(succeededRoot, handle.session_id), 'utf8');
    let probes = 0;
    const retryHost = countingSuccessHost();
    const retryAdapter = new SandboxedNdjsonRuntimeAdapter(retryHost, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(retryAdapter.retry(handle.session_id, retryOptions(succeededRoot)), /terminal conhecido/);
    assert.equal(probes, 0);
    assert.equal(retryHost.calls, 0);
    assert.equal((await listRuntimeSessionRecords(succeededRoot)).length, 1);
    assert.equal((await readEventLedger(succeededRoot)).length, 2);
    assert.equal(await readFile(sessionPath(succeededRoot, handle.session_id), 'utf8'), bytes);
  }

  // (c) Registro v1 `running` artesanal.
  const legacyRoot = await setup(t);
  {
    await mkdir(join(legacyRoot, 'runtime-sessions'), { mode: 0o700 });
    await writeFile(join(legacyRoot, 'runtime-sessions', SESSION_ID + '.json'), JSON.stringify({
      schema_version: 1, protocol: GUBERN_RUNTIME_PROTOCOL, session_id: SESSION_ID, task_id: TASK_ID,
      workspace_id: 'firmvs', profile_id: 'local-bridge', command_sha256: 'a'.repeat(64),
      status: 'running', started_at: '2026-12-14T11:00:00.000Z',
    }), { mode: 0o600 });
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(SESSION_ID, retryOptions(legacyRoot)), /v1/);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(legacyRoot)).length, 1);
    assert.equal((await readEventLedger(legacyRoot)).length, 0);
  }

  // (d) Elo duplicado: cópia da v3 real sob novo session_id, mesmo retry_of/attempt_id.
  const duplicateRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(duplicateRoot);
    const host = countingSuccessHost();
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
    const handle = await adapter.retry(previous.session_id, retryOptions(duplicateRoot));
    await drain(adapter, handle);
    const v3Record = JSON.parse(await readFile(sessionPath(duplicateRoot, handle.session_id), 'utf8')) as Record<string, unknown>;
    const duplicateId = '81111111-1111-4111-8111-111111111111';
    await writeSessionRecord(duplicateRoot, { ...v3Record, session_id: duplicateId });
    assert.equal((await listRuntimeSessionRecords(duplicateRoot)).length, 3);
    const retryHost = countingSuccessHost();
    let probes = 0;
    const retryAdapter = new SandboxedNdjsonRuntimeAdapter(retryHost, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(retryAdapter.retry(previous.session_id, retryOptions(duplicateRoot)), /Cadeia de tentativas/);
    assert.equal(probes, 0);
    assert.equal(retryHost.calls, 0);
    assert.equal(host.calls, 1);
    assert.equal((await listRuntimeSessionRecords(duplicateRoot)).length, 3);
  }

  // (e) Elo ausente: v3 artesanal com retry_of inexistente sobre base v2 interrupted.
  const missingRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(missingRoot);
    await writeSessionRecord(missingRoot, craftedV3(previous.record, {
      session_id: '83333333-3333-4333-8333-333333333333',
      retry_of_session_id: '92222222-2222-4222-8222-222222222222',
      attempt_number: 2,
      started_at: plusMs(previous.record.started_at, 1_000),
    }));
    assert.equal((await listRuntimeSessionRecords(missingRoot)).length, 2);
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(previous.session_id, retryOptions(missingRoot)), /Cadeia de tentativas/);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(missingRoot)).length, 2);
    assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
  }

  // (f) Ciclo: duas v3 artesanais referenciando uma à outra sobre a base.
  const cycleRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(cycleRoot);
    const idA = '84444444-4444-4444-8444-444444444444';
    const idB = '85555555-5555-4555-8555-555555555555';
    await writeSessionRecord(cycleRoot, craftedV3(previous.record, {
      session_id: idA, retry_of_session_id: idB, attempt_number: 2,
      started_at: plusMs(previous.record.started_at, 1_000),
    }));
    await writeSessionRecord(cycleRoot, craftedV3(previous.record, {
      session_id: idB, retry_of_session_id: idA, attempt_number: 3,
      started_at: plusMs(previous.record.started_at, 2_000),
    }));
    assert.equal((await listRuntimeSessionRecords(cycleRoot)).length, 3);
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(previous.session_id, retryOptions(cycleRoot)), /Cadeia de tentativas/);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(cycleRoot)).length, 3);
    assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
  }
});

test('N8: locks residuais bloqueiam o retry sem remoção; inspeção exibe o lock de mutação sem alterar registros', { timeout: 30_000 }, async (t) => {
  // (a) Lock de execução residual.
  const executionRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(executionRoot);
    const ledgerBefore = (await readEventLedger(executionRoot)).map((record) => eventShape(record.event));
    await mkdir(join(executionRoot, 'runner-locks'), { recursive: true, mode: 0o700 });
    const lockPath = runnerLockPath(executionRoot);
    // Desde a AUTO-05 um lock vazio estável é recuperado (resíduo do escritor
    // antigo morto entre wx e gravação); o escritor ativo é simulado com o
    // payload fiel do acquireRunnerLock.
    const residualPayload = JSON.stringify({
      workspace_id: 'firmvs', task_id: TASK_ID, pid: process.pid, started_at: previous.record.started_at,
    }) + '\n';
    await writeFile(lockPath, residualPayload, { mode: 0o600 });
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(previous.session_id, retryOptions(executionRoot)), /lock/i);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(executionRoot)).length, 1);
    assert.deepEqual((await readEventLedger(executionRoot)).map((record) => eventShape(record.event)), ledgerBefore);
    assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
    assert.equal(await readFile(lockPath, 'utf8'), residualPayload);
  }

  // (b) Lock de mutação residual válido da anterior + inspectRecoveryState somente leitura.
  const mutationRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(mutationRoot);
    const mutationLock = await writeMutationLock(mutationRoot, previous.session_id);
    const ledgerBefore = (await readEventLedger(mutationRoot)).map((record) => eventShape(record.event));
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(previous.session_id, retryOptions(mutationRoot)), /lock de mutação residual/);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(mutationRoot)).length, 1);
    assert.deepEqual((await readEventLedger(mutationRoot)).map((record) => eventShape(record.event)), ledgerBefore);
    assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
    assert.equal(await readFile(mutationLock.path, 'utf8'), mutationLock.content);
    await assert.rejects(readFile(runnerLockPath(mutationRoot)));

    const bytesBeforeInspect = await readFile(previous.path, 'utf8');
    const inspection = await inspectRecoveryState(mutationRoot);
    const diagnostic = inspection.locks.find((lock) => lock.kind === 'runtime-session');
    assert.ok(diagnostic);
    assert.equal(diagnostic!.session_id, previous.session_id);
    assert.equal(diagnostic!.metadata, 'available');
    assert.equal(inspection.runtime.length, 1);
    assert.equal(inspection.runtime[0]!.status, 'interrupted');
    assert.equal(await readFile(previous.path, 'utf8'), bytesBeforeInspect);
    assert.equal(await readFile(mutationLock.path, 'utf8'), mutationLock.content);
  }
});

test('N9: ledger inválido e falha do append started bloqueiam/reparam sem host extra', { timeout: 30_000 }, async (t) => {
  // (a) Ledger inválido após interrupted.
  const invalidRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(invalidRoot);
    await writeFile(join(invalidRoot, 'events', 'ledger.ndjson'), '{invalid}\n', { mode: 0o600 });
    const host = countingSuccessHost();
    let probes = 0;
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    await assert.rejects(adapter.retry(previous.session_id, retryOptions(invalidRoot)), /JSON inválido/);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(invalidRoot)).length, 1);
    assert.equal(await readFile(previous.path, 'utf8'), previous.bytes);
    await assert.rejects(readFile(runnerLockPath(invalidRoot)));
  }

  // (b) ledger.lock durante o retry: v3 starting permanece; replay repara o started v3.
  const lockedRoot = await setup(t);
  {
    const previous = await makeInterruptedV2(lockedRoot);
    await mkdir(join(lockedRoot, 'events'), { recursive: true, mode: 0o700 });
    const ledgerLock = join(lockedRoot, 'events', 'ledger.ndjson.lock');
    await writeFile(ledgerLock, JSON.stringify({ pid: process.pid, token: '11111111-1111-4111-8111-111111111111', acquired_at: new Date().toISOString() }) + '\n', { mode: 0o600 });
    const host = countingSuccessHost();
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
    await assert.rejects(
      adapter.retry(previous.session_id, retryOptions(lockedRoot)),
      /Event Ledger está sendo atualizado/,
    );
    assert.equal(host.calls, 0);
    const records = await listRuntimeSessionRecords(lockedRoot);
    assert.equal(records.length, 2);
    const v3 = records.find((record) => record.schema_version === 3);
    assert.ok(v3);
    if (v3!.schema_version !== 3) throw new Error('esperado registro v3 starting');
    assert.equal(v3!.status, 'starting');
    assert.equal(v3!.retry_of_session_id, previous.session_id);
    assert.equal((await readEventLedger(lockedRoot)).filter((record) => record.event.idempotency_key === 'runtime:v3:start:' + v3!.session_id).length, 0);
    assert.equal((await readEventLedger(lockedRoot)).length, 2);

    await rm(ledgerLock);
    let probes = 0;
    const replayAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
    const replay = await replayAdapter.retry(previous.session_id, retryOptions(lockedRoot));
    assert.equal(replay.replayed, true);
    assert.equal(replay.session_id, v3!.session_id);
    assert.equal((await drain(replayAdapter, replay)).length, 0);
    assert.equal(probes, 0);
    assert.equal(host.calls, 0);
    assert.equal((await listRuntimeSessionRecords(lockedRoot)).length, 2);
    const ledger = await readEventLedger(lockedRoot);
    assert.equal(ledger.length, 3);
    const repairedStarted = ledger.filter((record) => record.event.idempotency_key === 'runtime:v3:start:' + v3!.session_id);
    assert.equal(repairedStarted.length, 1);
    assert.equal(repairedStarted[0]!.event.payload.attempt_id, (v3 as RuntimeSessionRecordV3).attempt_id);
    assert.equal(repairedStarted[0]!.event.payload.attempt_number, 2);
    assert.equal(repairedStarted[0]!.event.payload.retry_of_session_id, previous.session_id);
  }
});

test('N10: efeito da execução original conta uma vez e sua finalização tardia não supera o interrupted após o retry', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const pending = pendingHost(async () => {
    await appendFile(join(root, 'effects.ndjson'), JSON.stringify({ effect: 'local-marker' }) + '\n', { mode: 0o600 });
  });
  const adapter = new SandboxedNdjsonRuntimeAdapter(pending.host, availableProbe);
  const handle = await adapter.start(options(root));
  const draining = drain(adapter, handle);
  await pending.started;
  // Padrão R4: replay da mesma sessão, recover para interrupted, host ainda pendente.
  const replayAdapter = new SandboxedNdjsonRuntimeAdapter(pending.host, availableProbe);
  const replay = await replayAdapter.start(options(root));
  assert.equal(replay.session_id, handle.session_id);
  assert.equal(replay.replayed, true);
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  assert.equal(recovered.schema_version, 2);
  assert.equal(recovered.status, 'interrupted');
  const v2Bytes = await readFile(sessionPath(root, handle.session_id), 'utf8');
  assert.equal((await readFile(join(root, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);

  // Operador confirmou o término e remove manualmente o lock de execução residual (docs/23).
  await rm(runnerLockPath(root));
  const retryHost = countingSuccessHost();
  const retryAdapter = new SandboxedNdjsonRuntimeAdapter(retryHost, availableProbe);
  const retryHandle = await retryAdapter.retry(handle.session_id, retryOptions(root));
  assert.equal(retryHandle.replayed, false);
  assert.notEqual(retryHandle.session_id, handle.session_id);
  await drain(retryAdapter, retryHandle);
  assert.equal(retryHost.calls, 1);
  assert.equal((await retryAdapter.status(retryHandle)).status, 'succeeded');
  assert.equal((await listRuntimeSessionRecords(root)).length, 2);
  assert.equal(await readFile(sessionPath(root, handle.session_id), 'utf8'), v2Bytes);
  assert.equal((await readFile(join(root, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);

  pending.complete();
  const events = await draining;
  const end = events.find((event) => event.type === 'session_end');
  assert.ok(end && end.type === 'session_end');
  assert.equal(end.status, 'interrupted');
  assert.equal(await readFile(sessionPath(root, handle.session_id), 'utf8'), v2Bytes);
  assert.equal((await readEventLedger(root)).filter((record) => record.event.payload.session_id === handle.session_id
    && record.event.event_type === 'task.runtime.session.finished').length, 0);
  assert.equal((await readFile(join(root, 'effects.ndjson'), 'utf8')).trim().split('\n').length, 1);
  assert.equal(pending.host.calls, 1);
});

test('N11: runtime run sobre a cadeia relata a tentativa mais recente sem probe/spawn (succeeded e interrupted)', { timeout: 30_000 }, async (t) => {
  // Tentativa mais recente succeeded.
  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const host = countingSuccessHost();
  const retryAdapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const retryHandle = await retryAdapter.retry(previous.session_id, retryOptions(root));
  await drain(retryAdapter, retryHandle);
  assert.equal(host.calls, 1);
  const ledgerBefore = (await readEventLedger(root)).map((record) => eventShape(record.event));
  let probes = 0;
  const startAdapter = new SandboxedNdjsonRuntimeAdapter(host, async () => { probes += 1; return availableProbe(); });
  const replay = await startAdapter.start(options(root));
  assert.equal(replay.replayed, true);
  assert.equal(replay.session_id, retryHandle.session_id);
  assert.equal((await drain(startAdapter, replay)).length, 0);
  assert.equal((await startAdapter.status(replay)).status, 'succeeded');
  assert.equal(probes, 0);
  assert.equal(host.calls, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 2);
  assert.deepEqual((await readEventLedger(root)).map((record) => eventShape(record.event)), ledgerBefore);

  // Tentativa mais recente interrupted (v3 starting falha no started, depois recover).
  const interruptedRoot = await setup(t);
  const previous2 = await makeInterruptedV2(interruptedRoot);
  await mkdir(join(interruptedRoot, 'events'), { recursive: true, mode: 0o700 });
  const ledgerLock = join(interruptedRoot, 'events', 'ledger.ndjson.lock');
  await writeFile(ledgerLock, JSON.stringify({ pid: process.pid, token: '11111111-1111-4111-8111-111111111111', acquired_at: new Date().toISOString() }) + '\n', { mode: 0o600 });
  const host2 = countingSuccessHost();
  await assert.rejects(
    new SandboxedNdjsonRuntimeAdapter(host2, availableProbe).retry(previous2.session_id, retryOptions(interruptedRoot)),
    /Event Ledger está sendo atualizado/,
  );
  assert.equal(host2.calls, 0);
  await rm(ledgerLock);
  const records2 = await listRuntimeSessionRecords(interruptedRoot);
  assert.equal(records2.length, 2);
  const v3 = records2.find((record) => record.schema_version === 3);
  assert.ok(v3);
  const recovered3 = await recoverRuntimeSession(interruptedRoot, v3!.session_id, 'yes');
  assert.equal(recovered3.schema_version, 3);
  assert.equal(recovered3.status, 'interrupted');
  const ledgerBefore2 = (await readEventLedger(interruptedRoot)).map((record) => eventShape(record.event));
  let probes2 = 0;
  const startAdapter2 = new SandboxedNdjsonRuntimeAdapter(host2, async () => { probes2 += 1; return availableProbe(); });
  const replay2 = await startAdapter2.start(options(interruptedRoot));
  assert.equal(replay2.replayed, true);
  assert.equal(replay2.session_id, v3!.session_id);
  assert.equal((await drain(startAdapter2, replay2)).length, 0);
  assert.equal((await startAdapter2.status(replay2)).status, 'interrupted');
  assert.equal(probes2, 0);
  assert.equal(host2.calls, 0);
  assert.equal((await listRuntimeSessionRecords(interruptedRoot)).length, 2);
  assert.deepEqual((await readEventLedger(interruptedRoot)).map((record) => eventShape(record.event)), ledgerBefore2);
  assert.equal((await readEventLedger(interruptedRoot)).filter((record) => record.event.idempotency_key === 'runtime:v3:recover:' + v3!.session_id).length, 1);
});

test('N12: vetor fixo de attempt_id, privacidade do registro v3 real e resolução da cadeia', { timeout: 30_000 }, async (t) => {
  assert.equal(createRuntimeAttemptId({
    dispatch_id: '178ea95e77100f259ee75c1cef4ecf34acc45a0408bd012be99016036ec35241',
    retry_of_session_id: '7e2c0b8a-23e5-4bb9-aaf5-e7a31d2c9f65',
    request_sha256: '4fb4add3af2d149112138bc673ba8ae1bf6c5f5ec4de83775741a365900ffff3',
  }), '7399b15131dcf5cf1f3e2a3c3f524583d09d6ce8446f05d74763a7147ee7cba6');

  const root = await setup(t);
  const previous = await makeInterruptedV2(root);
  const host = countingSuccessHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.retry(previous.session_id, retryOptions(root));
  await drain(adapter, handle);
  const v3Bytes = await readFile(sessionPath(root, handle.session_id), 'utf8');
  assert.equal(v3Bytes.includes(task().objective), false);
  assert.equal(v3Bytes.includes('Implemented and validated'), false);
  const v3Parsed = JSON.parse(v3Bytes) as Record<string, unknown>;
  assert.equal(Object.hasOwn(v3Parsed, 'objective'), false);
  assert.equal(Object.hasOwn(v3Parsed, 'summary'), false);
  assert.equal(JSON.stringify(await readEventLedger(root)).includes(task().objective), false);
  assert.equal(JSON.stringify(await readEventLedger(root)).includes('Implemented and validated'), false);

  const records = await listRuntimeSessionRecords(root);
  const chain = resolveRuntimeAttemptChain(records, previous.record.dispatch_id);
  assert.ok(chain);
  assert.deepEqual(chain!.map((record) => record.session_id), [previous.session_id, handle.session_id]);
  assert.deepEqual(chain!.map((record) => record.schema_version), [2, 3]);
  const chainV3 = chain!.at(-1)!;
  if (chainV3.schema_version !== 3) throw new Error('esperado elo v3 na cadeia');
  assert.equal(chainV3.attempt_number, 2);
  assert.equal(chainV3.retry_of_session_id, previous.session_id);
});
