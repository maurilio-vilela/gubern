import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectExecutionReport,
  executionReportFingerprint,
  executionReportSnapshotFingerprint,
  listExecutionReports,
  readExecutionReport,
  saveExecutionReport,
  type ExecutionReport,
} from '../src/execution-report.js';

// Direct-surface chaos for src/execution-report.ts (C7-05, GUB-017): the
// persisted/CLI surface is already covered by test/execution-report-chaos.test.ts
// (Frente 80) and the report-create path in cli.test.ts. This suite pins the
// direct forged-input surface: never a raw TypeError/SyntaxError/RangeError or
// OS error with an absolute path, never a coerced identity/kind, and a stable
// PT error instead. The ENOENT code contract of read/list (missing state =
// empty list; missing report = ENOENT for the CLI "não encontrado" mapping)
// is preserved without leaking the path in the message.

const REPORT_ID = '81111111-1111-4111-8111-111111111111';
const SHA = 'a'.repeat(64);

function validReport(): ExecutionReport {
  return {
    schema_version: 1,
    report_id: REPORT_ID,
    task_id: 'task_11111111-1111-4111-8111-111111111111',
    workspace_id: 'firmvs',
    branch: 'feat/example',
    base_commit: 'b'.repeat(40),
    head_commit: 'c'.repeat(40),
    generated_at: '2026-12-15T10:00:00.000Z',
    changed_file_count: 1,
    total_bytes: 4,
    files: [{ path: 'src/a.ts', git_status: 'M', kind: 'file', size_bytes: 4, sha256: SHA }],
  };
}

async function makeState(t: test.TestContext): Promise<{ root: string; state: string }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-execution-report-direct-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  await mkdir(state, { mode: 0o700 });
  return { root, state };
}

// Stable PT error: a plain Error (never TypeError/SyntaxError/RangeError),
// message matching, and no absolute tmp path leaked.
function stableError(pattern: RegExp, root?: string): (error: unknown) => boolean {
  return (error: unknown) => {
    assert.ok(error instanceof Error, 'esperava Error, veio ' + String(error));
    assert.equal(error instanceof TypeError, false, 'TypeError cru: ' + error.message);
    assert.equal(error instanceof SyntaxError, false, 'SyntaxError cru: ' + error.message);
    assert.equal(error instanceof RangeError, false, 'RangeError cru: ' + error.message);
    assert.match(error.message, pattern);
    if (root) assert.equal(error.message.includes(root), false, 'caminho absoluto vazou: ' + error.message);
    return true;
  };
}

test('fingerprints: null/undefined/array/circular fail with stable PT error, valid input unchanged', () => {
  assert.throws(() => executionReportFingerprint(null as unknown as ExecutionReport), stableError(/Relatório inválido/));
  assert.throws(() => executionReportFingerprint(undefined as unknown as ExecutionReport), stableError(/Relatório inválido/));
  assert.throws(() => executionReportFingerprint([] as unknown as ExecutionReport), stableError(/Relatório inválido/));
  assert.throws(() => executionReportSnapshotFingerprint(null as unknown as ExecutionReport), stableError(/Relatório inválido/));
  assert.throws(() => executionReportSnapshotFingerprint(undefined as unknown as ExecutionReport), stableError(/Relatório inválido/));
  const circular: Record<string, unknown> = { ...validReport() };
  circular.self = circular;
  assert.throws(() => executionReportFingerprint(circular as unknown as ExecutionReport), stableError(/Relatório inválido/));
  const circularFiles: unknown[] = [];
  circularFiles.push(circularFiles);
  assert.throws(
    () => executionReportSnapshotFingerprint({ ...validReport(), files: circularFiles } as unknown as ExecutionReport),
    stableError(/Relatório inválido/),
  );
  // Valid reports keep hashing deterministically (parity with persisted flow).
  assert.equal(executionReportFingerprint(validReport()), executionReportFingerprint(validReport()));
  assert.equal(executionReportSnapshotFingerprint(validReport()), executionReportSnapshotFingerprint(validReport()));
  assert.notEqual(executionReportFingerprint(validReport()), executionReportSnapshotFingerprint(validReport()));
});

test('save: kind forged as array/object is refused by exact type, never coerced, nothing written', async (t) => {
  const { state } = await makeState(t);
  const forgedKind = {
    ...validReport(),
    total_bytes: 0,
    files: [{ path: 'src/a.ts', git_status: 'M', kind: ['directory'], size_bytes: 0, sha256: null }],
  };
  await assert.rejects(
    saveExecutionReport(state, forgedKind as unknown as ExecutionReport),
    stableError(/inválida/),
  );
  const forgedObject = {
    ...validReport(),
    total_bytes: 0,
    files: [{ path: 'src/a.ts', git_status: 'M', kind: { toString: () => 'directory' }, size_bytes: 0, sha256: null }],
  };
  await assert.rejects(
    saveExecutionReport(state, forgedObject as unknown as ExecutionReport),
    stableError(/inválida/),
  );
  const entries = await readdir(join(state, 'reports')).catch(() => [] as string[]);
  assert.deepEqual(entries.filter((name) => !name.startsWith('.')), []);
});

test('save: sparse files array is refused closed and writes nothing', async (t) => {
  const { state } = await makeState(t);
  const sparse = new Array(1) as unknown[];
  await assert.rejects(
    saveExecutionReport(state, { ...validReport(), files: sparse } as unknown as ExecutionReport),
    stableError(/inválida/),
  );
  const entries = await readdir(join(state, 'reports')).catch(() => [] as string[]);
  assert.deepEqual(entries.filter((name) => !name.startsWith('.')), []);
});

test('save/read/list: impossible state directory fails stable PT without path leak', async (t) => {
  const { root, state } = await makeState(t);
  await assert.rejects(saveExecutionReport(null as unknown as string, validReport()), stableError(/Diretório de estado local/, root));
  await assert.rejects(saveExecutionReport(42 as unknown as string, validReport()), stableError(/Diretório de estado local/, root));
  await assert.rejects(saveExecutionReport(join(root, 'missing'), validReport()), stableError(/Diretório de estado local/, root));
  await assert.rejects(listExecutionReports(null as unknown as string), stableError(/Diretório de estado local/, root));
  await assert.rejects(listExecutionReports(42 as unknown as string), stableError(/Diretório de estado local/, root));
  await assert.rejects(
    readExecutionReport(join(state, 'reports', REPORT_ID + '.json'), 42 as unknown as string),
    stableError(/Diretório de estado local/, root),
  );
  await assert.rejects(
    readExecutionReport(null as unknown as string, state),
    stableError(/[Rr]elatório|Diretório/, root),
  );
  // Preserved contracts: missing state lists empty; valid save/read roundtrip.
  assert.deepEqual(await listExecutionReports(join(root, 'missing')), []);
  const target = await saveExecutionReport(state, validReport());
  assert.deepEqual(await readExecutionReport(target, state), validReport());
  assert.equal((await listExecutionReports(state)).length, 1);
});

test('read: corrupted JSON and missing report fail stable PT; ENOENT code preserved, no path leak', async (t) => {
  const { root, state } = await makeState(t);
  const target = await saveExecutionReport(state, validReport());
  await writeFile(target, '{bad json', { mode: 0o600 });
  await assert.rejects(readExecutionReport(target, state), stableError(/Relatório inválido|não pôde ser lido/, root));
  // Listing the same corrupted set already failed stable via local-records.
  await assert.rejects(listExecutionReports(state), stableError(/inválido/, root));

  await writeFile(target, JSON.stringify(validReport()), { mode: 0o600 });
  const missing = join(state, 'reports', '82222222-2222-4222-8222-222222222222.json');
  await assert.rejects(readExecutionReport(missing, state), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
    assert.equal(error.message.includes(root), false, 'caminho absoluto vazou: ' + error.message);
    assert.match(error.message, /Relatório|Diretório/);
    return true;
  });
  await assert.rejects(
    readExecutionReport(missing, join(root, 'missing-state')),
    stableError(/Diretório|Relatório/, root),
  );
  // Content on disk untouched by the failed reads.
  assert.match(await readFile(target, 'utf8'), /firmvs/);
});

test('collect: forged input fails stable PT before any effect, never raw error or path leak', async (t) => {
  const { root } = await makeState(t);
  const good = {
    task_id: 'task_11111111-1111-4111-8111-111111111111',
    workspace_id: 'firmvs',
    worktree_path: root,
    branch: 'feat/example',
    base_commit: 'b'.repeat(40),
  };
  const cases: Array<[string, unknown]> = [
    ['null', null],
    ['array', []],
    ['task number', { ...good, task_id: 42 }],
    ['task array coercion', { ...good, task_id: ['task_11111111-1111-4111-8111-111111111111'] }],
    ['workspace uppercase', { ...good, workspace_id: 'FIRMVS' }],
    ['workspace object', { ...good, workspace_id: {} }],
    ['branch control byte', { ...good, branch: 'feat/\u0007x' }],
    ['branch empty', { ...good, branch: '' }],
    ['base_commit array coercion', { ...good, base_commit: ['b'.repeat(40)] }],
    ['base_commit short', { ...good, base_commit: 'abc' }],
    ['worktree number', { ...good, worktree_path: 42 }],
    ['worktree missing', { ...good, worktree_path: join(root, 'missing-wt') }],
  ];
  for (const [name, input] of cases) {
    await assert.rejects(
      collectExecutionReport(input as never),
      stableError(/relatório|Relatório|Entrada|Worktree/, root),
      name,
    );
  }
});

test('collect: non-git directory fails with stable PT git error, no command/stderr/path leak', async (t) => {
  const { root } = await makeState(t);
  await assert.rejects(
    collectExecutionReport({
      task_id: 'task_11111111-1111-4111-8111-111111111111',
      workspace_id: 'firmvs',
      worktree_path: root,
      branch: 'feat/example',
      base_commit: 'b'.repeat(40),
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error instanceof TypeError, false);
      assert.match(error.message, /Git|relatório/);
      assert.equal(error.message.includes(root), false, 'caminho vazou: ' + error.message);
      assert.equal(error.message.includes('fatal:'), false, 'stderr cru vazou: ' + error.message);
      assert.equal(error.message.includes('Command failed'), false, 'erro cru de comando vazou: ' + error.message);
      return true;
    },
  );
});
