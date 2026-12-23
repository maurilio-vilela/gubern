import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
  type RuntimeRetryOptions,
  type RuntimeSessionHandle,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import { createRuntimeEffectScope, saveRuntimeSessionRecord } from '../src/runtime-session.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import { probeSandboxTools, type RunnerResult } from '../src/sandbox-runner.js';

const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const PLAN_REVISION = '2026-12-14T12:00:00.000Z';

function task(): RuntimeAgentTask {
  return {
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    objective: 'Exercise durable worker effect identity',
    constraints: ['Keep tenant scoping server-side'],
    context_refs: ['AGENTS.md'],
    acceptance_criteria: ['No completed effect is repeated after interruption'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
  };
}

function profileFor(version: 1 | 2, overrides: Partial<RuntimeStartOptions['profile']> = {}): RuntimeStartOptions['profile'] {
  return {
    id: 'local-bridge', executable: '/usr/bin/true', args: ['--version'],
    ...(version === 2 ? { protocol_version: 2 as const } : {}),
    timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048,
    process_limit: 64, file_size_mb: 512, max_output_bytes: 262144,
    ...overrides,
  };
}

function optionsFor(root: string, version: 1 | 2, profileOverrides: Partial<RuntimeStartOptions['profile']> = {}): RuntimeStartOptions {
  return {
    state_directory: root,
    worktree_path: join(root, 'worktrees', 'firmvs', TASK_ID),
    profile: profileFor(version, profileOverrides),
    task: task(),
    plan_revision: PLAN_REVISION,
  };
}

function retryOptionsFor(
  root: string,
  version: 1 | 2,
  profileOverrides: Partial<RuntimeStartOptions['profile']> = {},
): RuntimeRetryOptions {
  return {
    ...optionsFor(root, version, profileOverrides),
    confirm_process_stopped: 'yes',
    confirm_unknown_effects: 'yes',
  };
}

async function writeProfileFile(root: string, version: 1 | 2, overrides: Partial<RuntimeStartOptions['profile']> = {}): Promise<void> {
  const profile = profileFor(version, overrides);
  const args = JSON.stringify(profile.args);
  await writeFile(join(root, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:', '  - id: local-bridge', `    executable: ${profile.executable}`,
    `    args: ${args}`,
    ...(version === 2 ? ['    protocol_version: 2'] : []),
    `    timeout_seconds: ${profile.timeout_seconds}`, `    cpu_seconds: ${profile.cpu_seconds}`,
    `    memory_mb: ${profile.memory_mb}`, `    process_limit: ${profile.process_limit}`,
    `    file_size_mb: ${profile.file_size_mb}`, `    max_output_bytes: ${profile.max_output_bytes}`, '',
  ].join('\n'), { mode: 0o600 });
}

async function setup(t: test.TestContext, version: 1 | 2 = 2, profileOverrides: Partial<RuntimeStartOptions['profile']> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-effect-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktree = join(root, 'worktrees', 'firmvs', TASK_ID);
  await mkdir(worktree, { recursive: true, mode: 0o700 });
  await mkdir(join(root, 'worktree-metadata'), { mode: 0o700 });
  await writeFile(join(root, 'worktree-metadata', 'firmvs-' + TASK_ID + '.json'), JSON.stringify({
    workspace_id: 'firmvs', task_id: TASK_ID, repository_root: root, worktree_path: worktree,
    branch: 'gubern/firmvs/' + TASK_ID, base_branch: 'main', base_commit: 'a'.repeat(40),
    created_at: '2026-12-14T11:00:00.000Z',
  }), { mode: 0o600 });
  await writeProfileFile(root, version, profileOverrides);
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

function agentResult() {
  return {
    task_id: TASK_ID, status: 'succeeded', summary: 'Implemented and validated.',
    checks: [], artifacts: [], usage: { input_tokens: 12, output_tokens: 3 },
  };
}

function resultFrameV1() {
  return { type: 'result', result: agentResult() };
}

function resultFrameV2(scope: string, keys: readonly string[]) {
  return { type: 'result', result: agentResult(), effect_scope: scope, effect_keys: [...keys] };
}

async function drain(adapter: SandboxedNdjsonRuntimeAdapter, handle: RuntimeSessionHandle): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  return events;
}

function effectKeyFor(scope: string, operation: string): string {
  return createHash('sha256').update(scope + ':' + operation, 'utf8').digest('hex');
}

type EffectOutcome = 'completed' | 'failed' | 'unknown';
type Attempt1Mode = 'completed' | 'failed' | 'unknown';

/**
 * Worker fake contratual (docs/39 §4.3): journal metadata-only ANTES do efeito,
 * desfecho depois; na retry lê o journal, reconcilia como primeiro frame e
 * nunca reexecuta completed/unknown (failed pode reexecutar uma vez).
 */
class ContractualFakeHost implements RuntimeExecutionHost {
  calls = 0;
  readonly requests: Array<Record<string, unknown>> = [];
  readonly attempt1Started: Promise<void>;
  private signalAttempt1: () => void = () => undefined;
  private releaseAttempt1Fn: () => void = () => undefined;
  private readonly attempt1Release: Promise<void>;

  constructor(
    private readonly mode: Attempt1Mode,
    private readonly badRetry: 'none' | 'reexec-completed' | 'reexec-unknown' = 'none',
  ) {
    this.attempt1Started = new Promise<void>((resolve) => { this.signalAttempt1 = resolve; });
    this.attempt1Release = new Promise<void>((resolve) => { this.releaseAttempt1Fn = resolve; });
  }

  releaseAttempt1(): void {
    this.releaseAttempt1Fn();
  }

  async execute(options: RuntimeStartOptions & { readonly sandbox_tools?: unknown }, requestLine: string, _signal: AbortSignal, onStdout: (chunk: Buffer) => void): Promise<RunnerResult> {
    this.calls += 1;
    const request = JSON.parse(requestLine) as Record<string, unknown>;
    this.requests.push(request);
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
    const outcomes = new Map<string, EffectOutcome>();
    if (existsSync(journalPath)) {
      for (const line of readFileSync(journalPath, 'utf8').trim().split('\n').filter(Boolean)) {
        const entry = JSON.parse(line) as { effect_key: string; phase: string };
        outcomes.set(entry.effect_key, entry.phase === 'started' ? 'unknown' : entry.phase as EffectOutcome);
      }
    }
    const effects = [...outcomes.entries()].map(([effect_key, outcome]) => ({ effect_key, outcome }));
    emit({ type: 'reconciliation', effects });
    const resultKeys: string[] = [];
    for (const effect of effects) {
      if (effect.outcome === 'completed') {
        resultKeys.push(effect.effect_key);
        if (this.badRetry === 'reexec-completed' && effect.effect_key === key) {
          countEffect();
          emit({ type: 'tool', name: 'charge', status: 'completed', effect_key: key });
        }
      } else if (effect.outcome === 'failed') {
        countEffect();
        appendJournal('started', String(request.attempt_id));
        emit({ type: 'tool', name: 'charge', status: 'completed', effect_key: key });
        appendJournal('completed', String(request.attempt_id));
        resultKeys.push(effect.effect_key);
      } else if (this.badRetry === 'reexec-unknown' && effect.effect_key === key) {
        countEffect();
        emit({ type: 'tool', name: 'charge', status: 'completed', effect_key: key });
      }
    }
    emit(resultFrameV2(scope, resultKeys));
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
  readonly baseBytesAfterRecovery: string;
  readonly effectsBeforeRetry: number;
}

/** Tentativa 1 v2 pendente após o efeito; recover explícito -> interrupted (fencing do término tardio incluso). */
async function interruptedByPending(t: test.TestContext, mode: Attempt1Mode, badRetry: 'none' | 'reexec-completed' | 'reexec-unknown' = 'none'): Promise<PendingContext> {
  const root = await setup(t, 2);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const fake = new ContractualFakeHost(mode, badRetry);
  const adapter = new SandboxedNdjsonRuntimeAdapter(fake, availableProbe);
  const handle = await adapter.start(optionsFor(root, 2));
  await fake.attempt1Started;
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  assert.equal(recovered.schema_version, 4);
  assert.equal(recovered.status, 'interrupted');
  const baseBytesAfterRecovery = await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8');
  fake.releaseAttempt1();
  await drain(adapter, handle);
  const afterLateFinish = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(afterLateFinish.status, 'interrupted');
  return {
    root, worktreePath, fake, adapter, handle, baseBytesAfterRecovery,
    effectsBeforeRetry: effectCount(worktreePath),
  };
}

async function retryPending(ctx: PendingContext): Promise<RuntimeSessionHandle> {
  const retryHandle = await ctx.adapter.retry(ctx.handle.session_id, retryOptionsFor(ctx.root, 2));
  await drain(ctx.adapter, retryHandle);
  return retryHandle;
}

/** v4 `starting` determinística pelo lock do ledger (padrão R3 com lock desconhecido estável da C9-20): o contendente falha fechado com o mesmo `LEDGER_LOCK_BUSY` após a graça de 250 ms, em vez de pagar o timeout cheio de 2 s do dono vivo — o caminho de dono vivo segue pinado no R3 e na suíte do event-ledger. Depois recover -> interrupted. */
async function makeInterruptedV4(root: string): Promise<{ readonly session_id: string; readonly path: string }> {
  await mkdir(join(root, 'events'), { recursive: true, mode: 0o700 });
  const ledgerLock = join(root, 'events', 'ledger.ndjson.lock');
  await writeFile(ledgerLock, 'unknown-writer\n', { mode: 0o600 });
  let calls = 0;
  const host: RuntimeExecutionHost = { async execute() { calls += 1; return runnerResult(); } };
  await assert.rejects(
    new SandboxedNdjsonRuntimeAdapter(host, availableProbe).start(optionsFor(root, 2)),
    /Event Ledger está sendo atualizado/,
  );
  assert.equal(calls, 0);
  const sessions = await listRuntimeSessionRecords(root);
  assert.equal(sessions.length, 1);
  const session = sessions[0]!;
  assert.equal(session.schema_version, 4);
  assert.equal(session.status, 'starting');
  await rm(ledgerLock);
  const recovered = await recoverRuntimeSession(root, session.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  return { session_id: session.session_id, path: join(root, 'runtime-sessions', session.session_id + '.json') };
}

class ScriptedHost implements RuntimeExecutionHost {
  calls = 0;
  readonly requests: Array<Record<string, unknown>> = [];

  constructor(private readonly framesFor: (request: Record<string, unknown>) => unknown[]) {}

  async execute(_options: unknown, requestLine: string, _signal: AbortSignal, onStdout: (chunk: Buffer) => void): Promise<RunnerResult> {
    this.calls += 1;
    const request = JSON.parse(requestLine) as Record<string, unknown>;
    this.requests.push(request);
    for (const frame of this.framesFor(request)) {
      onStdout(Buffer.from(JSON.stringify(frame) + '\n'));
    }
    return runnerResult();
  }
}

test('E1: vetor fixo de effect_scope é estável e canônico', () => {
  assert.equal(
    createRuntimeEffectScope({ dispatch_id: 'a'.repeat(64), request_sha256: 'b'.repeat(64) }),
    'aa3e2276150c49b01f735ee16d2be289e4dc70efbe3410826e7df04c54ac1d2e',
  );
});

test('E1: escopo divergente na cadeia invalida o retry sem escrita nem host', { timeout: 30_000 }, async (t) => {
  const root = await setup(t, 2);
  const interrupted = await makeInterruptedV4(root);
  const record = JSON.parse(await readFile(interrupted.path, 'utf8')) as Record<string, unknown>;
  record.effect_scope = '0'.repeat(64);
  await writeFile(interrupted.path, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  const host = new ScriptedHost(() => []);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  await assert.rejects(
    adapter.retry(interrupted.session_id, retryOptionsFor(root, 2)),
    /Cadeia de tentativas/,
  );
  assert.equal(host.calls, 0);
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
});

test('E2: request v2 entrega identidade do dispatch; perfil v1 mantém o wire exato', { timeout: 30_000 }, async (t) => {
  const rootV2 = await setup(t, 2);
  const hostV2 = new ScriptedHost((request) => {
    const scope = String(request.effect_scope);
    const key = effectKeyFor(scope, 'charge');
    return [
      { type: 'tool', name: 'charge', status: 'completed', effect_key: key },
      resultFrameV2(scope, [key]),
    ];
  });
  const adapterV2 = new SandboxedNdjsonRuntimeAdapter(hostV2, availableProbe);
  const handleV2 = await adapterV2.start(optionsFor(rootV2, 2));
  await drain(adapterV2, handleV2);
  const requestV2 = hostV2.requests[0]!;
  assert.equal(requestV2.protocol, 'gubern.runtime.v2');
  assert.equal(requestV2.dispatch_id, handleV2.dispatch_id);
  assert.equal(requestV2.attempt_number, 1);
  assert.equal(requestV2.effect_scope, createRuntimeEffectScope({
    dispatch_id: handleV2.dispatch_id, request_sha256: handleV2.request_sha256,
  }));
  assert.equal(Object.hasOwn(requestV2, 'attempt_id'), false);
  const recordV2 = await readRuntimeSessionRecord(rootV2, handleV2.session_id);
  assert.equal(recordV2.schema_version, 4);
  assert.equal(recordV2.status, 'succeeded');
  if (recordV2.schema_version !== 4) throw new Error('esperado v4');
  assert.equal(recordV2.protocol_version, 2);
  assert.equal(recordV2.effect_attestation, 'none');

  const rootV1 = await setup(t, 1);
  const hostV1 = new ScriptedHost(() => [resultFrameV1()]);
  const adapterV1 = new SandboxedNdjsonRuntimeAdapter(hostV1, availableProbe);
  const handleV1 = await adapterV1.start(optionsFor(rootV1, 1));
  await drain(adapterV1, handleV1);
  const requestV1 = hostV1.requests[0]!;
  assert.equal(requestV1.protocol, 'gubern.runtime.v1');
  assert.deepEqual(Object.keys(requestV1).sort(), ['protocol', 'session_id', 'task', 'type']);
  const recordV1 = await readRuntimeSessionRecord(rootV1, handleV1.session_id);
  assert.equal(recordV1.schema_version, 2);
});

test('E3: efeito completed reconciliado não é repetido após interrupted + retry', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'completed');
  assert.equal(ctx.effectsBeforeRetry, 1);
  const retryHandle = await retryPending(ctx);
  assert.equal(effectCount(ctx.worktreePath), 1);
  const record = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.effect_attestation, 'contract worker');
  assert.deepEqual(
    {
      completed: record.reconciliation_summary?.completed_count,
      failed: record.reconciliation_summary?.failed_count,
      unknown: record.reconciliation_summary?.unknown_count,
    },
    { completed: 1, failed: 0, unknown: 0 },
  );
  const journal = readFileSync(join(ctx.worktreePath, '.gubern-worker', 'effect-journal.jsonl'), 'utf8').trim().split('\n');
  assert.equal(journal.length, 2);
});

test('E4: efeito failed conhecido é reexecutado exatamente uma vez sob a mesma chave', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'failed');
  assert.equal(ctx.effectsBeforeRetry, 1);
  const retryHandle = await retryPending(ctx);
  assert.equal(effectCount(ctx.worktreePath), 2);
  const record = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.reconciliation_summary?.failed_count, 1);
  assert.equal(record.reconciliation_summary?.completed_count, 0);
  const keys = readFileSync(join(ctx.worktreePath, '.gubern-worker', 'effects.ndjson'), 'utf8')
    .trim().split('\n').map((line) => (JSON.parse(line) as { effect_key: string }).effect_key);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test('E5: efeito unknown bloqueia reexecução e o resumo auditado reflete a classe', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'unknown');
  assert.equal(ctx.effectsBeforeRetry, 1);
  const retryHandle = await retryPending(ctx);
  assert.equal(effectCount(ctx.worktreePath), 1);
  const record = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.reconciliation_summary?.unknown_count, 1);
  assert.equal(record.reconciliation_summary?.completed_count, 0);
});

test('E5/E6: reexecutar efeito unknown reconciliado é protocol_error com summary persistido', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'unknown', 'reexec-unknown');
  const retryHandle = await retryPending(ctx);
  const record = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  assert.equal(record.status, 'protocol_error');
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.effect_attestation, 'none');
  assert.equal(record.reconciliation_summary?.unknown_count, 1);
});

test('E6a: eco de effect_scope divergente no result v2 é protocol_error', { timeout: 30_000 }, async (t) => {
  const root = await setup(t, 2);
  const host = new ScriptedHost(() => [resultFrameV2('0'.repeat(64), [])]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(optionsFor(root, 2));
  await drain(adapter, handle);
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'protocol_error');
  assert.equal((await listRuntimeSessionRecords(root)).length, 1);
});

test('E6b: effect_key duplicada ou malformada na mesma sessão é protocol_error', { timeout: 30_000 }, async (t) => {
  for (const badKey of ['ab'.repeat(32), 'not-a-key']) {
    const root = await setup(t, 2);
    const host = new ScriptedHost((request) => [
      { type: 'tool', name: 'charge', status: 'completed', effect_key: badKey },
      ...(badKey === 'ab'.repeat(32)
        ? [{ type: 'tool', name: 'charge', status: 'completed', effect_key: badKey }]
        : []),
      resultFrameV2(String(request.effect_scope), []),
    ]);
    const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
    const handle = await adapter.start(optionsFor(root, 2));
    await drain(adapter, handle);
    assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'protocol_error');
  }
});

test('E6c: reconciliation em tentativa inicial ou tardia é protocol_error', { timeout: 30_000 }, async (t) => {
  const rootBase = await setup(t, 2);
  const hostBase = new ScriptedHost((request) => [
    { type: 'reconciliation', effects: [] },
    resultFrameV2(String(request.effect_scope), []),
  ]);
  const adapterBase = new SandboxedNdjsonRuntimeAdapter(hostBase, availableProbe);
  const handleBase = await adapterBase.start(optionsFor(rootBase, 2));
  await drain(adapterBase, handleBase);
  assert.equal((await readRuntimeSessionRecord(rootBase, handleBase.session_id)).status, 'protocol_error');

  const rootRetry = await setup(t, 2);
  const interrupted = await makeInterruptedV4(rootRetry);
  const hostRetry = new ScriptedHost((request) => [
    { type: 'status', status: 'running' },
    { type: 'reconciliation', effects: [] },
    resultFrameV2(String(request.effect_scope), []),
  ]);
  const adapterRetry = new SandboxedNdjsonRuntimeAdapter(hostRetry, availableProbe);
  const retryHandle = await adapterRetry.retry(interrupted.session_id, retryOptionsFor(rootRetry, 2));
  await drain(adapterRetry, retryHandle);
  assert.equal((await readRuntimeSessionRecord(rootRetry, retryHandle.session_id)).status, 'protocol_error');
  assert.equal((await listRuntimeSessionRecords(rootRetry)).length, 2);
});

test('E6d/E11: campo v2 em sessão v1 é protocol_error; leitores aceitam v1-v4 sem regravar', { timeout: 30_000 }, async (t) => {
  const root = await setup(t, 1);
  const host = new ScriptedHost(() => [
    { type: 'tool', name: 'charge', status: 'completed', effect_key: 'ab'.repeat(32) },
    resultFrameV1(),
  ]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(optionsFor(root, 1));
  await drain(adapter, handle);
  const record = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(record.schema_version, 2);
  assert.equal(record.status, 'protocol_error');
  const bytes = await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8');
  await listRuntimeSessionRecords(root);
  assert.equal(await readFile(join(root, 'runtime-sessions', handle.session_id + '.json'), 'utf8'), bytes);
});

test('E6e: reexecutar efeito completed reconciliado é protocol_error', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'completed', 'reexec-completed');
  const retryHandle = await retryPending(ctx);
  const record = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  assert.equal(record.status, 'protocol_error');
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.effect_attestation, 'none');
  assert.equal(record.reconciliation_summary?.completed_count, 1);
  assert.equal(await readFile(join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json'), 'utf8'), ctx.baseBytesAfterRecovery);
});

test('E7/E9: replay não gera sessão/host novo; ledger v4 rejeita divergência e repara reconciled', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'completed');
  const retryHandle = await retryPending(ctx);
  const record = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  const callsAfterRetry = ctx.fake.calls;
  const summaryBefore = record.reconciliation_summary;

  const replayHandle = await ctx.adapter.retry(ctx.handle.session_id, retryOptionsFor(ctx.root, 2));
  assert.equal(replayHandle.replayed, true);
  assert.equal(replayHandle.session_id, retryHandle.session_id);
  assert.equal(ctx.fake.calls, callsAfterRetry);
  assert.equal(effectCount(ctx.worktreePath), 1);

  await assert.rejects(
    appendLedgerEvent(ctx.root, {
      event_type: 'task.runtime.session.started',
      workspace_id: 'firmvs',
      correlation_id: TASK_ID,
      idempotency_key: 'runtime:v4:start:' + retryHandle.session_id,
      occurred_at: record.started_at,
      payload: { session_id: 'divergent-session', dispatch_id: record.dispatch_id },
    }),
    /Idempotency key já utilizada/,
  );

  await rm(join(ctx.root, 'events', 'ledger.ndjson'), { force: true });
  const freshHost = new ScriptedHost(() => []);
  const freshAdapter = new SandboxedNdjsonRuntimeAdapter(freshHost, availableProbe);
  const replayedStart = await freshAdapter.start(optionsFor(ctx.root, 2));
  assert.equal(replayedStart.replayed, true);
  assert.equal(replayedStart.session_id, retryHandle.session_id);
  assert.equal(freshHost.calls, 0);
  const repaired = await readEventLedger(ctx.root);
  assert.deepEqual(
    repaired.map((entry) => entry.event.idempotency_key).sort(),
    [
      'runtime:v4:finish:' + retryHandle.session_id,
      'runtime:v4:reconciled:' + retryHandle.session_id,
      'runtime:v4:start:' + retryHandle.session_id,
    ].sort(),
  );
  const reconciled = repaired.find((entry) => entry.event.event_type === 'task.runtime.session.reconciled')!;
  assert.equal(reconciled.event.payload.reconciled_completed_count, summaryBefore?.completed_count);
  assert.equal(reconciled.event.payload.reconciliation_sha256, summaryBefore?.reconciliation_sha256);
  assert.equal(reconciled.event.payload.effect_scope, record.effect_scope);
});

test('E8/E10/E11: fencing preserva interrupted; sessão/ledger sem paths de host; cadeia mista v4->v3 legível', { timeout: 30_000 }, async (t) => {
  const ctx = await interruptedByPending(t, 'completed');
  const retryHandle = await retryPending(ctx);
  assert.equal((await readRuntimeSessionRecord(ctx.root, ctx.handle.session_id)).status, 'interrupted');
  assert.equal(await readFile(join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json'), 'utf8'), ctx.baseBytesAfterRecovery);
  assert.equal(effectCount(ctx.worktreePath), 1);
  void retryHandle;

  const sessionsRaw = await readFile(join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json'), 'utf8')
    + await readFile(join(ctx.root, 'runtime-sessions', retryHandle.session_id + '.json'), 'utf8');
  const ledgerRaw = await readFile(join(ctx.root, 'events', 'ledger.ndjson'), 'utf8');
  for (const raw of [sessionsRaw, ledgerRaw]) {
    assert.equal(raw.includes(ctx.root), false);
    assert.equal(raw.includes('.gubern-worker'), false);
    assert.equal(raw.includes('charge'), false);
  }
  const retryRecord = await readRuntimeSessionRecord(ctx.root, retryHandle.session_id);
  if (retryRecord.schema_version !== 4 || !('reconciliation_summary' in retryRecord)) throw new Error('esperado summary');
  assert.deepEqual(Object.keys(retryRecord.reconciliation_summary ?? {}).sort(), [
    'completed_count', 'failed_count', 'reconciled_at', 'reconciliation_sha256', 'unknown_count',
  ].sort());

  // Cadeia mista: registry volta a v1 (mesmo perfil/id/args) e o retry nasce v3 legível.
  const rootMixed = await setup(t, 2);
  const interrupted = await makeInterruptedV4(rootMixed);
  const mixedBytes = await readFile(interrupted.path, 'utf8');
  await writeProfileFile(rootMixed, 1);
  const hostV1 = new ScriptedHost(() => [resultFrameV1()]);
  const adapterMixed = new SandboxedNdjsonRuntimeAdapter(hostV1, availableProbe);
  const mixedHandle = await adapterMixed.retry(interrupted.session_id, retryOptionsFor(rootMixed, 1));
  await drain(adapterMixed, mixedHandle);
  const mixedRecords = await listRuntimeSessionRecords(rootMixed);
  assert.deepEqual(mixedRecords.map((entry) => entry.schema_version).sort(), [3, 4]);
  assert.equal(await readFile(interrupted.path, 'utf8'), mixedBytes);
  assert.equal(hostV1.requests[0]?.protocol, 'gubern.runtime.v1');
  const tampered = JSON.parse(await readFile(join(rootMixed, 'runtime-sessions', mixedHandle.session_id + '.json'), 'utf8')) as Record<string, unknown>;
  delete tampered.attempt_id;
  await assert.rejects(
    saveRuntimeSessionRecord(rootMixed, tampered as never),
    /inválida/,
  );
});

test('E12: runtime run v2 pelo adapter com bwrap/prlimit reais do host', { timeout: 60_000 }, async (t) => {
  const probe = await probeSandboxTools();
  if (!probe.available || !probe.tools) {
    t.skip('probe real ausente neste host: ' + probe.detail);
    return;
  }
  const profileOverrides = { executable: '/usr/bin/python3', args: ['/workspace/fake-worker.py'] };
  const root = await setup(t, 2, profileOverrides);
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
with open(os.path.join(journal_dir, 'effect-journal.jsonl'), 'a', encoding='utf-8') as handle:
    handle.write(json.dumps({'effect_key': key, 'attempt_id': request['session_id'], 'phase': 'started'}) + '\n')
    handle.flush()
    os.fsync(handle.fileno())
with open(os.path.join(journal_dir, 'effects.ndjson'), 'a', encoding='utf-8') as handle:
    handle.write(json.dumps({'effect_key': key}) + '\n')
with open(os.path.join(journal_dir, 'effect-journal.jsonl'), 'a', encoding='utf-8') as handle:
    handle.write(json.dumps({'effect_key': key, 'attempt_id': request['session_id'], 'phase': 'completed'}) + '\n')
    handle.flush()
    os.fsync(handle.fileno())
result = {
    'task_id': request['task']['task_id'],
    'status': 'succeeded',
    'summary': 'sandbox fake completed',
    'checks': [],
    'artifacts': [],
    'usage': {},
}
sys.stdout.write(json.dumps({'type': 'tool', 'name': 'charge', 'status': 'completed', 'effect_key': key}) + '\n')
sys.stdout.write(json.dumps({'type': 'result', 'result': result, 'effect_scope': scope, 'effect_keys': [key]}) + '\n')
sys.stdout.flush()
`, { mode: 0o600 });
  // AUTO-17: espelha o B11 do AUTO-07 — o adapter sonda de novo no start();
  // sob carga essa segunda sondagem pode recusar fechado logo depois de a
  // primeira ter passado, e vira o mesmo skip honesto em vez de falha. O
  // host continua o real (bwrap/prlimit); nenhuma asserção de sucesso muda.
  const adapter = new SandboxedNdjsonRuntimeAdapter(undefined, async () => {
    const segunda = await probeSandboxTools();
    if (!segunda.available || !segunda.tools) {
      throw new Error('E12_PROBE_UNAVAILABLE: ' + segunda.detail);
    }
    return segunda;
  });
  let handle: Awaited<ReturnType<SandboxedNdjsonRuntimeAdapter['start']>>;
  try {
    handle = await adapter.start(optionsFor(root, 2, profileOverrides));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('E12_PROBE_UNAVAILABLE:')) {
      t.skip('probe real indisponível na sondagem do start: ' + error.message.slice('E12_PROBE_UNAVAILABLE: '.length));
      return;
    }
    throw error;
  }
  await drain(adapter, handle);
  const record = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(record.schema_version, 4);
  assert.equal(record.status, 'succeeded');
  assert.equal(effectCount(worktreePath), 1);
  assert.equal(existsSync(join(worktreePath, '.gubern-worker', 'effect-journal.jsonl')), true);
  const names = await readdir(join(root, 'runtime-sessions'));
  assert.equal(names.length, 1);
});
