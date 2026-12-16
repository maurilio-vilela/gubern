import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableAgentRoster, type AgentProfile } from '../src/agent-roster.js';
import { DelegationBook, delegatedTaskId, type DelegationRequest } from '../src/agent-delegation.js';
import { getTaskPlan, saveNewTaskPlan } from '../src/task-scheduler.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

const OWNER = { type: 'owner', id: 'owner-user' } as const;
const ROOT = 'task_11111111-1111-4111-8111-111111111111';

function agent(overrides: Partial<AgentProfile>): AgentProfile {
  return {
    agent_id: 'ceo', role: 'ceo', sponsor_id: 'owner-user', domain: 'tenant', workspace_id: 'gubern',
    department_id: 'board', reports_to: null, max_risk_level: 'L3', max_task_cost: 10, currency: 'USD',
    max_turns: 60, persona: '', ...overrides,
  };
}

function request(overrides: Partial<DelegationRequest> = {}): DelegationRequest {
  return {
    parent_task_id: ROOT, request_id: 'req-1', from_agent: 'ceo', to_agent: 'eng-manager',
    objective: 'Revisar o módulo de quotas', acceptance_criteria: ['relatório'], constraints: ['sem deploy'],
    context_refs: [], risk_level: 'L1', max_estimated_cost: 3, max_runtime_seconds: 600, ...overrides,
  };
}

async function withOrg(fn: (state: string, book: DelegationBook) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-delegation-'));
  try {
    const roster = await DurableAgentRoster.open(state);
    await roster.register(agent({}), OWNER);
    await roster.register(agent({ agent_id: 'eng-manager', role: 'manager', department_id: 'engineering', reports_to: 'ceo', max_risk_level: 'L2', max_task_cost: 5 }), OWNER);
    await roster.register(agent({ agent_id: 'ops-manager', role: 'manager', department_id: 'ops', reports_to: 'ceo', max_risk_level: 'L2', max_task_cost: 5 }), OWNER);
    await roster.register(agent({ agent_id: 'backend', role: 'specialist', department_id: 'engineering', reports_to: 'eng-manager', max_risk_level: 'L1', max_task_cost: 2 }), OWNER);
    await saveNewTaskPlan(state, {
      task_id: ROOT, workspace_id: 'gubern', status: 'running', dependencies: [], objective: 'Auditoria trimestral',
      context_refs: [], constraints: ['somente leitura'], acceptance_criteria: ['relatório final'], risk_level: 'L2',
      budget: { max_estimated_cost: 6, currency: 'USD', max_runtime_seconds: 3600 }, created_at: '2026-12-16T10:00:00.000Z',
      runtime_profile: 'claude-owner-subscription',
    });
    await fn(state, await DelegationBook.open(state));
  } finally {
    await rm(state, { recursive: true, force: true });
  }
}

test('CEO delegates a root task to a direct report; the child inherits constraints and profile', () => withOrg(async (state, book) => {
  const result = await book.delegate(request());
  assert.equal(result.status, 'delegated');
  const child = await getTaskPlan(state, (result as { child_task_id: string }).child_task_id);
  assert.equal(child.status, 'queued');
  assert.deepEqual(child.constraints, ['somente leitura', 'sem deploy']);
  assert.equal(child.runtime_profile, 'claude-owner-subscription');
  assert.equal(child.requested_by, 'agent:ceo');
  assert.equal(book.assignee(child.task_id), 'eng-manager');

  const again = await book.delegate(request());
  assert.deepEqual(again, { status: 'delegated', child_task_id: child.task_id, duplicate: true }, 'same request is idempotent');
  assert.deepEqual(await book.delegate(request({ max_estimated_cost: 2 })), { status: 'rejected', reason: 'request_conflict' });
}));

test('delegation only flows down to direct reports, and specialists cannot delegate', () => withOrg(async (_state, book) => {
  assert.deepEqual(await book.delegate(request({ to_agent: 'backend' })), { status: 'rejected', reason: 'not_direct_report' });
  assert.deepEqual(await book.delegate(request({ from_agent: 'eng-manager', to_agent: 'backend' })), { status: 'rejected', reason: 'not_task_owner' }, 'manager does not own the root');
  const mid = await book.delegate(request());
  const childId = (mid as { child_task_id: string }).child_task_id;
  assert.equal((await book.delegate(request({ parent_task_id: childId, request_id: 'r2', from_agent: 'eng-manager', to_agent: 'backend', max_estimated_cost: 1 }))).status, 'delegated');
  assert.deepEqual(await book.delegate(request({ parent_task_id: childId, request_id: 'r3', from_agent: 'ops-manager', to_agent: 'backend' })), { status: 'rejected', reason: 'not_direct_report' });
  const leaf = delegatedTaskId(childId, 'r2');
  assert.deepEqual(await book.delegate(request({ parent_task_id: leaf, request_id: 'r4', from_agent: 'backend', to_agent: 'eng-manager' })), { status: 'rejected', reason: 'specialist_cannot_delegate' });
  assert.deepEqual(await book.delegate(request({ request_id: 'to-ghost', to_agent: 'ghost' })), { status: 'rejected', reason: 'unknown_agent' });
}));

test('risk never rises and the parent budget is shared across children', () => withOrg(async (_state, book) => {
  assert.deepEqual(await book.delegate(request({ risk_level: 'L3' })), { status: 'rejected', reason: 'risk_above_parent' });
  assert.deepEqual(await book.delegate(request({ risk_level: 'L2', to_agent: 'eng-manager', request_id: 'ok-l2' })).then((r) => r.status), 'delegated');
  assert.deepEqual(await book.delegate(request({ request_id: 'too-big', max_estimated_cost: 5.5 })), { status: 'rejected', reason: 'above_assignee_budget' });
  assert.equal((await book.delegate(request({ request_id: 'second', to_agent: 'ops-manager', max_estimated_cost: 3 }))).status, 'delegated');
  assert.deepEqual(await book.delegate(request({ request_id: 'third', to_agent: 'ops-manager', max_estimated_cost: 0.5 })), { status: 'rejected', reason: 'parent_budget_exhausted' });
  assert.deepEqual(await book.delegate(request({ request_id: 'long', max_runtime_seconds: 7200 })), { status: 'rejected', reason: 'budget_invalid' });
}));

test('concurrent delegations cannot overspend the parent: the ledger decides, losers create no task', () => withOrg(async (state, book) => {
  const other = await DelegationBook.open(state);
  const results = await Promise.all([
    book.delegate(request({ request_id: 'race-a', max_estimated_cost: 4 })),
    other.delegate(request({ request_id: 'race-b', to_agent: 'ops-manager', max_estimated_cost: 4 })),
  ]);
  assert.equal(results.filter((r) => r.status === 'delegated').length, 1);
  assert.deepEqual(results.find((r) => r.status === 'rejected'), { status: 'rejected', reason: 'lost_race' });
  const plans = (await readdir(join(state, 'plans'))).filter((f) => f.endsWith('.json'));
  assert.equal(plans.length, 2, 'root + one child');
}));

test('forged delegation events are rejected on replay', () => withOrg(async (state) => {
  const child = delegatedTaskId(ROOT, 'forged');
  await appendLedgerEvent(state, {
    event_type: 'agent.delegated', workspace_id: 'gubern', actor_type: 'agent', actor_id: 'backend',
    payload: { parent_task_id: ROOT, child_task_id: child, request_id: 'forged', from_agent: 'ceo', to_agent: 'eng-manager', workspace: 'gubern',
      risk_level: 'L1', max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 60, parent_risk_level: 'L2', parent_max_cost: 6 },
  });
  const book = await DelegationBook.open(state);
  assert.equal(book.assignee(child), null);
  assert.deepEqual(book.rejections.map((r) => r.reason), ['actor_mismatch']);
}));
