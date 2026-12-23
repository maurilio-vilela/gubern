import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildExecutiveBriefing } from '../src/executive-briefing.js';
import { parseExecutiveGoals } from '../src/executive-goals.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { OperationalAlertsReport } from '../src/operational-alerts.js';
import type { TaskPlan } from '../src/task-scheduler.js';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const EMPTY_ALERTS: OperationalAlertsReport = {
  evaluated_at: NOW.toISOString(),
  stale_after_seconds: 3600,
  total: 0,
  counts_by_code: {},
  alerts: [],
} as unknown as OperationalAlertsReport;

function makePlan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: 'task-1',
    workspace_id: 'firmvs',
    status: 'completed',
    created_at: '2026-12-23T10:00:00.000Z',
    ...overrides,
  } as unknown as TaskPlan;
}

function makeRecord(overrides: Record<string, unknown> = {}): LedgerRecord {
  const { sequence, record_hash, ...eventOverrides } = overrides;
  return {
    sequence: (sequence as number | undefined) ?? 1,
    previous_hash: null,
    record_hash: (record_hash as string | undefined) ?? 'a'.repeat(64),
    event: {
      event_id: '00000000-0000-4000-8000-000000000001',
      event_type: 'task.completed',
      occurred_at: '2026-12-23T11:00:00.000Z',
      recorded_at: '2026-12-23T11:00:00.000Z',
      source: 'gubern-cli',
      workspace_id: 'firmvs',
      actor: { type: 'cli', id: 'gubern-cli' },
      payload: {},
      ...eventOverrides,
    },
  } as unknown as LedgerRecord;
}

const ALL_METRIC_GOALS = parseExecutiveGoals({
  version: 1,
  goals: [
    {
      goal_id: 'g-1-tasks-done',
      workspace_id: 'firmvs',
      metric: 'tasks_completed',
      direction: 'at_least',
      target: 2,
      label: 'Concluir 2 tarefas no FIRMVS',
      defined_by: 'owner-maurilio',
      defined_at: '2026-12-22T12:00:00.000Z',
    },
    {
      goal_id: 'g-2-tasks-failed',
      workspace_id: 'firmvs',
      metric: 'tasks_failed_max',
      direction: 'at_most',
      target: 0,
      label: 'Zero falhas de tarefa no FIRMVS',
      defined_by: 'owner-maurilio',
      defined_at: '2026-12-22T12:00:00.000Z',
    },
    {
      goal_id: 'g-3-ledger-events',
      workspace_id: 'firmvs',
      metric: 'ledger_events_min',
      direction: 'at_least',
      target: 2,
      label: 'Ao menos 2 eventos registrados no ledger',
      defined_by: 'owner-maurilio',
      defined_at: '2026-12-22T12:00:00.000Z',
    },
    {
      goal_id: 'g-4-alerts-cap',
      workspace_id: 'firmvs',
      metric: 'alerts_max',
      direction: 'at_most',
      target: 0,
      label: 'Zero alertas operacionais ativos',
      defined_by: 'owner-maurilio',
      defined_at: '2026-12-22T12:00:00.000Z',
    },
    {
      goal_id: 'g-5-stale-sources',
      workspace_id: 'firmvs',
      metric: 'stale_sources_max',
      direction: 'at_most',
      target: 0,
      label: 'Zero fontes desatualizadas',
      defined_by: 'owner-maurilio',
      defined_at: '2026-12-22T12:00:00.000Z',
    },
  ],
});

test('AG-16: ledger e planos vazios classificam TODAS as metas como "sem observações" (nunca "met" inventado)', () => {
  const report = buildExecutiveBriefing({
    records: [],
    plans: [],
    alerts: EMPTY_ALERTS,
    now: NOW,
    staleAfterSeconds: 3600,
    goals: ALL_METRIC_GOALS,
    goalsSourcePath: 'config/goals.yaml',
  });

  assert.equal(report.observation, 'sem_observacoes');
  assert.ok(report.goals_progress);
  assert.equal(report.goals_progress.source, 'config/goals.yaml');
  assert.equal(report.goals_progress.as_of, NOW.toISOString());
  assert.equal(report.goals_progress.total, 5);
  assert.deepEqual(report.goals_progress.counts_by_status, {
    met: 0,
    below_target: 0,
    above_limit: 0,
    sem_observacoes: 5,
  });
  for (const item of report.goals_progress.items) {
    assert.equal(item.observed, null, item.goal_id);
    assert.equal(item.status, 'sem_observacoes', item.goal_id);
    assert.equal(item.observation, 'sem observações', item.goal_id);
    assert.ok(item.source.length > 0);
    assert.equal(item.as_of, NOW.toISOString());
  }
});

test('AG-16: progresso de metas deriva exclusivamente de registros locais verificados com fonte, as_of e isolamento por workspace/período', () => {
  const records: LedgerRecord[] = [
    makeRecord({
      sequence: 1,
      record_hash: '1'.repeat(64),
      recorded_at: '2026-12-23T10:30:00.000Z',
      workspace_id: 'firmvs',
      source_system: 'firmvs-erp',
      source_event_id: 'ev-1',
      connection_id: 'erp-readonly',
      source_observed_at: '2026-12-23T09:00:00.000Z', // 3h atrás -> stale (> 3600s)
      source_received_at: '2026-12-23T10:30:00.000Z',
    }),
    makeRecord({
      sequence: 2,
      record_hash: '2'.repeat(64),
      recorded_at: '2026-12-23T11:45:00.000Z',
      workspace_id: 'firmvs',
    }),
    makeRecord({
      sequence: 3,
      record_hash: '3'.repeat(64),
      recorded_at: '2026-12-23T11:50:00.000Z',
      workspace_id: 'dialogix',
    }),
  ];
  const plans: TaskPlan[] = [
    makePlan({ task_id: 't1', workspace_id: 'firmvs', status: 'completed', created_at: '2026-12-23T10:00:00.000Z' }),
    makePlan({ task_id: 't2', workspace_id: 'firmvs', status: 'failed', created_at: '2026-12-23T11:00:00.000Z' }),
    makePlan({ task_id: 't3', workspace_id: 'dialogix', status: 'completed', created_at: '2026-12-23T11:00:00.000Z' }),
  ];
  const alerts: OperationalAlertsReport = {
    ...EMPTY_ALERTS,
    total: 1,
    counts_by_code: { source_stale: 1 },
    alerts: [{ code: 'source_stale', workspace_id: 'firmvs', source_system: 'firmvs-erp' }],
  } as unknown as OperationalAlertsReport;

  const goals = parseExecutiveGoals({
    version: 1,
    goals: [
      ...ALL_METRIC_GOALS.goals,
      {
        goal_id: 'g-6-dialogix-only',
        workspace_id: 'dialogix',
        metric: 'tasks_completed',
        direction: 'at_least',
        target: 1,
        label: 'Meta exclusiva do Dialogix',
        defined_by: 'owner-maurilio',
        defined_at: '2026-12-22T12:00:00.000Z',
      },
    ],
  });

  // Filtrando por firmvs: omite meta exclusiva de dialogix e não conta t3 (dialogix)
  const report = buildExecutiveBriefing({
    records,
    plans,
    alerts,
    now: NOW,
    staleAfterSeconds: 3600,
    workspaceId: 'firmvs',
    goals,
    goalsSourcePath: 'config/goals.yaml',
  });

  assert.ok(report.goals_progress);
  assert.equal(report.goals_progress.total, 5);
  const byId = new Map(report.goals_progress.items.map((item) => [item.goal_id, item]));

  // 1 completed de meta 2 -> below_target
  assert.equal(byId.get('g-1-tasks-done')?.observed, 1);
  assert.equal(byId.get('g-1-tasks-done')?.status, 'below_target');
  assert.equal(byId.get('g-1-tasks-done')?.source, 'task-plans');
  assert.equal(byId.get('g-1-tasks-done')?.as_of, NOW.toISOString());

  // 1 failed de limite 0 -> above_limit
  assert.equal(byId.get('g-2-tasks-failed')?.observed, 1);
  assert.equal(byId.get('g-2-tasks-failed')?.status, 'above_limit');

  // 2 eventos no ledger de meta 2 -> met, com as_of = último recorded_at de firmvs!
  assert.equal(byId.get('g-3-ledger-events')?.observed, 2);
  assert.equal(byId.get('g-3-ledger-events')?.status, 'met');
  assert.equal(byId.get('g-3-ledger-events')?.source, 'event-ledger');
  assert.equal(byId.get('g-3-ledger-events')?.as_of, '2026-12-23T11:45:00.000Z');

  // 1 alerta ativo de limite 0 -> above_limit
  assert.equal(byId.get('g-4-alerts-cap')?.observed, 1);
  assert.equal(byId.get('g-4-alerts-cap')?.status, 'above_limit');
  assert.equal(byId.get('g-4-alerts-cap')?.source, 'operational-alerts');

  // 1 fonte stale de limite 0 -> above_limit
  assert.equal(byId.get('g-5-stale-sources')?.observed, 1);
  assert.equal(byId.get('g-5-stale-sources')?.status, 'above_limit');
  assert.equal(byId.get('g-5-stale-sources')?.source, 'event-ledger-freshness');

  assert.deepEqual(report.goals_progress.counts_by_status, {
    met: 1,
    below_target: 1,
    above_limit: 3,
    sem_observacoes: 0,
  });
});

test('AG-16: janela de período por meta funciona, sem goals o relatório fica idêntico e goals forjado falha fechado', () => {
  // Sem goals -> propriedade goals_progress ausente (retrocompatibilidade total)
  const plain = buildExecutiveBriefing({
    records: [],
    plans: [],
    alerts: EMPTY_ALERTS,
    now: NOW,
    staleAfterSeconds: 3600,
  });
  assert.equal('goals_progress' in plain, false);

  // Meta com período fora da data do plano -> sem observações
  const goalsOutside = parseExecutiveGoals({
    version: 1,
    goals: [{
      goal_id: 'november-only',
      workspace_id: 'firmvs',
      metric: 'tasks_completed',
      direction: 'at_least',
      target: 1,
      label: 'Meta de novembro',
      defined_by: 'owner-maurilio',
      defined_at: '2026-11-01T00:00:00Z',
      period_start: '2026-11-01T00:00:00Z',
      period_end: '2026-12-01T00:00:00Z',
    }],
  });
  const withWindow = buildExecutiveBriefing({
    records: [],
    plans: [makePlan({ created_at: '2026-12-23T10:00:00.000Z' })],
    alerts: EMPTY_ALERTS,
    now: NOW,
    staleAfterSeconds: 3600,
    goals: goalsOutside,
  });
  assert.equal(withWindow.goals_progress?.items[0]?.status, 'sem_observacoes');
  assert.equal(withWindow.goals_progress?.items[0]?.observed, null);

  // Goals forjado passado direto -> falha fechado com erro estável PT
  assert.throws(
    () => buildExecutiveBriefing({
      records: [],
      plans: [],
      alerts: EMPTY_ALERTS,
      now: NOW,
      staleAfterSeconds: 3600,
      goals: { version: 2, goals: [] } as never,
    }),
    /metas locais/,
  );
});
