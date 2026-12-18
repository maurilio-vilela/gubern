import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acquireRuntimeSessionMutationLock,
  appendRuntimeSessionStarted,
  createRuntimeDispatchIdentity,
  hasAttemptLineage,
  isRuntimeSessionV4,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  runtimeSessionMutationLockExists,
  saveRuntimeSessionRecord,
  type RuntimeSessionRecordV2,
  type RuntimeSessionRecordV4,
} from '../src/runtime-session.js';
import type { RunnerProfile } from '../src/sandbox-runner.js';

// Coverage-pinning suite for src/runtime-session.ts (AUTO-15, GUB-017,
// C8-INV nº 3): branches the union measurement of Frente 196-AUTO left
// uncovered (91,42% of lines) are pinned directly here — the v4 return of
// isRuntimeSessionV4, the non-serializable throw of the canonical-JSON
// fingerprinter, the v4 protocol-fields / finished_at / nonterminal /
// terminal-incomplete / attestation / summary-on-nonterminal guards of
// sessionRecordFromUnknown (exercised through saveRuntimeSessionRecord,
// which validates before touching state), and the directory/file/open/JSON
// error branches of read/save. SOMENTE TESTES: no src/ is touched; every
// pin asserts the behavior already in place (stable PT errors, no absolute
// host path, no raw OS code, no partial write). Race guards between
// lstat/open/stat/realpath have no observable synchronization hook and are
// documented as honest residual in docs/34 (Frente 198-AUTO), like
// AUTO-10..AUTO-14.

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const RETRY_OF_ID = '22222222-2222-4222-8222-222222222222';
const TASK_ID = 'task_11111111-1111-4111-8111-111111111111';
const LIMITS = {
  timeout_seconds: 60, cpu_seconds: 30, memory_mb: 512,
  process_limit: 8, file_size_mb: 64, max_output_bytes: 65536,
};

function validV2(overrides: Record<string, unknown> = {}): RuntimeSessionRecordV2 {
  return {
    schema_version: 2,
    protocol: 'gubern.runtime.v1',
    session_id: SESSION_ID,
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    profile_id: 'default',
    command_sha256: 'a'.repeat(64),
    status: 'starting',
    started_at: '2026-01-01T00:00:00.000Z',
    dispatch_id: 'b'.repeat(64),
    request_sha256: 'c'.repeat(64),
    limits: { ...LIMITS },
    ...overrides,
  } as RuntimeSessionRecordV2;
}

function terminalV2(overrides: Record<string, unknown> = {}): RuntimeSessionRecordV2 {
  return validV2({
    status: 'succeeded',
    finished_at: '2026-01-01T00:01:00.000Z',
    duration_ms: 60000,
    exit_code: 0,
    runner_status: 'completed',
    result_status: 'succeeded',
    ...overrides,
  });
}

function validV4(overrides: Record<string, unknown> = {}): RuntimeSessionRecordV4 {
  return {
    schema_version: 4,
    protocol: 'gubern.runtime.v1',
    protocol_version: 2,
    effect_scope: 'd'.repeat(64),
    effect_attestation: 'none',
    session_id: SESSION_ID,
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    profile_id: 'default',
    command_sha256: 'a'.repeat(64),
    status: 'succeeded',
    started_at: '2026-01-01T00:00:00.000Z',
    finished_at: '2026-01-01T00:01:00.000Z',
    duration_ms: 60000,
    exit_code: 0,
    runner_status: 'completed',
    result_status: 'succeeded',
    dispatch_id: 'b'.repeat(64),
    request_sha256: 'c'.repeat(64),
    limits: { ...LIMITS },
    ...overrides,
  } as unknown as RuntimeSessionRecordV4;
}

async function tempRoot(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-session-cov-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  return root;
}

function assertNoRawLeak(error: unknown, root?: string): string {
  assert.ok(error instanceof Error, 'expected an Error');
  assert.ok(!(error instanceof TypeError), `raw TypeError leaked: ${error.message}`);
  assert.ok(!/ENOENT|EACCES|ENOTDIR|EPERM|ERR_INVALID/.test(error.message), `raw OS error leaked: ${error.message}`);
  if (root) assert.ok(!error.message.includes(root), `absolute path leaked: ${error.message}`);
  return error.message;
}

async function rejectsWith(promise: Promise<unknown>, pattern: RegExp, root?: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    assert.match(assertNoRawLeak(error, root), pattern);
    return;
  }
  assert.fail(`expected rejection matching ${pattern}`);
}

test('isRuntimeSessionV4/hasAttemptLineage: direct return values and stable throw', () => {
  assert.equal(isRuntimeSessionV4(validV2()), false);
  assert.equal(isRuntimeSessionV4(validV4()), true);
  assert.equal(hasAttemptLineage(validV2()), false);
  assert.equal(hasAttemptLineage(validV4({
    attempt_id: 'e'.repeat(64), attempt_number: 2, retry_of_session_id: RETRY_OF_ID,
  })), true);
  for (const bad of [null, undefined, 42, 'x', []] as unknown[]) {
    assert.throws(
      () => isRuntimeSessionV4(bad as never),
      (error: unknown) => /Registro de Runtime Session inválido/.test(assertNoRawLeak(error)),
    );
    assert.throws(
      () => hasAttemptLineage(bad as never),
      (error: unknown) => /Registro de Runtime Session inválido/.test(assertNoRawLeak(error)),
    );
  }
});

test('canonical fingerprint refuses non-serializable and undefined task values', () => {
  const profile = {
    id: 'local-bridge', executable: '/usr/bin/true', args: ['--version'], protocol_version: 2,
    timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048, process_limit: 64,
    file_size_mb: 512, max_output_bytes: 262144,
  } as RunnerProfile;
  const task = {
    task_id: TASK_ID,
    workspace_id: 'firmvs',
    objective: 'pin fingerprint guards',
    constraints: ['sem rede'],
    context_refs: ['AGENTS.md'],
    acceptance_criteria: ['erro estável'],
    risk_level: 'L1' as const,
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 300 },
  };
  const planRevision = '2026-01-01T00:00:00.000Z';
  // Control: the well-typed task fingerprints deterministically.
  const first = createRuntimeDispatchIdentity({ task, plan_revision: planRevision, profile });
  const second = createRuntimeDispatchIdentity({ task, plan_revision: planRevision, profile });
  assert.equal(first.dispatch_id, second.dispatch_id);
  assert.equal(first.request_sha256, second.request_sha256);

  assert.throws(
    () => createRuntimeDispatchIdentity({
      task: { ...task, injected: () => 1 } as never,
      plan_revision: planRevision,
      profile,
    }),
    (error: unknown) => /Fingerprint runtime contém valor não serializável/.test(assertNoRawLeak(error)),
  );
  assert.throws(
    () => createRuntimeDispatchIdentity({
      task: { ...task, injected: undefined } as never,
      plan_revision: planRevision,
      profile,
    }),
    (error: unknown) => /Fingerprint runtime contém valor indefinido/.test(assertNoRawLeak(error)),
  );
  assert.throws(
    () => createRuntimeDispatchIdentity({
      task: { ...task, injected: Number.NaN } as never,
      plan_revision: planRevision,
      profile,
    }),
    (error: unknown) => /Fingerprint runtime contém número não finito/.test(assertNoRawLeak(error)),
  );
});

test('sessionRecordFromUnknown via save: v4 protocol fields and finished_at guards refuse before writing', async (t) => {
  const root = await tempRoot(t);
  const cases: [string, unknown, RegExp][] = [
    ['protocol_version 1', validV4({ protocol_version: 1 }), /Campos de protocolo v2 inválidos no Runtime Session v4/],
    ['effect_scope curto', validV4({ effect_scope: 'curto' }), /Campos de protocolo v2 inválidos no Runtime Session v4/],
    ['effect_attestation forjado', validV4({ effect_attestation: 'self-attested' }), /Campos de protocolo v2 inválidos no Runtime Session v4/],
    ['finished_at inválido', terminalV2({ finished_at: 'não-é-data' }), /Timestamp final inválido no Runtime Session/],
  ];
  for (const [label, record, pattern] of cases) {
    try {
      await saveRuntimeSessionRecord(root, record as RuntimeSessionRecordV2);
      assert.fail(`${label}: expected rejection`);
    } catch (error) {
      assert.match(assertNoRawLeak(error, root), pattern, label);
    }
  }
  // Refused before any effect: the sessions directory was never created.
  await rejectsWith(readRuntimeSessionRecord(root, SESSION_ID), /não encontrada/, root);
});

test('sessionRecordFromUnknown via save: nonterminal with terminal fields and incomplete terminal refuse', async (t) => {
  const root = await tempRoot(t);
  const nonterminal = validV2({ finished_at: '2026-01-01T00:01:00.000Z' });
  await rejectsWith(
    saveRuntimeSessionRecord(root, nonterminal),
    /Sessão v2\/v3 não final contém campos terminais/,
    root,
  );
  const incomplete = terminalV2({ runner_status: undefined });
  await rejectsWith(
    saveRuntimeSessionRecord(root, incomplete),
    /Sessão v2\/v3 terminal conhecida está incompleta/,
    root,
  );
  // Control: the complete terminal record still saves and reads back.
  await saveRuntimeSessionRecord(root, terminalV2());
  assert.equal((await readRuntimeSessionRecord(root, SESSION_ID)).status, 'succeeded');
});

test('sessionRecordFromUnknown via save: v4 attestation and summary-on-nonterminal guards refuse', async (t) => {
  const root = await tempRoot(t);
  const attemptKeys = {
    attempt_id: 'e'.repeat(64),
    attempt_number: 2,
    retry_of_session_id: RETRY_OF_ID,
  };
  const summary = {
    completed_count: 1, failed_count: 0, unknown_count: 0,
    reconciliation_sha256: 'f'.repeat(64),
    reconciled_at: '2026-01-01T00:02:00.000Z',
  };
  const attestedStarting = validV4({
    status: 'starting', finished_at: undefined, duration_ms: undefined,
    exit_code: undefined, runner_status: undefined, result_status: undefined,
    effect_attestation: 'contract worker',
  });
  await rejectsWith(
    saveRuntimeSessionRecord(root, attestedStarting),
    /Atestado de efeitos inválido no Runtime Session v4/,
    root,
  );
  const summaryStarting = validV4({
    ...attemptKeys,
    reconciliation_summary: summary,
    status: 'starting', finished_at: undefined, duration_ms: undefined,
    exit_code: undefined, runner_status: undefined, result_status: undefined,
  });
  await rejectsWith(
    saveRuntimeSessionRecord(root, summaryStarting),
    /Resumo de reconciliação inválido no Runtime Session v4/,
    root,
  );
  // Control: the same summary on a completed retry stays valid and saves.
  const completedRetry = validV4({ ...attemptKeys, reconciliation_summary: summary });
  await saveRuntimeSessionRecord(root, completedRetry as unknown as RuntimeSessionRecordV2);
  assert.equal((await readRuntimeSessionRecord(root, SESSION_ID)).status, 'succeeded');
});

test('readRuntimeSessionRecord: directory/file permission, open and JSON branches fail closed', async (t) => {
  // Directory with wide permissions (0755): refused before reading the file.
  {
    const root = await tempRoot(t);
    const directory = join(root, 'runtime-sessions');
    await mkdir(directory, { recursive: true, mode: 0o755 });
    await writeFile(join(directory, SESSION_ID + '.json'), JSON.stringify(terminalV2()) + '\n', { mode: 0o600 });
    await rejectsWith(
      readRuntimeSessionRecord(root, SESSION_ID),
      /Diretório de Runtime Sessions inválido ou com permissões amplas/,
      root,
    );
  }
  // File with wide permissions (0644): refused as invalid record file.
  {
    const root = await tempRoot(t);
    const directory = join(root, 'runtime-sessions');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, SESSION_ID + '.json'), JSON.stringify(terminalV2()) + '\n', { mode: 0o644 });
    await rejectsWith(
      readRuntimeSessionRecord(root, SESSION_ID),
      /Arquivo de Runtime Session inválido ou com permissões amplas/,
      root,
    );
  }
  // Oversized file (> 64 KiB) under tight mode: same guard, size branch.
  {
    const root = await tempRoot(t);
    const directory = join(root, 'runtime-sessions');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, SESSION_ID + '.json'), 'x'.repeat(70 * 1024), { mode: 0o600 });
    await rejectsWith(
      readRuntimeSessionRecord(root, SESSION_ID),
      /Arquivo de Runtime Session inválido ou com permissões amplas/,
      root,
    );
  }
  // File mode 0000 passes lstat but open fails: stable PT error, no OS leak.
  {
    const root = await tempRoot(t);
    const directory = join(root, 'runtime-sessions');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const filePath = join(directory, SESSION_ID + '.json');
    await writeFile(filePath, JSON.stringify(terminalV2()) + '\n', { mode: 0o600 });
    await chmod(filePath, 0o000);
    try {
      await rejectsWith(
        readRuntimeSessionRecord(root, SESSION_ID),
        /Falha ao ler o registro de Runtime Session\./,
        root,
      );
    } finally {
      await chmod(filePath, 0o600).catch(() => undefined);
    }
  }
  // Non-JSON content under valid mode: named JSON error, never a raw SyntaxError.
  {
    const root = await tempRoot(t);
    const directory = join(root, 'runtime-sessions');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, SESSION_ID + '.json'), 'isto não é json\n', { mode: 0o600 });
    await rejectsWith(
      readRuntimeSessionRecord(root, SESSION_ID),
      /Arquivo de Runtime Session contém JSON inválido/,
      root,
    );
  }
});

test('saveRuntimeSessionRecord: sessions path as file and wide-permission directory refuse cleanly', async (t) => {
  // runtime-sessions exists as a regular file: mkdir fails, wrapped PT.
  {
    const root = await tempRoot(t);
    await writeFile(join(root, 'runtime-sessions'), 'não é diretório\n', { mode: 0o600 });
    await rejectsWith(
      saveRuntimeSessionRecord(root, terminalV2()),
      /Falha ao salvar o registro de Runtime Session\./,
      root,
    );
  }
  // runtime-sessions pre-created with wide permissions: named refusal, no file written.
  {
    const root = await tempRoot(t);
    const directory = join(root, 'runtime-sessions');
    await mkdir(directory, { recursive: true, mode: 0o755 });
    await rejectsWith(
      saveRuntimeSessionRecord(root, terminalV2()),
      /Diretório de Runtime Sessions inválido ou com permissões amplas/,
      root,
    );
    await rejectsWith(readRuntimeSessionRecord(root, SESSION_ID), /Diretório de Runtime Sessions inválido/, root);
  }
});

// ---------------------------------------------------------------------------
// AUTO-26 (GUB-017, C8-INV nº 4): re-probe of the branches the AUTO-15 direct
// union left uncovered (93,14% of lines in the 8-suite direct measurement).
// SOMENTE TESTES: no src/ touched; every pin asserts the behavior already in
// place. Honest residual (no observable synchronization hook; pinned nowhere
// on purpose): "diretório resolve para outro caminho" in the read path
// (JS 395-396) and the "mudou durante a leitura" guards (JS 425-426
// recheck, 430-431 open/stat catch, 810-811/818-819 mutation-lock read) —
// substitution between two fs calls; the acquire writeFile/sync catch
// (JS 950-953 — no fault-injection hook for write/sync failure); the
// mkdir→lstat→realpath windows of save/acquire (JS 585-586, 595-596,
// 910-911, 920-921); recover's identity-change reread (JS 1000-1001) and
// terminal-at-reread (JS 1004-1005) — a concurrent writer between the two
// reads has no deterministic hook; recover's failed-save-then-confirmed
// sub-branch (JS 1018-1025 success side).

test('AUTO-26: v4 automatic-origin, duration and exit-code guards refuse before writing', async (t) => {
  const root = await tempRoot(t);
  const attempt = {
    attempt_id: 'e'.repeat(64), attempt_number: 2, retry_of_session_id: RETRY_OF_ID,
  };
  await rejectsWith(
    saveRuntimeSessionRecord(root, validV4({
      ...attempt, retry_trigger: 'manual', automatic_attempt_number: 1, automatic_retry_budget: 2,
    })),
    /Origem automática inválida no Runtime Session v4\./,
    root,
  );
  await rejectsWith(
    saveRuntimeSessionRecord(root, validV4({
      ...attempt, retry_trigger: 'automatic', automatic_attempt_number: 3, automatic_retry_budget: 2,
    })),
    /Origem automática inválida no Runtime Session v4\./,
    root,
  );
  await rejectsWith(
    saveRuntimeSessionRecord(root, terminalV2({ duration_ms: -1 })),
    /Duração inválida no Runtime Session\./,
    root,
  );
  await rejectsWith(
    saveRuntimeSessionRecord(root, terminalV2({ exit_code: 1.5 })),
    /Exit code inválido no Runtime Session\./,
    root,
  );
  // No state was created by any refusal.
  await rejectsWith(readRuntimeSessionRecord(root, SESSION_ID), /não encontrada|Falha ao acessar|inválido/, root);
});

test('AUTO-26: save over a read-only sessions directory fails closed with no partial write or stray tmp', async (t) => {
  const root = await tempRoot(t);
  const directory = join(root, 'runtime-sessions');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o500);
  try {
    await rejectsWith(
      saveRuntimeSessionRecord(root, terminalV2()),
      /Falha ao salvar o registro de Runtime Session\./,
      root,
    );
  } finally {
    await chmod(directory, 0o700);
  }
  assert.deepEqual(await readdir(directory), []);
  await rejectsWith(readRuntimeSessionRecord(root, SESSION_ID), /não encontrada/, root);
});

test('AUTO-26: save refuses a non-serializable (circular) record with the stable PT error', async (t) => {
  const root = await tempRoot(t);
  const circular: Record<string, unknown> = { ...terminalV2() };
  circular.self = circular;
  await rejectsWith(
    saveRuntimeSessionRecord(root, circular as never),
    /Registro de Runtime Session inválido\./,
    root,
  );
});

test('AUTO-26: mutationLockExists answers false for missing state/locks and names invalid or foreign locks', async (t) => {
  // Missing state directory entirely: false, nothing created.
  {
    const root = await tempRoot(t);
    const missing = join(root, 'ausente');
    assert.equal(await runtimeSessionMutationLockExists(missing, SESSION_ID), false);
    await assert.rejects(stat(missing), /ENOENT/);
  }
  // State exists, runtime-locks absent: false.
  {
    const root = await tempRoot(t);
    assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), false);
  }
  // runtime-locks with wide permissions: named refusal.
  {
    const root = await tempRoot(t);
    await mkdir(join(root, 'runtime-locks'), { recursive: true, mode: 0o755 });
    await rejectsWith(
      runtimeSessionMutationLockExists(root, SESSION_ID),
      /Diretório de locks Runtime Session inválido ou com permissões amplas\./,
      root,
    );
  }
  // A well-formed lock file naming ANOTHER session under this session's
  // filename: named refusal, never coerced to this session.
  {
    const root = await tempRoot(t);
    const locks = join(root, 'runtime-locks');
    await mkdir(locks, { recursive: true, mode: 0o700 });
    const foreign = {
      schema_version: 1,
      operation_id: '33333333-3333-4333-8333-333333333333',
      session_id: '44444444-4444-4444-8444-444444444444',
      task_id: TASK_ID,
      workspace_id: 'firmvs',
      operation: 'finish',
      started_at: '2026-01-01T00:00:00.000Z',
    };
    await writeFile(join(locks, SESSION_ID + '.lock'), JSON.stringify(foreign) + '\n', { mode: 0o600 });
    await rejectsWith(
      runtimeSessionMutationLockExists(root, SESSION_ID),
      /Lock de mutação Runtime Session inválido para esta sessão\./,
      root,
    );
  }
});

test('AUTO-26: acquire refuses missing state, read-only state and wide-permission locks dir before holding anything', async (t) => {
  // Missing state directory: realpath fails closed, nothing created.
  {
    const root = await tempRoot(t);
    const missing = join(root, 'ausente');
    await rejectsWith(
      acquireRuntimeSessionMutationLock(missing, validV2(), 'finish'),
      /Falha ao adquirir o lock de mutação Runtime Session\./,
      root,
    );
    await assert.rejects(stat(missing), /ENOENT/);
  }
  // State directory read-only: mkdir of runtime-locks fails closed.
  {
    const root = await tempRoot(t);
    await chmod(root, 0o500);
    try {
      await rejectsWith(
        acquireRuntimeSessionMutationLock(root, validV2(), 'finish'),
        /Falha ao adquirir o lock de mutação Runtime Session\./,
        root,
      );
    } finally {
      await chmod(root, 0o700);
    }
    await assert.rejects(stat(join(root, 'runtime-locks')), /ENOENT/);
  }
  // runtime-locks pre-created with wide permissions: named refusal, no lock file.
  {
    const root = await tempRoot(t);
    const locks = join(root, 'runtime-locks');
    await mkdir(locks, { recursive: true, mode: 0o755 });
    await rejectsWith(
      acquireRuntimeSessionMutationLock(root, validV2(), 'finish'),
      /Diretório de locks Runtime Session inválido ou com permissões amplas\./,
      root,
    );
    assert.deepEqual(await readdir(locks), []);
  }
});

test('AUTO-26: release refuses a vanished or replaced lock without removing the foreign file', async (t) => {
  // Lock deleted underneath the holder: release fails closed with the stable
  // PT error; a second release call is a silent no-op.
  {
    const root = await tempRoot(t);
    const release = await acquireRuntimeSessionMutationLock(root, validV2(), 'finish');
    assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), true);
    await rm(join(root, 'runtime-locks', SESSION_ID + '.lock'));
    await rejectsWith(release(), /Falha ao liberar o lock de mutação Runtime Session\./, root);
    await release();
    assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), false);
  }
  // Lock content replaced by another operation: removal blocked, foreign
  // lock file preserved untouched.
  {
    const root = await tempRoot(t);
    const release = await acquireRuntimeSessionMutationLock(root, validV2(), 'recover');
    const path = join(root, 'runtime-locks', SESSION_ID + '.lock');
    const foreign = {
      schema_version: 1,
      operation_id: '55555555-5555-4555-8555-555555555555',
      session_id: SESSION_ID,
      task_id: TASK_ID,
      workspace_id: 'firmvs',
      operation: 'recover',
      started_at: '2026-01-01T00:00:00.000Z',
    };
    await writeFile(path, JSON.stringify(foreign) + '\n', { mode: 0o600 });
    await rejectsWith(
      release(),
      /Lock de mutação Runtime Session não pertence mais a esta operação; remoção bloqueada\./,
      root,
    );
    const preserved = JSON.parse(await readFile(path, 'utf8')) as { operation_id: string };
    assert.equal(preserved.operation_id, foreign.operation_id);
  }
});

test('AUTO-26: audit writer refuses a circular record before touching the ledger; release refuses when the lock cannot be removed', async (t) => {
  // validatedDurableRecord round-trip: circular durable record refuses with
  // the stable PT error and creates no ledger state.
  {
    const root = await tempRoot(t);
    const circular: Record<string, unknown> = { ...validV2() };
    circular.self = circular;
    await rejectsWith(
      appendRuntimeSessionStarted(root, circular as never),
      /Registro de Runtime Session inválido\./,
      root,
    );
    await assert.rejects(stat(join(root, 'events')), /ENOENT/);
  }
  // Release with the locks directory read-only at removal time: the
  // read-back confirms ownership, rm fails closed with the stable PT error
  // and the lock file remains for manual inspection.
  {
    const root = await tempRoot(t);
    const release = await acquireRuntimeSessionMutationLock(root, validV2(), 'finish');
    const locks = join(root, 'runtime-locks');
    await chmod(locks, 0o500);
    try {
      await rejectsWith(release(), /Falha ao liberar o lock de mutação Runtime Session\./, root);
    } finally {
      await chmod(locks, 0o700);
    }
    assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), true);
  }
});

test('AUTO-26: recover with a read-only sessions directory reports uncertain persistence and emits no terminal event', async (t) => {
  const root = await tempRoot(t);
  await saveRuntimeSessionRecord(root, validV2());
  const directory = join(root, 'runtime-sessions');
  await chmod(directory, 0o500);
  try {
    await rejectsWith(
      recoverRuntimeSession(root, SESSION_ID, 'yes'),
      /Persistência da recuperação incerta; nenhum evento terminal foi emitido: Falha ao salvar o registro de Runtime Session\./,
      root,
    );
  } finally {
    await chmod(directory, 0o700);
  }
  // Record untouched, mutation lock released by the finally.
  const current = await readRuntimeSessionRecord(root, SESSION_ID);
  assert.equal(current.status, 'starting');
  assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), false);
});

test('AUTO-26: recover over an already-interrupted record with a corrupted ledger reports the pending audit', async (t) => {
  const root = await tempRoot(t);
  await saveRuntimeSessionRecord(root, validV2({
    status: 'interrupted',
    recovered_at: '2026-01-01T00:02:00.000Z',
    recovery_reason: 'operator_confirmed_process_stopped',
  }));
  const events = join(root, 'events');
  await mkdir(events, { recursive: true, mode: 0o700 });
  await writeFile(join(events, 'ledger.ndjson'), 'não é json\n', { mode: 0o600 });
  await rejectsWith(
    recoverRuntimeSession(root, SESSION_ID, 'yes'),
    /Recuperação persistida, mas a auditoria está pendente; repita a recuperação para repará-la:/,
    root,
  );
  const current = await readRuntimeSessionRecord(root, SESSION_ID);
  assert.equal(current.status, 'interrupted');
  assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), false);
});
