import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ControlPlaneLeaseStore,
  DEFAULT_LEASE_TTL_MS,
  leaseTimings,
  workerSelfStopAt,
  type LeaseGrantInput,
  type LeaseRecord,
  type LeaseRef,
} from '../src/control-plane-leases.js';

const TASK = 'task_0b6c3f9e-1111-4222-8333-944455556666';
const START = Date.parse('2026-12-16T12:00:00.000Z');

function clock() {
  let now = START;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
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

async function withStore(fn: (state: string, store: ControlPlaneLeaseStore, time: ReturnType<typeof clock>) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp-leases-'));
  const time = clock();
  try { await fn(state, await ControlPlaneLeaseStore.open(state, { now: time.now }), time); }
  finally { await rm(state, { recursive: true, force: true }); }
}

async function granted(store: ControlPlaneLeaseStore, input = grantInput()): Promise<LeaseRecord> {
  const result = await store.grant(input);
  assert.equal(result.ok, true);
  return (result as { lease: LeaseRecord }).lease;
}

test('timings derive heartbeat and grace from the TTL; the worker stops one interval before the deadline', () => {
  assert.deepEqual(leaseTimings(30_000), { heartbeat_interval_ms: 10_000, grace_ms: 20_000 });
  assert.equal(workerSelfStopAt(1_000, { ttl_ms: 30_000, heartbeat_interval_ms: 10_000 }), 21_000);
});

test('A4: the fence grows strictly and is on disk before the lease is returned', () => withStore(async (state, store, time) => {
  const first = await granted(store);
  assert.equal(first.fence, 1);
  assert.equal(first.ttl_ms, DEFAULT_LEASE_TTL_MS);
  const onDisk = JSON.parse(await readFile(join(state, 'control-plane', 'leases', `gubern--${TASK}.json`), 'utf8'));
  assert.equal(onDisk.last_fence, 1);
  assert.equal((await stat(join(state, 'control-plane', 'leases', `gubern--${TASK}.json`))).mode & 0o777, 0o600);

  assert.deepEqual(await store.grant(grantInput()), { ok: false, reason: 'lease_active' });
  assert.equal((await store.complete(ref(first))).ok, true);
  const second = await granted(store, grantInput({ attempt_number: 2 }));
  assert.equal(second.fence, 2);

  const reopened = await ControlPlaneLeaseStore.open(state, { now: time.now });
  assert.deepEqual(await reopened.authorize(ref(first)), { ok: false, reason: 'fenced' });
  assert.equal((await reopened.authorize(ref(second))).ok, true);
}));

test('A4: every write with an old fence or another lease id is refused without effect', () => withStore(async (_state, store) => {
  const lease = await granted(store);
  for (const stale of [{ ...ref(lease), fence: 99 }, { ...ref(lease), lease_id: randomUUID() }]) {
    assert.deepEqual(await store.heartbeat(stale), { ok: false, reason: 'fenced' });
    assert.deepEqual(await store.authorize(stale), { ok: false, reason: 'fenced' });
    assert.deepEqual(await store.complete(stale), { ok: false, reason: 'fenced' });
  }
  assert.equal((await store.current('gubern', TASK))?.state, 'active');
  assert.deepEqual(await store.heartbeat({ ...ref(lease), task_id: 'task_bad' }), { ok: false, reason: 'invalid' });
}));

test('A5: renewal only before the deadline; expiry only after deadline plus grace', () => withStore(async (_state, store, time) => {
  const lease = await granted(store);
  time.advance(9_000);
  const renewed = await store.heartbeat(ref(lease));
  assert.equal(renewed.ok, true);
  assert.equal((renewed as { lease: LeaseRecord }).lease.deadline_ms, START + 9_000 + 30_000);

  time.advance(30_000);
  assert.deepEqual(await store.heartbeat(ref(lease)), { ok: false, reason: 'lease_lapsed' });
  assert.deepEqual(await store.expireDue(), [], 'still inside the grace period');
  assert.equal((await store.authorize(ref(lease))).ok, true, 'events produced before stopping are still accepted');

  time.advance(20_001);
  const expired = await store.expireDue();
  assert.equal(expired.length, 1);
  assert.equal(expired[0]!.state, 'expired');
  assert.equal(expired[0]!.ended_reason, 'lease_expired');
  assert.deepEqual(await store.authorize(ref(lease)), { ok: false, reason: 'fenced' });
  assert.deepEqual(await store.expireDue(), []);
}));

test('a grant after deadline plus grace expires the old lease and fences it', () => withStore(async (_state, store, time) => {
  const old = await granted(store);
  time.advance(30_000 + 20_001);
  const result = await store.grant(grantInput({ attempt_number: 2 }));
  assert.equal(result.ok, true);
  const { lease, expired_previous } = result as { lease: LeaseRecord; expired_previous: LeaseRecord };
  assert.equal(expired_previous.lease_id, old.lease_id);
  assert.equal(expired_previous.ended_reason, 'lease_expired');
  assert.equal(lease.fence, 2);
  assert.deepEqual(await store.complete(ref(old)), { ok: false, reason: 'fenced' });
}));

test('A7: a restart keeps persisted leases and adds one TTL once per boot', () => withStore(async (state, store, time) => {
  const lease = await granted(store);
  const reopened = await ControlPlaneLeaseStore.open(state, { now: time.now });
  const boot = randomUUID();
  assert.equal(await reopened.recoverAfterBoot(boot), 1);
  assert.equal(await reopened.recoverAfterBoot(boot), 0, 'idempotent for the same boot');
  const after = await reopened.current('gubern', TASK);
  assert.equal(after?.deadline_ms, lease.deadline_ms + lease.ttl_ms);
  assert.equal(after?.fence, lease.fence);
  time.advance(55_000);
  assert.deepEqual(await reopened.expireDue(), [], 'the extra TTL keeps it alive across the restart window');
  assert.equal(await reopened.recoverAfterBoot(randomUUID()), 1, 'a later boot extends again');
}));

test('cancellation is durable and travels with the lease', () => withStore(async (state, store, time) => {
  const lease = await granted(store);
  assert.equal((await store.requestCancel('gubern', TASK)).ok, true);
  const reopened = await ControlPlaneLeaseStore.open(state, { now: time.now });
  const beat = await reopened.heartbeat(ref(lease));
  assert.equal((beat as { lease: LeaseRecord }).lease.cancel_requested, true);
  assert.equal((await reopened.release(ref(lease))).ok, true);
  assert.deepEqual(await reopened.requestCancel('gubern', TASK), { ok: false, reason: 'not_found' });
}));

test('concurrent grants for one task yield exactly one lease', () => withStore(async (_state, store) => {
  const results = await Promise.all(Array.from({ length: 8 }, () => store.grant(grantInput())));
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.filter((r) => !r.ok && r.reason === 'lease_active').length, 7);
}));

test('invalid input and corrupted state fail closed', () => withStore(async (state, store, time) => {
  assert.deepEqual(await store.grant(grantInput({ ttl_ms: 500 })), { ok: false, reason: 'invalid' });
  assert.deepEqual(await store.grant(grantInput({ dispatch_id: 'nope' })), { ok: false, reason: 'invalid' });
  assert.deepEqual(await store.grant(grantInput({ workspace_id: 'Bad Space' })), { ok: false, reason: 'invalid' });
  const lease = await granted(store);
  const file = join(state, 'control-plane', 'leases', `gubern--${TASK}.json`);
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace(`"last_fence":${lease.fence}`, '"last_fence":7'));
  const reopened = await ControlPlaneLeaseStore.open(state, { now: time.now });
  await assert.rejects(reopened.authorize(ref(lease)));
  await assert.rejects(reopened.grant(grantInput()));
  assert.deepEqual((await readdir(join(state, 'control-plane', 'leases'))).filter((name) => name.endsWith('.tmp')), []);
}));
