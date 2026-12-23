import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  GubernError, assertStateInsideProjectReadOnly, ensureStateInsideProject, loadProject, option,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import { appendLedgerEvent } from '../event-ledger.js';
import { collectExecutionReport, executionReportFingerprint, listExecutionReports, readExecutionReport, saveExecutionReport } from '../execution-report.js';
import { acquireRunnerLock } from '../sandbox-runner.js';
import { getTaskPlan } from '../task-scheduler.js';
import { listManagedWorktrees } from '../worktree-manager.js';

export async function reportCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `report show` é somente leitura (fatia local do GUB-017): valida opção e
  // Report ID antes de ler, usa a assertiva somente leitura sem criar estado
  // e falha fechado (sem artefato) quando estado/relatório não existem. A
  // criação (`report <task-id>`) mantém a preparação de estado existente.
  if (operation === 'show' && args.positionals.length === 2) {
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('report show aceita somente --config.');
    }
    const reportId = args.positionals[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId)) {
      throw new GubernError('Report ID inválido.');
    }
    await assertStateInsideProjectReadOnly(project);
    // Frente 80 (GUB-010/GUB-017): como `review show` (Frente 79), `plan
    // show` (Frente 77) e `runtime status` (Frente 78), validar a listagem
    // inteira antes de emitir o registro endereçado — relatório saudável
    // não pode ser emitido destacado de um conjunto
    // corrompido/trocado. Relatório ausente com listagem válida segue
    // não-encontrado abaixo.
    await listExecutionReports(project.stateDirectory);
    let record;
    try {
      record = await readExecutionReport(join(project.stateDirectory, 'reports', reportId + '.json'), project.stateDirectory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GubernError('Relatório não encontrado: ' + reportId + '.');
      }
      throw error;
    }
    io.stdout(JSON.stringify(record, null, 2) + '\n');
    return;
  }
  if (operation && args.positionals.length === 1) {
    if (args.options.size > (args.options.has('config') ? 1 : 0)) throw new GubernError('report aceita somente --config.');
    const taskId = operation;
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    // Frente 95 (GUB-017): estado só é preparado após validar a tarefa.
    await ensureStateInsideProject(project);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado para a tarefa ' + taskId + '.');
    const stateRoot = await realpath(project.stateDirectory);
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; relatório bloqueado.');
    }
    const worktreeReal = await realpath(expectedPath);
    const worktreeRelative = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || worktreeRelative === '..'
      || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
      throw new GubernError('Worktree resolve para fora do estado local; relatório bloqueado.');
    }
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const report = await collectExecutionReport({
        task_id: taskId,
        workspace_id: plan.workspace_id,
        worktree_path: worktreeReal,
        branch: managed.branch,
        base_commit: managed.base_commit,
      });
      const reportPath = await saveExecutionReport(project.stateDirectory, report);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.report.created',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-report:' + report.report_id,
        payload: {
          report_id: report.report_id,
          report_sha256: executionReportFingerprint(report),
          changed_file_count: report.changed_file_count,
          total_bytes: report.total_bytes,
        },
      });
      io.stdout('Relatório criado: ' + report.report_id + '\n');
      io.stdout('Arquivos alterados: ' + report.changed_file_count + ' | bytes inventariados: ' + report.total_bytes + '\n');
      io.stdout('Evidência: ' + relative(project.projectRoot, reportPath).split(sep).join('/') + '\n');
      io.stdout('O relatório contém caminhos, tamanhos e hashes; conteúdo dos arquivos não foi copiado.\n');
    } finally {
      await releaseLock().catch((error) => io.stderr('Aviso: lock runner não removido automaticamente: '
        + (error instanceof Error ? error.message : String(error)) + '\n'));
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern report <task-id> ou report show <report-id>.');
}
