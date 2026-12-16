import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CREDENTIAL_HOME_PATHS,
  assertNoCredentialMounts,
  bwrapBindSources,
  findHomeCredentials,
} from '../src/credential-paths.js';
import { buildOwnerSandboxArguments, buildSandboxArguments, type RunnerProfile } from '../src/sandbox-runner.js';
import { ownerRuntimeExecutionPlan } from '../src/owner-runtime-home.js';

const WORKTREE = '/srv/gubern/.gubern/worktrees/gubern/task_00000000-0000-4000-8000-000000000001';
const HOMES = ['/root', '/home/dev', '/home/gubern-owner'];

test('the list keeps the private stores of every common tool', () => {
  for (const entry of ['.ssh', '.gnupg', '.aws', '.config/gcloud', '.azure', '.kube', '.docker/config.json', '.netrc',
    '.npmrc', '.git-credentials', '.config/gh', '.env', '.mozilla', '.local/share/keyrings']) {
    assert.ok(CREDENTIAL_HOME_PATHS.includes(entry), entry);
  }
  assert.ok(!CREDENTIAL_HOME_PATHS.some((entry) => entry.startsWith('.claude')), 'the runtime login is expected in the dedicated HOME');
});

test('default sandbox arguments never bind a credential path or a whole HOME', () => {
  const profile = { executable: '/usr/bin/node', args: ['worker.js'] } as unknown as RunnerProfile;
  for (const access of ['read-write', 'read-only'] as const) {
    const args = buildSandboxArguments(WORKTREE, profile, access);
    assert.doesNotThrow(() => assertNoCredentialMounts(args, HOMES));
    for (const source of bwrapBindSources(args)) {
      assert.ok(!source.startsWith('/home') && !source.startsWith('/root'), source);
    }
  }
});

test('owner sandbox arguments bind only the audited dedicated HOME', () => {
  const profile = {
    id: 'claude-owner-subscription', runtime: 'claude-code', unix_user: 'gubern-owner', workspace_ids: ['gubern'],
    executable: '/usr/local/bin/claude', invocation_args: ['-p'], environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  } as never;
  const plan = ownerRuntimeExecutionPlan({ profile, workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true });
  const args = buildOwnerSandboxArguments(WORKTREE, { executable: plan.argv[0], args: plan.argv.slice(1) } as unknown as RunnerProfile, plan);
  assert.ok(bwrapBindSources(args).includes('/home/gubern-owner'));
  assert.doesNotThrow(() => assertNoCredentialMounts(args, HOMES, plan.home));
  assert.throws(() => assertNoCredentialMounts(args, HOMES), /credencial/, 'unaudited, a whole HOME is refused');
});

test('binds of a credential path, its parent or its child are refused', () => {
  for (const source of ['/home/dev/.ssh', '/home/dev/.ssh/', '/home/dev/.aws/credentials', '/home/dev', '/home', '/', '/root/.config', '/home/dev/.ssh/../.gnupg']) {
    assert.throws(() => assertNoCredentialMounts(['--ro-bind', source, '/x'], HOMES), /credencial/, source);
  }
  assert.doesNotThrow(() => assertNoCredentialMounts(['--bind', '/srv/work', '/workspace', '--', '/bin/sh', '--bind', '/home', '/h'], HOMES));
  assert.throws(() => assertNoCredentialMounts(['--bind', 'relative', '/x'], HOMES), /relativa/);
  assert.throws(() => bwrapBindSources(['--ro-bind', '/usr']), /incompleto/);
});

test('a HOME audit finds files, directories and dangling links, and nothing in a clean HOME', async () => {
  const home = await mkdtemp(join(tmpdir(), 'gubern-home-audit-'));
  try {
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude', '.credentials.json'), '{}');
    assert.deepEqual(await findHomeCredentials(home), []);
    await mkdir(join(home, '.ssh'));
    await writeFile(join(home, '.netrc'), 'x');
    await mkdir(join(home, '.config'));
    await symlink('/nonexistent/hosts.yml', join(home, '.config', 'gh'));
    assert.deepEqual(await findHomeCredentials(home), ['.ssh', '.netrc', '.config/gh']);
    await assert.rejects(findHomeCredentials('relative/home'), /absoluto/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
