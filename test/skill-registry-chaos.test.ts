import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterSkillEntries, loadSkillRegistry, parseSkillRegistry } from '../src/skill-registry.js';

// C6-12 (GUB-017): superfície direta de src/skill-registry.ts com objetos
// forjados em memória e condições de arquivo chamadas direto na função.
// A cobertura prévia (test/skill-registry.test.ts nominal/direta,
// test/catalogs-chaos.test.ts da Frente 91 via CLI e
// test/skill-tree-chaos.test.ts para `skill verify`) não é refeita.

function entry(overrides: Record<string, unknown> = {}) {
  return {
    name: 'base-skill', workspace_id: 'firmvs', version: '1.2.3', commit: null,
    sha256: 'a'.repeat(64), license: 'MIT', source: 'https://example.invalid/base-skill',
    runtimes: ['claude-code'], dependencies: [], conflicts: [], risk: 'low', scripts: false,
    status: 'proposed', approved_by: null, approved_at: null, ...overrides,
  };
}

const registry = (skills: unknown) => ({ version: 1, skills });

function assertStableError(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, 'esperava Error estável, veio: ' + String(error));
  assert.ok(!(error instanceof TypeError), 'TypeError cru não é aceitável: ' + error.message);
  assert.match(error.message, pattern);
  return true;
}

test('C6-12: skills esparso (buraco) falha fechado, nunca TypeError cru', () => {
  const skills: unknown[] = [entry()];
  skills.length = 2; // índice 1 é buraco
  assert.throws(
    () => parseSkillRegistry(registry(skills)),
    (error: unknown) => assertStableError(error, /Skill 1 contém campos ausentes ou não reconhecidos/),
  );
});

test('C6-12: listas de ids esparsas (buraco) são recusadas, não serializam null', () => {
  const runtimes: unknown[] = [];
  runtimes.length = 2;
  runtimes[1] = 'claude-code';
  assert.throws(
    () => parseSkillRegistry(registry([entry({ runtimes })])),
    (error: unknown) => assertStableError(error, /inválido/),
  );
  const dependencies: unknown[] = [];
  dependencies.length = 1; // só buraco
  assert.throws(
    () => parseSkillRegistry(registry([entry({ dependencies })])),
    (error: unknown) => assertStableError(error, /inválido/),
  );
  const conflicts: unknown[] = ['base-skill'];
  conflicts.length = 2; // valor + buraco
  assert.throws(
    () => parseSkillRegistry(registry([entry({ conflicts })])),
    (error: unknown) => assertStableError(error, /inválido/),
  );
});

test('C6-12: risk/status exigem string exata (sem coerção String() de array/String object)', () => {
  for (const forged of [['low'], new String('low'), ['medium']]) {
    assert.throws(
      () => parseSkillRegistry(registry([entry({ risk: forged })])),
      (error: unknown) => assertStableError(error, /inválido/),
    );
  }
  for (const forged of [['proposed'], new String('proposed'), ['approved']]) {
    assert.throws(
      () => parseSkillRegistry(registry([entry({ status: forged })])),
      (error: unknown) => assertStableError(error, /inválido/),
    );
  }
  // controle: strings exatas seguem aceitas
  const ok = parseSkillRegistry(registry([entry({ risk: 'high', status: 'deprecated' })]));
  assert.equal(ok[0]?.risk, 'high');
  assert.equal(ok[0]?.status, 'deprecated');
});

test('C6-12: parser copia as listas de ids (mutar a entrada não altera o registro)', () => {
  const runtimes = ['claude-code'];
  const dependencies: string[] = [];
  const parsed = parseSkillRegistry(registry([
    entry({ runtimes, dependencies }),
  ]));
  runtimes.push('evil-runtime');
  dependencies.push('evil-dep');
  assert.deepEqual(parsed[0]?.runtimes, ['claude-code']);
  assert.deepEqual(parsed[0]?.dependencies, []);
});

test('C6-12: fronteiras de contagem — 512 skills e cadeia longa passam, 513 falha', () => {
  const make = (count: number) => Array.from({ length: count }, (_, i) => entry({
    name: 'skill-' + i,
    dependencies: i === 0 ? [] : ['skill-' + (i - 1)],
  }));
  const parsed = parseSkillRegistry(registry(make(512)));
  assert.equal(parsed.length, 512);
  assert.throws(
    () => parseSkillRegistry(registry(make(513))),
    (error: unknown) => assertStableError(error, /Registry de skills inválido/),
  );
});

test('C6-12: filterSkillEntries falha fechado com erro estável para tipos impossíveis', () => {
  const skills = parseSkillRegistry(registry([entry()]));
  const sparse: unknown[] = [skills[0]];
  sparse.length = 2;
  const cases: Array<readonly [string, () => unknown, RegExp]> = [
    ['filtro null', () => filterSkillEntries(skills, null as never), /Skills inválidas para skill list/],
    ['filtro lista', () => filterSkillEntries(skills, [] as never), /Skills inválidas para skill list/],
    ['skills null', () => filterSkillEntries(null as never), /Skills inválidas para skill list/],
    ['skills não-lista', () => filterSkillEntries({} as never), /Skills inválidas para skill list/],
    ['entrada null', () => filterSkillEntries([null] as never, { workspace_id: 'firmvs' }), /Skills inválidas para skill list/],
    ['skills esparso', () => filterSkillEntries(sparse as never), /Skills inválidas para skill list/],
    ['workspace_id lista', () => filterSkillEntries(skills, { workspace_id: ['firmvs'] as never }), /Filtro de workspace inválido/],
    ['workspace_id número', () => filterSkillEntries(skills, { workspace_id: 123 as never }), /Filtro de workspace inválido/],
    ['workspace_id objeto toString', () => filterSkillEntries(skills, { workspace_id: { toString: () => 'firmvs' } as never }), /Filtro de workspace inválido/],
    ['workspace_id String object', () => filterSkillEntries(skills, { workspace_id: new String('firmvs') as never }), /Filtro de workspace inválido/],
  ];
  for (const [label, run, pattern] of cases) {
    assert.throws(run, (error: unknown) => assertStableError(error, pattern), label);
  }
  // controle: filtro válido continua projetando
  assert.deepEqual(filterSkillEntries(skills, { workspace_id: 'firmvs' }), skills);
  assert.deepEqual(filterSkillEntries(skills, { workspace_id: 'a'.repeat(63) }), []);
  assert.throws(
    () => filterSkillEntries(skills, { workspace_id: 'a'.repeat(64) }),
    (error: unknown) => assertStableError(error, /Filtro de workspace inválido/),
  );
});

test('C6-12: loader direto rejeita diretório impossível com erro estável sem caminho', async () => {
  for (const forged of [null, 42, {}, []] as unknown[]) {
    await assert.rejects(
      loadSkillRegistry(forged as never),
      (error: unknown) => assertStableError(error, /diretório de estado inválido/),
    );
  }
  await assert.rejects(
    loadSkillRegistry(''),
    (error: unknown) => assertStableError(error, /diretório de estado inválido/),
  );
});

test('C6-12: loader embrulha EACCES de open/lstat em erro estável sem caminho absoluto', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-skills-loader-chaos-'));
  t.after(async () => {
    await chmod(root, 0o700).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });
  const path = join(root, 'skills.yaml');
  await writeFile(path, 'version: 1\nskills: []\n', { mode: 0o200 });
  await assert.rejects(loadSkillRegistry(root), (error: unknown) => {
    assertStableError(error, /Registry de skills inválido/);
    assert.ok(!(error instanceof Error) || !error.message.includes(root), 'caminho absoluto vazou: ' + (error as Error).message);
    assert.ok(!(error instanceof Error) || !/^EACCES/.test(error.message), 'erro cru do SO vazou');
    return true;
  });
  await chmod(path, 0o600);
  await chmod(root, 0o000);
  await assert.rejects(loadSkillRegistry(root), (error: unknown) => {
    assertStableError(error, /Registry de skills inválido/);
    assert.ok(!(error instanceof Error) || !error.message.includes(root), 'caminho absoluto vazou: ' + (error as Error).message);
    return true;
  });
  await chmod(root, 0o700);
});

test('C6-12: loader pina a borda exata de 256 KiB (262144 carrega, 262145 recusa)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-skills-size-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'skills.yaml');
  const base = 'version: 1\nskills: []\n';
  const pad = (total: number) => base + '#' + 'x'.repeat(total - base.length - 2) + '\n';
  const exact = pad(256 * 1024);
  assert.equal(Buffer.byteLength(exact), 256 * 1024);
  await writeFile(path, exact, { mode: 0o600 });
  assert.deepEqual(await loadSkillRegistry(root), []);
  const over = pad(256 * 1024 + 1);
  assert.equal(Buffer.byteLength(over), 256 * 1024 + 1);
  await writeFile(path, over, { mode: 0o600 });
  await assert.rejects(
    loadSkillRegistry(root),
    (error: unknown) => assertStableError(error, /até 256 KiB/),
  );
});
