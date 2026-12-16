import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseOwnerRuntimeProfiles, type OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { DurableOwnerQuotaGate, type QuotaRegistration } from '../src/durable-owner-quota.js';
import { readEventLedger } from '../src/event-ledger.js';

const PROFILE_ID = 'claude-owner-subscription';
const START = Date.parse('2026-12-16T06:00:00.000Z');

async function registrations(maxExecutions = 10): Promise<QuotaRegistration[]> {
  const profiles = parseOwnerRuntimeProfiles(parse(await readFile('config/owner-runtime-profiles.example.yaml', 'utf8')));
  const profile = profiles.find((p) => p.id === PROFILE_ID) as OwnerRuntimeProfile;
  return [{ profile, windows: [{ window_id: 'five-hours', window_ms: 5 * 60 * 60 * 1000, max_executions: maxExecutions }] }];
}

function clock() {
  let now = START;
  return { now: () => new Date(now), advance: (ms: number) => { now += ms; } };
}

async function withState(fn: (state: string, open: (max?: number) => Promise<DurableOwnerQuotaGate>, time: ReturnType<typeof clock>) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-durable-quota-'));
  const time = clock();
  const open = async (max = 10) => DurableOwnerQuotaGate.open(state, { registrations: await registrations(max), now: time.now });
  try { await fn(state, open, time); }
  finally { await rm(state, { recursive: true, force: true }); }
}

test('running executions and window counts survive a new process', () => withState(async (_state, open) => {
  const first = await open(2);
  assert.equal((await first.recordStart(PROFILE_ID, 'task-a', 'exec-1', false)).allowed, true);

  const second = await open(2);
  assert.equal((await second.canStart(PROFILE_ID, 'task-b', false)).reason, 'concurrency_limit');
  await second.recordFinish(PROFILE_ID, 'exec-1');
  assert.equal((await first.recordStart(PROFILE_ID, 'task-b', 'exec-2', false)).allowed, true, 'first process sees the finish');
  await first.recordFinish(PROFILE_ID, 'exec-2');

  const third = await open(2);
  const denied = await third.canStart(PROFILE_ID, 'task-c', false);
  assert.equal(denied.reason, 'window_ceiling');
  assert.equal(denied.retry_after, '2026-12-16T11:00:00.000Z');
  await assert.rejects(third.recordFinish(PROFILE_ID, 'exec-404'), /desconhecida/);
}));

test('two processes racing for the only slot: exactly one starts', () => withState(async (_state, open) => {
  const a = await open();
  const b = await open();
  const results = await Promise.all([
    a.recordStart(PROFILE_ID, 'task-a', 'exec-a', false),
    b.recordStart(PROFILE_ID, 'task-b', 'exec-b', false),
  ]);
  assert.equal(results.filter((r) => r.allowed).length, 1);
  assert.equal(results.find((r) => !r.allowed)?.reason, 'concurrency_limit');
  const fresh = await open();
  assert.equal(fresh.rejections.length, 1, 'the losing start is recorded but not applied');
  assert.match(fresh.rejections[0]!.reason, /^start_concurrency_limit$/);
}));

test('quota exhaustion pauses every process until the reset; invalid signals never reach the ledger', () => withState(async (state, open, time) => {
  const gate = await open();
  await gate.reportExhausted(PROFILE_ID, '2026-12-16T09:00:00.000Z', 'runtime');
  const other = await open();
  const paused = await other.canStart(PROFILE_ID, 'task-a', false);
  assert.equal(paused.reason, 'paused_quota_exhausted');
  assert.equal(paused.retry_after, '2026-12-16T09:00:00.000Z');

  const before = (await readEventLedger(state)).length;
  await assert.rejects(gate.reportExhausted(PROFILE_ID, '2026-12-16T05:00:00.000Z', 'runtime'), /resetAt/);
  await assert.rejects(gate.reportExhausted('unknown-profile', null, 'runtime'), /desconhecido/);
  assert.equal((await readEventLedger(state)).length, before);

  time.advance(3 * 60 * 60 * 1000);
  assert.equal((await (await open()).canStart(PROFILE_ID, 'task-a', false)).allowed, true);
}));

test('operator pause without reset holds across processes until resumed', () => withState(async (_state, open) => {
  const gate = await open();
  await gate.reportExhausted(PROFILE_ID, null, 'runtime');
  assert.equal((await (await open()).canStart(PROFILE_ID, 'task-a', false)).retry_after, null);
  await gate.resume(PROFILE_ID, 'owner-user');
  assert.equal((await (await open()).canStart(PROFILE_ID, 'task-a', false)).allowed, true);
  await gate.pause(PROFILE_ID, 'owner-user');
  assert.equal((await (await open()).canStart(PROFILE_ID, 'task-a', false)).reason, 'paused_by_operator');
}));

test('automatic turn caps persist and a human turn resets them', () => withState(async (_state, open) => {
  const gate = await open();
  for (let i = 1; i <= 6; i += 1) {
    assert.equal((await gate.recordStart(PROFILE_ID, 'task-a', `exec-${i}`, true)).allowed, true);
    await gate.recordFinish(PROFILE_ID, `exec-${i}`);
  }
  const other = await open();
  assert.equal((await other.canStart(PROFILE_ID, 'task-a', true)).reason, 'auto_turn_cap');
  await other.recordHumanTurn(PROFILE_ID, 'task-a', 'owner-user');
  assert.equal((await (await open()).canStart(PROFILE_ID, 'task-a', true)).allowed, true);
}));

test('a crashed execution is released only after the stale limit, and only once', () => withState(async (_state, open, time) => {
  const crashed = await open();
  await crashed.recordStart(PROFILE_ID, 'task-a', 'exec-crashed', false);
  const recovery = await open();
  assert.deepEqual(await recovery.recoverStale(60 * 60 * 1000, 'gubern-supervisor'), []);
  time.advance(60 * 60 * 1000);
  assert.deepEqual(await recovery.recoverStale(60 * 60 * 1000, 'gubern-supervisor'), ['exec-crashed']);
  assert.deepEqual(await recovery.recoverStale(60 * 60 * 1000, 'gubern-supervisor'), []);
  assert.equal((await recovery.canStart(PROFILE_ID, 'task-b', false)).allowed, true);
  await assert.rejects(crashed.recordFinish(PROFILE_ID, 'exec-crashed'), /desconhecida/, 'a late finish is refused');
  await assert.rejects(recovery.recoverStale(1_000, 'gubern-supervisor'), /inválida/);
}));
