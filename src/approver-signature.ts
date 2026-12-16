import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { authorizationPayloadHash } from './authorization-gateway.js';
import type { GrantIssuanceApproval } from './connector-grants.js';

/**
 * GUB-013 Fatia 2 — prova verificável da identidade aprovadora.
 *
 * A aprovação humana de uma emissão de grant passa a carregar uma assinatura Ed25519 sobre o hash
 * canônico da própria aprovação (que já fixa o hash exato da emissão). A chave privada fica com o
 * humano, fora do GUBERN; o GUBERN só conhece as chaves públicas do registro de aprovadores, que
 * deve ficar fora do alcance de escrita dos agentes. Um agente sem a chave privada não consegue
 * produzir uma aprovação aceita, mesmo escrevendo direto no Event Ledger.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_APPROVERS = 64;

/** Separação de domínio: a mesma chave não pode ter a assinatura reaproveitada em outro tipo de mensagem. */
export const GRANT_APPROVAL_SIGNATURE_CONTEXT = 'gubern.grant-approval.v1:';

export interface ApproverKey {
  readonly approver_id: string;
  readonly key_id: string;
  readonly public_key: KeyObject;
  /** null enquanto válida; com data, assinaturas gravadas a partir dela deixam de valer. */
  readonly revoked_at: string | null;
}

export interface ApproverRegistry {
  readonly keys: ReadonlyMap<string, ApproverKey>;
}

export interface SignedGrantApproval {
  readonly approval: GrantIssuanceApproval;
  readonly key_id: string;
  /** Assinatura Ed25519 (64 bytes) em base64. */
  readonly signature: string;
}

export type ApprovalSignatureReason =
  | 'valid'
  | 'malformed'
  | 'unknown_key'
  | 'approver_mismatch'
  | 'key_revoked'
  | 'signature_invalid';

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function canonicalTimestamp(value: unknown): value is string {
  return typeof value === 'string' && UTC_TIMESTAMP.test(value) && new Date(value).toISOString() === value;
}

/**
 * Registro JSON: `{ "version": 1, "approvers": [{ "approver_id", "key_id",
 * "public_key_spki_base64", "revoked_at" }] }`. Só aceita chaves Ed25519; IDs de chave únicos.
 */
export function parseApproverRegistry(value: unknown): ApproverRegistry {
  if (!isRecord(value) || !exactKeys(value, ['version', 'approvers']) || value.version !== 1
    || !Array.isArray(value.approvers) || value.approvers.length === 0 || value.approvers.length > MAX_APPROVERS) {
    throw new Error('Registro de aprovadores inválido.');
  }
  const keys = new Map<string, ApproverKey>();
  for (const entry of value.approvers) {
    if (!isRecord(entry) || !exactKeys(entry, ['approver_id', 'key_id', 'public_key_spki_base64', 'revoked_at'])
      || typeof entry.approver_id !== 'string' || !ID.test(entry.approver_id)
      || typeof entry.key_id !== 'string' || !ID.test(entry.key_id)
      || typeof entry.public_key_spki_base64 !== 'string' || !BASE64.test(entry.public_key_spki_base64)
      || !(entry.revoked_at === null || canonicalTimestamp(entry.revoked_at))) {
      throw new Error('Entrada do registro de aprovadores inválida.');
    }
    if (keys.has(entry.key_id)) throw new Error('key_id duplicado no registro de aprovadores.');
    let publicKey: KeyObject;
    try {
      publicKey = createPublicKey({ key: Buffer.from(entry.public_key_spki_base64, 'base64'), format: 'der', type: 'spki' });
    } catch {
      throw new Error('Chave pública inválida no registro de aprovadores.');
    }
    if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error('O registro de aprovadores aceita só chaves Ed25519.');
    keys.set(entry.key_id, Object.freeze({
      approver_id: entry.approver_id,
      key_id: entry.key_id,
      public_key: publicKey,
      revoked_at: entry.revoked_at,
    }));
  }
  return Object.freeze({ keys });
}

/** Mensagem assinada: contexto fixo + SHA-256 canônico da aprovação inteira. */
export function grantApprovalSigningMessage(approval: GrantIssuanceApproval): Buffer {
  return Buffer.from(GRANT_APPROVAL_SIGNATURE_CONTEXT + authorizationPayloadHash(approval as unknown as Record<string, unknown>), 'utf8');
}

/** Assinatura feita fora do GUBERN, pelo humano; exposta para a ferramenta do dono e para testes. */
export function signGrantApproval(approval: GrantIssuanceApproval, keyId: string, privateKey: KeyObject): SignedGrantApproval {
  if (!ID.test(keyId) || privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Chave de assinatura inválida.');
  return Object.freeze({
    approval,
    key_id: keyId,
    signature: sign(null, grantApprovalSigningMessage(approval), privateKey).toString('base64'),
  });
}

/**
 * Verifica a assinatura. `at` é o instante em que a aprovação foi (ou está sendo) registrada:
 * uma chave revogada continua validando só o que foi gravado antes da revogação.
 */
export function verifyGrantApprovalSignature(
  signed: unknown,
  registry: ApproverRegistry,
  at: Date,
): { readonly reason: ApprovalSignatureReason; readonly approval: GrantIssuanceApproval | null } {
  if (!isRecord(signed) || !exactKeys(signed, ['approval', 'key_id', 'signature'])
    || !isRecord(signed.approval) || typeof signed.key_id !== 'string' || !ID.test(signed.key_id)
    || typeof signed.signature !== 'string' || !BASE64.test(signed.signature)) {
    return { reason: 'malformed', approval: null };
  }
  const signature = Buffer.from(signed.signature, 'base64');
  if (signature.length !== 64) return { reason: 'malformed', approval: null };
  const approval = signed.approval as unknown as GrantIssuanceApproval;
  const key = registry.keys.get(signed.key_id);
  if (!key) return { reason: 'unknown_key', approval: null };
  if (key.approver_id !== approval.approved_by) return { reason: 'approver_mismatch', approval: null };
  if (key.revoked_at !== null && Date.parse(key.revoked_at) <= at.getTime()) return { reason: 'key_revoked', approval: null };
  let message: Buffer;
  try { message = grantApprovalSigningMessage(approval); }
  catch { return { reason: 'malformed', approval: null }; }
  if (!verify(null, message, key.public_key, signature)) return { reason: 'signature_invalid', approval: null };
  return { reason: 'valid', approval };
}
