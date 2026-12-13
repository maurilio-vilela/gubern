import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { syncDirectory } from './durable-fs.js';

export type TaskStatus = 'draft' | 'ready' | 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface TaskLastTransition {
  readonly from: TaskStatus;
  readonly to: TaskStatus;
  readonly at: string;
}

export interface TaskPlan extends Record<string, unknown> {
  task_id: string;
  workspace_id: string;
  status: TaskStatus;
  dependencies: string[];
  updated_at?: string;
  last_transition?: TaskLastTransition;
}

export interface ScheduledTask {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly status: 'queued';
  readonly created_at: string;
  readonly blocked_by: readonly string[];
  readonly eligible: boolean;
}

const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const STATUSES = new Set<TaskStatus>(['draft', 'ready', 'queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled']);
const MAX_PLAN_BYTES = 1024 * 1024;
const ALLOWED_TRANSITIONS = new Set<string>(['draft>ready', 'ready>queued', 'draft>cancelled', 'ready>cancelled', 'queued>cancelled']);

function isAllowedTransition(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_TRANSITIONS.has(from + '>' + to);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function validateTaskId(taskId: string): void {
  if (!TASK_ID_PATTERN.test(taskId)) throw new Error('Task ID inválido.');
}

async function getPlansDirectory(stateDirectory: string, create = false): Promise<string> {
  const directory = join(stateDirectory, 'plans');
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  let info;
  try { info = await lstat(directory); }
  catch (error) {
    if (isMissing(error) && !create) return directory;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de planos inválido ou com permissões amplas.');
  }
  return directory;
}

function validatePlan(value: unknown, expectedId?: string): TaskPlan {
  if (!isRecord(value)
    || typeof value.task_id !== 'string'
    || !TASK_ID_PATTERN.test(value.task_id)
    || (expectedId !== undefined && value.task_id !== expectedId)
    || typeof value.workspace_id !== 'string'
    || !WORKSPACE_ID_PATTERN.test(value.workspace_id)
    || typeof value.status !== 'string'
    || !STATUSES.has(value.status as TaskStatus)
    || !Array.isArray(value.dependencies)
    || value.dependencies.some((dependency) => typeof dependency !== 'string' || !TASK_ID_PATTERN.test(dependency))
    || new Set(value.dependencies).size !== value.dependencies.length
    || value.dependencies.includes(value.task_id)) {
    throw new Error('Plano inválido: identidade, estado ou dependências inconsistentes.');
  }
  if (value.created_at !== undefined && (typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at)))) {
    throw new Error('Plano inválido: created_at não é um timestamp válido.');
  }
  if (value.last_transition !== undefined) validateLastTransition(value);
  return value as unknown as TaskPlan;
}

function validateLastTransition(plan: Record<string, unknown>): void {
  const meta = plan.last_transition;
  const keys = isRecord(meta) ? Object.keys(meta).sort() : [];
  if (keys.length !== 3 || keys[0] !== 'at' || keys[1] !== 'from' || keys[2] !== 'to'
    || !isRecord(meta)
    || typeof meta.from !== 'string' || !STATUSES.has(meta.from as TaskStatus)
    || typeof meta.to !== 'string' || !STATUSES.has(meta.to as TaskStatus)
    || typeof meta.at !== 'string' || !Number.isFinite(Date.parse(meta.at))
    || meta.to !== plan.status
    || typeof plan.updated_at !== 'string' || meta.at !== plan.updated_at
    || !isAllowedTransition(meta.from as TaskStatus, meta.to as TaskStatus)) {
    throw new Error('Plano inválido: metadado de transição inconsistente.');
  }
}

async function readPlanFile(directory: string, taskId: string): Promise<TaskPlan> {
  validateTaskId(taskId);
  const path = join(directory, taskId + '.json');
  let info;
  try { info = await lstat(path); }
  catch (error) {
    if (isMissing(error)) throw new Error('Plano não encontrado: ' + taskId + '.');
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_PLAN_BYTES || (info.mode & 0o077) !== 0) {
    throw new Error('Arquivo do plano inválido ou com permissões amplas.');
  }
  let content: string;
  try { content = await readFile(path, 'utf8'); }
  catch { throw new Error('Não foi possível ler o plano selecionado.'); }
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { throw new Error('Plano contém JSON inválido.'); }
  return validatePlan(parsed, taskId);
}

function validateDependencyGraph(plans: readonly TaskPlan[]): void {
  const byId = new Map(plans.map((plan) => [plan.task_id, plan]));
  for (const plan of plans) {
    for (const dependencyId of plan.dependencies) {
      const dependency = byId.get(dependencyId);
      if (!dependency) throw new Error('Dependência não encontrada: ' + dependencyId + ' (tarefa ' + plan.task_id + ').');
      if (dependency.workspace_id !== plan.workspace_id) {
        throw new Error('Dependências entre workspaces diferentes ainda não são permitidas.');
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (taskId: string): void => {
    if (visiting.has(taskId)) throw new Error('Ciclo detectado no DAG de tarefas: ' + taskId + '.');
    if (visited.has(taskId)) return;
    visiting.add(taskId);
    const plan = byId.get(taskId);
    for (const dependency of plan?.dependencies ?? []) visit(dependency);
    visiting.delete(taskId);
    visited.add(taskId);
  };
  for (const plan of plans) visit(plan.task_id);
}

export async function listTaskPlans(stateDirectory: string): Promise<readonly TaskPlan[]> {
  const directory = await getPlansDirectory(stateDirectory);
  let names: string[];
  try { names = await readdir(directory); }
  catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const plans: TaskPlan[] = [];
  for (const name of names.filter((entry) => entry.startsWith('task_') && entry.endsWith('.json')).sort()) {
    const taskId = name.slice(0, -'.json'.length);
    plans.push(await readPlanFile(directory, taskId));
  }
  validateDependencyGraph(plans);
  return plans.sort((left, right) => {
    const leftTime = typeof left.created_at === 'string' ? left.created_at : '';
    const rightTime = typeof right.created_at === 'string' ? right.created_at : '';
    return leftTime.localeCompare(rightTime) || left.task_id.localeCompare(right.task_id);
  });
}

export async function getTaskPlan(stateDirectory: string, taskId: string): Promise<TaskPlan> {
  const directory = await getPlansDirectory(stateDirectory);
  return readPlanFile(directory, taskId);
}

export async function validateNewDependencies(
  stateDirectory: string,
  workspaceId: string,
  dependencies: readonly string[],
): Promise<void> {
  if (!WORKSPACE_ID_PATTERN.test(workspaceId)) throw new Error('Workspace inválido para dependências.');
  if (new Set(dependencies).size !== dependencies.length) throw new Error('Dependências duplicadas não são permitidas.');
  if (dependencies.length > 100) throw new Error('Uma tarefa pode ter no máximo 100 dependências.');
  const plans = await listTaskPlans(stateDirectory);
  const byId = new Map(plans.map((plan) => [plan.task_id, plan]));
  for (const dependencyId of dependencies) {
    validateTaskId(dependencyId);
    const dependency = byId.get(dependencyId);
    if (!dependency) throw new Error('Dependência não encontrada: ' + dependencyId + '.');
    if (dependency.workspace_id !== workspaceId) {
      throw new Error('Dependências entre workspaces diferentes ainda não são permitidas.');
    }
    if (dependency.status === 'cancelled') throw new Error('Uma tarefa cancelada não pode ser dependência.');
  }
}

async function savePlanAtomically(directory: string, plan: TaskPlan): Promise<void> {
  const target = join(directory, plan.task_id + '.json');
  const temporary = join(directory, '.' + plan.task_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(plan, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export type TransitionReplay = 'none' | 'idempotent' | 'legacy';

export interface TransitionResult {
  readonly previous: TaskPlan;
  readonly current: TaskPlan;
  readonly replay: TransitionReplay;
  readonly replay_from: TaskStatus;
}

export async function transitionTask(
  stateDirectory: string,
  taskId: string,
  nextStatus: 'ready' | 'queued' | 'cancelled',
): Promise<TransitionResult> {
  validateTaskId(taskId);
  const directory = await getPlansDirectory(stateDirectory);
  const lockPath = join(directory, '.' + taskId + '.lock');
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  try {
    lock = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('Esta tarefa está sendo atualizada por outro processo; tente novamente.');
    }
    throw error;
  }

  try {
    const previous = await readPlanFile(directory, taskId);
    if (previous.status === nextStatus) {
      const meta = previous.last_transition;
      return meta
        ? { previous, current: previous, replay: 'idempotent', replay_from: meta.from }
        : { previous, current: previous, replay: 'legacy', replay_from: nextStatus };
    }
    if (!isAllowedTransition(previous.status, nextStatus)) {
      throw new Error('Transição não permitida: ' + previous.status + ' → ' + nextStatus + '.');
    }

    if (nextStatus === 'ready') {
      if (typeof previous.objective !== 'string' || !previous.objective.trim()
        || !Array.isArray(previous.acceptance_criteria) || previous.acceptance_criteria.length === 0
        || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(String(previous.risk_level))) {
        throw new Error('Plano incompleto: objetivo, risco e critérios de aceite são obrigatórios para revisão.');
      }
      const plans = await listTaskPlans(stateDirectory);
      validateDependencyGraph(plans);
    }

    const updatedAt = new Date().toISOString();
    const current = {
      ...previous,
      status: nextStatus,
      updated_at: updatedAt,
      last_transition: { from: previous.status, to: nextStatus, at: updatedAt },
    } as TaskPlan;
    await savePlanAtomically(directory, current);
    return { previous, current, replay: 'none', replay_from: previous.status };
  } finally {
    if (lock) await lock.close().catch(() => undefined);
    await rm(lockPath, { force: true }).catch(() => undefined);
  }
}

export async function getSchedulerQueue(stateDirectory: string): Promise<readonly ScheduledTask[]> {
  const plans = await listTaskPlans(stateDirectory);
  const byId = new Map(plans.map((plan) => [plan.task_id, plan]));
  return plans.filter((plan) => plan.status === 'queued').map((plan) => {
    const blockedBy = plan.dependencies.filter((dependencyId) => byId.get(dependencyId)?.status !== 'completed');
    return {
      task_id: plan.task_id,
      workspace_id: plan.workspace_id,
      status: 'queued' as const,
      created_at: typeof plan.created_at === 'string' ? plan.created_at : '',
      blocked_by: blockedBy,
      eligible: blockedBy.length === 0,
    };
  });
}
