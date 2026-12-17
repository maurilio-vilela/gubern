import { createHash } from 'node:crypto';
import { NEXT_RUN_HORIZON_MS, assertTimeZone, nextRun, runsBetween, wallClock, type CronSchedule } from './routine-schedule.js';

/**
 * GUB-022 Fatia 1 — guardas puras de rotina (docs/57 §5).
 *
 * Regras adaptadas (clean-room) de rotinas já validadas em produção por outro agente (dossiê
 * `refs/abacusai-bot-gubern-dossier.md` §4.3), com as inversões do GUBERN: limite de rotinas criadas
 * por agente é bloqueante, pausa e retomada são registradas, e o fuso é sempre o da rotina.
 *
 * Superfície direta (C6-09): toda entrada estruturalmente impossível falha fechada com erro estável
 * em português — nunca `TypeError`/`RangeError` cru, coerção silenciosa via `String()`/`Number()`,
 * nem guarda suprimida por valor forjado (desfecho desconhecido, próximo disparo `NaN`).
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

const DAY_MS = 24 * 60 * 60_000;
/** Varredura da agenda de agente: cobre o ciclo completo de calendário expressível em cron (≤ 4 anos, inclui 29 fev). */
const AGENT_ROUTINE_SCAN_MS = 1465 * DAY_MS;
/** Disparos limpos consecutivos que encerram a varredura: padrão denso sustentado, configurações se repetem. */
const AGENT_ROUTINE_DENSE_RUNS = 1000;

function assertInstantMs(value: unknown, message = 'Instante inválido.'): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(message);
}

function assertScheduleShape(schedule: unknown): asserts schedule is CronSchedule {
  const candidate = schedule as Partial<CronSchedule> | null;
  const sets = [candidate?.minutes, candidate?.hours, candidate?.days_of_month, candidate?.months, candidate?.days_of_week];
  const ok = typeof schedule === 'object' && schedule !== null && !Array.isArray(schedule)
    && sets.every((set) => set instanceof Set && [...set].every((item) => Number.isSafeInteger(item)))
    && typeof candidate?.dom_restricted === 'boolean' && typeof candidate?.dow_restricted === 'boolean';
  if (!ok) throw new Error('Agenda inválida para a guarda de rotina.');
}

/** Chave de idempotência de um disparo: a mesma rotina no mesmo instante agendado é uma única tarefa. */
export function routineRunKey(routineId: string, scheduledAtMs: number): string {
  if (typeof routineId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(routineId)
    || !Number.isSafeInteger(scheduledAtMs) || scheduledAtMs < 0 || scheduledAtMs % 60_000 !== 0) {
    throw new Error('Rotina ou instante inválido para a chave de disparo.');
  }
  const digest = createHash('sha256').update(routineId + '\n' + scheduledAtMs).digest('hex').slice(0, 24);
  return `routine-run-${digest}`;
}

const OUTCOMES: ReadonlySet<string> = new Set(['succeeded', 'failed', 'timed_out', 'skipped_overlap', 'cancelled']);
/** Desempate canônico no mesmo instante: falha antes de sucesso, para a decisão não depender da ordem de entrada. */
const OUTCOME_RANK: Readonly<Record<RoutineRunOutcome, number>> = {
  failed: 0, timed_out: 0, cancelled: 1, skipped_overlap: 1, succeeded: 2,
};

/**
 * Pausa automática depois de N falhas seguidas (timeout conta como falha). Disparos pulados por
 * sobreposição e cancelados não contam nem zeram; um sucesso zera. Só considera execuções depois da
 * última retomada humana.
 */
export function shouldPauseAfterFailures(runs: readonly RoutineRunSummary[], resumedAtMs: number | null = null): boolean {
  if (resumedAtMs !== null) assertInstantMs(resumedAtMs, 'Instante de retomada inválido.');
  if (!Array.isArray(runs)) throw new Error('Execuções inválidas para a pausa automática.');
  const summaries: RoutineRunSummary[] = runs.map((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error('Execução inválida para a pausa automática.');
    }
    assertInstantMs(entry.scheduled_at_ms, 'Execução inválida para a pausa automática.');
    if (typeof entry.outcome !== 'string' || !OUTCOMES.has(entry.outcome)) {
      throw new Error('Desfecho de execução inválido.');
    }
    return entry;
  });
  let consecutive = 0;
  const ordered = [...summaries].sort((a, b) =>
    (b.scheduled_at_ms - a.scheduled_at_ms) || (OUTCOME_RANK[a.outcome] - OUTCOME_RANK[b.outcome]));
  for (const run of ordered) {
    if (resumedAtMs !== null && run.scheduled_at_ms <= resumedAtMs) break;
    if (run.outcome === 'succeeded') break;
    if (run.outcome === 'failed' || run.outcome === 'timed_out') consecutive += 1;
    if (consecutive >= ROUTINE_FAILURES_BEFORE_PAUSE) return true;
  }
  return false;
}

/** Um disparo encontra outro da mesma rotina em andamento: pula (registra `skipped_overlap`), nunca empilha. */
export function overlapDecision(runningSince: number | null, nowMs: number): 'start' | 'skip' | 'timed_out_previous' {
  assertInstantMs(nowMs);
  if (runningSince === null) return 'start';
  assertInstantMs(runningSince);
  // Relógio voltando (nowMs < runningSince) cai em `skip`: nunca inicia por cima nem vence por timeout.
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
  assertScheduleShape(schedule);
  assertInstantMs(lastFiredMs);
  assertInstantMs(nowMs);
  if (nextMs !== null) assertInstantMs(nextMs);
  // `runsBetween` é `(from, to]`; recuar 1 ms inclui o slot exatamente no limite de 24 h sem reabrir `lastFiredMs`.
  const fromMs = Math.max(lastFiredMs, nowMs - CATCH_UP_MAX_AGE_MS);
  const missed = runsBetween(schedule, timeZone, fromMs - 1, nowMs, 10_000);
  const latest = missed.at(-1);
  if (latest === undefined || latest <= lastFiredMs || latest < nowMs - CATCH_UP_MAX_AGE_MS) return null;
  if (nextMs !== null && nextMs - nowMs < CATCH_UP_MIN_LEAD_MS) return null;
  return latest;
}

/**
 * Rotina criada por agente: intervalo mínimo entre disparos é bloqueante (o agente não consegue criar
 * uma rotina que dispare a cada minuto e consuma a quota do dono).
 *
 * A varredura cobre um ciclo de calendário completo (1465 dias), não só a semana inicial: rajadas que
 * só ocorrem em datas específicas (dia 1, 1º de janeiro, 29 de fevereiro) não escapam por ficarem fora
 * da primeira semana. Padrões densos sustentados encerram após 1000 disparos limpos consecutivos —
 * nesse ponto as configurações de horário já se repetiram na agenda avaliada.
 */
export function agentRoutineAllowed(schedule: CronSchedule, timeZone: string, fromMs: number): boolean {
  assertScheduleShape(schedule);
  assertInstantMs(fromMs);
  const horizonMs = fromMs + AGENT_ROUTINE_SCAN_MS;
  let cursor = fromMs;
  let previous: number | null = null;
  let scanned = 0;
  for (;;) {
    const next = nextRun(schedule, timeZone, cursor);
    if (next === null) {
      // `nextRun` busca só 366 dias por chamada; sem saltar, um disparo a mais de 366 dias (ex.: 29 fev)
      // ficaria invisível. O salto é seguro: nada existe em `(cursor, cursor + horizonte]`.
      cursor += NEXT_RUN_HORIZON_MS;
      if (cursor >= horizonMs) return true;
      continue;
    }
    if (next > horizonMs) return true;
    if (previous !== null && next - previous < MIN_AGENT_ROUTINE_INTERVAL_MS) return false;
    previous = next;
    cursor = next;
    scanned += 1;
    if (scanned >= AGENT_ROUTINE_DENSE_RUNS) return true;
  }
}

export interface QuietHours {
  /** `HH:MM` no fuso da rotina. */
  readonly start: string;
  readonly end: string;
}

function minutesOf(hhmm: unknown): number {
  const match = typeof hhmm === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm) : null;
  if (!match) throw new Error('Horário inválido.');
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Horário silencioso no fuso da rotina: alertas não urgentes esperam. `start > end` cruza a
 * meia-noite; limites iguais nunca silenciam. Não afeta pedidos de aprovação L3/L4, que expiram.
 */
export function isQuietAt(quiet: QuietHours | null, timeZone: string, instantMs: number): boolean {
  if (quiet === null) return false;
  if (typeof quiet !== 'object' || Array.isArray(quiet)) throw new Error('Horário silencioso inválido.');
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  if (start === end) return false;
  assertTimeZone(timeZone);
  assertInstantMs(instantMs);
  const clock = wallClock(instantMs, timeZone);
  const now = clock.hour * 60 + clock.minute;
  return start < end ? now >= start && now < end : now >= start || now < end;
}
