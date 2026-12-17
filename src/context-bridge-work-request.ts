import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import { readPrivateJsonRecords } from './local-records.js';

// Local work request opened through the Context Bridge (GUB-015, Frente 62): a
// metadata-only record persisted on the *consumer* side of the local operator
// state — never written into the producer workspace, never transformed into a
// plan/task and never dispatched. Opening requires the exact
// `project.work_request.create` grant (see context-bridge-access); the record
// itself carries only the bounded title plus routing/status metadata, and the
// ledger event stores no title text. See docs/33.
//
// Optional deterministic TTL (Frente 101, C3-4, same design as the route
// budget reservation of Frente 99): `--ttl-seconds` persists the additive
// `ttl_seconds` + `expires_at` pair; an expired request fails closed for a
// new `accepted` review and for conversion into a plan, while remaining
// auditable read-only. Expiry never rewrites the request, creates state or
// dispatches anything.

export const CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE = 'contextbridge.work_request.created';
export const CONTEXT_BRIDGE_WORK_REQUEST_REVIEWED_EVENT_TYPE = 'contextbridge.work_request.reviewed';
export const CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE = 'contextbridge.work_request.plan_created';
export const CONTEXT_BRIDGE_WORK_REQUEST_COMMENTED_EVENT_TYPE = 'contextbridge.work_request.commented';

const DIRECTORY = 'bridge-work-requests';
const REVIEW_DIRECTORY = 'bridge-work-request-reviews';
const PLAN_DIRECTORY = 'bridge-work-request-plans';
const COMMENT_DIRECTORY = 'bridge-work-request-comments';
const COMMENT_FILE_PREFIX = 'comment-';
const COMMENT_ID_PATTERN = /^comment-[a-f0-9]{64}$/;
const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RECORD_BYTES = 16 * 1024;
export const MAX_WORK_REQUEST_TITLE_LENGTH = 160;
export const MAX_WORK_REQUEST_COMMENT_LENGTH = 500;
export const CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS = 31_536_000;
const ID_PATTERN = /^[a-f0-9]{64}$/;
const WORKSPACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface ContextBridgeWorkRequestRecord {
  readonly schema_version: 1;
  readonly request_id: string;
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly title: string;
  readonly title_length: number;
  readonly status: 'pending_local_review';
  readonly dispatch_authorized: false;
  readonly plan_created: false;
  readonly created_at: string;
  readonly ttl_seconds?: number;
  readonly expires_at?: string;
  readonly fingerprint_sha256: string;
}

export interface ContextBridgeWorkRequestResult {
  readonly record: ContextBridgeWorkRequestRecord;
  readonly created: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertObjectInput(value: unknown, message: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error(message);
}

function assertStateDirectory(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Diretório de estado local do Context Bridge inválido.');
  }
}

function wrapOsError(error: unknown, label: string): Error {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code !== 'string') return error instanceof Error ? error : new Error(label + ' inválido.');
  const wrapped = new Error(label + ' não pôde ser acessado no estado local.');
  if (code === 'ENOENT') (wrapped as NodeJS.ErrnoException).code = 'ENOENT';
  return wrapped;
}

const createChains = new Map<string, Promise<void>>();

function serializeCreate<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = createChains.get(key) ?? Promise.resolve();
  const current = previous.then(run, run);
  const tracked: Promise<void> = current.then(() => undefined, () => undefined);
  createChains.set(key, tracked);
  void tracked.then(() => {
    if (createChains.get(key) === tracked) createChains.delete(key);
  });
  return current;
}

function createQueueKey(stateDirectory: unknown, kind: string): string {
  return (typeof stateDirectory === 'string' ? stateDirectory : '') + '\0' + kind;
}

function assertRecordList<T>(value: unknown, message: string): readonly T[] {
  if (!Array.isArray(value)) throw new Error(message);
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index) || !isRecord(value[index])) throw new Error(message);
  }
  return value as T[];
}

function isWithinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const date = new Date(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  return Number.isFinite(date.getTime()) && match !== null
    && date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() + 1 === Number(match[2])
    && date.getUTCDate() === Number(match[3]) && date.getUTCHours() === Number(match[4])
    && date.getUTCMinutes() === Number(match[5]) && date.getUTCSeconds() === Number(match[6]);
}

// Bounded free text: present, at most 160 characters, no edge whitespace and
// no control characters. The title is operator-supplied metadata, never an
// instruction that this layer executes.
export function validateContextBridgeWorkRequestTitle(title: unknown): string {
  if (typeof title !== 'string' || title !== title.trim()
    || [...title].length < 1 || [...title].length > MAX_WORK_REQUEST_TITLE_LENGTH
    || /[\u0000-\u001f\u007f]/.test(title)) {
    throw new Error('Título do work request inválido: use de 1 a 160 caracteres, sem espaços nas bordas nem caracteres de controle.');
  }
  return title;
}

function assertWorkspacePair(consumerWorkspaceId: unknown, producerWorkspaceId: unknown): void {
  if (typeof consumerWorkspaceId !== 'string' || !WORKSPACE_PATTERN.test(consumerWorkspaceId)
    || typeof producerWorkspaceId !== 'string' || !WORKSPACE_PATTERN.test(producerWorkspaceId)
    || consumerWorkspaceId === producerWorkspaceId) {
    throw new Error('Work request exige workspaces consumidor e produtor distintos e válidos.');
  }
}

// Deterministic key: one consumer + one producer + one exact title hold at
// most one record. Reopening the same request is a replay, never a duplicate.
export function contextBridgeWorkRequestId(
  consumerWorkspaceId: string, producerWorkspaceId: string, title: string,
): string {
  assertWorkspacePair(consumerWorkspaceId, producerWorkspaceId);
  const validTitle = validateContextBridgeWorkRequestTitle(title);
  return sha256('gubern.context-bridge-work-request.v1|' + consumerWorkspaceId + '|' + producerWorkspaceId + '|' + validTitle);
}

interface WorkRequestFingerprintFields {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly title: string;
}

// Canonical fingerprint over exactly the persisted routing/title/status
// fields (never created_at, so an idempotent replay recomputes the same
// fingerprint): any hand edit to title, pair or status is detected on reread.
export function contextBridgeWorkRequestFingerprint(fields: WorkRequestFingerprintFields): string {
  assertObjectInput(fields, 'Campos de fingerprint do work request inválidos.');
  if (typeof fields.consumer_workspace_id !== 'string' || typeof fields.producer_workspace_id !== 'string'
    || typeof fields.title !== 'string') {
    throw new Error('Campos de fingerprint do work request inválidos.');
  }
  return sha256(JSON.stringify({
    consumer_workspace_id: fields.consumer_workspace_id,
    producer_workspace_id: fields.producer_workspace_id,
    title: fields.title,
    status: 'pending_local_review',
    dispatch_authorized: false,
    plan_created: false,
  }));
}

// Pure projection of one explicit work request. Fail-closed on invalid pair,
// title or timestamp; the input is never mutated and nothing is transformed
// into a plan, task, reservation or dispatch here.
export function buildContextBridgeWorkRequest(input: {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly title: string;
  readonly created_at: string;
  readonly ttl_seconds?: number;
}): ContextBridgeWorkRequestRecord {
  assertObjectInput(input, 'Work request inválido: dados de entrada inválidos.');
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  const title = validateContextBridgeWorkRequestTitle(input.title);
  if (!isTimestamp(input.created_at)) throw new Error('Timestamp do work request inválido.');
  if (input.ttl_seconds !== undefined
    && (!Number.isInteger(input.ttl_seconds) || input.ttl_seconds < 1
      || input.ttl_seconds > CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS)) {
    throw new Error('TTL do work request inválido: use um inteiro de segundos entre 1 e ' + CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS + '.');
  }
  const fields: WorkRequestFingerprintFields = {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    title,
  };
  return {
    schema_version: 1,
    request_id: contextBridgeWorkRequestId(input.consumer_workspace_id, input.producer_workspace_id, title),
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    title,
    title_length: [...title].length,
    status: 'pending_local_review',
    dispatch_authorized: false,
    plan_created: false,
    created_at: input.created_at,
    ...(input.ttl_seconds !== undefined ? {
      ttl_seconds: input.ttl_seconds,
      expires_at: new Date(Date.parse(input.created_at) + input.ttl_seconds * 1000).toISOString(),
    } : {}),
    fingerprint_sha256: contextBridgeWorkRequestFingerprint(fields),
  };
}

// Pure deterministic expiry classification (Frente 101): a request without
// `expires_at` never expires; otherwise it is expired at or after that
// instant (inclusive boundary, same convention as the route budget TTL of
// Frente 99). Classification never writes anything.
export function contextBridgeWorkRequestExpiredAt(
  record: ContextBridgeWorkRequestRecord,
  at: string,
): boolean {
  if (!isTimestamp(at)) throw new Error('Instante de avaliação do work request inválido.');
  assertObjectInput(record, 'Work request inválido para avaliação de expiração.');
  if (record.expires_at === undefined) return false;
  if (!isTimestamp(record.expires_at)) throw new Error('Work request inválido para avaliação de expiração.');
  return Date.parse(record.expires_at) <= Date.parse(at);
}

export function assertContextBridgeWorkRequestNotExpiredAt(
  record: ContextBridgeWorkRequestRecord,
  at: string,
): void {
  if (contextBridgeWorkRequestExpiredAt(record, at)) {
    throw new Error('Work request expirado: o pedido expirou em ' + record.expires_at
      + ' e não aceita aceite nem conversão em plano em ' + at + ' (' + record.request_id + ').');
  }
}

const RECORD_KEYS = new Set([
  'schema_version', 'request_id', 'consumer_workspace_id', 'producer_workspace_id', 'title',
  'title_length', 'status', 'dispatch_authorized', 'plan_created', 'created_at', 'fingerprint_sha256',
  'ttl_seconds', 'expires_at',
]);
// Legacy records (Frente 62) carry exactly the 11 base keys; Frente 101 adds
// the optional TTL pair, present together or absent together.
const RECORD_BASE_KEYS = [...RECORD_KEYS].filter((key) => key !== 'ttl_seconds' && key !== 'expires_at');

function parseStoredRecord(id: string, value: unknown): ContextBridgeWorkRequestRecord {
  const fail = (): never => { throw new Error('Registro de work request do Context Bridge inválido: ' + id + '.'); };
  if (!ID_PATTERN.test(id) || !isRecord(value)) fail();
  const stored = value as Record<string, unknown>;
  if (Object.keys(stored).some((key) => !RECORD_KEYS.has(key))
    || !RECORD_BASE_KEYS.every((key) => Object.hasOwn(stored, key))) fail();
  const hasTtl = Object.hasOwn(stored, 'ttl_seconds');
  const hasExpires = Object.hasOwn(stored, 'expires_at');
  if (hasTtl !== hasExpires) fail();
  if (Object.keys(stored).length !== RECORD_BASE_KEYS.length + (hasTtl ? 2 : 0)) fail();
  if (stored.schema_version !== 1 || stored.request_id !== id) fail();
  try {
    assertWorkspacePair(stored.consumer_workspace_id, stored.producer_workspace_id);
    validateContextBridgeWorkRequestTitle(stored.title);
  } catch { fail(); }
  const title = stored.title as string;
  if (stored.title_length !== [...title].length) fail();
  if (contextBridgeWorkRequestId(
    stored.consumer_workspace_id as string, stored.producer_workspace_id as string, title,
  ) !== id) fail();
  if (stored.status !== 'pending_local_review' || stored.dispatch_authorized !== false || stored.plan_created !== false) fail();
  if (!isTimestamp(stored.created_at)) fail();
  if (hasTtl) {
    if (typeof stored.ttl_seconds !== 'number' || !Number.isInteger(stored.ttl_seconds)
      || stored.ttl_seconds < 1 || stored.ttl_seconds > CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS) fail();
    if (!isTimestamp(stored.expires_at)) fail();
    if (stored.expires_at !== new Date(Date.parse(stored.created_at as string) + (stored.ttl_seconds as number) * 1000).toISOString()) fail();
  }
  if (typeof stored.fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.fingerprint_sha256)) fail();
  const record = value as unknown as ContextBridgeWorkRequestRecord;
  if (contextBridgeWorkRequestFingerprint(record) !== record.fingerprint_sha256) fail();
  return record;
}

// Pure exact-pair selection for the producer-side listing (GUB-015, Frente 63):
// only records whose persisted consumer/producer pair matches exactly are
// returned; records of any other pair stay invisible. The input is never
// mutated and its deterministic order is preserved. Fail-closed on an invalid
// or identical pair, before any record is considered.
export function selectContextBridgeWorkRequestsForPair(
  records: readonly ContextBridgeWorkRequestRecord[],
  consumerWorkspaceId: string,
  producerWorkspaceId: string,
): readonly ContextBridgeWorkRequestRecord[] {
  assertWorkspacePair(consumerWorkspaceId, producerWorkspaceId);
  const valid = assertRecordList<ContextBridgeWorkRequestRecord>(
    records, 'Registros de work request inválidos para seleção pelo par.',
  );
  const selected: ContextBridgeWorkRequestRecord[] = [];
  for (let index = 0; index < valid.length; index += 1) {
    const record = valid[index]!;
    if (record.consumer_workspace_id === consumerWorkspaceId
      && record.producer_workspace_id === producerWorkspaceId) selected.push(record);
  }
  return selected;
}

export async function listContextBridgeWorkRequests(
  stateDirectory: string,
): Promise<readonly ContextBridgeWorkRequestRecord[]> {
  assertStateDirectory(stateDirectory);
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw wrapOsError(error, 'Diretório de work requests do Context Bridge');
  }
  let entries: Awaited<ReturnType<typeof readPrivateJsonRecords>>;
  try {
    entries = await readPrivateJsonRecords(stateDirectory, DIRECTORY, ID_PATTERN, MAX_RECORD_BYTES);
  } catch (error) { throw wrapOsError(error, 'Diretório de work requests do Context Bridge'); }
  return entries
    .map(({ id, value }) => parseStoredRecord(id, value))
    .sort((a, b) => a.request_id.localeCompare(b.request_id));
}

async function privateRecordsDirectory(stateDirectory: string, directoryName: string, label: string): Promise<string> {
  assertStateDirectory(stateDirectory);
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) { throw wrapOsError(error, 'Diretório de ' + label + ' do Context Bridge'); }
  const directory = join(stateRoot, directoryName);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de ' + label + ' do Context Bridge inválido ou com permissões amplas.');
  }
  const canonical = await realpath(directory);
  if (!isWithinRoot(stateRoot, canonical)) {
    throw new Error('Diretório de ' + label + ' do Context Bridge resolve para fora do estado local.');
  }
  return canonical;
}

async function workRequestsDirectory(stateDirectory: string): Promise<string> {
  return privateRecordsDirectory(stateDirectory, DIRECTORY, 'work requests');
}

async function workRequestReviewsDirectory(stateDirectory: string): Promise<string> {
  return privateRecordsDirectory(stateDirectory, REVIEW_DIRECTORY, 'revisões de work requests');
}

// Persists a work request without ever overwriting anything: written to a
// private temporary file, synced and published by hard link. Replaying the
// same consumer+producer+title returns the stored record (`created: false`);
// the same id with a divergent fingerprint fails closed. There is no plan,
// task, reservation or dispatch in this slice: opening never authorizes work.
export async function createContextBridgeWorkRequest(
  stateDirectory: string,
  record: Parameters<typeof createContextBridgeWorkRequestLocked>[1],
): Promise<ReturnType<typeof createContextBridgeWorkRequestLocked>> {
  return serializeCreate(createQueueKey(stateDirectory, 'work-requests'), () => createContextBridgeWorkRequestLocked(stateDirectory, record));
}

async function createContextBridgeWorkRequestLocked(
  stateDirectory: string,
  record: ContextBridgeWorkRequestRecord,
): Promise<ContextBridgeWorkRequestResult> {
  assertObjectInput(record, 'Registro de work request do Context Bridge inválido.');
  const validated = parseStoredRecord(record.request_id, record);
  const existing = (await listContextBridgeWorkRequests(stateDirectory))
    .find((candidate) => candidate.request_id === validated.request_id);
  if (existing) {
    if (existing.fingerprint_sha256 !== validated.fingerprint_sha256) {
      throw new Error('Work request divergente para o mesmo título: fingerprint difere do registro já persistido (' + validated.request_id + ').');
    }
    // The v1 fingerprint never covers TTL (legacy records stay valid and
    // byte-identical), so a TTL divergence on replay is checked explicitly:
    // same TTL (or both absent) replays the stored record; a different TTL,
    // or TTL present on only one side, fails closed before any writing.
    if (existing.ttl_seconds !== validated.ttl_seconds) {
      throw new Error('Work request divergente para o mesmo título: TTL difere do registro já persistido (' + validated.request_id + ').');
    }
    return { record: existing, created: false };
  }
  const directory = await workRequestsDirectory(stateDirectory);
  const target = join(directory, validated.request_id + '.json');
  const temporary = join(directory, '.' + validated.request_id + '.' + randomUUID() + '.tmp');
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
      const raced = (await listContextBridgeWorkRequests(stateDirectory))
        .find((candidate) => candidate.request_id === validated.request_id);
      if (!raced) throw new Error('Work request já existe mas não pôde ser lido: ' + validated.request_id + '.');
      if (raced.fingerprint_sha256 !== validated.fingerprint_sha256) {
        throw new Error('Work request divergente para o mesmo título: fingerprint difere do registro já persistido (' + validated.request_id + ').');
      }
      if (raced.ttl_seconds !== validated.ttl_seconds) {
        throw new Error('Work request divergente para o mesmo título: TTL difere do registro já persistido (' + validated.request_id + ').');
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

// Local producer decision over a work request (GUB-015, Frente 65): the
// addressed producer accepts or rejects a pending request under the exact
// `project.work_request.review` grant (see context-bridge-access). The
// decision is a separate append-only record in a sibling private directory,
// bound to the request by `request_id` plus the fingerprint recomputed from
// the persisted request of the exact pair. The original request file is
// never rewritten and stays `pending_local_review`; accepting creates no
// plan/task, reserves no budget and dispatches nothing. See docs/33.

export type ContextBridgeWorkRequestDecision = 'accepted' | 'rejected';

export interface ContextBridgeWorkRequestReviewRecord {
  readonly schema_version: 1;
  readonly request_id: string;
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly decision: ContextBridgeWorkRequestDecision;
  readonly request_fingerprint_sha256: string;
  readonly dispatch_authorized: false;
  readonly plan_created: false;
  readonly decided_at: string;
  readonly fingerprint_sha256: string;
}

export interface ContextBridgeWorkRequestReviewResult {
  readonly record: ContextBridgeWorkRequestReviewRecord;
  readonly created: boolean;
}

export function validateContextBridgeWorkRequestDecision(value: unknown): ContextBridgeWorkRequestDecision {
  if (value !== 'accepted' && value !== 'rejected') {
    throw new Error('Decisão do work request inválida: use accepted ou rejected.');
  }
  return value;
}

interface WorkRequestReviewFingerprintFields {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly request_id: string;
  readonly decision: ContextBridgeWorkRequestDecision;
  readonly request_fingerprint_sha256: string;
}

// Canonical fingerprint over exactly the persisted routing/decision/binding
// fields (never decided_at, so an idempotent replay recomputes the same
// fingerprint): any hand edit to pair, decision or binding is detected on reread.
export function contextBridgeWorkRequestReviewFingerprint(fields: WorkRequestReviewFingerprintFields): string {
  assertObjectInput(fields, 'Campos de fingerprint da decisão de work request inválidos.');
  if (typeof fields.consumer_workspace_id !== 'string' || typeof fields.producer_workspace_id !== 'string'
    || typeof fields.request_id !== 'string'
    || (fields.decision !== 'accepted' && fields.decision !== 'rejected')
    || typeof fields.request_fingerprint_sha256 !== 'string') {
    throw new Error('Campos de fingerprint da decisão de work request inválidos.');
  }
  return sha256(JSON.stringify({
    consumer_workspace_id: fields.consumer_workspace_id,
    producer_workspace_id: fields.producer_workspace_id,
    request_id: fields.request_id,
    decision: fields.decision,
    request_fingerprint_sha256: fields.request_fingerprint_sha256,
    dispatch_authorized: false,
    plan_created: false,
  }));
}

// Pure projection of one explicit producer decision. Fail-closed on invalid
// pair, request id, request fingerprint, decision or timestamp; nothing is
// transformed into a plan, task, reservation or dispatch here.
export function buildContextBridgeWorkRequestReview(input: {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly request_id: string;
  readonly decision: ContextBridgeWorkRequestDecision;
  readonly request_fingerprint_sha256: string;
  readonly decided_at: string;
}): ContextBridgeWorkRequestReviewRecord {
  assertObjectInput(input, 'Decisão de work request inválida: dados de entrada inválidos.');
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  if (!ID_PATTERN.test(input.request_id)) throw new Error('Request ID do work request inválido.');
  if (!ID_PATTERN.test(input.request_fingerprint_sha256)) throw new Error('Fingerprint do work request inválido.');
  const decision = validateContextBridgeWorkRequestDecision(input.decision);
  if (!isTimestamp(input.decided_at)) throw new Error('Timestamp da decisão do work request inválido.');
  const fields: WorkRequestReviewFingerprintFields = {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: input.request_id,
    decision,
    request_fingerprint_sha256: input.request_fingerprint_sha256,
  };
  return {
    schema_version: 1,
    request_id: input.request_id,
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    decision,
    request_fingerprint_sha256: input.request_fingerprint_sha256,
    dispatch_authorized: false,
    plan_created: false,
    decided_at: input.decided_at,
    fingerprint_sha256: contextBridgeWorkRequestReviewFingerprint(fields),
  };
}

const REVIEW_RECORD_KEYS = new Set([
  'schema_version', 'request_id', 'consumer_workspace_id', 'producer_workspace_id', 'decision',
  'request_fingerprint_sha256', 'dispatch_authorized', 'plan_created', 'decided_at', 'fingerprint_sha256',
]);

function parseStoredReviewRecord(id: string, value: unknown): ContextBridgeWorkRequestReviewRecord {
  const fail = (): never => { throw new Error('Registro de decisão de work request do Context Bridge inválido: ' + id + '.'); };
  if (!ID_PATTERN.test(id) || !isRecord(value) || Object.keys(value).some((key) => !REVIEW_RECORD_KEYS.has(key))
    || REVIEW_RECORD_KEYS.size !== Object.keys(value).length) fail();
  const stored = value as Record<string, unknown>;
  if (stored.schema_version !== 1 || stored.request_id !== id) fail();
  try {
    assertWorkspacePair(stored.consumer_workspace_id, stored.producer_workspace_id);
    validateContextBridgeWorkRequestDecision(stored.decision);
  } catch { fail(); }
  if (stored.dispatch_authorized !== false || stored.plan_created !== false) fail();
  if (!isTimestamp(stored.decided_at)) fail();
  if (typeof stored.request_fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.request_fingerprint_sha256)) fail();
  if (typeof stored.fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.fingerprint_sha256)) fail();
  const record = value as unknown as ContextBridgeWorkRequestReviewRecord;
  if (contextBridgeWorkRequestReviewFingerprint(record) !== record.fingerprint_sha256) fail();
  return record;
}

export async function listContextBridgeWorkRequestReviews(
  stateDirectory: string,
): Promise<readonly ContextBridgeWorkRequestReviewRecord[]> {
  assertStateDirectory(stateDirectory);
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw wrapOsError(error, 'Diretório de decisões de work requests do Context Bridge');
  }
  let entries: Awaited<ReturnType<typeof readPrivateJsonRecords>>;
  try {
    entries = await readPrivateJsonRecords(stateDirectory, REVIEW_DIRECTORY, ID_PATTERN, MAX_RECORD_BYTES);
  } catch (error) { throw wrapOsError(error, 'Diretório de decisões de work requests do Context Bridge'); }
  return entries
    .map(({ id, value }) => parseStoredReviewRecord(id, value))
    .sort((a, b) => a.request_id.localeCompare(b.request_id));
}

function assertCompatibleReview(existing: ContextBridgeWorkRequestReviewRecord, candidate: ContextBridgeWorkRequestReviewRecord): void {
  if (existing.decision !== candidate.decision
    || existing.consumer_workspace_id !== candidate.consumer_workspace_id
    || existing.producer_workspace_id !== candidate.producer_workspace_id
    || existing.request_fingerprint_sha256 !== candidate.request_fingerprint_sha256
    || existing.fingerprint_sha256 !== candidate.fingerprint_sha256) {
    throw new Error('Decisão divergente para o mesmo work request: o registro já persistido difere do solicitado (' + candidate.request_id + ').');
  }
}

// Persists a decision without ever overwriting anything: written to a private
// temporary file, synced and published by hard link in the sibling private
// directory. Repeating the same decision for the same request returns the
// stored record (`created: false`); a divergent decision fails closed.
export async function createContextBridgeWorkRequestReview(
  stateDirectory: string,
  record: Parameters<typeof createContextBridgeWorkRequestReviewLocked>[1],
): Promise<ReturnType<typeof createContextBridgeWorkRequestReviewLocked>> {
  return serializeCreate(createQueueKey(stateDirectory, 'work-request-reviews'), () => createContextBridgeWorkRequestReviewLocked(stateDirectory, record));
}

async function createContextBridgeWorkRequestReviewLocked(
  stateDirectory: string,
  record: ContextBridgeWorkRequestReviewRecord,
): Promise<ContextBridgeWorkRequestReviewResult> {
  assertObjectInput(record, 'Registro de decisão de work request do Context Bridge inválido.');
  const validated = parseStoredReviewRecord(record.request_id, record);
  const existing = (await listContextBridgeWorkRequestReviews(stateDirectory))
    .find((candidate) => candidate.request_id === validated.request_id);
  if (existing) {
    assertCompatibleReview(existing, validated);
    return { record: existing, created: false };
  }
  // Deterministic expiry (Frente 101): a NEW `accepted` decision over a
  // persisted request of the exact pair, bound by the recomputed fingerprint,
  // fails closed at or after `expires_at`. A `rejected` decision stays
  // recordable after expiry (declining is not a positive acceptance), and a
  // replay of an already-persisted decision returned above even after the
  // window. When no matching persisted request is found this low-level store
  // keeps its standalone behaviour; the orchestrated path
  // (`reviewContextBridgeWorkRequest`) always resolves the target first.
  if (validated.decision === 'accepted') {
    const requests = await listContextBridgeWorkRequests(stateDirectory);
    const target = requests.find((candidate) => candidate.request_id === validated.request_id
      && candidate.consumer_workspace_id === validated.consumer_workspace_id
      && candidate.producer_workspace_id === validated.producer_workspace_id
      && contextBridgeWorkRequestFingerprint(candidate) === validated.request_fingerprint_sha256);
    if (target) assertContextBridgeWorkRequestNotExpiredAt(target, validated.decided_at);
  }
  const directory = await workRequestReviewsDirectory(stateDirectory);
  const target = join(directory, validated.request_id + '.json');
  const temporary = join(directory, '.' + validated.request_id + '.' + randomUUID() + '.tmp');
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
      const raced = (await listContextBridgeWorkRequestReviews(stateDirectory))
        .find((candidate) => candidate.request_id === validated.request_id);
      if (!raced) throw new Error('Decisão de work request já existe mas não pôde ser lida: ' + validated.request_id + '.');
      assertCompatibleReview(raced, validated);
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

// Reviews one pending request of the exact pair: the listing validates every
// persisted request before the selection, the target must exist in that exact
// pair (an id of another pair, of the inverted pair or unknown fails closed
// before any writing), and the decision is bound to the fingerprint
// recomputed from the persisted target. The original request is never
// rewritten; no plan, task, reservation or dispatch is created here.
export async function reviewContextBridgeWorkRequest(
  stateDirectory: string,
  input: {
    readonly consumer_workspace_id: string;
    readonly producer_workspace_id: string;
    readonly request_id: string;
    readonly decision: ContextBridgeWorkRequestDecision;
    readonly decided_at: string;
  },
): Promise<ContextBridgeWorkRequestReviewResult> {
  assertObjectInput(input, 'Decisão de work request inválida: dados de entrada inválidos.');
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  if (!ID_PATTERN.test(input.request_id)) throw new Error('Request ID do work request inválido.');
  const decision = validateContextBridgeWorkRequestDecision(input.decision);
  const records = await listContextBridgeWorkRequests(stateDirectory);
  const selected = selectContextBridgeWorkRequestsForPair(records, input.consumer_workspace_id, input.producer_workspace_id);
  const target = selected.find((record) => record.request_id === input.request_id);
  if (!target) {
    throw new Error('Work request não encontrado para o par informado: ' + input.request_id + '.');
  }
  const candidate = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: target.consumer_workspace_id,
    producer_workspace_id: target.producer_workspace_id,
    request_id: target.request_id,
    decision,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(target),
    decided_at: input.decided_at,
  });
  return createContextBridgeWorkRequestReview(stateDirectory, candidate);
}

// Local leader draft plan over an accepted work request (GUB-015, Frente 66):
// only a request of the exact pair with a persisted `accepted` decision of that
// pair transforms into a plan, under the exact `project.work_request.plan` grant
// (see context-bridge-access). The link is a separate append-only record in a
// sibling private directory, bound to the request and decision fingerprints
// recomputed from the persisted records. Neither the request nor the decision
// is ever rewritten, and creating the draft transitions nothing, reserves no
// budget and dispatches nothing. See docs/33.

export interface ContextBridgeWorkRequestPlanRecord {
  readonly schema_version: 1;
  readonly request_id: string;
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly task_id: string;
  readonly request_fingerprint_sha256: string;
  readonly review_fingerprint_sha256: string;
  readonly status: 'draft_plan_created';
  readonly dispatch_authorized: false;
  readonly created_at: string;
  readonly fingerprint_sha256: string;
}

export interface ContextBridgeWorkRequestPlanResult {
  readonly record: ContextBridgeWorkRequestPlanRecord;
  readonly created: boolean;
}

interface WorkRequestPlanFingerprintFields {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly request_id: string;
  readonly task_id: string;
  readonly request_fingerprint_sha256: string;
  readonly review_fingerprint_sha256: string;
}

// Canonical fingerprint over exactly the persisted routing/binding/status
// fields (never created_at, so an idempotent replay recomputes the same
// fingerprint): any hand edit to pair, task or binding is detected on reread.
export function contextBridgeWorkRequestPlanFingerprint(fields: WorkRequestPlanFingerprintFields): string {
  assertObjectInput(fields, 'Campos de fingerprint do vínculo de plano inválidos.');
  if (typeof fields.consumer_workspace_id !== 'string' || typeof fields.producer_workspace_id !== 'string'
    || typeof fields.request_id !== 'string' || typeof fields.task_id !== 'string'
    || typeof fields.request_fingerprint_sha256 !== 'string'
    || typeof fields.review_fingerprint_sha256 !== 'string') {
    throw new Error('Campos de fingerprint do vínculo de plano inválidos.');
  }
  return sha256(JSON.stringify({
    consumer_workspace_id: fields.consumer_workspace_id,
    producer_workspace_id: fields.producer_workspace_id,
    request_id: fields.request_id,
    task_id: fields.task_id,
    request_fingerprint_sha256: fields.request_fingerprint_sha256,
    review_fingerprint_sha256: fields.review_fingerprint_sha256,
    status: 'draft_plan_created',
    dispatch_authorized: false,
  }));
}

// Pure projection of one explicit request-to-plan link. Fail-closed on invalid
// pair, request/task ids, fingerprints or timestamp; nothing is persisted,
// transitioned or dispatched here.
export function buildContextBridgeWorkRequestPlan(input: {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly request_id: string;
  readonly task_id: string;
  readonly request_fingerprint_sha256: string;
  readonly review_fingerprint_sha256: string;
  readonly created_at: string;
}): ContextBridgeWorkRequestPlanRecord {
  assertObjectInput(input, 'Vínculo de plano de work request inválido: dados de entrada inválidos.');
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  if (!ID_PATTERN.test(input.request_id)) throw new Error('Request ID do work request inválido.');
  if (!TASK_ID_PATTERN.test(input.task_id)) throw new Error('Task ID do plano vinculado inválido.');
  if (!ID_PATTERN.test(input.request_fingerprint_sha256)) throw new Error('Fingerprint do work request inválido.');
  if (!ID_PATTERN.test(input.review_fingerprint_sha256)) throw new Error('Fingerprint da decisão do work request inválido.');
  if (!isTimestamp(input.created_at)) throw new Error('Timestamp do vínculo de plano do work request inválido.');
  const fields: WorkRequestPlanFingerprintFields = {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: input.request_id,
    task_id: input.task_id,
    request_fingerprint_sha256: input.request_fingerprint_sha256,
    review_fingerprint_sha256: input.review_fingerprint_sha256,
  };
  return {
    schema_version: 1,
    request_id: input.request_id,
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    task_id: input.task_id,
    request_fingerprint_sha256: input.request_fingerprint_sha256,
    review_fingerprint_sha256: input.review_fingerprint_sha256,
    status: 'draft_plan_created',
    dispatch_authorized: false,
    created_at: input.created_at,
    fingerprint_sha256: contextBridgeWorkRequestPlanFingerprint(fields),
  };
}

const PLAN_RECORD_KEYS = new Set([
  'schema_version', 'request_id', 'consumer_workspace_id', 'producer_workspace_id', 'task_id',
  'request_fingerprint_sha256', 'review_fingerprint_sha256', 'status', 'dispatch_authorized',
  'created_at', 'fingerprint_sha256',
]);

function parseStoredPlanRecord(id: string, value: unknown): ContextBridgeWorkRequestPlanRecord {
  const fail = (): never => { throw new Error('Registro de vínculo de plano de work request do Context Bridge inválido: ' + id + '.'); };
  if (!ID_PATTERN.test(id) || !isRecord(value) || Object.keys(value).some((key) => !PLAN_RECORD_KEYS.has(key))
    || PLAN_RECORD_KEYS.size !== Object.keys(value).length) fail();
  const stored = value as Record<string, unknown>;
  if (stored.schema_version !== 1 || stored.request_id !== id) fail();
  try { assertWorkspacePair(stored.consumer_workspace_id, stored.producer_workspace_id); } catch { fail(); }
  if (typeof stored.task_id !== 'string' || !TASK_ID_PATTERN.test(stored.task_id)) fail();
  if (stored.status !== 'draft_plan_created' || stored.dispatch_authorized !== false) fail();
  if (!isTimestamp(stored.created_at)) fail();
  if (typeof stored.request_fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.request_fingerprint_sha256)) fail();
  if (typeof stored.review_fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.review_fingerprint_sha256)) fail();
  if (typeof stored.fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.fingerprint_sha256)) fail();
  const record = value as unknown as ContextBridgeWorkRequestPlanRecord;
  if (contextBridgeWorkRequestPlanFingerprint(record) !== record.fingerprint_sha256) fail();
  return record;
}

async function workRequestPlansDirectory(stateDirectory: string): Promise<string> {
  return privateRecordsDirectory(stateDirectory, PLAN_DIRECTORY, 'vínculos de plano de work requests');
}

export async function listContextBridgeWorkRequestPlans(
  stateDirectory: string,
): Promise<readonly ContextBridgeWorkRequestPlanRecord[]> {
  assertStateDirectory(stateDirectory);
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw wrapOsError(error, 'Diretório de vínculos de plano do Context Bridge');
  }
  let entries: Awaited<ReturnType<typeof readPrivateJsonRecords>>;
  try {
    entries = await readPrivateJsonRecords(stateDirectory, PLAN_DIRECTORY, ID_PATTERN, MAX_RECORD_BYTES);
  } catch (error) { throw wrapOsError(error, 'Diretório de vínculos de plano do Context Bridge'); }
  return entries
    .map(({ id, value }) => parseStoredPlanRecord(id, value))
    .sort((a, b) => a.request_id.localeCompare(b.request_id));
}

function assertCompatiblePlanLink(existing: ContextBridgeWorkRequestPlanRecord, candidate: ContextBridgeWorkRequestPlanRecord): void {
  if (existing.task_id !== candidate.task_id
    || existing.consumer_workspace_id !== candidate.consumer_workspace_id
    || existing.producer_workspace_id !== candidate.producer_workspace_id
    || existing.request_fingerprint_sha256 !== candidate.request_fingerprint_sha256
    || existing.review_fingerprint_sha256 !== candidate.review_fingerprint_sha256
    || existing.fingerprint_sha256 !== candidate.fingerprint_sha256) {
    throw new Error('Plano divergente para o mesmo work request: o vínculo já persistido difere do solicitado (' + candidate.request_id + ').');
  }
}

// Persists a link without ever overwriting anything: written to a private
// temporary file, synced and published by hard link in the sibling private
// directory. Repeating the same link for the same request returns the stored
// record (`created: false`); a divergent link fails closed.
export async function createContextBridgeWorkRequestPlan(
  stateDirectory: string,
  record: Parameters<typeof createContextBridgeWorkRequestPlanLocked>[1],
): Promise<ReturnType<typeof createContextBridgeWorkRequestPlanLocked>> {
  return serializeCreate(createQueueKey(stateDirectory, 'work-request-plans'), () => createContextBridgeWorkRequestPlanLocked(stateDirectory, record));
}

async function createContextBridgeWorkRequestPlanLocked(
  stateDirectory: string,
  record: ContextBridgeWorkRequestPlanRecord,
): Promise<ContextBridgeWorkRequestPlanResult> {
  assertObjectInput(record, 'Registro de vínculo de plano de work request do Context Bridge inválido.');
  const validated = parseStoredPlanRecord(record.request_id, record);
  const existing = (await listContextBridgeWorkRequestPlans(stateDirectory))
    .find((candidate) => candidate.request_id === validated.request_id);
  if (existing) {
    assertCompatiblePlanLink(existing, validated);
    return { record: existing, created: false };
  }
  // Deterministic expiry (Frente 101): a NEW plan link over a persisted
  // request of the exact pair, bound by the recomputed fingerprint, fails
  // closed at or after `expires_at`. A replay of an already-persisted link
  // returned above even after the window. When no matching persisted request
  // is found this low-level store keeps its standalone behaviour; the CLI
  // revalidates the accepted precondition (with expiry) before writing.
  {
    const requests = await listContextBridgeWorkRequests(stateDirectory);
    const target = requests.find((candidate) => candidate.request_id === validated.request_id
      && candidate.consumer_workspace_id === validated.consumer_workspace_id
      && candidate.producer_workspace_id === validated.producer_workspace_id
      && contextBridgeWorkRequestFingerprint(candidate) === validated.request_fingerprint_sha256);
    if (target) assertContextBridgeWorkRequestNotExpiredAt(target, validated.created_at);
  }
  const directory = await workRequestPlansDirectory(stateDirectory);
  const target = join(directory, validated.request_id + '.json');
  const temporary = join(directory, '.' + validated.request_id + '.' + randomUUID() + '.tmp');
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
      const raced = (await listContextBridgeWorkRequestPlans(stateDirectory))
        .find((candidate) => candidate.request_id === validated.request_id);
      if (!raced) throw new Error('Vínculo de plano de work request já existe mas não pôde ser lido: ' + validated.request_id + '.');
      assertCompatiblePlanLink(raced, validated);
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

// Pure exact-pair precondition for planning (GUB-015, Frente 66): the request
// must exist in the exact pair and its persisted decision of that same pair
// must be `accepted` bound to the fingerprint recomputed from the persisted
// request. Unknown/other-pair requests, rejects, missing decisions and
// divergent bindings fail closed; the inputs are never mutated. A review
// carrying this request id under another pair, with a divergent binding, or
// more than one review for the id also fails closed instead of being silently
// hidden behind the first same-pair match (GUB-015/GUB-017, Frente 72 chaos
// suite; the persisted listing already guarantees one file per request id).
export function selectAcceptedContextBridgeWorkRequest(
  requests: readonly ContextBridgeWorkRequestRecord[],
  reviews: readonly ContextBridgeWorkRequestReviewRecord[],
  consumerWorkspaceId: string,
  producerWorkspaceId: string,
  requestId: string,
  evaluatedAt?: string,
): { readonly request: ContextBridgeWorkRequestRecord; readonly review: ContextBridgeWorkRequestReviewRecord } {
  assertWorkspacePair(consumerWorkspaceId, producerWorkspaceId);
  if (!ID_PATTERN.test(requestId)) throw new Error('Request ID do work request inválido.');
  const selected = selectContextBridgeWorkRequestsForPair(requests, consumerWorkspaceId, producerWorkspaceId);
  const request = selected.find((record) => record.request_id === requestId);
  if (!request) {
    throw new Error('Work request não encontrado para o par informado: ' + requestId + '.');
  }
  const expectedFingerprint = contextBridgeWorkRequestFingerprint(request);
  const validReviews = assertRecordList<ContextBridgeWorkRequestReviewRecord>(
    reviews, 'Decisões de work request inválidas para seleção pelo par.',
  );
  const candidates = validReviews.filter((record) => record.request_id === requestId);
  for (const record of candidates) {
    if (record.consumer_workspace_id !== consumerWorkspaceId
      || record.producer_workspace_id !== producerWorkspaceId
      || record.request_fingerprint_sha256 !== expectedFingerprint) {
      throw new Error('Decisão de work request divergente do pedido persistido: ' + requestId + '.');
    }
  }
  if (candidates.length > 1) {
    throw new Error('Decisão de work request divergente do pedido persistido: ' + requestId + '.');
  }
  const review = candidates[0] ?? null;
  if (!review || review.decision !== 'accepted') {
    throw new Error('Work request sem decisão aceita para o par informado: ' + requestId + '.');
  }
  // Optional deterministic evaluation instant (Frente 101): when supplied,
  // an accepted request already expired at that instant fails closed instead
  // of converting into a plan. Callers without an instant keep the historical
  // precondition exactly; the CLI passes the invocation instant only on the
  // first-conversion path (an existing link replays without re-evaluation).
  if (evaluatedAt !== undefined) assertContextBridgeWorkRequestNotExpiredAt(request, evaluatedAt);
  return { request, review };
}

// Local read of the decision of one work request by the addressed pair
// (GUB-015, Frente 70): pure exact-pair selection over already-validated
// listings. The request must exist in the exact pair (unknown, other-pair or
// inverted ids fail closed before any output); a decision of the same pair
// bound by request_id + fingerprint recomputed from the persisted request is
// returned whether accepted or rejected, and a request of the exact pair
// without any decision honestly reports absence (review: null) instead of
// inferring state from the never-rewritten pending_local_review request. Any
// review carrying this request id under another pair, with a divergent
// binding, or more than one review for the id fails closed instead of being
// silently hidden. The inputs are never mutated and nothing is written,
// transitioned or dispatched here. See docs/33.
export function selectContextBridgeWorkRequestDecisionForPair(
  requests: readonly ContextBridgeWorkRequestRecord[],
  reviews: readonly ContextBridgeWorkRequestReviewRecord[],
  consumerWorkspaceId: string,
  producerWorkspaceId: string,
  requestId: string,
): { readonly request: ContextBridgeWorkRequestRecord; readonly review: ContextBridgeWorkRequestReviewRecord | null } {
  assertWorkspacePair(consumerWorkspaceId, producerWorkspaceId);
  if (!ID_PATTERN.test(requestId)) throw new Error('Request ID do work request inválido.');
  const selected = selectContextBridgeWorkRequestsForPair(requests, consumerWorkspaceId, producerWorkspaceId);
  const request = selected.find((record) => record.request_id === requestId);
  if (!request) {
    throw new Error('Work request não encontrado para o par informado: ' + requestId + '.');
  }
  const expectedFingerprint = contextBridgeWorkRequestFingerprint(request);
  const validReviews = assertRecordList<ContextBridgeWorkRequestReviewRecord>(
    reviews, 'Decisões de work request inválidas para seleção pelo par.',
  );
  const candidates = validReviews.filter((record) => record.request_id === requestId);
  for (const record of candidates) {
    if (record.consumer_workspace_id !== consumerWorkspaceId
      || record.producer_workspace_id !== producerWorkspaceId
      || record.request_fingerprint_sha256 !== expectedFingerprint) {
      throw new Error('Decisão de work request do Context Bridge divergente do pedido persistido: ' + requestId + '.');
    }
  }
  if (candidates.length > 1) {
    throw new Error('Decisão de work request do Context Bridge divergente do pedido persistido: ' + requestId + '.');
  }
  return { request, review: candidates[0] ?? null };
}

// Pure binding check for an existing link against the currently persisted
// request and accepted decision of the exact pair: any divergence (pair,
// request fingerprint or decision fingerprint) fails closed before replay.
export function assertContextBridgeWorkRequestPlanLinkMatches(
  link: ContextBridgeWorkRequestPlanRecord,
  request: ContextBridgeWorkRequestRecord,
  review: ContextBridgeWorkRequestReviewRecord,
): void {
  assertObjectInput(link, 'Vínculo de plano de work request inválido.');
  assertObjectInput(request, 'Work request inválido para confronto do vínculo de plano.');
  assertObjectInput(review, 'Decisão de work request inválida para confronto do vínculo de plano.');
  if (link.request_id !== request.request_id
    || link.consumer_workspace_id !== request.consumer_workspace_id
    || link.producer_workspace_id !== request.producer_workspace_id
    || link.request_fingerprint_sha256 !== contextBridgeWorkRequestFingerprint(request)
    || link.review_fingerprint_sha256 !== review.fingerprint_sha256) {
    throw new Error('Vínculo de plano divergente do pedido e da decisão persistidos: ' + request.request_id + '.');
  }
}

// Local read of the plan link of one work request by the exact pair
// (GUB-015, Frente 71): pure exact-pair selection over already-validated
// listings. The request must exist in the exact pair and its decision —
// selected by the Frente 70 selector over the same validated listings —
// must be bound by request_id + fingerprint recomputed from the persisted
// request; unknown, other-pair, inverted or divergent requests/decisions
// fail closed before any output. A request of the exact pair without a
// decision, with a rejected decision or accepted but not yet transformed
// honestly reports absence of the link (plan: null) instead of inferring a
// plan. A present link requires an `accepted` decision of the same pair
// bound by fingerprint (rechecked via assertContextBridgeWorkRequestPlanLinkMatches);
// any link carrying this request id under another pair, with a divergent
// binding, or more than one link for the id fails closed instead of being
// silently hidden. The inputs are never mutated and nothing is written,
// transitioned or dispatched here. This read emits only the link record,
// never the plan envelope. See docs/33.
export function selectContextBridgeWorkRequestPlanLinkForPair(
  requests: readonly ContextBridgeWorkRequestRecord[],
  reviews: readonly ContextBridgeWorkRequestReviewRecord[],
  links: readonly ContextBridgeWorkRequestPlanRecord[],
  consumerWorkspaceId: string,
  producerWorkspaceId: string,
  requestId: string,
): {
  readonly request: ContextBridgeWorkRequestRecord;
  readonly review: ContextBridgeWorkRequestReviewRecord | null;
  readonly plan: ContextBridgeWorkRequestPlanRecord | null;
} {
  const { request, review } = selectContextBridgeWorkRequestDecisionForPair(
    requests, reviews, consumerWorkspaceId, producerWorkspaceId, requestId,
  );
  const validLinks = assertRecordList<ContextBridgeWorkRequestPlanRecord>(
    links, 'Vínculos de plano de work request inválidos para seleção pelo par.',
  );
  const candidates = validLinks.filter((record) => record.request_id === requestId);
  if (candidates.length > 1) {
    throw new Error('Vínculo de plano de work request do Context Bridge divergente do pedido persistido: ' + requestId + '.');
  }
  const plan = candidates[0] ?? null;
  if (plan === null) return { request, review, plan: null };
  if (review === null || review.decision !== 'accepted') {
    throw new Error('Vínculo de plano de work request do Context Bridge divergente do pedido persistido: ' + requestId + '.');
  }
  assertContextBridgeWorkRequestPlanLinkMatches(plan, request, review);
  return { request, review, plan };
}

// Local producer comment over a work request (GUB-015, Frente 68): the
// addressed producer appends a bounded text comment to a request of the exact
// pair, under the exact `project.work_request.comment` grant (see
// context-bridge-access). Each invocation is a NEW append-only record chained
// by sequence from 1 per request — repeating the same text is another
// comment, never a replay. The comment is persisted only in its own record
// field, is bound to the request by id + fingerprint recomputed from the
// persisted request, and never changes the request or decision state, creates
// no plan and dispatches nothing. See docs/33.

export interface ContextBridgeWorkRequestCommentRecord {
  readonly schema_version: 1;
  readonly comment_id: string;
  readonly request_id: string;
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly sequence: number;
  readonly comment: string;
  readonly comment_length: number;
  readonly request_fingerprint_sha256: string;
  readonly dispatch_authorized: false;
  readonly plan_created: false;
  readonly commented_at: string;
  readonly fingerprint_sha256: string;
}

export interface ContextBridgeWorkRequestCommentResult {
  readonly record: ContextBridgeWorkRequestCommentRecord;
  readonly created: true;
}

// Bounded free text: present, at most 500 characters, no edge whitespace and
// no control characters (which excludes line breaks and tabs). The comment is
// operator-supplied metadata persisted only in the record field, never in the
// ledger event and never executed as an instruction by this layer.
export function validateContextBridgeWorkRequestComment(comment: unknown): string {
  if (typeof comment !== 'string' || comment !== comment.trim()
    || [...comment].length < 1 || [...comment].length > MAX_WORK_REQUEST_COMMENT_LENGTH
    || /[\u0000-\u001f\u007f]/.test(comment)) {
    throw new Error('Comentário do work request inválido: use de 1 a 500 caracteres, sem espaços nas bordas nem caracteres de controle.');
  }
  return comment;
}

interface WorkRequestCommentIdFields {
  readonly request_id: string;
  readonly request_fingerprint_sha256: string;
  readonly sequence: number;
  readonly comment: string;
}

// Deterministic key of a comment: request id + recomputed request
// fingerprint, its position in the per-request chain and the exact comment
// text, so a hand-edited sequence, text or binding is detectable on reread.
export function contextBridgeWorkRequestCommentId(fields: WorkRequestCommentIdFields): string {
  assertObjectInput(fields, 'Campos do comentário de work request inválidos.');
  if (!ID_PATTERN.test(fields.request_id)) throw new Error('Request ID do work request inválido.');
  if (!ID_PATTERN.test(fields.request_fingerprint_sha256)) throw new Error('Fingerprint do work request inválido.');
  if (!Number.isInteger(fields.sequence) || fields.sequence < 1) throw new Error('Sequência de comentário do work request inválida.');
  const comment = validateContextBridgeWorkRequestComment(fields.comment);
  return sha256('gubern.context-bridge-work-request-comment.v1|' + fields.request_id
    + '|' + fields.request_fingerprint_sha256 + '|' + String(fields.sequence) + '|' + comment);
}

interface WorkRequestCommentFingerprintFields {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly request_id: string;
  readonly sequence: number;
  readonly comment: string;
  readonly request_fingerprint_sha256: string;
}

// Canonical fingerprint over exactly the persisted routing/binding/text
// fields (never commented_at): any hand edit to pair, sequence, text or
// binding is detected on reread.
export function contextBridgeWorkRequestCommentFingerprint(fields: WorkRequestCommentFingerprintFields): string {
  assertObjectInput(fields, 'Campos de fingerprint do comentário de work request inválidos.');
  if (typeof fields.consumer_workspace_id !== 'string' || typeof fields.producer_workspace_id !== 'string'
    || typeof fields.request_id !== 'string' || !Number.isInteger(fields.sequence) || fields.sequence < 1
    || typeof fields.comment !== 'string'
    || typeof fields.request_fingerprint_sha256 !== 'string') {
    throw new Error('Campos de fingerprint do comentário de work request inválidos.');
  }
  return sha256(JSON.stringify({
    consumer_workspace_id: fields.consumer_workspace_id,
    producer_workspace_id: fields.producer_workspace_id,
    request_id: fields.request_id,
    sequence: fields.sequence,
    comment: fields.comment,
    request_fingerprint_sha256: fields.request_fingerprint_sha256,
    dispatch_authorized: false,
    plan_created: false,
  }));
}

// Pure projection of one explicit producer comment. Fail-closed on invalid
// pair, request id, request fingerprint, sequence, comment text or timestamp;
// nothing is persisted, transitioned or dispatched here.
export function buildContextBridgeWorkRequestComment(input: {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly request_id: string;
  readonly sequence: number;
  readonly comment: string;
  readonly request_fingerprint_sha256: string;
  readonly commented_at: string;
}): ContextBridgeWorkRequestCommentRecord {
  assertObjectInput(input, 'Comentário de work request inválido: dados de entrada inválidos.');
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  if (!ID_PATTERN.test(input.request_id)) throw new Error('Request ID do work request inválido.');
  if (!ID_PATTERN.test(input.request_fingerprint_sha256)) throw new Error('Fingerprint do work request inválido.');
  if (!Number.isInteger(input.sequence) || input.sequence < 1) throw new Error('Sequência de comentário do work request inválida.');
  const comment = validateContextBridgeWorkRequestComment(input.comment);
  if (!isTimestamp(input.commented_at)) throw new Error('Timestamp do comentário do work request inválido.');
  const fields: WorkRequestCommentFingerprintFields = {
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    request_id: input.request_id,
    sequence: input.sequence,
    comment,
    request_fingerprint_sha256: input.request_fingerprint_sha256,
  };
  return {
    schema_version: 1,
    comment_id: contextBridgeWorkRequestCommentId({
      request_id: input.request_id,
      request_fingerprint_sha256: input.request_fingerprint_sha256,
      sequence: input.sequence,
      comment,
    }),
    request_id: input.request_id,
    consumer_workspace_id: input.consumer_workspace_id,
    producer_workspace_id: input.producer_workspace_id,
    sequence: input.sequence,
    comment,
    comment_length: [...comment].length,
    request_fingerprint_sha256: input.request_fingerprint_sha256,
    dispatch_authorized: false,
    plan_created: false,
    commented_at: input.commented_at,
    fingerprint_sha256: contextBridgeWorkRequestCommentFingerprint(fields),
  };
}

const COMMENT_RECORD_KEYS = new Set([
  'schema_version', 'comment_id', 'request_id', 'consumer_workspace_id', 'producer_workspace_id',
  'sequence', 'comment', 'comment_length', 'request_fingerprint_sha256', 'dispatch_authorized',
  'plan_created', 'commented_at', 'fingerprint_sha256',
]);

function parseStoredCommentRecord(fileId: string, value: unknown): ContextBridgeWorkRequestCommentRecord {
  const fail = (): never => { throw new Error('Registro de comentário de work request do Context Bridge inválido: ' + fileId + '.'); };
  if (!COMMENT_ID_PATTERN.test(fileId)) fail();
  if (!isRecord(value) || Object.keys(value).some((key) => !COMMENT_RECORD_KEYS.has(key))
    || COMMENT_RECORD_KEYS.size !== Object.keys(value).length) fail();
  const stored = value as Record<string, unknown>;
  if (stored.schema_version !== 1) fail();
  if (typeof stored.comment_id !== 'string' || COMMENT_FILE_PREFIX + stored.comment_id !== fileId) fail();
  if (typeof stored.request_id !== 'string' || !ID_PATTERN.test(stored.request_id)) fail();
  try {
    assertWorkspacePair(stored.consumer_workspace_id, stored.producer_workspace_id);
    validateContextBridgeWorkRequestComment(stored.comment);
  } catch { fail(); }
  const comment = stored.comment as string;
  if (typeof stored.sequence !== 'number' || !Number.isInteger(stored.sequence) || stored.sequence < 1) fail();
  if (stored.comment_length !== [...comment].length) fail();
  if (typeof stored.request_fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.request_fingerprint_sha256)) fail();
  if (stored.dispatch_authorized !== false || stored.plan_created !== false) fail();
  if (!isTimestamp(stored.commented_at)) fail();
  if (typeof stored.fingerprint_sha256 !== 'string' || !ID_PATTERN.test(stored.fingerprint_sha256)) fail();
  if (contextBridgeWorkRequestCommentId({
    request_id: stored.request_id as string,
    request_fingerprint_sha256: stored.request_fingerprint_sha256 as string,
    sequence: stored.sequence as number,
    comment,
  }) !== stored.comment_id) fail();
  const record = value as unknown as ContextBridgeWorkRequestCommentRecord;
  if (contextBridgeWorkRequestCommentFingerprint(record) !== record.fingerprint_sha256) fail();
  return record;
}

// Revalidates the comment chain of one request from already-parsed records:
// contiguous sequences from 1 and one exact pair + request fingerprint for
// the whole chain. Returns the next sequence for a new comment.
function validateCommentChain(
  comments: readonly ContextBridgeWorkRequestCommentRecord[],
): number {
  const fail = (): never => { throw new Error('Registro de comentário de work request do Context Bridge inválido: cadeia de comentários do pedido.'); };
  const valid = assertRecordList<ContextBridgeWorkRequestCommentRecord>(
    comments, 'Registro de comentário de work request inválido: cadeia de comentários do pedido.',
  );
  const ordered = [...valid].sort((a, b) => a.sequence - b.sequence);
  for (let index = 0; index < ordered.length; index += 1) {
    const record = ordered[index]!;
    if (record.sequence !== index + 1) fail();
    if (index > 0) {
      const first = ordered[0]!;
      if (record.request_id !== first.request_id
        || record.consumer_workspace_id !== first.consumer_workspace_id
        || record.producer_workspace_id !== first.producer_workspace_id
        || record.request_fingerprint_sha256 !== first.request_fingerprint_sha256) fail();
    }
  }
  return ordered.length + 1;
}

async function workRequestCommentsDirectory(stateDirectory: string): Promise<string> {
  return privateRecordsDirectory(stateDirectory, COMMENT_DIRECTORY, 'comentários de work requests');
}

export async function listContextBridgeWorkRequestComments(
  stateDirectory: string,
): Promise<readonly ContextBridgeWorkRequestCommentRecord[]> {
  assertStateDirectory(stateDirectory);
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw wrapOsError(error, 'Diretório de comentários de work requests do Context Bridge');
  }
  let entries: Awaited<ReturnType<typeof readPrivateJsonRecords>>;
  try {
    entries = await readPrivateJsonRecords(stateDirectory, COMMENT_DIRECTORY, COMMENT_ID_PATTERN, MAX_RECORD_BYTES);
  } catch (error) { throw wrapOsError(error, 'Diretório de comentários de work requests do Context Bridge'); }
  const records = entries
    .map(({ id, value }) => parseStoredCommentRecord(id, value))
    .sort((a, b) => a.request_id.localeCompare(b.request_id) || a.sequence - b.sequence);
  // Chain arithmetic per request, without trusting any single record: a
  // missing link surfaces as a sequence gap and mixed bindings fail closed.
  let currentRequestId: string | undefined;
  let chain: ContextBridgeWorkRequestCommentRecord[] = [];
  const flush = (): void => { if (chain.length > 0) validateCommentChain(chain); };
  for (const record of records) {
    if (record.request_id !== currentRequestId) {
      flush();
      currentRequestId = record.request_id;
      chain = [];
    }
    chain.push(record);
  }
  flush();
  return records;
}

// Persists one comment without ever overwriting anything and without
// idempotent replay: every invocation is a new record that must continue the
// persisted per-request chain exactly (next sequence, same pair and request
// fingerprint). Publication is the same private temporary-file + hard-link
// pattern as requests, reviews and plans; a concurrent collision on the same
// comment id fails closed with no partial write and no automatic retry.
export async function createContextBridgeWorkRequestComment(
  stateDirectory: string,
  record: Parameters<typeof createContextBridgeWorkRequestCommentLocked>[1],
): Promise<ReturnType<typeof createContextBridgeWorkRequestCommentLocked>> {
  return serializeCreate(createQueueKey(stateDirectory, 'work-request-comments'), () => createContextBridgeWorkRequestCommentLocked(stateDirectory, record));
}

async function createContextBridgeWorkRequestCommentLocked(
  stateDirectory: string,
  record: ContextBridgeWorkRequestCommentRecord,
): Promise<ContextBridgeWorkRequestCommentResult> {
  assertObjectInput(record, 'Registro de comentário de work request do Context Bridge inválido.');
  const validated = parseStoredCommentRecord(COMMENT_FILE_PREFIX + record.comment_id, record);
  const existing = (await listContextBridgeWorkRequestComments(stateDirectory))
    .filter((candidate) => candidate.request_id === validated.request_id);
  const nextSequence = validateCommentChain(existing);
  const first = existing[0];
  if (validated.sequence !== nextSequence
    || (first !== undefined && (validated.consumer_workspace_id !== first.consumer_workspace_id
      || validated.producer_workspace_id !== first.producer_workspace_id
      || validated.request_fingerprint_sha256 !== first.request_fingerprint_sha256))) {
    throw new Error('Comentário divergente da cadeia já persistida do work request: sequência ou vínculo não continuam os comentários existentes (' + validated.request_id + ').');
  }
  const directory = await workRequestCommentsDirectory(stateDirectory);
  const target = join(directory, COMMENT_FILE_PREFIX + validated.comment_id + '.json');
  const temporary = join(directory, '.' + COMMENT_FILE_PREFIX + validated.comment_id + '.' + randomUUID() + '.tmp');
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
      throw new Error('Comentário de work request já existe para esta sequência: ' + validated.comment_id + '.');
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

// Comments one request of the exact pair, pending or already decided: the
// request listing validates every persisted request before the selection,
// the target must exist in that exact pair (an id of another pair, of the
// inverted pair or unknown fails closed before any writing), and the comment
// is bound to the fingerprint recomputed from the persisted target. The
// original request (and any decision) is never rewritten and its state never
// changes; no plan, task, reservation or dispatch is created here.
export async function commentContextBridgeWorkRequest(
  stateDirectory: string,
  input: {
    readonly consumer_workspace_id: string;
    readonly producer_workspace_id: string;
    readonly request_id: string;
    readonly comment: string;
    readonly commented_at: string;
  },
): Promise<ContextBridgeWorkRequestCommentResult> {
  assertObjectInput(input, 'Comentário de work request inválido: dados de entrada inválidos.');
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  if (!ID_PATTERN.test(input.request_id)) throw new Error('Request ID do work request inválido.');
  const comment = validateContextBridgeWorkRequestComment(input.comment);
  const records = await listContextBridgeWorkRequests(stateDirectory);
  const selected = selectContextBridgeWorkRequestsForPair(records, input.consumer_workspace_id, input.producer_workspace_id);
  const target = selected.find((record) => record.request_id === input.request_id);
  if (!target) {
    throw new Error('Work request não encontrado para o par informado: ' + input.request_id + '.');
  }
  const existing = (await listContextBridgeWorkRequestComments(stateDirectory))
    .filter((candidate) => candidate.request_id === target.request_id);
  const sequence = validateCommentChain(existing);
  const candidate = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: target.consumer_workspace_id,
    producer_workspace_id: target.producer_workspace_id,
    request_id: target.request_id,
    sequence,
    comment,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(target),
    commented_at: input.commented_at,
  });
  return createContextBridgeWorkRequestComment(stateDirectory, candidate);
}

// Local read of the comments of one work request by the addressed pair
// (GUB-015, Frente 69): pure exact-pair selection over already-validated
// listings. The request must exist in the exact pair (unknown, other-pair or
// inverted ids fail closed before any output); comments of another request
// or pair are never exposed, and any comment carrying this request id with a
// divergent pair or a binding that does not match the fingerprint recomputed
// from the persisted request fails closed instead of being silently hidden.
// The selected chain is revalidated as a whole (contiguous sequences from 1,
// one pair and one request fingerprint). The input records are never mutated
// and nothing is written, transitioned or dispatched here. See docs/33.
export function selectContextBridgeWorkRequestCommentsForPair(
  requests: readonly ContextBridgeWorkRequestRecord[],
  comments: readonly ContextBridgeWorkRequestCommentRecord[],
  consumerWorkspaceId: string,
  producerWorkspaceId: string,
  requestId: string,
): { readonly request: ContextBridgeWorkRequestRecord; readonly comments: readonly ContextBridgeWorkRequestCommentRecord[] } {
  assertWorkspacePair(consumerWorkspaceId, producerWorkspaceId);
  if (!ID_PATTERN.test(requestId)) throw new Error('Request ID do work request inválido.');
  const selected = selectContextBridgeWorkRequestsForPair(requests, consumerWorkspaceId, producerWorkspaceId);
  const request = selected.find((record) => record.request_id === requestId);
  if (!request) {
    throw new Error('Work request não encontrado para o par informado: ' + requestId + '.');
  }
  const expectedFingerprint = contextBridgeWorkRequestFingerprint(request);
  const validComments = assertRecordList<ContextBridgeWorkRequestCommentRecord>(
    comments, 'Comentários de work request inválidos para seleção pelo par.',
  );
  const chain = validComments.filter((record) => record.request_id === requestId);
  for (const record of chain) {
    if (record.consumer_workspace_id !== consumerWorkspaceId
      || record.producer_workspace_id !== producerWorkspaceId
      || record.request_fingerprint_sha256 !== expectedFingerprint) {
      throw new Error('Registro de comentário de work request do Context Bridge divergente do pedido persistido: ' + requestId + '.');
    }
  }
  validateCommentChain(chain);
  const ordered = [...chain].sort((a, b) => a.sequence - b.sequence);
  return { request, comments: ordered };
}
