import type {
  ContextBridgeWorkRequestPlanRecord,
  ContextBridgeWorkRequestRecord,
  ContextBridgeWorkRequestReviewRecord,
} from './context-bridge-work-request.js';
import { CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE } from './context-bridge-work-request.js';
import type { LedgerRecord } from './event-ledger.js';
import type {
  RouteBudgetConsumptionRecord,
  RouteBudgetRefundRecord,
  RouteBudgetReleaseRecord,
  RouteBudgetReservationRecord,
} from './route-budget-reservation.js';
import {
  ROUTE_CONSUMPTION_EVENT_TYPE,
  ROUTE_REFUND_EVENT_TYPE,
  ROUTE_RELEASE_EVENT_TYPE,
  ROUTE_RESERVATION_EVENT_TYPE,
} from './route-budget-reservation.js';
import type { TaskPlan } from './task-scheduler.js';

// Diagnóstico local somente leitura de coerência cruzada (GUB-004/GUB-015/
// GUB-017, Frente 102 — C3-5): cruza somente os artefatos locais já
// persistidos e validados pelos seus carregadores — planos
// (`listTaskPlans`), vínculos pedido→plano e decisões do Context Bridge
// (`listContextBridgeWorkRequest*`), reservas/baixas/consumos/estornos de
// orçamento (`listRouteBudget*`) e o Event Ledger já verificado por
// `readEventLedger` — e relata referências órfãs e divergências entre eles
// com códigos estáveis. O avaliador é puro: nunca lê nem escreve disco,
// nunca cria estado, nunca copia objetivo, título, comentário ou payload
// para a saída (somente identificadores e workspaces já persistidos) e
// nunca repara nada; corrupção estrutural de qualquer fonte continua
// falhando fechada nos carregadores antes desta comparação. A lacuna
// plano↔`task.plan.created` permanece propriedade de `ledger gaps`
// (`evaluateAuditGaps`); aqui entram apenas as arestas plano↔vínculo,
// plano↔reserva e artefato↔evento dessas duas superfícies. O filtro de
// workspace, quando presente, é aplicado depois da validação integral das
// fontes, sobre os achados.

export type CoherenceFindingCode =
  | 'bridge_plan_link_missing_request'
  | 'bridge_plan_link_request_pair_mismatch'
  | 'bridge_plan_link_request_fingerprint_mismatch'
  | 'bridge_plan_link_missing_review'
  | 'bridge_plan_link_review_pair_mismatch'
  | 'bridge_plan_link_review_not_accepted'
  | 'bridge_plan_link_review_fingerprint_mismatch'
  | 'bridge_plan_link_missing_plan'
  | 'bridge_plan_link_plan_workspace_mismatch'
  | 'bridge_plan_link_missing_ledger_event'
  | 'bridge_review_missing_request'
  | 'bridge_plan_created_event_without_link'
  | 'route_reservation_missing_plan'
  | 'route_reservation_workspace_mismatch'
  | 'route_reservation_budget_divergence'
  | 'route_reservation_risk_mismatch'
  | 'route_reservation_missing_ledger_event'
  | 'route_record_missing_reservation'
  | 'route_record_reservation_mismatch'
  | 'route_record_missing_ledger_event'
  | 'route_budget_event_without_record';

export type CoherenceFindingSource =
  | 'plan'
  | 'bridge_request'
  | 'bridge_review'
  | 'bridge_link'
  | 'route_reservation'
  | 'route_release'
  | 'route_consumption'
  | 'route_refund'
  | 'ledger';

export type CoherenceRouteRecordType = 'release' | 'consumption' | 'refund';

export interface CoherenceFinding {
  readonly code: CoherenceFindingCode;
  readonly workspace_id?: string;
  readonly consumer_workspace_id?: string;
  readonly producer_workspace_id?: string;
  readonly task_id?: string;
  readonly request_id?: string;
  readonly reservation_id?: string;
  readonly record_type?: CoherenceRouteRecordType;
  readonly event_type?: string;
  readonly sources: readonly CoherenceFindingSource[];
}

export interface CoherenceReport {
  readonly evaluated_at: string;
  readonly workspace_filter: string | null;
  readonly state_present: boolean;
  readonly plans_checked: number;
  readonly context_bridge: {
    readonly requests_checked: number;
    readonly reviews_checked: number;
    readonly plan_links_checked: number;
  };
  readonly route_budget: {
    readonly reservations_checked: number;
    readonly releases_checked: number;
    readonly consumptions_checked: number;
    readonly refunds_checked: number;
  };
  readonly ledger: {
    readonly events_checked: number;
    readonly head_hash: string | null;
  };
  readonly total_findings: number;
  readonly counts_by_code: Readonly<Record<string, number>>;
  readonly counts_by_workspace: Readonly<Record<string, number>>;
  readonly findings: readonly CoherenceFinding[];
  readonly read_only: true;
  readonly auto_repaired: false;
}

export interface CoherenceInput {
  readonly plans: readonly TaskPlan[];
  readonly requests: readonly ContextBridgeWorkRequestRecord[];
  readonly reviews: readonly ContextBridgeWorkRequestReviewRecord[];
  readonly planLinks: readonly ContextBridgeWorkRequestPlanRecord[];
  readonly reservations: readonly RouteBudgetReservationRecord[];
  readonly releases: readonly RouteBudgetReleaseRecord[];
  readonly consumptions: readonly RouteBudgetConsumptionRecord[];
  readonly refunds: readonly RouteBudgetRefundRecord[];
  readonly records: readonly LedgerRecord[];
  readonly evaluatedAt: string;
  readonly statePresent: boolean;
  readonly workspaceId?: string;
}

type RouteRecordLike =
  | RouteBudgetReleaseRecord
  | RouteBudgetConsumptionRecord
  | RouteBudgetRefundRecord;

function routeRecordSource(record: RouteRecordLike): CoherenceFindingSource {
  if (record.status === 'released_unverified') return 'route_release';
  if (record.status === 'consumed_unverified') return 'route_consumption';
  return 'route_refund';
}

function payloadString(record: LedgerRecord, key: string): string | undefined {
  const value = record.event.payload[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function eventString(record: LedgerRecord, key: 'correlation_id' | 'workspace_id'): string | undefined {
  const value = record.event[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function compareFindings(left: CoherenceFinding, right: CoherenceFinding): number {
  const keys: readonly ((finding: CoherenceFinding) => string)[] = [
    (finding) => finding.code,
    (finding) => finding.workspace_id ?? finding.consumer_workspace_id ?? '',
    (finding) => finding.producer_workspace_id ?? '',
    (finding) => finding.task_id ?? '',
    (finding) => finding.request_id ?? '',
    (finding) => finding.reservation_id ?? '',
    (finding) => finding.record_type ?? '',
    (finding) => finding.event_type ?? '',
  ];
  for (const key of keys) {
    const a = key(left);
    const b = key(right);
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

function countBy(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sorted: Record<string, number> = {};
  for (const key of [...counts.keys()].sort()) sorted[key] = counts.get(key)!;
  return sorted;
}

function firstBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T> {
  const byKey = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (!byKey.has(key)) byKey.set(key, item);
  }
  return byKey;
}

export function evaluateCrossCoherence(input: CoherenceInput): CoherenceReport {
  const plansByTaskId = firstBy(input.plans, (plan) => plan.task_id);
  const requestsById = firstBy(input.requests, (request) => request.request_id);
  const reviewsByRequestId = firstBy(input.reviews, (review) => review.request_id);
  const reservationsById = firstBy(input.reservations, (reservation) => reservation.reservation_id);

  const findings: CoherenceFinding[] = [];

  // Eventos do ledger relevantes, indexados pelas chaves estáveis de cada
  // superfície: o vínculo pedido→plano casa pelo trio
  // (request_id, task_id, fingerprint do vínculo); a reserva casa pela
  // correlação task_id + fingerprint + perfil (o evento `budget_reserved`
  // não carrega `reservation_id`); baixa/consumo/estorno casam pelo
  // `reservation_id` + fingerprint do próprio registro no payload.
  const planCreatedEvents = input.records.filter(
    (record) => record.event.event_type === CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE,
  );
  const planCreatedKeys = new Set<string>();
  for (const record of planCreatedEvents) {
    const requestId = payloadString(record, 'request_id');
    const taskId = payloadString(record, 'task_id');
    const fingerprint = payloadString(record, 'fingerprint_sha256');
    if (requestId !== undefined && taskId !== undefined && fingerprint !== undefined) {
      planCreatedKeys.add(requestId + '|' + taskId + '|' + fingerprint);
    }
  }

  const reservedEventsByKey = new Set<string>();
  for (const record of input.records) {
    if (record.event.event_type !== ROUTE_RESERVATION_EVENT_TYPE) continue;
    const taskId = eventString(record, 'correlation_id');
    const fingerprint = payloadString(record, 'fingerprint_sha256');
    const profile = payloadString(record, 'logical_profile');
    if (taskId !== undefined && fingerprint !== undefined && profile !== undefined) {
      reservedEventsByKey.add(taskId + '|' + fingerprint + '|' + profile);
    }
  }

  const routeRecordEventPresent = (eventType: string, reservationId: string | undefined, fingerprint: string | undefined, recordId: string | undefined): boolean => {
    if (reservationId === undefined || fingerprint === undefined) return false;
    return input.records.some((record) => record.event.event_type === eventType
      && payloadString(record, 'reservation_id') === reservationId
      && payloadString(record, 'fingerprint_sha256') === fingerprint
      && (recordId === undefined || eventType === ROUTE_RELEASE_EVENT_TYPE
        || payloadString(record, eventType === ROUTE_CONSUMPTION_EVENT_TYPE ? 'consumption_id' : 'refund_id') === recordId));
  };

  // --- Context Bridge: cada vínculo contra pedido, decisão, plano e ledger.
  for (const link of input.planLinks) {
    const base: Pick<CoherenceFinding, 'workspace_id' | 'consumer_workspace_id' | 'producer_workspace_id' | 'task_id' | 'request_id'> = {
      workspace_id: link.consumer_workspace_id,
      consumer_workspace_id: link.consumer_workspace_id,
      producer_workspace_id: link.producer_workspace_id,
      task_id: link.task_id,
      request_id: link.request_id,
    };

    const request = requestsById.get(link.request_id);
    if (request === undefined) {
      findings.push({ code: 'bridge_plan_link_missing_request', ...base, sources: ['bridge_link', 'bridge_request'] });
    } else {
      if (request.consumer_workspace_id !== link.consumer_workspace_id
        || request.producer_workspace_id !== link.producer_workspace_id) {
        findings.push({ code: 'bridge_plan_link_request_pair_mismatch', ...base, sources: ['bridge_link', 'bridge_request'] });
      }
      if (request.fingerprint_sha256 !== link.request_fingerprint_sha256) {
        findings.push({ code: 'bridge_plan_link_request_fingerprint_mismatch', ...base, sources: ['bridge_link', 'bridge_request'] });
      }
    }

    const review = reviewsByRequestId.get(link.request_id);
    if (review === undefined) {
      findings.push({ code: 'bridge_plan_link_missing_review', ...base, sources: ['bridge_link', 'bridge_review'] });
    } else {
      if (review.consumer_workspace_id !== link.consumer_workspace_id
        || review.producer_workspace_id !== link.producer_workspace_id) {
        findings.push({ code: 'bridge_plan_link_review_pair_mismatch', ...base, sources: ['bridge_link', 'bridge_review'] });
      }
      if (review.decision !== 'accepted') {
        findings.push({ code: 'bridge_plan_link_review_not_accepted', ...base, sources: ['bridge_link', 'bridge_review'] });
      }
      if (review.fingerprint_sha256 !== link.review_fingerprint_sha256) {
        findings.push({ code: 'bridge_plan_link_review_fingerprint_mismatch', ...base, sources: ['bridge_link', 'bridge_review'] });
      }
    }

    const plan = plansByTaskId.get(link.task_id);
    if (plan === undefined) {
      findings.push({ code: 'bridge_plan_link_missing_plan', ...base, sources: ['bridge_link', 'plan'] });
    } else if (plan.workspace_id !== link.producer_workspace_id) {
      // O plano criado pela conversão nasce no workspace produtor (é ele
      // quem executará o trabalho); divergência é qualquer outro workspace.
      findings.push({ code: 'bridge_plan_link_plan_workspace_mismatch', ...base, sources: ['bridge_link', 'plan'] });
    }

    if (!planCreatedKeys.has(link.request_id + '|' + link.task_id + '|' + link.fingerprint_sha256)) {
      findings.push({ code: 'bridge_plan_link_missing_ledger_event', ...base, event_type: CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE, sources: ['bridge_link', 'ledger'] });
    }
  }

  // Decisões órfãs: uma revisão persistida sem o pedido correspondente.
  for (const review of reviewsByRequestId.values()) {
    if (requestsById.has(review.request_id)) continue;
    findings.push({
      code: 'bridge_review_missing_request',
      workspace_id: review.consumer_workspace_id,
      consumer_workspace_id: review.consumer_workspace_id,
      producer_workspace_id: review.producer_workspace_id,
      request_id: review.request_id,
      sources: ['bridge_review', 'bridge_request'],
    });
  }

  // Eventos plan_created sem vínculo correspondente (deduplicados pela
  // chave do payload; duplicata do mesmo vínculo é um único achado).
  const linkKeys = new Set(input.planLinks.map((link) => link.request_id + '|' + link.task_id + '|' + link.fingerprint_sha256));
  const reportedBridgeEvents = new Set<string>();
  for (const record of planCreatedEvents) {
    const requestId = payloadString(record, 'request_id');
    const taskId = payloadString(record, 'task_id');
    const fingerprint = payloadString(record, 'fingerprint_sha256');
    const key = requestId !== undefined && taskId !== undefined && fingerprint !== undefined
      ? requestId + '|' + taskId + '|' + fingerprint
      : 'sequence:' + String(record.sequence);
    if (key.startsWith('sequence:') || !linkKeys.has(key)) {
      if (reportedBridgeEvents.has(key)) continue;
      reportedBridgeEvents.add(key);
      const workspaceId = eventString(record, 'workspace_id');
      const producerId = payloadString(record, 'producer_workspace_id');
      findings.push({
        code: 'bridge_plan_created_event_without_link',
        ...(workspaceId !== undefined ? { workspace_id: workspaceId, consumer_workspace_id: workspaceId } : {}),
        ...(producerId !== undefined ? { producer_workspace_id: producerId } : {}),
        ...(taskId !== undefined ? { task_id: taskId } : {}),
        ...(requestId !== undefined ? { request_id: requestId } : {}),
        event_type: CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE,
        sources: ['ledger', 'bridge_link'],
      });
    }
  }

  // --- Route budget: cada reserva contra plano e ledger.
  for (const reservation of reservationsById.values()) {
    const base: Pick<CoherenceFinding, 'workspace_id' | 'task_id' | 'reservation_id'> = {
      workspace_id: reservation.workspace_id,
      task_id: reservation.task_id,
      reservation_id: reservation.reservation_id,
    };
    const plan = plansByTaskId.get(reservation.task_id);
    if (plan === undefined) {
      findings.push({ code: 'route_reservation_missing_plan', ...base, sources: ['route_reservation', 'plan'] });
    } else {
      if (plan.workspace_id !== reservation.workspace_id) {
        findings.push({ code: 'route_reservation_workspace_mismatch', ...base, sources: ['route_reservation', 'plan'] });
      }
      if (plan.risk_level !== reservation.risk_level) {
        findings.push({ code: 'route_reservation_risk_mismatch', ...base, sources: ['route_reservation', 'plan'] });
      }
      const budgetDiverges = plan.budget.max_estimated_cost !== reservation.budget.max_estimated_cost
        || plan.budget.currency !== reservation.budget.currency
        || plan.budget.max_runtime_seconds !== reservation.budget.max_runtime_seconds
        || (plan.budget.max_model_calls ?? null) !== reservation.budget.max_model_calls;
      if (budgetDiverges) {
        findings.push({ code: 'route_reservation_budget_divergence', ...base, sources: ['route_reservation', 'plan'] });
      }
    }
    const reservedKey = reservation.task_id + '|' + reservation.fingerprint_sha256 + '|' + reservation.logical_profile;
    if (!reservedEventsByKey.has(reservedKey)) {
      findings.push({ code: 'route_reservation_missing_ledger_event', ...base, event_type: ROUTE_RESERVATION_EVENT_TYPE, sources: ['route_reservation', 'ledger'] });
    }
  }

  // --- Route budget: baixa/consumo/estorno contra reserva e ledger.
  const routeRecordGroups: readonly { recordType: CoherenceRouteRecordType; records: readonly RouteRecordLike[]; eventType: string; recordIdOf: (record: RouteRecordLike) => string }[] = [
    { recordType: 'release', records: input.releases, eventType: ROUTE_RELEASE_EVENT_TYPE, recordIdOf: (record) => (record as RouteBudgetReleaseRecord).release_id },
    { recordType: 'consumption', records: input.consumptions, eventType: ROUTE_CONSUMPTION_EVENT_TYPE, recordIdOf: (record) => (record as RouteBudgetConsumptionRecord).consumption_id },
    { recordType: 'refund', records: input.refunds, eventType: ROUTE_REFUND_EVENT_TYPE, recordIdOf: (record) => (record as RouteBudgetRefundRecord).refund_id },
  ];
  for (const group of routeRecordGroups) {
    for (const record of group.records) {
      const base: Pick<CoherenceFinding, 'workspace_id' | 'task_id' | 'reservation_id'> = {
        workspace_id: record.workspace_id,
        task_id: record.task_id,
        reservation_id: record.reservation_id,
      };
      const recordSource = routeRecordSource(record);
      const reservation = reservationsById.get(record.reservation_id);
      if (reservation === undefined) {
        findings.push({
          code: 'route_record_missing_reservation', ...base, record_type: group.recordType, sources: [recordSource, 'route_reservation'],
        });
      } else if (reservation.task_id !== record.task_id
        || reservation.workspace_id !== record.workspace_id
        || reservation.logical_profile !== record.logical_profile) {
        findings.push({
          code: 'route_record_reservation_mismatch', ...base, record_type: group.recordType, sources: [recordSource, 'route_reservation'],
        });
      }
      if (!routeRecordEventPresent(group.eventType, record.reservation_id, record.fingerprint_sha256, group.recordIdOf(record))) {
        findings.push({
          code: 'route_record_missing_ledger_event', ...base, record_type: group.recordType, event_type: group.eventType, sources: [recordSource, 'ledger'],
        });
      }
    }
  }

  // --- Ledger: eventos de rota sem registro correspondente.
  const reservationKeys = new Set(input.reservations.map(
    (reservation) => reservation.task_id + '|' + reservation.fingerprint_sha256 + '|' + reservation.logical_profile,
  ));
  const releaseKeys = new Set(input.releases.map((record) => record.reservation_id + '|' + record.fingerprint_sha256));
  const consumptionKeys = new Set(input.consumptions.map((record) => record.reservation_id + '|' + record.consumption_id + '|' + record.fingerprint_sha256));
  const refundKeys = new Set(input.refunds.map((record) => record.reservation_id + '|' + record.refund_id + '|' + record.fingerprint_sha256));
  const reportedRouteEvents = new Set<string>();
  for (const record of input.records) {
    const eventType = record.event.event_type;
    if (eventType !== ROUTE_RESERVATION_EVENT_TYPE
      && eventType !== ROUTE_RELEASE_EVENT_TYPE
      && eventType !== ROUTE_CONSUMPTION_EVENT_TYPE
      && eventType !== ROUTE_REFUND_EVENT_TYPE) continue;
    const taskId = eventString(record, 'correlation_id');
    const workspaceId = eventString(record, 'workspace_id');
    const fingerprint = payloadString(record, 'fingerprint_sha256');
    let matched = false;
    let reservationId: string | undefined;
    let dedupeKey: string;
    if (eventType === ROUTE_RESERVATION_EVENT_TYPE) {
      const profile = payloadString(record, 'logical_profile');
      matched = taskId !== undefined && fingerprint !== undefined && profile !== undefined
        && reservationKeys.has(taskId + '|' + fingerprint + '|' + profile);
      dedupeKey = matched ? '' : 'reserved:' + String(taskId ?? '') + '|' + String(fingerprint ?? '') + '|' + String(profile ?? '');
    } else if (eventType === ROUTE_RELEASE_EVENT_TYPE) {
      reservationId = payloadString(record, 'reservation_id');
      matched = reservationId !== undefined && fingerprint !== undefined && releaseKeys.has(reservationId + '|' + fingerprint);
      dedupeKey = 'released:' + String(reservationId ?? '') + '|' + String(fingerprint ?? '');
    } else if (eventType === ROUTE_CONSUMPTION_EVENT_TYPE) {
      reservationId = payloadString(record, 'reservation_id');
      const consumptionId = payloadString(record, 'consumption_id');
      matched = reservationId !== undefined && consumptionId !== undefined && fingerprint !== undefined
        && consumptionKeys.has(reservationId + '|' + consumptionId + '|' + fingerprint);
      dedupeKey = 'consumed:' + String(consumptionId ?? '') + '|' + String(fingerprint ?? '');
    } else {
      reservationId = payloadString(record, 'reservation_id');
      const refundId = payloadString(record, 'refund_id');
      matched = reservationId !== undefined && refundId !== undefined && fingerprint !== undefined
        && refundKeys.has(reservationId + '|' + refundId + '|' + fingerprint);
      dedupeKey = 'refunded:' + String(refundId ?? '') + '|' + String(fingerprint ?? '');
    }
    if (matched || reportedRouteEvents.has(dedupeKey)) continue;
    reportedRouteEvents.add(dedupeKey);
    findings.push({
      code: 'route_budget_event_without_record',
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
      ...(taskId !== undefined ? { task_id: taskId } : {}),
      ...(reservationId !== undefined ? { reservation_id: reservationId } : {}),
      event_type: eventType,
      sources: ['ledger', 'route_reservation'],
    });
  }

  findings.sort(compareFindings);
  const workspaceFilter = input.workspaceId ?? null;
  const reported = workspaceFilter === null
    ? findings
    : findings.filter((finding) => finding.workspace_id === workspaceFilter
      || finding.consumer_workspace_id === workspaceFilter
      || finding.producer_workspace_id === workspaceFilter);

  return {
    evaluated_at: input.evaluatedAt,
    workspace_filter: workspaceFilter,
    state_present: input.statePresent,
    plans_checked: input.plans.length,
    context_bridge: {
      requests_checked: input.requests.length,
      reviews_checked: input.reviews.length,
      plan_links_checked: input.planLinks.length,
    },
    route_budget: {
      reservations_checked: input.reservations.length,
      releases_checked: input.releases.length,
      consumptions_checked: input.consumptions.length,
      refunds_checked: input.refunds.length,
    },
    ledger: {
      events_checked: input.records.length,
      head_hash: input.records.at(-1)?.record_hash ?? null,
    },
    total_findings: reported.length,
    counts_by_code: countBy(reported.map((finding) => finding.code)),
    counts_by_workspace: countBy(
      reported.flatMap((finding) => (finding.workspace_id !== undefined ? [finding.workspace_id] : [])),
    ),
    findings: reported,
    read_only: true,
    auto_repaired: false,
  };
}
