import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterManagedWorktrees, listManagedWorktrees, type ManagedWorktree } from '../src/worktree-manager.js';

function record(workspaceId: string, taskId: string): ManagedWorktree {
  return {
    task_id: taskId,
    workspace_id: workspaceId,
    repository_root: '/repo',
    worktree_path: '/state/worktrees/' + workspaceId + '/' + taskId,
    branch: 'gubern/' + workspaceId + '/' + taskId,
    base_branch: 'main',
    base_commit: 'a'.repeat(40),
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

const first = record('firmvs', 'task_11111111-1111-4111-8111-111111111111');
const second = record('dialogix', 'task_22222222-2222-4222-8222-222222222222');
const third = record('firmvs', 'task_33333333-3333-4333-8333-333333333333');

test('worktree list filter selects by exact workspace preserving order and fails closed on invalid values', () => {
  const records = [first, second, third];
  assert.deepEqual(filterManagedWorktrees(records), records);
  assert.deepEqual(filterManagedWorktrees(records, {}), records);
  assert.deepEqual(filterManagedWorktrees(records, { workspace_id: 'firmvs' }), [first, third]);
  assert.deepEqual(filterManagedWorktrees(records, { workspace_id: 'dialogix' }), [second]);
  assert.deepEqual(filterManagedWorktrees(records, { workspace_id: 'mundo' }), []);
  assert.deepEqual(filterManagedWorktrees([], { workspace_id: 'firmvs' }), []);
  assert.throws(() => filterManagedWorktrees(records, { workspace_id: 'Firmvs!' }), /Filtro de workspace inválido para worktree list/);
  assert.throws(() => filterManagedWorktrees(records, { workspace_id: '' }), /Filtro de workspace inválido para worktree list/);
});

test('listManagedWorktrees returns empty without creating state when the state directory is missing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-worktree-list-empty-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  assert.deepEqual(await listManagedWorktrees(join(root, '.gubern')), []);
  assert.deepEqual(await listManagedWorktrees(join(root, 'missing', 'deep')), []);
});
