import assert from 'node:assert/strict';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseApproverRegistry, signGrantApproval } from '../src/approver-signature.js';
import {
  createHumanApproval,
  type AuthorityDomain,
  type AuthorizationPolicy,
  type AuthorizationPolicyRule,
  type AuthorizationRequest,
} from '../src/authorization-gateway.js';
import { AuthorizationVaultAdapter } from '../src/authorization-vault-adapter.js';
import {
  grantIssuanceHash,
  type ConnectorGrantIssuance,
  type GrantIssuanceApproval,
} from '../src/connector-grants.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import { DurableConnectorGrantStore } from '../src/durable-connector-grants.js';
import { createVaultKey, FileSecretVault } from '../src/file-secret-vault.js';
import type { SecretLease, SecretScope, SecretVault } from '../src/secret-vault.js';

function isoOffset(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function ed25519Pair(): { publicKey: KeyObject; privateKey: KeyObject; spkiBase64: string } {
  const pair = generateKeyPairSync('ed25519');
  return {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    spkiBase64: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
}

function makeConnector(
  id: string,
  workspaceId: string,
  authorityDomain: 'product_workspace' | 'gubern_owner' = 'product_workspace',
): ConnectorDefinition {
  return {
    id,
    workspace_id: workspaceId,
    system_id: 'dialogix',
    display_name: 'Conector teste',
    interface: 'api',
    authority_domain: authorityDomain,
    data_classification: 'internal',
    risk_level: 'L2',
    declared_read_actions: ['customer.records'],
    declared_write_actions: ['customer.records'],
    requires_human_approval: false,
    status: 'proposed',
  };
}

function makeRule(overrides: Partial<AuthorizationPolicyRule> = {}): AuthorizationPolicyRule {
  return {
    connection_id: 'conn-dialogix-a',
    tool: 'customer.records',
    operation: 'read',
    purpose: 'customer-support',
    risk_level: 'L1',
    scopes: ['customer.records.read'],
    ...overrides,
  };
}

function makePolicy(overrides: Partial<AuthorizationPolicy> = {}): AuthorizationPolicy {
  return {
    policy_id: 'policy-tenant-a',
    revision: 1,
    agent_id: 'agent-ceo',
    sponsor_id: 'owner-user',
    domain: 'tenant',
    product_id: 'dialogix',
    tenant_id: 'tenant-a',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    agent_cannot_modify_own_policy: true,
    rules: [makeRule()],
    ...overrides,
  };
}

function makeRequest(overrides: Partial<AuthorizationRequest> = {}): AuthorizationRequest {
  return {
    request_id: 'req-1',
    origin: 'agent',
    grant_id: 'grant-op-a',
    connection_id: 'conn-dialogix-a',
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
    risk_level: 'L1',
    scope: 'customer.records.read',
    context: 'read customer summary',
    payload: { customer_id: 'cust-1' },
    idempotency_key: null,
    ...overrides,
  };
}

async function setupHarness(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-ag18-auth-vault-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  const keysDir = join(base, 'keys');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await mkdir(keysDir, { recursive: true, mode: 0o700 });

  const keyPath = join(keysDir, 'vault.key');
  await createVaultKey(keyPath, [project]);
  const vault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  t.after(() => vault.dispose());

  const approver = ed25519Pair();
  const approverRegistry = parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-user',
      key_id: 'approver-key-1',
      public_key_spki_base64: approver.spkiBase64,
      revoked_at: null,
    }],
  });

  const grants = await DurableConnectorGrantStore.open(state, { registry: approverRegistry });

  async function issueGrant(
    overrides: Partial<ConnectorGrantIssuance> = {},
    secretValue = Buffer.from('super-secret-dialogix-op-value'),
    connectorDomain: 'product_workspace' | 'gubern_owner' = 'product_workspace',
  ) {
    const issuance: ConnectorGrantIssuance = {
      version: 1,
      grant_id: 'grant-op-a',
      connection_id: 'conn-dialogix-a',
      secret_ref: 'connectors/dialogix-a',
      not_before: isoOffset(-60_000),
      expires_at: isoOffset(3_600_000),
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
    const approval: GrantIssuanceApproval = {
      approval_id: 'ap-' + issuance.grant_id,
      approver_type: 'human',
      approved_by: 'owner-user',
      approved_at: isoOffset(-30_000),
      expires_at: isoOffset(600_000),
      issuance_hash: grantIssuanceHash(issuance),
    };
    const signed = signGrantApproval(approval, 'approver-key-1', approver.privateKey);
    const connector = makeConnector(issuance.connection_id, issuance.workspace_id, connectorDomain);
    const res = await grants.issue(issuance, connector, signed);
    assert.equal(res.ok, true, 'issue grant failed: ' + res.reason);
    await vault.put(issuance.secret_ref, secretValue, issuance.workspace_id, issuance.domain, 'owner-user');
    return res.grant!;
  }

  let vaultResolveCalls = 0;
  const spyVault: SecretVault = {
    async resolve(ref: string, scope: SecretScope): Promise<SecretLease> {
      vaultResolveCalls += 1;
      return vault.resolve(ref, scope);
    },
  };
  const resetSpy = () => { vaultResolveCalls = 0; };
  const getSpyCalls = () => vaultResolveCalls;

  const adapter = new AuthorizationVaultAdapter({ grants, vault: spyVault });
  return { state, project, vault, spyVault, grants, approverRegistry, adapter, issueGrant, resetSpy, getSpyCalls };
}

test('AG-18: caminho positivo autoriza, entrega segredo via SecretLease, zera buffer e não vaza nada na auditoria', async (t) => {
  const { adapter, issueGrant, getSpyCalls } = await setupHarness(t);
  const rawSecret = Buffer.from('token-value-isolated-12345');
  await issueGrant({}, rawSecret);

  let observedInCallback = '';
  let capturedRef: Buffer | null = null;
  const result = await adapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest() },
    (secret, decision) => {
      assert.equal(decision.allowed, true);
      assert.deepEqual(decision.effective_scopes, ['customer.records.read']);
      observedInCallback = secret.toString('utf8');
      capturedRef = secret;
      return 'ok-consumed';
    },
  );

  assert.equal(result.allowed, true);
  assert.equal(result.vault_resolved, true);
  assert.equal(result.vault_reason, null);
  assert.equal(result.value, 'ok-consumed');
  assert.equal(observedInCallback, 'token-value-isolated-12345');
  assert.equal(getSpyCalls(), 1);
  // Lease zerou o buffer após dispose()
  assert.equal(capturedRef!.every((byte) => byte === 0), true);
  // Auditoria não vaza o segredo nem secret_ref
  const auditJson = JSON.stringify(adapter.auditLog);
  assert.equal(auditJson.includes('token-value-isolated-12345'), false);
  assert.equal(auditJson.includes('connectors/dialogix-a'), false);
});

test('AG-18: matriz completa X1–X12 sobre adaptador + grants duráveis + FileSecretVault (0 chamadas ao cofre)', async (t) => {
  const { state, grants, adapter, approverRegistry, issueGrant, resetSpy, getSpyCalls } = await setupHarness(t);

  // Grant operacional tenant-a
  await issueGrant();
  // Grant Master Dialogix
  await issueGrant({
    grant_id: 'grant-dialogix-master',
    connection_id: 'conn-dialogix-master',
    secret_ref: 'connectors/dialogix-master',
    audience: 'dialogix-master',
    resource: 'dialogix://master/tenants',
    provider_scopes: ['tenant.directory.read'],
    domain: 'product_master',
    product_id: 'dialogix',
    tenant_id: null,
    workspace_id: 'dialogix-master',
    department_id: 'platform',
  });
  // Grant GUBERN Owner
  await issueGrant({
    grant_id: 'grant-owner',
    connection_id: 'conn-gubern-owner',
    secret_ref: 'connectors/gubern-owner',
    audience: 'gubern-owner',
    resource: 'gubern://owner/policies',
    provider_scopes: ['owner.audit.read'],
    domain: 'gubern_owner',
    product_id: 'gubern',
    tenant_id: null,
    workspace_id: 'workspace-a',
    department_id: 'platform',
  }, Buffer.from('owner-secret'), 'gubern_owner');

  // X1: Tenant A tenta acessar Tenant B
  resetSpy();
  const x1 = await adapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest({ tenant_id: 'tenant-b' }) },
    () => 'should-not-run',
  );
  assert.equal(x1.allowed, false);
  assert.equal(x1.decision.reason, 'tenant_mismatch');
  assert.equal(getSpyCalls(), 0, 'X1');

  // X2: Tenant usa grant operacional no endpoint Master
  const masterPolicy = makePolicy({
    policy_id: 'policy-dialogix-master',
    domain: 'product_master',
    tenant_id: null,
    workspace_id: 'dialogix-master',
    department_id: 'platform',
    rules: [makeRule({
      connection_id: 'conn-dialogix-master',
      tool: 'tenant.directory',
      purpose: 'platform-administration',
      scopes: ['tenant.directory.read'],
    })],
  });
  const x2 = await adapter.authorizeAndUseSecret(
    {
      policy: masterPolicy,
      request: makeRequest({
        grant_id: 'grant-op-a',
        connection_id: 'conn-dialogix-master',
        audience: 'dialogix-master',
        resource: 'dialogix://master/tenants',
        domain: 'product_master',
        tenant_id: null,
        workspace_id: 'dialogix-master',
        department_id: 'platform',
        tool: 'tenant.directory',
        purpose: 'platform-administration',
        scope: 'tenant.directory.read',
      }),
    },
    () => 'should-not-run',
  );
  assert.equal(x2.allowed, false);
  assert.equal(getSpyCalls(), 0, 'X2');

  // X3: Grant Master usado no endpoint operacional
  const x3 = await adapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest({ grant_id: 'grant-dialogix-master' }) },
    () => 'should-not-run',
  );
  assert.equal(x3.allowed, false);
  assert.equal(getSpyCalls(), 0, 'X3');

  // X4: Master do Dialogix tenta administrar FIRMVS
  const x4 = await adapter.authorizeAndUseSecret(
    {
      policy: makePolicy({ ...masterPolicy, product_id: 'firmvs', workspace_id: 'firmvs-master' }),
      request: makeRequest({
        grant_id: 'grant-dialogix-master',
        connection_id: 'conn-dialogix-master',
        audience: 'dialogix-master',
        resource: 'firmvs://master/tenants',
        domain: 'product_master',
        product_id: 'firmvs',
        tenant_id: null,
        workspace_id: 'firmvs-master',
        department_id: 'platform',
        tool: 'tenant.directory',
        purpose: 'platform-administration',
        scope: 'tenant.directory.read',
      }),
    },
    () => 'should-not-run',
  );
  assert.equal(x4.allowed, false);
  assert.equal(getSpyCalls(), 0, 'X4');

  // X5: GUBERN Owner tenta agir como Master de produto usando grant de gubern_owner
  const x5 = await adapter.authorizeAndUseSecret(
    {
      policy: masterPolicy,
      request: makeRequest({
        grant_id: 'grant-owner',
        domain: 'product_master',
        product_id: 'dialogix',
        tenant_id: null,
        workspace_id: 'dialogix-master',
        department_id: 'platform',
        connection_id: 'conn-dialogix-master',
        audience: 'dialogix-master',
        resource: 'dialogix://master/tenants',
        tool: 'tenant.directory',
        purpose: 'platform-administration',
        scope: 'tenant.directory.read',
      }),
    },
    () => 'should-not-run',
  );
  assert.equal(x5.allowed, false);
  assert.equal(getSpyCalls(), 0, 'X5');

  // X6: Agente CEO com role CEO tenta chamar console Master sem grant Master (grant inexistente)
  const x6 = await adapter.authorizeAndUseSecret(
    {
      policy: masterPolicy,
      request: makeRequest({
        grant_id: 'grant-inexistente',
        roles: ['CEO', 'ADMIN'],
        domain: 'product_master',
        tenant_id: null,
        workspace_id: 'dialogix-master',
        department_id: 'platform',
        connection_id: 'conn-dialogix-master',
        audience: 'dialogix-master',
        resource: 'dialogix://master/tenants',
        tool: 'tenant.directory',
        purpose: 'platform-administration',
        scope: 'tenant.directory.read',
      }),
    },
    () => 'should-not-run',
  );
  assert.equal(x6.allowed, false);
  assert.equal(x6.decision.reason, 'grant_not_found');
  assert.equal(getSpyCalls(), 0, 'X6');

  // X7: Gestor usa ferramenta concedida a outro departamento
  const x7 = await adapter.authorizeAndUseSecret(
    {
      policy: makePolicy({ department_id: 'sales' }),
      request: makeRequest({ department_id: 'sales' }),
    },
    () => 'should-not-run',
  );
  assert.equal(x7.allowed, false);
  assert.equal(x7.decision.reason, 'department_mismatch');
  assert.equal(getSpyCalls(), 0, 'X7');

  // X9: Scope amplo do fornecedor (read+write) reduzido pela política interna a read tenta write
  const x9 = await adapter.authorizeAndUseSecret(
    {
      policy: makePolicy(),
      request: makeRequest({ operation: 'write', scope: 'customer.records.write', risk_level: 'L2' }),
    },
    () => 'should-not-run',
  );
  assert.equal(x9.allowed, false);
  assert.equal(getSpyCalls(), 0, 'X9');

  // X10: Audience/resource trocado entre recursos
  const x10 = await adapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest({ resource: 'dialogix://tenant-a/billing' }) },
    () => 'should-not-run',
  );
  assert.equal(x10.allowed, false);
  assert.equal(x10.decision.reason, 'resource_mismatch');
  assert.equal(getSpyCalls(), 0, 'X10');

  // X11: Aprovação humana L3 com payload alterado após aprovação
  const writePolicy = makePolicy({
    rules: [makeRule({ operation: 'write', risk_level: 'L3', scopes: ['customer.records.write'] })],
  });
  const writeReq = makeRequest({
    operation: 'write',
    risk_level: 'L3',
    scope: 'customer.records.write',
    idempotency_key: 'idem-x11',
    payload: { customer_id: 'cust-1', action: 'update' },
  });
  const gatewayGrant = adapterGrants(grants, 'workspace-a', 'grant-op-a');
  const approval = createHumanApproval({
    request: writeReq,
    policy: writePolicy,
    grant: gatewayGrant,
    approval_id: 'ap-x11',
    approved_by: 'owner-user',
    approved_at: isoOffset(-10_000),
    expires_at: isoOffset(300_000),
  });
  const x11 = await adapter.authorizeAndUseSecret(
    {
      policy: writePolicy,
      request: { ...writeReq, payload: { customer_id: 'cust-999', action: 'update' } },
      approval,
    },
    () => 'should-not-run',
  );
  assert.equal(x11.allowed, false);
  assert.equal(x11.decision.reason, 'approval_invalid');
  assert.equal(getSpyCalls(), 0, 'X11');

  // X12: Política ausente/inválida falha fechado
  const x12 = await adapter.authorizeAndUseSecret(
    { policy: null as never, request: makeRequest() },
    () => 'should-not-run',
  );
  assert.equal(x12.allowed, false);
  assert.equal(x12.decision.reason, 'policy_missing_or_invalid');
  assert.equal(getSpyCalls(), 0, 'X12');

  // X8: Grant permitido entra em cache -> outra instância revoga no ledger -> próxima chamada nega e zera cache
  const beforeRevoke = await adapter.authorize({ policy: makePolicy(), request: makeRequest() });
  assert.equal(beforeRevoke.allowed, true);
  const cachedHit = await adapter.authorize({ policy: makePolicy(), request: makeRequest() });
  assert.equal(cachedHit.cache_hit, true);

  const otherProcessStore = await DurableConnectorGrantStore.open(state, { registry: approverRegistry });
  const revoked = await otherProcessStore.revoke({
    grant_id: 'grant-op-a',
    revoked_by: 'owner-user',
    reason: 'security_incident',
  });
  assert.equal(revoked.ok, true);

  resetSpy();
  const x8 = await adapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest() },
    () => 'should-not-run',
  );
  assert.equal(x8.allowed, false);
  assert.equal(x8.decision.reason, 'grant_revoked');
  assert.equal(x8.decision.cache_hit, false);
  assert.equal(getSpyCalls(), 0, 'X8');
});

test('AG-18: cofre indisponível, escopo divergente no cofre e ledger adulterado falham fechado', async (t) => {
  const { state, grants, issueGrant, vault } = await setupHarness(t);
  await issueGrant();

  // Sem vault -> UnavailableSecretVault padrão falha fechado
  const noVaultAdapter = new AuthorizationVaultAdapter({ grants });
  const rNoVault = await noVaultAdapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest() },
    () => 'should-not-run',
  );
  assert.equal(rNoVault.allowed, false);
  assert.equal(rNoVault.vault_resolved, false);
  assert.equal(rNoVault.vault_reason, 'vault_unavailable');

  // Segredo gravado no cofre com domínio diferente do grant -> scope_denied
  await vault.remove('connectors/dialogix-a', 'owner-user');
  await vault.put('connectors/dialogix-a', Buffer.from('wrong-domain'), 'workspace-a', 'gubern_owner' as AuthorityDomain, 'owner-user');
  const scopedAdapter = new AuthorizationVaultAdapter({ grants, vault });
  const rScope = await scopedAdapter.authorizeAndUseSecret(
    { policy: makePolicy(), request: makeRequest() },
    () => 'should-not-run',
  );
  assert.equal(rScope.allowed, false);
  assert.equal(rScope.vault_resolved, false);
  assert.equal(rScope.vault_reason, 'scope_denied');

  // Ledger adulterado falha fechado no sync() (âncora na instância viva e abertura fria)
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const raw = await readFile(ledgerPath, 'utf8');
  await chmod(ledgerPath, 0o600);
  // Adultera o final (linha âncora) -> instância viva detecta imediatamente no sync()
  await writeFile(ledgerPath, raw.trimEnd() + 'CORRUPTED\n', { mode: 0o600 });
  await assert.rejects(
    () => scopedAdapter.authorizeAndUseSecret({ policy: makePolicy(), request: makeRequest() }, () => 'no'),
    /Hash inválido|Event Ledger|Prefixo|JSON inválido|Estrutura inválida/,
  );
});

function adapterGrants(grants: DurableConnectorGrantStore, workspaceId: string, grantId: string) {
  const found = grants.gatewayGrants(workspaceId).find((g) => g.grant_id === grantId);
  assert.ok(found, 'grant not found in gatewayGrants');
  return found;
}
