import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';

// C7-19: varredura transversal de erro cru na CLI (cofre fora, gate GUB-012).
// Nenhum comando expõe SyntaxError/TypeError/RangeError, código do SO
// (ENOENT/EACCES/...), stack ou caminho absoluto ao usuário, com o estado
// corrompido de várias formas. Sonda pré-fix (mesma fixture): config
// ausente/ilegível/vazia com YAML inválido vazava caminho absoluto + código
// + trecho do arquivo; diretório de estado ilegível vazava EACCES com
// caminho em workspace inspect/connector/runner; --file ausente vazava
// ENOENT com lstat em agent register/routine/memory/ceo.

async function cli(root: string, argv: string[], env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, { cwd: root, env, stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; } });
  return { code, stdout, stderr };
}

async function project(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-raw-error-sweep-'));
  t.after(() => chmod(join(root, '.gubern'), 0o755).catch(() => undefined)
    .then(() => chmod(join(root, 'gubern.yaml'), 0o644).catch(() => undefined))
    .then(() => rm(root, { recursive: true, force: true })));
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'firmvs'), { recursive: true });
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null }));
  await writeFile(join(root, 'config/workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS', default_branch: 'main',
      context_sources: ['README.md'], policy: 'raw-error-sweep-test', authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  await writeFile(join(root, 'firmvs/README.md'), '# hi\n');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const planned = await cli(root, ['plan', 'Organizar o backlog', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Backlog ok'], env);
  assert.equal(planned.code, 0, planned.stderr);
  return { root, env };
}

const RAW_ERROR = /(SyntaxError|TypeError|RangeError|ReferenceError|YAMLParseError|ENOENT|EACCES|ENOTDIR|EISDIR|EPERM|ELOOP|ENOSPC|ERR_[A-Z]+|node:internal|at line \d+, column|\bat\s+\S+\s*\()/;

const SWEEP: string[][] = [
  ['doctor'], ['status'], ['alerts'], ['coherence'],
  ['ledger', 'list'], ['ledger', 'list', '--output', 'json'], ['ledger', 'summary'], ['ledger', 'verify'], ['ledger', 'gaps'], ['ledger', 'freshness'],
  ['workspace', 'list'], ['workspace', 'validate', 'firmvs'], ['workspace', 'inspect', 'firmvs'], ['workspace', 'context', 'firmvs'],
  ['plan', 'list'], ['plan', 'dag'], ['plan', 'show', 'task_11111111-1111-4111-8111-111111111111'],
  ['task', 'list'], ['task', 'scheduler'],
  ['gate', 'list'], ['gate', 'checks'], ['report', 'task_11111111-1111-4111-8111-111111111111'],
  ['review', 'list'], ['review', 'history'],
  ['skill', 'list'], ['skill', 'validate'], ['connector', 'list'], ['connector', 'validate'],
  ['route', 'list'], ['route', 'validate'],
  ['runtime', 'list'], ['runtime', 'cost'], ['runtime', 'supervisor', 'status'],
  ['runtime', 'status', '88888888-8888-4888-8888-888888888888'],
  ['recovery', 'plan'], ['agent', 'list'], ['routine', 'list'],
  ['delegation', 'list', '--as', 'owner-1'], ['ceo', 'list', '--as', 'owner-1'],
  ['runner', 'profiles'], ['runner', 'runs'],
  ['worktree', 'list'], ['bridge', 'requests', 'dialogix', '--workspace', 'firmvs'],
  ['memory', 'show', '--agent', 'help-ceo', '--as', 'owner-1'],
  ['integration', 'evaluate', 'task_11111111-1111-4111-8111-111111111111'],
];

async function assertNoRawError(root: string, env: NodeJS.ProcessEnv, label: string) {
  for (const argv of SWEEP) {
    const result = await cli(root, argv, env);
    assert.ok(result.code === 0 || result.code === 1, `${label}: ${argv.join(' ')} exit ${result.code}`);
    assert.doesNotMatch(result.stderr, RAW_ERROR, `${label}: ${argv.join(' ')} stderr cru: ${result.stderr}`);
    assert.doesNotMatch(result.stdout, RAW_ERROR, `${label}: ${argv.join(' ')} stdout cru: ${result.stdout}`);
    assert.ok(!result.stderr.includes(root), `${label}: ${argv.join(' ')} vaza caminho absoluto: ${result.stderr}`);
    assert.ok(!result.stdout.includes(root), `${label}: ${argv.join(' ')} vaza caminho absoluto no stdout: ${result.stdout}`);
  }
}

async function corruptState(stateDir: string, content: string | Buffer) {
  async function walk(dir: string): Promise<void> {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) await writeFile(path, content);
    }
  }
  await walk(stateDir);
}

test('sweep: corrupted JSON state never surfaces raw errors on any command', async (t) => {
  const { root, env } = await project(t);
  await corruptState(join(root, '.gubern'), '{json-corrompido!!');
  await assertNoRawError(root, env, 'json-corrompido');
});

test('sweep: binary-garbage state never surfaces raw errors on any command', async (t) => {
  const { root, env } = await project(t);
  await corruptState(join(root, '.gubern'), Buffer.from([0, 255, 254, 1, 2, 3]));
  await assertNoRawError(root, env, 'lixo-binario');
});

test('sweep: ledger replaced by a directory never surfaces raw errors', async (t) => {
  const { root, env } = await project(t);
  const ledger = join(root, '.gubern', 'events', 'ledger.ndjson');
  await rm(ledger, { force: true });
  await mkdir(ledger);
  await assertNoRawError(root, env, 'ledger-diretorio');
});

test('sweep: unreadable state directory never surfaces raw errors', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root ignora permissões'); return; }
  const { root, env } = await project(t);
  await chmod(join(root, '.gubern'), 0o000);
  try { await assertNoRawError(root, env, 'estado-ilegivel'); }
  finally { await chmod(join(root, '.gubern'), 0o755); }
});

test('missing project config fails with a stable PT error, no path, no OS code', async (t) => {
  const { root, env } = await project(t);
  await rm(join(root, 'gubern.yaml'));
  for (const argv of [['doctor'], ['ledger', 'list'], ['plan', 'list']]) {
    const result = await cli(root, argv, env);
    assert.equal(result.code, 1, argv.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Erro: Não foi possível ler o arquivo de configuração: gubern\.yaml\.\n$/);
  }
});

test('invalid YAML config fails stably without echoing file contents or paths', async (t) => {
  const { root, env } = await project(t);
  await writeFile(join(root, 'gubern.yaml'), 'segredo-token-xyz: [quebrado\n');
  const result = await cli(root, ['doctor'], env);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^Erro: YAML inválido no arquivo de configuração: gubern\.yaml\.\n$/);
  assert.ok(!result.stderr.includes('segredo-token-xyz'), 'trecho do arquivo não pode vazar');
});

test('unreadable project config fails with a stable PT error', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { t.skip('root ignora permissões'); return; }
  const { root, env } = await project(t);
  await chmod(join(root, 'gubern.yaml'), 0o000);
  try {
    const result = await cli(root, ['ledger', 'list'], env);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^Erro: Não foi possível ler o arquivo de configuração: gubern\.yaml\.\n$/);
  } finally { await chmod(join(root, 'gubern.yaml'), 0o644); }
});

test('config shape errors name only the basename, never the absolute path', async (t) => {
  const { root, env } = await project(t);
  const original = await readFile(join(root, 'gubern.yaml'), 'utf8');
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ ...JSON.parse(original), bogus_field: 1 }));
  const result = await cli(root, ['doctor'], env);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gubern\.yaml: campo desconhecido: bogus_field/);
  assert.ok(!result.stderr.includes(root));
});

test('missing --file inputs fail with a stable PT error, never ENOENT', async (t) => {
  const { root, env } = await project(t);
  const cases: string[][] = [
    ['agent', 'register', '--file', 'missing.yaml', '--as', 'owner-1'],
    ['routine', 'create', '--file', 'missing.yaml', '--as', 'owner-1'],
    ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'firmvs', '--kind', 'fact', '--title', 'x', '--file', 'missing.md', '--as', 'owner-1'],
    ['ceo', 'ask', '--workspace', 'firmvs', '--file', 'missing.md', '--as', 'owner-1'],
    ['plan', 'decompose', '--file', 'missing.json'],
  ];
  for (const argv of cases) {
    const result = await cli(root, argv, env);
    assert.equal(result.code, 1, argv.join(' '));
    assert.equal(result.stdout, '', argv.join(' '));
    assert.doesNotMatch(result.stderr, RAW_ERROR, argv.join(' '));
    assert.ok(!result.stderr.includes(root), argv.join(' '));
  }
  const agent = await cli(root, ['agent', 'register', '--file', 'missing.yaml', '--as', 'owner-1'], env);
  assert.match(agent.stderr, /Não foi possível ler o arquivo informado/);
});
