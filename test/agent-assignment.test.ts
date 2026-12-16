import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { DurableAgentRoster, type AgentProfile } from '../src/agent-roster.js';
import { AgentAssignments, responsibleAgent } from '../src/agent-assignment.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import { DurableRoutineRegistry } from '../src/routine-registry.js';
import { RoutineEngine } from '../src/routine-engine.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';

const execFileAsync = promisify(execFile);
const OWNER = { type: 'owner', id: 'owner-user' } as const;

function profile(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    agent_id: 'ceo', role: 'ceo', sponsor_id: 'owner-user', domain: 'gubern_owner', workspace_id: 'firmvs',
    department_id: 'board', reports_to: null, max_risk_level: 'L2', max_task_cost: 10, currency: 'USD',
    max_turns: 40, persona: 'Direto e objetivo; prioriza o que destrava o time.', ...overrides,
  };
}

function capture(cwd: string, env: NodeJS.ProcessEnv) {
  let stdout = ''; let stderr = '';
  return { io: { cwd, env, stdout: (v: string) => { stdout += v; }, stderr: (v: string) => { stderr += v; } }, out: () => ({ stdout, stderr }) };
}

async function cli(root: string, env: NodeJS.ProcessEnv, argv: string[], adapter?: () => RuntimeAdapter) {
  const c = capture(root, env);
  const code = adapter ? await runCli(argv, c.io, adapter) : await runCli(argv, c.io);
  return { code, ...c.out() };
}

/** Projeto com repositório git, um plano queued com worktree e um perfil v2 local. */
async function project(t: test.TestContext, risk = 'L1') {
  const root = await mkdtemp(join(tmpdir(), 'gubern-agent-assignment-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, 'firmvs');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(repository);
  for (const args of [['init', '--initial-branch=main'], ['config', 'user.name', 'GUBERN Test'], ['config', 'user.email', 'gubern@example.invalid']]) {
    await execFileAsync('git', args, { cwd: repository });
  }
  await writeFile(join(repository, 'README.md'), '# fixture\n');
  await execFileAsync('git', ['add', 'README.md'], { cwd: repository });
  await execFileAsync('git', ['commit', '-m', 'fixture'], { cwd: repository });
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS', default_branch: 'main',
      context_sources: ['README.md'], policy: 'agent-assignment-test', authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  const env = { GUBERN_WORKSPACE_FIRMVS: repository };
  const planned = await cli(root, env, ['plan', 'Organizar o backlog da semana', '--workspace', 'firmvs', '--risk', risk,
    '--accept', 'Backlog priorizado', '--max-cost', '5', '--currency', 'USD']);
  assert.equal(planned.code, 0, planned.stderr);
  const taskId = /Plano criado: (task_[a-f0-9-]+)/.exec(planned.stdout)![1]!;
  for (const argv of [['task', 'ready', taskId], ['task', 'queue', taskId], ['worktree', 'create', taskId]]) {
    const r = await cli(root, env, argv);
    assert.equal(r.code, 0, r.stderr);
  }
  const state = join(root, '.gubern');
  await writeFile(join(state, 'runner-profiles.yaml'), ['version: 1', 'profiles:',
    ...['v2', 'v1'].flatMap((id) => [`  - id: local-${id}`, '    executable: /usr/bin/python3', '    args: ["/workspace/worker.py"]',
      ...(id === 'v2' ? ['    protocol_version: 2'] : []),
      '    timeout_seconds: 30', '    cpu_seconds: 30', '    memory_mb: 512', '    process_limit: 32', '    file_size_mb: 16', '    max_output_bytes: 65536']), ''].join('\n'), { mode: 0o600 });
  return { root, env, state, taskId };
}

/** Adapter que só captura o que `runtime run` mandaria iniciar e para ali. */
function capturingAdapter(sink: RuntimeStartOptions[]): () => RuntimeAdapter {
  return () => ({
    start: async (options: RuntimeStartOptions) => { sink.push(options); throw new Error('captured-start'); },
  }) as unknown as RuntimeAdapter;
}

test('a task assigned to an agent runs with its persona; an unassigned task runs as before', async (t) => {
  const { root, env, state, taskId } = await project(t);
  const sink: RuntimeStartOptions[] = [];
  const plain = await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v2'], capturingAdapter(sink));
  assert.match(plain.stderr, /captured-start/);
  assert.equal(sink[0]!.prompt, undefined, 'no agent, no prompt override');

  await (await DurableAgentRoster.open(state)).register(profile(), OWNER);
  const assigned = await cli(root, env, ['agent', 'assign', taskId, 'ceo', '--as', 'owner-user']);
  assert.equal(assigned.code, 0, assigned.stderr);

  const run = await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v2'], capturingAdapter(sink));
  assert.match(run.stdout, /Agente responsável: ceo/);
  const prompt = sink[1]!.prompt!;
  assert.match(prompt, /Role: ceo \(ceo, department board\)/);
  assert.match(prompt, /Direto e objetivo/);
  assert.match(prompt, /Stop after at most 40 turns/);
  assert.match(prompt, /Organizar o backlog da semana/);
  assert.doesNotMatch(prompt, /Memory notes/, 'memory stays out while the sandbox does not declare its content sources');

  const v1 = await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v1'], capturingAdapter(sink));
  assert.match(v1.stderr, /exige um perfil de protocolo v2/);
  assert.equal(sink.length, 2, 'v1 refused before any start');
});

test('only the sponsor assigns, once, within the agent ceilings; retirement and plan drift fail closed', async (t) => {
  const { root, env, state, taskId } = await project(t, 'L3');
  const roster = await DurableAgentRoster.open(state);
  await roster.register(profile(), OWNER);
  assert.match((await cli(root, env, ['agent', 'assign', taskId, 'ceo', '--as', 'other-owner'])).stderr, /patrocinador/);
  assert.match((await cli(root, env, ['agent', 'assign', taskId, 'ceo', '--as', 'owner-user'])).stderr, /risk_above_agent_ceiling/);
  assert.match((await cli(root, env, ['agent', 'assign', taskId, 'ghost', '--as', 'owner-user'])).stderr, /desconhecido/);
  assert.match((await cli(root, env, ['agent', 'assign', taskId, '--as', 'owner-user'])).stderr, /Uso inválido/);

  assert.equal((await AgentAssignments.open(state)).assigned(taskId), null, 'refusals leave no assignment');

  // Plano L1 atribuído; depois o plano passa a pedir mais que o teto e a execução recusa.
  const second = await project(t);
  const r2 = await DurableAgentRoster.open(second.state);
  await r2.register(profile(), OWNER);
  const a2 = await AgentAssignments.open(second.state);
  await a2.assign(second.taskId, 'ceo', 'owner-user');
  await assert.rejects(a2.assign(second.taskId, 'ceo', 'owner-user'), /definitiva/);
  const planPath = join(second.state, 'plans', second.taskId + '.json');
  const plan = JSON.parse(await readFile(planPath, 'utf8'));
  plan.budget.max_estimated_cost = 50;
  await writeFile(planPath, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
  await assert.rejects(responsibleAgent(second.state, await getTaskPlan(second.state, second.taskId)), /budget_above_agent_ceiling/);
  plan.budget.max_estimated_cost = 5;
  await writeFile(planPath, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
  await r2.retire('ceo', OWNER);
  await assert.rejects(responsibleAgent(second.state, await getTaskPlan(second.state, second.taskId)), /aposentado/);
});

test('forged assignments are rejected by replay', async (t) => {
  const { state, taskId } = await project(t);
  await (await DurableAgentRoster.open(state)).register(profile(), OWNER);
  await appendLedgerEvent(state, { event_type: 'agent.task_assigned', workspace_id: 'firmvs', actor_type: 'agent', actor_id: 'ceo',
    payload: { task_id: taskId, agent_id: 'ceo', workspace: 'firmvs' } });
  await appendLedgerEvent(state, { event_type: 'agent.task_assigned', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'other-owner',
    payload: { task_id: taskId, agent_id: 'ceo', workspace: 'firmvs' } });
  const assignments = await AgentAssignments.open(state);
  assert.equal(assignments.assigned(taskId), null);
  assert.deepEqual(assignments.rejections.map((r) => r.reason), ['not_sponsor', 'not_sponsor']);
  assert.equal(await responsibleAgent(state, await getTaskPlan(state, taskId)), null);
});

test('a task fired by an agent-created routine belongs to that agent', async (t) => {
  const { state } = await project(t);
  await (await DurableAgentRoster.open(state)).register(profile(), OWNER);
  let now = new Date('2026-12-16T10:00:00.000Z');
  const registry = await DurableRoutineRegistry.open(state, { now: () => now });
  await registry.create({
    routine_id: 'weekly-review', workspace_id: 'firmvs', schedule: '0 9 * * *', time_zone: 'UTC', webhook_secret_ref: null,
    created_by_type: 'agent', created_by: 'ceo',
    template: { objective: 'Revisão semanal', acceptance_criteria: ['resumo'], constraints: [], context_refs: [], risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 } },
  });
  await registry.approve('weekly-review', 'owner-user');
  now = new Date('2026-12-17T09:01:00.000Z');
  const report = await new RoutineEngine(registry).tick(now);
  const agent = await responsibleAgent(state, await getTaskPlan(state, report.fired[0]!.task_id));
  assert.equal(agent?.agent_id, 'ceo');
});
