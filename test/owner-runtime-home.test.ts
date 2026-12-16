import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { parseOwnerRuntimeProfiles, type OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan, validateClaudeOwnerSettings } from '../src/owner-runtime-home.js';

async function versionedSettings(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile('config/owner-runtime-home/claude-code/settings.json', 'utf8'));
}

async function profiles(): Promise<readonly OwnerRuntimeProfile[]> {
  return parseOwnerRuntimeProfiles(parse(await readFile('config/owner-runtime-profiles.example.yaml', 'utf8')));
}

test('the versioned Claude settings.json passes the locked-down validator', async () => {
  validateClaudeOwnerSettings(await versionedSettings());
});

test('settings validator rejects hooks, plugins, credential helpers and loosened permissions', async () => {
  const base = await versionedSettings();
  const permissions = base.permissions as Record<string, unknown>;
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{ ...base, hooks: {} }, /hooks/],
    [{ ...base, enabledPlugins: { 'x@y': true } }, /enabledPlugins/],
    [{ ...base, extraKnownMarketplaces: {} }, /extraKnownMarketplaces/],
    [{ ...base, apiKeyHelper: '/bin/echo' }, /apiKeyHelper/],
    [{ ...base, statusLine: {} }, /statusLine/],
    [{ ...base, disableAllHooks: false }, /disableAllHooks/],
    [{ ...base, enableAllProjectMcpServers: true }, /enableAllProjectMcpServers/],
    [{ ...base, permissions: { ...permissions, defaultMode: 'bypassPermissions' } }, /defaultMode/],
    [{ ...base, permissions: { ...permissions, disableBypassPermissionsMode: undefined } }, /disableBypassPermissionsMode/],
    [{ ...base, permissions: { ...permissions, denyInsteadOfPrompting: false } }, /denyInsteadOfPrompting/],
    [{ ...base, permissions: { ...permissions, allow: ['Bash'] } }, /Bash/],
    [{ ...base, permissions: { ...permissions, allow: ['mcp__server__tool'] } }, /MCP/],
    [{ ...base, permissions: { ...permissions, additionalDirectories: ['/'] } }, /additionalDirectories/],
    [{ ...base, env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ANTHROPIC_API_KEY: 'x' } }, /ANTHROPIC_API_KEY/],
    [{ ...base, env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CONFIG_DIR: '/tmp' } }, /CLAUDE_CONFIG_DIR/],
    [{ ...base, env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ANTHROPIC_BASE_URL: 'https://x' } }, /ANTHROPIC_BASE_URL/],
    [{ ...base, env: {} }, /NONESSENTIAL/],
    [{ ...base, cleanupPeriodDays: 0 }, /cleanupPeriodDays/],
  ];
  for (const [value, pattern] of cases) assert.throws(() => validateClaudeOwnerSettings(value), pattern);
});

test('execution plan mounts only the dedicated HOME and the worktree, with hardened argv', async () => {
  const [claude, agy] = (await profiles()) as [OwnerRuntimeProfile, OwnerRuntimeProfile];
  const plan = ownerRuntimeExecutionPlan({ profile: claude, workspace_id: 'gubern', worktree_path: '/srv/gubern/worktrees/task-1/', firewall_verified: true });
  assert.equal(plan.home, '/home/gubern-claude');
  assert.deepEqual(plan.bwrap_args, [
    '--bind', '/home/gubern-claude', '/home/gubern-claude',
    '--bind', '/srv/gubern/worktrees/task-1', '/workspace',
    '--chdir', '/workspace',
    '--setenv', 'HOME', '/home/gubern-claude',
  ]);
  assert.equal(plan.network, 'uid_firewall_verified');
  assert.equal(plan.argv[0], '/home/gubern-claude/.local/bin/claude');
  for (const arg of ['-p', '--setting-sources', 'user', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(plan.argv.includes(arg), arg);
  assert.equal(plan.argv.filter((arg) => arg === '--strict-mcp-config').length, 1);
  assert.deepEqual(plan.environment, { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HTTPS_PROXY: 'http://127.0.0.1:18443' });
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.argv));
  const agyPlan = ownerRuntimeExecutionPlan({ profile: agy, workspace_id: 'gubern', worktree_path: '/srv/w', firewall_verified: true });
  assert.equal(agyPlan.argv.filter((arg) => arg === '--sandbox').length, 1);
  assert.equal(agyPlan.home, '/home/gubern-agy');
});

test('execution plan fails closed without firewall, outside the profile or overlapping HOME', async () => {
  const [claude] = (await profiles()) as [OwnerRuntimeProfile];
  const plan = (overrides: Record<string, unknown>) => () => ownerRuntimeExecutionPlan({
    profile: claude, workspace_id: 'gubern', worktree_path: '/srv/w', firewall_verified: true, ...overrides,
  } as Parameters<typeof ownerRuntimeExecutionPlan>[0]);
  assert.throws(plan({ firewall_verified: false }), /Firewall/);
  assert.throws(plan({ workspace_id: 'other' }), /Workspace/);
  for (const worktree_path of ['relative/path', '/srv/../etc', '/home/gubern-claude', '/home/gubern-claude/w', '/home', '/', '/srv/w\n']) {
    assert.throws(plan({ worktree_path }), /Worktree/);
  }
  const conflicting = { ...claude, invocation_args: [...claude.invocation_args, '--setting-sources', 'project'] };
  assert.throws(plan({ profile: conflicting }), /setting-sources/);
});
