import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableRoutineRegistry, routineTaskId, webhookRunKey, type RoutineDefinition } from '../src/routine-registry.js';
import { RoutineEngine, dueSlot, createRoutineTask } from '../src/routine-engine.js';
import { routineRunKey } from '../src/routine-guards.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import { readEventLedger } from '../src/event-ledger.js';

// C6-08 (GUB-017): idempotência do motor sob tick duplo/concorrente, relógio voltando,
// queda no meio do disparo e tarefa aberta corrompida — nenhum disparo duplicado nem perdido
// em silêncio. A cobertura nominal (disparo único, concorrência entre processos, crash
// tarefa→evento, overlap/timeout, catch-up, pausa) vive em test/routine-engine.test.ts.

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
  const state = await mkdtemp(join(tmpdir(), 'gubern-routine-engine-chaos-'));
  let current = at('2026-12-16T10:00:00.000Z');
  const clock = { now: () => current, set: (d: Date) => { current = d; } };
  try { await fn(state, clock); }
  finally { await rm(state, { recursive: true, force: true }); }
}

async function countEvents(state: string, type: string): Promise<number> {
  return (await readEventLedger(state)).filter((r) => r.event.event_type === type).length;
}

async function taskFile(state: string, taskId: string): Promise<string> {
  return join(state, 'plans', taskId + '.json');
}

async function corruptTaskFile(state: string, taskId: string, content: string): Promise<void> {
  await writeFile(await taskFile(state, taskId), content, { mode: 0o600 });
  await chmod(await taskFile(state, taskId), 0o600);
}

async function assertStableRejection(fn: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await fn();
  } catch (error) {
    assert.ok(error instanceof Error, 'falha deve ser Error');
    assert.notEqual((error as Error).constructor.name, 'TypeError', 'nunca TypeError cru');
    assert.notEqual((error as Error).constructor.name, 'RangeError', 'nunca RangeError cru');
    assert.match((error as Error).message, pattern);
    return;
  }
  assert.fail(`esperava rejeição estável ${pattern}`);
}

test('superfície direta: entradas impossíveis falham fechadas e estáveis, sem criar tarefa', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition());
  const engine = new RoutineEngine(registry);
  const routine = registry.get('daily-brief')!;

  await assertStableRejection(() => engine.tick(null as unknown as Date), /Instante inválido/);
  await assertStableRejection(() => engine.tick('2026-12-16T12:01:00.000Z' as unknown as Date), /Instante inválido/);
  await assertStableRejection(
    () => engine.tick({ getTime: () => Date.parse('2026-12-16T12:01:00.000Z') } as unknown as Date),
    /Instante inválido/,
  );
  await assertStableRejection(() => engine.tick(new Date(Number.NaN)), /Instante inválido/);

  assert.throws(() => dueSlot(null as unknown as typeof routine, 0), /Rotina inválida/);
  assert.throws(() => dueSlot(routine, Number.NaN), /Instante inválido/);
  assert.throws(() => dueSlot(routine, Number.POSITIVE_INFINITY), /Instante inválido/);
  assert.throws(() => dueSlot(routine, 'agora' as unknown as number), /Instante inválido/);
  assert.throws(
    () => dueSlot({ ...routine, active_since_ms: 'cedo' } as unknown as typeof routine, Date.parse('2026-12-16T12:01:00.000Z')),
    /Rotina inválida/,
  );
  assert.throws(
    () => dueSlot({ ...routine, definition: { ...routine.definition, time_zone: '' } }, Date.parse('2026-12-16T12:01:00.000Z')),
    /Rotina inválida/,
  );

  const runKey = routineRunKey('daily-brief', Date.parse('2026-12-16T12:00:00.000Z'));
  await assertStableRejection(() => createRoutineTask(state, null as unknown as typeof routine, runKey, 0), /Rotina inválida/);
  await assertStableRejection(() => createRoutineTask(state, routine, 42 as unknown as string, 0), /Run key inválida/);
  await assertStableRejection(() => createRoutineTask(state, routine, runKey, Number.NaN), /Instante inválido/);
  await assertStableRejection(() => createRoutineTask('', routine, runKey, 0), /Diretório de estado inválido/);

  assert.equal(await countEvents(state, 'routine.fired'), 0, 'nenhum disparo das sondas impossíveis');
}));

test('tick duplo concorrente na mesma instância: um disparo, um único relatório com fired', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition());
  const engine = new RoutineEngine(registry);
  const reports = await Promise.all([
    engine.tick(at('2026-12-16T12:01:00.000Z')),
    engine.tick(at('2026-12-16T12:01:00.000Z')),
    engine.tick(at('2026-12-16T12:01:00.000Z')),
    engine.tick(at('2026-12-16T12:02:00.000Z')),
  ]);
  assert.deepEqual(reports.map((r) => r.fired.length), [1, 0, 0, 0]);
  assert.equal(await countEvents(state, 'routine.fired'), 1);
  const taskId = reports[0]!.fired[0]!.task_id;
  assert.equal((await getTaskPlan(state, taskId)).status, 'queued');
}));

test('relógio voltando: slot já disparado/pulado não redispara ao recuar e avançar de novo', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition({ routine_id: 'every-ten', schedule: '*/10 * * * *' }));
  const engine = new RoutineEngine(registry);

  assert.equal((await engine.tick(at('2026-12-16T12:00:30.000Z'))).fired.length, 1);
  assert.equal((await engine.tick(at('2026-12-16T12:10:30.000Z'))).skipped.length, 1, 'slot 12:10 pulado por overlap');

  for (const back of ['2026-12-16T11:00:00.000Z', '2026-12-16T12:00:30.000Z', '2026-12-16T12:10:45.000Z', '2026-12-16T12:05:00.000Z']) {
    const report = await engine.tick(at(back));
    assert.equal(report.fired.length, 0, `nada dispara com o relógio em ${back}`);
    assert.equal(report.skipped.length, 0, `slot já tratado não é pulado de novo em ${back}`);
  }
  assert.equal(await countEvents(state, 'routine.fired'), 1);
  assert.equal(await countEvents(state, 'routine.skipped'), 1);

  // O relógio "volta" para antes da criação e depois avança: também não dispara retroativamente.
  assert.equal((await engine.tick(at('2026-12-16T09:00:00.000Z'))).fired.length, 0);
  assert.equal((await engine.tick(at('2026-12-16T12:31:00.000Z'))).fired.length, 1, 'após o timeout de 30 min da execução aberta, o slot 12:30 dispara normalmente');
  assert.equal(await countEvents(state, 'routine.fired'), 2);
}));

test('bordas de tolerância: instante exato do slot, slot+5min exato na diária, folga perdida na frequente', async () => {
  // Diária: exatamente no slot dispara; 1 ms antes, não.
  await withState(async (state, clock) => {
    const engine = new RoutineEngine(await DurableRoutineRegistry.open(state, { now: clock.now }));
    await (await DurableRoutineRegistry.open(state, { now: clock.now })).create(definition());
    assert.equal((await engine.tick(at('2026-12-16T11:59:59.999Z'))).fired.length, 0);
    const exact = await engine.tick(at('2026-12-16T12:00:00.000Z'));
    assert.deepEqual(exact.fired.map((f) => f.scheduled_at), ['2026-12-16T12:00:00.000Z']);
  });
  // Diária: slot + 5:00 exato (fronteira da tolerância) dispara via recuperação limitada.
  await withState(async (state, clock) => {
    const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
    await registry.create(definition());
    const engine = new RoutineEngine(registry);
    const report = await engine.tick(at('2026-12-16T12:05:00.000Z'));
    assert.deepEqual(report.fired.map((f) => f.scheduled_at), ['2026-12-16T12:00:00.000Z']);
  });
  // Frequente (*/10): slot + 5:00..9:59 não dispara — a recuperação exige 30 min até o próximo;
  // o slot seguinte no instante exato dispara. Determinístico: nada no meio, sem rajada.
  await withState(async (state, clock) => {
    const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
    await registry.create(definition({ routine_id: 'every-ten', schedule: '*/10 * * * *' }));
    const engine = new RoutineEngine(registry);
    assert.equal((await engine.tick(at('2026-12-16T12:05:00.000Z'))).fired.length, 0, 'slot 12:00 perdido pela folga mínima de recuperação');
    assert.equal((await engine.tick(at('2026-12-16T12:09:59.999Z'))).fired.length, 0);
    const next = await engine.tick(at('2026-12-16T12:10:00.000Z'));
    assert.deepEqual(next.fired.map((f) => f.scheduled_at), ['2026-12-16T12:10:00.000Z']);
    assert.equal(await countEvents(state, 'routine.fired'), 1, 'o slot perdido nunca é recuperado depois');
  });
});

test('tarefa aberta corrompida ou com status desconhecido conta como falha e destrava a rotina', async () => {
  for (const spoil of ['corrupt-json', 'unknown-status'] as const) {
    await withState(async (state, clock) => {
      const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
      await registry.create(definition({ routine_id: 'hourly', schedule: '0 * * * *' }));
      const engine = new RoutineEngine(registry);
      const fired = (await engine.tick(at('2026-12-16T12:00:30.000Z'))).fired[0]!;
      if (spoil === 'corrupt-json') {
        await corruptTaskFile(state, fired.task_id, '{não é json');
      } else {
        const plan = JSON.parse(await readFile(await taskFile(state, fired.task_id), 'utf8')) as Record<string, unknown>;
        plan.status = 'weird-status';
        await corruptTaskFile(state, fired.task_id, JSON.stringify(plan, null, 2) + '\n');
      }
      const recovered = await engine.tick(at('2026-12-16T12:05:00.000Z'));
      assert.deepEqual(recovered.finished.map((f) => f.outcome), ['failed'], `${spoil}: execução ilegível vira falha registrada`);
      const nextSlot = await engine.tick(at('2026-12-16T13:00:30.000Z'));
      assert.equal(nextSlot.fired.length, 1, `${spoil}: o slot seguinte dispara (rotina não trava)`);
      assert.equal(await countEvents(state, 'routine.fired'), 2);
    });
  }
});

test('tarefa agendada apagada após o disparo conta como falha sem folga; webhook corrompido respeita a folga', async () => {
  await withState(async (state, clock) => {
    const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
    await registry.create(definition({ routine_id: 'hourly', schedule: '0 * * * *' }));
    const engine = new RoutineEngine(registry);
    const fired = (await engine.tick(at('2026-12-16T12:00:30.000Z'))).fired[0]!;
    await rm(await taskFile(state, fired.task_id));
    const report = await engine.tick(at('2026-12-16T12:01:00.000Z'));
    assert.deepEqual(report.finished.map((f) => f.outcome), ['failed'], 'agendada sem arquivo é falha imediata, como hoje');
  });

  await withState(async (state, clock) => {
    const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
    await registry.create(definition({
      routine_id: 'deploy-check', schedule: null, webhook_secret_ref: 'routines/deploy-check',
    }));
    const signedAt = Date.parse('2026-12-16T12:00:00.000Z');
    const { run } = await registry.recordTriggered('deploy-check', 'nonce-0000000000000009', signedAt, 'f'.repeat(64));
    assert.equal(run.run_key, webhookRunKey('deploy-check', 'nonce-0000000000000009'));
    await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
    await corruptTaskFile(state, run.task_id, '{corrompido');
    const engine = new RoutineEngine(registry);
    const withinGrace = await engine.tick(at('2026-12-16T12:05:00.000Z'));
    assert.deepEqual(withinGrace.finished, [], 'webhook dentro da folga de 10 min continua aguardando a tarefa');
    const afterGrace = await engine.tick(at('2026-12-16T12:11:00.000Z'));
    assert.deepEqual(afterGrace.finished.map((f) => f.outcome), ['failed'], 'webhook ilegível após a folga vira falha, sem travar a rotina');
  });
});

test('queda no meio do tick: rotina já disparada não duplica; colisão alheia falha fechada e é retomada no próximo tick', () => withState(async (state, clock) => {
  const registry = await DurableRoutineRegistry.open(state, { now: clock.now });
  await registry.create(definition({ routine_id: 'first-routine' }));
  await registry.create(definition({ routine_id: 'second-routine' }));
  const engine = new RoutineEngine(registry);

  // Tarefa alheia válida (outro workspace/actor) ocupando o ID determinístico da segunda rotina.
  const collisionId = routineTaskId(routineRunKey('second-routine', Date.parse('2026-12-16T12:00:00.000Z')));
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const foreign = {
    task_id: collisionId, workspace_id: 'other-ws', status: 'queued', dependencies: [],
    objective: 'plano alheio', context_refs: [], constraints: [], acceptance_criteria: ['nada'],
    risk_level: 'L1', budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 60 },
    created_at: '2026-12-16T12:00:00.000Z', requested_by: 'other:actor',
  };
  await writeFile(await taskFile(state, collisionId), JSON.stringify(foreign, null, 2) + '\n', { mode: 0o600 });
  const foreignBytes = await readFile(await taskFile(state, collisionId), 'utf8');

  await assertStableRejection(() => engine.tick(at('2026-12-16T12:01:00.000Z')), /Plano já existe|inválido/);
  assert.equal(await countEvents(state, 'routine.fired'), 1, 'a primeira rotina já gravou o disparo antes da queda');
  assert.equal(await readFile(await taskFile(state, collisionId), 'utf8'), foreignBytes, 'a tarefa alheia não foi sobrescrita');

  await rm(await taskFile(state, collisionId));
  const retried = await engine.tick(at('2026-12-16T12:02:00.000Z'));
  assert.deepEqual(retried.fired.map((f) => f.routine_id), ['second-routine'], 'só a rotina interrompida dispara na retomada');
  assert.equal(await countEvents(state, 'routine.fired'), 2, 'nenhum disparo duplicado na retomada');
  assert.equal((await getTaskPlan(state, collisionId)).workspace_id, 'gubern');
}));
