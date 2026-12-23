import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_BODY_BYTES } from '../src/control-plane-frames.js';
import {
  CONTROL_PLANE_EPHEMERAL_PORT,
  CONTROL_PLANE_LOOPBACK_HOST,
  ControlPlaneHttpServer,
  ControlPlaneServerError,
} from '../src/control-plane-http-server.js';
import { ControlPlaneProcessLock } from '../src/control-plane-lock.js';

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-cp-http-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function sendHttp(
  port: number,
  method: string,
  path: string,
  body: Buffer | string = '',
): Promise<{ readonly status: number; readonly body: string; readonly headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: {
        'content-type': 'application/json',
        'content-length': String(buf.length),
      },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        body: Buffer.concat(chunks).toString('utf8'),
        headers: res.headers as Record<string, string | string[] | undefined>,
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (buf.length > 0) req.write(buf);
    req.end();
  });
}

test('rejects non-loopback hosts and fixed ports before touching lock or socket', async () => {
  await withTempDir(async (dir) => {
    assert.equal(CONTROL_PLANE_LOOPBACK_HOST, '127.0.0.1');
    assert.equal(CONTROL_PLANE_EPHEMERAL_PORT, 0);

    for (const host of ['0.0.0.0', '::', '::1', 'localhost', '192.168.1.10', '']) {
      await assert.rejects(
        () => ControlPlaneHttpServer.start(dir, { host }),
        (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'loopback_only',
        `host=${host}`,
      );
    }
    for (const port of [8080, 3000, 1, -1, 1.5, Number.NaN]) {
      await assert.rejects(
        () => ControlPlaneHttpServer.start(dir, { port }),
        (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'loopback_only',
        `port=${String(port)}`,
      );
    }
  });
});

test('refuses to start without a valid ADR-0052 lock held for the exact state directory', async () => {
  await withTempDir(async (dir) => {
    await withTempDir(async (otherDir) => {
      // acquireLock: false without processLock fails closed.
      await assert.rejects(
        () => ControlPlaneHttpServer.start(dir, { acquireLock: false }),
        (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'lock_required' && !err.message.includes(dir),
      );

      // Released lock fails closed.
      const released = await ControlPlaneProcessLock.acquire(dir);
      await released.release();
      await assert.rejects(
        () => ControlPlaneHttpServer.start(dir, { processLock: released }),
        (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'lock_required',
      );

      // Lock held for a different directory fails closed.
      const otherLock = await ControlPlaneProcessLock.acquire(otherDir);
      try {
        await assert.rejects(
          () => ControlPlaneHttpServer.start(dir, { processLock: otherLock }),
          (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'lock_required',
        );
      } finally {
        await otherLock.release();
      }

      // Contended directory fails closed with lock_required and leaves no server running.
      const holder = await ControlPlaneProcessLock.acquire(dir);
      try {
        await assert.rejects(
          () => ControlPlaneHttpServer.start(dir),
          (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'lock_required' && err.causeCode === 'lock_held',
        );
      } finally {
        await holder.release();
      }
    });
  });
});

test('binds exclusively on 127.0.0.1 ephemeral port with lock, blocks second server, and releases lock cleanly on close', async (t) => {
  await withTempDir(async (dir) => {
    let seenRequests = 0;
    const server = await ControlPlaneHttpServer.start(dir, {
      handler: (req) => {
        seenRequests += 1;
        if (req.method === 'POST' && req.path === '/v1/echo') {
          return { status: 200, body: { echoed: req.rawBody.toString('utf8') } };
        }
        return { status: 404, body: { error: 'not_found' } };
      },
    });
    t.after(async () => { await server.close(); });

    assert.equal(server.address.host, '127.0.0.1');
    assert.ok(server.address.port > 0 && server.address.port <= 65535);
    assert.equal(server.address.baseUrl, `http://127.0.0.1:${server.address.port}`);
    assert.equal(server.lock.held, true);

    // Second server against the same stateDirectory fails closed.
    await assert.rejects(
      () => ControlPlaneHttpServer.start(dir),
      (err: unknown) => err instanceof ControlPlaneServerError && err.code === 'lock_required',
    );

    // Valid route and 404 route work over loopback with cache-control: no-store.
    const okRes = await sendHttp(server.address.port, 'POST', '/v1/echo', '{"ping":1}');
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(okRes.body), { echoed: '{"ping":1}' });

    const notFound = await sendHttp(server.address.port, 'GET', '/v1/unknown');
    assert.equal(notFound.status, 404);
    assert.deepEqual(JSON.parse(notFound.body), { error: 'not_found' });

    // Oversized body (> 1 MiB) is rejected 413 before reaching the handler.
    const countBeforeBig = seenRequests;
    const bigRes = await sendHttp(server.address.port, 'POST', '/v1/echo', Buffer.alloc(MAX_BODY_BYTES + 1, 0x61));
    assert.equal(bigRes.status, 413);
    assert.deepEqual(JSON.parse(bigRes.body), { error: 'body_too_large' });
    assert.equal(seenRequests, countBeforeBig);

    // Closing releases the lock cleanly so a restarted server can bind a fresh ephemeral port.
    await server.close();
    await server.close(); // idempotent close
    assert.equal(server.lock.held, false);

    const restarted = await ControlPlaneHttpServer.start(dir);
    try {
      assert.equal(restarted.address.host, '127.0.0.1');
      assert.ok(restarted.address.port > 0);
      const res = await sendHttp(restarted.address.port, 'GET', '/v1/anything');
      assert.equal(res.status, 404);
    } finally {
      await restarted.close();
    }
  });
});

test('fails closed with 503 lock_lost if an externally owned lock is released while serving', async (t) => {
  await withTempDir(async (dir) => {
    const lock = await ControlPlaneProcessLock.acquire(dir);
    let handlerCalls = 0;
    const server = await ControlPlaneHttpServer.start(dir, {
      processLock: lock,
      handler: () => {
        handlerCalls += 1;
        return { status: 200, body: { ok: true } };
      },
    });
    t.after(async () => {
      await server.close();
      await lock.release().catch(() => undefined);
    });

    const before = await sendHttp(server.address.port, 'GET', '/v1/ping');
    assert.equal(before.status, 200);
    assert.equal(handlerCalls, 1);

    // Release external lock -> next request MUST be refused 503 without calling handler.
    await lock.release();
    const after = await sendHttp(server.address.port, 'GET', '/v1/ping');
    assert.equal(after.status, 503);
    assert.deepEqual(JSON.parse(after.body), { error: 'lock_lost' });
    assert.equal(handlerCalls, 1);
  });
});
