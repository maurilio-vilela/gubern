import { authorizationPayloadHash } from './authorization-gateway.js';
import type { ApproverRegistry } from './approver-signature.js';
import {
  EventConflictError,
  EventJournal,
  lateEventsSummary,
} from './control-plane-events.js';
import {
  FrameError,
  parseCompleteBody,
  parseEventsBody,
  parseHeartbeatBody,
  type CompleteBody,
} from './control-plane-frames.js';
import {
  ControlPlaneHttpServer,
  type ControlPlaneHttpRequest,
  type ControlPlaneHttpResponse,
  type ControlPlaneRouteHandler,
} from './control-plane-http-server.js';
import { ControlPlaneLeaseStore, type LeaseRecord, type LeaseRef } from './control-plane-leases.js';
import { ControlPlaneProcessLock, type ControlPlaneProcessLockOptions } from './control-plane-lock.js';
import {
  WorkerRequestAuthenticator,
  parseWorkerRequestHeaders,
} from './control-plane-request-auth.js';
import {
  SUPPORTED_WORKER_PROTOCOLS,
  WorkerLeaseDispatcher,
  type WorkerLeaseCandidate,
  type WorkerRuntimeProtocol,
} from './control-plane-worker-leases.js';
import {
  WorkerRegistry,
  type RegisteredWorker,
} from './control-plane-worker-registry.js';
import { appendLedgerEvent } from './event-ledger.js';

/**
 * GUB-016 Fatia 3 (AG-08) — rotas HTTP da API de workers v1 sobre `WorkerRegistry`,
 * `ControlPlaneLeaseStore`, `WorkerLeaseDispatcher` e `EventJournal`
 * (ADR-0041, ADR-0042, ADR-0057, docs/55 §9; implementação aprovada pelo operador em 2026-12-22).
 */

export const LATE_EVENTS_AUDIT_EVENT = 'task.runtime.late_events';

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TASK_ID = /^task_[0-9a-f-]{36}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NONCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{15,127}$/;

const LEASE_GET_ROUTE = /^\/v1\/leases\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const LEASE_ACTION_ROUTE = /^\/v1\/leases\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(heartbeat|complete|release)$/;
const LEASE_EVENTS_ROUTE = /^\/v1\/leases\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/events$/;
const WORKER_ROTATE_ROUTE = /^\/v1\/workers\/([a-z0-9][a-z0-9-]{0,62}):rotate-key$/;

const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS_PER_WINDOW = 600;
const MAX_COMPLETION_DIGESTS = 10_000;

export type CandidateProvider = (
  worker: RegisteredWorker,
) => readonly WorkerLeaseCandidate[] | Promise<readonly WorkerLeaseCandidate[]>;

export type ArtifactVerifier = (
  artifact: CompleteBody['artifact'],
  lease: LeaseRecord,
) => boolean | Promise<boolean>;

export interface ControlPlaneApiDependencies {
  readonly stateDirectory: string;
  readonly registry: WorkerRegistry;
  readonly leases: ControlPlaneLeaseStore;
  readonly journal: EventJournal;
  readonly dispatcher: WorkerLeaseDispatcher;
  readonly authenticator: WorkerRequestAuthenticator;
  readonly candidateProvider?: CandidateProvider;
  readonly verifyArtifact?: ArtifactVerifier;
  readonly now?: () => Date;
  readonly rateLimitWindowMs?: number;
  readonly maxRequestsPerWindow?: number;
}

export interface StartControlPlaneLoopbackApiOptions {
  readonly approverRegistry: ApproverRegistry;
  readonly candidateProvider?: CandidateProvider;
  readonly verifyArtifact?: ArtifactVerifier;
  readonly now?: () => Date;
  readonly lockOptions?: ControlPlaneProcessLockOptions;
  readonly rateLimitWindowMs?: number;
  readonly maxRequestsPerWindow?: number;
  readonly bootId?: string;
}

export interface ControlPlaneLoopbackInstance {
  readonly server: ControlPlaneHttpServer;
  readonly lock: ControlPlaneProcessLock;
  readonly registry: WorkerRegistry;
  readonly leases: ControlPlaneLeaseStore;
  readonly journal: EventJournal;
  readonly dispatcher: WorkerLeaseDispatcher;
  readonly authenticator: WorkerRequestAuthenticator;
  close(): Promise<void>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function parseJsonObject(raw: Buffer): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  return isPlainObject(parsed) ? parsed : null;
}

function parseReleaseBody(raw: Buffer): LeaseRef | null {
  const obj = parseJsonObject(raw);
  if (!obj || !exactKeys(obj, ['workspace_id', 'task_id', 'lease_id', 'fence'])) return null;
  if (typeof obj.workspace_id !== 'string' || !ID.test(obj.workspace_id)
    || typeof obj.task_id !== 'string' || !TASK_ID.test(obj.task_id)
    || typeof obj.lease_id !== 'string' || !UUID.test(obj.lease_id)
    || typeof obj.fence !== 'number' || !Number.isSafeInteger(obj.fence) || obj.fence < 1) {
    return null;
  }
  return {
    workspace_id: obj.workspace_id,
    task_id: obj.task_id,
    lease_id: obj.lease_id,
    fence: obj.fence,
  };
}

function parseAcquireBody(raw: Buffer): {
  readonly request_nonce: string;
  readonly supported_protocols?: readonly WorkerRuntimeProtocol[];
} | null {
  const obj = parseJsonObject(raw);
  if (!obj) return null;
  const keys = Object.keys(obj);
  if (!keys.every((k) => k === 'request_nonce' || k === 'supported_protocols')) return null;
  if (typeof obj.request_nonce !== 'string' || !NONCE_PATTERN.test(obj.request_nonce)) return null;
  if ('supported_protocols' in obj) {
    if (!Array.isArray(obj.supported_protocols) || obj.supported_protocols.length === 0
      || obj.supported_protocols.length > SUPPORTED_WORKER_PROTOCOLS.length
      || !obj.supported_protocols.every((p) => typeof p === 'string' && (SUPPORTED_WORKER_PROTOCOLS as readonly string[]).includes(p))) {
      return null;
    }
    return {
      request_nonce: obj.request_nonce,
      supported_protocols: obj.supported_protocols as readonly WorkerRuntimeProtocol[],
    };
  }
  return { request_nonce: obj.request_nonce };
}

function frameErrorResponse(err: FrameError): ControlPlaneHttpResponse {
  return {
    status: err.code === 'too_large' ? 413 : 400,
    body: { error: err.code },
  };
}

/** Constrói o handler HTTP das 8 rotas da API de workers v1 (ADR-0057 / docs/55 §9). */
export function createControlPlaneApiHandler(deps: ControlPlaneApiDependencies): ControlPlaneRouteHandler {
  const now = deps.now ?? (() => new Date());
  const rateWindowMs = deps.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxReqs = deps.maxRequestsPerWindow ?? DEFAULT_MAX_REQUESTS_PER_WINDOW;
  const rateBuckets = new Map<string, number[]>();
  const completionDigests = new Map<string, string>();

  function checkRateLimit(workerId: string): boolean {
    const nowMs = now().getTime();
    const cutoff = nowMs - rateWindowMs;
    const timestamps = rateBuckets.get(workerId) ?? [];
    const recent = timestamps.filter((t) => t > cutoff);
    if (recent.length >= maxReqs) {
      rateBuckets.set(workerId, recent);
      return false;
    }
    recent.push(nowMs);
    rateBuckets.set(workerId, recent);
    return true;
  }

  function rememberCompletion(leaseId: string, digest: string): void {
    if (completionDigests.size >= MAX_COMPLETION_DIGESTS) {
      const oldest = completionDigests.keys().next().value;
      if (oldest !== undefined) completionDigests.delete(oldest);
    }
    completionDigests.set(leaseId, digest);
  }

  return async (req: ControlPlaneHttpRequest): Promise<ControlPlaneHttpResponse> => {
    // 1. POST /v1/enroll (autenticado pelo convite assinado Ed25519 + prova de posse, não por chave ativa)
    if (req.path === '/v1/enroll') {
      if (req.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
      const body = parseJsonObject(req.rawBody);
      if (!body) return { status: 400, body: { error: 'malformed' } };
      const enrolled = await deps.registry.enroll(body);
      if (enrolled.ok) {
        return { status: 201, body: { worker: enrolled.worker } };
      }
      if (enrolled.reason === 'nonce_reused' || enrolled.reason === 'worker_already_enrolled') {
        return { status: 409, body: { error: enrolled.reason } };
      }
      if (enrolled.reason === 'malformed' || enrolled.reason === 'ttl_exceeded' || enrolled.reason === 'invalid_public_key') {
        return { status: 400, body: { error: enrolled.reason } };
      }
      return { status: 401, body: { error: enrolled.reason } };
    }

    // Demais rotas v1 exigem requisição assinada pelo worker.
    const isAcquire = req.path === '/v1/leases:acquire';
    const leaseGetMatch = LEASE_GET_ROUTE.exec(req.path);
    const leaseActionMatch = LEASE_ACTION_ROUTE.exec(req.path);
    const leaseEventsMatch = LEASE_EVENTS_ROUTE.exec(req.path);
    const rotateMatch = WORKER_ROTATE_ROUTE.exec(req.path);

    if (!isAcquire && !leaseGetMatch && !leaseActionMatch && !leaseEventsMatch && !rotateMatch) {
      return { status: 404, body: { error: 'not_found' } };
    }

    const headers = parseWorkerRequestHeaders(req.headers);
    if (!headers) return { status: 401, body: { error: 'missing_auth_headers' } };

    const auth = await deps.authenticator.verifySynced({
      method: req.method,
      path: req.path,
      body: req.rawBody,
      ...headers,
    });
    if (!auth.ok) {
      if (auth.reason === 'body_too_large') return { status: 413, body: { error: 'body_too_large' } };
      if (auth.reason === 'nonce_cache_full') return { status: 429, body: { error: 'rate_limited' } };
      return { status: 401, body: { error: auth.reason } };
    }
    if (!checkRateLimit(auth.worker.worker_id)) {
      return { status: 429, body: { error: 'rate_limited' } };
    }

    // 2. POST /v1/leases:acquire
    if (isAcquire) {
      if (req.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
      const parsed = parseAcquireBody(req.rawBody);
      if (!parsed) return { status: 400, body: { error: 'malformed' } };
      const candidates = deps.candidateProvider ? await deps.candidateProvider(auth.worker) : [];
      const acquired = await deps.dispatcher.acquireLease({
        worker_id: auth.worker.worker_id,
        request_nonce: parsed.request_nonce,
        candidates,
        ...(parsed.supported_protocols ? { supported_protocols: parsed.supported_protocols } : {}),
      });
      if (acquired.ok) return { status: 200, body: { lease: acquired.lease } };
      if (acquired.reason === 'worker_revoked') return { status: 401, body: { error: 'worker_revoked' } };
      return { status: 200, body: { lease: null, reason: acquired.reason } };
    }

    // 3. GET /v1/leases/{id}
    if (leaseGetMatch) {
      if (req.method !== 'GET') return { status: 405, body: { error: 'method_not_allowed' } };
      const leaseId = leaseGetMatch[1]!;
      const lease = await deps.leases.findByLeaseId(leaseId);
      if (!lease || lease.worker_id !== auth.worker.worker_id) {
        return { status: 404, body: { error: 'not_found' } };
      }
      const lastSeq = await deps.journal.recordedThrough(lease.session_id);
      return { status: 200, body: { lease, last_seq: lastSeq } };
    }

    // 4. POST /v1/leases/{id}/events
    if (leaseEventsMatch) {
      if (req.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
      const leaseId = leaseEventsMatch[1]!;
      let body;
      try {
        body = parseEventsBody(req.rawBody);
      } catch (err) {
        if (err instanceof FrameError) return frameErrorResponse(err);
        return { status: 400, body: { error: 'malformed' } };
      }
      if (body.lease_id !== leaseId) return { status: 400, body: { error: 'lease_id_mismatch' } };

      const current = await deps.leases.current(body.workspace_id, body.task_id);
      const byId = current?.lease_id === leaseId ? current : await deps.leases.findByLeaseId(leaseId);
      const owned = (current && current.worker_id === auth.worker.worker_id)
        || (byId && byId.worker_id === auth.worker.worker_id);
      if (!owned) return { status: 404, body: { error: 'not_found' } };

      const leaseAuth = await deps.dispatcher.authorizeWorkerLease(auth.worker.worker_id, body);
      if (leaseAuth.ok && leaseAuth.lease) {
        try {
          const appended = await deps.journal.append(leaseAuth.lease.session_id, body.frames);
          return {
            status: 200,
            body: {
              ack_seq: appended.recorded_through,
              appended: appended.appended,
              duplicates: appended.duplicates,
              beyond_gap: appended.beyond_gap,
            },
          };
        } catch (err) {
          if (err instanceof EventConflictError) {
            return { status: 409, body: { error: 'conflict', conflict_seq: err.seq } };
          }
          return { status: 500, body: { error: 'internal_error' } };
        }
      }

      if (leaseAuth.reason === 'fenced') {
        const summary = lateEventsSummary(body.frames);
        await appendLedgerEvent(deps.stateDirectory, {
          event_type: LATE_EVENTS_AUDIT_EVENT,
          workspace_id: body.workspace_id,
          actor_type: 'system',
          actor_id: auth.worker.worker_id,
          occurred_at: now().toISOString(),
          payload: {
            task_id: body.task_id,
            lease_id: body.lease_id,
            fence: body.fence,
            worker_id: auth.worker.worker_id,
            late_count: summary.count,
            late_sha256: summary.sha256,
          },
        });
        return {
          status: 409,
          body: {
            error: 'fenced',
            late_events_recorded: true,
            late_count: summary.count,
            late_sha256: summary.sha256,
          },
        };
      }
      return { status: 404, body: { error: 'not_found' } };
    }

    // 5. POST /v1/leases/{id}:heartbeat | :complete | :release
    if (leaseActionMatch) {
      if (req.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
      const leaseId = leaseActionMatch[1]!;
      const action = leaseActionMatch[2]!;

      if (action === 'heartbeat') {
        let body;
        try {
          body = parseHeartbeatBody(req.rawBody);
        } catch (err) {
          if (err instanceof FrameError) return frameErrorResponse(err);
          return { status: 400, body: { error: 'malformed' } };
        }
        if (body.lease_id !== leaseId) return { status: 400, body: { error: 'lease_id_mismatch' } };
        const current = await deps.leases.current(body.workspace_id, body.task_id);
        if (!current || current.worker_id !== auth.worker.worker_id) {
          return { status: 404, body: { error: 'not_found' } };
        }
        const hb = await deps.leases.heartbeat(body);
        if (hb.ok) return { status: 200, body: { lease: hb.lease } };
        if (hb.reason === 'not_found') return { status: 404, body: { error: 'not_found' } };
        return { status: 409, body: { error: hb.reason } };
      }

      if (action === 'complete') {
        let body;
        try {
          body = parseCompleteBody(req.rawBody);
        } catch (err) {
          if (err instanceof FrameError) return frameErrorResponse(err);
          return { status: 400, body: { error: 'malformed' } };
        }
        if (body.lease_id !== leaseId) return { status: 400, body: { error: 'lease_id_mismatch' } };
        const current = await deps.leases.current(body.workspace_id, body.task_id);
        if (!current || current.worker_id !== auth.worker.worker_id) {
          return { status: 404, body: { error: 'not_found' } };
        }
        const digest = authorizationPayloadHash({
          last_seq: body.last_seq,
          result: body.result,
          artifact: body.artifact,
        });
        if (current.state === 'completed' && current.lease_id === body.lease_id && current.fence === body.fence) {
          const prior = completionDigests.get(body.lease_id);
          if (prior === digest) return { status: 200, body: { lease: current, idempotent: true } };
          return { status: 409, body: { error: 'conflict' } };
        }
        if (deps.verifyArtifact) {
          const okArtifact = await deps.verifyArtifact(body.artifact, current);
          if (!okArtifact) return { status: 400, body: { error: 'artifact_hash_mismatch' } };
        }
        const completed = await deps.leases.complete(body);
        if (completed.ok) {
          rememberCompletion(body.lease_id, digest);
          return { status: 200, body: { lease: completed.lease, idempotent: false } };
        }
        return { status: 409, body: { error: completed.reason } };
      }

      // action === 'release'
      const ref = parseReleaseBody(req.rawBody);
      if (!ref) return { status: 400, body: { error: 'malformed' } };
      if (ref.lease_id !== leaseId) return { status: 400, body: { error: 'lease_id_mismatch' } };
      const current = await deps.leases.current(ref.workspace_id, ref.task_id);
      if (!current || current.worker_id !== auth.worker.worker_id) {
        return { status: 404, body: { error: 'not_found' } };
      }
      const released = await deps.leases.release(ref);
      if (released.ok) return { status: 200, body: { lease: released.lease } };
      return { status: 409, body: { error: released.reason } };
    }

    // 6. POST /v1/workers/{id}:rotate-key
    if (rotateMatch) {
      if (req.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
      const targetWorkerId = rotateMatch[1]!;
      if (targetWorkerId !== auth.worker.worker_id) {
        return { status: 403, body: { error: 'worker_mismatch' } };
      }
      const body = parseJsonObject(req.rawBody);
      if (!body || body.worker_id !== targetWorkerId || body.previous_key_id !== auth.key_id) {
        return { status: 400, body: { error: 'malformed' } };
      }
      const rotated = await deps.registry.rotateKey(body);
      if (rotated.ok) return { status: 200, body: { worker: rotated.worker } };
      if (rotated.reason === 'nonce_reused' || rotated.reason === 'key_id_reused' || rotated.reason === 'key_not_active') {
        return { status: 409, body: { error: rotated.reason } };
      }
      if (rotated.reason === 'rotation_signature_invalid' || rotated.reason === 'proof_invalid' || rotated.reason === 'worker_revoked') {
        return { status: 401, body: { error: rotated.reason } };
      }
      return { status: 400, body: { error: rotated.reason } };
    }

    return { status: 404, body: { error: 'not_found' } };
  };
}

/**
 * Sobe a instância completa do Control Plane em loopback (`127.0.0.1:0`) adquirindo o lock ADR-0052
 * antes de abrir stores ou socket.
 */
export async function startControlPlaneLoopbackApi(
  stateDirectory: string,
  options: StartControlPlaneLoopbackApiOptions,
): Promise<ControlPlaneLoopbackInstance> {
  const now = options.now ?? (() => new Date());
  const lock = await ControlPlaneProcessLock.acquire(stateDirectory, options.lockOptions);
  try {
    const leases = await ControlPlaneLeaseStore.open(stateDirectory, {
      now: () => now().getTime(),
      processLock: lock,
    });
    if (options.bootId) {
      await leases.recoverAfterBoot(options.bootId);
    }
    const journal = await EventJournal.open(stateDirectory, { processLock: lock });
    const registry = await WorkerRegistry.open(stateDirectory, {
      approverRegistry: options.approverRegistry,
      now,
      processLock: lock,
    });
    const dispatcher = new WorkerLeaseDispatcher(registry, leases);
    const authenticator = new WorkerRequestAuthenticator(registry, { now });
    const handler = createControlPlaneApiHandler({
      stateDirectory,
      registry,
      leases,
      journal,
      dispatcher,
      authenticator,
      ...(options.candidateProvider ? { candidateProvider: options.candidateProvider } : {}),
      ...(options.verifyArtifact ? { verifyArtifact: options.verifyArtifact } : {}),
      now,
      ...(options.rateLimitWindowMs !== undefined ? { rateLimitWindowMs: options.rateLimitWindowMs } : {}),
      ...(options.maxRequestsPerWindow !== undefined ? { maxRequestsPerWindow: options.maxRequestsPerWindow } : {}),
    });
    const server = await ControlPlaneHttpServer.start(stateDirectory, {
      processLock: lock,
      releaseLockOnClose: true,
      handler,
    });
    return {
      server,
      lock,
      registry,
      leases,
      journal,
      dispatcher,
      authenticator,
      async close(): Promise<void> {
        dispatcher.dispose();
        await server.close();
      },
    };
  } catch (error) {
    await lock.release().catch(() => undefined);
    throw error;
  }
}
