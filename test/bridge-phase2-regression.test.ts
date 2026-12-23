import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  DurableBridgeProducerRegistry,
  signBridgeProducerGrant,
  type BridgeProducerGrant,
} from '../src/bridge-producer-registry.js';
import {
  describePublishedClock,
  parsePublishedCapabilities,
  parsePublishedMetrics,
  readPublishedCapabilities,
  readPublishedMetrics,
} from '../src/context-bridge.js';
import {
  describeSignedPublishedClock,
  signBridgePackage,
  verifyBridgePackageSignature,
} from '../src/context-bridge-signature.js';
import { producerClassificationFor, type ProducerClassification } from '../src/producer-clock.js';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const EVAL_NOW = new Date('2026-12-23T12:00:00.000Z');

function ed25519Pair(): { publicKey: KeyObject; privateKey: KeyObject; spkiBase64: string } {
  const pair = generateKeyPairSync('ed25519');
  const spkiBase64 = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  return { publicKey: pair.publicKey, privateKey: pair.privateKey, spkiBase64 };
}

function isoFromNow(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function setupWorkspaceBridge(root: string): Promise<string> {
  const stateDir = join(root, '.gubern');
  const bridgeDir = join(stateDir, 'bridge');
  await mkdir(bridgeDir, { recursive: true, mode: 0o700 });
  await chmod(stateDir, 0o700);
  await chmod(bridgeDir, 0o700);
  return bridgeDir;
}

test('AG-13: revogação avalia producer_revoked em leitura SEM reescrever artefatos em disco (ADR-0053 §2)', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-p2-state-'));
  const wsRoot = await mkdtemp(join(tmpdir(), 'gubern-bridge-p2-ws-'));
  t.after(async () => {
    await rm(state, { recursive: true, force: true });
    await rm(wsRoot, { recursive: true, force: true });
  });

  const approver = ed25519Pair();
  const producer = ed25519Pair();
  const approverRegistry = parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-maurilio',
      key_id: 'approver-1',
      public_key_spki_base64: approver.spkiBase64,
      revoked_at: null,
    }],
  });

  const registry = await DurableBridgeProducerRegistry.open(state, { approverRegistry });
  const grant: BridgeProducerGrant = {
    grant_id: 'grant-firmvs-erp-1',
    producer_id: 'erp-sync-1',
    workspace_id: 'firmvs',
    key_id: 'erp-key-v1',
    public_key_spki: producer.spkiBase64,
    approved_by: 'owner-maurilio',
    approved_at: isoFromNow(-60_000),
    expires_at: isoFromNow(600_000),
  };
  assert.equal(
    (await registry.register(signBridgeProducerGrant(grant, 'approver-1', approver.privateKey))).ok,
    true,
  );

  const bridgeDir = await setupWorkspaceBridge(wsRoot);
  const capsSigned = signBridgePackage(
    parsePublishedCapabilities({
      version: 1,
      workspace_id: 'firmvs',
      published_at: '2026-12-23T11:59:30.000Z',
      source_system: 'firmvs-erp',
      producer_id: 'erp-sync-1',
      source_updated_at: '2026-12-23T11:59:00.000Z',
      classification: 'internal',
      capabilities: ['reports-read'],
    }),
    'erp-key-v1',
    producer.privateKey,
  );
  const metricsSigned = signBridgePackage(
    parsePublishedMetrics({
      version: 1,
      workspace_id: 'firmvs',
      published_at: '2026-12-23T11:59:30.000Z',
      source_system: 'firmvs-erp',
      producer_id: 'erp-sync-1',
      source_updated_at: '2026-12-23T11:59:00.000Z',
      classification: 'internal',
      metrics: [{ id: 'orders-open', value: 7, status: 'observed', unit: 'orders' }],
    }),
    'erp-key-v1',
    producer.privateKey,
  );

  const capsPath = join(bridgeDir, 'capabilities.json');
  const metricsPath = join(bridgeDir, 'metrics.json');
  await writeFile(capsPath, JSON.stringify(capsSigned, null, 2), { mode: 0o600 });
  await writeFile(metricsPath, JSON.stringify(metricsSigned, null, 2), { mode: 0o600 });

  const capsBytesBefore = await readFile(capsPath);
  const metricsBytesBefore = await readFile(metricsPath);
  const capsStatBefore = await stat(capsPath);
  const metricsStatBefore = await stat(metricsPath);

  // Antes da revogação: leitura classifica producer_verified + clock_ok
  const loadedCaps1 = await readPublishedCapabilities(wsRoot, 'firmvs');
  const loadedMetrics1 = await readPublishedMetrics(wsRoot, 'firmvs');
  const projCaps1 = describeSignedPublishedClock(loadedCaps1, registry, EVAL_NOW, 120);
  const projMetrics1 = describeSignedPublishedClock(loadedMetrics1, registry, EVAL_NOW, 120);
  assert.equal(projCaps1.producer_classification, 'producer_verified');
  assert.equal(projCaps1.published_at.clock_classification, 'clock_ok');
  assert.equal(projMetrics1.producer_classification, 'producer_verified');

  // Revoga o produtor no registro (nova instância simula outro processo)
  const revoker = await DurableBridgeProducerRegistry.open(state, { approverRegistry });
  assert.equal(
    (await revoker.revoke({ key_id: 'erp-key-v1', revoked_by: 'owner-maurilio', reason: 'key_compromised' })).ok,
    true,
  );

  // Leitor sincroniza e reavalia os MESMOS arquivos em disco -> producer_revoked
  await registry.sync();
  const loadedCaps2 = await readPublishedCapabilities(wsRoot, 'firmvs');
  const loadedMetrics2 = await readPublishedMetrics(wsRoot, 'firmvs');
  const projCaps2 = describeSignedPublishedClock(loadedCaps2, registry, EVAL_NOW, 120);
  const projMetrics2 = describeSignedPublishedClock(loadedMetrics2, registry, EVAL_NOW, 120);
  assert.equal(projCaps2.producer_classification, 'producer_revoked');
  assert.equal(projCaps2.signature_reason, 'key_revoked');
  assert.equal(projCaps2.published_at.clock_classification, 'clock_ok');
  assert.equal(projMetrics2.producer_classification, 'producer_revoked');
  assert.equal(projMetrics2.signature_reason, 'key_revoked');

  // Prova forte: bytes, hash, inode e modo dos artefatos em disco permanecem absolutamente intocados.
  const capsBytesAfter = await readFile(capsPath);
  const metricsBytesAfter = await readFile(metricsPath);
  const capsStatAfter = await stat(capsPath);
  const metricsStatAfter = await stat(metricsPath);
  assert.equal(sha256Buffer(capsBytesAfter), sha256Buffer(capsBytesBefore));
  assert.equal(sha256Buffer(metricsBytesAfter), sha256Buffer(metricsBytesBefore));
  assert.equal(capsStatAfter.ino, capsStatBefore.ino);
  assert.equal(metricsStatAfter.ino, metricsStatBefore.ino);
  assert.equal(capsStatAfter.mtimeMs, capsStatBefore.mtimeMs);
  assert.equal(metricsStatAfter.mtimeMs, metricsStatBefore.mtimeMs);
  assert.equal(capsStatAfter.mode & 0o777, 0o600);
  assert.equal(metricsStatAfter.mode & 0o777, 0o600);
});

test('AG-13: regressão v1 completa — pacotes legados sem assinatura seguem válidos e unverified/declared', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-p2-v1-'));
  t.after(async () => rm(state, { recursive: true, force: true }));

  const approver = ed25519Pair();
  const approverRegistry = parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-maurilio',
      key_id: 'approver-1',
      public_key_spki_base64: approver.spkiBase64,
      revoked_at: null,
    }],
  });
  const registry = await DurableBridgeProducerRegistry.open(state, { approverRegistry });

  // Exemplos reais versionados em config/ (v1 sem producer_id, sem assinatura)
  const exampleCaps = parsePublishedCapabilities(
    JSON.parse(await readFile(join(REPO_ROOT, 'config/published-capabilities.example.json'), 'utf8')),
  );
  const exampleMetrics = parsePublishedMetrics(
    JSON.parse(await readFile(join(REPO_ROOT, 'config/published-metrics.example.json'), 'utf8')),
  );

  const vCaps = verifyBridgePackageSignature(exampleCaps, registry);
  assert.equal(vCaps.ok, false);
  assert.equal(vCaps.reason, 'unsigned');
  assert.equal(vCaps.classification, 'producer_unverified');
  assert.equal(vCaps.producer_id, null);

  const vMetrics = verifyBridgePackageSignature(exampleMetrics, registry);
  assert.equal(vMetrics.ok, false);
  assert.equal(vMetrics.reason, 'unsigned');
  assert.equal(vMetrics.classification, 'producer_unverified');

  // Fase 1 (com producer_id declarado, sem assinatura) -> producer_declared, nunca producer_verified
  const phase1Caps = parsePublishedCapabilities({ ...exampleCaps, producer_id: 'legacy-sync' });
  const vPhase1 = verifyBridgePackageSignature(phase1Caps, registry);
  assert.equal(vPhase1.ok, false);
  assert.equal(vPhase1.reason, 'unsigned');
  assert.equal(vPhase1.classification, 'producer_declared');

  // Caminho sem verificação (describePublishedClock / producerClassificationFor) NUNCA emite producer_verified
  const noVerify = describePublishedClock(phase1Caps, EVAL_NOW);
  assert.equal(noVerify.producer_classification, 'producer_declared');
  const cls: ProducerClassification = producerClassificationFor('legacy-sync');
  assert.equal(cls, 'producer_declared');
  assert.equal(producerClassificationFor(undefined), 'producer_unverified');
});

test('AG-13: matriz 4×3 identidade×relógio (ADR-0053 §4) e isolamento multi-workspace sem chave órfã', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-bridge-p2-matrix-'));
  t.after(async () => rm(state, { recursive: true, force: true }));

  const approver = ed25519Pair();
  const activeKey = ed25519Pair();
  const revokedKey = ed25519Pair();
  const orphanKey = ed25519Pair();
  const approverRegistry = parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-maurilio',
      key_id: 'approver-1',
      public_key_spki_base64: approver.spkiBase64,
      revoked_at: null,
    }],
  });
  const registry = await DurableBridgeProducerRegistry.open(state, { approverRegistry });

  for (const [grantId, keyId, spki] of [
    ['grant-active', 'key-active', activeKey.spkiBase64],
    ['grant-revoked', 'key-revoked', revokedKey.spkiBase64],
  ] as const) {
    assert.equal(
      (await registry.register(
        signBridgeProducerGrant({
          grant_id: grantId,
          producer_id: 'erp-sync-1',
          workspace_id: 'firmvs',
          key_id: keyId,
          public_key_spki: spki,
          approved_by: 'owner-maurilio',
          approved_at: isoFromNow(-60_000),
          expires_at: isoFromNow(600_000),
        }, 'approver-1', approver.privateKey),
      )).ok,
      true,
    );
  }
  assert.equal(
    (await registry.revoke({ key_id: 'key-revoked', revoked_by: 'owner-maurilio', reason: 'rotated' })).ok,
    true,
  );

  const makePkg = (publishedAt: string, extra: Record<string, unknown> = {}) => parsePublishedCapabilities({
    version: 1,
    workspace_id: 'firmvs',
    published_at: publishedAt,
    source_system: 'firmvs-erp',
    source_updated_at: '2026-12-23T11:58:00.000Z',
    classification: 'internal',
    capabilities: ['reports-read'],
    ...extra,
  });

  const okTs = '2026-12-23T11:59:30.000Z';
  const futureTs = '2026-12-23T12:05:00.000Z';

  const cases: Array<{
    readonly label: string;
    readonly pkg: ReturnType<typeof makePkg>;
    readonly expectedProducer: ProducerClassification;
  }> = [
    {
      label: 'verified',
      pkg: signBridgePackage(makePkg(okTs, { producer_id: 'erp-sync-1' }), 'key-active', activeKey.privateKey),
      expectedProducer: 'producer_verified',
    },
    {
      label: 'revoked',
      pkg: signBridgePackage(makePkg(okTs, { producer_id: 'erp-sync-1' }), 'key-revoked', revokedKey.privateKey),
      expectedProducer: 'producer_revoked',
    },
    {
      label: 'declared',
      pkg: makePkg(okTs, { producer_id: 'erp-sync-1' }),
      expectedProducer: 'producer_declared',
    },
    {
      label: 'unverified-v1',
      pkg: makePkg(okTs),
      expectedProducer: 'producer_unverified',
    },
    {
      label: 'unverified-orphan-key',
      pkg: signBridgePackage(makePkg(okTs, { producer_id: 'erp-sync-1' }), 'key-orphan', orphanKey.privateKey),
      expectedProducer: 'producer_unverified',
    },
  ];

  for (const c of cases) {
    // clock_ok (tolerância 60s, desvio -30s)
    const pOk = describeSignedPublishedClock(c.pkg, registry, EVAL_NOW, 60);
    assert.equal(pOk.producer_classification, c.expectedProducer, c.label + ' clock_ok');
    assert.equal(pOk.published_at.clock_classification, 'clock_ok');

    // clock_unverified (sem tolerância declarada)
    const pUnv = describeSignedPublishedClock(c.pkg, registry, EVAL_NOW);
    assert.equal(pUnv.producer_classification, c.expectedProducer, c.label + ' clock_unverified');
    assert.equal(pUnv.published_at.clock_classification, 'clock_unverified');
  }

  // future-dated (+300s com tolerância 60s) coexiste com producer_verified e producer_revoked
  const verifiedFuture = signBridgePackage(
    makePkg(futureTs, { producer_id: 'erp-sync-1' }),
    'key-active',
    activeKey.privateKey,
  );
  const pf = describeSignedPublishedClock(verifiedFuture, registry, EVAL_NOW, 60);
  assert.equal(pf.producer_classification, 'producer_verified');
  assert.equal(pf.published_at.clock_classification, 'future-dated');
  assert.equal(pf.published_at.deviation_seconds, 300);

  const revokedFuture = signBridgePackage(
    makePkg(futureTs, { producer_id: 'erp-sync-1' }),
    'key-revoked',
    revokedKey.privateKey,
  );
  const rf = describeSignedPublishedClock(revokedFuture, registry, EVAL_NOW, 60);
  assert.equal(rf.producer_classification, 'producer_revoked');
  assert.equal(rf.published_at.clock_classification, 'future-dated');
  assert.equal(rf.published_at.deviation_seconds, 300);

  // Chave ativa do workspace firmvs usada para assinar pacote do workspace dialogix -> producer_unverified
  const crossWs = signBridgePackage(
    parsePublishedCapabilities({
      version: 1,
      workspace_id: 'dialogix',
      published_at: okTs,
      source_system: 'firmvs-erp',
      producer_id: 'erp-sync-1',
      source_updated_at: '2026-12-23T11:58:00.000Z',
      classification: 'internal',
      capabilities: ['reports-read'],
    }),
    'key-active',
    activeKey.privateKey,
  );
  const crossRes = verifyBridgePackageSignature(crossWs, registry);
  assert.equal(crossRes.ok, false);
  assert.equal(crossRes.reason, 'workspace_mismatch');
  assert.equal(crossRes.classification, 'producer_unverified');
});
