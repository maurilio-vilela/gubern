import type { AuthorityDomain } from './authorization-gateway.js';
import {
  ControlPlaneLeaseStore,
  type LeaseDenial,
  type LeaseRecord,
  type LeaseRef,
} from './control-plane-leases.js';
import {
  WorkerRegistry,
  type RegisteredWorker,
  type WorkerMutationReason,
  type WorkerRevokeInput,
} from './control-plane-worker-registry.js';

/**
 * GUB-016 Fatia 2b (AG-04) — compatibilidade worker × lease e expiração imediata na revogação
 * (ADR-0041, docs/55 §4, §6.1, §6.4, §9, §12 A3/A9; implementação aprovada pelo operador em 2026-12-22).
 *
 * Liga `WorkerRegistry` a `ControlPlaneLeaseStore` sem alterar a semântica de fencing/TTL/carência
 * do lease store:
 * - A3: só concede lease a worker ativo e compatível em domínio (`gubern_owner` nunca cruza com
 *   `tenant`/`product_master`), workspace, perfil de runtime, protocolo suportado, elegibilidade da
 *   tarefa, orçamento/quota e `max_concurrent_leases` (serializado por worker).
 * - §9: idempotência por `(worker_id, request_nonce)` devolve o mesmo lease ativo sem cunhar novo fence.
 * - F9: lease de outro worker devolve `not_found` sem revelar existência.
 * - A9: revogação do worker (local ou observada via `sync()`) expira imediatamente seus leases ativos.
 */

export const SUPPORTED_WORKER_PROTOCOLS = ['gubern.runtime.v1', 'gubern.runtime.v2'] as const;
export type WorkerRuntimeProtocol = (typeof SUPPORTED_WORKER_PROTOCOLS)[number];

const NONCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{15,127}$/;
const WORKER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_IDEMPOTENCY_ENTRIES = 10_000;

export interface WorkerLeaseCandidate {
  readonly workspace_id: string;
  readonly task_id: string;
  readonly authority_domain: AuthorityDomain;
  readonly runtime_profile: string;
  readonly protocol_version: WorkerRuntimeProtocol;
  readonly task_status: string;
  readonly eligible: boolean;
  readonly local_execution_active: boolean;
  readonly budget_allowed: boolean;
  readonly quota_allowed: boolean;
  readonly session_id: string;
  readonly dispatch_id: string;
  readonly attempt_number: number;
  readonly effect_scope: string;
  readonly ttl_ms?: number;
}

export type WorkerCompatibilityDenial =
  | 'worker_unknown'
  | 'worker_revoked'
  | 'task_not_eligible'
  | 'local_execution_active'
  | 'domain_mismatch'
  | 'workspace_not_allowed'
  | 'profile_not_allowed'
  | 'protocol_unsupported'
  | 'budget_or_quota_denied'
  | 'concurrency_limit_reached';

export type WorkerCompatibilityResult =
  | { readonly compatible: true; readonly reason: 'compatible' }
  | { readonly compatible: false; readonly reason: WorkerCompatibilityDenial };

export interface AcquireWorkerLeaseInput {
  readonly worker_id: string;
  readonly request_nonce: string;
  readonly candidates: readonly WorkerLeaseCandidate[];
  readonly supported_protocols?: readonly WorkerRuntimeProtocol[];
}

export type AcquireWorkerLeaseReason =
  | 'granted'
  | 'no_compatible_work'
  | 'invalid'
  | WorkerCompatibilityDenial
  | LeaseDenial;

export interface AcquireWorkerLeaseResult {
  readonly ok: boolean;
  readonly reason: AcquireWorkerLeaseReason;
  readonly lease: LeaseRecord | null;
  readonly expired_previous: LeaseRecord | null;
}

export interface AuthorizeWorkerLeaseResult {
  readonly ok: boolean;
  readonly reason: 'authorized' | 'worker_unknown' | 'worker_revoked' | LeaseDenial;
  readonly lease: LeaseRecord | null;
}

export interface RevokeWorkerResult {
  readonly ok: boolean;
  readonly reason: WorkerMutationReason;
  readonly worker: RegisteredWorker | null;
  readonly expired_leases: readonly LeaseRecord[];
}

export interface WorkerLeaseDispatcherOptions {
  /** Verificação opcional adicional de orçamento/quota no momento da concessão (ex.: OwnerQuotaGate). */
  readonly quotaCheck?: (candidate: WorkerLeaseCandidate, worker: RegisteredWorker) => boolean | Promise<boolean>;
}

/**
 * Avaliação pura e fail-closed de compatibilidade worker × tarefa candidata (docs/55 §6.1, A3).
 */
export function evaluateWorkerLeaseCompatibility(
  worker: RegisteredWorker | null,
  candidate: WorkerLeaseCandidate,
  activeWorkerLeaseCount: number,
  workerSupportedProtocols: readonly string[] = SUPPORTED_WORKER_PROTOCOLS,
): WorkerCompatibilityResult {
  if (!worker) return Object.freeze({ compatible: false, reason: 'worker_unknown' });
  if (worker.status !== 'active') return Object.freeze({ compatible: false, reason: 'worker_revoked' });
  if (!Number.isSafeInteger(activeWorkerLeaseCount) || activeWorkerLeaseCount < 0) {
    return Object.freeze({ compatible: false, reason: 'concurrency_limit_reached' });
  }
  if (activeWorkerLeaseCount >= worker.max_concurrent_leases) {
    return Object.freeze({ compatible: false, reason: 'concurrency_limit_reached' });
  }
  if (candidate.task_status !== 'queued' || candidate.eligible !== true) {
    return Object.freeze({ compatible: false, reason: 'task_not_eligible' });
  }
  if (candidate.local_execution_active) {
    return Object.freeze({ compatible: false, reason: 'local_execution_active' });
  }
  // Isolamento rígido de domínio: gubern_owner, tenant e product_master nunca se cruzam.
  if (candidate.authority_domain !== worker.authority_domain) {
    return Object.freeze({ compatible: false, reason: 'domain_mismatch' });
  }
  if (!worker.allowed_workspaces.includes(candidate.workspace_id)) {
    return Object.freeze({ compatible: false, reason: 'workspace_not_allowed' });
  }
  if (!worker.allowed_runtime_profiles.includes(candidate.runtime_profile)) {
    return Object.freeze({ compatible: false, reason: 'profile_not_allowed' });
  }
  if (!(SUPPORTED_WORKER_PROTOCOLS as readonly string[]).includes(candidate.protocol_version)
    || !workerSupportedProtocols.includes(candidate.protocol_version)) {
    return Object.freeze({ compatible: false, reason: 'protocol_unsupported' });
  }
  if (!candidate.budget_allowed || !candidate.quota_allowed) {
    return Object.freeze({ compatible: false, reason: 'budget_or_quota_denied' });
  }
  return Object.freeze({ compatible: true, reason: 'compatible' });
}

export class WorkerLeaseDispatcher {
  readonly #registry: WorkerRegistry;
  readonly #leases: ControlPlaneLeaseStore;
  readonly #quotaCheck: WorkerLeaseDispatcherOptions['quotaCheck'];
  readonly #workerQueues = new Map<string, Promise<unknown>>();
  readonly #idempotency = new Map<string, { readonly workspace_id: string; readonly task_id: string; readonly lease_id: string }>();
  readonly #lastRevocationExpired = new Map<string, readonly LeaseRecord[]>();
  readonly #unsubscribe: () => void;

  public constructor(
    registry: WorkerRegistry,
    leases: ControlPlaneLeaseStore,
    options: WorkerLeaseDispatcherOptions = {},
  ) {
    this.#registry = registry;
    this.#leases = leases;
    this.#quotaCheck = options.quotaCheck;
    this.#unsubscribe = this.#registry.onRevoked(async (workerId) => {
      const expired = await this.#leases.expireWorkerLeases(workerId);
      this.#lastRevocationExpired.set(workerId, expired);
    });
  }

  public dispose(): void {
    this.#unsubscribe();
  }

  /**
   * Concede no máximo um lease compatível ao worker, serializado por worker para respeitar
   * `max_concurrent_leases` mesmo sob chamadas concorrentes. Repetir `request_nonce` devolve o
   * mesmo lease ainda ativo sem cunhar novo fence.
   */
  public acquireLease(input: AcquireWorkerLeaseInput): Promise<AcquireWorkerLeaseResult> {
    if (!WORKER_ID.test(input.worker_id) || !NONCE_PATTERN.test(input.request_nonce)
      || !Array.isArray(input.candidates)) {
      return Promise.resolve(Object.freeze({ ok: false, reason: 'invalid', lease: null, expired_previous: null }));
    }
    return this.serializeWorker(input.worker_id, async () => {
      await this.#registry.sync();
      const worker = this.#registry.getWorker(input.worker_id);
      if (!worker) {
        return Object.freeze({ ok: false, reason: 'worker_unknown', lease: null, expired_previous: null });
      }
      if (worker.status !== 'active') {
        await this.#leases.expireWorkerLeases(worker.worker_id);
        return Object.freeze({ ok: false, reason: 'worker_revoked', lease: null, expired_previous: null });
      }

      const idempKey = `${worker.worker_id}\0${input.request_nonce}`;
      const prior = this.#idempotency.get(idempKey);
      if (prior) {
        const existing = await this.#leases.current(prior.workspace_id, prior.task_id);
        if (existing && existing.lease_id === prior.lease_id && existing.worker_id === worker.worker_id
          && existing.state === 'active') {
          return Object.freeze({ ok: true, reason: 'granted', lease: existing, expired_previous: null });
        }
      }

      const activeLeases = await this.#leases.listActive(worker.worker_id);
      if (activeLeases.length >= worker.max_concurrent_leases) {
        return Object.freeze({ ok: false, reason: 'concurrency_limit_reached', lease: null, expired_previous: null });
      }

      const supported = input.supported_protocols ?? SUPPORTED_WORKER_PROTOCOLS;
      let lastDenial: AcquireWorkerLeaseReason = 'no_compatible_work';

      for (const candidate of input.candidates) {
        const compat = evaluateWorkerLeaseCompatibility(worker, candidate, activeLeases.length, supported);
        if (!compat.compatible) {
          lastDenial = compat.reason;
          continue;
        }
        if (this.#quotaCheck) {
          const allowed = await this.#quotaCheck(candidate, worker);
          if (!allowed) {
            lastDenial = 'budget_or_quota_denied';
            continue;
          }
        }
        const granted = await this.#leases.grant({
          workspace_id: candidate.workspace_id,
          task_id: candidate.task_id,
          worker_id: worker.worker_id,
          session_id: candidate.session_id,
          dispatch_id: candidate.dispatch_id,
          attempt_number: candidate.attempt_number,
          effect_scope: candidate.effect_scope,
          ...(candidate.ttl_ms !== undefined ? { ttl_ms: candidate.ttl_ms } : {}),
        });
        if (!granted.ok) {
          lastDenial = granted.reason;
          continue;
        }
        if (this.#idempotency.size >= MAX_IDEMPOTENCY_ENTRIES) {
          const oldest = this.#idempotency.keys().next().value;
          if (oldest !== undefined) this.#idempotency.delete(oldest);
        }
        this.#idempotency.set(idempKey, {
          workspace_id: granted.lease.workspace_id,
          task_id: granted.lease.task_id,
          lease_id: granted.lease.lease_id,
        });
        return Object.freeze({
          ok: true,
          reason: 'granted',
          lease: granted.lease,
          expired_previous: granted.expired_previous,
        });
      }

      return Object.freeze({ ok: false, reason: lastDenial, lease: null, expired_previous: null });
    });
  }

  /**
   * Confere que o worker está ativo e detém o lease+fence informado.
   * Lease pertencente a outro worker devolve `not_found` sem revelar existência (docs/55 §9, F9).
   */
  public async authorizeWorkerLease(workerId: string, ref: LeaseRef): Promise<AuthorizeWorkerLeaseResult> {
    if (!WORKER_ID.test(workerId)) {
      return Object.freeze({ ok: false, reason: 'invalid', lease: null });
    }
    await this.#registry.sync();
    const worker = this.#registry.getWorker(workerId);
    if (!worker) return Object.freeze({ ok: false, reason: 'worker_unknown', lease: null });
    if (worker.status !== 'active') {
      await this.#leases.expireWorkerLeases(workerId);
      return Object.freeze({ ok: false, reason: 'worker_revoked', lease: null });
    }
    const auth = await this.#leases.authorize(ref);
    if (!auth.ok) return Object.freeze({ ok: false, reason: auth.reason, lease: null });
    if (auth.lease.worker_id !== workerId) {
      return Object.freeze({ ok: false, reason: 'not_found', lease: null });
    }
    return Object.freeze({ ok: true, reason: 'authorized', lease: auth.lease });
  }

  /**
   * Revoga o worker no Event Ledger e expira imediatamente todos os seus leases ativos (A9, F8).
   */
  public async revokeWorkerAndExpireLeases(input: WorkerRevokeInput): Promise<RevokeWorkerResult> {
    this.#lastRevocationExpired.delete(input.worker_id);
    const revoked = await this.#registry.revoke(input);
    if (!revoked.ok) {
      return Object.freeze({
        ok: false,
        reason: revoked.reason,
        worker: revoked.worker,
        expired_leases: Object.freeze([]),
      });
    }
    const fromListener = this.#lastRevocationExpired.get(input.worker_id) ?? [];
    this.#lastRevocationExpired.delete(input.worker_id);
    const remaining = await this.#leases.expireWorkerLeases(input.worker_id);
    const combined = [...fromListener, ...remaining];
    return Object.freeze({
      ok: true,
      reason: 'ok',
      worker: revoked.worker,
      expired_leases: Object.freeze(combined),
    });
  }

  private serializeWorker<T>(workerId: string, step: () => Promise<T>): Promise<T> {
    const previous = this.#workerQueues.get(workerId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(step);
    const tail = run.catch(() => undefined);
    this.#workerQueues.set(workerId, tail);
    void tail.then(() => { if (this.#workerQueues.get(workerId) === tail) this.#workerQueues.delete(workerId); });
    return run;
  }
}
