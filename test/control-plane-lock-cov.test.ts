import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ControlPlaneLockError,
  ControlPlaneProcessLock,
  openControlPlaneCore,
  type ControlPlaneLockCode,
} from '../src/control-plane-lock.js';

// AUTO-08 (C8-INV nº 2): pina diretamente os ramos de src/control-plane-lock.ts
// que as suítes existentes (control-plane-lock/-chaos) não exercitavam, medidos
// em 2026-12-18 (~81% de linhas). SOMENTE TESTES: módulo sob gate GUB-016
// (ADR-0052); nenhum src/ muda nesta frente. Os ramos que exigem injeção de
// falha entre duas operações do sistema de arquivos (sem gancho determinístico)
// ficam registrados como resíduo honesto no handoff — não são pinados por
// corrida de relógio.
//
// AUTO-33 (C8-INV nº 4): os quatro testes de janela (lock removido/substituído/
// alterado durante a graça ou a reconferência) mutavam o arquivo após um
// delay(400/500) fixo contado da criação da promessa. Sob carga em
// `npm run check`, a partida do acquire (realpath/mkdir/tmp+fsync/link/1ª
// inspeção) estica além do ponto fixo e a mutação caía antes da 1ª inspeção
// (o link-retry da recuperação sucedia) ou depois da reconferência (o roubo
// sucedia) — flakes lock_held vs lock_tampered/sucesso das Frentes
// 204/206/209/213-AUTO. Agora a mutação é sincronizada pelo sinal observável
// da própria 1ª inspeção: ciclo abertura→fechamento do fd do lock em
// /proc/self/fd (remoções e alteração do lock vazio — mutar após o
// fechamento garante a janela de graça/reconferência, não um unlink no
// meio da inspeção, que o nlink 0 do fd aberto classificaria adulterado) e
// a 1ª chamada da sonda
// isProcessDead injetada (órfão substituído: disparada após a inspeção
// completa e antes da reconferência). Nenhuma asserção, código esperado ou
// opção temporal de teste relaxou.

function assertStableError(error: unknown, expectedCode: ControlPlaneLockCode | readonly ControlPlaneLockCode[], forbiddenPath?: string): void {
  assert.ok(error instanceof ControlPlaneLockError, `esperava ControlPlaneLockError, veio: ${String(error)}`);
  const codes = Array.isArray(expectedCode) ? expectedCode : [expectedCode];
  assert.ok(codes.includes(error.code), `código inesperado: ${error.code}, esperado: ${codes.join('|')}`);
  assert.doesNotMatch(error.message, /\b(ENOENT|EEXIST|EACCES|EPERM|ENOTDIR|EISDIR|ELOOP|EXDEV|ENOSYS)\b/);
  if (forbiddenPath) {
    assert.equal(error.message.includes(forbiddenPath), false, `mensagem vazou caminho do SO: ${error.message}`);
  }
}

async function withTempState(fn: (state: string) => Promise<void>): Promise<void> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp-lock-cov-'));
  try {
    await fn(state);
  } finally {
    await chmod(state, 0o700).catch(() => undefined);
    await chmod(join(state, 'control-plane'), 0o700).catch(() => undefined);
    await rm(state, { recursive: true, force: true });
  }
}

async function spawnDeadPid(): Promise<number> {
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    const pid = child.pid;
    if (!pid) {
      reject(new Error('Falha ao iniciar processo auxiliar para obter PID morto.'));
      return;
    }
    child.on('error', reject);
    child.on('close', () => resolvePromise(pid));
  });
}

function lockFdPresentSync(canonicalLockPath: string): boolean {
  const entries = readdirSync('/proc/self/fd');
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    let target = '';
    try {
      target = readlinkSync(join('/proc/self/fd', entry));
    } catch { /* fd fechou entre o readdir e o readlink */ }
    if (target === canonicalLockPath) return true;
  }
  return false;
}

function nextTurn(): Promise<void> {
  return new Promise((resolvePromise) => setImmediate(resolvePromise));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function canonicalLockPathSync(lockPath: string): string {
  try {
    return realpathSync(lockPath);
  } catch {
    return lockPath;
  }
}

function procFdAvailable(): boolean {
  try {
    readdirSync('/proc/self/fd');
    return true;
  } catch {
    return false;
  }
}

/**
 * AUTO-33: resolve quando o fd da 1ª inspeção fecha (ciclo abertura→
 * fechamento observado) — a inspeção completa já leu o conteúdo original e
 * a reconferência ainda não reabriu, então mutar agora exercita o ramo da
 * reconferência. Sem /proc, espera fallbackDelayMs (reserva honesta).
 */
async function waitForLockInspectCycle(lockPath: string, timeoutMs: number, fallbackDelayMs: number): Promise<void> {
  if (!procFdAvailable()) {
    await sleep(fallbackDelayMs);
    return;
  }
  const canonical = canonicalLockPathSync(lockPath);
  const deadline = Date.now() + timeoutMs;
  let seen = false;
  while (!seen) {
    const burstEnd = Date.now() + 2;
    while (Date.now() < burstEnd) {
      if (lockFdPresentSync(canonical)) seen = true;
    }
    if (!seen) seen = lockFdPresentSync(canonical);
    if (seen) break;
    if (Date.now() >= deadline) return;
    await nextTurn();
  }
  while (Date.now() < deadline) {
    if (!lockFdPresentSync(canonical)) return;
    await nextTurn();
  }
}

async function writeOwnerLock(lockPath: string, pid: number): Promise<string> {
  const payload = JSON.stringify({ pid, token: randomUUID(), acquired_at: new Date().toISOString() }) + '\n';
  await writeFile(lockPath, payload, { mode: 0o600 });
  return payload;
}

test('AUTO-08: diretório de estado inexistente ou arquivo recusam com invalid_state_directory estável', () => withTempState(async (state) => {
  const missing = join(state, 'nao-existe');
  await assert.rejects(
    () => ControlPlaneProcessLock.acquire(missing),
    (error: unknown) => {
      assertStableError(error, 'invalid_state_directory', missing);
      assert.match((error as Error).message, /inacessível ou inexistente/);
      return true;
    },
  );

  const file = join(state, 'arquivo.txt');
  await writeFile(file, 'x', { mode: 0o600 });
  await assert.rejects(
    () => ControlPlaneProcessLock.acquire(file),
    (error: unknown) => {
      assertStableError(error, 'invalid_state_directory', file);
      assert.match((error as Error).message, /não é um diretório/);
      return true;
    },
  );
}));

test('AUTO-08: opções temporais inválidas do construtor recusam antes de qualquer efeito', () => withTempState(async (state) => {
  for (const bad of [-1, 1.5, Number.NaN]) {
    assert.throws(
      () => new ControlPlaneProcessLock(state, { emptyGraceMs: bad }),
      (error: unknown) => {
        assertStableError(error, 'invalid_state_directory', state);
        assert.match((error as Error).message, /graça/);
        return true;
      },
    );
    assert.throws(
      () => new ControlPlaneProcessLock(state, { stableDelayMs: bad }),
      (error: unknown) => {
        assertStableError(error, 'invalid_state_directory', state);
        assert.match((error as Error).message, /reconferência/);
        return true;
      },
    );
  }
  // Nenhum diretório do Control Plane foi criado pelos construtores recusados.
  await assert.rejects(() => lstat(join(state, 'control-plane')), /ENOENT/);
}));

test('AUTO-08: instância não adquirida projeta null nos getters; assertHeld recusa lock_not_held', () => withTempState(async (state) => {
  const lock = new ControlPlaneProcessLock(state);
  assert.equal(lock.held, false);
  assert.equal(lock.owner, null);
  assert.equal(lock.stateDirectory, null);
  assert.equal(lock.lockPath, null);
  assert.throws(
    () => lock.assertHeld(),
    (error: unknown) => {
      assertStableError(error, 'lock_not_held', state);
      return true;
    },
  );
}));

test('AUTO-08: assertHeldFor recusa diretório irresolúvel, posse removida e disco ilegível', () => withTempState(async (state) => {
  const lock = await ControlPlaneProcessLock.acquire(state);
  const cpDir = join(state, 'control-plane');
  try {
    // Portão de sanidade dos getters pós-aquisição.
    assert.equal(lock.held, true);
    assert.equal(lock.owner?.pid, process.pid);
    assert.equal(lock.lockPath, join(cpDir, 'control-plane.lock'));

    await assert.rejects(
      () => lock.assertHeldFor(join(state, 'nao-existe')),
      (error: unknown) => {
        assertStableError(error, 'lock_not_held');
        assert.match((error as Error).message, /não corresponde ao lock ativo/);
        return true;
      },
    );

    // Posse removida externamente: a inspeção devolve ausência e a posse não confere.
    await rm(lock.lockPath as string, { force: true });
    await assert.rejects(
      () => lock.assertHeldFor(state),
      (error: unknown) => {
        assertStableError(error, 'lock_not_held');
        assert.match((error as Error).message, /posse do lock em disco não confere/);
        return true;
      },
    );
  } finally {
    await lock.release().catch(() => undefined);
  }

  // Pós-liberação, assertHeld volta a recusar.
  assert.throws(
    () => lock.assertHeld(),
    (error: unknown) => {
      assertStableError(error, 'lock_not_held');
      return true;
    },
  );

  // Disco ilegível (cpDir sem acesso): inspeção classifica adulterado e a posse não confere.
  const lock2 = await ControlPlaneProcessLock.acquire(state);
  try {
    await chmod(cpDir, 0o000);
    try {
      await assert.rejects(
        () => lock2.assertHeldFor(state),
        (error: unknown) => {
          assertStableError(error, 'lock_not_held');
          return true;
        },
      );
    } finally {
      await chmod(cpDir, 0o700);
    }
  } finally {
    await lock2.release().catch(() => undefined);
  }
}));

test('AUTO-08: diretório do Control Plane somente leitura recusa a preparação do temporário sem resíduo', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  await chmod(cpDir, 0o500);
  try {
    await assert.rejects(
      () => ControlPlaneProcessLock.acquire(state),
      (error: unknown) => {
        assertStableError(error, 'lock_io_error', state);
        assert.match((error as Error).message, /preparar o arquivo de lock/);
        return true;
      },
    );
  } finally {
    await chmod(cpDir, 0o700);
  }
  await assert.rejects(() => lstat(join(cpDir, 'control-plane.lock')), /ENOENT/);
}));

test('AUTO-08: lock vazio removido durante a graça devolve lock_held sem publicar nada', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  await writeFile(lockPath, '', { mode: 0o600 });

  const pending = ControlPlaneProcessLock.acquire(state, { emptyGraceMs: 2500, stableDelayMs: 20 });
  pending.catch(() => undefined);
  await waitForLockInspectCycle(lockPath, 2000, 400);
  rmSync(lockPath, { force: true });
  await assert.rejects(pending, (error: unknown) => {
    assertStableError(error, 'lock_held');
    return true;
  });
  // O contendente não publicou lock próprio nem restaurou o vazio removido.
  await assert.rejects(() => lstat(lockPath), /ENOENT/);
}));

test('AUTO-08: lock vazio removido durante a reconferência devolve lock_held sem publicar nada', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  await writeFile(lockPath, '', { mode: 0o600 });

  const pending = ControlPlaneProcessLock.acquire(state, { emptyGraceMs: 0, stableDelayMs: 1500 });
  pending.catch(() => undefined);
  await waitForLockInspectCycle(lockPath, 1200, 500);
  rmSync(lockPath, { force: true });
  await assert.rejects(pending, (error: unknown) => {
    assertStableError(error, 'lock_held');
    return true;
  });
  await assert.rejects(() => lstat(lockPath), /ENOENT/);
}));

test('AUTO-08: guarda de roubo com PID morto é limpa e o órfão é roubado', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const guardPath = join(cpDir, '.control-plane.lock.steal');
  const deadPid = await spawnDeadPid();
  await writeOwnerLock(lockPath, deadPid);
  await writeFile(guardPath, JSON.stringify({ pid: deadPid }) + '\n', { mode: 0o600 });

  const lock = await ControlPlaneProcessLock.acquire(state, { stableDelayMs: 10 });
  try {
    assert.equal(lock.held, true);
    const parsed = JSON.parse(await readFile(lockPath, 'utf8')) as { pid: number };
    assert.equal(parsed.pid, process.pid);
  } finally {
    await lock.release();
  }
  // A guarda transitória do roubo não sobrevive à liberação.
  await assert.rejects(() => lstat(guardPath), /ENOENT/);
}));

test('AUTO-08: guarda de roubo com PID vivo recusa o roubo sem mutação', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const guardPath = join(cpDir, '.control-plane.lock.steal');
  const deadPid = await spawnDeadPid();
  const orphanPayload = await writeOwnerLock(lockPath, deadPid);

  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    assert.ok(sleeper.pid);
    const guardPayload = JSON.stringify({ pid: sleeper.pid }) + '\n';
    await writeFile(guardPath, guardPayload, { mode: 0o600 });

    await assert.rejects(
      () => ControlPlaneProcessLock.acquire(state, { stableDelayMs: 10 }),
      (error: unknown) => {
        assertStableError(error, 'lock_held', state);
        return true;
      },
    );
    // Nem o lock órfão nem a guarda viva foram tocados.
    assert.equal(await readFile(lockPath, 'utf8'), orphanPayload);
    assert.equal(await readFile(guardPath, 'utf8'), guardPayload);
  } finally {
    sleeper.kill('SIGKILL');
  }
}));

test('AUTO-08: guarda de roubo ilegível (diretório no lugar) recusa sem mutação', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const guardPath = join(cpDir, '.control-plane.lock.steal');
  const deadPid = await spawnDeadPid();
  const orphanPayload = await writeOwnerLock(lockPath, deadPid);
  await mkdir(guardPath, { mode: 0o700 });

  await assert.rejects(
    () => ControlPlaneProcessLock.acquire(state, { stableDelayMs: 10 }),
    (error: unknown) => {
      assertStableError(error, 'lock_held', state);
      return true;
    },
  );
  assert.equal(await readFile(lockPath, 'utf8'), orphanPayload);
  assert.equal((await lstat(guardPath)).isDirectory(), true);
}));

test('AUTO-08: release sob cpDir somente leitura resolve em silêncio e não apaga lock alheio', () => withTempState(async (state) => {
  const lock = await ControlPlaneProcessLock.acquire(state);
  const cpDir = join(state, 'control-plane');
  const lockPath = lock.lockPath as string;
  await chmod(cpDir, 0o500);
  try {
    await lock.release();
  } finally {
    await chmod(cpDir, 0o700);
  }
  assert.equal(lock.held, false);
  // A remoção falhou fechada (diretório somente leitura): o arquivo permanece para inspeção.
  assert.equal((await lstat(lockPath)).isFile(), true);
  await rm(lockPath, { force: true });
}));

test('AUTO-08: diretório de estado com tipo inválido ou vazio recusa antes de tocar o disco', () => withTempState(async (state) => {
  for (const bad of ['', '   ', 42, null, undefined]) {
    const lock = new ControlPlaneProcessLock(bad as unknown as string);
    await assert.rejects(
      () => lock.acquire(),
      (error: unknown) => {
        assertStableError(error, 'invalid_state_directory');
        assert.match((error as Error).message, /Diretório de estado do Control Plane inválido\./);
        return true;
      },
    );
  }
  // A instância recusada não fica reutilizável (lifecycle sai de idle para sempre).
  const lock = new ControlPlaneProcessLock('');
  await assert.rejects(() => lock.acquire());
  await assert.rejects(
    () => lock.acquire(),
    (error: unknown) => {
      assertStableError(error, 'lock_already_acquired');
      return true;
    },
  );
}));

test('AUTO-08: assertHeldFor em instância nunca adquirida recusa lock_not_held', () => withTempState(async (state) => {
  const lock = new ControlPlaneProcessLock(state);
  await assert.rejects(
    () => lock.assertHeldFor(state),
    (error: unknown) => {
      assertStableError(error, 'lock_not_held');
      assert.match((error as Error).message, /não está ativo/);
      return true;
    },
  );
}));

test('AUTO-08: arquivo de lock ilegível (000) classifica adulterado e a posse não confere', () => withTempState(async (state) => {
  const lock = await ControlPlaneProcessLock.acquire(state);
  try {
    await chmod(lock.lockPath as string, 0o000);
    try {
      await assert.rejects(
        () => lock.assertHeldFor(state),
        (error: unknown) => {
          assertStableError(error, 'lock_not_held');
          return true;
        },
      );
    } finally {
      await chmod(lock.lockPath as string, 0o600);
    }
  } finally {
    await lock.release().catch(() => undefined);
  }
}));

test('AUTO-08: órfão substituído durante a reconferência devolve lock_held sem tocar o arquivo novo', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const deadPid = await spawnDeadPid();
  await writeOwnerLock(lockPath, deadPid);

  const replacement = JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: new Date().toISOString() }) + '\n';
  let probes = 0;
  const pending = ControlPlaneProcessLock.acquire(state, {
    stableDelayMs: 1500,
    // 1ª sondagem: disparada após a 1ª inspeção completa do órfão e antes
    // da reconferência — substituir o arquivo aqui é determinístico (o
    // token novo diverge na reconferência), sem relógio (AUTO-33).
    isProcessDead: () => {
      probes += 1;
      if (probes === 1) writeFileSync(lockPath, replacement, { mode: 0o600 });
      return true;
    },
  });
  pending.catch(() => undefined);
  await assert.rejects(pending, (error: unknown) => {
    assertStableError(error, 'lock_held');
    return true;
  });
  assert.equal(await readFile(lockPath, 'utf8'), replacement);
}));

test('AUTO-08: lock vazio alterado durante a reconferência falha lock_tampered sem mutação', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  await writeFile(lockPath, '', { mode: 0o600 });

  const pending = ControlPlaneProcessLock.acquire(state, { emptyGraceMs: 0, stableDelayMs: 1500 });
  pending.catch(() => undefined);
  await waitForLockInspectCycle(lockPath, 4000, 500);
  writeFileSync(lockPath, 'mudou-durante\n', { mode: 0o600 });
  await assert.rejects(pending, (error: unknown) => {
    assertStableError(error, 'lock_tampered');
    return true;
  });
  assert.equal(await readFile(lockPath, 'utf8'), 'mudou-durante\n');
}));

test('AUTO-08: dono que "ressuscita" na reconferência nunca é roubado', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const deadPid = await spawnDeadPid();
  const orphanPayload = await writeOwnerLock(lockPath, deadPid);

  let probes = 0;
  await assert.rejects(
    () => ControlPlaneProcessLock.acquire(state, {
      stableDelayMs: 10,
      // Morto na primeira sondagem, vivo na reconferência: ESRCH precisa valer nas duas.
      isProcessDead: () => {
        probes += 1;
        return probes < 2;
      },
    }),
    (error: unknown) => {
      assertStableError(error, 'lock_held');
      return true;
    },
  );
  assert.equal(await readFile(lockPath, 'utf8'), orphanPayload);
}));

test('AUTO-08: estado somente leitura sem cpDir recusa preparar o diretório com lock_io_error', () => withTempState(async (state) => {
  await chmod(state, 0o500);
  try {
    await assert.rejects(
      () => ControlPlaneProcessLock.acquire(state),
      (error: unknown) => {
        assertStableError(error, 'lock_io_error', state);
        assert.match((error as Error).message, /preparar o diretório/);
        return true;
      },
    );
  } finally {
    await chmod(state, 0o700);
  }
}));

test('AUTO-08: openControlPlaneCore libera o lock quando a abertura seguinte falha', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  // leases como arquivo regular: a abertura do LeaseStore falha depois do lock adquirido.
  await writeFile(join(cpDir, 'leases'), 'nao-diretorio', { mode: 0o600 });

  await assert.rejects(() => openControlPlaneCore(state));
  // O catch liberou o lock: nenhum arquivo de posse resta.
  await assert.rejects(() => lstat(join(cpDir, 'control-plane.lock')), /ENOENT/);

  // E um novo adquirente assume o diretório sem recusas residuais.
  await rm(join(cpDir, 'leases'), { force: true });
  const lock = await ControlPlaneProcessLock.acquire(state);
  try {
    assert.equal(lock.held, true);
  } finally {
    await lock.release();
  }
}));
