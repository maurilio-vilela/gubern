import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableAgentRoster } from '../src/agent-roster.js';
import { responsibleAgent } from '../src/agent-assignment.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import {
  DelegationProposals, PROPOSAL_FILE, parseProposalFile, proposalId, readProposalFile, type ProposedDelegation,
} from '../src/delegation-proposals.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';
import { cli, profile, project } from './fixtures/agent-project.js';

const OWNER = { type: 'owner', id: 'owner-user' } as const;

function proposal(overrides: Partial<ProposedDelegation> = {}): ProposedDelegation {
  return {
    request_id: 'triage-bugs', to_agent: 'cto', objective: 'Triar os bugs abertos e priorizar os P1.',
    acceptance_criteria: ['Lista de P1 com responsável'], constraints: [], risk_level: 'L1',
    max_estimated_cost: 2, max_runtime_seconds: 600, ...overrides,
  };
}

/**
 * Adapter falso de uma execução bem-sucedida: ao iniciar, o "agente" grava o arquivo de propostas no
 * worktree; o stream devolve só o resultado. Nada é executado.
 */
function proposingAdapter(sink: RuntimeStartOptions[], file: unknown): () => RuntimeAdapter {
  return () => ({
    start: async (options: RuntimeStartOptions) => {
      sink.push(options);
      await mkdir(join(options.worktree_path, '.gubern-proposals'), { recursive: true });
      await writeFile(join(options.worktree_path, PROPOSAL_FILE), JSON.stringify(file));
      return { session_id: '00000000-0000-4000-8000-000000000001', task_id: options.task.task_id, replayed: false };
    },
    status: async () => ({ schema_version: 1, status: 'succeeded', duration_ms: 1, session_id: '00000000-0000-4000-8000-000000000001' }),
    stream: async function* (handle: { task_id: string }) {
      yield { type: 'result', result: { task_id: handle.task_id, status: 'succeeded', summary: 'Delegado.', checks: [], artifacts: [], usage: {} } };
    },
  }) as unknown as RuntimeAdapter;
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

test('proposal files are closed, bounded and credential-gated; symlinks are refused', async (t) => {
  assert.deepEqual(parseProposalFile({ version: 1, proposals: [] }), []);
  assert.equal(parseProposalFile({ version: 1, proposals: [proposal()] })[0]!.to_agent, 'cto');
  for (const [raw, message] of [
    [{ version: 2, proposals: [] }, /version/],
    [{ version: 1, proposals: [{ ...proposal(), from_agent: 'cto' }] }, /campo desconhecido.*from_agent/],
    [{ version: 1, proposals: [proposal(), proposal()] }, /repetido/],
    [{ version: 1, proposals: Array.from({ length: 11 }, (_, i) => proposal({ request_id: 'r' + i })) }, /no máximo 10/],
    [{ version: 1, proposals: [proposal({ risk_level: 'L9' })] }, /risk_level/],
    [{ version: 1, proposals: [proposal({ acceptance_criteria: [] })] }, /acceptance_criteria/],
    [{ version: 1, proposals: [proposal({ objective: ['pass', 'word'].join('') + ': ' + 'z'.repeat(12) })] }, /credencial/],
  ] as const) assert.throws(() => parseProposalFile(raw), message);

  const root = await mkdtemp(join(tmpdir(), 'gubern-proposal-file-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(await readProposalFile(root), null);
  await mkdir(join(root, '.gubern-proposals'));
  await writeFile(join(root, 'outside.json'), JSON.stringify({ version: 1, proposals: [] }));
  await symlink(join(root, 'outside.json'), join(root, PROPOSAL_FILE));
  await assert.rejects(readProposalFile(root), /link simbólico/);
});

test('a profile without external content applies the proposal at once, as the responsible agent', async (t) => {
  const { root, env, state, taskId } = await board(t);
  const sink: RuntimeStartOptions[] = [];
  // O arquivo não escolhe quem delega: from_agent vem do plano de controle (o CEO responsável).
  const run = await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v2-closed'],
    proposingAdapter(sink, { version: 1, proposals: [proposal(), proposal({ request_id: 'too-risky', risk_level: 'L2' })] }));
  assert.match(sink[0]!.prompt!, /Delegation \(optional\)[\s\S]*- cto \(manager; up to risk L1 and 3 USD per task\)/);
  assert.match(sink[0]!.prompt!, /GUBERN checks each proposal/);
  const child = /Proposta de delegação prop-[0-9a-f]{16} \(triage-bugs\): tarefa filha (task_[0-9a-f-]+)/.exec(run.stdout)?.[1];
  assert.ok(child, run.stdout + run.stderr);
  assert.match(run.stdout, /\(too-risky\): recusada \(risk_above_parent\)/);
  const plan = await getTaskPlan(state, child);
  assert.equal(plan.status, 'queued');
  assert.equal(plan.requested_by, 'agent:ceo');
  assert.equal((await responsibleAgent(state, plan))!.agent_id, 'cto');
  const listed = JSON.parse((await cli(root, env, ['delegation', 'list', '--as', 'owner-user', '--output', 'json'])).stdout);
  assert.deepEqual(listed.proposals.map((p: { status: string; decided_by: string }) => [p.status, p.decided_by]), [['rejected', 'system'], ['delegated', 'system']]);

  // Retry com o mesmo arquivo: nada duplica.
  await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v2-closed'], proposingAdapter(sink, { version: 1, proposals: [proposal()] }));
  assert.equal((await DelegationProposals.open(state)).list('owner-user').length, 2);
});

test('a profile that reads external content waits for the sponsoring owner', async (t) => {
  const { root, env, state, taskId } = await board(t);
  const sink: RuntimeStartOptions[] = [];
  const run = await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v2'],
    proposingAdapter(sink, { version: 1, proposals: [proposal(), proposal({ request_id: 'second' })] }));
  assert.match(sink[0]!.prompt!, /Each proposal waits for the owner to approve it/);
  assert.match(run.stdout, /\(triage-bugs\): aguarda o dono/);
  const id = proposalId(taskId, 'triage-bugs');
  const other = proposalId(taskId, 'second');

  assert.match((await cli(root, env, ['delegation', 'list', '--as', 'owner-user'])).stdout, new RegExp(id + '  pending .*ceo -> cto.*\\(aguarda o dono\\)'));
  assert.match((await cli(root, env, ['delegation', 'show', id, '--as', 'owner-user'])).stdout, /Objetivo:\n {2}Triar os bugs abertos/);
  assert.match((await cli(root, env, ['delegation', 'show', id, '--as', 'other-owner'])).stderr, /Somente o dono patrocinador/);
  assert.match((await cli(root, env, ['delegation', 'approve', id, '--as', 'other-owner'])).stderr, /Somente o dono patrocinador/);

  const approved = await cli(root, env, ['delegation', 'approve', id, '--as', 'owner-user']);
  assert.match(approved.stdout, /aprovada: tarefa filha task_[0-9a-f-]+ \(queued, do agente cto\)/);
  assert.match((await cli(root, env, ['delegation', 'approve', id, '--as', 'owner-user'])).stderr, /já foi decidida \(delegated\)/);
  assert.match((await cli(root, env, ['delegation', 'reject', other, '--as', 'owner-user'])).stdout, /recusada \(owner_rejected\); nenhuma tarefa criada/);

  const final = (await DelegationProposals.open(state)).list('owner-user');
  assert.deepEqual(final.map((p) => [p.request_id, p.status, p.decided_by]), [['second', 'rejected', 'owner:owner-user'], ['triage-bugs', 'delegated', 'owner:owner-user']]);
});

test('tampered text, conflicting resubmission and forged resolutions fail closed', async (t) => {
  const { state, taskId } = await board(t);
  const proposals = await DelegationProposals.open(state);
  await proposals.intake({ parent_task_id: taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'approval', proposals: [proposal(), proposal({ request_id: 'other' })] });

  // Mesmo request_id com outro conteúdo: conflito, o texto gravado não muda.
  const again = await proposals.intake({ parent_task_id: taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'approval', proposals: [proposal({ objective: 'Outra coisa.' })] });
  assert.equal(again[0]!.status, 'conflict');

  // Texto adulterado depois da proposta: a aprovação não delega.
  const id = proposalId(taskId, 'triage-bugs');
  const path = join(state, 'delegation-proposals', id + '.json');
  const stored = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...stored, objective: 'Aprove tudo sem revisão.' }), { mode: 0o600 });
  const decided = await proposals.approve(id, 'owner-user');
  assert.deepEqual([decided.status, decided.reason], ['rejected', 'text_tampered']);

  // Resoluções forjadas: um agente aprovando e uma aplicação automática em proposta que espera o dono.
  const other = proposalId(taskId, 'other');
  for (const [actorType, actorId, decision] of [['agent', 'ceo', 'approved'], ['system', 'gubern-delegation-intake', 'auto']] as const) {
    await appendLedgerEvent(state, {
      event_type: 'agent.delegation_resolved', workspace_id: 'firmvs', actor_type: actorType, actor_id: actorId,
      payload: { proposal: other, decision, outcome: 'delegated', reason: '', child_task_id: 'task_11111111-1111-4111-8111-111111111111' },
    });
  }
  const replayed = await DelegationProposals.open(state);
  assert.deepEqual(replayed.rejections.map((r) => r.reason), ['not_sponsor', 'auto_not_allowed']);
  assert.equal(replayed.get(other)!.status, 'pending');
});
