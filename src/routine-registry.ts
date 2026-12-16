import { createHash } from 'node:crypto';
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';
import { assertTimeZone, parseCron, type CronSchedule } from './routine-schedule.js';
import { agentRoutineAllowed, routineRunKey, type RoutineRunOutcome } from './routine-guards.js';
import { validateTaskEnvelope, type TaskPlanBudget } from './task-scheduler.js';

/**
 * GUB-022 Fatia 2 — registro durável de rotinas (docs/57 §9).
 *
 * Cada mudança é um evento `routine.*` no Event Ledger; o estado é reconstruído por replay, com
 * validação de cada transição (eventos inválidos viram rejeições de auditoria e não mudam o estado).
 * Definição imutável: mudar uma rotina é criar outra. Rotina criada por agente nasce
 * `pending_approval` e só um humano diferente do criador a ativa.
 */

export const ROUTINE_CREATED_EVENT = 'routine.created';
export const ROUTINE_APPROVED_EVENT = 'routine.approved';
export const ROUTINE_PAUSED_EVENT = 'routine.paused';
export const ROUTINE_RESUMED_EVENT = 'routine.resumed';
export const ROUTINE_FIRED_EVENT = 'routine.fired';
export const ROUTINE_SKIPPED_EVENT = 'routine.skipped';
export const ROUTINE_RUN_FINISHED_EVENT = 'routine.run_finished';
export const ROUTINE_TRIGGERED_EVENT = 'routine.triggered';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OUTCOMES: readonly RoutineRunOutcome[] = ['succeeded', 'failed', 'timed_out', 'cancelled'];
const MAX_ROUTINES = 500;
const SECRET_REF = /^[A-Za-z][A-Za-z0-9_.:/-]{0,127}$/;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;
/** Intervalo mínimo entre execuções por webhook de rotina criada por agente. */
export const MIN_AGENT_WEBHOOK_INTERVAL_MS = 10 * 60_000;

export type RoutineStatus = 'pending_approval' | 'active' | 'paused';
export type RoutineCreatorType = 'owner' | 'agent';
export type RoutinePauseReason = 'operator' | 'failures';

export interface RoutineTemplate {
  readonly objective: string;
  readonly acceptance_criteria: readonly string[];
  readonly constraints: readonly string[];
  readonly context_refs: readonly string[];
  readonly risk_level: string;
  readonly budget: TaskPlanBudget;
  readonly runtime_profile?: string;
}

export interface RoutineDefinition {
  readonly routine_id: string;
  readonly workspace_id: string;
  /** Agenda cron; `null` para rotina só por webhook. */
  readonly schedule: string | null;
  readonly time_zone: string;
  /** Segredo HMAC do webhook no cofre; `null`/ausente desliga o gatilho externo. */
  readonly webhook_secret_ref?: string | null;
  readonly created_by_type: RoutineCreatorType;
  readonly created_by: string;
  readonly template: RoutineTemplate;
}

export interface RoutineRun {
  readonly run_key: string;
  readonly task_id: string;
  /** Horário agendado ou instante assinado do webhook. */
  readonly scheduled_at_ms: number;
  readonly trigger: 'schedule' | 'webhook';
  outcome: RoutineRunOutcome | null;
}

export interface RoutineState {
  readonly definition: RoutineDefinition;
  readonly cron: CronSchedule | null;
  status: RoutineStatus;
  pause_reason: RoutinePauseReason | null;
  /** Instante a partir do qual a rotina dispara (aprovação, criação humana ou retomada). */
  active_since_ms: number | null;
  /** Último horário agendado já tratado (disparado ou pulado). */
  last_handled_ms: number | null;
  resumed_at_ms: number | null;
  readonly runs: RoutineRun[];
  readonly skipped: Set<string>;
}

export interface RoutineRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly reason: string;
}

function str(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') throw new Error('Campo ausente: ' + key);
  return value;
}

function strList(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string[] {
  const value = payload[key];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw new Error('Lista inválida: ' + key);
  return [...value] as string[];
}

function num(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): number {
  const value = payload[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Número inválido: ' + key);
  return value;
}

/** Task ID determinístico do disparo (formato UUID v5-like a partir da run key). */
export function routineTaskId(runKey: string): string {
  const hex = runKey.replace(/^routine-run-/, '');
  if (!/^[0-9a-f]{24}$/.test(hex)) throw new Error('Run key inválida.');
  const h = hex + hex.slice(0, 8);
  return `task_${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Valida a definição inteira, inclusive o template como envelope de tarefa. */
export function validateRoutineDefinition(definition: RoutineDefinition, nowMs: number): CronSchedule | null {
  if (!ID.test(definition.routine_id) || !ID.test(definition.created_by)) throw new Error('Rotina ou criador inválido.');
  if (definition.created_by_type !== 'owner' && definition.created_by_type !== 'agent') throw new Error('Tipo de criador inválido.');
  assertTimeZone(definition.time_zone);
  const secretRef = definition.webhook_secret_ref ?? null;
  if (secretRef !== null && (typeof secretRef !== 'string' || !SECRET_REF.test(secretRef))) throw new Error('webhook_secret_ref inválido.');
  if (definition.schedule === null && secretRef === null) throw new Error('Rotina precisa de agenda ou webhook.');
  const cron = definition.schedule === null ? null : parseCron(definition.schedule);
  const t = definition.template;
  validateTaskEnvelope({
    task_id: 'task_00000000-0000-5000-8000-000000000000',
    workspace_id: definition.workspace_id,
    status: 'queued',
    dependencies: [],
    objective: t.objective,
    context_refs: [...t.context_refs],
    constraints: [...t.constraints],
    acceptance_criteria: [...t.acceptance_criteria],
    risk_level: t.risk_level,
    budget: { ...t.budget },
    created_at: new Date(nowMs).toISOString(),
    ...(t.runtime_profile === undefined ? {} : { runtime_profile: t.runtime_profile }),
  });
  if (definition.created_by_type === 'agent' && cron !== null && !agentRoutineAllowed(cron, definition.time_zone, nowMs)) {
    throw new Error('Rotina criada por agente dispara com intervalo menor que o mínimo permitido.');
  }
  return cron;
}

function definitionPayload(d: RoutineDefinition): Record<string, LedgerPayloadValue> {
  const t = d.template;
  return {
    routine_id: d.routine_id,
    workspace_id: d.workspace_id,
    schedule: d.schedule,
    time_zone: d.time_zone,
    webhook_ref: d.webhook_secret_ref ?? null,
    created_by_type: d.created_by_type,
    created_by: d.created_by,
    objective: t.objective,
    acceptance_criteria: [...t.acceptance_criteria],
    constraints: [...t.constraints],
    context_refs: [...t.context_refs],
    risk_level: t.risk_level,
    budget_max_estimated_cost: t.budget.max_estimated_cost,
    budget_currency: t.budget.currency,
    budget_max_runtime_seconds: t.budget.max_runtime_seconds,
    budget_max_model_calls: t.budget.max_model_calls ?? null,
    runtime_profile: t.runtime_profile ?? null,
  };
}

function definitionFromPayload(p: Readonly<Record<string, LedgerPayloadValue>>): RoutineDefinition {
  const profile = p.runtime_profile;
  const modelCalls = p.budget_max_model_calls;
  if (modelCalls !== null && typeof modelCalls !== 'number') throw new Error('budget_max_model_calls inválido.');
  if (profile !== null && typeof profile !== 'string') throw new Error('runtime_profile inválido.');
  const creator = str(p, 'created_by_type');
  const schedule = p.schedule;
  // Rotinas gravadas antes do webhook (Fatia 2) não têm o campo: ausente equivale a `null`.
  const secretRef = p.webhook_ref ?? null;
  if ((schedule !== null && typeof schedule !== 'string') || (secretRef !== null && typeof secretRef !== 'string')) throw new Error('Gatilho inválido.');
  if (creator !== 'owner' && creator !== 'agent') throw new Error('Tipo de criador inválido.');
  return {
    routine_id: str(p, 'routine_id'),
    workspace_id: str(p, 'workspace_id'),
    schedule,
    time_zone: str(p, 'time_zone'),
    webhook_secret_ref: secretRef,
    created_by_type: creator,
    created_by: str(p, 'created_by'),
    template: {
      objective: str(p, 'objective'),
      acceptance_criteria: strList(p, 'acceptance_criteria'),
      constraints: strList(p, 'constraints'),
      context_refs: strList(p, 'context_refs'),
      risk_level: str(p, 'risk_level'),
      budget: {
        max_estimated_cost: num(p, 'budget_max_estimated_cost'),
        currency: str(p, 'budget_currency'),
        max_runtime_seconds: num(p, 'budget_max_runtime_seconds'),
        ...(modelCalls === null ? {} : { max_model_calls: modelCalls }),
      },
      ...(profile === null ? {} : { runtime_profile: profile }),
    },
  };
}

/** Run key de uma entrega de webhook: derivada do nonce, no mesmo formato da run key agendada. */
export function webhookRunKey(routineId: string, nonce: string): string {
  if (!ID.test(routineId) || !NONCE.test(nonce)) throw new Error('Rotina ou nonce inválido.');
  return 'routine-run-' + createHash('sha256').update('webhook\n' + routineId + '\n' + nonce).digest('hex').slice(0, 24);
}

/** Motivo para recusar uma nova execução por webhook no estado atual, ou `null` se aceitável. */
export function webhookRunRejection(routine: RoutineState, runKey: string, nonce: string, signedAtMs: number): string | null {
  if (routine.status !== 'active') return 'inactive';
  if (!routine.definition.webhook_secret_ref) return 'not_webhook';
  if (!Number.isFinite(signedAtMs) || webhookRunKey(routine.definition.routine_id, nonce) !== runKey) return 'malformed';
  if (routine.runs.some((r) => r.run_key === runKey)) return 'replay';
  if (routine.runs.some((r) => r.outcome === null)) return 'busy';
  if (routine.definition.created_by_type === 'agent') {
    const last = routine.runs.filter((r) => r.trigger === 'webhook').at(-1);
    if (last && signedAtMs - last.scheduled_at_ms < MIN_AGENT_WEBHOOK_INTERVAL_MS) return 'rate_limited';
  }
  return null;
}

export class DurableRoutineRegistry {
  readonly #stateDirectory: string;
  readonly #now: () => Date;
  readonly #routines = new Map<string, RoutineState>();
  readonly #rejections: RoutineRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string, now: () => Date) {
    this.#stateDirectory = stateDirectory;
    this.#now = now;
  }

  public static async open(stateDirectory: string, options: { readonly now?: () => Date } = {}): Promise<DurableRoutineRegistry> {
    const registry = new DurableRoutineRegistry(stateDirectory, options.now ?? (() => new Date()));
    await registry.sync();
    return registry;
  }

  public get stateDirectory(): string {
    return this.#stateDirectory;
  }

  public get rejections(): readonly RoutineRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public routines(): readonly RoutineState[] {
    return [...this.#routines.values()];
  }

  public get(routineId: string): RoutineState | null {
    return this.#routines.get(routineId) ?? null;
  }

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  public async create(definition: RoutineDefinition): Promise<RoutineState> {
    await this.sync();
    validateRoutineDefinition(definition, this.#now().getTime());
    if (this.#routines.has(definition.routine_id)) throw new Error('Rotina já existe: ' + definition.routine_id + '.');
    if (this.#routines.size >= MAX_ROUTINES) throw new Error('Limite de rotinas atingido.');
    await this.append(ROUTINE_CREATED_EVENT, definition.created_by_type, definition.created_by,
      'routine-created:' + definition.routine_id, definitionPayload(definition), true);
    return this.#routines.get(definition.routine_id)!;
  }

  /** Só um dono humano diferente do criador ativa uma rotina criada por agente. */
  public async approve(routineId: string, approvedBy: string): Promise<void> {
    await this.sync();
    const routine = this.require(routineId);
    if (routine.status !== 'pending_approval') throw new Error('Rotina não aguarda aprovação.');
    if (!ID.test(approvedBy) || approvedBy === routine.definition.created_by) throw new Error('Aprovador inválido.');
    await this.append(ROUTINE_APPROVED_EVENT, 'owner', approvedBy, undefined, { routine_id: routineId, approved_by: approvedBy }, true);
  }

  public async pause(routineId: string, actor: string): Promise<void> {
    await this.sync();
    if (this.require(routineId).status !== 'active' || !ID.test(actor)) throw new Error('Pausa inválida.');
    await this.append(ROUTINE_PAUSED_EVENT, 'owner', actor, undefined, { routine_id: routineId, reason: 'operator', actor }, true);
  }

  public async resume(routineId: string, actor: string): Promise<void> {
    await this.sync();
    if (this.require(routineId).status !== 'paused' || !ID.test(actor)) throw new Error('Retomada inválida.');
    await this.append(ROUTINE_RESUMED_EVENT, 'owner', actor, undefined, { routine_id: routineId, actor }, true);
  }

  /** Usado pelo motor. Payloads determinísticos: processos concorrentes gravam o mesmo evento uma vez. */
  public async recordFired(routineId: string, scheduledAtMs: number): Promise<RoutineRun> {
    const runKey = routineRunKey(routineId, scheduledAtMs);
    await this.append(ROUTINE_FIRED_EVENT, 'system', 'gubern-routine-engine', 'routine-fired:' + runKey, {
      routine_id: routineId, run_key: runKey, task_id: routineTaskId(runKey), scheduled_at: new Date(scheduledAtMs).toISOString(),
    }, false);
    const run = this.require(routineId).runs.find((r) => r.run_key === runKey);
    if (!run) throw new Error('Disparo recusado pelo replay.');
    return run;
  }

  public async recordSkipped(routineId: string, scheduledAtMs: number, reason: 'overlap'): Promise<void> {
    const runKey = routineRunKey(routineId, scheduledAtMs);
    await this.append(ROUTINE_SKIPPED_EVENT, 'system', 'gubern-routine-engine', 'routine-skipped:' + runKey, {
      routine_id: routineId, run_key: runKey, scheduled_at: new Date(scheduledAtMs).toISOString(), reason,
    }, false);
  }

  /**
   * Registra uma execução por webhook já verificada (assinatura, janela e segredo). Devolve
   * `duplicate: true` quando a mesma entrega (mesmo nonce) já tinha sido registrada.
   */
  public async recordTriggered(routineId: string, nonce: string, signedAtMs: number, bodySha256: string): Promise<{ readonly run: RoutineRun; readonly duplicate: boolean }> {
    const runKey = webhookRunKey(routineId, nonce);
    const result = await appendLedgerEvent(this.#stateDirectory, {
      event_type: ROUTINE_TRIGGERED_EVENT,
      workspace_id: this.require(routineId).definition.workspace_id,
      actor_type: 'system',
      actor_id: 'gubern-routine-webhook',
      idempotency_key: 'routine-triggered:' + runKey,
      payload: { routine_id: routineId, run_key: runKey, task_id: routineTaskId(runKey), nonce, signed_at: new Date(signedAtMs).toISOString(), delivery_digest: bodySha256 },
    });
    await this.sync();
    const run = this.require(routineId).runs.find((r) => r.run_key === runKey);
    if (!run) throw new Error('Execução por webhook recusada pelo replay.');
    return { run, duplicate: result.duplicate };
  }

  public async recordFinished(routineId: string, runKey: string, outcome: RoutineRunOutcome): Promise<void> {
    try {
      await this.append(ROUTINE_RUN_FINISHED_EVENT, 'system', 'gubern-routine-engine', 'routine-finished:' + runKey,
        { routine_id: routineId, run_key: runKey, outcome }, false);
    } catch (error) {
      // Outro processo registrou o fim com outro desfecho (ex.: timeout x conclusão): vale o primeiro.
      await this.sync();
      if (this.require(routineId).runs.find((r) => r.run_key === runKey)?.outcome == null) throw error;
    }
  }

  public async recordFailurePause(routineId: string, lastRunKey: string): Promise<void> {
    await this.append(ROUTINE_PAUSED_EVENT, 'system', 'gubern-routine-engine', 'routine-autopause:' + lastRunKey,
      { routine_id: routineId, reason: 'failures', actor: 'gubern-routine-engine' }, false);
  }

  private require(routineId: string): RoutineState {
    const routine = this.#routines.get(routineId);
    if (!routine) throw new Error('Rotina desconhecida: ' + routineId + '.');
    return routine;
  }

  private async append(
    eventType: string,
    actorType: 'owner' | 'agent' | 'system',
    actorId: string,
    idempotencyKey: string | undefined,
    fields: Record<string, LedgerPayloadValue>,
    stamp: boolean,
  ): Promise<void> {
    const routine = this.#routines.get(String(fields.routine_id));
    const workspace = routine?.definition.workspace_id ?? fields.workspace_id;
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: eventType,
      ...(typeof workspace === 'string' ? { workspace_id: workspace } : {}),
      actor_type: actorType,
      actor_id: actorId,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      payload: stamp ? { ...fields, at: this.#now().toISOString() } : fields,
    });
    await this.sync();
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do estado de rotinas já sincronizado.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      if (record.event.event_type.startsWith('routine.')) {
        const reason = this.apply(record);
        if (reason !== null) this.#rejections.push(Object.freeze({ sequence: record.sequence, event_type: record.event.event_type, reason }));
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  private apply(record: LedgerRecord): string | null {
    const p = record.event.payload;
    try {
      const routineId = str(p, 'routine_id');
      const type = record.event.event_type;
      if (type === ROUTINE_CREATED_EVENT) {
        if (this.#routines.has(routineId) || this.#routines.size >= MAX_ROUTINES) return 'duplicate_or_limit';
        const at = Date.parse(str(p, 'at'));
        const definition = definitionFromPayload(p);
        const cron = validateRoutineDefinition(definition, at);
        if (record.event.actor.type !== definition.created_by_type || record.event.actor.id !== definition.created_by) return 'actor_mismatch';
        const agent = definition.created_by_type === 'agent';
        this.#routines.set(routineId, {
          definition, cron,
          status: agent ? 'pending_approval' : 'active',
          pause_reason: null,
          active_since_ms: agent ? null : at,
          last_handled_ms: null,
          resumed_at_ms: null,
          runs: [],
          skipped: new Set(),
        });
        return null;
      }
      const routine = this.#routines.get(routineId);
      if (!routine) return 'unknown_routine';
      switch (type) {
        case ROUTINE_APPROVED_EVENT: {
          const by = str(p, 'approved_by');
          if (routine.status !== 'pending_approval' || record.event.actor.type !== 'owner'
            || by !== record.event.actor.id || by === routine.definition.created_by) return 'invalid_approval';
          routine.status = 'active';
          routine.active_since_ms = Date.parse(str(p, 'at'));
          return null;
        }
        case ROUTINE_PAUSED_EVENT: {
          const reason = str(p, 'reason');
          if (routine.status !== 'active' || (reason !== 'operator' && reason !== 'failures')) return 'invalid_pause';
          if ((reason === 'operator') !== (record.event.actor.type === 'owner')) return 'invalid_pause';
          routine.status = 'paused';
          routine.pause_reason = reason;
          return null;
        }
        case ROUTINE_RESUMED_EVENT: {
          if (routine.status !== 'paused' || record.event.actor.type !== 'owner') return 'invalid_resume';
          const at = Date.parse(str(p, 'at'));
          routine.status = 'active';
          routine.pause_reason = null;
          routine.active_since_ms = at;
          routine.resumed_at_ms = at;
          return null;
        }
        case ROUTINE_FIRED_EVENT:
        case ROUTINE_SKIPPED_EVENT: {
          const scheduled = Date.parse(str(p, 'scheduled_at'));
          const runKey = str(p, 'run_key');
          if (record.event.actor.type !== 'system' || routine.status !== 'active' || routine.cron === null || routineRunKey(routineId, scheduled) !== runKey
            || routine.active_since_ms === null || scheduled <= routine.active_since_ms
            || (routine.last_handled_ms !== null && scheduled <= routine.last_handled_ms)) return 'invalid_slot';
          if (type === ROUTINE_FIRED_EVENT) {
            if (str(p, 'task_id') !== routineTaskId(runKey)) return 'invalid_task';
            routine.runs.push({ run_key: runKey, task_id: routineTaskId(runKey), scheduled_at_ms: scheduled, trigger: 'schedule', outcome: null });
          } else {
            if (str(p, 'reason') !== 'overlap') return 'malformed';
            routine.skipped.add(runKey);
          }
          routine.last_handled_ms = scheduled;
          return null;
        }
        case ROUTINE_TRIGGERED_EVENT: {
          const runKey = str(p, 'run_key');
          const signedAt = Date.parse(str(p, 'signed_at'));
          const reason = webhookRunRejection(routine, runKey, str(p, 'nonce'), signedAt);
          if (record.event.actor.type !== 'system' || reason !== null) return reason ?? 'invalid_actor';
          if (str(p, 'task_id') !== routineTaskId(runKey) || !/^[0-9a-f]{64}$/.test(str(p, 'delivery_digest'))) return 'malformed';
          routine.runs.push({ run_key: runKey, task_id: routineTaskId(runKey), scheduled_at_ms: signedAt, trigger: 'webhook', outcome: null });
          return null;
        }
        case ROUTINE_RUN_FINISHED_EVENT: {
          const run = routine.runs.find((r) => r.run_key === str(p, 'run_key'));
          const outcome = str(p, 'outcome') as RoutineRunOutcome;
          if (record.event.actor.type !== 'system' || !run || run.outcome !== null || !OUTCOMES.includes(outcome)) return 'invalid_finish';
          run.outcome = outcome;
          return null;
        }
        default:
          return 'unknown_event';
      }
    } catch {
      return 'invalid';
    }
  }
}
