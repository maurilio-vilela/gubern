import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AuthorityDomain, AuthorizationGrant } from './authorization-gateway.js';
import {
  type ApproverRegistry,
  type SignedGrantApproval,
  verifyGrantApprovalSignature,
} from './approver-signature.js';
import {
  ConnectorGrantStore,
  GRANT_REVOCATION_REASONS,
  type ConnectorGrantIssuance,
  type ConnectorGrantReason,
  type ConnectorGrantRecord,
  type ConnectorGrantStatus,
  type GrantInvalidationListener,
  type GrantRevocationReason,
  grantIssuanceHash,
} from './connector-grants.js';
import type { ConnectorDefinition } from './connector-registry.js';
import { syncDirectory } from './durable-fs.js';
import { appendLedgerEvent, readEventLedger, type LedgerEvent, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';

/**
 * GUB-012/GUB-013 Fatia 2 + ADR-0051 (Fases 1–2) + ADR-0054 — grants duráveis com índice incremental
 * e checkpoint persistido verificável.
 *
 * O Event Ledger permanece a única fonte da verdade: emissão e revogação são gravadas primeiro no
 * ledger e só então aplicadas ao `ConnectorGrantStore` em memória. A Fase 1 mantém um cursor em
 * memória (`sequence`, `headHash`, `anchorOffset`, `anchorByteLength`, `syncedByteOffset`, `dev`,
 * `ino`), conferindo a linha âncora e lendo apenas a cauda nova a cada `sync()`. A Fase 2
 * (ADR-0054) persiste um checkpoint descartável em `<estado>/grants/sync-checkpoint.json` (0600)
 * com âncora verificada no ledger, `registry_fingerprint`, `state_sha256` canônico e re-verificação
 * Ed25519 de cada grant antes de aceitá-lo. Qualquer divergência no checkpoint descarta o cache e
 * cai no replay completo; qualquer divergência no ledger falha fechado.
 */

export const GRANT_ISSUED_EVENT = 'connector.grant.issued';
export const GRANT_REVOKED_EVENT = 'connector.grant.revoked';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HASH = /^[0-9a-f]{64}$/;
const IDEMPOTENCY_CONFLICT = /Idempotency key já utilizada/;
const MAX_LEDGER_BYTES = 16 * 1024 * 1024;
const MAX_CHECKPOINT_BYTES = 8 * 1024 * 1024;
const MAX_PAYLOAD_KEYS = 64;
const MAX_STRING_LENGTH = 1024;
const FORBIDDEN_PAYLOAD_KEY = /(token|secret|password|credential|authorization|cookie|body|content|message|phone|email|cpf|document|travell?er|customer)/i;
const SUSPICIOUS_VALUE = /(Bearer\s+[A-Za-z0-9._~+\/-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\s*[:=]\s*[^\s,;]{6,})/i;
const LEDGER_RECORD_KEYS = ['event', 'previous_hash', 'record_hash', 'sequence'] as const;
const LEDGER_EVENT_REQUIRED_KEYS = ['actor', 'event_id', 'event_type', 'occurred_at', 'payload', 'recorded_at', 'source'] as const;
const LEDGER_EVENT_OPTIONAL_KEYS = [
  'connection_id', 'correlation_id', 'idempotency_key', 'producer_id', 'source_event_id',
  'source_observed_at', 'source_received_at', 'source_system', 'workspace_id',
] as const;
const LEDGER_SOURCE_KEYS = ['connection_id', 'source_event_id', 'source_observed_at', 'source_received_at', 'source_system'] as const;
const LEDGER_ACTOR_TYPES = ['agent', 'cli', 'connector', 'owner', 'system'] as const;
// C9-03: conjunto fechado de campos do checkpoint (ADR-0054 §2) — somente o que
// ConnectorGrantRecord e GrantIssuanceProof produzem legitimamente no escritor do checkpoint.
const CHECKPOINT_RECORD_KEYS = [
  'grant_id', 'connection_id', 'secret_ref', 'not_before', 'expires_at', 'issuer', 'audience',
  'resource', 'provider_scopes', 'agent_id', 'sponsor_id', 'domain', 'product_id', 'tenant_id',
  'workspace_id', 'department_id', 'issuance_hash', 'issued_at', 'requested_by', 'approved_by',
  'revoked_at', 'revoked_by', 'revocation_reason',
] as const;
const CHECKPOINT_PROOF_KEYS = [
  'approval_id', 'approved_by', 'approved_at', 'approval_expires_at', 'approver_key_id',
  'approval_signature', 'recorded_at',
] as const;

export type DurableGrantReason = ConnectorGrantReason | 'approval_signature_invalid' | 'persistence_failed';

export interface DurableGrantResult {
  readonly ok: boolean;
  readonly reason: DurableGrantReason;
  readonly grant: ConnectorGrantRecord | null;
  readonly invalidation_failures: number;
  readonly ledger_sequence: number | null;
}

export interface ReplayRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly grant_id: string | null;
  readonly reason: string;
}

export interface SyncResult {
  readonly applied: number;
  readonly rejected: number;
  readonly invalidation_failures: number;
}

export interface SyncTelemetry {
  readonly incremental_hits: number;
  readonly full_replays: number;
  readonly checkpoint_loads: number;
  readonly checkpoint_discards: number;
  readonly checkpoint_writes: number;
}

export interface DurableConnectorGrantStoreOptions {
  readonly registry: ApproverRegistry;
  readonly now?: () => Date;
  /** Habilita leitura incremental em memória da cauda do ledger (ADR-0051 Fase 1; padrão: true). */
  readonly incremental?: boolean;
  /** Habilita checkpoint persistido verificável (ADR-0051 Fase 2 / ADR-0054; padrão: true). */
  readonly checkpoint?: boolean;
}

interface GrantIssuanceProof {
  readonly approval_id: string;
  readonly approved_by: string;
  readonly approved_at: string;
  readonly approval_expires_at: string;
  readonly approver_key_id: string;
  readonly approval_signature: string;
  readonly recorded_at: string;
}

interface LedgerAnchor {
  readonly sequence: number;
  readonly record_hash: string;
  readonly anchor_offset: number;
  readonly anchor_byte_length: number;
  readonly synced_byte_offset: number;
}

interface CheckpointGrantEntry {
  readonly record: ConnectorGrantRecord;
  readonly proof: GrantIssuanceProof;
}

interface CheckpointPayload {
  readonly schema_version: 1;
  readonly ledger_anchor: LedgerAnchor;
  readonly registry_fingerprint: string;
  readonly grants: readonly CheckpointGrantEntry[];
  readonly rejections: readonly ReplayRejection[];
}

interface CheckpointDocument extends CheckpointPayload {
  readonly state_sha256: string;
}

interface LedgerCursor extends LedgerAnchor {
  readonly dev: number;
  readonly ino: number;
}

function result(
  ok: boolean,
  reason: DurableGrantReason,
  grant: ConnectorGrantRecord | null = null,
  ledgerSequence: number | null = null,
  invalidationFailures = 0,
): DurableGrantResult {
  return { ok, reason, grant, invalidation_failures: invalidationFailures, ledger_sequence: ledgerSequence };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(obj[key])).join(',') + '}';
}

function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

function registryFingerprint(registry: ApproverRegistry): string {
  const entries = [...registry.keys.values()]
    .map((key) => ({
      approver_id: key.approver_id,
      key_id: key.key_id,
      public_key_spki_base64: key.public_key.export({ format: 'der', type: 'spki' }).toString('base64'),
      revoked_at: key.revoked_at,
    }))
    .sort((a, b) => a.approver_id.localeCompare(b.approver_id) || a.key_id.localeCompare(b.key_id));
  return sha256Canonical(entries);
}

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

function hashLedgerRecord(sequence: number, previousHash: string | null, event: LedgerEvent): string {
  return createHash('sha256').update(JSON.stringify({ sequence, previous_hash: previousHash, event }), 'utf8').digest('hex');
}

function validateLedgerEventShape(event: Record<string, unknown>, sequence: number): void {
  const fail = (): never => {
    throw new Error('Estrutura inválida no Event Ledger na sequência ' + sequence + '.');
  };
  const keys = Object.keys(event);
  if (!LEDGER_EVENT_REQUIRED_KEYS.every((key) => keys.includes(key))
    || keys.some((key) => !(LEDGER_EVENT_REQUIRED_KEYS as readonly string[]).includes(key)
      && !(LEDGER_EVENT_OPTIONAL_KEYS as readonly string[]).includes(key))) fail();
  if (typeof event.event_id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(event.event_id)) fail();
  if (typeof event.event_type !== 'string'
    || !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(event.event_type)) fail();
  if (typeof event.occurred_at !== 'string' || !Number.isFinite(Date.parse(event.occurred_at))) fail();
  if (!isCanonicalTimestamp(event.recorded_at)) fail();
  if (event.source !== 'gubern-cli') fail();
  if ('workspace_id' in event
    && (typeof event.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(event.workspace_id))) fail();
  // ADR-0053 Fase 1: espelha o validador do event-ledger (produtor declarado
  // é campo opcional independente do grupo de fonte, coberto pela hash).
  if ('producer_id' in event
    && (typeof event.producer_id !== 'string' || !ID.test(event.producer_id))) {
    throw new Error('Proveniência de fonte inválida na sequência ' + sequence + '.');
  }
  if ('correlation_id' in event && !isIdentifierValue(event.correlation_id)) fail();
  if ('idempotency_key' in event && !isIdentifierValue(event.idempotency_key)) fail();
  const actor = event.actor;
  if (!isPlainRecord(actor)) throw new Error('Estrutura inválida no Event Ledger na sequência ' + sequence + '.');
  const actorKeys = Object.keys(actor).sort();
  if (actorKeys.length !== 2 || actorKeys[0] !== 'id' || actorKeys[1] !== 'type') fail();
  if (typeof actor.type !== 'string' || !(LEDGER_ACTOR_TYPES as readonly string[]).includes(actor.type)) fail();
  if (!isIdentifierValue(actor.id)) fail();
  const payload = event.payload;
  if (!isPlainRecord(payload)) throw new Error('Estrutura inválida no Event Ledger na sequência ' + sequence + '.');
  const payloadKeys = Object.keys(payload);
  if (payloadKeys.length > MAX_PAYLOAD_KEYS) fail();
  for (const key of payloadKeys) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || FORBIDDEN_PAYLOAD_KEY.test(key)) fail();
    if (!isValidPayloadValue(payload[key])) fail();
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

function parseAndVerifySingleLedgerLine(
  line: string,
  expectedSequence: number,
  expectedPrevHash: string | null | undefined,
): LedgerRecord {
  let parsed: unknown;
  try { parsed = JSON.parse(line); }
  catch { throw new Error('Event Ledger contém JSON inválido na sequência ' + expectedSequence + '.'); }
  if (JSON.stringify(parsed) !== line) {
    throw new Error('Estrutura inválida no Event Ledger na sequência ' + expectedSequence + '.');
  }
  if (!isPlainRecord(parsed) || typeof parsed.sequence !== 'number' || !Number.isSafeInteger(parsed.sequence)
    || parsed.sequence !== expectedSequence
    || (parsed.previous_hash !== null && typeof parsed.previous_hash !== 'string')
    || typeof parsed.record_hash !== 'string' || !isPlainRecord(parsed.event)) {
    throw new Error('Estrutura inválida no Event Ledger na sequência ' + expectedSequence + '.');
  }
  const recordKeys = Object.keys(parsed).sort();
  if (recordKeys.length !== LEDGER_RECORD_KEYS.length
    || recordKeys.some((key, index) => key !== LEDGER_RECORD_KEYS[index])) {
    throw new Error('Estrutura inválida no Event Ledger na sequência ' + expectedSequence + '.');
  }
  validateLedgerEventShape(parsed.event, expectedSequence);
  if (expectedPrevHash !== undefined && parsed.previous_hash !== expectedPrevHash) {
    throw new Error('Quebra na cadeia do Event Ledger na sequência ' + expectedSequence + '.');
  }
  const event = parsed.event as unknown as LedgerEvent;
  const previousHash = parsed.previous_hash as string | null;
  const expectedHash = hashLedgerRecord(expectedSequence, previousHash, event);
  if (parsed.record_hash !== expectedHash) {
    throw new Error('Hash inválido no Event Ledger na sequência ' + expectedSequence + '.');
  }
  return {
    sequence: expectedSequence,
    previous_hash: previousHash,
    event,
    record_hash: expectedHash,
  };
}

async function readExactRange(
  handle: Awaited<ReturnType<typeof open>>,
  offset: number,
  length: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let totalRead = 0;
  while (totalRead < length) {
    const { bytesRead } = await handle.read(buffer, totalRead, length - totalRead, offset + totalRead);
    if (bytesRead === 0) break;
    totalRead += bytesRead;
  }
  return totalRead === length ? buffer : buffer.subarray(0, totalRead);
}

function issuedPayload(grant: ConnectorGrantRecord, signed: SignedGrantApproval): Record<string, LedgerPayloadValue> {
  // `secret_ref` vai como `vault_ref`: o ledger recusa chaves de payload com "secret". É só a referência opaca.
  return {
    grant_id: grant.grant_id,
    connection_id: grant.connection_id,
    vault_ref: grant.secret_ref,
    not_before: grant.not_before,
    expires_at: grant.expires_at,
    issuer: grant.issuer,
    audience: grant.audience,
    resource: grant.resource,
    provider_scopes: [...grant.provider_scopes],
    agent_id: grant.agent_id,
    sponsor_id: grant.sponsor_id,
    domain: grant.domain,
    product_id: grant.product_id,
    tenant_id: grant.tenant_id,
    workspace_id: grant.workspace_id,
    department_id: grant.department_id,
    requested_by: grant.requested_by,
    issuance_hash: grant.issuance_hash,
    issued_at: grant.issued_at,
    approval_id: signed.approval.approval_id,
    approved_by: signed.approval.approved_by,
    approved_at: signed.approval.approved_at,
    approval_expires_at: signed.approval.expires_at,
    approver_key_id: signed.key_id,
    approval_signature: signed.signature,
  };
}

function text(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') throw new Error('Campo ausente: ' + key);
  return value;
}

export class DurableConnectorGrantStore {
  readonly #stateDirectory: string;
  readonly #ledgerPath: string;
  readonly #checkpointDir: string;
  readonly #checkpointPath: string;
  readonly #registry: ApproverRegistry;
  readonly #registryFingerprint: string;
  readonly #now: () => Date;
  readonly #incrementalEnabled: boolean;
  readonly #checkpointEnabled: boolean;
  readonly #store: ConnectorGrantStore;
  readonly #proofs = new Map<string, GrantIssuanceProof>();
  readonly #rejections: ReplayRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #cursor: LedgerCursor | null = null;
  #syncing: Promise<SyncResult> | null = null;
  #incrementalHits = 0;
  #fullReplays = 0;
  #checkpointLoads = 0;
  #checkpointDiscards = 0;
  #checkpointWrites = 0;

  private constructor(stateDirectory: string, options: DurableConnectorGrantStoreOptions) {
    this.#stateDirectory = stateDirectory;
    this.#ledgerPath = join(stateDirectory, 'events', 'ledger.ndjson');
    this.#checkpointDir = join(stateDirectory, 'grants');
    this.#checkpointPath = join(this.#checkpointDir, 'sync-checkpoint.json');
    this.#registry = options.registry;
    this.#registryFingerprint = registryFingerprint(options.registry);
    this.#now = options.now ?? (() => new Date());
    this.#incrementalEnabled = options.incremental ?? true;
    this.#checkpointEnabled = options.checkpoint ?? true;
    this.#store = new ConnectorGrantStore({ now: this.#now });
  }

  /** Abre o registro; tenta carregar checkpoint verificável (ADR-0054) e sincroniza com o ledger. */
  public static async open(stateDirectory: string, options: DurableConnectorGrantStoreOptions): Promise<DurableConnectorGrantStore> {
    const store = new DurableConnectorGrantStore(stateDirectory, options);
    if (store.#checkpointEnabled) {
      await store.tryLoadCheckpoint();
    }
    await store.sync();
    return store;
  }

  public get rejections(): readonly ReplayRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public get syncedSequence(): number {
    return this.#lastSequence;
  }

  public get syncTelemetry(): SyncTelemetry {
    return Object.freeze({
      incremental_hits: this.#incrementalHits,
      full_replays: this.#fullReplays,
      checkpoint_loads: this.#checkpointLoads,
      checkpoint_discards: this.#checkpointDiscards,
      checkpoint_writes: this.#checkpointWrites,
    });
  }

  public onInvalidate(listener: GrantInvalidationListener): void {
    this.#store.onInvalidate(listener);
  }

  public get(grantId: string): ConnectorGrantRecord | null {
    return this.#store.get(grantId);
  }

  public statusOf(grantId: string): ConnectorGrantStatus | null {
    return this.#store.statusOf(grantId);
  }

  /** Grants do workspace no formato do gateway; chame `sync()` antes de cada decisão. */
  public gatewayGrants(workspaceId: string): readonly AuthorizationGrant[] {
    return this.#store.gatewayGrants(workspaceId);
  }

  /**
   * Aplica os eventos novos do ledger. Falha fechado se o ledger não verifica ou se o prefixo já
   * sincronizado mudou (reescrita). Chamadas concorrentes no mesmo processo compartilham a leitura.
   */
  public sync(): Promise<SyncResult> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  public async issue(issuanceInput: unknown, connector: ConnectorDefinition, signedInput: unknown): Promise<DurableGrantResult> {
    await this.sync();
    const now = this.#now();
    const verification = verifyGrantApprovalSignature(signedInput, this.#registry, now);
    if (verification.reason !== 'valid') return result(false, 'approval_signature_invalid');
    const signed = signedInput as SignedGrantApproval;
    const check = this.#store.checkIssue(issuanceInput, connector, signed.approval);
    if (!check.ok) return result(false, check.reason);
    const existing = this.#store.get((issuanceInput as ConnectorGrantIssuance).grant_id);
    if (check.reason === 'already_issued') return result(true, 'already_issued', existing);
    const grant = check.grant!;
    let sequence: number;
    try {
      const appended = await appendLedgerEvent(this.#stateDirectory, {
        event_type: GRANT_ISSUED_EVENT,
        workspace_id: grant.workspace_id,
        actor_type: 'owner',
        actor_id: signed.approval.approved_by,
        idempotency_key: 'connector-grant-issued:' + grant.grant_id,
        occurred_at: grant.issued_at,
        payload: issuedPayload(grant, signed),
      });
      sequence = appended.record.sequence;
    } catch (error) {
      if (!(error instanceof Error && IDEMPOTENCY_CONFLICT.test(error.message))) return result(false, 'persistence_failed');
      await this.sync();
      const stored = this.#store.get(grant.grant_id);
      return stored?.issuance_hash === grant.issuance_hash
        ? result(true, 'already_issued', stored)
        : result(false, 'grant_conflict');
    }
    await this.sync();
    const stored = this.#store.get(grant.grant_id);
    if (!stored || stored.issuance_hash !== grant.issuance_hash) return result(false, 'grant_conflict');
    return result(true, 'issued', stored, sequence);
  }

  /** Revogação durável: grava no ledger e aplica pelo replay, notificando os consumidores. */
  public async revoke(input: unknown): Promise<DurableGrantResult> {
    await this.sync();
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return result(false, 'invalid_revocation');
    const record = input as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== 3 || !['grant_id', 'revoked_by', 'reason'].every((key) => Object.hasOwn(record, key))
      || typeof record.grant_id !== 'string' || !ID.test(record.grant_id)
      || typeof record.revoked_by !== 'string' || !ID.test(record.revoked_by)
      || !(GRANT_REVOCATION_REASONS as readonly unknown[]).includes(record.reason)) {
      return result(false, 'invalid_revocation');
    }
    const existing = this.#store.get(record.grant_id);
    if (!existing) return result(false, 'grant_not_found');
    if (existing.revoked_at !== null) return result(true, 'already_revoked', existing);
    let sequence: number;
    try {
      const appended = await appendLedgerEvent(this.#stateDirectory, {
        event_type: GRANT_REVOKED_EVENT,
        workspace_id: existing.workspace_id,
        actor_type: 'cli',
        actor_id: record.revoked_by,
        idempotency_key: 'connector-grant-revoked:' + existing.grant_id,
        payload: {
          grant_id: existing.grant_id,
          issuance_hash: existing.issuance_hash,
          revoked_at: this.#now().toISOString(),
          revoked_by: record.revoked_by,
          reason: record.reason as string,
        },
      });
      sequence = appended.record.sequence;
    } catch (error) {
      if (!(error instanceof Error && IDEMPOTENCY_CONFLICT.test(error.message))) return result(false, 'persistence_failed');
      await this.sync();
      return result(true, 'already_revoked', this.#store.get(existing.grant_id));
    }
    const synced = await this.sync();
    return result(true, 'revoked', this.#store.get(existing.grant_id), sequence, synced.invalidation_failures);
  }

  private async syncOnce(): Promise<SyncResult> {
    const seqBefore = this.#lastSequence;
    let outcome: SyncResult;
    if (this.#incrementalEnabled && this.#cursor !== null) {
      const incremental = await this.trySyncIncremental(this.#cursor);
      if (incremental !== null) {
        this.#incrementalHits += 1;
        outcome = incremental;
      } else {
        outcome = await this.syncFull();
      }
    } else {
      outcome = await this.syncFull();
    }
    if (this.#checkpointEnabled && this.#cursor !== null && this.#lastSequence > seqBefore) {
      await this.persistCheckpointBestEffort();
    }
    return outcome;
  }

  /**
   * Fase 1 (ADR-0051 §2): abre o ledger, verifica `stat` + linha âncora e lê apenas os bytes novos.
   * Retorna `null` quando precisa cair no replay completo (encurtamento, troca de inode ou âncora
   * divergente — o replay completo denunciará a divergência fail-closed).
   */
  private async trySyncIncremental(cursor: LedgerCursor): Promise<SyncResult | null> {
    let before;
    try { before = await lstat(this.#ledgerPath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error('Event Ledger divergiu do estado de grants já sincronizado.');
      }
      return null;
    }
    if (
      before.isSymbolicLink()
      || !before.isFile()
      || before.nlink !== 1
      || (before.mode & 0o077) !== 0
    ) {
      return null;
    }
    if (before.size > MAX_LEDGER_BYTES) {
      throw new Error('Event Ledger excede o limite máximo de 16 MiB.');
    }
    if (before.size < cursor.synced_byte_offset || before.dev !== cursor.dev || before.ino !== cursor.ino) {
      return null;
    }

    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(this.#ledgerPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = await handle.stat();
      if (
        !opened.isFile()
        || opened.dev !== before.dev
        || opened.ino !== before.ino
        || opened.nlink !== 1
        || (opened.mode & 0o077) !== 0
      ) {
        return null;
      }
      if (opened.size > MAX_LEDGER_BYTES) {
        throw new Error('Event Ledger excede o limite máximo de 16 MiB.');
      }
      if (opened.size < cursor.synced_byte_offset) {
        return null;
      }

      // Confere a linha âncora para detectar reescrita de mesmo tamanho (ADR-0051 §Questões abertas 2)
      const anchorBuf = await readExactRange(handle, cursor.anchor_offset, cursor.anchor_byte_length);
      if (anchorBuf.length !== cursor.anchor_byte_length || anchorBuf[anchorBuf.length - 1] !== 0x0a) {
        return null;
      }
      const anchorLine = anchorBuf.subarray(0, anchorBuf.length - 1).toString('utf8');
      let anchorRecord: LedgerRecord;
      try {
        anchorRecord = parseAndVerifySingleLedgerLine(anchorLine, cursor.sequence, undefined);
      } catch {
        return null;
      }
      if (anchorRecord.record_hash !== cursor.record_hash) {
        return null;
      }

      // Caso comum: nenhum byte novo após a âncora verificada
      if (opened.size === cursor.synced_byte_offset) {
        return { applied: 0, rejected: 0, invalidation_failures: 0 };
      }

      // Lê somente a cauda [synced_byte_offset, opened.size)
      const tailLen = opened.size - cursor.synced_byte_offset;
      const tailBuf = await readExactRange(handle, cursor.synced_byte_offset, tailLen);
      const after = await handle.stat();
      if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.nlink !== 1) {
        return null;
      }
      if (tailBuf.length !== tailLen) {
        return null;
      }
      const tailText = tailBuf.toString('utf8');
      // Semântica idêntica ao replay completo (ADR-0051 §Questões abertas 3): EOF parcial falha fechado.
      if (!tailText.endsWith('\n')) {
        throw new Error('Event Ledger truncado: a última linha não foi concluída.');
      }

      const rawLines = tailText.slice(0, -1).split('\n');
      const verifiedRecords: LedgerRecord[] = [];
      let expectedSeq = cursor.sequence;
      let expectedPrevHash: string | null = cursor.record_hash;
      let nextAnchorOffset = cursor.anchor_offset;
      let nextAnchorLength = cursor.anchor_byte_length;
      let runningOffset = cursor.synced_byte_offset;

      for (const line of rawLines) {
        expectedSeq += 1;
        const record = parseAndVerifySingleLedgerLine(line, expectedSeq, expectedPrevHash);
        const lineBytes = Buffer.byteLength(line, 'utf8') + 1;
        nextAnchorOffset = runningOffset;
        nextAnchorLength = lineBytes;
        runningOffset += lineBytes;
        expectedPrevHash = record.record_hash;
        verifiedRecords.push(record);
      }

      // Atomicidade de lote: só aplica ao estado em memória depois de toda a cauda verificar.
      const appliedOutcome = this.applyVerifiedRecords(verifiedRecords);
      this.#cursor = {
        sequence: expectedSeq,
        record_hash: expectedPrevHash!,
        anchor_offset: nextAnchorOffset,
        anchor_byte_length: nextAnchorLength,
        synced_byte_offset: runningOffset,
        dev: opened.dev,
        ino: opened.ino,
      };
      return appliedOutcome;
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  private async syncFull(): Promise<SyncResult> {
    this.#fullReplays += 1;
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do estado de grants já sincronizado.');
    }
    const outcome = this.applyVerifiedRecords(records.slice(this.#lastSequence));
    await this.refreshCursorFromRecords(records);
    return outcome;
  }

  private applyVerifiedRecords(records: readonly LedgerRecord[]): SyncResult {
    let applied = 0;
    let rejected = 0;
    let invalidationFailures = 0;
    for (const record of records) {
      const type = record.event.event_type;
      if (type === GRANT_ISSUED_EVENT || type === GRANT_REVOKED_EVENT) {
        const outcome = type === GRANT_ISSUED_EVENT ? this.applyIssued(record) : this.applyRevoked(record);
        if (typeof outcome === 'string') {
          rejected += 1;
          const grantId = record.event.payload.grant_id;
          this.#rejections.push(Object.freeze({
            sequence: record.sequence,
            event_type: type,
            grant_id: typeof grantId === 'string' ? grantId : null,
            reason: outcome,
          }));
        } else {
          applied += 1;
          invalidationFailures += outcome;
        }
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
    return { applied, rejected, invalidation_failures: invalidationFailures };
  }

  private async refreshCursorFromRecords(records: readonly LedgerRecord[]): Promise<void> {
    if (records.length === 0) {
      this.#cursor = null;
      return;
    }
    let stats;
    try { stats = await lstat(this.#ledgerPath); }
    catch { this.#cursor = null; return; }
    if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1 || (stats.mode & 0o077) !== 0) {
      this.#cursor = null;
      return;
    }
    const last = records[records.length - 1]!;
    const lastLineBytes = Buffer.byteLength(JSON.stringify(last), 'utf8') + 1;
    let totalBytes = 0;
    for (const rec of records) {
      totalBytes += Buffer.byteLength(JSON.stringify(rec), 'utf8') + 1;
    }
    if (totalBytes !== stats.size) {
      this.#cursor = null;
      return;
    }
    this.#cursor = {
      sequence: last.sequence,
      record_hash: last.record_hash,
      anchor_offset: totalBytes - lastLineBytes,
      anchor_byte_length: lastLineBytes,
      synced_byte_offset: totalBytes,
      dev: stats.dev,
      ino: stats.ino,
    };
  }

  /**
   * Fase 2 (ADR-0054 §4): carrega o checkpoint se e somente se integridade, fingerprint do
   * registro de aprovadores, âncora no ledger e assinaturas Ed25519 de todos os grants passarem.
   * Qualquer divergência descarta o checkpoint e deixa `open()` seguir para o replay completo.
   */
  private async tryLoadCheckpoint(): Promise<boolean> {
    let dirStats;
    try { dirStats = await lstat(this.#checkpointDir); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      this.#checkpointDiscards += 1;
      return false;
    }
    if (dirStats.isSymbolicLink() || !dirStats.isDirectory() || (dirStats.mode & 0o077) !== 0) {
      this.#checkpointDiscards += 1;
      return false;
    }

    let fileStats;
    try { fileStats = await lstat(this.#checkpointPath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      this.#checkpointDiscards += 1;
      return false;
    }
    if (
      fileStats.isSymbolicLink()
      || !fileStats.isFile()
      || fileStats.nlink !== 1
      || (fileStats.mode & 0o077) !== 0
      || fileStats.size > MAX_CHECKPOINT_BYTES
    ) {
      this.#checkpointDiscards += 1;
      return false;
    }

    let textContent: string;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(this.#checkpointPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = await handle.stat();
      if (
        !opened.isFile()
        || opened.dev !== fileStats.dev
        || opened.ino !== fileStats.ino
        || opened.nlink !== 1
        || (opened.mode & 0o077) !== 0
        || opened.size > MAX_CHECKPOINT_BYTES
      ) {
        this.#checkpointDiscards += 1;
        return false;
      }
      textContent = await handle.readFile('utf8');
    } catch {
      this.#checkpointDiscards += 1;
      return false;
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }

    const doc = this.parseCheckpointDocument(textContent);
    if (!doc) {
      this.#checkpointDiscards += 1;
      return false;
    }
    if (doc.registry_fingerprint !== this.#registryFingerprint) {
      this.#checkpointDiscards += 1;
      return false;
    }

    // Confere âncora diretamente no ledger.ndjson (ADR-0054 §4.3)
    const ledgerIdentity = await this.verifyLedgerAnchor(doc.ledger_anchor);
    if (!ledgerIdentity) {
      this.#checkpointDiscards += 1;
      return false;
    }

    // Re-verifica assinatura Ed25519 + issuance_hash + janela de cada grant do checkpoint (ADR-0054 §4.4)
    for (const item of doc.grants) {
      if (!this.verifyCheckpointGrantEntry(item)) {
        this.#checkpointDiscards += 1;
        return false;
      }
    }

    // Tudo verificado: restaura estado em memória e posiciona cursor na âncora
    for (const item of doc.grants) {
      const issuedRecord: ConnectorGrantRecord = Object.freeze({
        ...item.record,
        provider_scopes: [...item.record.provider_scopes],
        revoked_at: null,
        revoked_by: null,
        revocation_reason: null,
      });
      if (!this.#store.restoreIssued(issuedRecord)) {
        this.#checkpointDiscards += 1;
        return false;
      }
      if (item.record.revoked_at !== null && item.record.revoked_by !== null && item.record.revocation_reason !== null) {
        this.#store.restoreRevoked(
          item.record.grant_id,
          item.record.revoked_at,
          item.record.revoked_by,
          item.record.revocation_reason,
        );
      }
      this.#proofs.set(item.record.grant_id, Object.freeze({ ...item.proof }));
    }
    for (const rej of doc.rejections) {
      this.#rejections.push(Object.freeze({ ...rej }));
    }
    this.#lastSequence = doc.ledger_anchor.sequence;
    this.#headHash = doc.ledger_anchor.record_hash;
    this.#cursor = {
      ...doc.ledger_anchor,
      dev: ledgerIdentity.dev,
      ino: ledgerIdentity.ino,
    };
    this.#checkpointLoads += 1;
    return true;
  }

  private parseCheckpointDocument(raw: string): CheckpointDocument | null {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return null; }
    if (!isPlainRecord(parsed)) return null;
    const topKeys = Object.keys(parsed).sort();
    if (
      topKeys.length !== 6
      || topKeys[0] !== 'grants'
      || topKeys[1] !== 'ledger_anchor'
      || topKeys[2] !== 'registry_fingerprint'
      || topKeys[3] !== 'rejections'
      || topKeys[4] !== 'schema_version'
      || topKeys[5] !== 'state_sha256'
    ) {
      return null;
    }
    if (parsed.schema_version !== 1) return null;
    if (typeof parsed.registry_fingerprint !== 'string' || !HASH.test(parsed.registry_fingerprint)) return null;
    if (typeof parsed.state_sha256 !== 'string' || !HASH.test(parsed.state_sha256)) return null;

    const anchor = parsed.ledger_anchor;
    if (!isPlainRecord(anchor)) return null;
    const anchorKeys = Object.keys(anchor).sort();
    if (
      anchorKeys.length !== 5
      || anchorKeys[0] !== 'anchor_byte_length'
      || anchorKeys[1] !== 'anchor_offset'
      || anchorKeys[2] !== 'record_hash'
      || anchorKeys[3] !== 'sequence'
      || anchorKeys[4] !== 'synced_byte_offset'
    ) {
      return null;
    }
    if (
      typeof anchor.sequence !== 'number' || !Number.isSafeInteger(anchor.sequence) || anchor.sequence < 1
      || typeof anchor.record_hash !== 'string' || !HASH.test(anchor.record_hash)
      || typeof anchor.anchor_offset !== 'number' || !Number.isSafeInteger(anchor.anchor_offset) || anchor.anchor_offset < 0
      || typeof anchor.anchor_byte_length !== 'number' || !Number.isSafeInteger(anchor.anchor_byte_length) || anchor.anchor_byte_length < 2
      || typeof anchor.synced_byte_offset !== 'number' || !Number.isSafeInteger(anchor.synced_byte_offset)
      || anchor.synced_byte_offset !== anchor.anchor_offset + anchor.anchor_byte_length
      || anchor.synced_byte_offset > MAX_LEDGER_BYTES
    ) {
      return null;
    }

    if (!Array.isArray(parsed.grants) || !Array.isArray(parsed.rejections)) return null;
    // C9-03 (ADR-0054 §1/§4): o estado restaurado do checkpoint so pode conter exatamente os
    // campos de ConnectorGrantRecord/GrantIssuanceProof que o escritor legitimo produz; campo
    // extra ou timestamp nao-canonico descarta o cache inteiro. O teto de 4096 espelha
    // MAX_GRANTS do motor (connector-grants.ts): acima dele o checkpoint e impossivel e
    // descartado antes de qualquer restauracao parcial.
    if (parsed.grants.length > 4096) return null;
    const seenGrants = new Set<string>();
    let previousGrantId = '';
    for (const item of parsed.grants) {
      if (!isPlainRecord(item)) return null;
      const itemKeys = Object.keys(item).sort();
      if (itemKeys.length !== 2 || itemKeys[0] !== 'proof' || itemKeys[1] !== 'record') return null;
      if (!isPlainRecord(item.record) || !isPlainRecord(item.proof)) return null;
      const recordKeys = Object.keys(item.record);
      if (recordKeys.length !== CHECKPOINT_RECORD_KEYS.length
        || recordKeys.some((key) => !(CHECKPOINT_RECORD_KEYS as readonly string[]).includes(key))) return null;
      const proofKeys = Object.keys(item.proof);
      if (proofKeys.length !== CHECKPOINT_PROOF_KEYS.length
        || proofKeys.some((key) => !(CHECKPOINT_PROOF_KEYS as readonly string[]).includes(key))) return null;
      if (!isCanonicalTimestamp(item.record.issued_at)) return null;
      const grantId = item.record.grant_id;
      if (typeof grantId !== 'string' || !ID.test(grantId) || seenGrants.has(grantId)) return null;
      if (previousGrantId !== '' && previousGrantId.localeCompare(grantId) >= 0) return null;
      seenGrants.add(grantId);
      previousGrantId = grantId;
      const revAt = item.record.revoked_at;
      const revBy = item.record.revoked_by;
      const revReason = item.record.revocation_reason;
      const revokedAllNull = revAt === null && revBy === null && revReason === null;
      const revokedAllSet = isCanonicalTimestamp(revAt) && typeof revBy === 'string' && ID.test(revBy)
        && (GRANT_REVOCATION_REASONS as readonly unknown[]).includes(revReason);
      if (!revokedAllNull && !revokedAllSet) return null;
    }

    for (const rej of parsed.rejections) {
      if (!isPlainRecord(rej)) return null;
      const rKeys = Object.keys(rej).sort();
      if (rKeys.length !== 4 || rKeys[0] !== 'event_type' || rKeys[1] !== 'grant_id'
        || rKeys[2] !== 'reason' || rKeys[3] !== 'sequence') return null;
      if (typeof rej.sequence !== 'number' || !Number.isSafeInteger(rej.sequence) || rej.sequence < 1
        || rej.sequence > anchor.sequence
        || (rej.event_type !== GRANT_ISSUED_EVENT && rej.event_type !== GRANT_REVOKED_EVENT)
        || (rej.grant_id !== null && (typeof rej.grant_id !== 'string' || rej.grant_id.length > MAX_STRING_LENGTH))
        || typeof rej.reason !== 'string' || rej.reason.length === 0 || rej.reason.length > 128) {
        return null;
      }
    }

    const expectedSha = sha256Canonical({
      schema_version: 1,
      ledger_anchor: anchor,
      registry_fingerprint: parsed.registry_fingerprint,
      grants: parsed.grants,
      rejections: parsed.rejections,
    });
    if (parsed.state_sha256 !== expectedSha) return null;
    return parsed as unknown as CheckpointDocument;
  }

  private async verifyLedgerAnchor(anchor: LedgerAnchor): Promise<{ readonly dev: number; readonly ino: number } | null> {
    let before;
    try { before = await lstat(this.#ledgerPath); }
    catch { return null; }
    if (
      before.isSymbolicLink()
      || !before.isFile()
      || before.nlink !== 1
      || (before.mode & 0o077) !== 0
      || before.size > MAX_LEDGER_BYTES
      || before.size < anchor.synced_byte_offset
    ) {
      return null;
    }
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(this.#ledgerPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = await handle.stat();
      if (
        !opened.isFile()
        || opened.dev !== before.dev
        || opened.ino !== before.ino
        || opened.nlink !== 1
        || (opened.mode & 0o077) !== 0
        || opened.size > MAX_LEDGER_BYTES
        || opened.size < anchor.synced_byte_offset
      ) {
        return null;
      }
      const buf = await readExactRange(handle, anchor.anchor_offset, anchor.anchor_byte_length);
      if (buf.length !== anchor.anchor_byte_length || buf[buf.length - 1] !== 0x0a) return null;
      const line = buf.subarray(0, buf.length - 1).toString('utf8');
      const record = parseAndVerifySingleLedgerLine(line, anchor.sequence, undefined);
      if (record.record_hash !== anchor.record_hash) return null;
      return { dev: opened.dev, ino: opened.ino };
    } catch {
      return null;
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  private verifyCheckpointGrantEntry(entry: CheckpointGrantEntry): boolean {
    const r = entry.record;
    const p = entry.proof;
    if (!Array.isArray(r.provider_scopes) || !r.provider_scopes.every((s) => typeof s === 'string')) return false;
    if (!(r.tenant_id === null || typeof r.tenant_id === 'string')) return false;
    const issuance: ConnectorGrantIssuance = {
      version: 1,
      grant_id: r.grant_id,
      connection_id: r.connection_id,
      secret_ref: r.secret_ref,
      not_before: r.not_before,
      expires_at: r.expires_at,
      issuer: r.issuer,
      audience: r.audience,
      resource: r.resource,
      provider_scopes: [...r.provider_scopes],
      agent_id: r.agent_id,
      sponsor_id: r.sponsor_id,
      domain: r.domain,
      product_id: r.product_id,
      tenant_id: r.tenant_id,
      workspace_id: r.workspace_id,
      department_id: r.department_id,
      requested_by: r.requested_by,
    };
    let hash: string;
    try { hash = grantIssuanceHash(issuance); } catch { return false; }
    if (!HASH.test(r.issuance_hash) || hash !== r.issuance_hash) return false;
    if (p.approved_by !== r.approved_by || p.approved_by === r.agent_id) return false;
    if (!isCanonicalTimestamp(p.recorded_at)) return false;
    const recordedAt = new Date(p.recorded_at);
    const signed: SignedGrantApproval = {
      approval: {
        approval_id: p.approval_id,
        approver_type: 'human',
        approved_by: p.approved_by,
        approved_at: p.approved_at,
        expires_at: p.approval_expires_at,
        issuance_hash: hash,
      },
      key_id: p.approver_key_id,
      signature: p.approval_signature,
    };
    const verification = verifyGrantApprovalSignature(signed, this.#registry, recordedAt);
    if (verification.reason !== 'valid') return false;
    if (Date.parse(p.approved_at) > recordedAt.getTime() || Date.parse(p.approval_expires_at) <= recordedAt.getTime()) {
      return false;
    }
    return true;
  }

  private async persistCheckpointBestEffort(): Promise<void> {
    const cursor = this.#cursor;
    if (!cursor) return;
    try {
      // Não sobrescreve checkpoint mais novo já presente em disco (ADR-0054 §5)
      const existingSeq = await this.peekExistingCheckpointSequence();
      if (existingSeq !== null && existingSeq >= cursor.sequence) return;

      await mkdir(this.#checkpointDir, { recursive: true, mode: 0o700 });
      const dirStats = await lstat(this.#checkpointDir);
      if (dirStats.isSymbolicLink() || !dirStats.isDirectory() || (dirStats.mode & 0o077) !== 0) return;

      const grants: CheckpointGrantEntry[] = [];
      for (const [grantId, proof] of [...this.#proofs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        const record = this.#store.get(grantId);
        if (record) grants.push({ record, proof });
      }

      const anchor: LedgerAnchor = {
        sequence: cursor.sequence,
        record_hash: cursor.record_hash,
        anchor_offset: cursor.anchor_offset,
        anchor_byte_length: cursor.anchor_byte_length,
        synced_byte_offset: cursor.synced_byte_offset,
      };
      const payload: CheckpointPayload = {
        schema_version: 1,
        ledger_anchor: anchor,
        registry_fingerprint: this.#registryFingerprint,
        grants,
        rejections: [...this.#rejections],
      };
      const doc: CheckpointDocument = {
        ...payload,
        state_sha256: sha256Canonical(payload),
      };
      const serialized = JSON.stringify(doc, null, 2) + '\n';
      if (Buffer.byteLength(serialized, 'utf8') > MAX_CHECKPOINT_BYTES) return;

      const tmpPath = join(this.#checkpointDir, '.sync-checkpoint.' + randomUUID() + '.tmp');
      let handle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        handle = await open(tmpPath, 'wx', 0o600);
        await handle.writeFile(serialized, 'utf8');
        await handle.sync();
        await handle.close();
        handle = undefined;
        await rename(tmpPath, this.#checkpointPath);
        await syncDirectory(this.#checkpointDir);
        this.#checkpointWrites += 1;
      } catch {
        if (handle) await handle.close().catch(() => undefined);
        await rm(tmpPath, { force: true }).catch(() => undefined);
      }
    } catch {
      // Cache descartável: falha de escrita nunca derruba um sync() já aplicado em memória.
    }
  }

  private async peekExistingCheckpointSequence(): Promise<number | null> {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const info = await lstat(this.#checkpointPath);
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || (info.mode & 0o077) !== 0
        || info.size > MAX_CHECKPOINT_BYTES) return null;
      handle = await open(this.#checkpointPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const raw = await handle.readFile('utf8');
      const doc = this.parseCheckpointDocument(raw);
      if (!doc || doc.registry_fingerprint !== this.#registryFingerprint) return null;
      return doc.ledger_anchor.sequence;
    } catch {
      return null;
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  /** Devolve 0 se aplicou ou o motivo da rejeição. */
  private applyIssued(record: LedgerRecord): number | string {
    const payload = record.event.payload;
    let issuance: ConnectorGrantIssuance;
    let signed: SignedGrantApproval;
    let issuedAt: string;
    try {
      const scopes = payload.provider_scopes;
      if (!Array.isArray(scopes) || !scopes.every((item) => typeof item === 'string')) return 'malformed';
      const tenant = payload.tenant_id;
      if (!(tenant === null || typeof tenant === 'string')) return 'malformed';
      issuance = {
        version: 1,
        grant_id: text(payload, 'grant_id'),
        connection_id: text(payload, 'connection_id'),
        secret_ref: text(payload, 'vault_ref'),
        not_before: text(payload, 'not_before'),
        expires_at: text(payload, 'expires_at'),
        issuer: text(payload, 'issuer'),
        audience: text(payload, 'audience'),
        resource: text(payload, 'resource'),
        provider_scopes: scopes as string[],
        agent_id: text(payload, 'agent_id'),
        sponsor_id: text(payload, 'sponsor_id'),
        domain: text(payload, 'domain') as AuthorityDomain,
        product_id: text(payload, 'product_id'),
        tenant_id: tenant,
        workspace_id: text(payload, 'workspace_id'),
        department_id: text(payload, 'department_id'),
        requested_by: text(payload, 'requested_by'),
      };
      issuedAt = text(payload, 'issued_at');
      signed = {
        approval: {
          approval_id: text(payload, 'approval_id'),
          approver_type: 'human',
          approved_by: text(payload, 'approved_by'),
          approved_at: text(payload, 'approved_at'),
          expires_at: text(payload, 'approval_expires_at'),
          issuance_hash: text(payload, 'issuance_hash'),
        },
        key_id: text(payload, 'approver_key_id'),
        signature: text(payload, 'approval_signature'),
      };
    } catch {
      return 'malformed';
    }
    let hash: string;
    try { hash = grantIssuanceHash(issuance); }
    catch { return 'malformed'; }
    if (!HASH.test(signed.approval.issuance_hash) || hash !== signed.approval.issuance_hash) return 'issuance_hash_mismatch';
    if (record.event.workspace_id !== issuance.workspace_id) return 'workspace_mismatch';
    if (signed.approval.approved_by === issuance.agent_id) return 'self_issuance';
    const recordedAt = new Date(record.event.recorded_at);
    const verification = verifyGrantApprovalSignature(signed, this.#registry, recordedAt);
    if (verification.reason !== 'valid') return 'signature_' + verification.reason;
    if (Date.parse(signed.approval.approved_at) > recordedAt.getTime()
      || Date.parse(signed.approval.expires_at) <= recordedAt.getTime()) {
      return 'approval_window';
    }
    const existing = this.#store.get(issuance.grant_id);
    if (existing) return existing.issuance_hash === hash ? 0 : 'grant_conflict';
    const restored = this.#store.restoreIssued(Object.freeze({
      grant_id: issuance.grant_id,
      connection_id: issuance.connection_id,
      secret_ref: issuance.secret_ref,
      not_before: issuance.not_before,
      expires_at: issuance.expires_at,
      issuer: issuance.issuer,
      audience: issuance.audience,
      resource: issuance.resource,
      provider_scopes: issuance.provider_scopes,
      agent_id: issuance.agent_id,
      sponsor_id: issuance.sponsor_id,
      domain: issuance.domain,
      product_id: issuance.product_id,
      tenant_id: issuance.tenant_id,
      workspace_id: issuance.workspace_id,
      department_id: issuance.department_id,
      issuance_hash: hash,
      issued_at: issuedAt,
      requested_by: issuance.requested_by,
      approved_by: signed.approval.approved_by,
      revoked_at: null,
      revoked_by: null,
      revocation_reason: null,
    }));
    if (!restored) return 'capacity_exceeded';
    this.#proofs.set(issuance.grant_id, Object.freeze({
      approval_id: signed.approval.approval_id,
      approved_by: signed.approval.approved_by,
      approved_at: signed.approval.approved_at,
      approval_expires_at: signed.approval.expires_at,
      approver_key_id: signed.key_id,
      approval_signature: signed.signature,
      recorded_at: record.event.recorded_at,
    }));
    return 0;
  }

  private applyRevoked(record: LedgerRecord): number | string {
    const payload = record.event.payload;
    const grantId = payload.grant_id;
    if (typeof grantId !== 'string') return 'malformed';
    const existing = this.#store.get(grantId);
    if (!existing) return 'grant_not_found';
    if (payload.issuance_hash !== existing.issuance_hash) return 'issuance_hash_mismatch';
    if (existing.revoked_at !== null) return 0;
    try {
      return this.#store.restoreRevoked(
        grantId,
        text(payload, 'revoked_at'),
        text(payload, 'revoked_by'),
        text(payload, 'reason') as GrantRevocationReason,
      ) ?? 0;
    } catch {
      return 'malformed';
    }
  }
}
