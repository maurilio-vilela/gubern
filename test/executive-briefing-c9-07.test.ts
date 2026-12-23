import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildExecutiveBriefing, type ExecutiveBriefingInput } from '../src/executive-briefing.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { OperationalAlertsReport } from '../src/operational-alerts.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// C9-07 (GUB-023, ADR-0055): revisão adversarial da superfície direta do
// briefing. O CLI só alimenta registros verificados (readEventLedger) e
// planos validados (listTaskPlans), mas a projeção promete falhar fechada
// diante de entrada estruturalmente impossível — os campos que viram
// número, rótulo ou `as_of` na saída precisam ser conferidos aqui:
// registro forjado não pode virar contagem com tipo/workspace inventados
// nem `as_of` emprestado do relógio, instante ambíguo (linguagem natural,
// sem zona, componente impossível) não pode depender do fuso do avaliador,
// e contador impossível de alerta (total_gaps negativo, workspace fora do
// formato) não pode ser projetado como fato.

function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read'));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const TASK1 = 'task_11111111-1111-4111-8111-111111111111';

function record(sequence: number, overrides: Record<string, unknown> = {}): LedgerRecord {
  const event = {
    event_id: '00000000-0000-4000-8000-000000000001',
    event_type: 'task.created',
    occurred_at: '2026-12-18T10:00:00.000Z',
    recorded_at: '2026-12-18T10:00:00.000Z',
    source: 'gubern-cli',
    workspace_id: 'firmvs',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: {},
    ...overrides,
  };
  return {
    sequence, previous_hash: sequence === 1 ? null : 'a'.repeat(64),
    record_hash: 'a'.repeat(64), event,
  } as unknown as LedgerRecord;
}

function plan(created_at: string): TaskPlan {
  return {
    task_id: TASK1, workspace_id: 'firmvs', status: 'draft', dependencies: [],
    objective: 'objetivo', context_refs: [], constraints: [], acceptance_criteria: ['c'],
    risk_level: 'L1', budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    created_at,
  } as unknown as TaskPlan;
}

function alertsReport(alerts: OperationalAlertsReport['alerts']): OperationalAlertsReport {
  return {
    stale_after_seconds: 3600, evaluated_at: NOW.toISOString(),
    runtime_sessions_checked: 0, runner_runs_checked: 0, locks_checked: 0,
    audit_gaps_checked: 0, sources_checked: 0, total_alerts: 0,
    counts_by_code: {}, alerts, read_only: true,
  } as unknown as OperationalAlertsReport;
}

function input(overrides: Partial<ExecutiveBriefingInput> = {}): ExecutiveBriefingInput {
  return {
    records: [record(1)], plans: [plan('2026-12-18T09:00:00.000Z')],
    alerts: alertsReport([]), now: NOW, staleAfterSeconds: 3600, ...overrides,
  };
}

test('C9-07: registro estruturalmente impossível falha fechado em vez de virar contagem inventada', () => {
  for (const bad of [
    { records: [{ sequence: 1, record_hash: 'a'.repeat(64), event: {} }] },
    { records: [record(1, { event_type: 42 })] },
    { records: [record(1, { event_type: 'sem-ponto' })] },
    { records: [record(1, { event_type: 'TIPO RUIM' })] },
    { records: [record(1, { workspace_id: 42 })] },
    { records: [record(1, { workspace_id: 'BAD ID' })] },
    { records: [record(1, { workspace_id: '' })] },
    { records: [record(1, { recorded_at: 'lixo' })] },
    { records: [{ ...record(1), sequence: 0 }] },
    { records: [{ ...record(1), sequence: -1 }] },
    { records: [{ ...record(1), sequence: 1.5 }] },
    { records: [{ ...record(1), sequence: '1' }] },
    { records: [{ ...record(1), record_hash: 'z'.repeat(64) }] },
    { records: [{ ...record(1), record_hash: 'a'.repeat(63) }] },
    { records: [{ ...record(1), record_hash: 42 }] },
  ]) {
    assertStablePt(() => buildExecutiveBriefing(input(bad as Partial<ExecutiveBriefingInput>)));
  }
  // Controle positivo: o registro bem-formado continua projetando com âncora.
  const ok = buildExecutiveBriefing(input());
  assert.equal(ok.ledger.total_events, 1);
  assert.equal(ok.provenance.ledger_head_hash, 'a'.repeat(64));
  assert.equal(ok.ledger.by_event_type['task.created'], 1);
});

test('C9-07: instante ambíguo não recebe juízo — período, plano e registro exigem ISO inequívoco', () => {
  for (const bad of [
    { since: 'December 18, 2026' },
    { since: '2026-02-30T00:00:00.000Z' },
    { since: '2026-12-18T25:00:00.000Z' },
    { since: '2026-12-18T10:00:00' },
    { since: '2026-12-18 10:00:00' },
    { until: '2026-12-18T12:00:00+99:00' },
    { plans: [plan('December 18, 2026')] },
    { plans: [plan('2026-02-30T09:00:00.000Z')] },
    { plans: [plan('2026-12-18T09:00:00')] },
    { records: [record(1, { recorded_at: 'December 18, 2026' })] },
    { records: [record(1, { recorded_at: '2026-12-18T10:00:00' })] },
    {
      records: [record(1, {
        source_system: 'erp', connection_id: 'c', source_event_id: 'x',
        source_observed_at: '2026-12-18T11:00:00.000Z', source_received_at: '2026-12-18T11:30:00',
      })],
    },
  ]) {
    assertStablePt(() => buildExecutiveBriefing(input(bad as Partial<ExecutiveBriefingInput>)));
  }
  // Date-only é UTC por especificação e offset explícito é inequívoco: aceitos.
  const dateOnly = buildExecutiveBriefing(input({ since: '2026-12-18' }));
  assert.equal(dateOnly.ledger.total_events, 1);
  const offset = buildExecutiveBriefing(input({ since: '2026-12-18T12:00:00+03:00' }));
  assert.equal(offset.ledger.total_events, 1);
});

test('C9-07: contador impossível de alerta e workspace fora do formato não são projetados', () => {
  for (const bad of [
    { alerts: alertsReport([{ code: 'audit_gaps_present', total_gaps: -1 } as never]) },
    { alerts: alertsReport([{ code: 'source_stale', workspace_id: 'BAD ID' } as never]) },
    { alerts: alertsReport([{ code: 'source_stale', workspace_id: '' } as never]) },
  ]) {
    assertStablePt(() => buildExecutiveBriefing(input(bad)));
  }
  // Idade negativa de fonte futura continua nomeável (pinado desde C8-36).
  const future = buildExecutiveBriefing(input({
    alerts: alertsReport([{ code: 'source_future_dated', workspace_id: 'firmvs', observed_age_seconds: -120 }]),
  }));
  assert.equal(future.executive_alerts.alerts[0]?.observed_age_seconds, -120);
});
