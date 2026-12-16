import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import type { spawn } from 'node:child_process';
import { parseOwnerRuntimeProfiles, type OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan, type OwnerRuntimeExecutionPlan } from '../src/owner-runtime-home.js';
import { buildOwnerSandboxArguments, buildSandboxArguments, runSandboxedCommand, type RunnerProfile } from '../src/sandbox-runner.js';

function ownerProfile(unixUser: string): OwnerRuntimeProfile {
  return parseOwnerRuntimeProfiles({
    version: 1,
    profiles: [{
      id: 'claude-owner-subscription',
      runtime: 'claude-code',
      owner_id: 'owner-user',
      unix_user: unixUser,
      executable: '/usr/local/bin/claude',
      verified_version: '2.1.348',
      credential_custody: 'cli_managed',
      workspace_ids: ['gubern'],
      login_command: ['auth', 'login', '--claudeai'],
      status_command: ['auth', 'status', '--json'],
      quota_command: null,
      invocation_args: ['-p', '--output-format', 'json'],
      environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      egress_hosts: ['api.anthropic.com'],
      limits: { max_concurrency: 1, max_auto_turns: 2, on_quota_exhausted: 'pause' },
    }],
  })[0]!;
}

function runnerProfile(plan: OwnerRuntimeExecutionPlan): RunnerProfile {
  return {
    id: 'claude-owner',
    executable: plan.argv[0]!,
    args: plan.argv.slice(1),
    timeout_seconds: 60,
    cpu_seconds: 20,
    memory_mb: 1024,
    process_limit: 32,
    file_size_mb: 16,
    max_output_bytes: 65536,
  };
}

function fakeSpawn(capture: { args: readonly string[]; env: Record<string, string> }): typeof spawn {
  return ((_command: string, args: string[], options: { env: Record<string, string> }) => {
    capture.args = args;
    capture.env = options.env;
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough; stderr: PassThrough; pid: number; kill: () => boolean;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.pid = 12345;
    child.kill = () => true;
    queueMicrotask(() => {
      child.stdout.end();
      child.stderr.end();
      child.emit('close', 0, null);
    });
    return child;
  }) as unknown as typeof spawn;
}

const TOOLS = { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' };

test('owner sandbox arguments share the network, mount only the dedicated HOME and keep the rest', () => {
  const plan = ownerRuntimeExecutionPlan({ profile: ownerProfile('gubern-claude'), workspace_id: 'gubern', worktree_path: '/srv/w', firewall_verified: true });
  const profile = runnerProfile(plan);
  const args = buildOwnerSandboxArguments('/srv/w', profile, plan);
  const standard = buildSandboxArguments('/srv/w', profile);
  assert.ok(standard.includes('--unshare-net'));
  assert.ok(!args.includes('--unshare-net'));
  for (const flag of ['--unshare-user', '--unshare-pid', '--cap-drop', '--clearenv', '--die-with-parent']) assert.ok(args.includes(flag), flag);
  const homeBind = args.findIndex((arg, i) => arg === '--bind' && args[i + 1] === '/home/gubern-claude');
  assert.ok(homeBind > 0 && args[homeBind + 2] === '/home/gubern-claude');
  assert.equal(args.filter((arg) => arg === '--bind').length, 2);
  const homeEnv = args.findIndex((arg, i) => arg === '--setenv' && args[i + 1] === 'HOME');
  assert.equal(args[homeEnv + 2], '/home/gubern-claude');
  assert.equal(args.filter((arg, i) => arg === '--setenv' && args[i + 1] === 'HOME').length, 1);
  assert.ok(args.includes('/etc/resolv.conf'));
  const extra = args.findIndex((arg, i) => arg === '--setenv' && args[i + 1] === 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC');
  assert.ok(extra > 0 && args[extra + 2] === '1');
  assert.deepEqual(args.slice(args.indexOf('--') + 1), plan.argv);
  // `--dir /etc` deve preceder os binds dentro de /etc.
  assert.ok(args.indexOf('/etc/resolv.conf') > args.indexOf('/etc'));
});

test('owner sandbox arguments refuse plans that do not match the profile, worktree or environment rules', () => {
  const plan = ownerRuntimeExecutionPlan({ profile: ownerProfile('gubern-claude'), workspace_id: 'gubern', worktree_path: '/srv/w', firewall_verified: true });
  const profile = runnerProfile(plan);
  assert.throws(() => buildOwnerSandboxArguments('/srv/other', profile, plan), /outro worktree/);
  assert.throws(() => buildOwnerSandboxArguments('/srv/w', { ...profile, args: ['-p'] }, plan), /não corresponde/);
  assert.throws(() => buildOwnerSandboxArguments('/srv/w', profile, { ...plan, network: 'none' as never }), /firewall/);
  assert.throws(() => buildOwnerSandboxArguments('/srv/w', profile, { ...plan, home: '/root' }), /HOME/);
  assert.throws(() => buildOwnerSandboxArguments('/srv/w', profile, { ...plan, environment: { PATH: '/tmp' } }), /reservada/);
});

test('runner refuses the owner plan unless it runs as the dedicated user', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gubern-owner-runner-')));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const other = userInfo().username === 'gubern-claude' ? 'gubern-agy' : 'gubern-claude';
  const plan = ownerRuntimeExecutionPlan({ profile: ownerProfile(other), workspace_id: 'gubern', worktree_path: root, firewall_verified: true });
  const capture = { args: [] as readonly string[], env: {} as Record<string, string> };
  await assert.rejects(runSandboxedCommand(root, runnerProfile(plan), TOOLS, { spawn_process: fakeSpawn(capture), owner_plan: plan }), /usuário dedicado/);
  assert.equal(capture.args.length, 0);
});

test('runner uses the owner arguments and HOME when running as the dedicated user', async (t) => {
  const username = userInfo().username;
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(username)) return t.skip('username outside the unix_user pattern');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gubern-owner-runner-')));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const plan = ownerRuntimeExecutionPlan({ profile: ownerProfile(username), workspace_id: 'gubern', worktree_path: root, firewall_verified: true });
  const capture = { args: [] as readonly string[], env: {} as Record<string, string> };
  const result = await runSandboxedCommand(root, runnerProfile(plan), TOOLS, { spawn_process: fakeSpawn(capture), owner_plan: plan });
  assert.equal(result.status, 'completed');
  assert.ok(!capture.args.includes('--unshare-net'));
  assert.ok(capture.args.includes(`/home/${username}`));
  assert.equal(capture.env.HOME, `/home/${username}`);
  // Sem plano, o caminho padrão continua isolado da rede e com HOME=/tmp.
  const standard = { args: [] as readonly string[], env: {} as Record<string, string> };
  await runSandboxedCommand(root, runnerProfile(plan), TOOLS, { spawn_process: fakeSpawn(standard) });
  assert.ok(standard.args.includes('--unshare-net'));
  assert.equal(standard.env.HOME, '/tmp');
});
