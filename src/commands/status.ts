import { join } from 'node:path';
import {
  GubernError, assertStateInsideProjectReadOnly, jsonOutputOption, loadProject, loadRecoveryDiagnosis,
  loadWorkspaces, option, parseNumber, pendingRecoveryEntries, workspaceStatus,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import { evaluateAuditGaps } from '../audit-gaps.js';
import { findBlockedDelegationChildrenFromRecords } from '../delegation-auto-dispatch.js';
import { readEventLedger, summarizeEventRecords, summarizeSourceFreshness } from '../event-ledger.js';
import { evaluateOperationalAlerts } from '../operational-alerts.js';
import type { RecoveryInspection } from '../recovery-inspection.js';
import { buildRuntimeCostReport } from '../runtime-cost-report.js';
import { listRuntimeSessionRecords, validateRuntimeAttemptChains } from '../runtime-adapter.js';
import { TASK_ENVELOPE_STATUSES, listTaskPlans } from '../task-scheduler.js';

export async function statusCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'stale-after', 'output'].includes(key))) {
    throw new GubernError('status aceita somente --config, --stale-after e --output json.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('status exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = jsonOutputOption(args, 'status');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const statuses: Array<{ id: string; status: string }> = [];
  for (const workspace of workspaces.filter((item) => item.enabled)) {
    statuses.push({ id: workspace.id, status: await workspaceStatus(workspace, io.env) });
  }
  const inspection = await loadRecoveryDiagnosis(project.stateDirectory);
  const recovery: RecoveryInspection = inspection ?? { runtime: [], runner: [], gates: [], reviews: [], locks: [] };
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const sessions = inspection?.runtime ?? await listRuntimeSessionRecords(project.stateDirectory);
  validateRuntimeAttemptChains(sessions);
  const now = new Date();
  const gaps = evaluateAuditGaps({ plans, records, sessions });
  const sources = summarizeSourceFreshness(records, now, threshold);
  const alerts = evaluateOperationalAlerts({
    recovery,
    gaps,
    sources,
    delegationBlocked: findBlockedDelegationChildrenFromRecords(plans, records),
    now,
    staleAfterSeconds: threshold,
  });
  const cost = buildRuntimeCostReport(sessions);
  const pending = pendingRecoveryEntries(recovery);
  const pendingCounts = {
    runtime: pending.filter((entry) => entry.kind === 'runtime').length,
    runner: pending.filter((entry) => entry.kind === 'runner').length,
    gates: pending.filter((entry) => entry.kind === 'gate').length,
    reviews: pending.filter((entry) => entry.kind === 'review').length,
  };
  const tasksByStatus: Record<string, number> = {};
  for (const status of TASK_ENVELOPE_STATUSES) tasksByStatus[status] = 0;
  for (const plan of plans) tasksByStatus[plan.status] = (tasksByStatus[plan.status] ?? 0) + 1;
  if (output === 'json') {
    io.stdout(JSON.stringify({
      node_version: process.versions.node,
      configuration_valid: true,
      registry_workspaces: workspaces.length,
      workspaces: statuses,
      tasks: { total: plans.length, by_status: tasksByStatus },
      recovery: {
        state_present: inspection !== undefined,
        pending_counts: pendingCounts,
        pending_total: pending.length,
        locks_total: recovery.locks.length,
      },
      ledger: {
        events_checked: records.length,
        head_hash: records.at(-1)?.record_hash ?? null,
        summary: summarizeEventRecords(records),
      },
      gaps,
      freshness: { stale_after_seconds: threshold, sources },
      alerts,
      cost,
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Status local (somente leitura):\n');
  io.stdout('Node.js: ' + process.versions.node + ' | Configuração: válida | Registry: '
    + workspaces.length + ' workspace(s)\n');
  for (const entry of statuses) {
    io.stdout((entry.status === 'ready' ? 'OK ' : 'WARN ') + entry.id + ': ' + entry.status + '\n');
  }
  if (statuses.length === 0) io.stdout('Workspaces habilitados: nenhum.\n');
  io.stdout('Tarefas: ' + plans.length + ' ('
    + TASK_ENVELOPE_STATUSES.map((status) => status + ' ' + String(tasksByStatus[status])).join(', ') + ')\n');
  io.stdout('Recuperação: pendentes runtime ' + pendingCounts.runtime
    + ', runner ' + pendingCounts.runner + ', gates ' + pendingCounts.gates
    + ', revisões ' + pendingCounts.reviews + ' (total ' + pending.length
    + '); locks ' + recovery.locks.length
    + '; estado local ' + (inspection !== undefined ? 'presente' : 'ausente') + '.\n');
  const staleSources = sources.filter((source) => source.status !== 'fresh').length;
  io.stdout('Ledger: ' + records.length + ' evento(s) verificado(s); hash atual: '
    + (records.at(-1)?.record_hash ?? 'ledger vazio')
    + '; lacunas de auditoria: ' + gaps.total_gaps + '.\n');
  io.stdout('Alertas (limiar de stale: ' + threshold + 's): ' + alerts.total_alerts
    + ' alerta(s); fontes: ' + sources.length + ' (' + staleSources + ' não frescas).\n');
  io.stdout('Custo reportado pelo worker: ' + cost.sessions_in_scope
    + ' sessão(ões) no escopo de ' + cost.sessions_checked
    + ' verificada(s); complete: ' + String(cost.complete)
    + ' (cost_verification: unverified; official_billing: false).\n');
  io.stdout('Status somente leitura: nenhum arquivo, evento, transição ou lock foi criado, alterado ou removido.\n');
}

// `coherence` (GUB-004/GUB-015/GUB-017, Frente 102 — C3-5) é somente leitura:
// valida as opções fechadas e a forma do workspace antes de carregar o
// projeto, verifica o workspace contra o registry, lê e valida integralmente
// planos, vínculos/decisões do Context Bridge, reservas/baixas/consumos/
// estornos e a cadeia do Event Ledger e só então compõe o diagnóstico. É um
// diagnóstico do operador local sobre o próprio estado (somente IDs e
// workspaces, sem payload, objetivo, título ou comentário), como `status` e
// `ledger gaps`: nenhum evento é gravado, nenhum estado é criado e nada é
// reparado automaticamente. Achados são exit 0; opção inválida ou fonte
// corrompida falham fechado com stdout vazio.
