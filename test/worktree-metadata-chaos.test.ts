import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import type { ManagedWorktree } from '../src/worktree-manager.js';

// Offline chaos/recovery suite for the persisted managed-worktree metadata
// (GUB-006/GUB-017, Frente 82): the only read-only readers of
// `worktree-metadata/` are the `worktree list` variants (pure, per-workspace
// and `--output json`), all fed by `listManagedWorktrees`/`readMetadataFile`.
// Corruption, truncation or cross-record tampering in any metadata file —
// addressed workspace or not — must close every reading fail-closed:
// non-zero exit, empty stdout and byte-identical state, without exposing
// another workspace's record. The write-path consumers of
// `listManagedWorktrees` (`runner run`, gate checks, report generation,
// review, runtime dispatch) are intentionally NOT exercised over tampered
// state. Coherently relabeled records (workspace/task switched together
// with filename, `worktree_path` and `branch`) and any absolute
// `repository_root` are indistinguishable from legitimate state for a shape
// reader — there is no semantic evaluator for worktree metadata — so that
// residue is documented and proven as exact-filter behavior, not demanded
// as rejection (handoff decision 4). No `worktree create`/`remove` and no
// real `git` are exercised; seeding is a direct `0600` write in the exact
// writer format (`createManagedWorktree` in `src/worktree-manager.ts`:
// eight fields, `branch` = `gubern/<workspace>/<task>`, lowercase hex
// `base_commit`, canonical `created_at`). As in Frentes 72/76–81, the chaos
// runs only over copies in a test temp directory, never over real `.gubern/`.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const TASK_TWIN = 'task_44444444-4444-4444-8444-444444444444';
const FIRMVS_SENTINEL = 'CHAOS82FIRMVS';
const DIALOGIX_SENTINEL = 'CHAOS82DIALOGIX';
const JUNK_MARKER = 'CHAOS82JUNKMARKER';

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

// Writer-faithful records (`createManagedWorktree`): branch derived from
// workspace×task, lowercase hex base_commit, canonical created_at,
// worktree_path at the managed location under the state directory.
function metadataRecord(state: string, root: string, workspaceId: string, taskId: string, createdAt: string): ManagedWorktree {
  return {
    task_id: taskId,
    workspace_id: workspaceId,
    repository_root: root,
    worktree_path: join(state, 'worktrees', workspaceId, taskId),
    branch: 'gubern/' + workspaceId + '/' + taskId,
    base_branch: 'main',
    base_commit: 'a'.repeat(40),
    created_at: createdAt,
  };
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly metadataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly pathA: string;
  readonly pathB: string;
}

const metadataFileName = (workspaceId: string, taskId: string) => workspaceId + '-' + taskId + '.json';

// Seeds healthy evidence by direct 0600 writes in the exact writer format
// (`writeMetadata` is not exported): firmvs TASK_A is the addressed side;
// dialogix TASK_B is the other workspace whose records must never be
// exposed by firmvs readings.
async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-worktree-metadata-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const stateReal = await realpath(state);
  const rootReal = await realpath(root);

  const metadataDir = join(state, 'worktree-metadata');
  await mkdir(metadataDir, { mode: 0o700 });
  for (const [workspaceId, taskId, createdAt] of [
    ['firmvs', TASK_A, '2026-12-15T10:00:00.000Z'],
    ['dialogix', TASK_B, '2026-12-15T09:00:00.000Z'],
  ] as const) {
    await mkdir(join(state, 'worktrees', workspaceId, taskId), { recursive: true, mode: 0o700 });
    const record = metadataRecord(stateReal, rootReal, workspaceId, taskId, createdAt);
    await writeFile(join(metadataDir, metadataFileName(workspaceId, taskId)), JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  }

  return {
    root,
    state,
    metadataDir,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    pathA: join(metadataDir, metadataFileName('firmvs', TASK_A)),
    pathB: join(metadataDir, metadataFileName('dialogix', TASK_B)),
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

const READERS: Record<string, { args: string[]; includes: string[]; excludes: string[] }> = {
  listAll: { args: ['worktree', 'list'], includes: [TASK_A, TASK_B, 'firmvs', 'dialogix', 'present'], excludes: [] },
  listFirmvs: { args: ['worktree', 'list', '--workspace', 'firmvs'], includes: [TASK_A, 'firmvs', 'present'], excludes: [TASK_B, 'dialogix'] },
  listDialogix: { args: ['worktree', 'list', '--workspace', 'dialogix'], includes: [TASK_B, 'dialogix', 'present'], excludes: [TASK_A, 'firmvs'] },
  listJsonFirmvs: {
    args: ['worktree', 'list', '--workspace', 'firmvs', '--output', 'json'],
    includes: ['"task_id": "' + TASK_A + '"', '"read_only": true'], excludes: [TASK_B],
  },
  listJsonAll: {
    args: ['worktree', 'list', '--output', 'json'],
    includes: ['"task_id": "' + TASK_A + '"', '"task_id": "' + TASK_B + '"', '"read_only": true'], excludes: [],
  },
};

const READER_NAMES = Object.keys(READERS);

async function runReader(fixture: ChaosFixture, reader: string) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(READERS[reader]!.args, run.io);
  return { run, code };
}

async function assertReaderHealthy(fixture: ChaosFixture, reader: string): Promise<string> {
  const { run, code } = await runReader(fixture, reader);
  assert.equal(code, 0, reader + ': ' + run.output().stderr);
  for (const expected of READERS[reader]!.includes) assert.ok(run.output().stdout.includes(expected), reader + ' sem ' + expected);
  for (const forbidden of READERS[reader]!.excludes) assert.equal(run.output().stdout.includes(forbidden), false, reader + ' vazou ' + forbidden);
  return run.output().stdout;
}

// Runs the healthy reads of the group, applies the corruption, proves every
// reader closes (non-zero exit, empty stdout, no sentinel or other-workspace
// record exposed, byte-identical state), restores the original bytes and
// proves the healthy paths again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
): Promise<void> {
  for (const reader of READER_NAMES) await assertReaderHealthy(fixture, reader);

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of READER_NAMES) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 1, reader + ' deveria falhar fechado; stdout=' + JSON.stringify(run.output().stdout));
    assert.equal(run.output().stdout, '', reader);
    assert.notEqual(run.output().stderr, '', reader);
    assert.equal(run.output().stderr.includes(FIRMVS_SENTINEL), false, reader);
    assert.equal(run.output().stderr.includes(DIALOGIX_SENTINEL), false, reader);
    assert.equal(run.output().stderr.includes(JUNK_MARKER), false, reader);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  for (const reader of READER_NAMES) await assertReaderHealthy(fixture, reader);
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

test('healthy worktree-metadata readings are readable and workspace-isolated', async (t) => {
  const fixture = await seed(t);
  for (const reader of READER_NAMES) await assertReaderHealthy(fixture, reader);
});

const metadataVectors: Record<string, (fixture: ChaosFixture) => Promise<() => Promise<void>>> = {
  // Framing / bounds (already closed by readMetadataFile).
  'JSON truncado': (f) => rewriteRaw(f.pathA, '{"task_id":"task_1111'),
  'arquivo vazio': (f) => rewriteRaw(f.pathA, ''),
  'não-objeto (array)': (f) => rewriteRaw(f.pathA, '[]\n'),
  'não-objeto (string)': (f) => rewriteRaw(f.pathA, '"worktree"\n'),
  'registro acima de 32 KiB': (f) => rewriteRaw(f.pathA, 'x'.repeat(32 * 1024 + 1)),
  // Required fields and identity formats.
  'campo obrigatório removido (workspace_id)': (f) => rewriteJson(f.pathA, (v) => { delete v.workspace_id; }),
  'campo obrigatório removido (branch)': (f) => rewriteJson(f.pathA, (v) => { delete v.branch; }),
  'campo obrigatório removido (repository_root)': (f) => rewriteJson(f.pathA, (v) => { delete v.repository_root; }),
  'campo obrigatório removido (created_at)': (f) => rewriteJson(f.pathA, (v) => { delete v.created_at; }),
  'campo extra no registro': (f) => rewriteJson(f.pathA, (v) => { v.extra = FIRMVS_SENTINEL; }),
  'workspace_id divergente do nome do arquivo': (f) => rewriteJson(f.pathA, (v) => { v.workspace_id = 'dialogix'; }),
  'task_id divergente do nome do arquivo': (f) => rewriteJson(f.pathA, (v) => { v.task_id = TASK_B; }),
  'workspace_id fora do formato': (f) => rewriteJson(f.pathA, (v) => { v.workspace_id = 'Firmvs!'; }),
  'workspace_id numérico': (f) => rewriteJson(f.pathA, (v) => { v.workspace_id = 123; }),
  'task_id fora do formato': (f) => rewriteJson(f.pathA, (v) => { v.task_id = 'not a task'; }),
  // Managed path binding (worktree_path × local state, already checked).
  'worktree_path divergente do caminho gerenciado': (f) => rewriteJson(f.pathA, (v) => { v.worktree_path = '/state/worktrees/firmvs/' + TASK_A; }),
  'worktree_path relativo': (f) => rewriteJson(f.pathA, (v) => { v.worktree_path = 'worktrees/firmvs/' + TASK_A; }),
  'worktree_path com segmento .': (f) => rewriteJson(f.pathA, (v) => { v.worktree_path = v.worktree_path.replace('/worktrees/firmvs/', '/worktrees/firmvs/./'); }),
  'repository_root relativo': (f) => rewriteJson(f.pathA, (v) => { v.repository_root = 'repo'; }),
  'repository_root vazio': (f) => rewriteJson(f.pathA, (v) => { v.repository_root = ''; }),
  // Branch / revision / timestamp shape.
  'branch inválida (começa com -)': (f) => rewriteJson(f.pathA, (v) => { v.branch = '-bad'; }),
  'branch inválida (com espaço)': (f) => rewriteJson(f.pathA, (v) => { v.branch = 'bad branch'; }),
  'base_branch inválida (..)': (f) => rewriteJson(f.pathA, (v) => { v.base_branch = 'bad..branch'; }),
  'base_branch vazia': (f) => rewriteJson(f.pathA, (v) => { v.base_branch = ''; }),
  'base_commit fora do formato': (f) => rewriteJson(f.pathA, (v) => { v.base_commit = 'xyz'; }),
  'base_commit curto (39 hex)': (f) => rewriteJson(f.pathA, (v) => { v.base_commit = 'a'.repeat(39); }),
  'branch divergente de workspace×tarefa': (f) => rewriteJson(f.pathA, (v) => { v.branch = 'main'; }),
  'base_commit maiúsculo': (f) => rewriteJson(f.pathA, (v) => { v.base_commit = 'A'.repeat(40); }),
  'created_at inválido': (f) => rewriteJson(f.pathA, (v) => { v.created_at = 'nunca'; }),
  'created_at não-canônico (sem milissegundos)': (f) => rewriteJson(f.pathA, (v) => { v.created_at = '2026-12-15T10:00:00Z'; }),
  'created_at não-canônico (só a data)': (f) => rewriteJson(f.pathA, (v) => { v.created_at = '2026-12-15'; }),
  'created_at numérico': (f) => rewriteJson(f.pathA, (v) => { v.created_at = 1765792800000; }),
  // The other workspace's corruption closes the addressed readings too.
  'registro do outro workspace truncado': (f) => rewriteRaw(f.pathB, '{"task_id":"task_2222'),
  'registro do outro workspace com campo extra': (f) => rewriteJson(f.pathB, (v) => { v.extra = DIALOGIX_SENTINEL; }),
};

for (const [name, corrupt] of Object.entries(metadataVectors)) {
  test('worktree-metadata chaos closes readings: ' + name, async (t) => {
    const fixture = await seed(t);
    await assertChaosCloses(fixture, corrupt);
  });
}

test('worktree-metadata chaos closes readings: conteúdos trocados entre arquivos', async (t) => {
  const fixture = await seed(t);
  const originalA = await readFile(fixture.pathA, 'utf8');
  const originalB = await readFile(fixture.pathB, 'utf8');
  await assertChaosCloses(fixture, async () => {
    await writeFile(fixture.pathA, originalB, { mode: 0o600 });
    await writeFile(fixture.pathB, originalA, { mode: 0o600 });
    return async () => {
      await writeFile(fixture.pathA, originalA, { mode: 0o600 });
      await writeFile(fixture.pathB, originalB, { mode: 0o600 });
    };
  });
});

test('filesystem chaos: symlink, permissões amplas, hardlink, diretório disfarçado e diretório amplo fecham as leituras', async (t) => {
  const fixture = await seed(t);
  const twinDirPath = join(fixture.metadataDir, metadataFileName('firmvs', TASK_TWIN));

  // Symlink no lugar do registro endereçado.
  const originalA = await readFile(fixture.pathA, 'utf8');
  await assertChaosCloses(fixture, async () => {
    await rm(fixture.pathA);
    await symlink(fixture.pathB, fixture.pathA);
    return async () => {
      await rm(fixture.pathA, { force: true });
      await writeFile(fixture.pathA, originalA, { mode: 0o600 });
    };
  });

  // Permissões amplas no registro endereçado.
  await assertChaosCloses(fixture, async () => {
    await chmod(fixture.pathA, 0o644);
    return async () => { await chmod(fixture.pathA, 0o600); };
  });

  // Hardlink: o mesmo inode sob um nome não-`.json` (ignorado pela
  // listagem) deixa o registro endereçado com nlink != 1.
  const twinLinkPath = join(fixture.metadataDir, metadataFileName('firmvs', TASK_A) + '.bak');
  await assertChaosCloses(fixture, async () => {
    await link(fixture.pathA, twinLinkPath);
    return async () => { await rm(twinLinkPath, { force: true }); };
  });

  // Diretório com nome de registro.
  await assertChaosCloses(fixture, async () => {
    await mkdir(twinDirPath);
    return async () => { await rm(twinDirPath, { recursive: true, force: true }); };
  });

  // Diretório worktree-metadata/ com permissões amplas.
  await assertChaosCloses(fixture, async () => {
    await chmod(fixture.metadataDir, 0o755);
    return async () => { await chmod(fixture.metadataDir, 0o700); };
  });
});

test('arquivos não-.json ignorados não quebram nem são expostos pelas leituras', async (t) => {
  const fixture = await seed(t);
  await writeFile(join(fixture.metadataDir, 'notes.txt'), JUNK_MARKER, { mode: 0o600 });
  await writeFile(join(fixture.metadataDir, '.' + metadataFileName('firmvs', TASK_TWIN) + '.tmp'), JUNK_MARKER, { mode: 0o600 });
  for (const reader of READER_NAMES) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 0, reader + ': ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(JUNK_MARKER), false, reader);
  }
});

// Documented residue (handoff decision 4): a coherently relabeled record —
// workspace/task swapped together with the filename, `worktree_path` and
// `branch` to other *valid* values, shape intact — is indistinguishable from
// legitimate state for a shape reader, and worktree metadata has no semantic
// evaluator to close it. What remains provable is that the exact filters
// follow the persisted fields: the relabeled record leaves the firmvs
// filter and appears under dialogix, never leaking into a reading that does
// not ask for it.
test('relabel coerente é resíduo documentado: filtros exatos seguem os campos persistidos', async (t) => {
  const fixture = await seed(t);
  await assertReaderHealthy(fixture, 'listFirmvs');

  const stateReal = await realpath(fixture.state);
  const relabeled = metadataRecord(stateReal, fixture.root, 'dialogix', TASK_TWIN, '2026-12-15T10:00:00.000Z');
  const newPath = join(fixture.metadataDir, metadataFileName('dialogix', TASK_TWIN));
  const original = await readFile(fixture.pathA, 'utf8');
  await rm(fixture.pathA);
  await writeFile(newPath, JSON.stringify(relabeled, null, 2) + '\n', { mode: 0o600 });
  const relabeledState = await snapshotTree(fixture.state);

  const firmvs = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'firmvs'], firmvs.io), 0);
  assert.equal(firmvs.output().stdout, 'Nenhum worktree corresponde ao filtro.\n');

  const dialogix = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'dialogix'], dialogix.io), 0);
  assert.ok(dialogix.output().stdout.includes(TASK_TWIN));

  assert.deepEqual(await snapshotTree(fixture.state), relabeledState);
  await rm(newPath, { force: true });
  await writeFile(fixture.pathA, original, { mode: 0o600 });
  await assertReaderHealthy(fixture, 'listFirmvs');
});

// Documented residue (handoff decision 4): any absolute `repository_root`
// is not by itself a shape incoherence — binding it to the resolved
// registry workspace is semantic and the shape reader does not resolve it.
test('repository_root absoluto qualquer é resíduo documentado da leitura de forma', async (t) => {
  const fixture = await seed(t);
  const restore = await rewriteJson(fixture.pathA, (v) => { v.repository_root = '/tmp/outro-repo-chaos82'; });
  await assertReaderHealthy(fixture, 'listFirmvs');
  await restore();
  await assertReaderHealthy(fixture, 'listFirmvs');
});

test('worktree-metadata chaos: arquivo renomeado para fora do padrão .json deixa de ser lido sem escrita', async (t) => {
  const fixture = await seed(t);
  const renamedPath = join(fixture.metadataDir, metadataFileName('firmvs', TASK_A) + '.bak');
  await rename(fixture.pathA, renamedPath);
  const renamedState = await snapshotTree(fixture.state);

  const firmvs = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'firmvs'], firmvs.io), 0);
  assert.equal(firmvs.output().stdout, 'Nenhum worktree corresponde ao filtro.\n');

  assert.deepEqual(await snapshotTree(fixture.state), renamedState);
  await rename(renamedPath, fixture.pathA);
  await assertReaderHealthy(fixture, 'listFirmvs');
});
