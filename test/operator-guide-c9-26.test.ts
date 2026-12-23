import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { DurableAgentRoster } from '../src/agent-roster.js';
import { DelegationProposals } from '../src/delegation-proposals.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';
import { cli, profile, project } from './fixtures/agent-project.js';

// C9-26: cada exemplo do guia do operador (README, seção "Operator guide")
// executado num projeto temporário. briefing/org-view/coherence somente
// leitura; vault rotate só com chaves temporárias fora do projeto;
// delegation dispatch só com runtime FAKE em processo.

async function cliRoot(root: string, argv: readonly string[], env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli([...argv], {
    cwd: root,
    env,
    stdout: (value) => { stdout += value; },
    stderr: (value) => { stderr += value; },
  });
  return { code, stdout, stderr };
}

test('guia C9-26: briefing, org-view e coherence executam em projeto temporário recém-inicializado', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-operator-guide-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal((await cliRoot(root, ['init'])).code, 0);

  // briefing: --stale-after é obrigatório; vazio é sem_observacoes, nunca "saudável".
  const noStale = await cliRoot(root, ['briefing']);
  assert.equal(noStale.code, 1);
  assert.match(noStale.stderr, /--stale-after/);
  const briefing = await cliRoot(root, ['briefing', '--stale-after', '3600', '--output', 'json']);
  assert.equal(briefing.code, 0, briefing.stderr);
  const briefingJson = JSON.parse(briefing.stdout) as {
    id: string; read_only: boolean; observation: string;
    tasks: { source: string; as_of: string; total: number };
    ledger: { source: string; as_of: string };
  };
  assert.equal(briefingJson.id, 'gubern.executive-briefing.v1');
  assert.equal(briefingJson.read_only, true);
  assert.equal(briefingJson.observation, 'sem_observacoes');
  assert.equal(briefingJson.tasks.source, 'task-plans');
  assert.ok(briefingJson.tasks.as_of);
  assert.equal(briefingJson.ledger.source, 'event-ledger');
  const briefingText = await cliRoot(root, ['briefing', '--stale-after', '3600']);
  assert.equal(briefingText.code, 0);
  assert.match(briefingText.stdout, /Briefing executivo local \(somente leitura/);
  assert.match(briefingText.stdout, /fonte task-plans/);

  // org-view: texto/JSON somente leitura; HTML exige arquivo dentro do projeto e é autocontido.
  const orgText = await cliRoot(root, ['org-view', '--stale-after', '3600']);
  assert.equal(orgText.code, 0, orgText.stderr);
  assert.match(orgText.stdout, /Organization View local \(somente leitura/);
  const outside = await cliRoot(root, ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', '../fora-do-projeto.html']);
  assert.equal(outside.code, 1);
  const orgHtml = await cliRoot(root, ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', 'org-view.html']);
  assert.equal(orgHtml.code, 0, orgHtml.stderr);
  const html = await readFile(join(root, 'org-view.html'), 'utf8');
  assert.match(html, /Organization View/);
  assert.equal(/<script/i.test(html), false);
  assert.equal(/https?:\/\//i.test(html), false);

  // coherence: diagnóstico somente leitura (0 achados num projeto vazio; nunca repara).
  const coherence = await cliRoot(root, ['coherence']);
  assert.equal(coherence.code, 0, coherence.stderr);
  assert.match(coherence.stdout, /Coerência cruzada local \(somente leitura\): 0 achado\(s\)/);
  assert.match(coherence.stdout, /nenhum arquivo, evento ou estado foi criado, alterado ou reparado/);
  const coherenceJson = await cliRoot(root, ['coherence', '--output', 'json']);
  assert.equal(coherenceJson.code, 0);
  assert.equal((JSON.parse(coherenceJson.stdout) as { state_present: boolean }).state_present, true);
});

test('guia C9-26: vault rotate com chaves temporárias fora do projeto recusa sem confirmação e não apaga a chave antiga', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'gubern-operator-guide-vault-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'project');
  const workspaceRoot = join(base, 'ws-gubern');
  const keys = join(base, 'keys');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(workspaceRoot, { recursive: true });
  await mkdir(keys, { recursive: true, mode: 0o700 });
  await writeFile(join(root, 'gubern.yaml'), ['version: 1', 'workspace_registry: config/workspaces.yaml', 'state_dir: .gubern', 'default_workspace: null', ''].join('\n'));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern',
    workspaces: [{
      id: 'gubern', display_name: 'GUBERN', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_GUBERN',
      default_branch: 'main', context_sources: [], policy: 'gubern-engineering', authority_domain: 'gubern_owner', enabled: true,
    }],
  }));
  const key1 = join(keys, 'k1.key');
  const key2 = join(keys, 'k2.key');
  const envBase = { GUBERN_WORKSPACE_GUBERN: workspaceRoot };
  assert.equal((await cliRoot(root, ['vault', 'init-key', key1], envBase)).code, 0);
  assert.equal((await cliRoot(root, ['vault', 'init-key', key2], envBase)).code, 0);
  const envKey1 = { ...envBase, GUBERN_VAULT_KEY_FILE: key1 };
  assert.equal((await cliRoot(root, ['vault', 'generate', 'webhook/daily', '--workspace', 'gubern', '--domain', 'gubern_owner', '--as', 'owner-user'], envKey1)).code, 0);
  const vaultFile = join(root, '.gubern', 'vault', 'secrets.json');
  const before = await readFile(vaultFile, 'utf8');

  const refused = await cliRoot(root, ['vault', 'rotate', key2, '--as', 'owner-user'], envKey1);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /--confirm-rotate yes/);
  assert.equal(await readFile(vaultFile, 'utf8'), before);

  const rotated = await cliRoot(root, ['vault', 'rotate', key2, '--as', 'owner-user', '--confirm-rotate', 'yes'], envKey1);
  assert.equal(rotated.code, 0, rotated.stderr);
  assert.match(rotated.stdout, /recifradas/);
  assert.match(rotated.stdout, /Atualize GUBERN_VAULT_KEY_FILE/);
  await stat(key1); // a chave antiga continua existindo: o GUBERN não a apaga.

  const listed = await cliRoot(root, ['vault', 'list'], { ...envBase, GUBERN_VAULT_KEY_FILE: key2 });
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /webhook\/daily/);
});

function fakeAdapter(executed: string[]): () => RuntimeAdapter {
  let seq = 0;
  return () => ({
    start: async (options: RuntimeStartOptions) => {
      seq += 1;
      executed.push(options.task.task_id);
      return { session_id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`, task_id: options.task.task_id, replayed: false };
    },
    status: async (handle: { session_id: string }) => ({
      schema_version: 1, status: 'succeeded', duration_ms: 5, session_id: handle.session_id,
    }),
    stream: async function* (handle: { task_id: string }) {
      yield { type: 'result', result: { task_id: handle.task_id, status: 'succeeded', summary: 'Concluído via fake.', checks: [], artifacts: [], usage: {} } };
    },
  }) as unknown as RuntimeAdapter;
}

test('guia C9-26: delegation dispatch (Etapa 1) com runtime FAKE — kill switch bloqueia, repetição é replay', async (t) => {
  const fixture = await project(t);
  const OWNER = { type: 'owner', id: 'owner-user' } as const;
  const roster = await DurableAgentRoster.open(fixture.state);
  await roster.register(profile(), OWNER);
  await roster.register(profile({
    agent_id: 'cto', role: 'manager', department_id: 'engineering', reports_to: 'ceo', max_risk_level: 'L1', max_task_cost: 3,
  }), OWNER);
  assert.equal((await cli(fixture.root, fixture.env, ['agent', 'assign', fixture.taskId, 'ceo', '--as', 'owner-user'])).code, 0);
  const proposals = await DelegationProposals.open(fixture.state);
  const intake = await proposals.intake({
    parent_task_id: fixture.taskId,
    workspace_id: 'firmvs',
    from_agent: 'ceo',
    mode: 'auto',
    proposals: [{
      request_id: 'child-req-1', to_agent: 'cto', objective: 'Executar diagnóstico automatizado seguro.',
      acceptance_criteria: ['Relatório técnico validado'], constraints: [], risk_level: 'L1',
      max_estimated_cost: 2, max_runtime_seconds: 600,
    }],
  });
  const childId = intake[0]!.child_task_id!;
  assert.equal((await cli(fixture.root, fixture.env, ['worktree', 'create', childId])).code, 0);

  const executed: string[] = [];
  const killed = await cli(
    fixture.root,
    { ...fixture.env, GUBERN_DELEGATION_AUTO_DISPATCH_KILL: '1' },
    ['delegation', 'dispatch', childId, '--as', 'owner-user', '--profile', 'local-v2-closed', '--output', 'json'],
    fakeAdapter(executed),
  );
  assert.equal(killed.code, 0, killed.stderr);
  const killedJson = JSON.parse(killed.stdout) as { dispatched: unknown[]; kill_switch_active: boolean };
  assert.equal(killedJson.kill_switch_active, true);
  assert.equal(killedJson.dispatched.length, 0);
  assert.deepEqual(executed, []);

  const dispatched = await cli(
    fixture.root, fixture.env,
    ['delegation', 'dispatch', childId, '--as', 'owner-user', '--profile', 'local-v2-closed', '--output', 'json'],
    fakeAdapter(executed),
  );
  assert.equal(dispatched.code, 0, dispatched.stderr);
  const dispatchedJson = JSON.parse(dispatched.stdout) as { dispatched: Array<{ child_task_id: string }>; replayed: unknown[] };
  assert.equal(dispatchedJson.dispatched.length, 1);
  assert.equal(dispatchedJson.dispatched[0]!.child_task_id, childId);
  assert.deepEqual(executed, [childId]);

  const replay = await cli(
    fixture.root, fixture.env,
    ['delegation', 'dispatch', childId, '--as', 'owner-user', '--profile', 'local-v2-closed', '--output', 'json'],
    fakeAdapter(executed),
  );
  assert.equal(replay.code, 0, replay.stderr);
  const replayJson = JSON.parse(replay.stdout) as { dispatched: unknown[]; replayed: Array<{ child_task_id: string }> };
  assert.equal(replayJson.dispatched.length, 0);
  assert.equal(replayJson.replayed.length, 1);
  assert.deepEqual(executed, [childId]);
});
