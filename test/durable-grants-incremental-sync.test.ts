import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { appendFile, chmod, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry, signGrantApproval, type ApproverRegistry } from '../src/approver-signature.js';
import { createGrantIssuanceApproval, type ConnectorGrantIssuance } from '../src/connector-grants.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import {
  DurableConnectorGrantStore,
  GRANT_ISSUED_EVENT,
  type SyncTelemetry,
} from '../src/durable-connector-grants.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();
const MINUTE = 60_000;

interface Approver { readonly privateKey: KeyObject; readonly publicBase64: string }

function keyPair(): Approver {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicBase64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}

const OWNER = keyPair();
const ROGUE = keyPair();

function makeRegistry(revokedAt: string | null = null): ApproverRegistry {
  return parseApproverRegistry({
    version: 1,
    approvers: [
      { approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: OWNER.publicBase64, revoked_at: revokedAt },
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
    grant_id: 'grant-inc-1',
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

function signed(target: ConnectorGrantIssuance, key: KeyObject = OWNER.privateKey, keyId = 'owner-key-1') {
  const approval = createGrantIssuanceApproval({
    issuance: target,
    approval_id: 'approval-' + target.grant_id,
    approved_by: 'owner-user',
    approved_at: at(-5 * MINUTE),
    expires_at: at(15 * MINUTE),
  });
  return signGrantApproval(approval, keyId, key);
}

async function setup(t: test.TestContext): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-adr0051-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  return state;
}

test('Fase 1: paridade total entre sync() incremental em memória e replay completo (emissões, ruído, rejeições e revogações)', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const full = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });
  const inc = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: false });
  const fullInvalidated: string[] = [];
  const incInvalidated: string[] = [];
  full.onInvalidate((id) => fullInvalidated.push(id));
  inc.onInvalidate((id) => incInvalidated.push(id));

  // Emite grant 1 (estabelece a primeira âncora no ledger) e congela contagem de full_replays
  const g1 = issuance({ grant_id: 'grant-1' });
  const g2 = issuance({ grant_id: 'grant-2' });
  assert.equal((await inc.issue(g1, connector(), signed(g1))).ok, true);
  const fullReplaysWithAnchor = inc.syncTelemetry.full_replays;
  assert.equal((await inc.issue(g2, connector(), signed(g2))).ok, true);

  // Intercala eventos não-grant + evento forjado rejeitável
  await appendLedgerEvent(state, {
    event_type: 'task.plan.updated',
    workspace_id: 'workspace-a',
    actor_type: 'system',
    actor_id: 'test',
    payload: { note: 'ruido-1' },
  });
  await appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT,
    workspace_id: 'workspace-a',
    actor_type: 'owner',
    actor_id: 'owner-user',
    payload: { grant_id: 'grant-forged', bad: true },
  });

  const fullSync1 = await full.sync();
  const incSync1 = await inc.sync();
  assert.equal(fullSync1.rejected, 1);
  assert.equal(incSync1.rejected, 1);

  // Warm no-op sync no incremental não faz replay completo
  const beforeStats: SyncTelemetry = inc.syncTelemetry;
  const noop = await inc.sync();
  assert.deepEqual(noop, { applied: 0, rejected: 0, invalidation_failures: 0 });
  assert.equal(inc.syncTelemetry.incremental_hits, beforeStats.incremental_hits + 1);
  assert.equal(inc.syncTelemetry.full_replays, fullReplaysWithAnchor);

  // Revoga grant 1 via outra instância e sincroniza ambas
  const writer = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, checkpoint: false });
  assert.equal((await writer.revoke({ grant_id: 'grant-1', revoked_by: 'owner-user', reason: 'rotation' })).ok, true);

  await full.sync();
  await inc.sync();

  assert.equal(inc.syncedSequence, full.syncedSequence);
  assert.deepEqual(inc.gatewayGrants('workspace-a'), full.gatewayGrants('workspace-a'));
  assert.equal(inc.statusOf('grant-1'), 'revoked');
  assert.equal(inc.statusOf('grant-2'), 'active');
  assert.deepEqual(inc.rejections, full.rejections);
  assert.deepEqual(incInvalidated, fullInvalidated);
  assert.ok(inc.syncTelemetry.incremental_hits >= 4);
  assert.equal(inc.syncTelemetry.full_replays, fullReplaysWithAnchor, 'nenhum replay completo após estabelecer a âncora');
});

test('Fase 1: semântica de registro parcial na EOF (Questão Aberta 3) — idêntica ao replay completo e sem avançar cursor', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const inc = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: false });
  const full = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });
  const g1 = issuance({ grant_id: 'grant-eof-1' });
  assert.equal((await inc.issue(g1, connector(), signed(g1))).ok, true);
  await full.sync();

  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const originalBytes = await readFile(ledgerPath, 'utf8');
  const existing = await readEventLedger(state);
  const last = existing.at(-1)!;
  const nextEvent = {
    event_id: '00000000-0000-4000-8000-000000000099',
    event_type: 'task.plan.updated',
    occurred_at: NOW.toISOString(),
    recorded_at: NOW.toISOString(),
    source: 'gubern-cli',
    workspace_id: 'workspace-a',
    actor: { type: 'system', id: 'test' },
    payload: { ok: true },
  };
  const nextHash = createHash('sha256')
    .update(JSON.stringify({ sequence: last.sequence + 1, previous_hash: last.record_hash, event: nextEvent }), 'utf8')
    .digest('hex');
  const fullLine = JSON.stringify({ sequence: last.sequence + 1, previous_hash: last.record_hash, event: nextEvent, record_hash: nextHash }) + '\n';

  // Escreve metade da linha (sem '\n') simulando append em curso
  const half = fullLine.slice(0, Math.floor(fullLine.length / 2));
  await appendFile(ledgerPath, half, 'utf8');

  await assert.rejects(() => full.sync(), /Event Ledger truncado/);
  await assert.rejects(() => inc.sync(), /Event Ledger truncado/);
  assert.equal(inc.syncedSequence, last.sequence, 'cursor não avançou sob registro parcial');

  // Completa a linha — ambos os caminhos sincronizam normalmente
  await writeFile(ledgerPath, originalBytes + fullLine, { mode: 0o600 });
  await full.sync();
  await inc.sync();
  assert.equal(inc.syncedSequence, last.sequence + 1);
  assert.equal(full.syncedSequence, last.sequence + 1);
});

test('Fase 1: adulterações (reescrita mesmo tamanho, truncamento, troca de inode e cauda corrompida atômica) falham fechado', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const inc = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: false });
  const g1 = issuance({ grant_id: 'grant-tamper-1' });
  assert.equal((await inc.issue(g1, connector(), signed(g1))).ok, true);
  await appendLedgerEvent(state, {
    event_type: 'task.plan.updated',
    workspace_id: 'workspace-a',
    actor_type: 'system',
    actor_id: 'test',
    payload: { tag: 'aaaa' },
  });
  await inc.sync();

  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const original = await readFile(ledgerPath, 'utf8');

  // 1. Reescrita de MESMO TAMANHO alterando o último registro âncora (mesmo inode!)
  const sameSizeTampered = original.replace('"tag":"aaaa"', '"tag":"bbbb"');
  assert.equal(Buffer.byteLength(sameSizeTampered), Buffer.byteLength(original));
  await writeFile(ledgerPath, sameSizeTampered, { mode: 0o600 });
  await assert.rejects(() => inc.sync(), /Hash inválido|divergiu/);

  // Restaura e testa (2) cauda com 1 evento válido seguido de 1 corrompido: nenhum dos dois aplica
  await writeFile(ledgerPath, original, { mode: 0o600 });
  await inc.sync();
  const beforeSeq = inc.syncedSequence;
  const g2 = issuance({ grant_id: 'grant-batch-atomic' });
  const writer = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, checkpoint: false });
  assert.equal((await writer.issue(g2, connector(), signed(g2))).ok, true);
  await appendFile(ledgerPath, '{"sequence":999,"bad":true}\n', 'utf8');

  await assert.rejects(() => inc.sync(), /Estrutura inválida|Hash inválido|JSON inválido/);
  assert.equal(inc.syncedSequence, beforeSeq, 'lote com erro na 2ª linha não avança cursor');
  assert.equal(inc.get('grant-batch-atomic'), null, 'lote com erro não aplica grant da 1ª linha');

  // 3. Truncamento / encurtamento falha fechado
  await writeFile(ledgerPath, '', { mode: 0o600 });
  await assert.rejects(() => inc.sync(), /divergiu/);

  // 4. Substituição por rename (novo inode) com ledger reescrito falha fechado
  const altPath = ledgerPath + '.alt';
  await writeFile(altPath, original.replace('"tag":"aaaa"', '"tag":"cccc"'), { mode: 0o600 });
  await rename(altPath, ledgerPath);
  await assert.rejects(() => inc.sync(), /Hash inválido|divergiu/);
});

test('Fase 2 (ADR-0054): checkpoint persistido acelera abertura fria, aplica cauda nova e re-verifica expiração dinâmica', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  let clockNow = new Date(NOW.getTime());

  const first = await DurableConnectorGrantStore.open(state, { registry, now: () => clockNow, incremental: true, checkpoint: true });
  const g1 = issuance({ grant_id: 'grant-cp-1', expires_at: at(30 * MINUTE) });
  assert.equal((await first.issue(g1, connector(), signed(g1))).ok, true);
  for (let i = 0; i < 10; i += 1) {
    await appendLedgerEvent(state, {
      event_type: 'task.plan.updated',
      workspace_id: 'workspace-a',
      actor_type: 'system',
      actor_id: 'test',
      payload: { seq_hint: i },
    });
  }
  await first.sync();

  const cpDir = join(state, 'grants');
  const cpPath = join(cpDir, 'sync-checkpoint.json');
  assert.equal((await stat(cpDir)).mode & 0o777, 0o700);
  assert.equal((await stat(cpPath)).mode & 0o777, 0o600);
  assert.deepEqual((await readdir(cpDir)).sort(), ['sync-checkpoint.json']);

  // Acrescenta um evento de revogação APÓS o checkpoint ter sido gravado
  const g2 = issuance({ grant_id: 'grant-cp-2' });
  const otherWriter = await DurableConnectorGrantStore.open(state, { registry, now: () => clockNow, checkpoint: false });
  assert.equal((await otherWriter.issue(g2, connector(), signed(g2))).ok, true);

  // Abertura fria: carrega o checkpoint (sem full replay!) e aplica a cauda incremental com grant-cp-2
  const cold = await DurableConnectorGrantStore.open(state, { registry, now: () => clockNow, incremental: true, checkpoint: true });
  assert.equal(cold.syncTelemetry.checkpoint_loads, 1);
  assert.equal(cold.syncTelemetry.full_replays, 0);
  assert.ok(cold.syncTelemetry.incremental_hits >= 1);
  assert.equal(cold.statusOf('grant-cp-1'), 'active');
  assert.equal(cold.statusOf('grant-cp-2'), 'active');

  // Expiração não congelada no checkpoint: avança o relógio além de 30 min e reabre
  clockNow = new Date(NOW.getTime() + 45 * MINUTE);
  const later = await DurableConnectorGrantStore.open(state, { registry, now: () => clockNow, incremental: true, checkpoint: true });
  assert.equal(later.syncTelemetry.checkpoint_loads, 1);
  assert.equal(later.statusOf('grant-cp-1'), 'expired');
  assert.equal(later.statusOf('grant-cp-2'), 'active');
});

test('Fase 2 (ADR-0054): checkpoint adulterado (hash, permissão, symlink, grant forjado sem Ed25519 ou troca de registry) é descartado em favor do replay completo', async (t) => {
  const state = await setup(t);
  const registry = makeRegistry();
  const writer = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  const g1 = issuance({ grant_id: 'grant-real-1' });
  assert.equal((await writer.issue(g1, connector(), signed(g1))).ok, true);

  const cpPath = join(state, 'grants', 'sync-checkpoint.json');
  const validRaw = await readFile(cpPath, 'utf8');

  // 1. JSON corrompido -> descarta e faz replay completo
  await writeFile(cpPath, '{corrompido', { mode: 0o600 });
  const r1 = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  assert.equal(r1.syncTelemetry.checkpoint_discards, 1);
  assert.equal(r1.syncTelemetry.full_replays, 1);
  assert.equal(r1.statusOf('grant-real-1'), 'active');

  // 2. Permissão ampla 0644 -> descarta e faz replay completo
  await writeFile(cpPath, validRaw, { mode: 0o600 });
  await chmod(cpPath, 0o644);
  const r2 = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  assert.equal(r2.syncTelemetry.checkpoint_discards, 1);
  assert.equal(r2.syncTelemetry.full_replays, 1);

  // 3. Symlink -> descarta e faz replay completo
  const outside = join(state, 'outside-cp.json');
  await writeFile(outside, validRaw, { mode: 0o600 });
  await rm(cpPath, { force: true });
  await symlink(outside, cpPath);
  const r3 = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  assert.equal(r3.syncTelemetry.checkpoint_discards, 1);
  assert.equal(r3.syncTelemetry.full_replays, 1);
  await rm(cpPath, { force: true });

  // 4. Grant falso injetado no checkpoint COM state_sha256 recomputado e âncora real, assinado por chave ROGUE!
  const forgedDoc = JSON.parse(validRaw) as {
    schema_version: 1;
    ledger_anchor: Record<string, unknown>;
    registry_fingerprint: string;
    grants: Array<{ record: Record<string, unknown>; proof: Record<string, unknown> }>;
    rejections: unknown[];
    state_sha256: string;
  };
  const fakeIssuance = issuance({ grant_id: 'grant-injected-fake' });
  const fakeSigned = signed(fakeIssuance, ROGUE.privateKey, 'owner-key-1');
  forgedDoc.grants.push({
    record: {
      ...forgedDoc.grants[0]!.record,
      grant_id: fakeIssuance.grant_id,
      issuance_hash: fakeSigned.approval.issuance_hash,
    },
    proof: {
      approval_id: fakeSigned.approval.approval_id,
      approved_by: fakeSigned.approval.approved_by,
      approved_at: fakeSigned.approval.approved_at,
      approval_expires_at: fakeSigned.approval.expires_at,
      approver_key_id: fakeSigned.key_id,
      approval_signature: fakeSigned.signature,
      recorded_at: NOW.toISOString(),
    },
  });
  forgedDoc.grants.sort((a, b) => String(a.record.grant_id).localeCompare(String(b.record.grant_id)));
  const canonical = (value: unknown): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    const obj = value as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
  };
  forgedDoc.state_sha256 = createHash('sha256').update(canonical({
    schema_version: forgedDoc.schema_version,
    ledger_anchor: forgedDoc.ledger_anchor,
    registry_fingerprint: forgedDoc.registry_fingerprint,
    grants: forgedDoc.grants,
    rejections: forgedDoc.rejections,
  }), 'utf8').digest('hex');
  await writeFile(cpPath, JSON.stringify(forgedDoc, null, 2) + '\n', { mode: 0o600 });

  const r4 = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  assert.equal(r4.syncTelemetry.checkpoint_discards, 1, 'assinatura Ed25519 inválida descarta checkpoint mesmo com state_sha256 recomputado');
  assert.equal(r4.syncTelemetry.full_replays, 1);
  assert.equal(r4.get('grant-injected-fake'), null, 'grant injetado jamais entra no estado');
  assert.equal(r4.statusOf('grant-real-1'), 'active');

  // 5. Mudança no ApproverRegistry (revogação da chave) invalida checkpoint pelo registry_fingerprint
  const revokedRegistry = makeRegistry(at(-10 * MINUTE));
  const r5 = await DurableConnectorGrantStore.open(state, { registry: revokedRegistry, now: () => NOW, incremental: true, checkpoint: true });
  assert.equal(r5.syncTelemetry.checkpoint_discards, 1);
  assert.equal(r5.syncTelemetry.full_replays, 1);
  assert.equal(r5.get('grant-real-1'), null, 'chave revogada antes de recorded_at rejeita grant no replay completo');

  // 6. Checkpoint antigo (sequência M < N) continua válido: carrega M e aplica cauda (M, N] incrementalmente
  const olderCp = validRaw;
  const g2 = issuance({ grant_id: 'grant-after-older-cp' });
  assert.equal((await writer.issue(g2, connector(), signed(g2))).ok, true);
  // Simula escritor atrasado sobrescrevendo checkpoint com o de sequência M
  await writeFile(cpPath, olderCp, { mode: 0o600 });
  const r6 = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  assert.equal(r6.syncTelemetry.checkpoint_loads, 1);
  assert.equal(r6.syncTelemetry.full_replays, 0);
  assert.equal(r6.statusOf('grant-real-1'), 'active');
  assert.equal(r6.statusOf('grant-after-older-cp'), 'active');
});
