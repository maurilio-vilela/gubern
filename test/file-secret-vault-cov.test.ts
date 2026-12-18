// AUTO-20 (inventário nº 3, GUB-017): ramos não cobertos de
// src/file-secret-vault.ts pinados diretamente, SOMENTE TESTES
// (nenhum src/ tocado; módulo GUB-012 sob gate — chaves só geradas em
// diretório temporário). Medição da Frente 196-AUTO: 93,69% de linhas
// na união; re-medição nas suítes exercitantes sobre esta árvore:
// 93,69%, faixas JS residuais 73-74, 102, 134-135, 238-242, 268-272,
// 381-382, 440-445, 468-472, 490-494, 497, 531-532, 577-578, 607-608,
// 624-625, 629, 640-643.
//
// Resíduos honestos (sem gancho determinístico; comportamento
// fail-closed pinado pela superfície equivalente):
// - JS 381-382 (inconsistência pós-recifra "ainda há entradas fora da
//   nova chave"): morto por invariante — o passo 4 recifra em memória
//   toda entrada do snapshot cujo key_id != newKeyId antes de qualquer
//   escrita, e nenhuma mutação externa alcança o snapshot (o gancho
//   onStepForTest só recebe contadores); ao fim do passo 4 toda entrada
//   do working está sob a nova chave por construção.
// - Corpo do while de colisão de newKeyId gerado (JS 443-444): gerar
//   de novo o mesmo id já sorteado como previousKeyId exigiria
//   controlar randomBytes(8) do gerador interno (probabilidade 2^-64
//   por sorteio, sem injeção); o ramo de colisão com newKeyId
//   explícito (440-442) está pinado abaixo.
// - JS 640-643 (catch de write/sync do arquivo temporário em write()):
//   o handle só está aberto entre o open O_EXCL privado e o close; a
//   falha de write/sync após o open não tem gatilho determinístico
//   (diretório somente leitura falha antes, no open, fora do try).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FileSecretVault,
  FileVaultError,
  createVaultKey,
  loadVaultKey,
} from '../src/file-secret-vault.js';
import { SecretVaultError } from '../src/secret-vault.js';
import { readEventLedger } from '../src/event-ledger.js';

const SCOPE = { grant_id: 'g1', connection_id: 'c1', workspace_id: 'gubern', domain: 'gubern_owner' } as const;

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-file-vault-cov-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  const keys = join(base, 'keys');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await mkdir(keys, { recursive: true, mode: 0o700 });
  const key1 = join(keys, 'key1.key');
  const key2 = join(keys, 'key2.key');
  const key3 = join(keys, 'key3.key');
  await createVaultKey(key1, [project, state]);
  await createVaultKey(key2, [project, state]);
  await createVaultKey(key3, [project, state]);
  return { base, project, state, keys, key1, key2, key3, vaultFile: join(state, 'vault', 'secrets.json') };
}

async function craftVaultFile(vaultFile: string, doc: unknown): Promise<string> {
  const text = JSON.stringify(doc, null, 2) + '\n';
  await mkdir(join(vaultFile, '..'), { recursive: true, mode: 0o700 });
  await writeFile(vaultFile, text, { mode: 0o600 });
  await chmod(vaultFile, 0o600);
  return text;
}

type AnyDoc = Record<string, any>;

test('loadVaultKey: caminho absoluto inexistente vira erro estável PT; createVaultKey sem diretório pai relança o erro cru do SO', async (t) => {
  const { base, project, state, keys } = await setup(t);
  const missing = join(keys, 'missing.key');
  await assert.rejects(loadVaultKey(missing, [project]), (e: unknown) =>
    e instanceof FileVaultError && /não encontrada em GUBERN_VAULT_KEY_FILE/.test((e as Error).message));
  await assert.rejects(FileSecretVault.open(state, { keyPath: missing, projectRoot: project }), FileVaultError);

  // open('wx') fora de EEXIST relança o erro cru (contrato atual pinado, sem embrulho)
  await assert.rejects(createVaultKey(join(base, 'no-such-dir', 'k.key'), [project]), (e: unknown) =>
    !(e instanceof FileVaultError) && (e as NodeJS.ErrnoException).code === 'ENOENT');
});

test('open com keyId inválido (formato, não-string) recusa antes de ler a chave', async (t) => {
  const { project, state, key1 } = await setup(t);
  await assert.rejects(FileSecretVault.open(state, { keyPath: key1, keyId: 'BAD KEY!', projectRoot: project }),
    (e: unknown) => e instanceof FileVaultError && /Identificador key_id/.test((e as Error).message));
  await assert.rejects(FileSecretVault.open(state, { keyPath: key1, keyId: 42 as unknown as string, projectRoot: project }), FileVaultError);
  await assert.rejects(FileSecretVault.open(state, { keyPath: key1, keyId: null as unknown as string, projectRoot: project }), FileVaultError);
  // keyId válido abre normalmente
  const ok = await FileSecretVault.open(state, { keyPath: key1, keyId: 'vk_ok_1', projectRoot: project });
  ok.dispose();
});

test('remove em arquivo v2 apaga a entrada preservando version/keys e audita só metadados', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('valor-um'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.put('a/two', Buffer.from('valor-dois'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_1', newKeyId: 'vk_2' });

  const v2 = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  await v2.remove('a/one', 'owner-user');
  assert.deepEqual((await v2.list()).map((e) => [e.ref, e.key_id]), [['a/two', 'vk_2']]);
  await assert.rejects(v2.resolve('a/one', SCOPE), (e: unknown) => e instanceof SecretVaultError && e.reason === 'ref_not_found');
  assert.ok(await (await v2.resolve('a/two', SCOPE)).use((v) => v.equals(Buffer.from('valor-dois'))));

  const doc = JSON.parse(await readFile(vaultFile, 'utf8')) as AnyDoc;
  assert.equal(doc.version, 2);
  assert.equal(doc.keys['vk_2']?.status, 'active');
  assert.equal(doc.keys['vk_1']?.status, 'retired');
  assert.equal(doc.entries['a/one'], undefined);

  const events = (await readEventLedger(state)).map((r) => r.event.event_type);
  assert.equal(events.filter((e) => e === 'vault.entry_removed').length, 1);
  vault.dispose();
  v2.dispose();
});

test('rotateMasterKey: initialKeyId/currentKeyId inválidos (formato e não-string) recusam sem tocar disco nem ledger', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('segredo-intacto'), 'gubern', 'gubern_owner', 'owner-user');
  const beforeBytes = await readFile(vaultFile, 'utf8');
  const beforeLedger = (await readEventLedger(state)).length;

  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'BAD KEY!' }),
    (e: unknown) => e instanceof FileVaultError && /initialKeyId/.test((e as Error).message));
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 7 as unknown as string }), FileVaultError);
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', currentKeyId: 'BAD KEY!' }),
    (e: unknown) => e instanceof FileVaultError && /currentKeyId/.test((e as Error).message));
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', currentKeyId: {} as unknown as string }), FileVaultError);

  assert.equal(await readFile(vaultFile, 'utf8'), beforeBytes);
  assert.equal((await readEventLedger(state)).length, beforeLedger);
  vault.dispose();
});

test('migração v1: newKeyId explícito igual ao initialKeyId recusa antes de tocar o disco', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('segredo'), 'gubern', 'gubern_owner', 'owner-user');
  const beforeBytes = await readFile(vaultFile, 'utf8');

  await assert.rejects(
    () => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_same', newKeyId: 'vk_same' }),
    (e: unknown) => e instanceof FileVaultError && /não pode ser igual ao key_id da chave inicial/.test((e as Error).message));
  assert.equal(await readFile(vaultFile, 'utf8'), beforeBytes);
  assert.equal(JSON.parse(beforeBytes).version, 1);
  vault.dispose();
});

test('rotação v2 com chave única ativa: currentKeyId divergente e chave aberta divergente recusam com mensagens distintas', async (t) => {
  const { project, state, key1, key2, key3, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_1', newKeyId: 'vk_2' });
  const beforeBytes = await readFile(vaultFile, 'utf8');

  const v2 = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  await assert.rejects(
    () => v2.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: 'vk_3', currentKeyId: 'vk_wrong' }),
    (e: unknown) => e instanceof FileVaultError && /currentKeyId informado não corresponde à chave ativa/.test((e as Error).message));

  const taggedWrong = await FileSecretVault.open(state, { keyPath: key2, keyId: 'vk_other', projectRoot: project });
  await assert.rejects(
    () => taggedWrong.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: 'vk_3' }),
    (e: unknown) => e instanceof FileVaultError && /A chave aberta não corresponde à chave ativa/.test((e as Error).message));

  assert.equal(await readFile(vaultFile, 'utf8'), beforeBytes);
  vault.dispose();
  v2.dispose();
  taggedWrong.dispose();
});

test('estado misto (2 ativas): currentKeyId divergente e chave aberta divergente recusam; retomada correta conclui', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('valor'), 'gubern', 'gubern_owner', 'owner-user');
  await assert.rejects(() => vault.rotateMasterKey({
    newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_old', newKeyId: 'vk_new',
    onStepForTest: (step) => { if (step === 'registered') throw new Error('CRASH'); },
  }), /CRASH/);
  const mixedBytes = await readFile(vaultFile, 'utf8');

  const resumed = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await assert.rejects(
    () => resumed.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'vk_new', currentKeyId: 'vk_wrong' }),
    (e: unknown) => e instanceof FileVaultError && /chave anterior pendente de aposentadoria/.test((e as Error).message));

  const taggedNew = await FileSecretVault.open(state, { keyPath: key1, keyId: 'vk_new', projectRoot: project });
  await assert.rejects(
    () => taggedNew.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'vk_new' }),
    (e: unknown) => e instanceof FileVaultError && /chave anterior da rotação em curso/.test((e as Error).message));

  assert.equal(await readFile(vaultFile, 'utf8'), mixedBytes);

  const done = await resumed.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'vk_new' });
  assert.equal(done.resumed, true);
  vault.dispose();
  resumed.dispose();
  taggedNew.dispose();
});

test('arquivo v2 sem nenhuma chave ativa: rotação recusa estado de chaves inválido sem alterar o arquivo', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const text = await craftVaultFile(vaultFile, {
    version: 2,
    keys: { vk_retired: { status: 'retired', registered_at: '2026-12-17T10:00:00.000Z', origin: 'initial' } },
    entries: {},
  });
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await assert.rejects(
    () => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'vk_2' }),
    (e: unknown) => e instanceof FileVaultError && /Estado de chaves do cofre inválido/.test((e as Error).message));
  assert.equal(await readFile(vaultFile, 'utf8'), text);
  vault.dispose();
});

test('put em v2 com keyId da instância divergente da ativa recusa sem gravar entrada nem auditar', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_1', newKeyId: 'vk_2' });
  const beforeLedger = (await readEventLedger(state)).length;

  const taggedWrong = await FileSecretVault.open(state, { keyPath: key2, keyId: 'vk_other', projectRoot: project });
  await assert.rejects(
    () => taggedWrong.put('a/one', Buffer.from('valor'), 'gubern', 'gubern_owner', 'owner-user'),
    (e: unknown) => e instanceof FileVaultError && /A chave aberta não corresponde à chave ativa/.test((e as Error).message));

  const doc = JSON.parse(await readFile(vaultFile, 'utf8')) as AnyDoc;
  assert.equal(doc.entries['a/one'], undefined);
  assert.equal((await readEventLedger(state)).length, beforeLedger);
  vault.dispose();
  taggedWrong.dispose();
});

test('read: vault como arquivo regular (lstat ENOTDIR, não ENOENT) relança o erro cru do SO', async (t) => {
  const { project, state, key1 } = await setup(t);
  await writeFile(join(state, 'vault'), 'not-a-directory', { mode: 0o600 });
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await assert.rejects(vault.list(), (e: unknown) =>
    !(e instanceof FileVaultError) && (e as NodeJS.ErrnoException).code === 'ENOTDIR');
  vault.dispose();
});

test('read: metadado de chave inválido, entrada v2 inválida e versão desconhecida falham fechados na listagem', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('valor'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_1', newKeyId: 'vk_2' });
  const original = await readFile(vaultFile, 'utf8');
  const doc = JSON.parse(original) as AnyDoc;

  const invalid = /Arquivo do cofre inválido/;

  // (a) meta de chave com status fora do conjunto fechado
  const badStatus = structuredClone(doc) as AnyDoc;
  badStatus.keys['vk_2'].status = 'weird';
  await craftVaultFile(vaultFile, badStatus);
  await assert.rejects(vault.list(), (e: unknown) => e instanceof FileVaultError && invalid.test((e as Error).message));

  // (b) entrada v2 sem created_by
  const badEntry = structuredClone(doc) as AnyDoc;
  delete badEntry.entries['a/one'].created_by;
  await craftVaultFile(vaultFile, badEntry);
  await assert.rejects(vault.list(), (e: unknown) => e instanceof FileVaultError && invalid.test((e as Error).message));

  // (c) versão desconhecida
  const badVersion = structuredClone(doc) as AnyDoc;
  badVersion.version = 3;
  await craftVaultFile(vaultFile, badVersion);
  await assert.rejects(vault.list(), (e: unknown) => e instanceof FileVaultError && invalid.test((e as Error).message));

  // Restaurado, o arquivo íntegro volta a listar (nenhuma mutação persistiu além do craft)
  await writeFile(vaultFile, original, { mode: 0o600 });
  await chmod(vaultFile, 0o600);
  assert.equal((await vault.list()).length, 1);
  assert.equal((await stat(vaultFile)).mode & 0o777, 0o600);
  vault.dispose();
});
