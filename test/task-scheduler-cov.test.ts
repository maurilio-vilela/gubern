// AUTO-32 (GUB-017, Frente 216-AUTO): ramos não cobertos de src/task-scheduler.ts
// pinados diretamente, SOMENTE TESTES (nenhum src/ tocado). Medição inicial na
// fase paralela completa com --experimental-test-coverage (2685 testes verdes):
// 96,28% de linhas no JS compilado; faixas 38, 209-210, 473-474, 480-481,
// 483-492, 519-520, 522-528, 601-602, 605-614, 816-817, 865-866.
//
// Resíduos honestos (não pinados de propósito, sem gancho determinístico):
// - JS 38 (repasse do erro sem código em wrapOsError): todos os chamadores
//   embrulham chamadas de fs do POSIX, que sempre carregam `code` string; um
//   erro sem código exigiria injeção de falha interna do fs. O ramo com
//   código (JS 36) é pinado diretamente pelo primeiro teste.
// - JS 209-210 (catch do readFile em readPlanFile): o lstat já aprovou o
//   arquivo; falhar depois exige trocar/remover o arquivo entre as duas
//   chamadas — corrida sem gancho. O catch do JSON.parse logo abaixo
//   (JS 215-216) é pinado diretamente pelo segundo teste.
// - JS 473-474 / 519-520 (catch do rename nos roubos de lock morto/vazio):
//   exigiriam revogar a escrita do diretório entre a publicação do tmp
//   concorrente e o rename verificado — corrida com um observador externo,
//   pin por corrida seria flake, não cobertura.
// - JS 480-481 / 522-528 (lstat do stale e restauração por divergência de
//   identidade): remoção/substituição entre o rename e o lstat.
// - JS 601-602 / 605-614 (open/stat do lock recém-publicado): substituir ou
//   remover o lock entre o link e o open — mesma corrida.
// - JS 816-817 (guarda de identidade em buildRevisedTaskPlan): morta por
//   construção — o plano revisado nasce do spread do envelope já validado e
//   só os campos editáveis são sobrescritos; validateTaskEnvelope não
//   normaliza identidade/status/created_at. Defesa em profundidade
//   inalcançável pela API pública, documentada em vez de forjada.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertTaskTransitionAllowed,
  getTaskPlan,
  listTaskPlans,
  saveNewTaskPlan,
  type TaskPlan,
} from '../src/task-scheduler.js';

const ID = 'task_11111111-1111-4111-8111-111111111111';

const plan = (overrides: Record<string, unknown> = {}): TaskPlan => ({
  task_id: ID,
  workspace_id: 'firmvs',
  objective: 'Objetivo direto',
  status: 'draft',
  dependencies: [],
  context_refs: [],
  constraints: [],
  acceptance_criteria: ['critério verificável'],
  risk_level: 'L1',
  budget: { max_estimated_cost: 1, currency: 'BRL', max_runtime_seconds: 60 },
  created_at: '2026-12-15T00:00:00.000Z',
  ...overrides,
} as TaskPlan);

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'task-scheduler-cov-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('AUTO-32: listTaskPlans embrulha o erro cru do SO em mensagem estável PT sem caminho nem código (JS 36; JS 38 residual no cabeçalho)', async (t) => {
  if (typeof process.geteuid === 'function' && process.geteuid() === 0) {
    t.skip('root ignora o modo 0000 do diretório');
    return;
  }
  const dir = await stateDir(t);
  const plansDir = join(dir, 'plans');
  await mkdir(plansDir, { mode: 0o700 });
  await chmod(plansDir, 0o000);
  t.after(async () => chmod(plansDir, 0o700).catch(() => undefined));
  await assert.rejects(listTaskPlans(dir), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, 'Não foi possível listar os planos.');
    assert.ok(!error.message.includes(dir), 'mensagem não pode vazar o caminho absoluto');
    assert.ok(!/EACCES|ENOENT|ENOTDIR/.test(error.message), 'mensagem não pode vazar o código cru do SO');
    return true;
  });
  await chmod(plansDir, 0o700);
});

test('AUTO-32: arquivo de plano com JSON inválido falha fechado com erro estável e sem mutar o arquivo (JS 215-216; JS 209-210 residual no cabeçalho)', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const planPath = join(dir, 'plans', ID + '.json');
  await writeFile(planPath, '{json inválido');
  await chmod(planPath, 0o600);
  await assert.rejects(getTaskPlan(dir, ID), /Plano contém JSON inválido\./);
  assert.equal(await readFile(planPath, 'utf8'), '{json inválido');
});

test('AUTO-32: assertTaskTransitionAllowed recusa estruturas impossíveis com erro estável PT, nunca TypeError (JS 865-866)', () => {
  const invalid = /Plano inválido para transição de tarefa\./;
  const cases: ReadonlyArray<readonly [unknown, unknown]> = [
    [null, 'ready'],
    [undefined, 'ready'],
    ['draft', 'ready'],
    [{ status: 'bogus' }, 'ready'],
    [{ status: 42 }, 'ready'],
    [plan(), null],
    [plan(), 'bogus'],
    [plan(), 42],
  ];
  for (const [previous, nextStatus] of cases) {
    assert.throws(
      () => assertTaskTransitionAllowed(previous as TaskPlan, nextStatus as TaskPlan['status']),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(!(error instanceof TypeError), 'nunca TypeError cru');
        assert.match(error.message, invalid);
        return true;
      },
    );
  }
});
