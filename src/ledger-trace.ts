import type { LedgerRecord } from './event-ledger.js';

// Tracing local por `correlation_id` (GUB-017, Frente 54): projeção pura e
// somente leitura sobre os registros já verificados pela cadeia por
// `readEventLedger` — nunca lê nem escreve o arquivo, nunca grava evento e
// nunca copia payload ou conteúdo para a saída. Eventos sem
// `correlation_id` nunca são incluídos por inferência: a seleção é igualdade
// exata com o identificador solicitado, preservando a ordem do ledger. A
// duração é derivada dos `recorded_at` já persistidos (primeiro e último
// evento correspondente, em ordem de sequência), nunca medida de relógio;
// sem dois timestamps válidos e não decrescentes, a duração é `null`.

export interface LedgerTraceEvent {
  readonly sequence: number;
  readonly event_type: string;
  readonly occurred_at: string;
  readonly recorded_at: string;
  readonly workspace_id?: string;
  readonly actor: { readonly type: string; readonly id: string };
}

export interface LedgerCorrelationTrace {
  readonly correlation_id: string;
  readonly events_checked: number;
  readonly total_events: number;
  readonly first_recorded_at: string | null;
  readonly last_recorded_at: string | null;
  readonly duration_seconds: number | null;
  readonly workspaces: readonly string[];
  readonly counts_by_event_type: Readonly<Record<string, number>>;
  readonly counts_by_workspace: Readonly<Record<string, number>>;
  readonly counts_by_actor: Readonly<Record<string, number>>;
  readonly events: readonly LedgerTraceEvent[];
  readonly read_only: true;
}

// Mesmas regras de identificador gravadas por `appendLedgerEvent`
// (`validateIdentifier` em `event-ledger.ts`): não vazio, sem espaços nas
// bordas, no máximo 128 caracteres e sem controles.
export function validateLedgerCorrelationId(correlationId: string): void {
  if (!correlationId || correlationId.trim() !== correlationId
    || correlationId.length > 128 || /[\u0000-\u001f]/.test(correlationId)) {
    throw new Error('Correlation ID inválido para ledger trace.');
  }
}

function countBy(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sorted: Record<string, number> = {};
  for (const key of [...counts.keys()].sort()) sorted[key] = counts.get(key)!;
  return sorted;
}

export function evaluateLedgerCorrelationTrace(
  records: readonly LedgerRecord[],
  correlationId: string,
): LedgerCorrelationTrace {
  validateLedgerCorrelationId(correlationId);
  const events: LedgerTraceEvent[] = [];
  for (const record of records) {
    const event = record.event;
    if (event.correlation_id !== correlationId) continue;
    events.push({
      sequence: record.sequence,
      event_type: event.event_type,
      occurred_at: event.occurred_at,
      recorded_at: event.recorded_at,
      ...(typeof event.workspace_id === 'string' && event.workspace_id.length > 0
        ? { workspace_id: event.workspace_id } : {}),
      actor: { type: event.actor.type, id: event.actor.id },
    });
  }

  const first = events[0];
  const last = events.at(-1);
  const firstMs = first !== undefined && Number.isFinite(Date.parse(first.recorded_at))
    ? Date.parse(first.recorded_at) : null;
  const lastMs = last !== undefined && Number.isFinite(Date.parse(last.recorded_at))
    ? Date.parse(last.recorded_at) : null;
  const durationSeconds = firstMs !== null && lastMs !== null && lastMs >= firstMs
    ? (lastMs - firstMs) / 1000 : null;

  const workspaces = [...new Set(
    events.flatMap((event) => (event.workspace_id !== undefined ? [event.workspace_id] : [])),
  )].sort();

  return {
    correlation_id: correlationId,
    events_checked: records.length,
    total_events: events.length,
    first_recorded_at: firstMs !== null ? first!.recorded_at : null,
    last_recorded_at: lastMs !== null ? last!.recorded_at : null,
    duration_seconds: durationSeconds,
    workspaces,
    counts_by_event_type: countBy(events.map((event) => event.event_type)),
    counts_by_workspace: countBy(events.map((event) => event.workspace_id ?? 'unscoped')),
    counts_by_actor: countBy(events.map((event) => event.actor.type + ':' + event.actor.id)),
    events,
    read_only: true,
  };
}
