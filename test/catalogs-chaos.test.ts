import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';

// Offline chaos/recovery suite over the four local YAML catalogs at the
// state root (GUB-009/GUB-010/GUB-017, Frente 86): `gates.yaml`
// (loadQualityGates), `reviewers.yaml` (loadReviewerProfiles),
// `skills.yaml` (loadSkillRegistry) and `runner-profiles.yaml`
// (loadRunnerProfiles — which additionally requires each executable to
// resolve inside /usr, /bin or /sbin and be executable). Confirmed
// inventory: the only read-only readers exercised here are
// `gate list`, `review list`, `skill list` and `runner profiles`
// (text and `--output json`); `skill validate` shares the same loader
// as `skill list`. Every reader fails closed by design — no catalog
// reader degrades partially — so each tampering vector must exit
// non-zero with empty stdout, no forged value emitted, and the state
// byte-identical; restoring the healthy file must read normally again.
// Write paths that (re)write the catalogs (`init`, `skill verify`,
// gate check execution, ...) are intentionally NOT exercised over
// tampered state. A coherently re-forged catalog in the exact accepted
// form is indistinguishable from legitimate operator configuration for
// a local reader — documented residue, pinned as a control below.
// Chaos runs only over copies in a test temp directory, never real
// `.gubern/`; no git, sandbox, supervisor process or network is used.

const SENTINEL = 'CHAOS86SENTINEL';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [
    {
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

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

function skillEntryYaml(overrides: Record<string, string> = {}): string {
  const fields: Record<string, string> = {
    name: 'base-skill',
    workspace_id: 'firmvs',
    version: '"1.2.3"',
    commit: 'null',
    sha256: 'a'.repeat(64),
    license: 'MIT',
    source: 'https://example.invalid/base-skill',
    runtimes: '[claude-code]',
    dependencies: '[]',
    conflicts: '[]',
    risk: 'low',
    scripts: 'false',
    status: 'proposed',
    approved_by: 'null',
    approved_at: 'null',
    ...overrides,
  };
  return Object.entries(fields).map(([key, value]) => '    ' + key + ': ' + value).join('\n');
}

function skillBlock(overrides: Record<string, string> = {}): string {
  const lines = skillEntryYaml(overrides).split('\n');
  lines[0] = '  - ' + lines[0]!.trimStart();
  return lines.join('\n') + '\n';
}

const HEALTHY_SKILLS = 'version: 1\nskills:\n' + skillBlock();

const HEALTHY_RUNNER = [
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

interface Family {
  readonly file: string;
  readonly argsText: string[];
  readonly argsJson: string[];
  readonly healthy: string;
  readonly markers: readonly string[];
  readonly capBytes: number;
  readonly emptyMarker: string;
}

const FAMILIES: readonly Family[] = [
  {
    file: 'gates.yaml', argsText: ['gate', 'list'], argsJson: ['gate', 'list', '--output', 'json'],
    healthy: HEALTHY_GATES, markers: ['types', 'firmvs', 'typecheck'], capBytes: 128 * 1024,
    emptyMarker: 'Nenhum gate configurado',
  },
  {
    file: 'reviewers.yaml', argsText: ['review', 'list'], argsJson: ['review', 'list', '--output', 'json'],
    healthy: HEALTHY_REVIEWERS, markers: ['reviewer-a', 'review-worker'], capBytes: 128 * 1024,
    emptyMarker: 'Nenhum reviewer configurado',
  },
  {
    file: 'skills.yaml', argsText: ['skill', 'list'], argsJson: ['skill', 'list', '--output', 'json'],
    healthy: HEALTHY_SKILLS, markers: ['base-skill', 'firmvs'], capBytes: 256 * 1024,
    emptyMarker: 'Nenhuma skill registrada',
  },
  {
    file: 'runner-profiles.yaml', argsText: ['runner', 'profiles'], argsJson: ['runner', 'profiles', '--output', 'json'],
    healthy: HEALTHY_RUNNER, markers: ['node-tests', '/usr/bin/true'], capBytes: 256 * 1024,
    emptyMarker: 'Nenhum perfil autorizado',
  },
];

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly paths: ReadonlyMap<string, string>;
}

async function seed(t: test.TestContext, withState = true): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-catalogs-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  const paths = new Map<string, string>();
  if (withState) {
    await mkdir(state, { mode: 0o700 });
    for (const family of FAMILIES) {
      const path = join(state, family.file);
      await writeFile(path, family.healthy, { mode: 0o600 });
      paths.set(family.file, path);
    }
  }
  return { root, state, env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') }, paths };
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

async function runArgs(fixture: ChaosFixture, args: string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(args, run.io);
  return { run, code };
}

async function assertHealthy(fixture: ChaosFixture, family: Family): Promise<void> {
  for (const args of [family.argsText, family.argsJson]) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, run.output().stderr);
    for (const marker of family.markers) {
      assert.ok(run.output().stdout.includes(marker), family.file + ' healthy sem "' + marker + '": ' + run.output().stdout);
    }
    assert.equal(run.output().stdout.includes(SENTINEL), false);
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
  const corrupted = await snapshotTree(fixture.state);
  for (const args of [family.argsText, family.argsJson]) {
    const { run, code } = await runArgs(fixture, args);
    assert.notEqual(code, 0, family.file + ' aceitou estado adulterado: ' + run.output().stdout);
    assert.equal(run.output().stdout, '', family.file + ' emitiu stdout sob adulteração: ' + run.output().stdout);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);
  await restore();
  await assertHealthy(fixture, family);
}

function mutated(family: Family, from: string, to: string): string {
  assert.ok(family.healthy.includes(from), 'mutação-base ausente em ' + family.file + ': ' + JSON.stringify(from));
  return family.healthy.replace(from, to);
}

function writeContent(content: string): Corrupt {
  return async (fixture, family) => {
    const path = fixture.paths.get(family.file)!;
    const backup = await readFile(path, 'utf8');
    await writeFile(path, content, { mode: 0o600 });
    await chmod(path, 0o600);
    return async () => { await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
  };
}

function mutateHealthy(from: string, to: string): Corrupt {
  // Content is family-specific; resolved lazily per family inside writeContent callers below.
  return async (fixture, family) => writeContent(mutated(family, from, to))(fixture, family);
}

// ---- structural vectors (shared shape per family) ----

function structuralCorrupts(family: Family): ReadonlyArray<readonly [string, Corrupt]> {
  return [
    ['symlink para fora do estado', async (fixture) => {
      const path = fixture.paths.get(family.file)!;
      const backup = await readFile(path, 'utf8');
      const outside = join(fixture.root, 'outside-' + family.file);
      await writeFile(outside, family.healthy, { mode: 0o600 });
      await rm(path);
      await symlink(outside, path);
      return async () => { await rm(path); await writeFile(path, backup, { mode: 0o600 }); };
    }],
    ['hardlink dentro do estado', async (fixture) => {
      const path = fixture.paths.get(family.file)!;
      const extra = path + '.chaos-link';
      await link(path, extra);
      return async () => { await rm(extra, { force: true }); };
    }],
    ['permissões amplas 0644', async (fixture) => {
      const path = fixture.paths.get(family.file)!;
      await chmod(path, 0o644);
      return async () => { await chmod(path, 0o600); };
    }],
    ['arquivo acima do teto de tamanho', async (fixture) => {
      const path = fixture.paths.get(family.file)!;
      const backup = await readFile(path, 'utf8');
      const oversized = backup + '# ' + 'x'.repeat(family.capBytes) + '\n';
      assert.ok(Buffer.byteLength(oversized) > family.capBytes);
      await writeFile(path, oversized, { mode: 0o600 });
      await chmod(path, 0o600);
      return async () => { await writeFile(path, backup, { mode: 0o600 }); };
    }],
    ['diretório no lugar do arquivo', async (fixture) => {
      const path = fixture.paths.get(family.file)!;
      const backup = await readFile(path, 'utf8');
      await rm(path);
      await mkdir(path, { mode: 0o700 });
      return async () => { await rm(path, { recursive: true }); await writeFile(path, backup, { mode: 0o600 }); };
    }],
  ];
}

for (const family of FAMILIES) {
  for (const [label, corrupt] of structuralCorrupts(family)) {
    test('catalog chaos ' + family.file + ': ' + label + ' fecha a leitura', async (t) => {
      const fixture = await seed(t);
      await assertClosed(fixture, family, corrupt);
    });
  }

  test('catalog chaos ' + family.file + ': arquivo ausente em estado existente fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, family, async (fx) => {
      const path = fx.paths.get(family.file)!;
      const backup = await readFile(path, 'utf8');
      await rm(path);
      return async () => { await writeFile(path, backup, { mode: 0o600 }); };
    });
  });

  test('catalog chaos ' + family.file + ': diretório de estado ausente lê vazio sem criar estado', async (t) => {
    const fixture = await seed(t, false);
    const { run, code } = await runArgs(fixture, family.argsText);
    assert.equal(code, 0, run.output().stderr);
    assert.ok(run.output().stdout.includes(family.emptyMarker), run.output().stdout);
    await assert.rejects(lstat(fixture.state));
  });
}

// ---- gates.yaml content vectors ----

const gatesFamily = FAMILIES[0]!;
const gatesVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do item', writeContent(HEALTHY_GATES.slice(0, 40))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['documento escalar', writeContent(SENTINEL + '\n')],
  ['version divergente', mutateHealthy('version: 1', 'version: 2')],
  ['version ausente', mutateHealthy('version: 1\n', '')],
  ['chave top-level extra com sentinela', mutateHealthy('version: 1\n', 'version: 1\nchaos86_extra_top: ' + SENTINEL + '\n')],
  ['campo removido (required)', mutateHealthy('    required: true\n', '')],
  ['campo extra no item com sentinela', mutateHealthy('    required: true\n', '    required: true\n    command: ' + SENTINEL + '\n')],
  ['id de gate duplicado no mesmo workspace', writeContent(HEALTHY_GATES +
    '  - id: types\n    workspace_id: firmvs\n    profile_id: chaos86-profile\n    required: false\n')],
  ['required como string entre aspas', mutateHealthy('required: true', 'required: "true"')],
  ['required numérico', mutateHealthy('required: true', 'required: 1')],
  ['workspace_id com maiúsculas', mutateHealthy('workspace_id: firmvs', 'workspace_id: Firmvs')],
  ['id com maiúsculas e sentinela', mutateHealthy('id: types', 'id: ' + SENTINEL)],
  ['chave YAML duplicada no item', mutateHealthy('  - id: types\n', '  - id: types\n    id: ' + SENTINEL + '\n')],
  ['indentação com tab', mutateHealthy('  - id: types', '\t- id: types')],
  ['gates não é lista', writeContent('version: 1\ngates:\n  id: types\n')],
  ['item não é objeto', writeContent('version: 1\ngates:\n  - ' + SENTINEL + '\n')],
];

for (const [label, corrupt] of gatesVectors) {
  test('catalog chaos gates.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, gatesFamily, corrupt);
  });
}

test('catalog chaos gates.yaml: mesmo id em workspaces distintos lê normalmente (controle)', async (t) => {
  const fixture = await seed(t);
  const content = HEALTHY_GATES +
    '  - id: types\n    workspace_id: dialogix\n    profile_id: typecheck\n    required: false\n';
  const restore = await writeContent(content)(fixture, gatesFamily);
  const { run, code } = await runArgs(fixture, gatesFamily.argsText);
  assert.equal(code, 0, run.output().stderr);
  assert.ok(run.output().stdout.includes('dialogix'), run.output().stdout);
  await restore();
  await assertHealthy(fixture, gatesFamily);
});

test('catalog chaos gates.yaml: catálogo coerentemente re-forjado é configuração do operador (resíduo)', async (t) => {
  const fixture = await seed(t);
  const forged = HEALTHY_GATES.replace('id: types', 'id: forged-gate86');
  const restore = await writeContent(forged)(fixture, gatesFamily);
  const { run, code } = await runArgs(fixture, gatesFamily.argsText);
  assert.equal(code, 0, run.output().stderr);
  assert.ok(run.output().stdout.includes('forged-gate86'), run.output().stdout);
  await restore();
  await assertHealthy(fixture, gatesFamily);
});

// ---- reviewers.yaml content vectors ----

const reviewersFamily = FAMILIES[1]!;
const reviewersVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do item', writeContent(HEALTHY_REVIEWERS.slice(0, 40))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['version como string', mutateHealthy('version: 1', 'version: "1"')],
  ['chave top-level extra com sentinela', mutateHealthy('version: 1\n', 'version: 1\nchaos86_extra_top: ' + SENTINEL + '\n')],
  ['campo removido (profile_id)', mutateHealthy('    profile_id: review-worker\n', '')],
  ['campo extra no item com sentinela', mutateHealthy('    profile_id: review-worker\n', '    profile_id: review-worker\n    command: ' + SENTINEL + '\n')],
  ['id de reviewer duplicado em outro workspace', writeContent(HEALTHY_REVIEWERS +
    '  - id: reviewer-a\n    workspace_id: dialogix\n    profile_id: chaos86-profile\n')],
  ['workspace_id com maiúsculas', mutateHealthy('workspace_id: firmvs', 'workspace_id: Firmvs')],
  ['chave YAML duplicada no item', mutateHealthy('  - id: reviewer-a\n', '  - id: reviewer-a\n    id: ' + SENTINEL + '\n')],
  ['item não é objeto', writeContent('version: 1\nreviewers:\n  - ' + SENTINEL + '\n')],
];

for (const [label, corrupt] of reviewersVectors) {
  test('catalog chaos reviewers.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, reviewersFamily, corrupt);
  });
}

// ---- skills.yaml content vectors ----

const skillsFamily = FAMILIES[2]!;
const skillsVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do item', writeContent(HEALTHY_SKILLS.slice(0, 60))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['version ausente', mutateHealthy('version: 1\n', '')],
  ['chave top-level extra com sentinela', mutateHealthy('version: 1\n', 'version: 1\nchaos86_extra_top: ' + SENTINEL + '\n')],
  ['campo removido (license)', mutateHealthy('    license: MIT\n', '')],
  ['campo extra no item com sentinela', mutateHealthy('    approved_at: null\n', '    approved_at: null\n    homepage: ' + SENTINEL + '\n')],
  ['duplicada no mesmo workspace', writeContent(HEALTHY_SKILLS + skillBlock())],
  ['risk fora do enum com sentinela', mutateHealthy('    risk: low\n', '    risk: ' + SENTINEL.toLowerCase() + '\n')],
  ['status fora do enum com sentinela', mutateHealthy('    status: proposed\n', '    status: ' + SENTINEL.toLowerCase() + '\n')],
  ['sha256 curto', mutateHealthy('a'.repeat(64), 'abc123')],
  ['version e commit ambos nulos', mutateHealthy('    version: "1.2.3"\n', '    version: null\n')],
  ['pinned sem approved_by/approved_at', mutateHealthy('    status: proposed\n', '    status: pinned\n')],
  ['approved_at inválido com sentinela', mutateHealthy('    approved_at: null\n', '    approved_at: ' + SENTINEL + '\n')],
  ['scripts como string', mutateHealthy('    scripts: false\n', '    scripts: "false"\n')],
  ['runtimes vazio', mutateHealthy('    runtimes: [claude-code]\n', '    runtimes: []\n')],
  ['source com credencial embutida', mutateHealthy('https://example.invalid/base-skill', 'https://user:' + SENTINEL + '@example.invalid/base-skill')],
  ['chave YAML duplicada no item', mutateHealthy('  - name: base-skill\n', '  - name: base-skill\n    name: ' + SENTINEL + '\n')],
];

for (const [label, corrupt] of skillsVectors) {
  test('catalog chaos skills.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, skillsFamily, corrupt);
  });
}

const skillEntryBlock = (fields: Record<string, string>): string => skillBlock(fields);

const skillsGraphVectors: ReadonlyArray<readonly [string, string]> = [
  ['dependência ausente no workspace',
    'version: 1\nskills:\n' + skillEntryBlock({ dependencies: '[missing-skill]' })],
  ['dependência de si mesma',
    'version: 1\nskills:\n' + skillEntryBlock({ dependencies: '[base-skill]' })],
  ['dependência circular entre duas skills',
    'version: 1\nskills:\n' + skillEntryBlock({ name: 'skill-one', dependencies: '[skill-two]' }) +
    skillEntryBlock({ name: 'skill-two', dependencies: '[skill-one]' })],
  ['dependência só existe em outro workspace',
    'version: 1\nskills:\n' + skillEntryBlock({ name: 'app-skill', dependencies: '[base-skill]' }) +
    skillEntryBlock({ workspace_id: 'dialogix' })],
  ['dependência também é conflito',
    'version: 1\nskills:\n' + skillEntryBlock({ name: 'app-skill', dependencies: '[base-skill]', conflicts: '[base-skill]' }) +
    skillEntryBlock({ name: 'base-skill' })],
];

for (const [label, content] of skillsGraphVectors) {
  test('catalog chaos skills.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, skillsFamily, writeContent(content));
  });
}

test('catalog chaos skills.yaml: workspace válido fora do registry configurado fecha na CLI', async (t) => {
  const fixture = await seed(t);
  const content = HEALTHY_SKILLS.replace('workspace_id: firmvs', 'workspace_id: ghostws');
  await assertClosed(fixture, skillsFamily, writeContent(content));
});

test('catalog chaos skills.yaml: sha256 em maiúsculas normaliza e lê normalmente (controle)', async (t) => {
  const fixture = await seed(t);
  const content = HEALTHY_SKILLS.replace('a'.repeat(64), 'A'.repeat(64));
  const restore = await writeContent(content)(fixture, skillsFamily);
  const { run, code } = await runArgs(fixture, skillsFamily.argsText);
  assert.equal(code, 0, run.output().stderr);
  assert.ok(run.output().stdout.includes('base-skill'), run.output().stdout);
  await restore();
  await assertHealthy(fixture, skillsFamily);
});

// ---- runner-profiles.yaml content vectors ----

const runnerFamily = FAMILIES[3]!;
const runnerVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['YAML truncado no meio do item', writeContent(HEALTHY_RUNNER.slice(0, 60))],
  ['arquivo vazio', writeContent('')],
  ['documento não-objeto (lista)', writeContent('- ' + SENTINEL + '\n')],
  ['version divergente', mutateHealthy('version: 1', 'version: 2')],
  ['chave top-level extra com sentinela', mutateHealthy('version: 1\n', 'version: 1\nchaos86_extra_top: ' + SENTINEL + '\n')],
  ['campo removido (timeout_seconds)', mutateHealthy('    timeout_seconds: 30\n', '')],
  ['campo extra no item com sentinela', mutateHealthy('    max_output_bytes: 16384\n', '    max_output_bytes: 16384\n    shell: ' + SENTINEL + '\n')],
  ['id de perfil duplicado', writeContent(HEALTHY_RUNNER +
    '  - id: node-tests\n    executable: /usr/bin/true\n    args: []\n    timeout_seconds: 30\n    cpu_seconds: 20\n    memory_mb: 256\n    process_limit: 8\n    file_size_mb: 16\n    max_output_bytes: 16384\n')],
  ['id com maiúsculas e sentinela', mutateHealthy('id: node-tests', 'id: ' + SENTINEL)],
  ['executável relativo', mutateHealthy('executable: /usr/bin/true', 'executable: true')],
  ['executável de shell bloqueado', mutateHealthy('executable: /usr/bin/true', 'executable: /usr/bin/bash')],
  ['executável inexistente em /usr', mutateHealthy('executable: /usr/bin/true', 'executable: /usr/bin/chaos86-nonexistent')],
  ['timeout_seconds como string', mutateHealthy('timeout_seconds: 30', 'timeout_seconds: "30"')],
  ['timeout_seconds zerado', mutateHealthy('timeout_seconds: 30', 'timeout_seconds: 0')],
  ['cpu_seconds maior que timeout_seconds', mutateHealthy('cpu_seconds: 20', 'cpu_seconds: 31')],
  ['memory_mb abaixo do piso', mutateHealthy('memory_mb: 512', 'memory_mb: 128')],
  ['protocol_version fora de 1|2', mutateHealthy('    args: []\n', '    args: []\n    protocol_version: 3\n')],
  ['automatic_retry acima do teto do contrato', mutateHealthy('    args: []\n', '    args: []\n    automatic_retry:\n      max_automatic_attempts: 4\n')],
  ['automatic_retry com campo extra', mutateHealthy('    args: []\n', '    args: []\n    automatic_retry:\n      max_automatic_attempts: 2\n      jitter: ' + SENTINEL + '\n')],
  ['argumento com interpolação dinâmica', mutateHealthy('args: []', 'args: ["${HOME}"]')],
  ['argumento não-string', mutateHealthy('args: []', 'args: [1]')],
  ['chave YAML duplicada no item', mutateHealthy('  - id: node-tests\n', '  - id: node-tests\n    id: ' + SENTINEL + '\n')],
];

for (const [label, corrupt] of runnerVectors) {
  test('catalog chaos runner-profiles.yaml: ' + label + ' fecha a leitura', async (t) => {
    const fixture = await seed(t);
    await assertClosed(fixture, runnerFamily, corrupt);
  });
}

test('catalog chaos runner-profiles.yaml: executável existente fora dos roots de sistema fecha a leitura', async (t) => {
  const fixture = await seed(t);
  await assertClosed(fixture, runnerFamily, async (fx) => {
    const outside = join(fx.root, 'chaos86-bin');
    await writeFile(outside, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const content = HEALTHY_RUNNER.replace('/usr/bin/true', outside);
    const restore = await writeContent(content)(fx, runnerFamily);
    return async () => { await restore(); await rm(outside, { force: true }); };
  });
});

test('catalog chaos runner-profiles.yaml: perfil v2 com retry automático válido lê normalmente (controle)', async (t) => {
  const fixture = await seed(t);
  const content = HEALTHY_RUNNER.replace('    args: []\n',
    '    args: []\n    protocol_version: 2\n    automatic_retry:\n      max_automatic_attempts: 1\n');
  const restore = await writeContent(content)(fixture, runnerFamily);
  const { run, code } = await runArgs(fixture, runnerFamily.argsText);
  assert.equal(code, 0, run.output().stderr);
  assert.ok(run.output().stdout.includes('node-tests'), run.output().stdout);
  await restore();
  await assertHealthy(fixture, runnerFamily);
});
