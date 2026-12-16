import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUTINE_RUN_TIMEOUT_MS,
  agentRoutineAllowed,
  catchUpRun,
  isQuietAt,
  overlapDecision,
  routineRunKey,
  shouldPauseAfterFailures,
  type RoutineRunSummary,
} from '../src/routine-guards.js';
import { nextRun, parseCron } from '../src/routine-schedule.js';

const at = (value: string) => Date.parse(value);
const run = (minute: number, outcome: RoutineRunSummary['outcome']): RoutineRunSummary =>
  ({ scheduled_at_ms: at('2026-12-16T00:00:00.000Z') + minute * 60_000, outcome });

test('run key is stable per routine and scheduled minute', () => {
  const t = at('2026-12-16T12:00:00.000Z');
  assert.equal(routineRunKey('daily-brief', t), routineRunKey('daily-brief', t));
  assert.notEqual(routineRunKey('daily-brief', t), routineRunKey('daily-brief', t + 60_000));
  assert.notEqual(routineRunKey('daily-brief', t), routineRunKey('other', t));
  assert.match(routineRunKey('daily-brief', t), /^routine-run-[0-9a-f]{24}$/);
  assert.throws(() => routineRunKey('daily-brief', t + 1));
  assert.throws(() => routineRunKey('Bad Id', t));
});

test('three consecutive failures pause; success resets; overlaps and cancels are neutral; a resume starts over', () => {
  assert.equal(shouldPauseAfterFailures([run(1, 'failed'), run(2, 'timed_out'), run(3, 'failed')]), true);
  assert.equal(shouldPauseAfterFailures([run(1, 'failed'), run(2, 'succeeded'), run(3, 'failed'), run(4, 'failed')]), false);
  assert.equal(shouldPauseAfterFailures([run(1, 'failed'), run(2, 'skipped_overlap'), run(3, 'failed'), run(4, 'cancelled'), run(5, 'failed')]), true);
  assert.equal(shouldPauseAfterFailures([run(1, 'failed'), run(2, 'failed'), run(3, 'failed')], at('2026-12-16T00:02:00.000Z')), false);
  assert.equal(shouldPauseAfterFailures([]), false);
});

test('a fire never stacks on a running execution; a stuck one times out', () => {
  const now = at('2026-12-16T12:00:00.000Z');
  assert.equal(overlapDecision(null, now), 'start');
  assert.equal(overlapDecision(now - 60_000, now), 'skip');
  assert.equal(overlapDecision(now - ROUTINE_RUN_TIMEOUT_MS, now), 'timed_out_previous');
});

test('catch-up runs only the latest missed slot within 24 h and not right before the next fire', () => {
  const hourly = parseCron('0 * * * *');
  const zone = 'America/Sao_Paulo';
  const now = at('2026-12-16T12:10:00.000Z');
  const next = nextRun(hourly, zone, now);
  assert.equal(catchUpRun(hourly, zone, at('2026-12-16T08:00:00.000Z'), now, next), at('2026-12-16T12:00:00.000Z'), 'one run, not four');
  assert.equal(catchUpRun(hourly, zone, at('2026-12-16T12:00:00.000Z'), now, next), null, 'nothing missed');
  assert.equal(catchUpRun(hourly, zone, at('2026-12-16T08:00:00.000Z'), at('2026-12-16T12:40:00.000Z'), at('2026-12-16T13:00:00.000Z')), null, 'next fire too close');
  const daily = parseCron('0 6 * * *');
  assert.equal(catchUpRun(daily, 'UTC', at('2026-12-10T06:00:00.000Z'), at('2026-12-16T05:40:00.000Z'), at('2026-12-16T06:00:00.000Z')), null, 'next fire too close');
  assert.equal(catchUpRun(daily, 'UTC', at('2026-12-10T06:00:00.000Z'), at('2026-12-16T05:00:00.000Z'), at('2026-12-16T06:00:00.000Z')), at('2026-12-15T06:00:00.000Z'), 'an hour of lead is enough');
  assert.equal(catchUpRun(daily, 'UTC', at('2026-12-10T06:00:00.000Z'), at('2026-12-16T07:00:00.000Z'), at('2026-12-17T06:00:00.000Z')), at('2026-12-16T06:00:00.000Z'));
  assert.equal(catchUpRun(parseCron('0 6 1 1 *'), 'UTC', at('2025-01-01T06:00:00.000Z'), at('2026-12-16T07:00:00.000Z'), null), null, 'older than 24 h');
});

test('agent-created routines cannot fire more often than every 10 minutes', () => {
  const from = at('2026-12-16T00:00:00.000Z');
  assert.equal(agentRoutineAllowed(parseCron('*/10 * * * *'), 'UTC', from), true);
  assert.equal(agentRoutineAllowed(parseCron('*/5 * * * *'), 'UTC', from), false);
  assert.equal(agentRoutineAllowed(parseCron('0,5 9 * * *'), 'UTC', from), false, 'a burst inside one hour also counts');
  assert.equal(agentRoutineAllowed(parseCron('0 9 * * 1-5'), 'America/Sao_Paulo', from), true);
});

test('quiet hours follow the routine time zone and may cross midnight', () => {
  const zone = 'America/Sao_Paulo';
  const quiet = { start: '22:00', end: '07:00' };
  assert.equal(isQuietAt(quiet, zone, at('2026-12-17T02:00:00.000Z')), true, '23:00 local');
  assert.equal(isQuietAt(quiet, zone, at('2026-12-16T09:59:00.000Z')), true, '06:59 local');
  assert.equal(isQuietAt(quiet, zone, at('2026-12-16T10:00:00.000Z')), false, '07:00 local');
  assert.equal(isQuietAt({ start: '12:00', end: '13:00' }, zone, at('2026-12-16T15:30:00.000Z')), true);
  assert.equal(isQuietAt({ start: '08:00', end: '08:00' }, zone, at('2026-12-16T11:00:00.000Z')), false);
  assert.equal(isQuietAt(null, zone, at('2026-12-16T02:00:00.000Z')), false);
  assert.throws(() => isQuietAt({ start: '24:00', end: '07:00' }, zone, 0));
});
