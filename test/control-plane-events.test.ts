import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EventConflictError,
  EventJournal,
  StreamRelay,
  StreamSubscriber,
  lateEventsSummary,
  type StreamFrame,
} from '../src/control-plane-events.js';

const ev = (seq: number, text = `delta ${seq}`): StreamFrame => ({ seq, frame: { type: 'text_delta', text } });

async function withJournal(fn: (state: string, journal: EventJournal) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp-events-'));
  try { await fn(state, await EventJournal.open(state)); }
  finally { await rm(state, { recursive: true, force: true }); }
}

test('A6: each seq is recorded once; resent batches only add what is missing', () => withJournal(async (state, journal) => {
  const session = randomUUID();
  assert.deepEqual(await journal.append(session, [ev(1), ev(2), ev(3)]),
    { recorded_through: 3, appended: 3, duplicates: 0, beyond_gap: 0 });
  assert.deepEqual(await journal.append(session, [ev(2), ev(3), ev(4), ev(5)]),
    { recorded_through: 5, appended: 2, duplicates: 2, beyond_gap: 0 });
  assert.deepEqual((await journal.read(session, 3)).map((e) => e.seq), [4, 5]);
  const file = join(state, 'control-plane', 'events', `${session}.ndjson`);
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 5);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
}));

test('a gap stops the batch at the contiguous prefix', () => withJournal(async (_state, journal) => {
  const session = randomUUID();
  assert.deepEqual(await journal.append(session, [ev(1), ev(3), ev(4)]),
    { recorded_through: 1, appended: 1, duplicates: 0, beyond_gap: 2 });
  assert.equal((await journal.append(session, [ev(2), ev(3), ev(4)])).recorded_through, 4);
}));

test('the same seq with different content is a conflict and nothing is overwritten', () => withJournal(async (_state, journal) => {
  const session = randomUUID();
  await journal.append(session, [ev(1), ev(2)]);
  await assert.rejects(journal.append(session, [ev(2, 'tampered'), ev(3)]), (error) => error instanceof EventConflictError && error.seq === 2);
  assert.equal(await journal.recordedThrough(session), 2);
  assert.equal((await journal.read(session, 1))[0]!.frame.text, 'delta 2');
}));

test('concurrent appends for one session stay contiguous', () => withJournal(async (_state, journal) => {
  const session = randomUUID();
  await Promise.all([journal.append(session, [ev(1), ev(2)]), journal.append(session, [ev(1), ev(2), ev(3)]), journal.append(session, [ev(3), ev(4)])]);
  assert.equal(await journal.recordedThrough(session), 4);
}));

test('invalid frames and corrupted journals fail closed', () => withJournal(async (state, journal) => {
  const session = randomUUID();
  await assert.rejects(journal.append(session, [{ seq: 0, frame: { type: 'x' } }]));
  await assert.rejects(journal.append(session, [{ seq: 1, frame: { no_type: true } }]));
  await assert.rejects(journal.append(session, [{ seq: 1, frame: { type: 'x', blob: 'y'.repeat(70_000) } }]));
  await assert.rejects(journal.append('not-a-uuid', [ev(1)]));
  await journal.append(session, [ev(1), ev(2)]);
  const file = join(state, 'control-plane', 'events', `${session}.ndjson`);
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace('delta 2', 'delta X'));
  await assert.rejects(journal.read(session));
  await writeFile(file, text.slice(0, -5));
  await assert.rejects(journal.append(session, [ev(3)]));
}));

test('A8: late events become an audit summary (count and hash), independent of arrival order', () => {
  const a = lateEventsSummary([ev(2), ev(1)]);
  const b = lateEventsSummary([ev(1), ev(2)]);
  assert.deepEqual(a, b);
  assert.equal(a.count, 2);
  assert.notEqual(lateEventsSummary([ev(1, 'other'), ev(2)]).sha256, a.sha256);
});

test('resume within the ring replays; another epoch or a point outside the ring gets resync', () => {
  const relay = new StreamRelay(3);
  const session = randomUUID();
  assert.deepEqual(relay.resume(session, null, 0), { kind: 'events', epoch: relay.epoch, events: [] });
  for (let seq = 1; seq <= 5; seq += 1) relay.publish(session, ev(seq));
  const resumed = relay.resume(session, relay.epoch, 3);
  assert.equal(resumed.kind, 'events');
  assert.deepEqual(resumed.kind === 'events' && resumed.events.map((e) => e.seq), [4, 5]);
  assert.equal(relay.resume(session, relay.epoch, 2).kind, 'events', 'seq 3 is the ring start');
  assert.deepEqual(relay.resume(session, relay.epoch, 1), { kind: 'resync', epoch: relay.epoch, reason: 'out_of_ring' });
  assert.deepEqual(relay.resume(session, relay.epoch, 9), { kind: 'resync', epoch: relay.epoch, reason: 'out_of_ring' });
  assert.deepEqual(relay.resume(session, randomUUID(), 4), { kind: 'resync', epoch: relay.epoch, reason: 'epoch_changed' });
  assert.equal(new StreamRelay().resume(session, relay.epoch, 4).kind, 'resync', 'a restarted relay never pretends to resume');
  assert.throws(() => relay.publish(session, ev(7)), /fora de ordem/);
});

test('a subscriber respects the ack window', () => {
  const relay = new StreamRelay();
  const session = randomUUID();
  const subscriber = relay.subscribe(session, { window: 2, max_queued_events: 100, max_queued_bytes: 1_000_000 });
  for (let seq = 1; seq <= 5; seq += 1) relay.publish(session, ev(seq));
  const first = subscriber.take();
  assert.deepEqual(first.kind === 'events' && first.events.map((e) => e.seq), [1, 2]);
  assert.deepEqual(subscriber.take(), { kind: 'idle' }, 'window full until acked');
  subscriber.ack(1);
  const second = subscriber.take();
  assert.deepEqual(second.kind === 'events' && second.events.map((e) => e.seq), [3]);
  subscriber.ack(3);
  const third = subscriber.take();
  assert.deepEqual(third.kind === 'events' && third.events.map((e) => e.seq), [4, 5]);
});

test('queue overflow never drops silently: one resync, then the subscriber is closed', () => {
  const byCount = new StreamSubscriber({ window: 1, max_queued_events: 3, max_queued_bytes: 1_000_000 });
  for (let seq = 1; seq <= 4; seq += 1) byCount.offer(ev(seq));
  assert.deepEqual(byCount.take(), { kind: 'resync' });
  assert.deepEqual(byCount.take(), { kind: 'idle' });
  assert.equal(byCount.closed, true);

  const byBytes = new StreamSubscriber({ window: 10, max_queued_events: 100, max_queued_bytes: 200 });
  byBytes.offer(ev(1, 'x'.repeat(100)));
  byBytes.offer(ev(2, 'x'.repeat(100)));
  assert.deepEqual(byBytes.take(), { kind: 'resync' });
  assert.throws(() => new StreamSubscriber({ window: 0, max_queued_events: 1, max_queued_bytes: 1 }));
});
