import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, chmod, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  createManagedWorktree,
  filterManagedWorktrees,
  inspectWorkspaceRepository,
  listManagedWorktrees,
  removeManagedWorktree,
  type ManagedWorktree,
} from '../src/worktree-manager.js';

const execFileAsync = promisify(execFile);
const TASK = 'task_11111111-1111-4111-8111-111111111111';

function record(workspaceId = 'firmvs'): ManagedWorktree {
  return {
    task_id: TASK,
    workspace_id: workspaceId,
    repository_root: '/repo',
    worktree_path: '/state/worktrees/' + workspaceId + '/' + TASK,
    branch: 'gubern/' + workspaceId + '/' + TASK,
    base_branch: 'main',
    base_commit: 'a'.repeat(40),
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

function assertStablePt(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, String(error));
  assert.equal(error.constructor.name, 'Error', 'erro cru vazou: ' + error.constructor.name + ': ' + error.message);
  assert.match(error.message, pattern);
  assert.equal(/ENOENT|EACCES|SyntaxError|TypeError|RangeError/.test(error.message), false, error.message);
  return true;
}

async function makeRepo(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-wt-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  const state = join(root, 'state');
  await mkdir(repo, { recursive: true });
  await mkdir(state, { recursive: true });
  const git = (args: string[]) => execFileAsync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  await git(['init', '-q', '-b', 'main']);
  await git(['commit', '-q', '--allow-empty', '-m', 'x']);
  return { root, repo, state };
}

test('superfície direta estruturalmente impossível falha com erro estável PT (nunca TypeError cru)', async () => {
  await assert.rejects(createManagedWorktree(null as never), (e) => assertStablePt(e, /Entrada de criação de worktree inválida/));
  await assert.rejects(removeManagedWorktree(undefined as never), (e) => assertStablePt(e, /Entrada de remoção de worktree inválida/));
  await assert.rejects(inspectWorkspaceRepository(null as never), (e) => assertStablePt(e, /Entrada de inspeção de workspace inválida/));
  await assert.rejects(listManagedWorktrees(null as never), (e) => assertStablePt(e, /Diretório de estado inválido para listar worktrees/));
  await assert.rejects(listManagedWorktrees(123 as never), (e) => assertStablePt(e, /Diretório de estado inválido/));
  assert.throws(() => filterManagedWorktrees(null as never, null as never), (e) => assertStablePt(e, /Registros de worktree inválidos para filtro/));
});

test('identidades não-string não são coercionadas (undefined/123/não passam como workspace)', async (t) => {
  const { root, state } = await makeRepo(t);
  for (const bad of [undefined, 123, null, ['firmvs']] as never[]) {
    await assert.rejects(
      removeManagedWorktree({ state_directory: state, workspace_id: bad, workspace_root: root, task_id: TASK }),
      (e) => assertStablePt(e, /Workspace inválido para operação de worktree/),
    );
    await assert.rejects(
      createManagedWorktree({ state_directory: state, workspace_id: bad, workspace_root: root, task_id: TASK, base_branch: 'main' }),
      (e) => assertStablePt(e, /Workspace inválido para operação de worktree/),
    );
  }
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: root, task_id: 123 as never }),
    (e) => assertStablePt(e, /Task ID inválido/),
  );
  await assert.rejects(
    createManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: root, task_id: TASK, base_branch: 123 as never }),
    (e) => assertStablePt(e, /Branch base inválido/),
  );
  // Nenhum lock/metadado criado pelas recusas.
  assert.deepEqual(await readdir(state), []);
});

test('filterManagedWorktrees: coleções impossíveis e filtro coercitivo falham fechados', () => {
  const good = record();
  assert.throws(() => filterManagedWorktrees([good], null as never), (e) => assertStablePt(e, /Filtro de workspace inválido/));
  assert.throws(() => filterManagedWorktrees([good], { workspace_id: 123 as never }), (e) => assertStablePt(e, /Filtro de workspace inválido/));
  assert.throws(() => filterManagedWorktrees([good], { workspace_id: ['firmvs'] as never }), (e) => assertStablePt(e, /Filtro de workspace inválido/));
  assert.throws(() => filterManagedWorktrees('abc' as never, {}), (e) => assertStablePt(e, /Registros de worktree inválidos/));
  assert.throws(() => filterManagedWorktrees([null] as never, {}), (e) => assertStablePt(e, /Registros de worktree inválidos/));
  const sparse = [good] as ManagedWorktree[];
  sparse.length = 2; // buraco no índice 1
  assert.throws(() => filterManagedWorktrees(sparse, {}), (e) => assertStablePt(e, /Registros de worktree inválidos/));
  const forged = { ...good, workspace_id: 123 } as never;
  assert.throws(() => filterManagedWorktrees([forged], {}), (e) => assertStablePt(e, /Registros de worktree inválidos/));
  assert.deepEqual(filterManagedWorktrees([good], { workspace_id: 'firmvs' }), [good]);
});

test('listManagedWorktrees: JSON truncado vira erro estável PT e ausência segue vazia', async (t) => {
  const { state } = await makeRepo(t);
  assert.deepEqual(await listManagedWorktrees(state), []);
  assert.deepEqual(await listManagedWorktrees(join(state, 'inexistente')), []);
  const metaDir = join(state, 'worktree-metadata');
  await mkdir(metaDir, { recursive: true, mode: 0o700 });
  await chmod(metaDir, 0o700);
  await writeFile(join(metaDir, 'firmvs-' + TASK + '.json'), '{"task_id":"x', { mode: 0o600 });
  await assert.rejects(listManagedWorktrees(state), (e) => {
    assertStablePt(e, /Metadados de worktree inválidos/);
    assert.equal((e as Error).message.includes(state), false, 'caminho absoluto vazou');
    return true;
  });
});

test('create com relógio inválido recusa antes de qualquer efeito (sem órfão)', async (t) => {
  const { repo, state } = await makeRepo(t);
  for (const now of [new Date(NaN), '2026-01-01' as never, 123 as never]) {
    await assert.rejects(
      createManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK, base_branch: 'main', now }),
      (e) => assertStablePt(e, /Data de criação do worktree inválida/),
    );
  }
  const branches = (await execFileAsync('git', ['branch', '--format=%(refname:short)'], { cwd: repo })).stdout;
  assert.equal(branches.includes('gubern/'), false, branches);
  assert.deepEqual(await readdir(state), []);
});

test('create com diretórios inexistentes falha fechado sem vazar caminho absoluto', async (t) => {
  const { root, repo, state } = await makeRepo(t);
  await assert.rejects(
    createManagedWorktree({ state_directory: join(root, 'nao-existe'), workspace_id: 'firmvs', workspace_root: repo, task_id: TASK, base_branch: 'main' }),
    (e) => { assertStablePt(e, /Diretório de estado local inválido ou indisponível/); assert.equal((e as Error).message.includes(root), false); return true; },
  );
  await assert.rejects(
    createManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: join(root, 'nao-existe'), task_id: TASK, base_branch: 'main' }),
    (e) => { assertStablePt(e, /Diretório do workspace inválido ou indisponível/); assert.equal((e as Error).message.includes(root), false); return true; },
  );
});

test('remove sem metadados falha fechado com erro estável PT sem caminho', async (t) => {
  const { repo, state } = await makeRepo(t);
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK }),
    (e) => { assertStablePt(e, /Metadados de worktree indisponíveis/); assert.equal((e as Error).message.includes(state), false); return true; },
  );
});

test('inspect dentro do repo tolera estado não-string sem TypeError cru', async (t) => {
  const { repo } = await makeRepo(t);
  for (const bad of [123, null, undefined] as never[]) {
    const result = await inspectWorkspaceRepository({ workspace_root: repo, default_branch: 'main', state_directory: bad });
    assert.equal(result.is_repository, true);
    assert.equal(result.branch_exists, true);
    assert.equal(result.state_inside_repository, false);
  }
  const inside = await inspectWorkspaceRepository({ workspace_root: repo, default_branch: 'main', state_directory: join(repo, '.gubern') });
  assert.equal(inside.state_inside_repository, true);
});

test('criação concorrente da mesma tarefa: exatamente um vence, um metadado, uma branch', async (t) => {
  const { repo, state } = await makeRepo(t);
  const input = { state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK, base_branch: 'main' };
  const results = await Promise.allSettled([createManagedWorktree(input), createManagedWorktree(input)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(results.map((r) => r.status)));
  const rejected = results.find((r) => r.status === 'rejected');
  assert.ok(rejected && rejected.status === 'rejected');
  assert.ok(rejected.reason instanceof Error);
  const listed = await listManagedWorktrees(state);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.task_id, TASK);
  const branches = (await execFileAsync('git', ['branch', '--format=%(refname:short)'], { cwd: repo })).stdout;
  assert.equal(branches.split('\n').filter((b) => b.startsWith('gubern/')).length, 1, branches);
});
