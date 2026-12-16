import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';
import { RoutineEngine } from '../src/routine-engine.js';
import { handleRoutineWebhook, signRoutineWebhook, webhookHttpStatus, type WebhookDelivery } from '../src/routine-webhook.js';
import { InMemorySecretVault, UnavailableSecretVault } from '../src/secret-vault.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import { readEventLedger } from '../src/event-ledger.js';

const SECRET = Buffer.from('a'.repeat(64));
const NOW = new Date('2026-12-16T12:00:00.000Z');
const TS = String(Math.floor(NOW.getTime() / 1000));

function definition(overrides: Partial<RoutineDefinition> = {}): RoutineDefinition {
  return {
    routine_id: 'deploy-check',
    workspace_id: 'gubern',
    schedule: null,
    time_zone: 'UTC',
    webhook_secret_ref: 'routines/deploy-check',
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
    ...overrides,
  };
}

function vault(): InMemorySecretVault {
  const v = new InMemorySecretVault();
  v.put('routines/deploy-check', SECRET, 'gubern', 'tenant');
  return v;
}

function delivery(overrides: Partial<WebhookDelivery> = {}, secret = SECRET): WebhookDelivery {
  const base = { routine_id: 'deploy-check', timestamp: TS, nonce: 'nonce-0000000000000001', body: Buffer.from('{"ref":"main"}'), ...overrides };
  return { ...base, signature: overrides.signature ?? signRoutineWebhook(secret, base.routine_id, base.timestamp, base.nonce, base.body) };
}

async function withState(fn: (state: string, registry: DurableRoutineRegistry) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-routine-webhook-'));
  try {
    const registry = await DurableRoutineRegistry.open(state, { now: () => new Date('2026-12-16T11:00:00.000Z') });
    await fn(state, registry);
  } finally {
    await rm(state, { recursive: true, force: true });
  }
}

test('a valid signed delivery fires one queued task; the body is never stored', () => withState(async (state, registry) => {
  await registry.create(definition());
  const result = await handleRoutineWebhook(registry, vault(), delivery(), NOW);
  assert.equal(result.status, 'fired');
  assert.equal(webhookHttpStatus(result), 202);
  const task = await getTaskPlan(state, (result as { task_id: string }).task_id);
  assert.equal(task.status, 'queued');
  assert.equal(task.requested_by, 'routine:deploy-check');
  const ledger = JSON.stringify(await readEventLedger(state));
  assert.equal(ledger.includes('"ref":"main"') || ledger.includes('main\\"'), false, 'no body in the ledger');
  assert.match(ledger, /delivery_digest/);
}));

test('signature, window, format and routine checks all fail closed with a generic status', () => withState(async (_state, registry) => {
  await registry.create(definition());
  await registry.create(definition({ routine_id: 'cron-only', schedule: '0 9 * * *', webhook_secret_ref: null }));
  const v = vault();
  const cases: [WebhookDelivery, string][] = [
    [delivery({}, Buffer.from('b'.repeat(64))), 'bad_signature'],
    [{ ...delivery(), body: Buffer.from('{"ref":"evil"}') }, 'bad_signature'],
    [delivery({ timestamp: String(Number(TS) - 301) }), 'stale_timestamp'],
    [delivery({ timestamp: String(Number(TS) + 301) }), 'stale_timestamp'],
    [delivery({ nonce: 'short' }), 'malformed'],
    [delivery({ signature: 'sha256=abc' }), 'malformed'],
    [delivery({ routine_id: 'missing-routine' }), 'unknown_routine'],
    [delivery({ routine_id: 'cron-only' }), 'not_webhook'],
    [delivery({ body: Buffer.alloc(256 * 1024 + 1) }), 'body_too_large'],
  ];
  for (const [input, reason] of cases) {
    const result = await handleRoutineWebhook(registry, v, input, NOW);
    assert.deepEqual(result, { status: 'rejected', reason }, reason);
  }
  assert.equal(webhookHttpStatus({ status: 'rejected', reason: 'unknown_routine' }), webhookHttpStatus({ status: 'rejected', reason: 'bad_signature' }));
  assert.deepEqual(await handleRoutineWebhook(registry, new UnavailableSecretVault(), delivery(), NOW), { status: 'rejected', reason: 'secret_unavailable' });
  const wrongScope = new InMemorySecretVault();
  wrongScope.put('routines/deploy-check', SECRET, 'other-workspace', 'tenant');
  assert.deepEqual(await handleRoutineWebhook(registry, wrongScope, delivery(), NOW), { status: 'rejected', reason: 'secret_unavailable' });
}));

test('a delivery signed for one routine cannot fire another with the same secret', () => withState(async (_state, registry) => {
  await registry.create(definition());
  await registry.create(definition({ routine_id: 'other-hook' }));
  const signed = delivery();
  const result = await handleRoutineWebhook(registry, vault(), { ...signed, routine_id: 'other-hook' }, NOW);
  assert.deepEqual(result, { status: 'rejected', reason: 'bad_signature' });
}));

test('a nonce is single-use forever; an open run makes new deliveries busy', () => withState(async (state, registry) => {
  await registry.create(definition());
  const v = vault();
  const first = await handleRoutineWebhook(registry, v, delivery(), NOW);
  assert.equal(first.status, 'fired');
  assert.deepEqual(await handleRoutineWebhook(registry, v, delivery(), NOW), { status: 'rejected', reason: 'replay' });
  const second = await handleRoutineWebhook(registry, v, delivery({ nonce: 'nonce-0000000000000002' }), NOW);
  assert.deepEqual(second, { status: 'rejected', reason: 'busy' });
  assert.equal(webhookHttpStatus(second), 429);

  const path = join(state, 'plans', (first as { task_id: string }).task_id + '.json');
  const plan = JSON.parse(await readFile(path, 'utf8'));
  plan.status = 'completed';
  await writeFile(path, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
  await chmod(path, 0o600);
  const report = await new RoutineEngine(registry).tick(new Date('2026-12-16T12:01:00.000Z'));
  assert.deepEqual(report.finished.map((f) => f.outcome), ['succeeded']);
  assert.equal((await handleRoutineWebhook(registry, v, delivery({ nonce: 'nonce-0000000000000002' }), NOW)).status, 'fired');
  assert.deepEqual(await handleRoutineWebhook(registry, v, delivery(), NOW), { status: 'rejected', reason: 'replay' }, 'old nonce still refused');
}));

test('concurrent deliveries: exactly one fires and only it creates a task', () => withState(async (state, registry) => {
  await registry.create(definition());
  const other = await DurableRoutineRegistry.open(state);
  const results = await Promise.all([
    handleRoutineWebhook(registry, vault(), delivery({ nonce: 'nonce-aaaaaaaaaaaaaaaa' }), NOW),
    handleRoutineWebhook(other, vault(), delivery({ nonce: 'nonce-bbbbbbbbbbbbbbbb' }), NOW),
  ]);
  assert.equal(results.filter((r) => r.status === 'fired').length, 1);
  const { readdir } = await import('node:fs/promises');
  const tasks = (await readdir(join(state, 'plans'))).filter((f) => f.endsWith('.json'));
  assert.equal(tasks.length, 1, 'the loser never creates a task');
}));

test('agent webhook routines need approval and are rate limited', () => withState(async (state, registry) => {
  await registry.create(definition({ created_by_type: 'agent', created_by: 'ceo-agent' }));
  const v = vault();
  assert.deepEqual(await handleRoutineWebhook(registry, v, delivery(), NOW), { status: 'rejected', reason: 'inactive' });
  await registry.approve('deploy-check', 'owner-user');
  const first = await handleRoutineWebhook(registry, v, delivery(), NOW);
  assert.equal(first.status, 'fired');
  const path = join(state, 'plans', (first as { task_id: string }).task_id + '.json');
  const plan = JSON.parse(await readFile(path, 'utf8'));
  plan.status = 'completed';
  await writeFile(path, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
  await new RoutineEngine(registry).tick(new Date('2026-12-16T12:01:00.000Z'));
  const soon = new Date('2026-12-16T12:05:00.000Z');
  assert.deepEqual(
    await handleRoutineWebhook(registry, v, delivery({ nonce: 'nonce-0000000000000002', timestamp: String(soon.getTime() / 1000) }), soon),
    { status: 'rejected', reason: 'rate_limited' },
  );
  const later = new Date('2026-12-16T12:10:00.000Z');
  assert.equal((await handleRoutineWebhook(registry, v, delivery({ nonce: 'nonce-0000000000000003', timestamp: String(later.getTime() / 1000) }), later)).status, 'fired');
}));

test('a run whose task never appeared is failed only after the grace period', () => withState(async (state, registry) => {
  await registry.create(definition());
  await registry.recordTriggered('deploy-check', 'nonce-0000000000000009', NOW.getTime(), 'f'.repeat(64));
  const engine = new RoutineEngine(registry);
  assert.deepEqual((await engine.tick(new Date('2026-12-16T12:05:00.000Z'))).finished, []);
  assert.deepEqual((await engine.tick(new Date('2026-12-16T12:11:00.000Z'))).finished.map((f) => f.outcome), ['failed']);
  void state;
}));

test('routines need at least one trigger and a valid secret reference', () => withState(async (_state, registry) => {
  await assert.rejects(registry.create(definition({ webhook_secret_ref: null })), /agenda ou webhook/);
  await assert.rejects(registry.create(definition({ webhook_secret_ref: 'bad ref with spaces' })), /webhook_secret_ref/);
}));
