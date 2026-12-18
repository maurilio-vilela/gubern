import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

// C8-33/C8-36 (GUB-023): `gubern briefing` ponta a ponta sem criar estado.
// Projeto fresco sem `.gubern/` projeta "sem observações"; ledger corrompido
// falha fechado sem stdout nem números inventados; fonte futura nomeia o
// desvio sob tolerância explícita; escrita é provada ausente em todos os
// caminhos (árvore do projeto byte-idêntica).

const CONFIG = [
  'version: 1',
  'workspace_registry: config/workspaces.yaml',
  'state_dir: .gubern',
  'default_workspace: null',
  '',
].join('\n');

const REGISTRY = [
  'version: 1',
  'platform: gubern',
  'workspaces:',
  '  - id: firmvs',
  '    display_name: FIRMVS ERP',
  '    kind: software',
  '    root_path_env: GUBERN_WORKSPACE_FIRMVS',
  '    default_branch: main',
  '    context_sources: [AGENTS.md]',
  '    policy: firmvs-engineering',
  '    authority_domain: product_workspace',
  '    enabled: true',
  '',
].join('\n');

interface Fixture { root: string; env: Record<string, string> }

async function seed(t: test.TestContext): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-briefing-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'firmvs', 'AGENTS.md'), '# FIRMVS\n');
  await writeFile(join(root, 'gubern.yaml'), CONFIG, { mode: 0o644 });
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY, { mode: 0o644 });
  return { root, env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') } };
}

function capture(fixture: Fixture) {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      cwd: fixture.root, env: fixture.env,
      stdout: (value: string) => { stdout += value; },
      stderr: (value: string) => { stderr += value; },
    },
    output: () => ({ stdout, stderr }),
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      const rel = relative(directory, path);
      const info = await lstat(path);
      if (info.isDirectory()) { files.set(rel, 'dir'); await visit(path); }
      else if (info.isFile()) files.set(rel, await readFile(path, 'utf8'));
      else files.set(rel, 'other');
    }
  };
  await visit(directory);
  return files;
}

test('C8-33/36: projeto fresco projeta sem observações, nos dois formatos, sem criar estado', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.root);
  const json = capture(fixture);
  assert.equal(await runCli(['briefing', '--stale-after', '3600', '--output', 'json'], json.io), 0, json.output().stderr);
  const parsed = JSON.parse(json.output().stdout) as Record<string, any>;
  assert.equal(parsed.id, 'gubern.executive-briefing.v1');
  assert.equal(parsed.read_only, true);
  assert.equal(parsed.observation, 'sem_observacoes');
  assert.equal(parsed.tasks.total, 0);
  assert.equal(parsed.ledger.total_events, 0);
  assert.equal(parsed.provenance.ledger_head_hash, null);
  assert.deepEqual(parsed.freshness, []);

  const text = capture(fixture);
  assert.equal(await runCli(['briefing', '--stale-after', '3600'], text.io), 0, text.output().stderr);
  assert.match(text.output().stdout, /Sem observações/);
  assert.match(text.output().stdout, /somente leitura/);
  assert.deepEqual(await snapshotTree(fixture.root), before);
});

test('C8-36: ledger corrompido falha fechado sem stdout, sem caminho absoluto e sem escrever', async (t) => {
  const fixture = await seed(t);
  const stateDir = join(fixture.root, '.gubern');
  await mkdir(stateDir, { mode: 0o700 });
  const eventsDir = join(stateDir, 'events');
  await mkdir(eventsDir, { mode: 0o700 });
  await writeFile(join(eventsDir, 'ledger.ndjson'), '{"sequence":1,"quebrado"\n', { mode: 0o600 });
  const before = await snapshotTree(fixture.root);
  const run = capture(fixture);
  assert.equal(await runCli(['briefing', '--stale-after', '3600', '--output', 'json'], run.io), 1);
  assert.equal(run.output().stdout, '');
  assert.match(run.output().stderr, /^Erro: /);
  assert.ok(!run.output().stderr.includes(fixture.root));
  assert.ok(!/TypeError|SyntaxError|Cannot read|ENOENT|EACCES/.test(run.output().stderr));
  assert.deepEqual(await snapshotTree(fixture.root), before);
});

test('C8-36: fonte futura nomeia desvio e alerta executivo; filtros inválidos recusam antes de projetar', async (t) => {
  const fixture = await seed(t);
  const stateDir = join(fixture.root, '.gubern');
  await mkdir(stateDir, { mode: 0o700 });
  const future = new Date(Date.now() + 3_600_000).toISOString();
  await appendLedgerEvent(stateDir, {
    event_type: 'source.snapshot', workspace_id: 'firmvs',
    source_system: 'firmvs-erp', source_event_id: 'sync-future',
    source_observed_at: future, connection_id: 'finance-readonly',
  });
  const run = capture(fixture);
  const args = ['briefing', '--stale-after', '3600', '--clock-tolerance-seconds', '30', '--output', 'json'];
  assert.equal(await runCli(args, run.io), 0, run.output().stderr);
  const parsed = JSON.parse(run.output().stdout) as Record<string, any>;
  assert.equal(parsed.observation, 'com_observacoes');
  assert.equal(parsed.freshness.length, 1);
  assert.equal(parsed.freshness[0].status, 'future-dated');
  assert.equal(parsed.freshness[0].clock_classification, 'future-dated');
  assert.ok(parsed.freshness[0].observed_deviation_seconds > 3000);
  assert.ok(parsed.executive_alerts.alerts.some((a: any) => a.code === 'source_future_dated'));

  for (const bad of [
    ['briefing', '--stale-after', '3600', '--workspace', 'Firmvs'],
    ['briefing', '--stale-after', '3600', '--since', 'não-data'],
    ['briefing', '--stale-after', '3600', '--since', '2026-12-18T12:00:00.000Z', '--until', '2026-12-18T11:00:00.000Z'],
    ['briefing', '--stale-after', '3600', '--clock-tolerance-seconds', '-1'],
    ['briefing', '--stale-after', '3600', '--output', 'yaml'],
    ['briefing'],
  ]) {
    const refused = capture(fixture);
    assert.equal(await runCli(bad, refused.io), 1, bad.join(' '));
    assert.equal(refused.output().stdout, '');
  }
});
