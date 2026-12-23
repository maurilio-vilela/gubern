import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { MAX_BODY_BYTES } from './control-plane-frames.js';
import {
  ControlPlaneLockError,
  ControlPlaneProcessLock,
  type ControlPlaneLockCode,
  type ControlPlaneProcessLockOptions,
} from './control-plane-lock.js';

/**
 * GUB-016 Fatia 3 (AG-07) — servidor HTTP do Control Plane exclusivamente em loopback (`node:http`)
 * condicionado ao lock de processo ADR-0052 (ADR-0057; implementação aprovada pelo operador em 2026-12-22).
 *
 * Invariantes:
 * - Bind exclusivo em `127.0.0.1` com porta efêmera (`0`); qualquer outro host ou porta fixa falha fechado.
 * - Só abre o socket após provar posse do `ControlPlaneProcessLock` para o mesmo `stateDirectory`.
 * - Corpo limitado em fluxo a `MAX_BODY_BYTES` (1 MiB) antes de qualquer parse (`413 body_too_large`).
 * - Confere `lock.assertHeld()` a cada requisição (`503 lock_lost` se o lock tiver sido solto).
 * - `close()` encerra conexões, fecha o socket e libera o lock se adquirido pelo servidor.
 */

export const CONTROL_PLANE_LOOPBACK_HOST = '127.0.0.1';
export const CONTROL_PLANE_EPHEMERAL_PORT = 0;

const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;

export type ControlPlaneServerErrorCode = 'loopback_only' | 'lock_required' | 'bind_failed';

export class ControlPlaneServerError extends Error {
  public readonly code: ControlPlaneServerErrorCode;
  public readonly causeCode: ControlPlaneLockCode | null;

  public constructor(
    code: ControlPlaneServerErrorCode,
    message: string,
    causeCode: ControlPlaneLockCode | null = null,
  ) {
    super(message);
    this.name = 'ControlPlaneServerError';
    this.code = code;
    this.causeCode = causeCode;
  }
}

export interface ControlPlaneHttpRequest {
  readonly method: string;
  readonly path: string;
  readonly rawBody: Buffer;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export interface ControlPlaneHttpResponse {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}

export type ControlPlaneRouteHandler = (
  request: ControlPlaneHttpRequest,
) => ControlPlaneHttpResponse | Promise<ControlPlaneHttpResponse>;

export interface ControlPlaneHttpServerOptions {
  /** Deve ser `'127.0.0.1'` na Fatia 3; qualquer outro valor falha fechado. */
  readonly host?: string;
  /** Deve ser `0` (porta efêmera) na Fatia 3; qualquer outro valor falha fechado. */
  readonly port?: number;
  /** Lock ADR-0052 já adquirido para `stateDirectory`. */
  readonly processLock?: ControlPlaneProcessLock;
  /** Quando `processLock` é omitido, adquire o lock automaticamente se `true` (padrão: `true`). */
  readonly acquireLock?: boolean;
  /** Opções usadas quando o servidor adquire o próprio lock. */
  readonly lockOptions?: ControlPlaneProcessLockOptions;
  /** Quando `processLock` foi fornecido pelo chamador, libera no `close()` se `true` (padrão: `false`). */
  readonly releaseLockOnClose?: boolean;
  /** Manipulador de rotas da API v1 (AG-08); padrão devolve `404 not_found`. */
  readonly handler?: ControlPlaneRouteHandler;
}

export interface ControlPlaneServerAddress {
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly baseUrl: string;
}

function sendJson(
  response: ServerResponse,
  status: number,
  payload: Readonly<Record<string, unknown>>,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
  const headers: Record<string, string | number> = {
    'content-type': 'application/json; charset=utf-8',
    'content-length': encoded.length,
    'cache-control': 'no-store',
    ...(extraHeaders ?? {}),
  };
  response.writeHead(status, headers);
  response.end(encoded);
}

function readBoundedBody(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      request.resume();
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    request.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        settled = true;
        request.removeAllListeners('data');
        request.pause();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function defaultHandler(): ControlPlaneHttpResponse {
  return { status: 404, body: { error: 'not_found' } };
}

export class ControlPlaneHttpServer {
  readonly #server: Server;
  readonly #lock: ControlPlaneProcessLock;
  readonly #releaseLockOnClose: boolean;
  readonly #address: ControlPlaneServerAddress;
  #closed = false;

  private constructor(
    server: Server,
    lock: ControlPlaneProcessLock,
    releaseLockOnClose: boolean,
    address: ControlPlaneServerAddress,
  ) {
    this.#server = server;
    this.#lock = lock;
    this.#releaseLockOnClose = releaseLockOnClose;
    this.#address = address;
  }

  public get address(): ControlPlaneServerAddress {
    return this.#address;
  }

  public get lock(): ControlPlaneProcessLock {
    return this.#lock;
  }

  public get isClosed(): boolean {
    return this.#closed;
  }

  /**
   * Inicia o servidor HTTP do Control Plane em `127.0.0.1:0` após provar posse do lock ADR-0052.
   */
  public static async start(
    stateDirectory: string,
    options: ControlPlaneHttpServerOptions = {},
  ): Promise<ControlPlaneHttpServer> {
    const host = options.host ?? CONTROL_PLANE_LOOPBACK_HOST;
    const port = options.port ?? CONTROL_PLANE_EPHEMERAL_PORT;
    if (host !== CONTROL_PLANE_LOOPBACK_HOST || port !== CONTROL_PLANE_EPHEMERAL_PORT) {
      throw new ControlPlaneServerError(
        'loopback_only',
        'O servidor HTTP do Control Plane na Fatia 3 aceita apenas 127.0.0.1 com porta efêmera (0).',
      );
    }

    let lock: ControlPlaneProcessLock;
    let ownsLock = false;
    if (options.processLock) {
      try {
        await options.processLock.assertHeldFor(stateDirectory);
      } catch (error) {
        const causeCode = error instanceof ControlPlaneLockError ? error.code : null;
        throw new ControlPlaneServerError(
          'lock_required',
          'Lock de processo do Control Plane (ADR-0052) inválido ou não detido para este diretório de estado.',
          causeCode,
        );
      }
      lock = options.processLock;
    } else if (options.acquireLock === false) {
      throw new ControlPlaneServerError(
        'lock_required',
        'Lock de processo do Control Plane (ADR-0052) obrigatório para iniciar o servidor HTTP.',
      );
    } else {
      try {
        lock = await ControlPlaneProcessLock.acquire(stateDirectory, options.lockOptions);
        ownsLock = true;
      } catch (error) {
        const causeCode = error instanceof ControlPlaneLockError ? error.code : null;
        throw new ControlPlaneServerError(
          'lock_required',
          'Não foi possível adquirir o lock de processo do Control Plane (ADR-0052) antes de iniciar o servidor HTTP.',
          causeCode,
        );
      }
    }

    const handler = options.handler ?? defaultHandler;
    const server = createServer((req, res) => {
      void (async () => {
        try {
          try {
            lock.assertHeld();
          } catch {
            req.resume();
            sendJson(res, 503, { error: 'lock_lost' }, { connection: 'close' });
            return;
          }
          const rawBody = await readBoundedBody(req);
          if (rawBody === null) {
            sendJson(res, 413, { error: 'body_too_large' }, { connection: 'close' });
            req.destroy();
            return;
          }
          const rawUrl = req.url ?? '/';
          const pathOnly = rawUrl.split('?')[0] ?? '/';
          const method = (req.method ?? 'GET').toUpperCase();
          const outcome = await handler({
            method,
            path: pathOnly,
            rawBody,
            headers: req.headers as Readonly<Record<string, string | readonly string[] | undefined>>,
          });
          if (!res.headersSent) {
            sendJson(res, outcome.status, outcome.body, outcome.headers);
          }
        } catch {
          if (!res.headersSent) {
            sendJson(res, 500, { error: 'internal_error' });
          }
        }
      })();
    });

    server.headersTimeout = HEADERS_TIMEOUT_MS;
    server.requestTimeout = REQUEST_TIMEOUT_MS;
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

    try {
      const boundPort = await new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen({ host: CONTROL_PLANE_LOOPBACK_HOST, port: CONTROL_PLANE_EPHEMERAL_PORT }, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          if (!addr || typeof addr !== 'object' || addr.address !== CONTROL_PLANE_LOOPBACK_HOST || addr.port <= 0) {
            reject(new Error('invalid_bind_address'));
            return;
          }
          resolve(addr.port);
        });
      });

      const address: ControlPlaneServerAddress = Object.freeze({
        host: CONTROL_PLANE_LOOPBACK_HOST,
        port: boundPort,
        baseUrl: `http://${CONTROL_PLANE_LOOPBACK_HOST}:${boundPort}`,
      });
      const releaseLockOnClose = ownsLock || options.releaseLockOnClose === true;
      return new ControlPlaneHttpServer(server, lock, releaseLockOnClose, address);
    } catch {
      await new Promise<void>((resolve) => {
        try { server.close(() => resolve()); } catch { resolve(); }
      });
      if (ownsLock) {
        await lock.release().catch(() => undefined);
      }
      throw new ControlPlaneServerError(
        'bind_failed',
        'Não foi possível iniciar o servidor HTTP do Control Plane em 127.0.0.1.',
      );
    }
  }

  /** Encerra conexões, fecha o socket e libera o lock (quando de propriedade do servidor). Idempotente. */
  public async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#server.closeIdleConnections?.();
    this.#server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
    });
    if (this.#releaseLockOnClose) {
      await this.#lock.release().catch(() => undefined);
    }
  }
}
