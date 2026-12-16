import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runCli } from '../src/cli.js';

// Frente 97 (reverificação item a item dos elegíveis locais das Camadas
// 1/2 em docs/11/docs/25, GUB-004/GUB-009/GUB-010/GUB-011/GUB-014/
// GUB-015/GUB-017): inventário primeiro, sem presumir cobertura das
// frentes anteriores. Cada afirmação abaixo nasceu de sonda sobre a CLI
// compilada em cópias temporárias (nunca estado real) e pinna apenas o
// que a sonda demonstrou; nenhum comando, flag ou formato novo.
//
// O que as sondas demonstraram e esta suíte fixa:
// (1) entidade/pré-condição ausente em projeto fresco — vetores não
//     cobertos pelas matrizes das Frentes 90/92/95: `integration
//     evaluate`, `route reserve|budget`, leitores bridge
//     `request-comments|request-decision|request-plan-link` e as formas
//     de `ledger trace`/`alerts`/`status` — todos recusam fechados
//     (exit 1, stdout vazio, árvore byte-idêntica, sem `.gubern/`).
// (2) escritores de grafo sob irmão corrompido: `plan revise` e
//     `task ready` validam a listagem/grafo inteiro e recusam sem
//     escrever; `integration evaluate` e `status` recusam fechados sob
//     listagem de gate checks corrompida (mesmo de outra tarefa).
// (3) reserva de rota: replay idempotente no caminho válido, divergência
//     de fingerprint após `plan revise --max-cost` recusa fechada sem
//     escrita, e reserva corrompida fecha reserve/consume/release/budget.
// (4) resíduo honesto por desenho: `worktree create` lê só o plano
//     endereçado (`getTaskPlan`) e conclui com irmão corrompido — o
//     artefato (metadata/branch/worktree) é só do par endereçado, nada
//     do irmão é exposto ou incorporado, e as leituras de listagem
//     (`plan list`) seguem fechadas. Os escritores de grafo do item (2)
//     são os que têm contrato de validação do grafo inteiro.
// (5) exemplos YAML versionados de `config/` carregam nos leitores
//     locais (Camada 2g): gates/reviewers/skills/connectors listam
//     exit 0; runner-profiles é parseado sempre e só lista onde o
//     /usr/bin/npm declarado existe no host (nem todo runner de CI o
//     tem em /usr/bin — ausência do binário, não drift de forma); o
//     exemplo de acesso ao bridge é parseado (a negação é de grant,
//     não de forma); o exemplo do worker local só recusa por
//     executável não instalado, como o próprio exemplo declara
//     ("copie apenas depois de instalar").

const execFileAsync = promisify(execFile);
const FAKE_TASK = 'task_99999999-9999-4999-8999-999999999999';
const HEX64 = 'a'.repeat(64);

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

// Catálogo de roteamento completo (exatamente os perfis suportados e as
// regras obrigatórias), com candidates opacos só em routine-engineering.
const ROUTING = [
  'version: 1',
  'routes:',
  '  architecture-planning:',
  '    capability: high_reasoning',
  '    candidates: []',
  '    require_independent_review: true',
  '  complex-engineering:',
  '    capability: coding_and_tool_use',
  '    candidates: []',
  '    require_independent_review: true',
  '  routine-engineering:',
  '    capability: coding_and_tool_use',
  '    candidates: [adapter-a, adapter-b]',
  '  tests-and-documentation:',
  '    capability: coding_and_validation',
  '    candidates: []',
  '  independent-review:',
  '    capability: code_review_and_security_analysis',
  '    candidates: []',
  '    require_different_runtime_or_model: true',
  'routing_rules:',
  '  - provider_and_runtime_must_be_explicitly_enabled',
  '  - validate_model_capabilities_at_dispatch',
  '  - never_route_trial_provider_to_real_customer_data',
  '  - never_route_trial_provider_to_production_business_actions',
  '  - never_proxy_consumer_subscription_credentials',
  '  - require_budget_reservation_before_start',
  '  - require_independent_review_for_security_sensitive_changes',
  '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  '  - record_route_decision_and_fallback_reason',
  '',
].join('\n');

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

interface Fixture {
  readonly root: string;
  readonly workspaceRoot: string;
  readonly stateDir: string;
  readonly env: NodeJS.ProcessEnv;
}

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

async function seed(t: test.TestContext, options: { git?: boolean; routing?: boolean } = {}): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-reverify97-'));
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'gubern-reverify97-ws-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(workspaceRoot, { recursive: true, force: true });
  });
  await writeFile(join(workspaceRoot, 'AGENTS.md'), '# FIRMVS\n');
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config/workspaces.yaml'), REGISTRY);
  if (options.routing) await writeFile(join(root, 'config/model-routing.yaml'), ROUTING);
  if (options.git) {
    const git = async (args: string[]) => { await execFileAsync('git', args, { cwd: workspaceRoot }); };
    await git(['init', '-b', 'main']);
    await git(['config', 'user.email', 'test@example.invalid']);
    await git(['config', 'user.name', 'Test']);
    await git(['add', '.']);
    await git(['commit', '-m', 'init']);
  }
  return {
    root,
    workspaceRoot,
    stateDir: join(root, '.gubern'),
    env: {
      ...process.env,
      GUBERN_WORKSPACE_FIRMVS: workspaceRoot,
      GUBERN_WORKSPACE_DIALOGIX: workspaceRoot,
    },
  };
}

async function run(fixture: Fixture, args: string[]) {
  const cap = capture(fixture.root, fixture.env);
  const code = await runCli(args, cap.io);
  return { code, ...cap.output() };
}

async function assertClosedFresh(t: test.TestContext, args: string[], message: string): Promise<void> {
  const fixture = await seed(t, { routing: true });
  const before = await snapshot(fixture.root);
  const r = await run(fixture, args);
  assert.equal(r.code, 1, args.join(' ') + ' -> exit ' + r.code + ' stderr ' + r.stderr);
  assert.equal(r.stdout, '', args.join(' ') + ' emitiu stdout sob recusa');
  assert.ok(r.stderr.includes(message), args.join(' ') + ' stderr=' + JSON.stringify(r.stderr) + ' expected=' + message);
  assert.equal(await snapshot(fixture.root), before, args.join(' ') + ' mutou a árvore');
  assert.equal(await exists(fixture.stateDir), false, args.join(' ') + ' criou .gubern/');
}

async function assertUnchanged(fixture: Fixture, args: string[], message: string): Promise<void> {
  const before = await snapshot(fixture.stateDir);
  const r = await run(fixture, args);
  assert.equal(r.code, 1, args.join(' ') + ' -> exit ' + r.code + ' stdout=' + JSON.stringify(r.stdout.slice(0, 200)) + ' stderr=' + r.stderr);
  assert.equal(r.stdout, '', args.join(' ') + ' emitiu stdout sob recusa');
  assert.ok(r.stderr.includes(message), args.join(' ') + ' stderr=' + JSON.stringify(r.stderr) + ' expected=' + message);
  assert.equal(await snapshot(fixture.stateDir), before, args.join(' ') + ' mutou o estado sob recusa');
}

async function createPlan(fixture: Fixture, objective: string): Promise<string> {
  const created = await run(fixture, ['plan', objective, '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'c1']);
  assert.equal(created.code, 0, created.stderr);
  const taskId = created.stdout.match(/task_[a-f0-9-]{36}/)?.[0];
  assert.ok(taskId, created.stdout);
  return taskId;
}

test('Frente 97: entidade ausente em projeto fresco recusa sem criar estado (evaluate/route/bridge/ledger)', async (t) => {
  const vectors: Array<[string[], string]> = [
    [['integration', 'evaluate', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['integration', 'evaluate', 'bogus'], 'Task ID inválido.'],
    [['route', 'reserve', 'routine-engineering', '--task', FAKE_TASK], 'Plano não encontrado: ' + FAKE_TASK + '.'],
    [['route', 'budget', 'routine-engineering', '--task', FAKE_TASK], 'Reserva de orçamento não encontrada para projeção do teto declarado'],
    [['route', 'budget', 'routine-engineering', '--task', FAKE_TASK, '--output', 'yaml'], '--output aceita somente o valor json.'],
    [['bridge', 'request-comments', 'firmvs', '--workspace', 'dialogix', '--request', HEX64], 'Acesso ao Context Bridge negado.'],
    [['bridge', 'request-decision', 'firmvs', '--workspace', 'dialogix', '--request', HEX64], 'Acesso ao Context Bridge negado.'],
    [['bridge', 'request-plan-link', 'firmvs', '--workspace', 'dialogix', '--request', HEX64], 'Acesso ao Context Bridge negado.'],
    [['ledger', 'trace'], 'ledger trace exige --correlation <id>.'],
    [['ledger', 'trace', '--correlation', 'a', '--correlation', 'b'], 'A opção --correlation só pode ser informada uma vez.'],
    [['alerts'], 'alerts exige --stale-after <segundos>.'],
    [['status', '--stale-after'], 'A opção --stale-after precisa de um valor.'],
  ];
  for (const [args, message] of vectors) {
    await assertClosedFresh(t, args, message);
  }
});

test('Frente 97: escritores de grafo recusam com irmão corrompido; evaluate/status fecham sob gate checks corrompidos', async (t) => {
  const fixture = await seed(t, { routing: true });
  const taskA = await createPlan(fixture, 'objetivo valido um');
  const taskB = await createPlan(fixture, 'objetivo valido dois');
  const planB = join(fixture.stateDir, 'plans', taskB + '.json');
  const originalB = await readFile(planB, 'utf8');
  await writeFile(planB, originalB.slice(0, 40));

  await assertUnchanged(fixture, ['plan', 'revise', taskA, '--objective', 'novo objetivo'], 'Plano contém JSON inválido.');
  await assertUnchanged(fixture, ['task', 'ready', taskA], 'Plano contém JSON inválido.');
  await assertUnchanged(fixture, ['plan', 'list'], 'Plano contém JSON inválido.');

  // `integration evaluate` lê só o plano endereçado e seus próprios
  // registros; o irmão corrompido não é fonte do veredito e o veredito
  // emitido é sempre incompleto-nunca-autoriza sobre o endereçado. O
  // estado permanece byte-idêntico (somente leitura).
  {
    const before = await snapshot(fixture.stateDir);
    const r = await run(fixture, ['integration', 'evaluate', taskA]);
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stdout, /task_not_queued/);
    assert.match(r.stderr, /incomplete/);
    assert.equal(await snapshot(fixture.stateDir), before);
  }

  await writeFile(planB, originalB);
  const listed = await run(fixture, ['plan', 'list']);
  assert.equal(listed.code, 0, listed.stderr);
  assert.ok(listed.stdout.includes(taskA) && listed.stdout.includes(taskB), listed.stdout);

  // Listagem de gate checks corrompida (arquivo de outra tarefa) fecha
  // `status` e `integration evaluate` sem stdout e sem escrita.
  const gateDir = join(fixture.stateDir, 'gate-checks');
  await mkdir(gateDir, { mode: 0o700 });
  await writeFile(join(gateDir, 'garbage.json'), '{"x":', { mode: 0o600 });
  await assertUnchanged(fixture, ['status', '--stale-after', '3600', '--output', 'json'], 'inválido');
  await assertUnchanged(fixture, ['integration', 'evaluate', taskA], 'inválido');
});

test('Frente 97: reserva de rota — replay idempotente, divergência após revise do teto e corrupção fecham os escritores', async (t) => {
  const fixture = await seed(t, { routing: true });
  const taskId = await createPlan(fixture, 'objetivo com reserva');

  const first = await run(fixture, ['route', 'reserve', 'routine-engineering', '--task', taskId]);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /criada/);
  const replay = await run(fixture, ['route', 'reserve', 'routine-engineering', '--task', taskId]);
  assert.equal(replay.code, 0, replay.stderr);
  assert.match(replay.stdout, /já existente \(replay idempotente\)/);

  const revised = await run(fixture, ['plan', 'revise', taskId, '--max-cost', '99']);
  assert.equal(revised.code, 0, revised.stderr);
  await assertUnchanged(
    fixture,
    ['route', 'reserve', 'routine-engineering', '--task', taskId],
    'Reserva divergente para a mesma tarefa e perfil: fingerprint difere da reserva já persistida',
  );

  // A projeção segue sem resolução fresca: relata a reserva persistida.
  const budget = await run(fixture, ['route', 'budget', 'routine-engineering', '--task', taskId, '--output', 'json']);
  assert.equal(budget.code, 0, budget.stderr);
  assert.equal((JSON.parse(budget.stdout) as { cost_verification?: string }).cost_verification, 'unverified');

  const reservationsDir = join(fixture.stateDir, 'route-reservations');
  const files = (await readdir(reservationsDir)).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 1, files.join(','));
  const reservationFile = files[0];
  assert.ok(reservationFile, 'reserva persistida ausente');
  const reservationPath = join(reservationsDir, reservationFile);
  const original = await readFile(reservationPath, 'utf8');
  await writeFile(reservationPath, original.slice(0, 40));
  await assertUnchanged(fixture, ['route', 'reserve', 'routine-engineering', '--task', taskId], 'Registro JSON local inválido');
  await assertUnchanged(fixture, ['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'USD'], 'Registro JSON local inválido');
  await assertUnchanged(fixture, ['route', 'release', 'routine-engineering', '--task', taskId], 'Registro JSON local inválido');
  await assertUnchanged(fixture, ['route', 'budget', 'routine-engineering', '--task', taskId], 'Registro JSON local inválido');
  await writeFile(reservationPath, original);
});

test('Frente 97: worktree create do plano endereçado conclui com irmão corrompido, sem expor o irmão (resíduo por desenho)', async (t) => {
  const fixture = await seed(t, { git: true });
  const taskA = await createPlan(fixture, 'objetivo com worktree');
  const taskB = await createPlan(fixture, 'objetivo irmao corrompido');
  const planB = join(fixture.stateDir, 'plans', taskB + '.json');
  const originalB = await readFile(planB, 'utf8');
  await writeFile(planB, originalB.slice(0, 40));

  const created = await run(fixture, ['worktree', 'create', taskA]);
  assert.equal(created.code, 0, created.stderr);
  assert.ok(created.stdout.includes(taskA), created.stdout);
  assert.equal(await exists(join(fixture.stateDir, 'worktree-metadata', 'firmvs-' + taskA + '.json')), true);

  // A listagem de planos continua fechada: a corrupção do irmão não é
  // escondida pelo sucesso do comando endereçado.
  const listed = await run(fixture, ['plan', 'list']);
  assert.equal(listed.code, 1, listed.stdout);
  assert.equal(listed.stdout, '');

  const worktrees = await run(fixture, ['worktree', 'list']);
  assert.equal(worktrees.code, 0, worktrees.stderr);
  assert.ok(worktrees.stdout.includes(taskA), worktrees.stdout);
  assert.ok(!worktrees.stdout.includes(taskB), worktrees.stdout);

  await writeFile(planB, originalB);
  const listedAfter = await run(fixture, ['plan', 'list']);
  assert.equal(listedAfter.code, 0, listedAfter.stderr);
});

test('Frente 97: exemplos YAML versionados carregam nos leitores locais (conformidade Camada 2g)', async (t) => {
  const fixture = await seed(t);
  await mkdir(fixture.stateDir, { mode: 0o700 });
  await chmod(fixture.stateDir, 0o700);
  const repoRoot = process.cwd();
  const copies: Array<[string, string, string[]]> = [
    ['config/gates.example.yaml', 'gates.yaml', ['gate', 'list']],
    ['config/reviewers.example.yaml', 'reviewers.yaml', ['review', 'list']],
    ['config/skills.example.yaml', 'skills.yaml', ['skill', 'list']],
    ['config/runner-profiles.example.yaml', 'runner-profiles.yaml', ['runner', 'profiles']],
    ['config/connectors.example.yaml', 'connectors.yaml', ['connector', 'list']],
  ];
  for (const [source, destination, args] of copies) {
    const content = await readFile(join(repoRoot, source), 'utf8');
    await writeFile(join(fixture.stateDir, destination), content, { mode: 0o600 });
    const r = await run(fixture, args);
    if (destination === 'runner-profiles.yaml') {
      // O exemplo declara /usr/bin/npm: a forma é parseada sempre; a
      // listagem só conclui onde esse executável existe no host (nos
      // runners de CI ele não está em /usr/bin). Existência é do host,
      // não drift do exemplo — mesmo tratamento do perfil do worker.
      if (await exists('/usr/bin/npm')) {
        assert.equal(r.code, 0, source + ' via ' + args.join(' ') + ': ' + r.stderr);
      } else {
        assert.equal(r.code, 1, source + ' concluiu sem /usr/bin/npm no host: ' + r.stdout);
        assert.match(r.stderr, /Executável não encontrado para o perfil node-tests\./);
      }
    } else {
      assert.equal(r.code, 0, source + ' via ' + args.join(' ') + ': ' + r.stderr);
    }
  }

  // O exemplo de acesso ao bridge é parseado: a recusa é de grant
  // (nenhum grant no exemplo), não de forma.
  const access = await readFile(join(repoRoot, 'config/context-bridge-access.example.yaml'), 'utf8');
  await writeFile(join(fixture.stateDir, 'bridge-access.yaml'), access, { mode: 0o600 });
  const denied = await run(fixture, ['bridge', 'capabilities', 'firmvs', '--workspace', 'dialogix']);
  assert.equal(denied.code, 1);
  assert.match(denied.stderr, /Acesso ao pacote de capabilities negado\./);

  // O exemplo do worker local declara instalação prévia como
  // pré-condição: sem o executável instalado, o leitor recusa pela
  // existência, não pela forma.
  const workerProfile = await readFile(join(repoRoot, 'config/runtime-worker-profile.example.yaml'), 'utf8');
  await writeFile(join(fixture.stateDir, 'runner-profiles.yaml'), workerProfile, { mode: 0o600 });
  const missingExecutable = await run(fixture, ['runner', 'profiles']);
  assert.equal(missingExecutable.code, 1, missingExecutable.stdout);
  assert.match(missingExecutable.stderr, /Executável não encontrado para o perfil local-agent-bridge\./);
});
