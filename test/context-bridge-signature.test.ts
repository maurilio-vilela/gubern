import assert from 'node:assert/strict';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  parsePublishedCapabilities,
  parsePublishedMetrics,
  parsePublishedProjectContext,
  readPublishedCapabilities,
  readPublishedMetrics,
  type PublishedCapabilities,
  type PublishedMetrics,
} from '../src/context-bridge.js';
import {
  BRIDGE_PACKAGE_SIGNATURE_CONTEXT,
  bridgePackagePayloadHash,
  bridgePackageSigningMessage,
  createStaticBridgeKeyLookup,
  describeSignedPublishedClock,
  signBridgePackage,
  verifyBridgePackageSignature,
  type BridgeProducerKey,
  type BridgeProducerKeyLookup,
} from '../src/context-bridge-signature.js';

const NOW = new Date('2026-12-22T12:00:00.000Z');

function ed25519Pair(): { publicKey: KeyObject; privateKey: KeyObject } {
  const pair = generateKeyPairSync('ed25519');
  return { publicKey: pair.publicKey, privateKey: pair.privateKey };
}

function makeKey(
  overrides: Partial<BridgeProducerKey> & { readonly public_key: KeyObject },
): BridgeProducerKey {
  return {
    producer_id: 'erp-sync-1',
    workspace_id: 'firmvs',
    key_id: 'key-erp-1',
    revoked_at: null,
    ...overrides,
  };
}

function sampleCapabilities(overrides: Record<string, unknown> = {}): PublishedCapabilities {
  return parsePublishedCapabilities({
    version: 1,
    workspace_id: 'firmvs',
    published_at: '2026-12-22T11:59:00.000Z',
    source_system: 'firmvs-erp',
    producer_id: 'erp-sync-1',
    source_updated_at: '2026-12-22T11:58:00.000Z',
    classification: 'internal',
    capabilities: ['reports-read', 'orders-read'],
    ...overrides,
  });
}

function sampleMetrics(overrides: Record<string, unknown> = {}): PublishedMetrics {
  return parsePublishedMetrics({
    version: 1,
    workspace_id: 'firmvs',
    published_at: '2026-12-22T11:59:00.000Z',
    source_system: 'firmvs-erp',
    producer_id: 'erp-sync-1',
    source_updated_at: '2026-12-22T11:58:00.000Z',
    classification: 'internal',
    metrics: [{ id: 'open-tickets', value: 12, status: 'observed', unit: 'tickets' }],
    ...overrides,
  });
}

test('AG-11: assina e verifica capabilities.json e metrics.json com Ed25519 e contexto dedicado', () => {
  const { publicKey, privateKey } = ed25519Pair();
  const lookup = createStaticBridgeKeyLookup([makeKey({ public_key: publicKey })]);

  const caps = sampleCapabilities();
  const signedCaps = signBridgePackage(caps, 'key-erp-1', privateKey);
  assert.equal(signedCaps.key_id, 'key-erp-1');
  assert.equal(typeof signedCaps.signature, 'string');
  assert.equal(Buffer.from(signedCaps.signature!, 'base64').length, 64);
  // Parser aceita pacote assinado e preserva campos de assinatura.
  assert.deepEqual(parsePublishedCapabilities(signedCaps), signedCaps);

  const hashUnsigned = bridgePackagePayloadHash(caps);
  const hashSigned = bridgePackagePayloadHash(signedCaps);
  assert.equal(hashSigned, hashUnsigned);
  const msg = bridgePackageSigningMessage(caps, 'key-erp-1').toString('utf8');
  assert.equal(msg, `${BRIDGE_PACKAGE_SIGNATURE_CONTEXT}key-erp-1:${hashUnsigned}`);

  const verifiedCaps = verifyBridgePackageSignature(signedCaps, lookup);
  assert.deepEqual(verifiedCaps, {
    ok: true,
    reason: 'valid',
    classification: 'producer_verified',
    producer_id: 'erp-sync-1',
    key_id: 'key-erp-1',
    payload_hash: hashUnsigned,
  });

  const metrics = sampleMetrics();
  const signedMetrics = signBridgePackage(metrics, 'key-erp-1', privateKey);
  assert.deepEqual(parsePublishedMetrics(signedMetrics), signedMetrics);
  const verifiedMetrics = verifyBridgePackageSignature(signedMetrics, lookup);
  assert.equal(verifiedMetrics.ok, true);
  assert.equal(verifiedMetrics.classification, 'producer_verified');
  assert.equal(verifiedMetrics.reason, 'valid');
});

test('AG-11: verificação escolhe chave SOMENTE pelo key_id, sem tentativa cruzada (ADR-0040/ADR-0053)', () => {
  const pairA = ed25519Pair();
  const pairB = ed25519Pair();
  const queriedKeyIds: string[] = [];
  const baseLookup = createStaticBridgeKeyLookup([
    makeKey({ key_id: 'key-a', public_key: pairA.publicKey }),
    makeKey({ key_id: 'key-b', public_key: pairB.publicKey }),
  ]);
  const spyLookup: BridgeProducerKeyLookup = {
    getByKeyId(keyId: string) {
      queriedKeyIds.push(keyId);
      return baseLookup.getByKeyId(keyId);
    },
  };

  // Assinado com key-a, mas pacote troca key_id para key-b -> falha sem tentar key-a.
  const signedWithA = signBridgePackage(sampleCapabilities(), 'key-a', pairA.privateKey);
  const swappedKeyId = { ...signedWithA, key_id: 'key-b' };
  const swappedResult = verifyBridgePackageSignature(swappedKeyId, spyLookup);
  assert.equal(swappedResult.ok, false);
  assert.equal(swappedResult.reason, 'signature_invalid');
  assert.equal(swappedResult.classification, 'producer_unverified');
  assert.deepEqual(queriedKeyIds, ['key-b']);

  // key_id desconhecido -> unknown_key, sem consultar nenhuma outra chave.
  queriedKeyIds.length = 0;
  const unknownKeyPkg = { ...signedWithA, key_id: 'key-unknown' };
  const unknownResult = verifyBridgePackageSignature(unknownKeyPkg, spyLookup);
  assert.equal(unknownResult.ok, false);
  assert.equal(unknownResult.reason, 'unknown_key');
  assert.equal(unknownResult.classification, 'producer_unverified');
  assert.deepEqual(queriedKeyIds, ['key-unknown']);
});

test('AG-11: adulteração de conteúdo, producer_id, workspace_id ou timestamp falha fechado', () => {
  const { publicKey, privateKey } = ed25519Pair();
  const lookup = createStaticBridgeKeyLookup([makeKey({ public_key: publicKey })]);
  const signed = signBridgePackage(sampleCapabilities(), 'key-erp-1', privateKey);

  // Adulteração de capability
  const tamperedCap = { ...signed, capabilities: ['reports-read', 'admin-write'] };
  const rCap = verifyBridgePackageSignature(tamperedCap, lookup);
  assert.equal(rCap.ok, false);
  assert.equal(rCap.reason, 'signature_invalid');
  assert.equal(rCap.classification, 'producer_unverified');

  // Adulteração de published_at
  const tamperedTs = { ...signed, published_at: '2026-12-22T12:00:00.000Z' };
  const rTs = verifyBridgePackageSignature(tamperedTs, lookup);
  assert.equal(rTs.ok, false);
  assert.equal(rTs.reason, 'signature_invalid');

  // Chave pertence a outro produtor
  const wrongProducerLookup = createStaticBridgeKeyLookup([
    makeKey({ producer_id: 'other-producer', public_key: publicKey }),
  ]);
  const rProd = verifyBridgePackageSignature(signed, wrongProducerLookup);
  assert.equal(rProd.ok, false);
  assert.equal(rProd.reason, 'producer_mismatch');
  assert.equal(rProd.classification, 'producer_unverified');

  // Chave pertence a outro workspace
  const wrongWsLookup = createStaticBridgeKeyLookup([
    makeKey({ workspace_id: 'dialogix', public_key: publicKey }),
  ]);
  const rWs = verifyBridgePackageSignature(signed, wrongWsLookup);
  assert.equal(rWs.ok, false);
  assert.equal(rWs.reason, 'workspace_mismatch');
  assert.equal(rWs.classification, 'producer_unverified');
});

test('AG-11: chave revogada avalia producer_revoked em leitura; adulterado com chave revogada ainda é signature_invalid', () => {
  const { publicKey, privateKey } = ed25519Pair();
  const signed = signBridgePackage(sampleCapabilities(), 'key-erp-1', privateKey);
  const revokedLookup = createStaticBridgeKeyLookup([
    makeKey({ public_key: publicKey, revoked_at: '2026-12-22T11:59:30.000Z' }),
  ]);

  const verified = verifyBridgePackageSignature(signed, revokedLookup);
  assert.equal(verified.ok, false);
  assert.equal(verified.reason, 'key_revoked');
  assert.equal(verified.classification, 'producer_revoked');

  // Conteúdo adulterado mesmo com chave revogada deve falhar na assinatura, nunca classificar producer_revoked.
  const tampered = { ...signed, capabilities: ['tampered'] };
  const tamperedRes = verifyBridgePackageSignature(tampered, revokedLookup);
  assert.equal(tamperedRes.ok, false);
  assert.equal(tamperedRes.reason, 'signature_invalid');
  assert.equal(tamperedRes.classification, 'producer_unverified');
});

test('AG-11: compatibilidade v1 sem assinatura (unverified/declared) e recusa de assinatura parcial/malformada', () => {
  const { publicKey, privateKey } = ed25519Pair();
  const lookup = createStaticBridgeKeyLookup([makeKey({ public_key: publicKey })]);

  // Pacote v1 sem producer_id e sem assinatura -> producer_unverified
  const v1Unsigned = parsePublishedCapabilities({
    version: 1,
    workspace_id: 'firmvs',
    published_at: '2026-12-22T11:59:00.000Z',
    source_system: 'firmvs-erp',
    source_updated_at: '2026-12-22T11:58:00.000Z',
    classification: 'internal',
    capabilities: ['reports-read'],
  });
  const resV1 = verifyBridgePackageSignature(v1Unsigned, lookup);
  assert.equal(resV1.ok, false);
  assert.equal(resV1.reason, 'unsigned');
  assert.equal(resV1.classification, 'producer_unverified');
  assert.equal(resV1.producer_id, null);

  // Pacote Fase 1 com producer_id sem assinatura -> producer_declared
  const phase1Unsigned = sampleCapabilities();
  const resPhase1 = verifyBridgePackageSignature(phase1Unsigned, lookup);
  assert.equal(resPhase1.ok, false);
  assert.equal(resPhase1.reason, 'unsigned');
  assert.equal(resPhase1.classification, 'producer_declared');
  assert.equal(resPhase1.producer_id, 'erp-sync-1');

  // Assinatura parcial ou sem producer_id falha fechado no parser e no verificador
  const signed = signBridgePackage(phase1Unsigned, 'key-erp-1', privateKey);
  assert.throws(() => parsePublishedCapabilities({ ...phase1Unsigned, key_id: 'key-erp-1' }), /Assinatura/);
  assert.throws(() => parsePublishedCapabilities({ ...phase1Unsigned, signature: signed.signature }), /Assinatura/);
  assert.throws(
    () => parsePublishedCapabilities({ ...v1Unsigned, key_id: 'key-erp-1', signature: signed.signature }),
    /Assinatura/,
  );
  assert.throws(
    () => parsePublishedCapabilities({ ...phase1Unsigned, key_id: 'key-erp-1', signature: Buffer.alloc(63).toString('base64') }),
    /Assinatura/,
  );
  assert.throws(
    () => parsePublishedProjectContext({
      ...phase1Unsigned,
      metrics: [],
      key_id: 'BAD_KEY',
      signature: signed.signature,
    }),
    /Assinatura/,
  );
  assert.equal(verifyBridgePackageSignature({ ...phase1Unsigned, key_id: 'key-erp-1' }, lookup).reason, 'malformed');
  assert.equal(
    verifyBridgePackageSignature({ ...phase1Unsigned, key_id: 'key-erp-1', signature: 'not-base64!!!' }, lookup).reason,
    'malformed',
  );
  // signBridgePackage recusa pacote sem producer_id ou chave não Ed25519
  assert.throws(() => signBridgePackage(v1Unsigned, 'key-erp-1', privateKey), /producer_id/);
  assert.throws(() => signBridgePackage(phase1Unsigned, 'BAD_ID', privateKey), /key_id/);
});

test('AG-11: leitura de disco readPublishedCapabilities/Metrics preserva assinatura e compõe par identidade×relógio', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-sig-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const stateDir = join(root, '.gubern');
  const bridgeDir = join(stateDir, 'bridge');
  await mkdir(bridgeDir, { recursive: true, mode: 0o700 });
  await chmod(stateDir, 0o700);
  await chmod(bridgeDir, 0o700);

  const { publicKey, privateKey } = ed25519Pair();
  const lookup = createStaticBridgeKeyLookup([makeKey({ public_key: publicKey })]);

  // Pacote assinado com relógio futuro (+300s) — autenticidade e relógio são ortogonais (ADR-0053 §4).
  const futureCaps = signBridgePackage(
    sampleCapabilities({ published_at: '2026-12-22T12:05:00.000Z' }),
    'key-erp-1',
    privateKey,
  );
  const signedMetrics = signBridgePackage(sampleMetrics(), 'key-erp-1', privateKey);

  const capsPath = join(bridgeDir, 'capabilities.json');
  const metricsPath = join(bridgeDir, 'metrics.json');
  await writeFile(capsPath, JSON.stringify(futureCaps, null, 2), { mode: 0o600 });
  await writeFile(metricsPath, JSON.stringify(signedMetrics, null, 2), { mode: 0o600 });

  const loadedCaps = await readPublishedCapabilities(root, 'firmvs');
  const loadedMetrics = await readPublishedMetrics(root, 'firmvs');
  assert.deepEqual(loadedCaps, futureCaps);
  assert.deepEqual(loadedMetrics, signedMetrics);

  const projection = describeSignedPublishedClock(loadedCaps, lookup, NOW, 60);
  assert.equal(projection.producer_id, 'erp-sync-1');
  assert.equal(projection.producer_classification, 'producer_verified');
  assert.equal(projection.signature_reason, 'valid');
  assert.equal(projection.key_id, 'key-erp-1');
  assert.equal(projection.published_at.clock_classification, 'future-dated');
  assert.equal(projection.published_at.deviation_seconds, 300);

  // Sem tolerância declarada -> producer_verified + clock_unverified
  const noTol = describeSignedPublishedClock(loadedMetrics, lookup, NOW);
  assert.equal(noTol.producer_classification, 'producer_verified');
  assert.equal(noTol.published_at.clock_classification, 'clock_unverified');
});
