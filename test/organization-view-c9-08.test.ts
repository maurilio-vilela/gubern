import assert from 'node:assert/strict';
import { test } from 'node:test';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildOrganizationView, renderOrganizationViewHtml,
  type OrganizationViewInput, type OrganizationViewReport,
} from '../src/organization-view.js';
import { runCli } from '../src/cli.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// C9-08 (GUB-020, ADR-0056): revisão adversarial da Organization View —
// o builder só projeta registros verificáveis (sequência/hash/tipo e
// instantes inequívocos conferidos na entrada, como na C9-07), o
// renderer recusa projeção forjada semanticamente impossível (desvio
// não inteiro, produtor vazio, rótulos fora do vocabulário, timestamp
// ambíguo rotulado como instante, workspace duplicado) escapando todo
// texto, e o caminho de saída recusa destino hardlinkado para fora do
// projeto. Escape de HTML e ausência de recurso externo são pinados.

const NOW = new Date('2026-12-18T12:00:00.000Z');
const INVALID_INPUT = 'Entrada da Organization View inválida.';
const INVALID_PLANS = 'Planos de tarefas inválidos para a Organization View.';
const INVALID_VIEW = 'Projeção da Organization View inválida.';

function assertThrowsMessage(fn: () => unknown, message: string): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && error.message === message);
}

function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read'));
}

function record(sequence: unknown, eventOverrides: Record<string, unknown> = {}, recordOverrides: Record<string, unknown> = {}): LedgerRecord {
  const event = {
    event_id: '00000000-0000-4000-8000-000000000001',
    event_type: 'task.created',
    occurred_at: '2026-12-18T10:00:00.000Z',
    recorded_at: '2026-12-18T10:00:00.000Z',
    source: 'gubern-cli',
    workspace_id: 'firmvs',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: { nota: 'nunca-projetar' },
    ...eventOverrides,
  };
  return {
    sequence, previous_hash: null, record_hash: 'a'.repeat(64), event, ...recordOverrides,
  } as unknown as LedgerRecord;
}

function sourced(eventOverrides: Record<string, unknown> = {}): LedgerRecord {
  return record(1, {
    source_system: 'firmvs-erp', source_event_id: 'sync-1',
    source_observed_at: '2026-12-18T11:00:00.000Z',
    source_received_at: '2026-12-18T11:59:00.000Z',
    connection_id: 'finance-readonly',
    ...eventOverrides,
  });
}

function input(overrides: Partial<OrganizationViewInput> = {}): OrganizationViewInput {
  return {
    records: [record(1)], plans: [], agents: [], workspaces: [],
    now: NOW, staleAfterSeconds: 3600, ...overrides,
  };
}

function plan(createdAt: unknown, extra: Record<string, unknown> = {}): TaskPlan {
  return {
    task_id: 'task_11111111-1111-4111-8111-111111111111', workspace_id: 'firmvs', status: 'draft',
    dependencies: [], objective: 'objetivo-secreto', context_refs: [], constraints: [],
    acceptance_criteria: ['c'], risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    created_at: createdAt, ...extra,
  } as unknown as TaskPlan;
}

test('C9-08: registro forjado ou com instante ambíguo falha fechado na entrada do builder', () => {
  for (const bad of [
    record(1, { event_type: undefined, occurred_at: undefined, recorded_at: undefined, source: undefined, actor: undefined, payload: undefined, event_id: undefined }),
    record(0), record(-1), record(1.5), record('1'), record(undefined),
    record(1, {}, { record_hash: 'lixo' }),
    record(1, {}, { record_hash: undefined }),
    record(1, {}, { record_hash: 'a'.repeat(63) }),
    record(1, { event_type: 'BAD TYPE' }),
    record(1, { event_type: undefined }),
    record(1, { event_type: 42 }),
    record(1, { recorded_at: 'banana' }),
    record(1, { recorded_at: '2026-12-18T10:00:00' }),
    record(1, { recorded_at: 'December 18, 2026' }),
    record(1, { recorded_at: '2026-02-30T10:00:00.000Z' }),
    record(1, { recorded_at: undefined }),
    record(1, { recorded_at: 42 }),
    record(1, { workspace_id: null }),
    record(1, { workspace_id: 42 }),
    record(1, { workspace_id: 'Firmvs Com Espaço' }),
    sourced({ producer_id: 'BAD ID' }),
    sourced({ producer_id: '' }),
    sourced({ producer_id: 42 }),
    sourced({ source_observed_at: '2026-12-18T11:00:00' }),
    sourced({ source_observed_at: 'December 18, 2026' }),
    sourced({ source_observed_at: '2026-02-30T11:00:00.000Z' }),
    sourced({ source_received_at: '2026-12-18T11:59:00' }),
    sourced({ source_received_at: '2026-13-01T11:59:00.000Z' }),
  ]) {
    assertThrowsMessage(() => buildOrganizationView(input({ records: [bad] })), INVALID_INPUT);
  }
  // Pin: proveniência parcial segue recusada (resumo de frescor), erro estável.
  assertStablePt(() => buildOrganizationView(input({ records: [sourced({ source_received_at: undefined })] })));
  // Pins verdes: registro íntegro, com produtor declarado e desvio passado, projeta.
  const view = buildOrganizationView(input({ records: [sourced({ producer_id: 'prod-a' })] }));
  const entry = view.workspaces[0]?.projects[0]?.freshness[0];
  assert.equal(entry?.producer_classification, 'producer_declared');
  assert.equal(entry?.observed_deviation_seconds, -3600);
  assert.equal(view.provenance.ledger_head_hash, 'a'.repeat(64));
});

test('C9-08: created_at ambíguo de plano recusado; offset explícito e date-only aceitos', () => {
  for (const created of [
    '2026-12-18T09:00:00', 'December 18, 2026', '2026-02-30T09:00:00.000Z', 'banana', 42, undefined,
  ]) {
    assertThrowsMessage(
      () => buildOrganizationView(input({ plans: [plan(created)] })), INVALID_PLANS,
    );
  }
  for (const created of ['2026-12-18T09:00:00+03:00', '2026-12-18', '2026-12-18T09:00:00.000Z']) {
    const view = buildOrganizationView(input({ plans: [plan(created)] }));
    assert.equal(view.workspaces[0]?.projects[0]?.tasks.items[0]?.created_at, created);
  }
});

test('C9-08: renderer recusa frescor forjado semanticamente impossível', () => {
  const base = buildOrganizationView(input({ records: [sourced({ producer_id: 'prod-a' })] }));
  const entry = () => structuredClone(base.workspaces[0]!.projects[0]!.freshness[0]!);
  const forgedEntry = (mutate: (item: Record<string, unknown>) => void): OrganizationViewReport => {
    const view = structuredClone(base) as unknown as Record<string, unknown>;
    const workspaces = view.workspaces as Record<string, unknown>[];
    const projects = workspaces[0]!.projects as Record<string, unknown>[];
    const item = entry() as unknown as Record<string, unknown>;
    mutate(item);
    projects[0]!.freshness = [item];
    return view as unknown as OrganizationViewReport;
  };
  for (const mutate of [
    (i: Record<string, unknown>) => { i.observed_deviation_seconds = Number.NaN; },
    (i: Record<string, unknown>) => { i.observed_deviation_seconds = Number.POSITIVE_INFINITY; },
    (i: Record<string, unknown>) => { i.observed_deviation_seconds = 1.5; },
    (i: Record<string, unknown>) => { i.observed_deviation_seconds = '3600'; },
    (i: Record<string, unknown>) => { i.producer_id = ''; },
    (i: Record<string, unknown>) => { i.producer_id = 'BAD ID'; },
    (i: Record<string, unknown>) => { i.status = 'qualquer'; },
    (i: Record<string, unknown>) => { i.clock_classification = 'qualquer'; },
    (i: Record<string, unknown>) => { i.producer_classification = 'producer_revoked'; },
    (i: Record<string, unknown>) => { i.observed_at = 'banana'; },
    (i: Record<string, unknown>) => { i.observed_at = '2026-12-18T11:00:00'; },
    (i: Record<string, unknown>) => { i.evaluated_at = 'December 18, 2026'; },
  ]) {
    assertThrowsMessage(() => renderOrganizationViewHtml(forgedEntry(mutate)), INVALID_VIEW);
  }
  // Pin verde: desvio negativo inteiro (observado no passado) é legítimo e renderiza.
  assert.match(renderOrganizationViewHtml(base), /desvio -3600s/);
});

test('C9-08: renderer recusa timestamp ambíguo rotulado como instante e workspace duplicado', () => {
  const base = buildOrganizationView(input({
    records: [sourced({})],
    plans: [plan('2026-12-18T09:00:00.000Z')],
  }));
  const forged = (mutate: (view: Record<string, unknown>) => void): OrganizationViewReport => {
    const view = structuredClone(base) as unknown as Record<string, unknown>;
    mutate(view);
    return view as unknown as OrganizationViewReport;
  };
  const node = (view: Record<string, unknown>) => (view.workspaces as Record<string, unknown>[])[0]!;
  const project = (view: Record<string, unknown>) => (node(view).projects as Record<string, unknown>[])[0]!;
  for (const mutate of [
    (v: Record<string, unknown>) => { v.evaluated_at = 'banana'; },
    (v: Record<string, unknown>) => { v.evaluated_at = '2026-12-18T12:00:00'; },
    (v: Record<string, unknown>) => { node(v).as_of = 'December 18, 2026'; },
    (v: Record<string, unknown>) => { (project(v).tasks as Record<string, unknown>).as_of = '2026-02-30T12:00:00.000Z'; },
    (v: Record<string, unknown>) => { (project(v).agents as Record<string, unknown>).as_of = 42; },
    (v: Record<string, unknown>) => { (node(v).ledger as Record<string, unknown>).last_recorded_at = 'banana'; },
    (v: Record<string, unknown>) => {
      ((project(v).tasks as Record<string, unknown>).items as Record<string, unknown>[])[0]!.created_at = '2026-12-18T09:00:00';
    },
    (v: Record<string, unknown>) => {
      v.workspaces = [node(v), structuredClone(node(v))];
    },
  ]) {
    assertThrowsMessage(() => renderOrganizationViewHtml(forged(mutate)), INVALID_VIEW);
  }
});

test('C9-08: todo texto interpolado é escapado e nenhum recurso externo aparece', () => {
  const payload = '<script>alert(1)</script>"\'<svg onload=alert(2)>';
  const view = buildOrganizationView(input({
    records: [sourced({ source_system: payload, connection_id: payload, producer_id: 'prod-a' })],
    plans: [plan('2026-12-18T09:00:00.000Z', { task_id: payload, requested_by: payload })],
    workspaces: [{ id: 'firmvs', display_name: payload, kind: 'software', enabled: true }],
  }));
  const html = renderOrganizationViewHtml(view);
  assert.ok(!html.includes(payload), 'payload cru ausente');
  assert.ok(!html.includes('<script>alert'), 'nenhuma tag injetada crua');
  assert.ok(!html.includes('<svg onload'), 'nenhum svg injetado cru');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'payload escapado visível como texto');
  assert.ok(!/<script\b/i.test(html));
  assert.ok(!/<link\b/i.test(html));
  assert.ok(!/\bsrc\s*=/i.test(html));
  assert.ok(!/https?:\/\//.test(html), 'nenhuma URL externa');
  assert.ok(!html.includes('objetivo-secreto'), 'texto livre de plano não projeta');
});

// --- CLI: caminho de saída (ADR-0056 §5) ---

const CONFIG = ['version: 1', 'workspace_registry: config/workspaces.yaml', 'state_dir: .gubern', 'default_workspace: null', ''].join('\n');
const REGISTRY = [
  'version: 1', 'platform: gubern', 'workspaces:',
  '  - id: firmvs', '    display_name: FIRMVS ERP', '    kind: software',
  '    root_path_env: GUBERN_WORKSPACE_FIRMVS', '    default_branch: main',
  '    context_sources: [AGENTS.md]', '    policy: firmvs-engineering',
  '    authority_domain: product_workspace', '    enabled: true', '',
].join('\n');

async function seed(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-org-view-c908-'));
  const outside = await mkdtemp(join(tmpdir(), 'gubern-org-view-c908-out-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'firmvs', 'AGENTS.md'), '# FIRMVS\n');
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY);
  return { root, outside, env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') } };
}

function capture(fixture: { root: string; env: Record<string, string> }) {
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

test('C9-08: destino hardlinkado para fora do projeto é recusado sem truncar o arquivo externo', async (t) => {
  const fixture = await seed(t);
  await writeFile(join(fixture.outside, 'alvo.html'), 'ORIGINAL-FORA');
  await link(join(fixture.outside, 'alvo.html'), join(fixture.root, 'relatorio.html'));
  const run = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', 'relatorio.html'], run.io,
  ), 1);
  assert.equal(run.output().stdout, '');
  assert.equal(await readFile(join(fixture.outside, 'alvo.html'), 'utf8'), 'ORIGINAL-FORA');

  // Pin: symlink de destino segue recusado (nunca escreve através dele).
  await writeFile(join(fixture.outside, 'alvo2.html'), 'ORIGINAL-2');
  await symlink(join(fixture.outside, 'alvo2.html'), join(fixture.root, 'link.html'));
  const run2 = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', 'link.html'], run2.io,
  ), 1);
  assert.equal(await readFile(join(fixture.outside, 'alvo2.html'), 'utf8'), 'ORIGINAL-2');
});

test('C9-08: nome de arquivo "..foo.html" dentro do projeto é aceito; traversal segue recusado', async (t) => {
  const fixture = await seed(t);
  const ok = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', '..foo.html'], ok.io,
  ), 0, ok.output().stderr);
  assert.match(await readFile(join(fixture.root, '..foo.html'), 'utf8'), /Organization View/);

  const refused = capture(fixture);
  assert.equal(await runCli(
    ['org-view', '--stale-after', '3600', '--output', 'html', '--output-file', '../fora.html'], refused.io,
  ), 1);
  assert.equal(refused.output().stdout, '');
});
