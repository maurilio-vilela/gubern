import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, chmod, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConnectorRegistry, parseConnectorRegistry } from '../src/connector-registry.js';

function connector(overrides: Record<string, unknown> = {}) {
  return {
    id: 'firmvs-projects', workspace_id: 'firmvs', system_id: 'firmvs', display_name: 'FIRMVS project metadata',
    interface: 'mcp', authority_domain: 'product_workspace', data_classification: 'internal', risk_level: 'L1',
    declared_read_actions: ['projects.list', 'project.summary.read'], declared_write_actions: ['project.work_request.create'],
    requires_human_approval: true, status: 'proposed', ...overrides,
  };
}

test('connector catalog parses scoped descriptive definitions without granting access', () => {
  const result = parseConnectorRegistry({ version: 1, connectors: [connector()] });
  assert.equal(result[0]?.workspace_id, 'firmvs');
  assert.deepEqual(result[0]?.declared_write_actions, ['project.work_request.create']);
  assert.equal(result[0]?.status, 'proposed');
});

test('connector catalog rejects duplicates, read/write overlap, invalid authority and undeclared fields', () => {
  assert.throws(() => parseConnectorRegistry({ version: 1, connectors: [connector(), connector()] }), /duplicado/);
  assert.throws(() => parseConnectorRegistry({ version: 1, connectors: [connector({
    declared_write_actions: ['projects.list'],
  })] }), /classificação inválida/);
  assert.throws(() => parseConnectorRegistry({ version: 1, connectors: [connector({
    authority_domain: 'master',
  })] }), /classificação inválida/);
  assert.throws(() => parseConnectorRegistry({ version: 1, connectors: [connector({ token: 'secret-value' })] }), /campos ausentes ou não reconhecidos/);
  assert.throws(() => parseConnectorRegistry({ version: 2, connectors: [] }), /version: 1/);
});

test('connector catalog requires a private regular local file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-connectors-registry-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'connectors.yaml');
  await writeFile(path, 'version: 1\nconnectors: []\n', { mode: 0o600 });
  assert.deepEqual(await loadConnectorRegistry(root), []);
  await chmod(path, 0o644);
  await assert.rejects(loadConnectorRegistry(root), /permissões 0600/);
});
