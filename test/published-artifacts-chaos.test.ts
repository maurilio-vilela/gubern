import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { parsePublishedProjectContext } from '../src/context-bridge.js';

// Offline chaos/recovery suite over the two published Context Bridge
// artifacts in the PRODUCER workspace — `.gubern/bridge/capabilities.json`
// and `.gubern/bridge/metrics.json` (GUB-015/GUB-017, Frente 89) — read by
// `readPublishedCapabilities`/`readPublishedMetrics` over
// `readPublishedArtifact` in `src/context-bridge.ts`. Frente 72 covered the
// work-request records; Frente 88 covered the consumer's
// `bridge-access.yaml` policy; this suite covers the producer artifacts
// themselves, which had no dedicated chaos family yet.
//
// Confirmed inventory (probes over the compiled parsers/readers before any
// test was written): (a) the loader already reuses the strict state-reader
// infrastructure — `lstat` on `.gubern` and `.gubern/bridge` (directories,
// not symlinks, no group/other bits), realpath containment of the
// publication directory under the producer root, regular file with
// `nlink=1`, mode without group/other bits, 256 KiB ceiling, `O_NOFOLLOW`
// open rechecked on the handle (dev/ino/nlink/size/mode). Hypothesis (a) of
// the handoff CONFIRMED. (b) The parsers were already closed: exact key
// sets (top level and per metric), `version` must be the number 1,
// `workspace_id` bound to the expected producer in the read path,
// `source_system`/`unit`/capability/metric ids in the strict ID shape (so
// credential-shaped values such as `https://user:pass@host` or
// `user:pass@host` cannot pass), classification/status enums, valid
// calendar timestamps, duplicate capability/metric ids, item ceilings
// (64/128), finite metric values, `unavailable` exactly when value is
// null, and period start<=end. No fail-open was found to fix in this
// front; this suite pins the closure with vectors. (c) Every reader
// (`bridge capabilities`, `bridge metrics`, `bridge brief` text/JSON)
// authorizes first, reads and parses the artifacts, and only then appends
// its audit event and prints — on tampered artifacts it fails before any
// append or stdout, which the byte-identical tree snapshots below prove
// (including the consumer ledger and the whole producer tree).
// (d) Content is gated by `JSON.parse` first and then parsed with
// `uniqueKeys: true`: YAML-only syntax, anchors, BOM, trailing garbage and
// deep nesting are rejected by the JSON gate, and duplicate keys (top
// level or inside a metric item) are rejected by the YAML parser — all
// pinned below.
//
// Honest semantics pinned as controls, not false rejections: the schema
// timestamp pattern (`contracts/context-bridge-*.schema.json`) allows an
// optional 1–3 digit fraction, so `...T12:00:00Z`, `.1Z` and `.12Z` are
// contractual and read normally; empty `capabilities: []` / `metrics: []`
// are a legitimate empty publication (the brief prints `(nenhuma)`); a
// one-sided period and an `unavailable` metric carrying `unit`/period are
// allowed by the schema (its `oneOf` binds only status×value);
// `source_updated_at` after `published_at` carries no schema ordering rule
// and is producer-reported data, like every other field here
// (`unverified`, never billing). A coherently re-forged artifact in the
// exact accepted form is producer configuration, indistinguishable for a
// local reader — the documented residual, as in Frentes 79–88.
// `parsePublishedProjectContext` is an exported parser with no production
// caller (grep-confirmed: only tests import it); the workspace binding is
// enforced by `readPublishedArtifact`, pinned by a unit control below.
//
// Chaos runs only over copies in a test temp directory, never over a real
// `.gubern/` or the repository examples; no git, sandbox, supervisor
// process, provider or network is used. No publication writer exists in
// this repository (the producer publishes out-of-band), so no write path
// is exercised over tampered state.

const SENTINEL = 'CHAOS89SENTINEL';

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

const HEALTHY_CAPABILITIES_OBJ = {
  version: 1,
  workspace_id: 'dialogix',
  published_at: '2026-12-13T12:00:00.000Z',
  source_system: 'dialogix-project',
  source_updated_at: '2026-12-13T11:55:00.000Z',
  classification: 'public',
  capabilities: ['ticketing', 'public-api'],
};
const HEALTHY_METRICS_OBJ = {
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
};
const HEALTHY_CAPABILITIES = JSON.stringify(HEALTHY_CAPABILITIES_OBJ);
const HEALTHY_METRICS = JSON.stringify(HEALTHY_METRICS_OBJ);

interface ChaosFixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly producerStateDir: string;
  readonly producerBridgeDir: string;
  readonly capabilitiesPath: string;
  readonly metricsPath: string;
}

const BRIEF_READERS: readonly (readonly string[])[] = [
  ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs'],
  ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--output', 'json'],
];

interface Family {
  readonly file: string;
  readonly pathOf: (fixture: ChaosFixture) => string;
  readonly healthy: string;
  readonly readers: readonly (readonly string[])[];
}

const CAPABILITIES_FAMILY: Family = {
  file: '.gubern/bridge/capabilities.json',
  pathOf: (fixture) => fixture.capabilitiesPath,
  healthy: HEALTHY_CAPABILITIES,
  readers: [
    ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'],
    ...BRIEF_READERS,
  ],
};
const METRICS_FAMILY: Family = {
  file: '.gubern/bridge/metrics.json',
  pathOf: (fixture) => fixture.metricsPath,
  healthy: HEALTHY_METRICS,
  readers: [
    ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'],
    ...BRIEF_READERS,
  ],
};
const FAMILIES: readonly Family[] = [CAPABILITIES_FAMILY, METRICS_FAMILY];

async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-published-artifacts-chaos-'));
  const configDir = join(root, 'config');
  const stateDir = join(root, '.gubern');
  const producerRoot = join(root, 'dialogix');
  const producerStateDir = join(producerRoot, '.gubern');
  const producerBridgeDir = join(producerStateDir, 'bridge');
  await mkdir(configDir);
  await mkdir(join(root, 'firmvs'));
  await mkdir(stateDir, { mode: 0o700 });
  await mkdir(producerBridgeDir, { recursive: true, mode: 0o700 });
  const capabilitiesPath = join(producerBridgeDir, 'capabilities.json');
  const metricsPath = join(producerBridgeDir, 'metrics.json');
  await writeFile(join(root, 'gubern.yaml'), HEALTHY_CONFIG, { mode: 0o644 });
  await writeFile(join(configDir, 'workspaces.yaml'), HEALTHY_REGISTRY, { mode: 0o644 });
  await writeFile(join(stateDir, 'bridge-access.yaml'), HEALTHY_BRIDGE_ACCESS, { mode: 0o600 });
  await writeFile(capabilitiesPath, HEALTHY_CAPABILITIES, { mode: 0o600 });
  await writeFile(metricsPath, HEALTHY_METRICS, { mode: 0o600 });
  await chmod(stateDir, 0o700);
  await chmod(producerStateDir, 0o700);
  await chmod(producerBridgeDir, 0o700);
  await chmod(capabilitiesPath, 0o600);
  await chmod(metricsPath, 0o600);
  await chmod(join(root, 'gubern.yaml'), 0o644);
  await chmod(join(configDir, 'workspaces.yaml'), 0o644);
  await chmod(join(stateDir, 'bridge-access.yaml'), 0o600);
  return {
    root,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot },
    producerStateDir,
    producerBridgeDir,
    capabilitiesPath,
    metricsPath,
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
  // C9-20: passada única pelos quatro leitores (antes eram 8 invocações: o
  // laço geral repetia exatamente as quatro chamadas com asserção de
  // conteúdo). Cada leitor conserva as três asserções gerais e o marcador
  // de conteúdo que tinha na segunda passada.
  const allReaders: readonly { readonly args: readonly string[]; readonly marker: string }[] = [
    { args: ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], marker: '"ticketing"' },
    { args: ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'], marker: 'open-issues' },
    { args: BRIEF_READERS[0]!, marker: 'Context Bridge brief: consumer=firmvs producer=dialogix' },
    { args: BRIEF_READERS[1]!, marker: '"reported_data_verification": "unverified"' },
  ];
  for (const { args, marker } of allReaders) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, args.join(' ') + ' saudável recusou: ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
    assert.notEqual(run.output().stdout, '', args.join(' ') + ' saudável emitiu vazio');
    assert.ok(run.output().stdout.includes(marker), args.join(' ') + ': ' + run.output().stdout);
  }
}

// AUTO-46 (C9-INV nº 2, método C9-22/AUTO-34): one shared fixture for the
// whole file instead of a fresh seed per vector, with a single distributed
// healthy pass. Measurement on the pre-change file (159 tests, 24.5 s):
// seed+rm ≈ 1.4 ms/test (1%), snapshotTree ≈ 1.3 ms/call, the three
// corrupted-phase readers ≈ 4.8 ms/pass, and each successful healthy pass
// (4 readers, each appending its audit event) ≈ 72 ms — the two healthy
// passes were 93% of every vector. With one shared fixture, the opening
// pass of vector N+1 measured exactly the state the closing pass of
// vector N had just proved (tests run sequentially; nothing mutates the
// fixture in between), so the known-healthy baseline control is kept and
// measured once per state: assertHealthy runs once when the shared
// fixture is created and once after every restore. Invariant: every test
// that mutates the fixture closes with assertHealthy — assertClosed below
// does, and so does every control. No reader assertion weakened: the
// corrupted-phase readers, the byte-identical tree snapshots and the
// closing healthy pass are unchanged. assertClosed restores in a finally
// so a failed vector cannot leave the shared fixture corrupted for the
// next one; the file-level after() hook removes the tree once at the end.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  const fixture = await sharedSeed?.catch(() => undefined);
  if (fixture) await rm(fixture.root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= (async () => {
    const fixture = await seed();
    await assertHealthy(fixture);
    return fixture;
  })();
  return sharedSeed;
}

type Corrupt = (fixture: ChaosFixture, family: Family) => Promise<() => Promise<void>>;

async function assertClosed(
  fixture: ChaosFixture,
  family: Family,
  corrupt: Corrupt,
): Promise<void> {
  // AUTO-46: no opening healthy pass — the shared fixture's baseline is
  // proved at creation and re-proved by the closing pass below (see
  // sharedFixture). The restore runs in a finally so a failed vector
  // leaves the shared fixture healthy for the next one.
  const restore = await corrupt(fixture, family);
  try {
    const corrupted = await snapshotTree(fixture.root);
    for (const args of family.readers) {
      const { run, code } = await runArgs(fixture, args);
      assert.notEqual(code, 0, family.file + ' aceitou estado adulterado (' + args.join(' ') + '): ' + run.output().stdout);
      assert.equal(run.output().stdout, '', family.file + ' emitiu stdout sob adulteração: ' + run.output().stdout);
      assert.equal(run.output().stderr.includes(SENTINEL), false, family.file + ' vazou sentinela no stderr');
    }
    assert.deepEqual(await snapshotTree(fixture.root), corrupted);
  } finally {
    await restore();
  }
  await assertHealthy(fixture);
}

function mutated(healthy: string, from: string, to: string): string {
  assert.ok(healthy.includes(from), 'mutação-base ausente: ' + JSON.stringify(from));
  return healthy.replace(from, to);
}

function writeContent(content: string): Corrupt {
  return async (fixture, family) => {
    const path = family.pathOf(fixture);
    const backup = await readFile(path, 'utf8');
    await writeFile(path, content, { mode: 0o600 });
    await chmod(path, 0o600);
    return async () => { await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
  };
}

function writeBytes(content: Buffer): Corrupt {
  return async (fixture, family) => {
    const path = family.pathOf(fixture);
    const backup = await readFile(path);
    await writeFile(path, content, { mode: 0o600 });
    await chmod(path, 0o600);
    return async () => { await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
  };
}

// ---- structural vectors (shared shape per family) ----

function structuralCorrupts(): ReadonlyArray<readonly [string, Corrupt]> {
  return [
    ['symlink para arquivo saudável fora do caminho', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      const outside = join(fixture.root, 'outside-' + family.file.replace(/[^a-z0-9]+/gi, '-'));
      await writeFile(outside, backup, { mode: 0o600 });
      await chmod(outside, 0o600);
      await rm(path);
      await symlink(outside, path);
      return async () => { await rm(path); await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
    }],
    ['hardlink dentro do projeto', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const extra = path + '.chaos-link';
      await link(path, extra);
      return async () => { await rm(extra, { force: true }); };
    }],
    ['arquivo acima do teto de 256 KiB do loader', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      const oversized = backup + ' '.repeat(256 * 1024);
      assert.ok(Buffer.byteLength(oversized) > 256 * 1024);
      await writeFile(path, oversized, { mode: 0o600 });
      await chmod(path, 0o600);
      return async () => { await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
    }],
    ['diretório no lugar do arquivo', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      await rm(path);
      await mkdir(path, { mode: 0o700 });
      await chmod(path, 0o700);
      return async () => { await rm(path, { recursive: true }); await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
    }],
    ['arquivo ausente', async (fixture, family) => {
      const path = family.pathOf(fixture);
      const backup = await readFile(path, 'utf8');
      await rm(path);
      return async () => { await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
    }],
    ['permissões 0644 no arquivo', async (fixture, family) => {
      const path = family.pathOf(fixture);
      await chmod(path, 0o644);
      return async () => { await chmod(path, 0o600); };
    }],
    ['diretório .gubern/bridge do produtor com permissões 0755', async (fixture) => {
      await chmod(fixture.producerBridgeDir, 0o755);
      return async () => { await chmod(fixture.producerBridgeDir, 0o700); };
    }],
    ['diretório .gubern do produtor com permissões 0755', async (fixture) => {
      await chmod(fixture.producerStateDir, 0o755);
      return async () => { await chmod(fixture.producerStateDir, 0o700); };
    }],
    ['diretório .gubern/bridge do produtor como symlink', async (fixture) => {
      const realDir = join(fixture.root, 'dialogix-bridge-real89');
      await rename(fixture.producerBridgeDir, realDir);
      await symlink(realDir, fixture.producerBridgeDir);
      return async () => { await rm(fixture.producerBridgeDir); await rename(realDir, fixture.producerBridgeDir); };
    }],
    ['diretório .gubern do produtor como symlink', async (fixture) => {
      const realDir = join(fixture.root, 'dialogix', '.gubern-real89');
      await rename(fixture.producerStateDir, realDir);
      await symlink(realDir, fixture.producerStateDir);
      return async () => { await rm(fixture.producerStateDir); await rename(realDir, fixture.producerStateDir); };
    }],
  ];
}

for (const family of FAMILIES) {
  for (const [label, corrupt] of structuralCorrupts()) {
    test('published artifacts chaos ' + family.file + ': ' + label + ' fecha a leitura', async () => {
      const fixture = await sharedFixture();
      await assertClosed(fixture, family, corrupt);
    });
  }
}

// ---- shared identity/provenance content vectors (both artifacts) ----

function identityVectors(healthy: string): ReadonlyArray<readonly [string, Corrupt]> {
  return [
    ['JSON truncado no meio', writeContent(healthy.slice(0, Math.floor(healthy.length / 2)))],
    ['arquivo vazio', writeContent('')],
    ['documento não-objeto (lista) com sentinela', writeContent('["' + SENTINEL + '"]')],
    ['documento escalar com sentinela', writeContent('"' + SENTINEL + '"')],
    ['documento numérico', writeContent('42')],
    ['documento null', writeContent('null')],
    ['version divergente', writeContent(mutated(healthy, '"version":1', '"version":2'))],
    ['version como string', writeContent(mutated(healthy, '"version":1', '"version":"1"'))],
    ['version fracionária', writeContent(mutated(healthy, '"version":1', '"version":1.5'))],
    ['version ausente', writeContent(mutated(healthy, '"version":1,', ''))],
    ['chave top-level extra com sentinela', writeContent(mutated(healthy, '"version":1', '"version":1,"chaos89_extra":"' + SENTINEL + '"'))],
    ['chave top-level variante de caixa', writeContent(mutated(healthy, '"classification"', '"Classification"'))],
    ['chave __proto__ extra', writeContent(mutated(healthy, '"version":1', '"__proto__":{"polluted":true},"version":1'))],
    ['chave JSON duplicada top-level divergente', writeContent(mutated(healthy, '"classification":"public"', '"classification":"public","classification":"internal"'))],
    ['workspace_id de outro workspace', writeContent(mutated(healthy, '"workspace_id":"dialogix"', '"workspace_id":"firmvs"'))],
    ['workspace_id fantasma bem-formado', writeContent(mutated(healthy, '"workspace_id":"dialogix"', '"workspace_id":"ghost-ws89"'))],
    ['workspace_id com sentinela em maiúsculas', writeContent(mutated(healthy, '"workspace_id":"dialogix"', '"workspace_id":"' + SENTINEL + '"'))],
    ['workspace_id com underscore', writeContent(mutated(healthy, '"workspace_id":"dialogix"', '"workspace_id":"dialogix_x"'))],
    ['workspace_id vazio', writeContent(mutated(healthy, '"workspace_id":"dialogix"', '"workspace_id":""'))],
    ['workspace_id numérico', writeContent(mutated(healthy, '"workspace_id":"dialogix"', '"workspace_id":123'))],
    ['workspace_id ausente', writeContent(mutated(healthy, '"workspace_id":"dialogix",', ''))],
    ['published_at com sentinela', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z"', '"published_at":"' + SENTINEL + '"'))],
    ['published_at 30 de fevereiro', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z"', '"published_at":"2026-02-30T12:00:00.000Z"'))],
    ['published_at mês 13', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z"', '"published_at":"2026-13-13T12:00:00.000Z"'))],
    ['published_at com offset em vez de Z', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z"', '"published_at":"2026-12-13T12:00:00+00:00"'))],
    ['published_at com 4 dígitos de fração', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z"', '"published_at":"2026-12-13T12:00:00.1234Z"'))],
    ['published_at com espaço separador', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z"', '"published_at":"2026-12-13 12:00:00.000Z"'))],
    ['published_at ausente', writeContent(mutated(healthy, '"published_at":"2026-12-13T12:00:00.000Z",', ''))],
    ['source_updated_at 31 de abril', writeContent(mutated(healthy, '"source_updated_at":"2026-12-13T11:55:00.000Z"', '"source_updated_at":"2026-04-31T11:55:00.000Z"'))],
    ['source_updated_at ausente', writeContent(mutated(healthy, '"source_updated_at":"2026-12-13T11:55:00.000Z",', ''))],
    ['source_system com credencial em URL userinfo', writeContent(mutated(healthy, '"source_system":"dialogix-project"', '"source_system":"https://user:pass@example.test/project"'))],
    ['source_system com credencial userinfo pura', writeContent(mutated(healthy, '"source_system":"dialogix-project"', '"source_system":"user:pass@example.test"'))],
    ['source_system com sentinela em maiúsculas', writeContent(mutated(healthy, '"source_system":"dialogix-project"', '"source_system":"' + SENTINEL + '"'))],
    ['source_system com underscore', writeContent(mutated(healthy, '"source_system":"dialogix-project"', '"source_system":"dialogix_project"'))],
    ['source_system com 65 caracteres', writeContent(mutated(healthy, '"source_system":"dialogix-project"', '"source_system":"' + 'a'.repeat(65) + '"'))],
    ['source_system vazio', writeContent(mutated(healthy, '"source_system":"dialogix-project"', '"source_system":""'))],
    ['classification fora do domínio', writeContent(mutated(healthy, '"classification":"public"', '"classification":"restricted"'))],
    ['classification com caixa divergente', writeContent(mutated(healthy, '"classification":"public"', '"classification":"Public"'))],
    ['classification ausente', writeContent(mutated(healthy, '"classification":"public",', ''))],
    ['sintaxe apenas-YAML', writeContent('version: 1\nworkspace_id: dialogix\nclassification: public\n')],
    ['BOM antes do JSON', writeContent('\uFEFF' + healthy)],
    ['lixo após o JSON', writeContent(healthy + ' {}')],
    ['aninhamento profundo', writeContent('['.repeat(50000) + ']'.repeat(50000))],
  ];
}

for (const family of FAMILIES) {
  for (const [label, corrupt] of identityVectors(family.healthy)) {
    test('published artifacts chaos ' + family.file + ': ' + label + ' fecha a leitura', async () => {
      const fixture = await sharedFixture();
      await assertClosed(fixture, family, corrupt);
    });
  }
}

// ---- .gubern/bridge/capabilities.json content vectors ----

function capsObj(patch: Record<string, unknown>): string {
  return JSON.stringify({ ...HEALTHY_CAPABILITIES_OBJ, ...patch });
}

const capabilitiesVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['capabilities ausente', writeContent(mutated(HEALTHY_CAPABILITIES, ',"capabilities":["ticketing","public-api"]', ''))],
  ['capabilities como string', writeContent(capsObj({ capabilities: 'ticketing' }))],
  ['capabilities como objeto', writeContent(capsObj({ capabilities: { ticketing: true } }))],
  ['capabilities null', writeContent(capsObj({ capabilities: null }))],
  ['item não-string', writeContent(capsObj({ capabilities: [42] }))],
  ['item com sentinela em maiúsculas', writeContent(capsObj({ capabilities: [SENTINEL] }))],
  ['item com underscore', writeContent(capsObj({ capabilities: ['public_api'] }))],
  ['item vazio', writeContent(capsObj({ capabilities: [''] }))],
  ['item com espaços ao redor', writeContent(capsObj({ capabilities: [' ticketing '] }))],
  ['item duplicado', writeContent(capsObj({ capabilities: ['ticketing', 'ticketing'] }))],
  ['65 capabilities acima do teto', writeContent(capsObj({ capabilities: Array.from({ length: 65 }, (_v, i) => 'cap-' + i) }))],
  ['artefato de métricas no lugar de capabilities (troca)', writeContent(HEALTHY_METRICS)],
  ['bytes UTF-8 inválidos no item', writeBytes(Buffer.from(HEALTHY_CAPABILITIES.replace('ticketing', 'tick\u00ffeting'), 'latin1'))],
];

for (const [label, corrupt] of capabilitiesVectors) {
  test('published artifacts chaos .gubern/bridge/capabilities.json: ' + label + ' fecha a leitura', async () => {
    const fixture = await sharedFixture();
    await assertClosed(fixture, CAPABILITIES_FAMILY, corrupt);
  });
}

// ---- .gubern/bridge/metrics.json content vectors ----

function metricsObj(metrics: unknown): string {
  return JSON.stringify({ ...HEALTHY_METRICS_OBJ, metrics });
}
function metricPatch(patch: Record<string, unknown>): string {
  return metricsObj([{ id: 'open-issues', value: 12, unit: 'count', status: 'observed', ...patch }]);
}

const metricsVectors: ReadonlyArray<readonly [string, Corrupt]> = [
  ['metrics ausente', writeContent(mutated(HEALTHY_METRICS, ',"metrics":[{"id":"open-issues","value":12,"unit":"count","status":"observed"},{"id":"release-readiness","value":null,"status":"unavailable"}]', ''))],
  ['metrics como objeto', writeContent(metricsObj({ id: 'open-issues' }))],
  ['metrics como string com sentinela', writeContent(metricsObj(SENTINEL))],
  ['item não-objeto (string com sentinela)', writeContent(metricsObj([SENTINEL]))],
  ['item null', writeContent(metricsObj([null]))],
  ['item lista vazia', writeContent(metricsObj([[]]))],
  ['id da métrica ausente', writeContent(metricsObj([{ value: 1, status: 'observed' }]))],
  ['value da métrica ausente', writeContent(metricsObj([{ id: 'm1', status: 'observed' }]))],
  ['status da métrica ausente', writeContent(metricsObj([{ id: 'm1', value: 1 }]))],
  ['campo extra na métrica com sentinela', writeContent(metricPatch({ token: SENTINEL }))],
  ['id de métrica duplicado', writeContent(metricsObj([
    { id: 'm1', value: 1, status: 'observed' },
    { id: 'm1', value: 2, status: 'observed' },
  ]))],
  ['129 métricas acima do teto', writeContent(metricsObj(Array.from({ length: 129 }, (_v, i) => ({ id: 'm-' + i, value: 1, status: 'observed' }))))],
  ['id com sentinela em maiúsculas', writeContent(metricPatch({ id: SENTINEL }))],
  ['id com underscore', writeContent(metricPatch({ id: 'open_issues' }))],
  ['value string com URL de credencial', writeContent(metricPatch({ value: 'https://user:pass@example.test' }))],
  ['value string com sentinela', writeContent(metricPatch({ value: SENTINEL }))],
  ['value booleano', writeContent(metricPatch({ value: true }))],
  ['value 1e999 (infinito na leitura)', writeContent(mutated(HEALTHY_METRICS, '"value":12', '"value":1e999'))],
  ['chave JSON duplicada dentro da métrica', writeContent(mutated(HEALTHY_METRICS, '"value":12', '"value":12,"value":99'))],
  ['status fora do domínio', writeContent(metricPatch({ status: 'reported' }))],
  ['unavailable com value numérico', writeContent(metricPatch({ status: 'unavailable', value: 5 }))],
  ['observed com value null', writeContent(metricPatch({ status: 'observed', value: null }))],
  ['estimated com value null', writeContent(metricPatch({ status: 'estimated', value: null }))],
  ['unit com credencial userinfo', writeContent(metricPatch({ unit: 'user:pass@example.test' }))],
  ['unit com maiúsculas', writeContent(metricPatch({ unit: 'Count' }))],
  ['unit vazia', writeContent(metricPatch({ unit: '' }))],
  ['unit numérica', writeContent(metricPatch({ unit: 3 }))],
  ['period_start 30 de fevereiro', writeContent(metricPatch({ period_start: '2026-02-30T00:00:00.000Z' }))],
  ['period_end mês 13', writeContent(metricPatch({ period_end: '2026-13-01T00:00:00.000Z' }))],
  ['period_start numérico', writeContent(metricPatch({ period_start: 123 }))],
  ['período invertido (start depois de end)', writeContent(metricPatch({
    period_start: '2026-02-01T00:00:00.000Z',
    period_end: '2026-01-01T00:00:00.000Z',
  }))],
  ['artefato de capabilities no lugar de métricas (troca)', writeContent(HEALTHY_CAPABILITIES)],
];

for (const [label, corrupt] of metricsVectors) {
  test('published artifacts chaos .gubern/bridge/metrics.json: ' + label + ' fecha a leitura', async () => {
    const fixture = await sharedFixture();
    await assertClosed(fixture, METRICS_FAMILY, corrupt);
  });
}

// ---- controls: honest semantics that must keep reading normally ----

async function replaceArtifact(fixture: ChaosFixture, family: Family, content: string): Promise<() => Promise<void>> {
  const path = family.pathOf(fixture);
  const backup = await readFile(path, 'utf8');
  await writeFile(path, content, { mode: 0o600 });
  await chmod(path, 0o600);
  return async () => { await writeFile(path, backup, { mode: 0o600 }); await chmod(path, 0o600); };
}

test('published artifacts chaos: timestamps sem fração e com 1–2 dígitos leem normalmente (padrão do schema)', async () => {
  const fixture = await sharedFixture();
  for (const stamp of ['2026-12-13T12:00:00Z', '2026-12-13T12:00:00.1Z', '2026-12-13T12:00:00.12Z']) {
    const restoreCaps = await replaceArtifact(fixture, CAPABILITIES_FAMILY,
      mutated(HEALTHY_CAPABILITIES, '2026-12-13T12:00:00.000Z', stamp));
    const restoreMets = await replaceArtifact(fixture, METRICS_FAMILY,
      mutated(HEALTHY_METRICS, '2026-12-13T12:00:00.000Z', stamp));
    await assertHealthy(fixture);
    await restoreCaps();
    await restoreMets();
  }
  await assertHealthy(fixture);
});

test('published artifacts chaos: listas vazias leem normalmente (publicação vazia legítima)', async () => {
  const fixture = await sharedFixture();
  const restoreCaps = await replaceArtifact(fixture, CAPABILITIES_FAMILY, capsObj({ capabilities: [] }));
  const restoreMets = await replaceArtifact(fixture, METRICS_FAMILY, metricsObj([]));
  const brief = await runArgs(fixture, ['bridge', 'brief', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(brief.code, 0, brief.run.output().stderr);
  assert.ok(brief.run.output().stdout.includes('(nenhuma)'), brief.run.output().stdout);
  const caps = await runArgs(fixture, ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(caps.code, 0, caps.run.output().stderr);
  assert.ok(caps.run.output().stdout.includes('"capabilities": []'), caps.run.output().stdout);
  await restoreCaps();
  await restoreMets();
  await assertHealthy(fixture);
});

test('published artifacts chaos: métrica unavailable com unit e período unilateral lê normalmente (schema permite)', async () => {
  const fixture = await sharedFixture();
  const restore = await replaceArtifact(fixture, METRICS_FAMILY, metricsObj([
    { id: 'nightly-check', value: null, status: 'unavailable', unit: 'count', period_start: '2026-12-01T00:00:00.000Z' },
    { id: 'open-issues', value: 3, status: 'estimated', period_end: '2026-12-13T00:00:00.000Z' },
  ]));
  const metrics = await runArgs(fixture, ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(metrics.code, 0, metrics.run.output().stderr);
  assert.ok(metrics.run.output().stdout.includes('nightly-check'), metrics.run.output().stdout);
  assert.ok(metrics.run.output().stdout.includes('"unavailable"'), metrics.run.output().stdout);
  await restore();
  await assertHealthy(fixture);
});

test('published artifacts chaos: source_updated_at posterior a published_at lê normalmente (sem regra de ordem no schema)', async () => {
  const fixture = await sharedFixture();
  const restoreCaps = await replaceArtifact(fixture, CAPABILITIES_FAMILY,
    mutated(HEALTHY_CAPABILITIES, '"source_updated_at":"2026-12-13T11:55:00.000Z"', '"source_updated_at":"2026-12-14T09:00:00.000Z"'));
  const restoreMets = await replaceArtifact(fixture, METRICS_FAMILY,
    mutated(HEALTHY_METRICS, '"source_updated_at":"2026-12-13T11:55:00.000Z"', '"source_updated_at":"2026-12-14T09:00:00.000Z"'));
  await assertHealthy(fixture);
  await restoreCaps();
  await restoreMets();
  await assertHealthy(fixture);
});

test('published artifacts chaos: JSON pretty-printed com newline final lê normalmente', async () => {
  const fixture = await sharedFixture();
  const restoreCaps = await replaceArtifact(fixture, CAPABILITIES_FAMILY,
    JSON.stringify(HEALTHY_CAPABILITIES_OBJ, null, 2) + '\n');
  const restoreMets = await replaceArtifact(fixture, METRICS_FAMILY,
    JSON.stringify(HEALTHY_METRICS_OBJ, null, 2) + '\n');
  await assertHealthy(fixture);
  await restoreCaps();
  await restoreMets();
  await assertHealthy(fixture);
});

test('published artifacts chaos: source_system com 64 caracteres lê normalmente (fronteira do ID)', async () => {
  const fixture = await sharedFixture();
  const restore = await replaceArtifact(fixture, CAPABILITIES_FAMILY,
    mutated(HEALTHY_CAPABILITIES, '"source_system":"dialogix-project"', '"source_system":"' + 'a'.repeat(64) + '"'));
  const caps = await runArgs(fixture, ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(caps.code, 0, caps.run.output().stderr);
  await restore();
  await assertHealthy(fixture);
});

test('published artifacts chaos: artefato coerentemente re-forjado é configuração do produtor (resíduo)', async () => {
  const fixture = await sharedFixture();
  const restoreCaps = await replaceArtifact(fixture, CAPABILITIES_FAMILY,
    capsObj({ capabilities: ['support-desk', 'billing'] }));
  const restoreMets = await replaceArtifact(fixture, METRICS_FAMILY, metricsObj([
    { id: 'open-issues', value: 99, unit: 'count', status: 'observed' },
  ]));
  const caps = await runArgs(fixture, ['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(caps.code, 0, caps.run.output().stderr);
  assert.ok(caps.run.output().stdout.includes('"support-desk"'), caps.run.output().stdout);
  const mets = await runArgs(fixture, ['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(mets.code, 0, mets.run.output().stderr);
  assert.ok(mets.run.output().stdout.includes('"value": 99'), mets.run.output().stdout);
  await restoreCaps();
  await restoreMets();
  await assertHealthy(fixture);
});

test('published artifacts chaos: parsePublishedProjectContext sem vínculo é parser puro sem leitor de produção', async (t) => {
  void t;
  const combined = { ...HEALTHY_METRICS_OBJ, workspace_id: 'firmvs', capabilities: ['ticketing'] };
  // The exported combined parser takes no expected workspace; the binding
  // is enforced by readPublishedArtifact (pinned by every vector above).
  // No production code path calls this parser — only tests import it.
  assert.equal(parsePublishedProjectContext(combined).workspace_id, 'firmvs');
  assert.throws(() => parsePublishedProjectContext({ ...combined, classification: 'restricted' }), /classificação inválida/);
});
