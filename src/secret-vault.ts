import { inspect } from 'node:util';
import type { AuthorityDomain } from './authorization-gateway.js';
import type { ConnectorGrantRecord, ConnectorGrantStatus } from './connector-grants.js';

/**
 * GUB-012 Fatia 2 — interface de vault para `secret_ref`.
 *
 * O `secret_ref` só é resolvido no ponto de execução, depois de um `sync()` do registro durável,
 * para um grant ativo do mesmo workspace. O valor nunca é devolvido como string: fica num
 * `SecretLease` que só o entrega dentro de `use()`, se apresenta como `[redacted]` em JSON,
 * `String()` e `inspect`, e é zerado em `dispose()`. O cofre cifrado real (ADR-0004) é outra
 * fatia; o padrão aqui é `UnavailableSecretVault`, que falha fechado.
 */

const SECRET_REF = /^[A-Za-z][A-Za-z0-9_.:/-]{0,127}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const REDACTED = '[redacted]';

export type SecretVaultErrorReason =
  | 'vault_unavailable'
  | 'invalid_ref'
  | 'ref_not_found'
  | 'scope_denied'
  | 'grant_not_found'
  | 'grant_inactive'
  | 'lease_disposed';

export class SecretVaultError extends Error {
  public readonly reason: SecretVaultErrorReason;

  public constructor(reason: SecretVaultErrorReason) {
    super('Vault: ' + reason);
    this.reason = reason;
  }
}

export interface SecretScope {
  readonly grant_id: string;
  readonly connection_id: string;
  readonly workspace_id: string;
  readonly domain: AuthorityDomain;
}

export class SecretLease {
  public readonly ref: string;
  #value: Buffer | null;

  public constructor(ref: string, value: Buffer) {
    this.ref = ref;
    this.#value = Buffer.from(value);
  }

  public get disposed(): boolean {
    return this.#value === null;
  }

  /** Entrega o valor só dentro do callback; quem usa não deve copiá-lo para fora. */
  public async use<T>(fn: (value: Buffer) => T | Promise<T>): Promise<T> {
    if (this.#value === null) throw new SecretVaultError('lease_disposed');
    return fn(this.#value);
  }

  public dispose(): void {
    if (this.#value !== null) {
      this.#value.fill(0);
      this.#value = null;
    }
  }

  public toJSON(): { readonly ref: string; readonly value: string } {
    return { ref: this.ref, value: REDACTED };
  }

  public toString(): string {
    return REDACTED;
  }

  public [inspect.custom](): string {
    return `SecretLease(${this.ref}, ${REDACTED})`;
  }
}

export interface SecretVault {
  resolve(ref: string, scope: SecretScope): Promise<SecretLease>;
}

/** Padrão enquanto não houver cofre configurado: nenhuma resolução é possível. */
export class UnavailableSecretVault implements SecretVault {
  public async resolve(): Promise<SecretLease> {
    throw new SecretVaultError('vault_unavailable');
  }
}

interface MemoryEntry {
  readonly value: Buffer;
  readonly workspace_id: string;
  readonly domain: AuthorityDomain;
}

/** Vault em memória, para testes e fixtures locais; cada referência fica presa a um workspace e domínio. */
export class InMemorySecretVault implements SecretVault {
  readonly #entries = new Map<string, MemoryEntry>();

  public put(ref: string, value: Buffer, workspaceId: string, domain: AuthorityDomain): void {
    if (!SECRET_REF.test(ref) || !ID.test(workspaceId)) throw new SecretVaultError('invalid_ref');
    this.#entries.set(ref, Object.freeze({ value: Buffer.from(value), workspace_id: workspaceId, domain }));
  }

  public async resolve(ref: string, scope: SecretScope): Promise<SecretLease> {
    if (typeof ref !== 'string' || !SECRET_REF.test(ref)) throw new SecretVaultError('invalid_ref');
    const entry = this.#entries.get(ref);
    if (!entry) throw new SecretVaultError('ref_not_found');
    if (entry.workspace_id !== scope.workspace_id || entry.domain !== scope.domain) throw new SecretVaultError('scope_denied');
    return new SecretLease(ref, entry.value);
  }
}

/** O mínimo do registro durável de que a resolução precisa. */
export interface GrantSource {
  sync(): Promise<unknown>;
  get(grantId: string): ConnectorGrantRecord | null;
  statusOf(grantId: string): ConnectorGrantStatus | null;
}

/**
 * Resolve o segredo de um grant no ponto de execução: sincroniza o registro (revogações de
 * outros processos), exige grant ativo do mesmo workspace e só então consulta o vault.
 */
export async function resolveGrantSecret(
  grants: GrantSource,
  vault: SecretVault,
  grantId: string,
  workspaceId: string,
): Promise<SecretLease> {
  if (!ID.test(grantId) || !ID.test(workspaceId)) throw new SecretVaultError('invalid_ref');
  await grants.sync();
  const record = grants.get(grantId);
  if (!record) throw new SecretVaultError('grant_not_found');
  if (record.workspace_id !== workspaceId) throw new SecretVaultError('scope_denied');
  if (grants.statusOf(grantId) !== 'active') throw new SecretVaultError('grant_inactive');
  return vault.resolve(record.secret_ref, {
    grant_id: record.grant_id,
    connection_id: record.connection_id,
    workspace_id: record.workspace_id,
    domain: record.domain,
  });
}
