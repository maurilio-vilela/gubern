import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendRuntimeSessionFinished,
  appendRuntimeSessionReconciled,
  appendRuntimeSessionRecovered,
  appendRuntimeSessionStarted,
  auditRuntimeSessionReplay,
  countAutomaticAttempts,
  createRuntimeAttemptId,
  createRuntimeDispatchIdentity,
  createRuntimeEffectScope,
  createRuntimeReconciliationHash,
  hasAttemptLineage,
  isRuntimeSessionTerminal,
  isRuntimeSessionV4,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  resolveRuntimeAttemptChain,
  runtimeAttemptNumber,
  runtimeLimits,
  runtimeSessionMutationLockExists,
  acquireRuntimeSessionMutationLock,
  saveRuntimeSessionRecord,
  validateRuntimeAttemptChains,
  type RuntimeSessionRecordV2,
} from '../src/runtime-session.js';

// Direct-surface chaos suite for src/runtime-session.ts (C7-12, GUB-017):
// the persisted/CLI paths are covered by runtime-session-chaos,
// runtime-recovery and runtime-restart with well-typed inputs. Here the
// exported functions are called directly with forged, coerced or
// structurally impossible inputs: identity/status fields must never be
// coerced by String()/RegExp.test, no TypeError cru nor absolute host path
// may escape, writers must refuse before touching state, and a forged
// mutation-lock operation must not leave an orphan lock behind.

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = 'task_11111111-1111-4111-8111-111111111111';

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
    limits: {
      timeout_seconds: 60, cpu_seconds: 30, memory_mb: 512,
      process_limit: 8, file_size_mb: 64, max_output_bytes: 65536,
    },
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

async function seededState(record: unknown, sessionId = SESSION_ID): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-session-direct-'));
  const directory = join(root, 'runtime-sessions');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, sessionId + '.json'), JSON.stringify(record) + '\n', { mode: 0o600 });
  return root;
}

function assertStablePt(error: unknown, root?: string): string {
  assert.ok(error instanceof Error, 'expected an Error');
  assert.ok(!(error instanceof TypeError), `raw TypeError leaked: ${error.message}`);
  assert.ok(!/ENOENT|EACCES|ENOTDIR|ERR_INVALID/.test(error.message), `raw OS error leaked: ${error.message}`);
  if (root) assert.ok(!error.message.includes(root), `absolute path leaked: ${error.message}`);
  return error.message;
}

async function rejectsStable(promise: Promise<unknown>, root?: string): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return assertStablePt(error, root);
  }
  assert.fail('expected rejection');
}

test('persisted forgeries are not coerced: array task/workspace/runner/result ids refuse', async () => {
  const cases: [string, unknown, RegExp][] = [
    ['task_id array', { task_id: [TASK_ID] }, /Registro de Runtime Session inválido/],
    ['workspace_id array', { workspace_id: ['firmvs'] }, /Registro de Runtime Session inválido/],
    ['runner_status array', { runner_status: ['completed'] }, /Runner status inválido/],
    ['result_status array', { result_status: ['succeeded'] }, /Result status inválido/],
  ];
  for (const [label, patch, pattern] of cases) {
    const record = terminalV2(patch as Record<string, unknown>);
    const root = await seededState(record);
    try {
      const message = await rejectsStable(readRuntimeSessionRecord(root, SESSION_ID), root);
      assert.match(message, pattern, label);
      await assert.rejects(saveRuntimeSessionRecord(root, record as RuntimeSessionRecordV2), pattern);
      const listed = await rejectsStable(listRuntimeSessionRecords(root), root);
      assert.match(listed, pattern, label);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  // Control: the well-typed terminal record still reads and lists.
  const root = await seededState(terminalV2());
  try {
    const read = await readRuntimeSessionRecord(root, SESSION_ID);
    assert.equal(read.status, 'succeeded');
    assert.equal((await listRuntimeSessionRecords(root)).length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('non-string identity arguments refuse with a stable PT error, never coercion', async () => {
  const root = await seededState(validV2());
  try {
    assert.match(await rejectsStable(readRuntimeSessionRecord(root, [SESSION_ID] as never), root), /Session ID inválido/);
    assert.match(await rejectsStable(readRuntimeSessionRecord(root, null as never), root), /Session ID inválido/);
    assert.match(await rejectsStable(readRuntimeSessionRecord(null as never, SESSION_ID), root), /Diretório de estado inválido/);
    assert.match(await rejectsStable(listRuntimeSessionRecords(null as never), root), /Diretório de estado inválido/);
    assert.match(await rejectsStable(runtimeSessionMutationLockExists(root, [SESSION_ID] as never), root), /Session ID inválido/);
    assert.match(await rejectsStable(recoverRuntimeSession(root, [SESSION_ID] as never, 'yes'), root), /Session ID inválido/);
    assert.match(await rejectsStable(recoverRuntimeSession(null as never, SESSION_ID, 'yes'), root), /Diretório de estado inválido/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('missing state and missing file read as not-found without leaking the absolute path', async () => {
  const root = await seededState(validV2());
  try {
    const absent = '99999999-9999-4999-8999-999999999999';
    assert.match(
      await rejectsStable(readRuntimeSessionRecord(root, absent), root),
      new RegExp('Runtime Session não encontrada: ' + absent),
    );
    assert.match(
      await rejectsStable(readRuntimeSessionRecord(join(root, 'nope'), SESSION_ID), root),
      /Runtime Session não encontrada/,
    );
    assert.deepEqual(await listRuntimeSessionRecords(join(root, 'nope')), []);
    assert.equal(await runtimeSessionMutationLockExists(join(root, 'nope'), SESSION_ID), false);
    const widget = validV2({ session_id: '55555555-5555-4555-8555-555555555555' });
    assert.match(
      await rejectsStable(saveRuntimeSessionRecord(join(root, 'nope-dir'), widget), root),
      /Falha ao salvar o registro de Runtime Session/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('save refuses circular, null and non-serializable records before creating state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-session-direct-'));
  try {
    const circular: Record<string, unknown> = { ...validV2() };
    circular['self'] = circular;
    assert.match(await rejectsStable(saveRuntimeSessionRecord(root, circular as never), root), /Registro de Runtime Session inválido/);
    assert.match(await rejectsStable(saveRuntimeSessionRecord(root, null as never), root), /Registro de Runtime Session inválido/);
    assert.match(await rejectsStable(saveRuntimeSessionRecord(root, undefined as never), root), /Registro de Runtime Session inválido/);
    const bigintRecord = { ...validV2(), duration_ms: 10n } as unknown as RuntimeSessionRecordV2;
    assert.match(await rejectsStable(saveRuntimeSessionRecord(root, bigintRecord), root), /Registro de Runtime Session inválido/);
    assert.deepEqual(await readdir(root), [], 'no state directory may be created for a refused save');
    // Control: a valid record round-trips through save/read.
    await saveRuntimeSessionRecord(root, validV2());
    assert.equal((await readRuntimeSessionRecord(root, SESSION_ID)).session_id, SESSION_ID);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('predicates and chain helpers refuse structurally impossible inputs without TypeError', () => {
  for (const bad of [null, undefined, 42, 'x', []]) {
    assert.throws(() => hasAttemptLineage(bad as never), (e: unknown) => { assertStablePt(e); return true; });
    assert.throws(() => isRuntimeSessionV4(bad as never), (e: unknown) => { assertStablePt(e); return true; });
    assert.throws(() => runtimeAttemptNumber(bad as never), (e: unknown) => { assertStablePt(e); return true; });
    assert.throws(() => isRuntimeSessionTerminal(bad as never), (e: unknown) => { assertStablePt(e); return true; });
  }
  assert.throws(() => isRuntimeSessionTerminal({} as never), /Registro de Runtime Session inválido/);
  const sparse: unknown[] = [];
  sparse[1] = validV2();
  for (const badChain of [null, undefined, sparse, [null], [validV2(), null]]) {
    assert.throws(() => countAutomaticAttempts(badChain as never), /Cadeia de tentativas/);
    assert.throws(() => resolveRuntimeAttemptChain(badChain as never, 'b'.repeat(64)), /Cadeia de tentativas/);
    assert.throws(() => validateRuntimeAttemptChains(badChain as never), /Cadeia de tentativas/);
  }
  assert.throws(() => resolveRuntimeAttemptChain([validV2()], 42 as never), /Cadeia de tentativas/);
  assert.equal(countAutomaticAttempts([validV2()]), 0);
  assert.equal(isRuntimeSessionTerminal(validV2()), false);
  assert.equal(isRuntimeSessionTerminal(terminalV2()), true);
});

test('identity builders refuse impossible inputs and stay deterministic for valid ones', () => {
  assert.throws(() => runtimeLimits(null as never), /Perfil de runner inválido/);
  assert.throws(() => runtimeLimits(undefined as never), /Perfil de runner inválido/);
  assert.throws(() => createRuntimeDispatchIdentity(null as never), /Identidade de dispatch runtime inválida/);
  assert.throws(
    () => createRuntimeDispatchIdentity({ task: null, plan_revision: '2026-01-01T00:00:00.000Z', profile: null } as never),
    /Identidade de dispatch runtime inválida/,
  );
  assert.throws(() => createRuntimeAttemptId(null as never), /Identidade de tentativa runtime inválida/);
  assert.throws(() => createRuntimeAttemptId({ dispatch_id: 1, retry_of_session_id: SESSION_ID, request_sha256: 'c'.repeat(64) } as never), /Identidade de tentativa runtime inválida/);
  assert.throws(() => createRuntimeEffectScope({ dispatch_id: undefined, request_sha256: 'c'.repeat(64) } as never), /Escopo de efeitos runtime inválido/);
  const base = { dispatch_id: 'b'.repeat(64), effect_scope: 'd'.repeat(64) };
  assert.throws(() => createRuntimeReconciliationHash({ ...base, effects: [null] } as never), /Efeitos de reconciliação runtime inválidos/);
  const sparseEffects: unknown[] = [];
  sparseEffects[1] = { effect_key: 'k', outcome: 'completed' };
  assert.throws(() => createRuntimeReconciliationHash({ ...base, effects: sparseEffects } as never), /Efeitos de reconciliação runtime inválidos/);
  assert.throws(() => createRuntimeReconciliationHash({ ...base, effects: [{ effect_key: 'k', outcome: 'bogus' }] } as never), /Efeitos de reconciliação runtime inválidos/);
  assert.throws(() => createRuntimeReconciliationHash({ ...base, effects: [{ effect_key: 7, outcome: 'completed' }] } as never), /Efeitos de reconciliação runtime inválidos/);
  // Determinism controls.
  const attempt = { dispatch_id: 'b'.repeat(64), retry_of_session_id: SESSION_ID, request_sha256: 'c'.repeat(64) };
  assert.equal(createRuntimeAttemptId(attempt), createRuntimeAttemptId(attempt));
  assert.notEqual(
    createRuntimeReconciliationHash({ ...base, effects: [{ effect_key: 'k', outcome: 'completed' }] }),
    createRuntimeReconciliationHash({ ...base, effects: [{ effect_key: 'k', outcome: 'failed' }] }),
  );
});

test('audit writers refuse forged records before writing any ledger state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-session-direct-'));
  try {
    const before = await readdir(root);
    assert.match(await rejectsStable(appendRuntimeSessionStarted(root, null as never), root), /Registro de Runtime Session inválido/);
    assert.match(await rejectsStable(auditRuntimeSessionReplay(root, null as never), root), /Registro de Runtime Session inválido/);
    const noLimits = terminalV2({ limits: undefined });
    assert.match(await rejectsStable(appendRuntimeSessionFinished(root, noLimits as never), root), /Limites inválidos/);
    // A JSON round-trip drops `limits: undefined`? No: persisted shape must
    // carry limits; the parser refuses the forged terminal record either way.
    assert.match(await rejectsStable(appendRuntimeSessionFinished(root, validV2()), root), /término conhecido/);
    assert.match(await rejectsStable(appendRuntimeSessionRecovered(root, terminalV2()), root), /recuperação válida/);
    assert.match(await rejectsStable(appendRuntimeSessionReconciled(root, validV2()), root), /reconciliação válida/);
    assert.deepEqual(await readdir(root), before, 'refused writers must not create ledger state');
    // Controls: well-formed started/finished audits still append.
    await appendRuntimeSessionStarted(root, validV2());
    await appendRuntimeSessionFinished(root, terminalV2());
    assert.ok((await readdir(root)).length > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('mutation lock: forged operation/id refuse pre-effect and forged lock files are not coerced', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-session-direct-'));
  try {
    assert.match(
      await rejectsStable(acquireRuntimeSessionMutationLock(root, null as never, 'finish'), root),
      /Lock de mutação Runtime Session inválido/,
    );
    assert.match(
      await rejectsStable(acquireRuntimeSessionMutationLock(root, validV2(), 'bogus' as never), root),
      /Lock de mutação Runtime Session inválido/,
    );
    assert.deepEqual(await readdir(root), [], 'a refused acquire must not create the locks directory or an orphan lock');
    const release = await acquireRuntimeSessionMutationLock(root, validV2(), 'finish');
    assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), true);
    assert.match(
      await rejectsStable(acquireRuntimeSessionMutationLock(root, validV2(), 'finish'), root),
      /Existe um lock de mutação/,
    );
    await release();
    await release();
    assert.equal(await runtimeSessionMutationLockExists(root, SESSION_ID), false);
    // Forged lock file: operation as array must not coerce to 'finish'.
    const locks = join(root, 'runtime-locks');
    await writeFile(join(locks, SESSION_ID + '.lock'), JSON.stringify({
      schema_version: 1, operation_id: '77777777-7777-4777-8777-777777777777', session_id: SESSION_ID,
      task_id: [TASK_ID], workspace_id: 'firmvs', operation: ['finish'], started_at: '2026-01-01T00:00:00.000Z',
    }) + '\n', { mode: 0o600 });
    assert.match(
      await rejectsStable(runtimeSessionMutationLockExists(root, SESSION_ID), root),
      /Lock de mutação Runtime Session inválido/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
