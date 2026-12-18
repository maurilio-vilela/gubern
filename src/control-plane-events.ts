import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { authorizationPayloadHash } from './authorization-gateway.js';
import { syncDirectory } from './durable-fs.js';
import type { ControlPlaneProcessLock } from './control-plane-lock.js';

/**
 * GUB-016 Fatia 2 — eventos do Control Plane (docs/55 §7, ADR-0042).
 *
 * - `EventJournal`: registro durável por sessão, um frame por `seq`, gravado uma única vez. Um `seq`
 *   repetido com o mesmo conteúdo é ignorado; com conteúdo diferente é conflito e nada é
 *   sobrescrito. Uma lacuna interrompe o lote: só o prefixo contíguo é gravado.
 * - `StreamRelay`: cache em memória dos últimos eventos por sessão com o `epoch` deste processo. Uma
 *   retomada com `epoch` diferente (o CP reiniciou) ou anterior ao anel recebe `resync`, nunca uma
 *   retomada silenciosamente incompleta; quem recebe `resync` relê o journal.
 * - `StreamSubscriber`: fila limitada por assinante com janela de acks; estourar o teto descarta a
 *   fila e entrega um único `resync`, nunca perde eventos em silêncio.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EVENTS_DIR = join('control-plane', 'events');
export const MAX_FRAME_BYTES = 64 * 1024;
export const MAX_JOURNAL_BYTES = 64 * 1024 * 1024;
export const DEFAULT_RING_EVENTS = 4_000;

export interface StreamFrame {
  readonly seq: number;
  readonly frame: Readonly<Record<string, unknown>>;
}

interface JournalLine {
  readonly seq: number;
  readonly sha256: string;
  readonly frame: Readonly<Record<string, unknown>>;
}

export interface JournalAppendResult {
  /** Maior `seq` contíguo gravado para a sessão (0 se nenhum). */
  readonly recorded_through: number;
  readonly appended: number;
  readonly duplicates: number;
  /** `seq` além de uma lacuna, não gravados neste lote. */
  readonly beyond_gap: number;
}

export class EventConflictError extends Error {
  public readonly seq: number;

  public constructor(seq: number) {
    super(`Evento ${seq} já gravado com conteúdo diferente.`);
    this.seq = seq;
  }
}

function frameBytes(frame: unknown): number {
  return Buffer.byteLength(JSON.stringify(frame), 'utf8');
}

function validFrame(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && typeof (value as Record<string, unknown>).type === 'string';
}

/** Resumo de eventos tardios (lease já fenceado): só contagem e hash, para auditoria (docs/55 §7.3). */
export function lateEventsSummary(frames: readonly StreamFrame[]): { readonly count: number; readonly sha256: string } {
  const hash = createHash('sha256');
  for (const item of [...frames].sort((a, b) => a.seq - b.seq)) {
    hash.update(`${item.seq}:${authorizationPayloadHash(item.frame as Record<string, unknown>)}\n`);
  }
  return { count: frames.length, sha256: hash.digest('hex') };
}

export interface EventJournalOptions {
  /** Pré-condição da Fase 3 (ADR-0052): lock de processo ativo para este diretório de estado. */
  readonly processLock?: ControlPlaneProcessLock;
}

export class EventJournal {
  readonly #directory: string;
  readonly #processLock: ControlPlaneProcessLock | undefined;
  readonly #queues = new Map<string, Promise<unknown>>();

  private constructor(directory: string, options: EventJournalOptions) {
    this.#directory = directory;
    this.#processLock = options.processLock;
  }

  public static async open(stateDirectory: string, options: EventJournalOptions = {}): Promise<EventJournal> {
    if (options.processLock) {
      await options.processLock.assertHeldFor(stateDirectory);
    }
    const root = await realpath(stateDirectory);
    const directory = join(root, EVENTS_DIR);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return new EventJournal(directory, options);
  }

  /** Grava o prefixo contíguo do lote; quem chama já conferiu o fence do lease. */
  public append(sessionId: string, frames: readonly StreamFrame[]): Promise<JournalAppendResult> {
    if (!UUID.test(sessionId)) return Promise.reject(new Error('Sessão inválida.'));
    for (const item of frames) {
      if (!Number.isSafeInteger(item.seq) || item.seq < 1 || !validFrame(item.frame) || frameBytes(item.frame) > MAX_FRAME_BYTES) {
        return Promise.reject(new Error('Frame inválido.'));
      }
    }
    return this.serialize(sessionId, async () => {
      this.#processLock?.assertHeld();
      const existing = await this.load(sessionId);
      let last = existing.length;
      let appended = 0;
      let duplicates = 0;
      let beyondGap = 0;
      const lines: JournalLine[] = [];
      for (const item of [...frames].sort((a, b) => a.seq - b.seq)) {
        const sha256 = authorizationPayloadHash(item.frame as Record<string, unknown>);
        const known = item.seq <= existing.length ? existing[item.seq - 1] : lines.find((line) => line.seq === item.seq);
        if (known) {
          if (known.sha256 !== sha256) throw new EventConflictError(item.seq);
          duplicates += 1;
        } else if (item.seq === last + 1) {
          lines.push({ seq: item.seq, sha256, frame: item.frame });
          last = item.seq;
          appended += 1;
        } else {
          beyondGap += 1;
        }
      }
      if (lines.length > 0) await this.write(sessionId, lines);
      return { recorded_through: last, appended, duplicates, beyond_gap: beyondGap };
    });
  }

  /** Eventos gravados com `seq > afterSeq`, em ordem, até `limit`. */
  public async read(sessionId: string, afterSeq = 0, limit = 1_000): Promise<readonly StreamFrame[]> {
    if (!UUID.test(sessionId) || !Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new Error('Leitura inválida.');
    const lines = await this.load(sessionId);
    return lines.slice(afterSeq, afterSeq + limit).map((line) => ({ seq: line.seq, frame: line.frame }));
  }

  public async recordedThrough(sessionId: string): Promise<number> {
    if (!UUID.test(sessionId)) throw new Error('Sessão inválida.');
    return (await this.load(sessionId)).length;
  }

  private path(sessionId: string): string {
    return join(this.#directory, `${sessionId}.ndjson`);
  }

  /** Lê e valida o journal: `seq` contíguos desde 1 e hash coerente com o frame. */
  private async load(sessionId: string): Promise<readonly JournalLine[]> {
    let text: string;
    try {
      const handle = await open(this.path(sessionId), 'r');
      try {
        if ((await handle.stat()).size > MAX_JOURNAL_BYTES) throw new Error('Journal de eventos excede o limite.');
        text = await handle.readFile('utf8');
      } finally { await handle.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    if (text.length > 0 && !text.endsWith('\n')) throw new Error('Journal de eventos truncado.');
    return text.split('\n').filter((line) => line.length > 0).map((line, index) => {
      let value: JournalLine;
      try { value = JSON.parse(line) as JournalLine; } catch { throw new Error('Journal de eventos corrompido.'); }
      if (value.seq !== index + 1 || !validFrame(value.frame)
        || value.sha256 !== authorizationPayloadHash(value.frame as Record<string, unknown>)) {
        throw new Error('Journal de eventos corrompido.');
      }
      return value;
    });
  }

  private async write(sessionId: string, lines: readonly JournalLine[]): Promise<void> {
    const path = this.path(sessionId);
    let created = false;
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(path, 'ax', 0o600);
      created = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      handle = await open(path, 'a', 0o600);
    }
    try {
      await handle.writeFile(lines.map((line) => JSON.stringify(line)).join('\n') + '\n', 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
    if (created) await syncDirectory(this.#directory);
  }

  private serialize<T>(key: string, step: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(step);
    const tail = run.catch(() => undefined);
    this.#queues.set(key, tail);
    void tail.then(() => { if (this.#queues.get(key) === tail) this.#queues.delete(key); });
    return run;
  }
}

export type ResumeResult =
  | { readonly kind: 'events'; readonly epoch: string; readonly events: readonly StreamFrame[] }
  | { readonly kind: 'resync'; readonly epoch: string; readonly reason: 'epoch_changed' | 'out_of_ring' };

export interface SubscriberLimits {
  /** Eventos entregues e ainda sem ack. */
  readonly window: number;
  readonly max_queued_events: number;
  readonly max_queued_bytes: number;
}

export const DEFAULT_SUBSCRIBER_LIMITS: SubscriberLimits = Object.freeze({
  window: 64,
  max_queued_events: 10_000,
  max_queued_bytes: 8 * 1024 * 1024,
});

export type SubscriberDelivery =
  | { readonly kind: 'events'; readonly events: readonly StreamFrame[] }
  | { readonly kind: 'resync' }
  | { readonly kind: 'idle' };

export class StreamSubscriber {
  readonly #limits: SubscriberLimits;
  readonly #queue: StreamFrame[] = [];
  #queuedBytes = 0;
  #inflight: number[] = [];
  #resync = false;
  #closed = false;

  public constructor(limits: SubscriberLimits) {
    if (!Number.isSafeInteger(limits.window) || limits.window < 1
      || !Number.isSafeInteger(limits.max_queued_events) || limits.max_queued_events < 1
      || !Number.isSafeInteger(limits.max_queued_bytes) || limits.max_queued_bytes < 1) {
      throw new Error('Limites de assinante inválidos.');
    }
    this.#limits = limits;
  }

  public get closed(): boolean {
    return this.#closed;
  }

  /** Enfileira; estouro de qualquer teto descarta a fila e marca `resync`. */
  public offer(event: StreamFrame): void {
    if (this.#closed || this.#resync) return;
    const bytes = frameBytes(event.frame);
    if (this.#queue.length + 1 > this.#limits.max_queued_events || this.#queuedBytes + bytes > this.#limits.max_queued_bytes) {
      this.#queue.length = 0;
      this.#queuedBytes = 0;
      this.#inflight = [];
      this.#resync = true;
      return;
    }
    this.#queue.push(event);
    this.#queuedBytes += bytes;
  }

  /** Entrega até completar a janela de eventos sem ack; `resync` é entregue uma vez e encerra. */
  public take(): SubscriberDelivery {
    if (this.#closed) return { kind: 'idle' };
    if (this.#resync) {
      this.#closed = true;
      return { kind: 'resync' };
    }
    const room = this.#limits.window - this.#inflight.length;
    if (room <= 0 || this.#queue.length === 0) return { kind: 'idle' };
    const events = this.#queue.splice(0, room);
    for (const event of events) {
      this.#queuedBytes -= frameBytes(event.frame);
      this.#inflight.push(event.seq);
    }
    return { kind: 'events', events };
  }

  /** Ack cumulativo: libera da janela todos os eventos com `seq <= upTo`. */
  public ack(upTo: number): void {
    this.#inflight = this.#inflight.filter((seq) => seq > upTo);
  }

  public close(): void {
    this.#closed = true;
    this.#queue.length = 0;
    this.#inflight = [];
  }
}

export class StreamRelay {
  public readonly epoch: string = randomUUID();
  readonly #ringSize: number;
  readonly #rings = new Map<string, StreamFrame[]>();
  readonly #subscribers = new Map<string, Set<StreamSubscriber>>();

  public constructor(ringSize = DEFAULT_RING_EVENTS) {
    if (!Number.isSafeInteger(ringSize) || ringSize < 1) throw new Error('Tamanho de anel inválido.');
    this.#ringSize = ringSize;
  }

  /** Publica um evento já gravado no journal; `seq` precisa seguir o último publicado. */
  public publish(sessionId: string, event: StreamFrame): void {
    const ring = this.#rings.get(sessionId) ?? [];
    const last = ring.at(-1)?.seq ?? event.seq - 1;
    if (event.seq !== last + 1) throw new Error('Publicação fora de ordem.');
    ring.push(event);
    if (ring.length > this.#ringSize) ring.shift();
    this.#rings.set(sessionId, ring);
    for (const subscriber of this.#subscribers.get(sessionId) ?? []) subscriber.offer(event);
  }

  /** Retomada a partir de `(epoch, afterSeq)`; fora do anel ou de outro processo → `resync`. */
  public resume(sessionId: string, epoch: string | null, afterSeq: number): ResumeResult {
    if (epoch !== null && epoch !== this.epoch) return { kind: 'resync', epoch: this.epoch, reason: 'epoch_changed' };
    const ring = this.#rings.get(sessionId) ?? [];
    const first = ring[0]?.seq;
    const last = ring.at(-1)?.seq ?? 0;
    if (afterSeq > last) return { kind: 'resync', epoch: this.epoch, reason: 'out_of_ring' };
    if (first !== undefined && afterSeq < first - 1) return { kind: 'resync', epoch: this.epoch, reason: 'out_of_ring' };
    if (first === undefined && afterSeq !== 0) return { kind: 'resync', epoch: this.epoch, reason: 'out_of_ring' };
    return { kind: 'events', epoch: this.epoch, events: ring.filter((event) => event.seq > afterSeq) };
  }

  public subscribe(sessionId: string, limits: SubscriberLimits = DEFAULT_SUBSCRIBER_LIMITS): StreamSubscriber {
    const subscriber = new StreamSubscriber(limits);
    const set = this.#subscribers.get(sessionId) ?? new Set<StreamSubscriber>();
    set.add(subscriber);
    this.#subscribers.set(sessionId, set);
    return subscriber;
  }

  public unsubscribe(sessionId: string, subscriber: StreamSubscriber): void {
    subscriber.close();
    this.#subscribers.get(sessionId)?.delete(subscriber);
  }
}
