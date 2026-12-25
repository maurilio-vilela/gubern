import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_CHILDREN_PER_TASK, DelegationBook, type Delegation } from './agent-delegation.js';
import { DurableAgentRoster, riskRank, type AgentProfile } from './agent-roster.js';
import { DelegationProposals, type Proposal } from './delegation-proposals.js';
import type { DurableOwnerQuotaGate } from './durable-owner-quota.js';
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';
import { listRuntimeSessionRecords, type RuntimeSessionRecord } from './runtime-session.js';
import { getTaskPlan, listTaskPlans, type TaskPlan } from './task-scheduler.js';

/**
 * ADR-0048 (§1–§7, docs/58 §14) — execução automática das filhas de delegação aprovadas.
 *
 * - Duas etapas desligadas por padrão (§1, §7):
 *   - Etapa 1 (`dispatchByOperator`): comando explícito do operador (`gubern delegation dispatch`),
 *     reusando integralmente o caminho `runtime run`.
 *   - Etapa 2 (`dispatchTick`): fase opcional do tick do `RuntimeBackoffSupervisor`, habilitada
 *     apenas por configuração explícita do workspace e limitada por lote (`max_dispatches_per_tick`)
 *     e concorrência (`max_concurrent_children`).
 * - Kill switch global (`GUBERN_DELEGATION_AUTO_DISPATCH_KILL` — nome documentado no ADR-0048 —
 *   ou o nome legado `GUBERN_DELEGATION_AUTO_DISPATCH_DISABLED`, ou `global_kill_switch`) desliga
 *   qualquer despacho sem cancelar filhas já `running` nem apagar auditoria (§7).
 * - Elegibilidade e tetos rechecados fail-closed no instante do despacho (§2–§4): nunca aprova
 *   propostas pendentes nem portões L3/L4 (`waiting_approval`).
 * - Idempotência por `dispatch_id` determinístico derivado de `(proposal_id, child_task_id)` com
 *   auditoria `agent.delegation_dispatched` (só metadados) e detecção de forjas no replay (§5–§6).
 * - Recusas auditadas (`agent.delegation_dispatch_refused`) expostas em `gubern status` e `alerts` (§6).
 */

export const DELEGATION_DISPATCHED_EVENT = 'agent.delegation_dispatched';
export const DELEGATION_DISPATCH_REFUSED_EVENT = 'agent.delegation_dispatch_refused';
/** Devolve uma reivindicação cuja filha nunca chegou a ter sessão de runtime (ADR-0048 §5). */
export const DELEGATION_DISPATCH_RELEASED_EVENT = 'agent.delegation_dispatch_released';
/** Tentativas que o tick faz sozinho; depois disso só o dono despacha de novo. */
export const MAX_TICK_DISPATCH_ATTEMPTS = 3;
/** Reivindicação sem liberação e sem sessão por mais que isso é tratada como crash do despachante. */
export const ORPHAN_CLAIM_AFTER_MS = 10 * 60 * 1000;
export const DELEGATION_AUTO_DISPATCH_KILL_ENV = 'GUBERN_DELEGATION_AUTO_DISPATCH_DISABLED';
/** Nome documentado no ADR-0048 (§7/Consequências), docs/58 §14 e docs/25; honrado junto do nome legado acima (C9-01). */
export const DELEGATION_AUTO_DISPATCH_DOCUMENTED_KILL_ENV = 'GUBERN_DELEGATION_AUTO_DISPATCH_KILL';
export const DEFAULT_MAX_DISPATCHES_PER_TICK = 2;
export const DEFAULT_MAX_CONCURRENT_AUTO_CHILDREN = 2;
export const MAX_AUTO_DISPATCH_LIMIT = 10;

const DISPATCH_ID = /^disp-[0-9a-f]{24}$/;
const PROPOSAL_ID = /^prop-[0-9a-f]{16}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_PROPOSAL_FILE_BYTES = 64 * 1024;
const ACTIVE_RUNTIME_STATUSES = new Set(['starting', 'running', 'waiting']);

export interface DelegationAutoDispatchWorkspacePolicy {
  readonly enabled: boolean;
  readonly max_dispatches_per_tick?: number;
  readonly max_concurrent_children?: number;
}

export interface DelegationAutoDispatchConfig {
  readonly global_kill_switch?: boolean;
  readonly workspaces?: Readonly<Record<string, DelegationAutoDispatchWorkspacePolicy>>;
}

export interface ResolvedWorkspaceAutoDispatchPolicy {
  readonly allowed: boolean;
  readonly reason: 'enabled' | 'global_kill_switch' | 'workspace_disabled' | 'invalid_policy';
  readonly max_dispatches_per_tick: number;
  readonly max_concurrent_children: number;
}

export type DispatchReleaseReason = 'prepare_failed' | 'orphan_claim';

export interface DelegationDispatchRecord {
  readonly dispatch_id: string;
  readonly proposal_id: string;
  readonly child_task_id: string;
  readonly parent_task_id: string;
  readonly workspace_id: string;
  readonly from_agent: string;
  readonly to_agent: string;
  readonly risk_level: string;
  readonly max_estimated_cost: number;
  readonly currency: string;
  readonly stage: 'operator' | 'tick';
  readonly actor_type: 'owner' | 'system';
  readonly actor_id: string;
  readonly batch_index: number;
  readonly batch_limit: number;
  readonly attempt: number;
  readonly claimed_at: string;
  /** Motivo da liberação, ou `null` enquanto a reivindicação vale. */
  readonly released: DispatchReleaseReason | null;
}

export interface DelegationDispatchRefusal {
  readonly child_task_id: string;
  readonly proposal_id: string | null;
  readonly workspace_id: string;
  readonly reason: string;
}

export interface DelegationBlockedChildSummary {
  readonly workspace_id: string;
  readonly task_id: string;
  readonly proposal_id: string | null;
  readonly reason: string;
  readonly recorded_at: string;
}

export interface EligibleDelegationChild {
  readonly dispatch_id: string;
  readonly proposal: Proposal;
  readonly delegation: Delegation;
  readonly plan: TaskPlan;
  readonly child_task_id: string;
  readonly assignee: AgentProfile;
}

export interface DelegationDispatchExecutionResult {
  readonly status: string;
  readonly session_id: string | null;
}

export type DelegationDispatchExecutor = (
  candidate: EligibleDelegationChild,
) => Promise<DelegationDispatchExecutionResult>;

export interface DelegationDispatchBatchResult {
  readonly stage: 'operator' | 'tick';
  readonly kill_switch_active: boolean;
  readonly dispatched: readonly {
    readonly dispatch_id: string;
    readonly proposal_id: string;
    readonly child_task_id: string;
    readonly workspace_id: string;
    readonly to_agent: string;
    readonly session_id: string | null;
    readonly runtime_status: string;
  }[];
  readonly replayed: readonly {
    readonly dispatch_id: string;
    readonly proposal_id: string;
    readonly child_task_id: string;
    readonly workspace_id: string;
  }[];
  readonly refused: readonly DelegationDispatchRefusal[];
}

export interface DelegationAutoDispatcherOptions {
  readonly config?: DelegationAutoDispatchConfig;
  readonly env?: NodeJS.ProcessEnv;
  readonly executor: DelegationDispatchExecutor;
  readonly quotaGate?: DurableOwnerQuotaGate;
  readonly quotaProfileId?: string;
  /** Parada graciosa do supervisor: conferida antes de cada filha, nunca durante uma execução. */
  readonly stopRequested?: () => boolean;
  readonly now?: () => Date;
}

/** Id determinístico de despacho: mesma (proposta, filha) => mesmo idempotency_key (ADR-0048 §5). */
export function delegationDispatchId(proposalId: string, childTaskId: string): string {
  const hash = createHash('sha256').update('delegation-dispatch\n' + proposalId + '\n' + childTaskId, 'utf8').digest('hex');
  return 'disp-' + hash.slice(0, 24);
}

function envFlagActive(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

/** Verifica o interruptor global do processo (flag de config ou variável de ambiente, ADR-0048 §7). */
export function isGlobalKillSwitchActive(
  config: DelegationAutoDispatchConfig | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (config?.global_kill_switch === true) return true;
  // C9-01: o nome documentado (GUBERN_DELEGATION_AUTO_DISPATCH_KILL) e o nome legado do código
  // valem juntos — qualquer um ligado desliga; um operador seguindo o ADR nunca monta kill inerte.
  return envFlagActive(env[DELEGATION_AUTO_DISPATCH_KILL_ENV])
    || envFlagActive(env[DELEGATION_AUTO_DISPATCH_DOCUMENTED_KILL_ENV]);
}

/** Resolve a política de Etapa 2 para um workspace: desligada por padrão, kill switch vence sempre. */
export function resolveWorkspaceAutoDispatchPolicy(
  config: DelegationAutoDispatchConfig | undefined,
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedWorkspaceAutoDispatchPolicy {
  if (isGlobalKillSwitchActive(config, env)) {
    return Object.freeze({
      allowed: false,
      reason: 'global_kill_switch',
      max_dispatches_per_tick: 0,
      max_concurrent_children: 0,
    });
  }
  const policy = config?.workspaces?.[workspaceId];
  if (!policy || policy.enabled !== true) {
    return Object.freeze({
      allowed: false,
      reason: 'workspace_disabled',
      max_dispatches_per_tick: 0,
      max_concurrent_children: 0,
    });
  }
  const maxPerTick = policy.max_dispatches_per_tick ?? DEFAULT_MAX_DISPATCHES_PER_TICK;
  const maxConcurrent = policy.max_concurrent_children ?? DEFAULT_MAX_CONCURRENT_AUTO_CHILDREN;
  if (
    !Number.isSafeInteger(maxPerTick) || maxPerTick < 1 || maxPerTick > MAX_AUTO_DISPATCH_LIMIT
    || !Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > MAX_AUTO_DISPATCH_LIMIT
  ) {
    return Object.freeze({
      allowed: false,
      reason: 'invalid_policy',
      max_dispatches_per_tick: 0,
      max_concurrent_children: 0,
    });
  }
  return Object.freeze({
    allowed: true,
    reason: 'enabled',
    max_dispatches_per_tick: maxPerTick,
    max_concurrent_children: maxConcurrent,
  });
}

function str(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string') throw new Error('Campo ausente: ' + key);
  return value;
}

function num(payload: Readonly<Record<string, LedgerPayloadValue>>, key: string): number {
  const value = payload[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Número inválido: ' + key);
  return value;
}

/**
 * Projeção somente leitura pura para `gubern status` e `gubern alerts` (ADR-0048 §6):
 * identifica filhas de delegação ainda `queued` cujo evento mais recente de despacho foi uma recusa
 * (`agent.delegation_dispatch_refused`), sem criar estado nem fazer leituras extras de disco.
 */
export function findBlockedDelegationChildrenFromRecords(
  plans: readonly TaskPlan[],
  records: readonly LedgerRecord[],
): readonly DelegationBlockedChildSummary[] {
  const queuedById = new Map<string, TaskPlan>();
  for (const plan of plans) {
    if (plan.status === 'queued') queuedById.set(plan.task_id, plan);
  }
  if (queuedById.size === 0) return [];

  const latestByChild = new Map<string, DelegationBlockedChildSummary | null>();
  for (const record of records) {
    const type = record.event.event_type;
    if (type !== DELEGATION_DISPATCH_REFUSED_EVENT && type !== DELEGATION_DISPATCH_RELEASED_EVENT
      && type !== DELEGATION_DISPATCHED_EVENT) continue;
    const childId = record.event.payload.child_task_id;
    if (typeof childId !== 'string' || !queuedById.has(childId)) continue;
    // AUTO-37 (iv): só ator de despacho (system/owner) projeta; evento de agente nunca esconde nem inventa bloqueio.
    const actorType = record.event.actor.type;
    if (actorType !== 'system' && actorType !== 'owner') continue;
    if (type === DELEGATION_DISPATCHED_EVENT) {
      latestByChild.set(childId, null);
      continue;
    }
    const reason = record.event.payload.reason;
    const propId = record.event.payload.proposal_id;
    const plan = queuedById.get(childId)!;
    if (typeof reason !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(reason)) continue;
    latestByChild.set(childId, Object.freeze({
      workspace_id: plan.workspace_id,
      task_id: childId,
      proposal_id: typeof propId === 'string' && PROPOSAL_ID.test(propId) ? propId : null,
      reason,
      recorded_at: record.event.recorded_at,
    }));
  }

  return [...latestByChild.values()]
    .filter((entry): entry is DelegationBlockedChildSummary => entry !== null)
    .sort((a, b) => a.workspace_id.localeCompare(b.workspace_id) || a.task_id.localeCompare(b.task_id));
}

/**
 * Replay auditável dos eventos `agent.delegation_dispatched` (ADR-0048 §6):
 * rejeita qualquer evento forjado (ator inválido, proposta não aplicada, tarefa sem delegação
 * válida, teto divergente do `agent.delegated` ou despacho duplicado para a mesma filha).
 */
export class DelegationDispatchLedger {
  readonly #stateDirectory: string;
  readonly #byChild = new Map<string, DelegationDispatchRecord>();
  readonly #byDispatchId = new Map<string, DelegationDispatchRecord>();
  readonly #rejections: { readonly sequence: number; readonly reason: string }[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string) {
    this.#stateDirectory = stateDirectory;
  }

  public static async open(stateDirectory: string): Promise<DelegationDispatchLedger> {
    const ledger = new DelegationDispatchLedger(stateDirectory);
    await ledger.sync();
    return ledger;
  }

  public get rejections(): readonly { readonly sequence: number; readonly reason: string }[] {
    return Object.freeze([...this.#rejections]);
  }

  public getByChild(childTaskId: string): DelegationDispatchRecord | null {
    return this.#byChild.get(childTaskId) ?? null;
  }

  public getByDispatchId(dispatchId: string): DelegationDispatchRecord | null {
    return this.#byDispatchId.get(dispatchId) ?? null;
  }

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu do livro de despachos de delegação já sincronizado.');
    }
    const book = await DelegationBook.open(this.#stateDirectory);
    const proposals = await DelegationProposals.open(this.#stateDirectory);
    const roster = await DurableAgentRoster.open(this.#stateDirectory);

    // AUTO-37 (i): sequências da delegação e da resolução aplicada, para o replay conferir
    // o estado no instante do despacho, não só o estado final.
    const delegatedSeqByChild = new Map<string, number>();
    const resolvedSeqByProposal = new Map<string, number>();
    for (const record of records) {
      if (record.event.event_type === 'agent.delegated') {
        const child = record.event.payload.child_task_id;
        if (typeof child === 'string' && !delegatedSeqByChild.has(child)) delegatedSeqByChild.set(child, record.sequence);
      } else if (record.event.event_type === 'agent.delegation_resolved' && record.event.payload.outcome === 'delegated') {
        const proposal = record.event.payload.proposal;
        if (typeof proposal === 'string' && !resolvedSeqByProposal.has(proposal)) resolvedSeqByProposal.set(proposal, record.sequence);
      }
    }
    for (const record of records.slice(this.#lastSequence)) {
      if (record.event.event_type === DELEGATION_DISPATCHED_EVENT) {
        const reason = this.applyDispatched(record, book, proposals, roster, { delegatedSeqByChild, resolvedSeqByProposal });
        if (reason !== null) {
          this.#rejections.push(Object.freeze({ sequence: record.sequence, reason }));
        }
      } else if (record.event.event_type === DELEGATION_DISPATCH_RELEASED_EVENT) {
        const reason = this.applyReleased(record, roster);
        if (reason !== null) {
          this.#rejections.push(Object.freeze({ sequence: record.sequence, reason }));
        }
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  private applyDispatched(
    record: LedgerRecord,
    book: DelegationBook,
    proposals: DelegationProposals,
    roster: DurableAgentRoster,
    order: {
      readonly delegatedSeqByChild: ReadonlyMap<string, number>;
      readonly resolvedSeqByProposal: ReadonlyMap<string, number>;
    },
  ): string | null {
    const p = record.event.payload;
    try {
      const actor = record.event.actor;
      if (actor.type !== 'system' && actor.type !== 'owner') return 'actor_not_allowed';

      const dispatchId = str(p, 'dispatch_id');
      const proposalId = str(p, 'proposal_id');
      const childTaskId = str(p, 'child_task_id');
      const parentTaskId = str(p, 'parent_task_id');
      const fromAgent = str(p, 'from_agent');
      const toAgent = str(p, 'to_agent');
      const riskLevel = str(p, 'risk_level');
      const maxCost = num(p, 'max_estimated_cost');
      const currency = str(p, 'currency');
      const stage = str(p, 'stage');
      const batchIndex = num(p, 'batch_index');
      const batchLimit = num(p, 'batch_limit');

      if (!DISPATCH_ID.test(dispatchId) || !PROPOSAL_ID.test(proposalId)) return 'malformed';
      if (stage !== 'operator' && stage !== 'tick') return 'malformed';
      if (stage === 'tick' && actor.type !== 'system') return 'actor_not_allowed';
      if (stage === 'operator' && actor.type !== 'owner') return 'actor_not_allowed';
      // AUTO-37 (i): lote coerente — índice dentro do limite; na Etapa 2 o limite nunca passa do teto.
      if (!Number.isSafeInteger(batchIndex) || batchIndex < 1 || !Number.isSafeInteger(batchLimit) || batchLimit < 1
        || batchIndex > batchLimit || (stage === 'tick' && batchLimit > MAX_AUTO_DISPATCH_LIMIT)) {
        return 'malformed';
      }
      if (delegationDispatchId(proposalId, childTaskId) !== dispatchId) return 'dispatch_id_mismatch';
      const previous = this.#byChild.get(childTaskId) ?? this.#byDispatchId.get(dispatchId);
      if (previous && previous.released === null) return 'duplicate_dispatch';
      const attempt = p.attempt === undefined ? 1 : num(p, 'attempt');
      if (attempt !== (previous?.attempt ?? 0) + 1) return 'attempt_mismatch';

      // Exige delegação válida no replay do DelegationBook
      const delegation = book.children(parentTaskId).find((item) => item.child_task_id === childTaskId);
      if (!delegation) return 'no_valid_delegation';
      if (delegation.from_agent !== fromAgent || delegation.to_agent !== toAgent) return 'agent_mismatch';

      // Exige proposta resolvida como aplicada (`delegated`) ligada à mesma filha
      const proposal = proposals.get(proposalId);
      if (!proposal || proposal.status !== 'delegated' || proposal.child_task_id !== childTaskId
        || proposal.parent_task_id !== parentTaskId) {
        return 'proposal_not_applied';
      }
      if (record.event.workspace_id !== proposal.workspace_id) return 'workspace_mismatch';

      // Recheca tetos contra o agent.delegated (§6)
      if (
        riskLevel !== delegation.risk_level
        || Math.abs(maxCost - delegation.max_estimated_cost) > 1e-9
        || currency !== delegation.currency
      ) {
        return 'ceiling_mismatch';
      }

      // AUTO-37 (i): delegação e proposta aplicada já valiam na sequência do despacho;
      // estado final válido não retroativa um despacho forjado antes da resolução.
      const delegatedSeq = order.delegatedSeqByChild.get(childTaskId);
      if (delegatedSeq === undefined || delegatedSeq >= record.sequence) return 'delegation_not_yet_valid';
      const resolvedSeq = order.resolvedSeqByProposal.get(proposalId);
      if (resolvedSeq === undefined || resolvedSeq >= record.sequence) return 'proposal_not_yet_applied';

      if (actor.type === 'owner') {
        const assignee = roster.get(toAgent)?.profile;
        if (!assignee || assignee.sponsor_id !== actor.id) return 'not_sponsor';
      }

      const accepted: DelegationDispatchRecord = Object.freeze({
        dispatch_id: dispatchId,
        proposal_id: proposalId,
        child_task_id: childTaskId,
        parent_task_id: parentTaskId,
        workspace_id: proposal.workspace_id,
        from_agent: fromAgent,
        to_agent: toAgent,
        risk_level: riskLevel,
        max_estimated_cost: maxCost,
        currency,
        stage,
        actor_type: actor.type,
        actor_id: actor.id,
        batch_index: batchIndex,
        batch_limit: batchLimit,
        attempt,
        claimed_at: record.event.recorded_at,
        released: null,
      });
      this.#byChild.set(childTaskId, accepted);
      this.#byDispatchId.set(dispatchId, accepted);
      return null;
    } catch {
      return 'malformed';
    }
  }

  /** Só libera a reivindicação vigente, e só pelo sistema ou pelo patrocinador do destinatário. */
  private applyReleased(record: LedgerRecord, roster: DurableAgentRoster): string | null {
    const p = record.event.payload;
    try {
      const actor = record.event.actor;
      if (actor.type !== 'system' && actor.type !== 'owner') return 'actor_not_allowed';
      const reason = str(p, 'reason');
      if (reason !== 'prepare_failed' && reason !== 'orphan_claim') return 'malformed';
      const claim = this.#byChild.get(str(p, 'child_task_id'));
      if (!claim || claim.released !== null || claim.dispatch_id !== str(p, 'dispatch_id')
        || claim.attempt !== num(p, 'attempt')) {
        return 'no_active_claim';
      }
      if (record.event.workspace_id !== claim.workspace_id) return 'workspace_mismatch';
      if (actor.type === 'owner' && roster.get(claim.to_agent)?.profile.sponsor_id !== actor.id) return 'not_sponsor';
      const released: DelegationDispatchRecord = Object.freeze({ ...claim, released: reason });
      this.#byChild.set(claim.child_task_id, released);
      this.#byDispatchId.set(claim.dispatch_id, released);
      return null;
    } catch {
      return 'malformed';
    }
  }
}

async function verifyProposalTextIntegrity(
  stateDirectory: string,
  proposalIdValue: string,
  expectedDigest: string,
): Promise<boolean> {
  const path = join(stateDirectory, 'delegation-proposals', proposalIdValue + '.json');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0 || info.size > MAX_PROPOSAL_FILE_BYTES) {
      return false;
    }
    handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size > MAX_PROPOSAL_FILE_BYTES) {
      return false;
    }
    const raw = await handle.readFile('utf8');
    const parsed = JSON.parse(raw) as { readonly proposal_id?: string };
    if (parsed.proposal_id !== proposalIdValue) return false;
    const digest = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
    return digest === expectedDigest;
  } catch {
    return false;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

function extractProposalDigests(records: readonly LedgerRecord[]): Map<string, string> {
  const digests = new Map<string, string>();
  for (const record of records) {
    if (record.event.event_type !== 'agent.delegation_proposed') continue;
    const proposal = record.event.payload.proposal;
    const digest = record.event.payload.digest;
    if (typeof proposal === 'string' && typeof digest === 'string' && !digests.has(proposal)) {
      digests.set(proposal, digest);
    }
  }
  return digests;
}

export class DelegationAutoDispatcher {
  readonly #stateDirectory: string;
  readonly #config: DelegationAutoDispatchConfig;
  readonly #env: NodeJS.ProcessEnv;
  readonly #executor: DelegationDispatchExecutor;
  readonly #quotaGate: DurableOwnerQuotaGate | undefined;
  readonly #quotaProfileId: string | undefined;
  readonly #stopRequested: () => boolean;
  readonly #now: () => Date;

  private constructor(stateDirectory: string, options: DelegationAutoDispatcherOptions) {
    this.#stateDirectory = stateDirectory;
    this.#config = options.config ?? { global_kill_switch: false, workspaces: {} };
    this.#env = options.env ?? process.env;
    this.#executor = options.executor;
    this.#quotaGate = options.quotaGate;
    this.#quotaProfileId = options.quotaProfileId;
    this.#stopRequested = options.stopRequested ?? (() => false);
    this.#now = options.now ?? (() => new Date());
  }

  public static async open(
    stateDirectory: string,
    options: DelegationAutoDispatcherOptions,
  ): Promise<DelegationAutoDispatcher> {
    return new DelegationAutoDispatcher(stateDirectory, options);
  }

  /**
   * Etapa 1 (ADR-0048 §1): despacho explícito sob demanda pelo dono patrocinador.
   * Respeita kill switch global, recheca toda a elegibilidade/tetos/quota/idempotência e usa o
   * executor de runtime fornecido (mesmo caminho `runtime run`).
   */
  public async dispatchByOperator(input: {
    readonly owner_id: string;
    readonly task_id?: string;
    readonly workspace_id?: string;
  }): Promise<DelegationDispatchBatchResult> {
    if (typeof input.owner_id !== 'string' || !ID.test(input.owner_id)) {
      throw new Error('Identidade do dono inválida para despacho de delegação.');
    }
    if (isGlobalKillSwitchActive(this.#config, this.#env)) {
      return Object.freeze({ stage: 'operator', kill_switch_active: true, dispatched: [], replayed: [], refused: [] });
    }
    return await this.runBatch({
      stage: 'operator',
      actorType: 'owner',
      actorId: input.owner_id,
      ...(input.task_id !== undefined ? { targetTaskId: input.task_id } : {}),
      ...(input.workspace_id !== undefined ? { workspaceFilter: input.workspace_id } : {}),
    });
  }

  /**
   * Etapa 2 (ADR-0048 §1, §4, §7): fase do tick do supervisor.
   * Só opera em workspaces explicitamente habilitados em `config.workspaces` (desligado por padrão),
   * limitada a `max_dispatches_per_tick` e `max_concurrent_children` por workspace.
   */
  public async dispatchTick(): Promise<DelegationDispatchBatchResult> {
    if (isGlobalKillSwitchActive(this.#config, this.#env)) {
      return Object.freeze({ stage: 'tick', kill_switch_active: true, dispatched: [], replayed: [], refused: [] });
    }
    return await this.runBatch({
      stage: 'tick',
      actorType: 'system',
      actorId: 'gubern-delegation-supervisor',
    });
  }

  private async runBatch(params: {
    readonly stage: 'operator' | 'tick';
    readonly actorType: 'owner' | 'system';
    readonly actorId: string;
    readonly targetTaskId?: string;
    readonly workspaceFilter?: string;
  }): Promise<DelegationDispatchBatchResult> {
    const [plans, records, sessions, book, proposals, roster, dispatchLedger] = await Promise.all([
      listTaskPlans(this.#stateDirectory),
      readEventLedger(this.#stateDirectory),
      listRuntimeSessionRecords(this.#stateDirectory),
      DelegationBook.open(this.#stateDirectory),
      DelegationProposals.open(this.#stateDirectory),
      DurableAgentRoster.open(this.#stateDirectory),
      DelegationDispatchLedger.open(this.#stateDirectory),
    ]);

    const proposalDigests = extractProposalDigests(records);
    const planById = new Map<string, TaskPlan>(plans.map((p) => [p.task_id, p]));

    // Mapeia propostas resolvidas como `delegated` por child_task_id
    const proposalByChild = new Map<string, Proposal>();
    for (const record of records) {
      if (record.event.event_type !== 'agent.delegation_proposed') continue;
      const pid = record.event.payload.proposal;
      if (typeof pid !== 'string') continue;
      const prop = proposals.get(pid);
      if (prop && prop.status === 'delegated' && prop.child_task_id) {
        proposalByChild.set(prop.child_task_id, prop);
      }
    }

    // Mapeia delegação válida por child_task_id
    const delegationByChild = new Map<string, Delegation>();
    for (const plan of plans) {
      for (const d of book.children(plan.task_id)) {
        delegationByChild.set(d.child_task_id, d);
      }
    }
    // Também captura filhas cuja mãe já pode ter sido removida ou não listada
    for (const prop of proposalByChild.values()) {
      for (const d of book.children(prop.parent_task_id)) {
        delegationByChild.set(d.child_task_id, d);
      }
    }

    // Seleciona tarefas candidatas em ordem determinística
    let candidates: TaskPlan[];
    if (params.targetTaskId !== undefined) {
      let specific: TaskPlan;
      try { specific = await getTaskPlan(this.#stateDirectory, params.targetTaskId); }
      catch {
        return Object.freeze({
          stage: params.stage,
          kill_switch_active: false,
          dispatched: [],
          replayed: [],
          refused: [{
            child_task_id: params.targetTaskId,
            proposal_id: null,
            workspace_id: params.workspaceFilter ?? '',
            reason: 'task_not_found',
          }],
        });
      }
      candidates = [specific];
    } else {
      candidates = plans
        .filter((p) => p.status === 'queued' && typeof p.requested_by === 'string' && p.requested_by.startsWith('agent:'))
        .filter((p) => params.workspaceFilter === undefined || p.workspace_id === params.workspaceFilter)
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.task_id.localeCompare(b.task_id));
    }

    // AUTO-37 (ii): a Etapa 1 não tem teto de lote; o evento grava o tamanho do lote tentado
    // por workspace nesta invocação, para a auditoria descrever o lote real.
    const candidatesPerWorkspace = new Map<string, number>();
    for (const candidate of candidates) {
      candidatesPerWorkspace.set(candidate.workspace_id, (candidatesPerWorkspace.get(candidate.workspace_id) ?? 0) + 1);
    }

    // AUTO-37 (iii): recusas já auditadas e ainda vigentes (evento de despacho mais recente
    // da filha é a mesma recusa) não são regravadas a cada tick/invocação.
    const recordedRefusals = new Set<string>();
    {
      const latestByChild = new Map<string, string | null>();
      for (const record of records) {
        const type = record.event.event_type;
        if (type !== DELEGATION_DISPATCH_REFUSED_EVENT && type !== DELEGATION_DISPATCHED_EVENT
          && type !== DELEGATION_DISPATCH_RELEASED_EVENT) continue;
        const child = record.event.payload.child_task_id;
        if (typeof child !== 'string') continue;
        const reason = record.event.payload.reason;
        latestByChild.set(child, type === DELEGATION_DISPATCH_REFUSED_EVENT && typeof reason === 'string'
          ? child + '\0' + reason
          : null);
      }
      for (const entry of latestByChild.values()) if (entry !== null) recordedRefusals.add(entry);
    }

    // Conta filhas de delegação em execução simultânea por workspace (§4)
    const activeByWorkspace = new Map<string, number>();
    const activeSessionTasks = new Set<string>(
      sessions.filter((s) => ACTIVE_RUNTIME_STATUSES.has(s.status)).map((s) => s.task_id),
    );
    for (const plan of plans) {
      if (!delegationByChild.has(plan.task_id)) continue;
      if (plan.status === 'running' || activeSessionTasks.has(plan.task_id)) {
        activeByWorkspace.set(plan.workspace_id, (activeByWorkspace.get(plan.workspace_id) ?? 0) + 1);
      }
    }

    const dispatchedPerWorkspace = new Map<string, number>();
    const dispatched: Array<{
      readonly dispatch_id: string;
      readonly proposal_id: string;
      readonly child_task_id: string;
      readonly workspace_id: string;
      readonly to_agent: string;
      readonly session_id: string | null;
      readonly runtime_status: string;
    }> = [];
    const replayed: Array<{
      readonly dispatch_id: string;
      readonly proposal_id: string;
      readonly child_task_id: string;
      readonly workspace_id: string;
    }> = [];
    const refused: DelegationDispatchRefusal[] = [];

    for (const plan of candidates) {
      if (this.#stopRequested()) break;
      if (params.workspaceFilter !== undefined && plan.workspace_id !== params.workspaceFilter) continue;

      let batchLimit = candidatesPerWorkspace.get(plan.workspace_id) ?? 1;
      let maxConcurrent = MAX_AUTO_DISPATCH_LIMIT;
      if (params.stage === 'tick') {
        const wsPolicy = resolveWorkspaceAutoDispatchPolicy(this.#config, plan.workspace_id, this.#env);
        if (!wsPolicy.allowed) continue;
        batchLimit = wsPolicy.max_dispatches_per_tick;
        maxConcurrent = wsPolicy.max_concurrent_children;
        if ((dispatchedPerWorkspace.get(plan.workspace_id) ?? 0) >= batchLimit) {
          continue;
        }
      }

      const evaluation = await this.evaluateCandidate({
        plan,
        planById,
        delegationByChild,
        proposalByChild,
        proposalDigests,
        book,
        roster,
        dispatchLedger,
        sessions,
        actorType: params.actorType,
        actorId: params.actorId,
        stage: params.stage,
        activeInWorkspace: activeByWorkspace.get(plan.workspace_id) ?? 0,
        maxConcurrent,
      });

      if (evaluation.kind === 'replay') {
        replayed.push({
          dispatch_id: evaluation.dispatch_id,
          proposal_id: evaluation.proposal_id,
          child_task_id: plan.task_id,
          workspace_id: plan.workspace_id,
        });
        continue;
      }

      if (evaluation.kind === 'refused') {
        refused.push(evaluation.refusal);
        // Tentativas esgotadas já estão no evento de liberação: não regrava a cada tick.
        if (evaluation.refusal.reason !== 'dispatch_attempts_exhausted') {
          await this.recordRefusalAudit(evaluation.refusal, params.actorType, params.actorId, params.stage, recordedRefusals);
        }
        continue;
      }

      // Quota gate do dono (§2) — OwnerQuotaGate exige ID slug `[a-z0-9-]`, então normalizamos `task_<uuid>` -> `task-<uuid>`.
      if (this.#quotaGate && this.#quotaProfileId) {
        const quotaTaskId = plan.task_id.replace(/_/g, '-').toLowerCase();
        const decision = await this.#quotaGate.canStart(
          this.#quotaProfileId,
          quotaTaskId,
          params.stage === 'tick',
        );
        if (!decision.allowed) {
          const quotaRefusal: DelegationDispatchRefusal = Object.freeze({
            child_task_id: plan.task_id,
            proposal_id: evaluation.candidate.proposal.proposal_id,
            workspace_id: plan.workspace_id,
            reason: 'owner_quota_denied',
          });
          refused.push(quotaRefusal);
          await this.recordRefusalAudit(quotaRefusal, params.actorType, params.actorId, params.stage, recordedRefusals);
          continue;
        }
      }

      const candidate = evaluation.candidate;
      const { attempt } = evaluation;
      if (evaluation.orphan) {
        await this.releaseClaim(candidate, attempt - 1, 'orphan_claim', params);
      }
      const batchIndex = (dispatchedPerWorkspace.get(plan.workspace_id) ?? 0) + 1;

      // Reivindica o despacho de forma idempotente no Event Ledger ANTES de iniciar o runtime (§5–§6)
      const claimPayload: Record<string, LedgerPayloadValue> = {
        dispatch_id: candidate.dispatch_id,
        proposal_id: candidate.proposal.proposal_id,
        child_task_id: candidate.child_task_id,
        parent_task_id: candidate.delegation.parent_task_id,
        from_agent: candidate.delegation.from_agent,
        to_agent: candidate.delegation.to_agent,
        risk_level: candidate.delegation.risk_level,
        max_estimated_cost: candidate.delegation.max_estimated_cost,
        currency: candidate.delegation.currency,
        stage: params.stage,
        batch_index: batchIndex,
        batch_limit: batchLimit,
        ...(attempt > 1 ? { attempt } : {}),
      };
      let claimed: { readonly duplicate: boolean };
      try {
        claimed = await appendLedgerEvent(this.#stateDirectory, {
          event_type: DELEGATION_DISPATCHED_EVENT,
          workspace_id: plan.workspace_id,
          actor_type: params.actorType,
          actor_id: params.actorId,
          idempotency_key: 'delegation-dispatched:' + candidate.dispatch_id + (attempt > 1 ? ':' + attempt : ''),
          occurred_at: this.#now().toISOString(),
          payload: claimPayload,
        });
      } catch (error) {
        if (error instanceof Error && /Idempotency key já utilizada/.test(error.message)) {
          replayed.push({
            dispatch_id: candidate.dispatch_id,
            proposal_id: candidate.proposal.proposal_id,
            child_task_id: candidate.child_task_id,
            workspace_id: plan.workspace_id,
          });
          continue;
        }
        throw error;
      }

      if (claimed.duplicate) {
        replayed.push({
          dispatch_id: candidate.dispatch_id,
          proposal_id: candidate.proposal.proposal_id,
          child_task_id: candidate.child_task_id,
          workspace_id: plan.workspace_id,
        });
        continue;
      }

      // Invoca o caminho `runtime run` existente (em testes, worker FAKE; nunca provider fora do caminho vigente)
      let execution: DelegationDispatchExecutionResult;
      try {
        execution = await this.#executor(candidate);
      } catch (error) {
        // A sessão é gravada antes de qualquer chamada ao host (docs/37 §4.2): sem sessão, nada executou.
        const started = (await listRuntimeSessionRecords(this.#stateDirectory).catch(() => null))
          ?.some((session) => session.task_id === candidate.child_task_id) ?? true;
        if (started) throw error;
        await this.releaseClaim(candidate, attempt, 'prepare_failed', params);
        if (params.stage === 'operator') throw error;
        // No tick, uma filha com preparo quebrado não pode impedir o despacho das outras.
        refused.push(Object.freeze({
          child_task_id: candidate.child_task_id,
          proposal_id: candidate.proposal.proposal_id,
          workspace_id: plan.workspace_id,
          reason: 'prepare_failed',
        }));
        continue;
      }
      dispatchedPerWorkspace.set(plan.workspace_id, batchIndex);
      // O executor drena a filha até o fim: só ocupa vaga se a sessão continuar ativa (§4, simultaneidade).
      if (ACTIVE_RUNTIME_STATUSES.has(execution.status)) {
        activeByWorkspace.set(plan.workspace_id, (activeByWorkspace.get(plan.workspace_id) ?? 0) + 1);
      }
      dispatched.push({
        dispatch_id: candidate.dispatch_id,
        proposal_id: candidate.proposal.proposal_id,
        child_task_id: candidate.child_task_id,
        workspace_id: plan.workspace_id,
        to_agent: candidate.delegation.to_agent,
        session_id: execution.session_id,
        runtime_status: execution.status,
      });
    }

    return Object.freeze({
      stage: params.stage,
      kill_switch_active: false,
      dispatched,
      replayed,
      refused,
    });
  }

  private async evaluateCandidate(input: {
    readonly plan: TaskPlan;
    readonly planById: ReadonlyMap<string, TaskPlan>;
    readonly delegationByChild: ReadonlyMap<string, Delegation>;
    readonly proposalByChild: ReadonlyMap<string, Proposal>;
    readonly proposalDigests: ReadonlyMap<string, string>;
    readonly book: DelegationBook;
    readonly roster: DurableAgentRoster;
    readonly dispatchLedger: DelegationDispatchLedger;
    readonly sessions: readonly RuntimeSessionRecord[];
    readonly actorType: 'owner' | 'system';
    readonly actorId: string;
    readonly stage: 'operator' | 'tick';
    readonly activeInWorkspace: number;
    readonly maxConcurrent: number;
  }): Promise<
    | {
      readonly kind: 'eligible';
      readonly candidate: EligibleDelegationChild;
      readonly attempt: number;
      readonly orphan: boolean;
    }
    | { readonly kind: 'replay'; readonly dispatch_id: string; readonly proposal_id: string }
    | { readonly kind: 'refused'; readonly refusal: DelegationDispatchRefusal }
  > {
    const { plan } = input;
    const refuse = (reason: string, proposalIdValue: string | null = null): { readonly kind: 'refused'; readonly refusal: DelegationDispatchRefusal } => ({
      kind: 'refused',
      refusal: Object.freeze({
        child_task_id: plan.task_id,
        proposal_id: proposalIdValue,
        workspace_id: plan.workspace_id,
        reason,
      }),
    });

    // 1. Somente tarefas em `queued` (nunca draft/ready/waiting_approval/running/terminal — §2, §3)
    if (plan.status !== 'queued') {
      return refuse('status_not_queued');
    }

    // 2. Exige origem de delegação válida no replay do DelegationBook (§2)
    const delegation = input.delegationByChild.get(plan.task_id);
    if (!delegation || plan.requested_by !== 'agent:' + delegation.from_agent) {
      return refuse('not_delegated_child');
    }

    // 3. Exige proposta aplicada (`delegated`) com texto íntegro (§2)
    const proposal = input.proposalByChild.get(plan.task_id);
    if (!proposal || proposal.status !== 'delegated' || proposal.child_task_id !== plan.task_id) {
      return refuse('proposal_not_applied');
    }
    const expectedDigest = input.proposalDigests.get(proposal.proposal_id);
    if (!expectedDigest) {
      return refuse('proposal_not_applied', proposal.proposal_id);
    }
    const textValid = await verifyProposalTextIntegrity(this.#stateDirectory, proposal.proposal_id, expectedDigest);
    if (!textValid) {
      return refuse('proposal_text_tampered', proposal.proposal_id);
    }

    // 4. Idempotência e recuperação (§5): já reivindicado no ledger => replay (nunca duplica)
    const dispatchId = delegationDispatchId(proposal.proposal_id, plan.task_id);
    const existingClaim = input.dispatchLedger.getByChild(plan.task_id);
    const taskSessions = input.sessions.filter((s) => s.task_id === plan.task_id);
    // Reivindicação que nunca virou sessão volta a ser despachável: liberada após falha de preparo,
    // ou órfã de um crash. Qualquer sessão, mesmo falha, mantém o replay.
    const orphan = existingClaim !== null && existingClaim.released === null
      && this.#now().getTime() - Date.parse(existingClaim.claimed_at) > ORPHAN_CLAIM_AFTER_MS;
    if (existingClaim && (taskSessions.length > 0 || (existingClaim.released === null && !orphan))) {
      return { kind: 'replay', dispatch_id: existingClaim.dispatch_id, proposal_id: existingClaim.proposal_id };
    }
    const attempt = (existingClaim?.attempt ?? 0) + 1;
    if (taskSessions.some((s) => ACTIVE_RUNTIME_STATUSES.has(s.status) || s.status === 'succeeded')) {
      return { kind: 'replay', dispatch_id: dispatchId, proposal_id: proposal.proposal_id };
    }

    if (input.stage === 'tick' && attempt > MAX_TICK_DISPATCH_ATTEMPTS) {
      return refuse('dispatch_attempts_exhausted', proposal.proposal_id);
    }

    // 5. Destinatário segue ativo no mesmo workspace; delegante conferível no replay (aposentadoria posterior permitida — §2)
    const assignee = input.roster.active(delegation.to_agent);
    if (!assignee) {
      return refuse('assignee_not_active', proposal.proposal_id);
    }
    if (assignee.workspace_id !== plan.workspace_id) {
      return refuse('workspace_mismatch', proposal.proposal_id);
    }
    const delegatorEntry = input.roster.get(delegation.from_agent);
    if (!delegatorEntry) {
      return refuse('delegator_not_found', proposal.proposal_id);
    }
    if (delegatorEntry.profile.domain !== assignee.domain || delegatorEntry.profile.sponsor_id !== assignee.sponsor_id) {
      return refuse('authority_domain_mismatch', proposal.proposal_id);
    }
    if (input.actorType === 'owner' && input.actorId !== assignee.sponsor_id) {
      return refuse('not_sponsor', proposal.proposal_id);
    }

    // 6. Rechecagem de tetos e fan-out no instante do despacho (§2, §4)
    let planRisk: number;
    let assigneeMaxRisk: number;
    try {
      planRisk = riskRank(plan.risk_level);
      assigneeMaxRisk = riskRank(assignee.max_risk_level);
    } catch {
      return refuse('ceiling_risk_invalid', proposal.proposal_id);
    }
    if (plan.risk_level !== delegation.risk_level || planRisk > assigneeMaxRisk) {
      return refuse('ceiling_risk_exceeded', proposal.proposal_id);
    }
    if (plan.budget.currency !== delegation.currency || plan.budget.currency !== assignee.currency) {
      return refuse('ceiling_currency_mismatch', proposal.proposal_id);
    }
    if (
      Math.abs(plan.budget.max_estimated_cost - delegation.max_estimated_cost) > 1e-9
      || plan.budget.max_estimated_cost > assignee.max_task_cost + 1e-9
    ) {
      return refuse('ceiling_cost_exceeded', proposal.proposal_id);
    }
    const siblings = input.book.children(delegation.parent_task_id);
    if (siblings.length > MAX_CHILDREN_PER_TASK) {
      return refuse('ceiling_fanout_exceeded', proposal.proposal_id);
    }
    const siblingsCost = siblings.reduce((sum, item) => sum + item.max_estimated_cost, 0);
    if (siblingsCost > delegation.parent_max_cost + 1e-9) {
      return refuse('ceiling_parent_budget_exceeded', proposal.proposal_id);
    }
    const parentPlan = input.planById.get(delegation.parent_task_id);
    if (!parentPlan) {
      // C9-01: sem o plano da mãe não há como rechecar risco/tempo dela (§2) — recusa fechada,
      // nunca um despacho que pula a rechecagem por ausência do estado conferido.
      return refuse('ceiling_parent_not_found', proposal.proposal_id);
    }
    let parentRisk: number;
    try {
      parentRisk = riskRank(parentPlan.risk_level);
    } catch {
      return refuse('ceiling_risk_invalid', proposal.proposal_id);
    }
    if (planRisk > parentRisk) {
      return refuse('ceiling_risk_exceeded', proposal.proposal_id);
    }
    if (plan.budget.max_runtime_seconds > parentPlan.budget.max_runtime_seconds) {
      return refuse('ceiling_runtime_exceeded', proposal.proposal_id);
    }

    // 7. Concorrência simultânea por workspace na Etapa 2 (§4)
    if (input.stage === 'tick' && input.activeInWorkspace >= input.maxConcurrent) {
      return refuse('concurrency_limit_reached', proposal.proposal_id);
    }

    return {
      kind: 'eligible',
      attempt,
      orphan,
      candidate: Object.freeze({
        dispatch_id: dispatchId,
        proposal,
        delegation,
        plan,
        child_task_id: plan.task_id,
        assignee,
      }),
    };
  }

  private async releaseClaim(
    candidate: EligibleDelegationChild,
    attempt: number,
    reason: DispatchReleaseReason,
    by: { readonly actorType: 'owner' | 'system'; readonly actorId: string; readonly stage: 'operator' | 'tick' },
  ): Promise<void> {
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: DELEGATION_DISPATCH_RELEASED_EVENT,
      workspace_id: candidate.plan.workspace_id,
      actor_type: by.actorType,
      actor_id: by.actorId,
      idempotency_key: 'delegation-dispatch-released:' + candidate.dispatch_id + ':' + attempt,
      occurred_at: this.#now().toISOString(),
      payload: {
        dispatch_id: candidate.dispatch_id,
        proposal_id: candidate.proposal.proposal_id,
        child_task_id: candidate.child_task_id,
        attempt,
        reason,
        stage: by.stage,
      },
    }).catch((error: unknown) => {
      // Outro despachante já liberou a mesma tentativa; a reivindicação seguinte decide quem executa.
      if (!(error instanceof Error && /Idempotency key já utilizada/.test(error.message))) throw error;
    });
  }

  private async recordRefusalAudit(
    refusal: DelegationDispatchRefusal,
    actorType: 'owner' | 'system',
    actorId: string,
    stage: 'operator' | 'tick',
    recordedRefusals?: Set<string>,
  ): Promise<void> {
    if (!refusal.workspace_id || !ID.test(refusal.workspace_id)) return;
    const refusalKey = refusal.child_task_id + '\0' + refusal.reason;
    if (recordedRefusals?.has(refusalKey)) return;
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: DELEGATION_DISPATCH_REFUSED_EVENT,
      workspace_id: refusal.workspace_id,
      actor_type: actorType,
      actor_id: actorId,
      occurred_at: this.#now().toISOString(),
      payload: {
        child_task_id: refusal.child_task_id,
        proposal_id: refusal.proposal_id ?? '',
        reason: refusal.reason,
        stage,
      },
    });
    recordedRefusals?.add(refusalKey);
  }
}
