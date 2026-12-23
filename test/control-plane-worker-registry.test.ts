import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  workerEnrollmentInviteHash,
  type WorkerEnrollmentInvite,
  type WorkerEnrollmentSubmission,
} from '../src/control-plane-enrollment.js';
import { ControlPlaneLockError, ControlPlaneProcessLock } from '../src/control-plane-lock.js';
import {
  WORKER_ENROLLED_EVENT,
  WORKER_KEY_ROTATED_EVENT,
  WORKER_REVOKED_EVENT,
  WorkerRegistry,
  signWorkerKeyRotation,
} from '../src/control-plane-worker-registry.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

const approver = generateKeyPairSync('ed25519');
const rogue = generateKeyPairSync('ed25519');
const approverSpki = approver.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function makeApproverRegistry(revokedAt: string | null = null) {
  return parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-user',
      key_id: 'owner-key-1',
      public_key_spki_base64: approverSpki,
      revoked_at: revokedAt,
    }],
  });
}

function makeSubmission(
  workerId: string,
  workerKeyId: string,
  nonce: string,
  workerKeys: { readonly publicKey: KeyObject; readonly privateKey: KeyObject } = generateKeyPairSync('ed25519'),
  overrides: Partial<WorkerEnrollmentInvite> = {},
): { submission: WorkerEnrollmentSubmission; workerKeys: { readonly publicKey: KeyObject; readonly privateKey: KeyObject }; spki: string } {
  const spki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const invite: WorkerEnrollmentInvite = {
    version: 1,
    worker_id: workerId,
    authority_domain: 'gubern_owner',
    allowed_workspaces: ['ws-alpha'],
    allowed_runtime_profiles: ['claude-owner-subscription'],
    max_concurrent_leases: 2,
    issued_at: '2026-12-22T10:00:00.000Z',
    expires_at: '2026-12-22T10:15:00.000Z',
    nonce,
    approved_by: 'owner-user',
    ...overrides,
  };
  const signed_invite = signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey);
  const proof_signature = signWorkerKeyProof(workerId, workerKeyId, nonce, workerKeys.privateKey);
  return {
    submission: { signed_invite, worker_key_id: workerKeyId, public_key_spki_base64: spki, proof_signature },
    workerKeys,
    spki,
  };
}

async function withTempState(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-worker-reg-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('enrolls worker via Event Ledger, replays identically on reopen, and enforces single-use nonce and unique worker_id', async () => {
  await withTempState(async (dir) => {
    const now = () => new Date('2026-12-22T10:05:00.000Z');
    const registry = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
    const { submission, spki } = makeSubmission('worker-1', 'wk-1', 'nonce-enroll-000001');

    const enrolled = await registry.enroll(submission);
    assert.equal(enrolled.ok, true);
    assert.equal(enrolled.reason, 'ok');
    assert.equal(enrolled.worker?.worker_id, 'worker-1');
    assert.equal(enrolled.worker?.status, 'active');
    assert.equal(enrolled.worker?.active_key_id, 'wk-1');
    assert.equal(enrolled.worker?.authority_domain, 'gubern_owner');
    assert.deepEqual(enrolled.worker?.allowed_workspaces, ['ws-alpha']);
    assert.deepEqual(enrolled.worker?.allowed_runtime_profiles, ['claude-owner-subscription']);
    assert.equal(enrolled.worker?.max_concurrent_leases, 2);
    assert.ok(enrolled.ledger_sequence !== null && enrolled.ledger_sequence >= 1);

    // Key lookup by key_id returns active Ed25519 key.
    const keyRec = registry.getWorkerKey('worker-1', 'wk-1');
    assert.equal(keyRec?.status, 'active');
    assert.equal(keyRec?.public_key_spki_base64, spki);
    assert.equal(keyRec?.public_key.asymmetricKeyType, 'ed25519');
    assert.equal(registry.getActiveKey('worker-1')?.key_id, 'wk-1');
    assert.equal(registry.isNonceUsed('nonce-enroll-000001'), true);

    // Reusing the same nonce for another worker fails closed without appending.
    const countBefore = (await readEventLedger(dir)).length;
    const reusedNonce = makeSubmission('worker-2', 'wk-2', 'nonce-enroll-000001');
    const resReuse = await registry.enroll(reusedNonce.submission);
    assert.equal(resReuse.ok, false);
    assert.equal(resReuse.reason, 'nonce_reused');

    // Re-enrolling same worker_id with a fresh nonce fails closed.
    const dupWorker = makeSubmission('worker-1', 'wk-2', 'nonce-enroll-000002');
    const resDup = await registry.enroll(dupWorker.submission);
    assert.equal(resDup.ok, false);
    assert.equal(resDup.reason, 'worker_already_enrolled');
    assert.equal((await readEventLedger(dir)).length, countBefore);

    // Reopening from scratch reconstructs the exact same state from the ledger.
    const reopened = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
    assert.equal(reopened.listWorkers().length, 1);
    assert.deepEqual(reopened.getWorker('worker-1'), registry.getWorker('worker-1'));
    assert.equal(reopened.getActiveKey('worker-1')?.public_key_spki_base64, spki);
    assert.equal(reopened.isNonceUsed('nonce-enroll-000001'), true);
    assert.equal(reopened.rejections.length, 0);
  });
});

test('forged or invalid worker.enrolled events injected directly into the Event Ledger are rejected on replay (A1)', async () => {
  await withTempState(async (dir) => {
    const workerKeys = generateKeyPairSync('ed25519');
    const spki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const invite: WorkerEnrollmentInvite = {
      version: 1,
      worker_id: 'forged-worker',
      authority_domain: 'gubern_owner',
      allowed_workspaces: ['ws-alpha'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 1,
      issued_at: '2026-12-22T10:00:00.000Z',
      expires_at: '2026-12-22T10:15:00.000Z',
      nonce: 'nonce-forged-000001',
      approved_by: 'owner-user',
    };
    const inviteHash = workerEnrollmentInviteHash(invite);
    const badSig = sign(null, Buffer.from('gubern.worker-enrollment.v1:' + inviteHash, 'utf8'), rogue.privateKey).toString('base64');
    const proof = signWorkerKeyProof('forged-worker', 'wk-forged', invite.nonce, workerKeys.privateKey);

    // 1. Injected with rogue signature.
    await appendLedgerEvent(dir, {
      event_type: WORKER_ENROLLED_EVENT,
      actor_type: 'system',
      actor_id: 'attacker',
      occurred_at: '2026-12-22T10:05:00.000Z',
      payload: {
        invite_version: 1,
        worker_id: invite.worker_id,
        authority_domain: invite.authority_domain,
        allowed_workspaces: [...invite.allowed_workspaces],
        allowed_runtime_profiles: [...invite.allowed_runtime_profiles],
        max_concurrent_leases: invite.max_concurrent_leases,
        invite_issued_at: invite.issued_at,
        invite_expires_at: invite.expires_at,
        invite_nonce: invite.nonce,
        approved_by: invite.approved_by,
        approver_key_id: 'owner-key-1',
        approver_signature: badSig,
        invite_hash: inviteHash,
        worker_key_id: 'wk-forged',
        worker_public_key_spki: spki,
        worker_key_proof: proof,
      },
    });

    // 2. Injected with malformed payload (missing fields).
    await appendLedgerEvent(dir, {
      event_type: WORKER_ENROLLED_EVENT,
      actor_type: 'system',
      actor_id: 'attacker',
      payload: { worker_id: 'forged-worker-2' },
    });

    // 3. Valid approver signature, but expired at recorded_at (current clock is 2026-12-23 in ledger recorded_at).
    const expiredSub = makeSubmission('expired-worker', 'wk-exp', 'nonce-expired-000001', undefined, {
      issued_at: '2020-01-01T00:00:00.000Z',
      expires_at: '2020-01-01T00:10:00.000Z',
    });
    const expInv = expiredSub.submission.signed_invite.invite;
    await appendLedgerEvent(dir, {
      event_type: WORKER_ENROLLED_EVENT,
      actor_type: 'owner',
      actor_id: 'owner-user',
      payload: {
        invite_version: 1,
        worker_id: expInv.worker_id,
        authority_domain: expInv.authority_domain,
        allowed_workspaces: [...expInv.allowed_workspaces],
        allowed_runtime_profiles: [...expInv.allowed_runtime_profiles],
        max_concurrent_leases: expInv.max_concurrent_leases,
        invite_issued_at: expInv.issued_at,
        invite_expires_at: expInv.expires_at,
        invite_nonce: expInv.nonce,
        approved_by: expInv.approved_by,
        approver_key_id: expiredSub.submission.signed_invite.key_id,
        approver_signature: expiredSub.submission.signed_invite.signature,
        invite_hash: workerEnrollmentInviteHash(expInv),
        worker_key_id: expiredSub.submission.worker_key_id,
        worker_public_key_spki: expiredSub.submission.public_key_spki_base64,
        worker_key_proof: expiredSub.submission.proof_signature,
      },
    });

    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date('2026-12-22T10:05:00.000Z'),
    });
    assert.equal(registry.listWorkers().length, 0);
    assert.equal(registry.getWorker('forged-worker'), null);
    assert.equal(registry.getWorker('forged-worker-2'), null);
    assert.equal(registry.getWorker('expired-worker'), null);
    assert.equal(registry.rejections.length, 3);
    assert.equal(registry.rejections[0]?.reason, 'signature_invalid');
    assert.equal(registry.rejections[1]?.reason, 'malformed');
    assert.equal(registry.rejections[2]?.reason, 'expired');
  });
});

test('revocation marks worker and all its keys revoked, notifies listeners across sync, and rejects agent-forged revocations', async () => {
  await withTempState(async (dir) => {
    const now = () => new Date('2026-12-22T10:05:00.000Z');
    const revokedEvents: Array<{ workerId: string; revokedAt: string }> = [];
    const regA = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
    const regB = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now,
      onRevoked: (workerId, revokedAt) => { revokedEvents.push({ workerId, revokedAt }); },
    });

    const { submission } = makeSubmission('worker-rev', 'wk-1', 'nonce-rev-00000001');
    assert.equal((await regA.enroll(submission)).ok, true);
    await regB.sync();
    assert.equal(regB.getWorker('worker-rev')?.status, 'active');

    // Forged worker.revoked authored by actor.type = 'agent' is rejected on replay.
    await appendLedgerEvent(dir, {
      event_type: WORKER_REVOKED_EVENT,
      actor_type: 'agent',
      actor_id: 'rogue-agent',
      payload: {
        worker_id: 'worker-rev',
        revoked_by: 'rogue-agent',
        revocation_reason: 'operator_revoked',
        revoked_at: '2026-12-22T10:06:00.000Z',
      },
    });
    await regB.sync();
    assert.equal(regB.getWorker('worker-rev')?.status, 'active');
    assert.equal(regB.rejections.some((r) => r.event_type === WORKER_REVOKED_EVENT && r.reason === 'unauthorized_actor'), true);

    // Legitimate operator revocation succeeds and propagates to regB via sync().
    const revRes = await regA.revoke({
      worker_id: 'worker-rev',
      revoked_by: 'owner-user',
      reason: 'key_compromised',
    });
    assert.equal(revRes.ok, true);
    assert.equal(revRes.worker?.status, 'revoked');
    assert.equal(revRes.worker?.active_key_id, null);
    assert.equal(regA.getActiveKey('worker-rev'), null);
    assert.equal(regA.getWorkerKey('worker-rev', 'wk-1')?.status, 'revoked');

    // Second revocation is refused cleanly without appending.
    const dupRev = await regA.revoke({
      worker_id: 'worker-rev',
      revoked_by: 'owner-user',
      reason: 'operator_revoked',
    });
    assert.equal(dupRev.ok, false);
    assert.equal(dupRev.reason, 'already_revoked');

    // Syncing regB fires onRevoked listener exactly once.
    const syncRes = await regB.sync();
    assert.equal(syncRes.applied, 1);
    assert.equal(regB.getWorker('worker-rev')?.status, 'revoked');
    assert.equal(revokedEvents.length, 1);
    assert.equal(revokedEvents[0]?.workerId, 'worker-rev');

    // Revoked worker cannot be re-enrolled.
    const reEnroll = makeSubmission('worker-rev', 'wk-new', 'nonce-rev-00000002');
    assert.equal((await regA.enroll(reEnroll.submission)).reason, 'worker_already_enrolled');
  });
});

test('key rotation requires current key signature plus new key proof, retires previous key, and rejects replays or revoked workers', async () => {
  await withTempState(async (dir) => {
    const now = () => new Date('2026-12-22T10:05:00.000Z');
    const registry = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
    const { submission, workerKeys: key1 } = makeSubmission('worker-rot', 'wk-1', 'nonce-rot-00000001');
    assert.equal((await registry.enroll(submission)).ok, true);

    const key2 = generateKeyPairSync('ed25519');
    const key2Spki = key2.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const key3 = generateKeyPairSync('ed25519');
    const key3Spki = key3.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

    // Wrong current key signature fails closed.
    const badRot = signWorkerKeyRotation({
      worker_id: 'worker-rot',
      previous_key_id: 'wk-1',
      new_key_id: 'wk-2',
      new_public_key_spki: key2Spki,
      rotation_nonce: 'rot-nonce-00000001',
      rotated_at: '2026-12-22T10:06:00.000Z',
    }, rogue.privateKey, key2.privateKey);
    assert.equal((await registry.rotateKey(badRot)).reason, 'rotation_signature_invalid');

    // Valid rotation succeeds.
    const goodRot = signWorkerKeyRotation({
      worker_id: 'worker-rot',
      previous_key_id: 'wk-1',
      new_key_id: 'wk-2',
      new_public_key_spki: key2Spki,
      rotation_nonce: 'rot-nonce-00000002',
      rotated_at: '2026-12-22T10:06:00.000Z',
    }, key1.privateKey, key2.privateKey);
    const rotRes = await registry.rotateKey(goodRot);
    assert.equal(rotRes.ok, true);
    assert.equal(registry.getActiveKey('worker-rot')?.key_id, 'wk-2');
    assert.equal(registry.getWorkerKey('worker-rot', 'wk-1')?.status, 'rotated');
    assert.equal(registry.getWorkerKey('worker-rot', 'wk-2')?.status, 'active');

    // Rotating again with retired key wk-1 fails closed.
    const retiredAttempt = signWorkerKeyRotation({
      worker_id: 'worker-rot',
      previous_key_id: 'wk-1',
      new_key_id: 'wk-3',
      new_public_key_spki: key3Spki,
      rotation_nonce: 'rot-nonce-00000003',
      rotated_at: '2026-12-22T10:07:00.000Z',
    }, key1.privateKey, key3.privateKey);
    assert.equal((await registry.rotateKey(retiredAttempt)).reason, 'key_not_active');

    // Reusing old key_id wk-1 as new_key_id fails closed.
    const reuseKeyId = signWorkerKeyRotation({
      worker_id: 'worker-rot',
      previous_key_id: 'wk-2',
      new_key_id: 'wk-1',
      new_public_key_spki: key3Spki,
      rotation_nonce: 'rot-nonce-00000004',
      rotated_at: '2026-12-22T10:07:00.000Z',
    }, key2.privateKey, key3.privateKey);
    assert.equal((await registry.rotateKey(reuseKeyId)).reason, 'key_id_reused');

    // Reusing rotation_nonce fails closed.
    const reuseNonce = signWorkerKeyRotation({
      worker_id: 'worker-rot',
      previous_key_id: 'wk-2',
      new_key_id: 'wk-3',
      new_public_key_spki: key3Spki,
      rotation_nonce: 'rot-nonce-00000002',
      rotated_at: '2026-12-22T10:07:00.000Z',
    }, key2.privateKey, key3.privateKey);
    assert.equal((await registry.rotateKey(reuseNonce)).reason, 'nonce_reused');

    // Reopen replays rotation accurately.
    const reopened = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
    assert.equal(reopened.getActiveKey('worker-rot')?.key_id, 'wk-2');
    assert.equal(reopened.getWorkerKey('worker-rot', 'wk-1')?.status, 'rotated');

    // Injected forged worker.key_rotated event is rejected on replay.
    await appendLedgerEvent(dir, {
      event_type: WORKER_KEY_ROTATED_EVENT,
      actor_type: 'system',
      actor_id: 'attacker',
      payload: {
        worker_id: 'worker-rot',
        previous_key_id: 'wk-2',
        new_key_id: 'wk-forged',
        new_public_key_spki: key3Spki,
        rotation_nonce: 'rot-nonce-forged-0001',
        new_key_proof: signWorkerKeyProof('worker-rot', 'wk-forged', 'rot-nonce-forged-0001', key3.privateKey),
        rotation_signature: Buffer.alloc(64).toString('base64'),
        rotated_at: '2026-12-22T10:08:00.000Z',
      },
    });
    await reopened.sync();
    assert.equal(reopened.getActiveKey('worker-rot')?.key_id, 'wk-2');
    assert.equal(reopened.getWorkerKey('worker-rot', 'wk-forged'), null);
    assert.equal(reopened.rejections.some((r) => r.event_type === WORKER_KEY_ROTATED_EVENT), true);

    // Revoking worker prevents further rotation.
    assert.equal((await registry.revoke({ worker_id: 'worker-rot', revoked_by: 'owner-user', reason: 'operator_revoked' })).ok, true);
    const afterRevoke = signWorkerKeyRotation({
      worker_id: 'worker-rot',
      previous_key_id: 'wk-2',
      new_key_id: 'wk-3',
      new_public_key_spki: key3Spki,
      rotation_nonce: 'rot-nonce-00000005',
      rotated_at: '2026-12-22T10:09:00.000Z',
    }, key2.privateKey, key3.privateKey);
    assert.equal((await registry.rotateKey(afterRevoke)).reason, 'worker_revoked');
  });
});

test('tampered Event Ledger fails closed on open/sync (F12) and processLock enforces single-instance guard', async () => {
  await withTempState(async (dir) => {
    const now = () => new Date('2026-12-22T10:05:00.000Z');
    const lock = await ControlPlaneProcessLock.acquire(dir);
    try {
      const registry = await WorkerRegistry.open(dir, {
        approverRegistry: makeApproverRegistry(),
        now,
        processLock: lock,
      });
      const { submission } = makeSubmission('worker-lock', 'wk-1', 'nonce-lock-000001');
      assert.equal((await registry.enroll(submission)).ok, true);

      // Releasing lock blocks subsequent mutations fail-closed.
      await lock.release();
      const { submission: sub2 } = makeSubmission('worker-lock-2', 'wk-1', 'nonce-lock-000002');
      await assert.rejects(
        () => registry.enroll(sub2),
        (err: unknown) => err instanceof ControlPlaneLockError && err.code === 'lock_not_held',
      );
    } finally {
      await lock.release().catch(() => undefined);
    }

    // Tampering with ledger causes open() to fail closed.
    const ledgerPath = join(dir, 'events', 'ledger.ndjson');
    const raw = await readFile(ledgerPath, 'utf8');
    await writeFile(ledgerPath, raw.replace('worker-lock', 'worker-hack'), 'utf8');
    await assert.rejects(() => WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now }));
  });
});
