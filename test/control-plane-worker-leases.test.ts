import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import type { AuthorityDomain } from '../src/authorization-gateway.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';
import { ControlPlaneLeaseStore, type LeaseRef } from '../src/control-plane-leases.js';
import {
  WorkerLeaseDispatcher,
  evaluateWorkerLeaseCompatibility,
  type WorkerLeaseCandidate,
} from '../src/control-plane-worker-leases.js';
import { WorkerRegistry } from '../src/control-plane-worker-registry.js';
import { OwnerQuotaGate } from '../src/owner-runtime-quota.js';
import type { OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';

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

async function enrollWorker(
  registry: WorkerRegistry,
  workerId: string,
  domain: AuthorityDomain,
  overrides: Partial<WorkerEnrollmentInvite> = {},
) {
  const keys = generateKeyPairSync('ed25519');
  const spki = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const nonce = `nonce-${workerId}-${randomUUID().slice(0, 8)}`;
  const invite: WorkerEnrollmentInvite = {
    version: 1,
    worker_id: workerId,
    authority_domain: domain,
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
  const proof_signature = signWorkerKeyProof(workerId, 'wk-1', nonce, keys.privateKey);
  const res = await registry.enroll({
    signed_invite,
    worker_key_id: 'wk-1',
    public_key_spki_base64: spki,
    proof_signature,
  });
  assert.equal(res.ok, true);
  return res.worker!;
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
  const dir = await mkdtemp(join(tmpdir(), 'gubern-worker-leases-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('A3: enforces strict domain, workspace, profile, protocol, task eligibility, budget/quota and concurrency isolation', async () => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T10:05:00.000Z');
    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const leases = await ControlPlaneLeaseStore.open(dir, { now: () => nowMs });
    const dispatcher = new WorkerLeaseDispatcher(registry, leases);

    const ownerWorker = await enrollWorker(registry, 'worker-owner', 'gubern_owner', {
      allowed_workspaces: ['ws-owner'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 2,
    });
    const tenantWorker = await enrollWorker(registry, 'worker-tenant', 'tenant', {
      allowed_workspaces: ['ws-tenant'],
      allowed_runtime_profiles: ['tenant-profile'],
      max_concurrent_leases: 2,
    });
    const masterWorker = await enrollWorker(registry, 'worker-master', 'product_master', {
      allowed_workspaces: ['ws-owner'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 1,
    });

    // Cross-domain isolation: gubern_owner, tenant and product_master NEVER cross.
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'tenant' }), 0).reason,
      'domain_mismatch',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'product_master' }), 0).reason,
      'domain_mismatch',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(tenantWorker, makeCandidate({ workspace_id: 'ws-tenant', authority_domain: 'gubern_owner', runtime_profile: 'tenant-profile' }), 0).reason,
      'domain_mismatch',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(masterWorker, makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'gubern_owner' }), 0).reason,
      'domain_mismatch',
    );

    // Workspace, profile, protocol, eligibility, local execution, budget/quota, concurrency checks.
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-other' }), 0).reason,
      'workspace_not_allowed',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', runtime_profile: 'other-profile' }), 0).reason,
      'profile_not_allowed',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', protocol_version: 'gubern.runtime.v99' as 'gubern.runtime.v2' }), 0).reason,
      'protocol_unsupported',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', task_status: 'draft' }), 0).reason,
      'task_not_eligible',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', eligible: false }), 0).reason,
      'task_not_eligible',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', local_execution_active: true }), 0).reason,
      'local_execution_active',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', budget_allowed: false }), 0).reason,
      'budget_or_quota_denied',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner', quota_allowed: false }), 0).reason,
      'budget_or_quota_denied',
    );
    assert.equal(
      evaluateWorkerLeaseCompatibility(ownerWorker, makeCandidate({ workspace_id: 'ws-owner' }), 2).reason,
      'concurrency_limit_reached',
    );

    // Acquire selects only the compatible candidate and enforces max_concurrent_leases under concurrency.
    const incompatible = makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'tenant' });
    const tasks = Array.from({ length: 6 }, () => makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'gubern_owner' }));
    const results = await Promise.all(
      tasks.map((cand, idx) => dispatcher.acquireLease({
        worker_id: 'worker-owner',
        request_nonce: `acq-race-nonce-0000${idx}`,
        candidates: [incompatible, cand],
      })),
    );
    assert.equal(results.filter((r) => r.ok).length, 2, 'must never exceed max_concurrent_leases=2');
    assert.equal(results.filter((r) => !r.ok && r.reason === 'concurrency_limit_reached').length, 4);

    // Repeating an acquire with the same request_nonce returns the same active lease idempotently.
    const firstGranted = results.find((r) => r.ok)!;
    const firstIdx = results.indexOf(firstGranted);
    const repeated = await dispatcher.acquireLease({
      worker_id: 'worker-owner',
      request_nonce: `acq-race-nonce-0000${firstIdx}`,
      candidates: [tasks[firstIdx]!],
    });
    assert.equal(repeated.ok, true);
    assert.equal(repeated.lease?.lease_id, firstGranted.lease?.lease_id);
    assert.equal(repeated.lease?.fence, firstGranted.lease?.fence);

    // Cross-worker isolation (F9): tenantWorker cannot authorize/heartbeat/complete ownerWorker's lease.
    const ownerLease = firstGranted.lease!;
    const ref: LeaseRef = {
      workspace_id: ownerLease.workspace_id,
      task_id: ownerLease.task_id,
      lease_id: ownerLease.lease_id,
      fence: ownerLease.fence,
    };
    assert.equal((await dispatcher.authorizeWorkerLease('worker-tenant', ref)).reason, 'not_found');
    assert.equal((await dispatcher.authorizeWorkerLease('worker-owner', ref)).ok, true);
  });
});

test('A3: integrates with OwnerQuotaGate and denies lease when quota is paused', async () => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T10:05:00.000Z');
    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const leases = await ControlPlaneLeaseStore.open(dir, { now: () => nowMs });
    await enrollWorker(registry, 'worker-owner-q', 'gubern_owner', {
      allowed_workspaces: ['ws-owner'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
    });

    const quotaGate = new OwnerQuotaGate({ now: () => new Date(nowMs) });
    const ownerProfile: OwnerRuntimeProfile = {
      id: 'claude-owner-subscription',
      provider: 'claude-code',
      auth_mode: 'owner_subscription',
      authority_domain: 'gubern_owner',
      allowed_workspaces: ['ws-owner'],
      billing_model: 'subscription_shared_quota',
      runtime_user: 'gubern-owner',
      credential_home: '/home/gubern-owner/.claude',
      egress_policy: 'owner-egress',
      limits: { max_concurrency: 1, max_auto_turns: 3, timeout_seconds: 600 },
      audit_label: 'owner-sub',
    } as unknown as OwnerRuntimeProfile;
    quotaGate.register(ownerProfile, [{ window_id: 'five-hour', window_ms: 5 * 3600_000, max_executions: 5 }]);
    quotaGate.pause('claude-owner-subscription', 'owner-user');

    const dispatcher = new WorkerLeaseDispatcher(registry, leases, {
      quotaCheck: (candidate) => quotaGate.canStart(candidate.runtime_profile, candidate.task_id.replace('task_', 't-'), false).allowed,
    });

    const denied = await dispatcher.acquireLease({
      worker_id: 'worker-owner-q',
      request_nonce: 'acq-quota-nonce-0001',
      candidates: [makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'gubern_owner' })],
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, 'budget_or_quota_denied');

    quotaGate.resume('claude-owner-subscription', 'owner-user');
    const allowed = await dispatcher.acquireLease({
      worker_id: 'worker-owner-q',
      request_nonce: 'acq-quota-nonce-0002',
      candidates: [makeCandidate({ workspace_id: 'ws-owner', authority_domain: 'gubern_owner' })],
    });
    assert.equal(allowed.ok, true);
  });
});

test('A9: revoking a worker immediately expires all its active leases without affecting other workers', async () => {
  await withTempState(async (dir) => {
    const nowMs = Date.parse('2026-12-22T10:05:00.000Z');
    const registry = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    const leases = await ControlPlaneLeaseStore.open(dir, { now: () => nowMs });
    const dispatcher = new WorkerLeaseDispatcher(registry, leases);

    await enrollWorker(registry, 'worker-a', 'gubern_owner', {
      allowed_workspaces: ['ws-alpha'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 3,
    });
    await enrollWorker(registry, 'worker-b', 'gubern_owner', {
      allowed_workspaces: ['ws-alpha'],
      allowed_runtime_profiles: ['claude-owner-subscription'],
      max_concurrent_leases: 2,
    });

    const leaseA1 = await dispatcher.acquireLease({
      worker_id: 'worker-a',
      request_nonce: 'acq-a1-nonce-000001',
      candidates: [makeCandidate({ workspace_id: 'ws-alpha' })],
    });
    const leaseA2 = await dispatcher.acquireLease({
      worker_id: 'worker-a',
      request_nonce: 'acq-a2-nonce-000002',
      candidates: [makeCandidate({ workspace_id: 'ws-alpha' })],
    });
    const leaseB1 = await dispatcher.acquireLease({
      worker_id: 'worker-b',
      request_nonce: 'acq-b1-nonce-000001',
      candidates: [makeCandidate({ workspace_id: 'ws-alpha' })],
    });
    assert.equal(leaseA1.ok && leaseA2.ok && leaseB1.ok, true);

    // Revoke worker-a -> both active leases of worker-a expire immediately, worker-b stays active!
    const revoked = await dispatcher.revokeWorkerAndExpireLeases({
      worker_id: 'worker-a',
      revoked_by: 'owner-user',
      reason: 'key_compromised',
    });
    assert.equal(revoked.ok, true);
    assert.equal(revoked.expired_leases.length, 2);

    // Persisted leases of worker-a are expired and fenced immediately (even without waiting for TTL+grace!).
    const refA1: LeaseRef = {
      workspace_id: leaseA1.lease!.workspace_id,
      task_id: leaseA1.lease!.task_id,
      lease_id: leaseA1.lease!.lease_id,
      fence: leaseA1.lease!.fence,
    };
    assert.equal((await leases.current(refA1.workspace_id, refA1.task_id))?.state, 'expired');
    assert.deepEqual(await leases.authorize(refA1), { ok: false, reason: 'fenced' });
    assert.deepEqual(await leases.heartbeat(refA1), { ok: false, reason: 'fenced' });

    // Worker-b's lease is still active and authorized!
    const refB1: LeaseRef = {
      workspace_id: leaseB1.lease!.workspace_id,
      task_id: leaseB1.lease!.task_id,
      lease_id: leaseB1.lease!.lease_id,
      fence: leaseB1.lease!.fence,
    };
    assert.equal((await dispatcher.authorizeWorkerLease('worker-b', refB1)).ok, true);
    assert.equal((await leases.listActive('worker-a')).length, 0);
    assert.equal((await leases.listActive('worker-b')).length, 1);

    // Revoked worker-a cannot acquire new leases.
    const deniedAfterRevoke = await dispatcher.acquireLease({
      worker_id: 'worker-a',
      request_nonce: 'acq-a3-nonce-000003',
      candidates: [makeCandidate({ workspace_id: 'ws-alpha' })],
    });
    assert.equal(deniedAfterRevoke.ok, false);
    assert.equal(deniedAfterRevoke.reason, 'worker_revoked');

    // Cross-instance revocation via Event Ledger sync() also triggers immediate lease expiry!
    const regExternal = await WorkerRegistry.open(dir, {
      approverRegistry: makeApproverRegistry(),
      now: () => new Date(nowMs),
    });
    assert.equal((await regExternal.revoke({ worker_id: 'worker-b', revoked_by: 'owner-user', reason: 'operator_revoked' })).ok, true);
    await registry.sync();
    assert.equal((await leases.current(refB1.workspace_id, refB1.task_id))?.state, 'expired');
    assert.equal((await leases.listActive()).length, 0);
  });
});
