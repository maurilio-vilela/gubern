import { join } from 'node:path';
import {
  GubernError, assertStateInsideProjectReadOnly, clockToleranceOption, jsonOutputOption, loadProject,
  loadWorkspaces, option, parseNumber,
  type CliIO, type ParsedArgs, type Workspace,
} from '../cli-shared.js';
import { evaluateAuditGaps } from '../audit-gaps.js';
import { filterEventRecords, readEventLedger, summarizeEventRecords, summarizeSourceFreshness, verifyEventLedger } from '../event-ledger.js';
import { evaluateLedgerCorrelationTrace, validateLedgerCorrelationId } from '../ledger-trace.js';
import { listRuntimeSessionRecords, validateRuntimeAttemptChains } from '../runtime-adapter.js';
import { listTaskPlans } from '../task-scheduler.js';

export async function ledgerCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `ledger verify`/`summary`/`freshness`/`list` são somente leitura (fatias
  // locais do GUB-017): validam as opções antes de ler, usam a assertiva
  // somente leitura sem criar estado e não escrevem evento nem ledger.
  if (operation === 'verify' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('ledger verify aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'ledger verify');
    await assertStateInsideProjectReadOnly(project);
    const result = await verifyEventLedger(project.stateDirectory);
    if (output === 'json') {
      io.stdout(JSON.stringify({
        event_count: result.event_count,
        head_hash: result.head_hash ?? null,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    io.stdout('Integridade OK: ' + result.event_count + ' evento(s) verificado(s).\n');
    io.stdout('Hash atual: ' + (result.head_hash ?? 'ledger vazio') + '\n');
    return;
  }
  if (operation === 'summary' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('ledger summary aceita somente --config, --workspace e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger summary aceita somente --output json.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger summary.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const records = await readEventLedger(project.stateDirectory);
    io.stdout(JSON.stringify(summarizeEventRecords(records, workspaceId), null, 2) + '\n');
    return;
  }
  if (operation === 'freshness' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'stale-after', 'workspace', 'output', 'clock-tolerance-seconds'].includes(key))) {
      throw new GubernError('ledger freshness aceita somente --config, --stale-after, --workspace, --clock-tolerance-seconds e --output json.');
    }
    const clockTolerance = clockToleranceOption(args);
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger freshness aceita somente --output json.');
    }
    const threshold = parseNumber(option(args, 'stale-after'), Number.NaN, 'stale-after');
    if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
      throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger freshness.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const records = await readEventLedger(project.stateDirectory);
    const evaluatedAt = new Date();
    const sources = summarizeSourceFreshness(records, evaluatedAt, threshold, workspaceId, clockTolerance);
    io.stdout(JSON.stringify({
      stale_after_seconds: threshold,
      clock_tolerance_seconds: clockTolerance ?? null,
      sources,
    }, null, 2) + '\n');
    return;
  }

  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'limit', 'workspace', 'event-type', 'output'].includes(key))) {
      throw new GubernError('ledger list aceita somente --config, --limit, --workspace, --event-type e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger list aceita somente --output json.');
    }
    const limit = parseNumber(option(args, 'limit'), 20, 'limit');
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new GubernError('--limit precisa ser um inteiro entre 1 e 200.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger list.');
    }
    const eventType = option(args, 'event-type');
    if (eventType !== undefined && !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(eventType)) {
      throw new GubernError('--event-type inválido para ledger list: informe um tipo exato no formato domínio.acao.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const records = await readEventLedger(project.stateDirectory);
    const filtered = filterEventRecords(records, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
      ...(eventType !== undefined ? { event_type: eventType } : {}),
    });
    const selected = filtered.slice(-limit);
    io.stdout(JSON.stringify({
      total_events: records.length,
      filtered_events: filtered.length,
      returned: selected.length,
      records: selected,
    }, null, 2) + '\n');
    return;
  }
  // `ledger gaps` (GUB-017, Frente 52) é somente leitura: valida as opções
  // fechadas antes de ler, carrega e valida integralmente as três fontes já
  // legíveis (planos, ledger verificado e sessões de runtime) e só então
  // aplica o filtro exato de workspace sobre as lacunas. Lacuna encontrada é
  // achado relatado (exit 0); somente opção inválida ou fonte inválida
  // falham fechado. Nenhuma evidência é retrofabricada nem evento gravado.
  if (operation === 'gaps' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('ledger gaps aceita somente --config, --workspace e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger gaps aceita somente --output json.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger gaps.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const plans = await listTaskPlans(project.stateDirectory);
    const records = await readEventLedger(project.stateDirectory);
    const sessions = await listRuntimeSessionRecords(project.stateDirectory);
    // Frente 78 (GUB-005/GUB-017): a cadeia de tentativas faz parte da fonte
    // validada integralmente antes de qualquer lacuna ser composta.
    validateRuntimeAttemptChains(sessions);
    const report = evaluateAuditGaps({
      plans, records, sessions,
      ...(workspaceId !== undefined ? { workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify(report, null, 2) + '\n');
      return;
    }
    io.stdout('Lacunas de auditoria: ' + report.total_gaps + ' gap(s) '
      + '(planos verificados: ' + report.plans_checked
      + '; sessões verificadas: ' + report.sessions_checked
      + '; eventos verificados: ' + report.events_checked
      + '; somente leitura, sem retrofabricação de evidência).\n');
    for (const gap of report.gaps) {
      const parts: string[] = [gap.code];
      if (gap.workspace_id !== undefined) parts.push('workspace=' + gap.workspace_id);
      if (gap.task_id !== undefined) parts.push('task=' + gap.task_id);
      if (gap.session_id !== undefined) parts.push('session=' + gap.session_id);
      parts.push('sources=' + gap.sources.join(','));
      io.stdout('  ' + parts.join(' ') + '\n');
    }
    return;
  }
  // `ledger trace` (GUB-017, Frente 54) é somente leitura: valida as opções
  // fechadas e o correlation antes de ler, verifica a cadeia inteira por
  // `readEventLedger` e projeta somente metadados dos eventos com aquele
  // correlation exato. Correlação sem eventos é achado válido (exit 0);
  // somente opção inválida ou ledger inválido falham fechado. Nenhum evento
  // é gravado e nenhum estado é criado.
  if (operation === 'trace' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'correlation', 'output'].includes(key))) {
      throw new GubernError('ledger trace aceita somente --config, --correlation e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger trace aceita somente --output json.');
    }
    const correlationId = option(args, 'correlation');
    if (correlationId === undefined) {
      throw new GubernError('ledger trace exige --correlation <id>.');
    }
    validateLedgerCorrelationId(correlationId);
    await assertStateInsideProjectReadOnly(project);
    const records = await readEventLedger(project.stateDirectory);
    const trace = evaluateLedgerCorrelationTrace(records, correlationId);
    if (output === 'json') {
      io.stdout(JSON.stringify(trace, null, 2) + '\n');
      return;
    }
    io.stdout('Trace da correlação ' + trace.correlation_id + ': ' + trace.total_events
      + ' evento(s) (eventos verificados: ' + trace.events_checked
      + '; somente leitura, sem payload).\n');
    if (trace.total_events === 0) {
      io.stdout('  Nenhum evento persistido com esta correlação.\n');
      return;
    }
    io.stdout('  primeiro recorded_at: ' + trace.first_recorded_at
      + '; último recorded_at: ' + trace.last_recorded_at
      + '; duração derivada: ' + (trace.duration_seconds === null ? 'não derivável' : String(trace.duration_seconds) + 's')
      + '.\n');
    for (const event of trace.events) {
      const parts: string[] = ['seq=' + String(event.sequence), event.event_type];
      if (event.workspace_id !== undefined) parts.push('workspace=' + event.workspace_id);
      parts.push('actor=' + event.actor.type + ':' + event.actor.id);
      parts.push('occurred_at=' + event.occurred_at, 'recorded_at=' + event.recorded_at);
      io.stdout('  ' + parts.join(' ') + '\n');
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern ledger list, gubern ledger summary, gubern ledger freshness, gubern ledger verify, gubern ledger gaps ou gubern ledger trace.');
}

// `alerts` (GUB-017, Frente 55) é somente leitura quanto ao estado: valida
// as opções fechadas e o limiar antes de ler, carrega integralmente as
// fontes já legíveis (inspeção de recuperação, planos, ledger verificado e
// registros de sessão) e compõe os alertas sem escrever nada — nunca cria
// `.gubern`, grava evento, transiciona, remove locks ou sinaliza processos.
// Projeto sem estado relata zero alertas (exit 0); alerta encontrado é
// achado relatado, e somente opção ou fonte inválida falham fechado.
