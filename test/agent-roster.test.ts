import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableAgentRoster, type AgentProfile } from '../src/agent-roster.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

const OWNER = { type: 'owner', id: 'owner-user' } as const;

export function agent(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    agent_id: 'ceo', role: 'ceo', sponsor_id: 'owner-user', domain: 'tenant', workspace_id: 'gubern',
    department_id: 'board', reports_to: null, max_risk_level: 'L3', max_task_cost: 10, currency: 'USD',
    max_turns: 60, persona: 'Direto e objetivo.', ...overrides,
  };
}

async function withState(fn: (state: string) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-agent-roster-'));
  try { await fn(state); } finally { await rm(state, { recursive: true, force: true }); }
}

test('the sponsor registers a CEO, managers and specialists down the hierarchy', () => withState(async (state) => {
  const roster = await DurableAgentRoster.open(state);
  await roster.register(agent(), OWNER);
  await roster.register(agent({ agent_id: 'eng-manager', role: 'manager', department_id: 'engineering', reports_to: 'ceo', max_risk_level: 'L2', max_task_cost: 5 }), OWNER);
  await roster.register(agent({ agent_id: 'backend', role: 'specialist', department_id: 'engineering', reports_to: 'eng-manager', max_risk_level: 'L1', max_task_cost: 2 }), OWNER);
  const fresh = await DurableAgentRoster.open(state);
  assert.equal(fresh.active('backend')?.reports_to, 'eng-manager');
  assert.deepEqual(fresh.rejections, []);
}));

test('agents cannot register or retire anyone, and only the sponsor acts', () => withState(async (state) => {
  const roster = await DurableAgentRoster.open(state);
  await roster.register(agent(), OWNER);
  await assert.rejects(roster.register(agent({ agent_id: 'shadow', role: 'manager', department_id: 'x', reports_to: 'ceo' }), { type: 'agent', id: 'ceo' }), /not_sponsor/);
  await assert.rejects(roster.register(agent({ agent_id: 'other', role: 'manager', department_id: 'x', reports_to: 'ceo' }), { type: 'owner', id: 'someone-else' }), /not_sponsor/);
  await assert.rejects(roster.retire('ceo', { type: 'agent', id: 'ceo' }), /not_sponsor/);
  // Um agente forja o evento direto no ledger: o replay recusa.
  await appendLedgerEvent(state, {
    event_type: 'agent.registered', workspace_id: 'gubern', actor_type: 'agent', actor_id: 'ceo',
    payload: { agent_id: 'forged', role: 'manager', sponsor_id: 'owner-user', domain: 'tenant', workspace_id: 'gubern', department_id: 'x',
      reports_to: 'ceo', max_risk_level: 'L3', max_task_cost: 10, currency: 'USD', max_turns: 60, persona: '' },
  });
  const fresh = await DurableAgentRoster.open(state);
  assert.equal(fresh.active('forged'), null);
  assert.deepEqual(fresh.rejections.map((r) => r.reason), ['not_sponsor']);
}));

test('hierarchy and ceilings are enforced', () => withState(async (state) => {
  const roster = await DurableAgentRoster.open(state);
  await roster.register(agent(), OWNER);
  await assert.rejects(roster.register(agent({ agent_id: 'ceo-2' }), OWNER), /ceo_exists/);
  await roster.register(agent({ agent_id: 'ceo-product', domain: 'product_master' }), OWNER);
  await assert.rejects(roster.register(agent({ agent_id: 'm1', role: 'manager', department_id: 'eng', reports_to: 'ceo-product' }), OWNER), /invalid_manager/, 'cross-domain boss');
  await assert.rejects(roster.register(agent({ agent_id: 'm1', role: 'manager', department_id: 'eng', reports_to: 'ceo', max_risk_level: 'L4' }), OWNER), /risk_above_manager/);
  await assert.rejects(roster.register(agent({ agent_id: 'm1', role: 'manager', department_id: 'eng', reports_to: 'ceo', max_task_cost: 11 }), OWNER), /budget_above_manager/);
  await roster.register(agent({ agent_id: 'm1', role: 'manager', department_id: 'eng', reports_to: 'ceo' }), OWNER);
  await assert.rejects(roster.register(agent({ agent_id: 's1', role: 'specialist', department_id: 'sales', reports_to: 'm1' }), OWNER), /invalid_manager/, 'other department');
  await assert.rejects(roster.register(agent({ agent_id: 's1', role: 'specialist', department_id: 'eng', reports_to: 'ceo' }), OWNER), /invalid_manager/, 'specialist under CEO');
  await assert.rejects(roster.register(agent({ agent_id: 'x', persona: 'a'.repeat(1001) }), OWNER), /Persona/);
  await assert.rejects(roster.register(agent({ agent_id: 'x2', max_turns: 101 }), OWNER), /turnos/);
  await assert.rejects(roster.retire('ceo', OWNER), /has_reports/);
  await roster.retire('m1', OWNER);
  await assert.rejects(roster.register(agent({ agent_id: 'm1', role: 'manager', department_id: 'eng', reports_to: 'ceo' }), OWNER), /duplicate_id/, 'ids are never reused');
}));
