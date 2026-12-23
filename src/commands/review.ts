import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { collectExecutionReport, executionReportSnapshotFingerprint, readExecutionReport } from '../execution-report.js';
import {
  assertIndependentReviewer,
  buildReviewRequest,
  createInitialReviewRecord,
  createReviewId,
  createReviewRecord,
  listReviewRecords,
  parseReviewResult,
  readReviewRecord,
  saveReviewRecord,
} from '../review-adapter.js';
import { filterReviewerProfiles, loadReviewerProfiles } from '../review-registry.js';
import { listManagedWorktrees } from '../worktree-manager.js';
import { appendLedgerEvent } from '../event-ledger.js';
import { getSchedulerQueue, getTaskPlan } from '../task-scheduler.js';
import {
  acquireRunnerLock,
  loadRunnerProfiles,
  probeSandboxTools,
  runnerCommandFingerprint,
  runSandboxedCommand,
} from '../sandbox-runner.js';
import { readRuntimeSessionRecord } from '../runtime-adapter.js';
import {
  GubernError,
  assertStateInsideProjectReadOnly,
  ensureStateInsideProject,
  jsonOutputOption,
  loadProject,
  loadWorkspaces,
  option,
  requireText,
  type CliIO,
  type ParsedArgs,
  type Workspace,
  parseHistoryFilters,
  selectHistory,
} from '../cli-shared.js';

/** Comando `review` da CLI local (movido de `src/cli.ts` na C9-11, sem mudança de comportamento). */

async function taskRuntimeRecords(stateDirectory: string, taskId: string) {
  const directory = join(stateDirectory, 'runtime-sessions');
  let info;
  try { info = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new GubernError('Diretório de sessões runtime inválido ou com permissões amplas.');
  }
  const names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  if (names.length > 10_000) throw new GubernError('Registry local de sessões excede o limite de leitura.');
  const records = [];
  for (const name of names) {
    const sessionId = name.slice(0, -'.json'.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      throw new GubernError('Nome inválido no registry local de Runtime Sessions.');
    }
    const record = await readRuntimeSessionRecord(stateDirectory, sessionId);
    if (record.task_id === taskId) records.push(record);
  }
  return records;
}

export async function reviewCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `review list` é somente leitura (fatia local do GUB-010): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `filterReviewerProfiles` sobre os reviewers já
  // validados por `loadReviewerProfiles`. `run` mantém a preparação
  // de estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('review list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'review list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para review list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allReviewers = await loadReviewerProfiles(project.stateDirectory);
    const reviewers = filterReviewerProfiles(allReviewers, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        reviewers: reviewers.map((reviewer) => ({
          id: reviewer.id, workspace_id: reviewer.workspace_id, profile_id: reviewer.profile_id,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (reviewers.length === 0) {
      io.stdout(workspaceId !== undefined && allReviewers.length > 0
        ? 'Nenhum reviewer corresponde ao filtro.\n'
        : 'Nenhum reviewer configurado. Edite .gubern/reviewers.yaml com permissões 0600.\n');
      return;
    }
    io.stdout('REVIEWER                     WORKSPACE       PROFILE\n');
    for (const reviewer of reviewers) {
      io.stdout(reviewer.id.padEnd(29) + ' ' + reviewer.workspace_id.padEnd(15) + ' ' + reviewer.profile_id + '\n');
    }
    return;
  }

  // `review history` é somente leitura (fatia local do GUB-017, estendendo
  // os filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. `run` mantém a preparação de estado
  // existente abaixo.
  if (operation === 'history' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, ['running', 'completed', 'failed', 'protocol_error'], 'review history', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listReviewRecords(project.stateDirectory);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        reviews: records.map((record) => ({
          review_id: record.review_id, task_id: record.task_id, workspace_id: record.workspace_id,
          reviewer_id: record.reviewer_id, status: record.status, started_at: record.started_at,
        })),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhuma revisão corresponde ao filtro.\n'
        : 'Nenhuma revisão registrada.\n');
      return;
    }
    io.stdout('REVIEW                               TASK                              WORKSPACE       REVIEWER         STATUS       STARTED\n');
    for (const record of records) io.stdout(record.review_id.padEnd(37) + record.task_id.padEnd(34)
      + record.workspace_id.padEnd(16) + record.reviewer_id.padEnd(17) + record.status.padEnd(13) + record.started_at + '\n');
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' revisões correspondentes.\n');
    io.stdout('Revisões em running podem ter sido interrompidas; nenhuma recuperação automática é executada.\n');
    return;
  }

  // `review show` é somente leitura (fatia local do GUB-017): valida opção e
  // Review ID antes de ler, usa a assertiva somente leitura sem criar estado
  // e falha fechado (sem artefato) quando estado/revisão não existem. `run`
  // mantém a preparação de estado existente.
  if (operation === 'show' && args.positionals.length === 2) {
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('review show aceita somente --config.');
    }
    const reviewId = args.positionals[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reviewId)) {
      throw new GubernError('Review ID inválido.');
    }
    await assertStateInsideProjectReadOnly(project);
    // Frente 79 (GUB-010/GUB-017): como `plan show` (Frente 77) e
    // `runtime status` (Frente 78), validar a listagem inteira antes de
    // emitir o registro endereçado — revisão saudável não pode ser emitida
    // destacada de um conjunto com registro corrompido/trocado. Revisão
    // ausente com listagem válida segue não-encontrada abaixo.
    await listReviewRecords(project.stateDirectory);
    let record;
    try {
      record = await readReviewRecord(project.stateDirectory, reviewId);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GubernError('Revisão não encontrada: ' + reviewId + '.');
      }
      throw error;
    }
    io.stdout(JSON.stringify(record, null, 2) + '\n');
    return;
  }

  if (operation === 'run' && args.positionals.length === 2) {
    if ([...args.options.keys()].some((key) => !['config', 'reviewer', 'report'].includes(key))) {
      throw new GubernError('review run aceita --config, --reviewer e --report.');
    }
    const taskId = args.positionals[1]!;
    const reviewerId = requireText(option(args, 'reviewer'), '--reviewer');
    const reportId = requireText(option(args, 'report'), '--report');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId)) {
      throw new GubernError('Report ID inválido.');
    }
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de iniciar a revisão.');
    const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
    if (!scheduled?.eligible) throw new GubernError('Tarefa bloqueada por dependências; revisão não iniciada.');
    const reviewers = await loadReviewerProfiles(project.stateDirectory);
    const reviewer = reviewers.find((item) => item.id === reviewerId && item.workspace_id === plan.workspace_id);
    if (!reviewer) throw new GubernError('Reviewer não autorizado para o workspace ' + plan.workspace_id + '.');
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    const profile = profiles.find((item) => item.id === reviewer.profile_id);
    if (!profile) throw new GubernError('Perfil runner do reviewer não autorizado: ' + reviewer.profile_id + '.');
    const report = await readExecutionReport(join(project.stateDirectory, 'reports', reportId + '.json'), project.stateDirectory);
    if (report.report_id !== reportId || report.task_id !== taskId || report.workspace_id !== plan.workspace_id) {
      throw new GubernError('O relatório não corresponde à tarefa/workspace solicitados.');
    }
    // Frente 95 (GUB-017): estado só é preparado após validar tarefa,
    // reviewer, perfil e relatório endereçados.
    await ensureStateInsideProject(project);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado para a tarefa.');
    const stateRoot = await realpath(project.stateDirectory);
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao caminho gerenciado esperado; revisão bloqueada.');
    }
    const worktreeReal = await realpath(expectedPath);
    const relativeWorktree = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || relativeWorktree === '..'
      || relativeWorktree.startsWith('..' + sep) || isAbsolute(relativeWorktree)) {
      throw new GubernError('Worktree resolve para fora do estado local; revisão bloqueada.');
    }
    const probe = await probeSandboxTools();
    if (!probe.available || !probe.tools) throw new GubernError(probe.detail);
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const currentReport = await collectExecutionReport({
        task_id: taskId, workspace_id: plan.workspace_id, worktree_path: worktreeReal,
        branch: managed.branch, base_commit: managed.base_commit,
      });
      if (executionReportSnapshotFingerprint(currentReport) !== executionReportSnapshotFingerprint(report)) {
        throw new GubernError('Worktree mudou desde o relatório selecionado; gere um novo relatório antes da revisão.');
      }
      const previousRuntimeSessions = await taskRuntimeRecords(project.stateDirectory, taskId);
      const commandHash = runnerCommandFingerprint(profile);
      try { assertIndependentReviewer(reviewer.id, profile.id, commandHash, previousRuntimeSessions); }
      catch (error) { throw new GubernError(error instanceof Error ? error.message : 'Reviewer não independente.'); }
      const reviewId = createReviewId();
      const requestLine = buildReviewRequest({
        protocol: 'gubern.review.v1',
        type: 'review',
        review_id: reviewId,
        reviewer_id: reviewer.id,
        task: {
          task_id: plan.task_id,
          workspace_id: plan.workspace_id,
          objective: String(plan.objective ?? ''),
          constraints: Array.isArray(plan.constraints) ? plan.constraints as string[] : [],
          acceptance_criteria: Array.isArray(plan.acceptance_criteria) ? plan.acceptance_criteria as string[] : [],
          risk_level: String(plan.risk_level ?? ''),
        },
        report: {
          report_id: report.report_id,
          base_commit: report.base_commit,
          head_commit: report.head_commit,
          files: report.files,
        },
        working_directory: '/workspace',
      });
      const startedAt = new Date().toISOString();
      const initialRecord = createInitialReviewRecord({
        review_id: reviewId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        report_id: report.report_id,
        reviewer_id: reviewer.id,
        profile_id: profile.id,
        command_sha256: commandHash,
        started_at: startedAt,
      });
      const recordPath = await saveReviewRecord(project.stateDirectory, initialRecord);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.review.started',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-review:start:' + reviewId,
        payload: {
          review_id: reviewId,
          report_id: report.report_id,
          reviewer_id: reviewer.id,
          profile_id: profile.id,
        },
      });
      const result = await runSandboxedCommand(worktreeReal, profile, probe.tools, {
        stdin_data: requestLine,
        workspace_access: 'read-only',
      });
      let findings = [] as ReturnType<typeof parseReviewResult>;
      let protocolError = false;
      if (result.status === 'completed' && result.exit_code === 0) {
        try {
          findings = parseReviewResult(result.stdout, {
            review_id: reviewId,
            task_id: taskId,
            reviewer_id: reviewer.id,
            changed_paths: new Set(report.files.map((file) => file.path)),
          });
        } catch {
          protocolError = true;
        }
      }
      const record = createReviewRecord({
        review_id: reviewId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        report_id: report.report_id,
        reviewer_id: reviewer.id,
        profile_id: profile.id,
        command_sha256: commandHash,
        started_at: startedAt,
        result,
        findings,
        protocol_error: protocolError,
      });
      await saveReviewRecord(project.stateDirectory, record);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: record.status === 'completed' ? 'task.review.completed' : 'task.review.failed',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-review:finish:' + reviewId,
        payload: {
          review_id: reviewId,
          report_id: report.report_id,
          reviewer_id: reviewer.id,
          review_status: record.status,
          finding_count: record.findings.length,
          blocking_count: record.findings.filter((finding) => finding.blocking).length,
        },
      });
      io.stdout('Revisão ' + record.status + ' | ID ' + reviewId + ' | findings ' + record.findings.length + '\n');
      io.stdout('Registro: ' + relative(project.projectRoot, recordPath).split(sep).join('/') + '\n');
      io.stdout('O reviewer não pode editar o worktree, aprovar integração ou alterar o estado da tarefa.\n');
      if (record.status !== 'completed') throw new GubernError('Reviewer terminou sem resultado válido: ' + record.status + '.');
    } finally {
      await releaseLock().catch((error) => io.stderr('Aviso: lock runner não removido automaticamente: '
        + (error instanceof Error ? error.message : String(error)) + '\n'));
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern review list, run <task-id> --reviewer <id> --report <id> ou show <review-id>.');
}
