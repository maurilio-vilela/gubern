// C6-23 (Bloco B, GUB-008): vetores de respostas falsas de provider contra o
// SandboxedNdjsonRuntimeAdapter, SOMENTE com fakes locais (nenhum provider,
// rede ou credencial real). O que já nega fail-closed é pinado; anomalias de
// superfície direta/coerção ficam registradas como [ABERTA] no handoff —
// este bloco proíbe corrigir src/, então os testes pinam o comportamento
// atual para que uma correção futura apareça como quebra visível.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SandboxedNdjsonRuntimeAdapter,
  readRuntimeSessionRecord,
  type RuntimeAgentTask,
  type RuntimeEvent,
  type RuntimeExecutionHost,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import type { RunnerResult, RunnerResultStatus } from '../src/sandbox-runner.js';

const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';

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

async function setup(root: string): Promise<string> {
  const worktreePath = join(root, 'worktrees', 'firmvs', TASK_ID);
  await mkdir(worktreePath, { recursive: true, mode: 0o700 });
  await mkdir(join(root, 'worktree-metadata'), { recursive: true, mode: 0o700 });
  const metadata = {
    workspace_id: 'firmvs',
    task_id: TASK_ID,
    repository_root: root,
    worktree_path: worktreePath,
    branch: 'gubern/firmvs/' + TASK_ID,
    base_branch: 'main',
    base_commit: 'a'.repeat(40),
    created_at: new Date().toISOString(),
  };
  await writeFile(join(root, 'worktree-metadata', 'firmvs-' + TASK_ID + '.json'),
    JSON.stringify(metadata, null, 2) + '\n', { mode: 0o600 });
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
  return worktreePath;
}

function options(root: string, worktreePath: string): RuntimeStartOptions {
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
  };
}

const fakeSandboxProbe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fake sandbox for chaos tests',
});

function runnerResult(overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    status: 'completed',
    exit_code: 0,
    signal: null,
    duration_ms: 10,
    stdout: '',
    stderr: '',
    stdout_bytes: 0,
    stderr_bytes: 0,
    command_sha256: 'a'.repeat(64),
    ...overrides,
  };
}

function resultFrame(resultOverrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'result',
    result: {
      task_id: TASK_ID,
      status: 'succeeded',
      summary: 'Implemented and validated the scoped search endpoint.',
      files_changed: ['src/customers/search.ts'],
      checks: [{ name: 'tenant scope tests', status: 'passed' }],
      artifacts: [{ kind: 'diff', uri: 'artifacts/search.diff', sha256: 'b'.repeat(64) }],
      usage: { input_tokens: 1200, output_tokens: 300, runtime_seconds: 12 },
      ...resultOverrides,
    },
  };
}

const J = (value: unknown): string => JSON.stringify(value) + '\n';
const GOOD_RESULT = J(resultFrame());

class RawChunkHost implements RuntimeExecutionHost {
  constructor(
    private readonly chunks: readonly (string | Buffer)[],
    private readonly result: RunnerResult | Error = runnerResult(),
  ) {}

  async execute(
    _options: Parameters<RuntimeExecutionHost['execute']>[0],
    _requestLine: string,
    _signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    for (const chunk of this.chunks) {
      onStdout(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
    }
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

interface CaseOutcome {
  readonly events: RuntimeEvent[];
  readonly record: Awaited<ReturnType<SandboxedNdjsonRuntimeAdapter['status']>>;
  readonly persisted: Awaited<ReturnType<typeof readRuntimeSessionRecord>>;
}

async function runCase(t: TestContext, host: RuntimeExecutionHost): Promise<CaseOutcome> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-adapter-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktreePath = await setup(root);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, fakeSandboxProbe);
  const handle = await adapter.start(options(root, worktreePath));
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  return {
    events,
    record: await adapter.status(handle),
    persisted: await readRuntimeSessionRecord(root, handle.session_id),
  };
}

function endStatus(events: readonly RuntimeEvent[]): string {
  const end = events[events.length - 1];
  assert.ok(end && end.type === 'session_end');
  return end.status;
}

test('malformed, scalar, null, array and deeply nested frames fail closed as protocol_error and never yield a result', async (t) => {
  const badLines: Array<[string, string[]]> = [
    ['malformed json', ['{not json\n', GOOD_RESULT]],
    ['scalar number', ['42\n', GOOD_RESULT]],
    ['json string', ['"hello"\n', GOOD_RESULT]],
    ['null', ['null\n', GOOD_RESULT]],
    ['array', ['[]\n', GOOD_RESULT]],
    ['deeply nested arrays', ['['.repeat(30000) + '\n', GOOD_RESULT]],
    ['empty object', ['{}\n', GOOD_RESULT]],
    ['boolean', ['true\n', GOOD_RESULT]],
  ];
  for (const [label, chunks] of badLines) {
    await t.test(label, async (st) => {
      const { events, record, persisted } = await runCase(st, new RawChunkHost(chunks));
      assert.equal(endStatus(events), 'protocol_error', label);
      assert.equal(record.status, 'protocol_error', label);
      assert.equal(persisted.status, 'protocol_error', label);
      assert.equal(events.some((event) => event.type === 'result'), false, label);
    });
  }
});

test('protocol line boundary is exact: 65536 bytes accepted, 65537 rejected, oversized unterminated stream rejected', async (t) => {
  const padded = (total: number): string => {
    const pre = '{"type":"status","status":';
    const post = '"running"}';
    return pre + ' '.repeat(total - pre.length - post.length) + post;
  };
  assert.equal(Buffer.byteLength(padded(65536), 'utf8'), 65536);
  assert.equal(Buffer.byteLength(padded(65537), 'utf8'), 65537);

  const exact = await runCase(t, new RawChunkHost([padded(65536) + '\n', GOOD_RESULT]));
  assert.equal(endStatus(exact.events), 'succeeded');

  const over = await runCase(t, new RawChunkHost([padded(65537) + '\n', GOOD_RESULT]));
  assert.equal(endStatus(over.events), 'protocol_error');
  assert.equal(over.persisted.status, 'protocol_error');

  // Sem newline: o teto do buffer dispara no meio do stream, antes de qualquer parse.
  const unterminated = await runCase(t, new RawChunkHost(['x'.repeat(70000)]));
  assert.equal(endStatus(unterminated.events), 'protocol_error');
  assert.equal(unterminated.events.some((event) => event.type === 'result'), false);
});

test('forged usage objects fail closed: 1e999, negative, float, lowercase currency and extra keys', async (t) => {
  const cases: Array<[string, string]> = [
    ['input_tokens 1e999 (Infinity)', J({ type: 'usage', usage: { input_tokens: 1 } }).replace(':1}', ':1e999}')],
    ['estimated_cost 1e999 (Infinity)', J({ type: 'usage', usage: { estimated_cost: 1 } }).replace(':1}', ':1e999}')],
    ['negative runtime_seconds', J({ type: 'usage', usage: { runtime_seconds: -1 } })],
    ['float input_tokens', J({ type: 'usage', usage: { input_tokens: 1.5 } })],
    ['lowercase currency', J({ type: 'usage', usage: { currency: 'brl' } })],
    ['extra usage key', J({ type: 'usage', usage: { input_tokens: 1, tokens: 2 } })],
    ['usage not an object', J({ type: 'usage', usage: 42 })],
  ];
  for (const [label, frame] of cases) {
    await t.test(label, async (st) => {
      const { events, persisted } = await runCase(st, new RawChunkHost([frame, GOOD_RESULT]));
      assert.equal(endStatus(events), 'protocol_error', label);
      assert.equal(persisted.status, 'protocol_error', label);
    });
  }
});

test('forged result fields fail closed; null approval id and uppercase artifact hash stay accepted', async (t) => {
  const rejected: Array<[string, Record<string, unknown>]> = [
    ['extra result field', { surprise: 1 }],
    ['files_changed path escape', { files_changed: ['../escape.ts'] }],
    ['files_changed absolute path', { files_changed: ['/etc/passwd'] }],
    ['files_changed backslash', { files_changed: ['a\\b.ts'] }],
    ['files_changed dot segment', { files_changed: ['./src/a.ts'] }],
    ['numeric approval_request_id', { approval_request_id: 123 }],
    ['artifact uri escape', { artifacts: [{ kind: 'diff', uri: '../outside.diff', sha256: 'b'.repeat(64) }] }],
    ['artifact short sha256', { artifacts: [{ kind: 'diff', uri: 'artifacts/d.diff', sha256: 'abc' }] }],
    ['check extra field', { checks: [{ name: 't', status: 'passed', extra: 1 }] }],
    ['unknown result status', { status: 'done' }],
  ];
  for (const [label, overrides] of rejected) {
    await t.test(label, async (st) => {
      const { events, persisted } = await runCase(st, new RawChunkHost([J(resultFrame(overrides))]));
      assert.equal(endStatus(events), 'protocol_error', label);
      assert.equal(persisted.status, 'protocol_error', label);
      assert.equal(events.some((event) => event.type === 'result'), false, label);
    });
  }

  const nullApproval = await runCase(t, new RawChunkHost([J(resultFrame({ approval_request_id: null }))]));
  assert.equal(endStatus(nullApproval.events), 'succeeded');

  const upperSha = await runCase(t, new RawChunkHost([
    J(resultFrame({ artifacts: [{ kind: 'diff', uri: 'artifacts/d.diff', sha256: 'B'.repeat(64) }] })),
  ]));
  assert.equal(endStatus(upperSha.events), 'succeeded');
});

test('closed key sets reject __proto__ extras and v1 reconciliation frames without polluting prototypes', async (t) => {
  const protoLine = '{"type":"result","__proto__":{"polluted":1},"result":'
    + JSON.stringify(resultFrame().result) + '}\n';
  const proto = await runCase(t, new RawChunkHost([protoLine]));
  assert.equal(endStatus(proto.events), 'protocol_error');
  assert.equal(({} as Record<string, unknown>)['polluted'], undefined);

  const recon = await runCase(t, new RawChunkHost([J({ type: 'reconciliation', effects: [] }), GOOD_RESULT]));
  assert.equal(endStatus(recon.events), 'protocol_error');
  assert.equal(recon.events.some((event) => event.type === 'result'), false);
});

test('String() coercion at the adapter layer is now refused at persistence (C7-12) but event-stream arrays remain ([ABERTA] Bloco B residual)', async (t) => {
  // Vetor principal: status do resultado como array ["succeeded"] ainda
  // passa no includes(String(status)) do adapter (gateado, intocado), mas
  // o save do registro terminal agora recusa result_status não-string no
  // parser fechado (C7-12): nada poluído é persistido e a sessão fica em
  // starting (terminal recusado), em vez de needs_approval com o array
  // recarregado como válido. A coerção na camada do adapter segue [ABERTA].
  const arrayStatus = await runCase(t, new RawChunkHost([J(resultFrame({ status: ['succeeded'] }))]));
  assert.equal(endStatus(arrayStatus.events), 'starting');
  assert.equal(arrayStatus.persisted.status, 'starting');
  assert.equal(arrayStatus.persisted.result_status, undefined);

  const arrayCheck = await runCase(t, new RawChunkHost([
    J(resultFrame({ checks: [{ name: 't', status: ['passed'] }] })),
  ]));
  assert.equal(endStatus(arrayCheck.events), 'succeeded');
  const checkEvent = arrayCheck.events.find((event) => event.type === 'result');
  assert.ok(checkEvent && checkEvent.type === 'result');
  assert.deepEqual(checkEvent.result.checks[0]?.status, ['passed']);

  const arrayTool = await runCase(t, new RawChunkHost([
    J({ type: 'tool', name: 'read_file', status: ['completed'] }),
    GOOD_RESULT,
  ]));
  assert.equal(endStatus(arrayTool.events), 'succeeded');
  const toolEvent = arrayTool.events.find((event) => event.type === 'tool');
  assert.ok(toolEvent && toolEvent.type === 'tool');
  assert.deepEqual(toolEvent.status, ['completed']);

  const arrayStatusEvent = await runCase(t, new RawChunkHost([
    J({ type: 'status', status: ['running'] }),
    GOOD_RESULT,
  ]));
  assert.equal(endStatus(arrayStatusEvent.events), 'succeeded');
});

test('host result mismatches map fail-closed: nonzero exit downgrades success, timed_out stays timed_out', async (t) => {
  const exit3 = await runCase(t, new RawChunkHost([GOOD_RESULT], runnerResult({ exit_code: 3 })));
  assert.equal(endStatus(exit3.events), 'failed');
  assert.equal(exit3.persisted.status, 'failed');
  assert.equal(exit3.persisted.result_status, 'succeeded');
  assert.equal(exit3.persisted.exit_code, 3);

  const timedOut = await runCase(t, new RawChunkHost(
    [J({ type: 'status', status: 'running' })],
    runnerResult({ status: 'timed_out' as RunnerResultStatus, exit_code: null }),
  ));
  assert.equal(endStatus(timedOut.events), 'timed_out');
  assert.equal(timedOut.persisted.status, 'timed_out');

  const outputLimit = await runCase(t, new RawChunkHost(
    [J({ type: 'status', status: 'running' })],
    runnerResult({ status: 'output_limit' as RunnerResultStatus, exit_code: null }),
  ));
  assert.equal(endStatus(outputLimit.events), 'output_limit');
});

test('host throw becomes spawn_error but its raw message reaches the event stream ([ABERTA] Bloco B)', async (t) => {
  const secretPath = '/home/secret/.aws/credentials';
  const { events, persisted } = await runCase(t, new RawChunkHost(
    [GOOD_RESULT],
    new Error('spawn failed at ' + secretPath + ' ENOENT'),
  ));
  assert.equal(endStatus(events), 'spawn_error');
  assert.equal(persisted.status, 'spawn_error');
  const texts = events.filter((event) => event.type === 'text_delta').map((event) => event.text).join('');
  assert.ok(texts.includes(secretPath), 'comportamento atual: mensagem crua do host vai ao stream');
});

test('impossible RunnerResult numerics wedge the session non-terminal instead of inventing a terminal state ([ABERTA] Bloco B)', async (t) => {
  for (const [label, result] of [
    ['NaN duration', runnerResult({ duration_ms: Number.NaN })],
    ['negative duration', runnerResult({ duration_ms: -5 })],
    ['float exit_code', runnerResult({ exit_code: 1.5 })],
  ] as Array<[string, RunnerResult]>) {
    await t.test(label, async (st) => {
      const { events, record, persisted } = await runCase(st, new RawChunkHost([GOOD_RESULT], result));
      assert.equal(endStatus(events), 'starting', label);
      assert.equal(record.status, 'starting', label);
      assert.equal(persisted.status, 'starting', label);
      const texts = events.filter((event) => event.type === 'text_delta').map((event) => event.text).join('');
      assert.ok(texts.includes('Aviso:'), label);
    });
  }

  // exit_code fora da faixa usual é aceito e persistido (valor do host confiável).
  const exit9999 = await runCase(t, new RawChunkHost([GOOD_RESULT], runnerResult({ exit_code: 9999 })));
  assert.equal(endStatus(exit9999.events), 'failed');
  assert.equal(exit9999.persisted.exit_code, 9999);
});

test('stream framing stays deterministic: CRLF, blank lines, split multibyte chunks and duplicate keys (last wins)', async (t) => {
  const crlf = await runCase(t, new RawChunkHost([
    '\r\n',
    J({ type: 'status', status: 'running' }).replace('\n', '\r\n'),
    '   \n',
    GOOD_RESULT,
  ]));
  assert.equal(endStatus(crlf.events), 'succeeded');

  const full = Buffer.from(J({ type: 'text_delta', text: 'olá 🚀 fim' }) + GOOD_RESULT, 'utf8');
  const rocket = full.indexOf(0xf0);
  assert.ok(rocket > 0);
  const split = await runCase(t, new RawChunkHost([full.subarray(0, rocket + 2), full.subarray(rocket + 2)]));
  assert.equal(endStatus(split.events), 'succeeded');
  const texts = split.events.filter((event) => event.type === 'text_delta').map((event) => event.text).join('');
  assert.ok(texts.includes('olá 🚀 fim'));

  const dup = await runCase(t, new RawChunkHost([
    '{"type":"status","status":"running","status":"waiting"}\n',
    GOOD_RESULT,
  ]));
  assert.equal(endStatus(dup.events), 'succeeded');
  assert.ok(dup.events.some((event) => event.type === 'status' && event.status === 'waiting'));
});

test('frame after the final result invalidates the session but keeps result_status auditable', async (t) => {
  const { events, persisted } = await runCase(t, new RawChunkHost([
    GOOD_RESULT,
    J({ type: 'text_delta', text: 'late frame' }),
  ]));
  assert.equal(endStatus(events), 'protocol_error');
  assert.equal(persisted.status, 'protocol_error');
  assert.equal(persisted.result_status, 'succeeded');
});

test('event flood boundary: 10000 events accepted, the 10001st fails closed', async (t) => {
  const statusFrame = J({ type: 'status', status: 'running' });
  const atLimit = await runCase(t, new RawChunkHost([...Array<string>(9999).fill(statusFrame), GOOD_RESULT]));
  assert.equal(endStatus(atLimit.events), 'succeeded');

  const overLimit = await runCase(t, new RawChunkHost([...Array<string>(10001).fill(statusFrame), GOOD_RESULT]));
  assert.equal(endStatus(overLimit.events), 'protocol_error');
  assert.equal(overLimit.persisted.status, 'protocol_error');
});

test('cancel is advisory to the host: a signal-ignoring host that completes successfully still succeeds ([ABERTA] Bloco B)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-adapter-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktreePath = await setup(root);
  const ignoringHost: RuntimeExecutionHost = {
    async execute(_options, _requestLine, _signal, onStdout) {
      onStdout(Buffer.from(J({ type: 'status', status: 'running' }), 'utf8'));
      await new Promise((resolve) => setTimeout(resolve, 80));
      onStdout(Buffer.from(GOOD_RESULT, 'utf8'));
      return runnerResult();
    },
  };
  const adapter = new SandboxedNdjsonRuntimeAdapter(ignoringHost, fakeSandboxProbe);
  const handle = await adapter.start(options(root, worktreePath));
  const cancelPromise = adapter.cancel(handle);
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  const cancelled = await cancelPromise;
  assert.equal(cancelled.status, 'succeeded');
  assert.equal(endStatus(events), 'succeeded');
});

test('direct surface with impossible inputs escapes raw TypeError today ([ABERTA] Bloco B)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-adapter-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await setup(root);
  const adapter = new SandboxedNdjsonRuntimeAdapter(new RawChunkHost([GOOD_RESULT]), fakeSandboxProbe);
  const impossible = null as unknown as RuntimeStartOptions;
  await assert.rejects(adapter.start(impossible), TypeError);
  assert.throws(() => adapter.stream(impossible as never), TypeError);
  await assert.rejects(adapter.status(impossible as never), TypeError);
  await assert.rejects(adapter.cancel(impossible as never), TypeError);
  await assert.rejects(
    adapter.retry('session-x', impossible as never),
    TypeError,
  );
});
