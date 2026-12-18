import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FileSecretVault,
  FileVaultError,
  VAULT_ROTATED_EVENT,
  VAULT_ROTATION_STARTED_EVENT,
  createVaultKey,
  generateVaultKeyId,
} from '../src/file-secret-vault.js';
import { SecretVaultError } from '../src/secret-vault.js';
import { readEventLedger } from '../src/event-ledger.js';

const SCOPE_GUBERN = { grant_id: 'g1', connection_id: 'c1', workspace_id: 'gubern', domain: 'gubern_owner' } as const;
const SCOPE_FIRMVS = { grant_id: 'g2', connection_id: 'c2', workspace_id: 'firmvs', domain: 'tenant' } as const;

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-vault-rotate-'));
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

test('v1 permanece v1 em leitura e escrita normal; primeira rotação migra v1->v2, recifra tudo, preserva chave antiga e audita só metadados', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  let nowMs = Date.parse('2026-12-17T10:00:00.000Z');
  const now = () => new Date(nowMs);

  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project, now });
  const secretA = Buffer.from('segredo-super-confidencial-alpha');
  const secretB = Buffer.from('segredo-super-confidencial-beta');
  await vault.put('webhook/alpha', Buffer.from(secretA), 'gubern', 'gubern_owner', 'owner-user');
  await vault.put('connector/beta', Buffer.from(secretB), 'firmvs', 'tenant', 'owner-user');

  // Leitura normal nunca migra v1
  assert.equal((await vault.list()).length, 2);
  assert.ok(await (await vault.resolve('webhook/alpha', SCOPE_GUBERN)).use((v) => v.equals(secretA)));
  const beforeDoc = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    version: number;
    entries: Record<string, { iv: string; ciphertext: string; created_at: string; created_by: string }>;
  };
  assert.equal(beforeDoc.version, 1);

  nowMs += 60_000;
  const result = await vault.rotateMasterKey({
    newKeyPath: key2,
    ownerId: 'owner-user',
    initialKeyId: 'vk_initial_01',
    newKeyId: 'vk_rot_02',
  });

  assert.equal(result.version, 2);
  assert.equal(result.previous_key_id, 'vk_initial_01');
  assert.equal(result.new_key_id, 'vk_rot_02');
  assert.equal(result.total_entries, 2);
  assert.equal(result.reencrypted_entries, 2);
  assert.equal(result.skipped_entries, 0);
  assert.equal(result.resumed, false);

  // Arquivo v2 no disco com 0600, novos IVs, metadados preservados
  assert.equal((await stat(vaultFile)).mode & 0o777, 0o600);
  const afterDoc = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    version: number;
    keys: Record<string, { status: string; registered_at: string; origin: string }>;
    entries: Record<string, { key_id: string; iv: string; ciphertext: string; tag: string; created_at: string; created_by: string }>;
  };
  assert.equal(afterDoc.version, 2);
  assert.equal(afterDoc.keys['vk_initial_01']?.status, 'retired');
  assert.equal(afterDoc.keys['vk_initial_01']?.origin, 'initial');
  assert.equal(afterDoc.keys['vk_rot_02']?.status, 'active');
  assert.equal(afterDoc.keys['vk_rot_02']?.origin, 'rotation');
  for (const ref of ['webhook/alpha', 'connector/beta']) {
    assert.equal(afterDoc.entries[ref]?.key_id, 'vk_rot_02');
    assert.notEqual(afterDoc.entries[ref]?.iv, beforeDoc.entries[ref]?.iv);
    assert.equal(afterDoc.entries[ref]?.created_at, beforeDoc.entries[ref]?.created_at);
    assert.equal(afterDoc.entries[ref]?.created_by, beforeDoc.entries[ref]?.created_by);
  }

  // O código NUNCA apaga nem move o arquivo da chave antiga
  assert.equal((await stat(key1)).isFile(), true);

  // Nova abertura com key2 resolve tudo e preserva v2 em put/remove
  const reopenedNew = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project, now });
  assert.ok(await (await reopenedNew.resolve('webhook/alpha', SCOPE_GUBERN)).use((v) => v.equals(secretA)));
  assert.ok(await (await reopenedNew.resolve('connector/beta', SCOPE_FIRMVS)).use((v) => v.equals(secretB)));
  await reopenedNew.put('webhook/gamma', Buffer.from('segredo-gamma'), 'gubern', 'gubern_owner', 'owner-user');
  const afterPut = JSON.parse(await readFile(vaultFile, 'utf8')) as { version: number; entries: Record<string, { key_id: string }> };
  assert.equal(afterPut.version, 2);
  assert.equal(afterPut.entries['webhook/gamma']?.key_id, 'vk_rot_02');

  // Chave antiga não resolve mais nada (com ou sem keyId)
  const reopenedOld = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project, now });
  await assert.rejects(reopenedOld.resolve('webhook/alpha', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');
  const reopenedOldTagged = await FileSecretVault.open(state, { keyPath: key1, keyId: 'vk_initial_01', projectRoot: project, now });
  await assert.rejects(reopenedOldTagged.resolve('webhook/alpha', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');

  // Auditoria no ledger: só metadados, zero segredo/chave/iv/ciphertext
  const records = await readEventLedger(state);
  const rotEvents = records.map((r) => r.event).filter((e) => e.event_type === VAULT_ROTATION_STARTED_EVENT || e.event_type === VAULT_ROTATED_EVENT);
  assert.deepEqual(rotEvents.map((e) => e.event_type), [VAULT_ROTATION_STARTED_EVENT, VAULT_ROTATED_EVENT]);
  const key1Hex = (await readFile(key1, 'utf8')).trim();
  const key2Hex = (await readFile(key2, 'utf8')).trim();
  const serializedLedger = JSON.stringify(rotEvents);
  assert.equal(serializedLedger.includes(key1Hex), false);
  assert.equal(serializedLedger.includes(key2Hex), false);
  assert.equal(serializedLedger.includes(secretA.toString('utf8')), false);
  assert.equal(serializedLedger.includes(afterDoc.entries['webhook/alpha']!.iv), false);
  assert.equal(serializedLedger.includes(afterDoc.entries['webhook/alpha']!.ciphertext), false);

  vault.dispose();
  reopenedNew.dispose();
  reopenedOld.dispose();
  reopenedOldTagged.dispose();
});

test('cofre vazio rotaciona trivialmente (v1->v2) e segunda rotação v2->v2 mantém histórico e recusa reusar key_id ou reexecutar já concluída', async (t) => {
  const { project, state, key1, key2, key3, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });

  const id1 = generateVaultKeyId();
  const id2 = generateVaultKeyId();
  const id3 = generateVaultKeyId();
  const r1 = await vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: id1, newKeyId: id2 });
  assert.equal(r1.total_entries, 0);
  assert.equal(r1.reencrypted_entries, 0);

  // Reexecutar rotação já concluída para o mesmo newKeyId recusa (§4)
  await assert.rejects(
    () => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: id2 }),
    FileVaultError,
  );

  // Grava segredo sob id2 e rotaciona para id3
  const vault2 = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  await vault2.put('a/one', Buffer.from('valor-um'), 'gubern', 'gubern_owner', 'owner-user');

  // Recusa reusar key_id aposentado (id1)
  await assert.rejects(
    () => vault2.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: id1 }),
    FileVaultError,
  );

  const r2 = await vault2.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: id3 });
  assert.equal(r2.previous_key_id, id2);
  assert.equal(r2.new_key_id, id3);
  assert.equal(r2.reencrypted_entries, 1);

  const doc = JSON.parse(await readFile(vaultFile, 'utf8')) as { keys: Record<string, { status: string }> };
  assert.equal(doc.keys[id1]?.status, 'retired');
  assert.equal(doc.keys[id2]?.status, 'retired');
  assert.equal(doc.keys[id3]?.status, 'active');

  const vault3 = await FileSecretVault.open(state, { keyPath: key3, projectRoot: project });
  assert.ok(await (await vault3.resolve('a/one', SCOPE_GUBERN)).use((v) => v.equals(Buffer.from('valor-um'))));

  // Reexecutar rotação com key2 -> key3 depois de já concluída recusa
  const staleOld = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  await assert.rejects(
    () => staleOld.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: id3 }),
    FileVaultError,
  );

  vault.dispose();
  vault2.dispose();
  vault3.dispose();
  staleOld.dispose();
});

test('pré-condições inválidas falham antes de tocar o disco ou escrever no ledger', async (t) => {
  const { base, project, state, keys, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('segredo-intacto'), 'gubern', 'gubern_owner', 'owner-user');
  const beforeBytes = await readFile(vaultFile, 'utf8');
  const beforeLedgerCount = (await readEventLedger(state)).length;

  // 1. Chave nova com permissão ampla
  await chmod(key2, 0o644);
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user' }), /0600/);
  await chmod(key2, 0o600);

  // 2. Chave nova é symlink
  const linkPath = join(keys, 'link.key');
  await symlink(key2, linkPath);
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: linkPath, ownerId: 'owner-user' }), /link simbólico/);

  // 3. Chave nova dentro do projeto
  const insideKey = join(project, 'inside.key');
  await writeFile(insideKey, 'f'.repeat(64) + '\n', { mode: 0o600 });
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: insideKey, ownerId: 'owner-user' }), /dentro do projeto/);

  // 4. Chave nova idêntica à chave antiga
  const sameCopy = join(base, 'keys', 'same.key');
  await writeFile(sameCopy, await readFile(key1, 'utf8'), { mode: 0o600 });
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: sameCopy, ownerId: 'owner-user' }), FileVaultError);

  // 5. ownerId inválido e key_id inválido
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'Bad Owner' }), SecretVaultError);
  await assert.rejects(() => vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'INVALID KEY!' }), FileVaultError);

  // Disco e ledger completamente intocados
  assert.equal(await readFile(vaultFile, 'utf8'), beforeBytes);
  assert.equal((await readEventLedger(state)).length, beforeLedgerCount);
  vault.dispose();
});

test('crash em cada janela do protocolo: pós-registro e meio da recifra (arquivo misto) recuperam de forma idempotente', async (t) => {
  const { project, state, key1, key2, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  const values = new Map<string, Buffer>([
    ['e/01', Buffer.from('primeiro-valor')],
    ['e/02', Buffer.from('segundo-valor')],
    ['e/03', Buffer.from('terceiro-valor')],
  ]);
  for (const [ref, val] of values) {
    await vault.put(ref, Buffer.from(val), 'gubern', 'gubern_owner', 'owner-user');
  }

  // Janela A: crash logo após o passo 3 (registro da nova chave, 0 recifradas)
  await assert.rejects(
    () => vault.rotateMasterKey({
      newKeyPath: key2,
      ownerId: 'owner-user',
      initialKeyId: 'vk_old',
      newKeyId: 'vk_new',
      onStepForTest: (step) => {
        if (step === 'registered') throw new Error('CRASH_AFTER_REGISTER');
      },
    }),
    /CRASH_AFTER_REGISTER/,
  );

  // Disco está v2 com 2 chaves ativas e 3 entradas ainda sob vk_old; ledger tem started sem rotated
  const afterRegister = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    version: number;
    keys: Record<string, { status: string }>;
    entries: Record<string, { key_id: string }>;
  };
  assert.equal(afterRegister.version, 2);
  assert.equal(afterRegister.keys['vk_old']?.status, 'active');
  assert.equal(afterRegister.keys['vk_new']?.status, 'active');
  assert.equal(afterRegister.entries['e/01']?.key_id, 'vk_old');

  const eventsAfterCrashA = (await readEventLedger(state)).map((r) => r.event.event_type);
  assert.equal(eventsAfterCrashA.filter((e) => e === VAULT_ROTATION_STARTED_EVENT).length, 1);
  assert.equal(eventsAfterCrashA.filter((e) => e === VAULT_ROTATED_EVENT).length, 0);

  // Janela B: retoma, recifra 1 entrada e cai no meio do passo 4 (estado misto!)
  await assert.rejects(
    () => vault.rotateMasterKey({
      newKeyPath: key2,
      ownerId: 'owner-user',
      newKeyId: 'vk_new',
      onStepForTest: (step, details) => {
        if (step === 'entry_reencrypted' && details.reencrypted === 1) {
          throw new Error('CRASH_MID_REENCRYPT');
        }
      },
    }),
    /CRASH_MID_REENCRYPT/,
  );

  const mixedDoc = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    keys: Record<string, { status: string }>;
    entries: Record<string, { key_id: string }>;
  };
  assert.equal(mixedDoc.entries['e/01']?.key_id, 'vk_new');
  assert.equal(mixedDoc.entries['e/02']?.key_id, 'vk_old');
  assert.equal(mixedDoc.entries['e/03']?.key_id, 'vk_old');

  // No estado misto, abrir sem keyId explícito nunca adivinha qual chave usar
  const ambiguous = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  await assert.rejects(ambiguous.resolve('e/01', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');
  await assert.rejects(ambiguous.resolve('e/02', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');
  await assert.rejects(ambiguous.put('e/04', Buffer.from('nope'), 'gubern', 'gubern_owner', 'owner-user'), FileVaultError);

  // Com keyId explícito, resolve APENAS entradas daquele key_id e recusa as da outra chave sem tentar cruzar
  const explicitNew = await FileSecretVault.open(state, { keyPath: key2, keyId: 'vk_new', projectRoot: project });
  assert.ok(await (await explicitNew.resolve('e/01', SCOPE_GUBERN)).use((v) => v.equals(values.get('e/01')!)));
  await assert.rejects(explicitNew.resolve('e/02', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');

  // Janela C: retoma novamente com a chave antiga e completa a rotação de forma idempotente
  const resumedVault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  const finalResult = await resumedVault.rotateMasterKey({
    newKeyPath: key2,
    ownerId: 'owner-user',
    newKeyId: 'vk_new',
  });
  assert.equal(finalResult.resumed, true);
  assert.equal(finalResult.total_entries, 3);
  assert.equal(finalResult.skipped_entries, 1);
  assert.equal(finalResult.reencrypted_entries, 2);

  const finalDoc = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    keys: Record<string, { status: string }>;
    entries: Record<string, { key_id: string }>;
  };
  assert.equal(finalDoc.keys['vk_old']?.status, 'retired');
  assert.equal(finalDoc.keys['vk_new']?.status, 'active');

  const ready = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  for (const [ref, expected] of values) {
    assert.ok(await (await ready.resolve(ref, SCOPE_GUBERN)).use((v) => v.equals(expected)));
  }

  const finalEvents = (await readEventLedger(state)).map((r) => r.event.event_type);
  assert.equal(finalEvents.filter((e) => e === VAULT_ROTATED_EVENT).length, 1);

  vault.dispose();
  ambiguous.dispose();
  explicitNew.dispose();
  resumedVault.dispose();
  ready.dispose();
});

test('adulteração de key_id (desconhecido ou retired) falha fechado por entrada e recusa rotação antes de tocar o disco', async (t) => {
  const { project, state, key1, key2, key3, vaultFile } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('segredo-1'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.put('a/two', Buffer.from('segredo-2'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_1', newKeyId: 'vk_2' });

  const original = await readFile(vaultFile, 'utf8');
  const v2 = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });

  // Caso 1: entrada aponta para key_id desconhecido
  const tamperedUnknown = JSON.parse(original) as { entries: Record<string, { key_id: string }> };
  tamperedUnknown.entries['a/one']!.key_id = 'vk_fantasma';
  const tamperedUnknownJson = JSON.stringify(tamperedUnknown, null, 2) + '\n';
  await writeFile(vaultFile, tamperedUnknownJson, { mode: 0o600 });

  await assert.rejects(v2.resolve('a/one', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');
  // A outra entrada íntegra segue resolvendo normalmente (fail-closed por entrada, §4)
  assert.ok(await (await v2.resolve('a/two', SCOPE_GUBERN)).use((v) => v.equals(Buffer.from('segredo-2'))));
  // Mas rotação recusa pré-condição sem alterar disco
  await assert.rejects(() => v2.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: 'vk_3' }), FileVaultError);
  assert.equal(await readFile(vaultFile, 'utf8'), tamperedUnknownJson);

  // Caso 2: entrada aponta para key_id retired (mesmo se a chave em memória fosse vk_1)
  const tamperedRetired = JSON.parse(original) as { entries: Record<string, { key_id: string }> };
  tamperedRetired.entries['a/one']!.key_id = 'vk_1';
  const tamperedRetiredJson = JSON.stringify(tamperedRetired, null, 2) + '\n';
  await writeFile(vaultFile, tamperedRetiredJson, { mode: 0o600 });

  await assert.rejects(v2.resolve('a/one', SCOPE_GUBERN), (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable');
  await assert.rejects(() => v2.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: 'vk_3' }), FileVaultError);
  assert.equal(await readFile(vaultFile, 'utf8'), tamperedRetiredJson);

  vault.dispose();
  v2.dispose();
});

test('durante a rotação, resolve/put/remove e segunda rotação falham fechado imediatamente sem enfileirar', async (t) => {
  const { project, state, key1, key2, key3 } = await setup(t);
  const vault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  const peer = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await vault.put('a/one', Buffer.from('segredo-1'), 'gubern', 'gubern_owner', 'owner-user');

  let releasePause!: () => void;
  let enteredPause!: () => void;
  const paused = new Promise<void>((resolve) => { enteredPause = resolve; });
  const gate = new Promise<void>((resolve) => { releasePause = resolve; });

  const rotationPromise = vault.rotateMasterKey({
    newKeyPath: key2,
    ownerId: 'owner-user',
    initialKeyId: 'vk_1',
    newKeyId: 'vk_2',
    onStepForTest: async (step) => {
      if (step === 'registered') {
        enteredPause();
        await gate;
      }
    },
  });

  await paused;
  try {
    await assert.rejects(
      () => peer.resolve('a/one', SCOPE_GUBERN),
      (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable',
    );
    await assert.rejects(
      () => peer.put('a/two', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user'),
      /rotação/i,
    );
    await assert.rejects(
      () => peer.remove('a/one', 'owner-user'),
      /rotação/i,
    );
    await assert.rejects(
      () => peer.rotateMasterKey({ newKeyPath: key3, ownerId: 'owner-user', newKeyId: 'vk_3' }),
      /rotação/i,
    );
  } finally {
    releasePause();
  }

  const finished = await rotationPromise;
  assert.equal(finished.reencrypted_entries, 1);

  const reopened = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  assert.ok(await (await reopened.resolve('a/one', SCOPE_GUBERN)).use((v) => v.equals(Buffer.from('segredo-1'))));
  vault.dispose();
  peer.dispose();
  reopened.dispose();
});

test('chave antiga errada durante a recifra falha fechado sem corromper entradas e sem emitir vault.key_rotated; retomada com a chave certa conclui', async (t) => {
  const { project, state, key1, key2, key3, vaultFile } = await setup(t);
  const realVault = await FileSecretVault.open(state, { keyPath: key1, projectRoot: project });
  await realVault.put('a/one', Buffer.from('segredo-protegido'), 'gubern', 'gubern_owner', 'owner-user');

  // Abre com key3 (chave errada) e tenta rotacionar para key2
  const wrongVault = await FileSecretVault.open(state, { keyPath: key3, projectRoot: project });
  await assert.rejects(
    () => wrongVault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', initialKeyId: 'vk_1', newKeyId: 'vk_2' }),
    (e: unknown) => e instanceof SecretVaultError && e.reason === 'vault_unavailable',
  );

  const midEvents = (await readEventLedger(state)).map((r) => r.event.event_type);
  assert.equal(midEvents.filter((e) => e === VAULT_ROTATION_STARTED_EVENT).length, 1);
  assert.equal(midEvents.filter((e) => e === VAULT_ROTATED_EVENT).length, 0);

  // A entrada no disco permanece intacta sob vk_1 e a retomada com key1 (chave certa) conclui
  const midDoc = JSON.parse(await readFile(vaultFile, 'utf8')) as { entries: Record<string, { key_id: string }> };
  assert.equal(midDoc.entries['a/one']?.key_id, 'vk_1');

  const resumed = await realVault.rotateMasterKey({ newKeyPath: key2, ownerId: 'owner-user', newKeyId: 'vk_2' });
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.reencrypted_entries, 1);

  const reopened = await FileSecretVault.open(state, { keyPath: key2, projectRoot: project });
  assert.ok(await (await reopened.resolve('a/one', SCOPE_GUBERN)).use((v) => v.equals(Buffer.from('segredo-protegido'))));

  realVault.dispose();
  wrongVault.dispose();
  reopened.dispose();
});
