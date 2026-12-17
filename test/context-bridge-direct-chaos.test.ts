import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parsePublishedCapabilities,
  parsePublishedProjectContext,
  readPublishedCapabilities,
} from '../src/context-bridge.js';
import {
  assertContextBridgeWorkRequestPlanLinkMatches,
  buildContextBridgeWorkRequest,
  buildContextBridgeWorkRequestComment,
  buildContextBridgeWorkRequestPlan,
  buildContextBridgeWorkRequestReview,
  commentContextBridgeWorkRequest,
  contextBridgeWorkRequestCommentFingerprint,
  contextBridgeWorkRequestCommentId,
  contextBridgeWorkRequestExpiredAt,
  contextBridgeWorkRequestFingerprint,
  contextBridgeWorkRequestPlanFingerprint,
  contextBridgeWorkRequestReviewFingerprint,
  createContextBridgeWorkRequest,
  createContextBridgeWorkRequestComment,
  createContextBridgeWorkRequestPlan,
  createContextBridgeWorkRequestReview,
  listContextBridgeWorkRequestComments,
  listContextBridgeWorkRequests,
  listContextBridgeWorkRequestPlans,
  listContextBridgeWorkRequestReviews,
  reviewContextBridgeWorkRequest,
  selectContextBridgeWorkRequestsForPair,
} from '../src/context-bridge-work-request.js';

// C7-07 (GUB-017): direct-surface re-probe of the Context Bridge publication
// parsers/reader and of the work-request store (builders, fingerprints,
// selectors, listings, creators). Coverage before this suite was nominal +
// CLI/chaos (context-bridge.test.ts, context-bridge-chaos, the work-request
// and TTL suites); the forged direct surface lacked pins for String()
// coercion of enums, sparse collections, raw TypeErrors and raw OS errors
// carrying absolute paths.

const published = {
  version: 1,
  workspace_id: 'dialogix',
  published_at: '2026-12-13T12:00:00.000Z',
  source_system: 'dialogix-project',
  source_updated_at: '2026-12-13T11:55:00.000Z',
  classification: 'public',
  capabilities: ['ticketing'],
  metrics: [{ id: 'open-issues', value: 12, status: 'observed' }],
};

const asForged = (value: unknown): never => value as never;

function assertStablePt(error: unknown, pattern: RegExp): void {
  assert.ok(error instanceof Error, 'esperava Error estável');
  assert.ok(!(error instanceof TypeError), 'TypeError cru vazou: ' + (error as Error).message);
  assert.match((error as Error).message, pattern);
}

test('C7-07: classification e status de métrica exigem string exata (sem coerção String())', () => {
  for (const forged of [['public'], { toString: () => 'public' }, 0]) {
    assert.throws(
      () => parsePublishedProjectContext({ ...published, classification: forged }),
      (error: unknown) => { assertStablePt(error, /Identidade, proveniência/); return true; },
    );
  }
  for (const forged of [['observed'], { toString: () => 'observed' }]) {
    assert.throws(
      () => parsePublishedProjectContext({ ...published, metrics: [{ id: 'm1', value: 1, status: forged }] }),
      (error: unknown) => { assertStablePt(error, /Métrica 0/); return true; },
    );
  }
  // Paridade: entradas válidas produzem o mesmo objeto.
  assert.deepEqual(parsePublishedProjectContext(published), published);
});

test('C7-07: capabilities/metrics esparsas são recusadas (nenhum buraco vira null/undefined silencioso)', () => {
  const sparseCaps: string[] = ['ticketing'];
  sparseCaps.length = 3;
  assert.throws(
    () => parsePublishedProjectContext({ ...published, capabilities: sparseCaps }),
    (error: unknown) => { assertStablePt(error, /inválidas ou duplicadas/); return true; },
  );
  const sparseMetrics = [{ id: 'm1', value: 1, status: 'observed' }];
  sparseMetrics.length = 3;
  assert.throws(
    () => parsePublishedProjectContext({ ...published, metrics: sparseMetrics }),
    (error: unknown) => { assertStablePt(error, /Métrica|inválidas/); return true; },
  );
  // expectedWorkspaceId forjado (objeto com toString coincidente) não casa por coerção.
  assert.throws(
    () => parsePublishedCapabilities(published, asForged({ toString: () => 'dialogix' })),
    (error: unknown) => { assertStablePt(error, /Identidade|ausentes/); return true; },
  );
});

test('C7-07: leitura de publicação embrulha erro do SO em PT sem caminho absoluto (preserva só o código ENOENT)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c7-07-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await assert.rejects(
    readPublishedCapabilities(join(root, 'inexistente'), 'dialogix'),
    (error: unknown) => {
      assertStablePt(error, /Context Bridge|publicação|capabilities/i);
      assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
      assert.ok(!(error as Error).message.includes(root), 'caminho absoluto vazou: ' + (error as Error).message);
      return true;
    },
  );
  for (const forged of [null, 42]) {
    await assert.rejects(
      readPublishedCapabilities(asForged(forged), 'dialogix'),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
    );
  }
  // Raiz existente sem diretório de estado: mesmo embrulho, sem caminho.
  await assert.rejects(
    readPublishedCapabilities(root, 'dialogix'),
    (error: unknown) => {
      assertStablePt(error, /Context Bridge|publicação|estado/i);
      assert.ok(!(error as Error).message.includes(root));
      return true;
    },
  );
});

const requestInput = {
  consumer_workspace_id: 'mundo-das-dunas',
  producer_workspace_id: 'dialogix',
  title: 'Revisar contrato',
  created_at: '2026-12-16T00:00:00.000Z',
};

test('C7-07: builders e fingerprints reusam erro estável PT (nunca TypeError cru, nunca hasheiam ausência)', () => {
  const builders: Array<() => unknown> = [
    () => buildContextBridgeWorkRequest(asForged(null)),
    () => buildContextBridgeWorkRequestReview(asForged(null)),
    () => buildContextBridgeWorkRequestPlan(asForged(null)),
    () => buildContextBridgeWorkRequestComment(asForged(null)),
    () => contextBridgeWorkRequestFingerprint(asForged(null)),
    () => contextBridgeWorkRequestFingerprint(asForged({})),
    () => contextBridgeWorkRequestReviewFingerprint(asForged(null)),
    () => contextBridgeWorkRequestPlanFingerprint(asForged({})),
    () => contextBridgeWorkRequestCommentFingerprint(asForged(null)),
    () => contextBridgeWorkRequestCommentId(asForged(null)),
    () => contextBridgeWorkRequestCommentId(asForged({ request_id: 'x' })),
  ];
  for (const build of builders) {
    assert.throws(build, (error: unknown) => { assertStablePt(error, /inválid/i); return true; });
  }
  const record = buildContextBridgeWorkRequest(requestInput);
  assert.equal(contextBridgeWorkRequestFingerprint(record), record.fingerprint_sha256);
});

test('C7-07: expiração determinística recusa registro/instante forjados em vez de coercionar', () => {
  const record = buildContextBridgeWorkRequest({ ...requestInput, ttl_seconds: 60 });
  assert.equal(contextBridgeWorkRequestExpiredAt(record, '2026-12-16T00:00:59.000Z'), false);
  assert.equal(contextBridgeWorkRequestExpiredAt(record, '2026-12-16T00:01:00.000Z'), true);
  assert.throws(
    () => contextBridgeWorkRequestExpiredAt(asForged(null), '2026-12-16T00:00:00.000Z'),
    (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
  );
  for (const forgedExpires of [['2026-01-01T00:00:00.000Z'], 'amanha', 42]) {
    assert.throws(
      () => contextBridgeWorkRequestExpiredAt({ ...record, expires_at: forgedExpires } as never, '2026-12-16T00:00:00.000Z'),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
    );
  }
});

test('C7-07: seletores recusam coleção impossível/esparsa/entrada não-objeto sem TypeError', () => {
  const record = buildContextBridgeWorkRequest(requestInput);
  assert.deepEqual(
    selectContextBridgeWorkRequestsForPair([record], requestInput.consumer_workspace_id, requestInput.producer_workspace_id),
    [record],
  );
  const sparse = [record];
  sparse.length = 3;
  for (const forged of [null, 'x', [null], sparse]) {
    assert.throws(
      () => selectContextBridgeWorkRequestsForPair(asForged(forged), requestInput.consumer_workspace_id, requestInput.producer_workspace_id),
      (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
    );
  }
  assert.throws(
    () => assertContextBridgeWorkRequestPlanLinkMatches(asForged(null), record, asForged(null)),
    (error: unknown) => { assertStablePt(error, /inválid|divergente/i); return true; },
  );
});

test('C7-07: listagens e criações diretas recusam diretório/registro impossíveis com erro estável PT', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c7-07-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const listings = [
    listContextBridgeWorkRequests, listContextBridgeWorkRequestReviews,
    listContextBridgeWorkRequestPlans, listContextBridgeWorkRequestComments,
  ];
  for (const list of listings) {
    for (const forged of [null, 42]) {
      await assert.rejects(list(asForged(forged)), (error: unknown) => { assertStablePt(error, /inválid/i); return true; });
    }
    assert.deepEqual(await list(state), []);
  }
  const creators = [
    createContextBridgeWorkRequest, createContextBridgeWorkRequestReview,
    createContextBridgeWorkRequestPlan, createContextBridgeWorkRequestComment,
  ];
  for (const create of creators) {
    await assert.rejects(create(state, asForged(null)), (error: unknown) => { assertStablePt(error, /inválid/i); return true; });
    await assert.rejects(create(asForged(null), asForged(null)), (error: unknown) => { assertStablePt(error, /inválid/i); return true; });
  }
  await assert.rejects(
    reviewContextBridgeWorkRequest(state, asForged(null)),
    (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
  );
  await assert.rejects(
    commentContextBridgeWorkRequest(state, asForged(null)),
    (error: unknown) => { assertStablePt(error, /inválid/i); return true; },
  );
  // Nenhuma escrita nasceu das recusas acima.
  assert.deepEqual(await readdir(state), []);
});

test('C7-07: criações concorrentes idênticas produzem exatamente um registro (um vencedor, replay limpo)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c7-07-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const record = buildContextBridgeWorkRequest(requestInput);
  const results = await Promise.all([
    createContextBridgeWorkRequest(state, record),
    createContextBridgeWorkRequest(state, record),
  ]);
  assert.equal(results.filter((r) => r.created).length, 1);
  assert.equal(results[0]!.record.request_id, record.request_id);
  assert.equal(results[1]!.record.request_id, record.request_id);
  const files = (await readdir(join(state, 'bridge-work-requests'))).filter((f) => f.endsWith('.json'));
  assert.deepEqual(files, [record.request_id + '.json']);
  assert.deepEqual(await listContextBridgeWorkRequests(state), [record]);
});
