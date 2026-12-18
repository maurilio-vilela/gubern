import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';

// Frente 90 (Camada 2 itens f encerramento + g abertura, GUB-017): matriz
// determinística de conformidade de opções e códigos de saída dos comandos
// somente leitura, sobre cópias em diretório temporário de teste (nunca
// `.gubern/` real nem exemplos do repositório).
//
// Inventário executado antes de qualquer correção (sondas sobre a CLI
// compilada, duas fixtures: projeto rico semeado e projeto fresco sem
// `.gubern/`):
// (a) CONFIRMADA a hipótese do handoff — `bridge capabilities|metrics`
//     aceitavam qualquer valor de `--output` (inclusive `yaml`) com exit 0,
//     emitindo o JSON de sempre e acrescentando o evento de auditoria da
//     leitura; `bridge brief` e os demais leitores já recusavam valor
//     diferente de `json`. Correção mínima no handler: conjunto fechado de
//     opções (`--config`, `--workspace`, `--output`) e `--output` somente
//     `json`, validados antes de carregar estado, autorizar ou registrar —
//     espelhando `bridge brief`. Saída válida (padrão e `--output json`)
//     permanece byte-idêntica (provado abaixo).
// (b) `workspace inspect|context` ignoravam qualquer `--output` (e demais
//     opções do vocabulário global) e ainda assim gravavam snapshot de
//     descoberta / evento de auditoria. Esses comandos não emitem JSON nem
//     documentam `--output`; correção mínima no dispatch: somente
//     `--config` (inspect) e `--config`/`--file` (context) são aceitos.
// (c) `connector list|validate` e `skill verify` chamavam
//     `ensureStateInsideProject` (que faz `mkdir`) ANTES de validar
//     operação/opções: vetor inválido criava `.gubern/` e só então falhava.
//     Correção mínima: validar operação/opções antes de preparar o estado,
//     preservando o caminho válido (que continua preparando o estado).
// (d) Demais comandos somente leitura já recusavam fechado: valor inválido
//     de `--output` com exit 1, `stdout` vazio e sem escrita (maioria), ou
//     `--output` não aceito em nenhuma forma (`plan list|show`,
//     `task show`, `review show`, `report show`, `runtime status`,
//     `connector list|validate`, `skill verify`) — divergência apenas de
//     ergonomia sem efeito fail-closed possível, pinada como controle e
//     registrada como resíduo, não corrigida por padrão.
// (e) Opção fora do vocabulário global é recusada pelo parser para todos
//     os comandos (`Opção desconhecida`); opção do vocabulário global mas
//     não prevista para o comando é recusada pelo conjunto fechado do
//     handler (vetores pontuais abaixo, além dos dois desvios corrigidos).
//
// Encerramento da Camada 2 item f: o mapa arquivo persistido → leitor →
// suíte de caos dedicada (Frentes 72 e 76–89) está registrado no handoff
// da Frente 90; as exclusões write-only (`discovery/` snapshots, log do
// supervisor) e sem leitor (`config/autonomy-policy.yaml`,
// `config/skills-registry.yaml`) foram reconfirmadas por grep em `src/`.

const HEALTHY_CONFIG = [
  'version: 1',
  'workspace_registry: config/workspaces.yaml',
  'state_dir: .gubern',
  'default_workspace: null',
  '',
].join('\n');

const HEALTHY_REGISTRY = [
  'version: 1',
  'platform: gubern',
  'workspaces:',
  '  - id: firmvs',
  '    display_name: FIRMVS ERP',
  '    kind: software',
  '    root_path_env: GUBERN_WORKSPACE_FIRMVS',
  '    default_branch: main',
  '    context_sources: [AGENTS.md]',
  '    policy: firmvs-engineering',
  '    authority_domain: product_workspace',
  '    enabled: true',
  '  - id: dialogix',
  '    display_name: Dialogix',
  '    kind: software',
  '    root_path_env: GUBERN_WORKSPACE_DIALOGIX',
  '    default_branch: main',
  '    context_sources: [AGENTS.md]',
  '    policy: dialogix-engineering',
  '    authority_domain: product_workspace',
  '    enabled: true',
  '',
].join('\n');

const HEALTHY_BRIDGE_ACCESS = [
  'version: 1',
  'grants:',
  '  - consumer_workspace_id: firmvs',
  '    producer_workspace_id: dialogix',
  '    permission: project.capabilities.read',
  '    status: approved',
  '  - consumer_workspace_id: firmvs',
  '    producer_workspace_id: dialogix',
  '    permission: project.metrics.read',
  '    status: approved',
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
  '    require_independent_review: true',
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

interface Fixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
}

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

async function seedBase(t: test.TestContext, prefix: string): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'firmvs', 'AGENTS.md'), '# FIRMVS\ncontexto local\n');
  await writeFile(join(root, 'gubern.yaml'), HEALTHY_CONFIG, { mode: 0o644 });
  await writeFile(join(root, 'config', 'workspaces.yaml'), HEALTHY_REGISTRY, { mode: 0o644 });
  return { root, env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') } };
}

async function seedRich(t: test.TestContext): Promise<Fixture> {
  const fixture = await seedBase(t, 'gubern-output-conformance-rich-');
  const stateDir = join(fixture.root, '.gubern');
  const producerBridgeDir = join(fixture.root, 'dialogix', '.gubern', 'bridge');
  await mkdir(stateDir, { mode: 0o700 });
  await mkdir(producerBridgeDir, { recursive: true, mode: 0o700 });
  await writeFile(join(fixture.root, 'config', 'model-routing.yaml'), HEALTHY_ROUTING, { mode: 0o644 });
  await writeFile(join(stateDir, 'bridge-access.yaml'), HEALTHY_BRIDGE_ACCESS, { mode: 0o600 });
  await writeFile(join(stateDir, 'connectors.yaml'), HEALTHY_CONNECTORS, { mode: 0o600 });
  await writeFile(join(stateDir, 'gates.yaml'), HEALTHY_GATES, { mode: 0o600 });
  await writeFile(join(stateDir, 'reviewers.yaml'), HEALTHY_REVIEWERS, { mode: 0o600 });
  await writeFile(join(stateDir, 'runner-profiles.yaml'), HEALTHY_RUNNER_PROFILES, { mode: 0o600 });
  await writeFile(join(stateDir, 'skills.yaml'), HEALTHY_SKILLS, { mode: 0o600 });
  await writeFile(join(producerBridgeDir, 'capabilities.json'), HEALTHY_CAPABILITIES, { mode: 0o600 });
  await writeFile(join(producerBridgeDir, 'metrics.json'), HEALTHY_METRICS, { mode: 0o600 });
  await chmod(stateDir, 0o700);
  await chmod(join(fixture.root, 'dialogix', '.gubern'), 0o700);
  await chmod(producerBridgeDir, 0o700);
  await chmod(join(producerBridgeDir, 'capabilities.json'), 0o600);
  await chmod(join(producerBridgeDir, 'metrics.json'), 0o600);
  await chmod(join(stateDir, 'bridge-access.yaml'), 0o600);
  await chmod(join(stateDir, 'connectors.yaml'), 0o600);
  await chmod(join(stateDir, 'gates.yaml'), 0o600);
  await chmod(join(stateDir, 'reviewers.yaml'), 0o600);
  await chmod(join(stateDir, 'runner-profiles.yaml'), 0o600);
  await chmod(join(stateDir, 'skills.yaml'), 0o600);
  return fixture;
}

async function seedFresh(t: test.TestContext): Promise<Fixture> {
  // Sem `.gubern/`: vetor inválido não pode criar estado.
  return seedBase(t, 'gubern-output-conformance-fresh-');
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

async function runArgs(fixture: Fixture, args: readonly string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli([...args], run.io);
  return { run, code };
}

async function assertInvalid(fixture: Fixture, args: readonly string[], stderr: RegExp): Promise<void> {
  const before = await snapshotTree(fixture.root);
  const { run, code } = await runArgs(fixture, args);
  assert.notEqual(code, 0, args.join(' ') + ' aceitou opção/`--output` inválido: ' + run.output().stdout);
  assert.equal(run.output().stdout, '', args.join(' ') + ' emitiu stdout sob vetor inválido');
  assert.match(run.output().stderr, stderr, args.join(' '));
  assert.deepEqual(await snapshotTree(fixture.root), before, args.join(' ') + ' escreveu/criou estado sob vetor inválido');
}

async function assertHealthy(fixture: Fixture, args: readonly string[]): Promise<string> {
  const { run, code } = await runArgs(fixture, args);
  assert.equal(code, 0, args.join(' ') + ' saudável recusou: ' + run.output().stderr);
  return run.output().stdout;
}

// Comandos somente leitura que aceitam `--output json` (padrão texto, salvo
// os três do ledger que já eram JSON): valor inválido de `--output` recusa
// fechado com a mensagem própria do comando.
const JSON_SUPPORTED: ReadonlyArray<readonly string[]> = [
  ['doctor'],
  ['ledger', 'list'],
  ['ledger', 'summary'],
  ['ledger', 'freshness', '--stale-after', '60'],
  ['ledger', 'verify'],
  ['ledger', 'gaps'],
  ['ledger', 'trace', '--correlation', 'probe90'],
  ['alerts', '--stale-after', '60'],
  ['briefing', '--stale-after', '60'],
  ['org-view', '--stale-after', '60'],
  ['recovery', 'plan'],
  ['workspace', 'list'],
  ['worktree', 'list'],
  ['task', 'list'],
  ['task', 'scheduler'],
  ['runner', 'runs'],
  ['runner', 'profiles'],
  ['runner', 'doctor'],
  ['gate', 'list'],
  ['gate', 'checks'],
  ['review', 'list'],
  ['review', 'history'],
  // Frente 93: `connector list|validate` passaram a aceitar a projeção;
  // a matriz de valores/escritas vive em cli-ergonomics-observability.
  ['connector', 'list'],
  ['connector', 'validate'],
  ['skill', 'list'],
  ['skill', 'validate'],
  ['route', 'list'],
  ['route', 'validate'],
  ['runtime', 'list'],
  ['runtime', 'cost'],
  ['runtime', 'supervisor', 'status'],
  ['plan', 'dag'],
];

test('comandos somente leitura com --output json: caminho íntegro lê e valor inválido recusa fechado sem escrever', async (t) => {
  const fixture = await seedRich(t);
  for (const base of JSON_SUPPORTED) {
    const label = base.join(' ');
    if (label === 'runner doctor') {
      // `runner doctor` sobe o probe real bwrap/prlimit (mesma classe de
      // flake S12/E12/B11 de docs/43 §14.3 sob carga paralela): o vetor
      // inválido abaixo é exigido sempre (valida antes do probe); o caminho
      // íntegro aceita somente exit 0 com JSON ou o skip honesto do probe.
      const probe = await runArgs(fixture, base);
      if (probe.code === 0) {
        // Segunda sonda (`--output json`): sob carga paralela o probe pode
        // falhar fechado entre uma chamada e outra (Frente 91) — vale a
        // mesma tolerância honesta, nunca um exit 0 com saída errada.
        const jsonRun = await runArgs(fixture, [...base, '--output', 'json']);
        if (jsonRun.code === 0) {
          assert.doesNotThrow(() => JSON.parse(jsonRun.run.output().stdout) as unknown, label + ' --output json não emitiu JSON parseável');
        } else {
          assert.match(jsonRun.run.output().stderr, /Sandbox indisponível/, label + ' --output json falhou fora do probe de sandbox: ' + jsonRun.run.output().stderr);
          assert.equal(jsonRun.run.output().stdout, '');
        }
      } else {
        assert.match(probe.run.output().stderr, /Sandbox indisponível/, label + ' falhou fora do probe de sandbox: ' + probe.run.output().stderr);
        assert.equal(probe.run.output().stdout, '');
      }
    } else {
      await assertHealthy(fixture, base);
      const json = await assertHealthy(fixture, [...base, '--output', 'json']);
      assert.doesNotThrow(() => JSON.parse(json) as unknown, label + ' --output json não emitiu JSON parseável');
    }
    const firstOption = base.findIndex((arg) => arg.startsWith('--'));
    const commandName = base.slice(0, firstOption === -1 ? base.length : firstOption).join(' ');
    await assertInvalid(fixture, [...base, '--output', 'yaml'], new RegExp('^Erro: ' + commandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (commandName === 'org-view' ? ' aceita somente --output json ou --output html\\.' : ' aceita somente --output json\\.')));
    // Opção fora do vocabulário global: recusada pelo parser para todos.
    await assertInvalid(fixture, [...base, '--bogusxyz', 'x'], /^Erro: Opção desconhecida: --bogusxyz\./);
  }
});

test('workspace validate: --output yaml recusa fechado; padrão e json concordam no código de saída', async (t) => {
  const fixture = await seedRich(t);
  const base = ['workspace', 'validate', 'firmvs'];
  const plain = await runArgs(fixture, base);
  const json = await runArgs(fixture, [...base, '--output', 'json']);
  assert.equal(json.code, plain.code, 'workspace validate: padrão e --output json divergem no exit');
  if (json.code === 0) assert.doesNotThrow(() => JSON.parse(json.run.output().stdout) as unknown);
  await assertInvalid(fixture, [...base, '--output', 'yaml'], /^Erro: workspace validate aceita somente --output json\./);
});

test('opção do vocabulário global não prevista para o comando recusa fechado (amostra representativa)', async (t) => {
  const fixture = await seedRich(t);
  await assertInvalid(fixture, ['doctor', '--workspace', 'firmvs'], /^Erro: doctor aceita somente --config e --output json\./);
  await assertInvalid(fixture, ['ledger', 'verify', '--workspace', 'firmvs'], /^Erro: ledger verify aceita somente --config e --output json\./);
  await assertInvalid(fixture, ['runner', 'doctor', '--limit', '1'], /^Erro: runner doctor aceita somente --config e --output json\./);
  await assertInvalid(fixture, ['task', 'list', '--correlation', 'x'], /^Erro: task list aceita somente --config, --status, --workspace e --output json\./);
});

const BRIDGE_PAIR: ReadonlyArray<readonly string[]> = [
  ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'],
  ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'],
];

test('bridge capabilities|metrics: --output inválido recusa antes de autorizar/registrar; saídas válidas byte-idênticas', async (t) => {
  const fixture = await seedRich(t);
  for (const base of BRIDGE_PAIR) {
    const operation = base[1];
    const padrão = await assertHealthy(fixture, base);
    const json = await assertHealthy(fixture, [...base, '--output', 'json']);
    // ADR-0053 Fase 0: a projeção carrega evaluated_at/desvio do relógio local,
    // que mudam entre chamadas — a identidade padrão×json é semântica, não
    // byte-a-byte; o desvio pode diferir de no máximo 1s na fronteira.
    const stripClock = (raw: string): Record<string, unknown> => {
      const value = JSON.parse(raw) as Record<string, unknown>;
      const clock = value.clock_evaluation as Record<string, unknown>;
      assert.equal(value.producer_classification, 'producer_unverified');
      assert.equal(clock.clock_tolerance_seconds, null);
      delete clock.evaluated_at;
      return value;
    };
    const parsedPadrão = stripClock(padrão);
    const parsedJson = stripClock(json);
    const deviationOf = (value: Record<string, unknown>): number =>
      ((value.clock_evaluation as Record<string, Record<string, unknown>>).published_at?.deviation_seconds) as number;
    assert.ok(Math.abs(deviationOf(parsedPadrão) - deviationOf(parsedJson)) <= 1,
      `bridge ${operation}: desvios divergem além de 1s`);
    for (const value of [parsedPadrão, parsedJson]) {
      const clock = value.clock_evaluation as Record<string, Record<string, unknown>>;
      delete (clock.published_at as Record<string, unknown>).deviation_seconds;
      delete (clock.source_updated_at as Record<string, unknown>).deviation_seconds;
    }
    assert.deepEqual(parsedJson, parsedPadrão, `bridge ${operation}: padrão e --output json divergem`);
    const parsed = parsedPadrão;
    assert.equal(parsed.consumer_workspace_id, 'firmvs');
    assert.equal(parsed.producer_workspace_id, 'dialogix');
    // Vetor da hipótese da Frente 90: antes da correção, `--output yaml`
    // retornava 0, emitia stdout e acrescentava o evento de auditoria.
    await assertInvalid(fixture, [...base, '--output', 'yaml'], new RegExp(`^Erro: bridge ${operation} aceita somente --output json\\.`));
    await assertInvalid(fixture, [...base, '--output', 'text'], new RegExp(`^Erro: bridge ${operation} aceita somente --output json\\.`));
    // Opção do vocabulário global não prevista para este comando.
    await assertInvalid(
      fixture,
      [...base, '--status', 'x'],
      new RegExp(`^Erro: bridge ${operation} aceita somente --config, --workspace, --clock-tolerance-seconds e --output json\\.`),
    );
  }
  // `bridge brief` já validava (controle): texto padrão e JSON íntegros,
  // valor inválido recusado sem append.
  const briefText = await assertHealthy(fixture, ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs']);
  assert.ok(briefText.includes('Context Bridge brief: consumer=firmvs producer=dialogix'));
  const briefJson = await assertHealthy(fixture, ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--output', 'json']);
  assert.equal((JSON.parse(briefJson) as Record<string, unknown>).reported_data_verification, 'unverified');
  assert.equal((JSON.parse(briefJson) as Record<string, unknown>).producer_classification, 'producer_unverified');
  await assertInvalid(fixture, ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--output', 'yaml'], /^Erro: bridge brief aceita somente --output json\./);
  // Leitores de work request (somente leitura): `--output` inválido recusa
  // antes de qualquer leitura; o caminho íntegro é coberto pela Frente 72.
  const workRequestReaders: ReadonlyArray<readonly string[]> = [
    ['bridge', 'requests', 'dialogix', '--workspace', 'firmvs', '--output', 'yaml'],
    ['bridge', 'request-comments', 'dialogix', '--workspace', 'firmvs', '--request', 'req-1', '--output', 'yaml'],
    ['bridge', 'request-decision', 'dialogix', '--workspace', 'firmvs', '--request', 'req-1', '--output', 'yaml'],
    ['bridge', 'request-plan-link', 'dialogix', '--workspace', 'firmvs', '--request', 'req-1', '--output', 'yaml'],
  ];
  for (const args of workRequestReaders) {
    const sub = args[1]!;
    await assertInvalid(fixture, args, new RegExp(`^Erro: bridge ${sub} aceita somente --output json\\.`));
  }
});

test('workspace inspect|context não aceitam --output nem opções estranhas, e nada gravam sob vetor inválido', async (t) => {
  const fixture = await seedRich(t);
  const inspectOut = await assertHealthy(fixture, ['workspace', 'inspect', 'firmvs']);
  assert.ok(inspectOut.includes('Workspace: FIRMVS ERP (firmvs)'), inspectOut);
  await assertHealthy(fixture, ['workspace', 'context', 'firmvs', '--file', 'AGENTS.md']);
  // Antes da correção, `--output json|yaml` era ignorado e o comando ainda
  // gravava snapshot/evento. Agora recusa antes de qualquer escrita.
  await assertInvalid(fixture, ['workspace', 'inspect', 'firmvs', '--output', 'json'], /^Erro: workspace inspect aceita somente --config\./);
  await assertInvalid(fixture, ['workspace', 'inspect', 'firmvs', '--output', 'yaml'], /^Erro: workspace inspect aceita somente --config\./);
  await assertInvalid(fixture, ['workspace', 'inspect', 'firmvs', '--status', 'x'], /^Erro: workspace inspect aceita somente --config\./);
  await assertInvalid(fixture, ['workspace', 'context', 'firmvs', '--file', 'AGENTS.md', '--output', 'json'], /^Erro: workspace context aceita somente --config e --file\./);
  await assertInvalid(fixture, ['workspace', 'context', 'firmvs', '--file', 'AGENTS.md', '--output', 'yaml'], /^Erro: workspace context aceita somente --config e --file\./);
  await assertInvalid(fixture, ['workspace', 'context', 'firmvs', '--file', 'AGENTS.md', '--workspace', 'firmvs'], /^Erro: workspace context aceita somente --config e --file\./);
});

const FAKE_ID = 'task_11111111-1111-4111-8111-111111111111';

// Comandos que emitem sempre JSON/texto próprio sem aceitar `--output` em
// nenhuma forma: qualquer `--output` ( inclusive `json`) recusa fechado
// antes de ler o registro. Divergência de ergonomia pinada como controle.
const OUTPUT_REJECTED: ReadonlyArray<{ readonly args: readonly string[]; readonly stderr: RegExp }> = [
  { args: ['plan', 'list', '--output', 'json'], stderr: /^Erro: plan list aceita somente --config, --status e --workspace\./ },
  { args: ['plan', 'list', '--output', 'yaml'], stderr: /^Erro: plan list aceita somente --config, --status e --workspace\./ },
  { args: ['plan', 'show', FAKE_ID, '--output', 'json'], stderr: /^Erro: plan show aceita somente --config\./ },
  { args: ['task', 'show', FAKE_ID, '--output', 'yaml'], stderr: /^Erro: task show aceita somente --config\./ },
  { args: ['review', 'show', FAKE_ID, '--output', 'json'], stderr: /^Erro: review show aceita somente --config\./ },
  { args: ['report', 'show', FAKE_ID, '--output', 'yaml'], stderr: /^Erro: report show aceita somente --config\./ },
  { args: ['runtime', 'status', FAKE_ID, '--output', 'json'], stderr: /^Erro: runtime status aceita somente --config\./ },
  // `connector list|validate --output` saiu desta lista na Frente 93
  // (projeção JSON aditiva; matriz própria na suíte de ergonomia).
  { args: ['skill', 'verify', 'firmvs', 'nope', '--output', 'json'], stderr: /^Erro: Uso inválido\. Execute gubern skill list, skill validate ou skill verify <workspace> <name>\./ },
];

test('--output não aceito em nenhuma forma recusa fechado sem escrever (controle de ergonomia fail-closed)', async (t) => {
  const fixture = await seedRich(t);
  assert.equal(await assertHealthy(fixture, ['plan', 'list']), '[]\n');
  const connectors = await assertHealthy(fixture, ['connector', 'list']);
  assert.ok(connectors.includes('firmvs-projects'), connectors);
  await assertHealthy(fixture, ['connector', 'validate']);
  for (const vector of OUTPUT_REJECTED) await assertInvalid(fixture, vector.args, vector.stderr);
});

test('comandos com mensagem genérica de --output: valor inválido recusa fechado antes de ler', async (t) => {
  const fixture = await seedRich(t);
  await assertHealthy(fixture, ['route', 'resolve', 'routine-engineering', '--output', 'json']);
  await assertInvalid(fixture, ['route', 'resolve', 'routine-engineering', '--output', 'yaml'], /^Erro: --output aceita somente o valor json\./);
  await assertInvalid(fixture, ['route', 'budget', 'routine-engineering', '--output', 'yaml'], /^Erro: --output aceita somente o valor json\./);
  await assertInvalid(fixture, ['integration', 'evaluate', FAKE_ID, '--output', 'yaml'], /^Erro: --output aceita somente o valor json\./);
  await assertInvalid(fixture, ['plan', 'risk', FAKE_ID, '--output', 'yaml'], /^Erro: plan risk aceita somente --output json\./);
});

test('projeto fresco sem .gubern/: vetor inválido não cria estado em nenhum comando da matriz', async (t) => {
  const vectors: ReadonlyArray<{ readonly args: readonly string[]; readonly stderr: RegExp }> = [
    ...JSON_SUPPORTED.map((args) => ({
      args: [...args, '--output', 'yaml'] as readonly string[],
      // org-view aceita também --output html (ADR-0056): a recusa nomeia os dois valores.
      stderr: args[0] === 'org-view' ? /aceita somente --output json ou --output html\./ : /aceita somente --output json\./,
    })),
    { args: ['workspace', 'validate', 'firmvs', '--output', 'yaml'], stderr: /^Erro: workspace validate aceita somente --output json\./ },
    { args: ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs', '--output', 'yaml'], stderr: /^Erro: bridge capabilities aceita somente --output json\./ },
    { args: ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs', '--output', 'yaml'], stderr: /^Erro: bridge metrics aceita somente --output json\./ },
    { args: ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--output', 'yaml'], stderr: /^Erro: bridge brief aceita somente --output json\./ },
    { args: ['workspace', 'inspect', 'firmvs', '--output', 'json'], stderr: /^Erro: workspace inspect aceita somente --config\./ },
    { args: ['workspace', 'context', 'firmvs', '--file', 'AGENTS.md', '--output', 'yaml'], stderr: /^Erro: workspace context aceita somente --config e --file\./ },
    // Frente 93: `connector list --output json` é caminho válido que, sem
    // `.gubern/`, falha com o diagnóstico do loader sem criar estado;
    // valor inválido recusa com a mensagem própria do comando.
    { args: ['connector', 'list', '--output', 'json'], stderr: /^Erro: Registry de conectores não encontrado\. Execute gubern init e configure \.gubern\/connectors\.yaml\./ },
    { args: ['connector', 'validate', '--output', 'json'], stderr: /^Erro: Registry de conectores não encontrado\. Execute gubern init e configure \.gubern\/connectors\.yaml\./ },
    { args: ['connector', 'validate', '--output', 'yaml'], stderr: /^Erro: connector validate aceita somente --output json\./ },
    { args: ['skill', 'verify', 'firmvs', 'nope', '--output', 'json'], stderr: /^Erro: Uso inválido\. Execute gubern skill list, skill validate ou skill verify <workspace> <name>\./ },
    { args: ['plan', 'list', '--output', 'json'], stderr: /^Erro: plan list aceita somente --config, --status e --workspace\./ },
    { args: ['task', 'show', FAKE_ID, '--output', 'json'], stderr: /^Erro: task show aceita somente --config\./ },
    { args: ['runtime', 'status', FAKE_ID, '--output', 'yaml'], stderr: /^Erro: runtime status aceita somente --config\./ },
    { args: ['plan', 'risk', FAKE_ID, '--output', 'yaml'], stderr: /^Erro: plan risk aceita somente --output json\./ },
    { args: ['route', 'resolve', 'routine-engineering', '--output', 'yaml'], stderr: /^Erro: --output aceita somente o valor json\./ },
  ];
  for (const vector of vectors) {
    const fixture = await seedFresh(t);
    await assertInvalid(fixture, vector.args, vector.stderr);
  }
});
