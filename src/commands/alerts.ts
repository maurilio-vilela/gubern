import { join } from 'node:path';
import {
  GubernError, assertStateInsideProjectReadOnly, loadProject, loadRecoveryDiagnosis, option, parseNumber,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import { evaluateAuditGaps } from '../audit-gaps.js';
import { findBlockedDelegationChildrenFromRecords } from '../delegation-auto-dispatch.js';
import { readEventLedger, summarizeSourceFreshness } from '../event-ledger.js';
import { buildExecutiveBriefing } from '../executive-briefing.js';
import { evaluateOperationalAlerts } from '../operational-alerts.js';
import type { RecoveryInspection } from '../recovery-inspection.js';
import { listRuntimeSessionRecords } from '../runtime-adapter.js';
import { listTaskPlans } from '../task-scheduler.js';

export async function alertsCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'stale-after', 'output'].includes(key))) {
    throw new GubernError('alerts aceita somente --config, --stale-after e --output json.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('alerts exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('alerts aceita somente --output json.');
  }
  await assertStateInsideProjectReadOnly(project);
  const inspection = await loadRecoveryDiagnosis(project.stateDirectory);
  const recovery: RecoveryInspection = inspection ?? { runtime: [], runner: [], gates: [], reviews: [], locks: [] };
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const sessions = await listRuntimeSessionRecords(project.stateDirectory);
  const now = new Date();
  const report = evaluateOperationalAlerts({
    recovery,
    gaps: evaluateAuditGaps({ plans, records, sessions }),
    sources: summarizeSourceFreshness(records, now, threshold),
    delegationBlocked: findBlockedDelegationChildrenFromRecords(plans, records),
    now,
    staleAfterSeconds: threshold,
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(report, null, 2) + '\n');
    return;
  }
  io.stdout('Alertas operacionais: ' + report.total_alerts + ' alerta(s) '
    + '(limiar de stale: ' + report.stale_after_seconds + 's; sessões de runtime verificadas: '
    + report.runtime_sessions_checked + '; execuções runner verificadas: '
    + report.runner_runs_checked + '; locks verificados: ' + report.locks_checked
    + '; lacunas de auditoria: ' + report.audit_gaps_checked
    + '; fontes verificadas: ' + report.sources_checked
    + '; somente leitura, sem escrita nem remoção de locks).\n');
  for (const alert of report.alerts) {
    const parts: string[] = [alert.code];
    if (alert.workspace_id !== undefined) parts.push('workspace=' + alert.workspace_id);
    if (alert.task_id !== undefined) parts.push('task=' + alert.task_id);
    if (alert.session_id !== undefined) parts.push('session=' + alert.session_id);
    if (alert.run_id !== undefined) parts.push('run=' + alert.run_id);
    if (alert.status !== undefined) parts.push('status=' + alert.status);
    if (alert.started_at !== undefined) parts.push('started_at=' + alert.started_at);
    if (alert.age_seconds !== undefined) parts.push('age=' + String(alert.age_seconds) + 's');
    if (alert.lock_kind !== undefined) parts.push('lock=' + alert.lock_kind + ':' + (alert.lock_name ?? ''));
    if (alert.lock_metadata !== undefined) parts.push('lock_metadata=' + alert.lock_metadata);
    if (alert.total_gaps !== undefined) {
      parts.push('total_gaps=' + String(alert.total_gaps));
      for (const [code, count] of Object.entries(alert.counts_by_code ?? {})) {
        parts.push('gap=' + code + ':' + String(count));
      }
    }
    if (alert.source_system !== undefined) parts.push('source=' + alert.source_system + ':' + (alert.connection_id ?? ''));
    if (alert.observed_age_seconds !== undefined) parts.push('observed_age=' + String(alert.observed_age_seconds) + 's');
    if (alert.received_age_seconds !== undefined) parts.push('received_age=' + String(alert.received_age_seconds) + 's');
    if (alert.reason !== undefined) parts.push('reason=' + alert.reason);
    io.stdout('  ' + parts.join(' ') + '\n');
  }
  if (report.total_alerts === 0) io.stdout('  Nenhum alerta operacional local.\n');
}

// `briefing` (GUB-023 recorte local, ADR-0055, C8-33) é somente leitura:
// valida opções fechadas e limiar antes de ler, usa a assertiva somente
// leitura sem criar estado e compõe a projeção pura de
// `buildExecutiveBriefing` sobre os mesmos avaliadores de `alerts`
// (recuperação, lacunas e frescor). Nenhum evento é anexado e nenhum plano
// é transicionado; ledger corrompido falha fechado sem stdout parcial.
