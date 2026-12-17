import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  filterQualityGates, listGateCheckRecords, loadQualityGates, parseQualityGates,
  saveGateCheckRecord, type GateCheckRecord,
} from '../src/gate-registry.js';

const validGate = { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true };

test('C7-04: parser recusa array esparso em vez de aceitar nulls silenciosos', () => {
  assert.throws(() => parseQualityGates({ version: 1, gates: new Array(2) }), /Gate 0 precisa ser um objeto/);
  const middle = [validGate, { ...validGate, id: 'other-gate' }] as unknown[];
  middle.length = 3;
  assert.throws(() => parseQualityGates({ version: 1, gates: middle }), /Gate 2 precisa ser um objeto/);
  const leading = new Array(2) as unknown[];
  leading[1] = validGate;
  assert.throws(() => parseQualityGates({ version: 1, gates: leading }), /Gate 0 precisa ser um objeto/);
  assert.deepEqual(parseQualityGates({ version: 1, gates: [validGate] }), [validGate]);
});

test('C7-04: filtro recusa workspace_id com tipo impossível, sem coerção de RegExp.test', () => {
  const forgedFilters = [
    { workspace_id: ['firmvs'] },
    { workspace_id: { toString: () => 'firmvs' } },
    { workspace_id: 123 },
    { workspace_id: true },
    { workspace_id: null },
  ];
  for (const filter of forgedFilters) {
    assert.throws(
      () => filterQualityGates([validGate], filter as never),
      /Filtro de workspace inválido para gate list/,
      JSON.stringify(filter),
    );
  }
});

test('C7-04: filtro recusa coleção/filtro/entradas estruturalmente impossíveis sem TypeError cru', () => {
  for (const gates of [null, 'firmvs', 7, {}]) {
    assert.throws(() => filterQualityGates(gates as never, {}), /Lista de gates inválida para gate list/);
  }
  for (const filter of [null, 'firmvs', []]) {
    assert.throws(() => filterQualityGates([validGate], filter as never), /Filtro de workspace inválido para gate list/);
  }
  assert.throws(() => filterQualityGates([null] as never, {}), /Gate 0 inválido para gate list/);
  const sparse = new Array(1) as never;
  assert.throws(() => filterQualityGates(sparse, {}), /Gate 0 inválido para gate list/);
  assert.throws(() => filterQualityGates([{}] as never, {}), /Gate 0 inválido para gate list/);
  assert.throws(() => filterQualityGates([{ workspace_id: 7 }] as never, {}), /Gate 0 inválido para gate list/);
  assert.deepEqual(filterQualityGates([validGate], { workspace_id: 'firmvs' }), [validGate]);
  assert.deepEqual(filterQualityGates([validGate]), [validGate]);
});

function gateRecord(checkId: string): GateCheckRecord {
  return {
    schema_version: 1,
    check_id: checkId,
    task_id: 'task_123',
    workspace_id: 'firmvs',
    status: 'running',
    started_at: '2026-12-12T00:00:00.000Z',
    gates: [{
      gate_id: 'types', profile_id: 'typecheck', required: true, status: 'completed',
      command_sha256: 'a'.repeat(64), duration_ms: 10, exit_code: 0, signal: null,
      stdout_bytes: 12, stderr_bytes: 0,
    }],
  };
}

test('C7-04: save recusa check_id hostil (traversal) sem escrever fora do diretório', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gate-chaos-save-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const hostile = ['../escaped', '../../outside', 'a/b', '..\\win', '', '-leading', 'two..dots', 'has space', 'a'.repeat(49)];
  for (const checkId of hostile) {
    await assert.rejects(
      saveGateCheckRecord(state, gateRecord(checkId)),
      /check_id fora do contrato/,
      JSON.stringify(checkId),
    );
  }
  for (const checkId of [123, null, ['check-1'], {}]) {
    await assert.rejects(
      saveGateCheckRecord(state, gateRecord(checkId as never)),
      /check_id fora do contrato/,
    );
  }
  assert.equal(existsSync(join(state, 'escaped.json')), false);
  assert.equal(existsSync(join(root, 'outside.json')), false);
  const checksDir = join(state, 'gate-checks');
  assert.deepEqual(await readdir(checksDir).catch(() => []), []);
});

test('C7-04: save aceita ids no contrato de leitura nas bordas exatas (48, caixa, UUID)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gate-chaos-edges-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  for (const checkId of ['a', 'a'.repeat(48), 'A'.repeat(48), 'Check-ABC-123', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA']) {
    const record = gateRecord(checkId);
    const path = await saveGateCheckRecord(state, record);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  }
  assert.equal((await listGateCheckRecords(state)).length, 5);
});

test('C7-04: save recusa registro impossível/circular com erro estável e sem resíduo', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gate-chaos-record-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  await assert.rejects(saveGateCheckRecord(state, null as never), /check_id fora do contrato/);
  await assert.rejects(saveGateCheckRecord(state, 'text' as never), /check_id fora do contrato/);
  await assert.rejects(saveGateCheckRecord(state, undefined as never), /check_id fora do contrato/);
  const circular = { ...gateRecord('check-circ') } as Record<string, unknown>;
  circular.self = circular;
  await assert.rejects(saveGateCheckRecord(state, circular as never), /não serializável/);
  assert.deepEqual(await readdir(join(state, 'gate-checks')).catch(() => []), []);
});

test('C7-04: load embrulha ENOTDIR do estado em erro estável PT sem caminho absoluto', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gate-chaos-load-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const fileState = join(root, 'state-file');
  await writeFile(fileState, 'x', { mode: 0o600 });
  for (const candidate of [fileState, join(fileState, 'sub')]) {
    await assert.rejects(loadQualityGates(candidate), (error: Error) => {
      assert.match(error.message, /Registry de gates inválido: estado local ilegível/);
      assert.equal(error.message.includes(root), false);
      return true;
    });
  }
});

test('C7-04: list embrulha estado-arquivo em erro estável PT; estado ausente segue []', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gate-chaos-list-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const fileState = join(root, 'state-file');
  await writeFile(fileState, 'x', { mode: 0o600 });
  for (const candidate of [fileState, join(fileState, 'sub')]) {
    await assert.rejects(listGateCheckRecords(candidate), (error: Error) => {
      assert.match(error.message, /Estado local de gate checks ilegível/);
      assert.equal(error.message.includes(root), false);
      return true;
    });
  }
  assert.deepEqual(await listGateCheckRecords(join(root, '.gubern')), []);
});
