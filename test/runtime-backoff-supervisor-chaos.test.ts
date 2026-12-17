import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  type SupervisorLogEntry,
} from '../src/runtime-backoff-supervisor.js';
import {
  GUBERN_RUNTIME_PROTOCOL,
  createRuntimeDispatchIdentity,
  createRuntimeEffectScope,
  listRuntimeSessionRecords,
  saveRuntimeSessionRecord,
  type RuntimeSessionRecordV4,
} from '../src/runtime-session.js';
import type { RuntimeAgentTask, RuntimeAutoRetryResult } from '../src/runtime-adapter.js';
import { runnerCommandFingerprint, type RunnerProfile } from '../src/sandbox-runner.js';

// C7-03: superfície direta do supervisor além das suítes nominais (S1-S12) e do
// caos de estado persistido (supervisor-state-chaos): construtor/relógio/deps
// forjados, coleções impossíveis, resultado forjado do delegado, ticks
// concorrentes na mesma instância e diretórios impossíveis nas funções de
// ciclo de vida. Nenhum host real é exercitado; o delegado é um fake local.

const PLAN_REVISION = '2026-12-14T12:00:00.000Z';
const RECOVERED_AT = '2026-12-14T12:00:00.000Z';
const NOW_MS = Date.parse('2026-12-14T13:00:00.000Z'); // bem depois do atraso de 30s da 1ª tentativa

function taskObject(): RuntimeAgentTask {
  return {
    task_id: 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31',
    workspace_id: 'firmvs',
    objective: 'Chaos do supervisor',
    constraints: ['Manter escopo'],
    context_refs: ['AGENTS.md'],
    acceptance_criteria: ['Não repetir efeito concluído'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
  };
}

function profile(): RunnerProfile {
  return {
    id: 'local-bridge', executable: '/usr/bin/true', args: ['--version'], protocol_version: 2,
    timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048, process_limit: 64,
    file_size_mb: 512, max_output_bytes: 262144,
    automatic_retry: { max_automatic_attempts: 2 },
  };
}

async function fixture(t: test.TestContext): Promise<{ root: string; deps: RuntimeBackoffSupervisorDeps; calls: string[] }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-supervisor-chaos-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const identity = createRuntimeDispatchIdentity({ task: taskObject(), plan_revision: PLAN_REVISION, profile: profile() });
  const record: RuntimeSessionRecordV4 = {
    schema_version: 4, protocol: GUBERN_RUNTIME_PROTOCOL, protocol_version: 2,
    session_id: randomUUID(), task_id: taskObject().task_id, workspace_id: 'firmvs',
    profile_id: 'local-bridge', command_sha256: runnerCommandFingerprint(profile()),
    dispatch_id: identity.dispatch_id, request_sha256: identity.request_sha256, limits: identity.limits,
    effect_scope: createRuntimeEffectScope({ dispatch_id: identity.dispatch_id, request_sha256: identity.request_sha256 }),
    effect_attestation: 'none', status: 'interrupted',
    started_at: RECOVERED_AT, recovered_at: RECOVERED_AT,
    recovery_reason: 'operator_confirmed_process_stopped',
  };
  await saveRuntimeSessionRecord(root, record);
  const calls: string[] = [];
  const deps: RuntimeBackoffSupervisorDeps = {
    stateDirectory: root,
    now: () => NOW_MS,
    listRecords: () => listRuntimeSessionRecords(root),
    loadProfiles: async () => [profile()],
    verifyLedger: async () => ({ valid: true, event_count: 0, head_hash: null }),
    delegate: async (previous) => {
      calls.push(previous.session_id);
      return { outcome: 'exhausted', previous, automatic_attempts: 0, max_automatic_attempts: 2 };
    },
  };
  return { root, deps, calls };
}

async function readLog(root: string): Promise<SupervisorLogEntry[]> {
  const raw = await readFile(join(root, 'runtime-backoff-supervisor.log'), 'utf8');
  return raw.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as SupervisorLogEntry);
}

test('construtor recusa dependências estruturalmente impossíveis com erro estável, nunca TypeError cru', async (t) => {
  const { deps } = await fixture(t);
  const forged: unknown[] = [
    null, undefined, 42, 'x', [],
    { ...deps, stateDirectory: 123 },
    { ...deps, stateDirectory: '' },
    { stateDirectory: deps.stateDirectory },
    { ...deps, delegate: 'x' },
    { ...deps, now: 1 },
    { ...deps, listRecords: null },
    { ...deps, shouldStop: 'no' },
    { ...deps, signal: {} },
    { ...deps, signal: null },
  ];
  for (const candidate of forged) {
    assert.throws(
      () => new RuntimeBackoffSupervisor(candidate as RuntimeBackoffSupervisorDeps),
      (error: unknown) => error instanceof Error && !(error instanceof TypeError)
        && error.message === 'Dependências do supervisor são inválidas.',
    );
  }
  assert.doesNotThrow(() => new RuntimeBackoffSupervisor(deps));
});

test('relógio impossível é recusado antes de qualquer delegação, com erro estável PT', async (t) => {
  const { deps, calls } = await fixture(t);
  for (const now of [() => NaN, () => -1, () => 1.5, () => 'x' as never, () => Infinity]) {
    const supervisor = new RuntimeBackoffSupervisor({ ...deps, now });
    await assert.rejects(supervisor.tickOnce(), (error: unknown) => error instanceof Error
      && !(error instanceof RangeError) && !(error instanceof TypeError)
      && error.message === 'Relógio do supervisor é inválido.');
  }
  assert.equal(calls.length, 0);
});

test('shouldStop que lança é tratado como parada pedida; valor não-booleano não para', async (t) => {
  const { deps, calls } = await fixture(t);
  const throwing = new RuntimeBackoffSupervisor({
    ...deps,
    shouldStop: () => { throw new Error('falha com caminho /home/segredo/x'); },
  });
  const stopped = await throwing.tickOnce();
  assert.equal(stopped.stopped, true);
  assert.deepEqual(stopped.entries, []);
  assert.equal(calls.length, 0);

  const truthy = new RuntimeBackoffSupervisor({ ...deps, shouldStop: () => 'yes' as never });
  const proceeded = await truthy.tickOnce();
  assert.equal(proceeded.stopped, false);
  assert.equal(calls.length, 1);
});

test('coleções impossíveis de registros/perfis falham fechado globalmente sem delegar', async (t) => {
  const { deps, calls } = await fixture(t);
  const sparseRecords: unknown[] = [];
  sparseRecords.length = 2;
  const variants: Partial<RuntimeBackoffSupervisorDeps>[] = [
    { listRecords: async () => null as never },
    { listRecords: async () => [null] as never },
    { listRecords: async () => sparseRecords as never },
    { loadProfiles: async () => null as never },
    { loadProfiles: async () => [42] as never },
  ];
  for (const extra of variants) {
    const supervisor = new RuntimeBackoffSupervisor({ ...deps, ...extra });
    const summary = await supervisor.tickOnce();
    assert.equal(summary.failed_closed_global, true);
    assert.equal(summary.entries[0]?.outcome, 'failed-closed');
  }
  assert.equal(calls.length, 0);
});

test('resultado forjado do delegado vira failed-closed e nunca polui as contagens', async (t) => {
  const { root, deps, calls } = await fixture(t);
  const forgedResults: unknown[] = [
    null, 'attempt', 42,
    { outcome: 'bogus' },
    { outcome: 'created' },
    { outcome: 'replay' },
    { outcome: 'attempt' },
    { outcome: 'attempt', handle: null },
    { outcome: 'attempt', handle: { session_id: 123, replayed: false } },
    { outcome: 'attempt', handle: { session_id: '', replayed: false } },
    { outcome: 'attempt', handle: { session_id: 's1', replayed: 'yes' } },
  ];
  for (const forged of forgedResults) {
    const supervisor = new RuntimeBackoffSupervisor({
      ...deps,
      delegate: async (previous) => { calls.push(previous.session_id); return forged as RuntimeAutoRetryResult; },
    });
    const summary = await supervisor.tickOnce();
    assert.equal(summary.entries.length, 1);
    assert.equal(summary.entries[0]?.outcome, 'failed-closed');
    const snapshot = supervisor.getSnapshot({ running: false, pid: null, started_at: null });
    assert.deepEqual(Object.keys(snapshot.outcomes).sort(), ['created', 'exhausted', 'failed-closed', 'not-due', 'replay']);
    assert.equal(snapshot.outcomes['failed-closed'], 1);
  }
  assert.equal(calls.length, forgedResults.length);
  const log = await readLog(root);
  assert.ok(log.every((entry) => entry.outcome === 'failed-closed'));
});

test('resultados legítimos do delegado passam com a semântica existente', async (t) => {
  const { deps } = await fixture(t);
  const notDue = new RuntimeBackoffSupervisor({
    ...deps,
    delegate: async (previous) => ({
      outcome: 'not-due', previous, due_at: RECOVERED_AT, delay_seconds: 30,
      automatic_attempt_number: 1, max_automatic_attempts: 2,
    }),
  });
  assert.equal((await notDue.tickOnce()).entries[0]?.outcome, 'not-due');

  const created = new RuntimeBackoffSupervisor({
    ...deps,
    delegate: async () => ({ outcome: 'attempt', handle: { session_id: 'sess-nova', replayed: false } }) as RuntimeAutoRetryResult,
  });
  const createdEntry = (await created.tickOnce()).entries[0];
  assert.equal(createdEntry?.outcome, 'created');
  assert.equal(createdEntry?.created_session_id, 'sess-nova');
  assert.equal(createdEntry?.automatic_attempt_number, 1);

  const replayed = new RuntimeBackoffSupervisor({
    ...deps,
    delegate: async () => ({ outcome: 'attempt', handle: { session_id: 'sess-nova', replayed: true } }) as RuntimeAutoRetryResult,
  });
  const replayEntry = (await replayed.tickOnce()).entries[0];
  assert.equal(replayEntry?.outcome, 'replay');
  assert.equal(replayEntry?.automatic_attempt_number, undefined);
});

test('ticks concorrentes na mesma instância são serializados: a ponta é delegada uma única vez', async (t) => {
  const { deps } = await fixture(t);
  let enumerations = 0;
  let delegateCalls = 0;
  let releaseDelegate: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { releaseDelegate = resolve; });
  const records = await deps.listRecords!();
  const supervisor = new RuntimeBackoffSupervisor({
    ...deps,
    listRecords: async () => { enumerations += 1; return enumerations === 1 ? records : []; },
    delegate: async (previous) => {
      delegateCalls += 1;
      await gate;
      return { outcome: 'exhausted', previous, automatic_attempts: 0, max_automatic_attempts: 2 };
    },
  });
  const first = supervisor.tickOnce();
  const second = supervisor.tickOnce();
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  releaseDelegate();
  const [firstSummary, secondSummary] = await Promise.all([first, second]);
  assert.equal(delegateCalls, 1);
  assert.equal(firstSummary.entries[0]?.outcome, 'exhausted');
  assert.deepEqual(secondSummary.entries, []);
  assert.equal(supervisor.getSnapshot({ running: false, pid: null, started_at: null }).tick_count, 2);
});

test('getSnapshot forjado é recusado com erro estável; válido compõe os contadores', async (t) => {
  const { deps } = await fixture(t);
  const supervisor = new RuntimeBackoffSupervisor(deps);
  await supervisor.tickOnce();
  const forged: unknown[] = [
    null, 'x',
    { running: 'yes', pid: null, started_at: null },
    { running: false, pid: 'x', started_at: null },
    { running: false, pid: 0, started_at: null },
    { running: true, pid: 1.5, started_at: null },
    { running: false, pid: null, started_at: 12345 },
    { running: false, pid: null, started_at: 'não-data' },
  ];
  for (const candidate of forged) {
    assert.throws(
      () => supervisor.getSnapshot(candidate as never),
      (error: unknown) => error instanceof Error && !(error instanceof TypeError)
        && error.message === 'Snapshot do supervisor é inválido.',
    );
  }
  const snapshot = supervisor.getSnapshot({ running: true, pid: process.pid, started_at: RECOVERED_AT });
  assert.equal(snapshot.tick_count, 1);
  assert.equal(snapshot.outcomes.exhausted, 1);
});

test('writeSupervisorStatus recusa status forjado sem escrever o arquivo', async (t) => {
  const { root } = await fixture(t);
  const forged: unknown[] = [
    null,
    { running: true, pid: null, started_at: null, last_tick_at: null, tick_count: 0, outcomes: { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 } },
    { running: false, pid: null, started_at: null, last_tick_at: null, tick_count: -1, outcomes: { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 } },
    { running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0, outcomes: {} },
    { running: false, pid: 'x', started_at: null, last_tick_at: null, tick_count: 0, outcomes: { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 } },
  ];
  for (const candidate of forged) {
    await assert.rejects(
      writeSupervisorStatus(root, candidate as never),
      (error: unknown) => error instanceof Error && !(error instanceof TypeError),
    );
  }
  assert.equal(existsSync(join(root, 'runtime-backoff-supervisor.json')), false);
  await assert.rejects(writeSupervisorStatus(123 as never, {
    running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0,
    outcomes: { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 },
  }), (error: unknown) => error instanceof Error && error.message === 'Diretório de estado do supervisor é inválido.');
});

test('funções de ciclo de vida com diretório impossível não vazam caminho absoluto nem TypeError cru', async (t) => {
  const { root } = await fixture(t);
  const missing = join(root, 'inexistente');

  await assert.rejects(acquireSupervisorLifeLock(123 as never), (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && error.message === 'Diretório de estado do supervisor é inválido.');
  await assert.rejects(acquireSupervisorLifeLock(missing), (error: unknown) => error instanceof Error
    && !error.message.includes(root) && error.message === 'Diretório de estado do supervisor não pôde ser resolvido.');

  await assert.rejects(requestSupervisorStop(123 as never), (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && error.message === 'Diretório de estado do supervisor é inválido.');
  await assert.rejects(requestSupervisorStop(missing), (error: unknown) => error instanceof Error
    && !error.message.includes(root)
    && error.message === 'Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).');

  assert.equal(await waitForSupervisorStop(missing, 10), true);
  await assert.rejects(waitForSupervisorStop(root, NaN), (error: unknown) => error instanceof Error
    && error.message === 'Espera do supervisor é inválida.');
  await assert.rejects(waitForSupervisorStop(root, -1), /Espera do supervisor é inválida\./);
  await assert.rejects(waitForSupervisorStop(123 as never, 10), /Espera do supervisor é inválida\./);

  assert.deepEqual(await readSupervisorStatus(123 as never), {
    running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0,
    outcomes: { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 },
  });
});

test('run com intervalo impossível é recusado antes do primeiro tick', async (t) => {
  const { deps, calls } = await fixture(t);
  const supervisor = new RuntimeBackoffSupervisor(deps);
  for (const interval of [NaN, -1, Infinity]) {
    await assert.rejects(supervisor.run(interval), (error: unknown) => error instanceof Error
      && error.message === 'Intervalo do supervisor é inválido.');
  }
  assert.equal(calls.length, 0);
});

test('log indisponível no caminho global devolve o resumo fechado sem lançar erro cru', async (t) => {
  const { root } = await fixture(t);
  const filePath = join(root, 'arquivo-comum');
  await writeFile(filePath, 'x', { mode: 0o600 });
  const supervisor = new RuntimeBackoffSupervisor({
    stateDirectory: filePath,
    delegate: async (previous) => ({ outcome: 'exhausted', previous, automatic_attempts: 0, max_automatic_attempts: 2 }),
    listRecords: async () => { throw new Error('enumeração quebrada em ' + root); },
  });
  const summary = await supervisor.tickOnce();
  assert.equal(summary.failed_closed_global, true);
  assert.deepEqual(summary.entries, []);
});
