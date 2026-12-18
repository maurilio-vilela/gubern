import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEventLedger } from '../src/event-ledger.js';
import {
  hashTaskPlanContent,
  loadTaskTransitionIntent,
} from '../src/local-record-transaction.js';
import {
  getTaskPlan,
  saveNewTaskPlan,
  transitionTask,
  type TaskPlan,
} from '../src/task-scheduler.js';
import { transitionTaskTransactional } from '../src/task-transition-transaction.js';

// C8-02 (ADR-0049 §3, Camada 8): protocolo ordenado do par plano+ledger atrás
// de habilitação explícita — validar puro (recusa não deixa intenção nem
// lock), travar tarefa→ledger em ordem fixa, revalidar sob os locks,
// intenção `prepared` durável antes de qualquer efeito, efeito 1 (plano),
// efeito 2 (evento com a mesma idempotency key) e só então o commit durável
// do journal. O caminho vigente (`transitionTask`, ADR-0025) não muda: sem
// chamada explícita à API transacional, nenhum journal é criado.

const ID = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';
const AT = '2026-12-17T10:00:00.000Z';
const NOW = new Date(AT);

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
  const dir = await mkdtemp(join(tmpdir(), 'task-transaction-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function seed(t: test.TestContext, overrides: Record<string, unknown> = {}): Promise<string> {
  const dir = await stateDir(t);
  await saveNewTaskPlan(dir, plan(overrides));
  return dir;
}

async function pathMissing(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

function assertStablePt(error: unknown, pattern: RegExp): void {
  assert.ok(error instanceof Error, 'deve ser Error, não ' + String(error));
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, /Cannot read properties|TypeError|RangeError/);
}

test('C8-02: transição transacional grava plano, evento e journal committed, sem resíduos', async (t) => {
  const dir = await seed(t);
  const before = await getTaskPlan(dir, ID);

  const result = await transitionTaskTransactional(dir, ID, 'ready', { now: NOW });

  assert.equal(result.replay, 'none');
  assert.equal(result.replay_from, 'draft');
  assert.equal(result.ledger_duplicate, false);
  assert.ok(result.tx_id);
  assert.deepEqual(result.previous, before);
  assert.equal(result.current.status, 'ready');
  assert.equal(result.current.updated_at, AT);
  assert.deepEqual(result.current.last_transition, { from: 'draft', to: 'ready', at: AT });
  assert.deepEqual(await getTaskPlan(dir, ID), result.current);

  // Journal: exatamente um arquivo, committed, com os hashes do antes/depois.
  assert.deepEqual(await readdir(join(dir, 'transactions')), [result.tx_id + '.json']);
  const intent = await loadTaskTransitionIntent(dir, result.tx_id);
  assert.equal(intent.state, 'committed');
  assert.equal(intent.kind, 'task_transition');
  assert.equal(intent.task_id, ID);
  assert.equal(intent.workspace_id, 'firmvs');
  assert.equal(intent.from, 'draft');
  assert.equal(intent.to, 'ready');
  assert.equal(intent.at, AT);
  assert.equal(intent.idempotency_key, 'task-transition:' + ID + ':ready:' + AT);
  assert.equal(intent.before_hash, hashTaskPlanContent(before));
  assert.equal(intent.after_hash, hashTaskPlanContent(result.current));

  // Ledger: um único evento, mesma chave/payload do caminho vigente (ADR-0025).
  const records = await readEventLedger(dir);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.event.event_type, 'task.lifecycle.transitioned');
  assert.equal(records[0]!.event.idempotency_key, intent.idempotency_key);
  assert.equal(records[0]!.event.workspace_id, 'firmvs');
  assert.equal(records[0]!.event.correlation_id, ID);
  assert.deepEqual(records[0]!.event.payload, {
    previous_status: 'draft',
    next_status: 'ready',
    dependency_count: 0,
  });

  // Sem resíduos: nenhum lock/tmp ficou nos três diretórios.
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json']);
  assert.deepEqual(await readdir(join(dir, 'events')), ['ledger.ndjson']);
});

test('C8-02: ready→queued transacional também fecha o par com hashes conferidos', async (t) => {
  const dir = await seed(t, { status: 'ready' });
  const before = await getTaskPlan(dir, ID);

  const result = await transitionTaskTransactional(dir, ID, 'queued', { now: NOW });

  assert.equal(result.current.status, 'queued');
  assert.deepEqual(result.current.last_transition, { from: 'ready', to: 'queued', at: AT });
  const intent = await loadTaskTransitionIntent(dir, result.tx_id!);
  assert.equal(intent.state, 'committed');
  assert.equal(intent.before_hash, hashTaskPlanContent(before));
  assert.equal(intent.after_hash, hashTaskPlanContent(result.current));
  const records = await readEventLedger(dir);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]!.event.payload, {
    previous_status: 'ready',
    next_status: 'queued',
    dependency_count: 0,
  });
});

test('C8-02: recusas puras não deixam intenção, lock, evento nem mudam o plano', async (t) => {
  const cases: Array<{
    name: string;
    run: (dir: string) => Promise<unknown>;
    pattern: RegExp;
    seedOverrides?: Record<string, unknown>;
  }> = [
    {
      name: 'status de destino fora do conjunto fechado',
      run: (dir) => transitionTaskTransactional(dir, ID, 'running' as never, { now: NOW }),
      pattern: /Status de destino inválido/,
    },
    {
      name: 'task_id não-string',
      run: (dir) => transitionTaskTransactional(dir, [ID] as unknown as string, 'ready', { now: NOW }),
      pattern: /Task ID inválido/,
    },
    {
      name: 'transição não permitida draft→queued',
      run: (dir) => transitionTaskTransactional(dir, ID, 'queued', { now: NOW }),
      pattern: /Transição não permitida: draft → queued/,
    },
    {
      name: 'ready com dependência ausente no grafo',
      run: (dir) => transitionTaskTransactional(dir, ID, 'ready', { now: NOW }),
      pattern: /Dependência não encontrada/,
      seedOverrides: { dependencies: [OTHER] },
    },
  ];
  for (const item of cases) {
    const dir = await seed(t, item.seedOverrides ?? {});
    const planBefore = await readFile(join(dir, 'plans', ID + '.json'), 'utf8');
    await assert.rejects(
      item.run(dir),
      (error: unknown) => { assertStablePt(error, item.pattern); return true; },
      item.name,
    );
    assert.equal(await readFile(join(dir, 'plans', ID + '.json'), 'utf8'), planBefore, item.name + ': plano intacto');
    assert.ok(await pathMissing(join(dir, 'transactions')), item.name + ': sem journal');
    assert.ok(await pathMissing(join(dir, 'events')), item.name + ': sem ledger criado');
    assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json'], item.name + ': sem lock/tmp');
  }
});

test('C8-02: opções forjadas recusam puro, sem tocar disco', async (t) => {
  const dir = await seed(t);
  const badOptions: unknown[] = [
    { now: AT },
    { now: new Date(Number.NaN) },
    { now: NOW, extra: 1 },
    null,
    'agora',
    [],
  ];
  for (const options of badOptions) {
    await assert.rejects(
      transitionTaskTransactional(dir, ID, 'ready', options as never),
      (error: unknown) => { assertStablePt(error, /Opções.*inválid/i); return true; },
      'opções: ' + JSON.stringify(options),
    );
  }
  assert.equal((await getTaskPlan(dir, ID)).status, 'draft');
  assert.ok(await pathMissing(join(dir, 'transactions')));
  assert.ok(await pathMissing(join(dir, 'events')));
});

test('C8-02: falha no efeito 2 não reporta sucesso — journal fica prepared e plano no estado novo', async (t) => {
  const dir = await seed(t);
  // Ledger com arquivo de permissões amplas: o efeito 2 falha fechado depois
  // que intenção e plano já pousaram (janela de crash do §4, sem inventar).
  await mkdir(join(dir, 'events'), { mode: 0o700 });
  await writeFile(join(dir, 'events', 'ledger.ndjson'), '', { mode: 0o600 });
  await chmod(join(dir, 'events', 'ledger.ndjson'), 0o644);

  await assert.rejects(
    transitionTaskTransactional(dir, ID, 'ready', { now: NOW }),
    (error: unknown) => { assertStablePt(error, /permissões amplas/); return true; },
  );

  assert.equal((await getTaskPlan(dir, ID)).status, 'ready', 'efeito 1 pousou antes da falha');
  const journals = await readdir(join(dir, 'transactions'));
  assert.equal(journals.length, 1, 'intenção durável precedeu os efeitos');
  const intent = await loadTaskTransitionIntent(dir, journals[0]!.slice(0, -'.json'.length));
  assert.equal(intent.state, 'prepared', 'sem commit: sucesso nunca é reportado antes do passo 7');
  assert.equal(await readFile(join(dir, 'events', 'ledger.ndjson'), 'utf8'), '', 'ledger intacto');
  assert.deepEqual(await readdir(join(dir, 'plans')), [ID + '.json'], 'locks liberados apesar da falha');
});

test('C8-02: duas chamadas concorrentes idênticas produzem um journal, um evento e um vencedor', { timeout: 30_000 }, async (t) => {
  const dir = await seed(t);
  const settled = await Promise.allSettled([
    transitionTaskTransactional(dir, ID, 'ready', { now: NOW }),
    transitionTaskTransactional(dir, ID, 'ready', { now: NOW }),
  ]);
  assert.ok(settled.every((item) => item.status === 'fulfilled'), JSON.stringify(settled));
  const values = settled.map((item) => (item as PromiseFulfilledResult<Awaited<ReturnType<typeof transitionTaskTransactional>>>).value);
  assert.deepEqual(values.map((value) => value.replay).sort(), ['idempotent', 'none']);
  const winner = values.find((value) => value.tx_id !== null)!;
  assert.deepEqual(await readdir(join(dir, 'transactions')), [winner.tx_id + '.json']);
  assert.equal((await loadTaskTransitionIntent(dir, winner.tx_id!)).state, 'committed');
  assert.equal((await readEventLedger(dir)).length, 1);
  assert.equal((await getTaskPlan(dir, ID)).status, 'ready');
});

test('C8-02: repetir a chamada após o commit é replay puro — nenhum journal/evento novo', async (t) => {
  const dir = await seed(t);
  const first = await transitionTaskTransactional(dir, ID, 'ready', { now: NOW });
  const again = await transitionTaskTransactional(dir, ID, 'ready', { now: NOW });
  assert.equal(again.replay, 'idempotent');
  assert.equal(again.replay_from, 'draft');
  assert.equal(again.tx_id, null);
  assert.equal(again.current.updated_at, AT);
  assert.deepEqual(await readdir(join(dir, 'transactions')), [first.tx_id + '.json']);
  assert.equal((await readEventLedger(dir)).length, 1);
});

test('C8-02: caminho vigente sem habilitação explícita não cria journal (padrão desligado)', async (t) => {
  const dir = await seed(t);
  const result = await transitionTask(dir, ID, 'ready');
  assert.equal(result.current.status, 'ready');
  assert.ok(await pathMissing(join(dir, 'transactions')), 'transitionTask permanece o comportamento ADR-0025');
});
