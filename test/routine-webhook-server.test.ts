import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';
import { FileSecretVault, createVaultKey } from '../src/file-secret-vault.js';
import { signRoutineWebhook, WEBHOOK_MAX_BODY_BYTES, type WebhookResult } from '../src/routine-webhook.js';
import { createRoutineWebhookServer, listenLoopback } from '../src/routine-webhook-server.js';
import { getTaskPlan } from '../src/task-scheduler.js';

const NOW = new Date('2026-12-16T12:00:00.000Z');
const TS = String(Math.floor(NOW.getTime() / 1000));

const DEFINITION: RoutineDefinition = {
  routine_id: 'deploy-check',
  workspace_id: 'gubern',
  schedule: null,
  time_zone: 'UTC',
  webhook_secret_ref: 'routine-webhook/deploy-check',
  created_by_type: 'owner',
  created_by: 'owner-user',
  template: {
    objective: 'Verificar o deploy notificado',
    acceptance_criteria: ['relatório de verificação'],
    constraints: ['somente leitura'],
    context_refs: [],
    risk_level: 'L1',
    budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 },
  },
};

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-webhook-server-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  await mkdir(state, { recursive: true });
  await mkdir(join(base, 'keys'), { mode: 0o700 });
  const keyPath = join(base, 'keys', 'vault.key');
  await createVaultKey(keyPath, [project]);
  const vault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  const secret = await vault.generate('routine-webhook/deploy-check', 'gubern', 'tenant', 'owner-user');
  const registry = await DurableRoutineRegistry.open(state, { now: () => NOW });
  await registry.create(DEFINITION);
  const results: [string, WebhookResult][] = [];
  const server = createRoutineWebhookServer({ registry, vault, now: () => NOW, onResult: (id, r) => results.push([id, r]) });
  const port = await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { state, secret, port, results, server };
}

function post(port: number, path: string, headers: Record<string, string>, body: Buffer, method = 'POST'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method, headers: { 'content-length': String(body.length), ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    req.on('error', (error: NodeJS.ErrnoException) => (error.code === 'ECONNRESET' || error.code === 'EPIPE' ? resolve({ status: -1, body: '' }) : reject(error)));
    req.end(body);
  });
}

function signed(secret: Buffer, nonce: string, body: Buffer, routineId = 'deploy-check') {
  return { 'x-gubern-timestamp': TS, 'x-gubern-nonce': nonce, 'x-gubern-signature': signRoutineWebhook(secret, routineId, TS, nonce, body) };
}

test('a signed delivery over HTTP fires the routine once; a replay is refused without saying why', async (t) => {
  const { state, secret, port, results, server } = await setup(t);
  assert.equal((server.address() as { address: string }).address, '127.0.0.1', 'loopback only');
  const body = Buffer.from('{"ref":"main"}');
  const first = await post(port, '/routines/deploy-check/webhook', signed(secret, 'nonce-0000000000000001', body), body);
  assert.equal(first.status, 202);
  assert.deepEqual(JSON.parse(first.body), { status: 'accepted' });
  const fired = results[0]![1];
  assert.equal(fired.status, 'fired');
  assert.equal((await getTaskPlan(state, (fired as { task_id: string }).task_id)).status, 'queued');

  const replay = await post(port, '/routines/deploy-check/webhook', signed(secret, 'nonce-0000000000000001', body), body);
  assert.notEqual(replay.status, 202);
  assert.deepEqual(JSON.parse(replay.body), { status: 'rejected' }, 'public answer carries no reason');
  assert.ok(!replay.body.includes('replay'));
});

test('bad signature, unknown routine, wrong method or path and oversized bodies are refused', async (t) => {
  const { secret, port, results } = await setup(t);
  const body = Buffer.from('{}');
  const wrongKey = Buffer.alloc(32, 7);
  assert.equal((await post(port, '/routines/deploy-check/webhook', signed(wrongKey, 'nonce-0000000000000002', body), body)).status, 401);
  assert.equal((await post(port, '/routines/ghost/webhook', signed(secret, 'nonce-0000000000000003', body, 'ghost'), body)).status, 401);
  assert.deepEqual(results.map(([, r]) => (r.status === 'rejected' ? r.reason : r.status)), ['bad_signature', 'unknown_routine']);
  assert.equal((await post(port, '/routines/deploy-check/webhook', {}, Buffer.alloc(0), 'GET')).status, 405);
  assert.equal((await post(port, '/admin', {}, body)).status, 404);
  assert.equal((await post(port, '/routines/Bad_Id/webhook', {}, body)).status, 404);

  const big = Buffer.alloc(WEBHOOK_MAX_BODY_BYTES + 1, 0x61);
  const declared = await post(port, '/routines/deploy-check/webhook', signed(secret, 'nonce-0000000000000004', big), big);
  assert.ok(declared.status === 413 || declared.status === -1, 'declared oversize refused: ' + declared.status);
  // Sem content-length confiável: o limite vale durante a leitura.
  const streamed = await new Promise<number>((resolve) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/routines/deploy-check/webhook', method: 'POST', headers: { 'transfer-encoding': 'chunked' } },
      (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', () => resolve(-1));
    req.write(big.subarray(0, 200_000));
    req.end(big.subarray(200_000));
  });
  assert.ok(streamed === 413 || streamed === -1, 'streamed oversize refused: ' + streamed);
  assert.equal(results.length, 2, 'oversized bodies never reach the handler');
});
