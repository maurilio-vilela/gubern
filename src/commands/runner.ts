import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  GubernError, assertStateInsideProjectReadOnly, ensureStateInsideProject, jsonOutputOption,
  loadProject, loadWorkspaces, option, parseHistoryFilters, publicErrorMessage, requireText,
  selectHistory, type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import { appendLedgerEvent } from '../event-ledger.js';
import { getSchedulerQueue, getTaskPlan } from '../task-scheduler.js';
import {
  acquireRunnerLock, createRunnerRunId, listRunnerRunRecords, loadRunnerProfiles,
  probeSandboxTools, runnerCommandFingerprint, runSandboxedCommand, saveRunnerRunRecord,
  type RunnerRunRecord,
} from '../sandbox-runner.js';
import { listManagedWorktrees } from '../worktree-manager.js';

export async function runnerCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `runner runs` é somente leitura (fatia local do GUB-017, estendendo os
  // filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. As demais operações mantêm a preparação de
  // estado existente abaixo.
  if (operation === 'runs' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, ['running', 'completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error'], 'runner runs', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listRunnerRunRecords(project.stateDirectory);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        runs: records.map((record) => ({
          run_id: record.run_id, task_id: record.task_id, workspace_id: record.workspace_id,
          profile_id: record.profile_id, status: record.status, started_at: record.started_at,
        })),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhuma execução runner corresponde ao filtro.\n'
        : 'Nenhuma execução runner registrada.\n');
      return;
    }
    io.stdout('RUN                                  TASK                              WORKSPACE       PROFILE          STATUS       STARTED\n');
    for (const record of records) io.stdout(record.run_id.padEnd(37) + record.task_id.padEnd(34)
      + record.workspace_id.padEnd(16) + record.profile_id.padEnd(17) + record.status.padEnd(13) + record.started_at + '\n');
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' execuções correspondentes.\n');
    return;
  }

  // `runner profiles` é somente leitura (fatia local do GUB-017): valida as
  // opções antes de ler, usa a assertiva somente leitura sem criar estado e
  // não despacha nem transiciona. Perfis runner não têm `workspace_id`,
  // portanto não há filtro `--workspace` nesta fatia. `run` mantém a
  // preparação de estado existente abaixo.
  if (operation === 'profiles' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('runner profiles aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'runner profiles');
    await assertStateInsideProjectReadOnly(project);
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    if (output === 'json') {
      io.stdout(JSON.stringify({
        profiles: profiles.map((profile) => ({
          id: profile.id, executable: profile.executable, timeout_seconds: profile.timeout_seconds,
          cpu_seconds: profile.cpu_seconds, memory_mb: profile.memory_mb,
          process_limit: profile.process_limit, file_size_mb: profile.file_size_mb,
          max_output_bytes: profile.max_output_bytes,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (profiles.length === 0) {
      io.stdout('Nenhum perfil autorizado. Edite .gubern/runner-profiles.yaml com permissões 0600.\n');
      return;
    }
    io.stdout('PROFILE          EXECUTABLE                 TIMEOUT  CPU  RAM(MB)  PIDS+ FILE(MB)  OUTPUT(B)\n');
    for (const profile of profiles) {
      io.stdout(profile.id.padEnd(16) + ' ' + profile.executable.padEnd(26) + ' '
        + String(profile.timeout_seconds).padEnd(8) + ' ' + String(profile.cpu_seconds).padEnd(4) + ' '
        + String(profile.memory_mb).padEnd(8) + ' ' + String(profile.process_limit).padEnd(5) + ' '
        + String(profile.file_size_mb).padEnd(9) + ' ' + profile.max_output_bytes + '\n');
    }
    return;
  }

  // `runner doctor` é somente leitura (fatia local do GUB-017): o probe não
  // depende do estado local, portanto valida as opções antes de sondar, usa
  // a assertiva somente leitura sem criar estado e não escreve registro nem
  // ledger. `run` mantém a preparação de estado existente abaixo.
  if (operation === 'doctor' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('runner doctor aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'runner doctor');
    await assertStateInsideProjectReadOnly(project);
    const probe = await probeSandboxTools();
    if (!probe.available) throw new GubernError(probe.detail);
    if (output === 'json') {
      io.stdout(JSON.stringify({ available: probe.available, detail: probe.detail, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Sandbox Linux disponível: ' + probe.detail + '\n');
    io.stdout('Rede isolada, sistema base somente leitura, worktree gravável e limites de processo ativos.\n');
    return;
  }

  if (operation === 'run' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile'].includes(key)) throw new GubernError('A opção --' + key + ' não é permitida em runner run.');
    }
    const taskId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de executar um perfil runner.');
    const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
    if (!scheduled?.eligible) {
      throw new GubernError('Tarefa bloqueada por dependências: ' + (scheduled?.blocked_by.join(', ') ?? 'não elegível') + '.');
    }

    // Frente 95 (GUB-017): estado só é preparado após validar a tarefa.
    await ensureStateInsideProject(project);
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) throw new GubernError('Perfil runner não autorizado: ' + profileId + '. Consulte gubern runner profiles.');

    const stateRoot = await realpath(project.stateDirectory);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado. Execute gubern worktree create ' + taskId + '.');
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; execução bloqueada.');
    }
    const worktreeReal = await realpath(expectedPath);
    const worktreeRelative = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || worktreeRelative === '..'
      || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
      throw new GubernError('Worktree resolve para fora do estado local; execução bloqueada.');
    }

    const probe = await probeSandboxTools();
    if (!probe.available || !probe.tools) throw new GubernError(probe.detail);
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const runId = createRunnerRunId();
      const startedAt = new Date().toISOString();
      const commandSha256 = runnerCommandFingerprint(profile);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.runner.started',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'runner:start:' + runId,
        payload: {
          run_id: runId,
          profile_id: profile.id,
          command_sha256: commandSha256,
          timeout_seconds: profile.timeout_seconds,
          memory_mb: profile.memory_mb,
          process_limit: profile.process_limit,
          output_limit_bytes: profile.max_output_bytes,
        },
      });
      const initialRecord: RunnerRunRecord = {
        schema_version: 1,
        run_id: runId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        profile_id: profile.id,
        command_sha256: commandSha256,
        status: 'running',
        started_at: startedAt,
      };
      const runPath = await saveRunnerRunRecord(project.stateDirectory, initialRecord);
      const result = await runSandboxedCommand(worktreeReal, profile, probe.tools);
      const finishedAt = new Date().toISOString();
      const finalRecord: RunnerRunRecord = {
        ...initialRecord,
        status: result.status,
        finished_at: finishedAt,
        duration_ms: result.duration_ms,
        exit_code: result.exit_code,
        signal: result.signal,
        stdout_bytes: result.stdout_bytes,
        stderr_bytes: result.stderr_bytes,
      };
      try { await saveRunnerRunRecord(project.stateDirectory, finalRecord); }
      catch (error) {
        io.stderr('Aviso: resultado executado, mas o registro final não foi atualizado: '
          + publicErrorMessage(error) + '\n');
      }
      try {
        await appendLedgerEvent(project.stateDirectory, {
          event_type: result.status === 'completed' ? 'task.runner.completed' : 'task.runner.failed',
          workspace_id: plan.workspace_id,
          correlation_id: taskId,
          idempotency_key: 'runner:finish:' + runId,
          payload: {
            run_id: runId,
            profile_id: profile.id,
            run_status: result.status,
            duration_ms: result.duration_ms,
            exit_code: result.exit_code,
            signal: result.signal,
            stdout_bytes: result.stdout_bytes,
            stderr_bytes: result.stderr_bytes,
          },
        });
      } catch (error) {
        io.stderr('Aviso: resultado executado, mas o evento final não foi registrado: '
          + publicErrorMessage(error) + '\n');
      }

      io.stdout('Runner ' + result.status + ' | tarefa ' + taskId + ' | perfil ' + profile.id + '\n');
      io.stdout('Run ID: ' + runId + ' | duração: ' + result.duration_ms + ' ms | exit code: '
        + (result.exit_code === null ? 'null' : result.exit_code) + '\n');
      io.stdout('Registro: ' + relative(project.projectRoot, runPath).split(sep).join('/') + '\n');
      io.stdout('A tarefa permanece queued; o resultado do perfil não conclui a tarefa nem faz dispatch de agente.\n');
      if (result.stdout) io.stdout(result.stdout);
      if (result.stderr) io.stderr(result.stderr);
      if (result.status !== 'completed') throw new GubernError('Execução runner terminou com estado ' + result.status + '.');
    } finally {
      await releaseLock().catch((error) => {
        io.stderr('Aviso: lock runner não removido automaticamente: '
          + publicErrorMessage(error) + '\n');
      });
    }
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern runner doctor, profiles, runs ou run <task-id> --profile <id>.');
}
