import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { syncDirectory } from './durable-fs.js';

export type LedgerActorType = 'cli' | 'owner' | 'agent' | 'connector' | 'system';
export type LedgerScalar = string | number | boolean | null;
export type LedgerPayloadValue = LedgerScalar | readonly LedgerScalar[];

export interface LedgerEventInput {
  readonly event_type: string;
  readonly workspace_id?: string;
  readonly actor_type?: LedgerActorType;
  readonly actor_id?: string;
  readonly correlation_id?: string;
  readonly idempotency_key?: string;
  readonly payload?: Readonly<Record<string, LedgerPayloadValue>>;
  readonly occurred_at?: string;
  readonly source_system?: string;
  readonly source_event_id?: string;
  readonly source_observed_at?: string;
  readonly connection_id?: string;
}

export interface LedgerEvent {
  readonly event_id: string;
  readonly event_type: string;
  readonly occurred_at: string;
  readonly recorded_at: string;
  readonly source: 'gubern-cli';
  readonly source_system?: string;
  readonly source_event_id?: string;
  readonly source_observed_at?: string;
  readonly source_received_at?: string;
  readonly connection_id?: string;
  readonly workspace_id?: string;
  readonly actor: { readonly type: LedgerActorType; readonly id: string };
  readonly correlation_id?: string;
  readonly idempotency_key?: string;
  readonly payload: Readonly<Record<string, LedgerPayloadValue>>;
}

export interface LedgerRecord {
  readonly sequence: number;
  readonly previous_hash: string | null;
  readonly event: LedgerEvent;
  readonly record_hash: string;
}

export interface LedgerVerification {
  readonly valid: true;
  readonly event_count: number;
  readonly head_hash: string | null;
}

export interface EventLedgerSummary {
  readonly total_events: number;
  readonly workspace_id: string | null;
  readonly first_recorded_at: string | null;
  readonly last_recorded_at: string | null;
  readonly by_event_type: Readonly<Record<string, number>>;
  readonly by_workspace: Readonly<Record<string, number>>;
}

export interface SourceFreshnessEntry {
  readonly workspace_id: string | null;
  readonly source_system: string;
  readonly connection_id: string;
  readonly observed_at: string;
  readonly received_at: string;
  readonly observed_age_seconds: number;
  readonly received_age_seconds: number;
  readonly status: 'fresh' | 'stale' | 'future-dated';
}

export function summarizeSourceFreshness(
  records: readonly LedgerRecord[],
  now: Date,
  staleAfterSeconds: number,
  workspaceId?: string,
): readonly SourceFreshnessEntry[] {
  if (!Number.isFinite(now.getTime()) || !Number.isSafeInteger(staleAfterSeconds)
    || staleAfterSeconds < 1 || staleAfterSeconds > 31_536_000) {
    throw new Error('Referência temporal ou limite de frescor inválido.');
  }
  const latestBySource = new Map<string, LedgerEvent>();
  for (const record of records) {
    const event = record.event;
    if (workspaceId !== undefined && event.workspace_id !== workspaceId) continue;
    if (!event.source_system || !event.connection_id || !event.source_observed_at || !event.source_received_at) continue;
    const key = JSON.stringify([event.workspace_id ?? null, event.source_system, event.connection_id]);
    const current = latestBySource.get(key);
    if (!current || Date.parse(event.source_received_at) > Date.parse(current.source_received_at!)) {
      latestBySource.set(key, event);
    }
  }
  const nowMs = now.getTime();
  return [...latestBySource.values()].map((event) => {
    const observedMs = Date.parse(event.source_observed_at!);
    const receivedMs = Date.parse(event.source_received_at!);
    const observedAge = Math.floor((nowMs - observedMs) / 1000);
    const receivedAge = Math.floor((nowMs - receivedMs) / 1000);
    return {
      workspace_id: event.workspace_id ?? null,
      source_system: event.source_system!,
      connection_id: event.connection_id!,
      observed_at: event.source_observed_at!,
      received_at: event.source_received_at!,
      observed_age_seconds: observedAge,
      received_age_seconds: receivedAge,
      status: observedAge < 0 || receivedAge < 0 ? 'future-dated' as const
        : observedAge > staleAfterSeconds ? 'stale' as const : 'fresh' as const,
    };
  }).sort((a, b) => (a.workspace_id ?? '').localeCompare(b.workspace_id ?? '')
    || a.source_system.localeCompare(b.source_system) || a.connection_id.localeCompare(b.connection_id));
}

export interface EventLedgerListFilter {
  readonly workspace_id?: string;
  readonly event_type?: string;
}

// Filtro somente leitura de `ledger list` (fatia local do GUB-017): não lê
// nem escreve o arquivo, não transiciona nem despacha; preserva a ordem dos
// registros já verificados e falha fechado em workspace ou tipo de evento
// fora do contrato gravado por `appendLedgerEvent`.
export function filterEventRecords(
  records: readonly LedgerRecord[],
  filter: EventLedgerListFilter = {},
): readonly LedgerRecord[] {
  if (filter.workspace_id !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(filter.workspace_id)) {
    throw new Error('Filtro de workspace inválido para ledger list.');
  }
  if (filter.event_type !== undefined && !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(filter.event_type)) {
    throw new Error('Filtro de tipo de evento inválido para ledger list: ' + String(filter.event_type) + '.');
  }
  return records.filter((record) => (filter.workspace_id === undefined || record.event.workspace_id === filter.workspace_id)
    && (filter.event_type === undefined || record.event.event_type === filter.event_type));
}

export function summarizeEventRecords(
  records: readonly LedgerRecord[],
  workspaceId?: string,
): EventLedgerSummary {
  const selected = workspaceId === undefined ? records
    : records.filter((record) => record.event.workspace_id === workspaceId);
  const eventTypes = new Map<string, number>();
  const workspaces = new Map<string, number>();
  const timestamps: string[] = [];
  for (const record of selected) {
    const rawType: unknown = record.event?.event_type;
    const type = typeof rawType === 'string' && /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*){1,4}$/.test(rawType)
      ? rawType : 'invalid';
    eventTypes.set(type, (eventTypes.get(type) ?? 0) + 1);
    const rawWorkspace: unknown = record.event?.workspace_id;
    const workspace = typeof rawWorkspace === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(rawWorkspace)
      ? rawWorkspace : 'unscoped';
    workspaces.set(workspace, (workspaces.get(workspace) ?? 0) + 1);
    const recordedAt: unknown = record.event?.recorded_at;
    if (typeof recordedAt === 'string' && Number.isFinite(Date.parse(recordedAt))) timestamps.push(recordedAt);
  }
  const orderedTimestamps = timestamps.sort((a, b) => Date.parse(a) - Date.parse(b));
  return {
    total_events: selected.length,
    workspace_id: workspaceId ?? null,
    first_recorded_at: orderedTimestamps[0] ?? null,
    last_recorded_at: orderedTimestamps.at(-1) ?? null,
    by_event_type: Object.fromEntries([...eventTypes.entries()].sort(([a], [b]) => a.localeCompare(b))),
    by_workspace: Object.fromEntries([...workspaces.entries()].sort(([a], [b]) => a.localeCompare(b))),
  };
}

const LEDGER_FILENAME = 'ledger.ndjson';
const MAX_LEDGER_BYTES = 16 * 1024 * 1024;
const MAX_PAYLOAD_KEYS = 64;
const MAX_STRING_LENGTH = 1024;
const FORBIDDEN_PAYLOAD_KEY = /(token|secret|password|credential|authorization|cookie|body|content|message|phone|email|cpf|document|travell?er|customer)/i;
const SUSPICIOUS_VALUE = /(Bearer\s+[A-Za-z0-9._~+\/-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\s*[:=]\s*[^\s,;]{6,})/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWithinRoot(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
}

function validateIdentifier(value: string, label: string): void {
  if (!value || value.trim() !== value || value.length > 128 || /[\u0000-\u001f]/.test(value)) {
    throw new Error(label + ' inválido.');
  }
}

function normalizePayload(payload: Readonly<Record<string, LedgerPayloadValue>> | undefined): Record<string, LedgerPayloadValue> {
  if (payload === undefined) return {};
  if (!isRecord(payload)) throw new Error('Payload do evento precisa ser um objeto simples.');
  const keys = Object.keys(payload).sort();
  if (keys.length > MAX_PAYLOAD_KEYS) throw new Error('Payload excede o limite de campos do Event Ledger.');
  const normalized: Record<string, LedgerPayloadValue> = {};
  for (const key of keys) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || FORBIDDEN_PAYLOAD_KEY.test(key)) {
      throw new Error('Campo não permitido no Event Ledger: ' + key + '. Registre somente metadados.');
    }
    const value: unknown = payload[key];
    if (Array.isArray(value)) {
      if (value.length > 64 || value.some((item) => item !== null && typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean')) {
        throw new Error('Lista de payload inválida para ' + key + '.');
      }
      for (const item of value) {
        if (typeof item === 'string' && (item.length > MAX_STRING_LENGTH || SUSPICIOUS_VALUE.test(item))) {
          throw new Error('Valor potencialmente sensível bloqueado no Event Ledger.');
        }
        if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('Número não finito no payload.');
      }
      normalized[key] = value as LedgerPayloadValue;
      continue;
    }
    if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new Error('Payload aceita somente valores escalares e listas simples.');
    }
    if (typeof value === 'string' && (value.length > MAX_STRING_LENGTH || SUSPICIOUS_VALUE.test(value))) {
      throw new Error('Valor potencialmente sensível bloqueado no Event Ledger.');
    }
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Número não finito no payload.');
    normalized[key] = value as LedgerScalar;
  }
  return normalized;
}

function hashRecord(sequence: number, previousHash: string | null, event: LedgerEvent): string {
  const body = { sequence, previous_hash: previousHash, event };
  return createHash('sha256').update(JSON.stringify(body), 'utf8').digest('hex');
}

function validateAndVerifyRecords(content: string): LedgerRecord[] {
  if (!content) return [];
  if (!content.endsWith('\n')) throw new Error('Event Ledger truncado: a última linha não foi concluída.');
  const lines = content.slice(0, -1).split('\n');
  const records: LedgerRecord[] = [];
  let previousHash: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    let parsed: unknown;
    try { parsed = JSON.parse(lines[index]!); }
    catch { throw new Error('Event Ledger contém JSON inválido na sequência ' + (index + 1) + '.'); }
    if (!isRecord(parsed) || typeof parsed.sequence !== 'number' || !Number.isSafeInteger(parsed.sequence) || parsed.sequence !== index + 1
      || (parsed.previous_hash !== null && typeof parsed.previous_hash !== 'string')
      || typeof parsed.record_hash !== 'string' || !isRecord(parsed.event)) {
      throw new Error('Estrutura inválida no Event Ledger na sequência ' + (index + 1) + '.');
    }
    if (parsed.previous_hash !== previousHash) {
      throw new Error('Quebra na cadeia do Event Ledger na sequência ' + (index + 1) + '.');
    }
    const event = parsed.event as unknown as LedgerEvent;
    const sourceFields = [event.source_system, event.source_event_id, event.source_observed_at, event.source_received_at, event.connection_id];
    if (sourceFields.some((value) => value !== undefined)
      && (sourceFields.some((value) => typeof value !== 'string')
        || !/^[a-z][a-z0-9-]{0,63}$/.test(event.source_system!)
        || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(event.source_event_id!)
        || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(event.connection_id!)
        || !Number.isFinite(Date.parse(event.source_observed_at!))
        || !Number.isFinite(Date.parse(event.source_received_at!)))) {
      throw new Error('Proveniência de fonte inválida na sequência ' + (index + 1) + '.');
    }
    const expectedHash = hashRecord(index + 1, previousHash, event);
    if (parsed.record_hash !== expectedHash) {
      throw new Error('Hash inválido no Event Ledger na sequência ' + (index + 1) + '.');
    }
    const record: LedgerRecord = {
      sequence: index + 1,
      previous_hash: previousHash,
      event,
      record_hash: expectedHash,
    };
    records.push(record);
    previousHash = expectedHash;
  }
  return records;
}

async function readLedgerContent(stateDirectory: string): Promise<string> {
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `ledger verify`
    // em projeto vazio): ledger vazio, sem criar estado. Os chamadores que
    // escrevem preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
  const eventsDirectory = join(stateRoot, 'events');
  let directoryInfo;
  try { directoryInfo = await lstat(eventsDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório do Event Ledger inválido; links simbólicos não são aceitos.');
  }
  const eventsReal = await realpath(eventsDirectory);
  if (!isWithinRoot(stateRoot, eventsReal)) throw new Error('Diretório do Event Ledger resolve para fora do estado local.');
  const filePath = join(eventsReal, LEDGER_FILENAME);
  let before;
  try { before = await lstat(filePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
  if (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o077) !== 0) throw new Error('Arquivo do Event Ledger inválido ou com permissões amplas.');
  if (before.size > MAX_LEDGER_BYTES) throw new Error('Event Ledger excede o limite de leitura de 16 MiB.');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new Error('Arquivo do Event Ledger mudou durante a leitura.');
    }
    return await handle.readFile('utf8');
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

export async function readEventLedger(stateDirectory: string): Promise<readonly LedgerRecord[]> {
  return validateAndVerifyRecords(await readLedgerContent(stateDirectory));
}

export async function verifyEventLedger(stateDirectory: string): Promise<LedgerVerification> {
  const records = await readEventLedger(stateDirectory);
  return {
    valid: true,
    event_count: records.length,
    head_hash: records.at(-1)?.record_hash ?? null,
  };
}

export async function appendLedgerEvent(
  stateDirectory: string,
  input: LedgerEventInput,
): Promise<{ readonly record: LedgerRecord; readonly duplicate: boolean }> {
  if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(input.event_type)) {
    throw new Error('Tipo de evento inválido.');
  }
  const workspaceId = input.workspace_id;
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new Error('Workspace inválido no evento.');
  }
  const actorType = input.actor_type ?? 'cli';
  if (!['cli', 'owner', 'agent', 'connector', 'system'].includes(actorType)) throw new Error('Tipo de ator inválido.');
  const actorId = input.actor_id ?? 'gubern-cli';
  validateIdentifier(actorId, 'Identidade do ator');
  if (input.correlation_id !== undefined) validateIdentifier(input.correlation_id, 'Correlation ID');
  if (input.idempotency_key !== undefined) validateIdentifier(input.idempotency_key, 'Idempotency key');
  const occurredAt = input.occurred_at ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(occurredAt))) throw new Error('Timestamp do evento inválido.');
  const provenanceFields = [input.source_system, input.source_event_id, input.source_observed_at, input.connection_id];
  if (provenanceFields.some((value) => value !== undefined) && provenanceFields.some((value) => value === undefined)) {
    throw new Error('Proveniência de fonte exige system, event ID, observed_at e connection ID.');
  }
  if (input.source_system !== undefined && !/^[a-z][a-z0-9-]{0,63}$/.test(input.source_system)) throw new Error('Sistema de origem inválido.');
  if (input.source_event_id !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.source_event_id)) throw new Error('ID de evento de origem inválido.');
  if (input.connection_id !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(input.connection_id)) throw new Error('Connection ID inválido.');
  if (input.source_observed_at !== undefined && !Number.isFinite(Date.parse(input.source_observed_at))) {
    throw new Error('Timestamp observado na origem inválido.');
  }
  const sourceReceivedAt = new Date().toISOString();

  const event: LedgerEvent = {
    event_id: randomUUID(),
    event_type: input.event_type,
    occurred_at: occurredAt,
    recorded_at: new Date().toISOString(),
    source: 'gubern-cli',
    ...(input.source_system ? { source_system: input.source_system } : {}),
    ...(input.source_event_id ? { source_event_id: input.source_event_id } : {}),
    ...(input.source_observed_at ? { source_observed_at: input.source_observed_at } : {}),
    ...(input.source_system ? { source_received_at: sourceReceivedAt } : {}),
    ...(input.connection_id ? { connection_id: input.connection_id } : {}),
    ...(workspaceId ? { workspace_id: workspaceId } : {}),
    actor: { type: actorType, id: actorId },
    ...(input.correlation_id ? { correlation_id: input.correlation_id } : {}),
    ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
    payload: normalizePayload(input.payload),
  };

  const stateRoot = await realpath(stateDirectory);
  const eventsDirectory = join(stateRoot, 'events');
  await mkdir(eventsDirectory, { recursive: true, mode: 0o700 });
  const eventsInfo = await lstat(eventsDirectory);
  if (!eventsInfo.isDirectory() || eventsInfo.isSymbolicLink() || (eventsInfo.mode & 0o077) !== 0) throw new Error('Diretório do Event Ledger inválido ou com permissões amplas.');
  const eventsReal = await realpath(eventsDirectory);
  if (!isWithinRoot(stateRoot, eventsReal)) throw new Error('Diretório do Event Ledger resolve para fora do estado local.');

  const lockPath = join(eventsReal, LEDGER_FILENAME + '.lock');
  let lockHandle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    lockHandle = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('Event Ledger está sendo atualizado por outro processo; tente novamente.');
    }
    throw error;
  }

  try {
    const existing = await readEventLedger(stateRoot);
    if (input.idempotency_key) {
      const duplicate = existing.find((record) => record.event.idempotency_key === input.idempotency_key);
      if (duplicate) {
        const runtimeV2Key = /^runtime:v(?:2|3):(?:start|finish|recover):|^runtime:v4:(?:start|finish|recover|reconciled):/.test(input.idempotency_key);
        const same = duplicate.event.event_type === event.event_type
          && duplicate.event.workspace_id === event.workspace_id
          && duplicate.event.source_system === event.source_system
          && duplicate.event.source_event_id === event.source_event_id
          && duplicate.event.source_observed_at === event.source_observed_at
          && duplicate.event.connection_id === event.connection_id
          && JSON.stringify(duplicate.event.payload) === JSON.stringify(event.payload)
          && (!runtimeV2Key || (duplicate.event.occurred_at === event.occurred_at
            && duplicate.event.correlation_id === event.correlation_id
            && duplicate.event.actor.type === event.actor.type
            && duplicate.event.actor.id === event.actor.id));
        if (!same) throw new Error('Idempotency key já utilizada com conteúdo diferente.');
        return { record: duplicate, duplicate: true };
      }
    }

    const previousHash = existing.at(-1)?.record_hash ?? null;
    const sequence = existing.length + 1;
    const record: LedgerRecord = {
      sequence,
      previous_hash: previousHash,
      event,
      record_hash: hashRecord(sequence, previousHash, event),
    };
    const filePath = join(eventsReal, LEDGER_FILENAME);
    let before;
    try { before = await lstat(filePath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (before && (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o077) !== 0)) throw new Error('Arquivo do Event Ledger inválido ou com permissões amplas.');
    if (before && before.size + Buffer.byteLength(JSON.stringify(record) + '\n') > MAX_LEDGER_BYTES) {
      throw new Error('Event Ledger atingiu o limite de 16 MiB.');
    }
    let ledgerHandle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      ledgerHandle = await open(filePath,
        fsConstants.O_WRONLY | fsConstants.O_APPEND | fsConstants.O_CREAT | (fsConstants.O_NOFOLLOW ?? 0),
        0o600);
      const opened = await ledgerHandle.stat();
      if (!opened.isFile() || (before && (opened.dev !== before.dev || opened.ino !== before.ino))) {
        throw new Error('Arquivo do Event Ledger mudou durante a gravação.');
      }
      await ledgerHandle.writeFile(JSON.stringify(record) + '\n', 'utf8');
      await ledgerHandle.sync();
    } finally {
      if (ledgerHandle) await ledgerHandle.close().catch(() => undefined);
    }
    await syncDirectory(eventsReal);
    return { record, duplicate: false };
  } finally {
    if (lockHandle) await lockHandle.close().catch(() => undefined);
    await rm(lockPath, { force: true }).catch(() => undefined);
  }
}
