import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

// AUTO-01 (GUB-017): o lock de escrita do Event Ledger nascia via `open(wx)`
// vazio e só depois recebia {pid, token, acquired_at} — um SIGKILL entre o
// `wx` e a gravação do dono deixava um lock vazio órfão que a Frente 98 nunca
// roubava (sem dono não há PID para provar morto): todo append seguinte
// falhava fechado para sempre com LEDGER_LOCK_BUSY. Espelha a C7-17 da fila
// de tarefas: o detentor publica o payload completo via link(tmp, lock)
// (nunca nasce vazio) e o contendente rouba o lock vazio ESTÁVEL (mesma
// identidade por toda a grace de 250 ms + reconferência de 30 ms, rename
// verificado). Vazio instável, permissivo, symlink ou malformado não-vazio
// seguem fail-closed sem mutação.

const BUSY = /Event Ledger está sendo atualizado por outro processo; tente novamente\./;

async function stateWithLock(t: test.TestContext, lockContent: string | null, mode = 0o600): Promise<{ state: string; lockPath: string }> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-ledger-empty-lock-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  await mkdir(join(state, 'events'), { recursive: true, mode: 0o700 });
  const lockPath = join(state, 'events', 'ledger.ndjson.lock');
  if (lockContent !== null) await writeFile(lockPath, lockContent, { mode });
  return { state, lockPath };
}

const probeEvent = (id: string) => ({
  event_type: 'probe.lock.event', workspace_id: 'firmvs', idempotency_key: 'empty-lock-probe:' + id,
  payload: { probe_id: id },
});

test('AUTO-01: lock vazio estável (SIGKILL entre wx e gravação do dono) é recuperado e o append prossegue', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await stateWithLock(t, null);
  await appendLedgerEvent(state, probeEvent('before'));
  await writeFile(lockPath, '', { mode: 0o600 });
  const appended = await appendLedgerEvent(state, probeEvent('after'));
  assert.equal(appended.duplicate, false);
  assert.equal(appended.record.sequence, 2);
  const records = await readEventLedger(state);
  assert.deepEqual(records.map((record) => record.sequence), [1, 2]);
  assert.deepEqual(await readdir(join(state, 'events')), ['ledger.ndjson'], 'sem resíduo de lock/tmp/stale');
});

test('AUTO-01: dois contendentes disputando o lock vazio — exatamente um append, sem duplicar', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await stateWithLock(t, '');
  const results = await Promise.allSettled([
    appendLedgerEvent(state, probeEvent('race')),
    appendLedgerEvent(state, probeEvent('race')),
  ]);
  assert.deepEqual(results.map((result) => result.status), ['fulfilled', 'fulfilled']);
  const values = results.map((result) => (result.status === 'fulfilled' ? result.value : null));
  assert.equal(values.filter((value) => value?.duplicate === false).length, 1);
  assert.equal(values.filter((value) => value?.duplicate === true).length, 1);
  assert.equal((await readEventLedger(state)).length, 1);
  assert.deepEqual(await readdir(join(state, 'events')), ['ledger.ndjson'], 'sem resíduo');
});

test('AUTO-01: lock vazio com permissões amplas segue fail-closed sem roubo nem mutação', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await stateWithLock(t, '', 0o644);
  await assert.rejects(appendLedgerEvent(state, probeEvent('permissive')), BUSY);
  assert.equal(await readFile(lockPath, 'utf8'), '');
  assert.deepEqual(await readEventLedger(state), []);
});

test('AUTO-01: lock vazio que perde a estabilidade durante a grace segue fail-closed', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await stateWithLock(t, '');
  const pending = appendLedgerEvent(state, probeEvent('unstable'));
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  await writeFile(lockPath, 'not-json\n', { mode: 0o600 });
  await assert.rejects(pending, BUSY);
  assert.equal(await readFile(lockPath, 'utf8'), 'not-json\n', 'lock alheio intacto');
  assert.deepEqual(await readEventLedger(state), []);
});

test('AUTO-01: conteúdo malformado não-vazio (só espaços) não é "vazio" e falha fechado', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await stateWithLock(t, ' \n');
  await assert.rejects(appendLedgerEvent(state, probeEvent('blank')), BUSY);
  assert.equal(await readFile(lockPath, 'utf8'), ' \n');
  assert.deepEqual(await readEventLedger(state), []);
});

test('AUTO-01: lock como symlink falha fechado e nunca segue nem remove o alvo', { timeout: 30_000 }, async (t) => {
  const { state, lockPath } = await stateWithLock(t, null);
  const target = join(state, 'alvo-fora.lock');
  await writeFile(target, '', { mode: 0o600 });
  await symlink(target, lockPath);
  await assert.rejects(appendLedgerEvent(state, probeEvent('symlink')), BUSY);
  assert.ok((await lstat(lockPath)).isSymbolicLink(), 'symlink intacto');
  assert.equal(await readFile(target, 'utf8'), '', 'alvo intacto');
  assert.deepEqual(await readEventLedger(state), []);
});
