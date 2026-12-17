import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  AuthorizationGrant,
  AuthorizationPolicy,
  AuthorizationRequest,
} from '../src/authorization-gateway.js';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  APPROVAL_CONSUMED_EVENT,
  APPROVAL_DECIDED_EVENT,
  APPROVAL_EXPIRED_EVENT,
  APPROVAL_REQUESTED_EVENT,
  DurableApprovalFlow,
  signActionApproval,
  type ApprovalLineage,
  type ApprovalRecord,
} from '../src/approval-flow.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

// C6-21 (Bloco B, GUB-012/013 Fatia 3): SOMENTE TESTES sobre o código já mergeado.
// Vetores além de test/approval-flow.test.ts: estado persistido adulterado, duplicado ou fora
// de ordem no replay, entradas estruturalmente impossíveis na superfície direta e coerções.
// Achados [ABERTA] para decisão humana, pinados pelo comportamento atual (src/ intocado):
// (1) request(null/undefined) escapa TypeError cru (lê ttl_ms antes da guarda de tipo);
// (2) relógio inválido (now -> Date NaN) escapa RangeError cru de toISOString em request();
// (3) decide() L4 com registry null escapa TypeError cru na verificação (não aprova, mas
//     sem resultado estável; deny com registry null funciona);
// (4) coerção via RegExp.test: approval_request_id numérico passa no ID (request -> fica
//     binding_mismatch sem registro; decide/consume -> not_found) e signActionApproval
//     assina com keyId 123/null coercionado (a verificação da decisão nega por typeof);
// (5) signActionApproval com chave null escapa TypeError cru (chave RSA e keyId inválido
//     lançam Error PT estável).

const owner = generateKeyPairSync('ed25519');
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
const HASH_A = 'a'.repeat(64);

async function withFlow<R>(
  fn: (state: string, flow: DurableApprovalFlow, time: ReturnType<typeof clock>) => Promise<R>,
): Promise<R> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-approval-flow-chaos-'));
  const time = clock();
  try { return await fn(state, await DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now }), time); }
  finally { await rm(state, { recursive: true, force: true }); }
}

async function reopen(state: string, time: ReturnType<typeof clock>): Promise<DurableApprovalFlow> {
  return DurableApprovalFlow.open(state, { registry: REGISTRY, now: time.now });
}

function decidedEvent(payload: Record<string, unknown>, key = 'approval-decided:apr-r') {
  return {
    event_type: APPROVAL_DECIDED_EVENT, workspace_id: 'workspace-a', actor_type: 'agent' as const,
    actor_id: 'agent-ceo', idempotency_key: key, payload: payload as never,
  };
}

async function requestedRecord(flow: DurableApprovalFlow, id = 'apr-r'): Promise<ApprovalRecord> {
  const fx = fixture('L3');
  const result = await flow.request({ approval_request_id: id, ...fx, lineage: LINEAGE });
  assert.equal(result.reason, 'requested');
  return result.record!;
}

test('replay: tampered decided events are rejected with stable reasons and stay pending', () => withFlow(async (state, flow, time) => {
  const record = await requestedRecord(flow);
  const base = {
    approval_request_id: 'apr-r', binding_hash: record.binding_hash, decision: 'deny',
    decided_by: 'owner-user', decided_at: time.now().toISOString(), action_hash: null,
  };
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...base, binding_hash: 'f'.repeat(64) }, 'binding_mismatch'],
    [{ ...base, decided_by: 'agent-ceo' }, 'self_approval'],
    [{ ...base, decided_at: new Date(Date.parse(record.requested_at) - 1).toISOString() }, 'approval_window'],
    [{ ...base, decided_at: record.expires_at }, 'approval_window'],
    [{ ...base, decision: 'maybe' }, 'malformed'],
    [{ ...base, decision: 'APPROVE' }, 'malformed'],
    [{ ...base, decision: 'approve', action_hash: 'xyz' }, 'malformed'],
    [{ ...base, decision: 'approve', action_hash: 'A'.repeat(64) }, 'malformed'],
    [{ binding_hash: record.binding_hash, decision: 'deny', decided_by: 'owner-user', decided_at: base.decided_at, action_hash: null }, 'malformed'],
  ];
  let index = 0;
  for (const [payload, reason] of cases) {
    await appendLedgerEvent(state, decidedEvent(payload, `forged-${index++}`));
    const reopened = await reopen(state, time);
    assert.equal(reopened.get('apr-r')?.state, 'pending', reason);
    assert.equal(reopened.rejections.at(-1)?.reason, reason);
    assert.equal((await reopened.consume('apr-r', HASH_A)).reason, 'not_pending');
  }
}));

test('replay: out-of-order and duplicated events keep the first valid transition only', () => withFlow(async (state, flow, time) => {
  const record = await requestedRecord(flow);
  // decided for an unknown id, before anything else could apply.
  await appendLedgerEvent(state, decidedEvent({
    approval_request_id: 'apr-nope', binding_hash: HASH_A, decision: 'deny',
    decided_by: 'owner-user', decided_at: time.now().toISOString(), action_hash: null,
  }, 'forged-unknown'));
  // consumed before any approval.
  await appendLedgerEvent(state, {
    event_type: APPROVAL_CONSUMED_EVENT, workspace_id: 'workspace-a', actor_type: 'system', actor_id: 'gubern-gateway',
    idempotency_key: 'approval-consumed:apr-r', payload: { approval_request_id: 'apr-r', action_hash: HASH_A },
  });
  // duplicate requested with the same id.
  await appendLedgerEvent(state, {
    event_type: APPROVAL_REQUESTED_EVENT, workspace_id: 'workspace-a', actor_type: 'agent', actor_id: 'agent-ceo',
    idempotency_key: 'approval-requested:apr-r-again',
    payload: {
      approval_request_id: 'apr-r', domain: record.domain, risk_level: record.risk_level, resource: record.resource,
      tool: record.tool, operation: record.operation, agent_id: record.agent_id, binding_hash: record.binding_hash,
      payload_hash: record.payload_hash, action_idempotency_key: record.idempotency_key,
      requested_at: record.requested_at, expires_at: record.expires_at, session_id: LINEAGE.session_id,
      incarnation: LINEAGE.incarnation, turn_seq: LINEAGE.turn_seq,
    },
  });
  // first decision (deny) applies; second decision for the same id does not.
  const at = time.now().toISOString();
  await appendLedgerEvent(state, decidedEvent({
    approval_request_id: 'apr-r', binding_hash: record.binding_hash, decision: 'deny',
    decided_by: 'owner-user', decided_at: at, action_hash: null,
  }, 'forged-deny'));
  await appendLedgerEvent(state, decidedEvent({
    approval_request_id: 'apr-r', binding_hash: record.binding_hash, decision: 'approve',
    decided_by: 'owner-user', decided_at: at, action_hash: HASH_A,
  }, 'forged-approve'));
  // expiry after a terminal state is not open.
  await appendLedgerEvent(state, {
    event_type: APPROVAL_EXPIRED_EVENT, workspace_id: 'workspace-a', actor_type: 'system', actor_id: 'gubern-gateway',
    idempotency_key: 'approval-expired:apr-r',
    payload: { approval_request_id: 'apr-r', expires_at: record.expires_at, expired_at: record.expires_at },
  });

  const reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-r')?.state, 'denied');
  assert.deepEqual(reopened.rejections.map((r) => r.reason), ['not_found', 'not_approved', 'duplicate_request', 'not_pending', 'not_open']);
  assert.equal((await reopened.consume('apr-r', HASH_A)).reason, 'not_pending');
}));

test('replay: forged requested events outside the TTL/risk/lineage envelope are malformed', async () => {
  const variants: Array<[string, (payload: Record<string, unknown>) => Record<string, unknown>, string]> = [
    ['ttl 29s', (p) => ({ ...p, expires_at: new Date(Date.parse(p.requested_at as string) + 29_000).toISOString() }), 'ttl_out_of_range'],
    ['ttl 15min+1ms', (p) => ({ ...p, expires_at: new Date(Date.parse(p.requested_at as string) + 900_001).toISOString() }), 'ttl_out_of_range'],
    ['risk L2', (p) => ({ ...p, risk_level: 'L2' }), 'malformed'],
    ['turn_seq 0', (p) => ({ ...p, turn_seq: 0 }), 'malformed'],
    ['turn_seq 1.5', (p) => ({ ...p, turn_seq: 1.5 }), 'malformed'],
    ['turn_seq string', (p) => ({ ...p, turn_seq: '3' }), 'malformed'],
    ['binding uppercase', (p) => ({ ...p, binding_hash: 'A'.repeat(64) }), 'malformed'],
    ['payload_hash short', (p) => ({ ...p, payload_hash: 'abc' }), 'malformed'],
    ['session not uuid', (p) => ({ ...p, session_id: 'not-a-uuid' }), 'malformed'],
  ];
  for (const [label, mutate, reason] of variants) {
    await withFlow(async (state, _flow, time) => {
      const now = time.now().toISOString();
      const payload = mutate({
        approval_request_id: 'apr-f', domain: 'tenant', risk_level: 'L3', resource: 'dialogix://tenant-a/customers',
        tool: 'message.email', operation: 'write', agent_id: 'agent-ceo', binding_hash: HASH_A,
        payload_hash: 'b'.repeat(64), action_idempotency_key: 'idem-l3-1', requested_at: now,
        expires_at: new Date(time.now().getTime() + 600_000).toISOString(), session_id: LINEAGE.session_id,
        incarnation: LINEAGE.incarnation, turn_seq: LINEAGE.turn_seq,
      });
      await appendLedgerEvent(state, {
        event_type: APPROVAL_REQUESTED_EVENT, workspace_id: 'workspace-a', actor_type: 'agent', actor_id: 'agent-ceo',
        idempotency_key: 'approval-requested:apr-f', payload: payload as never,
      });
      const reopened = await reopen(state, time);
      assert.equal(reopened.get('apr-f'), null, label);
      assert.deepEqual(reopened.rejections.map((r) => r.reason), [reason], label);
    });
  }
});

test('replay: a well-formed forged request becomes pending but can never be decided via the API (ledger-trust boundary)', () => withFlow(async (state, _flow, time) => {
  const fx = fixture('L3');
  await appendLedgerEvent(state, {
    event_type: APPROVAL_REQUESTED_EVENT, workspace_id: 'workspace-a', actor_type: 'agent', actor_id: 'agent-ceo',
    idempotency_key: 'approval-requested:apr-fake',
    payload: {
      approval_request_id: 'apr-fake', domain: 'tenant', risk_level: 'L3', resource: 'dialogix://tenant-a/customers',
      tool: 'message.email', operation: 'write', agent_id: 'agent-ceo', binding_hash: HASH_A,
      payload_hash: 'b'.repeat(64), action_idempotency_key: 'idem-l3-1',
      requested_at: time.now().toISOString(), expires_at: new Date(time.now().getTime() + 600_000).toISOString(),
      session_id: LINEAGE.session_id, incarnation: LINEAGE.incarnation, turn_seq: LINEAGE.turn_seq,
    },
  });
  const reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-fake')?.state, 'pending');
  // The recomputed binding of any real request differs from the forged hash: fail-closed.
  const decided = await reopened.decide({
    approval_request_id: 'apr-fake', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx,
  });
  assert.equal(decided.reason, 'binding_mismatch');
  assert.equal(reopened.get('apr-fake')?.state, 'pending');
}));

test('replay: premature expiry rejected, expiry at the exact deadline accepted, unknown approval.* event rejected', () => withFlow(async (state, flow, time) => {
  const record = await requestedRecord(flow);
  const expired = (expiredAt: string, key: string) => appendLedgerEvent(state, {
    event_type: APPROVAL_EXPIRED_EVENT, workspace_id: 'workspace-a', actor_type: 'system', actor_id: 'gubern-gateway',
    idempotency_key: key, payload: { approval_request_id: 'apr-r', expires_at: record.expires_at, expired_at: expiredAt },
  });
  await expired(new Date(Date.parse(record.expires_at) - 1).toISOString(), 'forged-premature');
  let reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-r')?.state, 'pending');
  assert.deepEqual(reopened.rejections.map((r) => r.reason), ['premature_expiry']);

  await appendLedgerEvent(state, {
    event_type: 'approval.frobnicate' as never, workspace_id: 'workspace-a', actor_type: 'system', actor_id: 'x',
    idempotency_key: 'approval-frobnicate:1', payload: { approval_request_id: 'apr-r' },
  });
  await expired(record.expires_at, 'approval-expired:apr-r');
  reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-r')?.state, 'expired');
  assert.deepEqual(reopened.rejections.map((r) => r.reason), ['premature_expiry', 'unknown_event']);
}));

test('replay: a second consumed event for the same approval is rejected as not_approved', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L3');
  await flow.request({ approval_request_id: 'apr-c2', ...fx, lineage: LINEAGE });
  const approved = await flow.decide({ approval_request_id: 'apr-c2', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx });
  assert.equal(approved.reason, 'approved');
  const actionHash = approved.approval!.action_hash;
  assert.equal((await flow.consume('apr-c2', actionHash)).reason, 'consumed');
  // Forged replay of a second consumption under a fresh idempotency key.
  await appendLedgerEvent(state, {
    event_type: APPROVAL_CONSUMED_EVENT, workspace_id: 'workspace-a', actor_type: 'system', actor_id: 'gubern-gateway',
    idempotency_key: 'approval-consumed:apr-c2-again', payload: { approval_request_id: 'apr-c2', action_hash: actionHash },
  });
  const reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-c2')?.state, 'consumed');
  assert.deepEqual(reopened.rejections.map((r) => r.reason), ['not_approved']);
  assert.equal((await reopened.consume('apr-c2', actionHash)).reason, 'already_consumed');
}));

test('direct API: structurally impossible inputs fail closed without raw escapes', () => withFlow(async (_state, flow) => {
  const fx = fixture('L3');
  await requestedRecord(flow);
  const sparseLineage = { session_id: LINEAGE.session_id, incarnation: LINEAGE.incarnation } as ApprovalLineage;
  assert.equal((await flow.request({ approval_request_id: 'apr-x', ...fx, lineage: sparseLineage })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'apr-x', ...fx, lineage: { ...LINEAGE, turn_seq: 1.5 } })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'apr-x', ...fx, lineage: LINEAGE, ttl_ms: Number.NaN })).reason, 'invalid_request');
  assert.equal((await flow.request({ approval_request_id: 'a'.repeat(65), ...fx, lineage: LINEAGE })).reason, 'invalid_request');
  assert.equal((await flow.decide(null as never)).reason, 'invalid_request');
  assert.equal((await flow.decide({
    approval_request_id: 'apr-r', decision: 'APPROVE' as never, decided_by: 'owner-user', lineage: LINEAGE, ...fx,
  })).reason, 'invalid_request');
  assert.equal((await flow.decide({
    approval_request_id: 'apr-r', decision: 'approve', decided_by: 'Owner-User', lineage: LINEAGE, ...fx,
  })).reason, 'invalid_request');
  assert.equal((await flow.consume('apr-r', 'A'.repeat(64))).reason, 'invalid_request');
  assert.equal((await flow.consume('apr-r', HASH_A.slice(0, 63))).reason, 'invalid_request');
  assert.equal(flow.get('apr-r')?.state, 'pending', 'nothing was decided or consumed');
}));

test('direct API: L3 ignores a garbage signature; L4 deny needs none; re-request keeps the original lineage', () => withFlow(async (_state, flow) => {
  const fx3 = fixture('L3');
  const rec3 = (await flow.request({ approval_request_id: 'apr-g3', ...fx3, lineage: LINEAGE })).record!;
  const again = await flow.request({
    approval_request_id: 'apr-g3', ...fx3, lineage: { ...LINEAGE, turn_seq: 99 }, ttl_ms: 60_000,
  });
  assert.equal(again.reason, 'requested');
  assert.equal(again.record?.lineage.turn_seq, LINEAGE.turn_seq, 'original lineage kept');
  assert.equal(again.record?.expires_at, rec3.expires_at, 'original deadline kept');

  const approved = await flow.decide({
    approval_request_id: 'apr-g3', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx3,
    signature: { key_id: 'nope', signature: 'not-base64!' },
  });
  assert.equal(approved.reason, 'approved', 'L3 does not consult the signature at all');

  const fx4 = fixture('L4');
  await flow.request({ approval_request_id: 'apr-g4', ...fx4, lineage: LINEAGE });
  assert.equal((await flow.decide({
    approval_request_id: 'apr-g4', decision: 'deny', decided_by: 'owner-user', lineage: LINEAGE, ...fx4,
  })).reason, 'denied');
}));

test('two instances deciding concurrently with the identical decision: both return the approval, consumption stays single-use', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L3');
  await flow.request({ approval_request_id: 'apr-cc', ...fx, lineage: LINEAGE });
  const other = await reopen(state, time);
  const decide = (instance: DurableApprovalFlow) => instance.decide({
    approval_request_id: 'apr-cc', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx,
  });
  const [first, second] = await Promise.all([decide(flow), decide(other)]);
  // Same frozen clock + same decision => identical ledger payload: the second append is an
  // idempotent duplicate (retry semantics), not a second recorded decision.
  assert.deepEqual([first.reason, second.reason].sort(), ['approved', 'approved']);
  assert.equal(first.approval!.action_hash, second.approval!.action_hash);
  const reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-cc')?.state, 'approved');
  assert.deepEqual(reopened.rejections, []);
  assert.equal((await reopened.consume('apr-cc', first.approval!.action_hash)).reason, 'consumed');
  assert.equal((await reopened.consume('apr-cc', first.approval!.action_hash)).reason, 'already_consumed');
}));

test('persisted ledger: sync divergence after truncation and byte tampering fail closed with stable PT errors', () => withFlow(async (state, flow, time) => {
  const fx = fixture('L3');
  await flow.request({ approval_request_id: 'apr-t1', ...fx, lineage: LINEAGE });
  await flow.request({ approval_request_id: 'apr-t2', ...fx, lineage: LINEAGE });
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const original = await readFile(ledgerPath, 'utf8');
  const lines = original.trimEnd().split('\n');
  assert.equal(lines.length, 2);

  // Truncate to a valid prefix: the live instance refuses to continue from a diverged ledger.
  await writeFile(ledgerPath, lines[0] + '\n');
  await assert.rejects(flow.sync(), /divergiu/);
  const reopened = await reopen(state, time);
  assert.equal(reopened.get('apr-t1')?.state, 'pending');
  assert.equal(reopened.get('apr-t2'), null, 'truncated record is gone, never resurrected');

  // Tamper one payload byte: chain verification refuses the whole ledger.
  await writeFile(ledgerPath, original.replace('agent-ceo', 'agent-cex'));
  await assert.rejects(reopen(state, time), /Hash inválido/);
}));

test('[ABERTA] direct-surface raw escapes and RegExp coercions are pinned, not fixed (Block B)', async () => {
  // (1) request(null/undefined) throws TypeError cru before the typeof guard.
  await withFlow(async (_state, flow) => {
    await assert.rejects(flow.request(null as never), TypeError);
    await assert.rejects(flow.request(undefined as never), TypeError);
  });

  // (2) An impossible clock makes request() throw RangeError from toISOString.
  {
    const state = await mkdtemp(join(tmpdir(), 'gubern-approval-flow-chaos-'));
    try {
      const flow = await DurableApprovalFlow.open(state, { registry: REGISTRY, now: () => new Date(Number.NaN) });
      await assert.rejects(flow.request({ approval_request_id: 'apr-nc', ...fixture('L3'), lineage: LINEAGE }), RangeError);
    } finally { await rm(state, { recursive: true, force: true }); }
  }

  // (3) L4 approval with a null registry escapes TypeError cru; the record stays pending
  //     and deny (which never touches the registry) still works on such an instance.
  {
    const state = await mkdtemp(join(tmpdir(), 'gubern-approval-flow-chaos-'));
    const time = clock();
    try {
      const flow = await DurableApprovalFlow.open(state, { registry: null as never, now: time.now });
      const fx = fixture('L4');
      const record = (await flow.request({ approval_request_id: 'apr-nr', ...fx, lineage: LINEAGE })).record!;
      const signature = signActionApproval(record, 'owner-user', 'owner-key-1', owner.privateKey);
      await assert.rejects(flow.decide({
        approval_request_id: 'apr-nr', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx, signature,
      }), TypeError);
      assert.equal(flow.get('apr-nr')?.state, 'pending');
      assert.equal((await flow.decide({
        approval_request_id: 'apr-nr', decision: 'deny', decided_by: 'owner-user', lineage: LINEAGE, ...fx,
      })).reason, 'denied');
    } finally { await rm(state, { recursive: true, force: true }); }
  }

  // (4) RegExp.test coerces non-strings: numeric ids pass the ID shape check (fail-closed
  //     outcomes, but through coercion, not type checks); signActionApproval signs with a
  //     coerced keyId, and the decision verifier then refuses it by typeof.
  await withFlow(async (_state, flow) => {
    const fx = fixture('L3');
    assert.equal((await flow.request({ approval_request_id: 123 as never, ...fx, lineage: LINEAGE })).reason, 'binding_mismatch');
    assert.equal(flow.get('123'), null);
    assert.equal(flow.get(123 as never), null);
    assert.equal((await flow.decide({
      approval_request_id: 123 as never, decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx,
    })).reason, 'not_found');
    assert.equal((await flow.consume(123 as never, HASH_A)).reason, 'not_found');
    assert.equal((await flow.consume('apr-r', 123 as never)).reason, 'invalid_request');

    const fx4 = fixture('L4');
    const record = (await flow.request({ approval_request_id: 'apr-co', ...fx4, lineage: LINEAGE })).record!;
    const coerced = signActionApproval(record, 'owner-user', 123 as never, owner.privateKey);
    assert.equal(coerced.key_id as unknown, 123);
    assert.equal((await flow.decide({
      approval_request_id: 'apr-co', decision: 'approve', decided_by: 'owner-user', lineage: LINEAGE, ...fx4,
      signature: coerced as never,
    })).reason, 'signature_invalid');
  });

  // (5) signActionApproval: null key escapes TypeError cru; RSA key / malformed keyId throw stable PT Error.
  await withFlow(async (_state, flow) => {
    const fx4 = fixture('L4');
    const record = (await flow.request({ approval_request_id: 'apr-sk', ...fx4, lineage: LINEAGE })).record!;
    assert.throws(() => signActionApproval(record, 'owner-user', 'owner-key-1', null as never), TypeError);
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    assert.throws(() => signActionApproval(record, 'owner-user', 'owner-key-1', rsa.privateKey), /^Error: Chave de assinatura inválida\./);
    assert.throws(() => signActionApproval(record, 'owner-user', 'Bad Key', owner.privateKey), /^Error: Chave de assinatura inválida\./);
    assert.throws(() => signActionApproval(record, 'owner-user', '', owner.privateKey), /^Error: Chave de assinatura inválida\./);
  });
});
