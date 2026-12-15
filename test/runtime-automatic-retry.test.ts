import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SandboxedNdjsonRuntimeAdapter,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  type RuntimeAgentTask,
  type RuntimeEvent,
  type RuntimeExecutionHost,
  type RuntimeExecutionOptions,
  type RuntimeRetryOptions,
  type RuntimeSessionHandle,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import {
  GUBERN_RUNTIME_PROTOCOL,
  createRuntimeAttemptId,
  createRuntimeDispatchIdentity,
  createRuntimeEffectScope,
  saveRuntimeSessionRecord,
  type RuntimeSessionRecordV4,
  type RuntimeSessionRecordV4Retry,
} from '../src/runtime-session.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import { runnerCommandFingerprint, type RunnerProfile, type RunnerResult } from '../src/sandbox-runner.js';

const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const PLAN_REVISION = '2026-12-14T12:00:00.000Z';

function task(): RuntimeAgentTask {
  return {
    task_id: TASK_ID,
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
  version: 1 | 2,
  overrides: Partial<RunnerProfile> = {},
): RuntimeStartOptions {
  return {
    state_directory: root,
    worktree_path: join(root, 'worktrees', 'firmvs', TASK_ID),
    profile: profileFor(version, overrides),
    task: task(),
    plan_revision: PLAN_REVISION,
  };
}

function retryOptionsFor(root: string, version: 1 | 2, overrides: Partial<RunnerProfile> = {}): RuntimeRetryOptions {
  return {
    ...optionsFor(root, version, overrides),
    confirm_process_stopped: 'yes',
    confirm_unknown_effects: 'yes',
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
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-auto-retry-'));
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

/** Worker fake contratual (docs/39 §4.3), mesma disciplina do fake de runtime-effect-identity. */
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
  readonly baseBytesAfterRecovery: string;
  readonly effectsBefore: number;
  readonly clock: { nowMs: number };
  readonly overrides: Partial<RunnerProfile>;
  readonly probeCalls: () => number;
}

async function interruptedPending(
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
  assert.equal(recovered.schema_version, 4);
  assert.equal(recovered.status, 'interrupted');
  assert.equal(recovered.recovered_at !== undefined, true);
  const baseBytesAfterRecovery = await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8');
  fake.releaseAttempt1();
  await drain(adapter, handle);
  const afterLateFinish = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(afterLateFinish.status, 'interrupted');
  const recoveredAt = recovered.recovered_at!;
  clock.nowMs = Date.parse(recoveredAt) + 31_000;
  return {
    root, worktreePath, fake, adapter, handle, recoveredAt, baseBytesAfterRecovery,
    effectsBefore: effectCount(worktreePath), clock, overrides, probeCalls: () => probes,
  };
}

async function autoAttempt(ctx: PendingContext) {
  const result = await ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.overrides));
  assert.equal(result.outcome, 'attempt');
  if (result.outcome !== 'attempt') throw new Error('esperado outcome attempt');
  await drain(ctx.adapter, result.handle);
  const record = await readRuntimeSessionRecord(ctx.root, result.handle.session_id);
  return { result, record };
}

test('A1: retry automático feliz cria exatamente uma tentativa v4 automática com o mesmo request', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedPending(t, 'completed');
  const probesBefore = ctx.probeCalls();
  const { result, record } = await autoAttempt(ctx);
  assert.equal(result.handle.replayed, false);
  assert.equal(record.schema_version, 4);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4 automático');
  assert.equal(record.attempt_number, 2);
  assert.equal(record.retry_trigger, 'automatic');
  assert.equal(record.automatic_attempt_number, 1);
  assert.equal(record.automatic_retry_budget, 2);
  assert.equal(record.status, 'succeeded');
  assert.equal(record.effect_attestation, 'contract worker');
  assert.equal(record.reconciliation_summary?.completed_count, 1);
  assert.equal(record.reconciliation_summary?.unknown_count, 0);
  const base = await readRuntimeSessionRecord(ctx.root, ctx.handle.session_id);
  if (base.schema_version !== 4) throw new Error('esperado sessão base v4');
  assert.equal(record.dispatch_id, base.dispatch_id);
  assert.equal(record.request_sha256, base.request_sha256);
  assert.equal(record.effect_scope, base.effect_scope);
  assert.equal(ctx.fake.calls, 2);
  assert.equal(ctx.probeCalls(), probesBefore + 1);
  assert.equal(effectCount(ctx.worktreePath), ctx.effectsBefore);
  assert.equal(await readFile(join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json'), 'utf8'), ctx.baseBytesAfterRecovery);
  const ledger = await readEventLedger(ctx.root);
  for (const type of ['task.runtime.session.started', 'task.runtime.session.finished', 'task.runtime.session.reconciled']) {
    const entry: (typeof ledger)[number] | undefined = ledger.find((item) => item.event.event_type === type
      && String(item.event.payload.session_id) === record.session_id);
    assert.equal(entry?.event.payload.retry_trigger, 'automatic', type);
    assert.equal(entry?.event.payload.automatic_attempt_number, 1, type);
    assert.equal(entry?.event.payload.automatic_retry_budget, 2, type);
  }
});

test('A2: invocação antes do backoff é informativa e não escreve, sonda nem chama o host', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedPending(t, 'completed');
  ctx.clock.nowMs = Date.parse(ctx.recoveredAt) + 10_000;
  const ledgerBefore = (await readEventLedger(ctx.root)).length;
  const probesBefore = ctx.probeCalls();
  const result = await ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.overrides));
  assert.equal(result.outcome, 'not-due');
  if (result.outcome !== 'not-due') throw new Error('esperado not-due');
  assert.equal(result.delay_seconds, 30);
  assert.equal(result.automatic_attempt_number, 1);
  assert.equal(result.max_automatic_attempts, 2);
  assert.equal(result.due_at, new Date(Date.parse(ctx.recoveredAt) + 30_000).toISOString());
  assert.equal(ctx.fake.calls, 1);
  assert.equal(ctx.probeCalls(), probesBefore);
  assert.equal((await listRuntimeSessionRecords(ctx.root)).length, 1);
  assert.equal((await readEventLedger(ctx.root)).length, ledgerBefore);
  assert.equal(existsSync(join(ctx.root, 'runner-locks', 'firmvs-' + TASK_ID + '.lock')), false);
});

class CountingHost implements RuntimeExecutionHost {
  calls = 0;
  async execute(_options: RuntimeExecutionOptions, _requestLine: string, _signal: AbortSignal, _onStdout: (chunk: Buffer) => void): Promise<RunnerResult> {
    this.calls += 1;
    return runnerResult();
  }
}

async function craftedChain(
  t: test.TestContext,
  kinds: readonly ('automatic' | 'manual')[],
): Promise<{ root: string; tipId: string; adapter: SandboxedNdjsonRuntimeAdapter; host: CountingHost; overrides: Partial<RunnerProfile> }> {
  const overrides: Partial<RunnerProfile> = { automatic_retry: { max_automatic_attempts: 2 } };
  const root = await setup(t, 2, overrides);
  const profile = profileFor(2, overrides);
  const identity = createRuntimeDispatchIdentity({ task: task(), plan_revision: PLAN_REVISION, profile });
  const scope = createRuntimeEffectScope({ dispatch_id: identity.dispatch_id, request_sha256: identity.request_sha256 });
  const at = (minutes: number): string => new Date(Date.parse('2026-12-14T12:00:00.000Z') + minutes * 60_000).toISOString();
  const baseId = randomUUID();
  const base: RuntimeSessionRecordV4 = {
    schema_version: 4, protocol: GUBERN_RUNTIME_PROTOCOL, protocol_version: 2,
    session_id: baseId, task_id: TASK_ID, workspace_id: 'firmvs', profile_id: profile.id,
    command_sha256: runnerCommandFingerprint(profile), dispatch_id: identity.dispatch_id,
    request_sha256: identity.request_sha256, limits: identity.limits, effect_scope: scope,
    effect_attestation: 'none', status: 'interrupted', started_at: at(0),
    recovered_at: at(1), recovery_reason: 'operator_confirmed_process_stopped',
  };
  await saveRuntimeSessionRecord(root, base);
  let previousId = baseId;
  let automaticOrdinal = 0;
  for (const [index, kind] of kinds.entries()) {
    const attemptId = randomUUID();
    automaticOrdinal = kind === 'automatic' ? automaticOrdinal + 1 : automaticOrdinal;
    const record: RuntimeSessionRecordV4Retry = {
      schema_version: 4, protocol: GUBERN_RUNTIME_PROTOCOL, protocol_version: 2,
      session_id: attemptId, task_id: TASK_ID, workspace_id: 'firmvs', profile_id: profile.id,
      command_sha256: runnerCommandFingerprint(profile), dispatch_id: identity.dispatch_id,
      request_sha256: identity.request_sha256, limits: identity.limits, effect_scope: scope,
      effect_attestation: 'none', status: 'interrupted', started_at: at(2 + index * 10),
      recovered_at: at(3 + index * 10), recovery_reason: 'operator_confirmed_process_stopped',
      attempt_id: createRuntimeAttemptId({
        dispatch_id: identity.dispatch_id, retry_of_session_id: previousId, request_sha256: identity.request_sha256,
      }),
      attempt_number: index + 2,
      retry_of_session_id: previousId,
      ...(kind === 'automatic'
        ? {
          retry_trigger: 'automatic' as const,
          automatic_attempt_number: automaticOrdinal,
          automatic_retry_budget: 2,
        }
        : {}),
    };
    previousId = attemptId;
    await saveRuntimeSessionRecord(root, record);
  }
  const records = await listRuntimeSessionRecords(root);
  assert.equal(records.length, kinds.length + 1);
  const clock = { nowMs: Date.parse(at(3 + kinds.length * 10)) + 3_600_000 };
  const host = new CountingHost();
  let probes = 0;
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => {
    probes += 1;
    return { available: true, tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' }, detail: 'fake sandbox' };
  }, () => new Date(clock.nowMs).toISOString());
  void probes;
  return { root, tipId: previousId, adapter, host, overrides };
}

test('A3: orçamento derivado esgota fail-closed e tentativa manual interposta não o restaura; política inválida no registry falha fechado', { timeout: 30_000 }, async (t) => {
  const crafted = await craftedChain(t, ['automatic', 'automatic', 'manual']);
  const result = await crafted.adapter.autoRetry(crafted.tipId, optionsFor(crafted.root, 2, crafted.overrides));
  assert.equal(result.outcome, 'exhausted');
  if (result.outcome !== 'exhausted') throw new Error('esperado exhausted');
  assert.equal(result.automatic_attempts, 2);
  assert.equal(result.max_automatic_attempts, 2);
  assert.equal(result.previous.session_id, crafted.tipId);
  assert.equal(crafted.host.calls, 0);
  assert.equal((await listRuntimeSessionRecords(crafted.root)).length, 4);

  const ctx = await interruptedPending(t, 'completed');
  await rm(join(ctx.root, 'runner-profiles.yaml'));
  await writeProfileFile(ctx.root, 2, { automatic_retry: { max_automatic_attempts: 9 } });
  await assert.rejects(
    ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.overrides)),
    /Política de retry automático inválida no perfil runner 0\./,
  );
  assert.equal(ctx.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(ctx.root)).length, 1);
});

test('A4: replay da tentativa automática e concorrência produzem no máximo uma sessão/spawn', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedPending(t, 'completed');
  const first = await autoAttempt(ctx);
  const callsAfter = ctx.fake.calls;
  const replay = await ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.overrides));
  assert.equal(replay.outcome, 'attempt');
  if (replay.outcome !== 'attempt') throw new Error('esperado replay attempt');
  assert.equal(replay.handle.replayed, true);
  assert.equal(replay.handle.session_id, first.record.session_id);
  assert.equal(ctx.fake.calls, callsAfter);
  assert.equal((await listRuntimeSessionRecords(ctx.root)).length, 2);

  const raced = await interruptedPending(t, 'completed');
  const settled = await Promise.allSettled([
    raced.adapter.autoRetry(raced.handle.session_id, optionsFor(raced.root, 2, raced.overrides)),
    raced.adapter.autoRetry(raced.handle.session_id, optionsFor(raced.root, 2, raced.overrides)),
  ]);
  const fulfilled = settled.filter((item) => item.status === 'fulfilled');
  const rejected = settled.filter((item) => item.status === 'rejected');
  assert.equal(fulfilled.length >= 1, true);
  // No máximo um spawn: o perdedor observa a tentativa criada (replay) ou o erro de lock/trabalho ativo.
  assert.equal(rejected.length === 0 || /execução runner|lock/.test(String(rejected[0]?.reason?.message ?? '')), true);
  const attempts = fulfilled.map((item) => item.value).filter((value) => value.outcome === 'attempt');
  assert.equal(attempts.length >= 1, true);
  const created = attempts.find((value) => value.outcome === 'attempt' && !value.handle.replayed);
  assert.ok(created);
  await drain(raced.adapter, created.handle);
  assert.equal(raced.fake.calls, 2);
  assert.equal((await listRuntimeSessionRecords(raced.root)).length, 2);
});

test('A5: perfil v1 e perfil v2 sem bloco de política nunca criam tentativa automática', { timeout: 30_000 }, async (t) => {
  const noPolicy = await interruptedPending(t, 'completed', false);
  await assert.rejects(
    noPolicy.adapter.autoRetry(noPolicy.handle.session_id, optionsFor(noPolicy.root, 2, {})),
    /desabilitado para este perfil/,
  );
  assert.equal(noPolicy.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(noPolicy.root)).length, 1);

  const root = await setup(t, 1);
  let probes = 0;
  let releaseFn: () => void = () => undefined;
  let signalFn: () => void = () => undefined;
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
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, async () => {
    probes += 1;
    return { available: true, tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' }, detail: 'fake sandbox' };
  });
  const handle = await adapter.start(optionsFor(root, 1));
  await started;
  await recoverRuntimeSession(root, handle.session_id, 'yes');
  releaseFn();
  await drain(adapter, handle);
  assert.equal(probes, 1);
  await assert.rejects(
    adapter.autoRetry(handle.session_id, optionsFor(root, 1)),
    /gubern\.runtime\.v2/,
  );
  assert.equal(probes, 1);
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
});

test('A6: reconciliação unknown aborta a tentativa automática antes de efeitos, com resumo e ponta terminal', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedPending(t, 'unknown');
  const { record } = await autoAttempt(ctx);
  assert.equal(record.status, 'protocol_error');
  assert.equal(record.schema_version === 4 && 'retry_trigger' in record && record.retry_trigger, 'automatic');
  if (record.schema_version !== 4 || !('reconciliation_summary' in record)) throw new Error('esperado summary');
  assert.equal(record.reconciliation_summary?.unknown_count, 1);
  assert.equal(record.reconciliation_summary?.completed_count, 0);
  assert.equal(record.effect_attestation, 'none');
  assert.equal(effectCount(ctx.worktreePath), ctx.effectsBefore);
  assert.equal(ctx.fake.calls, 2);
  const ledger = await readEventLedger(ctx.root);
  assert.equal(ledger.filter((entry) => entry.event.event_type === 'task.runtime.session.reconciled'
    && entry.event.payload.reconciled_unknown_count === 1).length, 1);
  await assert.rejects(
    ctx.adapter.retry(record.session_id, retryOptionsFor(ctx.root, 2, ctx.overrides)),
    /terminal conhecido/,
  );
  assert.equal(ctx.fake.calls, 2);
});

test('A7: efeito failed conhecido é reexecutado exatamente uma vez sob a mesma chave; completed não repete', { timeout: 30_000 }, async (t) => {
  const failed = await interruptedPending(t, 'failed');
  const { record } = await autoAttempt(failed);
  assert.equal(record.status, 'succeeded');
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4 automático');
  assert.equal(record.reconciliation_summary?.failed_count, 1);
  assert.equal(effectCount(failed.worktreePath), failed.effectsBefore + 1);

  const completed = await interruptedPending(t, 'completed');
  await autoAttempt(completed);
  assert.equal(effectCount(completed.worktreePath), completed.effectsBefore);
});

test('A8: fingerprint divergente, lock residual e ledger inválido abortam sem escrita/host nem remoção de lock', { timeout: 30_000 }, async (t) => {
  const diverged = await interruptedPending(t, 'completed');
  const wrongTask = { ...task(), objective: 'A different objective changes the fingerprint' };
  await assert.rejects(
    diverged.adapter.autoRetry(diverged.handle.session_id, {
      ...optionsFor(diverged.root, 2, diverged.overrides),
      task: wrongTask,
    }),
    /fingerprint do retry diverge/,
  );
  assert.equal(diverged.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(diverged.root)).length, 1);

  const locked = await interruptedPending(t, 'completed');
  const lockDir = join(locked.root, 'runtime-locks');
  await mkdir(lockDir, { recursive: true, mode: 0o700 });
  const lockPath = join(lockDir, locked.handle.session_id + '.lock');
  await writeFile(lockPath, JSON.stringify({
    schema_version: 1,
    operation_id: randomUUID(),
    session_id: locked.handle.session_id,
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    operation: 'finish',
    started_at: locked.recoveredAt,
  }) + '\n', { mode: 0o600 });
  await assert.rejects(
    locked.adapter.autoRetry(locked.handle.session_id, optionsFor(locked.root, 2, locked.overrides)),
    /lock de mutação residual/,
  );
  assert.equal(existsSync(lockPath), true);
  assert.equal(locked.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(locked.root)).length, 1);

  const corrupt = await interruptedPending(t, 'completed');
  appendFileSync(join(corrupt.root, 'events', 'ledger.ndjson'), 'not-json\n', 'utf8');
  await assert.rejects(
    corrupt.adapter.autoRetry(corrupt.handle.session_id, optionsFor(corrupt.root, 2, corrupt.overrides)),
  );
  assert.equal(corrupt.fake.calls, 1);
  assert.equal((await listRuntimeSessionRecords(corrupt.root)).length, 1);
});

test('A9: ponta não interrupted (sem recover) é inelegível mesmo com relógio futuro', { timeout: 30_000 }, async (t) => {
  const overrides: Partial<RunnerProfile> = { automatic_retry: { max_automatic_attempts: 2 } };
  const root = await setup(t, 2, overrides);
  const fake = new ContractualFakeHost('completed');
  const clock = { nowMs: Date.parse('2026-12-14T12:00:00.000Z') };
  const adapter = new SandboxedNdjsonRuntimeAdapter(fake, async () => ({
    available: true, tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' }, detail: 'fake sandbox',
  }), () => new Date(clock.nowMs).toISOString());
  const handle = await adapter.start(optionsFor(root, 2, overrides));
  await fake.attempt1Started;
  clock.nowMs = Date.parse('2027-01-01T00:00:00.000Z');
  await assert.rejects(
    adapter.autoRetry(handle.session_id, optionsFor(root, 2, overrides)),
    /runtime recover/,
  );
  assert.equal(fake.calls, 1);
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  fake.releaseAttempt1();
  await drain(adapter, handle);
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'interrupted');
});

test('A10: ledger rejeita divergência de payload automático, registros/ledger sem conteúdo proibido e schema declara o trio', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedPending(t, 'completed');
  const { record } = await autoAttempt(ctx);
  const ledgerBefore = await readEventLedger(ctx.root);
  const started = ledgerBefore.find((entry) => entry.event.idempotency_key === 'runtime:v4:start:' + record.session_id);
  assert.ok(started);
  await assert.rejects(
    appendLedgerEvent(ctx.root, {
      event_type: 'task.runtime.session.started',
      workspace_id: 'firmvs',
      correlation_id: TASK_ID,
      idempotency_key: 'runtime:v4:start:' + record.session_id,
      occurred_at: record.started_at,
      payload: { ...started.event.payload, automatic_attempt_number: 99 },
    }),
    /Idempotency key já utilizada/,
  );
  assert.equal((await readEventLedger(ctx.root)).length, ledgerBefore.length);

  const sessionsRaw = await readFile(join(ctx.root, 'runtime-sessions', record.session_id + '.json'), 'utf8');
  const ledgerRaw = await readFile(join(ctx.root, 'events', 'ledger.ndjson'), 'utf8');
  for (const raw of [sessionsRaw, ledgerRaw]) {
    assert.equal(raw.includes(ctx.root), false);
    assert.equal(raw.includes('Implemented and validated.'), false);
    assert.equal(raw.includes('Exercise automatic retry budget and backoff'), false);
  }

  const schema = JSON.parse(await readFile(join(process.cwd(), 'contracts', 'runtime-session.schema.json'), 'utf8')) as {
    $defs: Record<string, { properties?: Record<string, { const?: string }>; allOf?: Array<{ then?: { required?: string[] } }> }>;
  };
  const v4Retry = schema.$defs.sessionV4Retry;
  assert.equal(v4Retry?.properties?.retry_trigger?.const, 'automatic');
  assert.equal(
    v4Retry?.allOf?.some((clause) => clause.then?.required?.includes('automatic_attempt_number') === true),
    true,
  );

  // Trio inconsistente é rejeitado pelo validador estrito da sessão.
  const tampered = JSON.parse(sessionsRaw) as Record<string, unknown>;
  tampered.automatic_attempt_number = 99;
  await assert.rejects(saveRuntimeSessionRecord(ctx.root, tampered as never), /Origem automática inválida/);
});
