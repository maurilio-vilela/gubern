import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLedgerEvent, filterEventRecords, readEventLedger, summarizeSourceFreshness, verifyEventLedger } from '../src/event-ledger.js';

test('read and verify return an empty valid ledger when the state directory is missing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-ledger-missing-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const missing = join(root, '.gubern');
  assert.deepEqual(await readEventLedger(missing), []);
  assert.deepEqual(await verifyEventLedger(missing), { valid: true, event_count: 0, head_hash: null });
  await assert.rejects(stat(missing));
});

test('source provenance is stored outside payload and freshness uses latest receipt per source', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-ledger-source-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  const observedTime = Date.now();
  const common = {
    event_type: 'source.snapshot.completed',
    workspace_id: 'firmvs',
    source_system: 'firmvs-erp',
    connection_id: 'finance-readonly',
  } as const;
  await appendLedgerEvent(state, {
    ...common, source_event_id: 'sync-1', source_observed_at: new Date(observedTime - 7_200_000).toISOString(),
  });
  const latest = await appendLedgerEvent(state, {
    ...common, source_event_id: 'sync-2', source_observed_at: new Date(observedTime - 60_000).toISOString(),
  });
  const records = await readEventLedger(state);
  const now = new Date();
  assert.equal(records[0]!.event.source_event_id, 'sync-1');
  assert.equal(records[1]!.event.source_event_id, 'sync-2');
  assert.equal(Object.hasOwn(latest.record.event.payload, 'source_event_id'), false);
  assert.equal(records[0]!.event.source, 'gubern-cli');

  assert.deepEqual(summarizeSourceFreshness(records, now, 3600), [{
    workspace_id: 'firmvs', source_system: 'firmvs-erp', connection_id: 'finance-readonly',
    observed_at: new Date(observedTime - 60_000).toISOString(), received_at: records[1]!.event.source_received_at!,
    observed_age_seconds: Math.floor((now.getTime() - (observedTime - 60_000)) / 1000),
    received_age_seconds: Math.floor((now.getTime() - Date.parse(records[1]!.event.source_received_at!)) / 1000), status: 'fresh',
  }]);
  assert.deepEqual(summarizeSourceFreshness(records, now, 30)[0]?.status, 'stale');
  assert.deepEqual(summarizeSourceFreshness(records, now, 3600, 'dialogix'), []);
  await appendLedgerEvent(state, {
    event_type: 'source.snapshot.completed', workspace_id: 'firmvs', source_system: 'dialogix-crm',
    source_event_id: 'sync-future', source_observed_at: new Date(now.getTime() + 60_000).toISOString(),
    connection_id: 'crm-readonly',
  });
  const withFuture = await readEventLedger(state);
  assert.equal(summarizeSourceFreshness(withFuture, new Date(), 3600)
    .find((source) => source.source_system === 'dialogix-crm')?.status, 'future-dated');
});

test('runtime v2/v3 idempotency keys protect timestamps, actor and correlation without changing legacy replay', async (t) => {
  for (const version of ['v2', 'v3'] as const) {
    for (const operation of ['start', 'finish', 'recover'] as const) {
      const state = await mkdtemp(join(tmpdir(), 'gubern-ledger-' + version + '-' + operation + '-'));
      t.after(async () => rm(state, { recursive: true, force: true }));
      const base = {
        event_type: 'task.runtime.session.' + (operation === 'start' ? 'started' : operation === 'finish' ? 'finished' : 'recovered'),
        workspace_id: 'firmvs',
        actor_type: 'cli' as const,
        actor_id: 'gubern-cli',
        correlation_id: 'task_11111111-1111-4111-8111-111111111111',
        idempotency_key: 'runtime:' + version + ':' + operation + ':31111111-1111-4111-8111-111111111111',
        occurred_at: '2026-12-14T12:00:00.000Z',
        payload: { session_id: '31111111-1111-4111-8111-111111111111', timeout_seconds: 300 },
      };
      await appendLedgerEvent(state, base);
      const duplicate = await appendLedgerEvent(state, base);
      assert.equal(duplicate.duplicate, true);
      await assert.rejects(appendLedgerEvent(state, { ...base, occurred_at: '2026-12-14T12:00:01.000Z' }), /conteúdo diferente/);
      await assert.rejects(appendLedgerEvent(state, { ...base, actor_id: 'other-cli' }), /conteúdo diferente/);
      await assert.rejects(appendLedgerEvent(state, { ...base, actor_type: 'agent' as const }), /conteúdo diferente/);
      await assert.rejects(appendLedgerEvent(state, { ...base, correlation_id: 'task_22222222-2222-4222-8222-222222222222' }), /conteúdo diferente/);
      assert.equal((await readEventLedger(state)).length, 1);
    }
  }

  for (const key of ['runtime:start:legacy', 'runtime:finish:legacy', 'task-transition:legacy']) {
    const state = await mkdtemp(join(tmpdir(), 'gubern-ledger-legacy-'));
    t.after(async () => rm(state, { recursive: true, force: true }));
    const base = {
      event_type: 'task.runtime.session.started', workspace_id: 'firmvs', idempotency_key: key,
      occurred_at: '2026-12-14T12:00:00.000Z', actor_type: 'cli' as const, actor_id: 'gubern-cli',
      correlation_id: 'task_11111111-1111-4111-8111-111111111111', payload: { session_id: 'legacy' },
    };
    await appendLedgerEvent(state, base);
    const replay = await appendLedgerEvent(state, {
      ...base, occurred_at: '2026-12-14T13:00:00.000Z', actor_id: 'different', actor_type: 'agent' as const,
      correlation_id: 'task_22222222-2222-4222-8222-222222222222',
    });
    assert.equal(replay.duplicate, true);
    assert.equal((await readEventLedger(state)).length, 1);
  }
});

test('ledger list filter selects by exact workspace and event type preserving order, failing closed on invalid values', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-ledger-list-filter-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  await appendLedgerEvent(state, {
    event_type: 'task.plan.created', workspace_id: 'firmvs', payload: { sequence_hint: 1 },
  });
  await appendLedgerEvent(state, {
    event_type: 'workspace.discovery.completed', workspace_id: 'dialogix', payload: { sequence_hint: 2 },
  });
  await appendLedgerEvent(state, {
    event_type: 'task.plan.created', payload: { sequence_hint: 3 },
  });
  await appendLedgerEvent(state, {
    event_type: 'task.runtime.session.started', workspace_id: 'firmvs', payload: { sequence_hint: 4 },
  });
  const records = await readEventLedger(state);
  const sequences = (selected: readonly { event: { payload: Readonly<Record<string, unknown>> } }[]) =>
    selected.map((record) => record.event.payload.sequence_hint);
  assert.deepEqual(sequences(filterEventRecords(records)), [1, 2, 3, 4]);
  assert.deepEqual(sequences(filterEventRecords(records, { workspace_id: 'firmvs' })), [1, 4]);
  assert.deepEqual(sequences(filterEventRecords(records, { event_type: 'task.plan.created' })), [1, 3]);
  assert.deepEqual(sequences(filterEventRecords(records, { workspace_id: 'firmvs', event_type: 'task.plan.created' })), [1]);
  assert.deepEqual(filterEventRecords(records, { workspace_id: 'dialogix', event_type: 'task.plan.created' }), []);
  assert.deepEqual(filterEventRecords([], { workspace_id: 'firmvs' }), []);
  assert.throws(() => filterEventRecords(records, { workspace_id: 'Firmvs!' }), /Filtro de workspace inválido para ledger list/);
  assert.throws(() => filterEventRecords(records, { workspace_id: '' }), /Filtro de workspace inválido para ledger list/);
  assert.throws(() => filterEventRecords(records, { event_type: 'task' }), /Filtro de tipo de evento inválido para ledger list/);
  assert.throws(() => filterEventRecords(records, { event_type: 'Task.Plan.Created' }), /Filtro de tipo de evento inválido para ledger list/);
  assert.throws(() => filterEventRecords(records, { event_type: 'task..created' }), /Filtro de tipo de evento inválido para ledger list/);
});

test('source provenance is all-or-nothing and freshness rejects invalid thresholds', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-ledger-source-invalid-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  await assert.rejects(appendLedgerEvent(state, {
    event_type: 'source.snapshot.completed', source_system: 'firmvs-erp',
  }), /exige system, event ID/);
  await assert.rejects(appendLedgerEvent(state, {
    event_type: 'source.snapshot.completed', source_system: 'firmvs-erp', source_event_id: 'bad@example.test',
    source_observed_at: new Date().toISOString(), connection_id: 'finance-readonly',
  }), /ID de evento de origem inválido/);
  assert.throws(() => summarizeSourceFreshness([], new Date(), 0), /limite de frescor inválido/);
  assert.throws(() => summarizeSourceFreshness([], new Date('invalid'), 60), /limite de frescor inválido/);
});
