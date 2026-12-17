import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { listTaskPlans } from '../src/task-scheduler.js';

// C4-5 (GUB-017) — caos offline de CLI da coerência estendida a agentes,
// rotinas, memória e delegação: eventos válidos na cadeia (append direto,
// sem passar pelas validações de escrita das superfícies) apontando para
// agentes/tarefas/workspaces inexistentes têm de virar achados estáveis no
// JSON de `gubern coherence`, sem vazar texto e sem escrever nada no estado.

async function cli(root: string, argv: string[], env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, { cwd: root, env, stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; } });
  return { code, stdout, stderr };
}

function workspace(id: string) {
  return {
    id, display_name: id.toUpperCase(), kind: 'software', root_path_env: 'GUBERN_WORKSPACE_' + id.toUpperCase(),
    default_branch: 'main', context_sources: ['README.md'], policy: 'coherence-agents-chaos-test',
    authority_domain: 'product_workspace', enabled: true,
  };
}

async function project(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-coherence-agents-chaos-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null,
  }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [workspace('firmvs'), workspace('dialogix')],
  }));
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const planned = await cli(root, ['plan', 'Organizar o backlog', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Backlog priorizado'], env);
  assert.equal(planned.code, 0, planned.stderr);
  const plans = await listTaskPlans(join(root, '.gubern'));
  assert.equal(plans.length, 1);
  return { root, env, taskId: plans[0]!.task_id };
}

async function snapshot(dir: string): Promise<string> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = await Promise.all(entries.filter((e) => e.isFile()).map(async (e) => {
    const path = join(e.parentPath, e.name);
    return path + ':' + (await readFile(path, 'utf8')).length;
  }));
  return files.sort().join('\n');
}

test('coherence CLI flags dangling agent-surface references read-only, without leaking text', async (t) => {
  const { root, env, taskId } = await project(t);
  const stateDirectory = join(root, '.gubern');
  const ghostTask = 'task_99999999-9999-4999-8999-999999999999';

  await appendLedgerEvent(stateDirectory, {
    event_type: 'agent.registered', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-1',
    payload: { agent_id: 'ceo-firm', workspace_id: 'firmvs', domain: 'tenant', sponsor_id: 'owner-1', persona: 'SECRET-PERSONA-TEXT' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'agent.task_assigned', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-1',
    idempotency_key: 'agent-task-assigned:' + taskId,
    payload: { task_id: taskId, agent_id: 'ghost-agent', workspace: 'firmvs' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'agent.task_assigned', workspace_id: 'dialogix', actor_type: 'owner', actor_id: 'owner-1',
    idempotency_key: 'agent-task-assigned:' + ghostTask,
    payload: { task_id: ghostTask, agent_id: 'ceo-firm', workspace: 'dialogix' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'agent.delegation_proposed', workspace_id: 'firmvs', actor_type: 'agent', actor_id: 'ghost-agent',
    payload: {
      proposal: 'prop-aaaaaaaaaaaaaaaa', parent_task_id: taskId, request_id: 'req-1',
      from_agent: 'ghost-agent', to_agent: 'ceo-firm', objective: 'SECRET-PROPOSAL-OBJECTIVE',
    },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'routine.created', workspace_id: 'firmvs', actor_type: 'agent', actor_id: 'ghost-agent',
    payload: {
      routine_id: 'rt-ghost', workspace_id: 'firmvs', created_by_type: 'agent', created_by: 'ghost-agent',
      objective: 'SECRET-ROUTINE-OBJECTIVE',
    },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'routine.created', workspace_id: 'nowhere-ws', actor_type: 'owner', actor_id: 'owner-1',
    payload: { routine_id: 'rt-nowhere', workspace_id: 'nowhere-ws', created_by_type: 'owner', created_by: 'owner-1' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'memory.written', workspace_id: 'firmvs', actor_type: 'agent', actor_id: 'ghost-agent',
    payload: { note_id: 'note-ghost', workspace: 'firmvs', title: 'SECRET-MEMORY-TITLE' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'ceo.asked', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-1',
    payload: { conversation: 'conv-ghost', agent_id: 'ghost-agent', task_id: taskId, digest: 'SECRET-CEO-DIGEST' },
  });

  const before = await snapshot(stateDirectory);
  const result = await cli(root, ['coherence', '--output', 'json'], env);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout) as {
    read_only: boolean;
    auto_repaired: boolean;
    total_findings: number;
    agent_surface: {
      agents_checked: number; assignments_checked: number; delegation_proposals_checked: number;
      routines_checked: number; memory_writes_checked: number; ceo_conversations_checked: number;
    };
    findings: readonly { code: string; agent_id?: string; task_id?: string; workspace_id?: string }[];
  };
  assert.equal(report.read_only, true);
  assert.equal(report.auto_repaired, false);
  assert.deepEqual(report.agent_surface, {
    agents_checked: 1,
    assignments_checked: 2,
    delegations_checked: 0,
    delegation_proposals_checked: 1,
    routines_checked: 2,
    memory_writes_checked: 1,
    ceo_conversations_checked: 1,
  });

  const byCode = new Map<string, readonly { agent_id?: string; task_id?: string; workspace_id?: string }[]>();
  for (const finding of report.findings) byCode.set(finding.code, [...(byCode.get(finding.code) ?? []), finding]);
  const expectCode = (code: string): void => assert.ok(byCode.has(code), 'missing finding ' + code + ' in ' + JSON.stringify(report.findings));
  expectCode('agent_assignment_missing_agent');
  assert.ok(byCode.get('agent_assignment_missing_agent')!.some((f) => f.agent_id === 'ghost-agent' && f.task_id === taskId));
  expectCode('agent_assignment_missing_plan');
  expectCode('agent_assignment_workspace_mismatch');
  expectCode('delegation_proposal_missing_agent');
  expectCode('routine_creator_missing_agent');
  expectCode('routine_missing_workspace');
  assert.ok(byCode.get('routine_missing_workspace')!.some((f) => f.workspace_id === 'nowhere-ws'));
  expectCode('agent_memory_missing_agent');
  expectCode('ceo_conversation_missing_agent');

  for (const secret of ['SECRET-PERSONA-TEXT', 'SECRET-PROPOSAL-OBJECTIVE', 'SECRET-ROUTINE-OBJECTIVE', 'SECRET-MEMORY-TITLE', 'SECRET-CEO-DIGEST']) {
    assert.equal(result.stdout.includes(secret), false, 'leaked ' + secret);
  }
  assert.equal(await snapshot(stateDirectory), before, 'coherence wrote nothing to the state');

  const scoped = await cli(root, ['coherence', '--output', 'json', '--workspace', 'dialogix'], env);
  assert.equal(scoped.code, 0, scoped.stderr);
  const scopedReport = JSON.parse(scoped.stdout) as { findings: readonly { workspace_id?: string }[] };
  assert.ok(scopedReport.findings.every((f) => f.workspace_id === 'dialogix'));
  assert.ok(scopedReport.findings.length >= 1);
});

test('coherence CLI reports a coherent agent surface with zero findings', async (t) => {
  const { root, env, taskId } = await project(t);
  const stateDirectory = join(root, '.gubern');
  await appendLedgerEvent(stateDirectory, {
    event_type: 'agent.registered', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-1',
    payload: { agent_id: 'ceo-firm', workspace_id: 'firmvs', domain: 'tenant', sponsor_id: 'owner-1' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'agent.task_assigned', workspace_id: 'firmvs', actor_type: 'owner', actor_id: 'owner-1',
    idempotency_key: 'agent-task-assigned:' + taskId,
    payload: { task_id: taskId, agent_id: 'ceo-firm', workspace: 'firmvs' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'routine.created', workspace_id: 'firmvs', actor_type: 'agent', actor_id: 'ceo-firm',
    payload: { routine_id: 'rt-ok', workspace_id: 'firmvs', created_by_type: 'agent', created_by: 'ceo-firm' },
  });
  const result = await cli(root, ['coherence', '--output', 'json'], env);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout) as { total_findings: number; agent_surface: { agents_checked: number } };
  assert.equal(report.agent_surface.agents_checked, 1);
  assert.equal(report.total_findings, 0, result.stdout);
});
