import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIntegrationEvidence } from '../src/integration-evaluation.js';
import type { ExecutionReport, ExecutionReportV1 } from '../src/execution-report.js';
import type { GateCheckRecord } from '../src/gate-registry.js';
import type { ReviewRecord } from '../src/review-adapter.js';
import type { TaskPlan } from '../src/task-scheduler.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const REPORT = '51111111-1111-4111-8111-111111111111';
const REPORT2 = '52222222-2222-4222-8222-222222222222';

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'queued',
    dependencies: [],
    objective: 'Evaluate integration evidence locally',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['deterministic verdict'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 0, currency: 'USD', max_runtime_seconds: 60 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function gateCheck(overrides: Omit<Partial<GateCheckRecord>, 'finished_at'> & { finished_at?: string | undefined } = {}): GateCheckRecord {
  const { finished_at: finishedOverride, ...rest } = overrides;
  const merged: GateCheckRecord = {
    schema_version: 1,
    check_id: '61111111-1111-4111-8111-111111111111',
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'passed',
    started_at: '2026-12-15T12:00:00.000Z',
    finished_at: '2026-12-15T12:01:00.000Z',
    gates: [{
      gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
      command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 0, signal: null,
      stdout_bytes: 0, stderr_bytes: 0,
    }],
    ...rest,
  };
  if ('finished_at' in overrides) {
    if (finishedOverride === undefined) delete (merged as { finished_at?: string }).finished_at;
    else (merged as { finished_at?: string }).finished_at = finishedOverride;
  }
  return merged;
}

function review(overrides: Omit<Partial<ReviewRecord>, 'finished_at'> & { finished_at?: string | undefined } = {}): ReviewRecord {
  const { finished_at: finishedOverride, ...rest } = overrides;
  const merged: ReviewRecord = {
    schema_version: 1,
    protocol: 'gubern.review.v1',
    review_id: '71111111-1111-4111-8111-111111111111',
    task_id: TASK,
    workspace_id: 'firmvs',
    report_id: REPORT,
    reviewer_id: 'reviewer-1',
    profile_id: 'reviewer-profile',
    command_sha256: 'b'.repeat(64),
    status: 'completed',
    runner_status: 'completed',
    exit_code: 0,
    duration_ms: 1,
    started_at: '2026-12-15T11:00:00.000Z',
    finished_at: '2026-12-15T11:01:00.000Z',
    findings: [],
    ...rest,
  };
  if ('finished_at' in overrides) {
    if (finishedOverride === undefined) delete (merged as { finished_at?: string }).finished_at;
    else (merged as { finished_at?: string }).finished_at = finishedOverride;
  }
  return merged;
}

function report(overrides: Partial<ExecutionReportV1> = {}): ExecutionReport {
  return {
    schema_version: 1,
    report_id: REPORT,
    task_id: TASK,
    workspace_id: 'firmvs',
    branch: 'feat/example',
    base_commit: 'c'.repeat(40),
    head_commit: 'd'.repeat(40),
    generated_at: '2026-12-15T10:30:00.000Z',
    changed_file_count: 0,
    total_bytes: 0,
    files: [],
    ...overrides,
  };
}

function evaluate(input: {
  plan?: TaskPlan;
  gateChecks?: GateCheckRecord[];
  reviews?: ReviewRecord[];
  reports?: ExecutionReport[];
}) {
  return evaluateIntegrationEvidence({
    plan: input.plan ?? plan(),
    gateChecks: input.gateChecks ?? [gateCheck()],
    reviews: input.reviews ?? [review()],
    reports: input.reports ?? [report()],
  });
}

test('integration evaluation reports no impeding evidence only with consistent passed gates and a clean completed review', () => {
  const result = evaluate({});
  assert.equal(result.verdict, 'no_impeding_evidence');
  assert.deepEqual(result.reasons, []);
  assert.equal(result.integration_authorized, false);
  assert.equal(result.gate_snapshot_binding, 'unavailable');
  assert.equal(result.report_id, REPORT);
  assert.equal(result.required_gate_count, 1);
  assert.deepEqual(result.failed_required_gate_ids, []);
  assert.deepEqual(result.blocking_finding_ids, []);
});

test('integration evaluation blocks on a failed required gate and ignores failed optional gates', () => {
  const failedRequired = gateCheck({
    status: 'failed',
    gates: [
      { gate_id: 'security', profile_id: 'security', required: true, status: 'failed', command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 1, signal: null, stdout_bytes: 0, stderr_bytes: 0 },
      { gate_id: 'lint', profile_id: 'lint', required: false, status: 'failed', command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 1, signal: null, stdout_bytes: 0, stderr_bytes: 0 },
    ],
  });
  const blocked = evaluate({ gateChecks: [failedRequired] });
  assert.equal(blocked.verdict, 'blocked');
  assert.deepEqual(blocked.reasons, ['required_gate_failed']);
  assert.deepEqual(blocked.failed_required_gate_ids, ['security']);
  assert.deepEqual(blocked.failed_optional_gate_ids, ['lint']);

  const optionalOnly = gateCheck({
    gates: [
      { gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed', command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 0, signal: null, stdout_bytes: 0, stderr_bytes: 0 },
      { gate_id: 'lint', profile_id: 'lint', required: false, status: 'timed_out', command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: null, signal: null, stdout_bytes: 0, stderr_bytes: 0 },
    ],
  });
  assert.equal(evaluate({ gateChecks: [optionalOnly] }).verdict, 'no_impeding_evidence');
});

test('integration evaluation fails closed on internally inconsistent gate or review records', () => {
  const lyingPassed = gateCheck({
    status: 'passed',
    gates: [{ gate_id: 'tests', profile_id: 'tests', required: true, status: 'failed', command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 1, signal: null, stdout_bytes: 0, stderr_bytes: 0 }],
  });
  const lying = evaluate({ gateChecks: [lyingPassed] });
  assert.equal(lying.verdict, 'blocked');
  assert.ok(lying.reasons.includes('gate_check_inconsistent'));
  assert.ok(lying.reasons.includes('required_gate_failed'));

  const unfinished = evaluate({ gateChecks: [gateCheck({ finished_at: undefined })] });
  assert.equal(unfinished.verdict, 'blocked');
  assert.deepEqual(unfinished.reasons, ['gate_check_inconsistent']);

  const badReview = evaluate({ reviews: [review({ finished_at: undefined })] });
  assert.equal(badReview.verdict, 'blocked');
  assert.ok(badReview.reasons.includes('review_inconsistent'));
});

test('integration evaluation is incomplete when evidence is missing, running, empty, or the task is not queued', () => {
  const missing = evaluate({ gateChecks: [], reviews: [], reports: [] });
  assert.equal(missing.verdict, 'incomplete');
  assert.deepEqual(missing.reasons, ['missing_gate_check', 'missing_review']);

  const running = evaluate({ gateChecks: [gateCheck({ status: 'running', finished_at: undefined, gates: [] })] });
  assert.equal(running.verdict, 'incomplete');
  assert.ok(running.reasons.includes('gate_check_running'));
  assert.ok(running.reasons.includes('missing_gate_evidence'));

  const emptyPassed = evaluate({ gateChecks: [gateCheck({ gates: [] })] });
  assert.equal(emptyPassed.verdict, 'incomplete');
  assert.deepEqual(emptyPassed.reasons, ['missing_gate_evidence']);

  const notQueued = evaluate({ plan: plan({ status: 'ready' }) });
  assert.equal(notQueued.verdict, 'incomplete');
  assert.deepEqual(notQueued.reasons, ['task_not_queued']);

  const failedReview = evaluate({ reviews: [review({ status: 'protocol_error', runner_status: 'completed', finished_at: '2026-12-15T11:01:00.000Z' })] });
  assert.equal(failedReview.verdict, 'incomplete');
  assert.ok(failedReview.reasons.includes('review_not_completed'));
  assert.equal(failedReview.report_id, null);
});

test('integration evaluation blocks on blocking findings and ignores non-blocking findings', () => {
  const blocking = {
    finding_id: 'F-1', severity: 'high' as const, title: 'Unsafe', path: 'src/a.ts', line: 1,
    summary: 'Must fix.', blocking: true,
  };
  const noisy = {
    finding_id: 'F-2', severity: 'info' as const, title: 'Note', path: 'src/b.ts', line: null,
    summary: 'FYI.', blocking: false,
  };
  const blocked = evaluate({ reviews: [review({ findings: [noisy, blocking] })] });
  assert.equal(blocked.verdict, 'blocked');
  assert.deepEqual(blocked.reasons, ['blocking_review_findings']);
  assert.deepEqual(blocked.blocking_finding_ids, ['F-1']);
  assert.equal(evaluate({ reviews: [review({ findings: [noisy] })] }).verdict, 'no_impeding_evidence');
});

test('integration evaluation treats cross-workspace or mismatched evidence as impeding', () => {
  const gateMismatch = evaluate({ gateChecks: [gateCheck({ workspace_id: 'dialogix' })] });
  assert.equal(gateMismatch.verdict, 'blocked');
  assert.ok(gateMismatch.reasons.includes('cross_workspace_evidence'));
  assert.ok(gateMismatch.reasons.includes('gate_check_workspace_mismatch'));

  const reviewMismatch = evaluate({ reviews: [review({ workspace_id: 'dialogix' })] });
  assert.equal(reviewMismatch.verdict, 'blocked');
  assert.ok(reviewMismatch.reasons.includes('review_workspace_mismatch'));

  const reportMismatch = evaluate({ reports: [report({ workspace_id: 'dialogix' })] });
  assert.equal(reportMismatch.verdict, 'blocked');
  assert.ok(reportMismatch.reasons.includes('reviewed_report_mismatch'));
});

test('integration evaluation requires the reviewed report to still be the newest and gates to postdate it', () => {
  const superseded = evaluate({
    reviews: [review({
      started_at: '2026-12-15T13:00:00.000Z', finished_at: '2026-12-15T13:01:00.000Z',
    })],
    reports: [
      report(),
      report({ report_id: REPORT2, generated_at: '2026-12-15T14:00:00.000Z' }),
    ],
    gateChecks: [gateCheck({ started_at: '2026-12-15T15:00:00.000Z', finished_at: '2026-12-15T15:01:00.000Z' })],
  });
  assert.equal(superseded.verdict, 'incomplete');
  assert.deepEqual(superseded.reasons, ['review_superseded_by_newer_report']);

  const predated = evaluate({
    gateChecks: [gateCheck({ started_at: '2026-12-15T10:00:00.000Z', finished_at: '2026-12-15T10:01:00.000Z' })],
  });
  assert.equal(predated.verdict, 'incomplete');
  assert.deepEqual(predated.reasons, ['gate_check_predates_reviewed_report']);

  const missingReport = evaluate({ reports: [] });
  assert.equal(missingReport.verdict, 'incomplete');
  assert.ok(missingReport.reasons.includes('reviewed_report_missing'));
});

test('integration evaluation selects the newest record deterministically regardless of input order and breaks time ties by id', () => {
  const olderPassed = gateCheck({ check_id: '60000000-0000-4000-8000-000000000001', started_at: '2026-12-15T12:00:00.000Z' });
  const newerFailed = gateCheck({
    check_id: '60000000-0000-4000-8000-000000000002',
    status: 'failed',
    started_at: '2026-12-15T13:00:00.000Z',
    finished_at: '2026-12-15T13:01:00.000Z',
    gates: [{ gate_id: 'tests', profile_id: 'tests', required: true, status: 'spawn_error', command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: null, signal: null, stdout_bytes: 0, stderr_bytes: 0 }],
  });
  for (const order of [[olderPassed, newerFailed], [newerFailed, olderPassed]]) {
    const result = evaluate({ gateChecks: order });
    assert.equal(result.verdict, 'blocked');
    assert.equal(result.gate_check_id, newerFailed.check_id);
  }

  const tieLow = gateCheck({ check_id: '60000000-0000-4000-8000-000000000001' });
  const tieHigh = gateCheck({
    check_id: '60000000-0000-4000-8000-000000000009',
    status: 'running',
    finished_at: undefined,
    gates: [],
  });
  const tied = evaluate({ gateChecks: [tieLow, tieHigh] });
  assert.equal(tied.gate_check_id, tieHigh.check_id);
  assert.equal(tied.verdict, 'incomplete');
});

test('integration evaluation uses only the newest review, so a superseded blocking review does not block a clean re-review of the newest report', () => {
  const oldBlocking = review({
    review_id: '70000000-0000-4000-8000-000000000001',
    started_at: '2026-12-15T11:00:00.000Z',
    findings: [{
      finding_id: 'F-old', severity: 'critical', title: 'Old', path: 'src/a.ts', line: null,
      summary: 'Old finding.', blocking: true,
    }],
  });
  const newestClean = review({
    review_id: '70000000-0000-4000-8000-000000000002',
    report_id: REPORT2,
    started_at: '2026-12-15T13:00:00.000Z',
    finished_at: '2026-12-15T13:01:00.000Z',
  });
  const result = evaluate({
    reviews: [oldBlocking, newestClean],
    reports: [report(), report({ report_id: REPORT2, generated_at: '2026-12-15T12:30:00.000Z' })],
    gateChecks: [gateCheck({ started_at: '2026-12-15T14:00:00.000Z', finished_at: '2026-12-15T14:01:00.000Z' })],
  });
  assert.equal(result.verdict, 'no_impeding_evidence');
  assert.equal(result.review_id, newestClean.review_id);
  assert.equal(result.report_id, REPORT2);
});
