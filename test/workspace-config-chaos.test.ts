import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';

// Offline chaos/recovery suite over the two local configuration files that
// every command loads (GUB-017, Frente 87): `gubern.yaml` at the project
// root (`validateConfig`) and `config/workspaces.yaml`, the workspace
// registry (`validateRegistry`), both read through `readYaml` in
// `src/cli.ts`. Confirmed inventory: the only read-only readers exercised
// here are `workspace list` (text and `--output json`) and
// `workspace validate <id>` (text and `--output json`, here against the
// healthy business_operations workspace, which needs no git inspection).
// Both readers fail closed over malformed configuration — no partial
// degradation is part of their confirmed semantics — so each tampering
// vector must exit non-zero with empty stdout, no forged value emitted,
// and the project tree byte-identical; restoring the healthy file must
// read normally again. Write paths that (re)write the config or the
// registry (`init`, task creation, ...) are intentionally NOT exercised
// over tampered state.
//
// Structural decisions confirmed by inventory:
// - No size ceiling existed and `readYaml` was a plain `readFile`
//   (symlinks and hardlinks followed): the fixed reader requires a
//   regular file with `nlink=1`, open with O_NOFOLLOW, rechecked on the
//   open handle, at most 256 KiB — the same rigor the state catalogs
//   apply since Frente 86 (without their 0600 mode rule, see below).
// - File MODE is not a reader contract here: `init` writes 0600, but
//   the shipped registry `config/workspaces.yaml` is versioned in git
//   (mode 100644) and seeds/readers across the suite use plain files.
//   Neither file carries a credential value (only env-var names and
//   relative paths), so 0644 is pinned as a healthy control instead of
//   a false-positive 0600 rejection.
// - `root_path_env` must be derived from the workspace id
//   (`GUBERN_WORKSPACE_` + uppercased id with `-` -> `_`), as every
//   versioned entry and every test seed already does; a divergent name
//   silently pointed status/resolution at another workspace's variable.
// - `default_workspace` must name a workspace present in the registry
//   (or null/absent); an orphan was accepted and only failed much later
//   at the point of use.
// - Per-workspace field sets are closed, with two known optionals:
//   `connected_workspaces` and `context_bridge_scopes` (the latter is
//   present in the versioned registry and now shape-validated).
// - Inventory drift found and fixed in the versioned registry itself:
//   the `office` entry lacked the `default_branch` field every other
//   entry carries and the parser unconditionally requires, so the
//   shipped registry did not load at all; the example gained the field.
// - A coherently re-forged configuration in the exact accepted form is
//   indistinguishable from legitimate operator configuration for a
//   local reader — documented residue, pinned as a control below.
// Chaos runs only over copies in a test temp directory, never over a
// real project config; no git, sandbox, supervisor process or network
// is used (workspace `validate` here targets a business_operations
// workspace, whose checks are not-required for git).

const SENTINEL = 'CHAOS87SENTINEL';
const MAX_CONFIG_BYTES = 256 * 1024;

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
  '  - id: ops',
  '    display_name: Operações',
  '    kind: business_operations',
  '    root_path_env: GUBERN_WORKSPACE_OPS',
  '    default_branch: main',
  '    context_sources: [policies/**]',
  '    connected_workspaces: [firmvs]',
  '    context_bridge_scopes: [project.summary.read]',
  '    policy: ops-operations',
  '    authority_domain: gubern_owner',
  '    enabled: true',
  '',
].join('\n');

interface Family {
  readonly file: string;
  readonly pathOf: (fixture: ChaosFixture) => string;
  readonly healthy: string;
}

interface ChaosFixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly configPath: string;
  readonly registryPath: string;
}

const CONFIG_FAMILY: Family = {
  file: 'gubern.yaml',
  pathOf: (fixture) => fixture.configPath,
  healthy: HEALTHY_CONFIG,
};
const REGISTRY_FAMILY: Family = {
  file: 'config/workspaces.yaml',
  pathOf: (fixture) => fixture.registryPath,
  healthy: HEALTHY_REGISTRY,
};
const FAMILIES: readonly Family[] = [CONFIG_FAMILY, REGISTRY_FAMILY];

const READER_INVOCATIONS: readonly (readonly string[])[] = [
  ['workspace', 'list'],
  ['workspace', 'list', '--output', 'json'],
  ['workspace', 'validate', 'ops'],
  ['workspace', 'validate', 'ops', '--output', 'json'],
];

async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-workspace-config-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'ops'));
  const configPath = join(root, 'gubern.yaml');
  const registryPath = join(root, 'config', 'workspaces.yaml');
  // 0644 on purpose (see header): versioned project files, no secrets.
  await writeFile(configPath, HEALTHY_CONFIG, { mode: 0o644 });
  await writeFile(registryPath, HEALTHY_REGISTRY, { mode: 0o644 });
  await chmod(configPath, 0o644);
  await chmod(registryPath, 0o644);
  return {
    root,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_OPS: join(root, 'ops') },
    configPath,
    registryPath,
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

async function assertHealthy(fixture: ChaosFixture): Promise<void> {
  for (const args of READER_INVOCATIONS) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, args.join(' ') + ' saudável recusou: ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
  }
  const list = await runArgs(fixture, ['workspace', 'list']);
  for (const marker of ['firmvs', 'ready', 'product_workspace', 'ops', 'gubern_owner']) {
    assert.ok(list.run.output().stdout.includes(marker), 'healthy sem "' + marker + '": ' + list.run.output().stdout);
  }
  const validate = await runArgs(fixture, ['workspace', 'validate', 'ops']);
  assert.ok(validate.run.output().stdout.includes('workspace: ok'), validate.run.output().stdout);
}

type Corrupt = (fixture: ChaosFixture, family: Family) => Promise<() => Promise<void>>;

async function assertClosed(
  fixture: ChaosFixture,
  family: Family,
  corrupt: Corrupt,
): Promise<void> {
  await assertHealthy(fixture);
  const restore = await corrupt(fixture, family);
  const corrupted = await snapshotTree(fixture.root);
  for (const args of READER_INVOCATIONS) {
    const { run, code } = await runArgs(fixture, args);
    assert.notEqual(code, 0, family.file + ' aceitou estado adulterado (' + args.join(' ') + '): ' + run.output().stdout);
    assert.equal(run.output().stdout, '', family.file + ' emitiu stdout sob adulteração: ' + run.output().stdout);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
  }
  assert.deepEqual(await snapshotTree(fixture.root), corrupted);
  await restore();
  await assertHealthy(fixture);
}

function mutated(family: Family, from: string, to: string): string {
  assert.ok(family.healthy.includes(from), 'mutação-base ausente em ' + family.file + ': ' + JSON.stringify(from));
  return family.healthy.replace(from, to);
}

function writeContent(content: string): Corrupt {
  return async (fixture, family) => {
    const path = family.pathOf(fixture);
    const backup = await readFile(path, 'utf8');
    await writeFile(path, content, { mode: 0o644 });
    await chmod(path, 0o644);
    return async () => { await writeFile(path, backup, { mode: 0o644 }); await chmod(path, 0o644); };
  };
}

function mutateHealthy(from: string, to: string): Corrupt {
  return async (fixture, family) => writeContent(mutated(family, from, to))(fixture, family);
}

// ---- structural vectors (shared shape per family) ----

function structuralCorrupts(): ReadonlyArray<readonly [string, Corrupt]> {
  return [
    ['symlink para arquivo saudável fora do caminho', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      const outside = join(fixture.root, 'outside-' + family.file.replace('/', '-'));
      await writeFile(outside, backup, { mode: 0o644 });
      await rm(path);
      await symlink(outside, path);
      return async () => { await rm(path); await writeFile(path, backup, { mode: 0o644 }); await chmod(path, 0o644); };
    }],
    ['hardlink dentro do projeto', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const extra = path + '.chaos-link';
      await link(path, extra);
      return async () => { await rm(extra, { force: true }); };
    }],
    ['arquivo acima do teto de 256 KiB', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      const oversized = backup + '# ' + 'x'.repeat(MAX_CONFIG_BYTES) + '\n';
      assert.ok(Buffer.byteLength(oversized) > MAX_CONFIG_BYTES);
      await writeFile(path, oversized, { mode: 0o644 });
      await chmod(path, 0o644);
      return async () => { await writeFile(path, backup, { mode: 0o644 }); await chmod(path, 0o644); };
    }],
    ['diretório no lugar do arquivo', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      await rm(path);
      await mkdir(path, { mode: 0o700 });
      return async () => { await rm(path, { recursive: true }); await writeFile(path, backup, { mode: 0o644 }); await chmod(path, 0o644); };
    }],
    ['arquivo ausente', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      await rm(path);
      return async () => { await writeFile(path, backup, { mode: 0o644 }); await chmod(path, 0o644); };
    }],
  ];
}

for (const family of FAMILIES) {
  for (const [label, corrupt] of structuralCorrupts()) {
    test('workspace config chaos ' + family.file + ': ' + label + ' fecha a leitura', async (t) => {
      const fixture = await seed(t);
      await assertClosed(fixture, family, corrupt);
    });
  }
}

// ---- gubern.yaml content vectors ----

const configVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado', writeContent(HEALTHY_CONFIG.slice(0, 30))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['documento escalar', writeContent(SENTINEL + '\n')],
  ['version divergente', mutateHealthy('version: 1', 'version: 2')],
  ['version como string', mutateHealthy('version: 1', 'version: "1"')],
  ['version ausente', mutateHealthy('version: 1\n', '')],
  ['chave top-level extra com sentinela', mutateHealthy('version: 1\n', 'version: 1\nchaos87_extra_top: ' + SENTINEL + '\n')],
  ['chave top-level variante de caixa', mutateHealthy('version: 1\n', 'version: 1\nVersion: 1\n')],
  ['workspace_registry removido', mutateHealthy('workspace_registry: config/workspaces.yaml\n', '')],
  ['workspace_registry número', mutateHealthy('workspace_registry: config/workspaces.yaml', 'workspace_registry: 42')],
  ['workspace_registry absoluto', mutateHealthy('workspace_registry: config/workspaces.yaml', 'workspace_registry: /etc/gubern-workspaces.yaml')],
  ['workspace_registry com travessia para fora', mutateHealthy('workspace_registry: config/workspaces.yaml', 'workspace_registry: ../workspaces.yaml')],
  ['workspace_registry apontando para a própria config', mutateHealthy('workspace_registry: config/workspaces.yaml', 'workspace_registry: gubern.yaml')],
  ['state_dir removido', mutateHealthy('state_dir: .gubern\n', '')],
  ['state_dir absoluto', mutateHealthy('state_dir: .gubern', 'state_dir: /tmp/gubern-state-87')],
  ['state_dir com travessia para fora', mutateHealthy('state_dir: .gubern', 'state_dir: ../gubern-state-87')],
  ['state_dir é a raiz do projeto', mutateHealthy('state_dir: .gubern', 'state_dir: .')],
  ['state_dir número', mutateHealthy('state_dir: .gubern', 'state_dir: 42')],
  ['default_workspace numérico', mutateHealthy('default_workspace: null', 'default_workspace: 42')],
  ['default_workspace órfão (fora do registry)', mutateHealthy('default_workspace: null', 'default_workspace: ghost-ws87')],
  ['default_workspace string vazia', mutateHealthy('default_workspace: null', 'default_workspace: ""')],
  ['default_workspace com espaços ao redor do id', mutateHealthy('default_workspace: null', 'default_workspace: " firmvs "')],
  ['chave YAML duplicada', mutateHealthy('version: 1\n', 'version: 1\nversion: 2\n')],
  ['indentação com tab', mutateHealthy('state_dir: .gubern', '\tstate_dir: .gubern')],
];

for (const [label, corrupt] of configVectors) {
  test('workspace config chaos gubern.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, CONFIG_FAMILY, corrupt);
  });
}

// ---- config/workspaces.yaml content vectors ----

function registryMutate(from: string, to: string): Corrupt {
  return mutateHealthy(from, to);
}

const registryVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do item', writeContent(HEALTHY_REGISTRY.slice(0, 120))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['documento escalar', writeContent(SENTINEL + '\n')],
  ['version divergente', registryMutate('version: 1', 'version: 2')],
  ['version como string', registryMutate('version: 1', 'version: "1"')],
  ['version ausente', registryMutate('version: 1\n', '')],
  ['platform divergente', registryMutate('platform: gubern', 'platform: ' + SENTINEL)],
  ['platform ausente', registryMutate('platform: gubern\n', '')],
  ['chave top-level extra com sentinela', registryMutate('platform: gubern\n', 'platform: gubern\nchaos87_extra_top: ' + SENTINEL + '\n')],
  ['workspaces não é lista', writeContent('version: 1\nplatform: gubern\nworkspaces:\n  id: firmvs\n')],
  ['workspaces removido', registryMutate('workspaces:\n', '')],
  ['item não é objeto', writeContent('version: 1\nplatform: gubern\nworkspaces:\n  - ' + SENTINEL + '\n')],
  ['id de workspace duplicado', writeContent(HEALTHY_REGISTRY +
    '  - id: ops\n    display_name: Cópia\n    kind: business_operations\n    root_path_env: GUBERN_WORKSPACE_OPS\n    default_branch: main\n    context_sources: []\n    policy: ops-copy\n    authority_domain: gubern_owner\n    enabled: false\n')],
  ['id com maiúsculas e sentinela', registryMutate('id: firmvs', 'id: ' + SENTINEL)],
  ['id com underscore', registryMutate('id: firmvs', 'id: firm_vs')],
  ['display_name removido', registryMutate('    display_name: FIRMVS ERP\n', '')],
  ['kind removido', registryMutate('    kind: software\n', '')],
  ['default_branch removido', registryMutate('    default_branch: main\n', '')],
  ['root_path_env removido', registryMutate('    root_path_env: GUBERN_WORKSPACE_FIRMVS\n', '')],
  ['context_sources removido', registryMutate('    context_sources: [AGENTS.md]\n', '')],
  ['policy removido', registryMutate('    policy: firmvs-engineering\n', '')],
  ['authority_domain removido', registryMutate('    authority_domain: product_workspace\n', '')],
  ['enabled removido', registryMutate('    enabled: true\n', '')],
  ['campo extra no item com sentinela', registryMutate('    enabled: true\n', '    enabled: true\n    chaos87_extra_field: ' + SENTINEL + '\n')],
  ['kind inválido', registryMutate('kind: software', 'kind: ' + SENTINEL)],
  ['authority_domain inválido', registryMutate('authority_domain: product_workspace', 'authority_domain: master')],
  ['enabled como string', registryMutate('    enabled: true\n', '    enabled: "true"\n')],
  ['enabled numérico', registryMutate('    enabled: true\n', '    enabled: 1\n')],
  ['root_path_env divergente do id', registryMutate('root_path_env: GUBERN_WORKSPACE_FIRMVS', 'root_path_env: GUBERN_WORKSPACE_OUTRO')],
  ['root_path_env de outro workspace do registry', registryMutate('root_path_env: GUBERN_WORKSPACE_FIRMVS', 'root_path_env: GUBERN_WORKSPACE_OPS')],
  ['root_path_env fora do padrão', registryMutate('root_path_env: GUBERN_WORKSPACE_FIRMVS', 'root_path_env: WORKSPACE_FIRMVS')],
  ['context_sources como string', registryMutate('context_sources: [AGENTS.md]', 'context_sources: AGENTS.md')],
  ['context_sources com entrada vazia', registryMutate('context_sources: [AGENTS.md]', 'context_sources: [""]')],
  ['context_sources duplicado', registryMutate('context_sources: [AGENTS.md]', 'context_sources: [AGENTS.md, AGENTS.md]')],
  ['context_sources com entrada não-texto', registryMutate('context_sources: [AGENTS.md]', 'context_sources: [42]')],
  ['connected_workspaces para inexistente', registryMutate('connected_workspaces: [firmvs]', 'connected_workspaces: [ghost-ws87]')],
  ['connected_workspaces duplicado', registryMutate('connected_workspaces: [firmvs]', 'connected_workspaces: [firmvs, firmvs]')],
  ['connected_workspaces auto-referente', registryMutate('connected_workspaces: [firmvs]', 'connected_workspaces: [ops]')],
  ['context_bridge_scopes como string', registryMutate('context_bridge_scopes: [project.summary.read]', 'context_bridge_scopes: project.summary.read')],
  ['context_bridge_scopes com entrada vazia', registryMutate('context_bridge_scopes: [project.summary.read]', 'context_bridge_scopes: [""]')],
  ['chave YAML duplicada no item', registryMutate('  - id: firmvs\n', '  - id: firmvs\n    id: ' + SENTINEL + '\n')],
  ['indentação com tab', registryMutate('  - id: firmvs', '\t- id: firmvs')],
];

for (const [label, corrupt] of registryVectors) {
  test('workspace config chaos config/workspaces.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, REGISTRY_FAMILY, corrupt);
  });
}

// ---- controls: honest semantics that must keep reading normally ----

test('workspace config chaos: arquivos 0644 leem normalmente (registry versionado é 100644)', async (t) => {
  const fixture = await seed(t);
  for (const path of [fixture.configPath, fixture.registryPath]) {
    assert.equal((await lstat(path)).mode & 0o777, 0o644);
  }
  await assertHealthy(fixture);
});

test('workspace config chaos: default_workspace presente no registry lê normalmente', async (t) => {
  const fixture = await seed(t);
  const restore = await writeContent(mutated(CONFIG_FAMILY, 'default_workspace: null', 'default_workspace: firmvs'))(fixture, CONFIG_FAMILY);
  await assertHealthy(fixture);
  await restore();
  await assertHealthy(fixture);
});

test('workspace config chaos: workspace desabilitado não é emitido no list e validate falha fechado', async (t) => {
  const fixture = await seed(t);
  const withDisabled = HEALTHY_REGISTRY +
    '  - id: legacy\n    display_name: Legado\n    kind: business_operations\n    root_path_env: GUBERN_WORKSPACE_LEGACY\n    default_branch: main\n    context_sources: []\n    policy: legacy-operations\n    authority_domain: gubern_owner\n    enabled: false\n';
  const restore = await writeContent(withDisabled)(fixture, REGISTRY_FAMILY);
  for (const args of [['workspace', 'list'], ['workspace', 'list', '--output', 'json']] as const) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, run.output().stderr);
    assert.equal(run.output().stdout.includes('legacy'), false, run.output().stdout);
    assert.ok(run.output().stdout.includes('firmvs'), run.output().stdout);
  }
  for (const args of [['workspace', 'validate', 'legacy'], ['workspace', 'validate', 'legacy', '--output', 'json']] as const) {
    const { run, code } = await runArgs(fixture, args);
    assert.notEqual(code, 0);
    assert.equal(run.output().stdout, '');
  }
  await restore();
  await assertHealthy(fixture);
});

test('workspace config chaos: config coerentemente re-forjada é configuração do operador (resíduo)', async (t) => {
  const fixture = await seed(t);
  const forged = HEALTHY_REGISTRY
    .replace('id: ops', 'id: forged-ws87')
    .replace('GUBERN_WORKSPACE_OPS', 'GUBERN_WORKSPACE_FORGED_WS87')
    .replace('connected_workspaces: [firmvs]', 'connected_workspaces: []');
  const restore = await writeContent(forged)(fixture, REGISTRY_FAMILY);
  const { run, code } = await runArgs(fixture, ['workspace', 'list']);
  assert.equal(code, 0, run.output().stderr);
  assert.ok(run.output().stdout.includes('forged-ws87'), run.output().stdout);
  assert.equal(run.output().stdout.includes('ops'), false);
  await restore();
  await assertHealthy(fixture);
});
