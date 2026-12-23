import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry, signGrantApproval, type ApproverRegistry } from '../src/approver-signature.js';
import { createGrantIssuanceApproval, type ConnectorGrantIssuance } from '../src/connector-grants.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import { DurableConnectorGrantStore } from '../src/durable-connector-grants.js';

// C9-03 (ADR-0051/0054): revisão adversarial do sync incremental + checkpoint persistido.
// Cada teste tampera SOMENTE o checkpoint em diretório temporário (nunca estado real),
// recomputando o state_sha256 não-assinado como um escritor local faria, e exige a paridade
// com o replay completo do ledger intacto. Ver handoff Frente 220-AUTO.

const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();
const MINUTE = 60_000;

interface Approver { readonly privateKey: KeyObject; readonly publicBase64: string }

function keyPair(): Approver {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicBase64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}

const OWNER = keyPair();

function makeRegistry(): ApproverRegistry {
  return parseApproverRegistry({
    version: 1,
    approvers: [
      { approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: OWNER.publicBase64, revoked_at: null },
    ],
  });
}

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
    grant_id: 'grant-c903-1',
    connection_id: 'connection-dialogix-a',
    secret_ref: 'vault:dialogix/tenant-a/operational',
    not_before: at(-60 * MINUTE),
    expires_at: at(60 * MINUTE),
    issuer: 'https://issuer.dialogix.example',
    audience: 'dialogix-operational',
    resource: 'dialogix://tenant-a/customers',
    provider_scopes: ['customer.records.read'],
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

function signed(target: ConnectorGrantIssuance) {
  const approval = createGrantIssuanceApproval({
    issuance: target,
    approval_id: 'approval-' + target.grant_id,
    approved_by: 'owner-user',
    approved_at: at(-5 * MINUTE),
    expires_at: at(15 * MINUTE),
  });
  return signGrantApproval(approval, 'owner-key-1', OWNER.privateKey);
}

async function setup(t: test.TestContext): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-c903-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  return state;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => canonical(item)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().map((key) => JSON.stringify(key) + ':' + canonical(obj[key])).join(',') + '}';
}

interface CpDoc {
  schema_version: number;
  ledger_anchor: Record<string, unknown>;
  registry_fingerprint: string;
  grants: Array<{ record: Record<string, unknown>; proof: Record<string, unknown> }>;
  rejections: unknown[];
  state_sha256: string;
}

async function readCheckpoint(state: string): Promise<CpDoc> {
  return JSON.parse(await readFile(join(state, 'grants', 'sync-checkpoint.json'), 'utf8')) as CpDoc;
}

async function writeCheckpointTampered(state: string, doc: CpDoc): Promise<void> {
  doc.state_sha256 = createHash('sha256').update(canonical({
    schema_version: doc.schema_version,
    ledger_anchor: doc.ledger_anchor,
    registry_fingerprint: doc.registry_fingerprint,
    grants: doc.grants,
    rejections: doc.rejections,
  }), 'utf8').digest('hex');
  await writeFile(join(state, 'grants', 'sync-checkpoint.json'), JSON.stringify(doc, null, 2) + '\n', { mode: 0o600 });
}

async function openStore(state: string, registry: ApproverRegistry, checkpoint: boolean) {
  return DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint });
}

test('C9-03 [ABERTA]: checkpoint adulterado que remove a revogacao (sha recomputado) ainda e aceito — achado de desenho pendente de ADR (ver handoff Frente 220-AUTO)', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const writer = await openStore(state, registry, true);
  const target = issuance();
  assert.equal((await writer.issue(target, connector(), signed(target))).ok, true);
  const revoked = await writer.revoke({ grant_id: 'grant-c903-1', revoked_by: 'owner-user', reason: 'security_incident' });
  assert.equal(revoked.reason, 'revoked');

  // Linha de base: checkpoint integro carrega e o grant continua revogado; replay completo concorda.
  const baseline = await openStore(state, registry, true);
  assert.equal(baseline.syncTelemetry.checkpoint_loads, 1);
  assert.equal(baseline.statusOf('grant-c903-1'), 'revoked');
  const replay = await openStore(state, registry, false);
  assert.equal(replay.statusOf('grant-c903-1'), 'revoked');

  // Adulteracao: limpar revoked_* no checkpoint e recomputar o hash nao-assinado.
  const doc = await readCheckpoint(state);
  assert.equal(doc.grants.length, 1);
  assert.notEqual(doc.grants[0]!.record.revoked_at, null, 'pre-condicao: checkpoint integro registra a revogacao');
  doc.grants[0]!.record.revoked_at = null;
  doc.grants[0]!.record.revoked_by = null;
  doc.grants[0]!.record.revocation_reason = null;
  await writeCheckpointTampered(state, doc);

  // [ABERTA] Achado de desenho (NAO corrigido nesta frente; exige emenda ao ADR-0054):
  // o state_sha256 e um hash sem chave — quem escreve o checkpoint o recomputa apos limpar
  // revoked_*, e a reverificacao Ed25519 (ADR-0054 §4.4) cobre apenas a emissao assinada,
  // nao o estado de revogacao. Resultado atual, pinado para nao regredir em silencio:
  // o checkpoint adulterado e ACEITO e diverges do replay completo do mesmo ledger intacto.
  // Correcao exige desenho (ex.: ancorar o hash do estado derivado num evento do ledger ou
  // assinar o checkpoint) — provar uma negativa ("nenhuma revogacao no prefixo") nao e
  // possivel apenas com os campos atuais. Registrado em inbox-human.md como [ABERTA].
  const cold = await openStore(state, registry, true);
  assert.equal(cold.syncTelemetry.checkpoint_loads, 1, '[ABERTA] comportamento atual: checkpoint adulterado aceito');
  assert.equal(cold.statusOf('grant-c903-1'), 'active', '[ABERTA] diverge do replay completo (revoked) — pendente de desenho');
});

test('C9-03: revoked_at nao-canonico no checkpoint descarta o checkpoint (nunca lanca na abertura)', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const writer = await openStore(state, registry, true);
  const target = issuance();
  assert.equal((await writer.issue(target, connector(), signed(target))).ok, true);

  const doc = await readCheckpoint(state);
  doc.grants[0]!.record.revoked_at = 'banana';
  doc.grants[0]!.record.revoked_by = 'owner-user';
  doc.grants[0]!.record.revocation_reason = 'security_incident';
  await writeCheckpointTampered(state, doc);

  // ADR-0054 §1/§4: checkpoint corrompido/adulterado descarta e cai no replay completo; open() nao falha.
  const cold = await openStore(state, registry, true);
  assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
  assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
  assert.equal(cold.syncTelemetry.full_replays, 1);
  assert.equal(cold.statusOf('grant-c903-1'), 'active', 'replay completo do ledger intacto mantem o grant ativo (nunca foi revogado)');
});

test('C9-03: campos fora do esquema no registro do checkpoint sao rejeitados (conjunto fechado)', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const writer = await openStore(state, registry, true);
  const target = issuance();
  assert.equal((await writer.issue(target, connector(), signed(target))).ok, true);

  const doc = await readCheckpoint(state);
  doc.grants[0]!.record.extra_admin = true;
  doc.grants[0]!.record.issued_at = 'banana';
  await writeCheckpointTampered(state, doc);

  const cold = await openStore(state, registry, true);
  assert.equal(cold.syncTelemetry.checkpoint_discards, 1, 'registro com campo extra / issued_at nao-canonico nao pode ser aceito');
  assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
  const record = cold.get('grant-c903-1')!;
  assert.equal('extra_admin' in record, false);
  assert.notEqual(record.issued_at, 'banana');
  assert.equal(new Date(record.issued_at).toISOString(), record.issued_at, 'issued_at restaurado do ledger e canonico');

  // Rodada 2: campo extra dentro da prova de emissao tambem descarta o checkpoint
  // (a abertura anterior reescreveu um checkpoint valido sem o campo extra).
  const doc2 = await readCheckpoint(state);
  doc2.grants[0]!.proof.extra_field = 'x';
  await writeCheckpointTampered(state, doc2);
  const cold2 = await openStore(state, registry, true);
  assert.equal(cold2.syncTelemetry.checkpoint_discards, 1, 'prova com campo extra nao pode ser aceita');
  assert.equal(cold2.statusOf('grant-c903-1'), 'active');
});

test('C9-03: checkpoint acima do teto de grants do motor e descartado antes de qualquer restauracao', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const writer = await openStore(state, registry, true);
  const target = issuance();
  assert.equal((await writer.issue(target, connector(), signed(target))).ok, true);

  const doc = await readCheckpoint(state);
  // 4096 entradas alem do grant real: total 4097 > teto do motor (MAX_GRANTS).
  // O descarte deve ocorrer na validacao, nunca deixando grants restaurados pela metade.
  for (let i = 0; i < 4096; i += 1) {
    doc.grants.push({ record: { grant_id: 'grant-pad-' + i } as never, proof: {} });
  }
  await writeCheckpointTampered(state, doc);

  const cold = await openStore(state, registry, true);
  assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
  assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
  assert.equal(cold.syncTelemetry.full_replays, 1);
  assert.equal(cold.statusOf('grant-c903-1'), 'active', 'estado vem do replay completo, nao de restauracao parcial');
});
