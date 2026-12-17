import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.js';

// C7-30 (GUB-017, Camada 7 Bloco 7D): conformidade de toda a documentação de
// comandos citada em README.md, CONTRIBUTING.md e docs/13-cli-bootstrap.md.
// Cobertura prévia (não refeita): contract-conformance (vocab do README ⊆
// HELP ou planejados, HELP top-level == despachados, exit codes),
// help-exit-conformance (Examples do HELP executados) e
// help-governance-conformance (comandos de governança no README).
// Lacunas desta frente: (1) menções `gubern ...` em CONTRIBUTING/docs/13 não
// conferidas contra o HELP; (2) vocabulário do README não era exaustivo —
// 10 comandos implementados (workspace inspect/context, task cancel,
// integration evaluate, route consume/refund/budget, runtime auto-retry,
// runtime supervisor start/stop) ausentes do bloco; (3) claims de efeito do
// docs/13 (init não sobrescreve, plan show/list, somente leitura) nunca
// executados como fluxo doc; (4) scripts npm citados nos docs não conferidos
// contra package.json/run-tests.mjs.

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const readRepo = (relative: string): Promise<string> => readFile(join(repoRoot, relative), 'utf8');
const PLANNED = ['audit', 'run', 'wave status'];

function helpPhrases(help: string): string[] {
  const section = help.split('Plan options:')[0] ?? '';
  const phrases: string[] = [];
  for (const line of section.split('\n')) {
    if (!/^ {2}[a-z]/.test(line)) continue;
    const words: string[] = [];
    for (const token of line.trim().split(/\s+/)) {
      if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
      words.push(token);
    }
    if (words.length > 0) phrases.push(words.join(' '));
  }
  return phrases;
}

function commandWords(tokens: string[]): string {
  const words: string[] = [];
  for (const token of tokens) {
    if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
    if (words.length === 2 && !(words[0] === 'runtime' && words[1] === 'supervisor')) break;
    words.push(token);
  }
  return words.join(' ');
}

async function captureHelp(): Promise<string> {
  const captured = { stdout: '' };
  await runCli(['--help'], {
    cwd: repoRoot, env: {},
    stdout: (value: string) => { captured.stdout += value; },
    stderr: () => undefined,
  });
  return captured.stdout;
}

function vocabPhrases(readme: string): string[] {
  const block = readme.split('## Initial command vocabulary')[1]?.split('```')[1] ?? '';
  const phrases: string[] = [];
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('gubern ')) continue;
    const phrase = commandWords(trimmed.split(/\s+/).slice(1));
    if (phrase) phrases.push(phrase);
  }
  return phrases;
}

test('cada comando `gubern ...` citado nos três docs existe no HELP (ou é planejado declarado)', async () => {
  const helpSet = new Set(helpPhrases(await captureHelp()));
  for (const doc of ['README.md', 'CONTRIBUTING.md', 'docs/13-cli-bootstrap.md']) {
    const text = await readRepo(doc);
    const mentioned = new Set<string>();
    for (const match of text.matchAll(/`gubern ([^`]+)`/g)) {
      const phrase = commandWords(match[1]!.trim().split(/\s+/));
      if (phrase) mentioned.add(phrase);
    }
    // docs/13 cita comandos irmãos sem repetir o prefixo (`runtime list`,
    // `runner runs`) na mesma célula da tabela.
    for (const match of text.matchAll(/`(?:gubern )?(runtime list|runner runs|gate checks|review history|doctor|recovery plan)`/g)) {
      mentioned.add(match[1]! === 'doctor' ? 'doctor' : match[1]!);
    }
    for (const phrase of mentioned) {
      assert.ok(helpSet.has(phrase) || PLANNED.includes(phrase), `${doc}: '${phrase}' não existe no HELP nem é planejado declarado`);
    }
    if (doc !== 'CONTRIBUTING.md') {
      assert.ok(mentioned.size > 0, `${doc}: nenhuma menção encontrada (extração quebrada?)`);
    }
  }
});

test('vocabulário do README é exaustivo: HELP implementado == bloco, sem omissão silenciosa', async () => {
  const readme = await readRepo('README.md');
  const helpSet = new Set(helpPhrases(await captureHelp()));
  helpSet.delete('help');
  const vocab = new Set(vocabPhrases(readme));
  for (const planned of PLANNED) vocab.delete(planned);
  assert.deepEqual([...vocab].sort(), [...helpSet].sort());
});

test('scripts e arquivos citados por README/CONTRIBUTING existem (package.json, blueprint, série do run-tests)', async () => {
  const pkg = JSON.parse(await readRepo('package.json')) as { scripts: Record<string, string>; bin: Record<string, string> };
  for (const doc of ['README.md', 'CONTRIBUTING.md']) {
    const text = await readRepo(doc);
    for (const match of text.matchAll(/npm run ([a-z-]+)/g)) {
      assert.ok(match[1]! in pkg.scripts, `${doc}: script npm '${match[1]}' não existe em package.json`);
    }
    assert.ok(text.includes('bash ./scripts/validate-blueprint.sh'), `${doc} deve citar o blueprint`);
  }
  await stat(join(repoRoot, 'scripts/validate-blueprint.sh'));
  assert.equal(pkg.bin.gubern, './dist/src/cli.js', 'npm link do README exige o bin gubern');
  // A lista serial do CONTRIBUTING é a do run-tests.mjs (3 arquivos reais).
  const contributing = await readRepo('CONTRIBUTING.md');
  const runner = await readRepo('scripts/run-tests.mjs');
  for (const name of ['runtime-backoff-supervisor', 'runtime-effect-identity', 'runtime-real-bridge']) {
    assert.ok(runner.includes(`${name}.test.js`), `run-tests.mjs deve listar ${name} na fase serial`);
    assert.ok(contributing.includes(`\`${name}\``), `CONTRIBUTING deve nomear ${name} na fase serial`);
  }
});

test('docs/13 não afirma como presente o que o slice inicial não tinha (runner/runtime adapter/Git write já existem)', async () => {
  const doc13 = await readRepo('docs/13-cli-bootstrap.md');
  assert.equal(doc13.includes('Não há shell runner, runtime adapter, Git write ou dispatch.'), false,
    'docs/13 não pode negar runner/runtime adapter/Git write que o HELP e a CLI já entregam');
  assert.equal(doc13.includes('ainda não lê arquivos internos do workspace'), false,
    'docs/13 não pode negar a descoberta/leitura de contexto que já existe (workspace inspect/context)');
});

interface RunResult { code: number; stdout: string; stderr: string }

async function runIn(cwd: string, env: NodeJS.ProcessEnv, args: string[]): Promise<RunResult> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(args, {
    cwd, env,
    stdout: (value: string) => { stdout += value; },
    stderr: (value: string) => { stderr += value; },
  });
  return { code, stdout, stderr };
}

test('fluxo descrito no docs/13 roda num projeto temporário: init sem sobrescrever, doctor, validate, plan/show/list e históricos', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c730-'));
  t.after(async () => rm(root, { recursive: true, force: true }));

  // docs/13: init cria gubern.yaml, registry e .gubern/plans/; não sobrescreve.
  const init = await runIn(root, {}, ['init']);
  assert.equal(init.code, 0, init.stderr);
  const configPath = join(root, 'gubern.yaml');
  const original = await readFile(configPath, 'utf8');
  await writeFile(configPath, original + '# MARCA-C730\n');
  const again = await runIn(root, {}, ['init']);
  assert.notEqual(again.code, 0);
  assert.equal(again.stdout, '');
  assert.ok((await readFile(configPath, 'utf8')).includes('# MARCA-C730\n'), 'init não pode sobrescrever gubern.yaml existente');
  await stat(join(root, '.gubern', 'plans'));

  // README (Local CLI development): configure a raiz via env, rode doctor e
  // workspace list; docs/13: workspace validate é somente leitura.
  const wsRoot = join(root, 'ws1');
  await mkdir(wsRoot);
  await writeFile(join(wsRoot, 'AGENTS.md'), '# WS1\n');
  for (const args of [
    ['init', '--initial-branch=main'], ['config', 'user.name', 'GUBERN Test'],
    ['config', 'user.email', 'gubern-test@example.invalid'], ['add', 'AGENTS.md'], ['commit', '-m', 'initial'],
  ]) {
    await execFileAsync('git', args, { cwd: wsRoot, timeout: 20_000 });
  }
  await writeFile(join(root, 'config', 'workspaces.yaml'), [
    'version: 1', 'platform: gubern', 'workspaces:',
    '  - id: ws1', '    display_name: WS1', '    kind: software',
    '    root_path_env: GUBERN_WORKSPACE_WS1', '    default_branch: main',
    '    context_sources: [AGENTS.md]', '    policy: ws1-engineering',
    '    authority_domain: product_workspace', '    enabled: true', '',
  ].join('\n'));
  const env = { GUBERN_WORKSPACE_WS1: wsRoot };
  assert.equal((await runIn(root, env, ['doctor'])).code, 0);
  const listed = await runIn(root, env, ['workspace', 'list']);
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /ws1/);
  const validated = await runIn(root, env, ['workspace', 'validate', 'ws1']);
  assert.equal(validated.code, 0, validated.stderr);
  assert.match(validated.stdout, /somente leitura/i);

  // docs/13: plan persiste draft; --output json imprime exatamente o envelope
  // persistido; plan show/list são somente leitura equivalentes.
  const created = await runIn(root, env, [
    'plan', 'Objetivo C7-30', '--workspace', 'ws1', '--risk', 'L1',
    '--accept', 'criterio um', '--output', 'json',
  ]);
  assert.equal(created.code, 0, created.stderr);
  const envelope = JSON.parse(created.stdout) as { task_id: string; status: string };
  assert.equal(envelope.status, 'draft');
  const persisted = JSON.parse(await readFile(join(root, '.gubern', 'plans', `${envelope.task_id}.json`), 'utf8')) as unknown;
  assert.deepEqual(envelope, persisted);
  const shown = await runIn(root, env, ['plan', 'show', envelope.task_id]);
  assert.equal(shown.code, 0, shown.stderr);
  assert.deepEqual(JSON.parse(shown.stdout) as unknown, persisted);
  const listedPlans = await runIn(root, env, ['plan', 'list']);
  assert.equal(listedPlans.code, 0, listedPlans.stderr);
  assert.equal((JSON.parse(listedPlans.stdout) as unknown[]).length, 1);

  // docs/13: históricos runtime list/runner runs/gate checks/review history
  // inspecionam registros locais recentes (somente leitura), exit 0.
  for (const args of [['runtime', 'list'], ['runner', 'runs'], ['gate', 'checks'], ['review', 'history'], ['recovery', 'plan']]) {
    const result = await runIn(root, env, args);
    assert.equal(result.code, 0, `${args.join(' ')}: ${result.stderr}`);
  }
});
