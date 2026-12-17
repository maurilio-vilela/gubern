import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLedgerCorrelationTrace, validateLedgerCorrelationId } from '../src/ledger-trace.js';
import type { LedgerRecord } from '../src/event-ledger.js';

// Offline chaos suite for the ledger correlation trace over forged records
// (GUB-017, Camada 6 C6-03). The persisted layer is already proven by
// test/event-ledger-chaos.test.ts (reader `ledger trace` closes over
// corrupted/truncated/forged/rechained chains through `readEventLedger`)
// and the nominal projection by test/ledger-trace.test.ts; here only the
// evaluator's own direct surface is probed: structurally impossible
// inputs must fail with a stable error (never a raw TypeError), forged
// fields on matching events must never silently corrupt the projection,
// and selection stays exact-equality only. The evaluator never reads or
// writes files; forged records are built in memory only.

const CORR = 'corr-1';
const CANARY = 'CANARY-C6-03-PAYLOAD';
const INVALID_RECORDS = /Registros inválidos para o ledger trace\./;
const INVALID_CORRELATION = /Correlation ID inválido para ledger trace\./;

function rawRecord(sequence: unknown, event: Record<string, unknown>): LedgerRecord {
  const merged: Record<string, unknown> = {
    event_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee' + String(sequence),
    event_type: 'task.plan.created',
    occurred_at: '2026-12-15T10:00:00.000Z',
    recorded_at: '2026-12-15T10:00:00.000Z',
    source: 'gubern-cli',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: { objective_hint: CANARY, nested: [CANARY], deep: { marker: CANARY } },
    correlation_id: CORR,
    workspace_id: 'firmvs',
    ...event,
  };
  // Overrides com `undefined` removem o campo (evento forjado sem o campo).
  for (const [key, value] of Object.entries(merged)) {
    if (value === undefined) delete merged[key];
  }
  return {
    sequence,
    previous_hash: sequence === 1 ? null : 'hash-' + String((sequence as number) - 1),
    record_hash: 'hash-' + String(sequence),
    event: merged,
  } as unknown as LedgerRecord;
}

function asRecords(value: unknown): LedgerRecord[] {
  return value as LedgerRecord[];
}

function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error, 'deve lançar Error');
    assert.notEqual((error as Error).name, 'TypeError', 'nunca erro cru de runtime');
    assert.match((error as Error).message, pattern);
    return true;
  });
}

test('ledger trace chaos: structurally impossible collections and entries fail with a stable error, never a raw TypeError', () => {
  for (const records of [null, undefined, 'abc', 42, {}]) {
    assertStableThrow(() => evaluateLedgerCorrelationTrace(asRecords(records), CORR), INVALID_RECORDS);
  }
  const forgedEntries: unknown[] = [
    [null],
    [undefined],
    ['not-a-record'],
    [42],
    [{ sequence: 1 }],
    [{ sequence: 1, event: null }],
    [{ sequence: 1, event: undefined }],
    [{ sequence: 1, event: 'not-an-event' }],
    // Entrada impossível depois de uma entrada válida também fecha: nada é
    // descartado silenciosamente para montar um rastreio parcial.
    [rawRecord(1, {}), null],
    [rawRecord(1, {}), { sequence: 2, event: null }],
  ];
  for (const records of forgedEntries) {
    assertStableThrow(() => evaluateLedgerCorrelationTrace(asRecords(records), CORR), INVALID_RECORDS);
  }
});

test('ledger trace chaos: non-string correlation IDs fail with the stable validation error, never a raw TypeError', () => {
  for (const invalid of [123, null, undefined, {}, [], true, 0]) {
    assertStableThrow(() => validateLedgerCorrelationId(invalid as unknown as string), INVALID_CORRELATION);
    assertStableThrow(() => evaluateLedgerCorrelationTrace([], invalid as unknown as string), INVALID_CORRELATION);
  }
});

test('ledger trace chaos: forged fields on a matching event never silently corrupt the projection', () => {
  const forged: LedgerRecord[] = [
    rawRecord(1, { actor: null }),
    rawRecord(1, { actor: undefined }),
    rawRecord(1, { actor: {} }),
    rawRecord(1, { actor: { type: 'cli' } }),
    rawRecord(1, { actor: { type: 42, id: 'gubern-cli' } }),
    rawRecord(1, { actor: { type: 'cli', id: 42 } }),
    rawRecord(1, { actor: { type: 'cli', id: '' } }),
    rawRecord(1, { actor: { type: '', id: 'gubern-cli' } }),
    rawRecord(1, { event_type: 42 }),
    rawRecord(1, { event_type: '' }),
    rawRecord(1, { event_type: undefined }),
    rawRecord(1, { occurred_at: null }),
    rawRecord(1, { occurred_at: 123 }),
    rawRecord(1, { occurred_at: undefined }),
    rawRecord(1, { recorded_at: 123 }),
    rawRecord(1, { recorded_at: null }),
    rawRecord(1, { recorded_at: undefined }),
    rawRecord('1', {}),
    rawRecord(Number.NaN, {}),
    rawRecord(undefined, {}),
  ];
  for (const record of forged) {
    assertStableThrow(() => evaluateLedgerCorrelationTrace([record], CORR), INVALID_RECORDS);
  }
});

test('ledger trace chaos: fields the projection never reads on non-matching events do not crash or leak', () => {
  const trace = evaluateLedgerCorrelationTrace([
    rawRecord(1, { correlation_id: 'other-corr', actor: null, event_type: 42, recorded_at: 123 }),
    rawRecord(2, { correlation_id: 42 }),
    rawRecord(3, { correlation_id: undefined }),
    rawRecord(4, {}),
  ], CORR);
  assert.equal(trace.total_events, 1);
  assert.deepEqual(trace.events.map((event) => event.sequence), [4]);
  assert.equal(trace.events_checked, 4);
  assert.equal(JSON.stringify(trace).includes(CANARY), false);
});

test('ledger trace chaos: selection is exact equality only — case, trailing space and unicode normalization never infer a match', () => {
  const records = [
    rawRecord(1, { correlation_id: 'Corr-1' }),
    rawRecord(2, { correlation_id: 'corr-1 ' }),
    rawRecord(3, { correlation_id: ' corr-1' }),
    rawRecord(4, { correlation_id: 'cafe\u0301' }),
    rawRecord(5, { correlation_id: 'corr 1' }),
    rawRecord(6, {}),
  ];
  const exact = evaluateLedgerCorrelationTrace(records, CORR);
  assert.deepEqual(exact.events.map((event) => event.sequence), [6]);
  // NFC (U+00E9) não casa com o NFD gravado na forja: igualdade de string.
  assert.equal(evaluateLedgerCorrelationTrace(records, 'caf\u00e9').total_events, 0);
  assert.equal(evaluateLedgerCorrelationTrace(records, 'cafe\u0301').total_events, 1);
  // Espaço interno é permitido pelas regras do escritor e casa exatamente.
  assert.equal(evaluateLedgerCorrelationTrace(records, 'corr 1').total_events, 1);
  // Espaço nas bordas da consulta segue recusado (superfície já pinada).
  assertStableThrow(() => evaluateLedgerCorrelationTrace(records, ' corr-1'), INVALID_CORRELATION);
});

test('ledger trace chaos: non-string or empty workspace on a matching event stays unscoped, never copied to the output', () => {
  const trace = evaluateLedgerCorrelationTrace([
    rawRecord(1, { workspace_id: 42 }),
    rawRecord(2, { workspace_id: '' }),
    rawRecord(3, { workspace_id: null }),
    rawRecord(4, { workspace_id: 'dialogix' }),
  ], CORR);
  assert.equal(trace.total_events, 4);
  assert.deepEqual(trace.workspaces, ['dialogix']);
  assert.deepEqual(trace.counts_by_workspace, { dialogix: 1, unscoped: 3 });
  assert.equal(trace.events[0]!.workspace_id, undefined);
  assert.equal('workspace_id' in trace.events[1]!, false);
  assert.equal(JSON.stringify(trace).includes('unscoped'), true);
});

test('ledger trace chaos: input order is preserved as given, counters are key-sorted, and reversal only changes event order', () => {
  const records = [
    rawRecord(5, { event_type: 'z.type', recorded_at: '2026-12-15T10:00:00.000Z', workspace_id: 'zeta' }),
    rawRecord(1, { event_type: 'a.type', recorded_at: '2026-12-15T10:01:00.000Z', workspace_id: 'alpha' }),
    rawRecord(3, { event_type: 'z.type', recorded_at: '2026-12-15T10:03:00.000Z', workspace_id: 'zeta', actor: { type: 'agent', id: 'w-1' } }),
  ];
  const trace = evaluateLedgerCorrelationTrace(records, CORR);
  assert.deepEqual(trace.events.map((event) => event.sequence), [5, 1, 3]);
  // Duração deriva do primeiro/último por posição, nunca de relógio nem de
  // ordenação por sequência.
  assert.equal(trace.duration_seconds, 180);
  assert.deepEqual(Object.keys(trace.counts_by_event_type), ['a.type', 'z.type']);
  assert.deepEqual(Object.keys(trace.counts_by_workspace), ['alpha', 'zeta']);
  assert.deepEqual(Object.keys(trace.counts_by_actor), ['agent:w-1', 'cli:gubern-cli']);
  assert.deepEqual(trace.workspaces, ['alpha', 'zeta']);

  const reversed = evaluateLedgerCorrelationTrace([...records].reverse(), CORR);
  assert.deepEqual(reversed.events.map((event) => event.sequence), [3, 1, 5]);
  assert.deepEqual(reversed.counts_by_event_type, trace.counts_by_event_type);
  assert.deepEqual(reversed.counts_by_workspace, trace.counts_by_workspace);
  assert.deepEqual(reversed.counts_by_actor, trace.counts_by_actor);
  assert.deepEqual(reversed.workspaces, trace.workspaces);
  assert.equal(reversed.duration_seconds, null);
});

test('ledger trace chaos: duration edges stay derived from recorded_at strings only', () => {
  const invalidLast = evaluateLedgerCorrelationTrace([
    rawRecord(1, { recorded_at: '2026-12-15T10:00:00.000Z' }),
    rawRecord(2, { recorded_at: 'not-a-date' }),
  ], CORR);
  assert.equal(invalidLast.first_recorded_at, '2026-12-15T10:00:00.000Z');
  assert.equal(invalidLast.last_recorded_at, null);
  assert.equal(invalidLast.duration_seconds, null);

  const fractional = evaluateLedgerCorrelationTrace([
    rawRecord(1, { recorded_at: '2026-12-15T10:00:00.000Z' }),
    rawRecord(2, { recorded_at: '2026-12-15T10:00:00.500Z' }),
    rawRecord(3, { recorded_at: '2026-12-15T10:00:00.500Z' }),
  ], CORR);
  assert.equal(fractional.duration_seconds, 0.5);
});

test('ledger trace chaos: flood of forged matching records keeps exact counts, never leaks payload, and never mutates the input', () => {
  const records: LedgerRecord[] = [];
  for (let sequence = 1; sequence <= 1200; sequence += 1) {
    records.push(rawRecord(sequence, {
      event_type: sequence % 2 === 0 ? 'even.type' : 'odd.type',
      workspace_id: sequence % 3 === 0 ? undefined : 'firmvs',
    }));
  }
  const snapshot = JSON.stringify(records);
  const trace = evaluateLedgerCorrelationTrace(records, CORR);
  assert.equal(trace.events_checked, 1200);
  assert.equal(trace.total_events, 1200);
  assert.deepEqual(trace.counts_by_event_type, { 'even.type': 600, 'odd.type': 600 });
  assert.deepEqual(trace.counts_by_workspace, { firmvs: 800, unscoped: 400 });
  assert.equal(JSON.stringify(trace).includes(CANARY), false);
  assert.equal(JSON.stringify(trace).includes('objective_hint'), false);
  assert.equal(JSON.stringify(records), snapshot);
  // Eventos projetados são objetos novos: adulterar a saída não toca a entrada.
  (trace.events[0]!.actor as { id: string }).id = 'tampered';
  assert.equal(JSON.stringify(records), snapshot);
});

test('ledger trace chaos: a throwing forged input is left byte-identical', () => {
  const records = [rawRecord(1, { actor: { type: 'cli', id: 42 } })];
  const snapshot = JSON.stringify(records);
  assertStableThrow(() => evaluateLedgerCorrelationTrace(records, CORR), INVALID_RECORDS);
  assert.equal(JSON.stringify(records), snapshot);
});
