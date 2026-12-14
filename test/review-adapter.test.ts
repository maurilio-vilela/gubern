import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertIndependentReviewer,
  buildReviewRequest,
  createInitialReviewRecord,
  createReviewRecord,
  parseReviewResult,
  readReviewRecord,
  listReviewRecords,
  saveReviewRecord,
  type ReviewRequest,
} from '../src/review-adapter.js';
import type { RunnerResult } from '../src/sandbox-runner.js';

const taskId = 'task_123e4567-e89b-42d3-a456-426614174000';
const reportId = '123e4567-e89b-42d3-a456-426614174001';
const reviewId = '123e4567-e89b-42d3-a456-426614174002';
const changedPaths = new Set(['src/feature.ts']);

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

function result(overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    status: 'completed', exit_code: 0, signal: null, duration_ms: 500,
    stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'd'.repeat(64),
    ...overrides,
  };
}

test('review request is bounded and exposes only the workspace path, task envelope and report metadata', () => {
  const raw = buildReviewRequest(request());
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  assert.equal(parsed.working_directory, '/workspace');
  assert.equal(raw.includes('/home/'), false);
  assert.equal(raw.includes('source content'), false);
  assert.throws(() => buildReviewRequest({
    ...request(),
    task: { ...request().task, objective: 'x'.repeat(20_001) },
  }), /Review Request inválido/);
});

test('review result validates identity, strict fields and changed-file references', () => {
  const valid = JSON.stringify({
    protocol: 'gubern.review.v1', type: 'result', review_id: reviewId,
    task_id: taskId, reviewer_id: 'independent-reviewer',
    findings: [{
      finding_id: 'F-001', severity: 'high', title: 'Missing tenant filter',
      path: 'src/feature.ts', line: 27, summary: 'The query does not apply the scoped tenant identifier.', blocking: true,
    }],
  });
  const expected = { review_id: reviewId, task_id: taskId, reviewer_id: 'independent-reviewer', changed_paths: changedPaths };
  const findings = parseReviewResult(valid, expected);
  assert.equal(findings[0]?.blocking, true);
  assert.throws(() => parseReviewResult(valid.replace('independent-reviewer', 'other-reviewer'), expected), /identidade/);
  assert.throws(() => parseReviewResult(valid.replace('src/feature.ts', '../../outside'), expected), /Finding/);
  assert.throws(() => parseReviewResult(valid.replace('"blocking":true', '"blocking":true,"extra":"x"'), expected), /Finding/);
  assert.throws(() => parseReviewResult(valid.replace('Missing tenant filter', 'secret=abcd12345678'), expected), /Finding/);
});

test('reviewer identity, profile and command fingerprint must differ from executor sessions', () => {
  const executor = [{ profile_id: 'executor', command_sha256: 'e'.repeat(64) }];
  assert.doesNotThrow(() => assertIndependentReviewer('reviewer', 'reviewer-profile', 'f'.repeat(64), executor));
  assert.throws(() => assertIndependentReviewer('executor', 'reviewer-profile', 'f'.repeat(64), executor), /compartilha/);
  assert.throws(() => assertIndependentReviewer('reviewer', 'executor', 'f'.repeat(64), executor), /compartilha/);
  assert.throws(() => assertIndependentReviewer('reviewer', 'reviewer-profile', 'e'.repeat(64), executor), /compartilha/);
});

test('review findings persist privately without raw process output or authority transitions', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-review-record-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const initial = createInitialReviewRecord({
    review_id: reviewId, task_id: taskId, workspace_id: 'firmvs', report_id: reportId,
    reviewer_id: 'independent-reviewer', profile_id: 'review-worker',
    command_sha256: 'd'.repeat(64), started_at: '2026-12-12T12:00:00.000Z',
  });
  await saveReviewRecord(state, initial);
  assert.equal((await readReviewRecord(state, reviewId)).status, 'running');
  const record = createReviewRecord({
    review_id: reviewId,
    task_id: taskId,
    workspace_id: 'firmvs',
    report_id: reportId,
    reviewer_id: 'independent-reviewer',
    profile_id: 'review-worker',
    command_sha256: 'd'.repeat(64),
    started_at: '2026-12-12T12:00:00.000Z',
    result: result({ stdout: 'worker-output-secret', stdout_bytes: 20 }),
    findings: [{
      finding_id: 'F-001', severity: 'medium', title: 'Review finding', path: 'src/feature.ts',
      line: null, summary: 'A required check is missing.', blocking: false,
    }],
  });
  const path = await saveReviewRecord(state, record);
  const content = await readFile(path, 'utf8');
  assert.equal(content.includes('worker-output-secret'), false);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await readReviewRecord(state, reviewId)).findings.length, 1);
  assert.equal((await listReviewRecords(state))[0]?.review_id, reviewId);
});
