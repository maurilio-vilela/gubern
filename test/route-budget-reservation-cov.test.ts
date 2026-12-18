import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import {
  buildRouteBudgetConsumption,
  buildRouteBudgetRefund,
  buildRouteBudgetRelease,
  buildRouteBudgetReservation,
  consumeRouteBudget,
  listRouteBudgetConsumptions,
  listRouteBudgetRefunds,
  listRouteBudgetReleases,
  listRouteBudgetReservations,
  refundRouteBudget,
  releaseRouteBudget,
  reserveRouteBudget,
  routeBudgetConsumptionId,
} from '../src/route-budget-reservation.js';
import type {
  RouteBudgetConsumptionRecord,
  RouteBudgetRefundRecord,
  RouteBudgetReservationRecord,
} from '../src/route-budget-reservation.js';
import type { LogicalModelRoute } from '../src/model-routing.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// AUTO-29 (inventário nº 4): ramos não cobertos de
// src/route-budget-reservation.ts nas suítes exercitantes (medição da
// Frente 207-AUTO: 95,06% de linhas; re-medição desta frente nas suites
// diretas: 94,48%), pinados diretamente. SOMENTE TESTES — nenhum src/
// tocado; régua verificação-primeiro.
//
// Achados [ABERTA] registrados em .Codex/coord/inbox-human.md (pinados
// aqui como comportamento atual, sem afrouxar): (1) a publicação com o
// diretório de reservas somente-leitura (0500) propaga o EACCES cru do SO
// com o caminho absoluto do temporário nos quatro escritores (reserve,
// release, consume, refund), embora falhe fechada sem arquivo parcial
// nem resíduo .tmp; (2) list* com o diretório de estado apontando para um
// arquivo propaga o ENOTDIR cru com caminho absoluto vindo de
// readPrivateJsonRecords, embora o mesmo erro sob <arquivo>/sub seja
// embrulhado em mensagem estável PT. A CLI sanitiza a exibição (C7-19);
// a superfície direta, não.
//
// Resíduos honestos (sem gancho de sincronia determinístico, não
// forjados): um ramo de stableOsError (JS 80) sem `code`, que nenhum erro
// real do SO alcança; a guarda "resolve para fora do estado
// local" de reservationsDirectory (JS 413-414), inalcançável sem uma
// corrida entre lstat e realpath (o symlink direto é recusado antes, na
// guarda de permissões); e o fechamento do handle no catch de
// publicação quando a falha ocorre depois do open (só a falha do open
// é reproduzível deterministicamente neste ambiente).

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const RESERVED_AT = '2026-12-16T01:30:00.000Z';
const CONSUMED_AT = '2026-12-16T04:30:00.000Z';
const REFUNDED_AT = '2026-12-16T05:30:00.000Z';
const RELEASED_AT = '2026-12-16T06:00:00.000Z';

function route(): LogicalModelRoute {
  return { profile: 'routine-engineering', capability: 'coding_and_tool_use', candidates: ['adapter-a', 'adapter-b'] };
}

function plan(taskId: string, overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: taskId,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'AUTO-29 coverage pins directly',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function reservation(taskId: string = TASK): RouteBudgetReservationRecord {
  return buildRouteBudgetReservation({
    resolution: resolveLogicalRoute({ route: route(), task: plan(taskId) }),
    reserved_at: RESERVED_AT,
  });
}

function consumption(
  record: RouteBudgetReservationRecord,
  amount: number,
  prior: readonly RouteBudgetConsumptionRecord[] = [],
): RouteBudgetConsumptionRecord {
  return buildRouteBudgetConsumption({
    reservation: record, consumptions: prior, amount, currency: 'USD', consumed_at: CONSUMED_AT,
  });
}

function refund(
  record: RouteBudgetReservationRecord,
  amount: number,
  priorConsumptions: readonly RouteBudgetConsumptionRecord[],
  priorRefunds: readonly RouteBudgetRefundRecord[] = [],
): RouteBudgetRefundRecord {
  return buildRouteBudgetRefund({
    reservation: record, consumptions: priorConsumptions, refunds: priorRefunds,
    amount, currency: 'USD', refunded_at: REFUNDED_AT,
  });
}

async function tempState(t: test.TestContext): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-route-cov-'));
  t.after(async () => {
    await chmod(join(state, 'route-reservations'), 0o700).catch(() => undefined);
    await rm(state, { recursive: true, force: true });
  });
  return state;
}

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

test('AUTO-29: buildRouteBudgetReservation recusa teto forjado e candidate_count inválido na resolução já resolvida', () => {
  const base = resolveLogicalRoute({ route: route(), task: plan(TASK) });
  assert.equal(base.status, 'resolved_unverified');

  const badBudgets: unknown[] = [
    { ...(base.budget as object), source: 'other' },
    { ...(base.budget as object), max_estimated_cost: null },
    { ...(base.budget as object), max_estimated_cost: -1 },
    { ...(base.budget as object), max_estimated_cost: Number.POSITIVE_INFINITY },
    { ...(base.budget as object), max_estimated_cost: '10' },
    { ...(base.budget as object), currency: null },
    { ...(base.budget as object), currency: 'usd' },
    { ...(base.budget as object), currency: 'US' },
    { ...(base.budget as object), max_runtime_seconds: null },
    { ...(base.budget as object), max_runtime_seconds: 0 },
    { ...(base.budget as object), max_runtime_seconds: 1.5 },
    { ...(base.budget as object), max_model_calls: 0 },
    { ...(base.budget as object), max_model_calls: 2.5 },
    null,
    'teto',
  ];
  for (const budget of badBudgets) {
    const forged = structuredClone(base) as unknown as Record<string, unknown>;
    forged.budget = budget;
    assertStableThrow(
      () => buildRouteBudgetReservation({
        resolution: forged as never, reserved_at: RESERVED_AT,
      }),
      /teto declarado válido do envelope da tarefa/,
    );
  }

  for (const candidateCount of [0, -1, 1.5, '2', null]) {
    const forged = structuredClone(base) as unknown as Record<string, unknown>;
    forged.candidate_count = candidateCount;
    assertStableThrow(
      () => buildRouteBudgetReservation({
        resolution: forged as never, reserved_at: RESERVED_AT,
      }),
      /candidates declarados/,
    );
  }
});

test('AUTO-29: buildRouteBudgetRelease recusa entrada impossível e timestamp anterior à reserva, sem mutar a entrada', () => {
  const record = reservation();
  const before = JSON.stringify(record);

  assertStableThrow(() => buildRouteBudgetRelease(null as never), /Registro de reserva de orçamento de rota inválido/);
  assertStableThrow(
    () => buildRouteBudgetRelease({ reservation: null, released_at: RELEASED_AT } as never),
    /Registro de reserva de orçamento de rota inválido/,
  );
  assertStableThrow(
    () => buildRouteBudgetRelease({ reservation: record, released_at: 'not-a-date' }),
    /^Timestamp da baixa inválido\.$/,
  );
  assertStableThrow(
    () => buildRouteBudgetRelease({ reservation: record, released_at: 42 as never }),
    /^Timestamp da baixa inválido\.$/,
  );
  assertStableThrow(
    () => buildRouteBudgetRelease({ reservation: record, released_at: '2026-12-16T00:00:00.000Z' }),
    /anterior à reserva/,
  );
  assert.equal(JSON.stringify(record), before);
});

test('AUTO-29: releaseRouteBudget recusa registro impossível e baixa anterior à reserva persistida', async (t) => {
  const state = await tempState(t);
  const record = reservation();
  await reserveRouteBudget(state, record);

  await assertStableReject(releaseRouteBudget(state, null as never), /Registro de baixa de orçamento de rota inválido/);
  await assertStableReject(releaseRouteBudget(state, [] as never), /Registro de baixa de orçamento de rota inválido/);

  const release = buildRouteBudgetRelease({ reservation: record, released_at: RELEASED_AT });
  const forged = { ...release, released_at: '2026-12-16T00:00:00.000Z' };
  await assertStableReject(
    releaseRouteBudget(state, forged),
    /timestamp anterior à reserva/,
  );
  assert.deepEqual(await listRouteBudgetReleases(state), []);
});

test('AUTO-29: listagens recusam diretório de estado impossível e embrulham <arquivo>/sub em erro estável', async (t) => {
  const state = await tempState(t);
  const file = join(state, 'arquivo');
  await writeFile(file, 'x');

  const lists = [
    listRouteBudgetReservations,
    listRouteBudgetReleases,
    listRouteBudgetConsumptions,
    listRouteBudgetRefunds,
  ];
  for (const list of lists) {
    await assertStableReject(list('' as never), /Diretório de estado inválido para orçamento de rota/);
    await assertStableReject(list(null as never), /Diretório de estado inválido para orçamento de rota/);
    await assertStableReject(list(42 as never), /Diretório de estado inválido para orçamento de rota/);
    await assertStableReject(
      list(join(file, 'sub')),
      /^Diretório de estado de orçamento de rota inacessível\.$/,
    );
    assert.deepEqual(await list(join(state, 'inexistente')), []);
  }
});

test('AUTO-29: reservationsDirectory recusa estado-arquivo, subdiretório-arquivo, permissões amplas e symlink', async (t) => {
  const record = reservation();

  const fileState = await tempState(t);
  const file = join(fileState, 'arquivo');
  await writeFile(file, 'x');
  await assertStableReject(
    reserveRouteBudget(file, record),
    /^Diretório de reservas de orçamento de rota inacessível\.$/,
  );

  const innerFileState = await tempState(t);
  await writeFile(join(innerFileState, 'route-reservations'), 'x');
  await assertStableReject(
    reserveRouteBudget(innerFileState, record),
    /^Diretório de reservas de orçamento de rota inacessível\.$/,
  );

  const broadState = await tempState(t);
  await mkdir(join(broadState, 'route-reservations'), { mode: 0o755 });
  await chmod(join(broadState, 'route-reservations'), 0o755);
  await assertStableReject(
    reserveRouteBudget(broadState, record),
    /inválido ou com permissões amplas/,
  );

  const linkState = await tempState(t);
  const outside = await tempState(t);
  await symlink(outside, join(linkState, 'route-reservations'));
  await assertStableReject(
    reserveRouteBudget(linkState, record),
    /inválido ou com permissões amplas/,
  );
  assert.deepEqual(await readdir(outside), []);
});

test('AUTO-29: buildRouteBudgetConsumption recusa moeda divergente e registros de outra reserva nas cadeias', () => {
  const record = reservation();
  const other = reservation(TASK2);
  const otherConsumption = consumption(other, 1);
  const otherRefund = refund(other, 0.5, [otherConsumption]);

  assertStableThrow(
    () => buildRouteBudgetConsumption({
      reservation: record, consumptions: [], amount: 1, currency: 'EUR', consumed_at: CONSUMED_AT,
    }),
    /Moeda divergente do teto declarado da reserva/,
  );
  assertStableThrow(
    () => buildRouteBudgetConsumption({
      reservation: record, consumptions: [otherConsumption], amount: 1, currency: 'USD', consumed_at: CONSUMED_AT,
    }),
    /consumo de outra reserva na cadeia/,
  );
  assertStableThrow(
    () => buildRouteBudgetConsumption({
      reservation: record, consumptions: [], refunds: [otherRefund], amount: 1, currency: 'USD', consumed_at: CONSUMED_AT,
    }),
    /estorno de outra reserva na cadeia/,
  );
});

test('AUTO-29: buildRouteBudgetRefund recusa consumo e estorno de outra reserva nas cadeias', () => {
  const record = reservation();
  const other = reservation(TASK2);
  const own = consumption(record, 2);
  const otherConsumption = consumption(other, 1);
  const otherRefund = refund(other, 0.5, [otherConsumption]);

  assertStableThrow(
    () => buildRouteBudgetRefund({
      reservation: record, consumptions: [otherConsumption], refunds: [], amount: 1, currency: 'USD', refunded_at: REFUNDED_AT,
    }),
    /consumo de outra reserva na cadeia/,
  );
  assertStableThrow(
    () => buildRouteBudgetRefund({
      reservation: record, consumptions: [own], refunds: [otherRefund], amount: 1, currency: 'USD', refunded_at: REFUNDED_AT,
    }),
    /estorno de outra reserva na cadeia/,
  );
});

test('AUTO-29: consumeRouteBudget recusa consumo forjado acima do teto declarado, sem escrever arquivo', async (t) => {
  const state = await tempState(t);
  const record = reservation();
  await reserveRouteBudget(state, record);

  const valid = consumption(record, 1);
  const forged: RouteBudgetConsumptionRecord = {
    ...valid,
    amount: 999,
    accumulated_after: 999,
    consumption_id: routeBudgetConsumptionId({
      reservation_id: valid.reservation_id,
      fingerprint_sha256: valid.fingerprint_sha256,
      sequence: valid.sequence,
      accumulated_before: valid.accumulated_before,
      amount: 999,
      currency: valid.currency,
    }),
  };
  await assertStableReject(consumeRouteBudget(state, forged), /Consumo excede o teto declarado da reserva/);
  assert.deepEqual(await listRouteBudgetConsumptions(state), []);
  const entries = await readdir(join(state, 'route-reservations'));
  assert.deepEqual(entries.filter((name) => name.startsWith('consumption-')), []);
});

test('AUTO-29: publicação concorrente idêntica de consumo/estorno/baixa preserva exatamente um registro', async (t) => {
  // Consumo: três escritores do mesmo registro — exatamente um vence; os
  // demais falham fechados com erro estável PT, sem arquivo parcial.
  const consumeState = await tempState(t);
  const record = reservation();
  await reserveRouteBudget(consumeState, record);
  const cons = consumption(record, 1);
  const consumeResults = await Promise.allSettled([
    consumeRouteBudget(consumeState, cons),
    consumeRouteBudget(consumeState, cons),
    consumeRouteBudget(consumeState, cons),
  ]);
  assert.equal(consumeResults.filter((r) => r.status === 'fulfilled').length, 1);
  for (const result of consumeResults) {
    if (result.status === 'rejected') {
      assert.match(result.reason.message, /Consumo de orçamento de rota (já existe|divergente)/);
    }
  }
  assert.equal((await listRouteBudgetConsumptions(consumeState)).length, 1);
  const consumeEntries = await readdir(join(consumeState, 'route-reservations'));
  assert.equal(consumeEntries.filter((name) => name.startsWith('consumption-')).length, 1);
  assert.deepEqual(consumeEntries.filter((name) => name.endsWith('.tmp')), []);

  // Estorno: idem sobre a cadeia de consumo.
  const refundState = await tempState(t);
  await reserveRouteBudget(refundState, record);
  await consumeRouteBudget(refundState, cons);
  const ref = refund(record, 0.5, [cons]);
  const refundResults = await Promise.allSettled([
    refundRouteBudget(refundState, ref),
    refundRouteBudget(refundState, ref),
  ]);
  assert.equal(refundResults.filter((r) => r.status === 'fulfilled').length, 1);
  for (const result of refundResults) {
    if (result.status === 'rejected') {
      assert.match(result.reason.message, /Estorno de orçamento de rota (já existe|divergente)/);
    }
  }
  assert.equal((await listRouteBudgetRefunds(refundState)).length, 1);

  // Baixa: exatamente um created:true; os demais ou são replay
  // (created:false) ou falham fechados com erro estável PT enquanto o
  // vencedor publica — nunca dois registros nem created:true duplicado.
  const releaseState = await tempState(t);
  await reserveRouteBudget(releaseState, record);
  const rel = buildRouteBudgetRelease({ reservation: record, released_at: RELEASED_AT });
  const releaseResults = await Promise.allSettled([
    releaseRouteBudget(releaseState, rel),
    releaseRouteBudget(releaseState, rel),
    releaseRouteBudget(releaseState, rel),
  ]);
  const created = releaseResults.filter((r) => r.status === 'fulfilled' && r.value.created);
  assert.equal(created.length, 1);
  for (const result of releaseResults) {
    if (result.status === 'rejected') {
      assert.match(
        result.reason.message,
        /baixa .*já existe|fingerprint difere|permissões amplas|inacessível|divergente/,
      );
    } else {
      assert.equal(result.value.record.release_id, rel.release_id);
    }
  }
  assert.equal((await listRouteBudgetReleases(releaseState)).length, 1);
});

test('AUTO-29: diretório somente-leitura na publicação falha fechado sem arquivo parcial (EACCES cru pinado, ver cabeçalho)', async (t) => {
  const record = reservation();
  const cons = consumption(record, 1);
  const rel = buildRouteBudgetRelease({ reservation: record, released_at: RELEASED_AT });
  const ref = refund(record, 0.5, [cons]);

  async function expectReadOnlyPublishFailure(
    state: string,
    publish: () => Promise<unknown>,
  ): Promise<void> {
    const directory = join(state, 'route-reservations');
    await chmod(directory, 0o500);
    try {
      await assert.rejects(publish(), (error: unknown) => {
        assert.ok(error instanceof Error, 'esperado Error');
        assert.equal((error as NodeJS.ErrnoException).code, 'EACCES');
        return true;
      });
    } finally {
      await chmod(directory, 0o700);
    }
    const entries = await readdir(directory);
    assert.deepEqual(entries.filter((name) => name.endsWith('.tmp')), []);
  }

  // reserve: subdiretório pré-criado somente-leitura.
  const reserveState = await tempState(t);
  await mkdir(join(reserveState, 'route-reservations'), { mode: 0o500 });
  await chmod(join(reserveState, 'route-reservations'), 0o500);
  await expectReadOnlyPublishFailure(reserveState, () => reserveRouteBudget(reserveState, record));
  assert.deepEqual(
    (await readdir(join(reserveState, 'route-reservations'))).filter((name) => name.endsWith('.json')),
    [],
  );

  // consume/release/refund: reserva (e consumo) já persistidos.
  const state = await tempState(t);
  await reserveRouteBudget(state, record);
  await expectReadOnlyPublishFailure(state, () => consumeRouteBudget(state, cons));
  assert.deepEqual(await listRouteBudgetConsumptions(state), []);

  await expectReadOnlyPublishFailure(state, () => releaseRouteBudget(state, rel));
  assert.deepEqual(await listRouteBudgetReleases(state), []);

  await consumeRouteBudget(state, cons);
  await expectReadOnlyPublishFailure(state, () => refundRouteBudget(state, ref));
  assert.deepEqual(await listRouteBudgetRefunds(state), []);
});
