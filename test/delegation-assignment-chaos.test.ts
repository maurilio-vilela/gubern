import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableAgentRoster, type AgentProfile } from '../src/agent-roster.js';
import { AgentAssignments, responsibleAgent } from '../src/agent-assignment.js';
import { DelegationBook, delegatedTaskId, type DelegationRequest } from '../src/agent-delegation.js';
import { DelegationProposals, proposalId, type ProposedDelegation } from '../src/delegation-proposals.js';
import { appendLedgerEvent, type LedgerPayloadValue } from '../src/event-ledger.js';
import { getTaskPlan, saveNewTaskPlan } from '../src/task-scheduler.js';
import { cli, profile, project } from './fixtures/agent-project.js';

// C5-3 (GUB-019/GUB-017): re-sonda de caos do estado persistido de propostas de delegação e de
// atribuições. A cobertura comportamental está em test/delegation-proposals.test.ts,
// test/agent-assignment.test.ts e test/agent-delegation.test.ts; aqui só lacunas de caos:
// adulteração/ausência/permissão/symlink/corrupção do texto persistido, eventos proposed/resolved/
// task_assigned forjados em replay, ledger truncado e precedência delegação × atribuição.

const OWNER = { type: 'owner', id: 'owner-user' } as const;

function proposal(overrides: Partial<ProposedDelegation> = {}): ProposedDelegation {
  return {
    request_id: 'triage-bugs', to_agent: 'cto', objective: 'Triar os bugs abertos e priorizar os P1.',
    acceptance_criteria: ['Lista de P1 com responsável'], constraints: [], risk_level: 'L1',
    max_estimated_cost: 2, max_runtime_seconds: 600, ...overrides,
  };
}

/** CEO com um gerente direto (cto, L1, 3 USD) e a tarefa do projeto atribuída ao CEO. */
async function board(t: test.TestContext) {
  const fixture = await project(t);
  const roster = await DurableAgentRoster.open(fixture.state);
  await roster.register(profile(), OWNER);
  await roster.register(profile({ agent_id: 'cto', role: 'manager', department_id: 'engineering', reports_to: 'ceo', max_risk_level: 'L1', max_task_cost: 3 }), OWNER);
  const assigned = await cli(fixture.root, fixture.env, ['agent', 'assign', fixture.taskId, 'ceo', '--as', 'owner-user']);
  assert.equal(assigned.code, 0, assigned.stderr);
  return fixture;
}

test('proposal text chaos: tampered non-objective field, missing, loose mode, symlink and corrupt JSON all fail closed', async (t) => {
  const { state, taskId } = await board(t);
  const proposals = await DelegationProposals.open(state);
  const requests = ['r-tamper-to', 'r-missing', 'r-perm', 'r-symlink', 'r-corrupt'];
  await proposals.intake({
    parent_task_id: taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'approval',
    proposals: requests.map((request_id) => proposal({ request_id })),
  });
  const textPath = (request_id: string) => join(state, 'delegation-proposals', proposalId(taskId, request_id) + '.json');

  // Linha de base: o arquivo nasce 0600 e o texto confere pelo digest.
  assert.equal((await stat(textPath('r-tamper-to'))).mode & 0o777, 0o600);
  assert.equal((await proposals.details(proposalId(taskId, 'r-tamper-to'), 'owner-user')).text!.objective, proposal().objective);

  // Campo não-objetivo adulterado (to_agent): o digest inteiro deixa de conferir.
  const tampered = JSON.parse(await readFile(textPath('r-tamper-to'), 'utf8'));
  await writeFile(textPath('r-tamper-to'), JSON.stringify({ ...tampered, to_agent: 'ghost' }) + '\n', { mode: 0o600 });
  assert.equal((await proposals.details(proposalId(taskId, 'r-tamper-to'), 'owner-user')).text, null);
  assert.equal(proposals.get(proposalId(taskId, 'r-tamper-to'))!.status, 'pending', 'file chaos does not rewrite the ledger entry');

  await rm(textPath('r-missing'));
  await chmod(textPath('r-perm'), 0o644);
  const original = await readFile(textPath('r-symlink'), 'utf8');
  await rm(textPath('r-symlink'));
  await writeFile(join(state, 'outside-copy.json'), original, { mode: 0o600 });
  await symlink(join(state, 'outside-copy.json'), textPath('r-symlink'));
  await writeFile(textPath('r-corrupt'), 'json truncado{', { mode: 0o600 });

  const book = await DelegationBook.open(state);
  for (const request_id of requests) {
    const decided = await proposals.approve(proposalId(taskId, request_id), 'owner-user');
    assert.deepEqual([decided.status, decided.reason, decided.child_task_id], ['rejected', 'text_tampered', null], request_id);
    assert.equal(book.assignee(delegatedTaskId(taskId, request_id)), null, request_id + ': no child task');
  }
  const final = (await DelegationProposals.open(state)).list('owner-user');
  assert.deepEqual(
    final.map((p) => [p.request_id, p.status, p.reason]).sort(),
    requests.map((request_id) => [request_id, 'rejected', 'text_tampered']).sort(),
  );
});

test('forged proposed events fail closed in replay', async (t) => {
  const { state, taskId } = await board(t);
  const base = {
    parent_task_id: taskId, from_agent: 'ceo', to_agent: 'cto', risk_level: 'L1',
    max_estimated_cost: 2, max_runtime_seconds: 600, mode: 'approval', digest: '0'.repeat(64),
  };
  const forge = async (request_id: string, actor_type: string, actor_id: string, payload: Readonly<Record<string, LedgerPayloadValue>>) =>
    appendLedgerEvent(state, {
      event_type: 'agent.delegation_proposed', workspace_id: 'firmvs',
      actor_type: actor_type as 'agent' | 'owner', actor_id,
      payload: { proposal: proposalId(taskId, request_id), request_id, ...base, ...payload },
    });

  await forge('forge-owner', 'owner', 'owner-user', {}); // ator não é agente
  await forge('forge-actor', 'agent', 'cto', {}); // ator != from_agent
  await forge('forge-ghost', 'agent', 'ghost', { from_agent: 'ghost' }); // agente inexistente
  await appendLedgerEvent(state, {
    event_type: 'agent.delegation_proposed', workspace_id: 'firmvs', actor_type: 'agent', actor_id: 'ceo',
    payload: { ...base, proposal: 'prop-0000000000000000', request_id: 'forge-id' },
  }); // id não deriva de (parent, request)
  await forge('forge-mode', 'agent', 'ceo', { mode: 'turbo' }); // modo fora do enum

  const proposals = await DelegationProposals.open(state);
  await proposals.intake({ parent_task_id: taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'approval', proposals: [proposal({ request_id: 'real-one' })] });
  await forge('real-one', 'agent', 'ceo', { digest: 'f'.repeat(64) }); // duplicado com outro digest

  const replayed = await DelegationProposals.open(state);
  assert.deepEqual(replayed.rejections.map((r) => r.reason),
    ['not_agent', 'not_agent', 'agent_not_active', 'id_mismatch', 'malformed', 'duplicate']);
  for (const request_id of ['forge-owner', 'forge-actor', 'forge-ghost', 'forge-mode'])
    assert.equal(replayed.get(proposalId(taskId, request_id)), null, request_id);
  // A primeira versão vale: o texto íntegro aprova e delega normalmente.
  const decided = await replayed.approve(proposalId(taskId, 'real-one'), 'owner-user');
  assert.equal(decided.status, 'delegated');
});

test('forged resolved events fail closed in replay', async (t) => {
  const { state, taskId } = await board(t);
  const proposals = await DelegationProposals.open(state);
  const requests = ['p-other-owner', 'p-owner-auto', 'p-bad-outcome', 'p-double'];
  await proposals.intake({
    parent_task_id: taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'approval',
    proposals: requests.map((request_id) => proposal({ request_id })),
  });
  const forgedChild = 'task_11111111-1111-4111-8111-111111111111';
  const resolve = (proposal: string, actor_type: string, actor_id: string, decision: string, outcome: string) => appendLedgerEvent(state, {
    event_type: 'agent.delegation_resolved', workspace_id: 'firmvs',
    actor_type: actor_type as 'owner' | 'system', actor_id,
    payload: { proposal, decision, outcome, reason: '', child_task_id: forgedChild },
  });

  await resolve(proposalId(taskId, 'p-other-owner'), 'owner', 'other-owner', 'approved', 'delegated');
  await resolve(proposalId(taskId, 'p-owner-auto'), 'owner', 'owner-user', 'auto', 'delegated');
  await resolve(proposalId(taskId, 'p-bad-outcome'), 'owner', 'owner-user', 'approved', 'maybe');
  await resolve('prop-9999999999999999', 'owner', 'owner-user', 'approved', 'delegated');
  await proposals.reject(proposalId(taskId, 'p-double'), 'owner-user');
  await resolve(proposalId(taskId, 'p-double'), 'owner', 'owner-user', 'approved', 'delegated');

  const replayed = await DelegationProposals.open(state);
  assert.deepEqual(replayed.rejections.map((r) => r.reason),
    ['not_sponsor', 'auto_not_allowed', 'malformed', 'unknown_proposal', 'already_resolved']);
  for (const request_id of ['p-other-owner', 'p-owner-auto', 'p-bad-outcome'])
    assert.deepEqual([replayed.get(proposalId(taskId, request_id))!.status, replayed.get(proposalId(taskId, request_id))!.child_task_id],
      ['pending', null], request_id);
  assert.deepEqual([replayed.get(proposalId(taskId, 'p-double'))!.status, replayed.get(proposalId(taskId, 'p-double'))!.reason],
    ['rejected', 'owner_rejected']);
});

test('a truncated ledger diverges on live proposal and assignment instances', async (t) => {
  const { state, taskId } = await board(t);
  const proposals = await DelegationProposals.open(state);
  await proposals.intake({ parent_task_id: taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'approval', proposals: [proposal()] });
  const assignments = await AgentAssignments.open(state);

  const ledger = join(state, 'events', 'ledger.ndjson');
  const content = await readFile(ledger, 'utf8');
  const previousNewline = content.lastIndexOf('\n', content.length - 2);
  await writeFile(ledger, content.slice(0, previousNewline + 1), { mode: 0o600 });

  await assert.rejects(proposals.sync(), /divergiu/);
  await assert.rejects(assignments.sync(), /divergiu/);
});

test('forged assignment events fail closed in replay', async (t) => {
  const { state, taskId } = await project(t);
  await (await DurableAgentRoster.open(state)).register(profile(), OWNER);
  const forge = (payload: Readonly<Record<string, LedgerPayloadValue>>) => appendLedgerEvent(state, {
    event_type: 'agent.task_assigned', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-user', payload,
  });

  await forge({ task_id: 'task_nope', agent_id: 'ceo', workspace: 'firmvs' });
  await forge({ task_id: taskId, workspace: 'firmvs' }); // sem agent_id
  await forge({ task_id: taskId, agent_id: 'ghost', workspace: 'firmvs' });
  await forge({ task_id: taskId, agent_id: 'ceo', workspace: 'other-ws' });

  const assignments = await AgentAssignments.open(state);
  assert.equal(assignments.assigned(taskId), null, 'no forged assignment took effect');
  await assignments.assign(taskId, 'ceo', 'owner-user');
  await forge({ task_id: taskId, agent_id: 'ceo', workspace: 'firmvs' }); // segunda atribuição

  const replayed = await AgentAssignments.open(state);
  assert.deepEqual(replayed.rejections.map((r) => r.reason),
    ['invalid_task', 'malformed', 'agent_inactive', 'workspace_mismatch', 'already_assigned']);
  assert.equal(replayed.assigned(taskId), 'ceo', 'the legitimate assignment stands');

  // Atribuição gravada antes do registro do agente: o quadro daquele ponto não a aceita.
  const second = await project(t);
  await appendLedgerEvent(second.state, {
    event_type: 'agent.task_assigned', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-user',
    payload: { task_id: second.taskId, agent_id: 'ceo', workspace: 'firmvs' },
  });
  await (await DurableAgentRoster.open(second.state)).register(profile(), OWNER);
  const early = await AgentAssignments.open(second.state);
  assert.equal(early.assigned(second.taskId), null);
  assert.deepEqual(early.rejections.map((r) => r.reason), ['agent_inactive']);
});

test('assignment cannot claim a delegation child, and the delegate wins over a forged assignment', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-delegation-precedence-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const agent = (overrides: Partial<AgentProfile>): AgentProfile => ({
    agent_id: 'ceo', role: 'ceo', sponsor_id: 'owner-user', domain: 'tenant', workspace_id: 'gubern',
    department_id: 'board', reports_to: null, max_risk_level: 'L3', max_task_cost: 10, currency: 'USD',
    max_turns: 60, persona: '', ...overrides,
  });
  const ROOT = 'task_11111111-1111-4111-8111-111111111111';
  const roster = await DurableAgentRoster.open(state);
  await roster.register(agent({}), OWNER);
  await roster.register(agent({ agent_id: 'eng-manager', role: 'manager', department_id: 'engineering', reports_to: 'ceo', max_risk_level: 'L2', max_task_cost: 5 }), OWNER);
  await saveNewTaskPlan(state, {
    task_id: ROOT, workspace_id: 'gubern', status: 'running', dependencies: [], objective: 'Auditoria trimestral',
    context_refs: [], constraints: [], acceptance_criteria: ['relatório final'], risk_level: 'L2',
    budget: { max_estimated_cost: 6, currency: 'USD', max_runtime_seconds: 3600 }, created_at: '2026-12-16T10:00:00.000Z',
    runtime_profile: 'claude-owner-subscription',
  });
  const request: DelegationRequest = {
    parent_task_id: ROOT, request_id: 'req-1', from_agent: 'ceo', to_agent: 'eng-manager',
    objective: 'Revisar o módulo de quotas', acceptance_criteria: ['relatório'], constraints: [],
    context_refs: [], risk_level: 'L1', max_estimated_cost: 3, max_runtime_seconds: 600,
  };
  const book = await DelegationBook.open(state);
  const delegated = await book.delegate(request);
  assert.equal(delegated.status, 'delegated');
  const child = delegated.child_task_id;

  const assignments = await AgentAssignments.open(state);
  await assert.rejects(assignments.assign(child, 'ceo', 'owner-user'), /já tem responsável/);

  // Escrita direta no ledger contornando assign(): o replay aceita a atribuição isolada, mas o
  // responsável continua sendo o agente delegado — a delegação tem precedência sobre a atribuição.
  await appendLedgerEvent(state, {
    event_type: 'agent.task_assigned', workspace_id: 'gubern', actor_type: 'owner', actor_id: 'owner-user',
    payload: { task_id: child, agent_id: 'ceo', workspace: 'gubern' },
  });
  assert.equal((await AgentAssignments.open(state)).assigned(child), 'ceo');
  assert.equal((await DelegationBook.open(state)).assignee(child), 'eng-manager');
  assert.equal((await responsibleAgent(state, await getTaskPlan(state, child)))?.agent_id, 'eng-manager');
});

test('assign refuses a non-assignable plan status; currency drift fails closed at execution', async (t) => {
  const { state, taskId } = await project(t);
  await (await DurableAgentRoster.open(state)).register(profile(), OWNER);
  const planPath = join(state, 'plans', taskId + '.json');
  const plan = JSON.parse(await readFile(planPath, 'utf8'));
  const writePlan = (value: unknown) => writeFile(planPath, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });

  // Plano coerente em status não atribuível: envelope e last_transition consistentes.
  const at = '2026-12-17T12:00:00.000Z';
  await writePlan({ ...plan, status: 'cancelled', updated_at: at, last_transition: { from: plan.status, to: 'cancelled', at } });
  await assert.rejects((await AgentAssignments.open(state)).assign(taskId, 'ceo', 'owner-user'), /draft, ready ou queued/);
  assert.equal((await AgentAssignments.open(state)).assigned(taskId), null);

  await writePlan(plan);
  await (await AgentAssignments.open(state)).assign(taskId, 'ceo', 'owner-user');
  await writePlan({ ...plan, budget: { ...plan.budget, currency: 'BRL' } });
  await assert.rejects(responsibleAgent(state, await getTaskPlan(state, taskId)), /currency_mismatch/);
});
