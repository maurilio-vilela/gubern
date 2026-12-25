import { spawn, type ChildProcess } from 'node:child_process';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  GubernError, assertStateInsideProjectReadOnly, ensureStateInsideProject, jsonOutputOption,
  loadProject, loadWorkspaces, option, parseHistoryFilters, publicErrorMessage, requireText,
  selectHistory, type CliIO, type ParsedArgs, type ProjectConfig,
} from '../cli-shared.js';
import { responsibleAgent } from '../agent-assignment.js';
import { DurableAgentRoster, type AgentProfile } from '../agent-roster.js';
import { AgentMemory } from '../agent-memory.js';
import { CeoConversations } from '../ceo-conversation.js';
import { DelegationAutoDispatcher, type DelegationDispatchExecutionResult } from '../delegation-auto-dispatch.js';
import { enabledAutoDispatchWorkspaces, loadDelegationAutoDispatchConfig, type ConfiguredAutoDispatch } from '../delegation-auto-dispatch-config.js';
import { DelegationProposals, readProposalFile, type ProposalMode } from '../delegation-proposals.js';
import { buildExecutionPrompt, MAX_MEMORY_SECTION_CHARS, type ExecutionMemoryNote } from '../execution-prompt.js';
import { RoutineTicker } from '../routine-ticker.js';
import { buildRuntimeCostReport } from '../runtime-cost-report.js';
import { loadRunnerProfiles } from '../sandbox-runner.js';
import { getSchedulerQueue, getTaskPlan } from '../task-scheduler.js';
import { listManagedWorktrees } from '../worktree-manager.js';
import {
  auditRuntimeSessionReplay, isRuntimeSessionTerminal, listRuntimeSessionRecords,
  readRuntimeSessionRecord, recoverRuntimeSession, validateRuntimeAttemptChains,
  type AgentResult, type DurableRuntimeSessionRecord, type RuntimeAgentTask,
  type RuntimeAdapter, type RuntimeAutoRetryResult, type RuntimeSessionHandle,
} from '../runtime-adapter.js';
import {
  SUPERVISOR_TICK_INTERVAL_MS, readSupervisorStatus, requestSupervisorStop,
  runSupervisorLoop, waitForSupervisorStop,
} from '../runtime-backoff-supervisor.js';

import { ensureTaskWorktree } from './worktree.js';

export interface PreparedRuntimeStart {
  readonly runtimeTask: RuntimeAgentTask;
  readonly profile: Awaited<ReturnType<typeof loadRunnerProfiles>>[number];
  readonly worktreePath: string;
  readonly planRevision: string;
  /** Agente responsável (docs/58 §11), ou null para tarefa comum. */
  readonly agent: AgentProfile | null;
  /** Prompt do montador único para tarefa de agente; ausente em tarefa comum. */
  readonly prompt?: string;
  readonly memoryNotes: number;
  /** Propostas de delegação desta execução: aplicadas na hora ou à espera do dono (docs/58 §13). */
  readonly delegationMode?: ProposalMode;
}

/** Validações somente leitura de plano/DAG/perfil/worktree compartilhadas por `runtime run` e `runtime retry` (docs/38 seção 5.2 passo 1). */
export async function prepareRuntimeStart(
  project: ProjectConfig,
  taskId: string,
  profileId: string,
): Promise<PreparedRuntimeStart> {
  const plan = await getTaskPlan(project.stateDirectory, taskId);
  if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de iniciar um runtime de agente.');
  const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
  if (!scheduled?.eligible) {
    throw new GubernError('Tarefa bloqueada por dependências: ' + (scheduled?.blocked_by.join(', ') ?? 'não elegível') + '.');
  }

  const runtimeTask: RuntimeAgentTask = {
    task_id: plan.task_id,
    workspace_id: plan.workspace_id,
    objective: plan.objective,
    constraints: [...plan.constraints],
    context_refs: [...plan.context_refs],
    acceptance_criteria: [...plan.acceptance_criteria],
    risk_level: plan.risk_level as RuntimeAgentTask['risk_level'],
    budget: {
      max_estimated_cost: plan.budget.max_estimated_cost,
      currency: plan.budget.currency,
      max_runtime_seconds: Math.min(plan.budget.max_runtime_seconds, 3600),
    },
  };

  const profiles = await loadRunnerProfiles(project.stateDirectory);
  const configuredProfile = profiles.find((item) => item.id === profileId);
  if (!configuredProfile) throw new GubernError('Perfil runtime não autorizado: ' + profileId + '. Consulte gubern runner profiles.');
  const timeout = Math.min(configuredProfile.timeout_seconds, runtimeTask.budget.max_runtime_seconds);
  const profile = {
    ...configuredProfile,
    timeout_seconds: timeout,
    cpu_seconds: Math.min(configuredProfile.cpu_seconds, timeout),
  };

  const stateRoot = await realpath(project.stateDirectory);
  const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
    item.task_id === taskId && item.workspace_id === plan.workspace_id);
  if (!managed) throw new GubernError('Worktree gerenciado não encontrado. Execute gubern worktree create ' + taskId + '.');
  const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
  const worktreeInfo = await lstat(expectedPath);
  if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
    throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; runtime bloqueado.');
  }
  const worktreeReal = await realpath(expectedPath);
  const worktreeRelative = relative(stateRoot, worktreeReal);
  if (worktreeReal !== expectedPath || worktreeRelative === '..'
    || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
    throw new GubernError('Worktree resolve para fora do estado local; runtime bloqueado.');
  }

  const planRevision = plan.updated_at ?? (plan.last_transition === undefined ? plan.created_at : undefined);
  if (!planRevision) throw new GubernError('Não foi possível determinar a revisão enfileirada do plano.');
  // Tarefa de agente (docs/58 §11–§12), em toda entrada do runtime (run, retry, auto-retry e supervisor):
  // tetos conferidos de novo contra o plano, protocolo v2 obrigatório e prompt com papel e persona. A
  // memória do agente só entra quando o perfil declara `external_content: none`.
  const agent = await responsibleAgent(project.stateDirectory, plan);
  if (!agent) return { runtimeTask, profile, worktreePath: worktreeReal, planRevision, agent: null, memoryNotes: 0 };
  if (profile.protocol_version !== 2) {
    throw new GubernError('A tarefa é do agente ' + agent.agent_id + ' e exige um perfil de protocolo v2; nada foi iniciado.');
  }
  const readsExternal = profile.external_content !== 'none';
  const delegationMode: ProposalMode = readsExternal ? 'approval' : 'auto';
  const reports = (await DurableAgentRoster.open(project.stateDirectory)).all()
    .filter((a) => a.status === 'active' && a.profile.reports_to === agent.agent_id && a.profile.workspace_id === agent.workspace_id)
    .map((a) => ({ agent_id: a.profile.agent_id, role: a.profile.role, max_risk_level: a.profile.max_risk_level, max_task_cost: a.profile.max_task_cost, currency: a.profile.currency }));
  const delegation = reports.length ? {
    reports, task_risk_level: plan.risk_level, task_max_cost: plan.budget.max_estimated_cost, task_currency: plan.budget.currency,
    task_max_runtime_seconds: plan.budget.max_runtime_seconds, mode: delegationMode,
  } : null;
  const memory = readsExternal ? [] : await agentMemoryForPrompt(project.stateDirectory, agent.agent_id);
  const prompt = buildExecutionPrompt({ task: runtimeTask, mode: 'unattended', agent, reads_external_content: readsExternal, memory, delegation });
  return { runtimeTask, profile, worktreePath: worktreeReal, planRevision, agent, prompt, memoryNotes: memory.length, delegationMode };
}

export interface AfterResultContext {
  readonly stateDirectory: string;
  readonly prepared: PreparedRuntimeStart;
}

/**
 * Depois do resultado de uma execução (todas as entradas do runtime): grava a resposta de conversa do
 * CEO e, em tarefa de agente concluída com sucesso, lê as propostas de delegação do worktree
 * (docs/58 §13). A execução já está persistida; falhas aqui viram aviso sem mudar o desfecho.
 */
export async function afterAgentResult(after: AfterResultContext, result: AgentResult, io?: CliIO): Promise<void> {
  await recordCeoReply(after.stateDirectory, result.task_id, result.status, result.summary, io);
  const { agent, delegationMode, worktreePath } = after.prepared;
  if (!agent || delegationMode === undefined || result.status !== 'succeeded') return;
  try {
    const proposals = await readProposalFile(worktreePath);
    if (proposals === null || !proposals.length) return;
    const plan = await getTaskPlan(after.stateDirectory, result.task_id);
    const outcomes = await (await DelegationProposals.open(after.stateDirectory)).intake({
      parent_task_id: result.task_id, workspace_id: plan.workspace_id, from_agent: agent.agent_id, mode: delegationMode, proposals,
    });
    for (const o of outcomes) {
      io?.stdout('Proposta de delegação ' + o.proposal_id + ' (' + o.request_id + '): '
        + (o.status === 'delegated' ? 'tarefa filha ' + o.child_task_id
          : o.status === 'pending' ? 'aguarda o dono (gubern delegation approve ' + o.proposal_id + ' --as <dono>)'
            : 'recusada (' + (o.reason ?? o.status) + ')') + '\n');
    }
  } catch (error) {
    io?.stderr('Aviso: propostas de delegação não registradas: ' + publicErrorMessage(error) + '\n');
  }
}

/**
 * Tarefa de conversa do CEO (docs/58 §12): o resumo do resultado vira a resposta gravada. A execução já
 * terminou e está persistida; uma falha aqui é avisada sem mudar o desfecho do runtime.
 */
async function recordCeoReply(stateDirectory: string, taskId: string, status: string, summary: string, io?: CliIO): Promise<void> {
  const conversations = await CeoConversations.open(stateDirectory);
  const conversationId = conversations.conversationOf(taskId);
  if (conversationId === null) return;
  try {
    await conversations.recordReply(taskId, status, summary);
    io?.stdout('Resposta gravada na conversa ' + conversationId + '. Veja com gubern ceo thread ' + conversationId + ' --as <dono>.\n');
  } catch (error) {
    io?.stderr('Aviso: a resposta não foi gravada na conversa ' + conversationId + ': ' + publicErrorMessage(error) + '\n');
  }
}

/** Notas que o agente enxerga, das mais recentes, até caber na seção de memória do prompt. */
async function agentMemoryForPrompt(stateDirectory: string, agentId: string): Promise<ExecutionMemoryNote[]> {
  const { notes } = await (await AgentMemory.open(stateDirectory)).read({ type: 'agent', id: agentId });
  const chosen: ExecutionMemoryNote[] = [];
  let size = 0;
  for (const note of [...notes].reverse()) {
    const cost = note.title.length + note.text.length + 64;
    if (size + cost > MAX_MEMORY_SECTION_CHARS - 200) break;
    size += cost;
    chosen.push({ kind: note.kind, title: note.title, text: note.text, department_id: note.partition.department_id });
  }
  return chosen.reverse();
}

async function streamRuntimeEvents(adapter: RuntimeAdapter, handle: RuntimeSessionHandle, io: CliIO, after?: AfterResultContext): Promise<void> {
  for await (const event of adapter.stream(handle)) {
    if (event.type === 'text_delta') io.stdout(event.text);
    else if (event.type === 'tool') io.stderr('[tool] ' + event.name + ' — ' + event.status + '\n');
    else if (event.type === 'result') {
      io.stdout('\nResultado do agente: ' + event.result.status + '\n');
      io.stdout(event.result.summary + '\n');
      if (after !== undefined) await afterAgentResult(after, event.result, io);
      if (event.result.files_changed?.length) {
        io.stdout('Arquivos informados: ' + event.result.files_changed.length + '\n');
      }
      if (event.result.checks.length) {
        io.stdout('Checks reportados: ' + event.result.checks.length
          + ' | aprovados: ' + event.result.checks.filter((item) => item.status === 'passed').length + '\n');
      }
    }
  }
}

/** Executa uma filha de delegação pelo mesmo preparo de `runtime run` (ADR-0048), até o término. */
export async function runDelegationChild(
  project: ProjectConfig,
  adapter: RuntimeAdapter,
  taskId: string,
  profileId: string,
): Promise<DelegationDispatchExecutionResult> {
  const prepared = await prepareRuntimeStart(project, taskId, profileId);
  const handle = await adapter.start({
    state_directory: project.stateDirectory,
    worktree_path: prepared.worktreePath,
    profile: prepared.profile,
    task: prepared.runtimeTask,
    plan_revision: prepared.planRevision,
    ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
  });
  if (!handle.replayed) {
    for await (const event of adapter.stream(handle)) {
      if (event.type === 'result') await afterAgentResult({ stateDirectory: project.stateDirectory, prepared }, event.result);
    }
  }
  const record = await adapter.status(handle);
  await auditRuntimeSessionReplay(project.stateDirectory, record);
  return { status: record.status, session_id: handle.session_id };
}

/**
 * Configuração da Etapa 2 pronta para uso (ADR-0048 §2/§7). Ligar exige workspace habilitado no
 * registro e o controle de cota do dono: sem ele o supervisor recusa, em vez de despachar sem cota.
 */
async function loadUsableAutoDispatch(project: ProjectConfig, io: CliIO): Promise<ConfiguredAutoDispatch> {
  const config = await loadDelegationAutoDispatchConfig(project.stateDirectory);
  const enabled = enabledAutoDispatchWorkspaces(config);
  if (enabled.length === 0) return config;
  const known = new Set((await loadWorkspaces(project)).filter((item) => item.enabled).map((item) => item.id));
  const unknown = enabled.find((id) => !known.has(id));
  if (unknown !== undefined) throw new GubernError('Despacho automático ligado para workspace ausente ou desabilitado no registro: ' + unknown + '.');
  if (!io.ownerQuota) {
    throw new GubernError('O despacho automático de delegações exige o controle de cota do dono; inicie o supervisor com'
      + ' scripts/owner-runtime-task.mjs supervise ou desligue-o em .gubern/delegation-auto-dispatch.yaml.');
  }
  return config;
}

/** Fase de despacho do tick (ADR-0048 Etapa 2). Relê a configuração: desligar vale sem reiniciar. */
async function autoDispatchTick(project: ProjectConfig, adapter: RuntimeAdapter, io: CliIO, stopRequested: () => boolean): Promise<void> {
  const config = await loadUsableAutoDispatch(project, io);
  if (enabledAutoDispatchWorkspaces(config).length === 0) return;
  const { gate, profileId, staleExecutionMs } = io.ownerQuota!;
  // A vaga de uma execução que caiu vence com o supervisor em execução; só na partida, ela ficaria presa.
  if (staleExecutionMs !== undefined) await gate.recoverStale(staleExecutionMs, 'supervisor');
  const dispatcher = await DelegationAutoDispatcher.open(project.stateDirectory, {
    config,
    env: io.env,
    quotaGate: gate,
    quotaProfileId: profileId,
    stopRequested,
    executor: async ({ child_task_id: taskId, plan }) => {
      await ensureTaskWorktree(project, taskId, plan.workspace_id, io);
      return runDelegationChild(project, adapter, taskId, config.workspaces[plan.workspace_id]!.runner_profile);
    },
  });
  const batch = await dispatcher.dispatchTick();
  for (const item of batch.dispatched) {
    io.stdout('Despacho automático: ' + item.child_task_id + ' (' + item.to_agent + ') sessão ' + (item.session_id ?? '-') + ' [' + item.runtime_status + ']\n');
  }
}

/** Intervalo operacional do tick do supervisor (docs/41 §4.3): parâmetro do observador, nunca do contrato de backoff. */
function parseSupervisorIntervalMs(args: ParsedArgs): number {
  const raw = option(args, 'interval-ms');
  if (raw === undefined) return SUPERVISOR_TICK_INTERVAL_MS;
  if (!/^\d+$/.test(raw)) {
    throw new GubernError('A opção --interval-ms precisa de um inteiro em milissegundos.');
  }
  const intervalMs = Number(raw);
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 10 || intervalMs > 3_600_000) {
    throw new GubernError('A opção --interval-ms precisa estar entre 10 e 3600000 milissegundos.');
  }
  return intervalMs;
}

/**
 * Delegação do tick do supervisor ao núcleo existente de `runtime auto-retry`
 * (docs/41 §4.1/§4.3): prepara plano/perfil/worktree como a invocação manual,
 * drena a execução até o término e audita o replay — sem nenhuma decisão nova.
 */
async function delegateSupervisorAutoRetry(
  project: ProjectConfig,
  adapter: RuntimeAdapter,
  previous: DurableRuntimeSessionRecord,
): Promise<RuntimeAutoRetryResult> {
  const prepared = await prepareRuntimeStart(project, previous.task_id, previous.profile_id);
  const result = await adapter.autoRetry(previous.session_id, {
    state_directory: project.stateDirectory,
    worktree_path: prepared.worktreePath,
    profile: prepared.profile,
    task: prepared.runtimeTask,
    plan_revision: prepared.planRevision,
    ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
  });
  if (result.outcome !== 'attempt') return result;
  const handle = result.handle;
  if (handle.replayed) {
    const replayedRecord = await adapter.status(handle);
    if (!isRuntimeSessionTerminal(replayedRecord)) {
      throw new Error('A tentativa automática existente permanece não final; nenhum probe, sessão ou worker foi iniciado por esta delegação.');
    }
    await auditRuntimeSessionReplay(project.stateDirectory, replayedRecord);
    return result;
  }
  for await (const event of adapter.stream(handle)) {
    // Drena até o término; o tick só prossegue depois da criação concluída. Resposta de conversa do CEO é gravada.
    if (event.type === 'result') await afterAgentResult({ stateDirectory: project.stateDirectory, prepared }, event.result);
  }
  const record = await adapter.status(handle);
  await auditRuntimeSessionReplay(project.stateDirectory, record);
  return result;
}

/** Aguarda o anúncio de prontidão do processo supervisor destacado (lock adquirido). */
function waitForSupervisorReady(child: ChildProcess): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout?.off('data', onStdout);
      child.stderr?.off('data', onStderr);
      child.off('error', onError);
      child.off('close', onClose);
    };
    const settleReject = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onStdout = (chunk: Buffer): void => {
      stdout = (stdout + chunk.toString('utf8')).slice(-65_536);
      const match = /SUPERVISOR_READY (\d+)/.exec(stdout);
      if (match && !settled) {
        settled = true;
        cleanup();
        resolve(Number(match[1]));
      }
    };
    const onStderr = (chunk: Buffer): void => {
      stderr = (stderr + chunk.toString('utf8')).slice(-65_536);
    };
    const onError = (error: Error): void => settleReject(error);
    const onClose = (code: number | null): void => settleReject(new GubernError(
      'Processo do supervisor saiu antes de iniciar (code ' + code + ')'
      + (stderr.trim() ? ': ' + stderr.trim().slice(-500) : '') + '.',
    ));
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      settleReject(new GubernError('Supervisor não iniciou dentro de 10s'
        + (stderr.trim() ? ': ' + stderr.trim().slice(-500) : '') + '.'));
    }, 10_000);
    child.stdout?.on('data', onStdout);
    child.stderr?.on('data', onStderr);
    child.on('error', onError);
    child.on('close', onClose);
  });
}

export async function runtimeCommand(
  args: ParsedArgs,
  io: CliIO,
  createAdapter: () => RuntimeAdapter,
): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `runtime list` é somente leitura (fatia local do GUB-017, estendendo os
  // filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. As demais operações mantêm a preparação de
  // estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, [
      'starting', 'running', 'waiting', 'succeeded', 'failed', 'blocked', 'needs_approval',
      'cancelled', 'timed_out', 'output_limit', 'spawn_error', 'protocol_error', 'interrupted',
    ], 'runtime list', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listRuntimeSessionRecords(project.stateDirectory);
    // Frente 78 (GUB-005/GUB-017): cadeia quebrada fecha antes de qualquer
    // projeção filtrada (inclusive --workspace/--task/--status) ser composta.
    validateRuntimeAttemptChains(all);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        sessions: records.map((record) => {
          const usage: Record<string, unknown> = {};
          for (const key of ['input_tokens', 'output_tokens', 'estimated_cost', 'currency', 'runtime_seconds'] as const) {
            if (record[key] !== undefined) usage[key] = record[key];
          }
          return {
            session_id: record.session_id, task_id: record.task_id, workspace_id: record.workspace_id,
            status: record.status, started_at: record.started_at,
            ...(Object.keys(usage).length > 0 ? { worker_reported_usage: usage } : {}),
          };
        }),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhuma Runtime Session corresponde ao filtro.\n'
        : 'Nenhuma Runtime Session registrada.\n');
      return;
    }
    io.stdout('SESSION                              TASK                              WORKSPACE       STATUS          STARTED\n');
    for (const record of records) {
      io.stdout(record.session_id.padEnd(37) + record.task_id.padEnd(34)
        + record.workspace_id.padEnd(16) + record.status.padEnd(16) + record.started_at + '\n');
      const usage = (['input_tokens', 'output_tokens', 'estimated_cost', 'currency', 'runtime_seconds'] as const)
        .filter((key) => record[key] !== undefined)
        .map((key) => key + '=' + record[key]);
      if (usage.length > 0) io.stdout('  Uso reportado pelo worker: ' + usage.join(' | ') + '\n');
    }
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' sessões correspondentes.\n');
    io.stdout('Sessões não finais podem ter sido interrompidas; nenhuma recuperação automática é executada.\n');
    return;
  }

  // `runtime cost` (GUB-017, Frente 60) é somente leitura: valida as opções
  // fechadas e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e compõe o relatório agregado somente do uso reportado pelo
  // worker já persistido nas sessões validadas por
  // `listRuntimeSessionRecords`. Todo valor monetário sai rotulado
  // `unverified`/`worker_reported` (nunca billing oficial), moedas distintas
  // nunca são somadas e sessão sem uso é contada como desconhecida, nunca
  // como custo zero. Sessão inválida falha fechado antes do relatório, sem
  // saída parcial; nenhum evento é gravado e nenhuma tarefa transiciona.
  if (operation === 'cost' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('runtime cost aceita somente --config, --workspace e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('runtime cost aceita somente --output json.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para runtime cost.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const sessions = await listRuntimeSessionRecords(project.stateDirectory);
    // Frente 78 (GUB-005/GUB-017): nenhum custo é agregado de cadeia quebrada.
    validateRuntimeAttemptChains(sessions);
    const report = buildRuntimeCostReport(sessions, {
      ...(workspaceId !== undefined ? { workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify(report, null, 2) + '\n');
      return;
    }
    io.stdout('Relatório de custo reportado pelo worker: ' + report.sessions_in_scope
      + ' sessão(ões) no escopo de ' + report.sessions_checked + ' verificada(s) '
      + '(cost_verification: unverified; fonte: worker_reported; official_billing: false; '
      + 'complete: ' + String(report.complete)
      + '; somente leitura, sem billing oficial).\n');
    for (const workspace of report.workspaces) {
      io.stdout('  workspace=' + workspace.workspace_id
        + ' sessions=' + String(workspace.sessions_total)
        + ' with_usage=' + String(workspace.sessions_with_usage)
        + ' usage_unknown=' + String(workspace.usage_unknown)
        + ' input_tokens=' + String(workspace.input_tokens_total) + ' (reported: ' + String(workspace.input_tokens_reported) + ')'
        + ' output_tokens=' + String(workspace.output_tokens_total) + ' (reported: ' + String(workspace.output_tokens_reported) + ')'
        + ' runtime_seconds=' + String(workspace.runtime_seconds_total) + ' (reported: ' + String(workspace.runtime_seconds_reported) + ')'
        + ' estimated_cost_without_currency=' + String(workspace.estimated_cost_without_currency)
        + ' currency_without_estimated_cost=' + String(workspace.currency_without_estimated_cost) + '\n');
      for (const currency of workspace.costs_by_currency) {
        io.stdout('    ' + currency.currency + ': estimated_cost_total=' + String(currency.estimated_cost_total)
          + ' reported_sessions=' + String(currency.sessions_reported)
          + ' cost_verification=unverified\n');
      }
    }
    if (report.workspaces.length === 0) io.stdout('  Nenhuma Runtime Session no escopo.\n');
    if (!report.complete) {
      io.stdout('  complete=false: há sessão(ões) sem uso reportado completo no escopo; '
        + 'ausente nunca é tratado como zero.\n');
    }
    return;
  }

  // `runtime status` é somente leitura (fatia local do GUB-017): valida
  // aridade, opção e Session ID antes de ler, usa a assertiva somente
  // leitura sem criar estado e falha fechado (sem artefato) quando
  // estado/sessão não existem. `run`/`recover`/`retry`/`auto-retry`/
  // `supervisor` mantêm a preparação de estado existente abaixo.
  if (operation === 'status') {
    if (args.positionals.length !== 2) {
      throw new GubernError('Uso inválido. Execute gubern runtime run <task-id> --profile <id>, status <session-id>, recover <session-id> --confirm-process-stopped yes, retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes, auto-retry <session-id> --profile <id> ou supervisor start|stop|status.');
    }
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('runtime status aceita somente --config.');
    }
    const sessionId = args.positionals[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      throw new GubernError('Session ID inválido.');
    }
    await assertStateInsideProjectReadOnly(project);
    // Frente 78 (GUB-005/GUB-017): mesma correção de borda da Frente 77 no
    // `plan show` — a listagem inteira (registros + cadeias de tentativas) é
    // validada antes de emitir a sessão endereçada, fechando sessão corrompida
    // de outro workspace ou cadeia quebrada em vez de emitir saída parcial.
    // A saída saudável é byte-idêntica à leitura do arquivo endereçado.
    const sessions = await listRuntimeSessionRecords(project.stateDirectory);
    validateRuntimeAttemptChains(sessions);
    const record = sessions.find((item) => item.session_id === sessionId);
    if (!record) {
      throw new GubernError('Runtime Session não encontrada: ' + sessionId + '.');
    }
    io.stdout(JSON.stringify(record, null, 2) + '\n');
    return;
  }

  // `runtime supervisor status` é somente leitura (GUB-017, Frente 75):
  // não prepara estado. As demais operações escritoras preparam o estado
  // somente depois de validar opções/confirmações (Frente 92), para que um
  // vetor inválido não crie `.gubern/` em projeto fresco.
  if (operation === 'supervisor' && args.positionals.length === 2 && args.positionals[1] === 'status') {
    await assertStateInsideProjectReadOnly(project);
  }

  if (operation === 'recover' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'confirm-process-stopped'].includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime recover.');
      }
    }
    // Frente 95 (GUB-017): confirmação e sessão validadas antes de
    // preparar o estado; `recoverRuntimeSession` revalida ambos ao gravar.
    const confirmation = option(args, 'confirm-process-stopped');
    if (confirmation !== 'yes') {
      throw new GubernError('Recuperação exige --confirm-process-stopped yes após confirmar que o processo anterior terminou.');
    }
    const sessionId = args.positionals[1]!;
    await readRuntimeSessionRecordOrMissing(project.stateDirectory, sessionId);
    await ensureStateInsideProject(project);
    const record = await recoverRuntimeSession(
      project.stateDirectory,
      sessionId,
      confirmation,
    );
    io.stdout('Runtime Session recuperada: ' + record.session_id + ' | estado: interrupted\n');
    io.stdout('Recovered at: ' + record.recovered_at + '\n');
    io.stdout('Nenhum worker foi iniciado, morto ou reconectado; a tarefa e os locks de execução não foram alterados.\n');
    return;
  }

  if (operation === 'retry' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile', 'confirm-process-stopped', 'confirm-unknown-effects'].includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime retry.');
      }
    }
    const confirmProcessStopped = option(args, 'confirm-process-stopped');
    if (confirmProcessStopped !== 'yes') {
      throw new GubernError('Retry exige --confirm-process-stopped yes após confirmar que o processo anterior terminou.');
    }
    const confirmUnknownEffects = option(args, 'confirm-unknown-effects');
    if (confirmUnknownEffects !== 'yes') {
      throw new GubernError('Retry exige --confirm-unknown-effects yes para aceitar a repetição de efeitos anteriores desconhecidos.');
    }
    const previousSessionId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    // Frente 95 (GUB-017): sessão e preparo validados antes do estado.
    const previous = await readRuntimeSessionRecordOrMissing(project.stateDirectory, previousSessionId);
    const prepared = await prepareRuntimeStart(project, previous.task_id, profileId);
    await ensureStateInsideProject(project);
    const adapter = createAdapter();
    const handle = await adapter.retry(previousSessionId, {
      state_directory: project.stateDirectory,
      worktree_path: prepared.worktreePath,
      profile: prepared.profile,
      task: prepared.runtimeTask,
      plan_revision: prepared.planRevision,
      ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
      confirm_process_stopped: confirmProcessStopped,
      confirm_unknown_effects: confirmUnknownEffects,
    });
    io.stdout((handle.replayed ? 'Replay de Runtime Session: ' : 'Nova tentativa de Runtime Session: ')
      + handle.session_id + ' | sessão anterior: ' + previousSessionId + '\n');
    const retryRecord = await adapter.status(handle);
    io.stdout('Protocolo: gubern.runtime.v' + (retryRecord.schema_version === 4 ? 2 : 1) + ' | perfil: ' + prepared.profile.id + '\n');

    const replayedRecord = handle.replayed ? await adapter.status(handle) : undefined;
    if (replayedRecord && !isRuntimeSessionTerminal(replayedRecord)) {
      io.stdout('A tentativa existente permanece não final; nenhum probe, sessão ou worker foi iniciado.\n');
      io.stdout('Após confirmar que o processo terminou, use gubern runtime recover ' + handle.session_id
        + ' --confirm-process-stopped yes.\n');
      throw new GubernError('Runtime Session não final requer reconciliação explícita.');
    }

    await streamRuntimeEvents(adapter, handle, io, { stateDirectory: project.stateDirectory, prepared });

    const record = await adapter.status(handle);
    await auditRuntimeSessionReplay(project.stateDirectory, record);
    io.stdout('\nSessão: ' + record.status + ' | duração: ' + (record.duration_ms ?? 0) + ' ms\n');
    io.stdout('Registro: .gubern/runtime-sessions/' + handle.session_id + '.json\n');
    io.stdout('A tarefa permanece queued; resultado do agente não substitui gates nem revisão independente.\n');
    if (record.status === 'interrupted') {
      io.stdout('A incerteza foi preservada; nenhum novo dispatch foi iniciado por esta chamada.\n');
      io.stdout('Após confirmar que o processo terminou e aceitar efeitos desconhecidos, use gubern runtime retry '
        + record.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes.\n');
      throw new GubernError('Runtime Session interrupted; recupere a tentativa mais recente antes de um novo retry explícito.');
    }
    if (!isRuntimeSessionTerminal(record)) {
      throw new GubernError('Persistência do terminal não confirmada; recupere a sessão explicitamente após inspecionar o processo.');
    }
    if (record.status !== 'succeeded') {
      throw new GubernError('Runtime terminou com estado ' + record.status + '.');
    }
    return;
  }

  if (operation === 'auto-retry' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile'].includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime auto-retry; confirmações manuais não se aplicam ao retry automático.');
      }
    }
    const previousSessionId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    // Frente 95 (GUB-017): sessão e preparo validados antes do estado.
    const previous = await readRuntimeSessionRecordOrMissing(project.stateDirectory, previousSessionId);
    const prepared = await prepareRuntimeStart(project, previous.task_id, profileId);
    await ensureStateInsideProject(project);
    const adapter = createAdapter();
    const result = await adapter.autoRetry(previousSessionId, {
      state_directory: project.stateDirectory,
      worktree_path: prepared.worktreePath,
      profile: prepared.profile,
      task: prepared.runtimeTask,
      plan_revision: prepared.planRevision,
      ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
    });
    if (result.outcome === 'not-due') {
      io.stdout('Retry automático ainda não devido para a sessão ' + result.previous.session_id
        + ': tentativa automática ' + result.automatic_attempt_number + '/' + result.max_automatic_attempts
        + ' a partir de ' + result.due_at + ' (atraso de ' + result.delay_seconds + 's após a recuperação).\n');
      io.stdout('Nenhuma sessão, evento, probe ou worker foi iniciado.\n');
      return;
    }
    if (result.outcome === 'exhausted') {
      io.stdout('Orçamento de retry automático esgotado para a sessão ' + result.previous.session_id
        + ': ' + result.automatic_attempts + '/' + result.max_automatic_attempts + ' tentativas automáticas já criadas.\n');
      throw new GubernError('Use gubern runtime retry ' + result.previous.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes para decidir manualmente.');
    }
    const handle = result.handle;
    io.stdout((handle.replayed ? 'Replay de tentativa automática de Runtime Session: ' : 'Nova tentativa automática de Runtime Session: ')
      + handle.session_id + ' | sessão anterior: ' + previousSessionId + '\n');
    const autoRecord = await adapter.status(handle);
    io.stdout('Protocolo: gubern.runtime.v' + (autoRecord.schema_version === 4 ? 2 : 1) + ' | perfil: ' + prepared.profile.id + '\n');

    const replayedRecord = handle.replayed ? await adapter.status(handle) : undefined;
    if (replayedRecord && !isRuntimeSessionTerminal(replayedRecord)) {
      io.stdout('A tentativa automática existente permanece não final; nenhum probe, sessão ou worker foi iniciado.\n');
      io.stdout('Após confirmar que o processo terminou, use gubern runtime recover ' + handle.session_id
        + ' --confirm-process-stopped yes.\n');
      throw new GubernError('Runtime Session não final requer reconciliação explícita.');
    }

    await streamRuntimeEvents(adapter, handle, io, { stateDirectory: project.stateDirectory, prepared });

    const record = await adapter.status(handle);
    await auditRuntimeSessionReplay(project.stateDirectory, record);
    io.stdout('\nSessão: ' + record.status + ' | duração: ' + (record.duration_ms ?? 0) + ' ms\n');
    io.stdout('Registro: .gubern/runtime-sessions/' + handle.session_id + '.json\n');
    io.stdout('A tarefa permanece queued; resultado do agente não substitui gates nem revisão independente.\n');
    if (record.status === 'interrupted') {
      io.stdout('A incerteza foi preservada; nenhum novo dispatch foi iniciado por esta chamada.\n');
      io.stdout('Após confirmar que o processo terminou, recupere a tentativa mais recente e invoque novamente '
        + 'gubern runtime auto-retry ou gubern runtime retry ' + record.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes.\n');
      throw new GubernError('Runtime Session interrupted; recupere a tentativa mais recente antes de um novo retry.');
    }
    if (!isRuntimeSessionTerminal(record)) {
      throw new GubernError('Persistência do terminal não confirmada; recupere a sessão explicitamente após inspecionar o processo.');
    }
    if (record.status !== 'succeeded') {
      throw new GubernError('Runtime terminou com estado ' + record.status + '.');
    }
    return;
  }

  if (operation === 'run' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile'].includes(key)) throw new GubernError('A opção --' + key + ' não é permitida em runtime run.');
    }
    const taskId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    // Frente 95 (GUB-017): preparo somente leitura antes do estado.
    const prepared = await prepareRuntimeStart(project, taskId, profileId);
    await ensureStateInsideProject(project);
    if (prepared.agent) {
      io.stdout('Agente responsável: ' + prepared.agent.agent_id + ' (' + prepared.agent.role + ')'
        + (prepared.memoryNotes > 0 ? ' | ' + prepared.memoryNotes + ' nota(s) de memória no prompt' : '') + '\n');
    }
    const adapter = createAdapter();
    const handle = await adapter.start({
      state_directory: project.stateDirectory,
      worktree_path: prepared.worktreePath,
      profile: prepared.profile,
      task: prepared.runtimeTask,
      plan_revision: prepared.planRevision,
      ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
    });
    io.stdout((handle.replayed ? 'Replay de Runtime Session: ' : 'Runtime Session: ') + handle.session_id + ' | tarefa: ' + taskId + '\n');
    const runRecord = await adapter.status(handle);
    io.stdout('Protocolo: gubern.runtime.v' + (runRecord.schema_version === 4 ? 2 : 1) + ' | perfil: ' + prepared.profile.id + '\n');

    const replayedRecord = handle.replayed ? await adapter.status(handle) : undefined;
    if (replayedRecord && !isRuntimeSessionTerminal(replayedRecord)) {
      io.stdout('A sessão existente permanece não final; nenhum probe, sessão ou worker foi iniciado.\n');
      io.stdout('Após confirmar que o processo terminou, use gubern runtime recover ' + handle.session_id
        + ' --confirm-process-stopped yes.\n');
      throw new GubernError('Runtime Session não final requer reconciliação explícita.');
    }

    await streamRuntimeEvents(adapter, handle, io, { stateDirectory: project.stateDirectory, prepared });

    const record = await adapter.status(handle);
    await auditRuntimeSessionReplay(project.stateDirectory, record);
    io.stdout('\nSessão: ' + record.status + ' | duração: ' + (record.duration_ms ?? 0) + ' ms\n');
    io.stdout('Registro: .gubern/runtime-sessions/' + handle.session_id + '.json\n');
    io.stdout('A tarefa permanece queued; resultado do agente não substitui gates nem revisão independente.\n');
    if (record.status === 'interrupted') {
      io.stdout('A incerteza foi preservada; nenhum novo dispatch foi iniciado por runtime run.\n');
      io.stdout('Após confirmar que o processo terminou e aceitar efeitos desconhecidos, use gubern runtime retry '
        + record.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes.\n');
      throw new GubernError('Runtime Session interrupted; retry exige o comando explícito runtime retry.');
    }
    if (!isRuntimeSessionTerminal(record)) {
      throw new GubernError('Persistência do terminal não confirmada; recupere a sessão explicitamente após inspecionar o processo.');
    }
    if (record.status !== 'succeeded') {
      throw new GubernError('Runtime terminou com estado ' + record.status + '.');
    }

    return;
  }

  if (operation === 'supervisor' && args.positionals.length === 2) {
    const subOperation = args.positionals[1]!;
    if (!['start', 'stop', 'status', 'run'].includes(subOperation)) {
      throw new GubernError('Uso inválido. Execute gubern runtime supervisor start, stop ou status.');
    }
    const allowedOptions = subOperation === 'status'
      ? ['config', 'output']
      : subOperation === 'stop'
        ? ['config']
        : ['config', 'interval-ms'];
    for (const key of args.options.keys()) {
      if (!allowedOptions.includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime supervisor ' + subOperation + '.');
      }
    }

    if (subOperation === 'status') {
      jsonOutputOption(args, 'runtime supervisor status');
      const status = await readSupervisorStatus(project.stateDirectory);
      if (option(args, 'output') === 'json') {
        io.stdout(JSON.stringify({ ...status, read_only: true }, null, 2) + '\n');
        return;
      }
      const outcomes = status.outcomes;
      const summary = 'criadas ' + outcomes.created + ', replay ' + outcomes.replay
        + ', não-devidas ' + outcomes['not-due'] + ', esgotadas ' + outcomes.exhausted
        + ', falhas fechadas ' + outcomes['failed-closed'];
      if (!status.running) {
        io.stdout('Supervisor: não em execução\n');
        if (status.tick_count > 0 || status.last_tick_at !== null) {
          io.stdout('Último tick: ' + (status.last_tick_at ?? '—') + ' | ticks: ' + status.tick_count + ' | desfechos: ' + summary + '\n');
        }
        return;
      }
      io.stdout('Supervisor: em execução | pid ' + status.pid + '\n');
      io.stdout('Iniciado em: ' + (status.started_at ?? '—') + '\n');
      io.stdout('Último tick: ' + (status.last_tick_at ?? 'ainda sem tick concluído') + ' | ticks: ' + status.tick_count + '\n');
      io.stdout('Desfechos: ' + summary + '\n');
      io.stdout('O status fala somente do processo supervisor; nenhuma informação sobre workers ou efeitos é prometida.\n');
      return;
    }

    if (subOperation === 'stop') {
      // Frente 95 (GUB-017): sem estado não há supervisor — mesmo
      // diagnóstico de `requestSupervisorStop`, sem criar `.gubern/`.
      // Com estado, a preparação é no-op e os diagnósticos originais
      // (pid morto, lock inválido) permanecem em `requestSupervisorStop`.
      try {
        await realpath(project.stateDirectory);
      } catch {
        throw new GubernError('Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).');
      }
      await ensureStateInsideProject(project);
      let pid: number;
      try {
        pid = await requestSupervisorStop(project.stateDirectory);
      } catch (error) {
        throw new GubernError(error instanceof Error ? error.message : String(error));
      }
      if (!await waitForSupervisorStop(project.stateDirectory, 10_000)) {
        throw new GubernError('Supervisor (pid ' + pid + ') não parou dentro de 10s; consulte gubern runtime supervisor status. Nenhum worker foi sinalizado.');
      }
      io.stdout('Supervisor parado: pid ' + pid + '\n');
      io.stdout('A parada foi graciosa e observada pelo próprio supervisor; nenhum worker foi sinalizado.\n');
      return;
    }

    const intervalMs = parseSupervisorIntervalMs(args);
    await ensureStateInsideProject(project);
    await loadUsableAutoDispatch(project, io);

    if (subOperation === 'start') {
      const existing = await readSupervisorStatus(project.stateDirectory);
      if (existing.running) {
        throw new GubernError('Já existe um supervisor em execução para este estado (pid ' + existing.pid
          + '); segunda instância falhou fechado. Consulte runtime supervisor status.');
      }
      const entryPoint = process.argv[1] ? resolve(process.argv[1]) : '';
      if (!entryPoint || entryPoint.includes('\u0000')) {
        throw new GubernError('Não foi possível localizar o executável do GUBERN para iniciar o supervisor.');
      }
      const childArgs = ['runtime', 'supervisor', 'run'];
      const configValue = option(args, 'config');
      if (configValue !== undefined) childArgs.push('--config', configValue);
      childArgs.push('--interval-ms', String(intervalMs));
      const child = spawn(process.execPath, [entryPoint, ...childArgs], {
        cwd: io.cwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
      const pid = await waitForSupervisorReady(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      io.stdout('Supervisor iniciado: pid ' + pid + ' | intervalo ' + intervalMs + ' ms\n');
      io.stdout('Use gubern runtime supervisor status para consultar e runtime supervisor stop para parar graciosamente.\n');
      return;
    }

    // `run` é o processo destacado iniciado por `start`: foreground até a parada graciosa.
    const adapter = createAdapter();
    // Rotinas governadas (docs/57 §12): um tick do motor depois de cada tick de backoff, no mesmo
    // processo único. Só cria tarefas queued; falhas ficam contadas no status das rotinas.
    const routineTicker = new RoutineTicker({ stateDirectory: project.stateDirectory });
    await runSupervisorLoop({
      stateDirectory: project.stateDirectory,
      intervalMs,
      delegate: (previous) => delegateSupervisorAutoRetry(project, adapter, previous),
      delegationAutoDispatch: (stopRequested) => autoDispatchTick(project, adapter, io, stopRequested),
      onReady: (pid) => { io.stdout('SUPERVISOR_READY ' + pid + '\n'); },
      onTick: async () => { await routineTicker.tick(); },
    });
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern runtime run <task-id> --profile <id>, status <session-id>, recover <session-id> --confirm-process-stopped yes, retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes, auto-retry <session-id> --profile <id> ou supervisor start|stop|status.');
}

async function readRuntimeSessionRecordOrMissing(
  stateDirectory: string,
  sessionId: string,
): Promise<Awaited<ReturnType<typeof readRuntimeSessionRecord>>> {
  try {
    return await readRuntimeSessionRecord(stateDirectory, sessionId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new GubernError('Runtime Session não encontrada: ' + sessionId + '.');
    }
    throw error;
  }
}
