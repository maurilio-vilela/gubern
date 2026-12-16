import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertContextBridgeWorkRequestPlanLinkMatches,
  buildContextBridgeWorkRequest,
  buildContextBridgeWorkRequestComment,
  buildContextBridgeWorkRequestPlan,
  buildContextBridgeWorkRequestReview,
  commentContextBridgeWorkRequest,
  contextBridgeWorkRequestCommentFingerprint,
  contextBridgeWorkRequestCommentId,
  contextBridgeWorkRequestFingerprint,
  contextBridgeWorkRequestId,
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
  selectAcceptedContextBridgeWorkRequest,
  selectContextBridgeWorkRequestCommentsForPair,
  selectContextBridgeWorkRequestDecisionForPair,
  selectContextBridgeWorkRequestPlanLinkForPair,
  selectContextBridgeWorkRequestsForPair,
  validateContextBridgeWorkRequestComment,
  validateContextBridgeWorkRequestDecision,
  validateContextBridgeWorkRequestTitle,
} from '../src/context-bridge-work-request.js';

const input = {
  consumer_workspace_id: 'mundo-das-dunas',
  producer_workspace_id: 'dialogix',
  title: 'Revisar contrato de publicação do Dialogix',
  created_at: '2026-12-16T00:00:00.000Z',
};

test('work request build is bounded, deterministic and never authorizes dispatch or a plan', () => {
  const record = buildContextBridgeWorkRequest(input);
  assert.equal(record.status, 'pending_local_review');
  assert.equal(record.dispatch_authorized, false);
  assert.equal(record.plan_created, false);
  assert.equal(record.title_length, 42);
  assert.equal(record.request_id, contextBridgeWorkRequestId(input.consumer_workspace_id, input.producer_workspace_id, input.title));
  assert.equal(record.fingerprint_sha256, contextBridgeWorkRequestFingerprint(record));
  // The versioned example is exactly this projection at its fixed timestamp.
  return readFile(join(process.cwd(), 'config', 'bridge-work-request.example.json'), 'utf8')
    .then((example) => assert.deepEqual(JSON.parse(example), record));
});

test('work request title and pair validation fail closed', () => {
  assert.equal(validateContextBridgeWorkRequestTitle('a'), 'a');
  assert.equal(validateContextBridgeWorkRequestTitle('x'.repeat(160)).length, 160);
  for (const bad of ['', '   ', ' título', 'título ', 'x'.repeat(161), 'com\nquebra', 'com\ttab', 42, null]) {
    assert.throws(() => validateContextBridgeWorkRequestTitle(bad), /Título do work request inválido/);
  }
  assert.throws(() => buildContextBridgeWorkRequest({ ...input, consumer_workspace_id: 'dialogix' }), /distintos/);
  assert.throws(() => buildContextBridgeWorkRequest({ ...input, producer_workspace_id: 'Dialogix!' }), /distintos/);
  assert.throws(() => buildContextBridgeWorkRequest({ ...input, created_at: '2026-02-31T00:00:00.000Z' }), /Timestamp/);
  assert.throws(() => buildContextBridgeWorkRequest({ ...input, created_at: 'amanha' }), /Timestamp/);
});

test('work request store persists one private record and replays the same title idempotently', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-request-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  assert.deepEqual(await listContextBridgeWorkRequests(state), []);
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  assert.equal(created.created, true);
  const directory = join(state, 'bridge-work-requests');
  assert.equal((await stat(directory)).mode & 0o077, 0);
  const names = await readdir(directory);
  assert.deepEqual(names, [created.record.request_id + '.json']);
  assert.equal((await stat(join(directory, names[0]!))).mode & 0o077, 0);

  // Replay: same pair + title at a later instant returns the stored record.
  const replay = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...input, created_at: '2026-12-16T00:05:00.000Z',
  }));
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, created.record);
  assert.deepEqual(await readdir(directory), names);

  const other = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...input, title: 'Outro pedido distinto',
  }));
  assert.equal(other.created, true);
  assert.notEqual(other.record.request_id, created.record.request_id);
  assert.equal((await listContextBridgeWorkRequests(state)).length, 2);
});

test('work request store detects tampering and divergent fingerprints without writing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-request-tamper-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const path = join(state, 'bridge-work-requests', created.record.request_id + '.json');

  // Divergent fingerprint for the same id is refused before any publish.
  const divergent = { ...buildContextBridgeWorkRequest(input), fingerprint_sha256: '0'.repeat(64) };
  await assert.rejects(createContextBridgeWorkRequest(state, divergent), /inválido/);

  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, title: 'Título adulterado' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequests(state), /work request do Context Bridge inválido/);
  await assert.rejects(createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...input, title: 'Pedido novo após adulteração',
  })), /work request do Context Bridge inválido/);
});

test('work request exact-pair selection lists only the addressed pair and never mutates the input', () => {
  const first = buildContextBridgeWorkRequest(input);
  const second = buildContextBridgeWorkRequest({ ...input, title: 'Segundo pedido do mesmo par' });
  const otherPair = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs',
    title: 'Pedido do par invertido', created_at: input.created_at,
  });
  const otherConsumer = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'outro-consumidor', producer_workspace_id: 'dialogix',
    title: 'Pedido de outro consumidor', created_at: input.created_at,
  });
  const records = [otherPair, first, otherConsumer, second];
  const snapshot = JSON.stringify(records);
  const selected = selectContextBridgeWorkRequestsForPair(records, 'mundo-das-dunas', 'dialogix');
  assert.deepEqual(selected.map((record) => record.request_id), [first.request_id, second.request_id]);
  assert.deepEqual(selectContextBridgeWorkRequestsForPair(records, 'dialogix', 'mundo-das-dunas'), []);
  assert.equal(JSON.stringify(records), snapshot);
  assert.throws(() => selectContextBridgeWorkRequestsForPair(records, 'dialogix', 'dialogix'), /distintos/);
  assert.throws(() => selectContextBridgeWorkRequestsForPair(records, 'Dialogix!', 'dialogix'), /distintos/);
  assert.deepEqual(selectContextBridgeWorkRequestsForPair([], 'firmvs', 'dialogix'), []);
});

test('work request listing without local state is empty and creates nothing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-request-empty-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  assert.deepEqual(await listContextBridgeWorkRequests(state), []);
  await assert.rejects(stat(state), { code: 'ENOENT' });
});

const reviewInput = {
  consumer_workspace_id: 'mundo-das-dunas',
  producer_workspace_id: 'dialogix',
  decision: 'accepted' as const,
  decided_at: '2026-12-16T01:00:00.000Z',
};

test('work request review build is bound to the request fingerprint and never authorizes dispatch or a plan', () => {
  const request = buildContextBridgeWorkRequest(input);
  const review = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id,
    decision: 'accepted',
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    decided_at: reviewInput.decided_at,
  });
  assert.equal(review.decision, 'accepted');
  assert.equal(review.dispatch_authorized, false);
  assert.equal(review.plan_created, false);
  assert.equal(review.request_fingerprint_sha256, request.fingerprint_sha256);
  assert.equal(review.fingerprint_sha256, contextBridgeWorkRequestReviewFingerprint(review));
  assert.equal(validateContextBridgeWorkRequestDecision('rejected'), 'rejected');
  for (const bad of ['maybe', 'ACCEPTED', '', 42, null]) {
    assert.throws(() => validateContextBridgeWorkRequestDecision(bad), /Decisão do work request inválida/);
  }
  assert.throws(() => buildContextBridgeWorkRequestReview({
    ...review, consumer_workspace_id: 'dialogix',
  }), /distintos/);
  assert.throws(() => buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: 'xyz', decision: 'accepted',
    request_fingerprint_sha256: request.fingerprint_sha256, decided_at: reviewInput.decided_at,
  }), /Request ID/);
  assert.throws(() => buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: 'zzzz', decided_at: reviewInput.decided_at,
  }), /Fingerprint/);
  assert.throws(() => buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: request.fingerprint_sha256, decided_at: 'amanha',
  }), /Timestamp/);
});

test('work request review persists a separate singular record, replays idempotently and diverges fail-closed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-review-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const requestPath = join(state, 'bridge-work-requests', created.record.request_id + '.json');
  const requestBytesBefore = await readFile(requestPath, 'utf8');

  const reviewed = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    decision: 'accepted',
    decided_at: reviewInput.decided_at,
  });
  assert.equal(reviewed.created, true);
  assert.equal(reviewed.record.decision, 'accepted');
  assert.equal(reviewed.record.request_fingerprint_sha256, created.record.fingerprint_sha256);
  assert.equal(reviewed.record.dispatch_authorized, false);
  assert.equal(reviewed.record.plan_created, false);
  const directory = join(state, 'bridge-work-request-reviews');
  assert.equal((await stat(directory)).mode & 0o077, 0);
  const names = await readdir(directory);
  assert.deepEqual(names, [created.record.request_id + '.json']);
  assert.equal((await stat(join(directory, names[0]!))).mode & 0o777, 0o600);
  // The original request is never rewritten and stays pending.
  assert.equal(await readFile(requestPath, 'utf8'), requestBytesBefore);
  assert.equal(created.record.status, 'pending_local_review');
  assert.deepEqual((await listContextBridgeWorkRequests(state)).map((r) => r.status), ['pending_local_review']);

  // Replay of the same decision at a later instant returns the stored record.
  const replay = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    decision: 'accepted',
    decided_at: '2026-12-16T02:00:00.000Z',
  });
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, reviewed.record);
  assert.deepEqual(await readdir(directory), names);

  // A divergent decision fails closed without writing or overwriting.
  const reviewBytesBefore = await readFile(join(directory, names[0]!), 'utf8');
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    decision: 'rejected',
    decided_at: '2026-12-16T03:00:00.000Z',
  }), /divergente/);
  assert.equal(await readFile(join(directory, names[0]!), 'utf8'), reviewBytesBefore);
  assert.deepEqual(await readdir(directory), names);
});

test('work request review requires the target in the exact pair and fails closed on tampering', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-review-target-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const otherPair = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    title: 'Pedido do par invertido', created_at: input.created_at,
  }));
  const reviewsDirectory = join(state, 'bridge-work-request-reviews');

  // Unknown id, id of the inverted pair and inverted invocation pair fail before any writing.
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: '0'.repeat(64), decision: 'accepted', decided_at: reviewInput.decided_at,
  }), /não encontrado/);
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: otherPair.record.request_id, decision: 'accepted', decided_at: reviewInput.decided_at,
  }), /não encontrado/);
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    request_id: created.record.request_id, decision: 'accepted', decided_at: reviewInput.decided_at,
  }), /não encontrado/);
  await assert.rejects(stat(reviewsDirectory), { code: 'ENOENT' });

  // A tampered request of any pair fails closed before any review writing.
  const otherPath = join(state, 'bridge-work-requests', otherPair.record.request_id + '.json');
  const otherStored = JSON.parse(await readFile(otherPath, 'utf8')) as Record<string, unknown>;
  await writeFile(otherPath, JSON.stringify({ ...otherStored, title: 'Título adulterado' }) + '\n', { mode: 0o600 });
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, decision: 'accepted', decided_at: reviewInput.decided_at,
  }), /work request do Context Bridge inválido/);
  await assert.rejects(stat(reviewsDirectory), { code: 'ENOENT' });
});

test('work request review store detects a tampered decision record without rewriting it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-review-tamper-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const reviewed = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, decision: 'rejected', decided_at: reviewInput.decided_at,
  });
  assert.equal(reviewed.record.decision, 'rejected');
  const path = join(state, 'bridge-work-request-reviews', created.record.request_id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, decision: 'accepted' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequestReviews(state), /decisão de work request do Context Bridge inválido/);
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, decision: 'rejected', decided_at: '2026-12-16T04:00:00.000Z',
  }), /decisão de work request do Context Bridge inválido/);
  // The low-level store also refuses a fingerprint-divergent candidate.
  const divergent = { ...reviewed.record, decision: 'accepted' as const };
  await assert.rejects(createContextBridgeWorkRequestReview(state, divergent), /inválido/);
});

test('work request review without local state finds no target and creates nothing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-review-empty-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  assert.deepEqual(await listContextBridgeWorkRequestReviews(state), []);
  await assert.rejects(reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: '0'.repeat(64), decision: 'accepted', decided_at: reviewInput.decided_at,
  }), /não encontrado/);
  await assert.rejects(stat(state), { code: 'ENOENT' });
});

const planTaskId = 'task_11111111-1111-4111-8111-111111111111';
const planInput = {
  consumer_workspace_id: 'mundo-das-dunas',
  producer_workspace_id: 'dialogix',
  task_id: planTaskId,
  created_at: '2026-12-16T05:00:00.000Z',
};

test('work request plan link build is bound to request and review fingerprints and never authorizes dispatch', () => {
  const request = buildContextBridgeWorkRequest(input);
  const review = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id,
    decision: 'accepted',
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    decided_at: reviewInput.decided_at,
  });
  const link = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id,
    task_id: planTaskId,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    review_fingerprint_sha256: review.fingerprint_sha256,
    created_at: planInput.created_at,
  });
  assert.equal(link.status, 'draft_plan_created');
  assert.equal(link.dispatch_authorized, false);
  assert.equal(link.task_id, planTaskId);
  assert.equal(link.request_fingerprint_sha256, request.fingerprint_sha256);
  assert.equal(link.review_fingerprint_sha256, review.fingerprint_sha256);
  assert.equal(link.fingerprint_sha256, contextBridgeWorkRequestPlanFingerprint(link));
  assert.throws(() => buildContextBridgeWorkRequestPlan({ ...link, task_id: 'task-errado' }), /Task ID/);
  assert.throws(() => buildContextBridgeWorkRequestPlan({ ...link, consumer_workspace_id: 'dialogix' }), /distintos/);
  assert.throws(() => buildContextBridgeWorkRequestPlan({ ...link, request_id: 'xyz' }), /Request ID/);
  assert.throws(() => buildContextBridgeWorkRequestPlan({ ...link, request_fingerprint_sha256: 'zzzz' }), /Fingerprint/);
  assert.throws(() => buildContextBridgeWorkRequestPlan({ ...link, review_fingerprint_sha256: 'zzzz' }), /Fingerprint/);
  assert.throws(() => buildContextBridgeWorkRequestPlan({ ...link, created_at: 'amanha' }), /Timestamp/);
});

test('accepted work request selection requires the exact pair, an accepted decision and a matching binding', () => {
  const request = buildContextBridgeWorkRequest(input);
  const otherPair = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    title: 'Pedido do par invertido', created_at: input.created_at,
  });
  const accepted = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id,
    decision: 'accepted',
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    decided_at: reviewInput.decided_at,
  });
  const rejected = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id,
    decision: 'rejected',
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    decided_at: reviewInput.decided_at,
  });
  const divergentBinding = { ...accepted, request_fingerprint_sha256: '0'.repeat(64) };
  const select = (reviews: typeof accepted[], target = request) => selectAcceptedContextBridgeWorkRequest(
    [request, otherPair], reviews, input.consumer_workspace_id, input.producer_workspace_id, target.request_id,
  );
  const found = select([accepted]);
  assert.deepEqual(found.request, request);
  assert.deepEqual(found.review, accepted);
  assert.throws(() => select([]), /sem decisão aceita/);
  assert.throws(() => select([rejected]), /sem decisão aceita/);
  assert.throws(() => select([divergentBinding]), /divergente/);
  assert.throws(() => select([accepted], otherPair), /não encontrado/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [accepted], 'dialogix', 'mundo-das-dunas', request.request_id,
  ), /não encontrado/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [accepted], input.consumer_workspace_id, input.producer_workspace_id, 'xyz',
  ), /Request ID/);
});

test('work request plan link persists one private record, replays idempotently and diverges fail-closed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-plan-link-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const reviewed = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    decision: 'accepted',
    decided_at: reviewInput.decided_at,
  });
  const link = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    task_id: planTaskId,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(created.record),
    review_fingerprint_sha256: reviewed.record.fingerprint_sha256,
    created_at: planInput.created_at,
  });
  assert.deepEqual(await listContextBridgeWorkRequestPlans(state), []);
  const persisted = await createContextBridgeWorkRequestPlan(state, link);
  assert.equal(persisted.created, true);
  const directory = join(state, 'bridge-work-request-plans');
  assert.equal((await stat(directory)).mode & 0o077, 0);
  assert.deepEqual(await readdir(directory), [created.record.request_id + '.json']);
  assert.equal((await stat(join(directory, created.record.request_id + '.json'))).mode & 0o777, 0o600);
  assert.doesNotThrow(() => assertContextBridgeWorkRequestPlanLinkMatches(persisted.record, created.record, reviewed.record));

  // Replay of the same link at a later instant returns the stored record.
  const replay = await createContextBridgeWorkRequestPlan(state, { ...link, created_at: '2026-12-16T06:00:00.000Z' });
  assert.equal(replay.created, false);
  assert.deepEqual(replay.record, persisted.record);
  assert.deepEqual(await readdir(directory), [created.record.request_id + '.json']);

  // A divergent task or binding fails closed without writing or overwriting.
  const divergentTask = buildContextBridgeWorkRequestPlan({
    ...link, task_id: 'task_22222222-2222-4222-8222-222222222222',
  });
  await assert.rejects(createContextBridgeWorkRequestPlan(state, divergentTask), /divergente/);
  assert.throws(() => assertContextBridgeWorkRequestPlanLinkMatches(
    persisted.record, created.record, { ...reviewed.record, fingerprint_sha256: '0'.repeat(64) },
  ), /divergente/);

  // Tampered link fails closed on reread without rewriting it.
  const path = join(directory, created.record.request_id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, task_id: 'task_33333333-3333-4333-8333-333333333333' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequestPlans(state), /vínculo de plano de work request do Context Bridge inválido/);
});

test('work request plan link listing without local state is empty and creates nothing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-plan-link-empty-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  assert.deepEqual(await listContextBridgeWorkRequestPlans(state), []);
  await assert.rejects(stat(state), { code: 'ENOENT' });
});

const commentInput = {
  consumer_workspace_id: 'mundo-das-dunas',
  producer_workspace_id: 'dialogix',
  comment: 'Confirmo o recebimento e o escopo local.',
  commented_at: '2026-12-16T07:00:00.000Z',
};

test('work request comment build is bounded, chained by sequence and bound to the request fingerprint', () => {
  const request = buildContextBridgeWorkRequest(input);
  const comment = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id,
    sequence: 1,
    comment: commentInput.comment,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    commented_at: commentInput.commented_at,
  });
  assert.equal(comment.sequence, 1);
  assert.equal(comment.dispatch_authorized, false);
  assert.equal(comment.plan_created, false);
  assert.equal(comment.comment_length, [...commentInput.comment].length);
  assert.equal(comment.request_fingerprint_sha256, request.fingerprint_sha256);
  assert.equal(comment.comment_id, contextBridgeWorkRequestCommentId({
    request_id: request.request_id,
    request_fingerprint_sha256: request.fingerprint_sha256,
    sequence: 1,
    comment: commentInput.comment,
  }));
  assert.equal(comment.fingerprint_sha256, contextBridgeWorkRequestCommentFingerprint(comment));

  assert.equal(validateContextBridgeWorkRequestComment('a'), 'a');
  assert.equal(validateContextBridgeWorkRequestComment('x'.repeat(500)).length, 500);
  for (const bad of ['', '   ', ' comentário', 'comentário ', 'x'.repeat(501), 'com\nquebra', 'com\ttab', 'com\rcr', 42, null]) {
    assert.throws(() => validateContextBridgeWorkRequestComment(bad), /Comentário do work request inválido/);
  }
  assert.throws(() => buildContextBridgeWorkRequestComment({ ...comment, consumer_workspace_id: 'dialogix' }), /distintos/);
  assert.throws(() => buildContextBridgeWorkRequestComment({ ...comment, request_id: 'xyz' }), /Request ID/);
  assert.throws(() => buildContextBridgeWorkRequestComment({ ...comment, request_fingerprint_sha256: 'zzzz' }), /Fingerprint/);
  assert.throws(() => buildContextBridgeWorkRequestComment({ ...comment, sequence: 0 }), /Sequência/);
  assert.throws(() => buildContextBridgeWorkRequestComment({ ...comment, sequence: 1.5 }), /Sequência/);
  assert.throws(() => buildContextBridgeWorkRequestComment({ ...comment, commented_at: 'amanha' }), /Timestamp/);
});

test('work request comment appends a new chained private record per invocation and never rewrites the request', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-comment-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const requestPath = join(state, 'bridge-work-requests', created.record.request_id + '.json');
  const requestBytesBefore = await readFile(requestPath, 'utf8');

  const first = await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    comment: commentInput.comment,
    commented_at: commentInput.commented_at,
  });
  assert.equal(first.created, true);
  assert.equal(first.record.sequence, 1);
  assert.equal(first.record.request_fingerprint_sha256, created.record.fingerprint_sha256);
  assert.equal(first.record.dispatch_authorized, false);
  assert.equal(first.record.plan_created, false);
  const directory = join(state, 'bridge-work-request-comments');
  assert.equal((await stat(directory)).mode & 0o077, 0);
  assert.deepEqual(await readdir(directory), ['comment-' + first.record.comment_id + '.json']);
  assert.equal((await stat(join(directory, 'comment-' + first.record.comment_id + '.json'))).mode & 0o777, 0o600);
  assert.equal(await readFile(requestPath, 'utf8'), requestBytesBefore);
  assert.deepEqual((await listContextBridgeWorkRequests(state)).map((r) => r.status), ['pending_local_review']);

  // Repeating the same text is a new comment in the chain, never a replay.
  const second = await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    comment: commentInput.comment,
    commented_at: '2026-12-16T08:00:00.000Z',
  });
  assert.equal(second.created, true);
  assert.equal(second.record.sequence, 2);
  assert.notEqual(second.record.comment_id, first.record.comment_id);
  assert.deepEqual((await listContextBridgeWorkRequestComments(state)).map((r) => r.sequence), [1, 2]);

  // A comment after a persisted decision still works and changes neither record.
  const reviewed = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    decision: 'accepted',
    decided_at: '2026-12-16T09:00:00.000Z',
  });
  const reviewPath = join(state, 'bridge-work-request-reviews', created.record.request_id + '.json');
  const reviewBytesBefore = await readFile(reviewPath, 'utf8');
  const third = await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id,
    comment: 'Plano local será avaliado em frente própria.',
    commented_at: '2026-12-16T10:00:00.000Z',
  });
  assert.equal(third.record.sequence, 3);
  assert.equal(reviewed.record.decision, 'accepted');
  assert.equal(await readFile(requestPath, 'utf8'), requestBytesBefore);
  assert.equal(await readFile(reviewPath, 'utf8'), reviewBytesBefore);
  assert.equal((await readdir(directory)).length, 3);
  assert.equal((await listContextBridgeWorkRequests(state))[0]!.status, 'pending_local_review');
});

test('work request comment requires the target in the exact pair and fails closed on tampering', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-comment-target-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const otherPair = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    title: 'Pedido do par invertido', created_at: input.created_at,
  }));
  const commentsDirectory = join(state, 'bridge-work-request-comments');
  const attempt = (requestId: string, consumer = input.consumer_workspace_id, producer = input.producer_workspace_id) =>
    commentContextBridgeWorkRequest(state, {
      consumer_workspace_id: consumer, producer_workspace_id: producer,
      request_id: requestId, comment: commentInput.comment, commented_at: commentInput.commented_at,
    });
  await assert.rejects(attempt('0'.repeat(64)), /não encontrado/);
  await assert.rejects(attempt(otherPair.record.request_id), /não encontrado/);
  await assert.rejects(attempt(created.record.request_id, 'dialogix', 'mundo-das-dunas'), /não encontrado/);
  await assert.rejects(stat(commentsDirectory), { code: 'ENOENT' });

  // The low-level store refuses a candidate that does not continue the chain.
  const request = created.record;
  const skipped = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: request.consumer_workspace_id,
    producer_workspace_id: request.producer_workspace_id,
    request_id: request.request_id, sequence: 2, comment: commentInput.comment,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    commented_at: commentInput.commented_at,
  });
  await assert.rejects(createContextBridgeWorkRequestComment(state, skipped), /divergente da cadeia/);
  await assert.rejects(stat(commentsDirectory), { code: 'ENOENT' });

  // One valid comment persists; a tampered comment file then fails closed on reread.
  const first = await attempt(request.request_id);
  assert.equal(first.record.sequence, 1);
  const path = join(commentsDirectory, 'comment-' + first.record.comment_id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, comment: 'Comentário adulterado' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequestComments(state), /comentário de work request do Context Bridge inválido/);
  await assert.rejects(attempt(request.request_id), /comentário de work request do Context Bridge inválido/);
  assert.deepEqual(await readdir(commentsDirectory), ['comment-' + first.record.comment_id + '.json']);
});

test('work request comment chain detects a sequence gap on reread', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-comment-gap-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const first = await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, comment: commentInput.comment, commented_at: commentInput.commented_at,
  });
  await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, comment: 'Segundo comentário.', commented_at: '2026-12-16T08:00:00.000Z',
  });
  const directory = join(state, 'bridge-work-request-comments');
  await rm(join(directory, 'comment-' + first.record.comment_id + '.json'));
  await assert.rejects(listContextBridgeWorkRequestComments(state), /cadeia de comentários/);
});

test('work request comment selection returns only the exact pair chain, ordered, and never mutates the input', () => {
  const request = buildContextBridgeWorkRequest(input);
  const otherRequest = buildContextBridgeWorkRequest({ ...input, title: 'Outro pedido do mesmo par' });
  const inverted = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    title: 'Pedido do par invertido', created_at: input.created_at,
  });
  const buildComment = (target: typeof request, sequence: number, comment: string) => buildContextBridgeWorkRequestComment({
    consumer_workspace_id: target.consumer_workspace_id,
    producer_workspace_id: target.producer_workspace_id,
    request_id: target.request_id, sequence, comment,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(target),
    commented_at: commentInput.commented_at,
  });
  const first = buildComment(request, 1, 'Primeiro comentário.');
  const second = buildComment(request, 2, 'Segundo comentário.');
  const otherChain = buildComment(otherRequest, 1, 'Comentário de outro pedido.');
  const invertedChain = buildComment(inverted, 1, 'Comentário do par invertido.');
  const requests = [inverted, otherRequest, request];
  const comments = [second, otherChain, invertedChain, first];
  const snapshot = JSON.stringify({ requests, comments });
  const select = (consumer = input.consumer_workspace_id, producer = input.producer_workspace_id, id = request.request_id) =>
    selectContextBridgeWorkRequestCommentsForPair(requests, comments, consumer, producer, id);
  const found = select();
  assert.deepEqual(found.request, request);
  assert.deepEqual(found.comments, [first, second]);
  assert.deepEqual(select(input.consumer_workspace_id, input.producer_workspace_id, otherRequest.request_id).comments, [otherChain]);
  assert.deepEqual(select('dialogix', 'mundo-das-dunas', inverted.request_id).comments, [invertedChain]);
  assert.throws(() => select(input.consumer_workspace_id, input.producer_workspace_id, inverted.request_id), /não encontrado/);
  // A request of the exact pair without comments honestly selects an empty chain.
  const bare = buildContextBridgeWorkRequest({ ...input, title: 'Pedido sem comentários' });
  assert.deepEqual(
    selectContextBridgeWorkRequestCommentsForPair([bare], comments, input.consumer_workspace_id, input.producer_workspace_id, bare.request_id).comments,
    [],
  );
  assert.equal(JSON.stringify({ requests, comments }), snapshot);
  // Unknown, other-pair and inverted targets fail closed.
  assert.throws(() => select(input.consumer_workspace_id, input.producer_workspace_id, '0'.repeat(64)), /não encontrado/);
  assert.throws(() => select('dialogix', 'mundo-das-dunas', request.request_id), /não encontrado/);
  assert.throws(() => selectContextBridgeWorkRequestCommentsForPair(requests, comments, 'dialogix', 'dialogix', request.request_id), /distintos/);
  assert.throws(() => select(input.consumer_workspace_id, input.producer_workspace_id, 'xyz'), /Request ID/);
});

test('work request comment selection fails closed on a divergent binding or a sequence gap', () => {
  const request = buildContextBridgeWorkRequest(input);
  const fingerprint = contextBridgeWorkRequestFingerprint(request);
  const first = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, sequence: 1, comment: 'Primeiro comentário.',
    request_fingerprint_sha256: fingerprint, commented_at: commentInput.commented_at,
  });
  const select = (comments: typeof first[]) => selectContextBridgeWorkRequestCommentsForPair(
    [request], comments, input.consumer_workspace_id, input.producer_workspace_id, request.request_id,
  );
  // Internally consistent comment bound to a different request fingerprint.
  const divergent = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, sequence: 1, comment: 'Vínculo divergente.',
    request_fingerprint_sha256: '0'.repeat(64), commented_at: commentInput.commented_at,
  });
  assert.throws(() => select([divergent]), /divergente do pedido persistido/);
  // Internally consistent comment carrying the same request id under another pair.
  const otherPair = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs',
    request_id: request.request_id, sequence: 1, comment: 'Par divergente.',
    request_fingerprint_sha256: fingerprint, commented_at: commentInput.commented_at,
  });
  assert.throws(() => select([first, otherPair]), /divergente do pedido persistido/);
  // Gap: sequence 2 without sequence 1.
  const gapped = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, sequence: 2, comment: 'Sem o primeiro.',
    request_fingerprint_sha256: fingerprint, commented_at: commentInput.commented_at,
  });
  assert.throws(() => select([gapped]), /cadeia de comentários/);
  assert.throws(() => select([first, first]), /cadeia de comentários/);
});

test('work request comment selection composes the persisted listings and a tampered other-request comment fails the listing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-comment-read-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const other = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({ ...input, title: 'Outro pedido' }));
  await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, comment: commentInput.comment, commented_at: commentInput.commented_at,
  });
  const otherComment = await commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: other.record.request_id, comment: 'De outro pedido.', commented_at: commentInput.commented_at,
  });
  const requests = await listContextBridgeWorkRequests(state);
  const comments = await listContextBridgeWorkRequestComments(state);
  const found = selectContextBridgeWorkRequestCommentsForPair(
    requests, comments, input.consumer_workspace_id, input.producer_workspace_id, created.record.request_id,
  );
  assert.deepEqual(found.comments.map((record) => record.sequence), [1]);
  assert.equal(found.comments[0]!.comment, commentInput.comment);
  // Tampering the other request's comment makes the whole listing fail before any selection.
  const path = join(state, 'bridge-work-request-comments', 'comment-' + otherComment.record.comment_id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, comment: 'Adulterado' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequestComments(state), /comentário de work request do Context Bridge inválido/);
});

test('work request decision selection returns only the exact pair decision (accepted or rejected), honestly null without one, and never mutates the input', () => {
  const request = buildContextBridgeWorkRequest(input);
  const otherRequest = buildContextBridgeWorkRequest({ ...input, title: 'Outro pedido do mesmo par' });
  const inverted = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    title: 'Pedido do par invertido', created_at: input.created_at,
  });
  const buildReview = (target: typeof request, decision: 'accepted' | 'rejected') => buildContextBridgeWorkRequestReview({
    consumer_workspace_id: target.consumer_workspace_id,
    producer_workspace_id: target.producer_workspace_id,
    request_id: target.request_id, decision,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(target),
    decided_at: reviewInput.decided_at,
  });
  const accepted = buildReview(request, 'accepted');
  const rejected = buildReview(otherRequest, 'rejected');
  const invertedReview = buildReview(inverted, 'accepted');
  const requests = [inverted, otherRequest, request];
  const reviews = [invertedReview, rejected, accepted];
  const snapshot = JSON.stringify({ requests, reviews });
  const select = (list: typeof accepted[] = reviews, consumer = input.consumer_workspace_id, producer = input.producer_workspace_id, id = request.request_id) =>
    selectContextBridgeWorkRequestDecisionForPair(requests, list, consumer, producer, id);
  const found = select();
  assert.deepEqual(found.request, request);
  assert.deepEqual(found.review, accepted);
  // Rejected is also a readable decision, not an absence.
  assert.deepEqual(select(reviews, input.consumer_workspace_id, input.producer_workspace_id, otherRequest.request_id).review, rejected);
  assert.deepEqual(select(reviews, 'dialogix', 'mundo-das-dunas', inverted.request_id).review, invertedReview);
  // A request of the exact pair without a decision honestly reports absence;
  // a decision of another request is never exposed in its place.
  const bare = buildContextBridgeWorkRequest({ ...input, title: 'Pedido sem decisão' });
  assert.deepEqual(
    selectContextBridgeWorkRequestDecisionForPair([bare], reviews, input.consumer_workspace_id, input.producer_workspace_id, bare.request_id),
    { request: bare, review: null },
  );
  assert.equal(JSON.stringify({ requests, reviews }), snapshot);
  // Unknown, other-pair and inverted targets fail closed.
  assert.throws(() => select(reviews, input.consumer_workspace_id, input.producer_workspace_id, '0'.repeat(64)), /não encontrado/);
  assert.throws(() => select(reviews, input.consumer_workspace_id, input.producer_workspace_id, inverted.request_id), /não encontrado/);
  assert.throws(() => select(reviews, 'dialogix', 'mundo-das-dunas', request.request_id), /não encontrado/);
  assert.throws(() => selectContextBridgeWorkRequestDecisionForPair(requests, reviews, 'dialogix', 'dialogix', request.request_id), /distintos/);
  assert.throws(() => select(reviews, input.consumer_workspace_id, input.producer_workspace_id, 'xyz'), /Request ID/);
});

test('work request decision selection fails closed on a divergent binding, another pair or a duplicate decision', () => {
  const request = buildContextBridgeWorkRequest(input);
  const fingerprint = contextBridgeWorkRequestFingerprint(request);
  const accepted = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: fingerprint, decided_at: reviewInput.decided_at,
  });
  const select = (reviews: typeof accepted[]) => selectContextBridgeWorkRequestDecisionForPair(
    [request], reviews, input.consumer_workspace_id, input.producer_workspace_id, request.request_id,
  );
  // Internally consistent review bound to a different request fingerprint.
  const divergent = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: '0'.repeat(64), decided_at: reviewInput.decided_at,
  });
  assert.throws(() => select([divergent]), /divergente do pedido persistido/);
  // Internally consistent review carrying the same request id under another pair.
  const otherPair = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs',
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: fingerprint, decided_at: reviewInput.decided_at,
  });
  assert.throws(() => select([accepted, otherPair]), /divergente do pedido persistido/);
  // Two individually valid reviews for the same request fail closed instead of choosing one.
  const rejected = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'rejected',
    request_fingerprint_sha256: fingerprint, decided_at: reviewInput.decided_at,
  });
  assert.throws(() => select([accepted, rejected]), /divergente do pedido persistido/);
});

test('work request decision selection composes the persisted listings and a tampered other-request decision fails the listing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-decision-read-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input));
  const other = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({ ...input, title: 'Outro pedido' }));
  const reviewed = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: created.record.request_id, decision: 'accepted', decided_at: reviewInput.decided_at,
  });
  const otherReviewed = await reviewContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: other.record.request_id, decision: 'rejected', decided_at: reviewInput.decided_at,
  });
  const requests = await listContextBridgeWorkRequests(state);
  const reviews = await listContextBridgeWorkRequestReviews(state);
  const found = selectContextBridgeWorkRequestDecisionForPair(
    requests, reviews, input.consumer_workspace_id, input.producer_workspace_id, created.record.request_id,
  );
  assert.deepEqual(found.review, reviewed.record);
  assert.deepEqual(selectContextBridgeWorkRequestDecisionForPair(
    requests, reviews, input.consumer_workspace_id, input.producer_workspace_id, other.record.request_id,
  ).review, otherReviewed.record);
  // Tampering the other request's decision makes the whole listing fail before any selection.
  const path = join(state, 'bridge-work-request-reviews', other.record.request_id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, decision: 'accepted' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequestReviews(state), /decisão de work request do Context Bridge inválido/);
});

test('work request plan link selection returns only the exact pair link, honestly null without one, and never mutates the input', () => {
  const request = buildContextBridgeWorkRequest(input);
  const otherRequest = buildContextBridgeWorkRequest({ ...input, title: 'Outro pedido do mesmo par' });
  const bare = buildContextBridgeWorkRequest({ ...input, title: 'Pedido sem decisão' });
  const notTransformed = buildContextBridgeWorkRequest({ ...input, title: 'Pedido aceito não transformado' });
  const inverted = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    title: 'Pedido do par invertido', created_at: input.created_at,
  });
  const buildReview = (target: typeof request, decision: 'accepted' | 'rejected') => buildContextBridgeWorkRequestReview({
    consumer_workspace_id: target.consumer_workspace_id,
    producer_workspace_id: target.producer_workspace_id,
    request_id: target.request_id, decision,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(target),
    decided_at: reviewInput.decided_at,
  });
  const accepted = buildReview(request, 'accepted');
  const rejected = buildReview(otherRequest, 'rejected');
  const acceptedNotTransformed = buildReview(notTransformed, 'accepted');
  const link = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, task_id: planTaskId,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    review_fingerprint_sha256: accepted.fingerprint_sha256,
    created_at: planInput.created_at,
  });
  const requests = [inverted, otherRequest, bare, notTransformed, request];
  const reviews = [rejected, acceptedNotTransformed, accepted];
  const links = [link];
  const snapshot = JSON.stringify({ requests, reviews, links });
  const select = (list: typeof link[] = links, target = request,
    consumer = input.consumer_workspace_id, producer = input.producer_workspace_id) =>
    selectContextBridgeWorkRequestPlanLinkForPair(requests, reviews, list, consumer, producer, target.request_id);
  const found = select();
  assert.deepEqual(found.request, request);
  assert.deepEqual(found.review, accepted);
  assert.deepEqual(found.plan, link);
  // No decision, a rejected decision and an accepted-but-not-transformed
  // request all honestly report absence instead of inferring a link.
  assert.equal(selectContextBridgeWorkRequestPlanLinkForPair([bare], [], [], input.consumer_workspace_id, input.producer_workspace_id, bare.request_id).plan, null);
  assert.equal(select([], otherRequest).plan, null);
  assert.deepEqual(select([], otherRequest).review, rejected);
  assert.deepEqual(select([], notTransformed).review, acceptedNotTransformed);
  assert.equal(select([], notTransformed).plan, null);
  assert.equal(JSON.stringify({ requests, reviews, links }), snapshot);
  // Unknown, other-pair and inverted targets fail closed.
  assert.throws(() => selectContextBridgeWorkRequestPlanLinkForPair(requests, reviews, links, input.consumer_workspace_id, input.producer_workspace_id, '0'.repeat(64)), /não encontrado/);
  assert.throws(() => select(links, inverted), /não encontrado/);
  assert.throws(() => selectContextBridgeWorkRequestPlanLinkForPair(requests, reviews, links, 'dialogix', 'mundo-das-dunas', request.request_id), /não encontrado/);
  assert.throws(() => selectContextBridgeWorkRequestPlanLinkForPair(requests, reviews, links, 'dialogix', 'dialogix', request.request_id), /distintos/);
  assert.throws(() => selectContextBridgeWorkRequestPlanLinkForPair(requests, reviews, links, input.consumer_workspace_id, input.producer_workspace_id, 'xyz'), /Request ID/);
});

test('work request plan link selection fails closed on a divergent binding, another pair, a duplicate or a link without an accepted decision', () => {
  const request = buildContextBridgeWorkRequest(input);
  const fingerprint = contextBridgeWorkRequestFingerprint(request);
  const accepted = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: fingerprint, decided_at: reviewInput.decided_at,
  });
  const rejected = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'rejected',
    request_fingerprint_sha256: fingerprint, decided_at: reviewInput.decided_at,
  });
  const buildLink = (overrides: Partial<Parameters<typeof buildContextBridgeWorkRequestPlan>[0]>) => buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, task_id: planTaskId,
    request_fingerprint_sha256: fingerprint,
    review_fingerprint_sha256: accepted.fingerprint_sha256,
    created_at: planInput.created_at,
    ...overrides,
  });
  const link = buildLink({});
  const select = (list: typeof link[], reviews: typeof accepted[] = [accepted]) =>
    selectContextBridgeWorkRequestPlanLinkForPair([request], reviews, list, input.consumer_workspace_id, input.producer_workspace_id, request.request_id);
  // Internally consistent link bound to a different request or review fingerprint.
  assert.throws(() => select([buildLink({ request_fingerprint_sha256: '0'.repeat(64) })]), /divergente/);
  assert.throws(() => select([buildLink({ review_fingerprint_sha256: '0'.repeat(64) })]), /divergente/);
  // Internally consistent link carrying the same request id under another pair.
  const otherPair = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs',
    request_id: request.request_id, task_id: planTaskId,
    request_fingerprint_sha256: fingerprint,
    review_fingerprint_sha256: accepted.fingerprint_sha256,
    created_at: planInput.created_at,
  });
  assert.throws(() => select([link, otherPair]), /divergente/);
  // Two links for the same request fail closed instead of choosing one.
  assert.throws(() => select([link, link]), /divergente/);
  assert.throws(() => select([buildLink({ task_id: 'task_22222222-2222-4222-8222-222222222222' }), link]), /divergente/);
  // A present link requires an accepted decision of the same pair: a rejected
  // or missing decision fails closed instead of exposing the link.
  assert.throws(() => select([link], [rejected]), /divergente/);
  assert.throws(() => select([link], []), /divergente/);
});

test('work request plan link selection composes the persisted listings and a tampered other-request link fails the listing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-plan-link-read-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const openAcceptedWithLink = async (title: string) => {
    const created = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({ ...input, title }));
    const reviewed = await reviewContextBridgeWorkRequest(state, {
      consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
      request_id: created.record.request_id, decision: 'accepted', decided_at: reviewInput.decided_at,
    });
    const persisted = await createContextBridgeWorkRequestPlan(state, buildContextBridgeWorkRequestPlan({
      consumer_workspace_id: input.consumer_workspace_id,
      producer_workspace_id: input.producer_workspace_id,
      request_id: created.record.request_id, task_id: planTaskId,
      request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(created.record),
      review_fingerprint_sha256: reviewed.record.fingerprint_sha256,
      created_at: planInput.created_at,
    }));
    return { created: created.record, reviewed: reviewed.record, link: persisted.record };
  };
  const first = await openAcceptedWithLink(input.title);
  const other = await openAcceptedWithLink('Outro pedido com vínculo');
  const bare = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({ ...input, title: 'Pedido sem vínculo' }));
  const requests = await listContextBridgeWorkRequests(state);
  const reviews = await listContextBridgeWorkRequestReviews(state);
  const links = await listContextBridgeWorkRequestPlans(state);
  const select = (id: string) => selectContextBridgeWorkRequestPlanLinkForPair(
    requests, reviews, links, input.consumer_workspace_id, input.producer_workspace_id, id,
  );
  assert.deepEqual(select(first.created.request_id).plan, first.link);
  assert.deepEqual(select(other.created.request_id).plan, other.link);
  assert.equal(select(bare.record.request_id).plan, null);
  // Tampering the other request's link makes the whole listing fail before any selection.
  const path = join(state, 'bridge-work-request-plans', other.created.request_id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  await writeFile(path, JSON.stringify({ ...stored, task_id: 'task_22222222-2222-4222-8222-222222222222' }) + '\n', { mode: 0o600 });
  await assert.rejects(listContextBridgeWorkRequestPlans(state), /vínculo de plano de work request do Context Bridge inválido/);
});

test('work request comment without local state finds no target and creates nothing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-comment-empty-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  assert.deepEqual(await listContextBridgeWorkRequestComments(state), []);
  await assert.rejects(commentContextBridgeWorkRequest(state, {
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: '0'.repeat(64), comment: commentInput.comment, commented_at: commentInput.commented_at,
  }), /não encontrado/);
  await assert.rejects(stat(state), { code: 'ENOENT' });
});
