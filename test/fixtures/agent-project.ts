import assert from 'node:assert/strict';
import type test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../../src/cli.js';
import type { AgentProfile } from '../../src/agent-roster.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../../src/runtime-adapter.js';

// Fixture compartilhada pelos testes de agentes: projeto com git, plano queued com worktree e perfis
// runner locais (v1, v2 e v2 com external_content: none). Nenhum worker real é iniciado.

const execFileAsync = promisify(execFile);

export function profile(overrides: Partial<AgentProfile> = {}): AgentProfile {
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

export async function cli(root: string, env: NodeJS.ProcessEnv, argv: string[], adapter?: () => RuntimeAdapter) {
  const c = capture(root, env);
  const code = adapter ? await runCli(argv, c.io, adapter) : await runCli(argv, c.io);
  return { code, ...c.out() };
}

/** Projeto com repositório git, um plano queued com worktree e perfis locais v1, v2 e v2 sem conteúdo externo. */
export async function project(t: test.TestContext, risk = 'L1') {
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
    ...['v2', 'v1', 'v2-closed'].flatMap((id) => [`  - id: local-${id}`, '    executable: /usr/bin/python3', '    args: ["/workspace/worker.py"]',
      ...(id.startsWith('v2') ? ['    protocol_version: 2'] : []),
      ...(id === 'v2-closed' ? ['    external_content: none'] : []),
      '    timeout_seconds: 30', '    cpu_seconds: 30', '    memory_mb: 512', '    process_limit: 32', '    file_size_mb: 16', '    max_output_bytes: 65536']), ''].join('\n'), { mode: 0o600 });
  return { root, env, state, taskId };
}

/** Adapter que só captura o que `runtime run` mandaria iniciar e para ali. */
export function capturingAdapter(sink: RuntimeStartOptions[]): () => RuntimeAdapter {
  return () => ({
    start: async (options: RuntimeStartOptions) => { sink.push(options); throw new Error('captured-start'); },
  }) as unknown as RuntimeAdapter;
}
