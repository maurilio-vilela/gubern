import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, open, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncDirectory } from '../src/durable-fs.js';

test('syncDirectory flushes a directory containing an atomically renamed entry', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-durable-fs-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const temporary = join(root, '.pending');
  const target = join(root, 'state.json');
  const handle = await open(temporary, 'wx', 0o600);
  try { await handle.writeFile('{"ok":true}\n'); await handle.sync(); }
  finally { await handle.close(); }
  await rename(temporary, target);
  await syncDirectory(root);
  assert.equal((await stat(target)).isFile(), true);
  await assert.rejects(syncDirectory(target));
});
