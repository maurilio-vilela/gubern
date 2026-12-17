import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';
import { getTaskPlan, type TaskPlan } from './task-scheduler.js';
import { DurableAgentRoster, riskRank, type AgentProfile } from './agent-roster.js';
import { DelegationBook } from './agent-delegation.js';
import { DurableRoutineRegistry } from './routine-registry.js';

/**
 * GUB-018/GUB-019 Fatia 4 — tarefa atribuída a um agente (docs/58 §11).
 *
 * Quem responde por uma tarefa:
 * 1. tarefa filha de delegação: o agente que recebeu a delegação (`agent.delegated`);
 * 2. senão, o agente atribuído pelo dono patrocinador (`agent.task_assigned`);
 * 3. senão, se a tarefa foi disparada por rotina criada por agente, esse agente.
 * Sem nenhum dos dois, a tarefa não é de agente e roda como antes.
 *
 * A atribuição é definitiva (uma por tarefa) e só vale se, naquele ponto do ledger, quem atribuiu era o
 * patrocinador de um agente ativo do mesmo workspace. Os tetos do agente são conferidos ao atribuir e
 * de novo antes de executar, contra o plano como está.
 */

export const AGENT_TASK_ASSIGNED_EVENT = 'agent.task_assigned';
const TASK_ID = /^task_[0-9a-f-]{36}$/i;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ASSIGNABLE = new Set(['draft', 'ready', 'queued']);

function str(p: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const v = p[key];
  if (typeof v !== 'string') throw new Error('Campo ausente: ' + key);
  return v;
}

function isRecordValue(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Recusa se a tarefa pede mais do que o agente pode: risco, custo por tarefa ou moeda. */
export function ceilingRejection(plan: Pick<TaskPlan, 'risk_level' | 'budget' | 'workspace_id'>, agent: AgentProfile): string | null {
  // Estruturalmente impossível falha fechado com erro estável — nunca TypeError cru de leitura.
  if (!isRecordValue(plan) || !isRecordValue(agent) || !isRecordValue(plan.budget)) {
    throw new Error('Plano ou agente inválido.');
  }
  if (plan.workspace_id !== agent.workspace_id) return 'workspace_mismatch';
  if (riskRank(plan.risk_level) > riskRank(agent.max_risk_level)) return 'risk_above_agent_ceiling';
  if (plan.budget.currency !== agent.currency) return 'currency_mismatch';
  // Custo não-finito/não-numérico nunca escorrega pela comparação: NaN > teto é false e passaria.
  if (typeof plan.budget.max_estimated_cost !== 'number' || !Number.isFinite(plan.budget.max_estimated_cost)
    || plan.budget.max_estimated_cost > agent.max_task_cost + 1e-9) return 'budget_above_agent_ceiling';
  return null;
}

interface Assignment {
  readonly task_id: string;
  readonly agent_id: string;
  readonly assigned_by: string;
}

export class AgentAssignments {
  readonly #stateDirectory: string;
  readonly #roster: DurableAgentRoster;
  readonly #byTask = new Map<string, Assignment>();
  readonly #rejections: { readonly sequence: number; readonly reason: string }[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string) {
    if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) throw new Error('Diretório de estado inválido.');
    this.#stateDirectory = stateDirectory;
    // Quadro próprio, conduzido em ordem: cada atribuição é validada contra o quadro daquele ponto.
    this.#roster = DurableAgentRoster.detached(stateDirectory);
  }

  public static async open(stateDirectory: string): Promise<AgentAssignments> {
    const assignments = new AgentAssignments(stateDirectory);
    await assignments.sync();
    return assignments;
  }

  public get rejections(): readonly { readonly sequence: number; readonly reason: string }[] {
    return Object.freeze([...this.#rejections]);
  }

  public assigned(taskId: string): string | null {
    return this.#byTask.get(taskId)?.agent_id ?? null;
  }

  /** O dono patrocinador atribui uma tarefa ainda não iniciada a um agente ativo dela. */
  public async assign(taskId: string, agentId: string, ownerId: string): Promise<void> {
    // typeof exata antes do regex: array/objeto não aliasa o id legítimo via coerção do RegExp.test.
    if (typeof taskId !== 'string' || typeof agentId !== 'string' || typeof ownerId !== 'string'
      || !TASK_ID.test(taskId) || !ID.test(agentId) || !ID.test(ownerId)) throw new Error('Atribuição inválida.');
    await this.sync();
    const agent = this.#roster.active(agentId);
    if (!agent) throw new Error('Agente desconhecido ou aposentado.');
    if (agent.sponsor_id !== ownerId) throw new Error('Somente o dono patrocinador atribui tarefas ao agente.');
    if (this.#byTask.has(taskId)) throw new Error('A tarefa já foi atribuída; a atribuição é definitiva.');
    const delegations = await DelegationBook.open(this.#stateDirectory);
    if (delegations.assignee(taskId) !== null) throw new Error('Tarefa de delegação já tem responsável.');
    const plan = await getTaskPlan(this.#stateDirectory, taskId);
    if (!ASSIGNABLE.has(plan.status)) throw new Error('Só tarefas em draft, ready ou queued podem ser atribuídas.');
    const ceiling = ceilingRejection(plan, agent);
    if (ceiling !== null) throw new Error('Atribuição recusada: ' + ceiling + '.');
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: AGENT_TASK_ASSIGNED_EVENT, workspace_id: plan.workspace_id, actor_type: 'owner', actor_id: ownerId,
      idempotency_key: 'agent-task-assigned:' + taskId,
      payload: { task_id: taskId, agent_id: agentId, workspace: plan.workspace_id },
    }).catch((error: unknown) => {
      if (error instanceof Error && /Idempotency key já utilizada/.test(error.message)) throw new Error('A tarefa já foi atribuída; a atribuição é definitiva.');
      throw error;
    });
    await this.sync();
    if (this.#byTask.get(taskId)?.agent_id !== agentId) throw new Error('Atribuição recusada pelo replay.');
  }

  public sync(): Promise<void> {
    this.#syncing ??= this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu das atribuições já sincronizadas.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      this.#roster.ingest(record);
      if (record.event.event_type === AGENT_TASK_ASSIGNED_EVENT) {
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
      const taskId = str(p, 'task_id');
      const agentId = str(p, 'agent_id');
      if (!TASK_ID.test(taskId)) return 'invalid_task';
      if (this.#byTask.has(taskId)) return 'already_assigned';
      const agent = this.#roster.active(agentId);
      if (!agent) return 'agent_inactive';
      if (record.event.actor.type !== 'owner' || record.event.actor.id !== agent.sponsor_id) return 'not_sponsor';
      if (str(p, 'workspace') !== agent.workspace_id || record.event.workspace_id !== agent.workspace_id) return 'workspace_mismatch';
      this.#byTask.set(taskId, Object.freeze({ task_id: taskId, agent_id: agentId, assigned_by: record.event.actor.id }));
      return null;
    } catch {
      return 'malformed';
    }
  }
}

/**
 * Agente que responde pela tarefa agora, ou `null` se ela não é de agente. Falha fechado se o
 * responsável foi aposentado ou se o plano passou a pedir mais do que os tetos dele.
 */
export async function responsibleAgent(stateDirectory: string, plan: TaskPlan): Promise<AgentProfile | null> {
  if (!isRecordValue(plan) || typeof plan.task_id !== 'string' || typeof plan.workspace_id !== 'string') {
    throw new Error('Plano inválido.');
  }
  const delegations = await DelegationBook.open(stateDirectory);
  const assignments = await AgentAssignments.open(stateDirectory);
  const agentId = delegations.assignee(plan.task_id) ?? assignments.assigned(plan.task_id) ?? await routineOwner(stateDirectory, plan);
  if (agentId === null) return null;
  const roster = await DurableAgentRoster.open(stateDirectory);
  const agent = roster.active(agentId);
  if (!agent) throw new Error('O agente responsável pela tarefa (' + agentId + ') foi aposentado; a tarefa não roda sem responsável.');
  const ceiling = ceilingRejection(plan, agent);
  if (ceiling !== null) throw new Error('A tarefa excede os tetos do agente ' + agentId + ': ' + ceiling + '.');
  return agent;
}

async function routineOwner(stateDirectory: string, plan: TaskPlan): Promise<string | null> {
  // String exata: um array ['routine:…'] não pode nomear o dono da rotina via coerção do exec.
  const match = typeof plan.requested_by === 'string'
    ? /^routine:([a-z0-9][a-z0-9-]{0,63})$/.exec(plan.requested_by) : null;
  if (!match) return null;
  const routine = (await DurableRoutineRegistry.open(stateDirectory)).get(match[1]!);
  if (!routine || routine.definition.workspace_id !== plan.workspace_id) return null;
  return routine.definition.created_by_type === 'agent' ? routine.definition.created_by : null;
}
