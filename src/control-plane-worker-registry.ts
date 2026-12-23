import { sign, verify, type KeyObject } from 'node:crypto';
import { authorizationPayloadHash, type AuthorityDomain } from './authorization-gateway.js';
import type { ApproverRegistry } from './approver-signature.js';
import {
  verifyWorkerEnrollmentSubmission,
  verifyWorkerKeyProof,
  signWorkerKeyProof,
  type EnrollmentSubmissionReason,
  type SignedWorkerEnrollmentInvite,
  type WorkerEnrollmentSubmission,
} from './control-plane-enrollment.js';
import type { ControlPlaneProcessLock } from './control-plane-lock.js';
import {
  appendLedgerEvent,
  readEventLedger,
  type LedgerPayloadValue,
  type LedgerRecord,
} from './event-ledger.js';

/**
 * GUB-016 Fatia 2b (AG-02) — `WorkerRegistry` por replay do Event Ledger (ADR-0041, docs/55 §4;
 * implementação aprovada pelo operador em 2026-12-22).
 *
 * O Event Ledger é a única fonte da verdade: `worker.enrolled`, `worker.revoked` e
 * `worker.key_rotated` são gravados primeiro no ledger e reconstruídos por replay.
 * Eventos `worker.enrolled` sem assinatura válida de aprovador, expirados, com prova de posse
 * inválida ou nonce repetido são rejeitados no replay e nunca entram no estado ativo.
 */

export const WORKER_ENROLLED_EVENT = 'worker.enrolled';
export const WORKER_REVOKED_EVENT = 'worker.revoked';
export const WORKER_KEY_ROTATED_EVENT = 'worker.key_rotated';
export const WORKER_KEY_ROTATION_CONTEXT = 'gubern.worker-key-rotation.v1:';

export const WORKER_REVOCATION_REASONS = [
  'operator_revoked',
  'key_compromised',
  'decommissioned',
  'policy_violation',
] as const;

export type WorkerRevocationReason = (typeof WORKER_REVOCATION_REASONS)[number];
export type WorkerStatus = 'active' | 'revoked';
export type WorkerKeyStatus = 'active' | 'rotated' | 'revoked';

const WORKER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ACTOR_OR_KEY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NONCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{15,127}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const HASH = /^[0-9a-f]{64}$/;
const IDEMPOTENCY_CONFLICT = /Idempotency key já utilizada/;

const ROTATION_PAYLOAD_KEYS = [
  'worker_id',
  'previous_key_id',
  'new_key_id',
  'new_public_key_spki',
  'rotation_nonce',
  'rotated_at',
] as const;

const ROTATION_REQUEST_KEYS = [
  ...ROTATION_PAYLOAD_KEYS,
  'new_key_proof',
  'rotation_signature',
] as const;

export interface WorkerKeyRecord {
  readonly key_id: string;
  readonly public_key: KeyObject;
  readonly public_key_spki_base64: string;
  readonly status: WorkerKeyStatus;
  readonly added_at: string;
  readonly retired_at: string | null;
}

export interface RegisteredWorker {
  readonly worker_id: string;
  readonly status: WorkerStatus;
  readonly authority_domain: AuthorityDomain;
  readonly allowed_workspaces: readonly string[];
  readonly allowed_runtime_profiles: readonly string[];
  readonly max_concurrent_leases: number;
  readonly approved_by: string;
  readonly approver_key_id: string;
  readonly invite_hash: string;
  readonly enrolled_at: string;
  readonly active_key_id: string | null;
  readonly revoked_at: string | null;
  readonly revoked_by: string | null;
  readonly revocation_reason: WorkerRevocationReason | null;
}

export interface WorkerReplayRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly worker_id: string | null;
  readonly reason: string;
}

export interface WorkerSyncResult {
  readonly applied: number;
  readonly rejected: number;
  readonly revocation_listener_failures: number;
}

export type WorkerRevocationListener = (workerId: string, revokedAt: string) => void | Promise<void>;

export interface WorkerRegistryOptions {
  readonly approverRegistry: ApproverRegistry;
  readonly now?: () => Date;
  readonly processLock?: ControlPlaneProcessLock;
  readonly onRevoked?: WorkerRevocationListener;
}

export interface WorkerRevokeInput {
  readonly worker_id: string;
  readonly revoked_by: string;
  readonly reason: WorkerRevocationReason;
}

export interface WorkerKeyRotationPayload {
  readonly worker_id: string;
  readonly previous_key_id: string;
  readonly new_key_id: string;
  readonly new_public_key_spki: string;
  readonly rotation_nonce: string;
  readonly rotated_at: string;
}

export interface WorkerKeyRotationRequest extends WorkerKeyRotationPayload {
  readonly new_key_proof: string;
  readonly rotation_signature: string;
}

export type WorkerMutationReason =
  | 'ok'
  | EnrollmentSubmissionReason
  | 'nonce_reused'
  | 'worker_already_enrolled'
  | 'not_found'
  | 'already_revoked'
  | 'worker_revoked'
  | 'key_not_active'
  | 'key_id_reused'
  | 'rotation_signature_invalid'
  | 'persistence_failed';

export interface WorkerMutationResult {
  readonly ok: boolean;
  readonly reason: WorkerMutationReason;
  readonly worker: RegisteredWorker | null;
  readonly ledger_sequence: number | null;
}

interface MutableWorkerKey {
  readonly key_id: string;
  readonly public_key: KeyObject;
  readonly public_key_spki_base64: string;
  status: WorkerKeyStatus;
  readonly added_at: string;
  retired_at: string | null;
}

interface MutableWorker {
  readonly worker_id: string;
  status: WorkerStatus;
  readonly authority_domain: AuthorityDomain;
  readonly allowed_workspaces: readonly string[];
  readonly allowed_runtime_profiles: readonly string[];
  readonly max_concurrent_leases: number;
  readonly approved_by: string;
  readonly approver_key_id: string;
  readonly invite_hash: string;
  readonly enrolled_at: string;
  active_key_id: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revocation_reason: WorkerRevocationReason | null;
  readonly keys: Map<string, MutableWorkerKey>;
}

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

function decodeSignature64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || !BASE64.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== value) return null;
  return bytes;
}

function freezeWorker(worker: MutableWorker): RegisteredWorker {
  return Object.freeze({
    worker_id: worker.worker_id,
    status: worker.status,
    authority_domain: worker.authority_domain,
    allowed_workspaces: worker.allowed_workspaces,
    allowed_runtime_profiles: worker.allowed_runtime_profiles,
    max_concurrent_leases: worker.max_concurrent_leases,
    approved_by: worker.approved_by,
    approver_key_id: worker.approver_key_id,
    invite_hash: worker.invite_hash,
    enrolled_at: worker.enrolled_at,
    active_key_id: worker.active_key_id,
    revoked_at: worker.revoked_at,
    revoked_by: worker.revoked_by,
    revocation_reason: worker.revocation_reason,
  });
}

function freezeKey(key: MutableWorkerKey): WorkerKeyRecord {
  return Object.freeze({
    key_id: key.key_id,
    public_key: key.public_key,
    public_key_spki_base64: key.public_key_spki_base64,
    status: key.status,
    added_at: key.added_at,
    retired_at: key.retired_at,
  });
}

function rotationSigningHash(payload: WorkerKeyRotationPayload): string {
  return authorizationPayloadHash(payload as unknown as Record<string, unknown>);
}

/** Mensagem canônica assinada pela chave ativa do worker para rotacionar para uma nova chave. */
export function workerKeyRotationSigningMessage(payload: WorkerKeyRotationPayload): Buffer {
  return Buffer.from(WORKER_KEY_ROTATION_CONTEXT + rotationSigningHash(payload), 'utf8');
}

/** Constrói um pedido completo de rotação assinado pela chave atual e com prova de posse da nova chave. */
export function signWorkerKeyRotation(
  payload: WorkerKeyRotationPayload,
  currentPrivateKey: KeyObject,
  newPrivateKey: KeyObject,
): WorkerKeyRotationRequest {
  if (!isPlainRecord(payload) || !exactKeys(payload, ROTATION_PAYLOAD_KEYS)
    || typeof payload.worker_id !== 'string' || !WORKER_ID.test(payload.worker_id)
    || typeof payload.previous_key_id !== 'string' || !ACTOR_OR_KEY_ID.test(payload.previous_key_id)
    || typeof payload.new_key_id !== 'string' || !ACTOR_OR_KEY_ID.test(payload.new_key_id)
    || typeof payload.new_public_key_spki !== 'string'
    || typeof payload.rotation_nonce !== 'string' || !NONCE_PATTERN.test(payload.rotation_nonce)
    || !isCanonicalTimestamp(payload.rotated_at)) {
    throw new Error('Pedido de rotação de chave de worker inválido.');
  }
  if (currentPrivateKey.asymmetricKeyType !== 'ed25519' || newPrivateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Apenas chaves Ed25519 são aceitas na rotação.');
  }
  const newKeyProof = signWorkerKeyProof(
    payload.worker_id,
    payload.new_key_id,
    payload.rotation_nonce,
    newPrivateKey,
  );
  const rotationSignature = sign(null, workerKeyRotationSigningMessage(payload), currentPrivateKey).toString('base64');
  return Object.freeze({
    ...payload,
    new_key_proof: newKeyProof,
    rotation_signature: rotationSignature,
  });
}

function parseRotationRequest(value: unknown): WorkerKeyRotationRequest | null {
  if (!isPlainRecord(value) || !exactKeys(value, ROTATION_REQUEST_KEYS)) return null;
  if (typeof value.worker_id !== 'string' || !WORKER_ID.test(value.worker_id)
    || typeof value.previous_key_id !== 'string' || !ACTOR_OR_KEY_ID.test(value.previous_key_id)
    || typeof value.new_key_id !== 'string' || !ACTOR_OR_KEY_ID.test(value.new_key_id)
    || typeof value.new_public_key_spki !== 'string'
    || typeof value.rotation_nonce !== 'string' || !NONCE_PATTERN.test(value.rotation_nonce)
    || !isCanonicalTimestamp(value.rotated_at)
    || typeof value.new_key_proof !== 'string'
    || typeof value.rotation_signature !== 'string') {
    return null;
  }
  return value as unknown as WorkerKeyRotationRequest;
}

function extractSubmissionFromLedgerPayload(
  payload: Readonly<Record<string, LedgerPayloadValue>>,
): { readonly submission: WorkerEnrollmentSubmission; readonly inviteHash: string } | null {
  const str = (key: string): string | null => (typeof payload[key] === 'string' ? (payload[key] as string) : null);
  const strArray = (key: string): readonly string[] | null => {
    const val = payload[key];
    return Array.isArray(val) && val.every((item) => typeof item === 'string') ? (val as readonly string[]) : null;
  };
  const inviteVersion = payload.invite_version;
  const maxConcurrent = payload.max_concurrent_leases;
  const workerId = str('worker_id');
  const domain = str('authority_domain');
  const workspaces = strArray('allowed_workspaces');
  const profiles = strArray('allowed_runtime_profiles');
  const issuedAt = str('invite_issued_at');
  const expiresAt = str('invite_expires_at');
  const nonce = str('invite_nonce');
  const approvedBy = str('approved_by');
  const approverKeyId = str('approver_key_id');
  const approverSignature = str('approver_signature');
  const inviteHash = str('invite_hash');
  const workerKeyId = str('worker_key_id');
  const workerPublicKeySpki = str('worker_public_key_spki');
  const workerKeyProof = str('worker_key_proof');

  if (inviteVersion !== 1 || typeof maxConcurrent !== 'number'
    || !workerId || !domain || !workspaces || !profiles
    || !issuedAt || !expiresAt || !nonce || !approvedBy
    || !approverKeyId || !approverSignature || !inviteHash || !HASH.test(inviteHash)
    || !workerKeyId || !workerPublicKeySpki || !workerKeyProof) {
    return null;
  }

  const signedInvite: SignedWorkerEnrollmentInvite = {
    invite: {
      version: 1,
      worker_id: workerId,
      authority_domain: domain as AuthorityDomain,
      allowed_workspaces: [...workspaces],
      allowed_runtime_profiles: [...profiles],
      max_concurrent_leases: maxConcurrent,
      issued_at: issuedAt,
      expires_at: expiresAt,
      nonce,
      approved_by: approvedBy,
    },
    key_id: approverKeyId,
    signature: approverSignature,
  };
  return {
    submission: {
      signed_invite: signedInvite,
      worker_key_id: workerKeyId,
      public_key_spki_base64: workerPublicKeySpki,
      proof_signature: workerKeyProof,
    },
    inviteHash,
  };
}

export class WorkerRegistry {
  readonly #stateDirectory: string;
  readonly #approverRegistry: ApproverRegistry;
  readonly #now: () => Date;
  readonly #processLock: ControlPlaneProcessLock | undefined;
  readonly #listeners = new Set<WorkerRevocationListener>();
  readonly #workers = new Map<string, MutableWorker>();
  readonly #usedNonces = new Set<string>();
  readonly #rejections: WorkerReplayRejection[] = [];
  #mutationQueue: Promise<unknown> = Promise.resolve();
  #lastSequence = 0;

  private constructor(stateDirectory: string, options: WorkerRegistryOptions) {
    this.#stateDirectory = stateDirectory;
    this.#approverRegistry = options.approverRegistry;
    this.#now = options.now ?? (() => new Date());
    this.#processLock = options.processLock;
    if (options.onRevoked) this.#listeners.add(options.onRevoked);
  }

  public static async open(stateDirectory: string, options: WorkerRegistryOptions): Promise<WorkerRegistry> {
    if (options.processLock) {
      await options.processLock.assertHeldFor(stateDirectory);
    }
    const instance = new WorkerRegistry(stateDirectory, options);
    await instance.sync();
    return instance;
  }

  public onRevoked(listener: WorkerRevocationListener): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  public get rejections(): readonly WorkerReplayRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public getWorker(workerId: string): RegisteredWorker | null {
    if (typeof workerId !== 'string' || !WORKER_ID.test(workerId)) return null;
    const found = this.#workers.get(workerId);
    return found ? freezeWorker(found) : null;
  }

  public listWorkers(): readonly RegisteredWorker[] {
    return Object.freeze(
      [...this.#workers.values()]
        .sort((a, b) => a.worker_id.localeCompare(b.worker_id))
        .map(freezeWorker),
    );
  }

  public getWorkerKey(workerId: string, keyId: string): WorkerKeyRecord | null {
    if (typeof workerId !== 'string' || !WORKER_ID.test(workerId)
      || typeof keyId !== 'string' || !ACTOR_OR_KEY_ID.test(keyId)) {
      return null;
    }
    const found = this.#workers.get(workerId)?.keys.get(keyId);
    return found ? freezeKey(found) : null;
  }

  public getActiveKey(workerId: string): WorkerKeyRecord | null {
    if (typeof workerId !== 'string' || !WORKER_ID.test(workerId)) return null;
    const worker = this.#workers.get(workerId);
    if (!worker || worker.status !== 'active' || !worker.active_key_id) return null;
    const key = worker.keys.get(worker.active_key_id);
    return key && key.status === 'active' ? freezeKey(key) : null;
  }

  public isNonceUsed(nonce: string): boolean {
    return typeof nonce === 'string' && this.#usedNonces.has(nonce);
  }

  /** Relê o Event Ledger verificado e aplica eventos novos de workers de forma fail-closed. */
  public async sync(): Promise<WorkerSyncResult> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence) {
      throw new Error('Event Ledger encolheu entre leituras do WorkerRegistry.');
    }
    let applied = 0;
    let rejected = 0;
    let listenerFailures = 0;
    const newlyRevoked: Array<{ readonly workerId: string; readonly revokedAt: string }> = [];

    for (const record of records) {
      if (record.sequence <= this.#lastSequence) continue;
      const outcome = this.replayRecord(record);
      if (outcome.kind === 'applied') {
        applied += 1;
        if (outcome.revoked) newlyRevoked.push(outcome.revoked);
      } else if (outcome.kind === 'rejected') {
        rejected += 1;
        this.#rejections.push(Object.freeze({
          sequence: record.sequence,
          event_type: record.event.event_type,
          worker_id: outcome.workerId,
          reason: outcome.reason,
        }));
      }
      this.#lastSequence = record.sequence;
    }

    for (const item of newlyRevoked) {
      for (const listener of this.#listeners) {
        try {
          await listener(item.workerId, item.revokedAt);
        } catch {
          listenerFailures += 1;
        }
      }
    }
    return Object.freeze({ applied, rejected, revocation_listener_failures: listenerFailures });
  }

  /** Registra um worker novo após verificar convite assinado, janela, nonce único e prova de posse. */
  public enroll(submission: unknown): Promise<WorkerMutationResult> {
    return this.serializeMutation(() => this.enrollSerialized(submission));
  }

  private async enrollSerialized(submission: unknown): Promise<WorkerMutationResult> {
    this.#processLock?.assertHeld();
    await this.sync();
    const now = this.#now();
    const verified = verifyWorkerEnrollmentSubmission(submission, this.#approverRegistry, now);
    if (!verified.ok) {
      return Object.freeze({ ok: false, reason: verified.reason, worker: null, ledger_sequence: null });
    }
    if (this.#usedNonces.has(verified.invite.nonce)) {
      return Object.freeze({ ok: false, reason: 'nonce_reused', worker: null, ledger_sequence: null });
    }
    if (this.#workers.has(verified.invite.worker_id)) {
      return Object.freeze({ ok: false, reason: 'worker_already_enrolled', worker: null, ledger_sequence: null });
    }

    const signed = (submission as WorkerEnrollmentSubmission).signed_invite;
    let sequence: number;
    let created: boolean;
    try {
      const appended = await appendLedgerEvent(this.#stateDirectory, {
        event_type: WORKER_ENROLLED_EVENT,
        actor_type: 'owner',
        actor_id: verified.invite.approved_by,
        occurred_at: now.toISOString(),
        idempotency_key: 'worker:enroll:' + verified.invite_hash,
        payload: {
          invite_version: 1,
          worker_id: verified.invite.worker_id,
          authority_domain: verified.invite.authority_domain,
          allowed_workspaces: [...verified.invite.allowed_workspaces],
          allowed_runtime_profiles: [...verified.invite.allowed_runtime_profiles],
          max_concurrent_leases: verified.invite.max_concurrent_leases,
          invite_issued_at: verified.invite.issued_at,
          invite_expires_at: verified.invite.expires_at,
          invite_nonce: verified.invite.nonce,
          approved_by: verified.invite.approved_by,
          approver_key_id: verified.approver_key_id,
          approver_signature: signed.signature,
          invite_hash: verified.invite_hash,
          worker_key_id: verified.worker_key_id,
          worker_public_key_spki: verified.worker_public_key_spki_base64,
          worker_key_proof: (submission as WorkerEnrollmentSubmission).proof_signature,
        },
      });
      sequence = appended.record.sequence;
      created = !appended.duplicate;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (IDEMPOTENCY_CONFLICT.test(message)) {
        await this.sync();
        return Object.freeze({ ok: false, reason: 'nonce_reused', worker: null, ledger_sequence: null });
      }
      return Object.freeze({ ok: false, reason: 'persistence_failed', worker: null, ledger_sequence: null });
    }

    await this.sync();
    if (!created) {
      return Object.freeze({ ok: false, reason: 'nonce_reused', worker: null, ledger_sequence: null });
    }
    const enrolled = this.getWorker(verified.invite.worker_id);
    if (!enrolled || enrolled.invite_hash !== verified.invite_hash) {
      return Object.freeze({ ok: false, reason: 'persistence_failed', worker: null, ledger_sequence: null });
    }
    return Object.freeze({ ok: true, reason: 'ok', worker: enrolled, ledger_sequence: sequence });
  }

  /** Revoga um worker ativo no Event Ledger; revogação é terminal e notifica listeners. */
  public revoke(input: WorkerRevokeInput): Promise<WorkerMutationResult> {
    return this.serializeMutation(() => this.revokeSerialized(input));
  }

  private async revokeSerialized(input: WorkerRevokeInput): Promise<WorkerMutationResult> {
    this.#processLock?.assertHeld();
    if (!isPlainRecord(input)
      || typeof input.worker_id !== 'string' || !WORKER_ID.test(input.worker_id)
      || typeof input.revoked_by !== 'string' || !ACTOR_OR_KEY_ID.test(input.revoked_by)
      || !(WORKER_REVOCATION_REASONS as readonly string[]).includes(input.reason)) {
      return Object.freeze({ ok: false, reason: 'malformed', worker: null, ledger_sequence: null });
    }
    await this.sync();
    const existing = this.#workers.get(input.worker_id);
    if (!existing) {
      return Object.freeze({ ok: false, reason: 'not_found', worker: null, ledger_sequence: null });
    }
    if (existing.status === 'revoked') {
      return Object.freeze({ ok: false, reason: 'already_revoked', worker: freezeWorker(existing), ledger_sequence: null });
    }

    const revokedAt = this.#now().toISOString();
    let sequence: number;
    try {
      const appended = await appendLedgerEvent(this.#stateDirectory, {
        event_type: WORKER_REVOKED_EVENT,
        actor_type: 'owner',
        actor_id: input.revoked_by,
        occurred_at: revokedAt,
        idempotency_key: 'worker:revoke:' + input.worker_id,
        payload: {
          worker_id: input.worker_id,
          revoked_by: input.revoked_by,
          revocation_reason: input.reason,
          revoked_at: revokedAt,
        },
      });
      sequence = appended.record.sequence;
    } catch {
      return Object.freeze({ ok: false, reason: 'persistence_failed', worker: null, ledger_sequence: null });
    }

    await this.sync();
    const updated = this.getWorker(input.worker_id);
    return Object.freeze({ ok: updated?.status === 'revoked', reason: updated?.status === 'revoked' ? 'ok' : 'persistence_failed', worker: updated, ledger_sequence: sequence });
  }

  /** Rotaciona a chave de um worker ativo mediante assinatura da chave atual + prova de posse da nova. */
  public rotateKey(request: unknown): Promise<WorkerMutationResult> {
    return this.serializeMutation(() => this.rotateKeySerialized(request));
  }

  private async rotateKeySerialized(request: unknown): Promise<WorkerMutationResult> {
    this.#processLock?.assertHeld();
    const parsed = parseRotationRequest(request);
    if (!parsed) {
      return Object.freeze({ ok: false, reason: 'malformed', worker: null, ledger_sequence: null });
    }
    await this.sync();
    const worker = this.#workers.get(parsed.worker_id);
    if (!worker) {
      return Object.freeze({ ok: false, reason: 'not_found', worker: null, ledger_sequence: null });
    }
    if (worker.status !== 'active') {
      return Object.freeze({ ok: false, reason: 'worker_revoked', worker: freezeWorker(worker), ledger_sequence: null });
    }
    if (worker.active_key_id !== parsed.previous_key_id) {
      return Object.freeze({ ok: false, reason: 'key_not_active', worker: freezeWorker(worker), ledger_sequence: null });
    }
    if (worker.keys.has(parsed.new_key_id)) {
      return Object.freeze({ ok: false, reason: 'key_id_reused', worker: freezeWorker(worker), ledger_sequence: null });
    }
    if (this.#usedNonces.has(parsed.rotation_nonce)) {
      return Object.freeze({ ok: false, reason: 'nonce_reused', worker: freezeWorker(worker), ledger_sequence: null });
    }

    const currentKey = worker.keys.get(parsed.previous_key_id);
    if (!currentKey || currentKey.status !== 'active') {
      return Object.freeze({ ok: false, reason: 'key_not_active', worker: freezeWorker(worker), ledger_sequence: null });
    }

    const checkReason = this.verifyRotationSignatures(parsed, currentKey.public_key);
    if (checkReason !== null) {
      return Object.freeze({ ok: false, reason: checkReason, worker: freezeWorker(worker), ledger_sequence: null });
    }

    const payloadOnly: WorkerKeyRotationPayload = {
      worker_id: parsed.worker_id,
      previous_key_id: parsed.previous_key_id,
      new_key_id: parsed.new_key_id,
      new_public_key_spki: parsed.new_public_key_spki,
      rotation_nonce: parsed.rotation_nonce,
      rotated_at: parsed.rotated_at,
    };
    const rotHash = rotationSigningHash(payloadOnly);

    let sequence: number;
    try {
      const appended = await appendLedgerEvent(this.#stateDirectory, {
        event_type: WORKER_KEY_ROTATED_EVENT,
        actor_type: 'system',
        actor_id: parsed.worker_id,
        occurred_at: parsed.rotated_at,
        idempotency_key: 'worker:rotate:' + rotHash,
        payload: {
          worker_id: parsed.worker_id,
          previous_key_id: parsed.previous_key_id,
          new_key_id: parsed.new_key_id,
          new_public_key_spki: parsed.new_public_key_spki,
          rotation_nonce: parsed.rotation_nonce,
          new_key_proof: parsed.new_key_proof,
          rotation_signature: parsed.rotation_signature,
          rotated_at: parsed.rotated_at,
        },
      });
      sequence = appended.record.sequence;
    } catch {
      return Object.freeze({ ok: false, reason: 'persistence_failed', worker: null, ledger_sequence: null });
    }

    await this.sync();
    const updated = this.getWorker(parsed.worker_id);
    return Object.freeze({
      ok: updated?.active_key_id === parsed.new_key_id,
      reason: updated?.active_key_id === parsed.new_key_id ? 'ok' : 'persistence_failed',
      worker: updated,
      ledger_sequence: sequence,
    });
  }

  private serializeMutation<T>(step: () => Promise<T>): Promise<T> {
    const run = this.#mutationQueue.catch(() => undefined).then(step);
    this.#mutationQueue = run.catch(() => undefined);
    return run;
  }

  private verifyRotationSignatures(
    req: WorkerKeyRotationRequest,
    currentPublicKey: KeyObject,
  ): Exclude<WorkerMutationReason, 'ok'> | null {
    const rotSig = decodeSignature64(req.rotation_signature);
    if (!rotSig) return 'malformed';
    const proofCheck = verifyWorkerKeyProof({
      worker_id: req.worker_id,
      key_id: req.new_key_id,
      nonce: req.rotation_nonce,
      public_key_spki_base64: req.new_public_key_spki,
      proof_signature: req.new_key_proof,
    });
    if (!proofCheck.ok) return proofCheck.reason;

    const payloadOnly: WorkerKeyRotationPayload = {
      worker_id: req.worker_id,
      previous_key_id: req.previous_key_id,
      new_key_id: req.new_key_id,
      new_public_key_spki: req.new_public_key_spki,
      rotation_nonce: req.rotation_nonce,
      rotated_at: req.rotated_at,
    };
    if (!verify(null, workerKeyRotationSigningMessage(payloadOnly), currentPublicKey, rotSig)) {
      return 'rotation_signature_invalid';
    }
    return null;
  }

  private replayRecord(record: LedgerRecord):
    | { readonly kind: 'ignored' }
    | { readonly kind: 'applied'; readonly revoked?: { readonly workerId: string; readonly revokedAt: string } }
    | { readonly kind: 'rejected'; readonly workerId: string | null; readonly reason: string } {
    const { event } = record;
    const workerIdRaw = typeof event.payload.worker_id === 'string' ? event.payload.worker_id : null;

    if (event.event_type === WORKER_ENROLLED_EVENT) {
      const extracted = extractSubmissionFromLedgerPayload(event.payload);
      if (!extracted) return { kind: 'rejected', workerId: workerIdRaw, reason: 'malformed' };
      const evaluationTime = new Date(event.occurred_at);
      const verified = verifyWorkerEnrollmentSubmission(extracted.submission, this.#approverRegistry, evaluationTime);
      if (!verified.ok) return { kind: 'rejected', workerId: workerIdRaw, reason: verified.reason };
      // Also ensure approver key wasn't revoked before the event was recorded on the ledger.
      const approverKey = this.#approverRegistry.keys.get(verified.approver_key_id);
      if (approverKey?.revoked_at !== null && approverKey !== undefined
        && Date.parse(approverKey.revoked_at) <= Date.parse(event.recorded_at)) {
        return { kind: 'rejected', workerId: verified.invite.worker_id, reason: 'key_revoked' };
      }
      if (verified.invite_hash !== extracted.inviteHash) {
        return { kind: 'rejected', workerId: verified.invite.worker_id, reason: 'invite_hash_mismatch' };
      }
      if (this.#usedNonces.has(verified.invite.nonce)) {
        return { kind: 'rejected', workerId: verified.invite.worker_id, reason: 'nonce_reused' };
      }
      if (this.#workers.has(verified.invite.worker_id)) {
        return { kind: 'rejected', workerId: verified.invite.worker_id, reason: 'worker_already_enrolled' };
      }

      const initialKey: MutableWorkerKey = {
        key_id: verified.worker_key_id,
        public_key: verified.worker_public_key,
        public_key_spki_base64: verified.worker_public_key_spki_base64,
        status: 'active',
        added_at: event.recorded_at,
        retired_at: null,
      };
      this.#workers.set(verified.invite.worker_id, {
        worker_id: verified.invite.worker_id,
        status: 'active',
        authority_domain: verified.invite.authority_domain,
        allowed_workspaces: verified.invite.allowed_workspaces,
        allowed_runtime_profiles: verified.invite.allowed_runtime_profiles,
        max_concurrent_leases: verified.invite.max_concurrent_leases,
        approved_by: verified.invite.approved_by,
        approver_key_id: verified.approver_key_id,
        invite_hash: verified.invite_hash,
        enrolled_at: event.recorded_at,
        active_key_id: verified.worker_key_id,
        revoked_at: null,
        revoked_by: null,
        revocation_reason: null,
        keys: new Map([[verified.worker_key_id, initialKey]]),
      });
      this.#usedNonces.add(verified.invite.nonce);
      return { kind: 'applied' };
    }

    if (event.event_type === WORKER_REVOKED_EVENT) {
      if (event.actor.type !== 'owner' && event.actor.type !== 'cli') {
        return { kind: 'rejected', workerId: workerIdRaw, reason: 'unauthorized_actor' };
      }
      const workerId = typeof event.payload.worker_id === 'string' ? event.payload.worker_id : null;
      const revokedBy = typeof event.payload.revoked_by === 'string' ? event.payload.revoked_by : null;
      const reason = typeof event.payload.revocation_reason === 'string' ? event.payload.revocation_reason : null;
      const revokedAt = typeof event.payload.revoked_at === 'string' ? event.payload.revoked_at : null;
      if (!workerId || !WORKER_ID.test(workerId)
        || !revokedBy || !ACTOR_OR_KEY_ID.test(revokedBy)
        || !reason || !(WORKER_REVOCATION_REASONS as readonly string[]).includes(reason)
        || !revokedAt || !isCanonicalTimestamp(revokedAt)) {
        return { kind: 'rejected', workerId: workerIdRaw, reason: 'malformed' };
      }
      const worker = this.#workers.get(workerId);
      if (!worker) return { kind: 'rejected', workerId, reason: 'not_found' };
      if (worker.status === 'revoked') return { kind: 'rejected', workerId, reason: 'already_revoked' };

      worker.status = 'revoked';
      worker.active_key_id = null;
      worker.revoked_at = revokedAt;
      worker.revoked_by = revokedBy;
      worker.revocation_reason = reason as WorkerRevocationReason;
      for (const key of worker.keys.values()) {
        if (key.status === 'active') {
          key.status = 'revoked';
          key.retired_at = revokedAt;
        } else {
          key.status = 'revoked';
        }
      }
      return { kind: 'applied', revoked: { workerId, revokedAt } };
    }

    if (event.event_type === WORKER_KEY_ROTATED_EVENT) {
      const parsed = parseRotationRequest(event.payload);
      if (!parsed) return { kind: 'rejected', workerId: workerIdRaw, reason: 'malformed' };
      const worker = this.#workers.get(parsed.worker_id);
      if (!worker) return { kind: 'rejected', workerId: parsed.worker_id, reason: 'not_found' };
      if (worker.status !== 'active') return { kind: 'rejected', workerId: parsed.worker_id, reason: 'worker_revoked' };
      if (worker.active_key_id !== parsed.previous_key_id) {
        return { kind: 'rejected', workerId: parsed.worker_id, reason: 'key_not_active' };
      }
      if (worker.keys.has(parsed.new_key_id)) {
        return { kind: 'rejected', workerId: parsed.worker_id, reason: 'key_id_reused' };
      }
      if (this.#usedNonces.has(parsed.rotation_nonce)) {
        return { kind: 'rejected', workerId: parsed.worker_id, reason: 'nonce_reused' };
      }
      const currentKey = worker.keys.get(parsed.previous_key_id);
      if (!currentKey || currentKey.status !== 'active') {
        return { kind: 'rejected', workerId: parsed.worker_id, reason: 'key_not_active' };
      }
      const checkReason = this.verifyRotationSignatures(parsed, currentKey.public_key);
      if (checkReason !== null) {
        return { kind: 'rejected', workerId: parsed.worker_id, reason: checkReason };
      }
      const newKeyCheck = verifyWorkerKeyProof({
        worker_id: parsed.worker_id,
        key_id: parsed.new_key_id,
        nonce: parsed.rotation_nonce,
        public_key_spki_base64: parsed.new_public_key_spki,
        proof_signature: parsed.new_key_proof,
      });
      if (!newKeyCheck.ok) {
        return { kind: 'rejected', workerId: parsed.worker_id, reason: newKeyCheck.reason };
      }

      currentKey.status = 'rotated';
      currentKey.retired_at = parsed.rotated_at;
      worker.keys.set(parsed.new_key_id, {
        key_id: parsed.new_key_id,
        public_key: newKeyCheck.public_key,
        public_key_spki_base64: parsed.new_public_key_spki,
        status: 'active',
        added_at: parsed.rotated_at,
        retired_at: null,
      });
      worker.active_key_id = parsed.new_key_id;
      this.#usedNonces.add(parsed.rotation_nonce);
      return { kind: 'applied' };
    }

    return { kind: 'ignored' };
  }
}
