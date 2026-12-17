import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { runCli } from '../src/cli.js';
import { GUBERN_RUNTIME_PROTOCOL, saveRuntimeSessionRecord } from '../src/runtime-session.js';

// Conformidade HELP↔CLI e códigos de saída remanescentes dos comandos
// somente leitura (GUB-017, Frente 91 — Camada 2 item g, 2/2), sobre
// fixture íntegra temporária (nunca o estado real nem os exemplos do
// repositório como alvo).
//
// (1) Os exemplos do bloco `Example:` do HELP são extraídos do próprio
//     texto em tempo de execução, os opcionais entre colchetes são
//     expandidos (a forma `[--output json]` exercita a flag real) e cada
//     linha é executada na ordem, com os placeholders substituídos por
//     entidades reais da fixture, provando exit 0 com as opções
//     anunciadas aceitas. Exceções registradas, não silenciosas:
//     - `runner doctor`: controle gated pelo probe real de sandbox
//       (exit 0 ou o skip honesto `Sandbox indisponível`, como na
//       Frente 90 — classe de flake de docs/43 §14.3).
//     - `runtime retry`/`runtime auto-retry`: despacham worker e exigem
//       host/fake injetado no processo; a aceitação de `--profile` e das
//       confirmações já é provada pelas suítes dedicadas
//       (`runtime-restart`, `runtime-effect-identity`) e a conformidade
//       de `--output` dos escritores fica para a matriz da Frente 92.
//       As duas linhas são contadas e nomeadas no teste.
// (2) Drifts de texto do HELP corrigidos nesta frente (sonda/inventário):
//     `--profile` omitia `runtime auto-retry`; `--file` omitia
//     `plan decompose`; `--task` omitia os comandos `route`;
//     `workspace inspect` se declarava somente leitura sem mencionar o
//     snapshot/evento de descoberta que grava no estado local.
// (3) Matriz de caminhos de erro remanescentes dos somente leitura não
//     cobertos pelas suítes de caos (72, 76–89), pela Frente 73 (códigos
//     básicos) nem pela Frente 90 (opções/`--output`): entidade
//     bem-formada mas inexistente e pré-condições ausentes provam exit
//     não-zero, `stdout` vazio, diagnóstico em `stderr` e árvore
//     byte-idêntica. O controle honesto de `integration evaluate`
//     (veredito impresso antes do exit 1) é pinado como está.

const execFileAsync = promisify(execFile);
const TASK_ID_PATTERN = /task_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/;
const FAKE_TASK = 'task_99999999-9999-4999-8999-999999999999';
const SESSION_ID = '88888888-8888-4888-8888-888888888888';
const SESSION_TASK = 'task_88888888-8888-4888-8888-888888888888';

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
      default_branch: 'main', context_sources: ['README.md', 'policies/operations.md'], policy: 'mundo-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

const ROUTING_RULES = [
  'provider_and_runtime_must_be_explicitly_enabled',
  'validate_model_capabilities_at_dispatch',
  'never_route_trial_provider_to_real_customer_data',
  'never_route_trial_provider_to_production_business_actions',
  'never_proxy_consumer_subscription_credentials',
  'require_budget_reservation_before_start',
  'require_independent_review_for_security_sensitive_changes',
  'fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  'record_route_decision_and_fallback_reason',
];
const HEALTHY_ROUTING = [
  'version: 1',
  'routes:',
  '  architecture-planning:',
  '    capability: high_reasoning',
  '    candidates: []',
  '    require_independent_review: true',
  '  complex-engineering:',
  '    capability: coding_and_tool_use',
  '    candidates: []',
  '  routine-engineering:',
  '    capability: coding_and_tool_use',
  '    candidates: [provider/model-id@version]',
  '  tests-and-documentation:',
  '    capability: coding_and_validation',
  '    candidates: []',
  '  independent-review:',
  '    capability: code_review_and_security_analysis',
  '    candidates: []',
  '    require_different_runtime_or_model: true',
  'routing_rules:',
  ...ROUTING_RULES.map((rule) => '  - ' + rule),
  '',
].join('\n');

const HEALTHY_GATES = [
  'version: 1',
  'gates:',
  '  - id: types',
  '    workspace_id: firmvs',
  '    profile_id: typecheck',
  '    required: true',
  '',
].join('\n');

const HEALTHY_REVIEWERS = [
  'version: 1',
  'reviewers:',
  '  - id: reviewer-a',
  '    workspace_id: firmvs',
  '    profile_id: review-worker',
  '',
].join('\n');

const HEALTHY_RUNNER_PROFILES = [
  'version: 1',
  'profiles:',
  '  - id: node-tests',
  '    executable: /usr/bin/true',
  '    args: []',
  '    timeout_seconds: 30',
  '    cpu_seconds: 20',
  '    memory_mb: 512',
  '    process_limit: 16',
  '    file_size_mb: 16',
  '    max_output_bytes: 16384',
  '',
].join('\n');

const HEALTHY_SKILLS = [
  'version: 1',
  'skills:',
  '  - name: base-skill',
  '    workspace_id: firmvs',
  '    version: "1.2.3"',
  '    commit: null',
  '    sha256: ' + 'a'.repeat(64),
  '    license: MIT',
  '    source: https://example.invalid/base-skill',
  '    runtimes: [claude-code]',
  '    dependencies: []',
  '    conflicts: []',
  '    risk: low',
  '    scripts: false',
  '    status: proposed',
  '    approved_by: null',
  '    approved_at: null',
  '',
].join('\n');

const HEALTHY_CONNECTORS = [
  'version: 1',
  'connectors:',
  '  - id: firmvs-projects',
  '    workspace_id: firmvs',
  '    system_id: firmvs',
  '    display_name: FIRMVS project metadata',
  '    interface: mcp',
  '    authority_domain: product_workspace',
  '    data_classification: internal',
  '    risk_level: L1',
  '    declared_read_actions: [projects.list]',
  '    declared_write_actions: [project.work_request.create]',
  '    requires_human_approval: true',
  '    status: proposed',
  '',
].join('\n');

const HEALTHY_CAPABILITIES = JSON.stringify({
  version: 1,
  workspace_id: 'dialogix',
  published_at: '2026-12-13T12:00:00.000Z',
  source_system: 'dialogix-project',
  source_updated_at: '2026-12-13T11:55:00.000Z',
  classification: 'public',
  capabilities: ['ticketing', 'public-api'],
});
const HEALTHY_METRICS = JSON.stringify({
  version: 1,
  workspace_id: 'dialogix',
  published_at: '2026-12-13T12:00:00.000Z',
  source_system: 'dialogix-project',
  source_updated_at: '2026-12-13T11:55:00.000Z',
  classification: 'public',
  metrics: [
    { id: 'open-issues', value: 12, unit: 'count', status: 'observed' },
    { id: 'release-readiness', value: null, status: 'unavailable' },
  ],
});

const PROPOSAL = JSON.stringify({
  version: 1,
  objective: 'Entregar a fatia revisável',
  workspace_id: 'firmvs',
  steps: [
    {
      key: 'modelar', objective: 'Modelar o escopo', dependencies: [], risk_level: 'L1',
      acceptance_criteria: ['modelo revisado'],
      budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 1800 },
      logical_profile: 'architecture-planning',
    },
    {
      key: 'implementar', objective: 'Implementar sobre o modelo', dependencies: ['modelar'], risk_level: 'L2',
      acceptance_criteria: ['comportamento verificado'],
      budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600 },
      logical_profile: 'routine-engineering',
    },
  ],
}, null, 2) + '\n';

// Definição de CEO dos exemplos de governança do HELP (C4-4): registrada pelo exemplo
// `agent register` e patrocinada por owner-user, habilita `memory write`/`ceo ask` seguintes.
// Moeda BRL (C6-17): a tarefa da fixture é criada sem --currency (padrão BRL) e o
// exemplo `agent assign` exige moeda igual à do teto do agente.
const HELP_AGENT_DEFINITION = [
  'agent_id: help-ceo', 'role: ceo', 'sponsor_id: owner-user', 'domain: gubern_owner', 'workspace_id: firmvs',
  'department_id: board', 'max_risk_level: L3', 'max_task_cost: 10', 'currency: BRL', 'max_turns: 60', 'persona: Direto.', '',
].join('\n');

interface Fixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly worktreeTask: string;
}

async function initializeGitRepository(directory: string): Promise<void> {
  const run = async (args: string[]) => execFileAsync('git', args, {
    cwd: directory, timeout: 20_000, maxBuffer: 1024 * 1024, encoding: 'utf8',
  });
  await run(['init', '--initial-branch=main']);
  await run(['config', 'user.name', 'GUBERN Test']);
  await run(['config', 'user.email', 'gubern-test@example.invalid']);
  await run(['add', 'AGENTS.md']);
  await run(['commit', '-m', 'initial test commit']);
}

async function runOk(fixture: { root: string; env: NodeJS.ProcessEnv }, args: readonly string[]): Promise<string> {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli([...args], run.io);
  assert.equal(code, 0, args.join(' ') + ' recusou fixture íntegra: ' + run.output().stderr);
  return run.output().stdout;
}

async function seed(t: test.TestContext): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-help-conformance-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  const firmvs = join(root, 'firmvs');
  const dialogix = join(root, 'dialogix');
  const mundo = join(root, 'mundo-das-dunas');
  await mkdir(firmvs);
  await mkdir(dialogix);
  await mkdir(join(mundo, 'policies'), { recursive: true });
  await writeFile(join(firmvs, 'AGENTS.md'), '# FIRMVS\ncontexto local\n');
  await writeFile(join(dialogix, 'AGENTS.md'), '# Dialogix\n');
  await writeFile(join(mundo, 'README.md'), '# Mundo das Dunas\ncontexto do consumidor\n');
  await writeFile(join(mundo, 'policies', 'operations.md'), '# Operações\n');
  await writeFile(join(root, 'gubern.yaml'), CONFIG, { mode: 0o644 });
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY, { mode: 0o644 });
  await writeFile(join(root, 'config', 'model-routing.yaml'), HEALTHY_ROUTING, { mode: 0o644 });
  await writeFile(join(root, 'plano-proposta.json'), PROPOSAL, { mode: 0o644 });
  await writeFile(join(root, 'agent-definition.yaml'), HELP_AGENT_DEFINITION, { mode: 0o644 });
  await writeFile(join(root, 'note.md'), 'Releases só às terças.\n', { mode: 0o644 });
  await writeFile(join(root, 'message.md'), 'Qual é o estado do workspace?\n', { mode: 0o644 });
  await initializeGitRepository(firmvs);

  const stateDir = join(root, '.gubern');
  const producerBridgeDir = join(dialogix, '.gubern', 'bridge');
  await mkdir(stateDir, { mode: 0o700 });
  await mkdir(producerBridgeDir, { recursive: true, mode: 0o700 });
  const permissions = [
    'project.capabilities.read', 'project.metrics.read',
    'project.work_request.create', 'project.work_request.read', 'project.work_request.review',
    'project.work_request.plan', 'project.work_request.comment', 'project.work_request.comment.read',
    'project.work_request.review.read', 'project.work_request.plan.read',
  ];
  const grantLines = ['version: 1', 'grants:'];
  for (const permission of permissions) {
    grantLines.push('  - consumer_workspace_id: mundo-das-dunas', '    producer_workspace_id: dialogix',
      '    permission: ' + permission, '    status: approved');
  }
  await writeFile(join(stateDir, 'bridge-access.yaml'), grantLines.join('\n') + '\n', { mode: 0o600 });
  await writeFile(join(stateDir, 'connectors.yaml'), HEALTHY_CONNECTORS, { mode: 0o600 });
  await writeFile(join(stateDir, 'gates.yaml'), HEALTHY_GATES, { mode: 0o600 });
  await writeFile(join(stateDir, 'reviewers.yaml'), HEALTHY_REVIEWERS, { mode: 0o600 });
  await writeFile(join(stateDir, 'runner-profiles.yaml'), HEALTHY_RUNNER_PROFILES, { mode: 0o600 });
  await writeFile(join(stateDir, 'skills.yaml'), HEALTHY_SKILLS, { mode: 0o600 });
  await writeFile(join(producerBridgeDir, 'capabilities.json'), HEALTHY_CAPABILITIES, { mode: 0o600 });
  await writeFile(join(producerBridgeDir, 'metrics.json'), HEALTHY_METRICS, { mode: 0o600 });
  await chmod(join(dialogix, '.gubern'), 0o700);
  await chmod(producerBridgeDir, 0o700);
  await chmod(join(producerBridgeDir, 'capabilities.json'), 0o600);
  await chmod(join(producerBridgeDir, 'metrics.json'), 0o600);
  await chmod(stateDir, 0o700);

  // Sessão v2 `running` semeada pela própria API de store: exercita
  // `runtime status` e `runtime recover` dos exemplos.
  await saveRuntimeSessionRecord(stateDir, {
    schema_version: 2,
    protocol: GUBERN_RUNTIME_PROTOCOL,
    session_id: SESSION_ID,
    task_id: SESSION_TASK,
    workspace_id: 'firmvs',
    profile_id: 'node-tests',
    command_sha256: 'e'.repeat(64),
    dispatch_id: 'a'.repeat(64),
    request_sha256: 'b'.repeat(64),
    limits: {
      timeout_seconds: 600, cpu_seconds: 600, memory_mb: 512,
      process_limit: 64, file_size_mb: 100, max_output_bytes: 65536,
    },
    status: 'running',
    started_at: '2026-12-15T10:00:00.000Z',
  });

  const env: NodeJS.ProcessEnv = {
    GUBERN_WORKSPACE_FIRMVS: firmvs,
    GUBERN_WORKSPACE_DIALOGIX: dialogix,
    GUBERN_WORKSPACE_MUNDO_DAS_DUNAS: mundo,
  };
  const fixture = { root, env };
  // Pré-requisitos da fixture (não são linhas do HELP): inventário para
  // `workspace context` e plano draft Git para `worktree create`/`report`.
  await runOk(fixture, ['workspace', 'inspect', 'mundo-das-dunas']);
  const planOut = await runOk(fixture, [
    'plan', 'Fixture worktree task', '--workspace', 'firmvs',
    '--risk', 'L1', '--accept', 'Worktree isolado para exemplos do HELP',
  ]);
  const worktreeTask = planOut.match(TASK_ID_PATTERN)?.[0];
  assert.ok(worktreeTask, planOut);
  return { root, env, worktreeTask };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      const rel = relative(directory, path);
      const info = await lstat(path);
      const kind = entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'link' : 'file';
      let digest = '';
      if (kind === 'file') digest = createHash('sha256').update(await readFile(path)).digest('hex');
      if (kind === 'link') digest = await readlink(path);
      files.set(rel, kind + '|' + (info.mode & 0o777).toString(8) + '|' + info.nlink + '|' + info.size + '|' + digest);
      if (kind === 'dir') await visit(path);
    }
  };
  await visit(directory);
  return files;
}

function tokenizeExample(line: string): string[] {
  const tokens: string[] = [];
  const pattern = /"([^"]*)"|\[([^\]]*)\]|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (match[1] !== undefined) {
      tokens.push(match[1]);
    } else {
      const raw = match[2] ?? match[3] ?? '';
      for (const token of raw.split(/\s+/).filter((part) => part !== '')) tokens.push(token);
    }
  }
  return tokens;
}

async function helpExamples(): Promise<string[]> {
  const probeDirectory = await mkdtemp(join(tmpdir(), 'gubern-help-text-'));
  try {
    const run = capture(probeDirectory);
    assert.equal(await runCli(['--help'], run.io), 0);
    const help = run.output().stdout;
    const marker = help.indexOf('\nExample:\n');
    assert.notEqual(marker, -1, 'bloco Example: ausente do HELP');
    return help.slice(marker)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('gubern '));
  } finally {
    await rm(probeDirectory, { recursive: true, force: true });
  }
}

test('HELP: cada exemplo executável roda com exit 0 na fixture íntegra e as opções anunciadas são aceitas', async (t) => {
  const fixture = await seed(t);
  const examples = await helpExamples();
  assert.ok(examples.length >= 50, 'exemplos do HELP: ' + examples.length);

  let requestId: string | undefined;
  let createdPlanId: string | undefined;
  const skipped: string[] = [];
  let executed = 0;

  for (const line of examples) {
    const tokens = tokenizeExample(line.slice('gubern '.length));
    const command = tokens.join(' ');

    // Despacho de worker com host injetado: suítes dedicadas (ver cabeçalho).
    if (tokens[0] === 'runtime' && (tokens[1] === 'retry' || tokens[1] === 'auto-retry')) {
      skipped.push(command);
      continue;
    }

    const args = tokens.map((token) => {
      if (token === '<owner-id>') return 'owner-user';
      if (token === '<session-id>') return SESSION_ID;
      if (token === '<id>') {
        assert.ok(requestId, 'exemplo usa <id> antes de bridge request criar o pedido: ' + line);
        return requestId;
      }
      if (token === '<task-id>') return fixture.worktreeTask;
      if (token === 'task_11111111-4111-8111-111111111111' || token.startsWith('task_11111111')) {
        // `plan show` logo após o exemplo de criação usa o plano criado ali.
        if (tokens[0] === 'plan' && tokens[1] === 'show') {
          assert.ok(createdPlanId, 'plan show sem plano criado pelo exemplo anterior');
          return createdPlanId;
        }
        return fixture.worktreeTask;
      }
      return token;
    });

    if (args[0] === 'runner' && args[1] === 'doctor') {
      // Controle gated pelo probe real (mesmo padrão da Frente 90).
      const run = capture(fixture.root, fixture.env);
      const code = await runCli(args, run.io);
      if (code !== 0) {
        assert.equal(run.output().stdout, '');
        assert.match(run.output().stderr, /Sandbox indisponível/);
      }
      executed += 1;
      continue;
    }

    const run = capture(fixture.root, fixture.env);
    const code = await runCli(args, run.io);
    assert.equal(code, 0, 'exemplo do HELP recusou: ' + line + ' → ' + run.output().stderr);
    executed += 1;

    if (args[0] === 'bridge' && args[1] === 'request') {
      const parsed = JSON.parse(run.output().stdout) as Record<string, unknown>;
      assert.equal(typeof parsed.request_id, 'string');
      requestId = parsed.request_id as string;
    }
    if (args[0] === 'plan' && args.length > 1 && !['show', 'list', 'dag', 'decompose', 'revise', 'risk'].includes(args[1]!)) {
      createdPlanId = run.output().stdout.match(TASK_ID_PATTERN)?.[0];
      assert.ok(createdPlanId, 'stdout do exemplo de criação de plano: ' + run.output().stdout);
    }
  }

  assert.deepEqual(skipped.sort(), [
    'runtime auto-retry <session-id> --profile <id>',
    'runtime retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes',
  ]);
  assert.equal(executed + skipped.length, examples.length);
});

test('HELP: descrições de opções conferem com os handlers (sem drift de texto)', async (t) => {
  const probeDirectory = await mkdtemp(join(tmpdir(), 'gubern-help-drift-'));
  t.after(async () => rm(probeDirectory, { recursive: true, force: true }));
  const run = capture(probeDirectory);
  assert.equal(await runCli(['--help'], run.io), 0);
  const help = run.output().stdout;
  assert.match(help, /--profile <id>\s+Fixed local profile \(runner run\/runtime run\/runtime retry\/runtime auto-retry only\)/);
  assert.match(help, /--file <path>\s+File in the latest allowlisted inventory \(repeatable; workspace context\), decomposition proposal \(plan decompose\), or definition\/message\/note inside the project \(agent register, routine create, memory write, ceo ask\)/);
  assert.match(help, /--task <task-id>\s+Filter runtime\/runner\/gate\/review histories by task ID; target task for route commands/);
  assert.match(help, /workspace inspect <id>\s+Discover allowlisted context files \(read-only source scan; discovery snapshot\/event written to local state\)/);
});

async function assertClosed(fixture: Fixture, args: readonly string[], stderr: RegExp): Promise<void> {
  const before = await snapshotTree(fixture.root);
  const run = capture(fixture.root, fixture.env);
  const code = await runCli([...args], run.io);
  assert.equal(code, 1, args.join(' ') + ' aceitou vetor: ' + run.output().stdout);
  assert.equal(run.output().stdout, '', args.join(' ') + ' emitiu stdout sob vetor');
  assert.match(run.output().stderr, stderr, args.join(' '));
  assert.deepEqual(await snapshotTree(fixture.root), before, args.join(' ') + ' escreveu estado sob vetor');
}

test('somente leitura: entidade bem-formada inexistente e pré-condições ausentes recusam fechado sem escrever', async (t) => {
  const fixture = await seed(t);
  await assertClosed(fixture, ['plan', 'show', FAKE_TASK], /não encontrad/i);
  await assertClosed(fixture, ['task', 'show', FAKE_TASK], /não encontrad/i);
  await assertClosed(fixture, ['review', 'show', FAKE_TASK], /^Erro: .+/);
  await assertClosed(fixture, ['plan', 'risk', FAKE_TASK, '--output', 'json'], /Plano não encontrado/);
  await assertClosed(fixture, ['integration', 'evaluate', FAKE_TASK], /não encontrad/i);
  await assertClosed(fixture, ['workspace', 'validate', 'workspace-inexistente'], /não encontrado ou desabilitado/);
  await assertClosed(fixture, ['workspace', 'validate', 'dialogix'], /repositório Git/);
  await assertClosed(fixture, ['workspace', 'inspect', 'workspace-inexistente'], /^Erro: .+/);
  await assertClosed(fixture, ['workspace', 'context', 'workspace-inexistente', '--file', 'AGENTS.md'], /^Erro: .+/);
  await assertClosed(fixture, ['route', 'resolve', 'perfil-inexistente'], /perfil|não catalogado/i);
  await assertClosed(fixture, ['route', 'resolve', 'routine-engineering', '--task', FAKE_TASK], /não encontrad/i);
  await assertClosed(fixture, ['route', 'budget', 'routine-engineering'], /--task/);
  await assertClosed(fixture, ['route', 'budget', 'routine-engineering', '--task', FAKE_TASK], /^Erro: .+/);
});

test('integration evaluate sem evidência: veredito em stdout e exit 1 sem escrever (controle pinado)', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.root);
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(['integration', 'evaluate', fixture.worktreeTask, '--output', 'json'], run.io);
  assert.equal(code, 1);
  assert.notEqual(run.output().stdout, '');
  const verdict = JSON.parse(run.output().stdout) as Record<string, unknown>;
  assert.equal(typeof verdict.verdict, 'string');
  assert.match(run.output().stderr, /^Erro: Avaliação de integração/);
  assert.deepEqual(await snapshotTree(fixture.root), before);
});
