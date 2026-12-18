import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, chmod, rm, readdir, readFile } from 'node:fs/promises';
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

// --- AUTO-04 (C7-29): ramos reais não cobertos da menor cobertura de src/ ---
// Sondados antes de escrever: todos falham fechados com erro estável PT
// (nenhum TypeError cru nem caminho absoluto), logo nenhum src/ mudou.

function createInput(repo: string, state: string) {
  return { state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK, base_branch: 'main' };
}

test('create/remove com diretórios vazios ou com byte nulo recusam estáveis sem criar estado', async (t) => {
  const { repo, state } = await makeRepo(t);
  for (const bad of ['', 'a\0b'] as never[]) {
    await assert.rejects(
      createManagedWorktree({ ...createInput(repo, state), state_directory: bad }),
      (e) => assertStablePt(e, /Diretórios de estado ou workspace inválidos para criar worktree|Diretório de estado local inválido ou indisponível/),
    );
    await assert.rejects(
      removeManagedWorktree({ state_directory: bad, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK }),
      (e) => assertStablePt(e, /Diretórios de estado ou workspace inválidos para remover worktree|Diretório de estado local inválido ou indisponível/),
    );
  }
  await assert.rejects(listManagedWorktrees('a\0b'), (e) => assertStablePt(e, /Diretório de estado local indisponível/));
  assert.deepEqual(await readdir(state), []);
});

test('segunda criação da mesma tarefa recusa sem sobrescrever metadado nem branch', async (t) => {
  const { repo, state } = await makeRepo(t);
  const first = await createManagedWorktree(createInput(repo, state));
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => assertStablePt(e, /Já existem metadados para esta tarefa; nenhuma alteração foi feita/),
  );
  const listed = await listManagedWorktrees(state);
  assert.equal(listed.length, 1);
  assert.deepEqual(listed[0], first);
});

test('create com diretório alvo pré-existente recusa sem gravar metadado', async (t) => {
  const { repo, state } = await makeRepo(t);
  await mkdir(join(state, 'worktrees', 'firmvs', TASK), { recursive: true });
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => assertStablePt(e, /Já existe um diretório para esta tarefa; nenhuma alteração foi feita/),
  );
  assert.deepEqual(await readdir(join(state, 'worktree-metadata')), []);
});

test('create com branch gerenciada pré-existente recusa sem criar worktree nem metadado', async (t) => {
  const { repo, state } = await makeRepo(t);
  await execFileAsync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'branch', 'gubern/firmvs/' + TASK, 'main'], { cwd: repo });
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => assertStablePt(e, /A branch gerenciada para esta tarefa já existe/),
  );
  assert.deepEqual(await listManagedWorktrees(state), []);
  assert.deepEqual(await readdir(join(state, 'worktrees', 'firmvs')), []);
});

test('create com estado dentro do repo exige .gitignore quando o estado não é ignorado', async (t) => {
  const { repo } = await makeRepo(t);
  const inside = join(repo, '.gubern');
  await mkdir(inside, { recursive: true });
  await assert.rejects(
    createManagedWorktree(createInput(repo, inside)),
    (e) => assertStablePt(e, /não é ignorado pelo Git/),
  );
  await writeFile(join(repo, '.gitignore'), '.gubern/\n');
  const created = await createManagedWorktree(createInput(repo, inside));
  assert.equal(created.task_id, TASK);
  assert.equal((await listManagedWorktrees(inside)).length, 1);
});

test('create com tmp de metadado bloqueado reverte o worktree e falha estável', async (t) => {
  const { repo, state } = await makeRepo(t);
  const metaDir = join(state, 'worktree-metadata');
  await mkdir(metaDir, { recursive: true, mode: 0o700 });
  await chmod(metaDir, 0o700);
  await writeFile(join(metaDir, '.firmvs-' + TASK + '.json.tmp'), 'junk', { mode: 0o600 });
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => assertStablePt(e, /Worktree criado, mas não foi possível registrar seus metadados; diretório revertido/),
  );
  assert.deepEqual(await readdir(join(state, 'worktrees', 'firmvs')), []);
  assert.deepEqual(await listManagedWorktrees(state), []);
  const list = (await execFileAsync('git', ['worktree', 'list', '--porcelain'], { cwd: repo })).stdout;
  assert.equal(list.includes(TASK), false, list);
});

test('rollback por falha de metadados apaga tambem a branch criada nesta chamada (retry converge)', async (t) => {
  const { repo, state } = await makeRepo(t);
  const metaDir = join(state, 'worktree-metadata');
  await mkdir(metaDir, { recursive: true, mode: 0o700 });
  await chmod(metaDir, 0o700);
  await writeFile(join(metaDir, '.firmvs-' + TASK + '.json.tmp'), 'junk', { mode: 0o600 });
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => assertStablePt(e, /Worktree criado, mas não foi possível registrar seus metadados; diretório revertido/),
  );
  assert.deepEqual(await readdir(join(state, 'worktrees', 'firmvs')), []);
  const branchRef = await execFileAsync('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads/gubern/firmvs/' + TASK], { cwd: repo })
    .then((r) => r.stdout).catch(() => 'falhou');
  assert.equal(branchRef.trim(), '', 'branch criada nesta chamada sobreviveu ao rollback: ' + branchRef);
  // retry converge depois de liberar o tmp bloqueado (antes recusava pela branch orfa)
  await rm(join(metaDir, '.firmvs-' + TASK + '.json.tmp'), { force: true });
  const created = await createManagedWorktree(createInput(repo, state));
  assert.equal(created.branch, 'gubern/firmvs/' + TASK);
  assert.equal((await listManagedWorktrees(state)).length, 1);
});

test('create com diretório de metadados como arquivo falha estável sem caminho', async (t) => {
  const { repo, state } = await makeRepo(t);
  await writeFile(join(state, 'worktree-metadata'), 'x');
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => { assertStablePt(e, /Diretório gerenciado de worktrees inválido ou indisponível/); assert.equal((e as Error).message.includes(state), false); return true; },
  );
});

test('inspect com branch padrão inválida ou impossível reporta inválida sem lançar', async (t) => {
  const { repo, state } = await makeRepo(t);
  for (const bad of ['-x..y', '', 123, null] as never[]) {
    const result = await inspectWorkspaceRepository({ workspace_root: repo, default_branch: bad, state_directory: state });
    assert.deepEqual(result, {
      is_repository: true, branch_name_valid: false, branch_exists: false,
      state_inside_repository: false, state_ignored: false,
    });
  }
  await assert.rejects(
    inspectWorkspaceRepository({ workspace_root: 'a\0b', default_branch: 'main', state_directory: state }),
    (e) => assertStablePt(e, /Não foi possível resolver o diretório do workspace para inspeção/),
  );
  await assert.rejects(
    inspectWorkspaceRepository({ workspace_root: undefined as never, default_branch: 'main', state_directory: state }),
    (e) => assertStablePt(e, /Não foi possível resolver o diretório do workspace para inspeção/),
  );
});

test('remove direto: caminho feliz remove worktree e metadado exatamente uma vez', async (t) => {
  const { repo, state } = await makeRepo(t);
  const created = await createManagedWorktree(createInput(repo, state));
  const removed = await removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK });
  assert.deepEqual(removed, created);
  assert.deepEqual(await listManagedWorktrees(state), []);
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK }),
    (e) => assertStablePt(e, /Metadados de worktree indisponíveis/),
  );
});

test('remove com diretório de locks amplo ou como arquivo falha estável e preserva o worktree', async (t) => {
  const first = await makeRepo(t);
  await createManagedWorktree(createInput(first.repo, first.state));
  const locks = join(first.state, 'runner-locks');
  await mkdir(locks, { recursive: true });
  await chmod(locks, 0o755);
  await assert.rejects(
    removeManagedWorktree({ state_directory: first.state, workspace_id: 'firmvs', workspace_root: first.repo, task_id: TASK }),
    (e) => assertStablePt(e, /Diretório de locks do runner inválido ou com permissões amplas/),
  );
  assert.equal((await listManagedWorktrees(first.state)).length, 1);

  const second = await makeRepo(t);
  await createManagedWorktree(createInput(second.repo, second.state));
  await writeFile(join(second.state, 'runner-locks'), 'x', { mode: 0o600 });
  await assert.rejects(
    removeManagedWorktree({ state_directory: second.state, workspace_id: 'firmvs', workspace_root: second.repo, task_id: TASK }),
    (e) => assertStablePt(e, /Não foi possível adquirir o lock de remoção do worktree/),
  );
  assert.equal((await listManagedWorktrees(second.state)).length, 1);
});

test('remove com diretório de metadados amplo ou identidade divergente falha estável sem apagar', async (t) => {
  const { repo, state } = await makeRepo(t);
  await createManagedWorktree(createInput(repo, state));
  const metaDir = join(state, 'worktree-metadata');
  await chmod(metaDir, 0o755);
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK }),
    (e) => assertStablePt(e, /Diretório de metadados de worktree inválido ou com permissões amplas/),
  );
  await chmod(metaDir, 0o700);
  const content = await readFile(join(metaDir, 'firmvs-' + TASK + '.json'), 'utf8');
  await writeFile(join(metaDir, 'otherws-' + TASK + '.json'), content, { mode: 0o600 });
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'otherws', workspace_root: repo, task_id: TASK }),
    (e) => assertStablePt(e, /Metadados não correspondem à tarefa solicitada/),
  );
  // Nada foi apagado: o registro legítimo segue intacto e removível.
  assert.ok((await readdir(metaDir)).includes('firmvs-' + TASK + '.json'));
  await rm(join(metaDir, 'otherws-' + TASK + '.json'));
  assert.equal((await listManagedWorktrees(state)).length, 1);
});
