import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  collectExecutionReport,
  executionReportFingerprint,
  executionReportSnapshotFingerprint,
  listExecutionReports,
  readExecutionReport,
  saveExecutionReport,
  type ExecutionReport,
} from '../src/execution-report.js';

// AUTO-39 (GUB-017, C9-INV nº 1): persist the validated `worktree_path` in
// the execution report. New reports are schema v2 carrying the exact
// (realpath-validated) worktree path; schema v1 reports (11 closed keys, no
// path) stay readable/coexistent — the readers (`report show`, `review run`
// via read, `integration evaluate` via list) never keyed on the schema
// literal, only on task/workspace/report identity. The snapshot
// fingerprint deliberately excludes provenance (schema + path), so a v1
// persisted report still matches a freshly collected v2 snapshot in
// `review run`; the full fingerprint includes them.

const execFileAsync = promisify(execFile);
const REPORT_A = '81111111-1111-4111-8111-111111111111';
const REPORT_B = '82222222-2222-4222-8222-222222222222';
const SHA = 'a'.repeat(64);
const TASK_ID = 'task_11111111-1111-4111-8111-111111111111';
const FAKE_WORKTREE = '/tmp/gubern-auto39-fake-worktree';

function validV1(reportId: string = REPORT_A): ExecutionReport {
  return {
    schema_version: 1,
    report_id: reportId,
    task_id: TASK_ID,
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

function validV2(reportId: string = REPORT_B, worktreePath: string = FAKE_WORKTREE): ExecutionReport {
  return {
    ...validV1(reportId),
    schema_version: 2,
    worktree_path: worktreePath,
  } as unknown as ExecutionReport;
}

function stableInvalid(pattern: RegExp): (error: unknown) => boolean {
  return (error: unknown) => {
    assert.ok(error instanceof Error, 'esperava Error, veio ' + String(error));
    assert.equal(error instanceof TypeError, false, 'TypeError cru: ' + error.message);
    assert.match(error.message, pattern);
    return true;
  };
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'GUBERN Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'GUBERN Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
    encoding: 'utf8',
  });
  return stdout;
}

async function makeState(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-auto39-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  await mkdir(state);
  return state;
}

async function rewriteJson(path: string, mutate: (value: Record<string, unknown>) => void): Promise<void> {
  const value = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  mutate(value);
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

test('collect persists worktree_path as schema v2 and the saved report round-trips', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-auto39-repo-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await mkdir(repo);
  await git(repo, ['init', '-q', '-b', 'main']);
  await writeFile(join(repo, 'base.txt'), 'base\n');
  await git(repo, ['add', 'base.txt']);
  await git(repo, ['commit', '-q', '-m', 'base']);
  const base = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  const repoReal = await realpath(repo);
  await writeFile(join(repo, 'changed.txt'), 'changed\n');

  const report = await collectExecutionReport({
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    worktree_path: repoReal,
    branch: 'feat/example',
    base_commit: base,
  });
  assert.equal(report.schema_version, 2);
  const collected = report as unknown as Record<string, unknown>;
  assert.equal(collected.worktree_path, repoReal);

  const state = await makeState(t);
  const target = await saveExecutionReport(state, report);
  const raw = JSON.parse(await readFile(target, 'utf8')) as Record<string, unknown>;
  assert.equal(raw.schema_version, 2);
  assert.equal(raw.worktree_path, repoReal);
  assert.deepEqual(await readExecutionReport(target, state), report);
  const listed = await listExecutionReports(state);
  assert.equal(listed.length, 1);
  assert.deepEqual(listed[0], report);
});

test('schema v1 reports stay readable without worktree_path and coexist with v2 in the listing', async (t) => {
  const state = await makeState(t);
  const v1Path = await saveExecutionReport(state, validV1());
  const v2 = validV2(REPORT_B);
  const v2Path = await saveExecutionReport(state, v2);

  const rawV1 = JSON.parse(await readFile(v1Path, 'utf8')) as Record<string, unknown>;
  assert.equal(rawV1.schema_version, 1);
  assert.equal('worktree_path' in rawV1, false);
  const readV1 = await readExecutionReport(v1Path, state);
  assert.equal(readV1.schema_version, 1);
  assert.equal('worktree_path' in readV1, false);

  const rawV2 = JSON.parse(await readFile(v2Path, 'utf8')) as Record<string, unknown>;
  assert.equal(rawV2.schema_version, 2);
  assert.equal(rawV2.worktree_path, FAKE_WORKTREE);
  assert.deepEqual(await readExecutionReport(v2Path, state), v2);

  const listed = await listExecutionReports(state);
  assert.deepEqual(listed.map((item) => item.report_id).sort(), [REPORT_A, REPORT_B].sort());
});

test('snapshot fingerprint ignores schema/provenance while the full fingerprint binds them', () => {
  const v1 = validV1(REPORT_A);
  const v2 = validV2(REPORT_A);
  assert.equal(executionReportSnapshotFingerprint(v2), executionReportSnapshotFingerprint(v1));
  assert.notEqual(executionReportFingerprint(v2), executionReportFingerprint(v1));
});

const forgedVectors: Record<string, (value: Record<string, unknown>) => void> = {
  'v2 sem worktree_path': (v) => { delete v.worktree_path; },
  'v2 worktree_path relativo': (v) => { v.worktree_path = 'relative/worktree'; },
  'v2 worktree_path vazio': (v) => { v.worktree_path = ''; },
  'v2 worktree_path com controle': (v) => { v.worktree_path = '/tmp/a\nb'; },
  'v2 worktree_path acima de 4096 bytes': (v) => { v.worktree_path = '/' + 'a'.repeat(5000); },
  'v2 worktree_path nao-string': (v) => { v.worktree_path = 42; },
  'schema_version 3 com worktree_path': (v) => { v.schema_version = 3; },
};

for (const [name, mutate] of Object.entries(forgedVectors)) {
  test(`forged persisted report rejected fail-closed: ${name}`, async (t) => {
    const state = await makeState(t);
    const target = await saveExecutionReport(state, validV2(REPORT_A));
    await rewriteJson(target, mutate);
    await assert.rejects(readExecutionReport(target, state), stableInvalid(/inválida/));
    await assert.rejects(listExecutionReports(state), stableInvalid(/inválida/));
  });
}

test('forged persisted report rejected fail-closed: v1 com chave worktree_path extra', async (t) => {
  const state = await makeState(t);
  const target = await saveExecutionReport(state, validV1(REPORT_A));
  await rewriteJson(target, (v) => { v.worktree_path = FAKE_WORKTREE; });
  await assert.rejects(readExecutionReport(target, state), stableInvalid(/inválida/));
  await assert.rejects(listExecutionReports(state), stableInvalid(/inválida/));
});

test('save rejects a forged v2 report with relative worktree_path before writing', async (t) => {
  const state = await makeState(t);
  await assert.rejects(
    saveExecutionReport(state, validV2(REPORT_A, 'relative/worktree')),
    stableInvalid(/Estrutura do relatório inválida/),
  );
  assert.deepEqual(await listExecutionReports(state), []);
});
