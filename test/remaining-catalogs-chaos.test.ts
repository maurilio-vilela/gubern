import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';

// Offline chaos/recovery suite over the three remaining local YAML catalogs
// with their own loaders (GUB-017, Frente 88): `.gubern/connectors.yaml`
// (`loadConnectorRegistry`), `.gubern/bridge-access.yaml`
// (`loadContextBridgeAccess`) and `config/model-routing.yaml`
// (`loadModelRoutingConfig`). Confirmed inventory: all three loaders already
// share the strict state-reader infrastructure (regular file, `nlink=1`,
// O_NOFOLLOW open rechecked on the handle, size ceiling, `uniqueKeys`) —
// hypothesis (a) of the handoff refuted. File MODE is a contract only for
// the two state-root files, written 0600 by `init` and required 0600 by
// their loaders; `config/model-routing.yaml` is the shipped versioned file
// (0644) and its loader imposes no mode rule, pinned as a healthy control.
// Confirmed read-only readers exercised here: `connector list|validate`
// (text only; the command calls `ensureStateInsideProject` first, which
// only `mkdir`s the state dir — a no-op over the seeded state),
// `bridge capabilities|metrics|brief` (JSON, brief also text; on success
// they append a ledger audit event by design, on denial/corruption they
// fail before any append), and `route list|validate|resolve` (text and
// `--output json`). Work-request bridge readers keep the Frente 72
// coverage over their persisted records and share this loader.
// The producer workspace (dialogix) is seeded with its published
// capabilities/metrics artifacts, so the healthy bridge readers complete.
//
// Fail-opens found by inventory and fixed in this front, each pinned below:
// - connectors: the parser ignored extra TOP-LEVEL keys (only the item
//   field set was closed); the top level is now exactly
//   `{version, connectors}`, like the other two catalogs.
// - model-routing: a candidate reference carrying embedded credentials in
//   URL-userinfo shape (`https://user:pass@host/...`, or the bare
//   `user:pass@host/...` form) passed `safeReference`; the credential
//   pattern now also rejects a `segment:segment@` userinfo segment, the
//   same shape the connector `display_name` label already rejects.
// Honest residues pinned as controls instead of false rejections: the
// bridge-access parser is shape-only (a well-formed grant for a ghost
// workspace pair loads, but every CLI reader resolves both workspaces in
// the registry and authorizes the exact pair, so a ghost grant confers
// nothing — and conversely breaks nothing when added alongside real
// grants); an empty connector action list and `connectors: []` are the
// shipped descriptive shape; the same connector id in two workspaces is
// scoped by workspace by design; empty routing candidates are the shipped
// shape and `route resolve` degrades explicitly (`unresolved`, printed
// resolution plus non-zero exit) instead of forging a resolution; a
// coherently re-forged catalog in the exact accepted form is operator
// configuration, indistinguishable for a local reader.
// Chaos runs only over copies in a test temp directory, never over a real
// `.gubern/` or the repository `config/`; no git, sandbox, supervisor
// process, provider or network is used. Write paths that (re)write these
// catalogs (`init`, route reserve/release/consume, bridge request flows)
// are intentionally NOT exercised over tampered state.

const SENTINEL = 'CHAOS88SENTINEL';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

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

const HEALTHY_BRIDGE = [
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

interface ChaosFixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly registryPath: string;
  readonly connectorsPath: string;
  readonly bridgePath: string;
  readonly routingPath: string;
  readonly configDir: string;
}

interface Family {
  readonly file: string;
  readonly pathOf: (fixture: ChaosFixture) => string;
  readonly healthy: string;
  readonly mode: number;
  readonly maxBytes: number;
  readonly readers: readonly (readonly string[])[];
}

const CONNECTORS_FAMILY: Family = {
  file: '.gubern/connectors.yaml',
  pathOf: (fixture) => fixture.connectorsPath,
  healthy: HEALTHY_CONNECTORS,
  mode: 0o600,
  maxBytes: 256 * 1024,
  readers: [['connector', 'list'], ['connector', 'validate']],
};
const BRIDGE_FAMILY: Family = {
  file: '.gubern/bridge-access.yaml',
  pathOf: (fixture) => fixture.bridgePath,
  healthy: HEALTHY_BRIDGE,
  mode: 0o600,
  maxBytes: 256 * 1024,
  readers: [
    ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'],
    ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'],
    ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs'],
    ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--output', 'json'],
  ],
};
const ROUTING_FAMILY: Family = {
  file: 'config/model-routing.yaml',
  pathOf: (fixture) => fixture.routingPath,
  healthy: HEALTHY_ROUTING,
  mode: 0o644,
  maxBytes: 128 * 1024,
  readers: [
    ['route', 'list'],
    ['route', 'list', '--output', 'json'],
    ['route', 'validate'],
    ['route', 'validate', '--output', 'json'],
    ['route', 'resolve', 'routine-engineering'],
    ['route', 'resolve', 'routine-engineering', '--output', 'json'],
  ],
};
const FAMILIES: readonly Family[] = [CONNECTORS_FAMILY, BRIDGE_FAMILY, ROUTING_FAMILY];

// C9-22: one shared fixture for the whole file instead of a fresh seed per
// vector. Top-level tests in this file run sequentially and every vector
// restores the bytes it corrupted (assertClosed + the controls), so the
// healthy pass that opens each vector re-proves the previous restore; the
// file-level after() hook removes the tree once at the end.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  const fixture = await sharedSeed?.catch(() => undefined);
  if (fixture) await rm(fixture.root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= seed();
  return sharedSeed;
}

async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-remaining-catalogs-chaos-'));
  const configDir = join(root, 'config');
  const stateDir = join(root, '.gubern');
  const producerBridgeDir = join(root, 'dialogix', '.gubern', 'bridge');
  await mkdir(configDir);
  await mkdir(join(root, 'firmvs'));
  await mkdir(producerBridgeDir, { recursive: true, mode: 0o700 });
  await mkdir(stateDir, { mode: 0o700 });
  const registryPath = join(configDir, 'workspaces.yaml');
  const connectorsPath = join(stateDir, 'connectors.yaml');
  const bridgePath = join(stateDir, 'bridge-access.yaml');
  const routingPath = join(configDir, 'model-routing.yaml');
  await writeFile(join(root, 'gubern.yaml'), HEALTHY_CONFIG, { mode: 0o644 });
  await writeFile(registryPath, HEALTHY_REGISTRY, { mode: 0o644 });
  await writeFile(routingPath, HEALTHY_ROUTING, { mode: 0o644 });
  await writeFile(connectorsPath, HEALTHY_CONNECTORS, { mode: 0o600 });
  await writeFile(bridgePath, HEALTHY_BRIDGE, { mode: 0o600 });
  await writeFile(join(producerBridgeDir, 'capabilities.json'), JSON.stringify({
    version: 1, workspace_id: 'dialogix', published_at: '2026-12-13T12:00:00.000Z',
    source_system: 'dialogix-project', source_updated_at: '2026-12-13T11:55:00.000Z',
    classification: 'public', capabilities: ['ticketing'],
  }), { mode: 0o600 });
  await writeFile(join(producerBridgeDir, 'metrics.json'), JSON.stringify({
    version: 1, workspace_id: 'dialogix', published_at: '2026-12-13T12:00:00.000Z',
    source_system: 'dialogix-project', source_updated_at: '2026-12-13T11:55:00.000Z',
    classification: 'public',
    metrics: [
      { id: 'open-issues', value: 12, unit: 'count', status: 'observed' },
      { id: 'readiness', value: null, status: 'unavailable' },
    ],
  }), { mode: 0o600 });
  await chmod(connectorsPath, 0o600);
  await chmod(bridgePath, 0o600);
  await chmod(join(root, 'gubern.yaml'), 0o644);
  await chmod(registryPath, 0o644);
  await chmod(routingPath, 0o644);
  return {
    root,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') },
    registryPath,
    connectorsPath,
    bridgePath,
    routingPath,
    configDir,
  };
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

async function runArgs(fixture: ChaosFixture, args: readonly string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli([...args], run.io);
  return { run, code };
}

async function assertHealthy(fixture: ChaosFixture, family: Family): Promise<void> {
  // C9-22: single pass over the readers (C9-20 technique) — the content
  // markers below are read from the very outputs this loop already fetched,
  // instead of re-running the same reader a second time.
  const outputs = new Map<string, string>();
  for (const args of family.readers) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, args.join(' ') + ' saudável recusou: ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
    outputs.set(args.join(' '), run.output().stdout);
  }
  const outputOf = (args: readonly string[]): string => outputs.get(args.join(' '))!;
  if (family === CONNECTORS_FAMILY) {
    assert.ok(outputOf(['connector', 'list']).includes('firmvs-projects'), outputOf(['connector', 'list']));
    assert.ok(outputOf(['connector', 'validate']).includes('válido: 1'), outputOf(['connector', 'validate']));
  } else if (family === BRIDGE_FAMILY) {
    const capabilities = outputOf(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs']);
    assert.ok(capabilities.includes('"ticketing"'), capabilities);
    const metrics = outputOf(['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs']);
    assert.ok(metrics.includes('open-issues'), metrics);
    const brief = outputOf(['bridge', 'brief', 'dialogix', '--workspace', 'firmvs']);
    assert.ok(brief.includes('Context Bridge brief: consumer=firmvs producer=dialogix'), brief);
  } else {
    assert.ok(outputOf(['route', 'list']).includes('routine-engineering'), outputOf(['route', 'list']));
    assert.ok(outputOf(['route', 'validate', '--output', 'json']).includes('"profiles": 5'), outputOf(['route', 'validate', '--output', 'json']));
    const resolve = outputOf(['route', 'resolve', 'routine-engineering', '--output', 'json']);
    assert.ok(resolve.includes('provider/model-id@version'), resolve);
    assert.ok(resolve.includes('resolved_unverified'), resolve);
  }
}

type Corrupt = (fixture: ChaosFixture, family: Family) => Promise<() => Promise<void>>;

async function assertClosed(
  fixture: ChaosFixture,
  family: Family,
  corrupt: Corrupt,
): Promise<void> {
  await assertHealthy(fixture, family);
  const restore = await corrupt(fixture, family);
  const corrupted = await snapshotTree(fixture.root);
  for (const args of family.readers) {
    const { run, code } = await runArgs(fixture, args);
    assert.notEqual(code, 0, family.file + ' aceitou estado adulterado (' + args.join(' ') + '): ' + run.output().stdout);
    assert.equal(run.output().stdout, '', family.file + ' emitiu stdout sob adulteração: ' + run.output().stdout);
    assert.equal(run.output().stderr.includes(SENTINEL), false, family.file + ' vazou sentinela no stderr');
  }
  assert.deepEqual(await snapshotTree(fixture.root), corrupted);
  await restore();
  await assertHealthy(fixture, family);
}

function mutated(family: Family, from: string, to: string): string {
  assert.ok(family.healthy.includes(from), 'mutação-base ausente em ' + family.file + ': ' + JSON.stringify(from));
  return family.healthy.replace(from, to);
}

function writeContent(content: string): Corrupt {
  return async (fixture, family) => {
    const path = family.pathOf(fixture);
    const backup = await readFile(path, 'utf8');
    await writeFile(path, content, { mode: family.mode });
    await chmod(path, family.mode);
    return async () => { await writeFile(path, backup, { mode: family.mode }); await chmod(path, family.mode); };
  };
}

function writeAt(pathOf: (fixture: ChaosFixture) => string, content: string, mode: number): Corrupt {
  return async (fixture) => {
    const path = pathOf(fixture);
    const backup = await readFile(path, 'utf8');
    await writeFile(path, content, { mode });
    await chmod(path, mode);
    return async () => { await writeFile(path, backup, { mode }); await chmod(path, mode); };
  };
}

function mutateHealthy(family: Family, from: string, to: string): Corrupt {
  return writeContent(mutated(family, from, to));
}

// ---- structural vectors (shared shape per family) ----

function structuralCorrupts(): ReadonlyArray<readonly [string, Corrupt]> {
  return [
    ['symlink para arquivo saudável fora do caminho', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      const outside = join(fixture.root, 'outside-' + family.file.replace(/[^a-z0-9]+/gi, '-'));
      await writeFile(outside, backup, { mode: family.mode });
      await chmod(outside, family.mode);
      await rm(path);
      await symlink(outside, path);
      return async () => { await rm(path); await writeFile(path, backup, { mode: family.mode }); await chmod(path, family.mode); };
    }],
    ['hardlink dentro do projeto', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const extra = path + '.chaos-link';
      await link(path, extra);
      return async () => { await rm(extra, { force: true }); };
    }],
    ['arquivo acima do teto de tamanho do loader', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      const oversized = backup + '# ' + 'x'.repeat(family.maxBytes) + '\n';
      assert.ok(Buffer.byteLength(oversized) > family.maxBytes);
      await writeFile(path, oversized, { mode: family.mode });
      await chmod(path, family.mode);
      return async () => { await writeFile(path, backup, { mode: family.mode }); await chmod(path, family.mode); };
    }],
    ['diretório no lugar do arquivo', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      await rm(path);
      await mkdir(path, { mode: 0o700 });
      return async () => { await rm(path, { recursive: true }); await writeFile(path, backup, { mode: family.mode }); await chmod(path, family.mode); };
    }],
    ['arquivo ausente', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      await rm(path);
      return async () => { await writeFile(path, backup, { mode: family.mode }); await chmod(path, family.mode); };
    }],
  ];
}

for (const family of FAMILIES) {
  for (const [label, corrupt] of structuralCorrupts()) {
    test('remaining catalogs chaos ' + family.file + ': ' + label + ' fecha a leitura', async (t) => {
      const fixture = await sharedFixture();
      await assertClosed(fixture, family, corrupt);
    });
  }
}

// State-root catalogs are written 0600 by init and their loaders require it.
for (const family of [CONNECTORS_FAMILY, BRIDGE_FAMILY]) {
  test('remaining catalogs chaos ' + family.file + ': permissões 0644 fecham a leitura', async (t) => {
    const fixture = await sharedFixture();
    await assertClosed(fixture, family, async (fix, fam) => {
      const path = fam.pathOf(fix);
      await chmod(path, 0o644);
      return async () => { await chmod(path, fam.mode); };
    });
  });
}

test('remaining catalogs chaos config/model-routing.yaml: diretório config como symlink fecha a leitura', async (t) => {
  const fixture = await sharedFixture();
  await assertClosed(fixture, ROUTING_FAMILY, async (fix) => {
    const realDir = join(fix.root, 'config-real88');
    await rename(fix.configDir, realDir);
    await symlink(realDir, fix.configDir);
    return async () => { await rm(fix.configDir); await rename(realDir, fix.configDir); };
  });
});

// ---- .gubern/connectors.yaml content vectors ----

const connectorVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do item', writeContent(HEALTHY_CONNECTORS.slice(0, 90))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['documento escalar', writeContent(SENTINEL + '\n')],
  ['version divergente', mutateHealthy(CONNECTORS_FAMILY, 'version: 1', 'version: 2')],
  ['version como string', mutateHealthy(CONNECTORS_FAMILY, 'version: 1', 'version: "1"')],
  ['version ausente', mutateHealthy(CONNECTORS_FAMILY, 'version: 1\n', '')],
  ['chave top-level extra com sentinela', mutateHealthy(CONNECTORS_FAMILY, 'version: 1\n', 'version: 1\nchaos88_extra_top: ' + SENTINEL + '\n')],
  ['chave top-level variante de caixa', mutateHealthy(CONNECTORS_FAMILY, 'version: 1\n', 'version: 1\nVersion: 1\n')],
  ['connectors não é lista', writeContent('version: 1\nconnectors:\n  id: firmvs-projects\n')],
  ['connectors removido', mutateHealthy(CONNECTORS_FAMILY, 'connectors:\n', '')],
  ['item não é objeto', writeContent('version: 1\nconnectors:\n  - ' + SENTINEL + '\n')],
  ['campo status removido', mutateHealthy(CONNECTORS_FAMILY, '    status: proposed\n', '')],
  ['campo extra no item com sentinela', mutateHealthy(CONNECTORS_FAMILY, '    status: proposed\n', '    status: proposed\n    token: ' + SENTINEL + '\n')],
  ['id duplicado no mesmo workspace', writeContent(HEALTHY_CONNECTORS +
    '  - id: firmvs-projects\n    workspace_id: firmvs\n    system_id: firmvs\n    display_name: Cópia\n    interface: api\n    authority_domain: product_workspace\n    data_classification: public\n    risk_level: L0\n    declared_read_actions: []\n    declared_write_actions: []\n    requires_human_approval: false\n    status: deprecated\n')],
  ['id com maiúsculas e sentinela', mutateHealthy(CONNECTORS_FAMILY, 'id: firmvs-projects', 'id: ' + SENTINEL)],
  ['id com underscore', mutateHealthy(CONNECTORS_FAMILY, 'id: firmvs-projects', 'id: firmvs_projects')],
  ['workspace_id inexistente no registry (referência cruzada)', mutateHealthy(CONNECTORS_FAMILY, 'workspace_id: firmvs', 'workspace_id: ghost-ws88')],
  ['workspace_id com underscore', mutateHealthy(CONNECTORS_FAMILY, 'workspace_id: firmvs', 'workspace_id: firm_vs')],
  ['authority_domain diverge do workspace no registry', mutateHealthy(CONNECTORS_FAMILY, 'authority_domain: product_workspace', 'authority_domain: gubern_owner')],
  ['authority_domain inválido', mutateHealthy(CONNECTORS_FAMILY, 'authority_domain: product_workspace', 'authority_domain: master')],
  ['interface inválida', mutateHealthy(CONNECTORS_FAMILY, 'interface: mcp', 'interface: rpc')],
  ['data_classification inválida', mutateHealthy(CONNECTORS_FAMILY, 'data_classification: internal', 'data_classification: secret')],
  ['risk_level inválido', mutateHealthy(CONNECTORS_FAMILY, 'risk_level: L1', 'risk_level: L9')],
  ['status inválido', mutateHealthy(CONNECTORS_FAMILY, 'status: proposed', 'status: active')],
  ['requires_human_approval como string', mutateHealthy(CONNECTORS_FAMILY, 'requires_human_approval: true', 'requires_human_approval: "true"')],
  ['ação de leitura repetida como escrita', mutateHealthy(CONNECTORS_FAMILY, 'declared_write_actions: [project.work_request.create]', 'declared_write_actions: [projects.list]')],
  ['ação duplicada na lista de leitura', mutateHealthy(CONNECTORS_FAMILY, 'declared_read_actions: [projects.list]', 'declared_read_actions: [projects.list, projects.list]')],
  ['ação com maiúsculas', mutateHealthy(CONNECTORS_FAMILY, 'declared_read_actions: [projects.list]', 'declared_read_actions: [Projects.List]')],
  ['declared_read_actions como string', mutateHealthy(CONNECTORS_FAMILY, 'declared_read_actions: [projects.list]', 'declared_read_actions: projects.list')],
  ['display_name com credencial embutida', mutateHealthy(CONNECTORS_FAMILY, 'display_name: FIRMVS project metadata', 'display_name: token=' + SENTINEL)],
  ['display_name com espaços nas bordas', mutateHealthy(CONNECTORS_FAMILY, 'display_name: FIRMVS project metadata', 'display_name: " FIRMVS project metadata "')],
  ['chave YAML duplicada no item', mutateHealthy(CONNECTORS_FAMILY, '  - id: firmvs-projects\n', '  - id: firmvs-projects\n    id: ' + SENTINEL + '\n')],
  ['chave YAML duplicada top-level', mutateHealthy(CONNECTORS_FAMILY, 'version: 1\n', 'version: 1\nversion: 2\n')],
  ['indentação com tab', mutateHealthy(CONNECTORS_FAMILY, '  - id: firmvs-projects', '\t- id: firmvs-projects')],
];

// The connector references a workspace the registry now disables: the CLI
// cross-check (enabled + authority_domain) must close both readers.
test('remaining catalogs chaos .gubern/connectors.yaml: workspace de referência desabilitado no registry fecha a leitura', async (t) => {
  const fixture = await sharedFixture();
  const at = HEALTHY_REGISTRY.indexOf('enabled: true');
  assert.ok(at > 0);
  const disabled = HEALTHY_REGISTRY.slice(0, at) + 'enabled: false' + HEALTHY_REGISTRY.slice(at + 'enabled: true'.length);
  await assertClosed(fixture, CONNECTORS_FAMILY, writeAt((fix) => fix.registryPath, disabled, 0o644));
});

for (const [label, corrupt] of connectorVectors) {
  test('remaining catalogs chaos .gubern/connectors.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await sharedFixture();
    await assertClosed(fixture, CONNECTORS_FAMILY, corrupt);
  });
}

// ---- .gubern/bridge-access.yaml content vectors ----

const BRIDGE_INVERTED = HEALTHY_BRIDGE
  .split('consumer_workspace_id: firmvs').join('consumer_workspace_id: dialogix')
  .split('producer_workspace_id: dialogix').join('producer_workspace_id: firmvs');
const BRIDGE_REVOKED = HEALTHY_BRIDGE.split('status: approved').join('status: revoked');
const BRIDGE_WRONG_PERMISSION = HEALTHY_BRIDGE
  .replace('permission: project.capabilities.read', 'permission: project.work_request.create')
  .replace('permission: project.metrics.read', 'permission: project.work_request.read');
const BRIDGE_GHOST_ONLY = [
  'version: 1',
  'grants:',
  '  - consumer_workspace_id: ghost-ws88',
  '    producer_workspace_id: dialogix',
  '    permission: project.capabilities.read',
  '    status: approved',
  '  - consumer_workspace_id: ghost-ws88',
  '    producer_workspace_id: dialogix',
  '    permission: project.metrics.read',
  '    status: approved',
  '',
].join('\n');

const bridgeVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do grant', writeContent(HEALTHY_BRIDGE.slice(0, 80))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['documento escalar', writeContent(SENTINEL + '\n')],
  ['version divergente', mutateHealthy(BRIDGE_FAMILY, 'version: 1', 'version: 2')],
  ['version como string', mutateHealthy(BRIDGE_FAMILY, 'version: 1', 'version: "1"')],
  ['version ausente', mutateHealthy(BRIDGE_FAMILY, 'version: 1\n', '')],
  ['chave top-level extra com sentinela', mutateHealthy(BRIDGE_FAMILY, 'version: 1\n', 'version: 1\nchaos88_extra_top: ' + SENTINEL + '\n')],
  ['grants não é lista', writeContent('version: 1\ngrants:\n  consumer_workspace_id: firmvs\n')],
  ['grants removido', mutateHealthy(BRIDGE_FAMILY, 'grants:\n', '')],
  ['grants vazio nega por ausência de autorização', writeContent('version: 1\ngrants: []\n')],
  ['item não é objeto', writeContent('version: 1\ngrants:\n  - ' + SENTINEL + '\n')],
  ['campo status removido', mutateHealthy(BRIDGE_FAMILY, '    status: approved\n', '')],
  ['campo extra no item com sentinela', mutateHealthy(BRIDGE_FAMILY, '    status: approved\n', '    status: approved\n    chaos88_extra_field: ' + SENTINEL + '\n')],
  ['grant duplicado exato', writeContent(HEALTHY_BRIDGE +
    '  - consumer_workspace_id: firmvs\n    producer_workspace_id: dialogix\n    permission: project.capabilities.read\n    status: approved\n')],
  ['consumer igual ao producer', mutateHealthy(BRIDGE_FAMILY, 'producer_workspace_id: dialogix', 'producer_workspace_id: firmvs')],
  ['permission desconhecida', mutateHealthy(BRIDGE_FAMILY, 'permission: project.capabilities.read', 'permission: project.admin.read')],
  ['permission trocada por work_request não autoriza as leituras', writeContent(BRIDGE_WRONG_PERMISSION)],
  ['status inválido', mutateHealthy(BRIDGE_FAMILY, 'status: approved', 'status: pending')],
  ['status revoked nega', writeContent(BRIDGE_REVOKED)],
  ['grant invertido nega o par real', writeContent(BRIDGE_INVERTED)],
  ['grant somente para par fantasma não autoriza o par real', writeContent(BRIDGE_GHOST_ONLY)],
  ['consumer com maiúsculas e sentinela', mutateHealthy(BRIDGE_FAMILY, 'consumer_workspace_id: firmvs', 'consumer_workspace_id: ' + SENTINEL)],
  ['producer com underscore', mutateHealthy(BRIDGE_FAMILY, 'producer_workspace_id: dialogix', 'producer_workspace_id: dialogix_x')],
  ['chave YAML duplicada no item', mutateHealthy(BRIDGE_FAMILY, '  - consumer_workspace_id: firmvs\n', '  - consumer_workspace_id: firmvs\n    consumer_workspace_id: ' + SENTINEL + '\n')],
  ['chave YAML duplicada top-level', mutateHealthy(BRIDGE_FAMILY, 'version: 1\n', 'version: 1\nversion: 2\n')],
  ['indentação com tab', mutateHealthy(BRIDGE_FAMILY, '  - consumer_workspace_id: firmvs', '\t- consumer_workspace_id: firmvs')],
];

// The producer workspace is disabled in the registry: even with an exact
// approved grant, every bridge reader resolves workspaces first and denies.
test('remaining catalogs chaos .gubern/bridge-access.yaml: producer desabilitado no registry fecha a leitura', async (t) => {
  const fixture = await sharedFixture();
  const at = HEALTHY_REGISTRY.lastIndexOf('enabled: true');
  assert.ok(at > 0);
  const disabled = HEALTHY_REGISTRY.slice(0, at) + 'enabled: false' + HEALTHY_REGISTRY.slice(at + 'enabled: true'.length);
  await assertClosed(fixture, BRIDGE_FAMILY, writeAt((fix) => fix.registryPath, disabled, 0o644));
});

for (const [label, corrupt] of bridgeVectors) {
  test('remaining catalogs chaos .gubern/bridge-access.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await sharedFixture();
    await assertClosed(fixture, BRIDGE_FAMILY, corrupt);
  });
}

// ---- config/model-routing.yaml content vectors ----

const ROUTINE_BLOCK = '  routine-engineering:\n    capability: coding_and_tool_use\n    candidates: [provider/model-id@version]\n';
const routingVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio das rotas', writeContent(HEALTHY_ROUTING.slice(0, 140))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['documento escalar', writeContent(SENTINEL + '\n')],
  ['version divergente', mutateHealthy(ROUTING_FAMILY, 'version: 1', 'version: 2')],
  ['version como string', mutateHealthy(ROUTING_FAMILY, 'version: 1', 'version: "1"')],
  ['version ausente', mutateHealthy(ROUTING_FAMILY, 'version: 1\n', '')],
  ['chave top-level extra com sentinela', mutateHealthy(ROUTING_FAMILY, 'version: 1\n', 'version: 1\nchaos88_extra_top: ' + SENTINEL + '\n')],
  ['routes removido', writeContent('version: 1\n' + HEALTHY_ROUTING.slice(HEALTHY_ROUTING.indexOf('routing_rules:')))],
  ['routing_rules removido', writeContent(HEALTHY_ROUTING.slice(0, HEALTHY_ROUTING.indexOf('routing_rules:')))],
  ['routes não é objeto', mutateHealthy(ROUTING_FAMILY, 'routes:\n', 'routes: [routine-engineering]\n')],
  ['perfil removido', writeContent(mutated(ROUTING_FAMILY, ROUTINE_BLOCK, ''))],
  ['perfil extra desconhecido', mutateHealthy(ROUTING_FAMILY, '  tests-and-documentation:\n', '  chaos88-profile:\n    capability: coding_and_tool_use\n    candidates: []\n  tests-and-documentation:\n')],
  ['perfil renomeado', mutateHealthy(ROUTING_FAMILY, 'routine-engineering:', 'routine-engineering88:')],
  ['capability trocada', mutateHealthy(ROUTING_FAMILY, 'capability: high_reasoning', 'capability: low_cost')],
  ['capability de outro perfil', mutateHealthy(ROUTING_FAMILY, 'capability: high_reasoning', 'capability: coding_and_tool_use')],
  ['capability removida', mutateHealthy(ROUTING_FAMILY, '    capability: coding_and_validation\n', '')],
  ['candidates removido', mutateHealthy(ROUTING_FAMILY, '    candidates: []\n', '')],
  ['candidate duplicado', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [provider/model-id@version, provider/model-id@version]')],
  ['candidates acima de 16', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]',
    'candidates: [' + Array.from({ length: 17 }, (_v, i) => 'provider/model-' + i + '@version').join(', ') + ']')],
  ['candidate com token embutido', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [token=' + SENTINEL + ']')],
  ['candidate Bearer embutido', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [Bearer ' + SENTINEL + ']')],
  ['candidate com credencial em URL userinfo', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [https://user:pass@example.test/model]')],
  ['candidate com credencial userinfo sem esquema', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [user:pass@example.test/model]')],
  ['candidate vazio', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [""]')],
  ['candidate com espaços ao redor', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [" provider/model-id@version "]')],
  ['candidate numérico', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: [42]')],
  ['candidates como string', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]', 'candidates: provider/model-id@version')],
  ['require_independent_review como string', mutateHealthy(ROUTING_FAMILY, 'require_independent_review: true', 'require_independent_review: "true"')],
  ['require_different_runtime_or_model numérico', mutateHealthy(ROUTING_FAMILY, 'require_different_runtime_or_model: true', 'require_different_runtime_or_model: 1')],
  ['campo extra na rota com sentinela', mutateHealthy(ROUTING_FAMILY, 'candidates: [provider/model-id@version]\n', 'candidates: [provider/model-id@version]\n    chaos88_extra: ' + SENTINEL + '\n')],
  ['routing_rules sem uma regra obrigatória', mutateHealthy(ROUTING_FAMILY, '  - record_route_decision_and_fallback_reason\n', '')],
  ['routing_rules duplicada', writeContent(HEALTHY_ROUTING + '  - record_route_decision_and_fallback_reason\n')],
  ['routing_rules com regra desconhecida', mutateHealthy(ROUTING_FAMILY, 'record_route_decision_and_fallback_reason', SENTINEL)],
  ['routing_rules como string', writeContent(HEALTHY_ROUTING.slice(0, HEALTHY_ROUTING.indexOf('routing_rules:')) + 'routing_rules: record_route_decision_and_fallback_reason\n')],
  ['chave YAML duplicada no perfil', mutateHealthy(ROUTING_FAMILY, '  routine-engineering:\n', '  routine-engineering:\n  routine-engineering:\n')],
  ['chave YAML duplicada top-level', mutateHealthy(ROUTING_FAMILY, 'version: 1\n', 'version: 1\nversion: 2\n')],
  ['indentação com tab', mutateHealthy(ROUTING_FAMILY, '  routine-engineering:', '\troutine-engineering:')],
];

for (const [label, corrupt] of routingVectors) {
  test('remaining catalogs chaos config/model-routing.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await sharedFixture();
    await assertClosed(fixture, ROUTING_FAMILY, corrupt);
  });
}

// ---- controls: honest semantics that must keep reading normally ----

test('remaining catalogs chaos config/model-routing.yaml: arquivo 0644 versionado lê normalmente (sem regra 0600)', async (t) => {
  const fixture = await sharedFixture();
  assert.equal((await lstat(fixture.routingPath)).mode & 0o777, 0o644);
  await assertHealthy(fixture, ROUTING_FAMILY);
});

test('remaining catalogs chaos .gubern/connectors.yaml: catálogo vazio e ações vazias leem normalmente (forma descritiva do exemplo)', async (t) => {
  const fixture = await sharedFixture();
  const emptyRestore = await writeAt((fix) => fix.connectorsPath, 'version: 1\nconnectors: []\n', 0o600)(fixture, CONNECTORS_FAMILY);
  const empty = await runArgs(fixture, ['connector', 'list']);
  assert.equal(empty.code, 0, empty.run.output().stderr);
  assert.ok(empty.run.output().stdout.includes('Nenhum conector catalogado'), empty.run.output().stdout);
  await emptyRestore();
  const noActions = HEALTHY_CONNECTORS
    .replace('declared_read_actions: [projects.list]', 'declared_read_actions: []')
    .replace('declared_write_actions: [project.work_request.create]', 'declared_write_actions: []');
  const restore = await writeAt((fix) => fix.connectorsPath, noActions, 0o600)(fixture, CONNECTORS_FAMILY);
  const validate = await runArgs(fixture, ['connector', 'validate']);
  assert.equal(validate.code, 0, validate.run.output().stderr);
  assert.ok(validate.run.output().stdout.includes('válido: 1'), validate.run.output().stdout);
  await restore();
  await assertHealthy(fixture, CONNECTORS_FAMILY);
});

test('remaining catalogs chaos .gubern/connectors.yaml: mesmo id em dois workspaces lê normalmente (escopo por workspace)', async (t) => {
  const fixture = await sharedFixture();
  const twoWorkspaces = HEALTHY_CONNECTORS +
    '  - id: firmvs-projects\n    workspace_id: dialogix\n    system_id: dialogix\n    display_name: Dialogix projects\n    interface: api\n    authority_domain: product_workspace\n    data_classification: public\n    risk_level: L0\n    declared_read_actions: []\n    declared_write_actions: []\n    requires_human_approval: false\n    status: proposed\n';
  const restore = await writeAt((fix) => fix.connectorsPath, twoWorkspaces, 0o600)(fixture, CONNECTORS_FAMILY);
  const validate = await runArgs(fixture, ['connector', 'validate']);
  assert.equal(validate.code, 0, validate.run.output().stderr);
  assert.ok(validate.run.output().stdout.includes('válido: 2'), validate.run.output().stdout);
  await restore();
  await assertHealthy(fixture, CONNECTORS_FAMILY);
});

test('remaining catalogs chaos .gubern/bridge-access.yaml: grant fantasma extra junto aos reais não quebra o par real (resíduo shape-only)', async (t) => {
  const fixture = await sharedFixture();
  const withGhost = HEALTHY_BRIDGE +
    '  - consumer_workspace_id: ghost-ws88\n    producer_workspace_id: dialogix\n    permission: project.capabilities.read\n    status: approved\n';
  const restore = await writeAt((fix) => fix.bridgePath, withGhost, 0o600)(fixture, BRIDGE_FAMILY);
  await assertHealthy(fixture, BRIDGE_FAMILY);
  await restore();
  await assertHealthy(fixture, BRIDGE_FAMILY);
});

test('remaining catalogs chaos config/model-routing.yaml: candidates vazio degrada explicitamente como unresolved, sem forjar resolução', async (t) => {
  const fixture = await sharedFixture();
  const shipped = HEALTHY_ROUTING.replace('candidates: [provider/model-id@version]', 'candidates: []');
  const restore = await writeAt((fix) => fix.routingPath, shipped, 0o644)(fixture, ROUTING_FAMILY);
  const list = await runArgs(fixture, ['route', 'list']);
  assert.equal(list.code, 0, list.run.output().stderr);
  const resolve = await runArgs(fixture, ['route', 'resolve', 'routine-engineering']);
  assert.notEqual(resolve.code, 0);
  assert.ok(resolve.run.output().stdout.includes('unresolved'), resolve.run.output().stdout);
  assert.ok(resolve.run.output().stdout.includes('Candidates: 0'), resolve.run.output().stdout);
  await restore();
  await assertHealthy(fixture, ROUTING_FAMILY);
});

test('remaining catalogs chaos .gubern/connectors.yaml: catálogo coerentemente re-forjado é configuração do operador (resíduo)', async (t) => {
  const fixture = await sharedFixture();
  const forged = mutated(CONNECTORS_FAMILY, 'display_name: FIRMVS project metadata', 'display_name: FIRMVS project metadata renomeado');
  const restore = await writeAt((fix) => fix.connectorsPath, forged, 0o600)(fixture, CONNECTORS_FAMILY);
  const validate = await runArgs(fixture, ['connector', 'validate']);
  assert.equal(validate.code, 0, validate.run.output().stderr);
  assert.ok(validate.run.output().stdout.includes('válido: 1'), validate.run.output().stdout);
  await restore();
  await assertHealthy(fixture, CONNECTORS_FAMILY);
});
