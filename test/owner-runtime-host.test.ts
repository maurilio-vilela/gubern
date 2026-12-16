import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import { parse } from 'yaml';
import { parseOwnerRuntimeProfiles, type OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan } from '../src/owner-runtime-home.js';
import { OwnerQuotaGate } from '../src/owner-runtime-quota.js';
import { OwnerRuntimeExecutionHost, detectUidFirewall } from '../src/owner-runtime-host.js';
import type { RuntimeExecutionOptions } from '../src/runtime-adapter.js';
import type { RunnerResult, RunnerSpawnDependencies } from '../src/sandbox-runner.js';

const WORKER = { executable: '/usr/local/bin/gubern-claude-worker' };
const WORKTREE = '/srv/gubern/.gubern/worktrees/gubern/task_00000000-0000-4000-8000-000000000001';

async function claudeProfile(): Promise<OwnerRuntimeProfile> {
  const profiles = parseOwnerRuntimeProfiles(parse(await readFile('config/owner-runtime-profiles.example.yaml', 'utf8')));
  return profiles.find((profile) => profile.runtime === 'claude-code')!;
}

async function setup(overrides: { firewall?: boolean; fail?: boolean; maxExecutions?: number; credentials?: readonly string[] } = {}) {
  const profile = await claudeProfile();
  const quota = new OwnerQuotaGate({ now: () => new Date('2026-12-16T06:00:00.000Z') });
  quota.register(profile, [{ window_id: 'five-hours', window_ms: 5 * 60 * 60 * 1000, max_executions: overrides.maxExecutions ?? 10 }]);
  const plan = ownerRuntimeExecutionPlan({ profile, workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true, worker: WORKER });
  const calls: RunnerSpawnDependencies[] = [];
  const host = new OwnerRuntimeExecutionHost({
    profile, worker: WORKER, quota,
    detect_firewall: async () => overrides.firewall ?? true,
    audit_home: async () => overrides.credentials ?? [],
    run: (async (_worktree: string, _profile: unknown, _tools: unknown, deps: RunnerSpawnDependencies) => {
      calls.push(deps);
      if (overrides.fail) throw new Error('spawn failed');
      return { status: 'completed', exit_code: 0 } as RunnerResult;
    }) as never,
  });
  const options = {
    worktree_path: WORKTREE,
    task: { task_id: 'task_00000000-0000-4000-8000-000000000001', workspace_id: 'gubern' },
    profile: { executable: plan.argv[0], args: plan.argv.slice(1) },
    sandbox_tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  } as unknown as RuntimeExecutionOptions;
  return { host, quota, plan, calls, options, profile };
}

test('plan with the worker wraps the hardened CLI argv behind the v2 worker', async () => {
  const { plan, profile } = await setup();
  assert.deepEqual(plan.argv.slice(0, 5), ['/usr/local/bin/gubern-claude-worker', '--protocol', 'gubern.runtime.v2', '--', profile.executable]);
  assert.ok(plan.argv.includes('--strict-mcp-config'));
  for (const executable of ['/home/x/gubern-claude-worker', '/usr/local/bin/other-worker', '/usr/local/bin/../bin/gubern-claude-worker', 'gubern-claude-worker']) {
    assert.throws(() => ownerRuntimeExecutionPlan({ profile, workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true, worker: { executable } }), /Worker/);
  }
  const agy = parseOwnerRuntimeProfiles(parse(await readFile('config/owner-runtime-profiles.example.yaml', 'utf8'))).find((p) => p.runtime === 'antigravity')!;
  assert.throws(() => ownerRuntimeExecutionPlan({ profile: agy, workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true, worker: WORKER }), /Worker/);
});

test('host runs through the owner plan, passing the request line and releasing quota', async () => {
  const { host, quota, plan, calls, options } = await setup();
  const signal = new AbortController().signal;
  const result = await host.execute(options, '{"request":1}\n', signal, () => undefined);
  assert.equal(result.status, 'completed');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.owner_plan, plan);
  assert.equal(calls[0]!.stdin_data, '{"request":1}\n');
  assert.deepEqual(quota.auditLog.map((event) => event.event), ['start', 'finish']);
  assert.equal(quota.canStart('claude-owner-subscription', 'task-x', false).allowed, true);
});

test('host refuses without firewall, with a mismatched runner profile or when quota denies', async () => {
  const noFirewall = await setup({ firewall: false });
  await assert.rejects(noFirewall.host.execute(noFirewall.options, 'x', new AbortController().signal, () => undefined), /Firewall/);
  assert.equal(noFirewall.calls.length, 0);
  assert.equal(noFirewall.quota.auditLog.length, 0);

  const mismatch = await setup();
  const options = { ...mismatch.options, profile: { executable: '/usr/local/bin/gubern-claude-worker', args: ['--protocol', 'gubern.runtime.v2'] } } as unknown as RuntimeExecutionOptions;
  await assert.rejects(mismatch.host.execute(options, 'x', new AbortController().signal, () => undefined), /não corresponde/);
  assert.equal(mismatch.calls.length, 0);

  const limited = await setup({ maxExecutions: 1 });
  await limited.host.execute(limited.options, 'x', new AbortController().signal, () => undefined);
  await assert.rejects(limited.host.execute(limited.options, 'x', new AbortController().signal, () => undefined), /window_ceiling/);
  assert.equal(limited.calls.length, 1);

  const paused = await setup();
  paused.quota.reportExhausted('claude-owner-subscription', null, 'runtime');
  await assert.rejects(paused.host.execute(paused.options, 'x', new AbortController().signal, () => undefined), /paused_quota_exhausted/);
});

test('quota slot is released even when the run throws', async () => {
  const { host, quota, options } = await setup({ fail: true });
  await assert.rejects(host.execute(options, 'x', new AbortController().signal, () => undefined), /spawn failed/);
  assert.deepEqual(quota.auditLog.map((event) => event.event), ['start', 'finish']);
});

test('detectUidFirewall treats accepted or refused loopback connections as no firewall', async () => {
  const server = createServer((socket) => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  assert.equal(await detectUidFirewall(port, 2000), false);
  server.close();
  await once(server, 'close');
  assert.equal(await detectUidFirewall(port, 2000), false);
});

test('host refuses when the dedicated HOME holds credentials other than the runtime login', async () => {
  const { host, quota, calls, options, plan } = await setup({ credentials: ['.ssh', '.aws'] });
  await assert.rejects(host.execute(options, 'x', new AbortController().signal, () => undefined), /credenciais alheias.*\.ssh, \.aws/);
  assert.equal(calls.length, 0);
  assert.equal(quota.auditLog.length, 0, 'refused before taking a quota slot');
  assert.equal(plan.home, '/home/' + plan.unix_user);
});
