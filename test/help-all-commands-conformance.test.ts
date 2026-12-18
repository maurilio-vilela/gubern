import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.js';

// C7-31 (Camada 7 Bloco 7D, GUB-017): conformidade do HELP de TODOS os
// comandos — exemplos executáveis, códigos de saída e `--output json`
// coerentes. C6-17 cobriu só os comandos de governança pós-Frente 91;
// help-exit-conformance executa os Examples existentes e
// command-output-conformance cobre o subconjunto somente leitura.
//
// Lacunas provadas por sonda sobre o HELP/CLI antes desta frente:
// (1) cinco opções de ALLOWED_OPTIONS não documentadas na seção de
//     opções (--directory, --report, --reviewer, --output, --amount) e
//     --workspace descrito só para `plan`, embora exigido por bridge,
//     memory write, ceo ask e vault generate;
// (2) obrigatórios não anotados na linha do comando nem em Example:
//     runner run/runtime run (--profile), review run
//     (--reviewer/--report), route resolve/reserve/release/consume/
//     refund/budget (--task; consume/refund também --amount/--currency),
//     workspace context (--file) e routine create (--file);
// (3) nenhum inventário fechado frase a frase do HELP (contract-
//     conformance só conferia o top-level) nem matriz de despacho +
//     `--output yaml` para todas as frases;
// (4) leitores que aceitam `--output json` sem anunciá-lo em Example
//     (bridge capabilities/metrics, memory show, ceo list, delegation
//     list). Correções: só texto do HELP em src/cli.ts. Nenhum handler
//     precisou mudar — a sonda `--output yaml` recusou fechado nas
//     108 frases (vault list valida o valor depois de abrir o cofre;
//     coberto abaixo com chave temporária, sem tocar src/ do cofre).
//
// Exceções honestas da matriz de despacho: `route validate` rejeita
// opção estrangeira com o uso combinado do `route` (mensagem genérica
// do handler), mas o ramo próprio é provado pelo `--output yaml`
// específico abaixo e pelo caminho íntegro de
// command-output-conformance. `help` não despacha handler (imprime o
// HELP e sai 0, pinado em contract-conformance).

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const readRepo = (relative: string): Promise<string> => readFile(join(repoRoot, relative), 'utf8');

const FAKE_TASK = 'task_11111111-1111-4111-8111-111111111111';
const FAKE_SESSION = '99999999-9999-4999-8999-999999999999';

const EXPECTED_PHRASES: readonly string[] = [
  'init', 'doctor', 'status', 'coherence', 'workspace list', 'workspace inspect', 'workspace context',
  'workspace validate', 'ledger list', 'ledger summary', 'ledger freshness', 'ledger verify',
  'ledger gaps', 'ledger trace', 'alerts', 'briefing', 'org-view', 'worktree create', 'worktree list', 'worktree remove',
  'task list', 'task show', 'task ready', 'task queue', 'task cancel', 'task scheduler',
  'runner doctor', 'runner profiles', 'runner run', 'runner runs', 'gate list', 'gate check',
  'gate checks', 'integration evaluate', 'report', 'report show', 'review list', 'review run',
  'review show', 'review history', 'skill list', 'skill validate', 'skill verify', 'connector list',
  'connector validate', 'agent list', 'agent register', 'agent retire', 'agent assign',
  'memory write', 'memory show', 'memory remove', 'ceo ask', 'ceo list', 'ceo thread',
  'delegation list', 'delegation show', 'delegation approve', 'delegation reject', 'delegation dispatch', 'vault init-key',
  'vault list', 'vault generate', 'vault remove', 'vault rotate', 'routine list', 'routine create',
  'routine approve', 'routine pause', 'routine resume', 'routine tick', 'routine serve',
  'route list', 'route validate', 'route resolve', 'route reserve', 'route release',
  'route consume', 'route refund', 'route budget', 'bridge capabilities', 'bridge metrics',
  'bridge brief', 'bridge request', 'bridge requests', 'bridge request-review',
  'bridge request-plan', 'bridge request-comment', 'bridge request-comments',
  'bridge request-decision', 'bridge request-plan-link', 'runtime run', 'runtime status',
  'runtime recover', 'runtime retry', 'runtime auto-retry', 'runtime supervisor start',
  'runtime supervisor stop', 'runtime supervisor status', 'runtime list', 'runtime cost',
  'recovery plan', 'plan', 'plan show', 'plan list', 'plan dag', 'plan decompose',
  'plan revise', 'plan risk', 'help',
];

// Frases sem Example executável no HELP: inventário fechado. Cada uma é
// exercitada (caminho íntegro ou vetores de recusa) pela suíte nomeada;
// comando novo sem Example exige nova linha aqui com a suíte que o prova.
const NO_EXAMPLE_EVIDENCE: Record<string, string> = {
  'init': 'writer-option-conformance.test.ts',
  'workspace inspect': 'command-output-conformance.test.ts',
  'worktree remove': 'writer-option-conformance.test.ts',
  'task show': 'command-output-conformance.test.ts',
  'task ready': 'writer-option-conformance.test.ts',
  'task queue': 'task-scheduler-direct-chaos.test.ts',
  'task cancel': 'writer-option-conformance.test.ts',
  'runner run': 'sandbox-runner.test.ts',
  'gate check': 'gate-review-chaos.test.ts',
  'integration evaluate': 'help-exit-conformance.test.ts',
  'report show': 'command-output-conformance.test.ts',
  'review run': 'review-adapter-chaos.test.ts',
  'review show': 'command-output-conformance.test.ts',
  'skill verify': 'skill-tree-chaos.test.ts',
  'agent retire': 'governance-cli-conformance.test.ts',
  'memory remove': 'governance-cli-conformance.test.ts',
  'ceo thread': 'governance-cli-conformance.test.ts',
  'delegation show': 'help-governance-conformance.test.ts',
  'delegation approve': 'governance-cli-conformance.test.ts',
  'delegation reject': 'governance-cli-conformance.test.ts',
  'delegation dispatch': 'delegation-auto-dispatch.test.ts',
  'vault init-key': 'help-governance-conformance.test.ts',
  'vault list': 'help-governance-conformance.test.ts',
  'vault generate': 'help-governance-conformance.test.ts',
  'vault remove': 'help-governance-conformance.test.ts',
  'vault rotate': 'vault-rotate-cli.test.ts',
  'routine create': 'governance-cli-conformance.test.ts',
  'routine approve': 'governance-cli-conformance.test.ts',
  'routine pause': 'governance-cli-conformance.test.ts',
  'routine resume': 'governance-cli-conformance.test.ts',
  'routine serve': 'help-governance-conformance.test.ts',
  'route resolve': 'route-resolution.test.ts',
  'route reserve': 'route-budget-reservation.test.ts',
  'route release': 'route-budget-reservation.test.ts',
  'route consume': 'route-budget-refund.test.ts',
  'route refund': 'route-budget-refund.test.ts',
  'route budget': 'route-budget-refund.test.ts',
  'runtime run': 'runtime-restart.test.ts',
  'runtime supervisor start': 'writer-option-conformance.test.ts',
  'runtime supervisor stop': 'writer-option-conformance.test.ts',
  'help': 'contract-conformance.test.ts',
};

// Frases que anunciam [--output json] em Example: inventário fechado.
// help-exit-conformance executa cada uma com a flag expandida.
const EXPECTED_ADVERTISED: readonly string[] = [
  'agent list', 'alerts', 'bridge brief', 'bridge capabilities', 'bridge metrics',
  'bridge request', 'bridge request-comment', 'bridge request-comments',
  'bridge request-decision', 'bridge request-plan', 'bridge request-plan-link',
  'bridge request-review', 'bridge requests', 'briefing', 'ceo list', 'coherence', 'org-view',
  'connector list', 'connector validate', 'delegation list', 'doctor',
  'gate checks', 'gate list', 'ledger freshness', 'ledger gaps', 'ledger list',
  'ledger summary', 'ledger trace', 'ledger verify', 'memory show', 'plan',
  'plan dag', 'plan decompose', 'plan revise', 'plan risk', 'recovery plan',
  'review history', 'review list', 'route list', 'route validate', 'routine list',
  'routine tick', 'runner doctor', 'runner profiles', 'runner runs', 'runtime cost',
  'runtime list', 'runtime supervisor status', 'skill list', 'skill validate',
  'status', 'task list', 'task scheduler', 'workspace list', 'workspace validate',
  'worktree list',
];

// Frases que rejeitam --output em qualquer forma (pins em
// command-output/writer-option/governance): nenhuma pode anunciar
// [--output json] em Example.
const OUTPUT_REJECTED_PHRASES: readonly string[] = [
  'init', 'workspace inspect', 'workspace context', 'worktree create', 'worktree remove',
  'task show', 'task ready', 'task queue', 'task cancel', 'runner run', 'gate check',
  'report', 'report show', 'review run', 'review show', 'skill verify', 'agent register',
  'agent retire', 'agent assign', 'memory write', 'memory remove', 'ceo ask',
  'delegation approve', 'delegation reject', 'vault init-key', 'vault generate',
  'vault remove', 'routine create', 'routine approve', 'routine pause',
  'routine resume', 'routine serve', 'runtime run', 'runtime status', 'runtime recover',
  'runtime retry', 'runtime auto-retry', 'runtime supervisor start',
  'runtime supervisor stop', 'plan list', 'plan show',
];

// Opções obrigatórias por frase (formas de uso dos handlers): cada token
// precisa aparecer na linha do comando no HELP ou em um Example da frase.
const REQUIRED_TOKENS: Record<string, readonly string[]> = {
  'runner run': ['--profile'],
  'runtime run': ['--profile'],
  'runtime retry': ['--profile', '--confirm-process-stopped'],
  'runtime auto-retry': ['--profile'],
  'runtime recover': ['--confirm-process-stopped'],
  'review run': ['--reviewer', '--report'],
  'route resolve': ['--task'],
  'route reserve': ['--task'],
  'route release': ['--task'],
  'route consume': ['--task', '--amount', '--currency'],
  'route refund': ['--task', '--amount', '--currency'],
  'route budget': ['--task'],
  'workspace context': ['--file'],
  'routine create': ['--file', '--as'],
  'agent register': ['--file', '--as'],
  'memory write': ['--domain', '--workspace', '--kind', '--title', '--file', '--as'],
  'memory show': ['--agent', '--as'],
  'ceo ask': ['--workspace', '--file', '--as'],
  'vault generate': ['--workspace', '--domain', '--as'],
  'vault rotate': ['--as', '--confirm-rotate'],
  'delegation dispatch': ['--as', '--profile'],
  'bridge brief': ['--workspace'],
  'bridge request': ['--workspace', '--title'],
  'bridge requests': ['--workspace'],
  'bridge request-review': ['--workspace', '--request', '--decision'],
  'bridge request-plan': ['--workspace', '--request', '--risk', '--accept'],
  'bridge request-comment': ['--workspace', '--request', '--comment'],
  'bridge request-comments': ['--workspace', '--request'],
  'bridge request-decision': ['--workspace', '--request'],
  'bridge request-plan-link': ['--workspace', '--request'],
  'bridge capabilities': ['--workspace'],
  'bridge metrics': ['--workspace'],
  'ledger trace': ['--correlation'],
  'status': ['--stale-after'],
  'ledger freshness': ['--stale-after'],
  'alerts': ['--stale-after'],
  'briefing': ['--stale-after'],
  'org-view': ['--stale-after'],
  'plan': ['--risk', '--accept'],
  'plan decompose': ['--file'],
};

interface Fixture { readonly root: string; readonly env: NodeJS.ProcessEnv }

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = ''; let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const ROUTING_RULES = [
  'provider_and_runtime_must_be_explicitly_enabled', 'validate_model_capabilities_at_dispatch',
  'never_route_trial_provider_to_real_customer_data',
  'never_route_trial_provider_to_production_business_actions',
  'never_proxy_consumer_subscription_credentials', 'require_budget_reservation_before_start',
  'require_independent_review_for_security_sensitive_changes',
  'fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  'record_route_decision_and_fallback_reason',
];

async function seed(t: test.TestContext): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-help-all-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const firmvs = join(root, 'firmvs');
  const dialogix = join(root, 'dialogix');
  await mkdir(join(root, 'config'));
  await mkdir(firmvs); await mkdir(dialogix);
  await writeFile(join(firmvs, 'AGENTS.md'), '# FIRMVS\n');
  await writeFile(join(dialogix, 'AGENTS.md'), '# Dialogix\n');
  await writeFile(join(root, 'gubern.yaml'), 'version: 1\nworkspace_registry: config/workspaces.yaml\nstate_dir: .gubern\ndefault_workspace: null\n');
  const ws = (id: string, name: string, envName: string): string[] => [
    '  - id: ' + id, '    display_name: ' + name, '    kind: software', '    root_path_env: ' + envName,
    '    default_branch: main', '    context_sources: [AGENTS.md]', '    policy: ' + id + '-engineering',
    '    authority_domain: product_workspace', '    enabled: true',
  ];
  await writeFile(join(root, 'config/workspaces.yaml'),
    ['version: 1', 'platform: gubern', 'workspaces:', ...ws('firmvs', 'FIRMVS ERP', 'GUBERN_WORKSPACE_FIRMVS'),
      ...ws('dialogix', 'Dialogix', 'GUBERN_WORKSPACE_DIALOGIX'), ''].join('\n'));
  await writeFile(join(root, 'config/model-routing.yaml'), [
    'version: 1', 'routes:',
    '  architecture-planning:', '    capability: high_reasoning', '    candidates: []', '    require_independent_review: true',
    '  complex-engineering:', '    capability: coding_and_tool_use', '    candidates: []',
    '  routine-engineering:', '    capability: coding_and_tool_use', '    candidates: [provider/model-id@version]',
    '  tests-and-documentation:', '    capability: coding_and_validation', '    candidates: []',
    '  independent-review:', '    capability: code_review_and_security_analysis', '    candidates: []', '    require_different_runtime_or_model: true',
    'routing_rules:', ...ROUTING_RULES.map((rule) => '  - ' + rule), '',
  ].join('\n'));
  const stateDir = join(root, '.gubern');
  const bridgeDir = join(dialogix, '.gubern', 'bridge');
  await mkdir(stateDir); await mkdir(bridgeDir, { recursive: true });
  const stateFiles: Record<string, string> = {
    'bridge-access.yaml': ['version: 1', 'grants:',
      '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
      '    permission: project.capabilities.read', '    status: approved',
      '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
      '    permission: project.metrics.read', '    status: approved', ''].join('\n'),
    'connectors.yaml': ['version: 1', 'connectors:', '  - id: firmvs-projects', '    workspace_id: firmvs',
      '    system_id: firmvs', '    display_name: FIRMVS project metadata', '    interface: mcp',
      '    authority_domain: product_workspace', '    data_classification: internal', '    risk_level: L1',
      '    declared_read_actions: [projects.list]', '    declared_write_actions: [project.work_request.create]',
      '    requires_human_approval: true', '    status: proposed', ''].join('\n'),
    'gates.yaml': 'version: 1\ngates:\n  - id: types\n    workspace_id: firmvs\n    profile_id: typecheck\n    required: true\n',
    'reviewers.yaml': 'version: 1\nreviewers:\n  - id: reviewer-a\n    workspace_id: firmvs\n    profile_id: review-worker\n',
    'runner-profiles.yaml': 'version: 1\nprofiles:\n  - id: node-tests\n    executable: /usr/bin/true\n    args: []\n    timeout_seconds: 30\n    cpu_seconds: 20\n    memory_mb: 512\n    process_limit: 16\n    file_size_mb: 16\n    max_output_bytes: 16384\n',
    'skills.yaml': 'version: 1\nskills:\n  - name: base-skill\n    workspace_id: firmvs\n    version: "1.2.3"\n    commit: null\n    sha256: ' + 'a'.repeat(64) + '\n    license: MIT\n    source: https://example.invalid/base-skill\n    runtimes: [claude-code]\n    dependencies: []\n    conflicts: []\n    risk: low\n    scripts: false\n    status: proposed\n    approved_by: null\n    approved_at: null\n',
  };
  for (const [name, content] of Object.entries(stateFiles)) {
    await writeFile(join(stateDir, name), content, { mode: 0o600 });
  }
  await writeFile(join(bridgeDir, 'capabilities.json'), JSON.stringify({
    version: 1, workspace_id: 'dialogix', published_at: '2026-12-13T12:00:00.000Z',
    source_system: 'dialogix-project', source_updated_at: '2026-12-13T11:55:00.000Z',
    classification: 'public', capabilities: ['ticketing'],
  }));
  await writeFile(join(bridgeDir, 'metrics.json'), JSON.stringify({
    version: 1, workspace_id: 'dialogix', published_at: '2026-12-13T12:00:00.000Z',
    source_system: 'dialogix-project', source_updated_at: '2026-12-13T11:55:00.000Z',
    classification: 'public', metrics: [{ id: 'open-issues', value: 12, unit: 'count', status: 'observed' }],
  }));
  await writeFile(join(root, 'agent-definition.yaml'), 'agent_id: help-ceo\n');
  await writeFile(join(root, 'note.md'), 'nota\n');
  await writeFile(join(root, 'message.md'), 'mensagem\n');
  await writeFile(join(root, 'routine-definition.yaml'), 'routine_id: probe\n');
  await writeFile(join(root, 'plano-proposta.json'), '{}\n');
  await chmod(stateDir, 0o700);
  return { root, env: { GUBERN_WORKSPACE_FIRMVS: firmvs, GUBERN_WORKSPACE_DIALOGIX: dialogix } };
}

async function helpText(root: string): Promise<string> {
  const run = capture(root);
  assert.equal(await runCli(['--help'], run.io), 0);
  return run.output().stdout;
}

function commandPhrases(help: string): string[] {
  const section = help.split('Commands:')[1]?.split('Plan options:')[0] ?? '';
  const phrases: string[] = [];
  for (const line of section.split('\n')) {
    if (!/^ {2}[a-z]/.test(line) || /^ {3}/.test(line)) continue;
    const words: string[] = [];
    for (const token of line.trim().split(/\s+/)) {
      if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
      words.push(token);
    }
    if (words.length > 0) phrases.push(words.join(' '));
  }
  return phrases;
}

const PLAN_SUBFORMS = new Set(['show', 'list', 'dag', 'decompose', 'revise', 'risk']);
function examplePhrase(line: string): string {
  const tokens = line.slice('gubern '.length).split(/\s+/);
  if (tokens[0] === 'runtime' && tokens[1] === 'supervisor') return tokens.slice(0, 3).join(' ');
  if (tokens[0] === 'plan') return tokens[1] !== undefined && PLAN_SUBFORMS.has(tokens[1]) ? 'plan ' + tokens[1] : 'plan';
  if (['init', 'doctor', 'status', 'coherence', 'alerts', 'briefing', 'org-view', 'report', 'help'].includes(tokens[0] ?? '')) return tokens[0] ?? '';
  return tokens.slice(0, 2).join(' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('HELP: inventário fechado de frases, opções documentadas == ALLOWED_OPTIONS e nota de exit codes', async (t) => {
  const fixture = await seed(t);
  const help = await helpText(fixture.root);
  assert.deepEqual(commandPhrases(help).sort(), [...EXPECTED_PHRASES].sort());

  const cliSource = await readRepo('src/cli.ts');
  const allowedBlock = /const ALLOWED_OPTIONS = new Set\(\[([\s\S]*?)\]\);/.exec(cliSource)?.[1] ?? '';
  const allowed = [...allowedBlock.matchAll(/'([a-z-]+)'/g)].map((match) => match[1]).sort();
  const optionsSection = help.split('Plan options:')[1]?.split('Notes:')[0] ?? '';
  const documented = [...optionsSection.matchAll(/^ {2}(--[a-z-]+)/gm)].map((match) => match[1]).sort();
  assert.deepEqual(documented, allowed.map((name) => '--' + name),
    'toda opção aceita pelo parser precisa estar na seção de opções do HELP (e vice-versa)');
  assert.match(help, /^ {2}--output <format>\s+Output format \(only the value json is accepted/m);
  assert.match(help, /^ {2}--directory <path>\s+Target directory \(init only/m);
  assert.match(help, /^ {2}--amount <number>\s+Amount to consume or refund \(route consume and route refund only/m);
  assert.match(help, /^ {2}--reviewer <id>\s+Independent reviewer ID \(review run only/m);
  assert.match(help, /^ {2}--report <id>\s+Stored change-report ID \(review run only/m);
  assert.match(help, /^ {2}--workspace <id>\s+Target workspace \(plan: required unless default_workspace is set; bridge, memory write, ceo ask and vault generate: required/m);
  assert.match(help, /Exit codes: 0 on success; 1 on refusal or failure, with the diagnostic on stderr and no stdout/);
  assert.match(help, /runner run, gate check and review run/);
  assert.match(help, /integration evaluate likewise prints its verdict before exiting 1/);
});

test('HELP: obrigatórios de cada comando anotados na linha do comando ou em Example da frase', async (t) => {
  const fixture = await seed(t);
  const help = await helpText(fixture.root);
  const lines = help.split('\n');
  const examples = lines.map((line) => line.trim()).filter((line) => line.startsWith('gubern '));
  const commandLineFor = (phrase: string): string => {
    const section = help.split('Commands:')[1]?.split('Plan options:')[0] ?? '';
    for (const line of section.split('\n')) {
      if (!/^ {2}[a-z]/.test(line) || /^ {3}/.test(line)) continue;
      const words: string[] = [];
      for (const token of line.trim().split(/\s+/)) {
        if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
        words.push(token);
      }
      if (words.join(' ') === phrase) return line;
    }
    return '';
  };
  for (const [phrase, tokens] of Object.entries(REQUIRED_TOKENS)) {
    const surface = commandLineFor(phrase) + '\n'
      + examples.filter((line) => examplePhrase(line) === phrase).join('\n');
    for (const token of tokens) {
      assert.ok(surface.includes(token),
        `HELP deveria anotar ${token} para "${phrase}" (linha do comando ou Example): ${surface.trim()}`);
    }
  }
});

test('HELP: Example ou exceção nomeada para cada frase; publicidade de --output json é inventário fechado', async (t) => {
  const fixture = await seed(t);
  const help = await helpText(fixture.root);
  const examples = help.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('gubern '));
  const withExample = new Set(examples.map(examplePhrase));
  const withoutExample = EXPECTED_PHRASES.filter((phrase) => !withExample.has(phrase)).sort();
  assert.deepEqual(withoutExample, Object.keys(NO_EXAMPLE_EVIDENCE).sort(),
    'frase nova sem Example exige exceção nomeada com a suíte que a exercita');
  for (const [phrase, suite] of Object.entries(NO_EXAMPLE_EVIDENCE)) {
    const content = await readRepo('test/' + suite).catch(() => '');
    assert.notEqual(content, '', `suíte de evidência ausente para "${phrase}": ${suite}`);
    for (const token of phrase.split(' ')) {
      assert.ok(content.includes(token),
        `suíte ${suite} não menciona o token "${token}" de "${phrase}"`);
    }
  }
  const advertised = examples.filter((line) => line.includes('[--output json]')).map(examplePhrase);
  assert.deepEqual([...new Set(advertised)].sort(), [...EXPECTED_ADVERTISED].sort());
  for (const phrase of OUTPUT_REJECTED_PHRASES) {
    assert.ok(!advertised.includes(phrase), `"${phrase}" rejeita --output mas o Example anuncia [--output json]`);
  }
});

const BASE_ARGS: Record<string, readonly string[]> = {
  'init': [], 'doctor': [], 'status': ['--stale-after', '60'], 'coherence': [],
  'alerts': ['--stale-after', '60'],
  'briefing': ['--stale-after', '60'],
  'org-view': ['--stale-after', '60'],
  'workspace list': [], 'workspace inspect': ['firmvs'],
  'workspace context': ['firmvs', '--file', 'AGENTS.md'], 'workspace validate': ['firmvs'],
  'ledger list': [], 'ledger summary': [], 'ledger freshness': ['--stale-after', '60'],
  'ledger verify': [], 'ledger gaps': [], 'ledger trace': ['--correlation', 'probe'],
  'worktree create': [FAKE_TASK], 'worktree list': [], 'worktree remove': [FAKE_TASK],
  'task list': [], 'task show': [FAKE_TASK], 'task ready': [FAKE_TASK],
  'task queue': [FAKE_TASK], 'task cancel': [FAKE_TASK], 'task scheduler': [],
  'runner doctor': [], 'runner profiles': [], 'runner run': [FAKE_TASK, '--profile', 'x'],
  'runner runs': [],
  'gate list': [], 'gate check': [FAKE_TASK], 'gate checks': [],
  'integration evaluate': [FAKE_TASK],
  'report': [FAKE_TASK], 'report show': [FAKE_TASK],
  'review list': [], 'review run': [FAKE_TASK, '--reviewer', 'r', '--report', FAKE_SESSION],
  'review show': [FAKE_TASK], 'review history': [],
  'skill list': [], 'skill validate': [], 'skill verify': ['firmvs', 'nope'],
  'connector list': [], 'connector validate': [],
  'agent list': [],
  'agent register': ['--file', 'agent-definition.yaml', '--as', 'owner-user'],
  'agent retire': ['agent-x', '--as', 'owner-user'],
  'agent assign': [FAKE_TASK, 'help-ceo', '--as', 'owner-user'],
  'memory write': ['--domain', 'gubern_owner', '--workspace', 'firmvs', '--kind', 'rule',
    '--title', 'T', '--file', 'note.md', '--as', 'owner-user'],
  'memory show': ['--agent', 'help-ceo', '--as', 'owner-user'],
  'memory remove': ['note-x', '--as', 'owner-user'],
  'ceo ask': ['--workspace', 'firmvs', '--file', 'message.md', '--as', 'owner-user'],
  'ceo list': ['--as', 'owner-user'], 'ceo thread': ['conv-x', '--as', 'owner-user'],
  'delegation list': ['--as', 'owner-user'], 'delegation show': ['del-x', '--as', 'owner-user'],
  'delegation approve': ['del-x', '--as', 'owner-user'], 'delegation reject': ['del-x', '--as', 'owner-user'],
  'delegation dispatch': ['--as', 'owner-user', '--profile', 'node-tests'],
  'vault init-key': [], 'vault list': [],
  'vault generate': ['ref-x', '--workspace', 'firmvs', '--domain', 'tenant', '--as', 'owner-user'],
  'vault remove': ['ref-x', '--as', 'owner-user'],
  'vault rotate': ['--as', 'owner-user', '--confirm-rotate', 'yes'],
  'routine list': [], 'routine create': ['--file', 'routine-definition.yaml', '--as', 'owner-user'],
  'routine approve': ['routine-x', '--as', 'owner-user'],
  'routine pause': ['routine-x', '--as', 'owner-user'],
  'routine resume': ['routine-x', '--as', 'owner-user'],
  'routine tick': [], 'routine serve': [],
  'route list': [], 'route validate': [], 'route resolve': ['routine-engineering'],
  'route reserve': ['routine-engineering', '--task', FAKE_TASK],
  'route release': ['routine-engineering', '--task', FAKE_TASK],
  'route consume': ['routine-engineering', '--task', FAKE_TASK, '--amount', '1', '--currency', 'BRL'],
  'route refund': ['routine-engineering', '--task', FAKE_TASK, '--amount', '1', '--currency', 'BRL'],
  'route budget': ['routine-engineering', '--task', FAKE_TASK],
  'bridge capabilities': ['dialogix', '--workspace', 'firmvs'],
  'bridge metrics': ['dialogix', '--workspace', 'firmvs'],
  'bridge brief': ['dialogix', '--workspace', 'firmvs'],
  'bridge request': ['dialogix', '--workspace', 'firmvs', '--title', 'T'],
  'bridge requests': ['dialogix', '--workspace', 'firmvs'],
  'bridge request-review': ['dialogix', '--workspace', 'firmvs', '--request', 'req-x', '--decision', 'accepted'],
  'bridge request-plan': ['dialogix', '--workspace', 'firmvs', '--request', 'req-x', '--risk', 'L1', '--accept', 'Criterion'],
  'bridge request-comment': ['dialogix', '--workspace', 'firmvs', '--request', 'req-x', '--comment', 'Text'],
  'bridge request-comments': ['dialogix', '--workspace', 'firmvs', '--request', 'req-x'],
  'bridge request-decision': ['dialogix', '--workspace', 'firmvs', '--request', 'req-x'],
  'bridge request-plan-link': ['dialogix', '--workspace', 'firmvs', '--request', 'req-x'],
  'runtime run': [FAKE_TASK, '--profile', 'x'], 'runtime status': [FAKE_SESSION],
  'runtime recover': [FAKE_SESSION, '--confirm-process-stopped', 'yes'],
  'runtime retry': [FAKE_SESSION, '--profile', 'x', '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes'],
  'runtime auto-retry': [FAKE_SESSION, '--profile', 'x'],
  'runtime supervisor start': [], 'runtime supervisor stop': [], 'runtime supervisor status': [],
  'runtime list': [], 'runtime cost': [],
  'recovery plan': [],
  'plan': ['Probe objective', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'c1'],
  'plan show': [FAKE_TASK], 'plan list': [], 'plan dag': [],
  'plan decompose': ['--file', 'plano-proposta.json'],
  'plan revise': [FAKE_TASK, '--objective', 'x'], 'plan risk': [FAKE_TASK],
};

test('HELP: as 108 frases (menos help) despacham ao handler próprio — opção estrangeira sai 1 com diagnóstico da frase', async (t) => {
  const fixture = await seed(t);
  assert.deepEqual(Object.keys(BASE_ARGS).sort(),
    EXPECTED_PHRASES.filter((phrase) => phrase !== 'help').sort(),
    'matriz BASE_ARGS precisa cobrir exatamente as frases despacháveis');
  const vaultKeyPath = join(tmpdir(), 'gubern-c731-' + process.pid + '-key.bin');
  for (const phrase of EXPECTED_PHRASES) {
    if (phrase === 'help') continue;
    const extra = phrase === 'ledger trace' ? ['--status', 'draft'] : ['--correlation', 'probe31'];
    const base = [...phrase.split(' '), ...(BASE_ARGS[phrase] ?? [])];
    // init-key e rotate recebem o caminho absoluto fora do projeto só aqui: a
    // recusa de opção estrangeira acontece antes de criar/rotacionar a chave.
    const args = phrase === 'vault init-key' || phrase === 'vault rotate'
      ? [...phrase.split(' '), vaultKeyPath, ...(BASE_ARGS[phrase] ?? []), ...extra]
      : [...base, ...extra];
    const run = capture(fixture.root, fixture.env);
    const code = await runCli(args, run.io);
    const { stdout, stderr } = run.output();
    assert.equal(code, 1, `"${phrase}" com opção estrangeira deveria sair 1: ${stdout} ${stderr}`);
    assert.equal(stdout, '', `"${phrase}" emitiu stdout sob recusa de opção`);
    assert.doesNotMatch(stderr, /Comando desconhecido/, `"${phrase}" não despachou: ${stderr}`);
    const first = stderr.split('\n')[0] ?? '';
    if (phrase === 'route validate') {
      // Handler do `route` responde ao par inválido com o uso combinado
      // do top-level; o ramo próprio é provado na matriz --output abaixo.
      assert.match(first, /Uso inválido\. Execute gubern route list, route validate,/);
    } else {
      const esc = escapeRegExp(phrase);
      const specific = new RegExp(
        `(^|\\s)${esc} (aceita|não aceita|exige)|não é permitida em ${esc}`
        + `|Execute gubern ${esc}(\\b|,|\\.)|ou ${esc}\\b|--output aceita somente|não aceita --`,
      );
      assert.match(first, specific, `"${phrase}" sem diagnóstico próprio: ${first}`);
    }
  }
});

test('HELP: --output yaml recusa fechado nas 107 frases despacháveis (exceto vault list, provado com chave abaixo)', async (t) => {
  const fixture = await seed(t);
  const vaultKeyPath = join(tmpdir(), 'gubern-c731-' + process.pid + '-key.bin');
  for (const phrase of EXPECTED_PHRASES) {
    if (phrase === 'help' || phrase === 'vault list') continue;
    const base = [...phrase.split(' '), ...(BASE_ARGS[phrase] ?? [])];
    const args = phrase === 'vault init-key' || phrase === 'vault rotate'
      ? [...phrase.split(' '), vaultKeyPath, ...(BASE_ARGS[phrase] ?? []), '--output', 'yaml']
      : [...base, '--output', 'yaml'];
    const run = capture(fixture.root, fixture.env);
    const code = await runCli(args, run.io);
    const { stdout, stderr } = run.output();
    assert.equal(code, 1, `"${phrase} --output yaml" deveria sair 1: ${stdout} ${stderr}`);
    assert.equal(stdout, '', `"${phrase} --output yaml" emitiu stdout`);
    assert.match(stderr,
      /aceita somente|--output aceita somente|não aceita --|não é permitida em|aceita --config|Uso inválido\. Execute gubern/,
      `"${phrase} --output yaml" sem recusa de --output: ${stderr}`);
  }
});

test('vault list: --output yaml recusa com chave configurada e --output json projeta entradas (só texto/HELP; src/ do cofre intocado)', async (t) => {
  const fixture = await seed(t);
  const keyDir = await mkdtemp(join(tmpdir(), 'gubern-c731-vault-key-'));
  t.after(async () => rm(keyDir, { recursive: true, force: true }));
  const keyPath = join(keyDir, 'master.key');
  const created = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['vault', 'init-key', keyPath], created.io), 0, created.output().stderr);
  const env = { ...fixture.env, GUBERN_VAULT_KEY_FILE: keyPath };
  const yaml = capture(fixture.root, env);
  assert.equal(await runCli(['vault', 'list', '--output', 'yaml'], yaml.io), 1, yaml.output().stdout);
  assert.equal(yaml.output().stdout, '');
  assert.match(yaml.output().stderr, /--output aceita somente json\./);
  const json = capture(fixture.root, env);
  assert.equal(await runCli(['vault', 'list', '--output', 'json'], json.io), 0, json.output().stderr);
  const parsed = JSON.parse(json.output().stdout) as Record<string, unknown>;
  assert.deepEqual(parsed.entries, []);
  assert.equal(parsed.read_only, true);
});
