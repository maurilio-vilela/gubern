import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RuntimeBackoffSupervisor,
  acquireSupervisorLifeLock,
  readSupervisorStatus,
  requestSupervisorStop,
  waitForSupervisorStop,
  writeSupervisorStatus,
  type RuntimeBackoffSupervisorDeps,
  type RuntimeBackoffSupervisorStatus,
} from '../src/runtime-backoff-supervisor.js';

// AUTO-28 (inventário nº 4): ramos não cobertos de
// src/runtime-backoff-supervisor.ts nas suítes diretas (runtime-backoff-
// supervisor, -chaos e lock-wx-window: 92,61% de linhas na medição desta
// frente), pinados diretamente. SOMENTE TESTES — nenhum src/ tocado e
// nenhum fail-open provado; régua verificação-primeiro.
//
// Resíduos honestos (sem gancho de sincronia determinístico, documentados
// e não forjados aqui): "lock/status mudou durante a leitura" entre o
// lstat e o stat do handle aberto (JS 153-154, 741-742); as corridas do
// roubo do lock vazio (rename/lstat do .stale falhando ou identidade
// divergente, JS 547-563); a falha de escrita/sync do tmp do lock
// (JS 604-607) e o erro não-EEXIST do link de publicação (JS 614-616) —
// nenhum deles alcançável sem um gancho entre as chamadas ao SO.

const LOCK_FILE = 'runtime-backoff-supervisor.lock';
const STATUS_FILE = 'runtime-backoff-supervisor.json';
const TS = '2026-12-14T12:00:00.000Z';
const UNRESOLVED = 'Diretório de estado do supervisor não pôde ser resolvido.';
const NONE_RUNNING = 'Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).';
const ZEROS: RuntimeBackoffSupervisorStatus = {
  running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0,
  outcomes: { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 },
};

async function root(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-supervisor-cov-'));
  t.after(async () => {
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

function deps(stateDirectory: string, extra: Partial<RuntimeBackoffSupervisorDeps> = {}): RuntimeBackoffSupervisorDeps {
  return {
    stateDirectory,
    delegate: async () => { throw new Error('delegado não devia ser chamado'); },
    listRecords: async () => [],
    loadProfiles: async () => [],
    verifyLedger: async () => ({ valid: true, event_count: 0, head_hash: null }),
    ...extra,
  };
}

async function writeLock(dir: string, content: string): Promise<void> {
  await writeFile(join(dir, LOCK_FILE), content, { encoding: 'utf8', mode: 0o600 });
}

test('run() recusa intervalo inválido com erro estável antes de qualquer tick', async (t) => {
  const supervisor = new RuntimeBackoffSupervisor(deps(await root(t)));
  for (const invalid of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      supervisor.run(invalid),
      (error: unknown) => error instanceof Error && error.message === 'Intervalo do supervisor é inválido.',
    );
  }
});

test('run() com sleep injetado espera por ele uma vez e sai quando a parada vence o intervalo', async (t) => {
  const dir = await root(t);
  let sleeps = 0;
  let supervisor!: RuntimeBackoffSupervisor;
  supervisor = new RuntimeBackoffSupervisor(deps(dir, {
    sleep: async (ms) => { sleeps += 1; assert.equal(ms, 0); supervisor.stop(); },
  }));
  await supervisor.run(0);
  assert.equal(sleeps, 1);
});

test('delegationAutoDispatch que lança vira failed-closed auditável; o que sucede roda uma vez e só em tick saudável', async (t) => {
  const dir = await root(t);
  let calls = 0;
  const failing = new RuntimeBackoffSupervisor(deps(dir, {
    delegationAutoDispatch: async () => { calls += 1; throw new Error('dispatch quebrado'); },
  }));
  const summary = await failing.tickOnce();
  assert.equal(summary.failed_closed_global, false);
  assert.equal(summary.entries.length, 1);
  assert.equal(summary.entries[0]?.outcome, 'failed-closed');
  assert.equal(summary.entries[0]?.dispatch_id, null);
  assert.equal(summary.entries[0]?.session_id, null);
  assert.equal(failing.getSnapshot({ running: false, pid: null, started_at: null }).outcomes['failed-closed'], 1);
  assert.equal(calls, 1);

  const succeeding = new RuntimeBackoffSupervisor(deps(dir, {
    delegationAutoDispatch: async () => { calls += 1; },
  }));
  const ok = await succeeding.tickOnce();
  assert.deepEqual(ok.entries, []);
  assert.equal(ok.failed_closed_global, false);
  assert.equal(calls, 2);

  // Tick parado de imediato: despacho automático não roda.
  const stopped = new RuntimeBackoffSupervisor(deps(dir, {
    shouldStop: () => true,
    delegationAutoDispatch: async () => { calls += 1; },
  }));
  const stoppedSummary = await stopped.tickOnce();
  assert.equal(stoppedSummary.stopped, true);
  assert.equal(calls, 2);
});

test('diretório de estado inexistente no caminho global: tick fecha sem erro cru e sem criar o diretório', async (t) => {
  const dir = await root(t);
  const missing = join(dir, 'nao-existe');
  const supervisor = new RuntimeBackoffSupervisor(deps(missing, {
    listRecords: async () => { throw new Error('enumeração quebrada'); },
  }));
  const summary = await supervisor.tickOnce();
  assert.equal(summary.failed_closed_global, true);
  assert.deepEqual(summary.entries, []);
  await assert.rejects(stat(missing), /ENOENT/);
});

test('acquireSupervisorLifeLock recusa pid inválido com erro estável, sem escrever nada', async (t) => {
  const dir = await root(t);
  for (const pid of [0, -1, 1.5, Number.NaN]) {
    await assert.rejects(
      acquireSupervisorLifeLock(dir, pid),
      (error: unknown) => error instanceof Error && error.message === 'PID inválido para o lock de vida do supervisor.',
    );
  }
  assert.deepEqual(await readdir(dir), []);
});

test('acquire em diretório somente leitura falha fechado com erro estável e sem resíduo', async (t) => {
  const dir = await root(t);
  await chmod(dir, 0o500);
  await assert.rejects(
    acquireSupervisorLifeLock(dir),
    (error: unknown) => error instanceof Error
      && error.message === 'Lock de vida do supervisor não pôde ser adquirido.',
  );
  await chmod(dir, 0o700);
  assert.deepEqual(await readdir(dir), []);
});

test('release() nunca apaga lock de outro dono nem corrompido, e a segunda chamada é no-op', async (t) => {
  const dir = await root(t);
  const release = await acquireSupervisorLifeLock(dir);
  // Outro dono publica o lock por cima: a liberação não pode removê-lo.
  await writeLock(dir, JSON.stringify({ pid: process.pid + 1, started_at: TS }));
  await release();
  await release();
  const kept = JSON.parse(await readFile(join(dir, LOCK_FILE), 'utf8')) as { pid: number };
  assert.equal(kept.pid, process.pid + 1);

  // Lock corrompido/deletado antes da liberação: release resolve em silêncio.
  const dir2 = await root(t);
  const release2 = await acquireSupervisorLifeLock(dir2);
  await rm(join(dir2, LOCK_FILE));
  await release2();
  await release2();
  assert.deepEqual(await readdir(dir2), []);
});

test('requestSupervisorStop: lock do próprio processo, pid morto e conteúdos inválidos têm erro estável próprio', async (t) => {
  const dir = await root(t);
  await writeLock(dir, JSON.stringify({ pid: process.pid, started_at: TS }) + '\n');
  await assert.rejects(
    requestSupervisorStop(dir),
    /O processo atual é o próprio supervisor; use a parada interna do loop\./,
  );
  assert.equal(await waitForSupervisorStop(dir, 0), false);

  const exited = spawnSync(process.execPath, ['-e', '']);
  assert.equal(typeof exited.pid, 'number');
  await writeLock(dir, JSON.stringify({ pid: exited.pid, started_at: TS }) + '\n');
  await assert.rejects(
    requestSupervisorStop(dir),
    new RegExp(`O supervisor registrado no lock \\(pid ${exited.pid}\\) já está morto; nada a sinalizar\\.`),
  );
  assert.equal(await waitForSupervisorStop(dir, 10), true);

  // pid 0 (forma canônica, conteúdo inválido), JSON quebrado e JSON
  // não-canônico (espaços) embrulham no mesmo "nenhum supervisor" estável.
  for (const content of [
    JSON.stringify({ pid: 0, started_at: TS }) + '\n',
    'não é json\n',
    JSON.stringify({ pid: process.pid, started_at: TS }, null, 2) + '\n',
  ]) {
    await writeLock(dir, content);
    await assert.rejects(
      requestSupervisorStop(dir),
      (error: unknown) => error instanceof Error && error.message === NONE_RUNNING,
    );
  }
});

test('readSupervisorStatus: arquivo inválido, contagens forjadas e forma não-canônica degradam a zeros sem criar estado', async (t) => {
  const dir = await root(t);
  const valid: RuntimeBackoffSupervisorStatus = { ...ZEROS, tick_count: 3 };
  const invalidBodies: string[] = [
    JSON.stringify({ ...valid, tick_count: -1 }, null, 2) + '\n',
    JSON.stringify({ ...valid, outcomes: { ...valid.outcomes, forjado: 1 } }, null, 2) + '\n',
    JSON.stringify(valid), // compacto: não é a forma do escritor pretty
  ];
  for (const body of invalidBodies) {
    await writeFile(join(dir, STATUS_FILE), body, { encoding: 'utf8', mode: 0o600 });
    assert.deepEqual(await readSupervisorStatus(dir), ZEROS);
  }
  const missing = join(dir, 'sem-estado');
  assert.deepEqual(await readSupervisorStatus(missing), ZEROS);
  await assert.rejects(stat(missing), /ENOENT/);
});

test('writeSupervisorStatus: diretório inexistente tem erro estável; somente leitura rejeita sem resíduo nem arquivo', async (t) => {
  const dir = await root(t);
  await assert.rejects(
    writeSupervisorStatus(join(dir, 'nao-existe'), ZEROS),
    (error: unknown) => error instanceof Error && error.message === UNRESOLVED,
  );
  await chmod(dir, 0o500);
  await assert.rejects(writeSupervisorStatus(dir, ZEROS));
  await chmod(dir, 0o700);
  const names = await readdir(dir);
  assert.equal(names.some((name) => name.includes('.tmp')), false);
  assert.equal(names.includes(STATUS_FILE), false);
});
