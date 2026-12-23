import type { ApprovalReason, DurableApprovalFlow } from './approval-flow.js';
import {
  AuthorizationGateway,
  type AuthorizationAuditEvent,
  type AuthorizationDecision,
  type AuthorizationPolicy,
  type AuthorizationRequest,
  type HumanApproval,
} from './authorization-gateway.js';
import type { DurableConnectorGrantStore } from './durable-connector-grants.js';
import {
  SecretVaultError,
  UnavailableSecretVault,
  type SecretVault,
  type SecretVaultErrorReason,
} from './secret-vault.js';

/**
 * GUB-013 (AG-18, aprovação do operador em 2026-12-22) — adaptador local que conecta
 * `AuthorizationGateway` ↔ `DurableConnectorGrantStore` ↔ `SecretVault` (`FileSecretVault`).
 *
 * Ordem estrita e fail-closed (docs/61 §3):
 * 1. `grants.sync()` antes de cada decisão (ledger corrompido ou truncado falha fechado).
 * 2. Revogações sincronizadas invalidam o cache do gateway imediatamente (`onInvalidate`).
 * 3. `gateway.authorize(...)` decide sobre os grants ativos do workspace do pedido.
 * 4. Nenhuma negação toca no cofre (`vault_resolved: false`).
 * 5. Somente quando `decision.allowed === true` o segredo é resolvido num `SecretLease`
 *    com escopo exato do grant, entregue ao callback e zerado em `finally` (`dispose()`).
 */

export interface AuthorizationVaultAdapterOptions {
  readonly grants: DurableConnectorGrantStore;
  readonly vault?: SecretVault;
  readonly gateway?: AuthorizationGateway;
  /** Fluxo durável de aprovação vinculada L3/L4 (uso único via Event Ledger, ADR-0043). */
  readonly approvals?: DurableApprovalFlow;
  /** Identifica atores que são agentes (ex.: roster): agentes NUNCA podem aprovar L3/L4. */
  readonly isAgentIdentity?: (actorId: string) => boolean;
  readonly now?: () => Date;
}

export interface AuthorizeGrantInput {
  readonly policy: AuthorizationPolicy;
  readonly request: AuthorizationRequest;
  readonly approval?: HumanApproval;
}

export type AdapterApprovalReason =
  | ApprovalReason
  | 'agent_approval_forbidden'
  | 'approval_required';

export interface AuthorizedVaultExecution<T> {
  readonly allowed: boolean;
  readonly decision: AuthorizationDecision;
  readonly vault_resolved: boolean;
  readonly vault_reason: SecretVaultErrorReason | 'grant_not_active' | null;
  readonly approval_consumed: boolean;
  readonly approval_reason: AdapterApprovalReason | null;
  readonly value: T | undefined;
}

export class AuthorizationVaultAdapter {
  readonly #grants: DurableConnectorGrantStore;
  readonly #vault: SecretVault;
  readonly #gateway: AuthorizationGateway;
  readonly #approvals: DurableApprovalFlow | undefined;
  readonly #isAgentIdentity: ((actorId: string) => boolean) | undefined;

  public constructor(options: AuthorizationVaultAdapterOptions) {
    this.#grants = options.grants;
    this.#vault = options.vault ?? new UnavailableSecretVault();
    this.#gateway = options.gateway ?? new AuthorizationGateway(options.now ? { now: options.now } : {});
    this.#approvals = options.approvals;
    this.#isAgentIdentity = options.isAgentIdentity;
    this.#grants.onInvalidate((grantId) => {
      this.#gateway.revokeGrant(grantId);
    });
  }

  private isAgentApprover(approval: HumanApproval | undefined, request: AuthorizationRequest | undefined): boolean {
    if (!approval) return false;
    if (approval.approver_type !== 'human') return true;
    const approverId = approval.approved_by;
    if (typeof approverId !== 'string' || approverId.length === 0) return true;
    if (request && approverId === request.agent_id) return true;
    if (this.#isAgentIdentity?.(approverId)) return true;
    return false;
  }

  private requiresBoundApproval(request: AuthorizationRequest | undefined, approval: HumanApproval | undefined): boolean {
    return request?.risk_level === 'L3' || request?.risk_level === 'L4' || approval !== undefined;
  }

  public get auditLog(): readonly AuthorizationAuditEvent[] {
    return this.#gateway.auditLog;
  }

  /**
   * Sincroniza o registro durável de grants (invalidando revogações no cache) e avalia a decisão
   * no `AuthorizationGateway`, sem tocar no cofre.
   */
  public async authorize(input: AuthorizeGrantInput): Promise<AuthorizationDecision> {
    await this.#grants.sync();
    const workspaceId = typeof input?.request?.workspace_id === 'string'
      ? input.request.workspace_id
      : '';
    const grants = workspaceId.length > 0 ? this.#grants.gatewayGrants(workspaceId) : [];
    const effectiveApproval = this.isAgentApprover(input?.approval, input?.request)
      ? ({ ...input.approval!, approver_type: 'agent' } as unknown as HumanApproval)
      : input?.approval;
    return this.#gateway.authorize({
      version: 1,
      policy: input.policy,
      grants,
      request: input.request,
      ...(effectiveApproval !== undefined ? { approval: effectiveApproval } : {}),
    });
  }

  /**
   * Decide via gateway, consome aprovação humana vinculada (uso único em L3/L4 via
   * `DurableApprovalFlow`, nunca aprovada por agente) e, SOMENTE então, resolve o
   * `SecretLease` no cofre para o escopo exato do grant e zera o segredo em `finally`.
   */
  public async authorizeAndUseSecret<T>(
    input: AuthorizeGrantInput,
    callback: (secret: Buffer, decision: AuthorizationDecision) => T | Promise<T>,
  ): Promise<AuthorizedVaultExecution<T>> {
    const agentApproverBlocked = this.isAgentApprover(input?.approval, input?.request);
    const decision = await this.authorize(input);
    if (agentApproverBlocked) {
      return Object.freeze({
        allowed: false,
        decision,
        vault_resolved: false,
        vault_reason: null,
        approval_consumed: false,
        approval_reason: 'agent_approval_forbidden',
        value: undefined,
      });
    }
    if (!decision.allowed) {
      return Object.freeze({
        allowed: false,
        decision,
        vault_resolved: false,
        vault_reason: null,
        approval_consumed: false,
        approval_reason: null,
        value: undefined,
      });
    }

    let approvalConsumed = false;
    let approvalReason: AdapterApprovalReason | null = null;
    if (this.#approvals && this.requiresBoundApproval(input.request, input.approval)) {
      if (!input.approval) {
        return Object.freeze({
          allowed: false,
          decision,
          vault_resolved: false,
          vault_reason: null,
          approval_consumed: false,
          approval_reason: 'approval_required',
          value: undefined,
        });
      }
      const consumed = await this.#approvals.consume(input.approval.approval_id, input.approval.action_hash);
      if (!consumed.ok) {
        return Object.freeze({
          allowed: false,
          decision,
          vault_resolved: false,
          vault_reason: null,
          approval_consumed: false,
          approval_reason: consumed.reason,
          value: undefined,
        });
      }
      approvalConsumed = true;
      approvalReason = 'consumed';
    }

    const grant = this.#grants.get(input.request.grant_id);
    if (!grant
      || grant.workspace_id !== input.request.workspace_id
      || this.#grants.statusOf(grant.grant_id) !== 'active') {
      return Object.freeze({
        allowed: false,
        decision,
        vault_resolved: false,
        vault_reason: 'grant_not_active',
        approval_consumed: approvalConsumed,
        approval_reason: approvalReason,
        value: undefined,
      });
    }

    let lease;
    try {
      lease = await this.#vault.resolve(grant.secret_ref, {
        grant_id: grant.grant_id,
        connection_id: grant.connection_id,
        workspace_id: grant.workspace_id,
        domain: grant.domain,
      });
    } catch (error) {
      const reason: SecretVaultErrorReason = error instanceof SecretVaultError
        ? error.reason
        : 'vault_unavailable';
      return Object.freeze({
        allowed: false,
        decision,
        vault_resolved: false,
        vault_reason: reason,
        approval_consumed: approvalConsumed,
        approval_reason: approvalReason,
        value: undefined,
      });
    }

    try {
      const value = await lease.use((secret) => callback(secret, decision));
      return Object.freeze({
        allowed: true,
        decision,
        vault_resolved: true,
        vault_reason: null,
        approval_consumed: approvalConsumed,
        approval_reason: approvalReason,
        value,
      });
    } finally {
      lease.dispose();
    }
  }
}
