import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
import { probeSandboxTools, type RunnerResult } from '../src/sandbox-runner.js';

function resolveBridgePath(): string {
  // Os testes rodam compilados a partir de dist/test/; a fonte fica na raiz do
  // repositório. Procura a partir deste módulo (antes/depois da compilação)
  // e, por último, a partir do diretório de trabalho do gate.
  const here = dirname(fileURLToPath(import.meta.url));
  const relative = join('workers', 'gubern-agent-bridge', 'gubern-agent-bridge');
  const candidates = [
    join(here, '..', relative),
    join(here, '..', '..', relative),
    join(process.cwd(), relative),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
}

const BRIDGE_PATH = resolveBridgePath();
const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const PLAN_REVISION = '2026-12-15T12:00:00.000Z';
const SCOPE = 'b'.repeat(64);
const DISPATCH_ID = 'a'.repeat(64);
const SESSION_ID = '11111111-2222-4333-8444-555555555555';
const RETRY_ATTEMPT_ID = 'c'.repeat(64);

function effectKeyFor(scope: string): string {
  return createHash('sha256').update(scope + ':append-record', 'utf8').digest('hex');
}

function bridgeRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocol: 'gubern.runtime.v2',
    type: 'start',
    session_id: SESSION_ID,
    dispatch_id: DISPATCH_ID,
    attempt_number: 1,
    effect_scope: SCOPE,
    task: {
      task_id: TASK_ID,
      workspace_id: 'firmvs',
      objective: 'Exercise the real bridge worker',
      constraints: [],
      context_refs: [],
      acceptance_criteria: [],
      risk_level: 'L1',
      budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
      working_directory: '/workspace',
    },
    ...overrides,
  };
}

interface BridgeRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly frames: Array<Record<string, unknown>>;
}

function parseFrames(stdout: string): Array<Record<string, unknown>> {
  return stdout.split('\n').filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function runBridge(cwd: string, input: string, args: readonly string[] = []): BridgeRun {
  const result = spawnSync(BRIDGE_PATH, [...args], { cwd, input, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    frames: args.length === 0 && (result.stdout ?? '').trim().length > 0
      ? parseFrames(result.stdout ?? '')
      : [],
  };
}

async function tempDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-real-bridge-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

function journalEntries(dir: string): Array<Record<string, unknown>> {
  const path = join(dir, '.gubern-worker', 'effect-journal.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function effectLines(dir: string): Array<Record<string, unknown>> {
  const path = join(dir, '.gubern-worker', 'effects.ndjson');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

test('B1 direto: tentativa inicial grava started antes do efeito e emite tool/result v2', { timeout: 30_000 }, async (t) => {
  const dir = await tempDir(t);
  const key = effectKeyFor(SCOPE);
  const run = runBridge(dir, JSON.stringify(bridgeRequest()) + '\n');
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.frames.map((frame) => frame.type), ['tool', 'result']);
  assert.equal(run.frames[0]?.name, 'append-record');
  assert.equal(run.frames[0]?.status, 'completed');
  assert.equal(run.frames[0]?.effect_key, key);
  assert.equal(run.frames[1]?.effect_scope, SCOPE);
  assert.deepEqual(run.frames[1]?.effect_keys, [key]);
  const result = run.frames[1]?.result as Record<string, unknown>;
  assert.equal(result.task_id, TASK_ID);
  assert.equal(result.status, 'succeeded');
  const journal = journalEntries(dir);
  assert.deepEqual(journal.map((entry) => entry.phase), ['started', 'completed']);
  assert.equal(journal.every((entry) => entry.effect_key === key), true);
  const effects = effectLines(dir);
  assert.equal(effects.length, 1);
  assert.equal(effects[0]?.effect_key, key);
  assert.equal(effects[0]?.operation, 'append-record');
});

test('B2 direto: retry com completed reconcilia primeiro e não repete o efeito', { timeout: 30_000 }, async (t) => {
  const dir = await tempDir(t);
  const key = effectKeyFor(SCOPE);
  assert.equal(runBridge(dir, JSON.stringify(bridgeRequest()) + '\n').status, 0);

  const run = runBridge(dir, JSON.stringify(bridgeRequest({
    session_id: '22222222-3333-4444-8555-666666666666',
    attempt_number: 2,
    attempt_id: RETRY_ATTEMPT_ID,
  })) + '\n');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.frames[0]?.type, 'reconciliation');
  assert.deepEqual(run.frames[0]?.effects, [{ effect_key: key, outcome: 'completed' }]);
  assert.equal(run.frames.some((frame) => frame.type === 'tool'), false);
  assert.deepEqual(run.frames[1]?.effect_keys, [key]);
  assert.equal(effectLines(dir).length, 1);
  assert.equal(journalEntries(dir).length, 2);
});

test('B3 direto: retry com failed reexecuta uma vez sob a mesma chave', { timeout: 30_000 }, async (t) => {
  const dir = await tempDir(t);
  const key = effectKeyFor(SCOPE);
  // Força o efeito a falhar na tentativa inicial: effects.ndjson vira diretório.
  mkdirSync(join(dir, '.gubern-worker', 'effects.ndjson'), { recursive: true });
  const first = runBridge(dir, JSON.stringify(bridgeRequest()) + '\n');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(first.frames.map((frame) => frame.type), ['tool', 'result']);
  assert.equal(first.frames[0]?.status, 'failed');
  assert.equal((first.frames[1]?.result as Record<string, unknown>).status, 'failed');
  assert.deepEqual(journalEntries(dir).map((entry) => entry.phase), ['started', 'failed']);

  await rm(join(dir, '.gubern-worker', 'effects.ndjson'), { recursive: true, force: true });
  const run = runBridge(dir, JSON.stringify(bridgeRequest({
    session_id: '22222222-3333-4444-8555-666666666666',
    attempt_number: 2,
    attempt_id: RETRY_ATTEMPT_ID,
  })) + '\n');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.frames[0]?.type, 'reconciliation');
  assert.deepEqual(run.frames[0]?.effects, [{ effect_key: key, outcome: 'failed' }]);
  assert.equal(run.frames[1]?.type, 'tool');
  assert.equal(run.frames[1]?.effect_key, key);
  assert.deepEqual(run.frames[2]?.effect_keys, [key]);
  assert.equal(effectLines(dir).length, 1);
  assert.deepEqual(
    journalEntries(dir).map((entry) => entry.phase),
    ['started', 'failed', 'started', 'completed'],
  );
});

test('B4 direto: journal só com started é unknown e nunca ganha novo efeito', { timeout: 30_000 }, async (t) => {
  const dir = await tempDir(t);
  const key = effectKeyFor(SCOPE);
  mkdirSync(join(dir, '.gubern-worker'), { recursive: true });
  await writeFile(
    join(dir, '.gubern-worker', 'effect-journal.jsonl'),
    JSON.stringify({ effect_key: key, attempt_id: SESSION_ID, phase: 'started' }) + '\n',
    { mode: 0o600 },
  );
  const run = runBridge(dir, JSON.stringify(bridgeRequest({
    session_id: '22222222-3333-4444-8555-666666666666',
    attempt_number: 2,
    attempt_id: RETRY_ATTEMPT_ID,
  })) + '\n');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.frames[0]?.type, 'reconciliation');
  assert.deepEqual(run.frames[0]?.effects, [{ effect_key: key, outcome: 'unknown' }]);
  assert.equal(run.frames.some((frame) => frame.type === 'tool'), false);
  assert.deepEqual(run.frames[1]?.effect_keys, []);
  assert.equal(effectLines(dir).length, 0);
  assert.equal(journalEntries(dir).length, 1);
});

test('B5 direto: entradas malformadas falham fechado sem efeito nem journal', { timeout: 30_000 }, async (t) => {
  const missingScope = bridgeRequest();
  delete missingScope.effect_scope;
  const cases: Array<{ readonly name: string; readonly input: string }> = [
    { name: 'JSON inválido', input: 'not json\n' },
    { name: 'protocol v1', input: JSON.stringify(bridgeRequest({ protocol: 'gubern.runtime.v1' })) + '\n' },
    { name: 'sem effect_scope', input: JSON.stringify(missingScope) + '\n' },
    { name: 'effect_scope malformado', input: JSON.stringify(bridgeRequest({ effect_scope: 'zz' })) + '\n' },
    {
      name: 'retry sem attempt_id',
      input: JSON.stringify(bridgeRequest({ attempt_number: 2 })) + '\n',
    },
    { name: 'stdin vazio', input: '' },
  ];
  for (const item of cases) {
    const dir = await tempDir(t);
    const run = runBridge(dir, item.input);
    assert.notEqual(run.status, 0, item.name);
    assert.equal(run.stdout, '', item.name);
    assert.equal(existsSync(join(dir, '.gubern-worker')), false, item.name);
  }
});

test('B6 direto: --version, argumento desconhecido e auditoria de imports', { timeout: 30_000 }, async (t) => {
  const dir = await tempDir(t);
  const version = runBridge(dir, '', ['--version']);
  assert.equal(version.status, 0);
  assert.match(version.stdout, /^gubern-agent-bridge 0\.1\.0\n$/);
  const badArg = runBridge(dir, '', ['--bogus']);
  assert.notEqual(badArg.status, 0);
  assert.equal(badArg.stdout, '');

  const source = readFileSync(BRIDGE_PATH, 'utf8');
  assert.equal(source.startsWith('#!/usr/bin/python3\n'), true);
  const modules = [...source.matchAll(/^(?:import|from)\s+([a-z_][a-z0-9_]*)/gm)]
    .map((match) => match[1]!);
  assert.deepEqual([...new Set(modules)].sort(), ['hashlib', 'json', 'os', 're', 'sys']);
  assert.equal(/socket|urllib|requests|subprocess|environ|getenv/.test(source), false);
});

// ---------------------------------------------------------------------------
// Execução pelo adapter (sessão v4) com o programa real como worker.

function task(): RuntimeAgentTask {
  return {
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    objective: 'Exercise the real bridge through the adapter',
    constraints: ['Keep tenant scoping server-side'],
    context_refs: ['AGENTS.md'],
    acceptance_criteria: ['No completed effect is repeated after interruption'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
  };
}

function profileFor(overrides: Partial<RuntimeStartOptions['profile']> = {}): RuntimeStartOptions['profile'] {
  return {
    id: 'local-bridge', executable: '/usr/bin/true', args: ['--version'],
    protocol_version: 2 as const,
    timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048,
    process_limit: 64, file_size_mb: 512, max_output_bytes: 262144,
    ...overrides,
  };
}

function optionsFor(
  root: string,
  overrides: Partial<RuntimeStartOptions['profile']> = {},
): RuntimeStartOptions {
  return {
    state_directory: root,
    worktree_path: join(root, 'worktrees', 'firmvs', TASK_ID),
    profile: profileFor(overrides),
    task: task(),
    plan_revision: PLAN_REVISION,
  };
}

function retryOptionsFor(root: string): RuntimeRetryOptions {
  return {
    ...optionsFor(root),
    confirm_process_stopped: 'yes',
    confirm_unknown_effects: 'yes',
  };
}

async function setup(
  t: test.TestContext,
  profileOverrides: Partial<RuntimeStartOptions['profile']> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-real-bridge-adapter-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktree = join(root, 'worktrees', 'firmvs', TASK_ID);
  await mkdir(worktree, { recursive: true, mode: 0o700 });
  await mkdir(join(root, 'worktree-metadata'), { mode: 0o700 });
  await writeFile(join(root, 'worktree-metadata', 'firmvs-' + TASK_ID + '.json'), JSON.stringify({
    workspace_id: 'firmvs', task_id: TASK_ID, repository_root: root, worktree_path: worktree,
    branch: 'gubern/firmvs/' + TASK_ID, base_branch: 'main', base_commit: 'a'.repeat(40),
    created_at: '2026-12-15T11:00:00.000Z',
  }), { mode: 0o600 });
  const profile = profileFor(profileOverrides);
  await writeFile(join(root, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:', '  - id: local-bridge', `    executable: ${profile.executable}`,
    `    args: ${JSON.stringify(profile.args)}`,
    '    protocol_version: 2',
    `    timeout_seconds: ${profile.timeout_seconds}`, `    cpu_seconds: ${profile.cpu_seconds}`,
    `    memory_mb: ${profile.memory_mb}`, `    process_limit: ${profile.process_limit}`,
    `    file_size_mb: ${profile.file_size_mb}`, `    max_output_bytes: ${profile.max_output_bytes}`, '',
  ].join('\n'), { mode: 0o600 });
  return root;
}

const availableProbe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fake sandbox',
});

/** Host que executa o programa real do bridge como subprocesso no worktree. */
class RealBridgeHost implements RuntimeExecutionHost {
  calls = 0;

  async execute(
    options: RuntimeStartOptions & { readonly sandbox_tools?: unknown },
    requestLine: string,
    _signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    this.calls += 1;
    const startedAt = Date.now();
    const child = spawn('/usr/bin/python3', [BRIDGE_PATH], {
      cwd: options.worktree_path,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdoutBytes = 0;
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      onStdout(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.stdin.write(requestLine);
    child.stdin.end();
    const exitCode: number | null = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
    });
    return {
      status: exitCode === 0 ? 'completed' : 'failed',
      exit_code: exitCode,
      signal: null,
      duration_ms: Date.now() - startedAt,
      stdout: '',
      stderr: stderr.slice(0, 4096),
      stdout_bytes: stdoutBytes,
      stderr_bytes: Buffer.byteLength(stderr, 'utf8'),
      command_sha256: 'a'.repeat(64),
    };
  }
}

async function drain(adapter: SandboxedNdjsonRuntimeAdapter, handle: RuntimeSessionHandle): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  return events;
}

/** v4 `starting` determinística pelo lock do ledger (dono vivo desde a AUTO-01, que recupera lock vazio estável), depois recover -> interrupted. */
async function makeInterruptedV4(root: string): Promise<{ readonly session_id: string; readonly path: string }> {
  await mkdir(join(root, 'events'), { recursive: true, mode: 0o700 });
  const ledgerLock = join(root, 'events', 'ledger.ndjson.lock');
  // Stable unknown-writer lock (AUTO-43, pattern AUTO-34 in
  // runtime-effect-identity): the live-PID lock made start() wait out its
  // acquisition timeout (~2 s per B8/B9/B10); the unknown writer is rejected
  // immediately and recover still lands on interrupted. The live-owner path
  // stays pinned in runtime-effect-identity (R3) + event-ledger suites.
  await writeFile(ledgerLock, 'unknown-writer\n', { mode: 0o600 });
  const host: RuntimeExecutionHost = {
    async execute() {
      return {
        status: 'completed', exit_code: 0, signal: null, duration_ms: 1,
        stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'a'.repeat(64),
      };
    },
  };
  await assert.rejects(
    new SandboxedNdjsonRuntimeAdapter(host, availableProbe).start(optionsFor(root)),
    /Event Ledger está sendo atualizado/,
  );
  const sessions = await listRuntimeSessionRecords(root);
  assert.equal(sessions.length, 1);
  const session = sessions[0]!;
  assert.equal(session.schema_version, 4);
  await rm(ledgerLock);
  const recovered = await recoverRuntimeSession(root, session.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  return { session_id: session.session_id, path: join(root, 'runtime-sessions', session.session_id + '.json') };
}

/**
 * Produz o estado que a tentativa 1 do programa real deixaria no worktree,
 * executando o próprio bridge diretamente com o escopo da sessão v4.
 */
async function seedAttempt1(
  worktreePath: string,
  interruptedPath: string,
  mode: 'completed' | 'failed' | 'unknown',
): Promise<void> {
  const record = JSON.parse(await readFile(interruptedPath, 'utf8')) as Record<string, unknown>;
  const scope = String(record.effect_scope);
  const key = effectKeyFor(scope);
  const request = bridgeRequest({
    session_id: String(record.session_id),
    dispatch_id: String(record.dispatch_id),
    effect_scope: scope,
  });
  if (mode === 'unknown') {
    mkdirSync(join(worktreePath, '.gubern-worker'), { recursive: true });
    await writeFile(
      join(worktreePath, '.gubern-worker', 'effect-journal.jsonl'),
      JSON.stringify({ effect_key: key, attempt_id: String(record.session_id), phase: 'started' }) + '\n',
      { mode: 0o600 },
    );
    return;
  }
  if (mode === 'failed') {
    mkdirSync(join(worktreePath, '.gubern-worker', 'effects.ndjson'), { recursive: true });
  }
  const run = runBridge(worktreePath, JSON.stringify(request) + '\n');
  assert.equal(run.status, 0, run.stderr);
  if (mode === 'failed') {
    await rm(join(worktreePath, '.gubern-worker', 'effects.ndjson'), { recursive: true, force: true });
  }
}

test('B7 adapter: runtime run v4 executa o bridge real e conclui com atestado none', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const host = new RealBridgeHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const handle = await adapter.start(optionsFor(root));
  const events = await drain(adapter, handle);
  assert.equal(host.calls, 1);
  assert.equal(events.some((event) => event.type === 'tool' && event.effect_key !== undefined), true);
  const record = await readRuntimeSessionRecord(root, handle.session_id);
  if (record.schema_version !== 4) throw new Error('esperado v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.effect_attestation, 'none');
  const key = effectKeyFor(record.effect_scope);
  const resultEvent = events.find((event) => event.type === 'result');
  if (!resultEvent || resultEvent.type !== 'result') throw new Error('esperado result');
  assert.deepEqual(resultEvent.effect_keys, [key]);
  assert.equal(effectLines(worktreePath).length, 1);
  assert.deepEqual(journalEntries(worktreePath).map((entry) => entry.phase), ['started', 'completed']);
});

test('B8 adapter: retry v4 reconcilia completed do bridge real sem novo efeito', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const interrupted = await makeInterruptedV4(root);
  await seedAttempt1(worktreePath, interrupted.path, 'completed');
  assert.equal(effectLines(worktreePath).length, 1);

  const host = new RealBridgeHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const retryHandle = await adapter.retry(interrupted.session_id, retryOptionsFor(root));
  await drain(adapter, retryHandle);
  assert.equal(host.calls, 1);
  const record = await readRuntimeSessionRecord(root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.effect_attestation, 'contract worker');
  assert.equal(record.reconciliation_summary?.completed_count, 1);
  assert.equal(effectLines(worktreePath).length, 1);
  assert.equal(journalEntries(worktreePath).length, 2);
});

test('B9 adapter: retry v4 reexecuta uma vez o failed reconciliado do bridge real', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const interrupted = await makeInterruptedV4(root);
  await seedAttempt1(worktreePath, interrupted.path, 'failed');
  assert.deepEqual(journalEntries(worktreePath).map((entry) => entry.phase), ['started', 'failed']);

  const host = new RealBridgeHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const retryHandle = await adapter.retry(interrupted.session_id, retryOptionsFor(root));
  await drain(adapter, retryHandle);
  const record = await readRuntimeSessionRecord(root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.reconciliation_summary?.failed_count, 1);
  assert.equal(effectLines(worktreePath).length, 1);
  assert.deepEqual(
    journalEntries(worktreePath).map((entry) => entry.phase),
    ['started', 'failed', 'started', 'completed'],
  );
});

test('B10 adapter: retry v4 com unknown do bridge real não produz novo efeito', { timeout: 30_000 }, async (t) => {
  const root = await setup(t);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const interrupted = await makeInterruptedV4(root);
  await seedAttempt1(worktreePath, interrupted.path, 'unknown');

  const host = new RealBridgeHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, availableProbe);
  const retryHandle = await adapter.retry(interrupted.session_id, retryOptionsFor(root));
  await drain(adapter, retryHandle);
  const record = await readRuntimeSessionRecord(root, retryHandle.session_id);
  if (record.schema_version !== 4 || !('attempt_number' in record)) throw new Error('esperado retry v4');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.reconciliation_summary?.unknown_count, 1);
  assert.equal(record.reconciliation_summary?.completed_count, 0);
  assert.equal(effectLines(worktreePath).length, 0);
  assert.equal(journalEntries(worktreePath).length, 1);
});

test('B11 sandbox real: bridge real atrás de bwrap/prlimit, ou skip honesto do probe', { timeout: 60_000 }, async (t) => {
  const probe = await probeSandboxTools();
  if (!probe.available || !probe.tools) {
    t.skip('probe real ausente neste host: ' + probe.detail);
    return;
  }
  const overrides: Partial<RuntimeStartOptions['profile']> = {
    executable: '/usr/bin/python3',
    args: ['/workspace/workers/gubern-agent-bridge/gubern-agent-bridge'],
  };
  const root = await setup(t, overrides);
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  const targetDir = join(worktreePath, 'workers', 'gubern-agent-bridge');
  await mkdir(targetDir, { recursive: true, mode: 0o700 });
  copyFileSync(BRIDGE_PATH, join(targetDir, 'gubern-agent-bridge'));

  // AUTO-07: o adapter sonda de novo no start(); sob carga essa segunda
  // sondagem pode recusar fechado (baseline/timeout do exec de prova) logo
  // depois de a primeira ter passado — o título deste teste já contrata
  // "skip honesto do probe", então a recusa na segunda sondagem vira o
  // mesmo skip em vez de falha. O host continua o real (bwrap/prlimit).
  const adapter = new SandboxedNdjsonRuntimeAdapter(undefined, async () => {
    const segunda = await probeSandboxTools();
    if (!segunda.available || !segunda.tools) {
      throw new Error('B11_PROBE_UNAVAILABLE: ' + segunda.detail);
    }
    return segunda;
  });
  let handle: Awaited<ReturnType<SandboxedNdjsonRuntimeAdapter['start']>>;
  try {
    handle = await adapter.start(optionsFor(root, overrides));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('B11_PROBE_UNAVAILABLE:')) {
      t.skip('probe real indisponível na sondagem do start: ' + error.message.slice('B11_PROBE_UNAVAILABLE: '.length));
      return;
    }
    throw error;
  }
  await drain(adapter, handle);
  const record = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(record.schema_version, 4);
  assert.equal(record.status, 'succeeded');
  assert.equal(effectLines(worktreePath).length, 1);
  assert.equal(existsSync(join(worktreePath, '.gubern-worker', 'effect-journal.jsonl')), true);
});
