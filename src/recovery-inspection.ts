import { constants as fsConstants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { listGateCheckRecords, type GateCheckRecord } from './gate-registry.js';
import { listReviewRecords, type ReviewRecord } from './review-adapter.js';
import { listRuntimeSessionRecords, validateRuntimeAttemptChains, type RuntimeSessionRecord } from './runtime-adapter.js';
import { listRunnerRunRecords, type RunnerRunRecord } from './sandbox-runner.js';
import { MAX_LOCAL_RECORDS } from './local-records.js';

const MAX_LOCK_BYTES = 16 * 1024;
const TASK_ID = 'task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const RUNNER_LOCK_NAME = new RegExp('^([a-z0-9][a-z0-9-]{0,62})-(' + TASK_ID + ')\\.lock$', 'i');
const PLAN_LOCK_NAME = new RegExp('^\\.(' + TASK_ID + ')\\.lock$', 'i');
const SESSION_ID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const RUNTIME_SESSION_LOCK_NAME = new RegExp('^(' + SESSION_ID + ')\\.lock$', 'i');

// Falhas estáveis (C6-04): nenhum erro cru do SO (mensagem em inglês com o
// caminho absoluto) atravessa esta fronteira. O código ENOENT do diretório
// de estado é preservado porque os consumidores distinguem estado ausente
// de estado ilegível por ele (`loadRecoveryDiagnosis` em cli.ts); qualquer
// outro erro do SO vira uma mensagem estável em português, sem caminho.
function inspectionError(message: string, code?: string): Error & { code?: string } {
  const error = new Error(message) as Error & { code?: string };
  if (code !== undefined) error.code = code;
  return error;
}

function codedError(error: unknown): boolean {
  return typeof (error as NodeJS.ErrnoException | null)?.code === 'string';
}

export interface LocalLockDiagnostic {
  readonly kind: 'execution' | 'task-transition' | 'runtime-session';
  readonly name: string;
  readonly task_id?: string;
  readonly workspace_id?: string;
  readonly pid?: number;
  readonly operation?: string;
  readonly operation_id?: string;
  readonly session_id?: string;
  readonly started_at?: string;
  readonly metadata: 'available' | 'empty' | 'invalid';
}

export interface RecoveryInspection {
  readonly runtime: readonly RuntimeSessionRecord[];
  readonly runner: readonly RunnerRunRecord[];
  readonly gates: readonly GateCheckRecord[];
  readonly reviews: readonly ReviewRecord[];
  readonly locks: readonly LocalLockDiagnostic[];
}

async function readLockFile(directory: string, name: string, kind: LocalLockDiagnostic['kind']): Promise<LocalLockDiagnostic> {
  const path = join(directory, name);
  let before;
  try { before = await lstat(path); }
  catch { throw new Error('Arquivo de lock inválido ou com permissões amplas: ' + name + '.'); }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_LOCK_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Arquivo de lock inválido ou com permissões amplas: ' + name + '.');
  }
  let handle;
  try { handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch { throw new Error('Lock mudou durante a leitura: ' + name + '.'); }
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1
      || opened.size > MAX_LOCK_BYTES || (opened.mode & 0o077) !== 0) throw new Error('Lock mudou durante a leitura: ' + name + '.');
    const buffer = Buffer.alloc(MAX_LOCK_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const after = await handle.stat();
    if (bytesRead > MAX_LOCK_BYTES || !after.isFile() || after.dev !== before.dev || after.ino !== before.ino
      || after.nlink !== 1 || after.size > MAX_LOCK_BYTES || (after.mode & 0o077) !== 0) {
      throw new Error('Lock mudou durante a leitura ou excedeu o limite: ' + name + '.');
    }
    content = buffer.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    if (codedError(error)) throw new Error('Lock mudou durante a leitura: ' + name + '.');
    throw error;
  } finally { await handle.close(); }

  let value: unknown;
  try { value = content.trim() ? JSON.parse(content) : null; }
  catch { value = undefined; }
  const base: LocalLockDiagnostic = { kind, name, metadata: content.trim() ? 'invalid' : 'empty' };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return base;
  // Frente 84: os escritores emitem JSON compacto (`JSON.stringify(...)` +
  // '\n'`); a ida-e-volta canônica fecha chaves duplicadas, espaçamento e
  // escapes não produzidos pelo escritor mesmo com a forma válida.
  if (JSON.stringify(value) !== content.trim()) return base;
  // O lock de transição de plano grava `{pid, token, acquired_at}` desde a
  // C7-16 (antes era um arquivo vazio): só a forma exata do escritor, com
  // ida-e-volta canônica já conferida acima, vira diagnóstico `available`
  // (pid + started_at projetado de acquired_at; task_id vem do nome, que é a
  // identidade do lock). Qualquer outra forma segue `invalid`/`empty` sem
  // campos forjados.
  if (kind === 'task-transition') {
    const candidate = value as Record<string, unknown>;
    const nameMatch = PLAN_LOCK_NAME.exec(name);
    const exactKeys = Object.keys(candidate).length === 3
      && ['pid', 'token', 'acquired_at'].every((key) => Object.hasOwn(candidate, key));
    const pid = typeof candidate.pid === 'number' && Number.isSafeInteger(candidate.pid) && candidate.pid > 0
      ? candidate.pid : undefined;
    const tokenOk = typeof candidate.token === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(candidate.token);
    const started = typeof candidate.acquired_at === 'string' && Number.isFinite(Date.parse(candidate.acquired_at))
      && new Date(candidate.acquired_at).toISOString() === candidate.acquired_at
      ? candidate.acquired_at : undefined;
    if (!exactKeys || !nameMatch?.[1] || !pid || !tokenOk || !started) return base;
    return {
      ...base,
      metadata: 'available',
      task_id: nameMatch[1] as string,
      pid,
      started_at: started,
    };
  }
  const candidate = value as Record<string, unknown>;
  const task = typeof candidate.task_id === 'string' && new RegExp('^' + TASK_ID + '$', 'i').test(candidate.task_id)
    ? candidate.task_id : undefined;
  const workspace = typeof candidate.workspace_id === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/i.test(candidate.workspace_id)
    ? candidate.workspace_id : undefined;
  const pid = typeof candidate.pid === 'number' && Number.isSafeInteger(candidate.pid) && candidate.pid > 0
    ? candidate.pid : undefined;
  const operation = typeof candidate.operation === 'string' && /^[a-z-]{1,40}$/.test(candidate.operation)
    ? candidate.operation : undefined;
  // Escritores usam `toISOString()`; só a forma canônica é `available`
  // (datas parseáveis não-canônicas degradam para `invalid` sem campos).
  const started = typeof candidate.started_at === 'string' && Number.isFinite(Date.parse(candidate.started_at))
    && new Date(candidate.started_at).toISOString() === candidate.started_at
    ? candidate.started_at : undefined;
  const sessionId = typeof candidate.session_id === 'string' && new RegExp('^' + SESSION_ID + '$', 'i').test(candidate.session_id)
    ? candidate.session_id : undefined;
  const operationId = typeof candidate.operation_id === 'string' && new RegExp('^' + SESSION_ID + '$', 'i').test(candidate.operation_id)
    ? candidate.operation_id : undefined;
  if (kind === 'runtime-session') {
    const expectedName = sessionId + '.lock';
    const exactKeys = Object.keys(candidate).length === 7
      && ['schema_version', 'operation_id', 'session_id', 'task_id', 'workspace_id', 'operation', 'started_at']
        .every((key) => Object.hasOwn(candidate, key));
    if (!task || !workspace || !started || !sessionId || !operationId || expectedName !== name
      || candidate.schema_version !== 1 || !['finish', 'recover'].includes(operation ?? '') || !exactKeys) {
      return { ...base, metadata: 'invalid' };
    }
  } else {
    // Lock de execução: conjunto exato do escritor (`acquireRunnerLock`) e
    // vínculo nome×conteúdo — o nome `<workspace>-<task>.lock` é a identidade
    // que o escritor grava; divergência degrada sem emitir os campos.
    const nameMatch = RUNNER_LOCK_NAME.exec(name);
    const exactKeys = Object.keys(candidate).length === 4
      && ['workspace_id', 'task_id', 'pid', 'started_at'].every((key) => Object.hasOwn(candidate, key));
    if (!task || !workspace || !pid || !started || !exactKeys || !nameMatch
      || candidate.workspace_id !== nameMatch[1] || candidate.task_id !== nameMatch[2]) {
      return { ...base, metadata: 'invalid' };
    }
  }
  return {
    ...base,
    metadata: 'available',
    ...(task ? { task_id: task } : {}),
    ...(workspace ? { workspace_id: workspace } : {}),
    ...(pid ? { pid } : {}),
    ...(operation ? { operation } : {}),
    ...(operationId ? { operation_id: operationId } : {}),
    ...(sessionId ? { session_id: sessionId } : {}),
    ...(started ? { started_at: started } : {}),
  };
}

async function scanLockDirectory(
  stateRoot: string,
  child: 'runner-locks' | 'runtime-locks' | 'plans',
): Promise<readonly LocalLockDiagnostic[]> {
  const directory = join(stateRoot, child);
  let info;
  try { info = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('Diretório local de locks inválido ou ilegível: ' + child + '.');
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório local de locks inválido ou com permissões amplas: ' + child + '.');
  }
  let canonical: string;
  try { canonical = await realpath(directory); }
  catch { throw new Error('Diretório local de locks inválido ou ilegível: ' + child + '.'); }
  if (canonical !== directory) throw new Error('Diretório de locks resolve para outro caminho: ' + child + '.');
  let names: string[];
  try { names = await readdir(canonical); }
  catch { throw new Error('Diretório local de locks ilegível: ' + child + '.'); }
  if (names.length > MAX_LOCAL_RECORDS) throw new Error('Diretório local excede o limite de inspeção de locks.');
  const output: LocalLockDiagnostic[] = [];
  let totalLockBytes = 0;
  for (const name of names) {
    const pattern = child === 'runner-locks' ? RUNNER_LOCK_NAME
      : child === 'runtime-locks' ? RUNTIME_SESSION_LOCK_NAME : PLAN_LOCK_NAME;
    if (!pattern.test(name)) continue;
    let metadata;
    try { metadata = await lstat(join(canonical, name)); }
    catch { throw new Error('Arquivo de lock inválido ou com permissões amplas: ' + name + '.'); }
    totalLockBytes += metadata.size;
    if (totalLockBytes > 16 * 1024 * 1024) throw new Error('Leitura de locks excedeu o limite agregado de 16 MiB.');
    output.push(await readLockFile(canonical, name,
      child === 'plans' ? 'task-transition' : child === 'runtime-locks' ? 'runtime-session' : 'execution'));
  }
  return output;
}

export async function inspectRecoveryState(stateDirectory: string): Promise<RecoveryInspection> {
  let stateInfo;
  try { stateInfo = await lstat(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw inspectionError('Diretório de estado local não encontrado.', 'ENOENT');
    }
    throw new Error('Diretório de estado local inválido ou ilegível.');
  }
  if (!stateInfo.isDirectory() || stateInfo.isSymbolicLink() || (stateInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório de estado local inválido ou com permissões amplas.');
  }
  let root: string;
  try { root = await realpath(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw inspectionError('Diretório de estado local não encontrado.', 'ENOENT');
    }
    throw new Error('Diretório de estado local inválido ou ilegível.');
  }
  if (root !== stateDirectory) throw new Error('Diretório de estado local resolve para outro caminho.');
  let runtime, runner, gates, reviews, runnerLocks, runtimeSessionLocks, taskLocks;
  try {
    [runtime, runner, gates, reviews, runnerLocks, runtimeSessionLocks, taskLocks] = await Promise.all([
      listRuntimeSessionRecords(root), listRunnerRunRecords(root), listGateCheckRecords(root), listReviewRecords(root),
      scanLockDirectory(root, 'runner-locks'), scanLockDirectory(root, 'runtime-locks'), scanLockDirectory(root, 'plans'),
    ]);
  } catch (error) {
    if (codedError(error)) throw new Error('Estado local não pôde ser inspecionado.');
    throw error;
  }
  // Frente 78 (GUB-005/GUB-017): cadeia de tentativas quebrada fecha também a
  // inspeção de recuperação — `doctor` degrada para não-inspecionado sem
  // emitir pendentes e `alerts` falha fechado, em vez de compor achados
  // sobre uma linhagem ilegítima.
  validateRuntimeAttemptChains(runtime);
  return { runtime, runner, gates, reviews, locks: [...runnerLocks, ...runtimeSessionLocks, ...taskLocks] };
}
