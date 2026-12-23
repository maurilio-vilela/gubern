import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import type { AuthorityDomain } from '../src/authorization-gateway.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  verifyWorkerEnrollmentInvite,
  workerEnrollmentInviteHash,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';
import { ControlPlaneLeaseStore, type LeaseRef } from '../src/control-plane-leases.js';
import {
  WorkerRequestAuthenticator,
  signWorkerRequest,
} from '../src/control-plane-request-auth.js';
import {
  WorkerLeaseDispatcher,
  evaluateWorkerLeaseCompatibility,
  type WorkerLeaseCandidate,
} from '../src/control-plane-worker-leases.js';
import {
  WORKER_ENROLLED_EVENT,
  WORKER_KEY_ROTATED_EVENT,
  WORKER_REVOKED_EVENT,
  WorkerRegistry,
  signWorkerKeyRotation,
} from '../src/control-plane-worker-registry.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

/**
 * GUB-016 Fatia 2b (AG-05) — suíte integrada de caos e matriz de falhas/aceite
 * (docs/55 §11–§12: A1, A2, A3, A9, F7, F8, F9, F12; implementação aprovada pelo operador em 2026-12-22).
 */

const approver = generateKeyPairSync('ed25519');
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

function makeInvite(
  workerId: string,
  domain: AuthorityDomain,
  nonce: string,
  nowMs: number,
  overrides: Partial<WorkerEnrollmentInvite> = {},
): WorkerEnrollmentInvite {
  return {
    version: 1,
    worker_id: workerId,
    authority_domain: domain,
    allowed_workspaces: ['ws-alpha'],
    allowed_runtime_profiles: ['claude-owner-subscription'],
    max_concurrent_leases: 2,
    issued_at: new Date(nowMs - 60_000).toISOString(),
    expires_at: new Date(nowMs + 600_000).toISOString(),
    nonce,
    approved_by: 'owner-user',
    ...overrides,
  };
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

async function withTempState(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-cp-f2b-chaos-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('A1/F12 chaos: cross-context signature reuse, concurrent enroll storm, approver revocation timeline, and ledger truncation fail closed', async () => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const now = () => new Date(nowMs);
    const workerKeys = generateKeyPairSync('ed25519');
    const spki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

    // Cross-context signature (grant-approval context signed with real approver key) must fail A1.
    const inv = makeInvite('worker-chaos-1', 'gubern_owner', 'nonce-chaos-a1-0001', nowMs);
    const grantContextSig = sign(
      null,
      Buffer.from('gubern.grant-approval.v1:' + workerEnrollmentInviteHash(inv), 'utf8'),
      approver.privateKey,
    ).toString('base64');
    assert.equal(
      verifyWorkerEnrollmentInvite({ invite: inv, key_id: 'owner-key-1', signature: grantContextSig }, makeApproverRegistry(), now()).reason,
      'signature_invalid',
    );

    // Concurrent enrollment storm with identical invite converges to exactly one active worker.
    const registry = await WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now });
    const signedInvite = signWorkerEnrollmentInvite(inv, 'owner-key-1', approver.privateKey);
    const proof = signWorkerKeyProof('worker-chaos-1', 'wk-1', inv.nonce, workerKeys.privateKey);
    const submission = { signed_invite: signedInvite, worker_key_id: 'wk-1', public_key_spki_base64: spki, proof_signature: proof };

    const storm = await Promise.all(Array.from({ length: 6 }, () => registry.enroll(submission)));
    assert.equal(storm.filter((r) => r.ok).length, 1);
    assert.equal(registry.listWorkers().length, 1);

    // Approver key revoked strictly AFTER ledger recorded_at still replays historical enrollment;
    // revoked AT/BEFORE recorded_at rejects it on fresh replay.
    const enrolledAt = registry.getWorker('worker-chaos-1')!.enrolled_at;
    const afterMs = Date.parse(enrolledAt) + 1;
    const regAfter = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(new Date(afterMs).toISOString()),
      now,
    });
    assert.equal(regAfter.getWorker('worker-chaos-1')?.status, 'active');

    const regAtOrBefore = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(enrolledAt),
      now,
    });
    assert.equal(regAtOrBefore.getWorker('worker-chaos-1'), null);
    assert.equal(regAtOrBefore.rejections[0]?.reason, 'key_revoked');

    // Direct ledger injections of forged enrolled/revoked/rotated never corrupt active state.
    await appendLedgerEvent(dir, {
      event_type: WORKER_ENROLLED_EVENT,
      actor_type: 'owner',
      actor_id: 'owner-user',
      payload: { worker_id: 'injected-bad', invite_version: 1 },
    });
    await appendLedgerEvent(dir, {
      event_type: WORKER_REVOKED_EVENT,
      actor_type: 'agent',
      actor_id: 'agent-rogue',
      payload: {
        worker_id: 'worker-chaos-1',
        revoked_by: 'agent-rogue',
        revocation_reason: 'operator_revoked',
        revoked_at: new Date(nowMs).toISOString(),
      },
    });
    await appendLedgerEvent(dir, {
      event_type: WORKER_KEY_ROTATED_EVENT,
      actor_type: 'system',
      actor_id: 'worker-chaos-1',
      payload: { worker_id: 'worker-chaos-1', previous_key_id: 'wk-1', new_key_id: 'wk-bad' },
    });
    await registry.sync();
    assert.equal(registry.listWorkers().length, 1);
    assert.equal(registry.getWorker('worker-chaos-1')?.status, 'active');
    assert.equal(registry.rejections.length, 3);

    // F12: Truncated ledger fails closed on open() and sync().
    const ledgerPath = join(dir, 'events', 'ledger.ndjson');
    const content = await readFile(ledgerPath, 'utf8');
    await writeFile(ledgerPath, content.slice(0, Math.floor(content.length / 2)), 'utf8');
    await assert.rejects(() => registry.sync());
    await assert.rejects(() => WorkerRegistry.open(dir, { approverRegistry: makeApproverRegistry(), now }));
  });
});

test('A2/F7 chaos: full auth lifecycle across key rotation, replay windows, and hostile payloads', async () => {
  await withTempState(async (dir) => {
    let nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const k1 = generateKeyPairSync('ed25519');
    const k2 = generateKeyPairSync('ed25519');
    const inv = makeInvite('worker-a2', 'tenant', 'nonce-chaos-a2-0001', nowMs, {
      allowed_workspaces: ['ws-tenant'],
      allowed_runtime_profiles: ['tenant-prof'],
    });
    const enrolled = await registry.enroll({
      signed_invite: signWorkerEnrollmentInvite(inv, 'owner-key-1', approver.privateKey),
      worker_key_id: 'wk-1',
      public_key_spki_base64: k1.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      proof_signature: signWorkerKeyProof('worker-a2', 'wk-1', inv.nonce, k1.privateKey),
    });
    assert.equal(enrolled.ok, true);

    const auth = new WorkerRequestAuthenticator(registry, { now: () => new Date(nowMs) });
    const req1 = signWorkerRequest({
      method: 'POST',
      path: '/v1/leases:acquire',
      body: '{"max":1}',
      worker_id: 'worker-a2',
      key_id: 'wk-1',
      timestamp: new Date(nowMs).toISOString(),
      nonce: 'req-a2-nonce-00001',
    }, k1.privateKey);
    assert.equal(auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: '{"max":1}', ...req1 }).reason, 'valid');

    // Replay at every offset across and beyond the window is always denied.
    for (const deltaMs of [0, 30_000, 119_999, 120_000, 120_001, 300_000]) {
      const savedNow = nowMs;
      nowMs = savedNow + deltaMs;
      const res = auth.verify({ method: 'POST', path: '/v1/leases:acquire', body: '{"max":1}', ...req1 });
      assert.equal(res.ok, false, `delta=${deltaMs}`);
      assert.equal(res.reason, deltaMs <= 120_000 ? 'nonce_reused' : 'timestamp_out_of_window');
      nowMs = savedNow;
    }

    // Rotate wk-1 -> wk-2: wk-1 immediately fails with key_rotated; wk-2 succeeds.
    const rot = signWorkerKeyRotation({
      worker_id: 'worker-a2',
      previous_key_id: 'wk-1',
      new_key_id: 'wk-2',
      new_public_key_spki: k2.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      rotation_nonce: 'rot-a2-nonce-00001',
      rotated_at: new Date(nowMs).toISOString(),
    }, k1.privateKey, k2.privateKey);
    assert.equal((await registry.rotateKey(rot)).ok, true);

    const oldReq = signWorkerRequest({
      method: 'GET', path: '/v1/leases/11111111-1111-4111-8111-111111111111', body: '',
      worker_id: 'worker-a2', key_id: 'wk-1', timestamp: new Date(nowMs).toISOString(), nonce: 'req-a2-old-0000001',
    }, k1.privateKey);
    assert.equal(auth.verify({ method: 'GET', path: '/v1/leases/11111111-1111-4111-8111-111111111111', body: '', ...oldReq }).reason, 'key_rotated');

    const newReq = signWorkerRequest({
      method: 'GET', path: '/v1/leases/11111111-1111-4111-8111-111111111111', body: '',
      worker_id: 'worker-a2', key_id: 'wk-2', timestamp: new Date(nowMs).toISOString(), nonce: 'req-a2-new-0000001',
    }, k2.privateKey);
    assert.equal(auth.verify({ method: 'GET', path: '/v1/leases/11111111-1111-4111-8111-111111111111', body: '', ...newReq }).reason, 'valid');

    // Hostile non-string inputs never throw uncaught errors.
    const hostile: unknown[] = [null, undefined, 123, {}, ['x']];
    for (const bad of hostile) {
      const res = auth.verify({
        method: bad, path: bad, body: '',
        worker_id: bad, key_id: bad, timestamp: bad, nonce: bad, signature: bad,
      });
      assert.equal(res.ok, false);
      assert.equal(res.reason, 'malformed');
    }
  });
});

test('A3/F9 chaos: complete 3x3 domain matrix isolation and competitive multi-worker acquire race', async () => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const leases = await ControlPlaneLeaseStore.open(dir, { now: () => nowMs });
    const dispatcher = new WorkerLeaseDispatcher(registry, leases);

    const domains: readonly AuthorityDomain[] = ['gubern_owner', 'tenant', 'product_master'];
    const workers = new Map<AuthorityDomain, NonNullable<ReturnType<WorkerRegistry['getWorker']>>>();
    for (const domain of domains) {
      const wId = `worker-${domain.replace('_', '-')}`;
      const k = generateKeyPairSync('ed25519');
      const inv = makeInvite(wId, domain, `nonce-dom-${domain}-001`, nowMs, {
        allowed_workspaces: ['ws-shared-name'],
        allowed_runtime_profiles: ['prof-shared-name'],
        max_concurrent_leases: 1,
      });
      const res = await registry.enroll({
        signed_invite: signWorkerEnrollmentInvite(inv, 'owner-key-1', approver.privateKey),
        worker_key_id: 'wk-1',
        public_key_spki_base64: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
        proof_signature: signWorkerKeyProof(wId, 'wk-1', inv.nonce, k.privateKey),
      });
      assert.equal(res.ok, true);
      workers.set(domain, res.worker!);
    }

    // 3x3 domain matrix: only exact matches pass.
    for (const workerDomain of domains) {
      for (const taskDomain of domains) {
        const compat = evaluateWorkerLeaseCompatibility(
          workers.get(workerDomain)!,
          makeCandidate({
            workspace_id: 'ws-shared-name',
            runtime_profile: 'prof-shared-name',
            authority_domain: taskDomain,
          }),
          0,
        );
        if (workerDomain === taskDomain) {
          assert.equal(compat.compatible, true, `${workerDomain} === ${taskDomain}`);
        } else {
          assert.equal(compat.compatible, false, `${workerDomain} !== ${taskDomain}`);
          assert.equal(compat.reason, 'domain_mismatch');
        }
      }
    }

    // Two compatible owner workers racing for the same single task -> exactly 1 winner; loser cannot see winner's lease (F9).
    const kExtra = generateKeyPairSync('ed25519');
    const invExtra = makeInvite('worker-gubern-owner-2', 'gubern_owner', 'nonce-dom-owner2-001', nowMs, {
      allowed_workspaces: ['ws-shared-name'],
      allowed_runtime_profiles: ['prof-shared-name'],
      max_concurrent_leases: 1,
    });
    assert.equal((await registry.enroll({
      signed_invite: signWorkerEnrollmentInvite(invExtra, 'owner-key-1', approver.privateKey),
      worker_key_id: 'wk-1',
      public_key_spki_base64: kExtra.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      proof_signature: signWorkerKeyProof('worker-gubern-owner-2', 'wk-1', invExtra.nonce, kExtra.privateKey),
    })).ok, true);

    const sharedTask = makeCandidate({
      workspace_id: 'ws-shared-name',
      runtime_profile: 'prof-shared-name',
      authority_domain: 'gubern_owner',
    });
    const [r1, r2] = await Promise.all([
      dispatcher.acquireLease({ worker_id: 'worker-gubern-owner', request_nonce: 'race-shared-nonce-01', candidates: [sharedTask] }),
      dispatcher.acquireLease({ worker_id: 'worker-gubern-owner-2', request_nonce: 'race-shared-nonce-02', candidates: [sharedTask] }),
    ]);
    assert.equal([r1, r2].filter((r) => r.ok).length, 1);
    const winner = r1.ok ? r1 : r2;
    const loserId = r1.ok ? 'worker-gubern-owner-2' : 'worker-gubern-owner';
    const leaseRef: LeaseRef = {
      workspace_id: winner.lease!.workspace_id,
      task_id: winner.lease!.task_id,
      lease_id: winner.lease!.lease_id,
      fence: winner.lease!.fence,
    };
    assert.equal((await dispatcher.authorizeWorkerLease(loserId, leaseRef)).reason, 'not_found');
  });
});

test('A9/F8 chaos: revocation expires leases on disk, blocks signed requests immediately, and preserves strictly growing fence across CP restart', async () => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const leases = await ControlPlaneLeaseStore.open(dir, { now: () => nowMs });
    const dispatcher = new WorkerLeaseDispatcher(registry, leases);
    const auth = new WorkerRequestAuthenticator(registry, { now: () => new Date(nowMs) });

    const k1 = generateKeyPairSync('ed25519');
    const inv1 = makeInvite('worker-victim', 'gubern_owner', 'nonce-a9-victim-0001', nowMs, {
      allowed_workspaces: ['ws-a', 'ws-b'],
      max_concurrent_leases: 3,
    });
    assert.equal((await registry.enroll({
      signed_invite: signWorkerEnrollmentInvite(inv1, 'owner-key-1', approver.privateKey),
      worker_key_id: 'wk-1',
      public_key_spki_base64: k1.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      proof_signature: signWorkerKeyProof('worker-victim', 'wk-1', inv1.nonce, k1.privateKey),
    })).ok, true);

    const candA = makeCandidate({ workspace_id: 'ws-a' });
    const candB = makeCandidate({ workspace_id: 'ws-b' });
    const lA = await dispatcher.acquireLease({ worker_id: 'worker-victim', request_nonce: 'acq-a9-nonce-00001', candidates: [candA] });
    const lB = await dispatcher.acquireLease({ worker_id: 'worker-victim', request_nonce: 'acq-a9-nonce-00002', candidates: [candB] });
    assert.equal(lA.ok && lB.ok, true);
    assert.equal(lA.lease!.fence, 1);

    // Revoke worker-victim -> both leases expired immediately + next signed request rejected with worker_revoked.
    const rev = await dispatcher.revokeWorkerAndExpireLeases({
      worker_id: 'worker-victim',
      revoked_by: 'owner-user',
      reason: 'key_compromised',
    });
    assert.equal(rev.ok, true);
    assert.equal(rev.expired_leases.length, 2);

    const postRevokeReq = signWorkerRequest({
      method: 'POST', path: `/v1/leases/${lA.lease!.lease_id}:heartbeat`, body: '{}',
      worker_id: 'worker-victim', key_id: 'wk-1', timestamp: new Date(nowMs).toISOString(), nonce: 'req-post-rev-00001',
    }, k1.privateKey);
    assert.equal((await auth.verifySynced({
      method: 'POST', path: `/v1/leases/${lA.lease!.lease_id}:heartbeat`, body: '{}', ...postRevokeReq,
    })).reason, 'worker_revoked');

    // Simulate CP restart: reopen registry + leases + dispatcher; enroll fresh replacement worker.
    const registry2 = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const leases2 = await ControlPlaneLeaseStore.open(dir, { now: () => nowMs });
    const dispatcher2 = new WorkerLeaseDispatcher(registry2, leases2);

    assert.equal(registry2.getWorker('worker-victim')?.status, 'revoked');
    assert.equal((await leases2.current(candA.workspace_id, candA.task_id))?.state, 'expired');

    const k2 = generateKeyPairSync('ed25519');
    const inv2 = makeInvite('worker-replacement', 'gubern_owner', 'nonce-a9-repl-00001', nowMs, {
      allowed_workspaces: ['ws-a'],
      max_concurrent_leases: 2,
    });
    assert.equal((await registry2.enroll({
      signed_invite: signWorkerEnrollmentInvite(inv2, 'owner-key-1', approver.privateKey),
      worker_key_id: 'wk-1',
      public_key_spki_base64: k2.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      proof_signature: signWorkerKeyProof('worker-replacement', 'wk-1', inv2.nonce, k2.privateKey),
    })).ok, true);

    // Freed task gets fence = 2 (strictly growing), old lease remains fenced.
    const nextGrant = await dispatcher2.acquireLease({
      worker_id: 'worker-replacement',
      request_nonce: 'acq-a9-repl-000001',
      candidates: [{ ...candA, attempt_number: 2, session_id: randomUUID() }],
    });
    assert.equal(nextGrant.ok, true);
    assert.equal(nextGrant.lease!.fence, 2);
    assert.deepEqual(await leases2.authorize({
      workspace_id: lA.lease!.workspace_id,
      task_id: lA.lease!.task_id,
      lease_id: lA.lease!.lease_id,
      fence: lA.lease!.fence,
    }), { ok: false, reason: 'fenced' });
  });
});
