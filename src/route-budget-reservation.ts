import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import { readPrivateJsonRecords } from './local-records.js';
import type { RouteResolution } from './route-resolution.js';

// Local persisted budget reservation (GUB-014, Frente 57): a metadata-only,
// auditable record of the *declared* ceiling of one task envelope for one
// already-resolved logical profile. It is not official quota, an invoice or
// a price guarantee, selects no concrete provider/model, persists no opaque
// candidate reference and authorizes no dispatch, release, expiry or debit.
// Capability support, provider enablement, quota and cost stay `unverified`.
// See docs/29.

export const ROUTE_RESERVATION_EVENT_TYPE = 'route.budget_reserved';

const DIRECTORY = 'route-reservations';
const MAX_RECORD_BYTES = 64 * 1024;
const ID_PATTERN = /^[a-f0-9]{64}$/;
const PROFILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const WORKSPACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CAPABILITY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const RISK_LEVELS = new Set(['L0', 'L1', 'L2', 'L3', 'L4']);

export interface RouteBudgetReservationBudget {
  readonly source: 'task_envelope';
  readonly max_estimated_cost: number;
  readonly currency: string;
  readonly max_runtime_seconds: number;
  readonly max_model_calls: number | null;
  readonly cost_verification: 'unverified';
}

export interface RouteBudgetReservationRecord {
  readonly schema_version: 1;
  readonly reservation_id: string;
  readonly logical_profile: string;
  readonly capability: string;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly risk_level: string;
  readonly budget: RouteBudgetReservationBudget;
  readonly cost_verification: 'unverified';
  readonly quota_state: 'unverified';
  readonly declared_ceiling_is_not_official_quota: true;
  readonly status: 'reserved_unverified';
  readonly resolution_status: 'resolved_unverified';
  readonly candidate_count: number;
  readonly require_independent_review: boolean;
  readonly require_different_runtime_or_model: boolean;
  readonly fingerprint_sha256: string;
  readonly created_at: string;
  readonly dispatch_authorized: false;
}

export interface RouteBudgetReservationResult {
  readonly record: RouteBudgetReservationRecord;
  readonly created: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWithinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// Deterministic key of a reservation: one task + one logical profile can
// hold at most one record. The id is the SHA-256 of the canonical key, so a
// replay names the same file without needing a lookup table.
export function routeBudgetReservationId(taskId: string, logicalProfile: string): string {
  if (!TASK_ID_PATTERN.test(taskId)) throw new Error('Task ID inválido para reserva de orçamento de rota.');
  if (!PROFILE_PATTERN.test(logicalProfile)) throw new Error('Perfil lógico inválido para reserva de orçamento de rota.');
  return sha256('gubern.route-reservation.v1|' + taskId + '|' + logicalProfile);
}

interface ReservationFingerprintFields {
  readonly logical_profile: string;
  readonly capability: string;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly risk_level: string;
  readonly budget: RouteBudgetReservationBudget;
  readonly candidate_count: number;
  readonly require_independent_review: boolean;
  readonly require_different_runtime_or_model: boolean;
}

// Canonical fingerprint over exactly the persisted resolution/budget fields
// (never candidate references, never created_at): identical inputs are
// stable, and any divergence in profile, capability, ceiling, risk or flags
// for the same task+profile key is detectable and fails closed.
export function routeBudgetReservationFingerprint(fields: ReservationFingerprintFields): string {
  return sha256(JSON.stringify({
    logical_profile: fields.logical_profile,
    capability: fields.capability,
    workspace_id: fields.workspace_id,
    task_id: fields.task_id,
    risk_level: fields.risk_level,
    budget: {
      source: fields.budget.source,
      max_estimated_cost: fields.budget.max_estimated_cost,
      currency: fields.budget.currency,
      max_runtime_seconds: fields.budget.max_runtime_seconds,
      max_model_calls: fields.budget.max_model_calls,
      cost_verification: fields.budget.cost_verification,
    },
    candidate_count: fields.candidate_count,
    require_independent_review: fields.require_independent_review,
    require_different_runtime_or_model: fields.require_different_runtime_or_model,
    cost_verification: 'unverified',
    quota_state: 'unverified',
  }));
}

// Pure projection of an already-validated resolution into the reservation
// record. Fail-closed: anything other than a `resolved_unverified`
// resolution bound to a task envelope with a declared ceiling is refused
// here, before any store knows the record exists. L3/L4 resolutions are
// already `blocked` by the pure resolver (unknown provider quota), so they
// never reach this projection as reservable.
export function buildRouteBudgetReservation(input: {
  readonly resolution: RouteResolution;
  readonly reserved_at: string;
}): RouteBudgetReservationRecord {
  const { resolution } = input;
  if (resolution.status !== 'resolved_unverified') {
    throw new Error('Reserva de orçamento exige resolução resolved_unverified; estado recebido: ' + resolution.status + '.');
  }
  if (resolution.task_id === null || resolution.workspace_id === null || resolution.risk_level === null) {
    throw new Error('Reserva de orçamento exige --task: sem tarefa não há teto declarado e nada se reserva.');
  }
  if (!TASK_ID_PATTERN.test(resolution.task_id)) throw new Error('Task ID inválido para reserva de orçamento de rota.');
  if (!WORKSPACE_PATTERN.test(resolution.workspace_id)) throw new Error('Workspace da tarefa inválido para reserva de orçamento de rota.');
  if (!PROFILE_PATTERN.test(resolution.logical_profile)) throw new Error('Perfil lógico inválido para reserva de orçamento de rota.');
  if (!CAPABILITY_PATTERN.test(resolution.capability)) throw new Error('Capability do perfil inválida para reserva de orçamento de rota.');
  if (!RISK_LEVELS.has(resolution.risk_level)) throw new Error('Nível de risco da tarefa inválido para reserva de orçamento de rota.');
  if (!Number.isFinite(Date.parse(input.reserved_at))) throw new Error('Timestamp da reserva inválido.');
  const budget = resolution.budget;
  if (budget.source !== 'task_envelope'
    || budget.max_estimated_cost === null || budget.currency === null
    || budget.max_runtime_seconds === null
    || typeof budget.max_estimated_cost !== 'number' || !Number.isFinite(budget.max_estimated_cost) || budget.max_estimated_cost < 0
    || !/^[A-Z]{3}$/.test(budget.currency)
    || !Number.isInteger(budget.max_runtime_seconds) || budget.max_runtime_seconds < 1
    || (budget.max_model_calls !== null && (!Number.isInteger(budget.max_model_calls) || budget.max_model_calls < 1))) {
    throw new Error('Reserva de orçamento exige teto declarado válido do envelope da tarefa.');
  }
  if (!Number.isInteger(resolution.candidate_count) || resolution.candidate_count < 1) {
    throw new Error('Reserva de orçamento exige resolução com candidates declarados.');
  }
  const declared: RouteBudgetReservationBudget = {
    source: 'task_envelope',
    max_estimated_cost: budget.max_estimated_cost,
    currency: budget.currency,
    max_runtime_seconds: budget.max_runtime_seconds,
    max_model_calls: budget.max_model_calls,
    cost_verification: 'unverified',
  };
  const fields: ReservationFingerprintFields = {
    logical_profile: resolution.logical_profile,
    capability: resolution.capability,
    workspace_id: resolution.workspace_id,
    task_id: resolution.task_id,
    risk_level: resolution.risk_level,
    budget: declared,
    candidate_count: resolution.candidate_count,
    require_independent_review: resolution.require_independent_review,
    require_different_runtime_or_model: resolution.require_different_runtime_or_model,
  };
  return {
    schema_version: 1,
    reservation_id: routeBudgetReservationId(resolution.task_id, resolution.logical_profile),
    logical_profile: resolution.logical_profile,
    capability: resolution.capability,
    workspace_id: resolution.workspace_id,
    task_id: resolution.task_id,
    risk_level: resolution.risk_level,
    budget: declared,
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    status: 'reserved_unverified',
    resolution_status: 'resolved_unverified',
    candidate_count: resolution.candidate_count,
    require_independent_review: resolution.require_independent_review,
    require_different_runtime_or_model: resolution.require_different_runtime_or_model,
    fingerprint_sha256: routeBudgetReservationFingerprint(fields),
    created_at: input.reserved_at,
    dispatch_authorized: false,
  };
}

const RECORD_KEYS = new Set([
  'schema_version', 'reservation_id', 'logical_profile', 'capability', 'workspace_id', 'task_id',
  'risk_level', 'budget', 'cost_verification', 'quota_state', 'declared_ceiling_is_not_official_quota',
  'status', 'resolution_status', 'candidate_count', 'require_independent_review',
  'require_different_runtime_or_model', 'fingerprint_sha256', 'created_at', 'dispatch_authorized',
]);

function parseStoredRecord(id: string, value: unknown): RouteBudgetReservationRecord {
  const fail = (): never => { throw new Error('Registro de reserva de orçamento de rota inválido: ' + id + '.'); };
  if (!isRecord(value) || Object.keys(value).some((key) => !RECORD_KEYS.has(key))) fail();
  const stored = value as Record<string, unknown>;
  if (stored.schema_version !== 1 || stored.reservation_id !== id || !ID_PATTERN.test(id)) fail();
  if (typeof stored.logical_profile !== 'string' || !PROFILE_PATTERN.test(stored.logical_profile)) fail();
  if (typeof stored.capability !== 'string' || !CAPABILITY_PATTERN.test(stored.capability)) fail();
  if (typeof stored.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(stored.workspace_id)) fail();
  if (typeof stored.task_id !== 'string' || !TASK_ID_PATTERN.test(stored.task_id)) fail();
  if (typeof stored.risk_level !== 'string' || !RISK_LEVELS.has(stored.risk_level)) fail();
  if (routeBudgetReservationId(stored.task_id as string, stored.logical_profile as string) !== id) fail();
  if (stored.cost_verification !== 'unverified' || stored.quota_state !== 'unverified') fail();
  if (stored.declared_ceiling_is_not_official_quota !== true) fail();
  if (stored.status !== 'reserved_unverified' || stored.resolution_status !== 'resolved_unverified') fail();
  if (stored.dispatch_authorized !== false) fail();
  if (typeof stored.candidate_count !== 'number' || !Number.isInteger(stored.candidate_count) || stored.candidate_count < 1) fail();
  if (typeof stored.require_independent_review !== 'boolean' || typeof stored.require_different_runtime_or_model !== 'boolean') fail();
  if (typeof stored.created_at !== 'string' || !Number.isFinite(Date.parse(stored.created_at))) fail();
  if (typeof stored.fingerprint_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(stored.fingerprint_sha256)) fail();
  if (!isRecord(stored.budget) || Object.keys(stored.budget).some((key) => !['source', 'max_estimated_cost', 'currency', 'max_runtime_seconds', 'max_model_calls', 'cost_verification'].includes(key))) fail();
  const budget = stored.budget as Record<string, unknown>;
  if (budget.source !== 'task_envelope' || budget.cost_verification !== 'unverified') fail();
  if (typeof budget.max_estimated_cost !== 'number' || !Number.isFinite(budget.max_estimated_cost) || budget.max_estimated_cost < 0) fail();
  if (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency)) fail();
  if (typeof budget.max_runtime_seconds !== 'number' || !Number.isInteger(budget.max_runtime_seconds) || budget.max_runtime_seconds < 1) fail();
  if (budget.max_model_calls !== null && (typeof budget.max_model_calls !== 'number' || !Number.isInteger(budget.max_model_calls) || budget.max_model_calls < 1)) fail();
  const record = value as unknown as RouteBudgetReservationRecord;
  // The stored fingerprint must recompute from the stored fields: a record
  // edited by hand is detected instead of silently trusted.
  const recomputed = routeBudgetReservationFingerprint({
    logical_profile: record.logical_profile,
    capability: record.capability,
    workspace_id: record.workspace_id,
    task_id: record.task_id,
    risk_level: record.risk_level,
    budget: record.budget,
    candidate_count: record.candidate_count,
    require_independent_review: record.require_independent_review,
    require_different_runtime_or_model: record.require_different_runtime_or_model,
  });
  if (recomputed !== record.fingerprint_sha256) fail();
  return record;
}

export async function listRouteBudgetReservations(
  stateDirectory: string,
): Promise<readonly RouteBudgetReservationRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await readPrivateJsonRecords(stateDirectory, DIRECTORY, ID_PATTERN, MAX_RECORD_BYTES);
  return entries
    .map(({ id, value }) => parseStoredRecord(id, value))
    .sort((a, b) => a.reservation_id.localeCompare(b.reservation_id));
}

async function reservationsDirectory(stateDirectory: string): Promise<string> {
  const stateRoot = await realpath(stateDirectory);
  const directory = join(stateRoot, DIRECTORY);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de reservas de orçamento de rota inválido ou com permissões amplas.');
  }
  const canonical = await realpath(directory);
  if (!isWithinRoot(stateRoot, canonical)) {
    throw new Error('Diretório de reservas de orçamento de rota resolve para fora do estado local.');
  }
  return canonical;
}

// Persists a reservation without ever overwriting an existing record: the
// content is written to a private temporary file, synced, and published by
// hard link, which fails when the target already exists. An identical
// replay returns the stored record (`created: false`); the same key with a
// divergent fingerprint fails closed. There is no release, expiry or debit
// in this slice: reserving never authorizes execution.
export async function reserveRouteBudget(
  stateDirectory: string,
  record: RouteBudgetReservationRecord,
): Promise<RouteBudgetReservationResult> {
  const validated = parseStoredRecord(record.reservation_id, record);
  const directory = await reservationsDirectory(stateDirectory);
  const target = join(directory, validated.reservation_id + '.json');
  const temporary = join(directory, '.' + validated.reservation_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
    await handle.writeFile(JSON.stringify(validated, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await link(temporary, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = (await listRouteBudgetReservations(stateDirectory))
        .find((candidate) => candidate.reservation_id === validated.reservation_id);
      if (!existing) throw new Error('Reserva de orçamento de rota já existe mas não pôde ser lida: ' + validated.reservation_id + '.');
      if (existing.fingerprint_sha256 !== validated.fingerprint_sha256) {
        throw new Error('Reserva divergente para a mesma tarefa e perfil: fingerprint difere da reserva já persistida (' + validated.reservation_id + ').');
      }
      await rm(temporary, { force: true });
      return { record: existing, created: false };
    }
    await syncDirectory(directory);
    await rm(temporary, { force: true });
    await syncDirectory(directory);
    return { record: validated, created: true };
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
