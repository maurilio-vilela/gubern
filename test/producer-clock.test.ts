import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyDeclaredClock, MAX_CLOCK_TOLERANCE_SECONDS, validateClockToleranceSeconds,
} from '../src/producer-clock.js';
import {
  describePublishedClock, parsePublishedCapabilities,
} from '../src/context-bridge.js';
import { summarizeSourceFreshness, type LedgerRecord } from '../src/event-ledger.js';

function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read'));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();

test('C8-25/26: par declarado×local com desvio em segundos inteiros e classes sob tolerância explícita', () => {
  // Sem tolerância declarada: o desvio é exibido, o juízo não é fingido.
  const unverified = classifyDeclaredClock(iso(3_600_000), NOW);
  assert.deepEqual(unverified, {
    declared_at: iso(3_600_000), evaluated_at: NOW.toISOString(),
    deviation_seconds: 3600, clock_tolerance_seconds: null, clock_classification: 'clock_unverified',
  });
  // Dentro da tolerância (borda exata em ms): clock_ok.
  assert.equal(classifyDeclaredClock(iso(60_000), NOW, 60).clock_classification, 'clock_ok');
  assert.equal(classifyDeclaredClock(iso(60_000), NOW, 60).deviation_seconds, 60);
  // 1 ms além da tolerância: future-dated, nunca absorvido.
  assert.equal(classifyDeclaredClock(iso(60_001), NOW, 60).clock_classification, 'future-dated');
  // Sub-segundo futuro com tolerância zero: future-dated, desvio truncado para 0 (sem -0).
  const subSecond = classifyDeclaredClock(iso(500), NOW, 0);
  assert.equal(subSecond.clock_classification, 'future-dated');
  assert.equal(subSecond.deviation_seconds, 0);
  assert.ok(Object.is(subSecond.deviation_seconds, 0));
  // Passado distante: clock_ok na classe de relógio — a idade governada pelo stale é
  // responsabilidade do status de frescor, não desta classificação (ADR-0053 §3).
  const past = classifyDeclaredClock(iso(-3_600_000), NOW, 0);
  assert.equal(past.clock_classification, 'clock_ok');
  assert.equal(past.deviation_seconds, -3600);
  // Truncamento: -1,5s exibe -1 (inteiro, sem arredondar para longe).
  assert.equal(classifyDeclaredClock(iso(-1500), NOW, 10).deviation_seconds, -1);
});

test('C8-26: tolerância inválida e entradas impossíveis falham fechados com erro estável PT', () => {
  assert.equal(validateClockToleranceSeconds(undefined), null);
  assert.equal(validateClockToleranceSeconds(0), 0);
  assert.equal(validateClockToleranceSeconds(MAX_CLOCK_TOLERANCE_SECONDS), MAX_CLOCK_TOLERANCE_SECONDS);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '60', null, {}, [60], MAX_CLOCK_TOLERANCE_SECONDS + 1]) {
    assertStablePt(() => validateClockToleranceSeconds(bad));
    assertStablePt(() => classifyDeclaredClock(iso(0), NOW, bad as never));
  }
  for (const badDeclared of ['', 'não-data', 42, null, undefined, {}]) {
    assertStablePt(() => classifyDeclaredClock(badDeclared as never, NOW, 60));
  }
  for (const badNow of [new Date('invalid'), '2026-12-18', null, 0]) {
    assertStablePt(() => classifyDeclaredClock(iso(0), badNow as never, 60));
  }
});

function ledgerRecord(observedAt: string, overrides: Record<string, unknown> = {}): LedgerRecord {
  return {
    sequence: 1, previous_hash: null, record_hash: 'h'.repeat(64),
    event: {
      event_id: '00000000-0000-4000-8000-000000000001', event_type: 'source.snapshot',
      occurred_at: NOW.toISOString(), recorded_at: NOW.toISOString(), source: 'gubern-cli',
      workspace_id: 'firmvs', source_system: 'firmvs-erp', source_event_id: 'sync-1',
      source_observed_at: observedAt, source_received_at: NOW.toISOString(), connection_id: 'finance-readonly',
      actor: { type: 'cli', id: 'gubern-cli' }, payload: {}, ...overrides,
    },
  } as unknown as LedgerRecord;
}

test('C8-25/26/27: frescor do ledger expõe avaliado/desvio/classe e producer_unverified; vazio segue vazio', () => {
  const past = summarizeSourceFreshness([ledgerRecord(iso(-60_000))], NOW, 3600);
  assert.equal(past.length, 1);
  assert.equal(past[0]?.evaluated_at, NOW.toISOString());
  assert.equal(past[0]?.observed_deviation_seconds, -60);
  assert.equal(past[0]?.clock_tolerance_seconds, null);
  assert.equal(past[0]?.clock_classification, 'clock_unverified');
  assert.equal(past[0]?.producer_classification, 'producer_unverified');
  assert.equal(past[0]?.status, 'fresh'); // semântica vigente intacta

  const future = summarizeSourceFreshness([ledgerRecord(iso(120_000))], NOW, 3600, undefined, 30);
  assert.equal(future[0]?.clock_classification, 'future-dated');
  assert.equal(future[0]?.observed_deviation_seconds, 120);
  assert.equal(future[0]?.clock_tolerance_seconds, 30);
  assert.equal(future[0]?.producer_classification, 'producer_unverified');
  assert.equal(future[0]?.status, 'future-dated');

  const withinTol = summarizeSourceFreshness([ledgerRecord(iso(10_000))], NOW, 3600, undefined, 30);
  assert.equal(withinTol[0]?.clock_classification, 'clock_ok');

  assert.deepEqual(summarizeSourceFreshness([], NOW, 3600), []); // nunca "fresco" inventado
  assertStablePt(() => summarizeSourceFreshness([ledgerRecord(iso(0))], NOW, 3600, undefined, -1));
  assertStablePt(() => summarizeSourceFreshness([ledgerRecord(iso(0))], NOW, 3600, undefined, '30' as never));
});

test('C8-25/27: projeção de relógio da bridge nomeia producer_unverified e o desvio por campo', () => {
  const pkg = parsePublishedCapabilities({
    version: 1, workspace_id: 'firmvs',
    published_at: iso(90_000), source_system: 'firmvs-erp', source_updated_at: iso(-7200_000),
    classification: 'internal', capabilities: ['reports-read'],
  });
  const projection = describePublishedClock(pkg, NOW);
  assert.equal(projection.producer_classification, 'producer_unverified');
  assert.equal(projection.evaluated_at, NOW.toISOString());
  assert.equal(projection.clock_tolerance_seconds, null);
  assert.deepEqual(projection.published_at, {
    declared_at: iso(90_000), deviation_seconds: 90, clock_classification: 'clock_unverified',
  });
  assert.deepEqual(projection.source_updated_at, {
    declared_at: iso(-7200_000), deviation_seconds: -7200, clock_classification: 'clock_unverified',
  });

  const tolerated = describePublishedClock(pkg, NOW, 120);
  assert.equal(tolerated.published_at.clock_classification, 'clock_ok');
  const strict = describePublishedClock(pkg, NOW, 60);
  assert.equal(strict.published_at.clock_classification, 'future-dated');
  assert.equal(strict.source_updated_at.clock_classification, 'clock_ok');

  assertStablePt(() => describePublishedClock(null as never, NOW));
  assertStablePt(() => describePublishedClock({ published_at: 'x', source_updated_at: iso(0) } as never, NOW));
  assertStablePt(() => describePublishedClock(pkg, NOW, -5));
  assertStablePt(() => describePublishedClock(pkg, new Date('invalid') as never, 60));
});
