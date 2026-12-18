import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ControlPlaneLockError,
  ControlPlaneProcessLock,
  openControlPlaneCore,
  type ControlPlaneLockCode,
} from '../src/control-plane-lock.js';
import { ControlPlaneLeaseStore } from '../src/control-plane-leases.js';
import { EventJournal } from '../src/control-plane-events.js';

const LOCK_MODULE_URL = new URL('../src/control-plane-lock.js', import.meta.url).href;
const TASK = 'task_0b6c3f9e-1111-4222-8333-944455556666';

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
  const state = await mkdtemp(join(tmpdir(), 'gubern-cp-lock-'));
  try {
    await fn(state);
  } finally {
    await chmod(state, 0o700).catch(() => undefined);
    await chmod(join(state, 'control-plane'), 0o700).catch(() => undefined);
    await rm(state, { recursive: true, force: true });
  }
}

async function runSynchronizedRace(
  count: number,
  stateDir: string,
  optionsLiteral = '{}',
): Promise<{ readonly won: number; readonly held: number }> {
  const script = `
    import { ControlPlaneProcessLock, ControlPlaneLockError } from ${JSON.stringify(LOCK_MODULE_URL)};
    import { lstat, readFile } from 'node:fs/promises';
    import { join } from 'node:path';
    process.stdout.write('READY\\n');
    await new Promise((resolvePromise) => {
      process.stdin.resume();
      process.stdin.once('end', resolvePromise);
    });
    const lockPath = join(process.env.STATE_DIR, 'control-plane', 'control-plane.lock');
    // AUTO-16: contenção legítima pode classificar um perdedor como lock_tampered durante a
    // publicação do vencedor (janela link->rm(tmp) ou inspeção cruzando o rename do roubo).
    // O retry só acontece depois de observar em disco o lock estável do vencedor (arquivo
    // 0600, nlink=1, dono parseável e vivo); sem essa observação o erro segue fatal (exit 2),
    // então adulteração persistente continua falhando alto em vez de virar HELD.
    async function waitForStableLiveOwner() {
      for (let poll = 0; poll < 2000; poll += 1) {
        try {
          const stats = await lstat(lockPath);
          if (stats.isFile() && stats.nlink === 1 && (stats.mode & 0o077) === 0) {
            const parsed = JSON.parse(await readFile(lockPath, 'utf8'));
            if (parsed && Number.isSafeInteger(parsed.pid) && parsed.pid > 0 && parsed.pid !== process.pid
              && typeof parsed.token === 'string' && typeof parsed.acquired_at === 'string') {
              try {
                process.kill(parsed.pid, 0);
                return true;
              } catch (probeError) {
                if (probeError && probeError.code === 'EPERM') return true;
              }
            }
          }
        } catch {
          // Janela transitória do vencedor (lock ausente ou sendo publicado): reler.
        }
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
      }
      return false;
    }
    let won = false;
    for (let attempt = 0; attempt < 25 && !won; attempt += 1) {
      try {
        const lock = await ControlPlaneProcessLock.acquire(process.env.STATE_DIR, ${optionsLiteral});
        // Handler de SIGTERM registrado ANTES de anunciar WON: o pai só mata o vencedor
        // depois de ver WON, então o handler já está armado e release() roda sempre.
        process.on('SIGTERM', async () => {
          await lock.release();
          process.exit(0);
        });
        process.stdout.write('WON\\n');
        won = true;
        setInterval(() => {}, 1000);
      } catch (error) {
        if (error instanceof ControlPlaneLockError && error.code === 'lock_held') {
          process.stdout.write('HELD\\n');
          process.exit(0);
        }
        if (error instanceof ControlPlaneLockError && error.code === 'lock_tampered'
          && attempt < 24 && await waitForStableLiveOwner()) {
          continue;
        }
        process.stderr.write(String(error?.stack ?? error));
        process.exit(2);
      }
    }
    if (!won) {
      process.stderr.write('tentativas de aquisição esgotadas sem WON/HELD\\n');
      process.exit(2);
    }
  `;

  const children = Array.from({ length: count }, () =>
    spawn(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, STATE_DIR: stateDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    }),
  );

  const states = children.map((child) => ({ child, out: '', err: '', outcome: '' as '' | 'WON' | 'HELD' }));
  try {
    // Espera todos os filhos carregarem o módulo antes de disparar a corrida
    await Promise.all(
      states.map((entry) =>
        new Promise<void>((resolvePromise, reject) => {
          entry.child.stdout.on('data', (chunk: Buffer) => {
            entry.out += chunk.toString('utf8');
            if (entry.out.includes('READY')) resolvePromise();
          });
          entry.child.stderr.on('data', (chunk: Buffer) => { entry.err += chunk.toString('utf8'); });
          entry.child.once('error', reject);
          entry.child.once('close', (code) => {
            if (!entry.out.includes('READY')) {
              reject(new Error(`worker saiu antes de READY (${code}): ${entry.err}`));
            }
          });
        }),
      ),
    );

    // Aguarda cada filho reportar WON (segurando lock) ou encerrar com HELD
    const outcomePromises = states.map((entry) =>
      new Promise<'WON' | 'HELD'>((resolvePromise, reject) => {
        const check = () => {
          if (entry.out.includes('WON')) {
            entry.outcome = 'WON';
            resolvePromise('WON');
          } else if (entry.out.includes('HELD')) {
            entry.outcome = 'HELD';
            resolvePromise('HELD');
          }
        };
        entry.child.stdout.on('data', check);
        entry.child.once('close', (code) => {
          check();
          if (entry.outcome) return;
          reject(new Error(`worker saiu sem WON/HELD (code=${code}): out=${entry.out} err=${entry.err}`));
        });
        check();
      }),
    );

    // Libera a barreira para todos os processos ao mesmo tempo
    for (const entry of states) entry.child.stdin.end();

    const outcomes = await Promise.all(outcomePromises);
    const won = outcomes.filter((o) => o === 'WON').length;
    const held = outcomes.filter((o) => o === 'HELD').length;

    // Garante que os perdedores já encerraram, depois libera o(s) vencedor(es) limpo(s)
    for (const entry of states) {
      if (entry.outcome === 'WON' && entry.child.exitCode === null) {
        entry.child.kill('SIGTERM');
      }
    }
    await Promise.all(
      states.map((entry) =>
        entry.child.exitCode !== null
          ? Promise.resolve()
          : new Promise<void>((resolvePromise) => { entry.child.once('close', () => resolvePromise()); }),
      ),
    );

    return { won, held };
  } finally {
    for (const entry of states) {
      if (entry.child.exitCode === null) {
        entry.child.kill('SIGKILL');
      }
    }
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

test('Fase 1: adquire lock completo 0600, recusa reaquisição na mesma instância e em outra instância no mesmo processo', () => withTempState(async (state) => {
  const lock = new ControlPlaneProcessLock(state);
  await lock.acquire();
  try {
    assert.equal(lock.held, true);
    assert.ok(lock.owner);
    assert.equal(lock.owner.pid, process.pid);

    const cpDir = join(state, 'control-plane');
    const lockPath = join(cpDir, 'control-plane.lock');
    assert.equal((await stat(cpDir)).mode & 0o777, 0o700);
    assert.equal((await lstat(lockPath)).mode & 0o777, 0o600);
    const parsed = JSON.parse(await readFile(lockPath, 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ['acquired_at', 'pid', 'token']);
    assert.equal(parsed.pid, process.pid);
    assert.equal(parsed.token, lock.owner.token);
    assert.equal(parsed.acquired_at, lock.owner.acquired_at);

    // Sem resíduos temporários
    assert.deepEqual((await readdir(cpDir)).sort(), ['control-plane.lock']);

    // Segunda aquisição na mesma instância recusa imediatamente
    await assert.rejects(() => lock.acquire(), (error: unknown) => {
      assertStableError(error, 'lock_already_acquired', state);
      return true;
    });

    // Segunda instância no mesmo processo encontra PID próprio vivo e recusa sem mutar
    const second = new ControlPlaneProcessLock(state);
    await assert.rejects(() => second.acquire(), (error: unknown) => {
      assertStableError(error, 'lock_held', state);
      return true;
    });
    assert.equal(second.held, false);
    assert.equal((await readFile(lockPath, 'utf8')).trim(), JSON.stringify(parsed));
  } finally {
    await lock.release();
  }

  assert.equal(lock.held, false);
  // Liberação idempotente
  await lock.release();
  await assert.rejects(() => lstat(join(state, 'control-plane', 'control-plane.lock')));

  // Após liberação, nova instância adquire normalmente
  const next = await ControlPlaneProcessLock.acquire(state);
  try {
    assert.equal(next.held, true);
  } finally {
    await next.release();
  }
}));

test('Fase 1: chamadas concorrentes na mesma instância deixam só uma aquisição vencer', () => withTempState(async (state) => {
  const lock = new ControlPlaneProcessLock(state);
  const outcomes = await Promise.allSettled([lock.acquire(), lock.acquire(), lock.acquire()]);
  try {
    const fulfilled = outcomes.filter((item) => item.status === 'fulfilled');
    const rejected = outcomes.filter((item) => item.status === 'rejected') as PromiseRejectedResult[];
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 2);
    for (const item of rejected) {
      assertStableError(item.reason, 'lock_already_acquired', state);
    }
  } finally {
    await lock.release();
  }
}));

test('Fase 1: dois processos reais — segundo falha fechado e diretórios distintos são independentes', () => withTempState(async (stateA) => {
  await withTempState(async (stateB) => {
    const holder = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { ControlPlaneProcessLock } from ${JSON.stringify(LOCK_MODULE_URL)};
         const lock = await ControlPlaneProcessLock.acquire(process.env.STATE_DIR);
         process.stdout.write('LOCKED\\n');
         process.on('SIGTERM', async () => { await lock.release(); process.exit(0); });
         setInterval(() => {}, 1000);`,
      ],
      { env: { ...process.env, STATE_DIR: stateA }, stdio: ['ignore', 'pipe', 'pipe'] },
    );

    try {
      await new Promise<void>((resolvePromise, reject) => {
        let out = '';
        let err = '';
        holder.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
          if (out.includes('LOCKED')) resolvePromise();
        });
        holder.stderr.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
        holder.on('close', (code) => {
          if (!out.includes('LOCKED')) reject(new Error(`holder saiu (${code}): ${err}`));
        });
      });

      // Segundo processo no mesmo estado recusa fechado
      await assert.rejects(() => ControlPlaneProcessLock.acquire(stateA), (error: unknown) => {
        assertStableError(error, 'lock_held', stateA);
        return true;
      });

      // Outro diretório de estado sobe independentemente
      const lockB = await ControlPlaneProcessLock.acquire(stateB);
      try {
        assert.equal(lockB.held, true);
      } finally {
        await lockB.release();
      }
    } finally {
      holder.kill('SIGTERM');
      await new Promise<void>((resolvePromise) => { holder.once('close', () => resolvePromise()); });
    }
  });
}));

test('Fase 1: corrida entre 6 processos reais resolve exatamente 1 vencedor e 5 recusas estáveis', () => withTempState(async (state) => {
  const { won, held } = await runSynchronizedRace(6, state);
  assert.equal(won, 1);
  assert.equal(held, 5);
  assert.deepEqual(await readdir(join(state, 'control-plane')), []);
}));

test('Fase 1: release() nunca apaga lock alheio quando dev/ino ou token mudaram', () => withTempState(async (state) => {
  const lock = await ControlPlaneProcessLock.acquire(state);
  const lockPath = join(state, 'control-plane', 'control-plane.lock');
  const foreignPayload = JSON.stringify({
    pid: process.pid,
    token: randomUUID(),
    acquired_at: new Date().toISOString(),
  }) + '\n';
  await rm(lockPath);
  await writeFile(lockPath, foreignPayload, { mode: 0o600 });

  await lock.release();
  assert.equal(lock.held, false);
  assert.equal(await readFile(lockPath, 'utf8'), foreignPayload, 'lock alheio preservado intacto');
}));

test('Fase 2: roubo determinístico após SIGKILL real de processo dono e corrida de 4 contendentes pelo órfão', () => withTempState(async (state) => {
  // 1. Filho real adquire o lock e morre por SIGKILL (sem release)
  const victim = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { ControlPlaneProcessLock } from ${JSON.stringify(LOCK_MODULE_URL)};
       await ControlPlaneProcessLock.acquire(process.env.STATE_DIR);
       process.stdout.write('LOCKED\\n');
       setInterval(() => {}, 1000);`,
    ],
    { env: { ...process.env, STATE_DIR: state }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  await new Promise<void>((resolvePromise, reject) => {
    let out = '';
    victim.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      if (out.includes('LOCKED')) resolvePromise();
    });
    victim.on('close', (code) => {
      if (!out.includes('LOCKED')) reject(new Error(`victim saiu (${code})`));
    });
  });
  victim.kill('SIGKILL');
  await new Promise<void>((resolvePromise) => { victim.once('close', () => resolvePromise()); });

  const lockPath = join(state, 'control-plane', 'control-plane.lock');
  const orphan = JSON.parse(await readFile(lockPath, 'utf8')) as { pid: number; token: string };
  assert.equal(orphan.pid, victim.pid);
  // AUTO-16: pré-condição do roubo observada, não presumida do evento close — o PID tem
  // de estar morto (ESRCH) antes da corrida; PID reutilizado vivo falharia aqui, alto.
  assert.throws(
    () => process.kill(orphan.pid, 0),
    (error: unknown) => (error as NodeJS.ErrnoException).code === 'ESRCH',
  );

  // 2. Quatro processos competem simultaneamente para roubar o órfão — exatamente 1 vence
  const { won, held } = await runSynchronizedRace(4, state, '{ stableDelayMs: 25 }');
  assert.equal(won, 1);
  assert.equal(held, 3);
  assert.deepEqual(await readdir(join(state, 'control-plane')), []);
}));

test('Fase 2: PID vivo (inclusive antigo ou reciclado) nunca é roubado por relógio', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const deadPid = await spawnDeadPid();
  // Mesmo com acquired_at de anos atrás, se isProcessDead disser falso (PID reciclado vivo), bloqueia sempre.
  const payload = JSON.stringify({
    pid: deadPid,
    token: randomUUID(),
    acquired_at: '2020-01-01T00:00:00.000Z',
  }) + '\n';
  await writeFile(lockPath, payload, { mode: 0o600 });

  await assert.rejects(
    () => ControlPlaneProcessLock.acquire(state, { isProcessDead: () => false }),
    (error: unknown) => {
      assertStableError(error, 'lock_held', state);
      return true;
    },
  );
  assert.equal(await readFile(lockPath, 'utf8'), payload);
}));

test('Fase 2: lock vazio estável é roubado deterministicamente; lock vazio instável falha fechado sem mutação', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');

  // Estável
  await writeFile(lockPath, '', { mode: 0o600 });
  const acquired = await ControlPlaneProcessLock.acquire(state, { emptyGraceMs: 60, stableDelayMs: 20 });
  try {
    assert.equal(acquired.held, true);
    const parsed = JSON.parse(await readFile(lockPath, 'utf8')) as { pid: number };
    assert.equal(parsed.pid, process.pid);
  } finally {
    await acquired.release();
  }

  // Instável: mtime alterado continuamente durante a janela de graça → fail-closed sem remover
  await writeFile(lockPath, '', { mode: 0o600 });
  let bump = 1;
  const tamperTimer = setInterval(() => {
    bump += 1;
    const future = new Date(Date.now() + bump * 1_000);
    void utimes(lockPath, future, future).catch(() => undefined);
  }, 20);
  try {
    await assert.rejects(
      () => ControlPlaneProcessLock.acquire(state, { emptyGraceMs: 140, stableDelayMs: 30 }),
      (error: unknown) => {
        assertStableError(error, ['lock_tampered', 'lock_held'], state);
        return true;
      },
    );
  } finally {
    clearInterval(tamperTimer);
  }
  assert.equal((await lstat(lockPath)).size, 0, 'lock vazio instável não foi removido');
}));

test('Fase 2: adulterações do lock e diretório falham fechado sem mutação nem vazamento de erro cru', () => withTempState(async (state) => {
  const cpDir = join(state, 'control-plane');
  await mkdir(cpDir, { recursive: true, mode: 0o700 });
  const lockPath = join(cpDir, 'control-plane.lock');
  const deadPid = await spawnDeadPid();

  const cases: readonly { readonly name: string; readonly setup: () => Promise<void>; readonly cleanup: () => Promise<void> }[] = [
    {
      name: 'symlink no lock',
      setup: async () => {
        const target = join(state, 'target.txt');
        await writeFile(target, 'x', { mode: 0o600 });
        await symlink(target, lockPath);
      },
      cleanup: async () => { await rm(lockPath, { force: true }); },
    },
    {
      name: 'hardlink (nlink=2) no lock',
      setup: async () => {
        const extra = join(cpDir, 'other-link');
        const payload = JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: new Date().toISOString() }) + '\n';
        await writeFile(lockPath, payload, { mode: 0o600 });
        await link(lockPath, extra);
      },
      cleanup: async () => {
        await rm(join(cpDir, 'other-link'), { force: true });
        await rm(lockPath, { force: true });
      },
    },
    {
      name: 'permissões amplas 0644 no lock',
      setup: async () => {
        const payload = JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: new Date().toISOString() }) + '\n';
        await writeFile(lockPath, payload, { mode: 0o600 });
        await chmod(lockPath, 0o644);
      },
      cleanup: async () => { await rm(lockPath, { force: true }); },
    },
    {
      name: 'diretório no lugar do lock',
      setup: async () => { await mkdir(lockPath, { mode: 0o700 }); },
      cleanup: async () => { await rm(lockPath, { recursive: true, force: true }); },
    },
    {
      name: 'JSON inválido não-vazio',
      setup: async () => { await writeFile(lockPath, '{corrompido\n', { mode: 0o600 }); },
      cleanup: async () => { await rm(lockPath, { force: true }); },
    },
    {
      name: 'campos extras no payload',
      setup: async () => {
        const payload = JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: new Date().toISOString(), extra: 1 }) + '\n';
        await writeFile(lockPath, payload, { mode: 0o600 });
      },
      cleanup: async () => { await rm(lockPath, { force: true }); },
    },
    {
      name: 'timestamp não-canônico no payload',
      setup: async () => {
        const payload = JSON.stringify({ pid: deadPid, token: randomUUID(), acquired_at: '2026-12-17T00:00:00+00:00' }) + '\n';
        await writeFile(lockPath, payload, { mode: 0o600 });
      },
      cleanup: async () => { await rm(lockPath, { force: true }); },
    },
    {
      name: 'payload maior que 512 bytes',
      setup: async () => { await writeFile(lockPath, ' '.repeat(600), { mode: 0o600 }); },
      cleanup: async () => { await rm(lockPath, { force: true }); },
    },
  ];

  for (const item of cases) {
    await item.setup();
    const before = await lstat(lockPath);
    try {
      await assert.rejects(
        () => ControlPlaneProcessLock.acquire(state, { emptyGraceMs: 40, stableDelayMs: 15 }),
        (error: unknown) => {
          assertStableError(error, 'lock_tampered', state);
          return true;
        },
        `caso deveria falhar fechado: ${item.name}`,
      );
      const after = await lstat(lockPath);
      assert.equal(after.dev, before.dev, `${item.name}: dev alterado`);
      assert.equal(after.ino, before.ino, `${item.name}: ino alterado`);
      assert.equal(after.size, before.size, `${item.name}: size alterado`);
    } finally {
      await item.cleanup();
    }
  }

  // Diretório control-plane com permissões amplas falha fechado
  await chmod(cpDir, 0o755);
  try {
    await assert.rejects(() => ControlPlaneProcessLock.acquire(state), (error: unknown) => {
      assertStableError(error, 'lock_tampered', state);
      return true;
    });
  } finally {
    await chmod(cpDir, 0o700);
  }

  // Diretório control-plane como symlink falha fechado sem mutar o destino
  await rm(cpDir, { recursive: true, force: true });
  const symlinkTarget = join(state, 'real-dir');
  await mkdir(symlinkTarget, { mode: 0o700 });
  await symlink(symlinkTarget, cpDir);
  try {
    await assert.rejects(() => ControlPlaneProcessLock.acquire(state), (error: unknown) => {
      assertStableError(error, 'lock_tampered', state);
      return true;
    });
    assert.deepEqual(await readdir(symlinkTarget), []);
  } finally {
    await rm(cpDir, { force: true });
    await rm(symlinkTarget, { recursive: true, force: true });
  }

  // Diretório de estado inexistente falha com erro estável sem vazar caminho
  const missing = resolve(state, 'nao-existe-aqui');
  await assert.rejects(() => ControlPlaneProcessLock.acquire(missing), (error: unknown) => {
    assertStableError(error, 'invalid_state_directory', missing);
    return true;
  });
}));

test('Fase 3 pré-condição: openControlPlaneCore exige lock como primeira ação; leases e journal recusam lock alheio ou liberado', () => withTempState(async (state) => {
  await withTempState(async (otherState) => {
    const core = await openControlPlaneCore(state);
    try {
      // Segundo CP sobre o mesmo estado falha antes de abrir leases/journal ou cunhar epoch
      await assert.rejects(() => openControlPlaneCore(state), (error: unknown) => {
        assertStableError(error, 'lock_held', state);
        return true;
      });

      // Com lock válido, leases e journal operam normalmente
      const granted = await core.leases.grant({
        workspace_id: 'gubern',
        task_id: TASK,
        worker_id: 'firmvs-owner',
        session_id: randomUUID(),
        dispatch_id: 'a'.repeat(64),
        attempt_number: 1,
        effect_scope: 'b'.repeat(64),
      });
      assert.equal(granted.ok, true);
      const sessionId = randomUUID();
      const appended = await core.events.append(sessionId, [{ seq: 1, frame: { type: 'text_delta', text: 'ok' } }]);
      assert.equal(appended.appended, 1);

      // Lock de outro diretório de estado é recusado na abertura de leases e journal
      await assert.rejects(() => ControlPlaneLeaseStore.open(otherState, { processLock: core.lock }), (error: unknown) => {
        assertStableError(error, 'lock_not_held', otherState);
        return true;
      });
      await assert.rejects(() => EventJournal.open(otherState, { processLock: core.lock }), (error: unknown) => {
        assertStableError(error, 'lock_not_held', otherState);
        return true;
      });
    } finally {
      await core.close();
    }

    // Após close(), mutações em leases e journal falham fechadas
    await assert.rejects(() => core.leases.grant({
      workspace_id: 'gubern',
      task_id: TASK,
      worker_id: 'firmvs-owner',
      session_id: randomUUID(),
      dispatch_id: 'c'.repeat(64),
      attempt_number: 2,
      effect_scope: 'd'.repeat(64),
    }), (error: unknown) => {
      assertStableError(error, 'lock_not_held', state);
      return true;
    });
    await assert.rejects(
      () => core.events.append(randomUUID(), [{ seq: 1, frame: { type: 'text_delta', text: 'no' } }]),
      (error: unknown) => {
        assertStableError(error, 'lock_not_held', state);
        return true;
      },
    );
  });
}));
