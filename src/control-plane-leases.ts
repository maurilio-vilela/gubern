import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import type { ControlPlaneProcessLock } from './control-plane-lock.js';

/**
 * GUB-016 Fatia 2 — leases fenceados do Control Plane (ADR-0041, docs/55 §6).
 *
 * Um arquivo por tarefa guarda o último `fence` emitido e o lease corrente. O `fence` só cresce e é
 * gravado (fsync + rename + fsync do diretório) antes de o lease ser devolvido. Prazos são do
 * relógio do CP; o worker recebe só durações. Renovação só antes do prazo; a expiração só é
 * declarada depois de `prazo + carência`. O CP é o único escritor (ADR-0041): as operações sobre a
 * mesma tarefa são serializadas neste processo.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TASK_ID = /^task_[0-9a-f-]{36}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const LEASE_DIR = join('control-plane', 'leases');
const MAX_FILE_BYTES = 64 * 1024;

export const DEFAULT_LEASE_TTL_MS = 30_000;
export const MIN_LEASE_TTL_MS = 3_000;
export const MAX_LEASE_TTL_MS = 300_000;

export type LeaseState = 'active' | 'expired' | 'released' | 'completed';

export interface LeaseRecord {
  readonly lease_id: string;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly worker_id: string;
  readonly session_id: string;
  readonly dispatch_id: string;
  readonly attempt_number: number;
  readonly effect_scope: string;
  readonly fence: number;
  readonly ttl_ms: number;
  readonly heartbeat_interval_ms: number;
  readonly grace_ms: number;
  readonly granted_at: string;
  /** Prazo no relógio do CP (ms desde a época). */
  readonly deadline_ms: number;
  readonly state: LeaseState;
  readonly ended_at: string | null;
  readonly ended_reason: 'lease_expired' | 'released' | 'completed' | null;
  readonly cancel_requested: boolean;
  /** Boot do CP que já aplicou o acréscimo de reinício a este lease. */
  readonly boot_id: string | null;
}

interface TaskLeaseFile {
  readonly schema_version: 1;
  readonly workspace_id: string;
  readonly task_id: string;
  readonly last_fence: number;
  readonly current: LeaseRecord | null;
}

export interface LeaseGrantInput {
  readonly workspace_id: string;
  readonly task_id: string;
  readonly worker_id: string;
  readonly session_id: string;
  readonly dispatch_id: string;
  readonly attempt_number: number;
  readonly effect_scope: string;
  readonly ttl_ms?: number;
}

export interface LeaseRef {
  readonly workspace_id: string;
  readonly task_id: string;
  readonly lease_id: string;
  readonly fence: number;
}

export type LeaseDenial = 'lease_active' | 'fenced' | 'lease_lapsed' | 'not_found' | 'invalid';

export type LeaseResult =
  | { readonly ok: true; readonly lease: LeaseRecord; readonly expired_previous: LeaseRecord | null }
  | { readonly ok: false; readonly reason: LeaseDenial };

export interface LeaseStoreOptions {
  readonly now?: () => number;
  /** Pré-condição da Fase 3 (ADR-0052): lock de processo ativo para este diretório de estado. */
  readonly processLock?: ControlPlaneProcessLock;
}

function invalid(): never {
  throw new Error('Registro de lease inválido.');
}

function validRef(ref: LeaseRef): boolean {
  return ID.test(ref.workspace_id) && TASK_ID.test(ref.task_id) && UUID.test(ref.lease_id)
    && Number.isSafeInteger(ref.fence) && ref.fence >= 1;
}

/** Intervalo de heartbeat e carência derivados do TTL (docs/55 §6.1 e §6.4). */
export function leaseTimings(ttlMs: number): { readonly heartbeat_interval_ms: number; readonly grace_ms: number } {
  const interval = Math.floor(ttlMs / 3);
  return { heartbeat_interval_ms: interval, grace_ms: 2 * interval };
}

/**
 * Lado do worker: instante (no relógio monotônico dele) em que precisa parar se não renovar.
 * `sentAtMs` é quando o worker enviou a requisição que concedeu ou renovou o lease.
 */
export function workerSelfStopAt(sentAtMs: number, lease: Pick<LeaseRecord, 'ttl_ms' | 'heartbeat_interval_ms'>): number {
  return sentAtMs + lease.ttl_ms - lease.heartbeat_interval_ms;
}

function parseLease(value: unknown, workspaceId: string, taskId: string): LeaseRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid();
  const r = value as Record<string, unknown>;
  const ok = typeof r.lease_id === 'string' && UUID.test(r.lease_id)
    && r.workspace_id === workspaceId && r.task_id === taskId
    && typeof r.worker_id === 'string' && ID.test(r.worker_id)
    && typeof r.session_id === 'string' && UUID.test(r.session_id)
    && typeof r.dispatch_id === 'string' && HASH.test(r.dispatch_id)
    && Number.isSafeInteger(r.attempt_number) && (r.attempt_number as number) >= 1
    && typeof r.effect_scope === 'string' && HASH.test(r.effect_scope)
    && Number.isSafeInteger(r.fence) && (r.fence as number) >= 1
    && Number.isSafeInteger(r.ttl_ms) && Number.isSafeInteger(r.heartbeat_interval_ms) && Number.isSafeInteger(r.grace_ms)
    && typeof r.granted_at === 'string' && Number.isSafeInteger(r.deadline_ms)
    && ['active', 'expired', 'released', 'completed'].includes(r.state as string)
    && (r.ended_at === null || typeof r.ended_at === 'string')
    && [null, 'lease_expired', 'released', 'completed'].includes(r.ended_reason as string | null)
    && typeof r.cancel_requested === 'boolean'
    && (r.boot_id === null || (typeof r.boot_id === 'string' && UUID.test(r.boot_id)));
  if (!ok) invalid();
  return Object.freeze({ ...(r as unknown as LeaseRecord) });
}

function parseFile(text: string, workspaceId: string, taskId: string): TaskLeaseFile {
  let value: unknown;
  try { value = JSON.parse(text); } catch { invalid(); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid();
  const r = value as Record<string, unknown>;
  if (r.schema_version !== 1 || r.workspace_id !== workspaceId || r.task_id !== taskId
    || !Number.isSafeInteger(r.last_fence) || (r.last_fence as number) < 0) invalid();
  const current = r.current === null ? null : parseLease(r.current, workspaceId, taskId);
  if (current && current.fence !== r.last_fence) invalid();
  return { schema_version: 1, workspace_id: workspaceId, task_id: taskId, last_fence: r.last_fence as number, current };
}

export class ControlPlaneLeaseStore {
  readonly #directory: string;
  readonly #now: () => number;
  readonly #processLock: ControlPlaneProcessLock | undefined;
  readonly #queues = new Map<string, Promise<unknown>>();

  private constructor(directory: string, options: LeaseStoreOptions) {
    this.#directory = directory;
    this.#now = options.now ?? (() => Date.now());
    this.#processLock = options.processLock;
  }

  public static async open(stateDirectory: string, options: LeaseStoreOptions = {}): Promise<ControlPlaneLeaseStore> {
    if (options.processLock) {
      await options.processLock.assertHeldFor(stateDirectory);
    }
    const root = await realpath(stateDirectory);
    const directory = join(root, LEASE_DIR);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return new ControlPlaneLeaseStore(directory, options);
  }

  /** Concede um lease se não houver outro vivo; o novo `fence` é persistido antes do retorno. */
  public grant(input: LeaseGrantInput): Promise<LeaseResult> {
    const ttl = input.ttl_ms ?? DEFAULT_LEASE_TTL_MS;
    if (!ID.test(input.workspace_id) || !TASK_ID.test(input.task_id) || !ID.test(input.worker_id)
      || !UUID.test(input.session_id) || !HASH.test(input.dispatch_id) || !HASH.test(input.effect_scope)
      || !Number.isSafeInteger(input.attempt_number) || input.attempt_number < 1
      || !Number.isSafeInteger(ttl) || ttl < MIN_LEASE_TTL_MS || ttl > MAX_LEASE_TTL_MS) {
      return Promise.resolve({ ok: false, reason: 'invalid' });
    }
    return this.serialize<LeaseResult>(input.workspace_id, input.task_id, async (file) => {
      const now = this.#now();
      let expiredPrevious: LeaseRecord | null = null;
      if (file.current?.state === 'active') {
        if (now <= file.current.deadline_ms + file.current.grace_ms) return [file, { ok: false, reason: 'lease_active' }];
        expiredPrevious = this.ended(file.current, 'expired', 'lease_expired', now);
      }
      const timings = leaseTimings(ttl);
      const lease: LeaseRecord = Object.freeze({
        lease_id: randomUUID(),
        workspace_id: input.workspace_id,
        task_id: input.task_id,
        worker_id: input.worker_id,
        session_id: input.session_id,
        dispatch_id: input.dispatch_id,
        attempt_number: input.attempt_number,
        effect_scope: input.effect_scope,
        fence: file.last_fence + 1,
        ttl_ms: ttl,
        heartbeat_interval_ms: timings.heartbeat_interval_ms,
        grace_ms: timings.grace_ms,
        granted_at: new Date(now).toISOString(),
        deadline_ms: now + ttl,
        state: 'active',
        ended_at: null,
        ended_reason: null,
        cancel_requested: false,
        boot_id: null,
      });
      return [{ ...file, last_fence: lease.fence, current: lease }, { ok: true, lease, expired_previous: expiredPrevious }];
    });
  }

  /** Renova o prazo; só antes do prazo corrente e com o par `lease_id`/`fence` vivo. */
  public heartbeat(ref: LeaseRef): Promise<LeaseResult> {
    return this.mutateActive(ref, (lease, now) => {
      if (now >= lease.deadline_ms) return { reason: 'lease_lapsed' };
      return { lease: Object.freeze({ ...lease, deadline_ms: now + lease.ttl_ms }) };
    });
  }

  /** Confere o fence para uma escrita (eventos, resultado) sem alterar o lease. */
  public async authorize(ref: LeaseRef): Promise<LeaseResult> {
    if (!validRef(ref)) return { ok: false, reason: 'invalid' };
    const file = await this.read(ref.workspace_id, ref.task_id);
    const current = file?.current;
    if (!current) return { ok: false, reason: 'not_found' };
    if (current.lease_id !== ref.lease_id || current.fence !== ref.fence || current.state !== 'active') {
      return { ok: false, reason: 'fenced' };
    }
    return { ok: true, lease: current, expired_previous: null };
  }

  public complete(ref: LeaseRef): Promise<LeaseResult> {
    return this.mutateActive(ref, (lease, now) => ({ lease: this.ended(lease, 'completed', 'completed', now) }));
  }

  public release(ref: LeaseRef): Promise<LeaseResult> {
    return this.mutateActive(ref, (lease, now) => ({ lease: this.ended(lease, 'released', 'released', now) }));
  }

  /** Pedido de cancelamento do operador: durável primeiro, entregue no próximo heartbeat. */
  public requestCancel(workspaceId: string, taskId: string): Promise<LeaseResult> {
    if (!ID.test(workspaceId) || !TASK_ID.test(taskId)) return Promise.resolve({ ok: false, reason: 'invalid' });
    return this.serialize<LeaseResult>(workspaceId, taskId, async (file) => {
      if (file.current?.state !== 'active') return [file, { ok: false, reason: 'not_found' }];
      const lease = Object.freeze({ ...file.current, cancel_requested: true });
      return [{ ...file, current: lease }, { ok: true, lease, expired_previous: null }];
    });
  }

  /** Declara expirados os leases ativos além de `prazo + carência`; devolve os que mudaram. */
  public async expireDue(): Promise<readonly LeaseRecord[]> {
    const expired: LeaseRecord[] = [];
    for (const [workspaceId, taskId] of await this.keys()) {
      const result = await this.serialize<LeaseRecord | null>(workspaceId, taskId, async (file) => {
        const lease = file.current;
        const now = this.#now();
        if (lease?.state !== 'active' || now <= lease.deadline_ms + lease.grace_ms) return [file, null];
        const ended = this.ended(lease, 'expired', 'lease_expired', now);
        return [{ ...file, current: ended }, ended];
      });
      if (result) expired.push(result);
    }
    return expired;
  }

  /**
   * Depois de reiniciar o CP: cada lease ativo ganha um único TTL sobre o prazo persistido
   * (docs/55 §7.4). Idempotente por `bootId`.
   */
  public async recoverAfterBoot(bootId: string): Promise<number> {
    if (!UUID.test(bootId)) throw new Error('Boot ID inválido.');
    let extended = 0;
    for (const [workspaceId, taskId] of await this.keys()) {
      const changed = await this.serialize<boolean>(workspaceId, taskId, async (file) => {
        const lease = file.current;
        if (lease?.state !== 'active' || lease.boot_id === bootId) return [file, false];
        const next = Object.freeze({ ...lease, deadline_ms: lease.deadline_ms + lease.ttl_ms, boot_id: bootId });
        return [{ ...file, current: next }, true];
      });
      if (changed) extended += 1;
    }
    return extended;
  }

  public async current(workspaceId: string, taskId: string): Promise<LeaseRecord | null> {
    if (!ID.test(workspaceId) || !TASK_ID.test(taskId)) return null;
    return (await this.read(workspaceId, taskId))?.current ?? null;
  }

  /** Lista somente leitura dos leases ativos persistidos, opcionalmente filtrados por `worker_id`. */
  public async listActive(workerId?: string): Promise<readonly LeaseRecord[]> {
    if (workerId !== undefined && !ID.test(workerId)) return Object.freeze([]);
    const active: LeaseRecord[] = [];
    for (const [workspaceId, taskId] of await this.keys()) {
      const lease = (await this.read(workspaceId, taskId))?.current;
      if (lease?.state === 'active' && (workerId === undefined || lease.worker_id === workerId)) {
        active.push(lease);
      }
    }
    return Object.freeze(active);
  }

  /** Localiza o registro corrente (ativo ou terminal) por `lease_id`. */
  public async findByLeaseId(leaseId: string): Promise<LeaseRecord | null> {
    if (!UUID.test(leaseId)) return null;
    for (const [workspaceId, taskId] of await this.keys()) {
      const lease = (await this.read(workspaceId, taskId))?.current;
      if (lease?.lease_id === leaseId) return lease;
    }
    return null;
  }

  /**
   * Expira imediatamente todos os leases ativos de um worker revogado (docs/55 §4, §6.4, A9).
   * Mantém o mesmo formato persistido (`state: 'expired'`, `ended_reason: 'lease_expired'`),
   * preservando `last_fence` crescente e sem alterar a semântica dos leases de outros workers.
   */
  public async expireWorkerLeases(workerId: string): Promise<readonly LeaseRecord[]> {
    if (!ID.test(workerId)) return Object.freeze([]);
    const expired: LeaseRecord[] = [];
    for (const [workspaceId, taskId] of await this.keys()) {
      const result = await this.serialize<LeaseRecord | null>(workspaceId, taskId, async (file) => {
        const lease = file.current;
        if (lease?.state !== 'active' || lease.worker_id !== workerId) return [file, null];
        const ended = this.ended(lease, 'expired', 'lease_expired', this.#now());
        return [{ ...file, current: ended }, ended];
      });
      if (result) expired.push(result);
    }
    return Object.freeze(expired);
  }

  private ended(lease: LeaseRecord, state: LeaseState, reason: LeaseRecord['ended_reason'], now: number): LeaseRecord {
    return Object.freeze({ ...lease, state, ended_reason: reason, ended_at: new Date(now).toISOString() });
  }

  private mutateActive(
    ref: LeaseRef,
    change: (lease: LeaseRecord, now: number) => { readonly lease?: LeaseRecord; readonly reason?: LeaseDenial },
  ): Promise<LeaseResult> {
    if (!validRef(ref)) return Promise.resolve({ ok: false, reason: 'invalid' });
    return this.serialize<LeaseResult>(ref.workspace_id, ref.task_id, async (file) => {
      const lease = file.current;
      if (!lease) return [file, { ok: false, reason: 'not_found' }];
      if (lease.lease_id !== ref.lease_id || lease.fence !== ref.fence || lease.state !== 'active') {
        return [file, { ok: false, reason: 'fenced' }];
      }
      const outcome = change(lease, this.#now());
      if (!outcome.lease) return [file, { ok: false, reason: outcome.reason ?? 'invalid' }];
      return [{ ...file, current: outcome.lease }, { ok: true, lease: outcome.lease, expired_previous: null }];
    });
  }

  private path(workspaceId: string, taskId: string): string {
    return join(this.#directory, `${workspaceId}--${taskId}.json`);
  }

  private async keys(): Promise<readonly (readonly [string, string])[]> {
    const names = await readdir(this.#directory);
    return names.flatMap((name) => {
      const match = /^([a-z0-9][a-z0-9-]{0,62})--(task_[0-9a-f-]{36})\.json$/.exec(name);
      return match ? [[match[1]!, match[2]!] as const] : [];
    }).sort();
  }

  private async read(workspaceId: string, taskId: string): Promise<TaskLeaseFile | null> {
    let text: string;
    try {
      const handle = await open(this.path(workspaceId, taskId), 'r');
      try {
        if ((await handle.stat()).size > MAX_FILE_BYTES) invalid();
        text = await handle.readFile('utf8');
      } finally { await handle.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    return parseFile(text, workspaceId, taskId);
  }

  private async write(file: TaskLeaseFile): Promise<void> {
    const target = this.path(file.workspace_id, file.task_id);
    const temporary = join(this.#directory, `.${randomUUID()}.tmp`);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(JSON.stringify(file) + '\n', 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporary, target);
      await syncDirectory(this.#directory);
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** Lê, aplica e grava sob a fila da tarefa; só grava quando o estado mudou. */
  private serialize<T>(
    workspaceId: string,
    taskId: string,
    step: (file: TaskLeaseFile) => Promise<readonly [TaskLeaseFile, T]>,
  ): Promise<T> {
    const key = `${workspaceId}--${taskId}`;
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(async () => {
      this.#processLock?.assertHeld();
      const existing = await this.read(workspaceId, taskId);
      const file: TaskLeaseFile = existing
        ?? { schema_version: 1, workspace_id: workspaceId, task_id: taskId, last_fence: 0, current: null };
      const [next, value] = await step(file);
      if (next !== file) {
        this.#processLock?.assertHeld();
        await this.write(next);
      }
      return value;
    });
    const tail = run.catch(() => undefined);
    this.#queues.set(key, tail);
    void tail.then(() => { if (this.#queues.get(key) === tail) this.#queues.delete(key); });
    return run;
  }
}
