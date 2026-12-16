import type { OwnerRuntimeProfile } from './owner-runtime-profile.js';

/**
 * GUB-008 Fatia 3 — controle local de quota do perfil de assinatura do dono (ADR-0039, docs/51 §3).
 *
 * A quota real da assinatura é opaca e compartilhada com o uso interativo do dono. Este controle
 * não tenta adivinhá-la: aplica tetos declarados pelo operador por janela de tempo, a concorrência
 * e o teto de turnos automáticos do perfil, e uma pausa explícita quando o runtime (ou o operador)
 * sinaliza que a quota acabou. Nunca sugere outro perfil, conta ou chave de API: esgotou, pausa.
 */

export interface QuotaWindow {
  readonly window_id: string;
  readonly window_ms: number;
  readonly max_executions: number;
}

export type QuotaDecisionReason =
  | 'allowed'
  | 'unknown_profile'
  | 'paused_quota_exhausted'
  | 'paused_by_operator'
  | 'window_ceiling'
  | 'concurrency_limit'
  | 'auto_turn_cap';

export interface QuotaDecision {
  readonly allowed: boolean;
  readonly reason: QuotaDecisionReason;
  readonly window_id: string | null;
  /** Momento a partir do qual vale tentar de novo; null quando depende do operador. */
  readonly retry_after: string | null;
}

export interface QuotaAuditEvent {
  readonly sequence: number;
  readonly at: string;
  readonly profile_id: string;
  readonly event: 'start' | 'finish' | 'deny' | 'exhausted' | 'pause' | 'resume' | 'auto_turn' | 'human_turn';
  readonly reason: QuotaDecisionReason | null;
  readonly execution_id: string | null;
  readonly task_id: string | null;
  readonly actor: string | null;
}

export interface OwnerQuotaGateOptions {
  readonly now?: () => Date;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;

interface ProfileState {
  readonly profile: OwnerRuntimeProfile;
  readonly windows: readonly QuotaWindow[];
  readonly starts: number[];
  readonly running: Map<string, string>;
  readonly autoTurns: Map<string, number>;
  pause: { readonly kind: 'quota' | 'operator'; readonly until_ms: number | null } | null;
}

function validWindows(windows: unknown): windows is QuotaWindow[] {
  return Array.isArray(windows) && windows.length >= 1 && windows.length <= 4
    && windows.every((w) => typeof w === 'object' && w !== null
      && Object.keys(w).length === 3 && ID.test((w as QuotaWindow).window_id)
      && Number.isInteger((w as QuotaWindow).window_ms) && (w as QuotaWindow).window_ms >= 60_000
      && (w as QuotaWindow).window_ms <= MAX_WINDOW_MS
      && Number.isInteger((w as QuotaWindow).max_executions) && (w as QuotaWindow).max_executions >= 1
      && (w as QuotaWindow).max_executions <= 10_000)
    && new Set(windows.map((w) => (w as QuotaWindow).window_id)).size === windows.length;
}

export class OwnerQuotaGate {
  readonly #now: () => Date;
  readonly #profiles = new Map<string, ProfileState>();
  readonly #audit: QuotaAuditEvent[] = [];

  public constructor(options: OwnerQuotaGateOptions = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  public get auditLog(): readonly QuotaAuditEvent[] {
    return Object.freeze([...this.#audit]);
  }

  /** Registra o perfil com os tetos por janela declarados pelo operador (ex.: 5 h e 7 dias). */
  public register(profile: OwnerRuntimeProfile, windows: readonly QuotaWindow[]): void {
    if (this.#profiles.has(profile.id)) throw new Error('Perfil já registrado.');
    if (!validWindows(windows)) throw new Error('Janelas de quota inválidas.');
    this.#profiles.set(profile.id, {
      profile,
      windows: Object.freeze(windows.map((w) => Object.freeze({ ...w }))),
      starts: [],
      running: new Map(),
      autoTurns: new Map(),
      pause: null,
    });
  }

  /** Se a execução está registrada como em andamento no perfil. */
  public isRunning(profileId: string, executionId: string): boolean {
    return this.#profiles.get(profileId)?.running.has(executionId) ?? false;
  }

  /** Decide se uma nova execução pode começar. `automatic` = turno sem humano no meio. */
  public canStart(profileId: string, taskId: string, automatic: boolean): QuotaDecision {
    const now = this.#now();
    const state = this.#profiles.get(profileId);
    if (!state || !ID.test(taskId)) return this.decide(profileId, 'unknown_profile', null, null, now, taskId);
    const nowMs = now.getTime();

    if (state.pause) {
      if (state.pause.until_ms !== null && state.pause.until_ms <= nowMs) {
        state.pause = null;
        this.log(profileId, 'resume', null, null, null, 'quota-window', now);
      } else {
        const reason = state.pause.kind === 'quota' ? 'paused_quota_exhausted' : 'paused_by_operator';
        const retry = state.pause.until_ms === null ? null : new Date(state.pause.until_ms).toISOString();
        return this.decide(profileId, reason, null, retry, now, taskId);
      }
    }
    if (state.running.size >= state.profile.limits.max_concurrency) {
      return this.decide(profileId, 'concurrency_limit', null, null, now, taskId);
    }
    if (automatic && (state.autoTurns.get(taskId) ?? 0) >= state.profile.limits.max_auto_turns) {
      return this.decide(profileId, 'auto_turn_cap', null, null, now, taskId);
    }
    for (const window of state.windows) {
      const inside = state.starts.filter((at) => at > nowMs - window.window_ms);
      if (inside.length >= window.max_executions) {
        const oldest = Math.min(...inside);
        return this.decide(profileId, 'window_ceiling', window.window_id, new Date(oldest + window.window_ms).toISOString(), now, taskId);
      }
    }
    return Object.freeze({ allowed: true, reason: 'allowed', window_id: null, retry_after: null });
  }

  /** Marca o início; exige uma decisão `allowed` imediatamente anterior para a mesma tarefa. */
  public recordStart(profileId: string, taskId: string, executionId: string, automatic: boolean): QuotaDecision {
    const decision = this.canStart(profileId, taskId, automatic);
    if (!decision.allowed) return decision;
    const state = this.#profiles.get(profileId)!;
    if (!ID.test(executionId) || state.running.has(executionId)) throw new Error('Execution ID inválido ou repetido.');
    const now = this.#now();
    const nowMs = now.getTime();
    const horizon = Math.max(...state.windows.map((w) => w.window_ms));
    for (let i = state.starts.length - 1; i >= 0; i -= 1) {
      if (state.starts[i]! <= nowMs - horizon) state.starts.splice(i, 1);
    }
    state.starts.push(nowMs);
    state.running.set(executionId, taskId);
    if (automatic) {
      state.autoTurns.set(taskId, (state.autoTurns.get(taskId) ?? 0) + 1);
      this.log(profileId, 'auto_turn', null, executionId, taskId, null, now);
    }
    this.log(profileId, 'start', 'allowed', executionId, taskId, null, now);
    return decision;
  }

  public recordFinish(profileId: string, executionId: string): void {
    const state = this.#profiles.get(profileId);
    if (!state || !state.running.has(executionId)) throw new Error('Execução desconhecida.');
    const taskId = state.running.get(executionId)!;
    state.running.delete(executionId);
    this.log(profileId, 'finish', null, executionId, taskId, null, this.#now());
  }

  /** Uma intervenção humana na tarefa zera a cadeia de turnos automáticos. */
  public recordHumanTurn(profileId: string, taskId: string, actor: string): void {
    const state = this.#profiles.get(profileId);
    if (!state || !ID.test(taskId) || !ID.test(actor)) throw new Error('Perfil, tarefa ou ator inválido.');
    state.autoTurns.delete(taskId);
    this.log(profileId, 'human_turn', null, null, taskId, actor, this.#now());
  }

  /**
   * Quota esgotada, sinalizada pelo runtime ou pelo operador. Sem `resetAt` conhecido, a pausa só
   * termina por `resume` do operador. Nunca aciona fallback para outra conta, perfil ou chave.
   */
  public reportExhausted(profileId: string, resetAt: string | null, source: 'runtime' | 'operator'): void {
    const state = this.#profiles.get(profileId);
    if (!state) throw new Error('Perfil desconhecido.');
    const now = this.#now();
    let until: number | null = null;
    if (resetAt !== null) {
      until = Date.parse(resetAt);
      if (!Number.isFinite(until) || until <= now.getTime() || until - now.getTime() > MAX_WINDOW_MS) {
        throw new Error('resetAt inválido.');
      }
    }
    const current = state.pause?.kind === 'quota' ? state.pause.until_ms : undefined;
    // Uma nova sinalização nunca encurta uma pausa já conhecida.
    if (current === null) until = null;
    else if (current !== undefined && until !== null) until = Math.max(until, current);
    state.pause = { kind: 'quota', until_ms: until };
    this.log(profileId, 'exhausted', 'paused_quota_exhausted', null, null, source, now);
  }

  public pause(profileId: string, actor: string): void {
    const state = this.#profiles.get(profileId);
    if (!state || !ID.test(actor)) throw new Error('Perfil ou ator inválido.');
    state.pause = { kind: 'operator', until_ms: null };
    this.log(profileId, 'pause', 'paused_by_operator', null, null, actor, this.#now());
  }

  /** Retomada explícita pelo operador (única saída de pausa sem horário de reset). */
  public resume(profileId: string, actor: string): void {
    const state = this.#profiles.get(profileId);
    if (!state || !ID.test(actor)) throw new Error('Perfil ou ator inválido.');
    state.pause = null;
    this.log(profileId, 'resume', null, null, null, actor, this.#now());
  }

  private decide(
    profileId: string,
    reason: QuotaDecisionReason,
    windowId: string | null,
    retryAfter: string | null,
    now: Date,
    taskId: string,
  ): QuotaDecision {
    this.log(profileId, 'deny', reason, null, ID.test(taskId) ? taskId : null, null, now);
    return Object.freeze({ allowed: false, reason, window_id: windowId, retry_after: retryAfter });
  }

  private log(
    profileId: string,
    event: QuotaAuditEvent['event'],
    reason: QuotaDecisionReason | null,
    executionId: string | null,
    taskId: string | null,
    actor: string | null,
    now: Date,
  ): void {
    this.#audit.push(Object.freeze({
      sequence: this.#audit.length + 1,
      at: now.toISOString(),
      profile_id: ID.test(profileId) ? profileId : 'invalid',
      event,
      reason,
      execution_id: executionId,
      task_id: taskId,
      actor,
    }));
  }
}
