import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPrivateJsonRecords } from '../src/local-records.js';

const PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;

async function fixture(t: { after: (fn: () => Promise<void>) => void }, childMode = 0o700) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-local-records-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  await mkdir(state, { mode: 0o700 });
  const child = join(state, 'recs');
  await mkdir(child, { mode: childMode });
  await chmod(child, childMode);
  return { root, state, child };
}

async function record(child: string, name: string, content: string, mode = 0o600): Promise<string> {
  const path = join(child, name);
  await writeFile(path, content, { mode });
  await chmod(path, mode);
  return path;
}

test('readPrivateJsonRecords returns valid private records and [] for a missing child directory', async (t) => {
  const { state, child } = await fixture(t);
  await record(child, 'abc.json', '{"a":1}');
  await record(child, 'def-2.json', '[1,2]');
  const records = await readPrivateJsonRecords(state, 'recs', PATTERN, 1024);
  assert.deepEqual(records.map((r) => r.id).sort(), ['abc', 'def-2']);
  await rm(child, { recursive: true, force: true });
  assert.deepEqual(await readPrivateJsonRecords(state, 'recs', PATTERN, 1024), []);
});

test('hostile child directory names fail closed instead of escaping local state', async (t) => {
  const { root, state, child } = await fixture(t);
  await record(child, 'abc.json', '{"inside":true}');
  const outside = join(root, 'outside');
  await mkdir(outside, { mode: 0o700 });
  await writeFile(join(outside, 'abc.json'), '{"x":9}', { mode: 0o600 });
  await chmod(join(outside, 'abc.json'), 0o600);
  await mkdir(join(state, 'a'), { mode: 0o700 });
  for (const hostile of ['../outside', 'a/../recs', '..', '.', '', '/etc', 'recs/', 'recs\\..\\outside']) {
    await assert.rejects(
      readPrivateJsonRecords(state, hostile, PATTERN, 1024),
      /Diretório de registros locais inválido/,
      `child=${JSON.stringify(hostile)}`,
    );
  }
});

test('a /g id pattern cannot silently drop matching records', async (t) => {
  const { state, child } = await fixture(t);
  await record(child, 'abc.json', '{"a":1}');
  await record(child, 'def.json', '{"b":2}');
  await record(child, 'ghi.json', '{"c":3}');
  const records = await readPrivateJsonRecords(state, 'recs', /^[a-z0-9][a-z0-9-]{0,47}$/g, 1024);
  assert.deepEqual(records.map((r) => r.id).sort(), ['abc', 'def', 'ghi']);
});

test('wide permissions, symlinks, hardlinks and non-files fail closed', async (t) => {
  {
    const { state, child } = await fixture(t, 0o755);
    await record(child, 'abc.json', '{}');
    await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /permissões amplas/);
  }
  {
    const { state, child } = await fixture(t);
    await record(child, 'abc.json', '{}', 0o644);
    await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /permissões amplas/);
  }
  {
    const { root, state, child } = await fixture(t);
    const target = join(root, 'target.json');
    await writeFile(target, '{"s":1}', { mode: 0o600 });
    await chmod(target, 0o600);
    await symlink(target, join(child, 'abc.json'));
    await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /inválido ou com permissões amplas/);
  }
  {
    const { state, child } = await fixture(t);
    const path = await record(child, 'abc.json', '{"h":1}');
    await link(path, join(child, 'def.json'));
    await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /inválido ou com permissões amplas/);
  }
  {
    const { state, child } = await fixture(t);
    await mkdir(join(child, 'dir1.json'), { mode: 0o700 });
    await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /inválido ou com permissões amplas/);
  }
  {
    const { root, state } = await fixture(t);
    const real = join(root, 'real');
    await mkdir(real, { mode: 0o700 });
    await writeFile(join(real, 'abc.json'), '{}', { mode: 0o600 });
    await chmod(join(real, 'abc.json'), 0o600);
    await rm(join(state, 'recs'), { recursive: true, force: true });
    await symlink(real, join(state, 'recs'), 'dir');
    await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /Diretório de registros locais inválido/);
  }
});

test('truncated, empty and invalid JSON records fail closed with a stable message', async (t) => {
  for (const content of ['{"a":', '', '{"a":1}\0', 'not json']) {
    const { state, child } = await fixture(t);
    await record(child, 'abc.json', content);
    await assert.rejects(
      readPrivateJsonRecords(state, 'recs', PATTERN, 1024),
      /Registro JSON local inválido: abc\.json\./,
    );
  }
});

test('size boundary is exact: maxBytes passes, maxBytes+1 is refused before parsing', async (t) => {
  const { state, child } = await fixture(t);
  const exact = '{"a":"' + 'x'.repeat(8) + '"}'; // 16 bytes
  assert.equal(Buffer.byteLength(exact), 16);
  await record(child, 'abc.json', exact);
  assert.equal((await readPrivateJsonRecords(state, 'recs', PATTERN, 16)).length, 1);
  await record(child, 'abc.json', exact + ' ');
  await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 16), /inválido ou com permissões amplas/);
});

test('non-JSON and non-matching names are skipped; matching corrupt siblings still fail', async (t) => {
  const { state, child } = await fixture(t);
  await record(child, 'abc.json', '{"ok":1}');
  await record(child, 'BAD_NAME.json', '{"bad":1}');
  await record(child, 'notes.txt', 'hello');
  await record(child, '.hidden.json', '{}');
  assert.deepEqual((await readPrivateJsonRecords(state, 'recs', PATTERN, 1024)).map((r) => r.id), ['abc']);
  await record(child, 'zzz.json', '{"broken":');
  await assert.rejects(readPrivateJsonRecords(state, 'recs', PATTERN, 1024), /Registro JSON local inválido: zzz\.json\./);
});

test('aggregate scan bound refuses more than 16 MiB of records', async (t) => {
  const { state, child } = await fixture(t);
  const chunk = '{"d":"' + 'x'.repeat(1024 * 1024 - 16) + '"}'; // ~1 MiB each
  for (let i = 0; i < 17; i++) await record(child, `rec-${String(i).padStart(2, '0')}.json`, chunk);
  await assert.rejects(
    readPrivateJsonRecords(state, 'recs', PATTERN, 2 * 1024 * 1024),
    /limite agregado de 16 MiB/,
  );
});
