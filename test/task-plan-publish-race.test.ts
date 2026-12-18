import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getTaskPlan, saveNewTaskPlan, type TaskPlan } from '../src/task-scheduler.js';

// AUTO-02 (GUB-017): saveNewTaskPlan era lstat+rename — dois processos viam
// "ausente" e o segundo sobrescrevia o plano do primeiro em silêncio
// (resíduo da Frente 146-AUTO/C7-09). A publicação agora é link(tmp,target):
// EEXIST atômico, exatamente um vencedor entre processos.

const ID = 'task_33333333-3333-4333-8333-333333333333';

const plan = (objective: string): TaskPlan => ({
  task_id: ID,
  workspace_id: 'firmvs',
  objective,
  status: 'draft',
  dependencies: [],
  context_refs: ['docs/readme.md'],
  constraints: [],
  acceptance_criteria: ['critério verificável'],
  risk_level: 'L1',
  budget: { max_estimated_cost: 1, currency: 'BRL', max_runtime_seconds: 60 },
  created_at: '2026-12-15T00:00:00.000Z',
} as TaskPlan);

const stateDir = async (): Promise<string> => mkdtemp(join(tmpdir(), 'task-plan-race-'));

function runChild(scriptPath: string, state: string, objective: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, state, objective], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1, out }));
  });
}

test('AUTO-02: dois processos salvando o mesmo plano novo — exatamente um vence, sem sobrescrita', async () => {
  const dir = await stateDir();
  const here = dirname(fileURLToPath(import.meta.url));
  const distScheduler = pathToFileURL(
    existsSync(join(here, '..', 'src', 'task-scheduler.js'))
      ? join(here, '..', 'src', 'task-scheduler.js')
      : join(here, '..', 'dist', 'task-scheduler.js'),
  ).href;
  const script = join(dir, 'child.mjs');
  await writeFile(script, `
import { saveNewTaskPlan } from ${JSON.stringify(distScheduler)};
const plan = {
  task_id: ${JSON.stringify(ID)}, workspace_id: 'firmvs', objective: process.argv[3],
  status: 'draft', dependencies: [], context_refs: ['docs/readme.md'], constraints: [],
  acceptance_criteria: ['critério verificável'], risk_level: 'L1',
  budget: { max_estimated_cost: 1, currency: 'BRL', max_runtime_seconds: 60 },
  created_at: '2026-12-15T00:00:00.000Z',
};
await saveNewTaskPlan(process.argv[2], plan);
`, 'utf8');
  const objectives = ['vencedor-um', 'vencedor-dois', 'vencedor-três', 'vencedor-quatro'];
  const results = await Promise.all(objectives.map((objective) => runChild(script, dir, objective)));
  const winners = results.filter((r) => r.code === 0);
  const losers = results.filter((r) => r.code !== 0);
  assert.equal(winners.length, 1, 'exatamente um processo grava: ' + JSON.stringify(results));
  assert.equal(losers.length, objectives.length - 1);
  for (const loser of losers) assert.match(loser.out, /já existe e não será sobrescrito/);
  const winnerObjective = objectives[results.indexOf(winners[0]!)];
  const saved = await getTaskPlan(dir, ID);
  assert.equal(saved?.objective, winnerObjective, 'o arquivo é exatamente o do vencedor, intacto');
  const plansDir = join(dir, 'plans');
  const leftovers = (await readdir(plansDir)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], 'nenhum temporário residual dos perdedores');
});

test('AUTO-02: destino pré-existente (arquivo ou symlink) nunca é sobrescrito nem seguido', async () => {
  const dir = await stateDir();
  await saveNewTaskPlan(dir, plan('original'));
  await assert.rejects(saveNewTaskPlan(dir, plan('tentativa de sobrescrita')),
    /já existe e não será sobrescrito/);
  assert.equal((await getTaskPlan(dir, ID))?.objective, 'original');

  const dir2 = await stateDir();
  const plansDir = join(dir2, 'plans');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(plansDir, { recursive: true, mode: 0o700 });
  const outside = join(dir2, 'outside.txt');
  await writeFile(outside, 'fora do estado', 'utf8');
  await symlink(outside, join(plansDir, ID + '.json'));
  await assert.rejects(saveNewTaskPlan(dir2, plan('via symlink')),
    /já existe e não será sobrescrito/);
  assert.equal(await readFile(outside, 'utf8'), 'fora do estado', 'o alvo do symlink não foi tocado');
});

test('AUTO-02: concorrência na mesma instância segue com exatamente um vencedor', async () => {
  const dir = await stateDir();
  const results = await Promise.allSettled([
    saveNewTaskPlan(dir, plan('primeiro')),
    saveNewTaskPlan(dir, plan('segundo')),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.match(String(rejected.reason), /já existe e não será sobrescrito/);
});
