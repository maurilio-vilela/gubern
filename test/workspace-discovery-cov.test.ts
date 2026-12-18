import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverWorkspace, type WorkspaceDiscoveryInput } from '../src/workspace-discovery.js';

// AUTO-13 (GUB-017, C8-INV nº 2): direct pins for the branches of
// src/workspace-discovery.ts left uncovered after C7-02/C7-18
// (measured 91,98% of lines over the exercising suites). Only
// deterministic gaps are pinned here; the remaining uncovered ranges
// are race guards between enumeration and re-check with no injection
// hook (directory swapped to a symlink/outside path, file swapped
// between lstat/realpath/open, reread divergence) — documented as
// honest residual in Frente 195-AUTO, not pinned by concurrent loops.

const NOW = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));

function assertStablePt(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, String(error));
  assert.equal(error.constructor.name, 'Error', 'erro cru vazou: ' + error.constructor.name + ': ' + error.message);
  assert.match(error.message, pattern);
  assert.equal(/ENOENT|EACCES|ENOTDIR|TypeError|RangeError|Cannot read|not a function/.test(error.message), false, error.message);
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

async function makeRoot(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-discovery-cov-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  return root;
}

test('categoria reference: arquivo fora de instructions/skills/documentation cai no ramo final', async (t) => {
  const root = await makeRoot(t);
  await writeFile(join(root, 'notes.txt'), 'nota solta\n');
  await mkdir(join(root, 'guides', 'deep'), { recursive: true });
  await writeFile(join(root, 'guides', 'deep', 'page.md'), '# Page\nconteúdo\n');
  const manifest = await discoverWorkspace(
    baseInput(root, { contextSources: ['notes.txt', 'guides/**'] }),
    NOW,
  );
  assert.deepEqual(
    manifest.context_files.map((f) => [f.path, f.category]),
    [
      ['guides/deep/page.md', 'reference'],
      ['notes.txt', 'reference'],
    ],
  );
  assert.equal(manifest.context_files[0]?.title, 'Page');
  assert.equal(manifest.inventory.truncated, false);
});

test('raiz sem leitura: readdir da raiz falha com erro estável PT, sem caminho nem código do SO', async (t) => {
  const root = await makeRoot(t);
  await writeFile(join(root, 'AGENTS.md'), '# Agents\n');
  await chmod(root, 0o000);
  try {
    await assert.rejects(
      discoverWorkspace(baseInput(root), NOW),
      (e) => assertStablePt(e, /^A raiz configurada do workspace não pôde ser lida\.$/),
    );
  } finally {
    await chmod(root, 0o700);
  }
});

test('pai sem execução: recheck do diretório falha fechado e marca truncated sem inventar o arquivo', async (t) => {
  const root = await makeRoot(t);
  await writeFile(join(root, 'AGENTS.md'), '# Agents\nregras\n');
  await mkdir(join(root, 'inner', 'deep'), { recursive: true });
  await writeFile(join(root, 'inner', 'deep', 'note.md'), '# Note\n');
  // inner legível (readdir enumera) mas sem +x: o lstat de inner/deep no
  // recheck do walk falha EACCES e degrada para truncated, sem lançar.
  await chmod(join(root, 'inner'), 0o400);
  try {
    const manifest = await discoverWorkspace(
      baseInput(root, { contextSources: ['AGENTS.md', 'inner/**'] }),
      NOW,
    );
    assert.equal(manifest.inventory.truncated, true);
    assert.deepEqual(manifest.context_files.map((f) => f.path), ['AGENTS.md']);
    assert.equal(manifest.inventory.candidate_files, 1);
  } finally {
    await chmod(join(root, 'inner'), 0o700);
  }
});

test('teto de 400 arquivos de contexto: o 401º para a varredura e marca truncated', async (t) => {
  const root = await makeRoot(t);
  await mkdir(join(root, 'docs'));
  for (let index = 0; index < 405; index += 1) {
    const name = 'f' + String(index).padStart(3, '0') + '.md';
    await writeFile(join(root, 'docs', name), '# t\n');
  }
  const manifest = await discoverWorkspace(
    baseInput(root, { contextSources: ['docs/**'] }),
    NOW,
  );
  assert.equal(manifest.inventory.context_files, 400);
  assert.equal(manifest.inventory.truncated, true);
  assert.equal(manifest.inventory.candidate_files, 401);
  assert.equal(manifest.inventory.directories_scanned, 2);
  assert.equal(manifest.context_files[0]?.path, 'docs/f000.md');
  assert.equal(manifest.context_files[399]?.path, 'docs/f399.md');
});
