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

export const CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE = 'contextbridge.work_request.created';

const DIRECTORY = 'bridge-work-requests';
const MAX_RECORD_BYTES = 16 * 1024;
export const MAX_WORK_REQUEST_TITLE_LENGTH = 160;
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
  readonly fingerprint_sha256: string;
}

export interface ContextBridgeWorkRequestResult {
  readonly record: ContextBridgeWorkRequestRecord;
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
}): ContextBridgeWorkRequestRecord {
  assertWorkspacePair(input.consumer_workspace_id, input.producer_workspace_id);
  const title = validateContextBridgeWorkRequestTitle(input.title);
  if (!isTimestamp(input.created_at)) throw new Error('Timestamp do work request inválido.');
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
    fingerprint_sha256: contextBridgeWorkRequestFingerprint(fields),
  };
}

const RECORD_KEYS = new Set([
  'schema_version', 'request_id', 'consumer_workspace_id', 'producer_workspace_id', 'title',
  'title_length', 'status', 'dispatch_authorized', 'plan_created', 'created_at', 'fingerprint_sha256',
]);

function parseStoredRecord(id: string, value: unknown): ContextBridgeWorkRequestRecord {
  const fail = (): never => { throw new Error('Registro de work request do Context Bridge inválido: ' + id + '.'); };
  if (!ID_PATTERN.test(id) || !isRecord(value) || Object.keys(value).some((key) => !RECORD_KEYS.has(key))
    || RECORD_KEYS.size !== Object.keys(value).length) fail();
  const stored = value as Record<string, unknown>;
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
  return records.filter((record) => record.consumer_workspace_id === consumerWorkspaceId
    && record.producer_workspace_id === producerWorkspaceId);
}

export async function listContextBridgeWorkRequests(
  stateDirectory: string,
): Promise<readonly ContextBridgeWorkRequestRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await readPrivateJsonRecords(stateDirectory, DIRECTORY, ID_PATTERN, MAX_RECORD_BYTES);
  return entries
    .map(({ id, value }) => parseStoredRecord(id, value))
    .sort((a, b) => a.request_id.localeCompare(b.request_id));
}

async function workRequestsDirectory(stateDirectory: string): Promise<string> {
  const stateRoot = await realpath(stateDirectory);
  const directory = join(stateRoot, DIRECTORY);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de work requests do Context Bridge inválido ou com permissões amplas.');
  }
  const canonical = await realpath(directory);
  if (!isWithinRoot(stateRoot, canonical)) {
    throw new Error('Diretório de work requests do Context Bridge resolve para fora do estado local.');
  }
  return canonical;
}

// Persists a work request without ever overwriting anything: written to a
// private temporary file, synced and published by hard link. Replaying the
// same consumer+producer+title returns the stored record (`created: false`);
// the same id with a divergent fingerprint fails closed. There is no plan,
// task, reservation or dispatch in this slice: opening never authorizes work.
export async function createContextBridgeWorkRequest(
  stateDirectory: string,
  record: ContextBridgeWorkRequestRecord,
): Promise<ContextBridgeWorkRequestResult> {
  const validated = parseStoredRecord(record.request_id, record);
  const existing = (await listContextBridgeWorkRequests(stateDirectory))
    .find((candidate) => candidate.request_id === validated.request_id);
  if (existing) {
    if (existing.fingerprint_sha256 !== validated.fingerprint_sha256) {
      throw new Error('Work request divergente para o mesmo título: fingerprint difere do registro já persistido (' + validated.request_id + ').');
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
