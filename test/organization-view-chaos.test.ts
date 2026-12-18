import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { buildOrganizationView, type OrganizationViewInput } from '../src/organization-view.js';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import type { AgentState } from '../src/agent-roster.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// C8-42 (GUB-020): caos de segurança da Organization View local — entradas
// forjadas/impossíveis falham fechadas com erro estável PT na superfície
// direta; na CLI, caminho de saída fora do projeto é recusado sem criar
// arquivo, ledger corrompido falha fechado sem HTML, e nenhum caminho
// cria estado além do arquivo HTML explicitamente pedido dentro do projeto.

function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read'));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const TASK1 = 'task_11111111-1111-4111-8111-111111111111';

function record(sequence: number, overrides: Record<string, unknown> = {}): LedgerRecord {
  const event = {
    event_id: '00000000-0000-4000-8000-000000000001',
    event_type: 'task.created',
    occurred_at: '2026-12-18T10:00:00.000Z',
    recorded_at: '2026-12-18T10:00:00.000Z',
    source: 'gubern-cli',
    workspace_id: 'firmvs',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: {},
    ...overrides,
  };
  return {
    sequence, previous_hash: null, record_hash: 'a'.repeat(64), event,
  } as unknown as LedgerRecord;
}

function plan(overrides: Record<string, unknown> = {}): TaskPlan {
  return {
    task_id: TASK1, workspace_id: 'firmvs', status: 'draft', dependencies: [], objective: 'x',
    context_refs: [], constraints: [], acceptance_criteria: ['c'], risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    created_at: '2026-12-18T09:00:00.000Z', ...overrides,
  } as unknown as TaskPlan;
}

function agent(overrides: Record<string, unknown> = {}, profileOverrides: Record<string, unknown> = {}): AgentState {
  return {
    profile: {
      agent_id: 'esp-1', sponsor_id: 'dono', domain: 'product_workspace', workspace_id: 'firmvs',
      department_id: 'operacoes', reports_to: 'gestor-1', role: 'specialist',
      max_risk_level: 'L2', max_task_cost: 10, currency: 'BRL', max_turns: 5, persona: 'p',
      ...profileOverrides,
    },
    status: 'active', ...overrides,
  } as unknown as AgentState;
}

function nominalInput(overrides: Partial<OrganizationViewInput> = {}): OrganizationViewInput {
  return {
    records: [record(1)],
    plans: [plan()],
    agents: [agent()],
    workspaces: [{ id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', enabled: true }],
    now: NOW,
    staleAfterSeconds: 3600,
    ...overrides,
  };
}

test('C8-42: entradas forjadas/impossíveis falham fechadas com erro estável PT, sem coerção', () => {
  const sparseRecords = [record(1)] as unknown[]; sparseRecords.length = 3;
  const sparsePlans = [plan()] as unknown[]; sparsePlans.length = 2;
  const sparseAgents = [agent()] as unknown[]; sparseAgents.length = 2;
  const sparseWorkspaces = [{ id: 'firmvs', display_name: 'F' }] as unknown[]; sparseWorkspaces.length = 2;
  for (const bad of [
    { records: null }, { records: {} }, { records: sparseRecords }, { records: [null] },
    { records: [record(1, { workspace_id: 42 })] },
    { records: [record(1, { workspace_id: 'Firmvs Com Espaço' })] },
    { plans: null }, { plans: sparsePlans }, { plans: [null] },
    { plans: [plan({ task_id: '' })] },
    { plans: [plan({ task_id: 42 })] },
    { plans: [plan({ workspace_id: 'WS inválido' })] },
    { plans: [plan({ status: 'concluida' })] },
    { plans: [plan({ status: ['draft'] })] },
    { plans: [plan({ created_at: 'não-data' })] },
    { plans: [plan({ risk_level: 'L9' })] },
    { plans: [plan({ requested_by: 42 })] },
    { agents: null }, { agents: sparseAgents }, { agents: [null] },
    { agents: [agent({ status: 'aposentado' })] },
    { agents: [agent({ status: undefined })] },
    { agents: [agent({}, { role: 'admin' })] },
    { agents: [agent({}, { agent_id: 'Agente Com Espaço' })] },
    { agents: [agent({}, { workspace_id: 42 })] },
    { agents: [agent({}, { department_id: '' })] },
    { agents: [agent({}, { reports_to: 42 })] },
    { agents: [agent(), agent()] },
    { workspaces: null }, { workspaces: sparseWorkspaces }, { workspaces: [null] },
    { workspaces: [{ id: 'Firmvs', display_name: 'F' }] },
    { workspaces: [{ id: 'firmvs', display_name: 42 }] },
    { workspaces: [{ id: 'firmvs', display_name: '' }] },
    { workspaces: [{ id: 'firmvs', display_name: 'F', kind: 'outro' }] },
    { workspaces: [{ id: 'firmvs', display_name: 'F', enabled: 'sim' }] },
    { workspaces: [{ id: 'firmvs', display_name: 'F' }, { id: 'firmvs', display_name: 'G' }] },
    { workspaceId: '' }, { workspaceId: 'Firmvs' }, { workspaceId: 42 }, { workspaceId: null },
    { now: new Date('invalid') }, { now: '2026-12-18' }, { now: null },
    { staleAfterSeconds: 0 }, { staleAfterSeconds: 31_536_001 },
    { staleAfterSeconds: 1.5 }, { staleAfterSeconds: '3600' },
    { clockToleranceSeconds: -1 }, { clockToleranceSeconds: '30' },
  ]) {
    assertStablePt(() => buildOrganizationView(nominalInput(bad as Partial<OrganizationViewInput>)));
  }
  for (const badInput of [null, [], 'texto', 42]) {
    assertStablePt(() => buildOrganizationView(badInput as never));
  }
});

// --- CLI (C8-33 espelhado na C8-40; aqui C8-40/C8-42 ponta a ponta) ---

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
  const root = await mkdtemp(join(tmpdir(), 'gubern-org-view-chaos-'));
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

test('C8-40/42: HTML só com --output-file dentro do projeto; fora/recusa não cria arquivo nem estado', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.root);

  // JSON e texto: somente leitura, árvore intacta.
  const json = capture(fixture);
  assert.equal(await runCli(['org-view', '--stale-after', '3600', '--output', 'json'], json.io), 0, json.output().stderr);
  const parsed = JSON.parse(json.output().stdout) as Record<string, any>;
  assert.equal(parsed.id, 'gubern.organization-view.v1');
  assert.equal(parsed.observation, 'sem_observacoes');
  assert.equal(await runCli(['org-view', '--stale-after', '3600'], capture(fixture).io), 0);
  assert.deepEqual(await snapshotTree(fixture.root), before);

  // Combinações inválidas recusam fechado, sem stdout e sem arquivo.
  for (const bad of [
    ['org-view', '--stale-after', '3600', '--output', 'html'],
    ['org-view', '--stale-after', '3600', '--output-file', 'relatorio.html'],
    ['org-view', '--stale-after', '3600', '--output', 'json', '--output-file', 'relatorio.html'],
    ['org-view', '--stale-after', '3600', '--output', 'yaml'],
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', '../fora.html'],
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', '/tmp/fora-org-view.html'],
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', 'nao-existe/relatorio.html'],
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', '.'],
    ['org-view'],
  ]) {
    const refused = capture(fixture);
    assert.equal(await runCli(bad, refused.io), 1, bad.join(' '));
    assert.equal(refused.output().stdout, '');
  }
  assert.deepEqual(await snapshotTree(fixture.root), before);

  // Válido: grava só o arquivo pedido, autocontido, sem criar estado.
  const ok = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', 'relatorio.html'], ok.io,
  ), 0, ok.output().stderr);
  const html = await readFile(join(fixture.root, 'relatorio.html'), 'utf8');
  assert.match(html, /Sem observações/);
  assert.ok(!/<script\b/i.test(html));
  assert.ok(!/https?:\/\//.test(html));
  const after = await snapshotTree(fixture.root);
  assert.deepEqual([...after.keys()].filter((key) => !before.has(key)), ['relatorio.html']);
});

test('C8-42: ledger corrompido falha fechado sem stdout e sem gravar o HTML', async (t) => {
  const fixture = await seed(t);
  const stateDir = join(fixture.root, '.gubern');
  await mkdir(stateDir, { mode: 0o700 });
  const eventsDir = join(stateDir, 'events');
  await mkdir(eventsDir, { mode: 0o700 });
  await writeFile(join(eventsDir, 'ledger.ndjson'), '{"sequence":1,"quebrado"\n', { mode: 0o600 });
  const before = await snapshotTree(fixture.root);
  const run = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', 'relatorio.html'], run.io,
  ), 1);
  assert.equal(run.output().stdout, '');
  assert.match(run.output().stderr, /^Erro: /);
  assert.ok(!run.output().stderr.includes(fixture.root));
  assert.deepEqual(await snapshotTree(fixture.root), before);

  // Evento válido futuro projeta desvio nomeado no JSON.
  await rm(eventsDir, { recursive: true, force: true });
  await mkdir(stateDir, { mode: 0o700, recursive: true });
  const future = new Date(Date.now() + 3_600_000).toISOString();
  await appendLedgerEvent(stateDir, {
    event_type: 'source.snapshot', workspace_id: 'firmvs',
    source_system: 'firmvs-erp', source_event_id: 'sync-future',
    source_observed_at: future, connection_id: 'finance-readonly',
  });
  const scoped = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--clock-tolerance-seconds', '30', '--output', 'json'], scoped.io,
  ), 0, scoped.output().stderr);
  const parsed = JSON.parse(scoped.output().stdout) as Record<string, any>;
  const entry = parsed.workspaces[0].projects[0].freshness[0];
  assert.equal(entry.status, 'future-dated');
  assert.ok(entry.observed_deviation_seconds > 3000);
});
