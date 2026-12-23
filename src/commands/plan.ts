import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  GubernError, TASK_ID_PATTERN, assertStateInsideProjectReadOnly, ensureStateInsideProject, loadProject,
  loadWorkspaces, option, parseNumber, recordLocalEvent, repeated, resolveWorkspace,
  validateRisk, type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import { loadModelRoutingConfig } from '../model-routing.js';
import {
  buildPlanDecompositionDrafts, evaluatePlanDecomposition, loadPlanDecompositionProposal,
} from '../plan-decomposition.js';
import {
  TASK_ENVELOPE_STATUSES, buildTaskPlanDag, buildTaskPlanRisk, filterTaskPlans, getTaskPlan,
  listTaskPlans, reviseDraftTaskPlan, saveNewTaskPlan, validateNewDependencies,
  validateTaskEnvelope, type TaskPlanRevision, type TaskStatus,
} from '../task-scheduler.js';

/** Comando `plan` da CLI local (movido de `src/cli.ts` na C9-10, sem mudança de comportamento). */

export async function makePlan(args: ParsedArgs, io: CliIO): Promise<void> {
  // Conjunto fechado de opções antes de qualquer efeito local (Frente 92):
  // opção global alheia ao comando não é ignorada enquanto plano+evento
  // seriam gravados.
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on', 'max-cost', 'currency', 'timeout', 'output'].includes(key))) {
    throw new GubernError('plan aceita somente --config, --workspace, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency, --timeout e --output json.');
  }
  // Recusa --output antes de qualquer efeito local; somente 'json' é aceito.
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const objective = args.positionals.join(' ').trim();
  if (!objective) throw new GubernError('Informe o objetivo como primeiro argumento de gubern plan.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  const workspaces = await loadWorkspaces(project);
  const workspaceId = option(args, 'workspace') ?? project.defaultWorkspace ?? undefined;
  if (!workspaceId) throw new GubernError('Informe --workspace ou configure default_workspace.');
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  await resolveWorkspace(workspace, io.env);
  // Validações puras de campos antes de preparar o estado (Frente 92):
  // risco/critérios/orçamento malformados não criam `.gubern/`.
  const risk = validateRisk(option(args, 'risk'));
  const dependencies = repeated(args, 'depends-on');
  const criteria = repeated(args, 'accept');
  if (criteria.length === 0 || criteria.some((item) => !item.trim())) throw new GubernError('Informe ao menos um critério não vazio com --accept.');
  const maxCost = parseNumber(option(args, 'max-cost'), 0, 'max-cost');
  const timeout = parseNumber(option(args, 'timeout'), 1800, 'timeout');
  if (maxCost < 0 || !Number.isInteger(timeout) || timeout < 1) throw new GubernError('Orçamento e timeout precisam ser valores válidos e não negativos.');
  const currency = (option(args, 'currency') ?? 'BRL').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
  // Frente 95 (GUB-017): dependências validadas antes de preparar o estado.
  await validateNewDependencies(project.stateDirectory, workspace.id, dependencies);
  await ensureStateInsideProject(project);
  const id = 'task_' + randomUUID();
  const plan = {
    task_id: id,
    workspace_id: workspace.id,
    objective,
    status: 'draft',
    dependencies,
    context_refs: repeated(args, 'context-ref'),
    constraints: repeated(args, 'constraint'),
    acceptance_criteria: criteria,
    risk_level: risk,
    budget: { max_estimated_cost: maxCost, currency, max_runtime_seconds: timeout },
    created_at: new Date().toISOString(),
    requested_by: io.env.USER ?? io.env.USERNAME ?? 'local-user',
  };
  const plansDir = join(project.stateDirectory, 'plans');
  await mkdir(plansDir, { recursive: true, mode: 0o700 });
  const target = join(plansDir, id + '.json');
  const temp = join(plansDir, '.' + id + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temp, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(plan, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, target);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temp, { force: true }).catch(() => undefined);
    throw new GubernError('Não foi possível salvar o plano: ' + (error instanceof Error ? error.message : String(error)));
  }
  if (output === 'json') io.stdout(JSON.stringify(plan, null, 2) + '\n');
  else io.stdout('Plano criado: ' + id + '\nWorkspace: ' + workspace.id + ' | Risco: ' + risk + ' | Estado: draft\n');
  await recordLocalEvent(project, {
    event_type: 'task.plan.created',
    workspace_id: workspace.id,
    correlation_id: id,
    idempotency_key: 'plan:' + id,
    payload: {
      risk_level: risk,
      acceptance_count: criteria.length,
      budget_max: maxCost,
      budget_currency: currency,
      timeout_seconds: timeout,
      dependency_count: dependencies.length,
    },
  }, io);
  if (output !== 'json') io.stdout('Arquivo: .gubern/plans/' + id + '.json\nO plano não foi executado.\n');
}

function assertPlanReadOptions(args: ParsedArgs, command: string): void {
  if ([...args.options.keys()].some((key) => key !== 'config')) {
    throw new GubernError(command + ' aceita somente --config.');
  }
}
export async function showPlanEnvelope(args: ParsedArgs, io: CliIO): Promise<void> {
  assertPlanReadOptions(args, 'plan show');
  const taskId = args.positionals[1]!;
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  // Frente 77 (GUB-004/GUB-017): mesma correção de borda do `task show` —
  // a listagem inteira (envelopes + grafo) é validada antes de emitir o
  // envelope endereçado, fechando grafo quebrado ou plano adulterado de
  // outro workspace em vez de emitir saída parcial.
  const plans = await listTaskPlans(project.stateDirectory);
  const plan = plans.find((item) => item.task_id === taskId);
  if (!plan) throw new GubernError('Plano não encontrado: ' + taskId + '.');
  io.stdout(JSON.stringify(plan, null, 2) + '\n');
}
export async function listPlanEnvelopes(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => !['config', 'status', 'workspace'].includes(key))) {
    throw new GubernError('plan list aceita somente --config, --status e --workspace.');
  }
  const status = option(args, 'status');
  if (status !== undefined && !(TASK_ENVELOPE_STATUSES as readonly string[]).includes(status)) {
    throw new GubernError('--status inválido para plan list: ' + TASK_ENVELOPE_STATUSES.join(', ') + '.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para plan list.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  if (workspaceId !== undefined) {
    const workspaces = await loadWorkspaces(project);
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
  }
  const plans = filterTaskPlans(await listTaskPlans(project.stateDirectory), {
    ...(status !== undefined ? { status: status as TaskStatus } : {}),
    ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
  });
  io.stdout(JSON.stringify(plans, null, 2) + '\n');
}
// `plan decompose` avalia uma proposta estruturada fornecida pelo operador,
// com chaves simbólicas e dependências por chave, contra o catálogo local.
// Sem `--apply` é somente leitura quanto ao estado: nunca persiste envelope,
// nunca cunha Task ID, nunca transiciona e nunca despacha. Com `--apply`
// (Frente 56), a proposta já avaliada é materializada como envelopes `draft`
// pelo mesmo formato, persistência e evento de criação de `gubern plan` —
// ainda sem transição, seleção de provider/modelo ou dispatch; ver docs/20.
export async function decomposePlan(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'file' && key !== 'output' && key !== 'apply')) {
    throw new GubernError('plan decompose aceita somente --config, --file, --output json e --apply.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan decompose aceita somente --output json.');
  }
  const applyOption = option(args, 'apply');
  if (applyOption !== undefined && applyOption !== 'true' && applyOption !== 'yes') {
    throw new GubernError('plan decompose aceita --apply somente como flag explícita sem valor (ou --apply=yes).');
  }
  const apply = applyOption !== undefined;
  const file = option(args, 'file');
  if (!file) throw new GubernError('Informe --file com a proposta estruturada dentro do projeto.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  const proposal = await loadPlanDecompositionProposal(project.projectRoot, file);
  const workspaces = await loadWorkspaces(project);
  if (!workspaces.some((workspace) => workspace.id === proposal.workspace_id)) {
    throw new GubernError('Workspace da proposta não consta no registry configurado: ' + proposal.workspace_id + '.');
  }
  const routes = await loadModelRoutingConfig(project.projectRoot);
  const decomposition = evaluatePlanDecomposition(proposal, routes);
  if (apply) {
    // Frente 56: validação completa antes de qualquer escrita. A avaliação
    // pura acima já rejeita parser/ciclo/dependências/risco/orçamento/perfil;
    // o construtor valida e cunha todos os envelopes `draft` (remapeando as
    // dependências por chave) antes do primeiro arquivo ser gravado. O
    // estado existente também é lido e validado sem criar nada; só então o
    // estado é preparado e os planos são persistidos em ordem topológica,
    // cada um com o mesmo evento `task.plan.created` de `gubern plan`.
    const materialization = buildPlanDecompositionDrafts(proposal, decomposition, () => 'task_' + randomUUID(), {
      requested_by: io.env.USER ?? io.env.USERNAME ?? 'local-user',
    });
    await assertStateInsideProjectReadOnly(project);
    await listTaskPlans(project.stateDirectory);
    await ensureStateInsideProject(project);
    const persisted: string[] = [];
    try {
      for (const plan of materialization.plans) {
        await saveNewTaskPlan(project.stateDirectory, plan);
        persisted.push(plan.task_id);
        await recordLocalEvent(project, {
          event_type: 'task.plan.created',
          workspace_id: plan.workspace_id,
          correlation_id: plan.task_id,
          idempotency_key: 'plan:' + plan.task_id,
          payload: {
            risk_level: plan.risk_level,
            acceptance_count: plan.acceptance_criteria.length,
            budget_max: plan.budget.max_estimated_cost,
            budget_currency: plan.budget.currency,
            timeout_seconds: plan.budget.max_runtime_seconds,
            dependency_count: plan.dependencies.length,
          },
        }, io);
      }
    } catch (error) {
      throw new GubernError('Materialização interrompida após persistir ' + persisted.length + ' de '
        + materialization.plans.length + ' plano(s) draft: ' + (error instanceof Error ? error.message : String(error))
        + ' Não há transação ACID entre planos e ledger; inspecione o estado parcial com ledger gaps/alerts antes de prosseguir.');
    }
    if (output === 'json') {
      io.stdout(JSON.stringify({
        objective: decomposition.objective,
        workspace_id: decomposition.workspace_id,
        overall_risk_level: decomposition.overall_risk_level,
        total_steps: decomposition.total_steps,
        level_count: decomposition.level_count,
        levels: decomposition.levels,
        materialized: true,
        envelope_persisted: true,
        task_ids_minted: true,
        dispatch_authorized: false,
        atomic: false,
        task_ids_by_key: materialization.task_ids_by_key,
        steps: materialization.steps,
      }, null, 2) + '\n');
      return;
    }
    const lines = [
      'Materialização concluída (planos draft persistidos; nenhum dispatch):',
      'Objetivo: ' + decomposition.objective.replace(/\s+/g, ' ').trim(),
      'Workspace: ' + decomposition.workspace_id + ' | Risco geral: ' + decomposition.overall_risk_level
        + ' | Passos: ' + decomposition.total_steps + ' em ' + decomposition.level_count
        + (decomposition.level_count === 1 ? ' nível.' : ' níveis.'),
    ];
    for (let level = 0; level < decomposition.level_count; level += 1) {
      lines.push('Nível ' + level + ':');
      for (const step of materialization.steps.filter((item) => item.level === level)) {
        const declared = decomposition.steps.find((item) => item.key === step.key)!;
        lines.push('  - ' + step.key + ' -> ' + step.task_id + ' [draft · ' + step.risk_level + '] '
          + declared.objective.replace(/\s+/g, ' ').trim());
        lines.push('    depende de: ' + (step.dependencies.length > 0 ? step.dependencies.join(', ') : '-')
          + ' | perfil: ' + (step.logical_profile ?? '-')
          + ' | capability: ' + (step.capability ?? '-') + ' (' + step.capability_support + ')'
          + ' | custo: unverified | reserva: none');
      }
    }
    lines.push('Revise os planos draft e transicione para ready/queue somente pelo fluxo existente; esta materialização não despacha nada.');
    lines.push('Sem transação ACID entre planos e ledger: uma falha de I/O no meio pode deixar estado parcial, visível em ledger gaps/alerts.');
    io.stdout(lines.join('\n') + '\n');
    return;
  }
  if (output === 'json') {
    io.stdout(JSON.stringify(decomposition, null, 2) + '\n');
    return;
  }
  const lines = [
    'Decomposição proposta (somente leitura; nenhum envelope persistido, nenhum Task ID cunhado, nenhum dispatch):',
    'Objetivo: ' + decomposition.objective.replace(/\s+/g, ' ').trim(),
    'Workspace: ' + decomposition.workspace_id + ' | Risco geral: ' + decomposition.overall_risk_level
      + ' | Passos: ' + decomposition.total_steps + ' em ' + decomposition.level_count
      + (decomposition.level_count === 1 ? ' nível.' : ' níveis.'),
  ];
  for (let level = 0; level < decomposition.level_count; level += 1) {
    lines.push('Nível ' + level + ':');
    for (const step of decomposition.steps.filter((item) => item.level === level)) {
      lines.push('  - ' + step.key + ' [' + step.risk_level + '] ' + step.objective.replace(/\s+/g, ' ').trim());
      lines.push('    depende de: ' + (step.dependencies.length > 0 ? step.dependencies.join(', ') : '-')
        + ' | perfil: ' + (step.logical_profile ?? '-')
        + ' | capability: ' + (step.capability ?? '-') + ' (' + step.capability_support + ')'
        + ' | orçamento declarado: ' + step.budget.max_estimated_cost + ' ' + step.budget.currency
        + ' | custo: unverified | reserva: none');
    }
  }
  lines.push('Revise a proposta e crie cada passo depois pelo fluxo existente gubern plan; esta avaliação não cria tarefas.');
  io.stdout(lines.join('\n') + '\n');
}
// `plan revise <task-id>` (Frente 58, GUB-004): edita um único plano ainda
// `draft` pelos campos nomeados das opções de criação já existentes (mais
// `--objective`, nomeado porque o positional é o Task ID). Opções de campo
// simples no máximo uma vez; listas (`--accept`, `--depends-on`,
// `--constraint`, `--context-ref`) substituem o campo inteiro quando
// presentes — limpar uma lista para vazia não é expressível por estas
// opções e o campo é preservado quando a opção está ausente. Workspace,
// identidade, estado e `created_at` nunca são editáveis; nenhuma transição,
// reserva de orçamento ou dispatch acontece aqui.
export async function revisePlan(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => !['config', 'output', 'objective', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on', 'max-cost', 'currency', 'timeout'].includes(key))) {
    throw new GubernError('plan revise aceita somente --config, --output json, --objective, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency e --timeout.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan revise aceita somente --output json.');
  }
  const taskId = args.positionals[1]!;
  if (!/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new GubernError('Task ID inválido.');
  }
  const editable = ['objective', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on', 'max-cost', 'currency', 'timeout'];
  if (!editable.some((name) => args.options.has(name))) {
    throw new GubernError('Informe ao menos um campo editável com --objective, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency ou --timeout.');
  }
  const revision: TaskPlanRevision = {};
  const mutableRevision = revision as {
    objective?: string;
    risk_level?: string;
    acceptance_criteria?: string[];
    dependencies?: string[];
    constraints?: string[];
    context_refs?: string[];
    budget?: { max_estimated_cost?: number; currency?: string; max_runtime_seconds?: number };
  };
  const objective = option(args, 'objective');
  if (objective !== undefined) {
    if (!objective.trim()) throw new GubernError('--objective não pode ser vazio.');
    mutableRevision.objective = objective;
  }
  const risk = option(args, 'risk');
  if (risk !== undefined) mutableRevision.risk_level = validateRisk(risk);
  if (args.options.has('accept')) {
    const criteria = repeated(args, 'accept');
    if (criteria.length === 0 || criteria.some((item) => !item.trim())) {
      throw new GubernError('Informe ao menos um critério não vazio com --accept.');
    }
    mutableRevision.acceptance_criteria = criteria;
  }
  if (args.options.has('depends-on')) mutableRevision.dependencies = repeated(args, 'depends-on');
  if (args.options.has('constraint')) mutableRevision.constraints = repeated(args, 'constraint');
  if (args.options.has('context-ref')) mutableRevision.context_refs = repeated(args, 'context-ref');
  const maxCost = option(args, 'max-cost');
  const currencyOption = option(args, 'currency');
  const timeout = option(args, 'timeout');
  if (maxCost !== undefined || currencyOption !== undefined || timeout !== undefined) {
    const budget: { max_estimated_cost?: number; currency?: string; max_runtime_seconds?: number } = {};
    if (maxCost !== undefined) {
      const value = parseNumber(maxCost, 0, 'max-cost');
      if (value < 0) throw new GubernError('--max-cost precisa ser um número finito não negativo.');
      budget.max_estimated_cost = value;
    }
    if (currencyOption !== undefined) {
      const currency = currencyOption.toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
      budget.currency = currency;
    }
    if (timeout !== undefined) {
      const value = parseNumber(timeout, 1800, 'timeout');
      if (!Number.isInteger(value) || value < 1) throw new GubernError('--timeout precisa ser um inteiro positivo.');
      budget.max_runtime_seconds = value;
    }
    mutableRevision.budget = budget;
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const result = await reviseDraftTaskPlan(project.stateDirectory, taskId, mutableRevision);
  const current = result.current;
  await recordLocalEvent(project, {
    event_type: 'task.plan.revised',
    workspace_id: current.workspace_id,
    correlation_id: taskId,
    idempotency_key: 'task-plan-revised:' + taskId + ':' + current.updated_at,
    payload: {
      changed_fields: [...result.changed_fields],
      changed_field_count: result.changed_fields.length,
      risk_level: current.risk_level,
      acceptance_count: current.acceptance_criteria.length,
      dependency_count: current.dependencies.length,
    },
  }, io);
  if (output === 'json') {
    io.stdout(JSON.stringify(current, null, 2) + '\n');
    return;
  }
  io.stdout('Plano revisado: ' + taskId + '\n');
  io.stdout('Workspace: ' + current.workspace_id + ' | Risco: ' + current.risk_level + ' | Estado: draft\n');
  io.stdout('Campos alterados: ' + result.changed_fields.join(', ') + '\n');
  io.stdout('O plano revisado permanece draft; nenhuma transição, reserva ou dispatch foi executada.\n');
}
export async function showPlanDag(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'workspace')) {
    throw new GubernError('plan dag aceita somente --config, --output json e --workspace.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan dag aceita somente --output json.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para plan dag.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  if (workspaceId !== undefined) {
    const workspaces = await loadWorkspaces(project);
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
  }
  // `listTaskPlans` valida o grafo completo antes do filtro: um grafo
  // inválido fora do workspace filtrado continua falhando fechado.
  const allPlans = await listTaskPlans(project.stateDirectory);
  const plans = filterTaskPlans(allPlans, workspaceId !== undefined ? { workspace_id: workspaceId } : {});
  const dag = buildTaskPlanDag(plans);
  if (output === 'json') {
    io.stdout(JSON.stringify(dag, null, 2) + '\n');
    return;
  }
  if (dag.total_tasks === 0) {
    io.stdout(workspaceId !== undefined && allPlans.length > 0
      ? 'Nenhuma tarefa corresponde ao filtro.\nO plano DAG está vazio; nenhuma execução ou dispatch foi iniciado.\n'
      : 'Nenhuma tarefa persistida.\nO plano DAG está vazio; nenhuma execução ou dispatch foi iniciado.\n');
    return;
  }
  const lines = ['Plano DAG (somente leitura; nenhuma execução ou dispatch):'];
  for (let level = 0; level < dag.level_count; level += 1) {
    const ids = dag.levels[level]!;
    lines.push('Nível ' + level + ' (' + ids.length + (ids.length === 1 ? ' tarefa' : ' tarefas') + '):');
    for (const node of dag.nodes.filter((item) => item.level === level)) {
      const objective = node.objective.replace(/\s+/g, ' ').trim();
      lines.push('  - ' + node.task_id + ' [' + node.workspace_id + ' · ' + node.status + ' · ' + node.risk_level + '] ' + objective);
      lines.push('    depende de: ' + (node.dependencies.length > 0 ? node.dependencies.join(', ') : '-'));
      lines.push('    bloqueado por: ' + (node.blocked_by.length > 0 ? node.blocked_by.join(', ') : '-'));
    }
  }
  lines.push('Total: ' + dag.total_tasks + (dag.total_tasks === 1 ? ' tarefa' : ' tarefas') + ' em ' + dag.level_count + (dag.level_count === 1 ? ' nível.' : ' níveis.'));
  io.stdout(lines.join('\n') + '\n');
}
// `plan risk <task-id>` (Frente 64, GUB-004): diagnóstico somente leitura
// dos riscos estruturais de um plano persistido (ver docs/20). Núcleo puro
// em `buildTaskPlanRisk`; aqui somente opções fechadas, leitura validada
// (`listTaskPlans` valida envelopes e grafo antes de qualquer saída) e
// formatação — nenhuma escrita, transição, reserva ou dispatch.
export async function showPlanRisk(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('plan risk aceita somente --config e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan risk aceita somente --output json.');
  }
  const taskId = args.positionals[1]!;
  if (!/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new GubernError('Task ID inválido.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const plans = await listTaskPlans(project.stateDirectory);
  const risk = buildTaskPlanRisk(plans, taskId, new Date());
  if (output === 'json') {
    io.stdout(JSON.stringify(risk, null, 2) + '\n');
    return;
  }
  const lines = [
    'Análise de risco do plano (somente leitura; nenhuma transição, reserva ou dispatch):',
    'Tarefa: ' + risk.task_id,
    'Workspace: ' + risk.workspace_id + ' | Estado: ' + risk.status + ' | Risco: ' + risk.risk_level,
    'Referência: ' + risk.reference_at,
    'Bloqueado por: ' + (risk.blocked_by.length > 0 ? risk.blocked_by.join(', ') : '-'),
    'Achados: ' + risk.counts.total + ' (bloqueantes: ' + risk.counts.blocking + ', avisos: ' + risk.counts.warning + ')',
  ];
  if (risk.findings.length === 0) lines.push('Nenhum achado estrutural.');
  for (const finding of risk.findings) {
    lines.push('  - [' + finding.severity + '] ' + finding.code + ': ' + finding.message);
  }
  lines.push('Achados são diagnóstico local e não autorizam execução; o teto de custo declarado permanece unverified e nenhuma reserva foi feita.');
  io.stdout(lines.join('\n') + '\n');
}
