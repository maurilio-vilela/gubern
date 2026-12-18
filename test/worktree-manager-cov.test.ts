import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import {
  createManagedWorktree,
  inspectWorkspaceRepository,
  listManagedWorktrees,
  removeManagedWorktree,
} from '../src/worktree-manager.js';

// AUTO-27 (inventário nº 4, régua verificação-primeiro): pina diretamente os
// ramos de src/worktree-manager.ts que a medição inicial nas suítes diretas
// (worktree-manager, worktree-manager-chaos, worktree-metadata-chaos,
// lock-wx-window; 75 testes) deixou descobertos e que são alcançáveis de
// forma determinística — SOMENTE TESTES, nenhum src/ tocado.
//
// Alcançados aqui: a recusa de metadados duplicados na segunda guarda do
// escritor (writeMetadata), o rollback da criação quando o worktree resolve
// para fora do estado local (branch revertida e branch divergente retida) e
// a falha de publicação do lock de remoção com runner-locks somente leitura.
// A janela entre a pré-checagem e a gravação é exercitada com um shim local
// de `git` em PATH (delegação fiel ao git real) que planta o efeito entre o
// `worktree add` e a gravação — nenhum provider, rede ou credencial real.
//
// Resíduo honesto NÃO pinado (guardas de corrida sem gancho de sincronia no
// fs, mesmo padrão dos AUTO-25/AUTO-26): identidade trocada na releitura dos
// metadados ("mudaram durante a leitura"), rethrow não-SO da aquisição do
// lock, esgotamento das tentativas do lock, inspeção "missing" do lock vazio
// e os dois retornos false do roubo do lock vazio estável (rename/lstat
// concorrentes). Nenhum fail-open provado nesta frente.

const execFileAsync = promisify(execFile);
const TASK = 'task_22222222-2222-4222-8222-222222222222';
const BRANCH = 'gubern/firmvs/' + TASK;

function assertStablePt(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, String(error));
  assert.equal(error.constructor.name, 'Error', 'erro cru vazou: ' + error.constructor.name + ': ' + error.message);
  assert.match(error.message, pattern);
  assert.equal(/ENOENT|EACCES|SyntaxError|TypeError|RangeError/.test(error.message), false, error.message);
  return true;
}

async function makeRepo(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-wt-cov-'));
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

function createInput(repo: string, state: string) {
  return {
    state_directory: state,
    workspace_id: 'firmvs',
    workspace_root: repo,
    task_id: TASK,
    base_branch: 'main',
  };
}

async function realGitPath(): Promise<string> {
  for (const part of (process.env.PATH ?? '').split(delimiter)) {
    if (!part) continue;
    const candidate = join(part, 'git');
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch { /* próximo segmento */ }
  }
  throw new Error('git executável não encontrado em PATH para o shim do AUTO-27');
}

interface ShimResult { readonly bin: string; readonly realGit: string }

// Instala um `git` local em PATH que delega fielmente ao git real, exceto
// pelos ganchos explícitos por variável de ambiente (sempre restaurados).
async function installGitShim(t: { after: (fn: () => Promise<void>) => void }, root: string): Promise<ShimResult> {
  const realGit = await realGitPath();
  const bin = join(root, 'shimbin');
  await mkdir(bin, { recursive: true });
  const script = [
    '#!/bin/sh',
    'REAL="' + realGit + '"',
    'case " $* " in',
    '  *" worktree add "*)',
    '    "$REAL" "$@"; rc=$?',
    '    if [ $rc -eq 0 ] && [ -n "$SHIM_AFTER_ADD" ]; then eval "$SHIM_AFTER_ADD"; fi',
    '    exit $rc;;',
    '  *"--show-toplevel"*)',
    '    if [ -n "$SHIM_FAKE_TOPLEVEL" ]; then echo "$SHIM_FAKE_TOPLEVEL"; exit 0; fi',
    '    exec "$REAL" "$@";;',
    'esac',
    'exec "$REAL" "$@"',
    '',
  ].join('\n');
  await writeFile(join(bin, 'git'), script, { mode: 0o755 });
  const savedPath = process.env.PATH;
  process.env.PATH = bin + delimiter + (savedPath ?? '');
  t.after(async () => {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    for (const key of ['SHIM_AFTER_ADD', 'SHIM_FAKE_TOPLEVEL', 'SHIM_TARGET', 'SHIM_META', 'SHIM_OUTSIDE', 'SHIM_REPO', 'SHIM_BRANCH']) {
      delete process.env[key];
    }
  });
  return { bin, realGit };
}

async function branchTip(realGit: string, repo: string): Promise<string> {
  return execFileAsync(realGit, ['rev-parse', '--verify', 'refs/heads/' + BRANCH + '^{commit}'], { cwd: repo })
    .then((r) => r.stdout.trim())
    .catch(() => '');
}

test('metadados duplicados plantados entre a pré-checagem e a gravação recusam sem sobrescrever e revertem a criação', async (t) => {
  const { root, repo, state } = await makeRepo(t);
  const { realGit } = await installGitShim(t, root);
  const stateReal = await realpath(state);
  const metaFile = join(stateReal, 'worktree-metadata', 'firmvs-' + TASK + '.json');
  process.env.SHIM_AFTER_ADD = 'printf sentinela > "$SHIM_META"';
  process.env.SHIM_META = metaFile;
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => {
      assertStablePt(e, /Worktree criado, mas não foi possível registrar seus metadados; diretório revertido\. Já existem metadados para esta tarefa; não serão sobrescritos\./);
      assert.equal((e as Error).message.includes(' A branch gerenciada foi retida'), false, (e as Error).message);
      return true;
    },
  );
  assert.equal(await readFile(metaFile, 'utf8'), 'sentinela');
  assert.deepEqual(await readdir(join(state, 'worktrees', 'firmvs')), []);
  assert.equal(await branchTip(realGit, repo), '');
});

test('worktree que resolve para fora do estado local é revertida com a branch apagada', async (t) => {
  const { root, repo, state } = await makeRepo(t);
  const { realGit } = await installGitShim(t, root);
  const stateReal = await realpath(state);
  const target = join(stateReal, 'worktrees', 'firmvs', TASK);
  const outside = join(root, 'outside');
  await mkdir(outside, { recursive: true });
  process.env.SHIM_AFTER_ADD = '"$REAL" -C "$SHIM_REPO" worktree remove --force "$SHIM_TARGET"; rm -rf "$SHIM_TARGET"; ln -s "$SHIM_OUTSIDE" "$SHIM_TARGET"';
  process.env.SHIM_TARGET = target;
  process.env.SHIM_OUTSIDE = outside;
  process.env.SHIM_REPO = repo;
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => {
      assertStablePt(e, /O worktree criado resolveu para fora do estado local; criação revertida\.$/);
      return true;
    },
  );
  assert.equal(await branchTip(realGit, repo), '', 'branch criada nesta chamada sobreviveu ao rollback');
  assert.deepEqual(await readdir(join(stateReal, 'worktree-metadata')), []);
});

test('worktree fora do estado com branch divergente retém a branch e nomeia a retenção', async (t) => {
  const { root, repo, state } = await makeRepo(t);
  const { realGit } = await installGitShim(t, root);
  const stateReal = await realpath(state);
  const target = join(stateReal, 'worktrees', 'firmvs', TASK);
  const outside = join(root, 'outside');
  await mkdir(outside, { recursive: true });
  process.env.SHIM_AFTER_ADD = [
    'rm -rf "$SHIM_TARGET"; ln -s "$SHIM_OUTSIDE" "$SHIM_TARGET"',
    'other=$("$REAL" -C "$SHIM_REPO" commit-tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904 -m shim)',
    '"$REAL" -C "$SHIM_REPO" update-ref "refs/heads/$SHIM_BRANCH" "$other"',
  ].join('; ');
  process.env.SHIM_TARGET = target;
  process.env.SHIM_OUTSIDE = outside;
  process.env.SHIM_REPO = repo;
  process.env.SHIM_BRANCH = BRANCH;
  process.env.GIT_AUTHOR_NAME = 't';
  process.env.GIT_AUTHOR_EMAIL = 't@t';
  process.env.GIT_COMMITTER_NAME = 't';
  process.env.GIT_COMMITTER_EMAIL = 't@t';
  t.after(async () => {
    for (const key of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete process.env[key];
  });
  await assert.rejects(
    createManagedWorktree(createInput(repo, state)),
    (e) => assertStablePt(e, /O worktree criado resolveu para fora do estado local; criação revertida\. A branch gerenciada foi retida porque não aponta mais para o commit base\./),
  );
  const tip = await branchTip(realGit, repo);
  assert.notEqual(tip, '');
  const base = (await execFileAsync(realGit, ['rev-parse', '--verify', 'refs/heads/main^{commit}'], { cwd: repo })).stdout.trim();
  assert.notEqual(tip, base);
  assert.deepEqual(await readdir(join(stateReal, 'worktree-metadata')), []);
});

test('inspect fora de repositório reporta não-repositório sem lançar (branch válida ou inválida)', async (t) => {
  const { root, state } = await makeRepo(t);
  const plain = join(root, 'plain');
  await mkdir(plain, { recursive: true });
  assert.deepEqual(
    await inspectWorkspaceRepository({ workspace_root: plain, default_branch: 'main', state_directory: state }),
    { is_repository: false, branch_name_valid: true, branch_exists: false, state_inside_repository: false, state_ignored: false },
  );
  assert.deepEqual(
    await inspectWorkspaceRepository({ workspace_root: plain, default_branch: '', state_directory: state }),
    { is_repository: false, branch_name_valid: false, branch_exists: false, state_inside_repository: false, state_ignored: false },
  );
});

test('inspect com toplevel inexistente reporta não-repositório sem lançar nem tocar o estado', async (t) => {
  const { root, repo, state } = await makeRepo(t);
  await installGitShim(t, root);
  process.env.SHIM_FAKE_TOPLEVEL = join(root, 'nao-existe');
  assert.deepEqual(
    await inspectWorkspaceRepository({ workspace_root: repo, default_branch: 'main', state_directory: state }),
    { is_repository: false, branch_name_valid: true, branch_exists: false, state_inside_repository: false, state_ignored: false },
  );
  assert.deepEqual(await readdir(state), []);
});

test('remove com runner-locks somente leitura falha na publicação do lock e preserva o worktree', async (t) => {
  const { repo, state } = await makeRepo(t);
  const created = await createManagedWorktree(createInput(repo, state));
  const locks = join(state, 'runner-locks');
  await mkdir(locks, { recursive: true, mode: 0o700 });
  await chmod(locks, 0o500);
  t.after(async () => chmod(locks, 0o700).catch(() => undefined));
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK }),
    (e) => assertStablePt(e, /Não foi possível adquirir o lock de remoção do worktree\./),
  );
  assert.deepEqual(await listManagedWorktrees(state), [created]);
  await chmod(locks, 0o700);
  const removed = await removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK });
  assert.deepEqual(removed, created);
  assert.deepEqual(await listManagedWorktrees(state), []);
});
