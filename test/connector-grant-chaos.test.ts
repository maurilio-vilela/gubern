import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthorizationGateway } from '../src/authorization-gateway.js';
import {
  parseApproverRegistry,
  signGrantApproval,
  verifyGrantApprovalSignature,
  type ApproverRegistry,
} from '../src/approver-signature.js';
import {
  ConnectorGrantStore,
  MAX_GRANT_TTL_MS,
  createGrantIssuanceApproval,
  grantIssuanceHash,
  type ConnectorGrantIssuance,
  type GrantIssuanceApproval,
} from '../src/connector-grants.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import {
  DurableConnectorGrantStore,
  GRANT_ISSUED_EVENT,
  GRANT_REVOKED_EVENT,
} from '../src/durable-connector-grants.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

// C6-20 (Bloco B — SOMENTE TESTES, nenhum src/ alterado). Cobertura nominal e de caos já
// existente (connector-grants, durable-connector-grants, approver-signature) não é refeita.
// Achados [ABERTA] para decisão humana, pinados pelo comportamento atual:
// (1) scopes esparsos e domain-objeto com toString fazem issue() escapar com Error PT
//     "Payload contém valor não serializável." em vez de devolver resultado deny auditado;
// (2) timestamp com mês inexistente (2026-13-…) escapa como RangeError cru de
//     grantIssuanceHash direto e de parseApproverRegistry (revoked_at); via issue() nega;
// (3) verifyGrantApprovalSignature: registry null -> TypeError cru; `at` inválido e
//     revoked_at forjado não-canônico ignoram a revogação da chave (fail-open só com
//     registro/relógio forjados pela superfície direta);
// (4) signGrantApproval coage keyId não-string ("123"/null passam no regex via String());
//     chave null -> TypeError cru; assinatura base64 sem padding é aceita (mesmos bytes).
// Observação de fronteira: restoreIssued é API de chamador confiável — limpa campos de
// revogação e não revalida hash/assinatura (a camada durável verifica antes de chamar).

const NOW = new Date('2026-12-15T22:00:00.000Z');
const BEFORE = '2026-12-15T21:00:00.000Z';
const AFTER = '2026-12-15T23:00:00.000Z';

function clock(start: Date = NOW): { now: () => Date; set: (value: string) => void } {
  let current = start;
  return { now: () => current, set: (value) => { current = new Date(value); } };
}

const CONNECTOR: ConnectorDefinition = {
  id: 'connection-dialogix-a',
  workspace_id: 'workspace-a',
  system_id: 'dialogix',
  display_name: 'Dialogix tenant A',
  interface: 'mcp',
  authority_domain: 'product_workspace',
  data_classification: 'confidential',
  risk_level: 'L2',
  declared_read_actions: ['customer.records.read'],
  declared_write_actions: ['customer.records.write'],
  requires_human_approval: true,
  status: 'proposed',
};

function issuance(overrides: Partial<ConnectorGrantIssuance> = {}): ConnectorGrantIssuance {
  return {
    version: 1,
    grant_id: 'grant-operational',
    connection_id: 'connection-dialogix-a',
    secret_ref: 'vault:dialogix/tenant-a/operational',
    not_before: BEFORE,
    expires_at: AFTER,
    issuer: 'https://issuer.dialogix.example',
    audience: 'dialogix-operational',
    resource: 'dialogix://tenant-a/customers',
    provider_scopes: ['customer.records.read', 'customer.records.write'],
    agent_id: 'agent-ceo',
    sponsor_id: 'owner-user',
    domain: 'tenant',
    product_id: 'dialogix',
    tenant_id: 'tenant-a',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    requested_by: 'agent-ceo',
    ...overrides,
  };
}

function approve(target: ConnectorGrantIssuance, overrides: Partial<GrantIssuanceApproval> = {}): GrantIssuanceApproval {
  return {
    ...createGrantIssuanceApproval({
      issuance: target,
      approval_id: 'approval-issue-1',
      approved_by: 'owner-user',
      approved_at: '2026-12-15T21:55:00.000Z',
      expires_at: '2026-12-15T22:15:00.000Z',
    }),
    ...overrides,
  };
}

function freshStore(): ConnectorGrantStore {
  return new ConnectorGrantStore({ now: () => NOW });
}

test('connector-grants: temporal boundaries are exact (TTL 30d, expiry == now, approval window)', () => {
  const exactTtl = new Date(Date.parse(BEFORE) + MAX_GRANT_TTL_MS).toISOString();
  const plusOne = new Date(Date.parse(BEFORE) + MAX_GRANT_TTL_MS + 1).toISOString();
  for (const [expires, reason] of [[exactTtl, 'issued'], [plusOne, 'validity_invalid']] as const) {
    const store = freshStore();
    const target = issuance({ expires_at: expires });
    assert.equal(store.issue(target, CONNECTOR, approve(target)).reason, reason, expires);
  }
  const expiresNow = issuance({ expires_at: NOW.toISOString() });
  assert.equal(freshStore().issue(expiresNow, CONNECTOR, approve(expiresNow)).reason, 'validity_invalid');
  const startsNow = issuance({ not_before: NOW.toISOString() });
  const starting = freshStore();
  assert.equal(starting.issue(startsNow, CONNECTOR, approve(startsNow)).reason, 'issued');
  assert.equal(starting.statusOf('grant-operational'), 'active');
  const future = issuance({ not_before: '2026-12-15T23:30:00.000Z', expires_at: '2026-12-16T00:30:00.000Z' });
  const pending = freshStore();
  assert.equal(pending.issue(future, CONNECTOR, approve(future)).reason, 'issued');
  assert.equal(pending.statusOf('grant-operational'), 'pending');

  const target = issuance();
  // Janela de aprovação de exatamente 60 min passa na checagem de janela, mas expira em `now`.
  const window60 = approve(target, { approved_at: '2026-12-15T21:00:00.000Z', expires_at: '2026-12-15T22:00:00.000Z' });
  assert.equal(freshStore().issue(target, CONNECTOR, window60).reason, 'approval_expired');
  const window60plus = approve(target, { approved_at: '2026-12-15T20:59:59.999Z', expires_at: '2026-12-15T22:00:00.000Z' });
  assert.equal(freshStore().issue(target, CONNECTOR, window60plus).reason, 'approval_invalid');
  const approvedNow = approve(target, { approved_at: NOW.toISOString(), expires_at: '2026-12-15T22:30:00.000Z' });
  assert.equal(freshStore().issue(target, CONNECTOR, approvedNow).reason, 'issued');
  const upperHash = approve(target);
  const upper = { ...upperHash, issuance_hash: upperHash.issuance_hash.toUpperCase() };
  assert.equal(freshStore().issue(target, CONNECTOR, upper).reason, 'approval_invalid');
});

test('connector-grants: malformed issuance fields deny with stable reasons and store nothing', () => {
  const cases: Array<[string, ConnectorGrantIssuance, string]> = [
    ['issuer 513 chars', issuance({ issuer: 'i'.repeat(513) }), 'invalid_issuance'],
    ['scopes 65', issuance({ provider_scopes: Array.from({ length: 65 }, (_, i) => 'a' + i + '.read') }), 'invalid_issuance'],
    ['scope uppercase', issuance({ provider_scopes: ['Customer.Records.Read'] }), 'invalid_issuance'],
    ['domain number', issuance({ domain: 123 as never }), 'invalid_issuance'],
    ['month 13 timestamp', issuance({ expires_at: '2026-13-15T23:00:00.000Z' }), 'invalid_issuance'],
    ['secret in resource', issuance({ resource: 'dialogix://x password=hunter2' }), 'plaintext_secret_denied'],
    ['url credentials in issuer', issuance({ issuer: 'https://user:pass@issuer.example' }), 'plaintext_secret_denied'],
  ];
  for (const [label, target, reason] of cases) {
    const store = freshStore();
    const result = store.issue(target, CONNECTOR, undefined);
    assert.equal(result.ok, false, label);
    assert.equal(result.reason, reason, label);
    assert.equal(store.get('grant-operational'), null, label);
  }
  const ok512 = issuance({ issuer: 'i'.repeat(512) });
  assert.equal(freshStore().issue(ok512, CONNECTOR, approve(ok512)).reason, 'issued');
  // [ABERTA] hash direto com mês inexistente escapa RangeError cru (via issue nega acima).
  assert.throws(() => grantIssuanceHash(issuance({ expires_at: '2026-13-15T23:00:00.000Z' })), RangeError);
});

test('connector-grants: sparse scopes and coercible domain object escape issue() without storing [ABERTA]', () => {
  const base = issuance();
  const approval = approve(base);
  const sparse = ['customer.records.read'];
  sparse[2] = 'customer.records.write';
  const sparseTarget = issuance({ provider_scopes: sparse as string[] });
  const storeA = freshStore();
  assert.throws(() => storeA.issue(sparseTarget, CONNECTOR, approval), /Payload contém valor não serializável/);
  assert.equal(storeA.get('grant-operational'), null);
  const coerced = issuance({ domain: { toString: () => 'tenant' } as never });
  const storeB = freshStore();
  assert.throws(() => storeB.issue(coerced, CONNECTOR, approval), /Payload contém valor não serializável/);
  assert.equal(storeB.get('grant-operational'), null);
});

test('connector-grants: reissue of revoked/expired grant returns the existing record, never resurrects', () => {
  const time = clock();
  const store = new ConnectorGrantStore({ now: time.now });
  const target = issuance();
  assert.equal(store.issue(target, CONNECTOR, approve(target)).reason, 'issued');
  store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation' });
  const again = store.issue(target, CONNECTOR, undefined);
  assert.equal(again.ok, true);
  assert.equal(again.reason, 'already_issued');
  assert.equal(again.grant?.revoked_at, '2026-12-15T22:00:00.000Z');
  assert.equal(store.statusOf('grant-operational'), 'revoked');
  const changed = issuance({ department_id: 'marketing' });
  assert.equal(store.issue(changed, CONNECTOR, approve(changed)).reason, 'grant_conflict');

  const time2 = clock();
  const store2 = new ConnectorGrantStore({ now: time2.now });
  store2.issue(target, CONNECTOR, approve(target));
  time2.set(AFTER);
  const expiredAgain = store2.issue(target, CONNECTOR, undefined);
  assert.equal(expiredAgain.reason, 'already_issued');
  assert.equal(store2.statusOf('grant-operational'), 'expired');
});

test('connector-grants: revocation memory, connection sweep guards and listener validation', () => {
  const store = freshStore();
  const target = issuance();
  store.issue(target, CONNECTOR, approve(target));
  store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation' });
  const second = store.revoke({ grant_id: 'grant-operational', revoked_by: 'agent-ceo', reason: 'policy_change' });
  assert.equal(second.reason, 'already_revoked');
  assert.equal(second.grant?.revocation_reason, 'rotation');
  assert.equal(second.grant?.revoked_by, 'owner-user');
  assert.equal(store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'ROTATION' }).reason, 'invalid_revocation');
  assert.throws(() => store.revokeConnection('Bad Id', 'owner-user'), /Conexão ou identidade inválida/);
  assert.deepEqual(freshStore().revokeConnection('connection-dialogix-a', 'owner-user'), []);
  assert.throws(() => store.onInvalidate('x' as never), /Listener de invalidação inválido/);
  assert.throws(() => freshStore().gatewayGrants(123 as never), /Workspace inválido/);
  assert.equal(store.get(123 as never), null);
  assert.equal(store.statusOf(null as never), null);
});

test('connector-grants: sweep fires exactly once at expiry and never for revoked grants', () => {
  const time = clock();
  const store = new ConnectorGrantStore({ now: time.now });
  const target = issuance();
  store.issue(target, CONNECTOR, approve(target));
  time.set(AFTER);
  assert.equal(store.sweepExpired().length, 1);
  assert.equal(store.sweepExpired().length, 0);
  assert.equal(store.statusOf('grant-operational'), 'expired');

  const store2 = freshStore();
  const time2 = clock();
  const store3 = new ConnectorGrantStore({ now: time2.now });
  store3.issue(target, CONNECTOR, approve(target));
  store3.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation' });
  time2.set(AFTER);
  assert.deepEqual(store3.sweepExpired(), []);
  assert.equal(store2.statusOf('grant-operational'), null);
});

test('connector-grants: checkIssue stores nothing but audits; capacity caps at 4096', () => {
  const store = freshStore();
  const target = issuance();
  const bad = store.issue(issuance({ grant_id: 'BAD' }), CONNECTOR, undefined);
  assert.equal(bad.reason, 'invalid_issuance');
  const checked = store.checkIssue(target, CONNECTOR, approve(target));
  assert.equal(checked.reason, 'issued');
  assert.equal(store.get('grant-operational'), null);
  assert.deepEqual(store.auditLog.map((e) => e.operation + ':' + e.reason), ['issue:invalid_issuance', 'check:issued']);
  assert.ok(Object.isFrozen(store.auditLog));

  const capped = freshStore();
  const record = {
    ...target, issuance_hash: grantIssuanceHash(target), issued_at: BEFORE,
    approved_by: 'owner-user', revoked_at: null, revoked_by: null, revocation_reason: null,
  };
  let restored = 0;
  for (let i = 0; i < 4096; i += 1) if (capped.restoreIssued({ ...record, grant_id: 'g' + i })) restored += 1;
  assert.equal(restored, 4096);
  assert.equal(capped.restoreIssued({ ...record, grant_id: 'g-extra' }), false);
  const fresh = issuance({ grant_id: 'grant-new' });
  assert.equal(capped.issue(fresh, CONNECTOR, approve(fresh)).reason, 'capacity_exceeded');
});

test('connector-grants: restoreIssued clears revocation fields (trusted-caller contract)', () => {
  const store = freshStore();
  const target = issuance();
  const restored = store.restoreIssued({
    ...target, issuance_hash: grantIssuanceHash(target), issued_at: BEFORE, approved_by: 'owner-user',
    revoked_at: BEFORE, revoked_by: 'owner-user', revocation_reason: 'rotation',
  });
  assert.equal(restored, true);
  assert.equal(store.get('grant-operational')?.revoked_at, null);
  assert.equal(store.get('grant-operational')?.revocation_reason, null);
  assert.equal(store.statusOf('grant-operational'), 'active');
});

// --- approver-signature (superfície direta além da suíte nominal) ---

const kp = generateKeyPairSync('ed25519');
const kpOther = generateKeyPairSync('ed25519');
const PUB = kp.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const SIG_AT = new Date('2026-12-16T10:05:00.000Z');
const APPROVAL = {
  approval_id: 'approval-1', approver_type: 'human' as const, approved_by: 'owner-user',
  approved_at: '2026-12-16T10:00:00.000Z', expires_at: '2026-12-16T10:30:00.000Z',
  issuance_hash: 'a'.repeat(64),
};

function sigRegistry(revokedAt: string | null = null): ApproverRegistry {
  return parseApproverRegistry({
    version: 1,
    approvers: [{ approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: PUB, revoked_at: revokedAt }],
  });
}

test('approver-signature: cross-key, replayed and tampered approvals fail closed', () => {
  const signed = signGrantApproval(APPROVAL, 'owner-key-1', kp.privateKey);
  const wrongKey = signGrantApproval(APPROVAL, 'owner-key-1', kpOther.privateKey);
  assert.equal(verifyGrantApprovalSignature(wrongKey, sigRegistry(), SIG_AT).reason, 'signature_invalid');
  const replayed = { approval: { ...APPROVAL, approval_id: 'approval-2' }, key_id: signed.key_id, signature: signed.signature };
  assert.equal(verifyGrantApprovalSignature(replayed, sigRegistry(), SIG_AT).reason, 'signature_invalid');
  const extraInside = { approval: { ...APPROVAL, extra: 1 }, key_id: signed.key_id, signature: signed.signature };
  assert.equal(verifyGrantApprovalSignature(extraInside as never, sigRegistry(), SIG_AT).reason, 'signature_invalid');
  const numericApprover = { approval: { ...APPROVAL, approved_by: 42 }, key_id: signed.key_id, signature: signed.signature };
  assert.equal(verifyGrantApprovalSignature(numericApprover as never, sigRegistry(), SIG_AT).reason, 'approver_mismatch');
});

test('approver-signature: registry boundaries (64 ok, 65 denied, sparse/whitespace denied, two keys per approver)', () => {
  const entry = (i: number) => ({ approver_id: 'owner-user', key_id: 'key-' + i, public_key_spki_base64: PUB, revoked_at: null });
  assert.equal(parseApproverRegistry({ version: 1, approvers: Array.from({ length: 64 }, (_, i) => entry(i)) }).keys.size, 64);
  assert.throws(() => parseApproverRegistry({ version: 1, approvers: Array.from({ length: 65 }, (_, i) => entry(i)) }), /Registro de aprovadores inválido/);
  const sparse: unknown[] = [entry(0)];
  sparse[2] = entry(0);
  assert.throws(() => parseApproverRegistry({ version: 1, approvers: sparse }), /Entrada do registro de aprovadores inválida/);
  const spaced = { ...entry(0), public_key_spki_base64: PUB.slice(0, 10) + ' ' + PUB.slice(10) };
  assert.throws(() => parseApproverRegistry({ version: 1, approvers: [spaced] }), /Entrada do registro de aprovadores inválida/);
  assert.equal(parseApproverRegistry({ version: 1, approvers: [entry(0), entry(1)] }).keys.size, 2);
  // [ABERTA] revoked_at com mês inexistente escapa RangeError cru em vez do Error PT do registro.
  const badDate = { ...entry(0), revoked_at: '2026-13-16T10:00:00.000Z' };
  assert.throws(() => parseApproverRegistry({ version: 1, approvers: [badDate] }), RangeError);
});

test('approver-signature: direct-surface anomalies pinned as [ABERTA] findings', () => {
  const signed = signGrantApproval(APPROVAL, 'owner-key-1', kp.privateKey);
  // Base64 sem padding decodifica para os mesmos 64 bytes e verifica.
  const stripped = { ...signed, signature: signed.signature.replace(/=+$/, '') };
  assert.equal(verifyGrantApprovalSignature(stripped, sigRegistry(), SIG_AT).reason, 'valid');
  // Registro null e chave null escapam TypeError cru.
  assert.throws(() => verifyGrantApprovalSignature(signed, null as never, SIG_AT), TypeError);
  assert.throws(() => signGrantApproval(APPROVAL, 'owner-key-1', null as never), TypeError);
  // keyId não-string é coagido pelo regex (String(123) / String(null) casam o formato de id).
  assert.equal((signGrantApproval(APPROVAL, 123 as never, kp.privateKey) as { key_id: unknown }).key_id, 123);
  assert.equal((signGrantApproval(APPROVAL, null as never, kp.privateKey) as { key_id: unknown }).key_id, null);
  // `at` inválido ignora a revogação; revoked_at forjado não-canônico também.
  const revoked = sigRegistry('2026-12-16T10:00:00.000Z');
  assert.equal(verifyGrantApprovalSignature(signed, revoked, new Date('invalid')).reason, 'valid');
  const forged = {
    keys: new Map([['owner-key-1', {
      approver_id: 'owner-user', key_id: 'owner-key-1', public_key: kp.publicKey, revoked_at: 'garbage',
    }]]),
  };
  assert.equal(verifyGrantApprovalSignature(signed, forged as never, SIG_AT).reason, 'valid');
});

// --- durable-connector-grants (replay adulterado) ---

const RNOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const rat = (ms: number): string => new Date(RNOW.getTime() + ms).toISOString();
const MINUTE = 60_000;

function durableIssuance(overrides: Partial<ConnectorGrantIssuance> = {}): ConnectorGrantIssuance {
  return issuance({
    not_before: rat(-60 * MINUTE), expires_at: rat(60 * MINUTE), ...overrides,
  });
}

function durableSigned(target: ConnectorGrantIssuance, window?: { approved_at: string; expires_at: string }) {
  const approval = createGrantIssuanceApproval({
    issuance: target,
    approval_id: 'approval-' + target.grant_id,
    approved_by: 'owner-user',
    approved_at: window?.approved_at ?? rat(-5 * MINUTE),
    expires_at: window?.expires_at ?? rat(15 * MINUTE),
  });
  return signGrantApproval(approval, 'owner-key-1', kp.privateKey);
}

const DREGISTRY: ApproverRegistry = sigRegistry();
const openDurable = (state: string) => DurableConnectorGrantStore.open(state, { registry: DREGISTRY, now: () => RNOW });

async function withState(fn: (state: string) => Promise<void>): Promise<void> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-connector-grant-chaos-'));
  try { await fn(state); } finally { await rm(state, { recursive: true, force: true }); }
}

function issuedPayloadFrom(target: ConnectorGrantIssuance, signed: ReturnType<typeof durableSigned>) {
  return {
    grant_id: target.grant_id, connection_id: target.connection_id, vault_ref: target.secret_ref,
    not_before: target.not_before, expires_at: target.expires_at, issuer: target.issuer,
    audience: target.audience, resource: target.resource, provider_scopes: [...target.provider_scopes],
    agent_id: target.agent_id, sponsor_id: target.sponsor_id, domain: target.domain,
    product_id: target.product_id, tenant_id: target.tenant_id, workspace_id: target.workspace_id,
    department_id: target.department_id, requested_by: target.requested_by,
    issuance_hash: grantIssuanceHash(target), issued_at: rat(-20 * MINUTE),
    approval_id: signed.approval.approval_id, approved_by: signed.approval.approved_by,
    approved_at: signed.approval.approved_at, approval_expires_at: signed.approval.expires_at,
    approver_key_id: 'owner-key-1', approval_signature: signed.signature,
  };
}

test('durable: replay rejects tampered issuance and forged revocations, grant stays intact', () => withState(async (state) => {
  const writer = await openDurable(state);
  const target = durableIssuance();
  assert.equal((await writer.issue(target, CONNECTOR, durableSigned(target))).reason, 'issued');
  const [first] = await readEventLedger(state);
  const payload = first!.event.payload;

  await appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT, workspace_id: 'workspace-a', actor_type: 'owner',
    actor_id: 'owner-user', idempotency_key: 'chaos-tamper-issuer', occurred_at: rat(0),
    payload: { ...payload, issuer: 'https://evil.example' },
  });
  const afterTamper = await openDurable(state);
  assert.equal(afterTamper.get('grant-operational')?.issuer, 'https://issuer.dialogix.example');
  assert.equal(afterTamper.rejections.at(-1)?.reason, 'issuance_hash_mismatch');

  await appendLedgerEvent(state, {
    event_type: GRANT_REVOKED_EVENT, workspace_id: 'workspace-a', actor_type: 'cli',
    actor_id: 'owner-user', idempotency_key: 'chaos-revoke-unknown',
    payload: { grant_id: 'grant-ghost', issuance_hash: 'a'.repeat(64), revoked_at: rat(0), revoked_by: 'owner-user', reason: 'rotation' },
  });
  const afterGhost = await openDurable(state);
  assert.equal(afterGhost.rejections.at(-1)?.reason, 'grant_not_found');
  assert.equal(afterGhost.get('grant-ghost'), null);

  await appendLedgerEvent(state, {
    event_type: GRANT_REVOKED_EVENT, workspace_id: 'workspace-a', actor_type: 'cli',
    actor_id: 'owner-user', idempotency_key: 'chaos-revoke-wronghash',
    payload: { grant_id: 'grant-operational', issuance_hash: 'b'.repeat(64), revoked_at: rat(0), revoked_by: 'owner-user', reason: 'rotation' },
  });
  const afterWrongHash = await openDurable(state);
  assert.equal(afterWrongHash.rejections.at(-1)?.reason, 'issuance_hash_mismatch');
  assert.equal(afterWrongHash.statusOf('grant-operational'), 'active');

  await appendLedgerEvent(state, {
    event_type: GRANT_REVOKED_EVENT, workspace_id: 'workspace-a', actor_type: 'cli',
    actor_id: 'owner-user', idempotency_key: 'chaos-revoke-badreason',
    payload: { grant_id: 'grant-operational', issuance_hash: String(payload.issuance_hash), revoked_at: rat(0), revoked_by: 'owner-user', reason: 'ROTATION' },
  });
  const afterBadReason = await openDurable(state);
  assert.equal(afterBadReason.rejections.at(-1)?.reason, 'malformed');
  assert.equal(afterBadReason.statusOf('grant-operational'), 'active');

  const rejectionsBefore = afterBadReason.rejections.length;
  await appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT, workspace_id: 'workspace-a', actor_type: 'owner',
    actor_id: 'owner-user', idempotency_key: 'chaos-duplicate-issued', occurred_at: rat(0),
    payload: { ...payload },
  });
  const afterDuplicate = await openDurable(state);
  assert.equal(afterDuplicate.statusOf('grant-operational'), 'active');
  assert.equal(afterDuplicate.rejections.length, rejectionsBefore);
}));

test('durable: expired-approval replay is rejected; issue() path writes nothing', () => withState(async (state) => {
  const target = durableIssuance({ grant_id: 'grant-second' });
  const stale = durableSigned(target, { approved_at: rat(-30 * MINUTE), expires_at: rat(-15 * MINUTE) });
  await appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT, workspace_id: 'workspace-a', actor_type: 'owner',
    actor_id: 'owner-user', idempotency_key: 'chaos-expired-approval', occurred_at: rat(-20 * MINUTE),
    payload: issuedPayloadFrom(target, stale),
  });
  const reopened = await openDurable(state);
  assert.equal(reopened.get('grant-second'), null);
  assert.equal(reopened.rejections.at(-1)?.reason, 'approval_window');
  assert.equal(reopened.gatewayGrants('workspace-a').length, 0);
  const gateway = new AuthorizationGateway({ now: () => RNOW });
  assert.equal(gateway.authorize({
    version: 1,
    policy: {
      policy_id: 'tenant-policy', revision: 1, agent_id: 'agent-ceo', sponsor_id: 'owner-user',
      domain: 'tenant', product_id: 'dialogix', tenant_id: 'tenant-a', workspace_id: 'workspace-a',
      department_id: 'finance', agent_cannot_modify_own_policy: true,
      rules: [{
        connection_id: 'connection-dialogix-a', tool: 'customer.records', operation: 'read',
        purpose: 'customer-support', risk_level: 'L0', scopes: ['customer.records.read'],
      }],
    },
    grants: reopened.gatewayGrants('workspace-a'),
    request: {
      request_id: 'request-read', origin: 'agent', grant_id: 'grant-second',
      connection_id: 'connection-dialogix-a', issuer: 'https://issuer.dialogix.example',
      audience: 'dialogix-operational', resource: 'dialogix://tenant-a/customers',
      agent_id: 'agent-ceo', sponsor_id: 'owner-user', roles: [], domain: 'tenant',
      product_id: 'dialogix', tenant_id: 'tenant-a', workspace_id: 'workspace-a',
      department_id: 'finance', tool: 'customer.records', operation: 'read',
      purpose: 'customer-support', risk_level: 'L0', scope: 'customer.records.read',
      context: 'read', payload: {}, idempotency_key: null,
    },
  }).allowed, false);

  const before = (await readEventLedger(state)).length;
  const result = await reopened.issue(target, CONNECTOR, stale);
  assert.equal(result.reason, 'approval_expired');
  assert.equal((await readEventLedger(state)).length, before);
}));

test('durable: malformed issue/revoke inputs write nothing; concurrent sync applies once', () => withState(async (state) => {
  const store = await openDurable(state);
  const target = durableIssuance();
  for (const garbage of [null, {}, { approval: null, key_id: 'owner-key-1', signature: 'AAAA' }]) {
    const result = await store.issue(target, CONNECTOR, garbage);
    assert.equal(result.reason, 'approval_signature_invalid');
  }
  assert.equal((await readEventLedger(state)).length, 0);
  assert.equal((await store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation', extra: 1 })).reason, 'invalid_revocation');
  assert.equal((await store.revoke({ grant_id: 'grant-ghost', revoked_by: 'owner-user', reason: 'rotation' })).reason, 'grant_not_found');
  assert.equal((await readEventLedger(state)).length, 0);
  assert.throws(() => store.gatewayGrants('Bad Id'), /Workspace inválido/);

  assert.equal((await store.issue(target, CONNECTOR, durableSigned(target))).reason, 'issued');
  assert.equal((await store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation' })).reason, 'revoked');
  const afterRevoke = (await readEventLedger(state)).length;
  assert.equal((await store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'policy_change' })).reason, 'already_revoked');
  assert.equal((await readEventLedger(state)).length, afterRevoke);

  const second = durableIssuance({ grant_id: 'grant-second' });
  await store.issue(second, CONNECTOR, durableSigned(second));
  const [issuedSecond] = (await readEventLedger(state)).filter((r) => r.event.payload.grant_id === 'grant-second');
  let invalidations = 0;
  store.onInvalidate(() => { invalidations += 1; });
  await appendLedgerEvent(state, {
    event_type: GRANT_REVOKED_EVENT, workspace_id: 'workspace-a', actor_type: 'cli',
    actor_id: 'owner-user', idempotency_key: 'chaos-revoke-concurrent',
    payload: {
      grant_id: 'grant-second', issuance_hash: String(issuedSecond!.event.payload.issuance_hash),
      revoked_at: rat(0), revoked_by: 'owner-user', reason: 'rotation',
    },
  });
  const results = await Promise.all([store.sync(), store.sync(), store.sync()]);
  assert.ok(results.every((r) => r.applied === 1 && r.rejected === 0));
  assert.equal(invalidations, 1);
  assert.equal(store.statusOf('grant-second'), 'revoked');
}));
