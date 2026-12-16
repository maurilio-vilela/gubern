import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS,
  assertContextBridgeWorkRequestNotExpiredAt,
  buildContextBridgeWorkRequest,
  buildContextBridgeWorkRequestPlan,
  buildContextBridgeWorkRequestReview,
  contextBridgeWorkRequestExpiredAt,
  contextBridgeWorkRequestFingerprint,
  createContextBridgeWorkRequest,
  createContextBridgeWorkRequestPlan,
  createContextBridgeWorkRequestReview,
  listContextBridgeWorkRequestPlans,
  listContextBridgeWorkRequestReviews,
  listContextBridgeWorkRequests,
  reviewContextBridgeWorkRequest,
  selectAcceptedContextBridgeWorkRequest,
  selectContextBridgeWorkRequestsForPair,
} from '../src/context-bridge-work-request.js';
import type { ContextBridgeWorkRequestRecord } from '../src/context-bridge-work-request.js';

// Deterministic local TTL of the persisted Context Bridge work requests
// (GUB-015, Frente 101, Camada 3 C3-4): the additive `ttl_seconds`/`expires_at`
// pair must persist canonically together, legacy records without the pair must
// keep validating byte-identically and never expire, the v1 fingerprint never
// covers TTL (same title keeps the same id), expiry is classified inclusively
// at `expires_at`, and an expired request refuses a NEW accepted decision and a
// NEW plan conversion fail-closed while a replay of an already-persisted
// decision or link still returns the stored record. No network, no dispatch.

const PAIR = { consumer_workspace_id: 'mundo-das-dunas', producer_workspace_id: 'dialogix' };
const TITLE = 'Revisar contrato de publicação do Dialogix';
const CREATED = '2026-12-16T00:00:00.000Z';
const TTL = 3600;
const EXPIRES = '2026-12-16T01:00:00.000Z';
const TASK_ID = 'task_11111111-1111-4111-8111-111111111111';

const BASE_KEYS = [
  'consumer_workspace_id', 'created_at', 'dispatch_authorized', 'fingerprint_sha256', 'plan_created',
  'producer_workspace_id', 'request_id', 'schema_version', 'status', 'title', 'title_length',
].sort();

const requestWithTitle = (title: string, input: { created_at: string; ttl_seconds?: number } = { created_at: CREATED }) =>
  buildContextBridgeWorkRequest({ ...PAIR, title, ...input });
const requestLegacy = () => requestWithTitle(TITLE);
const requestWithTtl = () => requestWithTitle(TITLE, { created_at: CREATED, ttl_seconds: TTL });

async function tempState(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-request-ttl-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  return state;
}

test('ttl builder: legacy record keeps exactly the 11 base keys, ttl persists the canonical window and never changes id or fingerprint', () => {
  const legacy = requestLegacy();
  assert.deepEqual(Object.keys(legacy).sort(), BASE_KEYS);
  assert.equal(Object.hasOwn(legacy, 'ttl_seconds'), false);
  assert.equal(Object.hasOwn(legacy, 'expires_at'), false);

  const withTtl = requestWithTtl();
  assert.equal(withTtl.ttl_seconds, TTL);
  assert.equal(withTtl.expires_at, EXPIRES);
  assert.equal(withTtl.expires_at, new Date(Date.parse(CREATED) + TTL * 1000).toISOString());
  // Present together, exactly one pair of additive keys.
  assert.deepEqual(Object.keys(withTtl).sort(), [...BASE_KEYS, 'expires_at', 'ttl_seconds'].sort());
  // The v1 fingerprint never covers TTL: same pair + title keeps the same id.
  assert.equal(withTtl.fingerprint_sha256, legacy.fingerprint_sha256);
  assert.equal(withTtl.request_id, legacy.request_id);
});

test('ttl builder: bounds fail closed with a bounded integer window accepted at both extremes', () => {
  for (const bad of [0, -1, 1.5, CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS + 1, Number.NaN]) {
    assert.throws(
      () => requestWithTitle(TITLE, { created_at: CREATED, ttl_seconds: bad }),
      /TTL do work request inválido/,
      String(bad),
    );
  }
  const minimum = requestWithTitle(TITLE, { created_at: CREATED, ttl_seconds: 1 });
  assert.equal(minimum.expires_at, '2026-12-16T00:00:01.000Z');
  const maximum = requestWithTitle(TITLE, {
    created_at: CREATED, ttl_seconds: CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS,
  });
  assert.equal(maximum.expires_at, '2027-12-16T00:00:00.000Z');
});

test('ttl classifier: legacy never expires, the window is inclusive at expires_at and an invalid instant fails closed', () => {
  const legacy = requestLegacy();
  for (const at of ['2026-12-15T23:59:59.999Z', EXPIRES, '2099-01-01T00:00:00.000Z']) {
    assert.equal(contextBridgeWorkRequestExpiredAt(legacy, at), false, at);
  }
  const withTtl = requestWithTtl();
  assert.equal(contextBridgeWorkRequestExpiredAt(withTtl, '2026-12-15T23:59:59.999Z'), false);
  assert.equal(contextBridgeWorkRequestExpiredAt(withTtl, EXPIRES), true);
  assert.equal(contextBridgeWorkRequestExpiredAt(withTtl, '2026-12-16T01:00:00.001Z'), true);
  for (const bad of ['2026-02-31T00:00:00.000Z', 'x']) {
    assert.throws(() => contextBridgeWorkRequestExpiredAt(withTtl, bad), /Instante de avaliação do work request inválido/, bad);
  }
});

test('ttl assertion: passes strictly before the window, fails closed at and after it, and legacy passes forever', () => {
  const withTtl = requestWithTtl();
  assert.doesNotThrow(() => assertContextBridgeWorkRequestNotExpiredAt(withTtl, '2026-12-15T23:59:59.999Z'));
  for (const at of [EXPIRES, '2026-12-16T02:00:00.000Z']) {
    assert.throws(() => assertContextBridgeWorkRequestNotExpiredAt(withTtl, at), /Work request expirado/, at);
  }
  assert.doesNotThrow(() => assertContextBridgeWorkRequestNotExpiredAt(requestLegacy(), '2099-01-01T00:00:00.000Z'));
});

test('ttl store: persists the window, replays with the original expires_at and refuses ttl divergence without writing', async (t) => {
  const state = await tempState(t);
  const created = await createContextBridgeWorkRequest(state, requestWithTtl());
  assert.equal(created.created, true);
  assert.equal(created.record.expires_at, EXPIRES);
  const stored = JSON.parse(
    await readFile(join(state, 'bridge-work-requests', created.record.request_id + '.json'), 'utf8'),
  ) as Record<string, unknown>;
  assert.equal(stored.ttl_seconds, TTL);
  assert.equal(stored.expires_at, EXPIRES);
  assert.deepEqual(
    (await listContextBridgeWorkRequests(state)).map((record) => record.request_id),
    [created.record.request_id],
  );

  // Same ttl replayed at a later instant returns the stored record untouched.
  const replay = await createContextBridgeWorkRequest(state, requestWithTitle(TITLE, {
    created_at: '2026-12-16T05:00:00.000Z', ttl_seconds: TTL,
  }));
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, created.record);

  // A different ttl, or no ttl at all against a persisted window, diverges.
  await assert.rejects(
    createContextBridgeWorkRequest(state, requestWithTitle(TITLE, { created_at: '2026-12-16T05:00:00.000Z', ttl_seconds: 7200 })),
    /TTL difere do registro já persistido/,
  );
  await assert.rejects(
    createContextBridgeWorkRequest(state, requestWithTitle(TITLE, { created_at: '2026-12-16T05:00:00.000Z' })),
    /TTL difere do registro já persistido/,
  );
  assert.deepEqual(await readdir(join(state, 'bridge-work-requests')), [created.record.request_id + '.json']);

  // The mirror case: a legacy record first, then a ttl against it diverges.
  const legacyState = await tempState(t);
  const legacyCreated = await createContextBridgeWorkRequest(legacyState, requestLegacy());
  assert.equal(legacyCreated.created, true);
  await assert.rejects(
    createContextBridgeWorkRequest(legacyState, requestWithTtl()),
    /TTL difere do registro já persistido/,
  );
  assert.deepEqual(await readdir(join(legacyState, 'bridge-work-requests')), [legacyCreated.record.request_id + '.json']);
});

test('ttl parser: tampered expiry fields, extra or missing keys fail closed before any persistence', async (t) => {
  const state = await tempState(t);
  const base = requestWithTtl() as unknown as Record<string, unknown>;
  const vectors: Array<{ label: string; mutate: (record: Record<string, unknown>) => void }> = [
    { label: 'somente ttl_seconds', mutate: (record) => { delete record.expires_at; } },
    { label: 'somente expires_at', mutate: (record) => { delete record.ttl_seconds; } },
    { label: 'ttl zero', mutate: (record) => { record.ttl_seconds = 0; } },
    { label: 'ttl fracionário', mutate: (record) => { record.ttl_seconds = 1.5; } },
    { label: 'ttl como string', mutate: (record) => { record.ttl_seconds = '3600'; } },
    { label: 'expires um segundo além da janela', mutate: (record) => { record.expires_at = '2026-12-16T01:00:01.000Z'; } },
    { label: 'expires não canônico no mesmo instante', mutate: (record) => { record.expires_at = '2026-12-16T01:00:00Z'; } },
    { label: 'chave extra', mutate: (record) => { record.chave_extra = 'EXTRA'; } },
    { label: 'chave base removida', mutate: (record) => { delete record.fingerprint_sha256; } },
  ];
  for (const vector of vectors) {
    const tampered = { ...base };
    vector.mutate(tampered);
    await assert.rejects(
      createContextBridgeWorkRequest(state, tampered as unknown as ContextBridgeWorkRequestRecord),
      /Registro de work request do Context Bridge inválido/,
      vector.label,
    );
  }
  // Not one tampered candidate may have persisted anything.
  assert.deepEqual(await listContextBridgeWorkRequests(state), []);
  assert.deepEqual(await readdir(join(state, 'bridge-work-requests')).catch(() => []), []);
});

test('ttl review: accepted at the boundary fails closed, before the window persists, replay stays and rejected survives expiry', async (t) => {
  const state = await tempState(t);
  const created = await createContextBridgeWorkRequest(state, requestWithTtl());
  const target = { ...PAIR, request_id: created.record.request_id };

  // A NEW accepted decision exactly at expires_at is expired (inclusive).
  await assert.rejects(
    reviewContextBridgeWorkRequest(state, { ...target, decision: 'accepted', decided_at: EXPIRES }),
    /Work request expirado/,
  );
  assert.deepEqual(await listContextBridgeWorkRequestReviews(state), []);

  // Decided strictly before the window the accepted decision persists.
  const accepted = await reviewContextBridgeWorkRequest(state, {
    ...target, decision: 'accepted', decided_at: '2026-12-16T00:59:00.000Z',
  });
  assert.equal(accepted.created, true);
  assert.equal(accepted.record.decision, 'accepted');
  assert.deepEqual(await listContextBridgeWorkRequestReviews(state), [accepted.record]);

  // The replay of the persisted decision returns it even after the window.
  const replay = await reviewContextBridgeWorkRequest(state, {
    ...target, decision: 'accepted', decided_at: '2026-12-16T05:00:00.000Z',
  });
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, accepted.record);

  // A rejected decision of a separate expired request stays recordable.
  const other = await createContextBridgeWorkRequest(state, requestWithTitle('Pedido rejeitado com TTL', {
    created_at: CREATED, ttl_seconds: TTL,
  }));
  const rejected = await reviewContextBridgeWorkRequest(state, {
    ...PAIR, request_id: other.record.request_id, decision: 'rejected', decided_at: '2026-12-16T05:00:00.000Z',
  });
  assert.equal(rejected.created, true);
  assert.equal(rejected.record.decision, 'rejected');
});

test('ttl review store: a new accepted decision after the window fails closed, a rejected one persists', async (t) => {
  const state = await tempState(t);
  const created = await createContextBridgeWorkRequest(state, requestWithTtl());
  const fingerprint = contextBridgeWorkRequestFingerprint(created.record);
  const accepted = buildContextBridgeWorkRequestReview({
    ...PAIR, request_id: created.record.request_id, decision: 'accepted',
    request_fingerprint_sha256: fingerprint, decided_at: '2026-12-16T05:00:00.000Z',
  });
  await assert.rejects(createContextBridgeWorkRequestReview(state, accepted), /Work request expirado/);
  const rejected = buildContextBridgeWorkRequestReview({
    ...PAIR, request_id: created.record.request_id, decision: 'rejected',
    request_fingerprint_sha256: fingerprint, decided_at: '2026-12-16T05:00:00.000Z',
  });
  const persisted = await createContextBridgeWorkRequestReview(state, rejected);
  assert.equal(persisted.created, true);
  assert.equal(persisted.record.decision, 'rejected');
});

test('ttl plan: the accepted precondition honours the evaluated instant and the link store refuses a new link at the boundary', async (t) => {
  const state = await tempState(t);
  const created = await createContextBridgeWorkRequest(state, requestWithTtl());
  const reviewed = await reviewContextBridgeWorkRequest(state, {
    ...PAIR, request_id: created.record.request_id, decision: 'accepted', decided_at: '2026-12-16T00:59:00.000Z',
  });
  const select = (evaluatedAt?: string) => selectAcceptedContextBridgeWorkRequest(
    [created.record], [reviewed.record], PAIR.consumer_workspace_id, PAIR.producer_workspace_id, created.record.request_id, evaluatedAt,
  );
  // No instant keeps the historical behaviour; an instant before the window
  // passes; the window instant itself fails closed (inclusive boundary).
  const withoutInstant = select();
  assert.deepEqual(withoutInstant.request, created.record);
  assert.deepEqual(withoutInstant.review, reviewed.record);
  const before = select('2026-12-16T00:30:00.000Z');
  assert.deepEqual(before.request, created.record);
  assert.throws(() => select(EXPIRES), /expirado/);

  const link = buildContextBridgeWorkRequestPlan({
    ...PAIR, request_id: created.record.request_id, task_id: TASK_ID,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(created.record),
    review_fingerprint_sha256: reviewed.record.fingerprint_sha256,
    created_at: '2026-12-16T00:30:00.000Z',
  });
  const persisted = await createContextBridgeWorkRequestPlan(state, link);
  assert.equal(persisted.created, true);
  assert.deepEqual(await listContextBridgeWorkRequestPlans(state), [persisted.record]);

  // A NEW link for another expired accepted request at the boundary fails.
  const other = await createContextBridgeWorkRequest(state, requestWithTitle('Outro pedido aceito com TTL', {
    created_at: CREATED, ttl_seconds: TTL,
  }));
  const otherReview = await reviewContextBridgeWorkRequest(state, {
    ...PAIR, request_id: other.record.request_id, decision: 'accepted', decided_at: '2026-12-16T00:59:00.000Z',
  });
  const otherLink = buildContextBridgeWorkRequestPlan({
    ...PAIR, request_id: other.record.request_id, task_id: 'task_22222222-2222-4222-8222-222222222222',
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(other.record),
    review_fingerprint_sha256: otherReview.record.fingerprint_sha256,
    created_at: EXPIRES,
  });
  await assert.rejects(createContextBridgeWorkRequestPlan(state, otherLink), /expirado/);

  // The replay of the persisted link returns it even after the window.
  const replay = await createContextBridgeWorkRequestPlan(state, { ...link, created_at: '2026-12-16T06:00:00.000Z' });
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, persisted.record);
  assert.deepEqual(await listContextBridgeWorkRequestPlans(state), [persisted.record]);
});

test('ttl isolation: inverted pairs keep distinct ids and independent expiry, and legacy accepts and plans far in the future', async (t) => {
  const state = await tempState(t);
  const pairA = { consumer_workspace_id: 'mundo-das-dunas', producer_workspace_id: 'dialogix' };
  const pairB = { consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas' };
  const createdA = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...pairA, title: TITLE, created_at: CREATED, ttl_seconds: TTL,
  }));
  const createdB = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...pairB, title: TITLE, created_at: CREATED, ttl_seconds: TTL,
  }));
  assert.notEqual(createdA.record.request_id, createdB.record.request_id);

  // The expired request of pair A stays invisible to pair B selection and
  // never blocks pair B's own accepted decision inside its window.
  assert.deepEqual(
    selectContextBridgeWorkRequestsForPair(await listContextBridgeWorkRequests(state), pairB.consumer_workspace_id, pairB.producer_workspace_id)
      .map((record) => record.request_id),
    [createdB.record.request_id],
  );
  const acceptedB = await reviewContextBridgeWorkRequest(state, {
    ...pairB, request_id: createdB.record.request_id, decision: 'accepted', decided_at: '2026-12-16T00:59:00.000Z',
  });
  assert.equal(acceptedB.created, true);

  // A legacy request without TTL accepts and converts with far-future stamps.
  const legacy = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...pairA, title: 'Pedido legado sem TTL', created_at: CREATED,
  }));
  const legacyReview = await reviewContextBridgeWorkRequest(state, {
    ...pairA, request_id: legacy.record.request_id, decision: 'accepted', decided_at: '2099-01-01T00:00:00.000Z',
  });
  assert.equal(legacyReview.created, true);
  const legacyLink = buildContextBridgeWorkRequestPlan({
    ...pairA, request_id: legacy.record.request_id, task_id: 'task_33333333-3333-4333-8333-333333333333',
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(legacy.record),
    review_fingerprint_sha256: legacyReview.record.fingerprint_sha256,
    created_at: '2099-01-01T00:00:00.000Z',
  });
  const persistedLink = await createContextBridgeWorkRequestPlan(state, legacyLink);
  assert.equal(persistedLink.created, true);
});
