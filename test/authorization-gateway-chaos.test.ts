// C6-19 (Bloco B, somente testes): vetores além de X1–X12 de
// test/authorization-gateway.test.ts — grant malformado, capacidade
// desconhecida, ids com caixa/unicode/espaço e combinações de tenant.
// Nenhum src/ é alterado por esta frente; vetor fail-open demonstrado
// por sonda é registrado como [ABERTA] no handoff/inbox-human, não
// pinado aqui: (1) authorize escapa TypeError cru com grants esparsos;
// (2) rules esparsas da política são aceitas (o map pula o buraco);
// (3) createHumanApproval(null) lança TypeError cru.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AuthorizationGateway,
  authorizationBindingHash,
  authorizationPayloadHash,
  createHumanApproval,
  type AuthorizationGatewayInput,
  type AuthorizationGrant,
  type AuthorizationPolicy,
  type AuthorizationPolicyRule,
  type AuthorizationRequest,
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

function denied(input: unknown, reason: string): void {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const decision = gateway.authorize(input);
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, reason);
  assert.equal(decision.effective_scopes.length, 0);
  assert.equal(gateway.auditLog.at(-1)?.result, 'deny');
}

// Para vetores cuja razão exata é um detalhe interno já fail-closed
// (internal_error), pina-se somente o desfecho que importa: negar.
function deniedOnly(input: unknown): void {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const decision = gateway.authorize(input);
  assert.equal(decision.allowed, false);
  assert.equal(decision.effective_scopes.length, 0);
  assert.equal(gateway.auditLog.at(-1)?.result, 'deny');
}

function allowed(input: unknown): void {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const decision = gateway.authorize(input);
  assert.equal(decision.allowed, true, `esperado allow, veio ${decision.reason}`);
}

test('C6-19: grant malformado nega como grant_missing_or_invalid, nunca concede', () => {
  const missingIssuer = baseGrant();
  delete (missingIssuer as unknown as Record<string, unknown>).issuer;
  const malformed: unknown[] = [
    baseGrant({ status: 'ACTIVE' as never }),
    baseGrant({ status: 'enabled' as never }),
    baseGrant({ status: 'pending' as never }),
    baseGrant({ secret_ref: 'REF COM ESPAÇO' }),
    baseGrant({ expires_at: BEFORE }), // expires_at == not_before
    baseGrant({ not_before: '2026-12-15T21:00:00.000+00:00' }), // offset, não UTC Z
    baseGrant({ not_before: '2026-12-15T21:00:00Z' }), // sem milissegundos
    baseGrant({ not_before: '2026-02-30T21:00:00.000Z' }), // dia inexistente
    baseGrant({ provider_scopes: ['customer.records.read', 'customer.records.read'] }),
    baseGrant({ provider_scopes: [] }),
    baseGrant({ provider_scopes: ['Customer.Records.Read'] }),
    { ...baseGrant(), unexpected: true },
    missingIssuer,
    null,
    'grant-em-texto',
  ];
  for (const grant of malformed) {
    denied(gatewayInput({ grants: [grant as AuthorizationGrant] }), 'grant_missing_or_invalid');
  }
  denied({ version: 1, policy: basePolicy(), grants: baseGrant(), request: baseRequest() }, 'grant_missing_or_invalid');
  // id duplicado, mesmo com o segundo divergindo em tenant, invalida a lista inteira.
  denied(gatewayInput({ grants: [baseGrant(), baseGrant({ tenant_id: 'tenant-b' })] }), 'grant_missing_or_invalid');
  // Fronteira da lista: 512 grants passa; 513 nega antes de qualquer binding.
  const extras = (count: number) => Array.from({ length: count }, (_, i) => baseGrant({
    grant_id: `grant-extra-${i}`,
    secret_ref: `GUBERN_EXTRA_${i}`,
  }));
  allowed(gatewayInput({ grants: [baseGrant(), ...extras(511)] }));
  denied(gatewayInput({ grants: [baseGrant(), ...extras(512)] }), 'grant_missing_or_invalid');
  denied(gatewayInput({ grants: [] }), 'grant_not_found');
});

test('C6-19: bordas temporais do grant são inclusivas no início e exclusivas no fim', () => {
  denied(gatewayInput({ grants: [baseGrant({ not_before: '2026-12-15T22:00:00.001Z' })] }), 'grant_not_yet_valid');
  allowed(gatewayInput({ grants: [baseGrant({ not_before: NOW.toISOString() })] }));
  denied(gatewayInput({ grants: [baseGrant({ expires_at: NOW.toISOString() })] }), 'grant_expired');
  allowed(gatewayInput({ grants: [baseGrant({ expires_at: '2026-12-15T22:00:00.001Z' })] }));
});

test('C6-19: ids com caixa, unicode, espaço ou comprimento errado nunca casam', () => {
  for (const tenantId of ['Tenant-A', 'TENANT-A', 'tenant-a ', ' tenant-a', 'ténant-a', 'tenant_a', `t${'e'.repeat(64)}`]) {
    denied(gatewayInput({ request: baseRequest({ tenant_id: tenantId }) }), 'invalid_request');
  }
  // 64 caracteres é o comprimento máximo válido: parse passa e o binding nega.
  denied(gatewayInput({ request: baseRequest({ agent_id: 'a'.repeat(64) }) }), 'identity_mismatch');
  denied(gatewayInput({ request: baseRequest({ agent_id: 'a'.repeat(65) }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ origin: 'Agente' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ workspace_id: 'workspace a' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ tool: 'Customer.records' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ tool: 'customer.records ' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ scope: 'customer.records.read ' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ purpose: 'customer support' }) }), 'invalid_request');
  denied(gatewayInput({ grants: [baseGrant({ grant_id: 'Grant-Operational' })] }), 'grant_missing_or_invalid');
  denied(gatewayInput({ policy: basePolicy({ policy_id: 'Tenant-Policy' }) }), 'policy_missing_or_invalid');
  // Texto livre (issuer/context) exige borda limpa e sem controle, mas aceita unicode exato.
  denied(gatewayInput({ request: baseRequest({ context: ' read' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ context: 'read\ncustomer' }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ context: 'Bearer abcdef-token' }) }), 'plaintext_secret_denied');
  denied(gatewayInput({ request: baseRequest({ resource: 'https://user:pass@example.invalid/x' }) }), 'plaintext_secret_denied');
});

test('C6-19: combinações de tenant/domínio/produto cruzadas negam em qualquer lado', () => {
  denied(gatewayInput({ request: baseRequest({ tenant_id: null }) }), 'tenant_mismatch');
  denied(gatewayInput({ grants: [baseGrant({ tenant_id: 'tenant-b' })] }), 'tenant_mismatch');
  denied(gatewayInput({ policy: basePolicy({ tenant_id: 'tenant-b' }) }), 'tenant_mismatch');
  denied(gatewayInput({ grants: [baseGrant({ tenant_id: null })] }), 'tenant_mismatch');
  // Domínio coerente entre request e grant, divergente da política: nega na política.
  denied(gatewayInput({
    policy: basePolicy(),
    grants: [baseGrant({ domain: 'product_master', tenant_id: null })],
    request: baseRequest({ domain: 'product_master', tenant_id: null }),
  }), 'domain_mismatch');
  denied(gatewayInput({ request: baseRequest({ product_id: 'firmvs' }) }), 'product_mismatch');
  denied(gatewayInput({ grants: [baseGrant({ product_id: 'firmvs' })] }), 'product_mismatch');
  denied(gatewayInput({ policy: basePolicy({ product_id: 'firmvs' }) }), 'product_mismatch');
  // Cada campo de vínculo, isolado, tem sua razão própria.
  denied(gatewayInput({ request: baseRequest({ agent_id: 'agent-other' }) }), 'identity_mismatch');
  denied(gatewayInput({ request: baseRequest({ sponsor_id: 'other-user' }) }), 'identity_mismatch');
  denied(gatewayInput({ request: baseRequest({ workspace_id: 'workspace-b' }) }), 'workspace_mismatch');
  denied(gatewayInput({ request: baseRequest({ connection_id: 'connection-other' }) }), 'connection_mismatch');
  denied(gatewayInput({ grants: [baseGrant({ connection_id: 'connection-other' })] }), 'connection_mismatch');
  // Enums fora do conjunto fechado são inválidos já no parse, sem coerção.
  denied(gatewayInput({ request: baseRequest({ domain: 'TENANT' as never }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ domain: 'unknown' as never }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ operation: 'execute' as never }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ risk_level: 'L9' as never }) }), 'invalid_request');
  denied(gatewayInput({ policy: basePolicy({ revision: 0 }) }), 'policy_missing_or_invalid');
  denied(gatewayInput({ policy: basePolicy({ revision: 1_000_001 }) }), 'policy_missing_or_invalid');
  denied(gatewayInput({ policy: basePolicy({ revision: 1.5 }) }), 'policy_missing_or_invalid');
  allowed(gatewayInput({ policy: basePolicy({ revision: 1_000_000 }) }));
});

test('C6-19: capacidade desconhecida ou parcial nega (tool, purpose, escopo, operação, risco)', () => {
  denied(gatewayInput({ request: baseRequest({ tool: 'unknown.tool' }) }), 'tool_or_purpose_denied');
  denied(gatewayInput({ request: baseRequest({ purpose: 'unknown-purpose' }) }), 'tool_or_purpose_denied');
  denied(gatewayInput({ request: baseRequest({ scope: 'unknown.scope' }) }), 'scope_denied');
  // Escopo presente no grant mas ausente da regra da política.
  denied(gatewayInput({ request: baseRequest({ scope: 'customer.records.write' }) }), 'scope_denied');
  // Escopo presente na regra mas ausente do grant.
  denied(gatewayInput({
    policy: basePolicy({ rules: [baseRule({ scopes: ['customer.records.read', 'customer.records.write'] })] }),
    grants: [baseGrant({ provider_scopes: ['customer.records.read'] })],
    request: baseRequest({ scope: 'customer.records.write' }),
  }), 'scope_denied');
  // Política sem nenhuma regra não concede nada; leitura contra regra de escrita nega.
  denied(gatewayInput({ policy: basePolicy({ rules: [] }) }), 'tool_or_purpose_denied');
  denied(gatewayInput({
    policy: basePolicy({ rules: [baseRule({ operation: 'write', risk_level: 'L1', scopes: ['customer.records.write'] })] }),
  }), 'operation_or_risk_denied');
  // Risco acima do da regra exata nega; regra duplicada por identidade nega a política.
  denied(gatewayInput({
    policy: basePolicy({ rules: [baseRule({ operation: 'write', risk_level: 'L1', scopes: ['customer.records.write'] })] }),
    request: baseRequest({ operation: 'write', risk_level: 'L2', scope: 'customer.records.write' }),
  }), 'operation_or_risk_denied');
  denied(gatewayInput({
    policy: basePolicy({ rules: [...Array.from({ length: 257 }, (_, i) => baseRule({
      tool: `records.tool${i}`,
      scopes: [`records.scope${i}`],
    }))] }),
  }), 'policy_missing_or_invalid');
});

test('C6-19: estruturas impossíveis e tipos coagíveis negam sem lançar nem auditar allow', () => {
  const impossible: unknown[] = [
    null,
    [],
    'entrada-em-texto',
    42,
    {},
    { ...gatewayInput(), version: '1' },
    { ...gatewayInput(), version: 2 },
    { ...gatewayInput(), unexpected: true },
    { version: 1, policy: basePolicy(), grants: [baseGrant()] },
    gatewayInput({ request: baseRequest({ payload: [] as never }) }),
    gatewayInput({ request: baseRequest({ payload: null as never }) }),
    gatewayInput({ request: baseRequest({ roles: 'ADMIN' as never }) }),
    gatewayInput({ request: baseRequest({ roles: ['admin'] }) }),
    gatewayInput({ request: baseRequest({ roles: ['ADMIN', 'ADMIN'] }) }),
    gatewayInput({ request: baseRequest({ roles: ['ADMIN '] }) }),
    gatewayInput({ request: baseRequest({ idempotency_key: 'idem com espaço' }) }),
    gatewayInput({ request: baseRequest({ idempotency_key: 'idem-é' }) }),
    { version: 1, policy: null, grants: [baseGrant()], request: baseRequest() },
    { version: 1, policy: basePolicy(), grants: [baseGrant()], request: null },
  ];
  for (const input of impossible) deniedOnly(input);
  // Objetos com toString jamais são coagidos a enum/id válido.
  const evil = (text: string) => ({ toString: () => text });
  deniedOnly(gatewayInput({ request: baseRequest({ domain: evil('tenant') as never }) }));
  deniedOnly(gatewayInput({ request: baseRequest({ tenant_id: evil('tenant-a') as never }) }));
  deniedOnly(gatewayInput({ grants: [baseGrant({ status: evil('active') as never })] }));
  deniedOnly(gatewayInput({ policy: basePolicy({ revision: evil('1') as never }) }));
  // Esparsos fora os dois vetores [ABERTA] do cabeçalho: negam.
  deniedOnly(gatewayInput({ grants: [baseGrant({ provider_scopes: [, 'customer.records.read'] as string[] })] }));
  deniedOnly(gatewayInput({ policy: basePolicy({ rules: [baseRule({ scopes: [, 'customer.records.read'] as string[] })] }) }));
  deniedOnly(gatewayInput({ request: baseRequest({ roles: [, 'ADMIN'] as string[] }) }));
  // Relógio inválido, não-Date ou que lança: internal_error fail-closed.
  for (const now of [() => new Date('bogus'), () => 'agora' as never, () => { throw new Error('boom'); }]) {
    const gateway = new AuthorizationGateway({ now: now as never });
    const decision = gateway.authorize(gatewayInput());
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, 'internal_error');
    assert.equal(gateway.auditLog.at(-1)?.result, 'deny');
  }
});

test('C6-19: aprovação em L0, malformada ou nas bordas de validade não autoriza', () => {
  const rule = baseRule({ tool: 'message.email', operation: 'write', purpose: 'sensitive-operation', risk_level: 'L3', scopes: ['message.send'] });
  const policy = basePolicy({ rules: [rule] });
  const grant = baseGrant({ provider_scopes: ['message.send'] });
  const request = baseRequest({
    tool: 'message.email', operation: 'write', purpose: 'sensitive-operation',
    risk_level: 'L3', scope: 'message.send', idempotency_key: 'idem-l3-edge',
  });
  const mkApproval = (approvedAt: string, expiresAt: string) => createHumanApproval({
    request, policy, grant,
    approval_id: 'approval-edge', approved_by: 'human-owner',
    approved_at: approvedAt, expires_at: expiresAt,
  });
  // approved_at exatamente agora é válido; expires_at exatamente agora expirou.
  const atNow = new AuthorizationGateway({ now: () => NOW });
  assert.equal(atNow.authorize(gatewayInput({
    policy, grants: [grant], request,
    approval: mkApproval(NOW.toISOString(), new Date(NOW.getTime() + 15 * 60_000).toISOString()),
  })).allowed, true);
  denied(gatewayInput({
    policy, grants: [grant], request,
    approval: mkApproval('2026-12-15T21:45:00.000Z', NOW.toISOString()),
  }), 'approval_expired');
  // Aprovação presente em risco baixo é inválida; campo extra e null idem.
  const lowApproval = mkApproval(APPROVED_AT, APPROVAL_EXPIRES);
  denied(gatewayInput({ approval: lowApproval }), 'approval_invalid');
  denied({ ...gatewayInput({ policy, grants: [grant], request }), approval: { ...lowApproval, unexpected: true } }, 'approval_invalid');
  denied({ ...gatewayInput({ policy, grants: [grant], request }), approval: null }, 'approval_invalid');
  // Criar aprovação para L0 ou com janela vazia lança Error estável, nunca TypeError.
  assert.throws(() => createHumanApproval({
    request: baseRequest(), policy: basePolicy(), grant: baseGrant(),
    approval_id: 'approval-low', approved_by: 'human-owner',
    approved_at: APPROVED_AT, expires_at: APPROVAL_EXPIRES,
  }), { name: 'Error', message: /Dados inválidos/ });
  assert.throws(() => createHumanApproval({
    request, policy, grant, approval_id: 'approval-edge', approved_by: 'human-owner',
    approved_at: APPROVED_AT, expires_at: APPROVED_AT,
  }), { name: 'Error', message: /Dados inválidos/ });
});

test('C6-19: unicode é comparado por bytes exatos — NFC não casa NFD, NFD idêntico casa', () => {
  const nfc = 'dialogix-operational-café';
  const nfd = nfc.normalize('NFD');
  denied(gatewayInput({
    grants: [baseGrant({ audience: nfc })],
    request: baseRequest({ audience: nfd }),
  }), 'audience_mismatch');
  allowed(gatewayInput({
    grants: [baseGrant({ audience: nfd })],
    request: baseRequest({ audience: nfd }),
  }));
  // Ids unicode nem passam no parse, nas duas normalizações.
  denied(gatewayInput({ request: baseRequest({ tenant_id: nfc.normalize('NFC') }) }), 'invalid_request');
  denied(gatewayInput({ request: baseRequest({ tenant_id: nfc.normalize('NFD') }) }), 'invalid_request');
});

test('C6-19: payload com chaves hostis é dado, nunca poluição de protótipo nem vazamento', () => {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const payload = JSON.parse('{"__proto__":{"polluted-c619":true},"constructor":{"prototype":{"polluted2-c619":1}},"customer_id":"customer-1"}') as Record<string, unknown>;
  const decision = gateway.authorize(gatewayInput({ request: baseRequest({ payload }) }));
  assert.equal(decision.allowed, true);
  const probe = {} as Record<string, unknown>;
  assert.equal(probe['polluted-c619'], undefined);
  assert.equal(probe['polluted2-c619'], undefined);
  assert.equal(JSON.stringify(gateway.auditLog).includes('polluted-c619'), false);
  assert.equal(JSON.stringify(gateway.auditLog).includes('customer-1'), false);
});

test('C6-19: hash de payload direto — bordas de tamanho em bytes, profundidade e tipos impossíveis', () => {
  // {"a":"…"} tem 8 bytes de molde: 65528 chars ASCII = exatamente 64 KiB.
  assert.match(authorizationPayloadHash({ a: 'x'.repeat(65_528) }), /^[0-9a-f]{64}$/);
  assert.throws(() => authorizationPayloadHash({ a: 'x'.repeat(65_529) }), { name: 'Error', message: /excede 64 KiB/ });
  // 'é' ocupa 2 bytes UTF-8: o teto é em bytes, não em caracteres.
  assert.match(authorizationPayloadHash({ a: 'é'.repeat(32_764) }), /^[0-9a-f]{64}$/);
  assert.throws(() => authorizationPayloadHash({ a: 'é'.repeat(32_765) }), { name: 'Error', message: /excede 64 KiB/ });
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  assert.throws(() => authorizationPayloadHash(cyclic), { name: 'Error', message: /circular/ });
  assert.throws(() => authorizationPayloadHash({ n: 10n }), { name: 'Error', message: /não serializável/ });
  assert.throws(() => authorizationPayloadHash({ n: undefined }), { name: 'Error', message: /não serializável/ });
  assert.throws(() => authorizationPayloadHash({ arr: [1, , 3] }), { name: 'Error', message: /não serializável/ });
  assert.throws(() => authorizationPayloadHash(null), { name: 'Error', message: /Payload deve ser um objeto JSON/ });
  assert.throws(() => authorizationPayloadHash([1, 2]), { name: 'Error', message: /Payload deve ser um objeto JSON/ });
  let deep: Record<string, unknown> = { leaf: 1 };
  for (let i = 0; i < 40; i += 1) deep = { nested: deep };
  assert.throws(() => authorizationPayloadHash(deep), { name: 'Error', message: /profundidade/ });
  // segredo aninhado nomeado em camelCase também é recusado na superfície direta.
  assert.throws(() => authorizationPayloadHash({ outer: { clientSecret: 'x' } }), { name: 'Error', message: /segredo/i });
});

test('C6-19: autorização direta — binding hash e revogação lançam Error estável para malformados', () => {
  assert.throws(() => authorizationBindingHash(null as never, basePolicy(), baseGrant()), { name: 'Error', message: /Requisição inválida/ });
  assert.throws(
    () => authorizationBindingHash(baseRequest(), basePolicy(), { ...baseGrant(), token: 'x' } as never),
    { name: 'Error', message: /segredo/i },
  );
  const gateway = new AuthorizationGateway({ now: () => NOW });
  for (const bad of ['', 'BAD ID', 'GRANT-OPERATIONAL', 'a'.repeat(65), null, 123]) {
    assert.throws(() => gateway.revokeGrant(bad as never), { name: 'Error', message: /Grant ID inválido/ });
  }
  assert.doesNotThrow(() => gateway.revokeGrant('grant-operational'));
});

test('C6-19: cache não atravessa pedido alterado na mesma instância', () => {
  const gateway = new AuthorizationGateway({ now: () => NOW });
  const first = gateway.authorize(gatewayInput());
  assert.equal(first.allowed, true);
  assert.equal(gateway.authorize(gatewayInput()).cache_hit, true);
  const changedAudience = gateway.authorize(gatewayInput({ request: baseRequest({ audience: 'dialogix-other' }) }));
  assert.equal(changedAudience.allowed, false);
  assert.equal(changedAudience.reason, 'audience_mismatch');
  assert.equal(changedAudience.cache_hit, false);
  const changedPayload = gateway.authorize(gatewayInput({
    request: baseRequest({ payload: { customer_id: 'customer-2' } }),
  }));
  assert.equal(changedPayload.allowed, true);
  assert.equal(changedPayload.cache_hit, false);
  assert.notEqual(changedPayload.payload_hash, first.payload_hash);
});
