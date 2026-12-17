// C7-08 (GUB-017): direct-surface hardening of src/route-budget-reservation.ts.
// Pre-existing coverage (route-budget-reservation/-chaos/-refund/-refund-chaos/
// -ttl-chaos) exercises the module via CLI/persisted stores with well-typed
// inputs. This suite pins the direct surface the probes proved fail-open or
// raw: RegExp.test coercion aliasing non-string identities into the same ids,
// TypeError leaks from builders/stores/helpers on impossible inputs, and
// temporally impossible histories (events before the reservation, chain
// timestamps going backwards, refunds interleaved before the consumption they
// reverse) accepted by the projection/writers.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetConsumption,
  buildRouteBudgetRefund,
  buildRouteBudgetReservation,
  buildRouteBudgetStatus,
  consumeRouteBudget,
  listRouteBudgetConsumptions,
  listRouteBudgetReservations,
  refundRouteBudget,
  reserveRouteBudget,
  routeBudgetConsumptionId,
  routeBudgetRefundId,
  routeBudgetReservationExpiredAt,
  routeBudgetReservationFingerprint,
  routeBudgetReservationId,
  routeBudgetReleaseId,
} from '../src/route-budget-reservation.js';
import type { RouteBudgetConsumptionRecord, RouteBudgetRefundRecord } from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const RESERVED_AT = '2026-12-16T01:30:00.000Z';

function resolved() {
  const route: LogicalModelRoute = {
    profile: 'routine-engineering',
    capability: 'coding_and_tool_use',
    candidates: ['adapter-a', 'adapter-b'],
  };
  const plan: TaskPlan = {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'Reserve a declared budget ceiling locally',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only reservation'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  };
  return resolveLogicalRoute({ route, task: plan });
}

function reservation() {
  return buildRouteBudgetReservation({ resolution: resolved(), reserved_at: RESERVED_AT });
}

function consumption(amount: number, consumedAt: string, prior: readonly RouteBudgetConsumptionRecord[] = []) {
  return buildRouteBudgetConsumption({
    reservation: reservation(), consumptions: prior, amount, currency: 'USD', consumed_at: consumedAt,
  });
}

function refund(amount: number, refundedAt: string, priorConsumptions: readonly RouteBudgetConsumptionRecord[], priorRefunds: readonly RouteBudgetRefundRecord[] = []) {
  return buildRouteBudgetRefund({
    reservation: reservation(), consumptions: priorConsumptions, refunds: priorRefunds,
    amount, currency: 'USD', refunded_at: refundedAt,
  });
}

/** Fail-closed contract: a stable PT Error, never a raw TypeError/RangeError. */
function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error, 'esperado Error');
    assert.ok(!(error instanceof TypeError), `TypeError cru vazou: ${String(error)}`);
    assert.match(error.message, pattern);
    return true;
  });
}

async function assertStableReject(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof Error, 'esperado Error');
    assert.ok(!(error instanceof TypeError), `TypeError cru vazou: ${String(error)}`);
    assert.match(error.message, pattern);
    return true;
  });
}

test('C7-08 ids: non-string identities never coerce into a valid reservation/release key', () => {
  const record = reservation();
  // RegExp.test coerces: [TASK] and {toString} used to alias the legit id.
  assertStableThrow(() => routeBudgetReservationId([TASK] as unknown as string, 'routine-engineering'), /Task ID inválido/);
  assertStableThrow(() => routeBudgetReservationId(null as unknown as string, 'routine-engineering'), /Task ID inválido/);
  assertStableThrow(() => routeBudgetReservationId(TASK, undefined as unknown as string), /Perfil lógico inválido/);
  assertStableThrow(() => routeBudgetReservationId(TASK, ['routine-engineering'] as unknown as string), /Perfil lógico inválido/);
  assertStableThrow(() => routeBudgetReleaseId([record.reservation_id] as unknown as string, record.fingerprint_sha256), /inválida para baixa/);
  assertStableThrow(() => routeBudgetReleaseId(record.reservation_id, null as unknown as string), /Fingerprint de reserva inválido/);
  // Legit derivation stays byte-stable.
  assert.equal(routeBudgetReservationId(TASK, 'routine-engineering'), record.reservation_id);
});

test('C7-08 consumption/refund ids: null fields and coerced currency/fingerprint refuse with stable Error', () => {
  const record = reservation();
  assertStableThrow(() => routeBudgetConsumptionId(null as never), /inválida para consumo/);
  assertStableThrow(() => routeBudgetRefundId(null as never), /inválida para estorno/);
  assertStableThrow(() => routeBudgetConsumptionId({
    reservation_id: record.reservation_id, fingerprint_sha256: record.fingerprint_sha256,
    sequence: 1, accumulated_before: 0, amount: 1, currency: ['USD'] as unknown as string,
  }), /Moeda inválida para consumo/);
  assertStableThrow(() => routeBudgetRefundId({
    reservation_id: record.reservation_id, fingerprint_sha256: [record.fingerprint_sha256] as unknown as string,
    sequence: 1, refunded_before: 0, amount: 1, currency: 'USD',
  }), /Fingerprint de reserva inválido/);
});

test('C7-08 fingerprint/expiredAt: impossible inputs refuse stable instead of hashing/coercing absence', () => {
  assertStableThrow(() => routeBudgetReservationFingerprint(null as never), /fingerprint.*inválidos/);
  assertStableThrow(() => routeBudgetReservationFingerprint({} as never), /fingerprint.*inválidos/);
  assertStableThrow(() => routeBudgetReservationFingerprint({
    logical_profile: 'p', capability: 'c', workspace_id: 'w', task_id: TASK, risk_level: 'L2',
    budget: null, candidate_count: 1, require_independent_review: false, require_different_runtime_or_model: false,
  } as never), /fingerprint.*inválidos/);
  const record = reservation();
  assertStableThrow(() => routeBudgetReservationExpiredAt(null as never, RESERVED_AT), /Timestamp de avaliação da reserva inválido/);
  assertStableThrow(
    () => routeBudgetReservationExpiredAt({ ...record, expires_at: [RESERVED_AT] } as never, RESERVED_AT),
    /Timestamp de (expiração|avaliação) da reserva inválido/,
  );
  assertStableThrow(() => routeBudgetReservationExpiredAt(record, 123 as unknown as string), /Timestamp de avaliação da reserva inválido/);
});

test('C7-08 buildReservation: null input/resolution/budget and coerced fields refuse before any record exists', () => {
  assertStableThrow(() => buildRouteBudgetReservation(null as never), /Resolução inválida/);
  assertStableThrow(
    () => buildRouteBudgetReservation({ resolution: null, reserved_at: RESERVED_AT } as never),
    /Resolução inválida/,
  );
  assertStableThrow(
    () => buildRouteBudgetReservation({ resolution: { ...resolved(), budget: null }, reserved_at: RESERVED_AT } as never),
    /teto declarado válido/,
  );
  assertStableThrow(
    () => buildRouteBudgetReservation({ resolution: { ...resolved(), task_id: [TASK] }, reserved_at: RESERVED_AT } as never),
    /Task ID inválido/,
  );
  assertStableThrow(
    () => buildRouteBudgetReservation({ resolution: resolved(), reserved_at: 1766466600000 } as never),
    /Timestamp da reserva inválido/,
  );
});

test('C7-08 builders: null/collection-impossible chains refuse stable (never TypeError cru, never silent drop)', () => {
  const record = reservation();
  assertStableThrow(
    () => buildRouteBudgetConsumption({ reservation: record, consumptions: null, amount: 1, currency: 'USD', consumed_at: '2026-12-16T04:30:00.000Z' } as never),
    /consumo de orçamento de rota inválido/,
  );
  const sparseConsumptions: unknown[] = [];
  sparseConsumptions.length = 2;
  sparseConsumptions[1] = null;
  assertStableThrow(
    () => buildRouteBudgetConsumption({ reservation: record, consumptions: sparseConsumptions, amount: 1, currency: 'USD', consumed_at: '2026-12-16T04:30:00.000Z' } as never),
    /consumo de orçamento de rota inválido/,
  );
  assertStableThrow(
    () => buildRouteBudgetRefund({ reservation: null, consumptions: [], refunds: [], amount: 1, currency: 'USD', refunded_at: '2026-12-16T05:30:00.000Z' } as never),
    /Registro de (reserva|estorno) de orçamento de rota inválido/,
  );
  assertStableThrow(
    () => buildRouteBudgetStatus({ reservation: record, releases: null, consumptions: [], evaluated_at: '2026-12-16T06:00:00.000Z' } as never),
    /projeção do teto declarado/,
  );
  // Sparse consumptions in the projection were silently dropped by filter().
  const sparseStatus: unknown[] = [];
  sparseStatus.length = 1;
  assertStableThrow(
    () => buildRouteBudgetStatus({ reservation: record, releases: [], consumptions: sparseStatus, evaluated_at: '2026-12-16T06:00:00.000Z' } as never),
    /projeção do teto declarado/,
  );
});

test('C7-08 temporal: events before the reservation, decreasing chain timestamps and refunds before their consumption refuse keyless', () => {
  const record = reservation();
  const first = consumption(6, '2026-12-16T05:00:00.000Z');
  // Consumption timestamped before the reservation existed.
  assertStableThrow(
    () => buildRouteBudgetConsumption({ reservation: record, consumptions: [], amount: 1, currency: 'USD', consumed_at: '2026-12-16T01:00:00.000Z' }),
    /Timestamp do consumo inválido/,
  );
  assertStableThrow(
    () => buildRouteBudgetStatus({
      reservation: record, releases: [], evaluated_at: '2026-12-16T06:00:00.000Z',
      consumptions: [{ ...first, consumed_at: '2026-12-16T01:00:00.000Z' }],
    }),
    /historico|histórico temporalmente impossível/,
  );
  // Chain timestamps going backwards (consumption_id does not cover consumed_at).
  const second = consumption(3, '2026-12-16T06:00:00.000Z', [first]);
  assertStableThrow(
    () => buildRouteBudgetStatus({
      reservation: record, releases: [], evaluated_at: '2026-12-16T12:00:00.000Z',
      consumptions: [first, { ...second, consumed_at: '2026-12-16T04:00:00.000Z' }],
    }),
    /histórico temporalmente impossível/,
  );
  // Refund interleaved before the consumption it reverses: at 03:00 nothing
  // had been consumed, so cumulative refunded (6) exceeds consumed (0).
  assertStableThrow(() => refund(6, '2026-12-16T03:00:00.000Z', [first]), /histórico temporalmente impossível/);
  const earlyRefund = refund(6, '2026-12-16T06:00:00.000Z', [first]);
  assertStableThrow(
    () => buildRouteBudgetStatus({
      reservation: record, releases: [], evaluated_at: '2026-12-16T12:00:00.000Z',
      consumptions: [first], refunds: [{ ...earlyRefund, refunded_at: '2026-12-16T03:00:00.000Z' }],
    }),
    /histórico temporalmente impossível/,
  );
  // Coherent history still projects: equal instants are legitimate
  // same-millisecond ordering (consumption counts before refund at a tie).
  const coherent = buildRouteBudgetStatus({
    reservation: record, releases: [], evaluated_at: '2026-12-16T12:00:00.000Z',
    consumptions: [first, second],
    refunds: [refund(2, '2026-12-16T06:00:00.000Z', [first, second])],
  });
  assert.equal(coherent.gross_consumed_amount, 9);
  assert.equal(coherent.refunded_amount, 2);
  assert.equal(coherent.accumulated_amount, 7);
});

test('C7-08 stores: impossible directory/record refuse stable PT and temporal store writers persist nothing impossible', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-c708-'));
  t.after(async () => { await import('node:fs/promises').then(({ rm }) => rm(state, { recursive: true, force: true })); });
  await assertStableReject(listRouteBudgetReservations(null as never), /Diretório de estado inválido/);
  await assertStableReject(reserveRouteBudget(state, null as never), /Registro de reserva de orçamento de rota inválido/);
  await assertStableReject(consumeRouteBudget(state, null as never), /Registro de consumo de orçamento de rota inválido/);
  await assertStableReject(refundRouteBudget(state, null as never), /Registro de estorno de orçamento de rota inválido/);

  const record = reservation();
  await reserveRouteBudget(state, record);
  const first = consumption(6, '2026-12-16T05:00:00.000Z');
  await consumeRouteBudget(state, first);
  // Builder is a projection; the store is the temporal authority: a second
  // consumption timestamped before the first refuses and persists nothing.
  const backwards = consumption(3, '2026-12-16T04:00:00.000Z', [first]);
  await assertStableReject(consumeRouteBudget(state, backwards), /histórico temporalmente impossível/);
  assert.equal((await listRouteBudgetConsumptions(state)).length, 1);
  // Refund timestamped before any consumption existed refuses at the store.
  const goodRefund = refund(2, '2026-12-16T06:00:00.000Z', [first]);
  await assertStableReject(
    refundRouteBudget(state, { ...goodRefund, refunded_at: '2026-12-16T03:00:00.000Z' }),
    /histórico temporalmente impossível/,
  );
  const persisted = await refundRouteBudget(state, goodRefund);
  assert.equal(persisted.net_consumed_amount, 4);
});
