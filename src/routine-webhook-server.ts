import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { SecretVault } from './secret-vault.js';
import type { DurableRoutineRegistry } from './routine-registry.js';
import { handleRoutineWebhook, webhookHttpStatus, WEBHOOK_MAX_BODY_BYTES, type WebhookResult } from './routine-webhook.js';

/**
 * Endpoint HTTP do webhook de rotinas (docs/57 §13).
 *
 * `POST /routines/<routine_id>/webhook` com os cabeçalhos `x-gubern-timestamp`, `x-gubern-nonce` e
 * `x-gubern-signature`. Toda a verificação é de `handleRoutineWebhook`; aqui só o transporte:
 *
 * - escuta só em 127.0.0.1: expor à internet é decisão do dono, por proxy reverso com TLS;
 * - corpo limitado a 256 KiB lido em fluxo (a conexão é cortada ao passar do limite);
 * - tempos máximos de cabeçalho e requisição contra conexões lentas;
 * - entregas tratadas uma de cada vez no processo (o ledger arbitra entre processos);
 * - a resposta pública não diz o motivo da recusa; o motivo vai só para o observador local.
 */

export const WEBHOOK_PATH = /^\/routines\/([a-z0-9][a-z0-9-]{0,63})\/webhook$/;
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 15_000;

export interface WebhookServerOptions {
  readonly registry: DurableRoutineRegistry;
  readonly vault: SecretVault;
  readonly now?: () => Date;
  /** Observador local (log do operador): recebe o desfecho com o motivo, nunca o corpo. */
  readonly onResult?: (routineId: string, result: WebhookResult) => void;
}

function header(request: IncomingMessage, name: string): string {
  const value = request.headers[name];
  return typeof value === 'string' ? value : '';
}

function send(response: ServerResponse, status: number): void {
  const body = JSON.stringify({ status: status === 202 ? 'accepted' : 'rejected' });
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
  response.end(body);
}

function readBody(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > WEBHOOK_MAX_BODY_BYTES) { resolve(null); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > WEBHOOK_MAX_BODY_BYTES) { request.removeAllListeners('data'); request.pause(); resolve(null); return; }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

export function createRoutineWebhookServer(options: WebhookServerOptions): Server {
  const now = options.now ?? (() => new Date());
  let queue: Promise<unknown> = Promise.resolve();
  const server = createServer(async (request, response) => {
    try {
      const match = WEBHOOK_PATH.exec((request.url ?? '').split('?')[0] ?? '');
      if (!match) { send(response, 404); request.resume(); return; }
      if (request.method !== 'POST') { response.setHeader('allow', 'POST'); send(response, 405); request.resume(); return; }
      const body = await readBody(request);
      if (body === null) {
        response.setHeader('connection', 'close');
        send(response, 413);
        request.destroy();
        return;
      }
      const routineId = match[1]!;
      const delivery = {
        routine_id: routineId,
        timestamp: header(request, 'x-gubern-timestamp'),
        nonce: header(request, 'x-gubern-nonce'),
        signature: header(request, 'x-gubern-signature'),
        body,
      };
      const run = queue.then(() => handleRoutineWebhook(options.registry, options.vault, delivery, now()));
      queue = run.catch(() => undefined);
      const result = await run;
      options.onResult?.(routineId, result);
      send(response, webhookHttpStatus(result));
    } catch {
      // Erro interno (ledger, disco): 503 sem detalhe; o próximo envio do emissor tenta de novo.
      if (!response.headersSent) send(response, 503);
    }
  });
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  return server;
}

/** Sobe o servidor só em loopback e resolve com a porta efetiva. */
export function listenLoopback(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port }, () => {
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : port);
    });
  });
}
