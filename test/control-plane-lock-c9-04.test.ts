import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ControlPlaneLockError,
  ControlPlaneProcessLock,
  type ControlPlaneLockCode,
} from '../src/control-plane-lock.js';

// C9-04 (Camada 9): revisão adversarial de src/control-plane-lock.ts × ADR-0052.
// Achados provados por sonda determinística:
// 1. Sonda isProcessDead injetada que lança fazia o erro cru escapar de acquire()
//    em vez de tratar o dono como vivo (fail-closed, lock_held estável).
// 2. Sonda retornando valor truthy não-booleano era aceita como prova de morte e
//    roubava o lock de um dono potencialmente vivo; só `true` literal prova morte.
// 3. Relógio injetado inválido (NaN / não-função) vazava RangeError/TypeError cru.
// 4. A limpeza da guarda de roubo de PID morto movia o arquivo da guarda por
//    rename sem conferir a identidade lida: um concorrente que recriasse a
//    guarda entre a leitura e o rename tinha a guarda viva movida e apagada,
//    quebrando a serialização do roubo (duas posses da guarda).

const LOCK_DEAD_PID = 424242;
const GUARD_DEAD_PID = 424243;

function assertStableError(error: unknown, expectedCode: ControlPlaneLockCode): void {
  assert.ok(error instanceof ControlPlaneLockError, `esperava ControlPlaneLockError, veio: ${String(error)}`);
  assert.equal(error.code, expectedCode, `código inesperado: ${error.code}`);
}

async function withTempState(fn: (state: string) => Promise<void>): Promise<void> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp-lock-c9-04-'));
  try {
    await fn(state);
  } finally {
    await chmod(state, 0o700).catch(() => undefined);
    await chmod(join(state, 'control-plane'), 0o700).catch(() => undefined);
    await rm(state, { recursive: true, force: true });
  }
}

async function writeOrphanLock(state: string): Promise<{ lockPath: string; payload: string }> {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { mode: 0o700 });
  const payload = JSON.stringify({
    pid: LOCK_DEAD_PID,
    token: randomUUID(),
    acquired_at: new Date().toISOString(),
  }) + '\n';
  const lockPath = join(cpDir, 'control-plane.lock');
  await writeFile(lockPath, payload, { mode: 0o600 });
  return { lockPath, payload };
}

test('C9-04: sonda isProcessDead que lança é tratada como dono vivo (lock_held estável, sem erro cru)', async () => {
  await withTempState(async (state) => {
    const { lockPath, payload } = await writeOrphanLock(state);
    await assert.rejects(
      ControlPlaneProcessLock.acquire(state, {
        stableDelayMs: 1,
        isProcessDead: () => { throw new Error('sonda-boom'); },
      }),
      (error: unknown) => {
        assertStableError(error, 'lock_held');
        assert.doesNotMatch((error as Error).message, /sonda-boom/);
        return true;
      },
    );
    assert.equal(await readFile(lockPath, 'utf8'), payload, 'o lock órfão não pode ser mutado');
  });
});

test('C9-04: sonda retornando truthy não-booleano não prova morte (roubo recusado)', async () => {
  await withTempState(async (state) => {
    const { lockPath, payload } = await writeOrphanLock(state);
    await assert.rejects(
      ControlPlaneProcessLock.acquire(state, {
        stableDelayMs: 1,
        isProcessDead: (() => 1) as unknown as (pid: number) => boolean,
      }),
      (error: unknown) => {
        assertStableError(error, 'lock_held');
        return true;
      },
    );
    assert.equal(await readFile(lockPath, 'utf8'), payload, 'o lock do dono vivo não pode ser roubado');
  });
});

test('C9-04: relógio injetado inválido recusa com erro estável antes de publicar o lock', async () => {
  await withTempState(async (state) => {
    await assert.rejects(
      new ControlPlaneProcessLock(state, { now: () => Number.NaN }).acquire(),
      (error: unknown) => {
        assertStableError(error, 'invalid_state_directory');
        assert.doesNotMatch((error as Error).message, /Invalid time value/);
        return true;
      },
    );
    const names = await readdir(join(state, 'control-plane')).catch(() => [] as string[]);
    assert.equal(names.includes('control-plane.lock'), false, 'nenhum lock pode ser publicado com relógio inválido');
  });
});

test('C9-04: opção now não-função é recusada na construção com erro estável', () => {
  assert.throws(
    () => new ControlPlaneProcessLock('/tmp', { now: 42 as unknown as () => number }),
    (error: unknown) => {
      assertStableError(error, 'invalid_state_directory');
      return true;
    },
  );
});

test('C9-04: guarda de roubo recriada por concorrente vivo não é movida nem apagada (identidade conferida)', async () => {
  await withTempState(async (state) => {
    const { lockPath, payload } = await writeOrphanLock(state);
    const cpDir = join(state, 'control-plane');
    const guardPath = join(cpDir, '.control-plane.lock.steal');
    await writeFile(guardPath, JSON.stringify({ pid: GUARD_DEAD_PID }) + '\n', { mode: 0o600 });

    let swapped = false;
    const lock = new ControlPlaneProcessLock(state, {
      stableDelayMs: 1,
      isProcessDead: (pid) => {
        if (pid === GUARD_DEAD_PID && !swapped) {
          // Concorrente B: assume a guarda (o dono morto saiu, B publicou a sua)
          // entre a leitura da guarda morta e o rename de limpeza do A.
          swapped = true;
          renameSync(guardPath, join(cpDir, 'b-moved'));
          writeFileSync(guardPath, JSON.stringify({ pid: process.pid + 7 }) + '\n', { mode: 0o600 });
          return true;
        }
        return pid === LOCK_DEAD_PID;
      },
    });

    await assert.rejects(lock.acquire(), (error: unknown) => {
      assertStableError(error, 'lock_held');
      return true;
    });
    assert.equal(swapped, true, 'a sonda da guarda morta precisa ter sido exercitada');
    const guardNow = JSON.parse(await readFile(guardPath, 'utf8')) as { pid?: unknown };
    assert.equal(guardNow.pid, process.pid + 7, 'a guarda viva do concorrente B deve permanecer intacta');
    assert.equal(await readFile(lockPath, 'utf8'), payload, 'o lock órfão não pode ser roubado neste cenário');
  });
});
