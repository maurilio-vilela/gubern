import { authorizationPayloadHash, type AuthorityDomain, type AuthorizationGrant } from './authorization-gateway.js';
import type { ConnectorDefinition } from './connector-registry.js';

/**
 * GUB-012 Fatia 1 — ciclo de vida local, em memória, de connector grants.
 *
 * O registro guarda somente metadados e uma referência opaca (`secret_ref`); nunca recebe,
 * resolve, armazena ou devolve um segredo. Não há vault, OAuth, MCP, rede nem CLI.
 * Emissão é mudança de controle de acesso: exige confirmação humana vinculada ao hash
 * canônico da emissão. Revogação e expiração são terminais e invalidam explicitamente os
 * caches registrados (por exemplo o AuthorizationGateway) antes de retornar.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ACTION = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+){0,11}$/;
const SECRET_REF = /^[A-Za-z][A-Za-z0-9_.:/-]{0,127}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SECRET_VALUE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|Bearer\s+\S+|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|token|secret)\s*[:=]\s*\S+|https?:\/\/[^/@\s]+:[^/@\s]+@/i;
const MAX_TEXT = 512;
const MAX_SCOPES = 64;
const MAX_GRANTS = 4096;
export const MAX_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_ISSUANCE_APPROVAL_TTL_MS = 60 * 60 * 1000;

export const GRANT_REVOCATION_REASONS = [
  'operator_request', 'security_incident', 'connector_removed', 'policy_change', 'rotation',
] as const;
export type GrantRevocationReason = typeof GRANT_REVOCATION_REASONS[number];

export interface ConnectorGrantIssuance {
  readonly version: 1;
  readonly grant_id: string;
  readonly connection_id: string;
  readonly secret_ref: string;
  readonly not_before: string;
  readonly expires_at: string;
  readonly issuer: string;
  readonly audience: string;
  readonly resource: string;
  readonly provider_scopes: readonly string[];
  readonly agent_id: string;
  readonly sponsor_id: string;
  readonly domain: AuthorityDomain;
  readonly product_id: string;
  readonly tenant_id: string | null;
  readonly workspace_id: string;
  readonly department_id: string;
  readonly requested_by: string;
}

export interface GrantIssuanceApproval {
  readonly approval_id: string;
  readonly approver_type: 'human';
  readonly approved_by: string;
  readonly approved_at: string;
  readonly expires_at: string;
  readonly issuance_hash: string;
}

export type ConnectorGrantStatus = 'pending' | 'active' | 'expired' | 'revoked';

export interface ConnectorGrantRecord {
  readonly grant_id: string;
  readonly connection_id: string;
  readonly secret_ref: string;
  readonly not_before: string;
  readonly expires_at: string;
  readonly issuer: string;
  readonly audience: string;
  readonly resource: string;
  readonly provider_scopes: readonly string[];
  readonly agent_id: string;
  readonly sponsor_id: string;
  readonly domain: AuthorityDomain;
  readonly product_id: string;
  readonly tenant_id: string | null;
  readonly workspace_id: string;
  readonly department_id: string;
  readonly issuance_hash: string;
  readonly issued_at: string;
  readonly requested_by: string;
  readonly approved_by: string;
  readonly revoked_at: string | null;
  readonly revoked_by: string | null;
  readonly revocation_reason: GrantRevocationReason | null;
}

export type ConnectorGrantReason =
  | 'issued'
  | 'already_issued'
  | 'revoked'
  | 'already_revoked'
  | 'expired'
  | 'invalid_issuance'
  | 'plaintext_secret_denied'
  | 'connector_mismatch'
  | 'connector_deprecated'
  | 'workspace_mismatch'
  | 'domain_mismatch'
  | 'validity_invalid'
  | 'approval_required'
  | 'approval_invalid'
  | 'approval_expired'
  | 'self_issuance_denied'
  | 'grant_conflict'
  | 'grant_not_found'
  | 'capacity_exceeded'
  | 'invalid_revocation';

export interface ConnectorGrantResult {
  readonly ok: boolean;
  readonly reason: ConnectorGrantReason;
  readonly grant: ConnectorGrantRecord | null;
  readonly invalidation_failures: number;
  readonly audit_sequence: number;
}

export interface ConnectorGrantAuditEvent {
  readonly sequence: number;
  readonly at: string;
  readonly operation: 'issue' | 'check' | 'revoke' | 'expire';
  readonly grant_id: string | null;
  readonly connection_id: string | null;
  readonly workspace_id: string | null;
  readonly actor: string | null;
  readonly issuance_hash: string | null;
  readonly result: 'ok' | 'deny';
  readonly reason: ConnectorGrantReason;
}

export interface GrantRevocation {
  readonly grant_id: string;
  readonly revoked_by: string;
  readonly reason: GrantRevocationReason;
}

/** Recebe o ID de um grant que deixou de valer; deve descartar todo estado derivado dele. */
export type GrantInvalidationListener = (grantId: string) => void;

export interface ConnectorGrantStoreOptions {
  readonly now?: () => Date;
}

class PlaintextSecretError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && UTC_TIMESTAMP.test(value)
    && new Date(value).toISOString() === value;
}

function validText(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TEXT
    || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (SECRET_VALUE.test(value)) throw new PlaintextSecretError('Texto potencialmente sensível recusado.');
  return true;
}

function validScopes(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_SCOPES
    && value.every((item) => typeof item === 'string' && ACTION.test(item))
    && new Set(value).size === value.length;
}

const ISSUANCE_KEYS = [
  'version', 'grant_id', 'connection_id', 'secret_ref', 'not_before', 'expires_at', 'issuer',
  'audience', 'resource', 'provider_scopes', 'agent_id', 'sponsor_id', 'domain', 'product_id',
  'tenant_id', 'workspace_id', 'department_id', 'requested_by',
] as const;

const APPROVAL_KEYS = [
  'approval_id', 'approver_type', 'approved_by', 'approved_at', 'expires_at', 'issuance_hash',
] as const;

/** Valida a forma da emissão; lança PlaintextSecretError para qualquer valor com cara de segredo. */
function parseIssuance(value: unknown): ConnectorGrantIssuance {
  if (!isRecord(value) || !hasExactKeys(value, ISSUANCE_KEYS)) throw new Error('Emissão inválida.');
  if (typeof value.secret_ref === 'string' && SECRET_VALUE.test(value.secret_ref)) {
    throw new PlaintextSecretError('secret_ref contém valor em claro.');
  }
  if (value.version !== 1 || !validId(value.grant_id) || !validId(value.connection_id)
    || typeof value.secret_ref !== 'string' || !SECRET_REF.test(value.secret_ref)
    || !validTimestamp(value.not_before) || !validTimestamp(value.expires_at)
    || !validText(value.issuer) || !validText(value.audience) || !validText(value.resource)
    || !validScopes(value.provider_scopes)
    || !validId(value.agent_id) || !validId(value.sponsor_id)
    || !['tenant', 'product_master', 'gubern_owner'].includes(String(value.domain))
    || !validId(value.product_id) || !(value.tenant_id === null || validId(value.tenant_id))
    || !validId(value.workspace_id) || !validId(value.department_id) || !validId(value.requested_by)) {
    throw new Error('Emissão inválida.');
  }
  return Object.freeze({
    version: 1,
    grant_id: value.grant_id,
    connection_id: value.connection_id,
    secret_ref: value.secret_ref,
    not_before: value.not_before,
    expires_at: value.expires_at,
    issuer: value.issuer,
    audience: value.audience,
    resource: value.resource,
    provider_scopes: Object.freeze([...value.provider_scopes]),
    agent_id: value.agent_id,
    sponsor_id: value.sponsor_id,
    domain: value.domain as AuthorityDomain,
    product_id: value.product_id,
    tenant_id: value.tenant_id,
    workspace_id: value.workspace_id,
    department_id: value.department_id,
    requested_by: value.requested_by,
  });
}

function parseApproval(value: unknown): GrantIssuanceApproval {
  if (!isRecord(value) || !hasExactKeys(value, APPROVAL_KEYS)
    || !validId(value.approval_id) || value.approver_type !== 'human' || !validId(value.approved_by)
    || !validTimestamp(value.approved_at) || !validTimestamp(value.expires_at)
    || typeof value.issuance_hash !== 'string' || !/^[0-9a-f]{64}$/.test(value.issuance_hash)) {
    throw new Error('Aprovação de emissão inválida.');
  }
  return value as unknown as GrantIssuanceApproval;
}

/** Hash SHA-256 canônico da emissão; qualquer mudança de campo produz outro hash. */
export function grantIssuanceHash(issuance: ConnectorGrantIssuance): string {
  return authorizationPayloadHash(parseIssuance(issuance) as unknown as Record<string, unknown>);
}

export interface CreateGrantIssuanceApprovalInput {
  readonly issuance: ConnectorGrantIssuance;
  readonly approval_id: string;
  readonly approved_by: string;
  readonly approved_at: string;
  readonly expires_at: string;
}

/** Monta a confirmação humana vinculada ao hash exato da emissão (sem prova criptográfica de identidade). */
export function createGrantIssuanceApproval(input: CreateGrantIssuanceApprovalInput): GrantIssuanceApproval {
  return parseApproval({
    approval_id: input.approval_id,
    approver_type: 'human',
    approved_by: input.approved_by,
    approved_at: input.approved_at,
    expires_at: input.expires_at,
    issuance_hash: grantIssuanceHash(input.issuance),
  });
}

function domainCompatible(connector: ConnectorDefinition, issuance: ConnectorGrantIssuance): boolean {
  if (connector.authority_domain === 'gubern_owner') {
    return issuance.domain === 'gubern_owner' && issuance.tenant_id === null;
  }
  if (issuance.domain === 'tenant') return issuance.tenant_id !== null;
  return issuance.domain === 'product_master' && issuance.tenant_id === null;
}

function statusAt(record: ConnectorGrantRecord, nowMs: number): ConnectorGrantStatus {
  if (record.revoked_at !== null) return 'revoked';
  if (Date.parse(record.expires_at) <= nowMs) return 'expired';
  if (Date.parse(record.not_before) > nowMs) return 'pending';
  return 'active';
}

export class ConnectorGrantStore {
  readonly #now: () => Date;
  readonly #grants = new Map<string, ConnectorGrantRecord>();
  readonly #expiredNotified = new Set<string>();
  readonly #listeners: GrantInvalidationListener[] = [];
  readonly #audit: ConnectorGrantAuditEvent[] = [];

  public constructor(options: ConnectorGrantStoreOptions = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  public get auditLog(): readonly ConnectorGrantAuditEvent[] {
    return Object.freeze([...this.#audit]);
  }

  /** Registra um consumidor de invalidação (cache de decisão, sessão de conector etc.). */
  public onInvalidate(listener: GrantInvalidationListener): void {
    if (typeof listener !== 'function') throw new Error('Listener de invalidação inválido.');
    this.#listeners.push(listener);
  }

  public statusOf(grantId: string): ConnectorGrantStatus | null {
    const record = this.#grants.get(grantId);
    return record ? statusAt(record, this.#now().getTime()) : null;
  }

  public issue(issuanceInput: unknown, connector: ConnectorDefinition, approvalInput?: unknown): ConnectorGrantResult {
    return this.evaluateIssue(issuanceInput, connector, approvalInput, true);
  }

  /**
   * Avalia a emissão com as mesmas regras de `issue`, sem gravar: devolve `issued` com o registro
   * que seria criado. Usado pela camada durável, que só aplica o registro depois de persistido.
   */
  public checkIssue(issuanceInput: unknown, connector: ConnectorDefinition, approvalInput?: unknown): ConnectorGrantResult {
    return this.evaluateIssue(issuanceInput, connector, approvalInput, false);
  }

  public get(grantId: string): ConnectorGrantRecord | null {
    return this.#grants.get(grantId) ?? null;
  }

  /**
   * Aplica um grant já persistido e verificado pela camada durável. Não reavalia a aprovação
   * (que valia quando foi gravada) e não notifica consumidores. Devolve false se o ID já existe.
   */
  public restoreIssued(record: ConnectorGrantRecord): boolean {
    if (this.#grants.has(record.grant_id) || this.#grants.size >= MAX_GRANTS) return false;
    this.#grants.set(record.grant_id, Object.freeze({
      ...record,
      provider_scopes: Object.freeze([...record.provider_scopes]),
      revoked_at: null,
      revoked_by: null,
      revocation_reason: null,
    }));
    return true;
  }

  /**
   * Aplica uma revogação já persistida e notifica os consumidores (invalidação entre processos).
   * Devolve null se o grant não existe ou já estava revogado; senão, o número de falhas de listener.
   */
  public restoreRevoked(grantId: string, revokedAt: string, revokedBy: string, reason: GrantRevocationReason): number | null {
    const existing = this.#grants.get(grantId);
    if (!existing || existing.revoked_at !== null) return null;
    if (!validTimestamp(revokedAt) || !validId(revokedBy) || !(GRANT_REVOCATION_REASONS as readonly string[]).includes(reason)) {
      throw new Error('Revogação persistida inválida.');
    }
    this.#grants.set(grantId, Object.freeze({ ...existing, revoked_at: revokedAt, revoked_by: revokedBy, revocation_reason: reason }));
    return this.notify(grantId);
  }

  private evaluateIssue(issuanceInput: unknown, connector: ConnectorDefinition, approvalInput: unknown, commit: boolean): ConnectorGrantResult {
    const now = this.#now();
    const operation = commit ? 'issue' : 'check';
    let issuance: ConnectorGrantIssuance;
    try { issuance = parseIssuance(issuanceInput); }
    catch (error) {
      return this.result(operation, false, error instanceof PlaintextSecretError ? 'plaintext_secret_denied' : 'invalid_issuance', null, null, null, now);
    }
    const hash = authorizationPayloadHash(issuance as unknown as Record<string, unknown>);
    const deny = (reason: ConnectorGrantReason): ConnectorGrantResult =>
      this.result(operation, false, reason, issuance, issuance.requested_by, hash, now);

    if (connector.id !== issuance.connection_id) return deny('connector_mismatch');
    if (connector.status !== 'proposed') return deny('connector_deprecated');
    if (connector.workspace_id !== issuance.workspace_id) return deny('workspace_mismatch');
    if (!domainCompatible(connector, issuance)) return deny('domain_mismatch');

    const existing = this.#grants.get(issuance.grant_id);
    if (existing) {
      if (existing.issuance_hash !== hash) return deny('grant_conflict');
      const record = this.result(operation, true, 'already_issued', issuance, issuance.requested_by, hash, now);
      return { ...record, grant: existing };
    }

    const notBefore = Date.parse(issuance.not_before);
    const expiresAt = Date.parse(issuance.expires_at);
    if (expiresAt <= notBefore || expiresAt - notBefore > MAX_GRANT_TTL_MS || expiresAt <= now.getTime()) {
      return deny('validity_invalid');
    }

    if (approvalInput === undefined) return deny('approval_required');
    let approval: GrantIssuanceApproval;
    try { approval = parseApproval(approvalInput); }
    catch { return deny('approval_invalid'); }
    if (approval.approved_by === issuance.agent_id) return deny('self_issuance_denied');
    if (approval.issuance_hash !== hash) return deny('approval_invalid');
    const approvedAt = Date.parse(approval.approved_at);
    const approvalExpires = Date.parse(approval.expires_at);
    if (approvalExpires <= approvedAt || approvalExpires - approvedAt > MAX_ISSUANCE_APPROVAL_TTL_MS
      || approvedAt > now.getTime()) {
      return deny('approval_invalid');
    }
    if (approvalExpires <= now.getTime()) return deny('approval_expired');
    if (this.#grants.size >= MAX_GRANTS) return deny('capacity_exceeded');

    const record: ConnectorGrantRecord = Object.freeze({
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
      issued_at: now.toISOString(),
      requested_by: issuance.requested_by,
      approved_by: approval.approved_by,
      revoked_at: null,
      revoked_by: null,
      revocation_reason: null,
    });
    if (commit) this.#grants.set(record.grant_id, record);
    return { ...this.result(operation, true, 'issued', issuance, approval.approved_by, hash, now), grant: record };
  }

  /** Revogação terminal: invalida os consumidores antes de retornar; uma falha de listener não desfaz a revogação. */
  public revoke(input: unknown): ConnectorGrantResult {
    const now = this.#now();
    if (!isRecord(input) || !hasExactKeys(input, ['grant_id', 'revoked_by', 'reason'])
      || !validId(input.grant_id) || !validId(input.revoked_by)
      || !(GRANT_REVOCATION_REASONS as readonly unknown[]).includes(input.reason)) {
      return this.result('revoke', false, 'invalid_revocation', null, null, null, now);
    }
    const revocation = input as unknown as GrantRevocation;
    const existing = this.#grants.get(revocation.grant_id);
    if (!existing) {
      return this.result('revoke', false, 'grant_not_found', { grant_id: revocation.grant_id }, revocation.revoked_by, null, now);
    }
    if (existing.revoked_at !== null) {
      return { ...this.result('revoke', true, 'already_revoked', existing, revocation.revoked_by, existing.issuance_hash, now), grant: existing };
    }
    const revoked: ConnectorGrantRecord = Object.freeze({
      ...existing,
      revoked_at: now.toISOString(),
      revoked_by: revocation.revoked_by,
      revocation_reason: revocation.reason,
    });
    this.#grants.set(revoked.grant_id, revoked);
    const failures = this.notify(revoked.grant_id);
    return {
      ...this.result('revoke', true, 'revoked', revoked, revocation.revoked_by, revoked.issuance_hash, now),
      grant: revoked,
      invalidation_failures: failures,
    };
  }

  /** Remoção de conexão: revoga todos os grants ainda não revogados daquela conexão. */
  public revokeConnection(connectionId: string, revokedBy: string): readonly ConnectorGrantResult[] {
    if (!validId(connectionId) || !validId(revokedBy)) throw new Error('Conexão ou identidade inválida.');
    const targets = [...this.#grants.values()]
      .filter((record) => record.connection_id === connectionId && record.revoked_at === null)
      .map((record) => record.grant_id)
      .sort();
    return targets.map((grantId) => this.revoke({ grant_id: grantId, revoked_by: revokedBy, reason: 'connector_removed' }));
  }

  /** Expiração explícita: notifica uma única vez cada grant vencido ainda não revogado. */
  public sweepExpired(): readonly ConnectorGrantResult[] {
    const now = this.#now();
    const expired = [...this.#grants.values()]
      .filter((record) => statusAt(record, now.getTime()) === 'expired' && !this.#expiredNotified.has(record.grant_id))
      .sort((a, b) => a.grant_id.localeCompare(b.grant_id));
    return expired.map((record) => {
      this.#expiredNotified.add(record.grant_id);
      const failures = this.notify(record.grant_id);
      return {
        ...this.result('expire', true, 'expired', record, null, record.issuance_hash, now),
        grant: record,
        invalidation_failures: failures,
      };
    });
  }

  /**
   * Grants de um único workspace no formato de entrada do AuthorizationGateway. Grants expirados
   * seguem com status `active` e `expires_at` vencido, para o gateway negar com `grant_expired`.
   */
  public gatewayGrants(workspaceId: string): readonly AuthorizationGrant[] {
    if (!validId(workspaceId)) throw new Error('Workspace inválido.');
    return Object.freeze([...this.#grants.values()]
      .filter((record) => record.workspace_id === workspaceId)
      .sort((a, b) => a.grant_id.localeCompare(b.grant_id))
      .map((record): AuthorizationGrant => Object.freeze({
        grant_id: record.grant_id,
        connection_id: record.connection_id,
        secret_ref: record.secret_ref,
        status: record.revoked_at === null ? 'active' : 'revoked',
        not_before: record.not_before,
        expires_at: record.expires_at,
        issuer: record.issuer,
        audience: record.audience,
        resource: record.resource,
        provider_scopes: record.provider_scopes,
        agent_id: record.agent_id,
        sponsor_id: record.sponsor_id,
        domain: record.domain,
        product_id: record.product_id,
        tenant_id: record.tenant_id,
        workspace_id: record.workspace_id,
        department_id: record.department_id,
      })));
  }

  private notify(grantId: string): number {
    let failures = 0;
    for (const listener of this.#listeners) {
      try { listener(grantId); }
      catch { failures += 1; }
    }
    return failures;
  }

  private result(
    operation: ConnectorGrantAuditEvent['operation'],
    ok: boolean,
    reason: ConnectorGrantReason,
    subject: { readonly grant_id?: string; readonly connection_id?: string; readonly workspace_id?: string } | null,
    actor: string | null,
    issuanceHash: string | null,
    now: Date,
  ): ConnectorGrantResult {
    const sequence = this.#audit.length + 1;
    this.#audit.push(Object.freeze({
      sequence,
      at: now.toISOString(),
      operation,
      grant_id: subject?.grant_id ?? null,
      connection_id: subject?.connection_id ?? null,
      workspace_id: subject?.workspace_id ?? null,
      actor,
      issuance_hash: issuanceHash,
      result: ok ? 'ok' : 'deny',
      reason,
    }));
    return { ok, reason, grant: null, invalidation_failures: 0, audit_sequence: sequence };
  }
}
