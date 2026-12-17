import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { discoverWorkspace } from '../src/workspace-discovery.js';

// Offline chaos suite over the two remaining local readers without a
// dedicated suite (GUB-017, Frente 94): `plan decompose --file <path>`
// without `--apply` (GUB-004) and the allowlisted sources of
// `workspace inspect` / `workspace context` (GUB-015). Inventory first
// (sources -> reader -> write only on the valid path):
// - `plan decompose` validates closed options before reading anything,
//   loads the proposal via `loadPlanDecompositionProposal`, then the
//   registry and routing catalog, evaluates, and only inside the
//   `--apply` block creates state. Without `--apply` nothing is ever
//   written, so every invalid vector must exit non-zero with empty
//   stdout and a byte-identical tree.
// - `workspace inspect` discovers fully before writing the snapshot or
//   the discovery event; `workspace context` discovers and retrieves
//   fully before printing JSON or recording its event. No write precedes
//   a successful read in either handler.
// Fail-opens demonstrated by probe and fixed in this front:
// 1. the proposal loader decoded UTF-8 lossily and accepted duplicate
//    JSON keys (last value silently won): now fatal UTF-8 decoding, a
//    post-read byte-length check against the open-handle stat, and the
//    repository's unique-keys YAML re-parse (same pattern as the
//    Context Bridge artifact loader, Frente 89).
// 2. discovery included non-UTF-8 text files in the inventory even
//    though context retrieval can never read them back; now classified
//    `skipped_unsupported` like binary content.
// 3. unreadable directories/files during discovery were swallowed with
//    `truncated: false`: the snapshot claimed a complete inventory
//    while sources had been dropped. They now mark `truncated: true`
//    (docs/14 reports truncation instead of refusing the scan; limits
//    already behaved that way).
// 4. `MAX_CANDIDATES` was only checked at directory entry, so one
//    directory with more than 10,000 candidates blew past the declared
//    limit with `truncated: false`; the loop now stops and flags it.
// Pinned controls / documented residues:
// - proposal file MODE is not a contract: `.gubern` state artifacts
//   require 0600, but the proposal is operator-supplied input under the
//   project root, routinely 0644; only regular/non-symlink/nlink=1/
//   256 KiB/inside-root are reader contracts (all pinned below).
// - hardlinks inside a workspace tree stay readable in discovery and
//   context: the tree is the operator's own source tree bounded by its
//   root path, and context rebinds content by SHA-256 against the
//   inventory before emitting it. Unlike state artifacts (nlink=1
//   since Frentes 72-93), source-tree nlink is not a boundary here.
// - growth/swap races between stat/read in either reader and the
//   `recordLocalEvent` swallow-warning pattern (inspect writes its
//   snapshot before the event attempt; event failure is a stderr
//   warning with exit 0, as in every writer) are residuals of the
//   earlier fronts, not changed here.
// Frente 96 residuals closed here:
// - `workspace context` shape-invalid selections (no `--file`, >10,
//   duplicates, non-relative/backslash/dot-segment/sensitive/bad-
//   extension paths) were only refused after a full discovery scan;
//   shape now validates before discovery (inventory membership and the
//   64 KiB ceiling still require the fresh inventory, by design).
// - discovery's `realpath` -> `open` race read without rechecking
//   dev/ino on the open handle (every other loader reconfers); the
//   handle is now bound to the pre-open `lstat` (dev/ino/nlink/size,
//   resolved path, and a post-read handle stat), degrading drift to
//   `skipped_unsupported` + `truncated: true` instead of silently
//   inventorying whatever the path then pointed at. Pre-fix probe with
//   an in-place writer intermittently inventoried the truncate instant
//   (0-byte file, sha256 of empty input); the committed probe uses
//   atomic rename-swap, whose invariant (bind A/B or degrade) is sound.
//   Residual: an in-place rewrite landing entirely after the post-read
//   stat still presents the previous coherent bytes — inherent to
//   reading the operator's own live tree without a prior inventory.
// C7-18: same-inode in-place writer probed directly (60 rounds x10 runs):
// mixed bytes never inventoried (mtime/ctime/size reconference holds), but
// the truncate instant was inventoried whenever the whole read sequence
// fit inside the writer's truncate->write gap. Discovery now re-reads the
// handle from the start and requires byte-equality plus a second stable
// stat, so a straddled/mixed read degrades regardless of timestamp
// granularity; the paused-writer empty instant remains a coherent state
// (see the in-place test below) and context retrieval fails closed on it
// by SHA binding.
// Everything runs over copies in a test temp directory; no real
// proposal, workspace source or state is ever touched.

const SENTINEL = 'CHAOS94SENTINEL';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const ROUTING_YAML = [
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
  '    candidates: []',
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

interface Fixture {
  readonly root: string;
  readonly workspaceRoot: string;
  readonly env: NodeJS.ProcessEnv;
}

async function makeFixture(t: test.TestContext): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-front94-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const workspaceRoot = join(root, 'ws-firmvs');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(workspaceRoot, 'docs'), { recursive: true });
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null,
  }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern',
    workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'business_operations', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md', 'docs/**'], policy: 'probe-policy',
      authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  await writeFile(join(root, 'config', 'model-routing.yaml'), ROUTING_YAML);
  await writeFile(join(workspaceRoot, 'AGENTS.md'), '# Agents\n');
  await writeFile(join(workspaceRoot, 'docs', 'guide.md'), '# Guide\nhello\n');
  return { root, workspaceRoot, env: { GUBERN_WORKSPACE_FIRMVS: workspaceRoot } };
}

const VALID_PROPOSAL = {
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
};

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (current: string): Promise<void> => {
    let entries;
    try { entries = await readdir(current, { withFileTypes: true }); }
    catch { files.set(relative(directory, current), 'unreadable-dir'); return; }
    for (const entry of entries) {
      const path = join(current, entry.name);
      const rel = relative(directory, path);
      const info = await lstat(path);
      const kind = entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'link' : 'file';
      let digest = '';
      if (kind === 'file') {
        try { digest = createHash('sha256').update(await readFile(path)).digest('hex'); }
        catch { digest = 'unreadable'; }
      }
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

async function assertPlanRefused(fixture: Fixture, args: readonly string[]): Promise<void> {
  const before = await snapshotTree(fixture.root);
  const { run, code } = await runArgs(fixture, args);
  assert.notEqual(code, 0, 'plan decompose aceitou vetor inválido: ' + run.output().stdout);
  assert.equal(run.output().stdout, '', 'stdout não vazio sob vetor inválido: ' + run.output().stdout);
  assert.deepEqual(await snapshotTree(fixture.root), before);
}

async function readManifest(fixture: Fixture) {
  const dir = join(fixture.root, '.gubern', 'discovery');
  const names = await readdir(dir);
  assert.equal(names.length, 1, 'esperado exatamente um manifesto de descoberta');
  const raw = await readFile(join(dir, names[0]!), 'utf8');
  return { raw, manifest: JSON.parse(raw) as any };
}

async function ledgerText(fixture: Fixture): Promise<string> {
  try { return await readFile(join(fixture.root, '.gubern', 'events', 'ledger.ndjson'), 'utf8'); }
  catch { return ''; }
}

// ---- plan decompose --file (without --apply) ----

test('plan decompose: valid proposal evaluates read-only and creates no state', async (t) => {
  const fixture = await makeFixture(t);
  await writeFile(join(fixture.root, 'proposta.json'), JSON.stringify(VALID_PROPOSAL, null, 2) + '\n', { mode: 0o644 });
  const before = await snapshotTree(fixture.root);
  const { run, code } = await runArgs(fixture, ['plan', 'decompose', '--file', 'proposta.json']);
  assert.equal(code, 0, run.output().stderr);
  assert.match(run.output().stdout, /Decomposição proposta \(somente leitura/);
  assert.match(run.output().stdout, /Risco geral: L2/);
  assert.deepEqual(await snapshotTree(fixture.root), before);
});

const PLAN_VECTORS: ReadonlyArray<readonly [string, (fixture: Fixture) => Promise<void>, RegExp?]> = [
  ['duplicate top-level JSON key', async (fixture) => {
    const raw = '{"version":1,"objective":"Obj","workspace_id":"firmvs","workspace_id":"firmvs","steps":'
      + JSON.stringify(VALID_PROPOSAL.steps) + '}';
    await writeFile(join(fixture.root, 'proposta.json'), raw);
  }, /JSON inválido/],
  ['duplicate nested budget JSON key', async (fixture) => {
    const raw = JSON.stringify(VALID_PROPOSAL).replace('"currency":"USD"', '"currency":"USD","currency":"EUR"');
    await writeFile(join(fixture.root, 'proposta.json'), raw);
  }, /JSON inválido/],
  ['invalid UTF-8 byte inside a string', async (fixture) => {
    const bytes = Buffer.from(JSON.stringify(VALID_PROPOSAL), 'utf8');
    const at = bytes.indexOf('revisável');
    assert.ok(at > 0);
    bytes[at + 1] = 0xff;
    await writeFile(join(fixture.root, 'proposta.json'), bytes);
  }, /UTF-8 válido/],
  ['truncated JSON', async (fixture) => {
    await writeFile(join(fixture.root, 'proposta.json'), JSON.stringify(VALID_PROPOSAL).slice(0, 60));
  }, /JSON inválido/],
  ['empty file', async (fixture) => {
    await writeFile(join(fixture.root, 'proposta.json'), '');
  }, /JSON inválido/],
  ['hardlinked proposal', async (fixture) => {
    const path = join(fixture.root, 'proposta.json');
    await writeFile(path, JSON.stringify(VALID_PROPOSAL));
    await link(path, join(fixture.root, 'alias.json'));
  }],
  ['symlinked proposal', async (fixture) => {
    const target = join(fixture.root, 'real.json');
    await writeFile(target, JSON.stringify(VALID_PROPOSAL));
    await symlink(target, join(fixture.root, 'proposta.json'));
  }],
  ['oversized proposal above 256 KiB', async (fixture) => {
    await writeFile(join(fixture.root, 'proposta.json'),
      JSON.stringify({ ...VALID_PROPOSAL, objective: 'x'.repeat(300 * 1024) }));
  }],
  ['unknown top-level field', async (fixture) => {
    await writeFile(join(fixture.root, 'proposta.json'), JSON.stringify({ ...VALID_PROPOSAL, extra: 1 }));
  }],
  ['unknown dependency reference', async (fixture) => {
    const proposal = structuredClone(VALID_PROPOSAL);
    proposal.steps[1]!.dependencies = ['inexistente'];
    await writeFile(join(fixture.root, 'proposta.json'), JSON.stringify(proposal));
  }],
  ['more than 100 steps', async (fixture) => {
    const steps = Array.from({ length: 101 }, (_unused, index) => ({
      key: 'step-' + index, objective: 'Passo ' + index, dependencies: [], risk_level: 'L1',
      acceptance_criteria: ['ok'],
      budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
      logical_profile: null,
    }));
    await writeFile(join(fixture.root, 'proposta.json'), JSON.stringify({ ...VALID_PROPOSAL, steps }));
  }],
];

for (const [name, corrupt, pattern] of PLAN_VECTORS) {
  test('plan decompose --file refuses: ' + name, async (t) => {
    const fixture = await makeFixture(t);
    await corrupt(fixture);
    const before = await snapshotTree(fixture.root);
    const { run, code } = await runArgs(fixture, ['plan', 'decompose', '--file', 'proposta.json']);
    assert.notEqual(code, 0, name + ' aceito: ' + run.output().stdout);
    assert.equal(run.output().stdout, '');
    if (pattern) assert.match(run.output().stderr, pattern);
    assert.deepEqual(await snapshotTree(fixture.root), before);
  });
}

test('plan decompose --file refuses missing and outside-root proposals without state', async (t) => {
  const fixture = await makeFixture(t);
  await assertPlanRefused(fixture, ['plan', 'decompose', '--file', 'ausente.json']);
  await assertPlanRefused(fixture, ['plan', 'decompose', '--file', '../fora.json']);
});

test('plan decompose --apply also refuses a duplicate-key proposal before creating state', async (t) => {
  const fixture = await makeFixture(t);
  const raw = '{"version":1,"objective":"Obj","workspace_id":"firmvs","workspace_id":"firmvs","steps":'
    + JSON.stringify(VALID_PROPOSAL.steps) + '}';
  await writeFile(join(fixture.root, 'proposta.json'), raw);
  await assertPlanRefused(fixture, ['plan', 'decompose', '--file', 'proposta.json', '--apply', 'yes']);
});

// ---- workspace inspect ----

test('workspace inspect: healthy tree writes one manifest, truncated=false, and a discovery event', async (t) => {
  const fixture = await makeFixture(t);
  const { run, code } = await runArgs(fixture, ['workspace', 'inspect', 'firmvs']);
  assert.equal(code, 0, run.output().stderr);
  assert.match(run.output().stdout, /Inventário truncado: não/);
  const { manifest } = await readManifest(fixture);
  assert.equal(manifest.inventory.truncated, false);
  assert.deepEqual(manifest.context_files.map((file: any) => file.path), ['AGENTS.md', 'docs/guide.md']);
  assert.match(await ledgerText(fixture), /workspace\.discovery\.completed/);
});

test('workspace inspect: non-UTF-8 source is classified unsupported, not inventoried', async (t) => {
  const fixture = await makeFixture(t);
  await writeFile(join(fixture.workspaceRoot, 'docs', 'bad.md'),
    Buffer.from('# Bad\n' + SENTINEL + ' \xff\n', 'latin1'));
  const { run, code } = await runArgs(fixture, ['workspace', 'inspect', 'firmvs']);
  assert.equal(code, 0, run.output().stderr);
  assert.equal(run.output().stdout.includes(SENTINEL), false);
  const { raw, manifest } = await readManifest(fixture);
  assert.equal(raw.includes(SENTINEL), false);
  assert.equal(manifest.inventory.truncated, false);
  assert.equal(manifest.inventory.skipped_unsupported_files, 1);
  assert.deepEqual(manifest.context_files.map((file: any) => file.path), ['AGENTS.md', 'docs/guide.md']);
});

test('workspace inspect: unreadable source file is flagged truncated, never silently dropped', async (t) => {
  if (process.platform !== 'linux' || process.getuid?.() === 0) return t.skip('Linux non-root only');
  const fixture = await makeFixture(t);
  const locked = join(fixture.workspaceRoot, 'docs', 'locked.md');
  await writeFile(locked, '# Locked\n' + SENTINEL + '\n');
  await chmod(locked, 0o000);
  try {
    const { run, code } = await runArgs(fixture, ['workspace', 'inspect', 'firmvs']);
    assert.equal(code, 0, run.output().stderr);
    assert.match(run.output().stdout, /Inventário truncado: sim/);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
    const { manifest } = await readManifest(fixture);
    assert.equal(manifest.inventory.truncated, true);
    assert.equal(manifest.inventory.skipped_unsupported_files, 1);
    assert.deepEqual(manifest.context_files.map((file: any) => file.path), ['AGENTS.md', 'docs/guide.md']);
    assert.match(await ledgerText(fixture), /"inventory_truncated":true/);
  } finally {
    await chmod(locked, 0o600);
  }
});

test('workspace inspect: unreadable subdirectory is flagged truncated', async (t) => {
  if (process.platform !== 'linux' || process.getuid?.() === 0) return t.skip('Linux non-root only');
  const fixture = await makeFixture(t);
  const subdir = join(fixture.workspaceRoot, 'docs', 'sealed');
  await mkdir(subdir);
  await writeFile(join(subdir, 'hidden.md'), '# Hidden\n' + SENTINEL + '\n');
  await chmod(subdir, 0o000);
  try {
    const { run, code } = await runArgs(fixture, ['workspace', 'inspect', 'firmvs']);
    assert.equal(code, 0, run.output().stderr);
    assert.match(run.output().stdout, /Inventário truncado: sim/);
    assert.equal(run.output().stdout.includes(SENTINEL), false);
    const { manifest } = await readManifest(fixture);
    assert.equal(manifest.inventory.truncated, true);
    assert.deepEqual(manifest.context_files.map((file: any) => file.path), ['AGENTS.md', 'docs/guide.md']);
  } finally {
    await chmod(subdir, 0o700);
  }
});

test('workspace inspect: more than 10000 candidates in one directory stops and flags truncation', async (t) => {
  const fixture = await makeFixture(t);
  const total = 10_050;
  for (let base = 0; base < total; base += 500) {
    await Promise.all(Array.from({ length: Math.min(500, total - base) }, (_unused, index) =>
      writeFile(join(fixture.workspaceRoot, 'docs', 'f' + String(base + index).padStart(5, '0') + '.bin'), 'x')));
  }
  const { run, code } = await runArgs(fixture, ['workspace', 'inspect', 'firmvs']);
  assert.equal(code, 0, run.output().stderr);
  assert.match(run.output().stdout, /Inventário truncado: sim/);
  const { manifest } = await readManifest(fixture);
  assert.equal(manifest.inventory.truncated, true);
  assert.ok(manifest.inventory.candidate_files <= 10_001,
    'candidatos além do teto declarado: ' + manifest.inventory.candidate_files);
  assert.ok(manifest.inventory.candidate_files >= 10_000,
    'parou cedo demais: ' + manifest.inventory.candidate_files);
});

test('workspace inspect: controls — hardlink in tree, large file, and symlinked directory', async (t) => {
  const fixture = await makeFixture(t);
  const original = join(fixture.workspaceRoot, 'docs', 'orig.md');
  await writeFile(original, '# Orig\n');
  await link(original, join(fixture.workspaceRoot, 'docs', 'alias.md'));
  await writeFile(join(fixture.workspaceRoot, 'docs', 'big.md'), '# Big\n' + 'x'.repeat(300 * 1024));
  const outside = await mkdtemp(join(tmpdir(), 'gubern-front94-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'external.md'), '# External\n' + SENTINEL + '\n');
  await symlink(outside, join(fixture.workspaceRoot, 'docs', 'linked-dir'));
  const { run, code } = await runArgs(fixture, ['workspace', 'inspect', 'firmvs']);
  assert.equal(code, 0, run.output().stderr);
  assert.equal(run.output().stdout.includes(SENTINEL), false);
  const { manifest } = await readManifest(fixture);
  assert.equal(manifest.inventory.truncated, false);
  assert.equal(manifest.inventory.skipped_large_files, 1);
  assert.ok(manifest.inventory.skipped_symlinks >= 1);
  const paths = manifest.context_files.map((file: any) => file.path);
  assert.ok(paths.includes('docs/orig.md') && paths.includes('docs/alias.md'), paths.join(','));
  assert.equal(paths.includes('docs/big.md'), false);
  assert.equal(paths.some((path: string) => path.includes('linked-dir')), false);
});

test('workspace inspect refuses when the configured root is not a directory, without state', async (t) => {
  const fixture = await makeFixture(t);
  const fileRoot = capture(fixture.root, { GUBERN_WORKSPACE_FIRMVS: join(fixture.workspaceRoot, 'AGENTS.md') });
  const before = await snapshotTree(fixture.root);
  const code = await runCli(['workspace', 'inspect', 'firmvs'], fileRoot.io);
  assert.notEqual(code, 0);
  assert.equal(fileRoot.output().stdout, '');
  assert.deepEqual(await snapshotTree(fixture.root), before);
});

// ---- workspace context ----

test('workspace context: healthy selection emits JSON and records the retrieval event', async (t) => {
  const fixture = await makeFixture(t);
  const { run, code } = await runArgs(fixture, ['workspace', 'context', 'firmvs', '--file', 'docs/guide.md']);
  assert.equal(code, 0, run.output().stderr);
  const bundle = JSON.parse(run.output().stdout);
  assert.equal(bundle.files.length, 1);
  assert.equal(bundle.files[0].path, 'docs/guide.md');
  assert.match(bundle.files[0].source_ref, /^firmvs:docs\/guide\.md@sha256:[0-9a-f]{64}$/);
  assert.match(await ledgerText(fixture), /workspace\.context\.retrieved/);
});

test('workspace context refuses invalid selections with empty stdout and no state', async (t) => {
  const fixture = await makeFixture(t);
  await writeFile(join(fixture.workspaceRoot, 'docs', 'bad.md'),
    Buffer.from('# Bad\nvalue \xff\n', 'latin1'));
  await writeFile(join(fixture.workspaceRoot, 'docs', 'big64.md'), '# Big\n' + 'y'.repeat(70 * 1024));
  const vectors: readonly (readonly string[])[] = [
    ['workspace', 'context', 'firmvs', '--file', 'docs/bad.md'],
    ['workspace', 'context', 'firmvs', '--file', 'docs/guide.md', '--file', 'docs/guide.md'],
    ['workspace', 'context', 'firmvs', '--file', 'docs/nope.md'],
    ['workspace', 'context', 'firmvs', '--file', 'docs/big64.md'],
    ['workspace', 'context', 'firmvs'],
  ];
  for (const args of vectors) {
    const before = await snapshotTree(fixture.root);
    const { run, code } = await runArgs(fixture, args);
    assert.notEqual(code, 0, args.join(' ') + ' aceito: ' + run.output().stdout);
    assert.equal(run.output().stdout, '');
    assert.deepEqual(await snapshotTree(fixture.root), before);
  }
});

test('workspace context: shape-invalid selections refuse before discovery runs (front 96)', async (t) => {
  if (process.platform !== 'linux' || process.getuid?.() === 0) return t.skip('Linux non-root only');
  const fixture = await makeFixture(t);
  // Root unreadable: discovery would fail on readdir(root) before any
  // selection check. A shape diagnostic therefore proves the shape
  // validation now runs before the scan (membership/size still need it).
  await chmod(fixture.workspaceRoot, 0o000);
  const vectors: readonly (readonly [readonly string[], RegExp])[] = [
    [['workspace', 'context', 'firmvs'], /Informe ao menos um --file/],
    [['workspace', 'context', 'firmvs', '--file', 'docs/guide.md', '--file', 'docs/guide.md'], /Não repita o mesmo caminho/],
    [['workspace', 'context', 'firmvs',
      '--file', 'docs/a.md', '--file', 'docs/b.md', '--file', 'docs/c.md', '--file', 'docs/d.md',
      '--file', 'docs/e.md', '--file', 'docs/f.md', '--file', 'docs/g.md', '--file', 'docs/h.md',
      '--file', 'docs/i.md', '--file', 'docs/j.md', '--file', 'docs/k.md'], /limite é de 10 arquivos/],
    [['workspace', 'context', 'firmvs', '--file', '../outside.md'], /Caminho inválido/],
    [['workspace', 'context', 'firmvs', '--file', '/absolute.md'], /Caminho inválido/],
    [['workspace', 'context', 'firmvs', '--file', 'docs\\win.md'], /Caminho inválido/],
    [['workspace', 'context', 'firmvs', '--file', 'docs/./guide.md'], /Caminho inválido/],
    [['workspace', 'context', 'firmvs', '--file', ' docs/guide.md'], /Caminho inválido/],
    [['workspace', 'context', 'firmvs', '--file', 'docs/my-secret-notes.md'], /Arquivos sensíveis/],
    [['workspace', 'context', 'firmvs', '--file', 'docs/guide.exe'], /Somente arquivos textuais/],
  ];
  try {
    for (const [args, pattern] of vectors) {
      const { run, code } = await runArgs(fixture, args);
      assert.notEqual(code, 0, args.join(' ') + ' aceito sob raiz ilegível');
      assert.equal(run.output().stdout, '', args.join(' ') + ' emitiu stdout');
      assert.match(run.output().stderr, pattern, args.join(' ') + ' -> ' + run.output().stderr);
    }
    await assert.rejects(lstat(join(fixture.root, '.gubern')), /ENOENT/, 'estado criado sob seleção de forma inválida');
  } finally {
    await chmod(fixture.workspaceRoot, 0o755);
  }
  // Control: with the root readable again, a valid selection still works.
  const { run, code } = await runArgs(fixture, ['workspace', 'context', 'firmvs', '--file', 'docs/guide.md']);
  assert.equal(code, 0, run.output().stderr);
  assert.equal(JSON.parse(run.output().stdout).files[0].path, 'docs/guide.md');
});

test('workspace discovery: concurrent rename-swap never inventories the wrong inode (front 96)', async (t) => {
  const fixture = await makeFixture(t);
  const target = join(fixture.workspaceRoot, 'docs', 'target.md');
  const staging = join(fixture.workspaceRoot, 'swap-staging.md');
  const contentA = '# Target\n' + 'a'.repeat(32 * 1024) + '\n';
  const contentB = '# Target\n' + 'b'.repeat(32 * 1024) + '\n';
  await writeFile(target, contentA);
  const shaOf = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
  const allowed = new Set([shaOf(contentA), shaOf(contentB)]);
  // Atomic rename-swap is the reachable realpath->open race: every state
  // of the path is coherent (A or B), so a correct inventory either binds
  // one of them or degrades drift to absent + truncated. (In-place
  // rewrite can still present a coherent instant-empty file between
  // truncate and write; that residual is documented in the handoff.)
  let stop = false;
  const writer = (async () => {
    let turn = false;
    while (!stop) {
      turn = !turn;
      await writeFile(staging, turn ? contentA : contentB).catch(() => undefined);
      await rename(staging, target).catch(() => undefined);
    }
  })();
  try {
    for (let round = 0; round < 12; round += 1) {
      const manifest = await discoverWorkspace({
        id: 'firmvs', displayName: 'FIRMVS ERP', kind: 'business_operations',
        authorityDomain: 'product_workspace', policy: 'probe-policy', defaultBranch: 'main',
        contextSources: ['AGENTS.md', 'docs/**'], rootPath: fixture.workspaceRoot,
      });
      const entry = manifest.context_files.find((file) => file.path === 'docs/target.md');
      if (entry) {
        assert.ok(allowed.has(entry.sha256),
          'inventário misturou conteúdo de duas escritas: ' + entry.sha256);
        assert.equal(entry.size_bytes, Buffer.byteLength(contentA));
      } else {
        assert.equal(manifest.inventory.truncated, true,
          'alvo sumiu do inventário sem truncamento honesto');
      }
    }
  } finally {
    stop = true;
    await writer;
  }
});

test('workspace discovery: concurrent in-place writer never inventories mixed bytes (front 96 residual, C7-18)', async (t) => {
  const fixture = await makeFixture(t);
  const target = join(fixture.workspaceRoot, 'docs', 'target.md');
  const contentA = '# Target\n' + 'a'.repeat(32 * 1024) + '\n';
  const contentB = '# Target\n' + 'b'.repeat(32 * 1024) + '\n';
  await writeFile(target, contentA);
  const shaOf = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
  const allowed = new Set([shaOf(contentA), shaOf(contentB)]);
  const emptySha = shaOf('');
  // In-place rewrite (same inode, truncate+write) is the residual Frente 96
  // documented: the double-read reconference (C7-18) makes mixed bytes
  // impossible to inventory (two reads must agree byte-for-byte and re-stat
  // must not drift), degrading any straddle to absent + truncated. The one
  // coherent instant a reader cannot rule out without a prior baseline is
  // the truncate instant itself (0-byte file, sha of empty input) while the
  // writer is paused between truncate and write — indistinguishable from a
  // genuinely empty file; `workspace context` still fails closed on it by
  // SHA binding whenever the file has since been rewritten.
  let stop = false;
  const writer = (async () => {
    let turn = false;
    while (!stop) {
      turn = !turn;
      await writeFile(target, turn ? contentA : contentB).catch(() => undefined);
    }
  })();
  try {
    for (let round = 0; round < 12; round += 1) {
      const manifest = await discoverWorkspace({
        id: 'firmvs', displayName: 'FIRMVS ERP', kind: 'business_operations',
        authorityDomain: 'product_workspace', policy: 'probe-policy', defaultBranch: 'main',
        contextSources: ['AGENTS.md', 'docs/**'], rootPath: fixture.workspaceRoot,
      });
      const entry = manifest.context_files.find((file) => file.path === 'docs/target.md');
      if (entry) {
        const coherentNonEmpty = allowed.has(entry.sha256)
          && entry.size_bytes === Buffer.byteLength(contentA);
        const truncateInstant = entry.size_bytes === 0 && entry.sha256 === emptySha;
        assert.ok(coherentNonEmpty || truncateInstant,
          'inventário misturou conteúdo de duas escritas in-place: ' + entry.sha256);
      } else {
        assert.equal(manifest.inventory.truncated, true,
          'alvo sumiu do inventário sem truncamento honesto');
      }
    }
  } finally {
    stop = true;
    await writer;
  }
});

test('workspace context: hardlinked in-tree file retrieves by SHA binding (pinned control)', async (t) => {
  const fixture = await makeFixture(t);
  const original = join(fixture.workspaceRoot, 'docs', 'orig.md');
  await writeFile(original, '# Orig\nconteúdo ligado\n');
  await link(original, join(fixture.workspaceRoot, 'docs', 'alias.md'));
  const { run, code } = await runArgs(fixture, ['workspace', 'context', 'firmvs', '--file', 'docs/alias.md']);
  assert.equal(code, 0, run.output().stderr);
  const bundle = JSON.parse(run.output().stdout);
  assert.equal(bundle.files[0].path, 'docs/alias.md');
  assert.equal(bundle.files[0].content, '# Orig\nconteúdo ligado\n');
});
