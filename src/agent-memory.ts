import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { appendLedgerEvent, readEventLedger, type LedgerRecord } from './event-ledger.js';
import type { AuthorityDomain } from './authorization-gateway.js';
import { DurableAgentRoster } from './agent-roster.js';

/**
 * GUB-018/GUB-019 Fatia 3 — memória de agentes particionada (docs/58 §8).
 *
 * Partição = (domínio, workspace, departamento). Um agente lê a própria partição e a `shared` do
 * workspace e grava só na própria; a `shared` só o dono humano patrocinador grava. Nunca há leitura
 * entre workspaces ou domínios. O conteúdo fica em arquivos 0600 sob `<estado>/agent-memory/`; o
 * ledger registra cada escrita e remoção com o digest (metadados apenas), e a leitura confere o digest:
 * nota adulterada ou ausente é omitida e reportada.
 *
 * Portão de segredo: nota com cara de credencial é recusada inteira. Execução desassistida que lê
 * conteúdo externo não grava memória (uma página não planta instrução persistente).
 */

export const MEMORY_WRITTEN_EVENT = 'memory.written';
export const MEMORY_DELETED_EVENT = 'memory.deleted';
export const SHARED_DEPARTMENT = 'shared';
export const MAX_NOTE_CHARS = 1_500;
export const MAX_TITLE_CHARS = 120;
export const MAX_NOTES_PER_PARTITION = 500;
export const MEMORY_KINDS = ['profile', 'rule', 'preference', 'fact', 'decision', 'reference', 'status'] as const;
export type MemoryKind = typeof MEMORY_KINDS[number];

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NOTE_ID = /^note-[0-9a-f]{32}$/;
const SUSPICIOUS = /(Bearer\s+[A-Za-z0-9._~+/-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|senha|secret)\s*[:=]\s*[^\s,;]{6,}|\b(?:sk|ghp|gho|xox[abp])[-_][A-Za-z0-9]{16,})/i;

export interface MemoryPartition {
  readonly domain: AuthorityDomain;
  readonly workspace_id: string;
  readonly department_id: string;
}

export interface MemoryNote {
  readonly note_id: string;
  readonly partition: MemoryPartition;
  readonly kind: MemoryKind;
  readonly title: string;
  readonly text: string;
  readonly written_by: string;
  readonly written_at: string;
}

export interface MemoryActor {
  readonly type: 'agent' | 'owner';
  readonly id: string;
}

export interface MemoryRunContext {
  readonly mode: 'unattended' | 'supervised';
  readonly reads_external_content: boolean;
}

interface NoteMeta {
  readonly note_id: string;
  readonly partition: MemoryPartition;
  readonly digest: string;
  readonly written_by: string;
}

const partitionKey = (p: MemoryPartition): string => `${p.domain}/${p.workspace_id}/${p.department_id}`;

function noteDigest(note: Omit<MemoryNote, 'note_id'> & { readonly note_id: string }): string {
  return createHash('sha256').update(JSON.stringify([note.note_id, partitionKey(note.partition), note.kind, note.title, note.text, note.written_by, note.written_at])).digest('hex');
}

function assertPartition(p: MemoryPartition): void {
  if (!['tenant', 'product_master', 'gubern_owner'].includes(p.domain) || !ID.test(p.workspace_id) || !ID.test(p.department_id)) {
    throw new Error('Partição de memória inválida.');
  }
}

/** O texto parece conter credencial? Mesmo portão das notas, para outros textos guardados do dono. */
export function looksLikeCredential(text: string): boolean {
  return SUSPICIOUS.test(text);
}

/** Recusa nota inteira se qualquer campo parecer credencial ou violar limites. */
export function assertNoteAllowed(kind: string, title: string, text: string): asserts kind is MemoryKind {
  if (!(MEMORY_KINDS as readonly string[]).includes(kind)) throw new Error('Tipo de nota inválido.');
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE_CHARS || /[\u0000-\u001f]/.test(title)) throw new Error('Título inválido.');
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_NOTE_CHARS || text.includes('\u0000')) throw new Error('Texto da nota inválido.');
  if (SUSPICIOUS.test(title) || SUSPICIOUS.test(text)) throw new Error('Nota recusada: parece conter credencial.');
}

export class AgentMemory {
  readonly #stateDirectory: string;
  readonly #roster: DurableAgentRoster;
  readonly #now: () => Date;
  readonly #notes = new Map<string, NoteMeta>();
  readonly #rejections: { readonly sequence: number; readonly reason: string }[] = [];
  #lastSequence = 0;
  #headHash: string | null = null;

  private constructor(stateDirectory: string, now: () => Date) {
    this.#stateDirectory = stateDirectory;
    // Quadro próprio, conduzido em ordem pelo `sync` desta memória: cada evento de memória é validado
    // contra o quadro como estava naquele ponto do ledger.
    this.#roster = DurableAgentRoster.detached(stateDirectory);
    this.#now = now;
  }

  public static async open(stateDirectory: string, options: { readonly now?: () => Date } = {}): Promise<AgentMemory> {
    const memory = new AgentMemory(stateDirectory, options.now ?? (() => new Date()));
    await memory.sync();
    return memory;
  }

  public get rejections(): readonly { readonly sequence: number; readonly reason: string }[] {
    return Object.freeze([...this.#rejections]);
  }

  /** Partições que o ator pode ler. Agente: a própria e a `shared` do workspace. */
  public async readablePartitions(actor: MemoryActor): Promise<readonly MemoryPartition[]> {
    await this.sync();
    if (actor.type !== 'agent') throw new Error('Leitura de memória por partição exige um agente.');
    const agent = this.#roster.active(actor.id);
    if (!agent) throw new Error('Agente desconhecido ou aposentado.');
    const own = { domain: agent.domain, workspace_id: agent.workspace_id, department_id: agent.department_id };
    return agent.department_id === SHARED_DEPARTMENT ? [own] : [own, { ...own, department_id: SHARED_DEPARTMENT }];
  }

  /**
   * Grava uma nota. Agente: só na própria partição; dono: só na `shared` de um workspace/domínio onde
   * patrocina algum agente ativo. Recusada em execução desassistida que lê conteúdo externo.
   */
  public async write(
    actor: MemoryActor,
    partition: MemoryPartition,
    note: { readonly kind: string; readonly title: string; readonly text: string },
    context: MemoryRunContext,
  ): Promise<string> {
    assertPartition(partition);
    assertNoteAllowed(note.kind, note.title, note.text);
    if (context.mode === 'unattended' && context.reads_external_content) {
      throw new Error('Execução desassistida que lê conteúdo externo não grava memória.');
    }
    await this.sync();
    await this.assertCanWrite(actor, partition);
    const count = [...this.#notes.values()].filter((n) => partitionKey(n.partition) === partitionKey(partition)).length;
    if (count >= MAX_NOTES_PER_PARTITION) throw new Error('Limite de notas da partição atingido.');

    const stored: MemoryNote = {
      note_id: 'note-' + randomUUID().replaceAll('-', ''),
      partition: { ...partition },
      kind: note.kind as MemoryKind,
      title: note.title,
      text: note.text,
      written_by: `${actor.type}:${actor.id}`,
      written_at: this.#now().toISOString(),
    };
    const digest = noteDigest(stored);
    await this.writeNoteFile(stored);
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: MEMORY_WRITTEN_EVENT, workspace_id: partition.workspace_id, actor_type: actor.type, actor_id: actor.id,
      idempotency_key: 'memory-written:' + stored.note_id,
      payload: { note_id: stored.note_id, domain: partition.domain, workspace: partition.workspace_id, department: partition.department_id, kind: stored.kind, digest },
    });
    await this.sync();
    return stored.note_id;
  }

  /** Remove uma nota: mesmas regras de escrita da partição. */
  public async remove(actor: MemoryActor, noteId: string): Promise<void> {
    await this.sync();
    const meta = this.#notes.get(noteId);
    if (!meta) throw new Error('Nota desconhecida.');
    await this.assertCanWrite(actor, meta.partition);
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: MEMORY_DELETED_EVENT, workspace_id: meta.partition.workspace_id, actor_type: actor.type, actor_id: actor.id,
      idempotency_key: 'memory-deleted:' + noteId, payload: { note_id: noteId },
    });
    await this.sync();
    await rm(await this.notePath(meta.partition, noteId, false), { force: true });
  }

  /**
   * Notas que o agente pode ler. Nota cujo arquivo sumiu, foi alterado ou não confere com o ledger é
   * omitida e listada em `tampered`.
   */
  public async read(actor: MemoryActor): Promise<{ readonly notes: readonly MemoryNote[]; readonly tampered: readonly string[] }> {
    const partitions = new Set((await this.readablePartitions(actor)).map(partitionKey));
    await this.sync();
    const notes: MemoryNote[] = [];
    const tampered: string[] = [];
    for (const meta of this.#notes.values()) {
      if (!partitions.has(partitionKey(meta.partition))) continue;
      const note = await this.loadNote(meta);
      if (note) notes.push(note); else tampered.push(meta.note_id);
    }
    notes.sort((a, b) => a.written_at.localeCompare(b.written_at) || a.note_id.localeCompare(b.note_id));
    return Object.freeze({ notes: Object.freeze(notes), tampered: Object.freeze(tampered) });
  }

  private async assertCanWrite(actor: MemoryActor, partition: MemoryPartition): Promise<void> {
    await this.sync();
    const reason = this.writeRejection(actor.type, actor.id, partition);
    if (reason !== null) throw new Error('Escrita de memória recusada: ' + reason + '.');
  }

  private writeRejection(actorType: string, actorId: string, partition: MemoryPartition): string | null {
    if (actorType === 'agent') {
      const agent = this.#roster.active(actorId);
      if (!agent) return 'unknown_agent';
      if (agent.domain !== partition.domain || agent.workspace_id !== partition.workspace_id || agent.department_id !== partition.department_id) {
        return 'outside_own_partition';
      }
      return null;
    }
    if (actorType === 'owner') {
      if (partition.department_id !== SHARED_DEPARTMENT) return 'owner_writes_shared_only';
      // O dono precisa patrocinar algum agente ativo nesse workspace e domínio (ou ter patrocinado o
      // CEO): sem isso, não há vínculo de autoridade com a partição.
      return this.#roster.sponsors(actorId, partition.domain, partition.workspace_id) ? null : 'not_sponsor';
    }
    return 'invalid_actor';
  }

  private async memoryRoot(create: boolean): Promise<string> {
    const stateRoot = await realpath(this.#stateDirectory);
    const root = join(stateRoot, 'agent-memory');
    if (create) await mkdir(root, { recursive: true, mode: 0o700 });
    return root;
  }

  private async notePath(partition: MemoryPartition, noteId: string, create: boolean): Promise<string> {
    if (!NOTE_ID.test(noteId)) throw new Error('Nota inválida.');
    assertPartition(partition);
    const directory = join(await this.memoryRoot(create), partition.domain, partition.workspace_id, partition.department_id);
    if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
    return join(directory, noteId + '.json');
  }

  private async writeNoteFile(note: MemoryNote): Promise<void> {
    const target = await this.notePath(note.partition, note.note_id, true);
    const temp = target + '.' + randomUUID() + '.tmp';
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(note) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temp, target);
      const dir = await open(join(target, '..'), 'r');
      try { await dir.sync(); } finally { await dir.close(); }
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  private async loadNote(meta: NoteMeta): Promise<MemoryNote | null> {
    try {
      const path = await this.notePath(meta.partition, meta.note_id, false);
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0 || info.size > 16 * 1024) return null;
      const note = JSON.parse(await readFile(path, 'utf8')) as MemoryNote;
      if (note.note_id !== meta.note_id || partitionKey(note.partition) !== partitionKey(meta.partition)
        || note.written_by !== meta.written_by || noteDigest(note) !== meta.digest) return null;
      assertNoteAllowed(note.kind, note.title, note.text);
      return Object.freeze(note);
    } catch {
      return null;
    }
  }

  #syncing: Promise<void> | null = null;

  public sync(): Promise<void> {
    if (this.#syncing) return this.#syncing;
    this.#syncing = this.syncOnce().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }

  private async syncOnce(): Promise<void> {
    const records = await readEventLedger(this.#stateDirectory);
    if (records.length < this.#lastSequence
      || (this.#lastSequence > 0 && records[this.#lastSequence - 1]?.record_hash !== this.#headHash)) {
      throw new Error('Event Ledger divergiu da memória de agentes já sincronizada.');
    }
    for (const record of records.slice(this.#lastSequence)) {
      this.#roster.ingest(record);
      if (record.event.event_type === MEMORY_WRITTEN_EVENT || record.event.event_type === MEMORY_DELETED_EVENT) {
        const reason = this.apply(record);
        if (reason !== null) this.#rejections.push(Object.freeze({ sequence: record.sequence, reason }));
      }
      this.#lastSequence = record.sequence;
      this.#headHash = record.record_hash;
    }
  }

  private apply(record: LedgerRecord): string | null {
    const p = record.event.payload;
    const get = (key: string): string => {
      const v = p[key];
      if (typeof v !== 'string') throw new Error(key);
      return v;
    };
    try {
      const { type, id } = record.event.actor;
      if (record.event.event_type === MEMORY_WRITTEN_EVENT) {
        const noteId = get('note_id');
        if (!NOTE_ID.test(noteId) || this.#notes.has(noteId) || !/^[0-9a-f]{64}$/.test(get('digest'))) return 'malformed';
        if (!(MEMORY_KINDS as readonly string[]).includes(get('kind'))) return 'malformed';
        const partition = { domain: get('domain') as AuthorityDomain, workspace_id: get('workspace'), department_id: get('department') };
        assertPartition(partition);
        const reason = this.writeRejection(type, id, partition);
        if (reason !== null) return reason;
        this.#notes.set(noteId, { note_id: noteId, partition, digest: get('digest'), written_by: `${type}:${id}` });
        return null;
      }
      const noteId = get('note_id');
      const meta = this.#notes.get(noteId);
      if (!meta) return 'unknown_note';
      const reason = this.writeRejection(type, id, meta.partition);
      if (reason !== null) return reason;
      this.#notes.delete(noteId);
      return null;
    } catch {
      return 'invalid';
    }
  }
}
