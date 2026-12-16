import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runCli } from '../src/cli.js';

// Matriz de entidade inexistente/pré-condição ausente dos escritores
// locais (GUB-017, Frente 95 — Camada 2g residual), sobre fixtures
// temporárias (nunca o estado real).
//
// Vetor = comando escritor com argumentos bem-formados endereçando
// entidade inexistente (Task ID, sessão, perfil/workspace, relatório,
// dependência) ou pré-condição ausente (confirmação de recuperação),
// em projeto fresco sem `.gubern/`. Cada vetor prova exit 1, `stdout`
// vazio, diagnóstico em `stderr`, árvore byte-idêntica e nenhum
// `.gubern/` criado.
//
// Fail-opens demonstrados por sonda sobre a CLI compilada e corrigidos
// no ponto mínimo (`src/cli.ts`): os handlers preparavam o estado
// (`ensureStateInsideProject`) antes de validar a entidade — agora
// validam primeiro (mesmos leitores/diagnósticos) e preparam o estado
// só no ramo escritor: `runner run`, `gate check`, `report <task>`,
// `review run`, `task ready|queue|cancel`, `worktree create|remove`,
// `runtime run|recover|retry|auto-retry`, `runtime supervisor stop`,
// a preparação prematura de `bridge capabilities|metrics` (removida;
// a preparação pós-leitura para o evento de auditoria permanece) e a
// ordem de `plan` create (`validateNewDependencies` antes da
// preparação). Efeitos colaterais de diagnóstico apenas nos vetores
// frescos corrigidos: `gate check` sem tarefa passa do erro de
// registry (artefato da preparação prematura) para "Plano não
// encontrado", e as transições de tarefa passam do ENOENT cru do lock
// para o mesmo "Plano não encontrado" dos demais leitores.
// Controles já fechados pinados: bridge request/review/comment/plan
// (grant/workspace antes de qualquer preparação), route
// release|consume, `plan revise`, `skill verify`, `plan` create com
// workspace inexistente e `workspace inspect|context` inexistente.
// Caminhos válidos baratos pinados como controles (criação de estado
// no caminho válido inalterada); os demais caminhos válidos dos
// handlers reordenados seguem cobertos byte a byte pelas suítes
// próprias (runner/gates/review/runtime/supervisor/bridge).

const execFileAsync = promisify(execFile);
const FAKE_TASK = 'task_99999999-9999-4999-8999-999999999999';
const FAKE_SESSION = '99999999-9999-4999-8999-999999999999';
const HEX64 = 'a'.repeat(64);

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
  const root = await mkdtemp(join(tmpdir(), 'gubern-writer95-'));
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'gubern-writer95-ws-'));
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
  };
  return { root, env, workspaceRoot };
}

async function run(fixture: { root: string; env: NodeJS.ProcessEnv }, args: string[]) {
  const cap = capture(fixture.root, fixture.env);
  const code = await runCli(args, cap.io);
  return { code, ...cap.output() };
}

async function assertMissingEntity(fixture: Fixture, args: string[], message: string) {
  const before = await snapshot(fixture.root);
  const r = await run(fixture, args);
  assert.equal(r.code, 1, args.join(' ') + ' -> exit ' + r.code + ' stderr ' + r.stderr);
  assert.equal(r.stdout, '', args.join(' '));
  assert.ok(r.stderr.includes(message), args.join(' ') + ' stderr=' + JSON.stringify(r.stderr) + ' expected=' + message);
  assert.equal(await snapshot(fixture.root), before, args.join(' ') + ' mutated the tree');
  assert.equal(await exists(join(fixture.root, '.gubern')), false, args.join(' ') + ' created .gubern/');
}

test('Frente 95: escritores com entidade inexistente não criam estado em projeto fresco', async () => {
  const vectors: Array<[string[], string]> = [
    [['runner', 'run', FAKE_TASK, '--profile', 'x'], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['runner', 'run', 'bogus', '--profile', 'x'], 'Task ID inválido.'],
    [['gate', 'check', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['gate', 'check', 'bogus'], 'Task ID inválido.'],
    [['report', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['review', 'run', FAKE_TASK, '--reviewer', 'x', '--report', FAKE_SESSION], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['task', 'ready', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['task', 'queue', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['task', 'cancel', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['task', 'ready', 'bogus'], 'Task ID inválido.'],
    [['worktree', 'create', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['worktree', 'remove', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['runtime', 'run', FAKE_TASK, '--profile', 'x'], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['runtime', 'recover', FAKE_SESSION, '--confirm-process-stopped', 'yes'], 'Runtime Session não encontrada: ' + FAKE_SESSION + '.'],
    [['runtime', 'recover', FAKE_SESSION, '--confirm-process-stopped', 'no'], 'Recuperação exige --confirm-process-stopped yes'],
    [['runtime', 'recover', 'bogus', '--confirm-process-stopped', 'yes'], 'Session ID inválido.'],
    [['runtime', 'retry', FAKE_SESSION, '--profile', 'x', '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes'], 'Runtime Session não encontrada: ' + FAKE_SESSION + '.'],
    [['runtime', 'retry', 'bogus', '--profile', 'x', '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes'], 'Session ID inválido.'],
    [['runtime', 'auto-retry', FAKE_SESSION, '--profile', 'x'], 'Runtime Session não encontrada: ' + FAKE_SESSION + '.'],
    [['runtime', 'supervisor', 'stop'], 'Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).'],
    [['bridge', 'capabilities', 'no-such', '--workspace', 'firmvs'], 'Acesso ao pacote de capabilities negado.'],
    [['bridge', 'capabilities', 'firmvs', '--workspace', 'no-such'], 'Acesso ao pacote de capabilities negado.'],
    [['bridge', 'metrics', 'no-such', '--workspace', 'firmvs'], 'Acesso às métricas do Context Bridge negado.'],
    [['plan', 'objetivo x', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--depends-on', FAKE_TASK], 'Dependência não encontrada: ' + FAKE_TASK + '.'],
  ];
  for (const [args, message] of vectors) {
    const fixture = await freshFixture();
    await assertMissingEntity(fixture, args, message);
  }
});

test('Frente 95: controles já fechados seguem sem criar estado em projeto fresco', async () => {
  const vectors: Array<[string[], string]> = [
    [['bridge', 'request-review', 'firmvs', '--workspace', 'dialogix', '--request', HEX64, '--decision', 'accepted'], 'Acesso ao Context Bridge negado.'],
    [['bridge', 'request-comment', 'firmvs', '--workspace', 'dialogix', '--request', HEX64, '--comment', 'oi'], 'Acesso ao Context Bridge negado.'],
    [['bridge', 'request', 'no-such', '--workspace', 'dialogix', '--title', 'T'], 'Acesso ao Context Bridge negado.'],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'dialogix', '--request', HEX64, '--risk', 'L2', '--accept', 'c1'], 'Acesso ao Context Bridge negado.'],
    [['route', 'release', 'routine-engineering', '--task', FAKE_TASK], 'Reserva de orçamento não encontrada para baixa'],
    [['route', 'consume', 'routine-engineering', '--task', FAKE_TASK, '--amount', '1', '--currency', 'BRL'], 'Reserva de orçamento não encontrada para consumo'],
    [['skill', 'verify', 'firmvs', 'no-skill'], 'Skill não registrada para o workspace solicitado.'],
    [['plan', 'revise', FAKE_TASK, '--objective', 'x'], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['plan', 'objetivo x', '--workspace', 'no-such', '--risk', 'L2', '--accept', 'c1'], 'Workspace no-such não encontrado ou desabilitado.'],
    [['workspace', 'inspect', 'no-such'], 'Workspace no-such não encontrado ou desabilitado.'],
    [['workspace', 'context', 'no-such'], 'Workspace no-such não encontrado ou desabilitado.'],
  ];
  for (const [args, message] of vectors) {
    const fixture = await freshFixture();
    await assertMissingEntity(fixture, args, message);
  }
});

test('Frente 95: fixture íntegra — caminhos válidos criam estado; ausentes não mutam', async () => {
  const fixture = await freshFixture(true);

  // Controle válido: plan create prepara o estado como antes.
  const created = await run(fixture, ['plan', 'objetivo da sonda', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1']);
  assert.equal(created.code, 0, created.stderr);
  const taskId = created.stdout.match(/task_[a-f0-9-]{36}/)?.[0];
  assert.ok(taskId, created.stdout);
  assert.equal(await exists(join(fixture.root, '.gubern')), true);

  // Controle válido: dependência existente continua aceita.
  const dependent = await run(fixture, ['plan', 'objetivo dependente', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--depends-on', taskId]);
  assert.equal(dependent.code, 0, dependent.stderr);

  // Controle válido: transições e worktree gerenciado como antes.
  assert.equal((await run(fixture, ['task', 'ready', taskId])).code, 0);
  assert.equal((await run(fixture, ['worktree', 'create', taskId])).code, 0);
  assert.equal((await run(fixture, ['worktree', 'remove', taskId])).code, 0);

  // Entidade ausente sobre estado existente: recusa sem mutar a árvore.
  const settled = await snapshot(fixture.root);
  for (const [args, message] of [
    [['task', 'ready', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['worktree', 'create', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['runner', 'run', FAKE_TASK, '--profile', 'x'], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['runtime', 'run', FAKE_TASK, '--profile', 'x'], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['runtime', 'recover', FAKE_SESSION, '--confirm-process-stopped', 'yes'], 'Runtime Session não encontrada: ' + FAKE_SESSION + '.'],
    [['plan', 'outro objetivo', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1', '--depends-on', FAKE_TASK], 'Dependência não encontrada: ' + FAKE_TASK + '.'],
  ] as Array<[string[], string]>) {
    const r = await run(fixture, args);
    assert.equal(r.code, 1, args.join(' ') + ' -> exit ' + r.code + ' stderr ' + r.stderr);
    assert.equal(r.stdout, '', args.join(' '));
    assert.ok(r.stderr.includes(message), args.join(' ') + ' stderr=' + JSON.stringify(r.stderr));
    assert.equal(await snapshot(fixture.root), settled, args.join(' ') + ' mutated the tree');
  }
});
