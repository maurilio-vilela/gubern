import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DurableAgentRoster, type AgentProfile } from '../src/agent-roster.js';
import { DelegationBook } from '../src/agent-delegation.js';
import {
  DELEGATION_PROPOSED_EVENT,
  DELEGATION_RESOLVED_EVENT,
  DelegationProposals,
  proposalId,
  type ProposedDelegation,
} from '../src/delegation-proposals.js';
import {
  DELEGATION_AUTO_DISPATCH_KILL_ENV,
  DELEGATION_DISPATCHED_EVENT,
  DELEGATION_DISPATCH_REFUSED_EVENT,
  DelegationAutoDispatcher,
  DelegationDispatchLedger,
  delegationDispatchId,
  isGlobalKillSwitchActive,
  resolveWorkspaceAutoDispatchPolicy,
  type DelegationAutoDispatchConfig,
  type DelegationDispatchExecutor,
} from '../src/delegation-auto-dispatch.js';
import { DurableOwnerQuotaGate } from '../src/durable-owner-quota.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import { getTaskPlan, type TaskPlan } from '../src/task-scheduler.js';
import {
  GUBERN_RUNTIME_PROTOCOL,
  saveRuntimeSessionRecord,
  type RuntimeSessionRecord,
} from '../src/runtime-session.js';
import { cli, profile, project } from './fixtures/agent-project.js';

// AUTO-09 (Frente 191-AUTO): pina diretamente os ramos não cobertos de
// src/delegation-auto-dispatch.ts (86,80% na medição da Frente 186-AUTO).
// SOMENTE TESTES — módulo sob o gate GUB-012/013 (ADR-0048); nenhum src/ tocado.

const OWNER = { type: 'owner', id: 'owner-user' } as const;
const WORKSPACE = 'firmvs';
const ENABLED: DelegationAutoDispatchConfig = {
  global_kill_switch: false,
  workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } },
};

function makeProposal(overrides: Partial<ProposedDelegation> = {}): ProposedDelegation {
  return {
    request_id: 'child-req-1',
    to_agent: 'cto',
    objective: 'Executar diagnóstico automatizado seguro.',
    acceptance_criteria: ['Relatório técnico validado'],
    constraints: [],
    risk_level: 'L1',
    max_estimated_cost: 2,
    max_runtime_seconds: 600,
    ...overrides,
  };
}

async function overwritePlan(stateDirectory: string, plan: TaskPlan): Promise<void> {
  await writeFile(join(stateDirectory, 'plans', plan.task_id + '.json'), JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
}

async function setupDelegatedFixture(t: test.TestContext, options: {
  readonly proposals?: readonly ProposedDelegation[];
  readonly parentRisk?: string;
  readonly ctoOverrides?: Partial<AgentProfile>;
  readonly ctoActor?: { readonly type: 'owner'; readonly id: string };
} = {}) {
  const fixture = options.parentRisk
    ? await project(t, options.parentRisk)
    : await project(t);
  const roster = await DurableAgentRoster.open(fixture.state);
  await roster.register(profile(), OWNER);
  const ctoProfile = profile({
    agent_id: 'cto',
    role: 'manager',
    department_id: 'engineering',
    reports_to: 'ceo',
    max_risk_level: 'L1',
    max_task_cost: 3,
    ...options.ctoOverrides,
  });
  await roster.register(ctoProfile, options.ctoActor ?? OWNER);
  assert.equal((await cli(fixture.root, fixture.env, ['agent', 'assign', fixture.taskId, 'ceo', '--as', 'owner-user'])).code, 0);

  const proposals = await DelegationProposals.open(fixture.state);
  const intake = await proposals.intake({
    parent_task_id: fixture.taskId,
    workspace_id: WORKSPACE,
    from_agent: 'ceo',
    mode: 'auto',
    proposals: options.proposals ?? [makeProposal()],
  });
  const childIds: string[] = [];
  for (const outcome of intake) {
    if (outcome.child_task_id) childIds.push(outcome.child_task_id);
  }
  return { ...fixture, childIds, proposalIds: intake.map((i) => i.proposal_id) };
}

function spyExecutor(executed: string[]): DelegationDispatchExecutor {
  return async (candidate) => {
    executed.push(candidate.child_task_id);
    return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000042' };
  };
}

test('AUTO-09 política pura: kill switch vence sempre; limites inválidos viram invalid_policy; defaults 2/2', () => {
  const enabledWs = { [WORKSPACE]: { enabled: true } };

  // Kill switch por config e por ambiente (com trim/caixa) precedem workspace habilitado
  assert.deepEqual(
    resolveWorkspaceAutoDispatchPolicy({ global_kill_switch: true, workspaces: enabledWs }, WORKSPACE, {}),
    { allowed: false, reason: 'global_kill_switch', max_dispatches_per_tick: 0, max_concurrent_children: 0 },
  );
  assert.equal(
    resolveWorkspaceAutoDispatchPolicy(
      { global_kill_switch: false, workspaces: enabledWs }, WORKSPACE,
      { [DELEGATION_AUTO_DISPATCH_KILL_ENV]: '  YES ' },
    ).reason,
    'global_kill_switch',
  );
  // Valores que não ligam o interruptor seguem o fluxo normal
  assert.equal(
    resolveWorkspaceAutoDispatchPolicy(
      { global_kill_switch: false, workspaces: enabledWs }, WORKSPACE,
      { [DELEGATION_AUTO_DISPATCH_KILL_ENV]: '0' },
    ).allowed,
    true,
  );

  // Limites fora do conjunto fechado 1..10 (zero, acima do teto, fracionário, NaN) recusam fechado
  for (const bad of [
    { max_dispatches_per_tick: 0 },
    { max_dispatches_per_tick: 11 },
    { max_dispatches_per_tick: 1.5 },
    { max_dispatches_per_tick: Number.NaN },
    { max_concurrent_children: 0 },
    { max_concurrent_children: 99 },
  ]) {
    const resolved = resolveWorkspaceAutoDispatchPolicy(
      { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, ...bad } } },
      WORKSPACE, {},
    );
    assert.deepEqual(
      resolved,
      { allowed: false, reason: 'invalid_policy', max_dispatches_per_tick: 0, max_concurrent_children: 0 },
      `limite inválido ${JSON.stringify(bad)}`,
    );
  }

  // Habilitado sem limites explícitos usa os defaults do módulo; desabilitado/ausente recusa
  assert.deepEqual(
    resolveWorkspaceAutoDispatchPolicy({ global_kill_switch: false, workspaces: enabledWs }, WORKSPACE, {}),
    { allowed: true, reason: 'enabled', max_dispatches_per_tick: 2, max_concurrent_children: 2 },
  );
  assert.equal(
    resolveWorkspaceAutoDispatchPolicy({ global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: false } } }, WORKSPACE, {}).reason,
    'workspace_disabled',
  );
  assert.equal(resolveWorkspaceAutoDispatchPolicy(undefined, WORKSPACE, {}).reason, 'workspace_disabled');
});

test('AUTO-09 guardas do operador e tetos rechecados: dono inválido, tarefa ausente, status/origem/workspace e tetos de risco/moeda/custo/runtime', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: { global_kill_switch: false, workspaces: {} },
    executor: spyExecutor(executed),
  });
  const original = await getTaskPlan(fixture.state, childId);
  const parent = await getTaskPlan(fixture.state, fixture.taskId);

  // Dono inválido (vazio, maiúscula/espaço, 65 chars, não-string) lança erro estável PT antes de qualquer efeito
  for (const badOwner of ['', 'Owner User', 'a'.repeat(65), 42, null] as unknown[]) {
    await assert.rejects(
      () => dispatcher.dispatchByOperator({ owner_id: badOwner as string, task_id: childId }),
      /Identidade do dono inválida para despacho de delegação\./,
    );
  }
  assert.deepEqual(executed, []);

  // Alvo inexistente: recusa task_not_found nomeada (com e sem filtro de workspace), sem executar
  const missingWithWs = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: 'missing-task-1', workspace_id: WORKSPACE });
  assert.deepEqual(missingWithWs.refused, [{
    child_task_id: 'missing-task-1', proposal_id: null, workspace_id: WORKSPACE, reason: 'task_not_found',
  }]);
  const missingNoWs = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: 'missing-task-1' });
  assert.equal(missingNoWs.refused[0]?.reason, 'task_not_found');
  assert.equal(missingNoWs.refused[0]?.workspace_id, '');
  assert.deepEqual(executed, []);

  // requested_by adulterado: deixa de ser filha de delegação válida
  await overwritePlan(fixture.state, { ...original, requested_by: 'owner-user' });
  const notDelegated = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(notDelegated.refused[0]?.reason, 'not_delegated_child');
  assert.equal(notDelegated.refused[0]?.proposal_id, null);

  // Status diferente de queued nunca despacha pela Etapa 1
  await overwritePlan(fixture.state, { ...original, status: 'ready' });
  const notQueued = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(notQueued.refused[0]?.reason, 'status_not_queued');
  const refusedEvents = (await readEventLedger(fixture.state))
    .map((r) => r.event)
    .filter((e) => e.event_type === DELEGATION_DISPATCH_REFUSED_EVENT);
  assert.equal(
    refusedEvents.some((e) => e.payload.child_task_id === childId && e.payload.reason === 'status_not_queued'),
    true,
    'a recusa fica auditável no Event Ledger',
  );

  // Workspace do plano divergente do workspace do destinatário
  await overwritePlan(fixture.state, { ...original, workspace_id: 'other-ws' });
  const wsMismatch = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(wsMismatch.refused[0]?.reason, 'workspace_mismatch');

  // Teto de risco: plano L2 contra delegação/destinatário L1
  await overwritePlan(fixture.state, { ...original, risk_level: 'L2' });
  const riskExceeded = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(riskExceeded.refused[0]?.reason, 'ceiling_risk_exceeded');

  // Teto de moeda divergente
  await overwritePlan(fixture.state, { ...original, budget: { ...original.budget, currency: 'EUR' } });
  const currencyMismatch = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(currencyMismatch.refused[0]?.reason, 'ceiling_currency_mismatch');

  // Teto de custo acima do declarado e do teto do destinatário
  await overwritePlan(fixture.state, { ...original, budget: { ...original.budget, max_estimated_cost: 999 } });
  const costExceeded = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(costExceeded.refused[0]?.reason, 'ceiling_cost_exceeded');

  // Runtime acima do runtime da mãe
  await overwritePlan(fixture.state, {
    ...original,
    budget: { ...original.budget, max_runtime_seconds: parent.budget.max_runtime_seconds + 60 },
  });
  const runtimeExceeded = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(runtimeExceeded.refused[0]?.reason, 'ceiling_runtime_exceeded');

  assert.deepEqual(executed, [], 'nenhuma recusa pode chegar ao executor');
});

test('AUTO-09 teto de risco da mãe rechecado no despacho (plano adulterado para L1 depois da delegação L2)', async (t) => {
  const fixture = await setupDelegatedFixture(t, {
    parentRisk: 'L2',
    ctoOverrides: { max_risk_level: 'L2' },
    proposals: [makeProposal({ request_id: 'risky-child', risk_level: 'L2', max_estimated_cost: 1 })],
  });
  const childId = fixture.childIds[0]!;
  const parent = await getTaskPlan(fixture.state, fixture.taskId);
  assert.equal(parent.risk_level, 'L2');

  // Mãe rebaixada no arquivo do plano: o risco da filha (L2) passa a exceder o da mãe no instante do despacho
  await overwritePlan(fixture.state, { ...parent, risk_level: 'L1' });

  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(result.refused[0]?.reason, 'ceiling_risk_exceeded');
  assert.deepEqual(executed, []);
});

test('AUTO-09 autoridade divergente: destinatário patrocinado por outro dono recusa por authority_domain_mismatch', async (t) => {
  const fixture = await setupDelegatedFixture(t, {
    ctoOverrides: { sponsor_id: 'other-owner' },
    ctoActor: { type: 'owner', id: 'other-owner' },
  });
  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchTick();
  assert.equal(result.refused.some((r) => r.child_task_id === fixture.childIds[0] && r.reason === 'authority_domain_mismatch'), true);
  assert.deepEqual(executed, []);
});

test('AUTO-09 replay do ledger: lote malformado, campo ausente e proposta de outra filha rejeitam; despacho válido entra e getByDispatchId o encontra', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  const propId = fixture.proposalIds[0]!;
  const dispId = delegationDispatchId(propId, childId);

  // Filha por delegação direta no livro (sem proposta): o despacho não tem proposta aplicada
  const book = await DelegationBook.open(fixture.state);
  const direct = await book.delegate({
    parent_task_id: fixture.taskId,
    request_id: 'direct-ledger',
    from_agent: 'ceo',
    to_agent: 'cto',
    objective: 'Filha criada direto pelo livro, sem proposta.',
    acceptance_criteria: ['ok'],
    constraints: [],
    context_refs: [],
    risk_level: 'L1',
    max_estimated_cost: 1,
    max_runtime_seconds: 600,
  });
  assert.equal(direct.status, 'delegated');
  const directChildId = direct.status === 'delegated' ? direct.child_task_id : '';

  const basePayload = {
    dispatch_id: dispId,
    proposal_id: propId,
    child_task_id: childId,
    parent_task_id: fixture.taskId,
    from_agent: 'ceo',
    to_agent: 'cto',
    risk_level: 'L1',
    max_estimated_cost: 2,
    currency: 'USD',
    stage: 'tick',
    batch_index: 1,
    batch_limit: 2,
  };
  const forgedSystem = {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'system',
    actor_id: 'gubern-delegation-supervisor',
  } as const;

  // batch_index fora do conjunto seguro => malformed
  await appendLedgerEvent(fixture.state, { ...forgedSystem, payload: { ...basePayload, batch_index: 0 } });
  // campo currency ausente => o replay cai no catch e vira malformed
  const { currency: _omitted, ...withoutCurrency } = basePayload;
  await appendLedgerEvent(fixture.state, { ...forgedSystem, payload: withoutCurrency });
  // proposta válida, mas de outra filha => proposal_not_applied
  await appendLedgerEvent(fixture.state, {
    ...forgedSystem,
    payload: {
      ...basePayload,
      dispatch_id: delegationDispatchId(propId, directChildId),
      child_task_id: directChildId,
      max_estimated_cost: 1,
    },
  });

  const audit = await DelegationDispatchLedger.open(fixture.state);
  assert.deepEqual(audit.rejections.map((r) => r.reason), ['malformed', 'malformed', 'proposal_not_applied']);
  assert.equal(audit.getByChild(childId), null);
  assert.equal(audit.getByDispatchId(dispId), null);

  // A filha do livro direto, sem proposta aplicada, é recusada pelo dispatcher (618)
  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: { global_kill_switch: false, workspaces: {} },
    executor: spyExecutor(executed),
  });
  const directRefusal = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: directChildId });
  assert.equal(directRefusal.refused[0]?.reason, 'proposal_not_applied');
  assert.equal(directRefusal.refused[0]?.proposal_id, null);
  assert.deepEqual(executed, []);

  // Despacho válido da filha com proposta entra no livro e é achado por dispatch_id
  const dispatched = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(dispatched.dispatched.length, 1);
  assert.deepEqual(executed, [childId]);

  const reopened = await DelegationDispatchLedger.open(fixture.state);
  const byDispatch = reopened.getByDispatchId(dispId);
  assert.equal(byDispatch?.child_task_id, childId);
  assert.equal(byDispatch?.stage, 'operator');
  assert.equal(byDispatch?.actor_type, 'owner');
  assert.equal(byDispatch?.batch_index, 1);
  assert.equal(reopened.getByChild(childId)?.dispatch_id, dispId);
  assert.equal(reopened.getByDispatchId('disp-' + '0'.repeat(24)), null);
});

test('AUTO-09 proposta aplicada sem digest no ledger recusa como proposal_not_applied nomeando a proposta', async (t) => {
  const fixture = await setupDelegatedFixture(t, { proposals: [] });
  const book = await DelegationBook.open(fixture.state);
  const direct = await book.delegate({
    parent_task_id: fixture.taskId,
    request_id: 'forged-digest',
    from_agent: 'ceo',
    to_agent: 'cto',
    objective: 'Filha com proposta forjada sem digest.',
    acceptance_criteria: ['ok'],
    constraints: [],
    context_refs: [],
    risk_level: 'L1',
    max_estimated_cost: 2,
    max_runtime_seconds: 600,
  });
  assert.equal(direct.status, 'delegated');
  const childId = direct.status === 'delegated' ? direct.child_task_id : '';
  const forgedPropId = proposalId(fixture.taskId, 'forged-digest');

  await appendLedgerEvent(fixture.state, {
    event_type: DELEGATION_PROPOSED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'agent',
    actor_id: 'ceo',
    payload: {
      proposal: forgedPropId,
      parent_task_id: fixture.taskId,
      request_id: 'forged-digest',
      from_agent: 'ceo',
      to_agent: 'cto',
      risk_level: 'L1',
      max_estimated_cost: 2,
      max_runtime_seconds: 600,
      mode: 'auto',
      digest: '',
    },
  });
  await appendLedgerEvent(fixture.state, {
    event_type: DELEGATION_RESOLVED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'system',
    actor_id: 'gubern-delegation-intake',
    payload: {
      proposal: forgedPropId,
      decision: 'auto',
      outcome: 'delegated',
      reason: '',
      child_task_id: childId,
    },
  });

  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(result.refused[0]?.reason, 'proposal_not_applied');
  assert.equal(result.refused[0]?.proposal_id, forgedPropId);
  assert.deepEqual(executed, []);
});

test('AUTO-09 integridade estrutural do texto: arquivo permissivo, ausente, diretório no lugar e oversized recusam como proposal_text_tampered', async (t) => {
  const fixture = await setupDelegatedFixture(t, {
    proposals: [
      makeProposal({ request_id: 'r-mode', max_estimated_cost: 1, objective: 'Texto um.' }),
      makeProposal({ request_id: 'r-missing', max_estimated_cost: 1, objective: 'Texto dois.' }),
      makeProposal({ request_id: 'r-dir', max_estimated_cost: 1, objective: 'Texto três.' }),
      makeProposal({ request_id: 'r-big', max_estimated_cost: 1, objective: 'Texto quatro.' }),
    ],
  });
  assert.equal(fixture.childIds.length, 4);
  const fileOf = (index: number) => join(fixture.state, 'delegation-proposals', fixture.proposalIds[index]! + '.json');

  await chmod(fileOf(0), 0o644);
  await rm(fileOf(1));
  await rm(fileOf(2));
  await mkdir(fileOf(2));
  await writeFile(fileOf(3), 'x'.repeat(70_000), { mode: 0o600 });

  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 10, max_concurrent_children: 10 } } },
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchTick();
  assert.deepEqual(executed, []);
  assert.equal(result.dispatched.length, 0);
  assert.deepEqual(
    result.refused.map((r) => r.reason).sort(),
    ['proposal_text_tampered', 'proposal_text_tampered', 'proposal_text_tampered', 'proposal_text_tampered'],
  );
  assert.deepEqual(new Set(result.refused.map((r) => r.child_task_id)), new Set(fixture.childIds));
});

test('AUTO-09 sessão prévia concluída/ativa da filha sem reivindicação vira replay, nunca nova execução', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;

  // Registro v1 válido de sessão já concluída para a filha, gravado pela API que
  // valida o formato (saveRuntimeSessionRecord) — nenhuma reivindicação de despacho.
  await saveRuntimeSessionRecord(fixture.state, {
    schema_version: 1,
    protocol: GUBERN_RUNTIME_PROTOCOL,
    session_id: '00000000-0000-4000-8000-0000000000aa',
    task_id: childId,
    workspace_id: WORKSPACE,
    profile_id: 'local-v1',
    command_sha256: '0'.repeat(64),
    status: 'succeeded',
    started_at: new Date().toISOString(),
  } as unknown as RuntimeSessionRecord);

  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchTick();
  assert.equal(result.dispatched.length, 0);
  assert.equal(result.replayed.length, 1);
  assert.equal(result.replayed[0]?.child_task_id, childId);
  assert.deepEqual(executed, []);
});

test('AUTO-09 reivindicação idêntica já presente no ledger (ator forjado) vira replay sem executar [duplicate:true]', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  const propId = fixture.proposalIds[0]!;
  const dispId = delegationDispatchId(propId, childId);

  // Mesmo payload que a reivindicação do tick produziria, mas ator agent: o replay do
  // livro rejeita (actor_not_allowed) e a candidata segue elegível; o append idempotente
  // devolve duplicate:true e o executor nunca roda.
  await appendLedgerEvent(fixture.state, {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'agent',
    actor_id: 'ceo',
    idempotency_key: 'delegation-dispatched:' + dispId,
    payload: {
      dispatch_id: dispId,
      proposal_id: propId,
      child_task_id: childId,
      parent_task_id: fixture.taskId,
      from_agent: 'ceo',
      to_agent: 'cto',
      risk_level: 'L1',
      max_estimated_cost: 2,
      currency: 'USD',
      stage: 'tick',
      batch_index: 1,
      batch_limit: 2,
    },
  });

  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchTick();
  assert.equal(result.dispatched.length, 0);
  assert.equal(result.replayed.length, 1);
  assert.equal(result.replayed[0]?.dispatch_id, dispId);
  assert.deepEqual(executed, []);
});

test('AUTO-09 reivindicação com a mesma chave e conteúdo diferente vira replay pelo erro de idempotência, sem executar', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  const propId = fixture.proposalIds[0]!;
  const dispId = delegationDispatchId(propId, childId);

  await appendLedgerEvent(fixture.state, {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'agent',
    actor_id: 'ceo',
    idempotency_key: 'delegation-dispatched:' + dispId,
    payload: {
      dispatch_id: dispId,
      proposal_id: propId,
      child_task_id: childId,
      parent_task_id: fixture.taskId,
      from_agent: 'ceo',
      to_agent: 'cto',
      risk_level: 'L1',
      max_estimated_cost: 99,
      currency: 'USD',
      stage: 'tick',
      batch_index: 1,
      batch_limit: 2,
    },
  });

  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchTick();
  assert.equal(result.dispatched.length, 0);
  assert.equal(result.replayed.length, 1);
  assert.equal(result.replayed[0]?.dispatch_id, dispId);
  assert.deepEqual(executed, []);
});

test('AUTO-09 falha não-idempotente ao reivindicar sobe como erro (não vira replay nem executa)', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const eventsDir = join(fixture.state, 'events');
  const executed: string[] = [];

  // O gate de quota é o gancho determinístico entre a avaliação e a reivindicação:
  // ele torna o diretório de eventos somente leitura antes do append da reivindicação.
  const quotaGate = {
    canStart: async () => {
      await chmod(eventsDir, 0o500);
      return { allowed: true };
    },
  } as unknown as DurableOwnerQuotaGate;

  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    quotaGate,
    quotaProfileId: 'owner-sub',
    executor: spyExecutor(executed),
  });
  try {
    await assert.rejects(
      () => dispatcher.dispatchTick(),
      (error: unknown) => error instanceof Error && !/Idempotency key já utilizada/.test(error.message),
    );
  } finally {
    await chmod(eventsDir, 0o700);
  }
  assert.deepEqual(executed, []);
  const dispatchedEvents = (await readEventLedger(fixture.state))
    .filter((r) => r.event.event_type === DELEGATION_DISPATCHED_EVENT);
  assert.equal(dispatchedEvents.length, 0);
});

test('AUTO-09 livro de despachos sincronizado diverge quando o ledger perde a cauda (erro estável, sem mutação silenciosa)', async (t) => {
  const fixture = await project(t);
  const ledger = await DelegationDispatchLedger.open(fixture.state);
  const ledgerPath = join(fixture.state, 'events', 'ledger.ndjson');
  const lines = (await readFile(ledgerPath, 'utf8')).split('\n').filter((line) => line.length > 0);
  assert.equal(lines.length >= 2, true);
  await writeFile(ledgerPath, lines.slice(0, -1).join('\n') + '\n');
  await assert.rejects(
    () => ledger.sync(),
    /Event Ledger divergiu do livro de despachos de delegação já sincronizado\./,
  );
});

// C9-01 (Frente 218-AUTO): revisão adversarial de delegation-auto-dispatch x ADR-0048.

test('C9-01 kill switch: o nome documentado no ADR-0048/docs (GUBERN_DELEGATION_AUTO_DISPATCH_KILL) também desliga', () => {
  const DOCUMENTED_KILL_ENV = 'GUBERN_DELEGATION_AUTO_DISPATCH_KILL';
  const config: DelegationAutoDispatchConfig = { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true } } };
  for (const on of ['1', 'true', ' TRUE ', 'yes', 'on']) {
    assert.equal(isGlobalKillSwitchActive(config, { [DOCUMENTED_KILL_ENV]: on }), true, DOCUMENTED_KILL_ENV + '=' + JSON.stringify(on));
  }
  for (const off of ['0', 'false', '', 'off']) {
    assert.equal(isGlobalKillSwitchActive(config, { [DOCUMENTED_KILL_ENV]: off }), false, DOCUMENTED_KILL_ENV + '=' + JSON.stringify(off));
  }
  // Os dois nomes: qualquer um ligado vence (o nome legado do código segue valendo).
  assert.equal(isGlobalKillSwitchActive(config, { [DELEGATION_AUTO_DISPATCH_KILL_ENV]: '0', [DOCUMENTED_KILL_ENV]: '1' }), true);
  assert.equal(isGlobalKillSwitchActive(config, { [DELEGATION_AUTO_DISPATCH_KILL_ENV]: '1', [DOCUMENTED_KILL_ENV]: '0' }), true);
  assert.equal(
    resolveWorkspaceAutoDispatchPolicy(config, WORKSPACE, { [DOCUMENTED_KILL_ENV]: '1' }).reason,
    'global_kill_switch',
  );
});

test('C9-01 kill switch documentado bloqueia Etapa 1 e Etapa 2 sem executar ninguém', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    env: { GUBERN_DELEGATION_AUTO_DISPATCH_KILL: '1' },
    executor: spyExecutor(executed),
  });
  const tick = await dispatcher.dispatchTick();
  assert.equal(tick.kill_switch_active, true);
  assert.deepEqual(tick.dispatched, []);
  assert.deepEqual(tick.replayed, []);
  assert.deepEqual(tick.refused, []);
  const operator = await dispatcher.dispatchByOperator({ owner_id: 'owner-user' });
  assert.equal(operator.kill_switch_active, true);
  assert.deepEqual(operator.dispatched, []);
  assert.deepEqual(executed, []);
});

test('C9-01 tetos da mãe: plano pai ausente do estado recusa fechado (nunca despacha sem rechecar risco/tempo da mãe)', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  await rm(join(fixture.state, 'plans', fixture.taskId + '.json'));
  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: ENABLED,
    executor: spyExecutor(executed),
  });
  const result = await dispatcher.dispatchTick();
  assert.deepEqual(result.dispatched, []);
  assert.deepEqual(executed, []);
  assert.deepEqual(
    result.refused.map((r) => ({ child_task_id: r.child_task_id, reason: r.reason })),
    [{ child_task_id: childId, reason: 'ceiling_parent_not_found' }],
  );
  const refusals = (await readEventLedger(fixture.state))
    .filter((r) => r.event.event_type === DELEGATION_DISPATCH_REFUSED_EVENT
      && r.event.payload.child_task_id === childId
      && r.event.payload.reason === 'ceiling_parent_not_found');
  assert.equal(refusals.length, 1);
});
