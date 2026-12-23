import {
  GubernError, TASK_ID_PATTERN, assertStateInsideProjectReadOnly, ensureStateInsideProject,
  jsonOutputOption, loadProject, loadWorkspaces, option, recordLocalEvent,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import {
  TASK_ENVELOPE_STATUSES, filterSchedulerQueue, filterTaskPlans, getSchedulerQueue,
  getTaskPlan, listTaskPlans, transitionTask, type TaskStatus,
} from '../task-scheduler.js';

/** Comando `task` da CLI local (movido de `src/cli.ts` na C9-10, sem mudança de comportamento). */

export async function manageTasks(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `task list` é somente leitura (terceira fatia local do GUB-004, reusando
  // `filterTaskPlans` de `plan list`): valida as opções e o workspace antes
  // de ler, usa a assertiva somente leitura sem criar estado e não escreve,
  // transiciona nem despacha. As demais operações mantêm a preparação de
  // estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'status', 'workspace', 'output'].includes(key))) {
      throw new GubernError('task list aceita somente --config, --status, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'task list');
    const status = option(args, 'status');
    if (status !== undefined && !(TASK_ENVELOPE_STATUSES as readonly string[]).includes(status)) {
      throw new GubernError('--status inválido para task list: ' + TASK_ENVELOPE_STATUSES.join(', ') + '.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para task list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allPlans = await listTaskPlans(project.stateDirectory);
    const plans = filterTaskPlans(allPlans, {
      ...(status !== undefined ? { status: status as TaskStatus } : {}),
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        tasks: plans.map((plan) => ({
          task_id: plan.task_id, workspace_id: plan.workspace_id, status: plan.status,
          dependencies_count: plan.dependencies.length,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (plans.length === 0) {
      io.stdout((status !== undefined || workspaceId !== undefined) && allPlans.length > 0
        ? 'Nenhuma tarefa corresponde ao filtro.\n'
        : 'Nenhuma tarefa persistida no GUBERN.\n');
      return;
    }
    io.stdout('TASK ID                 WORKSPACE       STATUS          DEPENDENCIES\n');
    for (const plan of plans) {
      io.stdout(plan.task_id.padEnd(24) + ' ' + plan.workspace_id.padEnd(15) + ' '
        + plan.status.padEnd(15) + String(plan.dependencies.length) + '\n');
    }
    io.stdout('Total: ' + plans.length + ' tarefa(s).\n');
    return;
  }

  // `task scheduler` é somente leitura (quarta fatia local do GUB-004):
  // valida as opções e o workspace antes de ler, usa a assertiva somente
  // leitura sem criar estado e não escreve, transiciona nem despacha. As
  // demais operações mantêm a preparação de estado existente abaixo.
  if (operation === 'scheduler' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('task scheduler aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'task scheduler');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para task scheduler.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    // `getSchedulerQueue` lê por `listTaskPlans`, que valida o grafo completo
    // antes do filtro: um grafo inválido fora do workspace filtrado continua
    // falhando fechado. Como as dependências são intra-workspace por essa
    // validação, a fila filtrada permanece fechada.
    const allQueue = await getSchedulerQueue(project.stateDirectory);
    const queue = filterSchedulerQueue(allQueue, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        queue: queue.map((item) => ({
          task_id: item.task_id, workspace_id: item.workspace_id,
          eligible: item.eligible, blocked_by: item.blocked_by,
        })),
        eligible: queue.filter((item) => item.eligible).length,
        blocked: queue.filter((item) => !item.eligible).length,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (queue.length === 0) {
      io.stdout(workspaceId !== undefined && allQueue.length > 0
        ? 'Nenhuma tarefa na fila corresponde ao filtro.\n'
        : 'Fila vazia. Nenhuma tarefa está no estado queued.\n');
      io.stdout('O scheduler local não inicia agentes nem executa comandos.\n');
      return;
    }
    io.stdout('TASK ID                 WORKSPACE       QUEUE STATUS   BLOCKED BY\n');
    for (const item of queue) {
      io.stdout(item.task_id.padEnd(24) + ' ' + item.workspace_id.padEnd(15) + ' '
        + (item.eligible ? 'eligible' : 'blocked').padEnd(15) + (item.blocked_by.join(', ') || '—') + '\n');
    }
    io.stdout('Fila local: ' + queue.length + ' tarefa(s), ' + queue.filter((item) => item.eligible).length
      + ' elegível(is), ' + queue.filter((item) => !item.eligible).length + ' bloqueada(s).\n');
    io.stdout('Elegibilidade não equivale a execução: nenhum worker foi iniciado.\n');
    return;
  }

  // `task show` é somente leitura (fatia local do GUB-004): valida opção e
  // Task ID antes de ler, usa a assertiva somente leitura sem criar estado e
  // falha fechado (sem artefato) quando estado/plano não existem. As
  // transições mantêm a preparação de estado existente.
  if (operation === 'show') {
    if (args.positionals.length !== 2) {
      throw new GubernError('Uso inválido. Execute gubern task list, show <task-id>, ready <task-id>, queue <task-id>, cancel <task-id> ou scheduler.');
    }
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('task show aceita somente --config.');
    }
    const taskId = args.positionals[1]!;
    if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
    await assertStateInsideProjectReadOnly(project);
    // Frente 77 (GUB-004/GUB-017): o chaos offline demonstrou que ler só o
    // envelope endereçado emitia saída com o grafo quebrado ou com outro
    // plano adulterado, enquanto as listagens fechavam. Como `plan risk`,
    // `task show` valida a listagem inteira (envelopes + grafo) antes de
    // emitir o plano endereçado; `getTaskPlan` dos caminhos de escrita
    // permanece inalterado.
    const plans = await listTaskPlans(project.stateDirectory);
    const plan = plans.find((item) => item.task_id === taskId);
    if (!plan) throw new GubernError('Plano não encontrado: ' + taskId + '.');
    io.stdout(JSON.stringify({
      task_id: plan.task_id,
      workspace_id: plan.workspace_id,
      status: plan.status,
      dependencies: plan.dependencies,
      created_at: plan.created_at,
      updated_at: plan.updated_at ?? null,
      risk_level: plan.risk_level,
      acceptance_count: Array.isArray(plan.acceptance_criteria) ? plan.acceptance_criteria.length : 0,
    }, null, 2) + '\n');
    return;
  }

  if (!['ready', 'queue', 'cancel'].includes(operation ?? '') || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern task list, show <task-id>, ready <task-id>, queue <task-id>, cancel <task-id> ou scheduler.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config')) {
    throw new GubernError('task ' + operation + ' aceita somente --config.');
  }
  if (['ready', 'queue', 'cancel'].includes(operation ?? '') && args.positionals.length === 2) {
    const taskId = args.positionals[1]!;
    // Frente 95 (GUB-017): plano endereçado validado (mesmo leitor da
    // transição) antes de preparar o estado.
    await getTaskPlan(project.stateDirectory, taskId);
    await ensureStateInsideProject(project);
    const nextStatus = operation === 'ready' ? 'ready' : operation === 'queue' ? 'queued' : 'cancelled';
    const transition = await transitionTask(project.stateDirectory, taskId, nextStatus);
    const current = transition.current;
    if (transition.replay === 'legacy') {
      io.stdout('Tarefa ' + taskId + ': já está ' + current.status + ' (replay legado); estado inalterado.\n');
      io.stdout('Plano anterior a este controle não registra a transição original; auditoria histórica não é reconstruída.\n');
    } else {
      await recordLocalEvent(project, {
        event_type: 'task.lifecycle.transitioned',
        workspace_id: current.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-transition:' + taskId + ':' + current.status + ':' + current.updated_at,
        payload: {
          previous_status: transition.replay_from,
          next_status: current.status,
          dependency_count: current.dependencies.length,
        },
      }, io);
      if (transition.replay === 'idempotent') {
        io.stdout('Tarefa ' + taskId + ': ' + transition.replay_from + ' → ' + current.status
          + ' (replay); estado inalterado; evento reenviado ao ledger com a mesma idempotency key.\n');
      } else {
        io.stdout('Tarefa ' + taskId + ': ' + transition.replay_from + ' → ' + current.status + '.\n');
      }
    }
    if (current.status === 'queued') {
      const queue = await getSchedulerQueue(project.stateDirectory);
      const item = queue.find((entry) => entry.task_id === taskId);
      if (item && !item.eligible) {
        io.stdout('Aguardando dependências: ' + item.blocked_by.join(', ') + '.\n');
      } else {
        io.stdout('Elegível na fila local; nenhum agente ou processo foi iniciado.\n');
      }
    }
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern task list, show <task-id>, ready <task-id>, queue <task-id>, cancel <task-id> ou scheduler.');
}
