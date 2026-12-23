import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FileSecretVault,
  VAULT_ROTATED_EVENT,
  createVaultKey,
} from '../src/file-secret-vault.js';
import { SecretVaultError } from '../src/secret-vault.js';
import { readEventLedger } from '../src/event-ledger.js';

// C9-02 (revisão adversarial × ADR-0050 §4): entrada adulterada falha fechada por
// entrada como `vault_unavailable` — inclusive quando a adulteração muda o TAMANHO
// decodificado da tag GCM (setAuthTag lança ERR_CRYPTO_INVALID_AUTH_TAG fora do
// try de decryptWithKey), nunca como erro cru de cripto vazando para o chamador.
// Somente cofres temporários de teste; nunca o cofre real.

const SCOPE = { grant_id: 'g1', connection_id: 'c1', workspace_id: 'gubern', domain: 'gubern_owner' } as const;

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-vault-c902-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  const keys = join(base, 'keys');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await mkdir(keys, { recursive: true, mode: 0o700 });
  const key1 = join(keys, 'key1.key');
  const key2 = join(keys, 'key2.key');
  await createVaultKey(key1, [project, state]);
  await createVaultKey(key2, [project, state]);
  return { project, state, key1, key2, vaultFile: join(state, 'vault', 'secrets.json') };
}

type AnyDoc = { version: number; entries: Record<string, Record<string, string>> };

async function tamperField(vaultFile: string, field: string, value: string): Promise<AnyDoc> {
  const doc = JSON.parse(await readFile(vaultFile, 'utf8')) as AnyDoc;
  doc.entries['webhook/alpha']![field] = value;
  await writeFile(vaultFile, JSON.stringify(doc, null, 2) + '\n');
  return doc;
}

test('C9-02: resolve com tag GCM adulterada em tamanho falha fechado como vault_unavailable (sem TypeError cru)', async (t) => {
  const { project, state, key1, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  t.after(() => vault.dispose());
  await vault.put('webhook/alpha', Buffer.from('segredo'), 'gubern', 'gubern_owner', 'owner-user');

  await tamperField(vaultFile, 'tag', 'AA=='); // 1 byte decodificado
  await assert.rejects(
    vault.resolve('webhook/alpha', SCOPE),
    (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable',
  );

  await tamperField(vaultFile, 'tag', 'AAAAAAAAAAAAAAAAAAAAAA=='); // 16 bytes errados: contrato §4
  await assert.rejects(
    vault.resolve('webhook/alpha', SCOPE),
    (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable',
  );
});

test('C9-02: rotação sobre entrada com tag adulterada em tamanho recusa com vault_unavailable, sem vault.key_rotated e sem recifrar a entrada adulterada', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  t.after(() => vault.dispose());
  await vault.put('webhook/alpha', Buffer.from('segredo'), 'gubern', 'gubern_owner', 'owner-user');
  const before = (JSON.parse(await readFile(vaultFile, 'utf8')) as AnyDoc).entries['webhook/alpha']!;

  await tamperField(vaultFile, 'tag', 'AA==');
  await assert.rejects(
    vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'vk_c902new' }),
    (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable',
  );

  const after = (JSON.parse(await readFile(vaultFile, 'utf8')) as AnyDoc).entries['webhook/alpha']!;
  assert.equal(after.ciphertext, before.ciphertext);
  assert.equal(after.tag, 'AA==');
  const events = await readEventLedger(state);
  assert.equal(events.filter((r) => r.event.event_type === VAULT_ROTATED_EVENT).length, 0);
});
