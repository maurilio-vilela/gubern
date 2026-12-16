import { MAX_FRAME_BYTES, type StreamFrame } from './control-plane-events.js';
import type { LeaseRef } from './control-plane-leases.js';

/**
 * GUB-016 Fatia 2 — validação dos corpos que o worker envia ao CP (docs/55 §5 e §9).
 *
 * Fail-closed: o tamanho é conferido antes do parse; cada corpo tem conjunto fechado de chaves;
 * qualquer desvio devolve `malformed` ou `too_large` e nada é aplicado. A autenticação da
 * requisição (assinatura do worker) e a autorização (fence do lease) acontecem antes e depois desta
 * etapa, fora deste módulo.
 */

export const MAX_BODY_BYTES = 1024 * 1024;
export const MAX_FRAMES_PER_BATCH = 256;
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TASK_ID = /^task_[0-9a-f-]{36}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;

export type FrameErrorCode = 'too_large' | 'malformed';

export class FrameError extends Error {
  public readonly code: FrameErrorCode;

  public constructor(code: FrameErrorCode) {
    super('Corpo de requisição recusado: ' + code);
    this.code = code;
  }
}

export interface HeartbeatBody extends LeaseRef {
  readonly last_seq: number;
}

export interface EventsBody extends LeaseRef {
  readonly frames: readonly StreamFrame[];
}

export interface CompleteBody extends LeaseRef {
  readonly last_seq: number;
  readonly result: Readonly<Record<string, unknown>>;
  readonly artifact: { readonly bundle_sha256: string; readonly bundle_bytes: number } | null;
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function parseBody(raw: string | Buffer, keys: readonly string[]): Record<string, unknown> {
  const bytes = typeof raw === 'string' ? Buffer.byteLength(raw, 'utf8') : raw.length;
  if (bytes > MAX_BODY_BYTES) throw new FrameError('too_large');
  let value: unknown;
  try { value = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')); }
  catch { throw new FrameError('malformed'); }
  if (!plainObject(value) || !exactKeys(value, keys)) throw new FrameError('malformed');
  return value;
}

function leaseRef(body: Record<string, unknown>): LeaseRef {
  if (typeof body.workspace_id !== 'string' || !ID.test(body.workspace_id)
    || typeof body.task_id !== 'string' || !TASK_ID.test(body.task_id)
    || typeof body.lease_id !== 'string' || !UUID.test(body.lease_id)
    || !Number.isSafeInteger(body.fence) || (body.fence as number) < 1) {
    throw new FrameError('malformed');
  }
  return { workspace_id: body.workspace_id, task_id: body.task_id, lease_id: body.lease_id, fence: body.fence as number };
}

function lastSeq(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new FrameError('malformed');
  return value as number;
}

const REF_KEYS = ['workspace_id', 'task_id', 'lease_id', 'fence'] as const;

export function parseHeartbeatBody(raw: string | Buffer): HeartbeatBody {
  const body = parseBody(raw, [...REF_KEYS, 'last_seq']);
  return Object.freeze({ ...leaseRef(body), last_seq: lastSeq(body.last_seq) });
}

export function parseEventsBody(raw: string | Buffer): EventsBody {
  const body = parseBody(raw, [...REF_KEYS, 'frames']);
  const ref = leaseRef(body);
  if (!Array.isArray(body.frames) || body.frames.length === 0) throw new FrameError('malformed');
  if (body.frames.length > MAX_FRAMES_PER_BATCH) throw new FrameError('too_large');
  const seen = new Set<number>();
  const frames = body.frames.map((item: unknown): StreamFrame => {
    if (!plainObject(item) || !exactKeys(item, ['seq', 'frame'])
      || !Number.isSafeInteger(item.seq) || (item.seq as number) < 1 || seen.has(item.seq as number)
      || !plainObject(item.frame) || typeof item.frame.type !== 'string') {
      throw new FrameError('malformed');
    }
    if (Buffer.byteLength(JSON.stringify(item.frame), 'utf8') > MAX_FRAME_BYTES) throw new FrameError('too_large');
    seen.add(item.seq as number);
    return { seq: item.seq as number, frame: item.frame };
  });
  return Object.freeze({ ...ref, frames: Object.freeze(frames) });
}

export function parseCompleteBody(raw: string | Buffer): CompleteBody {
  const body = parseBody(raw, [...REF_KEYS, 'last_seq', 'result', 'artifact']);
  const ref = leaseRef(body);
  if (!plainObject(body.result) || body.result.type !== 'result') throw new FrameError('malformed');
  let artifact: CompleteBody['artifact'] = null;
  if (body.artifact !== null) {
    if (!plainObject(body.artifact) || !exactKeys(body.artifact, ['bundle_sha256', 'bundle_bytes'])
      || typeof body.artifact.bundle_sha256 !== 'string' || !HASH.test(body.artifact.bundle_sha256)
      || !Number.isSafeInteger(body.artifact.bundle_bytes) || (body.artifact.bundle_bytes as number) < 0) {
      throw new FrameError('malformed');
    }
    artifact = { bundle_sha256: body.artifact.bundle_sha256, bundle_bytes: body.artifact.bundle_bytes as number };
  }
  return Object.freeze({ ...ref, last_seq: lastSeq(body.last_seq), result: body.result, artifact });
}
