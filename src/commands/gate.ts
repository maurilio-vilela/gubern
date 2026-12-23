import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  createGateCheckId,
  filterQualityGates,
  listGateCheckRecords,
  loadQualityGates,
  saveGateCheckRecord,
  type GateCheckItem,
  type GateCheckRecord,
} from '../gate-registry.js';
import { listManagedWorktrees } from '../worktree-manager.js';
import { appendLedgerEvent } from '../event-ledger.js';
import { getSchedulerQueue, getTaskPlan } from '../task-scheduler.js';
import { acquireRunnerLock, loadRunnerProfiles, probeSandboxTools, runSandboxedCommand } from '../sandbox-runner.js';
import {
  GubernError,
  assertStateInsideProjectReadOnly,
  ensureStateInsideProject,
  jsonOutputOption,
  loadProject,
  loadWorkspaces,
  option,
  type CliIO,
  type ParsedArgs,
  type Workspace,
  parseHistoryFilters,
  selectHistory,
} from '../cli-shared.js';

/** Comando `gate` da CLI local (movido de `src/cli.ts` na C9-11, sem mudança de comportamento). */

export async function gateCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `gate list` é somente leitura (fatia local do GUB-009): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `filterQualityGates` sobre os gates já validados
  // por `loadQualityGates`. `check`/`checks` mantêm a preparação de estado
  // existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('gate list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'gate list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para gate list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allGates = await loadQualityGates(project.stateDirectory);
    const gates = filterQualityGates(allGates, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        gates: gates.map((gate) => ({
          id: gate.id, workspace_id: gate.workspace_id, profile_id: gate.profile_id, required: gate.required,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (gates.length === 0) {
      io.stdout(workspaceId !== undefined && allGates.length > 0
        ? 'Nenhum gate corresponde ao filtro.\n'
        : 'Nenhum gate configurado. Edite .gubern/gates.yaml e referencie perfis de .gubern/runner-profiles.yaml.\n');
      return;
    }
    io.stdout('GATE                 WORKSPACE       PROFILE          REQUIRED\n');
    for (const gate of gates) {
      io.stdout(gate.id.padEnd(21) + ' ' + gate.workspace_id.padEnd(15) + ' '
        + gate.profile_id.padEnd(20) + (gate.required ? 'yes' : 'no') + '\n');
    }
    return;
  }

  // `gate checks` é somente leitura (fatia local do GUB-017, estendendo os
  // filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. `check` mantém a preparação de estado
  // existente abaixo.
  if (operation === 'checks' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, ['running', 'passed', 'failed'], 'gate checks', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listGateCheckRecords(project.stateDirectory);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        checks: records.map((record) => ({
          check_id: record.check_id, task_id: record.task_id, workspace_id: record.workspace_id,
          status: record.status, started_at: record.started_at,
        })),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhum gate check corresponde ao filtro.\n'
        : 'Nenhum gate check registrado.\n');
      return;
    }
    io.stdout('CHECK                                TASK                              WORKSPACE       STATUS   STARTED\n');
    for (const record of records) io.stdout(record.check_id.padEnd(37) + record.task_id.padEnd(34)
      + record.workspace_id.padEnd(16) + record.status.padEnd(9) + record.started_at + '\n');
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' checks correspondentes.\n');
    io.stdout('Checks em running podem ter sido interrompidos; nenhuma recuperação automática é executada.\n');
    return;
  }

  if (operation !== 'check' || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern gate list ou gate check <task-id>.');
  }
  if (args.options.size > (args.options.has('config') ? 1 : 0)) throw new GubernError('gate check aceita somente --config.');

  if (operation === 'check' && args.positionals.length === 2) {
    const taskId = args.positionals[1]!;
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de executar gates.');
    const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
    if (!scheduled?.eligible) {
      throw new GubernError('Tarefa bloqueada por dependências: ' + (scheduled?.blocked_by.join(', ') ?? 'não elegível') + '.');
    }
    // Frente 95 (GUB-017): estado só é preparado após validar a tarefa;
    // o catálogo de gates é lido em seguida, como antes.
    await ensureStateInsideProject(project);
    const gates = await loadQualityGates(project.stateDirectory);
    const workspaceGates = gates.filter((gate) => gate.workspace_id === plan.workspace_id);
    if (workspaceGates.length === 0) throw new GubernError('Nenhum gate configurado para o workspace ' + plan.workspace_id + '.');
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    const profileIds = new Set(profiles.map((profile) => profile.id));
    for (const gate of workspaceGates) {
      if (!profileIds.has(gate.profile_id)) {
        throw new GubernError('Gate ' + gate.id + ' referencia perfil runner não autorizado: ' + gate.profile_id + '.');
      }
    }

    const stateRoot = await realpath(project.stateDirectory);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado. Execute gubern worktree create ' + taskId + '.');
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; gates bloqueados.');
    }
    const worktreeReal = await realpath(expectedPath);
    const worktreeRelative = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || worktreeRelative === '..'
      || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
      throw new GubernError('Worktree resolve para fora do estado local; gates bloqueados.');
    }

    const probe = await probeSandboxTools();
    if (!probe.available || !probe.tools) throw new GubernError(probe.detail);
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const checkId = createGateCheckId();
      const startedAt = new Date().toISOString();
      let record: GateCheckRecord = {
        schema_version: 1,
        check_id: checkId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        status: 'running',
        started_at: startedAt,
        gates: [],
      };
      const recordPath = await saveGateCheckRecord(project.stateDirectory, record);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.gates.started',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'gates:start:' + checkId,
        payload: { check_id: checkId, gate_count: workspaceGates.length },
      });
      io.stdout('Quality gates | tarefa ' + taskId + ' | check ' + checkId + '\n');
      for (const gate of workspaceGates) {
        const profile = profiles.find((item) => item.id === gate.profile_id)!;
        const result = await runSandboxedCommand(worktreeReal, profile, probe.tools);
        const item: GateCheckItem = {
          gate_id: gate.id,
          profile_id: gate.profile_id,
          required: gate.required,
          status: result.status,
          command_sha256: result.command_sha256,
          duration_ms: result.duration_ms,
          exit_code: result.exit_code,
          signal: result.signal,
          stdout_bytes: result.stdout_bytes,
          stderr_bytes: result.stderr_bytes,
        };
        record = { ...record, gates: [...record.gates, item] };
        await saveGateCheckRecord(project.stateDirectory, record);
        io.stdout('Gate ' + gate.id + ': ' + result.status + ' | perfil ' + gate.profile_id
          + ' | ' + result.duration_ms + ' ms | exit ' + (result.exit_code === null ? 'null' : result.exit_code) + '\n');
        if (result.stdout) io.stdout(result.stdout);
        if (result.stderr) io.stderr(result.stderr);
      }
      const failedRequired = record.gates.filter((item) => item.required && item.status !== 'completed').length;
      const status = failedRequired === 0 ? 'passed' : 'failed';
      record = { ...record, status, finished_at: new Date().toISOString() };
      await saveGateCheckRecord(project.stateDirectory, record);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: status === 'passed' ? 'task.gates.passed' : 'task.gates.failed',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'gates:finish:' + checkId,
        payload: {
          check_id: checkId,
          gate_count: record.gates.length,
          failed_required_count: failedRequired,
          gate_ids: record.gates.map((item) => item.gate_id),
          run_statuses: record.gates.map((item) => item.status),
        },
      });
      io.stdout('Resultado: ' + status + ' | evidência: ' + relative(project.projectRoot, recordPath).split(sep).join('/') + '\n');
      io.stdout('O resultado dos gates não altera o estado da tarefa nem integra branches.\n');
      if (status === 'failed') throw new GubernError('Um ou mais gates obrigatórios falharam.');
    } finally {
      await releaseLock().catch((error) => io.stderr('Aviso: lock runner não removido automaticamente: '
        + (error instanceof Error ? error.message : String(error)) + '\n'));
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern gate list ou gate check <task-id>.');
}
