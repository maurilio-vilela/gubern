import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOperationalAlerts } from '../src/operational-alerts.js';
import type { SourceFreshnessEntry } from '../src/event-ledger.js';
import type { RecoveryInspection } from '../src/recovery-inspection.js';
import type { RuntimeSessionRecord } from '../src/runtime-session.js';
import type { RunnerRunRecord } from '../src/sandbox-runner.js';

// C6-06 (GUB-017): superfície direta de evaluateOperationalAlerts sob
// entradas extremas/malformadas — nunca TypeError cru, nunca alerta
// suprimido ou fabricado por coerção silenciosa, limiares nas bordas e
// ordem determinística sob qualquer permutação (inclusive empates).

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const TASK2 = 'task_22222222-2222-4222-8222-222222222222';
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const RUN2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const INVALID = /Entradas inválidas para os alertas operacionais\./;
const TEMPORAL = /Referência temporal ou limite de frescor inválido\./;

type AnyRecord = Record<string, unknown>;

function session(overrides: AnyRecord = {}): RuntimeSessionRecord {
  return {
    session_id: SESSION, task_id: TASK, workspace_id: 'firmvs',
    status: 'running', started_at: '2026-12-15T08:00:00.000Z', ...overrides,
  } as unknown as RuntimeSessionRecord;
}

function runnerRun(overrides: AnyRecord = {}): RunnerRunRecord {
  return {
    run_id: RUN, task_id: TASK, workspace_id: 'firmvs',
    status: 'running', started_at: '2026-12-15T08:00:00.000Z', ...overrides,
  } as unknown as RunnerRunRecord;
}

function lock(overrides: AnyRecord = {}): AnyRecord {
  return {
    kind: 'execution', name: 'profile-' + TASK + '.lock', task_id: TASK,
    workspace_id: 'firmvs', metadata: 'available',
    started_at: '2026-12-15T08:00:00.000Z', ...overrides,
  };
}

function source(overrides: AnyRecord = {}): SourceFreshnessEntry {
  return {
    workspace_id: 'firmvs', source_system: 'external-system', connection_id: 'conn-1',
    observed_at: '2026-12-15T09:00:00.000Z', received_at: '2026-12-15T09:00:00.000Z',
    observed_age_seconds: 10800, received_age_seconds: 10800, status: 'stale',
    ...overrides,
  } as unknown as SourceFreshnessEntry;
}

function recovery(overrides: AnyRecord = {}): RecoveryInspection {
  return { runtime: [], runner: [], gates: [], reviews: [], locks: [], ...overrides } as unknown as RecoveryInspection;
}

function input(overrides: AnyRecord = {}): AnyRecord {
  return {
    recovery: recovery(),
    gaps: { total_gaps: 0, counts_by_code: {} },
    sources: [],
    now: NOW,
    staleAfterSeconds: 3600,
    ...overrides,
  };
}

function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.ok(!(error instanceof TypeError), 'nunca TypeError cru: ' + String(error));
    assert.match(error.message, pattern);
    return true;
  });
}

test('operational alerts chaos: entrada/referência temporal estruturalmente impossível falha estável', () => {
  for (const bad of [null, undefined, 'x', 42, true, []]) {
    assertStableThrow(() => evaluateOperationalAlerts(bad as never), INVALID);
  }
  for (const badNow of ['2026-12-15T12:00:00.000Z', NOW.getTime(), null, undefined,
    { getTime: () => NOW.getTime(), toISOString: () => NOW.toISOString() }, []]) {
    assertStableThrow(() => evaluateOperationalAlerts(input({ now: badNow }) as never), TEMPORAL);
  }
  for (const badThreshold of ['3600', 3600n, null, undefined, true, {}]) {
    assertStableThrow(() => evaluateOperationalAlerts(input({ staleAfterSeconds: badThreshold }) as never), TEMPORAL);
  }
});

test('operational alerts chaos: coleções impossíveis e entradas não-objeto falham estáveis, sem contar caracteres', () => {
  assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: null }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: 'abc' }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: [] }) as never), INVALID);
  for (const bad of ['abc', 42, {}, null, undefined]) {
    assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: bad }) }) as never), INVALID);
    assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ runner: bad }) }) as never), INVALID);
    assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ locks: bad }) }) as never), INVALID);
    assertStableThrow(() => evaluateOperationalAlerts(input({ sources: bad }) as never), INVALID);
  }
  for (const badEntry of [null, undefined, 'x', 42, true, []]) {
    assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [badEntry] }) }) as never), INVALID);
    assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ runner: [badEntry] }) }) as never), INVALID);
    assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ locks: [badEntry] }) }) as never), INVALID);
    assertStableThrow(() => evaluateOperationalAlerts(input({ sources: [badEntry] }) as never), INVALID);
  }
  // String como coleção não vira sessões-caractere nem fontes fabricadas.
  assertStableThrow(() => evaluateOperationalAlerts(input({ sources: 'abc' }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: 'abc' }) }) as never), INVALID);
});

test('operational alerts chaos: status forjado de sessão/runner não suprime a avaliação em silêncio', () => {
  for (const badStatus of ['RUNNING', 'Running', 'garbage', '', 123, null, undefined, true, {}]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ status: badStatus })] }) }) as never),
      INVALID,
    );
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runner: [runnerRun({ status: badStatus })] }) }) as never),
      INVALID,
    );
  }
  // Status terminal forjado/inválido também falha: a validação é prévia,
  // não depende de o alerta ser ou não emitido.
  assertStableThrow(
    () => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ status: 'done', started_at: '2026-12-15T11:59:00.000Z' })] }) }) as never),
    INVALID,
  );
  // Todos os status terminais legítimos seguem ignorados sem alerta.
  for (const terminal of ['succeeded', 'failed', 'blocked', 'needs_approval', 'cancelled', 'timed_out', 'output_limit', 'spawn_error', 'protocol_error', 'interrupted']) {
    const report = evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ status: terminal })] }) }) as never);
    assert.equal(report.total_alerts, 0, terminal);
  }
  for (const terminal of ['completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error']) {
    const report = evaluateOperationalAlerts(input({ recovery: recovery({ runner: [runnerRun({ status: terminal })] }) }) as never);
    assert.equal(report.total_alerts, 0, terminal);
  }
});

test('operational alerts chaos: started_at não-string nunca é coagido por Date.parse', () => {
  const coerced = { toString: () => '2026-12-15T08:00:00.000Z' };
  for (const bad of [0, 2020, null, coerced, [], {}]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ started_at: bad })] }) }) as never),
      INVALID,
    );
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runner: [runnerRun({ started_at: bad })] }) }) as never),
      INVALID,
    );
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ locks: [lock({ started_at: bad })] }) }) as never),
      INVALID,
    );
  }
  // Ausência e texto ilegível seguem sem alerta por idade (contrato vigente).
  const absent = evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ started_at: undefined })] }) }) as never);
  assert.equal(absent.total_alerts, 0);
  const illegible = evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ started_at: 'not-a-date' })] }) }) as never);
  assert.equal(illegible.total_alerts, 0);
});

test('operational alerts chaos: identificadores de sessão/runner não-string não vazam corrompidos para o alerta', () => {
  for (const bad of [123, null, undefined, {}, [], true]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ workspace_id: bad })] }) }) as never),
      INVALID,
    );
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ task_id: bad })] }) }) as never),
      INVALID,
    );
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runtime: [session({ session_id: bad })] }) }) as never),
      INVALID,
    );
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ runner: [runnerRun({ run_id: bad })] }) }) as never),
      INVALID,
    );
  }
  // O valor hostil nunca aparece na mensagem de erro estável.
  assert.throws(
    () => evaluateOperationalAlerts(input({
      recovery: recovery({ runtime: [session({ workspace_id: { toString: () => 'SECRET-PATH-XYZ' } })] }),
    }) as never),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes('SECRET-PATH-XYZ'), false);
      return true;
    },
  );
});

test('operational alerts chaos: locks com espécie/metadado/campos forjados falham estáveis', () => {
  for (const badKind of ['bogus', '', 5, null, undefined, {}]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ locks: [lock({ kind: badKind })] }) }) as never),
      INVALID,
    );
  }
  for (const badMetadata of ['present', '', 5, null, undefined, {}]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ locks: [lock({ metadata: badMetadata })] }) }) as never),
      INVALID,
    );
  }
  for (const badName of [123, null, undefined, {}, []]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ recovery: recovery({ locks: [lock({ name: badName })] }) }) as never),
      INVALID,
    );
  }
  for (const field of ['workspace_id', 'task_id', 'session_id']) {
    for (const bad of [123, null, {}, []]) {
      assertStableThrow(
        () => evaluateOperationalAlerts(input({ recovery: recovery({ locks: [lock({ [field]: bad })] }) }) as never),
        INVALID,
      );
    }
    // Campo opcional ausente segue válido e omitido do alerta.
    const partial = lock(); delete partial[field];
    const report = evaluateOperationalAlerts(input({ recovery: recovery({ locks: [partial] }) }) as never);
    assert.equal(report.alerts[0]!.code, 'local_lock_present');
    assert.equal(field in report.alerts[0]!, false);
  }
});

test('operational alerts chaos: lacunas forjadas não suprimem nem fabricam o alerta de auditoria', () => {
  for (const badTotal of [Number.NaN, '2', '0', 0.5, -1, Infinity, -Infinity, null, undefined, {}, [], 2 ** 53, true]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ gaps: { total_gaps: badTotal, counts_by_code: { x: 1 } } }) as never),
      INVALID,
    );
  }
  for (const badCounts of [null, undefined, 'x', 42, [], true]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ gaps: { total_gaps: 1, counts_by_code: badCounts } }) as never),
      INVALID,
    );
  }
  for (const badValue of [Number.NaN, '1', -1, 1.5, Infinity, null, undefined, {}, 2 ** 53]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ gaps: { total_gaps: 1, counts_by_code: { x: badValue } } }) as never),
      INVALID,
    );
  }
  // Total e soma por código divergentes (relatório adulterado) falham fechados.
  assertStableThrow(() => evaluateOperationalAlerts(input({ gaps: { total_gaps: 2, counts_by_code: { x: 1 } } }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ gaps: { total_gaps: 0, counts_by_code: { x: 1 } } }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ gaps: { total_gaps: 1, counts_by_code: {} } }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ gaps: null }) as never), INVALID);
  assertStableThrow(() => evaluateOperationalAlerts(input({ gaps: 'x' }) as never), INVALID);
  // Relatório íntegro segue emitindo o agregado, agora copiado (sem aliasing).
  const counts: AnyRecord = { plan_missing_creation_event: 2 };
  const report = evaluateOperationalAlerts(input({ gaps: { total_gaps: 2, counts_by_code: counts } }) as never);
  assert.equal(report.alerts[0]!.total_gaps, 2);
  assert.deepEqual(report.alerts[0]!.counts_by_code, { plan_missing_creation_event: 2 });
  counts.plan_missing_creation_event = 99;
  assert.deepEqual(report.alerts[0]!.counts_by_code, { plan_missing_creation_event: 2 });
});

test('operational alerts chaos: status de fonte desconhecido não é rotulado como future-dated', () => {
  for (const badStatus of ['unknown', 'FRESH', 'Fresh', 'STALE', '', 123, null, undefined, {}, []]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ sources: [source({ status: badStatus })] }) as never),
      INVALID,
    );
  }
  for (const badWorkspace of [undefined, 123, {}, [], true]) {
    assertStableThrow(
      () => evaluateOperationalAlerts(input({ sources: [source({ workspace_id: badWorkspace })] }) as never),
      INVALID,
    );
  }
  for (const field of ['source_system', 'connection_id', 'observed_at', 'received_at']) {
    for (const bad of [123, null, undefined, {}, []]) {
      assertStableThrow(
        () => evaluateOperationalAlerts(input({ sources: [source({ [field]: bad })] }) as never),
        INVALID,
      );
    }
  }
  for (const field of ['observed_age_seconds', 'received_age_seconds']) {
    for (const bad of [Number.NaN, Infinity, '10800', 1.5, null, undefined, {}, 2 ** 53]) {
      assertStableThrow(
        () => evaluateOperationalAlerts(input({ sources: [source({ [field]: bad })] }) as never),
        INVALID,
      );
    }
  }
  // workspace null e idades negativas (produtor future-dated) seguem válidos.
  const report = evaluateOperationalAlerts(input({
    sources: [source({ workspace_id: null, status: 'future-dated', observed_age_seconds: -5, received_age_seconds: 0 })],
  }) as never);
  assert.equal(report.alerts[0]!.code, 'source_future_dated');
  assert.equal('workspace_id' in report.alerts[0]!, false);
});

test('operational alerts chaos: limiar exato não é stale, piso de segundos é o contrato', () => {
  const at = (msAgo: number) => new Date(NOW.getTime() - msAgo).toISOString();
  // Idade exatamente igual ao limiar: não stale; limiar + 1s: stale.
  assert.equal(evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(3_600_000) })] }),
  }) as never).total_alerts, 0);
  const over = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(3_601_000) })] }),
  }) as never);
  assert.equal(over.alerts[0]!.age_seconds, 3601);
  // Fração de segundo é truncada pelo piso: 3600,9s conta 3600 (não stale).
  const fracUnder = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(3_600_900) })] }),
  }) as never);
  assert.equal(fracUnder.total_alerts, 0);
  const fracOver = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(3_601_900) })] }),
  }) as never);
  assert.equal(fracOver.alerts[0]!.age_seconds, 3601);
  // Limiar mínimo 1: idade 1 não é stale, idade 2 é.
  assert.equal(evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(1_000) })] }), staleAfterSeconds: 1,
  }) as never).total_alerts, 0);
  assert.equal(evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(2_000) })] }), staleAfterSeconds: 1,
  }) as never).alerts[0]!.age_seconds, 2);
  // Limiar máximo: idade exatamente no teto não é stale.
  assert.equal(evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(31_536_000_000) })] }), staleAfterSeconds: 31_536_000,
  }) as never).total_alerts, 0);
  const maxOver = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: at(31_536_001_000) })] }), staleAfterSeconds: 31_536_000,
  }) as never);
  assert.equal(maxOver.alerts[0]!.age_seconds, 31_536_001);
  // Lock na borda: só o alerta de presença.
  const lockEdge = evaluateOperationalAlerts(input({
    recovery: recovery({ locks: [lock({ started_at: at(3_600_000) })] }),
  }) as never);
  assert.deepEqual(lockEdge.alerts.map((alert) => alert.code), ['local_lock_present']);
});

test('operational alerts chaos: idades extremas e futuras são exatas e estáveis', () => {
  const ancient = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: '0001-01-01T00:00:00.000Z' })] }),
  }) as never);
  const expectedAge = Math.floor((NOW.getTime() - Date.parse('0001-01-01T00:00:00.000Z')) / 1000);
  assert.equal(ancient.alerts[0]!.age_seconds, expectedAge);
  assert.ok(Number.isSafeInteger(ancient.alerts[0]!.age_seconds));
  // Futuro: idade negativa nunca é stale.
  const future = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: '2026-12-15T13:00:00.000Z' })] }),
  }) as never);
  assert.equal(future.total_alerts, 0);
  // Relógio no limite representável do Date segue determinístico.
  const maxNow = new Date(8_640_000_000_000_000);
  const atMax = evaluateOperationalAlerts(input({
    recovery: recovery({ runtime: [session({ started_at: '2026-12-15T08:00:00.000Z' })] }), now: maxNow,
  }) as never);
  assert.equal(atMax.alerts[0]!.age_seconds, Math.floor((maxNow.getTime() - Date.parse('2026-12-15T08:00:00.000Z')) / 1000));
});

test('operational alerts chaos: empates de ordenação são canônicos sob qualquer permutação', () => {
  const runtimeA = session({ status: 'running', started_at: '2026-12-15T08:00:00.000Z' });
  const runtimeB = session({ status: 'waiting', started_at: '2026-12-15T09:00:00.000Z' });
  const runnerA = runnerRun({ started_at: '2026-12-15T08:00:00.000Z' });
  const runnerB = runnerRun({ run_id: RUN, started_at: '2026-12-15T10:00:00.000Z' });
  const lockA = lock({ metadata: 'available', started_at: '2026-12-15T08:00:00.000Z' });
  const lockB = lock({ metadata: 'invalid', started_at: '2026-12-15T09:00:00.000Z' });
  const sourceA = source({ observed_age_seconds: 1, received_age_seconds: 2 });
  const sourceB = source({ observed_age_seconds: 3, received_age_seconds: 4 });
  const build = (reverse: boolean) => {
    const pick = <T,>(values: T[]): T[] => (reverse ? [...values].reverse() : values);
    return input({
      recovery: recovery({
        runtime: pick([runtimeA, runtimeB]), runner: pick([runnerA, runnerB]), locks: pick([lockA, lockB]),
      }),
      sources: pick([sourceA, sourceB]),
      gaps: { total_gaps: 1, counts_by_code: { plan_missing_creation_event: 1 } },
    }) as never;
  };
  const forward = evaluateOperationalAlerts(build(false));
  const reversed = evaluateOperationalAlerts(build(true));
  assert.deepEqual(reversed, forward);
  assert.ok(forward.total_alerts >= 8, 'fixture deve exercitar empates em todas as espécies');
});

test('operational alerts chaos: inundação determinística, entrada intacta e saída sem envenenamento', () => {
  const manySessions = Array.from({ length: 600 }, (_, i) => session({
    session_id: i % 2 === 0 ? SESSION : SESSION2,
    task_id: i % 3 === 0 ? TASK2 : TASK,
    status: i % 2 === 0 ? 'running' : 'waiting',
    started_at: new Date(NOW.getTime() - (7200 + i) * 1000).toISOString(),
  }));
  const manySources = Array.from({ length: 600 }, (_, i) => source({
    connection_id: 'conn-' + (i % 5),
    observed_age_seconds: i,
    received_age_seconds: i % 7,
  }));
  const make = (values: { runtime: RuntimeSessionRecord[]; sources: SourceFreshnessEntry[] }): AnyRecord => input({
    recovery: recovery({ runtime: values.runtime }), sources: values.sources,
  }) as unknown as AnyRecord;
  const first = evaluateOperationalAlerts(make({ runtime: manySessions, sources: manySources }) as never);
  const shuffled = evaluateOperationalAlerts(make({
    runtime: [...manySessions].reverse(), sources: [...manySources].reverse(),
  }) as never);
  assert.deepEqual(shuffled, first);
  // Contagens conferem com os alertas emitidos.
  const counted = Object.values(first.counts_by_code).reduce((acc, n) => acc + n, 0);
  assert.equal(counted, first.total_alerts);
  assert.equal(first.counts_by_code.runtime_session_stale, manySessions.length);
  // Entrada congelada é aceita e não é redigida; mutar a saída não envenena reruns.
  const frozen = input({
    recovery: recovery({ runtime: [Object.freeze(session())] }), gaps: Object.freeze({ total_gaps: 0, counts_by_code: Object.freeze({}) }),
  }) as never;
  assert.equal(evaluateOperationalAlerts(frozen).total_alerts, 1);
  const mutable = input({ recovery: recovery({ runtime: [session()] }) }) as never;
  const r1 = evaluateOperationalAlerts(mutable);
  (r1.alerts as unknown as AnyRecord[])[0]!.age_seconds = -1;
  (r1.alerts as unknown as AnyRecord[]).push({ code: 'local_lock_present' });
  const r2 = evaluateOperationalAlerts(mutable);
  assert.equal(r2.total_alerts, 1);
  assert.equal(r2.alerts[0]!.age_seconds, 14400);
});
