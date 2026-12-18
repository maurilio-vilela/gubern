import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import {
  buildTaskTransitionIntent,
  hashTaskPlanContent,
  listTaskTransitionIntents,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  type TaskTransitionIntent,
} from '../src/local-record-transaction.js';
import {
  getTaskPlan,
  saveExistingTaskPlan,
  saveNewTaskPlan,
  type TaskPlan,
} from '../src/task-scheduler.js';
import {
  recoverPendingTaskTransitionIntents,
  recoverTaskTransitionIntent,
  transitionTaskTransactional,
} from '../src/task-transition-transaction.js';

// C8-03 (ADR-0049 §4, Camada 8): recuperação determinística na abertura, por
// janela de crash — abort sem efeito, roll-forward conferindo hashes, commit
// quando os dois efeitos já pousaram e quarentena fail-closed em qualquer
// outra combinação. Os estados semeados reproduzem exatamente os bytes que
// um crash entre os passos do §3 deixaria (intenção prepared + plano/ledger
// em cada combinação); a suíte de caos por injeção é a C8-05.

const ID = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';
const AT = '2026-12-17T10:00:00.000Z';
const AT2 = '2026-12-17T11:00:00.000Z';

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
  const dir = await mkdtemp(join(tmpdir(), 'task-recovery-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

function afterPlan(before: TaskPlan): TaskPlan {
  return {
    ...before,
    status: 'ready',
    updated_at: AT,
    last_transition: { from: 'draft', to: 'ready', at: AT },
  } as TaskPlan;
}

function assertStablePt(error: unknown, pattern: RegExp): void {
  assert.ok(error instanceof Error, 'deve ser Error, não ' + String(error));
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, /Cannot read properties|TypeError|RangeError/);
}

interface Seed {
  readonly dir: string;
  readonly before: TaskPlan;
  readonly after: TaskPlan;
  readonly intent: TaskTransitionIntent;
}

async function seedPrepared(
  t: test.TestContext,
  opts: { afterHashOverride?: string; taskId?: string } = {},
): Promise<Seed> {
  const dir = await stateDir(t);
  const taskId = opts.taskId ?? ID;
  await saveNewTaskPlan(dir, plan({ task_id: taskId }));
  const before = await getTaskPlan(dir, taskId);
  const after = afterPlan(before);
  const intent = buildTaskTransitionIntent({
    task_id: taskId,
    workspace_id: before.workspace_id,
    from: before.status,
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + taskId + ':ready:' + AT,
    before_hash: hashTaskPlanContent(before),
    after_hash: opts.afterHashOverride ?? hashTaskPlanContent(after),
    created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intent);
  return { dir, before, after, intent };
}

async function appendTransitionEvent(
  dir: string,
  intent: TaskTransitionIntent,
  overrides: Record<string, unknown> = {},
): Promise<void> {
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
    ...overrides,
  } as never);
}

async function journalState(dir: string, txId: string): Promise<string> {
  return (await loadTaskTransitionIntent(dir, txId)).state;
}

test('C8-03: crash antes dos efeitos (plano==before, sem evento) aborta sem mudar nada', async (t) => {
  const { dir, before, intent } = await seedPrepared(t);
  const planBytes = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.deepEqual(outcome, { tx_id: intent.tx_id, task_id: ID, action: 'aborted' });
  assert.equal(await journalState(dir, intent.tx_id), 'aborted');
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBytes, 'plano byte-idêntico');
  assert.deepEqual(await getTaskPlan(dir, ID), before);
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum evento inventado');
});

test('C8-03: plano==before com evento coerente faz roll-forward conferindo after_hash e commita', async (t) => {
  const { dir, after, intent } = await seedPrepared(t);
  await appendTransitionEvent(dir, intent);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.equal(outcome.action, 'committed');
  assert.equal(await journalState(dir, intent.tx_id), 'committed');
  assert.deepEqual(await getTaskPlan(dir, ID), after, 'imagem depois re-derivada deterministicamente');
  assert.equal(hashTaskPlanContent(await getTaskPlan(dir, ID)), intent.after_hash);
  assert.equal((await readEventLedger(dir)).length, 1, 'evento não duplicado');
});

test('C8-03: plano==after sem evento anexa o evento com a mesma chave e commita', async (t) => {
  const { dir, after, intent } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, after);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.equal(outcome.action, 'committed');
  assert.equal(await journalState(dir, intent.tx_id), 'committed');
  assert.deepEqual(await getTaskPlan(dir, ID), after, 'plano não reescrito');
  const records = await readEventLedger(dir);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.event.idempotency_key, intent.idempotency_key);
  assert.equal(records[0]!.event.occurred_at, AT);
  assert.equal(records[0]!.event.correlation_id, ID);
  assert.deepEqual(records[0]!.event.payload, {
    previous_status: 'draft', next_status: 'ready', dependency_count: 0,
  });
});

test('C8-03: plano==after com evento coerente só marca committed, sem duplicar', async (t) => {
  const { dir, after, intent } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, after);
  await appendTransitionEvent(dir, intent);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.equal(outcome.action, 'committed');
  assert.equal(await journalState(dir, intent.tx_id), 'committed');
  assert.equal((await readEventLedger(dir)).length, 1);
});

test('C8-03: plano fora dos dois hashes vai a quarentena — nada aplicado, plano preservado', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  const divergent = plan({ objective: 'Objetivo alterado por terceiro' });
  await saveExistingTaskPlan(dir, divergent);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.equal(outcome.action, 'quarantined');
  assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
  assert.deepEqual(await getTaskPlan(dir, ID), divergent, 'estado de terceiro nunca sobrescrito');
  assert.equal((await readEventLedger(dir)).length, 0);
});

test('C8-03: evento presente mas divergente (payload) quarenta nos dois lados do plano', async (t) => {
  for (const applyAfter of [false, true]) {
    const { dir, after, before, intent } = await seedPrepared(t);
    if (applyAfter) await saveExistingTaskPlan(dir, after);
    await appendTransitionEvent(dir, intent, {
      payload: { previous_status: 'draft', next_status: 'ready', dependency_count: 99 },
    });

    const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

    assert.equal(outcome.action, 'quarantined', 'applyAfter=' + applyAfter);
    assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
    assert.deepEqual(await getTaskPlan(dir, ID), applyAfter ? after : before, 'nenhum efeito aplicado/desfeito');
    assert.equal((await readEventLedger(dir)).length, 1, 'evento forjado permanece, sem segundo evento');
  }
});

test('C8-03: after_hash forjado não confere com a re-derivação — quarentena, plano intacto', async (t) => {
  const wrongAfter = afterPlan(plan());
  wrongAfter.updated_at = '2026-12-16T09:00:00.000Z';
  wrongAfter.last_transition = { from: 'draft', to: 'ready', at: '2026-12-16T09:00:00.000Z' };
  const { dir, before, intent } = await seedPrepared(t, {
    afterHashOverride: hashTaskPlanContent(wrongAfter),
  });
  await appendTransitionEvent(dir, intent);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.equal(outcome.action, 'quarantined');
  assert.deepEqual(await getTaskPlan(dir, ID), before, 'roll-forward nunca inventa a imagem depois');
});

test('C8-03: intenções terminais são devolvidas como já resolvidas, sem efeitos', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  const first = await recoverTaskTransitionIntent(dir, intent.tx_id);
  assert.equal(first.action, 'aborted');

  const again = await recoverTaskTransitionIntent(dir, intent.tx_id);
  assert.deepEqual(again, { tx_id: intent.tx_id, task_id: ID, action: 'already_aborted' });
  assert.equal((await readEventLedger(dir)).length, 0);
  assert.equal((await getTaskPlan(dir, ID)).status, 'draft');
});

test('C8-03: entradas impossíveis recusam com erro estável PT', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  const cases: Array<{ name: string; run: () => Promise<unknown>; pattern: RegExp }> = [
    { name: 'tx_id não-string', run: () => recoverTaskTransitionIntent(dir, [intent.tx_id] as never), pattern: /tx_id/ },
    { name: 'tx_id malformado', run: () => recoverTaskTransitionIntent(dir, '../../etc/passwd'), pattern: /tx_id/ },
    { name: 'tx_id inexistente', run: () => recoverTaskTransitionIntent(dir, 'tx_' + '0'.repeat(64)), pattern: /não encontrada/ },
    { name: 'stateDirectory não-string', run: () => recoverTaskTransitionIntent(null as never, intent.tx_id), pattern: /Diretório de estado/ },
    { name: 'recoverPending stateDirectory vazio', run: () => recoverPendingTaskTransitionIntents(''), pattern: /Diretório de estado/ },
  ];
  for (const item of cases) {
    await assert.rejects(item.run(), (error: unknown) => {
      assertStablePt(error, item.pattern);
      return true;
    }, item.name);
  }
  assert.equal(await journalState(dir, intent.tx_id), 'prepared', 'recusa não toca o journal');
});

test('C8-03: recoverPending reconcilia todas as prepared, e a quarentena de uma não para as demais', async (t) => {
  const a = await seedPrepared(t);
  // Cenário único no mesmo estado: `a` aborta (antes, sem evento); a segunda
  // tarefa está plano==after sem evento -> commit com evento.
  const dir = a.dir;
  await saveNewTaskPlan(dir, plan({ task_id: OTHER }));
  const beforeB = await getTaskPlan(dir, OTHER);
  const afterB = afterPlan(beforeB);
  const intentB = buildTaskTransitionIntent({
    task_id: OTHER, workspace_id: 'firmvs', from: 'draft', to: 'ready', at: AT,
    idempotency_key: 'task-transition:' + OTHER + ':ready:' + AT,
    before_hash: hashTaskPlanContent(beforeB), after_hash: hashTaskPlanContent(afterB), created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intentB);
  await saveExistingTaskPlan(dir, afterB);
  // Terceira tarefa com plano fora dos dois hashes: quarentena no meio do lote.
  const THIRD = 'task_33333333-3333-4333-8333-333333333333';
  await saveNewTaskPlan(dir, plan({ task_id: THIRD }));
  const beforeC = await getTaskPlan(dir, THIRD);
  const intentC = buildTaskTransitionIntent({
    task_id: THIRD, workspace_id: 'firmvs', from: 'draft', to: 'ready', at: AT,
    idempotency_key: 'task-transition:' + THIRD + ':ready:' + AT,
    before_hash: hashTaskPlanContent(beforeC), after_hash: hashTaskPlanContent(afterPlan(beforeC)), created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intentC);
  await saveExistingTaskPlan(dir, plan({ task_id: THIRD, objective: 'Objetivo alterado por terceiro' }));

  const outcomes = await recoverPendingTaskTransitionIntents(dir);

  assert.deepEqual(
    outcomes.map((o) => o.tx_id),
    [a.intent.tx_id, intentB.tx_id, intentC.tx_id].sort(),
    'ordem de tx_id, lote completo apesar da quarentena',
  );
  assert.equal(outcomes.find((o) => o.tx_id === a.intent.tx_id)?.action, 'aborted');
  assert.equal(outcomes.find((o) => o.tx_id === intentB.tx_id)?.action, 'committed');
  assert.equal(outcomes.find((o) => o.tx_id === intentC.tx_id)?.action, 'quarantined');
  assert.equal((await readEventLedger(dir)).length, 1, 'só o evento da segunda intenção');
  assert.deepEqual(await recoverPendingTaskTransitionIntents(dir), [], 'nada pendente na segunda passagem');
});

test('C8-03: listagem é somente leitura e não cria o diretório de intenções', async (t) => {
  const dir = await stateDir(t);
  assert.deepEqual(await listTaskTransitionIntents(dir), []);
  let missing = false;
  try { await lstat(join(dir, 'transactions')); } catch (error) {
    missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
  assert.ok(missing, 'listar não criou diretório');
});

test('C8-03: abertura da transição retoma a reconciliação no replay (plano já no alvo)', async (t) => {
  const { dir, after, intent } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, after);
  // Crash entre efeito 1 e efeito 2: prepared + plano==after + sem evento.

  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT2) });

  assert.equal(result.replay, 'idempotent');
  assert.equal(await journalState(dir, intent.tx_id), 'committed', 'reconciliação retomada na abertura');
  const records = await readEventLedger(dir);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.event.idempotency_key, intent.idempotency_key, 'evento original, não um novo');
});

test('C8-03: abertura aborta pendência sem efeito e segue com a transição pedida (novo instante)', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  // Crash logo após a intenção: plano==before, sem evento.

  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT2) });

  assert.equal(result.replay, 'none');
  assert.equal(await journalState(dir, intent.tx_id), 'aborted');
  assert.equal(await journalState(dir, result.tx_id!), 'committed');
  assert.equal((await getTaskPlan(dir, ID)).status, 'ready');
  assert.equal((await readEventLedger(dir)).length, 1);
  assert.deepEqual((await readdir(join(dir, 'transactions'))).sort(), [
    intent.tx_id + '.json', result.tx_id + '.json',
  ].sort());
});

test('C8-03: quarentena bloqueia novas transições sobre a tarefa (fail-closed estável)', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, plan({ objective: 'Objetivo alterado por terceiro' }));
  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);
  assert.equal(outcome.action, 'quarantined');
  const planBytes = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');

  await assert.rejects(
    transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT2) }),
    (error: unknown) => { assertStablePt(error, /quarentena/); return true; },
  );
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBytes, 'plano intacto');
  assert.equal((await readEventLedger(dir)).length, 0);
  assert.deepEqual(await readdir(join(dir, 'transactions')), [intent.tx_id + '.json'], 'nenhum journal novo');
});

test('C8-03: duas recuperações concorrentes da mesma intenção produzem um só efeito', { timeout: 30_000 }, async (t) => {
  const { dir, after, intent } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, after);

  const settled = await Promise.allSettled([
    recoverTaskTransitionIntent(dir, intent.tx_id),
    recoverTaskTransitionIntent(dir, intent.tx_id),
  ]);

  assert.ok(settled.every((item) => item.status === 'fulfilled'), JSON.stringify(settled));
  const actions = settled
    .map((item) => (item as PromiseFulfilledResult<Awaited<ReturnType<typeof recoverTaskTransitionIntent>>>).value.action)
    .sort();
  assert.deepEqual(actions, ['already_committed', 'committed']);
  assert.equal((await readEventLedger(dir)).length, 1, 'exatamente um evento');
  assert.equal(await journalState(dir, intent.tx_id), 'committed');
});
