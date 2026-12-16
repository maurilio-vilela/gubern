import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeCostReport } from '../src/runtime-cost-report.js';
import type { RuntimeSessionRecord } from '../src/runtime-session.js';

let sequence = 0;

function session(overrides: Record<string, unknown> = {}): RuntimeSessionRecord {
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
  } as unknown as RuntimeSessionRecord;
}

const FULL_USD = {
  input_tokens: 10, output_tokens: 20, estimated_cost: 0.25, currency: 'USD', runtime_seconds: 3,
};

test('runtime cost report aggregates by workspace and currency with unverified labelling', () => {
  const report = buildRuntimeCostReport([
    session({ ...FULL_USD }),
    session({ workspace_id: 'dialogix', ...FULL_USD, estimated_cost: 0.5 }),
    session({ workspace_id: 'firmvs', ...FULL_USD, input_tokens: 5, estimated_cost: 0.75 }),
    session({
      workspace_id: 'firmvs', input_tokens: 1, output_tokens: 2, estimated_cost: 2, currency: 'BRL', runtime_seconds: 1,
    }),
  ]);

  assert.equal(report.workspace_filter, null);
  assert.equal(report.sessions_checked, 4);
  assert.equal(report.sessions_in_scope, 4);
  assert.equal(report.sessions_with_usage, 4);
  assert.equal(report.usage_unknown, 0);
  assert.equal(report.complete, true);
  assert.equal(report.cost_verification, 'unverified');
  assert.equal(report.cost_source, 'worker_reported');
  assert.equal(report.official_billing, false);
  assert.equal(report.read_only, true);
  // Ordem determinística de grupos, apesar da ordem de entrada.
  assert.deepEqual(report.workspaces.map((item) => item.workspace_id), ['dialogix', 'firmvs']);

  const firmvs = report.workspaces[1]!;
  assert.equal(firmvs.sessions_total, 3);
  assert.equal(firmvs.input_tokens_total, 16);
  assert.equal(firmvs.input_tokens_reported, 3);
  assert.equal(firmvs.output_tokens_total, 42);
  assert.equal(firmvs.runtime_seconds_total, 7);
  // Moedas nunca somam entre si: BRL e USD em grupos separados, ordenados.
  assert.deepEqual(firmvs.costs_by_currency, [
    { currency: 'BRL', estimated_cost_total: 2, sessions_reported: 1 },
    { currency: 'USD', estimated_cost_total: 1, sessions_reported: 2 },
  ]);
  assert.deepEqual(report.workspaces[0]!.costs_by_currency, [
    { currency: 'USD', estimated_cost_total: 0.5, sessions_reported: 1 },
  ]);
});

test('runtime cost report counts unknown and partial usage honestly, never as zero', () => {
  const report = buildRuntimeCostReport([
    session({ input_tokens: 10 }), // só tokens de entrada
    session({ estimated_cost: 9 }), // custo sem moeda: nunca somado
    session({ currency: 'USD' }), // moeda sem custo e sem uso: desconhecido
    session({}), // sem uso algum
    session({ workspace_id: 'dialogix', ...FULL_USD }),
  ]);
  const firmvs = report.workspaces.find((item) => item.workspace_id === 'firmvs')!;

  assert.equal(report.complete, false);
  assert.equal(report.usage_unknown, 2);
  assert.equal(firmvs.sessions_total, 4);
  assert.equal(firmvs.sessions_with_usage, 2);
  assert.equal(firmvs.usage_unknown, 2);
  // Tokens somam somente quem reportou, com o denominador ao lado.
  assert.equal(firmvs.input_tokens_reported, 1);
  assert.equal(firmvs.input_tokens_total, 10);
  assert.equal(firmvs.output_tokens_reported, 0);
  assert.equal(firmvs.output_tokens_total, 0);
  assert.equal(firmvs.runtime_seconds_reported, 0);
  // Custo sem moeda não entra em grupo monetário algum.
  assert.equal(firmvs.estimated_cost_without_currency, 1);
  assert.equal(firmvs.currency_without_estimated_cost, 1);
  assert.deepEqual(firmvs.costs_by_currency, []);
});

test('runtime cost report workspace filter is exact and completeness is scope-relative', () => {
  const sessions = [
    session({ ...FULL_USD }),
    session({ workspace_id: 'dialogix' }),
  ];
  const filtered = buildRuntimeCostReport(sessions, { workspaceId: 'firmvs' });
  assert.equal(filtered.workspace_filter, 'firmvs');
  assert.equal(filtered.sessions_checked, 2);
  assert.equal(filtered.sessions_in_scope, 1);
  assert.equal(filtered.usage_unknown, 0);
  assert.equal(filtered.complete, true);
  assert.deepEqual(filtered.workspaces.map((item) => item.workspace_id), ['firmvs']);

  const unfiltered = buildRuntimeCostReport(sessions);
  assert.equal(unfiltered.complete, false);
  assert.equal(unfiltered.usage_unknown, 1);
});

test('runtime cost report is empty-honest and does not mutate its input', () => {
  const empty = buildRuntimeCostReport([]);
  assert.equal(empty.sessions_checked, 0);
  assert.equal(empty.sessions_in_scope, 0);
  assert.equal(empty.usage_unknown, 0);
  assert.equal(empty.complete, true);
  assert.deepEqual(empty.workspaces, []);
  assert.equal(empty.cost_verification, 'unverified');
  assert.equal(empty.official_billing, false);

  const input = [
    session({ workspace_id: 'dialogix', ...FULL_USD }),
    session({ ...FULL_USD, currency: 'BRL', estimated_cost: 1 }),
  ];
  const snapshot = JSON.stringify(input);
  const first = buildRuntimeCostReport(input);
  const second = buildRuntimeCostReport([input[1]!, input[0]!]);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(second, first);
});

test('runtime cost report fails closed on invalid usage, currency, workspace or filter', () => {
  const invalidSessions: Record<string, unknown>[] = [
    { input_tokens: -1 },
    { output_tokens: 1.5 },
    { runtime_seconds: -3 },
    { estimated_cost: -0.1 },
    { estimated_cost: Number.NaN },
    { estimated_cost: 1, currency: 'usd' },
    { workspace_id: 'Firmvs' },
    { workspace_id: '' },
  ];
  for (const overrides of invalidSessions) {
    assert.throws(
      () => buildRuntimeCostReport([session(overrides)]),
      /inválid/,
      JSON.stringify(overrides),
    );
  }
  assert.throws(
    () => buildRuntimeCostReport([], { workspaceId: 'Firmvs' }),
    /Workspace inválido/,
  );
});
