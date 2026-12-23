import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { acquireRunnerLock } from '../src/sandbox-runner.js';
import { acquireSupervisorLifeLock } from '../src/runtime-backoff-supervisor.js';
import { createManagedWorktree, removeManagedWorktree } from '../src/worktree-manager.js';

// AUTO-05 (GUB-017): três locks publicavam o dono com `open(lockPath,'wx')`
// vazio e só depois `writeFile({pid,...})` — SIGKILL nessa janela deixava um
// lock vazio permanente (runner/worktree recusavam EEXIST para sempre; o
// supervisor caía no "ilegível ou inválido" eterno). Espelha AUTO-01/C7-17:
// o detentor publica o payload completo via link(tmp, lock) (nunca nasce
// vazio) e o contendente rouba o lock vazio ESTÁVEL (identidade inalterada
// por grace 250 ms + reconferência 30 ms, rename verificado). Vazio
// instável/permissivo/symlink, malformado não-vazio e dono vivo seguem
// fail-closed com as mensagens estáveis atuais, sem mutação.

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const RUNNER_BUSY = /Já existe uma execução runner para esta tarefa/;
const WORKTREE_BUSY = /execução runner ativa ou lock residual/;
const SUPERVISOR_UNREADABLE = /Lock do supervisor ilegível ou inválido/;
const SUPERVISOR_RUNNING = /supervisor em execução/;

const delay = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

async function tempState(t: test.TestContext, prefix: string): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => rm(state, { recursive: true, force: true }));
  return state;
}

/** Diretório runner-locks 0700 com o lock nomeado semeado (conteúdo/modo dados). */
async function seedRunnerLock(
  t: test.TestContext,
  content: string,
  mode = 0o600,
): Promise<{ state: string; lockPath: string; locksDir: string }> {
  const state = await tempState(t, 'gubern-auto05-runner-');
  const locksDir = join(state, 'runner-locks');
  await mkdir(locksDir, { recursive: true, mode: 0o700 });
  await chmod(locksDir, 0o700);
  const lockPath = join(locksDir, 'firmvs-' + TASK + '.lock');
  await writeFile(lockPath, content, { mode });
  await chmod(lockPath, mode);
  return { state, lockPath, locksDir };
}

const runnerPayload = (): string => JSON.stringify({
  workspace_id: 'firmvs', task_id: TASK, pid: process.pid, started_at: new Date().toISOString(),
}) + '\n';

test('AUTO-05: lock de runner vazio estável (resíduo wx->write) é recuperado', { timeout: 30_000 }, async (t) => {
  const { state, lockPath, locksDir } = await seedRunnerLock(t, '');
  const release = await acquireRunnerLock(state, 'firmvs', TASK);
  const payload = JSON.parse(await readFile(lockPath, 'utf8')) as Record<string, unknown>;
  assert.equal(payload.workspace_id, 'firmvs');
  assert.equal(payload.task_id, TASK);
  assert.equal(payload.pid, process.pid);
  assert.equal(typeof payload.started_at, 'string');
  await release();
  assert.deepEqual(await readdir(locksDir), [], 'sem resíduo de lock/tmp/stale após liberar');
});

test('AUTO-05: dois contendentes no lock de runner vazio — exatamente um adquire', { timeout: 30_000 }, async (t) => {
  const { state, locksDir } = await seedRunnerLock(t, '');
  const results = await Promise.allSettled([
    acquireRunnerLock(state, 'firmvs', TASK),
    acquireRunnerLock(state, 'firmvs', TASK),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match((rejected[0] as PromiseRejectedResult).reason.message, RUNNER_BUSY);
  await (fulfilled[0] as PromiseFulfilledResult<() => Promise<void>>).value();
  assert.deepEqual(await readdir(locksDir), [], 'sem resíduo após liberar');
});

test('AUTO-05: lock de runner não-vazio de dono vivo segue recusado e intacto', { timeout: 30_000 }, async (t) => {
  const payload = runnerPayload();
  const { state, lockPath } = await seedRunnerLock(t, payload);
  await assert.rejects(acquireRunnerLock(state, 'firmvs', TASK), RUNNER_BUSY);
  assert.equal(await readFile(lockPath, 'utf8'), payload, 'lock alheio intacto');
});

test('AUTO-05: lock de runner vazio permissivo ou symlink segue fail-closed sem mutação', { timeout: 30_000 }, async (t) => {
  const permissive = await seedRunnerLock(t, '', 0o644);
  await assert.rejects(acquireRunnerLock(permissive.state, 'firmvs', TASK), RUNNER_BUSY);
  assert.equal(await readFile(permissive.lockPath, 'utf8'), '');
  assert.equal((await lstat(permissive.lockPath)).mode & 0o077, 0o044);

  const state = await tempState(t, 'gubern-auto05-runner-link-');
  const locksDir = join(state, 'runner-locks');
  await mkdir(locksDir, { recursive: true, mode: 0o700 });
  await chmod(locksDir, 0o700);
  const target = join(state, 'alvo.txt');
  const targetPayload = runnerPayload();
  await writeFile(target, targetPayload, { mode: 0o600 });
  const lockPath = join(locksDir, 'firmvs-' + TASK + '.lock');
  await symlink(target, lockPath);
  await assert.rejects(acquireRunnerLock(state, 'firmvs', TASK), RUNNER_BUSY);
  assert.equal(await readFile(target, 'utf8'), targetPayload, 'alvo do symlink intacto');
  assert.ok((await lstat(lockPath)).isSymbolicLink(), 'symlink intacto');
});

// AUTO-36: a asserção de rejeição é anexada no mesmo turno síncrono da
// aquisição (antes de qualquer await do teste). Antes, `assert.rejects`
// só era chamado depois de `delay`+`writeFile`: se a escrita aterrissasse
// antes da primeira inspeção do contendente (caminho ocupado imediato), a
// promise rejeitava sem handler durante os awaits do teste e o runner
// atribuía a rejeição não tratada ao teste (PromiseRejectionHandledWarning
// observado em sonda sob paralelismo, 1/48 cópias) — flake sem afrouxar a
// asserção: mesmos regex e conteúdo final intacto.
test('AUTO-05: lock de runner vazio que perde a estabilidade na grace segue fail-closed', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await seedRunnerLock(t, '');
  const pending = acquireRunnerLock(state, 'firmvs', TASK);
  const assertion = assert.rejects(pending, RUNNER_BUSY);
  await delay(30);
  await writeFile(lockPath, 'not-json\n', { mode: 0o600 });
  await assertion;
  assert.equal(await readFile(lockPath, 'utf8'), 'not-json\n', 'lock alheio intacto');
});

const supervisorLockName = 'runtime-backoff-supervisor.lock';

async function seedSupervisorLock(
  t: test.TestContext,
  content: string,
  mode = 0o600,
): Promise<{ state: string; lockPath: string }> {
  const state = await tempState(t, 'gubern-auto05-supervisor-');
  const lockPath = join(state, supervisorLockName);
  await writeFile(lockPath, content, { mode });
  await chmod(lockPath, mode);
  return { state, lockPath };
}

test('AUTO-05: lock de vida do supervisor vazio estável é recuperado (não é "ilegível" eterno)', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await seedSupervisorLock(t, '');
  const release = await acquireSupervisorLifeLock(state);
  const payload = JSON.parse(await readFile(lockPath, 'utf8')) as Record<string, unknown>;
  assert.equal(payload.pid, process.pid);
  assert.equal(typeof payload.started_at, 'string');
  await release();
  assert.deepEqual(await readdir(state), [], 'sem resíduo de lock/tmp após liberar');
});

// AUTO-36: o perdedor falha fechado, mas a mensagem estável depende de
// onde a leitura de classificação aterrissa na publicação do vencedor:
// `acquireSupervisorLifeLock` publica via `link(tmp, lock)` e só depois
// remove o tmp — nessa janela o lock tem nlink=2 e
// `readSupervisorLifeLock` o rejeita (guarda nlink!==1), caindo no
// "ilegível ou inválido"; fora dela, o payload válido com pid vivo rende
// "supervisor em execução". Sob carga o `rm(tmp)` do vencedor atrasa
// (threadpool) e a janela alarga — reproduzido em sonda com 24 cópias
// paralelas do arquivo (1/72: perdedor com "ilegível ou inválido" em vez
// de "em execução"). O pino central permanece exato (exatamente um
// adquire, o outro rejeita fail-closed sem mutar o lock do vencedor, sem
// resíduo) e o desfecho "em execução" segue pinado deterministicamente
// nos testes de dono vivo deste arquivo e do supervisor; aqui a rejeição
// é aceita apenas nas duas mensagens estáveis fail-closed do módulo.
test('AUTO-05: dois contendentes no lock do supervisor vazio — exatamente um adquire', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await seedSupervisorLock(t, '');
  const results = await Promise.allSettled([
    acquireSupervisorLifeLock(state),
    acquireSupervisorLifeLock(state),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const message = (rejected[0] as PromiseRejectedResult).reason.message as string;
  assert.match(message, /Já existe um supervisor em execução|Lock do supervisor ilegível ou inválido/);
  const winnerPayload = JSON.parse(await readFile(lockPath, 'utf8')) as Record<string, unknown>;
  assert.equal(winnerPayload.pid, process.pid, 'payload do vencedor intacto após a contenção');
  await (fulfilled[0] as PromiseFulfilledResult<() => Promise<void>>).value();
  assert.deepEqual(await readdir(state), [], 'sem resíduo após liberar');
});

test('AUTO-05: lock do supervisor vazio permissivo/malformado segue ilegível fail-closed intacto', { timeout: 30_000 }, async (t) => {
  const permissive = await seedSupervisorLock(t, '', 0o644);
  await assert.rejects(acquireSupervisorLifeLock(permissive.state), SUPERVISOR_UNREADABLE);
  assert.equal(await readFile(permissive.lockPath, 'utf8'), '');

  const malformed = await seedSupervisorLock(t, 'not-json\n');
  await assert.rejects(acquireSupervisorLifeLock(malformed.state), SUPERVISOR_UNREADABLE);
  assert.equal(await readFile(malformed.lockPath, 'utf8'), 'not-json\n', 'lock alheio intacto');
});

test('AUTO-05: dono vivo do supervisor segue recusado; dono morto comprovado segue substituído', { timeout: 30_000 }, async (t) => {
  const livePayload = JSON.stringify({ pid: process.pid, started_at: '2026-01-01T00:00:00.000Z' }) + '\n';
  const live = await seedSupervisorLock(t, livePayload);
  await assert.rejects(acquireSupervisorLifeLock(live.state), SUPERVISOR_RUNNING);
  assert.equal(await readFile(live.lockPath, 'utf8'), livePayload, 'lock alheio intacto');

  const deadPayload = JSON.stringify({ pid: 4194303, started_at: '2026-01-01T00:00:00.000Z' }) + '\n';
  const dead = await seedSupervisorLock(t, deadPayload);
  const release = await acquireSupervisorLifeLock(dead.state);
  const payload = JSON.parse(await readFile(dead.lockPath, 'utf8')) as Record<string, unknown>;
  assert.equal(payload.pid, process.pid);
  await release();
});

// AUTO-41: a janela `link(tmp, lock) -> rm(tmp)` do vencedor deixa o lock
// válido com nlink=2 por microssegundos. A leitura de classificação da
// contenção reconfere após espera curta (padrão `transient_link` do
// control-plane-lock); o elo extra é removido enquanto a aquisição do
// perdedor ainda está em curso e o desfecho é o de dono vivo, com o
// payload do vencedor intacto. Hardlink persistente (nlink=2 estável)
// segue ilegível fail-closed, sem mutação (nunca fail-open).
test('AUTO-41: lock do supervisor válido com nlink=2 transitório classifica o perdedor como dono vivo', { timeout: 30_000 }, async (t) => {
  const livePayload = JSON.stringify({ pid: process.pid, started_at: '2026-01-01T00:00:00.000Z' }) + '\n';
  const { state, lockPath } = await seedSupervisorLock(t, livePayload);
  const extra = join(state, 'runtime-backoff-supervisor.lock.extra');
  await link(lockPath, extra);
  const unlinking = delay(30).then(() => rm(extra, { force: true }));
  await assert.rejects(acquireSupervisorLifeLock(state), SUPERVISOR_RUNNING);
  await unlinking;
  assert.equal(await readFile(lockPath, 'utf8'), livePayload, 'payload do dono intacto');
});

test('AUTO-41: hardlink persistente no lock do supervisor segue ilegível fail-closed intacto', { timeout: 30_000 }, async (t) => {
  const livePayload = JSON.stringify({ pid: process.pid, started_at: '2026-01-01T00:00:00.000Z' }) + '\n';
  const { state, lockPath } = await seedSupervisorLock(t, livePayload);
  const extra = join(state, 'runtime-backoff-supervisor.lock.extra');
  await link(lockPath, extra);
  await assert.rejects(acquireSupervisorLifeLock(state), SUPERVISOR_UNREADABLE);
  assert.equal(await readFile(lockPath, 'utf8'), livePayload, 'payload intacto');
  assert.equal((await lstat(lockPath)).nlink, 2, 'hardlink persistente não removido');
  assert.equal((await lstat(extra)).nlink, 2);
});

test('AUTO-05: remoção de worktree com lock vazio estável residual prossegue e limpa', { timeout: 60_000 }, async (t) => {
  const root = await tempState(t, 'gubern-auto05-worktree-');
  const repo = join(root, 'repo');
  const state = join(root, 'state');
  await mkdir(repo, { recursive: true });
  await mkdir(state, { recursive: true });
  const git = (args: string[], cwd = repo) => promisify(execFile)('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd });
  await git(['init', '-q', '-b', 'main']);
  await git(['commit', '-q', '--allow-empty', '-m', 'x']);
  const created = await createManagedWorktree({
    state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK, base_branch: 'main',
  });
  // Resíduo da janela wx->writeFile do escritor antigo: lock vazio 0600.
  const locksDir = join(state, 'runner-locks');
  await mkdir(locksDir, { recursive: true, mode: 0o700 });
  await chmod(locksDir, 0o700);
  const lockPath = join(locksDir, 'firmvs-' + TASK + '.lock');
  await writeFile(lockPath, '', { mode: 0o600 });
  await chmod(lockPath, 0o600);
  const removed = await removeManagedWorktree({
    state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK,
  });
  assert.equal(removed.worktree_path, created.worktree_path);
  assert.deepEqual(await readdir(locksDir), [], 'sem resíduo de lock/tmp após remover');
});

test('AUTO-05: remoção de worktree com lock não-vazio alheio segue recusada e intacta', { timeout: 60_000 }, async (t) => {
  const root = await tempState(t, 'gubern-auto05-worktree-live-');
  const repo = join(root, 'repo');
  const state = join(root, 'state');
  await mkdir(repo, { recursive: true });
  await mkdir(state, { recursive: true });
  const git = (args: string[], cwd = repo) => promisify(execFile)('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd });
  await git(['init', '-q', '-b', 'main']);
  await git(['commit', '-q', '--allow-empty', '-m', 'x']);
  await createManagedWorktree({
    state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK, base_branch: 'main',
  });
  const locksDir = join(state, 'runner-locks');
  await mkdir(locksDir, { recursive: true, mode: 0o700 });
  await chmod(locksDir, 0o700);
  const lockPath = join(locksDir, 'firmvs-' + TASK + '.lock');
  const payload = JSON.stringify({
    workspace_id: 'firmvs', task_id: TASK, operation: 'worktree-remove', pid: process.pid,
    started_at: new Date().toISOString(),
  }) + '\n';
  await writeFile(lockPath, payload, { mode: 0o600 });
  await assert.rejects(
    removeManagedWorktree({ state_directory: state, workspace_id: 'firmvs', workspace_root: repo, task_id: TASK }),
    WORKTREE_BUSY,
  );
  assert.equal(await readFile(lockPath, 'utf8'), payload, 'lock alheio intacto');
});
