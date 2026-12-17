import type { LogicalModelRoute } from './model-routing.js';
import { TASK_ENVELOPE_RISK_LEVELS, type TaskPlan } from './task-scheduler.js';

// Local capability/budget resolution (GUB-014): pure and deterministic over
// the already-validated local catalog and, optionally, one persisted task
// envelope. It resolves a logical profile to the catalog capability and to
// candidate references in catalog order (selected = first, fallbacks = the
// rest). It never selects a concrete provider/model, never dispatches,
// never persists a reservation and never treats an unverified cost or quota
// as official. Candidate references are opaque: capability support, provider
// enablement and quota state stay `unverified`. See docs/29.

export type RouteResolutionStatus = 'resolved_unverified' | 'blocked' | 'unresolved';

export interface RouteResolutionBudget {
  readonly source: 'task_envelope' | 'absent';
  readonly max_estimated_cost: number | null;
  readonly currency: string | null;
  readonly max_runtime_seconds: number | null;
  readonly max_model_calls: number | null;
  readonly cost_verification: 'unverified';
  readonly reservation: 'none';
}

export interface RouteResolution {
  readonly logical_profile: string;
  readonly capability: string;
  readonly status: RouteResolutionStatus;
  readonly reasons: readonly string[];
  readonly candidate_count: number;
  readonly selected_candidate_ref: string | null;
  readonly fallback_candidate_refs: readonly string[];
  readonly capability_support: 'unverified';
  readonly provider_enabled: 'unverified';
  readonly quota_state: 'unverified';
  readonly task_id: string | null;
  readonly workspace_id: string | null;
  readonly risk_level: string | null;
  readonly budget: RouteResolutionBudget;
  readonly require_independent_review: boolean;
  readonly require_different_runtime_or_model: boolean;
  readonly dispatch_authorized: false;
  readonly reservation_persisted: false;
}

export interface RouteResolutionInput {
  readonly route: LogicalModelRoute;
  readonly task?: TaskPlan | null;
}

const PROFILE_CAPABILITIES: Readonly<Record<string, string>> = {
  'architecture-planning': 'high_reasoning',
  'complex-engineering': 'coding_and_tool_use',
  'routine-engineering': 'coding_and_tool_use',
  'tests-and-documentation': 'coding_and_validation',
  'independent-review': 'code_review_and_security_analysis',
};
const RISK_LEVELS = new Set<string>(TASK_ENVELOPE_RISK_LEVELS);
const HIGH_RISK_LEVELS = new Set(['L3', 'L4']);
const ABSENT_BUDGET: RouteResolutionBudget = {
  source: 'absent',
  max_estimated_cost: null,
  currency: null,
  max_runtime_seconds: null,
  max_model_calls: null,
  cost_verification: 'unverified',
  reservation: 'none',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validBudgetValues(budget: unknown): {
  max_estimated_cost: number;
  currency: string;
  max_runtime_seconds: number;
  max_model_calls: number | null;
} | null {
  if (!isRecord(budget)) return null;
  const allowed = new Set(['max_estimated_cost', 'currency', 'max_runtime_seconds', 'max_model_calls']);
  if (Object.keys(budget).some((key) => !allowed.has(key))) return null;
  if (typeof budget.max_estimated_cost !== 'number' || !Number.isFinite(budget.max_estimated_cost) || budget.max_estimated_cost < 0) return null;
  if (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency)) return null;
  if (typeof budget.max_runtime_seconds !== 'number' || !Number.isInteger(budget.max_runtime_seconds) || budget.max_runtime_seconds < 1) return null;
  if (budget.max_model_calls !== undefined
    && (typeof budget.max_model_calls !== 'number' || !Number.isInteger(budget.max_model_calls) || budget.max_model_calls < 1)) return null;
  return {
    max_estimated_cost: budget.max_estimated_cost,
    currency: budget.currency,
    max_runtime_seconds: budget.max_runtime_seconds,
    max_model_calls: budget.max_model_calls === undefined ? null : budget.max_model_calls,
  };
}

function listHasHole(value: readonly unknown[]): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) return true;
  }
  return false;
}

// Same candidate-reference rule as the catalog loader (model-routing.ts):
// a direct caller must not resolve over a reference the catalog would
// refuse (secret-shaped, URL-userinfo, control bytes, oversized).
function validCandidateRef(candidate: unknown): boolean {
  return typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 256
    && candidate.trim() === candidate && !/[\u0000-\u001f\u007f]/.test(candidate)
    && !/(?:Bearer\s+|(?:api[_-]?key|token|secret|password)\s*[:=]|[^/\s@]+:[^/\s@]+@)/i.test(candidate);
}

function validCandidateSet(candidates: unknown): readonly string[] | null {
  if (!Array.isArray(candidates) || candidates.length > 16) return null;
  if (listHasHole(candidates)) return null;
  if (candidates.some((candidate) => !validCandidateRef(candidate))) return null;
  if (new Set(candidates).size !== candidates.length) return null;
  return candidates as readonly string[];
}

export function resolveLogicalRoute(input: RouteResolutionInput): RouteResolution {
  const reasons: string[] = [];
  const add = (code: string): void => { if (!reasons.includes(code)) reasons.push(code); };

  // Structurally impossible input/route never escapes a raw TypeError: it
  // resolves to a blocked, unverified, dispatch-less result instead.
  if (!isRecord(input) || !isRecord((input as { route?: unknown }).route)) {
    return {
      logical_profile: '',
      capability: '',
      status: 'blocked',
      reasons: ['invalid_route_input'],
      candidate_count: 0,
      selected_candidate_ref: null,
      fallback_candidate_refs: [],
      capability_support: 'unverified',
      provider_enabled: 'unverified',
      quota_state: 'unverified',
      task_id: null,
      workspace_id: null,
      risk_level: null,
      budget: ABSENT_BUDGET,
      require_independent_review: false,
      require_different_runtime_or_model: false,
      dispatch_authorized: false,
      reservation_persisted: false,
    };
  }
  const route = input.route as unknown as Record<string, unknown>;
  const hasTask = input.task !== undefined && input.task !== null;
  const task: Record<string, unknown> | null = isRecord(input.task) ? input.task : null;

  // Defensive revalidation: the catalog loader and the envelope validator
  // already fail closed on the CLI path; the pure evaluator refuses to
  // resolve anything it cannot validate on its own terms.
  const logicalProfile = typeof route.profile === 'string' ? route.profile : '';
  const capability = typeof route.capability === 'string' ? route.capability : '';
  if (typeof route.profile !== 'string' || !Object.hasOwn(PROFILE_CAPABILITIES, route.profile)) {
    add('invalid_route_profile');
  } else if (route.capability !== PROFILE_CAPABILITIES[route.profile]) {
    add('invalid_route_capability');
  }

  const candidates = validCandidateSet(route.candidates);
  if (candidates === null) add('invalid_candidate_set');

  let budget: RouteResolutionBudget = ABSENT_BUDGET;
  let riskLevel: string | null = null;
  let taskId: string | null = null;
  let workspaceId: string | null = null;
  if (hasTask) {
    if (task === null || typeof task.risk_level !== 'string' || !RISK_LEVELS.has(task.risk_level)) {
      add('invalid_task_risk_level');
    } else {
      riskLevel = task.risk_level;
    }
    const values = validBudgetValues(task?.budget);
    if (values === null) {
      add('invalid_task_budget');
    } else {
      budget = { source: 'task_envelope', ...values, cost_verification: 'unverified', reservation: 'none' };
    }
    if (task !== null && typeof task.task_id === 'string' && typeof task.workspace_id === 'string') {
      taskId = task.task_id;
      workspaceId = task.workspace_id;
    } else {
      // Identity is echoed atomically: a forged half never leaks the other.
      add('invalid_task_identity');
    }
  }

  if ((route.require_independent_review !== undefined && typeof route.require_independent_review !== 'boolean')
    || (route.require_different_runtime_or_model !== undefined && typeof route.require_different_runtime_or_model !== 'boolean')) {
    add('invalid_route_policy');
  }

  // Catalog rule fail_closed_when_provider_policy_or_quota_state_is_unknown_
  // for_high_risk_tasks: quota/provider policy is always unknown here (no
  // external call), so L3/L4 tasks never resolve.
  if (riskLevel !== null && HIGH_RISK_LEVELS.has(riskLevel)) {
    add('high_risk_unknown_provider_quota');
  }
  if (candidates !== null && candidates.length === 0) add('no_candidates');

  const blocked = reasons.some((code) => code !== 'no_candidates');
  const status: RouteResolutionStatus = blocked
    ? 'blocked'
    : candidates === null || candidates.length === 0 ? 'unresolved' : 'resolved_unverified';

  return {
    logical_profile: logicalProfile,
    capability,
    status,
    reasons,
    candidate_count: candidates?.length ?? 0,
    selected_candidate_ref: status === 'resolved_unverified' ? candidates![0]! : null,
    fallback_candidate_refs: status === 'resolved_unverified' ? [...candidates!.slice(1)] : [],
    capability_support: 'unverified',
    provider_enabled: 'unverified',
    quota_state: 'unverified',
    task_id: taskId,
    workspace_id: workspaceId,
    risk_level: riskLevel,
    budget,
    require_independent_review: route.require_independent_review === true,
    require_different_runtime_or_model: route.require_different_runtime_or_model === true,
    dispatch_authorized: false,
    reservation_persisted: false,
  };
}
