import { verify, sign, type KeyObject } from 'node:crypto';
import { authorizationPayloadHash } from './authorization-gateway.js';
import {
  describePublishedClock,
  type DeclaredClockField,
  type PublishedCapabilities,
  type PublishedMetrics,
  type PublishedProjectContext,
} from './context-bridge.js';

/**
 * ADR-0053 Fase 2 (AG-11, aprovação do operador em 2026-12-22) — assinatura Ed25519
 * do pacote Context Bridge e verificação exclusivamente por `key_id` (idioma ADR-0040).
 *
 * - Mensagem assinada: `gubern.context-bridge.v1:<key_id>:<sha256 canônico do pacote sem key_id/signature>`.
 * - A verificação consulta a chave pública SOMENTE pelo `key_id` declarado no pacote — nunca tenta
 *   outra chave do registro.
 * - Pacotes v1 sem `key_id`/`signature` continuam válidos e avaliam `producer_unverified` (ou
 *   `producer_declared` quando possuem `producer_id` sem assinatura).
 * - Chave revogada com assinatura criptograficamente válida avalia `producer_revoked` em leitura,
 *   sem reescrever o artefato; conteúdo adulterado sempre avalia `signature_invalid` / `producer_unverified`.
 */

export const BRIDGE_PACKAGE_SIGNATURE_CONTEXT = 'gubern.context-bridge.v1:';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type BridgeSignablePackage =
  | PublishedCapabilities
  | PublishedMetrics
  | PublishedProjectContext;

export interface BridgeProducerKey {
  readonly producer_id: string;
  readonly workspace_id: string;
  readonly key_id: string;
  readonly public_key: KeyObject;
  readonly revoked_at: string | null;
}

/** Interface mínima: o verificador só pode resolver chave pelo `key_id` (nunca iterar chaves). */
export interface BridgeProducerKeyLookup {
  getByKeyId(keyId: string): BridgeProducerKey | null;
}

export type BridgeSignatureReason =
  | 'valid'
  | 'unsigned'
  | 'malformed'
  | 'unknown_key'
  | 'producer_mismatch'
  | 'workspace_mismatch'
  | 'signature_invalid'
  | 'key_revoked';

export type BridgeProducerVerificationClassification =
  | 'producer_verified'
  | 'producer_declared'
  | 'producer_unverified'
  | 'producer_revoked';

export interface BridgeSignatureVerification {
  readonly ok: boolean;
  readonly reason: BridgeSignatureReason;
  readonly classification: BridgeProducerVerificationClassification;
  readonly producer_id: string | null;
  readonly key_id: string | null;
  readonly payload_hash: string | null;
}

export interface SignedPublishedClockProjection {
  readonly producer_id: string | null;
  readonly producer_classification: BridgeProducerVerificationClassification;
  readonly key_id: string | null;
  readonly signature_reason: BridgeSignatureReason;
  readonly payload_hash: string | null;
  readonly evaluated_at: string;
  readonly clock_tolerance_seconds: number | null;
  readonly published_at: DeclaredClockField;
  readonly source_updated_at: DeclaredClockField;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function stripSignatureFields(pkg: Record<string, unknown>): Record<string, unknown> {
  const unsigned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(pkg)) {
    if (key === 'key_id' || key === 'signature') continue;
    unsigned[key] = value;
  }
  return unsigned;
}

/** Cria lookup estático indexado exclusivamente por `key_id`, validando unicidade e tipo Ed25519. */
export function createStaticBridgeKeyLookup(entries: readonly BridgeProducerKey[]): BridgeProducerKeyLookup {
  const byKeyId = new Map<string, BridgeProducerKey>();
  for (const entry of entries) {
    if (!ID.test(entry.producer_id) || !ID.test(entry.workspace_id) || !ID.test(entry.key_id)) {
      throw new Error('Entrada inválida no registro de chaves de produtor.');
    }
    if (entry.public_key.asymmetricKeyType !== 'ed25519') {
      throw new Error('O registro de produtores aceita somente chaves Ed25519.');
    }
    if (byKeyId.has(entry.key_id)) {
      throw new Error('key_id duplicado no registro de chaves de produtor.');
    }
    byKeyId.set(entry.key_id, Object.freeze({ ...entry }));
  }
  return Object.freeze({
    getByKeyId(keyId: string): BridgeProducerKey | null {
      return byKeyId.get(keyId) ?? null;
    },
  });
}

/** Hash SHA-256 canônico do pacote do Context Bridge com `key_id` e `signature` removidos. */
export function bridgePackagePayloadHash(pkg: unknown): string {
  if (!isPlainRecord(pkg)) {
    throw new Error('Pacote do Context Bridge inválido para cálculo de hash.');
  }
  return authorizationPayloadHash(stripSignatureFields(pkg));
}

/** Mensagem canônica assinada pelo produtor: contexto fixo + `key_id` + hash canônico do pacote. */
export function bridgePackageSigningMessage(pkg: unknown, keyId: string): Buffer {
  if (typeof keyId !== 'string' || !ID.test(keyId)) {
    throw new Error('Identificador key_id inválido para assinatura do Context Bridge.');
  }
  return Buffer.from(
    `${BRIDGE_PACKAGE_SIGNATURE_CONTEXT}${keyId}:${bridgePackagePayloadHash(pkg)}`,
    'utf8',
  );
}

/** Assina um pacote do Context Bridge com chave Ed25519; exige `producer_id` válido. */
export function signBridgePackage<T extends BridgeSignablePackage>(
  pkg: T,
  keyId: string,
  privateKey: KeyObject,
): T {
  if (!isPlainRecord(pkg)) {
    throw new Error('Pacote do Context Bridge inválido para assinatura.');
  }
  if (typeof pkg.producer_id !== 'string' || !ID.test(pkg.producer_id)) {
    throw new Error('Pacote assinado exige producer_id válido.');
  }
  if (typeof keyId !== 'string' || !ID.test(keyId)) {
    throw new Error('Identificador key_id inválido para assinatura do Context Bridge.');
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Chave de assinatura do Context Bridge deve ser Ed25519.');
  }
  const message = bridgePackageSigningMessage(pkg, keyId);
  const signature = sign(null, message, privateKey).toString('base64');
  return Object.freeze({
    ...stripSignatureFields(pkg),
    key_id: keyId,
    signature,
  }) as unknown as T;
}

/**
 * Verifica a assinatura Ed25519 de um pacote do Context Bridge consultando a chave pública
 * exclusivamente pelo `key_id` declarado no pacote (ADR-0053 §2, idioma ADR-0040).
 */
export function verifyBridgePackageSignature(
  pkg: unknown,
  lookup: BridgeProducerKeyLookup,
): BridgeSignatureVerification {
  if (!isPlainRecord(pkg) || typeof pkg.workspace_id !== 'string' || !ID.test(pkg.workspace_id)) {
    return Object.freeze({
      ok: false,
      reason: 'malformed',
      classification: 'producer_unverified',
      producer_id: null,
      key_id: null,
      payload_hash: null,
    });
  }

  let payloadHash: string;
  try {
    payloadHash = bridgePackagePayloadHash(pkg);
  } catch {
    return Object.freeze({
      ok: false,
      reason: 'malformed',
      classification: 'producer_unverified',
      producer_id: null,
      key_id: null,
      payload_hash: null,
    });
  }

  const hasKeyId = Object.hasOwn(pkg, 'key_id') && pkg.key_id !== undefined;
  const hasSignature = Object.hasOwn(pkg, 'signature') && pkg.signature !== undefined;

  if (!hasKeyId && !hasSignature) {
    if (!Object.hasOwn(pkg, 'producer_id') || pkg.producer_id === undefined) {
      return Object.freeze({
        ok: false,
        reason: 'unsigned',
        classification: 'producer_unverified',
        producer_id: null,
        key_id: null,
        payload_hash: payloadHash,
      });
    }
    if (typeof pkg.producer_id !== 'string' || !ID.test(pkg.producer_id)) {
      return Object.freeze({
        ok: false,
        reason: 'malformed',
        classification: 'producer_unverified',
        producer_id: null,
        key_id: null,
        payload_hash: payloadHash,
      });
    }
    return Object.freeze({
      ok: false,
      reason: 'unsigned',
      classification: 'producer_declared',
      producer_id: pkg.producer_id,
      key_id: null,
      payload_hash: payloadHash,
    });
  }

  if (!hasKeyId || !hasSignature
    || typeof pkg.producer_id !== 'string' || !ID.test(pkg.producer_id)
    || typeof pkg.key_id !== 'string' || !ID.test(pkg.key_id)
    || typeof pkg.signature !== 'string' || !BASE64.test(pkg.signature)) {
    return Object.freeze({
      ok: false,
      reason: 'malformed',
      classification: 'producer_unverified',
      producer_id: typeof pkg.producer_id === 'string' && ID.test(pkg.producer_id) ? pkg.producer_id : null,
      key_id: typeof pkg.key_id === 'string' && ID.test(pkg.key_id) ? pkg.key_id : null,
      payload_hash: payloadHash,
    });
  }

  const signatureBytes = Buffer.from(pkg.signature, 'base64');
  if (signatureBytes.length !== 64) {
    return Object.freeze({
      ok: false,
      reason: 'malformed',
      classification: 'producer_unverified',
      producer_id: pkg.producer_id,
      key_id: pkg.key_id,
      payload_hash: payloadHash,
    });
  }

  const key = lookup.getByKeyId(pkg.key_id);
  if (!key) {
    return Object.freeze({
      ok: false,
      reason: 'unknown_key',
      classification: 'producer_unverified',
      producer_id: pkg.producer_id,
      key_id: pkg.key_id,
      payload_hash: payloadHash,
    });
  }

  if (key.producer_id !== pkg.producer_id) {
    return Object.freeze({
      ok: false,
      reason: 'producer_mismatch',
      classification: 'producer_unverified',
      producer_id: pkg.producer_id,
      key_id: pkg.key_id,
      payload_hash: payloadHash,
    });
  }

  if (key.workspace_id !== pkg.workspace_id) {
    return Object.freeze({
      ok: false,
      reason: 'workspace_mismatch',
      classification: 'producer_unverified',
      producer_id: pkg.producer_id,
      key_id: pkg.key_id,
      payload_hash: payloadHash,
    });
  }

  const message = Buffer.from(`${BRIDGE_PACKAGE_SIGNATURE_CONTEXT}${pkg.key_id}:${payloadHash}`, 'utf8');
  if (!verify(null, message, key.public_key, signatureBytes)) {
    return Object.freeze({
      ok: false,
      reason: 'signature_invalid',
      classification: 'producer_unverified',
      producer_id: pkg.producer_id,
      key_id: pkg.key_id,
      payload_hash: payloadHash,
    });
  }

  if (key.revoked_at !== null) {
    return Object.freeze({
      ok: false,
      reason: 'key_revoked',
      classification: 'producer_revoked',
      producer_id: pkg.producer_id,
      key_id: pkg.key_id,
      payload_hash: payloadHash,
    });
  }

  return Object.freeze({
    ok: true,
    reason: 'valid',
    classification: 'producer_verified',
    producer_id: pkg.producer_id,
    key_id: pkg.key_id,
    payload_hash: payloadHash,
  });
}

/**
 * Projeta o par ortogonal identidade verificada × relógio declarado (ADR-0053 §4).
 * Não muta nem reescreve o artefato; classificação de assinatura e de relógio são independentes.
 */
export function describeSignedPublishedClock(
  published: { readonly published_at: string; readonly source_updated_at: string; readonly workspace_id: string; readonly producer_id?: unknown },
  lookup: BridgeProducerKeyLookup,
  now: Date,
  toleranceSeconds?: number,
): SignedPublishedClockProjection {
  const clock = describePublishedClock(published, now, toleranceSeconds);
  const verification = verifyBridgePackageSignature(published, lookup);
  return Object.freeze({
    producer_id: verification.producer_id,
    producer_classification: verification.classification,
    key_id: verification.key_id,
    signature_reason: verification.reason,
    payload_hash: verification.payload_hash,
    evaluated_at: clock.evaluated_at,
    clock_tolerance_seconds: clock.clock_tolerance_seconds,
    published_at: clock.published_at,
    source_updated_at: clock.source_updated_at,
  });
}
