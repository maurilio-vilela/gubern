import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModelRoutingConfig, parseModelRoutingConfig } from '../src/model-routing.js';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Direct-surface chaos over the two routing modules (C7-10, GUB-017).
// Prior coverage NOT redone: test/model-routing.test.ts (nominal parse,
// weakened rules/capability, secret-shaped candidate, loader happy path +
// symlink), test/route-resolution.test.ts (nominal resolution, invalid
// risk/budget/candidate shapes with well-typed values, flag copies),
// test/remaining-catalogs-chaos.test.ts (Frente 88, via CLI), and the
// route-budget suites (consumers via persisted records).
//
// Pre-fix probe proved these direct-surface gaps (each pinned red below):
// - parseModelRoutingConfig accepts SPARSE candidates (`.some` skips the
//   hole; the hole serializes as null) and returns routes whose candidates
//   array ALIASES the input array (mutating either side rewrites the other).
// - resolveLogicalRoute accepts a forged capability/profile pair, forged
//   task_id/workspace_id (array/object echoed verbatim into the result),
//   non-boolean policy flags ('false'/1 passed through), and candidates
//   the catalog loader would refuse (secret-shaped, URL-userinfo, control
//   bytes, >256 chars, sparse holes becoming null fallbacks) — its
//   "defensive revalidation" was weaker than the catalog it resolves over.
// - resolveLogicalRoute(null/{}/route:null) escapes a raw TypeError.
// - loadModelRoutingConfig leaks raw OS errors: ENOENT with the absolute
//   path for a missing root/config, TypeError for a non-string root.

const RULES = [
  'provider_and_runtime_must_be_explicitly_enabled', 'validate_model_capabilities_at_dispatch',
  'never_route_trial_provider_to_real_customer_data', 'never_route_trial_provider_to_production_business_actions',
  'never_proxy_consumer_subscription_credentials', 'require_budget_reservation_before_start',
  'require_independent_review_for_security_sensitive_changes',
  'fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  'record_route_decision_and_fallback_reason',
];
const PROFILES: Record<string, string> = {
  'architecture-planning': 'high_reasoning',
  'complex-engineering': 'coding_and_tool_use',
  'routine-engineering': 'coding_and_tool_use',
  'tests-and-documentation': 'coding_and_validation',
  'independent-review': 'code_review_and_security_analysis',
};

function catalog() {
  return {
    version: 1,
    routes: Object.fromEntries(Object.entries(PROFILES).map(([profile, capability]) => [
      profile, { capability, candidates: ['adapter-a', 'adapter-b'] },
    ])) as Record<string, { capability: string; candidates: string[] }>,
    routing_rules: [...RULES],
  };
}

const TASK = 'task_11111111-1111-4111-8111-111111111111';
function route(overrides: Partial<LogicalModelRoute> = {}): LogicalModelRoute {
  return { profile: 'routine-engineering', capability: 'coding_and_tool_use', candidates: ['adapter-a', 'adapter-b'], ...overrides };
}
function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK, workspace_id: 'firmvs', status: 'draft', dependencies: [],
    objective: 'Resolve a logical route locally', context_refs: [], constraints: [],
    acceptance_criteria: ['deterministic'], risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z', ...overrides,
  };
}

test('C7-10 parse recusa candidates e routing_rules esparsos (sem null silencioso)', () => {
  const sparseCandidates = catalog();
  const holey = ['adapter-a', , 'adapter-b'] as unknown as string[];
  sparseCandidates.routes['routine-engineering']!.candidates = holey;
  assert.throws(() => parseModelRoutingConfig(sparseCandidates), /Capacidade, candidate ou policy inválidos/);

  const sparseRules = catalog();
  const rules: string[] = [...RULES];
  rules.length = 10;
  rules[9] = RULES[8]!;
  delete rules[8];
  sparseRules.routing_rules = rules;
  assert.throws(() => parseModelRoutingConfig(sparseRules), /routing_rules deve conter/);
});

test('C7-10 parse devolve cópia: mutar a entrada ou a rota não reescreve o outro lado', () => {
  const input = catalog();
  const routes = parseModelRoutingConfig(input);
  const parsed = routes.find((route_) => route_.profile === 'routine-engineering')!;
  input.routes['routine-engineering']!.candidates.push('adapter-forjado');
  assert.deepEqual(parsed.candidates, ['adapter-a', 'adapter-b']);
  (parsed.candidates as string[]).push('adapter-mutante');
  assert.deepEqual(input.routes['routine-engineering']!.candidates, ['adapter-a', 'adapter-b', 'adapter-forjado']);
});

test('C7-10 resolve com entrada estruturalmente impossível bloqueia sem TypeError cru', () => {
  for (const input of [null, undefined, {}, { route: null }, { route: [] }, { route: 'x' }, 'evil', 42] as unknown[]) {
    const result = resolveLogicalRoute(input as never);
    assert.equal(result.status, 'blocked', String(input));
    assert.deepEqual(result.reasons, ['invalid_route_input']);
    assert.equal(result.logical_profile, '');
    assert.equal(result.capability, '');
    assert.equal(result.selected_candidate_ref, null);
    assert.equal(result.dispatch_authorized, false);
  }
});

test('C7-10 resolve recusa perfil/capacidade forjados sem ecoar não-string', () => {
  const mismatched = resolveLogicalRoute({ route: route({ capability: 'forged_capability' }) });
  assert.equal(mismatched.status, 'blocked');
  assert.ok(mismatched.reasons.includes('invalid_route_capability'));
  assert.equal(mismatched.selected_candidate_ref, null);

  const unknown = resolveLogicalRoute({ route: route({ profile: 'nope-profile' }) });
  assert.equal(unknown.status, 'blocked');
  assert.ok(unknown.reasons.includes('invalid_route_profile'));

  const nonString = resolveLogicalRoute({
    route: route({ profile: ['routine-engineering'] as never, capability: { forged: true } as never }),
  });
  assert.equal(nonString.status, 'blocked');
  assert.ok(nonString.reasons.includes('invalid_route_profile'));
  assert.equal(nonString.logical_profile, '');
  assert.equal(nonString.capability, '');
});

test('C7-10 resolve recusa candidatos que o catálogo recusaria (segredo, userinfo, controle, longo, esparso)', () => {
  for (const candidates of [
    ['token=plaintextsecret'],
    ['https://user:pass@example.invalid/model'],
    ['adapter-\u0007a'],
    ['x'.repeat(300)],
    [' adapter-a'],
  ] as unknown[]) {
    const result = resolveLogicalRoute({ route: route({ candidates: candidates as string[] }) });
    assert.equal(result.status, 'blocked', JSON.stringify(candidates));
    assert.deepEqual(result.reasons, ['invalid_candidate_set']);
    assert.equal(result.selected_candidate_ref, null);
    assert.equal(result.candidate_count, 0);
  }
  const sparse = ['adapter-a', , 'adapter-b'] as unknown as string[];
  const sparseResult = resolveLogicalRoute({ route: route({ candidates: sparse }) });
  assert.equal(sparseResult.status, 'blocked');
  assert.deepEqual(sparseResult.reasons, ['invalid_candidate_set']);
  assert.deepEqual(sparseResult.fallback_candidate_refs, []);
});

test('C7-10 resolve recusa identidade de tarefa não-string sem ecoar o valor forjado', () => {
  for (const task of [
    plan({ task_id: ['task_forjado'] as never }),
    plan({ workspace_id: { forged: true } as never }),
    plan({ task_id: 42 as never, workspace_id: null as never }),
  ]) {
    const result = resolveLogicalRoute({ route: route(), task });
    assert.equal(result.status, 'blocked');
    assert.ok(result.reasons.includes('invalid_task_identity'));
    assert.equal(result.task_id, null);
    assert.equal(result.workspace_id, null);
    assert.equal(result.selected_candidate_ref, null);
  }
});

test('C7-10 resolve recusa flags de política não-booleanas e as emite false', () => {
  for (const flags of [
    { require_independent_review: 'false' },
    { require_independent_review: 1 },
    { require_different_runtime_or_model: null },
    { require_different_runtime_or_model: { forged: true } },
  ]) {
    const result = resolveLogicalRoute({ route: route(flags as never) });
    assert.equal(result.status, 'blocked', JSON.stringify(flags));
    assert.ok(result.reasons.includes('invalid_route_policy'));
    assert.equal(result.require_independent_review, false);
    assert.equal(result.require_different_runtime_or_model, false);
    assert.equal(result.selected_candidate_ref, null);
  }
});

test('C7-10 loader embrulha erros do SO em PT estável sem caminho absoluto nem TypeError cru', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-model-routing-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));

  // Raiz inexistente: ENOENT preservado como código, mensagem sem caminho.
  await assert.rejects(loadModelRoutingConfig(join(root, 'nao-existe')), (error: unknown) => {
    assert.ok(error instanceof Error && !(error instanceof TypeError));
    assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
    assert.ok(!error.message.includes(root), error.message);
    assert.match(error.message, /model routing/i);
    return true;
  });

  // Diretório config ausente sob raiz existente.
  await assert.rejects(loadModelRoutingConfig(root), (error: unknown) => {
    assert.ok(error instanceof Error && !(error instanceof TypeError));
    assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
    assert.ok(!error.message.includes(root), error.message);
    return true;
  });

  // Raiz estruturalmente impossível: erro estável PT, nunca TypeError cru.
  for (const bad of [null, undefined, 42, ''] as unknown[]) {
    await assert.rejects(loadModelRoutingConfig(bad as never), (error: unknown) => {
      assert.ok(error instanceof Error && !(error instanceof TypeError));
      assert.match(error.message, /Raiz do projeto/);
      return true;
    });
  }
});

test('C7-10 controle nominal: rota válida do catálogo resolve igual e não muta a entrada', () => {
  const parsed = parseModelRoutingConfig(catalog());
  const catalogRoute = parsed.find((route_) => route_.profile === 'routine-engineering')!;
  const before = structuredClone(catalogRoute);
  const result = resolveLogicalRoute({ route: catalogRoute, task: plan() });
  assert.equal(result.status, 'resolved_unverified');
  assert.deepEqual(result.reasons, []);
  assert.equal(result.selected_candidate_ref, 'adapter-a');
  assert.deepEqual(result.fallback_candidate_refs, ['adapter-b']);
  assert.equal(result.task_id, TASK);
  assert.deepEqual(catalogRoute, before);
});
