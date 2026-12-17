import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, open, readFile, rename, rm, stat, symlink } from 'node:fs/promises';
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

test('syncDirectory fails closed on symlinks, missing paths and files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-durable-fs-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const real = join(root, 'real');
  await mkdir(real, { mode: 0o700 });
  await symlink(real, join(root, 'linkdir'), 'dir');
  await assert.rejects(syncDirectory(join(root, 'linkdir')));
  await assert.rejects(syncDirectory(join(root, 'does-not-exist')));
  await assert.rejects(syncDirectory(''));
  await syncDirectory(real);
});

test('temp-then-rename sequence leaves complete content and no temp entry', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-durable-fs-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const temporary = join(root, '.state.json.tmp');
  const target = join(root, 'state.json');
  const handle = await open(temporary, 'wx', 0o600);
  try { await handle.writeFile('{"complete":true}\n'); await handle.sync(); }
  finally { await handle.close(); }
  await rename(temporary, target);
  await syncDirectory(root);
  assert.equal(await readFile(target, 'utf8'), '{"complete":true}\n');
  await assert.rejects(stat(temporary));
});
