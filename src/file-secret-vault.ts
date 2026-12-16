import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import type { AuthorityDomain } from './authorization-gateway.js';
import { appendLedgerEvent } from './event-ledger.js';
import { SecretLease, SecretVaultError, type SecretScope, type SecretVault } from './secret-vault.js';

/**
 * Cofre cifrado em arquivo (ADR-0004, ADR-0046).
 *
 * - Cada valor é cifrado com AES-256-GCM, IV aleatório de 12 bytes, e o AAD amarra o texto cifrado a
 *   `ref`, workspace e domínio: trocar entradas de lugar no arquivo faz a decifragem falhar.
 * - A chave mestra (32 bytes em hex) fica num arquivo separado, 0600, do próprio usuário, fora do
 *   estado e do projeto, apontado por `GUBERN_VAULT_KEY_FILE`. Sem ela o cofre não abre.
 * - O arquivo do cofre (`<estado>/vault/secrets.json`, 0600) não guarda nenhum valor em claro.
 * - O valor só sai num `SecretLease` (redigido em JSON/inspect, zerado no `dispose`).
 * - O ledger registra criação e remoção só com metadados (ref, workspace, domínio), nunca o valor.
 */

export const VAULT_KEY_ENV = 'GUBERN_VAULT_KEY_FILE';
const SECRET_REF = /^[A-Za-z][A-Za-z0-9_.:/-]{0,127}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DOMAINS: readonly AuthorityDomain[] = ['tenant', 'product_master', 'gubern_owner'];
const KEY_HEX = /^[0-9a-f]{64}\n?$/;
const MAX_VAULT_BYTES = 4 * 1024 * 1024;
const MAX_VALUE_BYTES = 16 * 1024;
const LOCK_ATTEMPTS = 50;
const LOCK_WAIT_MS = 40;

export const VAULT_STORED_EVENT = 'vault.entry_stored';
export const VAULT_REMOVED_EVENT = 'vault.entry_removed';

interface StoredEntry {
  readonly workspace_id: string;
  readonly domain: AuthorityDomain;
  readonly iv: string;
  readonly ciphertext: string;
  readonly tag: string;
  readonly created_at: string;
  readonly created_by: string;
}

interface VaultFile {
  readonly version: 1;
  readonly entries: Record<string, StoredEntry>;
}

export interface VaultEntryMetadata {
  readonly ref: string;
  readonly workspace_id: string;
  readonly domain: AuthorityDomain;
  readonly created_at: string;
  readonly created_by: string;
}

export class FileVaultError extends Error {}

function aad(ref: string, workspaceId: string, domain: string): Buffer {
  return Buffer.from(['gubern.vault.v1', ref, workspaceId, domain].join('\u0000'), 'utf8');
}

function within(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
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

export class FileSecretVault implements SecretVault {
  readonly #stateDirectory: string;
  readonly #dir: string;
  readonly #file: string;
  #key: Buffer | null;
  readonly #now: () => Date;

  private constructor(stateDirectory: string, key: Buffer, now: () => Date) {
    this.#stateDirectory = stateDirectory;
    this.#dir = join(stateDirectory, 'vault');
    this.#file = join(this.#dir, 'secrets.json');
    this.#key = key;
    this.#now = now;
  }

  /** Abre o cofre com a chave de `keyPath` (ou de `GUBERN_VAULT_KEY_FILE`). */
  public static async open(
    stateDirectory: string,
    options: { readonly keyPath?: string; readonly projectRoot?: string; readonly now?: () => Date } = {},
  ): Promise<FileSecretVault> {
    const roots = [stateDirectory, ...(options.projectRoot ? [options.projectRoot] : [])];
    const key = await loadVaultKey(options.keyPath ?? process.env[VAULT_KEY_ENV], roots);
    return new FileSecretVault(stateDirectory, key, options.now ?? (() => new Date()));
  }

  /** Zera a chave em memória; o cofre não resolve mais nada depois disso. */
  public dispose(): void {
    this.#key?.fill(0);
    this.#key = null;
  }

  public async resolve(ref: string, scope: SecretScope): Promise<SecretLease> {
    if (typeof ref !== 'string' || !SECRET_REF.test(ref)) throw new SecretVaultError('invalid_ref');
    const entry = (await this.read()).entries[ref];
    if (!entry) throw new SecretVaultError('ref_not_found');
    if (entry.workspace_id !== scope.workspace_id || entry.domain !== scope.domain) throw new SecretVaultError('scope_denied');
    const value = this.decrypt(ref, entry);
    try { return new SecretLease(ref, value); } finally { value.fill(0); }
  }

  /** Metadados das entradas, nunca valores. */
  public async list(): Promise<readonly VaultEntryMetadata[]> {
    const { entries } = await this.read();
    return Object.entries(entries)
      .map(([ref, e]) => ({ ref, workspace_id: e.workspace_id, domain: e.domain, created_at: e.created_at, created_by: e.created_by }))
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
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad(ref, workspaceId, domain));
      const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
      const entry: StoredEntry = {
        workspace_id: workspaceId, domain, iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'), created_at: this.#now().toISOString(), created_by: 'owner:' + ownerId,
      };
      await this.write({ version: 1, entries: { ...current.entries, [ref]: entry } });
    });
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: VAULT_STORED_EVENT, workspace_id: workspaceId, actor_type: 'owner', actor_id: ownerId,
      payload: { ref, domain, workspace: workspaceId },
    });
  }

  public async remove(ref: string, ownerId: string): Promise<void> {
    if (!SECRET_REF.test(ref) || !ID.test(ownerId)) throw new SecretVaultError('invalid_ref');
    let removed: StoredEntry | undefined;
    await this.withLock(async () => {
      const current = await this.read();
      removed = current.entries[ref];
      if (!removed) throw new SecretVaultError('ref_not_found');
      const entries = { ...current.entries };
      delete entries[ref];
      await this.write({ version: 1, entries });
    });
    await appendLedgerEvent(this.#stateDirectory, {
      event_type: VAULT_REMOVED_EVENT, workspace_id: removed!.workspace_id, actor_type: 'owner', actor_id: ownerId,
      payload: { ref, domain: removed!.domain, workspace: removed!.workspace_id },
    });
  }

  private requireKey(): Buffer {
    if (!this.#key) throw new SecretVaultError('vault_unavailable');
    return this.#key;
  }

  private decrypt(ref: string, entry: StoredEntry): Buffer {
    const decipher = createDecipheriv('aes-256-gcm', this.requireKey(), Buffer.from(entry.iv, 'base64'));
    decipher.setAAD(aad(ref, entry.workspace_id, entry.domain));
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
    try {
      return Buffer.concat([decipher.update(Buffer.from(entry.ciphertext, 'base64')), decipher.final()]);
    } catch {
      // Chave errada ou entrada adulterada/movida: nada é devolvido.
      throw new SecretVaultError('vault_unavailable');
    }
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
    const value = JSON.parse(await readFile(this.#file, 'utf8')) as VaultFile;
    if (value?.version !== 1 || typeof value.entries !== 'object' || value.entries === null || Array.isArray(value.entries)) {
      throw new FileVaultError('Arquivo do cofre inválido.');
    }
    for (const [ref, e] of Object.entries(value.entries)) {
      if (!SECRET_REF.test(ref) || !ID.test(e?.workspace_id) || !DOMAINS.includes(e?.domain)
        || typeof e.iv !== 'string' || typeof e.ciphertext !== 'string' || typeof e.tag !== 'string') {
        throw new FileVaultError('Arquivo do cofre inválido.');
      }
    }
    return value;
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
  }

  /** Lock exclusivo por arquivo; lock de processo morto comprovado é substituído. */
  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const lock = join(this.#dir, 'secrets.lock');
    for (let attempt = 0; ; attempt += 1) {
      try {
        const handle = await open(lock, 'wx', 0o600);
        await handle.writeFile(String(process.pid));
        await handle.close();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const holder = Number((await readFile(lock, 'utf8').catch(() => '')).trim());
        if (Number.isSafeInteger(holder) && holder > 0 && !alive(holder)) { await rm(lock, { force: true }); continue; }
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
