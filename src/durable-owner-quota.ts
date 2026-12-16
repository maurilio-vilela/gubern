import type { OwnerRuntimeProfile } from './owner-runtime-profile.js';
import { OwnerQuotaGate, type QuotaAuditEvent, type QuotaDecision, type QuotaWindow } from './owner-runtime-quota.js';
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';

/**
 * GUB-008/GUB-014 — quota do perfil de dono durável entre processos (docs/51 §17).
 *
 * O `OwnerQuotaGate` continua dono das regras (janelas, concorrência, turnos automáticos, pausa).
 * Esta camada grava cada mudança como evento `owner.quota.*` no Event Ledger, com o instante do
 * relógio da quota, e reconstrói o estado reaplicando os eventos num gate novo com o relógio
 * posicionado no instante de cada evento. O lock do ledger ordena processos concorrentes: um início
 * só vale se, depois de gravado, o replay o aceitar nessa ordem; quem perde a disputa recebe a
 * negação. Execuções que caíram sem registrar o fim são encerradas por `recoverStale`, também
 * registrado. Nenhuma operação troca de perfil, conta ou credencial: esgotou, pausa.
 */

export const QUOTA_STARTED_EVENT = 'owner.quota.started';
export const QUOTA_FINISHED_EVENT = 'owner.quota.finished';
export const QUOTA_ABANDONED_EVENT = 'owner.quota.abandoned';
export const QUOTA_EXHAUSTED_EVENT = 'owner.quota.exhausted';
export const QUOTA_PAUSED_EVENT = 'owner.quota.paused';
export const QUOTA_RESUMED_EVENT = 'owner.quota.resumed';
export const QUOTA_HUMAN_TURN_EVENT = 'owner.quota.human_turn';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface QuotaRegistration {
  readonly profile: OwnerRuntimeProfile;
  readonly windows: readonly QuotaWindow[];
}

export interface DurableOwnerQuotaOptions {
  readonly registrations: readonly QuotaRegistration[];
  readonly now?: () => Date;
}

export interface QuotaReplayRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly reason: string;
}

function str(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') throw new Error('Campo ausente: ' + key);
  return value;
}

export class DurableOwnerQuotaGate {
  readonly #stateDirectory: string;
  readonly #registrations: readonly QuotaRegistration[];
  readonly #now: () => Date;
  #clock: Date;
  #gate: OwnerQuotaGate;
  readonly #startedAt = new Map<string, { readonly profile_id: string; readonly at_ms: number }>();
  readonly #rejections: QuotaReplayRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string, options: DurableOwnerQuotaOptions) {
    this.#stateDirectory = stateDirectory;
    this.#registrations = options.registrations;
    this.#now = options.now ?? (() => new Date());
    this.#clock = this.#now();
    this.#gate = this.freshGate();
  }

  public static async open(stateDirectory: string, options: DurableOwnerQuotaOptions): Promise<DurableOwnerQuotaGate> {
    const gate = new DurableOwnerQuotaGate(stateDirectory, options);
    await gate.sync();
    return gate;
  }

  public get rejections(): readonly QuotaReplayRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public get auditLog(): readonly QuotaAuditEvent[] {
    return this.#gate.auditLog;
  }

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  public async canStart(profileId: string, taskId: string, automatic: boolean): Promise<QuotaDecision> {
    await this.sync();
    this.#clock = this.#now();
    return this.#gate.canStart(profileId, taskId, automatic);
  }

  /**
   * Grava o início se a quota permitir. A disputa entre processos é decidida pela ordem no ledger:
   * se outro processo ocupou a vaga antes, o replay recusa este início e a negação é devolvida.
   */
  public async recordStart(profileId: string, taskId: string, executionId: string, automatic: boolean): Promise<QuotaDecision> {
    const decision = await this.canStart(profileId, taskId, automatic);
    if (!decision.allowed) return decision;
    if (!ID.test(executionId)) throw new Error('Execution ID inválido.');
    await this.append(QUOTA_STARTED_EVENT, 'quota-start:' + executionId, {
      profile_id: profileId, task_id: taskId, execution_id: executionId, automatic,
    });
    if (this.#gate.isRunning(profileId, executionId)) return decision;
    this.#clock = this.#now();
    const lost = this.#gate.canStart(profileId, taskId, automatic);
    return lost.allowed
      ? Object.freeze({ allowed: false, reason: 'concurrency_limit', window_id: null, retry_after: null })
      : lost;
  }

  public async recordFinish(profileId: string, executionId: string): Promise<void> {
    await this.sync();
    if (!this.#gate.isRunning(profileId, executionId)) throw new Error('Execução desconhecida.');
    await this.append(QUOTA_FINISHED_EVENT, 'quota-finish:' + executionId, { profile_id: profileId, execution_id: executionId });
  }

  public async recordHumanTurn(profileId: string, taskId: string, actor: string): Promise<void> {
    await this.sync();
    if (!ID.test(taskId) || !ID.test(actor)) throw new Error('Tarefa ou ator inválido.');
    await this.append(QUOTA_HUMAN_TURN_EVENT, undefined, { profile_id: profileId, task_id: taskId, actor });
  }

  public async reportExhausted(profileId: string, resetAt: string | null, source: 'runtime' | 'operator'): Promise<void> {
    await this.sync();
    this.#clock = this.#now();
    // Valida com as mesmas regras antes de gravar: um evento inválido nunca entra no ledger.
    const probe = this.freshGate();
    probe.reportExhausted(profileId, resetAt, source);
    await this.append(QUOTA_EXHAUSTED_EVENT, undefined, { profile_id: profileId, reset_at: resetAt, source });
  }

  public async pause(profileId: string, actor: string): Promise<void> {
    await this.sync();
    if (!ID.test(actor)) throw new Error('Ator inválido.');
    await this.append(QUOTA_PAUSED_EVENT, undefined, { profile_id: profileId, actor });
  }

  public async resume(profileId: string, actor: string): Promise<void> {
    await this.sync();
    if (!ID.test(actor)) throw new Error('Ator inválido.');
    await this.append(QUOTA_RESUMED_EVENT, undefined, { profile_id: profileId, actor });
  }

  /**
   * Encerra execuções sem fim registrado há mais de `maxAgeMs` (processo que caiu). Devolve as
   * execuções liberadas. O limite deve ficar acima da duração máxima de uma execução do runner.
   */
  public async recoverStale(maxAgeMs: number, actor: string): Promise<readonly string[]> {
    if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 60_000 || !ID.test(actor)) throw new Error('Recuperação inválida.');
    await this.sync();
    const nowMs = this.#now().getTime();
    const released: string[] = [];
    for (const [executionId, start] of [...this.#startedAt.entries()]) {
      if (nowMs - start.at_ms < maxAgeMs || !this.#gate.isRunning(start.profile_id, executionId)) continue;
      await this.append(QUOTA_ABANDONED_EVENT, 'quota-finish:' + executionId, {
        profile_id: start.profile_id, execution_id: executionId, actor,
      });
      released.push(executionId);
    }
    return released;
  }

  private freshGate(): OwnerQuotaGate {
    const gate = new OwnerQuotaGate({ now: () => this.#clock });
    for (const registration of this.#registrations) gate.register(registration.profile, registration.windows);
    return gate;
  }

  private async append(eventType: string, idempotencyKey: string | undefined, fields: Record<string, LedgerPayloadValue>): Promise<void> {
    const profileId = fields.profile_id;
    if (typeof profileId !== 'string' || !ID.test(profileId)) throw new Error('Perfil inválido.');
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: eventType,
      actor_type: 'system',
      actor_id: 'gubern-owner-quota',
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      payload: { ...fields, at: this.#now().toISOString() },
    });
    await this.sync();
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do estado de quota já sincronizado.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      if (record.event.event_type.startsWith('owner.quota.')) {
        const reason = this.apply(record);
        if (reason !== null) {
          this.#rejections.push(Object.freeze({ sequence: record.sequence, event_type: record.event.event_type, reason }));
        }
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  /** Reaplica um evento no instante gravado; devolve o motivo da rejeição ou `null`. */
  private apply(record: LedgerRecord): string | null {
    const payload = record.event.payload;
    try {
      const profileId = str(payload, 'profile_id');
      const at = new Date(str(payload, 'at'));
      if (!Number.isFinite(at.getTime())) return 'malformed';
      this.#clock = at;
      switch (record.event.event_type) {
        case QUOTA_STARTED_EVENT: {
          const executionId = str(payload, 'execution_id');
          if (typeof payload.automatic !== 'boolean') return 'malformed';
          const decision = this.#gate.recordStart(profileId, str(payload, 'task_id'), executionId, payload.automatic);
          if (!decision.allowed) return 'start_' + decision.reason;
          this.#startedAt.set(executionId, { profile_id: profileId, at_ms: at.getTime() });
          return null;
        }
        case QUOTA_FINISHED_EVENT:
        case QUOTA_ABANDONED_EVENT: {
          const executionId = str(payload, 'execution_id');
          this.#gate.recordFinish(profileId, executionId);
          this.#startedAt.delete(executionId);
          return null;
        }
        case QUOTA_EXHAUSTED_EVENT: {
          const resetAt = payload.reset_at;
          const source = payload.source;
          if (!(resetAt === null || typeof resetAt === 'string') || (source !== 'runtime' && source !== 'operator')) return 'malformed';
          this.#gate.reportExhausted(profileId, resetAt, source);
          return null;
        }
        case QUOTA_PAUSED_EVENT:
          this.#gate.pause(profileId, str(payload, 'actor'));
          return null;
        case QUOTA_RESUMED_EVENT:
          this.#gate.resume(profileId, str(payload, 'actor'));
          return null;
        case QUOTA_HUMAN_TURN_EVENT:
          this.#gate.recordHumanTurn(profileId, str(payload, 'task_id'), str(payload, 'actor'));
          return null;
        default:
          return 'unknown_event';
      }
    } catch {
      return 'invalid';
    }
  }
}
