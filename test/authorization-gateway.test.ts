import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  AuthorizationGateway,
  authorizationPayloadHash,
  createHumanApproval,
  type AuthorizationGatewayInput,
  type AuthorizationGrant,
  type AuthorizationPolicy,
  type AuthorizationPolicyRule,
  type AuthorizationRequest,
  type AuthorizationRiskLevel,
  type HumanApproval,
} from '../src/authorization-gateway.js';

const NOW = new Date('2026-12-15T22:00:00.000Z');
const BEFORE = '2026-12-15T21:00:00.000Z';
const AFTER = '2026-12-15T23:00:00.000Z';
const APPROVED_AT = '2026-12-15T21:55:00.000Z';
const APPROVAL_EXPIRES = '2026-12-15T22:15:00.000Z';

function baseRule(overrides: Partial<AuthorizationPolicyRule> = {}): AuthorizationPolicyRule {
  return {
    connection_id: 'connection-dialogix-a',
    tool: 'customer.records',
    operation: 'read',
    purpose: 'customer-support',
    risk_level: 'L0',
    scopes: ['customer.records.read'],
    ...overrides,
  };
}

function basePolicy(overrides: Partial<AuthorizationPolicy> = {}): AuthorizationPolicy {
  return {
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
    rules: [baseRule()],
    ...overrides,
  };
}

function baseGrant(overrides: Partial<AuthorizationGrant> = {}): AuthorizationGrant {
  return {
    grant_id: 'grant-operational',
    connection_id: 'connection-dialogix-a',
    secret_ref: 'GUBERN_DIALOGIX_GRANT',
    status: 'active',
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
    ...overrides,
  };
}

function baseRequest(overrides: Partial<AuthorizationRequest> = {}): AuthorizationRequest {
  return {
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
    ...overrides,
  };
}

function gatewayInput(overrides: {
  policy?: AuthorizationPolicy;
  grants?: readonly AuthorizationGrant[];
  request?: AuthorizationRequest;
  approval?: HumanApproval;
} = {}): AuthorizationGatewayInput {
  return {
    version: 1,
    policy: overrides.policy ?? basePolicy(),
    grants: overrides.grants ?? [baseGrant()],
    request: overrides.request ?? baseRequest(),
    ...(overrides.approval ? { approval: overrides.approval } : {}),
  };
}

function masterInput(product: 'dialogix' | 'firmvs'): AuthorizationGatewayInput {
  const connectionId = `connection-${product}-master`;
  const scope = 'tenant.directory.read';
  const policy = basePolicy({
    policy_id: `${product}-master-policy`,
    domain: 'product_master',
    product_id: product,
    tenant_id: null,
    workspace_id: `${product}-master`,
    department_id: 'platform',
    rules: [baseRule({
      connection_id: connectionId,
      tool: 'tenant.directory',
      purpose: 'platform-administration',
      scopes: [scope],
    })],
  });
  const grant = baseGrant({
    grant_id: `grant-${product}-master`,
    connection_id: connectionId,
    secret_ref: `GUBERN_${product.toUpperCase()}_MASTER`,
    audience: `${product}-master`,
    resource: `${product}://master/tenants`,
    provider_scopes: [scope],
    domain: 'product_master',
    product_id: product,
    tenant_id: null,
    workspace_id: `${product}-master`,
    department_id: 'platform',
  });
  const request = baseRequest({
    request_id: `request-${product}-master`,
    grant_id: grant.grant_id,
    connection_id: connectionId,
    audience: grant.audience,
    resource: grant.resource,
    domain: 'product_master',
    product_id: product,
    tenant_id: null,
    workspace_id: grant.workspace_id,
    department_id: 'platform',
    tool: 'tenant.directory',
    purpose: 'platform-administration',
    scope,
  });
  return gatewayInput({ policy, grants: [grant], request });
}

function ownerInput(): AuthorizationGatewayInput {
  const scope = 'workspace.policy.read';
  const policy = basePolicy({
    policy_id: 'owner-policy',
    domain: 'gubern_owner',
    product_id: 'gubern',
    tenant_id: null,
    workspace_id: 'gubern-office',
    department_id: 'operations',
    rules: [baseRule({
      connection_id: 'connection-gubern-office',
      tool: 'workspace.policy',
      purpose: 'office-administration',
      scopes: [scope],
    })],
  });
  const grant = baseGrant({
    grant_id: 'grant-gubern-owner',
    connection_id: 'connection-gubern-office',
    secret_ref: 'GUBERN_OWNER_GRANT',
    issuer: 'https://issuer.gubern.example',
    audience: 'gubern-office',
    resource: 'gubern://office/policy',
    provider_scopes: [scope],
    domain: 'gubern_owner',
    product_id: 'gubern',
    tenant_id: null,
    workspace_id: 'gubern-office',
    department_id: 'operations',
  });
  const request = baseRequest({
    request_id: 'request-gubern-owner',
    origin: 'office',
    grant_id: grant.grant_id,
    connection_id: grant.connection_id,
    issuer: grant.issuer,
    audience: grant.audience,
    resource: grant.resource,
    domain: 'gubern_owner',
    product_id: 'gubern',
    tenant_id: null,
    workspace_id: grant.workspace_id,
    department_id: 'operations',
    tool: 'workspace.policy',
    purpose: 'office-administration',
    scope,
  });
  return gatewayInput({ policy, grants: [grant], request });
}

function highRiskFixture(riskLevel: 'L3' | 'L4', now = NOW) {
  const l4 = riskLevel === 'L4';
  const tool = l4 ? 'production.deploy' : 'message.email';
  const scope = l4 ? 'production.deploy' : 'message.send';
  const policy = basePolicy({
    policy_id: `${riskLevel.toLowerCase()}-policy`,
    rules: [baseRule({
      tool,
      operation: 'write',
      purpose: 'sensitive-operation',
      risk_level: riskLevel,
      scopes: [scope],
    })],
  });
  const grant = baseGrant({ provider_scopes: [scope] });
  const request = baseRequest({
    request_id: `request-${riskLevel.toLowerCase()}`,
    tool,
    operation: 'write',
    purpose: 'sensitive-operation',
    risk_level: riskLevel,
    scope,
    context: `${riskLevel} bound action`,
    payload: { customer_id: 'customer-1', revision: 7 },
    idempotency_key: `idem-${riskLevel.toLowerCase()}-1`,
  });
  const approval = createHumanApproval({
    request,
    policy,
    grant,
    approval_id: `approval-${riskLevel.toLowerCase()}`,
    approved_by: 'human-owner',
    approved_at: APPROVED_AT,
    expires_at: new Date(now.getTime() + 15 * 60_000).toISOString(),
  });
  return { policy, grant, request, approval, input: gatewayInput({ policy, grants: [grant], request, approval }) };
}

function denied(input: unknown, reason: string): void {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const decision = gateway.authorize(input);
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, reason);
  assert.equal(decision.effective_scopes.length, 0);
  assert.equal(gateway.auditLog.at(-1)?.result, 'deny');
}

test('schema and canonical payload hash define the local-only gateway contract', async () => {
  const schema = JSON.parse(await readFile('contracts/authorization-gateway.schema.json', 'utf8')) as {
    required: string[];
    $defs: Record<string, { required?: string[] }>;
  };
  assert.deepEqual(schema.required, ['version', 'policy', 'grants', 'request']);
  for (const name of ['policy', 'grant', 'request', 'approval', 'decision', 'audit_event']) {
    assert.ok(schema.$defs[name], `missing $defs.${name}`);
  }
  assert.ok(schema.$defs.approval?.required?.includes('action_hash'));
  assert.equal(
    authorizationPayloadHash({ b: [2, { c: true }], a: 1 }),
    authorizationPayloadHash({ a: 1, b: [2, { c: true }] }),
  );
});

test('controlled positive paths allow tenant read, product Master read and GUBERN Owner read', () => {
  for (const input of [gatewayInput(), masterInput('dialogix'), ownerInput()]) {
    const gateway = new AuthorizationGateway({ now: () => NOW });
    const decision = gateway.authorize(input);
    assert.equal(decision.allowed, true);
    assert.equal(decision.reason, 'allowed');
    assert.deepEqual(decision.effective_scopes, [input.request.scope]);
    assert.equal(decision.cache_hit, false);
    assert.equal(gateway.auditLog[0]?.origin, input.request.origin);
  }
});

test('X1: Tenant A cannot read or write Tenant B', () => {
  denied(gatewayInput({ request: baseRequest({ tenant_id: 'tenant-b' }) }), 'tenant_mismatch');
  const writeRule = baseRule({ operation: 'write', risk_level: 'L1', scopes: ['customer.records.write'] });
  denied(gatewayInput({
    policy: basePolicy({ rules: [writeRule] }),
    request: baseRequest({ tenant_id: 'tenant-b', operation: 'write', risk_level: 'L1', scope: 'customer.records.write' }),
  }), 'tenant_mismatch');
});

test('X2: tenant ADMIN operational token cannot enter product Master endpoint', () => {
  denied(gatewayInput({
    request: baseRequest({ domain: 'product_master', audience: 'dialogix-master', roles: ['ADMIN'] }),
  }), 'domain_mismatch');
});

test('X3: product Master token cannot enter operational endpoint', () => {
  const input = masterInput('dialogix');
  denied(gatewayInput({
    policy: input.policy,
    grants: input.grants,
    request: { ...input.request, domain: 'tenant', tenant_id: 'tenant-a', audience: 'dialogix-operational' },
  }), 'domain_mismatch');
});

test('X4: Dialogix and FIRMVS Master grants are not interchangeable', () => {
  for (const [source, target] of [['dialogix', 'firmvs'], ['firmvs', 'dialogix']] as const) {
    const input = masterInput(source);
    denied(gatewayInput({
      policy: input.policy,
      grants: input.grants,
      request: { ...input.request, product_id: target },
    }), 'product_mismatch');
  }
});

test('X5: GUBERN Owner is not an implicit product Master', () => {
  const input = ownerInput();
  denied(gatewayInput({
    policy: input.policy,
    grants: input.grants,
    request: { ...input.request, domain: 'product_master', product_id: 'dialogix', roles: ['GUBERN_OWNER'] },
  }), 'domain_mismatch');
});

test('X6: CEO through Context Bridge cannot bypass a missing Master grant', () => {
  denied(gatewayInput({
    request: baseRequest({ origin: 'context-bridge', domain: 'product_master', roles: ['CEO'] }),
  }), 'domain_mismatch');
});

test('X7: a manager cannot use a tool granted to another department', () => {
  denied(gatewayInput({ request: baseRequest({ department_id: 'marketing' }) }), 'department_mismatch');
});

test('X8: revocation explicitly invalidates cached allows', () => {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const input = gatewayInput();
  assert.equal(gateway.authorize(input).allowed, true);
  assert.equal(gateway.cacheEntryCount, 1);
  assert.equal(gateway.authorize(input).cache_hit, true);
  gateway.revokeGrant('grant-operational');
  assert.equal(gateway.cacheEntryCount, 0);
  const afterRevocation = gateway.authorize(input);
  assert.equal(afterRevocation.allowed, false);
  assert.equal(afterRevocation.reason, 'grant_revoked');
  assert.equal(afterRevocation.cache_hit, false);
});

test('X8: expiration invalidates cached allows even when the same input is replayed', () => {
  let current = NOW.getTime();
  const gateway = new AuthorizationGateway({ now: () => new Date(current) });
  const input = gatewayInput();
  assert.equal(gateway.authorize(input).allowed, true);
  assert.equal(gateway.cacheEntryCount, 1);
  current = Date.parse(AFTER);
  const expired = gateway.authorize(input);
  assert.equal(expired.allowed, false);
  assert.equal(expired.reason, 'grant_expired');
  assert.equal(expired.cache_hit, false);
  assert.equal(gateway.cacheEntryCount, 0);
});

test('X9: broad provider scopes do not create internal write capability', () => {
  const writeWithReadOnlyReduction = baseRule({
    operation: 'write',
    risk_level: 'L1',
    scopes: ['customer.records.read'],
  });
  denied(gatewayInput({
    policy: basePolicy({ rules: [writeWithReadOnlyReduction] }),
    request: baseRequest({ operation: 'write', risk_level: 'L1', scope: 'customer.records.write' }),
  }), 'scope_denied');
});

test('X10: issuer, audience and resource are bound to the destination', () => {
  denied(gatewayInput({ request: baseRequest({ issuer: 'https://issuer.other.example' }) }), 'issuer_mismatch');
  denied(gatewayInput({ request: baseRequest({ audience: 'dialogix-master' }) }), 'audience_mismatch');
  denied(gatewayInput({ request: baseRequest({ resource: 'dialogix://tenant-a/other' }) }), 'resource_mismatch');
});

test('X11: changing the payload after human approval invalidates it', () => {
  const fixture = highRiskFixture('L3');
  denied(gatewayInput({
    policy: fixture.policy,
    grants: [fixture.grant],
    request: { ...fixture.request, payload: { customer_id: 'customer-2', revision: 7 } },
    approval: fixture.approval,
  }), 'approval_invalid');
});

test('X12: absent, malformed, ambiguous or weakened policy fails closed', () => {
  denied({ version: 1, grants: [baseGrant()], request: baseRequest() }, 'policy_missing_or_invalid');
  denied(gatewayInput({ policy: basePolicy({ agent_cannot_modify_own_policy: false as never }) }), 'policy_missing_or_invalid');
  denied(gatewayInput({ policy: { ...basePolicy(), unexpected: true } as unknown as AuthorizationPolicy }), 'policy_missing_or_invalid');
  denied(gatewayInput({ policy: basePolicy({ rules: [
    baseRule(),
    baseRule({ scopes: ['customer.records.read', 'customer.records.write'] }),
  ] }) }), 'policy_missing_or_invalid');
});

test('controlled write requires an exact operation/risk rule and reduced scope', () => {
  const policy = basePolicy({ rules: [baseRule({
    operation: 'write',
    risk_level: 'L1',
    scopes: ['customer.records.write'],
  })] });
  const request = baseRequest({ operation: 'write', risk_level: 'L1', scope: 'customer.records.write' });
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const allowed = gateway.authorize(gatewayInput({ policy, request }));
  assert.equal(allowed.allowed, true);
  assert.deepEqual(allowed.effective_scopes, ['customer.records.write']);
  denied(gatewayInput({ policy, request: { ...request, risk_level: 'L0' } }), 'operation_or_risk_denied');
});

test('L3 requires bound human approval and L4 requires reinforced explicit approval', () => {
  const l3 = highRiskFixture('L3');
  denied(gatewayInput({ policy: l3.policy, grants: [l3.grant], request: l3.request }), 'approval_required');
  const l3Gateway = new AuthorizationGateway({ now: () => NOW });
  assert.equal(l3Gateway.authorize(l3.input).allowed, true);
  assert.equal(l3Gateway.authorize(l3.input).cache_hit, true);
  const canonicalGateway = new AuthorizationGateway({ now: () => NOW });
  assert.equal(canonicalGateway.authorize(gatewayInput({
    policy: l3.policy,
    grants: [l3.grant],
    request: { ...l3.request, payload: { revision: 7, customer_id: 'customer-1' } },
    approval: l3.approval,
  })).allowed, true);

  const l4 = highRiskFixture('L4');
  const l4Gateway = new AuthorizationGateway({ now: () => NOW });
  assert.equal(l4Gateway.authorize(l4.input).allowed, true);
  denied(gatewayInput({ policy: l4.policy, grants: [l4.grant], request: l4.request, approval: l3.approval }), 'approval_invalid');
  denied(gatewayInput({
    policy: l4.policy,
    grants: [l4.grant],
    request: l4.request,
    approval: { ...l4.approval, mode: 'human_approval' },
  }), 'approval_invalid');
});

test('known L3/L4 action classes cannot be downgraded by request or policy', () => {
  for (const [tool, scope, safeRisk] of [
    ['message.email', 'message.send', 'L3'],
    ['production.deploy', 'production.deploy', 'L4'],
  ] as const) {
    const downgradedRequest = baseRequest({
      tool,
      operation: 'write',
      purpose: 'sensitive-operation',
      risk_level: 'L0',
      scope,
      idempotency_key: `idem-${safeRisk.toLowerCase()}-downgraded`,
    });
    denied(gatewayInput({
      policy: basePolicy({ rules: [baseRule({
        tool,
        operation: 'write',
        purpose: 'sensitive-operation',
        risk_level: safeRisk,
        scopes: [scope],
      })] }),
      grants: [baseGrant({ provider_scopes: [scope] })],
      request: downgradedRequest,
    }), 'operation_or_risk_denied');
    denied(gatewayInput({
      policy: basePolicy({ rules: [baseRule({
        tool,
        operation: 'write',
        purpose: 'sensitive-operation',
        risk_level: 'L0',
        scopes: [scope],
      })] }),
      grants: [baseGrant({ provider_scopes: [scope] })],
      request: downgradedRequest,
    }), 'policy_missing_or_invalid');
  }
});

test('approval binding covers approver, validity, context, idempotency, policy, grant and canonical action', () => {
  const fixture = highRiskFixture('L3');
  const otherHash = authorizationPayloadHash({ changed: true });
  const invalidInputs: AuthorizationGatewayInput[] = [
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, approved_by: 'other-human' } }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, approved_at: '2026-12-15T21:54:00.000Z' } }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, expires_at: '2026-12-15T22:16:00.000Z' } }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, resource: 'dialogix://tenant-a/other' } }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, context: 'other context' } }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, idempotency_key: 'idem-other' } }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: fixture.request, approval: { ...fixture.approval, payload_hash: otherHash } }),
    gatewayInput({ policy: { ...fixture.policy, revision: 2 }, grants: [fixture.grant], request: fixture.request, approval: fixture.approval }),
    gatewayInput({ policy: fixture.policy, grants: [{ ...fixture.grant, secret_ref: 'GUBERN_OTHER_GRANT' }], request: fixture.request, approval: fixture.approval }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: { ...fixture.request, context: 'changed context' }, approval: fixture.approval }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: { ...fixture.request, idempotency_key: 'idem-changed' }, approval: fixture.approval }),
    gatewayInput({ policy: fixture.policy, grants: [fixture.grant], request: { ...fixture.request, roles: ['ADMIN'] }, approval: fixture.approval }),
  ];
  for (const input of invalidInputs) denied(input, 'approval_invalid');
});

test('self-approval, malformed approval and approval expiry cannot authorize L3/L4', () => {
  const fixture = highRiskFixture('L4');
  denied(gatewayInput({
    policy: fixture.policy,
    grants: [fixture.grant],
    request: fixture.request,
    approval: createHumanApproval({
      request: fixture.request,
      policy: fixture.policy,
      grant: fixture.grant,
      approval_id: 'approval-self',
      approved_by: fixture.request.agent_id,
      approved_at: APPROVED_AT,
      expires_at: APPROVAL_EXPIRES,
    }),
  }), 'approval_invalid');
  denied({ ...fixture.input, approval: { action_hash: 'invalid' } }, 'approval_invalid');

  let current = NOW.getTime();
  const gateway = new AuthorizationGateway({ now: () => new Date(current) });
  assert.equal(gateway.authorize(fixture.input).allowed, true);
  current = Date.parse(fixture.approval.expires_at);
  const expired = gateway.authorize(fixture.input);
  assert.equal(expired.allowed, false);
  assert.equal(expired.reason, 'approval_expired');
  assert.equal(gateway.cacheEntryCount, 0);
});

test('generic SQL, remote shell/command and administrative proxy tools are always denied', () => {
  for (const tool of ['database.sql.query', 'remote.shell', 'remote.exec', 'admin.proxy', 'proxy.route.admin']) {
    const policy = basePolicy({ rules: [baseRule({ tool, operation: 'write', risk_level: 'L1', scopes: ['records.write'] })] });
    const grant = baseGrant({ provider_scopes: ['records.write'] });
    const request = baseRequest({ tool, operation: 'write', risk_level: 'L1', scope: 'records.write' });
    denied(gatewayInput({ policy, grants: [grant], request }), 'generic_tool_denied');
  }
});

test('agent cannot alter its own policy or elevate itself even with L4 approval', () => {
  for (const tool of ['authorization.policy.write', 'identity.role.grant']) {
    const policy = basePolicy({
      policy_id: 'protected-policy',
      rules: [baseRule({ tool, operation: 'write', purpose: 'sensitive-operation', risk_level: 'L4', scopes: [tool] })],
    });
    const grant = baseGrant({ provider_scopes: [tool], resource: 'gubern:policy:protected-policy' });
    const request = baseRequest({
      tool,
      operation: 'write',
      purpose: 'sensitive-operation',
      risk_level: 'L4',
      scope: tool,
      resource: grant.resource,
      payload: { agent_id: 'agent-ceo' },
      idempotency_key: `idem-${tool}`,
    });
    const approval = createHumanApproval({
      request,
      policy,
      grant,
      approval_id: 'approval-policy-change',
      approved_by: 'human-owner',
      approved_at: APPROVED_AT,
      expires_at: APPROVAL_EXPIRES,
    });
    denied(gatewayInput({ policy, grants: [grant], request, approval }), 'self_policy_modification_denied');
  }
});

test('plaintext secrets are refused and neither payload nor grant secrets reach append-only audit', () => {
  const canary = 'plain-text-canary-never-log';
  const payloadGateway = new AuthorizationGateway({ now: () => NOW });
  const payloadDecision = payloadGateway.authorize(gatewayInput({
    request: baseRequest({ payload: { access_token: canary } }),
  }));
  assert.equal(payloadDecision.reason, 'plaintext_secret_denied');
  assert.equal(JSON.stringify(payloadGateway.auditLog).includes(canary), false);
  const camelCaseDecision = payloadGateway.authorize(gatewayInput({
    request: baseRequest({ payload: { accessToken: canary } }),
  }));
  assert.equal(camelCaseDecision.reason, 'plaintext_secret_denied');
  assert.equal(JSON.stringify(payloadGateway.auditLog).includes(canary), false);

  const grantGateway = new AuthorizationGateway({ now: () => NOW });
  const grantDecision = grantGateway.authorize({
    version: 1,
    policy: basePolicy(),
    grants: [{ ...baseGrant(), token: canary }],
    request: baseRequest(),
  });
  assert.equal(grantDecision.reason, 'plaintext_secret_denied');
  assert.equal(JSON.stringify(grantGateway.auditLog).includes(canary), false);

  const referenceGateway = new AuthorizationGateway({ now: () => NOW });
  const businessValue = 'confidential-business-note';
  const referenceDecision = referenceGateway.authorize(gatewayInput({
    request: baseRequest({ payload: { credential_secret_ref: 'GUBERN_CUSTOMER_KEY', note: businessValue } }),
  }));
  assert.equal(referenceDecision.allowed, true);
  assert.equal(JSON.stringify(referenceGateway.auditLog).includes(businessValue), false);
});

test('audit events are append-only, immutable and record every decision without payload contents', () => {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  gateway.authorize(gatewayInput());
  gateway.authorize(gatewayInput({ request: baseRequest({ audience: 'wrong-audience' }) }));
  const log = gateway.auditLog;
  assert.equal(log.length, 2);
  assert.deepEqual(log.map((event) => event.sequence), [1, 2]);
  assert.deepEqual(log.map((event) => event.result), ['allow', 'deny']);
  assert.equal(Object.isFrozen(log), true);
  assert.equal(Object.isFrozen(log[0]), true);
  assert.throws(() => Reflect.apply(Array.prototype.push, log, [{}]), TypeError);
  assert.equal(Reflect.set(log[0]!, 'agent_id', 'changed'), false);
  assert.equal(JSON.stringify(log).includes('customer-1'), false);
});
