import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ControlPlaneLeaseStore,
  MAX_LEASE_TTL_MS,
  MIN_LEASE_TTL_MS,
  type LeaseGrantInput,
  type LeaseRecord,
  type LeaseRef,
} from '../src/control-plane-leases.js';
import {
  EventConflictError,
  EventJournal,
  MAX_FRAME_BYTES,
  StreamRelay,
  StreamSubscriber,
  lateEventsSummary,
  type StreamFrame,
} from '../src/control-plane-events.js';
import {
  FrameError,
  MAX_BODY_BYTES,
  MAX_FRAMES_PER_BATCH,
  parseCompleteBody,
  parseEventsBody,
  parseHeartbeatBody,
} from '../src/control-plane-frames.js';

/**
 * C6-22 (GUB-016 Fatia 2a, Bloco B): vetores além das suítes nominais de
 * leases/events/frames — bordas exatas de tempo/TTL/tamanho, concorrência entre
 * instâncias, journal truncado/replayado e frames malformados/excessivos.
 * Bloco B = SOMENTE TESTES: nenhum vetor demonstrou concessão indevida de fence
 * novo a partir de entrada remota; as anomalias de superfície direta (erros crus,
 * coerções e forjas de estado persistido aceitas) estão marcadas [ABERTA] para
 * decisão humana, sem tocar `src/`.
 */

const TASK = 'task_0b6c3f9e-1111-4222-8333-944455556666';
const START = Date.parse('2026-12-16T12:00:00.000Z');
const ev = (seq: number, text = `delta ${seq}`): StreamFrame => ({ seq, frame: { type: 'text_delta', text } });

function clock(start = START) {
  let now = start;
  return { now: () => now, set: (v: number) => { now = v; }, advance: (ms: number) => { now += ms; } };
}

function grantInput(overrides: Partial<LeaseGrantInput> = {}): LeaseGrantInput {
  return {
    workspace_id: 'gubern',
    task_id: TASK,
    worker_id: 'firmvs-owner',
    session_id: randomUUID(),
    dispatch_id: 'a'.repeat(64),
    attempt_number: 1,
    effect_scope: 'b'.repeat(64),
    ...overrides,
  };
}

function ref(lease: LeaseRecord): LeaseRef {
  return { workspace_id: lease.workspace_id, task_id: lease.task_id, lease_id: lease.lease_id, fence: lease.fence };
}

async function withStore<T>(
  fn: (state: string, store: ControlPlaneLeaseStore, time: ReturnType<typeof clock>) => Promise<T>,
): Promise<T> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp22-leases-'));
  const time = clock();
  try {
    return await fn(state, await ControlPlaneLeaseStore.open(state, { now: time.now }), time);
  } finally {
    await rm(state, { recursive: true, force: true });
  }
}

async function granted(store: ControlPlaneLeaseStore, input = grantInput()): Promise<LeaseRecord> {
  const result = await store.grant(input);
  assert.equal(result.ok, true);
  return (result as { lease: LeaseRecord }).lease;
}

async function withJournal<T>(fn: (state: string, journal: EventJournal) => Promise<T>): Promise<T> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp22-events-'));
  try {
    return await fn(state, await EventJournal.open(state));
  } finally {
    await rm(state, { recursive: true, force: true });
  }
}

function frameSized(bytes: number): StreamFrame['frame'] {
  const base = JSON.stringify({ type: 'x', pad: '' });
  return { type: 'x', pad: 'y'.repeat(bytes - Buffer.byteLength(base)) };
}

const REF_BODY = { workspace_id: 'gubern', task_id: TASK, lease_id: randomUUID(), fence: 3 };

function frameCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof FrameError) return error.code;
    throw error;
  }
  return 'accepted';
}

test('C6-22 leases: exact deadline/grace/TTL boundaries are pinned', () => withStore(async (_s, store, time) => {
  const lease = await granted(store);
  time.set(lease.deadline_ms - 1);
  assert.equal((await store.heartbeat(ref(lease))).ok, true, '1 ms before the deadline renews');
  // heartbeat moved the deadline; use a fresh lease for the exact edges
  assert.equal((await store.complete(ref(lease))).ok, true);
  const lease2 = await granted(store, grantInput({ attempt_number: 2 }));
  time.set(lease2.deadline_ms);
  assert.deepEqual(await store.heartbeat(ref(lease2)), { ok: false, reason: 'lease_lapsed' },
    'at exactly the deadline renewal is already refused');
  assert.equal((await store.authorize(ref(lease2))).ok, true, 'authorize does not consult the clock');
  time.set(lease2.deadline_ms + lease2.grace_ms);
  assert.deepEqual(await store.expireDue(), [], 'at exactly deadline+grace nothing expires yet');
  assert.deepEqual(await store.grant(grantInput({ attempt_number: 3 })), { ok: false, reason: 'lease_active' });
  time.advance(1);
  const renewed = await store.grant(grantInput({ attempt_number: 3 }));
  assert.equal(renewed.ok, true, 'deadline+grace+1 ms frees the task');
  assert.equal(renewed.ok && renewed.lease.fence, 3);
  assert.equal(renewed.ok && renewed.expired_previous?.state, 'expired');
}));

test('C6-22 leases: TTL edge values (MIN/MAX exact accepted; below/above/fraction/string/NaN invalid)', async () => {
  for (const ttl_ms of [MIN_LEASE_TTL_MS, MAX_LEASE_TTL_MS]) {
    await withStore(async (_s, store) => {
      assert.equal((await store.grant(grantInput({ ttl_ms }))).ok, true, `ttl ${ttl_ms}`);
    });
  }
  await withStore(async (_s, store) => {
    for (const ttl_ms of [MIN_LEASE_TTL_MS - 1, MAX_LEASE_TTL_MS + 1, 3000.5, '30000', Number.NaN] as unknown[]) {
      assert.deepEqual(
        await store.grant(grantInput({ ttl_ms: ttl_ms as number })),
        { ok: false, reason: 'invalid' },
        `ttl ${String(ttl_ms)}`,
      );
    }
  });
});

test('C6-22 leases: authorize ignores the clock until a transition runs; heartbeat lapses', () => withStore(async (_s, store, time) => {
  const lease = await granted(store);
  time.advance(10 * 86_400_000);
  assert.equal((await store.authorize(ref(lease))).ok, true,
    'state is still active: authorize has no clock check of its own');
  assert.deepEqual(await store.heartbeat(ref(lease)), { ok: false, reason: 'lease_lapsed' });
  assert.equal((await store.expireDue()).length, 1);
  assert.deepEqual(await store.authorize(ref(lease)), { ok: false, reason: 'fenced' });
}));

test('C6-22 leases [ABERTA]: concurrent grants across two instances both succeed with fence 1', () => withStore(async (state, storeA, time) => {
  const storeB = await ControlPlaneLeaseStore.open(state, { now: time.now });
  const results = await Promise.all([storeA.grant(grantInput()), storeB.grant(grantInput())]);
  // ANOMALIA [ABERTA] (Bloco B, sem correção em src/): a fila de serialização é por
  // instância; duas instâncias leem o mesmo vazio e ambas concedem fence=1. O disco
  // fica coerente (last_fence == current.fence) e só um lease_id autoriza depois.
  assert.deepEqual(results.map((r) => r.ok), [true, true]);
  assert.deepEqual(
    results.map((r) => (r.ok ? r.lease.fence : r.reason)),
    [1, 1],
    'fence regression: the same fence is handed to two different leases',
  );
  const file = JSON.parse(await readFile(join(state, 'control-plane', 'leases', `gubern--${TASK}.json`), 'utf8'));
  assert.equal(file.current.fence, file.last_fence);
  const leases = results.flatMap((r) => (r.ok ? [r.lease] : []));
  const authorized = [];
  for (const lease of leases) authorized.push((await storeA.authorize(ref(lease))).ok);
  assert.deepEqual(authorized.sort(), [false, true], 'exactly one of the two live-looking leases authorizes');
}));

test('C6-22 leases [ABERTA]: forged persisted inconsistencies are accepted by the reloader', async () => {
  const cases: ReadonlyArray<readonly [string, (current: Record<string, unknown>, file: Record<string, unknown>) => void]> = [
    ['active state with completed ended_reason/ended_at', (c) => {
      c.ended_reason = 'completed'; c.ended_at = '2026-12-16T12:00:00.000Z';
    }],
    ['ttl/deadline far beyond MAX_LEASE_TTL_MS with heartbeat 1', (c) => {
      c.ttl_ms = 999_999_999; c.deadline_ms = START + 999_999_999; c.heartbeat_interval_ms = 1; c.grace_ms = 1;
    }],
    ['granted_at not a date (only typeof string is checked)', (c) => { c.granted_at = 'not-a-date'; }],
    ['extra top-level key in the lease file', (_c, f) => { f.extra = 'x'; }],
  ];
  for (const [name, mutate] of cases) {
    await withStore(async (state, store, time) => {
      const lease = await granted(store);
      const file = join(state, 'control-plane', 'leases', `gubern--${TASK}.json`);
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
      mutate(parsed.current as Record<string, unknown>, parsed);
      await writeFile(file, JSON.stringify(parsed) + '\n');
      const reopened = await ControlPlaneLeaseStore.open(state, { now: time.now });
      assert.equal((await reopened.authorize(ref(lease))).ok, true, name);
    });
  }
});

test('C6-22 leases: forged persisted structural breaks still reject with the stable PT error', async () => {
  const cases: ReadonlyArray<readonly [string, (current: Record<string, unknown>, file: Record<string, unknown>) => void]> = [
    ['last_fence below current fence', (_c, f) => { f.last_fence = 0; }],
    ['schema_version 2', (_c, f) => { f.schema_version = 2; }],
    ['deadline_ms as string', (c) => { c.deadline_ms = String(c.deadline_ms); }],
  ];
  for (const [name, mutate] of cases) {
    await withStore(async (state, store, time) => {
      const lease = await granted(store);
      const file = join(state, 'control-plane', 'leases', `gubern--${TASK}.json`);
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
      mutate(parsed.current as Record<string, unknown>, parsed);
      await writeFile(file, JSON.stringify(parsed) + '\n');
      const reopened = await ControlPlaneLeaseStore.open(state, { now: time.now });
      await assert.rejects(reopened.authorize(ref(lease)), /Registro de lease inválido\./, name);
    });
  }
});

test('C6-22 leases [ABERTA]: undefined worker/workspace ids pass grant validation and poison the file', async () => {
  await withStore(async (state, store) => {
    const input = grantInput();
    (input as { worker_id: unknown }).worker_id = undefined;
    const result = await store.grant(input);
    assert.equal(result.ok, true, 'ID.test coerces undefined to the string "undefined", which matches');
    const files = (await readdir(join(state, 'control-plane', 'leases'))).filter((n) => n.endsWith('.json'));
    const parsed = JSON.parse(await readFile(join(state, 'control-plane', 'leases', files[0]!), 'utf8'));
    assert.equal('worker_id' in parsed.current, false, 'undefined field is dropped from the persisted JSON');
    await assert.rejects(store.current('gubern', TASK), /Registro de lease inválido\./,
      'every later read of the poisoned file fails closed');
  });
  await withStore(async (state, store) => {
    const input = grantInput();
    (input as { workspace_id: unknown }).workspace_id = undefined;
    const result = await store.grant(input);
    assert.equal(result.ok, true);
    const names = await readdir(join(state, 'control-plane', 'leases'));
    assert.ok(names.some((n) => n.startsWith('undefined--')), `file named after the coerced id: ${names.join(',')}`);
    await assert.rejects(store.current('undefined', TASK), /Registro de lease inválido\./);
  });
});

test('C6-22 leases: direct-surface refs — raw TypeErrors [ABERTA], coercions deny, stable PT where guarded', () => withStore(async (_s, store) => {
  const lease = await granted(store);
  // [ABERTA] validRef/grant dereference arguments before any type guard.
  assert.throws(() => store.heartbeat(null as unknown as LeaseRef), TypeError);
  await assert.rejects(store.authorize(null as unknown as LeaseRef), TypeError);
  assert.throws(() => store.grant(null as unknown as LeaseGrantInput), TypeError);
  // Coercions fail closed, but with coercion-shaped reasons (null -> "null" is a valid ID).
  assert.equal(await store.current(null as unknown as string, TASK), null);
  assert.deepEqual(await store.requestCancel(null as unknown as string, TASK), { ok: false, reason: 'not_found' });
  assert.deepEqual(
    await store.authorize({ workspace_id: 123 as unknown as string, task_id: TASK, lease_id: lease.lease_id, fence: 1 }),
    { ok: false, reason: 'not_found' },
  );
  assert.deepEqual(
    await store.authorize({ ...ref(lease), fence: '1' as unknown as number }),
    { ok: false, reason: 'invalid' },
  );
  assert.deepEqual(
    await store.authorize({ ...ref(lease), lease_id: { toString: () => lease.lease_id } as unknown as string }),
    { ok: false, reason: 'fenced' },
    'RegExp.test coerces the object, but lease_id identity still compares as object !== string',
  );
  await assert.rejects(store.recoverAfterBoot(123 as unknown as string), /Boot ID inválido\./);
}));

test('C6-22 leases: recoverAfterBoot does not extend a completed lease', () => withStore(async (_s, store) => {
  const lease = await granted(store);
  assert.equal((await store.complete(ref(lease))).ok, true);
  assert.equal(await store.recoverAfterBoot(randomUUID()), 0);
  assert.equal((await store.current('gubern', TASK))?.deadline_ms, lease.deadline_ms);
}));

test('C6-22 journal: unordered batches, in-batch duplicates and the exact frame-size edge', () => withJournal(async (_s, journal) => {
  const session = randomUUID();
  assert.deepEqual(await journal.append(session, [ev(3), ev(1), ev(2)]),
    { recorded_through: 3, appended: 3, duplicates: 0, beyond_gap: 0 }, 'batch is sorted before applying');
  assert.deepEqual(await journal.append(session, [ev(4), ev(4)]),
    { recorded_through: 4, appended: 1, duplicates: 1, beyond_gap: 0 });
  assert.equal((await journal.append(session, [{ seq: 5, frame: frameSized(MAX_FRAME_BYTES) }])).recorded_through, 5,
    'a frame of exactly MAX_FRAME_BYTES is accepted');
  await assert.rejects(
    journal.append(session, [{ seq: 6, frame: frameSized(MAX_FRAME_BYTES + 1) }]),
    /Frame inválido\./,
  );
  await assert.rejects(
    journal.append(session, [ev(6, 'first'), ev(6, 'second')]),
    (error: unknown) => error instanceof EventConflictError && error.seq === 6,
    'same seq with different content inside one batch conflicts',
  );
  assert.equal(await journal.recordedThrough(session), 5, 'conflicting batch wrote nothing');
}));

test('C6-22 journal [ABERTA]: sparse/null/circular direct inputs escape as raw TypeError', () => withJournal(async (_s, journal) => {
  const session = randomUUID();
  await journal.append(session, [ev(1), ev(2), ev(3)]);
  assert.throws(() => journal.append(session, [ev(4), , ev(5)] as StreamFrame[]), TypeError);
  assert.throws(() => journal.append(session, null as unknown as StreamFrame[]), TypeError);
  assert.throws(() => journal.append(session, [null] as unknown as StreamFrame[]), TypeError);
  const circular: Record<string, unknown> = { type: 'x' };
  circular.self = circular;
  assert.throws(() => journal.append(session, [{ seq: 4, frame: circular }]), TypeError);
  assert.throws(() => lateEventsSummary([ev(1), , ev(2)] as StreamFrame[]), TypeError);
  assert.throws(() => lateEventsSummary([null] as unknown as StreamFrame[]), TypeError);
  assert.throws(() => new StreamSubscriber(null as unknown as ConstructorParameters<typeof StreamSubscriber>[0]), TypeError);
  assert.equal(await journal.recordedThrough(session), 3, 'nothing was appended by the raw escapes');
}));

test('C6-22 journal [ABERTA]: read limits follow raw slice semantics (negative limit returns all but the tail)', () => withJournal(async (_s, journal) => {
  const session = randomUUID();
  await journal.append(session, [ev(1), ev(2), ev(3)]);
  assert.deepEqual((await journal.read(session, 0, -1)).map((e) => e.seq), [1, 2],
    'limit -1 => slice(0, -1): everything but the last event (anomaly pinned)');
  assert.deepEqual(await journal.read(session, 0, 0), []);
  assert.deepEqual((await journal.read(session, 0, 1.5)).map((e) => e.seq), [1],
    'fractional limit is truncated by slice');
  assert.deepEqual(await journal.read(session, 999), [], 'afterSeq beyond the journal reads empty');
  await assert.rejects(journal.read(session, 1.5), /Leitura inválida\./);
}));

test('C6-22 journal: boundary truncation, blank-line tolerance and a forged seq gap', () => withJournal(async (state, journal) => {
  const session = randomUUID();
  await journal.append(session, [ev(1), ev(2), ev(3)]);
  const file = join(state, 'control-plane', 'events', `${session}.ndjson`);
  const original = await readFile(file, 'utf8');
  // Truncated exactly at a line boundary: indistinguishable from a shorter journal.
  // The lost seq can be re-recorded with different content ([ABERTA] observation:
  // lines are hash-checked per frame, but there is no tail anchor).
  const prefix = original.trim().split('\n').slice(0, 2).join('\n') + '\n';
  await writeFile(file, prefix);
  assert.equal(await journal.recordedThrough(session), 2);
  assert.equal((await journal.append(session, [ev(3, 'REPLACED')])).recorded_through, 3);
  assert.deepEqual((await journal.read(session)).map((e) => e.frame.text), ['delta 1', 'delta 2', 'REPLACED']);
  // A blank line in the middle is filtered out on load (laxness pinned).
  const current = await readFile(file, 'utf8');
  await writeFile(file, current.replace('\n', '\n\n'));
  assert.deepEqual((await journal.read(session)).map((e) => e.seq), [1, 2, 3], 'blank line tolerated');
  // A forged line whose seq jumps (frame hash still valid for its frame) is corruption.
  const forged = original.trim().split('\n');
  forged[2] = forged[2]!.replace('"seq":3', '"seq":9');
  await writeFile(file, forged.join('\n') + '\n');
  await assert.rejects(journal.read(session), /Journal de eventos corrompido\./);
}));

test('C6-22 relay/subscriber: first published seq is arbitrary; exact queued-bytes edge; stable ctor errors', () => {
  const relay = new StreamRelay(3);
  const session = randomUUID();
  relay.publish(session, ev(5));
  const resumed = relay.resume(session, relay.epoch, 4);
  assert.equal(resumed.kind, 'events');
  assert.deepEqual(resumed.kind === 'events' && resumed.events.map((e) => e.seq), [5],
    'the first published seq anchors the ring wherever it starts');
  assert.deepEqual(relay.resume(session, undefined as unknown as string, 5),
    { kind: 'resync', epoch: relay.epoch, reason: 'epoch_changed' });
  assert.equal(relay.resume(session, relay.epoch, -1).kind, 'resync');

  const exact = new StreamSubscriber({ window: 10, max_queued_events: 100, max_queued_bytes: MAX_FRAME_BYTES });
  exact.offer({ seq: 1, frame: frameSized(MAX_FRAME_BYTES) });
  assert.equal(exact.take().kind, 'events', 'queued bytes exactly at the cap are accepted');
  const over = new StreamSubscriber({ window: 10, max_queued_events: 100, max_queued_bytes: MAX_FRAME_BYTES });
  over.offer({ seq: 1, frame: frameSized(MAX_FRAME_BYTES + 1) });
  assert.deepEqual(over.take(), { kind: 'resync' });
  assert.equal(over.closed, true);

  assert.throws(() => new StreamSubscriber({ window: Number.NaN, max_queued_events: 1, max_queued_bytes: 1 }),
    /Limites de assinante inválidos\./);
  assert.throws(() => new StreamRelay(0), /Tamanho de anel inválido\./);
  assert.throws(() => new StreamRelay(2.5), /Tamanho de anel inválido\./);
});

test('C6-22 frames: exact body/frame/batch boundaries measured in bytes', () => {
  const heartbeat = JSON.stringify({ ...REF_BODY, last_seq: 0 });
  const padded = heartbeat + ' '.repeat(MAX_BODY_BYTES - Buffer.byteLength(heartbeat));
  assert.equal(frameCode(() => parseHeartbeatBody(padded)), 'accepted', 'body of exactly MAX_BODY_BYTES');
  assert.equal(frameCode(() => parseHeartbeatBody(padded + ' ')), 'too_large', 'MAX_BODY_BYTES + 1');
  const unicode = '{"x":"' + 'é'.repeat(MAX_BODY_BYTES) + '"}';
  assert.ok(unicode.length < Buffer.byteLength(unicode));
  assert.equal(frameCode(() => parseHeartbeatBody(unicode)), 'too_large',
    'the cap is byte length, checked before parsing (2-byte chars)');
  assert.equal(frameCode(() => parseEventsBody(JSON.stringify({
    ...REF_BODY,
    frames: [{ seq: 1, frame: frameSized(MAX_FRAME_BYTES) }],
  }))), 'accepted', 'frame of exactly MAX_FRAME_BYTES');
  assert.equal(frameCode(() => parseEventsBody(JSON.stringify({
    ...REF_BODY,
    frames: [{ seq: 1, frame: frameSized(MAX_FRAME_BYTES + 1) }],
  }))), 'too_large');
  const batch = Array.from({ length: MAX_FRAMES_PER_BATCH }, (_, i) => ({ seq: i + 1, frame: { type: 's' } }));
  assert.equal(frameCode(() => parseEventsBody(JSON.stringify({ ...REF_BODY, frames: batch }))), 'accepted',
    'exactly MAX_FRAMES_PER_BATCH frames');
});

test('C6-22 frames: coercions and shapes — 1.0 accepted, 2^53/strings refused, empty type and duplicate keys pinned', () => {
  assert.equal(parseHeartbeatBody(JSON.stringify({ ...REF_BODY, fence: 1.0, last_seq: 0 })).fence, 1);
  assert.equal(frameCode(() => parseHeartbeatBody(JSON.stringify({ ...REF_BODY, fence: 9007199254740992, last_seq: 0 }))), 'malformed');
  assert.equal(frameCode(() => parseHeartbeatBody(JSON.stringify({ ...REF_BODY, fence: '3', last_seq: 0 }))), 'malformed');
  assert.equal(frameCode(() => parseHeartbeatBody(JSON.stringify({ ...REF_BODY, workspace_id: 123, last_seq: 0 }))), 'malformed');
  assert.equal(frameCode(() => parseHeartbeatBody(JSON.stringify({ ...REF_BODY, lease_id: REF_BODY.lease_id.toUpperCase(), last_seq: 0 }))), 'malformed');
  assert.equal(
    frameCode(() => parseHeartbeatBody(JSON.stringify({ ...REF_BODY, workspace_id: 'undefined', last_seq: 0 }))),
    'accepted',
    '"undefined" as an actual JSON string is a syntactically valid workspace id',
  );
  const duplicated = `{"workspace_id":"gubern","task_id":"${TASK}","lease_id":"${REF_BODY.lease_id}","fence":1,"fence":9,"last_seq":0}`;
  assert.equal(parseHeartbeatBody(duplicated).fence, 9, 'JSON.parse last-wins for duplicate keys (pinned)');
  assert.equal(frameCode(() => parseEventsBody(JSON.stringify({ ...REF_BODY, frames: [{ seq: 1, frame: { type: '' } }] }))), 'accepted',
    'empty frame type string is accepted (only typeof is checked)');
  assert.equal(frameCode(() => parseCompleteBody(JSON.stringify({ ...REF_BODY, last_seq: 1, result: [], artifact: null }))), 'malformed');
  assert.equal(frameCode(() => parseCompleteBody(JSON.stringify({
    ...REF_BODY, last_seq: 1, result: { type: 'result' },
    artifact: { bundle_sha256: 'c'.repeat(64), bundle_bytes: 1.5 },
  }))), 'malformed');
  assert.equal(frameCode(() => parseCompleteBody(JSON.stringify({
    ...REF_BODY, last_seq: 1, result: { type: 'result' },
    artifact: { bundle_sha256: 'c'.repeat(64), bundle_bytes: 0 },
  }))), 'accepted', 'bundle_bytes 0 is accepted');
});

test('C6-22 frames [ABERTA]: null/undefined bodies and deep nesting escape FrameError as raw errors; __proto__ never pollutes', () => {
  assert.throws(() => parseHeartbeatBody(null as unknown as string), TypeError);
  assert.throws(() => parseHeartbeatBody(undefined as unknown as string), TypeError);
  assert.equal(frameCode(() => parseHeartbeatBody(42 as unknown as string)), 'malformed');
  assert.equal(frameCode(() => parseHeartbeatBody({} as unknown as string)), 'malformed');
  assert.equal(frameCode(() => parseHeartbeatBody(new Uint8Array([123, 125]) as unknown as Buffer)), 'malformed');
  // Deep nesting: JSON.parse may succeed while the later JSON.stringify of the frame
  // overflows the stack (RangeError) — either way it must never be accepted.
  const deep = '{"workspace_id":"gubern","task_id":"' + TASK + '","lease_id":"' + REF_BODY.lease_id
    + '","fence":1,"frames":[{"seq":1,"frame":{"type":"x","n":' + '['.repeat(100_000) + ']'.repeat(100_000) + '}}]}';
  assert.throws(() => parseEventsBody(deep));
  // Wire-level __proto__ keys: refused at the top level (closed key set)…
  assert.equal(frameCode(() => parseHeartbeatBody(
    `{"workspace_id":"gubern","task_id":"${TASK}","lease_id":"${REF_BODY.lease_id}","fence":3,"last_seq":0,"__proto__":{"polluted":1}}`,
  )), 'malformed');
  // …accepted inside a frame (frame content is opaque), with no prototype pollution.
  assert.equal(frameCode(() => parseEventsBody(
    `{"workspace_id":"gubern","task_id":"${TASK}","lease_id":"${REF_BODY.lease_id}","fence":3,"frames":[{"seq":1,"frame":{"type":"x","__proto__":{"polluted":2}}}]}`,
  )), 'accepted');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
