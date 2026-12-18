import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import {
  buildTaskTransitionIntent,
  commitTaskTransitionIntent,
  hashTaskPlanContent,
  listTaskTransitionIntents,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  quarantineTaskTransitionIntent,
  type TaskTransitionIntent,
} from '../src/local-record-transaction.js';
import {
  getTaskPlan,
  saveExistingTaskPlan,
  saveNewTaskPlan,
  type TaskPlan,
} from '../src/task-scheduler.js';
import {
  pruneCompletedTaskTransitionIntents,
  recoverTaskTransitionIntent,
  transitionTaskTransactional,
} from '../src/task-transition-transaction.js';

// C8-06 (ADR-0049 §5, Camada 8): retenção dos journals de intenção —
// remoção só de committed/aborted com os dois recursos conferindo pelos
// hashes registrados e a janela explícita decorrida; prepared/quarantined
// e corrompidos nunca são removidos; a remoção é escrita auditável no
// ledger (evento antes do unlink, idempotente por chave).

const ID = 'task_11111111-1111-4111-8111-111111111111';
const AT = '2026-12-17T10:00:00.000Z';
const AT_MS = Date.parse(AT);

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
  const dir = await mkdtemp(join(tmpdir(), 'transaction-retention-'));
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

async function seedCommitted(t: test.TestContext): Promise<Seed> {
  const seed = await seedPrepared(t);
  await saveExistingTaskPlan(seed.dir, seed.after);
  await appendLedgerEvent(seed.dir, {
    event_type: 'task.lifecycle.transitioned',
    workspace_id: seed.intent.workspace_id,
    occurred_at: seed.intent.at,
    correlation_id: seed.intent.task_id,
    idempotency_key: seed.intent.idempotency_key,
    payload: { previous_status: 'draft', next_status: 'ready', dependency_count: 0 },
  });
  await commitTaskTransitionIntent(seed.dir, seed.intent.tx_id);
  return seed;
}

async function seedAborted(t: test.TestContext): Promise<Seed> {
  const seed = await seedPrepared(t);
  const outcome = await recoverTaskTransitionIntent(seed.dir, seed.intent.tx_id);
  assert.equal(outcome.action, 'aborted');
  return seed;
}

const atPlus = (seconds: number): Date => new Date(AT_MS + seconds * 1000);
const RETENTION_KEY = (txId: string): string => 'task-transaction-journal-retention:' + txId;

async function retentionEvents(dir: string, txId: string) {
  return (await readEventLedger(dir))
    .filter((record) => record.event.idempotency_key === RETENTION_KEY(txId))
    .map((record) => record.event);
}

async function journalExists(dir: string, txId: string): Promise<boolean> {
  try {
    await loadTaskTransitionIntent(dir, txId);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return false;
    throw error;
  }
}

test('C8-06: committed com hashes conferindo e janela decorrida é removido com auditoria prévia', async (t) => {
  const { dir, intent } = await seedCommitted(t);
  const ledgerBefore = (await readEventLedger(dir)).length;

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 3600,
    now: atPlus(3600),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'removed', reason: null },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), false, 'journal removido');
  assert.deepEqual(await listTaskTransitionIntents(dir), []);
  const events = await retentionEvents(dir, intent.tx_id);
  assert.equal(events.length, 1, 'exatamente um evento de auditoria da remoção');
  assert.equal(events[0]!.event_type, 'task.transaction_journal.removed');
  assert.equal(events[0]!.correlation_id, ID);
  assert.equal(events[0]!.workspace_id, intent.workspace_id);
  assert.deepEqual(events[0]!.payload, {
    after_hash: intent.after_hash,
    before_hash: intent.before_hash,
    journal_state: 'committed',
    tx_id: intent.tx_id,
  });
  assert.equal((await readEventLedger(dir)).length, ledgerBefore + 1, 'ledger só ganhou o evento de auditoria');
  assert.equal(hashTaskPlanContent(await getTaskPlan(dir, ID)), intent.after_hash, 'plano intacto');
});

test('C8-06: janela não decorrida retém sem auditoria; a borda exata libera', async (t) => {
  const { dir, intent } = await seedCommitted(t);

  const young = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 3600,
    now: atPlus(3599),
  });
  assert.deepEqual(young, [
    { tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'window_not_elapsed' },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), true);
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 0, 'retenção não audita remoção que não houve');

  const boundary = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 3600,
    now: atPlus(3600),
  });
  assert.equal(boundary[0]!.action, 'removed', 'created_at + retention == now libera');
  assert.equal(await journalExists(dir, intent.tx_id), false);
});

test('C8-06: aborted com plano em before_hash e sem evento é removível; retention_seconds 0 explícito remove na hora', async (t) => {
  const { dir, intent } = await seedAborted(t);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: new Date(AT_MS),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'removed', reason: null },
  ]);
  const events = await retentionEvents(dir, intent.tx_id);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.payload.journal_state, 'aborted');
  assert.equal(hashTaskPlanContent(await getTaskPlan(dir, ID)), intent.before_hash, 'plano segue em before_hash');
});

test('C8-06: prepared nunca é removido, por mais antiga que seja a intenção', async (t) => {
  const { dir, intent } = await seedPrepared(t);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(86_400),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'not_completed' },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), true);
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 0);
  assert.equal((await loadTaskTransitionIntent(dir, intent.tx_id)).state, 'prepared', 'estado intacto');
});

test('C8-06: journal válido em quarentena nunca é removido pela retenção', async (t) => {
  const { dir, intent } = await seedPrepared(t);
  await quarantineTaskTransitionIntent(dir, intent.tx_id);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(86_400),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'not_completed' },
  ]);
  assert.equal((await loadTaskTransitionIntent(dir, intent.tx_id)).state, 'quarantined');
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 0);
});

test('C8-06: committed cujo plano divergiu do hash registrado é retido sem auditoria', async (t) => {
  const { dir, intent, after } = await seedCommitted(t);
  await saveExistingTaskPlan(dir, { ...after, objective: 'Objetivo alterado depois' });

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(7200),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'resources_do_not_match' },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), true, 'evidência preservada quando a conferência falha');
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 0);
});

test('C8-06: committed sem o evento coerente no ledger é retido (hash do plano sozinho não basta)', async (t) => {
  const { dir, intent, after } = await seedPrepared(t);
  await saveExistingTaskPlan(dir, after);
  await commitTaskTransitionIntent(dir, intent.tx_id);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(7200),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'resources_do_not_match' },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), true);
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum evento de auditoria inventado');
});

test('C8-06: plano ausente/ilegível retém como plan_unverifiable — nunca remove às cegas', async (t) => {
  const { dir, intent } = await seedCommitted(t);
  await rm(join(dir, 'plans', ID + '.json'));

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(7200),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'plan_unverifiable' },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), true);
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 0);
});

test('C8-06: journal corrompido e já quarentenado aparecem retidos, bytes intactos, sem task_id inventado', async (t) => {
  const { dir, intent } = await seedCommitted(t);
  const corruptName = 'tx_' + '0'.repeat(64) + '.json';
  await writeFile(join(dir, 'transactions', corruptName), '{"tx_id": adulterado', 'utf8');
  const corruptBytes = await readFile(join(dir, 'transactions', corruptName), 'utf8');
  const quarantinedName = 'tx_' + '1'.repeat(64) + '.json.quarantined';
  await writeFile(join(dir, 'transactions', quarantinedName), '{"evidencia": true}', 'utf8');

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(7200),
  });

  const byAction = outcomes.map((o) => [o.tx_id, o.action, o.reason]);
  assert.deepEqual(byAction, [
    [intent.tx_id, 'removed', null],
    ['tx_' + '0'.repeat(64), 'retained', 'corrupt_or_quarantined'],
    ['tx_' + '1'.repeat(64), 'retained', 'corrupt_or_quarantined'],
  ]);
  assert.equal(outcomes[1]!.filename, corruptName);
  assert.equal(outcomes[1]!.task_id, null);
  assert.equal(outcomes[2]!.filename, quarantinedName);
  assert.equal(outcomes[2]!.task_id, null);
  assert.equal(await readFile(join(dir, 'transactions', corruptName), 'utf8'), corruptBytes, 'bytes do corrompido intactos');
  assert.equal(await readFile(join(dir, 'transactions', quarantinedName), 'utf8'), '{"evidencia": true}', 'evidência quarentenada intacta');
  assert.equal(await journalExists(dir, intent.tx_id), false, 'o committed válido segue o fluxo normal no mesmo lote');
});

test('C8-06: crash entre auditoria e unlink — rerun deduplica o evento e conclui a remoção exatamente uma vez', async (t) => {
  const { dir, intent } = await seedCommitted(t);
  // Estado pós-crash simulado: evento de auditoria durável, journal ainda presente.
  await appendLedgerEvent(dir, {
    event_type: 'task.transaction_journal.removed',
    workspace_id: intent.workspace_id,
    occurred_at: '2026-12-17T12:00:00.000Z',
    correlation_id: ID,
    idempotency_key: RETENTION_KEY(intent.tx_id),
    payload: {
      after_hash: intent.after_hash,
      before_hash: intent.before_hash,
      journal_state: 'committed',
      tx_id: intent.tx_id,
    },
  });

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(7200),
  });

  assert.deepEqual(outcomes, [
    { tx_id: intent.tx_id, task_id: ID, action: 'removed', reason: null },
  ]);
  assert.equal(await journalExists(dir, intent.tx_id), false);
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 1, 'auditoria exatamente uma vez');
});

test('C8-06: opções impossíveis falham fechadas e estáveis antes de tocar qualquer journal', async (t) => {
  const { dir, intent } = await seedCommitted(t);
  const ledgerBefore = (await readEventLedger(dir)).length;
  const invalidOptions: readonly unknown[] = [
    undefined,
    null,
    {},
    { now: atPlus(7200) },
    { retention_seconds: -1 },
    { retention_seconds: 1.5 },
    { retention_seconds: Number.NaN },
    { retention_seconds: Number.POSITIVE_INFINITY },
    { retention_seconds: '3600' },
    { retention_seconds: 0, now: 'agora' },
    { retention_seconds: 0, now: new Date(Number.NaN) },
    { retention_seconds: 0, extra: true },
    [],
  ];
  for (const options of invalidOptions) {
    await assert.rejects(
      pruneCompletedTaskTransitionIntents(dir, options as never),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Opções de retenção de intenções inválidas/);
        assert.doesNotMatch(error.message, /Cannot read properties|TypeError|RangeError/);
        return true;
      },
      'opções ' + JSON.stringify(options) + ' devem recusar',
    );
  }
  assert.equal(await journalExists(dir, intent.tx_id), true, 'nada removido sob opções inválidas');
  assert.equal((await readEventLedger(dir)).length, ledgerBefore, 'ledger intacto');
});

test('C8-06: estado sem diretório de journals devolve lista vazia sem criar estado', async (t) => {
  const dir = await stateDir(t);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: atPlus(7200),
  });

  assert.deepEqual(outcomes, []);
  await assert.rejects(readFile(join(dir, 'transactions'), 'utf8'), /EISDIR|ENOENT/);
});

test('C8-06: caminho real da API transacional produz journal removível pela retenção', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT_MS) });
  assert.ok(result.tx_id);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 60,
    now: atPlus(61),
  });

  assert.deepEqual(outcomes, [
    { tx_id: result.tx_id, task_id: ID, action: 'removed', reason: null },
  ]);
  assert.equal((await retentionEvents(dir, result.tx_id)).length, 1);
  assert.equal((await getTaskPlan(dir, ID)).status, 'ready', 'transição vigente intacta');
});

test('C8-06: podas concorrentes do mesmo journal produzem um evento de auditoria e journal ausente', async (t) => {
  const { dir, intent } = await seedCommitted(t);

  const [first, second] = await Promise.all([
    pruneCompletedTaskTransitionIntents(dir, { retention_seconds: 0, now: atPlus(7200) }),
    pruneCompletedTaskTransitionIntents(dir, { retention_seconds: 0, now: atPlus(7200) }),
  ]);

  assert.equal(await journalExists(dir, intent.tx_id), false);
  assert.equal((await retentionEvents(dir, intent.tx_id)).length, 1, 'auditoria única sob concorrência');
  const removed = [...first, ...second].filter((o) => o.action === 'removed');
  assert.equal(removed.length, 2, 'as duas conclusões enxergam o journal removido com auditoria presente');
});
