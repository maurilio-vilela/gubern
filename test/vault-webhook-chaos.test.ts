import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { inspect } from 'node:util';
import { join } from 'node:path';
import { FileSecretVault, createVaultKey, FileVaultError } from '../src/file-secret-vault.js';
import { InMemorySecretVault, SecretVaultError, UnavailableSecretVault, type SecretVault } from '../src/secret-vault.js';
import { readEventLedger } from '../src/event-ledger.js';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';
import {
  handleRoutineWebhook, signRoutineWebhook, WEBHOOK_MAX_BODY_BYTES, WEBHOOK_MAX_SKEW_MS,
  type WebhookDelivery,
} from '../src/routine-webhook.js';
import { createRoutineWebhookServer, listenLoopback } from '../src/routine-webhook-server.js';
import { getTaskPlan } from '../src/task-scheduler.js';

/**
 * C4-3 (gate GUB-012, somente testes): caos offline do cofre cifrado em arquivo (ADR-0046) e do
 * endpoint de webhook de rotinas (`gubern routine serve`, só loopback). Tudo em diretórios
 * temporários e porta efêmera em 127.0.0.1; nenhum segredo real, rede externa ou cofre do operador.
 * Qualquer vetor que demonstrar fail-open exigindo mudar `src/` deve parar esta frente (ver handoff).
 */

const SCOPE = { grant_id: 'daily-brief', connection_id: 'routine-webhook', workspace_id: 'gubern', domain: 'gubern_owner' } as const;
const SECRET = Buffer.from('a'.repeat(64));
const NOW = new Date('2026-12-16T12:00:00.000Z');
const TS = Math.floor(NOW.getTime() / 1000);

async function vaultSetup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-vault-webhook-chaos-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  const keys = join(base, 'keys');
  await mkdir(state, { recursive: true });
  await mkdir(keys, { mode: 0o700 });
  const keyPath = join(keys, 'vault.key');
  await createVaultKey(keyPath, [project]);
  const vault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  return { base, project, state, keys, keyPath, vault, file: join(state, 'vault', 'secrets.json') };
}

function definition(overrides: Partial<RoutineDefinition> = {}): RoutineDefinition {
  return {
    routine_id: 'deploy-check',
    workspace_id: 'gubern',
    schedule: null,
    time_zone: 'UTC',
    webhook_secret_ref: 'routines/deploy-check',
    created_by_type: 'owner',
    created_by: 'owner-user',
    template: {
      objective: 'Verificar o deploy notificado',
      acceptance_criteria: ['relatório de verificação'],
      constraints: ['somente leitura'],
      context_refs: [],
      risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 },
    },
    ...overrides,
  };
}

function memVault(): InMemorySecretVault {
  const v = new InMemorySecretVault();
  v.put('routines/deploy-check', SECRET, 'gubern', 'tenant');
  return v;
}

let nonceSeq = 0;
function freshNonce(): string {
  nonceSeq += 1;
  return 'nonce-' + String(nonceSeq).padStart(16, '0');
}

function delivery(overrides: Partial<WebhookDelivery> = {}, secret: Buffer = SECRET): WebhookDelivery {
  const base: WebhookDelivery = {
    routine_id: 'deploy-check',
    timestamp: String(TS),
    nonce: freshNonce(),
    body: Buffer.from('{"ref":"main"}'),
    signature: '',
    ...overrides,
  };
  return { ...base, signature: overrides.signature ?? signRoutineWebhook(secret, base.routine_id, base.timestamp, base.nonce, base.body) };
}

async function webhookState(t: test.TestContext, vault: InMemorySecretVault = memVault()) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-vault-webhook-chaos-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const state = join(base, 'state');
  await mkdir(state, { recursive: true });
  const registry = await DurableRoutineRegistry.open(state, { now: () => NOW });
  return { state, registry, vault };
}

const reasonOf = (error: unknown): string => (error instanceof SecretVaultError ? error.reason : String(error));

function flipFirst(text: string): string {
  return (text[0] === 'A' ? 'B' : 'A') + text.slice(1);
}

async function ledgerEvents(state: string) {
  return (await readEventLedger(state)).map((r) => r.event);
}

// ---------------------------------------------------------------- cofre: arquivo

test('vault chaos: corrupted file variants fail closed and are never overwritten', async (t) => {
  const { state, file, vault } = await vaultSetup(t);
  await vault.put('a/one', Buffer.from('first-value'), 'gubern', 'gubern_owner', 'owner-user');
  const original = await readFile(file, 'utf8');
  const doc = JSON.parse(original) as { entries: Record<string, Record<string, unknown>> };
  const entry = doc.entries['a/one']!;
  const variants: [string, string][] = [
    ['truncated json', original.slice(0, Math.floor(original.length / 2))],
    ['empty file', ''],
    ['not json', 'isto nao e json\n'],
    ['json scalar', '42\n'],
    ['wrong version', JSON.stringify({ version: 2, entries: doc.entries })],
    ['entries array', JSON.stringify({ version: 1, entries: [] })],
    ['entries null', JSON.stringify({ version: 1, entries: null })],
    ['entry missing tag', JSON.stringify({ version: 1, entries: { 'a/one': { workspace_id: entry.workspace_id, domain: entry.domain, iv: entry.iv, ciphertext: entry.ciphertext, created_at: entry.created_at, created_by: entry.created_by } } })],
    ['entry bogus domain', JSON.stringify({ version: 1, entries: { 'a/one': { ...entry, domain: 'root' } } })],
    ['entry non-string iv', JSON.stringify({ version: 1, entries: { 'a/one': { ...entry, iv: 42 } } })],
    ['entry bad workspace', JSON.stringify({ version: 1, entries: { 'a/one': { ...entry, workspace_id: 'Bad_Ws' } } })],
    ['oversized file', '{"version":1,"entries":{},"pad":"' + 'x'.repeat(4 * 1024 * 1024) + '"}'],
  ];
  const eventsBefore = (await ledgerEvents(state)).length;
  // JSON nem sequer parseável vaza o SyntaxError cru do parser (não FileVaultError); o ponto de
  // caos é que TODAS as operações recusam e os bytes corrompidos nunca são sobrescritos.
  const anyError = (e: unknown) => e instanceof Error;
  for (const [name, content] of variants) {
    await writeFile(file, content, { mode: 0o600 });
    await assert.rejects(vault.list(), anyError, name);
    await assert.rejects(vault.resolve('a/one', SCOPE), anyError, name);
    await assert.rejects(vault.put('a/two', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user'), anyError, name);
    await assert.rejects(vault.remove('a/one', 'owner-user'), anyError, name);
    assert.equal(await readFile(file, 'utf8'), content, name + ': corrupted bytes preserved');
  }
  assert.equal((await ledgerEvents(state)).length, eventsBefore, 'no ledger event for refused writes');
  await writeFile(file, original, { mode: 0o600 });
  assert.ok(await (await vault.resolve('a/one', SCOPE)).use((v) => v.equals(Buffer.from('first-value'))), 'restored file works');
});

test('vault chaos: bit-flips in ciphertext, tag or IV and same-scope entry swaps yield nothing', async (t) => {
  const { file, vault } = await vaultSetup(t);
  await vault.put('a/one', Buffer.from('first-value'), 'gubern', 'gubern_owner', 'owner-user');
  await vault.put('a/two', Buffer.from('second-value'), 'gubern', 'gubern_owner', 'owner-user');
  const original = await readFile(file, 'utf8');
  const doc = JSON.parse(original) as { entries: Record<string, Record<string, string>> };

  const flips: [string, (d: typeof doc) => void][] = [
    ['ciphertext flip', (d) => { d.entries['a/one']!.ciphertext = flipFirst(d.entries['a/one']!.ciphertext!); }],
    ['tag flip', (d) => { d.entries['a/one']!.tag = flipFirst(d.entries['a/one']!.tag!); }],
    ['iv flip', (d) => { d.entries['a/one']!.iv = flipFirst(d.entries['a/one']!.iv!); }],
    ['label flip workspace', (d) => { d.entries['a/one']!.workspace_id = 'firmvs'; }],
    ['label flip domain', (d) => { d.entries['a/one']!.domain = 'tenant'; }],
  ];
  for (const [name, mutate] of flips) {
    const copy = JSON.parse(original) as typeof doc;
    mutate(copy);
    await writeFile(file, JSON.stringify(copy), { mode: 0o600 });
    await assert.rejects(vault.resolve('a/one', SCOPE), (e: unknown) => e instanceof SecretVaultError, name);
    assert.ok(
      await (await vault.resolve('a/two', SCOPE)).use((v) => v.equals(Buffer.from('second-value'))),
      name + ': sibling entry unaffected',
    );
  }
  // Troca integral entre refs do mesmo escopo: o AAD amarra ref+workspace+domínio.
  const swapped = JSON.parse(original) as typeof doc;
  const tmp = swapped.entries['a/one']!;
  swapped.entries['a/one'] = swapped.entries['a/two']!;
  swapped.entries['a/two'] = tmp;
  await writeFile(file, JSON.stringify(swapped), { mode: 0o600 });
  await assert.rejects(vault.resolve('a/one', SCOPE), (e: unknown) => reasonOf(e) === 'vault_unavailable');
  await assert.rejects(vault.resolve('a/two', SCOPE), (e: unknown) => reasonOf(e) === 'vault_unavailable');
  await writeFile(file, original, { mode: 0o600 });
  assert.ok(await (await vault.resolve('a/one', SCOPE)).use((v) => v.equals(Buffer.from('first-value'))));
});

test('vault chaos: symlinked or directory secrets file and loose permissions fail closed', async (t) => {
  const { base, state, file, vault } = await vaultSetup(t);
  await vault.put('a/one', Buffer.from('first-value'), 'gubern', 'gubern_owner', 'owner-user');
  const original = await readFile(file, 'utf8');

  await chmod(file, 0o640);
  await assert.rejects(vault.resolve('a/one', SCOPE), FileVaultError);
  await chmod(file, 0o600);
  assert.ok(await (await vault.resolve('a/one', SCOPE)).use((v) => v.length > 0), '0600 restored works');

  const elsewhere = join(base, 'elsewhere.json');
  await writeFile(elsewhere, original, { mode: 0o600 });
  await rm(file);
  await symlink(elsewhere, file);
  await assert.rejects(vault.list(), FileVaultError);
  await assert.rejects(vault.put('a/two', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user'), FileVaultError);
  await rm(file);
  await writeFile(file, original, { mode: 0o600 });

  await rm(file);
  await mkdir(file);
  await assert.rejects(vault.list(), FileVaultError);
  await assert.rejects(vault.resolve('a/one', SCOPE), FileVaultError);
  await rm(file, { recursive: true });
  await writeFile(file, original, { mode: 0o600 });
  assert.ok(await (await vault.resolve('a/one', SCOPE)).use((v) => v.equals(Buffer.from('first-value'))));
  assert.ok(state.length > 0);
});

// ---------------------------------------------------------------- cofre: chave

test('vault chaos: malformed master key variants fail closed; create never overwrites', async (t) => {
  const { base, project, state, keys, vault } = await vaultSetup(t);
  await vault.put('a/one', Buffer.from('first-value'), 'gubern', 'gubern_owner', 'owner-user');
  const goodHex = (await readFile(join(keys, 'vault.key'), 'utf8')).trim();

  const variants: [string, string][] = [
    ['uppercase hex', goodHex.toUpperCase() + '\n'],
    ['double newline', goodHex + '\n\n'],
    ['63 chars', goodHex.slice(0, 63) + '\n'],
    ['65 chars', goodHex + 'a\n'],
    ['non-hex 64', 'g'.repeat(64) + '\n'],
    ['empty', ''],
    ['hex with spaces', goodHex.slice(0, 32) + ' ' + goodHex.slice(32) + '\n'],
  ];
  for (const [name, content] of variants) {
    const path = join(keys, 'variant.key');
    await writeFile(path, content, { mode: 0o600 });
    await assert.rejects(FileSecretVault.open(state, { keyPath: path, projectRoot: project }), FileVaultError, name);
  }
  await assert.rejects(
    FileSecretVault.open(state, { keyPath: keys, projectRoot: project }),
    FileVaultError,
    'directory as key path',
  );
  const insideState = join(state, 'sneaky.key');
  await writeFile(insideState, goodHex + '\n', { mode: 0o600 });
  await assert.rejects(FileSecretVault.open(state, { keyPath: insideState, projectRoot: project }), /dentro do projeto/);

  // Sem newline final é aceito (formato canônico tolerado pelo regex).
  const bare = join(keys, 'bare.key');
  await writeFile(bare, goodHex, { mode: 0o600 });
  const reopened = await FileSecretVault.open(state, { keyPath: bare, projectRoot: project });
  assert.ok(await (await reopened.resolve('a/one', SCOPE)).use((v) => v.equals(Buffer.from('first-value'))));

  const before = await readFile(join(keys, 'vault.key'), 'utf8');
  await assert.rejects(createVaultKey(join(keys, 'vault.key'), [project]), /sobrescrita/);
  assert.equal(await readFile(join(keys, 'vault.key'), 'utf8'), before, 'existing key untouched');
  assert.equal((await stat(join(keys, 'vault.key'))).mode & 0o777, 0o600);
  assert.ok(base.length > 0);
});

// ---------------------------------------------------------------- cofre: leases, escrita, concorrência

test('vault chaos: disposed lease and disposed vault yield nothing; mutation inside use stays contained', async (t) => {
  const { vault } = await vaultSetup(t);
  const secret = Buffer.from('lease-value-1234');
  await vault.put('a/one', secret, 'gubern', 'gubern_owner', 'owner-user');

  const lease = await vault.resolve('a/one', SCOPE);
  assert.ok(await lease.use((v) => { v.fill(0xff); return true; }));
  lease.dispose();
  assert.equal(lease.disposed, true);
  await assert.rejects(lease.use((v) => v.length), (e: unknown) => reasonOf(e) === 'lease_disposed');
  assert.ok(!JSON.stringify(lease).includes(secret.toString('hex')));
  assert.match(inspect(lease), /redacted/);
  assert.ok(await (await vault.resolve('a/one', SCOPE)).use((v) => v.equals(secret)), 'stored value unmutated');

  const one = await vault.resolve('a/one', SCOPE);
  const two = await vault.resolve('a/one', SCOPE);
  one.dispose();
  assert.ok(await two.use((v) => v.equals(secret)), 'leases are independent copies');
  two.dispose();

  vault.dispose();
  await assert.rejects(vault.resolve('a/one', SCOPE), (e: unknown) => reasonOf(e) === 'vault_unavailable');
  await assert.rejects(vault.put('a/two', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user'),
    (e: unknown) => reasonOf(e) === 'vault_unavailable');
  assert.deepEqual((await vault.list()).map((e) => e.ref), ['a/one'], 'metadata-only listing leaks no value');
});

test('vault chaos: put validation matrix rejects without state change; remove+recreate is the rotation path', async (t) => {
  const { state, vault } = await vaultSetup(t);
  await vault.put('a/one', Buffer.from('v1'), 'gubern', 'gubern_owner', 'owner-user');
  const eventsBefore = (await ledgerEvents(state)).length;

  const badPuts: [string, () => Promise<void>][] = [
    ['empty ref', () => vault.put('', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user')],
    ['ref starting with digit', () => vault.put('9bad', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user')],
    ['ref with space', () => vault.put('a b', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user')],
    ['ref too long', () => vault.put('a'.repeat(129), Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user')],
    ['bad workspace', () => vault.put('a/two', Buffer.from('x'), 'Bad_Ws', 'gubern_owner', 'owner-user')],
    ['workspace too long', () => vault.put('a/two', Buffer.from('x'), 'a'.repeat(65), 'gubern_owner', 'owner-user')],
    ['bogus domain', () => vault.put('a/two', Buffer.from('x'), 'gubern', 'root' as never, 'owner-user')],
    ['bad owner', () => vault.put('a/two', Buffer.from('x'), 'gubern', 'gubern_owner', 'Bad Owner')],
    ['empty value', () => vault.put('a/two', Buffer.alloc(0), 'gubern', 'gubern_owner', 'owner-user')],
    ['oversize value', () => vault.put('a/two', Buffer.alloc(16 * 1024 + 1), 'gubern', 'gubern_owner', 'owner-user')],
    ['non-buffer value', () => vault.put('a/two', 'texto' as never, 'gubern', 'gubern_owner', 'owner-user')],
    ['duplicate ref', () => vault.put('a/one', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user')],
  ];
  for (const [name, attempt] of badPuts) {
    await assert.rejects(attempt(), (e: unknown) => e instanceof Error, name);
  }
  assert.deepEqual((await vault.list()).map((e) => e.ref), ['a/one'], 'no entry created by refused puts');
  assert.equal((await ledgerEvents(state)).length, eventsBefore, 'no ledger event for refused puts');

  // Fronteiras aceitas: valor de exatamente 16 KiB e ref de exatamente 128 caracteres.
  await vault.put('a/big', Buffer.alloc(16 * 1024, 0x61), 'gubern', 'gubern_owner', 'owner-user');
  await vault.put('a' + 'b'.repeat(127), Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user');
  await assert.rejects(vault.resolve('a b', SCOPE), (e: unknown) => reasonOf(e) === 'invalid_ref');
  await assert.rejects(vault.remove('a/absent', 'owner-user'), (e: unknown) => reasonOf(e) === 'ref_not_found');

  await vault.remove('a/one', 'owner-user');
  await vault.put('a/one', Buffer.from('v2'), 'gubern', 'gubern_owner', 'owner-user');
  assert.ok(await (await vault.resolve('a/one', SCOPE)).use((v) => v.equals(Buffer.from('v2'))), 'recreated value');
});

test('vault chaos: concurrent writers serialize; duplicate ref has exactly one winner', async (t) => {
  const { state, project, keyPath, vault } = await vaultSetup(t);
  const second = await FileSecretVault.open(state, { keyPath, projectRoot: project });

  const refs = Array.from({ length: 8 }, (_, i) => 'a/r' + i);
  const results = await Promise.allSettled(refs.map((ref, i) =>
    (i % 2 === 0 ? vault : second).put(ref, Buffer.from('value-' + i), 'gubern', 'gubern_owner', 'owner-user')));
  assert.ok(results.every((r) => r.status === 'fulfilled'), 'all distinct concurrent puts land');
  for (const [i, ref] of refs.entries()) {
    assert.ok(await (await second.resolve(ref, SCOPE)).use((v) => v.equals(Buffer.from('value-' + i))));
  }

  const race = await Promise.allSettled(Array.from({ length: 4 }, () =>
    vault.put('a/race', Buffer.from('winner'), 'gubern', 'gubern_owner', 'owner-user')));
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one winner');
  assert.ok(await (await vault.resolve('a/race', SCOPE)).use((v) => v.equals(Buffer.from('winner'))));

  const stored = (await ledgerEvents(state)).filter((e) => e.event_type === 'vault.entry_stored');
  assert.equal(stored.length, 9, 'ledger matches the landed puts exactly');
});

test('vault chaos: stale lock from a dead process is reclaimed; lock held by a live process fails closed', async (t) => {
  const { state, vault } = await vaultSetup(t);
  const lock = join(state, 'vault', 'secrets.lock');
  await vault.put('a/one', Buffer.from('first-value'), 'gubern', 'gubern_owner', 'owner-user');

  const child = spawn(process.execPath, ['-e', '']);
  const deadPid = child.pid!;
  await new Promise<void>((resolve) => child.once('exit', () => resolve()));
  await writeFile(lock, String(deadPid), { mode: 0o600 });
  await vault.put('a/two', Buffer.from('second-value'), 'gubern', 'gubern_owner', 'owner-user');
  await assert.rejects(stat(lock), /ENOENT/, 'lock released after the put');

  try {
    await writeFile(lock, String(process.pid), { mode: 0o600 });
    await assert.rejects(
      vault.put('a/three', Buffer.from('x'), 'gubern', 'gubern_owner', 'owner-user'),
      /Cofre ocupado/,
    );
  } finally {
    await rm(lock, { force: true });
  }
  await assert.rejects(vault.resolve('a/three', SCOPE), (e: unknown) => reasonOf(e) === 'ref_not_found');
  assert.ok(await (await vault.resolve('a/two', SCOPE)).use((v) => v.equals(Buffer.from('second-value'))));
});

test('vault chaos (memory/unavailable): unavailable always refuses; memory copies are contained', async (t) => {
  const unavailable: SecretVault = new UnavailableSecretVault();
  await assert.rejects(unavailable.resolve('a/one', SCOPE), (e: unknown) => reasonOf(e) === 'vault_unavailable');
  await assert.rejects(unavailable.resolve('', SCOPE), (e: unknown) => reasonOf(e) === 'vault_unavailable');

  const mem = new InMemorySecretVault();
  const input = Buffer.from('memory-value');
  mem.put('a/one', input, 'gubern', 'gubern_owner');
  input.fill(0xff);
  assert.ok(await (await mem.resolve('a/one', SCOPE)).use((v) => v.equals(Buffer.from('memory-value'))),
    'put copies the caller buffer');
  assert.throws(() => mem.put('a b', Buffer.from('x'), 'gubern', 'tenant'), (e: unknown) => reasonOf(e) === 'invalid_ref');
  assert.throws(() => mem.put('a/two', Buffer.from('x'), 'Bad_Ws', 'tenant'), (e: unknown) => reasonOf(e) === 'invalid_ref');
  await assert.rejects(mem.resolve('a/one', { ...SCOPE, workspace_id: 'firmvs' }),
    (e: unknown) => reasonOf(e) === 'scope_denied');
  await assert.rejects(mem.resolve('a/missing', SCOPE), (e: unknown) => reasonOf(e) === 'ref_not_found');
  assert.ok(t !== null);
});

// ---------------------------------------------------------------- webhook: assinatura e janela

test('webhook chaos: timestamp window boundary ±300s accepted, ±301s and malformed shapes refused', async (t) => {
  for (const offset of [-WEBHOOK_MAX_SKEW_MS / 1000, WEBHOOK_MAX_SKEW_MS / 1000]) {
    const { state, registry, vault } = await webhookState(t);
    await registry.create(definition());
    const result = await handleRoutineWebhook(registry, vault, delivery({ timestamp: String(TS + offset) }), NOW);
    assert.equal(result.status, 'fired', 'offset ' + offset + 's is inside the window');
    assert.ok(state.length > 0);
  }

  const { registry, vault } = await webhookState(t);
  await registry.create(definition());
  const malformed = ['', 'abc', '12.5', '-1', '1700000000000', ' 123', String(TS) + ' '];
  for (const timestamp of malformed) {
    const result = await handleRoutineWebhook(registry, vault, delivery({ timestamp }), NOW);
    assert.deepEqual(result, { status: 'rejected', reason: 'malformed' }, JSON.stringify(timestamp));
  }
  for (const offset of [-301, 301]) {
    const result = await handleRoutineWebhook(registry, vault, delivery({ timestamp: String(TS + offset) }), NOW);
    assert.deepEqual(result, { status: 'rejected', reason: 'stale_timestamp' }, 'offset ' + offset);
  }
  const huge = await handleRoutineWebhook(registry, vault, delivery({ timestamp: '999999999999' }), NOW);
  assert.deepEqual(huge, { status: 'rejected', reason: 'stale_timestamp' }, '12-digit far-future is stale, not malformed');
  // Assinatura calculada para outro timestamp (dentro da janela) não reaproveita.
  const signed = delivery();
  const tampered = { ...signed, timestamp: String(TS + 60) };
  assert.deepEqual(await handleRoutineWebhook(registry, vault, tampered, NOW),
    { status: 'rejected', reason: 'bad_signature' });
});

test('webhook chaos: signature shapes, tampering and cross-routine reuse all fail closed', async (t) => {
  const { registry, vault } = await webhookState(t);
  await registry.create(definition());
  const shared = definition({ routine_id: 'other-check', webhook_secret_ref: 'routines/deploy-check' });
  await registry.create(shared);

  const goodNonce = freshNonce();
  const good = delivery({ nonce: goodNonce });
  const cases: [string, WebhookDelivery, string][] = [
    ['uppercase signature', { ...good, signature: good.signature.toUpperCase() }, 'malformed'],
    ['truncated signature', { ...good, signature: good.signature.slice(0, -1) }, 'malformed'],
    ['wrong prefix', { ...good, signature: 'v2=' + good.signature.slice(3) }, 'malformed'],
    ['all zeros', { ...good, signature: 'v1=' + '0'.repeat(64) }, 'bad_signature'],
    ['tampered body', { ...good, body: Buffer.from('{"ref":"main","x":1}') }, 'bad_signature'],
    ['tampered nonce', { ...good, nonce: freshNonce() }, 'bad_signature'],
    ['short nonce', delivery({ nonce: 'short' }), 'malformed'],
    ['nonce with spaces', delivery({ nonce: 'nonce com espaco 1' }), 'malformed'],
    ['nonce too long', delivery({ nonce: 'a'.repeat(65) }), 'malformed'],
    ['invalid routine id shape', delivery({ routine_id: 'Bad_Id' }), 'malformed'],
    ['unknown routine, validly signed for it', delivery({ routine_id: 'ghost99' }), 'unknown_routine'],
    ['non-buffer body', { ...good, body: '{"ref":"main"}' as never }, 'malformed'],
  ];
  for (const [name, input, reason] of cases) {
    assert.deepEqual(await handleRoutineWebhook(registry, vault, input, NOW),
      { status: 'rejected', reason }, name);
  }
  // Mesmo segredo nas duas rotinas: a mensagem amarra o routine_id, reusar a assinatura falha.
  const cross = delivery({ routine_id: 'other-check', signature: good.signature, nonce: freshNonce() });
  assert.deepEqual(await handleRoutineWebhook(registry, vault, cross, NOW),
    { status: 'rejected', reason: 'bad_signature' }, 'cross-routine signature reuse');
  const crossBase = delivery({ routine_id: 'deploy-check', nonce: freshNonce() });
  const crossBack: WebhookDelivery = {
    ...crossBase,
    signature: signRoutineWebhook(SECRET, 'other-check', crossBase.timestamp, crossBase.nonce, crossBase.body),
  };
  assert.deepEqual(await handleRoutineWebhook(registry, vault, crossBack, NOW),
    { status: 'rejected', reason: 'bad_signature' }, 'reverse cross-routine reuse');

  // Controle: a entrega boa continua disparando depois de toda a bateria.
  const fired = await handleRoutineWebhook(registry, vault, good, NOW);
  assert.equal(fired.status, 'fired');
});

test('webhook chaos: paused routine refuses as inactive and resumes firing', async (t) => {
  const { registry, vault } = await webhookState(t);
  await registry.create(definition());
  await registry.pause('deploy-check', 'owner-user');
  assert.deepEqual(await handleRoutineWebhook(registry, vault, delivery(), NOW),
    { status: 'rejected', reason: 'inactive' });
  await registry.resume('deploy-check', 'owner-user');
  assert.equal((await handleRoutineWebhook(registry, vault, delivery(), NOW)).status, 'fired');
});

test('webhook chaos: body size boundary — exactly the limit fires, one byte over refuses even signed', async (t) => {
  const { state, registry, vault } = await webhookState(t);
  await registry.create(definition());
  const atLimit = Buffer.alloc(WEBHOOK_MAX_BODY_BYTES, 0x61);
  const fired = await handleRoutineWebhook(registry, vault, delivery({ body: atLimit }), NOW);
  assert.equal(fired.status, 'fired');
  const ledger = JSON.stringify(await readEventLedger(state));
  assert.ok(!ledger.includes('a'.repeat(64)), 'body bytes never reach the ledger');

  const over = Buffer.alloc(WEBHOOK_MAX_BODY_BYTES + 1, 0x61);
  assert.deepEqual(await handleRoutineWebhook(registry, vault, delivery({ body: over }), NOW),
    { status: 'rejected', reason: 'body_too_large' });

  const empty = await handleRoutineWebhook(registry, vault, delivery({ body: Buffer.alloc(0) }), NOW);
  assert.deepEqual(empty, { status: 'rejected', reason: 'busy' }, 'valid empty body passes signature, then busy');
});

test('webhook chaos: replay by nonce and parallel identical deliveries fire exactly once', async (t) => {
  const { state, registry, vault } = await webhookState(t);
  await registry.create(definition());
  const nonce = freshNonce();
  const first = delivery({ nonce });
  assert.equal((await handleRoutineWebhook(registry, vault, first, NOW)).status, 'fired');
  assert.deepEqual(await handleRoutineWebhook(registry, vault, first, NOW),
    { status: 'rejected', reason: 'replay' }, 'identical redelivery');
  const otherBody = delivery({ nonce, body: Buffer.from('{"ref":"other"}') });
  assert.deepEqual(await handleRoutineWebhook(registry, vault, otherBody, NOW),
    { status: 'rejected', reason: 'replay' }, 'same nonce, new validly-signed body');

  // Lote paralelo em estado fresco (sem run aberta): a mesma entrega quatro vezes, só uma vence.
  const fresh = await webhookState(t);
  await fresh.registry.create(definition());
  const raced = delivery({ nonce: freshNonce() });
  const results = await Promise.all(
    Array.from({ length: 4 }, () => handleRoutineWebhook(fresh.registry, fresh.vault, raced, NOW)));
  assert.equal(results.filter((r) => r.status === 'fired').length, 1, 'parallel identical: exactly one fired');
  const triggered = (await ledgerEvents(fresh.state)).filter((e) =>
    e.event_type === 'routine.triggered' && JSON.stringify(e.payload ?? {}).includes(raced.nonce));
  assert.equal(triggered.length, 1, 'exactly one triggered event for the raced nonce');
});

// ---------------------------------------------------------------- webhook + cofre real (integração)

test('webhook chaos: tampered, disposed, wrong-scope or missing vault secret refuses as secret_unavailable', async (t) => {
  const { state, file, vault } = await vaultSetup(t);
  const base = join(state, '..', 'wh-state');
  await mkdir(base, { recursive: true });
  const registry = await DurableRoutineRegistry.open(base, { now: () => NOW });
  await registry.create(definition());
  const secret = await vault.generate('routines/deploy-check', 'gubern', 'tenant', 'owner-user');
  await vault.put('routines/wrong-scope', Buffer.from('wrong-scope-secret'), 'firmvs', 'tenant', 'owner-user');
  await registry.create(definition({ routine_id: 'wrong-scope', webhook_secret_ref: 'routines/wrong-scope' }));
  await registry.create(definition({ routine_id: 'no-secret', webhook_secret_ref: 'routines/absent' }));

  const raw = await readFile(file, 'utf8');
  assert.ok(!raw.includes(secret.toString('hex')) && !raw.includes(secret.toString('base64')), 'no plaintext at rest');

  const triggeredCount = async () =>
    (await ledgerEvents(base)).filter((e) => e.event_type === 'routine.triggered').length;

  const control = await handleRoutineWebhook(registry, vault, delivery({}, secret), NOW);
  assert.equal(control.status, 'fired');
  assert.equal((await getTaskPlan(base, (control as { task_id: string }).task_id)).status, 'queued');
  assert.equal(await triggeredCount(), 1);

  // Adultera o texto cifrado: a assinatura continua válida para o segredo original, mas o cofre não o entrega.
  const original = await readFile(file, 'utf8');
  const doc = JSON.parse(original) as { entries: Record<string, Record<string, string>> };
  doc.entries['routines/deploy-check']!.ciphertext = flipFirst(doc.entries['routines/deploy-check']!.ciphertext!);
  await writeFile(file, JSON.stringify(doc), { mode: 0o600 });
  assert.deepEqual(await handleRoutineWebhook(registry, vault, delivery({}, secret), NOW),
    { status: 'rejected', reason: 'secret_unavailable' }, 'tampered vault entry');
  assert.equal(await triggeredCount(), 1, 'no task created under tampered secret');

  await writeFile(file, original, { mode: 0o600 });
  // Restaurado, o segredo volta a resolver e a assinatura confere: quem barra agora é só a run
  // aberta do controle (`busy` é depois da verificação), então nenhum segundo disparo acontece.
  assert.deepEqual(await handleRoutineWebhook(registry, vault, delivery({}, secret), NOW),
    { status: 'rejected', reason: 'busy' }, 'restored vault verifies again, open run still bars');
  assert.equal(await triggeredCount(), 1);

  const wrongScope = delivery(
    { routine_id: 'wrong-scope' },
    Buffer.from('wrong-scope-secret'),
  );
  assert.deepEqual(await handleRoutineWebhook(registry, vault, wrongScope, NOW),
    { status: 'rejected', reason: 'secret_unavailable' }, 'secret stored for another workspace');
  const missing = delivery({ routine_id: 'no-secret' }, Buffer.from('anything'));
  assert.deepEqual(await handleRoutineWebhook(registry, vault, missing, NOW),
    { status: 'rejected', reason: 'secret_unavailable' }, 'missing secret ref');

  vault.dispose();
  assert.deepEqual(await handleRoutineWebhook(registry, vault, delivery({}, secret), NOW),
    { status: 'rejected', reason: 'secret_unavailable' }, 'disposed vault');
  assert.equal(await triggeredCount(), 1, 'only the control delivery ever fired');
  assert.ok(!JSON.stringify(await readEventLedger(base)).includes(secret.toString('hex')), 'secret never in ledger');
});

// ---------------------------------------------------------------- servidor HTTP (loopback)

function post(port: number, path: string, headers: Record<string, string | string[]>, body: Buffer, method = 'POST'):
  Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method, headers: { 'content-length': String(body.length), ...headers } },
      (res) => {
        let data = '';
        res.on('data', (c: Buffer) => { data += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', (error: NodeJS.ErrnoException) =>
      (error.code === 'ECONNRESET' || error.code === 'EPIPE' ? resolve({ status: -1, body: '' }) : reject(error)));
    req.end(body);
  });
}

function headersFor(secret: Buffer, nonce: string, body: Buffer, routineId = 'deploy-check', ts = String(TS)) {
  return {
    'x-gubern-timestamp': ts,
    'x-gubern-nonce': nonce,
    'x-gubern-signature': signRoutineWebhook(secret, routineId, ts, nonce, body),
  };
}

test('webhook server chaos: wrong method/path/headers refused generically; server unharmed afterwards', async (t) => {
  const { state, vault } = await vaultSetup(t);
  const registry = await DurableRoutineRegistry.open(state, { now: () => NOW });
  await registry.create(definition());
  const secret = await vault.generate('routines/deploy-check', 'gubern', 'tenant', 'owner-user');
  const results: string[] = [];
  const server = createRoutineWebhookServer({
    registry, vault, now: () => NOW,
    onResult: (_id, r) => results.push(r.status === 'fired' ? 'fired' : r.reason),
  });
  const port = await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  assert.equal((server.address() as { address: string }).address, '127.0.0.1', 'loopback only');

  const body = Buffer.from('{}');
  assert.equal((await post(port, '/routines/deploy-check/webhook', {}, body, 'GET')).status, 405);
  assert.equal((await post(port, '/routines/deploy-check/webhook/', headersFor(secret, freshNonce(), body), body)).status, 404);
  assert.equal((await post(port, '/routines//webhook', {}, body)).status, 404);
  assert.equal((await post(port, '/routines/deploy-check/webhook/extra', {}, body)).status, 404);
  assert.equal((await post(port, '/routines/%2e%2e/webhook', {}, body)).status, 404);

  const noHeaders = await post(port, '/routines/deploy-check/webhook', {}, body);
  assert.equal(noHeaders.status, 401);
  assert.deepEqual(JSON.parse(noHeaders.body), { status: 'rejected' });
  for (const word of ['malformed', 'stale', 'signature', 'replay', 'inactive', 'unknown']) {
    assert.ok(!noHeaders.body.includes(word), 'public body leaks no reason: ' + word);
  }

  const forged = await post(port, '/routines/deploy-check/webhook',
    headersFor(Buffer.alloc(32, 9), freshNonce(), body), body);
  assert.equal(forged.status, 401);
  assert.deepEqual(JSON.parse(forged.body), { status: 'rejected' });

  const duplicate = await post(port, '/routines/deploy-check/webhook', {
    'x-gubern-timestamp': String(TS),
    'x-gubern-nonce': freshNonce(),
    'x-gubern-signature': [
      signRoutineWebhook(secret, 'deploy-check', String(TS), 'nonce-0000000000000099', body),
      signRoutineWebhook(secret, 'deploy-check', String(TS), 'nonce-0000000000000099', body),
    ],
  }, body);
  assert.equal(duplicate.status, 401, 'duplicated signature header never authenticates');

  // Query string não burla a verificação: sem assinatura continua 401.
  assert.equal((await post(port, '/routines/deploy-check/webhook?debug=1', {}, body)).status, 401);

  const resultsBefore = results.length;
  const big = Buffer.alloc(WEBHOOK_MAX_BODY_BYTES + 1, 0x62);
  const declared = await post(port, '/routines/deploy-check/webhook', headersFor(secret, freshNonce(), big), big);
  assert.ok(declared.status === 413 || declared.status === -1, 'declared oversize refused: ' + declared.status);
  const streamed = await new Promise<number>((resolve) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path: '/routines/deploy-check/webhook', method: 'POST', headers: { 'transfer-encoding': 'chunked' } },
      (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); },
    );
    req.on('error', () => resolve(-1));
    req.write(big.subarray(0, 200_000));
    req.end(big.subarray(200_000));
  });
  assert.ok(streamed === 413 || streamed === -1, 'streamed oversize refused: ' + streamed);
  assert.equal(results.length, resultsBefore, 'oversized bodies never reach the handler');

  // Depois de todo o abuso o servidor continua íntegro: entrega válida (mesmo com query) dispara.
  const okBody = Buffer.from('{"ref":"main"}');
  const okNonce = freshNonce();
  const ok = await post(port, '/routines/deploy-check/webhook?source=ci', headersFor(secret, okNonce, okBody), okBody);
  assert.equal(ok.status, 202);
  assert.deepEqual(JSON.parse(ok.body), { status: 'accepted' });
  const replay = await post(port, '/routines/deploy-check/webhook', headersFor(secret, okNonce, okBody), okBody);
  assert.equal(replay.status, 401, 'replay over HTTP is a generic rejection');
  assert.deepEqual(JSON.parse(replay.body), { status: 'rejected' });
  assert.ok(state.length > 0);
});
