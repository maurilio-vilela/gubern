import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { authorizationPayloadHash, type AuthorityDomain } from './authorization-gateway.js';
import type { ApproverRegistry } from './approver-signature.js';

/**
 * GUB-016 Fatia 2b (AG-01) — convite de enrollment assinado e prova de posse da chave do worker
 * (ADR-0041, docs/55 §4; implementação aprovada pelo operador em 2026-12-22).
 *
 * O convite é emitido e assinado fora do GUBERN com uma chave Ed25519 do registro de aprovadores
 * (mesmo esquema do ADR-0040), sob o contexto separado `gubern.worker-enrollment.v1:`, com prazo
 * máximo de 15 minutos e escopo fechado (domínio de autoridade, workspaces, perfis de runtime,
 * teto de concorrência e nonce de uso único). Nada que o worker declarar sobre si amplia o convite.
 * A prova de posse vincula a chave pública Ed25519 do worker ao par `(worker_id, key_id, nonce)`.
 */

export const WORKER_ENROLLMENT_SIGNATURE_CONTEXT = 'gubern.worker-enrollment.v1:';
export const WORKER_KEY_PROOF_CONTEXT = 'gubern.worker-key-proof.v1:';
export const MAX_ENROLLMENT_INVITE_TTL_MS = 15 * 60 * 1000;
export const MAX_ENROLLMENT_WORKSPACES = 64;
export const MAX_ENROLLMENT_PROFILES = 32;
export const MAX_WORKER_CONCURRENT_LEASES = 64;

const WORKER_OR_SCOPE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const APPROVER_OR_KEY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NONCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{15,127}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_SPKI_BASE64_LENGTH = 512;
const AUTHORITY_DOMAINS: readonly AuthorityDomain[] = ['tenant', 'product_master', 'gubern_owner'];

const INVITE_KEYS = [
  'version',
  'worker_id',
  'authority_domain',
  'allowed_workspaces',
  'allowed_runtime_profiles',
  'max_concurrent_leases',
  'issued_at',
  'expires_at',
  'nonce',
  'approved_by',
] as const;

const SIGNED_INVITE_KEYS = ['invite', 'key_id', 'signature'] as const;
const SUBMISSION_KEYS = [
  'signed_invite',
  'worker_key_id',
  'public_key_spki_base64',
  'proof_signature',
] as const;

export interface WorkerEnrollmentInvite {
  readonly version: 1;
  readonly worker_id: string;
  readonly authority_domain: AuthorityDomain;
  readonly allowed_workspaces: readonly string[];
  readonly allowed_runtime_profiles: readonly string[];
  readonly max_concurrent_leases: number;
  readonly issued_at: string;
  readonly expires_at: string;
  readonly nonce: string;
  readonly approved_by: string;
}

export interface SignedWorkerEnrollmentInvite {
  readonly invite: WorkerEnrollmentInvite;
  readonly key_id: string;
  /** Assinatura Ed25519 (64 bytes) em base64. */
  readonly signature: string;
}

export interface WorkerEnrollmentSubmission {
  readonly signed_invite: SignedWorkerEnrollmentInvite;
  readonly worker_key_id: string;
  readonly public_key_spki_base64: string;
  /** Assinatura Ed25519 (64 bytes) em base64 produzida pela chave privada do worker. */
  readonly proof_signature: string;
}

export type EnrollmentInviteVerificationReason =
  | 'valid'
  | 'malformed'
  | 'ttl_exceeded'
  | 'unknown_key'
  | 'approver_mismatch'
  | 'key_revoked'
  | 'signature_invalid'
  | 'not_yet_valid'
  | 'expired';

export type EnrollmentInviteVerificationResult =
  | {
    readonly ok: true;
    readonly reason: 'valid';
    readonly invite: WorkerEnrollmentInvite;
    readonly invite_hash: string;
    readonly approver_key_id: string;
  }
  | {
    readonly ok: false;
    readonly reason: Exclude<EnrollmentInviteVerificationReason, 'valid'>;
    readonly invite: null;
    readonly invite_hash: null;
    readonly approver_key_id: null;
  };

export type WorkerKeyProofReason = 'valid' | 'malformed' | 'invalid_public_key' | 'proof_invalid';

export type WorkerKeyProofResult =
  | { readonly ok: true; readonly reason: 'valid'; readonly public_key: KeyObject }
  | { readonly ok: false; readonly reason: Exclude<WorkerKeyProofReason, 'valid'>; readonly public_key: null };

export type EnrollmentSubmissionReason =
  | Exclude<EnrollmentInviteVerificationReason, 'valid'>
  | Exclude<WorkerKeyProofReason, 'valid'>;

export type EnrollmentSubmissionResult =
  | {
    readonly ok: true;
    readonly reason: 'valid';
    readonly invite: WorkerEnrollmentInvite;
    readonly invite_hash: string;
    readonly approver_key_id: string;
    readonly worker_key_id: string;
    readonly worker_public_key: KeyObject;
    readonly worker_public_key_spki_base64: string;
  }
  | {
    readonly ok: false;
    readonly reason: EnrollmentSubmissionReason;
  };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_TIMESTAMP.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function parseUniqueIds(value: unknown, max: number): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) return null;
    const item: unknown = value[index];
    if (typeof item !== 'string' || !WORKER_OR_SCOPE_ID.test(item) || seen.has(item)) return null;
    seen.add(item);
    out.push(item);
  }
  return Object.freeze(out);
}

function decodeSignature64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || !BASE64.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== value) return null;
  return bytes;
}

/** Valida e congela um convite de enrollment; diferencia `ttl_exceeded` de erro estrutural. */
function parseInviteShape(value: unknown): {
  readonly ok: true;
  readonly invite: WorkerEnrollmentInvite;
} | {
  readonly ok: false;
  readonly reason: 'malformed' | 'ttl_exceeded';
} {
  if (!isPlainRecord(value) || !exactKeys(value, INVITE_KEYS) || value.version !== 1) {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof value.worker_id !== 'string' || !WORKER_OR_SCOPE_ID.test(value.worker_id)) {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof value.authority_domain !== 'string'
    || !(AUTHORITY_DOMAINS as readonly string[]).includes(value.authority_domain)) {
    return { ok: false, reason: 'malformed' };
  }
  const workspaces = parseUniqueIds(value.allowed_workspaces, MAX_ENROLLMENT_WORKSPACES);
  const profiles = parseUniqueIds(value.allowed_runtime_profiles, MAX_ENROLLMENT_PROFILES);
  if (!workspaces || !profiles) return { ok: false, reason: 'malformed' };
  if (typeof value.max_concurrent_leases !== 'number'
    || !Number.isSafeInteger(value.max_concurrent_leases)
    || value.max_concurrent_leases < 1
    || value.max_concurrent_leases > MAX_WORKER_CONCURRENT_LEASES) {
    return { ok: false, reason: 'malformed' };
  }
  if (!isCanonicalTimestamp(value.issued_at) || !isCanonicalTimestamp(value.expires_at)) {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof value.nonce !== 'string' || !NONCE_PATTERN.test(value.nonce)) {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof value.approved_by !== 'string' || !APPROVER_OR_KEY_ID.test(value.approved_by)) {
    return { ok: false, reason: 'malformed' };
  }
  const issuedMs = Date.parse(value.issued_at);
  const expiresMs = Date.parse(value.expires_at);
  if (expiresMs <= issuedMs) return { ok: false, reason: 'malformed' };
  if (expiresMs - issuedMs > MAX_ENROLLMENT_INVITE_TTL_MS) {
    return { ok: false, reason: 'ttl_exceeded' };
  }
  return {
    ok: true,
    invite: Object.freeze({
      version: 1,
      worker_id: value.worker_id,
      authority_domain: value.authority_domain as AuthorityDomain,
      allowed_workspaces: workspaces,
      allowed_runtime_profiles: profiles,
      max_concurrent_leases: value.max_concurrent_leases,
      issued_at: value.issued_at,
      expires_at: value.expires_at,
      nonce: value.nonce,
      approved_by: value.approved_by,
    }),
  };
}

/** Hash SHA-256 canônico do convite de enrollment. */
export function workerEnrollmentInviteHash(invite: WorkerEnrollmentInvite): string {
  return authorizationPayloadHash(invite as unknown as Record<string, unknown>);
}

/** Mensagem assinada pelo aprovador: contexto fixo + SHA-256 canônico do convite. */
export function workerEnrollmentSigningMessage(invite: WorkerEnrollmentInvite): Buffer {
  return Buffer.from(WORKER_ENROLLMENT_SIGNATURE_CONTEXT + workerEnrollmentInviteHash(invite), 'utf8');
}

/** Assinatura feita fora do GUBERN pelo aprovador humano; exposta para ferramentas do dono e testes. */
export function signWorkerEnrollmentInvite(
  invite: WorkerEnrollmentInvite,
  keyId: string,
  privateKey: KeyObject,
): SignedWorkerEnrollmentInvite {
  const parsed = parseInviteShape(invite);
  if (!parsed.ok) {
    throw new Error(parsed.reason === 'ttl_exceeded'
      ? 'Convite de enrollment excede o prazo máximo de 15 minutos.'
      : 'Convite de enrollment inválido.');
  }
  if (!APPROVER_OR_KEY_ID.test(keyId) || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Chave de assinatura do aprovador inválida.');
  }
  return Object.freeze({
    invite: parsed.invite,
    key_id: keyId,
    signature: sign(null, workerEnrollmentSigningMessage(parsed.invite), privateKey).toString('base64'),
  });
}

function failInvite(
  reason: Exclude<EnrollmentInviteVerificationReason, 'valid'>,
): EnrollmentInviteVerificationResult {
  return Object.freeze({ ok: false, reason, invite: null, invite_hash: null, approver_key_id: null });
}

/**
 * Verifica um convite de enrollment assinado de forma fail-closed:
 * forma/TTL -> chave/aprovador/revogação -> assinatura Ed25519 -> janela `[issued_at, expires_at)`.
 */
export function verifyWorkerEnrollmentInvite(
  signed: unknown,
  registry: ApproverRegistry,
  at: Date,
): EnrollmentInviteVerificationResult {
  if (!(at instanceof Date) || !Number.isFinite(at.getTime())) return failInvite('malformed');
  if (!isPlainRecord(signed) || !exactKeys(signed, SIGNED_INVITE_KEYS)
    || typeof signed.key_id !== 'string' || !APPROVER_OR_KEY_ID.test(signed.key_id)) {
    return failInvite('malformed');
  }
  const signature = decodeSignature64(signed.signature);
  if (!signature) return failInvite('malformed');
  const parsed = parseInviteShape(signed.invite);
  if (!parsed.ok) return failInvite(parsed.reason);

  const invite = parsed.invite;
  const key = registry.keys.get(signed.key_id);
  if (!key) return failInvite('unknown_key');
  if (key.approver_id !== invite.approved_by) return failInvite('approver_mismatch');
  if (key.revoked_at !== null && Date.parse(key.revoked_at) <= at.getTime()) {
    return failInvite('key_revoked');
  }

  let inviteHash: string;
  let message: Buffer;
  try {
    inviteHash = workerEnrollmentInviteHash(invite);
    message = Buffer.from(WORKER_ENROLLMENT_SIGNATURE_CONTEXT + inviteHash, 'utf8');
  } catch {
    return failInvite('malformed');
  }
  if (!verify(null, message, key.public_key, signature)) return failInvite('signature_invalid');

  const atMs = at.getTime();
  if (atMs < Date.parse(invite.issued_at)) return failInvite('not_yet_valid');
  if (atMs >= Date.parse(invite.expires_at)) return failInvite('expired');

  return Object.freeze({
    ok: true,
    reason: 'valid',
    invite,
    invite_hash: inviteHash,
    approver_key_id: signed.key_id,
  });
}

/** Decodifica e valida uma chave pública Ed25519 em SPKI/DER base64. */
export function parseEd25519PublicKeySpki(base64: unknown): KeyObject | null {
  if (typeof base64 !== 'string' || base64.length === 0 || base64.length > MAX_SPKI_BASE64_LENGTH
    || !BASE64.test(base64)) {
    return null;
  }
  const der = Buffer.from(base64, 'base64');
  if (der.length === 0 || der.toString('base64') !== base64) return null;
  let key: KeyObject;
  try {
    key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    return null;
  }
  if (key.asymmetricKeyType !== 'ed25519') return null;
  return key;
}

/** Mensagem assinada pelo worker como prova de posse da chave nova no enrollment ou rotação. */
export function workerKeyProofSigningMessage(workerId: string, keyId: string, nonce: string): Buffer {
  if (!WORKER_OR_SCOPE_ID.test(workerId) || !APPROVER_OR_KEY_ID.test(keyId) || !NONCE_PATTERN.test(nonce)) {
    throw new Error('Parâmetros da prova de posse de chave do worker inválidos.');
  }
  return Buffer.from(`${WORKER_KEY_PROOF_CONTEXT}${workerId}\n${keyId}\n${nonce}`, 'utf8');
}

/** Produz a assinatura Ed25519 de prova de posse da chave do worker. */
export function signWorkerKeyProof(
  workerId: string,
  keyId: string,
  nonce: string,
  privateKey: KeyObject,
): string {
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Chave privada do worker inválida; apenas Ed25519 é aceito.');
  }
  return sign(null, workerKeyProofSigningMessage(workerId, keyId, nonce), privateKey).toString('base64');
}

/** Verifica a prova de posse de uma chave pública Ed25519 de worker. */
export function verifyWorkerKeyProof(input: {
  readonly worker_id: unknown;
  readonly key_id: unknown;
  readonly nonce: unknown;
  readonly public_key_spki_base64: unknown;
  readonly proof_signature: unknown;
}): WorkerKeyProofResult {
  if (typeof input.worker_id !== 'string' || !WORKER_OR_SCOPE_ID.test(input.worker_id)
    || typeof input.key_id !== 'string' || !APPROVER_OR_KEY_ID.test(input.key_id)
    || typeof input.nonce !== 'string' || !NONCE_PATTERN.test(input.nonce)) {
    return Object.freeze({ ok: false, reason: 'malformed', public_key: null });
  }
  const signature = decodeSignature64(input.proof_signature);
  if (!signature) return Object.freeze({ ok: false, reason: 'malformed', public_key: null });
  const publicKey = parseEd25519PublicKeySpki(input.public_key_spki_base64);
  if (!publicKey) return Object.freeze({ ok: false, reason: 'invalid_public_key', public_key: null });
  const message = workerKeyProofSigningMessage(input.worker_id, input.key_id, input.nonce);
  if (!verify(null, message, publicKey, signature)) {
    return Object.freeze({ ok: false, reason: 'proof_invalid', public_key: null });
  }
  return Object.freeze({ ok: true, reason: 'valid', public_key: publicKey });
}

/** Verifica uma submissão completa de enrollment: convite assinado + prova de posse da chave do worker. */
export function verifyWorkerEnrollmentSubmission(
  submission: unknown,
  registry: ApproverRegistry,
  at: Date,
): EnrollmentSubmissionResult {
  if (!isPlainRecord(submission) || !exactKeys(submission, SUBMISSION_KEYS)
    || typeof submission.worker_key_id !== 'string' || !APPROVER_OR_KEY_ID.test(submission.worker_key_id)
    || typeof submission.public_key_spki_base64 !== 'string') {
    return Object.freeze({ ok: false, reason: 'malformed' });
  }
  const inviteCheck = verifyWorkerEnrollmentInvite(submission.signed_invite, registry, at);
  if (!inviteCheck.ok) {
    return Object.freeze({ ok: false, reason: inviteCheck.reason });
  }
  const proofCheck = verifyWorkerKeyProof({
    worker_id: inviteCheck.invite.worker_id,
    key_id: submission.worker_key_id,
    nonce: inviteCheck.invite.nonce,
    public_key_spki_base64: submission.public_key_spki_base64,
    proof_signature: submission.proof_signature,
  });
  if (!proofCheck.ok) {
    return Object.freeze({ ok: false, reason: proofCheck.reason });
  }
  return Object.freeze({
    ok: true,
    reason: 'valid',
    invite: inviteCheck.invite,
    invite_hash: inviteCheck.invite_hash,
    approver_key_id: inviteCheck.approver_key_id,
    worker_key_id: submission.worker_key_id,
    worker_public_key: proofCheck.public_key,
    worker_public_key_spki_base64: submission.public_key_spki_base64,
  });
}
