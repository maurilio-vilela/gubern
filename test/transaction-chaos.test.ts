import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { once } from 'node:events';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import {
  buildTaskTransitionIntent,
  hashTaskPlanContent,
  inspectTaskTransitionIntents,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  type TaskTransitionIntent,
} from '../src/local-record-transaction.js';
import {
  getTaskPlan,
  saveExistingTaskPlan,
  saveNewTaskPlan,
  transitionTask,
  type TaskPlan,
} from '../src/task-scheduler.js';
import {
  recoverPendingTaskTransitionIntents,
  recoverTaskTransitionIntent,
  transitionTaskTransactional,
} from '../src/task-transition-transaction.js';

// C8-05 (ADR-0049 §3/§4/§7, Camada 8): suíte de caos por janela de crash.
// As linhas da tabela do §4 e a quarentena já estão pinadas nas suítes
// C8-01..C8-04; aqui falta o que só o caos entre processos prova: crash
// antes da intenção (resíduo .tmp), crash depois do commit com lock de
// pid morto, crash durante a recuperação, recuperação repetida
// idempotente, corrida real entre processos (transição e recuperação),
// falha real de um filho no efeito 2 recuperada por outro processo e
// paridade de bytes (caminho válido e replay não tocam mais nada).

const ID = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';
const AT = '2026-12-17T10:00:00.000Z';
const AT2 = '2026-12-17T11:00:00.000Z';
const TX_MODULE_URL = new URL('../src/task-transition-transaction.js', import.meta.url).href;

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

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'transaction-chaos-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

function afterPlan(before: TaskPlan, at = AT): TaskPlan {
  return {
    ...before,
    status: 'ready',
    updated_at: at,
    last_transition: { from: 'draft', to: 'ready', at },
  } as TaskPlan;
}

async function pathMissing(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Mapa caminho relativo → sha256 dos bytes de cada arquivo (sem diretórios). */
async function snapshotTree(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  async function walk(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
      const full = join(dir, name);
      const info = await lstat(full);
      if (info.isDirectory()) await walk(full);
      else if (info.isFile()) {
        out.set(relative(root, full), createHash('sha256').update(await readFile(full)).digest('hex'));
      } else {
        out.set(relative(root, full), 'non-file');
      }
    }
  }
  await walk(root).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
  return out;
}

interface Seed {
  readonly dir: string;
  readonly before: TaskPlan;
  readonly after: TaskPlan;
  readonly intent: TaskTransitionIntent;
}

async function seedPrepared(t: test.TestContext): Promise<Seed> {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const after = afterPlan(before);
  const intent = buildTaskTransitionIntent({
    task_id: ID,
    workspace_id: before.workspace_id,
    from: before.status,
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + ID + ':ready:' + AT,
    before_hash: hashTaskPlanContent(before),
    after_hash: hashTaskPlanContent(after),
    created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intent);
  return { dir, before, after, intent };
}

async function appendTransitionEvent(dir: string, intent: TaskTransitionIntent): Promise<void> {
  await appendLedgerEvent(dir, {
    event_type: 'task.lifecycle.transitioned',
    workspace_id: intent.workspace_id,
    occurred_at: intent.at,
    correlation_id: intent.task_id,
    idempotency_key: intent.idempotency_key,
    payload: {
      previous_status: intent.from,
      next_status: intent.to,
      dependency_count: 0,
    },
  } as never);
}

/** Filho real (outro processo): carrega o módulo, sinaliza READY e só age
 * quando o stdin fecha — a corrida entre processos sai sincronizada. */
function spawnWorker(dir: string, mode: 'transition' | 'recover', txId?: string): ChildProcess {
  const script = `
    import { transitionTaskTransactional, recoverTaskTransitionIntent } from ${JSON.stringify(TX_MODULE_URL)};
    process.stdout.write('READY\\n');
    await new Promise((resolvePromise) => {
      process.stdin.resume();
      process.stdin.once('end', resolvePromise);
    });
    try {
      const dir = process.env.STATE_DIR;
      const taskId = process.env.TASK_ID;
      if (process.env.MODE === 'transition') {
        const result = await transitionTaskTransactional(dir, taskId, 'ready', { now: new Date(process.env.AT) });
        process.stdout.write('RESULT ' + JSON.stringify({ replay: result.replay, tx_id: result.tx_id }) + '\\n');
      } else {
        const outcome = await recoverTaskTransitionIntent(dir, process.env.TX_ID);
        process.stdout.write('RESULT ' + JSON.stringify(outcome) + '\\n');
      }
      process.exit(0);
    } catch (error) {
      process.stdout.write('ERROR ' + (error instanceof Error ? error.message : String(error)) + '\\n');
      process.exit(3);
    }
  `;
  return spawn(process.execPath, ['--input-type=module', '-e', script], {
    env: {
      ...process.env,
      STATE_DIR: dir,
      TASK_ID: ID,
      MODE: mode,
      AT,
      TX_ID: txId ?? '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

interface WorkerRun {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
}

async function runWorkers(workers: readonly ChildProcess[]): Promise<WorkerRun[]> {
  const runs = workers.map((child) => new Promise<WorkerRun>((resolvePromise, reject) => {
    let out = '';
    let err = '';
    child.stdout!.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
    child.stderr!.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
    child.once('error', reject);
    child.once('close', (code) => resolvePromise({ code, out, err }));
  }));
  await Promise.all(workers.map((child) => new Promise<void>((resolvePromise, reject) => {
    let buffered = '';
    child.stdout!.on('data', (chunk: Buffer) => {
      buffered += chunk.toString('utf8');
      if (buffered.includes('READY')) resolvePromise();
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (!buffered.includes('READY')) reject(new Error(`worker saiu antes de READY (${code})`));
    });
  })));
  for (const child of workers) child.stdin!.end();
  return Promise.all(runs);
}

function parseWorkerResult(run: WorkerRun): Record<string, unknown> {
  const line = run.out.split('\n').find((item) => item.startsWith('RESULT '));
  assert.ok(line, 'worker sem RESULT: stdout=' + JSON.stringify(run.out) + ' stderr=' + JSON.stringify(run.err));
  return JSON.parse(line.slice('RESULT '.length)) as Record<string, unknown>;
}

test('C8-05 W0: crash antes da intenção (resíduo .tmp) é ignorado e a transição segue uma só vez', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const intent = buildTaskTransitionIntent({
    task_id: ID,
    workspace_id: 'firmvs',
    from: 'draft',
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + ID + ':ready:' + AT,
    before_hash: hashTaskPlanContent(await getTaskPlan(dir, ID)),
    after_hash: hashTaskPlanContent(afterPlan(await getTaskPlan(dir, ID))),
    created_at: AT,
  });
  // Publish interrompido por crash: temporário parcial órfão, nunca o alvo.
  const txDir = join(dir, 'transactions');
  await mkdir(txDir, { mode: 0o700 });
  const residue = join(txDir, '.' + intent.tx_id + '.' + randomUUID() + '.tmp');
  await writeFile(residue, '{"tx_id":"parcial', { mode: 0o600 });

  const before = await snapshotTree(dir);
  const inspection = await inspectTaskTransitionIntents(dir);
  assert.deepEqual(inspection.intents, [], 'resíduo .tmp não é intenção');
  assert.deepEqual(inspection.corrupt_files, [], 'resíduo .tmp não é corrupção nomeada');
  assert.deepEqual(await recoverPendingTaskTransitionIntents(dir), [], 'nada a recuperar');
  assert.deepEqual(await snapshotTree(dir), before, 'inspeção/recuperação vazias não escrevem nada');

  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT) });
  assert.equal(result.replay, 'none');
  assert.equal(result.tx_id, intent.tx_id, 'mesma tupla deriva o mesmo tx_id do resíduo');
  assert.equal((await loadTaskTransitionIntent(dir, intent.tx_id)).state, 'committed');
  assert.equal((await readEventLedger(dir)).length, 1);
  assert.equal((await getTaskPlan(dir, ID)).status, 'ready');
});

test('C8-05 W4: crash após o commit com lock de pid morto — replay rouba o lock morto e converge sem efeito novo', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const first = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT) });
  assert.equal(first.replay, 'none');

  // Processo que já morreu: pid reais comprovadamente sem dono vivo.
  const dead = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  const deadPid = dead.pid!;
  await once(dead, 'exit');

  const lockPath = join(dir, 'plans', '.' + ID + '.lock');
  const owner = JSON.stringify({
    pid: deadPid,
    token: randomUUID(),
    acquired_at: new Date().toISOString(),
  }) + '\n';
  await writeFile(lockPath, owner, { mode: 0o600 });

  const before = await snapshotTree(dir);
  const replay = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT) });
  assert.equal(replay.replay, 'idempotent', 'replay puro converge sem precisar do lock');
  assert.deepEqual(await snapshotTree(dir), before, 'replay puro não toca disco — nem no lock morto');
  assert.equal((await readEventLedger(dir)).length, 1, 'nenhum evento duplicado');
  assert.deepEqual(await readdir(join(dir, 'transactions')), [first.tx_id + '.json']);

  // A próxima escrita real rouba o lock do pid morto (ESRCH comprovado) e segue.
  const next = await transitionTaskTransactional(dir, ID, 'queued', { now: new Date(AT2) });
  assert.equal(next.replay, 'none');
  assert.ok(await pathMissing(lockPath), 'lock roubado é liberado ao fim da escrita');
  assert.equal((await getTaskPlan(dir, ID)).status, 'queued');
  assert.equal((await readEventLedger(dir)).length, 2);
  assert.equal((await readdir(join(dir, 'transactions'))).length, 2);
});

test('C8-05 W5: crash durante a recuperação — repetir é idempotente e byte-estável nos terminais', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  // Recuperação interrompida depois de anexar o evento, antes de marcar o commit.
  await saveExistingTaskPlan(dir, afterPlan(await getTaskPlan(dir, ID)));
  await appendTransitionEvent(dir, intent);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);
  assert.equal(outcome.action, 'committed');
  const settled = await snapshotTree(dir);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const again = await recoverTaskTransitionIntent(dir, intent.tx_id);
    assert.equal(again.action, 'already_committed');
  }
  assert.deepEqual(await recoverPendingTaskTransitionIntents(dir), [], 'terminal não entra no lote');
  assert.deepEqual(await snapshotTree(dir), settled, 'recuperação repetida não muda um byte');
  assert.equal((await readEventLedger(dir)).length, 1);
});

test('C8-05 W5-abort: terminal abortado repetido é estável e nova tentativa com instante novo segue uma vez', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  assert.equal((await recoverTaskTransitionIntent(dir, intent.tx_id)).action, 'aborted');
  const settled = await snapshotTree(dir);
  assert.equal((await recoverTaskTransitionIntent(dir, intent.tx_id)).action, 'already_aborted');
  assert.deepEqual(await snapshotTree(dir), settled);

  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT2) });
  assert.equal(result.replay, 'none', 'retry real usa instante novo e tx_id novo');
  assert.notEqual(result.tx_id, intent.tx_id);
  assert.equal((await readEventLedger(dir)).length, 1, 'o abort não deixou evento para trás');
  assert.equal((await getTaskPlan(dir, ID)).updated_at, AT2);
});

test('C8-05 paridade de bytes: caminho válido muda só plano (3 campos), apende 1 linha e cria o journal', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan({ task_id: OTHER }));
  await saveNewTaskPlan(dir, plan());
  // Ledger pré-existente com um evento de outra tarefa: o apêndice é prefixo-fiel.
  await appendLedgerEvent(dir, {
    event_type: 'task.lifecycle.transitioned',
    workspace_id: 'firmvs',
    occurred_at: AT,
    correlation_id: OTHER,
    idempotency_key: 'task-transition:' + OTHER + ':ready:' + AT,
    payload: { previous_status: 'draft', next_status: 'ready', dependency_count: 0 },
  } as never);
  await transitionTask(dir, OTHER, 'ready');
  const ledgerBefore = await readFile(join(dir, 'events', 'ledger.ndjson'), 'utf8');
  const otherBefore = await readFile(join(dir, 'plans', OTHER + '.json'), 'utf8');
  const planBefore = await getTaskPlan(dir, ID);
  const treeBefore = await snapshotTree(dir);

  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT) });
  assert.equal(result.replay, 'none');

  const ledgerAfter = await readFile(join(dir, 'events', 'ledger.ndjson'), 'utf8');
  assert.ok(ledgerAfter.startsWith(ledgerBefore), 'ledger é apêndice: bytes anteriores intactos');
  assert.equal(ledgerAfter.slice(ledgerBefore.length).trim().split('\n').length, 1, 'exatamente uma linha nova');
  assert.equal(await readFile(join(dir, 'plans', OTHER + '.json'), 'utf8'), otherBefore, 'outra tarefa intocada');

  const planAfter = await getTaskPlan(dir, ID);
  const allKeys = new Set([...Object.keys(planBefore), ...Object.keys(planAfter)]);
  const changedKeys = [...allKeys]
    .filter((key) => JSON.stringify(planBefore[key as keyof TaskPlan]) !== JSON.stringify(planAfter[key as keyof TaskPlan]));
  assert.deepEqual(changedKeys.sort(), ['last_transition', 'status', 'updated_at'],
    'imagem depois difere do plano apenas nos três campos da transição');
  assert.equal(hashTaskPlanContent(planAfter),
    (await loadTaskTransitionIntent(dir, result.tx_id!)).after_hash);

  const treeAfter = await snapshotTree(dir);
  const added = [...treeAfter.keys()].filter((key) => !treeBefore.has(key));
  const removed = [...treeBefore.keys()].filter((key) => !treeAfter.has(key));
  const changed = [...treeAfter.keys()]
    .filter((key) => treeBefore.has(key) && treeBefore.get(key) !== treeAfter.get(key));
  assert.deepEqual(added, [join('transactions', result.tx_id + '.json')], 'único arquivo novo: o journal');
  assert.deepEqual(removed, [], 'nada removido');
  assert.deepEqual(changed.sort(), [join('events', 'ledger.ndjson'), join('plans', ID + '.json')].sort(),
    'mudam só ledger e plano');
  assert.ok(![...treeAfter.keys()].some((key) => key.includes('.lock') || key.includes('.tmp')),
    'nenhum lock/tmp residual');

  // Replay idêntico: zero bytes mudam na árvore inteira.
  await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT) });
  assert.deepEqual(await snapshotTree(dir), treeAfter, 'replay puro não escreve nada');
});

test('C8-05 cross-process: quatro processos na mesma transição produzem um journal, um evento e um vencedor', { timeout: 60_000 }, async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());

  const runs = await runWorkers(Array.from({ length: 4 }, () => spawnWorker(dir, 'transition')));
  for (const run of runs) {
    assert.equal(run.code, 0, 'saída=' + JSON.stringify(run.out) + ' stderr=' + JSON.stringify(run.err));
  }
  const results = runs.map(parseWorkerResult);
  const winners = results.filter((result) => result.replay === 'none');
  assert.equal(winners.length, 1, 'exatamente um vencedor: ' + JSON.stringify(results));
  const txId = winners[0]!.tx_id as string;
  assert.ok(/^tx_[0-9a-f]{64}$/.test(txId));
  assert.ok(results.filter((result) => result.replay !== 'none')
    .every((result) => result.replay === 'idempotent' && result.tx_id === null),
  'perdedores são replay puro, sem journal próprio');

  assert.deepEqual(await readdir(join(dir, 'transactions')), [txId + '.json']);
  const intent = await loadTaskTransitionIntent(dir, txId);
  assert.equal(intent.state, 'committed');
  const records = await readEventLedger(dir);
  assert.equal(records.length, 1, 'um só evento, sem duplicar entre processos');
  assert.equal(records[0]!.event.idempotency_key, intent.idempotency_key);
  const current = await getTaskPlan(dir, ID);
  assert.equal(current.status, 'ready');
  assert.equal(hashTaskPlanContent(current), intent.after_hash);
  const tree = await snapshotTree(dir);
  assert.ok(![...tree.keys()].some((key) => key.includes('.lock') || key.includes('.tmp')),
    'nenhum lock/tmp residual entre processos');
});

test('C8-05 cross-process: três processos recuperando a mesma intenção anexam um só evento', { timeout: 60_000 }, async (t) => {
  const { dir, after, intent } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, after);

  const runs = await runWorkers(Array.from({ length: 3 }, () => spawnWorker(dir, 'recover', intent.tx_id)));
  for (const run of runs) {
    assert.equal(run.code, 0, 'saída=' + JSON.stringify(run.out) + ' stderr=' + JSON.stringify(run.err));
  }
  const outcomes = runs.map(parseWorkerResult);
  assert.ok(outcomes.every((outcome) => outcome.action === 'committed' || outcome.action === 'already_committed'),
    JSON.stringify(outcomes));
  assert.equal(outcomes.filter((outcome) => outcome.action === 'committed').length, 1,
    'exatamente uma recuperação aplica o commit-mark');

  assert.equal((await loadTaskTransitionIntent(dir, intent.tx_id)).state, 'committed');
  const records = await readEventLedger(dir);
  assert.equal(records.length, 1, 'roll-forward entre processos não duplica o evento');
  assert.equal(records[0]!.event.idempotency_key, intent.idempotency_key);
  assert.equal(hashTaskPlanContent(await getTaskPlan(dir, ID)), intent.after_hash);
});

test('C8-05 filho real: falha no efeito 2 em um processo é recuperada por outro processo', { timeout: 60_000 }, async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  // Ledger permissivo: o efeito 2 do filho falha fechado no meio do protocolo.
  await mkdir(join(dir, 'events'), { mode: 0o700 });
  await writeFile(join(dir, 'events', 'ledger.ndjson'), '', { mode: 0o600 });
  await chmod(join(dir, 'events', 'ledger.ndjson'), 0o644);

  const [failed] = await runWorkers([spawnWorker(dir, 'transition')]);
  assert.equal(failed!.code, 3, 'filho reporta a falha, nunca sucesso antes do commit');
  const errorLine = failed!.out.split('\n').find((item) => item.startsWith('ERROR ')) ?? '';
  assert.match(errorLine, /permissões amplas/);
  assert.ok(!errorLine.includes(dir), 'erro estável sem caminho absoluto: ' + errorLine);

  const journals = await readdir(join(dir, 'transactions'));
  assert.equal(journals.length, 1, 'intenção durável precedeu os efeitos');
  const intent = await loadTaskTransitionIntent(dir, journals[0]!.slice(0, -'.json'.length));
  assert.equal(intent.state, 'prepared');
  assert.equal((await getTaskPlan(dir, ID)).status, 'ready', 'efeito 1 pousou no processo que morreu');
  assert.equal(await readFile(join(dir, 'events', 'ledger.ndjson'), 'utf8'), '', 'efeito 2 não pousou');

  // Outro processo, ledger corrigido: a recuperação converge para o mesmo ponto.
  await chmod(join(dir, 'events', 'ledger.ndjson'), 0o600);
  const [recovered] = await runWorkers([spawnWorker(dir, 'recover', intent.tx_id)]);
  assert.equal(recovered!.code, 0, 'stderr=' + JSON.stringify(recovered!.err));
  assert.equal(parseWorkerResult(recovered!).action, 'committed');
  assert.equal((await loadTaskTransitionIntent(dir, intent.tx_id)).state, 'committed');
  assert.equal((await readEventLedger(dir)).length, 1);
  assert.equal(hashTaskPlanContent(await getTaskPlan(dir, ID)), intent.after_hash);
});
