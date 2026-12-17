import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';
import type { AuthorityDomain, AuthorizationRiskLevel } from './authorization-gateway.js';

/**
 * GUB-018/GUB-019 Fatia 1 — quadro durável de agentes persistentes (docs/58).
 *
 * Eventos `agent.registered` e `agent.retired` no Event Ledger, com replay validado. Só o dono humano
 * patrocinador (`actor_type: owner`, `actor_id === sponsor_id`) registra ou aposenta um agente; nenhum
 * agente altera o próprio cadastro nem o de outro (`agent_cannot_modify_own_policy`). Cadastro
 * imutável: mudar política é aposentar e registrar um novo `agent_id` (ids nunca são reutilizados).
 *
 * Hierarquia: um CEO ativo por workspace e domínio; gestor responde ao CEO; especialista responde a
 * um gestor do mesmo departamento. A persona só molda tom: não concede permissão.
 */

export const AGENT_REGISTERED_EVENT = 'agent.registered';
export const AGENT_RETIRED_EVENT = 'agent.retired';

export type AgentRole = 'ceo' | 'manager' | 'specialist';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ROLES: readonly AgentRole[] = ['ceo', 'manager', 'specialist'];
const DOMAINS: readonly AuthorityDomain[] = ['tenant', 'product_master', 'gubern_owner'];
export const RISK_ORDER: readonly AuthorizationRiskLevel[] = ['L0', 'L1', 'L2', 'L3', 'L4'];
export const MAX_PERSONA_CHARS = 1_000;
export const MAX_AGENT_TURNS = 100;
const MAX_AGENTS = 200;

export interface AgentProfile {
  readonly agent_id: string;
  readonly role: AgentRole;
  readonly sponsor_id: string;
  readonly domain: AuthorityDomain;
  readonly workspace_id: string;
  readonly department_id: string;
  readonly reports_to: string | null;
  /** Risco máximo de qualquer tarefa atribuída ao agente. */
  readonly max_risk_level: AuthorizationRiskLevel;
  /** Teto de custo estimado por tarefa atribuída ao agente. */
  readonly max_task_cost: number;
  readonly currency: string;
  /** Teto de turnos por execução (≤ 100). */
  readonly max_turns: number;
  /** Tom e foco; sem efeito de autorização. */
  readonly persona: string;
}

export interface AgentState {
  readonly profile: AgentProfile;
  status: 'active' | 'retired';
}

export interface AgentRosterRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly reason: string;
}

export function riskRank(level: string): number {
  // typeof exata: sem ecoar o valor forjado (pode ser objeto/array gigante) nem coagi-lo ao nível legítimo.
  const rank = typeof level === 'string' ? RISK_ORDER.indexOf(level as AuthorizationRiskLevel) : -1;
  if (rank < 0) throw new Error('Nível de risco inválido.');
  return rank;
}

function isRecordValue(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function requireActor(actor: { readonly type: 'owner' | 'agent' | 'system'; readonly id: string }): { readonly type: string; readonly id: string } {
  if (!isRecordValue(actor) || typeof actor.type !== 'string' || typeof actor.id !== 'string') {
    throw new Error('Ator inválido.');
  }
  return actor;
}

function snapshotOf(state: AgentState): AgentState {
  return Object.freeze({ profile: Object.freeze({ ...state.profile }), status: state.status });
}

function str(p: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const v = p[key];
  if (typeof v !== 'string') throw new Error('Campo ausente: ' + key);
  return v;
}

function num(p: Readonly<Record<string, LedgerPayloadValue>>, key: string): number {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Número inválido: ' + key);
  return v;
}

/** Validação de formato; a coerência com a hierarquia é checada contra o quadro. */
export function validateAgentProfile(profile: AgentProfile): void {
  if (!isRecordValue(profile)) throw new Error('Perfil de agente inválido.');
  for (const key of ['agent_id', 'sponsor_id', 'workspace_id', 'department_id'] as const) {
    if (typeof profile[key] !== 'string' || !ID.test(profile[key])) throw new Error('Identificador inválido: ' + key + '.');
  }
  if (!ROLES.includes(profile.role)) throw new Error('Papel inválido.');
  if (!DOMAINS.includes(profile.domain)) throw new Error('Domínio de autoridade inválido.');
  if (profile.role === 'ceo' ? profile.reports_to !== null : (typeof profile.reports_to !== 'string' || !ID.test(profile.reports_to))) {
    throw new Error('Hierarquia inválida: CEO não responde a ninguém; os demais respondem a um agente.');
  }
  riskRank(profile.max_risk_level);
  if (!Number.isFinite(profile.max_task_cost) || profile.max_task_cost < 0) throw new Error('Teto de custo inválido.');
  if (typeof profile.currency !== 'string' || !/^[A-Z]{3}$/.test(profile.currency)) throw new Error('Moeda inválida.');
  if (!Number.isSafeInteger(profile.max_turns) || profile.max_turns < 1 || profile.max_turns > MAX_AGENT_TURNS) throw new Error('Teto de turnos inválido.');
  if (typeof profile.persona !== 'string' || profile.persona.length > MAX_PERSONA_CHARS) throw new Error('Persona inválida ou longa demais.');
}

function profilePayload(p: AgentProfile): Record<string, LedgerPayloadValue> {
  return {
    agent_id: p.agent_id, role: p.role, sponsor_id: p.sponsor_id, domain: p.domain, workspace_id: p.workspace_id,
    department_id: p.department_id, reports_to: p.reports_to, max_risk_level: p.max_risk_level,
    max_task_cost: p.max_task_cost, currency: p.currency, max_turns: p.max_turns, persona: p.persona,
  };
}

function profileFromPayload(p: Readonly<Record<string, LedgerPayloadValue>>): AgentProfile {
  const reportsTo = p.reports_to;
  if (reportsTo !== null && typeof reportsTo !== 'string') throw new Error('reports_to inválido.');
  const profile: AgentProfile = {
    agent_id: str(p, 'agent_id'), role: str(p, 'role') as AgentRole, sponsor_id: str(p, 'sponsor_id'),
    domain: str(p, 'domain') as AuthorityDomain, workspace_id: str(p, 'workspace_id'), department_id: str(p, 'department_id'),
    reports_to: reportsTo, max_risk_level: str(p, 'max_risk_level') as AuthorizationRiskLevel,
    max_task_cost: num(p, 'max_task_cost'), currency: str(p, 'currency'), max_turns: num(p, 'max_turns'), persona: str(p, 'persona'),
  };
  validateAgentProfile(profile);
  return profile;
}

export class DurableAgentRoster {
  readonly #stateDirectory: string;
  readonly #agents = new Map<string, AgentState>();
  readonly #rejections: AgentRosterRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string) {
    if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) throw new Error('Diretório de estado inválido.');
    this.#stateDirectory = stateDirectory;
  }

  public static async open(stateDirectory: string): Promise<DurableAgentRoster> {
    const roster = new DurableAgentRoster(stateDirectory);
    await roster.sync();
    return roster;
  }

  public get rejections(): readonly AgentRosterRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public get(agentId: string): AgentState | null {
    // Snapshot destacado e congelado: mutar o retorno nunca escala teto, patrocinador nem status.
    const agent = this.#agents.get(agentId);
    return agent ? snapshotOf(agent) : null;
  }

  public active(agentId: string): AgentProfile | null {
    const agent = this.#agents.get(agentId);
    return agent?.status === 'active' ? Object.freeze({ ...agent.profile }) : null;
  }

  /** Se o dono patrocina algum agente ativo no workspace e domínio. */
  public sponsors(ownerId: string, domain: AuthorityDomain, workspaceId: string): boolean {
    return [...this.#agents.values()].some((a) => a.status === 'active' && a.profile.sponsor_id === ownerId
      && a.profile.domain === domain && a.profile.workspace_id === workspaceId);
  }

  /** Todos os agentes, na ordem de registro. */
  public all(): readonly AgentState[] {
    return Object.freeze([...this.#agents.values()].map(snapshotOf));
  }

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  /** Registro pelo dono patrocinador. `actor` é a identidade humana autenticada pela borda. */
  public async register(profile: AgentProfile, actor: { readonly type: 'owner' | 'agent' | 'system'; readonly id: string }): Promise<void> {
    requireActor(actor);
    await this.sync();
    validateAgentProfile(profile);
    const reason = this.registrationRejection(profile, actor.type, actor.id);
    if (reason !== null) throw new Error('Registro de agente recusado: ' + reason + '.');
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: AGENT_REGISTERED_EVENT, workspace_id: profile.workspace_id, actor_type: actor.type, actor_id: actor.id,
      idempotency_key: 'agent-registered:' + profile.agent_id, payload: profilePayload(profile),
    });
    await this.sync();
  }

  /** Aposentar exige o patrocinador e que ninguém ativo responda ao agente. */
  public async retire(agentId: string, actor: { readonly type: 'owner' | 'agent' | 'system'; readonly id: string }): Promise<void> {
    requireActor(actor);
    await this.sync();
    const reason = this.retirementRejection(agentId, actor.type, actor.id);
    if (reason !== null) throw new Error('Aposentadoria recusada: ' + reason + '.');
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: AGENT_RETIRED_EVENT, workspace_id: this.#agents.get(agentId)!.profile.workspace_id, actor_type: actor.type,
      actor_id: actor.id, idempotency_key: 'agent-retired:' + agentId, payload: { agent_id: agentId },
    });
    await this.sync();
  }

  private registrationRejection(profile: AgentProfile, actorType: string, actorId: string): string | null {
    if (actorType !== 'owner' || actorId !== profile.sponsor_id) return 'not_sponsor';
    if (this.#agents.has(profile.agent_id)) return 'duplicate_id';
    if (this.#agents.size >= MAX_AGENTS) return 'limit';
    const active = [...this.#agents.values()].filter((a) => a.status === 'active').map((a) => a.profile);
    if (profile.role === 'ceo') {
      return active.some((a) => a.role === 'ceo' && a.workspace_id === profile.workspace_id && a.domain === profile.domain) ? 'ceo_exists' : null;
    }
    const boss = active.find((a) => a.agent_id === profile.reports_to);
    if (!boss || boss.workspace_id !== profile.workspace_id || boss.domain !== profile.domain) return 'invalid_manager';
    if (profile.role === 'manager' && boss.role !== 'ceo') return 'invalid_manager';
    if (profile.role === 'specialist' && (boss.role !== 'manager' || boss.department_id !== profile.department_id)) return 'invalid_manager';
    // Subordinado nunca recebe mais risco nem mais orçamento por tarefa que o chefe.
    if (riskRank(profile.max_risk_level) > riskRank(boss.max_risk_level)) return 'risk_above_manager';
    if (profile.currency !== boss.currency || profile.max_task_cost > boss.max_task_cost) return 'budget_above_manager';
    return null;
  }

  private retirementRejection(agentId: string, actorType: string, actorId: string): string | null {
    const agent = this.#agents.get(agentId);
    if (!agent || agent.status !== 'active') return 'unknown_or_retired';
    if (actorType !== 'owner' || actorId !== agent.profile.sponsor_id) return 'not_sponsor';
    if ([...this.#agents.values()].some((a) => a.status === 'active' && a.profile.reports_to === agentId)) return 'has_reports';
    return null;
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do quadro de agentes já sincronizado.');
    }
    for (const record of records.slice(this.#lastSequence)) this.ingest(record);
  }

  /** Quadro sem leitura própria do ledger: quem o conduz chama `ingest` em ordem (ex.: o livro de delegações). */
  public static detached(stateDirectory: string): DurableAgentRoster {
    return new DurableAgentRoster(stateDirectory);
  }

  /** Aplica um registro do ledger na ordem; ignora registros que não são do quadro. */
  public ingest(record: LedgerRecord): void {
    // Superfície pública (livros conduzidos por quem chama): registro estruturalmente impossível
    // recusa estável sem avançar o cursor — nunca TypeError cru de leitura de propriedade.
    if (!isRecordValue(record) || !Number.isSafeInteger(record.sequence) || (record.sequence as number) < 0
      || !isRecordValue(record.event) || typeof record.event.event_type !== 'string') {
      throw new Error('Registro de ledger inválido.');
    }
    if (record.sequence <= this.#lastSequence) return;
    if (record.event.event_type === AGENT_REGISTERED_EVENT || record.event.event_type === AGENT_RETIRED_EVENT) {
      const reason = this.apply(record);
      if (reason !== null) this.#rejections.push(Object.freeze({ sequence: record.sequence, event_type: record.event.event_type, reason }));
    }
    this.#lastSequence = record.sequence;
    this.#headHash = record.record_hash;
  }

  private apply(record: LedgerRecord): string | null {
    try {
      const { type, id } = record.event.actor;
      if (record.event.event_type === AGENT_REGISTERED_EVENT) {
        const profile = profileFromPayload(record.event.payload);
        const reason = this.registrationRejection(profile, type, id);
        if (reason !== null) return reason;
        this.#agents.set(profile.agent_id, { profile, status: 'active' });
        return null;
      }
      if (record.event.event_type === AGENT_RETIRED_EVENT) {
        const agentId = str(record.event.payload, 'agent_id');
        const reason = this.retirementRejection(agentId, type, id);
        if (reason !== null) return reason;
        this.#agents.get(agentId)!.status = 'retired';
        return null;
      }
      return null;
    } catch {
      return 'invalid';
    }
  }
}
