import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModelRoutingConfig, parseModelRoutingConfig } from '../src/model-routing.js';

const REQUIRED_RULES = [
  'provider_and_runtime_must_be_explicitly_enabled', 'validate_model_capabilities_at_dispatch',
  'never_route_trial_provider_to_real_customer_data', 'never_route_trial_provider_to_production_business_actions',
  'never_proxy_consumer_subscription_credentials', 'require_budget_reservation_before_start',
  'require_independent_review_for_security_sensitive_changes',
  'fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  'record_route_decision_and_fallback_reason',
];

function fixture() {
  return {
    version: 1,
    routes: {
      'architecture-planning': { capability: 'high_reasoning', candidates: [], require_independent_review: true },
      'complex-engineering': { capability: 'coding_and_tool_use', candidates: [], require_independent_review: true },
      'routine-engineering': { capability: 'coding_and_tool_use', candidates: [] },
      'tests-and-documentation': { capability: 'coding_and_validation', candidates: [] },
      'independent-review': { capability: 'code_review_and_security_analysis', candidates: [], require_different_runtime_or_model: true },
    },
    routing_rules: [...REQUIRED_RULES],
  };
}

test('model routing catalog accepts logical profiles while candidate IDs remain opaque', () => {
  const config = fixture();
  const routes = parseModelRoutingConfig(config);
  assert.equal(routes.length, 5);
  assert.deepEqual(routes.map((route) => route.profile), [
    'architecture-planning', 'complex-engineering', 'routine-engineering',
    'tests-and-documentation', 'independent-review',
  ]);
  const mutable = structuredClone(config) as { routes: Record<string, { candidates: string[] }> };
  mutable.routes['routine-engineering']!.candidates = ['provider/model-id@version'];
  assert.equal(parseModelRoutingConfig(mutable).find((route) => route.profile === 'routine-engineering')?.candidates[0], 'provider/model-id@version');
});

test('model routing catalog rejects weakened rules, altered capabilities and secret-shaped candidate strings', () => {
  const config = fixture() as { routes: Record<string, Record<string, unknown>>; routing_rules: string[] };
  assert.throws(() => parseModelRoutingConfig({ ...config, routing_rules: REQUIRED_RULES.slice(1) }), /todas as regras obrigatórias/);
  assert.throws(() => parseModelRoutingConfig({ ...config, routes: {
    ...config.routes, 'complex-engineering': { ...config.routes['complex-engineering'], capability: 'low_cost' },
  } }), /Capacidade/);
  assert.throws(() => parseModelRoutingConfig({ ...config, routes: {
    ...config.routes, 'routine-engineering': { ...config.routes['routine-engineering'], candidates: ['token=plaintextsecret'] },
  } }), /Capacidade/);
});

test('model routing loader requires a regular project config file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-model-routing-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  const source = JSON.stringify(fixture());
  await writeFile(join(root, 'config', 'model-routing.yaml'), source);
  assert.equal((await loadModelRoutingConfig(root)).length, 5);
  await rm(join(root, 'config', 'model-routing.yaml'));
  await writeFile(join(root, 'outside.yaml'), source);
  await symlink(join(root, 'outside.yaml'), join(root, 'config', 'model-routing.yaml'));
  await assert.rejects(loadModelRoutingConfig(root), /arquivo regular/);
});
