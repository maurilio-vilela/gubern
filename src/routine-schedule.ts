/**
 * GUB-022 Fatia 1 — agenda de rotinas com fuso IANA (docs/57 §4).
 *
 * Cron estrito de 5 campos (minuto, hora, dia do mês, mês, dia da semana): `*`, números, listas,
 * intervalos e passos; sem segundos, nomes, `L`, `W`, `#` ou `?`. Dia do mês e dia da semana
 * restritos ao mesmo tempo combinam por OU (semântica clássica do cron). O horário é sempre o
 * relógio de parede do fuso da rotina (o do tenant), nunca o do host.
 *
 * Horário de verão: um horário que não existe no dia da mudança (salto para frente) não dispara
 * naquele dia; um horário que se repete (volta do relógio) dispara só na primeira ocorrência.
 * Implementação própria (clean-room) sobre `Intl.DateTimeFormat`, sem dependência externa.
 */

export interface CronSchedule {
  readonly expression: string;
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly days_of_month: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly days_of_week: ReadonlySet<number>;
  readonly dom_restricted: boolean;
  readonly dow_restricted: boolean;
}

const FIELDS: readonly (readonly [string, number, number])[] = [
  ['minuto', 0, 59],
  ['hora', 0, 23],
  ['dia do mês', 1, 31],
  ['mês', 1, 12],
  ['dia da semana', 0, 7],
];
const MAX_EXPRESSION = 128;
/** Horizonte de busca do próximo disparo: 366 dias. Agenda sem disparo nesse intervalo devolve `null`. */
export const NEXT_RUN_HORIZON_MS = 366 * 24 * 60 * 60 * 1000;
const MINUTE = 60_000;

function parseField(text: string, name: string, min: number, max: number): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const match = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!match) throw new Error(`Campo ${name} inválido: ${part}.`);
    const step = match[2] === undefined ? 1 : Number(match[2]);
    let from = min;
    let to = max;
    if (match[1] !== '*') {
      const [a, b] = match[1]!.split('-').map(Number);
      from = a!;
      to = b ?? (match[2] === undefined ? a! : max);
    }
    if (step < 1 || from < min || to > max || from > to) throw new Error(`Campo ${name} fora da faixa: ${part}.`);
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values;
}

export function parseCron(expression: string): CronSchedule {
  if (typeof expression !== 'string' || expression.length > MAX_EXPRESSION) throw new Error('Expressão cron inválida.');
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('Cron precisa de exatamente 5 campos.');
  const [minutes, hours, dom, months, dow] = parts.map((part, index) => parseField(part, ...FIELDS[index]!));
  if (dow!.has(7)) { dow!.delete(7); dow!.add(0); }
  return Object.freeze({
    expression: parts.join(' '),
    minutes: minutes!,
    hours: hours!,
    days_of_month: dom!,
    months: months!,
    days_of_week: dow!,
    dom_restricted: parts[2] !== '*',
    dow_restricted: parts[4] !== '*',
  });
}

/** Valida um fuso IANA (ex.: `America/Sao_Paulo`); recusa abreviações e deslocamentos fixos. */
export function assertTimeZone(timeZone: string): void {
  if (typeof timeZone !== 'string' || (timeZone !== 'UTC' && !/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2}$/.test(timeZone))) {
    throw new Error('Fuso horário inválido.');
  }
  try { new Intl.DateTimeFormat('en-US', { timeZone }); }
  catch { throw new Error('Fuso horário desconhecido.'); }
}

/** Maior instante representável por `Date` (contrato da plataforma, não uma data de negócio). */
const MAX_DATE_MS = 8_640_000_000_000_000;

/**
 * Superfície direta (C7-13): instantes e agendas estruturalmente impossíveis falham fechados com
 * erro estável em português — nunca `RangeError`/`TypeError` cru do `Intl`/`Date` nem coerção de
 * tipos via `new Date(valor)` / `Number.isFinite` frouxo.
 */
function assertInstantMs(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < -MAX_DATE_MS || value > MAX_DATE_MS) {
    throw new Error('Instante inválido.');
  }
}

const FIELD_RANGES: readonly (readonly [number, number])[] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

function assertScheduleShape(schedule: unknown): asserts schedule is CronSchedule {
  const candidate = schedule as Partial<CronSchedule> | null;
  const sets = [candidate?.minutes, candidate?.hours, candidate?.days_of_month, candidate?.months, candidate?.days_of_week];
  const ok = typeof schedule === 'object' && schedule !== null && !Array.isArray(schedule)
    && sets.every((set, index) => set instanceof Set && set.size > 0
      && [...set].every((item) => Number.isSafeInteger(item) && item >= FIELD_RANGES[index]![0] && item <= FIELD_RANGES[index]![1]))
    && typeof candidate?.dom_restricted === 'boolean' && typeof candidate?.dow_restricted === 'boolean';
  if (!ok) throw new Error('Agenda inválida para a rotina.');
}

export interface WallClock {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const WEEKDAYS: Readonly<Record<string, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Relógio de parede de um instante num fuso. */
export function wallClock(instantMs: number, timeZone: string): WallClock {
  assertInstantMs(instantMs);
  assertTimeZone(timeZone);
  return wallClockUnchecked(instantMs, timeZone);
}

function wallClockUnchecked(instantMs: number, timeZone: string): WallClock {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', weekday: 'short',
    });
    formatters.set(timeZone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(instantMs))) parts[part.type] = part.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), weekday: WEEKDAYS[parts.weekday!]!,
  };
}

function dayMatches(schedule: CronSchedule, clock: WallClock): boolean {
  if (!schedule.months.has(clock.month)) return false;
  const dom = schedule.days_of_month.has(clock.day);
  const dow = schedule.days_of_week.has(clock.weekday);
  if (schedule.dom_restricted && schedule.dow_restricted) return dom || dow;
  return dom && dow;
}

function sameWall(a: WallClock, b: WallClock): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;
}

/**
 * Próximo disparo estritamente depois de `afterMs`, em ms UTC (minuto cheio), ou `null` se não houver
 * nenhum dentro do horizonte (ex.: `0 0 31 2 *`).
 */
export function nextRun(schedule: CronSchedule, timeZone: string, afterMs: number): number | null {
  assertScheduleShape(schedule);
  assertTimeZone(timeZone);
  assertInstantMs(afterMs);
  let candidate = Math.floor(afterMs / MINUTE) * MINUTE + MINUTE;
  const limit = Math.min(afterMs + NEXT_RUN_HORIZON_MS, MAX_DATE_MS);
  while (candidate <= limit) {
    const clock = wallClockUnchecked(candidate, timeZone);
    if (!dayMatches(schedule, clock)) {
      candidate += ((23 - clock.hour) * 60 + (60 - clock.minute)) * MINUTE;
      continue;
    }
    if (!schedule.hours.has(clock.hour)) {
      candidate += (60 - clock.minute) * MINUTE;
      continue;
    }
    if (!schedule.minutes.has(clock.minute)) {
      candidate += MINUTE;
      continue;
    }
    // Volta do relógio: o mesmo horário de parede já ocorreu na última hora; dispara só na primeira vez.
    const repeated = [30, 60, 90, 120].some((back) => candidate - back * MINUTE >= -MAX_DATE_MS
      && sameWall(wallClockUnchecked(candidate - back * MINUTE, timeZone), clock));
    if (!repeated) return candidate;
    candidate += MINUTE;
  }
  return null;
}

/** Disparos no intervalo `(fromMs, toMs]`, até `max` (para detectar disparos perdidos). */
export function runsBetween(schedule: CronSchedule, timeZone: string, fromMs: number, toMs: number, max = 1_000): readonly number[] {
  assertScheduleShape(schedule);
  assertTimeZone(timeZone);
  assertInstantMs(fromMs);
  assertInstantMs(toMs);
  if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 0) throw new Error('Limite de disparos inválido.');
  const runs: number[] = [];
  let cursor = fromMs;
  while (runs.length < max) {
    const next = nextRun(schedule, timeZone, cursor);
    if (next === null || next > toMs) break;
    runs.push(next);
    cursor = next;
  }
  return runs;
}
