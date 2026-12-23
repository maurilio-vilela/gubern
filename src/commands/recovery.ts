import {
  GubernError, assertStateInsideProjectReadOnly, jsonOutputOption, loadProject,
  loadRecoveryDiagnosis, option, pendingRecoveryEntries,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';

export async function recoveryCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 1 || args.positionals[0] !== 'plan'
    || [...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('Uso inválido. Execute gubern recovery plan [--config <path>] [--output json].');
  }
  const output = jsonOutputOption(args, 'recovery plan');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const state = await loadRecoveryDiagnosis(project.stateDirectory);
  if (output === 'json') {
    const pending = state ? pendingRecoveryEntries(state) : [];
    const locks = state ? state.locks.slice(0, 20).map((lock) => ({
      name: lock.name,
      kind: lock.kind,
      ...(lock.task_id !== undefined ? { task_id: lock.task_id } : {}),
      ...(lock.workspace_id !== undefined ? { workspace_id: lock.workspace_id } : {}),
      ...(lock.pid !== undefined ? { pid: lock.pid } : {}),
      ...(lock.started_at !== undefined ? { started_at: lock.started_at } : {}),
      guidance: lock.kind === 'task-transition'
        ? 'confirme que nenhuma transição local ainda está em andamento antes de considerar limpeza manual.'
        : lock.kind === 'runtime-session'
          ? 'confirme se a finalização/recuperação ainda está ativa; o resíduo bloqueia mutações e não é removido automaticamente.'
          : 'confirme o processo e a tarefa; PID isolado não é prova de identidade nem de lock residual.',
    })) : [];
    io.stdout(JSON.stringify({
      state_present: state !== undefined,
      pending_total: pending.length,
      pending: pending.slice(0, 30),
      locks_total: state ? state.locks.length : 0,
      locks,
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Plano de reconciliação manual (somente leitura):\n');
  if (!state) { io.stdout('Nenhum estado local inicializado; nenhuma ação recomendada.\n'); return; }
  const pending = pendingRecoveryEntries(state);
  if (pending.length === 0 && state.locks.length === 0) {
    io.stdout('Nenhum registro não final ou lock encontrado; nenhuma ação recomendada.\n');
    return;
  }
  io.stdout('1. Confirme no host se cada execução/processo ainda está ativo; status persistido não comprova interrupção.\n');
  pending.slice(0, 30).forEach((entry, index) => io.stdout((index + 2) + '. ' + entry.kind + ' ' + entry.id
    + ' (' + entry.status + ', tarefa ' + entry.task_id
    + '): compare o registro, o estado da tarefa e as evidências antes de decidir o próximo passo.\n'));
  if (pending.length > 30) io.stdout('Exibindo 30 de ' + pending.length + ' registros; use os filtros dos históricos para consultar outros.\n');
  for (const lock of state.locks.slice(0, 20)) {
    const owner = lock.pid ? 'pid ' + lock.pid + (lock.started_at ? ', iniciado ' + lock.started_at : '') : 'sem PID verificável';
    const guidance = lock.kind === 'task-transition'
      ? 'confirme que nenhuma transição local ainda está em andamento antes de considerar limpeza manual.'
      : lock.kind === 'runtime-session'
        ? 'confirme se a finalização/recuperação ainda está ativa; o resíduo bloqueia mutações e não é removido automaticamente.'
        : 'confirme o processo e a tarefa; PID isolado não é prova de identidade nem de lock residual.';
    io.stdout('  Lock ' + lock.name + ' (' + owner + '): ' + guidance + '\n');
  }
  if (state.locks.length > 20) io.stdout('Exibindo 20 de ' + state.locks.length + ' locks encontrados.\n');
  io.stdout('Este comando não altera estado, não remove locks e não marca tarefas como concluídas.\n');
}
