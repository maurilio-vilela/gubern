import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  GRANT_APPROVAL_SIGNATURE_CONTEXT,
  grantApprovalSigningMessage,
  parseApproverRegistry,
  signGrantApproval,
  verifyGrantApprovalSignature,
} from '../src/approver-signature.js';
import type { GrantIssuanceApproval } from '../src/connector-grants.js';

const APPROVAL: GrantIssuanceApproval = {
  approval_id: 'approval-1',
  approver_type: 'human',
  approved_by: 'owner-user',
  approved_at: '2026-12-16T10:00:00.000Z',
  expires_at: '2026-12-16T10:30:00.000Z',
  issuance_hash: 'a'.repeat(64),
};
const AT = new Date('2026-12-16T10:05:00.000Z');
const CHANGED = {
  approval_id: 'approval-2',
  approved_at: '2026-12-16T10:00:00.001Z',
  expires_at: '2026-12-16T10:31:00.000Z',
  issuance_hash: 'b'.repeat(64),
} as const;

const owner = generateKeyPairSync('ed25519');
const ownerPublic = owner.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

function registry(revokedAt: string | null = null) {
  return parseApproverRegistry({
    version: 1,
    approvers: [{ approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: ownerPublic, revoked_at: revokedAt }],
  });
}

test('a signature over the approval verifies and any field change breaks it', () => {
  const signed = signGrantApproval(APPROVAL, 'owner-key-1', owner.privateKey);
  assert.equal(verifyGrantApprovalSignature(signed, registry(), AT).reason, 'valid');
  for (const field of ['approval_id', 'approved_at', 'expires_at', 'issuance_hash'] as const) {
    const changed = { ...signed, approval: { ...APPROVAL, [field]: CHANGED[field] } };
    assert.equal(verifyGrantApprovalSignature(changed, registry(), AT).reason, 'signature_invalid', field);
  }
});

test('the signed message is domain separated', () => {
  assert.ok(grantApprovalSigningMessage(APPROVAL).toString('utf8').startsWith(GRANT_APPROVAL_SIGNATURE_CONTEXT));
});

test('verification fails closed on key, approver and shape problems', () => {
  const signed = signGrantApproval(APPROVAL, 'owner-key-1', owner.privateKey);
  assert.equal(verifyGrantApprovalSignature({ ...signed, key_id: 'other-key' }, registry(), AT).reason, 'unknown_key');
  assert.equal(verifyGrantApprovalSignature({ ...signed, approval: { ...APPROVAL, approved_by: 'agent-ceo' } }, registry(), AT).reason, 'approver_mismatch');
  assert.equal(verifyGrantApprovalSignature({ ...signed, signature: 'AAAA' }, registry(), AT).reason, 'malformed');
  assert.equal(verifyGrantApprovalSignature({ ...signed, extra: true }, registry(), AT).reason, 'malformed');
  assert.equal(verifyGrantApprovalSignature(null, registry(), AT).reason, 'malformed');
  assert.equal(verifyGrantApprovalSignature(signed, registry('2026-12-16T10:05:00.000Z'), AT).reason, 'key_revoked');
  assert.equal(verifyGrantApprovalSignature(signed, registry('2026-12-16T10:05:00.001Z'), AT).reason, 'valid');
});

test('the registry accepts only well formed Ed25519 keys with unique key ids', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const entry = { approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: ownerPublic, revoked_at: null };
  const bad: unknown[] = [
    null,
    { version: 2, approvers: [entry] },
    { version: 1, approvers: [] },
    { version: 1, approvers: [{ ...entry, public_key_spki_base64: rsa }] },
    { version: 1, approvers: [{ ...entry, public_key_spki_base64: 'bm90IGEga2V5' }] },
    { version: 1, approvers: [entry, entry] },
    { version: 1, approvers: [{ ...entry, key_id: 'Owner Key' }] },
    { version: 1, approvers: [{ ...entry, revoked_at: '2026-12-16' }] },
    { version: 1, approvers: [{ ...entry, extra: 1 }] },
  ];
  for (const value of bad) assert.throws(() => parseApproverRegistry(value));
  assert.equal(registry().keys.size, 1);
  assert.throws(() => signGrantApproval(APPROVAL, 'owner-key-1', generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey));
});
