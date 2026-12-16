import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { appendLedgerEvent, readEventLedger, type LedgerPayloadValue, type LedgerRecord } from './event-ledger.js';
import { DurableAgentRoster } from './agent-roster.js';
import { DelegationBook } from './agent-delegation.js';
import { looksLikeCredential } from './agent-memory.js';

/**
 * GUB-019 — propostas de delegação do agente em execução (ADR-0047, docs/58 §13).
 *
 * O agente não fala com o plano de controle durante a execução: ele grava propostas num arquivo do
 * próprio worktree e o GUBERN as lê quando a execução termina com sucesso. Quem delega é sempre o
 * agente responsável pela tarefa, decidido pelo plano de controle, nunca um campo do arquivo.
 *
 * - Perfil com `external_content: none`: a proposta é aplicada na hora pelo `DelegationBook`, que
 *   confere de novo hierarquia, risco, orçamento e fan-out.
 * - Qualquer outro perfil: a proposta fica pendente até o dono patrocinador aprovar ou recusar; um
 *   agente que leu conteúdo de fora pode ter sido induzido a propor trabalho que o dono não pediu.
 * - Texto (objetivo, critérios, restrições) em arquivo 0600 sob o estado; o ledger guarda ids, risco,
 *   orçamento e digest. Na aprovação o digest é conferido antes de delegar.
 */

export const PROPOSAL_FILE = '.gubern-proposals/delegations.json';
export const DELEGATION_PROPOSED_EVENT = 'agent.delegation_proposed';
export const DELEGATION_RESOLVED_EVENT = 'agent.delegation_resolved';
export const MAX_PROPOSALS_PER_RUN = 10;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_OBJECTIVE_CHARS = 4_000;
const MAX_ITEM_CHARS = 500;
const MAX_ITEMS = 10;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PROPOSAL_ID = /^prop-[0-9a-f]{16}$/;
const RISK = /^L[0-4]$/;

export type ProposalMode = 'auto' | 'approval';
export type ProposalStatus = 'pending' | 'delegated' | 'rejected';

/** O que o agente escreve no arquivo, uma entrada por proposta. */
export interface ProposedDelegation {
  readonly request_id: string;
  readonly to_agent: string;
  readonly objective: string;
  readonly acceptance_criteria: readonly string[];
  readonly constraints: readonly string[];
  readonly risk_level: string;
  readonly max_estimated_cost: number;
  readonly max_runtime_seconds: number;
}

export interface Proposal {
  readonly proposal_id: string;
  readonly parent_task_id: string;
  readonly request_id: string;
  readonly from_agent: string;
  readonly to_agent: string;
  readonly workspace_id: string;
  readonly risk_level: string;
  readonly max_estimated_cost: number;
  readonly max_runtime_seconds: number;
  readonly mode: ProposalMode;
  readonly status: ProposalStatus;
  /** Motivo da recusa (do dono ou do `DelegationBook`); null enquanto pendente ou delegada. */
  readonly reason: string | null;
  readonly child_task_id: string | null;
  /** `system` (aplicação automática) ou `owner:<id>`. */
  readonly decided_by: string | null;
}

export interface IntakeOutcome {
  readonly proposal_id: string;
  readonly request_id: string;
  readonly status: ProposalStatus | 'conflict';
  readonly reason: string | null;
  readonly child_task_id: string | null;
}

interface StoredText extends ProposedDelegation {
  readonly proposal_id: string;
  readonly parent_task_id: string;
  readonly from_agent: string;
}

interface Entry {
  proposal: Proposal;
  readonly digest: string;
}

/** Id determinístico: mesma tarefa mãe e `request_id` ⇒ mesma proposta (retry não duplica). */
export function proposalId(parentTaskId: string, requestId: string): string {
  return 'prop-' + createHash('sha256').update('delegation-proposal\n' + parentTaskId + '\n' + requestId).digest('hex').slice(0, 16);
}

const digestOf = (value: StoredText): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fail(message: string): never {
  throw new Error('Arquivo de propostas inválido: ' + message + '.');
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\u0000')) fail(label + ' (1 a ' + max + ' caracteres)');
  if (looksLikeCredential(value)) fail(label + ' parece conter credencial');
  return value.trim();
}

function list(value: unknown, label: string, min: number): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > MAX_ITEMS) fail(label + ' (' + min + ' a ' + MAX_ITEMS + ' itens)');
  return value.map((item) => text(item, label, MAX_ITEM_CHARS));
}

/** Valida o conteúdo do arquivo de propostas (campos fechados, limites e portão de credencial). */
export function parseProposalFile(raw: unknown): ProposedDelegation[] {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('esperado um objeto');
  const top = raw as Record<string, unknown>;
  if (Object.keys(top).some((k) => k !== 'version' && k !== 'proposals') || top.version !== 1) fail('use {"version": 1, "proposals": [...]}');
  if (!Array.isArray(top.proposals) || top.proposals.length > MAX_PROPOSALS_PER_RUN) fail('no máximo ' + MAX_PROPOSALS_PER_RUN + ' propostas');
  const allowed = new Set(['request_id', 'to_agent', 'objective', 'acceptance_criteria', 'constraints', 'risk_level', 'max_estimated_cost', 'max_runtime_seconds']);
  const seen = new Set<string>();
  return top.proposals.map((item, index): ProposedDelegation => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) fail('proposta ' + index + ' não é objeto');
    const p = item as Record<string, unknown>;
    const extra = Object.keys(p).find((k) => !allowed.has(k));
    if (extra !== undefined) fail('campo desconhecido na proposta ' + index + ': ' + extra);
    if (typeof p.request_id !== 'string' || !ID.test(p.request_id)) fail('request_id da proposta ' + index);
    if (seen.has(p.request_id)) fail('request_id repetido: ' + p.request_id);
    seen.add(p.request_id);
    if (typeof p.to_agent !== 'string' || !ID.test(p.to_agent)) fail('to_agent da proposta ' + index);
    if (typeof p.risk_level !== 'string' || !RISK.test(p.risk_level)) fail('risk_level da proposta ' + index);
    if (typeof p.max_estimated_cost !== 'number' || !Number.isFinite(p.max_estimated_cost) || p.max_estimated_cost < 0) fail('max_estimated_cost da proposta ' + index);
    if (typeof p.max_runtime_seconds !== 'number' || !Number.isSafeInteger(p.max_runtime_seconds) || p.max_runtime_seconds < 1) fail('max_runtime_seconds da proposta ' + index);
    return Object.freeze({
      request_id: p.request_id,
      to_agent: p.to_agent,
      objective: text(p.objective, 'objective', MAX_OBJECTIVE_CHARS),
      acceptance_criteria: list(p.acceptance_criteria, 'acceptance_criteria', 1),
      constraints: p.constraints === undefined ? [] : list(p.constraints, 'constraints', 0),
      risk_level: p.risk_level,
      max_estimated_cost: p.max_estimated_cost,
      max_runtime_seconds: p.max_runtime_seconds,
    });
  });
}

/**
 * Lê o arquivo de propostas do worktree. `null` se não existe; erro se existe e é inválido (symlink,
 * tamanho, permissão do diretório, JSON ou campos).
 */
export async function readProposalFile(worktreePath: string): Promise<ProposedDelegation[] | null> {
  const directory = join(worktreePath, '.gubern-proposals');
  let dirInfo;
  try { dirInfo = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) fail('.gubern-proposals não é diretório comum');
  const path = join(worktreePath, PROPOSAL_FILE);
  let handle;
  try { handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    if (code === 'ELOOP') fail('o arquivo é um link simbólico');
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_FILE_BYTES) fail('arquivo comum de até 64 KiB');
    const raw = await handle.readFile('utf8');
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { fail('JSON inválido'); }
    return parseProposalFile(parsed);
  } finally {
    await handle.close();
  }
}

function str(p: Readonly<Record<string, LedgerPayloadValue>>, key: string): string {
  const v = p[key];
  if (typeof v !== 'string') throw new Error('Campo ausente: ' + key);
  return v;
}

function num(p: Readonly<Record<string, LedgerPayloadValue>>, key: string): number {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Número inválido: ' + key);
  return v;
}

export class DelegationProposals {
  readonly #stateDirectory: string;
  readonly #roster: DurableAgentRoster;
  readonly #entries = new Map<string, Entry>();
  readonly #order: string[] = [];
  readonly #rejections: { readonly sequence: number; readonly reason: string }[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;
  #syncing: Promise<void> | null = null;

  private constructor(stateDirectory: string) {
    this.#stateDirectory = stateDirectory;
    this.#roster = DurableAgentRoster.detached(stateDirectory);
  }

  public static async open(stateDirectory: string): Promise<DelegationProposals> {
    const proposals = new DelegationProposals(stateDirectory);
    await proposals.sync();
    return proposals;
  }

  public get rejections(): readonly { readonly sequence: number; readonly reason: string }[] {
    return Object.freeze([...this.#rejections]);
  }

  public get(proposalId: string): Proposal | null {
    return this.#entries.get(proposalId)?.proposal ?? null;
  }

  /** Propostas de agentes que o dono patrocina, mais recentes primeiro. */
  public list(ownerId: string): readonly Proposal[] {
    return this.#order
      .map((id) => this.#entries.get(id)!.proposal)
      .filter((p) => this.#roster.get(p.from_agent)?.profile.sponsor_id === ownerId)
      .reverse();
  }

  /**
   * Registra as propostas lidas ao fim de uma execução de `fromAgent` (o responsável pela tarefa,
   * decidido pelo chamador). No modo `auto` cada proposta é aplicada na hora.
   */
  public async intake(input: {
    readonly parent_task_id: string;
    readonly workspace_id: string;
    readonly from_agent: string;
    readonly mode: ProposalMode;
    readonly proposals: readonly ProposedDelegation[];
  }): Promise<readonly IntakeOutcome[]> {
    await this.sync();
    const outcomes: IntakeOutcome[] = [];
    for (const proposed of input.proposals) {
      const id = proposalId(input.parent_task_id, proposed.request_id);
      const stored: StoredText = { proposal_id: id, parent_task_id: input.parent_task_id, from_agent: input.from_agent, ...proposed };
      const digest = digestOf(stored);
      const known = this.#entries.get(id);
      if (known && known.digest !== digest) {
        // Mesma `request_id` com outro conteúdo: a primeira versão vale e o texto gravado não muda.
        outcomes.push({ proposal_id: id, request_id: proposed.request_id, status: 'conflict', reason: 'request_conflict', child_task_id: null });
        continue;
      }
      if (!known) {
        await this.writeText(stored);
        await appendLedgerEvent(this.#stateDirectory, {
          event_type: DELEGATION_PROPOSED_EVENT, workspace_id: input.workspace_id, actor_type: 'agent', actor_id: input.from_agent,
          idempotency_key: 'delegation-proposed:' + id,
          payload: {
            proposal: id, parent_task_id: input.parent_task_id, request_id: proposed.request_id, from_agent: input.from_agent,
            to_agent: proposed.to_agent, risk_level: proposed.risk_level, max_estimated_cost: proposed.max_estimated_cost,
            max_runtime_seconds: proposed.max_runtime_seconds, mode: input.mode, digest,
          },
        });
        await this.sync();
      }
      const entry = this.#entries.get(id);
      if (!entry) {
        outcomes.push({ proposal_id: id, request_id: proposed.request_id, status: 'rejected', reason: 'replay_rejected', child_task_id: null });
        continue;
      }
      // Pendente em modo automático (inclusive retomada após queda entre a proposta e a aplicação).
      if (entry.proposal.status === 'pending' && entry.proposal.mode === 'auto') await this.resolve(entry, 'auto', 'system', 'gubern-delegation-intake');
      const final = this.#entries.get(id)!.proposal;
      outcomes.push({ proposal_id: id, request_id: proposed.request_id, status: final.status, reason: final.reason, child_task_id: final.child_task_id });
    }
    return Object.freeze(outcomes);
  }

  /** O dono patrocinador do agente aprova: a delegação passa pelo `DelegationBook` como sempre. */
  public async approve(proposalId: string, ownerId: string): Promise<Proposal> {
    const entry = await this.pendingFor(proposalId, ownerId);
    await this.resolve(entry, 'approved', 'owner', ownerId);
    return this.#entries.get(proposalId)!.proposal;
  }

  public async reject(proposalId: string, ownerId: string): Promise<Proposal> {
    const entry = await this.pendingFor(proposalId, ownerId);
    await this.appendResolution(entry.proposal, 'rejected', 'owner', ownerId, { outcome: 'rejected', reason: 'owner_rejected', child: '' });
    return this.#entries.get(proposalId)!.proposal;
  }

  /** Texto da proposta, conferido pelo digest; só para o dono patrocinador. */
  public async details(proposalId: string, ownerId: string): Promise<{ readonly proposal: Proposal; readonly text: ProposedDelegation | null }> {
    if (!PROPOSAL_ID.test(proposalId)) throw new Error('Proposta inválida.');
    await this.sync();
    const entry = this.#entries.get(proposalId);
    if (!entry) throw new Error('Proposta desconhecida.');
    if (this.#roster.get(entry.proposal.from_agent)?.profile.sponsor_id !== ownerId) throw new Error('Somente o dono patrocinador do agente vê a proposta.');
    const stored = await this.readText(proposalId, entry.digest);
    return { proposal: entry.proposal, text: stored };
  }

  private async pendingFor(proposalId: string, ownerId: string): Promise<Entry> {
    if (!PROPOSAL_ID.test(proposalId) || !ID.test(ownerId)) throw new Error('Proposta ou dono inválido.');
    await this.sync();
    const entry = this.#entries.get(proposalId);
    if (!entry) throw new Error('Proposta desconhecida.');
    if (this.#roster.get(entry.proposal.from_agent)?.profile.sponsor_id !== ownerId) throw new Error('Somente o dono patrocinador do agente decide a proposta.');
    if (entry.proposal.status !== 'pending') throw new Error('A proposta já foi decidida (' + entry.proposal.status + ').');
    return entry;
  }

  private async resolve(entry: Entry, decision: 'auto' | 'approved', actorType: 'system' | 'owner', actorId: string): Promise<void> {
    const p = entry.proposal;
    const stored = await this.readText(p.proposal_id, entry.digest);
    if (!stored) {
      await this.appendResolution(p, decision, actorType, actorId, { outcome: 'rejected', reason: 'text_tampered', child: '' });
      return;
    }
    const result = await (await DelegationBook.open(this.#stateDirectory)).delegate({
      parent_task_id: p.parent_task_id, request_id: p.request_id, from_agent: p.from_agent, to_agent: p.to_agent,
      objective: stored.objective, acceptance_criteria: stored.acceptance_criteria, constraints: stored.constraints,
      context_refs: [], risk_level: p.risk_level, max_estimated_cost: p.max_estimated_cost, max_runtime_seconds: p.max_runtime_seconds,
    });
    await this.appendResolution(p, decision, actorType, actorId, result.status === 'delegated'
      ? { outcome: 'delegated', reason: '', child: result.child_task_id }
      : { outcome: 'rejected', reason: result.reason, child: '' });
  }

  private async appendResolution(
    p: Proposal, decision: 'auto' | 'approved' | 'rejected', actorType: 'system' | 'owner', actorId: string,
    result: { readonly outcome: 'delegated' | 'rejected'; readonly reason: string; readonly child: string },
  ): Promise<void> {
    try {
      await appendLedgerEvent(this.#stateDirectory, {
        event_type: DELEGATION_RESOLVED_EVENT, workspace_id: p.workspace_id, actor_type: actorType, actor_id: actorId,
        idempotency_key: 'delegation-resolved:' + p.proposal_id,
        payload: { proposal: p.proposal_id, decision, outcome: result.outcome, reason: result.reason, child_task_id: result.child },
      });
    } catch (error) {
      // Outra decisão para a mesma proposta foi gravada antes (corrida entre processos): a primeira vale.
      if (!(error instanceof Error && /Idempotency key já utilizada/.test(error.message))) throw error;
    }
    await this.sync();
  }

  private dir(): string {
    return join(this.#stateDirectory, 'delegation-proposals');
  }

  private async writeText(value: StoredText): Promise<void> {
    if (!PROPOSAL_ID.test(value.proposal_id)) throw new Error('Proposta inválida.');
    await mkdir(this.dir(), { recursive: true, mode: 0o700 });
    const target = join(this.dir(), value.proposal_id + '.json');
    const temp = target + '.' + randomUUID() + '.tmp';
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try { await rename(temp, target); } catch (error) { await rm(temp, { force: true }); throw error; }
  }

  private async readText(proposalId: string, digest: string): Promise<StoredText | null> {
    try {
      const path = join(this.dir(), proposalId + '.json');
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0 || info.size > MAX_FILE_BYTES) return null;
      const value = JSON.parse(await readFile(path, 'utf8')) as StoredText;
      if (value.proposal_id !== proposalId || digestOf(value) !== digest) return null;
      return value;
    } catch {
      return null;
    }
  }

  public sync(): Promise<void> {
    this.#syncing ??= this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu das propostas de delegação já sincronizadas.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      this.#roster.ingest(record);
      const type = record.event.event_type;
      if (type === DELEGATION_PROPOSED_EVENT || type === DELEGATION_RESOLVED_EVENT) {
        let reason: string | null;
        try { reason = type === DELEGATION_PROPOSED_EVENT ? this.applyProposed(record) : this.applyResolved(record); }
        catch { reason = 'malformed'; }
        if (reason !== null) this.#rejections.push(Object.freeze({ sequence: record.sequence, reason }));
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  private applyProposed(record: LedgerRecord): string | null {
    const p = record.event.payload;
    const id = str(p, 'proposal');
    const from = str(p, 'from_agent');
    const mode = str(p, 'mode');
    if (!PROPOSAL_ID.test(id) || (mode !== 'auto' && mode !== 'approval')) return 'malformed';
    if (record.event.actor.type !== 'agent' || record.event.actor.id !== from) return 'not_agent';
    if (!this.#roster.active(from)) return 'agent_not_active';
    const parent = str(p, 'parent_task_id');
    const requestId = str(p, 'request_id');
    if (proposalId(parent, requestId) !== id) return 'id_mismatch';
    if (this.#entries.has(id)) return 'duplicate';
    this.#entries.set(id, {
      digest: str(p, 'digest'),
      proposal: Object.freeze({
        proposal_id: id, parent_task_id: parent, request_id: requestId, from_agent: from, to_agent: str(p, 'to_agent'),
        workspace_id: record.event.workspace_id ?? '', risk_level: str(p, 'risk_level'), max_estimated_cost: num(p, 'max_estimated_cost'),
        max_runtime_seconds: num(p, 'max_runtime_seconds'), mode, status: 'pending', reason: null, child_task_id: null, decided_by: null,
      }),
    });
    this.#order.push(id);
    return null;
  }

  private applyResolved(record: LedgerRecord): string | null {
    const p = record.event.payload;
    const entry = this.#entries.get(str(p, 'proposal'));
    if (!entry) return 'unknown_proposal';
    if (entry.proposal.status !== 'pending') return 'already_resolved';
    const decision = str(p, 'decision');
    const outcome = str(p, 'outcome');
    const actor = record.event.actor;
    if (decision === 'auto') {
      if (actor.type !== 'system' || entry.proposal.mode !== 'auto') return 'auto_not_allowed';
    } else if (decision === 'approved' || decision === 'rejected') {
      if (actor.type !== 'owner' || this.#roster.get(entry.proposal.from_agent)?.profile.sponsor_id !== actor.id) return 'not_sponsor';
    } else {
      return 'malformed';
    }
    if (outcome !== 'delegated' && outcome !== 'rejected') return 'malformed';
    if (decision === 'rejected' && outcome !== 'rejected') return 'malformed';
    const child = str(p, 'child_task_id');
    entry.proposal = Object.freeze({
      ...entry.proposal,
      status: outcome,
      reason: outcome === 'rejected' ? (str(p, 'reason') || 'rejected') : null,
      child_task_id: outcome === 'delegated' && child ? child : null,
      decided_by: actor.type === 'system' ? 'system' : 'owner:' + actor.id,
    });
    return null;
  }
}
