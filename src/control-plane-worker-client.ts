import { randomUUID, type KeyObject } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { authorizationPayloadHash } from './authorization-gateway.js';
import { MAX_FRAME_BYTES, type StreamFrame } from './control-plane-events.js';
import { MAX_FRAMES_PER_BATCH, type CompleteBody } from './control-plane-frames.js';
import type { LeaseRecord, LeaseRef } from './control-plane-leases.js';
import {
  signWorkerRequest,
  toWorkerRequestHeaders,
} from './control-plane-request-auth.js';
import type { WorkerRuntimeProtocol } from './control-plane-worker-leases.js';
import type {
  RegisteredWorker,
  WorkerKeyRotationRequest,
} from './control-plane-worker-registry.js';
import type { WorkerEnrollmentSubmission } from './control-plane-enrollment.js';
import { syncDirectory } from './durable-fs.js';

/**
 * GUB-016 Fatia 3 (AG-09) — cliente HTTP de worker com spool durável e reenvio idempotente
 * (ADR-0041, ADR-0057 §4, docs/55 §7; implementação aprovada pelo operador em 2026-12-22).
 *
 * - `WorkerEventSpool`: persiste cada frame NDJSON (0600, append + fsync) antes do envio HTTP e
 *   mantém cursor `acked_seq` durável (atomic rename + fsync). Corrupção falha fechado.
 * - `ControlPlaneWorkerClient`: assina todas as requisições autenticadas com Ed25519
 *   (`gubern.worker-request.v1`), aceita apenas loopback `http://127.0.0.1:<port>` na Fatia 3,
 *   reenvia lotes <= 256 frames de forma idempotente e suporta reconnect via `GET /v1/leases/{id}`
 *   e esvaziamento de eventos tardios quando fenceado.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORKER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KEY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_SPOOL_BYTES = 64 * 1024 * 1024;
const MAX_ACK_BYTES = 4 * 1024;

interface SpoolLine {
  readonly seq: number;
  readonly sha256: string;
  readonly frame: Readonly<Record<string, unknown>>;
}

interface AckFile {
  readonly schema_version: 1;
  readonly session_id: string;
  readonly acked_seq: number;
}

export interface ControlPlaneWorkerClientOptions {
  readonly baseUrl: string;
  readonly workerId: string;
  readonly keyId: string;
  readonly privateKey: KeyObject;
  readonly now?: () => Date;
  readonly maxBatchSize?: number;
  readonly requestTimeoutMs?: number;
}

export interface FlushSpoolResult {
  readonly status: 'ok' | 'fenced' | 'conflict' | 'transport_error' | 'error';
  readonly acked_seq: number;
  readonly late_events_recorded?: boolean;
  readonly late_count?: number;
  readonly conflict_seq?: number;
  readonly http_status?: number;
  readonly error?: string;
}

export interface ReconnectResult extends FlushSpoolResult {
  readonly lease: LeaseRecord | null;
}

function parseLoopbackUrl(raw: string): { readonly host: '127.0.0.1'; readonly port: number } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('URL do Control Plane inválida; na Fatia 3 apenas http://127.0.0.1:<porta> é permitido.');
  }
  const port = Number(parsed.port);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1'
    || !Number.isSafeInteger(port) || port < 1 || port > 65535
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search !== '' || parsed.hash !== ''
    || parsed.username !== '' || parsed.password !== '') {
    throw new Error('URL do Control Plane recusada; na Fatia 3 apenas http://127.0.0.1:<porta> é permitido.');
  }
  return { host: '127.0.0.1', port };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

export class WorkerEventSpool {
  readonly #sessionDir: string;
  readonly #eventsPath: string;
  readonly #ackPath: string;
  readonly #sessionId: string;
  #lastSeq: number;
  #ackedSeq: number;

  private constructor(sessionDir: string, sessionId: string, lastSeq: number, ackedSeq: number) {
    this.#sessionDir = sessionDir;
    this.#eventsPath = join(sessionDir, 'events.ndjson');
    this.#ackPath = join(sessionDir, 'ack.json');
    this.#sessionId = sessionId;
    this.#lastSeq = lastSeq;
    this.#ackedSeq = ackedSeq;
  }

  public get sessionId(): string {
    return this.#sessionId;
  }

  public get lastSeq(): number {
    return this.#lastSeq;
  }

  public get ackedSeq(): number {
    return this.#ackedSeq;
  }

  public static async open(spoolRoot: string, sessionId: string): Promise<WorkerEventSpool> {
    if (!UUID.test(sessionId)) throw new Error('Session ID inválido para spool.');
    const sessionDir = join(spoolRoot, sessionId);
    await mkdir(sessionDir, { recursive: true, mode: 0o700 });
    const eventsPath = join(sessionDir, 'events.ndjson');
    const ackPath = join(sessionDir, 'ack.json');

    const lines = await WorkerEventSpool.loadEvents(eventsPath);
    const ackedSeq = await WorkerEventSpool.loadAck(ackPath, sessionId, lines.length);
    return new WorkerEventSpool(sessionDir, sessionId, lines.length, ackedSeq);
  }

  /** Grava o frame no spool com `fsync` antes de qualquer tentativa de envio HTTP. */
  public async append(frame: Readonly<Record<string, unknown>>): Promise<StreamFrame> {
    if (!isPlainObject(frame) || typeof frame.type !== 'string') {
      throw new Error('Frame inválido para o spool do worker.');
    }
    if (Buffer.byteLength(JSON.stringify(frame), 'utf8') > MAX_FRAME_BYTES) {
      throw new Error('Frame excede o tamanho máximo permitido.');
    }
    const seq = this.#lastSeq + 1;
    const sha256 = authorizationPayloadHash(frame as Record<string, unknown>);
    const record: SpoolLine = { seq, sha256, frame };
    const handle = await open(this.#eventsPath, 'a', 0o600);
    try {
      await handle.writeFile(JSON.stringify(record) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await syncDirectory(this.#sessionDir);
    this.#lastSeq = seq;
    return Object.freeze({ seq, frame });
  }

  /** Retorna todos os frames gravados no spool com `seq > afterSeq` (padrão: `ackedSeq`). */
  public async pending(afterSeq: number = this.#ackedSeq): Promise<readonly StreamFrame[]> {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new Error('Cursor de spool inválido.');
    const lines = await WorkerEventSpool.loadEvents(this.#eventsPath);
    return Object.freeze(
      lines
        .filter((line) => line.seq > afterSeq)
        .map((line) => Object.freeze({ seq: line.seq, frame: line.frame })),
    );
  }

  /** Avança monotonicamente e de forma durável o cursor `acked_seq`. */
  public async recordAck(ackSeq: number): Promise<void> {
    if (!Number.isSafeInteger(ackSeq) || ackSeq < 0 || ackSeq > this.#lastSeq) {
      throw new Error('Cursor ack_seq fora dos limites do spool.');
    }
    if (ackSeq <= this.#ackedSeq) return;
    const payload: AckFile = { schema_version: 1, session_id: this.#sessionId, acked_seq: ackSeq };
    const tmp = join(this.#sessionDir, `.ack-${randomUUID()}.tmp`);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(tmp, 'wx', 0o600);
      await handle.writeFile(JSON.stringify(payload) + '\n', 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(tmp, this.#ackPath);
      await syncDirectory(this.#sessionDir);
      this.#ackedSeq = ackSeq;
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      await rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** Remove o diretório do spool da sessão somente após confirmação final do CP. */
  public async purge(): Promise<void> {
    await rm(this.#sessionDir, { recursive: true, force: true });
  }

  private static async loadEvents(eventsPath: string): Promise<readonly SpoolLine[]> {
    let text: string;
    try {
      const handle = await open(eventsPath, 'r');
      try {
        const st = await handle.stat();
        if (st.size > MAX_SPOOL_BYTES) throw new Error('Spool de eventos excede o limite máximo.');
        text = await handle.readFile('utf8');
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    if (text.length === 0) return [];
    if (!text.endsWith('\n')) throw new Error('Spool de eventos truncado.');
    const rawLines = text.slice(0, -1).split('\n');
    const out: SpoolLine[] = [];
    for (let index = 0; index < rawLines.length; index += 1) {
      let parsed: unknown;
      try { parsed = JSON.parse(rawLines[index]!); }
      catch { throw new Error('Spool de eventos contém JSON inválido.'); }
      if (!isPlainObject(parsed)
        || parsed.seq !== index + 1
        || typeof parsed.sha256 !== 'string'
        || !isPlainObject(parsed.frame)
        || typeof parsed.frame.type !== 'string') {
        throw new Error('Entrada inválida no spool de eventos.');
      }
      const expected = authorizationPayloadHash(parsed.frame as Record<string, unknown>);
      if (parsed.sha256 !== expected) {
        throw new Error('Hash divergente no spool de eventos.');
      }
      out.push({ seq: parsed.seq as number, sha256: parsed.sha256, frame: parsed.frame });
    }
    return out;
  }

  private static async loadAck(ackPath: string, sessionId: string, maxSeq: number): Promise<number> {
    let text: string;
    try {
      const handle = await open(ackPath, 'r');
      try {
        const st = await handle.stat();
        if (st.size > MAX_ACK_BYTES) throw new Error('Arquivo ack do spool inválido.');
        text = await handle.readFile('utf8');
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw error;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(text); }
    catch { throw new Error('Arquivo ack do spool contém JSON inválido.'); }
    if (!isPlainObject(parsed)
      || parsed.schema_version !== 1
      || parsed.session_id !== sessionId
      || typeof parsed.acked_seq !== 'number'
      || !Number.isSafeInteger(parsed.acked_seq)
      || parsed.acked_seq < 0
      || parsed.acked_seq > maxSeq) {
      throw new Error('Cursor ack do spool inválido.');
    }
    return parsed.acked_seq;
  }
}

export class ControlPlaneWorkerClient {
  #endpoint: { readonly host: '127.0.0.1'; readonly port: number };
  readonly #workerId: string;
  #keyId: string;
  #privateKey: KeyObject;
  readonly #now: () => Date;
  readonly #maxBatchSize: number;
  readonly #requestTimeoutMs: number;

  public constructor(options: ControlPlaneWorkerClientOptions) {
    if (!WORKER_ID.test(options.workerId) || !KEY_ID.test(options.keyId)) {
      throw new Error('Identidade do worker inválida no cliente.');
    }
    if (options.privateKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('Apenas chaves privadas Ed25519 são aceitas pelo cliente do worker.');
    }
    const maxBatch = options.maxBatchSize ?? MAX_FRAMES_PER_BATCH;
    if (!Number.isSafeInteger(maxBatch) || maxBatch < 1 || maxBatch > MAX_FRAMES_PER_BATCH) {
      throw new Error('Tamanho de lote inválido para o cliente do worker.');
    }
    this.#endpoint = parseLoopbackUrl(options.baseUrl);
    this.#workerId = options.workerId;
    this.#keyId = options.keyId;
    this.#privateKey = options.privateKey;
    this.#now = options.now ?? (() => new Date());
    this.#maxBatchSize = maxBatch;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  }

  public setBaseUrl(baseUrl: string): void {
    this.#endpoint = parseLoopbackUrl(baseUrl);
  }

  public setCredentials(keyId: string, privateKey: KeyObject): void {
    if (!KEY_ID.test(keyId) || privateKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('Credenciais Ed25519 inválidas.');
    }
    this.#keyId = keyId;
    this.#privateKey = privateKey;
  }

  public async enroll(
    submission: WorkerEnrollmentSubmission,
  ): Promise<{ readonly status: number; readonly worker: RegisteredWorker | null; readonly error?: string }> {
    const res = await this.rawRequest('POST', '/v1/enroll', submission, false);
    if (res.status === 201 && res.json?.worker) {
      return { status: 201, worker: res.json.worker as RegisteredWorker };
    }
    return { status: res.status, worker: null, error: typeof res.json?.error === 'string' ? res.json.error : 'error' };
  }

  public async acquireLease(
    requestNonce: string,
    supportedProtocols?: readonly WorkerRuntimeProtocol[],
  ): Promise<{ readonly status: number; readonly lease: LeaseRecord | null; readonly reason?: string; readonly error?: string }> {
    const payload = supportedProtocols
      ? { request_nonce: requestNonce, supported_protocols: supportedProtocols }
      : { request_nonce: requestNonce };
    const res = await this.rawRequest('POST', '/v1/leases:acquire', payload, true);
    if (res.status === 200) {
      const lease = (res.json?.lease ?? null) as LeaseRecord | null;
      return {
        status: 200,
        lease,
        ...(typeof res.json?.reason === 'string' ? { reason: res.json.reason } : {}),
      };
    }
    return { status: res.status, lease: null, error: typeof res.json?.error === 'string' ? res.json.error : 'error' };
  }

  public async getLease(
    leaseId: string,
  ): Promise<{ readonly status: number; readonly lease: LeaseRecord | null; readonly last_seq: number; readonly error?: string }> {
    const res = await this.rawRequest('GET', `/v1/leases/${leaseId}`, undefined, true);
    if (res.status === 200 && res.json?.lease) {
      return {
        status: 200,
        lease: res.json.lease as LeaseRecord,
        last_seq: typeof res.json.last_seq === 'number' ? res.json.last_seq : 0,
      };
    }
    return {
      status: res.status,
      lease: null,
      last_seq: 0,
      error: typeof res.json?.error === 'string' ? res.json.error : 'error',
    };
  }

  public async heartbeat(
    ref: LeaseRef,
    lastSeq: number,
  ): Promise<{ readonly status: number; readonly lease: LeaseRecord | null; readonly error?: string }> {
    const res = await this.rawRequest('POST', `/v1/leases/${ref.lease_id}:heartbeat`, { ...ref, last_seq: lastSeq }, true);
    if (res.status === 200 && res.json?.lease) {
      return { status: 200, lease: res.json.lease as LeaseRecord };
    }
    return { status: res.status, lease: null, error: typeof res.json?.error === 'string' ? res.json.error : 'error' };
  }

  public async sendEvents(
    ref: LeaseRef,
    frames: readonly StreamFrame[],
  ): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
    const res = await this.rawRequest('POST', `/v1/leases/${ref.lease_id}/events`, { ...ref, frames }, true);
    return { status: res.status, json: res.json ?? {} };
  }

  public async complete(
    body: CompleteBody,
  ): Promise<{ readonly status: number; readonly lease: LeaseRecord | null; readonly idempotent: boolean; readonly error?: string }> {
    const res = await this.rawRequest('POST', `/v1/leases/${body.lease_id}:complete`, body, true);
    if (res.status === 200 && res.json?.lease) {
      return { status: 200, lease: res.json.lease as LeaseRecord, idempotent: res.json.idempotent === true };
    }
    return {
      status: res.status,
      lease: null,
      idempotent: false,
      error: typeof res.json?.error === 'string' ? res.json.error : 'error',
    };
  }

  public async release(
    ref: LeaseRef,
  ): Promise<{ readonly status: number; readonly lease: LeaseRecord | null; readonly error?: string }> {
    const res = await this.rawRequest('POST', `/v1/leases/${ref.lease_id}:release`, ref, true);
    if (res.status === 200 && res.json?.lease) {
      return { status: 200, lease: res.json.lease as LeaseRecord };
    }
    return { status: res.status, lease: null, error: typeof res.json?.error === 'string' ? res.json.error : 'error' };
  }

  public async rotateKey(
    request: WorkerKeyRotationRequest,
  ): Promise<{ readonly status: number; readonly worker: RegisteredWorker | null; readonly error?: string }> {
    const res = await this.rawRequest('POST', `/v1/workers/${this.#workerId}:rotate-key`, request, true);
    if (res.status === 200 && res.json?.worker) {
      return { status: 200, worker: res.json.worker as RegisteredWorker };
    }
    return { status: res.status, worker: null, error: typeof res.json?.error === 'string' ? res.json.error : 'error' };
  }

  /**
   * Envia todos os frames pendentes do spool em lotes `<= maxBatchSize` avançando `acked_seq`
   * de forma durável. Em `409 fenced`, envia os lotes restantes como eventos tardios auditáveis.
   */
  public async flushSpool(ref: LeaseRef, spool: WorkerEventSpool): Promise<FlushSpoolResult> {
    const pending = await spool.pending();
    if (pending.length === 0) {
      return { status: 'ok', acked_seq: spool.ackedSeq };
    }

    let fenced = false;
    let totalLateCount = 0;
    let lateRecorded = false;

    for (let offset = 0; offset < pending.length; offset += this.#maxBatchSize) {
      const batch = pending.slice(offset, offset + this.#maxBatchSize);
      let res: { readonly status: number; readonly json: Record<string, unknown> };
      try {
        res = await this.sendEvents(ref, batch);
      } catch {
        return { status: 'transport_error', acked_seq: spool.ackedSeq };
      }

      if (res.status === 200 && typeof res.json.ack_seq === 'number') {
        await spool.recordAck(Math.min(spool.lastSeq, res.json.ack_seq));
        continue;
      }

      if (res.status === 409 && res.json.error === 'fenced') {
        fenced = true;
        if (res.json.late_events_recorded === true) {
          lateRecorded = true;
          totalLateCount += typeof res.json.late_count === 'number' ? res.json.late_count : batch.length;
        }
        continue;
      }

      if (res.status === 409 && res.json.error === 'conflict') {
        return {
          status: 'conflict',
          acked_seq: spool.ackedSeq,
          ...(typeof res.json.conflict_seq === 'number' ? { conflict_seq: res.json.conflict_seq } : {}),
        };
      }

      return {
        status: 'error',
        acked_seq: spool.ackedSeq,
        http_status: res.status,
        error: typeof res.json.error === 'string' ? res.json.error : 'unexpected_response',
      };
    }

    if (fenced) {
      return {
        status: 'fenced',
        acked_seq: spool.ackedSeq,
        late_events_recorded: lateRecorded,
        late_count: totalLateCount,
      };
    }
    return { status: 'ok', acked_seq: spool.ackedSeq };
  }

  /**
   * Protocolo de reconexão (docs/55 §7.2): consulta `GET /v1/leases/{id}`, ajusta `acked_seq` ao
   * `last_seq` já gravado no CP e reenvia somente o que falta (ou como eventos tardios se fenceado).
   */
  public async reconnectAndFlush(ref: LeaseRef, spool: WorkerEventSpool): Promise<ReconnectResult> {
    let info;
    try {
      info = await this.getLease(ref.lease_id);
    } catch {
      return { status: 'transport_error', lease: null, acked_seq: spool.ackedSeq };
    }
    if (info.status !== 200 || !info.lease) {
      return {
        status: 'error',
        lease: null,
        acked_seq: spool.ackedSeq,
        http_status: info.status,
        ...(info.error ? { error: info.error } : {}),
      };
    }

    const safeServerAck = Math.min(spool.lastSeq, info.last_seq);
    if (safeServerAck > spool.ackedSeq) {
      await spool.recordAck(safeServerAck);
    }

    const flushed = await this.flushSpool(ref, spool);
    return { ...flushed, lease: info.lease };
  }

  private rawRequest(
    method: 'GET' | 'POST',
    path: string,
    bodyObj: unknown,
    signed: boolean,
  ): Promise<{ readonly status: number; readonly json: Record<string, unknown> | null }> {
    const raw = bodyObj === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObj), 'utf8');
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'content-length': String(raw.length),
    };
    if (signed) {
      const meta = signWorkerRequest({
        method,
        path,
        body: raw,
        worker_id: this.#workerId,
        key_id: this.#keyId,
        timestamp: this.#now().toISOString(),
        nonce: `wkreq-${randomUUID()}`,
      }, this.#privateKey);
      Object.assign(headers, toWorkerRequestHeaders(meta));
    }

    return new Promise((resolve, reject) => {
      const req = httpRequest({
        host: this.#endpoint.host,
        port: this.#endpoint.port,
        method,
        path,
        headers,
        timeout: this.#requestTimeoutMs,
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown> | null = null;
          try {
            const candidate = JSON.parse(text);
            if (isPlainObject(candidate)) parsed = candidate;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode ?? 0, json: parsed });
        });
        res.on('error', reject);
      });
      req.on('timeout', () => {
        req.destroy(new Error('request_timeout'));
      });
      req.on('error', reject);
      if (raw.length > 0) req.write(raw);
      req.end();
    });
  }
}
