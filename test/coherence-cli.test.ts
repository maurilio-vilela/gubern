import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';

// `gubern coherence` (C3-5): a ligação de CLI do diagnóstico cruzado. A lógica dos achados é coberta em
// test/coherence-diagnostic.test.ts; aqui ficam as opções fechadas, a saída e a garantia de somente leitura.

async function cli(root: string, argv: string[], env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, { cwd: root, env, stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; } });
  return { code, stdout, stderr };
}

async function project(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-coherence-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS', default_branch: 'main',
      context_sources: ['README.md'], policy: 'coherence-cli-test', authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  return root;
}

async function snapshot(dir: string): Promise<string> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  const files = await Promise.all(entries.filter((e) => e.isFile()).map(async (e) => {
    const path = join(e.parentPath, e.name);
    return path + ':' + (await readFile(path, 'utf8')).length;
  }));
  return files.sort().join('\n');
}

test('coherence on a project without state reports zeros and creates nothing', async (t) => {
  const root = await project(t);
  const result = await cli(root, ['coherence']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^Coerência cruzada local \(somente leitura\): 0 achado\(s\) .*estado local ausente\)\.\n/);
  assert.match(result.stdout, /nenhum arquivo, evento ou estado foi criado, alterado ou reparado\.\n$/);
  assert.deepEqual(await readdir(root), ['config', 'gubern.yaml'].sort());
});

test('coherence reads real state read-only, in text and json, filtered by workspace', async (t) => {
  const root = await project(t);
  await mkdir(join(root, 'firmvs'));
  const planned = await cli(root, ['plan', 'Organizar o backlog', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Backlog priorizado'],
    { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') });
  assert.equal(planned.code, 0, planned.stderr);
  const before = await snapshot(join(root, '.gubern'));

  const text = await cli(root, ['coherence', '--workspace', 'firmvs']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /0 achado\(s\) \(planos 1;.*estado local presente\)/);

  const json = JSON.parse((await cli(root, ['coherence', '--output', 'json'])).stdout);
  assert.equal(json.total_findings, 0);
  assert.equal(json.plans_checked, 1);
  assert.equal(json.state_present, true);
  assert.equal(json.agent_surface.agents_checked, 0);
  assert.ok(json.ledger.events_checked >= 1);
  assert.equal(await snapshot(join(root, '.gubern')), before, 'nothing written to the state');
});

test('coherence fails closed on bad options with empty stdout', async (t) => {
  const root = await project(t);
  for (const [argv, message] of [
    [['coherence', '--workspace', 'Firm VS'], /--workspace inválido/],
    [['coherence', '--workspace', 'outro'], /não consta no registry/],
    [['coherence', '--limit', '3'], /aceita somente/],
    [['coherence', 'extra'], /aceita somente/],
    [['coherence', '--output', 'yaml'], /json/],
  ] as const) {
    const result = await cli(root, [...argv]);
    assert.notEqual(result.code, 0, argv.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
});
