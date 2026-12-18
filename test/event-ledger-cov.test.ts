// AUTO-25 (GUB-017, C8-INV nº 4): ramos não cobertos de `src/event-ledger.ts`
// pinados diretamente, SOMENTE TESTES (nenhum `src/` tocado — régua
// verificação-primeiro). Medição da Frente 207-AUTO na união: 94,02% de
// linhas; faixas do `.js` compilado pinadas aqui: 53-54 (produtor inválido
// só no resumo de frescor), 186-187 (chave de payload proibida), 217-218
// (valor escalar suspeito/longo), 291-292 (produtor inválido na forma
// gravada, com a cadeia recomputada), 432-433 (lstat do ledger sob
// diretório sem acesso), 453-454 (open de leitura negado), 552-553 (inspect
// do lock com open negado), 835-846/854-857
// (`withLedgerLock`/`appendLedgerEventLocked` diretos), 903-904 (ledger no
// teto de 16 MiB ao anexar) e 916-917 (open de escrita negado no append).
// Fakes locais: diretórios temporários, cadeias forjadas com a hash
// recomputada pelo mesmo algoritmo do escritor, permissões de arquivo.
// Nenhuma rede, credencial ou provider; testes de permissão pulam como
// root (UID 0 ignoraria o modo).
//
// Resíduos honestos (não pinados de propósito — sem gancho de sincronia
// observável; mutar no meio exigiria corrida e viraria flake, lição AUTO-07):
// - "mudou durante a leitura" (JS 443-444/448-449: segundo stat/re-stat do
//   handle), "mudou durante a gravação" (910-911) e o mismatch do inspect
//   do lock (537-538, 541-543): substituição concorrente entre duas
//   chamadas de fs sem ponto de pausa;
// - recuperações de corrida do roubo stale/vazio (590-610, 638-647:
//   rename/lstat falhos e restauração por divergência de dev/ino) e o
//   pós-link do acquire (720-733: open/mismatch após o `link`): exigiriam
//   remover/substituir o lock exatamente entre duas chamadas;
// - latch não-ENOENT da persistência (897-898): a fase de leitura do mesmo
//   append classifica o mesmo erro antes (432/453), pré-emptando o ramo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendLedgerEvent, appendLedgerEventLocked, readEventLedger, summarizeSourceFreshness,
  verifyEventLedger, withLedgerLock,
  type LedgerEventInput, type LedgerRecord,
} from '../src/event-ledger.js';

const MAX_LEDGER_BYTES = 16 * 1024 * 1024;

async function makeState(t: test.TestContext): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-event-ledger-cov-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  return state;
}

function probe(id: string): LedgerEventInput {
  return {
    event_type: 'probe.cov.event', workspace_id: 'firmvs',
    idempotency_key: 'cov-probe:' + id, payload: { probe_id: id },
  };
}

function forgedRecord(event: Record<string, unknown>): LedgerRecord {
  return {
    sequence: 1, previous_hash: null, record_hash: '0'.repeat(64),
    event: event as unknown as LedgerRecord['event'],
  };
}

const freshnessEvent = (producerId: unknown) => forgedRecord({
  workspace_id: 'firmvs', producer_id: producerId,
  source_system: 'crm', connection_id: 'conn-1', source_event_id: 'evt-1',
  source_observed_at: '2026-12-18T00:00:00.000Z', source_received_at: '2026-12-18T00:00:01.000Z',
});

test('AUTO-25: chave de payload proibida e valor escalar suspeito são recusados pelo writer (JS 186-187, 217-218)', async (t) => {
  const state = await makeState(t);
  await assert.rejects(
    appendLedgerEvent(state, { event_type: 'probe.cov.event', payload: { Token: 'x' } }),
    /Campo não permitido no Event Ledger: Token\. Registre somente metadados\./,
  );
  await assert.rejects(
    appendLedgerEvent(state, { event_type: 'probe.cov.event', payload: { auth_token: 'x' } }),
    /Campo não permitido no Event Ledger: auth_token\./,
  );
  await assert.rejects(
    appendLedgerEvent(state, { event_type: 'probe.cov.event', payload: { note: 'password=hunter2secret' } }),
    /Valor potencialmente sensível bloqueado no Event Ledger\./,
  );
  await assert.rejects(
    appendLedgerEvent(state, { event_type: 'probe.cov.event', payload: { note: 'x'.repeat(1025) } }),
    /Valor potencialmente sensível bloqueado no Event Ledger\./,
  );
  await mkdir(join(state, 'events'), { recursive: true, mode: 0o700 }).catch(() => undefined);
  assert.deepEqual(await readEventLedger(state), [], 'nenhuma recusa gravou evento');
});

test('AUTO-25: produtor inválido no resumo de frescor falha fechado; filtrado por workspace, não é avaliado (JS 53-54)', () => {
  const now = new Date('2026-12-18T01:00:00.000Z');
  const forged = [freshnessEvent('BAD PRODUCER!')];
  assert.throws(
    () => summarizeSourceFreshness(forged, now, 3600),
    /Proveniência de fonte inválida no resumo de frescor\./,
  );
  assert.throws(
    () => summarizeSourceFreshness([freshnessEvent(['array-closed'] as unknown)], now, 3600),
    /Proveniência de fonte inválida no resumo de frescor\./,
  );
  assert.deepEqual(
    summarizeSourceFreshness(forged, now, 3600, 'other-workspace'), [],
    'registro fora do filtro é ignorado antes da conferência do produtor',
  );
});

test('AUTO-25: produtor inválido na forma gravada é recusado mesmo com a cadeia recomputada (JS 291-292)', async (t) => {
  const state = await makeState(t);
  await appendLedgerEvent(state, probe('shape'));
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const parsed = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
    sequence: number; previous_hash: string | null;
    event: Record<string, unknown>;
  };
  parsed.event.producer_id = 'BAD PRODUCER!';
  const recordHash = createHash('sha256')
    .update(JSON.stringify({ sequence: parsed.sequence, previous_hash: parsed.previous_hash, event: parsed.event }), 'utf8')
    .digest('hex');
  const forged = { sequence: parsed.sequence, previous_hash: parsed.previous_hash, event: parsed.event, record_hash: recordHash };
  await writeFile(ledgerPath, JSON.stringify(forged) + '\n', { mode: 0o600 });
  await chmod(ledgerPath, 0o600);
  await assert.rejects(readEventLedger(state), /Proveniência de fonte inválida na sequência 1\./);
});

test('AUTO-25: leitura sem acesso ao arquivo/diretório vira erro estável PT sem caminho (JS 432-433, 453-454)', async (t) => {
  if (process.getuid?.() === 0) { t.skip('root ignora permissões de arquivo'); return; }
  const state = await makeState(t);
  await appendLedgerEvent(state, probe('perm-read'));
  const eventsDir = join(state, 'events');
  const ledgerPath = join(eventsDir, 'ledger.ndjson');

  await chmod(ledgerPath, 0o000);
  try {
    await assert.rejects(readEventLedger(state), (error: unknown) => {
      const err = error as Error & { code?: string };
      assert.equal(err.message, 'Arquivo do Event Ledger inacessível.');
      assert.equal(err.code, 'EACCES', 'só o código é preservado, nunca o caminho');
      assert.ok(!err.message.includes(state), 'mensagem sem caminho absoluto');
      return true;
    });
  } finally {
    await chmod(ledgerPath, 0o600);
  }

  await chmod(eventsDir, 0o000);
  try {
    await assert.rejects(readEventLedger(state), /Arquivo do Event Ledger inacessível\./);
  } finally {
    await chmod(eventsDir, 0o700);
  }
  assert.equal((await readEventLedger(state)).length, 1, 'ledger intacto após restaurar permissões');
});

test('AUTO-25: append sobre ledger somente leitura falha fechado sem gravar (JS 916-917)', async (t) => {
  if (process.getuid?.() === 0) { t.skip('root ignora permissões de arquivo'); return; }
  const state = await makeState(t);
  await appendLedgerEvent(state, probe('perm-append'));
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  await chmod(ledgerPath, 0o400);
  try {
    await assert.rejects(appendLedgerEvent(state, probe('perm-append-2')), (error: unknown) => {
      const err = error as Error & { code?: string };
      assert.equal(err.message, 'Arquivo do Event Ledger inacessível.');
      assert.equal(err.code, 'EACCES');
      return true;
    });
  } finally {
    await chmod(ledgerPath, 0o600);
  }
  const records = await readEventLedger(state);
  assert.deepEqual(records.map((record) => record.sequence), [1], 'append recusado não deixou escrita parcial');
});

test('AUTO-25: lock ilegível (open negado no inspect) segue contendendo e falha BUSY sem mutação (JS 552-553)', { timeout: 30_000 }, async (t) => {
  if (process.getuid?.() === 0) { t.skip('root ignora permissões de arquivo'); return; }
  const state = await makeState(t);
  await mkdir(join(state, 'events'), { recursive: true, mode: 0o700 });
  const lockPath = join(state, 'events', 'ledger.ndjson.lock');
  await writeFile(lockPath, 'x\n', { mode: 0o600 });
  await chmod(lockPath, 0o000);
  try {
    await assert.rejects(
      appendLedgerEvent(state, probe('lock-unreadable')),
      /Event Ledger está sendo atualizado por outro processo; tente novamente\./,
    );
  } finally {
    await chmod(lockPath, 0o600);
  }
  assert.equal(await readFile(lockPath, 'utf8'), 'x\n', 'lock alheio intacto');
  assert.deepEqual(await readEventLedger(state), [], 'nada foi anexado');
});

test('AUTO-25: withLedgerLock valida a seção crítica e appendLedgerEventLocked anexa sob o lock detido (JS 835-846, 854-857)', async (t) => {
  const state = await makeState(t);
  await assert.rejects(
    withLedgerLock(state, null as never),
    /Função de seção crítica do Event Ledger inválida\./,
  );
  assert.deepEqual(await readdir(state), [], 'função inválida recusada antes de criar estado');

  const value = await withLedgerLock(state, async () => {
    const first = await appendLedgerEventLocked(state, probe('locked'));
    const replay = await appendLedgerEventLocked(state, probe('locked'));
    assert.equal(replay.duplicate, true, 'replay idêntico sob o mesmo lock é duplicado');
    assert.equal(replay.record.record_hash, first.record.record_hash);
    return first.record.sequence;
  });
  assert.equal(value, 1);

  // O lock foi liberado ao sair da seção crítica, inclusive quando ela lança.
  await assert.rejects(
    withLedgerLock(state, async () => { throw new Error('falha da seção'); }),
    /falha da seção/,
  );
  const after = await appendLedgerEvent(state, probe('after-release'));
  assert.equal(after.record.sequence, 2);
  assert.deepEqual((await readEventLedger(state)).map((record) => record.sequence), [1, 2]);
});

test('AUTO-25: ledger válido no teto de 16 MiB recusa append novo sem truncar a cadeia (JS 903-904)', { timeout: 60_000 }, async (t) => {
  const state = await makeState(t);
  const eventsDir = join(state, 'events');
  await mkdir(eventsDir, { recursive: true, mode: 0o700 });

  // Cadeia sintética válida (mesma forma/hash do escritor, Frente 83):
  // registros de ~1,4 KB até perto do teto e um registro final ajustado
  // byte a byte para o total ficar em MAX-100 — a leitura aceita (≤ teto)
  // e qualquer append novo estoura o limite de gravação.
  const lines: string[] = [];
  let previousHash: string | null = null;
  let bytes = 0;
  let sequence = 0;
  const makeLine = (payload: Record<string, string>): { line: string; hash: string } => {
    sequence += 1;
    const event = {
      event_id: randomUUID(),
      event_type: 'probe.cov.event',
      occurred_at: '2026-12-18T00:00:00.000Z',
      recorded_at: '2026-12-18T00:00:00.000Z',
      source: 'gubern-cli',
      actor: { type: 'cli', id: 'gubern-cli' },
      payload,
    };
    const hash: string = createHash('sha256')
      .update(JSON.stringify({ sequence, previous_hash: previousHash, event }), 'utf8')
      .digest('hex');
    return {
      line: JSON.stringify({ sequence, previous_hash: previousHash, event, record_hash: hash }) + '\n',
      hash,
    };
  };
  const pushLine = (payload: Record<string, string>): void => {
    const made = makeLine(payload);
    lines.push(made.line);
    bytes += Buffer.byteLength(made.line, 'utf8');
    previousHash = made.hash;
  };
  while (bytes <= MAX_LEDGER_BYTES - 6000) pushLine({ f0: 'x'.repeat(1024) });
  // Registro final: mede o overhead com as 64 chaves vazias e distribui o
  // restante para fechar exatamente em MAX-100.
  const emptyPayload: Record<string, string> = {};
  for (let key = 0; key < 64; key += 1) emptyPayload['f' + key] = '';
  const skeleton = makeLine(emptyPayload);
  const deficit = MAX_LEDGER_BYTES - 100 - bytes;
  let padTotal = deficit - Buffer.byteLength(skeleton.line, 'utf8');
  assert.ok(padTotal > 0 && padTotal <= 64 * 1024, 'folga do registro final dentro da capacidade');
  const finalPayload: Record<string, string> = {};
  for (let key = 0; key < 64; key += 1) {
    const take = Math.min(1024, padTotal);
    finalPayload['f' + key] = 'x'.repeat(take);
    padTotal -= take;
  }
  sequence -= 1; // a skeleton consumiu um número de sequência só para medir
  pushLine(finalPayload);
  assert.equal(bytes, MAX_LEDGER_BYTES - 100);
  const ledgerPath = join(eventsDir, 'ledger.ndjson');
  await writeFile(ledgerPath, lines.join(''), { mode: 0o600 });
  const verification = await verifyEventLedger(state);
  assert.equal(verification.event_count, lines.length, 'cadeia sintética íntegra antes do append');

  await assert.rejects(
    appendLedgerEvent(state, probe('over-limit')),
    /Event Ledger atingiu o limite de 16 MiB\./,
  );
  assert.equal((await verifyEventLedger(state)).head_hash, previousHash, 'cadeia intacta após a recusa');
});
