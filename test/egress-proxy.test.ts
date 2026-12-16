import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { once } from 'node:events';
import { createEgressProxy, isPublicAddress } from '../src/egress-proxy.js';
import type { ConnectEgressPolicy } from '../src/egress-policy.js';

const POLICY: ConnectEgressPolicy = {
  policy_id: 'owner-egress',
  revision: 1,
  workspace_id: 'gubern',
  profile_id: 'claude-owner-subscription',
  mode: 'connect',
  default_action: 'deny',
  hosts: [{ destination_id: 'api-anthropic-com', host: 'api.anthropic.com', port: 443 }],
};

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

/** Envia um CONNECT pelo proxy e devolve a linha de status e o socket (aberto se 200). */
async function tunnel(proxyPort: number, authority: string, method = 'CONNECT'): Promise<{ status: string; socket: Socket }> {
  const socket = connect(proxyPort, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(`${method} ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
  let buffer = '';
  while (!buffer.includes('\r\n\r\n')) {
    const [chunk] = await once(socket, 'data') as [Buffer];
    buffer += chunk.toString('latin1');
  }
  return { status: buffer.split('\r\n')[0]!, socket };
}

async function setup(t: test.TestContext, addresses: readonly string[] | Error = ['203.0.114.10']) {
  const echo = createServer((socket) => socket.pipe(socket));
  const echoPort = await listen(echo);
  const connected: string[] = [];
  const proxy = createEgressProxy({
    policy: POLICY,
    session_id: 'owner-session',
    resolve: async () => { if (addresses instanceof Error) throw addresses; return addresses; },
    connect: (address, port) => { connected.push(`${address}:${port}`); return connect(echoPort, '127.0.0.1'); },
    now: () => new Date('2026-12-16T05:30:00.000Z'),
  });
  const proxyPort = await listen(proxy.server);
  t.after(() => { proxy.server.close(); echo.close(); });
  return { proxy, proxyPort, connected };
}

test('allowed host on 443 opens a tunnel to the verified address and carries bytes', async (t) => {
  const { proxy, proxyPort, connected } = await setup(t);
  const { status, socket } = await tunnel(proxyPort, 'api.anthropic.com:443');
  assert.equal(status, 'HTTP/1.1 200 Connection Established');
  socket.write('ping');
  const [echoed] = await once(socket, 'data') as [Buffer];
  assert.equal(echoed.toString(), 'ping');
  socket.destroy();
  assert.deepEqual(connected, ['203.0.114.10:443']);
  const [event] = proxy.auditLog();
  assert.equal(event!.outcome, 'tunnel_opened');
  assert.equal(event!.authority, 'api.anthropic.com:443');
  assert.ok(Object.isFrozen(event));
});

test('unlisted hosts, other ports and malformed authorities are denied before any resolution', async (t) => {
  const { proxy, proxyPort, connected } = await setup(t);
  for (const authority of ['example.com:443', 'api.anthropic.com:80', 'API.ANTHROPIC.COM.evil.io:443', '127.0.0.1:443', 'api.anthropic.com']) {
    const { status, socket } = await tunnel(proxyPort, authority);
    assert.equal(status, 'HTTP/1.1 403 Forbidden', authority);
    socket.destroy();
  }
  assert.deepEqual(connected, []);
  assert.ok(proxy.auditLog().every((event) => event.outcome === 'policy_denied'));
});

test('a listed host that resolves to any non-public address is refused (DNS rebinding)', async (t) => {
  for (const addresses of [['127.0.0.1'], ['203.0.114.10', '10.0.0.5'], ['169.254.169.254'], ['::1'], ['fd00::1'], []]) {
    const { proxy, proxyPort, connected } = await setup(t, addresses);
    const { status, socket } = await tunnel(proxyPort, 'api.anthropic.com:443');
    assert.equal(status, 'HTTP/1.1 403 Forbidden', addresses.join(','));
    socket.destroy();
    assert.deepEqual(connected, []);
    assert.equal(proxy.auditLog()[0]!.outcome, 'non_public_address');
  }
});

test('resolution failures and non-CONNECT requests fail closed', async (t) => {
  const failing = await setup(t, new Error('ENOTFOUND'));
  const resolved = await tunnel(failing.proxyPort, 'api.anthropic.com:443');
  assert.equal(resolved.status, 'HTTP/1.1 502 Bad Gateway');
  resolved.socket.destroy();
  assert.equal(failing.proxy.auditLog()[0]!.outcome, 'resolve_failed');
  const plain = await setup(t);
  const get = await tunnel(plain.proxyPort, 'http://api.anthropic.com/', 'GET');
  assert.equal(get.status, 'HTTP/1.1 405 Method Not Allowed');
  get.socket.destroy();
  assert.equal(plain.proxy.auditLog()[0]!.outcome, 'method_not_allowed');
});

test('isPublicAddress accepts only globally routable unicast', () => {
  for (const address of ['8.8.8.8', '160.79.104.10', '2607:6bb0::1', '2a00:1450::1']) assert.equal(isPublicAddress(address), true, address);
  for (const address of ['10.1.2.3', '172.20.0.1', '192.168.1.1', '127.0.0.53', '100.64.1.1', '169.254.169.254', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '198.18.0.1', '::', '::1', 'fe80::1', 'fd12::1', 'ff02::1', '::ffff:10.0.0.1', '64:ff9b::a00:1',
    '2001:db8::1', '2002::1', 'not-an-ip']) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test('falls back to the next verified address when one cannot be reached, and fails after all', async (t) => {
  const echo = createServer((socket) => socket.pipe(socket));
  const echoPort = await listen(echo);
  const attempts: string[] = [];
  const make = (reachable: Set<string>) => createEgressProxy({
    policy: POLICY,
    session_id: 'owner-session',
    resolve: async () => ['2607:6bc0::10', '160.79.104.10'],
    connect: (address) => {
      attempts.push(address);
      // Porta fechada simula endereço sem rota; o alcançável vai para o eco local.
      return connect(reachable.has(address) ? echoPort : 1, '127.0.0.1');
    },
  });
  const ok = make(new Set(['160.79.104.10']));
  const okPort = await listen(ok.server);
  const none = make(new Set());
  const nonePort = await listen(none.server);
  t.after(() => { ok.server.close(); none.server.close(); echo.close(); });
  const opened = await tunnel(okPort, 'api.anthropic.com:443');
  assert.equal(opened.status, 'HTTP/1.1 200 Connection Established');
  opened.socket.destroy();
  assert.deepEqual(attempts, ['2607:6bc0::10', '160.79.104.10']);
  assert.equal(ok.auditLog()[0]!.address, '160.79.104.10');
  const failed = await tunnel(nonePort, 'api.anthropic.com:443');
  assert.equal(failed.status, 'HTTP/1.1 502 Bad Gateway');
  failed.socket.destroy();
  assert.equal(none.auditLog()[0]!.outcome, 'upstream_failed');
});
