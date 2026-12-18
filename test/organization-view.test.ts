import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildOrganizationView, renderOrganizationViewHtml,
  type OrganizationViewInput,
} from '../src/organization-view.js';
import type { AgentState } from '../src/agent-roster.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// C8-38..C8-42 (GUB-020, Camada 8 Bloco 8H): Organization View local e
// somente leitura — projeção organizacional (workspaces → projeto local
// invocado → tarefas/agentes → estado/frescor) derivada só de registros
// locais verificados, com fonte e instante em cada nó, e relatório HTML
// estático autocontido (sem servidor, sem porta, sem script nem recurso
// externo) escapando todo texto. Vazio é "sem observações"; futuro é
// desvio nomeado; texto livre de plano/payload nunca projeta.

function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read'));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const TASK1 = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const TASK3 = 'task_33333333-3333-4333-8333-333333333333';

function record(sequence: number, overrides: Record<string, unknown> = {}): LedgerRecord {
  const event = {
    event_id: '00000000-0000-4000-8000-000000000001',
    event_type: 'task.created',
    occurred_at: '2026-12-18T10:00:00.000Z',
    recorded_at: '2026-12-18T10:00:00.000Z',
    source: 'gubern-cli',
    workspace_id: 'firmvs',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: { nota: 'nunca-projetar' },
    ...overrides,
  };
  return {
    sequence, previous_hash: sequence === 1 ? null : 'a'.repeat(64),
    record_hash: String(sequence).repeat(64).slice(0, 64), event,
  } as unknown as LedgerRecord;
}

function sourcedRecord(sequence: number, observedAt: string, workspaceId?: string): LedgerRecord {
  return record(sequence, {
    ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    source_system: 'firmvs-erp', source_event_id: 'sync-' + sequence,
    recorded_at: '2026-12-18T11:30:00.000Z',
    source_observed_at: observedAt, source_received_at: '2026-12-18T11:59:00.000Z',
    connection_id: 'finance-readonly',
  });
}

function plan(task_id: string, workspace_id: string, status: string, created_at: string, extra: Record<string, unknown> = {}): TaskPlan {
  return {
    task_id, workspace_id, status, dependencies: [], objective: 'objetivo-secreto-nunca-projetar',
    context_refs: [], constraints: [], acceptance_criteria: ['c'], risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 }, created_at,
    ...extra,
  } as unknown as TaskPlan;
}

function agent(agent_id: string, workspace_id: string, status: string, extra: Record<string, unknown> = {}): AgentState {
  return {
    profile: {
      agent_id, sponsor_id: 'dono', domain: 'product_workspace', workspace_id,
      department_id: 'operacoes', reports_to: 'gestor-1', role: 'specialist',
      max_risk_level: 'L2', max_task_cost: 10, currency: 'BRL', max_turns: 5,
      persona: 'persona-secreta-nunca-projetar', ...extra,
    },
    status,
  } as unknown as AgentState;
}

function nominalInput(overrides: Partial<OrganizationViewInput> = {}): OrganizationViewInput {
  return {
    records: [
      record(1),
      record(2, { event_type: 'task.completed', recorded_at: '2026-12-18T11:00:00.000Z' }),
      sourcedRecord(3, '2026-12-18T11:30:00.000Z'),
    ],
    plans: [
      plan(TASK1, 'firmvs', 'completed', '2026-12-18T09:00:00.000Z'),
      plan(TASK2, 'firmvs', 'running', '2026-12-18T09:30:00.000Z', { requested_by: 'agent:gestor-1' }),
      plan(TASK3, 'erp-legacy', 'draft', '2026-12-18T09:45:00.000Z'),
    ],
    agents: [
      agent('gestor-1', 'firmvs', 'active', { role: 'manager', reports_to: null }),
      agent('esp-1', 'firmvs', 'retired'),
      agent('esp-2', 'dialogix', 'active'),
    ],
    workspaces: [
      { id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', enabled: true },
      { id: 'dialogix', display_name: 'Dialogix', kind: 'business_operations', enabled: true },
    ],
    now: NOW,
    staleAfterSeconds: 3600,
    ...overrides,
  };
}

test('C8-39: projeção workspaces → projeto local invocado → tarefas/agentes → frescor, com fonte e instante por nó', () => {
  const view = buildOrganizationView(nominalInput());
  assert.equal(view.id, 'gubern.organization-view.v1');
  assert.equal(view.read_only, true);
  assert.equal(view.evaluated_at, NOW.toISOString());
  assert.equal(view.workspace_id, null);
  assert.equal(view.observation, 'com_observacoes');
  assert.equal(view.project.source, 'invoked-project');
  assert.equal(view.project.as_of, NOW.toISOString());
  assert.equal(view.project.task_total, 3);
  assert.equal(view.project.agent_total, 3);
  assert.equal(view.provenance.ledger_head_hash, '3'.repeat(64));
  // Registry ∪ observados, ordem canônica; observado sem registry é nomeado.
  assert.deepEqual(view.workspaces.map((w) => w.workspace_id), ['dialogix', 'erp-legacy', 'firmvs']);
  const legacy = view.workspaces.find((w) => w.workspace_id === 'erp-legacy');
  assert.equal(legacy?.origin, 'observed');
  assert.equal(legacy?.display_name, 'erp-legacy');
  assert.equal(legacy?.enabled, null);

  const firmvs = view.workspaces.find((w) => w.workspace_id === 'firmvs');
  assert.equal(firmvs?.origin, 'registry');
  assert.equal(firmvs?.display_name, 'FIRMVS ERP');
  assert.equal(firmvs?.source, 'workspace-registry');
  assert.equal(firmvs?.ledger.source, 'event-ledger');
  assert.equal(firmvs?.ledger.total_events, 3);
  assert.equal(firmvs?.ledger.last_recorded_at, '2026-12-18T11:30:00.000Z');
  assert.equal(firmvs?.freshness_by_status.fresh, 1);

  const projeto = firmvs?.projects[0];
  assert.equal(projeto?.source, 'invoked-project');
  assert.equal(projeto?.tasks.source, 'task-plans');
  assert.equal(projeto?.tasks.as_of, NOW.toISOString());
  assert.equal(projeto?.tasks.total, 2);
  assert.equal(projeto?.tasks.by_status.completed, 1);
  assert.equal(projeto?.tasks.by_status.running, 1);
  assert.deepEqual(projeto?.tasks.items.map((i) => i.task_id), [TASK1, TASK2]);
  assert.equal(projeto?.tasks.items[1]?.requested_by, 'agent:gestor-1');
  assert.equal(projeto?.tasks.items[0]?.requested_by, null);
  assert.equal(projeto?.agents.source, 'agent-roster');
  assert.equal(projeto?.agents.total, 2);
  assert.equal(projeto?.agents.active, 1);
  assert.equal(projeto?.agents.retired, 1);
  assert.equal(projeto?.agents.items[0]?.agent_id, 'esp-1');
  assert.equal(projeto?.agents.items[0]?.status, 'retired');
  assert.equal(projeto?.agents.items[0]?.department_id, 'operacoes');
  assert.equal(projeto?.freshness.length, 1);
  assert.equal(projeto?.freshness[0]?.producer_classification, 'producer_unverified');
  assert.equal(projeto?.freshness[0]?.clock_classification, 'clock_unverified');

  // Texto livre (objetivo, persona, payload) nunca vaza para a projeção.
  const serialized = JSON.stringify(view);
  assert.ok(!serialized.includes('objetivo-secreto'));
  assert.ok(!serialized.includes('persona-secreta'));
  assert.ok(!serialized.includes('nunca-projetar'));
});

test('C8-39/35: filtro de workspace projeta só o nó pedido; filtro sem nó é ausência honesta', () => {
  const scoped = buildOrganizationView(nominalInput({ workspaceId: 'firmvs' }));
  assert.equal(scoped.workspace_id, 'firmvs');
  assert.deepEqual(scoped.workspaces.map((w) => w.workspace_id), ['firmvs']);
  assert.equal(scoped.project.task_total, 2);
  assert.equal(scoped.project.agent_total, 2);

  const absent = buildOrganizationView(nominalInput({ workspaceId: 'inexistente' }));
  assert.deepEqual(absent.workspaces, []);
  assert.equal(absent.observation, 'sem_observacoes');
});

test('C8-39/42: vazio é "sem observações" com nós do registry zerados; futuro nomeia o desvio', () => {
  const empty = buildOrganizationView({
    records: [], plans: [], agents: [],
    workspaces: [{ id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', enabled: true }],
    now: NOW, staleAfterSeconds: 3600,
  });
  assert.equal(empty.observation, 'sem_observacoes');
  assert.deepEqual(empty.unscoped_freshness, []);
  assert.equal(empty.workspaces.length, 1);
  assert.equal(empty.workspaces[0]?.projects[0]?.tasks.total, 0);
  assert.equal(empty.workspaces[0]?.projects[0]?.agents.total, 0);
  assert.equal(empty.provenance.ledger_head_hash, null);
  assert.match(renderOrganizationViewHtml(empty), /Sem observações/);

  const future = buildOrganizationView(nominalInput({
    records: [sourcedRecord(1, '2026-12-18T12:02:00.000Z')],
    plans: [], agents: [], workspaces: [],
    clockToleranceSeconds: 30,
  }));
  const entry = future.workspaces[0]?.projects[0]?.freshness[0];
  assert.equal(entry?.status, 'future-dated');
  assert.equal(entry?.clock_classification, 'future-dated');
  assert.equal(entry?.observed_deviation_seconds, 120);
  assert.match(renderOrganizationViewHtml(future), /future-dated/);
});

test('C8-39: determinismo sob permutação e cópias destacadas (mutar a entrada não altera a saída)', () => {
  const input = nominalInput();
  const base = buildOrganizationView(input);
  const permuted = buildOrganizationView(nominalInput({
    records: [...input.records].reverse(),
    plans: [...input.plans].reverse(),
    agents: [...input.agents].reverse(),
    workspaces: [...input.workspaces].reverse(),
  }));
  assert.deepEqual(permuted, base);
  assert.equal(renderOrganizationViewHtml(permuted), renderOrganizationViewHtml(base));
  (input.plans[0] as { status: string }).status = 'failed';
  (input.agents[0] as { status: string }).status = 'retired';
  assert.equal(base.workspaces.find((w) => w.workspace_id === 'firmvs')?.projects[0]?.tasks.by_status.completed, 1);
});

test('C8-40/41: HTML estático autocontido, escapado, com drill-down por âncoras e frescor/fonte visíveis', () => {
  const injected = buildOrganizationView(nominalInput({
    workspaces: [
      { id: 'firmvs', display_name: '<script>alert(1)</script><svg onload=alert(2)>', kind: 'software', enabled: true },
      { id: 'dialogix', display_name: 'Dialogix & "Filhos" <b>', kind: 'business_operations', enabled: true },
    ],
  }));
  const html = renderOrganizationViewHtml(injected);
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<html lang="pt-BR">/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.ok(!html.includes('<script'), 'nenhum script no relatório');
  assert.ok(!html.includes('<svg'), 'nenhuma tag injetada crua');
  assert.ok(html.includes('&lt;svg onload=alert(2)&gt;'), 'tag injetada escapada');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'display_name escapado');
  assert.ok(html.includes('Dialogix &amp; &quot;Filhos&quot; &lt;b&gt;'), 'texto escapado');
  // Autocontido: sem CDN, sem recurso externo, sem porta/servidor.
  assert.ok(!/https?:\/\//.test(html), 'nenhuma URL externa');
  assert.ok(!/<link\b/i.test(html));
  assert.ok(!/<script\b/i.test(html));
  assert.ok(!/\bsrc\s*=/.test(html));
  // Drill-down: índice → workspace → projeto → tarefa/agente, com volta.
  assert.ok(html.includes('href="#ws-firmvs"'));
  assert.ok(html.includes('id="ws-firmvs"'));
  assert.ok(html.includes('href="#ws-firmvs-projeto"'));
  assert.ok(html.includes('id="ws-firmvs-projeto"'));
  assert.ok(html.includes('href="#ws-firmvs"'), 'folhas voltam ao workspace');
  assert.ok(html.includes('href="#topo"'));
  assert.ok(html.includes('id="topo"'));
  assert.ok(html.includes(TASK1), 'tarefa visível como folha');
  assert.ok(html.includes('esp-1'), 'agente visível como folha');
  assert.ok(html.includes('operacoes'), 'departamento visível');
  assert.ok(html.includes('producer_unverified'), 'frescor/produtor visíveis');
  assert.ok(html.includes('clock_unverified'));
  assert.ok(html.includes('event-ledger'), 'fonte visível');
  assert.ok(html.includes(NOW.toISOString()), 'instante visível');
  // Determinístico: mesma projeção, mesmo byte.
  assert.equal(renderOrganizationViewHtml(injected), html);
});

test('C8-42: renderer recusa projeção forjada com erro estável PT (nunca TypeError cru)', () => {
  const view = buildOrganizationView(nominalInput());
  for (const bad of [
    null, [], {}, { ...view, id: 'outro' }, { ...view, workspaces: null },
    { ...view, workspaces: [{ workspace_id: 42 }] },
    { ...view, workspaces: [{ workspace_id: 'firmvs', display_name: 42, projects: [] }] },
    { ...view, evaluated_at: 42 },
  ]) {
    assertStablePt(() => renderOrganizationViewHtml(bad as never));
  }
});
