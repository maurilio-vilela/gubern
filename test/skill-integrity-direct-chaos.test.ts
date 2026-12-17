import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { computeSkillDigest } from '../src/skill-integrity.js';

// Caos direto de `computeSkillDigest` (C7-11, GUB-017): a Frente 91 já
// cobriu esta superfície via CLI (`skill verify`) em
// test/skill-tree-chaos.test.ts — symlink, FIFO, hard link, profundidade
// excessiva, `.env`/`.envrc`/`secret`/`.ssh`/`.git`, ausências. Esta suíte
// cobre só a superfície direta que faltava: tipos impossíveis, erro cru do
// SO com caminho absoluto, formas canônicas equivalentes, variantes de nome
// sensível que escapavam do bloqueio e os limites exatos (2048 arquivos,
// 32 MiB, profundidade 16). Nenhum vetor aqui já coberto na Frente 91 é
// repetido.

async function makeSkill(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-skill-integrity-direct-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'SKILL.md'), '# Skill\n');
  return root;
}

async function rejectsStable(promise: Promise<unknown>, root?: string): Promise<Error> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, 'deveria rejeitar com Error');
  assert.ok(!(caught instanceof TypeError), 'não deveria vazar TypeError cru: ' + caught.message);
  assert.doesNotMatch(caught.message, /(ENOENT|EACCES|ENOTDIR|ERR_INVALID_ARG)/, 'vazou código cru do SO: ' + caught.message);
  if (root) assert.ok(!caught.message.includes(root), 'vazou caminho absoluto: ' + caught.message);
  return caught;
}

test('tipos impossíveis e strings hostis rejeitam com erro estável PT, sem caminho', async (t) => {
  const root = await makeSkill(t);
  const hostile: unknown[] = [null, undefined, 42, {}, [], true, '', 'com\0nul', join(root, 'ausente')];
  for (const value of hostile) {
    await rejectsStable(computeSkillDigest(value as string), root);
  }
});

test('formas canônicas equivalentes (barra final, .., relativo) dão o mesmo digest', async (t) => {
  const root = await makeSkill(t);
  await mkdir(join(root, 'sub'));
  const canonical = await computeSkillDigest(root);
  assert.deepEqual(await computeSkillDigest(root + '/'), canonical);
  assert.deepEqual(await computeSkillDigest(join(root, 'sub', '..')), canonical);
  assert.deepEqual(await computeSkillDigest(relative(process.cwd(), root)), canonical);
});

test('symlink no componente pai do caminho segue recusado na superfície direta', async (t) => {
  const root = await makeSkill(t);
  // O alias mora no tmpdir (pai do root), apontando para o root real.
  const linkPath = join(tmpdir(), 'gubern-skill-integrity-alias-' + process.pid);
  await symlink(root, linkPath, 'dir');
  t.after(async () => rm(linkPath, { force: true }));
  const error = await rejectsStable(computeSkillDigest(linkPath), root);
  assert.match(error.message, /sem symlinks/);
});

test('variantes de nome sensível que escapavam são bloqueadas (prod.env, .GIT, creds)', async (t) => {
  const root = await makeSkill(t);
  await writeFile(join(root, 'prod.env'), 'SEGREDO=1\n');
  assert.match((await rejectsStable(computeSkillDigest(root), root)).message, /potencialmente sensível/);
  await rm(join(root, 'prod.env'));

  await writeFile(join(root, 'Prod.ENV'), 'SEGREDO=1\n');
  assert.match((await rejectsStable(computeSkillDigest(root), root)).message, /potencialmente sensível/);
  await rm(join(root, 'Prod.ENV'));

  await mkdir(join(root, '.GIT'));
  await writeFile(join(root, '.GIT', 'config'), '[core]\n');
  assert.match((await rejectsStable(computeSkillDigest(root), root)).message, /metadados \.git/);
  await rm(join(root, '.GIT'), { recursive: true });

  await writeFile(join(root, 'my-creds.json'), '{}\n');
  assert.match((await rejectsStable(computeSkillDigest(root), root)).message, /potencialmente sensível/);
  await rm(join(root, 'my-creds.json'));
});

test('nomes benignos vizinhos não são sobre-bloqueados', async (t) => {
  const root = await makeSkill(t);
  await writeFile(join(root, 'environment.md'), 'ambiente\n');
  await writeFile(join(root, 'prod.env.md'), 'documentação\n');
  await writeFile(join(root, 'credit.md'), 'créditos\n');
  const digest = await computeSkillDigest(root);
  assert.equal(digest.file_count, 4);
});

test('arquivo/diretório ilegível vira erro estável PT sem caminho (EACCES cru não vaza)', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root ignora permissões; vetor EACCES não reproduzível');
    return;
  }
  const root = await makeSkill(t);
  await writeFile(join(root, 'locked.md'), 'x\n');
  await chmod(join(root, 'locked.md'), 0o000);
  try {
    await rejectsStable(computeSkillDigest(root), root);
  } finally {
    await chmod(join(root, 'locked.md'), 0o644);
  }

  await mkdir(join(root, 'sub'));
  await writeFile(join(root, 'sub', 'a.md'), 'x\n');
  await chmod(join(root, 'sub'), 0o000);
  try {
    await rejectsStable(computeSkillDigest(root), root);
  } finally {
    await chmod(join(root, 'sub'), 0o755);
  }
});

test('SKILL.md só em subdiretório, minúsculo ou como diretório recusa pela raiz', async (t) => {
  const subOnly = await mkdtemp(join(tmpdir(), 'gubern-skill-integrity-sub-'));
  t.after(async () => rm(subOnly, { recursive: true, force: true }));
  await mkdir(join(subOnly, 'sub'));
  await writeFile(join(subOnly, 'sub', 'SKILL.md'), '# S\n');
  assert.match((await rejectsStable(computeSkillDigest(subOnly), subOnly)).message, /SKILL\.md na raiz/);

  const lower = await mkdtemp(join(tmpdir(), 'gubern-skill-integrity-lower-'));
  t.after(async () => rm(lower, { recursive: true, force: true }));
  await writeFile(join(lower, 'skill.md'), '# S\n');
  assert.match((await rejectsStable(computeSkillDigest(lower), lower)).message, /SKILL\.md na raiz/);

  const asDir = await mkdtemp(join(tmpdir(), 'gubern-skill-integrity-dir-'));
  t.after(async () => rm(asDir, { recursive: true, force: true }));
  await mkdir(join(asDir, 'SKILL.md'));
  assert.match((await rejectsStable(computeSkillDigest(asDir), asDir)).message, /SKILL\.md na raiz/);
});

test('limite exato de 2048 arquivos é aceito e o 2049º recusa fechado', async (t) => {
  const root = await makeSkill(t); // SKILL.md conta como o 1º
  for (let index = 0; index < 2047; index += 1) {
    await writeFile(join(root, 'f' + String(index).padStart(4, '0') + '.md'), 'x\n');
  }
  const atLimit = await computeSkillDigest(root);
  assert.equal(atLimit.file_count, 2048);
  await writeFile(join(root, 'extra.md'), 'x\n');
  assert.match((await rejectsStable(computeSkillDigest(root), root)).message, /limites de arquivos ou tamanho/);
});

test('total acima de 32 MiB (arquivo esparso) recusa antes de ler', async (t) => {
  const root = await makeSkill(t); // SKILL.md = 8 bytes ('# Skill\n')
  const big = join(root, 'big.bin');
  await writeFile(big, '');
  await truncate(big, 32 * 1024 * 1024 - 8 + 1); // total 1 byte acima do teto de 32 MiB
  assert.match((await rejectsStable(computeSkillDigest(root), root)).message, /limites de arquivos ou tamanho/);
});

test('profundidade 16 é aceita e 17 recusa na borda exata', async (t) => {
  async function nested(levels: number): Promise<string> {
    const root = await makeSkill(t);
    let current = root;
    for (let level = 0; level < levels; level += 1) {
      current = join(current, 'n' + level);
      await mkdir(current);
    }
    await writeFile(join(current, 'fundo.md'), 'fundo\n');
    return root;
  }
  const okRoot = await nested(16);
  assert.equal((await computeSkillDigest(okRoot)).file_count, 2);
  const deepRoot = await nested(17);
  assert.match((await rejectsStable(computeSkillDigest(deepRoot), deepRoot)).message, /profundidade máxima/);
});

test('digest é determinístico sob ordem inversa de criação e aceita SKILL.md vazio', async (t) => {
  async function tree(reverse: boolean): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'gubern-skill-integrity-order-'));
    t.after(async () => rm(root, { recursive: true, force: true }));
    const names = reverse ? ['c.md', 'b.md', 'a.md'] : ['a.md', 'b.md', 'c.md'];
    for (const name of names) await writeFile(join(root, name), 'conteúdo ' + name + '\n');
    await writeFile(join(root, 'SKILL.md'), '');
    return root;
  }
  const first = await computeSkillDigest(await tree(false));
  const second = await computeSkillDigest(await tree(true));
  assert.deepEqual(second, first);
  assert.equal(first.file_count, 4);
  assert.equal(first.total_bytes, ['a.md', 'b.md', 'c.md'].reduce((sum, n) => sum + Buffer.byteLength('conteúdo ' + n + '\n'), 0));
});
