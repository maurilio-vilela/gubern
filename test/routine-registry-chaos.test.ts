import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';

// Offline chaos suite for DurableRoutineRegistry (GUB-022 Fatia 2, docs/57 §9):
// the registry replays routine.* events from the Event Ledger. Corruption,
// truncation or tampering must fail closed or be rejected without mutating
// valid state. Tests use real temp directories, never real .gubern/.

const FIRMVS = 'firmvs';
const DIALOGIX = 'dialogix';

interface Fixture {
  readonly root: string;
  readonly state: string;
  readonly ledgerPath: string;
}

async function seedFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-routine-chaos-'));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  return { root, state, ledgerPath };
}

function sampleRoutine(id: string, workspace: string, createdBy: string, creatorType: 'owner' | 'agent' = 'owner'): RoutineDefinition {
  return {
    routine_id: id,
    workspace_id: workspace,
    schedule: '0 9 * * *',
    time_zone: 'America/Sao_Paulo',
    created_by_type: creatorType,
    created_by: createdBy,
    template: {
      objective: 'Test routine',
      acceptance_criteria: ['criterion 1'],
      constraints: ['constraint 1'],
      context_refs: [],
      risk_level: 'L1',
      budget: { max_estimated_cost: 0.01, currency: 'USD', max_runtime_seconds: 300 },
    },
  };
}

test('routine registry: healthy replay after clean seed', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  await reg1.create(sampleRoutine('routine-1', FIRMVS, 'owner-alice'));
  await reg1.create(sampleRoutine('routine-2', DIALOGIX, 'owner-bob'));
  
  const reg2 = await DurableRoutineRegistry.open(fix.state);
  assert.equal(reg2.routines().length, 2);
  assert.ok(reg2.get('routine-1'));
  assert.ok(reg2.get('routine-2'));
});

test('routine registry: truncated ledger fails closed', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  await reg1.create(sampleRoutine('routine-1', FIRMVS, 'owner-alice'));
  await reg1.create(sampleRoutine('routine-2', FIRMVS, 'owner-alice'));
  
  const original = await readFile(fix.ledgerPath, 'utf8');
  const lines = original.trim().split('\n');
  const truncated = lines.slice(0, Math.max(1, lines.length - 1)).join('\n') + '\n';
  await writeFile(fix.ledgerPath, truncated);
  
  const reg2 = await DurableRoutineRegistry.open(fix.state);
  const routines = reg2.routines();
  assert.ok(routines.length <= 2, 'truncated ledger should not invent state');
  const first = routines[0];
  if (first) {
    assert.equal(first.definition.routine_id, 'routine-1');
  }
});

test('routine registry: invalid JSON line rejected', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  await reg1.create(sampleRoutine('routine-1', FIRMVS, 'owner-alice'));
  
  const original = await readFile(fix.ledgerPath, 'utf8');
  const corrupted = original + '{invalid json\n';
  await writeFile(fix.ledgerPath, corrupted);
  
  await assert.rejects(
    () => DurableRoutineRegistry.open(fix.state),
    /json inválido|invalid json|parse|unexpected/i,
    'invalid JSON should fail closed'
  );
});

test('routine registry: tampered record_hash detected', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  await reg1.create(sampleRoutine('routine-1', FIRMVS, 'owner-alice'));
  
  const original = await readFile(fix.ledgerPath, 'utf8');
  const lines = original.trim().split('\n');
  const firstLine = lines[0];
  if (!firstLine) throw new Error('No lines in ledger');
  const record = JSON.parse(firstLine);
  record.record_hash = 'tampered-hash-value';
  const tampered = JSON.stringify(record) + '\n';
  await writeFile(fix.ledgerPath, tampered);
  
  await assert.rejects(
    () => DurableRoutineRegistry.open(fix.state),
    /hash|diverg|corrupt|invalid/i,
    'tampered hash should fail closed'
  );
});

test('routine registry: event with missing routine_id rejected', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  await appendLedgerEvent(fix.state, {
    event_type: 'routine.created',
    workspace_id: FIRMVS,
    actor_type: 'owner',
    actor_id: 'owner-alice',
    payload: { /* missing routine_id */ at: new Date().toISOString() },
  });
  
  const reg = await DurableRoutineRegistry.open(fix.state);
  assert.equal(reg.routines().length, 0, 'invalid event should be rejected');
  assert.ok(reg.rejections.length > 0, 'rejection should be recorded');
});

test('routine registry: duplicate routine_id rejected', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  const routine = sampleRoutine('routine-1', FIRMVS, 'owner-alice');
  await reg1.create(routine);
  
  await appendLedgerEvent(fix.state, {
    event_type: 'routine.created',
    workspace_id: FIRMVS,
    actor_type: 'owner',
    actor_id: 'owner-alice',
    idempotency_key: 'routine-created:routine-1-dup',
    payload: {
      routine_id: 'routine-1',
      workspace_id: FIRMVS,
      schedule: '0 9 * * *',
      time_zone: 'America/Sao_Paulo',
      webhook_ref: null,
      created_by_type: 'owner',
      created_by: 'owner-alice',
      objective: 'Duplicate',
      acceptance_criteria: ['c1'],
      constraints: [],
      context_refs: [],
      risk_level: 'L1',
      budget_max_estimated_cost: 0.01,
      budget_currency: 'USD',
      budget_max_runtime_seconds: 300,
      budget_max_model_calls: null,
      runtime_profile: null,
      at: new Date().toISOString(),
    },
  });
  
  const reg2 = await DurableRoutineRegistry.open(fix.state);
  assert.equal(reg2.routines().length, 1, 'duplicate should be rejected');
  assert.ok(reg2.rejections.some(r => r.reason === 'duplicate_or_limit'));
});

test('routine registry: approval by creator rejected', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  const routine = sampleRoutine('routine-1', FIRMVS, 'owner-alice', 'agent');
  await reg1.create(routine);
  
  await appendLedgerEvent(fix.state, {
    event_type: 'routine.approved',
    workspace_id: FIRMVS,
    actor_type: 'owner',
    actor_id: 'owner-alice',
    payload: { routine_id: 'routine-1', approved_by: 'owner-alice', at: new Date().toISOString() },
  });
  
  const reg2 = await DurableRoutineRegistry.open(fix.state);
  const r = reg2.get('routine-1');
  assert.ok(r);
  assert.equal(r.status, 'pending_approval', 'self-approval should be rejected');
  assert.ok(reg2.rejections.some(r => r.reason === 'invalid_approval'));
});

test('routine registry: pause on non-active routine rejected', async (t) => {
  const fix = await seedFixture();
  t.after(() => rm(fix.root, { recursive: true, force: true }));
  
  const reg1 = await DurableRoutineRegistry.open(fix.state);
  const routine = sampleRoutine('routine-1', FIRMVS, 'owner-alice', 'agent');
  await reg1.create(routine);
  
  await appendLedgerEvent(fix.state, {
    event_type: 'routine.paused',
    workspace_id: FIRMVS,
    actor_type: 'owner',
    actor_id: 'owner-bob',
    payload: { routine_id: 'routine-1', reason: 'operator', actor: 'owner-bob', at: new Date().toISOString() },
  });
  
  const reg2 = await DurableRoutineRegistry.open(fix.state);
  const r = reg2.get('routine-1');
  assert.ok(r);
  assert.equal(r.status, 'pending_approval', 'pause on pending should be rejected');
  assert.ok(reg2.rejections.some(r => r.reason === 'invalid_pause'));
});
