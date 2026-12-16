import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { AuthorizationGrant } from '../src/authorization-gateway.js';
import { ConnectorGrantStore, createGrantIssuanceApproval, type ConnectorGrantIssuance } from '../src/connector-grants.js';
import {
  EgressPolicyEvaluator,
  isAllowedEgressHost,
  type EgressDestination,
  type EgressInput,
  type EgressPolicy,
  type EgressReason,
  type EgressRequest,
} from '../src/egress-policy.js';

const NOW = new Date('2026-12-15T22:00:00.000Z');
const BEFORE = '2026-12-15T21:00:00.000Z';
const AFTER = '2026-12-15T23:00:00.000Z';

function destination(overrides: Partial<EgressDestination> = {}): EgressDestination {
  return {
    destination_id: 'provider-api',
    connection_id: 'connection-provider',
    host: 'api.provider.example',
    port: 443,
    path_prefixes: ['/v1/messages'],
    methods: ['POST'],
    allow_query: false,
    max_body_bytes: 1024 * 1024,
    ...overrides,
  };
}

function policy(overrides: Partial<EgressPolicy> = {}): EgressPolicy {
  return {
    policy_id: 'egress-policy',
    revision: 1,
    workspace_id: 'workspace-a',
    profile_id: 'provider-worker',
    default_action: 'deny',
    destinations: [destination()],
    ...overrides,
  };
}

function grant(overrides: Partial<AuthorizationGrant> = {}): AuthorizationGrant {
  return {
    grant_id: 'grant-provider',
    connection_id: 'connection-provider',
    secret_ref: 'vault:provider/workspace-a',
    status: 'active',
    not_before: BEFORE,
    expires_at: AFTER,
    issuer: 'https://issuer.provider.example',
    audience: 'provider-api',
    resource: 'https://api.provider.example/v1',
    provider_scopes: ['messages.create'],
    agent_id: 'agent-dev',
    sponsor_id: 'owner-user',
    domain: 'gubern_owner',
    product_id: 'gubern',
    tenant_id: null,
    workspace_id: 'workspace-a',
    department_id: 'engineering',
    ...overrides,
  };
}

function request(overrides: Partial<EgressRequest> = {}): EgressRequest {
  return {
    request_id: 'request-1',
    session_id: 'session-1',
    workspace_id: 'workspace-a',
    profile_id: 'provider-worker',
    destination_id: 'provider-api',
    grant_id: 'grant-provider',
    method: 'POST',
    url: 'https://api.provider.example/v1/messages',
    header_names: ['content-type', 'accept'],
    body_bytes: 2048,
    ...overrides,
  };
}

function input(overrides: { policy?: unknown; grants?: unknown; request?: unknown } = {}): EgressInput {
  return {
    version: 1,
    policy: (overrides.policy ?? policy()) as EgressPolicy,
    grants: (overrides.grants ?? [grant()]) as AuthorizationGrant[],
    request: (overrides.request ?? request()) as EgressRequest,
  };
}

function expectDeny(reason: EgressReason, value: unknown, evaluator = new EgressPolicyEvaluator({ now: () => NOW })): void {
  const decision = evaluator.evaluate(value);
  assert.equal(decision.allowed, false, `expected deny ${reason}`);
  assert.equal(decision.reason, reason);
}

test('allows only the exact declared destination, method, path and active grant', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  const decision = evaluator.evaluate(input());
  assert.deepEqual({ ...decision }, { allowed: true, reason: 'allowed', destination_id: 'provider-api', audit_sequence: 1 });
  assert.ok(Object.isFrozen(decision));
  assert.equal(evaluator.evaluate(input({ request: request({ url: 'https://api.provider.example/v1/messages/batches' }) })).allowed, true);
  assert.equal(evaluator.evaluate(input({ request: request({ url: 'https://api.provider.example:443/v1/messages' }) })).allowed, true);
  assert.equal(evaluator.evaluate(input({ request: request({ url: 'https://API.provider.example/v1/messages' }) })).allowed, true);
});

test('default deny: malformed input, policy or request fails closed without throwing', () => {
  expectDeny('invalid_input', null);
  expectDeny('invalid_input', { ...input(), version: 2 });
  expectDeny('invalid_input', { ...input(), extra: true });
  expectDeny('invalid_input', input({ request: { ...request(), extra: 1 } }));
  expectDeny('invalid_input', input({ request: request({ body_bytes: -1 }) }));
  expectDeny('policy_invalid', input({ policy: { ...policy(), default_action: 'allow' } }));
  expectDeny('policy_invalid', input({ policy: policy({ destinations: [destination(), destination()] }) }));
  expectDeny('policy_invalid', input({ policy: policy({ destinations: [destination({ host: '*.provider.example' })] }) }));
  expectDeny('policy_invalid', input({ policy: policy({ destinations: [destination({ port: 8443 })] }) }));
  expectDeny('policy_invalid', input({ policy: policy({ destinations: [destination({ path_prefixes: ['/v1/../admin'] })] }) }));
  expectDeny('policy_invalid', input({ policy: policy({ destinations: [destination({ methods: ['CONNECT' as 'POST'] })] }) }));
  expectDeny('policy_invalid', input({ policy: policy({ destinations: [destination({ max_body_bytes: 64 * 1024 * 1024 })] }) }));
  expectDeny('destination_not_allowed', input({ policy: policy({ destinations: [] }) }));
});

test('workspace, profile and destination are bound', () => {
  expectDeny('workspace_mismatch', input({ request: request({ workspace_id: 'workspace-b' }) }));
  expectDeny('profile_mismatch', input({ request: request({ profile_id: 'other-worker' }) }));
  expectDeny('destination_not_allowed', input({ request: request({ destination_id: 'other-api' }) }));
});

test('only https to an exact public DNS host; no IP literals, internal names or credentials in URL', () => {
  expectDeny('scheme_denied', input({ request: request({ url: 'http://api.provider.example/v1/messages' }) }));
  expectDeny('scheme_denied', input({ request: request({ url: 'wss://api.provider.example/v1/messages' }) }));
  expectDeny('credentials_in_url_denied', input({ request: request({ url: 'https://user:pass@api.provider.example/v1/messages' }) }));
  expectDeny('credentials_in_url_denied', input({ request: request({ url: 'https://api.provider.example@evil.example/v1/messages' }) }));
  expectDeny('host_mismatch', input({ request: request({ url: 'https://evil.example/v1/messages' }) }));
  expectDeny('host_mismatch', input({ request: request({ url: 'https://api.provider.example.evil.example/v1/messages' }) }));
  expectDeny('port_mismatch', input({ request: request({ url: 'https://api.provider.example:8443/v1/messages' }) }));
  for (const url of [
    'https://127.0.0.1/v1/messages', 'https://2130706433/v1/messages', 'https://[::1]/v1/messages',
    'https://169.254.169.254/latest/meta-data', 'https://localhost/v1/messages', 'https://metadata.google.internal/x',
    'https://printer.local/x', 'https://api.provider.example./v1/messages', 'https://xn--pple-43d.com/x',
  ]) {
    expectDeny('host_denied', input({ request: request({ url }) }));
  }
  assert.equal(isAllowedEgressHost('api.provider.example'), true);
  assert.equal(isAllowedEgressHost('API.provider.example'), false);
  assert.equal(isAllowedEgressHost('example'), false);
  assert.equal(isAllowedEgressHost('10.0.0.1'), false);
});

test('path, traversal, query and fragment are constrained', () => {
  expectDeny('path_denied', input({ request: request({ url: 'https://api.provider.example/v1/admin' }) }));
  expectDeny('path_denied', input({ request: request({ url: 'https://api.provider.example/v1/messagesX' }) }));
  expectDeny('path_denied', input({ request: request({ url: 'https://api.provider.example/v1/messages#frag' }) }));
  expectDeny('url_invalid', input({ request: request({ url: 'https://api.provider.example/v1/messages/../../admin' }) }));
  expectDeny('url_invalid', input({ request: request({ url: 'https://api.provider.example/v1/messages/%2e%2e/admin' }) }));
  expectDeny('url_invalid', input({ request: request({ url: 'https://api.provider.example/v1/messages%2fadmin' }) }));
  expectDeny('url_invalid', input({ request: request({ url: 'https://api.provider.example\\v1/messages' }) }));
  expectDeny('url_invalid', input({ request: request({ url: 'https://api.provider.example/v1/messages\nX' }) }));
  expectDeny('url_invalid', input({ request: request({ url: 'not a url' }) }));
  expectDeny('query_denied', input({ request: request({ url: 'https://api.provider.example/v1/messages?leak=1' }) }));
  const withQuery = policy({ destinations: [destination({ allow_query: true })] });
  assert.equal(new EgressPolicyEvaluator({ now: () => NOW }).evaluate(input({ policy: withQuery, request: request({ url: 'https://api.provider.example/v1/messages?beta=1' }) })).allowed, true);
});

test('methods are allowlisted and read methods carry no body', () => {
  expectDeny('method_denied', input({ request: request({ method: 'DELETE' }) }));
  expectDeny('method_denied', input({ request: request({ method: 'post' }) }));
  expectDeny('method_denied', input({ request: request({ method: 'CONNECT' }) }));
  const readOnly = policy({ destinations: [destination({ methods: ['GET'] })] });
  assert.equal(new EgressPolicyEvaluator({ now: () => NOW }).evaluate(input({ policy: readOnly, request: request({ method: 'GET', body_bytes: 0 }) })).allowed, true);
  expectDeny('body_too_large', input({ policy: readOnly, request: request({ method: 'GET', body_bytes: 1 }) }));
  expectDeny('body_too_large', input({ request: request({ body_bytes: 1024 * 1024 + 1 }) }));
});

test('the worker never sends credential, cookie or forwarding headers; the proxy injects from secret_ref', () => {
  for (const name of ['authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'host', 'x-forwarded-for', 'Content-Type', 'bad header']) {
    expectDeny('header_denied', input({ request: request({ header_names: ['accept', name] }) }));
  }
});

test('grant binding: missing, ambiguous, other connection/workspace, revoked, not yet valid or expired', () => {
  expectDeny('grant_missing', input({ grants: [] }));
  expectDeny('grant_mismatch', input({ grants: [grant(), grant()] }));
  expectDeny('grant_mismatch', input({ grants: [grant({ connection_id: 'connection-other' })] }));
  expectDeny('grant_mismatch', input({ grants: [grant({ workspace_id: 'workspace-b' })] }));
  expectDeny('grant_mismatch', input({ grants: [grant({ expires_at: 'tomorrow' })] }));
  expectDeny('grant_revoked', input({ grants: [grant({ status: 'revoked' })] }));
  expectDeny('grant_not_yet_valid', input({ grants: [grant({ not_before: '2026-12-15T22:30:00.000Z' })] }));
  expectDeny('grant_expired', input({ grants: [grant({ expires_at: NOW.toISOString() })] }));
});

test('integration with ConnectorGrantStore: revocation stops egress immediately', () => {
  const store = new ConnectorGrantStore({ now: () => NOW });
  const issuance: ConnectorGrantIssuance = {
    version: 1,
    grant_id: 'grant-provider',
    connection_id: 'connection-provider',
    secret_ref: 'vault:provider/workspace-a',
    not_before: BEFORE,
    expires_at: AFTER,
    issuer: 'https://issuer.provider.example',
    audience: 'provider-api',
    resource: 'https://api.provider.example/v1',
    provider_scopes: ['messages.create'],
    agent_id: 'agent-dev',
    sponsor_id: 'owner-user',
    domain: 'gubern_owner',
    product_id: 'gubern',
    tenant_id: null,
    workspace_id: 'workspace-a',
    department_id: 'engineering',
    requested_by: 'agent-dev',
  };
  const approval = createGrantIssuanceApproval({
    issuance,
    approval_id: 'approval-provider',
    approved_by: 'owner-user',
    approved_at: '2026-12-15T21:55:00.000Z',
    expires_at: '2026-12-15T22:15:00.000Z',
  });
  const issued = store.issue(issuance, {
    id: 'connection-provider',
    workspace_id: 'workspace-a',
    system_id: 'provider',
    display_name: 'Provider API',
    interface: 'api',
    authority_domain: 'gubern_owner',
    data_classification: 'confidential',
    risk_level: 'L2',
    declared_read_actions: [],
    declared_write_actions: ['messages.create'],
    requires_human_approval: true,
    status: 'proposed',
  }, approval);
  assert.equal(issued.reason, 'issued');
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  assert.equal(evaluator.evaluate(input({ grants: store.gatewayGrants('workspace-a') })).allowed, true);
  store.revoke({ grant_id: 'grant-provider', revoked_by: 'owner-user', reason: 'security_incident' });
  expectDeny('grant_revoked', input({ grants: store.gatewayGrants('workspace-a') }), evaluator);
  expectDeny('grant_missing', input({ grants: store.gatewayGrants('workspace-b') }), evaluator);
});

test('audit is append-only, frozen and never records URL path, query, headers or secret_ref', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  evaluator.evaluate(input());
  evaluator.evaluate(input({ request: request({ url: 'https://api.provider.example/v1/messages?token=abc' }) }));
  evaluator.evaluate(null);
  const log = evaluator.auditLog;
  assert.deepEqual(log.map((e) => [e.sequence, e.result, e.reason, e.host]), [
    [1, 'allow', 'allowed', 'api.provider.example'],
    [2, 'deny', 'query_denied', 'api.provider.example'],
    [3, 'deny', 'invalid_input', null],
  ]);
  assert.ok(Object.isFrozen(log) && log.every((e) => Object.isFrozen(e)));
  assert.throws(() => (log as unknown as unknown[]).push({}));
  assert.doesNotMatch(JSON.stringify(log), /token=|abc|\/v1\/messages|vault:|content-type/);
});

test('contract enumerates exactly the evaluator reasons', async () => {
  const schema = JSON.parse(await readFile('contracts/egress-policy.schema.json', 'utf8'));
  const reasons: EgressReason[] = [
    'allowed', 'invalid_input', 'policy_invalid', 'workspace_mismatch', 'profile_mismatch',
    'destination_not_allowed', 'url_invalid', 'scheme_denied', 'credentials_in_url_denied', 'host_denied',
    'host_mismatch', 'port_mismatch', 'path_denied', 'query_denied', 'method_denied', 'header_denied',
    'body_too_large', 'grant_missing', 'grant_revoked', 'grant_not_yet_valid', 'grant_expired', 'grant_mismatch',
  ];
  assert.deepEqual([...schema.$defs.reason.enum].sort(), [...reasons].sort());
  assert.equal(schema.$defs.policy.properties.default_action.const, 'deny');
  assert.equal(schema.$defs.destination.properties.port.const, 443);
  assert.deepEqual([...schema.$defs.request.required].sort(), Object.keys(request()).sort());
});

function connectInput(overrides: { policy?: Record<string, unknown>; request?: Record<string, unknown> } = {}): unknown {
  return {
    version: 1,
    policy: {
      policy_id: 'egress-connect',
      revision: 1,
      workspace_id: 'gubern',
      profile_id: 'claude-owner-subscription',
      mode: 'connect',
      default_action: 'deny',
      hosts: [{ destination_id: 'anthropic-api', host: 'api.anthropic.com', port: 443 }],
      ...overrides.policy,
    },
    request: {
      request_id: 'connect-1',
      session_id: 'session-1',
      workspace_id: 'gubern',
      profile_id: 'claude-owner-subscription',
      authority: 'api.anthropic.com:443',
      ...overrides.request,
    },
  };
}

function connectDeny(reason: EgressReason, value: unknown): void {
  const decision = new EgressPolicyEvaluator({ now: () => NOW }).evaluateConnect(value);
  assert.equal(decision.allowed, false, `expected deny ${reason}`);
  assert.equal(decision.reason, reason);
}

test('CONNECT mode allows only allowlisted host:443, case-insensitively, and never throws', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  assert.deepEqual({ ...evaluator.evaluateConnect(connectInput()) }, { allowed: true, reason: 'allowed', destination_id: 'anthropic-api', audit_sequence: 1 });
  assert.equal(evaluator.evaluateConnect(connectInput({ request: { authority: 'API.Anthropic.com:443' } })).allowed, true);
  connectDeny('invalid_input', null);
  connectDeny('invalid_input', { ...(connectInput() as object), extra: 1 });
  connectDeny('policy_invalid', connectInput({ policy: { default_action: 'allow' } }));
  connectDeny('policy_invalid', connectInput({ policy: { mode: 'http' } }));
  connectDeny('policy_invalid', connectInput({ policy: { hosts: [{ destination_id: 'x', host: '*.anthropic.com', port: 443 }] } }));
  connectDeny('policy_invalid', connectInput({ policy: { hosts: [{ destination_id: 'x', host: 'api.anthropic.com', port: 8443 }] } }));
  connectDeny('policy_invalid', connectInput({ policy: { hosts: [
    { destination_id: 'a', host: 'api.anthropic.com', port: 443 }, { destination_id: 'b', host: 'api.anthropic.com', port: 443 },
  ] } }));
  connectDeny('workspace_mismatch', connectInput({ request: { workspace_id: 'other' } }));
  connectDeny('profile_mismatch', connectInput({ request: { profile_id: 'other-profile' } }));
  connectDeny('destination_not_allowed', connectInput({ request: { authority: 'statsig.anthropic.com:443' } }));
  connectDeny('port_mismatch', connectInput({ request: { authority: 'api.anthropic.com:80' } }));
  for (const authority of ['api.anthropic.com', 'user@api.anthropic.com:443', '[::1]:443', 'api.anthropic.com:443/x', ' api.anthropic.com:443']) {
    connectDeny('url_invalid', connectInput({ request: { authority } }));
  }
  for (const authority of ['127.0.0.1:443', '169.254.169.254:443', 'localhost:443', 'metadata.google.internal:443']) {
    connectDeny('host_denied', connectInput({ request: { authority } }));
  }
});

test('CONNECT audit records host and CONNECT only, shares the sequence with HTTP decisions', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  evaluator.evaluate(input());
  evaluator.evaluateConnect(connectInput());
  evaluator.evaluateConnect(connectInput({ request: { authority: 'evil.example:443' } }));
  assert.deepEqual(evaluator.auditLog.map((e) => [e.sequence, e.method, e.host, e.reason]), [
    [1, 'POST', 'api.provider.example', 'allowed'],
    [2, 'CONNECT', 'api.anthropic.com', 'allowed'],
    [3, 'CONNECT', 'evil.example', 'destination_not_allowed'],
  ]);
  assert.ok(evaluator.auditLog.every((e) => Object.isFrozen(e)));
});
