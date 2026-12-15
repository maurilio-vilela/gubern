import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPlanDecompositionDrafts,
  evaluatePlanDecomposition,
  loadPlanDecompositionProposal,
  parsePlanDecompositionProposal,
} from '../src/plan-decomposition.js';
import type { LogicalModelRoute } from '../src/model-routing.js';

const ROUTES: readonly LogicalModelRoute[] = [
  { profile: 'architecture-planning', capability: 'high_reasoning', candidates: [], require_independent_review: true },
  { profile: 'routine-engineering', capability: 'coding_and_tool_use', candidates: [] },
];

function validProposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    objective: 'Entregar a fatia revisável',
    workspace_id: 'firmvs',
    steps: [
      {
        key: 'modelar',
        objective: 'Modelar o escopo',
        dependencies: [],
        risk_level: 'L1',
        acceptance_criteria: ['modelo revisado'],
        budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 1800 },
        logical_profile: 'architecture-planning',
      },
      {
        key: 'implementar',
        objective: 'Implementar sobre o modelo',
        dependencies: ['modelar'],
        risk_level: 'L3',
        acceptance_criteria: ['comportamento verificado'],
        budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
        logical_profile: 'routine-engineering',
      },
      {
        key: 'revisar',
        objective: 'Revisar a entrega',
        risk_level: 'L0',
        acceptance_criteria: ['revisão registrada'],
        budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
      },
    ],
    ...overrides,
  };
}

test('decomposition evaluates valid proposal with levels, overall risk and unverified capability per step', () => {
  const proposal = parsePlanDecompositionProposal(validProposal());
  const result = evaluatePlanDecomposition(proposal, ROUTES);
  assert.equal(result.objective, 'Entregar a fatia revisável');
  assert.equal(result.workspace_id, 'firmvs');
  assert.equal(result.overall_risk_level, 'L3');
  assert.equal(result.total_steps, 3);
  assert.equal(result.level_count, 2);
  assert.deepEqual(result.levels, [['modelar', 'revisar'], ['implementar']]);
  assert.deepEqual(result.steps.map((step) => step.key), ['modelar', 'revisar', 'implementar']);

  const modelar = result.steps.find((step) => step.key === 'modelar')!;
  assert.equal(modelar.level, 0);
  assert.equal(modelar.capability, 'high_reasoning');
  assert.equal(modelar.capability_support, 'unverified');
  assert.equal(modelar.require_independent_review, true);
  assert.equal(modelar.require_different_runtime_or_model, false);
  assert.equal(modelar.budget.cost_verification, 'unverified');
  assert.equal(modelar.budget.reservation, 'none');

  const revisar = result.steps.find((step) => step.key === 'revisar')!;
  assert.deepEqual(revisar.dependencies, []);
  assert.equal(revisar.logical_profile, null);
  assert.equal(revisar.capability, null);
  assert.equal(revisar.capability_support, 'absent');
  assert.equal(revisar.require_independent_review, null);
  assert.equal(revisar.require_different_runtime_or_model, null);

  assert.equal(result.dispatch_authorized, false);
  assert.equal(result.envelope_persisted, false);
  assert.equal(result.task_ids_minted, false);
});

test('decomposition does not mutate its input and returns copies', () => {
  const raw = validProposal();
  const before = structuredClone(raw);
  const proposal = parsePlanDecompositionProposal(raw);
  const result = evaluatePlanDecomposition(proposal, ROUTES);
  assert.deepEqual(raw, before);
  (result.steps[0]!.dependencies as string[]).push('revisar');
  (result.steps[0]!.acceptance_criteria as string[]).push('extra');
  assert.deepEqual(proposal.steps[0]!.dependencies, []);
  assert.equal(proposal.steps[0]!.acceptance_criteria.length, 1);
});

test('decomposition fails closed on missing objective or criteria per step', () => {
  for (const mutate of [
    (p: Record<string, any>) => { p.steps[0].objective = '   '; },
    (p: Record<string, any>) => { delete p.steps[0].objective; },
    (p: Record<string, any>) => { p.steps[0].acceptance_criteria = []; },
    (p: Record<string, any>) => { p.steps[0].acceptance_criteria = ['  ']; },
    (p: Record<string, any>) => { p.objective = ''; },
  ]) {
    const proposal = validProposal();
    mutate(proposal as any);
    assert.throws(() => parsePlanDecompositionProposal(proposal), /Proposta de decomposição inválida/);
  }
});

test('decomposition fails closed on duplicate key, unknown or self dependency, and cycle', () => {
  const duplicate = validProposal();
  (duplicate.steps as any[])[1].key = 'modelar';
  (duplicate.steps as any[])[1].dependencies = [];
  assert.throws(() => parsePlanDecompositionProposal(duplicate), /chave de passo duplicada/);

  const unknownProposal = structuredClone(validProposal());
  (unknownProposal.steps as any[])[1].dependencies = ['inexistente'];
  assert.throws(
    () => evaluatePlanDecomposition(parsePlanDecompositionProposal(unknownProposal), ROUTES),
    /dependência desconhecida/,
  );

  const self = validProposal();
  (self.steps as any[])[0].dependencies = ['modelar'];
  assert.throws(() => parsePlanDecompositionProposal(self), /depende de si mesmo/);

  const cyclic = validProposal();
  (cyclic.steps as any[])[0].dependencies = ['implementar'];
  assert.throws(
    () => evaluatePlanDecomposition(parsePlanDecompositionProposal(cyclic), ROUTES),
    /ciclo detectado/,
  );
});

test('decomposition fails closed on invalid risk, budget, unknown fields and bad top-level shape', () => {
  const cases: ((p: Record<string, any>) => void)[] = [
    (p) => { p.steps[0].risk_level = 'L9'; },
    (p) => { p.steps[0].budget = { max_estimated_cost: -1, currency: 'BRL', max_runtime_seconds: 60 }; },
    (p) => { p.steps[0].budget = { max_estimated_cost: 0, currency: 'brl', max_runtime_seconds: 60 }; },
    (p) => { p.steps[0].budget = { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 0 }; },
    (p) => { p.steps[0].budget = { max_estimated_cost: 0, currency: 'BRL' }; },
    (p) => { p.steps[0].budget.extra = 1; },
    (p) => { p.steps[0].unexpected = true; },
    (p) => { p.unexpected = true; },
    (p) => { p.version = 2; },
    (p) => { p.workspace_id = 'Firmvs_Invalid'; },
    (p) => { p.steps = []; },
    (p) => { p.steps[0].key = 'Modelar'; },
    (p) => { p.steps[0].logical_profile = 'Not A Profile'; },
  ];
  for (const mutate of cases) {
    const proposal = validProposal();
    mutate(proposal as any);
    assert.throws(() => parsePlanDecompositionProposal(proposal), /Proposta de decomposição inválida/, JSON.stringify(proposal).slice(0, 120));
  }
});

test('decomposition fails closed on uncatalogued logical profile', () => {
  const proposal = validProposal();
  (proposal.steps as any[])[0].logical_profile = 'perfil-inexistente';
  const parsed = parsePlanDecompositionProposal(proposal);
  assert.throws(() => evaluatePlanDecomposition(parsed, ROUTES), /perfil lógico não catalogado/);
});

test('materialization builds validated draft envelopes remapping dependencies by key in topological order', () => {
  const proposal = parsePlanDecompositionProposal(validProposal());
  const decomposition = evaluatePlanDecomposition(proposal, ROUTES);
  const ids = [
    'task_11111111-1111-4111-8111-111111111111',
    'task_22222222-2222-4222-8222-222222222222',
    'task_33333333-3333-4333-8333-333333333333',
  ];
  let next = 0;
  const result = buildPlanDecompositionDrafts(proposal, decomposition, () => ids[next++]!, {
    requested_by: 'test-operator',
    created_at: '2026-12-16T00:00:00.000Z',
  });

  // Ordem topológica da avaliação: modelar e revisar (nível 0), implementar (1).
  assert.deepEqual(result.steps.map((step) => step.key), ['modelar', 'revisar', 'implementar']);
  assert.deepEqual(result.task_ids_by_key, {
    modelar: ids[0],
    revisar: ids[1],
    implementar: ids[2],
  });
  assert.deepEqual(result.levels, [['modelar', 'revisar'], ['implementar']]);

  const implementar = result.plans[2]!;
  assert.equal(implementar.task_id, ids[2]);
  assert.equal(implementar.status, 'draft');
  assert.equal(implementar.workspace_id, 'firmvs');
  assert.deepEqual(implementar.dependencies, [ids[0]]);
  assert.deepEqual(implementar.context_refs, []);
  assert.deepEqual(implementar.constraints, []);
  assert.equal(implementar.requested_by, 'test-operator');
  assert.equal(implementar.created_at, '2026-12-16T00:00:00.000Z');
  assert.deepEqual(implementar.budget, {
    max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5,
  });
  assert.equal('runtime_profile' in implementar, false);
  assert.equal('cost_verification' in implementar.budget, false);

  const step = result.steps[2]!;
  assert.equal(step.status, 'draft');
  assert.equal(step.budget.cost_verification, 'unverified');
  assert.equal(step.budget.reservation, 'none');
  assert.equal(step.capability_support, 'unverified');

  // A proposta e a avaliação não foram mutadas pela construção.
  assert.deepEqual(proposal.steps[1]!.dependencies, ['modelar']);
  assert.deepEqual(decomposition.steps.find((item) => item.key === 'implementar')!.dependencies, ['modelar']);
});

test('materialization fails closed on duplicate or invalid minted identity and on mismatched evaluation, without mutating input', () => {
  const proposal = parsePlanDecompositionProposal(validProposal());
  const decomposition = evaluatePlanDecomposition(proposal, ROUTES);
  const before = structuredClone(decomposition);

  assert.throws(
    () => buildPlanDecompositionDrafts(proposal, decomposition, () => 'task_11111111-1111-4111-8111-111111111111'),
    /identidade cunhada duplicada/,
  );
  assert.throws(
    () => buildPlanDecompositionDrafts(proposal, decomposition, () => 'nao-e-task-id'),
    /identidade cunhada inválida/,
  );
  assert.throws(
    () => buildPlanDecompositionDrafts(proposal, { ...decomposition, workspace_id: 'dialogix' }, () => 'task_11111111-1111-4111-8111-111111111111'),
    /não corresponde ao workspace/,
  );
  const diverged = structuredClone(decomposition);
  (diverged.steps.find((item) => item.key === 'implementar')!.dependencies as string[])[0] = 'revisar';
  assert.throws(
    () => buildPlanDecompositionDrafts(proposal, diverged, () => 'task_11111111-1111-4111-8111-111111111111'),
    /diverge das dependências/,
  );
  assert.throws(
    () => buildPlanDecompositionDrafts(proposal, decomposition, () => 'task_11111111-1111-4111-8111-111111111111', { created_at: 'nao-data' }),
    /created_at inválido/,
  );
  assert.deepEqual(decomposition, before);
});

test('loader reads only inside the project and fails closed on outside, symlink and invalid JSON', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-decompose-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const inside = join(root, 'proposta.json');
  await writeFile(inside, JSON.stringify(validProposal()) + '\n');
  const loaded = await loadPlanDecompositionProposal(root, 'proposta.json');
  assert.equal(loaded.steps.length, 3);

  const outside = await mkdtemp(join(tmpdir(), 'gubern-decompose-out-'));
  t.after(async () => { await rm(outside, { recursive: true, force: true }); });
  const outsideFile = join(outside, 'proposta.json');
  await writeFile(outsideFile, JSON.stringify(validProposal()));
  await assert.rejects(loadPlanDecompositionProposal(root, outsideFile), /resolve para fora do projeto/);
  await assert.rejects(loadPlanDecompositionProposal(root, '../fora.json'), /não encontrada/);

  const link = join(root, 'link.json');
  await symlink(inside, link);
  await assert.rejects(loadPlanDecompositionProposal(root, 'link.json'), /arquivo regular não-symlink/);

  await writeFile(join(root, 'invalida.json'), '{nao-json');
  await assert.rejects(loadPlanDecompositionProposal(root, 'invalida.json'), /JSON inválido/);

  await mkdir(join(root, 'pasta'));
  await assert.rejects(loadPlanDecompositionProposal(root, 'pasta'), /arquivo regular não-symlink/);

  // O arquivo lido permanece byte-idêntico e nenhum estado foi criado.
  assert.equal(await stat(inside).then((info) => info.isFile()), true);
  await assert.rejects(stat(join(root, '.gubern')));
});
