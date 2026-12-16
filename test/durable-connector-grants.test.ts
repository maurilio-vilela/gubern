import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  AuthorizationGateway,
  type AuthorizationGatewayInput,
  type AuthorizationPolicy,
  type AuthorizationRequest,
} from '../src/authorization-gateway.js';
import { parseApproverRegistry, signGrantApproval, type ApproverRegistry } from '../src/approver-signature.js';
import { createGrantIssuanceApproval, type ConnectorGrantIssuance } from '../src/connector-grants.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import {
  DurableConnectorGrantStore,
  GRANT_ISSUED_EVENT,
  GRANT_REVOKED_EVENT,
} from '../src/durable-connector-grants.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

const run = promisify(execFile);

// O ledger grava recorded_at com o relógio real; as janelas dos fixtures são relativas a agora.
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();
const MINUTE = 60_000;

interface Approver { readonly privateKey: KeyObject; readonly publicBase64: string }

function keyPair(): Approver {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicBase64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}

const OWNER = keyPair();
const OTHER = keyPair();

function registryJson(revokedAt: string | null = null): unknown {
  return {
    version: 1,
    approvers: [
      { approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: OWNER.publicBase64, revoked_at: revokedAt },
      { approver_id: 'second-human', key_id: 'second-key-1', public_key_spki_base64: OTHER.publicBase64, revoked_at: null },
    ],
  };
}

const REGISTRY: ApproverRegistry = parseApproverRegistry(registryJson());

function connector(): ConnectorDefinition {
  return {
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
}

function issuance(overrides: Partial<ConnectorGrantIssuance> = {}): ConnectorGrantIssuance {
  return {
    version: 1,
    grant_id: 'grant-operational',
    connection_id: 'connection-dialogix-a',
    secret_ref: 'vault:dialogix/tenant-a/operational',
    not_before: at(-60 * MINUTE),
    expires_at: at(60 * MINUTE),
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

function signed(target: ConnectorGrantIssuance, key: KeyObject = OWNER.privateKey, keyId = 'owner-key-1', approvedBy = 'owner-user') {
  const approval = createGrantIssuanceApproval({
    issuance: target,
    approval_id: 'approval-' + target.grant_id,
    approved_by: approvedBy,
    approved_at: at(-5 * MINUTE),
    expires_at: at(15 * MINUTE),
  });
  return signGrantApproval(approval, keyId, key);
}

const POLICY: AuthorizationPolicy = {
  policy_id: 'tenant-policy',
  revision: 1,
  agent_id: 'agent-ceo',
  sponsor_id: 'owner-user',
  domain: 'tenant',
  product_id: 'dialogix',
  tenant_id: 'tenant-a',
  workspace_id: 'workspace-a',
  department_id: 'finance',
  agent_cannot_modify_own_policy: true,
  rules: [{
    connection_id: 'connection-dialogix-a',
    tool: 'customer.records',
    operation: 'read',
    purpose: 'customer-support',
    risk_level: 'L0',
    scopes: ['customer.records.read'],
  }],
};

const REQUEST: AuthorizationRequest = {
  request_id: 'request-read',
  origin: 'agent',
  grant_id: 'grant-operational',
  connection_id: 'connection-dialogix-a',
  issuer: 'https://issuer.dialogix.example',
  audience: 'dialogix-operational',
  resource: 'dialogix://tenant-a/customers',
  agent_id: 'agent-ceo',
  sponsor_id: 'owner-user',
  roles: [],
  domain: 'tenant',
  product_id: 'dialogix',
  tenant_id: 'tenant-a',
  workspace_id: 'workspace-a',
  department_id: 'finance',
  tool: 'customer.records',
  operation: 'read',
  purpose: 'customer-support',
  risk_level: 'L0',
  scope: 'customer.records.read',
  context: 'read customer summary',
  payload: { customer_id: 'customer-1' },
  idempotency_key: null,
};

function gatewayInput(store: DurableConnectorGrantStore): AuthorizationGatewayInput {
  return { version: 1, policy: POLICY, grants: store.gatewayGrants('workspace-a'), request: REQUEST };
}

async function withState(fn: (state: string) => Promise<void>): Promise<void> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-durable-grants-'));
  try { await fn(state); } finally { await rm(state, { recursive: true, force: true }); }
}

const open = (state: string, registry: ApproverRegistry = REGISTRY) =>
  DurableConnectorGrantStore.open(state, { registry, now: () => NOW });

test('a signed issuance is persisted in the Event Ledger and survives a restart', () => withState(async (state) => {
  const store = await open(state);
  const target = issuance();
  const issued = await store.issue(target, connector(), signed(target));
  assert.equal(issued.reason, 'issued');
  assert.equal(issued.ledger_sequence, 1);

  const records = await readEventLedger(state);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.event.event_type, GRANT_ISSUED_EVENT);
  assert.equal(records[0]!.event.payload.vault_ref, 'vault:dialogix/tenant-a/operational');

  const reopened = await open(state);
  assert.equal(reopened.statusOf('grant-operational'), 'active');
  assert.equal(reopened.get('grant-operational')?.issuance_hash, issued.grant?.issuance_hash);
  assert.equal(reopened.get('grant-operational')?.issued_at, NOW.toISOString());
  assert.deepEqual(reopened.rejections, []);

  const again = await reopened.issue(target, connector(), signed(target));
  assert.equal(again.reason, 'already_issued');
  assert.equal((await readEventLedger(state)).length, 1);
}));

test('issuance without a valid approver signature writes nothing', () => withState(async (state) => {
  const store = await open(state);
  const target = issuance();
  const good = signed(target);
  const cases: unknown[] = [
    undefined,
    good.approval,
    { ...good, signature: Buffer.alloc(64).toString('base64') },
    { ...good, signature: 'c2hvcnQ=' },
    { ...good, key_id: 'missing-key' },
    signed(target, OTHER.privateKey, 'owner-key-1'),
    signed(target, OTHER.privateKey, 'second-key-1'),
    { ...good, approval: { ...good.approval, expires_at: at(20 * MINUTE) } },
  ];
  for (const input of cases) {
    const result = await store.issue(target, connector(), input);
    assert.equal(result.reason, 'approval_signature_invalid');
    assert.equal(result.ok, false);
  }
  const otherHuman = await store.issue(target, connector(), signed(target, OTHER.privateKey, 'second-key-1', 'second-human'));
  assert.equal(otherHuman.reason, 'issued', 'a different registered human is a valid approver');
  assert.equal((await readEventLedger(state)).length, 1);
}));

test('engine rules still apply after a valid signature (self-issuance, hash binding, window)', () => withState(async (state) => {
  const store = await open(state);
  const target = issuance();
  const selfIssued = await store.issue(issuance({ agent_id: 'owner-user', sponsor_id: 'owner-user' }), connector(),
    signed(issuance({ agent_id: 'owner-user', sponsor_id: 'owner-user' })));
  assert.equal(selfIssued.reason, 'self_issuance_denied');
  const otherTarget = await store.issue(issuance({ provider_scopes: ['customer.records.read'] }), connector(), signed(target));
  assert.equal(otherTarget.reason, 'approval_invalid');
  assert.equal((await readEventLedger(state)).length, 0);
}));

test('a revocation by another store instance invalidates the gateway cache after sync', () => withState(async (state) => {
  const writer = await open(state);
  const target = issuance();
  assert.equal((await writer.issue(target, connector(), signed(target))).reason, 'issued');

  const reader = await open(state);
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const invalidated: string[] = [];
  reader.onInvalidate((id) => { invalidated.push(id); gateway.revokeGrant(id); });
  assert.equal(gateway.authorize(gatewayInput(reader)).reason, 'allowed');
  assert.equal(gateway.authorize(gatewayInput(reader)).cache_hit, true);

  const revoked = await writer.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'security_incident' });
  assert.equal(revoked.reason, 'revoked');
  assert.equal(gateway.cacheEntryCount, 1, 'the other instance has not synced yet');

  const synced = await reader.sync();
  assert.equal(synced.applied, 1);
  assert.deepEqual(invalidated, ['grant-operational']);
  assert.equal(gateway.cacheEntryCount, 0);
  assert.equal(gateway.authorize(gatewayInput(reader)).reason, 'grant_revoked');
  assert.equal(reader.statusOf('grant-operational'), 'revoked');

  assert.equal((await reader.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation' })).reason, 'already_revoked');
  assert.equal((await reader.revoke({ grant_id: 'grant-missing', revoked_by: 'owner-user', reason: 'rotation' })).reason, 'grant_not_found');
  assert.equal((await reader.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'whim' })).reason, 'invalid_revocation');
  assert.equal((await readEventLedger(state)).filter((r) => r.event.event_type === GRANT_REVOKED_EVENT).length, 1);
}));

test('a revocation written by a separate OS process reaches this process on sync', () => withState(async (state) => {
  const store = await open(state);
  const target = issuance();
  await store.issue(target, connector(), signed(target));
  let invalidations = 0;
  store.onInvalidate(() => { invalidations += 1; });

  const moduleUrl = new URL('../src/durable-connector-grants.js', import.meta.url).href;
  const signatureUrl = new URL('../src/approver-signature.js', import.meta.url).href;
  const child = `
    const { DurableConnectorGrantStore } = await import(${JSON.stringify(moduleUrl)});
    const { parseApproverRegistry } = await import(${JSON.stringify(signatureUrl)});
    const registry = parseApproverRegistry(JSON.parse(process.argv[2]));
    const store = await DurableConnectorGrantStore.open(process.argv[1], { registry });
    const result = await store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'operator_request' });
    process.stdout.write(result.reason);`;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', child, state, JSON.stringify(registryJson())]);
  assert.equal(stdout, 'revoked');

  assert.equal(store.statusOf('grant-operational'), 'active');
  await store.sync();
  assert.equal(store.statusOf('grant-operational'), 'revoked');
  assert.equal(invalidations, 1);
}));

test('replay rejects issued events that were injected without a valid signature', () => withState(async (state) => {
  const store = await open(state);
  const target = issuance();
  await store.issue(target, connector(), signed(target));
  const genuine = (await readEventLedger(state))[0]!.event.payload;

  const inject = (grantId: string, changes: Record<string, unknown>) => appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT,
    workspace_id: 'workspace-a',
    actor_type: 'agent',
    actor_id: 'agent-ceo',
    payload: { ...genuine, grant_id: grantId, ...changes } as never,
  });
  // Mesmo grant_id com escopo ampliado: o hash da emissão não bate com a aprovação assinada.
  await inject('grant-operational', { provider_scopes: ['customer.records.read', 'customer.records.write', 'admin.all'] });
  // Grant novo reaproveitando a assinatura de outro: o hash muda com o grant_id.
  await inject('grant-forged', {});
  // Grant novo com hash recalculado coerente, mas assinatura de zeros.
  const forged = issuance({ grant_id: 'grant-forged-2' });
  const forgedApproval = signed(forged);
  await inject('grant-forged-2', {
    issuance_hash: forgedApproval.approval.issuance_hash,
    approval_signature: Buffer.alloc(64).toString('base64'),
  });
  // Grant novo com assinatura válida de uma chave que não está no registro.
  const rogue = keyPair();
  const rogueSigned = signed(issuance({ grant_id: 'grant-rogue' }), rogue.privateKey);
  await inject('grant-rogue', {
    issuance_hash: rogueSigned.approval.issuance_hash,
    approval_signature: rogueSigned.signature,
  });

  const reopened = await open(state);
  assert.equal(reopened.get('grant-forged'), null);
  assert.equal(reopened.get('grant-forged-2'), null);
  assert.equal(reopened.get('grant-rogue'), null);
  assert.deepEqual(reopened.get('grant-operational')?.provider_scopes, ['customer.records.read', 'customer.records.write']);
  assert.deepEqual(reopened.rejections.map((r) => [r.grant_id, r.reason]), [
    ['grant-operational', 'issuance_hash_mismatch'],
    ['grant-forged', 'issuance_hash_mismatch'],
    ['grant-forged-2', 'signature_signature_invalid'],
    ['grant-rogue', 'signature_signature_invalid'],
  ]);

  await store.sync();
  assert.equal(store.rejections.length, 4, 'the live instance rejects the same events');
}));

test('a revoked approver key keeps older approvals and blocks new ones', () => withState(async (state) => {
  const store = await open(state);
  const first = issuance();
  await store.issue(first, connector(), signed(first));

  const revokedRegistry = parseApproverRegistry(registryJson(at(-1000)));
  const reopened = await open(state, revokedRegistry);
  assert.equal(reopened.get('grant-operational'), null, 'recorded after the revocation instant: rejected');
  assert.equal(reopened.rejections[0]?.reason, 'signature_key_revoked');

  const future = parseApproverRegistry(registryJson(at(60 * MINUTE)));
  const stillValid = await open(state, future);
  assert.equal(stillValid.statusOf('grant-operational'), 'active', 'recorded before the revocation: kept');

  const second = issuance({ grant_id: 'grant-second' });
  assert.equal((await reopened.issue(second, connector(), signed(second))).reason, 'approval_signature_invalid');
}));

test('a conflicting issuance of the same grant_id is refused', () => withState(async (state) => {
  const a = await open(state);
  const b = await open(state);
  const original = issuance();
  const wider = issuance({ provider_scopes: ['customer.records.read'] });
  assert.equal((await a.issue(original, connector(), signed(original))).reason, 'issued');
  const conflict = await b.issue(wider, connector(), signed(wider));
  assert.equal(conflict.reason, 'grant_conflict');
  assert.equal((await readEventLedger(state)).length, 1);
}));

test('a rewritten ledger makes sync fail closed', () => withState(async (state) => {
  const store = await open(state);
  const target = issuance();
  await store.issue(target, connector(), signed(target));
  const file = join(state, 'events', 'ledger.ndjson');
  const original = await readFile(file, 'utf8');
  await writeFile(file, original.replace('grant-operational', 'grant-operationaX'));
  await assert.rejects(store.sync());
  await assert.rejects(open(state));
}));

test('a corrupted ledger blocks issuance and leaves no in-memory grant', () => withState(async (state) => {
  const store = await open(state);
  await mkdir(join(state, 'events'), { recursive: true, mode: 0o700 });
  await writeFile(join(state, 'events', 'ledger.ndjson'), 'not json\n');
  const target = issuance();
  await assert.rejects(store.issue(target, connector(), signed(target)));
  assert.equal(store.get('grant-operational'), null);
}));
