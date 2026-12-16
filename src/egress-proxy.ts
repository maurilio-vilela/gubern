import { createServer, type IncomingMessage, type Server } from 'node:http';
import { lookup } from 'node:dns/promises';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { EgressPolicyEvaluator, type ConnectEgressPolicy } from './egress-policy.js';

/**
 * GUB-008 Fatia 6 — proxy CONNECT de egress por nome de host (ADR-0038 §1, docs/49 §6, docs/51 §14).
 *
 * Cada túnel é decidido pelo `EgressPolicyEvaluator.evaluateConnect` (host exato e porta declarados,
 * default deny). Depois da decisão o nome é resolvido uma vez, todos os endereços precisam ser
 * públicos e a conexão vai para o endereço já verificado (sem segunda resolução), o que impede
 * DNS rebinding para loopback, redes privadas ou metadata. O proxy não termina TLS, não lê nem injeta
 * credenciais e só registra metadados.
 */

export type ProxyOutcome =
  | 'tunnel_opened'
  | 'policy_denied'
  | 'resolve_failed'
  | 'non_public_address'
  | 'upstream_failed'
  | 'method_not_allowed';

export interface ProxyAuditEvent {
  readonly sequence: number;
  readonly at: string;
  readonly request_id: string;
  readonly authority: string | null;
  readonly outcome: ProxyOutcome;
  readonly policy_reason: string | null;
  readonly address: string | null;
}

export interface EgressProxyOptions {
  readonly policy: ConnectEgressPolicy;
  readonly session_id: string;
  readonly evaluator?: EgressPolicyEvaluator;
  /** Injetáveis só para testes. */
  readonly resolve?: (host: string) => Promise<readonly string[]>;
  readonly connect?: (address: string, port: number) => Socket;
  readonly now?: () => Date;
  readonly on_audit?: (event: ProxyAuditEvent) => void;
  readonly max_connections?: number;
  readonly idle_timeout_ms?: number;
  readonly connect_timeout_ms?: number;
}

export interface EgressProxy {
  readonly server: Server;
  readonly auditLog: () => readonly ProxyAuditEvent[];
}

function ipv4ToInt(address: string): number {
  return address.split('.').reduce((acc, part) => (acc * 256) + Number(part), 0);
}

const IPV4_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
];

/** Endereço roteável na internet pública; tudo que não for comprovadamente público é recusado. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4ToInt(address);
    return !IPV4_BLOCKED.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return ((value & mask) >>> 0) === ((ipv4ToInt(base) & mask) >>> 0);
    });
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]!);
    if (lower === '::' || lower === '::1') return false;
    // Só unicast global (2000::/3), excluindo documentação, 6to4/Teredo, NAT64 e ORCHID.
    if (!/^[23]/.test(lower)) return false;
    return !/^(2001:db8:|2001:0?:|2001:1[0-9a-f]:|2002:|64:ff9b:|3fff:)/.test(lower);
  }
  return false;
}

const AUTHORITY = /^([a-z0-9.-]{1,253}):([0-9]{1,5})$/;

export function createEgressProxy(options: EgressProxyOptions): EgressProxy {
  const evaluator = options.evaluator ?? new EgressPolicyEvaluator();
  const resolve = options.resolve ?? (async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address));
  const connect = options.connect ?? ((address: string, port: number) => netConnect({ host: address, port }));
  const now = options.now ?? (() => new Date());
  const idleTimeout = options.idle_timeout_ms ?? 120_000;
  const connectTimeout = options.connect_timeout_ms ?? 5_000;
  const audit: ProxyAuditEvent[] = [];
  let counter = 0;

  const record = (requestId: string, authority: string | null, outcome: ProxyOutcome, policyReason: string | null, address: string | null): void => {
    const event = Object.freeze({
      sequence: audit.length + 1, at: now().toISOString(), request_id: requestId,
      authority, outcome, policy_reason: policyReason, address,
    });
    audit.push(event);
    options.on_audit?.(event);
  };

  const reject = (socket: Socket, status: string): void => {
    if (!socket.destroyed) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  const server = createServer((request, response) => {
    counter += 1;
    record(`r-${counter}`, null, 'method_not_allowed', null, null);
    response.writeHead(405, { Connection: 'close', 'Content-Length': '0' }).end();
    request.resume();
  });
  if (options.max_connections !== undefined) server.maxConnections = options.max_connections;

  server.on('connect', (request: IncomingMessage, client: Socket, head: Buffer) => {
    counter += 1;
    const requestId = `r-${counter}`;
    const rawAuthority = typeof request.url === 'string' ? request.url.toLowerCase() : '';
    const authority = AUTHORITY.test(rawAuthority) ? rawAuthority : null;
    client.setTimeout(idleTimeout, () => client.destroy());
    client.on('error', () => client.destroy());
    const decision = evaluator.evaluateConnect({
      version: 1,
      policy: options.policy,
      request: {
        request_id: requestId,
        session_id: options.session_id,
        workspace_id: options.policy.workspace_id,
        profile_id: options.policy.profile_id,
        authority: rawAuthority,
      },
    });
    if (!decision.allowed || authority === null) {
      record(requestId, authority, 'policy_denied', decision.reason, null);
      reject(client, '403 Forbidden');
      return;
    }
    const [, host, portText] = authority.match(AUTHORITY)!;
    const port = Number(portText);
    void (async () => {
      let addresses: readonly string[];
      try {
        addresses = await resolve(host!);
      } catch {
        record(requestId, authority, 'resolve_failed', decision.reason, null);
        reject(client, '502 Bad Gateway');
        return;
      }
      if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
        record(requestId, authority, 'non_public_address', decision.reason, null);
        reject(client, '403 Forbidden');
        return;
      }
      // Tenta os endereços já verificados em ordem (ex.: IPv6 sem rota no host cai para IPv4),
      // sem nova resolução; cada tentativa tem prazo próprio.
      const openUpstream = (index: number): void => {
        if (client.destroyed) return;
        if (index >= addresses.length) {
          record(requestId, authority, 'upstream_failed', decision.reason, null);
          reject(client, '502 Bad Gateway');
          return;
        }
        const address = addresses[index]!;
        const upstream = connect(address, port);
        let opened = false;
        upstream.setTimeout(connectTimeout, () => {
          if (!opened) upstream.destroy(new Error('connect timeout'));
        });
        upstream.once('connect', () => {
          opened = true;
          upstream.setTimeout(idleTimeout, () => upstream.destroy());
          record(requestId, authority, 'tunnel_opened', decision.reason, address);
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length > 0) upstream.write(head);
          upstream.pipe(client);
          client.pipe(upstream);
          client.once('close', () => upstream.destroy());
          upstream.once('close', () => client.destroy());
        });
        upstream.once('error', () => {
          upstream.destroy();
          if (opened) client.destroy();
          else openUpstream(index + 1);
        });
      };
      openUpstream(0);
    })();
  });

  return { server, auditLog: () => Object.freeze([...audit]) };
}
