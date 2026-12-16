import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCrossCoherence, type CoherenceInput } from '../src/coherence-diagnostic.js';
import type { ContextBridgeWorkRequestPlanRecord, ContextBridgeWorkRequestRecord, ContextBridgeWorkRequestReviewRecord } from '../src/context-bridge-work-request.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { RouteBudgetConsumptionRecord, RouteBudgetRefundRecord, RouteBudgetReleaseRecord, RouteBudgetReservationRecord } from '../src/route-budget-reservation.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Frente 102 (Camada 3 C3-5, GUB-004/GUB-015/GUB-017): avaliador puro do
// diagnóstico somente leitura de coerência cruzada entre planos, vínculos do
// Context Bridge, reservas de orçamento e Event Ledger. Os carregadores
// reais validam formato/cadeias antes; aqui entram registros fabricados
// coerentes (os fingerprints são opacos para o avaliador) mutados um vetor
// por vez, cobrindo cada código estável da taxonomia, o filtro de workspace
// posterior à validação, a ordenação determinística por independência da
// ordem de entrada e a ausência de vazamento de conteúdo (objetivo/título).

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const CONSUMER = 'firmvs';
const PRODUCER = 'dialogix';
const REQUEST_ID = 'a'.repeat(64);
const RESERVATION_ID = 'e'.repeat(64);
const EVALUATED = '2026-12-16T12:00:00.000Z';

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    // O plano da conversão nasce no workspace produtor.
    workspace_id: PRODUCER,
    status: 'draft',
    dependencies: [],
    objective: 'SECRET-OBJECTIVE-DO-NOT-LEAK',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['criterion'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 600 },
    created_at: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

function request(overrides: Record<string, unknown> = {}): ContextBridgeWorkRequestRecord {
  return {
    schema_version: 1,
    request_id: REQUEST_ID,
    consumer_workspace_id: CONSUMER,
    producer_workspace_id: PRODUCER,
    title: 'SECRET-TITLE-DO-NOT-LEAK',
    title_length: 24,
    status: 'pending_local_review',
    dispatch_authorized: false,
    plan_created: false,
    created_at: '2026-12-16T10:00:00.000Z',
    fingerprint_sha256: 'b'.repeat(64),
    ...overrides,
  } as unknown as ContextBridgeWorkRequestRecord;
}

function review(overrides: Record<string, unknown> = {}): ContextBridgeWorkRequestReviewRecord {
  return {
    schema_version: 1,
    request_id: REQUEST_ID,
    consumer_workspace_id: CONSUMER,
    producer_workspace_id: PRODUCER,
    decision: 'accepted',
    request_fingerprint_sha256: 'b'.repeat(64),
    dispatch_authorized: false,
    plan_created: false,
    decided_at: '2026-12-16T10:05:00.000Z',
    fingerprint_sha256: 'c'.repeat(64),
    ...overrides,
  } as unknown as ContextBridgeWorkRequestReviewRecord;
}

function link(overrides: Record<string, unknown> = {}): ContextBridgeWorkRequestPlanRecord {
  return {
    schema_version: 1,
    request_id: REQUEST_ID,
    consumer_workspace_id: CONSUMER,
    producer_workspace_id: PRODUCER,
    task_id: TASK,
    request_fingerprint_sha256: 'b'.repeat(64),
    review_fingerprint_sha256: 'c'.repeat(64),
    status: 'draft_plan_created',
    dispatch_authorized: false,
    created_at: '2026-12-16T10:10:00.000Z',
    fingerprint_sha256: 'd'.repeat(64),
    ...overrides,
  } as unknown as ContextBridgeWorkRequestPlanRecord;
}

function reservation(overrides: Record<string, unknown> = {}): RouteBudgetReservationRecord {
  return {
    schema_version: 1,
    reservation_id: RESERVATION_ID,
    logical_profile: 'profile-a',
    capability: 'coding',
    workspace_id: PRODUCER,
    task_id: TASK,
    risk_level: 'L1',
    budget: {
      source: 'task_envelope',
      max_estimated_cost: 10,
      currency: 'BRL',
      max_runtime_seconds: 600,
      max_model_calls: null,
      cost_verification: 'unverified',
    },
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    status: 'reserved_unverified',
    resolution_status: 'resolved_unverified',
    candidate_count: 1,
    require_independent_review: false,
    require_different_runtime_or_model: false,
    fingerprint_sha256: 'f'.repeat(64),
    created_at: '2026-12-16T10:15:00.000Z',
    dispatch_authorized: false,
    ...overrides,
  } as unknown as RouteBudgetReservationRecord;
}

function release(overrides: Record<string, unknown> = {}): RouteBudgetReleaseRecord {
  return {
    schema_version: 1,
    release_id: 'release-' + '1'.repeat(64),
    reservation_id: RESERVATION_ID,
    fingerprint_sha256: '1'.repeat(64),
    logical_profile: 'profile-a',
    capability: 'coding',
    workspace_id: PRODUCER,
    task_id: TASK,
    risk_level: 'L1',
    status: 'released_unverified',
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    released_at: '2026-12-16T11:00:00.000Z',
    dispatch_authorized: false,
    ...overrides,
  } as unknown as RouteBudgetReleaseRecord;
}

function consumption(overrides: Record<string, unknown> = {}): RouteBudgetConsumptionRecord {
  return {
    schema_version: 1,
    consumption_id: 'consumption-' + '2'.repeat(64),
    reservation_id: RESERVATION_ID,
    fingerprint_sha256: '2'.repeat(64),
    logical_profile: 'profile-a',
    capability: 'coding',
    workspace_id: PRODUCER,
    task_id: TASK,
    risk_level: 'L1',
    sequence: 1,
    amount: 3,
    currency: 'BRL',
    accumulated_before: 0,
    accumulated_after: 3,
    status: 'consumed_unverified',
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    consumed_at: '2026-12-16T11:05:00.000Z',
    dispatch_authorized: false,
    ...overrides,
  } as unknown as RouteBudgetConsumptionRecord;
}

function refund(overrides: Record<string, unknown> = {}): RouteBudgetRefundRecord {
  return {
    schema_version: 1,
    refund_id: 'refund-' + '3'.repeat(64),
    reservation_id: RESERVATION_ID,
    fingerprint_sha256: '3'.repeat(64),
    logical_profile: 'profile-a',
    capability: 'coding',
    workspace_id: PRODUCER,
    task_id: TASK,
    risk_level: 'L1',
    sequence: 1,
    amount: 1,
    currency: 'BRL',
    refunded_before: 0,
    refunded_after: 1,
    status: 'refunded_unverified',
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    refunded_at: '2026-12-16T11:10:00.000Z',
    dispatch_authorized: false,
    ...overrides,
  } as unknown as RouteBudgetRefundRecord;
}

function record(sequence: number, event: Partial<LedgerRecord['event']>): LedgerRecord {
  return {
    sequence,
    previous_hash: sequence === 1 ? null : 'hash-' + String(sequence - 1),
    record_hash: 'hash-' + String(sequence),
    event: {
      event_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee' + String(sequence),
      event_type: 'task.plan.created',
      occurred_at: '2026-12-16T10:00:00.000Z',
      recorded_at: '2026-12-16T10:00:00.000Z',
      source: 'gubern-cli',
      actor: { type: 'cli', id: 'test' },
      payload: {},
      ...event,
    },
  };
}

function planCreatedEvent(sequence = 1, overrides: Record<string, unknown> = {}): LedgerRecord {
  return record(sequence, {
    event_type: 'contextbridge.work_request.plan_created',
    workspace_id: CONSUMER,
    payload: {
      producer_workspace_id: PRODUCER,
      request_id: REQUEST_ID,
      task_id: TASK,
      fingerprint_sha256: 'd'.repeat(64),
      ...overrides,
    },
  });
}

function reservedEvent(sequence = 2, overrides: Record<string, unknown> = {}): LedgerRecord {
  return record(sequence, {
    event_type: 'route.budget_reserved',
    workspace_id: PRODUCER,
    correlation_id: TASK,
    payload: {
      logical_profile: 'profile-a',
      fingerprint_sha256: 'f'.repeat(64),
      ...overrides,
    },
  });
}

function baseInput(overrides: Partial<CoherenceInput> = {}): CoherenceInput {
  return {
    plans: [plan()],
    requests: [request()],
    reviews: [review()],
    planLinks: [link()],
    reservations: [reservation()],
    releases: [release()],
    consumptions: [consumption()],
    refunds: [refund()],
    records: [
      planCreatedEvent(1),
      reservedEvent(2),
      record(3, {
        event_type: 'route.budget_released', workspace_id: PRODUCER, correlation_id: TASK,
        payload: { reservation_id: RESERVATION_ID, fingerprint_sha256: '1'.repeat(64) },
      }),
      record(4, {
        event_type: 'route.budget_consumed', workspace_id: PRODUCER, correlation_id: TASK,
        payload: { reservation_id: RESERVATION_ID, consumption_id: 'consumption-' + '2'.repeat(64), fingerprint_sha256: '2'.repeat(64) },
      }),
      record(5, {
        event_type: 'route.budget_refunded', workspace_id: PRODUCER, correlation_id: TASK,
        payload: { reservation_id: RESERVATION_ID, refund_id: 'refund-' + '3'.repeat(64), fingerprint_sha256: '3'.repeat(64) },
      }),
    ],
    evaluatedAt: EVALUATED,
    statePresent: true,
    ...overrides,
  };
}

const codes = (input: CoherenceInput) => evaluateCrossCoherence(input).findings.map((finding) => finding.code);

test('empty input: honest zeros, read_only and no repair flag', () => {
  const report = evaluateCrossCoherence({
    plans: [], requests: [], reviews: [], planLinks: [],
    reservations: [], releases: [], consumptions: [], refunds: [], records: [],
    evaluatedAt: EVALUATED, statePresent: false,
  });
  assert.equal(report.total_findings, 0);
  assert.equal(report.plans_checked, 0);
  assert.equal(report.context_bridge.requests_checked, 0);
  assert.equal(report.route_budget.reservations_checked, 0);
  assert.equal(report.ledger.events_checked, 0);
  assert.equal(report.ledger.head_hash, null);
  assert.equal(report.state_present, false);
  assert.equal(report.evaluated_at, EVALUATED);
  assert.equal(report.workspace_filter, null);
  assert.deepEqual(report.counts_by_code, {});
  assert.deepEqual(report.counts_by_workspace, {});
  assert.equal(report.read_only, true);
  assert.equal(report.auto_repaired, false);
});

test('consistent rich set: zero findings across plans, bridge, route and ledger', () => {
  const report = evaluateCrossCoherence(baseInput());
  assert.equal(report.total_findings, 0, JSON.stringify(report.findings));
  assert.equal(report.plans_checked, 1);
  assert.equal(report.context_bridge.plan_links_checked, 1);
  assert.equal(report.route_budget.reservations_checked, 1);
  assert.equal(report.route_budget.consumptions_checked, 1);
  assert.equal(report.route_budget.refunds_checked, 1);
  assert.equal(report.ledger.events_checked, 5);
  assert.equal(report.ledger.head_hash, 'hash-5');
});

test('bridge link alone: missing request, review, plan and ledger event are four findings', () => {
  const report = evaluateCrossCoherence(baseInput({
    plans: [], requests: [], reviews: [], reservations: [], releases: [], consumptions: [], refunds: [], records: [],
  }));
  assert.deepEqual(report.findings.map((finding) => finding.code), [
    'bridge_plan_link_missing_ledger_event',
    'bridge_plan_link_missing_plan',
    'bridge_plan_link_missing_request',
    'bridge_plan_link_missing_review',
  ]);
  for (const finding of report.findings) {
    assert.equal(finding.request_id, REQUEST_ID);
    assert.equal(finding.task_id, TASK);
    assert.equal(finding.consumer_workspace_id, CONSUMER);
    assert.equal(finding.producer_workspace_id, PRODUCER);
  }
});

test('bridge divergences: pair and fingerprint mismatches, rejected review and plan in wrong workspace', () => {
  const report = evaluateCrossCoherence(baseInput({
    plans: [plan({ workspace_id: CONSUMER })],
    requests: [request({ producer_workspace_id: 'other-producer', fingerprint_sha256: '9'.repeat(64) })],
    reviews: [review({
      consumer_workspace_id: 'other-consumer', decision: 'rejected', fingerprint_sha256: '8'.repeat(64),
    })],
  }));
  assert.deepEqual(new Set(report.findings.map((finding) => finding.code)), new Set([
    'bridge_plan_link_request_pair_mismatch',
    'bridge_plan_link_request_fingerprint_mismatch',
    'bridge_plan_link_review_pair_mismatch',
    'bridge_plan_link_review_not_accepted',
    'bridge_plan_link_review_fingerprint_mismatch',
    'bridge_plan_link_plan_workspace_mismatch',
    // O plano em workspace errado também diverge da reserva de orçamento do produtor:
    // o diagnóstico reporta as duas superfícies, não só o vínculo do Context Bridge.
    'route_reservation_workspace_mismatch',
  ]));
});

test('bridge orphans: review without request and plan_created events without link deduplicate', () => {
  const orphanEvent = planCreatedEvent(6, { task_id: TASK2, fingerprint_sha256: '7'.repeat(64) });
  const duplicateEvent = planCreatedEvent(7, { task_id: TASK2, fingerprint_sha256: '7'.repeat(64) });
  const report = evaluateCrossCoherence(baseInput({
    requests: [],
    reviews: [review({ request_id: '6'.repeat(64) })],
    records: [...baseInput().records, orphanEvent, duplicateEvent],
  }));
  const bridgeCodes = report.findings.map((finding) => finding.code).filter((code) => code.startsWith('bridge_'));
  assert.equal(bridgeCodes.filter((code) => code === 'bridge_review_missing_request').length, 1);
  assert.equal(bridgeCodes.filter((code) => code === 'bridge_plan_created_event_without_link').length, 1);
  const orphan = report.findings.find((finding) => finding.code === 'bridge_plan_created_event_without_link');
  assert.equal(orphan?.task_id, TASK2);
  assert.equal(orphan?.event_type, 'contextbridge.work_request.plan_created');
});

test('route reservation: missing plan plus missing ledger event; divergences against a present plan', () => {
  const missing = evaluateCrossCoherence(baseInput({
    plans: [], planLinks: [], requests: [], reviews: [], records: [],
  }));
  assert.deepEqual(missing.findings.map((finding) => finding.code).sort(), [
    'route_record_missing_ledger_event',
    'route_record_missing_ledger_event',
    'route_record_missing_ledger_event',
    'route_reservation_missing_ledger_event',
    'route_reservation_missing_plan',
  ]);

  const divergent = evaluateCrossCoherence(baseInput({
    plans: [plan({
      workspace_id: CONSUMER,
      risk_level: 'L3',
      budget: { max_estimated_cost: 99, currency: 'USD', max_runtime_seconds: 60, max_model_calls: 5 },
    })],
  }));
  assert.deepEqual(new Set(divergent.findings.map((finding) => finding.code)), new Set([
    'route_reservation_workspace_mismatch',
    'route_reservation_risk_mismatch',
    'route_reservation_budget_divergence',
    'bridge_plan_link_plan_workspace_mismatch',
  ]));
});

test('route records: orphan records, reservation mismatch and missing ledger events carry record_type', () => {
  const orphanRelease = release({ reservation_id: '0'.repeat(64), fingerprint_sha256: '4'.repeat(64) });
  const mismatchedConsumption = consumption({ task_id: TASK2 });
  const report = evaluateCrossCoherence(baseInput({
    releases: [orphanRelease],
    consumptions: [mismatchedConsumption],
    refunds: [],
    records: [planCreatedEvent(1), reservedEvent(2)],
  }));
  const forRecord = (type: string) => report.findings.filter((finding) => finding.record_type === type);
  assert.deepEqual(forRecord('release').map((finding) => finding.code), [
    'route_record_missing_ledger_event',
    'route_record_missing_reservation',
  ]);
  assert.deepEqual(forRecord('consumption').map((finding) => finding.code).sort(), [
    'route_record_missing_ledger_event',
    'route_record_reservation_mismatch',
  ]);
});

test('route ledger events without records: one finding per event type, deduplicated by record key', () => {
  const report = evaluateCrossCoherence({
    plans: [], requests: [], reviews: [], planLinks: [],
    reservations: [], releases: [], consumptions: [], refunds: [],
    records: [
      reservedEvent(1, { fingerprint_sha256: '9'.repeat(64) }),
      reservedEvent(2, { fingerprint_sha256: '9'.repeat(64) }),
      record(3, {
        event_type: 'route.budget_released', workspace_id: PRODUCER, correlation_id: TASK,
        payload: { reservation_id: '0'.repeat(64), fingerprint_sha256: '8'.repeat(64) },
      }),
      record(4, {
        event_type: 'route.budget_consumed', workspace_id: PRODUCER, correlation_id: TASK,
        payload: { reservation_id: '0'.repeat(64), consumption_id: 'consumption-' + '7'.repeat(64), fingerprint_sha256: '6'.repeat(64) },
      }),
      record(5, {
        event_type: 'route.budget_refunded', workspace_id: PRODUCER, correlation_id: TASK,
        payload: { reservation_id: '0'.repeat(64), refund_id: 'refund-' + '5'.repeat(64), fingerprint_sha256: '4'.repeat(64) },
      }),
    ],
    evaluatedAt: EVALUATED,
    statePresent: true,
  });
  const orphans = report.findings.filter((finding) => finding.code === 'route_budget_event_without_record');
  assert.deepEqual(orphans.map((finding) => finding.event_type).sort(), [
    'route.budget_consumed',
    'route.budget_refunded',
    'route.budget_released',
    'route.budget_reserved',
  ]);
});

test('workspace filter applies after validation: checked totals stay global, findings and counts are scoped', () => {
  const input = baseInput({
    plans: [plan(), plan({ task_id: TASK2, workspace_id: PRODUCER })],
    reservations: [reservation(), reservation({ reservation_id: '9'.repeat(64), task_id: TASK2, fingerprint_sha256: '8'.repeat(64) })],
    records: baseInput().records,
  });
  const all = evaluateCrossCoherence(input);
  assert.ok(all.findings.length > 0);
  const scoped = evaluateCrossCoherence({ ...input, workspaceId: PRODUCER });
  assert.equal(scoped.workspace_filter, PRODUCER);
  assert.equal(scoped.plans_checked, 2);
  assert.equal(scoped.route_budget.reservations_checked, 2);
  assert.ok(scoped.findings.every((finding) => finding.workspace_id === PRODUCER
    || finding.consumer_workspace_id === PRODUCER || finding.producer_workspace_id === PRODUCER));
  assert.deepEqual(scoped.counts_by_workspace, { [PRODUCER]: scoped.total_findings });
  const none = evaluateCrossCoherence({ ...input, workspaceId: 'unknown-ws' });
  assert.equal(none.total_findings, 0);
  assert.deepEqual(none.counts_by_code, {});
});

test('deterministic ordering independent of input order and no content leak into the report', () => {
  const forward = baseInput({ plans: [], requests: [], reviews: [], records: [] });
  const shuffled = evaluateCrossCoherence({
    ...forward,
    reservations: [...forward.reservations].reverse(),
    releases: [...forward.releases].reverse(),
    consumptions: [...forward.consumptions].reverse(),
    refunds: [...forward.refunds].reverse(),
  });
  assert.deepEqual(shuffled.findings, evaluateCrossCoherence(forward).findings);

  const rich = evaluateCrossCoherence(baseInput({
    plans: [plan(), plan({ task_id: TASK2 })],
    requests: [request(), request({ request_id: '6'.repeat(64) })],
  }));
  const serialized = JSON.stringify(rich);
  assert.equal(serialized.includes('SECRET-OBJECTIVE'), false);
  assert.equal(serialized.includes('SECRET-TITLE'), false);
  assert.deepEqual(codes(baseInput()), []);
});
