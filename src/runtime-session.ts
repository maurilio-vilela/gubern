import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import { appendLedgerEvent, verifyEventLedger, type LedgerPayloadValue } from './event-ledger.js';
import { readPrivateJsonRecords } from './local-records.js';
import { runnerCommandFingerprint, type RunnerProfile, type RunnerResultStatus } from './sandbox-runner.js';

export const GUBERN_RUNTIME_PROTOCOL = 'gubern.runtime.v1' as const;
export const GUBERN_RUNTIME_PROTOCOL_V2 = 'gubern.runtime.v2' as const;
export const RUNTIME_WORKING_DIRECTORY = '/workspace' as const;
const MAX_SESSION_RECORD_BYTES = 64 * 1024;
const MAX_MUTATION_LOCK_BYTES = 16 * 1024;
const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const NONTERMINAL_STATUSES = new Set(['starting', 'running', 'waiting']);

export type AgentResultStatus = 'succeeded' | 'failed' | 'blocked' | 'cancelled' | 'needs_approval';
export type RuntimeSessionStatus =
  | 'starting' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'blocked' | 'needs_approval'
  | 'cancelled' | 'timed_out' | 'output_limit' | 'spawn_error' | 'protocol_error' | 'interrupted';
export type LegacyRuntimeSessionStatus = Exclude<RuntimeSessionStatus, 'interrupted'>;

export interface RuntimeAgentTask {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly objective: string;
  readonly constraints: readonly string[];
  readonly context_refs: readonly string[];
  readonly acceptance_criteria: readonly string[];
  readonly risk_level: 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
  readonly budget: {
    readonly max_estimated_cost: number;
    readonly currency: string;
    readonly max_runtime_seconds: number;
  };
}

export interface RuntimeSessionLimits {
  readonly timeout_seconds: number;
  readonly cpu_seconds: number;
  readonly memory_mb: number;
  readonly process_limit: number;
  readonly file_size_mb: number;
  readonly max_output_bytes: number;
}

interface RuntimeSessionRecordBase {
  readonly protocol: typeof GUBERN_RUNTIME_PROTOCOL;
  readonly session_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly command_sha256: string;
  readonly started_at: string;
  readonly finished_at?: string;
  readonly duration_ms?: number;
  readonly exit_code?: number | null;
  readonly runner_status?: RunnerResultStatus;
  readonly result_status?: AgentResultStatus;
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly estimated_cost?: number;
  readonly currency?: string;
  readonly runtime_seconds?: number;
}

export interface RuntimeSessionRecordV1 extends RuntimeSessionRecordBase {
  readonly schema_version: 1;
  readonly status: LegacyRuntimeSessionStatus;
}

export interface RuntimeSessionRecordV2 extends RuntimeSessionRecordBase {
  readonly schema_version: 2;
  readonly dispatch_id: string;
  readonly request_sha256: string;
  readonly limits: RuntimeSessionLimits;
  readonly status: RuntimeSessionStatus;
  readonly recovered_at?: string;
  readonly recovery_reason?: 'operator_confirmed_process_stopped';
}

export interface RuntimeSessionRecordV3 extends RuntimeSessionRecordBase {
  readonly schema_version: 3;
  readonly dispatch_id: string;
  readonly request_sha256: string;
  readonly limits: RuntimeSessionLimits;
  readonly status: RuntimeSessionStatus;
  readonly recovered_at?: string;
  readonly recovery_reason?: 'operator_confirmed_process_stopped';
  readonly attempt_id: string;
  readonly attempt_number: number;
  readonly retry_of_session_id: string;
}

export type RuntimeEffectAttestation = 'none' | 'contract worker';

export type RuntimeEffectOutcome = 'completed' | 'failed' | 'unknown';

export interface RuntimeReconciledEffect {
  readonly effect_key: string;
  readonly outcome: RuntimeEffectOutcome;
}

/** Resumo metadata-only da reconciliação de uma tentativa v4 de retry (docs/39 seção 4.4). */
export interface RuntimeReconciliationSummary {
  readonly completed_count: number;
  readonly failed_count: number;
  readonly unknown_count: number;
  readonly reconciliation_sha256: string;
  readonly reconciled_at: string;
}

interface RuntimeSessionRecordV4Fields extends RuntimeSessionRecordBase {
  readonly protocol_version: 2;
  readonly effect_scope: string;
  readonly effect_attestation: RuntimeEffectAttestation;
}

/** Sessão base despachada sob perfil v2: tentativa implícita 1, sem linhagem de retry (docs/39 seção 5.2). */
export interface RuntimeSessionRecordV4 extends RuntimeSessionRecordV4Fields {
  readonly schema_version: 4;
  readonly dispatch_id: string;
  readonly request_sha256: string;
  readonly limits: RuntimeSessionLimits;
  readonly status: RuntimeSessionStatus;
  readonly recovered_at?: string;
  readonly recovery_reason?: 'operator_confirmed_process_stopped';
}

/** Retry despachado sob perfil v2: forma v3 acrescida de protocolo v2/escopo (docs/39 seção 5.2). */
export interface RuntimeSessionRecordV4Retry extends RuntimeSessionRecordV4Fields {
  readonly schema_version: 4;
  readonly dispatch_id: string;
  readonly request_sha256: string;
  readonly limits: RuntimeSessionLimits;
  readonly status: RuntimeSessionStatus;
  readonly recovered_at?: string;
  readonly recovery_reason?: 'operator_confirmed_process_stopped';
  readonly attempt_id: string;
  readonly attempt_number: number;
  readonly retry_of_session_id: string;
  readonly reconciliation_summary?: RuntimeReconciliationSummary;
  /** Origem automática (ADR-0030): presente somente em retry criado por `runtime auto-retry`, sempre como trio consistente. */
  readonly retry_trigger?: 'automatic';
  readonly automatic_attempt_number?: number;
  readonly automatic_retry_budget?: number;
}

export type RuntimeSessionRecord = RuntimeSessionRecordV1 | RuntimeSessionRecordV2 | RuntimeSessionRecordV3
  | RuntimeSessionRecordV4 | RuntimeSessionRecordV4Retry;

/** Sessões duráveis v2/v3/v4: mesmas invariantes de dispatch, fencing e recuperação (ADR-0027/0028/0029). */
export type DurableRuntimeSessionRecord = RuntimeSessionRecordV2 | RuntimeSessionRecordV3
  | RuntimeSessionRecordV4 | RuntimeSessionRecordV4Retry;

/** Sessões com linhagem de retry: v3 ou retry v4. */
export type AttemptLineageRuntimeSessionRecord = RuntimeSessionRecordV3 | RuntimeSessionRecordV4Retry;

function hasHole(list: readonly unknown[]): boolean {
  for (let index = 0; index < list.length; index += 1) {
    if (!(index in list)) return true;
  }
  return false;
}

function requireStateDirectory(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Diretório de estado inválido para Runtime Session.');
  }
  return value;
}

function requireSessionId(value: unknown): string {
  if (typeof value !== 'string' || !SESSION_ID_PATTERN.test(value)) {
    throw new Error('Session ID inválido.');
  }
  return value;
}

/** Erros estáveis do próprio módulo (sem `code` do SO) passam intactos; o SO cru
 *  vira erro PT sem caminho absoluto, preservando apenas o `code` original
 *  (consumidores como `recovery-inspection` distinguem erro codificado). */
function wrapOsError(error: unknown, message: string): Error {
  if (error instanceof Error && (error as NodeJS.ErrnoException).code === undefined) return error;
  const wrapped = new Error(message) as Error & { code?: string };
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (typeof code === 'string') wrapped.code = code;
  return wrapped;
}

export function hasAttemptLineage(record: DurableRuntimeSessionRecord): record is AttemptLineageRuntimeSessionRecord {
  if (!isRecord(record)) throw new Error('Registro de Runtime Session inválido.');
  return record.schema_version === 3 || (record.schema_version === 4 && 'attempt_id' in record);
}

export function isRuntimeSessionV4(record: DurableRuntimeSessionRecord): record is RuntimeSessionRecordV4 | RuntimeSessionRecordV4Retry {
  if (!isRecord(record)) throw new Error('Registro de Runtime Session inválido.');
  return record.schema_version === 4;
}

export interface RuntimeDispatchIdentity {
  readonly dispatch_id: string;
  readonly request_sha256: string;
  readonly limits: RuntimeSessionLimits;
}

export interface RuntimeSessionMutationLock {
  readonly schema_version: 1;
  readonly operation_id: string;
  readonly session_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly operation: 'finish' | 'recover';
  readonly started_at: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Fingerprint runtime contém número não finito.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  if (isRecord(value)) {
    return '{' + Object.keys(value).sort().map((key) => {
      if (value[key] === undefined) throw new Error('Fingerprint runtime contém valor indefinido.');
      return JSON.stringify(key) + ':' + canonicalJson(value[key]);
    }).join(',') + '}';
  }
  throw new Error('Fingerprint runtime contém valor não serializável.');
}

function sha256(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

export function runtimeLimits(profile: RunnerProfile): RuntimeSessionLimits {
  if (!isRecord(profile)
    || ['timeout_seconds', 'cpu_seconds', 'memory_mb', 'process_limit', 'file_size_mb', 'max_output_bytes']
      .some((key) => typeof profile[key] !== 'number' || !Number.isFinite(profile[key] as number))) {
    throw new Error('Perfil de runner inválido para limites runtime.');
  }
  return {
    timeout_seconds: profile.timeout_seconds,
    cpu_seconds: profile.cpu_seconds,
    memory_mb: profile.memory_mb,
    process_limit: profile.process_limit,
    file_size_mb: profile.file_size_mb,
    max_output_bytes: profile.max_output_bytes,
  };
}

export function createRuntimeDispatchIdentity(input: {
  readonly task: RuntimeAgentTask;
  readonly plan_revision: string;
  readonly profile: RunnerProfile;
}): RuntimeDispatchIdentity {
  if (!isRecord(input) || !isRecord(input.task) || typeof input.task.task_id !== 'string'
    || !isRecord(input.profile) || typeof input.profile.id !== 'string') {
    throw new Error('Identidade de dispatch runtime inválida.');
  }
  if (!validTimestamp(input.plan_revision)) throw new Error('Revisão do plano inválida para o dispatch runtime.');
  const limits = runtimeLimits(input.profile);
  return {
    dispatch_id: sha256({
      domain: 'gubern.runtime.dispatch.v1',
      task_id: input.task.task_id,
      plan_revision: input.plan_revision,
    }),
    request_sha256: sha256({
      domain: 'gubern.runtime.request.v1',
      task: input.task,
      profile_id: input.profile.id,
      command_sha256: runnerCommandFingerprint(input.profile),
      limits,
      working_directory: RUNTIME_WORKING_DIRECTORY,
    }),
    limits,
  };
}

export function createRuntimeAttemptId(input: {
  readonly dispatch_id: string;
  readonly retry_of_session_id: string;
  readonly request_sha256: string;
}): string {
  if (!isRecord(input) || typeof input.dispatch_id !== 'string'
    || typeof input.retry_of_session_id !== 'string' || typeof input.request_sha256 !== 'string') {
    throw new Error('Identidade de tentativa runtime inválida.');
  }
  return sha256({
    domain: 'gubern.runtime.attempt.v1',
    dispatch_id: input.dispatch_id,
    retry_of_session_id: input.retry_of_session_id,
    request_sha256: input.request_sha256,
  });
}

/**
 * Escopo de efeitos estável do dispatch (docs/39 seção 4.1): deriva apenas de
 * `dispatch_id` + `request_sha256`, constantes em toda a cadeia de tentativas.
 * Não é segredo nem autoridade; é um nome estável para deduplicação do worker.
 */
export function createRuntimeEffectScope(input: {
  readonly dispatch_id: string;
  readonly request_sha256: string;
}): string {
  if (!isRecord(input) || typeof input.dispatch_id !== 'string' || typeof input.request_sha256 !== 'string') {
    throw new Error('Escopo de efeitos runtime inválido.');
  }
  return sha256({
    domain: 'gubern.runtime.effect-scope.v1',
    dispatch_id: input.dispatch_id,
    request_sha256: input.request_sha256,
  });
}

/** Hash agregado e determinístico do resumo de reconciliação (docs/39 seção 4.4). */
export function createRuntimeReconciliationHash(input: {
  readonly dispatch_id: string;
  readonly effect_scope: string;
  readonly effects: readonly RuntimeReconciledEffect[];
}): string {
  if (!isRecord(input) || typeof input.dispatch_id !== 'string' || typeof input.effect_scope !== 'string'
    || !Array.isArray(input.effects) || hasHole(input.effects)
    || input.effects.some((effect) => !isRecord(effect) || typeof effect.effect_key !== 'string'
      || !['completed', 'failed', 'unknown'].includes(effect.outcome as string))) {
    throw new Error('Efeitos de reconciliação runtime inválidos.');
  }
  const effects = [...input.effects].sort((a, b) => a.effect_key.localeCompare(b.effect_key));
  return sha256({
    domain: 'gubern.runtime.reconciliation.v1',
    dispatch_id: input.dispatch_id,
    effect_scope: input.effect_scope,
    effects: effects.map((effect) => ({ effect_key: effect.effect_key, outcome: effect.outcome })),
  });
}

export function runtimeAttemptNumber(record: DurableRuntimeSessionRecord): number {
  return hasAttemptLineage(record) ? record.attempt_number : 1;
}

export function isRuntimeSessionTerminal(record: RuntimeSessionRecord): boolean {
  if (!isRecord(record) || typeof record.status !== 'string') {
    throw new Error('Registro de Runtime Session inválido.');
  }
  return !NONTERMINAL_STATUSES.has(record.status);
}

/** Tentativas criadas automaticamente já persistidas na cadeia (ADR-0030); a contagem é derivada, sem arquivo-contador. */
export function countAutomaticAttempts(
  chain: readonly DurableRuntimeSessionRecord[],
): number {
  if (!Array.isArray(chain) || hasHole(chain) || chain.some((record) => !isRecord(record))) {
    throw new Error('Cadeia de tentativas de Runtime Session inválida para este dispatch; nenhuma nova sessão foi criada.');
  }
  return chain.filter((record) => record.schema_version === 4
    && 'retry_trigger' in record && record.retry_trigger === 'automatic').length;
}

function parseLimits(value: unknown): RuntimeSessionLimits {
  const keys = ['timeout_seconds', 'cpu_seconds', 'memory_mb', 'process_limit', 'file_size_mb', 'max_output_bytes'];
  if (!isRecord(value) || Object.keys(value).length !== keys.length
    || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error('Limites inválidos no Runtime Session v2/v3.');
  }
  const integerBetween = (candidate: unknown, minimum: number, maximum: number): candidate is number =>
    typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= minimum && candidate <= maximum;
  if (!integerBetween(value.timeout_seconds, 1, 3600)
    || !integerBetween(value.cpu_seconds, 1, 3600) || value.cpu_seconds > value.timeout_seconds
    || !integerBetween(value.memory_mb, 256, 8192)
    || !integerBetween(value.process_limit, 1, 256)
    || !integerBetween(value.file_size_mb, 1, 1024)
    || !integerBetween(value.max_output_bytes, 1024, 1024 * 1024)) {
    throw new Error('Limites inválidos no Runtime Session v2/v3.');
  }
  return {
    timeout_seconds: value.timeout_seconds,
    cpu_seconds: value.cpu_seconds,
    memory_mb: value.memory_mb,
    process_limit: value.process_limit,
    file_size_mb: value.file_size_mb,
    max_output_bytes: value.max_output_bytes,
  };
}

function sessionRecordFromUnknown(value: unknown, sessionId: string): RuntimeSessionRecord {
  const commonKeys = [
    'schema_version', 'protocol', 'session_id', 'task_id', 'workspace_id', 'profile_id',
    'command_sha256', 'status', 'started_at', 'finished_at', 'duration_ms', 'exit_code',
    'runner_status', 'result_status', 'input_tokens', 'output_tokens', 'estimated_cost',
    'currency', 'runtime_seconds',
  ];
  const v2Keys = ['dispatch_id', 'request_sha256', 'limits', 'recovered_at', 'recovery_reason'];
  const v3Keys = ['attempt_id', 'attempt_number', 'retry_of_session_id'];
  const v4Keys = ['protocol_version', 'effect_scope', 'effect_attestation', 'reconciliation_summary'];
  const automaticKeys = ['retry_trigger', 'automatic_attempt_number', 'automatic_retry_budget'];
  const attemptKeysPresent = isRecord(value) ? v3Keys.filter((key) => Object.hasOwn(value, key)).length : 0;
  const automaticKeysPresent = isRecord(value) ? automaticKeys.filter((key) => Object.hasOwn(value, key)).length : 0;
  if (!isRecord(value) || (value.schema_version !== 1 && value.schema_version !== 2 && value.schema_version !== 3 && value.schema_version !== 4)
    || Object.keys(value).some((key) => ![...commonKeys, ...v2Keys, ...v3Keys, ...v4Keys, ...automaticKeys].includes(key))
    || (value.schema_version === 1 && [...v2Keys, ...v3Keys, ...v4Keys, ...automaticKeys].some((key) => Object.hasOwn(value, key)))
    || (value.schema_version === 2 && [...v3Keys, ...v4Keys, ...automaticKeys].some((key) => Object.hasOwn(value, key)))
    || (value.schema_version === 3 && [...v4Keys, ...automaticKeys].some((key) => Object.hasOwn(value, key)))
    || (value.schema_version === 4 && automaticKeysPresent !== 0 && automaticKeysPresent !== automaticKeys.length)
    || (value.schema_version === 4 && attemptKeysPresent !== 0 && attemptKeysPresent !== v3Keys.length)
    || value.protocol !== GUBERN_RUNTIME_PROTOCOL
    || value.session_id !== sessionId || typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)
    || typeof value.task_id !== 'string' || !TASK_ID_PATTERN.test(value.task_id)
    || typeof value.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(value.workspace_id)
    || typeof value.profile_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(value.profile_id)
    || typeof value.command_sha256 !== 'string' || !SHA256_PATTERN.test(value.command_sha256)
    || typeof value.status !== 'string'
    || !['starting', 'running', 'waiting', 'succeeded', 'failed', 'blocked', 'needs_approval', 'cancelled',
      'timed_out', 'output_limit', 'spawn_error', 'protocol_error', 'interrupted'].includes(value.status)
    || (value.schema_version === 1 && value.status === 'interrupted')
    || !validTimestamp(value.started_at)) {
    throw new Error('Registro de Runtime Session inválido.');
  }
  if (value.schema_version !== 1
    && (typeof value.dispatch_id !== 'string' || !SHA256_PATTERN.test(value.dispatch_id)
      || typeof value.request_sha256 !== 'string' || !SHA256_PATTERN.test(value.request_sha256))) {
    throw new Error('Identidade de dispatch inválida no Runtime Session v2/v3.');
  }
  if (value.schema_version === 4
    && (value.protocol_version !== 2
      || typeof value.effect_scope !== 'string' || !SHA256_PATTERN.test(value.effect_scope)
      || (value.effect_attestation !== 'none' && value.effect_attestation !== 'contract worker'))) {
    throw new Error('Campos de protocolo v2 inválidos no Runtime Session v4.');
  }
  if (value.schema_version === 4 && value.reconciliation_summary !== undefined) {
    const summary: unknown = value.reconciliation_summary;
    const summaryKeys = ['completed_count', 'failed_count', 'unknown_count', 'reconciliation_sha256', 'reconciled_at'];
    if (attemptKeysPresent !== v3Keys.length || !isRecord(summary)
      || Object.keys(summary).length !== summaryKeys.length
      || summaryKeys.some((key) => !Object.hasOwn(summary, key))
      || ['completed_count', 'failed_count', 'unknown_count'].some((key) => {
        const count: unknown = summary[key];
        return typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0;
      })
      || typeof summary.reconciliation_sha256 !== 'string' || !SHA256_PATTERN.test(summary.reconciliation_sha256)
      || !validTimestamp(summary.reconciled_at)
      || Date.parse(summary.reconciled_at as string) < Date.parse(value.started_at as string)) {
      throw new Error('Resumo de reconciliação inválido no Runtime Session v4.');
    }
  }
  if ((value.schema_version === 3 || (value.schema_version === 4 && attemptKeysPresent === v3Keys.length))
    && (typeof value.attempt_id !== 'string' || !SHA256_PATTERN.test(value.attempt_id)
      || !Number.isSafeInteger(value.attempt_number) || (value.attempt_number as number) < 2
      || typeof value.retry_of_session_id !== 'string' || !SESSION_ID_PATTERN.test(value.retry_of_session_id)
      || value.retry_of_session_id === value.session_id)) {
    throw new Error('Identidade de tentativa inválida no Runtime Session v3.');
  }
  if (value.schema_version === 4 && automaticKeysPresent === automaticKeys.length
    && (attemptKeysPresent !== v3Keys.length
      || value.retry_trigger !== 'automatic'
      || !Number.isSafeInteger(value.automatic_attempt_number) || (value.automatic_attempt_number as number) < 1
      || !Number.isSafeInteger(value.automatic_retry_budget)
      || (value.automatic_retry_budget as number) < 1 || (value.automatic_retry_budget as number) > 3
      || (value.automatic_attempt_number as number) > (value.automatic_retry_budget as number))) {
    throw new Error('Origem automática inválida no Runtime Session v4.');
  }
  if (value.finished_at !== undefined && !validTimestamp(value.finished_at)) {
    throw new Error('Timestamp final inválido no Runtime Session.');
  }
  if (value.finished_at !== undefined && Date.parse(value.finished_at) < Date.parse(value.started_at)) {
    throw new Error('Timestamps contraditórios no Runtime Session.');
  }
  if (value.duration_ms !== undefined && (!Number.isSafeInteger(value.duration_ms) || (value.duration_ms as number) < 0)) {
    throw new Error('Duração inválida no Runtime Session.');
  }
  if (value.exit_code !== undefined && value.exit_code !== null && !Number.isSafeInteger(value.exit_code)) {
    throw new Error('Exit code inválido no Runtime Session.');
  }
  if (value.runner_status !== undefined
    && (typeof value.runner_status !== 'string'
      || !['completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error'].includes(value.runner_status))) {
    throw new Error('Runner status inválido no Runtime Session.');
  }
  if (value.result_status !== undefined
    && (typeof value.result_status !== 'string'
      || !['succeeded', 'failed', 'blocked', 'cancelled', 'needs_approval'].includes(value.result_status))) {
    throw new Error('Result status inválido no Runtime Session.');
  }
  for (const key of ['input_tokens', 'output_tokens', 'runtime_seconds'] as const) {
    if (value[key] !== undefined && (!Number.isSafeInteger(value[key]) || (value[key] as number) < 0)) {
      throw new Error('Métrica inteira inválida no Runtime Session: ' + key + '.');
    }
  }
  if (value.estimated_cost !== undefined
    && (typeof value.estimated_cost !== 'number' || !Number.isFinite(value.estimated_cost) || value.estimated_cost < 0)) {
    throw new Error('estimated_cost inválido no Runtime Session.');
  }
  if (value.currency !== undefined && (typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency))) {
    throw new Error('currency inválida no Runtime Session.');
  }

  if (value.schema_version !== 1) {
    parseLimits(value.limits);
    const interrupted = value.status === 'interrupted';
    const nonterminal = NONTERMINAL_STATUSES.has(value.status);
    if (interrupted) {
      if (!validTimestamp(value.recovered_at) || Date.parse(value.recovered_at) < Date.parse(value.started_at)
        || value.recovery_reason !== 'operator_confirmed_process_stopped'
        || value.finished_at !== undefined || value.duration_ms !== undefined || value.exit_code !== undefined
        || value.runner_status !== undefined || value.result_status !== undefined) {
        throw new Error('Recuperação inválida ou contraditória no Runtime Session v2/v3.');
      }
    } else if (value.recovered_at !== undefined || value.recovery_reason !== undefined) {
      throw new Error('Metadados de recuperação fora de uma sessão interrupted.');
    }
    if (nonterminal && (value.finished_at !== undefined || value.duration_ms !== undefined || value.exit_code !== undefined
      || value.runner_status !== undefined || value.result_status !== undefined)) {
      throw new Error('Sessão v2/v3 não final contém campos terminais.');
    }
    if (!nonterminal && !interrupted
      && (!validTimestamp(value.finished_at) || !Number.isSafeInteger(value.duration_ms)
        || (value.exit_code !== null && !Number.isSafeInteger(value.exit_code))
        || value.runner_status === undefined)) {
      throw new Error('Sessão v2/v3 terminal conhecida está incompleta.');
    }
    if (value.schema_version === 4 && value.effect_attestation === 'contract worker'
      && (attemptKeysPresent !== v3Keys.length || value.reconciliation_summary === undefined
        || nonterminal || interrupted)) {
      throw new Error('Atestado de efeitos inválido no Runtime Session v4.');
    }
    if (value.schema_version === 4 && value.reconciliation_summary !== undefined && (nonterminal || interrupted)) {
      // Resumo só é persistido no save terminal conhecido; uma sessão interrupted
      // recuperada nunca o carrega (a reconciliação morreu com o processo).
      throw new Error('Resumo de reconciliação inválido no Runtime Session v4.');
    }
  }
  return value as unknown as RuntimeSessionRecord;
}

function notFoundError(sessionId: string): Error {
  const error = new Error('Runtime Session não encontrada: ' + sessionId + '.') as Error & { code?: string };
  error.code = 'ENOENT';
  return error;
}

export async function readRuntimeSessionRecord(stateDirectory: string, sessionId: string): Promise<RuntimeSessionRecord> {
  requireSessionId(sessionId);
  requireStateDirectory(stateDirectory);
  let root: string;
  try { root = await realpath(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw notFoundError(sessionId);
    throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.');
  }
  const directory = join(root, 'runtime-sessions');
  let directoryInfo;
  try { directoryInfo = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw notFoundError(sessionId);
    throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.');
  }
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório de Runtime Sessions inválido ou com permissões amplas.');
  }
  let directoryReal: string;
  try { directoryReal = await realpath(directory); }
  catch (error) { throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.'); }
  if (directoryReal !== directory) throw new Error('Diretório de Runtime Sessions resolve para outro caminho.');
  const filePath = join(directoryReal, sessionId + '.json');
  let info;
  try { info = await lstat(filePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw notFoundError(sessionId);
    throw wrapOsError(error, 'Falha ao ler o registro de Runtime Session.');
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1
    || info.size > MAX_SESSION_RECORD_BYTES || (info.mode & 0o077) !== 0) {
    throw new Error('Arquivo de Runtime Session inválido ou com permissões amplas.');
  }
  let handle: Awaited<ReturnType<typeof open>>;
  try { handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch (error) { throw wrapOsError(error, 'Falha ao ler o registro de Runtime Session.'); }
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino
      || opened.nlink !== 1 || opened.size > MAX_SESSION_RECORD_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error('Arquivo de Runtime Session mudou durante a leitura ou excedeu as permissões/limites.');
    }
    content = await handle.readFile('utf8');
  } catch (error) {
    throw wrapOsError(error, 'Falha ao ler o registro de Runtime Session.');
  } finally {
    await handle.close().catch(() => undefined);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { throw new Error('Arquivo de Runtime Session contém JSON inválido.'); }
  return sessionRecordFromUnknown(parsed, sessionId);
}

export async function listRuntimeSessionRecords(stateDirectory: string): Promise<readonly RuntimeSessionRecord[]> {
  requireStateDirectory(stateDirectory);
  try {
    await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `runtime list`
    // em projeto vazio): nenhuma sessão registrada, sem criar estado. Os
    // demais chamadores preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.');
  }
  let entries: readonly { readonly id: string; readonly value: unknown }[];
  try {
    entries = await readPrivateJsonRecords(stateDirectory, 'runtime-sessions', SESSION_ID_PATTERN, MAX_SESSION_RECORD_BYTES);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw wrapOsError(error, 'Falha ao listar os registros de Runtime Session.');
  }
  return entries.map(({ id, value }) => sessionRecordFromUnknown(value, id))
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
}

/**
 * Resolve e valida a cadeia de tentativas de um dispatch (ADR-0028, docs/38 seção 4.2).
 * Retorna os elos em ordem (v2 tentativa 1 primeiro) quando há ao menos uma sessão
 * v2/v3 com o dispatch; qualquer linhagem ilegítima falha fechada.
 */
export function resolveRuntimeAttemptChain(
  records: readonly RuntimeSessionRecord[],
  dispatchId: string,
): readonly DurableRuntimeSessionRecord[] | undefined {
  if (!Array.isArray(records) || hasHole(records) || records.some((record) => !isRecord(record))
    || typeof dispatchId !== 'string') {
    throw new Error('Cadeia de tentativas de Runtime Session inválida para este dispatch; nenhuma nova sessão foi criada.');
  }
  const matches = records.filter(
    (record): record is DurableRuntimeSessionRecord => record.schema_version !== 1 && record.dispatch_id === dispatchId,
  );
  if (matches.length === 0) return undefined;
  const invalid = (): never => {
    throw new Error('Cadeia de tentativas de Runtime Session inválida para este dispatch; nenhuma nova sessão foi criada.');
  };
  const bases = matches.filter((record) => record.schema_version === 2 || !hasAttemptLineage(record));
  if (bases.length !== 1) invalid();
  const base = bases[0]!;
  const expectedEffectScope = createRuntimeEffectScope({
    dispatch_id: base.dispatch_id,
    request_sha256: base.request_sha256,
  });
  for (const record of matches) {
    if (record.schema_version === 4 && record.effect_scope !== expectedEffectScope) invalid();
  }
  const attempts = matches.filter(hasAttemptLineage);
  const byRetryOf = new Map<string, AttemptLineageRuntimeSessionRecord>();
  const attemptNumbers = new Set<number>();
  const attemptIds = new Set<string>();
  for (const attempt of attempts) {
    if (attempt.request_sha256 !== base.request_sha256 || attempt.task_id !== base.task_id
      || attempt.workspace_id !== base.workspace_id || byRetryOf.has(attempt.retry_of_session_id)
      || attemptNumbers.has(attempt.attempt_number) || attemptIds.has(attempt.attempt_id)
      || attempt.attempt_id !== createRuntimeAttemptId({
        dispatch_id: attempt.dispatch_id,
        retry_of_session_id: attempt.retry_of_session_id,
        request_sha256: attempt.request_sha256,
      })) {
      invalid();
    }
    byRetryOf.set(attempt.retry_of_session_id, attempt);
    attemptNumbers.add(attempt.attempt_number);
    attemptIds.add(attempt.attempt_id);
  }
  const chain: DurableRuntimeSessionRecord[] = [base];
  const visited = new Set<string>([base.session_id]);
  let current: DurableRuntimeSessionRecord = base;
  for (;;) {
    const next = byRetryOf.get(current.session_id);
    if (!next) break;
    if (current.status !== 'interrupted' || visited.has(next.session_id)
      || next.attempt_number !== runtimeAttemptNumber(current) + 1
      || Date.parse(next.started_at) < Date.parse(current.started_at)) {
      invalid();
    }
    chain.push(next);
    visited.add(next.session_id);
    current = next;
  }
  if (chain.length !== matches.length) invalid();
  return chain;
}

/**
 * Valida a cadeia de tentativas de cada dispatch durável presente (Frente 78,
 * GUB-005/GUB-017): `resolveRuntimeAttemptChain` falha fechado em qualquer
 * linhagem ilegítima (base duplicada/ausente, elo não `interrupted`,
 * `attempt_number`/`attempt_id`/`retry_of` divergentes, fingerprint ou
 * workspace/tarefa divergentes). Leitores somente leitura chamam isto sobre
 * a listagem já validada registro a registro antes de emitir qualquer
 * projeção; caminhos de escrita seguem resolvendo apenas o próprio dispatch.
 */
export function validateRuntimeAttemptChains(records: readonly RuntimeSessionRecord[]): void {
  if (!Array.isArray(records) || hasHole(records) || records.some((record) => !isRecord(record))) {
    throw new Error('Cadeia de tentativas de Runtime Session inválida para este dispatch; nenhuma nova sessão foi criada.');
  }
  const dispatchIds = [...new Set(
    records.filter((record) => record.schema_version !== 1).map((record) => record.dispatch_id),
  )].sort();
  for (const dispatchId of dispatchIds) resolveRuntimeAttemptChain(records, dispatchId);
}

export async function saveRuntimeSessionRecord(stateDirectory: string, record: RuntimeSessionRecord): Promise<void> {
  if (!isRecord(record) || typeof record.session_id !== 'string') {
    throw new Error('Registro de Runtime Session inválido.');
  }
  let roundTripped: unknown;
  try { roundTripped = JSON.parse(JSON.stringify(record)) as unknown; }
  catch { throw new Error('Registro de Runtime Session inválido.'); }
  sessionRecordFromUnknown(roundTripped, record.session_id);
  requireStateDirectory(stateDirectory);
  let root: string;
  try { root = await realpath(stateDirectory); }
  catch (error) { throw wrapOsError(error, 'Falha ao salvar o registro de Runtime Session.'); }
  const directory = join(root, 'runtime-sessions');
  try { await mkdir(directory, { recursive: true, mode: 0o700 }); }
  catch (error) { throw wrapOsError(error, 'Falha ao salvar o registro de Runtime Session.'); }
  let directoryInfo;
  try { directoryInfo = await lstat(directory); }
  catch (error) { throw wrapOsError(error, 'Falha ao salvar o registro de Runtime Session.'); }
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório de Runtime Sessions inválido ou com permissões amplas.');
  }
  let directoryReal: string;
  try { directoryReal = await realpath(directory); }
  catch (error) { throw wrapOsError(error, 'Falha ao salvar o registro de Runtime Session.'); }
  if (directoryReal !== directory) throw new Error('Diretório de Runtime Sessions resolve para outro caminho.');
  const target = join(directoryReal, record.session_id + '.json');
  const temporary = join(directoryReal, '.' + record.session_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(record, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw wrapOsError(error, 'Falha ao salvar o registro de Runtime Session.');
  }
}

function attemptPayload(record: DurableRuntimeSessionRecord): Record<string, LedgerPayloadValue> {
  if (!hasAttemptLineage(record)) return {};
  return {
    attempt_id: record.attempt_id,
    attempt_number: record.attempt_number,
    retry_of_session_id: record.retry_of_session_id,
    ...(record.schema_version === 4 && record.retry_trigger === 'automatic'
      ? {
        retry_trigger: record.retry_trigger,
        automatic_attempt_number: record.automatic_attempt_number ?? 0,
        automatic_retry_budget: record.automatic_retry_budget ?? 0,
      }
      : {}),
  };
}

function startedEvent(record: DurableRuntimeSessionRecord): Parameters<typeof appendLedgerEvent>[1] {
  return {
    event_type: 'task.runtime.session.started',
    workspace_id: record.workspace_id,
    correlation_id: record.task_id,
    idempotency_key: 'runtime:v' + record.schema_version + ':start:' + record.session_id,
    occurred_at: record.started_at,
    payload: {
      session_id: record.session_id,
      dispatch_id: record.dispatch_id,
      request_sha256: record.request_sha256,
      profile_id: record.profile_id,
      protocol_version: record.schema_version === 4 ? 2 : 1,
      command_sha256: record.command_sha256,
      timeout_seconds: record.limits.timeout_seconds,
      ...attemptPayload(record),
      ...(record.schema_version === 4 ? { effect_scope: record.effect_scope } : {}),
    },
  };
}

function finishedEvent(record: DurableRuntimeSessionRecord): Parameters<typeof appendLedgerEvent>[1] {
  if (record.status === 'interrupted' || !isRuntimeSessionTerminal(record) || !record.finished_at) {
    throw new Error('Sessão não possui um término conhecido para auditar.');
  }
  const payload: Record<string, LedgerPayloadValue> = {
    session_id: record.session_id,
    dispatch_id: record.dispatch_id,
    request_sha256: record.request_sha256,
    profile_id: record.profile_id,
    runtime_status: record.status,
    duration_ms: record.duration_ms ?? 0,
    exit_code: record.exit_code ?? null,
  };
  if (record.runner_status !== undefined) payload.runner_status = record.runner_status;
  if (record.result_status !== undefined) payload.result_status = record.result_status;
  if (record.input_tokens !== undefined) payload.input_units = record.input_tokens;
  if (record.output_tokens !== undefined) payload.output_units = record.output_tokens;
  if (record.estimated_cost !== undefined) payload.estimated_cost = record.estimated_cost;
  if (record.currency !== undefined) payload.currency = record.currency;
  Object.assign(payload, attemptPayload(record));
  if (record.schema_version === 4) {
    payload.protocol_version = 2;
    payload.effect_scope = record.effect_scope;
    payload.effect_attestation = record.effect_attestation;
  }
  if (record.schema_version === 4 && 'reconciliation_summary' in record && record.reconciliation_summary !== undefined) {
    payload.reconciled_completed_count = record.reconciliation_summary.completed_count;
    payload.reconciled_failed_count = record.reconciliation_summary.failed_count;
    payload.reconciled_unknown_count = record.reconciliation_summary.unknown_count;
    payload.reconciliation_sha256 = record.reconciliation_summary.reconciliation_sha256;
    payload.reconciled_at = record.reconciliation_summary.reconciled_at;
  }
  return {
    event_type: 'task.runtime.session.finished',
    workspace_id: record.workspace_id,
    correlation_id: record.task_id,
    idempotency_key: 'runtime:v' + record.schema_version + ':finish:' + record.session_id,
    occurred_at: record.finished_at,
    payload,
  };
}

function recoveredEvent(record: DurableRuntimeSessionRecord): Parameters<typeof appendLedgerEvent>[1] {
  if (record.status !== 'interrupted' || !record.recovered_at || !record.recovery_reason) {
    throw new Error('Sessão não possui uma recuperação válida para auditar.');
  }
  return {
    event_type: 'task.runtime.session.recovered',
    workspace_id: record.workspace_id,
    correlation_id: record.task_id,
    idempotency_key: 'runtime:v' + record.schema_version + ':recover:' + record.session_id,
    occurred_at: record.recovered_at,
    payload: {
      session_id: record.session_id,
      dispatch_id: record.dispatch_id,
      request_sha256: record.request_sha256,
      profile_id: record.profile_id,
      runtime_status: record.status,
      recovery_reason: record.recovery_reason,
      ...attemptPayload(record),
      ...(record.schema_version === 4 ? { protocol_version: 2, effect_scope: record.effect_scope } : {}),
    },
  };
}

function reconciledEvent(record: DurableRuntimeSessionRecord): Parameters<typeof appendLedgerEvent>[1] {
  if (record.schema_version !== 4 || !hasAttemptLineage(record) || record.reconciliation_summary === undefined) {
    throw new Error('Sessão não possui uma reconciliação válida para auditar.');
  }
  const summary = record.reconciliation_summary;
  return {
    event_type: 'task.runtime.session.reconciled',
    workspace_id: record.workspace_id,
    correlation_id: record.task_id,
    idempotency_key: 'runtime:v4:reconciled:' + record.session_id,
    occurred_at: summary.reconciled_at,
    payload: {
      session_id: record.session_id,
      dispatch_id: record.dispatch_id,
      request_sha256: record.request_sha256,
      profile_id: record.profile_id,
      protocol_version: 2,
      effect_scope: record.effect_scope,
      reconciled_completed_count: summary.completed_count,
      reconciled_failed_count: summary.failed_count,
      reconciled_unknown_count: summary.unknown_count,
      reconciliation_sha256: summary.reconciliation_sha256,
      ...attemptPayload(record),
    },
  };
}

/** Escritores de auditoria só aceitam o que o parser fechado aceita: registro
 *  forjado ou estruturalmente impossível recusa antes de tocar o ledger. */
function validatedDurableRecord(record: unknown): DurableRuntimeSessionRecord {
  if (!isRecord(record) || typeof record.session_id !== 'string' || record.schema_version === 1) {
    throw new Error('Registro de Runtime Session inválido.');
  }
  let roundTripped: unknown;
  try { roundTripped = JSON.parse(JSON.stringify(record)) as unknown; }
  catch { throw new Error('Registro de Runtime Session inválido.'); }
  sessionRecordFromUnknown(roundTripped, record.session_id);
  return record as unknown as DurableRuntimeSessionRecord;
}

export async function appendRuntimeSessionStarted(stateDirectory: string, record: DurableRuntimeSessionRecord): Promise<void> {
  await appendLedgerEvent(stateDirectory, startedEvent(validatedDurableRecord(record)));
}

export async function appendRuntimeSessionFinished(stateDirectory: string, record: DurableRuntimeSessionRecord): Promise<void> {
  await appendLedgerEvent(stateDirectory, finishedEvent(validatedDurableRecord(record)));
}

export async function appendRuntimeSessionRecovered(stateDirectory: string, record: DurableRuntimeSessionRecord): Promise<void> {
  await appendLedgerEvent(stateDirectory, recoveredEvent(validatedDurableRecord(record)));
}

export async function appendRuntimeSessionReconciled(stateDirectory: string, record: DurableRuntimeSessionRecord): Promise<void> {
  await appendLedgerEvent(stateDirectory, reconciledEvent(validatedDurableRecord(record)));
}

export async function auditRuntimeSessionReplay(stateDirectory: string, record: RuntimeSessionRecord): Promise<void> {
  if (!isRecord(record)) throw new Error('Registro de Runtime Session inválido.');
  if (record.schema_version === 1) return;
  await appendRuntimeSessionStarted(stateDirectory, record as DurableRuntimeSessionRecord);
  if (record.status === 'interrupted') await appendRuntimeSessionRecovered(stateDirectory, record);
  else if (isRuntimeSessionTerminal(record)) {
    if (record.schema_version === 4 && hasAttemptLineage(record) && record.reconciliation_summary !== undefined) {
      await appendRuntimeSessionReconciled(stateDirectory, record);
    }
    await appendRuntimeSessionFinished(stateDirectory, record);
  }
}

function parseMutationLock(value: unknown): RuntimeSessionMutationLock {
  const keys = ['schema_version', 'operation_id', 'session_id', 'task_id', 'workspace_id', 'operation', 'started_at'];
  if (!isRecord(value) || Object.keys(value).length !== keys.length
    || Object.keys(value).some((key) => !keys.includes(key))
    || value.schema_version !== 1 || typeof value.operation_id !== 'string' || !SESSION_ID_PATTERN.test(value.operation_id)
    || typeof value.session_id !== 'string' || !SESSION_ID_PATTERN.test(value.session_id)
    || typeof value.task_id !== 'string' || !TASK_ID_PATTERN.test(value.task_id)
    || typeof value.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(value.workspace_id)
    || typeof value.operation !== 'string' || !['finish', 'recover'].includes(value.operation)
    || !validTimestamp(value.started_at)) {
    throw new Error('Lock de mutação Runtime Session inválido.');
  }
  return value as unknown as RuntimeSessionMutationLock;
}

async function readMutationLock(path: string): Promise<RuntimeSessionMutationLock> {
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_MUTATION_LOCK_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Lock de mutação Runtime Session inválido ou com permissões amplas.');
  }
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1
      || opened.size > MAX_MUTATION_LOCK_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error('Lock de mutação Runtime Session mudou durante a leitura.');
    }
    content = await handle.readFile('utf8');
  } finally { await handle.close(); }
  let value: unknown;
  try { value = JSON.parse(content); }
  catch { throw new Error('Lock de mutação Runtime Session contém JSON inválido.'); }
  return parseMutationLock(value);
}

/** Existência somente leitura do lock de mutação de uma sessão (docs/38 seção 5.2 passo 5). */
export async function runtimeSessionMutationLockExists(stateDirectory: string, sessionId: string): Promise<boolean> {
  requireSessionId(sessionId);
  requireStateDirectory(stateDirectory);
  let root: string;
  try { root = await realpath(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.');
  }
  const directory = join(root, 'runtime-locks');
  let info;
  try { info = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.');
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de locks Runtime Session inválido ou com permissões amplas.');
  }
  let canonical: string;
  try { canonical = await realpath(directory); }
  catch (error) { throw wrapOsError(error, 'Falha ao acessar o estado de Runtime Sessions.'); }
  if (canonical !== directory) throw new Error('Diretório de locks Runtime Session resolve para outro caminho.');
  let lock: RuntimeSessionMutationLock;
  try { lock = await readMutationLock(join(canonical, sessionId + '.lock')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    throw wrapOsError(error, 'Falha ao ler o lock de mutação Runtime Session.');
  }
  if (lock.session_id !== sessionId) {
    throw new Error('Lock de mutação Runtime Session inválido para esta sessão.');
  }
  return true;
}

export async function acquireRuntimeSessionMutationLock(
  stateDirectory: string,
  record: DurableRuntimeSessionRecord,
  operation: 'finish' | 'recover',
): Promise<() => Promise<void>> {
  if (!isRecord(record) || typeof record.session_id !== 'string' || !SESSION_ID_PATTERN.test(record.session_id)
    || typeof record.task_id !== 'string' || !TASK_ID_PATTERN.test(record.task_id)
    || typeof record.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(record.workspace_id)
    || (operation !== 'finish' && operation !== 'recover')) {
    throw new Error('Lock de mutação Runtime Session inválido.');
  }
  requireStateDirectory(stateDirectory);
  let root: string;
  try { root = await realpath(stateDirectory); }
  catch (error) { throw wrapOsError(error, 'Falha ao adquirir o lock de mutação Runtime Session.'); }
  const directory = join(root, 'runtime-locks');
  try { await mkdir(directory, { recursive: true, mode: 0o700 }); }
  catch (error) { throw wrapOsError(error, 'Falha ao adquirir o lock de mutação Runtime Session.'); }
  let info;
  try { info = await lstat(directory); }
  catch (error) { throw wrapOsError(error, 'Falha ao adquirir o lock de mutação Runtime Session.'); }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de locks Runtime Session inválido ou com permissões amplas.');
  }
  let canonical: string;
  try { canonical = await realpath(directory); }
  catch (error) { throw wrapOsError(error, 'Falha ao adquirir o lock de mutação Runtime Session.'); }
  if (canonical !== directory) throw new Error('Diretório de locks Runtime Session resolve para outro caminho.');
  const path = join(canonical, record.session_id + '.lock');
  const lock: RuntimeSessionMutationLock = {
    schema_version: 1,
    operation_id: randomUUID(),
    session_id: record.session_id,
    task_id: record.task_id,
    workspace_id: record.workspace_id,
    operation,
    started_at: new Date().toISOString(),
  };
  let handle: Awaited<ReturnType<typeof open>>;
  try { handle = await open(path, 'wx', 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw new Error('Existe um lock de mutação para esta Runtime Session; inspecione o resíduo manualmente.');
    }
    throw wrapOsError(error, 'Falha ao adquirir o lock de mutação Runtime Session.');
  }
  try {
    await handle.writeFile(JSON.stringify(lock) + '\n', 'utf8');
    await handle.sync();
    await syncDirectory(canonical);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(path, { force: true }).catch(() => undefined);
    throw wrapOsError(error, 'Falha ao adquirir o lock de mutação Runtime Session.');
  }
  let released = false;
  return async (): Promise<void> => {
    if (released) return;
    released = true;
    await handle.close().catch(() => undefined);
    let persisted: RuntimeSessionMutationLock;
    try { persisted = await readMutationLock(path); }
    catch (error) { throw wrapOsError(error, 'Falha ao liberar o lock de mutação Runtime Session.'); }
    if (persisted.operation_id !== lock.operation_id || persisted.session_id !== lock.session_id
      || persisted.task_id !== lock.task_id || persisted.workspace_id !== lock.workspace_id
      || persisted.operation !== lock.operation || persisted.started_at !== lock.started_at) {
      throw new Error('Lock de mutação Runtime Session não pertence mais a esta operação; remoção bloqueada.');
    }
    try {
      await rm(path);
      await syncDirectory(canonical);
    } catch (error) { throw wrapOsError(error, 'Falha ao liberar o lock de mutação Runtime Session.'); }
  };
}

function sameDurableIdentity(left: DurableRuntimeSessionRecord, right: DurableRuntimeSessionRecord): boolean {
  return left.session_id === right.session_id && left.dispatch_id === right.dispatch_id
    && left.request_sha256 === right.request_sha256 && left.task_id === right.task_id
    && left.workspace_id === right.workspace_id;
}

export async function recoverRuntimeSession(
  stateDirectory: string,
  sessionId: string,
  confirmation: string | undefined,
): Promise<DurableRuntimeSessionRecord> {
  if (confirmation !== 'yes') {
    throw new Error('Recuperação exige --confirm-process-stopped yes após confirmar que o processo anterior terminou.');
  }
  const initial = await readRuntimeSessionRecord(stateDirectory, sessionId);
  if (initial.schema_version === 1) throw new Error('Somente Runtime Sessions v2/v3/v4 podem ser recuperadas por este comando.');
  if (isRuntimeSessionTerminal(initial) && initial.status !== 'interrupted') {
    throw new Error('Runtime Session já possui terminal conhecido: ' + initial.status + '.');
  }
  const release = await acquireRuntimeSessionMutationLock(stateDirectory, initial, 'recover');
  try {
    let current = await readRuntimeSessionRecord(stateDirectory, sessionId);
    if (current.schema_version === 1 || !sameDurableIdentity(initial, current)) {
      throw new Error('Runtime Session mudou de identidade durante a recuperação.');
    }
    if (current.status !== 'interrupted') {
      if (isRuntimeSessionTerminal(current)) {
        throw new Error('Runtime Session já possui terminal conhecido: ' + current.status + '.');
      }
      await verifyEventLedger(stateDirectory);
      const {
        finished_at: _finishedAt,
        duration_ms: _durationMs,
        exit_code: _exitCode,
        runner_status: _runnerStatus,
        result_status: _resultStatus,
        ...preserved
      } = current;
      const recovered = {
        ...preserved,
        status: 'interrupted' as const,
        recovered_at: new Date().toISOString(),
        recovery_reason: 'operator_confirmed_process_stopped' as const,
      } as DurableRuntimeSessionRecord;
      try { await saveRuntimeSessionRecord(stateDirectory, recovered); }
      catch (error) {
        const reread = await readRuntimeSessionRecord(stateDirectory, sessionId).catch(() => undefined);
        if (!reread || reread.schema_version === 1 || reread.status !== 'interrupted'
          || !sameDurableIdentity(current, reread)) {
          throw new Error('Persistência da recuperação incerta; nenhum evento terminal foi emitido: '
            + (error instanceof Error ? error.message : String(error)));
        }
        current = reread;
      }
      if (current.status !== 'interrupted') {
        const reread = await readRuntimeSessionRecord(stateDirectory, sessionId);
        if (reread.schema_version === 1 || !sameDurableIdentity(current, reread) || reread.status !== 'interrupted') {
          throw new Error('A recuperação não foi confirmada pelo registro persistido; nenhum evento terminal foi emitido.');
        }
        current = reread;
      }
    }
    if (current.status !== 'interrupted') throw new Error('A recuperação não foi confirmada pelo registro persistido.');
    try { await auditRuntimeSessionReplay(stateDirectory, current); }
    catch (error) {
      throw new Error('Recuperação persistida, mas a auditoria está pendente; repita a recuperação para repará-la: '
        + (error instanceof Error ? error.message : String(error)));
    }
    return current;
  } finally {
    await release();
  }
}
