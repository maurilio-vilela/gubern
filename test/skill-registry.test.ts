import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, chmod, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSkillRegistry, parseSkillRegistry } from '../src/skill-registry.js';

function entry(overrides: Record<string, unknown> = {}) {
  return {
    name: 'typescript-pro', workspace_id: 'dialogix', version: '1.2.3', commit: null,
    sha256: 'a'.repeat(64), license: 'MIT', source: 'https://example.invalid/typescript-pro',
    runtimes: ['claude-code'], dependencies: [], conflicts: [], risk: 'low', scripts: false,
    status: 'proposed', approved_by: null, approved_at: null, ...overrides,
  };
}

test('skill registry accepts pinned metadata and validates related skills per workspace', () => {
  const result = parseSkillRegistry({ version: 1, skills: [
    entry({ name: 'base-skill', status: 'pinned', approved_by: 'operator', approved_at: '2026-12-12T00:00:00Z' }),
    entry({ name: 'app-skill', dependencies: ['base-skill'] }),
  ] });
  assert.equal(result[0]?.status, 'pinned');
  assert.deepEqual(result[1]?.dependencies, ['base-skill']);
});

test('skill registry rejects missing pins, unapproved pinned entries and unsafe fields', () => {
  assert.throws(() => parseSkillRegistry({ version: 1, skills: [entry({ version: null, commit: null })] }), /inválido/);
  assert.throws(() => parseSkillRegistry({ version: 1, skills: [entry({ status: 'pinned' })] }), /inválido/);
  assert.throws(() => parseSkillRegistry({ version: 1, skills: [entry({ source: 'https://user:password@example.invalid/x' })] }), /inválido/);
  assert.throws(() => parseSkillRegistry({ version: 1, skills: [entry({ dependencies: ['missing'] })] }), /skill ausente/);
  assert.throws(() => parseSkillRegistry({ version: 1, skills: [entry({ sha256: 'not-a-hash' })] }), /inválido/);
  assert.throws(() => parseSkillRegistry({ version: 1, skills: [
    entry({ name: 'first', dependencies: ['second'] }), entry({ name: 'second', dependencies: ['first'] }),
  ] }), /Dependência circular/);
});

test('skill registry requires a private regular local file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-skills-registry-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'skills.yaml');
  await writeFile(path, 'version: 1\nskills: []\n', { mode: 0o600 });
  assert.deepEqual(await loadSkillRegistry(root), []);
  await chmod(path, 0o644);
  await assert.rejects(loadSkillRegistry(root), /permissões 0600/);
});
