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
// candidate reference and authorizes no dispatch or debit.
// Capability support, provider enablement, quota and cost stay `unverified`.
// The explicit local release (Frente 59) is a *separate* record bound to this
// reservation by id+fingerprint; it never rewrites the reservation and also
// authorizes no dispatch. Partial local consumption (Frente 61) is likewise
// a separate append-only record per explicit invocation, bounded fail-closed
// by the same persisted declared ceiling. Optional deterministic local
// expiry (Frente 99, `--ttl-seconds`) is additive only: `ttl_seconds` and the
// canonical `expires_at` (= created_at + ttl) persist on the reservation,
// legacy records without them keep validating and replaying byte-identically,
// an expired reservation accepts no new consumption or release, and the
// read-only projection merely classifies it expired without writing. See
// docs/29.

export const ROUTE_RESERVATION_EVENT_TYPE = 'route.budget_reserved';
export const ROUTE_RELEASE_EVENT_TYPE = 'route.budget_released';
export const ROUTE_CONSUMPTION_EVENT_TYPE = 'route.budget_consumed';

// Optional local TTL bounds (Frente 99): whole seconds, at least one second
// (a zero TTL would persist an already-expired reservation) and at most one
// year, so `expires_at` always stays a representable canonical timestamp.
export const ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS = 31_536_000;

const DIRECTORY = 'route-reservations';
const RELEASE_FILE_PREFIX = 'release-';
const RELEASE_ID_PATTERN = /^release-[a-f0-9]{64}$/;
const CONSUMPTION_FILE_PREFIX = 'consumption-';
const CONSUMPTION_ID_PATTERN = /^consumption-[a-f0-9]{64}$/;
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
  // Optional deterministic local expiry (Frente 99): both fields are present
  // together or both absent; legacy Frente 57 records carry neither.
  readonly ttl_seconds?: number;
  readonly expires_at?: string;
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
  readonly ttl_seconds?: number;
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
  if (input.ttl_seconds !== undefined
    && (!Number.isInteger(input.ttl_seconds) || input.ttl_seconds < 1
      || input.ttl_seconds > ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS)) {
    throw new Error('TTL da reserva inválido: informe um número inteiro de segundos entre 1 e '
      + ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS + '.');
  }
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
    ...(input.ttl_seconds !== undefined
      ? {
        ttl_seconds: input.ttl_seconds,
        expires_at: new Date(Date.parse(input.reserved_at) + input.ttl_seconds * 1000).toISOString(),
      }
      : {}),
    dispatch_authorized: false,
  };
}

// Pure deterministic expiry classification (Frente 99): a reservation is
// expired at instant `at` when it carries `expires_at` and that instant is
// at or past it (`expires_at <= at`, the same boundary the local grant
// evaluators use). Reservations without TTL never expire. This only
// classifies; it never mutates the record or any persisted state.
export function routeBudgetReservationExpiredAt(
  record: RouteBudgetReservationRecord,
  at: string,
): boolean {
  if (!Number.isFinite(Date.parse(at))) throw new Error('Timestamp de avaliação da reserva inválido.');
  if (record.expires_at === undefined) return false;
  return Date.parse(record.expires_at) <= Date.parse(at);
}

const RECORD_KEYS = new Set([
  'schema_version', 'reservation_id', 'logical_profile', 'capability', 'workspace_id', 'task_id',
  'risk_level', 'budget', 'cost_verification', 'quota_state', 'declared_ceiling_is_not_official_quota',
  'status', 'resolution_status', 'candidate_count', 'require_independent_review',
  'require_different_runtime_or_model', 'fingerprint_sha256', 'created_at', 'ttl_seconds', 'expires_at',
  'dispatch_authorized',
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
  // Optional expiry (Frente 99): `ttl_seconds` and `expires_at` appear
  // together or not at all (legacy records carry neither). `expires_at`
  // must be the canonical `toISOString()` instant exactly `ttl_seconds`
  // after `created_at`, so a hand-edited expiry or TTL is detected on
  // reread instead of silently trusted. The v1 fingerprint deliberately
  // stays over the ceiling fields only: legacy records keep validating
  // and replaying byte-identically, and replay divergence on TTL is
  // checked explicitly in `reserveRouteBudget`.
  const hasTtl = 'ttl_seconds' in stored;
  const hasExpiresAt = 'expires_at' in stored;
  if (hasTtl !== hasExpiresAt) fail();
  if (hasTtl) {
    if (typeof stored.ttl_seconds !== 'number' || !Number.isInteger(stored.ttl_seconds)
      || stored.ttl_seconds < 1 || stored.ttl_seconds > ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS) fail();
    if (typeof stored.expires_at !== 'string' || !Number.isFinite(Date.parse(stored.expires_at))
      || new Date(Date.parse(stored.expires_at)).toISOString() !== stored.expires_at) fail();
    if (Date.parse(stored.expires_at as string)
      !== Date.parse(stored.created_at as string) + (stored.ttl_seconds as number) * 1000) fail();
  }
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
// divergent fingerprint — or a divergent TTL window (Frente 99: a replay
// with the same TTL at a later instant returns the stored `expires_at`
// untouched, a different or newly added/removed TTL fails closed) — fails
// closed. Reserving never authorizes execution, and expiry is only ever a
// deterministic classification of the persisted window: nothing is
// released, debited or rewritten automatically when it passes.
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
      if ((existing.ttl_seconds ?? null) !== (validated.ttl_seconds ?? null)) {
        throw new Error('Reserva divergente para a mesma tarefa e perfil: TTL difere da reserva já persistida (' + validated.reservation_id + ').');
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

// --- Local release (GUB-014, Frente 59) -----------------------------------
//
// Explicit, singular, auditable release of one persisted reservation. The
// release is a separate metadata-only record (`release-<release_id>.json` in
// the same private `route-reservations/` directory) bound to the reservation
// by `reservation_id` + its v1 fingerprint: Frente 57 records keep validating
// and replaying byte-identically, and reservation listings ignore release
// files (the `release-` prefix never matches the reservation id pattern).
// The binding is the *persisted* reservation, never a fresh resolution: a
// revised envelope or a changed catalog must not block releasing the old
// declared ceiling. No partial debit, no transfer, no provider/model
// selection and no dispatch in this slice. Deterministic expiry (Frente
// 99) is enforced by the store for *new* releases only: a release persisted
// while the reservation was valid stays an idempotent replay even after
// the window passes, but no new release may be created at or after
// `expires_at`. The pure builder stays a projection (it cannot see the
// persisted releases), so the store is the expiry authority here.

export interface RouteBudgetReleaseRecord {
  readonly schema_version: 1;
  readonly release_id: string;
  readonly reservation_id: string;
  readonly fingerprint_sha256: string;
  readonly logical_profile: string;
  readonly capability: string;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly risk_level: string;
  readonly status: 'released_unverified';
  readonly cost_verification: 'unverified';
  readonly quota_state: 'unverified';
  readonly declared_ceiling_is_not_official_quota: true;
  readonly released_at: string;
  readonly dispatch_authorized: false;
}

export interface RouteBudgetReleaseResult {
  readonly record: RouteBudgetReleaseRecord;
  readonly created: boolean;
}

// Deterministic key of a release: bound to exactly one persisted reservation
// (its id and its v1 fingerprint), so a divergent ceiling can never reuse the
// release id of the reservation it diverges from.
export function routeBudgetReleaseId(reservationId: string, fingerprintSha256: string): string {
  if (!ID_PATTERN.test(reservationId)) throw new Error('Reserva de orçamento inválida para baixa de orçamento de rota.');
  if (!/^[a-f0-9]{64}$/.test(fingerprintSha256)) throw new Error('Fingerprint de reserva inválido para baixa de orçamento de rota.');
  return sha256('gubern.route-release.v1|' + reservationId + '|' + fingerprintSha256);
}

// Pure projection of a persisted reservation into its release record.
// Fail-closed: the reservation is fully revalidated (strict keys, patterns
// and fingerprint recomputation), so a tampered or divergent record is
// refused here and the input is never mutated.
export function buildRouteBudgetRelease(input: {
  readonly reservation: RouteBudgetReservationRecord;
  readonly released_at: string;
}): RouteBudgetReleaseRecord {
  if (!Number.isFinite(Date.parse(input.released_at))) throw new Error('Timestamp da baixa inválido.');
  const reservation = parseStoredRecord(input.reservation.reservation_id, input.reservation);
  return {
    schema_version: 1,
    release_id: routeBudgetReleaseId(reservation.reservation_id, reservation.fingerprint_sha256),
    reservation_id: reservation.reservation_id,
    fingerprint_sha256: reservation.fingerprint_sha256,
    logical_profile: reservation.logical_profile,
    capability: reservation.capability,
    workspace_id: reservation.workspace_id,
    task_id: reservation.task_id,
    risk_level: reservation.risk_level,
    status: 'released_unverified',
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    released_at: input.released_at,
    dispatch_authorized: false,
  };
}

const RELEASE_RECORD_KEYS = new Set([
  'schema_version', 'release_id', 'reservation_id', 'fingerprint_sha256', 'logical_profile',
  'capability', 'workspace_id', 'task_id', 'risk_level', 'status', 'cost_verification',
  'quota_state', 'declared_ceiling_is_not_official_quota', 'released_at', 'dispatch_authorized',
]);

function parseStoredRelease(fileId: string, value: unknown): RouteBudgetReleaseRecord {
  const fail = (): never => { throw new Error('Registro de baixa de orçamento de rota inválido: ' + fileId + '.'); };
  if (!RELEASE_ID_PATTERN.test(fileId)) fail();
  if (!isRecord(value) || Object.keys(value).some((key) => !RELEASE_RECORD_KEYS.has(key))) fail();
  const stored = value as Record<string, unknown>;
  if (stored.schema_version !== 1) fail();
  if (typeof stored.release_id !== 'string' || RELEASE_FILE_PREFIX + stored.release_id !== fileId) fail();
  if (typeof stored.reservation_id !== 'string' || !ID_PATTERN.test(stored.reservation_id)) fail();
  if (typeof stored.fingerprint_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(stored.fingerprint_sha256)) fail();
  if (routeBudgetReleaseId(stored.reservation_id as string, stored.fingerprint_sha256 as string) !== stored.release_id) fail();
  if (typeof stored.logical_profile !== 'string' || !PROFILE_PATTERN.test(stored.logical_profile)) fail();
  if (typeof stored.capability !== 'string' || !CAPABILITY_PATTERN.test(stored.capability)) fail();
  if (typeof stored.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(stored.workspace_id)) fail();
  if (typeof stored.task_id !== 'string' || !TASK_ID_PATTERN.test(stored.task_id)) fail();
  if (typeof stored.risk_level !== 'string' || !RISK_LEVELS.has(stored.risk_level)) fail();
  if (routeBudgetReservationId(stored.task_id as string, stored.logical_profile as string) !== stored.reservation_id) fail();
  if (stored.status !== 'released_unverified') fail();
  if (stored.cost_verification !== 'unverified' || stored.quota_state !== 'unverified') fail();
  if (stored.declared_ceiling_is_not_official_quota !== true) fail();
  if (stored.dispatch_authorized !== false) fail();
  if (typeof stored.released_at !== 'string' || !Number.isFinite(Date.parse(stored.released_at))) fail();
  return value as unknown as RouteBudgetReleaseRecord;
}

export async function listRouteBudgetReleases(
  stateDirectory: string,
): Promise<readonly RouteBudgetReleaseRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await readPrivateJsonRecords(stateDirectory, DIRECTORY, RELEASE_ID_PATTERN, MAX_RECORD_BYTES);
  return entries
    .map(({ id, value }) => parseStoredRelease(id, value))
    .sort((a, b) => a.release_id.localeCompare(b.release_id));
}

// Persists a release without ever overwriting anything: the bound reservation
// must exist in the store with the same fingerprint (absent or divergent
// fails closed before any directory is created), an existing release for the
// same reservation is an idempotent replay, and a second release with a
// divergent fingerprint fails closed. Publication is the same private
// temporary-file + hard-link pattern as the reservation itself.
export async function releaseRouteBudget(
  stateDirectory: string,
  record: RouteBudgetReleaseRecord,
): Promise<RouteBudgetReleaseResult> {
  const validated = parseStoredRelease(RELEASE_FILE_PREFIX + record.release_id, record);
  const reservations = await listRouteBudgetReservations(stateDirectory);
  const reservation = reservations.find((candidate) => candidate.reservation_id === validated.reservation_id);
  if (!reservation) {
    throw new Error('Reserva de orçamento não encontrada para baixa: ' + validated.reservation_id + '.');
  }
  if (reservation.fingerprint_sha256 !== validated.fingerprint_sha256
    || reservation.logical_profile !== validated.logical_profile
    || reservation.capability !== validated.capability
    || reservation.workspace_id !== validated.workspace_id
    || reservation.task_id !== validated.task_id
    || reservation.risk_level !== validated.risk_level) {
    throw new Error('Baixa divergente da reserva persistida: fingerprint difere da reserva já persistida (' + validated.reservation_id + ').');
  }
  const existingReleases = await listRouteBudgetReleases(stateDirectory);
  const existing = existingReleases.find((candidate) => candidate.reservation_id === validated.reservation_id);
  if (existing) {
    if (existing.fingerprint_sha256 !== validated.fingerprint_sha256 || existing.release_id !== validated.release_id) {
      throw new Error('Baixa divergente da reserva persistida: fingerprint difere da baixa já persistida (' + validated.reservation_id + ').');
    }
    return { record: existing, created: false };
  }
  if (routeBudgetReservationExpiredAt(reservation, validated.released_at)) {
    throw new Error('Reserva de orçamento expirada não aceita baixa nova: ' + validated.reservation_id + '.');
  }
  const directory = await reservationsDirectory(stateDirectory);
  const target = join(directory, RELEASE_FILE_PREFIX + validated.release_id + '.json');
  const temporary = join(directory, '.' + RELEASE_FILE_PREFIX + validated.release_id + '.' + randomUUID() + '.tmp');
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
      const raced = (await listRouteBudgetReleases(stateDirectory))
        .find((candidate) => candidate.reservation_id === validated.reservation_id);
      if (!raced) throw new Error('Baixa de orçamento de rota já existe mas não pôde ser lida: ' + validated.reservation_id + '.');
      if (raced.fingerprint_sha256 !== validated.fingerprint_sha256 || raced.release_id !== validated.release_id) {
        throw new Error('Baixa divergente da reserva persistida: fingerprint difere da baixa já persistida (' + validated.reservation_id + ').');
      }
      await rm(temporary, { force: true });
      return { record: raced, created: false };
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

// --- Partial local consumption (GUB-014, Frente 61) ------------------------
//
// Explicit, append-only partial consumption of the *declared* ceiling
// against one persisted reservation. Each invocation is a distinct record
// (`consumption-<consumption_id>.json` in the same private directory), bound
// to the reservation by id + v1 fingerprint and chained by sequence and
// accumulated amount: replaying the same value is a new consumption, never a
// replay. The binding is the persisted reservation (no fresh resolution, no
// catalog, no envelope), the accumulated validated total plus the new amount
// may reach but never exceed the declared ceiling, and a released reservation
// refuses consumption. Deterministic expiry (Frente 99) likewise refuses any
// consumption at or after the persisted `expires_at`, in both the pure
// builder and the store. Nothing here imports worker-reported usage, selects a
// provider/model, releases the remainder or authorizes dispatch; the release
// stays the separate `route release` verb. The read-only `route budget`
// projection (Frente 67) composes those persisted records without writing
// anything. See docs/29.

export interface RouteBudgetConsumptionRecord {
  readonly schema_version: 1;
  readonly consumption_id: string;
  readonly reservation_id: string;
  readonly fingerprint_sha256: string;
  readonly logical_profile: string;
  readonly capability: string;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly risk_level: string;
  readonly sequence: number;
  readonly amount: number;
  readonly currency: string;
  readonly accumulated_before: number;
  readonly accumulated_after: number;
  readonly status: 'consumed_unverified';
  readonly cost_verification: 'unverified';
  readonly quota_state: 'unverified';
  readonly declared_ceiling_is_not_official_quota: true;
  readonly consumed_at: string;
  readonly dispatch_authorized: false;
}

export interface RouteBudgetConsumptionResult {
  readonly record: RouteBudgetConsumptionRecord;
  readonly accumulated_amount: number;
  readonly remaining_amount: number;
}

interface ConsumptionIdFields {
  readonly reservation_id: string;
  readonly fingerprint_sha256: string;
  readonly sequence: number;
  readonly accumulated_before: number;
  readonly amount: number;
  readonly currency: string;
}

// Deterministic key of a consumption: reservation id + fingerprint, the
// position in the consumption chain and the accumulated/value preimage, so a
// hand-edited amount, sequence or accumulated total is detectable on reread.
export function routeBudgetConsumptionId(fields: ConsumptionIdFields): string {
  if (!ID_PATTERN.test(fields.reservation_id)) throw new Error('Reserva de orçamento inválida para consumo de orçamento de rota.');
  if (!/^[a-f0-9]{64}$/.test(fields.fingerprint_sha256)) throw new Error('Fingerprint de reserva inválido para consumo de orçamento de rota.');
  if (!Number.isInteger(fields.sequence) || fields.sequence < 1) throw new Error('Sequência de consumo inválida para consumo de orçamento de rota.');
  if (typeof fields.accumulated_before !== 'number' || !Number.isFinite(fields.accumulated_before) || fields.accumulated_before < 0) throw new Error('Acumulado de consumo inválido para consumo de orçamento de rota.');
  if (typeof fields.amount !== 'number' || !Number.isFinite(fields.amount) || fields.amount <= 0) throw new Error('Valor de consumo inválido para consumo de orçamento de rota.');
  if (!/^[A-Z]{3}$/.test(fields.currency)) throw new Error('Moeda inválida para consumo de orçamento de rota.');
  return sha256('gubern.route-consumption.v1|' + fields.reservation_id + '|' + fields.fingerprint_sha256
    + '|' + String(fields.sequence) + '|' + String(fields.accumulated_before)
    + '|' + String(fields.amount) + '|' + fields.currency);
}

const CONSUMPTION_RECORD_KEYS = new Set([
  'schema_version', 'consumption_id', 'reservation_id', 'fingerprint_sha256', 'logical_profile',
  'capability', 'workspace_id', 'task_id', 'risk_level', 'sequence', 'amount', 'currency',
  'accumulated_before', 'accumulated_after', 'status', 'cost_verification', 'quota_state',
  'declared_ceiling_is_not_official_quota', 'consumed_at', 'dispatch_authorized',
]);

function parseStoredConsumption(fileId: string, value: unknown): RouteBudgetConsumptionRecord {
  const fail = (): never => { throw new Error('Registro de consumo de orçamento de rota inválido: ' + fileId + '.'); };
  if (!CONSUMPTION_ID_PATTERN.test(fileId)) fail();
  if (!isRecord(value) || Object.keys(value).some((key) => !CONSUMPTION_RECORD_KEYS.has(key))) fail();
  const stored = value as Record<string, unknown>;
  if (stored.schema_version !== 1) fail();
  if (typeof stored.consumption_id !== 'string' || CONSUMPTION_FILE_PREFIX + stored.consumption_id !== fileId) fail();
  if (typeof stored.reservation_id !== 'string' || !ID_PATTERN.test(stored.reservation_id)) fail();
  if (typeof stored.fingerprint_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(stored.fingerprint_sha256)) fail();
  if (typeof stored.logical_profile !== 'string' || !PROFILE_PATTERN.test(stored.logical_profile)) fail();
  if (typeof stored.capability !== 'string' || !CAPABILITY_PATTERN.test(stored.capability)) fail();
  if (typeof stored.workspace_id !== 'string' || !WORKSPACE_PATTERN.test(stored.workspace_id)) fail();
  if (typeof stored.task_id !== 'string' || !TASK_ID_PATTERN.test(stored.task_id)) fail();
  if (typeof stored.risk_level !== 'string' || !RISK_LEVELS.has(stored.risk_level)) fail();
  if (routeBudgetReservationId(stored.task_id as string, stored.logical_profile as string) !== stored.reservation_id) fail();
  if (typeof stored.sequence !== 'number' || !Number.isInteger(stored.sequence) || stored.sequence < 1) fail();
  if (typeof stored.amount !== 'number' || !Number.isFinite(stored.amount) || stored.amount <= 0) fail();
  if (typeof stored.currency !== 'string' || !/^[A-Z]{3}$/.test(stored.currency)) fail();
  if (typeof stored.accumulated_before !== 'number' || !Number.isFinite(stored.accumulated_before) || stored.accumulated_before < 0) fail();
  if (typeof stored.accumulated_after !== 'number' || !Number.isFinite(stored.accumulated_after)
    || stored.accumulated_after !== (stored.accumulated_before as number) + (stored.amount as number)) fail();
  if (routeBudgetConsumptionId({
    reservation_id: stored.reservation_id as string,
    fingerprint_sha256: stored.fingerprint_sha256 as string,
    sequence: stored.sequence as number,
    accumulated_before: stored.accumulated_before as number,
    amount: stored.amount as number,
    currency: stored.currency as string,
  }) !== stored.consumption_id) fail();
  if (stored.status !== 'consumed_unverified') fail();
  if (stored.cost_verification !== 'unverified' || stored.quota_state !== 'unverified') fail();
  if (stored.declared_ceiling_is_not_official_quota !== true) fail();
  if (stored.dispatch_authorized !== false) fail();
  if (typeof stored.consumed_at !== 'string' || !Number.isFinite(Date.parse(stored.consumed_at))) fail();
  return value as unknown as RouteBudgetConsumptionRecord;
}

// Revalidates the consumption chain of one reservation from already-parsed
// records: contiguous sequences from 1, echoes bound to the reservation,
// one currency (the declared one) and an accumulated total recomputed from
// the amounts, reaching but never exceeding the declared ceiling. Returns
// the next sequence and accumulated-before for a new consumption.
function validateConsumptionChain(
  reservation: RouteBudgetReservationRecord,
  consumptions: readonly RouteBudgetConsumptionRecord[],
): { readonly sequence: number; readonly accumulated_before: number } {
  const fail = (): never => { throw new Error('Registro de consumo de orçamento de rota inválido: cadeia de consumos da reserva ' + reservation.reservation_id + '.'); };
  const ordered = [...consumptions].sort((a, b) => a.sequence - b.sequence);
  let accumulated = 0;
  for (let index = 0; index < ordered.length; index += 1) {
    const record = ordered[index]!;
    if (record.sequence !== index + 1) fail();
    if (record.reservation_id !== reservation.reservation_id
      || record.fingerprint_sha256 !== reservation.fingerprint_sha256
      || record.logical_profile !== reservation.logical_profile
      || record.capability !== reservation.capability
      || record.workspace_id !== reservation.workspace_id
      || record.task_id !== reservation.task_id
      || record.risk_level !== reservation.risk_level) fail();
    if (record.currency !== reservation.budget.currency) fail();
    if (record.accumulated_before !== accumulated) fail();
    if (record.accumulated_after !== accumulated + record.amount) fail();
    accumulated = record.accumulated_after;
    if (accumulated > reservation.budget.max_estimated_cost) fail();
  }
  return { sequence: ordered.length + 1, accumulated_before: accumulated };
}

// Pure projection of one explicit consumption against a persisted
// reservation. Fail-closed: the reservation and every existing consumption
// of its chain are fully revalidated, the currency is normalized and must
// equal the declared one, the amount must be finite and positive, and the
// accumulated total may reach but never exceed the declared ceiling.
export function buildRouteBudgetConsumption(input: {
  readonly reservation: RouteBudgetReservationRecord;
  readonly consumptions: readonly RouteBudgetConsumptionRecord[];
  readonly amount: number;
  readonly currency: string;
  readonly consumed_at: string;
}): RouteBudgetConsumptionRecord {
  if (!Number.isFinite(Date.parse(input.consumed_at))) throw new Error('Timestamp do consumo inválido.');
  const reservation = parseStoredRecord(input.reservation.reservation_id, input.reservation);
  if (routeBudgetReservationExpiredAt(reservation, input.consumed_at)) {
    throw new Error('Reserva de orçamento expirada não aceita consumo: ' + reservation.reservation_id + '.');
  }
  if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error('Valor de consumo inválido: informe um valor finito maior que zero.');
  }
  if (typeof input.currency !== 'string') throw new Error('Moeda inválida para consumo de orçamento de rota.');
  const currency = input.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Moeda inválida para consumo de orçamento de rota.');
  if (currency !== reservation.budget.currency) {
    throw new Error('Moeda divergente do teto declarado da reserva (' + reservation.reservation_id + ').');
  }
  const existing = input.consumptions
    .map((record) => parseStoredConsumption(CONSUMPTION_FILE_PREFIX + record.consumption_id, record))
    .filter((record) => record.reservation_id === reservation.reservation_id);
  if (existing.length !== input.consumptions.length) {
    throw new Error('Consumo divergente da reserva persistida: consumo de outra reserva na cadeia (' + reservation.reservation_id + ').');
  }
  const next = validateConsumptionChain(reservation, existing);
  const accumulatedAfter = next.accumulated_before + input.amount;
  if (accumulatedAfter > reservation.budget.max_estimated_cost) {
    throw new Error('Consumo excede o teto declarado da reserva (' + reservation.reservation_id + ').');
  }
  return {
    schema_version: 1,
    consumption_id: routeBudgetConsumptionId({
      reservation_id: reservation.reservation_id,
      fingerprint_sha256: reservation.fingerprint_sha256,
      sequence: next.sequence,
      accumulated_before: next.accumulated_before,
      amount: input.amount,
      currency,
    }),
    reservation_id: reservation.reservation_id,
    fingerprint_sha256: reservation.fingerprint_sha256,
    logical_profile: reservation.logical_profile,
    capability: reservation.capability,
    workspace_id: reservation.workspace_id,
    task_id: reservation.task_id,
    risk_level: reservation.risk_level,
    sequence: next.sequence,
    amount: input.amount,
    currency,
    accumulated_before: next.accumulated_before,
    accumulated_after: accumulatedAfter,
    status: 'consumed_unverified',
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    consumed_at: input.consumed_at,
    dispatch_authorized: false,
  };
}

export async function listRouteBudgetConsumptions(
  stateDirectory: string,
): Promise<readonly RouteBudgetConsumptionRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await readPrivateJsonRecords(stateDirectory, DIRECTORY, CONSUMPTION_ID_PATTERN, MAX_RECORD_BYTES);
  const records = entries
    .map(({ id, value }) => parseStoredConsumption(id, value))
    .sort((a, b) => a.reservation_id.localeCompare(b.reservation_id) || a.sequence - b.sequence);
  // Chain arithmetic per reservation, without trusting any single record: a
  // missing link surfaces as a sequence gap and an edited accumulated total
  // no longer recomputes from the amounts.
  let currentReservationId: string | undefined;
  let expectedSequence = 1;
  let accumulated = 0;
  let currency: string | undefined;
  for (const record of records) {
    if (record.reservation_id !== currentReservationId) {
      currentReservationId = record.reservation_id;
      expectedSequence = 1;
      accumulated = 0;
      currency = record.currency;
    }
    if (record.sequence !== expectedSequence
      || record.currency !== currency
      || record.accumulated_before !== accumulated
      || record.accumulated_after !== accumulated + record.amount) {
      throw new Error('Registro de consumo de orçamento de rota inválido: ' + record.consumption_id + '.');
    }
    accumulated = record.accumulated_after;
    expectedSequence += 1;
  }
  return records;
}

// Persists one consumption without ever overwriting anything and without
// idempotent replay: the bound reservation must exist with the same
// fingerprint and echoed fields, must not be released, and the record must
// continue the persisted chain exactly (next sequence and accumulated-before
// recomputed from the validated consumptions). Publication is the same
// private temporary-file + hard-link pattern as reservation and release; a
// concurrent collision on the same consumption id fails closed with no
// partial write and no automatic retry.
export async function consumeRouteBudget(
  stateDirectory: string,
  record: RouteBudgetConsumptionRecord,
): Promise<RouteBudgetConsumptionResult> {
  const validated = parseStoredConsumption(CONSUMPTION_FILE_PREFIX + record.consumption_id, record);
  const reservations = await listRouteBudgetReservations(stateDirectory);
  const reservation = reservations.find((candidate) => candidate.reservation_id === validated.reservation_id);
  if (!reservation) {
    throw new Error('Reserva de orçamento não encontrada para consumo: ' + validated.reservation_id + '.');
  }
  if (reservation.fingerprint_sha256 !== validated.fingerprint_sha256
    || reservation.logical_profile !== validated.logical_profile
    || reservation.capability !== validated.capability
    || reservation.workspace_id !== validated.workspace_id
    || reservation.task_id !== validated.task_id
    || reservation.risk_level !== validated.risk_level
    || reservation.budget.currency !== validated.currency) {
    throw new Error('Consumo divergente da reserva persistida: fingerprint difere da reserva já persistida (' + validated.reservation_id + ').');
  }
  const releases = await listRouteBudgetReleases(stateDirectory);
  if (releases.some((candidate) => candidate.reservation_id === validated.reservation_id)) {
    throw new Error('Reserva de orçamento já liberada não aceita consumo: ' + validated.reservation_id + '.');
  }
  if (routeBudgetReservationExpiredAt(reservation, validated.consumed_at)) {
    throw new Error('Reserva de orçamento expirada não aceita consumo: ' + validated.reservation_id + '.');
  }
  const existing = (await listRouteBudgetConsumptions(stateDirectory))
    .filter((candidate) => candidate.reservation_id === validated.reservation_id);
  const next = validateConsumptionChain(reservation, existing);
  if (validated.sequence !== next.sequence || validated.accumulated_before !== next.accumulated_before) {
    throw new Error('Consumo divergente do acumulado persistido: sequência ou acumulado não continuam a cadeia já persistida (' + validated.reservation_id + ').');
  }
  if (validated.accumulated_after > reservation.budget.max_estimated_cost) {
    throw new Error('Consumo excede o teto declarado da reserva (' + validated.reservation_id + ').');
  }
  const directory = await reservationsDirectory(stateDirectory);
  const target = join(directory, CONSUMPTION_FILE_PREFIX + validated.consumption_id + '.json');
  const temporary = join(directory, '.' + CONSUMPTION_FILE_PREFIX + validated.consumption_id + '.' + randomUUID() + '.tmp');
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
      throw new Error('Consumo de orçamento de rota já existe para esta sequência: ' + validated.consumption_id + '.');
    }
    await syncDirectory(directory);
    await rm(temporary, { force: true });
    await syncDirectory(directory);
    return {
      record: validated,
      accumulated_amount: validated.accumulated_after,
      remaining_amount: reservation.budget.max_estimated_cost - validated.accumulated_after,
    };
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

// --- Read-only effective-ceiling projection (GUB-014, Frente 67) -----------
//
// Pure, read-only composition of the already-persisted reservation, releases
// and consumptions of one exact task+profile pair: declared ceiling,
// locally accumulated amount, remaining amount and a derived state
// (`reserved`, `partially_consumed`, `fully_consumed`, `expired` or
// `released`), always `unverified`. It writes nothing, imports no
// worker-reported usage, makes no fresh resolution and selects no
// provider/model. Every input record is revalidated here (strict parsers),
// the consumption chain is recomputed (contiguous sequence, coherent
// accumulated totals, declared currency, echoes bound to the selected
// reservation, never over the ceiling), at most one release may be bound
// to the reservation (fingerprint and echoed fields equal to the persisted
// reservation) and no consumption may be posted after that release. Any
// divergence fails closed before any projection is returned; records of
// other task+profile pairs are parsed but never summed into this scope.
//
// Deterministic expiry (Frente 99) is classified against the explicit
// `evaluated_at` instant (the CLI passes the current instant; the builder
// defaults to it): `expired` is the purely temporal fact
// (`expires_at <= evaluated_at`), while the derived `status` keeps
// precedence `released` > `expired` > `fully_consumed` >
// `partially_consumed` > `reserved` — a release persisted while valid is a
// fact expiry cannot rewrite. `remaining_amount` stays the arithmetic
// remainder of the declared ceiling in every state; when `status` is
// `expired` that remainder is freed (no longer consumable) and the report
// says so instead of presenting it as available. A consumption or release
// timestamped at/after `expires_at` cannot be produced by the writers, so
// its presence fails the projection closed. See docs/29.

export type RouteBudgetStatus = 'reserved' | 'partially_consumed' | 'fully_consumed' | 'expired' | 'released';

export interface RouteBudgetStatusProjection {
  readonly reservation_id: string;
  readonly logical_profile: string;
  readonly capability: string;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly risk_level: string;
  readonly fingerprint_sha256: string;
  readonly status: RouteBudgetStatus;
  readonly declared_ceiling: number;
  readonly currency: string;
  readonly accumulated_amount: number;
  readonly remaining_amount: number;
  readonly consumption_count: number;
  readonly release_id: string | null;
  readonly released_at: string | null;
  readonly ttl_seconds: number | null;
  readonly expires_at: string | null;
  readonly expired: boolean;
  readonly evaluated_at: string;
  readonly cost_verification: 'unverified';
  readonly quota_state: 'unverified';
  readonly declared_ceiling_is_not_official_quota: true;
  readonly dispatch_authorized: false;
}

export function buildRouteBudgetStatus(input: {
  readonly reservation: RouteBudgetReservationRecord;
  readonly releases: readonly RouteBudgetReleaseRecord[];
  readonly consumptions: readonly RouteBudgetConsumptionRecord[];
  readonly evaluated_at?: string;
}): RouteBudgetStatusProjection {
  const evaluatedAt = input.evaluated_at ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(evaluatedAt))) throw new Error('Timestamp de avaliação da projeção de orçamento inválido.');
  const reservation = parseStoredRecord(input.reservation.reservation_id, input.reservation);
  const fail = (): never => { throw new Error('Registro de orçamento de rota inválido: projeção do teto declarado da reserva ' + reservation.reservation_id + '.'); };
  const releases = input.releases
    .map((record) => parseStoredRelease(RELEASE_FILE_PREFIX + record.release_id, record))
    .filter((record) => record.reservation_id === reservation.reservation_id);
  if (releases.length > 1) fail();
  const release = releases[0];
  if (release !== undefined
    && (release.fingerprint_sha256 !== reservation.fingerprint_sha256
      || release.logical_profile !== reservation.logical_profile
      || release.capability !== reservation.capability
      || release.workspace_id !== reservation.workspace_id
      || release.task_id !== reservation.task_id
      || release.risk_level !== reservation.risk_level)) fail();
  const consumptions = input.consumptions
    .map((record) => parseStoredConsumption(CONSUMPTION_FILE_PREFIX + record.consumption_id, record))
    .filter((record) => record.reservation_id === reservation.reservation_id);
  const chain = validateConsumptionChain(reservation, consumptions);
  if (release !== undefined
    && consumptions.some((record) => Date.parse(record.consumed_at) > Date.parse(release.released_at))) fail();
  if (reservation.expires_at !== undefined
    && consumptions.some((record) => Date.parse(record.consumed_at) >= Date.parse(reservation.expires_at!))) fail();
  if (release !== undefined && reservation.expires_at !== undefined
    && Date.parse(release.released_at) >= Date.parse(reservation.expires_at)) fail();
  const accumulated = chain.accumulated_before;
  const ceiling = reservation.budget.max_estimated_cost;
  const expired = routeBudgetReservationExpiredAt(reservation, evaluatedAt);
  const status: RouteBudgetStatus = release !== undefined
    ? 'released'
    : expired
      ? 'expired'
      : consumptions.length === 0
        ? 'reserved'
        : accumulated === ceiling
          ? 'fully_consumed'
          : 'partially_consumed';
  return {
    reservation_id: reservation.reservation_id,
    logical_profile: reservation.logical_profile,
    capability: reservation.capability,
    workspace_id: reservation.workspace_id,
    task_id: reservation.task_id,
    risk_level: reservation.risk_level,
    fingerprint_sha256: reservation.fingerprint_sha256,
    status,
    declared_ceiling: ceiling,
    currency: reservation.budget.currency,
    accumulated_amount: accumulated,
    remaining_amount: ceiling - accumulated,
    consumption_count: consumptions.length,
    release_id: release?.release_id ?? null,
    released_at: release?.released_at ?? null,
    ttl_seconds: reservation.ttl_seconds ?? null,
    expires_at: reservation.expires_at ?? null,
    expired,
    evaluated_at: evaluatedAt,
    cost_verification: 'unverified',
    quota_state: 'unverified',
    declared_ceiling_is_not_official_quota: true,
    dispatch_authorized: false,
  };
}
