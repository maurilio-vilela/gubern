import { lstat, open, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { GubernError, assertStateInsideProjectReadOnly, loadProject, loadWorkspaces, option, parseNumber, clockToleranceOption, type CliIO, type ParsedArgs, type ProjectConfig, type Workspace } from '../cli-shared.js';
import { DurableAgentRoster } from '../agent-roster.js';
import { buildOrganizationView, renderOrganizationViewHtml } from '../organization-view.js';
import { readEventLedger } from '../event-ledger.js';
import { listTaskPlans } from '../task-scheduler.js';

// `org-view` (GUB-020 recorte local, ADR-0056, C8-38..C8-42) é somente
// leitura: valida opções fechadas, limiar e o caminho de saída antes de
// projetar, usa a assertiva somente leitura sem criar estado e compõe a
// projeção pura de `buildOrganizationView` (registry ∪ observados →
// projeto local invocado → tarefas/agentes → frescor ADR-0053). O único
// arquivo escrito é o HTML explicitamente pedido com `--output html
// --output-file <caminho dentro do projeto>` — estático, autocontido, sem
// servidor e sem porta; caminho fora do projeto, symlink ou diretório
// pai inexistente recusa fechado antes de qualquer escrita.
function insideProjectRelative(rootReal: string, candidate: string): string | null {
  const rel = relative(rootReal, candidate);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null;
  return rel;
}

async function resolveOrgViewOutputFile(
  project: ProjectConfig, cwd: string, raw: string,
): Promise<{ readonly target: string; readonly displayPath: string }> {
  const refuse = (): never => {
    throw new GubernError('--output-file precisa ser um arquivo dentro do projeto, com diretório pai existente.');
  };
  if (raw.trim() === '') refuse();
  const rootReal = await realpath(project.projectRoot);
  const lexical = isAbsolute(raw) ? resolve(raw) : resolve(cwd, raw);
  const lexicalRel = insideProjectRelative(rootReal, lexical);
  if (lexicalRel === null || lexicalRel === '') refuse();
  let parentReal: string;
  try {
    parentReal = await realpath(dirname(lexical));
  } catch {
    return refuse();
  }
  const parentRel = insideProjectRelative(rootReal, parentReal);
  if (parentRel === null) refuse();
  const target = join(parentReal, basename(lexical));
  const displayPath = relative(rootReal, target);
  if (displayPath === '' || displayPath === '..' || displayPath.startsWith('..' + sep) || isAbsolute(displayPath)) refuse();
  try {
    const info = await lstat(target);
    // C9-08: destino existente precisa ser arquivo regular único — um
    // hardlink (nlink > 1) truncaria, através do mesmo inode, um arquivo
    // fora do projeto apontado pelo outro nome.
    if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) refuse();
  } catch (error) {
    if (error instanceof GubernError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') refuse();
  }
  return { target, displayPath };
}

export async function orgViewCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'workspace', 'stale-after', 'clock-tolerance-seconds', 'output', 'output-file'].includes(key))) {
    throw new GubernError('org-view aceita somente --config, --workspace, --stale-after, --clock-tolerance-seconds, --output json|html e --output-file.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('org-view exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json' && output !== 'html') {
    throw new GubernError('org-view aceita somente --output json ou --output html.');
  }
  const outputFile = option(args, 'output-file');
  if (output === 'html' && outputFile === undefined) {
    throw new GubernError('org-view --output html exige --output-file <caminho dentro do projeto>.');
  }
  if (output !== 'html' && outputFile !== undefined) {
    throw new GubernError('--output-file só é aceito com --output html.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para org-view.');
  }
  const clockTolerance = clockToleranceOption(args);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  if (workspaceId !== undefined && !workspaces.some((workspace) => workspace.id === workspaceId)) {
    throw new GubernError('Workspace não consta no registry configurado.');
  }
  const destination = output === 'html'
    ? await resolveOrgViewOutputFile(project, io.cwd, outputFile!)
    : null;
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const agents = (await DurableAgentRoster.open(project.stateDirectory)).all();
  const view = buildOrganizationView({
    records,
    plans,
    agents,
    workspaces: workspaces.map((workspace) => ({
      id: workspace.id, display_name: workspace.display_name, kind: workspace.kind, enabled: workspace.enabled,
    })),
    now: new Date(),
    staleAfterSeconds: threshold,
    ...(clockTolerance !== undefined ? { clockToleranceSeconds: clockTolerance } : {}),
    ...(workspaceId !== undefined ? { workspaceId } : {}),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(view, null, 2) + '\n');
    return;
  }
  if (output === 'html') {
    const html = renderOrganizationViewHtml(view);
    await writeFile(destination!.target, html, { encoding: 'utf8', mode: 0o600 });
    io.stdout('Relatório HTML da Organization View gravado em ' + destination!.displayPath
      + ' (somente leitura; avaliado em ' + view.evaluated_at + ').\n');
    return;
  }
  io.stdout('Organization View local (somente leitura; avaliada em ' + view.evaluated_at + '):\n');
  if (view.observation === 'sem_observacoes') {
    io.stdout('  Sem observações locais sob o filtro informado (nenhum plano, evento ou agente local).\n');
  }
  io.stdout('  Projeto local invocado (fonte invoked-project): ' + view.project.task_total
    + ' tarefa(s), ' + view.project.agent_total + ' agente(s), '
    + view.project.ledger_total_events + ' evento(s) no ledger.\n');
  for (const node of view.workspaces) {
    const projeto = node.projects[0]!;
    io.stdout('  Workspace ' + node.workspace_id + ' (' + node.display_name + ', origem ' + node.origin
      + ', fonte ' + node.source + '): ' + projeto.tasks.total + ' tarefa(s), '
      + projeto.agents.total + ' agente(s), ' + node.ledger.total_events + ' evento(s); frescor fresco='
      + node.freshness_by_status.fresh + ' stale=' + node.freshness_by_status.stale
      + ' future-dated=' + node.freshness_by_status['future-dated'] + '.\n');
  }
  for (const source of view.unscoped_freshness) {
    io.stdout('    fonte sem-workspace ' + source.source_system + ':' + source.connection_id
      + ' status=' + source.status + ' classe=' + source.clock_classification
      + ' desvio=' + source.observed_deviation_seconds + 's produtor=' + source.producer_classification + '.\n');
  }
}
