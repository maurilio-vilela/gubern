import { sign, verify, type KeyObject } from 'node:crypto';
import {
  authorizationBindingHash,
  authorizationPayloadHash,
  createHumanApproval,
  type AuthorizationGrant,
  type AuthorizationPolicy,
  type AuthorizationRequest,
  type HumanApproval,
} from './authorization-gateway.js';
import type { ApproverRegistry } from './approver-signature.js';
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';

/**
 * GUB-012/GUB-013 Fatia 3 — aprovação interativa vinculada (docs/56, ADR-0043).
 *
 * O Event Ledger é a fonte da verdade. Um pedido de aprovação (`approval.requested`) guarda só o
 * hash de vínculo (pedido + política + grant + payload), a linhagem de quem pediu (sessão,
 * encarnação do processo e turno) e metadados para o card; nunca o grant nem o payload. A decisão
 * (`approval.decided`) é aceita uma única vez, só dentro da validade, só com a mesma linhagem e o
 * mesmo vínculo recalculado; aprovação L4 exige assinatura Ed25519 de um aprovador registrado,
 * verificada também no replay. A aprovação concedida é consumida uma única vez
 * (`approval.consumed`), por hash exato da ação: a chave de idempotência do ledger garante o uso
 * único mesmo entre processos. Não existe "permitir sempre".
 */

export const APPROVAL_REQUESTED_EVENT = 'approval.requested';
export const APPROVAL_DECIDED_EVENT = 'approval.decided';
export const APPROVAL_CONSUMED_EVENT = 'approval.consumed';
export const APPROVAL_EXPIRED_EVENT = 'approval.expired';
export const ACTION_APPROVAL_SIGNATURE_CONTEXT = 'gubern.action-approval.v1:';
export const MAX_APPROVAL_TTL_MS = 15 * 60_000;
export const MIN_APPROVAL_TTL_MS = 30_000;

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_PENDING = 1_000;

export type ApprovalState = 'pending' | 'approved' | 'denied' | 'expired' | 'consumed';

export interface ApprovalLineage {
  readonly session_id: string;
  /** Identidade do processo que pediu; um reinício gera outra e invalida o pedido antigo. */
  readonly incarnation: string;
  readonly turn_seq: number;
}

export interface ApprovalRecord {
  readonly approval_request_id: string;
  readonly workspace_id: string;
  readonly domain: string;
  readonly risk_level: 'L3' | 'L4';
  readonly resource: string;
  readonly tool: string;
  readonly operation: string;
  readonly agent_id: string;
  readonly binding_hash: string;
  readonly payload_hash: string;
  readonly idempotency_key: string;
  readonly requested_at: string;
  readonly expires_at: string;
  readonly lineage: ApprovalLineage;
  readonly state: ApprovalState;
  readonly decided_by: string | null;
  readonly decided_at: string | null;
  readonly action_hash: string | null;
}

export type ApprovalReason =
  | 'requested'
  | 'approved'
  | 'denied'
  | 'consumed'
  | 'invalid_request'
  | 'not_found'
  | 'not_pending'
  | 'approval_expired'
  | 'lineage_mismatch'
  | 'binding_mismatch'
  | 'self_approval'
  | 'signature_required'
  | 'signature_invalid'
  | 'action_hash_mismatch'
  | 'already_consumed'
  | 'capacity_exceeded'
  | 'persistence_failed';

export interface ApprovalResult {
  readonly ok: boolean;
  readonly reason: ApprovalReason;
  readonly record: ApprovalRecord | null;
  /** Só em `approved`: a confirmação humana vinculada para o AuthorizationGateway. */
  readonly approval: HumanApproval | null;
}

export interface ApprovalRequestInput {
  readonly approval_request_id: string;
  readonly request: AuthorizationRequest;
  readonly policy: AuthorizationPolicy;
  readonly grant: AuthorizationGrant;
  readonly lineage: ApprovalLineage;
  readonly ttl_ms?: number;
}

export interface ApprovalSignature {
  readonly key_id: string;
  readonly signature: string;
}

export interface ApprovalDecisionInput {
  readonly approval_request_id: string;
  readonly decision: 'approve' | 'deny';
  readonly decided_by: string;
  readonly lineage: ApprovalLineage;
  readonly request: AuthorizationRequest;
  readonly policy: AuthorizationPolicy;
  readonly grant: AuthorizationGrant;
  /** Obrigatória para aprovar L4. */
  readonly signature?: ApprovalSignature;
}

export interface ApprovalReplayRejection {
  readonly sequence: number;
  readonly event_type: string;
  readonly reason: string;
}

export interface ApprovalFlowOptions {
  readonly registry: ApproverRegistry;
  readonly now?: () => Date;
}

function done(ok: boolean, reason: ApprovalReason, record: ApprovalRecord | null = null, approval: HumanApproval | null = null): ApprovalResult {
  return { ok, reason, record, approval };
}

function validLineage(value: ApprovalLineage | undefined): value is ApprovalLineage {
  return typeof value === 'object' && value !== null
    && typeof value.session_id === 'string' && UUID.test(value.session_id)
    && typeof value.incarnation === 'string' && UUID.test(value.incarnation)
    && Number.isSafeInteger(value.turn_seq) && value.turn_seq >= 1;
}

function sameLineage(a: ApprovalLineage, b: ApprovalLineage): boolean {
  return a.session_id === b.session_id && a.incarnation === b.incarnation && a.turn_seq === b.turn_seq;
}

/** Mensagem que o aprovador assina: contexto fixo + hash canônico do que ele vê no card. */
export function actionApprovalSigningMessage(record: Pick<ApprovalRecord, 'approval_request_id' | 'binding_hash' | 'expires_at' | 'risk_level' | 'workspace_id' | 'resource'>, approvedBy: string): Buffer {
  return Buffer.from(ACTION_APPROVAL_SIGNATURE_CONTEXT + authorizationPayloadHash({
    approval_request_id: record.approval_request_id,
    binding_hash: record.binding_hash,
    expires_at: record.expires_at,
    risk_level: record.risk_level,
    workspace_id: record.workspace_id,
    resource: record.resource,
    decision: 'approve',
    approved_by: approvedBy,
  }), 'utf8');
}

/** Assinatura feita fora do GUBERN, pelo humano; exposta para a ferramenta do dono e para testes. */
export function signActionApproval(record: ApprovalRecord, approvedBy: string, keyId: string, privateKey: KeyObject): ApprovalSignature {
  if (!ID.test(keyId) || privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Chave de assinatura inválida.');
  return { key_id: keyId, signature: sign(null, actionApprovalSigningMessage(record, approvedBy), privateKey).toString('base64') };
}

function verifyActionSignature(
  record: ApprovalRecord,
  approvedBy: string,
  signature: ApprovalSignature | undefined,
  registry: ApproverRegistry,
  at: Date,
): boolean {
  if (!signature || typeof signature.key_id !== 'string' || typeof signature.signature !== 'string'
    || !BASE64.test(signature.signature)) return false;
  const bytes = Buffer.from(signature.signature, 'base64');
  if (bytes.length !== 64) return false;
  const key = registry.keys.get(signature.key_id);
  if (!key || key.approver_id !== approvedBy) return false;
  if (key.revoked_at !== null && Date.parse(key.revoked_at) <= at.getTime()) return false;
  return verify(null, actionApprovalSigningMessage(record, approvedBy), key.public_key, bytes);
}

function str(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') throw new Error('Campo ausente: ' + key);
  return value;
}

export class DurableApprovalFlow {
  readonly #stateDirectory: string;
  readonly #registry: ApproverRegistry;
  readonly #now: () => Date;
  readonly #records = new Map<string, ApprovalRecord>();
  readonly #rejections: ApprovalReplayRejection[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string, options: ApprovalFlowOptions) {
    this.#stateDirectory = stateDirectory;
    this.#registry = options.registry;
    this.#now = options.now ?? (() => new Date());
  }

  public static async open(stateDirectory: string, options: ApprovalFlowOptions): Promise<DurableApprovalFlow> {
    const flow = new DurableApprovalFlow(stateDirectory, options);
    await flow.sync();
    return flow;
  }

  public get rejections(): readonly ApprovalReplayRejection[] {
    return Object.freeze([...this.#rejections]);
  }

  public get(approvalRequestId: string): ApprovalRecord | null {
    return this.#records.get(approvalRequestId) ?? null;
  }

  /** Pedidos ainda pendentes de um workspace (para o card), sem os já vencidos. */
  public pending(workspaceId: string): readonly ApprovalRecord[] {
    const now = this.#now().getTime();
    return [...this.#records.values()]
      .filter((record) => record.workspace_id === workspaceId && record.state === 'pending' && Date.parse(record.expires_at) > now)
      .sort((a, b) => a.requested_at.localeCompare(b.requested_at));
  }

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  /** Registra um pedido L3/L4 pendente; o mesmo id com o mesmo vínculo é idempotente. */
  public async request(input: ApprovalRequestInput): Promise<ApprovalResult> {
    await this.sync();
    const ttl = input.ttl_ms ?? MAX_APPROVAL_TTL_MS;
    if (typeof input !== 'object' || input === null || !ID.test(input.approval_request_id ?? '') || !validLineage(input.lineage)
      || !Number.isSafeInteger(ttl) || ttl < MIN_APPROVAL_TTL_MS || ttl > MAX_APPROVAL_TTL_MS) {
      return done(false, 'invalid_request');
    }
    let binding: string;
    let payloadHash: string;
    try {
      binding = authorizationBindingHash(input.request, input.policy, input.grant);
      payloadHash = authorizationPayloadHash(input.request.payload);
    } catch {
      return done(false, 'invalid_request');
    }
    const { request } = input;
    if ((request.risk_level !== 'L3' && request.risk_level !== 'L4') || request.idempotency_key === null) {
      return done(false, 'invalid_request');
    }
    const existing = this.#records.get(input.approval_request_id);
    if (existing) return existing.binding_hash === binding ? done(true, 'requested', existing) : done(false, 'binding_mismatch', existing);
    if ([...this.#records.values()].filter((record) => record.state === 'pending').length >= MAX_PENDING) {
      return done(false, 'capacity_exceeded');
    }
    const now = this.#now();
    const payload: Record<string, LedgerPayloadValue> = {
      approval_request_id: input.approval_request_id,
      domain: request.domain,
      risk_level: request.risk_level,
      resource: request.resource,
      tool: request.tool,
      operation: request.operation,
      agent_id: request.agent_id,
      binding_hash: binding,
      payload_hash: payloadHash,
      action_idempotency_key: request.idempotency_key,
      requested_at: now.toISOString(),
      expires_at: new Date(now.getTime() + ttl).toISOString(),
      session_id: input.lineage.session_id,
      incarnation: input.lineage.incarnation,
      turn_seq: input.lineage.turn_seq,
    };
    const appended = await this.append(APPROVAL_REQUESTED_EVENT, request.workspace_id, 'agent', request.agent_id,
      'approval-requested:' + input.approval_request_id, payload);
    if (appended === 'failed') return done(false, 'persistence_failed');
    await this.sync();
    const stored = this.#records.get(input.approval_request_id) ?? null;
    if (!stored || stored.binding_hash !== binding) return done(false, 'binding_mismatch', stored);
    return done(true, 'requested', stored);
  }

  /** Decisão humana; aceita uma única vez, dentro da validade e com linhagem e vínculo idênticos. */
  public async decide(input: ApprovalDecisionInput): Promise<ApprovalResult> {
    await this.sync();
    if (typeof input !== 'object' || input === null || (input.decision !== 'approve' && input.decision !== 'deny')
      || typeof input.decided_by !== 'string' || !ID.test(input.decided_by) || !validLineage(input.lineage)) {
      return done(false, 'invalid_request');
    }
    const record = this.#records.get(input.approval_request_id);
    if (!record) return done(false, 'not_found');
    if (record.state !== 'pending') return done(false, 'not_pending', record);
    const now = this.#now();
    if (now.getTime() >= Date.parse(record.expires_at)) {
      await this.expire(record);
      return done(false, 'approval_expired', this.#records.get(record.approval_request_id) ?? record);
    }
    if (!sameLineage(record.lineage, input.lineage)) return done(false, 'lineage_mismatch', record);
    let binding: string;
    try { binding = authorizationBindingHash(input.request, input.policy, input.grant); }
    catch { return done(false, 'binding_mismatch', record); }
    if (binding !== record.binding_hash) return done(false, 'binding_mismatch', record);
    if (input.decided_by === record.agent_id || input.decided_by === input.request.agent_id) return done(false, 'self_approval', record);

    let approval: HumanApproval | null = null;
    if (input.decision === 'approve') {
      if (record.risk_level === 'L4') {
        if (!input.signature) return done(false, 'signature_required', record);
        if (!verifyActionSignature(record, input.decided_by, input.signature, this.#registry, now)) {
          return done(false, 'signature_invalid', record);
        }
      }
      try {
        approval = createHumanApproval({
          request: input.request,
          policy: input.policy,
          grant: input.grant,
          approval_id: record.approval_request_id,
          approved_by: input.decided_by,
          approved_at: now.toISOString(),
          expires_at: record.expires_at,
        });
      } catch {
        return done(false, 'binding_mismatch', record);
      }
    }
    const payload: Record<string, LedgerPayloadValue> = {
      approval_request_id: record.approval_request_id,
      binding_hash: record.binding_hash,
      decision: input.decision,
      decided_by: input.decided_by,
      decided_at: now.toISOString(),
      action_hash: approval?.action_hash ?? null,
      approver_key_id: input.decision === 'approve' && record.risk_level === 'L4' ? input.signature!.key_id : null,
      approval_signature: input.decision === 'approve' && record.risk_level === 'L4' ? input.signature!.signature : null,
    };
    const appended = await this.append(APPROVAL_DECIDED_EVENT, record.workspace_id, 'owner', input.decided_by,
      'approval-decided:' + record.approval_request_id, payload);
    await this.sync();
    const stored = this.#records.get(record.approval_request_id) ?? record;
    if (appended === 'failed') return done(false, 'persistence_failed', stored);
    if (appended === 'conflict' || stored.decided_by !== input.decided_by || stored.decided_at !== payload.decided_at) {
      return done(false, 'not_pending', stored);
    }
    return input.decision === 'approve' ? done(true, 'approved', stored, approval) : done(true, 'denied', stored);
  }

  /** Consome a aprovação uma única vez, pelo hash exato da ação aprovada. */
  public async consume(approvalRequestId: string, actionHash: string): Promise<ApprovalResult> {
    await this.sync();
    if (!ID.test(approvalRequestId) || !HASH.test(actionHash)) return done(false, 'invalid_request');
    const record = this.#records.get(approvalRequestId);
    if (!record) return done(false, 'not_found');
    if (record.state === 'consumed') return done(false, 'already_consumed', record);
    if (record.state !== 'approved') return done(false, 'not_pending', record);
    if (record.action_hash !== actionHash) return done(false, 'action_hash_mismatch', record);
    if (this.#now().getTime() >= Date.parse(record.expires_at)) {
      await this.expire(record);
      return done(false, 'approval_expired', this.#records.get(approvalRequestId) ?? record);
    }
    const appended = await this.append(APPROVAL_CONSUMED_EVENT, record.workspace_id, 'system', 'gubern-gateway',
      'approval-consumed:' + approvalRequestId, { approval_request_id: approvalRequestId, action_hash: actionHash });
    await this.sync();
    const stored = this.#records.get(approvalRequestId) ?? record;
    if (appended === 'failed') return done(false, 'persistence_failed', stored);
    if (appended !== 'appended') return done(false, 'already_consumed', stored);
    return done(true, 'consumed', stored);
  }

  /** Marca no ledger os pedidos e aprovações vencidos; devolve quantos mudaram. */
  public async expireDue(): Promise<number> {
    await this.sync();
    const now = this.#now().getTime();
    let count = 0;
    for (const record of [...this.#records.values()]) {
      if ((record.state === 'pending' || record.state === 'approved') && now >= Date.parse(record.expires_at)) {
        await this.expire(record);
        count += 1;
      }
    }
    return count;
  }

  private async expire(record: ApprovalRecord): Promise<void> {
    await this.append(APPROVAL_EXPIRED_EVENT, record.workspace_id, 'system', 'gubern-gateway',
      'approval-expired:' + record.approval_request_id,
      { approval_request_id: record.approval_request_id, expires_at: record.expires_at, expired_at: this.#now().toISOString() });
    await this.sync();
  }

  private async append(
    eventType: string,
    workspaceId: string,
    actorType: 'agent' | 'owner' | 'system',
    actorId: string,
    idempotencyKey: string,
    payload: Record<string, LedgerPayloadValue>,
  ): Promise<'appended' | 'duplicate' | 'conflict' | 'failed'> {
    try {
      const result = await appendLedgerEvent(this.#stateDirectory, {
        event_type: eventType,
        workspace_id: workspaceId,
        actor_type: actorType,
        actor_id: actorId,
        idempotency_key: idempotencyKey,
        payload,
      });
      return result.duplicate ? 'duplicate' : 'appended';
    } catch (error) {
      return error instanceof Error && /Idempotency key já utilizada/.test(error.message) ? 'conflict' : 'failed';
    }
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do estado de aprovações já sincronizado.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      const type = record.event.event_type;
      if (type.startsWith('approval.')) {
        const outcome = this.apply(record);
        if (outcome !== null) this.#rejections.push(Object.freeze({ sequence: record.sequence, event_type: type, reason: outcome }));
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  /** Aplica um evento; devolve o motivo da rejeição ou `null`. */
  private apply(ledger: LedgerRecord): string | null {
    const { event } = ledger;
    const payload = event.payload;
    let id: string;
    try { id = str(payload, 'approval_request_id'); } catch { return 'malformed'; }
    const current = this.#records.get(id);
    try {
      switch (event.event_type) {
        case APPROVAL_REQUESTED_EVENT: {
          if (current) return 'duplicate_request';
          const risk = str(payload, 'risk_level');
          const turn = payload.turn_seq;
          if ((risk !== 'L3' && risk !== 'L4') || typeof turn !== 'number' || event.workspace_id === undefined
            || !HASH.test(str(payload, 'binding_hash')) || !HASH.test(str(payload, 'payload_hash'))) return 'malformed';
          const lineage = { session_id: str(payload, 'session_id'), incarnation: str(payload, 'incarnation'), turn_seq: turn };
          if (!validLineage(lineage)) return 'malformed';
          const ttl = Date.parse(str(payload, 'expires_at')) - Date.parse(str(payload, 'requested_at'));
          if (!(ttl >= MIN_APPROVAL_TTL_MS && ttl <= MAX_APPROVAL_TTL_MS)) return 'ttl_out_of_range';
          this.#records.set(id, Object.freeze({
            approval_request_id: id,
            workspace_id: event.workspace_id,
            domain: str(payload, 'domain'),
            risk_level: risk,
            resource: str(payload, 'resource'),
            tool: str(payload, 'tool'),
            operation: str(payload, 'operation'),
            agent_id: str(payload, 'agent_id'),
            binding_hash: str(payload, 'binding_hash'),
            payload_hash: str(payload, 'payload_hash'),
            idempotency_key: str(payload, 'action_idempotency_key'),
            requested_at: str(payload, 'requested_at'),
            expires_at: str(payload, 'expires_at'),
            lineage: Object.freeze(lineage),
            state: 'pending',
            decided_by: null,
            decided_at: null,
            action_hash: null,
          }));
          return null;
        }
        case APPROVAL_DECIDED_EVENT: {
          if (!current) return 'not_found';
          if (current.state !== 'pending') return 'not_pending';
          if (str(payload, 'binding_hash') !== current.binding_hash) return 'binding_mismatch';
          const decision = str(payload, 'decision');
          const decidedBy = str(payload, 'decided_by');
          const decidedAt = str(payload, 'decided_at');
          if (decidedBy === current.agent_id) return 'self_approval';
          if (!(Date.parse(decidedAt) >= Date.parse(current.requested_at) && Date.parse(decidedAt) < Date.parse(current.expires_at))) {
            return 'approval_window';
          }
          if (decision === 'deny') {
            this.#records.set(id, Object.freeze({ ...current, state: 'denied', decided_by: decidedBy, decided_at: decidedAt }));
            return null;
          }
          if (decision !== 'approve') return 'malformed';
          const actionHash = str(payload, 'action_hash');
          if (!HASH.test(actionHash)) return 'malformed';
          if (current.risk_level === 'L4') {
            const signature = { key_id: str(payload, 'approver_key_id'), signature: str(payload, 'approval_signature') };
            if (!verifyActionSignature(current, decidedBy, signature, this.#registry, new Date(event.recorded_at))) return 'signature_invalid';
          }
          this.#records.set(id, Object.freeze({ ...current, state: 'approved', decided_by: decidedBy, decided_at: decidedAt, action_hash: actionHash }));
          return null;
        }
        case APPROVAL_CONSUMED_EVENT: {
          if (!current) return 'not_found';
          if (current.state !== 'approved') return 'not_approved';
          if (str(payload, 'action_hash') !== current.action_hash) return 'action_hash_mismatch';
          this.#records.set(id, Object.freeze({ ...current, state: 'consumed' }));
          return null;
        }
        case APPROVAL_EXPIRED_EVENT: {
          if (!current) return 'not_found';
          if (current.state !== 'pending' && current.state !== 'approved') return 'not_open';
          if (!(Date.parse(str(payload, 'expired_at')) >= Date.parse(current.expires_at))) return 'premature_expiry';
          this.#records.set(id, Object.freeze({ ...current, state: 'expired' }));
          return null;
        }
        default:
          return 'unknown_event';
      }
    } catch {
      return 'malformed';
    }
  }
}
