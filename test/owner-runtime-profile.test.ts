import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { EgressPolicyEvaluator } from '../src/egress-policy.js';
import {
  FORBIDDEN_OWNER_RUNTIME_ARGS,
  OWNER_RUNTIME_FACTS,
  ownerProfileConnectPolicy,
  parseOwnerRuntimeProfiles,
  type OwnerRuntimeProfile,
} from '../src/owner-runtime-profile.js';

const NOW = new Date('2026-12-16T01:00:00.000Z');

function claude(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'claude-owner-subscription',
    runtime: 'claude-code',
    owner_id: 'owner-user',
    unix_user: 'gubern-claude',
    executable: '/usr/local/bin/claude',
    verified_version: '2.1.348',
    credential_custody: 'cli_managed',
    workspace_ids: ['gubern'],
    login_command: ['auth', 'login', '--claudeai'],
    status_command: ['auth', 'status', '--json'],
    quota_command: null,
    invocation_args: ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk'],
    environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    egress_hosts: ['api.anthropic.com'],
    limits: { max_concurrency: 1, max_auto_turns: 6, on_quota_exhausted: 'pause' },
    ...overrides,
  };
}

function agy(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'antigravity-owner-subscription',
    runtime: 'antigravity',
    owner_id: 'owner-user',
    unix_user: 'gubern-agy',
    executable: '/usr/local/bin/agy',
    verified_version: '1.5.31',
    credential_custody: 'cli_managed',
    workspace_ids: ['gubern'],
    login_command: ['login', '--no-browser'],
    status_command: ['login', '--status'],
    quota_command: ['usage', '--json'],
    invocation_args: ['--print', '--output-format', 'json'],
    environment: {},
    egress_hosts: ['cloudcode-pa.googleapis.com'],
    limits: { max_concurrency: 1, max_auto_turns: 6, on_quota_exhausted: 'pause' },
    ...overrides,
  };
}

function doc(...profiles: Record<string, unknown>[]): unknown {
  return { version: 1, profiles };
}

function rejects(value: unknown, pattern: RegExp): void {
  assert.throws(() => parseOwnerRuntimeProfiles(value), pattern);
}

test('the shipped example parses and pins the verified runtime facts', async () => {
  const profiles = parseOwnerRuntimeProfiles(parse(await readFile('config/owner-runtime-profiles.example.yaml', 'utf8')));
  assert.deepEqual(profiles.map((p) => [p.id, p.runtime, p.unix_user]), [
    ['claude-owner-subscription', 'claude-code', 'gubern-claude'],
    ['antigravity-owner-subscription', 'antigravity', 'gubern-agy'],
  ]);
  assert.ok(profiles.every((p) => p.credential_custody === 'cli_managed' && p.limits.on_quota_exhausted === 'pause'));
  assert.ok(Object.isFrozen(profiles) && profiles.every((p) => Object.isFrozen(p) && Object.isFrozen(p.limits)));
});

test('valid minimal profiles for both runtimes', () => {
  const [c, a] = parseOwnerRuntimeProfiles(doc(claude(), agy())) as [OwnerRuntimeProfile, OwnerRuntimeProfile];
  assert.equal(c.quota_command, null);
  assert.deepEqual(a.quota_command, ['usage', '--json']);
});

test('document shape fails closed', () => {
  rejects(null, /Manifesto/);
  rejects({ version: 2, profiles: [] }, /Manifesto/);
  rejects({ version: 1, profiles: [], extra: 1 }, /Manifesto/);
  rejects(doc({ ...claude(), extra: true }), /campos/);
  rejects(doc(claude({ runtime: 'opencode' })), /runtime não suportado/);
  rejects(doc(claude(), claude({ unix_user: 'other-user' })), /id de perfil duplicado/);
});

test('one Unix user per profile, never root, single owner', () => {
  rejects(doc(claude(), agy({ unix_user: 'gubern-claude' })), /unix_user compartilhado/);
  rejects(doc(claude({ unix_user: 'root' })), /unix_user/);
  rejects(doc(claude({ unix_user: 'Bad User' })), /unix_user/);
  rejects(doc(claude(), agy({ owner_id: 'someone-else' })), /único owner_id/);
});

test('Claude Code stream-json output requires --verbose (verified in a real run)', () => {
  rejects(doc(claude({ invocation_args: ['-p', '--output-format', 'stream-json'] })), /--verbose/);
  assert.equal(parseOwnerRuntimeProfiles(doc(claude({ invocation_args: ['-p', '--output-format', 'stream-json', '--verbose'] }))).length, 1);
});

test('executable must be the runtime binary under a sandbox-allowed root', () => {
  rejects(doc(claude({ executable: '/home/owner/.local/bin/claude' })), /executable/);
  rejects(doc(claude({ executable: '/home/gubern-claude/bin/claude' })), /executable/);
  rejects(doc(claude({ executable: '/home/gubern-claude/.local/bin/agy' })), /executable/);
  assert.equal(parseOwnerRuntimeProfiles(doc(claude({ executable: '/home/gubern-claude/.local/bin/claude' })))[0]!.executable,
    '/home/gubern-claude/.local/bin/claude');
  rejects(doc(claude({ executable: '/usr/local/bin/agy' })), /executable/);
  rejects(doc(claude({ executable: '/usr/local/../bin/claude' })), /executable/);
  rejects(doc(claude({ verified_version: 'latest' })), /verified_version/);
});

test('credential custody stays with the CLI: no credential env vars or secret-looking values', () => {
  rejects(doc(claude({ credential_custody: 'vault' })), /credential_custody/);
  for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'MY_SECRET']) {
    rejects(doc(claude({ environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', [key]: 'x' } })), /recusada/);
  }
  rejects(doc(claude({ environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HTTPS_PROXY: 'http://user:pass@proxy.example:3128' } })), /inválido ou sensível/);
  rejects(doc(claude({ environment: {} })), /CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC/);
  rejects(doc(claude({ invocation_args: ['-p', '--output-format', 'json', '--append-system-prompt', 'sk-ant-abc123'] })), /invocation_args inválido/);
});

test('login, status and quota commands are pinned to the verified installed help', () => {
  rejects(doc(claude({ login_command: ['setup-token'] })), /login_command/);
  rejects(doc(claude({ login_command: ['auth', 'login', '--console'] })), /login_command/);
  rejects(doc(claude({ status_command: ['auth', 'status', '--text'] })), /status_command/);
  rejects(doc(claude({ quota_command: ['usage'] })), /ainda não verificado/);
  rejects(doc(agy({ quota_command: null })), /quota_command/);
  assert.deepEqual(OWNER_RUNTIME_FACTS['claude-code'].login, ['auth', 'login', '--claudeai']);
});

test('invocation cannot bypass permissions, switch credentials or open remote channels', () => {
  for (const arg of FORBIDDEN_OWNER_RUNTIME_ARGS) {
    rejects(doc(claude({ invocation_args: ['-p', '--output-format', 'json', arg] })), /proibido/);
  }
  rejects(doc(claude({ invocation_args: ['-p', '--output-format', 'json', '--dangerously-anything'] })), /proibido/);
  rejects(doc(claude({ invocation_args: ['--output-format', 'json'] })), /precisa de -p/);
  rejects(doc(claude({ invocation_args: ['-p', '--output-format', 'text'] })), /output-format/);
  rejects(doc(agy({ invocation_args: ['-p', '--output-format', 'json'] })), /precisa de --print/);
});

test('egress hosts are exact public names and include the runtime essentials', () => {
  rejects(doc(claude({ egress_hosts: [] })), /egress_hosts/);
  rejects(doc(claude({ egress_hosts: ['*.anthropic.com'] })), /egress_hosts/);
  rejects(doc(claude({ egress_hosts: ['127.0.0.1'] })), /egress_hosts/);
  rejects(doc(claude({ egress_hosts: ['claude.ai'] })), /api\.anthropic\.com/);
});

test('limits cap concurrency and automatic turns and always pause on quota exhaustion', () => {
  rejects(doc(claude({ limits: { max_concurrency: 3, max_auto_turns: 6, on_quota_exhausted: 'pause' } })), /limits/);
  rejects(doc(claude({ limits: { max_concurrency: 1, max_auto_turns: 11, on_quota_exhausted: 'pause' } })), /limits/);
  rejects(doc(claude({ limits: { max_concurrency: 1, max_auto_turns: 6, on_quota_exhausted: 'fallback_api_key' } })), /limits/);
});

test('derived CONNECT policy allows only the profile hosts on 443 for its own workspaces', () => {
  const [profile] = parseOwnerRuntimeProfiles(doc(claude({ egress_hosts: ['api.anthropic.com', 'claude.ai'] }))) as [OwnerRuntimeProfile];
  assert.throws(() => ownerProfileConnectPolicy(profile, 'other-workspace', 'egress-claude', 1), /fora do perfil/);
  const policy = ownerProfileConnectPolicy(profile, 'gubern', 'egress-claude', 1);
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  const connect = (authority: string) => evaluator.evaluateConnect({
    version: 1,
    policy,
    request: { request_id: 'r1', session_id: 's1', workspace_id: 'gubern', profile_id: profile.id, authority },
  });
  assert.equal(connect('api.anthropic.com:443').reason, 'allowed');
  assert.equal(connect('claude.ai:443').reason, 'allowed');
  assert.equal(connect('statsig.anthropic.com:443').reason, 'destination_not_allowed');
});

test('contract mirrors the engine fields and fixed policies', async () => {
  const schema = JSON.parse(await readFile('contracts/owner-runtime-profile.schema.json', 'utf8'));
  const profile = schema.$defs.profile;
  assert.deepEqual([...profile.required].sort(), Object.keys(claude()).sort());
  assert.equal(profile.properties.credential_custody.const, 'cli_managed');
  assert.equal(profile.properties.limits.properties.on_quota_exhausted.const, 'pause');
  assert.deepEqual(profile.properties.runtime.enum, Object.keys(OWNER_RUNTIME_FACTS));
  const egress = JSON.parse(await readFile('contracts/egress-policy.schema.json', 'utf8'));
  assert.equal(egress.$defs.connect_policy.properties.default_action.const, 'deny');
  assert.equal(egress.$defs.connect_policy.properties.hosts.items.properties.port.const, 443);
});
