import { randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { listManagedWorktrees } from './worktree-manager.js';
import { StringDecoder } from 'node:string_decoder';
import {
  acquireRunnerLock,
  loadRunnerProfiles,
  normalizedAutomaticRetryPolicy,
  probeSandboxTools,
  runnerCommandFingerprint,
  runSandboxedCommand,
  type AutomaticRetryPolicy,
  type RunnerProfile,
  type RunnerResult,
  type RunnerResultStatus,
  type SandboxProbe,
  type SandboxTools,
} from './sandbox-runner.js';
import { verifyEventLedger } from './event-ledger.js';
import {
  acquireRuntimeSessionMutationLock,
  appendRuntimeSessionFinished,
  appendRuntimeSessionReconciled,
  appendRuntimeSessionStarted,
  auditRuntimeSessionReplay,
  createRuntimeAttemptId,
  createRuntimeDispatchIdentity,
  createRuntimeEffectScope,
  createRuntimeReconciliationHash,
  countAutomaticAttempts,
  GUBERN_RUNTIME_PROTOCOL,
  GUBERN_RUNTIME_PROTOCOL_V2,
  hasAttemptLineage,
  isRuntimeSessionTerminal,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  resolveRuntimeAttemptChain,
  validateRuntimeAttemptChains,
  RUNTIME_WORKING_DIRECTORY,
  runtimeAttemptNumber,
  runtimeSessionMutationLockExists,
  saveRuntimeSessionRecord,
  type AgentResultStatus,
  type DurableRuntimeSessionRecord,
  type RuntimeDispatchIdentity,
  type RuntimeAgentTask,
  type RuntimeReconciledEffect,
  type RuntimeSessionRecord,
  type RuntimeSessionRecordV2,
  type RuntimeSessionRecordV3,
  type RuntimeSessionRecordV4,
  type RuntimeSessionRecordV4Retry,
  type RuntimeSessionStatus,
} from './runtime-session.js';

export {
  auditRuntimeSessionReplay,
  createRuntimeAttemptId,
  GUBERN_RUNTIME_PROTOCOL,
  isRuntimeSessionTerminal,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  resolveRuntimeAttemptChain,
  runtimeAttemptNumber,
  validateRuntimeAttemptChains,
} from './runtime-session.js';
export type {
  AgentResultStatus,
  DurableRuntimeSessionRecord,
  RuntimeAgentTask,
  RuntimeSessionLimits,
  RuntimeSessionRecord,
  RuntimeSessionRecordV1,
  RuntimeSessionRecordV2,
  RuntimeSessionRecordV3,
  RuntimeSessionRecordV4,
  RuntimeSessionRecordV4Retry,
  RuntimeSessionStatus,
} from './runtime-session.js';

export { GUBERN_RUNTIME_PROTOCOL_V2 };

const MAX_PROTOCOL_LINE_BYTES = 64 * 1024;
const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface AgentUsage {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly estimated_cost?: number;
  readonly currency?: string;
  readonly runtime_seconds?: number;
}

export interface AgentCheck {
  readonly name: string;
  readonly status: 'passed' | 'failed' | 'skipped' | 'blocked';
  readonly details?: string;
}

export interface AgentArtifact {
  readonly kind: string;
  readonly uri: string;
  readonly sha256?: string;
}

export interface AgentResult {
  readonly task_id: string;
  readonly status: AgentResultStatus;
  readonly summary: string;
  readonly files_changed?: readonly string[];
  readonly checks: readonly AgentCheck[];
  readonly artifacts: readonly AgentArtifact[];
  readonly usage: AgentUsage;
  readonly approval_request_id?: string | null;
}

export type RuntimeEvent =
  | { readonly type: 'status'; readonly status: 'starting' | 'running' | 'waiting' }
  | { readonly type: 'text_delta'; readonly text: string }
  | { readonly type: 'tool'; readonly name: string; readonly status: 'started' | 'completed' | 'failed'; readonly effect_key?: string }
  | { readonly type: 'reconciliation'; readonly effects: readonly RuntimeReconciledEffect[] }
  | { readonly type: 'usage'; readonly usage: AgentUsage }
  | { readonly type: 'result'; readonly result: AgentResult; readonly effect_scope?: string; readonly effect_keys?: readonly string[] }
  | { readonly type: 'session_end'; readonly status: RuntimeSessionStatus; readonly duration_ms: number; readonly exit_code: number | null };

export interface RuntimeSessionHandle {
  readonly session_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly started_at: string;
  readonly dispatch_id: string;
  readonly request_sha256: string;
  readonly replayed: boolean;
  readonly state_directory: string;
}

export interface RuntimeStartOptions {
  readonly state_directory: string;
  readonly worktree_path: string;
  readonly profile: RunnerProfile;
  readonly task: RuntimeAgentTask;
  readonly plan_revision: string;
  /**
   * Prompt pronto do montador único (`src/execution-prompt.ts`), enviado como `task.prompt` só no
   * protocolo v2 e só se informado: workers anteriores ao 0.2.0 recusam o campo, então quem chama
   * só o passa para perfis cujo worker o suporta. Ausente, o worker monta o prompt (texto idêntico).
   */
  readonly prompt?: string;
}

export interface RuntimeRetryOptions extends RuntimeStartOptions {
  readonly confirm_process_stopped: string | undefined;
  readonly confirm_unknown_effects: string | undefined;
}

export interface RuntimeAutoRetryOptions extends RuntimeStartOptions {}

/**
 * Desfecho de `runtime auto-retry` (ADR-0030): tentativa criada/repetida, ou
 * resultado informativo sem escrita (não devido / orçamento esgotado). Perfil
 * v1, política ausente/inválida e ponta não interrupted são erros fail-closed.
 */
export type RuntimeAutoRetryResult =
  | { readonly outcome: 'attempt'; readonly handle: RuntimeSessionHandle }
  | {
    readonly outcome: 'not-due';
    readonly previous: DurableRuntimeSessionRecord;
    readonly due_at: string;
    readonly delay_seconds: number;
    readonly automatic_attempt_number: number;
    readonly max_automatic_attempts: number;
  }
  | {
    readonly outcome: 'exhausted';
    readonly previous: DurableRuntimeSessionRecord;
    readonly automatic_attempts: number;
    readonly max_automatic_attempts: number;
  };

export interface RuntimeAdapter {
  start(options: RuntimeStartOptions): Promise<RuntimeSessionHandle>;
  retry(previousSessionId: string, options: RuntimeRetryOptions): Promise<RuntimeSessionHandle>;
  autoRetry(previousSessionId: string, options: RuntimeAutoRetryOptions): Promise<RuntimeAutoRetryResult>;
  stream(handle: RuntimeSessionHandle): AsyncIterable<RuntimeEvent>;
  status(handle: RuntimeSessionHandle): Promise<RuntimeSessionRecord>;
  cancel(handle: RuntimeSessionHandle): Promise<RuntimeSessionRecord>;
}

export interface RuntimeExecutionOptions extends RuntimeStartOptions {
  readonly sandbox_tools: SandboxTools;
}

export interface RuntimeExecutionHost {
  execute(
    options: RuntimeExecutionOptions,
    requestLine: string,
    signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(value).every((key) => set.has(key));
}

function validText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength && !value.includes('\u0000');
}

function validNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validateUsage(value: unknown): AgentUsage {
  if (!isRecord(value) || !hasOnlyKeys(value, ['input_tokens', 'output_tokens', 'estimated_cost', 'currency', 'runtime_seconds'])) {
    throw new Error('Objeto usage inválido no protocolo gubern.runtime.v1.');
  }
  const result: {
    input_tokens?: number; output_tokens?: number; estimated_cost?: number;
    currency?: string; runtime_seconds?: number;
  } = {};
  for (const key of ['input_tokens', 'output_tokens', 'runtime_seconds'] as const) {
    const candidate = value[key];
    if (candidate !== undefined) {
      if (!Number.isSafeInteger(candidate) || !validNumber(candidate)) {
        throw new Error('Métrica inteira inválida no objeto usage.');
      }
      result[key] = candidate;
    }
  }
  if (value.estimated_cost !== undefined) {
    if (!validNumber(value.estimated_cost)) throw new Error('estimated_cost inválido no objeto usage.');
    result.estimated_cost = value.estimated_cost;
  }
  if (value.currency !== undefined) {
    if (typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency)) {
      throw new Error('currency inválida no objeto usage.');
    }
    result.currency = value.currency;
  }
  return result;
}

function safeWorkspacePath(value: unknown, label: string): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 1024
    || value.startsWith('/') || value.includes('\\') || value.includes('\u0000')) return false;
  const normalized = value.endsWith('/') ? value.slice(0, -1) : value;
  const segments = normalized.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
    && !/^[A-Za-z]:/.test(normalized);
}

function validateAgentResult(value: unknown, expectedTaskId: string): AgentResult {
  if (!isRecord(value)
    || !hasOnlyKeys(value, ['task_id', 'status', 'summary', 'files_changed', 'checks', 'artifacts', 'usage', 'approval_request_id'])
    || value.task_id !== expectedTaskId
    || !['succeeded', 'failed', 'blocked', 'cancelled', 'needs_approval'].includes(String(value.status))
    || !validText(value.summary, 4096)
    || !Array.isArray(value.checks) || value.checks.length > 256
    || !Array.isArray(value.artifacts) || value.artifacts.length > 256) {
    throw new Error('Resultado do agente inválido ou não corresponde à tarefa.');
  }
  let filesChanged: string[] | undefined;
  if (value.files_changed !== undefined) {
    if (!Array.isArray(value.files_changed) || value.files_changed.length > 500
      || value.files_changed.some((path) => !safeWorkspacePath(path, 'files_changed'))) {
      throw new Error('files_changed contém caminho inválido.');
    }
    filesChanged = [...value.files_changed] as string[];
  }
  const checks = value.checks.map((item) => {
    if (!isRecord(item) || !hasOnlyKeys(item, ['name', 'status', 'details'])
      || !validText(item.name, 128)
      || !['passed', 'failed', 'skipped', 'blocked'].includes(String(item.status))
      || (item.details !== undefined && !validText(item.details, 2048))) {
      throw new Error('Check inválido no resultado do agente.');
    }
    return {
      name: item.name,
      status: item.status as AgentCheck['status'],
      ...(item.details === undefined ? {} : { details: item.details as string }),
    };
  });
  const artifacts = value.artifacts.map((item) => {
    if (!isRecord(item) || !hasOnlyKeys(item, ['kind', 'uri', 'sha256'])
      || !validText(item.kind, 64) || !safeWorkspacePath(item.uri, 'artifact uri')
      || (item.sha256 !== undefined && (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256)))) {
      throw new Error('Artifact inválido no resultado do agente.');
    }
    return {
      kind: item.kind,
      uri: item.uri,
      ...(item.sha256 === undefined ? {} : { sha256: item.sha256 as string }),
    };
  });
  if (value.approval_request_id !== undefined
    && value.approval_request_id !== null
    && !validText(value.approval_request_id, 128)) {
    throw new Error('approval_request_id inválido.');
  }
  return {
    task_id: expectedTaskId,
    status: value.status as AgentResultStatus,
    summary: value.summary,
    ...(filesChanged === undefined ? {} : { files_changed: filesChanged }),
    checks,
    artifacts,
    usage: validateUsage(value.usage),
    ...(value.approval_request_id === undefined ? {} : { approval_request_id: value.approval_request_id as string | null }),
  };
}

const EFFECT_KEY_PATTERN = /^[a-f0-9]{64}$/;
const MAX_EFFECTS_PER_FRAME = 1024;

function parseEffectKeys(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_EFFECTS_PER_FRAME
    || value.some((item) => typeof item !== 'string' || !EFFECT_KEY_PATTERN.test(item))) {
    throw new Error('Lista de chaves de efeito inválida no protocolo gubern.runtime.v2.');
  }
  const keys = value as string[];
  if (new Set(keys).size !== keys.length) {
    throw new Error('Chave de efeito duplicada no protocolo gubern.runtime.v2.');
  }
  return [...keys];
}

function parseRuntimeEvent(value: unknown, taskId: string, protocolVersion: 1 | 2): RuntimeEvent {
  if (!isRecord(value) || typeof value.type !== 'string') throw new Error('Frame NDJSON inválido.');
  if (value.type === 'status' && hasOnlyKeys(value, ['type', 'status'])
    && ['starting', 'running', 'waiting'].includes(String(value.status))) {
    return { type: 'status', status: value.status as 'starting' | 'running' | 'waiting' };
  }
  if (value.type === 'text_delta' && hasOnlyKeys(value, ['type', 'text']) && validText(value.text, 16_384)) {
    return { type: 'text_delta', text: value.text };
  }
  if (value.type === 'tool' && validText(value.name, 128)
    && ['started', 'completed', 'failed'].includes(String(value.status))
    && (protocolVersion === 1
      ? hasOnlyKeys(value, ['type', 'name', 'status'])
      : hasOnlyKeys(value, ['type', 'name', 'status', 'effect_key'])
        && (value.effect_key === undefined
          || (typeof value.effect_key === 'string' && EFFECT_KEY_PATTERN.test(value.effect_key))))) {
    return {
      type: 'tool',
      name: value.name,
      status: value.status as 'started' | 'completed' | 'failed',
      ...(value.effect_key === undefined ? {} : { effect_key: value.effect_key as string }),
    };
  }
  if (protocolVersion === 2 && value.type === 'reconciliation' && hasOnlyKeys(value, ['type', 'effects'])
    && Array.isArray(value.effects) && value.effects.length <= MAX_EFFECTS_PER_FRAME) {
    const effects: RuntimeReconciledEffect[] = [];
    const seen = new Set<string>();
    for (const item of value.effects) {
      if (!isRecord(item) || !hasOnlyKeys(item, ['effect_key', 'outcome'])
        || typeof item.effect_key !== 'string' || !EFFECT_KEY_PATTERN.test(item.effect_key)
        || !['completed', 'failed', 'unknown'].includes(String(item.outcome))
        || seen.has(item.effect_key)) {
        throw new Error('Frame de reconciliação inválido no protocolo gubern.runtime.v2.');
      }
      seen.add(item.effect_key);
      effects.push({ effect_key: item.effect_key, outcome: item.outcome as RuntimeReconciledEffect['outcome'] });
    }
    return { type: 'reconciliation', effects };
  }
  if (value.type === 'usage' && hasOnlyKeys(value, ['type', 'usage'])) {
    return { type: 'usage', usage: validateUsage(value.usage) };
  }
  if (protocolVersion === 1 && value.type === 'result' && hasOnlyKeys(value, ['type', 'result'])) {
    return { type: 'result', result: validateAgentResult(value.result, taskId) };
  }
  if (protocolVersion === 2 && value.type === 'result'
    && hasOnlyKeys(value, ['type', 'result', 'effect_scope', 'effect_keys'])
    && typeof value.effect_scope === 'string' && EFFECT_KEY_PATTERN.test(value.effect_scope)) {
    return {
      type: 'result',
      result: validateAgentResult(value.result, taskId),
      effect_scope: value.effect_scope,
      effect_keys: parseEffectKeys(value.effect_keys),
    };
  }
  throw new Error('Evento não reconhecido ou campos não permitidos no protocolo gubern.runtime.v'
    + protocolVersion + '.');
}

class AsyncEventQueue<T> implements AsyncIterable<T>, AsyncIterator<T> {
  private readonly items: T[] = [];
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = [];
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value, done: false });
    else this.items.push(value);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.waiters.length > 0) this.waiters.shift()!({ value: undefined, done: true });
  }

  next(): Promise<IteratorResult<T>> {
    const item = this.items.shift();
    if (item !== undefined) return Promise.resolve({ value: item, done: false });
    if (this.closed) return Promise.resolve({ value: undefined, done: true });
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  [Symbol.asyncIterator](): AsyncIterator<T> { return this; }
}

interface ActiveRuntimeSession {
  readonly handle: RuntimeSessionHandle;
  readonly queue: AsyncEventQueue<RuntimeEvent>;
  readonly abortController: AbortController;
  readonly releaseLock: () => Promise<void>;
  readonly options: RuntimeExecutionOptions;
  record: DurableRuntimeSessionRecord;
  execution?: Promise<void>;
  result?: AgentResult;
  latestUsage: AgentUsage;
  protocolError?: Error;
  frameCount: number;
  readonly announcedEffectKeys: Set<string>;
  reconciliation?: { readonly effects: readonly RuntimeReconciledEffect[]; readonly reconciled_at: string };
}

function runtimeProtocolVersionOf(record: DurableRuntimeSessionRecord): 1 | 2 {
  return record.schema_version === 4 ? 2 : 1;
}

function profileProtocolVersion(profile: RunnerProfile): 1 | 2 {
  return profile.protocol_version ?? 1;
}

const AUTOMATIC_RETRY_BASE_DELAY_SECONDS = 30;
const AUTOMATIC_RETRY_MAX_DELAY_SECONDS = 900;

/** Atraso determinístico da k-ésima tentativa automática (ADR-0030 §4.4), sem jitter. */
export function automaticRetryDelaySeconds(ordinal: number): number {
  return Math.min(
    AUTOMATIC_RETRY_MAX_DELAY_SECONDS,
    AUTOMATIC_RETRY_BASE_DELAY_SECONDS * (2 ** (ordinal - 1)),
  );
}

function automaticRetryPoliciesMatch(left: RunnerProfile, right: RunnerProfile): boolean {
  try {
    return JSON.stringify(normalizedAutomaticRetryPolicy(left.automatic_retry) ?? null)
      === JSON.stringify(normalizedAutomaticRetryPolicy(right.automatic_retry) ?? null);
  } catch {
    return false;
  }
}

class SandboxRuntimeExecutionHost implements RuntimeExecutionHost {
  async execute(
    options: RuntimeExecutionOptions,
    requestLine: string,
    signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    return runSandboxedCommand(options.worktree_path, options.profile, options.sandbox_tools, {
      stdin_data: requestLine,
      on_stdout: onStdout,
      abort_signal: signal,
    });
  }
}

function validateTask(task: RuntimeAgentTask): void {
  if (!TASK_ID_PATTERN.test(task.task_id) || !WORKSPACE_ID_PATTERN.test(task.workspace_id)
    || !validText(task.objective, 20_000) || !task.objective.trim()
    || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(task.risk_level)
    || !Array.isArray(task.constraints) || task.constraints.length > 100
    || task.constraints.some((item) => !validText(item, 2048))
    || !Array.isArray(task.context_refs) || task.context_refs.length > 100
    || task.context_refs.some((item) => !safeWorkspacePath(item, 'context_ref'))
    || !Array.isArray(task.acceptance_criteria) || task.acceptance_criteria.length < 1
    || task.acceptance_criteria.length > 100
    || task.acceptance_criteria.some((item) => !validText(item, 2048) || !item.trim())
    || !validNumber(task.budget.max_estimated_cost)
    || !/^[A-Z]{3}$/.test(task.budget.currency)
    || !Number.isSafeInteger(task.budget.max_runtime_seconds)
    || task.budget.max_runtime_seconds < 1 || task.budget.max_runtime_seconds > 3600) {
    throw new Error('Task Envelope inválido para o Runtime Adapter.');
  }
}

function initialRecord(
  handle: RuntimeSessionHandle,
  options: RuntimeExecutionOptions,
): RuntimeSessionRecordV2 | RuntimeSessionRecordV4 {
  const limits = createRuntimeDispatchIdentity({
    task: options.task,
    plan_revision: options.plan_revision,
    profile: options.profile,
  }).limits;
  const common = {
    protocol: GUBERN_RUNTIME_PROTOCOL,
    session_id: handle.session_id,
    task_id: handle.task_id,
    workspace_id: handle.workspace_id,
    profile_id: handle.profile_id,
    command_sha256: runnerCommandFingerprint(options.profile),
    dispatch_id: handle.dispatch_id,
    request_sha256: handle.request_sha256,
    limits,
    status: 'starting' as const,
    started_at: handle.started_at,
  };
  if (profileProtocolVersion(options.profile) === 2) {
    return {
      ...common,
      schema_version: 4,
      protocol_version: 2,
      effect_scope: createRuntimeEffectScope({
        dispatch_id: handle.dispatch_id,
        request_sha256: handle.request_sha256,
      }),
      effect_attestation: 'none',
    };
  }
  return { ...common, schema_version: 2 };
}

function mapRunnerStatus(status: RunnerResultStatus): RuntimeSessionStatus {
  if (status === 'timed_out' || status === 'output_limit' || status === 'cancelled' || status === 'spawn_error') return status;
  return 'failed';
}

function handleFromRecord(record: DurableRuntimeSessionRecord, replayed: boolean, stateDirectory: string): RuntimeSessionHandle {
  return {
    session_id: record.session_id,
    task_id: record.task_id,
    workspace_id: record.workspace_id,
    profile_id: record.profile_id,
    started_at: record.started_at,
    dispatch_id: record.dispatch_id,
    request_sha256: record.request_sha256,
    replayed,
    state_directory: stateDirectory,
  };
}

/** Cadeia válida do dispatch; retorna a tentativa mais recente (ADR-0028 seção 6). */
async function findRuntimeDispatch(
  stateDirectory: string,
  taskId: string,
  dispatchId: string,
  requestSha256: string,
): Promise<DurableRuntimeSessionRecord | undefined> {
  const records = await listRuntimeSessionRecords(stateDirectory);
  if (records.some((record) => record.schema_version === 1 && record.task_id === taskId
    && !isRuntimeSessionTerminal(record))) {
    throw new Error('Existe uma Runtime Session v1 não final nesta tarefa; reconcilie-a manualmente antes do dispatch v2.');
  }
  const chain = resolveRuntimeAttemptChain(records, dispatchId);
  const latest = chain?.at(-1);
  if (latest && (latest.task_id !== taskId || latest.request_sha256 !== requestSha256)) {
    throw new Error('O dispatch_id já existe com outro fingerprint de request; novo dispatch bloqueado.');
  }
  return latest;
}

function withUsage<T extends DurableRuntimeSessionRecord>(record: T, usage: AgentUsage): T {
  return {
    ...record,
    ...(usage.input_tokens === undefined ? {} : { input_tokens: usage.input_tokens }),
    ...(usage.output_tokens === undefined ? {} : { output_tokens: usage.output_tokens }),
    ...(usage.estimated_cost === undefined ? {} : { estimated_cost: usage.estimated_cost }),
    ...(usage.currency === undefined ? {} : { currency: usage.currency }),
    ...(usage.runtime_seconds === undefined ? {} : { runtime_seconds: usage.runtime_seconds }),
  };
}

export class SandboxedNdjsonRuntimeAdapter implements RuntimeAdapter {
  private readonly sessions = new Map<string, ActiveRuntimeSession>();
  private readonly host: RuntimeExecutionHost;
  private readonly sandboxProbe: () => Promise<SandboxProbe>;
  private readonly now: () => string;

  constructor(
    host: RuntimeExecutionHost = new SandboxRuntimeExecutionHost(),
    sandboxProbe: () => Promise<SandboxProbe> = probeSandboxTools,
    now: () => string = () => new Date().toISOString(),
  ) {
    this.host = host;
    this.sandboxProbe = sandboxProbe;
    this.now = now;
  }

  private async validatedStartContext(options: RuntimeStartOptions): Promise<{
    readonly constrainedProfile: RunnerProfile;
    readonly identity: RuntimeDispatchIdentity;
  }> {
    validateTask(options.task);
    if (options.prompt !== undefined
      && (profileProtocolVersion(options.profile) !== 2 || !validText(options.prompt, 64 * 1024) || !options.prompt.trim())) {
      throw new Error('Prompt de execução inválido ou não suportado pelo protocolo do perfil.');
    }
    const stateRoot = await realpath(options.state_directory);
    const expectedWorktreePath = join(stateRoot, 'worktrees', options.task.workspace_id, options.task.task_id);
    if (options.worktree_path !== expectedWorktreePath) {
      throw new Error('Runtime Adapter aceita somente o worktree gerenciado exato da tarefa.');
    }
    const worktreeInfo = await lstat(expectedWorktreePath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink()
      || await realpath(expectedWorktreePath) !== expectedWorktreePath) {
      throw new Error('Worktree runtime inválido, ausente ou com link simbólico.');
    }
    const managedWorktrees = await listManagedWorktrees(options.state_directory);
    if (!managedWorktrees.some((item) => item.workspace_id === options.task.workspace_id
      && item.task_id === options.task.task_id && item.worktree_path === expectedWorktreePath)) {
      throw new Error('Worktree não possui metadados válidos do Worktree Manager.');
    }
    const profiles = await loadRunnerProfiles(options.state_directory);
    const approvedProfile = profiles.find((profile) => profile.id === options.profile.id);
    if (!approvedProfile
      || approvedProfile.executable !== options.profile.executable
      || JSON.stringify(approvedProfile.args) !== JSON.stringify(options.profile.args)
      || profileProtocolVersion(approvedProfile) !== profileProtocolVersion(options.profile)
      || !automaticRetryPoliciesMatch(approvedProfile, options.profile)
      || !Number.isSafeInteger(options.profile.timeout_seconds)
      || options.profile.timeout_seconds < 1
      || options.profile.timeout_seconds > approvedProfile.timeout_seconds
      || !Number.isSafeInteger(options.profile.cpu_seconds)
      || options.profile.cpu_seconds < 1
      || options.profile.cpu_seconds > approvedProfile.cpu_seconds
      || !Number.isSafeInteger(options.profile.memory_mb)
      || options.profile.memory_mb < 256
      || options.profile.memory_mb > approvedProfile.memory_mb
      || !Number.isSafeInteger(options.profile.process_limit)
      || options.profile.process_limit < 1
      || options.profile.process_limit > approvedProfile.process_limit
      || !Number.isSafeInteger(options.profile.file_size_mb)
      || options.profile.file_size_mb < 1
      || options.profile.file_size_mb > approvedProfile.file_size_mb
      || !Number.isSafeInteger(options.profile.max_output_bytes)
      || options.profile.max_output_bytes < 1024
      || options.profile.max_output_bytes > approvedProfile.max_output_bytes) {
      throw new Error('Perfil runtime não corresponde a um perfil autorizado ou tenta ampliar seus limites.');
    }
    const timeoutSeconds = Math.min(options.profile.timeout_seconds, options.task.budget.max_runtime_seconds);
    const constrainedProfile: RunnerProfile = {
      ...options.profile,
      timeout_seconds: timeoutSeconds,
      cpu_seconds: Math.min(options.profile.cpu_seconds, timeoutSeconds),
    };
    const identity = createRuntimeDispatchIdentity({
      task: options.task,
      plan_revision: options.plan_revision,
      profile: constrainedProfile,
    });
    return { constrainedProfile, identity };
  }

  async start(options: RuntimeStartOptions): Promise<RuntimeSessionHandle> {
    const { constrainedProfile, identity } = await this.validatedStartContext(options);
    const existing = await findRuntimeDispatch(
      options.state_directory, options.task.task_id, identity.dispatch_id, identity.request_sha256,
    );
    if (existing) {
      await auditRuntimeSessionReplay(options.state_directory, existing);
      return handleFromRecord(existing, true, options.state_directory);
    }

    await verifyEventLedger(options.state_directory);
    const releaseLock = await acquireRunnerLock(
      options.state_directory,
      options.task.workspace_id,
      options.task.task_id,
    );
    let session: ActiveRuntimeSession;
    try {
      const concurrent = await findRuntimeDispatch(
        options.state_directory, options.task.task_id, identity.dispatch_id, identity.request_sha256,
      );
      if (concurrent) {
        await auditRuntimeSessionReplay(options.state_directory, concurrent);
        await releaseLock();
        return handleFromRecord(concurrent, true, options.state_directory);
      }
      const sandbox = await this.sandboxProbe();
      if (!sandbox.available || !sandbox.tools) {
        throw new Error(sandbox.detail || 'Sandbox indisponível; Runtime Adapter falhou fechado.');
      }
      const executionOptions: RuntimeExecutionOptions = {
        ...options,
        profile: constrainedProfile,
        sandbox_tools: sandbox.tools,
      };
      const sessionId = randomUUID();
      const handle: RuntimeSessionHandle = {
        session_id: sessionId,
        task_id: options.task.task_id,
        workspace_id: options.task.workspace_id,
        profile_id: options.profile.id,
        started_at: this.now(),
        dispatch_id: identity.dispatch_id,
        request_sha256: identity.request_sha256,
        replayed: false,
        state_directory: options.state_directory,
      };
      session = {
        handle,
        queue: new AsyncEventQueue<RuntimeEvent>(),
        abortController: new AbortController(),
        releaseLock,
        options: executionOptions,
        record: initialRecord(handle, executionOptions),
        latestUsage: {},
        frameCount: 0,
        announcedEffectKeys: new Set<string>(),
      };
      this.sessions.set(sessionId, session);
      await saveRuntimeSessionRecord(executionOptions.state_directory, session.record);
      await appendRuntimeSessionStarted(executionOptions.state_directory, session.record);
    } catch (error) {
      if (session!) this.sessions.delete(session.handle.session_id);
      await releaseLock().catch(() => undefined);
      throw error;
    }

    return this.dispatchStartedSession(session);
  }

  async retry(previousSessionId: string, options: RuntimeRetryOptions): Promise<RuntimeSessionHandle> {
    if (options.confirm_process_stopped !== 'yes') {
      throw new Error('Retry exige --confirm-process-stopped yes após confirmar que o processo anterior terminou.');
    }
    if (options.confirm_unknown_effects !== 'yes') {
      throw new Error('Retry exige --confirm-unknown-effects yes para aceitar a repetição de efeitos anteriores desconhecidos.');
    }
    const { constrainedProfile, identity } = await this.validatedStartContext(options);
    const result = await this.createRetryAttempt({
      previousSessionId, options, constrainedProfile, identity, automatic: false,
    });
    if (result.outcome !== 'attempt') {
      throw new Error('Resultado inesperado do retry manual; nenhuma nova sessão foi criada por este caminho.');
    }
    return result.handle;
  }

  async autoRetry(
    previousSessionId: string,
    options: RuntimeAutoRetryOptions,
  ): Promise<RuntimeAutoRetryResult> {
    const { constrainedProfile, identity } = await this.validatedStartContext(options);
    return this.createRetryAttempt({
      previousSessionId, options, constrainedProfile, identity, automatic: true,
    });
  }

  private async createRetryAttempt(input: {
    readonly previousSessionId: string;
    readonly options: RuntimeStartOptions;
    readonly constrainedProfile: RunnerProfile;
    readonly identity: RuntimeDispatchIdentity;
    readonly automatic: boolean;
  }): Promise<RuntimeAutoRetryResult> {
    const { previousSessionId, constrainedProfile, identity } = input;
    const options = input.options;
    const stateDirectory = options.state_directory;
    const ineligible = (record: DurableRuntimeSessionRecord): string => !isRuntimeSessionTerminal(record)
      ? 'Runtime Session anterior não está interrupted; após confirmar o término, use gubern runtime recover '
        + record.session_id + ' --confirm-process-stopped yes.'
      : 'Runtime Session anterior possui terminal conhecido (' + record.status + ') e não é retryable.';
    const fingerprintMatches = (record: DurableRuntimeSessionRecord): boolean =>
      record.dispatch_id === identity.dispatch_id && record.request_sha256 === identity.request_sha256
      && record.task_id === options.task.task_id;
    const resolvePrevious = async (): Promise<{
      readonly previous: DurableRuntimeSessionRecord;
      readonly chain: readonly DurableRuntimeSessionRecord[];
    }> => {
      const persisted = await readRuntimeSessionRecord(stateDirectory, previousSessionId);
      if (persisted.schema_version === 1) {
        throw new Error('Somente Runtime Sessions v2/v3/v4 interrupted são retryable; sessão v1 exige reconciliação manual.');
      }
      const chain = resolveRuntimeAttemptChain(
        await listRuntimeSessionRecords(stateDirectory), persisted.dispatch_id,
      );
      const previous = chain?.find((record) => record.session_id === previousSessionId);
      if (!chain || !previous) {
        throw new Error('Cadeia de tentativas de Runtime Session inválida para este dispatch; nenhuma nova sessão foi criada.');
      }
      return { previous, chain };
    };
    let { previous, chain } = await resolvePrevious();
    if (!fingerprintMatches(previous)) {
      throw new Error('O fingerprint do retry diverge da Runtime Session anterior; novo dispatch bloqueado.');
    }
    const existingAttempt = chain.find((record) => hasAttemptLineage(record)
      && record.retry_of_session_id === previous.session_id);
    if (existingAttempt) {
      if (input.automatic
        && !(existingAttempt.schema_version === 4 && 'retry_trigger' in existingAttempt
          && existingAttempt.retry_trigger === 'automatic')) {
        const tip = chain.at(-1)!;
        throw new Error('Já existe uma tentativa manual criada a partir desta sessão; o retry automático não cria outra a partir dela. '
          + 'Invoque runtime auto-retry na ponta ' + tip.session_id + ' se ela estiver interrupted.');
      }
      await auditRuntimeSessionReplay(stateDirectory, existingAttempt);
      return { outcome: 'attempt', handle: handleFromRecord(existingAttempt, true, stateDirectory) };
    }
    if (previous.status !== 'interrupted') throw new Error(ineligible(previous));
    let automaticPolicy: AutomaticRetryPolicy | undefined;
    let automaticInfo: { readonly ordinal: number; readonly budget: number } | undefined;
    if (input.automatic) {
      if (profileProtocolVersion(constrainedProfile) !== 2) {
        throw new Error('Retry automático exige um perfil gubern.runtime.v2; perfis v1 permanecem somente com o retry manual.');
      }
      try {
        automaticPolicy = normalizedAutomaticRetryPolicy(constrainedProfile.automatic_retry);
      } catch {
        throw new Error('Política de retry automático inválida para este perfil; nenhuma nova sessão foi criada.');
      }
      if (!automaticPolicy) {
        throw new Error('Retry automático desabilitado para este perfil (sem bloco automatic_retry); use o runtime retry manual.');
      }
      const automaticAttempts = countAutomaticAttempts(chain);
      if (automaticAttempts >= automaticPolicy.max_automatic_attempts) {
        return {
          outcome: 'exhausted',
          previous,
          automatic_attempts: automaticAttempts,
          max_automatic_attempts: automaticPolicy.max_automatic_attempts,
        };
      }
      const recoveredMs = Date.parse(previous.recovered_at ?? '');
      if (!Number.isFinite(recoveredMs)) {
        throw new Error(ineligible(previous));
      }
      const ordinal = automaticAttempts + 1;
      const delaySeconds = automaticRetryDelaySeconds(ordinal);
      const dueMs = recoveredMs + delaySeconds * 1000;
      if (Date.parse(this.now()) < dueMs) {
        return {
          outcome: 'not-due',
          previous,
          due_at: new Date(dueMs).toISOString(),
          delay_seconds: delaySeconds,
          automatic_attempt_number: ordinal,
          max_automatic_attempts: automaticPolicy.max_automatic_attempts,
        };
      }
      automaticInfo = { ordinal, budget: automaticPolicy.max_automatic_attempts };
    }
    await verifyEventLedger(stateDirectory);
    if (await runtimeSessionMutationLockExists(stateDirectory, previous.session_id)) {
      throw new Error('Existe um lock de mutação residual para a Runtime Session anterior; inspecione o resíduo manualmente.');
    }
    const releaseLock = await acquireRunnerLock(
      stateDirectory,
      options.task.workspace_id,
      options.task.task_id,
    );
    let session: ActiveRuntimeSession;
    try {
      const reread = await resolvePrevious();
      previous = reread.previous;
      chain = reread.chain;
      if (!fingerprintMatches(previous)) {
        throw new Error('O fingerprint do retry diverge da Runtime Session anterior; novo dispatch bloqueado.');
      }
      const concurrent = chain.find((record) => hasAttemptLineage(record)
        && record.retry_of_session_id === previous.session_id);
      if (concurrent) {
        if (input.automatic
          && !(concurrent.schema_version === 4 && 'retry_trigger' in concurrent
            && concurrent.retry_trigger === 'automatic')) {
          const tip = chain.at(-1)!;
          throw new Error('Já existe uma tentativa manual criada a partir desta sessão; o retry automático não cria outra a partir dela. '
            + 'Invoque runtime auto-retry na ponta ' + tip.session_id + ' se ela estiver interrupted.');
        }
        await auditRuntimeSessionReplay(stateDirectory, concurrent);
        await releaseLock();
        return { outcome: 'attempt', handle: handleFromRecord(concurrent, true, stateDirectory) };
      }
      if (previous.status !== 'interrupted') throw new Error(ineligible(previous));
      if (input.automatic) {
        const policy = automaticPolicy!;
        const automaticAttempts = countAutomaticAttempts(chain);
        if (automaticAttempts >= policy.max_automatic_attempts) {
          await releaseLock();
          return {
            outcome: 'exhausted',
            previous,
            automatic_attempts: automaticAttempts,
            max_automatic_attempts: policy.max_automatic_attempts,
          };
        }
        const recoveredMs = Date.parse(previous.recovered_at ?? '');
        if (!Number.isFinite(recoveredMs)) throw new Error(ineligible(previous));
        const ordinal = automaticAttempts + 1;
        const delaySeconds = automaticRetryDelaySeconds(ordinal);
        const dueMs = recoveredMs + delaySeconds * 1000;
        if (Date.parse(this.now()) < dueMs) {
          await releaseLock();
          return {
            outcome: 'not-due',
            previous,
            due_at: new Date(dueMs).toISOString(),
            delay_seconds: delaySeconds,
            automatic_attempt_number: ordinal,
            max_automatic_attempts: policy.max_automatic_attempts,
          };
        }
        automaticInfo = { ordinal, budget: policy.max_automatic_attempts };
      }
      const sandbox = await this.sandboxProbe();
      if (!sandbox.available || !sandbox.tools) {
        throw new Error(sandbox.detail || 'Sandbox indisponível; Runtime Adapter falhou fechado.');
      }
      const executionOptions: RuntimeExecutionOptions = {
        ...options,
        profile: constrainedProfile,
        sandbox_tools: sandbox.tools,
      };
      const sessionId = randomUUID();
      const handle: RuntimeSessionHandle = {
        session_id: sessionId,
        task_id: options.task.task_id,
        workspace_id: options.task.workspace_id,
        profile_id: options.profile.id,
        started_at: this.now(),
        dispatch_id: previous.dispatch_id,
        request_sha256: previous.request_sha256,
        replayed: false,
        state_directory: stateDirectory,
      };
      const lineage = {
        attempt_id: createRuntimeAttemptId({
          dispatch_id: previous.dispatch_id,
          retry_of_session_id: previous.session_id,
          request_sha256: previous.request_sha256,
        }),
        attempt_number: runtimeAttemptNumber(previous) + 1,
        retry_of_session_id: previous.session_id,
      };
      const record: DurableRuntimeSessionRecord = profileProtocolVersion(constrainedProfile) === 2
        ? {
          schema_version: 4,
          protocol_version: 2,
          effect_scope: createRuntimeEffectScope({
            dispatch_id: previous.dispatch_id,
            request_sha256: previous.request_sha256,
          }),
          effect_attestation: 'none',
          protocol: GUBERN_RUNTIME_PROTOCOL,
          session_id: sessionId,
          task_id: options.task.task_id,
          workspace_id: options.task.workspace_id,
          profile_id: options.profile.id,
          command_sha256: runnerCommandFingerprint(constrainedProfile),
          dispatch_id: previous.dispatch_id,
          request_sha256: previous.request_sha256,
          limits: identity.limits,
          ...lineage,
          ...(automaticInfo
            ? {
              retry_trigger: 'automatic' as const,
              automatic_attempt_number: automaticInfo.ordinal,
              automatic_retry_budget: automaticInfo.budget,
            }
            : {}),
          status: 'starting',
          started_at: handle.started_at,
        }
        : {
          schema_version: 3,
          protocol: GUBERN_RUNTIME_PROTOCOL,
          session_id: sessionId,
          task_id: options.task.task_id,
          workspace_id: options.task.workspace_id,
          profile_id: options.profile.id,
          command_sha256: runnerCommandFingerprint(constrainedProfile),
          dispatch_id: previous.dispatch_id,
          request_sha256: previous.request_sha256,
          limits: identity.limits,
          ...lineage,
          status: 'starting',
          started_at: handle.started_at,
        };
      session = {
        handle,
        queue: new AsyncEventQueue<RuntimeEvent>(),
        abortController: new AbortController(),
        releaseLock,
        options: executionOptions,
        record,
        latestUsage: {},
        frameCount: 0,
        announcedEffectKeys: new Set<string>(),
      };
      this.sessions.set(sessionId, session);
      await saveRuntimeSessionRecord(stateDirectory, record);
      await appendRuntimeSessionStarted(stateDirectory, record);
    } catch (error) {
      if (session!) this.sessions.delete(session.handle.session_id);
      await releaseLock().catch(() => undefined);
      throw error;
    }
    return { outcome: 'attempt', handle: await this.dispatchStartedSession(session) };
  }

  private async dispatchStartedSession(session: ActiveRuntimeSession): Promise<RuntimeSessionHandle> {
    const task = session.options.task;
    const isV2 = session.record.schema_version === 4;
    const request = {
      protocol: isV2 ? GUBERN_RUNTIME_PROTOCOL_V2 : GUBERN_RUNTIME_PROTOCOL,
      type: 'start',
      session_id: session.handle.session_id,
      ...(isV2 && session.record.schema_version === 4
        ? {
          dispatch_id: session.record.dispatch_id,
          attempt_number: runtimeAttemptNumber(session.record),
          effect_scope: session.record.effect_scope,
          ...(hasAttemptLineage(session.record) ? { attempt_id: session.record.attempt_id } : {}),
        }
        : {}),
      task: {
        task_id: task.task_id,
        workspace_id: task.workspace_id,
        objective: task.objective,
        constraints: task.constraints,
        context_refs: task.context_refs,
        acceptance_criteria: task.acceptance_criteria,
        risk_level: task.risk_level,
        budget: task.budget,
        working_directory: RUNTIME_WORKING_DIRECTORY,
        ...(isV2 && session.options.prompt !== undefined ? { prompt: session.options.prompt } : {}),
      },
    };
    const requestLine = JSON.stringify(request) + '\n';
    if (Buffer.byteLength(requestLine, 'utf8') > 256 * 1024) {
      await this.finish(session, {
        status: 'protocol_error', exit_code: null, duration_ms: 0, runner_status: 'failed',
      });
      throw new Error('Task Envelope serializado excede 256 KiB.');
    }
    session.execution = this.executeSession(session, requestLine);
    return session.handle;
  }

  stream(handle: RuntimeSessionHandle): AsyncIterable<RuntimeEvent> {
    const active = this.sessions.get(handle.session_id);
    if (active) return this.getSession(handle).queue;
    if (handle.replayed) {
      const queue = new AsyncEventQueue<RuntimeEvent>();
      queue.close();
      return queue;
    }
    throw new Error('Runtime Session não pertence a esta instância do adapter.');
  }

  async status(handle: RuntimeSessionHandle): Promise<RuntimeSessionRecord> {
    const active = this.sessions.get(handle.session_id);
    if (active) return { ...this.getSession(handle).record };
    if (!handle.replayed) throw new Error('Runtime Session não pertence a esta instância do adapter.');
    const persisted = await readRuntimeSessionRecord(handle.state_directory, handle.session_id);
    if (persisted.schema_version === 1 || persisted.task_id !== handle.task_id
      || persisted.workspace_id !== handle.workspace_id || persisted.profile_id !== handle.profile_id
      || persisted.dispatch_id !== handle.dispatch_id || persisted.request_sha256 !== handle.request_sha256) {
      throw new Error('Runtime Session persistida não corresponde ao handle de replay.');
    }
    return persisted;
  }

  async cancel(handle: RuntimeSessionHandle): Promise<RuntimeSessionRecord> {
    if (handle.replayed && !this.sessions.has(handle.session_id)) {
      const record = await this.status(handle);
      if (isRuntimeSessionTerminal(record)) return record;
      throw new Error('Uma sessão não final de replay exige recuperação explícita, não cancelamento pela nova instância.');
    }
    const session = this.getSession(handle);
    if (!isRuntimeSessionTerminal(session.record)) {
      session.abortController.abort();
      await session.execution;
    }
    return { ...session.record };
  }

  private getSession(handle: RuntimeSessionHandle): ActiveRuntimeSession {
    const session = this.sessions.get(handle.session_id);
    if (!session || session.handle.task_id !== handle.task_id || session.handle.workspace_id !== handle.workspace_id) {
      throw new Error('Runtime Session não pertence a esta instância do adapter.');
    }
    return session;
  }

  private executeSession(session: ActiveRuntimeSession, requestLine: string): Promise<void> {
    let buffered = '';
    const decoder = new StringDecoder('utf8');
    let eventCount = 0;
    const protocolVersion = runtimeProtocolVersionOf(session.record);
    const validateEffectState = (event: RuntimeEvent, frameIndex: number): void => {
      if (protocolVersion !== 2) return;
      const isRetry = hasAttemptLineage(session.record);
      if (event.type === 'reconciliation') {
        if (!isRetry || frameIndex !== 0 || session.reconciliation !== undefined) {
          throw new Error('Frame de reconciliação fora do início de uma tentativa v2 de retry.');
        }
        session.reconciliation = { effects: event.effects, reconciled_at: this.now() };
        if (session.record.schema_version === 4 && 'retry_trigger' in session.record
          && session.record.retry_trigger === 'automatic'
          && event.effects.some((effect) => effect.outcome === 'unknown')) {
          throw new Error('Retry automático bloqueado: reconciliação com efeitos unknown; nenhum efeito foi aceito.');
        }
        return;
      }
      if (isRetry && frameIndex === 0) {
        throw new Error('Tentativa v2 de retry sem reconciliação como primeiro frame.');
      }
      if (event.type === 'tool' && event.effect_key !== undefined) {
        if (session.announcedEffectKeys.has(event.effect_key)) {
          throw new Error('Chave de efeito duplicada na mesma sessão.');
        }
        const outcome = session.reconciliation?.effects.find((effect) => effect.effect_key === event.effect_key)?.outcome;
        if (outcome === 'completed' || outcome === 'unknown') {
          throw new Error('Efeito já reconciliado como ' + outcome + ' não pode ser reexecutado.');
        }
        session.announcedEffectKeys.add(event.effect_key);
      }
      if (event.type === 'result') {
        const scope = session.record.schema_version === 4 ? session.record.effect_scope : undefined;
        if (event.effect_scope === undefined || event.effect_scope !== scope || event.effect_keys === undefined) {
          throw new Error('Eco de escopo de efeitos divergente ou ausente no resultado v2.');
        }
        const reconciled = new Map((session.reconciliation?.effects ?? []).map((effect) => [effect.effect_key, effect.outcome]));
        for (const key of event.effect_keys) {
          if (!session.announcedEffectKeys.has(key) && !reconciled.has(key)) {
            throw new Error('Resultado v2 lista chave de efeito não anunciada nem reconciliada.');
          }
        }
        for (const [key, outcome] of reconciled) {
          if (outcome === 'completed' && !event.effect_keys.includes(key)) {
            throw new Error('Resultado v2 omite efeito reconciliado como concluído.');
          }
        }
      }
    };
    const onStdout = (chunk: Buffer): void => {
      if (session.protocolError) return;
      buffered += decoder.write(chunk);
      if (Buffer.byteLength(buffered, 'utf8') > MAX_PROTOCOL_LINE_BYTES && !buffered.includes('\n')) {
        session.protocolError = new Error('Frame NDJSON excede 64 KiB.');
        session.abortController.abort();
        return;
      }
      let newline = buffered.indexOf('\n');
      while (newline >= 0) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (line.length > 0) {
          try {
            if (Buffer.byteLength(line, 'utf8') > MAX_PROTOCOL_LINE_BYTES) throw new Error('Frame NDJSON excede 64 KiB.');
            eventCount += 1;
            if (eventCount > 10_000) throw new Error('Runtime excedeu 10 mil eventos.');
            if (session.result) throw new Error('O worker enviou um evento após o resultado final.');
            const frameIndex = session.frameCount;
            session.frameCount += 1;
            const event = parseRuntimeEvent(JSON.parse(line) as unknown, session.handle.task_id, protocolVersion);
            validateEffectState(event, frameIndex);
            if (event.type === 'status') {
              if (event.status === 'running' || event.status === 'waiting') {
                session.record = { ...session.record, status: event.status };
              }
            } else if (event.type === 'usage') {
              session.latestUsage = { ...session.latestUsage, ...event.usage };
              session.record = withUsage(session.record, session.latestUsage);
            } else if (event.type === 'result') {
              if (session.result) throw new Error('Runtime enviou mais de um evento result.');
              session.result = event.result;
              session.record = { ...session.record, result_status: event.result.status };
              session.latestUsage = { ...session.latestUsage, ...event.result.usage };
              session.record = withUsage(session.record, session.latestUsage);
            }
            session.queue.push(event);
          } catch (error) {
            session.protocolError = error instanceof Error ? error : new Error('Frame NDJSON inválido.');
            session.abortController.abort();
            return;
          }
        }
        newline = buffered.indexOf('\n');
      }
    };

    return Promise.resolve()
      .then(() => this.host.execute(session.options, requestLine, session.abortController.signal, onStdout))
      .then(async (runnerResult) => {
        buffered += decoder.end();
        if (buffered.trim()) {
          session.protocolError ??= new Error('O worker terminou com um frame NDJSON sem newline final.');
        }
        let status: RuntimeSessionStatus;
        if (session.protocolError) status = 'protocol_error';
        else if (runnerResult.status !== 'completed') status = mapRunnerStatus(runnerResult.status);
        else if (!session.result) status = 'protocol_error';
        else if (session.result.status === 'succeeded' && runnerResult.exit_code !== 0) status = 'failed';
        else status = session.result.status === 'succeeded' ? 'succeeded'
          : session.result.status === 'failed' ? 'failed'
            : session.result.status === 'blocked' ? 'blocked'
              : session.result.status === 'cancelled' ? 'cancelled' : 'needs_approval';
        await this.finish(session, {
          status,
          exit_code: runnerResult.exit_code,
          duration_ms: runnerResult.duration_ms,
          runner_status: runnerResult.status,
        });
      })
      .catch(async (error: unknown) => {
        const wasCancelled = session.abortController.signal.aborted;
        const status: RuntimeSessionStatus = session.protocolError ? 'protocol_error'
          : wasCancelled ? 'cancelled' : 'spawn_error';
        session.queue.push({ type: 'text_delta', text: 'Runtime adapter error: '
          + (error instanceof Error ? error.message.slice(0, 500) : 'erro de execução') + '\\n' });
        await this.finish(session, {
          status,
          exit_code: null,
          duration_ms: 0,
          runner_status: wasCancelled ? 'cancelled' : 'spawn_error',
        });
      });
  }

  private async finish(
    session: ActiveRuntimeSession,
    result: { status: RuntimeSessionStatus; exit_code: number | null; duration_ms: number; runner_status: RunnerResultStatus },
  ): Promise<void> {
    const stateDirectory = session.options.state_directory;
    let releaseMutation: (() => Promise<void>) | undefined;
    let authoritative: DurableRuntimeSessionRecord | undefined;
    const warn = (message: string, error: unknown): void => {
      session.queue.push({ type: 'text_delta', text: message
        + (error instanceof Error ? error.message.slice(0, 300) : 'erro local') + '\n' });
    };
    const matchesSession = (record: DurableRuntimeSessionRecord): boolean => record.session_id === session.handle.session_id
      && record.dispatch_id === session.handle.dispatch_id && record.request_sha256 === session.handle.request_sha256
      && record.task_id === session.handle.task_id && record.workspace_id === session.handle.workspace_id
      && (session.record.schema_version !== 4
        || (record.schema_version === 4 && record.effect_scope === session.record.effect_scope));
    const matchesResult = (record: DurableRuntimeSessionRecord): boolean => record.status === result.status
      && record.duration_ms === result.duration_ms && record.exit_code === result.exit_code
      && record.runner_status === result.runner_status;
    try {
      releaseMutation = await acquireRuntimeSessionMutationLock(stateDirectory, session.record, 'finish');
      const persisted = await readRuntimeSessionRecord(stateDirectory, session.handle.session_id);
      if (persisted.schema_version === 1 || !matchesSession(persisted)) {
        throw new Error('Runtime Session mudou de identidade antes da finalização.');
      }
      if (isRuntimeSessionTerminal(persisted)) {
        authoritative = persisted;
      } else {
        let candidate: DurableRuntimeSessionRecord = {
          ...session.record,
          status: result.status,
          finished_at: this.now(),
          duration_ms: result.duration_ms,
          exit_code: result.exit_code,
          runner_status: result.runner_status,
        };
        if (candidate.schema_version === 4 && hasAttemptLineage(candidate) && session.reconciliation !== undefined) {
          const effects = session.reconciliation.effects;
          candidate = {
            ...(candidate as RuntimeSessionRecordV4Retry),
            reconciliation_summary: {
              completed_count: effects.filter((effect) => effect.outcome === 'completed').length,
              failed_count: effects.filter((effect) => effect.outcome === 'failed').length,
              unknown_count: effects.filter((effect) => effect.outcome === 'unknown').length,
              reconciliation_sha256: createRuntimeReconciliationHash({
                dispatch_id: candidate.dispatch_id,
                effect_scope: candidate.effect_scope,
                effects,
              }),
              reconciled_at: session.reconciliation.reconciled_at,
            },
            effect_attestation: session.result !== undefined ? 'contract worker' : 'none',
          };
        }
        try {
          await saveRuntimeSessionRecord(stateDirectory, candidate);
        } catch (error) {
          warn('Aviso: escrita final incerta; o registro será relido antes de qualquer auditoria: ', error);
        }
        const reread = await readRuntimeSessionRecord(stateDirectory, session.handle.session_id).catch(() => undefined);
        if (reread && reread.schema_version !== 1 && matchesSession(reread)
          && (reread.status === 'interrupted' || matchesResult(reread))) {
          authoritative = reread;
        } else if (reread && reread.schema_version !== 1 && matchesSession(reread)) {
          session.record = reread;
        }
      }
      if (authoritative) {
        session.record = authoritative;
        if (authoritative.status !== 'interrupted') {
          if (authoritative.schema_version === 4 && hasAttemptLineage(authoritative)
            && authoritative.reconciliation_summary !== undefined) {
            try { await appendRuntimeSessionReconciled(stateDirectory, authoritative); }
            catch (error) { warn('Aviso: auditoria da reconciliação está pendente; repita o comando para repará-la: ', error); }
          }
          try { await appendRuntimeSessionFinished(stateDirectory, authoritative); }
          catch (error) { warn('Aviso: auditoria do término está pendente; repita o comando para repará-la: ', error); }
        }
      }
    } catch (error) {
      warn('Aviso: finalização bloqueada pelo fence ou por I/O; nenhum terminal foi presumido: ', error);
      const persisted = await readRuntimeSessionRecord(stateDirectory, session.handle.session_id).catch(() => undefined);
      if (persisted && persisted.schema_version !== 1 && matchesSession(persisted)) session.record = persisted;
    } finally {
      if (releaseMutation) {
        await releaseMutation().catch((error) => warn('Aviso: lock de mutação não removido automaticamente: ', error));
      }
      await session.releaseLock().catch((error) => {
        warn('Aviso: lock runtime não removido automaticamente: ', error);
      });
    }
    session.queue.push({
      type: 'session_end',
      status: session.record.status,
      duration_ms: session.record.duration_ms ?? 0,
      exit_code: session.record.exit_code ?? null,
    });
    session.queue.close();
  }
}
