import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLedgerEvent, readEventLedger, summarizeSourceFreshness } from '../src/event-ledger.js';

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
