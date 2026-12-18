import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.js';

// Conformidade docs ↔ HELP ↔ CLI dos comandos acrescentados depois da
// Frente 91 (GUB-017, C6-17): coherence, routine serve, delegation, ceo,
// memory, agent assign e vault. Para o vault, só HELP/texto é exercitado
// aqui pela CLI pública — nenhum src/ do cofre é tocado por esta frente.
//
// Cobertura prévia conferida: governance-cli-conformance lista os
// subcomandos de governança+coherence no HELP (sem vault) e prova a
// recusa pré-estado de opções inválidas via CLI; help-exit-conformance
// executa cada exemplo do bloco Example: na fixture íntegra (exemplos de
// governança: agent register/list, memory write, ceo ask, routine
// list/tick); contract-conformance prova HELP top-level == despachados e
// vocabulário do README ⊆ HELP. Lacunas desta frente: (1) HELP omitia as
// opções --as/--port/--domain/--kind/--agent/--conversation e o --as
// obrigatório de agent retire e routine approve|pause|resume;
// vault generate omitia --workspace/--domain obrigatórios e memory show
// omitia --agent; (2) nenhum teste ligava cada subcomando listado no HELP
// ao seu handler (incluindo vault); (3) README sem esses comandos;
// (4) docs/58 §8 declarava "Pendente" a CLI memory já entregue em §10.

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const readRepo = (relativePath: string): Promise<string> => readFile(join(repoRoot, relativePath), 'utf8');

const CONFIG = ['version: 1', 'workspace_registry: config/workspaces.yaml', 'state_dir: .gubern', 'default_workspace: null', ''].join('\n');
const REGISTRY = JSON.stringify({
  version: 1,
  platform: 'gubern',
  workspaces: [
    { id: 'gubern', display_name: 'GUBERN', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_GUBERN', default_branch: 'main',
      context_sources: ['AGENTS.md'], policy: 'gubern-engineering', authority_domain: 'gubern_owner', enabled: true },
  ],
});

async function project(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-help-governance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY);
  return root;
}

async function cli(root: string, argv: readonly string[], env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli([...argv], { cwd: root, env, stdout: (v) => { stdout += v; }, stderr: (v) => { stderr += v; } });
  return { code, stdout, stderr };
}

async function helpText(root: string): Promise<string> {
  const result = await cli(root, ['--help']);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

async function snapshot(root: string): Promise<string[]> {
  const entries: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name);
      const info = await lstat(path);
      const rel = relative(root, path);
      const mode = (info.mode & 0o777).toString(8);
      if (info.isDirectory()) { entries.push(`${rel}/ ${mode}`); await walk(path); }
      else if (info.isFile()) entries.push(`${rel} ${mode} ${info.size} ${createHash('sha256').update(await readFile(path)).digest('hex')}`);
      else entries.push(`${rel} link`);
    }
  }
  await walk(root);
  return entries;
}

async function assertInvalid(root: string, argv: readonly string[], stderrPattern: RegExp, env?: NodeJS.ProcessEnv): Promise<void> {
  const before = await snapshot(root);
  const result = await cli(root, argv, env);
  assert.equal(result.code, 1, `${argv.join(' ')} deveria sair 1: ${result.stdout} ${result.stderr}`);
  assert.equal(result.stdout, '', `${argv.join(' ')} não deveria escrever em stdout`);
  assert.match(result.stderr, stderrPattern, `${argv.join(' ')}: ${result.stderr}`);
  assert.deepEqual(await snapshot(root), before, `${argv.join(' ')} não deveria mutar a árvore`);
}

const COMMANDS_UNDER_CONFORMITY = [
  'coherence', 'routine serve',
  'delegation list', 'delegation show', 'delegation approve', 'delegation reject', 'delegation dispatch',
  'ceo ask', 'ceo list', 'ceo thread',
  'memory write', 'memory show', 'memory remove',
  'agent assign',
  'vault init-key', 'vault list', 'vault generate', 'vault remove', 'vault rotate',
] as const;

test('HELP lista cada comando da conformidade C6-17 e cada um despacha ao próprio handler', async (t) => {
  const root = await project(t);
  const help = await helpText(root);
  for (const token of COMMANDS_UNDER_CONFORMITY) {
    const pattern = new RegExp('(^|\\n)\\s*' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|<|\\[)');
    assert.match(help, pattern, `HELP deveria listar ${token}`);
  }
  // Despacho provado sem executar o efeito: opção estrangeira ou pré-condição
  // ausente recusa com a mensagem do próprio ramo (nunca "Comando desconhecido").
  await assertInvalid(root, ['coherence', '--output', 'yaml'], /coherence aceita somente --output json/);
  await assertInvalid(root, ['routine', 'serve', '--output', 'json'], /routine serve não aceita --output/);
  await assertInvalid(root, ['delegation', 'show', '--as', 'owner-user'], /Uso inválido\. Execute gubern delegation/);
  await assertInvalid(root, ['ceo', 'thread', '--as', 'owner-user'], /Uso inválido\. Execute gubern ceo/);
  await assertInvalid(root, ['memory', 'show', '--as', 'owner-user'], /Informe o agente com --agent <agent-id>/);
  await assertInvalid(root, ['agent', 'assign', 'task_11111111-1111-4111-8111-111111111111', 'ceo', '--output', 'json'], /agent assign não aceita --output/);
  await assertInvalid(root, ['vault', 'init-key', 'relative-key.bin', '--output', 'json'], /vault init-key não aceita --output/);
  await assertInvalid(root, ['vault', 'list'], /Defina GUBERN_VAULT_KEY_FILE/);
  // vault fica fora da sonda pré-estado pelo gate GUB-012 (src/cli.ts): a
  // recusa de --domain é do handler, sem promessa de árvore intacta aqui.
  const missingDomain = await cli(root, ['vault', 'generate', 'ref-x', '--workspace', 'gubern', '--as', 'owner-user']);
  assert.equal(missingDomain.code, 1, missingDomain.stdout);
  assert.equal(missingDomain.stdout, '');
  assert.match(missingDomain.stderr, /--domain tenant\|product_master\|gubern_owner/);
  await assertInvalid(root, ['vault', 'remove', 'ref-x'], /Informe o dono que executa a ação com --as <owner-id>/);
});

test('HELP declara as opções obrigatórias dos escritores e a porta padrão do routine serve', async (t) => {
  const root = await project(t);
  const help = await helpText(root);
  // --as anotado também onde o handler o exige (antes só em register/create/assign...).
  for (const line of ['agent retire', 'routine approve', 'routine pause', 'routine resume']) {
    const match = help.split('\n').find((candidate) => candidate.trim().startsWith(line + ' '));
    assert.ok(match?.includes('(--as)'), `HELP deveria anotar (--as) em ${line}: ${match}`);
  }
  assert.match(help, /vault generate <ref>\s+Generate.*--workspace <ws> --domain <d> --as required/);
  assert.match(help, /memory show\s+Show.*--agent <id> --as required/);
  assert.match(help, /routine serve\s+Serve.*\[--port <n>\].*8742/);
  assert.match(help, /--as <owner-id>\s+Owning user executing a governance action/);
  assert.match(help, /--domain <domain>\s+Authority domain tenant\|product_master\|gubern_owner \(memory write and vault generate only\)/);
  assert.match(help, /--kind <kind>\s+Memory note kind \(memory write only\)/);
  assert.match(help, /--agent <id>\s+Agent whose visible memory is shown \(memory show only\)/);
  assert.match(help, /--conversation <id>\s+Existing CEO conversation to continue \(ceo ask only\)/);
  assert.match(help, /--port <n>\s+Loopback port \(routine serve only; default: 8742\)/);
  // Escopos corrigidos: --file também serve aos arquivos de governança e
  // --title não é só do bridge request.
  assert.match(help, /--file <path>.*agent register, routine create, memory write, ceo ask/);
  assert.match(help, /--title <text>.*bridge request only.*memory write only/);
});

test('vault pela CLI: init-key fora do projeto, list/generate/remove com a chave do ambiente', async (t) => {
  const root = await project(t);
  const keyDir = await mkdtemp(join(tmpdir(), 'gubern-vault-key-'));
  t.after(() => rm(keyDir, { recursive: true, force: true }));
  const keyPath = join(keyDir, 'master.key');
  const created = await cli(root, ['vault', 'init-key', keyPath]);
  assert.equal(created.code, 0, created.stderr);
  assert.match(created.stdout, /Chave do cofre criada \(0600\)/);
  assert.match(created.stdout, /GUBERN_VAULT_KEY_FILE=/);
  const env = { GUBERN_VAULT_KEY_FILE: keyPath };
  const listed = await cli(root, ['vault', 'list'], env);
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /Cofre vazio/);
  const generated = await cli(root, ['vault', 'generate', 'routine-webhook/daily', '--workspace', 'gubern', '--domain', 'tenant', '--as', 'owner-user'], env);
  assert.equal(generated.code, 0, generated.stderr);
  const shownSecret = /Valor, mostrado só agora:\n([0-9a-f]+)\n/.exec(generated.stdout)?.[1];
  assert.ok(shownSecret, generated.stdout);
  const listedAfter = await cli(root, ['vault', 'list', '--output', 'json'], env);
  assert.equal(listedAfter.code, 0, listedAfter.stderr);
  assert.ok(listedAfter.stdout.includes('routine-webhook/daily'), listedAfter.stdout);
  assert.equal(listedAfter.stdout.includes(shownSecret), false, 'list não pode repetir o segredo mostrado uma vez');
  const removed = await cli(root, ['vault', 'remove', 'routine-webhook/daily', '--as', 'owner-user'], env);
  assert.equal(removed.code, 0, removed.stderr);
  await assertInvalid(root, ['vault', 'remove', 'routine-webhook/daily', '--as', 'owner-user'], /ref_not_found/, env);
});

test('docs: README lista os comandos, docs/57 fixa a porta do serve e docs/58 §8 não declara pendente o entregue', async (t) => {
  const readme = await readRepo('README.md');
  const block = readme.split('## Initial command vocabulary')[1]?.split('```')[1] ?? '';
  for (const token of ['gubern coherence', 'gubern agent assign', 'gubern memory show', 'gubern ceo thread',
    'gubern delegation list', 'gubern delegation approve', 'gubern vault generate', 'gubern vault init-key', 'gubern routine serve']) {
    assert.ok(block.split('\n').some((line) => line.trim().startsWith(token + ' ')), `README deveria listar ${token}`);
  }
  assert.ok(block.includes('gubern vault generate <ref> --workspace <ws> --domain <d> --as <owner-id>'));
  assert.ok(block.includes('gubern routine serve [--port <n>]'));
  const docs57 = await readRepo('docs/57-governed-routines-and-agents.md');
  assert.match(docs57, /routine serve \[--port <n>\]/);
  assert.match(docs57, /porta padrão\s*\n?\s*8742/);
  const docs58 = await readRepo('docs/58-persistent-agents-and-delegation.md');
  const section8 = docs58.split('## 8.')[1]?.split('## 9.')[0] ?? '';
  assert.equal(section8.includes('Pendente: injetar notas'), false, 'docs/58 §8 não pode declarar pendente o que §10/§12 entregaram');
  assert.match(section8, /§10/);
});
