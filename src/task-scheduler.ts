import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { syncDirectory } from './durable-fs.js';

export type TaskStatus = 'draft' | 'ready' | 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

export interface TaskLastTransition {
  readonly from: TaskStatus;
  readonly to: TaskStatus;
  readonly at: string;
}

export interface TaskPlanBudget {
  max_estimated_cost: number;
  currency: string;
  max_runtime_seconds: number;
  max_model_calls?: number;
}

export interface TaskPlan extends Record<string, unknown> {
  task_id: string;
  workspace_id: string;
  status: TaskStatus;
  dependencies: string[];
  objective: string;
  context_refs: string[];
  constraints: string[];
  acceptance_criteria: string[];
  risk_level: string;
  budget: TaskPlanBudget;
  created_at: string;
  updated_at?: string;
  last_transition?: TaskLastTransition;
  requested_by?: string;
  runtime_profile?: string;
  deadline?: string | null;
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
export const TASK_ENVELOPE_STATUSES: readonly TaskStatus[] = ['draft', 'ready', 'queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled'];
export const TASK_ENVELOPE_RISK_LEVELS = ['L0', 'L1', 'L2', 'L3', 'L4'] as const;
export const TASK_ENVELOPE_REQUIRED_KEYS = [
  'task_id', 'workspace_id', 'objective', 'context_refs', 'constraints', 'risk_level', 'acceptance_criteria', 'budget', 'status', 'created_at', 'dependencies',
] as const;
export const TASK_ENVELOPE_ALLOWED_KEYS = [
  ...TASK_ENVELOPE_REQUIRED_KEYS, 'runtime_profile', 'deadline', 'updated_at', 'last_transition', 'requested_by',
] as const;
const STATUSES = new Set<TaskStatus>(TASK_ENVELOPE_STATUSES);
const RISK_LEVELS = new Set<string>(TASK_ENVELOPE_RISK_LEVELS);
const ALLOWED_ENVELOPE_KEYS = new Set<string>(TASK_ENVELOPE_ALLOWED_KEYS);
const ALLOWED_BUDGET_KEYS = new Set(['max_estimated_cost', 'currency', 'max_runtime_seconds', 'max_model_calls']);
const MAX_DEPENDENCIES = 100;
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

// Erros crus do SO (com código, ex.: ENOTDIR/EACCES com caminho absoluto) viram
// erro estável PT sem caminho; erros estáveis deste módulo passam intactos.
function wrapOsError(error: unknown, message: string): never {
  if (error instanceof Error && typeof (error as NodeJS.ErrnoException).code === 'string') {
    throw new Error(message);
  }
  throw error;
}

function listHasHole(value: readonly unknown[]): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) return true;
  }
  return false;
}

function validateTaskId(taskId: string): void {
  if (typeof taskId !== 'string' || !TASK_ID_PATTERN.test(taskId)) throw new Error('Task ID inválido.');
}

async function getPlansDirectory(stateDirectory: string, create = false): Promise<string> {
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) {
    throw new Error('Diretório de estado inválido.');
  }
  const directory = join(stateDirectory, 'plans');
  if (create) {
    try { await mkdir(directory, { recursive: true, mode: 0o700 }); }
    catch (error) { wrapOsError(error, 'Não foi possível preparar o diretório de planos.'); }
  }
  let info;
  try { info = await lstat(directory); }
  catch (error) {
    if (isMissing(error) && !create) return directory;
    wrapOsError(error, 'Não foi possível acessar o diretório de planos.');
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de planos inválido ou com permissões amplas.');
  }
  return directory;
}

function validateBudget(budget: unknown): void {
  if (!isRecord(budget)) throw new Error('Plano inválido: budget deve ser um objeto.');
  for (const key of Object.keys(budget)) {
    if (!ALLOWED_BUDGET_KEYS.has(key)) throw new Error('Plano inválido: campo de orçamento desconhecido ' + JSON.stringify(key) + '.');
  }
  for (const key of ['max_estimated_cost', 'currency', 'max_runtime_seconds']) {
    if (budget[key] === undefined) throw new Error('Plano inválido: budget exige max_estimated_cost, currency e max_runtime_seconds.');
  }
  if (typeof budget.max_estimated_cost !== 'number' || !Number.isFinite(budget.max_estimated_cost) || budget.max_estimated_cost < 0) {
    throw new Error('Plano inválido: budget.max_estimated_cost deve ser um número finito não negativo.');
  }
  if (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency)) {
    throw new Error('Plano inválido: budget.currency deve conter exatamente três letras maiúsculas.');
  }
  if (typeof budget.max_runtime_seconds !== 'number' || !Number.isInteger(budget.max_runtime_seconds) || budget.max_runtime_seconds < 1) {
    throw new Error('Plano inválido: budget.max_runtime_seconds deve ser um inteiro positivo.');
  }
  if (budget.max_model_calls !== undefined
    && (typeof budget.max_model_calls !== 'number' || !Number.isInteger(budget.max_model_calls) || budget.max_model_calls < 1)) {
    throw new Error('Plano inválido: budget.max_model_calls deve ser um inteiro positivo.');
  }
}

// Valida o envelope completo do plano contra o mesmo contrato descrito por
// contracts/task-envelope.schema.json (GUB-003): campos obrigatórios, campos
// desconhecidos, objetivo e critérios não vazios, risco, tipos de listas,
// identidade e dependências (únicas, máx. 100, sem autorreferência), orçamento
// finito com limites e moeda, timestamps e o metadado estrito de ADR-0025.
// Toda leitura de plano passa por aqui e falha fechada.
export function validateTaskEnvelope(value: unknown, expectedId?: string): TaskPlan {
  if (!isRecord(value)) throw new Error('Plano inválido: envelope deve ser um objeto JSON.');
  for (const key of Object.keys(value)) {
    if (!ALLOWED_ENVELOPE_KEYS.has(key)) throw new Error('Plano inválido: campo desconhecido ' + JSON.stringify(key) + '.');
  }
  for (const key of TASK_ENVELOPE_REQUIRED_KEYS) {
    if (value[key] === undefined) throw new Error('Plano inválido: campo obrigatório ausente: ' + key + '.');
  }
  if (typeof value.task_id !== 'string'
    || !TASK_ID_PATTERN.test(value.task_id)
    || (expectedId !== undefined && value.task_id !== expectedId)
    || typeof value.workspace_id !== 'string'
    || !WORKSPACE_ID_PATTERN.test(value.workspace_id)
    || typeof value.status !== 'string'
    || !STATUSES.has(value.status as TaskStatus)) {
    throw new Error('Plano inválido: identidade, estado ou dependências inconsistentes.');
  }
  if (typeof value.objective !== 'string' || !value.objective.trim()) {
    throw new Error('Plano inválido: objetivo é obrigatório e não pode ser vazio.');
  }
  if (typeof value.risk_level !== 'string' || !RISK_LEVELS.has(value.risk_level)) {
    throw new Error('Plano inválido: nível de risco deve ser um entre L0, L1, L2, L3 e L4.');
  }
  if (!Array.isArray(value.acceptance_criteria) || value.acceptance_criteria.length === 0
    || listHasHole(value.acceptance_criteria)
    || value.acceptance_criteria.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error('Plano inválido: critérios de aceite devem ser uma lista não vazia de textos.');
  }
  for (const field of ['context_refs', 'constraints'] as const) {
    if (!Array.isArray(value[field]) || listHasHole(value[field]) || value[field].some((item) => typeof item !== 'string')) {
      throw new Error('Plano inválido: ' + field + ' deve ser uma lista de textos.');
    }
  }
  if (!Array.isArray(value.dependencies) || listHasHole(value.dependencies)
    || value.dependencies.some((dependency) => typeof dependency !== 'string' || !TASK_ID_PATTERN.test(dependency))
    || new Set(value.dependencies).size !== value.dependencies.length
    || value.dependencies.includes(value.task_id)) {
    throw new Error('Plano inválido: identidade, estado ou dependências inconsistentes.');
  }
  if (value.dependencies.length > MAX_DEPENDENCIES) {
    throw new Error('Plano inválido: uma tarefa pode ter no máximo ' + MAX_DEPENDENCIES + ' dependências.');
  }
  validateBudget(value.budget);
  if (typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at))) {
    throw new Error('Plano inválido: created_at não é um timestamp válido.');
  }
  if (value.requested_by !== undefined && typeof value.requested_by !== 'string') {
    throw new Error('Plano inválido: requested_by deve ser um texto.');
  }
  if (value.runtime_profile !== undefined && typeof value.runtime_profile !== 'string') {
    throw new Error('Plano inválido: runtime_profile deve ser um texto.');
  }
  if (value.deadline !== undefined && value.deadline !== null
    && (typeof value.deadline !== 'string' || !Number.isFinite(Date.parse(value.deadline)))) {
    throw new Error('Plano inválido: deadline deve ser um timestamp válido ou null.');
  }
  if (value.updated_at !== undefined && (typeof value.updated_at !== 'string' || !Number.isFinite(Date.parse(value.updated_at)))) {
    throw new Error('Plano inválido: updated_at não é um timestamp válido.');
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
    wrapOsError(error, 'Não foi possível ler o plano selecionado.');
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
  return validateTaskEnvelope(parsed, taskId);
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
    wrapOsError(error, 'Não foi possível listar os planos.');
  }
  const plans: TaskPlan[] = [];
  for (const name of names.filter((entry) => entry.startsWith('task_') && entry.endsWith('.json')).sort()) {
    const taskId = name.slice(0, -'.json'.length);
    plans.push(await readPlanFile(directory, taskId));
  }
  validateDependencyGraph(plans);
  return plans.sort((left, right) => left.created_at.localeCompare(right.created_at) || left.task_id.localeCompare(right.task_id));
}

export async function getTaskPlan(stateDirectory: string, taskId: string): Promise<TaskPlan> {
  const directory = await getPlansDirectory(stateDirectory);
  return readPlanFile(directory, taskId);
}

export interface TaskPlanListFilter {
  readonly status?: TaskStatus;
  readonly workspace_id?: string;
}

// Filtro somente leitura de `plan list` (segunda fatia local do GUB-004),
// reusado por `task list` (terceira fatia) e `plan dag`: não escreve estado, não
// transiciona nem despacha; preserva a ordem já validada de
// `listTaskPlans` (created_at/Task ID) e falha fechada em status ou
// workspace fora do contrato do envelope.
export function filterTaskPlans(
  plans: readonly TaskPlan[],
  filter: TaskPlanListFilter = {},
): readonly TaskPlan[] {
  if (!Array.isArray(plans)) throw new Error('Lista de planos inválida para plan list.');
  if (!isRecord(filter)) throw new Error('Filtro inválido para plan list.');
  if (filter.status !== undefined && (typeof filter.status !== 'string' || !STATUSES.has(filter.status as TaskStatus))) {
    throw new Error('Filtro de status inválido para plan list: ' + String(filter.status) + '.');
  }
  if (filter.workspace_id !== undefined && (typeof filter.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(filter.workspace_id))) {
    throw new Error('Filtro de workspace inválido para plan list.');
  }
  for (let index = 0; index < plans.length; index += 1) {
    if (!isRecord(plans[index])) throw new Error('Lista de planos inválida para plan list.');
  }
  return plans.filter((plan) => (filter.status === undefined || plan.status === filter.status)
    && (filter.workspace_id === undefined || plan.workspace_id === filter.workspace_id));
}

export async function validateNewDependencies(
  stateDirectory: string,
  workspaceId: string,
  dependencies: readonly string[],
): Promise<void> {
  if (typeof workspaceId !== 'string' || !WORKSPACE_ID_PATTERN.test(workspaceId)) throw new Error('Workspace inválido para dependências.');
  if (!Array.isArray(dependencies)) throw new Error('Dependências devem ser uma lista de Task IDs.');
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

async function savePlanAtomically(directory: string, plan: TaskPlan, exclusive = false): Promise<void> {
  const target = join(directory, plan.task_id + '.json');
  const temporary = join(directory, '.' + plan.task_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(plan, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    if (exclusive) {
      // AUTO-02: publicação de plano novo via link — EEXIST atômico entre
      // processos; rename sobrescreveria silenciosamente o plano alheio.
      await link(temporary, target);
      await rm(temporary, { force: true });
    } else {
      await rename(temporary, target);
    }
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    if (exclusive && (error as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new Error('Plano já existe e não será sobrescrito: ' + plan.task_id + '.');
    }
    wrapOsError(error, 'Não foi possível gravar o plano.');
  }
}

// Lock por tarefa (C7-16, ADR-0009): o arquivo `.lock` era criado vazio e
// sem dono; um crash (SIGKILL) entre adquirir e liberar deixava um lock
// residual indistinguível de um escritor vivo, e toda transição/revisão
// seguinte falhava fechada para sempre. Agora o detentor grava
// `{pid, token, acquired_at}` logo após o `wx` (mesmo padrão da Frente 98 no
// ledger) e o contendente: (a) aguarda um escritor vivo por até 2 s com
// polls de 10 ms; (b) rouba o lock somente quando o PID do dono está
// comprovadamente morto (ESRCH), com inode/conteúdo estáveis em
// reconferência e remoção por rename verificado; (c) falha fechado diante
// de lock vazio/desconhecido estável por >250 ms, PID vivo/próprio ou
// qualquer erro. O conteúdo é só dica volátil de contenção: a escrita do
// plano segue atômica com fsync de arquivo e diretório.
// C7-17: o lock nunca nasce vazio — o detentor grava o payload num temporário
// `<lock>.tmp.<uuid>` e o publica com `link` (atômico, falha com EEXIST se o
// lock já existe); a janela entre `wx` e gravar o dono desaparece, então um
// lock vazio só pode ser resíduo de escritor antigo ou de processo morto na
// publicação. O contendente rouba o lock vazio somente quando a identidade
// (dev/ino/tamanho/mtime) permanece estável por toda a grace de 250 ms e numa
// reconferência de 30 ms, com rename verificado — o mesmo protocolo do dono
// morto. Lock vazio instável, com permissões amplas, symlink ou conteúdo
// não-vazio malformado segue fail-closed sem mutação.
const TASK_LOCK_TIMEOUT_MS = 2_000;
const TASK_LOCK_UNKNOWN_GRACE_MS = 250;
const TASK_LOCK_STABLE_MS = 30;
const TASK_LOCK_MAX_BYTES = 512;
const TASK_LOCK_BUSY = 'Esta tarefa está sendo atualizada por outro processo; tente novamente.';

interface TaskLockOwner {
  readonly pid: number;
  readonly token: string;
  readonly acquired_at: string;
}

interface InspectedTaskLock {
  readonly owner: TaskLockOwner | null;
  readonly empty: boolean;
  readonly identity: string;
  readonly dev: number;
  readonly ino: number;
}

interface AcquiredTaskLock {
  readonly handle: Awaited<ReturnType<typeof open>>;
  readonly dev: number;
  readonly ino: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function parseTaskLockOwner(content: string): TaskLockOwner | null {
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { return null; }
  if (!isRecord(parsed)) return null;
  const keys = Object.keys(parsed).sort();
  if (keys.length !== 3 || keys[0] !== 'acquired_at' || keys[1] !== 'pid' || keys[2] !== 'token') return null;
  const { pid, token, acquired_at } = parsed;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1) return null;
  if (typeof token !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)) return null;
  if (typeof acquired_at !== 'string' || !Number.isFinite(Date.parse(acquired_at))
    || new Date(acquired_at).toISOString() !== acquired_at) return null;
  return { pid, token, acquired_at };
}

async function inspectTaskLock(lockPath: string): Promise<InspectedTaskLock | null> {
  let before;
  try { before = await lstat(lockPath); }
  catch { return null; }
  const identity = before.dev + ':' + before.ino + ':' + before.size + ':' + before.mtimeMs;
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || (before.mode & 0o077) !== 0 || before.size > TASK_LOCK_MAX_BYTES) {
    return { owner: null, empty: false, identity, dev: before.dev, ino: before.ino };
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1) {
      return { owner: null, empty: false, identity, dev: before.dev, ino: before.ino };
    }
    const content = await handle.readFile('utf8');
    const after = await handle.stat();
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.nlink !== 1
      || Buffer.byteLength(content, 'utf8') > TASK_LOCK_MAX_BYTES) {
      return { owner: null, empty: false, identity, dev: before.dev, ino: before.ino };
    }
    return {
      owner: parseTaskLockOwner(content),
      empty: content === '',
      identity, dev: before.dev, ino: before.ino,
    };
  } catch {
    return { owner: null, empty: false, identity, dev: before.dev, ino: before.ino };
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

// Só um ESRCH POSIX prova morte; EPERM (outro UID), PID reutilizado vivo ou
// plataforma sem a semântica tratam o dono como vivo (fail-closed).
function taskLockOwnerIsDead(pid: number): boolean {
  if (process.platform === 'win32') return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

async function stealStaleTaskLock(lockPath: string): Promise<boolean> {
  const first = await inspectTaskLock(lockPath);
  if (!first?.owner || first.owner.pid === process.pid) return false;
  if (!taskLockOwnerIsDead(first.owner.pid)) return false;
  await delay(TASK_LOCK_STABLE_MS);
  const second = await inspectTaskLock(lockPath);
  if (!second?.owner || second.identity !== first.identity
    || second.owner.pid !== first.owner.pid || second.owner.token !== first.owner.token) return false;
  if (!taskLockOwnerIsDead(first.owner.pid)) return false;
  const stalePath = lockPath + '.stale.' + randomUUID();
  try { await rename(lockPath, stalePath); }
  catch { return false; }
  let moved;
  try { moved = await lstat(stalePath); }
  catch { return false; }
  if (moved.dev !== first.dev || moved.ino !== first.ino) {
    // Corrida residual: movemos o lock novo de outro escritor; tenta
    // restaurar com link (nunca sobrescreve um lock existente) e segue
    // contendendo — nada é garantido sobre essa janela.
    try { await link(stalePath, lockPath); await rm(stalePath, { force: true }); }
    catch { /* best effort: restauração impossível não libera este escritor */ }
    return false;
  }
  await rm(stalePath, { force: true }).catch(() => undefined);
  return true;
}

// C7-17: rouba um lock vazio estável (identidade inalterada na reconferência)
// pelo mesmo rename verificado do dono morto. Como os escritores atuais
// publicam o payload completo via `link`, um lock vazio estável nunca é um
// detentor vivo no meio da publicação — é resíduo determinístico.
async function stealEmptyTaskLock(lockPath: string, first: InspectedTaskLock): Promise<boolean> {
  if (!first.empty) return false;
  await delay(TASK_LOCK_STABLE_MS);
  const second = await inspectTaskLock(lockPath);
  if (!second?.empty || second.identity !== first.identity) return false;
  const stalePath = lockPath + '.stale.' + randomUUID();
  try { await rename(lockPath, stalePath); }
  catch { return false; }
  let moved;
  try { moved = await lstat(stalePath); }
  catch { return false; }
  if (moved.dev !== first.dev || moved.ino !== first.ino) {
    try { await link(stalePath, lockPath); await rm(stalePath, { force: true }); }
    catch { /* best effort: restauração impossível não libera este escritor */ }
    return false;
  }
  await rm(stalePath, { force: true }).catch(() => undefined);
  return true;
}

async function acquireTaskLock(lockPath: string): Promise<AcquiredTaskLock> {
  const payload = JSON.stringify({
    pid: process.pid, token: randomUUID(), acquired_at: new Date().toISOString(),
  }) + '\n';
  const deadline = Date.now() + TASK_LOCK_TIMEOUT_MS;
  let unknownIdentity = '';
  let unknownSince = 0;
  for (;;) {
    // C7-17: o lock é publicado completo via link(tmp, lock) — nunca existe um
    // lock vazio de um detentor vivo (ver stealEmptyTaskLock).
    const tmpPath = lockPath + '.tmp.' + randomUUID();
    let tmpDev = -1;
    let tmpIno = -1;
    try {
      const tmpHandle = await open(tmpPath, 'wx', 0o600);
      try {
        await tmpHandle.writeFile(payload, 'utf8');
        const tmpStat = await tmpHandle.stat();
        tmpDev = tmpStat.dev;
        tmpIno = tmpStat.ino;
      } finally {
        await tmpHandle.close().catch(() => undefined);
      }
      await link(tmpPath, lockPath);
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        wrapOsError(error, 'Não foi possível abrir a trava da tarefa.');
      }
      if (await stealStaleTaskLock(lockPath)) {
        unknownIdentity = '';
        continue;
      }
      const now = Date.now();
      const inspected = await inspectTaskLock(lockPath);
      if (inspected?.owner) {
        unknownIdentity = '';
        if (now >= deadline) throw new Error(TASK_LOCK_BUSY);
      } else {
        const identity = inspected?.identity ?? 'missing';
        if (unknownIdentity !== identity) {
          unknownIdentity = identity;
          unknownSince = now;
        }
        if (inspected?.empty && now - unknownSince >= TASK_LOCK_UNKNOWN_GRACE_MS) {
          if (await stealEmptyTaskLock(lockPath, inspected)) {
            unknownIdentity = '';
            continue;
          }
          if (Date.now() >= deadline) throw new Error(TASK_LOCK_BUSY);
        } else if (now - unknownSince >= TASK_LOCK_UNKNOWN_GRACE_MS || now >= deadline) {
          throw new Error(TASK_LOCK_BUSY);
        }
      }
      await delay(Math.min(10, Math.max(1, deadline - Date.now())));
      continue;
    }
    await rm(tmpPath, { force: true }).catch(() => undefined);
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    } catch (error) {
      wrapOsError(error, 'Não foi possível abrir a trava da tarefa.');
    }
    const opened = await handle!.stat();
    if (opened.dev !== tmpDev || opened.ino !== tmpIno || !opened.isFile()) {
      await handle!.close().catch(() => undefined);
      try {
        const current = await lstat(lockPath);
        if (current.dev === tmpDev && current.ino === tmpIno) {
          await rm(lockPath, { force: true });
        }
      } catch { /* lock já removido/substituído: nunca apagar o lock alheio */ }
      throw new Error('Não foi possível abrir a trava da tarefa.');
    }
    return { handle: handle!, dev: opened.dev, ino: opened.ino };
  }
}

async function releaseTaskLock(lockPath: string, lock: AcquiredTaskLock): Promise<void> {
  await lock.handle.close().catch(() => undefined);
  try {
    const current = await lstat(lockPath);
    if (current.dev === lock.dev && current.ino === lock.ino) await rm(lockPath, { force: true });
  } catch { /* lock já removido ou substituído: nunca apagar o lock alheio */ }
}

// C8-02 (ADR-0049 §3): primitivas do protocolo plano+ledger reutilizando o
// mesmo lock por tarefa — quem coordena os dois recursos detém este lock e
// só então adquire o lock do ledger (ordem global fixa, nunca a inversa).
export async function withTaskPlanLock<T>(
  stateDirectory: string,
  taskId: string,
  run: () => Promise<T>,
): Promise<T> {
  validateTaskId(taskId);
  if (typeof run !== 'function') throw new Error('Função de seção crítica da tarefa inválida.');
  const directory = await getPlansDirectory(stateDirectory);
  const lockPath = join(directory, '.' + taskId + '.lock');
  const lock = await acquireTaskLock(lockPath);
  try {
    return await run();
  } finally {
    await releaseTaskLock(lockPath, lock);
  }
}

/**
 * Grava um plano existente (transição) com a mesma atomicidade de
 * `savePlanAtomically` — temporário 0600 + fsync + rename + fsync de
 * diretório — revalidando o envelope antes de tocar o disco. Diferente de
 * `saveNewTaskPlan`, não é exclusivo: o destino já existe e será substituído.
 */
export async function saveExistingTaskPlan(stateDirectory: string, plan: TaskPlan): Promise<void> {
  const validated = validateTaskEnvelope(plan);
  const directory = await getPlansDirectory(stateDirectory);
  await savePlanAtomically(directory, validated);
}

// Persists a brand-new envelope (Frente 56, GUB-004 materialization): the
// envelope is revalidated here, the plans directory is created/validated by
// the same gate as transitions, and an already-existing target file is never
// overwritten. Each plan is still written atomically on its own; there is no
// multi-plan transaction.
const planSaveChains = new Map<string, Promise<void>>();

export async function saveNewTaskPlan(stateDirectory: string, plan: TaskPlan): Promise<void> {
  const validated = validateTaskEnvelope(plan);
  const key = String(stateDirectory) + '\0plans\0' + validated.task_id;
  const previous = planSaveChains.get(key) ?? Promise.resolve();
  const run = previous.then(() => saveNewTaskPlanLocked(stateDirectory, validated));
  const tracked = run.then(() => undefined, () => undefined);
  planSaveChains.set(key, tracked);
  void tracked.then(() => {
    if (planSaveChains.get(key) === tracked) planSaveChains.delete(key);
  });
  return run;
}

async function saveNewTaskPlanLockedDirectory(directory: string, plan: TaskPlan): Promise<void> {
  // Sem lstat prévio: a exclusividade é o link atômico em savePlanAtomically
  // (checagem+rename entre processos era corrida TOCTOU — AUTO-02).
  await savePlanAtomically(directory, plan, true);
}

async function saveNewTaskPlanLocked(stateDirectory: string, plan: TaskPlan): Promise<void> {
  const directory = await getPlansDirectory(stateDirectory, true);
  await saveNewTaskPlanLockedDirectory(directory, plan);
}

// Revisão validada de plano `draft` (Frente 58, GUB-004): somente campos
// nomeados do envelope podem mudar, jamais identidade, workspace, estado ou
// `created_at`. A projeção pura abaixo não escreve estado, não transiciona e
// não despacha; a persistência (`reviseDraftTaskPlan`) valida o grafo inteiro
// com o envelope revisado aplicado em memória antes da única escrita atômica.
export const TASK_PLAN_REVISION_FIELDS = [
  'objective', 'risk_level', 'acceptance_criteria', 'dependencies', 'constraints', 'context_refs', 'budget',
] as const;

export interface TaskPlanBudgetRevision {
  readonly max_estimated_cost?: number;
  readonly currency?: string;
  readonly max_runtime_seconds?: number;
}

export interface TaskPlanRevision {
  readonly objective?: string;
  readonly risk_level?: string;
  readonly acceptance_criteria?: readonly string[];
  readonly dependencies?: readonly string[];
  readonly constraints?: readonly string[];
  readonly context_refs?: readonly string[];
  readonly budget?: TaskPlanBudgetRevision;
}

export interface RevisedTaskPlan {
  readonly plan: TaskPlan;
  readonly changed_fields: readonly string[];
}

export interface TaskPlanRevisionResult {
  readonly previous: TaskPlan;
  readonly current: TaskPlan;
  readonly changed_fields: readonly string[];
}

const REVISION_FIELDS = new Set<string>(TASK_PLAN_REVISION_FIELDS);
const REVISION_BUDGET_FIELDS = new Set(['max_estimated_cost', 'currency', 'max_runtime_seconds']);

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function buildRevisedTaskPlan(plan: TaskPlan, revision: TaskPlanRevision): RevisedTaskPlan {
  if (!isRecord(revision)) throw new Error('Revisão de plano inválida: a revisão deve ser um objeto.');
  for (const key of Object.keys(revision)) {
    if (!REVISION_FIELDS.has(key)) {
      throw new Error('Revisão de plano inválida: campo não editável ' + JSON.stringify(key) + '.');
    }
  }
  const entries = Object.entries(revision).filter(([, value]) => value !== undefined);
  if (entries.length === 0) throw new Error('Revisão de plano inválida: informe ao menos um campo editável.');
  const validated = validateTaskEnvelope(plan, plan.task_id);
  if (validated.status !== 'draft') {
    throw new Error('Somente planos em estado draft podem ser revisados; estado atual: ' + validated.status + '.');
  }
  const source = revision as Record<string, unknown>;
  if (source.objective !== undefined
    && (typeof source.objective !== 'string' || !source.objective.trim())) {
    throw new Error('Revisão de plano inválida: objetivo é obrigatório e não pode ser vazio.');
  }
  if (source.risk_level !== undefined
    && (typeof source.risk_level !== 'string' || !RISK_LEVELS.has(source.risk_level))) {
    throw new Error('Revisão de plano inválida: nível de risco deve ser um entre L0, L1, L2, L3 e L4.');
  }
  if (source.acceptance_criteria !== undefined
    && (!Array.isArray(source.acceptance_criteria) || source.acceptance_criteria.length === 0
      || source.acceptance_criteria.some((item) => typeof item !== 'string' || !item.trim()))) {
    throw new Error('Revisão de plano inválida: critérios de aceite devem ser uma lista não vazia de textos.');
  }
  if (source.dependencies !== undefined) {
    if (!Array.isArray(source.dependencies)) {
      throw new Error('Revisão de plano inválida: dependências devem ser uma lista de Task IDs.');
    }
    for (const dependencyId of source.dependencies) {
      if (typeof dependencyId !== 'string') throw new Error('Revisão de plano inválida: dependências devem ser uma lista de Task IDs.');
      validateTaskId(dependencyId);
    }
    if (new Set(source.dependencies).size !== source.dependencies.length) {
      throw new Error('Revisão de plano inválida: dependências duplicadas não são permitidas.');
    }
    if (source.dependencies.length > MAX_DEPENDENCIES) {
      throw new Error('Revisão de plano inválida: uma tarefa pode ter no máximo ' + MAX_DEPENDENCIES + ' dependências.');
    }
    if (source.dependencies.includes(validated.task_id)) {
      throw new Error('Revisão de plano inválida: uma tarefa não pode depender de si mesma.');
    }
  }
  for (const field of ['constraints', 'context_refs'] as const) {
    if (source[field] !== undefined
      && (!Array.isArray(source[field]) || (source[field] as unknown[]).some((item) => typeof item !== 'string'))) {
      throw new Error('Revisão de plano inválida: ' + field + ' deve ser uma lista de textos.');
    }
  }
  if (source.budget !== undefined) {
    if (!isRecord(source.budget)) throw new Error('Revisão de plano inválida: budget deve ser um objeto.');
    const budgetRecord = source.budget as Record<string, unknown>;
    const budgetKeys = Object.keys(budgetRecord).filter((key) => budgetRecord[key] !== undefined);
    if (budgetKeys.length === 0) throw new Error('Revisão de plano inválida: informe ao menos um campo de orçamento.');
    for (const key of budgetKeys) {
      if (!REVISION_BUDGET_FIELDS.has(key)) {
        throw new Error('Revisão de plano inválida: campo de orçamento não editável ' + JSON.stringify(key) + '.');
      }
    }
    const budget = source.budget as Record<string, unknown>;
    if (budget.max_estimated_cost !== undefined
      && (typeof budget.max_estimated_cost !== 'number' || !Number.isFinite(budget.max_estimated_cost) || budget.max_estimated_cost < 0)) {
      throw new Error('Revisão de plano inválida: budget.max_estimated_cost deve ser um número finito não negativo.');
    }
    if (budget.currency !== undefined
      && (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency))) {
      throw new Error('Revisão de plano inválida: budget.currency deve conter exatamente três letras maiúsculas.');
    }
    if (budget.max_runtime_seconds !== undefined
      && (typeof budget.max_runtime_seconds !== 'number' || !Number.isInteger(budget.max_runtime_seconds) || budget.max_runtime_seconds < 1)) {
      throw new Error('Revisão de plano inválida: budget.max_runtime_seconds deve ser um inteiro positivo.');
    }
  }
  const revised: TaskPlan = {
    ...validated,
    dependencies: [...validated.dependencies],
    context_refs: [...validated.context_refs],
    constraints: [...validated.constraints],
    acceptance_criteria: [...validated.acceptance_criteria],
    budget: { ...validated.budget },
  };
  if (source.objective !== undefined) revised.objective = source.objective as string;
  if (source.risk_level !== undefined) revised.risk_level = source.risk_level as string;
  if (source.acceptance_criteria !== undefined) revised.acceptance_criteria = [...(source.acceptance_criteria as string[])];
  if (source.dependencies !== undefined) revised.dependencies = [...(source.dependencies as string[])];
  if (source.constraints !== undefined) revised.constraints = [...(source.constraints as string[])];
  if (source.context_refs !== undefined) revised.context_refs = [...(source.context_refs as string[])];
  if (source.budget !== undefined) {
    const budget = source.budget as Record<string, unknown>;
    if (budget.max_estimated_cost !== undefined) revised.budget.max_estimated_cost = budget.max_estimated_cost as number;
    if (budget.currency !== undefined) revised.budget.currency = budget.currency as string;
    if (budget.max_runtime_seconds !== undefined) revised.budget.max_runtime_seconds = budget.max_runtime_seconds as number;
  }
  const changedFields: string[] = [];
  for (const field of TASK_PLAN_REVISION_FIELDS) {
    if (!sameJson(validated[field], revised[field])) changedFields.push(field);
  }
  if (changedFields.length === 0) {
    throw new Error('Revisão de plano inválida: a revisão não altera nenhum campo do plano.');
  }
  const validatedRevised = validateTaskEnvelope(revised, validated.task_id);
  if (validatedRevised.task_id !== validated.task_id || validatedRevised.workspace_id !== validated.workspace_id
    || validatedRevised.status !== 'draft' || validatedRevised.created_at !== validated.created_at) {
    throw new Error('Revisão de plano inválida: identidade, workspace, estado ou created_at foram alterados.');
  }
  return { plan: validatedRevised, changed_fields: changedFields };
}

// Persiste a revisão de um plano `draft` (Frente 58): lock exclusivo por
// tarefa (mesmo padrão de `transitionTask`), envelope revisado e grafo
// inteiro validados em memória antes da única escrita atômica do arquivo do
// plano. Dependências canceladas são recusadas como na criação; ciclo,
// referência ausente ou cross-workspace falham fechados na validação do
// grafo. Nenhuma transição, reserva ou dispatch acontece aqui.
export async function reviseDraftTaskPlan(
  stateDirectory: string,
  taskId: string,
  revision: TaskPlanRevision,
): Promise<TaskPlanRevisionResult> {
  validateTaskId(taskId);
  const directory = await getPlansDirectory(stateDirectory);
  // Pré-checagem sem lock: plano ausente (ou estado ausente) falha com a
  // mensagem de leitura já conhecida, sem criar diretório nem lock.
  await readPlanFile(directory, taskId);
  const lockPath = join(directory, '.' + taskId + '.lock');
  const lock = await acquireTaskLock(lockPath);
  try {
    const previous = await readPlanFile(directory, taskId);
    const built = buildRevisedTaskPlan(previous, revision);
    const plans = await listTaskPlans(stateDirectory);
    const candidate = plans.map((plan) => (plan.task_id === taskId ? built.plan : plan));
    const byId = new Map(candidate.map((plan) => [plan.task_id, plan]));
    for (const dependencyId of built.plan.dependencies) {
      if (byId.get(dependencyId)?.status === 'cancelled') {
        throw new Error('Uma tarefa cancelada não pode ser dependência.');
      }
    }
    validateDependencyGraph(candidate);
    const current = { ...built.plan, updated_at: new Date().toISOString() } as TaskPlan;
    validateTaskEnvelope(current, taskId);
    await savePlanAtomically(directory, current);
    return { previous, current, changed_fields: built.changed_fields };
  } finally {
    await releaseTaskLock(lockPath, lock);
  }
}

export type TransitionReplay = 'none' | 'idempotent' | 'legacy';

export interface TransitionResult {
  readonly previous: TaskPlan;
  readonly current: TaskPlan;
  readonly replay: TransitionReplay;
  readonly replay_from: TaskStatus;
}

/**
 * Valida puramente um par de transição (permitida, e para `ready` a revisão
 * completa + grafo íntegro quando `allPlans` é informado) — a mesma recusa de
 * `transitionTask`, extraída para o protocolo transacional do ADR-0049 §3
 * poder validar puro antes dos locks e revalidar sob eles sem duplicar a
 * regra. Estrutura impossível falha com erro estável PT, nunca TypeError.
 */
export function assertTaskTransitionAllowed(
  previous: TaskPlan,
  nextStatus: TaskStatus,
  allPlans?: readonly TaskPlan[],
): void {
  if (!isRecord(previous) || typeof previous.status !== 'string' || !STATUSES.has(previous.status as TaskStatus)
    || typeof nextStatus !== 'string' || !STATUSES.has(nextStatus)) {
    throw new Error('Plano inválido para transição de tarefa.');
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
    if (allPlans !== undefined) validateDependencyGraph(allPlans);
  }
}

export async function transitionTask(
  stateDirectory: string,
  taskId: string,
  nextStatus: 'ready' | 'queued' | 'cancelled',
): Promise<TransitionResult> {
  validateTaskId(taskId);
  if (nextStatus !== 'ready' && nextStatus !== 'queued' && nextStatus !== 'cancelled') {
    throw new Error('Status de destino inválido para transição de tarefa.');
  }
  const directory = await getPlansDirectory(stateDirectory);
  const lockPath = join(directory, '.' + taskId + '.lock');
  const lock = await acquireTaskLock(lockPath);

  try {
    const previous = await readPlanFile(directory, taskId);
    if (previous.status === nextStatus) {
      const meta = previous.last_transition;
      return meta
        ? { previous, current: previous, replay: 'idempotent', replay_from: meta.from }
        : { previous, current: previous, replay: 'legacy', replay_from: nextStatus };
    }
    assertTaskTransitionAllowed(
      previous,
      nextStatus,
      nextStatus === 'ready' ? await listTaskPlans(stateDirectory) : undefined,
    );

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
    await releaseTaskLock(lockPath, lock);
  }
}

export interface TaskPlanDagNode {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly objective: string;
  readonly status: TaskStatus;
  readonly risk_level: string;
  readonly dependencies: readonly string[];
  readonly blocked_by: readonly string[];
  readonly level: number;
}

export interface TaskPlanDagProjection {
  readonly total_tasks: number;
  readonly level_count: number;
  readonly levels: readonly (readonly string[])[];
  readonly nodes: readonly TaskPlanDagNode[];
}

// Projeção somente leitura do DAG de planos persistidos (primeira fatia
// local do GUB-004): níveis topológicos determinísticos para revisão antes
// de qualquer dispatch. Não decompõe objetivos, não propõe runtime e não
// escreve estado. Falha fechada em duplicidade, referência ausente,
// dependência entre workspaces, autorreferência ou ciclo.
export function buildTaskPlanDag(plans: readonly TaskPlan[]): TaskPlanDagProjection {
  if (!Array.isArray(plans)) throw new Error('DAG de tarefas inválido: a lista de planos deve ser uma lista.');
  const byId = new Map<string, TaskPlan>();
  for (const plan of plans) {
    if (typeof plan !== 'object' || plan === null || Array.isArray(plan)) throw new Error('DAG de tarefas inválido: plano deve ser um objeto.');
    validateTaskId(plan.task_id);
    if (typeof plan.workspace_id !== 'string' || typeof plan.created_at !== 'string') {
      throw new Error('DAG de tarefas inválido: workspace_id e created_at devem ser textos.');
    }
    if (byId.has(plan.task_id)) {
      throw new Error('DAG de tarefas inválido: tarefa duplicada ' + plan.task_id + '.');
    }
    byId.set(plan.task_id, plan);
  }
  for (const plan of plans) {
    if (!Array.isArray(plan.dependencies)) {
      throw new Error('DAG de tarefas inválido: dependências devem ser uma lista na tarefa ' + plan.task_id + '.');
    }
    if (new Set(plan.dependencies).size !== plan.dependencies.length) {
      throw new Error('DAG de tarefas inválido: dependências duplicadas na tarefa ' + plan.task_id + '.');
    }
    for (const dependencyId of plan.dependencies) {
      validateTaskId(dependencyId);
      if (dependencyId === plan.task_id) {
        throw new Error('Ciclo detectado no DAG de tarefas: ' + plan.task_id + '.');
      }
      const dependency = byId.get(dependencyId);
      if (!dependency) throw new Error('Dependência não encontrada: ' + dependencyId + ' (tarefa ' + plan.task_id + ').');
      if (dependency.workspace_id !== plan.workspace_id) {
        throw new Error('Dependências entre workspaces diferentes ainda não são permitidas.');
      }
    }
  }

  const levelById = new Map<string, number>();
  let pending = [...plans];
  while (pending.length > 0) {
    const remaining: TaskPlan[] = [];
    let progressed = false;
    for (const plan of pending) {
      if (!plan.dependencies.every((dependencyId: string) => levelById.has(dependencyId))) {
        remaining.push(plan);
        continue;
      }
      const level = plan.dependencies.length === 0
        ? 0
        : 1 + Math.max(...plan.dependencies.map((dependencyId: string) => levelById.get(dependencyId)!));
      levelById.set(plan.task_id, level);
      progressed = true;
    }
    if (!progressed) {
      throw new Error('Ciclo detectado no DAG de tarefas: ' + remaining[0]!.task_id + '.');
    }
    pending = remaining;
  }

  const nodes: TaskPlanDagNode[] = plans.map((plan) => ({
    task_id: plan.task_id,
    workspace_id: plan.workspace_id,
    objective: plan.objective,
    status: plan.status,
    risk_level: plan.risk_level,
    dependencies: [...plan.dependencies],
    blocked_by: plan.dependencies.filter((dependencyId: string) => byId.get(dependencyId)?.status !== 'completed'),
    level: levelById.get(plan.task_id)!,
  })).sort((left, right) => left.level - right.level
    || byId.get(left.task_id)!.created_at.localeCompare(byId.get(right.task_id)!.created_at)
    || left.task_id.localeCompare(right.task_id));

  const levels: string[][] = Array.from({ length: (nodes.at(-1)?.level ?? -1) + 1 }, () => []);
  for (const node of nodes) levels[node.level]!.push(node.task_id);

  return {
    total_tasks: nodes.length,
    level_count: levels.length,
    levels,
    nodes,
  };
}

export type TaskPlanRiskFindingCode =
  | 'dependency_not_completed'
  | 'high_risk_zero_budget_ceiling'
  | 'high_risk_without_runtime_profile'
  | 'deadline_overdue';

export type TaskPlanRiskSeverity = 'blocking' | 'warning';

export interface TaskPlanRiskFinding {
  readonly code: TaskPlanRiskFindingCode;
  readonly severity: TaskPlanRiskSeverity;
  readonly message: string;
  readonly dependency_id?: string;
  readonly dependency_status?: TaskStatus;
  readonly risk_level?: string;
  readonly currency?: string;
  readonly max_estimated_cost?: number;
  readonly deadline?: string;
}

export interface TaskPlanRiskCounts {
  readonly total: number;
  readonly blocking: number;
  readonly warning: number;
  readonly by_code: Readonly<Partial<Record<TaskPlanRiskFindingCode, number>>>;
}

export interface TaskPlanRiskProjection {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly status: TaskStatus;
  readonly risk_level: string;
  readonly blocked_by: readonly string[];
  readonly deadline: string | null;
  readonly reference_at: string;
  readonly findings: readonly TaskPlanRiskFinding[];
  readonly counts: TaskPlanRiskCounts;
  readonly cost_verification: 'unverified';
  readonly dispatch_authorized: false;
}

// Análise de risco estruturada de um plano persistido (Frente 64, GUB-004;
// ver docs/20): diagnóstico somente leitura derivado somente dos campos do
// envelope validado e do grafo validado — `risk_level` frente ao teto
// declarado `budget.max_estimated_cost`, `deadline` frente ao instante de
// referência injetado (vencido apenas se estritamente anterior; igual à
// referência ainda não venceu), `dependencies`/estados pela semântica
// `blocked_by` do DAG e presença de `runtime_profile`. Nenhum peso, limiar,
// probabilidade ou score é inventado; nenhum achado autoriza execução,
// reserva ou dispatch, e o teto declarado permanece `unverified`. Grafo
// inválido (duplicidade, referência ausente, cross-workspace, ciclo) falha
// fechado via `buildTaskPlanDag`, inclusive fora do plano alvo.
export function buildTaskPlanRisk(
  plans: readonly TaskPlan[],
  taskId: string,
  reference: Date,
): TaskPlanRiskProjection {
  validateTaskId(taskId);
  if (!(reference instanceof Date) || !Number.isFinite(reference.getTime())) {
    throw new Error('Instante de referência inválido para análise de risco.');
  }
  const dag = buildTaskPlanDag(plans);
  const byId = new Map(plans.map((plan) => [plan.task_id, plan]));
  const plan = byId.get(taskId);
  if (!plan) throw new Error('Plano não encontrado: ' + taskId + '.');
  const blockedBy = dag.nodes.find((node) => node.task_id === taskId)!.blocked_by;
  const findings: TaskPlanRiskFinding[] = [];
  for (const dependencyId of plan.dependencies) {
    const dependency = byId.get(dependencyId)!;
    if (dependency.status !== 'completed') {
      findings.push({
        code: 'dependency_not_completed',
        severity: 'blocking',
        message: 'Dependência ' + dependencyId + ' em estado ' + dependency.status + ' (não concluída).',
        dependency_id: dependencyId,
        dependency_status: dependency.status,
      });
    }
  }
  const highRisk = plan.risk_level === 'L3' || plan.risk_level === 'L4';
  const maxCost = plan.budget?.max_estimated_cost;
  if (highRisk && !(typeof maxCost === 'number' && Number.isFinite(maxCost) && maxCost > 0)) {
    const currency = plan.budget?.currency;
    findings.push({
      code: 'high_risk_zero_budget_ceiling',
      severity: 'blocking',
      message: 'Risco ' + plan.risk_level
        + ' com teto de custo declarado zero ou ausente (budget.max_estimated_cost); o teto declarado permanece unverified.',
      risk_level: plan.risk_level,
      ...(typeof currency === 'string' ? { currency } : {}),
      ...(typeof maxCost === 'number' && Number.isFinite(maxCost) ? { max_estimated_cost: maxCost } : {}),
    });
  }
  if (highRisk && (typeof plan.runtime_profile !== 'string' || !plan.runtime_profile.trim())) {
    findings.push({
      code: 'high_risk_without_runtime_profile',
      severity: 'warning',
      message: 'Risco ' + plan.risk_level + ' sem runtime_profile declarado.',
      risk_level: plan.risk_level,
    });
  }
  const deadline = plan.deadline ?? null;
  const referenceAt = reference.toISOString();
  if (deadline !== null) {
    if (typeof deadline !== 'string') {
      throw new Error('Plano inválido: deadline deve ser um timestamp válido ou null.');
    }
    const deadlineMs = Date.parse(deadline);
    if (!Number.isFinite(deadlineMs)) {
      throw new Error('Plano inválido: deadline deve ser um timestamp válido ou null.');
    }
    if (deadlineMs < reference.getTime()) {
      findings.push({
        code: 'deadline_overdue',
        severity: 'warning',
        message: 'Deadline ' + deadline + ' anterior ao instante de referência ' + referenceAt + '.',
        deadline,
      });
    }
  }
  const byCode: Partial<Record<TaskPlanRiskFindingCode, number>> = {};
  let blocking = 0;
  let warning = 0;
  for (const finding of findings) {
    byCode[finding.code] = (byCode[finding.code] ?? 0) + 1;
    if (finding.severity === 'blocking') blocking += 1;
    else warning += 1;
  }
  return {
    task_id: plan.task_id,
    workspace_id: plan.workspace_id,
    status: plan.status,
    risk_level: plan.risk_level,
    blocked_by: [...blockedBy],
    deadline,
    reference_at: referenceAt,
    findings,
    counts: { total: findings.length, blocking, warning, by_code: byCode },
    cost_verification: 'unverified',
    dispatch_authorized: false,
  };
}

export async function getSchedulerQueue(stateDirectory: string): Promise<readonly ScheduledTask[]> {
  const plans = await listTaskPlans(stateDirectory);
  const byId = new Map(plans.map((plan) => [plan.task_id, plan]));
  return plans.filter((plan) => plan.status === 'queued').map((plan) => {
    const blockedBy = plan.dependencies.filter((dependencyId: string) => byId.get(dependencyId)?.status !== 'completed');
    return {
      task_id: plan.task_id,
      workspace_id: plan.workspace_id,
      status: 'queued' as const,
      created_at: plan.created_at,
      blocked_by: blockedBy,
      eligible: blockedBy.length === 0,
    };
  });
}

export interface SchedulerQueueFilter {
  readonly workspace_id?: string;
}

// Filtro somente leitura de `task scheduler` (quarta fatia local do GUB-004):
// não escreve estado, não transiciona nem despacha; preserva a ordem já
// validada de `getSchedulerQueue` (created_at/Task ID via `listTaskPlans`) e
// falha fechada em workspace fora do contrato do envelope.
export function filterSchedulerQueue(
  queue: readonly ScheduledTask[],
  filter: SchedulerQueueFilter = {},
): readonly ScheduledTask[] {
  if (!Array.isArray(queue)) throw new Error('Fila do scheduler inválida para task scheduler.');
  if (!isRecord(filter)) throw new Error('Filtro inválido para task scheduler.');
  if (filter.workspace_id !== undefined && (typeof filter.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(filter.workspace_id))) {
    throw new Error('Filtro de workspace inválido para task scheduler.');
  }
  for (let index = 0; index < queue.length; index += 1) {
    if (!isRecord(queue[index])) throw new Error('Fila do scheduler inválida para task scheduler.');
  }
  return queue.filter((item) => filter.workspace_id === undefined || item.workspace_id === filter.workspace_id);
}
