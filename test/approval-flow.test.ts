import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AuthorizationGateway,
  type AuthorizationGrant,
  type AuthorizationPolicy,
  type AuthorizationRequest,
} from '../src/authorization-gateway.js';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  APPROVAL_DECIDED_EVENT,
  DurableApprovalFlow,
  signActionApproval,
  type ApprovalLineage,
} from '../src/approval-flow.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

const owner = generateKeyPairSync('ed25519');
const intruder = generateKeyPairSync('ed25519');
const REGISTRY = parseApproverRegistry({
  version: 1,
  approvers: [{
    approver_id: 'owner-user', key_id: 'owner-key-1', revoked_at: null,
    public_key_spki_base64: owner.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  }],
});

function clock() {
  let now = Math.floor(Date.now() / 1000) * 1000;
  return { now: () => new Date(now), advance: (ms: number) => { now += ms; } };
}

function fixture(risk: 'L3' | 'L4', payload: Record<string, unknown> = { customer_id: 'customer-1', revision: 7 }) {
  const tool = risk === 'L4' ? 'production.deploy' : 'message.email';
  const scope = risk === 'L4' ? 'production.deploy' : 'message.send';
  const base = {
    agent_id: 'agent-ceo', sponsor_id: 'owner-user', domain: 'tenant', product_id: 'dialogix', tenant_id: 'tenant-a',
    workspace_id: 'workspace-a', department_id: 'finance',
  } as const;
  const policy: AuthorizationPolicy = {
    ...base, policy_id: `${risk.toLowerCase()}-policy`, revision: 1, agent_cannot_modify_own_policy: true,
    rules: [{ connection_id: 'connection-dialogix-a', tool, operation: 'write', purpose: 'sensitive-operation', risk_level: risk, scopes: [scope] }],
  };
  const grant: AuthorizationGrant = {
    ...base, grant_id: 'grant-operational', connection_id: 'connection-dialogix-a', secret_ref: 'GUBERN_DIALOGIX_GRANT',
    status: 'active', not_before: '2026-01-01T00:00:00.000Z', expires_at: '2027-12-31T00:00:00.000Z',
    issuer: 'https://issuer.dialogix.example', audience: 'dialogix-operational', resource: 'dialogix://tenant-a/customers',
    provider_scopes: [scope],
  };
  const request: AuthorizationRequest = {
    ...base, request_id: `request-${risk.toLowerCase()}`, origin: 'agent', grant_id: 'grant-operational',
    connection_id: 'connection-dialogix-a', issuer: 'https://issuer.dialogix.example', audience: 'dialogix-operational',
    resource: 'dialogix://tenant-a/customers', roles: [], tool, operation: 'write', purpose: 'sensitive-operation',
    risk_level: risk, scope, context: `${risk} bound action`, payload, idempotency_key: `idem-${risk.toLowerCase()}-1`,
  };
  return { policy, grant, request };
}

const LINEAGE: ApprovalLineage = { session_id: randomUUID(), incarnation: randomUUID(), turn_seq: 3 };

async function withFlow(fn: (state: string, flow: DurableApprovalFlow, time: ReturnType<typeof clock>) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-approval-flow-'));
  const time = clock();
  try { await fn(state, await DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now }), time); }
  finally { await rm(state, { recursive: true, force: true }); }
}

test('L3: request, approve, authorize at the gateway and consume exactly once; replay restores state', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L3');
  const requested = await flow.request({ approval_request_id: 'apr-1', ...fx, lineage: LINEAGE });
  assert.equal(requested.reason, 'requested');
  assert.equal(requested.record?.state, 'pending');
  assert.deepEqual(flow.pending('workspace-a').map((r) => r.approval_request_id), ['apr-1']);
  assert.deepEqual(flow.pending('workspace-b'), []);
  assert.equal((await flow.request({ approval_request_id: 'apr-1', ...fx, lineage: LINEAGE })).reason, 'requested', 'idempotent');

  const decided = await flow.decide({ approval_request_id: 'apr-1', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx });
  assert.equal(decided.reason, 'approved');
  const approval = decided.approval!;
  assert.equal(approval.mode, 'human_approval');

  const gateway = new AuthorizationGateway({ now: time.now });
  const allowed = gateway.authorize({ version: 1, policy: fx.policy, grants: [fx.grant], request: fx.request, approval });
  assert.equal(allowed.allowed, true, allowed.reason);

  assert.equal((await flow.consume('apr-1', approval.action_hash)).reason, 'consumed');
  assert.equal((await flow.consume('apr-1', approval.action_hash)).reason, 'already_consumed');

  const reopened = await DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now });
  assert.equal(reopened.get('apr-1')?.state, 'consumed');
  assert.deepEqual(reopened.rejections, []);
}));

test('L4 approval needs a valid Ed25519 signature from a registered approver, also on replay', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L4');
  const record = (await flow.request({ approval_request_id: 'apr-l4', ...fx, lineage: LINEAGE })).record!;
  const decide = (signature?: { key_id: string; signature: string }, decidedBy = 'owner-user') =>
    flow.decide({ approval_request_id: 'apr-l4', decision: 'approve', decided_by: decidedBy, lineage: LINEAGE, ...fx, ...(signature ? { signature } : {}) });

  assert.equal((await decide()).reason, 'signature_required');
  assert.equal((await decide(signActionApproval(record, 'owner-user', 'owner-key-1', intruder.privateKey))).reason, 'signature_invalid');
  assert.equal((await decide(signActionApproval(record, 'owner-user', 'other-key', owner.privateKey))).reason, 'signature_invalid');
  assert.equal((await decide(signActionApproval({ ...record, binding_hash: 'f'.repeat(64) }, 'owner-user', 'owner-key-1', owner.privateKey))).reason, 'signature_invalid');
  assert.equal((await decide(signActionApproval(record, 'owner-user', 'owner-key-1', owner.privateKey), 'someone-else')).reason, 'signature_invalid');

  const approved = await decide(signActionApproval(record, 'owner-user', 'owner-key-1', owner.privateKey));
  assert.equal(approved.reason, 'approved');
  assert.equal(approved.approval?.mode, 'explicit_human_approval');
  const reopened = await DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now });
  assert.equal(reopened.get('apr-l4')?.state, 'approved');
}));

test('a forged L4 decision written straight to the ledger is rejected on replay', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L4');
  const record = (await flow.request({ approval_request_id: 'apr-forged', ...fx, lineage: LINEAGE })).record!;
  const forged = signActionApproval(record, 'owner-user', 'owner-key-1', intruder.privateKey);
  await appendLedgerEvent(state, {
    event_type: APPROVAL_DECIDED_EVENT, workspace_id: 'workspace-a', actor_type: 'agent', actor_id: 'agent-ceo',
    idempotency_key: 'approval-decided:apr-forged',
    payload: {
      approval_request_id: 'apr-forged', binding_hash: record.binding_hash, decision: 'approve', decided_by: 'owner-user',
      decided_at: time.now().toISOString(), action_hash: 'a'.repeat(64), approver_key_id: 'owner-key-1', approval_signature: forged.signature,
    },
  });
  const reopened = await DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now });
  assert.equal(reopened.get('apr-forged')?.state, 'pending');
  assert.deepEqual(reopened.rejections.map((r) => r.reason), ['signature_invalid']);
  assert.equal((await reopened.consume('apr-forged', 'a'.repeat(64))).reason, 'not_pending');
}));

test('a decision with another lineage, a changed action or by the agent itself is refused', () => withFlow(async (_state, flow) => {
  const fx = fixture('L3');
  await flow.request({ approval_request_id: 'apr-2', ...fx, lineage: LINEAGE });
  const base = { approval_request_id: 'apr-2', decision: 'approve' as const, decided_by: 'owner-user', lineage: LINEAGE, ...fx };
  for (const lineage of [
    { ...LINEAGE, session_id: randomUUID() },
    { ...LINEAGE, incarnation: randomUUID() },
    { ...LINEAGE, turn_seq: 4 },
  ]) {
    assert.equal((await flow.decide({ ...base, lineage })).reason, 'lineage_mismatch');
  }
  const changed = fixture('L3', { customer_id: 'customer-2', revision: 7 });
  assert.equal((await flow.decide({ ...base, request: changed.request })).reason, 'binding_mismatch');
  assert.equal((await flow.decide({ ...base, grant: { ...fx.grant, provider_scopes: ['message.send', 'extra.scope'] } })).reason, 'binding_mismatch');
  assert.equal((await flow.decide({ ...base, decided_by: 'agent-ceo' })).reason, 'self_approval');
  assert.equal(flow.get('apr-2')?.state, 'pending');

  assert.equal((await flow.decide({ ...base, decision: 'deny' })).reason, 'denied');
  assert.equal((await flow.decide(base)).reason, 'not_pending', 'one decision only');
}));

test('requests and approvals expire; nothing is decided or consumed after the deadline', () => withFlow(async (_state, flow, time) => {
  const fx = fixture('L3');
  await flow.request({ approval_request_id: 'apr-3', ...fx, lineage: LINEAGE, ttl_ms: 60_000 });
  time.advance(60_000);
  assert.equal((await flow.decide({ approval_request_id: 'apr-3', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx })).reason, 'approval_expired');
  assert.equal(flow.get('apr-3')?.state, 'expired');
  assert.deepEqual(flow.pending('workspace-a'), []);

  await flow.request({ approval_request_id: 'apr-4', ...fx, lineage: LINEAGE, ttl_ms: 60_000 });
  const approved = await flow.decide({ approval_request_id: 'apr-4', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx });
  time.advance(61_000);
  assert.equal((await flow.consume('apr-4', approved.approval!.action_hash)).reason, 'approval_expired');

  await flow.request({ approval_request_id: 'apr-5', ...fx, lineage: LINEAGE, ttl_ms: 60_000 });
  time.advance(60_000);
  assert.equal(await flow.expireDue(), 1);
  assert.equal(flow.get('apr-5')?.state, 'expired');
}));

test('invalid requests and wrong action hashes fail closed', () => withFlow(async (_state, flow) => {
  const fx = fixture('L3');
  assert.equal((await flow.request({ approval_request_id: 'apr-6', ...fx, lineage: LINEAGE, ttl_ms: 16 * 60_000 })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'apr-6', ...fx, lineage: LINEAGE, ttl_ms: 1_000 })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'apr-6', ...fx, request: { ...fx.request, risk_level: 'L2' }, lineage: LINEAGE })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'apr-6', ...fx, request: { ...fx.request, idempotency_key: null }, lineage: LINEAGE })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'Bad Id', ...fx, lineage: LINEAGE })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'apr-6', ...fx, lineage: { ...LINEAGE, turn_seq: 0 } })).reason, 'invalid_request');

  await flow.request({ approval_request_id: 'apr-6', ...fx, lineage: LINEAGE });
  const other = fixture('L3', { customer_id: 'customer-9', revision: 1 });
  assert.equal((await flow.request({ approval_request_id: 'apr-6', ...other, lineage: LINEAGE })).reason, 'binding_mismatch');
  const approved = await flow.decide({ approval_request_id: 'apr-6', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx });
  assert.equal((await flow.consume('apr-6', 'b'.repeat(64))).reason, 'action_hash_mismatch');
  assert.equal((await flow.consume('apr-x', approved.approval!.action_hash)).reason, 'not_found');
}));

test('two processes consuming the same approval: exactly one wins', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L3');
  await flow.request({ approval_request_id: 'apr-7', ...fx, lineage: LINEAGE });
  const approved = await flow.decide({ approval_request_id: 'apr-7', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx });
  const other = await DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now });
  const results = await Promise.all([flow.consume('apr-7', approved.approval!.action_hash), other.consume('apr-7', approved.approval!.action_hash)]);
  assert.deepEqual(results.map((r) => r.reason).sort(), ['already_consumed', 'consumed']);
}));
