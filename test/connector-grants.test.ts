import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  AuthorizationGateway,
  type AuthorizationGatewayInput,
  type AuthorizationPolicy,
  type AuthorizationRequest,
} from '../src/authorization-gateway.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import {
  ConnectorGrantStore,
  GRANT_REVOCATION_REASONS,
  MAX_GRANT_TTL_MS,
  createGrantIssuanceApproval,
  grantIssuanceHash,
  type ConnectorGrantIssuance,
  type ConnectorGrantReason,
  type GrantIssuanceApproval,
} from '../src/connector-grants.js';

const NOW = new Date('2026-12-15T22:00:00.000Z');
const BEFORE = '2026-12-15T21:00:00.000Z';
const AFTER = '2026-12-15T23:00:00.000Z';
const APPROVED_AT = '2026-12-15T21:55:00.000Z';
const APPROVAL_EXPIRES = '2026-12-15T22:15:00.000Z';

function clock(start: Date = NOW): { now: () => Date; set: (value: string) => void } {
  let current = start;
  return { now: () => current, set: (value) => { current = new Date(value); } };
}

function connector(overrides: Partial<ConnectorDefinition> = {}): ConnectorDefinition {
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
    ...overrides,
  };
}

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
      approved_at: APPROVED_AT,
      expires_at: APPROVAL_EXPIRES,
    }),
    ...overrides,
  };
}

function issued(store: ConnectorGrantStore, target: ConnectorGrantIssuance = issuance(), def = connector()): void {
  const result = store.issue(target, def, approve(target));
  assert.equal(result.reason, 'issued');
}

function denied(store: ConnectorGrantStore, reason: ConnectorGrantReason, input: unknown, def = connector(), approval?: unknown): void {
  const result = store.issue(input, def, approval);
  assert.equal(result.ok, false, `expected deny ${reason}`);
  assert.equal(result.reason, reason);
  assert.equal(result.grant, null);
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

function gatewayInput(store: ConnectorGrantStore, request: AuthorizationRequest = REQUEST): AuthorizationGatewayInput {
  return { version: 1, policy: POLICY, grants: store.gatewayGrants('workspace-a'), request };
}

test('issues a grant bound to a human approval of the exact issuance hash', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const target = issuance();
  const result = store.issue(target, connector(), approve(target));
  assert.equal(result.ok, true);
  assert.equal(result.reason, 'issued');
  assert.equal(result.grant?.issuance_hash, grantIssuanceHash(target));
  assert.equal(result.grant?.approved_by, 'owner-user');
  assert.equal(result.grant?.issued_at, NOW.toISOString());
  assert.equal(store.statusOf('grant-operational'), 'active');
  assert.ok(Object.isFrozen(result.grant));
});

test('issuance without, with mismatched or stale approval fails closed', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const target = issuance();
  denied(store, 'approval_required', target);
  denied(store, 'approval_invalid', target, connector(), approve(issuance({ resource: 'dialogix://tenant-a/other' })));
  denied(store, 'approval_invalid', target, connector(), { ...approve(target), approver_type: 'agent' });
  denied(store, 'approval_invalid', target, connector(), approve(target, { approved_at: '2026-12-15T22:30:00.000Z', expires_at: '2026-12-15T22:40:00.000Z' }));
  denied(store, 'approval_invalid', target, connector(), approve(target, { approved_at: '2026-12-15T20:00:00.000Z', expires_at: '2026-12-15T22:30:00.000Z' }));
  denied(store, 'approval_expired', target, connector(), approve(target, { approved_at: '2026-12-15T21:30:00.000Z', expires_at: '2026-12-15T21:59:00.000Z' }));
  // Mudar qualquer campo após a aprovação invalida a aprovação.
  denied(store, 'approval_invalid', issuance({ provider_scopes: ['customer.records.read', 'customer.records.write', 'admin.all'] }), connector(), approve(target));
  assert.equal(store.statusOf('grant-operational'), null);
});

test('an agent cannot approve the issuance of its own grant', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const target = issuance();
  denied(store, 'self_issuance_denied', target, connector(), approve(target, { approved_by: 'agent-ceo' }));
});

test('plaintext secrets are refused anywhere in the issuance; only secret_ref is accepted', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  denied(store, 'plaintext_secret_denied', issuance({ secret_ref: 'Bearer abc.def.ghi' }));
  denied(store, 'plaintext_secret_denied', issuance({ secret_ref: 'token=abc123' }));
  denied(store, 'plaintext_secret_denied', issuance({ resource: 'https://user:pass@dialogix.example/x' }));
  denied(store, 'plaintext_secret_denied', issuance({ issuer: 'client_secret: hunter2' }));
  denied(store, 'invalid_issuance', { ...issuance(), access_token: 'abc' });
  denied(store, 'invalid_issuance', issuance({ secret_ref: '' }));
  for (const event of store.auditLog) {
    const serialized = JSON.stringify(event);
    assert.doesNotMatch(serialized, /abc|hunter2|user:pass|vault:/);
  }
});

test('connector binding: id, deprecation, workspace and authority domain are enforced', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const target = issuance();
  const approval = approve(target);
  denied(store, 'connector_mismatch', target, connector({ id: 'connection-firmvs-a' }), approval);
  denied(store, 'connector_deprecated', target, connector({ status: 'deprecated' }), approval);
  denied(store, 'workspace_mismatch', target, connector({ workspace_id: 'workspace-b' }), approval);
  // Conector de autoridade GUBERN Owner não emite grant de tenant nem de Master.
  denied(store, 'domain_mismatch', target, connector({ authority_domain: 'gubern_owner' }), approval);
  // Master do produto nunca carrega tenant_id; grant de tenant sempre carrega.
  const master = issuance({ domain: 'product_master' });
  denied(store, 'domain_mismatch', master, connector(), approve(master));
  const tenantless = issuance({ tenant_id: null });
  denied(store, 'domain_mismatch', tenantless, connector(), approve(tenantless));
  const owner = issuance({ domain: 'gubern_owner', tenant_id: null });
  denied(store, 'domain_mismatch', owner, connector(), approve(owner));
  assert.equal(store.issue(owner, connector({ authority_domain: 'gubern_owner' }), approve(owner)).reason, 'issued');
});

test('validity window must be ordered, bounded and not already expired', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const inverted = issuance({ not_before: AFTER, expires_at: BEFORE });
  denied(store, 'validity_invalid', inverted, connector(), approve(inverted));
  const tooLong = issuance({ expires_at: new Date(Date.parse(BEFORE) + MAX_GRANT_TTL_MS + 1).toISOString() });
  denied(store, 'validity_invalid', tooLong, connector(), approve(tooLong));
  const past = issuance({ not_before: '2026-12-15T20:00:00.000Z', expires_at: '2026-12-15T21:00:00.000Z' });
  denied(store, 'validity_invalid', past, connector(), approve(past));
  denied(store, 'invalid_issuance', issuance({ expires_at: '2026-12-15T23:00:00Z' }));
});

test('re-issuing is idempotent for the same hash and conflicts for a different one', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  issued(store);
  const again = store.issue(issuance(), connector(), approve(issuance()));
  assert.equal(again.ok, true);
  assert.equal(again.reason, 'already_issued');
  const changed = issuance({ department_id: 'marketing' });
  denied(store, 'grant_conflict', changed, connector(), approve(changed));
});

test('revocation is terminal, idempotent and invalidates listeners before returning', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const invalidated: string[] = [];
  store.onInvalidate((id) => invalidated.push(id));
  issued(store);
  const result = store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'operator_request' });
  assert.equal(result.reason, 'revoked');
  assert.deepEqual(invalidated, ['grant-operational']);
  assert.equal(result.grant?.revocation_reason, 'operator_request');
  assert.equal(store.statusOf('grant-operational'), 'revoked');
  assert.equal(store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'rotation' }).reason, 'already_revoked');
  assert.deepEqual(invalidated, ['grant-operational']);
  // Reemitir o mesmo grant_id após revogação não reativa nada.
  assert.equal(store.issue(issuance(), connector(), approve(issuance())).reason, 'already_issued');
  assert.equal(store.statusOf('grant-operational'), 'revoked');
  assert.equal(store.revoke({ grant_id: 'missing', revoked_by: 'owner-user', reason: 'operator_request' }).reason, 'grant_not_found');
  assert.equal(store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'because' }).reason, 'invalid_revocation');
  assert.deepEqual([...GRANT_REVOCATION_REASONS].sort(), ['connector_removed', 'operator_request', 'policy_change', 'rotation', 'security_incident']);
});

test('a failing listener does not undo revocation and is reported', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const invalidated: string[] = [];
  store.onInvalidate(() => { throw new Error('listener down'); });
  store.onInvalidate((id) => invalidated.push(id));
  issued(store);
  const result = store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'security_incident' });
  assert.equal(result.ok, true);
  assert.equal(result.invalidation_failures, 1);
  assert.deepEqual(invalidated, ['grant-operational']);
  assert.equal(store.statusOf('grant-operational'), 'revoked');
});

test('removing a connection revokes all of its grants and only those', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  issued(store);
  issued(store, issuance({ grant_id: 'grant-second', department_id: 'marketing' }));
  const other = issuance({ grant_id: 'grant-other', connection_id: 'connection-firmvs-a' });
  issued(store, other, connector({ id: 'connection-firmvs-a' }));
  const results = store.revokeConnection('connection-dialogix-a', 'owner-user');
  assert.deepEqual(results.map((r) => [r.grant?.grant_id, r.reason]), [['grant-operational', 'revoked'], ['grant-second', 'revoked']]);
  assert.equal(store.statusOf('grant-other'), 'active');
});

test('expiry is swept once, notifies listeners and status transitions pending → active → expired', () => {
  const time = clock(new Date('2026-12-15T20:30:00.000Z'));
  const store = new ConnectorGrantStore({ now: time.now });
  const invalidated: string[] = [];
  store.onInvalidate((id) => invalidated.push(id));
  const target = issuance();
  assert.equal(store.issue(target, connector(), approve(target, { approved_at: '2026-12-15T20:25:00.000Z', expires_at: '2026-12-15T20:45:00.000Z' })).reason, 'issued');
  assert.equal(store.statusOf('grant-operational'), 'pending');
  time.set('2026-12-15T22:00:00.000Z');
  assert.equal(store.statusOf('grant-operational'), 'active');
  assert.deepEqual(store.sweepExpired(), []);
  time.set(AFTER);
  assert.equal(store.statusOf('grant-operational'), 'expired');
  assert.deepEqual(store.sweepExpired().map((r) => r.reason), ['expired']);
  assert.deepEqual(store.sweepExpired(), []);
  assert.deepEqual(invalidated, ['grant-operational']);
});

test('gateway integration: issued grant authorizes; revocation invalidates the cached allow', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const gateway = new AuthorizationGateway({ now: () => NOW });
  store.onInvalidate((id) => gateway.revokeGrant(id));
  issued(store);
  assert.equal(gateway.authorize(gatewayInput(store)).reason, 'allowed');
  assert.equal(gateway.authorize(gatewayInput(store)).cache_hit, true);
  assert.equal(gateway.cacheEntryCount, 1);
  store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'operator_request' });
  assert.equal(gateway.cacheEntryCount, 0);
  const after = gateway.authorize(gatewayInput(store));
  assert.equal(after.allowed, false);
  assert.equal(after.reason, 'grant_revoked');
});

test('gateway integration: the provider write scope is still reduced by internal policy', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  issued(store);
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const write = gateway.authorize(gatewayInput(store, { ...REQUEST, request_id: 'request-write', operation: 'write', scope: 'customer.records.write' }));
  assert.equal(write.allowed, false);
});

test('gateway integration: expired grant is denied even without a sweep', () => {
  const time = clock();
  const store = new ConnectorGrantStore({ now: time.now });
  const gateway = new AuthorizationGateway({ now: time.now });
  issued(store);
  assert.equal(gateway.authorize(gatewayInput(store)).reason, 'allowed');
  time.set(AFTER);
  assert.equal(gateway.authorize(gatewayInput(store)).reason, 'grant_expired');
});

test('gateway grants are scoped to one workspace and never cross tenants', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  issued(store);
  const b = issuance({ grant_id: 'grant-b', connection_id: 'connection-dialogix-b', workspace_id: 'workspace-b', tenant_id: 'tenant-b' });
  issued(store, b, connector({ id: 'connection-dialogix-b', workspace_id: 'workspace-b' }));
  assert.deepEqual(store.gatewayGrants('workspace-a').map((g) => g.grant_id), ['grant-operational']);
  assert.deepEqual(store.gatewayGrants('workspace-b').map((g) => g.grant_id), ['grant-b']);
  assert.throws(() => store.gatewayGrants('../workspace-a'));
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const cross = gateway.authorize({ ...gatewayInput(store), grants: store.gatewayGrants('workspace-b'), request: { ...REQUEST, grant_id: 'grant-b' } });
  assert.equal(cross.allowed, false);
});

test('audit log is append-only, ordered, frozen and carries no secret_ref', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  denied(store, 'approval_required', issuance());
  issued(store);
  store.revoke({ grant_id: 'grant-operational', revoked_by: 'owner-user', reason: 'operator_request' });
  const log = store.auditLog;
  assert.deepEqual(log.map((e) => [e.sequence, e.operation, e.result, e.reason]), [
    [1, 'issue', 'deny', 'approval_required'],
    [2, 'issue', 'ok', 'issued'],
    [3, 'revoke', 'ok', 'revoked'],
  ]);
  assert.ok(Object.isFrozen(log) && log.every((e) => Object.isFrozen(e)));
  assert.throws(() => (log as unknown as unknown[]).push({}));
  assert.doesNotMatch(JSON.stringify(log), /vault:|secret_ref/);
  assert.equal(store.auditLog.length, 3);
});

test('contract enumerates exactly the engine reasons and revocation reasons', async () => {
  const schema = JSON.parse(await readFile('contracts/connector-grant.schema.json', 'utf8'));
  const reasons: ConnectorGrantReason[] = [
    'issued', 'already_issued', 'revoked', 'already_revoked', 'expired', 'invalid_issuance',
    'plaintext_secret_denied', 'connector_mismatch', 'connector_deprecated', 'workspace_mismatch',
    'domain_mismatch', 'validity_invalid', 'approval_required', 'approval_invalid', 'approval_expired',
    'self_issuance_denied', 'grant_conflict', 'grant_not_found', 'capacity_exceeded', 'invalid_revocation',
  ];
  assert.deepEqual([...schema.$defs.reason.enum].sort(), [...reasons].sort());
  assert.deepEqual([...schema.$defs.revocation.properties.reason.enum].sort(), [...GRANT_REVOCATION_REASONS].sort());
  assert.equal(schema.$defs.issuance.additionalProperties, false);
  assert.deepEqual([...schema.$defs.issuance.required].sort(), Object.keys(issuance()).sort());
});

test('checkIssue evaluates without storing; restore applies persisted state and notifies only on revocation', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const target = issuance();
  const checked = store.checkIssue(target, connector(), approve(target));
  assert.equal(checked.reason, 'issued');
  assert.equal(store.get('grant-operational'), null);
  assert.equal(store.auditLog.at(-1)?.operation, 'check');

  const notified: string[] = [];
  store.onInvalidate((id) => notified.push(id));
  assert.equal(store.restoreIssued(checked.grant!), true);
  assert.equal(store.restoreIssued(checked.grant!), false);
  assert.equal(store.statusOf('grant-operational'), 'active');
  assert.deepEqual(notified, []);

  assert.throws(() => store.restoreRevoked('grant-operational', 'not-a-time', 'owner-user', 'rotation'));
  assert.equal(store.restoreRevoked('grant-operational', NOW.toISOString(), 'owner-user', 'rotation'), 0);
  assert.equal(store.restoreRevoked('grant-operational', NOW.toISOString(), 'owner-user', 'rotation'), null);
  assert.equal(store.restoreRevoked('grant-missing', NOW.toISOString(), 'owner-user', 'rotation'), null);
  assert.deepEqual(notified, ['grant-operational']);
  assert.equal(store.statusOf('grant-operational'), 'revoked');
});
