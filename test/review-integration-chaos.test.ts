import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterReviewerProfiles, loadReviewerProfiles, parseReviewerProfiles } from '../src/review-registry.js';
import { evaluateIntegrationEvidence } from '../src/integration-evaluation.js';
import type { ExecutionReport, ExecutionReportV1 } from '../src/execution-report.js';
import type { GateCheckRecord } from '../src/gate-registry.js';
import type { ReviewRecord } from '../src/review-adapter.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// C6-13 (GUB-017): superfície direta forjada de `src/review-registry.ts` e
// `src/integration-evaluation.ts`. Cobertura nominal já existe em
// test/review-registry.test.ts e test/integration-evaluation.test.ts; aqui
// só lacunas provadas por sonda pré-fix — arrays esparsos aceitos com
// buraco, coerção de padrão via Regexp sobre não-strings, `TypeError` cru,
// erro cru do SO com caminho absoluto no loader, e o fail-open central:
// gate com status desconhecido (`bogus`) julgava `no_impeding_evidence`.

function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && pattern.test(error.message));
}

async function assertStableReject(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && pattern.test(error.message)
    && !error.message.includes('/tmp'));
}

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const REPORT = '51111111-1111-4111-8111-111111111111';

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK, workspace_id: 'firmvs', status: 'queued', dependencies: [],
    objective: 'Evaluate integration evidence locally', context_refs: [], constraints: [],
    acceptance_criteria: ['deterministic verdict'], risk_level: 'L2',
    budget: { max_estimated_cost: 0, currency: 'USD', max_runtime_seconds: 60 },
    created_at: '2026-12-15T10:00:00.000Z', ...overrides,
  };
}

function gateItem(overrides: Record<string, unknown> = {}): GateCheckRecord['gates'][number] {
  return {
    gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
    command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 0, signal: null,
    stdout_bytes: 0, stderr_bytes: 0, ...overrides,
  } as GateCheckRecord['gates'][number];
}

function gateCheck(overrides: Partial<GateCheckRecord> = {}): GateCheckRecord {
  return {
    schema_version: 1, check_id: '61111111-1111-4111-8111-111111111111', task_id: TASK,
    workspace_id: 'firmvs', status: 'passed', started_at: '2026-12-15T12:00:00.000Z',
    finished_at: '2026-12-15T12:01:00.000Z', gates: [gateItem()], ...overrides,
  };
}

function review(overrides: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    schema_version: 1, protocol: 'gubern.review.v1',
    review_id: '71111111-1111-4111-8111-111111111111', task_id: TASK, workspace_id: 'firmvs',
    report_id: REPORT, reviewer_id: 'reviewer-1', profile_id: 'reviewer-profile',
    command_sha256: 'b'.repeat(64), status: 'completed', runner_status: 'completed',
    exit_code: 0, duration_ms: 1, started_at: '2026-12-15T11:00:00.000Z',
    finished_at: '2026-12-15T11:01:00.000Z', findings: [], ...overrides,
  };
}

function report(overrides: Partial<ExecutionReportV1> = {}): ExecutionReport {
  return {
    schema_version: 1, report_id: REPORT, task_id: TASK, workspace_id: 'firmvs',
    branch: 'feat/example', base_commit: 'c'.repeat(40), head_commit: 'd'.repeat(40),
    generated_at: '2026-12-15T10:30:00.000Z', changed_file_count: 0, total_bytes: 0,
    files: [], ...overrides,
  };
}

function evaluate(overrides: {
  plan?: TaskPlan; gateChecks?: GateCheckRecord[]; reviews?: ReviewRecord[]; reports?: ExecutionReport[];
} = {}) {
  return evaluateIntegrationEvidence({
    plan: overrides.plan ?? plan(),
    gateChecks: overrides.gateChecks ?? [gateCheck()],
    reviews: overrides.reviews ?? [review()],
    reports: overrides.reports ?? [report()],
  });
}

test('reviewer registry refuses sparse reviewer lists instead of returning records with holes', () => {
  const reviewer = { id: 'r1', workspace_id: 'firmvs', profile_id: 'p1' };
  const leadingHole: unknown[] = [];
  leadingHole[1] = reviewer;
  assertStableThrow(() => parseReviewerProfiles({ version: 1, reviewers: leadingHole }), /Reviewer 0 precisa ser um objeto/);
  const middleHole = [reviewer, , { id: 'r2', workspace_id: 'firmvs', profile_id: 'p2' }];
  assertStableThrow(() => parseReviewerProfiles({ version: 1, reviewers: middleHole }), /Reviewer 1 precisa ser um objeto/);
  assert.deepEqual(parseReviewerProfiles({ version: 1, reviewers: [reviewer] }), [reviewer]);
  const tooMany = Array.from({ length: 129 }, (_, index) => ({ id: 'r' + index, workspace_id: 'firmvs', profile_id: 'p1' }));
  assertStableThrow(() => parseReviewerProfiles({ version: 1, reviewers: tooMany }), /Registry de reviewers inválido/);
});

test('review list filter fails closed with stable errors on impossible collections, filters and entries', () => {
  const reviewers = [{ id: 'r1', workspace_id: 'firmvs', profile_id: 'p1' }];
  assertStableThrow(() => filterReviewerProfiles(null as never), /Reviewers inválidos para review list/);
  assertStableThrow(() => filterReviewerProfiles(reviewers, null as never), /Filtro inválido para review list/);
  assertStableThrow(() => filterReviewerProfiles([null] as never, {}), /Reviewers inválidos para review list/);
  const sparse: unknown[] = [];
  sparse[1] = reviewers[0];
  assertStableThrow(() => filterReviewerProfiles(sparse as never, {}), /Reviewers inválidos para review list/);
  assert.deepEqual(filterReviewerProfiles(reviewers, { workspace_id: 'firmvs' }), reviewers);
});

test('review list filter requires workspace_id as an exact string before the pattern (no coercion)', () => {
  const reviewers = [{ id: 'r1', workspace_id: 'firmvs', profile_id: 'p1' }];
  for (const forged of [123, ['firmvs'], { toString: () => 'firmvs' }, true]) {
    assertStableThrow(
      () => filterReviewerProfiles(reviewers, { workspace_id: forged } as never),
      /Filtro de workspace inválido para review list/,
    );
  }
  assert.deepEqual(filterReviewerProfiles(reviewers, { workspace_id: 'firmvs' }), reviewers);
});

test('reviewer loader wraps raw OS errors in stable messages without absolute paths', async (t) => {
  await assertStableReject(loadReviewerProfiles(123 as never), /Diretório de estado inválido/);
  await assertStableReject(loadReviewerProfiles('' as never), /Diretório de estado inválido/);

  const root = await mkdtemp(join(tmpdir(), 'gubern-reviewers-loader-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const file = join(root, 'reviewers.yaml');
  await writeFile(file, 'version: 1\nreviewers: []\n', { mode: 0o600 });
  // Arquivo como diretório de estado: ENOTDIR do `lstat` não vaza caminho.
  await assertStableReject(loadReviewerProfiles(file), /não pôde ser lido do estado local/);
  // Passa no `lstat` (0200 sem bits de grupo/outros) e falha no `open`.
  await chmod(file, 0o200);
  await assertStableReject(loadReviewerProfiles(root), /não pôde ser lido do estado local/);
  await chmod(file, 0o600);
  assert.deepEqual(await loadReviewerProfiles(root), []);
});

test('integration evaluation fails closed with stable errors on impossible input, plan and collections', () => {
  const baseline = evaluate();
  assert.equal(baseline.verdict, 'no_impeding_evidence');
  assertStableThrow(() => evaluateIntegrationEvidence(null as never), /Plano inválido para avaliação de integração/);
  assertStableThrow(() => evaluateIntegrationEvidence({
    plan: null, gateChecks: [], reviews: [], reports: [],
  } as never), /Plano inválido para avaliação de integração/);
  // `status` objeto cujo `toString()` finge `queued` não é aceito nem coagido.
  assertStableThrow(() => evaluate({
    plan: plan({ status: { toString: () => 'queued' } as never }),
  }), /Plano inválido para avaliação de integração/);
  assertStableThrow(() => evaluate({ gateChecks: 'x' as never }), /Evidência inválida para avaliação de integração/);
  assertStableThrow(() => evaluate({ reviews: [null] as never }), /Evidência inválida para avaliação de integração/);
  assertStableThrow(() => evaluate({ reports: [null] as never }), /Evidência inválida para avaliação de integração/);
  const sparse: unknown[] = [];
  sparse[1] = gateCheck();
  assertStableThrow(() => evaluate({ gateChecks: sparse as never }), /Evidência inválida para avaliação de integração/);
});

test('integration evaluation blocks unknown gate statuses instead of reporting no impeding evidence', () => {
  for (const status of ['bogus', 'PASSED', '']) {
    const result = evaluate({ gateChecks: [gateCheck({ status: status as never })] });
    assert.equal(result.verdict, 'blocked', status);
    assert.deepEqual(result.reasons, ['gate_check_inconsistent']);
    assert.equal(result.integration_authorized, false);
    assert.equal(result.gate_snapshot_binding, 'unavailable');
  }
  // Status não-string é estruturalmente impossível: erro estável, sem campo mentiroso.
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ status: ['passed'] as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  const unknownReview = evaluate({ reviews: [review({ status: 'bogus' as never })] });
  assert.equal(unknownReview.verdict, 'incomplete');
  assert.ok(unknownReview.reasons.includes('review_not_completed'));
});

test('integration evaluation fails closed on forged gate items and dedupes failed gate ids', () => {
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ gates: 'x' as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ gates: [null] as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ gates: [gateItem({ gate_id: 123 as never })] })] }),
    /Evidência inválida para avaliação de integração/,
  );
  // `required: 'false'` (string truthy) forjado não vira required por coerção.
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ gates: [gateItem({ required: 'false' as never, status: 'failed' as never })] })] }),
    /Evidência inválida para avaliação de integração/,
  );
  const duplicated = evaluate({
    gateChecks: [gateCheck({
      status: 'failed',
      gates: [
        gateItem({ status: 'failed' as never, exit_code: 1 }),
        gateItem({ status: 'failed' as never, exit_code: 1 }),
      ],
    })],
  });
  assert.equal(duplicated.verdict, 'blocked');
  assert.deepEqual(duplicated.failed_required_gate_ids, ['tests']);
});

test('integration evaluation fails closed on forged review findings and dedupes blocking finding ids', () => {
  assertStableThrow(
    () => evaluate({ reviews: [review({ findings: 'x' as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({ reviews: [review({ findings: [null] as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({
      reviews: [review({ findings: [{ finding_id: 7, blocking: true }] as never })],
    }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({
      reviews: [review({ findings: [{ finding_id: 'F-1', blocking: 'yes' }] as never })],
    }),
    /Evidência inválida para avaliação de integração/,
  );
  const finding = {
    finding_id: 'F-1', severity: 'high' as const, title: 'Unsafe', path: 'src/a.ts',
    line: 1, summary: 'Must fix.', blocking: true,
  };
  const duplicated = evaluate({ reviews: [review({ findings: [finding, finding] })] });
  assert.equal(duplicated.verdict, 'blocked');
  assert.deepEqual(duplicated.blocking_finding_ids, ['F-1']);
});

test('integration evaluation refuses forged timestamps instead of comparing or projecting them', () => {
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ started_at: 123 as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({ gateChecks: [gateCheck({ finished_at: 999 as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({ reviews: [review({ started_at: { toString: () => '2026-12-15T11:00:00.000Z' } as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
  assertStableThrow(
    () => evaluate({ reports: [report({ generated_at: 42 as never })] }),
    /Evidência inválida para avaliação de integração/,
  );
});

test('integration evaluation ignores other-task evidence before judging, forged fields included', () => {
  const foreign = gateCheck({
    task_id: 'task_22222222-2222-4222-8222-222222222222',
    started_at: 123 as never,
    status: 'bogus' as never,
  });
  const result = evaluate({ gateChecks: [gateCheck(), foreign] });
  assert.equal(result.verdict, 'no_impeding_evidence');
  assert.deepEqual(result.reasons, []);
  // Mesma tarefa, workspace alheio: continua bloqueando (já coberto nominalmente).
  const crossed = evaluate({ gateChecks: [gateCheck({ workspace_id: 'dialogix' })] });
  assert.equal(crossed.verdict, 'blocked');
  assert.ok(crossed.reasons.includes('cross_workspace_evidence'));
});
