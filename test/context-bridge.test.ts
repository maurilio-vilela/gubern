import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parsePublishedProjectContext } from '../src/context-bridge.js';
import { authorizeContextBridgeRead, parseContextBridgeAccess } from '../src/context-bridge-access.js';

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
