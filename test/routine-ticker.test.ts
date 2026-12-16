import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';
import { RoutineTicker, readRoutineTickerStatus } from '../src/routine-ticker.js';
import { runSupervisorLoop } from '../src/runtime-backoff-supervisor.js';
import { getTaskPlan } from '../src/task-scheduler.js';

const DEFINITION: RoutineDefinition = {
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
};

async function state(t: test.TestContext): Promise<{ dir: string; clock: { now: () => Date; set: (v: string) => void } }> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-routine-ticker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let current = new Date('2026-12-16T10:00:00.000Z');
  return { dir, clock: { now: () => current, set: (v) => { current = new Date(v); } } };
}

test('ticks fire due slots once and keep metadata-only counters', async (t) => {
  const { dir, clock } = await state(t);
  await (await DurableRoutineRegistry.open(dir, { now: clock.now })).create(DEFINITION);
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });

  clock.set('2026-12-16T11:59:00.000Z');
  assert.deepEqual((await ticker.tick())?.fired, [], 'before 09:00 local');
  clock.set('2026-12-16T12:01:00.000Z');
  const report = await ticker.tick();
  assert.equal(report?.fired.length, 1);
  const task = await getTaskPlan(dir, report!.fired[0]!.task_id);
  assert.equal(task.status, 'queued');
  clock.set('2026-12-16T12:02:00.000Z');
  assert.deepEqual((await ticker.tick())?.fired, [], 'same slot never fires twice');

  const status = await readRoutineTickerStatus(dir);
  assert.equal(status.tick_count, 3);
  assert.equal(status.fired, 1);
  assert.equal(status.failures, 0);
  assert.equal(status.last_tick_at, '2026-12-16T12:02:00.000Z');
  assert.deepEqual(Object.keys(status).sort(), ['failures', 'finished', 'fired', 'last_failure_at', 'last_tick_at', 'paused', 'skipped', 'tick_count']);
  assert.equal((await stat(join(dir, 'routine-ticker-status.json'))).mode & 0o777, 0o600);

  // Um novo processo (novo ticker) continua as contagens e não redispara.
  const restarted = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  assert.deepEqual((await restarted.tick())?.fired, []);
  assert.equal((await readRoutineTickerStatus(dir)).tick_count, 4);
});

test('a failing tick is counted, does not throw, and the next tick recovers from the ledger', async (t) => {
  const { dir, clock } = await state(t);
  await (await DurableRoutineRegistry.open(dir, { now: clock.now })).create(DEFINITION);
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  assert.ok(await ticker.tick());

  const events = join(dir, 'events');
  const ledger = join(events, (await readdir(events)).find((name) => name.endsWith('.ndjson'))!);
  const intact = await readFile(ledger, 'utf8');
  await appendFile(ledger, '{"not":"a valid record"}\n');
  clock.set('2026-12-16T12:01:00.000Z');
  assert.equal(await ticker.tick(), null, 'broken ledger: no fire, no throw');
  let status = await readRoutineTickerStatus(dir);
  assert.equal(status.failures, 1);
  assert.equal(status.last_failure_at, '2026-12-16T12:01:00.000Z');
  assert.equal(status.fired, 0);

  await writeFile(ledger, intact);
  clock.set('2026-12-16T12:02:00.000Z');
  assert.equal((await ticker.tick())?.fired.length, 1, 'recovered: the due slot still fires within the grace window');
  status = await readRoutineTickerStatus(dir);
  assert.equal(status.failures, 1);
  assert.equal(status.fired, 1);
});

test('a missing or tampered status file reads as zeros', async (t) => {
  const { dir } = await state(t);
  assert.equal((await readRoutineTickerStatus(dir)).tick_count, 0);
  await writeFile(join(dir, 'routine-ticker-status.json'), JSON.stringify({ tick_count: -1 }));
  assert.equal((await readRoutineTickerStatus(dir)).tick_count, 0);
  await writeFile(join(dir, 'routine-ticker-status.json'), '{oops');
  assert.equal((await readRoutineTickerStatus(dir)).last_tick_at, null);
});

test('the supervisor loop runs a routine tick after each backoff tick', async (t) => {
  const { dir, clock } = await state(t);
  await (await DurableRoutineRegistry.open(dir, { now: clock.now })).create(DEFINITION);
  clock.set('2026-12-16T12:01:00.000Z');
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  let ticks = 0;
  await runSupervisorLoop({
    stateDirectory: dir,
    intervalMs: 10,
    delegate: async () => { throw new Error('no backoff candidates expected'); },
    listRecords: async () => [],
    loadProfiles: async () => [],
    sleep: async () => undefined,
    shouldStop: () => ticks >= 2,
    onTick: async () => { await ticker.tick(); ticks += 1; },
  });
  const status = await readRoutineTickerStatus(dir);
  assert.equal(status.tick_count, 2);
  assert.equal(status.fired, 1);
});
