import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeCostReport } from '../src/runtime-cost-report.js';
import type { RuntimeCostReport } from '../src/runtime-cost-report.js';
import type { RuntimeSessionRecord as SessionRecord } from '../src/runtime-session.js';

// Offline chaos suite for the runtime cost report over forged in-memory
// sessions (GUB-017, Camada 6 C6-05). The nominal aggregation is proven by
// test/runtime-cost-report.test.ts, the CLI reader (`runtime cost`) by
// test/cli.test.ts, and already-validated persisted sessions reaching no
// reader under corruption by test/runtime-session-chaos.test.ts; here only
// the builder's own direct surface is probed. Structurally impossible
// inputs (non-array collection, non-object entries, non-string pattern
// fields coerced by RegExp) must fail with a stable error — never a raw
// TypeError and never a silently corrupted report — and monetary/integer
// totals must stay deterministic and inside the safe range. The builder is
// a pure read-only projection: no price is looked up, no official billing
// is claimed, and forged sessions live only in memory here.

const CANARY = 'CANARY-C6-05-PAYLOAD';
const INVALID_COLLECTION = /Coleção de sessões inválida no relatório de custo\./;
const INVALID_OPTIONS = /Opções inválidas para o relatório de custo\./;
const INVALID_SESSION = /Sessão de runtime inválida no relatório de custo\./;
const INVALID_WORKSPACE = /Sessão de runtime com workspace_id inválido no relatório de custo\./;
const INVALID_FILTER = /Workspace inválido para o relatório de custo\./;
const invalidField = (field: string) =>
  new RegExp('Campo de uso reportado inválido no relatório de custo: ' + field + '\\.');

const build = buildRuntimeCostReport as (sessions: unknown, options?: unknown) => RuntimeCostReport;

let sequence = 0;

function session(overrides: Record<string, unknown> = {}): SessionRecord {
  sequence += 1;
  const id = '31111111-1111-4111-8111-' + String(sequence).padStart(12, '0');
  return {
    schema_version: 1,
    protocol: 'gubern.runtime.v1',
    session_id: id,
    task_id: 'task_11111111-1111-4111-8111-111111111111',
    workspace_id: 'firmvs',
    profile_id: 'worker',
    command_sha256: 'a'.repeat(64),
    status: 'succeeded',
    started_at: '2026-12-12T12:00:00.000Z',
    ...overrides,
  } as unknown as SessionRecord;
}

const FULL_USD = {
  input_tokens: 10, output_tokens: 20, estimated_cost: 0.25, currency: 'USD', runtime_seconds: 3,
};

function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error, 'must throw an Error');
    assert.ok(!(error instanceof TypeError), 'must never throw a raw TypeError: ' + String(error));
    assert.match((error as Error).message, pattern);
    assert.doesNotMatch((error as Error).message, new RegExp(CANARY));
    return true;
  });
}

test('cost report: structurally impossible collections and options fail stable, never TypeError', () => {
  for (const forged of [null, undefined, {}, 'firmvs', 42, true]) {
    assertStableThrow(() => build(forged), INVALID_COLLECTION);
  }
  for (const forgedOptions of [null, 'firmvs', 42, true, []]) {
    assertStableThrow(() => build([], forgedOptions), INVALID_OPTIONS);
  }
  // Omitted options and an empty options object stay valid.
  assert.equal(build([]).sessions_checked, 0);
  assert.equal(build([], {}).sessions_checked, 0);
  assert.equal(build([], undefined).sessions_checked, 0);
});

test('cost report: structurally impossible session entries fail stable and leave input untouched', () => {
  for (const forged of [null, undefined, 'firmvs', 42, true, [], ['firmvs']]) {
    assertStableThrow(() => build([forged]), INVALID_SESSION);
  }
  // Empty holes in a sparse collection are missing entries, not sessions.
  assertStableThrow(() => build(new Array(3)), INVALID_SESSION);
  const input = [null, session({ ...FULL_USD, note: CANARY })];
  const snapshot = JSON.stringify(input);
  assertStableThrow(() => build(input), INVALID_SESSION);
  assert.equal(JSON.stringify(input), snapshot);
});

test('cost report: non-string workspace_id and workspace filter never pass by regex coercion', () => {
  const forgedWorkspaces: Record<string, unknown>[] = [
    { workspace_id: undefined },
    { workspace_id: null },
    { workspace_id: 123 },
    { workspace_id: true },
    { workspace_id: { toString: () => 'firmvs' } },
    { workspace_id: new String('firmvs') },
    { workspace_id: ['firmvs'] },
    { workspace_id: 'firmvs ' },
    { workspace_id: 'firmvs\n' },
    { workspace_id: 'a'.repeat(64) },
    { workspace_id: CANARY },
  ];
  for (const overrides of forgedWorkspaces) {
    const forged = session({ ...FULL_USD, ...overrides });
    if (overrides.workspace_id === undefined) delete (forged as unknown as Record<string, unknown>).workspace_id;
    assertStableThrow(() => build([forged]), INVALID_WORKSPACE);
  }
  for (const filter of [null, 123, true, { toString: () => 'firmvs' }, new String('firmvs'), ['firmvs'], '']) {
    assertStableThrow(() => build([session({ ...FULL_USD })], { workspaceId: filter }), INVALID_FILTER);
  }
  // Boundary that stays valid: the longest pattern-conforming workspace id.
  const longest = 'a'.repeat(63);
  const report = build([session({ ...FULL_USD, workspace_id: longest })], { workspaceId: longest });
  assert.equal(report.workspaces[0]!.workspace_id, longest);
  assert.equal(report.complete, true);
});

test('cost report: non-string currency and non-number usage fields fail stable', () => {
  for (const currency of [{ toString: () => 'USD' }, new String('USD'), 123, null, true, ['USD'], 'US', 'USDA', 'usd', ' USD', 'USD\n']) {
    assertStableThrow(() => build([session({ ...FULL_USD, currency })]), invalidField('currency'));
  }
  for (const field of ['input_tokens', 'output_tokens', 'runtime_seconds'] as const) {
    for (const value of ['10', null, true, 1.5, Number.NaN, Number.POSITIVE_INFINITY, { valueOf: () => 10 }]) {
      assertStableThrow(() => build([session({ ...FULL_USD, [field]: value })]), invalidField(field));
    }
  }
  for (const value of ['1.5', null, true, { valueOf: () => 2 }, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assertStableThrow(() => build([session({ ...FULL_USD, estimated_cost: value })]), invalidField('estimated_cost'));
  }
});

test('cost report: totals overflowing the safe range fail closed instead of corrupting', () => {
  const MAX = Number.MAX_SAFE_INTEGER;
  assertStableThrow(
    () => build([session({ ...FULL_USD, input_tokens: MAX }), session({ ...FULL_USD, input_tokens: MAX })]),
    invalidField('input_tokens'),
  );
  assertStableThrow(
    () => build([session({ ...FULL_USD, output_tokens: MAX }), session({ ...FULL_USD, output_tokens: 1 })]),
    invalidField('output_tokens'),
  );
  assertStableThrow(
    () => build([session({ ...FULL_USD, runtime_seconds: MAX }), session({ ...FULL_USD, runtime_seconds: MAX })]),
    invalidField('runtime_seconds'),
  );
  assertStableThrow(
    () => build([session({ ...FULL_USD, estimated_cost: 1e308 }), session({ ...FULL_USD, estimated_cost: 1e308 })]),
    invalidField('estimated_cost'),
  );
  // Exactly at the safe boundary stays valid and exact.
  const atMax = build([session({ ...FULL_USD, input_tokens: MAX, estimated_cost: 1e308 })]);
  assert.equal(atMax.workspaces[0]!.input_tokens_total, MAX);
  assert.equal(atMax.workspaces[0]!.costs_by_currency[0]!.estimated_cost_total, 1e308);
});

test('cost report: monetary sums are permutation-invariant (canonical order, no invented rounding)', () => {
  const costs = [1e16, 1, 1, 0.1, 0.2, 0.3, 12345.6789, 2];
  const permutations = [
    costs,
    [...costs].reverse(),
    [costs[3]!, costs[0]!, costs[7]!, costs[1]!, costs[5]!, costs[2]!, costs[6]!, costs[4]!],
  ];
  const reports = permutations.map((values) =>
    build(values.map((estimated_cost) => session({ ...FULL_USD, estimated_cost }))));
  // Independent oracle: the same values summed in ascending canonical order.
  const expected = [...costs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).reduce((sum, v) => sum + v, 0);
  for (const report of reports) {
    assert.deepEqual(report, reports[0]!);
    assert.equal(report.workspaces[0]!.costs_by_currency[0]!.estimated_cost_total, expected);
    assert.equal(report.workspaces[0]!.costs_by_currency[0]!.sessions_reported, costs.length);
  }
  // Integer totals are exact under permutation inside the safe range.
  const ints = [MAX_SAFE_A, 7, 11, 13].map((input_tokens) => session({ ...FULL_USD, input_tokens }));
  const forward = build(ints);
  assert.deepEqual(build([...ints].reverse()), forward);
  assert.equal(forward.workspaces[0]!.input_tokens_total, MAX_SAFE_A + 31);
});

const MAX_SAFE_A = 9007199254740000;

test('cost report: zero and negative-zero usage stay reported zeros, never unknown', () => {
  const report = build([
    session({ input_tokens: 0, output_tokens: -0, estimated_cost: -0, currency: 'USD', runtime_seconds: 0 }),
    session({ input_tokens: -0, output_tokens: 0, estimated_cost: 0, currency: 'USD', runtime_seconds: -0 }),
  ]);
  assert.equal(report.complete, true);
  assert.equal(report.sessions_with_usage, 2);
  const [workspace] = report.workspaces;
  assert.equal(workspace!.input_tokens_total, 0);
  assert.ok(Object.is(workspace!.input_tokens_total, 0));
  assert.ok(Object.is(workspace!.costs_by_currency[0]!.estimated_cost_total, 0));
  assert.deepEqual(workspace!.costs_by_currency, [
    { currency: 'USD', estimated_cost_total: 0, sessions_reported: 2 },
  ]);
});

test('cost report: validation covers out-of-scope sessions and never leaks payload text', () => {
  const invalidOutside = [
    session({ workspace_id: 'dialogix', ...FULL_USD, input_tokens: -1, note: CANARY }),
    session({ ...FULL_USD }),
  ];
  const snapshot = JSON.stringify(invalidOutside);
  assertStableThrow(() => build(invalidOutside, { workspaceId: 'firmvs' }), invalidField('input_tokens'));
  assert.equal(JSON.stringify(invalidOutside), snapshot);

  const report = build([
    session({ ...FULL_USD, note: CANARY, nested: { marker: CANARY } }),
    session({ workspace_id: 'dialogix', ...FULL_USD, estimated_cost: 1 }),
  ]);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(CANARY));
  assert.equal(report.cost_verification, 'unverified');
  assert.equal(report.cost_source, 'worker_reported');
  assert.equal(report.official_billing, false);
});

test('cost report: frozen input, flood determinism, and mutation of the output cannot poison reruns', () => {
  const frozen = Object.freeze([
    Object.freeze(session({ ...FULL_USD, estimated_cost: 0.1 })),
    Object.freeze(session({ ...FULL_USD, estimated_cost: 0.2, currency: 'BRL' })),
  ]);
  const first = build(frozen);
  (first.workspaces[0]!.costs_by_currency as unknown[]).push({ currency: 'XXX', estimated_cost_total: 9, sessions_reported: 9 });
  assert.deepEqual(build(frozen), build([frozen[1]!, frozen[0]!]));

  const flood: SessionRecord[] = [];
  for (let index = 0; index < 1200; index += 1) {
    flood.push(session({
      ...FULL_USD,
      workspace_id: index % 3 === 0 ? 'dialogix' : 'firmvs',
      currency: index % 2 === 0 ? 'USD' : 'BRL',
      estimated_cost: (index % 7) * 0.1,
      note: CANARY,
    }));
  }
  const snapshot = JSON.stringify(flood);
  const forward = build(flood);
  assert.deepEqual(build([...flood].reverse()), forward);
  assert.equal(JSON.stringify(flood), snapshot);
  assert.doesNotMatch(JSON.stringify(forward), new RegExp(CANARY));
  assert.equal(forward.sessions_checked, 1200);
  assert.equal(forward.complete, true);
});
