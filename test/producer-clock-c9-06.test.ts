import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { describePublishedClock } from '../src/context-bridge.js';
import { runCli } from '../src/cli.js';
import { summarizeSourceFreshness, type LedgerRecord } from '../src/event-ledger.js';
import {
  classifyDeclaredClock, producerClassificationFor, INVALID_CLOCK_INPUT, INVALID_PRODUCER_ID,
} from '../src/producer-clock.js';

// C9-06 (GUB-017): revisão adversarial de producer-clock × ADR-0053 Fases 0–1.
// Nada pode fingir verificação: valor de produtor presente e inválido jamais
// projeta `producer_declared`, e um instante declarado ambíguo (sem zona
// explícita, linguagem natural) jamais produz juízo `clock_ok`/`future-dated`
// dependente do fuso do processo avaliador.
function assertStablePt(fn: () => unknown, message?: string): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read')
    && (message === undefined || error.message === message));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();

test('C9-06: producerClassificationFor direto nunca declara produtor inválido presente', () => {
  assert.equal(producerClassificationFor(undefined), 'producer_unverified');
  assert.equal(producerClassificationFor('erp-sync-1'), 'producer_declared');
  for (const bad of [null, '', 'ERP Sync', 'a'.repeat(65), 42, {}, []]) {
    assertStablePt(() => producerClassificationFor(bad as never), INVALID_PRODUCER_ID);
  }
});

test('C9-06: classifyDeclaredClock exige instante ISO inequívoco (zona explícita ou date-only UTC)', () => {
  // Controles válidos: Z com/sem milissegundos, offset explícito e date-only
  // (UTC por especificação) produzem o desvio do instante real.
  assert.equal(classifyDeclaredClock('2026-12-18T12:00:30Z', NOW, 60).deviation_seconds, 30);
  assert.equal(classifyDeclaredClock('2026-12-18T12:00:30.500Z', NOW, 60).deviation_seconds, 30);
  assert.equal(classifyDeclaredClock('2026-12-18T15:00:30+03:00', NOW, 60).deviation_seconds, 30);
  assert.equal(classifyDeclaredClock('2026-12-18T09:00:30-03:00', NOW, 60).deviation_seconds, 30);
  assert.equal(classifyDeclaredClock('2026-12-18T12:00Z', NOW, 60).deviation_seconds, 0);
  assert.equal(classifyDeclaredClock('2026-12-18', NOW, 60).deviation_seconds, -43200);
  assert.equal(classifyDeclaredClock(iso(120_000), NOW, 30).clock_classification, 'future-dated');
  // Ambíguos ou impossíveis: sem zona (o parse cairia no fuso local do
  // avaliador), linguagem natural, separador por espaço, overflow de
  // componentes (30 de fevereiro rolaria para março via Date.parse) e
  // offset impossível falham fechados com o erro estável do módulo.
  for (const bad of [
    '2026-12-18T12:00:30', '2026-12-18 12:00:30', '2026-12-18 12:00:30 UTC',
    'December 18, 2026 12:00:30', '2026-02-30T12:00:00Z', '2026-13-01T12:00:00Z',
    '2026-12-18T25:00:00Z', '2026-12-18T12:00:00+99:00', '2026-12-18T12:00:00+03:99',
  ]) {
    assertStablePt(() => classifyDeclaredClock(bad, NOW, 60), INVALID_CLOCK_INPUT);
  }
});

function ledgerRecord(observedAt: string): LedgerRecord {
  return {
    sequence: 1, previous_hash: null, record_hash: 'h'.repeat(64),
    event: {
      event_id: '00000000-0000-4000-8000-000000000001', event_type: 'source.snapshot',
      occurred_at: NOW.toISOString(), recorded_at: NOW.toISOString(), source: 'gubern-cli',
      workspace_id: 'firmvs', source_system: 'firmvs-erp', source_event_id: 'sync-1',
      source_observed_at: observedAt, source_received_at: NOW.toISOString(), connection_id: 'finance-readonly',
      actor: { type: 'cli', id: 'gubern-cli' }, payload: {},
    },
  } as unknown as LedgerRecord;
}

test('C9-06: frescor recusa observação ambígua sem zona; offset explícito projeta o instante real', () => {
  assertStablePt(() => summarizeSourceFreshness([ledgerRecord('2026-12-18T11:59:00')], NOW, 3600), INVALID_CLOCK_INPUT);
  const [entry] = summarizeSourceFreshness([ledgerRecord('2026-12-18T14:59:00+03:00')], NOW, 3600, undefined, 30);
  assert.equal(entry?.observed_deviation_seconds, -60);
  assert.equal(entry?.clock_classification, 'clock_ok');
  assert.equal(entry?.producer_classification, 'producer_unverified');
});

test('C9-06: status de frescor (ADR-0019) e classe de relógio (ADR-0053) coexistem nomeados', () => {
  // A tolerância do avaliador governa a classe de relógio; o status de
  // frescor mantém a semântica vigente do ADR-0019 (§5 do ADR-0053). Dentro
  // da tolerância, as duas superfícies exibem seus próprios campos — nenhum
  // dos dois é absorvido pelo outro.
  const [entry] = summarizeSourceFreshness([ledgerRecord(iso(10_000))], NOW, 3600, undefined, 30);
  assert.equal(entry?.clock_classification, 'clock_ok');
  assert.equal(entry?.status, 'future-dated');
  assert.equal(entry?.observed_deviation_seconds, 10);
  assert.equal(entry?.clock_tolerance_seconds, 30);
});

test('C9-06: projeção da bridge recusa timestamp ingênuo direto e aceita offset explícito', () => {
  assertStablePt(() => describePublishedClock(
    { published_at: '2026-12-18T12:00:00', source_updated_at: iso(0) } as never, NOW,
  ), INVALID_CLOCK_INPUT);
  const projection = describePublishedClock(
    { published_at: '2026-12-18T15:00:00+03:00', source_updated_at: iso(-60_000) } as never, NOW, 60,
  );
  assert.equal(projection.published_at.deviation_seconds, 0);
  assert.equal(projection.published_at.clock_classification, 'clock_ok');
  assert.equal(projection.producer_classification, 'producer_unverified');
});

test('C9-06: CLI recusa tolerância de relógio em branco em vez de convertê-la em zero', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-producer-clock-c9-06-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  let stdout = '';
  let stderr = '';
  const code = await runCli(
    ['bridge', 'brief', 'firmvs', '--workspace', 'consumer', '--clock-tolerance-seconds', ' '],
    {
      cwd: root, env: process.env,
      stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; },
    },
  );
  assert.equal(code, 1);
  assert.match(stderr, /--clock-tolerance-seconds precisa ser um inteiro entre 0 e/);
  assert.equal(stdout, '');
});
