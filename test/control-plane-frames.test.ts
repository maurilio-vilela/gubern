import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  FrameError,
  MAX_BODY_BYTES,
  MAX_FRAMES_PER_BATCH,
  parseCompleteBody,
  parseEventsBody,
  parseHeartbeatBody,
} from '../src/control-plane-frames.js';

const REF = { workspace_id: 'gubern', task_id: 'task_0b6c3f9e-1111-4222-8333-944455556666', lease_id: randomUUID(), fence: 3 };

function code(fn: () => unknown): string {
  try { fn(); } catch (error) { if (error instanceof FrameError) return error.code; throw error; }
  return 'accepted';
}

test('heartbeat: closed key set and non-negative last_seq', () => {
  assert.equal(parseHeartbeatBody(JSON.stringify({ ...REF, last_seq: 4 })).last_seq, 4);
  for (const body of [
    { ...REF },
    { ...REF, last_seq: -1 },
    { ...REF, last_seq: 1, extra: true },
    { ...REF, fence: 0, last_seq: 1 },
    { ...REF, lease_id: 'x', last_seq: 1 },
    { ...REF, task_id: 'task_1', last_seq: 1 },
    [REF],
  ]) {
    assert.equal(code(() => parseHeartbeatBody(JSON.stringify(body))), 'malformed', JSON.stringify(body));
  }
  assert.equal(code(() => parseHeartbeatBody('{not json')), 'malformed');
});

test('events: batch and frame limits, unique seq, typed frames', () => {
  const ok = parseEventsBody(JSON.stringify({ ...REF, frames: [{ seq: 1, frame: { type: 'status' } }, { seq: 2, frame: { type: 'text_delta', text: 'hi' } }] }));
  assert.deepEqual(ok.frames.map((f) => f.seq), [1, 2]);
  const many = Array.from({ length: MAX_FRAMES_PER_BATCH + 1 }, (_, i) => ({ seq: i + 1, frame: { type: 'status' } }));
  assert.equal(code(() => parseEventsBody(JSON.stringify({ ...REF, frames: many }))), 'too_large');
  assert.equal(code(() => parseEventsBody(JSON.stringify({ ...REF, frames: [{ seq: 1, frame: { type: 'x', blob: 'y'.repeat(70_000) } }] }))), 'too_large');
  for (const frames of [
    [],
    [{ seq: 1, frame: { type: 'a' } }, { seq: 1, frame: { type: 'b' } }],
    [{ seq: 1, frame: { no_type: 1 } }],
    [{ seq: 1, frame: { type: 'a' }, extra: 1 }],
    [{ seq: 1.5, frame: { type: 'a' } }],
    'frames',
  ]) {
    assert.equal(code(() => parseEventsBody(JSON.stringify({ ...REF, frames }))), 'malformed', JSON.stringify(frames));
  }
});

test('the body size is checked before parsing', () => {
  const huge = '{"x":"' + 'a'.repeat(MAX_BODY_BYTES) + '"}';
  assert.equal(code(() => parseHeartbeatBody(huge)), 'too_large');
  assert.equal(code(() => parseEventsBody(Buffer.from(huge))), 'too_large');
});

test('complete: result frame and optional artifact manifest', () => {
  const body = parseCompleteBody(JSON.stringify({ ...REF, last_seq: 9, result: { type: 'result', status: 'succeeded' }, artifact: { bundle_sha256: 'c'.repeat(64), bundle_bytes: 1024 } }));
  assert.equal(body.artifact?.bundle_bytes, 1024);
  assert.equal(parseCompleteBody(JSON.stringify({ ...REF, last_seq: 0, result: { type: 'result' }, artifact: null })).artifact, null);
  for (const patch of [
    { result: { type: 'status' } },
    { artifact: { bundle_sha256: 'short', bundle_bytes: 1 } },
    { artifact: { bundle_sha256: 'c'.repeat(64), bundle_bytes: -1 } },
    { artifact: { bundle_sha256: 'c'.repeat(64), bundle_bytes: 1, path: '/etc/passwd' } },
  ]) {
    const value = { ...REF, last_seq: 1, result: { type: 'result' }, artifact: null, ...patch };
    assert.equal(code(() => parseCompleteBody(JSON.stringify(value))), 'malformed', JSON.stringify(patch));
  }
});
