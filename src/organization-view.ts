import {
  summarizeEventRecords, summarizeSourceFreshness,
  type LedgerRecord, type SourceFreshnessEntry,
} from './event-ledger.js';
import type { AgentState } from './agent-roster.js';
import { parseUnambiguousInstantMs, validateClockToleranceSeconds } from './producer-clock.js';
import { TASK_ENVELOPE_STATUSES, TASK_ENVELOPE_RISK_LEVELS, type TaskPlan, type TaskStatus } from './task-scheduler.js';

// GUB-020 recorte local somente leitura (ADR-0056, C8-38..C8-42): projeção
// organizacional pura sobre registros locais já verificados — nenhum
// arquivo é lido ou escrito aqui (a CLI grava o HTML pedido pelo usuário),
// nenhum servidor ou porta existe, e nenhum texto livre de plano/payload
// é projetado. Hierarquia local honesta: workspaces (registry ∪
// observados) → projeto local invocado (o único que uma invocação enxerga)
// → tarefas/agentes → estado/frescor. Cada nó nomeia `source` e `as_of`;
// vazio é `sem_observacoes`, nunca saúde presumida; relógio futuro é
// desvio nomeado (ADR-0053). Entrada estruturalmente impossível falha
// fechada com erro estável PT — nunca TypeError cru nem coerção silenciosa.

export interface OrganizationWorkspaceRef {
  readonly id: string;
  readonly display_name: string;
  readonly kind?: string;
  readonly enabled?: boolean;
}

export interface OrganizationViewInput {
  readonly records: readonly LedgerRecord[];
  readonly plans: readonly TaskPlan[];
  readonly agents: readonly AgentState[];
  readonly workspaces: readonly OrganizationWorkspaceRef[];
  readonly now: Date;
  readonly staleAfterSeconds: number;
  readonly clockToleranceSeconds?: number;
  readonly workspaceId?: string;
}

export interface OrganizationTaskItem {
  readonly task_id: string;
  readonly status: TaskStatus;
  readonly created_at: string;
  readonly risk_level: string;
  readonly requested_by: string | null;
}

export interface OrganizationAgentItem {
  readonly agent_id: string;
  readonly role: string;
  readonly status: 'active' | 'retired';
  readonly department_id: string;
  readonly reports_to: string | null;
}

export interface OrganizationWorkspaceNode {
  readonly workspace_id: string;
  readonly display_name: string;
  readonly kind: string | null;
  readonly enabled: boolean | null;
  readonly origin: 'registry' | 'observed';
  readonly source: 'workspace-registry' | 'observed-records';
  readonly as_of: string;
  readonly ledger: {
    readonly source: 'event-ledger';
    readonly as_of: string;
    readonly total_events: number;
    readonly last_recorded_at: string | null;
  };
  readonly freshness_by_status: {
    readonly fresh: number;
    readonly stale: number;
    readonly 'future-dated': number;
  };
  readonly projects: readonly {
    readonly id: 'local-invoked';
    readonly label: 'Projeto local invocado';
    readonly source: 'invoked-project';
    readonly as_of: string;
    readonly tasks: {
      readonly source: 'task-plans';
      readonly as_of: string;
      readonly total: number;
      readonly by_status: Readonly<Record<TaskStatus, number>>;
      readonly items: readonly OrganizationTaskItem[];
    };
    readonly agents: {
      readonly source: 'agent-roster';
      readonly as_of: string;
      readonly total: number;
      readonly active: number;
      readonly retired: number;
      readonly items: readonly OrganizationAgentItem[];
    };
    readonly freshness: readonly SourceFreshnessEntry[];
  }[];
}

export interface OrganizationViewReport {
  readonly id: 'gubern.organization-view.v1';
  readonly read_only: true;
  readonly evaluated_at: string;
  readonly workspace_id: string | null;
  readonly stale_after_seconds: number;
  readonly clock_tolerance_seconds: number | null;
  readonly observation: 'com_observacoes' | 'sem_observacoes';
  readonly provenance: {
    readonly ledger_events_checked: number;
    readonly ledger_head_hash: string | null;
    readonly task_plans_checked: number;
    readonly agents_checked: number;
    readonly sources_checked: number;
    readonly workspaces_checked: number;
  };
  readonly project: {
    readonly id: 'local-invoked';
    readonly label: 'Projeto local invocado';
    readonly source: 'invoked-project';
    readonly as_of: string;
    readonly task_total: number;
    readonly agent_total: number;
    readonly ledger_total_events: number;
  };
  readonly workspaces: readonly OrganizationWorkspaceNode[];
  readonly unscoped_freshness: readonly SourceFreshnessEntry[];
}

const WORKSPACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STATUSES = new Set<string>(TASK_ENVELOPE_STATUSES);
const RISK_LEVELS = new Set<string>(TASK_ENVELOPE_RISK_LEVELS);
const AGENT_ROLES = new Set<string>(['ceo', 'manager', 'specialist']);
const WORKSPACE_KINDS = new Set<string>(['software', 'business_operations']);

const INVALID_INPUT = 'Entrada da Organization View inválida.';
const INVALID_PLANS = 'Planos de tarefas inválidos para a Organization View.';
const INVALID_AGENTS = 'Agentes inválidos para a Organization View.';
const INVALID_WORKSPACES = 'Workspaces inválidos para a Organization View.';
const INVALID_WORKSPACE = 'Filtro de workspace inválido para a Organization View.';
const INVALID_TIME = 'Referência temporal ou limite de frescor inválido.';
const INVALID_VIEW = 'Projeção da Organization View inválida.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(message);
}

function assertDenseArray(value: unknown, message: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(message);
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) fail(message);
  }
  return value;
}

function emptyStatusCounts(): Record<TaskStatus, number> {
  const counts = {} as Record<TaskStatus, number>;
  for (const status of TASK_ENVELOPE_STATUSES) counts[status] = 0;
  return counts;
}

function validatePlans(plans: unknown): readonly TaskPlan[] {
  const entries = assertDenseArray(plans, INVALID_PLANS);
  for (const entry of entries) {
    if (!isRecord(entry)
      || typeof entry.task_id !== 'string' || entry.task_id.length === 0
      || typeof entry.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(entry.workspace_id)
      || typeof entry.status !== 'string' || !STATUSES.has(entry.status)
      || typeof entry.risk_level !== 'string' || !RISK_LEVELS.has(entry.risk_level)
      || parseUnambiguousInstantMs(entry.created_at) === null
      || (entry.requested_by !== undefined && entry.requested_by !== null && typeof entry.requested_by !== 'string')) {
      fail(INVALID_PLANS);
    }
  }
  return entries as readonly TaskPlan[];
}

function validateAgents(agents: unknown): readonly AgentState[] {
  const entries = assertDenseArray(agents, INVALID_AGENTS);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!isRecord(entry) || !isRecord(entry.profile)
      || (entry.status !== 'active' && entry.status !== 'retired')) {
      fail(INVALID_AGENTS);
    }
    const profile = entry.profile;
    if (typeof profile.agent_id !== 'string' || !ID_PATTERN.test(profile.agent_id)
      || typeof profile.role !== 'string' || !AGENT_ROLES.has(profile.role)
      || typeof profile.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(profile.workspace_id)
      || typeof profile.department_id !== 'string' || !ID_PATTERN.test(profile.department_id)
      || (profile.reports_to !== null
        && (typeof profile.reports_to !== 'string' || !ID_PATTERN.test(profile.reports_to)))) {
      fail(INVALID_AGENTS);
    }
    if (seen.has(profile.agent_id)) fail(INVALID_AGENTS);
    seen.add(profile.agent_id);
  }
  return entries as readonly AgentState[];
}

function validateWorkspaces(workspaces: unknown): readonly OrganizationWorkspaceRef[] {
  const entries = assertDenseArray(workspaces, INVALID_WORKSPACES);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!isRecord(entry)
      || typeof entry.id !== 'string' || !WORKSPACE_PATTERN.test(entry.id)
      || typeof entry.display_name !== 'string' || entry.display_name.length === 0
      || (entry.kind !== undefined && (typeof entry.kind !== 'string' || !WORKSPACE_KINDS.has(entry.kind)))
      || (entry.enabled !== undefined && typeof entry.enabled !== 'boolean')) {
      fail(INVALID_WORKSPACES);
    }
    if (seen.has(entry.id)) fail(INVALID_WORKSPACES);
    seen.add(entry.id);
  }
  return entries as readonly OrganizationWorkspaceRef[];
}

function ledgerHeadHash(records: readonly LedgerRecord[]): string | null {
  let best: { sequence: number; hash: string } | null = null;
  for (const record of records) {
    const sequence: unknown = record.sequence;
    const hash: unknown = record.record_hash;
    if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence)
      || typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash)) continue;
    if (!best || sequence > best.sequence
      || (sequence === best.sequence && hash > best.hash)) {
      best = { sequence, hash };
    }
  }
  return best?.hash ?? null;
}

function compareFreshness(a: SourceFreshnessEntry, b: SourceFreshnessEntry): number {
  const keyA = [a.workspace_id ?? '', a.source_system, a.connection_id, a.observed_at, a.producer_id ?? ''];
  const keyB = [b.workspace_id ?? '', b.source_system, b.connection_id, b.observed_at, b.producer_id ?? ''];
  for (let index = 0; index < keyA.length; index += 1) {
    const diff = (keyA[index] ?? '').localeCompare(keyB[index] ?? '');
    if (diff !== 0) return diff;
  }
  return 0;
}

export function buildOrganizationView(input: OrganizationViewInput): OrganizationViewReport {
  if (!isRecord(input)) fail(INVALID_INPUT);
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())
    || typeof input.staleAfterSeconds !== 'number' || !Number.isSafeInteger(input.staleAfterSeconds)
    || input.staleAfterSeconds < 1 || input.staleAfterSeconds > 31_536_000) {
    fail(INVALID_TIME);
  }
  const clockTolerance = validateClockToleranceSeconds(input.clockToleranceSeconds);
  if (input.workspaceId !== undefined
    && (typeof input.workspaceId !== 'string' || !WORKSPACE_PATTERN.test(input.workspaceId))) {
    fail(INVALID_WORKSPACE);
  }
  const workspaceId = input.workspaceId;

  const recordEntries = assertDenseArray(input.records, INVALID_INPUT);
  // C9-08: todo campo que vira contagem, âncora ou timestamp na projeção
  // é conferido na entrada — os resumos do ledger classificam forma
  // inválida como 'invalid'/'unscoped' e pulam timestamp/hash inválidos
  // para uso tolerante legado, o que aqui apresentaria contagem e
  // `ledger_head_hash` sobre registro nunca verificado (ADR-0056 §§1–3;
  // mesmo espelho da C9-07 no briefing). Registros do CLI vêm do leitor
  // verificado, cujos invariantes são exatamente estes.
  for (const entry of recordEntries) {
    if (!isRecord(entry) || !isRecord(entry.event)) fail(INVALID_INPUT);
    const event = entry.event;
    if (typeof entry.sequence !== 'number' || !Number.isSafeInteger(entry.sequence) || entry.sequence < 1
      || typeof entry.record_hash !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.record_hash)
      || typeof event.event_type !== 'string'
      || !/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*){1,4}$/.test(event.event_type)
      || (event.workspace_id !== undefined
        && (typeof event.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(event.workspace_id)))
      || parseUnambiguousInstantMs(event.recorded_at) === null) {
      fail(INVALID_INPUT);
    }
    for (const field of ['source_observed_at', 'source_received_at'] as const) {
      if (event[field] !== undefined && parseUnambiguousInstantMs(event[field]) === null) {
        fail(INVALID_INPUT);
      }
    }
    if (event.producer_id !== undefined
      && (typeof event.producer_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(event.producer_id))) {
      fail(INVALID_INPUT);
    }
  }
  const records = recordEntries as readonly LedgerRecord[];
  const plans = validatePlans(input.plans);
  const agents = validateAgents(input.agents);
  const registry = validateWorkspaces(input.workspaces);

  const evaluatedAt = input.now.toISOString();
  const filteredRecords = workspaceId === undefined
    ? records
    : records.filter((record) => record.event.workspace_id === workspaceId);
  const filteredPlans = workspaceId === undefined
    ? plans
    : plans.filter((plan) => plan.workspace_id === workspaceId);
  const filteredAgents = workspaceId === undefined
    ? agents
    : agents.filter((agent) => agent.profile.workspace_id === workspaceId);

  const freshness = [...summarizeSourceFreshness(
    records, input.now, input.staleAfterSeconds, workspaceId,
    clockTolerance === null ? undefined : clockTolerance,
  )].sort(compareFreshness);
  const unscopedFreshness = workspaceId === undefined
    ? freshness.filter((entry) => entry.workspace_id === null)
    : [];

  const registryById = new Map(registry.map((workspace) => [workspace.id, workspace]));
  const observed = new Set<string>();
  for (const plan of filteredPlans) observed.add(plan.workspace_id);
  for (const record of filteredRecords) {
    if (typeof record.event.workspace_id === 'string') observed.add(record.event.workspace_id);
  }
  for (const agent of filteredAgents) observed.add(agent.profile.workspace_id);
  if (workspaceId !== undefined && !registryById.has(workspaceId) && !observed.has(workspaceId)) {
    // Filtro válido sem nó correspondente: ausência honesta, nenhum nó inventado.
  }
  const nodeIds = [...new Set([...registryById.keys(), ...observed])]
    .filter((id) => workspaceId === undefined || id === workspaceId)
    .sort((a, b) => a.localeCompare(b));

  const nodes: OrganizationWorkspaceNode[] = nodeIds.map((id) => {
    const ref = registryById.get(id);
    const wsPlans = filteredPlans.filter((plan) => plan.workspace_id === id);
    const wsAgents = filteredAgents.filter((agent) => agent.profile.workspace_id === id);
    const wsFreshness = freshness.filter((entry) => entry.workspace_id === id);
    const ledgerSummary = summarizeEventRecords(filteredRecords, id);
    const byStatus = emptyStatusCounts();
    for (const plan of wsPlans) byStatus[plan.status] += 1;
    const freshnessByStatus = { fresh: 0, stale: 0, 'future-dated': 0 };
    for (const entry of wsFreshness) freshnessByStatus[entry.status] += 1;
    const taskItems: OrganizationTaskItem[] = wsPlans
      .map((plan) => ({
        task_id: plan.task_id,
        status: plan.status,
        created_at: plan.created_at,
        risk_level: plan.risk_level,
        requested_by: typeof plan.requested_by === 'string' ? plan.requested_by : null,
      }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.task_id.localeCompare(b.task_id));
    const agentItems: OrganizationAgentItem[] = wsAgents
      .map((agent) => ({
        agent_id: agent.profile.agent_id,
        role: agent.profile.role,
        status: agent.status,
        department_id: agent.profile.department_id,
        reports_to: agent.profile.reports_to,
      }))
      .sort((a, b) => a.department_id.localeCompare(b.department_id) || a.agent_id.localeCompare(b.agent_id));
    return {
      workspace_id: id,
      display_name: ref?.display_name ?? id,
      kind: ref?.kind ?? null,
      enabled: ref?.enabled ?? null,
      origin: ref ? 'registry' : 'observed',
      source: ref ? 'workspace-registry' : 'observed-records',
      as_of: evaluatedAt,
      ledger: {
        source: 'event-ledger',
        as_of: ledgerSummary.last_recorded_at ?? evaluatedAt,
        total_events: ledgerSummary.total_events,
        last_recorded_at: ledgerSummary.last_recorded_at,
      },
      freshness_by_status: freshnessByStatus,
      projects: [{
        id: 'local-invoked',
        label: 'Projeto local invocado',
        source: 'invoked-project',
        as_of: evaluatedAt,
        tasks: {
          source: 'task-plans',
          as_of: evaluatedAt,
          total: taskItems.length,
          by_status: byStatus,
          items: taskItems,
        },
        agents: {
          source: 'agent-roster',
          as_of: evaluatedAt,
          total: agentItems.length,
          active: agentItems.filter((item) => item.status === 'active').length,
          retired: agentItems.filter((item) => item.status === 'retired').length,
          items: agentItems,
        },
        freshness: wsFreshness,
      }],
    };
  });

  return {
    id: 'gubern.organization-view.v1',
    read_only: true,
    evaluated_at: evaluatedAt,
    workspace_id: workspaceId ?? null,
    stale_after_seconds: input.staleAfterSeconds,
    clock_tolerance_seconds: clockTolerance,
    observation: filteredRecords.length === 0 && filteredPlans.length === 0 && filteredAgents.length === 0
      ? 'sem_observacoes' : 'com_observacoes',
    provenance: {
      ledger_events_checked: filteredRecords.length,
      ledger_head_hash: ledgerHeadHash(filteredRecords),
      task_plans_checked: filteredPlans.length,
      agents_checked: filteredAgents.length,
      sources_checked: freshness.length,
      workspaces_checked: nodes.length,
    },
    project: {
      id: 'local-invoked',
      label: 'Projeto local invocado',
      source: 'invoked-project',
      as_of: evaluatedAt,
      task_total: filteredPlans.length,
      agent_total: filteredAgents.length,
      ledger_total_events: filteredRecords.length,
    },
    workspaces: nodes,
    unscoped_freshness: unscopedFreshness,
  };
}

// --- Renderer HTML estático autocontido (C8-40/C8-41) ---

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function viewFail(): never {
  throw new Error(INVALID_VIEW);
}

function reqRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) viewFail();
  return value;
}

function reqString(value: unknown): string {
  if (typeof value !== 'string') viewFail();
  return value;
}

function reqCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) viewFail();
  return value;
}

// C9-08: timestamp rotulado no HTML precisa ser instante inequívoco
// (o mesmo predicado do builder) — string ambígua jamais é apresentada
// como o instante de avaliação/observação de um nó.
function reqInstant(value: unknown): string {
  const text = reqString(value);
  if (parseUnambiguousInstantMs(text) === null) viewFail();
  return text;
}

const FRESHNESS_STATUSES = new Set<string>(['fresh', 'stale', 'future-dated']);
const CLOCK_CLASSIFICATIONS = new Set<string>(['clock_ok', 'future-dated', 'clock_unverified']);
const PRODUCER_CLASSIFICATIONS = new Set<string>(['producer_unverified', 'producer_declared']);

function reqFreshnessEntry(value: unknown): SourceFreshnessEntry {
  const entry = reqRecord(value);
  if (typeof entry.source_system !== 'string' || typeof entry.connection_id !== 'string'
    || typeof entry.status !== 'string' || !FRESHNESS_STATUSES.has(entry.status)
    || typeof entry.clock_classification !== 'string' || !CLOCK_CLASSIFICATIONS.has(entry.clock_classification)
    || typeof entry.producer_classification !== 'string' || !PRODUCER_CLASSIFICATIONS.has(entry.producer_classification)
    || typeof entry.observed_deviation_seconds !== 'number'
    || !Number.isSafeInteger(entry.observed_deviation_seconds)
    || (entry.producer_id !== null
      && (typeof entry.producer_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.producer_id)))) {
    viewFail();
  }
  reqInstant(entry.observed_at);
  reqInstant(entry.evaluated_at);
  return entry as unknown as SourceFreshnessEntry;
}

function reqDense(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) viewFail();
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) viewFail();
  }
  return value;
}

function freshnessLine(entry: SourceFreshnessEntry): string {
  return '<li>' + escapeHtml(entry.source_system) + '/' + escapeHtml(entry.connection_id)
    + ' — estado ' + escapeHtml(entry.status)
    + ', classe ' + escapeHtml(entry.clock_classification)
    + ', desvio ' + escapeHtml(String(entry.observed_deviation_seconds)) + 's'
    + ', produtor ' + escapeHtml(entry.producer_classification)
    + (entry.producer_id !== null ? ' (' + escapeHtml(entry.producer_id) + ')' : '')
    + '; observado em ' + escapeHtml(entry.observed_at)
    + ', avaliado em ' + escapeHtml(entry.evaluated_at)
    + ' (fonte event-ledger).</li>';
}

export function renderOrganizationViewHtml(view: OrganizationViewReport): string {
  const root = reqRecord(view);
  if (root.id !== 'gubern.organization-view.v1' || root.read_only !== true) viewFail();
  const evaluatedAt = reqInstant(root.evaluated_at);
  const project = reqRecord(root.project);
  const projectTaskTotal = reqCount(project.task_total);
  const projectAgentTotal = reqCount(project.agent_total);
  const projectLedgerTotal = reqCount(project.ledger_total_events);
  const workspaceNodes = reqDense(root.workspaces);
  const unscoped = reqDense(root.unscoped_freshness);
  const observation = reqString(root.observation);
  if (observation !== 'com_observacoes' && observation !== 'sem_observacoes') viewFail();

  const lines: string[] = [
    '<!DOCTYPE html>',
    '<html lang="pt-BR">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>Organization View — GUBERN (somente leitura)</title>',
    '<style>body{font-family:system-ui,sans-serif;margin:2rem;line-height:1.45;color:#111}'
      + 'section{border:1px solid #999;padding:1rem;margin:1rem 0}h1,h2,h3,h4{margin:.4rem 0}'
      + 'code{background:#eee;padding:.1rem .3rem}nav li{margin:.2rem 0}</style>',
    '</head>',
    '<body>',
    '<header id="topo">',
    '<h1>Organization View — GUBERN</h1>',
    '<p>Relatório local somente leitura, avaliado em ' + escapeHtml(evaluatedAt)
      + '. Fontes locais: event-ledger, task-plans, agent-roster e workspace-registry. '
      + 'Nenhum servidor, porta ou recurso externo é usado.</p>',
    '<p>Projeto local invocado (fonte invoked-project, em ' + escapeHtml(evaluatedAt) + '): '
      + String(projectTaskTotal) + ' tarefa(s), ' + String(projectAgentTotal) + ' agente(s), '
      + String(projectLedgerTotal) + ' evento(s) no ledger.</p>',
  ];

  if (observation === 'sem_observacoes') {
    lines.push('<p>Sem observações locais sob o filtro informado (nenhum plano, evento ou agente local).</p>');
  }

  lines.push('<nav>', '<h2>Workspaces</h2>', '<ul>');
  const nodeRecords: Record<string, unknown>[] = [];
  // C9-08: workspace duplicado geraria âncoras HTML duplicadas.
  const seenWorkspaceIds = new Set<string>();
  for (const raw of workspaceNodes) {
    const node = reqRecord(raw);
    const workspaceId = reqString(node.workspace_id);
    if (seenWorkspaceIds.has(workspaceId)) viewFail();
    seenWorkspaceIds.add(workspaceId);
    const displayName = reqString(node.display_name);
    const projects = reqDense(node.projects);
    const firstProject = reqRecord(projects[0]);
    const tasks = reqRecord(firstProject.tasks);
    const agents = reqRecord(firstProject.agents);
    const byStatus = reqRecord(node.freshness_by_status);
    nodeRecords.push(node);
    lines.push(
      '<li><a href="#ws-' + escapeHtml(workspaceId) + '">' + escapeHtml(displayName)
      + ' (' + escapeHtml(workspaceId) + ')</a> — ' + String(reqCount(tasks.total)) + ' tarefa(s), '
      + String(reqCount(agents.total)) + ' agente(s); frescor: fresco=' + String(reqCount(byStatus.fresh))
      + ', stale=' + String(reqCount(byStatus.stale))
      + ', future-dated=' + String(reqCount(byStatus['future-dated'])) + '.</li>',
    );
  }
  lines.push('</ul>', '</nav>');

  for (const node of nodeRecords) {
    const workspaceId = reqString(node.workspace_id);
    const displayName = reqString(node.display_name);
    const origin = reqString(node.origin);
    const source = reqString(node.source);
    const asOf = reqInstant(node.as_of);
    const enabled = node.enabled;
    if (enabled !== null && typeof enabled !== 'boolean') viewFail();
    const ledger = reqRecord(node.ledger);
    const ledgerTotal = reqCount(ledger.total_events);
    const lastRecorded = ledger.last_recorded_at === null ? null : reqInstant(ledger.last_recorded_at);
    const firstProject = reqRecord(reqDense(node.projects)[0]);
    const tasks = reqRecord(firstProject.tasks);
    const agents = reqRecord(firstProject.agents);

    lines.push('<section id="ws-' + escapeHtml(workspaceId) + '">');
    lines.push('<h2>' + escapeHtml(displayName) + ' <code>(' + escapeHtml(workspaceId) + ')</code>'
      + ' <a href="#topo">↑ topo</a></h2>');
    lines.push('<p>Origem ' + escapeHtml(origin) + ' (fonte ' + escapeHtml(source) + ', em '
      + escapeHtml(asOf) + '); habilitado: '
      + (enabled === null ? 'não informado' : enabled ? 'sim' : 'não')
      + '; ledger: ' + String(ledgerTotal) + ' evento(s) (fonte event-ledger'
      + (lastRecorded !== null ? ', último registro em ' + escapeHtml(lastRecorded) : '')
      + ').</p>');
    lines.push('<p><a href="#ws-' + escapeHtml(workspaceId) + '-projeto">Projeto local invocado ↓</a></p>');

    lines.push('<section id="ws-' + escapeHtml(workspaceId) + '-projeto">');
    lines.push('<h3>Projeto local invocado <a href="#ws-' + escapeHtml(workspaceId) + '">↑ workspace</a></h3>');

    lines.push('<h4 id="ws-' + escapeHtml(workspaceId) + '-tarefas">Tarefas (fonte task-plans, em '
      + escapeHtml(reqInstant(tasks.as_of)) + ')</h4>');
    const taskItems = reqDense(tasks.items);
    if (taskItems.length === 0) {
      lines.push('<p>Nenhuma tarefa neste workspace.</p>');
    } else {
      lines.push('<ul>');
      taskItems.forEach((raw, index) => {
        const item = reqRecord(raw);
        lines.push('<li id="ws-' + escapeHtml(workspaceId) + '-tarefa-' + String(index + 1) + '">'
          + '<code>' + escapeHtml(reqString(item.task_id)) + '</code> — estado '
          + escapeHtml(reqString(item.status)) + ', risco ' + escapeHtml(reqString(item.risk_level))
          + ', criado em ' + escapeHtml(reqInstant(item.created_at))
          + (typeof item.requested_by === 'string'
            ? ', solicitado por ' + escapeHtml(item.requested_by) : '')
          + ' <a href="#ws-' + escapeHtml(workspaceId) + '">↑ workspace</a></li>');
      });
      lines.push('</ul>');
    }

    lines.push('<h4 id="ws-' + escapeHtml(workspaceId) + '-agentes">Agentes (fonte agent-roster, em '
      + escapeHtml(reqInstant(agents.as_of)) + ')</h4>');
    const agentItems = reqDense(agents.items);
    if (agentItems.length === 0) {
      lines.push('<p>Nenhum agente neste workspace.</p>');
    } else {
      const byDepartment = new Map<string, Record<string, unknown>[]>();
      for (const raw of agentItems) {
        const item = reqRecord(raw);
        const department = reqString(item.department_id);
        const bucket = byDepartment.get(department) ?? [];
        bucket.push(item);
        byDepartment.set(department, bucket);
      }
      for (const department of [...byDepartment.keys()].sort((a, b) => a.localeCompare(b))) {
        lines.push('<h5>Departamento ' + escapeHtml(department) + '</h5>', '<ul>');
        for (const item of byDepartment.get(department) ?? []) {
          lines.push('<li id="ws-' + escapeHtml(workspaceId) + '-agente-'
            + escapeHtml(reqString(item.agent_id)) + '"><code>' + escapeHtml(reqString(item.agent_id))
            + '</code> — ' + escapeHtml(reqString(item.role)) + ', ' + escapeHtml(reqString(item.status))
            + (typeof item.reports_to === 'string'
              ? ', responde a ' + escapeHtml(item.reports_to) : '')
            + ' <a href="#ws-' + escapeHtml(workspaceId) + '">↑ workspace</a></li>');
        }
        lines.push('</ul>');
      }
    }

    lines.push('<h4 id="ws-' + escapeHtml(workspaceId) + '-frescor">Frescor das fontes (fonte event-ledger)</h4>');
    const wsFreshness = reqDense(firstProject.freshness);
    if (wsFreshness.length === 0) {
      lines.push('<p>Sem fontes observadas neste workspace.</p>');
    } else {
      lines.push('<ul>');
      for (const raw of wsFreshness) {
        lines.push(freshnessLine(reqFreshnessEntry(raw)));
      }
      lines.push('</ul>');
    }
    lines.push('</section>', '</section>');
  }

  if (unscoped.length > 0) {
    lines.push('<section id="sem-workspace">', '<h2>Fontes sem workspace <a href="#topo">↑ topo</a></h2>', '<ul>');
    for (const raw of unscoped) {
      lines.push(freshnessLine(reqFreshnessEntry(raw)));
    }
    lines.push('</ul>', '</section>');
  }

  lines.push(
    '<footer><p>Gerado localmente a partir dos registros do próprio projeto; nenhum dado externo, '
    + 'servidor ou porta participou. Identificadores e estados são reproduzíveis a partir do Event Ledger verificado.</p></footer>',
    '</body>',
    '</html>',
    '',
  );
  return lines.join('\n');
}
