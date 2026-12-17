import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildTaskPlanDag,
  buildTaskPlanRisk,
  filterSchedulerQueue,
  filterTaskPlans,
  getTaskPlan,
  listTaskPlans,
  saveNewTaskPlan,
  transitionTask,
  validateNewDependencies,
  validateTaskEnvelope,
  type TaskPlan,
} from '../src/task-scheduler.js';

// C7-09 (GUB-017): a cobertura persistida/CLI do task-scheduler (envelope
// nominal em task-envelope.test.ts, caos de plano em task-plan-chaos.test.ts)
// exercita entradas bem-tipadas. Esta suíte sonda a superfície direta com
// tipos impossíveis, coerções e erros do SO, exigindo erro estável PT —
// nunca TypeError cru, nunca coerção silenciosa de identidade.

const ID = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';

const plan = (overrides: Record<string, unknown> = {}): TaskPlan => ({
  task_id: ID,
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

const stateDir = async (): Promise<string> => mkdtemp(join(tmpdir(), 'task-scheduler-direct-'));

function assertStableError(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, 'deve ser Error');
  assert.equal(error instanceof TypeError, false, 'nunca TypeError cru: ' + String(error));
  assert.match(error.message, pattern);
  return true;
}

test('C7-09: envelope direto recusa listas esparsas sem aceitar buraco como texto', () => {
  assert.throws(
    () => validateTaskEnvelope({ ...plan(), acceptance_criteria: new Array(1) }),
    (e: unknown) => assertStableError(e, /critérios de aceite/));
  assert.throws(
    () => validateTaskEnvelope({ ...plan(), context_refs: [, 'a'] }),
    (e: unknown) => assertStableError(e, /context_refs deve ser uma lista de textos/));
  assert.throws(
    () => validateTaskEnvelope({ ...plan(), constraints: [,] }),
    (e: unknown) => assertStableError(e, /constraints deve ser uma lista de textos/));
  assert.throws(
    () => validateTaskEnvelope({ ...plan(), dependencies: [, OTHER] }),
    (e: unknown) => assertStableError(e, /identidade, estado ou dependências inconsistentes/));
  // Denso e válido segue aceito.
  assert.equal(validateTaskEnvelope(plan()).task_id, ID);
});

test('C7-09: identidades forjadas por coerção nunca aliasam ids legítimos', async () => {
  const dir = await stateDir();
  await saveNewTaskPlan(dir, plan());
  await assert.rejects(
    getTaskPlan(dir, [ID] as unknown as string),
    (e: unknown) => assertStableError(e, /Task ID inválido/));
  await assert.rejects(
    transitionTask(dir, [ID] as unknown as string, 'ready'),
    (e: unknown) => assertStableError(e, /Task ID inválido/));
  await assert.rejects(
    validateNewDependencies(dir, ['firmvs'] as unknown as string, []),
    (e: unknown) => assertStableError(e, /Workspace inválido para dependências/));
  await assert.rejects(
    saveNewTaskPlan(dir, null as unknown as TaskPlan),
    (e: unknown) => assertStableError(e, /envelope deve ser um objeto/));
});

test('C7-09: transição com status forjado recusa antes de tocar o disco', async () => {
  const dir = await stateDir();
  await saveNewTaskPlan(dir, plan());
  for (const forged of [['ready'], { toString: () => 'ready' }, 'running', null, 7] as unknown[]) {
    await assert.rejects(
      transitionTask(dir, ID, forged as 'ready'),
      (e: unknown) => assertStableError(e, /Status de destino inválido/));
  }
  const onDisk = JSON.parse(await readFile(join(dir, 'plans', ID + '.json'), 'utf8')) as TaskPlan;
  assert.equal(onDisk.status, 'draft', 'disco intacto após recusas');
  const ok = await transitionTask(dir, ID, 'ready');
  assert.equal(ok.current.status, 'ready');
});

test('C7-09: filtros diretos recusam coleção/filtro/entrada impossíveis e workspace coercitivo', () => {
  assert.throws(() => filterTaskPlans(null as unknown as TaskPlan[]),
    (e: unknown) => assertStableError(e, /Lista de planos inválida/));
  assert.throws(() => filterTaskPlans([plan()], null as never),
    (e: unknown) => assertStableError(e, /Filtro inválido/));
  assert.throws(() => filterTaskPlans([null] as unknown as TaskPlan[]),
    (e: unknown) => assertStableError(e, /Lista de planos inválida/));
  assert.throws(() => filterTaskPlans([plan()], { workspace_id: ['firmvs'] as unknown as string }),
    (e: unknown) => assertStableError(e, /Filtro de workspace inválido/));
  const queue = [{ task_id: ID, workspace_id: 'firmvs', status: 'queued' as const, created_at: '2026-12-15T00:00:00.000Z', blocked_by: [], eligible: true }];
  assert.throws(() => filterSchedulerQueue(queue, { workspace_id: ['firmvs'] as unknown as string }),
    (e: unknown) => assertStableError(e, /Filtro de workspace inválido para task scheduler/));
  assert.throws(() => filterSchedulerQueue(null as never),
    (e: unknown) => assertStableError(e, /Fila do scheduler inválida/));
  assert.throws(() => filterSchedulerQueue([null] as never),
    (e: unknown) => assertStableError(e, /Fila do scheduler inválida/));
});

test('C7-09: DAG direto falha fechado sem TypeError cru para entradas impossíveis', () => {
  assert.throws(() => buildTaskPlanDag(null as never),
    (e: unknown) => assertStableError(e, /DAG de tarefas inválido: a lista de planos deve ser uma lista/));
  assert.throws(() => buildTaskPlanDag([null] as unknown as TaskPlan[]),
    (e: unknown) => assertStableError(e, /plano deve ser um objeto/));
  assert.throws(() => buildTaskPlanDag([
    plan({ dependencies: [], created_at: 123 }),
    plan({ task_id: OTHER, dependencies: [], created_at: 456 }),
  ]),
  (e: unknown) => assertStableError(e, /workspace_id e created_at devem ser textos/));
  assert.throws(() => buildTaskPlanDag([plan({ task_id: [ID], dependencies: [] })]),
    (e: unknown) => assertStableError(e, /Task ID inválido/));
  assert.throws(() => buildTaskPlanDag([plan({ dependencies: null })]),
    (e: unknown) => assertStableError(e, /dependências devem ser uma lista/));
  assert.equal(buildTaskPlanDag([plan()]).nodes.length, 1);
});

test('C7-09: risco direto recusa deadline não-texto em vez de projetar achado forjado', () => {
  const reference = new Date('2026-12-15T12:00:00.000Z');
  assert.throws(() => buildTaskPlanRisk([plan({ deadline: 123 })], ID, reference),
    (e: unknown) => assertStableError(e, /deadline deve ser um timestamp válido ou null/));
  const overdue = buildTaskPlanRisk([plan({ deadline: '2020-01-01T00:00:00.000Z' })], ID, reference);
  assert.ok(overdue.findings.some((finding) => finding.code === 'deadline_overdue'));
});

test('C7-09: erros do SO e diretório impossível viram erro estável PT sem caminho absoluto', async () => {
  const dir = await stateDir();
  const fileState = join(dir, 'arquivo');
  await writeFile(fileState, 'x');
  for (const attempt of [
    () => getTaskPlan(fileState, ID),
    () => listTaskPlans(fileState),
    () => saveNewTaskPlan(fileState, plan()),
  ]) {
    await assert.rejects(attempt(), (e: unknown) => {
      assertStableError(e, /Não foi possível/);
      const locked = e as Error;
      assert.equal(locked.message.includes(dir), false, 'sem caminho absoluto: ' + locked.message);
      assert.equal(/ENOTDIR|EACCES/.test(locked.message), false, 'sem código cru do SO');
      return true;
    });
  }
  await assert.rejects(getTaskPlan(123 as unknown as string, ID),
    (e: unknown) => assertStableError(e, /Diretório de estado inválido/));
  await assert.rejects(listTaskPlans(null as unknown as string),
    (e: unknown) => assertStableError(e, /Diretório de estado inválido/));
});

test('C7-09: validações de dependências diretas recusam coleções impossíveis sem TypeError', async () => {
  const dir = await stateDir();
  await saveNewTaskPlan(dir, plan({ task_id: OTHER }));
  await assert.rejects(validateNewDependencies(dir, 'firmvs', null as unknown as string[]),
    (e: unknown) => assertStableError(e, /Dependências devem ser uma lista/));
  await assert.rejects(validateNewDependencies(dir, 'firmvs', [, OTHER] as string[]),
    (e: unknown) => assertStableError(e, /Task ID inválido/));
  await assert.rejects(validateNewDependencies(dir, 'firmvs', [[OTHER]] as unknown as string[]),
    (e: unknown) => assertStableError(e, /Task ID inválido/));
});

test('C7-09: saveNew concorrente do mesmo id grava exatamente um plano, sem sobrescrever', async () => {
  const dir = await stateDir();
  const first = plan({ objective: 'primeiro' });
  const second = plan({ objective: 'segundo' });
  const results = await Promise.allSettled([saveNewTaskPlan(dir, first), saveNewTaskPlan(dir, second)]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'exatamente um vencedor');
  assert.equal(rejected.length, 1);
  assert.match((rejected[0] as PromiseRejectedResult).reason.message, /já existe e não será sobrescrito/);
  const winner = results[0].status === 'fulfilled' ? first : second;
  const onDisk = JSON.parse(await readFile(join(dir, 'plans', ID + '.json'), 'utf8')) as TaskPlan;
  assert.equal(onDisk.objective, winner.objective);
  // Sequencial também continua recusando.
  await assert.rejects(saveNewTaskPlan(dir, plan()),
    (e: unknown) => assertStableError(e, /já existe e não será sobrescrito/));
});
