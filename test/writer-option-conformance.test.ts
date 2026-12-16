import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runCli } from '../src/cli.js';

// Matriz de conformidade de opções/`--output` e ordem de validação dos
// comandos escritores locais (GUB-017, Frente 92 — Camada 2 item g,
// restante), sobre fixtures temporárias (nunca o estado real).
//
// Vetor inválido = valor de `--output` não suportado, opção global não
// prevista no comando ou opção obrigatória ausente/malformada. Cada
// vetor prova exit 1, `stdout` vazio, diagnóstico exato em `stderr` e
// árvore byte-idêntica; em projeto fresco, nenhum `.gubern/` é criado.
//
// Fail-opens demonstrados por sonda sobre a CLI compilada e corrigidos
// no ponto mínimo (`src/cli.ts`): (a) `task ready|queue|cancel`,
// `worktree create|remove`, `init` e `plan` create ignoravam opções
// alheias (inclusive `--output yaml`) e mutavam sob exit 0 — agora com
// conjunto fechado de opções; (b) `gate check`, `runner run`,
// `runtime run|recover|retry|auto-retry`, `runtime supervisor
// start|stop|run` e `review run` preparavam o estado (mkdir de
// `.gubern/`) antes de validar opções/confirmações — agora validam
// primeiro e preparam o estado só no ramo escritor; (c) `plan` create
// preparava o estado antes de validar risco/critérios/orçamento —
// validações puras movidas para antes da preparação. Controles já
// fechados pinados: bridge writers, route reserve|release|consume,
// `plan revise`, `plan decompose --apply` e `report` validam
// opções/`--output` antes de carregar projeto/estado/autorização.

const execFileAsync = promisify(execFile);
const FAKE_TASK = 'task_99999999-9999-4999-8999-999999999999';
const FAKE_SESSION = '99999999-9999-4999-8999-999999999999';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const CONFIG = [
  'version: 1',
  'workspace_registry: config/workspaces.yaml',
  'state_dir: .gubern',
  'default_workspace: null',
  '',
].join('\n');
const REGISTRY = JSON.stringify({
  version: 1,
  platform: 'gubern',
  workspaces: [
    {
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
    {
      id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'dialogix-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
    {
      id: 'mundo-das-dunas', display_name: 'Mundo das Dunas', kind: 'business_operations',
      root_path_env: 'GUBERN_WORKSPACE_MUNDO_DAS_DUNAS',
      default_branch: 'main', context_sources: ['README.md'], policy: 'mundo-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch { return false; }
}

async function snapshot(root: string): Promise<string> {
  const entries: string[] = [];
  async function walk(dir: string, rel: string): Promise<void> {
    const items = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? rel + '/' + item.name : item.name;
      if (item.isDirectory()) await walk(join(dir, item.name), r);
      else if (item.isFile()) {
        const hash = createHash('sha256').update(await readFile(join(dir, item.name))).digest('hex');
        entries.push(r + ':' + hash);
      } else entries.push(r + ':other');
    }
  }
  await walk(root, '');
  return entries.join('\n');
}

interface Fixture { root: string; env: NodeJS.ProcessEnv; workspaceRoot: string }

async function freshFixture(withGit = false): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-writer92-'));
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'gubern-writer92-ws-'));
  await writeFile(join(workspaceRoot, 'AGENTS.md'), '# FIRMVS\n');
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config/workspaces.yaml'), REGISTRY);
  if (withGit) {
    const git = async (args: string[]) => { await execFileAsync('git', args, { cwd: workspaceRoot }); };
    await git(['init', '-b', 'main']);
    await git(['config', 'user.email', 'test@example.invalid']);
    await git(['config', 'user.name', 'Test']);
    await git(['add', '.']);
    await git(['commit', '-m', 'init']);
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GUBERN_WORKSPACE_FIRMVS: workspaceRoot,
    GUBERN_WORKSPACE_DIALOGIX: workspaceRoot,
    GUBERN_WORKSPACE_MUNDO_DAS_DUNAS: workspaceRoot,
  };
  return { root, env, workspaceRoot };
}

async function run(fixture: { root: string; env: NodeJS.ProcessEnv }, args: string[]) {
  const cap = capture(fixture.root, fixture.env);
  const code = await runCli(args, cap.io);
  return { code, ...cap.output() };
}

async function assertInvalid(fixture: Fixture, args: string[], message: string, checkNoState = true) {
  const before = await snapshot(fixture.root);
  const r = await run(fixture, args);
  assert.equal(r.code, 1, args.join(' ') + ' -> exit ' + r.code + ' stderr ' + r.stderr);
  assert.equal(r.stdout, '', args.join(' '));
  assert.ok(r.stderr.includes(message), args.join(' ') + ' stderr=' + JSON.stringify(r.stderr) + ' expected=' + message);
  assert.equal(await snapshot(fixture.root), before, args.join(' ') + ' mutated the tree');
  if (checkNoState) assert.equal(await exists(join(fixture.root, '.gubern')), false, args.join(' ') + ' created .gubern/');
}

test('Frente 92: vetores inválidos em projeto fresco não criam estado', async () => {
  const vectors: Array<[string[], string]> = [
    [['gate', 'check', FAKE_TASK, '--output', 'yaml'], 'gate check aceita somente --config.'],
    [['runner', 'run', FAKE_TASK, '--profile', 'x', '--output', 'yaml'], 'A opção --output não é permitida em runner run.'],
    [['runner', 'run', FAKE_TASK, '--output', 'yaml'], 'A opção --output não é permitida em runner run.'],
    [['runtime', 'run', FAKE_TASK, '--profile', 'x', '--output', 'yaml'], 'A opção --output não é permitida em runtime run.'],
    [['runtime', 'recover', FAKE_SESSION, '--output', 'yaml'], 'A opção --output não é permitida em runtime recover.'],
    [['runtime', 'retry', FAKE_SESSION, '--profile', 'x', '--confirm-process-stopped', 'no', '--confirm-unknown-effects', 'yes'], 'Retry exige --confirm-process-stopped yes'],
    [['runtime', 'retry', FAKE_SESSION, '--profile', 'x', '--confirm-process-stopped', 'yes'], 'Retry exige --confirm-unknown-effects yes'],
    [['runtime', 'retry', FAKE_SESSION, '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes'], '--profile deve ser um texto não vazio.'],
    [['runtime', 'auto-retry', FAKE_SESSION, '--profile', 'x', '--output', 'json'], 'não é permitida em runtime auto-retry'],
    [['runtime', 'auto-retry', FAKE_SESSION, '--profile', 'x', '--confirm-process-stopped', 'yes'], 'não é permitida em runtime auto-retry'],
    [['runtime', 'supervisor', 'start', '--output', 'yaml'], 'A opção --output não é permitida em runtime supervisor start.'],
    [['runtime', 'supervisor', 'stop', '--output', 'json'], 'A opção --output não é permitida em runtime supervisor stop.'],
    [['runtime', 'supervisor', 'start', '--interval-ms', '1'], 'A opção --interval-ms precisa estar entre 10 e 3600000 milissegundos.'],
    [['review', 'run', FAKE_TASK, '--reviewer', 'r', '--output', 'json'], 'review run aceita --config, --reviewer e --report.'],
    [['review', 'run', FAKE_TASK, '--reviewer', 'r', '--report', 'not-a-uuid'], 'Report ID inválido.'],
    [['review', 'run', FAKE_TASK, '--output', 'json'], 'review run aceita --config, --reviewer e --report.'],
    [['task', 'ready', FAKE_TASK, '--output', 'yaml'], 'task ready aceita somente --config.'],
    [['task', 'queue', FAKE_TASK, '--status', 'draft'], 'task queue aceita somente --config.'],
    [['task', 'cancel', FAKE_TASK, '--output', 'json'], 'task cancel aceita somente --config.'],
    [['worktree', 'create', FAKE_TASK, '--output', 'yaml'], 'worktree create aceita somente --config.'],
    [['worktree', 'remove', FAKE_TASK, '--output', 'json'], 'worktree remove aceita somente --config.'],
    [['plan', 'objetivo', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--status', 'draft'], 'plan aceita somente --config, --workspace, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency, --timeout e --output json.'],
    [['plan', 'objetivo', '--workspace', 'firmvs', '--risk', 'L9', '--accept', 'c1'], 'Informe --risk com um dos níveis'],
    [['plan', 'objetivo', '--workspace', 'firmvs', '--risk', 'L2'], 'Informe ao menos um critério não vazio com --accept.'],
    [['plan', 'objetivo', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--currency', 'BR'], '--currency deve conter três letras.'],
    [['plan', 'objetivo', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--output', 'yaml'], '--output aceita somente o valor json.'],
    // Controles já fechados antes desta frente:
    [['report', FAKE_TASK, '--output', 'yaml'], 'report aceita somente --config.'],
    [['bridge', 'request', 'dialogix', '--workspace', 'mundo-das-dunas', '--title', 'T', '--output', 'yaml'], 'bridge request aceita somente --output json.'],
    [['route', 'reserve', 'routine-engineering', '--task', FAKE_TASK, '--output', 'yaml'], '--output aceita somente o valor json.'],
    [['plan', 'revise', FAKE_TASK, '--objective', 'x', '--output', 'yaml'], 'plan revise aceita somente --output json.'],
    [['plan', 'decompose', '--apply', '--output', 'yaml'], 'plan decompose aceita somente --output json.'],
  ];
  for (const [args, message] of vectors) {
    const fixture = await freshFixture();
    await assertInvalid(fixture, args, message);
  }
});

test('Frente 92: init rejeita opções/posicionais estranhos sem escrever', async () => {
  for (const args of [
    ['init', '--output', 'yaml'],
    ['init', '--status', 'x', '--workspace', 'firmvs'],
    ['init', 'positional'],
  ]) {
    const dir = await mkdtemp(join(tmpdir(), 'gubern-writer92-init-'));
    const cap = capture(dir, { ...process.env });
    const code = await runCli(args, cap.io);
    assert.equal(code, 1, args.join(' '));
    assert.equal(cap.output().stdout, '', args.join(' '));
    assert.ok(cap.output().stderr.includes('init aceita somente --directory.'), args.join(' '));
    assert.equal(await snapshot(dir), '', args.join(' ') + ' wrote files');
  }
  // Controle válido: init sem opções continua criando o scaffold.
  const dir = await mkdtemp(join(tmpdir(), 'gubern-writer92-init-'));
  const cap = capture(dir, { ...process.env });
  assert.equal(await runCli(['init'], cap.io), 0);
  assert.equal(await exists(join(dir, 'gubern.yaml')), true);
  assert.equal(await exists(join(dir, '.gubern')), true);
});

test('Frente 92: fixture íntegra — vetores inválidos não mutam estado nem entidade', async () => {
  const fixture = await freshFixture(true);
  const created = await run(fixture, ['plan', 'objetivo da sonda', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1']);
  assert.equal(created.code, 0, created.stderr);
  const taskId = created.stdout.match(/task_[a-f0-9-]{36}/)?.[0];
  assert.ok(taskId, created.stdout);

  const vectors: Array<[string[], string]> = [
    [['plan', 'outro objetivo', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--limit', '5'], 'plan aceita somente'],
    [['task', 'ready', taskId, '--output', 'yaml'], 'task ready aceita somente --config.'],
    [['task', 'queue', taskId, '--output', 'json'], 'task queue aceita somente --config.'],
    [['task', 'cancel', taskId, '--status', 'cancelled'], 'task cancel aceita somente --config.'],
    [['worktree', 'create', taskId, '--output', 'yaml'], 'worktree create aceita somente --config.'],
    [['worktree', 'remove', taskId, '--output', 'json'], 'worktree remove aceita somente --config.'],
    [['gate', 'check', taskId, '--output', 'json'], 'gate check aceita somente --config.'],
    [['runner', 'run', taskId, '--profile', 'x', '--output', 'yaml'], 'A opção --output não é permitida em runner run.'],
    [['runtime', 'run', taskId, '--profile', 'x', '--output', 'yaml'], 'A opção --output não é permitida em runtime run.'],
    // Precedência: opção/confirmação inválida vence entidade inexistente
    // (sessão fake) — validação antes da leitura da sessão e do adapter.
    [['runtime', 'retry', FAKE_SESSION, '--profile', 'x', '--output', 'yaml', '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes'], 'A opção --output não é permitida em runtime retry.'],
    [['runtime', 'retry', FAKE_SESSION, '--profile', 'x', '--confirm-process-stopped', 'no', '--confirm-unknown-effects', 'yes'], 'Retry exige --confirm-process-stopped yes'],
    [['runtime', 'auto-retry', FAKE_SESSION, '--profile', 'x', '--confirm-unknown-effects', 'yes'], 'não é permitida em runtime auto-retry'],
    [['runtime', 'recover', FAKE_SESSION, '--output', 'yaml'], 'A opção --output não é permitida em runtime recover.'],
    [['review', 'run', taskId, '--reviewer', 'r', '--report', FAKE_SESSION, '--output', 'yaml'], 'review run aceita --config, --reviewer e --report.'],
    [['report', taskId, '--output', 'yaml'], 'report aceita somente --config.'],
    // Precedência no bridge: `--output` inválido vence o par negado
    // (dialogix→dialogix), que só seria avaliado após opções.
    [['bridge', 'request', 'dialogix', '--workspace', 'dialogix', '--title', 'T', '--output', 'yaml'], 'bridge request aceita somente --output json.'],
    [['bridge', 'request', 'dialogix', '--workspace', 'mundo-das-dunas', '--title', 'T', '--status', 'x'], 'bridge request aceita somente --config, --workspace, --title, --ttl-seconds e --output json.'],
    [['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'yaml'], '--output aceita somente o valor json.'],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'BRL', '--output', 'yaml'], '--output aceita somente o valor json.'],
    [['plan', 'revise', taskId, '--objective', 'novo', '--output', 'yaml'], 'plan revise aceita somente --output json.'],
  ];
  for (const [args, message] of vectors) {
    await assertInvalid(fixture, args, message, false);
  }

  // Entidade continua draft: nenhum vetor transicionou/mutou.
  const plan = JSON.parse(await readFile(join(fixture.root, '.gubern/plans', taskId + '.json'), 'utf8')) as { status: string };
  assert.equal(plan.status, 'draft');
});

test('Frente 92: caminhos válidos permanecem byte-idênticos em semântica', async () => {
  const fixture = await freshFixture(true);
  // plan create com --output json: mesmas chaves do envelope persistido.
  const created = await run(fixture, ['plan', 'objetivo válido', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--output', 'json']);
  assert.equal(created.code, 0, created.stderr);
  const envelope = JSON.parse(created.stdout) as Record<string, unknown>;
  assert.deepEqual(Object.keys(envelope).sort(), [
    'acceptance_criteria', 'budget', 'constraints', 'context_refs', 'created_at', 'dependencies',
    'objective', 'requested_by', 'risk_level', 'status', 'task_id', 'workspace_id',
  ]);
  const taskId = envelope.task_id as string;

  // task ready válido: texto existente, transição aplicada uma vez.
  const ready = await run(fixture, ['task', 'ready', taskId]);
  assert.equal(ready.code, 0, ready.stderr);
  assert.ok(ready.stdout.includes(': draft → ready.'), ready.stdout);
  assert.equal(ready.stderr, '');

  // worktree create válido sobre o repositório Git da fixture.
  const wt = await run(fixture, ['worktree', 'create', taskId]);
  assert.equal(wt.code, 0, wt.stderr);
  assert.ok(wt.stdout.includes('Worktree criado para ' + taskId), wt.stdout);

  // worktree remove válido.
  const rm = await run(fixture, ['worktree', 'remove', taskId]);
  assert.equal(rm.code, 0, rm.stderr);
  assert.ok(rm.stdout.includes('Worktree removido: ' + taskId), rm.stdout);
});
