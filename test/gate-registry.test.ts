import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, chmod, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterQualityGates, listGateCheckRecords, loadQualityGates, parseQualityGates, saveGateCheckRecord, type GateCheckRecord } from '../src/gate-registry.js';

test('quality gate parser accepts workspace-scoped static profiles and rejects malformed entries', () => {
  assert.deepEqual(parseQualityGates({ version: 1, gates: [
    { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true },
  ] }), [{ id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true }]);
  assert.throws(() => parseQualityGates({ version: 1, gates: [
    { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true, command: 'npm test' },
  ] }), /campos ausentes ou não reconhecidos/);
  assert.throws(() => parseQualityGates({ version: 1, gates: [
    { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true },
    { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: false },
  ] }), /duplicado/);
  assert.throws(() => parseQualityGates({ version: 2, gates: [] }), /version: 1/);
});

test('quality gate list filter is a pure workspace projection and fails closed on invalid workspace', () => {
  const gates = [
    { id: 'types', workspace_id: 'firmvs', profile_id: 'typecheck', required: true },
    { id: 'unit-tests', workspace_id: 'firmvs', profile_id: 'node-tests', required: true },
    { id: 'types', workspace_id: 'dialogix', profile_id: 'typecheck', required: false },
  ];
  assert.deepEqual(filterQualityGates(gates), gates);
  assert.deepEqual(filterQualityGates(gates, {}), gates);
  assert.deepEqual(filterQualityGates(gates, { workspace_id: 'firmvs' }), gates.slice(0, 2));
  assert.deepEqual(filterQualityGates(gates, { workspace_id: 'dialogix' }), gates.slice(2));
  assert.deepEqual(filterQualityGates(gates, { workspace_id: 'mundo' }), []);
  assert.deepEqual(filterQualityGates([], { workspace_id: 'firmvs' }), []);
  assert.throws(() => filterQualityGates(gates, { workspace_id: 'Firmvs' }), /Filtro de workspace inválido para gate list/);
  assert.throws(() => filterQualityGates(gates, { workspace_id: '' }), /Filtro de workspace inválido para gate list/);
  assert.throws(() => filterQualityGates(gates, { workspace_id: '-firmvs' }), /Filtro de workspace inválido para gate list/);
});

test('loadQualityGates returns empty without state when the state directory is missing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gates-missing-state-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  assert.deepEqual(await loadQualityGates(join(root, '.gubern')), []);
  await assert.rejects(stat(join(root, '.gubern')));
});

test('quality gate registry requires private regular files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gates-registry-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const path = join(root, 'gates.yaml');
  await writeFile(path, 'version: 1\ngates:\n  - id: types\n    workspace_id: firmvs\n    profile_id: typecheck\n    required: true\n', { mode: 0o600 });
  assert.equal((await loadQualityGates(root))[0]?.profile_id, 'typecheck');
  await chmod(path, 0o644);
  await assert.rejects(loadQualityGates(root), /permissões 0600/);
});

test('gate check evidence is atomically written with private permissions and bounded metadata only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gates-evidence-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const record: GateCheckRecord = {
    schema_version: 1,
    check_id: 'check-123',
    task_id: 'task_123',
    workspace_id: 'firmvs',
    status: 'running',
    started_at: '2026-12-12T00:00:00.000Z',
    gates: [{
      gate_id: 'types', profile_id: 'typecheck', required: true, status: 'completed',
      command_sha256: 'a'.repeat(64), duration_ms: 10, exit_code: 0, signal: null,
      stdout_bytes: 12, stderr_bytes: 0,
    }],
  };
  const path = await saveGateCheckRecord(state, record);
  const contents = await readFile(path, 'utf8');
  assert.deepEqual(JSON.parse(contents), record);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal(contents.includes('stdout'), true);
  assert.equal(contents.includes('text_delta'), false);
  assert.deepEqual(await listGateCheckRecords(state), [record]);
});
