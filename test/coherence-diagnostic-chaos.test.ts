import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCrossCoherence, type CoherenceInput } from '../src/coherence-diagnostic.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { TaskPlan } from '../src/task-scheduler.js';
import type {
  RouteBudgetConsumptionRecord,
  RouteBudgetRefundRecord,
  RouteBudgetReleaseRecord,
  RouteBudgetReservationRecord,
} from '../src/route-budget-reservation.js';

// C6-15 (Camada 6 Bloco A, GUB-017): superfície direta de
// evaluateCrossCoherence com entradas forjadas que não passam pelos
// carregadores validadores. A cobertura nominal/CLI já existe em
// test/coherence-diagnostic.test.ts (Frente 102) e test/coherence-cli.test.ts
// — nada disso é refeito aqui. Antes da correção, os vetores estruturais
// lançavam TypeError cru do motor e os escalares/ids não-string eram
// coagidos silenciosamente para dentro do relatório tipado; agora estrutura
// impossível falha fechada com erro estável em português e valores de
// payload/ator do ledger seguem tolerantes pela projeção (nunca vazam
// conteúdo, nunca escrevem nada — o avaliador é puro).

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const RESERVATION_ID = 'e'.repeat(64);
const FINGERPRINT = 'f'.repeat(64);
const EVALUATED = '2026-12-16T12:00:00.000Z';

function assertStableReject(run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.ok(!(error instanceof TypeError), `TypeError cru vazou: ${String(error)}`);
    assert.match(error.message, /^Entrada de coerência inválida: /);
    return true;
  });
}

function plan(overrides: Record<string, unknown> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'w1',
    risk_level: 'L1',
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 600, max_model_calls: null },
    ...overrides,
  } as unknown as TaskPlan;
}

function reservation(overrides: Record<string, unknown> = {}): RouteBudgetReservationRecord {
  return {
    reservation_id: RESERVATION_ID,
    task_id: TASK,
    workspace_id: 'w1',
    risk_level: 'L1',
    logical_profile: 'p1',
    fingerprint_sha256: FINGERPRINT,
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 600, max_model_calls: null },
    ...overrides,
  } as unknown as RouteBudgetReservationRecord;
}

function routeRecord(overrides: Record<string, unknown> = {}): RouteBudgetReleaseRecord {
  return {
    release_id: 'release-1',
    reservation_id: RESERVATION_ID,
    task_id: TASK,
    workspace_id: 'w1',
    logical_profile: 'p1',
    fingerprint_sha256: '1'.repeat(64),
    status: 'released_unverified',
    ...overrides,
  } as unknown as RouteBudgetReleaseRecord;
}

function record(
  sequence: unknown,
  event: Record<string, unknown>,
  recordHash: unknown = 'hash-' + String(sequence),
): LedgerRecord {
  return {
    sequence,
    previous_hash: null,
    record_hash: recordHash,
    event: {
      event_id: 'event-' + String(sequence),
      event_type: 'task.plan.created',
      occurred_at: EVALUATED,
      recorded_at: EVALUATED,
      source: 'test',
      actor: { type: 'cli', id: 'test' },
      payload: {},
      ...event,
    },
  } as unknown as LedgerRecord;
}

function emptyInput(overrides: Record<string, unknown> = {}): CoherenceInput {
  return {
    plans: [], requests: [], reviews: [], planLinks: [],
    reservations: [], releases: [], consumptions: [], refunds: [], records: [],
    evaluatedAt: EVALUATED, statePresent: true,
    ...overrides,
  } as unknown as CoherenceInput;
}

function consistentReservationInput(): CoherenceInput {
  return emptyInput({
    plans: [plan()],
    reservations: [reservation()],
    records: [record(1, {
      event_type: 'route.budget_reserved',
      workspace_id: 'w1',
      correlation_id: TASK,
      payload: { logical_profile: 'p1', fingerprint_sha256: FINGERPRINT },
    })],
  });
}

test('C6-15: entrada estruturalmente impossível falha fechada com erro estável, nunca TypeError cru', () => {
  assertStableReject(() => evaluateCrossCoherence(null as unknown as CoherenceInput));
  assertStableReject(() => evaluateCrossCoherence('x' as unknown as CoherenceInput));
  assertStableReject(() => evaluateCrossCoherence([] as unknown as CoherenceInput));
  for (const field of ['plans', 'requests', 'reviews', 'planLinks', 'reservations', 'releases', 'consumptions', 'refunds', 'records']) {
    assertStableReject(() => evaluateCrossCoherence(emptyInput({ [field]: {} })));
    assertStableReject(() => evaluateCrossCoherence(emptyInput({ [field]: 'não-lista' })));
    assertStableReject(() => evaluateCrossCoherence(emptyInput({ [field]: [null] })));
    assertStableReject(() => evaluateCrossCoherence(emptyInput({ [field]: [[]] })));
    assertStableReject(() => evaluateCrossCoherence(emptyInput({ [field]: new Array(1) })));
  }
});

test('C6-15: escalares impossíveis (evaluatedAt/statePresent/workspaceId/knownWorkspaceIds) sem coerção', () => {
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ evaluatedAt: 42 })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ evaluatedAt: null })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ statePresent: 'yes' })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ statePresent: 1 })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ workspaceId: 42 })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ workspaceId: null })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ knownWorkspaceIds: 42 })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ knownWorkspaceIds: new Array(2) })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ knownWorkspaceIds: ['w1', 123] })));
  // String válida segue aceita e aparece como filtro, sem coerção.
  const report = evaluateCrossCoherence(emptyInput({ workspaceId: 'w1', knownWorkspaceIds: ['w1'] }));
  assert.equal(report.workspace_filter, 'w1');
});

test('C6-15: campos projetados não-string em cada fonte são recusados sem coerção para o relatório', () => {
  const cases: CoherenceInput[] = [
    emptyInput({ plans: [plan({ task_id: 123 })] }),
    emptyInput({ plans: [plan({ workspace_id: { toString: () => 'w1' } })] }),
    emptyInput({ plans: [plan({ risk_level: null })] }),
    emptyInput({ requests: [{ request_id: 'r', consumer_workspace_id: 'a', producer_workspace_id: 'b', fingerprint_sha256: 9 }] }),
    emptyInput({ requests: [{ request_id: ['r'], consumer_workspace_id: 'a', producer_workspace_id: 'b', fingerprint_sha256: 'f' }] }),
    emptyInput({ reviews: [{ request_id: 'r', consumer_workspace_id: 'a', producer_workspace_id: 'b', decision: 1, fingerprint_sha256: 'f' }] }),
    emptyInput({ reviews: [{ request_id: 'r', consumer_workspace_id: null, producer_workspace_id: 'b', decision: 'accepted', fingerprint_sha256: 'f' }] }),
    emptyInput({ planLinks: [{ request_id: 'r', consumer_workspace_id: 'a', producer_workspace_id: 'b', task_id: 4, request_fingerprint_sha256: 'x', review_fingerprint_sha256: 'y', fingerprint_sha256: 'z' }] }),
    emptyInput({ planLinks: [{ request_id: 'r', consumer_workspace_id: 'a', producer_workspace_id: 'b', task_id: TASK, request_fingerprint_sha256: 'x', review_fingerprint_sha256: 'y', fingerprint_sha256: {} }] }),
    emptyInput({ reservations: [reservation({ logical_profile: null })] }),
    emptyInput({ reservations: [reservation({ fingerprint_sha256: 7 })] }),
    emptyInput({ releases: [routeRecord({ reservation_id: 123 })] }),
    emptyInput({ consumptions: [{ ...routeRecord(), consumption_id: 'c1', status: 'consumed_unverified', workspace_id: true }] }),
    emptyInput({ refunds: [{ ...routeRecord(), refund_id: 'r1', status: 'refunded_unverified', fingerprint_sha256: ['f'] }] }),
  ];
  for (const input of cases) assertStableReject(() => evaluateCrossCoherence(input));
});

test('C6-15: budget ausente/nulo em plano ou reserva é recusado (antes: leitura de null crua)', () => {
  assertStableReject(() => evaluateCrossCoherence(consistentReservationInputWith({ plans: [plan({ budget: null })] })));
  assertStableReject(() => evaluateCrossCoherence(consistentReservationInputWith({ reservations: [reservation({ budget: undefined })] })));
  assertStableReject(() => evaluateCrossCoherence(consistentReservationInputWith({ reservations: [reservation({ budget: 'BRL' })] })));
});

function consistentReservationInputWith(overrides: Record<string, unknown>): CoherenceInput {
  return { ...consistentReservationInput(), ...overrides } as unknown as CoherenceInput;
}

function asReleaseList(input: CoherenceInput): RouteBudgetReleaseRecord[] {
  return input.releases as RouteBudgetReleaseRecord[];
}

test('C6-15: status de registro de rota fora do conjunto do próprio grupo é recusado (sem virar refund silencioso)', () => {
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ releases: [routeRecord({ status: { toString: () => 'released_unverified' } })] })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ releases: [routeRecord({ status: 'consumed_unverified' })] })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({
    consumptions: [{ ...routeRecord(), consumption_id: 'c1', status: 'released_unverified' } as unknown as RouteBudgetConsumptionRecord],
  })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({
    refunds: [{ ...routeRecord(), refund_id: 'r1', status: 'desconhecido' } as unknown as RouteBudgetRefundRecord],
  })));
  // O status exato de cada grupo segue aceito.
  const report = evaluateCrossCoherence(emptyInput({ releases: [routeRecord()] }));
  assert.equal(report.route_budget.releases_checked, 1);
  assert.equal(asReleaseList(emptyInput()).length, 0);
});

test('C6-15: registros do ledger estruturalmente impossíveis são recusados; payload malformado é tolerado pela projeção', () => {
  assertStableReject(() => evaluateCrossCoherence(emptyInput({
    records: [{ sequence: 1, previous_hash: null, record_hash: 'h', event: null }],
  })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ records: [record(1, { event_type: 42 })] })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ records: [record('1', {})] })));
  assertStableReject(() => evaluateCrossCoherence(emptyInput({ records: [record(Number.NaN, {})] })));

  // Payload nulo num evento plan_created: achado estável sem ids forjados, sem erro cru.
  const nullPayload = evaluateCrossCoherence(emptyInput({
    records: [record(1, { event_type: 'contextbridge.work_request.plan_created', workspace_id: 'w1', payload: null })],
  }));
  assert.deepEqual(nullPayload.findings.map((finding) => finding.code), ['bridge_plan_created_event_without_link']);
  assert.equal(nullPayload.findings[0]?.task_id, undefined);
  assert.equal(nullPayload.findings[0]?.request_id, undefined);
  assert.equal(nullPayload.ledger.head_hash, 'hash-1');

  // Valores não-string no payload contam como ausentes (projeção tolerante já existente).
  const numericPayload = evaluateCrossCoherence(emptyInput({
    records: [record(1, {
      event_type: 'contextbridge.work_request.plan_created',
      workspace_id: 'w1',
      payload: { request_id: 123, task_id: TASK, fingerprint_sha256: 'd'.repeat(64), title: 'SECRET-DO-NOT-LEAK' },
    })],
  }));
  assert.equal(numericPayload.findings[0]?.code, 'bridge_plan_created_event_without_link');
  assert.equal(numericPayload.findings[0]?.request_id, undefined);
  assert.equal(numericPayload.findings[0]?.task_id, TASK);
  assert.ok(!JSON.stringify(numericPayload).includes('SECRET-DO-NOT-LEAK'));
});

test('C6-15: head_hash só projeta string do último registro (número/objeto viram null, sem mentira de tipo)', () => {
  assert.equal(evaluateCrossCoherence(emptyInput({ records: [record(1, {}, 999)] })).ledger.head_hash, null);
  assert.equal(evaluateCrossCoherence(emptyInput({ records: [record(1, {}, { toString: () => 'h' })] })).ledger.head_hash, null);
  assert.equal(evaluateCrossCoherence(emptyInput({ records: [record(1, {}, null)] })).ledger.head_hash, null);
  assert.equal(evaluateCrossCoherence(emptyInput()).ledger.head_hash, null);
});

test('C6-15: ator malformado em escrita de memória nunca lança erro cru nem forja achado', () => {
  for (const actor of [null, 'agente', 42, { type: 'agent' }, { type: 'agent', id: 123 }, { type: 'agent', id: '' }]) {
    const report = evaluateCrossCoherence(emptyInput({
      records: [record(1, { event_type: 'memory.written', workspace_id: 'w1', actor, payload: { note_id: 'n1', workspace: 'w1' } })],
    }));
    assert.equal(report.agent_surface.memory_writes_checked, 1);
    assert.equal(report.agent_surface.agents_checked, 0);
    assert.deepEqual(report.findings, []);
  }
  // Ator agente válido sem registro continua achado (comportamento nominal preservado).
  const valid = evaluateCrossCoherence(emptyInput({
    records: [record(1, {
      event_type: 'memory.written', workspace_id: 'w1',
      actor: { type: 'agent', id: 'agent-x' },
      payload: { note_id: 'n1', workspace: 'w1' },
    })],
  }));
  assert.deepEqual(valid.findings.map((finding) => finding.code), ['agent_memory_missing_agent']);
  assert.equal(valid.findings[0]?.agent_id, 'agent-x');
});

test('C6-15: entradas válidas produzem o mesmo relatório de sempre e a entrada não é mutada', () => {
  const input = consistentReservationInput();
  const snapshot = JSON.stringify(input);
  const first = evaluateCrossCoherence(input);
  const second = evaluateCrossCoherence(input);
  assert.equal(first.total_findings, 0);
  assert.equal(first.plans_checked, 1);
  assert.equal(first.route_budget.reservations_checked, 1);
  assert.equal(first.ledger.events_checked, 1);
  assert.equal(first.ledger.head_hash, 'hash-1');
  assert.equal(first.read_only, true);
  assert.equal(first.auto_repaired, false);
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify(input), snapshot);
});

test('C6-15: achados de entrada forjada válida são estáveis e determinísticos sob permutação', () => {
  const orphanA = record(1, { event_type: 'route.budget_reserved', workspace_id: 'w1', correlation_id: TASK, payload: { logical_profile: 'p1', fingerprint_sha256: FINGERPRINT } });
  const orphanB = record(2, { event_type: 'route.budget_reserved', workspace_id: 'w2', correlation_id: 'task-outra', payload: { logical_profile: 'p9', fingerprint_sha256: '9'.repeat(64) } });
  const forward = evaluateCrossCoherence(emptyInput({ records: [orphanA, orphanB] }));
  const reversed = evaluateCrossCoherence(emptyInput({ records: [orphanB, orphanA] }));
  assert.deepEqual(forward.findings.map((finding) => finding.code), ['route_budget_event_without_record', 'route_budget_event_without_record']);
  assert.deepEqual(reversed.findings, forward.findings);
  assert.deepEqual(reversed.counts_by_code, forward.counts_by_code);
});
