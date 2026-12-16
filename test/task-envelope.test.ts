import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  TASK_ENVELOPE_ALLOWED_KEYS,
  TASK_ENVELOPE_REQUIRED_KEYS,
  TASK_ENVELOPE_STATUSES,
  buildTaskPlanDag,
  buildTaskPlanRisk,
  buildRevisedTaskPlan,
  filterSchedulerQueue,
  filterTaskPlans,
  validateTaskEnvelope,
  type ScheduledTask,
  type TaskPlan,
} from '../src/task-scheduler.js';

// Os testes rodam a partir de dist/test/; o contrato e o exemplo ficam na raiz do repositório.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const readJson = async (relative: string): Promise<any> =>
  JSON.parse(await readFile(repoRoot + relative, 'utf8'));
const baseEnvelope = async (): Promise<Record<string, unknown>> =>
  JSON.parse(JSON.stringify(await readJson('/config/task-envelope.example.json')));

test('task envelope schema stays in structural conformance with the runtime validator', async () => {
  const schema = await readJson('/contracts/task-envelope.schema.json');
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual([...schema.required].sort(), [...TASK_ENVELOPE_REQUIRED_KEYS].sort());
  assert.deepEqual(Object.keys(schema.properties).sort(), [...TASK_ENVELOPE_ALLOWED_KEYS].sort());
  // Status exatos do runtime; estados antigos approved/dispatched/needs_approval não existem mais.
  assert.deepEqual([...schema.$defs.task_status.enum].sort(), [...TASK_ENVELOPE_STATUSES].sort());
  const serialized = JSON.stringify(schema);
  for (const legacy of ['"approved"', '"dispatched"', '"needs_approval"']) {
    assert.equal(serialized.includes(legacy), false, 'schema não deve conter ' + legacy);
  }
  // Workspace por pattern, sem enum fixo de workspaces.
  assert.equal(schema.properties.workspace_id.pattern, '^[a-z0-9][a-z0-9-]{0,62}$');
  assert.equal(schema.properties.workspace_id.enum, undefined);
  // Risco, dependências e metadado estrito de ADR-0025.
  assert.deepEqual([...schema.properties.risk_level.enum].sort(), ['L0', 'L1', 'L2', 'L3', 'L4']);
  assert.equal(schema.properties.dependencies.items.$ref, '#/$defs/task_id');
  assert.equal(schema.properties.dependencies.maxItems, 100);
  assert.equal(schema.properties.last_transition.additionalProperties, false);
  assert.deepEqual([...schema.properties.last_transition.required].sort(), ['at', 'from', 'to']);
  assert.equal(schema.properties.last_transition.properties.from.$ref, '#/$defs/task_status');
  assert.equal(schema.properties.last_transition.properties.to.$ref, '#/$defs/task_status');
  // Orçamento fechado com max_model_calls opcional já declarado.
  assert.equal(schema.properties.budget.additionalProperties, false);
  assert.deepEqual([...schema.properties.budget.required].sort(),
    ['currency', 'max_estimated_cost', 'max_runtime_seconds']);
  assert.deepEqual(Object.keys(schema.properties.budget.properties).sort(),
    ['currency', 'max_estimated_cost', 'max_model_calls', 'max_runtime_seconds']);
});

test('task envelope example is complete, closed and accepted by the runtime validator', async () => {
  const example = await baseEnvelope();
  const schema = await readJson('/contracts/task-envelope.schema.json');
  for (const key of schema.required) assert.notEqual(example[key], undefined, 'required ausente: ' + key);
  for (const key of Object.keys(example)) {
    assert.ok(Object.keys(schema.properties).includes(key), 'campo fora do schema: ' + key);
  }
  const plan = validateTaskEnvelope(example) as TaskPlan;
  assert.equal(plan.status, 'draft');
  assert.deepEqual(plan.dependencies, []);
  assert.equal(plan.budget.max_estimated_cost, 0);
  assert.equal(plan.budget.max_model_calls, 50);
});

test('validator accepts a workspace outside the legacy enum and rejects legacy statuses', async () => {
  const base = await baseEnvelope();
  const plan = validateTaskEnvelope({ ...base, workspace_id: 'mundo-das-dunas' }) as TaskPlan;
  assert.equal(plan.workspace_id, 'mundo-das-dunas');
  for (const status of ['approved', 'dispatched', 'needs_approval']) {
    assert.throws(() => validateTaskEnvelope({ ...base, status }),
      /identidade, estado ou dependências inconsistentes/, 'status antigo: ' + status);
  }
});

test('validator fails closed on unknown, missing and malformed envelope fields', async () => {
  const base = await baseEnvelope();
  assert.throws(() => validateTaskEnvelope({ ...base, agent_hint: 'bypass' }), /campo desconhecido/);
  const missing = { ...base } as Record<string, unknown>;
  delete missing.budget;
  assert.throws(() => validateTaskEnvelope(missing), /campo obrigatório ausente: budget/);
  const missingContext = { ...base } as Record<string, unknown>;
  delete missingContext.context_refs;
  assert.throws(() => validateTaskEnvelope(missingContext), /context_refs/);
  assert.throws(() => validateTaskEnvelope({ ...base }, 'task_11111111-1111-4111-8111-111111111111'), /identidade/);
  assert.throws(() => validateTaskEnvelope({ ...base, task_id: 'task_123' }), /identidade/);
  assert.throws(() => validateTaskEnvelope({ ...base, workspace_id: 'Firmvs' }), /identidade/);
  assert.throws(() => validateTaskEnvelope({ ...base, workspace_id: '-firmvs' }), /identidade/);
  assert.throws(() => validateTaskEnvelope({ ...base, objective: '   ' }), /objetivo/);
  assert.throws(() => validateTaskEnvelope({ ...base, risk_level: 'L9' }), /risco/);
  assert.throws(() => validateTaskEnvelope({ ...base, acceptance_criteria: [] }), /critérios de aceite/);
  assert.throws(() => validateTaskEnvelope({ ...base, acceptance_criteria: ['ok', '   '] }), /critérios de aceite/);
  assert.throws(() => validateTaskEnvelope({ ...base, context_refs: 'docs/readme.md' }), /context_refs/);
  assert.throws(() => validateTaskEnvelope({ ...base, constraints: [7] }), /constraints/);
  // Dependências: autorreferência, duplicadas, inválidas e acima de 100.
  assert.throws(() => validateTaskEnvelope({ ...base, dependencies: [base.task_id] }), /identidade/);
  assert.throws(() => validateTaskEnvelope({ ...base, dependencies: [base.task_id, base.task_id] }), /identidade/);
  assert.throws(() => validateTaskEnvelope({ ...base, dependencies: ['not-a-task-id'] }), /identidade/);
  const many = (n: number): string =>
    'task_' + n.toString(16).padStart(8, '0') + '-1111-4111-8111-111111111111';
  assert.throws(() => validateTaskEnvelope({
    ...base, dependencies: Array.from({ length: 101 }, (_, index) => many(index)),
  }), /no máximo 100/);
  const okMany = validateTaskEnvelope({
    ...base, dependencies: Array.from({ length: 100 }, (_, index) => many(index)),
  }) as TaskPlan;
  assert.equal(okMany.dependencies.length, 100);
});

test('validator enforces finite budget limits, currency and optional max_model_calls', async () => {
  const base = await baseEnvelope() as Record<string, any>;
  const budget = { ...base.budget };
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, max_estimated_cost: -1 } }), /max_estimated_cost/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, max_estimated_cost: Number.POSITIVE_INFINITY } }), /max_estimated_cost/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, currency: 'brl' } }), /currency/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, currency: 'BRLS' } }), /currency/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, max_runtime_seconds: 0 } }), /max_runtime_seconds/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, max_runtime_seconds: 1.5 } }), /max_runtime_seconds/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, max_model_calls: 0 } }), /max_model_calls/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, max_model_calls: 2.5 } }), /max_model_calls/);
  assert.throws(() => validateTaskEnvelope({ ...base, budget: { ...budget, extra: 1 } }), /campo de orçamento desconhecido/);
  const absent = { ...budget } as Record<string, unknown>;
  delete absent.currency;
  assert.throws(() => validateTaskEnvelope({ ...base, budget: absent }), /budget exige/);
  const ok = validateTaskEnvelope({ ...base, budget: { ...budget, max_model_calls: 10 } }) as TaskPlan;
  assert.equal(ok.budget.max_model_calls, 10);
  const noCalls = { ...budget } as Record<string, unknown>;
  delete noCalls.max_model_calls;
  const optional = validateTaskEnvelope({ ...base, budget: noCalls }) as TaskPlan;
  assert.equal(optional.budget.max_model_calls, undefined);
});

const dagPlan = (overrides: Partial<TaskPlan> & Pick<TaskPlan, 'task_id'>): TaskPlan => ({
  workspace_id: 'firmvs',
  objective: 'Objective for ' + overrides.task_id,
  status: 'draft',
  dependencies: [],
  context_refs: [],
  constraints: [],
  acceptance_criteria: ['DAG is reviewable'],
  risk_level: 'L1',
  budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
  created_at: '2026-12-15T00:00:00.000Z',
  ...overrides,
});

test('plan DAG projection assigns deterministic topological levels and blocked_by', () => {
  const root = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111', status: 'completed', created_at: '2026-12-15T00:00:00.000Z' });
  const independent = dagPlan({ task_id: 'task_22222222-2222-4222-8222-222222222222', created_at: '2026-12-15T01:00:00.000Z' });
  const child = dagPlan({
    task_id: 'task_33333333-3333-4333-8333-333333333333',
    dependencies: [root.task_id],
    created_at: '2026-12-15T02:00:00.000Z',
  });
  const grandchild = dagPlan({
    task_id: 'task_44444444-4444-4444-8444-444444444444',
    dependencies: [child.task_id, independent.task_id],
    created_at: '2026-12-15T03:00:00.000Z',
  });
  // Ordem de entrada não altera a projeção.
  const dag = buildTaskPlanDag([grandchild, child, independent, root]);
  assert.equal(dag.total_tasks, 4);
  assert.equal(dag.level_count, 3);
  assert.deepEqual(dag.levels, [
    [root.task_id, independent.task_id],
    [child.task_id],
    [grandchild.task_id],
  ]);
  assert.deepEqual(dag.nodes.map((node) => node.task_id), [...dag.levels.flat()]);
  const byId = new Map(dag.nodes.map((node) => [node.task_id, node]));
  assert.deepEqual(byId.get(child.task_id)?.blocked_by, []);
  assert.deepEqual(byId.get(grandchild.task_id)?.blocked_by, [child.task_id, independent.task_id]);
  assert.equal(byId.get(root.task_id)?.level, 0);
  assert.equal(byId.get(grandchild.task_id)?.risk_level, 'L1');
});

test('plan DAG projection is empty on no plans and fails closed on invalid graphs', () => {
  assert.deepEqual(buildTaskPlanDag([]), { total_tasks: 0, level_count: 0, levels: [], nodes: [] });
  const a = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111' });
  const b = dagPlan({
    task_id: 'task_22222222-2222-4222-8222-222222222222',
    dependencies: [a.task_id],
  });
  assert.throws(() => buildTaskPlanDag([a, a]), /tarefa duplicada/);
  assert.throws(() => buildTaskPlanDag([dagPlan({
    task_id: 'task_33333333-3333-4333-8333-333333333333',
    dependencies: ['task_99999999-9999-4999-8999-999999999999'],
  })]), /Dependência não encontrada/);
  assert.throws(() => buildTaskPlanDag([
    a,
    dagPlan({ task_id: b.task_id, workspace_id: 'dialogix', dependencies: [a.task_id] }),
  ]), /workspaces diferentes/);
  assert.throws(() => buildTaskPlanDag([dagPlan({ task_id: a.task_id, dependencies: [a.task_id] })]), /Ciclo detectado/);
  assert.throws(() => buildTaskPlanDag([
    dagPlan({ task_id: a.task_id, dependencies: [b.task_id] }),
    dagPlan({ task_id: b.task_id, dependencies: [a.task_id] }),
  ]), /Ciclo detectado/);
  assert.throws(() => buildTaskPlanDag([dagPlan({ task_id: a.task_id, dependencies: [b.task_id, b.task_id] }), b]), /dependências duplicadas/);
  assert.throws(() => buildTaskPlanDag([dagPlan({ task_id: 'not-a-task-id' })]), /Task ID inválido/);
});

const RISK_REFERENCE = new Date('2026-12-15T12:00:00.000Z');
const riskCodes = (plans: TaskPlan[], taskId: string, reference: Date = RISK_REFERENCE): string[] =>
  buildTaskPlanRisk(plans, taskId, reference).findings.map((finding) => finding.code);

test('plan risk projection is empty and deterministic for a clean plan without mutating its input', () => {
  const dependency = dagPlan({
    task_id: 'task_11111111-1111-4111-8111-111111111111',
    status: 'completed',
  });
  const target = dagPlan({
    task_id: 'task_22222222-2222-4222-8222-222222222222',
    risk_level: 'L1',
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 60 },
    dependencies: [dependency.task_id],
    deadline: '2026-12-16T12:00:00.000Z',
  });
  const plans = [target, dependency];
  const snapshot = JSON.stringify(plans);
  const projection = buildTaskPlanRisk(plans, target.task_id, RISK_REFERENCE);
  assert.deepEqual(projection, {
    task_id: target.task_id,
    workspace_id: 'firmvs',
    status: 'draft',
    risk_level: 'L1',
    blocked_by: [],
    deadline: '2026-12-16T12:00:00.000Z',
    reference_at: '2026-12-15T12:00:00.000Z',
    findings: [],
    counts: { total: 0, blocking: 0, warning: 0, by_code: {} },
    cost_verification: 'unverified',
    dispatch_authorized: false,
  });
  // Dependência concluída não bloqueia e a entrada não é mutada nem reordenada.
  assert.deepEqual(buildTaskPlanRisk(plans, target.task_id, RISK_REFERENCE), projection);
  assert.equal(JSON.stringify(plans), snapshot);
});

test('plan risk reports each closed finding in isolation with its fixed severity', () => {
  const draftDependency = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111', status: 'draft' });
  const failedDependency = dagPlan({ task_id: 'task_22222222-2222-4222-8222-222222222222', status: 'failed' });
  const dependent = dagPlan({
    task_id: 'task_33333333-3333-4333-8333-333333333333',
    dependencies: [draftDependency.task_id, failedDependency.task_id],
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 60 },
  });
  const dependencyProjection = buildTaskPlanRisk(
    [dependent, failedDependency, draftDependency], dependent.task_id, RISK_REFERENCE);
  assert.deepEqual(dependencyProjection.findings.map((finding) => finding.code),
    ['dependency_not_completed', 'dependency_not_completed']);
  assert.deepEqual(dependencyProjection.findings.map((finding) => finding.severity), ['blocking', 'blocking']);
  assert.deepEqual(dependencyProjection.findings.map((finding) => finding.dependency_id),
    [draftDependency.task_id, failedDependency.task_id]);
  assert.deepEqual(dependencyProjection.findings.map((finding) => finding.dependency_status), ['draft', 'failed']);
  assert.deepEqual(dependencyProjection.blocked_by, [draftDependency.task_id, failedDependency.task_id]);

  const zeroCeiling = dagPlan({
    task_id: 'task_44444444-4444-4444-8444-444444444444',
    risk_level: 'L4',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    runtime_profile: 'local-profile',
  });
  const ceilingProjection = buildTaskPlanRisk([zeroCeiling], zeroCeiling.task_id, RISK_REFERENCE);
  assert.deepEqual(ceilingProjection.findings.map((finding) => finding.code), ['high_risk_zero_budget_ceiling']);
  assert.equal(ceilingProjection.findings[0]?.severity, 'blocking');
  assert.equal(ceilingProjection.findings[0]?.risk_level, 'L4');
  assert.equal(ceilingProjection.findings[0]?.currency, 'BRL');
  assert.equal(ceilingProjection.findings[0]?.max_estimated_cost, 0);
  // Teto positivo em L3 e teto zero em L2 não geram o achado de teto.
  const positiveCeiling = dagPlan({
    task_id: 'task_55555555-5555-4555-8555-555555555555',
    risk_level: 'L3',
    budget: { max_estimated_cost: 5, currency: 'BRL', max_runtime_seconds: 60 },
    runtime_profile: 'local-profile',
  });
  assert.deepEqual(riskCodes([positiveCeiling], positiveCeiling.task_id), []);
  const lowRiskZero = dagPlan({
    task_id: 'task_66666666-6666-4666-8666-666666666666',
    risk_level: 'L2',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
  });
  assert.deepEqual(riskCodes([lowRiskZero], lowRiskZero.task_id), []);

  const missingProfile = dagPlan({
    task_id: 'task_77777777-7777-4777-8777-777777777777',
    risk_level: 'L3',
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 60 },
  });
  const profileProjection = buildTaskPlanRisk([missingProfile], missingProfile.task_id, RISK_REFERENCE);
  assert.deepEqual(profileProjection.findings.map((finding) => finding.code), ['high_risk_without_runtime_profile']);
  assert.equal(profileProjection.findings[0]?.severity, 'warning');
  assert.equal(profileProjection.findings[0]?.risk_level, 'L3');
  const blankProfile = { ...missingProfile, runtime_profile: '   ' };
  assert.deepEqual(riskCodes([blankProfile], blankProfile.task_id), ['high_risk_without_runtime_profile']);
  const withProfile = { ...missingProfile, runtime_profile: 'local-profile' };
  assert.deepEqual(riskCodes([withProfile], withProfile.task_id), []);

  const overdue = dagPlan({
    task_id: 'task_88888888-8888-4888-8888-888888888888',
    deadline: '2026-12-15T11:59:59.999Z',
  });
  const deadlineProjection = buildTaskPlanRisk([overdue], overdue.task_id, RISK_REFERENCE);
  assert.deepEqual(deadlineProjection.findings.map((finding) => finding.code), ['deadline_overdue']);
  assert.equal(deadlineProjection.findings[0]?.severity, 'warning');
  assert.equal(deadlineProjection.findings[0]?.deadline, '2026-12-15T11:59:59.999Z');
  // Limiar fixado: deadline igual ao instante de referência ainda não venceu.
  const atReference = { ...overdue, deadline: '2026-12-15T12:00:00.000Z' };
  assert.deepEqual(riskCodes([atReference], atReference.task_id), []);
  const afterReference = { ...overdue, deadline: '2026-12-15T12:00:00.001Z' };
  assert.deepEqual(riskCodes([afterReference], afterReference.task_id), []);
  const noDeadline = { ...overdue, deadline: null };
  assert.deepEqual(riskCodes([noDeadline], noDeadline.task_id), []);
});

test('plan risk combines findings in the fixed order with by-code counts', () => {
  const draftDependency = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111', status: 'ready' });
  const target = dagPlan({
    task_id: 'task_22222222-2222-4222-8222-222222222222',
    risk_level: 'L4',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    dependencies: [draftDependency.task_id],
    deadline: '2026-12-15T00:00:00.000Z',
  });
  const projection = buildTaskPlanRisk([target, draftDependency], target.task_id, RISK_REFERENCE);
  assert.deepEqual(projection.findings.map((finding) => finding.code), [
    'dependency_not_completed',
    'high_risk_zero_budget_ceiling',
    'high_risk_without_runtime_profile',
    'deadline_overdue',
  ]);
  assert.deepEqual(projection.counts, {
    total: 4,
    blocking: 2,
    warning: 2,
    by_code: {
      dependency_not_completed: 1,
      high_risk_zero_budget_ceiling: 1,
      high_risk_without_runtime_profile: 1,
      deadline_overdue: 1,
    },
  });
  assert.deepEqual(projection.blocked_by, [draftDependency.task_id]);
});

test('plan risk fails closed on invalid identity, instant, target and graphs', () => {
  const target = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111' });
  assert.throws(() => buildTaskPlanRisk([target], 'not-a-task-id', RISK_REFERENCE), /Task ID inválido/);
  assert.throws(
    () => buildTaskPlanRisk([target], 'task_99999999-9999-4999-8999-999999999999', RISK_REFERENCE),
    /Plano não encontrado/);
  assert.throws(() => buildTaskPlanRisk([target], target.task_id, new Date('not-a-date')),
    /Instante de referência inválido/);
  assert.throws(() => buildTaskPlanRisk([target, target], target.task_id, RISK_REFERENCE), /tarefa duplicada/);
  const missingDependency = dagPlan({
    task_id: target.task_id,
    dependencies: ['task_22222222-2222-4222-8222-222222222222'],
  });
  assert.throws(() => buildTaskPlanRisk([missingDependency], target.task_id, RISK_REFERENCE),
    /Dependência não encontrada/);
  const otherWorkspace = dagPlan({
    task_id: 'task_22222222-2222-4222-8222-222222222222',
    workspace_id: 'dialogix',
  });
  const crossWorkspace = { ...missingDependency, dependencies: [otherWorkspace.task_id] };
  assert.throws(() => buildTaskPlanRisk([crossWorkspace, otherWorkspace], target.task_id, RISK_REFERENCE),
    /workspaces diferentes/);
  const cyclic = dagPlan({
    task_id: 'task_33333333-3333-4333-8333-333333333333',
    dependencies: [target.task_id],
  });
  const cycleTarget = { ...target, dependencies: [cyclic.task_id] };
  assert.throws(() => buildTaskPlanRisk([cycleTarget, cyclic], target.task_id, RISK_REFERENCE), /Ciclo detectado/);
  const invalidDeadline = { ...target, deadline: 'not-a-date' };
  assert.throws(() => buildTaskPlanRisk([invalidDeadline], target.task_id, RISK_REFERENCE),
    /deadline deve ser um timestamp válido/);
});

test('plan list filter selects by exact status and workspace preserving order, failing closed on invalid values', () => {
  const draftFirmvs = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111', status: 'draft', created_at: '2026-12-15T00:00:00.000Z' });
  const readyFirmvs = dagPlan({ task_id: 'task_22222222-2222-4222-8222-222222222222', status: 'ready', created_at: '2026-12-15T01:00:00.000Z' });
  const draftOther = dagPlan({
    task_id: 'task_33333333-3333-4333-8333-333333333333', status: 'draft', workspace_id: 'dialogix',
    created_at: '2026-12-15T02:00:00.000Z',
  });
  const plans = [draftFirmvs, readyFirmvs, draftOther];
  assert.deepEqual(filterTaskPlans(plans), [...plans]);
  assert.deepEqual(filterTaskPlans(plans, {}).map((plan) => plan.task_id),
    [draftFirmvs.task_id, readyFirmvs.task_id, draftOther.task_id]);
  assert.deepEqual(filterTaskPlans(plans, { status: 'draft' }).map((plan) => plan.task_id),
    [draftFirmvs.task_id, draftOther.task_id]);
  assert.deepEqual(filterTaskPlans(plans, { workspace_id: 'dialogix' }).map((plan) => plan.task_id),
    [draftOther.task_id]);
  assert.deepEqual(filterTaskPlans(plans, { status: 'draft', workspace_id: 'firmvs' }).map((plan) => plan.task_id),
    [draftFirmvs.task_id]);
  assert.deepEqual(filterTaskPlans(plans, { status: 'queued' }), []);
  assert.throws(() => filterTaskPlans(plans, { status: 'approved' as TaskPlan['status'] }), /Filtro de status inválido/);
  assert.throws(() => filterTaskPlans(plans, { workspace_id: 'Firmvs' }), /Filtro de workspace inválido/);
  assert.throws(() => filterTaskPlans(plans, { workspace_id: '-firmvs' }), /Filtro de workspace inválido/);
  // A entrada não é alterada nem reordenada pela projeção.
  assert.deepEqual(plans.map((plan) => plan.task_id),
    [draftFirmvs.task_id, readyFirmvs.task_id, draftOther.task_id]);
});

test('task scheduler filter selects by exact workspace preserving order, failing closed on invalid values', () => {
  const scheduled = (overrides: Partial<ScheduledTask>): ScheduledTask => ({
    task_id: 'task_11111111-1111-4111-8111-111111111111',
    workspace_id: 'firmvs',
    status: 'queued',
    created_at: '2026-12-15T00:00:00.000Z',
    blocked_by: [],
    eligible: true,
    ...overrides,
  });
  const firmvsA = scheduled({ task_id: 'task_11111111-1111-4111-8111-111111111111' });
  const dialogixB = scheduled({
    task_id: 'task_22222222-2222-4222-8222-222222222222', workspace_id: 'dialogix',
    blocked_by: ['task_11111111-1111-4111-8111-111111111111'], eligible: false,
    created_at: '2026-12-15T01:00:00.000Z',
  });
  const firmvsC = scheduled({
    task_id: 'task_33333333-3333-4333-8333-333333333333',
    created_at: '2026-12-15T02:00:00.000Z',
  });
  const queue = [firmvsA, dialogixB, firmvsC];
  assert.deepEqual(filterSchedulerQueue(queue), [...queue]);
  assert.deepEqual(filterSchedulerQueue(queue, {}).map((item) => item.task_id),
    [firmvsA.task_id, dialogixB.task_id, firmvsC.task_id]);
  assert.deepEqual(filterSchedulerQueue(queue, { workspace_id: 'firmvs' }).map((item) => item.task_id),
    [firmvsA.task_id, firmvsC.task_id]);
  assert.deepEqual(filterSchedulerQueue(queue, { workspace_id: 'dialogix' }), [dialogixB]);
  assert.deepEqual(filterSchedulerQueue(queue, { workspace_id: 'mundo' }), []);
  assert.deepEqual(filterSchedulerQueue([], { workspace_id: 'firmvs' }), []);
  assert.throws(() => filterSchedulerQueue(queue, { workspace_id: 'Firmvs' }), /Filtro de workspace inválido para task scheduler/);
  assert.throws(() => filterSchedulerQueue(queue, { workspace_id: '-firmvs' }), /Filtro de workspace inválido para task scheduler/);
  assert.throws(() => filterSchedulerQueue(queue, { workspace_id: '' }), /Filtro de workspace inválido para task scheduler/);
  // A entrada não é alterada nem reordenada pela projeção.
  assert.deepEqual(queue.map((item) => item.task_id),
    [firmvsA.task_id, dialogixB.task_id, firmvsC.task_id]);
});

test('validator enforces timestamps and the strict ADR-0025 transition metadata', async () => {
  const base = await baseEnvelope() as Record<string, any>;
  assert.throws(() => validateTaskEnvelope({ ...base, created_at: 'not-a-date' }), /created_at/);
  assert.throws(() => validateTaskEnvelope({ ...base, updated_at: '2026-13-99T00:00:00.000Z' }), /updated_at/);
  assert.throws(() => validateTaskEnvelope({ ...base, deadline: 'yesterday' }), /deadline/);
  const nullDeadline = validateTaskEnvelope({ ...base, deadline: null }) as TaskPlan;
  assert.equal(nullDeadline.deadline, null);
  assert.throws(() => validateTaskEnvelope({ ...base, requested_by: 42 }), /requested_by/);
  assert.throws(() => validateTaskEnvelope({ ...base, runtime_profile: {} }), /runtime_profile/);

  const transitioned: Record<string, unknown> = {
    ...base,
    status: 'ready',
    updated_at: '2026-12-14T10:00:00.000Z',
    last_transition: { from: 'draft', to: 'ready', at: '2026-12-14T10:00:00.000Z' },
  };
  const valid = validateTaskEnvelope(transitioned) as TaskPlan;
  assert.equal(valid.status, 'ready');
  // at deve igualar updated_at; to deve igualar status; apenas pares permitidos; campos exatos.
  assert.throws(() => validateTaskEnvelope({
    ...transitioned, last_transition: { from: 'draft', to: 'ready', at: '2026-12-14T10:00:01.000Z' },
  }), /metadado de transição inconsistente/);
  assert.throws(() => validateTaskEnvelope({
    ...transitioned, last_transition: { from: 'draft', to: 'queued', at: '2026-12-14T10:00:00.000Z' },
  }), /metadado de transição inconsistente/);
  assert.throws(() => validateTaskEnvelope({
    ...transitioned,
    last_transition: { from: 'queued', to: 'ready', at: '2026-12-14T10:00:00.000Z' },
    status: 'ready',
  }), /metadado de transição inconsistente/);
  assert.throws(() => validateTaskEnvelope({
    ...transitioned,
    last_transition: { from: 'draft', to: 'ready', at: '2026-12-14T10:00:00.000Z', actor: 'someone' },
  }), /metadado de transição inconsistente/);
  const noUpdatedAt = { ...transitioned } as Record<string, unknown>;
  delete noUpdatedAt.updated_at;
  assert.throws(() => validateTaskEnvelope(noUpdatedAt), /metadado de transição inconsistente/);
});

test('plan revision applies each editable field preserving identity, workspace, draft status and created_at without mutating the input', () => {
  const base = dagPlan({
    task_id: 'task_11111111-1111-4111-8111-111111111111',
    runtime_profile: 'fixed-local-profile',
    requested_by: 'test-user',
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 60, max_model_calls: 50 },
  });
  const dependencyId = 'task_22222222-2222-4222-8222-222222222222';
  const snapshot = JSON.parse(JSON.stringify(base)) as TaskPlan;
  const assertPreserved = (revised: TaskPlan): void => {
    assert.equal(revised.task_id, base.task_id);
    assert.equal(revised.workspace_id, base.workspace_id);
    assert.equal(revised.status, 'draft');
    assert.equal(revised.created_at, base.created_at);
    assert.equal(revised.runtime_profile, 'fixed-local-profile');
    assert.equal(revised.requested_by, 'test-user');
  };

  const byObjective = buildRevisedTaskPlan(base, { objective: 'Revised objective' });
  assert.equal(byObjective.plan.objective, 'Revised objective');
  assert.deepEqual(byObjective.changed_fields, ['objective']);
  assertPreserved(byObjective.plan);

  const byRisk = buildRevisedTaskPlan(base, { risk_level: 'L3' });
  assert.equal(byRisk.plan.risk_level, 'L3');
  assert.deepEqual(byRisk.changed_fields, ['risk_level']);
  assertPreserved(byRisk.plan);

  const byAcceptance = buildRevisedTaskPlan(base, { acceptance_criteria: ['New criterion', 'Second criterion'] });
  assert.deepEqual(byAcceptance.plan.acceptance_criteria, ['New criterion', 'Second criterion']);
  assert.deepEqual(byAcceptance.changed_fields, ['acceptance_criteria']);

  const byDependencies = buildRevisedTaskPlan(base, { dependencies: [dependencyId] });
  assert.deepEqual(byDependencies.plan.dependencies, [dependencyId]);
  assert.deepEqual(byDependencies.changed_fields, ['dependencies']);
  // A lista revisada é uma cópia: mutar a saída não toca a entrada.
  byDependencies.plan.dependencies.push('task_33333333-3333-4333-8333-333333333333');
  assert.deepEqual(base.dependencies, []);

  const byLists = buildRevisedTaskPlan(base, { constraints: ['No external calls'], context_refs: ['docs/20'] });
  assert.deepEqual(byLists.plan.constraints, ['No external calls']);
  assert.deepEqual(byLists.plan.context_refs, ['docs/20']);
  assert.deepEqual(byLists.changed_fields, ['constraints', 'context_refs']);

  const byBudget = buildRevisedTaskPlan(base, { budget: { max_estimated_cost: 25.5 } });
  assert.equal(byBudget.plan.budget.max_estimated_cost, 25.5);
  assert.equal(byBudget.plan.budget.currency, 'BRL');
  assert.equal(byBudget.plan.budget.max_runtime_seconds, 60);
  // `max_model_calls` não é editável e é preservado exatamente.
  assert.equal(byBudget.plan.budget.max_model_calls, 50);
  assert.deepEqual(byBudget.changed_fields, ['budget']);

  const combined = buildRevisedTaskPlan(base, {
    objective: 'Combined revision',
    risk_level: 'L4',
    acceptance_criteria: ['Combined criterion'],
    dependencies: [dependencyId],
    constraints: ['Combined constraint'],
    context_refs: ['README.md'],
    budget: { currency: 'USD', max_runtime_seconds: 120 },
  });
  assert.deepEqual(combined.changed_fields, [
    'objective', 'risk_level', 'acceptance_criteria', 'dependencies', 'constraints', 'context_refs', 'budget',
  ]);
  assertPreserved(combined.plan);
  assert.equal(combined.plan.budget.max_model_calls, 50);
  // A entrada nunca é mutada pela projeção.
  assert.deepEqual(base, snapshot);
});

test('plan revision fails closed on non-draft state, invalid fields, identity changes and no-op revisions', () => {
  const base = dagPlan({ task_id: 'task_11111111-1111-4111-8111-111111111111' });
  const snapshot = JSON.parse(JSON.stringify(base)) as TaskPlan;
  for (const status of ['ready', 'queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled'] as const) {
    assert.throws(
      () => buildRevisedTaskPlan({ ...base, status }, { objective: 'Must not apply' }),
      /Somente planos em estado draft/, 'status: ' + status,
    );
  }
  assert.throws(() => buildRevisedTaskPlan(base, {}), /ao menos um campo editável/);
  assert.throws(() => buildRevisedTaskPlan(base, { objective: base.objective }), /não altera nenhum campo/);
  assert.throws(() => buildRevisedTaskPlan(base, { risk_level: base.risk_level }), /não altera nenhum campo/);
  assert.throws(() => buildRevisedTaskPlan(base, { budget: { max_estimated_cost: base.budget.max_estimated_cost } }), /não altera nenhum campo/);
  // Identidade/workspace/estado/perfil nunca são campos editáveis.
  for (const revision of [
    { workspace_id: 'dialogix' },
    { task_id: 'task_22222222-2222-4222-8222-222222222222' },
    { status: 'ready' },
    { created_at: '2026-01-01T00:00:00.000Z' },
    { runtime_profile: 'other-profile' },
  ]) {
    assert.throws(
      () => buildRevisedTaskPlan(base, revision as never),
      /campo não editável/, JSON.stringify(revision),
    );
  }
  assert.throws(() => buildRevisedTaskPlan(base, { objective: '   ' }), /objetivo/);
  assert.throws(() => buildRevisedTaskPlan(base, { risk_level: 'L9' }), /nível de risco/);
  assert.throws(() => buildRevisedTaskPlan(base, { acceptance_criteria: [] }), /critérios de aceite/);
  assert.throws(() => buildRevisedTaskPlan(base, { acceptance_criteria: ['ok', '  '] }), /critérios de aceite/);
  assert.throws(() => buildRevisedTaskPlan(base, { dependencies: ['not-a-task-id'] }), /Task ID inválido/);
  assert.throws(
    () => buildRevisedTaskPlan(base, { dependencies: [base.task_id] }),
    /não pode depender de si mesma/,
  );
  const dependencyId = 'task_22222222-2222-4222-8222-222222222222';
  assert.throws(() => buildRevisedTaskPlan(base, { dependencies: [dependencyId, dependencyId] }), /duplicadas/);
  assert.throws(() => buildRevisedTaskPlan(base, { constraints: [7 as never] }), /constraints/);
  assert.throws(() => buildRevisedTaskPlan(base, { context_refs: 'docs/20' as never }), /context_refs/);
  assert.throws(() => buildRevisedTaskPlan(base, { budget: {} }), /ao menos um campo de orçamento/);
  assert.throws(
    () => buildRevisedTaskPlan(base, { budget: { max_model_calls: 5 } as never }),
    /campo de orçamento não editável/,
  );
  assert.throws(() => buildRevisedTaskPlan(base, { budget: { max_estimated_cost: -1 } }), /max_estimated_cost/);
  assert.throws(() => buildRevisedTaskPlan(base, { budget: { currency: 'usd' } }), /currency/);
  assert.throws(() => buildRevisedTaskPlan(base, { budget: { max_runtime_seconds: 1.5 } }), /max_runtime_seconds/);
  // Nenhuma recusa muta a entrada.
  assert.deepEqual(base, snapshot);
});
