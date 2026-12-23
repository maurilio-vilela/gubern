import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.js';

// C9-09 (Camada 9 Bloco 9B, GUB-017): pino "golden" da superfície textual
// da CLI ANTES de qualquer movimento de código da modularização
// (C9-10..C9-18). As suítes de conformidade existentes provam que frases
// despacham, que opções documentadas são aceitas e que os Examples
// executam — mas nenhuma falha se uma palavra do HELP, um código de saída
// ou um diagnóstico estável mudar durante a extração. Este arquivo é
// essa rede: compara byte a byte (exit code + stdout + stderr) a saída
// gravada em test/golden/help.txt. Se o golden mudar porque a
// modularização alterou comportamento, a PR está errada — a correção é
// no código movido, nunca regenerar o golden para acomodar o desvio.
// Atualização legítima do golden exige mudança intencional de texto do
// HELP na mesma PR, com o diff do arquivo revisado como contrato.
//
// Realidade pinada, não aspiração: hoje NÃO existe help por subcomando.
// `argv.includes('--help')` (ou argv vazio / argv[0] === 'help') imprime
// o HELP global único, exit 0, stderr vazio — em qualquer posição dos
// tokens. A matriz abaixo cobre todas as frases da seção Commands: do
// próprio golden (parseada do arquivo gravado, não de lista paralela que
// pode apodrecer): comando novo no HELP sem atualizar golden+contagem
// falha aqui. Os erros pinados são só os estáveis e anteriores a
// qualquer leitura de estado (validação de forma/opção no despacho e no
// parser de args), exercitados num diretório temporário vazio: nenhum
// depende de fixture, caminho local ou relógio.

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const GOLDEN_HELP = join(repoRoot, 'test', 'golden', 'help.txt');

// Inventário fechado dos comandos de topo hoje. Frase nova no HELP muda
// o golden (e falha no byte a byte); este conjunto obriga a decisão
// explícita de registrar o comando novo também aqui.
const TOP_LEVEL_COMMANDS: readonly string[] = [
  'agent', 'alerts', 'bridge', 'briefing', 'ceo', 'coherence', 'connector',
  'delegation', 'doctor', 'gate', 'help', 'init', 'integration', 'ledger',
  'memory', 'org-view', 'plan', 'recovery', 'report', 'review', 'route',
  'routine', 'runner', 'runtime', 'skill', 'status', 'task', 'vault',
  'workspace', 'worktree',
];

// Frases da seção Commands: do golden na main da210dd (C9-08). Pinado
// junto do arquivo: adicionar/remover comando no HELP exige atualizar
// golden, contagem e (se for comando de topo) TOP_LEVEL_COMMANDS.
const EXPECTED_PHRASE_COUNT = 110;

interface RunResult { readonly code: number; readonly stdout: string; readonly stderr: string }

async function runIn(cwd: string, args: readonly string[]): Promise<RunResult> {
  let stdout = '';
  let stderr = '';
  const code = await runCli([...args], {
    cwd,
    env: {},
    stdout: (value: string) => { stdout += value; },
    stderr: (value: string) => { stderr += value; },
  });
  return { code, stdout, stderr };
}

/** Frases de comando do golden: linhas indentadas com dois espaços na
 * seção `Commands:` até a linha em branco; os tokens do comando são os
 * iniciais em minúsculo/dígito/hífen (máx. 3), parando no placeholder,
 * na opção ou na descrição. A linha de continuação (`With --apply...`)
 * não é frase: sua indentação não é de dois espaços. */
function goldenPhrases(helpText: string): string[][] {
  const lines = helpText.split('\n');
  const start = lines.indexOf('Commands:');
  assert.ok(start >= 0, 'golden sem seção Commands:');
  const phrases: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (line === '') break;
    if (!line.startsWith('  ') || line[2] === ' ') continue;
    const chunk = line.trim().split(/\s{2,}/)[0]!;
    const tokens: string[] = [];
    for (const token of chunk.split(' ')) {
      if (tokens.length >= 3 || !/^[a-z0-9][a-z0-9-]*$/.test(token)) break;
      tokens.push(token);
    }
    assert.ok(tokens.length >= 1, `frase não parseável no golden: ${JSON.stringify(line)}`);
    phrases.push(tokens);
  }
  return phrases;
}

test('golden do --help: sem args, help e --help em qualquer posição imprimem o texto gravado (exit 0, stderr vazio)', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'gubern-c9-09-help-'));
  t.after(async () => { await rm(cwd, { recursive: true, force: true }); });
  const golden = await readFile(GOLDEN_HELP, 'utf8');
  assert.ok(golden.endsWith('\n') && !golden.endsWith('\n\n'), 'golden termina com exatamente um \\n');
  const variants: readonly (readonly string[])[] = [
    [],
    ['--help'],
    ['help'],
    ['help', 'plan'],
    ['--help', 'plan'],
    ['plan', 'list', '--help'],
    ['vault', 'rotate', '--help'],
    ['runtime', 'supervisor', 'start', '--help'],
  ];
  for (const args of variants) {
    const result = await runIn(cwd, args);
    assert.equal(result.code, 0, `${JSON.stringify(args)}: exit`);
    assert.equal(result.stderr, '', `${JSON.stringify(args)}: stderr`);
    assert.equal(result.stdout, golden, `${JSON.stringify(args)}: stdout != golden`);
  }
});

test('golden do --help: toda frase de Commands: seguida de --help imprime o golden exato', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'gubern-c9-09-matrix-'));
  t.after(async () => { await rm(cwd, { recursive: true, force: true }); });
  const golden = await readFile(GOLDEN_HELP, 'utf8');
  const phrases = goldenPhrases(golden);
  assert.equal(phrases.length, EXPECTED_PHRASE_COUNT, 'contagem de frases do golden');
  assert.deepEqual(
    [...new Set(phrases.map((phrase) => phrase[0]!))].sort(),
    [...TOP_LEVEL_COMMANDS].sort(),
    'comandos de topo do golden divergem do inventário fechado',
  );
  for (const phrase of phrases) {
    const result = await runIn(cwd, [...phrase, '--help']);
    assert.equal(result.code, 0, `${phrase.join(' ')} --help: exit`);
    assert.equal(result.stderr, '', `${phrase.join(' ')} --help: stderr`);
    assert.equal(result.stdout, golden, `${phrase.join(' ')} --help: stdout != golden`);
  }
});

test('versão estável: --version e -V imprimem uma linha só, sem stderr', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'gubern-c9-09-version-'));
  t.after(async () => { await rm(cwd, { recursive: true, force: true }); });
  for (const args of [['--version'], ['-V']] as const) {
    const result = await runIn(cwd, args);
    assert.equal(result.code, 0, `${args[0]}: exit`);
    assert.equal(result.stdout, 'gubern 0.1.0\n', `${args[0]}: stdout`);
    assert.equal(result.stderr, '', `${args[0]}: stderr`);
  }
});

// Erros estáveis anteriores a qualquer leitura de estado: a forma do
// comando/opções é recusada no despacho ou no parser — o diretório vazio
// prova que nenhum deles toca o disco antes de recusar.
const STABLE_ERRORS: readonly { readonly name: string; readonly args: readonly string[]; readonly stderr: string }[] = [
  { name: 'comando desconhecido', args: ['frobnicate'], stderr: 'Erro: Comando desconhecido ou uso inválido. Execute gubern --help.\n' },
  { name: 'flag desconhecida como comando', args: ['--bogus'], stderr: 'Erro: Comando desconhecido ou uso inválido. Execute gubern --help.\n' },
  { name: 'workspace sem subcomando', args: ['workspace'], stderr: 'Erro: Comando desconhecido ou uso inválido. Execute gubern --help.\n' },
  { name: 'workspace com subcomando não despachado', args: ['workspace', 'bogus'], stderr: 'Erro: Comando desconhecido ou uso inválido. Execute gubern --help.\n' },
  { name: 'init com positional', args: ['init', 'extra'], stderr: 'Erro: init aceita somente --directory.\n' },
  { name: 'doctor com --output não-json', args: ['doctor', '--output', 'yaml'], stderr: 'Erro: doctor aceita somente --output json.\n' },
  { name: 'doctor com positional', args: ['doctor', 'extra'], stderr: 'Erro: doctor aceita somente --config e --output json.\n' },
  { name: 'opção repetida recusada uma vez', args: ['doctor', '--config', 'a.yaml', '--config', 'b.yaml'], stderr: 'Erro: A opção --config só pode ser informada uma vez.\n' },
  { name: 'opção sem valor no fim', args: ['doctor', '--output'], stderr: 'Erro: A opção --output precisa de um valor.\n' },
  { name: 'opção desconhecida do parser', args: ['plan', '--bogus'], stderr: 'Erro: Opção desconhecida: --bogus.\n' },
  { name: 'opção conhecida sem valor', args: ['plan', '--workspace'], stderr: 'Erro: A opção --workspace precisa de um valor.\n' },
  { name: 'workspace list --output não-json', args: ['workspace', 'list', '--output', 'yaml'], stderr: 'Erro: workspace list aceita somente --output json.\n' },
];

test('erros estáveis: exit 1, stdout vazio e stderr byte a byte (sem tocar estado)', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'gubern-c9-09-errors-'));
  t.after(async () => { await rm(cwd, { recursive: true, force: true }); });
  for (const { name, args, stderr } of STABLE_ERRORS) {
    const result = await runIn(cwd, args);
    assert.equal(result.code, 1, `${name}: exit`);
    assert.equal(result.stdout, '', `${name}: stdout`);
    assert.equal(result.stderr, stderr, `${name}: stderr`);
  }
});
