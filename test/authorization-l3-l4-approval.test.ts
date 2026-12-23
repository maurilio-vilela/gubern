import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DurableAgentRoster } from '../src/agent-roster.js';
import {
  DurableApprovalFlow,
  signActionApproval,
  type ApprovalLineage,
} from '../src/approval-flow.js';
import { parseApproverRegistry, signGrantApproval } from '../src/approver-signature.js';
import {
  createHumanApproval,
  type AuthorizationPolicy,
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

function makeLineage(turnSeq = 1): ApprovalLineage {
  return { session_id: randomUUID(), incarnation: randomUUID(), turn_seq: turnSeq };
}

function makeConnector(id: string, workspaceId: string): ConnectorDefinition {
  return {
    id,
    workspace_id: workspaceId,
    system_id: 'dialogix',
    display_name: 'Conector teste L3/L4',
    interface: 'api',
    authority_domain: 'product_workspace',
    data_classification: 'internal',
    risk_level: 'L4',
    declared_read_actions: ['crm.records'],
    declared_write_actions: ['crm.publish', 'billing.plan.delete'],
    requires_human_approval: true,
    status: 'proposed',
  };
}

async function setupL3L4Harness(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-ag19-l3l4-'));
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

  const humanApprover = ed25519Pair();
  const attacker = ed25519Pair();
  const approverRegistry = parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-human',
      key_id: 'human-key-1',
      public_key_spki_base64: humanApprover.spkiBase64,
      revoked_at: null,
    }],
  });

  // Registra agentes no DurableAgentRoster (CEO e gerente) para provar que NENHUM agente aprova L3/L4
  const roster = await DurableAgentRoster.open(state);
  await roster.register({
    agent_id: 'agent-ceo',
    role: 'ceo',
    sponsor_id: 'owner-human',
    domain: 'tenant',
    workspace_id: 'workspace-a',
    department_id: 'executive',
    reports_to: null,
    max_risk_level: 'L3',
    max_task_cost: 5,
    currency: 'USD',
    max_turns: 10,
    persona: 'CEO local de teste',
  }, { type: 'owner', id: 'owner-human' });
  await roster.register({
    agent_id: 'agent-manager',
    role: 'manager',
    sponsor_id: 'owner-human',
    domain: 'tenant',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    reports_to: 'agent-ceo',
    max_risk_level: 'L2',
    max_task_cost: 2,
    currency: 'USD',
    max_turns: 5,
    persona: 'Gerente local de teste',
  }, { type: 'owner', id: 'owner-human' });

  const grants = await DurableConnectorGrantStore.open(state, { registry: approverRegistry });
  const approvals = await DurableApprovalFlow.open(state, { registry: approverRegistry });

  const issuance: ConnectorGrantIssuance = {
    version: 1,
    grant_id: 'grant-l3l4-a',
    connection_id: 'conn-crm-a',
    secret_ref: 'connectors/crm-a',
    not_before: isoOffset(-60_000),
    expires_at: isoOffset(3_600_000),
    issuer: 'https://issuer.dialogix.example',
    audience: 'dialogix-crm',
    resource: 'dialogix://tenant-a/crm',
    provider_scopes: ['crm.publish.write', 'billing.plan.delete'],
    agent_id: 'agent-manager',
    sponsor_id: 'owner-human',
    domain: 'tenant',
    product_id: 'dialogix',
    tenant_id: 'tenant-a',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    requested_by: 'agent-manager',
  };
  const grantApproval: GrantIssuanceApproval = {
    approval_id: 'ap-grant-l3l4',
    approver_type: 'human',
    approved_by: 'owner-human',
    approved_at: isoOffset(-30_000),
    expires_at: isoOffset(600_000),
    issuance_hash: grantIssuanceHash(issuance),
  };
  const issued = await grants.issue(
    issuance,
    makeConnector('conn-crm-a', 'workspace-a'),
    signGrantApproval(grantApproval, 'human-key-1', humanApprover.privateKey),
  );
  assert.equal(issued.ok, true);
  await vault.put('connectors/crm-a', Buffer.from('crm-l3l4-secret-value'), 'workspace-a', 'tenant', 'owner-human');

  const gatewayGrant = grants.gatewayGrants('workspace-a')[0]!;
  const policy: AuthorizationPolicy = {
    policy_id: 'policy-l3l4',
    revision: 1,
    agent_id: 'agent-manager',
    sponsor_id: 'owner-human',
    domain: 'tenant',
    product_id: 'dialogix',
    tenant_id: 'tenant-a',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    agent_cannot_modify_own_policy: true,
    rules: [
      {
        connection_id: 'conn-crm-a',
        tool: 'crm.publish',
        operation: 'write',
        purpose: 'crm-update',
        risk_level: 'L3',
        scopes: ['crm.publish.write'],
      },
      {
        connection_id: 'conn-crm-a',
        tool: 'billing.plan.delete',
        operation: 'write',
        purpose: 'billing-admin',
        risk_level: 'L4',
        scopes: ['billing.plan.delete'],
      },
    ],
  };

  let vaultCalls = 0;
  const spyVault: SecretVault = {
    async resolve(ref: string, scope: SecretScope): Promise<SecretLease> {
      vaultCalls += 1;
      return vault.resolve(ref, scope);
    },
  };
  const resetVaultCalls = () => { vaultCalls = 0; };
  const getVaultCalls = () => vaultCalls;

  const adapter = new AuthorizationVaultAdapter({
    grants,
    vault: spyVault,
    approvals,
    isAgentIdentity: (actorId) => roster.all().some((entry) => entry.profile.agent_id === actorId),
  });

  return {
    state,
    grants,
    approvals,
    roster,
    adapter,
    gatewayGrant,
    policy,
    humanApprover,
    attacker,
    resetVaultCalls,
    getVaultCalls,
  };
}

function makeL3Request(idempotencyKey = 'idem-l3-1'): AuthorizationRequest {
  return {
    request_id: 'req-l3',
    origin: 'agent',
    grant_id: 'grant-l3l4-a',
    connection_id: 'conn-crm-a',
    issuer: 'https://issuer.dialogix.example',
    audience: 'dialogix-crm',
    resource: 'dialogix://tenant-a/crm',
    agent_id: 'agent-manager',
    sponsor_id: 'owner-human',
    roles: [],
    domain: 'tenant',
    product_id: 'dialogix',
    tenant_id: 'tenant-a',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    tool: 'crm.publish',
    operation: 'write',
    purpose: 'crm-update',
    risk_level: 'L3',
    scope: 'crm.publish.write',
    context: 'publish crm record',
    payload: { deal_id: 'deal-42', stage: 'won' },
    idempotency_key: idempotencyKey,
  };
}

function makeL4Request(idempotencyKey = 'idem-l4-1'): AuthorizationRequest {
  return {
    ...makeL3Request(idempotencyKey),
    request_id: 'req-l4',
    tool: 'billing.plan.delete',
    purpose: 'billing-admin',
    risk_level: 'L4',
    scope: 'billing.plan.delete',
    context: 'delete billing plan',
    payload: { plan_id: 'plan-legacy-9' },
  };
}

test('AG-19: L3 exige aprovação humana vinculada de uso único; replay falha com already_consumed e 0 chamadas ao cofre', async (t) => {
  const { approvals, adapter, gatewayGrant, policy, resetVaultCalls, getVaultCalls } = await setupL3L4Harness(t);
  const req = makeL3Request('idem-l3-once');
  const lineage = makeLineage();

  // Sem aprovação -> negado, 0 chamadas ao cofre
  const noApproval = await adapter.authorizeAndUseSecret({ policy, request: req }, () => 'no');
  assert.equal(noApproval.allowed, false);
  assert.equal(noApproval.decision.reason, 'approval_required');
  assert.equal(getVaultCalls(), 0);

  // Solicita e obtém aprovação humana vinculada via DurableApprovalFlow
  const requested = await approvals.request({
    approval_request_id: 'ap-l3-1',
    request: req,
    policy,
    grant: gatewayGrant,
    lineage,
  });
  assert.equal(requested.ok, true);
  const decided = await approvals.decide({
    approval_request_id: 'ap-l3-1',
    decision: 'approve',
    decided_by: 'owner-human',
    lineage,
    request: req,
    policy,
    grant: gatewayGrant,
  });
  assert.equal(decided.ok, true);
  assert.ok(decided.approval);

  // 1º uso: autoriza, consome aprovação e entrega segredo
  const first = await adapter.authorizeAndUseSecret(
    { policy, request: req, approval: decided.approval },
    (secret) => secret.toString('utf8'),
  );
  assert.equal(first.allowed, true);
  assert.equal(first.approval_consumed, true);
  assert.equal(first.approval_reason, 'consumed');
  assert.equal(first.vault_resolved, true);
  assert.equal(first.value, 'crm-l3l4-secret-value');
  assert.equal(getVaultCalls(), 1);

  // 2º uso com a MESMA aprovação: falha com already_consumed (mesmo com gateway cache!) e 0 novas chamadas ao cofre
  resetVaultCalls();
  const replay = await adapter.authorizeAndUseSecret(
    { policy, request: req, approval: decided.approval },
    () => 'should-not-run',
  );
  assert.equal(replay.allowed, false);
  assert.equal(replay.approval_consumed, false);
  assert.equal(replay.approval_reason, 'already_consumed');
  assert.equal(replay.vault_resolved, false);
  assert.equal(getVaultCalls(), 0);
});

test('AG-19: L4 exige assinatura Ed25519 humana vinculada ao action_hash e uso único atômico concorrente', async (t) => {
  const { approvals, adapter, gatewayGrant, policy, humanApprover, attacker, resetVaultCalls, getVaultCalls } =
    await setupL3L4Harness(t);
  const req = makeL4Request('idem-l4-signed');
  const lineage = makeLineage();

  const requested = await approvals.request({
    approval_request_id: 'ap-l4-1',
    request: req,
    policy,
    grant: gatewayGrant,
    lineage,
  });
  assert.equal(requested.ok, true);

  // L4 sem assinatura -> signature_required
  const unsigned = await approvals.decide({
    approval_request_id: 'ap-l4-1',
    decision: 'approve',
    decided_by: 'owner-human',
    lineage,
    request: req,
    policy,
    grant: gatewayGrant,
  });
  assert.equal(unsigned.ok, false);
  assert.equal(unsigned.reason, 'signature_required');

  // L4 com chave de atacante -> signature_invalid
  const badSig = signActionApproval(requested.record!, 'owner-human', 'human-key-1', attacker.privateKey);
  const forged = await approvals.decide({
    approval_request_id: 'ap-l4-1',
    decision: 'approve',
    decided_by: 'owner-human',
    lineage,
    request: req,
    policy,
    grant: gatewayGrant,
    signature: badSig,
  });
  assert.equal(forged.ok, false);
  assert.equal(forged.reason, 'signature_invalid');

  // L4 com assinatura Ed25519 humana legítima
  const validSig = signActionApproval(requested.record!, 'owner-human', 'human-key-1', humanApprover.privateKey);
  const decided = await approvals.decide({
    approval_request_id: 'ap-l4-1',
    decision: 'approve',
    decided_by: 'owner-human',
    lineage,
    request: req,
    policy,
    grant: gatewayGrant,
    signature: validSig,
  });
  assert.equal(decided.ok, true);
  assert.ok(decided.approval);

  // Payload adulterado após assinatura L4 -> approval_invalid e 0 chamadas ao cofre
  resetVaultCalls();
  const tampered = await adapter.authorizeAndUseSecret(
    { policy, request: { ...req, payload: { plan_id: 'plan-other-999' } }, approval: decided.approval },
    () => 'should-not-run',
  );
  assert.equal(tampered.allowed, false);
  assert.equal(tampered.decision.reason, 'approval_invalid');
  assert.equal(getVaultCalls(), 0);

  // Duas execuções simultâneas disputando a mesma aprovação L4: exatamente 1 vence e toca o cofre
  resetVaultCalls();
  const [r1, r2] = await Promise.all([
    adapter.authorizeAndUseSecret({ policy, request: req, approval: decided.approval }, (s) => s.toString('utf8')),
    adapter.authorizeAndUseSecret({ policy, request: req, approval: decided.approval }, (s) => s.toString('utf8')),
  ]);
  const winners = [r1, r2].filter((r) => r.allowed);
  const losers = [r1, r2].filter((r) => !r.allowed);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(winners[0]?.vault_resolved, true);
  assert.equal(winners[0]?.approval_consumed, true);
  assert.equal(losers[0]?.vault_resolved, false);
  assert.equal(losers[0]?.approval_reason, 'already_consumed');
  assert.equal(getVaultCalls(), 1);
});

test('AG-19: agentes NUNCA podem aprovar L3/L4 (nem autoaprovação, nem outro agente como CEO, nem forjado fora do flow)', async (t) => {
  const { adapter, gatewayGrant, policy, resetVaultCalls, getVaultCalls } = await setupL3L4Harness(t);
  const reqL3 = makeL3Request('idem-agent-try');
  const reqL4 = makeL4Request('idem-agent-l4-try');

  // 1. Autoaprovação (agent-manager aprova a si mesmo)
  const selfApproval = createHumanApproval({
    request: reqL3,
    policy,
    grant: gatewayGrant,
    approval_id: 'ap-self',
    approved_by: 'agent-manager',
    approved_at: isoOffset(-5_000),
    expires_at: isoOffset(300_000),
  });
  resetVaultCalls();
  const rSelf = await adapter.authorizeAndUseSecret(
    { policy, request: reqL3, approval: selfApproval },
    () => 'should-not-run',
  );
  assert.equal(rSelf.allowed, false);
  assert.equal(rSelf.approval_reason, 'agent_approval_forbidden');
  assert.equal(rSelf.vault_resolved, false);
  assert.equal(getVaultCalls(), 0);

  // 2. Outro agente registrado no roster (agent-ceo) tenta aprovar ação L3 do gerente -> BLOQUEADO!
  const ceoAgentApproval = createHumanApproval({
    request: reqL3,
    policy,
    grant: gatewayGrant,
    approval_id: 'ap-ceo-agent',
    approved_by: 'agent-ceo',
    approved_at: isoOffset(-5_000),
    expires_at: isoOffset(300_000),
  });
  const rCeo = await adapter.authorizeAndUseSecret(
    { policy, request: reqL3, approval: ceoAgentApproval },
    () => 'should-not-run',
  );
  assert.equal(rCeo.allowed, false);
  assert.equal(rCeo.approval_reason, 'agent_approval_forbidden');
  assert.equal(rCeo.vault_resolved, false);
  assert.equal(getVaultCalls(), 0);

  // 3. Aprovação com approver_type: 'agent' forjado -> BLOQUEADO!
  const fakeType = { ...ceoAgentApproval, approved_by: 'owner-human', approver_type: 'agent' as never };
  const rFakeType = await adapter.authorizeAndUseSecret(
    { policy, request: reqL3, approval: fakeType },
    () => 'should-not-run',
  );
  assert.equal(rFakeType.allowed, false);
  assert.equal(rFakeType.approval_reason, 'agent_approval_forbidden');
  assert.equal(getVaultCalls(), 0);

  // 4. Aprovação L4 fabricada em memória sem passar pelo DurableApprovalFlow (sem registro assinado no ledger) -> not_found!
  const fabricatedL4 = createHumanApproval({
    request: reqL4,
    policy,
    grant: gatewayGrant,
    approval_id: 'ap-fabricated-l4',
    approved_by: 'owner-human',
    approved_at: isoOffset(-5_000),
    expires_at: isoOffset(300_000),
  });
  const rFabricated = await adapter.authorizeAndUseSecret(
    { policy, request: reqL4, approval: fabricatedL4 },
    () => 'should-not-run',
  );
  assert.equal(rFabricated.allowed, false);
  assert.equal(rFabricated.approval_reason, 'not_found');
  assert.equal(rFabricated.vault_resolved, false);
  assert.equal(getVaultCalls(), 0);
});
