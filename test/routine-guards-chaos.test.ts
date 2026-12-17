import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_AGENT_ROUTINE_INTERVAL_MS,
  ROUTINE_RUN_TIMEOUT_MS,
  agentRoutineAllowed,
  catchUpRun,
  isQuietAt,
  overlapDecision,
  routineRunKey,
  shouldPauseAfterFailures,
  type RoutineRunSummary,
} from '../src/routine-guards.js';
import { parseCron } from '../src/routine-schedule.js';

const at = (value: string) => Date.parse(value);
const T = at('2026-12-16T12:00:00.000Z');
const run = (scheduled_at_ms: unknown, outcome: unknown): RoutineRunSummary =>
  ({ scheduled_at_ms, outcome }) as RoutineRunSummary;
const fails = (times: readonly number[]): RoutineRunSummary[] =>
  times.map((scheduled_at_ms) => run(scheduled_at_ms, 'failed'));

/** Erro estável em português: nunca TypeError/RangeError cru do runtime. */
const stableError = (error: unknown): boolean =>
  error instanceof Error && !(error instanceof TypeError) && !(error instanceof RangeError);

test('run key does not coerce a non-string routine id and rejects negative instants', () => {
  assert.equal(routineRunKey('daily-brief', T), routineRunKey('daily-brief', T), 'valid path unchanged');
  for (const badId of [null, undefined, 123, true, ['daily-brief'], { toString: () => 'daily-brief' }]) {
    assert.throws(
      () => routineRunKey(badId as never, T),
      (error: unknown) => stableError(error) && /Rotina ou instante inválido/.test((error as Error).message),
      `id ${String(badId)} must fail closed, not coerce through the regex`,
    );
  }
  for (const badInstant of [-60_000, Number.NaN, Number.POSITIVE_INFINITY, T + 0.5, String(T)]) {
    assert.throws(() => routineRunKey('daily-brief', badInstant as never), stableError);
  }
});

test('failure pause fails closed on structurally impossible runs instead of raw TypeError or silent coercion', () => {
  for (const badRuns of [null, undefined, 'abc', 42, {}]) {
    assert.throws(
      () => shouldPauseAfterFailures(badRuns as never),
      (error: unknown) => stableError(error) && /Execuç/.test((error as Error).message),
      `runs ${String(badRuns)}`,
    );
  }
  for (const badEntry of [null, 'x', 7, [], true]) {
    assert.throws(() => shouldPauseAfterFailures([badEntry] as never), stableError);
  }
  for (const badEntry of [
    run(Number.NaN, 'failed'), run(Number.POSITIVE_INFINITY, 'failed'), run(-60_000, 'failed'),
    run(T + 0.5, 'failed'), run(String(T), 'failed'), run(undefined, undefined),
  ]) {
    assert.throws(() => shouldPauseAfterFailures([badEntry]), stableError, JSON.stringify(badEntry));
  }
});

test('failure pause uses a closed outcome set: unknown/typo outcomes never silently reset or suppress the pause', () => {
  for (const outcome of ['FAILED', 'error', 'success', '', 'failed ', null, undefined, 1, { toString: () => 'failed' }]) {
    const runs = [T, T + 60_000, T + 120_000].map((scheduled_at_ms) => run(scheduled_at_ms, outcome));
    assert.throws(
      () => shouldPauseAfterFailures(runs),
      (error: unknown) => stableError(error) && /Desfecho/.test((error as Error).message),
      `outcome ${String(outcome)}`,
    );
  }
  // Every producer outcome stays neutral/counting exactly as before.
  assert.equal(shouldPauseAfterFailures(fails([T, T + 60_000, T + 120_000])), true);
  assert.equal(shouldPauseAfterFailures([run(T, 'cancelled'), run(T + 60_000, 'skipped_overlap'), run(T + 120_000, 'succeeded')]), false);
});

test('failure pause validates the resume instant and is deterministic under permutation, duplicates included', () => {
  for (const badResume of [Number.NaN, Number.POSITIVE_INFINITY, -1, '2026-12-16', {}, T + 0.5]) {
    assert.throws(() => shouldPauseAfterFailures(fails([T]), badResume as never), stableError);
  }
  const multiset: RoutineRunSummary[] = [
    run(T, 'failed'), run(T, 'failed'), run(T, 'succeeded'), run(T - 60_000, 'failed'), run(T + 60_000, 'timed_out'),
  ];
  const results = new Set<unknown>();
  const pick = (...indexes: readonly number[]): RoutineRunSummary[] => indexes.map((index) => multiset[index]!);
  const permutations = [multiset, [...multiset].reverse(), pick(2, 4, 0, 3, 1), pick(3, 1, 4, 2, 0)];
  for (const permutation of permutations) results.add(shouldPauseAfterFailures(permutation));
  assert.equal(results.size, 1, 'same records, any order: one decision');
  const before = multiset.map((entry) => `${entry.scheduled_at_ms}:${entry.outcome}`);
  shouldPauseAfterFailures(multiset);
  assert.deepEqual(multiset.map((entry) => `${entry.scheduled_at_ms}:${entry.outcome}`), before, 'input order/content untouched');
});

test('overlap decision validates both instants even with nothing running, and the clock going back never starts', () => {
  for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY, null, String(T), -1, T + 0.5]) {
    assert.throws(
      () => overlapDecision(null, badNow as never),
      (error: unknown) => stableError(error) && /Instante inválido/.test((error as Error).message),
      `now ${String(badNow)} with nothing running must not answer start`,
    );
  }
  for (const badSince of [undefined, Number.NaN, String(T - 60_000), -1, {}]) {
    assert.throws(() => overlapDecision(badSince as never, T), stableError);
  }
  assert.equal(overlapDecision(T, T - 60_000), 'skip', 'clock backwards: never starts over a run');
  assert.equal(overlapDecision(T - ROUTINE_RUN_TIMEOUT_MS + 1, T), 'skip', '1 ms before the timeout boundary');
  assert.equal(overlapDecision(T - ROUTINE_RUN_TIMEOUT_MS, T), 'timed_out_previous', 'exact boundary times out');
  assert.equal(overlapDecision(0, ROUTINE_RUN_TIMEOUT_MS), 'timed_out_previous', 'epoch start is a real start, not null');
});

test('catch-up fails closed on impossible next/last/now and on a forged schedule shape', () => {
  const hourly = parseCron('0 * * * *');
  const last = T - 4 * 3_600_000;
  for (const badNext of [Number.NaN, Number.POSITIVE_INFINITY, String(T + 20 * 60_000), -1, {}]) {
    assert.throws(
      () => catchUpRun(hourly, 'UTC', last, T, badNext as never),
      stableError,
      `next ${String(badNext)} must not silently drop the lead-time guard`,
    );
  }
  for (const badInstant of [Number.NaN, Number.POSITIVE_INFINITY, String(T), null]) {
    assert.throws(() => catchUpRun(hourly, 'UTC', badInstant as never, T, null), stableError);
    assert.throws(() => catchUpRun(hourly, 'UTC', last, badInstant as never, null), stableError);
  }
  for (const badSchedule of [null, undefined, '0 * * * *', {}, { minutes: new Set([0]) }]) {
    assert.throws(() => catchUpRun(badSchedule as never, 'UTC', last, T, null), stableError);
  }
  assert.throws(() => catchUpRun(hourly, 'Nowhere/X', last, T, null), /Fuso horário/);
});

test('catch-up boundaries: a slot exactly 24 h old is recoverable, 24 h + 1 min is not; exactly 30 min of lead is enough', () => {
  const weekly = parseCron('0 12 * * 1'); // Mondays 12:00 UTC; 2026-12-14 is a Monday.
  const monday = at('2026-12-14T12:00:00.000Z');
  const lastFired = at('2026-12-01T00:00:00.000Z');
  const nextMonday = at('2026-12-21T12:00:00.000Z');
  assert.equal(catchUpRun(weekly, 'UTC', lastFired, monday + 24 * 3_600_000, nextMonday), monday, 'exactly 24 h: within the documented maximum');
  assert.equal(catchUpRun(weekly, 'UTC', lastFired, monday + 24 * 3_600_000 + 60_000, nextMonday), null, '24 h + 1 min: too old');
  const hourly = parseCron('0 * * * *');
  assert.equal(catchUpRun(hourly, 'UTC', T - 4 * 3_600_000, T, T + 30 * 60_000), T, 'exactly 30 min of lead recovers the latest slot');
  assert.equal(catchUpRun(hourly, 'UTC', T - 4 * 3_600_000, T, T + 30 * 60_000 - 1_000), null, '29:59 of lead does not');
  assert.equal(catchUpRun(hourly, 'UTC', T + 3_600_000, T, null), null, 'last fired in the future (clock back): nothing to recover');
});

test('agent routine interval: bursts that only occur on specific dates (monthly, yearly, Feb 29) are blocked', () => {
  assert.equal(agentRoutineAllowed(parseCron('0,5 9 1 * *'), 'UTC', T), false, 'monthly burst on the 1st, outside the old 7-day sample');
  assert.equal(agentRoutineAllowed(parseCron('0,5 9 1 1 *'), 'UTC', T), false, 'yearly burst on Jan 1');
  assert.equal(
    agentRoutineAllowed(parseCron('0,5 9 29 2 *'), 'UTC', at('2027-01-01T00:00:00.000Z')), false,
    'Feb-29-only burst, next occurrence up to 4 years out',
  );
  assert.equal(agentRoutineAllowed(parseCron('0,5 9 * * 1'), 'UTC', T), false, 'weekly Monday burst');
  assert.equal(agentRoutineAllowed(parseCron('*/10 * * * *'), 'UTC', T), true, 'exactly the minimum interval is allowed');
  assert.equal(agentRoutineAllowed(parseCron('0 * * * *'), 'UTC', T), true);
  assert.equal(
    agentRoutineAllowed(parseCron(`0,${MIN_AGENT_ROUTINE_INTERVAL_MS / 60_000} 9 1 * *`), 'UTC', T), true,
    'a 1st-of-month pair exactly 10 minutes apart is allowed',
  );
  assert.throws(() => agentRoutineAllowed(null as never, 'UTC', T), stableError);
  assert.throws(() => agentRoutineAllowed({} as never, 'UTC', T), stableError);
  assert.throws(() => agentRoutineAllowed(parseCron('0 * * * *'), 'UTC', Number.NaN), stableError);
  assert.throws(() => agentRoutineAllowed(parseCron('0 * * * *'), 'Nowhere/X', T), /Fuso horário/);
});

test('quiet hours: malformed windows fail with a stable error, never a raw Intl/Node error', () => {
  const window = { start: '22:00', end: '07:00' };
  for (const badQuiet of [undefined, '22:00-07:00', 42, [], {}, { start: '22:00' }, { end: '07:00' }]) {
    assert.throws(() => isQuietAt(badQuiet as never, 'UTC', T), stableError, JSON.stringify(badQuiet));
  }
  for (const badWindow of [
    { start: 2200, end: '07:00' },
    { start: { toString: () => '22:00' }, end: '07:00' },
    { start: '22:00', end: null },
    { start: '9:00', end: '07:00' },
    { start: '22:60', end: '07:00' },
  ]) {
    assert.throws(() => isQuietAt(badWindow as never, 'UTC', T), stableError, JSON.stringify(badWindow));
  }
  assert.throws(
    () => isQuietAt(window, 'UTC', Number.NaN),
    (error: unknown) => stableError(error) && /Instante inválido/.test((error as Error).message),
  );
  assert.throws(() => isQuietAt(window, 'Nowhere/X', T), (error: unknown) => stableError(error) && /Fuso horário/.test((error as Error).message));
  assert.throws(() => isQuietAt(window, 42 as never, T), stableError);
});

test('quiet hours boundaries stay as documented, including disabled windows', () => {
  const window = { start: '22:00', end: '07:00' };
  assert.equal(isQuietAt(window, 'UTC', at('2026-12-16T22:00:00.000Z')), true, 'start is inclusive');
  assert.equal(isQuietAt(window, 'UTC', at('2026-12-17T00:00:00.000Z')), true, 'past midnight, still inside');
  assert.equal(isQuietAt(window, 'UTC', at('2026-12-16T06:59:59.000Z')), true, 'last second before end');
  assert.equal(isQuietAt(window, 'UTC', at('2026-12-16T07:00:00.000Z')), false, 'end is exclusive');
  assert.equal(isQuietAt(null, 'Nowhere/X', Number.NaN), false, 'no window configured: disabled, zone/clock not consulted');
  assert.equal(isQuietAt({ start: '08:00', end: '08:00' }, 'Nowhere/X', Number.NaN), false, 'empty window: disabled');
});
