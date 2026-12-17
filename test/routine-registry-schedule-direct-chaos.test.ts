import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertTimeZone, nextRun, parseCron, runsBetween, wallClock } from '../src/routine-schedule.js';
import {
  DurableRoutineRegistry,
  routineTaskId,
  validateRoutineDefinition,
  webhookRunKey,
  webhookRunRejection,
  type RoutineDefinition,
  type RoutineState,
} from '../src/routine-registry.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

// C7-13 (GUB-017): superfície direta de routine-schedule + routine-registry. A camada persistida
// bem-tipada já é coberta por routine-registry-chaos (replay/hash) e a nominal de agenda por
// routine-schedule.test.ts; aqui só o vetor direto forjado: instantes/fusos/agendas impossíveis,
// coerção de identidade nas chaves, definição malformada, relógio mentiroso, mutação do estado
// devolvido, escritores que antes "sucederam" sem aplicar, replay cross-workspace e concorrência.

const WS = 'gubern';
const T0 = Date.parse('2026-12-16T10:00:00.000Z');
const MAX_DATE_MS = 8_640_000_000_000_000;

/** Erro estável em português: nunca TypeError/RangeError cru do runtime. */
const stableError = (error: unknown): boolean =>
  error instanceof Error && !(error instanceof TypeError) && !(error instanceof RangeError);

function definition(overrides: Partial<RoutineDefinition> = {}): RoutineDefinition {
  return {
    routine_id: 'daily-brief',
    workspace_id: WS,
    schedule: '0 9 * * *',
    time_zone: 'UTC',
    created_by_type: 'owner',
    created_by: 'owner-user',
    template: {
      objective: 'Resumo diário',
      acceptance_criteria: ['resumo publicado'],
      constraints: [],
      context_refs: [],
      risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 },
    },
    ...overrides,
  };
}

async function withState<T>(fn: (state: string) => Promise<T>): Promise<T> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-routine-direct-chaos-'));
  try { return await fn(state); }
  finally { await rm(state, { recursive: true, force: true }); }
}

async function countEvents(state: string, type: string): Promise<number> {
  return (await readEventLedger(state)).filter((r) => r.event.event_type === type).length;
}

const fixedClock = { now: () => new Date(T0) };

test('schedule direct: impossible instants, time zones, schedule shapes and limits fail closed with a stable error', () => {
  const valid = parseCron('30 9 * * *');
  assert.equal(wallClock(T0, 'UTC').hour, 10, 'valid path unchanged');
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e16, Number.MAX_SAFE_INTEGER, null, '2026-01-01', [], {}]) {
    assert.throws(() => wallClock(bad as never, 'UTC'), (e: unknown) => stableError(e) && /Instante inválido/.test((e as Error).message), `instant ${String(bad)}`);
  }
  for (const badZone of [null, 123, [], {}, Symbol('x'), 'BRT', 'America/Nowhere', '']) {
    assert.throws(() => assertTimeZone(badZone as never), (e: unknown) => stableError(e) && /Fuso horário/.test((e as Error).message), `zone ${String(badZone)}`);
    assert.throws(() => wallClock(T0, badZone as never), stableError);
  }
  assert.throws(() => assertTimeZone({ toString: () => 'UTC' } as never),
    (e: unknown) => e instanceof Error && (e as Error).message === 'Fuso horário inválido.',
    'a non-string zone is never echoed back through a coerced toString');
  assert.equal(parseCron('0 9 * * *'.padEnd(128, ' ')).expression, '0 9 * * *', '128 chars still parse');
  assert.throws(() => parseCron('0 9 * * *'.padEnd(129, ' ')), /Expressão cron inválida/);
  assert.throws(() => parseCron(['0 9 * * *'] as never), /Expressão cron inválida/);

  const forgedSchedules: unknown[] = [
    null, undefined, '0 9 * * *', {}, [],
    { minutes: [30], hours: new Set([9]), days_of_month: new Set([1]), months: new Set([1]), days_of_week: new Set([1]), dom_restricted: false, dow_restricted: false },
    { minutes: new Set(['30']), hours: new Set([9]), days_of_month: new Set([1]), months: new Set([1]), days_of_week: new Set([1]), dom_restricted: false, dow_restricted: false },
    { minutes: new Set<number>(), hours: new Set([9]), days_of_month: new Set([1]), months: new Set([1]), days_of_week: new Set([1]), dom_restricted: false, dow_restricted: false },
    { minutes: new Set([60]), hours: new Set([9]), days_of_month: new Set([1]), months: new Set([1]), days_of_week: new Set([1]), dom_restricted: false, dow_restricted: false },
    { minutes: new Set([30]), hours: new Set([9]), days_of_month: new Set([1]), months: new Set([1]), days_of_week: new Set([7]), dom_restricted: false, dow_restricted: false },
    { minutes: new Set([30]), hours: new Set([9]), days_of_month: new Set([1]), months: new Set([1]), days_of_week: new Set([1]), dom_restricted: 'yes', dow_restricted: false },
  ];
  for (const forged of forgedSchedules) {
    assert.throws(() => nextRun(forged as never, 'UTC', T0),
      (e: unknown) => stableError(e) && /Agenda inválida/.test((e as Error).message), 'forged schedule must not scan to null or leak TypeError');
  }
  assert.equal(nextRun(parseCron('* * * * *'), 'UTC', -1), 0, 'the minute after -1ms is the epoch, as before');
  assert.equal(nextRun(valid, 'UTC', MAX_DATE_MS), null, 'no representable candidate after the last Date instant: null, not RangeError');
  assert.throws(() => nextRun(valid, 'UTC', MAX_DATE_MS + 60_000), (e: unknown) => stableError(e) && /Instante inválido/.test((e as Error).message));

  assert.throws(() => runsBetween(valid, 'UTC', 0, Number.NaN), stableError);
  assert.throws(() => runsBetween(valid, 'UTC', 0, '9999999999999' as never), stableError);
  assert.throws(() => runsBetween(valid, 'UTC', null as never, T0), stableError);
  for (const badMax of [Number.NaN, -1, 2.5, '3', null, Number.POSITIVE_INFINITY]) {
    assert.throws(() => runsBetween(valid, 'UTC', 0, T0, badMax as never),
      (e: unknown) => stableError(e) && /Limite de disparos/.test((e as Error).message), `max ${String(badMax)}`);
  }
  assert.deepEqual(runsBetween(valid, 'UTC', 0, T0, 0), [], 'max 0 is an explicit empty answer');
  assert.equal(runsBetween(valid, 'UTC', 0, T0, 2).length, 2);
  assert.deepEqual(runsBetween(valid, 'UTC', T0, 0), [], 'from after to is empty, as before');
});

test('keys: routineTaskId and webhookRunKey require exact strings — no array/null coercion aliasing', () => {
  assert.equal(routineTaskId('routine-run-abcdef0123456789abcdef01'), 'task_abcdef01-2345-5789-8bcd-ef01abcdef01');
  for (const bad of [null, undefined, 123, ['routine-run-' + 'a'.repeat(24)], { toString: () => 'routine-run-' + 'a'.repeat(24) }]) {
    assert.throws(() => routineTaskId(bad as never), (e: unknown) => stableError(e) && /Run key inválida/.test((e as Error).message));
  }
  const key = webhookRunKey('routine-1', 'abcdefghijklmnop');
  assert.equal(key, webhookRunKey('routine-1', 'abcdefghijklmnop'), 'valid path unchanged');
  for (const [id, nonce] of [
    [['routine-1'], 'abcdefghijklmnop'], ['routine-1', ['abcdefghijklmnop']],
    [null, 'abcdefghijklmnop'], [123, 'abcdefghijklmnop'], ['routine-1', null],
  ] as const) {
    assert.throws(() => webhookRunKey(id as never, nonce as never),
      (e: unknown) => stableError(e) && /Rotina ou nonce inválido/.test((e as Error).message),
      'a coerced id/nonce must not hash to the legitimate key');
  }
});

test('validateRoutineDefinition: forged definition, template, lists, budget and clock fail closed', () => {
  assert.equal(validateRoutineDefinition(definition(), T0)?.expression, '0 9 * * *', 'valid path unchanged');
  const forged: Array<[string, () => unknown, RegExp]> = [
    ['null definition', () => validateRoutineDefinition(null as never, T0), /Definição de rotina inválida/],
    ['array definition', () => validateRoutineDefinition([] as never, T0), /Definição de rotina inválida/],
    ['null template', () => validateRoutineDefinition(definition({ template: null as never }), T0), /Definição de rotina inválida/],
    ['array template', () => validateRoutineDefinition(definition({ template: [] as never }), T0), /Definição de rotina inválida/],
    ['null budget', () => { const d = definition(); (d.template as { budget: unknown }).budget = null; return validateRoutineDefinition(d, T0); }, /Definição de rotina inválida/],
    ['string context_refs (used to spread into chars)', () => { const d = definition(); (d.template as { context_refs: unknown }).context_refs = 'docs/x'; return validateRoutineDefinition(d, T0); }, /Definição de rotina inválida/],
    ['null constraints', () => { const d = definition(); (d.template as { constraints: unknown }).constraints = null; return validateRoutineDefinition(d, T0); }, /Definição de rotina inválida/],
    ['sparse criteria', () => { const d = definition(); const list: string[] = []; list.length = 2; list[1] = 'x'; (d.template as { acceptance_criteria: unknown }).acceptance_criteria = list; return validateRoutineDefinition(d, T0); }, /Definição de rotina inválida/],
    ['array routine_id', () => validateRoutineDefinition(definition({ routine_id: ['routine-1'] as never }), T0), /Rotina ou criador inválido/],
    ['array created_by', () => validateRoutineDefinition(definition({ created_by: ['owner-user'] as never }), T0), /Rotina ou criador inválido/],
  ];
  for (const [label, fn, pattern] of forged) {
    assert.throws(fn, (e: unknown) => stableError(e) && pattern.test((e as Error).message), label);
  }
  for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY, '2026-01-01', [], {}, -1, 1e16]) {
    assert.throws(() => validateRoutineDefinition(definition(), badNow as never),
      (e: unknown) => stableError(e) && /Instante inválido/.test((e as Error).message), `nowMs ${String(badNow)}`);
  }
  assert.throws(() => validateRoutineDefinition(definition({ workspace_id: ['gubern'] as never }), T0), stableError);
  assert.throws(() => validateRoutineDefinition(
    definition({ created_by_type: 'agent', created_by: 'agent-1', schedule: '*/5 * * * *' }), T0), /intervalo/, 'agent minimum interval still enforced');
});

test('webhookRunRejection: forged routine state returns malformed instead of throwing or coercing', () => {
  const key = webhookRunKey('routine-1', 'abcdefghijklmnop');
  const base = (): RoutineState => ({
    definition: definition({ routine_id: 'routine-1', schedule: null, webhook_secret_ref: 'vault:hook' }),
    cron: null, status: 'active', pause_reason: null, active_since_ms: T0, last_handled_ms: null, resumed_at_ms: null,
    runs: [], skipped: new Set(),
  });
  assert.equal(webhookRunRejection(base(), key, 'abcdefghijklmnop', T0), null, 'valid path unchanged');
  assert.equal(webhookRunRejection(null as never, key, 'abcdefghijklmnop', T0), 'malformed');
  assert.equal(webhookRunRejection({ status: 'paused' } as never, key, 'abcdefghijklmnop', T0), 'inactive');
  const withRuns = (runs: unknown): RoutineState => ({ ...base(), runs } as unknown as RoutineState);
  assert.equal(webhookRunRejection({ ...base(), definition: null } as never, key, 'abcdefghijklmnop', T0), 'malformed');
  assert.equal(webhookRunRejection(withRuns(null), key, 'abcdefghijklmnop', T0), 'malformed');
  assert.equal(webhookRunRejection(withRuns([null]), key, 'abcdefghijklmnop', T0), 'malformed');
  const sparse: unknown[] = []; sparse.length = 1;
  assert.equal(webhookRunRejection(withRuns(sparse), key, 'abcdefghijklmnop', T0), 'malformed', 'a sparse runs list is malformed, not skipped');
  assert.equal(webhookRunRejection(withRuns([{ run_key: 'routine-run-' + 'f'.repeat(24), task_id: 't', scheduled_at_ms: T0, trigger: 'bogus', outcome: 'succeeded' }]), key, 'abcdefghijklmnop', T0), 'malformed');
  assert.equal(webhookRunRejection(withRuns([{ run_key: 'routine-run-' + 'f'.repeat(24), task_id: 't', scheduled_at_ms: T0, trigger: 'webhook', outcome: 'bogus' }]), key, 'abcdefghijklmnop', T0), 'malformed');
  assert.equal(webhookRunRejection(base(), key, ['abcdefghijklmnop'] as never, T0), 'malformed', 'array nonce does not alias the legitimate key');
  assert.equal(webhookRunRejection(base(), key, 'short', T0), 'malformed', 'short nonce is a reason, not a thrown error');
  assert.equal(webhookRunRejection(base(), key, 'abcdefghijklmnop', '2026-12-16' as never), 'malformed');
  assert.equal(webhookRunRejection(base(), key, 'abcdefghijklmnop', T0 + 0.5), 'malformed');
  assert.equal(webhookRunRejection(base(), 'routine-run-' + '0'.repeat(24), 'abcdefghijklmnop', T0), 'malformed');
  const replayed = withRuns([{ run_key: key, task_id: 't', scheduled_at_ms: T0, trigger: 'webhook', outcome: 'succeeded' }]);
  assert.equal(webhookRunRejection(replayed, key, 'abcdefghijklmnop', T0 + 60_000), 'replay');
  const busy = withRuns([{ run_key: 'routine-run-' + 'e'.repeat(24), task_id: 't', scheduled_at_ms: T0, trigger: 'webhook', outcome: null }]);
  assert.equal(webhookRunRejection(busy, key, 'abcdefghijklmnop', T0 + 60_000), 'busy');
  const agentBusy = {
    ...base(),
    definition: definition({ routine_id: 'routine-1', schedule: null, webhook_secret_ref: 'vault:hook', created_by_type: 'agent', created_by: 'agent-1' }),
    runs: [{ run_key: 'routine-run-' + 'd'.repeat(24), task_id: 't', scheduled_at_ms: T0, trigger: 'webhook', outcome: 'succeeded' as const }],
  } as unknown as RoutineState;
  assert.equal(webhookRunRejection(agentBusy, key, 'abcdefghijklmnop', T0 + 60_000), 'rate_limited');
});

test('open and clock: forged directory, options and lying clocks fail closed without leaking paths', async () => {
  await withState(async (state) => {
    await assert.rejects(DurableRoutineRegistry.open(null as never), (e: unknown) => stableError(e) && /Diretório de estado/.test((e as Error).message));
    await assert.rejects(DurableRoutineRegistry.open(''), /Diretório de estado/);
    await assert.rejects(DurableRoutineRegistry.open(state, null as never), /Opções de abertura/);
    await assert.rejects(DurableRoutineRegistry.open(state, [] as never), /Opções de abertura/);
    await assert.rejects(DurableRoutineRegistry.open(state, { now: 'x' as never }), /Relógio inválido/);

    const lyingClocks: Array<() => Date> = [
      () => '2026-01-01' as never,
      () => new Date(Number.NaN),
      () => { throw new Error('boom ' + state); },
    ];
    for (const now of lyingClocks) {
      const reg = await DurableRoutineRegistry.open(state, { now });
      await assert.rejects(reg.create(definition()),
        (e: unknown) => stableError(e) && /Relógio inválido/.test((e as Error).message) && !(e as Error).message.includes(state),
        'a lying clock never surfaces its own message or the state path');
    }
    assert.equal((await readEventLedger(state)).length, 0, 'nothing was written under a lying clock');

    const fileAsDir = join(state, 'not-a-directory');
    await writeFile(fileAsDir, 'x');
    await assert.rejects(DurableRoutineRegistry.open(fileAsDir),
      (e: unknown) => stableError(e) && !(e as Error).message.includes(state) && (e as { code?: string }).code === 'ENOTDIR',
      'raw ENOTDIR with an absolute path becomes a stable error preserving only the code');
  });
});

test('snapshots and actors: get/routines/create return detached copies; non-string actors are refused before any write', async () => {
  await withState(async (state) => {
    const reg = await DurableRoutineRegistry.open(state, fixedClock);
    const created = await reg.create(definition());
    const agentCreated = await reg.create(definition({
      routine_id: 'agent-routine', created_by_type: 'agent', created_by: 'agent-1', schedule: null, webhook_secret_ref: 'vault:hook',
    }));

    await assert.rejects(reg.approve('agent-routine', ['owner-bob'] as never), /Aprovador inválido/);
    await assert.rejects(reg.approve('agent-routine', { toString: () => 'owner-bob' } as never), /Aprovador inválido/);
    await assert.rejects(reg.pause('daily-brief', ['owner-bob'] as never), /Pausa inválida/);
    assert.equal(reg.get('agent-routine')?.status, 'pending_approval');
    assert.equal(reg.get('daily-brief')?.status, 'active');
    assert.equal(await countEvents(state, 'routine.approved'), 0, 'refused actors never reach the ledger');
    assert.equal(await countEvents(state, 'routine.paused'), 0);

    const snap = reg.get('daily-brief')! as unknown as {
      status: string;
      definition: { workspace_id: string; template: { context_refs: string[]; budget: { max_estimated_cost: number } } };
      runs: unknown[]; skipped: Set<string>; cron: { minutes: Set<number> };
    };
    snap.status = 'paused';
    snap.definition.workspace_id = 'evil';
    snap.definition.template.context_refs.push('injected');
    snap.definition.template.budget.max_estimated_cost = 999;
    snap.runs.push({ run_key: 'fake', task_id: 't', scheduled_at_ms: 0, trigger: 'schedule', outcome: null });
    snap.skipped.add('fake');
    snap.cron.minutes.clear();
    agentCreated.status = 'active';
    const fresh = reg.get('daily-brief')!;
    assert.equal(fresh.status, 'active', 'mutating a snapshot does not pause the live routine');
    assert.equal(fresh.definition.workspace_id, WS);
    assert.deepEqual([...fresh.definition.template.context_refs], []);
    assert.equal(fresh.definition.template.budget.max_estimated_cost, 1);
    assert.equal(fresh.runs.length, 0, 'a fabricated run in a snapshot does not make the routine busy');
    assert.equal(fresh.skipped.size, 0);
    assert.ok(fresh.cron!.minutes.has(0), 'mutating a snapshot cron set does not rewrite the live schedule');
    assert.equal(reg.get('agent-routine')?.status, 'pending_approval', 'the create() return value is detached too');
    assert.equal(reg.get(['daily-brief'] as never), null);
    assert.equal(created.definition.routine_id, 'daily-brief');
  });
});

test('recordFinished/recordSkipped/recordFailurePause: forged writes are refused before the ledger, valid writes apply once', async () => {
  await withState(async (state) => {
    const reg = await DurableRoutineRegistry.open(state, fixedClock);
    await reg.create(definition());
    const fired = await reg.recordFired('daily-brief', Date.parse('2026-12-17T09:00:00.000Z'));

    await assert.rejects(reg.recordFinished('daily-brief', fired.run_key, 'bogus' as never), /Desfecho de execução inválido/);
    await assert.rejects(reg.recordFinished('daily-brief', fired.run_key, ['succeeded'] as never), /Desfecho de execução inválido/);
    await assert.rejects(reg.recordFinished('daily-brief', 'bogus', 'succeeded'), /Execução inválida/);
    await assert.rejects(reg.recordFinished('daily-brief', 'routine-run-' + '0'.repeat(24), 'succeeded'), /desconhecida para o registro de fim/);
    await assert.rejects(reg.recordFinished('no-such-routine', fired.run_key, 'succeeded'), /Rotina desconhecida/);
    assert.equal(reg.get('daily-brief')?.runs[0]?.outcome, null, 'refused finishes do not apply');
    assert.equal(await countEvents(state, 'routine.run_finished'), 0, 'refused finishes never reach the ledger');

    await reg.recordFinished('daily-brief', fired.run_key, 'succeeded');
    assert.equal(reg.get('daily-brief')?.runs[0]?.outcome, 'succeeded');
    await reg.recordFinished('daily-brief', fired.run_key, 'failed');
    assert.equal(reg.get('daily-brief')?.runs[0]?.outcome, 'succeeded', 'first recorded finish wins, as documented');
    assert.equal(await countEvents(state, 'routine.run_finished'), 1);

    await assert.rejects(reg.recordSkipped('daily-brief', Date.parse('2026-12-18T09:00:00.000Z'), 'bogus' as never), /Salto inválido/);
    await assert.rejects(reg.recordSkipped('daily-brief', 9_000_000_000_000_000, 'overlap'), /chave de disparo/);
    assert.equal(await countEvents(state, 'routine.skipped'), 0);
    await reg.recordSkipped('daily-brief', Date.parse('2026-12-18T09:00:00.000Z'), 'overlap');
    assert.equal(await countEvents(state, 'routine.skipped'), 1);

    await assert.rejects(reg.recordFailurePause('no-such-routine', fired.run_key), /Rotina desconhecida/);
    await assert.rejects(reg.recordFailurePause('daily-brief', 'routine-run-' + '1'.repeat(24)), /desconhecida para a pausa por falhas/);
    assert.equal(await countEvents(state, 'routine.paused'), 0, 'a failure pause for an unknown run never reaches the ledger');
    await reg.recordFailurePause('daily-brief', fired.run_key);
    assert.equal(reg.get('daily-brief')?.status, 'paused');
    assert.equal(reg.get('daily-brief')?.pause_reason, 'failures');
  });
});

test('recordTriggered/recordFired: impossible instants and digests are refused before the ledger; the valid delivery applies once', async () => {
  await withState(async (state) => {
    const reg = await DurableRoutineRegistry.open(state, fixedClock);
    await reg.create(definition({
      routine_id: 'hook-routine', schedule: null, webhook_secret_ref: 'vault:hook',
    }));
    const digest = 'a'.repeat(64);
    const signed = Date.parse('2026-12-18T00:00:00.000Z');
    await assert.rejects(reg.recordTriggered('hook-routine', 'abcdefghijklmnop', '2026-12-18T00:00:00.000Z' as never, digest), /Instante da entrega/);
    await assert.rejects(reg.recordTriggered('hook-routine', 'abcdefghijklmnop', 9_000_000_000_000_000, digest), /Instante da entrega/);
    await assert.rejects(reg.recordTriggered('hook-routine', 'abcdefghijklmnop', signed, 'short'), /Resumo da entrega/);
    await assert.rejects(reg.recordTriggered('hook-routine', 'abcdefghijklmnop', signed, 123 as never), /Resumo da entrega/);
    await assert.rejects(reg.recordTriggered('hook-routine', ['abcdefghijklmnop'] as never, signed, digest), /Rotina ou nonce/);
    assert.equal(await countEvents(state, 'routine.triggered'), 0, 'refused deliveries never reach the ledger');

    const first = await reg.recordTriggered('hook-routine', 'abcdefghijklmnop', signed, digest);
    assert.equal(first.duplicate, false);
    assert.equal(first.run.trigger, 'webhook');
    const second = await reg.recordTriggered('hook-routine', 'abcdefghijklmnop', signed, digest);
    assert.equal(second.duplicate, true, 'the same delivery is the same run, by idempotency key');
    assert.equal(reg.get('hook-routine')?.runs.length, 1);

    await assert.rejects(reg.recordFired('hook-routine', 9_000_000_000_000_000),
      (e: unknown) => stableError(e) && /chave de disparo/.test((e as Error).message),
      'a minute-aligned instant beyond the Date range is a stable refusal, not RangeError');
  });
});

test('replay: cross-workspace events and payload-actor mismatch are rejected; the matching event applies', async () => {
  await withState(async (state) => {
    const reg = await DurableRoutineRegistry.open(state, fixedClock);
    await reg.create(definition());
    const at = new Date(T0).toISOString();
    const createdPayload = {
      routine_id: 'routine-xws', workspace_id: 'dialogix', schedule: '0 9 * * *', time_zone: 'UTC', webhook_ref: null,
      created_by_type: 'owner', created_by: 'owner-dave', objective: 'X', acceptance_criteria: ['c'], constraints: [],
      context_refs: [], risk_level: 'L1', budget_max_estimated_cost: 1, budget_currency: 'USD',
      budget_max_runtime_seconds: 60, budget_max_model_calls: null, runtime_profile: null, at,
    };
    await appendLedgerEvent(state, {
      event_type: 'routine.created', workspace_id: WS, actor_type: 'owner', actor_id: 'owner-dave', payload: createdPayload,
    });
    await appendLedgerEvent(state, {
      event_type: 'routine.paused', workspace_id: 'dialogix', actor_type: 'owner', actor_id: 'owner-user',
      payload: { routine_id: 'daily-brief', reason: 'operator', actor: 'owner-user', at },
    });
    await appendLedgerEvent(state, {
      event_type: 'routine.paused', workspace_id: WS, actor_type: 'owner', actor_id: 'owner-mallory',
      payload: { routine_id: 'daily-brief', reason: 'operator', actor: 'owner-user', at },
    });
    const replay = await DurableRoutineRegistry.open(state, fixedClock);
    assert.equal(replay.get('routine-xws'), null, 'a creation whose payload workspace differs from the event workspace creates nothing');
    assert.equal(replay.get('daily-brief')?.status, 'active', 'neither the cross-workspace pause nor the actor-mismatched pause applies');
    assert.ok(replay.rejections.some((r) => r.reason === 'workspace_mismatch'));
    assert.ok(replay.rejections.filter((r) => r.event_type === 'routine.paused').every((r) => r.reason === 'workspace_mismatch' || r.reason === 'invalid_pause'));

    await replay.pause('daily-brief', 'owner-user');
    assert.equal(replay.get('daily-brief')?.status, 'paused', 'control: the matching pause applies');
  });
});

test('concurrency: exactly one approval wins, identical creates stay one record, and a finish race records one outcome', async () => {
  await withState(async (state) => {
    const reg = await DurableRoutineRegistry.open(state, fixedClock);
    await reg.create(definition({
      routine_id: 'agent-routine', created_by_type: 'agent', created_by: 'agent-1', schedule: null, webhook_secret_ref: 'vault:hook',
    }));
    const approvals = await Promise.allSettled([
      reg.approve('agent-routine', 'owner-one'),
      reg.approve('agent-routine', 'owner-two'),
    ]);
    assert.equal(approvals.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one approver wins');
    const loser = approvals.find((r) => r.status === 'rejected');
    assert.ok(loser && loser.status === 'rejected' && stableError(loser.reason)
      && /recusada pelo replay/.test((loser.reason as Error).message));
    assert.equal(reg.get('agent-routine')?.status, 'active');
    assert.equal(reg.rejections.filter((r) => r.reason === 'invalid_approval').length, 1, 'the losing approval is a recorded replay rejection');

    const rival = definition({ routine_id: 'routine-race' });
    const creates = await Promise.allSettled([reg.create(rival), reg.create({ ...rival })]);
    assert.ok(creates.every((r) => r.status === 'fulfilled'), 'identical concurrent creates share the idempotency key');
    assert.equal((await readEventLedger(state)).filter((r) => r.event.payload.routine_id === 'routine-race').length, 1);

    await reg.create(definition());
    const fired = await reg.recordFired('daily-brief', Date.parse('2026-12-17T09:00:00.000Z'));
    const finishes = await Promise.allSettled([
      reg.recordFinished('daily-brief', fired.run_key, 'succeeded'),
      reg.recordFinished('daily-brief', fired.run_key, 'failed'),
    ]);
    assert.ok(finishes.every((r) => r.status === 'fulfilled'), 'the losing finish defers to the first recorded outcome');
    const finalOutcome = reg.get('daily-brief')?.runs[0]?.outcome;
    assert.ok(finalOutcome === 'succeeded' || finalOutcome === 'failed');
    const finishEvents = (await readEventLedger(state)).filter((r) => r.event.event_type === 'routine.run_finished');
    assert.equal(finishEvents.length, 1, 'exactly one finish is recorded');
    assert.equal(finishEvents[0]?.event.payload.outcome, finalOutcome);
  });
});
