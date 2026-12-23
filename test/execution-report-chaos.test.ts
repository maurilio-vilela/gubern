import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { saveExecutionReport, type ExecutionReport } from '../src/execution-report.js';
import { saveGateCheckRecord, type GateCheckItem, type GateCheckRecord } from '../src/gate-registry.js';
import { createInitialReviewRecord, createReviewRecord, saveReviewRecord, type ReviewRecord } from '../src/review-adapter.js';
import { saveNewTaskPlan, type TaskPlan } from '../src/task-scheduler.js';

// Offline chaos/recovery suite for the persisted execution reports
// (GUB-010/GUB-017, Frente 80): the listing path (`listExecutionReports`,
// used by `integration evaluate`) already validates the whole set with the
// `report_id`×filename binding, private-record bounds (regular file, single
// link, 0600, ≤16 MiB) and the closed `parseExecutionReport` shape (closed
// fields, coherent counts/totals, per-file kind/hash coherence, no duplicate
// or escaping paths). The single-record reader (`report show` via
// `readExecutionReport`) is the suspect surface: it must not emit a healthy
// report detached from a corrupted set, under a mismatched filename, or
// through a hardlink — the same pattern corrected for `review show` in
// Frente 79 and for `plan show`/`runtime status` in Frentes 77/78.
// Corruption, truncation or cross-record tampering in `reports/`, in the
// addressed workspace or in any other, must close every existing reading of
// reports fail-closed: non-zero exit, empty stdout and byte-identical state,
// without exposing another workspace's record. `doctor`/`alerts` do not
// load reports (confirmed in `recovery-inspection.ts`, which has no report
// source), so a corrupted report leaves them healthy — proven as a control.
// Valid-shape cross-workspace relabeling (workspace/task swapped to another
// valid value, `generated_at` moved coherently) cannot be detected by shape
// validation — a coherently forged record is indistinguishable from
// legitimate state for a local reader — so those vectors are proven against
// the semantic reader that exists for exactly that binding: `integration
// evaluate` blocks them and never reports `no_impeding_evidence`. A
// well-formed but wrong file hash is likewise not re-verifiable locally
// (the report is a snapshot of a worktree that may legitimately have moved
// on); only its format and coherence are checked. No `report` (creation) or
// `review run` path is exercised over tampered state; the chaos proves the
// readings, as in Frentes 72/76/77/78/79. See docs/47 and docs/24.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_33333333-3333-4333-8333-333333333333';
const GATE_A = '61111111-1111-4111-8111-111111111111';
const REV_A = '71111111-1111-4111-8111-111111111111';
const REPORT_A = '81111111-1111-4111-8111-111111111111';
const REPORT_B = '82222222-2222-4222-8222-222222222222';
const REPORT_TWIN = '83333333-3333-4333-8333-333333333333';
const REPORT_ABSENT = '84444444-4444-4444-8444-444444444444';
const SHA = 'a'.repeat(64);
const SHA_B = 'd'.repeat(64);
const FIRMVS_SENTINEL = 'CHAOS80FIRMVS';
const DIALOGIX_SENTINEL = 'CHAOS80DIALOGIX';
const JUNK_MARKER = 'CHAOS80JUNKMARKER';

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

function reportRecordA(): ExecutionReport {
  return {
    schema_version: 1, report_id: REPORT_A, task_id: TASK_A, workspace_id: 'firmvs',
    branch: 'feat/example', base_commit: 'b'.repeat(40), head_commit: 'c'.repeat(40),
    generated_at: '2026-12-15T10:00:00.000Z', changed_file_count: 1, total_bytes: 4,
    files: [{ path: 'src/' + FIRMVS_SENTINEL + '.ts', git_status: 'committed', kind: 'file', size_bytes: 4, sha256: SHA }],
  };
}

function reportRecordB(): ExecutionReport {
  return {
    schema_version: 1, report_id: REPORT_B, task_id: TASK_B, workspace_id: 'dialogix',
    branch: 'feat/' + DIALOGIX_SENTINEL, base_commit: 'b'.repeat(40), head_commit: 'e'.repeat(40),
    generated_at: '2026-12-15T09:00:00.000Z', changed_file_count: 1, total_bytes: 2,
    files: [{ path: 'src/example.ts', git_status: 'M', kind: 'file', size_bytes: 2, sha256: SHA_B }],
  };
}

function gateRecordA(): GateCheckRecord {
  const item: GateCheckItem = {
    gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
    command_sha256: SHA, duration_ms: 1, exit_code: 0, signal: null,
    stdout_bytes: 0, stderr_bytes: 0,
  };
  return {
    schema_version: 1, check_id: GATE_A, task_id: TASK_A, workspace_id: 'firmvs',
    status: 'passed', started_at: '2026-12-15T10:20:00.000Z', finished_at: '2026-12-15T10:21:00.000Z',
    gates: [item],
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
    findings: [],
  });
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly reportAPath: string;
  readonly reportBPath: string;
}

// AUTO-34 (C9-INV nº 1, método C9-22): one shared fixture for the whole
// file instead of a fresh seed per vector. Top-level tests in this file
// run sequentially and every vector restores the bytes it corrupted
// (assertChaosCloses + the doctor/junk/semantic-tamper tests), so the
// healthy pass that opens each vector re-proves the previous restore; the
// file-level after() hook removes the tree once at the end. No assertion
// weakened: before/corrupted/after healthy passes are unchanged.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  const fixture = await sharedSeed?.catch(() => undefined);
  if (fixture) await rm(fixture.root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= seed();
  return sharedSeed;
}

// Seeds healthy coherent evidence through the store APIs themselves:
// firmvs TASK_A queued with report A (10:00) <- review completed (10:10)
// <- gate passed (10:20) is the addressed pair; dialogix TASK_B/report B
// are the other workspace whose records must never be exposed by firmvs
// readings.
async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-execution-report-chaos-'));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  await saveNewTaskPlan(state, makePlan(TASK_A, 'firmvs', FIRMVS_SENTINEL + ' objective'));
  await saveNewTaskPlan(state, makePlan(TASK_B, 'dialogix', DIALOGIX_SENTINEL + ' objective'));
  await saveExecutionReport(state, reportRecordA());
  await saveExecutionReport(state, reportRecordB());
  await saveGateCheckRecord(state, gateRecordA());
  const review = reviewRecordA();
  const reviewBase = {
    review_id: review.review_id, task_id: review.task_id, workspace_id: review.workspace_id,
    report_id: review.report_id, reviewer_id: review.reviewer_id, profile_id: review.profile_id,
    command_sha256: review.command_sha256, started_at: review.started_at,
  };
  await saveReviewRecord(state, createInitialReviewRecord(reviewBase));
  await saveReviewRecord(state, review);

  return {
    root,
    state,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    reportAPath: join(state, 'reports', REPORT_A + '.json'),
    reportBPath: join(state, 'reports', REPORT_B + '.json'),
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

// Healthy-path assertions covering every report reader below.
const HEALTHY: Record<string, { args: string[]; includes: string[]; excludes: string[] }> = {
  reportShowA: { args: ['report', 'show', REPORT_A], includes: [REPORT_A, FIRMVS_SENTINEL], excludes: [REPORT_B, DIALOGIX_SENTINEL] },
  reportShowB: { args: ['report', 'show', REPORT_B], includes: [REPORT_B, DIALOGIX_SENTINEL], excludes: [REPORT_A, FIRMVS_SENTINEL] },
  integration: { args: ['integration', 'evaluate', TASK_A, '--output', 'json'], includes: ['"no_impeding_evidence"', REPORT_A], excludes: [REPORT_B, DIALOGIX_SENTINEL] },
  doctor: { args: ['doctor'], includes: ['Recuperação local'], excludes: ['não foi possível inspecionar'] },
  alerts: { args: ['alerts', '--stale-after', '3600', '--output', 'json'], includes: ['total_alerts'], excludes: [] },
};

const REPORT_READERS = ['reportShowA', 'reportShowB', 'integration'];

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
// the original bytes and proves the healthy paths again.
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

test('healthy report readings are readable and workspace-isolated', async (t) => {
  const fixture = await sharedFixture();
  for (const reader of Object.keys(HEALTHY)) await assertReaderHealthy(fixture, reader);
});

test('report show of an absent report fails closed without writing state', async (t) => {
  const fixture = await sharedFixture();
  const before = await snapshotTree(fixture.state);
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(['report', 'show', REPORT_ABSENT], run.io);
  assert.equal(code, 1);
  assert.equal(run.output().stdout, '');
  assert.ok(run.output().stderr.includes('não encontrado'));
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

const reportVectors: Record<string, (fixture: ChaosFixture) => Promise<() => Promise<void>>> = {
  'JSON truncado': (f) => rewriteRaw(f.reportAPath, '{"schema_version":1,"report_id":"8111'),
  'arquivo vazio': (f) => rewriteRaw(f.reportAPath, ''),
  'não-objeto (array)': (f) => rewriteRaw(f.reportAPath, '[]\n'),
  'não-objeto (string)': (f) => rewriteRaw(f.reportAPath, '"relatorio"\n'),
  'registro acima de 16 MiB': (f) => rewriteRaw(f.reportAPath, 'x'.repeat(16 * 1024 * 1024 + 1)),
  'campo obrigatório removido': (f) => rewriteJson(f.reportAPath, (v) => { delete v.task_id; }),
  'campo extra no registro': (f) => rewriteJson(f.reportAPath, (v) => { v.extra = FIRMVS_SENTINEL; }),
  'schema_version divergente': (f) => rewriteJson(f.reportAPath, (v) => { v.schema_version = 2; }),
  'report_id divergente do nome do arquivo': (f) => rewriteJson(f.reportAPath, (v) => { v.report_id = REPORT_B; }),
  'report_id fora do formato': (f) => rewriteJson(f.reportAPath, (v) => { v.report_id = 'not-a-uuid'; }),
  'workspace_id fora do formato': (f) => rewriteJson(f.reportAPath, (v) => { v.workspace_id = 'Firmvs!'; }),
  'task_id fora do formato': (f) => rewriteJson(f.reportAPath, (v) => { v.task_id = 'not a task'; }),
  'branch vazia': (f) => rewriteJson(f.reportAPath, (v) => { v.branch = ''; }),
  'branch acima de 200 caracteres': (f) => rewriteJson(f.reportAPath, (v) => { v.branch = 'x'.repeat(201); }),
  'base_commit fora do formato': (f) => rewriteJson(f.reportAPath, (v) => { v.base_commit = 'xyz'; }),
  'head_commit truncado': (f) => rewriteJson(f.reportAPath, (v) => { v.head_commit = 'c'.repeat(39); }),
  'generated_at inválido': (f) => rewriteJson(f.reportAPath, (v) => { v.generated_at = 'não é uma data'; }),
  'generated_at não-canônico (sem milissegundos)': (f) => rewriteJson(f.reportAPath, (v) => { v.generated_at = '2026-12-15T10:00:00Z'; }),
  'generated_at não-canônico (só a data)': (f) => rewriteJson(f.reportAPath, (v) => { v.generated_at = '2026-12-15'; }),
  'generated_at numérico': (f) => rewriteJson(f.reportAPath, (v) => { v.generated_at = 1765792800000; }),
  'changed_file_count divergente da lista': (f) => rewriteJson(f.reportAPath, (v) => { v.changed_file_count = 0; }),
  'changed_file_count negativo': (f) => rewriteJson(f.reportAPath, (v) => { v.changed_file_count = -1; }),
  'changed_file_count string': (f) => rewriteJson(f.reportAPath, (v) => { v.changed_file_count = '1'; }),
  'total_bytes divergente da soma': (f) => rewriteJson(f.reportAPath, (v) => { v.total_bytes = 99; }),
  'total_bytes negativo': (f) => rewriteJson(f.reportAPath, (v) => { v.total_bytes = -1; }),
  'arquivo com path traversal': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].path = '../secret.ts'; }),
  'arquivo com path absoluto': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].path = '/etc/passwd'; }),
  'arquivo com segmento . no path': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].path = './src/example.ts'; }),
  'arquivo duplicado (contadores coerentes)': (f) => rewriteJson(f.reportAPath, (v) => {
    v.files.push({ ...v.files[0] });
    v.changed_file_count = 2;
    v.total_bytes = 8;
  }),
  'arquivo com git_status inválido': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].git_status = 'bogus'; }),
  'arquivo com kind inválido': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].kind = 'symlink'; }),
  'arquivo file sem sha256': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].sha256 = null; }),
  'arquivo com sha256 fora do formato': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].sha256 = 'xyz'; }),
  'arquivo directory com sha256': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].kind = 'directory'; }),
  'arquivo com size_bytes adulterado sem recalcular total': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].size_bytes = 5; }),
  'arquivo com size_bytes negativo': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].size_bytes = -1; }),
  'arquivo com campo extra': (f) => rewriteJson(f.reportAPath, (v) => { v.files[0].extra = 1; }),
  'arquivo sem path': (f) => rewriteJson(f.reportAPath, (v) => { delete v.files[0].path; }),
  'report do outro workspace corrompido': (f) => rewriteRaw(f.reportBPath, '{"schema_version":1,'),
};

for (const [name, corrupt] of Object.entries(reportVectors)) {
  test('report chaos closes readings: ' + name, async (t) => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, REPORT_READERS, corrupt);
  });
}

test('report chaos: conteúdos trocados entre arquivos fecham listagem e show', async (t) => {
  const fixture = await sharedFixture();
  const originalA = await readFile(fixture.reportAPath, 'utf8');
  const originalB = await readFile(fixture.reportBPath, 'utf8');
  await assertChaosCloses(fixture, REPORT_READERS, async () => {
    await writeFile(fixture.reportAPath, originalB, { mode: 0o600 });
    await writeFile(fixture.reportBPath, originalA, { mode: 0o600 });
    return async () => {
      await writeFile(fixture.reportAPath, originalA, { mode: 0o600 });
      await writeFile(fixture.reportBPath, originalB, { mode: 0o600 });
    };
  });
});

test('filesystem chaos: symlink, permissões amplas, hardlink, diretório disfarçado e diretório amplo fecham as leituras', async (t) => {
  const fixture = await sharedFixture();
  const twinPath = join(fixture.state, 'reports', REPORT_TWIN + '.json');
  const reportsDir = join(fixture.state, 'reports');

  // Symlink no lugar do registro endereçado.
  const originalReport = await readFile(fixture.reportAPath, 'utf8');
  await assertChaosCloses(fixture, REPORT_READERS, async () => {
    await rm(fixture.reportAPath);
    await symlink(fixture.reportBPath, fixture.reportAPath);
    return async () => {
      await rm(fixture.reportAPath, { force: true });
      await writeFile(fixture.reportAPath, originalReport, { mode: 0o600 });
    };
  });

  // Permissões amplas no registro endereçado.
  await assertChaosCloses(fixture, REPORT_READERS, async () => {
    await chmod(fixture.reportAPath, 0o644);
    return async () => { await chmod(fixture.reportAPath, 0o600); };
  });

  // Hardlink: mesmo inode sob outro nome válido (nlink != 1).
  await assertChaosCloses(fixture, REPORT_READERS, async () => {
    await link(fixture.reportAPath, twinPath);
    return async () => { await rm(twinPath, { force: true }); };
  });

  // Diretório com nome de registro.
  await assertChaosCloses(fixture, REPORT_READERS, async () => {
    await mkdir(twinPath);
    return async () => { await rm(twinPath, { recursive: true, force: true }); };
  });

  // Diretório reports/ com permissões amplas.
  await assertChaosCloses(fixture, REPORT_READERS, async () => {
    await chmod(reportsDir, 0o755);
    return async () => { await chmod(reportsDir, 0o700); };
  });
});

test('doctor e alerts não carregam reports: relatório corrompido não os afeta', async (t) => {
  const fixture = await sharedFixture();
  await assertReaderHealthy(fixture, 'doctor');
  await assertReaderHealthy(fixture, 'alerts');

  const restore = await rewriteRaw(fixture.reportAPath, '{"schema_version":1,');
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of ['doctor', 'alerts']) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 0, reader + ' deveria seguir saudável: ' + run.output().stderr);
    assert.ok(run.output().stdout.includes(HEALTHY[reader]!.includes[0]!));
    assert.equal(run.output().stdout.includes(REPORT_A), false, reader + ' emitiu report');
    assert.equal(run.output().stdout.includes(FIRMVS_SENTINEL), false, reader);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);
  await restore();
  await assertReaderHealthy(fixture, 'doctor');
  await assertReaderHealthy(fixture, 'alerts');
});

test('arquivos alheios ignorados não quebram nem são expostos pelas leituras', async (t) => {
  const fixture = await sharedFixture();
  const junkReport = join(fixture.state, 'reports', 'junk_file.json');
  await writeFile(junkReport, JSON.stringify({ marker: JUNK_MARKER }), { mode: 0o600 });
  await writeFile(join(fixture.state, 'reports', 'notes.txt'), JUNK_MARKER, { mode: 0o600 });
  for (const reader of [...REPORT_READERS, 'doctor', 'alerts']) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 0, reader + ': ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(JUNK_MARKER), false, reader);
  }
  await rm(junkReport);
  await rm(join(fixture.state, 'reports', 'notes.txt'));
});

test('adulteração cruzada semanticamente válida bloqueia integration evaluate (nunca libera)', async (t) => {
  const fixture = await sharedFixture();
  await assertReaderHealthy(fixture, 'integration');

  const cases: { name: string; path: string; mutate: (v: Record<string, any>) => void; reason: string }[] = [
    {
      name: 'report workspace trocado p/ dialogix',
      path: fixture.reportAPath,
      mutate: (v) => { v.workspace_id = 'dialogix'; },
      reason: 'cross_workspace_evidence',
    },
    {
      name: 'report task_id trocado p/ tarefa alheia',
      path: fixture.reportAPath,
      mutate: (v) => { v.task_id = TASK_B; },
      reason: 'reviewed_report_mismatch',
    },
    {
      name: 'generated_at movido p/ depois do gate',
      path: fixture.reportAPath,
      mutate: (v) => { v.generated_at = '2026-12-15T11:00:00.000Z'; },
      reason: 'gate_check_predates_reviewed_report',
    },
  ];

  for (const item of cases) {
    const restore = await rewriteJson(item.path, item.mutate);
    const corrupted = await snapshotTree(fixture.state);
    const { run, code } = await runReader(fixture, 'integration');
    assert.equal(code, 1, item.name + ' deveria bloquear: ' + run.output().stderr);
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
