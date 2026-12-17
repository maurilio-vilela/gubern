import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendLedgerEvent, filterEventRecords, readEventLedger, summarizeEventRecords,
  summarizeSourceFreshness, verifyEventLedger, type LedgerEventInput, type LedgerRecord,
} from '../src/event-ledger.js';

// C7-15 (GUB-017): superfície direta do Event Ledger além da nominal (event-ledger.test.ts),
// do persistido forjado (event-ledger-chaos) e do lock da Frente 98. A sonda pré-fix provou que
// ids em array eram persistidos (regex via coerção), envenenando o ledger para sempre, e que as
// superfícies puras e o loader vazavam TypeError cru e ENOTDIR com caminho absoluto.

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-c7-15-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Erro estável PT: Error comum (nunca TypeError/RangeError cru), sem código do SO nem caminho.
function stablePt(error: unknown): boolean {
  return error instanceof Error && !(error instanceof TypeError) && !(error instanceof RangeError)
    && !/Cannot read properties|argument must be of type|ENOTDIR|EACCES|ENOENT|EISDIR/.test(error.message)
    && !error.message.includes(tmpdir());
}

function baseInput(overrides: Record<string, unknown> = {}): LedgerEventInput {
  return { event_type: 'task.plan.created', workspace_id: 'firmvs', payload: { step_count: 2 }, ...overrides };
}

function forgedRecord(overrides: Record<string, unknown> = {}, eventOverrides: Record<string, unknown> = {}): LedgerRecord {
  return {
    sequence: 1, previous_hash: null, record_hash: 'h',
    event: {
      event_id: 'id', event_type: 'task.plan.created', occurred_at: '2026-01-01T00:00:00.000Z',
      recorded_at: '2026-01-01T00:00:00.000Z', source: 'gubern-cli', workspace_id: 'firmvs',
      actor: { type: 'cli', id: 'gubern-cli' }, payload: {},
      ...eventOverrides,
    },
    ...overrides,
  } as unknown as LedgerRecord;
}

const sourceEvent = (observed: string, received: string, n: number): LedgerRecord => forgedRecord({}, {
  event_type: 'source.snapshot.completed', source_system: 'erp', connection_id: 'read',
  source_event_id: 'ev-' + n, source_observed_at: observed, source_received_at: received,
});

test('append: identidade forjada por coerção é recusada antes de escrever e nunca envenena o ledger', async (t) => {
  const state = await stateDir(t);
  const forged: Array<Record<string, unknown>> = [
    { event_type: ['task.plan.created'] },
    { event_type: 42 },
    { workspace_id: ['firmvs'] },
    { workspace_id: { toString: () => 'firmvs' } },
    { actor_id: ['agent-1'] },
    { actor_id: 123 },
    { correlation_id: ['corr-1'] },
    { idempotency_key: ['key-1'] },
    { occurred_at: 1_700_000_000_000 },
    { occurred_at: ['2026-01-01T00:00:00.000Z'] },
    {
      source_system: ['erp'], source_event_id: 'ev-1', connection_id: 'read',
      source_observed_at: '2026-01-01T00:00:00.000Z',
    },
    {
      source_system: 'erp', source_event_id: { toString: () => 'ev-1' }, connection_id: 'read',
      source_observed_at: '2026-01-01T00:00:00.000Z',
    },
    {
      source_system: 'erp', source_event_id: 'ev-1', connection_id: 'read', source_observed_at: 123,
    },
  ];
  for (const bad of forged) {
    await assert.rejects(appendLedgerEvent(state, baseInput(bad)), stablePt, JSON.stringify(bad));
    // Nada foi persistido: o ledger continua vazio e legível (sem registro envenenado).
    assert.deepEqual(await readEventLedger(state), []);
    assert.equal(existsSync(join(state, 'events', 'ledger.ndjson')), false);
  }
  const ok = await appendLedgerEvent(state, baseInput());
  assert.equal(ok.record.sequence, 1);
  assert.equal((await readEventLedger(state)).length, 1);
});

test('append: estruturas impossíveis e diretório inválido falham fechados sem TypeError cru', async (t) => {
  const state = await stateDir(t);
  for (const bad of [null, undefined, 42, 'x', [], true]) {
    await assert.rejects(appendLedgerEvent(state, bad as unknown as LedgerEventInput), stablePt, String(bad));
  }
  // Lista esparsa não vira [null, ...] silencioso na persistência.
  await assert.rejects(
    appendLedgerEvent(state, baseInput({ payload: { tags: [, 'a'] } })), stablePt);
  await assert.rejects(
    appendLedgerEvent(state, baseInput({ payload: { nested: { a: 1 } } })), stablePt);
  for (const badDir of [null, 123, '', {}]) {
    await assert.rejects(appendLedgerEvent(badDir as unknown as string, baseInput()), stablePt, String(badDir));
  }
  assert.deepEqual(await readEventLedger(state), []);
});

test('read/verify: SO cru com caminho absoluto vira erro estável PT; diretório ausente segue o contrato vazio', async (t) => {
  const state = await stateDir(t);
  const file = join(state, 'afile');
  await writeFile(file, 'x');
  for (const bad of [null, 123, {}, []]) {
    await assert.rejects(readEventLedger(bad as unknown as string), stablePt, String(bad));
    await assert.rejects(verifyEventLedger(bad as unknown as string), stablePt, String(bad));
  }
  // Estado é um arquivo: events/ dentro dele é ENOTDIR cru com caminho — embrulhado sem vazar.
  await assert.rejects(readEventLedger(file), stablePt);
  await assert.rejects(verifyEventLedger(file), stablePt);
  await assert.rejects(appendLedgerEvent(file, baseInput()), stablePt);
  // Contrato preservado: estado ainda não criado lê como ledger vazio sem criar nada.
  const missing = join(state, 'novo-projeto');
  assert.deepEqual(await readEventLedger(missing), []);
  assert.deepEqual(await verifyEventLedger(missing), { valid: true, event_count: 0, head_hash: null });
  await assert.rejects(stat(missing));
});

test('append: lista de payload é copiada — mutar o array do chamador não altera o registro gravado', async (t) => {
  const state = await stateDir(t);
  const tags = ['alpha', 'beta'];
  const appended = await appendLedgerEvent(state, baseInput({ payload: { tags } }));
  tags.push('gamma');
  (tags as unknown[])[0] = 'mutated';
  assert.deepEqual(appended.record.event.payload.tags, ['alpha', 'beta']);
  const reread = await readEventLedger(state);
  assert.deepEqual(reread[0]!.event.payload.tags, ['alpha', 'beta']);
  // Mutar o registro devolvido pela leitura também não afeta a leitura seguinte.
  (reread[0]!.event.payload.tags as string[]).push('x');
  assert.deepEqual((await readEventLedger(state))[0]!.event.payload.tags, ['alpha', 'beta']);
});

test('filterEventRecords: filtro e registros forjados falham fechados, sem coerção nem silêncio', () => {
  const record = forgedRecord();
  assert.deepEqual(filterEventRecords([record], { workspace_id: 'firmvs' }).length, 1);
  for (const badFilter of [null, [], 'firmvs', 42]) {
    assert.throws(() => filterEventRecords([record], badFilter as never), stablePt, String(badFilter));
  }
  // Array/objeto passaria no regex por coerção e depois casaria nada em silêncio
  // (ou vazaria o valor na mensagem): agora é o mesmo erro estável de filtro inválido.
  for (const bad of [
    { workspace_id: ['firmvs'] }, { workspace_id: 123 }, { workspace_id: null },
    { event_type: ['task.plan.created'] }, { event_type: { toString: () => 'task.plan.created' } },
  ]) {
    assert.throws(() => filterEventRecords([record], bad as never), stablePt, JSON.stringify(bad));
  }
  for (const badRecords of [null, undefined, 42, 'x', [, record], [null], [{}], [{ event: null }], [{ event: 'x' }]]) {
    assert.throws(() => filterEventRecords(badRecords as never), stablePt, String(badRecords));
  }
});

test('summarizeEventRecords: registros impossíveis são erro estável; evento sem campos segue nos baldes honestos', () => {
  const record = forgedRecord();
  const summary = summarizeEventRecords([record, forgedRecord({ sequence: 2 }, {
    event_type: 'Task Bad', workspace_id: 'Bad WS!', recorded_at: 'ontem',
  })]);
  assert.deepEqual(summary, {
    total_events: 2, workspace_id: null, first_recorded_at: '2026-01-01T00:00:00.000Z',
    last_recorded_at: '2026-01-01T00:00:00.000Z',
    by_event_type: { 'task.plan.created': 1, invalid: 1 }, by_workspace: { firmvs: 1, unscoped: 1 },
  });
  // Registro sem evento projeta invalid/unscoped (comportamento diagnóstico existente), mas
  // entrada não-objeto/esparsa não pode derrubar com TypeError cru.
  assert.equal(summarizeEventRecords([{} as never]).total_events, 1);
  for (const bad of [null, undefined, 42, 'x', [, record], [null], ['x']]) {
    assert.throws(() => summarizeEventRecords(bad as never), stablePt, String(bad));
  }
  for (const badWs of [123, null, {}, ['firmvs']]) {
    assert.throws(() => summarizeEventRecords([record], badWs as never), stablePt, String(badWs));
  }
});

test('summarizeSourceFreshness: relógio, limiar, workspace e proveniência forjados falham fechados', () => {
  const now = new Date('2026-01-01T01:00:00.000Z');
  const good = sourceEvent('2026-01-01T00:30:00.000Z', '2026-01-01T00:31:00.000Z', 1);
  assert.equal(summarizeSourceFreshness([good], now, 3600)[0]?.status, 'fresh');
  assert.equal(summarizeSourceFreshness([forgedRecord()], now, 3600).length, 0); // sem proveniência: fora
  for (const badNow of [null, '2026-01-01', 123, {}]) {
    assert.throws(() => summarizeSourceFreshness([good], badNow as never, 60), stablePt, String(badNow));
  }
  for (const badWs of [123, null, {}, ['firmvs']]) {
    assert.throws(() => summarizeSourceFreshness([good], now, 60, badWs as never), stablePt, String(badWs));
  }
  for (const badRecords of [null, [, good], [null], [{ event: null }], [{}]]) {
    assert.throws(() => summarizeSourceFreshness(badRecords as never, now, 60), stablePt, String(badRecords));
  }
  // Proveniência parcial ou com tipo impossível não é ignorada em silêncio nem comparada via NaN.
  const partials: LedgerRecord[] = [
    forgedRecord({}, { source_system: 'erp' }),
    forgedRecord({}, { source_system: 'erp', connection_id: 'read', source_event_id: 'e', source_observed_at: '2026-01-01T00:00:00.000Z' }),
    forgedRecord({}, {
      source_system: 'erp', connection_id: 'read', source_event_id: 'e',
      source_observed_at: '2026-01-01T00:00:00.000Z', source_received_at: 123,
    }),
    forgedRecord({}, {
      source_system: 'erp', connection_id: 'read', source_event_id: 'e',
      source_observed_at: 'não-é-data', source_received_at: '2026-01-01T00:00:00.000Z',
    }),
    forgedRecord({}, {
      source_system: ['erp'], connection_id: 'read', source_event_id: 'e',
      source_observed_at: '2026-01-01T00:00:00.000Z', source_received_at: '2026-01-01T00:00:00.000Z',
    }),
  ];
  for (const bad of partials) {
    assert.throws(() => summarizeSourceFreshness([bad], now, 3600), stablePt);
  }
});

test('summarizeSourceFreshness: empate de recebimento resolve deterministicamente sob permutação', () => {
  const now = new Date('2026-01-01T01:00:00.000Z');
  const older = sourceEvent('2026-01-01T00:10:00.000Z', '2026-01-01T00:31:00.000Z', 1);
  const newer = sourceEvent('2026-01-01T00:30:00.000Z', '2026-01-01T00:31:00.000Z', 2);
  const forward = summarizeSourceFreshness([older, newer], now, 3600);
  const reversed = summarizeSourceFreshness([newer, older], now, 3600);
  assert.deepEqual(forward, reversed);
  assert.equal(forward[0]?.observed_at, '2026-01-01T00:30:00.000Z');
});

test('append concorrente com a mesma chave de idempotência grava exatamente um registro', async (t) => {
  const state = await stateDir(t);
  const input = baseInput({
    idempotency_key: 'runtime:v2:start:probe-1', correlation_id: 'corr-1',
    occurred_at: '2026-01-01T00:00:00.000Z',
  });
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => appendLedgerEvent(state, { ...input })));
  assert.deepEqual(results.map((r) => r.status), Array(5).fill('fulfilled'));
  const values = results.map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof appendLedgerEvent>>>).value);
  assert.equal(values.filter((v) => !v.duplicate).length, 1);
  assert.equal(values.filter((v) => v.duplicate).length, 4);
  assert.equal(new Set(values.map((v) => v.record.record_hash)).size, 1);
  const records = await readEventLedger(state);
  assert.equal(records.length, 1);
  assert.deepEqual(await readdir(join(state, 'events')), ['ledger.ndjson']);
});

test('leitura durante escritas concorrentes só vê prefixo válido contíguo ou erro estável de truncamento', { timeout: 30_000 }, async (t) => {
  const state = await stateDir(t);
  await appendLedgerEvent(state, baseInput({ payload: { step_count: 0 } }));
  const writes = Promise.allSettled(Array.from({ length: 12 }, (_, i) =>
    appendLedgerEvent(state, baseInput({ idempotency_key: 'probe-read:' + i, payload: { step_count: i + 1 } }))));
  let reads = 0;
  let settled = false;
  void writes.then(() => { settled = true; });
  while (!settled && reads < 60) {
    try {
      const records = await readEventLedger(state);
      assert.deepEqual(records.map((r) => r.sequence), records.map((_, i) => i + 1));
    } catch (error) {
      // Uma leitura que pega a escrita no meio pode falhar fechada truncada — nunca cru/parcial aceito.
      assert.ok(stablePt(error) || /truncado/.test((error as Error).message), String(error));
    }
    reads += 1;
  }
  const results = await writes;
  assert.deepEqual(results.map((r) => r.status), Array(12).fill('fulfilled'));
  assert.equal((await readEventLedger(state)).length, 13);
});
