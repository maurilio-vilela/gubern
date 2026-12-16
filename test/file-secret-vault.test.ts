import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { inspect } from 'node:util';
import { join } from 'node:path';
import { FileSecretVault, createVaultKey, FileVaultError } from '../src/file-secret-vault.js';
import { SecretVaultError } from '../src/secret-vault.js';
import { readEventLedger } from '../src/event-ledger.js';

const SCOPE = { grant_id: 'daily-brief', connection_id: 'routine-webhook', workspace_id: 'gubern', domain: 'gubern_owner' } as const;

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-file-vault-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  const keys = join(base, 'keys');
  await mkdir(state, { recursive: true });
  await mkdir(keys, { mode: 0o700 });
  const keyPath = join(keys, 'vault.key');
  await createVaultKey(keyPath, [project]);
  return { base, project, state, keyPath };
}

test('stores values encrypted, resolves them only in scope and only through a redacted lease', async (t) => {
  const { project, state, keyPath } = await setup(t);
  assert.equal((await stat(keyPath)).mode & 0o777, 0o600);
  const vault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  const value = await vault.generate('routine-webhook/daily-brief', 'gubern', 'gubern_owner', 'owner-user');
  assert.equal(value.length, 32);

  const raw = await readFile(join(state, 'vault', 'secrets.json'), 'utf8');
  assert.ok(!raw.includes(value.toString('hex')) && !raw.includes(value.toString('base64')), 'no plaintext at rest');
  assert.equal((await stat(join(state, 'vault', 'secrets.json'))).mode & 0o777, 0o600);

  const lease = await vault.resolve('routine-webhook/daily-brief', SCOPE);
  assert.ok(await lease.use((v) => v.equals(value)));
  assert.equal(JSON.stringify(lease).includes(value.toString('hex')), false);
  assert.match(inspect(lease), /redacted/);

  // Outro processo (novo cofre, mesma chave) resolve; escopo diferente não.
  const other = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  assert.ok(await (await other.resolve('routine-webhook/daily-brief', SCOPE)).use((v) => v.equals(value)));
  await assert.rejects(other.resolve('routine-webhook/daily-brief', { ...SCOPE, workspace_id: 'firmvs' }), (e: SecretVaultError) => e.reason === 'scope_denied');
  await assert.rejects(other.resolve('routine-webhook/daily-brief', { ...SCOPE, domain: 'tenant' }), (e: SecretVaultError) => e.reason === 'scope_denied');
  await assert.rejects(other.resolve('routine-webhook/missing', SCOPE), (e: SecretVaultError) => e.reason === 'ref_not_found');

  assert.deepEqual((await vault.list()).map((e) => [e.ref, e.workspace_id, e.created_by]), [['routine-webhook/daily-brief', 'gubern', 'owner:owner-user']]);
  await assert.rejects(vault.generate('routine-webhook/daily-brief', 'gubern', 'gubern_owner', 'owner-user'), /Já existe/);

  await vault.remove('routine-webhook/daily-brief', 'owner-user');
  await assert.rejects(vault.resolve('routine-webhook/daily-brief', SCOPE), (e: SecretVaultError) => e.reason === 'ref_not_found');
  const events = (await readEventLedger(state)).map((r) => r.event);
  assert.deepEqual(events.map((e) => e.event_type), ['vault.entry_stored', 'vault.entry_removed']);
  assert.ok(!JSON.stringify(events).includes(value.toString('hex')), 'ledger has metadata only');

  vault.dispose();
  await assert.rejects(vault.generate('x', 'gubern', 'gubern_owner', 'owner-user'), (e: SecretVaultError) => e.reason === 'vault_unavailable');
});

test('a wrong key or a moved/tampered entry never yields a value', async (t) => {
  const { base, project, state, keyPath } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  await vault.put('a/one', Buffer.from('first-value'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.put('a/two', Buffer.from('second-value'), 'firmvs', 'gubern_owner', 'owner-user');

  const otherKey = join(base, 'keys', 'other.key');
  await createVaultKey(otherKey, [project]);
  const wrong = await FileSecretVault.open(state, { keyPath: otherKey, projectRoot: project });
  await assert.rejects(wrong.resolve('a/one', SCOPE), (e: SecretVaultError) => e.reason === 'vault_unavailable');

  // Copiar o texto cifrado de uma entrada para outra (mesmo workspace no rótulo) falha pelo AAD.
  const file = join(state, 'vault', 'secrets.json');
  const doc = JSON.parse(await readFile(file, 'utf8'));
  doc.entries['a/one'] = { ...doc.entries['a/two'], workspace_id: 'gubern' };
  await writeFile(file, JSON.stringify(doc), { mode: 0o600 });
  await assert.rejects(vault.resolve('a/one', SCOPE), (e: SecretVaultError) => e.reason === 'vault_unavailable');

  await chmod(file, 0o644);
  await assert.rejects(vault.list(), FileVaultError);
});

test('the master key must be private, the right format and outside the project and state', async (t) => {
  const { base, project, state, keyPath } = await setup(t);
  await assert.rejects(FileSecretVault.open(state, { keyPath: '', projectRoot: project }), /GUBERN_VAULT_KEY_FILE/);
  await assert.rejects(FileSecretVault.open(state, { keyPath: 'relative.key', projectRoot: project }), /GUBERN_VAULT_KEY_FILE/);

  await chmod(keyPath, 0o640);
  await assert.rejects(FileSecretVault.open(state, { keyPath, projectRoot: project }), /0600/);
  await chmod(keyPath, 0o600);

  const link = join(base, 'keys', 'link.key');
  await symlink(keyPath, link);
  await assert.rejects(FileSecretVault.open(state, { keyPath: link, projectRoot: project }), /link simbólico/);

  const short = join(base, 'keys', 'short.key');
  await writeFile(short, 'abcd\n', { mode: 0o600 });
  await assert.rejects(FileSecretVault.open(state, { keyPath: short, projectRoot: project }), /32 bytes/);

  await assert.rejects(createVaultKey(join(project, 'vault.key'), [project]), /dentro do projeto/);
  const inside = join(project, 'inside.key');
  await writeFile(inside, 'a'.repeat(64) + '\n', { mode: 0o600 });
  await assert.rejects(FileSecretVault.open(state, { keyPath: inside, projectRoot: project }), /dentro do projeto/);
  await assert.rejects(createVaultKey(keyPath, [project]), /sobrescrita/);
});
