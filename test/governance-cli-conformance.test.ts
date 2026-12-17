import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';

const CONFIG = ['version: 1', 'workspace_registry: config/workspaces.yaml', 'state_dir: .gubern', 'default_workspace: null', ''].join('\n');
const REGISTRY = JSON.stringify({
  version: 1,
  platform: 'gubern',
  workspaces: [
    { id: 'gubern', display_name: 'GUBERN', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_GUBERN', default_branch: 'main',
      context_sources: ['AGENTS.md'], policy: 'gubern-engineering', authority_domain: 'gubern_owner', enabled: true },
    { id: 'off', display_name: 'Off', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_OFF', default_branch: 'main',
      context_sources: ['AGENTS.md'], policy: 'off-engineering', authority_domain: 'gubern_owner', enabled: false },
  ],
});

const CEO = ['agent_id: ceo', 'role: ceo', 'sponsor_id: owner-user', 'domain: gubern_owner', 'workspace_id: gubern',
  'department_id: board', 'max_risk_level: L3', 'max_task_cost: 10', 'currency: USD', 'max_turns: 60', 'persona: Direto.', ''].join('\n');
const ROUTINE = ['routine_id: daily-brief', 'workspace_id: gubern', "schedule: '0 9 * * *'", 'time_zone: America/Sao_Paulo', 'template:',
  '  objective: Resumo diário das tarefas', '  acceptance_criteria: [resumo publicado]', '  constraints: [somente leitura]',
  '  risk_level: L1', '  budget: { max_estimated_cost: 1, currency: USD, max_runtime_seconds: 600 }', ''].join('\n');

async function project(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-governance-conformance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY);
  await writeFile(join(root, 'ceo.yaml'), CEO);
  await writeFile(join(root, 'routine.yaml'), ROUTINE);
  await writeFile(join(root, 'note.md'), 'Releases só às terças.\n');
  await writeFile(join(root, 'msg.md'), 'Qual é o estado do workspace?\n');
  return root;
}

async function cli(root: string, argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, { cwd: root, env: {}, stdout: (v) => { stdout += v; }, stderr: (v) => { stderr += v; } });
  return { code, stdout, stderr };
}

/** Árvore completa (dirs incluidos): um veto inválido não pode criar `.gubern/` nem tocar arquivo algum. */
async function snapshot(root: string): Promise<string[]> {
  const entries: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name);
      const info = await lstat(path);
      const rel = relative(root, path);
      const mode = (info.mode & 0o777).toString(8);
      if (info.isDirectory()) {
        entries.push(`${rel}/ ${mode}`);
        await walk(path);
      } else if (info.isFile()) {
        entries.push(`${rel} ${mode} ${info.size} ${createHash('sha256').update(await readFile(path)).digest('hex')}`);
      } else {
        entries.push(`${rel} link`);
      }
    }
  }
  await walk(root);
  return entries;
}

async function assertInvalid(root: string, argv: string[], stderrPattern: RegExp): Promise<void> {
  const before = await snapshot(root);
  const result = await cli(root, argv);
  assert.equal(result.code, 1, `${argv.join(' ')} deveria sair 1: ${result.stdout} ${result.stderr}`);
  assert.equal(result.stdout, '', `${argv.join(' ')} não deveria escrever em stdout`);
  assert.match(result.stderr, stderrPattern, `${argv.join(' ')}: ${result.stderr}`);
  assert.deepEqual(await snapshot(root), before, `${argv.join(' ')} não deveria mutar a árvore`);
}

test('readers on a fresh project reject invalid --output/foreign options without creating state', async (t) => {
  const root = await project(t);
  await assertInvalid(root, ['agent', 'list', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['agent', 'list', '--as', 'owner-user'], /agent list não aceita --as/);
  await assertInvalid(root, ['agent', 'list', '--bogus', 'x'], /Opção desconhecida: --bogus/);
  await assertInvalid(root, ['routine', 'list', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['routine', 'list', '--workspace', 'gubern'], /routine list não aceita --workspace/);
  await assertInvalid(root, ['ceo', 'list', '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['ceo', 'list'], /Informe o dono que executa a ação com --as/);
  await assertInvalid(root, ['memory', 'show', '--agent', 'ceo', '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['ceo', 'thread', 'conv-' + '0'.repeat(16), '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['delegation', 'list', '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['delegation', 'list'], /Informe o dono que executa a ação com --as/);
  await assertInvalid(root, ['delegation', 'show', 'prop-any', '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['coherence', '--output', 'yaml'], /coherence aceita somente --output json/);
  await assertInvalid(root, ['coherence', '--workspace', 'Bad_WS'], /--workspace inválido para coherence/);
});

test('writers reject invalid options/identity on a fresh project without creating state', async (t) => {
  const root = await project(t);
  await assertInvalid(root, ['agent', 'register', '--file', 'ceo.yaml'], /--as <owner-id>/);
  await assertInvalid(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user', '--output', 'yaml'], /agent register não aceita --output/);
  await assertInvalid(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user', '--as', 'other-owner'], /só pode ser informada uma vez/);
  await assertInvalid(root, ['agent', 'retire', 'ceo'], /--as <owner-id>/);
  await assertInvalid(root, ['agent', 'assign', 'task_any', 'ceo'], /--as <owner-id>/);
  await assertInvalid(root, ['routine', 'create', '--file', 'routine.yaml'], /--as <owner-id>/);
  await assertInvalid(root, ['routine', 'pause', 'daily-brief'], /--as <owner-id>/);
  await assertInvalid(root, ['routine', 'approve', 'missing', '--as', 'owner-user', '--output', 'json'], /routine approve não aceita --output/);
  await assertInvalid(root, ['routine', 'serve', '--port', '99999'], /--port precisa ser um inteiro/);
  await assertInvalid(root, ['routine', 'serve', '--port', '0', '--output', 'json'], /routine serve não aceita --output/);
  const memoryBase = ['memory', 'write', '--workspace', 'gubern', '--kind', 'fact', '--title', 'x', '--file', 'note.md'];
  await assertInvalid(root, memoryBase, /--as <owner-id>/);
  await assertInvalid(root, ['memory', 'write', '--domain', 'nowhere', ...memoryBase.slice(2), '--as', 'owner-user'], /--domain tenant\|product_master\|gubern_owner/);
  await assertInvalid(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'off', '--kind', 'fact', '--title', 'x', '--file', 'note.md', '--as', 'owner-user'], /desabilitado/);
  await assertInvalid(root, ['memory', 'remove', 'note-' + '0'.repeat(32)], /--as <owner-id>/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md'], /--as <owner-id>/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'off', '--file', 'msg.md', '--as', 'owner-user'], /desabilitado/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md', '--as', 'owner-user', '--output', 'json'], /ceo ask não aceita --output/);
  await assertInvalid(root, ['delegation', 'approve', 'prop-any'], /--as <owner-id>/);
  await assertInvalid(root, ['delegation', 'reject', 'prop-any', '--as', 'owner-user', '--output', 'json'], /delegation reject não aceita --output/);
});

test('unknown governance subcommands and malformed shapes fail closed without creating state', async (t) => {
  const root = await project(t);
  await assertInvalid(root, ['agent', 'frobnicate'], /Uso inválido/);
  await assertInvalid(root, ['agent', 'retire'], /Uso inválido/);
  await assertInvalid(root, ['routine', 'frobnicate'], /Uso inválido/);
  await assertInvalid(root, ['routine', 'create', 'extra', '--file', 'routine.yaml', '--as', 'owner-user'], /Uso inválido/);
  await assertInvalid(root, ['memory', 'frobnicate'], /Uso inválido/);
  await assertInvalid(root, ['ceo', 'frobnicate'], /Uso inválido/);
  await assertInvalid(root, ['delegation', 'frobnicate'], /Uso inválido/);
});

test('seeded readers reject invalid --output with identical tree, healthy paths still work', async (t) => {
  const root = await project(t);
  assert.equal((await cli(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user'])).code, 0);
  assert.equal((await cli(root, ['routine', 'create', '--file', 'routine.yaml', '--as', 'owner-user'])).code, 0);
  assert.equal((await cli(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'rule', '--title', 'Janela', '--file', 'note.md', '--as', 'owner-user'])).code, 0);
  const asked = await cli(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md', '--as', 'owner-user']);
  assert.equal(asked.code, 0, asked.stderr);
  const conversationId = /conv-[0-9a-f]{16}/.exec(asked.stdout)![0];

  await assertInvalid(root, ['memory', 'show', '--agent', 'ceo', '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['ceo', 'thread', conversationId, '--as', 'owner-user', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['routine', 'tick', '--output', 'yaml'], /--output aceita somente json/);
  await assertInvalid(root, ['agent', 'list', '--output', 'yaml'], /--output aceita somente json/);

  const shown = JSON.parse((await cli(root, ['memory', 'show', '--agent', 'ceo', '--as', 'owner-user', '--output', 'json'])).stdout);
  assert.equal(shown.notes.length, 1);
  assert.equal(shown.read_only, true);
  const thread = JSON.parse((await cli(root, ['ceo', 'thread', conversationId, '--as', 'owner-user', '--output', 'json'])).stdout);
  assert.equal(thread.turns[0].message, 'Qual é o estado do workspace?');
  assert.equal((await cli(root, ['routine', 'tick', '--output', 'json'])).code, 0);
});

test('writers reject missing files and unknown entities on a fresh project without creating state (C4-4)', async (t) => {
  const root = await project(t);
  const missingTask = 'task_11111111-1111-4111-8111-111111111111';
  // Arquivo inexistente/fora do projeto nos escritores com --file.
  await assertInvalid(root, ['agent', 'register', '--file', 'missing.yaml', '--as', 'owner-user'], /ENOENT/);
  await assertInvalid(root, ['agent', 'register', '--file', '../fora.yaml', '--as', 'owner-user'], /dentro do projeto/);
  await assertInvalid(root, ['routine', 'create', '--file', 'missing.yaml', '--as', 'owner-user'], /ENOENT/);
  await assertInvalid(root, ['routine', 'create', '--file', '../fora.yaml', '--as', 'owner-user'], /dentro do projeto/);
  const memoryWrite = ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'fact', '--title', 'x', '--as', 'owner-user'];
  await assertInvalid(root, [...memoryWrite, '--file', 'missing.md'], /ENOENT/);
  await assertInvalid(root, [...memoryWrite, '--file', '../fora.md'], /dentro do projeto/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'missing.md', '--as', 'owner-user'], /ENOENT/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', '../fora.md', '--as', 'owner-user'], /dentro do projeto/);
  // Entidade inexistente nos escritores com alvo.
  await assertInvalid(root, ['agent', 'retire', 'ghost-agent', '--as', 'owner-user'], /Aposentadoria recusada: unknown_or_retired/);
  await assertInvalid(root, ['agent', 'assign', missingTask, 'ghost-agent', '--as', 'owner-user'], /Agente desconhecido ou aposentado/);
  await assertInvalid(root, ['routine', 'approve', 'ghost-routine', '--as', 'owner-user'], /Rotina desconhecida: ghost-routine/);
  await assertInvalid(root, ['routine', 'pause', 'ghost-routine', '--as', 'owner-user'], /Rotina desconhecida: ghost-routine/);
  await assertInvalid(root, ['routine', 'resume', 'ghost-routine', '--as', 'owner-user'], /Rotina desconhecida: ghost-routine/);
  await assertInvalid(root, ['memory', 'remove', 'note-' + '0'.repeat(32), '--as', 'owner-user'], /Nota desconhecida/);
  await assertInvalid(root, ['delegation', 'approve', 'prop-' + '0'.repeat(16), '--as', 'owner-user'], /Proposta desconhecida/);
  await assertInvalid(root, ['delegation', 'reject', 'prop-' + '0'.repeat(16), '--as', 'owner-user'], /Proposta desconhecida/);
  // CEO/conversa inexistente no ceo ask (arquivo válido, nenhum CEO/conversa).
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md', '--as', 'owner-user'], /Nenhum CEO ativo seu neste workspace/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md', '--conversation', 'conv-' + '0'.repeat(16), '--as', 'owner-user'], /Conversa desconhecida/);
});

test('seeded writers reject missing files/entities with identical tree, healthy paths still work (C4-4)', async (t) => {
  const root = await project(t);
  assert.equal((await cli(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user'])).code, 0);
  assert.equal((await cli(root, ['routine', 'create', '--file', 'routine.yaml', '--as', 'owner-user'])).code, 0);
  assert.equal((await cli(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'rule', '--title', 'Janela', '--file', 'note.md', '--as', 'owner-user'])).code, 0);
  assert.equal((await cli(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md', '--as', 'owner-user'])).code, 0);

  await assertInvalid(root, ['agent', 'retire', 'ghost-agent', '--as', 'owner-user'], /Aposentadoria recusada: unknown_or_retired/);
  await assertInvalid(root, ['agent', 'assign', 'task_11111111-1111-4111-8111-111111111111', 'ceo', '--as', 'owner-user'], /Plano não encontrado/);
  await assertInvalid(root, ['routine', 'pause', 'ghost-routine', '--as', 'owner-user'], /Rotina desconhecida: ghost-routine/);
  await assertInvalid(root, ['memory', 'remove', 'note-' + '0'.repeat(32), '--as', 'owner-user'], /Nota desconhecida/);
  await assertInvalid(root, ['delegation', 'approve', 'prop-' + '0'.repeat(16), '--as', 'owner-user'], /Proposta desconhecida/);
  await assertInvalid(root, ['ceo', 'ask', '--workspace', 'gubern', '--file', 'msg.md', '--conversation', 'conv-' + '0'.repeat(16), '--as', 'owner-user'], /Conversa desconhecida/);
  await assertInvalid(root, ['agent', 'register', '--file', 'missing.yaml', '--as', 'owner-user'], /ENOENT/);
  await assertInvalid(root, ['routine', 'create', '--file', '../fora.yaml', '--as', 'owner-user'], /dentro do projeto/);
  await assertInvalid(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'fact', '--title', 'x', '--file', 'missing.md', '--as', 'owner-user'], /ENOENT/);

  const listed = JSON.parse((await cli(root, ['agent', 'list', '--output', 'json'])).stdout);
  assert.deepEqual(listed.agents.map((a: { agent_id: string }) => a.agent_id), ['ceo']);
});

test('HELP lists every governance subcommand and coherence', async (t) => {
  const root = await project(t);
  const help = await cli(root, ['--help']);
  assert.equal(help.code, 0, help.stderr);
  for (const token of [
    'agent list', 'agent register', 'agent retire', 'agent assign',
    'memory write', 'memory show', 'memory remove',
    'ceo ask', 'ceo list', 'ceo thread',
    'routine list', 'routine create', 'routine approve', 'routine pause', 'routine resume', 'routine tick', 'routine serve',
    'delegation list', 'delegation show', 'delegation approve', 'delegation reject',
    'coherence',
  ]) {
    const pattern = new RegExp('(^|\\n)\\s*' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|<)');
    assert.match(help.stdout, pattern, `HELP deveria listar ${token}`);
  }
  // Exemplos executáveis que faltavam para os escritores de governança (C4-4).
  assert.match(help.stdout, /gubern agent register --file/);
  assert.match(help.stdout, /gubern memory write --domain/);
  assert.match(help.stdout, /gubern ceo ask --workspace/);
});
