import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';

function route(overrides: Partial<LogicalModelRoute> = {}): LogicalModelRoute {
  return {
    profile: 'routine-engineering',
    capability: 'coding_and_tool_use',
    candidates: ['adapter-a', 'adapter-b', 'adapter-c'],
    ...overrides,
  };
}

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'Resolve a logical route locally',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['deterministic resolution'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

test('route resolution resolves profile alone to the first candidate with unverified labels and absent budget', () => {
  const result = resolveLogicalRoute({ route: route() });
  assert.equal(result.status, 'resolved_unverified');
  assert.deepEqual(result.reasons, []);
  assert.equal(result.logical_profile, 'routine-engineering');
  assert.equal(result.capability, 'coding_and_tool_use');
  assert.equal(result.candidate_count, 3);
  assert.equal(result.selected_candidate_ref, 'adapter-a');
  assert.deepEqual(result.fallback_candidate_refs, ['adapter-b', 'adapter-c']);
  assert.equal(result.capability_support, 'unverified');
  assert.equal(result.provider_enabled, 'unverified');
  assert.equal(result.quota_state, 'unverified');
  assert.equal(result.task_id, null);
  assert.equal(result.workspace_id, null);
  assert.equal(result.risk_level, null);
  assert.deepEqual(result.budget, {
    source: 'absent', max_estimated_cost: null, currency: null,
    max_runtime_seconds: null, max_model_calls: null,
    cost_verification: 'unverified', reservation: 'none',
  });
  assert.equal(result.dispatch_authorized, false);
  assert.equal(result.reservation_persisted, false);
});

test('route resolution echoes a valid task budget as a declared ceiling, never as a reservation', () => {
  const result = resolveLogicalRoute({ route: route(), task: plan() });
  assert.equal(result.status, 'resolved_unverified');
  assert.equal(result.task_id, TASK);
  assert.equal(result.workspace_id, 'firmvs');
  assert.equal(result.risk_level, 'L2');
  assert.deepEqual(result.budget, {
    source: 'task_envelope', max_estimated_cost: 10, currency: 'USD',
    max_runtime_seconds: 600, max_model_calls: 5,
    cost_verification: 'unverified', reservation: 'none',
  });

  const noModelCalls = resolveLogicalRoute({
    route: route({ candidates: ['adapter-a'] }),
    task: plan({ budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 1 } }),
  });
  assert.equal(noModelCalls.status, 'resolved_unverified');
  assert.equal(noModelCalls.budget.max_model_calls, null);
  assert.deepEqual(noModelCalls.fallback_candidate_refs, []);
});

test('route resolution is honestly unresolved without candidates', () => {
  const result = resolveLogicalRoute({ route: route({ candidates: [] }), task: plan() });
  assert.equal(result.status, 'unresolved');
  assert.deepEqual(result.reasons, ['no_candidates']);
  assert.equal(result.selected_candidate_ref, null);
  assert.deepEqual(result.fallback_candidate_refs, []);
  assert.equal(result.dispatch_authorized, false);
});

test('route resolution blocks L3/L4 tasks while provider quota is unknown, but not L0-L2', () => {
  for (const risk_level of ['L3', 'L4']) {
    const result = resolveLogicalRoute({ route: route(), task: plan({ risk_level }) });
    assert.equal(result.status, 'blocked', risk_level);
    assert.deepEqual(result.reasons, ['high_risk_unknown_provider_quota']);
    assert.equal(result.selected_candidate_ref, null);
    assert.equal(result.budget.reservation, 'none');
    assert.equal(result.reservation_persisted, false);
  }
  for (const risk_level of ['L0', 'L1', 'L2']) {
    assert.equal(resolveLogicalRoute({ route: route(), task: plan({ risk_level }) }).status, 'resolved_unverified', risk_level);
  }
  // Blocked takes precedence over unresolved, with both stable codes in order.
  const both = resolveLogicalRoute({ route: route({ candidates: [] }), task: plan({ risk_level: 'L4' }) });
  assert.equal(both.status, 'blocked');
  assert.deepEqual(both.reasons, ['high_risk_unknown_provider_quota', 'no_candidates']);
});

test('route resolution fails closed on invalid task risk or budget and never echoes invalid values as a ceiling', () => {
  const badRisk = resolveLogicalRoute({ route: route(), task: plan({ risk_level: 'L9' }) });
  assert.equal(badRisk.status, 'blocked');
  assert.ok(badRisk.reasons.includes('invalid_task_risk_level'));
  assert.equal(badRisk.risk_level, null);
  assert.equal(badRisk.selected_candidate_ref, null);

  for (const budget of [
    { max_estimated_cost: -1, currency: 'USD', max_runtime_seconds: 60 },
    { max_estimated_cost: Number.NaN, currency: 'USD', max_runtime_seconds: 60 },
    { max_estimated_cost: 1, currency: 'usd', max_runtime_seconds: 60 },
    { max_estimated_cost: 1, currency: 'USDD', max_runtime_seconds: 60 },
    { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 0 },
    { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 60, max_model_calls: 0 },
    { currency: 'USD', max_runtime_seconds: 60 },
    { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 60, unexpected: 1 },
  ] as unknown[]) {
    const result = resolveLogicalRoute({ route: route(), task: plan({ budget: budget as TaskPlan['budget'] }) });
    assert.equal(result.status, 'blocked', JSON.stringify(budget));
    assert.ok(result.reasons.includes('invalid_task_budget'), JSON.stringify(budget));
    assert.equal(result.budget.source, 'absent');
    assert.equal(result.budget.max_estimated_cost, null);
    assert.equal(result.budget.reservation, 'none');
    assert.equal(result.selected_candidate_ref, null);
  }
});

test('route resolution fails closed on an invalid candidate set', () => {
  for (const candidates of [['adapter-a', 'adapter-a'], [''], [' adapter-a'], [42]] as unknown[]) {
    const result = resolveLogicalRoute({ route: route({ candidates: candidates as string[] }) });
    assert.equal(result.status, 'blocked', JSON.stringify(candidates));
    assert.deepEqual(result.reasons, ['invalid_candidate_set']);
    assert.equal(result.selected_candidate_ref, null);
    assert.equal(result.candidate_count, 0);
  }
});

test('route resolution copies catalog policy flags and does not mutate its inputs', () => {
  const inputRoute = route({ require_independent_review: true, require_different_runtime_or_model: true });
  const inputTask = plan();
  const routeBefore = structuredClone(inputRoute);
  const taskBefore = structuredClone(inputTask);
  const result = resolveLogicalRoute({ route: inputRoute, task: inputTask });
  assert.equal(result.require_independent_review, true);
  assert.equal(result.require_different_runtime_or_model, true);
  assert.deepEqual(inputRoute, routeBefore);
  assert.deepEqual(inputTask, taskBefore);
  // Fallbacks are a copy: mutating the result cannot rewrite the catalog order.
  (result.fallback_candidate_refs as string[]).push('adapter-z');
  assert.deepEqual(inputRoute.candidates, ['adapter-a', 'adapter-b', 'adapter-c']);
});
