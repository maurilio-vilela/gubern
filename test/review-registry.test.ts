import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadReviewerProfiles, parseReviewerProfiles } from '../src/review-registry.js';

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

test('reviewer registry requires a private local file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-review-registry-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'reviewers.yaml');
  await writeFile(path, 'version: 1\nreviewers: []\n', { mode: 0o600 });
  assert.deepEqual(await loadReviewerProfiles(root), []);
  await chmod(path, 0o644);
  await assert.rejects(loadReviewerProfiles(root), /permissões 0600/);
});
