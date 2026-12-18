// ADR-0053 Fase 0 (C8-25/C8-26/C8-27): par declarado × local e classes de relógio.
// O desvio é exibido, nunca corrigido: nenhum timestamp alheio é reescrito e a
// tolerância é escolha explícita do avaliador — sem valor universal presumido.
// Sem tolerância declarada a classe é `clock_unverified` (o juízo não é fingido).

export type ClockClassification = 'clock_ok' | 'future-dated' | 'clock_unverified';

// Fase 0: nada do que existe hoje é produtor verificado; a Fase 1 amplia o
// conjunto com `producer_declared` (C8-28/C8-29) sem mudar este nome honesto.
export type ProducerClassification = 'producer_unverified';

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

export function classifyDeclaredClock(
  declaredAt: unknown,
  localNow: unknown,
  toleranceSeconds?: number,
): DeclaredClockObservation {
  const tolerance = validateClockToleranceSeconds(toleranceSeconds);
  if (typeof declaredAt !== 'string' || !(localNow instanceof Date)
    || !Number.isFinite(localNow.getTime())) {
    throw new Error(INVALID_CLOCK_INPUT);
  }
  const declaredMs = Date.parse(declaredAt);
  if (!Number.isFinite(declaredMs)) throw new Error(INVALID_CLOCK_INPUT);
  const localMs = localNow.getTime();
  const truncated = Math.trunc((declaredMs - localMs) / 1000);
  return {
    declared_at: declaredAt,
    evaluated_at: localNow.toISOString(),
    deviation_seconds: truncated === 0 ? 0 : truncated,
    clock_tolerance_seconds: tolerance,
    clock_classification: tolerance === null
      ? 'clock_unverified'
      : declaredMs - localMs > tolerance * 1000 ? 'future-dated' : 'clock_ok',
  };
}
