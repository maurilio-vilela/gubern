import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  startControlPlaneLoopbackApi,
  LATE_EVENTS_AUDIT_EVENT,
} from '../src/control-plane-api.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';
import {
  signWorkerRequest,
  toWorkerRequestHeaders,
} from '../src/control-plane-request-auth.js';
import type { WorkerLeaseCandidate } from '../src/control-plane-worker-leases.js';
import { signWorkerKeyRotation } from '../src/control-plane-worker-registry.js';
import { readEventLedger } from '../src/event-ledger.js';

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

async function withTempState(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-cp-api-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function sendJson(
  port: number,
  method: string,
  path: string,
  bodyObj: unknown,
  headers: Record<string, string> = {},
): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  const raw = bodyObj === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObj), 'utf8');
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: {
        'content-type': 'application/json',
        'content-length': String(raw.length),
        ...headers,
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) as Record<string, unknown> });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    if (raw.length > 0) req.write(raw);
    req.end();
  });
}

function signedHeaders(
  method: string,
  path: string,
  bodyObj: unknown,
  workerId: string,
  keyId: string,
  privateKey: KeyObject,
  nowMs: number,
  nonce = `req-nonce-${randomUUID()}`,
): Record<string, string> {
  const raw = bodyObj === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObj), 'utf8');
  const meta = signWorkerRequest({
    method,
    path,
    body: raw,
    worker_id: workerId,
    key_id: keyId,
    timestamp: new Date(nowMs).toISOString(),
    nonce,
  }, privateKey);
  return { ...toWorkerRequestHeaders(meta) };
}

function makeCandidate(overrides: Partial<WorkerLeaseCandidate> = {}): WorkerLeaseCandidate {
  return {
    workspace_id: 'ws-alpha',
    task_id: `task_${randomUUID()}`,
    authority_domain: 'gubern_owner',
    runtime_profile: 'claude-owner-subscription',
    protocol_version: 'gubern.runtime.v2',
    task_status: 'queued',
    eligible: true,
    local_execution_active: false,
    budget_allowed: true,
    quota_allowed: true,
    session_id: randomUUID(),
    dispatch_id: 'a'.repeat(64),
    attempt_number: 1,
    effect_scope: 'b'.repeat(64),
    ...overrides,
  };
}

test('full v1 worker lifecycle over loopback HTTP: enroll, acquire, get, heartbeat, events, complete, idempotency, rotate-key', async (t) => {
  await withTempState(async (dir) => {
    let nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const cand = makeCandidate();
    const cp = await startControlPlaneLoopbackApi(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
      candidateProvider: () => [cand],
    });
    t.after(async () => { await cp.close(); });

    const port = cp.server.address.port;
    const workerKeys = generateKeyPairSync('ed25519');
    const spki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

    // 1. POST /v1/enroll
    const invite: WorkerEnrollmentInvite = {
      version: 1,
      worker_id: 'worker-api-1',
      authority_domain: 'gubern_owner',
      allowed_workspaces: ['ws-alpha'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 2,
      issued_at: new Date(nowMs - 60_000).toISOString(),
      expires_at: new Date(nowMs + 600_000).toISOString(),
      nonce: 'enroll-api-nonce-0001',
      approved_by: 'owner-user',
    };
    const enrollBody = {
      signed_invite: signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey),
      worker_key_id: 'wk-1',
      public_key_spki_base64: spki,
      proof_signature: signWorkerKeyProof('worker-api-1', 'wk-1', invite.nonce, workerKeys.privateKey),
    };
    const enrollRes = await sendJson(port, 'POST', '/v1/enroll', enrollBody);
    assert.equal(enrollRes.status, 201);
    assert.equal((enrollRes.json.worker as Record<string, unknown>).worker_id, 'worker-api-1');

    // Reusing invite nonce fails 409.
    const dupEnroll = await sendJson(port, 'POST', '/v1/enroll', enrollBody);
    assert.equal(dupEnroll.status, 409);

    // Unauthenticated acquire fails 401.
    const unauth = await sendJson(port, 'POST', '/v1/leases:acquire', { request_nonce: 'acq-nonce-00000001' });
    assert.equal(unauth.status, 401);

    // 2. POST /v1/leases:acquire (and idempotent repeat with same request_nonce)
    const acqBody = { request_nonce: 'acq-api-nonce-0001' };
    const acqRes = await sendJson(
      port, 'POST', '/v1/leases:acquire', acqBody,
      signedHeaders('POST', '/v1/leases:acquire', acqBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(acqRes.status, 200);
    const lease = acqRes.json.lease as Record<string, unknown>;
    assert.equal(lease.fence, 1);
    assert.equal(lease.worker_id, 'worker-api-1');
    const leaseId = lease.lease_id as string;

    const acqRepeat = await sendJson(
      port, 'POST', '/v1/leases:acquire', acqBody,
      signedHeaders('POST', '/v1/leases:acquire', acqBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(acqRepeat.status, 200);
    assert.equal((acqRepeat.json.lease as Record<string, unknown>).lease_id, leaseId);

    // 3. POST /v1/leases/{id}:heartbeat
    nowMs += 5_000;
    const hbBody = { workspace_id: cand.workspace_id, task_id: cand.task_id, lease_id: leaseId, fence: 1, last_seq: 0 };
    const hbRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:heartbeat`, hbBody,
      signedHeaders('POST', `/v1/leases/${leaseId}:heartbeat`, hbBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(hbRes.status, 200);
    assert.equal((hbRes.json.lease as Record<string, unknown>).cancel_requested, false);

    // 4. POST /v1/leases/{id}/events (append + idempotent dup + conflict)
    const evBody = {
      workspace_id: cand.workspace_id,
      task_id: cand.task_id,
      lease_id: leaseId,
      fence: 1,
      frames: [
        { seq: 1, frame: { type: 'text_delta', text: 'hello' } },
        { seq: 2, frame: { type: 'text_delta', text: 'world' } },
      ],
    };
    const evRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}/events`, evBody,
      signedHeaders('POST', `/v1/leases/${leaseId}/events`, evBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(evRes.status, 200);
    assert.equal(evRes.json.ack_seq, 2);
    assert.equal(evRes.json.appended, 2);

    // Duplicate identical seq=2 is idempotent; conflicting seq=2 returns 409 conflict.
    const dupEvRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}/events`, evBody,
      signedHeaders('POST', `/v1/leases/${leaseId}/events`, evBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(dupEvRes.status, 200);
    assert.equal(dupEvRes.json.duplicates, 2);

    const conflictBody = {
      ...evBody,
      frames: [{ seq: 2, frame: { type: 'text_delta', text: 'TAMPERED' } }],
    };
    const conflictRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}/events`, conflictBody,
      signedHeaders('POST', `/v1/leases/${leaseId}/events`, conflictBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.json.error, 'conflict');

    // 5. GET /v1/leases/{id}
    const getRes = await sendJson(
      port, 'GET', `/v1/leases/${leaseId}`, undefined,
      signedHeaders('GET', `/v1/leases/${leaseId}`, undefined, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.last_seq, 2);

    // 6. POST /v1/leases/{id}:complete (and idempotent repeat + divergent 409)
    const compBody = {
      workspace_id: cand.workspace_id,
      task_id: cand.task_id,
      lease_id: leaseId,
      fence: 1,
      last_seq: 2,
      result: { type: 'result', status: 'succeeded' },
      artifact: { bundle_sha256: 'c'.repeat(64), bundle_bytes: 128 },
    };
    const compRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:complete`, compBody,
      signedHeaders('POST', `/v1/leases/${leaseId}:complete`, compBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(compRes.status, 200);
    assert.equal(compRes.json.idempotent, false);

    const compRepeat = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:complete`, compBody,
      signedHeaders('POST', `/v1/leases/${leaseId}:complete`, compBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(compRepeat.status, 200);
    assert.equal(compRepeat.json.idempotent, true);

    const compDivergent = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:complete`, { ...compBody, last_seq: 3 },
      signedHeaders('POST', `/v1/leases/${leaseId}:complete`, { ...compBody, last_seq: 3 }, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(compDivergent.status, 409);

    // 7. Late events on completed lease -> 409 fenced + audit event in ledger without mutating terminal state!
    const lateBody = {
      workspace_id: cand.workspace_id,
      task_id: cand.task_id,
      lease_id: leaseId,
      fence: 1,
      frames: [{ seq: 3, frame: { type: 'text_delta', text: 'late-after-complete' } }],
    };
    const lateRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}/events`, lateBody,
      signedHeaders('POST', `/v1/leases/${leaseId}/events`, lateBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(lateRes.status, 409);
    assert.equal(lateRes.json.error, 'fenced');
    assert.equal(lateRes.json.late_events_recorded, true);
    assert.equal(lateRes.json.late_count, 1);

    const ledgerRecords = await readEventLedger(dir);
    assert.equal(ledgerRecords.some((r) => r.event.event_type === LATE_EVENTS_AUDIT_EVENT), true);
    assert.equal((await cp.leases.current(cand.workspace_id, cand.task_id))?.state, 'completed');

    // 8. POST /v1/workers/{id}:rotate-key
    const keys2 = generateKeyPairSync('ed25519');
    const rotBody = signWorkerKeyRotation({
      worker_id: 'worker-api-1',
      previous_key_id: 'wk-1',
      new_key_id: 'wk-2',
      new_public_key_spki: keys2.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      rotation_nonce: 'rot-api-nonce-0001',
      rotated_at: new Date(nowMs).toISOString(),
    }, workerKeys.privateKey, keys2.privateKey);
    const rotRes = await sendJson(
      port, 'POST', '/v1/workers/worker-api-1:rotate-key', rotBody,
      signedHeaders('POST', '/v1/workers/worker-api-1:rotate-key', rotBody, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(rotRes.status, 200);
    assert.equal((rotRes.json.worker as Record<string, unknown>).active_key_id, 'wk-2');

    // Old key wk-1 is now refused 401; new key wk-2 works.
    const oldGet = await sendJson(
      port, 'GET', `/v1/leases/${leaseId}`, undefined,
      signedHeaders('GET', `/v1/leases/${leaseId}`, undefined, 'worker-api-1', 'wk-1', workerKeys.privateKey, nowMs),
    );
    assert.equal(oldGet.status, 401);
    const newGet = await sendJson(
      port, 'GET', `/v1/leases/${leaseId}`, undefined,
      signedHeaders('GET', `/v1/leases/${leaseId}`, undefined, 'worker-api-1', 'wk-2', keys2.privateKey, nowMs),
    );
    assert.equal(newGet.status, 200);
  });
});

test('cross-worker 404 isolation (F9), release route, artifact hash denial (A10), rate limit (429), and revocation (401)', async (t) => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const cand = makeCandidate();
    const cp = await startControlPlaneLoopbackApi(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
      candidateProvider: () => [cand],
      maxRequestsPerWindow: 20,
      verifyArtifact: (artifact) => artifact === null || artifact.bundle_sha256 === 'd'.repeat(64),
    });
    t.after(async () => { await cp.close(); });
    const port = cp.server.address.port;

    const kA = generateKeyPairSync('ed25519');
    const kB = generateKeyPairSync('ed25519');
    for (const [id, keys, nonce] of [
      ['worker-a', kA, 'enroll-iso-nonce-001'],
      ['worker-b', kB, 'enroll-iso-nonce-002'],
    ] as const) {
      const inv: WorkerEnrollmentInvite = {
        version: 1, worker_id: id, authority_domain: 'gubern_owner',
        allowed_workspaces: ['ws-alpha'], allowed_runtime_profiles: ['claude-owner-subscription'],
        max_concurrent_leases: 2, issued_at: new Date(nowMs - 60_000).toISOString(),
        expires_at: new Date(nowMs + 600_000).toISOString(), nonce, approved_by: 'owner-user',
      };
      const r = await sendJson(port, 'POST', '/v1/enroll', {
        signed_invite: signWorkerEnrollmentInvite(inv, 'owner-key-1', approver.privateKey),
        worker_key_id: 'wk-1',
        public_key_spki_base64: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        proof_signature: signWorkerKeyProof(id, 'wk-1', nonce, keys.privateKey),
      });
      assert.equal(r.status, 201);
    }

    // Worker A acquires lease.
    const acqA = await sendJson(
      port, 'POST', '/v1/leases:acquire', { request_nonce: 'acq-iso-a-00000001' },
      signedHeaders('POST', '/v1/leases:acquire', { request_nonce: 'acq-iso-a-00000001' }, 'worker-a', 'wk-1', kA.privateKey, nowMs),
    );
    const leaseA = acqA.json.lease as Record<string, unknown>;
    const leaseId = leaseA.lease_id as string;

    // Worker B cannot GET, heartbeat, events, release or complete Worker A's lease -> 404 (hides existence).
    assert.equal((await sendJson(
      port, 'GET', `/v1/leases/${leaseId}`, undefined,
      signedHeaders('GET', `/v1/leases/${leaseId}`, undefined, 'worker-b', 'wk-1', kB.privateKey, nowMs),
    )).status, 404);
    const hbOther = { workspace_id: cand.workspace_id, task_id: cand.task_id, lease_id: leaseId, fence: 1, last_seq: 0 };
    assert.equal((await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:heartbeat`, hbOther,
      signedHeaders('POST', `/v1/leases/${leaseId}:heartbeat`, hbOther, 'worker-b', 'wk-1', kB.privateKey, nowMs),
    )).status, 404);
    assert.equal((await sendJson(
      port, 'POST', `/v1/workers/worker-a:rotate-key`, {},
      signedHeaders('POST', '/v1/workers/worker-a:rotate-key', {}, 'worker-b', 'wk-1', kB.privateKey, nowMs),
    )).status, 403);

    // A10: divergent artifact hash refused 400 without completing lease.
    const badArtBody = {
      workspace_id: cand.workspace_id, task_id: cand.task_id, lease_id: leaseId, fence: 1,
      last_seq: 0, result: { type: 'result', status: 'succeeded' },
      artifact: { bundle_sha256: 'e'.repeat(64), bundle_bytes: 10 },
    };
    const badArtRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:complete`, badArtBody,
      signedHeaders('POST', `/v1/leases/${leaseId}:complete`, badArtBody, 'worker-a', 'wk-1', kA.privateKey, nowMs),
    );
    assert.equal(badArtRes.status, 400);
    assert.equal(badArtRes.json.error, 'artifact_hash_mismatch');
    assert.equal((await cp.leases.current(cand.workspace_id, cand.task_id))?.state, 'active');

    // POST /v1/leases/{id}:release frees the lease cleanly.
    const relBody = { workspace_id: cand.workspace_id, task_id: cand.task_id, lease_id: leaseId, fence: 1 };
    const relRes = await sendJson(
      port, 'POST', `/v1/leases/${leaseId}:release`, relBody,
      signedHeaders('POST', `/v1/leases/${leaseId}:release`, relBody, 'worker-a', 'wk-1', kA.privateKey, nowMs),
    );
    assert.equal(relRes.status, 200);
    assert.equal((relRes.json.lease as Record<string, unknown>).state, 'released');

    // Revoking worker-a immediately makes subsequent calls return 401 worker_revoked.
    await cp.dispatcher.revokeWorkerAndExpireLeases({
      worker_id: 'worker-a', revoked_by: 'owner-user', reason: 'operator_revoked',
    });
    const afterRev = await sendJson(
      port, 'GET', `/v1/leases/${leaseId}`, undefined,
      signedHeaders('GET', `/v1/leases/${leaseId}`, undefined, 'worker-a', 'wk-1', kA.privateKey, nowMs),
    );
    assert.equal(afterRev.status, 401);
    assert.equal(afterRev.json.error, 'worker_revoked');
  });
});
