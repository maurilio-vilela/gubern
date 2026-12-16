import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parsePublishedProjectContext, parsePublishedMetrics, readPublishedCapabilities, readPublishedMetrics } from '../src/context-bridge.js';
import { authorizeContextBridgeRead, authorizeContextBridgeWorkRequestComment, authorizeContextBridgeWorkRequestCommentRead, authorizeContextBridgeWorkRequestCreate, authorizeContextBridgeWorkRequestPlan, authorizeContextBridgeWorkRequestPlanRead, authorizeContextBridgeWorkRequestRead, authorizeContextBridgeWorkRequestReview, authorizeContextBridgeWorkRequestReviewRead, parseContextBridgeAccess } from '../src/context-bridge-access.js';

const valid = {
  version: 1,
  workspace_id: 'dialogix',
  published_at: '2026-12-13T12:00:00.000Z',
  source_system: 'dialogix-project',
  source_updated_at: '2026-12-13T11:55:00.000Z',
  classification: 'public',
  capabilities: ['ticketing', 'public-api'],
  metrics: [
    { id: 'open-issues', value: 12, unit: 'count', status: 'observed' },
    { id: 'readiness', value: null, status: 'unavailable' },
  ],
};

test('published project context accepts bounded metadata and aggregate numeric metrics', async () => {
  assert.deepEqual(parsePublishedProjectContext(valid), valid);
  const example = parse(await readFile(join(process.cwd(), 'config/context-bridge-publication.example.json'), 'utf8'));
  assert.equal(parsePublishedProjectContext(example).workspace_id, 'dialogix');
});

test('published project context rejects authority, sensitive classifications and unknown content fields', () => {
  assert.throws(() => parsePublishedProjectContext({ ...valid, classification: 'restricted' }), /classificação inválida/);
  assert.throws(() => parsePublishedProjectContext({ ...valid, grant: true }), /campos ausentes ou não reconhecidos/);
  assert.throws(() => parsePublishedProjectContext({ ...valid, metrics: [{ id: 'open-issues', value: 'customer@example.test', status: 'observed' }] }), /Métrica 0/);
  assert.throws(() => parsePublishedProjectContext({ ...valid, metrics: [{ id: 'open-issues', value: null, status: 'observed' }] }), /Métrica 0/);
  assert.throws(() => parsePublishedProjectContext({ ...valid, capabilities: ['ticketing', 'ticketing'] }), /duplicadas/);
  assert.throws(() => parsePublishedProjectContext({ ...valid, metrics: [{ id: 'secret', value: 1, status: 'observed', token: 'nope' }] }), /não reconhecidos/);
  assert.throws(() => parsePublishedProjectContext({ ...valid, published_at: '2026-02-31T12:00:00Z' }), /horário/);
  assert.throws(() => parsePublishedProjectContext(Object.assign(Object.create({ inherited: true }), valid)), /objeto/);
});

test('Context Bridge access policy is exact, workspace-scoped and deny-by-default', () => {
  const grants = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.capabilities.read', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeRead(grants, 'firmvs', 'dialogix'));
  assert.throws(() => authorizeContextBridgeRead(grants, 'dialogix', 'firmvs'), /negado/);
  assert.throws(() => authorizeContextBridgeRead([], 'firmvs', 'dialogix'), /negado/);
  assert.throws(() => parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.summary.read', status: 'approved',
  }] }), /Grant 0/);
  assert.throws(() => parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'revoked' },
  ] }), /duplicado/);
});

test('Context Bridge permissions are exact: capabilities grants never authorize metrics', () => {
  const capabilitiesGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.capabilities.read', status: 'approved',
  }] });
  const metricsGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.metrics.read', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeRead(metricsGrant, 'firmvs', 'dialogix', 'project.metrics.read'));
  assert.doesNotThrow(() => authorizeContextBridgeRead(capabilitiesGrant, 'firmvs', 'dialogix', 'project.capabilities.read'));
  assert.throws(() => authorizeContextBridgeRead(capabilitiesGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeRead(metricsGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.summary.read', status: 'approved',
  }] }), /Grant 0/);
});

test('Context Bridge work request permission is exact and never implied by read grants', () => {
  const readGrants = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(readGrants, 'firmvs', 'dialogix'), /work request/);
  const createGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.create', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestCreate(createGrant, 'firmvs', 'dialogix'));
  assert.throws(() => authorizeContextBridgeRead(createGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(createGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(createGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.create', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request read permission is exact and never implied by the create grant', () => {
  const createGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.create', status: 'approved',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestRead(createGrant, 'firmvs', 'dialogix'), /work request/);
  const readGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.read', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestRead(readGrant, 'firmvs', 'dialogix'));
  // A read grant never opens a request, and never implies capabilities/metrics reads.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(readGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(readGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(readGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(readGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.read', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestRead(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request review permission is exact and never implied by create/read grants', () => {
  const others = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.create', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestReview(others, 'firmvs', 'dialogix'), /work request/);
  const reviewGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.review', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestReview(reviewGrant, 'firmvs', 'dialogix'));
  // A review grant never opens, lists or reads published artifacts.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(reviewGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(reviewGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(reviewGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(reviewGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestReview(reviewGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.review', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestReview(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request plan permission is exact and never implied by create/read/review grants', () => {
  const others = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.create', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.review', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(others, 'firmvs', 'dialogix'), /work request/);
  const planGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.plan', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestPlan(planGrant, 'firmvs', 'dialogix'));
  // A plan grant never opens, lists, decides or reads published artifacts.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(planGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(planGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestReview(planGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(planGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(planGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(planGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.plan', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request comment permission is exact and never implied by create/read/review/plan grants', () => {
  const others = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.create', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.review', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.plan', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestComment(others, 'firmvs', 'dialogix'), /work request/);
  const commentGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.comment', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestComment(commentGrant, 'firmvs', 'dialogix'));
  // A comment grant never opens, lists, decides, plans or reads published artifacts.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(commentGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(commentGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestReview(commentGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(commentGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(commentGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(commentGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestComment(commentGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.comment', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestComment(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request comment-read permission is exact and never implied by create/read/review/plan/comment grants', () => {
  const others = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.create', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.review', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.plan', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.comment', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestCommentRead(others, 'firmvs', 'dialogix'), /work request/);
  const commentReadGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.comment.read', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestCommentRead(commentReadGrant, 'firmvs', 'dialogix'));
  // A comment-read grant never opens, lists, decides, plans, comments or reads published artifacts.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(commentReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(commentReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestReview(commentReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(commentReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestComment(commentReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(commentReadGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(commentReadGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestCommentRead(commentReadGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.comment.read', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestCommentRead(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request review-read permission is exact and never implied by create/read/review/plan/comment/comment-read grants', () => {
  const others = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.create', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.review', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.plan', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.comment', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.comment.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestReviewRead(others, 'firmvs', 'dialogix'), /work request/);
  const reviewReadGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.review.read', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestReviewRead(reviewReadGrant, 'firmvs', 'dialogix'));
  // A review-read grant never opens, lists, decides, plans, comments, reads comments or reads published artifacts.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(reviewReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(reviewReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestReview(reviewReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(reviewReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestComment(reviewReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestCommentRead(reviewReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(reviewReadGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(reviewReadGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestReviewRead(reviewReadGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.review.read', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestReviewRead(revoked, 'firmvs', 'dialogix'), /work request/);
});

test('Context Bridge work request plan-read permission is exact and never implied by create/read/review/plan/comment/comment-read/review-read grants', () => {
  const others = parseContextBridgeAccess({ version: 1, grants: [
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.create', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.review', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.plan', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.comment', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.comment.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.work_request.review.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read', status: 'approved' },
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.metrics.read', status: 'approved' },
  ] });
  assert.throws(() => authorizeContextBridgeWorkRequestPlanRead(others, 'firmvs', 'dialogix'), /work request/);
  const planReadGrant = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.plan.read', status: 'approved',
  }] });
  assert.doesNotThrow(() => authorizeContextBridgeWorkRequestPlanRead(planReadGrant, 'firmvs', 'dialogix'));
  // A plan-read grant never opens, lists, decides, plans, comments, reads comments, reads the decision or reads published artifacts.
  assert.throws(() => authorizeContextBridgeWorkRequestCreate(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestRead(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestReview(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestPlan(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestComment(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestCommentRead(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeWorkRequestReviewRead(planReadGrant, 'firmvs', 'dialogix'), /work request/);
  assert.throws(() => authorizeContextBridgeRead(planReadGrant, 'firmvs', 'dialogix', 'project.capabilities.read'), /capabilities/);
  assert.throws(() => authorizeContextBridgeRead(planReadGrant, 'firmvs', 'dialogix', 'project.metrics.read'), /métricas/);
  assert.throws(() => authorizeContextBridgeWorkRequestPlanRead(planReadGrant, 'dialogix', 'firmvs'), /work request/);
  const revoked = parseContextBridgeAccess({ version: 1, grants: [{
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    permission: 'project.work_request.plan.read', status: 'revoked',
  }] });
  assert.throws(() => authorizeContextBridgeWorkRequestPlanRead(revoked, 'firmvs', 'dialogix'), /work request/);
});

const validMetrics = {
  version: 1,
  workspace_id: 'dialogix',
  published_at: '2026-12-13T12:00:00.000Z',
  source_system: 'dialogix-project',
  source_updated_at: '2026-12-13T11:55:00.000Z',
  classification: 'public',
  metrics: [
    { id: 'open-issues', value: 12, unit: 'count', status: 'observed' },
    { id: 'readiness', value: null, status: 'unavailable' },
  ],
};

test('published metrics package accepts the strict metric contract without capabilities', async () => {
  assert.deepEqual(parsePublishedMetrics(validMetrics), validMetrics);
  assert.equal('capabilities' in parsePublishedMetrics(validMetrics), false);
  const example = parse(await readFile(join(process.cwd(), 'config/published-metrics.example.json'), 'utf8'));
  assert.equal(parsePublishedMetrics(example).workspace_id, 'dialogix');
});

test('published metrics package rejects capabilities, mismatches and free-form content', () => {
  assert.throws(() => parsePublishedMetrics({ ...validMetrics, capabilities: ['ticketing'] }), /não reconhecidos/);
  assert.throws(() => parsePublishedMetrics(validMetrics, 'mundo-das-dunas'), /Identidade, proveniência/);
  assert.throws(() => parsePublishedMetrics({ ...validMetrics, workspace_id: 'firmvs' }, 'dialogix'), /Identidade, proveniência/);
  assert.throws(() => parsePublishedMetrics({ ...validMetrics, metrics: [{ id: 'leak', value: 'https://example.test/x', status: 'observed' }] }), /Métrica 0/);
  assert.throws(() => parsePublishedMetrics({ ...validMetrics, metrics: [{ id: 'a', value: 1, status: 'observed', records: [] }] }), /não reconhecidos/);
  assert.throws(() => parsePublishedMetrics({ ...validMetrics, metrics: [{ id: 'b', value: 1, status: 'observed', contact: 'someone' }] }), /não reconhecidos/);
  assert.throws(() => parsePublishedMetrics(null), /objeto/);
  assert.throws(() => parsePublishedMetrics({ ...validMetrics, version: 2 }), /Identidade, proveniência/);
});

test('Context Bridge readers only open their own fixed private artifact name', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-read-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const bridge = join(root, '.gubern', 'bridge');
  await mkdir(bridge, { recursive: true, mode: 0o700 });
  const capabilitiesPackage = {
    version: 1, workspace_id: 'dialogix', published_at: '2026-12-13T12:00:00.000Z',
    source_system: 'dialogix-project', source_updated_at: '2026-12-13T11:55:00.000Z',
    classification: 'public', capabilities: ['ticketing'],
  };
  await writeFile(join(bridge, 'metrics.json'), JSON.stringify(validMetrics), { mode: 0o600 });
  const metrics = await readPublishedMetrics(root, 'dialogix');
  assert.equal(metrics.metrics.length, 2);
  await assert.rejects(readPublishedMetrics(root, 'mundo-das-dunas'), /Identidade, proveniência/);
  await assert.rejects(readPublishedCapabilities(root, 'dialogix'), { code: 'ENOENT' });
  await rm(join(bridge, 'metrics.json'));
  await writeFile(join(bridge, 'capabilities.json'), JSON.stringify(capabilitiesPackage), { mode: 0o600 });
  const capabilities = await readPublishedCapabilities(root, 'dialogix');
  assert.equal(capabilities.capabilities.length, 1);
  await assert.rejects(readPublishedMetrics(root, 'dialogix'), { code: 'ENOENT' });
});

test('published metrics artifact stays a private regular file without links', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-guard-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const outside = await mkdtemp(join(tmpdir(), 'gubern-bridge-out-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  const bridge = join(root, '.gubern', 'bridge');
  await mkdir(bridge, { recursive: true, mode: 0o700 });
  const metricsPath = join(bridge, 'metrics.json');
  await writeFile(metricsPath, JSON.stringify(validMetrics), { mode: 0o600 });
  await chmod(metricsPath, 0o644);
  await assert.rejects(readPublishedMetrics(root, 'dialogix'), /arquivo regular privado/);
  await chmod(metricsPath, 0o600);
  await rm(metricsPath);
  await symlink(join(outside, 'metrics.json'), metricsPath);
  await assert.rejects(readPublishedMetrics(root, 'dialogix'), /arquivo regular privado/);
  await rm(metricsPath);
  await writeFile(join(outside, 'metrics.json'), JSON.stringify(validMetrics), { mode: 0o600 });
  await link(join(outside, 'metrics.json'), metricsPath);
  await assert.rejects(readPublishedMetrics(root, 'dialogix'), /arquivo regular privado/);
});
