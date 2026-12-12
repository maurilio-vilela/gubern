import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}
const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [{
    id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
    default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
    authority_domain: 'product_workspace', enabled: true,
  }],
});
async function setup(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  return root;
}

test('init creates configuration and refuses to overwrite it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-init-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const first = capture(root);
  assert.equal(await runCli(['init'], first.io), 0);
  assert.match(first.output().stdout, /GUBERN inicializado/);
  assert.match(await readFile(join(root, 'config', 'workspaces.yaml'), 'utf8'), /workspaces: \[\]/);
  const second = capture(root);
  assert.equal(await runCli(['init'], second.io), 1);
  assert.match(second.output().stderr, /não foi sobrescrita/);
});

test('doctor and workspace list report local readiness without exposing the path', async (t) => {
  const root = await setup(t);
  const localRoot = join(root, 'firmvs');
  const env = { GUBERN_WORKSPACE_FIRMVS: localRoot };
  const doctor = capture(root, env);
  assert.equal(await runCli(['doctor'], doctor.io), 0);
  assert.match(doctor.output().stdout, /firmvs: ready/);
  const list = capture(root, env);
  assert.equal(await runCli(['workspace', 'list'], list.io), 0);
  assert.match(list.output().stdout, /firmvs\s+ready/);
  assert.equal(list.output().stdout.includes(localRoot), false);
});

test('plan requires risk and acceptance, then saves only a draft', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const missing = capture(root, env);
  assert.equal(await runCli(['plan', 'Change CRM search', '--workspace', 'firmvs'], missing.io), 1);
  assert.match(missing.output().stderr, /--risk/);
  const success = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Change CRM search', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Search results are company-scoped', '--constraint', 'Preserve API compatibility',
  ], success.io), 0);
  assert.match(success.output().stdout, /Estado: draft/);
  assert.match(success.output().stdout, /não foi executado/);
  const file = success.output().stdout.match(/Arquivo: (.+)\n/)?.[1];
  assert.ok(file);
  const plan = JSON.parse(await readFile(join(root, file), 'utf8')) as { status: string; workspace_id: string; acceptance_criteria: string[] };
  assert.equal(plan.status, 'draft');
  assert.equal(plan.workspace_id, 'firmvs');
  assert.deepEqual(plan.acceptance_criteria, ['Search results are company-scoped']);
});

test('plan refuses a workspace without a configured root', async (t) => {
  const root = await setup(t);
  const noRoot = capture(root, {});
  assert.equal(await runCli([
    'plan', 'Test workspace boundary', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'No effects',
  ], noRoot.io), 1);
  assert.match(noRoot.output().stderr, /não configurado/);
});

test('blocks state directory symlink escapes', async (t) => {
  const root = await setup(t);
  const outside = await mkdtemp(join(tmpdir(), 'gubern-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern/runtime', default_workspace: null,
  }));
  await symlink(outside, join(root, '.gubern'));
  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') });
  assert.equal(await runCli([
    'plan', 'Must not write outside project', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'No external write',
  ], io.io), 1);
  assert.match(io.output().stderr, /fora da raiz/);
  assert.deepEqual(await readdir(outside), []);
});
