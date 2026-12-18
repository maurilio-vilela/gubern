import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import {
  buildTaskTransitionIntent,
  commitTaskTransitionIntent,
  hashTaskPlanContent,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  type TaskTransitionIntent,
} from '../src/local-record-transaction.js';
import {
  getTaskPlan,
  saveExistingTaskPlan,
  saveNewTaskPlan,
  withTaskPlanLock,
  type TaskPlan,
} from '../src/task-scheduler.js';
import {
  pruneCompletedTaskTransitionIntents,
  recoverTaskTransitionIntent,
  transitionTaskTransactional,
} from '../src/task-transition-transaction.js';

// AUTO-11 (GUB-017, inventário nº 2/C8-INV): ramos não cobertos de
// src/task-transition-transaction.ts (93,20% de linhas na medição da Frente
// 186-AUTO) pinados diretamente, nos moldes das Frentes 190–192-AUTO. Régua
// verificação-primeiro: comportamento vigente fail-closed é pinado como
// está; fail-open provado seria corrigido no mínimo — nenhum foi provado
// nesta suíte (ver resíduo honesto na Frente 193-AUTO de docs/34).
//
// Janelas "sob os locks" (JS 278-301 e poda 451-455): não têm gancho, mas
// têm ponto de sincronia real — o lock da tarefa detido pelo teste. A
// escritora em teste só passa da abertura/inspeção para a seção crítica
// quando tentamos ler o lock detido (a sonda de contenção lê o arquivo de
// lock a cada retry; o atime muda na primeira leitura sob relatime).
// Esperamos essa leitura (com teto de 700 ms, muito abaixo do timeout de
// lock de 2 s da escritora) antes de mutar o estado e só então soltamos o
// lock — a mutação cai determinística entre a inspeção e a reinspeção sob
// os locks, sem loop de corrida nem afrouxar asserção.

const ID = 'task_11111111-1111-4111-8111-111111111111';
const AT = '2026-12-17T10:00:00.000Z';
const AT2 = '2026-12-17T11:00:00.000Z';
const AT_MS = Date.parse(AT);
const CORRUPT_TX = 'tx_' + 'f'.repeat(64);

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
  const dir = await mkdtemp(join(tmpdir(), 'task-tx-cov-'));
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

function readyIntent(before: TaskPlan, afterHash: string, at = AT): TaskTransitionIntent {
  return buildTaskTransitionIntent({
    task_id: ID,
    workspace_id: before.workspace_id,
    from: before.status,
    to: 'ready',
    at,
    idempotency_key: 'task-transition:' + ID + ':ready:' + at,
    before_hash: hashTaskPlanContent(before),
    after_hash: afterHash,
    created_at: at,
  });
}

async function journalState(dir: string, txId: string): Promise<string> {
  return (await loadTaskTransitionIntent(dir, txId)).state;
}

async function appendTransitionEvent(
  dir: string,
  intent: TaskTransitionIntent,
  payload: Record<string, unknown>,
): Promise<void> {
  await appendLedgerEvent(dir, {
    event_type: 'task.lifecycle.transitioned',
    workspace_id: intent.workspace_id,
    occurred_at: intent.at,
    correlation_id: intent.task_id,
    idempotency_key: intent.idempotency_key,
    payload,
  } as never);
}

/** Espera a escritora concorrente chegar na espera do lock detido pelo teste. */
async function waitLockContended(dir: string, lockPath: string, atimeBefore: number): Promise<void> {
  const deadline = Date.now() + 700;
  const tmpPrefix = '.' + ID + '.lock.tmp.';
  while (Date.now() < deadline) {
    const info = await stat(lockPath).catch(() => null);
    if (info !== null && info.atimeMs !== atimeBefore) return;
    // Cada retry da sonda cria (e remove) `<lock>.tmp.<uuid>` no diretório
    // de planos antes do link que falha com EEXIST: sinal direto de contenção.
    const entries = await readdir(join(dir, 'plans')).catch(() => [] as string[]);
    if (entries.some((name) => name.startsWith(tmpPrefix))) return;
    await delay(2);
  }
  // Montagem sem relatime (atime nunca muda): a janela entre a abertura e a
  // aquisição exclusiva é de poucos ms de fs local; 700 ms de contenção sob
  // um lock vivo é margem larga — e o timeout de lock de 2 s da escritora
  // ainda não venceu quando soltamos o lock logo depois.
}

function lockPathOf(dir: string): string {
  return join(dir, 'plans', '.' + ID + '.lock');
}

/**
 * Roda `mutate` com o lock da tarefa detido, já com a escritora concorrente
 * bloqueada na aquisição: devolve o desfecho (valor ou Error) dela.
 */
async function underHeldLock<T>(
  dir: string,
  start: () => Promise<T>,
  mutate: () => Promise<void>,
): Promise<T> {
  let guarded: Promise<T> | undefined;
  await withTaskPlanLock(dir, ID, async () => {
    const atimeBefore = (await stat(lockPathOf(dir))).atimeMs;
    guarded = start().catch((error: unknown) => { throw error; }) as Promise<T>;
    void guarded.catch(() => undefined);
    await waitLockContended(dir, lockPathOf(dir), atimeBefore);
    await mutate();
  });
  return guarded!;
}

// Plano gigante em JSON compacto: o arquivo cabe no teto de leitura do
// scheduler (1 MiB), mas a serialização canônica indentada do hash estoura
// o mesmo teto — único caminho lícito para o catch de hash sobre um plano
// que getTaskPlan aceita (envelope não capa acceptance_criteria).
const GIANT_CRITERIA = Array.from({ length: 170_000 }, () => 'x');

async function writeGiantPlan(dir: string): Promise<string> {
  const content = JSON.stringify(plan({ acceptance_criteria: GIANT_CRITERIA }));
  assert.ok(Buffer.byteLength(content, 'utf8') <= 1024 * 1024, 'compacto cabe no teto de leitura');
  const plansDir = join(dir, 'plans');
  await mkdir(plansDir, { recursive: true, mode: 0o700 });
  await chmod(plansDir, 0o700);
  await writeFile(join(plansDir, ID + '.json'), content, { mode: 0o600 });
  return content;
}

test('AUTO-11: re-derivação impossível (queued→ready) quarenta mesmo com plano==before e evento coerente', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan({ status: 'queued' }));
  const before = await getTaskPlan(dir, ID);
  const fabricatedAfter = {
    ...before,
    status: 'ready',
    updated_at: AT,
    last_transition: { from: 'queued', to: 'ready', at: AT },
  } as TaskPlan;
  const intent = buildTaskTransitionIntent({
    task_id: ID,
    workspace_id: before.workspace_id,
    from: 'queued',
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + ID + ':ready:' + AT,
    before_hash: hashTaskPlanContent(before),
    after_hash: hashTaskPlanContent(fabricatedAfter),
    created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intent);
  await appendTransitionEvent(dir, intent, {
    previous_status: 'queued', next_status: 'ready', dependency_count: 0,
  });
  const planBytes = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.deepEqual(outcome, { tx_id: intent.tx_id, task_id: ID, action: 'quarantined' });
  assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBytes, 'plano byte-idêntico');
  assert.equal((await readEventLedger(dir)).length, 1, 'só o evento semeado, nada novo');
});

test('AUTO-11: plano ausente na reconciliação quarenta a intenção preparada, sem inventar efeito', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const intent = readyIntent(before, hashTaskPlanContent(afterPlan(before)));
  await publishTaskTransitionIntent(dir, intent);
  await rm(join(dir, 'plans', ID + '.json'));

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.deepEqual(outcome, { tx_id: intent.tx_id, task_id: ID, action: 'quarantined' });
  assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum evento inventado');
});

test('AUTO-11: plano acima do teto de hash quarenta na reconciliação, bytes intactos', async (t) => {
  const dir = await stateDir(t);
  const giantBytes = await writeGiantPlan(dir);
  const intent = buildTaskTransitionIntent({
    task_id: ID,
    workspace_id: 'firmvs',
    from: 'draft',
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + ID + ':ready:' + AT,
    before_hash: 'a'.repeat(64),
    after_hash: 'b'.repeat(64),
    created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intent);

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.deepEqual(outcome, { tx_id: intent.tx_id, task_id: ID, action: 'quarantined' });
  assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), giantBytes, 'plano gigante intacto');
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum evento inventado');
});

test('AUTO-11: plano==after_hash mas metadado divergente da intenção quarenta (nunca commita)', async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const divergentAfter = {
    ...before,
    status: 'ready',
    updated_at: AT2,
    last_transition: { from: 'draft', to: 'ready', at: AT2 },
  } as TaskPlan;
  await saveExistingTaskPlan(dir, divergentAfter);
  const intent = readyIntent(before, hashTaskPlanContent(divergentAfter));
  await publishTaskTransitionIntent(dir, intent);
  const planBytes = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');

  const outcome = await recoverTaskTransitionIntent(dir, intent.tx_id);

  assert.deepEqual(outcome, { tx_id: intent.tx_id, task_id: ID, action: 'quarantined' });
  assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBytes, 'plano byte-idêntico');
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum evento inventado');
});

test('AUTO-11: journal corrompido surgido sob os locks é quarentenado antes de recusar, plano intacto', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const planBytes = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');

  const error = await underHeldLock<unknown>(
    dir,
    () => transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT) }),
    async () => {
      const txDir = join(dir, 'transactions');
      await mkdir(txDir, { recursive: true, mode: 0o700 });
      await chmod(txDir, 0o700);
      await writeFile(join(txDir, CORRUPT_TX + '.json'), 'não é json\n', { mode: 0o600 });
    },
  ).catch((e: unknown) => e);

  assert.ok(error instanceof Error, 'a transição recusou');
  assert.match(error.message, /intenção de transação corrompida em quarentena: tx_f{64}\.json/);
  assert.doesNotMatch(error.message, /ENOENT|EACCES|SyntaxError|\n\s+at |TypeError/);
  const txDir = join(dir, 'transactions');
  assert.deepEqual(await readdir(txDir), [CORRUPT_TX + '.json.quarantined']);
  assert.equal(
    await readFile(join(txDir, CORRUPT_TX + '.json.quarantined'), 'utf8'),
    'não é json\n',
    'bytes originais preservados na quarentena',
  );
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBytes, 'plano byte-idêntico');
  assert.deepEqual(await getTaskPlan(dir, ID), before);
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum efeito aplicado');
});

test('AUTO-11: pendência surgida sob os locks é reconciliada e a transição pedida vira replay idempotente', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const after = afterPlan(before);
  const intent = readyIntent(before, hashTaskPlanContent(after));

  const result = await underHeldLock(
    dir,
    () => transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT2) }),
    async () => {
      // Escritor morto entre a intenção e o efeito 2: plano já no depois
      // não basta para o replay de abertura — o crash é entre os efeitos,
      // com o plano ainda no antes e o evento coerente já no ledger.
      await appendTransitionEvent(dir, intent, {
        previous_status: 'draft', next_status: 'ready', dependency_count: 0,
      });
      await publishTaskTransitionIntent(dir, intent);
    },
  );

  assert.equal(result.replay, 'idempotent');
  assert.equal(result.replay_from, 'draft');
  assert.equal(result.tx_id, null, 'replay puro não escreve journal novo');
  assert.deepEqual(result.current, after);
  assert.equal(await journalState(dir, intent.tx_id), 'committed', 'a pendência reconciliou para committed');
  const events = await readEventLedger(dir);
  assert.equal(events.length, 1, 'só o evento semeado do efeito 2, sem duplicar');
  assert.equal(events[0]!.event.idempotency_key, intent.idempotency_key);
});

test('AUTO-11: pendência surgida sob os locks que quarentena recusa a transição sem sobrepor intenção', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const after = afterPlan(before);
  const intent = readyIntent(before, hashTaskPlanContent(after));
  const thirdState = {
    ...before,
    status: 'cancelled',
    updated_at: AT2,
    last_transition: { from: 'draft', to: 'cancelled', at: AT2 },
  } as TaskPlan;

  const error = await underHeldLock<unknown>(
    dir,
    () => transitionTaskTransactional(dir, ID, 'ready', { now: new Date(AT2) }),
    async () => {
      await saveExistingTaskPlan(dir, thirdState);
      await publishTaskTransitionIntent(dir, intent);
    },
  ).catch((e: unknown) => e);

  assert.ok(error instanceof Error, 'a transição recusou');
  assert.match(error.message, new RegExp('em quarentena para esta tarefa: ' + intent.tx_id));
  assert.equal(await journalState(dir, intent.tx_id), 'quarantined');
  assert.deepEqual(await getTaskPlan(dir, ID), thirdState, 'terceiro estado preservado, nada aplicado nem desfeito');
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhum evento inventado');
});

async function seedCommitted(dir: string): Promise<TaskTransitionIntent> {
  await saveNewTaskPlan(dir, plan());
  const before = await getTaskPlan(dir, ID);
  const after = afterPlan(before);
  const intent = readyIntent(before, hashTaskPlanContent(after));
  await publishTaskTransitionIntent(dir, intent);
  await saveExistingTaskPlan(dir, after);
  await appendTransitionEvent(dir, intent, {
    previous_status: 'draft', next_status: 'ready', dependency_count: 0,
  });
  await commitTaskTransitionIntent(dir, intent.tx_id);
  return intent;
}

const RETENTION_NOW = new Date(AT_MS + 3600_000);

test('AUTO-11: retenção com plano acima do teto de hash retém como resources_do_not_match, journal intacto', async (t) => {
  const dir = await stateDir(t);
  const giantBytes = await writeGiantPlan(dir);
  const intent = buildTaskTransitionIntent({
    task_id: ID,
    workspace_id: 'firmvs',
    from: 'draft',
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + ID + ':ready:' + AT,
    before_hash: 'a'.repeat(64),
    after_hash: 'b'.repeat(64),
    created_at: AT,
  });
  await publishTaskTransitionIntent(dir, intent);
  await commitTaskTransitionIntent(dir, intent.tx_id);

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 60,
    now: RETENTION_NOW,
  });

  assert.deepEqual(outcomes, [{
    tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'resources_do_not_match',
  }]);
  assert.equal(await journalState(dir, intent.tx_id), 'committed', 'journal nunca removido às cegas');
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), giantBytes, 'plano gigante intacto');
  assert.equal((await readEventLedger(dir)).length, 0, 'nenhuma auditoria inventada');
});

test('AUTO-11: retenção com ledger ilegível retém como resources_do_not_match, journal e plano intactos', async (t) => {
  const dir = await stateDir(t);
  const intent = await seedCommitted(dir);
  const journalBytes = await readFile(join(dir, 'transactions', intent.tx_id + '.json'), 'utf8');
  const planBytes = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');
  await writeFile(join(dir, 'events', 'ledger.ndjson'), 'isto não é ndjson válido\n', { mode: 0o600 });

  const outcomes = await pruneCompletedTaskTransitionIntents(dir, {
    retention_seconds: 0,
    now: RETENTION_NOW,
  });

  assert.deepEqual(outcomes, [{
    tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'resources_do_not_match',
  }]);
  assert.equal(
    await readFile(join(dir, 'transactions', intent.tx_id + '.json'), 'utf8'),
    journalBytes,
    'journal byte-idêntico',
  );
  assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBytes, 'plano byte-idêntico');
});

async function rewriteJournalState(dir: string, txId: string, state: string): Promise<void> {
  const path = join(dir, 'transactions', txId + '.json');
  const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  parsed.state = state;
  await writeFile(path, JSON.stringify(parsed, null, 2) + '\n');
}

test('AUTO-11: journal que volta a prepared entre a inspeção e a poda é retido como not_completed', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  const intent = await seedCommitted(dir);

  const outcomes = await underHeldLock(
    dir,
    () => pruneCompletedTaskTransitionIntents(dir, { retention_seconds: 0, now: RETENTION_NOW }),
    () => rewriteJournalState(dir, intent.tx_id, 'prepared'),
  );

  assert.deepEqual(outcomes, [{
    tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'not_completed',
  }]);
  assert.equal(await journalState(dir, intent.tx_id), 'prepared', 'journal mutado preservado como está');
  assert.equal((await readEventLedger(dir)).length, 1, 'só o evento de transição semeado, sem auditoria de poda');
});

test('AUTO-11: journal que diverge do snapshot entre a inspeção e a poda é retido como resources_do_not_match', { timeout: 30_000 }, async (t) => {
  const dir = await stateDir(t);
  const intent = await seedCommitted(dir);

  const outcomes = await underHeldLock(
    dir,
    () => pruneCompletedTaskTransitionIntents(dir, { retention_seconds: 0, now: RETENTION_NOW }),
    () => rewriteJournalState(dir, intent.tx_id, 'aborted'),
  );

  assert.deepEqual(outcomes, [{
    tx_id: intent.tx_id, task_id: ID, action: 'retained', reason: 'resources_do_not_match',
  }]);
  assert.equal(await journalState(dir, intent.tx_id), 'aborted', 'journal mutado preservado como está');
  assert.equal((await readEventLedger(dir)).length, 1, 'só o evento de transição semeado, sem auditoria de poda');
});
