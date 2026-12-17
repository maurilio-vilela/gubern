import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableAgentRoster, riskRank, validateAgentProfile, type AgentProfile } from '../src/agent-roster.js';
import { AgentAssignments, ceilingRejection, responsibleAgent } from '../src/agent-assignment.js';
import { readEventLedger } from '../src/event-ledger.js';
import { DurableRoutineRegistry } from '../src/routine-registry.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import { profile, project } from './fixtures/agent-project.js';

// C7-14 (GUB-017): superfície direta de agent-roster/agent-assignment além da nominal, do persistido
// (agent-state-chaos, delegation-assignment-chaos) e da CLI. Entradas estruturalmente impossíveis
// viram erro estável PT (nunca TypeError cru nem coerção que aliasa identidade legítima), e as
// leituras devolvem snapshots destacados — mutar o retorno nunca escala teto nem aposenta o agente.

const OWNER = { type: 'owner', id: 'owner-user' } as const;

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-c7-14-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function stablePt(error: unknown): boolean {
  return error instanceof Error && !(error instanceof TypeError) && !/Cannot read properties|path.*argument/i.test(error.message);
}

function mutate(obj: unknown, fn: (o: Record<string, unknown>) => void): void {
  try { fn(obj as Record<string, unknown>); } catch { /* snapshot congelado: a escrita lança em strict mode */ }
}

test('validateAgentProfile: impossíveis e coerções viram erro estável PT, nunca TypeError', () => {
  const ok = profile();
  validateAgentProfile(ok);
  for (const bad of [null, undefined, 42, 'ceo', [], ['ceo']]) {
    assert.throws(() => validateAgentProfile(bad as unknown as AgentProfile), stablePt, String(bad));
  }
  // String() aceitaria ['USD'] como 'USD': a identidade da moeda não pode aliasar por coerção.
  for (const currency of [['USD'], { toString: () => 'USD' }, 123, null]) {
    assert.throws(() => validateAgentProfile(profile({ currency: currency as never })), /Moeda inválida/, String(currency));
  }
  for (const [patch, re] of [
    [{ max_task_cost: '10' }, /Teto de custo/],
    [{ max_risk_level: ['L2'] }, /Nível de risco/],
    [{ role: ['ceo'] }, /Papel inválido/],
    [{ persona: 42 }, /Persona/],
    [{ reports_to: 0 }, /Hierarquia/],
  ] as const) {
    assert.throws(() => validateAgentProfile(profile(patch as never)), re);
  }
});

test('riskRank: não-string não é ecoado nem coagido; níveis válidos seguem ranqueados', () => {
  assert.deepEqual(['L0', 'L1', 'L2', 'L3', 'L4'].map((l) => riskRank(l)), [0, 1, 2, 3, 4]);
  for (const bad of [null, undefined, [], ['L2'], {}, 2, true]) {
    assert.throws(() => riskRank(bad as never),
      (e: unknown) => stablePt(e) && (e as Error).message === 'Nível de risco inválido.', String(bad));
  }
  assert.throws(() => riskRank('l2'), /Nível de risco inválido/, 'caixa não aliasa nível legítimo');
});

test('register/retire: ator impossível recusa estável antes de escrever qualquer coisa', async (t) => {
  const state = await stateDir(t);
  const roster = await DurableAgentRoster.open(state);
  for (const actor of [null, undefined, 'owner-user', 42, []]) {
    await assert.rejects(roster.register(profile(), actor as never), stablePt, String(actor));
    await assert.rejects(roster.retire('ceo', actor as never), stablePt, String(actor));
  }
  await assert.rejects(roster.register(null as never, OWNER), stablePt);
  assert.equal(roster.all().length, 0, 'nenhum registro fantasma');
  assert.equal((await readEventLedger(state)).length, 0, 'ledger intocado pelas recusas');
  await roster.register(profile(), OWNER);
  assert.equal(roster.active('ceo')?.agent_id, 'ceo', 'caminho válido intacto');
});

test('leituras devolvem snapshots destacados: mutar o retorno não escala teto, patrocinador nem status', async (t) => {
  const state = await stateDir(t);
  const roster = await DurableAgentRoster.open(state);
  await roster.register(profile(), OWNER);

  const got = roster.get('ceo')!;
  assert.ok(Object.isFrozen(got) && Object.isFrozen(got.profile), 'get devolve snapshot congelado');
  mutate(got.profile, (p) => { p.max_risk_level = 'L4'; p.sponsor_id = 'evil'; p.max_task_cost = 1e9; });
  mutate(got, (s) => { s.status = 'retired'; });
  const act = roster.active('ceo')!;
  mutate(act, (p) => { p.max_risk_level = 'L4'; });
  mutate(roster.all()[0], (s) => { s.status = 'retired'; });

  const fresh = roster.active('ceo')!;
  assert.equal(fresh.max_risk_level, 'L2', 'teto de risco não escalou pela mutação do retorno');
  assert.equal(fresh.sponsor_id, 'owner-user');
  assert.equal(fresh.max_task_cost, 10);
  assert.equal(roster.get('ceo')!.status, 'active', 'status não aposentou pela mutação do retorno');
});

test('ingest/open/detached: registros e diretórios impossíveis viram erro estável PT sem avançar o cursor', async (t) => {
  const state = await stateDir(t);
  const roster = await DurableAgentRoster.open(state);
  await roster.register(profile(), OWNER);
  for (const bad of [null, undefined, {}, { sequence: Number.NaN }, { sequence: 99 }, { sequence: 99, event: null }, { sequence: '99', event: { event_type: 'agent.registered' } }]) {
    assert.throws(() => DurableAgentRoster.detached(state).ingest(bad as never), stablePt, JSON.stringify(bad));
  }
  for (const badDir of [null, undefined, 123, [], '']) {
    await assert.rejects(DurableAgentRoster.open(badDir as never), stablePt, String(badDir));
    assert.throws(() => DurableAgentRoster.detached(badDir as never), stablePt, String(badDir));
    await assert.rejects(AgentAssignments.open(badDir as never), stablePt, String(badDir));
  }
  assert.equal(roster.active('ceo')?.agent_id, 'ceo', 'estado vivo intacto após as sondas');
});

test('registro concorrente idêntico: exatamente um agente e um evento, sem duplicar nem corromper', async (t) => {
  const state = await stateDir(t);
  const roster = await DurableAgentRoster.open(state);
  const results = await Promise.allSettled([roster.register(profile(), OWNER), roster.register(profile(), OWNER)]);
  assert.ok(results.every((r) => r.status === 'fulfilled'), 'criação idêntica concorrente é idempotente');
  assert.deepEqual(roster.all().map((a) => a.profile.agent_id), ['ceo']);
  const events = (await readEventLedger(state)).filter((r) => r.event.event_type === 'agent.registered');
  assert.equal(events.length, 1);
});

test('ceilingRejection: estruturas impossíveis falham fechado; custo não-finito nunca passa pelo teto', async (t) => {
  const state = await stateDir(t);
  const roster = await DurableAgentRoster.open(state);
  await roster.register(profile(), OWNER);
  const agent = roster.active('ceo')!;
  const base = { workspace_id: 'firmvs', risk_level: 'L1' as const, budget: { currency: 'USD', max_estimated_cost: 5, max_runtime_seconds: 600 } };
  assert.equal(ceilingRejection(base, agent), null);
  assert.throws(() => ceilingRejection(null as never, agent), stablePt);
  assert.throws(() => ceilingRejection(base, null as never), stablePt);
  assert.throws(() => ceilingRejection({ ...base, budget: null } as never, agent), stablePt);
  assert.throws(() => ceilingRejection({ ...base, budget: undefined } as never, agent), stablePt);
  for (const cost of [Number.NaN, Number.POSITIVE_INFINITY, '5', null, undefined]) {
    assert.equal(ceilingRejection({ ...base, budget: { currency: 'USD', max_estimated_cost: cost } } as never, agent),
      'budget_above_agent_ceiling', `custo ${String(cost)} não pode escorregar pelo teto`);
  }
  assert.throws(() => ceilingRejection({ ...base, risk_level: ['L1'] } as never, agent), /Nível de risco inválido/, 'risco não-string recusa estável, sem coerção');
});

test('assign: ids não-string recusam com a mensagem estável, sem coerção nem TypeError', async (t) => {
  const state = await stateDir(t);
  const roster = await DurableAgentRoster.open(state);
  await roster.register(profile({ workspace_id: 'ws-1' }), OWNER);
  const assignments = await AgentAssignments.open(state);
  const taskId = 'task_11111111-2222-3333-4444-555555555555';
  for (const [a, b, c] of [
    [[taskId], 'ceo', 'owner-user'],
    [taskId, ['ceo'], 'owner-user'],
    [taskId, 'ceo', ['owner-user']],
    [null, 'ceo', 'owner-user'],
    [taskId, null, 'owner-user'],
    [taskId, 'ceo', undefined],
  ] as const) {
    await assert.rejects(assignments.assign(a as never, b as never, c as never), /Atribuição inválida/, JSON.stringify([a, b, c]));
  }
  assert.equal(assignments.assigned([taskId] as never), null, 'consulta não-string não aliasa atribuição');
  assert.equal((await readEventLedger(state)).filter((r) => r.event.event_type === 'agent.task_assigned').length, 0);
});

test('responsibleAgent: plano impossível recusa estável; requested_by em array não vira dono de rotina por coerção', async (t) => {
  const { state, taskId } = await project(t);
  await (await DurableAgentRoster.open(state)).register(profile(), OWNER);
  const registry = await DurableRoutineRegistry.open(state, { now: () => new Date('2026-12-16T10:00:00.000Z') });
  await registry.create({
    routine_id: 'weekly-review', workspace_id: 'firmvs', schedule: '0 9 * * *', time_zone: 'UTC', webhook_secret_ref: null,
    created_by_type: 'agent', created_by: 'ceo',
    template: { objective: 'Revisão semanal', acceptance_criteria: ['resumo'], constraints: [], context_refs: [], risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 } },
  });
  await assert.rejects(responsibleAgent(state, null as never), stablePt);
  await assert.rejects(responsibleAgent(state, { task_id: 42 } as never), stablePt);

  const plan = await getTaskPlan(state, taskId);
  // String(['routine:weekly-review']) casaria o regex do dono da rotina: coerção não pode nomear responsável.
  const forged = { ...plan, requested_by: ['routine:weekly-review'] };
  assert.equal(await responsibleAgent(state, forged as never), null, 'array não aliasa a rotina do agente');
  const legit = { ...plan, requested_by: 'routine:weekly-review' };
  assert.equal((await responsibleAgent(state, legit))?.agent_id, 'ceo', 'caminho válido intacto');
});
