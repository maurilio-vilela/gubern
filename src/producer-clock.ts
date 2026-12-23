// ADR-0053 Fase 0 (C8-25/C8-26/C8-27): par declarado × local e classes de relógio.
// O desvio é exibido, nunca corrigido: nenhum timestamp alheio é reescrito e a
// tolerância é escolha explícita do avaliador — sem valor universal presumido.
// Sem tolerância declarada a classe é `clock_unverified` (o juízo não é fingido).

export type ClockClassification = 'clock_ok' | 'future-dated' | 'clock_unverified';

// Fase 0 nomeou `producer_unverified` para tudo o que existe. Fase 1 (ADR-0053
// §1/§4, C8-28/C8-29) introduziu `producer_declared` (atribuição nomeada sem
// verificação). Fase 2 (AG-11..AG-13, aprovação do operador em 2026-12-22)
// acrescentou `producer_verified` e `producer_revoked`, emitidos exclusivamente
// pela verificação criptográfica Ed25519 contra o registro de produtores
// (`verifyBridgePackageSignature`), nunca por `producerClassificationFor`.
export type ProducerClassification =
  | 'producer_unverified'
  | 'producer_declared'
  | 'producer_verified'
  | 'producer_revoked';

export const PRODUCER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const INVALID_PRODUCER_ID = 'Produtor declarado inválido.';

/** Ausente é ausência honesta (undefined); presente confere como string exata. */
export function validateProducerId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !PRODUCER_ID_PATTERN.test(value)) {
    throw new Error(INVALID_PRODUCER_ID);
  }
  return value;
}

export function producerClassificationFor(producerId: string | undefined): ProducerClassification {
  if (producerId === undefined) return 'producer_unverified';
  // C9-06: valor presente precisa ser um produtor declarado válido — qualquer
  // outro (null, vazio, formato hostil) falha fechado em vez de projetar
  // `producer_declared` para uma atribuição que não foi validada.
  validateProducerId(producerId);
  return 'producer_declared';
}

export const MAX_CLOCK_TOLERANCE_SECONDS = 31_536_000;

export const INVALID_CLOCK_INPUT = 'Relógio declarado ou referência local inválida para classificação.';
export const INVALID_CLOCK_TOLERANCE = 'Tolerância de desvio de relógio inválida.';

export interface DeclaredClockObservation {
  readonly declared_at: string;
  readonly evaluated_at: string;
  /** Declarado − local, em segundos inteiros (truncado em direção a zero). */
  readonly deviation_seconds: number;
  readonly clock_tolerance_seconds: number | null;
  readonly clock_classification: ClockClassification;
}

export function validateClockToleranceSeconds(value: unknown): number | null {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0
    || value > MAX_CLOCK_TOLERANCE_SECONDS) {
    throw new Error(INVALID_CLOCK_TOLERANCE);
  }
  return value;
}

// C9-06: o instante declarado precisa ser inequívoco entre avaliadores —
// ISO com zona explícita (`Z` ou offset ±HH:MM) ou date-only (UTC por
// especificação). Sem zona, `Date.parse` interpretaria o valor no fuso local
// do processo avaliador, e o desvio/a classe projetados dependeriam do host
// que lê, não do que o produtor declarou. Componentes impossíveis (30 de
// fevereiro) são recusados pelo round-trip, nunca rolados em silêncio.
const DECLARED_INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2}))?$/;

export function parseUnambiguousInstantMs(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = DECLARED_INSTANT_PATTERN.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fractionText, zoneText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = hourText === undefined ? 0 : Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);
  const millisecond = fractionText === undefined ? 0 : Number((fractionText + '000').slice(0, 3));
  let offsetMinutes = 0;
  if (zoneText !== undefined && zoneText !== 'Z') {
    const offsetHour = Number(zoneText.slice(1, 3));
    const offsetMinute = Number(zoneText.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) return null;
    offsetMinutes = (zoneText.startsWith('-') ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  }
  const wall = new Date(0);
  wall.setUTCFullYear(year, month - 1, day);
  wall.setUTCHours(hour, minute, second, millisecond);
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day
    || wall.getUTCHours() !== hour || wall.getUTCMinutes() !== minute || wall.getUTCSeconds() !== second) {
    return null;
  }
  const instant = wall.getTime() - offsetMinutes * 60_000;
  return Number.isFinite(instant) ? instant : null;
}

export function classifyDeclaredClock(
  declaredAt: unknown,
  localNow: unknown,
  toleranceSeconds?: number,
): DeclaredClockObservation {
  const tolerance = validateClockToleranceSeconds(toleranceSeconds);
  if (!(localNow instanceof Date) || !Number.isFinite(localNow.getTime())) {
    throw new Error(INVALID_CLOCK_INPUT);
  }
  const declaredMs = parseUnambiguousInstantMs(declaredAt);
  if (declaredMs === null) throw new Error(INVALID_CLOCK_INPUT);
  const localMs = localNow.getTime();
  const truncated = Math.trunc((declaredMs - localMs) / 1000);
  return {
    declared_at: declaredAt as string,
    evaluated_at: localNow.toISOString(),
    deviation_seconds: truncated === 0 ? 0 : truncated,
    clock_tolerance_seconds: tolerance,
    clock_classification: tolerance === null
      ? 'clock_unverified'
      : declaredMs - localMs > tolerance * 1000 ? 'future-dated' : 'clock_ok',
  };
}
