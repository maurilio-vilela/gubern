// AUTO-21 (inventário nº 3, GUB-017): ramos não cobertos de
// src/gate-registry.ts pinados diretamente, SOMENTE TESTES
// (nenhum src/ tocado). Medição da Frente 196-AUTO: 93,29% de linhas
// na união (127-128, 172-173, 180-181, 187-192, 206-214 no JS
// compilado); re-medição nas suítes exercitantes sobre esta árvore:
// 92,01%, com as faixas acima mais 43-44 e 145-146, também pinadas.
//
// Pós-suíte: 100% de linhas na união exercitante (branches 97,60%);
// o sub-ramo `if (handle)` verdadeiro do catch de escrita (falha em
// write/sync com o handle ainda aberto) não tem gatilho determinístico
// — diretório somente leitura falha antes, no open (pinado), e
// alvo-diretório falha no rename, já com o handle fechado (pinado);
// em ambos o catch limpa o temporário e embrulha em erro estável.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadQualityGates, parseQualityGates, saveGateCheckRecord, type GateCheckRecord,
} from '../src/gate-registry.js';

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

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-gate-cov-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const state = join(base, '.gubern');
  await mkdir(state, { mode: 0o700 });
  return { base, state };
}

test('AUTO-21: parser recusa identidade/required inválidos no índice exato, sem coerção', () => {
  const base = { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true };
  const invalid: unknown[] = [
    { ...base, id: 'Bad_ID' },
    { ...base, id: '' },
    { ...base, id: 123 },
    { ...base, id: ['unit-tests'] },
    { ...base, workspace_id: 'Firmvs Ws' },
    { ...base, workspace_id: null },
    { ...base, profile_id: 'x'.repeat(49) },
    { ...base, profile_id: undefined },
    { ...base, required: 'true' },
    { ...base, required: 1 },
    { ...base, required: null },
  ];
  for (const gate of invalid) {
    assert.throws(
      () => parseQualityGates({ version: 1, gates: [gate] }),
      /Identidade ou required inválido no gate 0\./,
      JSON.stringify(gate),
    );
  }
  assert.throws(
    () => parseQualityGates({ version: 1, gates: [base, { ...base, id: 'other', required: 'yes' }] }),
    /Identidade ou required inválido no gate 1\./,
  );
  assert.deepEqual(parseQualityGates({ version: 1, gates: [base] }), [base]);
});

test('AUTO-21: gates.yaml 0000 passa no lstat mas o open falha fechado; 0600 volta a carregar', async (t) => {
  const { base, state } = await setup(t);
  const file = join(state, 'gates.yaml');
  await writeFile(file, 'version: 1\ngates: []\n', { mode: 0o600 });
  await chmod(file, 0o000);
  try {
    await assert.rejects(loadQualityGates(state), (error: Error) => {
      assert.match(error.message, /^Registry de gates inválido: estado local ilegível\.$/);
      assert.equal(error.message.includes(base), false, error.message);
      return true;
    });
  } finally {
    await chmod(file, 0o600);
  }
  assert.deepEqual(await loadQualityGates(state), []);
});

test('AUTO-21: YAML malformado no registry vira erro estável sem trecho nem caminho', async (t) => {
  const { base, state } = await setup(t);
  await writeFile(join(state, 'gates.yaml'), 'version: 1\ngates: [unclosed\n', { mode: 0o600 });
  await assert.rejects(loadQualityGates(state), (error: Error) => {
    assert.match(error.message, /^YAML inválido no registry de gates\.$/);
    assert.equal(error.message.includes(base), false, error.message);
    assert.equal(error.message.includes('unclosed'), false, error.message);
    return true;
  });
});

test('AUTO-21: save com estado inexistente ou através de arquivo falha fechado sem criar nada', async (t) => {
  const { base, state } = await setup(t);
  const missing = join(base, 'no-such-state');
  await assert.rejects(saveGateCheckRecord(missing, gateRecord('check-1')), (error: Error) => {
    assert.match(error.message, /^Registro de gate check inválido: estado local ilegível\.$/);
    assert.equal(error.message.includes(base), false, error.message);
    return true;
  });
  assert.equal(existsSync(missing), false);
  const fileState = join(base, 'state-file');
  await writeFile(fileState, 'x', { mode: 0o600 });
  await assert.rejects(saveGateCheckRecord(join(fileState, 'sub'), gateRecord('check-1')), (error: Error) => {
    assert.match(error.message, /^Registro de gate check inválido: estado local ilegível\.$/);
    assert.equal(error.message.includes(base), false, error.message);
    return true;
  });
  assert.equal(existsSync(join(state, 'gate-checks')), false);
});

test('AUTO-21: gate-checks amplo (0755) ou symlink é recusado antes de escrever', async (t) => {
  const { base, state } = await setup(t);
  const checks = join(state, 'gate-checks');
  await mkdir(checks, { mode: 0o755 });
  await assert.rejects(saveGateCheckRecord(state, gateRecord('check-1')), (error: Error) => {
    assert.match(error.message, /^Diretório local de gate checks inválido ou com permissões amplas\.$/);
    assert.equal(error.message.includes(base), false, error.message);
    return true;
  });
  assert.deepEqual(await readdir(checks), []);
  await rm(checks, { recursive: true, force: true });
  const outside = join(base, 'outside-checks');
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, checks);
  await assert.rejects(saveGateCheckRecord(state, gateRecord('check-1')), /Diretório local de gate checks inválido ou com permissões amplas/);
  assert.deepEqual(await readdir(outside), []);
});

test('AUTO-21: gate-checks como arquivo regular embrulha a falha do mkdir sem vazar o SO', async (t) => {
  const { base, state } = await setup(t);
  await writeFile(join(state, 'gate-checks'), 'x', { mode: 0o600 });
  await assert.rejects(saveGateCheckRecord(state, gateRecord('check-1')), (error: Error) => {
    assert.match(error.message, /^Falha ao gravar registro de gate check no estado local\.$/);
    assert.equal(error.message.includes(base), false, error.message);
    assert.equal(error.message.includes('EEXIST'), false, error.message);
    return true;
  });
});

test('AUTO-21: escrita do temporário em diretório 0500 falha fechada e sem resíduo', async (t) => {
  const { base, state } = await setup(t);
  const checks = join(state, 'gate-checks');
  await mkdir(checks, { mode: 0o700 });
  await chmod(checks, 0o500);
  try {
    await assert.rejects(saveGateCheckRecord(state, gateRecord('check-1')), (error: Error) => {
      assert.match(error.message, /^Falha ao gravar registro de gate check no estado local\.$/);
      assert.equal(error.message.includes(base), false, error.message);
      return true;
    });
  } finally {
    await chmod(checks, 0o700);
  }
  assert.deepEqual(await readdir(checks), []);
});

test('AUTO-21: rename sobre alvo-diretório falha fechado e limpa o temporário', async (t) => {
  const { base, state } = await setup(t);
  const checks = join(state, 'gate-checks');
  await mkdir(join(checks, 'check-1.json'), { recursive: true, mode: 0o700 });
  await assert.rejects(saveGateCheckRecord(state, gateRecord('check-1')), (error: Error) => {
    assert.match(error.message, /^Falha ao gravar registro de gate check no estado local\.$/);
    assert.equal(error.message.includes(base), false, error.message);
    return true;
  });
  assert.deepEqual(await readdir(checks), ['check-1.json']);
});
