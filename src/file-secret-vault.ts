import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import type { AuthorityDomain } from './authorization-gateway.js';
import { syncDirectory } from './durable-fs.js';
import { appendLedgerEvent } from './event-ledger.js';
import { SecretLease, SecretVaultError, type SecretScope, type SecretVault } from './secret-vault.js';

/**
 * Cofre cifrado em arquivo (ADR-0004, ADR-0046, ADR-0050).
 *
 * - Cada valor é cifrado com AES-256-GCM, IV aleatório de 12 bytes, e o AAD amarra o texto cifrado a
 *   `ref`, workspace e domínio: trocar entradas de lugar no arquivo faz a decifragem falhar.
 * - A chave mestra (32 bytes em hex) fica num arquivo separado, 0600, do próprio usuário, fora do
 *   estado e do projeto, apontado por `GUBERN_VAULT_KEY_FILE`. Sem ela o cofre não abre.
 * - O arquivo do cofre (`<estado>/vault/secrets.json`, 0600) não guarda nenhum valor em claro.
 * - Formato `version: 1` segue inalterado em leituras/escritas normais; a primeira rotação migra
 *   para `version: 2` com `key_id` público por entrada (ADR-0050).
 * - O valor só sai num `SecretLease` (redigido em JSON/inspect, zerado no `dispose`).
 * - O ledger registra criação, remoção e rotação só com metadados, nunca valores nem chaves.
 */

export const VAULT_KEY_ENV = 'GUBERN_VAULT_KEY_FILE';
const SECRET_REF = /^[A-Za-z][A-Za-z0-9_.:/-]{0,127}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const KEY_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const DOMAINS: readonly AuthorityDomain[] = ['tenant', 'product_master', 'gubern_owner'];
const KEY_HEX = /^[0-9a-f]{64}\n?$/;
const MAX_VAULT_BYTES = 4 * 1024 * 1024;
const MAX_VALUE_BYTES = 16 * 1024;
const LOCK_ATTEMPTS = 50;
const LOCK_WAIT_MS = 40;
const ROTATION_LOCK_SUFFIX = ':rotate';

export const VAULT_STORED_EVENT = 'vault.entry_stored';
export const VAULT_REMOVED_EVENT = 'vault.entry_removed';
export const VAULT_ROTATION_STARTED_EVENT = 'vault.key_rotation_started';
export const VAULT_ROTATED_EVENT = 'vault.key_rotated';

export type VaultKeyStatus = 'active' | 'retired';
export type VaultKeyOrigin = 'initial' | 'rotation';

export interface VaultKeyRecord {
  readonly status: VaultKeyStatus;
  readonly registered_at: string;
  readonly origin: VaultKeyOrigin;
}

interface StoredEntryV1 {
  readonly workspace_id: string;
  readonly domain: AuthorityDomain;
  readonly iv: string;
  readonly ciphertext: string;
  readonly tag: string;
  readonly created_at: string;
  readonly created_by: string;
}

interface StoredEntryV2 extends StoredEntryV1 {
  readonly key_id: string;
}

interface VaultFileV1 {
  readonly version: 1;
  readonly entries: Record<string, StoredEntryV1>;
}

interface VaultFileV2 {
  readonly version: 2;
  readonly keys: Record<string, VaultKeyRecord>;
  readonly entries: Record<string, StoredEntryV2>;
}

type VaultFile = VaultFileV1 | VaultFileV2;

export interface VaultEntryMetadata {
  readonly ref: string;
  readonly workspace_id: string;
  readonly domain: AuthorityDomain;
  readonly created_at: string;
  readonly created_by: string;
  readonly key_id?: string;
}

export interface FileSecretVaultOpenOptions {
  readonly keyPath?: string;
  /** Identificador público opcional da chave carregada (exigido para ler estado misto de rotação). */
  readonly keyId?: string;
  readonly projectRoot?: string;
  readonly now?: () => Date;
}

export type VaultRotationStep = 'registered' | 'entry_reencrypted' | 'retired';

export interface RotateMasterKeyInput {
  readonly newKeyPath: string;
  readonly ownerId: string;
  /** Identificador público da nova chave; gerado automaticamente se omitido. */
  readonly newKeyId?: string;
  /** Identificador público atribuído à chave atual na migração v1 -> v2; gerado se omitido. */
  readonly initialKeyId?: string;
  /** Opcional: fixa o key_id esperado da chave antiga ao retomar estado misto. */
  readonly currentKeyId?: string;
  /** Gancho opcional para testes determinísticos de janela de crash e concorrência. */
  readonly onStepForTest?: (
    step: VaultRotationStep,
    details: { readonly ref?: string; readonly reencrypted: number; readonly skipped: number },
  ) => void | Promise<void>;
}

export interface RotateMasterKeyResult {
  readonly version: 2;
  readonly previous_key_id: string;
  readonly new_key_id: string;
  readonly total_entries: number;
  readonly reencrypted_entries: number;
  readonly skipped_entries: number;
  readonly resumed: boolean;
  readonly rotated_at: string;
}

export class FileVaultError extends Error {}

/** Gera um identificador público e não-secreto para uma chave mestra do cofre (ADR-0050 §2). */
export function generateVaultKeyId(): string {
  return 'vk_' + randomBytes(8).toString('hex');
}

function aad(ref: string, workspaceId: string, domain: string): Buffer {
  return Buffer.from(['gubern.vault.v1', ref, workspaceId, domain].join('\u0000'), 'utf8');
}

function within(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLockContent(raw: string): { readonly pid: number; readonly rotating: boolean } | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const rotating = trimmed.endsWith(ROTATION_LOCK_SUFFIX);
  const pidPart = rotating ? trimmed.slice(0, -ROTATION_LOCK_SUFFIX.length) : trimmed;
  if (!/^[0-9]+$/.test(pidPart)) return null;
  const pid = Number(pidPart);
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  return { pid, rotating };
}

/** Lê e valida a chave mestra. Falha fechado em qualquer desvio de formato, dono ou permissão. */
export async function loadVaultKey(keyPath: string | undefined, forbiddenRoots: readonly string[]): Promise<Buffer> {
  if (!keyPath || !isAbsolute(keyPath)) throw new FileVaultError('Defina ' + VAULT_KEY_ENV + ' com o caminho absoluto da chave do cofre.');
  let info;
  try { info = await lstat(keyPath); } catch { throw new FileVaultError('Chave do cofre não encontrada em ' + VAULT_KEY_ENV + '.'); }
  if (!info.isFile() || info.isSymbolicLink()) throw new FileVaultError('A chave do cofre deve ser um arquivo regular, sem link simbólico.');
  if ((info.mode & 0o077) !== 0) throw new FileVaultError('A chave do cofre deve ter permissão 0600 (sem acesso de grupo ou outros).');
  if (typeof process.getuid === 'function' && info.uid !== process.getuid()) throw new FileVaultError('A chave do cofre deve pertencer ao usuário atual.');
  const real = await realpath(keyPath);
  for (const root of forbiddenRoots) {
    if (within(await realpath(root).catch(() => root), real)) throw new FileVaultError('A chave do cofre não pode ficar dentro do projeto nem do estado.');
  }
  const text = await readFile(real, 'utf8');
  if (!KEY_HEX.test(text)) throw new FileVaultError('A chave do cofre deve conter exatamente 32 bytes em hex (64 caracteres).');
  return Buffer.from(text.trim(), 'hex');
}

/** Cria uma chave mestra nova, 0600, sem sobrescrever arquivo existente. */
export async function createVaultKey(keyPath: string, forbiddenRoots: readonly string[]): Promise<void> {
  if (!isAbsolute(keyPath)) throw new FileVaultError('Use um caminho absoluto para a chave do cofre.');
  for (const root of forbiddenRoots) {
    if (within(await realpath(root).catch(() => root), keyPath)) throw new FileVaultError('A chave do cofre não pode ficar dentro do projeto nem do estado.');
  }
  const handle = await open(keyPath, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new FileVaultError('Já existe um arquivo nesse caminho; nenhuma chave foi sobrescrita.');
    throw error;
  });
  const key = randomBytes(32);
  try {
    await handle.writeFile(key.toString('hex') + '\n', 'utf8');
    await handle.sync();
  } finally {
    key.fill(0);
    await handle.close();
  }
}

interface RotationPlan {
  readonly previousKeyId: string;
  readonly newKeyId: string;
  readonly resumed: boolean;
  readonly sourceVersion: 1 | 2;
}

export class FileSecretVault implements SecretVault {
  readonly #stateDirectory: string;
  readonly #forbiddenRoots: readonly string[];
  readonly #dir: string;
  readonly #file: string;
  #key: Buffer | null;
  #keyId: string | undefined;
  readonly #now: () => Date;

  private constructor(
    stateDirectory: string,
    forbiddenRoots: readonly string[],
    key: Buffer,
    keyId: string | undefined,
    now: () => Date,
  ) {
    this.#stateDirectory = stateDirectory;
    this.#forbiddenRoots = forbiddenRoots;
    this.#dir = join(stateDirectory, 'vault');
    this.#file = join(this.#dir, 'secrets.json');
    this.#key = key;
    this.#keyId = keyId;
    this.#now = now;
  }

  /** Abre o cofre com a chave de `keyPath` (ou de `GUBERN_VAULT_KEY_FILE`). */
  public static async open(
    stateDirectory: string,
    options: FileSecretVaultOpenOptions = {},
  ): Promise<FileSecretVault> {
    if (options.keyId !== undefined && (typeof options.keyId !== 'string' || !KEY_ID.test(options.keyId))) {
      throw new FileVaultError('Identificador key_id da chave do cofre inválido.');
    }
    const roots = [stateDirectory, ...(options.projectRoot ? [options.projectRoot] : [])];
    const key = await loadVaultKey(options.keyPath ?? process.env[VAULT_KEY_ENV], roots);
    return new FileSecretVault(stateDirectory, roots, key, options.keyId, options.now ?? (() => new Date()));
  }

  /** Zera a chave em memória; o cofre não resolve mais nada depois disso. */
  public dispose(): void {
    this.#key?.fill(0);
    this.#key = null;
  }

  public async resolve(ref: string, scope: SecretScope): Promise<SecretLease> {
    if (typeof ref !== 'string' || !SECRET_REF.test(ref)) throw new SecretVaultError('invalid_ref');
    if (await this.isRotationLockHeld()) throw new SecretVaultError('vault_unavailable');
    const doc = await this.read();
    const entry = doc.entries[ref];
    if (!entry) throw new SecretVaultError('ref_not_found');
    if (entry.workspace_id !== scope.workspace_id || entry.domain !== scope.domain) throw new SecretVaultError('scope_denied');
    const key = this.selectKeyForRead(doc, entry);
    const value = this.decryptWithKey(ref, entry, key);
    try { return new SecretLease(ref, value); } finally { value.fill(0); }
  }

  /** Metadados das entradas, nunca valores. */
  public async list(): Promise<readonly VaultEntryMetadata[]> {
    const doc = await this.read();
    return Object.entries(doc.entries)
      .map(([ref, e]) => ({
        ref,
        workspace_id: e.workspace_id,
        domain: e.domain,
        created_at: e.created_at,
        created_by: e.created_by,
        ...(doc.version === 2 ? { key_id: (e as StoredEntryV2).key_id } : {}),
      }))
      .sort((a, b) => a.ref.localeCompare(b.ref));
  }

  /** Gera um segredo aleatório de 32 bytes, guarda cifrado e o devolve uma única vez ao chamador. */
  public async generate(ref: string, workspaceId: string, domain: AuthorityDomain, ownerId: string): Promise<Buffer> {
    const value = randomBytes(32);
    await this.put(ref, value, workspaceId, domain, ownerId);
    return value;
  }

  /** Guarda um valor. Não sobrescreve: para trocar, remova e crie de novo (fica no ledger). */
  public async put(ref: string, value: Buffer, workspaceId: string, domain: AuthorityDomain, ownerId: string): Promise<void> {
    if (!SECRET_REF.test(ref) || !ID.test(workspaceId) || !DOMAINS.includes(domain) || !ID.test(ownerId)) throw new SecretVaultError('invalid_ref');
    if (!Buffer.isBuffer(value) || value.length === 0 || value.length > MAX_VALUE_BYTES) throw new FileVaultError('Valor de segredo inválido.');
    const key = this.requireKey();
    await this.withLock(async () => {
      const current = await this.read();
      if (current.entries[ref]) throw new FileVaultError('Já existe uma entrada com essa ref; remova antes de recriar.');
      const encrypted = this.encryptWithKey(ref, value, workspaceId, domain, key);
      const baseEntry: StoredEntryV1 = {
        workspace_id: workspaceId,
        domain,
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext,
        tag: encrypted.tag,
        created_at: this.#now().toISOString(),
        created_by: 'owner:' + ownerId,
      };
      if (current.version === 1) {
        await this.write({ version: 1, entries: { ...current.entries, [ref]: baseEntry } });
      } else {
        const activeKeyId = this.selectSingleActiveKeyIdForWrite(current);
        const entryV2: StoredEntryV2 = { key_id: activeKeyId, ...baseEntry };
        await this.write({
          version: 2,
          keys: current.keys,
          entries: { ...current.entries, [ref]: entryV2 },
        });
      }
    }, false);
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: VAULT_STORED_EVENT, workspace_id: workspaceId, actor_type: 'owner', actor_id: ownerId,
      payload: { ref, domain, workspace: workspaceId },
    });
  }

  public async remove(ref: string, ownerId: string): Promise<void> {
    if (!SECRET_REF.test(ref) || !ID.test(ownerId)) throw new SecretVaultError('invalid_ref');
    let removed: StoredEntryV1 | undefined;
    await this.withLock(async () => {
      const current = await this.read();
      removed = current.entries[ref];
      if (!removed) throw new SecretVaultError('ref_not_found');
      if (current.version === 1) {
        const entries = { ...current.entries };
        delete entries[ref];
        await this.write({ version: 1, entries });
      } else {
        const entries = { ...current.entries };
        delete entries[ref];
        await this.write({ version: 2, keys: current.keys, entries });
      }
    }, false);
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: VAULT_REMOVED_EVENT, workspace_id: removed!.workspace_id, actor_type: 'owner', actor_id: ownerId,
      payload: { ref, domain: removed!.domain, workspace: removed!.workspace_id },
    });
  }

  /**
   * Rotaciona a chave mestra do cofre (ADR-0050 §3–§5):
   * 1. Valida pré-condições puras (nova chave sob ADR-0046, integridade de referências key_id).
   * 2. Trava o cofre exclusivamente durante toda a rotação (`resolve`/`put`/`remove` recusam).
   * 3. Registra a nova chave no arquivo `version: 2` (migrando v1 -> v2 na primeira rotação) e
   *    emite `vault.key_rotation_started` (só metadados).
   * 4. Recifra entrada a entrada sob escrita atômica (idempotente na retomada após crash).
   * 5. Aposenta a chave antiga (`retired`) quando nenhuma entrada a referenciar, sem apagar o
   *    arquivo da chave antiga.
   * 6. Emite `vault.key_rotated` (só metadados) e zera buffers temporários.
   */
  public async rotateMasterKey(input: RotateMasterKeyInput): Promise<RotateMasterKeyResult> {
    if (typeof input?.ownerId !== 'string' || !ID.test(input.ownerId)) {
      throw new SecretVaultError('invalid_ref');
    }
    if (input.newKeyId !== undefined && (typeof input.newKeyId !== 'string' || !KEY_ID.test(input.newKeyId))) {
      throw new FileVaultError('Identificador newKeyId inválido para rotação do cofre.');
    }
    if (input.initialKeyId !== undefined && (typeof input.initialKeyId !== 'string' || !KEY_ID.test(input.initialKeyId))) {
      throw new FileVaultError('Identificador initialKeyId inválido para rotação do cofre.');
    }
    if (input.currentKeyId !== undefined && (typeof input.currentKeyId !== 'string' || !KEY_ID.test(input.currentKeyId))) {
      throw new FileVaultError('Identificador currentKeyId inválido para rotação do cofre.');
    }

    const oldKey = this.requireKey();
    const newKey = await loadVaultKey(input.newKeyPath, this.#forbiddenRoots);
    try {
      if (newKey.equals(oldKey)) {
        throw new FileVaultError('A nova chave mestra é idêntica à chave atual; gere uma chave distinta antes de rotacionar.');
      }

      // Passo 1: validar pré-condições puras antes de adquirir lock ou tocar o disco (§3.1)
      const preCheckDoc = await this.read();
      this.planRotation(preCheckDoc, input);

      let result!: RotateMasterKeyResult;
      await this.withLock(async () => {
        // Re-lê e revalida sob o lock exclusivo (fecha corrida entre Passo 1 e Passo 2)
        const current = await this.read();
        const plan = this.planRotation(current, input);
        const startedAt = this.#now().toISOString();

        // Passo 3: registrar a nova chave em version: 2 (ou retomar se já registrada)
        let working: VaultFileV2;
        if (current.version === 1) {
          const migratedEntries: Record<string, StoredEntryV2> = {};
          for (const [ref, entry] of Object.entries(current.entries)) {
            migratedEntries[ref] = { key_id: plan.previousKeyId, ...entry };
          }
          working = {
            version: 2,
            keys: {
              [plan.previousKeyId]: { status: 'active', registered_at: startedAt, origin: 'initial' },
              [plan.newKeyId]: { status: 'active', registered_at: startedAt, origin: 'rotation' },
            },
            entries: migratedEntries,
          };
          await this.write(working);
        } else if (!plan.resumed) {
          working = {
            version: 2,
            keys: {
              ...current.keys,
              [plan.newKeyId]: { status: 'active', registered_at: startedAt, origin: 'rotation' },
            },
            entries: { ...current.entries },
          };
          await this.write(working);
        } else {
          working = {
            version: 2,
            keys: { ...current.keys },
            entries: { ...current.entries },
          };
        }

        const refs = Object.keys(working.entries).sort((a, b) => a.localeCompare(b));

        // Auditoria de início (antes da recifra, só metadados — §3.6)
        await appendLedgerEvent(this.#stateDirectory, {
          event_type: VAULT_ROTATION_STARTED_EVENT,
          actor_type: 'owner',
          actor_id: input.ownerId,
          occurred_at: startedAt,
          payload: {
            previous_key_id: plan.previousKeyId,
            new_key_id: plan.newKeyId,
            entry_count: refs.length,
            resumed: plan.resumed,
          },
        });

        if (input.onStepForTest) {
          await input.onStepForTest('registered', { reencrypted: 0, skipped: 0 });
        }

        // Passo 4: recifrar entrada a entrada, gravando atomicamente a cada entrada (§3.4)
        let reencrypted = 0;
        let skipped = 0;
        for (const ref of refs) {
          const entry = working.entries[ref]!;
          if (entry.key_id === plan.newKeyId) {
            skipped += 1;
            continue;
          }
          const plaintext = this.decryptWithKey(ref, entry, oldKey);
          let nextEntry: StoredEntryV2;
          try {
            const encrypted = this.encryptWithKey(ref, plaintext, entry.workspace_id, entry.domain, newKey);
            nextEntry = {
              key_id: plan.newKeyId,
              workspace_id: entry.workspace_id,
              domain: entry.domain,
              iv: encrypted.iv,
              ciphertext: encrypted.ciphertext,
              tag: encrypted.tag,
              created_at: entry.created_at,
              created_by: entry.created_by,
            };
          } finally {
            plaintext.fill(0);
          }
          working = {
            version: 2,
            keys: working.keys,
            entries: { ...working.entries, [ref]: nextEntry },
          };
          await this.write(working);
          reencrypted += 1;
          if (input.onStepForTest) {
            await input.onStepForTest('entry_reencrypted', { ref, reencrypted, skipped });
          }
        }

        // Passo 5: aposentar a chave antiga quando nenhuma entrada a referenciar (§3.5)
        for (const entry of Object.values(working.entries)) {
          if (entry.key_id !== plan.newKeyId) {
            throw new FileVaultError('Inconsistência na rotação: ainda há entradas fora da nova chave.');
          }
        }
        const prevMeta = working.keys[plan.previousKeyId]!;
        const retiredAt = this.#now().toISOString();
        const finalDoc: VaultFileV2 = {
          version: 2,
          keys: {
            ...working.keys,
            [plan.previousKeyId]: { ...prevMeta, status: 'retired' },
          },
          entries: working.entries,
        };
        await this.write(finalDoc);

        // Atualiza a chave em memória desta instância para a nova chave (sem apagar o arquivo antigo)
        const ownedCopy = Buffer.from(newKey);
        this.#key?.fill(0);
        this.#key = ownedCopy;
        if (this.#keyId !== undefined) this.#keyId = plan.newKeyId;

        if (input.onStepForTest) {
          await input.onStepForTest('retired', { reencrypted, skipped });
        }

        // Passo 6: auditoria de conclusão (só metadados — §3.6)
        await appendLedgerEvent(this.#stateDirectory, {
          event_type: VAULT_ROTATED_EVENT,
          actor_type: 'owner',
          actor_id: input.ownerId,
          occurred_at: retiredAt,
          payload: {
            previous_key_id: plan.previousKeyId,
            new_key_id: plan.newKeyId,
            total_entries: refs.length,
            reencrypted_count: reencrypted,
            skipped_count: skipped,
          },
        });

        result = Object.freeze({
          version: 2,
          previous_key_id: plan.previousKeyId,
          new_key_id: plan.newKeyId,
          total_entries: refs.length,
          reencrypted_entries: reencrypted,
          skipped_entries: skipped,
          resumed: plan.resumed,
          rotated_at: retiredAt,
        });
      }, true);

      return result;
    } finally {
      newKey.fill(0);
    }
  }

  private planRotation(doc: VaultFile, input: RotateMasterKeyInput): RotationPlan {
    if (doc.version === 1) {
      const previousKeyId = input.initialKeyId ?? input.currentKeyId ?? this.#keyId ?? generateVaultKeyId();
      let newKeyId = input.newKeyId ?? generateVaultKeyId();
      if (newKeyId === previousKeyId) {
        if (input.newKeyId !== undefined) {
          throw new FileVaultError('O newKeyId não pode ser igual ao key_id da chave inicial.');
        }
        while (newKeyId === previousKeyId) newKeyId = generateVaultKeyId();
      }
      return { previousKeyId, newKeyId, resumed: false, sourceVersion: 1 };
    }

    // version: 2 — toda entrada precisa referenciar um key_id registrado e ativo (§3.1, §4)
    for (const entry of Object.values(doc.entries)) {
      const keyMeta = doc.keys[entry.key_id];
      if (!keyMeta) {
        throw new FileVaultError('Arquivo do cofre contém entrada com key_id desconhecido; rotação recusada.');
      }
      if (keyMeta.status !== 'active') {
        throw new FileVaultError('Arquivo do cofre contém entrada apontando para chave aposentada; rotação recusada.');
      }
    }

    const activeIds = Object.entries(doc.keys)
      .filter(([, meta]) => meta.status === 'active')
      .map(([id]) => id)
      .sort((a, b) => a.localeCompare(b));

    if (activeIds.length === 1) {
      const activeId = activeIds[0]!;
      if (input.newKeyId === activeId) {
        throw new FileVaultError('Rotação para esse key_id já foi concluída; nenhuma entrada referencia chave aposentada.');
      }
      if (input.currentKeyId !== undefined && input.currentKeyId !== activeId) {
        throw new FileVaultError('O currentKeyId informado não corresponde à chave ativa do cofre.');
      }
      if (this.#keyId !== undefined && this.#keyId !== activeId) {
        throw new FileVaultError('A chave aberta não corresponde à chave ativa do cofre.');
      }
      let newKeyId = input.newKeyId ?? generateVaultKeyId();
      if (doc.keys[newKeyId] !== undefined) {
        if (input.newKeyId !== undefined) {
          throw new FileVaultError('O newKeyId informado já existe no registro de chaves do cofre.');
        }
        while (doc.keys[newKeyId] !== undefined) newKeyId = generateVaultKeyId();
      }
      return { previousKeyId: activeId, newKeyId, resumed: false, sourceVersion: 2 };
    }

    if (activeIds.length === 2) {
      // Estado misto após crash no meio da rotação: exige o newKeyId já registrado como ativo (§4)
      if (!input.newKeyId || !activeIds.includes(input.newKeyId)) {
        throw new FileVaultError('Rotação anterior incompleta; informe o mesmo newKeyId ativo para retomar de forma idempotente.');
      }
      const previousKeyId = activeIds.find((id) => id !== input.newKeyId)!;
      if (input.currentKeyId !== undefined && input.currentKeyId !== previousKeyId) {
        throw new FileVaultError('O currentKeyId informado não corresponde à chave anterior pendente de aposentadoria.');
      }
      if (this.#keyId !== undefined && this.#keyId !== previousKeyId) {
        throw new FileVaultError('A chave aberta não corresponde à chave anterior da rotação em curso.');
      }
      return { previousKeyId, newKeyId: input.newKeyId, resumed: true, sourceVersion: 2 };
    }

    throw new FileVaultError('Estado de chaves do cofre inválido para rotação.');
  }

  private selectKeyForRead(doc: VaultFile, entry: StoredEntryV1 | StoredEntryV2): Buffer {
    const key = this.requireKey();
    if (doc.version === 1) return key;
    const entryV2 = entry as StoredEntryV2;
    const keyMeta = doc.keys[entryV2.key_id];
    if (!keyMeta || keyMeta.status !== 'active') {
      throw new SecretVaultError('vault_unavailable');
    }
    if (this.#keyId !== undefined) {
      if (entryV2.key_id !== this.#keyId) throw new SecretVaultError('vault_unavailable');
      return key;
    }
    const activeIds = Object.entries(doc.keys)
      .filter(([, meta]) => meta.status === 'active')
      .map(([id]) => id);
    if (activeIds.length !== 1 || activeIds[0] !== entryV2.key_id) {
      // Estado misto (mais de uma chave ativa) ou entrada fora da chave única ativa: nunca adivinha.
      throw new SecretVaultError('vault_unavailable');
    }
    return key;
  }

  private selectSingleActiveKeyIdForWrite(doc: VaultFileV2): string {
    const activeIds = Object.entries(doc.keys)
      .filter(([, meta]) => meta.status === 'active')
      .map(([id]) => id);
    if (activeIds.length !== 1) {
      throw new FileVaultError('Rotação da chave mestra incompleta; conclua a rotação antes de gravar novas entradas.');
    }
    const activeId = activeIds[0]!;
    if (this.#keyId !== undefined && this.#keyId !== activeId) {
      throw new FileVaultError('A chave aberta não corresponde à chave ativa do cofre.');
    }
    return activeId;
  }

  private requireKey(): Buffer {
    if (!this.#key) throw new SecretVaultError('vault_unavailable');
    return this.#key;
  }

  private encryptWithKey(
    ref: string,
    value: Buffer,
    workspaceId: string,
    domain: AuthorityDomain,
    key: Buffer,
  ): { readonly iv: string; readonly ciphertext: string; readonly tag: string } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad(ref, workspaceId, domain));
    const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    };
  }

  private decryptWithKey(ref: string, entry: StoredEntryV1, key: Buffer): Buffer {
    try {
      // createDecipheriv/setAuthTag também lançam em entrada adulterada
      // (ex.: tag com tamanho decodificado != 16 bytes): tudo vira fail-closed.
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'base64'));
      decipher.setAAD(aad(ref, entry.workspace_id, entry.domain));
      decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(entry.ciphertext, 'base64')), decipher.final()]);
    } catch {
      // Chave errada ou entrada adulterada/movida: nada é devolvido.
      throw new SecretVaultError('vault_unavailable');
    }
  }

  private async isRotationLockHeld(): Promise<boolean> {
    const lock = join(this.#dir, 'secrets.lock');
    const raw = await readFile(lock, 'utf8').catch(() => '');
    const parsed = parseLockContent(raw);
    return parsed !== null && parsed.rotating && alive(parsed.pid);
  }

  private async read(): Promise<VaultFile> {
    let info;
    try { info = await lstat(this.#file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, entries: {} };
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_VAULT_BYTES || (info.mode & 0o077) !== 0) {
      throw new FileVaultError('Arquivo do cofre inválido (tipo, tamanho ou permissão).');
    }
    const value = JSON.parse(await readFile(this.#file, 'utf8')) as unknown;
    if (!isPlainRecord(value) || !isPlainRecord(value.entries)) {
      throw new FileVaultError('Arquivo do cofre inválido.');
    }
    if (value.version === 1) {
      for (const [ref, e] of Object.entries(value.entries)) {
        if (!isPlainRecord(e) || !SECRET_REF.test(ref) || typeof e.workspace_id !== 'string' || !ID.test(e.workspace_id)
          || typeof e.domain !== 'string' || !DOMAINS.includes(e.domain as AuthorityDomain)
          || typeof e.iv !== 'string' || typeof e.ciphertext !== 'string' || typeof e.tag !== 'string') {
          throw new FileVaultError('Arquivo do cofre inválido.');
        }
      }
      return value as unknown as VaultFileV1;
    }
    if (value.version === 2) {
      if (!isPlainRecord(value.keys) || Object.keys(value.keys).length === 0) {
        throw new FileVaultError('Arquivo do cofre inválido.');
      }
      for (const [keyId, meta] of Object.entries(value.keys)) {
        if (
          !KEY_ID.test(keyId)
          || !isPlainRecord(meta)
          || (meta.status !== 'active' && meta.status !== 'retired')
          || (meta.origin !== 'initial' && meta.origin !== 'rotation')
          || typeof meta.registered_at !== 'string'
          || !Number.isFinite(Date.parse(meta.registered_at))
        ) {
          throw new FileVaultError('Arquivo do cofre inválido.');
        }
      }
      for (const [ref, e] of Object.entries(value.entries)) {
        if (
          !isPlainRecord(e)
          || !SECRET_REF.test(ref)
          || typeof e.key_id !== 'string'
          || !KEY_ID.test(e.key_id)
          || typeof e.workspace_id !== 'string'
          || !ID.test(e.workspace_id)
          || typeof e.domain !== 'string'
          || !DOMAINS.includes(e.domain as AuthorityDomain)
          || typeof e.iv !== 'string'
          || typeof e.ciphertext !== 'string'
          || typeof e.tag !== 'string'
          || typeof e.created_at !== 'string'
          || typeof e.created_by !== 'string'
        ) {
          throw new FileVaultError('Arquivo do cofre inválido.');
        }
      }
      return value as unknown as VaultFileV2;
    }
    throw new FileVaultError('Arquivo do cofre inválido.');
  }

  private async write(value: VaultFile): Promise<void> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const temporary = join(this.#dir, '.secrets.' + randomUUID() + '.tmp');
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n', 'utf8');
      await handle.sync();
    } catch (error) {
      await handle.close();
      await rm(temporary, { force: true });
      throw error;
    }
    await handle.close();
    await rename(temporary, this.#file);
    await syncDirectory(this.#dir);
  }

  /** Lock exclusivo por arquivo; lock de processo morto comprovado é substituído. */
  private async withLock<T>(fn: () => Promise<T>, rotating: boolean): Promise<T> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const lock = join(this.#dir, 'secrets.lock');
    const payload = rotating ? String(process.pid) + ROTATION_LOCK_SUFFIX : String(process.pid);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const handle = await open(lock, 'wx', 0o600);
        await handle.writeFile(payload);
        await handle.close();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const raw = await readFile(lock, 'utf8').catch(() => '');
        const parsed = parseLockContent(raw);
        if (parsed && !alive(parsed.pid)) { await rm(lock, { force: true }); continue; }
        if (parsed?.rotating) {
          throw new FileVaultError('Cofre indisponível durante rotação da chave mestra; tente novamente após a conclusão.');
        }
        if (rotating) {
          throw new FileVaultError('Cofre ocupado por outra operação; tente rotacionar novamente.');
        }
        if (attempt >= LOCK_ATTEMPTS) throw new FileVaultError('Cofre ocupado por outro processo; tente de novo.');
        await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
      }
    }
    try { return await fn(); } finally { await rm(lock, { force: true }); }
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
