import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { parseApproverRegistry } from '../src/approver-signature.js';
import {
  MAX_ENROLLMENT_INVITE_TTL_MS,
  WORKER_ENROLLMENT_SIGNATURE_CONTEXT,
  WORKER_KEY_PROOF_CONTEXT,
  parseEd25519PublicKeySpki,
  signWorkerEnrollmentInvite,
  signWorkerKeyProof,
  verifyWorkerEnrollmentInvite,
  verifyWorkerEnrollmentSubmission,
  verifyWorkerKeyProof,
  workerEnrollmentInviteHash,
  workerEnrollmentSigningMessage,
  type WorkerEnrollmentInvite,
} from '../src/control-plane-enrollment.js';

const approver = generateKeyPairSync('ed25519');
const otherApprover = generateKeyPairSync('ed25519');
const workerKeys = generateKeyPairSync('ed25519');
const otherWorkerKeys = generateKeyPairSync('ed25519');

const approverSpki = approver.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const workerSpki = workerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function makeRegistry(revokedAt: string | null = null) {
  return parseApproverRegistry({
    version: 1,
    approvers: [{
      approver_id: 'owner-user',
      key_id: 'owner-key-1',
      public_key_spki_base64: approverSpki,
      revoked_at: revokedAt,
    }],
  });
}

function makeInvite(overrides: Partial<WorkerEnrollmentInvite> = {}): WorkerEnrollmentInvite {
  return {
    version: 1,
    worker_id: 'worker-vps-1',
    authority_domain: 'gubern_owner',
    allowed_workspaces: ['ws-alpha', 'ws-beta'],
    allowed_runtime_profiles: ['claude-owner-subscription'],
    max_concurrent_leases: 2,
    issued_at: '2026-12-22T10:00:00.000Z',
    expires_at: '2026-12-22T10:15:00.000Z',
    nonce: 'nonce-1234567890abcdef',
    approved_by: 'owner-user',
    ...overrides,
  };
}

const AT_VALID = new Date('2026-12-22T10:05:00.000Z');

test('valid signed enrollment invite verifies and returns frozen metadata', () => {
  const invite = makeInvite();
  const signed = signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey);
  const res = verifyWorkerEnrollmentInvite(signed, makeRegistry(), AT_VALID);
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'valid');
  assert.equal(res.approver_key_id, 'owner-key-1');
  assert.equal(res.invite_hash, workerEnrollmentInviteHash(invite));
  assert.deepEqual(res.invite, invite);
  assert.ok(Object.isFrozen(res.invite));
  assert.ok(Object.isFrozen(res.invite.allowed_workspaces));
  assert.ok(Object.isFrozen(res.invite.allowed_runtime_profiles));
});

test('signing message is domain-separated with gubern.worker-enrollment.v1:', () => {
  const invite = makeInvite();
  const message = workerEnrollmentSigningMessage(invite).toString('utf8');
  assert.ok(message.startsWith(WORKER_ENROLLMENT_SIGNATURE_CONTEXT));
  assert.equal(message, 'gubern.worker-enrollment.v1:' + workerEnrollmentInviteHash(invite));
  // Signature created over another context (e.g. grant-approval) must fail verification.
  const wrongContextSig = sign(
    null,
    Buffer.from('gubern.grant-approval.v1:' + workerEnrollmentInviteHash(invite), 'utf8'),
    approver.privateKey,
  ).toString('base64');
  const res = verifyWorkerEnrollmentInvite(
    { invite, key_id: 'owner-key-1', signature: wrongContextSig },
    makeRegistry(),
    AT_VALID,
  );
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'signature_invalid');
});

test('tampering with any field of the invite breaks the signature', () => {
  const invite = makeInvite();
  const signed = signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey);
  const mutations: ReadonlyArray<readonly [string, Partial<WorkerEnrollmentInvite>]> = [
    ['worker_id', { worker_id: 'worker-vps-2' }],
    ['authority_domain', { authority_domain: 'tenant' }],
    ['allowed_workspaces', { allowed_workspaces: ['ws-alpha'] }],
    ['allowed_runtime_profiles', { allowed_runtime_profiles: ['other-profile'] }],
    ['max_concurrent_leases', { max_concurrent_leases: 3 }],
    ['issued_at', { issued_at: '2026-12-22T10:00:00.001Z' }],
    ['expires_at', { expires_at: '2026-12-22T10:14:59.999Z' }],
    ['nonce', { nonce: 'nonce-1234567890abcdee' }],
  ];
  for (const [label, patch] of mutations) {
    const tampered = { ...signed, invite: { ...invite, ...patch } };
    const res = verifyWorkerEnrollmentInvite(tampered, makeRegistry(), AT_VALID);
    assert.equal(res.ok, false, label);
    assert.equal(res.reason, 'signature_invalid', label);
  }
  const wrongKeySigned = signWorkerEnrollmentInvite(invite, 'owner-key-1', otherApprover.privateKey);
  const wrongKeyRes = verifyWorkerEnrollmentInvite(wrongKeySigned, makeRegistry(), AT_VALID);
  assert.equal(wrongKeyRes.ok, false);
  assert.equal(wrongKeyRes.reason, 'signature_invalid');
});

test('enforces TTL <= 15 minutes and exact time window boundaries', () => {
  assert.equal(MAX_ENROLLMENT_INVITE_TTL_MS, 15 * 60 * 1000);
  // Exact 15 min boundary is allowed.
  const exactInvite = makeInvite({
    issued_at: '2026-12-22T10:00:00.000Z',
    expires_at: '2026-12-22T10:15:00.000Z',
  });
  const exactSigned = signWorkerEnrollmentInvite(exactInvite, 'owner-key-1', approver.privateKey);
  assert.equal(verifyWorkerEnrollmentInvite(exactSigned, makeRegistry(), new Date('2026-12-22T10:00:00.000Z')).reason, 'valid');
  assert.equal(verifyWorkerEnrollmentInvite(exactSigned, makeRegistry(), new Date('2026-12-22T10:14:59.999Z')).reason, 'valid');
  assert.equal(verifyWorkerEnrollmentInvite(exactSigned, makeRegistry(), new Date('2026-12-22T10:15:00.000Z')).reason, 'expired');
  assert.equal(verifyWorkerEnrollmentInvite(exactSigned, makeRegistry(), new Date('2026-12-22T10:15:00.001Z')).reason, 'expired');
  assert.equal(verifyWorkerEnrollmentInvite(exactSigned, makeRegistry(), new Date('2026-12-22T09:59:59.999Z')).reason, 'not_yet_valid');

  // Exceeding 15 minutes by 1 ms fails closed even if manually signed.
  const overTtlInvite = makeInvite({
    issued_at: '2026-12-22T10:00:00.000Z',
    expires_at: '2026-12-22T10:15:00.001Z',
  });
  assert.throws(() => signWorkerEnrollmentInvite(overTtlInvite, 'owner-key-1', approver.privateKey));
  const forgedOverTtl = {
    invite: overTtlInvite,
    key_id: 'owner-key-1',
    signature: sign(null, workerEnrollmentSigningMessage(overTtlInvite), approver.privateKey).toString('base64'),
  };
  const overRes = verifyWorkerEnrollmentInvite(forgedOverTtl, makeRegistry(), AT_VALID);
  assert.equal(overRes.ok, false);
  assert.equal(overRes.reason, 'ttl_exceeded');
});

test('approver key lookup, mismatch and revocation fail closed', () => {
  const invite = makeInvite();
  const signed = signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey);
  assert.equal(verifyWorkerEnrollmentInvite({ ...signed, key_id: 'unknown-key' }, makeRegistry(), AT_VALID).reason, 'unknown_key');
  const otherApproverInvite = makeInvite({ approved_by: 'agent-ceo' });
  const otherApproverSigned = signWorkerEnrollmentInvite(otherApproverInvite, 'owner-key-1', approver.privateKey);
  assert.equal(verifyWorkerEnrollmentInvite(otherApproverSigned, makeRegistry(), AT_VALID).reason, 'approver_mismatch');
  // Revoked at or before `at` fails closed.
  assert.equal(verifyWorkerEnrollmentInvite(signed, makeRegistry('2026-12-22T10:05:00.000Z'), AT_VALID).reason, 'key_revoked');
  assert.equal(verifyWorkerEnrollmentInvite(signed, makeRegistry('2026-12-22T10:04:59.999Z'), AT_VALID).reason, 'key_revoked');
  // Revoked strictly after `at` still validates historical records.
  assert.equal(verifyWorkerEnrollmentInvite(signed, makeRegistry('2026-12-22T10:05:00.001Z'), AT_VALID).reason, 'valid');
});

test('hostile and malformed invite shapes fail closed without throwing', () => {
  const validSigned = signWorkerEnrollmentInvite(makeInvite(), 'owner-key-1', approver.privateKey);
  const badEnvelope: unknown[] = [
    null,
    undefined,
    'string',
    [],
    {},
    { ...validSigned, extra: true },
    { ...validSigned, key_id: 'Bad Key' },
    { ...validSigned, signature: 'not-64-bytes' },
    { ...validSigned, signature: Buffer.alloc(63).toString('base64') },
    { ...validSigned, signature: Buffer.alloc(65).toString('base64') },
    { ...validSigned, signature: '***invalid-base64***' },
  ];
  for (const input of badEnvelope) {
    const res = verifyWorkerEnrollmentInvite(input, makeRegistry(), AT_VALID);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'malformed');
  }
  const zeroSig = verifyWorkerEnrollmentInvite(
    { ...validSigned, signature: Buffer.alloc(64).toString('base64') },
    makeRegistry(),
    AT_VALID,
  );
  assert.equal(zeroSig.ok, false);
  assert.equal(zeroSig.reason, 'signature_invalid');

  const badInvites: unknown[] = [
    null,
    { ...makeInvite(), version: 2 },
    { ...makeInvite(), extra: 1 },
    { ...makeInvite(), worker_id: '../escape' },
    { ...makeInvite(), worker_id: 'UPPER' },
    { ...makeInvite(), authority_domain: 'admin' },
    { ...makeInvite(), allowed_workspaces: [] },
    { ...makeInvite(), allowed_workspaces: ['ws-a', 'ws-a'] },
    { ...makeInvite(), allowed_workspaces: ['Bad_WS'] },
    { ...makeInvite(), allowed_workspaces: Array.from({ length: 65 }, (_, i) => `ws-${i}`) },
    { ...makeInvite(), allowed_runtime_profiles: [] },
    { ...makeInvite(), allowed_runtime_profiles: ['p1', 'p1'] },
    { ...makeInvite(), allowed_runtime_profiles: Array.from({ length: 33 }, (_, i) => `prof-${i}`) },
    { ...makeInvite(), max_concurrent_leases: 0 },
    { ...makeInvite(), max_concurrent_leases: 1.5 },
    { ...makeInvite(), max_concurrent_leases: 65 },
    { ...makeInvite(), issued_at: '2026-12-22T10:00:00Z' },
    { ...makeInvite(), expires_at: '2026-12-22T10:00:00.000Z' },
    { ...makeInvite(), expires_at: '2026-12-22T09:59:59.000Z' },
    { ...makeInvite(), nonce: 'short' },
    { ...makeInvite(), nonce: 'nonce with spaces 123456' },
    { ...makeInvite(), nonce: 'nonce\ninjection-123456' },
    { ...makeInvite(), approved_by: 'Bad Approver' },
  ];
  for (const badInvite of badInvites) {
    const res = verifyWorkerEnrollmentInvite(
      { ...validSigned, invite: badInvite },
      makeRegistry(),
      AT_VALID,
    );
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'malformed');
  }

  // Invalid `at` date fails closed.
  assert.equal(verifyWorkerEnrollmentInvite(validSigned, makeRegistry(), new Date('invalid')).reason, 'malformed');

  // Non-Ed25519 private key rejected on sign.
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  assert.throws(() => signWorkerEnrollmentInvite(makeInvite(), 'owner-key-1', ec.privateKey));
});

test('worker key proof-of-possession and full enrollment submission verify cleanly and fail closed on tampering', () => {
  const invite = makeInvite();
  const signedInvite = signWorkerEnrollmentInvite(invite, 'owner-key-1', approver.privateKey);
  const proof = signWorkerKeyProof(invite.worker_id, 'wk-1', invite.nonce, workerKeys.privateKey);

  // Proof is domain-separated.
  const wrongProof = sign(
    null,
    Buffer.from('wrong-context:' + invite.nonce, 'utf8'),
    workerKeys.privateKey,
  ).toString('base64');
  assert.ok(WORKER_KEY_PROOF_CONTEXT === 'gubern.worker-key-proof.v1:');

  const validProof = verifyWorkerKeyProof({
    worker_id: invite.worker_id,
    key_id: 'wk-1',
    nonce: invite.nonce,
    public_key_spki_base64: workerSpki,
    proof_signature: proof,
  });
  assert.equal(validProof.ok, true);
  assert.equal(validProof.public_key.asymmetricKeyType, 'ed25519');

  // Tampering worker_id, key_id, nonce, key or signature breaks proof.
  assert.equal(verifyWorkerKeyProof({
    worker_id: 'worker-vps-2', key_id: 'wk-1', nonce: invite.nonce,
    public_key_spki_base64: workerSpki, proof_signature: proof,
  }).reason, 'proof_invalid');
  assert.equal(verifyWorkerKeyProof({
    worker_id: invite.worker_id, key_id: 'wk-2', nonce: invite.nonce,
    public_key_spki_base64: workerSpki, proof_signature: proof,
  }).reason, 'proof_invalid');
  assert.equal(verifyWorkerKeyProof({
    worker_id: invite.worker_id, key_id: 'wk-1', nonce: 'nonce-different-123456',
    public_key_spki_base64: workerSpki, proof_signature: proof,
  }).reason, 'proof_invalid');
  assert.equal(verifyWorkerKeyProof({
    worker_id: invite.worker_id, key_id: 'wk-1', nonce: invite.nonce,
    public_key_spki_base64: otherWorkerKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    proof_signature: proof,
  }).reason, 'proof_invalid');
  assert.equal(verifyWorkerKeyProof({
    worker_id: invite.worker_id, key_id: 'wk-1', nonce: invite.nonce,
    public_key_spki_base64: workerSpki, proof_signature: wrongProof,
  }).reason, 'proof_invalid');

  // Non-Ed25519 or invalid SPKI key fails closed.
  const rsaSpki = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  assert.equal(parseEd25519PublicKeySpki(rsaSpki), null);
  assert.equal(parseEd25519PublicKeySpki('bm90IGEga2V5'), null);
  assert.equal(parseEd25519PublicKeySpki('***'), null);
  assert.equal(verifyWorkerKeyProof({
    worker_id: invite.worker_id, key_id: 'wk-1', nonce: invite.nonce,
    public_key_spki_base64: rsaSpki, proof_signature: proof,
  }).reason, 'invalid_public_key');

  // Full enrollment submission check.
  const okSub = verifyWorkerEnrollmentSubmission({
    signed_invite: signedInvite,
    worker_key_id: 'wk-1',
    public_key_spki_base64: workerSpki,
    proof_signature: proof,
  }, makeRegistry(), AT_VALID);
  assert.equal(okSub.ok, true);
  assert.equal(okSub.worker_key_id, 'wk-1');
  assert.equal(okSub.invite.worker_id, invite.worker_id);

  // Bad proof on valid invite is rejected.
  const badProofSub = verifyWorkerEnrollmentSubmission({
    signed_invite: signedInvite,
    worker_key_id: 'wk-1',
    public_key_spki_base64: workerSpki,
    proof_signature: wrongProof,
  }, makeRegistry(), AT_VALID);
  assert.equal(badProofSub.ok, false);
  assert.equal(badProofSub.reason, 'proof_invalid');

  // Extra field on submission fails closed.
  const extraSub = verifyWorkerEnrollmentSubmission({
    signed_invite: signedInvite,
    worker_key_id: 'wk-1',
    public_key_spki_base64: workerSpki,
    proof_signature: proof,
    extra: 'nope',
  }, makeRegistry(), AT_VALID);
  assert.equal(extraSub.ok, false);
  assert.equal(extraSub.reason, 'malformed');
});
