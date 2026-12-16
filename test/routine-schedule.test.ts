import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTimeZone, nextRun, parseCron, runsBetween } from '../src/routine-schedule.js';

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const at = (value: string) => Date.parse(value);

test('strict 5-field cron: lists, ranges and steps parse; everything else is refused', () => {
  const s = parseCron('*/15 9-17 * * 1-5');
  assert.deepEqual([...s.minutes], [0, 15, 30, 45]);
  assert.deepEqual([...s.hours], [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual([...parseCron('5/20 0 1,15 * 7').minutes], [5, 25, 45]);
  assert.deepEqual([...parseCron('0 0 * * 7').days_of_week], [0], '7 is Sunday');
  for (const bad of ['* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8',
    '0 0 * JAN *', '0 0 L * *', '0 0 ? * *', '*/0 * * * *', '5-1 * * * *', '@daily', '']) {
    assert.throws(() => parseCron(bad), Error, bad);
  }
});

test('time zones must be IANA names', () => {
  for (const zone of ['America/Sao_Paulo', 'Europe/Lisbon', 'UTC', 'America/Argentina/Buenos_Aires']) assert.doesNotThrow(() => assertTimeZone(zone));
  for (const zone of ['BRT', 'GMT-3', '+03:00', 'Mars/Olympus', 'America/Nowhere', '']) assert.throws(() => assertTimeZone(zone), Error, zone);
});

test('next run follows the tenant wall clock, strictly after the given instant', () => {
  const weekdays9 = parseCron('0 9 * * 1-5');
  // 2026-12-16 is a Wednesday; 09:00 in São Paulo (UTC-3) is 12:00Z.
  assert.equal(iso(nextRun(weekdays9, 'America/Sao_Paulo', at('2026-12-16T11:59:00.000Z'))), '2026-12-16T12:00:00.000Z');
  assert.equal(iso(nextRun(weekdays9, 'America/Sao_Paulo', at('2026-12-16T12:00:00.000Z'))), '2026-12-17T12:00:00.000Z');
  assert.equal(iso(nextRun(weekdays9, 'America/Sao_Paulo', at('2026-12-18T12:00:30.000Z'))), '2026-12-21T12:00:00.000Z', 'skips the weekend');
  assert.equal(iso(nextRun(weekdays9, 'Asia/Tokyo', at('2026-12-16T00:00:00.000Z'))), '2026-12-17T00:00:00.000Z');
});

test('day of month and day of week both restricted combine with OR', () => {
  const s = parseCron('0 8 1 * 1');
  // From Tue 2026-12-01 08:00Z (UTC): next Monday is 12-07, before the 1st of January.
  assert.equal(iso(nextRun(s, 'UTC', at('2026-12-01T08:00:00.000Z'))), '2026-12-07T08:00:00.000Z');
  assert.equal(iso(nextRun(s, 'UTC', at('2026-12-28T08:00:00.000Z'))), '2027-01-01T08:00:00.000Z');
});

test('DST: a skipped wall time does not fire that day; a repeated one fires once', () => {
  const ny = 'America/New_York';
  // 2026-03-08: 02:00 EST jumps to 03:00 EDT, so 02:30 does not exist that day.
  assert.equal(iso(nextRun(parseCron('30 2 * * *'), ny, at('2026-03-08T00:00:00.000Z'))), '2026-03-09T06:30:00.000Z');
  // 2026-11-01: 02:00 EDT goes back to 01:00 EST, so 01:30 happens twice; only the first fires.
  const s = parseCron('30 1 * * *');
  assert.equal(iso(nextRun(s, ny, at('2026-11-01T04:00:00.000Z'))), '2026-11-01T05:30:00.000Z');
  assert.equal(iso(nextRun(s, ny, at('2026-11-01T05:30:00.000Z'))), '2026-11-02T06:30:00.000Z');
  assert.equal(runsBetween(parseCron('*/30 * * * *'), ny, at('2026-11-01T04:00:00.000Z'), at('2026-11-01T08:00:00.000Z')).length, 6,
    'every-30-minutes still fires through the repeated hour without duplicates of a wall time');
});

test('an impossible schedule yields null instead of spinning', () => {
  assert.equal(nextRun(parseCron('0 0 31 2 *'), 'UTC', at('2026-12-16T00:00:00.000Z')), null);
  assert.equal(iso(nextRun(parseCron('0 0 29 2 *'), 'UTC', at('2027-03-01T00:00:00.000Z'))), '2028-02-29T00:00:00.000Z');
});
