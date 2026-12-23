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
  readonly now?: () => Date;
}

export interface AuthorizeGrantInput {
  readonly policy: AuthorizationPolicy;
  readonly request: AuthorizationRequest;
  readonly approval?: HumanApproval;
}

export interface AuthorizedVaultExecution<T> {
  readonly allowed: boolean;
  readonly decision: AuthorizationDecision;
  readonly vault_resolved: boolean;
  readonly vault_reason: SecretVaultErrorReason | 'grant_not_active' | null;
  readonly value: T | undefined;
}

export class AuthorizationVaultAdapter {
  readonly #grants: DurableConnectorGrantStore;
  readonly #vault: SecretVault;
  readonly #gateway: AuthorizationGateway;

  public constructor(options: AuthorizationVaultAdapterOptions) {
    this.#grants = options.grants;
    this.#vault = options.vault ?? new UnavailableSecretVault();
    this.#gateway = options.gateway ?? new AuthorizationGateway(options.now ? { now: options.now } : {});
    this.#grants.onInvalidate((grantId) => {
      this.#gateway.revokeGrant(grantId);
    });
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
    return this.#gateway.authorize({
      version: 1,
      policy: input.policy,
      grants,
      request: input.request,
      ...(input.approval !== undefined ? { approval: input.approval } : {}),
    });
  }

  /**
   * Decide via gateway e, SOMENTE quando autorizado (`allowed: true`), resolve o `SecretLease` no
   * cofre para o escopo exato do grant, executa `callback` e zera o segredo em `finally`.
   */
  public async authorizeAndUseSecret<T>(
    input: AuthorizeGrantInput,
    callback: (secret: Buffer, decision: AuthorizationDecision) => T | Promise<T>,
  ): Promise<AuthorizedVaultExecution<T>> {
    const decision = await this.authorize(input);
    if (!decision.allowed) {
      return Object.freeze({
        allowed: false,
        decision,
        vault_resolved: false,
        vault_reason: null,
        value: undefined,
      });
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
        value,
      });
    } finally {
      lease.dispose();
    }
  }
}
