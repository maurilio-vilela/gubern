import { createHash, sign, verify, type KeyObject } from 'node:crypto';
import { MAX_BODY_BYTES } from './control-plane-frames.js';
import type { RegisteredWorker, WorkerRegistry } from './control-plane-worker-registry.js';

/**
 * GUB-016 Fatia 2b (AG-03) — autenticação de requisições assinadas do worker (ADR-0041, docs/55 §5;
 * implementação aprovada pelo operador em 2026-12-22).
 *
 * Forma canônica assinada por Ed25519 (sem bearer token):
 *   gubern.worker-request.v1\n<método>\n<caminho>\n<sha256 do corpo>\n<worker_id>\n<key_id>\n<timestamp>\n<nonce>
 *
 * Fail-closed: rejeita corpo > 1 MiB, campos malformados, timestamp fora de ±120 s do relógio do CP,
 * worker desconhecido ou revogado, chave desconhecida/rotacionada/revogada, assinatura inválida e
 * `nonce` repetido dentro da janela. O cache de nonces só grava após assinatura válida (evitando
 * envenenamento por terceiros) e tem teto limitado (fail-closed se saturado, sem evicção prematura).
 */

export const WORKER_REQUEST_SIGNATURE_CONTEXT = 'gubern.worker-request.v1';
export const DEFAULT_WORKER_REQUEST_WINDOW_MS = 120_000;
export const DEFAULT_MAX_NONCE_CACHE_ENTRIES = 100_000;

export const WORKER_AUTH_HEADER_NAMES = Object.freeze({
  workerId: 'x-gubern-worker-id',
  keyId: 'x-gubern-key-id',
  timestamp: 'x-gubern-timestamp',
  nonce: 'x-gubern-nonce',
  signature: 'x-gubern-signature',
});

const METHOD_PATTERN = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD)$/;
const PATH_PATTERN = /^\/[A-Za-z0-9._~:@!$&'()*+,;=%/-]{0,511}$/;
const WORKER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KEY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NONCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{15,127}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const HASH = /^[0-9a-f]{64}$/;

export interface WorkerRequestCanonicalInput {
  readonly method: string;
  readonly path: string;
  readonly body_sha256: string;
  readonly worker_id: string;
  readonly key_id: string;
  readonly timestamp: string;
  readonly nonce: string;
}

export interface SignWorkerRequestInput {
  readonly method: string;
  readonly path: string;
  readonly body: Buffer | string;
  readonly worker_id: string;
  readonly key_id: string;
  readonly timestamp: string;
  readonly nonce: string;
}

export interface SignedWorkerRequestMeta {
  readonly worker_id: string;
  readonly key_id: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly signature: string;
  readonly body_sha256: string;
}

export interface WorkerRequestAuthHeaders {
  readonly worker_id: string;
  readonly key_id: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly signature: string;
}

export interface WorkerRequestVerificationInput {
  readonly method: unknown;
  readonly path: unknown;
  readonly body: Buffer | string;
  readonly worker_id: unknown;
  readonly key_id: unknown;
  readonly timestamp: unknown;
  readonly nonce: unknown;
  readonly signature: unknown;
}

export type WorkerRequestAuthReason =
  | 'valid'
  | 'malformed'
  | 'body_too_large'
  | 'timestamp_out_of_window'
  | 'unknown_worker'
  | 'worker_revoked'
  | 'unknown_key'
  | 'key_rotated'
  | 'key_revoked'
  | 'signature_invalid'
  | 'nonce_reused'
  | 'nonce_cache_full';

export type WorkerRequestAuthResult =
  | {
    readonly ok: true;
    readonly reason: 'valid';
    readonly worker: RegisteredWorker;
    readonly key_id: string;
    readonly body_sha256: string;
    readonly timestamp: string;
    readonly nonce: string;
  }
  | {
    readonly ok: false;
    readonly reason: Exclude<WorkerRequestAuthReason, 'valid'>;
    readonly worker: null;
  };

export interface WorkerRequestAuthenticatorOptions {
  readonly now?: () => Date;
  readonly windowMs?: number;
  readonly maxNonces?: number;
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_TIMESTAMP.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function decodeSignature64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || !BASE64.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== value) return null;
  return bytes;
}

function toBodyBuffer(body: Buffer | string): Buffer | null {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  return null;
}

/** Calcula o SHA-256 hex minúsculo dos bytes exatos do corpo. */
export function sha256Body(body: Buffer | string): string {
  const buf = toBodyBuffer(body);
  if (!buf) throw new Error('Corpo de requisição inválido.');
  return createHash('sha256').update(buf).digest('hex');
}

/** Constrói a mensagem canônica de assinatura da requisição conforme docs/55 §5. */
export function workerRequestSigningMessage(input: WorkerRequestCanonicalInput): Buffer {
  if (!METHOD_PATTERN.test(input.method)
    || !PATH_PATTERN.test(input.path)
    || !HASH.test(input.body_sha256)
    || !WORKER_ID.test(input.worker_id)
    || !KEY_ID.test(input.key_id)
    || !isCanonicalTimestamp(input.timestamp)
    || !NONCE_PATTERN.test(input.nonce)) {
    throw new Error('Parâmetros canônicos da requisição do worker inválidos.');
  }
  return Buffer.from(
    [
      WORKER_REQUEST_SIGNATURE_CONTEXT,
      input.method,
      input.path,
      input.body_sha256,
      input.worker_id,
      input.key_id,
      input.timestamp,
      input.nonce,
    ].join('\n'),
    'utf8',
  );
}

/** Assina uma requisição no lado do worker com sua chave privada Ed25519. */
export function signWorkerRequest(
  input: SignWorkerRequestInput,
  privateKey: KeyObject,
): SignedWorkerRequestMeta {
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Chave privada do worker inválida; apenas Ed25519 é aceito.');
  }
  const buf = toBodyBuffer(input.body);
  if (!buf) throw new Error('Corpo de requisição inválido.');
  if (buf.length > MAX_BODY_BYTES) throw new Error('Corpo de requisição excede o limite de 1 MiB.');
  const bodySha = createHash('sha256').update(buf).digest('hex');
  const message = workerRequestSigningMessage({
    method: input.method,
    path: input.path,
    body_sha256: bodySha,
    worker_id: input.worker_id,
    key_id: input.key_id,
    timestamp: input.timestamp,
    nonce: input.nonce,
  });
  const signature = sign(null, message, privateKey).toString('base64');
  return Object.freeze({
    worker_id: input.worker_id,
    key_id: input.key_id,
    timestamp: input.timestamp,
    nonce: input.nonce,
    signature,
    body_sha256: bodySha,
  });
}

/** Serializa metadados assinados nos cabeçalhos HTTP padronizados da API de workers v1. */
export function toWorkerRequestHeaders(meta: WorkerRequestAuthHeaders): Readonly<Record<string, string>> {
  return Object.freeze({
    [WORKER_AUTH_HEADER_NAMES.workerId]: meta.worker_id,
    [WORKER_AUTH_HEADER_NAMES.keyId]: meta.key_id,
    [WORKER_AUTH_HEADER_NAMES.timestamp]: meta.timestamp,
    [WORKER_AUTH_HEADER_NAMES.nonce]: meta.nonce,
    [WORKER_AUTH_HEADER_NAMES.signature]: meta.signature,
  });
}

/** Extrai cabeçalhos HTTP de autenticação de forma fail-closed (rejeita ausentes ou múltiplos). */
export function parseWorkerRequestHeaders(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): WorkerRequestAuthHeaders | null {
  const single = (name: string): string | null => {
    const val = headers[name];
    return typeof val === 'string' && val.length > 0 ? val : null;
  };
  const worker_id = single(WORKER_AUTH_HEADER_NAMES.workerId);
  const key_id = single(WORKER_AUTH_HEADER_NAMES.keyId);
  const timestamp = single(WORKER_AUTH_HEADER_NAMES.timestamp);
  const nonce = single(WORKER_AUTH_HEADER_NAMES.nonce);
  const signature = single(WORKER_AUTH_HEADER_NAMES.signature);
  if (!worker_id || !key_id || !timestamp || !nonce || !signature) return null;
  return Object.freeze({ worker_id, key_id, timestamp, nonce, signature });
}

function deny(reason: Exclude<WorkerRequestAuthReason, 'valid'>): WorkerRequestAuthResult {
  return Object.freeze({ ok: false, reason, worker: null });
}

export class WorkerRequestAuthenticator {
  readonly #registry: WorkerRegistry;
  readonly #now: () => Date;
  readonly #windowMs: number;
  readonly #maxNonces: number;
  /** Chave `${worker_id}\0${nonce}` -> instante (ms) a partir do qual o timestamp já saiu da janela. */
  readonly #seenNonces = new Map<string, number>();

  public constructor(registry: WorkerRegistry, options: WorkerRequestAuthenticatorOptions = {}) {
    const windowMs = options.windowMs ?? DEFAULT_WORKER_REQUEST_WINDOW_MS;
    const maxNonces = options.maxNonces ?? DEFAULT_MAX_NONCE_CACHE_ENTRIES;
    if (!Number.isSafeInteger(windowMs) || windowMs < 1_000 || windowMs > 600_000) {
      throw new Error('Janela de timestamp da autenticação de worker inválida.');
    }
    if (!Number.isSafeInteger(maxNonces) || maxNonces < 1 || maxNonces > 1_000_000) {
      throw new Error('Limite do cache de nonces inválido.');
    }
    this.#registry = registry;
    this.#now = options.now ?? (() => new Date());
    this.#windowMs = windowMs;
    this.#maxNonces = maxNonces;
  }

  public get activeNonceCount(): number {
    this.evictExpired(this.#now().getTime());
    return this.#seenNonces.size;
  }

  /** Sincroniza o WorkerRegistry a partir do Event Ledger e verifica a requisição assinada. */
  public async verifySynced(input: WorkerRequestVerificationInput): Promise<WorkerRequestAuthResult> {
    await this.#registry.sync();
    return this.verify(input);
  }

  /** Verifica uma requisição assinada contra o estado atual do WorkerRegistry (fail-closed). */
  public verify(input: WorkerRequestVerificationInput): WorkerRequestAuthResult {
    const now = this.#now();
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return deny('malformed');

    const bodyBuf = toBodyBuffer(input.body);
    if (!bodyBuf) return deny('malformed');
    if (bodyBuf.length > MAX_BODY_BYTES) return deny('body_too_large');

    if (typeof input.method !== 'string' || !METHOD_PATTERN.test(input.method)
      || typeof input.path !== 'string' || !PATH_PATTERN.test(input.path)
      || typeof input.worker_id !== 'string' || !WORKER_ID.test(input.worker_id)
      || typeof input.key_id !== 'string' || !KEY_ID.test(input.key_id)
      || !isCanonicalTimestamp(input.timestamp)
      || typeof input.nonce !== 'string' || !NONCE_PATTERN.test(input.nonce)) {
      return deny('malformed');
    }
    const sigBytes = decodeSignature64(input.signature);
    if (!sigBytes) return deny('malformed');

    const tsMs = Date.parse(input.timestamp);
    if (Math.abs(nowMs - tsMs) > this.#windowMs) {
      return deny('timestamp_out_of_window');
    }

    const worker = this.#registry.getWorker(input.worker_id);
    if (!worker) return deny('unknown_worker');
    if (worker.status !== 'active') return deny('worker_revoked');

    const keyRecord = this.#registry.getWorkerKey(input.worker_id, input.key_id);
    if (!keyRecord) return deny('unknown_key');
    if (keyRecord.status === 'rotated') return deny('key_rotated');
    if (keyRecord.status !== 'active' || worker.active_key_id !== keyRecord.key_id) {
      return deny('key_revoked');
    }

    const bodySha = createHash('sha256').update(bodyBuf).digest('hex');
    const canonicalMessage = workerRequestSigningMessage({
      method: input.method,
      path: input.path,
      body_sha256: bodySha,
      worker_id: input.worker_id,
      key_id: input.key_id,
      timestamp: input.timestamp,
      nonce: input.nonce,
    });
    if (!verify(null, canonicalMessage, keyRecord.public_key, sigBytes)) {
      return deny('signature_invalid');
    }

    this.evictExpired(nowMs);
    const cacheKey = `${input.worker_id}\0${input.nonce}`;
    if (this.#seenNonces.has(cacheKey)) {
      return deny('nonce_reused');
    }
    if (this.#seenNonces.size >= this.#maxNonces) {
      return deny('nonce_cache_full');
    }
    // Retém o nonce até que o próprio timestamp da requisição esteja fora de now ± windowMs.
    this.#seenNonces.set(cacheKey, tsMs + this.#windowMs);

    return Object.freeze({
      ok: true,
      reason: 'valid',
      worker,
      key_id: input.key_id,
      body_sha256: bodySha,
      timestamp: input.timestamp,
      nonce: input.nonce,
    });
  }

  private evictExpired(nowMs: number): void {
    for (const [key, expiresAtMs] of this.#seenNonces) {
      if (nowMs > expiresAtMs) this.#seenNonces.delete(key);
    }
  }
}
