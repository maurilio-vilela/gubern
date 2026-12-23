import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { authorizationPayloadHash } from './authorization-gateway.js';
import type { ApproverRegistry } from './approver-signature.js';
import type { BridgeProducerKey, BridgeProducerKeyLookup } from './context-bridge-signature.js';
import {
  appendLedgerEvent,
  readEventLedger,
  type LedgerPayloadValue,
  type LedgerRecord,
} from './event-ledger.js';

/**
 * ADR-0053 Fase 2 (AG-12, aprovação do operador em 2026-12-22) — registro durável de produtores
 * do Context Bridge como relação de grant no Event Ledger (idioma ADR-0040).
 *
 * - Quem pode produzir para qual workspace é uma relação de grant assinada por um aprovador
 *   registrado (`ApproverRegistry`), nunca autoasserção do produtor.
 * - O Event Ledger é a única fonte da verdade (`bridge.producer.registered` / `bridge.producer.revoked`).
 * - A verificação de assinatura no replay revalida cada grant; eventos forjados vão para
 *   `rejections` e nunca entram no estado ativo.
 * - Revogação aposenta o `key_id` mantendo o registro consultável com `revoked_at !== null`,
 *   permitindo que `verifyBridgePackageSignature` classifique pacotes antigos como `producer_revoked`
 *   em leitura sem reescrever artefatos (ADR-0053 §2).
 */

export const BRIDGE_PRODUCER_REGISTERED_EVENT = 'bridge.producer.registered';
export const BRIDGE_PRODUCER_REVOKED_EVENT = 'bridge.producer.revoked';
export const BRIDGE_PRODUCER_GRANT_CONTEXT = 'gubern.bridge-producer-grant.v1:';
export const MAX_PRODUCER_GRANT_APPROVAL_TTL_MS = 24 * 60 * 60_000;

export const BRIDGE_PRODUCER_REVOCATION_REASONS = [
  'operator_revoked',
  'key_compromised',
  'decommissioned',
  'rotated',
] as const;

export type BridgeProducerRevocationReason = (typeof BRIDGE_PRODUCER_REVOCATION_REASONS)[number];

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const IDEMPOTENCY_CONFLICT = /Idempotency key já utilizada/;

const GRANT_KEYS = [
  'grant_id',
  'producer_id',
  'workspace_id',
  'key_id',
  'public_key_spki',
  'approved_by',
  'approved_at',
  'expires_at',
] as const;

export interface BridgeProducerGrant {
  readonly grant_id: string;
  readonly producer_id: string;
  readonly workspace_id: string;
  readonly key_id: string;
  /** Chave pública Ed25519 (SPKI DER) em base64. */
  readonly public_key_spki: string;
  readonly approved_by: string;
  readonly approved_at: string;
  readonly expires_at: string;
}

export interface SignedBridgeProducerGrant {
  readonly grant: BridgeProducerGrant;
  readonly approver_key_id: string;
  readonly approval_signature: string;
}

export type ProducerGrantSignatureReason =
  | 'valid'
  | 'malformed'
  | 'self_approval'
  | 'unknown_approver_key'
  | 'approver_mismatch'
  | 'approver_key_revoked'
  | 'approval_not_yet_valid'
  | 'approval_expired'
  | 'signature_invalid';

export interface BridgeProducerGrantRecord {
  readonly grant_id: string;
  readonly producer_id: string;
  readonly workspace_id: string;
  readonly key_id: string;
  readonly public_key_spki: string;
  readonly public_key: KeyObject;
  readonly approved_by: string;
  readonly approver_key_id: string;
  readonly registered_at: string;
  readonly status: 'active' | 'revoked';
  readonly revoked_at: string | null;
  readonly revoked_by: string | null;
  readonly revocation_reason: BridgeProducerRevocationReason | null;
}

export interface BridgeProducerReplayRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly key_id: string | null;
  readonly reason: string;
}

export interface BridgeProducerSyncResult {
  readonly applied: number;
  readonly rejected: number;
}

export type BridgeProducerRegisterReason =
  | 'registered'
  | 'already_registered'
  | 'key_conflict'
  | 'grant_conflict'
  | 'malformed'
  | 'self_approval'
  | 'unknown_approver_key'
  | 'approver_mismatch'
  | 'approver_key_revoked'
  | 'approval_not_yet_valid'
  | 'approval_expired'
  | 'signature_invalid'
  | 'persistence_failed';

export interface BridgeProducerRegisterResult {
  readonly ok: boolean;
  readonly reason: BridgeProducerRegisterReason;
  readonly record: BridgeProducerGrantRecord | null;
  readonly ledger_sequence: number | null;
}

export interface BridgeProducerRevokeInput {
  readonly key_id: string;
  readonly revoked_by: string;
  readonly reason: BridgeProducerRevocationReason;
}

export type BridgeProducerRevokeReason =
  | 'revoked'
  | 'already_revoked'
  | 'not_found'
  | 'malformed'
  | 'persistence_failed';

export interface BridgeProducerRevokeResult {
  readonly ok: boolean;
  readonly reason: BridgeProducerRevokeReason;
  readonly record: BridgeProducerGrantRecord | null;
  readonly ledger_sequence: number | null;
}

export interface DurableBridgeProducerRegistryOptions {
  readonly approverRegistry: ApproverRegistry;
  readonly now?: () => Date;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function canonicalTimestamp(value: unknown): value is string {
  return typeof value === 'string' && UTC_TIMESTAMP.test(value) && new Date(value).toISOString() === value;
}

function parseEd25519SpkiBase64(spkiBase64: unknown): KeyObject | null {
  if (typeof spkiBase64 !== 'string' || !BASE64.test(spkiBase64)) return null;
  try {
    const key = createPublicKey({
      key: Buffer.from(spkiBase64, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}

function validateGrantShape(value: unknown): { readonly grant: BridgeProducerGrant; readonly publicKey: KeyObject } | null {
  if (!isPlainRecord(value) || !hasExactKeys(value, GRANT_KEYS)) return null;
  if (typeof value.grant_id !== 'string' || !ID.test(value.grant_id)
    || typeof value.producer_id !== 'string' || !ID.test(value.producer_id)
    || typeof value.workspace_id !== 'string' || !ID.test(value.workspace_id)
    || typeof value.key_id !== 'string' || !ID.test(value.key_id)
    || typeof value.approved_by !== 'string' || !ID.test(value.approved_by)
    || !canonicalTimestamp(value.approved_at)
    || !canonicalTimestamp(value.expires_at)) {
    return null;
  }
  const approvedMs = Date.parse(value.approved_at);
  const expiresMs = Date.parse(value.expires_at);
  if (expiresMs <= approvedMs || expiresMs - approvedMs > MAX_PRODUCER_GRANT_APPROVAL_TTL_MS) {
    return null;
  }
  const publicKey = parseEd25519SpkiBase64(value.public_key_spki);
  if (!publicKey) return null;
  return {
    grant: Object.freeze({
      grant_id: value.grant_id,
      producer_id: value.producer_id,
      workspace_id: value.workspace_id,
      key_id: value.key_id,
      public_key_spki: value.public_key_spki as string,
      approved_by: value.approved_by,
      approved_at: value.approved_at,
      expires_at: value.expires_at,
    }),
    publicKey,
  };
}

/** Mensagem canônica assinada pelo aprovador humano para conceder registro a um produtor. */
export function bridgeProducerGrantSigningMessage(grant: BridgeProducerGrant): Buffer {
  return Buffer.from(
    BRIDGE_PRODUCER_GRANT_CONTEXT + authorizationPayloadHash(grant as unknown as Record<string, unknown>),
    'utf8',
  );
}

/** Assinatura Ed25519 do aprovador humano sobre um grant de produtor do Context Bridge. */
export function signBridgeProducerGrant(
  grant: BridgeProducerGrant,
  approverKeyId: string,
  privateKey: KeyObject,
): SignedBridgeProducerGrant {
  if (!validateGrantShape(grant)) {
    throw new Error('Grant de produtor do Context Bridge inválido para assinatura.');
  }
  if (!ID.test(approverKeyId) || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Chave de assinatura do aprovador inválida.');
  }
  const signature = sign(null, bridgeProducerGrantSigningMessage(grant), privateKey).toString('base64');
  return Object.freeze({
    grant: Object.freeze({ ...grant }),
    approver_key_id: approverKeyId,
    approval_signature: signature,
  });
}

/** Verifica a assinatura Ed25519 e a janela de validade de um grant de produtor contra `ApproverRegistry`. */
export function verifyBridgeProducerGrantSignature(
  signed: unknown,
  approverRegistry: ApproverRegistry,
  at: Date,
): {
  readonly ok: boolean;
  readonly reason: ProducerGrantSignatureReason;
  readonly grant: BridgeProducerGrant | null;
  readonly publicKey: KeyObject | null;
} {
  if (!(at instanceof Date) || !Number.isFinite(at.getTime())) {
    return { ok: false, reason: 'malformed', grant: null, publicKey: null };
  }
  if (!isPlainRecord(signed) || !hasExactKeys(signed, ['grant', 'approver_key_id', 'approval_signature'])
    || typeof signed.approver_key_id !== 'string' || !ID.test(signed.approver_key_id)
    || typeof signed.approval_signature !== 'string' || !BASE64.test(signed.approval_signature)) {
    return { ok: false, reason: 'malformed', grant: null, publicKey: null };
  }
  const sigBytes = Buffer.from(signed.approval_signature, 'base64');
  if (sigBytes.length !== 64) {
    return { ok: false, reason: 'malformed', grant: null, publicKey: null };
  }
  const parsed = validateGrantShape(signed.grant);
  if (!parsed) {
    return { ok: false, reason: 'malformed', grant: null, publicKey: null };
  }
  const { grant, publicKey } = parsed;
  if (grant.approved_by === grant.producer_id) {
    return { ok: false, reason: 'self_approval', grant: null, publicKey: null };
  }
  const approverKey = approverRegistry.keys.get(signed.approver_key_id);
  if (!approverKey) {
    return { ok: false, reason: 'unknown_approver_key', grant: null, publicKey: null };
  }
  if (approverKey.approver_id !== grant.approved_by) {
    return { ok: false, reason: 'approver_mismatch', grant: null, publicKey: null };
  }
  if (approverKey.revoked_at !== null && Date.parse(approverKey.revoked_at) <= at.getTime()) {
    return { ok: false, reason: 'approver_key_revoked', grant: null, publicKey: null };
  }
  const atMs = at.getTime();
  if (atMs < Date.parse(grant.approved_at)) {
    return { ok: false, reason: 'approval_not_yet_valid', grant: null, publicKey: null };
  }
  if (atMs > Date.parse(grant.expires_at)) {
    return { ok: false, reason: 'approval_expired', grant: null, publicKey: null };
  }
  const message = bridgeProducerGrantSigningMessage(grant);
  if (!verify(null, message, approverKey.public_key, sigBytes)) {
    return { ok: false, reason: 'signature_invalid', grant: null, publicKey: null };
  }
  return { ok: true, reason: 'valid', grant, publicKey };
}

function strField(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

/**
 * Registro durável de produtores verificados do Context Bridge por replay do Event Ledger.
 * Implementa `BridgeProducerKeyLookup` para verificação direta por `key_id` (ADR-0053 §2).
 */
export class DurableBridgeProducerRegistry implements BridgeProducerKeyLookup {
  readonly #stateDirectory: string;
  readonly #approverRegistry: ApproverRegistry;
  readonly #now: () => Date;
  readonly #byKeyId = new Map<string, BridgeProducerGrantRecord>();
  readonly #grantIds = new Set<string>();
  readonly #rejections: BridgeProducerReplayRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<BridgeProducerSyncResult> | null = null;
  #mutationQueue: Promise<unknown> = Promise.resolve();

  private constructor(stateDirectory: string, options: DurableBridgeProducerRegistryOptions) {
    this.#stateDirectory = stateDirectory;
    this.#approverRegistry = options.approverRegistry;
    this.#now = options.now ?? (() => new Date());
  }

  public static async open(
    stateDirectory: string,
    options: DurableBridgeProducerRegistryOptions,
  ): Promise<DurableBridgeProducerRegistry> {
    const registry = new DurableBridgeProducerRegistry(stateDirectory, options);
    await registry.sync();
    return registry;
  }

  /** Lookup estrito por `key_id` (implementa `BridgeProducerKeyLookup`). */
  public getByKeyId(keyId: string): BridgeProducerKey | null {
    const record = this.#byKeyId.get(keyId);
    if (!record) return null;
    return Object.freeze({
      producer_id: record.producer_id,
      workspace_id: record.workspace_id,
      key_id: record.key_id,
      public_key: record.public_key,
      revoked_at: record.revoked_at,
    });
  }

  public getRecord(keyId: string): BridgeProducerGrantRecord | null {
    return this.#byKeyId.get(keyId) ?? null;
  }

  public list(filter?: { readonly workspace_id?: string; readonly producer_id?: string }): readonly BridgeProducerGrantRecord[] {
    return [...this.#byKeyId.values()]
      .filter((record) =>
        (filter?.workspace_id === undefined || record.workspace_id === filter.workspace_id)
        && (filter?.producer_id === undefined || record.producer_id === filter.producer_id))
      .sort((a, b) => a.registered_at.localeCompare(b.registered_at) || a.key_id.localeCompare(b.key_id));
  }

  public get rejections(): readonly BridgeProducerReplayRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public sync(): Promise<BridgeProducerSyncResult> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  private enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#mutationQueue.then(fn, fn);
    this.#mutationQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  /** Registra um grant de produtor assinado pelo aprovador no Event Ledger. */
  public register(signed: SignedBridgeProducerGrant): Promise<BridgeProducerRegisterResult> {
    return this.enqueueMutation(async () => {
      await this.sync();
      const now = this.#now();
      const verified = verifyBridgeProducerGrantSignature(signed, this.#approverRegistry, now);
      if (!verified.ok || !verified.grant) {
        return Object.freeze({
          ok: false,
          reason: verified.reason as BridgeProducerRegisterReason,
          record: null,
          ledger_sequence: null,
        });
      }
      const grant = verified.grant;
      const existingByKey = this.#byKeyId.get(grant.key_id);
      if (existingByKey) {
        const same = existingByKey.grant_id === grant.grant_id
          && existingByKey.producer_id === grant.producer_id
          && existingByKey.workspace_id === grant.workspace_id
          && existingByKey.public_key_spki === grant.public_key_spki;
        return Object.freeze({
          ok: same,
          reason: same ? 'already_registered' : 'key_conflict',
          record: existingByKey,
          ledger_sequence: null,
        });
      }
      if (this.#grantIds.has(grant.grant_id)) {
        return Object.freeze({
          ok: false,
          reason: 'grant_conflict',
          record: null,
          ledger_sequence: null,
        });
      }

      let appended: { readonly record: LedgerRecord; readonly duplicate: boolean };
      try {
        appended = await appendLedgerEvent(this.#stateDirectory, {
          event_type: BRIDGE_PRODUCER_REGISTERED_EVENT,
          workspace_id: grant.workspace_id,
          actor_type: 'owner',
          actor_id: grant.approved_by,
          idempotency_key: `bridge-producer-registered:${grant.key_id}`,
          occurred_at: now.toISOString(),
          payload: {
            grant_id: grant.grant_id,
            producer_id: grant.producer_id,
            workspace_id: grant.workspace_id,
            key_id: grant.key_id,
            public_key_spki: grant.public_key_spki,
            approved_by: grant.approved_by,
            approved_at: grant.approved_at,
            expires_at: grant.expires_at,
            approver_key_id: signed.approver_key_id,
            approval_signature: signed.approval_signature,
          },
        });
      } catch (error) {
        if (error instanceof Error && IDEMPOTENCY_CONFLICT.test(error.message)) {
          await this.sync();
          return Object.freeze({
            ok: false,
            reason: 'key_conflict',
            record: this.#byKeyId.get(grant.key_id) ?? null,
            ledger_sequence: null,
          });
        }
        return Object.freeze({
          ok: false,
          reason: 'persistence_failed',
          record: null,
          ledger_sequence: null,
        });
      }

      await this.sync();
      const stored = this.#byKeyId.get(grant.key_id) ?? null;
      if (!stored) {
        return Object.freeze({
          ok: false,
          reason: 'persistence_failed',
          record: null,
          ledger_sequence: appended.record.sequence,
        });
      }
      return Object.freeze({
        ok: true,
        reason: appended.duplicate ? 'already_registered' : 'registered',
        record: stored,
        ledger_sequence: appended.record.sequence,
      });
    });
  }

  /** Revoga o `key_id` de um produtor; pacotes antigos passam a avaliar `producer_revoked` em leitura. */
  public revoke(input: BridgeProducerRevokeInput): Promise<BridgeProducerRevokeResult> {
    return this.enqueueMutation(async () => {
      await this.sync();
      if (!isPlainRecord(input)
        || typeof input.key_id !== 'string' || !ID.test(input.key_id)
        || typeof input.revoked_by !== 'string' || !ID.test(input.revoked_by)
        || typeof input.reason !== 'string'
        || !(BRIDGE_PRODUCER_REVOCATION_REASONS as readonly string[]).includes(input.reason)) {
        return Object.freeze({ ok: false, reason: 'malformed', record: null, ledger_sequence: null });
      }
      const existing = this.#byKeyId.get(input.key_id);
      if (!existing) {
        return Object.freeze({ ok: false, reason: 'not_found', record: null, ledger_sequence: null });
      }
      if (existing.status === 'revoked') {
        return Object.freeze({ ok: true, reason: 'already_revoked', record: existing, ledger_sequence: null });
      }

      const revokedAt = this.#now().toISOString();
      let appended: { readonly record: LedgerRecord; readonly duplicate: boolean };
      try {
        appended = await appendLedgerEvent(this.#stateDirectory, {
          event_type: BRIDGE_PRODUCER_REVOKED_EVENT,
          workspace_id: existing.workspace_id,
          actor_type: 'owner',
          actor_id: input.revoked_by,
          idempotency_key: `bridge-producer-revoked:${existing.key_id}`,
          occurred_at: revokedAt,
          payload: {
            key_id: existing.key_id,
            producer_id: existing.producer_id,
            workspace_id: existing.workspace_id,
            revoked_by: input.revoked_by,
            revoked_at: revokedAt,
            reason: input.reason,
          },
        });
      } catch (error) {
        if (error instanceof Error && IDEMPOTENCY_CONFLICT.test(error.message)) {
          await this.sync();
          return Object.freeze({
            ok: true,
            reason: 'already_revoked',
            record: this.#byKeyId.get(existing.key_id) ?? null,
            ledger_sequence: null,
          });
        }
        return Object.freeze({ ok: false, reason: 'persistence_failed', record: null, ledger_sequence: null });
      }

      await this.sync();
      const updated = this.#byKeyId.get(existing.key_id) ?? null;
      return Object.freeze({
        ok: updated?.status === 'revoked',
        reason: appended.duplicate ? 'already_revoked' : 'revoked',
        record: updated,
        ledger_sequence: appended.record.sequence,
      });
    });
  }

  private async syncOnce(): Promise<BridgeProducerSyncResult> {
    const records = await readEventLedger(this.#stateDirectory);
    if (this.#lastSequence > 0) {
      if (records.length < this.#lastSequence) {
        throw new Error('Event Ledger foi truncado ou reescrito após sincronização anterior.');
      }
      const anchor = records[this.#lastSequence - 1];
      if (!anchor || anchor.sequence !== this.#lastSequence || anchor.record_hash !== this.#headHash) {
        throw new Error('Prefixo do Event Ledger divergente após sincronização anterior.');
      }
    }

    let applied = 0;
    let rejected = 0;
    for (let index = this.#lastSequence; index < records.length; index += 1) {
      const record = records[index]!;
      const event = record.event;
      if (event.event_type === BRIDGE_PRODUCER_REGISTERED_EVENT) {
        if (this.applyRegistered(record)) applied += 1;
        else rejected += 1;
      } else if (event.event_type === BRIDGE_PRODUCER_REVOKED_EVENT) {
        if (this.applyRevoked(record)) applied += 1;
        else rejected += 1;
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }

    return Object.freeze({ applied, rejected });
  }

  private rejectReplay(record: LedgerRecord, keyId: string | null, reason: string): false {
    this.#rejections.push(Object.freeze({
      sequence: record.sequence,
      event_type: record.event.event_type,
      key_id: keyId,
      reason,
    }));
    return false;
  }

  private applyRegistered(record: LedgerRecord): boolean {
    const payload = record.event.payload;
    const keyId = strField(payload, 'key_id');
    const grantCandidate = {
      grant_id: payload.grant_id,
      producer_id: payload.producer_id,
      workspace_id: payload.workspace_id,
      key_id: payload.key_id,
      public_key_spki: payload.public_key_spki,
      approved_by: payload.approved_by,
      approved_at: payload.approved_at,
      expires_at: payload.expires_at,
    };
    const signedCandidate = {
      grant: grantCandidate,
      approver_key_id: payload.approver_key_id,
      approval_signature: payload.approval_signature,
    };
    const recordedAt = new Date(record.event.recorded_at);
    const verified = verifyBridgeProducerGrantSignature(signedCandidate, this.#approverRegistry, recordedAt);
    if (!verified.ok || !verified.grant || !verified.publicKey) {
      return this.rejectReplay(record, keyId, verified.reason);
    }
    const grant = verified.grant;
    if (record.event.workspace_id !== grant.workspace_id) {
      return this.rejectReplay(record, grant.key_id, 'workspace_mismatch');
    }
    if (this.#byKeyId.has(grant.key_id)) {
      return this.rejectReplay(record, grant.key_id, 'duplicate_key_id');
    }
    if (this.#grantIds.has(grant.grant_id)) {
      return this.rejectReplay(record, grant.key_id, 'duplicate_grant_id');
    }

    const stored: BridgeProducerGrantRecord = Object.freeze({
      grant_id: grant.grant_id,
      producer_id: grant.producer_id,
      workspace_id: grant.workspace_id,
      key_id: grant.key_id,
      public_key_spki: grant.public_key_spki,
      public_key: verified.publicKey,
      approved_by: grant.approved_by,
      approver_key_id: payload.approver_key_id as string,
      registered_at: record.event.recorded_at,
      status: 'active',
      revoked_at: null,
      revoked_by: null,
      revocation_reason: null,
    });
    this.#byKeyId.set(grant.key_id, stored);
    this.#grantIds.add(grant.grant_id);
    return true;
  }

  private applyRevoked(record: LedgerRecord): boolean {
    const payload = record.event.payload;
    const keyId = strField(payload, 'key_id');
    const producerId = strField(payload, 'producer_id');
    const workspaceId = strField(payload, 'workspace_id');
    const revokedBy = strField(payload, 'revoked_by');
    const revokedAt = strField(payload, 'revoked_at');
    const reason = strField(payload, 'reason');

    if (!keyId || !ID.test(keyId) || !producerId || !workspaceId || !revokedBy || !ID.test(revokedBy)
      || !revokedAt || !canonicalTimestamp(revokedAt)
      || !reason || !(BRIDGE_PRODUCER_REVOCATION_REASONS as readonly string[]).includes(reason)) {
      return this.rejectReplay(record, keyId, 'malformed');
    }
    const existing = this.#byKeyId.get(keyId);
    if (!existing) {
      return this.rejectReplay(record, keyId, 'unknown_key');
    }
    if (existing.producer_id !== producerId || existing.workspace_id !== workspaceId
      || record.event.workspace_id !== existing.workspace_id) {
      return this.rejectReplay(record, keyId, 'binding_mismatch');
    }
    if (existing.status === 'revoked') {
      return this.rejectReplay(record, keyId, 'already_revoked');
    }

    const updated: BridgeProducerGrantRecord = Object.freeze({
      ...existing,
      status: 'revoked',
      revoked_at: revokedAt,
      revoked_by: revokedBy,
      revocation_reason: reason as BridgeProducerRevocationReason,
    });
    this.#byKeyId.set(keyId, updated);
    return true;
  }
}
