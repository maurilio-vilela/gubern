import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertIndependentReviewer,
  buildReviewRequest,
  createInitialReviewRecord,
  createReviewRecord,
  listReviewRecords,
  parseReviewResult,
  readReviewRecord,
  saveReviewRecord,
  type ReviewFinding,
  type ReviewRequest,
} from '../src/review-adapter.js';
import type { RunnerResult } from '../src/sandbox-runner.js';

const taskId = 'task_123e4567-e89b-42d3-a456-426614174000';
const reportId = '123e4567-e89b-42d3-a456-426614174001';
const reviewId = '123e4567-e89b-42d3-a456-426614174002';
const otherReviewId = '123e4567-e89b-42d3-a456-426614174003';
const canaryTop = ['CANARY', 'TOP', '456'].join('-');
const canaryTask = ['CANARY', 'TASK', '789'].join('-');
const canaryFile = ['CANARY', 'FILE', '123'].join('-');

function request(): ReviewRequest {
  return {
    protocol: 'gubern.review.v1',
    type: 'review',
    review_id: reviewId,
    reviewer_id: 'independent-reviewer',
    task: {
      task_id: taskId,
      workspace_id: 'firmvs',
      objective: 'Review this bounded engineering change',
      constraints: [],
      acceptance_criteria: ['No tenant boundary regression'],
      risk_level: 'L1',
    },
    report: {
      report_id: reportId,
      base_commit: 'a'.repeat(40),
      head_commit: 'b'.repeat(40),
      files: [{ path: 'src/feature.ts', git_status: 'M', kind: 'file', size_bytes: 30, sha256: 'c'.repeat(64) }],
    },
    working_directory: '/workspace',
  };
}

function finding(overrides: Record<string, unknown> = {}): ReviewFinding {
  return {
    finding_id: 'F-001', severity: 'high', title: 'Missing tenant filter',
    path: 'src/feature.ts', line: 27,
    summary: 'The query does not apply the scoped tenant identifier.', blocking: true,
    ...overrides,
  } as ReviewFinding;
}

function runner(overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    status: 'completed', exit_code: 0, signal: null, duration_ms: 500,
    stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'd'.repeat(64),
    ...overrides,
  };
}

function baseRecordInput() {
  return {
    review_id: reviewId, task_id: taskId, workspace_id: 'firmvs', report_id: reportId,
    reviewer_id: 'independent-reviewer', profile_id: 'review-worker',
    command_sha256: 'd'.repeat(64), started_at: '2026-12-12T12:00:00.000Z',
  };
}

function expected() {
  return {
    review_id: reviewId, task_id: taskId, reviewer_id: 'independent-reviewer',
    changed_paths: new Set(['src/feature.ts']),
  };
}

function resultLine(findings: unknown): string {
  return JSON.stringify({
    protocol: 'gubern.review.v1', type: 'result', review_id: reviewId,
    task_id: taskId, reviewer_id: 'independent-reviewer', findings,
  });
}

function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error, 'esperava Error estável');
    assert.ok(!(error instanceof TypeError), `TypeError cru vazou: ${error.message}`);
    assert.ok(!(error instanceof RangeError), `RangeError cru vazou: ${error.message}`);
    assert.match(error.message, pattern);
    return true;
  });
}

async function assertStableReject(promise: Promise<unknown>, pattern: RegExp): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof Error, 'esperava Error estável');
    assert.ok(!(error instanceof TypeError), `TypeError cru vazou: ${error.message}`);
    assert.ok(!(error instanceof RangeError), `RangeError cru vazou: ${error.message}`);
    assert.match(error.message, pattern);
    return error;
  }
  assert.fail(`esperava rejeição estável ${pattern}`);
}

test('C7-06 buildReviewRequest: estruturas impossíveis recusam fechadas sem TypeError cru; entrada válida mantém os bytes', () => {
  const valid = request();
  assert.equal(buildReviewRequest(valid), JSON.stringify(valid) + '\n');
  for (const forged of [null, 42, 'review', [], { ...valid, task: null }, { ...valid, report: null }, { ...valid, task: ['task'] }]) {
    assertStableThrow(() => buildReviewRequest(forged as never), /Review Request inválido/);
  }
});

test('C7-06 buildReviewRequest: projeção allowlist nunca vaza campos extras (topo/task/report/arquivo) nem quebra com circular/BigInt extra', () => {
  const fileEntry = { ...request().report.files[0], api_key: canaryFile };
  const forged = {
    ...request(),
    debug_token: canaryTop,
    task: { ...request().task, password: canaryTask },
    report: { ...request().report, files: [fileEntry] },
  } as never;
  const raw = buildReviewRequest(forged);
  assert.equal(raw.includes(canaryTop), false);
  assert.equal(raw.includes(canaryTask), false);
  assert.equal(raw.includes(canaryFile), false);
  assert.deepEqual(JSON.parse(raw), JSON.parse(JSON.stringify(request())));

  const circular = { ...request() } as Record<string, unknown>;
  circular.self = circular;
  const circularFile = { ...request().report.files[0] } as Record<string, unknown>;
  circularFile.self = circularFile;
  circular.report = { ...request().report, files: [circularFile], big: 10n };
  const rawCircular = buildReviewRequest(circular as never);
  assert.deepEqual(JSON.parse(rawCircular), JSON.parse(JSON.stringify(request())));
});

test('C7-06 buildReviewRequest: coerção via RegExp.test, esparsos e entradas de arquivo forjadas recusam fechadas', () => {
  const sparseConstraints: string[] = [];
  sparseConstraints.length = 1;
  const sparseCriteria: string[] = [];
  sparseCriteria.length = 1;
  const sparseFiles: unknown[] = [];
  sparseFiles.length = 1;
  const base = request();
  const file = base.report.files[0]!;
  const cases: unknown[] = [
    { ...base, review_id: [reviewId] },
    { ...base, reviewer_id: ['independent-reviewer'] },
    { ...base, task: { ...base.task, workspace_id: ['firmvs'] } },
    { ...base, task: { ...base.task, task_id: [taskId] } },
    { ...base, task: { ...base.task, risk_level: ['L1'] } },
    { ...base, report: { ...base.report, base_commit: ['a'.repeat(40)] } },
    { ...base, report: { ...base.report, head_commit: 42 } },
    { ...base, report: { ...base.report, report_id: [reportId] } },
    { ...base, task: { ...base.task, constraints: sparseConstraints } },
    { ...base, task: { ...base.task, acceptance_criteria: sparseCriteria } },
    { ...base, report: { ...base.report, files: sparseFiles } },
    { ...base, report: { ...base.report, files: [null] } },
    { ...base, report: { ...base.report, files: ['src/feature.ts'] } },
    { ...base, report: { ...base.report, files: [{}] } },
    { ...base, report: { ...base.report, files: [{ ...file, path: '/etc/passwd' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, path: '../outside.ts' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, path: 'src/./feature.ts' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, path: 'src//feature.ts' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, path: 'src/feature.ts\n' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, git_status: 'Z9' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, git_status: ['M'] }] } },
    { ...base, report: { ...base.report, files: [{ ...file, kind: 'symlink' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, kind: ['file'] }] } },
    { ...base, report: { ...base.report, files: [{ ...file, size_bytes: -1 }] } },
    { ...base, report: { ...base.report, files: [{ ...file, size_bytes: 1.5 }] } },
    { ...base, report: { ...base.report, files: [{ ...file, size_bytes: '30' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, sha256: 'zz' }] } },
    { ...base, report: { ...base.report, files: [{ ...file, sha256: 42 }] } },
  ];
  for (const forged of cases) {
    assertStableThrow(() => buildReviewRequest(forged as never), /Review Request inválido/);
  }
  const { sha256: _omit, ...missingHash } = file;
  assertStableThrow(
    () => buildReviewRequest({ ...base, report: { ...base.report, files: [missingHash] } } as never),
    /Review Request inválido/,
  );
});

test('C7-06 parseReviewResult: raw/expected impossíveis e severity coagida recusam fechados; válido segue estrito', () => {
  const valid = resultLine([finding()]);
  assert.equal(parseReviewResult(valid, expected())[0]?.severity, 'high');
  for (const raw of [42, null, undefined, {}, ['x']]) {
    assertStableThrow(() => parseReviewResult(raw as never, expected()), /Resultado do reviewer inválido/);
  }
  for (const forgedExpected of [
    null, undefined, 42,
    { ...expected(), review_id: [reviewId] },
    { ...expected(), task_id: [taskId] },
    { ...expected(), changed_paths: ['src/feature.ts'] },
    { ...expected(), changed_paths: null },
    { review_id: reviewId, task_id: taskId, reviewer_id: 'independent-reviewer' },
  ]) {
    assertStableThrow(() => parseReviewResult(valid, forgedExpected as never), /identidade, protocolo ou campos inválidos/);
  }
  assertStableThrow(
    () => parseReviewResult(resultLine([finding({ severity: ['high'] })]), expected()),
    /Finding 0/,
  );
  assertStableThrow(
    () => parseReviewResult(resultLine([finding({ severity: 3 })]), expected()),
    /Finding 0/,
  );
});

test('C7-06 createInitialReviewRecord/createReviewRecord: entradas, resultado e findings impossíveis recusam fechados sem TypeError cru', () => {
  for (const forged of [null, 42, 'x', []]) {
    assertStableThrow(() => createInitialReviewRecord(forged as never), /Registro de review inválido/);
    assertStableThrow(() => createReviewRecord(forged as never), /Registro de review inválido/);
  }
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: null } as never),
    /Registro de review inválido/,
  );
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner(), findings: [null] } as never),
    /Finding 0 inválido/,
  );
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner(), findings: ['x'] } as never),
    /Finding 0 inválido/,
  );
  const sparseFindings: unknown[] = [];
  sparseFindings.length = 1;
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner(), findings: sparseFindings } as never),
    /Finding 0 inválido/,
  );
  const circular = finding() as unknown as Record<string, unknown>;
  circular.self = circular;
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner(), findings: [circular] } as never),
    /Registro de review inválido/,
  );
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner({ status: ['failed'] as never, exit_code: 1 }) }),
    /Registro de review inválido/,
  );
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner({ exit_code: true as never }) }),
    /Registro de review inválido/,
  );
  assertStableThrow(
    () => createReviewRecord({ ...baseRecordInput(), result: runner({ duration_ms: '500' as never }) }),
    /Registro de review inválido/,
  );
});

test('C7-06 assertIndependentReviewer: sessões/identidades impossíveis recusam fechadas; compartilhamento segue detectado', () => {
  const sessions = [{ profile_id: 'executor', command_sha256: 'e'.repeat(64) }];
  assert.doesNotThrow(() => assertIndependentReviewer('reviewer', 'reviewer-profile', 'f'.repeat(64), sessions));
  assertStableThrow(() => assertIndependentReviewer('executor', 'reviewer-profile', 'f'.repeat(64), sessions), /compartilha/);
  assertStableThrow(() => assertIndependentReviewer('reviewer', 'executor', 'f'.repeat(64), sessions), /compartilha/);
  assertStableThrow(() => assertIndependentReviewer('reviewer', 'reviewer-profile', 'e'.repeat(64), sessions), /compartilha/);
  const sparseSessions: unknown[] = [];
  sparseSessions.length = 1;
  sparseSessions[1] = sessions[0];
  const forged: Array<() => unknown> = [
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), null as never),
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), undefined as never),
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), 'executor' as never),
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), [null] as never),
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), ['executor'] as never),
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), [{}] as never),
    () => assertIndependentReviewer('reviewer', 'rp', 'f'.repeat(64), sparseSessions as never),
    () => assertIndependentReviewer(['executor'] as never, 'rp', 'f'.repeat(64), sessions),
    () => assertIndependentReviewer('reviewer', ['executor'] as never, 'f'.repeat(64), sessions),
    () => assertIndependentReviewer('reviewer', 'rp', ['e'.repeat(64)] as never, sessions),
  ];
  for (const fn of forged) {
    assertStableThrow(fn, /Parâmetros de independência do reviewer são inválidos/);
  }
});

test('C7-06 save/read/list: diretório de estado e review_id impossíveis recusam fechados sem TypeError cru', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c706-fs-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const initial = createInitialReviewRecord(baseRecordInput());
  for (const forgedState of [null, 42, '', {}]) {
    await assertStableReject(readReviewRecord(forgedState as never, reviewId), /Diretório de estado local inválido/);
    await assertStableReject(listReviewRecords(forgedState as never), /Diretório de estado local inválido/);
    await assertStableReject(saveReviewRecord(forgedState as never, initial), /Diretório de estado local inválido/);
  }
  for (const forgedId of [[reviewId], 42, null, undefined]) {
    await assertStableReject(readReviewRecord(state, forgedId as never), /Review ID inválido/);
  }
  await assertStableReject(saveReviewRecord(state, null as never), /Registro de review inválido/);
});

test('C7-06 save/read/list: erros do SO viram erro estável PT sem caminho absoluto, preservando só o código ENOENT', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c706-missing-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  const missingState = await assertStableReject(
    readReviewRecord(join(root, 'ausente'), reviewId),
    /Registro de review não pôde ser lido/,
  );
  assert.equal((missingState as NodeJS.ErrnoException).code, 'ENOENT');
  assert.equal(missingState.message.includes(root), false);

  const missingFile = await assertStableReject(
    readReviewRecord(state, reviewId),
    /Registro de review não pôde ser lido/,
  );
  assert.equal((missingFile as NodeJS.ErrnoException).code, 'ENOENT');
  assert.equal(missingFile.message.includes(root), false);

  assert.deepEqual(await listReviewRecords(join(root, 'ausente')), []);

  const missingSave = await assertStableReject(
    saveReviewRecord(join(root, 'ausente'), createInitialReviewRecord({ ...baseRecordInput(), review_id: otherReviewId })),
    /Registro de review não pôde ser gravado/,
  );
  assert.equal(missingSave.message.includes(root), false);
});

test('C7-06 registros persistidos adulterados (findings nulos, status/runner_status/severity coagidos) fecham leitura e listagem', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c706-tamper-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(join(state, 'reviews'), { recursive: true, mode: 0o700 });
  const initial = createInitialReviewRecord(baseRecordInput());
  const completed = {
    ...initial, status: 'completed', runner_status: 'completed', exit_code: 0,
    duration_ms: 500, finished_at: '2026-12-12T12:00:01.000Z',
  };
  const variants: Array<{ name: string; record: unknown; pattern: RegExp }> = [
    { name: 'findings [null]', record: { ...completed, findings: [null] }, pattern: /Finding 0 inválido/ },
    { name: 'status array', record: { ...completed, status: ['completed'], findings: [] }, pattern: /Registro de review inválido/ },
    { name: 'runner_status array', record: { ...completed, runner_status: ['completed'], findings: [] }, pattern: /Registro de review inválido/ },
    { name: 'severity array', record: { ...completed, findings: [finding({ severity: ['high'] })] }, pattern: /Finding 0/ },
  ];
  for (const variant of variants) {
    const file = join(state, 'reviews', reviewId + '.json');
    await writeFile(file, JSON.stringify(variant.record), { mode: 0o600 });
    const readError = await assertStableReject(readReviewRecord(state, reviewId), variant.pattern);
    assert.equal(readError.message.includes(root), false, variant.name);
    await assertStableReject(listReviewRecords(state), variant.pattern);
    await rm(file, { force: true });
  }
});

test('C7-06 saveReviewRecord concorrente: exatamente um avanço running->final vence; o outro recusa fechado', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c706-race-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const finA = createReviewRecord({
    ...baseRecordInput(), result: runner(),
    findings: [finding({ finding_id: 'F-001', title: 'Finding A' })],
  });
  const finB = createReviewRecord({
    ...baseRecordInput(), result: runner(),
    findings: [finding({ finding_id: 'F-002', title: 'Finding B' })],
  });
  for (let round = 0; round < 3; round += 1) {
    await rm(join(state, 'reviews', reviewId + '.json'), { force: true });
    await saveReviewRecord(state, createInitialReviewRecord(baseRecordInput()));
    const settled = await Promise.allSettled([saveReviewRecord(state, finA), saveReviewRecord(state, finB)]);
    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');
    assert.equal(fulfilled.length, 1, `rodada ${round}: exatamente um vencedor`);
    assert.equal(rejected.length, 1);
    const reason = (rejected[0] as PromiseRejectedResult).reason;
    assert.ok(reason instanceof Error);
    assert.ok(!(reason instanceof TypeError));
    assert.match(reason.message, /só pode avançar uma vez/);
    const persisted = await readReviewRecord(state, reviewId);
    assert.equal(persisted.findings.length, 1);
    assert.equal(typeof persisted.findings[0]?.severity, 'string');
  }

  await rm(join(state, 'reviews', reviewId + '.json'), { force: true });
  const initA = createInitialReviewRecord(baseRecordInput());
  const initB = createInitialReviewRecord({ ...baseRecordInput(), started_at: '2026-12-12T12:00:02.000Z' });
  const initialSettled = await Promise.allSettled([saveReviewRecord(state, initA), saveReviewRecord(state, initB)]);
  assert.equal(initialSettled.filter((s) => s.status === 'fulfilled').length, 1);
  assert.equal(initialSettled.filter((s) => s.status === 'rejected').length, 1);
});

test('C7-06 roundtrip válido permanece íntegro após a serialização (save/read/list)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-c706-roundtrip-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  await saveReviewRecord(state, createInitialReviewRecord(baseRecordInput()));
  assert.equal((await readReviewRecord(state, reviewId)).status, 'running');
  await saveReviewRecord(state, createReviewRecord({
    ...baseRecordInput(), result: runner(),
    findings: [finding()],
  }));
  const record = await readReviewRecord(state, reviewId);
  assert.equal(record.status, 'completed');
  assert.equal(record.findings[0]?.finding_id, 'F-001');
  assert.equal(record.findings[0]?.severity, 'high');
  assert.deepEqual((await listReviewRecords(state)).map((r) => r.review_id), [reviewId]);
});
