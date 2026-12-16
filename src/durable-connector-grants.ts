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
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';

/**
 * GUB-012/GUB-013 Fatia 2 — grants duráveis.
 *
 * O Event Ledger é a fonte da verdade: emissão e revogação são gravadas primeiro no ledger e só
 * então aplicadas ao `ConnectorGrantStore` em memória, por replay. Cada processo chama `sync()`
 * antes de decidir; o replay aplica as revogações gravadas por outros processos e notifica os
 * consumidores (cache do AuthorizationGateway), o que dá invalidação entre processos sem canal
 * extra. Um `connector.grant.issued` só é aceito no replay com assinatura Ed25519 válida de um
 * aprovador registrado: eventos injetados por quem não tem a chave do humano são rejeitados.
 */

export const GRANT_ISSUED_EVENT = 'connector.grant.issued';
export const GRANT_REVOKED_EVENT = 'connector.grant.revoked';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HASH = /^[0-9a-f]{64}$/;
const IDEMPOTENCY_CONFLICT = /Idempotency key já utilizada/;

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

export interface DurableConnectorGrantStoreOptions {
  readonly registry: ApproverRegistry;
  readonly now?: () => Date;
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
  readonly #registry: ApproverRegistry;
  readonly #now: () => Date;
  readonly #store: ConnectorGrantStore;
  readonly #rejections: ReplayRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<SyncResult> | null = null;

  private constructor(stateDirectory: string, options: DurableConnectorGrantStoreOptions) {
    this.#stateDirectory = stateDirectory;
    this.#registry = options.registry;
    this.#now = options.now ?? (() => new Date());
    this.#store = new ConnectorGrantStore({ now: this.#now });
  }

  /** Abre o registro e reconstrói o estado pelo replay completo do ledger. */
  public static async open(stateDirectory: string, options: DurableConnectorGrantStoreOptions): Promise<DurableConnectorGrantStore> {
    const store = new DurableConnectorGrantStore(stateDirectory, options);
    await store.sync();
    return store;
  }

  public get rejections(): readonly ReplayRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public get syncedSequence(): number {
    return this.#lastSequence;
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
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do estado de grants já sincronizado.');
    }
    let applied = 0;
    let rejected = 0;
    let invalidationFailures = 0;
    for (const record of records.slice(this.#lastSequence)) {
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
    return restored ? 0 : 'capacity_exceeded';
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
