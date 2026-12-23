import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { DurableAgentRoster } from '../src/agent-roster.js';
import { DelegationProposals } from '../src/delegation-proposals.js';
import {
  DELEGATION_AUTO_DISPATCH_FILE, enabledAutoDispatchWorkspaces, loadDelegationAutoDispatchConfig, parseDelegationAutoDispatchConfig,
} from '../src/delegation-auto-dispatch-config.js';
import { DurableOwnerQuotaGate } from '../src/durable-owner-quota.js';
import { readEventLedger } from '../src/event-ledger.js';
import { listManagedWorktrees } from '../src/worktree-manager.js';
import { parse } from 'yaml';
import type { OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';
import { cli, profile, project } from './fixtures/agent-project.js';

const OWNER = { type: 'owner', id: 'owner-user' } as const;
const OWNER_PROFILE = {
  id: 'owner-sub', runtime: 'claude-code', owner_id: 'owner-user', unix_user: 'gubern_owner_sub', executable: '/usr/local/bin/claude',
  verified_version: '2.1.348', credential_custody: 'cli_managed', workspace_ids: ['firmvs'],
  login_command: ['auth', 'login', '--claudeai'], status_command: ['auth', 'status', '--json'], quota_command: null,
  invocation_args: ['-p'], environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }, egress_hosts: ['api.anthropic.com'],
  limits: { max_concurrency: 1, max_auto_turns: 2, on_quota_exhausted: 'pause' },
} as unknown as OwnerRuntimeProfile;

function fakeAdapter(started: RuntimeStartOptions[]): () => RuntimeAdapter {
  return () => ({
    start: async (options: RuntimeStartOptions) => {
      started.push(options);
      return { session_id: '00000000-0000-4000-8000-00000000000' + started.length, task_id: options.task.task_id, replayed: false };
    },
    status: async (handle: { session_id: string }) => ({ schema_version: 1, status: 'succeeded', duration_ms: 5, session_id: handle.session_id }),
    stream: async function* (handle: { task_id: string }) {
      yield { type: 'result', result: { task_id: handle.task_id, status: 'succeeded', summary: 'ok', checks: [], artifacts: [], usage: {} } };
    },
  }) as unknown as RuntimeAdapter;
}

async function delegated(t: test.TestContext) {
  const f = await project(t);
  const roster = await DurableAgentRoster.open(f.state);
  await roster.register(profile(), OWNER);
  await roster.register(profile({ agent_id: 'cto', role: 'manager', department_id: 'engineering', reports_to: 'ceo', max_risk_level: 'L1', max_task_cost: 3 }), OWNER);
  assert.equal((await cli(f.root, f.env, ['agent', 'assign', f.taskId, 'ceo', '--as', 'owner-user'])).code, 0);
  const [outcome] = await (await DelegationProposals.open(f.state)).intake({
    parent_task_id: f.taskId, workspace_id: 'firmvs', from_agent: 'ceo', mode: 'auto',
    proposals: [{
      request_id: 'pedido-1', to_agent: 'cto', objective: 'Escrever a nota', acceptance_criteria: ['Nota existe'], constraints: ['Só a nota'],
      risk_level: 'L1', max_estimated_cost: 1, max_runtime_seconds: 60,
    }] as never,
  });
  const gate = await DurableOwnerQuotaGate.open(f.state, {
    registrations: [{ profile: OWNER_PROFILE, windows: [{ window_id: 'five-hours', window_ms: 18_000_000, max_executions: 5 }] }],
  });
  return { ...f, child: outcome!.child_task_id!, gate };
}

const configure = async (state: string, enabled: boolean, extra = '') => {
  const path = join(state, DELEGATION_AUTO_DISPATCH_FILE);
  await writeFile(path, `version: 1\n${extra}workspaces:\n  - id: firmvs\n    enabled: ${enabled}\n    runner_profile: local-v2-closed\n`, { mode: 0o600 });
};

/** Roda o supervisor no próprio processo até `ticks` ticks e para por SIGTERM, como o systemd. */
async function supervise(f: Awaited<ReturnType<typeof delegated>>, started: RuntimeStartOptions[], ticks = 2, quota = true) {
  let out = '';
  let err = '';
  const run = runCli(['runtime', 'supervisor', 'run', '--interval-ms', '10'], {
    cwd: f.root, env: f.env, stdout: (v) => { out += v; }, stderr: (v) => { err += v; },
    ...(quota ? { ownerQuota: { gate: f.gate, profileId: OWNER_PROFILE.id } } : {}),
  }, fakeAdapter(started));
  let ended = false;
  void run.finally(() => { ended = true; });
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (ended) break;
    const status = await cli(f.root, f.env, ['runtime', 'supervisor', 'status', '--output', 'json']);
    const parsed = JSON.parse(status.stdout) as { running: boolean; tick_count: number };
    if (parsed.running && parsed.tick_count >= ticks) {
      process.kill(process.pid, 'SIGTERM');
      break;
    }
    if (Date.now() > deadline) {
      process.kill(process.pid, 'SIGTERM');
      assert.fail('supervisor não completou os ticks: ' + status.stdout + err);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  return { code: await run, out, err };
}

const events = async (state: string, type: string) => (await readEventLedger(state)).filter((r) => r.event.event_type === type);

test('Etapa 2 no supervisor: sem arquivo ou com workspace desligado, nada é despachado', async (t) => {
  const f = await delegated(t);
  const started: RuntimeStartOptions[] = [];
  assert.equal((await supervise(f, started, 2, false)).code, 0);
  await configure(f.state, false);
  assert.equal((await supervise(f, started, 2, false)).code, 0);
  assert.equal(started.length, 0);
  assert.equal((await events(f.state, 'agent.delegation_dispatched')).length, 0);
});

test('Etapa 2 no supervisor: ligada com cota, cria o worktree, executa a filha uma vez e repete como replay', async (t) => {
  const f = await delegated(t);
  await configure(f.state, true);
  const started: RuntimeStartOptions[] = [];
  const result = await supervise(f, started, 4);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(started.map((s) => s.task.task_id), [f.child]);
  assert.match(started[0]!.prompt ?? '', /cto/);
  assert.ok((await listManagedWorktrees(f.state)).some((w) => w.task_id === f.child));
  const [claim, ...others] = await events(f.state, 'agent.delegation_dispatched');
  assert.equal(others.length, 0);
  assert.equal(claim?.event.payload.stage, 'tick');
  assert.equal(claim?.event.actor.type, 'system');
  assert.match(result.out, new RegExp('Despacho automático: ' + f.child));
});

test('Etapa 2 no supervisor: cota pausada mantém a filha queued e grava a recusa uma única vez', async (t) => {
  const f = await delegated(t);
  await configure(f.state, true);
  await f.gate.pause(OWNER_PROFILE.id, 'owner-user');
  const started: RuntimeStartOptions[] = [];
  await supervise(f, started, 4);
  assert.equal(started.length, 0);
  const refusals = await events(f.state, 'agent.delegation_dispatch_refused');
  assert.deepEqual(refusals.map((r) => r.event.payload.reason), ['owner_quota_denied']);
});

test('Etapa 2 no supervisor: kill switch do arquivo e do ambiente vencem o workspace ligado', async (t) => {
  const f = await delegated(t);
  const started: RuntimeStartOptions[] = [];
  await configure(f.state, true, 'global_kill_switch: true\n');
  await supervise(f, started);
  await configure(f.state, true);
  await supervise({ ...f, env: { ...f.env, GUBERN_DELEGATION_AUTO_DISPATCH_KILL: '1' } as never }, started);
  assert.equal(started.length, 0);
});

test('Etapa 2 no supervisor: ligada sem controle de cota, com workspace desconhecido ou arquivo inválido, não inicia', async (t) => {
  const f = await delegated(t);
  const path = join(f.state, DELEGATION_AUTO_DISPATCH_FILE);
  await configure(f.state, true);
  for (const sub of ['run', 'start']) {
    const r = await cli(f.root, f.env, ['runtime', 'supervisor', sub]);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /exige o controle de cota do dono/);
  }
  await writeFile(path, 'version: 1\nworkspaces:\n  - id: outro\n    enabled: true\n    runner_profile: local-v2\n');
  assert.match((await cli(f.root, f.env, ['runtime', 'supervisor', 'run'])).stderr, /ausente ou desabilitado/);
  await configure(f.state, false);
  await chmod(path, 0o644);
  assert.match((await cli(f.root, f.env, ['runtime', 'supervisor', 'run'])).stderr, /0600/);
  await rm(path);
  await writeFile(path, 'version: 1\nversion: 1\n', { mode: 0o600 });
  assert.match((await cli(f.root, f.env, ['runtime', 'supervisor', 'run'])).stderr, /YAML malformado/);
});

test('Etapa 1: o dispatch do operador passa a conferir a cota injetada antes de reivindicar', async (t) => {
  const f = await delegated(t);
  await f.gate.pause(OWNER_PROFILE.id, 'owner-user');
  let out = '';
  const started: RuntimeStartOptions[] = [];
  const code = await runCli(['delegation', 'dispatch', f.child, '--as', 'owner-user', '--profile', 'local-v2-closed'], {
    cwd: f.root, env: f.env, stdout: (v) => { out += v; }, stderr: () => undefined, ownerQuota: { gate: f.gate, profileId: OWNER_PROFILE.id },
  }, fakeAdapter(started));
  assert.equal(code, 0);
  assert.match(out, /owner_quota_denied/);
  assert.equal(started.length, 0);
  assert.equal((await events(f.state, 'agent.delegation_dispatched')).length, 0);
});

test('configuração do despacho automático: exemplo versionado vem desligado e a gramática é fechada', async (t) => {
  const example = parseDelegationAutoDispatchConfig(parse(await readFile('config/delegation-auto-dispatch.example.yaml', 'utf8')));
  assert.deepEqual(enabledAutoDispatchWorkspaces(example), []);
  const ws = { id: 'firmvs', enabled: true, runner_profile: 'local-v2' };
  const bad: unknown[] = [
    null, [], {}, { version: 2, workspaces: [] }, { version: 1 }, { version: 1, workspaces: [], extra: 1 },
    { version: 1, workspaces: [], global_kill_switch: 'no' }, { version: 1, workspaces: [ws, ws] },
    ...[{ id: '__proto__' }, { enabled: 'true' }, { runner_profile: undefined }, { max_dispatches_per_tick: 0 }, { max_concurrent_children: 11 }, { x: 1 }]
      .map((o) => ({ version: 1, workspaces: [{ ...ws, ...o }] })),
  ];
  for (const raw of bad) assert.throws(() => parseDelegationAutoDispatchConfig(raw), /Configuração de despacho automático inválida/);
  const f = await project(t);
  assert.deepEqual(enabledAutoDispatchWorkspaces(await loadDelegationAutoDispatchConfig(f.state)), []);
});
