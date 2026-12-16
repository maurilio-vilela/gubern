import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildContextBridgeWorkRequest,
  contextBridgeWorkRequestFingerprint,
  contextBridgeWorkRequestId,
  createContextBridgeWorkRequest,
  listContextBridgeWorkRequests,
  selectContextBridgeWorkRequestsForPair,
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
