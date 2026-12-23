import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { saveExecutionReport } from '../src/execution-report.js';
import { saveGateCheckRecord, type GateCheckItem, type GateCheckRecord } from '../src/gate-registry.js';
import {
  createInitialReviewRecord,
  createReviewRecord,
  saveReviewRecord,
  type ReviewRecord,
} from '../src/review-adapter.js';
import { saveNewTaskPlan, type TaskPlan } from '../src/task-scheduler.js';

// Offline chaos/recovery suite for the persisted gate checks and reviews
// (GUB-009/GUB-010/GUB-017, Frente 79): both listings are validated as a
// whole before any filtered projection — record shape, filename binding
// (`check_id`/`review_id` belongs to its file), strict item/finding fields
// and terminal coherence the writers always produce (`running` without
// `finished_at`; terminal with `finished_at >= started_at` and, for gates,
// a verdict derivable from the required items) — and the single-record
// reader `review show` validates the whole listing before emitting the
// addressed record, like `plan show` (Frente 77) and `runtime status`
// (Frente 78). Corruption, truncation or cross-record tampering in
// `gate-checks/` or `reviews/`, in the addressed workspace or in any other,
// must close every existing reading of the affected kind fail-closed:
// non-zero exit, empty stdout and byte-identical state, without exposing
// another workspace's record. `doctor` is the deliberate exception: it
// degrades to not-inspected without emitting any record. Valid-shape
// cross-workspace relabeling (workspace/task swapped to another valid
// value, a blocking flag flipped) cannot be detected by shape validation —
// a coherently forged record is indistinguishable from legitimate state
// for a local reader — so those vectors are proven against the semantic
// reader that exists for exactly that binding: `integration evaluate`
// blocks them and never reports `no_impeding_evidence`. No `gate check`/
// `review run` path is exercised over tampered state; the chaos proves
// the readings, as in Frentes 72/76/77/78. See docs/47.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_33333333-3333-4333-8333-333333333333';
const GATE_A = '61111111-1111-4111-8111-111111111111';
const GATE_B = '62222222-2222-4222-8222-222222222222';
const GATE_TWIN = '63333333-3333-4333-8333-333333333333';
const REV_A = '71111111-1111-4111-8111-111111111111';
const REV_B = '72222222-2222-4222-8222-222222222222';
const REPORT_A = '81111111-1111-4111-8111-111111111111';
const SHA = 'a'.repeat(64);
const FIRMVS_SENTINEL = 'CHAOS79FIRMVS';
const DIALOGIX_SENTINEL = 'CHAOS79DIALOGIX';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [
    {
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
    {
      id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'dialogix-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

function makePlan(taskId: string, workspaceId: string, objective: string): TaskPlan {
  return {
    task_id: taskId,
    workspace_id: workspaceId,
    status: 'queued',
    dependencies: [],
    objective,
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only chaos fixture'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T09:00:00.000Z',
  };
}

function gateItem(overrides: Partial<GateCheckItem> = {}): GateCheckItem {
  return {
    gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
    command_sha256: SHA, duration_ms: 1, exit_code: 0, signal: null,
    stdout_bytes: 0, stderr_bytes: 0,
    ...overrides,
  };
}

function gateRecordA(): GateCheckRecord {
  return {
    schema_version: 1, check_id: GATE_A, task_id: TASK_A, workspace_id: 'firmvs',
    status: 'passed', started_at: '2026-12-15T10:20:00.000Z', finished_at: '2026-12-15T10:21:00.000Z',
    gates: [
      gateItem(),
      gateItem({ gate_id: 'lint', profile_id: 'lint', required: false, status: 'failed', exit_code: 1 }),
    ],
  };
}

function gateRecordB(): GateCheckRecord {
  return {
    schema_version: 1, check_id: GATE_B, task_id: TASK_B, workspace_id: 'dialogix',
    status: 'passed', started_at: '2026-12-15T09:00:00.000Z', finished_at: '2026-12-15T09:01:00.000Z',
    gates: [gateItem()],
  };
}

function reviewRecordA(): ReviewRecord {
  const base = {
    review_id: REV_A, task_id: TASK_A, workspace_id: 'firmvs', report_id: REPORT_A,
    reviewer_id: 'reviewer-1', profile_id: 'reviewer-profile', command_sha256: SHA,
    started_at: '2026-12-15T10:10:00.000Z',
  };
  return createReviewRecord({
    ...base,
    result: {
      status: 'completed', exit_code: 0, duration_ms: 1, command_sha256: SHA,
      signal: null, stdout_bytes: 0, stderr_bytes: 0, stdout: '', stderr: '',
    },
    findings: [{
      finding_id: 'F-1', severity: 'info', title: FIRMVS_SENTINEL + ' note',
      path: 'src/example.ts', line: 1, summary: 'non-blocking note', blocking: false,
    }],
  });
}

function reviewRecordB(): ReviewRecord {
  const base = {
    review_id: REV_B, task_id: TASK_B, workspace_id: 'dialogix', report_id: REPORT_A,
    reviewer_id: 'reviewer-2', profile_id: 'reviewer-profile', command_sha256: SHA,
    started_at: '2026-12-15T09:10:00.000Z',
  };
  return createReviewRecord({
    ...base,
    result: {
      status: 'completed', exit_code: 0, duration_ms: 1, command_sha256: SHA,
      signal: null, stdout_bytes: 0, stderr_bytes: 0, stdout: '', stderr: '',
    },
    findings: [],
  });
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly gateAPath: string;
  readonly gateBPath: string;
  readonly reviewAPath: string;
  readonly reviewBPath: string;
}

// Seeds healthy coherent evidence through the store APIs themselves:
// firmvs TASK_A queued with report (10:00) <- review completed (10:10,
// one non-blocking finding) <- gate passed (10:20, required ok, optional
// lint failed) is the addressed pair; dialogix GATE_B/REV_B are the other
// workspace whose records must never be exposed by firmvs readings.
// C9-22: one shared fixture for the whole file instead of a fresh seed per
// vector. Top-level tests in this file run sequentially and every vector
// restores the bytes it corrupted (assertChaosCloses + the doctor/junk/
// semantic-tamper tests), so the healthy pass that opens each vector
// re-proves the previous restore; the file-level after() hook removes the
// tree once at the end.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  const fixture = await sharedSeed?.catch(() => undefined);
  if (fixture) await rm(fixture.root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= seed();
  return sharedSeed;
}

async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gate-review-chaos-'));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  await saveNewTaskPlan(state, makePlan(TASK_A, 'firmvs', FIRMVS_SENTINEL + ' objective'));
  await saveNewTaskPlan(state, makePlan(TASK_B, 'dialogix', DIALOGIX_SENTINEL + ' objective'));
  await saveExecutionReport(state, {
    schema_version: 1, report_id: REPORT_A, task_id: TASK_A, workspace_id: 'firmvs',
    branch: 'feat/example', base_commit: 'b'.repeat(40), head_commit: 'c'.repeat(40),
    generated_at: '2026-12-15T10:00:00.000Z', changed_file_count: 0, total_bytes: 0, files: [],
  });
  await saveGateCheckRecord(state, gateRecordA());
  await saveGateCheckRecord(state, gateRecordB());
  for (const record of [reviewRecordA(), reviewRecordB()]) {
    const base = {
      review_id: record.review_id, task_id: record.task_id, workspace_id: record.workspace_id,
      report_id: record.report_id, reviewer_id: record.reviewer_id, profile_id: record.profile_id,
      command_sha256: record.command_sha256, started_at: record.started_at,
    };
    await saveReviewRecord(state, createInitialReviewRecord(base));
    await saveReviewRecord(state, record);
  }

  return {
    root,
    state,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    gateAPath: join(state, 'gate-checks', GATE_A + '.json'),
    gateBPath: join(state, 'gate-checks', GATE_B + '.json'),
    reviewAPath: join(state, 'reviews', REV_A + '.json'),
    reviewBPath: join(state, 'reviews', REV_B + '.json'),
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && !entry.isSymbolicLink()) files.set(relative(directory, path), await readFile(path, 'utf8'));
      else files.set(relative(directory, path), '<non-regular>');
    }
  };
  await walk(directory);
  return files;
}

// Healthy-path assertions covering every reader group below.
const HEALTHY: Record<string, { args: string[]; includes: string[]; excludes: string[] }> = {
  gateChecks: { args: ['gate', 'checks', '--output', 'json'], includes: [GATE_A, GATE_B], excludes: [] },
  gateChecksFirmvs: { args: ['gate', 'checks', '--workspace', 'firmvs', '--output', 'json'], includes: [GATE_A], excludes: [GATE_B, TASK_B] },
  gateChecksTaskStatus: { args: ['gate', 'checks', '--task', TASK_A, '--status', 'passed', '--output', 'json'], includes: [GATE_A], excludes: [GATE_B] },
  reviewHistory: { args: ['review', 'history', '--output', 'json'], includes: [REV_A, REV_B], excludes: [] },
  reviewHistoryFirmvs: { args: ['review', 'history', '--workspace', 'firmvs', '--output', 'json'], includes: [REV_A], excludes: [REV_B, TASK_B] },
  reviewHistoryTaskStatus: { args: ['review', 'history', '--task', TASK_A, '--status', 'completed', '--output', 'json'], includes: [REV_A], excludes: [REV_B] },
  reviewShowA: { args: ['review', 'show', REV_A], includes: [REV_A, FIRMVS_SENTINEL], excludes: [REV_B, TASK_B] },
  reviewShowB: { args: ['review', 'show', REV_B], includes: [REV_B], excludes: [REV_A, FIRMVS_SENTINEL] },
  integration: { args: ['integration', 'evaluate', TASK_A, '--output', 'json'], includes: ['no_impeding_evidence'], excludes: [REV_B, GATE_B] },
  alerts: { args: ['alerts', '--stale-after', '3600', '--output', 'json'], includes: ['total_alerts'], excludes: [] },
  doctor: { args: ['doctor'], includes: ['Recuperação local'], excludes: ['não foi possível inspecionar'] },
};

const GATE_READERS = ['gateChecks', 'gateChecksFirmvs', 'gateChecksTaskStatus', 'integration', 'alerts'];
const REVIEW_READERS = [
  'reviewHistory', 'reviewHistoryFirmvs', 'reviewHistoryTaskStatus',
  'reviewShowA', 'reviewShowB', 'integration', 'alerts',
];

async function runReader(fixture: ChaosFixture, reader: string) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(HEALTHY[reader]!.args, run.io);
  return { run, code };
}

async function assertReaderHealthy(fixture: ChaosFixture, reader: string): Promise<string> {
  const { run, code } = await runReader(fixture, reader);
  assert.equal(code, 0, reader + ': ' + run.output().stderr);
  for (const expected of HEALTHY[reader]!.includes) assert.ok(run.output().stdout.includes(expected), reader + ' sem ' + expected);
  for (const forbidden of HEALTHY[reader]!.excludes) assert.equal(run.output().stdout.includes(forbidden), false, reader + ' vazou ' + forbidden);
  return run.output().stdout;
}

// Runs the healthy reads of the group, applies the corruption, proves every
// reader of the group closes fail-closed (non-zero exit, empty stdout, no
// record of the other workspace exposed, byte-identical state), restores
// the original bytes and proves the healthy paths again. `doctor` is
// proven separately as the deliberate degrade-without-emitting exception.
async function assertChaosCloses(
  fixture: ChaosFixture,
  readers: readonly string[],
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
): Promise<void> {
  for (const reader of readers) await assertReaderHealthy(fixture, reader);

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of readers) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 1, reader + ' deveria falhar fechado; stdout=' + JSON.stringify(run.output().stdout));
    assert.equal(run.output().stdout, '', reader);
    assert.notEqual(run.output().stderr, '', reader);
    assert.equal(run.output().stderr.includes(FIRMVS_SENTINEL), false, reader);
    assert.equal(run.output().stderr.includes(DIALOGIX_SENTINEL), false, reader);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  for (const reader of readers) await assertReaderHealthy(fixture, reader);
}

async function rewriteJson(path: string, mutate: (value: Record<string, any>) => void): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  const value = JSON.parse(original) as Record<string, any>;
  mutate(value);
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

async function rewriteRaw(path: string, content: string): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  await writeFile(path, content, { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

test('healthy gate/review readings are readable and workspace-isolated', async (t) => {
  const fixture = await sharedFixture();
  for (const reader of Object.keys(HEALTHY)) await assertReaderHealthy(fixture, reader);
});

const gateVectors: Record<string, (fixture: ChaosFixture) => Promise<() => Promise<void>>> = {
  'JSON truncado': (f) => rewriteRaw(f.gateAPath, '{"schema_version":1,"check_id":"6111'),
  'arquivo vazio': (f) => rewriteRaw(f.gateAPath, ''),
  'não-objeto (array)': (f) => rewriteRaw(f.gateAPath, '[]\n'),
  'registro acima de 256 KiB': (f) => rewriteRaw(f.gateAPath, 'x'.repeat(300 * 1024)),
  'campo obrigatório removido': (f) => rewriteJson(f.gateAPath, (v) => { delete v.task_id; }),
  'campo extra no registro': (f) => rewriteJson(f.gateAPath, (v) => { v.extra = FIRMVS_SENTINEL; }),
  'check_id divergente do nome do arquivo': (f) => rewriteJson(f.gateAPath, (v) => { v.check_id = GATE_B; }),
  'workspace_id fora do formato': (f) => rewriteJson(f.gateAPath, (v) => { v.workspace_id = 'Firmvs!'; }),
  'task_id fora do formato': (f) => rewriteJson(f.gateAPath, (v) => { v.task_id = 'not a task'; }),
  'status inválido': (f) => rewriteJson(f.gateAPath, (v) => { v.status = 'approved'; }),
  'item com status inválido': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].status = 'bogus'; }),
  'item com required não-booleano': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].required = 'yes'; }),
  'item sem command_sha256': (f) => rewriteJson(f.gateAPath, (v) => { delete v.gates[0].command_sha256; }),
  'item com command_sha256 fora do formato': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].command_sha256 = 'xyz'; }),
  'item com campo extra': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].extra = 1; }),
  'item com gate_id duplicado': (f) => rewriteJson(f.gateAPath, (v) => { v.gates.push({ ...v.gates[0] }); }),
  'item com duration_ms negativo': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].duration_ms = -1; }),
  'item com stdout_bytes negativo': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].stdout_bytes = -1; }),
  'item com exit_code string': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].exit_code = '0'; }),
  'item com signal não-string': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].signal = 123; }),
  'passed com gate obrigatório falho': (f) => rewriteJson(f.gateAPath, (v) => { v.gates[0].status = 'failed'; v.gates[0].exit_code = 1; }),
  'failed sem gate obrigatório falho': (f) => rewriteJson(f.gateAPath, (v) => { v.status = 'failed'; }),
  'terminal sem finished_at': (f) => rewriteJson(f.gateAPath, (v) => { delete v.finished_at; }),
  'finished_at anterior ao início': (f) => rewriteJson(f.gateAPath, (v) => { v.finished_at = '2026-12-15T09:00:00.000Z'; }),
  'running com finished_at': (f) => rewriteJson(f.gateAPath, (v) => { v.status = 'running'; }),
  'terminal sem itens': (f) => rewriteJson(f.gateAPath, (v) => { v.gates = []; }),
  'gate do outro workspace corrompido': (f) => rewriteRaw(f.gateBPath, '{"schema_version":1,'),
  'gate obrigatório rebaixado p/ opcional em check failed': async (f) => {
    const original = await readFile(f.gateAPath, 'utf8');
    const value = JSON.parse(original) as Record<string, any>;
    value.status = 'failed';
    value.gates[0].status = 'failed';
    value.gates[0].exit_code = 1;
    value.gates[0].required = false;
    await writeFile(f.gateAPath, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    return async () => { await writeFile(f.gateAPath, original, { mode: 0o600 }); };
  },
};

for (const [name, corrupt] of Object.entries(gateVectors)) {
  test('gate check chaos closes readings: ' + name, async (t) => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, GATE_READERS, corrupt);
  });
}

const reviewVectors: Record<string, (fixture: ChaosFixture) => Promise<() => Promise<void>>> = {
  'JSON truncado': (f) => rewriteRaw(f.reviewAPath, '{"schema_version":1,"review_id":"7111'),
  'arquivo vazio': (f) => rewriteRaw(f.reviewAPath, ''),
  'não-objeto (array)': (f) => rewriteRaw(f.reviewAPath, '[]\n'),
  'campo obrigatório removido': (f) => rewriteJson(f.reviewAPath, (v) => { delete v.reviewer_id; }),
  'campo extra no registro': (f) => rewriteJson(f.reviewAPath, (v) => { v.extra = FIRMVS_SENTINEL; }),
  'review_id divergente do nome do arquivo': (f) => rewriteJson(f.reviewAPath, (v) => { v.review_id = REV_B; }),
  'review_id fora do formato': (f) => rewriteJson(f.reviewAPath, (v) => { v.review_id = 'not-a-uuid'; }),
  'workspace_id fora do formato': (f) => rewriteJson(f.reviewAPath, (v) => { v.workspace_id = 'Dialogix!'; }),
  'status completed com runner not_started': (f) => rewriteJson(f.reviewAPath, (v) => { v.runner_status = 'not_started'; }),
  'findings em review não-completed': (f) => rewriteJson(f.reviewAPath, (v) => { v.status = 'failed'; v.runner_status = 'failed'; v.exit_code = 1; }),
  'finished_at anterior ao início': (f) => rewriteJson(f.reviewAPath, (v) => { v.finished_at = '2026-12-15T09:00:00.000Z'; }),
  'terminal sem finished_at': (f) => rewriteJson(f.reviewAPath, (v) => { delete v.finished_at; }),
  'command_sha256 fora do formato': (f) => rewriteJson(f.reviewAPath, (v) => { v.command_sha256 = 'xyz'; }),
  'finding com severity inválida': (f) => rewriteJson(f.reviewAPath, (v) => { v.findings[0].severity = 'urgent'; }),
  'finding sem title': (f) => rewriteJson(f.reviewAPath, (v) => { delete v.findings[0].title; }),
  'finding com campo extra': (f) => rewriteJson(f.reviewAPath, (v) => { v.findings[0].extra = 1; }),
  'finding com path traversal': (f) => rewriteJson(f.reviewAPath, (v) => { v.findings[0].path = '../secret.ts'; }),
  'finding com blocking não-booleano': (f) => rewriteJson(f.reviewAPath, (v) => { v.findings[0].blocking = 'false'; }),
  'finding duplicado': (f) => rewriteJson(f.reviewAPath, (v) => { v.findings.push({ ...v.findings[0] }); }),
  'finding com resumo suspeito (credencial)': (f) => rewriteJson(f.reviewAPath, (v) => { v.findings[0].summary = 'api_key: abcdefgh123456'; }),
  'review do outro workspace corrompida': (f) => rewriteRaw(f.reviewBPath, '{"schema_version":1,'),
};

for (const [name, corrupt] of Object.entries(reviewVectors)) {
  test('review chaos closes readings: ' + name, async (t) => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, REVIEW_READERS, corrupt);
  });
}

test('review chaos: conteúdos trocados entre arquivos fecham listagem e show', async (t) => {
  const fixture = await sharedFixture();
  const originalA = await readFile(fixture.reviewAPath, 'utf8');
  const originalB = await readFile(fixture.reviewBPath, 'utf8');
  await assertChaosCloses(fixture, REVIEW_READERS, async () => {
    await writeFile(fixture.reviewAPath, originalB, { mode: 0o600 });
    await writeFile(fixture.reviewBPath, originalA, { mode: 0o600 });
    return async () => {
      await writeFile(fixture.reviewAPath, originalA, { mode: 0o600 });
      await writeFile(fixture.reviewBPath, originalB, { mode: 0o600 });
    };
  });
});

test('gate chaos: arquivo trocado com o outro workspace fecha as leituras', async (t) => {
  const fixture = await sharedFixture();
  const originalA = await readFile(fixture.gateAPath, 'utf8');
  const originalB = await readFile(fixture.gateBPath, 'utf8');
  await assertChaosCloses(fixture, GATE_READERS, async () => {
    await writeFile(fixture.gateAPath, originalB, { mode: 0o600 });
    await writeFile(fixture.gateBPath, originalA, { mode: 0o600 });
    return async () => {
      await writeFile(fixture.gateAPath, originalA, { mode: 0o600 });
      await writeFile(fixture.gateBPath, originalB, { mode: 0o600 });
    };
  });
});

test('filesystem chaos: symlink, permissões amplas, hardlink e diretório disfarçado fecham as leituras', async (t) => {
  const fixture = await sharedFixture();
  const twinPath = join(fixture.state, 'gate-checks', GATE_TWIN + '.json');

  // Symlink no lugar do registro endereçado.
  const originalGate = await readFile(fixture.gateAPath, 'utf8');
  await assertChaosCloses(fixture, GATE_READERS, async () => {
    await rm(fixture.gateAPath);
    await symlink(fixture.gateBPath, fixture.gateAPath);
    return async () => {
      await rm(fixture.gateAPath, { force: true });
      await writeFile(fixture.gateAPath, originalGate, { mode: 0o600 });
    };
  });

  // Permissões amplas no registro de review.
  await assertChaosCloses(fixture, REVIEW_READERS, async () => {
    await chmod(fixture.reviewAPath, 0o644);
    return async () => { await chmod(fixture.reviewAPath, 0o600); };
  });

  // Hardlink: mesmo inode sob outro nome válido (nlink != 1).
  await assertChaosCloses(fixture, GATE_READERS, async () => {
    await link(fixture.gateAPath, twinPath);
    return async () => { await rm(twinPath, { force: true }); };
  });

  // Diretório com nome de registro.
  await assertChaosCloses(fixture, GATE_READERS, async () => {
    await mkdir(twinPath);
    return async () => { await rm(twinPath, { recursive: true, force: true }); };
  });
});

test('doctor degrada para não-inspecionado sem emitir registros sobre gate/review corrompidos', async (t) => {
  const fixture = await sharedFixture();
  await assertReaderHealthy(fixture, 'doctor');

  for (const path of [fixture.gateAPath, fixture.reviewAPath]) {
    const original = await readFile(path, 'utf8');
    await writeFile(path, '{"schema_version":1,', { mode: 0o600 });
    const corrupted = await snapshotTree(fixture.state);
    const { run, code } = await runReader(fixture, 'doctor');
    assert.equal(code, 0, 'doctor degrada com exit 0: ' + run.output().stderr);
    assert.ok(run.output().stdout.includes('não foi possível inspecionar'));
    for (const id of [GATE_A, GATE_B, REV_A, REV_B, TASK_A, TASK_B, FIRMVS_SENTINEL]) {
      assert.equal(run.output().stdout.includes(id), false, 'doctor vazou ' + id);
    }
    assert.deepEqual(await snapshotTree(fixture.state), corrupted);
    await writeFile(path, original, { mode: 0o600 });
    await assertReaderHealthy(fixture, 'doctor');
  }
});

test('arquivos alheios ignorados não quebram nem são expostos pelas leituras', async (t) => {
  const fixture = await sharedFixture();
  const junkGate = join(fixture.state, 'gate-checks', 'junk_file.json');
  const junkReview = join(fixture.state, 'reviews', 'lixo.json');
  await writeFile(junkGate, JSON.stringify({ sentinel: FIRMVS_SENTINEL }), { mode: 0o600 });
  await writeFile(junkReview, DIALOGIX_SENTINEL, { mode: 0o600 });
  await writeFile(join(fixture.state, 'gate-checks', 'notes.txt'), FIRMVS_SENTINEL, { mode: 0o600 });
  for (const reader of [...GATE_READERS, ...REVIEW_READERS, 'doctor']) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 0, reader + ': ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(FIRMVS_SENTINEL) && reader !== 'reviewShowA', false, reader);
    assert.equal(run.output().stdout.includes(DIALOGIX_SENTINEL), false, reader);
  }
  await rm(junkGate);
  await rm(junkReview);
  await rm(join(fixture.state, 'gate-checks', 'notes.txt'));
});

test('adulteração cruzada semanticamente válida bloqueia integration evaluate (nunca libera)', async (t) => {
  const fixture = await sharedFixture();
  await assertReaderHealthy(fixture, 'integration');

  const cases: { name: string; path: string; mutate: (v: Record<string, any>) => void; reason: string }[] = [
    {
      name: 'gate workspace trocado p/ dialogix',
      path: fixture.gateAPath,
      mutate: (v) => { v.workspace_id = 'dialogix'; },
      reason: 'cross_workspace_evidence',
    },
    {
      name: 'gate task_id trocado p/ tarefa alheia',
      path: fixture.gateAPath,
      mutate: (v) => { v.task_id = TASK_B; },
      reason: 'missing_gate_check',
    },
    {
      name: 'review workspace trocada p/ dialogix',
      path: fixture.reviewAPath,
      mutate: (v) => { v.workspace_id = 'dialogix'; },
      reason: 'cross_workspace_evidence',
    },
    {
      name: 'finding informativa promovida a impeditiva',
      path: fixture.reviewAPath,
      mutate: (v) => { v.findings[0].blocking = true; },
      reason: 'blocking_review_findings',
    },
  ];

  for (const item of cases) {
    const restore = await rewriteJson(item.path, item.mutate);
    const corrupted = await snapshotTree(fixture.state);
    const { run, code } = await runReader(fixture, 'integration');
    assert.equal(code, 1, item.name + ' deveria bloquear: ' + run.output().stdout);
    const evaluation = JSON.parse(run.output().stdout) as Record<string, any>;
    assert.notEqual(evaluation.verdict, 'no_impeding_evidence', item.name);
    assert.equal(evaluation.integration_authorized, false, item.name);
    assert.ok((evaluation.reasons as string[]).includes(item.reason),
      item.name + ': motivos=' + JSON.stringify(evaluation.reasons));
    assert.equal(run.output().stdout.includes(DIALOGIX_SENTINEL), false, item.name);
    assert.deepEqual(await snapshotTree(fixture.state), corrupted);
    await restore();
    await assertReaderHealthy(fixture, 'integration');
  }
});
