import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { GubernError, assertStateInsideProjectReadOnly, jsonOutputOption, loadProject, loadWorkspaces, option, type CliIO, type ParsedArgs, type Workspace } from '../cli-shared.js';
import { listRouteBudgetConsumptions, listRouteBudgetRefunds, listRouteBudgetReleases, listRouteBudgetReservations } from '../route-budget-reservation.js';
import { listContextBridgeWorkRequestPlans, listContextBridgeWorkRequestReviews, listContextBridgeWorkRequests } from '../context-bridge-work-request.js';
import { evaluateCrossCoherence } from '../coherence-diagnostic.js';
import { readEventLedger } from '../event-ledger.js';
import { listTaskPlans } from '../task-scheduler.js';

export async function coherenceCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
    throw new GubernError('coherence aceita somente --config, --workspace e --output json.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para coherence.');
  }
  const output = jsonOutputOption(args, 'coherence');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  // C4-5: os ids do registry alimentam a checagem rotina→workspace; registry
  // ausente só desliga essa checagem (com --workspace, a recusa abaixo segue).
  let knownWorkspaceIds: readonly string[] | undefined;
  try {
    knownWorkspaceIds = (await loadWorkspaces(project)).map((workspace) => workspace.id);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || workspaceId !== undefined) throw error;
  }
  if (workspaceId !== undefined && knownWorkspaceIds !== undefined
    && !knownWorkspaceIds.some((id) => id === workspaceId)) {
    throw new GubernError('Workspace não consta no registry configurado.');
  }
  let statePresent = true;
  try { await lstat(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    statePresent = false;
  }
  const plans = await listTaskPlans(project.stateDirectory);
  const requests = await listContextBridgeWorkRequests(project.stateDirectory);
  const reviews = await listContextBridgeWorkRequestReviews(project.stateDirectory);
  const planLinks = await listContextBridgeWorkRequestPlans(project.stateDirectory);
  const reservations = await listRouteBudgetReservations(project.stateDirectory);
  const releases = await listRouteBudgetReleases(project.stateDirectory);
  const consumptions = await listRouteBudgetConsumptions(project.stateDirectory);
  const refunds = await listRouteBudgetRefunds(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const report = evaluateCrossCoherence({
    plans,
    requests,
    reviews,
    planLinks,
    reservations,
    releases,
    consumptions,
    refunds,
    records,
    evaluatedAt: new Date().toISOString(),
    statePresent,
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(knownWorkspaceIds !== undefined ? { knownWorkspaceIds } : {}),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(report, null, 2) + '\n');
    return;
  }
  io.stdout('Coerência cruzada local (somente leitura): ' + report.total_findings + ' achado(s)'
    + ' (planos ' + report.plans_checked
    + '; pedidos ' + report.context_bridge.requests_checked
    + ', decisões ' + report.context_bridge.reviews_checked
    + ', vínculos ' + report.context_bridge.plan_links_checked
    + '; reservas ' + report.route_budget.reservations_checked
    + ', baixas ' + report.route_budget.releases_checked
    + ', consumos ' + report.route_budget.consumptions_checked
    + ', estornos ' + report.route_budget.refunds_checked
    + '; eventos ' + report.ledger.events_checked
    + '; agentes ' + report.agent_surface.agents_checked
    + ', atribuições ' + report.agent_surface.assignments_checked
    + ', delegações ' + report.agent_surface.delegations_checked
    + ', propostas ' + report.agent_surface.delegation_proposals_checked
    + ', rotinas ' + report.agent_surface.routines_checked
    + ', memórias ' + report.agent_surface.memory_writes_checked
    + ', conversas do CEO ' + report.agent_surface.ceo_conversations_checked
    + '; estado local ' + (report.state_present ? 'presente' : 'ausente') + ').\n');
  for (const finding of report.findings) {
    const parts: string[] = [finding.code];
    if (finding.workspace_id !== undefined) parts.push('workspace=' + finding.workspace_id);
    if (finding.producer_workspace_id !== undefined) parts.push('producer=' + finding.producer_workspace_id);
    if (finding.task_id !== undefined) parts.push('task=' + finding.task_id);
    if (finding.request_id !== undefined) parts.push('request=' + finding.request_id);
    if (finding.reservation_id !== undefined) parts.push('reservation=' + finding.reservation_id);
    if (finding.record_type !== undefined) parts.push('record=' + finding.record_type);
    if (finding.event_type !== undefined) parts.push('event=' + finding.event_type);
    parts.push('sources=' + finding.sources.join(','));
    io.stdout('  ' + parts.join(' ') + '\n');
  }
  io.stdout('Diagnóstico somente leitura: nenhum arquivo, evento ou estado foi criado, alterado ou reparado.\n');
}
