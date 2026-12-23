import { join } from 'node:path';
import { GubernError, assertStateInsideProjectReadOnly, jsonOutputOption, loadProject, loadWorkspaces, option, parseNumber, clockToleranceOption, loadRecoveryDiagnosis, type CliIO, type ParsedArgs, type Workspace } from '../cli-shared.js';
import { findBlockedDelegationChildrenFromRecords } from '../delegation-auto-dispatch.js';
import type { RecoveryInspection } from '../recovery-inspection.js';
import { evaluateAuditGaps } from '../audit-gaps.js';
import { evaluateOperationalAlerts } from '../operational-alerts.js';
import { buildExecutiveBriefing } from '../executive-briefing.js';
import { readEventLedger, summarizeSourceFreshness } from '../event-ledger.js';
import { TASK_ENVELOPE_STATUSES, listTaskPlans } from '../task-scheduler.js';
import { listRuntimeSessionRecords } from '../runtime-adapter.js';

export async function briefingCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'workspace', 'stale-after', 'since', 'until', 'clock-tolerance-seconds', 'output'].includes(key))) {
    throw new GubernError('briefing aceita somente --config, --workspace, --stale-after, --since, --until, --clock-tolerance-seconds e --output json.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('briefing exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = jsonOutputOption(args, 'briefing');
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para briefing.');
  }
  const clockTolerance = clockToleranceOption(args);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  if (workspaceId !== undefined) {
    const workspaces = await loadWorkspaces(project);
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
  }
  const inspection = await loadRecoveryDiagnosis(project.stateDirectory);
  const recovery: RecoveryInspection = inspection ?? { runtime: [], runner: [], gates: [], reviews: [], locks: [] };
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const sessions = await listRuntimeSessionRecords(project.stateDirectory);
  const now = new Date();
  const alerts = evaluateOperationalAlerts({
    recovery,
    gaps: evaluateAuditGaps({ plans, records, sessions }),
    sources: summarizeSourceFreshness(records, now, threshold),
    delegationBlocked: findBlockedDelegationChildrenFromRecords(plans, records),
    now,
    staleAfterSeconds: threshold,
  });
  const since = option(args, 'since');
  const until = option(args, 'until');
  const briefing = buildExecutiveBriefing({
    records,
    plans,
    alerts,
    now,
    staleAfterSeconds: threshold,
    ...(clockTolerance !== undefined ? { clockToleranceSeconds: clockTolerance } : {}),
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(briefing, null, 2) + '\n');
    return;
  }
  io.stdout('Briefing executivo local (somente leitura; avaliado em ' + briefing.evaluated_at + '):\n');
  if (briefing.observation === 'sem_observacoes') {
    io.stdout('  Sem observações locais sob o filtro informado (nenhum plano, evento ou alerta local).\n');
  }
  const statusParts = TASK_ENVELOPE_STATUSES.map((status) => status + '=' + briefing.tasks.by_status[status]);
  io.stdout('  Tarefas (fonte task-plans): ' + briefing.tasks.total + ' (' + statusParts.join(', ') + ').\n');
  io.stdout('  Event Ledger (fonte event-ledger): ' + briefing.ledger.total_events + ' evento(s)'
    + (briefing.ledger.last_recorded_at !== null ? '; último registro em ' + briefing.ledger.last_recorded_at : '') + '.\n');
  io.stdout('  Fontes verificadas: ' + briefing.freshness.length + '.\n');
  for (const source of briefing.freshness) {
    io.stdout('    fonte ' + (source.workspace_id ?? 'unscoped') + ':' + source.source_system + ':' + source.connection_id
      + ' status=' + source.status + ' classe=' + source.clock_classification
      + ' desvio=' + source.observed_deviation_seconds + 's produtor=' + source.producer_classification + '.\n');
  }
  io.stdout('  Alertas executivos (fonte operational-alerts): ' + briefing.executive_alerts.total + '.\n');
  for (const alert of briefing.executive_alerts.alerts) {
    const parts = [alert.code, 'workspace=' + (alert.workspace_id ?? 'unscoped')];
    if (alert.task_id !== undefined) parts.push('task=' + alert.task_id);
    if (alert.age_seconds !== undefined) parts.push('age=' + String(alert.age_seconds) + 's');
    if (alert.reason !== undefined) parts.push('reason=' + alert.reason);
    io.stdout('    ' + parts.join(' ') + '\n');
  }
}
