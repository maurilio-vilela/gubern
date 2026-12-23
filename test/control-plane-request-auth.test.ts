import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';
import { MAX_BODY_BYTES } from '../src/control-plane-frames.js';
import {
  DEFAULT_WORKER_REQUEST_WINDOW_MS,
  WORKER_REQUEST_SIGNATURE_CONTEXT,
  WorkerRequestAuthenticator,
  parseWorkerRequestHeaders,
  signWorkerRequest,
  toWorkerRequestHeaders,
  workerRequestSigningMessage,
} from '../src/control-plane-request-auth.js';
import { WorkerRegistry, signWorkerKeyRotation } from '../src/control-plane-worker-registry.js';

const approver = generateKeyPairSync('ed25519');
const approverSpki = approver.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function makeApproverRegistry() {
  return parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-user',
      key_id: 'owner-key-1',
      public_key_spki_base64: approverSpki,
      revoked_at: null,
    }],
  });
}

async function setupEnrolledWorker(dir: string, nowMs: number) {
  const now = () => new Date(nowMs);
  const registry = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
  const workerKeys = generateKeyPairSync('ed25519');
  const spki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const invite: WorkerEnrollmentInvite = {
    version: 1,
    worker_id: 'worker-auth-1',
    authority_domain: 'gubern_owner',
    allowed_workspaces: ['ws-alpha'],
    allowed_runtime_profiles: ['claude-owner-subscription'],
    max_concurrent_leases: 2,
    issued_at: new Date(nowMs - 60_000).toISOString(),
    expires_at: new Date(nowMs + 600_000).toISOString(),
    nonce: 'enroll-nonce-auth-0001',
    approved_by: 'owner-user',
  };
  const signed_invite = signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey);
  const proof_signature = signWorkerKeyProof('worker-auth-1', 'wk-1', invite.nonce, workerKeys.privateKey);
  const enrolled = await registry.enroll({
    signed_invite,
    worker_key_id: 'wk-1',
    public_key_spki_base64: spki,
    proof_signature,
  });
  assert.equal(enrolled.ok, true);
  return { registry, workerKeys };
}

async function withTempState(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-worker-auth-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('canonical signing message matches docs/55 §5 and valid signed GET/POST requests verify', async () => {
  await withTempState(async (dir) => {
    const baseMs = Date.parse('2026-12-22T12:00:00.000Z');
    const { registry, workerKeys } = await setupEnrolledWorker(dir, baseMs);
    const auth = new WorkerRequestAuthenticator(registry, { now: () => new Date(baseMs) });

    const body = Buffer.from('{"hello":"world"}', 'utf8');
    const expectedHash = createHash('sha256').update(body).digest('hex');
    const ts = new Date(baseMs).toISOString();
    const canonical = workerRequestSigningMessage({
      method: 'POST',
      path: '/v1/leases:acquire',
      body_sha256: expectedHash,
      worker_id: 'worker-auth-1',
      key_id: 'wk-1',
      timestamp: ts,
      nonce: 'req-nonce-00000001',
    }).toString('utf8');
    assert.equal(
      canonical,
      `${WORKER_REQUEST_SIGNATURE_CONTEXT}\nPOST\n/v1/leases:acquire\n${expectedHash}\nworker-auth-1\nwk-1\n${ts}\nreq-nonce-00000001`,
    );

    const signedPost = signWorkerRequest({
      method: 'POST',
      path: '/v1/leases:acquire',
      body,
      worker_id: 'worker-auth-1',
      key_id: 'wk-1',
      timestamp: ts,
      nonce: 'req-nonce-00000001',
    }, workerKeys.privateKey);
    const postRes = auth.verify({
      method: 'POST',
      path: '/v1/leases:acquire',
      body,
      ...signedPost,
    });
    assert.equal(postRes.ok, true);
    assert.equal(postRes.reason, 'valid');
    assert.equal(postRes.worker.worker_id, 'worker-auth-1');
    assert.equal(postRes.body_sha256, expectedHash);

    // GET with empty body verifies cleanly.
    const signedGet = signWorkerRequest({
      method: 'GET',
      path: '/v1/leases/11111111-1111-4111-8111-111111111111',
      body: Buffer.alloc(0),
      worker_id: 'worker-auth-1',
      key_id: 'wk-1',
      timestamp: ts,
      nonce: 'req-nonce-00000002',
    }, workerKeys.privateKey);
    const getRes = auth.verify({
      method: 'GET',
      path: '/v1/leases/11111111-1111-4111-8111-111111111111',
      body: Buffer.alloc(0),
      ...signedGet,
    });
    assert.equal(getRes.ok, true);
  });
});

test('tampering, replay, unauthenticated nonce-poisoning, and ±120s window boundaries behave fail-closed (A2)', async () => {
  await withTempState(async (dir) => {
    let nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const { registry, workerKeys } = await setupEnrolledWorker(dir, nowMs);
    assert.equal(DEFAULT_WORKER_REQUEST_WINDOW_MS, 120_000);
    const auth = new WorkerRequestAuthenticator(registry, { now: () => new Date(nowMs) });
    const body = Buffer.from('{"last_seq":1}', 'utf8');

    // Forged signature with a fresh nonce must NOT poison the nonce cache.
    const forgedSig = Buffer.alloc(64).toString('base64');
    const forgedRes = auth.verify({
      method: 'POST',
      path: '/v1/leases/abc:heartbeat',
      body,
      worker_id: 'worker-auth-1',
      key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(),
      nonce: 'req-nonce-unpoisoned-1',
      signature: forgedSig,
    });
    assert.equal(forgedRes.ok, false);
    assert.equal(forgedRes.reason, 'signature_invalid');

    // Genuine request with that same nonce still succeeds!
    const signed = signWorkerRequest({
      method: 'POST',
      path: '/v1/leases/abc:heartbeat',
      body,
      worker_id: 'worker-auth-1',
      key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(),
      nonce: 'req-nonce-unpoisoned-1',
    }, workerKeys.privateKey);
    const okRes = auth.verify({ method: 'POST', path: '/v1/leases/abc:heartbeat', body, ...signed });
    assert.equal(okRes.ok, true);

    // Exact replay is refused with nonce_reused.
    const replayRes = auth.verify({ method: 'POST', path: '/v1/leases/abc:heartbeat', body, ...signed });
    assert.equal(replayRes.ok, false);
    assert.equal(replayRes.reason, 'nonce_reused');

    // Tampering body, path, or method breaks signature.
    const signed2 = signWorkerRequest({
      method: 'POST',
      path: '/v1/leases/abc:heartbeat',
      body,
      worker_id: 'worker-auth-1',
      key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(),
      nonce: 'req-nonce-tamper-0001',
    }, workerKeys.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases/abc:heartbeat', body: Buffer.from('{"last_seq":2}'), ...signed2 }).reason, 'signature_invalid');
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases/def:heartbeat', body, ...signed2 }).reason, 'signature_invalid');
    assert.equal(auth.verify({ method: 'GET', path: '/v1/leases/abc:heartbeat', body, ...signed2 }).reason, 'signature_invalid');

    // Exact ±120s window boundaries.
    const atMinus120 = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs - 120_000).toISOString(), nonce: 'req-nonce-win-minus-120',
    }, workerKeys.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...atMinus120 }).reason, 'valid');

    const atPlus120 = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs + 120_000).toISOString(), nonce: 'req-nonce-win-plus-120',
    }, workerKeys.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...atPlus120 }).reason, 'valid');

    const atMinus121 = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs - 120_001).toISOString(), nonce: 'req-nonce-win-minus-121',
    }, workerKeys.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...atMinus121 }).reason, 'timestamp_out_of_window');

    const atPlus121 = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs + 120_001).toISOString(), nonce: 'req-nonce-win-plus-121',
    }, workerKeys.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...atPlus121 }).reason, 'timestamp_out_of_window');

    // Even after advancing clock by 120s, the original request is still blocked (at +120s by nonce_reused, at +120.001s by timestamp_out_of_window).
    nowMs += 120_000;
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases/abc:heartbeat', body, ...signed }).reason, 'nonce_reused');
    nowMs += 1;
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases/abc:heartbeat', body, ...signed }).reason, 'timestamp_out_of_window');
  });
});

test('rotated key, revoked worker, unknown worker/key, full nonce cache and oversized/malformed bodies fail closed', async () => {
  await withTempState(async (dir) => {
    let nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const { registry, workerKeys: key1 } = await setupEnrolledWorker(dir, nowMs);
    const auth = new WorkerRequestAuthenticator(registry, {
      now: () => new Date(nowMs),
      maxNonces: 2,
    });

    // Unknown worker and unknown key_id.
    const unknownWorker = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-ghost', key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-ghost-0001',
    }, key1.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...unknownWorker }).reason, 'unknown_worker');

    const unknownKey = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-999',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-unkkey-0001',
    }, key1.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...unknownKey }).reason, 'unknown_key');

    // Bounded nonce cache refuses when saturated with live nonces, then recovers after window expires.
    for (let i = 1; i <= 2; i += 1) {
      const s = signWorkerRequest({
        method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
        worker_id: 'worker-auth-1', key_id: 'wk-1',
        timestamp: new Date(nowMs).toISOString(), nonce: `req-nonce-cap-00000${i}`,
      }, key1.privateKey);
      assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...s }).reason, 'valid');
    }
    const third = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-cap-000003',
    }, key1.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...third }).reason, 'nonce_cache_full');

    // Advance clock past window -> expired nonces evicted -> fresh request succeeds.
    nowMs += 120_001;
    const afterEvict = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-cap-000004',
    }, key1.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...afterEvict }).reason, 'valid');

    // Key rotation: old key wk-1 is rejected as key_rotated; new key wk-2 succeeds.
    const key2 = generateKeyPairSync('ed25519');
    const key2Spki = key2.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const rot = signWorkerKeyRotation({
      worker_id: 'worker-auth-1',
      previous_key_id: 'wk-1',
      new_key_id: 'wk-2',
      new_public_key_spki: key2Spki,
      rotation_nonce: 'rot-nonce-auth-00001',
      rotated_at: new Date(nowMs).toISOString(),
    }, key1.privateKey, key2.privateKey);
    assert.equal((await registry.rotateKey(rot)).ok, true);

    const oldKeyReq = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-oldkey-0001',
    }, key1.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...oldKeyReq }).reason, 'key_rotated');

    const newKeyReq = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-2',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-newkey-0001',
    }, key2.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...newKeyReq }).reason, 'valid');

    // Revoking worker rejects wk-2 with worker_revoked.
    assert.equal((await registry.revoke({ worker_id: 'worker-auth-1', revoked_by: 'owner-user', reason: 'key_compromised' })).ok, true);
    const revokedReq = signWorkerRequest({
      method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-2',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-revoked-001',
    }, key2.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: Buffer.alloc(0), ...revokedReq }).reason, 'worker_revoked');

    // Oversized body (> 1 MiB) and malformed path fail closed.
    const bigBody = Buffer.alloc(MAX_BODY_BYTES + 1, 0x61);
    assert.equal(auth.verify({
      method: 'POST', path: '/v1/leases:acquire', body: bigBody,
      worker_id: 'worker-auth-1', key_id: 'wk-2',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-big-000001',
      signature: Buffer.alloc(64).toString('base64'),
    }).reason, 'body_too_large');

    assert.equal(auth.verify({
      method: 'POST', path: '/v1/leases\n/inject', body: Buffer.alloc(0),
      worker_id: 'worker-auth-1', key_id: 'wk-2',
      timestamp: new Date(nowMs).toISOString(), nonce: 'req-nonce-badpath-001',
      signature: Buffer.alloc(64).toString('base64'),
    }).reason, 'malformed');

    // Header round-trip and fail-closed parsing.
    const headers = toWorkerRequestHeaders(newKeyReq);
    const parsedHeaders = parseWorkerRequestHeaders(headers);
    assert.deepEqual(parsedHeaders, {
      worker_id: 'worker-auth-1',
      key_id: 'wk-2',
      timestamp: newKeyReq.timestamp,
      nonce: newKeyReq.nonce,
      signature: newKeyReq.signature,
    });
    assert.equal(parseWorkerRequestHeaders({ ...headers, 'x-gubern-worker-id': ['a', 'b'] }), null);
    assert.equal(parseWorkerRequestHeaders({}), null);
  });
});
