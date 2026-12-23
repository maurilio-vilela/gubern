import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  LATE_EVENTS_AUDIT_EVENT,
  startControlPlaneLoopbackApi,
} from '../src/control-plane-api.js';
import {
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';
import type { LeaseRecord } from '../src/control-plane-leases.js';
import type { WorkerLeaseCandidate } from '../src/control-plane-worker-leases.js';
import { readEventLedger } from '../src/event-ledger.js';

/**
 * GUB-016 Fatia 3 (AG-10) — prova e2e com worker FAKE em outro processo sobre loopback `127.0.0.1:0`
 * (ADR-0057, docs/55 §10–§12 A6/A7/A8/A9, F1/F3/F4/F6/F8; implementação aprovada em 2026-12-22).
 *
 * Nenhum bind fora de 127.0.0.1, nenhuma porta fixa, nenhum servidor ou subprocesso deixado vivo.
 */

const WORKER_SCRIPT = resolve(process.cwd(), 'dist', 'test', 'fixtures', 'fake-remote-worker.js');
const approver = generateKeyPairSync('ed25519');
const approverSpki = approver.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function makeApproverRegistry() {
  return parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-user',
      key_id: 'owner-key-1',
      public_key_spki_base64: approverSpki,
      revoked_at: null,
    }],
  });
}

function runWorkerSubprocess(
  configPath: string,
  children: Set<ChildProcess>,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [WORKER_SCRIPT, configPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      children.delete(child);
      rejectPromise(err);
    });
    child.on('close', (code) => {
      children.delete(child);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

test('e2e multi-process loopback: worker crash, reconnect, CP restart on new ephemeral port, and late events audit', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'gubern-cp-e2e-'));
  const cpState = join(workDir, 'cp-state');
  const spoolRoot = join(workDir, 'worker-spool');
  const leaseFile = join(workDir, 'lease.json');
  await mkdir(cpState, { recursive: true, mode: 0o700 });
  const children = new Set<ChildProcess>();

  const cand: WorkerLeaseCandidate = {
    workspace_id: 'ws-alpha',
    task_id: `task_${randomUUID()}`,
    authority_domain: 'gubern_owner',
    runtime_profile: 'claude-owner-subscription',
    protocol_version: 'gubern.runtime.v2',
    task_status: 'queued',
    eligible: true,
    local_execution_active: false,
    budget_allowed: true,
    quota_allowed: true,
    session_id: randomUUID(),
    dispatch_id: 'a'.repeat(64),
    attempt_number: 1,
    effect_scope: 'b'.repeat(64),
  };

  let cp = await startControlPlaneLoopbackApi(cpState, {
    approverRegistry: makeApproverRegistry(),
    candidateProvider: () => [cand],
  });

  t.after(async () => {
    for (const child of children) {
      try { child.kill('SIGKILL'); } catch { /* already dead */ }
    }
    await cp.close().catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  });

  const workerKeys = generateKeyPairSync('ed25519');
  const privateKeyPem = workerKeys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const workerSpki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

  const nowMs = Date.now();
  const invite: WorkerEnrollmentInvite = {
    version: 1,
    worker_id: 'worker-e2e-1',
    authority_domain: 'gubern_owner',
    allowed_workspaces: ['ws-alpha'],
    allowed_runtime_profiles: ['claude-owner-subscription'],
    max_concurrent_leases: 2,
    issued_at: new Date(nowMs - 60_000).toISOString(),
    expires_at: new Date(nowMs + 600_000).toISOString(),
    nonce: `enroll-e2e-${randomUUID()}`,
    approved_by: 'owner-user',
  };
  const enrollment = {
    signed_invite: signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey),
    worker_key_id: 'wk-1',
    public_key_spki_base64: workerSpki,
    proof_signature: signWorkerKeyProof('worker-e2e-1', 'wk-1', invite.nonce, workerKeys.privateKey),
  };

  // --- Phase 1: Subprocess #1 enrolls, acquires, flushes 1..2, buffers frame 3, and crashes (exit 42) ---
  const cfg1 = join(workDir, 'cfg1.json');
  await writeFile(cfg1, JSON.stringify({
    mode: 'enroll-acquire-and-crash',
    baseUrl: cp.server.address.baseUrl,
    workerId: 'worker-e2e-1',
    keyId: 'wk-1',
    privateKeyPem,
    spoolRoot,
    leaseFile,
    enrollment,
    acquireNonce: `acq-e2e-${randomUUID()}`,
  }), 'utf8');

  const r1 = await runWorkerSubprocess(cfg1, children);
  assert.equal(r1.code, 42, `expected simulated crash exit 42, stderr=${r1.stderr}`);
  assert.equal(await cp.journal.recordedThrough(cand.session_id), 2);
  const lease = JSON.parse(await readFile(leaseFile, 'utf8')) as LeaseRecord;
  assert.equal(lease.fence, 1);

  // --- Phase 2: Subprocess #2 reopens durable spool, reconnects via GET /v1/leases/{id}, resends frame 3 + 4..5 ---
  const cfg2 = join(workDir, 'cfg2.json');
  await writeFile(cfg2, JSON.stringify({
    mode: 'reconnect-after-crash',
    baseUrl: cp.server.address.baseUrl,
    workerId: 'worker-e2e-1',
    keyId: 'wk-1',
    privateKeyPem,
    spoolRoot,
    leaseFile,
  }), 'utf8');

  const r2 = await runWorkerSubprocess(cfg2, children);
  assert.equal(r2.code, 0, `reconnect failed: stderr=${r2.stderr}`);
  assert.equal(await cp.journal.recordedThrough(cand.session_id), 5);

  // --- Phase 3: Stop CP #1; Subprocess #3 buffers frames 6..7 during outage; restart CP #2 on new ephemeral port ---
  const oldBaseUrl = cp.server.address.baseUrl;
  const deadlineBeforeRestart = (await cp.leases.current(cand.workspace_id, cand.task_id))!.deadline_ms;
  await cp.close();

  const cfg3 = join(workDir, 'cfg3.json');
  await writeFile(cfg3, JSON.stringify({
    mode: 'buffer-and-reconnect-cp-restart',
    baseUrl: oldBaseUrl,
    workerId: 'worker-e2e-1',
    keyId: 'wk-1',
    privateKeyPem,
    spoolRoot,
    leaseFile,
  }), 'utf8');

  const proc3 = spawn(process.execPath, [WORKER_SCRIPT, cfg3], { stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(proc3);
  let proc3Stdout = '';
  let proc3Stderr = '';
  await new Promise<void>((resolveReady, rejectReady) => {
    proc3.stderr.on('data', (d: Buffer) => { proc3Stderr += d.toString('utf8'); });
    proc3.stdout.on('data', (d: Buffer) => {
      proc3Stdout += d.toString('utf8');
      if (proc3Stdout.includes('BUFFERED\n')) resolveReady();
    });
    proc3.once('error', rejectReady);
    proc3.once('close', (code) => {
      if (!proc3Stdout.includes('BUFFERED\n')) rejectReady(new Error(`proc3 exited early (${String(code)}): ${proc3Stderr}`));
    });
  });

  // Restart CP #2 with bootId (extends active lease TTL once) on a brand new ephemeral loopback port.
  cp = await startControlPlaneLoopbackApi(cpState, {
    approverRegistry: makeApproverRegistry(),
    candidateProvider: () => [cand],
    bootId: randomUUID(),
  });
  const deadlineAfterRestart = (await cp.leases.current(cand.workspace_id, cand.task_id))!.deadline_ms;
  assert.equal(deadlineAfterRestart, deadlineBeforeRestart + lease.ttl_ms, 'A7: CP restart extends TTL once');

  // Feed new loopback URL to subprocess #3 so it reconnects, flushes 6..7, and completes the lease.
  proc3.stdin.write(cp.server.address.baseUrl + '\n');
  proc3.stdin.end();
  const proc3Code = await new Promise<number | null>((resolveExit) => {
    proc3.once('close', (code) => {
      children.delete(proc3);
      resolveExit(code);
    });
  });
  assert.equal(proc3Code, 0, `proc3 failed after CP restart: stderr=${proc3Stderr}`);

  const allFrames = await cp.journal.read(cand.session_id, 0, 20);
  assert.deepEqual(allFrames.map((f) => f.seq), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal((await cp.leases.current(cand.workspace_id, cand.task_id))?.state, 'completed');

  // --- Phase 4: Subprocess #4 sends late events on terminal lease -> 409 fenced + audit in ledger + spool purged ---
  const cfg4 = join(workDir, 'cfg4.json');
  await writeFile(cfg4, JSON.stringify({
    mode: 'send-late-after-fenced',
    baseUrl: cp.server.address.baseUrl,
    workerId: 'worker-e2e-1',
    keyId: 'wk-1',
    privateKeyPem,
    spoolRoot,
    leaseFile,
  }), 'utf8');

  const r4 = await runWorkerSubprocess(cfg4, children);
  assert.equal(r4.code, 0, `late events proc4 failed: stderr=${r4.stderr}`);
  const r4Out = JSON.parse(r4.stdout.trim()) as { event: string; late_count: number };
  assert.equal(r4Out.event, 'late_audited_and_purged');
  assert.equal(r4Out.late_count, 2);

  // Terminal lease & journal remain completely untouched; ledger records task.runtime.late_events; spool is purged.
  assert.equal((await cp.leases.current(cand.workspace_id, cand.task_id))?.state, 'completed');
  assert.equal(await cp.journal.recordedThrough(cand.session_id), 7);
  const ledger = await readEventLedger(cpState);
  assert.equal(ledger.some((r) => r.event.event_type === LATE_EVENTS_AUDIT_EVENT), true);
  await assert.rejects(() => stat(join(spoolRoot, cand.session_id)));

  // --- Phase 5: Revoking worker on CP immediately causes subprocess #5 heartbeat to fail 401 ---
  await cp.dispatcher.revokeWorkerAndExpireLeases({
    worker_id: 'worker-e2e-1',
    revoked_by: 'owner-user',
    reason: 'operator_revoked',
  });
  const cfg5 = join(workDir, 'cfg5.json');
  await writeFile(cfg5, JSON.stringify({
    mode: 'heartbeat-after-revoked',
    baseUrl: cp.server.address.baseUrl,
    workerId: 'worker-e2e-1',
    keyId: 'wk-1',
    privateKeyPem,
    spoolRoot,
    leaseFile,
  }), 'utf8');
  const r5 = await runWorkerSubprocess(cfg5, children);
  assert.equal(r5.code, 0, `revoked proc5 failed: stderr=${r5.stderr}`);
  const r5Out = JSON.parse(r5.stdout.trim()) as { status: number; error: string };
  assert.equal(r5Out.status, 401);
  assert.equal(r5Out.error, 'worker_revoked');
});
