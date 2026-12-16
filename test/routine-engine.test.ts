import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableRoutineRegistry, routineTaskId, type RoutineDefinition } from '../src/routine-registry.js';
import { RoutineEngine } from '../src/routine-engine.js';
import { routineRunKey } from '../src/routine-guards.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

const at = (value: string) => new Date(value);

function definition(overrides: Partial<RoutineDefinition> = {}): RoutineDefinition {
  return {
    routine_id: 'daily-brief',
    workspace_id: 'gubern',
    schedule: '0 9 * * *',
    time_zone: 'America/Sao_Paulo',
    created_by_type: 'owner',
    created_by: 'owner-user',
    template: {
      objective: 'Resumo diário do estado das tarefas',
      acceptance_criteria: ['resumo publicado no ledger'],
      constraints: ['somente leitura'],
      context_refs: [],
      risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 },
    },
    ...overrides,
  };
}

async function withState(fn: (state: string, clock: { now: () => Date; set: (d: Date) => void }) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-routine-engine-'));
  let current = at('2026-12-16T10:00:00.000Z');
  const clock = { now: () => current, set: (d: Date) => { current = d; } };
  try { await fn(state, clock); }
  finally { await rm(state, { recursive: true, force: true }); }
}

async function setTaskStatus(state: string, taskId: string, status: string) {
  const path = join(state, 'plans', taskId + '.json');
  const plan = JSON.parse(await readFile(path, 'utf8'));
  plan.status = status;
  await writeFile(path, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
  await chmod(path, 0o600);
}

test('an owner routine fires once per slot, in the tenant time zone, as a queued task', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition());
  const engine = new RoutineEngine(registry);

  assert.deepEqual((await engine.tick(at('2026-12-16T11:59:00.000Z'))).fired, [], 'before 09:00 local');
  const report = await engine.tick(at('2026-12-16T12:01:00.000Z'));
  assert.equal(report.fired.length, 1);
  assert.equal(report.fired[0]!.scheduled_at, '2026-12-16T12:00:00.000Z');
  const task = await getTaskPlan(state, report.fired[0]!.task_id);
  assert.equal(task.status, 'queued');
  assert.equal(task.requested_by, 'routine:daily-brief');
  assert.equal(task.risk_level, 'L1');
  assert.deepEqual((await engine.tick(at('2026-12-16T12:02:00.000Z'))).fired, [], 'same slot never fires twice');

  const other = new RoutineEngine(await DurableRoutineRegistry.open(state, { now: clock.now }));
  assert.deepEqual((await other.tick(at('2026-12-16T12:03:00.000Z'))).fired, [], 'nor from another process');
}));

test('concurrent engines on the same slot create one task and one fired event', () => withState(async (state, clock) => {
  await (await DurableRoutineRegistry.open(state, { now: clock.now })).create(definition());
  const a = new RoutineEngine(await DurableRoutineRegistry.open(state, { now: clock.now }));
  const b = new RoutineEngine(await DurableRoutineRegistry.open(state, { now: clock.now }));
  await Promise.all([a.tick(at('2026-12-16T12:01:00.000Z')), b.tick(at('2026-12-16T12:01:00.000Z'))]);
  const fired = (await readEventLedger(state)).filter((r) => r.event.event_type === 'routine.fired');
  assert.equal(fired.length, 1);
}));

test('a crash between task creation and the fired event is completed by the next tick', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition());
  const engine = new RoutineEngine(registry);
  await engine.tick(at('2026-12-16T12:01:00.000Z'));
  // Simula a perda do evento: um estado novo com a mesma tarefa já gravada.
  const fresh = await mkdtemp(join(tmpdir(), 'gubern-routine-crash-'));
  try {
    const freshRegistry = await DurableRoutineRegistry.open(fresh, { now: clock.now });
    await freshRegistry.create(definition());
    const taskId = routineTaskId(routineRunKey('daily-brief', Date.parse('2026-12-16T12:00:00.000Z')));
    const original = await readFile(join(state, 'plans', taskId + '.json'), 'utf8');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(fresh, 'plans'), { recursive: true, mode: 0o700 });
    await writeFile(join(fresh, 'plans', taskId + '.json'), original, { mode: 0o600 });
    const report = await new RoutineEngine(freshRegistry).tick(at('2026-12-16T12:02:00.000Z'));
    assert.equal(report.fired.length, 1, 'existing task of this routine is adopted, event completed');
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
}));

test('a slot that finds the previous run open is skipped; a stuck run times out', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition({ routine_id: 'every-ten', schedule: '*/10 * * * *' }));
  const engine = new RoutineEngine(registry);
  assert.equal((await engine.tick(at('2026-12-16T12:00:30.000Z'))).fired.length, 1);
  const skipped = await engine.tick(at('2026-12-16T12:10:30.000Z'));
  assert.equal(skipped.skipped.length, 1);
  assert.equal(skipped.fired.length, 0);
  assert.equal((await engine.tick(at('2026-12-16T12:11:00.000Z'))).skipped.length, 0, 'a skipped slot is handled once');
  const later = await engine.tick(at('2026-12-16T12:30:30.000Z'));
  assert.deepEqual(later.finished.map((f) => f.outcome), ['timed_out']);
  assert.equal(later.fired.length, 1);
}));

test('outcomes come from the task state; three failures pause; an operator resume restarts the count', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition({ routine_id: 'hourly', schedule: '0 * * * *' }));
  const engine = new RoutineEngine(registry);
  for (const hour of ['12', '13', '14']) {
    const fired = (await engine.tick(at(`2026-12-16T${hour}:00:30.000Z`))).fired[0]!;
    await setTaskStatus(state, fired.task_id, 'failed');
  }
  const report = await engine.tick(at('2026-12-16T14:30:00.000Z'));
  assert.deepEqual(report.paused, ['hourly']);
  assert.equal(registry.get('hourly')!.status, 'paused');
  assert.equal(registry.get('hourly')!.pause_reason, 'failures');
  assert.equal((await engine.tick(at('2026-12-16T15:00:30.000Z'))).fired.length, 0);

  clock.set(at('2026-12-16T15:10:00.000Z'));
  await registry.resume('hourly', 'owner-user');
  const resumed = await engine.tick(at('2026-12-16T16:00:30.000Z'));
  assert.equal(resumed.fired.length, 1, 'no backfill of the paused period; next slot fires');
  await setTaskStatus(state, resumed.fired[0]!.task_id, 'completed');
  assert.deepEqual((await engine.tick(at('2026-12-16T16:10:00.000Z'))).finished.map((f) => f.outcome), ['succeeded']);
  assert.equal(registry.get('hourly')!.status, 'active');
}));

test('after downtime only the latest missed slot runs, and only within 24 h', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition({ routine_id: 'hourly', schedule: '0 * * * *' }));
  const engine = new RoutineEngine(registry);
  const report = await engine.tick(at('2026-12-16T16:10:00.000Z'));
  assert.deepEqual(report.fired.map((f) => f.scheduled_at), ['2026-12-16T16:00:00.000Z']);
  assert.equal((await engine.tick(at('2026-12-16T16:20:00.000Z'))).fired.length, 0);
}));

test('agent routines start pending and only a different human activates them', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  const agentDef = definition({ routine_id: 'agent-digest', created_by_type: 'agent', created_by: 'ceo-agent' });
  await registry.create(agentDef);
  const engine = new RoutineEngine(registry);
  assert.equal((await engine.tick(at('2026-12-16T12:01:00.000Z'))).fired.length, 0, 'pending routines never fire');
  await assert.rejects(registry.approve('agent-digest', 'ceo-agent'), /Aprovador inválido/);
  clock.set(at('2026-12-16T12:30:00.000Z'));
  await registry.approve('agent-digest', 'owner-user');
  assert.equal((await engine.tick(at('2026-12-16T12:31:00.000Z'))).fired.length, 0, 'no backfill before approval');
  assert.equal((await engine.tick(at('2026-12-17T12:01:00.000Z'))).fired.length, 1);

  await assert.rejects(registry.create(definition({ routine_id: 'agent-spam', created_by_type: 'agent', created_by: 'ceo-agent', schedule: '*/5 * * * *' })), /intervalo/);
}));

test('invalid definitions never reach the ledger; forged engine events are rejected on replay', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await assert.rejects(registry.create(definition({ time_zone: 'BRT' })), /Fuso/);
  await assert.rejects(registry.create(definition({ schedule: '@daily' })), /Cron/);
  await assert.rejects(registry.create(definition({ workspace_id: 'Bad Workspace' })));
  assert.equal((await readEventLedger(state)).length, 0);

  await registry.create(definition());
  await assert.rejects(registry.create(definition()), /já existe/);
  // Agente tenta forjar um disparo fora da agenda e uma aprovação em nome de outro.
  await appendLedgerEvent(state, {
    event_type: 'routine.fired', workspace_id: 'gubern', actor_type: 'agent', actor_id: 'ceo-agent',
    payload: { routine_id: 'daily-brief', run_key: routineRunKey('daily-brief', Date.parse('2026-12-16T12:00:00.000Z')),
      task_id: routineTaskId(routineRunKey('daily-brief', Date.parse('2026-12-16T12:00:00.000Z'))), scheduled_at: '2026-12-16T12:00:00.000Z' },
  });
  await appendLedgerEvent(state, {
    event_type: 'routine.paused', workspace_id: 'gubern', actor_type: 'agent', actor_id: 'ceo-agent',
    payload: { routine_id: 'daily-brief', reason: 'operator', actor: 'owner-user', at: '2026-12-16T10:00:00.000Z' },
  });
  const replay = await DurableRoutineRegistry.open(state, { now: clock.now });
  assert.deepEqual(replay.rejections.map((r) => r.reason), ['invalid_slot', 'invalid_pause']);
  assert.equal(replay.get('daily-brief')!.status, 'active');
  assert.equal(replay.get('daily-brief')!.runs.length, 0);
}));
