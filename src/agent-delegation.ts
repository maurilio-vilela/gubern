import { createHash } from 'node:crypto';
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';
import { getTaskPlan, saveNewTaskPlan, type TaskPlan } from './task-scheduler.js';
import { DurableAgentRoster, riskRank, type AgentProfile } from './agent-roster.js';

/**
 * GUB-018/GUB-019 Fatia 1 — delegação governada de tarefas entre agentes persistentes (docs/58).
 *
 * Um agente delega parte da tarefa que lhe foi atribuída a um subordinado direto. A tarefa filha:
 * - fica no mesmo workspace e herda todas as restrições, o perfil de runtime e o prazo da mãe;
 * - nunca tem risco maior que o da mãe nem que o teto de quem delega ou de quem recebe;
 * - consome o orçamento da mãe (a soma das filhas não passa do teto da mãe) e respeita o teto por
 *   tarefa de quem recebe; no máximo 10 filhas por tarefa;
 * - especialista não delega; a delegação só desce na hierarquia (o oposto de subagente sem gate).
 *
 * O evento `agent.delegated` vem antes da tarefa: o replay do ledger decide disputas de orçamento
 * entre delegações concorrentes. A mesma `request_id` é idempotente (a tarefa ausente é recriada).
 */

export const AGENT_DELEGATED_EVENT = 'agent.delegated';
export const MAX_CHILDREN_PER_TASK = 10;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DELEGABLE_STATUSES = new Set(['queued', 'running']);

export interface DelegationRequest {
  readonly parent_task_id: string;
  readonly request_id: string;
  readonly from_agent: string;
  readonly to_agent: string;
  readonly objective: string;
  readonly acceptance_criteria: readonly string[];
  readonly constraints: readonly string[];
  readonly context_refs: readonly string[];
  readonly risk_level: string;
  readonly max_estimated_cost: number;
  readonly max_runtime_seconds: number;
}

export interface Delegation {
  readonly parent_task_id: string;
  readonly child_task_id: string;
  readonly from_agent: string;
  readonly to_agent: string;
  readonly risk_level: string;
  readonly max_estimated_cost: number;
  readonly currency: string;
  readonly parent_max_cost: number;
}

export type DelegationResult =
  | { readonly status: 'delegated'; readonly child_task_id: string; readonly duplicate: boolean }
  | { readonly status: 'rejected'; readonly reason: string };

/** Task ID determinístico da filha (mesma mãe e `request_id` ⇒ mesma tarefa). */
export function delegatedTaskId(parentTaskId: string, requestId: string): string {
  const h = createHash('sha256').update('delegation\n' + parentTaskId + '\n' + requestId).digest('hex');
  return `task_${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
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

export class DelegationBook {
  readonly #stateDirectory: string;
  readonly #roster: DurableAgentRoster;
  readonly #byChild = new Map<string, Delegation>();
  readonly #children = new Map<string, Delegation[]>();
  readonly #rejections: { readonly sequence: number; readonly reason: string }[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string) {
    this.#stateDirectory = stateDirectory;
    this.#roster = DurableAgentRoster.detached(stateDirectory);
  }

  public static async open(stateDirectory: string): Promise<DelegationBook> {
    const book = new DelegationBook(stateDirectory);
    await book.sync();
    return book;
  }

  public get roster(): DurableAgentRoster {
    return this.#roster;
  }

  public get rejections(): readonly { readonly sequence: number; readonly reason: string }[] {
    return Object.freeze([...this.#rejections]);
  }

  /** Agente responsável pela tarefa: o destinatário da delegação, ou `null` para tarefa raiz. */
  public assignee(taskId: string): string | null {
    return this.#byChild.get(taskId)?.to_agent ?? null;
  }

  public children(taskId: string): readonly Delegation[] {
    return [...(this.#children.get(taskId) ?? [])];
  }

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  /**
   * Delegação pedida por `from_agent` (identidade do agente autenticada pela borda). Valida contra a
   * tarefa mãe e o quadro, grava o evento e cria a tarefa filha `queued`.
   */
  public async delegate(request: DelegationRequest): Promise<DelegationResult> {
    const reject = (reason: string): DelegationResult => Object.freeze({ status: 'rejected', reason });
    if (!ID.test(request.request_id) || !ID.test(request.from_agent) || !ID.test(request.to_agent)) return reject('malformed');
    await this.sync();
    let parent: TaskPlan;
    try { parent = await getTaskPlan(this.#stateDirectory, request.parent_task_id); }
    catch { return reject('unknown_parent'); }
    const childTaskId = delegatedTaskId(parent.task_id, request.request_id);
    const existing = this.#byChild.get(childTaskId);
    if (!existing) {
      if (!DELEGABLE_STATUSES.has(parent.status)) return reject('parent_not_active');
      let rank: number;
      try { rank = riskRank(request.risk_level); } catch { return reject('malformed'); }
      if (rank > riskRank(parent.risk_level)) return reject('risk_above_parent');
      if (!Number.isFinite(request.max_estimated_cost) || request.max_estimated_cost < 0
        || !Number.isSafeInteger(request.max_runtime_seconds) || request.max_runtime_seconds < 1
        || request.max_runtime_seconds > parent.budget.max_runtime_seconds) return reject('budget_invalid');
    }
    const payload: Record<string, LedgerPayloadValue> = {
      parent_task_id: parent.task_id,
      child_task_id: childTaskId,
      request_id: request.request_id,
      from_agent: request.from_agent,
      to_agent: request.to_agent,
      workspace: parent.workspace_id,
      risk_level: request.risk_level,
      max_estimated_cost: request.max_estimated_cost,
      currency: parent.budget.currency,
      max_runtime_seconds: request.max_runtime_seconds,
      parent_risk_level: parent.risk_level,
      parent_max_cost: parent.budget.max_estimated_cost,
    };
    if (!existing) {
      const reason = this.rejection(payload);
      if (reason !== null) return reject(reason);
    }
    let appended: { readonly duplicate: boolean };
    try {
      appended = await appendLedgerEvent(this.#stateDirectory, {
        event_type: AGENT_DELEGATED_EVENT, workspace_id: parent.workspace_id, actor_type: 'agent', actor_id: request.from_agent,
        idempotency_key: 'agent-delegated:' + childTaskId, payload,
      });
    } catch (error) {
      // Mesma `request_id` com outro conteúdo: recusa explícita. Qualquer outra falha sobe.
      if (error instanceof Error && /Idempotency key já utilizada/.test(error.message)) return reject('request_conflict');
      throw error;
    }
    await this.sync();
    // Gravado, mas recusado pelo replay: outra delegação concorrente consumiu o orçamento antes.
    if (!this.#byChild.has(childTaskId)) return reject('lost_race');
    await this.ensureChildTask(parent, childTaskId, request);
    return Object.freeze({ status: 'delegated', child_task_id: childTaskId, duplicate: appended.duplicate });
  }

  private async ensureChildTask(parent: TaskPlan, childTaskId: string, request: DelegationRequest): Promise<void> {
    const requestedBy = 'agent:' + request.from_agent;
    const constraints = [...new Set([...parent.constraints, ...request.constraints])];
    const plan: TaskPlan = {
      task_id: childTaskId,
      workspace_id: parent.workspace_id,
      status: 'queued',
      dependencies: [],
      objective: request.objective,
      context_refs: [...request.context_refs],
      constraints,
      acceptance_criteria: [...request.acceptance_criteria],
      risk_level: request.risk_level,
      budget: { max_estimated_cost: request.max_estimated_cost, currency: parent.budget.currency, max_runtime_seconds: request.max_runtime_seconds },
      created_at: new Date().toISOString(),
      requested_by: requestedBy,
      ...(parent.runtime_profile === undefined ? {} : { runtime_profile: parent.runtime_profile }),
      ...(parent.deadline === undefined ? {} : { deadline: parent.deadline }),
    };
    try {
      await saveNewTaskPlan(this.#stateDirectory, plan);
    } catch (error) {
      let current: TaskPlan | null = null;
      try { current = await getTaskPlan(this.#stateDirectory, childTaskId); } catch { /* inexistente */ }
      if (current === null || current.requested_by !== requestedBy || current.objective !== request.objective) throw error;
    }
  }

  /** Motivo para recusar a delegação no estado atual do quadro e do livro, ou `null`. */
  private rejection(p: Readonly<Record<string, LedgerPayloadValue>>): string | null {
    const parentId = str(p, 'parent_task_id');
    const childId = str(p, 'child_task_id');
    if (delegatedTaskId(parentId, str(p, 'request_id')) !== childId) return 'malformed';
    if (this.#byChild.has(childId)) return 'duplicate';
    const from = this.#roster.active(str(p, 'from_agent'));
    const to = this.#roster.active(str(p, 'to_agent'));
    if (!from || !to) return 'unknown_agent';
    const workspace = str(p, 'workspace');
    if (from.workspace_id !== workspace || to.workspace_id !== workspace) return 'workspace_mismatch';
    if (from.role === 'specialist') return 'specialist_cannot_delegate';
    if (to.reports_to !== from.agent_id) return 'not_direct_report';
    const owner = this.assignee(parentId);
    if (owner === null ? from.role !== 'ceo' : owner !== from.agent_id) return 'not_task_owner';
    const risk = riskRank(str(p, 'risk_level'));
    if (risk > riskRank(str(p, 'parent_risk_level')) || risk > riskRank(from.max_risk_level) || risk > riskRank(to.max_risk_level)) return 'risk_above_limit';
    return this.budgetRejection(p, parentId, from, to);
  }

  private budgetRejection(p: Readonly<Record<string, LedgerPayloadValue>>, parentId: string, from: AgentProfile, to: AgentProfile): string | null {
    const cost = num(p, 'max_estimated_cost');
    const parentMax = num(p, 'parent_max_cost');
    const currency = str(p, 'currency');
    if (currency !== to.currency || currency !== from.currency) return 'currency_mismatch';
    if (cost > to.max_task_cost) return 'above_assignee_budget';
    const siblings = this.#children.get(parentId) ?? [];
    if (siblings.length >= MAX_CHILDREN_PER_TASK) return 'too_many_children';
    if (siblings.some((s) => s.parent_max_cost !== parentMax)) return 'parent_budget_changed';
    const used = siblings.reduce((sum, s) => sum + s.max_estimated_cost, 0);
    if (used + cost > parentMax + 1e-9) return 'parent_budget_exhausted';
    return null;
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do livro de delegações já sincronizado.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      this.#roster.ingest(record);
      if (record.event.event_type === AGENT_DELEGATED_EVENT) {
        const reason = this.apply(record);
        if (reason !== null) this.#rejections.push(Object.freeze({ sequence: record.sequence, reason }));
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  private apply(record: LedgerRecord): string | null {
    const p = record.event.payload;
    try {
      if (record.event.actor.type !== 'agent' || record.event.actor.id !== str(p, 'from_agent')) return 'actor_mismatch';
      const reason = this.rejection(p);
      if (reason !== null) return reason;
      const delegation: Delegation = Object.freeze({
        parent_task_id: str(p, 'parent_task_id'),
        child_task_id: str(p, 'child_task_id'),
        from_agent: str(p, 'from_agent'),
        to_agent: str(p, 'to_agent'),
        risk_level: str(p, 'risk_level'),
        max_estimated_cost: num(p, 'max_estimated_cost'),
        currency: str(p, 'currency'),
        parent_max_cost: num(p, 'parent_max_cost'),
      });
      this.#byChild.set(delegation.child_task_id, delegation);
      this.#children.set(delegation.parent_task_id, [...(this.#children.get(delegation.parent_task_id) ?? []), delegation]);
      return null;
    } catch {
      return 'invalid';
    }
  }
}
