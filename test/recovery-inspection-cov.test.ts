// AUTO-21 (inventário nº 3, GUB-017): ramos não cobertos de
// src/recovery-inspection.ts pinados diretamente, SOMENTE TESTES
// (nenhum src/ tocado). Medição da Frente 196-AUTO: 92,83% de linhas
// na união; re-medição nas suítes exercitantes sobre esta árvore:
// 92,83%, faixas JS residuais 36-37, 47-48, 60-61, 65-68, 186-187,
// 211-212, 239-243.
//
// Resíduos honestos (sem gancho determinístico; comportamento
// fail-closed pinado pela superfície equivalente):
// - JS 36-37 (lstat do lock dentro de readLockFile falha): o scan já
//   fez lstat do mesmo caminho imediatamente antes (JS 211-212, pinado
//   abaixo com o mesmo texto de erro); falhar só aqui exige apagar/
//   trocar o arquivo entre os dois lstats — mutação concorrente sem
//   ponto de sincronia observável (loop com flake, lição do AUTO-07).
// - JS 186-187 (realpath do diretório de locks falha após o lstat
//   dele passar) e JS 239-243 (realpath do diretório de estado falha
//   após o lstat inicial passar): exigem apagar a entrada entre o
//   lstat e o realpath consecutivos — mesma corrida sem sincronia; os
//   lstats iniciais com os mesmos modos de falha já estão pinados nas
//   suítes existentes (aquele do estado 0400 inclusive abaixo).
// JS 47-48 (open do lock 0000), 60-61/65-68 (catch pós-open) e
// 211-212 (lstat do nome no scan) são pinados na união exercitante.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectRecoveryState } from '../src/recovery-inspection.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const STARTED = '2026-12-15T10:00:00.000Z';
const LOCK_NAME = 'firmvs-' + TASK + '.lock';

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-recovery-cov-'));
  t.after(async () => {
    await chmod(base, 0o700).catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });
  const state = join(base, 'state');
  await mkdir(state, { mode: 0o700 });
  const runnerLocks = join(state, 'runner-locks');
  await mkdir(runnerLocks, { mode: 0o700 });
  const lockPath = join(runnerLocks, LOCK_NAME);
  await writeFile(
    lockPath,
    JSON.stringify({ workspace_id: 'firmvs', task_id: TASK, pid: 12345, started_at: STARTED }) + '\n',
    { mode: 0o600 },
  );
  return { base, state, runnerLocks, lockPath };
}

function assertNoLeak(error: Error, base: string): void {
  assert.equal(error.message.includes(base), false, 'mensagem vazou caminho: ' + error.message);
  assert.equal(error.message.includes('EACCES'), false, 'mensagem vazou erro cru: ' + error.message);
  assert.equal(error.message.includes('permission denied'), false, 'mensagem vazou erro cru: ' + error.message);
}

test('AUTO-21: lock 0000 passa no lstat estrutural mas o open falha fechado, sem efeito', async (t) => {
  const fx = await setup(t);
  const healthy = await inspectRecoveryState(fx.state);
  assert.equal(healthy.locks.find((l) => l.name === LOCK_NAME)?.metadata, 'available');
  const before = await readFile(fx.lockPath);
  await chmod(fx.lockPath, 0o000);
  try {
    await assert.rejects(inspectRecoveryState(fx.state), (error: Error) => {
      assert.match(error.message, new RegExp('^Lock mudou durante a leitura: ' + LOCK_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.$'));
      assertNoLeak(error, fx.base);
      return true;
    });
  } finally {
    await chmod(fx.lockPath, 0o600);
  }
  assert.deepEqual(await readFile(fx.lockPath), before);
});

test('AUTO-21: diretório de locks sem execução (0400) falha no lstat do nome, mensagem estável', async (t) => {
  const fx = await setup(t);
  await chmod(fx.runnerLocks, 0o400);
  try {
    await assert.rejects(inspectRecoveryState(fx.state), (error: Error) => {
      assert.match(error.message, new RegExp('^Arquivo de lock inválido ou com permissões amplas: ' + LOCK_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.$'));
      assertNoLeak(error, fx.base);
      return true;
    });
  } finally {
    await chmod(fx.runnerLocks, 0o700);
  }
});

test('AUTO-21: estado sem execução (0400) fecha a inspeção sem caminho nem erro cru', async (t) => {
  const fx = await setup(t);
  await chmod(fx.state, 0o400);
  try {
    await assert.rejects(inspectRecoveryState(fx.state), (error: Error) => {
      // Os scans de lock e as listagens irmãs correm em paralelo sobre o
      // mesmo estado ilegível: qualquer um dos dois textos estáveis é o
      // desfecho fail-closed (nunca um erro cru do SO).
      assert.match(
        error.message,
        /^Diretório local de locks inválido ou ilegível: (runner-locks|runtime-locks|plans)\.$|^Estado local não pôde ser inspecionado\.$/,
      );
      assertNoLeak(error, fx.base);
      return true;
    });
  } finally {
    await chmod(fx.state, 0o700);
  }
});
