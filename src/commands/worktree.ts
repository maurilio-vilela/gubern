import { lstat } from 'node:fs/promises';
import { createManagedWorktree, filterManagedWorktrees, listManagedWorktrees, removeManagedWorktree } from '../worktree-manager.js';
import {
  GubernError,
  assertStateInsideProjectReadOnly,
  ensureStateInsideProject,
  jsonOutputOption,
  loadProject,
  loadTaskPlan,
  loadWorkspaces,
  option,
  recordLocalEvent,
  resolveTaskWorkspace,
  type CliIO,
  type ParsedArgs,
  type ProjectConfig,
  type Workspace,
} from '../cli-shared.js';

/** Comando `worktree` da CLI local (movido de `src/cli.ts` na C9-11, sem mudança de comportamento). */

/** Cria e audita o worktree da tarefa; usado por `worktree create` e pelo despacho automático. */
async function createTaskWorktree(
  project: ProjectConfig, taskId: string, workspace: Workspace, rootPath: string, io: CliIO,
): Promise<Awaited<ReturnType<typeof createManagedWorktree>>> {
  const record = await createManagedWorktree({
    state_directory: project.stateDirectory,
    workspace_id: workspace.id,
    workspace_root: rootPath,
    task_id: taskId,
    base_branch: workspace.default_branch,
  });
  await recordLocalEvent(project, {
    event_type: 'task.worktree.created',
    workspace_id: workspace.id,
    correlation_id: taskId,
    idempotency_key: 'worktree:create:' + taskId,
    payload: { branch: record.branch, base_branch: record.base_branch, base_commit: record.base_commit },
  }, io);
  return record;
}

/** Garante o worktree de uma filha despachada pelo supervisor: não há operador para criá-lo antes. */
export async function ensureTaskWorktree(project: ProjectConfig, taskId: string, workspaceId: string, io: CliIO): Promise<void> {
  if ((await listManagedWorktrees(project.stateDirectory)).some((item) => item.task_id === taskId)) return;
  const { workspace, rootPath } = await resolveTaskWorkspace(project, workspaceId, io);
  await createTaskWorktree(project, taskId, workspace, rootPath, io);
}

export async function manageWorktree(args: ParsedArgs, io: CliIO): Promise<void> {
  const operation = args.positionals[0];
  const project = await loadProject(io.cwd, option(args, 'config'));

  // `worktree list` é somente leitura (fatia local do GUB-006): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `lstat` somente nos registros filtrados. Cria/
  // remove mantêm a preparação de estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('worktree list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'worktree list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para worktree list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allRecords = await listManagedWorktrees(project.stateDirectory);
    const records = filterManagedWorktrees(allRecords, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    const rows: Array<{ task_id: string; workspace_id: string; branch: string; status: string }> = [];
    for (const record of records) {
      let status = 'missing';
      try {
        const info = await lstat(record.worktree_path);
        status = info.isDirectory() && !info.isSymbolicLink() ? 'present' : 'invalid';
      } catch { status = 'missing'; }
      rows.push({ task_id: record.task_id, workspace_id: record.workspace_id, branch: record.branch, status });
    }
    if (output === 'json') {
      io.stdout(JSON.stringify({ worktrees: rows, read_only: true }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(workspaceId !== undefined && allRecords.length > 0
        ? 'Nenhum worktree corresponde ao filtro.\n'
        : 'Nenhum worktree gerenciado pelo GUBERN.\n');
      return;
    }
    io.stdout('TASK ID                 WORKSPACE       BRANCH                                      STATUS\n');
    for (const row of rows) {
      io.stdout(row.task_id.padEnd(24) + ' ' + row.workspace_id.padEnd(15) + ' '
        + row.branch.padEnd(43) + ' ' + row.status + '\n');
    }
    return;
  }

  if ((operation !== 'create' && operation !== 'remove') || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern worktree create <task-id>, list ou remove <task-id>.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config')) {
    throw new GubernError('worktree ' + operation + ' aceita somente --config.');
  }
  if ((operation === 'create' || operation === 'remove') && args.positionals.length === 2) {
    const taskId = args.positionals[1]!;
    const plan = await loadTaskPlan(project, taskId);
    const { workspace, rootPath } = await resolveTaskWorkspace(project, plan.workspace_id, io);
    // Frente 95 (GUB-017): estado só é preparado após plano/workspace.
    await ensureStateInsideProject(project);
    if (operation === 'create') {
      const record = await createTaskWorktree(project, plan.task_id, workspace, rootPath, io);
      io.stdout('Worktree criado para ' + taskId + '\n');
      io.stdout('Workspace: ' + workspace.id + ' | Branch: ' + record.branch + '\n');
      io.stdout('Diretório isolado: ' + record.worktree_path + '\n');
      io.stdout('Base: ' + record.base_branch + ' (' + record.base_commit + ')\n');
      io.stdout('Nenhum agente foi iniciado e nenhum comando de projeto foi executado.\n');
      return;
    }

    const record = await removeManagedWorktree({
      state_directory: project.stateDirectory,
      workspace_id: workspace.id,
      workspace_root: rootPath,
      task_id: taskId,
    });
    await recordLocalEvent(project, {
      event_type: 'task.worktree.removed',
      workspace_id: workspace.id,
      correlation_id: taskId,
      idempotency_key: 'worktree:remove:' + taskId,
      payload: { branch: record.branch },
    }, io);
    io.stdout('Worktree removido: ' + taskId + '\n');
    io.stdout('A branch ' + record.branch + ' foi preservada.\n');
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern worktree create <task-id>, list ou remove <task-id>.');
}
