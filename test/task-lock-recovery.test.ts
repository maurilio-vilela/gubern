import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  reviseDraftTaskPlan,
  saveNewTaskPlan,
  transitionTask,
  type TaskPlan,
} from '../src/task-scheduler.js';
import { inspectRecoveryState } from '../src/recovery-inspection.js';

// C7-16 (ADR-0009, GUB-017): o lock por tarefa de `transitionTask`/
// `reviseDraftTaskPlan` era um `open(wx)` vazio sem dono — um crash (SIGKILL)
// entre adquirir e liberar deixava um lock residual indistinguível de um
// escritor vivo e toda transição/revisão seguinte falhava para sempre.
// Agora o detentor grava {pid, token, acquired_at} (padrão da Frente 98 no
// ledger) e o contendente rouba somente com PID comprovadamente morto
// (ESRCH), reconferido estável; PID vivo/próprio, lock corrompido e symlink
// permanecem fail-closed sem mutação. C7-17: o lock passou a nascer completo
// via link(tmp,payload) — lock vazio estável (resíduo da janela wx→dono) é
// recuperado deterministicamente pelo mesmo rename verificado.

const ID = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';
const BUSY = /Esta tarefa está sendo atualizada por outro processo; tente novamente\./;

const plan = (id: string, overrides: Record<string, unknown> = {}): TaskPlan => ({
  task_id: id,
  workspace_id: 'firmvs',
  objective: 'Objetivo direto',
  status: 'draft',
  dependencies: [],
  context_refs: ['docs/readme.md'],
  constraints: [],
  acceptance_criteria: ['critério verificável'],
  risk_level: 'L1',
  budget: { max_estimated_cost: 1, currency: 'BRL', max_runtime_seconds: 60 },
  created_at: '2026-12-15T00:00:00.000Z',
  ...overrides,
} as TaskPlan);

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'task-lock-recovery-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

const lockPathOf = (dir: string, id: string) => join(dir, 'plans', '.' + id + '.lock');

const ownerContent = (pid: number) =>
  JSON.stringify({ pid, token: randomUUID(), acquired_at: '2026-12-15T10:00:00.000Z' }) + '\n';

async function exitedChildPid(): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const child = spawn(process.execPath, ['-e', '']);
    const pid = child.pid;
    await new Promise<void>((resolve) => { child.once('exit', () => resolve()); });
    if (pid !== undefined) {
      try { process.kill(pid, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return pid;
      }
    }
  }
  throw new Error('não foi possível obter um PID morto para a sonda');
}

async function seedPlan(dir: string, id: string = ID): Promise<void> {
  await saveNewTaskPlan(dir, plan(id));
}

test('C7-16: lock órfão de PID morto é recuperado deterministicamente na transição', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  const lockPath = lockPathOf(dir, ID);
  await writeFile(lockPath, ownerContent(await exitedChildPid()), { mode: 0o600 });
  const result = await transitionTask(dir, ID, 'ready');
  assert.equal(result.current.status, 'ready');
  assert.equal(result.replay, 'none');
  // Nenhum resíduo: nem o lock roubado (.stale) nem o lock liberado restam.
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json']);
});

test('C7-16: lock órfão de PID morto também é recuperado na revisão de draft', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  await writeFile(lockPathOf(dir, ID), ownerContent(await exitedChildPid()), { mode: 0o600 });
  const result = await reviseDraftTaskPlan(dir, ID, { objective: 'Objetivo revisado' });
  assert.equal(result.current.objective, 'Objetivo revisado');
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json']);
});

test('C7-16: PID vivo e PID próprio mantêm fail-closed sem tocar o lock nem o plano', { timeout: 30_000 }, async (t) => {
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
  t.after(async () => { sleeper.kill('SIGKILL'); });
  // C9-21: cada chamada com dono vivo paga o deadline cheio de 2 s por
  // desenho; os quatro cenários (2 PIDs × transição/revisão) usam locks e
  // diretórios independentes e falham fechados sem mutação, então disputar
  // em paralelo exercita exatamente as mesmas chamadas — só não serializa
  // quatro esperas de relógio idênticas uma após a outra.
  const scenarios: { dir: string; lockPath: string; content: string }[] = [];
  for (const pid of [sleeper.pid!, process.pid]) {
    const dir = await stateDir(t);
    await seedPlan(dir);
    const lockPath = lockPathOf(dir, ID);
    const content = ownerContent(pid);
    await writeFile(lockPath, content, { mode: 0o600 });
    scenarios.push({ dir, lockPath, content });
  }
  await Promise.all(scenarios.flatMap(({ dir }) => [
    assert.rejects(transitionTask(dir, ID, 'ready'), BUSY),
    assert.rejects(reviseDraftTaskPlan(dir, ID, { objective: 'x' }), BUSY),
  ]));
  for (const { dir, lockPath, content } of scenarios) {
    assert.equal(await readFile(lockPath, 'utf8'), content, 'lock alheio intacto');
    const onDisk = JSON.parse(await readFile(join(dir, 'plans', ID + '.json'), 'utf8')) as TaskPlan;
    assert.equal(onDisk.status, 'draft', 'plano intacto');
    assert.equal(onDisk.objective, 'Objetivo direto');
  }
});

test('C7-16: lock corrompido ou com dono malformado falha fechado sem roubo nem mutação', { timeout: 30_000 }, async (t) => {
  const deadPid = await exitedChildPid();
  const variants: readonly string[] = [
    'not-json\n',
    ' \n',
    JSON.stringify({ pid: deadPid }) + '\n',
    JSON.stringify({ pid: String(deadPid), token: randomUUID(), acquired_at: '2026-12-15T10:00:00.000Z' }) + '\n',
    JSON.stringify({ pid: deadPid, token: 'forjado', acquired_at: '2026-12-15T10:00:00.000Z' }) + '\n',
    JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: '2026-12-15T10:00:00.000Z', extra: 1 }) + '\n',
    JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: 'ontem' }) + '\n',
    JSON.stringify({ pid: 0, token: randomUUID(), acquired_at: '2026-12-15T10:00:00.000Z' }) + '\n',
    '[' + JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: '2026-12-15T10:00:00.000Z' }) + ']\n',
  ];
  // C9-21: variantes em diretórios independentes; a graça de lock
  // desconhecido (250 ms) de cada uma é espera de relógio, não interação —
  // disputar em paralelo preserva cada asserção e não serializa as graças.
  const scenarios: { index: number; dir: string; lockPath: string; content: string }[] = [];
  for (const [index, content] of variants.entries()) {
    const dir = await stateDir(t);
    await seedPlan(dir);
    const lockPath = lockPathOf(dir, ID);
    await writeFile(lockPath, content, { mode: 0o600 });
    scenarios.push({ index, dir, lockPath, content });
  }
  await Promise.all(scenarios.map(({ index, dir }) =>
    assert.rejects(transitionTask(dir, ID, 'ready'), BUSY, 'variante ' + index)));
  for (const { index, dir, lockPath, content } of scenarios) {
    assert.equal(await readFile(lockPath, 'utf8'), content, 'variante ' + index + ': lock intacto');
    const onDisk = JSON.parse(await readFile(join(dir, 'plans', ID + '.json'), 'utf8')) as TaskPlan;
    assert.equal(onDisk.status, 'draft', 'variante ' + index + ': plano intacto');
  }
});

test('C7-17: lock vazio estável (crash entre wx e gravação do dono) é recuperado na transição e na revisão', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  await writeFile(lockPathOf(dir, ID), '', { mode: 0o600 });
  const result = await transitionTask(dir, ID, 'ready');
  assert.equal(result.current.status, 'ready');
  assert.equal(result.replay, 'none');
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json'], 'sem resíduo de lock/tmp/stale');

  const dir2 = await stateDir(t);
  await seedPlan(dir2);
  await writeFile(lockPathOf(dir2, ID), '', { mode: 0o600 });
  const revised = await reviseDraftTaskPlan(dir2, ID, { objective: 'Objetivo revisado' });
  assert.equal(revised.current.objective, 'Objetivo revisado');
  assert.deepEqual(await readdir(join(dir2, 'plans')), [ID + '.json'], 'sem resíduo na revisão');
});

test('C7-17: lock vazio com permissões amplas segue fail-closed sem roubo nem mutação', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  const lockPath = lockPathOf(dir, ID);
  await writeFile(lockPath, '', { mode: 0o644 });
  await assert.rejects(transitionTask(dir, ID, 'ready'), BUSY);
  assert.equal(await readFile(lockPath, 'utf8'), '');
  const onDisk = JSON.parse(await readFile(join(dir, 'plans', ID + '.json'), 'utf8')) as TaskPlan;
  assert.equal(onDisk.status, 'draft', 'plano intacto');
});

test('C7-17: dois contendentes disputando o lock vazio — exatamente uma recuperação, avanço único', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  await writeFile(lockPathOf(dir, ID), '', { mode: 0o600 });
  const results = await Promise.allSettled([
    transitionTask(dir, ID, 'ready'),
    transitionTask(dir, ID, 'ready'),
  ]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
  const values = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
  assert.equal(values.filter((v) => v?.replay === 'none').length, 1);
  assert.equal(values.filter((v) => v?.replay === 'idempotent').length, 1);
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json'], 'sem resíduo');
});

test('C7-16: lock como symlink falha fechado e nunca segue nem remove o alvo', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  const target = join(dir, 'alvo-fora.lock');
  await writeFile(target, ownerContent(await exitedChildPid()), { mode: 0o600 });
  const lockPath = lockPathOf(dir, ID);
  await symlink(target, lockPath);
  await assert.rejects(transitionTask(dir, ID, 'ready'), BUSY);
  assert.ok((await lstat(lockPath)).isSymbolicLink(), 'symlink intacto');
  assert.equal(await readFile(target, 'utf8').then((c) => c.length > 0), true, 'alvo intacto');
  const onDisk = JSON.parse(await readFile(join(dir, 'plans', ID + '.json'), 'utf8')) as TaskPlan;
  assert.equal(onDisk.status, 'draft');
});

test('C7-16: transições concorrentes idênticas serializam — um avança, o outro é replay idempotente', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  const results = await Promise.allSettled([
    transitionTask(dir, ID, 'ready'),
    transitionTask(dir, ID, 'ready'),
  ]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
  const values = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
  assert.equal(values.filter((v) => v?.replay === 'none').length, 1);
  assert.equal(values.filter((v) => v?.replay === 'idempotent').length, 1);
  for (const value of values) assert.equal(value?.current.status, 'ready');
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json'], 'sem lock residual');
});

test('C7-16: lock de tarefa com dono canônico é diagnosticado available (pid/started_at) pela inspeção', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await seedPlan(dir);
  await seedPlan(dir, OTHER);
  const content = ownerContent(424242);
  await writeFile(lockPathOf(dir, ID), content, { mode: 0o600 });
  const inspection = await inspectRecoveryState(dir);
  const entry = inspection.locks.find((lock) => lock.name === '.' + ID + '.lock');
  assert.ok(entry, 'lock de tarefa presente na inspeção');
  assert.equal(entry.kind, 'task-transition');
  assert.equal(entry.metadata, 'available');
  assert.equal(entry.pid, 424242);
  assert.equal(entry.started_at, '2026-12-15T10:00:00.000Z');
  // Lock vazio (crash entre wx e gravação do dono) segue classificado empty.
  await mkdir(join(dir, 'runner-locks'), { mode: 0o700 }).catch(() => undefined);
  await writeFile(lockPathOf(dir, OTHER), '', { mode: 0o600 });
  const again = await inspectRecoveryState(dir);
  const empty = again.locks.find((lock) => lock.name === '.' + OTHER + '.lock');
  assert.equal(empty?.metadata, 'empty');
  assert.equal(empty?.pid, undefined);
});
