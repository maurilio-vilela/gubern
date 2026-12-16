import { createHash } from 'node:crypto';
import { runsBetween, wallClock, type CronSchedule } from './routine-schedule.js';

/**
 * GUB-022 Fatia 1 — guardas puras de rotina (docs/57 §5).
 *
 * Regras adaptadas (clean-room) de rotinas já validadas em produção por outro agente (dossiê
 * `refs/abacusai-bot-gubern-dossier.md` §4.3), com as inversões do GUBERN: limite de rotinas criadas
 * por agente é bloqueante, pausa e retomada são registradas, e o fuso é sempre o da rotina.
 */

export const ROUTINE_FAILURES_BEFORE_PAUSE = 3;
export const ROUTINE_RUN_TIMEOUT_MS = 30 * 60_000;
export const CATCH_UP_MAX_AGE_MS = 24 * 60 * 60_000;
export const CATCH_UP_MIN_LEAD_MS = 30 * 60_000;
export const MIN_AGENT_ROUTINE_INTERVAL_MS = 10 * 60_000;

export type RoutineRunOutcome = 'succeeded' | 'failed' | 'timed_out' | 'skipped_overlap' | 'cancelled';

export interface RoutineRunSummary {
  readonly scheduled_at_ms: number;
  readonly outcome: RoutineRunOutcome;
}

/** Chave de idempotência de um disparo: a mesma rotina no mesmo instante agendado é uma única tarefa. */
export function routineRunKey(routineId: string, scheduledAtMs: number): string {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(routineId) || !Number.isSafeInteger(scheduledAtMs) || scheduledAtMs % 60_000 !== 0) {
    throw new Error('Rotina ou instante inválido para a chave de disparo.');
  }
  const digest = createHash('sha256').update(routineId + '\n' + scheduledAtMs).digest('hex').slice(0, 24);
  return `routine-run-${digest}`;
}

/**
 * Pausa automática depois de N falhas seguidas (timeout conta como falha). Disparos pulados por
 * sobreposição e cancelados não contam nem zeram; um sucesso zera. Só considera execuções depois da
 * última retomada humana.
 */
export function shouldPauseAfterFailures(runs: readonly RoutineRunSummary[], resumedAtMs: number | null = null): boolean {
  let consecutive = 0;
  for (const run of [...runs].sort((a, b) => b.scheduled_at_ms - a.scheduled_at_ms)) {
    if (resumedAtMs !== null && run.scheduled_at_ms <= resumedAtMs) break;
    if (run.outcome === 'succeeded') break;
    if (run.outcome === 'failed' || run.outcome === 'timed_out') consecutive += 1;
    if (consecutive >= ROUTINE_FAILURES_BEFORE_PAUSE) return true;
  }
  return false;
}

/** Um disparo encontra outro da mesma rotina em andamento: pula (registra `skipped_overlap`), nunca empilha. */
export function overlapDecision(runningSince: number | null, nowMs: number): 'start' | 'skip' | 'timed_out_previous' {
  if (runningSince === null) return 'start';
  return nowMs - runningSince >= ROUTINE_RUN_TIMEOUT_MS ? 'timed_out_previous' : 'skip';
}

/**
 * Recuperação de disparos perdidos (host desligado ou CP reiniciado): só o mais recente, se tiver no
 * máximo 24 h e o próximo disparo não estiver a menos de 30 min. Nunca reexecuta uma rajada.
 */
export function catchUpRun(
  schedule: CronSchedule,
  timeZone: string,
  lastFiredMs: number,
  nowMs: number,
  nextMs: number | null,
): number | null {
  const fromMs = Math.max(lastFiredMs, nowMs - CATCH_UP_MAX_AGE_MS);
  const missed = runsBetween(schedule, timeZone, fromMs, nowMs, 10_000);
  const latest = missed.at(-1);
  if (latest === undefined || latest <= lastFiredMs) return null;
  if (nextMs !== null && nextMs - nowMs < CATCH_UP_MIN_LEAD_MS) return null;
  return latest;
}

/**
 * Rotina criada por agente: intervalo mínimo entre disparos é bloqueante (o agente não consegue criar
 * uma rotina que dispare a cada minuto e consuma a quota do dono).
 */
export function agentRoutineAllowed(schedule: CronSchedule, timeZone: string, fromMs: number): boolean {
  const runs = runsBetween(schedule, timeZone, fromMs, fromMs + 7 * 24 * 60 * 60_000, 2_000);
  for (let i = 1; i < runs.length; i += 1) {
    if (runs[i]! - runs[i - 1]! < MIN_AGENT_ROUTINE_INTERVAL_MS) return false;
  }
  return true;
}

export interface QuietHours {
  /** `HH:MM` no fuso da rotina. */
  readonly start: string;
  readonly end: string;
}

function minutesOf(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) throw new Error(`Horário inválido: ${hhmm}.`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Horário silencioso no fuso do tenant: alertas não urgentes esperam. `start > end` cruza a
 * meia-noite; limites iguais nunca silenciam. Não afeta pedidos de aprovação L3/L4, que expiram.
 */
export function isQuietAt(quiet: QuietHours | null, timeZone: string, instantMs: number): boolean {
  if (quiet === null) return false;
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  if (start === end) return false;
  const clock = wallClock(instantMs, timeZone);
  const now = clock.hour * 60 + clock.minute;
  return start < end ? now >= start && now < end : now >= start || now < end;
}
