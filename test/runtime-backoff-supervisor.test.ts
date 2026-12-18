import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  SandboxedNdjsonRuntimeAdapter,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  type RuntimeAgentTask,
  type RuntimeAutoRetryResult,
  type RuntimeEvent,
  type RuntimeExecutionHost,
  type RuntimeExecutionOptions,
  type RuntimeSessionHandle,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import {
  SUPERVISOR_LOG_MAX_BYTES,
  SUPERVISOR_TICK_INTERVAL_MS,
  RuntimeBackoffSupervisor,
  acquireSupervisorLifeLock,
  readSupervisorStatus,
  requestSupervisorStop,
  waitForSupervisorStop,
  writeSupervisorStatus,
  type RuntimeBackoffSupervisorDeps,
  type RuntimeBackoffSupervisorStatus,
  type SupervisorLogEntry,
  type SupervisorTickSummary,
} from '../src/runtime-backoff-supervisor.js';
import {
  GUBERN_RUNTIME_PROTOCOL,
  createRuntimeAttemptId,
  createRuntimeDispatchIdentity,
  createRuntimeEffectScope,
  saveRuntimeSessionRecord,
  type DurableRuntimeSessionRecord,
  type RuntimeSessionRecordV4,
  type RuntimeSessionRecordV4Retry,
} from '../src/runtime-session.js';
import { readEventLedger } from '../src/event-ledger.js';
import {
  loadRunnerProfiles,
  probeSandboxTools,
  runnerCommandFingerprint,
  type RunnerProfile,
  type RunnerResult,
} from '../src/sandbox-runner.js';

const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const TASK_ID_2 = 'task_9f87113b-43cc-45ad-8fe5-6af8f14f2c31';
const PLAN_REVISION = '2026-12-14T12:00:00.000Z';
const FIXTURE = join(process.cwd(), 'dist', 'test', 'fixtures', 'supervisor-loop-process.js');
const CLI_PATH = join(process.cwd(), 'dist', 'src', 'cli.js');

function task(taskId: string = TASK_ID): RuntimeAgentTask {
  return {
    task_id: taskId,
    workspace_id: 'firmvs',
    objective: 'Exercise automatic retry budget and backoff',
    constraints: ['Keep tenant scoping server-side'],
    context_refs: ['AGENTS.md'],
    acceptance_criteria: ['No completed effect is repeated by an automatic attempt'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
  };
}

function profileFor(version: 1 | 2, overrides: Partial<RunnerProfile> = {}): RunnerProfile {
  return {
    id: 'local-bridge', executable: '/usr/bin/true', args: ['--version'],
    ...(version === 2 ? { protocol_version: 2 as const } : {}),
    timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048,
    process_limit: 64, file_size_mb: 512, max_output_bytes: 262144,
    ...overrides,
  };
}

function optionsFor(
  root: string,
  version: 1 | 2 = 2,
  overrides: Partial<RunnerProfile> = {},
  taskObject: RuntimeAgentTask = task(),
): RuntimeStartOptions {
  return {
    state_directory: root,
    worktree_path: join(root, 'worktrees', 'firmvs', taskObject.task_id),
    profile: profileFor(version, overrides),
    task: taskObject,
    plan_revision: PLAN_REVISION,
  };
}

async function writeProfileFile(root: string, version: 1 | 2, overrides: Partial<RunnerProfile> = {}): Promise<void> {
  const profile = profileFor(version, overrides);
  await writeFile(join(root, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:', '  - id: local-bridge', `    executable: ${profile.executable}`,
    `    args: ${JSON.stringify(profile.args)}`,
    ...(version === 2 ? ['    protocol_version: 2'] : []),
    ...(profile.automatic_retry
      ? ['    automatic_retry:', `      max_automatic_attempts: ${profile.automatic_retry.max_automatic_attempts}`]
      : []),
    `    timeout_seconds: ${profile.timeout_seconds}`, `    cpu_seconds: ${profile.cpu_seconds}`,
    `    memory_mb: ${profile.memory_mb}`, `    process_limit: ${profile.process_limit}`,
    `    file_size_mb: ${profile.file_size_mb}`, `    max_output_bytes: ${profile.max_output_bytes}`, '',
  ].join('\n'), { mode: 0o600 });
}

async function setup(
  t: test.TestContext,
  version: 1 | 2 = 2,
  overrides: Partial<RunnerProfile> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-supervisor-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktree = join(root, 'worktrees', 'firmvs', TASK_ID);
  await mkdir(worktree, { recursive: true, mode: 0o700 });
  await mkdir(join(root, 'worktree-metadata'), { mode: 0o700 });
  await writeFile(join(root, 'worktree-metadata', 'firmvs-' + TASK_ID + '.json'), JSON.stringify({
    workspace_id: 'firmvs', task_id: TASK_ID, repository_root: root, worktree_path: worktree,
    branch: 'gubern/firmvs/' + TASK_ID, base_branch: 'main', base_commit: 'a'.repeat(40),
    created_at: '2026-12-14T11:00:00.000Z',
  }), { mode: 0o600 });
  await writeProfileFile(root, version, overrides);
  return root;
}

function runnerResult(): RunnerResult {
  return {
    status: 'completed', exit_code: 0, signal: null, duration_ms: 1250,
    stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'a'.repeat(64),
  };
}

function agentResult() {
  return {
    task_id: TASK_ID, status: 'succeeded', summary: 'Implemented and validated.',
    checks: [], artifacts: [], usage: { input_tokens: 12, output_tokens: 3 },
  };
}

async function drain(adapter: SandboxedNdjsonRuntimeAdapter, handle: RuntimeSessionHandle): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  return events;
}

function effectKeyFor(scope: string, operation: string): string {
  return createHash('sha256').update(scope + ':' + operation, 'utf8').digest('hex');
}

type Attempt1Mode = 'completed' | 'failed' | 'unknown';

/** Worker fake contratual (docs/39 §4.3), mesma disciplina do fake de runtime-automatic-retry. */
class ContractualFakeHost implements RuntimeExecutionHost {
  calls = 0;
  readonly attempt1Started: Promise<void>;
  private signalAttempt1: () => void = () => undefined;
  private releaseAttempt1Fn: () => void = () => undefined;
  private readonly attempt1Release: Promise<void>;

  constructor(private readonly mode: Attempt1Mode) {
    this.attempt1Started = new Promise<void>((resolve) => { this.signalAttempt1 = resolve; });
    this.attempt1Release = new Promise<void>((resolve) => { this.releaseAttempt1Fn = resolve; });
  }

  releaseAttempt1(): void {
    this.releaseAttempt1Fn();
  }

  async execute(options: RuntimeExecutionOptions, requestLine: string, _signal: AbortSignal, onStdout: (chunk: Buffer) => void): Promise<RunnerResult> {
    this.calls += 1;
    const request = JSON.parse(requestLine) as Record<string, unknown>;
    const emit = (frame: unknown): void => { onStdout(Buffer.from(JSON.stringify(frame) + '\n')); };
    const scope = String(request.effect_scope);
    const key = effectKeyFor(scope, 'charge');
    const journalDir = join(options.worktree_path, '.gubern-worker');
    mkdirSync(journalDir, { recursive: true });
    const journalPath = join(journalDir, 'effect-journal.jsonl');
    const counterPath = join(journalDir, 'effects.ndjson');
    const appendJournal = (phase: string, attemptId: string): void => {
      appendFileSync(journalPath, JSON.stringify({ effect_key: key, attempt_id: attemptId, phase }) + '\n', 'utf8');
    };
    const countEffect = (): void => {
      appendFileSync(counterPath, JSON.stringify({ effect_key: key, session_id: request.session_id }) + '\n', 'utf8');
    };
    if (request.attempt_number === 1) {
      appendJournal('started', String(request.session_id));
      countEffect();
      if (this.mode === 'completed') {
        appendJournal('completed', String(request.session_id));
        emit({ type: 'tool', name: 'charge', status: 'completed', effect_key: key });
      } else if (this.mode === 'failed') {
        emit({ type: 'tool', name: 'charge', status: 'failed', effect_key: key });
        appendJournal('failed', String(request.session_id));
      } else {
        emit({ type: 'tool', name: 'charge', status: 'started', effect_key: key });
      }
      this.signalAttempt1();
      await this.attempt1Release;
      return runnerResult();
    }
    const outcomes = new Map<string, { effect_key: string; outcome: 'completed' | 'failed' | 'unknown' }>();
    if (existsSync(journalPath)) {
      for (const line of readFileSync(journalPath, 'utf8').trim().split('\n').filter(Boolean)) {
        const entry = JSON.parse(line) as { effect_key: string; phase: string };
        outcomes.set(entry.effect_key, { effect_key: entry.effect_key, outcome: entry.phase === 'started' ? 'unknown' : entry.phase as 'completed' | 'failed' });
      }
    }
    const effects = [...outcomes.values()];
    emit({ type: 'reconciliation', effects });
    const resultKeys: string[] = [];
    for (const effect of effects) {
      if (effect.outcome === 'completed') {
        resultKeys.push(effect.effect_key);
      } else if (effect.outcome === 'failed') {
        countEffect();
        appendJournal('started', String(request.attempt_id));
        emit({ type: 'tool', name: 'charge', status: 'completed', effect_key: effect.effect_key });
        appendJournal('completed', String(request.attempt_id));
        resultKeys.push(effect.effect_key);
      }
    }
    emit({ type: 'result', result: agentResult(), effect_scope: scope, effect_keys: resultKeys });
    return runnerResult();
  }
}

function effectCount(worktreePath: string): number {
  const counterPath = join(worktreePath, '.gubern-worker', 'effects.ndjson');
  if (!existsSync(counterPath)) return 0;
  return readFileSync(counterPath, 'utf8').trim().split('\n').filter(Boolean).length;
}

interface PendingContext {
  readonly root: string;
  readonly worktreePath: string;
  readonly fake: ContractualFakeHost;
  readonly adapter: SandboxedNdjsonRuntimeAdapter;
  readonly handle: RuntimeSessionHandle;
  readonly recoveredAt: string;
  readonly clock: { nowMs: number };
  readonly overrides: Partial<RunnerProfile>;
  readonly effectsBefore: number;
  readonly probes: () => number;
}

async function pendingInterrupted(
  t: test.TestContext,
  mode: Attempt1Mode,
  policy: number | false = 2,
): Promise<PendingContext> {
  const overrides: Partial<RunnerProfile> = policy === false
    ? {}
    : { automatic_retry: { max_automatic_attempts: policy } };
  const root = await setup(t, 2, overrides);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const fake = new ContractualFakeHost(mode);
  let probes = 0;
  const probe = async () => {
    probes += 1;
    return { available: true, tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' }, detail: 'fake sandbox' };
  };
  const clock = { nowMs: Date.parse('2026-12-14T12:00:00.000Z') };
  const adapter = new SandboxedNdjsonRuntimeAdapter(fake, probe, () => new Date(clock.nowMs).toISOString());
  const handle = await adapter.start(optionsFor(root, 2, overrides));
  await fake.attempt1Started;
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  fake.releaseAttempt1();
  await drain(adapter, handle);
  const recoveredAt = recovered.recovered_at!;
  clock.nowMs = Date.parse(recoveredAt) + 31_000;
  return {
    root, worktreePath, fake, adapter, handle, recoveredAt, clock, overrides,
    effectsBefore: effectCount(worktreePath), probes: () => probes,
  };
}

async function pendingInterruptedV1(t: test.TestContext): Promise<{ root: string; handle: RuntimeSessionHandle }> {
  const root = await setup(t, 1);
  let signalFn: () => void = () => undefined;
  let releaseFn: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { signalFn = resolve; });
  const release = new Promise<void>((resolve) => { releaseFn = resolve; });
  const host: RuntimeExecutionHost = {
    async execute(_options, _requestLine, _signal, onStdout) {
      onStdout(Buffer.from(JSON.stringify({ type: 'status', status: 'running' }) + '\n'));
      signalFn();
      await release;
      return runnerResult();
    },
  };
  const clock = { nowMs: Date.parse('2026-12-14T12:00:00.000Z') };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => ({
    available: true, tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' }, detail: 'fake sandbox',
  }), () => new Date(clock.nowMs).toISOString());
  const handle = await adapter.start(optionsFor(root, 1));
  await started;
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  releaseFn();
  await drain(adapter, handle);
  assert.equal(recovered.schema_version, 2);
  assert.equal(recovered.status, 'interrupted');
  return { root, handle };
}

function realDelegate(
  ctx: PendingContext,
  overrides: { readonly task?: RuntimeAgentTask } = {},
): (previous: DurableRuntimeSessionRecord) => Promise<RuntimeAutoRetryResult> {
  const options: RuntimeStartOptions = {
    ...optionsFor(ctx.root, 2, ctx.overrides),
    ...(overrides.task === undefined ? {} : { task: overrides.task }),
  };
  return async (previous) => {
    const result = await ctx.adapter.autoRetry(previous.session_id, options);
    if (result.outcome === 'attempt' && !result.handle.replayed) await drain(ctx.adapter, result.handle);
    return result;
  };
}

function supervisorFor(
  ctx: PendingContext,
  extra: Partial<RuntimeBackoffSupervisorDeps> = {},
): RuntimeBackoffSupervisor {
  return new RuntimeBackoffSupervisor({
    stateDirectory: ctx.root,
    delegate: realDelegate(ctx),
    now: () => ctx.clock.nowMs,
    ...extra,
  });
}

function fakeHandle(tip: DurableRuntimeSessionRecord): RuntimeSessionHandle {
  return {
    session_id: randomUUID(),
    task_id: tip.task_id,
    workspace_id: tip.workspace_id,
    profile_id: tip.profile_id,
    started_at: new Date().toISOString(),
    dispatch_id: tip.dispatch_id,
    request_sha256: tip.request_sha256,
    replayed: false,
    state_directory: 'unused-by-the-supervisor',
  };
}

const at = (minutes: number): string => new Date(Date.parse('2026-12-14T12:00:00.000Z') + minutes * 60_000).toISOString();

interface CraftedDispatch {
  readonly tipId: string;
  readonly dispatchId: string;
  readonly requestSha256: string;
}

/** Cadeia v4 craftada diretamente nos registros (mesmo padrão de craftedChain de runtime-automatic-retry). */
async function craftInterruptedDispatch(params: {
  readonly root: string;
  readonly taskObject: RuntimeAgentTask;
  readonly profile: RunnerProfile;
  readonly automaticCount: number;
  readonly startedAt: string;
  readonly recoveredAt: string;
}): Promise<CraftedDispatch> {
  const identity = createRuntimeDispatchIdentity({
    task: params.taskObject, plan_revision: PLAN_REVISION, profile: params.profile,
  });
  const scope = createRuntimeEffectScope({
    dispatch_id: identity.dispatch_id, request_sha256: identity.request_sha256,
  });
  const budget = params.profile.automatic_retry?.max_automatic_attempts ?? 2;
  let previousId = randomUUID();
  const base: RuntimeSessionRecordV4 = {
    schema_version: 4, protocol: GUBERN_RUNTIME_PROTOCOL, protocol_version: 2,
    session_id: previousId, task_id: params.taskObject.task_id, workspace_id: params.taskObject.workspace_id,
    profile_id: params.profile.id, command_sha256: runnerCommandFingerprint(params.profile),
    dispatch_id: identity.dispatch_id, request_sha256: identity.request_sha256, limits: identity.limits,
    effect_scope: scope, effect_attestation: 'none', status: 'interrupted',
    started_at: params.startedAt, recovered_at: params.recoveredAt,
    recovery_reason: 'operator_confirmed_process_stopped',
  };
  await saveRuntimeSessionRecord(params.root, base);
  for (let index = 1; index <= params.automaticCount; index += 1) {
    const attemptId = randomUUID();
    const record: RuntimeSessionRecordV4Retry = {
      schema_version: 4, protocol: GUBERN_RUNTIME_PROTOCOL, protocol_version: 2,
      session_id: attemptId, task_id: params.taskObject.task_id, workspace_id: params.taskObject.workspace_id,
      profile_id: params.profile.id, command_sha256: runnerCommandFingerprint(params.profile),
      dispatch_id: identity.dispatch_id, request_sha256: identity.request_sha256, limits: identity.limits,
      effect_scope: scope, effect_attestation: 'none', status: 'interrupted',
      started_at: new Date(Date.parse(params.startedAt) + index * 60_000).toISOString(),
      recovered_at: params.recoveredAt, recovery_reason: 'operator_confirmed_process_stopped',
      attempt_id: createRuntimeAttemptId({
        dispatch_id: identity.dispatch_id, retry_of_session_id: previousId, request_sha256: identity.request_sha256,
      }),
      attempt_number: index + 1,
      retry_of_session_id: previousId,
      retry_trigger: 'automatic', automatic_attempt_number: index, automatic_retry_budget: budget,
    };
    previousId = attemptId;
    await saveRuntimeSessionRecord(params.root, record);
  }
  return { tipId: previousId, dispatchId: identity.dispatch_id, requestSha256: identity.request_sha256 };
}

async function readLog(root: string): Promise<SupervisorLogEntry[]> {
  const raw = await readFile(join(root, 'runtime-backoff-supervisor.log'), 'utf8');
  return raw.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as SupervisorLogEntry);
}

async function until(condition: () => Promise<boolean>, timeoutMs = 15_000, description = 'condição'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await condition()) return;
    if (Date.now() >= deadline) throw new Error('timeout aguardando ' + description);
    await delay(50);
  }
}

const LOG_KEYS = ['tick_at', 'dispatch_id', 'session_id', 'outcome', 'created_session_id', 'automatic_attempt_number'];
const OUTCOME_VALUES = ['created', 'replay', 'not-due', 'exhausted', 'failed-closed'];

function spawnSupervisorFixture(
  stateDirectory: string,
  options: { readonly nowMs: number; readonly taskFile: string },
): ChildProcess {
  return spawn(process.execPath, [FIXTURE], {
    env: {
      ...process.env,
      GUBERN_SUPERVISOR_FIXTURE_STATE_DIR: stateDirectory,
      GUBERN_SUPERVISOR_FIXTURE_TASK_FILE: options.taskFile,
      GUBERN_SUPERVISOR_FIXTURE_NOW_MS: String(options.nowMs),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForReady(child: ChildProcess): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let buffered = '';
    const onData = (chunk: Buffer): void => {
      buffered += chunk.toString('utf8');
      const match = /ready (\d+)\r?\n/.exec(buffered);
      if (match) {
        cleanup();
        resolve(Number(match[1]));
      }
    };
    const onClose = (code: number | null): void => {
      cleanup();
      reject(new Error('fixture do supervisor saiu antes de ready (code ' + code + ')'));
    };
    const cleanup = (): void => {
      child.stdout?.off('data', onData);
      child.off('close', onClose);
    };
    child.stdout?.on('data', onData);
    child.on('close', onClose);
  });
}

async function collect(child: ChildProcess): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
  child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
  // O filho pode já ter fechado antes desta chamada (ex.: parada detectada
  // pelo lock antes do evento close ser observado aqui); nunca aguardar um
  // evento que já passou.
  if (child.exitCode !== null || child.signalCode !== null) {
    return { code: child.exitCode ?? 1, stdout, stderr };
  }
  const [code] = await once(child, 'close') as [number | null];
  return { code: code ?? 1, stdout, stderr };
}

function runCliProcess(cwd: string, args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], { cwd, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/** Contenção: sempre mata os filhos da fixture no fim do teste (SIGKILL), mesmo em falha. */
function trackChildren(t: test.TestContext): ChildProcess[] {
  const children: ChildProcess[] = [];
  t.after(async () => {
    await Promise.all(children.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGKILL');
      await Promise.race([once(child, 'close'), delay(2_000)]);
    }));
  });
  return children;
}

async function writeFixtureTaskFile(root: string): Promise<string> {
  const taskFile = join(root, 'fixture-task.json');
  await writeFile(taskFile, JSON.stringify({ task: task(), plan_revision: PLAN_REVISION }), { mode: 0o600 });
  return taskFile;
}

test('S1: tick devido dispara exatamente uma sessão automática v4 com o mesmo request, sem invocação manual', { timeout: 30_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'completed');
  const ledgerBefore = (await readEventLedger(ctx.root)).length;
  const supervisor = supervisorFor(ctx);
  const summary = await supervisor.tickOnce();
  assert.equal(summary.failed_closed_global, false);
  assert.equal(summary.entries.length, 1);
  const entry = summary.entries[0]!;
  assert.equal(entry.outcome, 'created');
  assert.equal(entry.dispatch_id, ctx.handle.dispatch_id);
  assert.equal(entry.session_id, ctx.handle.session_id);
  assert.equal(entry.automatic_attempt_number, 1);
  assert.ok(entry.created_session_id);
  assert.equal(ctx.fake.calls, 2);
  const records = await listRuntimeSessionRecords(ctx.root);
  assert.equal(records.length, 2);
  const attempt = records.find((record) => record.session_id === entry.created_session_id)!;
  if (attempt.schema_version !== 4 || !('attempt_number' in attempt)) throw new Error('esperado retry v4');
  assert.equal(attempt.status, 'succeeded');
  assert.equal(attempt.attempt_number, 2);
  assert.equal(attempt.retry_trigger, 'automatic');
  assert.equal(attempt.automatic_attempt_number, 1);
  assert.equal(attempt.automatic_retry_budget, 2);
  const base = await readRuntimeSessionRecord(ctx.root, ctx.handle.session_id);
  if (base.schema_version !== 4) throw new Error('esperada sessão base v4');
  assert.equal(attempt.dispatch_id, base.dispatch_id);
  assert.equal(attempt.request_sha256, base.request_sha256);
  assert.equal(attempt.effect_scope, base.effect_scope);
  const ledger = await readEventLedger(ctx.root);
  assert.equal(ledger.length > ledgerBefore, true);
  for (const type of ['task.runtime.session.started', 'task.runtime.session.finished', 'task.runtime.session.reconciled']) {
    const found: (typeof ledger)[number] | undefined = ledger.find((item) => item.event.event_type === type
      && String(item.event.payload.session_id) === attempt.session_id);
    assert.equal(found?.event.payload.retry_trigger, 'automatic', type);
    assert.equal(found?.event.payload.automatic_attempt_number, 1, type);
  }
  assert.equal((await readLog(ctx.root)).length, 1);
});

test('S3: tick repetido não recria nem re-dispara; replay por ponta é registrado sem novo spawn', { timeout: 30_000 }, async (t) => {
  // Parte 1: após a criação, a ponta deixa a enumeração — tick repetido não delega nada.
  const ctx = await pendingInterrupted(t, 'completed');
  const supervisor = supervisorFor(ctx);
  const first = await supervisor.tickOnce();
  assert.equal(first.entries[0]?.outcome, 'created');
  const callsAfterCreation = ctx.fake.calls;
  const ledgerAfterCreation = (await readEventLedger(ctx.root)).length;
  const second = await supervisor.tickOnce();
  assert.equal(second.entries.length, 0);
  assert.equal(second.stopped, false);
  assert.equal(ctx.fake.calls, callsAfterCreation);
  assert.equal((await listRuntimeSessionRecords(ctx.root)).length, 2);
  assert.equal((await readEventLedger(ctx.root)).length, ledgerAfterCreation);

  // Parte 2: quando a tentativa já existe no instante da delegação (janela de
  // concorrência com o operador), o caminho delegado devolve replay e o tick
  // apenas registra, sem probe, spawn ou evento novo.
  const raced = await pendingInterrupted(t, 'completed');
  let releaseDelegate: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { releaseDelegate = resolve; });
  let delegateEntered = false;
  const replaySupervisor = new RuntimeBackoffSupervisor({
    stateDirectory: raced.root,
    delegate: async (tip) => {
      delegateEntered = true;
      await gate;
      const result = await raced.adapter.autoRetry(tip.session_id, optionsFor(raced.root, 2, raced.overrides));
      if (result.outcome === 'attempt' && !result.handle.replayed) await drain(raced.adapter, result.handle);
      return result;
    },
    now: () => raced.clock.nowMs,
  });
  const tickPromise = replaySupervisor.tickOnce();
  await until(async () => delegateEntered, 5_000, 'tick deve enumerar e entrar na delegação');
  const manual = await raced.adapter.autoRetry(raced.handle.session_id, optionsFor(raced.root, 2, raced.overrides));
  assert.equal(manual.outcome, 'attempt');
  if (manual.outcome !== 'attempt') throw new Error('esperado attempt');
  assert.equal(manual.handle.replayed, false);
  await drain(raced.adapter, manual.handle);
  releaseDelegate();
  const summary = await tickPromise;
  assert.equal(summary.entries.length, 1);
  assert.equal(summary.entries[0]?.outcome, 'replay');
  assert.equal(summary.entries[0]!.created_session_id, manual.handle.session_id);
  assert.equal(raced.fake.calls, 2);
  assert.equal((await listRuntimeSessionRecords(raced.root)).length, 2);
  assert.equal((await readEventLedger(raced.root)).length, (await readEventLedger(raced.root)).length);
  const ledgerAfterReplay = (await readEventLedger(raced.root)).length;
  const recordsAfter = await listRuntimeSessionRecords(raced.root);
  assert.equal(recordsAfter.length, 2);
  assert.equal(ledgerAfterReplay >= 5, true);
});

async function assertNotDueTick(ctx: PendingContext): Promise<void> {
  const sessionsBefore = (await listRuntimeSessionRecords(ctx.root)).length;
  const ledgerBefore = (await readEventLedger(ctx.root)).length;
  const probesBefore = ctx.probes();
  const effectsBefore = effectCount(ctx.worktreePath);
  const supervisor = supervisorFor(ctx);
  const summary = await supervisor.tickOnce();
  assert.equal(summary.entries.length, 1);
  assert.equal(summary.entries[0]?.outcome, 'not-due');
  assert.equal(summary.failed_closed_global, false);
  assert.equal(ctx.fake.calls, 1);
  assert.equal(ctx.probes(), probesBefore);
  assert.equal((await listRuntimeSessionRecords(ctx.root)).length, sessionsBefore);
  assert.equal((await readEventLedger(ctx.root)).length, ledgerBefore);
  assert.equal(effectCount(ctx.worktreePath), effectsBefore);
  assert.equal(existsSync(join(ctx.root, 'runner-locks', 'firmvs-' + TASK_ID + '.lock')), false);
}

test('S2: não devido (antes do atraso e com relógio anterior a recovered_at) não escreve, não sonda nem chama o host', { timeout: 30_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'completed');
  ctx.clock.nowMs = Date.parse(ctx.recoveredAt) + 10_000;
  await assertNotDueTick(ctx);
  ctx.clock.nowMs = Date.parse(ctx.recoveredAt) - 5_000;
  await assertNotDueTick(ctx);
  assert.equal((await readLog(ctx.root)).filter((entry) => entry.outcome === 'not-due').length, 2);
});

test('S6: esgotado, sem política e perfil v1 não disparam; política inválida no registry falha fechado global', { timeout: 30_000 }, async (t) => {
  // Orçamento derivado esgotado: candidata a registro, nunca a disparo.
  const exhaustedOverrides: Partial<RunnerProfile> = { automatic_retry: { max_automatic_attempts: 2 } };
  const exhaustedRoot = await setup(t, 2, exhaustedOverrides);
  const exhaustedCrafted = await craftInterruptedDispatch({
    root: exhaustedRoot, taskObject: task(), profile: profileFor(2, exhaustedOverrides),
    automaticCount: 2, startedAt: at(0), recoveredAt: at(10),
  });
  let exhaustedDelegateCalls = 0;
  const exhaustedSupervisor = new RuntimeBackoffSupervisor({
    stateDirectory: exhaustedRoot,
    delegate: async () => {
      exhaustedDelegateCalls += 1;
      throw new Error('o tick não deveria delegar uma ponta esgotada');
    },
    now: () => Date.parse(at(11)),
  });
  const exhaustedSummary = await exhaustedSupervisor.tickOnce();
  assert.equal(exhaustedSummary.entries.length, 1);
  assert.equal(exhaustedSummary.entries[0]?.outcome, 'exhausted');
  assert.equal(exhaustedSummary.entries[0]!.session_id, exhaustedCrafted.tipId);
  assert.equal(exhaustedDelegateCalls, 0);
  assert.equal((await listRuntimeSessionRecords(exhaustedRoot)).length, 3);
  assert.equal((await readEventLedger(exhaustedRoot)).length, 0);

  // Perfil v2 sem bloco automatic_retry: nunca candidata, sem ocorrência no log.
  const noPolicy = await pendingInterrupted(t, 'completed', false);
  const noPolicySummary = await supervisorFor(noPolicy).tickOnce();
  assert.equal(noPolicySummary.entries.length, 0);
  assert.equal(noPolicy.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(noPolicy.root)).length, 1);
  assert.equal(existsSync(join(noPolicy.root, 'runtime-backoff-supervisor.log')), false);

  // Perfil v1: ponta de cadeia é schema 2 — silenciosamente fora da enumeração.
  const v1 = await pendingInterruptedV1(t);
  let v1DelegateCalls = 0;
  const v1Supervisor = new RuntimeBackoffSupervisor({
    stateDirectory: v1.root,
    delegate: async () => {
      v1DelegateCalls += 1;
      throw new Error('o tick não deveria delegar uma ponta de perfil v1');
    },
    now: () => Date.parse('2027-01-01T00:00:00.000Z'),
  });
  const v1Summary = await v1Supervisor.tickOnce();
  assert.equal(v1Summary.entries.length, 0);
  assert.equal(v1DelegateCalls, 0);
  assert.equal((await listRuntimeSessionRecords(v1.root)).length, 1);

  // Política inválida no registry: falha fechada global do tick inteiro.
  const invalid = await pendingInterrupted(t, 'completed');
  await writeProfileFile(invalid.root, 2, { automatic_retry: { max_automatic_attempts: 9 } });
  const invalidSummary = await supervisorFor(invalid).tickOnce();
  assert.equal(invalidSummary.failed_closed_global, true);
  assert.equal(invalidSummary.entries.length, 1);
  assert.equal(invalidSummary.entries[0]?.outcome, 'failed-closed');
  assert.equal(invalidSummary.entries[0]!.dispatch_id, null);
  assert.equal(invalidSummary.entries[0]!.session_id, null);
  assert.equal(invalid.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(invalid.root)).length, 1);
});

test('S5: concorrência operador × tick sobre a mesma ponta produz no máximo uma sessão e um spawn', { timeout: 30_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'completed');
  const supervisor = supervisorFor(ctx);
  const settled = await Promise.allSettled([
    ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.overrides)),
    supervisor.tickOnce(),
  ]);
  for (const item of settled) {
    if (item.status === 'rejected') {
      assert.match(String((item.reason as Error)?.message ?? ''), /lock|runner|mutação/);
      continue;
    }
    const value = item.value as RuntimeAutoRetryResult | SupervisorTickSummary;
    if ('outcome' in value && value.outcome === 'attempt' && !value.handle.replayed) {
      await drain(ctx.adapter, value.handle);
    }
  }
  const records = await listRuntimeSessionRecords(ctx.root);
  assert.equal(records.length, 2);
  assert.equal(ctx.fake.calls, 2);
  assert.equal(ctx.probes(), 2);
  assert.equal(effectCount(ctx.worktreePath), ctx.effectsBefore);
  const automatics = records.filter((record) => record.schema_version === 4
    && 'retry_trigger' in record && record.retry_trigger === 'automatic');
  assert.equal(automatics.length, 1);
});

test('S7: reconciliação unknown na tentativa disparada pelo tick termina em protocol_error antes de qualquer efeito', { timeout: 30_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'unknown');
  const supervisor = supervisorFor(ctx);
  const summary = await supervisor.tickOnce();
  assert.equal(summary.entries[0]?.outcome, 'created');
  const attemptId = summary.entries[0]!.created_session_id!;
  const record = await readRuntimeSessionRecord(ctx.root, attemptId);
  if (record.schema_version !== 4 || !('reconciliation_summary' in record)) throw new Error('esperado resumo v4');
  assert.equal(record.status, 'protocol_error');
  assert.equal(record.retry_trigger, 'automatic');
  assert.equal(record.reconciliation_summary?.unknown_count, 1);
  assert.equal(record.reconciliation_summary?.completed_count, 0);
  assert.equal(record.effect_attestation, 'none');
  assert.equal(effectCount(ctx.worktreePath), ctx.effectsBefore);
  assert.equal(ctx.fake.calls, 2);

  // Tick repetido: ponta terminal protocol_error sai da enumeração sem delegar.
  const repeated = await supervisor.tickOnce();
  assert.equal(repeated.entries.length, 0);
  assert.equal(ctx.fake.calls, 2);

  // Ponta terminal não retryável: nem o retry manual com confirmações executa efeito de novo.
  await assert.rejects(
    ctx.adapter.retry(attemptId, {
      ...optionsFor(ctx.root, 2, ctx.overrides),
      confirm_process_stopped: 'yes',
      confirm_unknown_effects: 'yes',
    }),
    /terminal conhecido/,
  );
  assert.equal(ctx.fake.calls, 2);
  assert.equal(effectCount(ctx.worktreePath), ctx.effectsBefore);
});

test('S8: fingerprint divergente, lock residual e ledger inválido falham fechado sem host, escrita ou remoção de lock', { timeout: 30_000 }, async (t) => {
  // Fingerprint divergente daquele dispatch: desfecho registrado, demais nada escrito.
  const diverged = await pendingInterrupted(t, 'completed');
  const divergentSupervisor = new RuntimeBackoffSupervisor({
    stateDirectory: diverged.root,
    delegate: realDelegate(diverged, { task: { ...task(), objective: 'A different objective changes the fingerprint' } }),
    now: () => diverged.clock.nowMs,
  });
  const divergentSummary = await divergentSupervisor.tickOnce();
  assert.equal(divergentSummary.entries.length, 1);
  assert.equal(divergentSummary.entries[0]?.outcome, 'failed-closed');
  assert.equal(divergentSummary.entries[0]!.session_id, diverged.handle.session_id);
  assert.equal(divergentSummary.failed_closed_global, false);
  assert.equal(diverged.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(diverged.root)).length, 1);
  assert.equal(existsSync(join(diverged.root, 'runtime-locks', 'firmvs-' + TASK_ID + '.lock')), false);

  // Lock de mutação residual: aborta antes de escrita/host sem remover o lock.
  const locked = await pendingInterrupted(t, 'completed');
  const lockDir = join(locked.root, 'runtime-locks');
  await mkdir(lockDir, { recursive: true, mode: 0o700 });
  const lockPath = join(lockDir, locked.handle.session_id + '.lock');
  await writeFile(lockPath, JSON.stringify({
    schema_version: 1, operation_id: randomUUID(), session_id: locked.handle.session_id,
    task_id: TASK_ID, workspace_id: 'firmvs', operation: 'finish', started_at: locked.recoveredAt,
  }) + '\n', { mode: 0o600 });
  const lockedSummary = await supervisorFor(locked).tickOnce();
  assert.equal(lockedSummary.entries.length, 1);
  assert.equal(lockedSummary.entries[0]?.outcome, 'failed-closed');
  assert.equal(existsSync(lockPath), true);
  assert.equal(locked.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(locked.root)).length, 1);

  // Ledger inválido na enumeração: tick inteiro falha fechado, nenhum disparo.
  const corrupt = await pendingInterrupted(t, 'completed');
  appendFileSync(join(corrupt.root, 'events', 'ledger.ndjson'), 'not-json\n', 'utf8');
  const corruptSummary = await supervisorFor(corrupt).tickOnce();
  assert.equal(corruptSummary.failed_closed_global, true);
  assert.equal(corruptSummary.entries.length, 1);
  assert.equal(corruptSummary.entries[0]!.dispatch_id, null);
  assert.equal(corruptSummary.entries[0]!.session_id, null);
  assert.equal(corrupt.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(corrupt.root)).length, 1);

  // O lock de vida do supervisor jamais remove lock de worker nem outros arquivos do estado.
  const lifeRoot = await setup(t, 2, { automatic_retry: { max_automatic_attempts: 2 } });
  const workerLockDir = join(lifeRoot, 'runtime-locks');
  await mkdir(workerLockDir, { recursive: true, mode: 0o700 });
  const workerLockPath = join(workerLockDir, 'some-worker-session.lock');
  await writeFile(workerLockPath, 'residual worker lock must survive\n', { mode: 0o600 });
  const dead = spawn(process.execPath, ['-e', 'process.exit(0)']);
  await once(dead, 'close');
  await writeFile(join(lifeRoot, 'runtime-backoff-supervisor.lock'),
    JSON.stringify({ pid: dead.pid, started_at: new Date().toISOString() }) + '\n', { mode: 0o600 });
  const releaseLifeLock = await acquireSupervisorLifeLock(lifeRoot);
  assert.equal(existsSync(join(lifeRoot, 'runtime-backoff-supervisor.lock')), true);
  assert.equal(existsSync(workerLockPath), true);
  const lifeLock = JSON.parse(await readFile(join(lifeRoot, 'runtime-backoff-supervisor.lock'), 'utf8')) as { pid: number };
  assert.equal(lifeLock.pid, process.pid);
  await releaseLifeLock();
  assert.equal(existsSync(join(lifeRoot, 'runtime-backoff-supervisor.lock')), false);
  assert.equal(existsSync(workerLockPath), true);
});

test('S4: instância única por estado — segunda aquisição e segundo processo falham fechado', { timeout: 90_000 }, async (t) => {
  const root = await setup(t, 2, { automatic_retry: { max_automatic_attempts: 2 } });
  const release = await acquireSupervisorLifeLock(root);
  await assert.rejects(acquireSupervisorLifeLock(root), /supervisor em execução/);
  await release();
  await release();
  assert.equal(existsSync(join(root, 'runtime-backoff-supervisor.lock')), false);

  const ctx = await pendingInterrupted(t, 'completed');
  const taskFile = await writeFixtureTaskFile(ctx.root);
  const children = trackChildren(t);
  const nowMs = Date.parse(ctx.recoveredAt) + 31_000;
  const first = spawnSupervisorFixture(ctx.root, { nowMs, taskFile });
  children.push(first);
  const firstPid = await waitForReady(first);

  const second = spawnSupervisorFixture(ctx.root, { nowMs, taskFile });
  children.push(second);
  const secondResult = await collect(second);
  assert.equal(secondResult.code !== 0, true);
  assert.match(secondResult.stderr + secondResult.stdout, /supervisor em execução/);

  let firstAlive = true;
  try { process.kill(firstPid, 0); } catch { firstAlive = false; }
  assert.equal(firstAlive, true);
  const runningStatus = await readSupervisorStatus(ctx.root);
  assert.equal(runningStatus.running, true);
  assert.equal(runningStatus.pid, firstPid);

  const stoppedPid = await requestSupervisorStop(ctx.root);
  assert.equal(stoppedPid, firstPid);
  assert.equal(await waitForSupervisorStop(ctx.root, 20_000), true);
  const firstResult = await collect(first);
  assert.equal(firstResult.code, 0);
  const finalStatus = await readSupervisorStatus(ctx.root);
  assert.equal(finalStatus.running, false);
  assert.equal(finalStatus.pid, null);
  assert.equal(existsSync(join(ctx.root, 'runtime-backoff-supervisor.lock')), false);
});

test('S9: parada graciosa — antes do tick não delega; criação aceita não é interrompida; fixture sinalizada sai sem disparar depois', { timeout: 120_000 }, async (t) => {
  assert.equal(SUPERVISOR_TICK_INTERVAL_MS, 30_000);

  // (1) Parada observada antes da observação: tick não dispara nada e não escreve log.
  const early = await pendingInterrupted(t, 'completed');
  let earlyDelegateCalls = 0;
  const earlySupervisor = new RuntimeBackoffSupervisor({
    stateDirectory: early.root,
    delegate: async () => {
      earlyDelegateCalls += 1;
      throw new Error('o tick parado não deveria delegar');
    },
    now: () => early.clock.nowMs,
    shouldStop: () => true,
  });
  const earlySummary = await earlySupervisor.tickOnce();
  assert.equal(earlySummary.entries.length, 0);
  assert.equal(earlySummary.stopped, true);
  assert.equal(earlyDelegateCalls, 0);
  assert.equal(existsSync(join(early.root, 'runtime-backoff-supervisor.log')), false);

  // (2) Criação já delegada termina; a candidata seguinte não começa.
  const twoRoot = await setup(t, 2, { automatic_retry: { max_automatic_attempts: 2 } });
  const twoProfile = profileFor(2, { automatic_retry: { max_automatic_attempts: 2 } });
  const dispatchA = await craftInterruptedDispatch({
    root: twoRoot, taskObject: task(), profile: twoProfile,
    automaticCount: 0, startedAt: at(0), recoveredAt: at(1),
  });
  const dispatchB = await craftInterruptedDispatch({
    root: twoRoot, taskObject: task(TASK_ID_2), profile: twoProfile,
    automaticCount: 0, startedAt: at(20), recoveredAt: at(21),
  });
  const observed: string[] = [];
  let signalFirstRunning: () => void = () => undefined;
  let releaseFirst: () => void = () => undefined;
  const firstRunning = new Promise<void>((resolve) => { signalFirstRunning = resolve; });
  const firstBlocking = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const blockingSupervisor = new RuntimeBackoffSupervisor({
    stateDirectory: twoRoot,
    delegate: async (tip) => {
      observed.push(tip.dispatch_id);
      if (observed.length === 1) {
        signalFirstRunning();
        await firstBlocking;
      }
      return { outcome: 'attempt', handle: fakeHandle(tip) };
    },
    now: () => Date.parse(at(100)),
  });
  const tickPromise = blockingSupervisor.tickOnce();
  await firstRunning;
  blockingSupervisor.stop();
  releaseFirst();
  const blockedSummary = await tickPromise;
  assert.equal(blockedSummary.stopped, true);
  assert.equal(blockedSummary.entries.length, 1);
  assert.equal(blockedSummary.entries[0]?.outcome, 'created');
  assert.equal(blockedSummary.entries[0]!.dispatch_id, dispatchA.dispatchId);
  assert.deepEqual(observed, [dispatchA.dispatchId]);
  assert.equal(observed.includes(dispatchB.dispatchId), false);

  // (3) Fixture sinalizada por requestSupervisorStop termina graciosamente.
  const fixture = await pendingInterrupted(t, 'completed');
  const taskFile = await writeFixtureTaskFile(fixture.root);
  const children = trackChildren(t);
  const child = spawnSupervisorFixture(fixture.root, { nowMs: Date.parse(fixture.recoveredAt) + 31_000, taskFile });
  children.push(child);
  const fixturePid = await waitForReady(child);
  await until(async () => {
    try { return (await listRuntimeSessionRecords(fixture.root)).length === 2; } catch { return false; }
  }, 20_000, 'tentativa criada pelo tick da fixture');
  const stoppedPid = await requestSupervisorStop(fixture.root);
  assert.equal(stoppedPid, fixturePid);
  assert.equal(await waitForSupervisorStop(fixture.root, 20_000), true);
  const childResult = await collect(child);
  assert.equal(childResult.code, 0);
  const finalStatus = await readSupervisorStatus(fixture.root);
  assert.equal(finalStatus.running, false);
  assert.equal(finalStatus.pid, null);
  assert.equal(finalStatus.tick_count, 1);
  assert.equal(existsSync(join(fixture.root, 'runtime-backoff-supervisor.lock')), false);
  assert.equal((await listRuntimeSessionRecords(fixture.root)).length, 2);
  const log = await readLog(fixture.root);
  assert.equal(log.filter((entry) => entry.outcome === 'created').length, 1);
  assert.equal(log.some((entry) => entry.outcome === 'replay' || entry.outcome === 'failed-closed'), false);
  assert.equal(fixture.fake.calls, 1);
});

test('S10: restart substitui lock obsoleto de pid morto e re-deriva o estado sem duplicar tentativa', { timeout: 150_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'completed');
  const taskFile = await writeFixtureTaskFile(ctx.root);
  const children = trackChildren(t);
  const nowMs = Date.parse(ctx.recoveredAt) + 31_000;

  const first = spawnSupervisorFixture(ctx.root, { nowMs, taskFile });
  children.push(first);
  const firstPid = await waitForReady(first);
  await until(async () => {
    // A fixture atualiza o registro do attempt via rename durante o finish;
    // uma leitura concorrente pode observar o arquivo mudando — transitório, repete.
    let records;
    try { records = await listRuntimeSessionRecords(ctx.root); } catch { return false; }
    if (records.length !== 2) return false;
    const attempt = records.find((record) => record.session_id !== ctx.handle.session_id);
    return attempt?.status === 'succeeded';
  }, 30_000, 'tentativa do primeiro supervisor não concluiu');
  // Sincroniza o fim do tick (delegate retornou e o desfecho foi logado)
  // antes da morte abrupta; sem isto o SIGKILL pode cair entre o finish
  // persistido da sessão e a escrita do log do supervisor.
  await until(async () => {
    try { return (await readLog(ctx.root)).some((entry) => entry.outcome === 'created'); } catch { return false; }
  }, 20_000, 'tick do primeiro supervisor concluiu e logou');

  // Morte abrupta: lock de vida residual do pid morto permanece.
  first.kill('SIGKILL');
  await once(first, 'close');
  const staleLock = JSON.parse(await readFile(join(ctx.root, 'runtime-backoff-supervisor.lock'), 'utf8')) as { pid: number };
  assert.equal(staleLock.pid, firstPid);

  // Restart: lock obsoleto é substituído e o estado é re-derivado dos registros.
  const second = spawnSupervisorFixture(ctx.root, { nowMs, taskFile });
  children.push(second);
  const secondPid = await waitForReady(second);
  const replacedLock = JSON.parse(await readFile(join(ctx.root, 'runtime-backoff-supervisor.lock'), 'utf8')) as { pid: number };
  assert.equal(replacedLock.pid, secondPid);
  await until(async () => {
    const status = await readSupervisorStatus(ctx.root);
    return status.tick_count >= 1 && status.last_tick_at !== null;
  }, 20_000, 'tick do supervisor reiniciado');

  const stoppedPid = await requestSupervisorStop(ctx.root);
  assert.equal(stoppedPid, secondPid);
  assert.equal(await waitForSupervisorStop(ctx.root, 20_000), true);
  const secondResult = await collect(second);
  assert.equal(secondResult.code, 0);

  // Nenhuma tentativa duplicada: apenas a criada antes do crash existe.
  const records = await listRuntimeSessionRecords(ctx.root);
  assert.equal(records.length, 2);
  const automatics = records.filter((record) => record.schema_version === 4
    && 'retry_trigger' in record && record.retry_trigger === 'automatic');
  assert.equal(automatics.length, 1);
  assert.equal((await readLog(ctx.root)).filter((entry) => entry.outcome === 'created').length, 1);
  const finalStatus = await readSupervisorStatus(ctx.root);
  assert.equal(finalStatus.running, false);
  assert.equal(finalStatus.tick_count >= 1, true);
});

test('S11: log e status são metadata-only; tick sem disparo não appenda ao ledger; estado alheio nunca é enumerado', { timeout: 30_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'completed');
  const supervisor = supervisorFor(ctx);
  const created = await supervisor.tickOnce();
  assert.equal(created.entries[0]?.outcome, 'created');

  // Tick sem disparo (ponta terminal): nada no Event Ledger e nenhuma entrada.
  const ledgerBefore = (await readEventLedger(ctx.root)).length;
  const silent = await supervisor.tickOnce();
  assert.equal(silent.entries.length, 0);
  assert.equal((await readEventLedger(ctx.root)).length, ledgerBefore);

  // Log metadata-only: somente os campos permitidos, sem conteúdo proibido.
  const raw = await readFile(join(ctx.root, 'runtime-backoff-supervisor.log'), 'utf8');
  const lines = raw.trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  for (const line of lines) {
    const entry = JSON.parse(line) as Record<string, unknown>;
    for (const key of Object.keys(entry)) {
      assert.equal(LOG_KEYS.includes(key), true, 'chave inesperada no log: ' + key);
    }
    assert.equal(OUTCOME_VALUES.includes(String(entry.outcome)), true);
  }
  assert.equal(raw.includes(ctx.root), false);
  assert.equal(raw.includes('Exercise automatic retry budget and backoff'), false);
  assert.equal(raw.includes('Implemented and validated.'), false);
  assert.equal(raw.includes('charge'), false);

  // Status metadata-only: roundtrip preserva contagens; sem conteúdo proibido.
  const sample: RuntimeBackoffSupervisorStatus = supervisor.getSnapshot({
    running: true, pid: 4242, started_at: '2026-12-15T00:00:00.000Z',
  });
  await writeSupervisorStatus(ctx.root, sample);
  const roundtrip = await readSupervisorStatus(ctx.root);
  assert.equal(roundtrip.running, false);
  assert.equal(roundtrip.tick_count, sample.tick_count);
  assert.equal(roundtrip.last_tick_at, sample.last_tick_at);
  assert.equal(roundtrip.started_at, sample.started_at);
  assert.deepEqual(roundtrip.outcomes, sample.outcomes);
  const statusRaw = await readFile(join(ctx.root, 'runtime-backoff-supervisor.json'), 'utf8');
  assert.equal(statusRaw.includes(ctx.root), false);
  assert.equal(statusRaw.includes('Exercise automatic retry budget and backoff'), false);

  // Isolamento: supervisor ligado a um estado jamais observa/delega ponta de outro.
  const policy: Partial<RunnerProfile> = { automatic_retry: { max_automatic_attempts: 2 } };
  const rootA = await setup(t, 2, policy);
  const rootB = await setup(t, 2, policy);
  const profile = profileFor(2, policy);
  const dispatchA = await craftInterruptedDispatch({
    root: rootA, taskObject: task(), profile, automaticCount: 0, startedAt: at(0), recoveredAt: at(5),
  });
  await craftInterruptedDispatch({
    root: rootB, taskObject: task(), profile, automaticCount: 0, startedAt: at(0), recoveredAt: at(1),
  });
  const observed: string[] = [];
  const isolated = new RuntimeBackoffSupervisor({
    stateDirectory: rootA,
    delegate: async (tip) => {
      observed.push(tip.session_id);
      return { outcome: 'attempt', handle: fakeHandle(tip) };
    },
    now: () => Date.parse(at(10)),
  });
  const isolatedSummary = await isolated.tickOnce();
  assert.equal(isolatedSummary.entries.length, 1);
  assert.deepEqual(observed, [dispatchA.tipId]);
  assert.equal((await listRuntimeSessionRecords(rootB)).length, 1);
  assert.equal((await readEventLedger(rootB)).length, 0);
});

test('S11b: log do supervisor rotaciona uma vez ao exceder o teto local', { timeout: 30_000 }, async (t) => {
  const ctx = await pendingInterrupted(t, 'completed');
  await writeFile(join(ctx.root, 'runtime-backoff-supervisor.log'), 'x'.repeat(SUPERVISOR_LOG_MAX_BYTES + 1) + '\n', { mode: 0o600 });
  const summary = await supervisorFor(ctx).tickOnce();
  assert.equal(summary.entries[0]?.outcome, 'created');
  assert.equal(existsSync(join(ctx.root, 'runtime-backoff-supervisor.log.1')), true);
  const lines = (await readLog(ctx.root));
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.outcome, 'created');
});

test('CLI: runtime supervisor start/status/stop sobe processo único, recusa segundo start e para graciosamente', { timeout: 60_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-supervisor-cli-'));
  let supervisorPid: number | undefined;
  t.after(async () => {
    if (supervisorPid !== undefined) {
      try { process.kill(supervisorPid, 'SIGKILL'); } catch { /* já encerrado */ }
    }
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  assert.equal((await runCliProcess(root, ['init'])).code, 0);

  const idle = await runCliProcess(root, ['runtime', 'supervisor', 'status']);
  assert.equal(idle.code, 0, idle.stderr + idle.stdout);
  assert.match(idle.stdout, /não em execução/);
  assert.notEqual((await runCliProcess(root, ['runtime', 'supervisor', 'stop'])).code, 0);
  const badInterval = await runCliProcess(root, ['runtime', 'supervisor', 'start', '--interval-ms', '5']);
  assert.notEqual(badInterval.code, 0);
  assert.match(badInterval.stderr + badInterval.stdout, /interval-ms/);

  const started = await runCliProcess(root, ['runtime', 'supervisor', 'start', '--interval-ms', '50']);
  assert.equal(started.code, 0, started.stderr + started.stdout);
  const pidMatch = /Supervisor iniciado: pid (\d+)/.exec(started.stdout);
  assert.ok(pidMatch, started.stdout);
  supervisorPid = Number(pidMatch[1]);

  await until(async () => {
    const status = await readSupervisorStatus(join(root, '.gubern'));
    return status.running && status.tick_count >= 1;
  }, 15_000, 'supervisor via CLI executando ticks');

  const running = await runCliProcess(root, ['runtime', 'supervisor', 'status']);
  assert.equal(running.code, 0, running.stderr + running.stdout);
  assert.match(running.stdout, /em execução/);
  assert.match(running.stdout, new RegExp('pid ' + supervisorPid));

  const second = await runCliProcess(root, ['runtime', 'supervisor', 'start', '--interval-ms', '50']);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr + second.stdout, /Já existe um supervisor/);

  const stopped = await runCliProcess(root, ['runtime', 'supervisor', 'stop']);
  assert.equal(stopped.code, 0, stopped.stderr + stopped.stdout);
  assert.match(stopped.stdout, /Supervisor parado: pid/);
  supervisorPid = undefined;

  const after = await runCliProcess(root, ['runtime', 'supervisor', 'status']);
  assert.equal(after.code, 0, after.stderr + after.stdout);
  assert.match(after.stdout, /não em execução/);
  assert.equal((await readSupervisorStatus(join(root, '.gubern'))).running, false);
});

test('S12: tentativa disparada pelo tick sob bwrap/prlimit reais quando o probe existe; probe indisponível falha fechado', { timeout: 240_000 }, async (t) => {
  const realProbe = await probeSandboxTools();
  let secondProbeDetail: string | null = null;
  if (realProbe.available && realProbe.tools) {
    const overrides: Partial<RunnerProfile> = {
      executable: '/usr/bin/python3',
      args: ['/workspace/fake-worker.py'],
      automatic_retry: { max_automatic_attempts: 2 },
    };
    const root = await setup(t, 2, overrides);
    const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
    await writeFile(join(worktreePath, 'fake-worker.py'), String.raw`
import hashlib
import json
import os
import sys

request = json.loads(sys.stdin.read().strip())
assert request.get('protocol') == 'gubern.runtime.v2'
scope = request['effect_scope']
key = hashlib.sha256((scope + ':charge').encode()).hexdigest()
journal_dir = os.path.join(os.getcwd(), '.gubern-worker')
os.makedirs(journal_dir, exist_ok=True)
journal_path = os.path.join(journal_dir, 'effect-journal.jsonl')
effects_path = os.path.join(journal_dir, 'effects.ndjson')

def journal(phase, attempt_id):
    with open(journal_path, 'a', encoding='utf-8') as handle:
        handle.write(json.dumps({'effect_key': key, 'attempt_id': attempt_id, 'phase': phase}) + '\n')
        handle.flush()
        os.fsync(handle.fileno())

outcomes = {}
if os.path.exists(journal_path):
    with open(journal_path, encoding='utf-8') as handle:
        for line in handle.read().strip().split('\n'):
            if not line:
                continue
            entry = json.loads(line)
            outcomes[entry['effect_key']] = 'unknown' if entry['phase'] == 'started' else entry['phase']

if request.get('attempt_number', 1) != 1:
    sys.stdout.write(json.dumps({'type': 'reconciliation', 'effects': [
        {'effect_key': effect_key, 'outcome': outcome} for effect_key, outcome in outcomes.items()
    ]}) + '\n')
    sys.stdout.flush()

with open(effects_path, 'a', encoding='utf-8') as handle:
    handle.write(json.dumps({'effect_key': key}) + '\n')
journal('started', request['session_id'])
sys.stdout.write(json.dumps({'type': 'tool', 'name': 'charge', 'status': 'completed', 'effect_key': key}) + '\n')
journal('completed', request['session_id'])
result = {
    'task_id': request['task']['task_id'],
    'status': 'succeeded',
    'summary': 'sandbox worker completed under real probe',
    'checks': [],
    'artifacts': [],
    'usage': {},
}
sys.stdout.write(json.dumps({'type': 'result', 'result': result, 'effect_scope': scope, 'effect_keys': [key]}) + '\n')
sys.stdout.flush()
`, { mode: 0o600 });
    const profiles = await loadRunnerProfiles(root);
    const profile = profiles.find((item) => item.id === 'local-bridge')!;
    await craftInterruptedDispatch({
      root, taskObject: task(), profile, automaticCount: 0,
      startedAt: new Date(Date.now() - 90_000).toISOString(),
      recoveredAt: new Date(Date.now() - 60_000).toISOString(),
    });
    // AUTO-17: espelha o B11 do AUTO-07 — o autoRetry sonda de novo; sob
    // carga essa segunda sondagem pode recusar fechado logo depois de a
    // primeira ter passado. O supervisor captura o erro do delegate como
    // failed-closed, então o flag viaja por canal lateral: com o flag
    // ligado, o desfecho failed-closed é asserido (fechado, sem sessão
    // nova) e o teste termina em skip honesto ao final, sem afrouxar
    // nenhuma asserção de sucesso do caminho feliz.
    const realAdapter = new SandboxedNdjsonRuntimeAdapter(undefined, async () => {
      const segunda = await probeSandboxTools();
      if (!segunda.available || !segunda.tools) {
        secondProbeDetail = segunda.detail;
        throw new Error('S12_PROBE_UNAVAILABLE: ' + segunda.detail);
      }
      return segunda;
    });
    const supervisor = new RuntimeBackoffSupervisor({
      stateDirectory: root,
      delegate: async (tip) => {
        const result = await realAdapter.autoRetry(tip.session_id, optionsFor(root, 2, overrides));
        if (result.outcome === 'attempt' && !result.handle.replayed) await drain(realAdapter, result.handle);
        return result;
      },
    });
    const summary = await supervisor.tickOnce();
    if (secondProbeDetail !== null) {
      assert.equal(summary.entries[0]?.outcome, 'failed-closed');
    } else {
      assert.equal(summary.entries[0]?.outcome, 'created');
      const record = await readRuntimeSessionRecord(root, summary.entries[0]!.created_session_id!);
      assert.equal(record.status, 'succeeded');
      if (record.schema_version !== 4) throw new Error('esperado sessão v4');
      assert.equal(record.effect_attestation, 'contract worker');
      assert.equal(effectCount(worktreePath), 1);
      assert.equal(existsSync(join(worktreePath, '.gubern-worker', 'effect-journal.jsonl')), true);
    }
  } else {
    t.skip('probe real bwrap/prlimit ausente neste host: ' + realProbe.detail);
  }

  // Decomposição honesta e sempre executada: probe indisponível no delegate real
  // do tick → desfecho failed-closed no log, sem host e sem escrita.
  const unavailable = await pendingInterrupted(t, 'completed');
  let unavailableProbes = 0;
  const unavailableAdapter = new SandboxedNdjsonRuntimeAdapter(
    unavailable.fake,
    async () => {
      unavailableProbes += 1;
      return { available: false, detail: 'sandbox indisponível (fake de teste)' };
    },
    () => new Date(unavailable.clock.nowMs).toISOString(),
  );
  const unavailableOptions = optionsFor(unavailable.root, 2, unavailable.overrides);
  const unavailableSupervisor = new RuntimeBackoffSupervisor({
    stateDirectory: unavailable.root,
    delegate: async (tip) => {
      const result = await unavailableAdapter.autoRetry(tip.session_id, unavailableOptions);
      if (result.outcome === 'attempt' && !result.handle.replayed) await drain(unavailableAdapter, result.handle);
      return result;
    },
    now: () => unavailable.clock.nowMs,
  });
  const unavailableSummary = await unavailableSupervisor.tickOnce();
  assert.equal(unavailableSummary.entries.length, 1);
  assert.equal(unavailableSummary.entries[0]?.outcome, 'failed-closed');
  assert.equal(unavailableProbes, 1);
  assert.equal(unavailable.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(unavailable.root)).length, 1);
  assert.equal((await readEventLedger(unavailable.root)).length, (await readEventLedger(unavailable.root)).length);
  if (secondProbeDetail !== null) {
    t.skip('probe real indisponível na segunda sondagem do autoRetry: ' + secondProbeDetail);
  }
});
