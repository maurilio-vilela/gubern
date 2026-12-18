import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  collectExecutionReport,
  readExecutionReport,
  saveExecutionReport,
  type ExecutionReport,
} from '../src/execution-report.js';

// AUTO-12 (GUB-017, C8-INV nº 2): direct pins for the branches of
// src/execution-report.ts left uncovered after the C7-05 hardening
// (90,72% of lines in the union of the exercising suites measured before
// this file; 91,10% in the full-suite union of Frente 186). The persisted
// and CLI surfaces stay covered by execution-report-chaos/direct-chaos and
// cli.test.ts; this suite adds only the missing behaviours, driven through
// the public direct surface with a real local git repository in a temp
// directory (no network, no real credential, no VPS). Everything is
// deterministic: no concurrent-writer loops, no timing races.

const execFileAsync = promisify(execFile);
const REPORT_ID = '81111111-1111-4111-8111-111111111111';
const OTHER_ID = '82222222-2222-4222-8222-222222222222';
const SHA = 'a'.repeat(64);
const TASK_ID = 'task_11111111-1111-4111-8111-111111111111';

function validReport(): ExecutionReport {
  return {
    schema_version: 1,
    report_id: REPORT_ID,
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

// A real local repository with one base commit; returns the realpath of the
// worktree (collect requires worktree_path === realpath(worktree_path)).
async function makeRepo(t: test.TestContext): Promise<{ root: string; repo: string; base: string }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-execution-report-cov-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  await mkdir(repo);
  await git(repo, ['init', '-q', '-b', 'main']);
  await writeFile(join(repo, 'base.txt'), 'base\n');
  await git(repo, ['add', 'base.txt']);
  await git(repo, ['commit', '-q', '-m', 'base']);
  const base = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  return { root, repo: await realpath(repo), base };
}

function collectInput(repo: string, base: string) {
  return {
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    worktree_path: repo,
    branch: 'feat/example',
    base_commit: base,
  };
}

// A filename holding a raw 0xFF byte. Both triggers of the invalid-path
// branches in parsePorcelain/parseDiffNames (>4096-byte paths and U+FFFD
// after utf8 decode) were probed during this front and are pre-empted by
// assertRunnerWorkspaceSafe, which runs before any git call: it lstats the
// decoded name (ENOENT for 0xFF) or walks absolute paths past PATH_MAX
// (ENAMETOOLONG for deep trees). Those parser lines are therefore
// defence-in-depth unreachable through collectExecutionReport — honest
// residual, documented in the handoff. This pin records the real surface
// behaviour instead: stable refusal at the safety inspection, before git.
// Names are created/removed by an isolated child process using Buffer
// paths, so neither side depends on decoded forms.
async function makeInvalidNameFile(repo: string): Promise<() => Promise<void>> {
  const build = "const fs=require('node:fs');"
    + "const name=Buffer.concat([Buffer.from([0xff]),Buffer.from('.txt')]);"
    + "fs.writeFileSync(name,'badname\\n');";
  await execFileAsync(process.execPath, ['-e', build], { cwd: repo, encoding: 'utf8' });
  return async () => {
    const clean = "const fs=require('node:fs');"
      + "for(const e of fs.readdirSync('.', {encoding:'buffer'})){if(e.includes(0xff))fs.unlinkSync(e);}";
    await execFileAsync(process.execPath, ['-e', clean], { cwd: repo, encoding: 'utf8' }).catch(() => undefined);
  };
}

test('collect: invalid-byte filename is refused at the runner safety inspection before git, stable PT, no path leak', async (t) => {
  const { root, repo, base } = await makeRepo(t);
  const cleanup = await makeInvalidNameFile(repo);
  t.after(cleanup);
  await assert.rejects(
    collectExecutionReport(collectInput(repo, base)),
    stableError(/Worktree do relatório não pôde ser inspecionado/, root),
  );
});

test('collect: a tracked file deleted from the worktree is inventoried as deleted with null hash', async (t) => {
  const { repo, base } = await makeRepo(t);
  await writeFile(join(repo, 'gone.txt'), 'gone\n');
  await git(repo, ['add', 'gone.txt']);
  await git(repo, ['commit', '-q', '-m', 'gone']);
  const head = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  await rm(join(repo, 'gone.txt'));
  const report = await collectExecutionReport(collectInput(repo, head));
  const entry = report.files.find((file) => file.path === 'gone.txt');
  assert.ok(entry, 'gone.txt ausente do relatório');
  assert.equal(entry.kind, 'deleted');
  assert.equal(entry.sha256, null);
  assert.equal(entry.size_bytes, 0);
  assert.equal(report.total_bytes, 0);
});

test('collect: a sparse changed file above 64 MiB is refused by the size limit before being read', async (t) => {
  const { root, repo, base } = await makeRepo(t);
  const big = join(repo, 'big.bin');
  await writeFile(big, 'x');
  await truncate(big, 65 * 1024 * 1024);
  await assert.rejects(
    collectExecutionReport(collectInput(repo, base)),
    stableError(/excedem os limites do relatório/, root),
  );
});

test('collect: an unreadable changed file (mode 000) fails stable PT without leaking the path', async (t) => {
  const { root, repo, base } = await makeRepo(t);
  const locked = join(repo, 'locked.txt');
  await writeFile(locked, 'secret\n', { mode: 0o600 });
  await chmod(locked, 0o000);
  t.after(async () => chmod(locked, 0o600).catch(() => undefined));
  await assert.rejects(
    collectExecutionReport(collectInput(repo, base)),
    stableError(/Arquivo alterado não pôde ser lido/, root),
  );
});

test('collect: worktree path that is a file, a symlink, or behind a symlinked parent is refused as not a real directory', async (t) => {
  const { root, repo, base } = await makeRepo(t);
  const plainFile = join(root, 'plain.txt');
  await writeFile(plainFile, 'x\n');
  const linkToRepo = join(root, 'repo-link');
  await symlink(repo, linkToRepo);
  const linkParent = join(root, 'parent-link');
  await symlink(root, linkParent);
  for (const candidate of [plainFile, linkToRepo, join(linkParent, 'repo')]) {
    await assert.rejects(
      collectExecutionReport({ ...collectInput(repo, base), worktree_path: candidate }),
      stableError(/precisa ser um diretório real/, root),
      candidate,
    );
  }
});

async function makeState(t: test.TestContext): Promise<{ root: string; state: string }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-execution-report-cov-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  await mkdir(state, { mode: 0o700 });
  return { root, state };
}

test('save: reports directory permissive, symlinked, or a plain file is refused closed and writes nothing', async (t) => {
  // Permissive pre-existing directory (0755): the mode guard rejects it.
  const permissive = await makeState(t);
  await mkdir(join(permissive.state, 'reports'), { mode: 0o755 });
  await assert.rejects(
    saveExecutionReport(permissive.state, validReport()),
    stableError(/Diretório local de relatórios inválido/, permissive.root),
  );
  assert.deepEqual(await readdir(join(permissive.state, 'reports')), []);

  // Symlinked reports directory: never followed by the writer.
  const symlinked = await makeState(t);
  const outside = join(symlinked.root, 'outside');
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, join(symlinked.state, 'reports'));
  await assert.rejects(
    saveExecutionReport(symlinked.state, validReport()),
    stableError(/Diretório local de relatórios inválido/, symlinked.root),
  );
  assert.deepEqual(await readdir(outside), []);

  // Reports path occupied by a plain file: preparation fails stable PT.
  const occupied = await makeState(t);
  await writeFile(join(occupied.state, 'reports'), 'not a directory\n', { mode: 0o600 });
  await assert.rejects(
    saveExecutionReport(occupied.state, validReport()),
    stableError(/Diretório local de relatórios não pôde ser preparado/, occupied.root),
  );
  assert.equal(await readFile(join(occupied.state, 'reports'), 'utf8'), 'not a directory\n');
});

test('save: reports directory without write permission fails stable PT and leaves no temp or target behind', async (t) => {
  const { root, state } = await makeState(t);
  const directory = join(state, 'reports');
  await mkdir(directory, { mode: 0o700 });
  await chmod(directory, 0o500);
  t.after(async () => chmod(directory, 0o700).catch(() => undefined));
  await assert.rejects(
    saveExecutionReport(state, validReport()),
    stableError(/Relatório não pôde ser gravado/, root),
  );
  assert.deepEqual(await readdir(directory), []);
});

test('read: reports directory permissive or symlinked is refused closed before the report is touched', async (t) => {
  const permissive = await makeState(t);
  const target = await saveExecutionReport(permissive.state, validReport());
  await chmod(join(permissive.state, 'reports'), 0o755);
  await assert.rejects(
    readExecutionReport(target, permissive.state),
    stableError(/Diretório local de relatórios inválido/, permissive.root),
  );
  await chmod(join(permissive.state, 'reports'), 0o700);
  assert.deepEqual(await readExecutionReport(target, permissive.state), validReport());

  const symlinked = await makeState(t);
  const realDirectory = join(symlinked.state, 'real-reports');
  await mkdir(realDirectory, { mode: 0o700 });
  await symlink(realDirectory, join(symlinked.state, 'reports'));
  await assert.rejects(
    readExecutionReport(join(symlinked.state, 'reports', REPORT_ID + '.json'), symlinked.state),
    stableError(/Diretório local de relatórios inválido/, symlinked.root),
  );
});

test('read: a report file loosened to 0644 is refused as invalid for wide permissions, bytes intact', async (t) => {
  const { root, state } = await makeState(t);
  const target = await saveExecutionReport(state, validReport());
  const before = await readFile(target, 'utf8');
  await chmod(target, 0o644);
  await assert.rejects(
    readExecutionReport(target, state),
    stableError(/Relatório inválido ou com permissões amplas/, root),
  );
  await chmod(target, 0o600);
  assert.equal(await readFile(target, 'utf8'), before);
});

test('read: a report file at mode 000 passes the mode guard but fails stable PT at open, bytes intact', async (t) => {
  const { root, state } = await makeState(t);
  const target = await saveExecutionReport(state, validReport());
  const before = await readFile(target, 'utf8');
  await chmod(target, 0o000);
  t.after(async () => chmod(target, 0o600).catch(() => undefined));
  await assert.rejects(
    readExecutionReport(target, state),
    stableError(/Relatório não pôde ser lido/, root),
  );
  await chmod(target, 0o600);
  assert.equal(await readFile(target, 'utf8'), before);
});

test('read: a path through a mode-000 subdirectory fails stable PT on lstat, without path leak', async (t) => {
  const { root, state } = await makeState(t);
  await saveExecutionReport(state, validReport());
  const hidden = join(state, 'reports', 'hidden');
  await mkdir(hidden, { mode: 0o700 });
  const candidate = join(hidden, 'x.json');
  await writeFile(candidate, '{}\n', { mode: 0o600 });
  await chmod(hidden, 0o000);
  try {
    await assert.rejects(
      readExecutionReport(candidate, state),
      stableError(/não pôde ser lido/, root),
    );
  } finally {
    await chmod(hidden, 0o700);
  }
  assert.equal(await readFile(candidate, 'utf8'), '{}\n');
});

test('read: report content renamed to another report_id filename is refused by the id binding', async (t) => {
  const { root, state } = await makeState(t);
  const target = await saveExecutionReport(state, validReport());
  const renamed = join(state, 'reports', OTHER_ID + '.json');
  await rename(target, renamed);
  await assert.rejects(
    readExecutionReport(renamed, state),
    stableError(new RegExp('Registro de relatório inválido: ' + OTHER_ID.replaceAll('-', '\\-')), root),
  );
  // The original id path is now simply absent (ENOENT contract), and the
  // renamed bytes were never mutated by the refused read.
  await assert.rejects(readExecutionReport(target, state), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
    return true;
  });
  assert.match(await readFile(renamed, 'utf8'), /firmvs/);
});
