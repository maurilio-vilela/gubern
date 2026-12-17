import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  retrieveWorkspaceContext,
  validateWorkspaceContextSelectionShape,
  type ContextInventoryFile,
  type WorkspaceContextInput,
} from '../src/workspace-context.js';

// C6-14 (GUB-017): superfície direta de src/workspace-context.ts. A cobertura
// prévia era só indireta via CLI (test/workspace-config-chaos.test.ts,
// test/plan-decompose-workspace-chaos.test.ts — Frentes 94/96); nenhum teste
// importava o módulo. A sonda pré-fix provou TypeError cru (seleção/input/
// inventário estruturalmente impossíveis, now não-Date), RangeError cru
// (Date inválido), ENOENT cru com caminho absoluto da raiz e coerção aceita
// (categoria fora do conjunto, workspaceId numérico na saída tipada).
// Correção mínima fail-closed em src/workspace-context.ts; para entradas
// válidas nenhum byte muda.

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');

async function fixture(files: Record<string, string | Buffer>): Promise<{ root: string; inventory: ContextInventoryFile[] }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-workspace-context-'));
  const inventory: ContextInventoryFile[] = [];
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content);
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    inventory.push({ path, category: 'documentation', size_bytes: bytes.byteLength, sha256: sha256(bytes) });
  }
  return { root, inventory };
}

const inputFor = (root: string, inventory: ContextInventoryFile[], selectedPaths: unknown): WorkspaceContextInput => ({
  workspaceId: 'ws1',
  displayName: 'WS',
  policy: 'p',
  rootPath: root,
  discoveredFiles: inventory,
  selectedPaths: selectedPaths as string[],
  now: new Date('2026-12-17T00:00:00.000Z'),
});

const rejectsStable = async (promise: Promise<unknown>, message: RegExp): Promise<void> => {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof Error, 'erro deve ser Error estável');
    assert.ok(!(error instanceof TypeError), `TypeError cru vazou: ${String(error)}`);
    assert.ok(!(error instanceof RangeError), `RangeError cru vazou: ${String(error)}`);
    assert.match(error.message, message);
    return true;
  });
};

test('C6-14: caminho feliz direto monta o bundle com refs e redações zeradas', async () => {
  const { root, inventory } = await fixture({ 'a.md': '# Título\n', 'docs/b.txt': 'corpo\n' });
  try {
    const bundle = await retrieveWorkspaceContext(inputFor(root, inventory, ['docs/b.txt', 'a.md']));
    assert.equal(bundle.schema_version, 1);
    assert.equal(bundle.generated_at, '2026-12-17T00:00:00.000Z');
    assert.deepEqual(bundle.workspace, { id: 'ws1', display_name: 'WS', policy: 'p' });
    assert.deepEqual(bundle.files.map((file) => file.path), ['docs/b.txt', 'a.md']);
    assert.equal(bundle.files[1]!.source_ref, `ws1:a.md@sha256:${inventory[0]!.sha256}`);
    assert.equal(bundle.files[1]!.redactions, 0);
    assert.equal(bundle.total_bytes, bundle.files.reduce((sum, file) => sum + file.size_bytes, 0));
    const again = await retrieveWorkspaceContext(inputFor(root, inventory, ['docs/b.txt', 'a.md']));
    assert.deepEqual(again, bundle);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('C6-14: forma da seleção estruturalmente impossível falha fechada, nunca TypeError', async () => {
  const stable = (value: unknown): void => {
    assert.throws(
      () => validateWorkspaceContextSelectionShape(value as string[]),
      (error: unknown) => {
        assert.ok(error instanceof Error && !(error instanceof TypeError), `erro cru: ${String(error)}`);
        return true;
      },
    );
  };
  stable(null);
  stable(undefined);
  stable('a.md');
  stable(42);
  stable([123]);
  stable([{ toString: () => 'a.md' }]);
  stable([null]);
  const sparse: string[] = [];
  sparse.length = 2;
  sparse[1] = 'a.md';
  stable(sparse);
  assert.throws(() => validateWorkspaceContextSelectionShape([]), /ao menos um --file/);
  assert.throws(
    () => validateWorkspaceContextSelectionShape(Array.from({ length: 11 }, (_, i) => `f${i}.md`)),
    /limite é de 10 arquivos/,
  );
  assert.throws(() => validateWorkspaceContextSelectionShape(['a.md', 'a.md']), /Não repita/);
});

test('C6-14: caminhos hostis e sensíveis são recusados na forma, antes de qualquer leitura', () => {
  for (const bad of ['../x.md', '/abs.md', 'a//b.md', 'a/./b.md', 'a/../b.md', 'a.md ', ' a.md', 'a\\b.md', '.env', 'x-secret.md', 'token.txt', 'cert.pem', 'foto.png', 'semextensao']) {
    assert.throws(
      () => validateWorkspaceContextSelectionShape([bad]),
      (error: unknown) => error instanceof Error && !(error instanceof TypeError),
      bad,
    );
  }
  assert.doesNotThrow(() => validateWorkspaceContextSelectionShape(['a.md', 'docs/b.yaml']));
});

test('C6-14: entrada estruturalmente impossível falha fechada sem erro cru', async () => {
  const { root, inventory } = await fixture({ 'a.md': 'x\n' });
  try {
    const base = inputFor(root, inventory, ['a.md']);
    await rejectsStable(retrieveWorkspaceContext(null as unknown as WorkspaceContextInput), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, workspaceId: 7 } as unknown as WorkspaceContextInput), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, rootPath: 42 } as unknown as WorkspaceContextInput), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, rootPath: '   ' }), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, discoveredFiles: null } as unknown as WorkspaceContextInput), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, now: new Date('invalid') }), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, now: '2026-01-01' } as unknown as WorkspaceContextInput), /Entrada de recuperação de contexto inválida/);
    await rejectsStable(retrieveWorkspaceContext({ ...base, selectedPaths: 'a.md' } as unknown as WorkspaceContextInput), /ao menos um --file/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('C6-14: inventário forjado (entrada/tamanho/hash/categoria) falha fechado', async () => {
  const { root, inventory } = await fixture({ 'a.md': 'x\n' });
  try {
    const base = inputFor(root, inventory, ['a.md']);
    const forged: unknown[][] = [
      [null],
      [{ ...inventory[0], path: 42 }],
      [{ ...inventory[0], size_bytes: '2' }],
      [{ ...inventory[0], size_bytes: Number.NaN }],
      [{ ...inventory[0], size_bytes: -1 }],
      [{ ...inventory[0], size_bytes: 1.5 }],
      [{ ...inventory[0], sha256: inventory[0]!.sha256.toUpperCase() }],
      [{ ...inventory[0], sha256: 'curto' }],
      [{ ...inventory[0], sha256: 42 }],
      [{ ...inventory[0], category: 'bogus' }],
      [{ ...inventory[0] }, null],
    ];
    for (const discoveredFiles of forged) {
      await rejectsStable(
        retrieveWorkspaceContext({ ...base, discoveredFiles } as unknown as WorkspaceContextInput),
        /Inventário de contexto inválido/,
      );
    }
    await rejectsStable(
      retrieveWorkspaceContext(inputFor(root, inventory, ['fora.md'])),
      /não consta no inventário/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('C6-14: raiz ausente preserva só o código ENOENT, sem caminho absoluto na mensagem', async () => {
  const { root, inventory } = await fixture({ 'a.md': 'x\n' });
  try {
    const missing = join(root, 'nao-existe');
    await assert.rejects(
      retrieveWorkspaceContext(inputFor(missing, inventory, ['a.md'])),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal((error as { code?: unknown }).code, 'ENOENT');
        assert.ok(!error.message.includes(missing), `caminho absoluto vazou: ${error.message}`);
        assert.match(error.message, /Não foi possível localizar a raiz do workspace/);
        return true;
      },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('C6-14: tetos de 64 KiB por arquivo e 256 KiB no total, com bordas exatas', async () => {
  const exact = 'x'.repeat(64 * 1024);
  const { root, inventory } = await fixture({ 'exact.md': exact });
  try {
    const ok = await retrieveWorkspaceContext(inputFor(root, inventory, ['exact.md']));
    assert.equal(ok.files[0]!.size_bytes, 64 * 1024);
    await rejectsStable(
      retrieveWorkspaceContext(inputFor(root, [{ ...inventory[0]!, size_bytes: 64 * 1024 + 1 }], ['exact.md'])),
      /excede o limite de 64 KiB/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  const many = await fixture(Object.fromEntries(
    ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'].map((name) => [name, 'y'.repeat(60_000)]),
  ));
  try {
    await rejectsStable(
      retrieveWorkspaceContext(inputFor(many.root, many.inventory, ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'])),
      /limite total de contexto/,
    );
  } finally {
    await rm(many.root, { recursive: true, force: true });
  }
});

test('C6-14: segredos no conteúdo são redigidos e contados, sem vazar o canário', async () => {
  const canary = 'CANARY-C6-14-SECRET';
  const content = `api_key = ${canary}\nAuthorization: Bearer ${canary}.token\n-----BEGIN PRIVATE KEY-----\n${canary}\n-----END PRIVATE KEY-----\n`;
  const { root, inventory } = await fixture({ 'a.md': content });
  try {
    const bundle = await retrieveWorkspaceContext(inputFor(root, inventory, ['a.md']));
    assert.equal(bundle.files[0]!.redactions, 3);
    assert.ok(!bundle.files[0]!.content.includes(canary));
    assert.match(bundle.files[0]!.content, /\[REDACTED\]/);
    assert.match(bundle.files[0]!.content, /\[REDACTED PRIVATE KEY\]/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('C6-14: symlink para fora da raiz, conteúdo alterado, binário e UTF-8 inválido falham fechados', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'gubern-workspace-context-out-'));
  const secret = 'fora da raiz\n';
  await writeFile(join(outside, 'segredo.md'), secret);
  const { root, inventory } = await fixture({ 'a.md': 'dentro\n' });
  try {
    await symlink(join(outside, 'segredo.md'), join(root, 'link.md'));
    const symlinkInventory: ContextInventoryFile[] = [
      ...inventory,
      { path: 'link.md', category: 'documentation', size_bytes: Buffer.byteLength(secret), sha256: sha256(secret) },
    ];
    await rejectsStable(
      retrieveWorkspaceContext(inputFor(root, symlinkInventory, ['link.md'])),
      /arquivo regular|mudou durante/,
    );

    const stale = [{ ...inventory[0]!, sha256: sha256('outro conteúdo\n'), size_bytes: Buffer.byteLength('outro conteúdo\n') }];
    await rejectsStable(retrieveWorkspaceContext(inputFor(root, stale, ['a.md'])), /mudou desde o inventário/);

    const binary = await fixture({ 'bin.md': Buffer.from([0x61, 0x00, 0x62]) });
    try {
      await rejectsStable(retrieveWorkspaceContext(inputFor(binary.root, binary.inventory, ['bin.md'])), /texto válido|alterado/);
    } finally {
      await rm(binary.root, { recursive: true, force: true });
    }

    const invalidUtf8 = await fixture({ 'u.md': Buffer.from([0xff, 0xfe, 0x61]) });
    try {
      await rejectsStable(retrieveWorkspaceContext(inputFor(invalidUtf8.root, invalidUtf8.inventory, ['u.md'])), /UTF-8 válido/);
    } finally {
      await rm(invalidUtf8.root, { recursive: true, force: true });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
