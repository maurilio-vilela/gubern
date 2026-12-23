import assert from 'node:assert/strict';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseApproverRegistry, type ApproverRegistry } from '../src/approver-signature.js';
import {
  BRIDGE_PRODUCER_REGISTERED_EVENT,
  BRIDGE_PRODUCER_REVOKED_EVENT,
  DurableBridgeProducerRegistry,
  signBridgeProducerGrant,
  verifyBridgeProducerGrantSignature,
  type BridgeProducerGrant,
} from '../src/bridge-producer-registry.js';
import { parsePublishedCapabilities } from '../src/context-bridge.js';
import { signBridgePackage, verifyBridgePackageSignature } from '../src/context-bridge-signature.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

function ed25519Pair(): { publicKey: KeyObject; privateKey: KeyObject; spkiBase64: string } {
  const pair = generateKeyPairSync('ed25519');
  const spkiBase64 = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return { publicKey: pair.publicKey, privateKey: pair.privateKey, spkiBase64 };
}

function makeApproverRegistry(
  approverId: string,
  keyId: string,
  spkiBase64: string,
  revokedAt: string | null = null,
): ApproverRegistry {
  return parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: approverId,
      key_id: keyId,
      public_key_spki_base64: spkiBase64,
      revoked_at: revokedAt,
    }],
  });
}

function isoOffset(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function makeGrant(
  producerSpki: string,
  overrides: Partial<BridgeProducerGrant> = {},
): BridgeProducerGrant {
  return {
    grant_id: 'grant-erp-firmvs-1',
    producer_id: 'erp-sync-1',
    workspace_id: 'firmvs',
    key_id: 'prod-key-1',
    public_key_spki: producerSpki,
    approved_by: 'owner-maurilio',
    approved_at: isoOffset(-60_000),
    expires_at: isoOffset(600_000),
    ...overrides,
  };
}

test('AG-12: registro durável de produtor assinado pelo aprovador persiste no ledger e verifica pacote do bridge', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-reg-'));
  t.after(async () => rm(state, { recursive: true, force: true }));

  const approver = ed25519Pair();
  const producer = ed25519Pair();
  const approverRegistry = makeApproverRegistry('owner-maurilio', 'approver-key-1', approver.spkiBase64);

  const registry = await DurableBridgeProducerRegistry.open(state, { approverRegistry });
  const grant = makeGrant(producer.spkiBase64);
  const signedGrant = signBridgeProducerGrant(grant, 'approver-key-1', approver.privateKey);

  const reg = await registry.register(signedGrant);
  assert.equal(reg.ok, true);
  assert.equal(reg.reason, 'registered');
  assert.equal(reg.record?.status, 'active');
  assert.equal(reg.record?.producer_id, 'erp-sync-1');
  assert.equal(reg.record?.workspace_id, 'firmvs');

  // Reabertura fria a partir do ledger reconstrói o mesmo estado.
  const reopened = await DurableBridgeProducerRegistry.open(state, { approverRegistry });
  assert.equal(reopened.list().length, 1);
  assert.equal(reopened.rejections.length, 0);

  // Pacote assinado pelo produtor registrado classifica producer_verified para o workspace concedido.
  const caps = parsePublishedCapabilities({
    version: 1,
    workspace_id: 'firmvs',
    published_at: '2026-12-22T12:00:00.000Z',
    source_system: 'firmvs-erp',
    producer_id: 'erp-sync-1',
    source_updated_at: '2026-12-22T11:59:00.000Z',
    classification: 'internal',
    capabilities: ['reports-read'],
  });
  const signedCaps = signBridgePackage(caps, 'prod-key-1', producer.privateKey);
  const verified = verifyBridgePackageSignature(signedCaps, reopened);
  assert.equal(verified.ok, true);
  assert.equal(verified.classification, 'producer_verified');

  // Mesmo produtor tentando publicar para outro workspace sem grant -> workspace_mismatch / producer_unverified!
  const otherWsCaps = signBridgePackage(
    parsePublishedCapabilities({ ...caps, workspace_id: 'dialogix' }),
    'prod-key-1',
    producer.privateKey,
  );
  const denied = verifyBridgePackageSignature(otherWsCaps, reopened);
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'workspace_mismatch');
  assert.equal(denied.classification, 'producer_unverified');
});

test('AG-12: recusa autoaprovação, assinatura forjada, aprovador revogado, expirado e conflito de key_id/grant_id', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-reg-deny-'));
  t.after(async () => rm(state, { recursive: true, force: true }));

  const approver = ed25519Pair();
  const attacker = ed25519Pair();
  const producer = ed25519Pair();
  const approverRegistry = makeApproverRegistry('owner-maurilio', 'approver-key-1', approver.spkiBase64);
  const now = () => new Date();

  // Autoaprovação (producer_id === approved_by) é recusada mesmo com chave válida.
  const selfApproverReg = makeApproverRegistry('erp-sync-1', 'approver-self', approver.spkiBase64);
  const selfGrant = signBridgeProducerGrant(
    makeGrant(producer.spkiBase64, { approved_by: 'erp-sync-1' }),
    'approver-self',
    approver.privateKey,
  );
  assert.equal(verifyBridgeProducerGrantSignature(selfGrant, selfApproverReg, now()).reason, 'self_approval');

  const registry = await DurableBridgeProducerRegistry.open(state, { approverRegistry, now });

  // Assinado com chave de atacante que não bate com approver-key-1
  const forged = signBridgeProducerGrant(makeGrant(producer.spkiBase64), 'approver-key-1', attacker.privateKey);
  assert.equal((await registry.register(forged)).reason, 'signature_invalid');

  // Expirado
  const expired = signBridgeProducerGrant(
    makeGrant(producer.spkiBase64, {
      approved_at: isoOffset(-3_600_000),
      expires_at: isoOffset(-60_000),
    }),
    'approver-key-1',
    approver.privateKey,
  );
  assert.equal((await registry.register(expired)).reason, 'approval_expired');

  // Chave do aprovador revogada antes de now
  const revokedApproverReg = makeApproverRegistry(
    'owner-maurilio',
    'approver-key-1',
    approver.spkiBase64,
    isoOffset(-30_000),
  );
  const validGrant = signBridgeProducerGrant(makeGrant(producer.spkiBase64), 'approver-key-1', approver.privateKey);
  assert.equal(verifyBridgeProducerGrantSignature(validGrant, revokedApproverReg, now()).reason, 'approver_key_revoked');

  // Registra grant válido e testa idempotência + conflito de key_id e grant_id
  assert.equal((await registry.register(validGrant)).reason, 'registered');
  assert.equal((await registry.register(validGrant)).reason, 'already_registered');

  const keyConflict = signBridgeProducerGrant(
    makeGrant(attacker.spkiBase64, { grant_id: 'grant-other', key_id: 'prod-key-1' }),
    'approver-key-1',
    approver.privateKey,
  );
  assert.equal((await registry.register(keyConflict)).reason, 'key_conflict');

  const grantConflict = signBridgeProducerGrant(
    makeGrant(attacker.spkiBase64, { grant_id: 'grant-erp-firmvs-1', key_id: 'prod-key-2' }),
    'approver-key-1',
    approver.privateKey,
  );
  assert.equal((await registry.register(grantConflict)).reason, 'grant_conflict');
});

test('AG-12: replay rejeita eventos injetados no ledger sem assinatura válida e falha fechado em adulteração', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-reg-replay-'));
  t.after(async () => rm(state, { recursive: true, force: true }));

  const approver = ed25519Pair();
  const attacker = ed25519Pair();
  const producer = ed25519Pair();
  const approverRegistry = makeApproverRegistry('owner-maurilio', 'approver-key-1', approver.spkiBase64);

  // Evento forjado gravado diretamente no Event Ledger por um atacante sem chave do aprovador
  const forgedGrant = makeGrant(producer.spkiBase64, {
    key_id: 'forged-key-1',
  });
  const forgedSig = signBridgeProducerGrant(forgedGrant, 'approver-key-1', attacker.privateKey);
  await appendLedgerEvent(state, {
    event_type: BRIDGE_PRODUCER_REGISTERED_EVENT,
    workspace_id: 'firmvs',
    actor_type: 'owner',
    actor_id: 'owner-maurilio',
    payload: {
      ...forgedGrant,
      approver_key_id: forgedSig.approver_key_id,
      approval_signature: forgedSig.approval_signature,
    },
  });

  // Revogação forjada para chave desconhecida
  await appendLedgerEvent(state, {
    event_type: BRIDGE_PRODUCER_REVOKED_EVENT,
    workspace_id: 'firmvs',
    actor_type: 'owner',
    actor_id: 'owner-maurilio',
    payload: {
      key_id: 'forged-key-1',
      producer_id: 'erp-sync-1',
      workspace_id: 'firmvs',
      revoked_by: 'owner-maurilio',
      revoked_at: '2026-12-22T12:01:00.000Z',
      reason: 'operator_revoked',
    },
  });

  const registry = await DurableBridgeProducerRegistry.open(state, { approverRegistry });
  assert.equal(registry.getByKeyId('forged-key-1'), null);
  assert.equal(registry.list().length, 0);
  assert.equal(registry.rejections.length, 2);
  assert.equal(registry.rejections[0]?.reason, 'signature_invalid');
  assert.equal(registry.rejections[1]?.reason, 'unknown_key');

  // Adulteração do arquivo do ledger falha fechado no sync()
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const raw = await readFile(ledgerPath, 'utf8');
  await chmod(ledgerPath, 0o600);
  await writeFile(ledgerPath, raw.replace('forged-key-1', 'forged-key-2'), { mode: 0o600 });
  await assert.rejects(() => registry.sync(), /Hash inválido|Event Ledger/);
});

test('AG-12: revogação aposenta key_id entre processos e rotação emite novo key_id mantendo o antigo revogado', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-reg-rev-'));
  t.after(async () => rm(state, { recursive: true, force: true }));

  const approver = ed25519Pair();
  const key1 = ed25519Pair();
  const key2 = ed25519Pair();
  const approverRegistry = makeApproverRegistry('owner-maurilio', 'approver-key-1', approver.spkiBase64);

  const writer = await DurableBridgeProducerRegistry.open(state, { approverRegistry });
  const reader = await DurableBridgeProducerRegistry.open(state, { approverRegistry });

  // Registra chave 1 e chave 2 (rotação)
  const g1 = signBridgeProducerGrant(
    makeGrant(key1.spkiBase64, { grant_id: 'g-1', key_id: 'prod-k1' }),
    'approver-key-1',
    approver.privateKey,
  );
  const g2 = signBridgeProducerGrant(
    makeGrant(key2.spkiBase64, { grant_id: 'g-2', key_id: 'prod-k2' }),
    'approver-key-1',
    approver.privateKey,
  );
  assert.equal((await writer.register(g1)).ok, true);
  assert.equal((await writer.register(g2)).ok, true);

  // Revoga chave 1 por rotação
  const rev = await writer.revoke({ key_id: 'prod-k1', revoked_by: 'owner-maurilio', reason: 'rotated' });
  assert.equal(rev.ok, true);
  assert.equal(rev.reason, 'revoked');
  assert.equal((await writer.revoke({ key_id: 'prod-k1', revoked_by: 'owner-maurilio', reason: 'rotated' })).reason, 'already_revoked');

  // Outra instância sincroniza e enxerga prod-k1 revogada e prod-k2 ativa
  await reader.sync();
  assert.equal(reader.getRecord('prod-k1')?.status, 'revoked');
  assert.equal(reader.getRecord('prod-k1')?.revocation_reason, 'rotated');
  assert.equal(reader.getRecord('prod-k2')?.status, 'active');

  const baseCaps = parsePublishedCapabilities({
    version: 1,
    workspace_id: 'firmvs',
    published_at: '2026-12-22T12:00:00.000Z',
    source_system: 'firmvs-erp',
    producer_id: 'erp-sync-1',
    source_updated_at: '2026-12-22T11:59:00.000Z',
    classification: 'internal',
    capabilities: ['reports-read'],
  });
  const pkgOld = signBridgePackage(baseCaps, 'prod-k1', key1.privateKey);
  const pkgNew = signBridgePackage(baseCaps, 'prod-k2', key2.privateKey);

  assert.equal(verifyBridgePackageSignature(pkgOld, reader).classification, 'producer_revoked');
  assert.equal(verifyBridgePackageSignature(pkgNew, reader).classification, 'producer_verified');
});
