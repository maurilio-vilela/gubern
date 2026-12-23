import { createPrivateKey } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import type { WorkerEnrollmentSubmission } from '../../src/control-plane-enrollment.js';
import type { LeaseRecord, LeaseRef } from '../../src/control-plane-leases.js';
import {
  ControlPlaneWorkerClient,
  WorkerEventSpool,
} from '../../src/control-plane-worker-client.js';

/**
 * Worker FAKE executado em subprocesso separado para a suíte e2e da Fatia 3 (AG-10, GUB-016).
 * Comunica-se exclusivamente com o Control Plane em loopback (`127.0.0.1:<porta efêmera>`) usando
 * chaves temporárias geradas pelo teste (nunca lê credenciais reais do usuário).
 */

interface FakeWorkerConfig {
  readonly mode:
    | 'enroll-acquire-and-crash'
    | 'reconnect-after-crash'
    | 'buffer-and-reconnect-cp-restart'
    | 'send-late-after-fenced'
    | 'heartbeat-after-revoked';
  readonly baseUrl: string;
  readonly workerId: string;
  readonly keyId: string;
  readonly privateKeyPem: string;
  readonly spoolRoot: string;
  readonly leaseFile: string;
  readonly enrollment?: WorkerEnrollmentSubmission;
  readonly acquireNonce?: string;
}

function refOf(lease: LeaseRecord): LeaseRef {
  return {
    workspace_id: lease.workspace_id,
    task_id: lease.task_id,
    lease_id: lease.lease_id,
    fence: lease.fence,
  };
}

function readOneLineFromStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8');
      const idx = buffer.indexOf('\n');
      if (idx >= 0) {
        process.stdin.off('data', onData);
        process.stdin.off('end', onEnd);
        resolve(buffer.slice(0, idx).trim());
      }
    };
    const onEnd = (): void => {
      const trimmed = buffer.trim();
      if (trimmed.length > 0) resolve(trimmed);
      else reject(new Error('stdin_closed_before_line'));
    };
    process.stdin.on('data', onData);
    process.stdin.once('end', onEnd);
    process.stdin.resume();
  });
}

async function main(): Promise<void> {
  const configPath = process.argv[2];
  if (!configPath) throw new Error('missing_config_path');
  const cfg = JSON.parse(await readFile(configPath, 'utf8')) as FakeWorkerConfig;
  const privateKey = createPrivateKey(cfg.privateKeyPem);
  const client = new ControlPlaneWorkerClient({
    baseUrl: cfg.baseUrl,
    workerId: cfg.workerId,
    keyId: cfg.keyId,
    privateKey,
    maxBatchSize: 2,
  });

  if (cfg.mode === 'enroll-acquire-and-crash') {
    if (!cfg.enrollment || !cfg.acquireNonce) throw new Error('missing_enrollment');
    const enr = await client.enroll(cfg.enrollment);
    if (enr.status !== 201) throw new Error(`enroll_failed:${enr.status}:${enr.error ?? ''}`);
    const acq = await client.acquireLease(cfg.acquireNonce);
    if (acq.status !== 200 || !acq.lease) throw new Error(`acquire_failed:${acq.status}`);
    await writeFile(cfg.leaseFile, JSON.stringify(acq.lease), 'utf8');

    const spool = await WorkerEventSpool.open(cfg.spoolRoot, acq.lease.session_id);
    await spool.append({ type: 'text_delta', text: 'proc1-frame-1' });
    await spool.append({ type: 'text_delta', text: 'proc1-frame-2' });
    const flushed = await client.flushSpool(refOf(acq.lease), spool);
    if (flushed.status !== 'ok' || flushed.acked_seq !== 2) {
      throw new Error(`flush_failed:${flushed.status}:${flushed.acked_seq}`);
    }
    // Frame 3 gravado no spool local, mas o processo cai antes de enviar ao CP.
    await spool.append({ type: 'text_delta', text: 'proc1-stranded-frame-3' });
    process.stdout.write(JSON.stringify({ event: 'crashed_with_stranded_frame', acked_seq: spool.ackedSeq, last_seq: spool.lastSeq }) + '\n');
    process.exit(42);
  }

  const lease = JSON.parse(await readFile(cfg.leaseFile, 'utf8')) as LeaseRecord;
  const ref = refOf(lease);

  if (cfg.mode === 'reconnect-after-crash') {
    const spool = await WorkerEventSpool.open(cfg.spoolRoot, lease.session_id);
    const rec = await client.reconnectAndFlush(ref, spool);
    if (rec.status !== 'ok' || rec.acked_seq !== 3) {
      throw new Error(`reconnect_failed:${rec.status}:${rec.acked_seq}`);
    }
    await spool.append({ type: 'text_delta', text: 'proc2-frame-4' });
    await spool.append({ type: 'text_delta', text: 'proc2-frame-5' });
    const flushed = await client.flushSpool(ref, spool);
    if (flushed.status !== 'ok' || flushed.acked_seq !== 5) {
      throw new Error(`proc2_flush_failed:${flushed.status}`);
    }
    const hb = await client.heartbeat(ref, spool.ackedSeq);
    if (hb.status !== 200) throw new Error(`hb_failed:${hb.status}`);
    process.stdout.write(JSON.stringify({ event: 'reconnected_ok', acked_seq: spool.ackedSeq }) + '\n');
    return;
  }

  if (cfg.mode === 'buffer-and-reconnect-cp-restart') {
    const spool = await WorkerEventSpool.open(cfg.spoolRoot, lease.session_id);
    await spool.append({ type: 'text_delta', text: 'proc3-during-outage-6' });
    await spool.append({ type: 'text_delta', text: 'proc3-during-outage-7' });
    const downRes = await client.flushSpool(ref, spool);
    if (downRes.status !== 'transport_error') {
      throw new Error(`expected_transport_error_got:${downRes.status}`);
    }
    // Sinaliza ao orquestrador do teste que os frames estão no spool durável e aguarda nova porta efêmera.
    process.stdout.write('BUFFERED\n');
    const newBaseUrl = await readOneLineFromStdin();
    client.setBaseUrl(newBaseUrl);

    const rec = await client.reconnectAndFlush(ref, spool);
    if (rec.status !== 'ok' || rec.acked_seq !== 7) {
      throw new Error(`cp_restart_reconnect_failed:${rec.status}:${rec.acked_seq}`);
    }
    const comp = await client.complete({
      ...ref,
      last_seq: spool.ackedSeq,
      result: { type: 'result', status: 'succeeded' },
      artifact: null,
    });
    if (comp.status !== 200) throw new Error(`complete_failed:${comp.status}`);
    process.stdout.write(JSON.stringify({ event: 'completed_after_cp_restart', acked_seq: spool.ackedSeq }) + '\n');
    return;
  }

  if (cfg.mode === 'send-late-after-fenced') {
    const spool = await WorkerEventSpool.open(cfg.spoolRoot, lease.session_id);
    await spool.append({ type: 'text_delta', text: 'proc4-late-8' });
    await spool.append({ type: 'text_delta', text: 'proc4-late-9' });
    const res = await client.reconnectAndFlush(ref, spool);
    if (res.status !== 'fenced' || res.late_events_recorded !== true) {
      throw new Error(`expected_fenced_late_got:${res.status}:${String(res.late_events_recorded)}`);
    }
    await spool.purge();
    process.stdout.write(JSON.stringify({
      event: 'late_audited_and_purged',
      late_count: res.late_count ?? 0,
    }) + '\n');
    return;
  }

  if (cfg.mode === 'heartbeat-after-revoked') {
    const hb = await client.heartbeat(ref, 0);
    process.stdout.write(JSON.stringify({ event: 'heartbeat_result', status: hb.status, error: hb.error ?? null }) + '\n');
  }
}

main().catch((error: unknown) => {
  process.stderr.write(String(error instanceof Error ? error.message : error) + '\n');
  process.exit(1);
});
