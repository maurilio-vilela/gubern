import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverWorkspace, type WorkspaceDiscoveryInput } from '../src/workspace-discovery.js';

// C7-02 (GUB-017, Bloco 7A): direct-surface hardening of
// discoverWorkspace. Coverage before this suite was only indirect via
// the CLI (test/plan-decompose-workspace-chaos.test.ts, Frentes 94/96:
// inspect/context, rename-swap race, hardlink pin) and one nominal CLI
// test — none of that is redone here. This suite pins the direct
// surface: structural impossibilities, forged identity, hostile
// patterns, raw OS errors at the root, sensitive/binary/large/depth
// edges and control bytes in derived titles.

const NOW = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
// Mounted at runtime from fragments: a high-entropy literal in source
// trips GitGuardian (false positive already seen in earlier fronts).
const SECRET = ['SEG', 'REDO', 'VA', 'ZAR', 'C7', '02'].join('-');

function assertStablePt(error: unknown, pattern: RegExp, extra?: (message: string) => void): boolean {
  assert.ok(error instanceof Error, String(error));
  assert.equal(error.constructor.name, 'Error', 'erro cru vazou: ' + error.constructor.name + ': ' + error.message);
  assert.match(error.message, pattern);
  assert.equal(/ENOENT|EACCES|ENOTDIR|TypeError|RangeError|Cannot read|not a function/.test(error.message), false, error.message);
  extra?.(error.message);
  return true;
}

function baseInput(rootPath: string, overrides: Record<string, unknown> = {}): WorkspaceDiscoveryInput {
  return {
    id: 'firmvs',
    displayName: 'FIRMVS',
    kind: 'software',
    authorityDomain: 'product_workspace',
    policy: 'probe-policy',
    defaultBranch: 'main',
    contextSources: ['AGENTS.md', 'docs/**'],
    rootPath,
    ...overrides,
  } as WorkspaceDiscoveryInput;
}

async function makeTree(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-discovery-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'docs'), { recursive: true });
  await writeFile(join(root, 'AGENTS.md'), '# Agents\nregras\n');
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\nconteúdo\n');
  return root;
}

test('superfície direta estruturalmente impossível falha com erro estável PT (nunca TypeError cru)', async (t) => {
  const root = await makeTree(t);
  const inputError = /Entrada de descoberta de workspace inválida\./;
  const cases: Array<() => Promise<unknown>> = [
    () => discoverWorkspace(null as never, NOW),
    () => discoverWorkspace(undefined as never, NOW),
    () => discoverWorkspace([] as never, NOW),
    () => discoverWorkspace('firmvs' as never, NOW),
    () => discoverWorkspace(baseInput(root, { rootPath: 123 }), NOW),
    () => discoverWorkspace(baseInput(root, { rootPath: null }), NOW),
    () => discoverWorkspace(baseInput(root, { rootPath: undefined }), NOW),
    () => discoverWorkspace(baseInput(root, { rootPath: '   ' }), NOW),
    () => discoverWorkspace(baseInput(root), null as never),
    () => discoverWorkspace(baseInput(root), '2026-01-01' as never),
    () => discoverWorkspace(baseInput(root), 0 as never),
    () => discoverWorkspace(baseInput(root), new Date(Number.NaN)),
  ];
  for (const run of cases) {
    await assert.rejects(run(), (e) => assertStablePt(e, /Entrada de descoberta de workspace inválida\.|Relógio de descoberta inválido\./));
  }
  assert.match(inputError.source, /Entrada/);
});

test('context_sources não-lista, esparso ou com elemento não-string é recusado sem coerção', async (t) => {
  const root = await makeTree(t);
  await assert.rejects(
    discoverWorkspace(baseInput(root, { contextSources: 'AGENTS.md' }), NOW),
    (e) => assertStablePt(e, /context_sources precisa ser uma lista de padrões\./),
  );
  await assert.rejects(
    discoverWorkspace(baseInput(root, { contextSources: null }), NOW),
    (e) => assertStablePt(e, /context_sources precisa ser uma lista de padrões\./),
  );
  const sparse: unknown[] = [];
  sparse.length = 2;
  sparse[1] = 'docs/**';
  for (const sources of [sparse, [123], [null], [{}], [['AGENTS.md']], [undefined]]) {
    await assert.rejects(
      discoverWorkspace(baseInput(root, { contextSources: sources }), NOW),
      (e) => assertStablePt(e, /context_sources contém um padrão inválido/),
    );
  }
  // Empty list is an honest empty inventory (registry allows it), not an error.
  const empty = await discoverWorkspace(baseInput(root, { contextSources: [] }), NOW);
  assert.equal(empty.context_files.length, 0);
  assert.equal(empty.inventory.candidate_files, 0);
  assert.equal(empty.inventory.truncated, false);
});

test('identidade forjada do workspace nunca chega ao manifesto (enums fechados, id do registry)', async (t) => {
  const root = await makeTree(t);
  const forged: Array<Record<string, unknown>> = [
    { id: 123 }, { id: undefined }, { id: null }, { id: '../evil' }, { id: 'Firmvs' },
    { id: 'a b' }, { id: 'a/b' }, { id: '-abc' }, { id: 'a'.repeat(64) }, { id: '' },
    { kind: 'bogus' }, { kind: 'SOFTWARE' }, { kind: 123 }, { kind: undefined },
    { authorityDomain: 'root' }, { authorityDomain: null }, { authorityDomain: 'PRODUCT_WORKSPACE' },
    { displayName: '' }, { displayName: '   ' }, { displayName: 42 }, { displayName: undefined },
    { policy: '' }, { policy: null }, { defaultBranch: '' }, { defaultBranch: ['main'] },
  ];
  for (const overrides of forged) {
    await assert.rejects(
      discoverWorkspace(baseInput(root, overrides), NOW),
      (e) => assertStablePt(e, /Entrada de descoberta de workspace inválida\./),
    );
  }
  // Boundary: 63-char id (registry regex {0,62} after the first char) is valid.
  const ok = await discoverWorkspace(baseInput(root, { id: 'a'.repeat(63) }), NOW);
  assert.equal(ok.workspace.id, 'a'.repeat(63));
});

test('padrões hostis e duplicados-normalizados são recusados; "./docs/**" não descobre zero em silêncio', async (t) => {
  const root = await makeTree(t);
  const hostile = [
    '/absoluto', '../x', 'docs/../segredo', 'docs\\x.md', 'docs//guide.md', '', '   ',
    '*', 'docs/*', '**', 'docs/**extra', './docs/**', 'docs/./guide.md', '.', './AGENTS.md',
  ];
  for (const pattern of hostile) {
    await assert.rejects(
      discoverWorkspace(baseInput(root, { contextSources: [pattern] }), NOW),
      (e) => assertStablePt(e, /context_sources contém um padrão inválido/),
    );
  }
  await assert.rejects(
    discoverWorkspace(baseInput(root, { contextSources: ['docs/**', 'docs/**/', 'AGENTS.md'] }), NOW),
    (e) => assertStablePt(e, /context_sources contém padrões duplicados\./),
  );
  // Controls: exact path and recursive prefix stay valid (seeds use these shapes).
  const ok = await discoverWorkspace(
    baseInput(root, { contextSources: ['AGENTS.md', 'docs/**', '.agents/skills/**'] }), NOW,
  );
  assert.deepEqual(ok.context_files.map((f) => f.path), ['AGENTS.md', 'docs/guide.md']);
});

test('erros da raiz viram erro estável PT sem caminho absoluto; raiz-arquivo mantém a mensagem própria', async (t) => {
  const root = await makeTree(t);
  await assert.rejects(
    discoverWorkspace(baseInput(join(root, 'não-existe')), NOW),
    (e) => assertStablePt(e, /A raiz configurada do workspace não pôde ser resolvida\./, (message) => {
      assert.equal(message.includes(root), false, 'caminho absoluto vazou: ' + message);
    }),
  );
  await assert.rejects(
    discoverWorkspace(baseInput(join(root, 'AGENTS.md')), NOW),
    (e) => assertStablePt(e, /^A raiz configurada do workspace não é um diretório\.$/),
  );
});

test('controle válido: manifesto determinístico byte-a-byte para a mesma árvore e relógio', async (t) => {
  const root = await makeTree(t);
  await writeFile(join(root, 'package.json'), '{"name":"x"}\n');
  const first = await discoverWorkspace(baseInput(root), NOW);
  const second = await discoverWorkspace(baseInput(root), NOW);
  assert.deepEqual(second, first);
  assert.equal(first.generated_at, '2026-01-02T03:04:05.000Z');
  assert.deepEqual(first.technology_hints, ['Node.js / JavaScript / TypeScript']);
  assert.deepEqual(first.workspace, {
    id: 'firmvs', display_name: 'FIRMVS', kind: 'software',
    authority_domain: 'product_workspace', policy: 'probe-policy', default_branch: 'main',
  });
  assert.deepEqual(first.context_files.map((f) => f.path), ['AGENTS.md', 'docs/guide.md']);
  assert.equal(first.context_files[0]?.sha256, createHash('sha256').update('# Agents\nregras\n').digest('hex'));
  assert.equal(first.context_files[0]?.title, 'Agents');
  assert.equal(first.context_files[0]?.category, 'instructions');
  assert.equal(first.context_files[1]?.category, 'documentation');
  assert.equal(first.inventory.truncated, false);
  // Concurrent scans of the same tree agree exactly.
  const [a, b] = await Promise.all([discoverWorkspace(baseInput(root), NOW), discoverWorkspace(baseInput(root), NOW)]);
  assert.deepEqual(a, b);
});

test('sensíveis, symlink, binário e não-texto são pulados sem inventariar nem vazar conteúdo', async (t) => {
  const root = await makeTree(t);
  await writeFile(join(root, 'docs', '.env'), SECRET);
  await writeFile(join(root, 'docs', '.env.local'), SECRET);
  await writeFile(join(root, 'docs', 'chave.pem'), SECRET);
  await writeFile(join(root, 'docs', 'id_rsa'), SECRET);
  await writeFile(join(root, 'docs', 'notas-token.md'), '# T\n' + SECRET + '\n');
  await writeFile(join(root, 'docs', 'binario.md'), Buffer.from([0x23, 0x00, 0x41]));
  await writeFile(join(root, 'docs', 'latin.md'), Buffer.from([0xff, 0xfe, 0x23, 0x20]));
  await writeFile(join(root, 'docs', 'imagem.bin'), Buffer.from([1, 2, 3]));
  await symlink(join(root, 'docs', 'guide.md'), join(root, 'docs', 'atalho.md'));
  const manifest = await discoverWorkspace(baseInput(root), NOW);
  const paths = manifest.context_files.map((f) => f.path);
  assert.deepEqual(paths, ['AGENTS.md', 'docs/guide.md']);
  assert.equal(manifest.inventory.skipped_sensitive_files, 5);
  assert.equal(manifest.inventory.skipped_symlinks, 1);
  assert.equal(manifest.inventory.skipped_unsupported_files, 3);
  assert.equal(JSON.stringify(manifest).includes(SECRET), false);
  assert.equal(manifest.inventory.truncated, false);
});

test('título com bytes de controle é sanitizado: ESC/BEL nunca chegam ao manifesto', async (t) => {
  const root = await makeTree(t);
  await writeFile(join(root, 'docs', 'hostil.md'), '# Título\u001b[31mVERMELHO\u0007\u007f fim\ncorpo\n');
  await writeFile(join(root, 'docs', 'longo.md'), '# ' + 'x'.repeat(300) + '\n');
  const manifest = await discoverWorkspace(baseInput(root), NOW);
  const hostile = manifest.context_files.find((f) => f.path === 'docs/hostil.md');
  assert.ok(hostile?.title, 'título ausente');
  assert.equal(/[\u0000-\u001f\u007f]/.test(hostile.title), false, JSON.stringify(hostile.title));
  assert.match(hostile.title, /Título/);
  const long = manifest.context_files.find((f) => f.path === 'docs/longo.md');
  assert.equal(long?.title?.length, 160);
});

test('limites diretos: arquivo grande, teto total e profundidade viram truncamento honesto', async (t) => {
  const root = await makeTree(t);
  await writeFile(join(root, 'docs', 'grande.md'), '# G\n' + 'x'.repeat(300 * 1024));
  const large = await discoverWorkspace(baseInput(root), NOW);
  assert.equal(large.inventory.skipped_large_files, 1);
  assert.equal(large.inventory.truncated, false);
  assert.equal(large.context_files.some((f) => f.path === 'docs/grande.md'), false);

  // Depth > 12: file at depth 15 under an allowlisted prefix is absent + truncated.
  let deep = root;
  for (let i = 0; i < 15; i += 1) {
    deep = join(deep, 'n' + i);
    await mkdir(deep);
  }
  await writeFile(join(deep, 'fundo.md'), '# Fundo\n');
  const deepManifest = await discoverWorkspace(
    baseInput(root, { contextSources: ['n0/**'] }), NOW,
  );
  assert.equal(deepManifest.context_files.some((f) => f.path.endsWith('fundo.md')), false);
  assert.equal(deepManifest.inventory.truncated, true);
});

test('teto total de bytes: o que excede 3 MiB não é inventariado e marca truncated', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-discovery-total-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'docs'), { recursive: true });
  const body = '# Pad\n' + 'x'.repeat(250 * 1024);
  for (let i = 0; i < 14; i += 1) {
    await writeFile(join(root, 'docs', 'f' + String(i).padStart(2, '0') + '.md'), body);
  }
  const manifest = await discoverWorkspace(baseInput(root, { contextSources: ['docs/**'] }), NOW);
  assert.equal(manifest.inventory.truncated, true);
  assert.ok(manifest.context_files.length >= 11 && manifest.context_files.length <= 12, String(manifest.context_files.length));
  const total = manifest.context_files.reduce((sum, f) => sum + f.size_bytes, 0);
  assert.ok(total <= 3 * 1024 * 1024, String(total));
});
