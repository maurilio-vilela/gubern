import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MAX_TRANSACTION_INTENT_BYTES,
  buildTaskTransitionIntent,
  deriveTaskTransitionTxId,
  hashTaskPlanContent,
  loadTaskTransitionIntent,
  parseTaskTransitionIntent,
  publishTaskTransitionIntent,
  type TaskTransitionIntent,
  type TaskTransitionIntentInput,
} from '../src/local-record-transaction.js';

// C8-01 (ADR-0049 §2, Camada 8): journal de intenção do par plano+ledger —
// formato mínimo fechado v1, um arquivo por transação, publicação atômica
// durável e validação pura e estrita na leitura. O protocolo ordenado (§3),
// a recuperação (§4/C8-03) e a quarentena (§8.4/C8-04) são frentes seguintes;
// aqui só o registro de intenção em si é provado.

const TASK_ID = 'task_33333333-3333-4333-8333-333333333333';
const AT = '2026-12-17T10:00:00.000Z';
const BEFORE_HASH = 'a'.repeat(64);
const AFTER_HASH = 'b'.repeat(64);

const input = (overrides: Partial<TaskTransitionIntentInput> = {}): TaskTransitionIntentInput => ({
  task_id: TASK_ID,
  workspace_id: 'firmvs',
  from: 'draft',
  to: 'ready',
  at: AT,
  idempotency_key: 'task-transition:' + TASK_ID + ':ready:' + AT,
  before_hash: BEFORE_HASH,
  after_hash: AFTER_HASH,
  created_at: AT,
  ...overrides,
});

const stateDir = async (): Promise<string> => mkdtemp(join(tmpdir(), 'tx-intent-'));
const intentPath = (state: string, intent: TaskTransitionIntent): string =>
  join(state, 'transactions', intent.tx_id + '.json');

function assertStablePt(error: unknown, pattern: RegExp): void {
  assert.ok(error instanceof Error, 'deve ser Error, não ' + String(error));
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, /Cannot read properties|TypeError|RangeError/);
}

test('C8-01: build é determinístico, tx_id deriva da tupla do ADR e o esquema é fechado', () => {
  const intent = buildTaskTransitionIntent(input());
  assert.equal(intent.kind, 'task_transition');
  assert.equal(intent.state, 'prepared');
  assert.match(intent.tx_id, /^tx_[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(intent).sort(), [
    'after_hash', 'at', 'before_hash', 'created_at', 'from', 'idempotency_key',
    'kind', 'state', 'task_id', 'to', 'tx_id', 'workspace_id',
  ].sort());
  assert.equal(buildTaskTransitionIntent(input()).tx_id, intent.tx_id);
  assert.equal(deriveTaskTransitionTxId(intent), intent.tx_id);
  assert.notEqual(buildTaskTransitionIntent(input({ at: '2026-12-17T10:00:01.000Z' })).tx_id, intent.tx_id);
  assert.notEqual(buildTaskTransitionIntent(input({ to: 'cancelled' })).tx_id, intent.tx_id);
  // parse aceita exatamente o que build produz (round-trip puro).
  assert.deepEqual(parseTaskTransitionIntent(intent), intent);
});

test('C8-01: build recusa entradas impossíveis/coercitivas sem TypeError cru', () => {
  const bad: unknown[] = [
    null, undefined, 42, 'intent', [],
    { ...input(), extra: 1 },
    { ...input(), tx_id: 'tx_' + 'c'.repeat(64) },
    (() => { const v = { ...input() }; delete (v as Record<string, unknown>).workspace_id; return v; })(),
    input({ task_id: 'task_123' as never }),
    input({ task_id: [TASK_ID] as never }),
    input({ workspace_id: 'Firmvs' }),
    input({ workspace_id: '' }),
    input({ from: 'ready', to: 'ready' }),
    input({ from: 'bogus' as never }),
    input({ to: 3 as never }),
    input({ at: '2026-12-17T10:00:00Z' }), // sem milissegundos: não canônico
    input({ at: 'não-é-data' }),
    input({ created_at: '2026-12-17 10:00:00' }),
    input({ idempotency_key: ' com-espaço' }),
    input({ idempotency_key: '' }),
    input({ idempotency_key: 'quebra\nlinha' }),
    input({ before_hash: 'A'.repeat(64) }),
    input({ before_hash: 'a'.repeat(63) }),
    input({ before_hash: BEFORE_HASH, after_hash: BEFORE_HASH }),
    input({ after_hash: [AFTER_HASH] as never }),
  ];
  for (const candidate of bad) {
    assert.throws(
      () => buildTaskTransitionIntent(candidate),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
      'candidato: ' + JSON.stringify(candidate)?.slice(0, 80),
    );
  }
});

test('C8-01: parse recusa adulteração da tupla/tx_id e esquema fora do fechado', () => {
  const intent = buildTaskTransitionIntent(input());
  const tampered: unknown[] = [
    { ...intent, to: 'cancelled' },
    { ...intent, at: '2026-12-17T11:00:00.000Z' },
    { ...intent, idempotency_key: intent.idempotency_key + ':x' },
    { ...intent, task_id: 'task_44444444-4444-4444-8444-444444444444' },
    { ...intent, tx_id: 'tx_' + 'c'.repeat(64) },
    { ...intent, kind: 'other_kind' },
    { ...intent, state: 'done' },
    { ...intent, objective: 'forjado' },
    (() => { const v = { ...intent } as Record<string, unknown>; delete v.before_hash; return v; })(),
    null, [], 'intent',
  ];
  for (const candidate of tampered) {
    assert.throws(
      () => parseTaskTransitionIntent(candidate),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
    );
  }
  // Os quatro estados do esquema §2 são aceitos pelo parser (transições de
  // estado são das frentes C8-02/C8-03; aqui só o conjunto fechado é pinado).
  for (const state of ['prepared', 'committed', 'aborted', 'quarantined'] as const) {
    assert.equal(parseTaskTransitionIntent({ ...intent, state }).state, state);
  }
});

test('C8-01: hashTaskPlanContent é o sha256 dos bytes canônicos gravados do plano', () => {
  const plan = {
    task_id: TASK_ID, workspace_id: 'firmvs', objective: 'sentinela-objetivo-xyz',
    status: 'draft', dependencies: [], created_at: AT,
  };
  const expected = createHash('sha256')
    .update(JSON.stringify(plan, null, 2) + '\n', 'utf8').digest('hex');
  assert.equal(hashTaskPlanContent(plan), expected);
  const bad: unknown[] = [null, [], 'plano', 7, { a: undefined }, { a: () => 1 }, { a: 10n }, { a: Number.NaN }];
  for (const candidate of bad) {
    assert.throws(
      () => hashTaskPlanContent(candidate),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
    );
  }
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.throws(
    () => hashTaskPlanContent(circular),
    (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
  );
});

test('C8-01: publish grava um arquivo 0600 sob diretório 0700, sem resíduo, e load devolve o mesmo', async () => {
  const state = await stateDir();
  const intent = buildTaskTransitionIntent(input());
  const published = await publishTaskTransitionIntent(state, intent);
  assert.deepEqual(published, intent);
  const dirInfo = await lstat(join(state, 'transactions'));
  assert.equal(dirInfo.mode & 0o077, 0);
  const info = await lstat(intentPath(state, intent));
  assert.equal(info.mode & 0o077, 0);
  assert.deepEqual(await readdir(join(state, 'transactions')), [intent.tx_id + '.json']);
  const raw = await readFile(intentPath(state, intent), 'utf8');
  assert.deepEqual(parseTaskTransitionIntent(JSON.parse(raw)), intent);
  // Metadata-only (§2): nenhum conteúdo do plano vai para o journal.
  assert.doesNotMatch(raw, /objetivo|sentinela/);
  assert.deepEqual(await loadTaskTransitionIntent(state, intent.tx_id), intent);

  // Republicar o idêntico é idempotente: mesmo retorno, bytes intactos.
  const again = await publishTaskTransitionIntent(state, intent);
  assert.deepEqual(again, intent);
  assert.equal(await readFile(intentPath(state, intent), 'utf8'), raw);
});

test('C8-01: mesmo tx_id com payload divergente é conflito fail-closed e preserva o original', async () => {
  const state = await stateDir();
  const intent = buildTaskTransitionIntent(input());
  await publishTaskTransitionIntent(state, intent);
  const raw = await readFile(intentPath(state, intent), 'utf8');
  const divergent = buildTaskTransitionIntent(input({ after_hash: 'c'.repeat(64) }));
  assert.equal(divergent.tx_id, intent.tx_id); // tx_id não cobre os hashes (§2)
  await assert.rejects(
    publishTaskTransitionIntent(state, divergent),
    (error: unknown) => { assertStablePt(error, /divergente/i); return true; },
  );
  assert.equal(await readFile(intentPath(state, intent), 'utf8'), raw);
  assert.deepEqual(await readdir(join(state, 'transactions')), [intent.tx_id + '.json']);
});

test('C8-01: publish inválido não toca o disco e nunca vaza TypeError/caminho', async () => {
  const state = await stateDir();
  for (const candidate of [null, [], { ...input(), extra: 1 }, { ...buildTaskTransitionIntent(input()), state: 'done' }]) {
    await assert.rejects(
      publishTaskTransitionIntent(state, candidate),
      (error: unknown) => {
        assertStablePt(error, /inválid/i);
        assert.doesNotMatch((error as Error).message, new RegExp(state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        return true;
      },
    );
  }
  await assert.rejects(readdir(join(state, 'transactions')), /ENOENT/);
});

test('C8-01: concorrência idêntica publica uma vez; divergente tem exatamente um vencedor', async () => {
  const state = await stateDir();
  const intent = buildTaskTransitionIntent(input());
  const results = await Promise.all(
    Array.from({ length: 8 }, () => publishTaskTransitionIntent(state, intent)),
  );
  for (const result of results) assert.deepEqual(result, intent);
  assert.deepEqual(await readdir(join(state, 'transactions')), [intent.tx_id + '.json']);

  const state2 = await stateDir();
  const rival = buildTaskTransitionIntent(input({ after_hash: 'c'.repeat(64) }));
  const settled = await Promise.allSettled([
    publishTaskTransitionIntent(state2, intent),
    publishTaskTransitionIntent(state2, rival),
  ]);
  assert.equal(settled.filter((s) => s.status === 'fulfilled').length, 1);
  const rejected = settled.find((s) => s.status === 'rejected') as PromiseRejectedResult;
  assertStablePt(rejected.reason, /divergente/i);
  const winner = (settled.find((s) => s.status === 'fulfilled') as PromiseFulfilledResult<TaskTransitionIntent>).value;
  assert.deepEqual(await loadTaskTransitionIntent(state2, intent.tx_id), winner);
});

test('C8-01: load falha fechado em ausente (ENOENT estável), corrompido, amplo e tx hostil', async () => {
  const state = await stateDir();
  const intent = buildTaskTransitionIntent(input());
  await publishTaskTransitionIntent(state, intent);

  // Ausente: código ENOENT preservado na propriedade, mensagem PT sem caminho.
  const missingTx = 'tx_' + 'd'.repeat(64);
  await assert.rejects(loadTaskTransitionIntent(state, missingTx), (error: unknown) => {
    assertStablePt(error, /intenção/i);
    assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
    assert.doesNotMatch((error as Error).message, /ENOENT|\//);
    return true;
  });

  // tx hostil/coercitivo: recusado antes de montar caminho.
  for (const tx of ['../fora', 'tx_' + 'A'.repeat(64), 'tx_curto', [intent.tx_id], 42, null] as unknown[]) {
    await assert.rejects(
      loadTaskTransitionIntent(state, tx as string),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
    );
  }

  const path = intentPath(state, intent);
  // JSON corrompido.
  await writeFile(path, '{não-json', 'utf8');
  await chmod(path, 0o600);
  await assert.rejects(loadTaskTransitionIntent(state, intent.tx_id),
    (error: unknown) => { assertStablePt(error, /inválid|corrompid/i); return true; });
  // JSON válido mas esquema adulterado (chave extra).
  const parsed = JSON.parse(JSON.stringify(intent)) as Record<string, unknown>;
  parsed.extra = 1;
  await writeFile(path, JSON.stringify(parsed), 'utf8');
  await chmod(path, 0o600);
  await assert.rejects(loadTaskTransitionIntent(state, intent.tx_id),
    (error: unknown) => { assertStablePt(error, /inválid/i); return true; });
  // Permissões amplas recusadas.
  await writeFile(path, JSON.stringify(intent), 'utf8');
  await chmod(path, 0o644);
  await assert.rejects(loadTaskTransitionIntent(state, intent.tx_id),
    (error: unknown) => { assertStablePt(error, /inválid|permiss/i); return true; });
  // Acima do teto de bytes recusado.
  await chmod(path, 0o600);
  await writeFile(path, ' '.repeat(MAX_TRANSACTION_INTENT_BYTES + 1), 'utf8');
  await chmod(path, 0o600);
  await assert.rejects(loadTaskTransitionIntent(state, intent.tx_id),
    (error: unknown) => { assertStablePt(error, /inválid|excede|limite/i); return true; });
});

test('C8-01: diretório transactions hostil (symlink ou permissivo) é recusado sem escrita', async () => {
  const state = await stateDir();
  const intent = buildTaskTransitionIntent(input());
  const dir = join(state, 'transactions');
  await symlink(state, dir);
  await assert.rejects(
    publishTaskTransitionIntent(state, intent),
    (error: unknown) => { assertStablePt(error, /inválid|permiss/i); return true; },
  );

  const state2 = await stateDir();
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(state2, 'transactions'), { mode: 0o755 });
  await chmod(join(state2, 'transactions'), 0o755);
  await assert.rejects(
    publishTaskTransitionIntent(state2, intent),
    (error: unknown) => { assertStablePt(error, /inválid|permiss/i); return true; },
  );
});
