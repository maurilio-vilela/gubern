import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import { LATE_EVENTS_AUDIT_EVENT, startControlPlaneLoopbackApi } from '../src/control-plane-api.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';
import type { LeaseRef } from '../src/control-plane-leases.js';
import {
  ControlPlaneWorkerClient,
  WorkerEventSpool,
} from '../src/control-plane-worker-client.js';
import type { WorkerLeaseCandidate } from '../src/control-plane-worker-leases.js';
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

async function withTempDirs(fn: (cpDir: string, spoolDir: string) => Promise<void>): Promise<void> {
  const cpDir = await mkdtemp(join(tmpdir(), 'gubern-cp-wc-state-'));
  const spoolDir = await mkdtemp(join(tmpdir(), 'gubern-cp-wc-spool-'));
  try {
    await fn(cpDir, spoolDir);
  } finally {
    await rm(cpDir, { recursive: true, force: true });
    await rm(spoolDir, { recursive: true, force: true });
  }
}

test('client rejects non-loopback baseUrls fail-closed', () => {
  const keys = generateKeyPairSync('ed25519');
  for (const bad of [
    'http://example.com:8080',
    'https://127.0.0.1:8443',
    'http://0.0.0.0:3000',
    'http://localhost:3000',
    'http://127.0.0.1:0',
    'not-a-url',
  ]) {
    assert.throws(() => new ControlPlaneWorkerClient({
      baseUrl: bad,
      workerId: 'worker-1',
      keyId: 'wk-1',
      privateKey: keys.privateKey,
    }), /127\.0\.0\.1/);
  }
});

test('WorkerEventSpool persists frames durably (0700/0600), survives reopen, tracks ack monotonically, and fails closed on tampering', async () => {
  await withTempDirs(async (_cpDir, spoolRoot) => {
    const sessionId = randomUUID();
    const spool = await WorkerEventSpool.open(spoolRoot, sessionId);
    const f1 = await spool.append({ type: 'text_delta', text: 'one' });
    const f2 = await spool.append({ type: 'text_delta', text: 'two' });
    const f3 = await spool.append({ type: 'text_delta', text: 'three' });
    assert.deepEqual([f1.seq, f2.seq, f3.seq], [1, 2, 3]);
    assert.equal(spool.lastSeq, 3);
    assert.equal(spool.ackedSeq, 0);

    const sessionDir = join(spoolRoot, sessionId);
    assert.equal((await stat(sessionDir)).mode & 0o777, 0o700);
    assert.equal((await stat(join(sessionDir, 'events.ndjson'))).mode & 0o777, 0o600);

    await spool.recordAck(2);
    assert.equal(spool.ackedSeq, 2);
    // Regression attempt is ignored (monotonic).
    await spool.recordAck(1);
    assert.equal(spool.ackedSeq, 2);
    assert.deepEqual((await spool.pending()).map((f) => f.seq), [3]);

    // Reopen from disk preserves exact frames and ackedSeq.
    const reopened = await WorkerEventSpool.open(spoolRoot, sessionId);
    assert.equal(reopened.lastSeq, 3);
    assert.equal(reopened.ackedSeq, 2);
    assert.deepEqual((await reopened.pending()).map((f) => f.seq), [3]);

    // Tampered events.ndjson fails closed on reopen.
    const eventsPath = join(sessionDir, 'events.ndjson');
    const raw = await readFile(eventsPath, 'utf8');
    await writeFile(eventsPath, raw.replace('"two"', '"TAMPERED"'), 'utf8');
    await assert.rejects(() => WorkerEventSpool.open(spoolRoot, sessionId));

    // Purge cleans up session spool directory.
    await reopened.purge();
    await assert.rejects(() => stat(sessionDir));
  });
});

test('ControlPlaneWorkerClient flushes spool in batches, survives CP drop/restart with reconnect, and flushes late events on fenced lease', async (t) => {
  await withTempDirs(async (cpDir, spoolRoot) => {
    let nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const cand: WorkerLeaseCandidate = {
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
    };

    let cp = await startControlPlaneLoopbackApi(cpDir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
      candidateProvider: () => [cand],
    });
    t.after(async () => { await cp.close(); });

    const workerKeys = generateKeyPairSync('ed25519');
    const spki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const client = new ControlPlaneWorkerClient({
      baseUrl: cp.server.address.baseUrl,
      workerId: 'worker-cli-1',
      keyId: 'wk-1',
      privateKey: workerKeys.privateKey,
      now: () => new Date(nowMs),
      maxBatchSize: 2,
    });

    // 1. Enroll and acquire lease.
    const inv: WorkerEnrollmentInvite = {
      version: 1,
      worker_id: 'worker-cli-1',
      authority_domain: 'gubern_owner',
      allowed_workspaces: ['ws-alpha'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 2,
      issued_at: new Date(nowMs - 60_000).toISOString(),
      expires_at: new Date(nowMs + 600_000).toISOString(),
      nonce: 'enroll-client-nonce-001',
      approved_by: 'owner-user',
    };
    const enrolled = await client.enroll({
      signed_invite: signWorkerEnrollmentInvite(inv, 'owner-key-1', approver.privateKey),
      worker_key_id: 'wk-1',
      public_key_spki_base64: spki,
      proof_signature: signWorkerKeyProof('worker-cli-1', 'wk-1', inv.nonce, workerKeys.privateKey),
    });
    assert.equal(enrolled.status, 201);

    const acquired = await client.acquireLease('acq-client-nonce-0001');
    assert.equal(acquired.status, 200);
    assert.ok(acquired.lease);
    const lease = acquired.lease!;
    const ref: LeaseRef = {
      workspace_id: lease.workspace_id,
      task_id: lease.task_id,
      lease_id: lease.lease_id,
      fence: lease.fence,
    };

    // 2. Spool 5 frames and flush in chunks of 2 -> journal records 1..5.
    const spool = await WorkerEventSpool.open(spoolRoot, lease.session_id);
    for (let i = 1; i <= 5; i += 1) {
      await spool.append({ type: 'text_delta', text: `msg-${i}` });
    }
    const flush1 = await client.flushSpool(ref, spool);
    assert.equal(flush1.status, 'ok');
    assert.equal(flush1.acked_seq, 5);
    assert.equal(await cp.journal.recordedThrough(lease.session_id), 5);

    // 3. Stop CP (simulate network drop + CP restart on new ephemeral port!).
    await cp.close();
    // Worker buffers frames 6, 7, 8 while CP is unreachable -> transport_error, spool preserved.
    for (let i = 6; i <= 8; i += 1) {
      await spool.append({ type: 'text_delta', text: `msg-${i}` });
    }
    const whileDown = await client.flushSpool(ref, spool);
    assert.equal(whileDown.status, 'transport_error');
    assert.equal(spool.ackedSeq, 5);

    // 4. Restart CP with new bootId (extends TTL once) on new ephemeral port.
    nowMs += 20_000;
    cp = await startControlPlaneLoopbackApi(cpDir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
      candidateProvider: () => [cand],
      bootId: randomUUID(),
    });
    client.setBaseUrl(cp.server.address.baseUrl);

    // Reconnect re-syncs from server last_seq=5 and sends only 6..8.
    const reconnected = await client.reconnectAndFlush(ref, spool);
    assert.equal(reconnected.status, 'ok');
    assert.equal(reconnected.acked_seq, 8);
    assert.equal(await cp.journal.recordedThrough(lease.session_id), 8);
    const framesOnServer = await cp.journal.read(lease.session_id, 0, 20);
    assert.deepEqual(framesOnServer.map((f) => f.seq), [1, 2, 3, 4, 5, 6, 7, 8]);

    // Heartbeat + complete succeeds after reconnect.
    const hb = await client.heartbeat(ref, spool.ackedSeq);
    assert.equal(hb.status, 200);
    const comp = await client.complete({
      ...ref,
      last_seq: spool.ackedSeq,
      result: { type: 'result', status: 'succeeded' },
      artifact: null,
    });
    assert.equal(comp.status, 200);

    // 5. Late frames appended after lease became terminal -> reconnectAndFlush audits them as late_events!
    await spool.append({ type: 'text_delta', text: 'late-9' });
    await spool.append({ type: 'text_delta', text: 'late-10' });
    const lateFlush = await client.reconnectAndFlush(ref, spool);
    assert.equal(lateFlush.status, 'fenced');
    assert.equal(lateFlush.late_events_recorded, true);
    assert.equal(lateFlush.late_count, 2);

    const ledger = await readEventLedger(cpDir);
    assert.equal(ledger.some((r) => r.event.event_type === LATE_EVENTS_AUDIT_EVENT), true);
    assert.equal(await cp.journal.recordedThrough(lease.session_id), 8, 'late frames never alter terminal journal');

    await spool.purge();
  });
});
