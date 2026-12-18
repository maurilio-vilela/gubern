import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { syncDirectory } from './durable-fs.js';
import {
  classifyDeclaredClock, producerClassificationFor, validateClockToleranceSeconds, validateProducerId,
  PRODUCER_ID_PATTERN,
  type ClockClassification, type ProducerClassification,
} from './producer-clock.js';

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
  // ADR-0053 Fase 1 (C8-29): produtor DEclarado, independente do grupo de
  // fonte; coberto pela hash e pela idempotência como os demais source_*.
  readonly producer_id?: string;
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
  readonly producer_id?: string;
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
  // ADR-0053 Fase 0: par declarado × local da observação, sob tolerância
  // explícita do avaliador (null = sem juízo: clock_unverified).
  readonly evaluated_at: string;
  readonly observed_deviation_seconds: number;
  readonly clock_tolerance_seconds: number | null;
  readonly clock_classification: ClockClassification;
  // Fase 1: par (produtor, fonte) é a unidade de atribuição (ADR-0053 §1).
  readonly producer_id: string | null;
  readonly producer_classification: ProducerClassification;
}

// C7-15 (GUB-017): as superfícies puras recebem registros já verificados pelo loader, mas a
// chamada direta com estruturas impossíveis (não-lista, buraco, entrada/evento não-objeto)
// falhava com TypeError cru. A conferência por índice recusa o impossível com erro estável PT;
// campos projetados forjados seguem tolerados só onde o resumo já os bucketava (invalid/unscoped).
function assertLedgerRecordEntries(records: unknown, requireEvent: boolean): asserts records is readonly LedgerRecord[] {
  if (!Array.isArray(records)) throw new Error('Registros do Event Ledger inválidos.');
  for (let index = 0; index < records.length; index += 1) {
    if (!(index in records)) throw new Error('Registros do Event Ledger inválidos.');
    const record: unknown = records[index];
    if (!isRecord(record) || (requireEvent && !isRecord((record as Record<string, unknown>).event))) {
      throw new Error('Registros do Event Ledger inválidos.');
    }
  }
}

// Erro do SO (com código, p.ex. ENOTDIR com caminho absoluto) vira erro estável PT sem caminho,
// preservando só o código na propriedade (contrato dos embrulhos dos consumidores, p.ex.
// routine-registry); erros estáveis existentes do módulo passam intactos.
function wrapLedgerOsError(error: unknown, message: string): Error {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (error instanceof Error && typeof code === 'string') {
    const wrapped = new Error(message) as Error & { code: string };
    wrapped.code = code;
    return wrapped;
  }
  return error instanceof Error ? error : new Error(message);
}

export function summarizeSourceFreshness(
  records: readonly LedgerRecord[],
  now: Date,
  staleAfterSeconds: number,
  workspaceId?: string,
  clockToleranceSeconds?: number,
): readonly SourceFreshnessEntry[] {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || !Number.isSafeInteger(staleAfterSeconds)
    || staleAfterSeconds < 1 || staleAfterSeconds > 31_536_000) {
    throw new Error('Referência temporal ou limite de frescor inválido.');
  }
  const clockTolerance = validateClockToleranceSeconds(clockToleranceSeconds);
  if (workspaceId !== undefined && typeof workspaceId !== 'string') {
    throw new Error('Workspace do resumo de frescor inválido.');
  }
  assertLedgerRecordEntries(records, true);
  const latestBySource = new Map<string, LedgerEvent>();
  for (const record of records) {
    const event = record.event;
    if (workspaceId !== undefined && event.workspace_id !== workspaceId) continue;
    if (event.producer_id !== undefined
      && (typeof event.producer_id !== 'string' || !PRODUCER_ID_PATTERN.test(event.producer_id))) {
      throw new Error('Proveniência de fonte inválida no resumo de frescor.');
    }
    const provenance = [event.source_system, event.connection_id, event.source_observed_at, event.source_received_at];
    if (provenance.every((value) => value === undefined)) continue;
    const provenanceInvalid = provenance.some((value) => typeof value !== 'string' || value.length === 0)
      || (event.workspace_id !== undefined && typeof event.workspace_id !== 'string')
      || !Number.isFinite(Date.parse(event.source_observed_at as string))
      || !Number.isFinite(Date.parse(event.source_received_at as string));
    if (provenanceInvalid) throw new Error('Proveniência de fonte inválida no resumo de frescor.');
    const key = JSON.stringify([event.workspace_id ?? null, event.producer_id ?? null, event.source_system, event.connection_id]);
    const current = latestBySource.get(key);
    // Desempate canônico (recebido, observado, id de origem): o resultado não depende da ordem.
    const wins = !current
      || Date.parse(event.source_received_at!) > Date.parse(current.source_received_at!)
      || (Date.parse(event.source_received_at!) === Date.parse(current.source_received_at!)
        && (Date.parse(event.source_observed_at!) > Date.parse(current.source_observed_at!)
          || (Date.parse(event.source_observed_at!) === Date.parse(current.source_observed_at!)
            && (event.source_event_id ?? '') > (current.source_event_id ?? ''))));
    if (wins) {
      latestBySource.set(key, event);
    }
  }
  const nowMs = now.getTime();
  return [...latestBySource.values()].map((event) => {
    const observedMs = Date.parse(event.source_observed_at!);
    const receivedMs = Date.parse(event.source_received_at!);
    const observedAge = Math.floor((nowMs - observedMs) / 1000);
    const receivedAge = Math.floor((nowMs - receivedMs) / 1000);
    const clock = classifyDeclaredClock(event.source_observed_at!, now,
      clockTolerance === null ? undefined : clockTolerance);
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
      evaluated_at: clock.evaluated_at,
      observed_deviation_seconds: clock.deviation_seconds,
      clock_tolerance_seconds: clock.clock_tolerance_seconds,
      clock_classification: clock.clock_classification,
      producer_id: event.producer_id ?? null,
      producer_classification: producerClassificationFor(event.producer_id),
    };
  }).sort((a, b) => (a.workspace_id ?? '').localeCompare(b.workspace_id ?? '')
    || (a.producer_id ?? '').localeCompare(b.producer_id ?? '')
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
  if (!isRecord(filter)) throw new Error('Filtro de ledger list inválido.');
  if (filter.workspace_id !== undefined
    && (typeof filter.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(filter.workspace_id))) {
    throw new Error('Filtro de workspace inválido para ledger list.');
  }
  if (filter.event_type !== undefined
    && (typeof filter.event_type !== 'string' || !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(filter.event_type))) {
    throw new Error('Filtro de tipo de evento inválido para ledger list.');
  }
  assertLedgerRecordEntries(records, true);
  return records.filter((record) => (filter.workspace_id === undefined || record.event.workspace_id === filter.workspace_id)
    && (filter.event_type === undefined || record.event.event_type === filter.event_type));
}

export function summarizeEventRecords(
  records: readonly LedgerRecord[],
  workspaceId?: string,
): EventLedgerSummary {
  if (workspaceId !== undefined && typeof workspaceId !== 'string') {
    throw new Error('Workspace do resumo do Event Ledger inválido.');
  }
  assertLedgerRecordEntries(records, false);
  const selected = workspaceId === undefined ? records
    : records.filter((record) => record.event?.workspace_id === workspaceId);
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

function validateIdentifier(value: unknown, label: string): void {
  if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 128 || /[\u0000-\u001f]/.test(value)) {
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
      if (value.length > 64) {
        throw new Error('Lista de payload inválida para ' + key + '.');
      }
      // Por índice e copiada: `some`/`for…of` viram buraco em silêncio (null no JSON) e o array
      // do chamador ficava aliasado no evento gravado.
      const items: LedgerScalar[] = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) throw new Error('Lista de payload inválida para ' + key + '.');
        const item: unknown = value[index];
        if (item !== null && typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') {
          throw new Error('Lista de payload inválida para ' + key + '.');
        }
        if (typeof item === 'string' && (item.length > MAX_STRING_LENGTH || SUSPICIOUS_VALUE.test(item))) {
          throw new Error('Valor potencialmente sensível bloqueado no Event Ledger.');
        }
        if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('Número não finito no payload.');
        items.push(item as LedgerScalar);
      }
      normalized[key] = items;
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

// Frente 83 (GUB-017): o leitor passou a validar a forma gravada pelo writer
// independentemente do hash — um evento shape-inválido com a cadeia
// recomputada de forma coerente não é mais aceito como saudável. Espelha
// exatamente os invariantes de `appendLedgerEvent`/`normalizePayload`:
// conjunto fechado de campos, tipos/formatos de cada campo, payload escalar
// limitado e proveniência de fonte completa ou ausente. Timestamps
// repassados pelo chamador (`occurred_at`/`source_observed_at`) só exigem
// parse finito, como no writer; os gerados pelo writer (`recorded_at`/
// `source_received_at`) exigem a forma canônica de `toISOString()`.
const LEDGER_RECORD_KEYS = ['event', 'previous_hash', 'record_hash', 'sequence'];
const LEDGER_EVENT_REQUIRED_KEYS = ['actor', 'event_id', 'event_type', 'occurred_at', 'payload', 'recorded_at', 'source'];
const LEDGER_EVENT_OPTIONAL_KEYS = [
  'connection_id', 'correlation_id', 'idempotency_key', 'producer_id', 'source_event_id',
  'source_observed_at', 'source_received_at', 'source_system', 'workspace_id',
];
const LEDGER_SOURCE_KEYS = ['connection_id', 'source_event_id', 'source_observed_at', 'source_received_at', 'source_system'];
const LEDGER_ACTOR_TYPES = ['agent', 'cli', 'connector', 'owner', 'system'];

function isIdentifierValue(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value.trim() === value
    && value.length <= 128 && !/[\u0000-\u001f]/.test(value);
}

function isCanonicalTimestamp(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function isValidPayloadValue(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length <= 64 && value.every((item) => isValidPayloadValue(item) && !Array.isArray(item));
  }
  if (typeof value === 'string') return value.length <= MAX_STRING_LENGTH && !SUSPICIOUS_VALUE.test(value);
  if (typeof value === 'number') return Number.isFinite(value);
  return value === null || typeof value === 'boolean';
}

function validateLedgerEventShape(event: Record<string, unknown>, sequence: number): void {
  const fail = (): never => {
    throw new Error('Estrutura inválida no Event Ledger na sequência ' + sequence + '.');
  };
  const keys = Object.keys(event);
  if (!LEDGER_EVENT_REQUIRED_KEYS.every((key) => keys.includes(key))
    || keys.some((key) => !LEDGER_EVENT_REQUIRED_KEYS.includes(key) && !LEDGER_EVENT_OPTIONAL_KEYS.includes(key))) fail();
  if (typeof event.event_id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(event.event_id)) fail();
  if (typeof event.event_type !== 'string'
    || !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(event.event_type)) fail();
  if (typeof event.occurred_at !== 'string' || !Number.isFinite(Date.parse(event.occurred_at))) fail();
  if (!isCanonicalTimestamp(event.recorded_at)) fail();
  if (event.source !== 'gubern-cli') fail();
  if ('workspace_id' in event
    && (typeof event.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(event.workspace_id))) fail();
  if ('producer_id' in event
    && (typeof event.producer_id !== 'string' || !PRODUCER_ID_PATTERN.test(event.producer_id))) {
    throw new Error('Proveniência de fonte inválida na sequência ' + sequence + '.');
  }
  if ('correlation_id' in event && !isIdentifierValue(event.correlation_id)) fail();
  if ('idempotency_key' in event && !isIdentifierValue(event.idempotency_key)) fail();
  const actor = event.actor;
  if (!isRecord(actor)) fail();
  const actorKeys = Object.keys(actor as Record<string, unknown>).sort();
  if (actorKeys.length !== 2 || actorKeys[0] !== 'id' || actorKeys[1] !== 'type') fail();
  if (typeof (actor as Record<string, unknown>).type !== 'string'
    || !LEDGER_ACTOR_TYPES.includes((actor as Record<string, unknown>).type as string)) fail();
  if (!isIdentifierValue((actor as Record<string, unknown>).id)) fail();
  const payload = event.payload;
  if (!isRecord(payload)) fail();
  const payloadRecord = payload as Record<string, unknown>;
  const payloadKeys = Object.keys(payloadRecord);
  if (payloadKeys.length > MAX_PAYLOAD_KEYS) fail();
  for (const key of payloadKeys) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || FORBIDDEN_PAYLOAD_KEY.test(key)) fail();
    if (!isValidPayloadValue(payloadRecord[key])) fail();
  }
  const presentSourceKeys = LEDGER_SOURCE_KEYS.filter((key) => key in event);
  if (presentSourceKeys.length > 0) {
    const provenanceInvalid = (): never => {
      throw new Error('Proveniência de fonte inválida na sequência ' + sequence + '.');
    };
    if (presentSourceKeys.length !== LEDGER_SOURCE_KEYS.length) provenanceInvalid();
    if (typeof event.source_system !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(event.source_system)) provenanceInvalid();
    if (typeof event.source_event_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(event.source_event_id)) provenanceInvalid();
    if (typeof event.connection_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(event.connection_id)) provenanceInvalid();
    if (typeof event.source_observed_at !== 'string' || !Number.isFinite(Date.parse(event.source_observed_at))) provenanceInvalid();
    if (!isCanonicalTimestamp(event.source_received_at)) provenanceInvalid();
  }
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
    // A linha gravada pelo writer é exatamente `JSON.stringify(record)`:
    // qualquer desvio de forma bruta (CRLF, espaços, chave duplicada,
    // escape unicode, número não-canônico/não-finito) não é ida nem volta
    // de um parse e fecha a leitura, mesmo com o hash recomputado.
    if (JSON.stringify(parsed) !== lines[index]) {
      throw new Error('Estrutura inválida no Event Ledger na sequência ' + (index + 1) + '.');
    }
    if (!isRecord(parsed) || typeof parsed.sequence !== 'number' || !Number.isSafeInteger(parsed.sequence) || parsed.sequence !== index + 1
      || (parsed.previous_hash !== null && typeof parsed.previous_hash !== 'string')
      || typeof parsed.record_hash !== 'string' || !isRecord(parsed.event)) {
      throw new Error('Estrutura inválida no Event Ledger na sequência ' + (index + 1) + '.');
    }
    const recordKeys = Object.keys(parsed).sort();
    if (recordKeys.length !== LEDGER_RECORD_KEYS.length || recordKeys.some((key, keyIndex) => key !== LEDGER_RECORD_KEYS[keyIndex])) {
      throw new Error('Estrutura inválida no Event Ledger na sequência ' + (index + 1) + '.');
    }
    validateLedgerEventShape(parsed.event as Record<string, unknown>, index + 1);
    if (parsed.previous_hash !== previousHash) {
      throw new Error('Quebra na cadeia do Event Ledger na sequência ' + (index + 1) + '.');
    }
    const event = parsed.event as unknown as LedgerEvent;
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
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) {
    throw new Error('Diretório de estado do Event Ledger inválido.');
  }
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `ledger verify`
    // em projeto vazio): ledger vazio, sem criar estado. Os chamadores que
    // escrevem preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw wrapLedgerOsError(error, 'Diretório de estado do Event Ledger inacessível.');
  }
  const eventsDirectory = join(stateRoot, 'events');
  let directoryInfo;
  try { directoryInfo = await lstat(eventsDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw wrapLedgerOsError(error, 'Diretório do Event Ledger inacessível.');
  }
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório do Event Ledger inválido; links simbólicos não são aceitos.');
  }
  const eventsReal = await realpath(eventsDirectory).catch((error: unknown) =>
    { throw wrapLedgerOsError(error, 'Diretório do Event Ledger inacessível.'); });
  if (!isWithinRoot(stateRoot, eventsReal)) throw new Error('Diretório do Event Ledger resolve para fora do estado local.');
  const filePath = join(eventsReal, LEDGER_FILENAME);
  let before;
  try { before = await lstat(filePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw wrapLedgerOsError(error, 'Arquivo do Event Ledger inacessível.');
  }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || (before.mode & 0o077) !== 0) throw new Error('Arquivo do Event Ledger inválido ou com permissões amplas.');
  if (before.size > MAX_LEDGER_BYTES) throw new Error('Event Ledger excede o limite de leitura de 16 MiB.');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1) {
      throw new Error('Arquivo do Event Ledger mudou durante a leitura.');
    }
    const content = await handle.readFile('utf8');
    const after = await handle.stat();
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.nlink !== 1) {
      throw new Error('Arquivo do Event Ledger mudou durante a leitura.');
    }
    return content;
  } catch (error) {
    throw wrapLedgerOsError(error, 'Arquivo do Event Ledger inacessível.');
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

// Lock de escrita do ledger (Frente 98/C3-1): o arquivo `.lock` carregava
// dono nenhum e era criado vazio; um append interrompido por SIGKILL deixava
// um lock órfão indistinguível de um escritor vivo, e toda gravação seguinte
// falhava fechada para sempre (flake R5/R3 de `runtime-restart` sob carga).
// Agora o detentor grava `{pid, token, acquired_at}` logo após o `wx` e o
// contendente: (a) aguarda um escritor vivo por até 2 s com polls de 10 ms;
// (b) rouba o lock somente quando o PID do dono está comprovadamente morto
// (ESRCH), com inode/conteúdo estáveis em reconferência e remoção por
// rename verificado; (c) falha fechado, sem furar a fila, diante de lock
// desconhecido estável por >250 ms, PID vivo/alheio ou qualquer erro.
// O conteúdo do lock é só uma dica volátil de contenção: nunca é confiado
// para dados do ledger, cuja escrita segue com fsync de arquivo e diretório.
// AUTO-01 (mesmo protocolo da C7-17 na fila de tarefas): o lock nunca nasce
// vazio — o detentor grava o payload num temporário `<lock>.tmp.<uuid>` e o
// publica com `link` (atômico, EEXIST se já existe); um lock vazio só pode
// ser resíduo do escritor antigo morto entre o `wx` e a gravação do dono, e
// o contendente o rouba somente quando a identidade permanece estável por
// toda a grace de 250 ms e numa reconferência de 30 ms (rename verificado).
// Vazio instável, permissivo, symlink ou malformado não-vazio segue
// fail-closed sem mutação.
const LEDGER_LOCK_TIMEOUT_MS = 2_000;
const LEDGER_LOCK_UNKNOWN_GRACE_MS = 250;
const LEDGER_LOCK_STABLE_MS = 30;
const LEDGER_LOCK_MAX_BYTES = 512;
const LEDGER_LOCK_BUSY = 'Event Ledger está sendo atualizado por outro processo; tente novamente.';

interface LedgerLockOwner {
  readonly pid: number;
  readonly token: string;
  readonly acquired_at: string;
}

interface InspectedLedgerLock {
  readonly owner: LedgerLockOwner | null;
  readonly empty: boolean;
  readonly identity: string;
  readonly dev: number;
  readonly ino: number;
}

function parseLedgerLockOwner(content: string): LedgerLockOwner | null {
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
  if (typeof acquired_at !== 'string' || !isCanonicalTimestamp(acquired_at)) return null;
  return { pid, token, acquired_at };
}

async function inspectLedgerLock(lockPath: string): Promise<InspectedLedgerLock | null> {
  let before;
  try { before = await lstat(lockPath); }
  catch { return null; }
  const identity = before.dev + ':' + before.ino + ':' + before.size + ':' + before.mtimeMs;
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || (before.mode & 0o077) !== 0 || before.size > LEDGER_LOCK_MAX_BYTES) {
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
      || Buffer.byteLength(content, 'utf8') > LEDGER_LOCK_MAX_BYTES) {
      return { owner: null, empty: false, identity, dev: before.dev, ino: before.ino };
    }
    return {
      owner: parseLedgerLockOwner(content),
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
function ledgerLockOwnerIsDead(pid: number): boolean {
  if (process.platform === 'win32') return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

async function stealStaleLedgerLock(lockPath: string): Promise<boolean> {
  const first = await inspectLedgerLock(lockPath);
  if (!first?.owner || first.owner.pid === process.pid) return false;
  if (!ledgerLockOwnerIsDead(first.owner.pid)) return false;
  await delay(LEDGER_LOCK_STABLE_MS);
  const second = await inspectLedgerLock(lockPath);
  if (!second?.owner || second.identity !== first.identity
    || second.owner.pid !== first.owner.pid || second.owner.token !== first.owner.token) return false;
  if (!ledgerLockOwnerIsDead(first.owner.pid)) return false;
  const stalePath = lockPath + '.stale.' + randomUUID();
  try { await rename(lockPath, stalePath); }
  catch { return false; }
  let moved;
  try { moved = await lstat(stalePath); }
  catch { return false; }
  if (moved.dev !== first.dev || moved.ino !== first.ino) {
    // Movemos o lock novo de outro escritor numa corrida residual: tenta
    // restaurar com link (nunca sobrescreve um lock existente) e segue
    // contendendo; se a restauração perder, o dono segue sua seção crítica
    // e o próximo append reavalia — nada é garantido sobre essa janela.
    try { await link(stalePath, lockPath); await rm(stalePath, { force: true }); }
    catch { /* best effort: restauração impossível não libera este append */ }
    return false;
  }
  await rm(stalePath, { force: true }).catch(() => undefined);
  return true;
}

// AUTO-01: rouba um lock vazio estável (identidade inalterada na
// reconferência) pelo mesmo rename verificado do dono morto. Como os
// escritores atuais publicam o payload completo via `link`, um lock vazio
// estável nunca é um detentor vivo no meio da publicação — é o resíduo
// determinístico do escritor antigo morto entre o `wx` e gravar o dono.
async function stealEmptyLedgerLock(lockPath: string, first: InspectedLedgerLock): Promise<boolean> {
  if (!first.empty) return false;
  await delay(LEDGER_LOCK_STABLE_MS);
  const second = await inspectLedgerLock(lockPath);
  if (!second?.empty || second.identity !== first.identity) return false;
  const stalePath = lockPath + '.stale.' + randomUUID();
  try { await rename(lockPath, stalePath); }
  catch { return false; }
  let moved;
  try { moved = await lstat(stalePath); }
  catch { return false; }
  if (moved.dev !== first.dev || moved.ino !== first.ino) {
    try { await link(stalePath, lockPath); await rm(stalePath, { force: true }); }
    catch { /* best effort: restauração impossível não libera este append */ }
    return false;
  }
  await rm(stalePath, { force: true }).catch(() => undefined);
  return true;
}

async function acquireLedgerLock(lockPath: string): Promise<{
  readonly handle: Awaited<ReturnType<typeof open>>;
  readonly dev: number;
  readonly ino: number;
}> {
  const payload = JSON.stringify({
    pid: process.pid, token: randomUUID(), acquired_at: new Date().toISOString(),
  }) + '\n';
  const deadline = Date.now() + LEDGER_LOCK_TIMEOUT_MS;
  let unknownIdentity = '';
  let unknownSince = 0;
  for (;;) {
    // AUTO-01: o lock é publicado completo via link(tmp, lock) — nunca existe
    // um lock vazio de um detentor vivo (ver stealEmptyLedgerLock).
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
        throw wrapLedgerOsError(error, 'Arquivo de trava do Event Ledger inacessível.');
      }
      if (await stealStaleLedgerLock(lockPath)) {
        unknownIdentity = '';
        continue;
      }
      const now = Date.now();
      const inspected = await inspectLedgerLock(lockPath);
      if (inspected?.owner) {
        unknownIdentity = '';
        if (now >= deadline) throw new Error(LEDGER_LOCK_BUSY);
      } else {
        const identity = inspected?.identity ?? 'missing';
        if (unknownIdentity !== identity) {
          unknownIdentity = identity;
          unknownSince = now;
        }
        if (inspected?.empty && now - unknownSince >= LEDGER_LOCK_UNKNOWN_GRACE_MS) {
          if (await stealEmptyLedgerLock(lockPath, inspected)) {
            unknownIdentity = '';
            continue;
          }
          if (Date.now() >= deadline) throw new Error(LEDGER_LOCK_BUSY);
        } else if (now - unknownSince >= LEDGER_LOCK_UNKNOWN_GRACE_MS || now >= deadline) {
          throw new Error(LEDGER_LOCK_BUSY);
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
      throw wrapLedgerOsError(error, 'Arquivo de trava do Event Ledger inacessível.');
    }
    const opened = await handle.stat();
    if (opened.dev !== tmpDev || opened.ino !== tmpIno || !opened.isFile()) {
      await handle.close().catch(() => undefined);
      try {
        const current = await lstat(lockPath);
        if (current.dev === tmpDev && current.ino === tmpIno) {
          await rm(lockPath, { force: true });
        }
      } catch { /* lock já removido ou substituído: nunca apagar o lock alheio */ }
      throw new Error('Arquivo de trava do Event Ledger inacessível.');
    }
    return { handle, dev: opened.dev, ino: opened.ino };
  }
}

async function releaseLedgerLock(lockPath: string, handle: Awaited<ReturnType<typeof open>>, dev: number, ino: number): Promise<void> {
  await handle.close().catch(() => undefined);
  try {
    const current = await lstat(lockPath);
    if (current.dev === dev && current.ino === ino) await rm(lockPath, { force: true });
  } catch { /* lock já removido ou substituído: nunca apagar o lock alheio */ }
}

// C8-02 (ADR-0049 §3): a construção/validação do evento, a resolução do
// diretório e o append sob lock foram separados para o protocolo plano+ledger
// poder travar tarefa→ledger (ordem fixa) e anexar já com o lock do ledger
// detido, sem adquirir o mesmo lock duas vezes. `appendLedgerEvent` mantém
// exatamente o comportamento anterior (valida, resolve, trava, anexa).
function buildLedgerEvent(
  stateDirectory: string,
  input: LedgerEventInput,
): LedgerEvent {
  // C7-15: sem `typeof` antes dos regexes, um array passava por coerção (`RegExp.test`
  // converte) e era persistido — o leitor fechado recusava a própria escrita e o ledger
  // ficava ilegível para sempre. Toda identidade confere como string exata antes de gravar.
  if (!isRecord(input)) throw new Error('Evento do Event Ledger inválido.');
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) {
    throw new Error('Diretório de estado do Event Ledger inválido.');
  }
  if (typeof input.event_type !== 'string' || !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(input.event_type)) {
    throw new Error('Tipo de evento inválido.');
  }
  const workspaceId = input.workspace_id;
  if (workspaceId !== undefined
    && (typeof workspaceId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId))) {
    throw new Error('Workspace inválido no evento.');
  }
  const actorType = input.actor_type ?? 'cli';
  if (typeof actorType !== 'string' || !['cli', 'owner', 'agent', 'connector', 'system'].includes(actorType)) throw new Error('Tipo de ator inválido.');
  const actorId = input.actor_id ?? 'gubern-cli';
  validateIdentifier(actorId, 'Identidade do ator');
  if (input.correlation_id !== undefined) validateIdentifier(input.correlation_id, 'Correlation ID');
  if (input.idempotency_key !== undefined) validateIdentifier(input.idempotency_key, 'Idempotency key');
  const occurredAt = input.occurred_at ?? new Date().toISOString();
  if (typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))) throw new Error('Timestamp do evento inválido.');
  const provenanceFields = [input.source_system, input.source_event_id, input.source_observed_at, input.connection_id];
  if (provenanceFields.some((value) => value !== undefined) && provenanceFields.some((value) => value === undefined)) {
    throw new Error('Proveniência de fonte exige system, event ID, observed_at e connection ID.');
  }
  if (input.source_system !== undefined && (typeof input.source_system !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(input.source_system))) throw new Error('Sistema de origem inválido.');
  if (input.source_event_id !== undefined && (typeof input.source_event_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.source_event_id))) throw new Error('ID de evento de origem inválido.');
  if (input.connection_id !== undefined && (typeof input.connection_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(input.connection_id))) throw new Error('Connection ID inválido.');
  if (input.source_observed_at !== undefined
    && (typeof input.source_observed_at !== 'string' || !Number.isFinite(Date.parse(input.source_observed_at)))) {
    throw new Error('Timestamp observado na origem inválido.');
  }
  const producerId = validateProducerId(input.producer_id);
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
    ...(producerId !== undefined ? { producer_id: producerId } : {}),
    ...(workspaceId ? { workspace_id: workspaceId } : {}),
    actor: { type: actorType, id: actorId },
    ...(input.correlation_id ? { correlation_id: input.correlation_id } : {}),
    ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
    payload: normalizePayload(input.payload),
  };
  return event;
}

async function resolveLedgerEventsDirectory(
  stateDirectory: string,
): Promise<{ readonly stateRoot: string; readonly eventsDirectory: string }> {
  const stateRoot = await realpath(stateDirectory).catch((error: unknown) =>
    { throw wrapLedgerOsError(error, 'Diretório de estado do Event Ledger inacessível.'); });
  const eventsDirectory = join(stateRoot, 'events');
  await mkdir(eventsDirectory, { recursive: true, mode: 0o700 }).catch((error: unknown) =>
    { throw wrapLedgerOsError(error, 'Diretório do Event Ledger inacessível.'); });
  const eventsInfo = await lstat(eventsDirectory).catch((error: unknown) =>
    { throw wrapLedgerOsError(error, 'Diretório do Event Ledger inacessível.'); });
  if (!eventsInfo.isDirectory() || eventsInfo.isSymbolicLink() || (eventsInfo.mode & 0o077) !== 0) throw new Error('Diretório do Event Ledger inválido ou com permissões amplas.');
  const eventsReal = await realpath(eventsDirectory).catch((error: unknown) =>
    { throw wrapLedgerOsError(error, 'Diretório do Event Ledger inacessível.'); });
  if (!isWithinRoot(stateRoot, eventsReal)) throw new Error('Diretório do Event Ledger resolve para fora do estado local.');
  return { stateRoot, eventsDirectory: eventsReal };
}

/**
 * Executa `run` com o lock do ledger detido (mesmo regime de
 * `appendLedgerEvent`): quem coordena dois recursos adquire o lock da tarefa
 * antes — ordem global fixa do ADR-0049 §3 — e anexa via
 * `appendLedgerEventLocked`, sem readquirir este lock.
 */
export async function withLedgerLock<T>(
  stateDirectory: string,
  run: () => Promise<T>,
): Promise<T> {
  if (typeof run !== 'function') throw new Error('Função de seção crítica do Event Ledger inválida.');
  const { eventsDirectory } = await resolveLedgerEventsDirectory(stateDirectory);
  const lockPath = join(eventsDirectory, LEDGER_FILENAME + '.lock');
  const lock = await acquireLedgerLock(lockPath);
  try {
    return await run();
  } finally {
    await releaseLedgerLock(lockPath, lock.handle, lock.dev, lock.ino);
  }
}

/**
 * Anexa o evento presumindo o lock do ledger já detido pelo chamador via
 * `withLedgerLock` no mesmo `stateDirectory` (pré-condição do protocolo do
 * ADR-0049 §3; não adquire o lock — fazê-lo seria auto-contenção). A
 * validação do evento é idêntica à de `appendLedgerEvent`.
 */
export async function appendLedgerEventLocked(
  stateDirectory: string,
  input: LedgerEventInput,
): Promise<{ readonly record: LedgerRecord; readonly duplicate: boolean }> {
  const event = buildLedgerEvent(stateDirectory, input);
  const resolved = await resolveLedgerEventsDirectory(stateDirectory);
  return appendLedgerEventUnderLock(resolved.stateRoot, resolved.eventsDirectory, event);
}

async function appendLedgerEventUnderLock(
  stateRoot: string,
  eventsReal: string,
  event: LedgerEvent,
): Promise<{ readonly record: LedgerRecord; readonly duplicate: boolean }> {
  const idempotencyKey = event.idempotency_key;
  const existing = await readEventLedger(stateRoot);
  if (idempotencyKey) {
    const duplicate = existing.find((record) => record.event.idempotency_key === idempotencyKey);
    if (duplicate) {
      const runtimeV2Key = /^runtime:v(?:2|3):(?:start|finish|recover):|^runtime:v4:(?:start|finish|recover|reconciled):/.test(idempotencyKey);
      const same = duplicate.event.event_type === event.event_type
        && duplicate.event.workspace_id === event.workspace_id
        && duplicate.event.source_system === event.source_system
        && duplicate.event.source_event_id === event.source_event_id
        && duplicate.event.source_observed_at === event.source_observed_at
        && duplicate.event.connection_id === event.connection_id
        && duplicate.event.producer_id === event.producer_id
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
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw wrapLedgerOsError(error, 'Arquivo do Event Ledger inacessível.');
    }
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
  } catch (error) {
    throw wrapLedgerOsError(error, 'Arquivo do Event Ledger inacessível.');
  } finally {
    if (ledgerHandle) await ledgerHandle.close().catch(() => undefined);
  }
  await syncDirectory(eventsReal).catch((error: unknown) =>
    { throw wrapLedgerOsError(error, 'Diretório do Event Ledger inacessível.'); });
  return { record, duplicate: false };
}

export async function appendLedgerEvent(
  stateDirectory: string,
  input: LedgerEventInput,
): Promise<{ readonly record: LedgerRecord; readonly duplicate: boolean }> {
  const event = buildLedgerEvent(stateDirectory, input);
  const { stateRoot, eventsDirectory } = await resolveLedgerEventsDirectory(stateDirectory);
  const lockPath = join(eventsDirectory, LEDGER_FILENAME + '.lock');
  const lock = await acquireLedgerLock(lockPath);
  try {
    return await appendLedgerEventUnderLock(stateRoot, eventsDirectory, event);
  } finally {
    await releaseLedgerLock(lockPath, lock.handle, lock.dev, lock.ino);
  }
}
