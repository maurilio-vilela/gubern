import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, chmod, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterReviewerProfiles, loadReviewerProfiles, parseReviewerProfiles } from '../src/review-registry.js';

test('reviewer registry accepts identity to fixed profile mappings and rejects duplicate or extra fields', () => {
  assert.deepEqual(parseReviewerProfiles({ version: 1, reviewers: [
    { id: 'independent-reviewer', workspace_id: 'firmvs', profile_id: 'review-worker' },
  ] }), [{ id: 'independent-reviewer', workspace_id: 'firmvs', profile_id: 'review-worker' }]);
  assert.throws(() => parseReviewerProfiles({ version: 1, reviewers: [
    { id: 'reviewer', workspace_id: 'firmvs', profile_id: 'review-worker', command: 'npm test' },
  ] }), /campos ausentes ou não reconhecidos/);
  assert.throws(() => parseReviewerProfiles({ version: 1, reviewers: [
    { id: 'same', workspace_id: 'firmvs', profile_id: 'one' },
    { id: 'same', workspace_id: 'dialogix', profile_id: 'two' },
  ] }), /duplicada/);
});

test('review list filter is a pure workspace projection and fails closed on invalid workspace', () => {
  const reviewers = [
    { id: 'reviewer-a', workspace_id: 'firmvs', profile_id: 'review-worker' },
    { id: 'reviewer-b', workspace_id: 'firmvs', profile_id: 'security-worker' },
    { id: 'reviewer-c', workspace_id: 'dialogix', profile_id: 'review-worker' },
  ];
  assert.deepEqual(filterReviewerProfiles(reviewers), reviewers);
  assert.deepEqual(filterReviewerProfiles(reviewers, {}), reviewers);
  assert.deepEqual(filterReviewerProfiles(reviewers, { workspace_id: 'firmvs' }), reviewers.slice(0, 2));
  assert.deepEqual(filterReviewerProfiles(reviewers, { workspace_id: 'dialogix' }), reviewers.slice(2));
  assert.deepEqual(filterReviewerProfiles(reviewers, { workspace_id: 'mundo' }), []);
  assert.deepEqual(filterReviewerProfiles([], { workspace_id: 'firmvs' }), []);
  assert.throws(() => filterReviewerProfiles(reviewers, { workspace_id: 'Firmvs' }), /Filtro de workspace inválido para review list/);
  assert.throws(() => filterReviewerProfiles(reviewers, { workspace_id: '' }), /Filtro de workspace inválido para review list/);
  assert.throws(() => filterReviewerProfiles(reviewers, { workspace_id: '-firmvs' }), /Filtro de workspace inválido para review list/);
});

test('loadReviewerProfiles returns empty without state when the state directory is missing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-reviewers-missing-state-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  assert.deepEqual(await loadReviewerProfiles(join(root, '.gubern')), []);
  await assert.rejects(stat(join(root, '.gubern')));
});

test('reviewer registry requires a private local file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-review-registry-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'reviewers.yaml');
  await writeFile(path, 'version: 1\nreviewers: []\n', { mode: 0o600 });
  assert.deepEqual(await loadReviewerProfiles(root), []);
  await chmod(path, 0o644);
  await assert.rejects(loadReviewerProfiles(root), /permissões 0600/);
});
