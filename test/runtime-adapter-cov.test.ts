// AUTO-18 (inventário nº 3, GUB-017): ramos não cobertos de
// src/runtime-adapter.ts pinados diretamente, SOMENTE TESTES com fakes locais
// (módulo GUB-008 sob gate — nenhum src/ tocado, nenhum provider/rede real).
// Medição da Frente 196-AUTO: 93,00% na união; re-medição completa em
// 2026-12-18 sobre esta árvore: 92,63% de linhas (2577 testes executados),
// faixas JS residuais 127-132, 242-243, 247-252, 308, 371-377, 431-434,
// 491-492, 519-520, 552-553, 568-569, 596-597, 601-611, 618-625, 633-642,
// 772-776, 789, 801-802, 807-811, 822-823, 994-995, 1057-1058, 1073.
//
// Janelas "sob o lock" (431-434, 596-597, 601-611, 633-642): sincronia
// observável via lock vazio do runner pré-criado — acquireRunnerLock faz a
// primeira tentativa de publicação (tmp) e só então entra na grace de
// 250 ms + reconferência de 30 ms antes de roubar o lock vazio. O uso do
// `fs.watch` no diretório de locks observa a publicação do tmp (prova de que
// a primeira leitura já passou) e a mutação do registro acontece dentro da
// grace, antes da releitura sob o lock — sem sleep fixo nem corrida.
//
// Resíduos honestos (sem ponto de sincronia determinístico; comportamento
// fail-closed pinado pela superfície equivalente):
// - JS 491-492 (retry manual com outcome != 'attempt'): createRetryAttempt
//   manual só retorna 'attempt' ou lança — o ramo é guarda defensiva.
// - JS 519-520 (cadeia sem o anterior): readRuntimeSessionRecord valida
//   filename==session_id antes da resolução; o anterior persistido está
//   sempre na listagem do mesmo diretório. Pinado pelo teste de
//   filename/campo divergente abaixo.
// - JS 568-569 (recovered_at não parseável): parseRuntimeSessionRecord
//   rejeita registro interrupted sem recovered_at válido (linhas 515-521
//   de runtime-session.ts) antes de qualquer retry. Pinado abaixo.
// - JS 618-625 (exhausted sob o lock): contagem de tentativas automáticas
//   só cresce com descendentes do anterior, mas a checagem de concorrência
//   (retry_of) precede a de exaustão sob o lock e devolve replay; sem
//   concorrente, a contagem é a mesma da checagem pré-lock (A2/A3 cobrem).
// - JS 1073 (catch do release do runner lock no finally do finish): o
//   release de acquireRunnerLock (AUTO-05) nunca lança — close com catch e
//   remoção com catch interno; guarda defensiva inalcançável.
//
// AUTO-33 (C8-INV nº 4): dois flakes de sincronia eliminados sem afrouxar
// asserção nem timeout — (a) o teste do host padrão usava /usr/bin/true como
// ferramentas falsas: a escrita do stdin compete com a saída imediata do
// true (sonda da frente: 107 spawn_error por EPIPE × 193 completed sem
// frame → protocol_error em 300 spawns idênticos), então o desfecho era uma
// corrida de escalonamento; agora as ferramentas apontam para caminhos
// inexistentes e o spawn falha ENOENT deterministicamente no mesmo ramo
// spawn_error. (b) o teste do lock de mutação adulterado sondava existsSync
// e via o arquivo vazio do open(wx) antes de o dono escrever o conteúdo —
// o tamper podia ser sobrescrito pela escrita legítima posterior; agora a
// sondagem espera o conteúdo parseável do lock (operação finish) antes de
// adulterar, sob o mesmo deadline de 10 s.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { watch, type FSWatcher } from 'node:fs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  SandboxedNdjsonRuntimeAdapter,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  type RuntimeAgentTask,
  type RuntimeEvent,
  type RuntimeExecutionHost,
  type RuntimeExecutionOptions,
  type RuntimeSessionHandle,
  type RuntimeStartOptions,
} from '../src/runtime-adapter.js';
import { createRuntimeAttemptId } from '../src/runtime-session.js';
import type { RunnerProfile, RunnerResult } from '../src/sandbox-runner.js';

const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const OTHER_TASK_ID = 'task_9b87113b-43cc-45ad-9fe5-6af8f14f2c31';
const PLAN_REVISION = '2026-12-14T12:00:00.000Z';

function task(overrides: Partial<RuntimeAgentTask> = {}): RuntimeAgentTask {
  return {
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    objective: 'Pin uncovered runtime-adapter branches directly',
    constraints: ['Keep tenant scoping server-side'],
    context_refs: ['AGENTS.md'],
    acceptance_criteria: ['No completed effect is repeated'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
    ...overrides,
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
  taskOverrides: Partial<RuntimeAgentTask> = {},
): RuntimeStartOptions {
  return {
    state_directory: root,
    worktree_path: join(root, 'worktrees', 'firmvs', TASK_ID),
    profile: profileFor(version, overrides),
    task: task(taskOverrides),
    plan_revision: PLAN_REVISION,
  };
}

interface SetupOptions {
  readonly version?: 1 | 2;
  readonly profile?: Partial<RunnerProfile>;
  readonly metadata?: boolean;
  readonly worktreeKind?: 'dir' | 'symlink' | 'file';
}

async function setup(t: TestContext, opts: SetupOptions = {}): Promise<string> {
  const version = opts.version ?? 1;
  const root = await mkdtemp(join(tmpdir(), 'gubern-runtime-adapter-cov-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const worktree = join(root, 'worktrees', 'firmvs', TASK_ID);
  await mkdir(join(root, 'worktrees', 'firmvs'), { recursive: true, mode: 0o700 });
  if (opts.worktreeKind === 'symlink') {
    const target = join(root, 'elsewhere');
    await mkdir(target, { mode: 0o700 });
    await symlink(target, worktree);
  } else if (opts.worktreeKind === 'file') {
    await writeFile(worktree, 'not a directory\n', { mode: 0o600 });
  } else {
    await mkdir(worktree, { mode: 0o700 });
  }
  if (opts.metadata !== false) {
    await mkdir(join(root, 'worktree-metadata'), { mode: 0o700 });
    await writeFile(join(root, 'worktree-metadata', 'firmvs-' + TASK_ID + '.json'), JSON.stringify({
      workspace_id: 'firmvs', task_id: TASK_ID, repository_root: root, worktree_path: worktree,
      branch: 'gubern/firmvs/' + TASK_ID, base_branch: 'main', base_commit: 'a'.repeat(40),
      created_at: PLAN_REVISION,
    }), { mode: 0o600 });
  }
  const profile = profileFor(version, opts.profile);
  await writeFile(join(root, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:', '  - id: local-bridge', '    executable: /usr/bin/true',
    '    args: ["--version"]',
    ...(version === 2 ? ['    protocol_version: 2'] : []),
    ...(profile.automatic_retry
      ? ['    automatic_retry:', `      max_automatic_attempts: ${profile.automatic_retry.max_automatic_attempts}`]
      : []),
    `    timeout_seconds: ${profile.timeout_seconds}`, `    cpu_seconds: ${profile.cpu_seconds}`,
    `    memory_mb: ${profile.memory_mb}`, `    process_limit: ${profile.process_limit}`,
    `    file_size_mb: ${profile.file_size_mb}`, `    max_output_bytes: ${profile.max_output_bytes}`, '',
  ].join('\n'), { mode: 0o600 });
  return root;
}

const probe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fake sandbox for coverage pins',
});

function runnerResult(overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    status: 'completed', exit_code: 0, signal: null, duration_ms: 10,
    stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0,
    command_sha256: 'a'.repeat(64), ...overrides,
  };
}

function resultFrame(scope?: string): string {
  return JSON.stringify({
    type: 'result',
    result: {
      task_id: TASK_ID, status: 'succeeded', summary: 'Implemented and validated.',
      files_changed: [], checks: [], artifacts: [],
      usage: { input_tokens: 1, output_tokens: 1 },
    },
    ...(scope !== undefined ? { effect_scope: scope, effect_keys: [] as string[] } : {}),
  }) + '\n';
}

class RawChunkHost implements RuntimeExecutionHost {
  calls = 0;
  constructor(
    private readonly chunks: readonly string[],
    private readonly result: RunnerResult = runnerResult(),
  ) {}
  async execute(
    _o: RuntimeExecutionOptions, _r: string, _s: AbortSignal, onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    this.calls += 1;
    for (const chunk of this.chunks) onStdout(Buffer.from(chunk, 'utf8'));
    return this.result;
  }
}

/** Host bloqueado até release(); emite o result v1 ou v2 conforme o pedido. */
class GateHost implements RuntimeExecutionHost {
  calls = 0;
  readonly started: Promise<void>;
  private signalStarted: () => void = () => undefined;
  private readonly releasePromise: Promise<void>;
  private releaseFn: () => void = () => undefined;
  constructor() {
    this.started = new Promise<void>((resolve) => { this.signalStarted = resolve; });
    this.releasePromise = new Promise<void>((resolve) => { this.releaseFn = resolve; });
  }
  release(): void { this.releaseFn(); }
  async execute(
    _o: RuntimeExecutionOptions, requestLine: string, _s: AbortSignal, onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    this.calls += 1;
    const request = JSON.parse(requestLine) as Record<string, unknown>;
    this.signalStarted();
    await this.releasePromise;
    onStdout(Buffer.from(resultFrame(
      typeof request.effect_scope === 'string' ? request.effect_scope : undefined,
    ), 'utf8'));
    return runnerResult();
  }
}

async function drain(adapter: SandboxedNdjsonRuntimeAdapter, handle: RuntimeSessionHandle): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  for await (const event of adapter.stream(handle)) events.push(event);
  return events;
}

function endStatus(events: readonly RuntimeEvent[]): string {
  const end = events[events.length - 1];
  assert.ok(end && end.type === 'session_end');
  return end.status;
}

interface InterruptedContext {
  readonly root: string;
  readonly adapter: SandboxedNdjsonRuntimeAdapter;
  readonly host: GateHost;
  readonly handle: RuntimeSessionHandle;
  readonly recoveredAt: string;
  readonly profile: Partial<RunnerProfile>;
  readonly clock: { nowMs: number };
}

async function interruptedV2(t: TestContext): Promise<InterruptedContext> {
  const profile: Partial<RunnerProfile> = { automatic_retry: { max_automatic_attempts: 2 } };
  const root = await setup(t, { version: 2, profile });
  const host = new GateHost();
  const clock = { nowMs: Date.parse('2026-12-14T12:00:00.000Z') };
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe, () => new Date(clock.nowMs).toISOString());
  const handle = await adapter.start(optionsFor(root, 2, profile));
  await host.started;
  const recovered = await recoverRuntimeSession(root, handle.session_id, 'yes');
  assert.equal(recovered.status, 'interrupted');
  host.release();
  await drain(adapter, handle);
  const recoveredAt = recovered.recovered_at!;
  clock.nowMs = Date.parse(recoveredAt) + 31_000;
  return { root, adapter, host, handle, recoveredAt, profile, clock };
}

/**
 * Pré-cria o lock vazio do runner (mode 0600) e devolve uma promessa que
 * resolve quando a publicação do tmp da primeira tentativa é observada via
 * fs.watch — o ponto exato em que acquireRunnerLock entra na grace de
 * roubo do lock vazio (250 ms + 30 ms). Mutar registros entre o sinal e o
 * fim da grace é determinístico: nenhuma releitura sob o lock correu ainda.
 */
async function armEmptyRunnerLock(root: string): Promise<{ readonly lockPath: string; readonly published: Promise<void>; readonly close: () => void }> {
  const directory = join(root, 'runner-locks');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lockPath = join(directory, 'firmvs-' + TASK_ID + '.lock');
  await writeFile(lockPath, '', { mode: 0o600 });
  let watcher: FSWatcher | undefined;
  const published = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tmp de publicação do lock não observado em 8 s')), 8_000);
    watcher = watch(directory, (_event, filename) => {
      if (filename !== null && filename.includes('.tmp.')) {
        clearTimeout(timer);
        resolve();
      }
    });
    watcher.on('error', (error) => { clearTimeout(timer); reject(error); });
  });
  return { lockPath, published, close: () => watcher?.close() };
}

test('v2 result with malformed effect_keys fails closed as protocol_error (parseEffectKeys)', async (t) => {
  const scope = 'a'.repeat(64);
  const frame = (effectKeys: unknown): string => JSON.stringify({
    type: 'result',
    result: {
      task_id: TASK_ID, status: 'succeeded', summary: 'Implemented and validated.',
      files_changed: [], checks: [], artifacts: [],
      usage: { input_tokens: 1, output_tokens: 1 },
    },
    effect_scope: scope,
    ...(effectKeys !== undefined ? { effect_keys: effectKeys } : {}),
  }) + '\n';
  const manyKeys = Array.from({ length: 1025 }, (_v, i) => i.toString(16).padStart(64, '0'));
  const cases: Array<[string, string]> = [
    ['missing effect_keys', frame(undefined)],
    ['effect_keys not a list', frame('not-a-list')],
    ['malformed member', frame(['b'.repeat(64), 'ZZZ-not-hex'])],
    ['more than 1024 keys', frame(manyKeys)],
    ['duplicated keys', frame(['c'.repeat(64), 'c'.repeat(64)])],
  ];
  for (const [label, chunk] of cases) {
    await t.test(label, async (st) => {
      const root = await setup(st, { version: 2 });
      const adapter = new SandboxedNdjsonRuntimeAdapter(new RawChunkHost([chunk]), probe);
      const handle = await adapter.start(optionsFor(root, 2));
      const events = await drain(adapter, handle);
      assert.equal(endStatus(events), 'protocol_error', label);
      assert.equal(events.some((event) => event.type === 'result'), false, label);
      assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'protocol_error', label);
    });
  }
});

test('policy with unknown field makes automaticRetryPoliciesMatch fail closed (catch)', async (t) => {
  const root = await setup(t, { version: 2, profile: { automatic_retry: { max_automatic_attempts: 1 } } });
  const adapter = new SandboxedNdjsonRuntimeAdapter(new RawChunkHost([]), probe);
  const bogus = {
    ...optionsFor(root, 2, { automatic_retry: { max_automatic_attempts: 1 } }),
    profile: profileFor(2, {
      automatic_retry: { max_automatic_attempts: 1, bogus_field: true } as unknown as NonNullable<RunnerProfile['automatic_retry']>,
    }),
  };
  await assert.rejects(adapter.start(bogus), /Perfil runtime não corresponde/);
  assert.equal((await listRuntimeSessionRecords(root)).length, 0);
});

test('throwing policy getter at the createRetryAttempt read is wrapped fail-closed', async (t) => {
  const ctx = await interruptedV2(t);
  // normalizedAutomaticRetryPolicy lê max_automatic_attempts uma vez por
  // chamada; antes de createRetryAttempt há exatamente 2 leituras
  // (policiesMatch + identidade do dispatch) — sondado em 2026-12-18.
  let reads = 0;
  const evilPolicy: Record<string, unknown> = {};
  Object.defineProperty(evilPolicy, 'max_automatic_attempts', {
    enumerable: true,
    get(): number {
      reads += 1;
      if (reads >= 3) throw new Error('getter hostil');
      return 2;
    },
  });
  const adapter = new SandboxedNdjsonRuntimeAdapter(ctx.host, probe, () => new Date(ctx.clock.nowMs).toISOString());
  const options = optionsFor(ctx.root, 2, {
    automatic_retry: evilPolicy as unknown as NonNullable<RunnerProfile['automatic_retry']>,
  });
  await assert.rejects(
    adapter.autoRetry(ctx.handle.session_id, options),
    /Política de retry automático inválida para este perfil/,
  );
  assert.equal(ctx.host.calls, 1);
});

test('record without recovered_at is rejected by the parser before any retry (residual 568-569)', async (t) => {
  const ctx = await interruptedV2(t);
  const path = join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json');
  const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  delete raw.recovered_at;
  await writeFile(path, JSON.stringify(raw) + '\n', { mode: 0o600 });
  await assert.rejects(readRuntimeSessionRecord(ctx.root, ctx.handle.session_id), /Recuperação inválida/);
  await assert.rejects(
    ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.profile)),
    /Recuperação inválida/,
  );
});

test('filename/session_id mismatch is rejected at read (residual 519-520)', async (t) => {
  const ctx = await interruptedV2(t);
  const path = join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json');
  const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  raw.session_id = randomUUID();
  await writeFile(path, JSON.stringify(raw) + '\n', { mode: 0o600 });
  await assert.rejects(readRuntimeSessionRecord(ctx.root, ctx.handle.session_id), /Registro de Runtime Session inválido/);
});

test('runner status failed reaches the mapRunnerStatus default branch and persists failed', async (t) => {
  const root = await setup(t, { version: 1 });
  const adapter = new SandboxedNdjsonRuntimeAdapter(
    new RawChunkHost([resultFrame()], runnerResult({ status: 'failed', exit_code: 1 })),
    probe,
  );
  const handle = await adapter.start(optionsFor(root, 1));
  const events = await drain(adapter, handle);
  assert.equal(endStatus(events), 'failed');
  const record = await readRuntimeSessionRecord(root, handle.session_id);
  assert.equal(record.status, 'failed');
  assert.equal(record.runner_status, 'failed');
});

test('default sandbox host with unusable tools fails closed as spawn_error', async (t) => {
  const root = await setup(t, { version: 1 });
  // Ferramentas inexistentes: o spawn do prlimit falha ENOENT de forma
  // determinística (AUTO-33). Com /usr/bin/true o desfecho era uma corrida
  // entre a escrita do stdin e a saída imediata do true — completed sem
  // frame (protocol_error) ou EPIPE no stdin (spawn_error) conforme o
  // escalonamento, flake sob carga das Frentes 204/206/208-AUTO.
  const bogusProbe = async () => ({
    available: true,
    tools: {
      bwrap_path: join(root, 'missing-bwrap'),
      prlimit_path: join(root, 'missing-prlimit'),
    },
    detail: 'bogus tools for the default-host pin',
  });
  const adapter = new SandboxedNdjsonRuntimeAdapter(undefined, bogusProbe);
  const handle = await adapter.start(optionsFor(root, 1));
  const events = await drain(adapter, handle);
  assert.equal(endStatus(events), 'spawn_error');
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'spawn_error');
});

test('worktree as symlink or regular file is refused before any session', async (t) => {
  for (const kind of ['symlink', 'file'] as const) {
    await t.test(kind, async (st) => {
      const root = await setup(st, { version: 1, worktreeKind: kind });
      const adapter = new SandboxedNdjsonRuntimeAdapter(new RawChunkHost([resultFrame()]), probe);
      await assert.rejects(adapter.start(optionsFor(root, 1)), /Worktree runtime inválido/);
      assert.equal((await listRuntimeSessionRecords(root)).length, 0);
    });
  }
});

test('worktree without managed metadata is refused', async (t) => {
  const root = await setup(t, { version: 1, metadata: false });
  const adapter = new SandboxedNdjsonRuntimeAdapter(new RawChunkHost([resultFrame()]), probe);
  await assert.rejects(adapter.start(optionsFor(root, 1)), /metadados válidos/);
  assert.equal((await listRuntimeSessionRecords(root)).length, 0);
});

test('serialized envelope above 256 KiB finishes protocol_error and start rejects', async (t) => {
  const root = await setup(t, { version: 1 });
  const host = new RawChunkHost([]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const big = 'x'.repeat(2_000);
  const options = optionsFor(root, 1, {}, {
    constraints: Array.from({ length: 100 }, () => big),
    acceptance_criteria: Array.from({ length: 100 }, () => big),
  });
  await assert.rejects(adapter.start(options), /256 KiB/);
  assert.equal(host.calls, 0);
  const [record] = await listRuntimeSessionRecords(root);
  assert.equal(record?.status, 'protocol_error');
});

test('handles from another instance or tampered fail closed in stream/status/cancel', async (t) => {
  const root = await setup(t, { version: 1 });
  const host = new GateHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const handle = await adapter.start(optionsFor(root, 1));
  await host.started;

  // ativo nesta instância, mas com identidade adulterada (getSession)
  await assert.rejects(adapter.status({ ...handle, task_id: OTHER_TASK_ID }), /não pertence a esta instância/);
  assert.throws(() => adapter.stream({ ...handle, workspace_id: 'other-ws' }), /não pertence a esta instância/);

  // segunda instância: replay do registro persistido
  const host2 = new RawChunkHost([]);
  const adapter2 = new SandboxedNdjsonRuntimeAdapter(host2, probe);
  const replayed = await adapter2.start(optionsFor(root, 1));
  assert.equal(replayed.replayed, true);
  assert.equal(host2.calls, 0);
  // stream de replay nesta instância: fila já fechada, nenhum evento novo
  assert.deepEqual(await drain(adapter2, replayed), []);

  // replay não-terminal não pode ser cancelado pela nova instância
  await assert.rejects(adapter2.cancel(replayed), /recuperação explícita/);
  // handle adulterado não corresponde ao registro persistido
  await assert.rejects(
    adapter2.status({ ...replayed, dispatch_id: 'b'.repeat(64) }),
    /não corresponde ao handle de replay/,
  );
  // sessão desconhecida e não-replay não pertence a ninguém
  assert.throws(
    () => adapter2.stream({ ...replayed, session_id: randomUUID(), replayed: false }),
    /não pertence a esta instância/,
  );

  host.release();
  const events = await drain(adapter, handle);
  assert.equal(endStatus(events), 'succeeded');
});

test('concurrent dispatch appearing under the runner lock replays without executing (431-434)', async (t) => {
  // registro doador: sessão completa real em outra raiz, mesma identidade
  const donorRoot = await setup(t, { version: 1 });
  const donorAdapter = new SandboxedNdjsonRuntimeAdapter(new RawChunkHost([resultFrame()]), probe);
  const donorHandle = await donorAdapter.start(optionsFor(donorRoot, 1));
  await drain(donorAdapter, donorHandle);
  const donorBytes = await readFile(
    join(donorRoot, 'runtime-sessions', donorHandle.session_id + '.json'), 'utf8',
  );

  const root = await setup(t, { version: 1 });
  const { published, close } = await armEmptyRunnerLock(root);
  const host = new RawChunkHost([]);
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const started = adapter.start(optionsFor(root, 1));
  started.catch(() => undefined);
  await published;
  await mkdir(join(root, 'runtime-sessions'), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(root, 'runtime-sessions', donorHandle.session_id + '.json'), donorBytes, { mode: 0o600 },
  );
  const handle = await started;
  close();
  assert.equal(handle.replayed, true);
  assert.equal(handle.session_id, donorHandle.session_id);
  assert.equal(host.calls, 0);
});

test('fingerprint divergence detected only on the under-lock reread blocks the retry (596-597)', async (t) => {
  const ctx = await interruptedV2(t);
  const { published, close } = await armEmptyRunnerLock(ctx.root);
  const attempt = ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.profile));
  attempt.catch(() => undefined);
  await published;
  const path = join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  raw.task_id = OTHER_TASK_ID;
  writeFileSync(path, JSON.stringify(raw) + '\n', { mode: 0o600 });
  await assert.rejects(attempt, /fingerprint do retry diverge/);
  close();
  assert.equal(ctx.host.calls, 1);
  assert.equal((await listRuntimeSessionRecords(ctx.root)).length, 1);
});

test('manual attempt inserted under the lock blocks automatic retry at any tip (601-611)', async (t) => {
  const ctx = await interruptedV2(t);
  const { published, close } = await armEmptyRunnerLock(ctx.root);
  const attempt = ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.profile));
  attempt.catch(() => undefined);
  await published;
  const path = join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const manualSessionId = randomUUID();
  const manual: Record<string, unknown> = {
    ...raw,
    session_id: manualSessionId,
    attempt_id: createRuntimeAttemptId({
      dispatch_id: String(raw.dispatch_id),
      retry_of_session_id: ctx.handle.session_id,
      request_sha256: String(raw.request_sha256),
    }),
    attempt_number: 2,
    retry_of_session_id: ctx.handle.session_id,
    status: 'starting',
  };
  delete manual.recovered_at;
  delete manual.recovery_reason;
  delete manual.retry_trigger;
  delete manual.automatic_attempt_number;
  delete manual.automatic_retry_budget;
  writeFileSync(
    join(ctx.root, 'runtime-sessions', manualSessionId + '.json'),
    JSON.stringify(manual) + '\n', { mode: 0o600 },
  );
  await assert.rejects(attempt, new RegExp('tentativa manual.*ponta ' + manualSessionId));
  close();
  assert.equal(ctx.host.calls, 1);
});

test('recovered_at moved forward under the lock yields not-due on the reread (633-642)', async (t) => {
  const ctx = await interruptedV2(t);
  const { published, close } = await armEmptyRunnerLock(ctx.root);
  const attempt = ctx.adapter.autoRetry(ctx.handle.session_id, optionsFor(ctx.root, 2, ctx.profile));
  attempt.catch(() => undefined);
  await published;
  const path = join(ctx.root, 'runtime-sessions', ctx.handle.session_id + '.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  // relógio do adapter parado em ctx.clock.nowMs; recovered_at = agora do
  // adapter => vencimento = agora + 30 s (ordinal 1), nunca devido.
  raw.recovered_at = new Date(ctx.clock.nowMs).toISOString();
  writeFileSync(path, JSON.stringify(raw) + '\n', { mode: 0o600 });
  const result = await attempt;
  close();
  assert.equal(result.outcome, 'not-due');
  if (result.outcome !== 'not-due') throw new Error('esperado not-due');
  assert.equal(result.delay_seconds, 30);
  assert.equal(result.due_at, new Date(ctx.clock.nowMs + 30_000).toISOString());
  assert.equal(ctx.host.calls, 1);
});

test('persisted terminal record wins over the late host result in finish (994-995)', async (t) => {
  const root = await setup(t, { version: 1 });
  const host = new GateHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const handle = await adapter.start(optionsFor(root, 1));
  await host.started;
  const path = join(root, 'runtime-sessions', handle.session_id + '.json');
  const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  Object.assign(raw, {
    status: 'failed',
    finished_at: new Date().toISOString(),
    duration_ms: 5,
    exit_code: 1,
    runner_status: 'failed',
  });
  await writeFile(path, JSON.stringify(raw) + '\n', { mode: 0o600 });
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'failed');
  host.release();
  const events = await drain(adapter, handle);
  assert.equal(endStatus(events), 'failed');
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'failed');
});

test('persisted identity divergence at finish blocks finalization with fence warning (994-995)', async (t) => {
  const root = await setup(t, { version: 1 });
  const host = new GateHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const handle = await adapter.start(optionsFor(root, 1));
  await host.started;
  const path = join(root, 'runtime-sessions', handle.session_id + '.json');
  const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  raw.dispatch_id = 'b'.repeat(64);
  await writeFile(path, JSON.stringify(raw) + '\n', { mode: 0o600 });
  host.release();
  const events = await drain(adapter, handle);
  assert.equal(
    events.some((event) => event.type === 'text_delta' && event.text.includes('finalização bloqueada pelo fence')),
    true,
  );
  // nenhum terminal presumido: a sessão em memória segue não-terminal e o
  // registro adulterado permanece intacto em disco
  assert.equal(endStatus(events), 'starting');
  const persisted = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  assert.equal(persisted.dispatch_id, 'b'.repeat(64));
  assert.equal(persisted.status, 'starting');
});

test('corrupt ledger at finish keeps the terminal record and warns about pending audit (1057-1058)', async (t) => {
  const root = await setup(t, { version: 1 });
  const host = new GateHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const handle = await adapter.start(optionsFor(root, 1));
  await host.started;
  await writeFile(join(root, 'events', 'ledger.ndjson'), 'garbage-not-json\n', { mode: 0o600 });
  host.release();
  const events = await drain(adapter, handle);
  assert.equal(endStatus(events), 'succeeded');
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'succeeded');
  assert.equal(
    events.some((event) => event.type === 'text_delta' && event.text.includes('auditoria do término está pendente')),
    true,
  );
});

test('mutation lock tampered during finish warns and never removes a foreign lock (1073)', { timeout: 30_000 }, async (t) => {
  const root = await setup(t, { version: 1 });
  const host = new GateHost();
  const adapter = new SandboxedNdjsonRuntimeAdapter(host, probe);
  const handle = await adapter.start(optionsFor(root, 1));
  await host.started;
  // Segura o append da auditoria por até 2 s (dono vivo = este processo):
  // janela determinística com o lock de mutação retido pelo finish.
  await writeFile(join(root, 'events', 'ledger.ndjson.lock'), JSON.stringify({
    pid: process.pid,
    token: randomUUID(),
    acquired_at: new Date().toISOString(),
  }) + '\n', { mode: 0o600 });
  host.release();
  const mutationLock = join(root, 'runtime-locks', handle.session_id + '.lock');
  // Sincronia pelo conteúdo (AUTO-33): o arquivo nasce vazio no open(wx) e
  // o dono escreve o JSON em seguida; adulterar na mera existência podia
  // ser sobrescrito por essa escrita. Espera-se o lock parseável desta
  // operação antes de adulterar — mesmo deadline de 10 s da sondagem antiga.
  const deadline = Date.now() + 10_000;
  let finishLockReady = false;
  while (!finishLockReady && Date.now() < deadline) {
    try {
      const parsed = JSON.parse(readFileSync(mutationLock, 'utf8')) as { operation?: unknown; operation_id?: unknown };
      finishLockReady = parsed.operation === 'finish' && typeof parsed.operation_id === 'string';
    } catch { /* ausente, vazio ou escrita em curso: seguir sondando */ }
    if (!finishLockReady) await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.equal(finishLockReady, true);
  assert.equal(existsSync(mutationLock), true);
  writeFileSync(mutationLock, 'tampered\n', { mode: 0o600 });
  const events = await drain(adapter, handle);
  assert.equal(
    events.some((event) => event.type === 'text_delta' && event.text.includes('auditoria do término está pendente')),
    true,
  );
  assert.equal(
    events.some((event) => event.type === 'text_delta' && event.text.includes('lock de mutação não removido automaticamente')),
    true,
  );
  // o lock adulterado nunca é removido por quem não é o dono
  assert.equal(existsSync(mutationLock), true);
  assert.equal((await readRuntimeSessionRecord(root, handle.session_id)).status, 'succeeded');
});
