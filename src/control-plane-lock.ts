import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import { ControlPlaneLeaseStore, type LeaseStoreOptions } from './control-plane-leases.js';
import { DEFAULT_RING_EVENTS, EventJournal, StreamRelay } from './control-plane-events.js';

/**
 * ADR-0052 — Lock de processo do Control Plane (GUB-016, Fases 1–2 e pré-condição da Fase 3).
 *
 * Um único processo autoritativo pode operar sobre `<estado>/control-plane/`.
 * O lock é publicado completo em `.gubern/control-plane/control-plane.lock` (0600) via
 * temporário `wx` + `fsync` + `link(tmp, lock)` + `fsync` do diretório — nunca nasce vazio.
 * Contenção recusa imediatamente sem enfileirar nem roubar de PID vivo; roubo só ocorre para
 * dono comprovadamente morto (ESRCH em dupla inspeção com identidade idêntica) ou lock vazio
 * estável (resíduo legado) por rename verificado. Adulterações falham fechadas sem mutação.
 */

const CP_DIR_NAME = 'control-plane';
const LOCK_FILE_NAME = 'control-plane.lock';
const DEFAULT_EMPTY_GRACE_MS = 250;
const DEFAULT_STABLE_DELAY_MS = 30;
const EMPTY_POLL_MS = 15;
const MAX_LOCK_BYTES = 512;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type ControlPlaneLockCode =
  | 'lock_held'
  | 'lock_tampered'
  | 'lock_already_acquired'
  | 'lock_not_held'
  | 'lock_io_error'
  | 'invalid_state_directory';

export class ControlPlaneLockError extends Error {
  public readonly code: ControlPlaneLockCode;

  public constructor(code: ControlPlaneLockCode, message: string) {
    super(message);
    this.name = 'ControlPlaneLockError';
    this.code = code;
  }
}

export interface ControlPlaneLockOwner {
  readonly pid: number;
  readonly token: string;
  readonly acquired_at: string;
}

export interface ControlPlaneProcessLockOptions {
  /** Tempo de graça (ms) para considerar um lock vazio legado estável antes da reconferência. */
  readonly emptyGraceMs?: number;
  /** Intervalo (ms) entre a primeira e a segunda inspeção no roubo determinístico. */
  readonly stableDelayMs?: number;
  /** Relógio injetável para timestamps de diagnóstico (`acquired_at`). */
  readonly now?: () => number;
  /** Sonda injetável de morte do processo (padrão: POSIX `kill(pid, 0)` com `ESRCH`). */
  readonly isProcessDead?: (pid: number) => boolean;
}

interface InspectedLock {
  readonly kind: 'valid_owner' | 'empty' | 'transient_link' | 'tampered';
  readonly owner: ControlPlaneLockOwner | null;
  readonly identity: string;
  readonly dev: number;
  readonly ino: number;
}

interface AcquiredState {
  readonly handle: Awaited<ReturnType<typeof open>>;
  readonly dev: number;
  readonly ino: number;
  readonly owner: ControlPlaneLockOwner;
  readonly cpDir: string;
  readonly lockPath: string;
  readonly resolvedStateDir: string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCanonicalTimestamp(value: string): boolean {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function parseLockOwner(content: string): ControlPlaneLockOwner | null {
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { return null; }
  if (!isRecord(parsed)) return null;
  const keys = Object.keys(parsed).sort();
  if (keys.length !== 3 || keys[0] !== 'acquired_at' || keys[1] !== 'pid' || keys[2] !== 'token') {
    return null;
  }
  const { pid, token, acquired_at } = parsed;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1) return null;
  if (typeof token !== 'string' || !UUID_V4.test(token)) return null;
  if (typeof acquired_at !== 'string' || !isCanonicalTimestamp(acquired_at)) return null;
  return Object.freeze({ pid, token, acquired_at });
}

/**
 * Só `ESRCH` POSIX prova que o processo morreu. `EPERM`, PID reutilizado vivo ou
 * plataforma sem semântica POSIX tratam o dono como vivo (fail-closed).
 */
function defaultIsProcessDead(pid: number): boolean {
  if (process.platform === 'win32') return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

async function resolveStateDirectory(stateDirectory: string): Promise<string> {
  if (typeof stateDirectory !== 'string' || stateDirectory.trim().length === 0 || stateDirectory.includes('\0')) {
    throw new ControlPlaneLockError('invalid_state_directory', 'Diretório de estado do Control Plane inválido.');
  }
  let resolved: string;
  try {
    resolved = await realpath(stateDirectory);
  } catch {
    throw new ControlPlaneLockError('invalid_state_directory', 'Diretório de estado do Control Plane inacessível ou inexistente.');
  }
  let stats;
  try {
    stats = await lstat(resolved);
  } catch {
    throw new ControlPlaneLockError('invalid_state_directory', 'Diretório de estado do Control Plane inacessível.');
  }
  if (!stats.isDirectory()) {
    throw new ControlPlaneLockError('invalid_state_directory', 'Caminho de estado do Control Plane não é um diretório.');
  }
  return resolved;
}

async function ensurePrivateControlPlaneDir(resolvedStateDir: string): Promise<string> {
  const cpDir = join(resolvedStateDir, CP_DIR_NAME);
  let created = false;
  try {
    await mkdir(cpDir, { mode: 0o700 });
    created = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw new ControlPlaneLockError('lock_io_error', 'Não foi possível preparar o diretório do Control Plane.');
    }
  }
  let stats;
  try {
    stats = await lstat(cpDir);
  } catch {
    throw new ControlPlaneLockError('lock_io_error', 'Não foi possível inspecionar o diretório do Control Plane.');
  }
  if (stats.isSymbolicLink() || !stats.isDirectory() || (stats.mode & 0o077) !== 0) {
    throw new ControlPlaneLockError(
      'lock_tampered',
      'Diretório do Control Plane inválido ou com permissões inseguras; subida recusada.',
    );
  }
  if (created) {
    await syncDirectory(resolvedStateDir).catch(() => undefined);
  }
  return cpDir;
}

async function inspectLock(lockPath: string): Promise<InspectedLock | null> {
  let before;
  try { before = await lstat(lockPath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return { kind: 'tampered', owner: null, identity: 'unreadable', dev: -1, ino: -1 };
  }
  const identity = `${before.dev}:${before.ino}:${before.size}:${before.mtimeMs}`;
  if (
    before.isSymbolicLink()
    || !before.isFile()
    || (before.mode & 0o077) !== 0
    || before.size > MAX_LOCK_BYTES
  ) {
    return { kind: 'tampered', owner: null, identity, dev: before.dev, ino: before.ino };
  }
  if (before.nlink !== 1) {
    // Pode ser a micro-janela legítima entre `link(tmp, lock)` e `rm(tmp)` de outro processo
    // vencendo a corrida, ou um hardlink persistente (adulteração). Quem chama reconferirá.
    return { kind: 'transient_link', owner: null, identity, dev: before.dev, ino: before.ino };
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1) {
      return { kind: 'tampered', owner: null, identity, dev: before.dev, ino: before.ino };
    }
    const content = await handle.readFile('utf8');
    const after = await handle.stat();
    if (
      !after.isFile()
      || after.dev !== before.dev
      || after.ino !== before.ino
      || after.nlink !== 1
      || Buffer.byteLength(content, 'utf8') > MAX_LOCK_BYTES
    ) {
      return { kind: 'tampered', owner: null, identity, dev: before.dev, ino: before.ino };
    }
    if (content === '') {
      return { kind: 'empty', owner: null, identity, dev: before.dev, ino: before.ino };
    }
    const owner = parseLockOwner(content);
    if (!owner) {
      return { kind: 'tampered', owner: null, identity, dev: before.dev, ino: before.ino };
    }
    return { kind: 'valid_owner', owner, identity, dev: before.dev, ino: before.ino };
  } catch {
    return { kind: 'tampered', owner: null, identity, dev: before.dev, ino: before.ino };
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

export class ControlPlaneProcessLock {
  readonly #rawStateDirectory: string;
  readonly #emptyGraceMs: number;
  readonly #stableDelayMs: number;
  readonly #now: () => number;
  readonly #isProcessDead: (pid: number) => boolean;
  #lifecycle: 'idle' | 'acquiring' | 'held' | 'released' = 'idle';
  #acquired: AcquiredState | null = null;

  public constructor(stateDirectory: string, options: ControlPlaneProcessLockOptions = {}) {
    const emptyGraceMs = options.emptyGraceMs ?? DEFAULT_EMPTY_GRACE_MS;
    const stableDelayMs = options.stableDelayMs ?? DEFAULT_STABLE_DELAY_MS;
    if (!Number.isSafeInteger(emptyGraceMs) || emptyGraceMs < 0) {
      throw new ControlPlaneLockError('invalid_state_directory', 'Tempo de graça do lock inválido.');
    }
    if (!Number.isSafeInteger(stableDelayMs) || stableDelayMs < 0) {
      throw new ControlPlaneLockError('invalid_state_directory', 'Intervalo de reconferência do lock inválido.');
    }
    if (options.now !== undefined && typeof options.now !== 'function') {
      throw new ControlPlaneLockError('invalid_state_directory', 'Relógio do lock inválido.');
    }
    if (options.isProcessDead !== undefined && typeof options.isProcessDead !== 'function') {
      throw new ControlPlaneLockError('invalid_state_directory', 'Sonda de morte do processo do lock inválida.');
    }
    this.#rawStateDirectory = stateDirectory;
    this.#emptyGraceMs = emptyGraceMs;
    this.#stableDelayMs = stableDelayMs;
    this.#now = options.now ?? (() => Date.now());
    this.#isProcessDead = options.isProcessDead ?? defaultIsProcessDead;
  }

  /**
   * Prova de morte fail-closed (C9-04): somente o literal `true` prova que o dono
   * morreu; sonda que lança ou devolve valor não-booleano trata o dono como vivo.
   */
  #probeDead(pid: number): boolean {
    try {
      return this.#isProcessDead(pid) === true;
    } catch {
      return false;
    }
  }

  public static async acquire(
    stateDirectory: string,
    options: ControlPlaneProcessLockOptions = {},
  ): Promise<ControlPlaneProcessLock> {
    const lock = new ControlPlaneProcessLock(stateDirectory, options);
    await lock.acquire();
    return lock;
  }

  public get held(): boolean {
    return this.#lifecycle === 'held' && this.#acquired !== null;
  }

  public get owner(): ControlPlaneLockOwner | null {
    return this.#acquired?.owner ?? null;
  }

  public get stateDirectory(): string | null {
    return this.#acquired?.resolvedStateDir ?? null;
  }

  public get lockPath(): string | null {
    return this.#acquired?.lockPath ?? null;
  }

  /**
   * Adquire o lock exclusivo do diretório de estado do Control Plane.
   * Uma segunda aquisição pela mesma instância é sempre recusada (ADR-0052 §2).
   */
  public async acquire(): Promise<void> {
    if (this.#lifecycle !== 'idle') {
      throw new ControlPlaneLockError(
        'lock_already_acquired',
        'Esta instância do Control Plane já iniciou ou concluiu a aquisição do lock de processo.',
      );
    }
    this.#lifecycle = 'acquiring';
    try {
      const resolvedStateDir = await resolveStateDirectory(this.#rawStateDirectory);
      const cpDir = await ensurePrivateControlPlaneDir(resolvedStateDir);
      const lockPath = join(cpDir, LOCK_FILE_NAME);
      const nowMs = this.#now();
      const acquiredDate = typeof nowMs === 'number' && Number.isFinite(nowMs)
        ? new Date(nowMs)
        : null;
      if (!acquiredDate || !Number.isFinite(acquiredDate.getTime())) {
        throw new ControlPlaneLockError('invalid_state_directory', 'Relógio do lock inválido.');
      }
      const owner: ControlPlaneLockOwner = Object.freeze({
        pid: process.pid,
        token: randomUUID(),
        acquired_at: acquiredDate.toISOString(),
      });
      const payload = JSON.stringify(owner) + '\n';
      const acquired = await this.publishOrRecover(resolvedStateDir, cpDir, lockPath, owner, payload);
      this.#acquired = acquired;
      this.#lifecycle = 'held';
    } catch (error) {
      this.#lifecycle = 'released';
      throw error;
    }
  }

  /**
   * Libera o lock somente conferindo posse (`dev`/`ino` e `token`).
   * Se o arquivo já foi removido ou substituído por outro processo, sai em silêncio sem apagar o alheio.
   */
  public async release(): Promise<void> {
    const current = this.#acquired;
    this.#acquired = null;
    if (this.#lifecycle === 'held') {
      this.#lifecycle = 'released';
    }
    if (!current) return;
    await current.handle.close().catch(() => undefined);
    try {
      const onDisk = await inspectLock(current.lockPath);
      if (
        onDisk?.kind === 'valid_owner'
        && onDisk.dev === current.dev
        && onDisk.ino === current.ino
        && onDisk.owner?.token === current.owner.token
        && onDisk.owner.pid === current.owner.pid
      ) {
        await rm(current.lockPath, { force: true });
        await syncDirectory(current.cpDir).catch(() => undefined);
      }
    } catch {
      // Lock ausente ou substituído: nunca apagar posse alheia.
    }
  }

  /** Confere de forma síncrona que esta instância ainda detém o lock (pré-condição da Fase 3). */
  public assertHeld(): void {
    if (!this.held) {
      throw new ControlPlaneLockError(
        'lock_not_held',
        'Operação do Control Plane recusada: o lock de processo não está ativo.',
      );
    }
  }

  /**
   * Confere que esta instância detém o lock para o mesmo `stateDirectory` e que a posse em disco
   * segue conferindo (`dev`/`ino`/`token`). Pré-condição da Fase 3 (ADR-0052).
   */
  public async assertHeldFor(stateDirectory: string): Promise<void> {
    const current = this.#acquired;
    if (this.#lifecycle !== 'held' || !current) {
      throw new ControlPlaneLockError(
        'lock_not_held',
        'Operação do Control Plane recusada: o lock de processo não está ativo.',
      );
    }
    let resolved: string;
    try {
      resolved = await resolveStateDirectory(stateDirectory);
    } catch {
      throw new ControlPlaneLockError(
        'lock_not_held',
        'Operação do Control Plane recusada: diretório de estado não corresponde ao lock ativo.',
      );
    }
    if (resolved !== current.resolvedStateDir) {
      throw new ControlPlaneLockError(
        'lock_not_held',
        'Operação do Control Plane recusada: o lock pertence a outro diretório de estado.',
      );
    }
    const onDisk = await inspectLock(current.lockPath);
    if (
      onDisk?.kind !== 'valid_owner'
      || onDisk.dev !== current.dev
      || onDisk.ino !== current.ino
      || onDisk.owner?.token !== current.owner.token
      || onDisk.owner.pid !== current.owner.pid
    ) {
      throw new ControlPlaneLockError(
        'lock_not_held',
        'Operação do Control Plane recusada: a posse do lock em disco não confere mais.',
      );
    }
  }

  private async createTempLock(
    cpDir: string,
    payload: string,
  ): Promise<{ readonly tmpPath: string; readonly dev: number; readonly ino: number }> {
    const tmpPath = join(cpDir, `.${LOCK_FILE_NAME}.tmp.${randomUUID()}`);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(tmpPath, 'wx', 0o600);
      await handle.writeFile(payload, 'utf8');
      await handle.sync();
      const stats = await handle.stat();
      await handle.close();
      handle = undefined;
      return { tmpPath, dev: stats.dev, ino: stats.ino };
    } catch {
      if (handle) await handle.close().catch(() => undefined);
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw new ControlPlaneLockError('lock_io_error', 'Não foi possível preparar o arquivo de lock do Control Plane.');
    }
  }

  private async confirmPublished(
    resolvedStateDir: string,
    cpDir: string,
    lockPath: string,
    owner: ControlPlaneLockOwner,
    expectedDev: number,
    expectedIno: number,
  ): Promise<AcquiredState> {
    await syncDirectory(cpDir).catch(() => undefined);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = await handle.stat();
      if (
        !opened.isFile()
        || opened.dev !== expectedDev
        || opened.ino !== expectedIno
        || opened.nlink !== 1
        || (opened.mode & 0o077) !== 0
      ) {
        await handle.close().catch(() => undefined);
        handle = undefined;
        await this.cleanupOwnLockIfStillOurs(lockPath, expectedDev, expectedIno);
        throw new ControlPlaneLockError('lock_io_error', 'Não foi possível confirmar a posse do lock do Control Plane.');
      }
      return {
        handle,
        dev: opened.dev,
        ino: opened.ino,
        owner,
        cpDir,
        lockPath,
        resolvedStateDir,
      };
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      if (error instanceof ControlPlaneLockError) throw error;
      await this.cleanupOwnLockIfStillOurs(lockPath, expectedDev, expectedIno);
      throw new ControlPlaneLockError('lock_io_error', 'Não foi possível confirmar a posse do lock do Control Plane.');
    }
  }

  private async cleanupOwnLockIfStillOurs(lockPath: string, dev: number, ino: number): Promise<void> {
    try {
      const current = await lstat(lockPath);
      if (current.dev === dev && current.ino === ino) {
        await rm(lockPath, { force: true });
      }
    } catch {
      // Não remover arquivo alheio.
    }
  }

  private async publishOrRecover(
    resolvedStateDir: string,
    cpDir: string,
    lockPath: string,
    owner: ControlPlaneLockOwner,
    payload: string,
  ): Promise<AcquiredState> {
    const tmp = await this.createTempLock(cpDir, payload);
    try {
      try {
        await link(tmp.tmpPath, lockPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST') {
          throw new ControlPlaneLockError(
            'lock_io_error',
            'Não foi possível publicar o lock de processo do Control Plane no sistema de arquivos.',
          );
        }
        const recovered = await this.tryStealAndPublish(cpDir, lockPath, tmp.tmpPath);
        if (!recovered) {
          throw new ControlPlaneLockError(
            'lock_held',
            'Outro processo do Control Plane já detém o lock sobre este diretório de estado.',
          );
        }
      }
      await rm(tmp.tmpPath, { force: true }).catch(() => undefined);
      return await this.confirmPublished(resolvedStateDir, cpDir, lockPath, owner, tmp.dev, tmp.ino);
    } catch (error) {
      await rm(tmp.tmpPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Tenta roubar um lock órfão (dono morto por ESRCH com dupla inspeção) ou lock vazio estável
   * (resíduo legado) via `rename` verificado e publicar imediatamente `tmpPath` via `link`.
   * Retorna `true` somente se publicou `tmpPath` como o novo lock.
   * Lança `ControlPlaneLockError` para adulterações ou PID vivo.
   */
  private async tryStealAndPublish(cpDir: string, lockPath: string, tmpPath: string): Promise<boolean> {
    let first = await inspectLock(lockPath);
    if (first?.kind === 'transient_link') {
      // Aguarda a micro-janela `link(tmp, lock) -> rm(tmp)` do vencedor; se `nlink > 1` persistir,
      // é hardlink de adulteração e falha fechado sem mutação.
      const waitMs = Math.max(15, this.#stableDelayMs);
      for (let attempt = 0; attempt < 2 && first?.kind === 'transient_link'; attempt += 1) {
        await delay(waitMs);
        first = await inspectLock(lockPath);
      }
    }
    if (!first) {
      // O lock desapareceu entre o link e a inspeção; tentar publicar uma vez sem loop.
      try {
        await link(tmpPath, lockPath);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw new ControlPlaneLockError(
          'lock_io_error',
          'Não foi possível publicar o lock de processo do Control Plane no sistema de arquivos.',
        );
      }
    }

    if (first.kind === 'tampered' || first.kind === 'transient_link') {
      throw new ControlPlaneLockError(
        'lock_tampered',
        'Arquivo de lock do Control Plane adulterado ou com permissões inseguras; subida recusada sem mutação.',
      );
    }

    if (first.kind === 'valid_owner') {
      const currentOwner = first.owner!;
      if (currentOwner.pid === process.pid || !this.#probeDead(currentOwner.pid)) {
        return false;
      }
      if (this.#stableDelayMs > 0) await delay(this.#stableDelayMs);
      const second = await inspectLock(lockPath);
      if (
        !second
        || second.kind !== 'valid_owner'
        || !second.owner
        || second.identity !== first.identity
        || second.owner.pid !== currentOwner.pid
        || second.owner.token !== currentOwner.token
      ) {
        return false;
      }
      if (!this.#probeDead(currentOwner.pid)) {
        return false;
      }
      return await this.renameVerifiedAndPublish(cpDir, lockPath, tmpPath, first);
    }

    // Lock vazio (resíduo de escritor antigo): exigir estabilidade por toda a janela de graça + reconferência.
    const graceDeadline = Date.now() + this.#emptyGraceMs;
    while (Date.now() < graceDeadline) {
      await delay(Math.min(EMPTY_POLL_MS, Math.max(1, graceDeadline - Date.now())));
      const mid = await inspectLock(lockPath);
      if (!mid) return false;
      if (mid.kind === 'valid_owner') return false;
      if (mid.kind === 'tampered' || mid.identity !== first.identity) {
        throw new ControlPlaneLockError(
          'lock_tampered',
          'Arquivo de lock vazio do Control Plane instável ou adulterado; subida recusada sem mutação.',
        );
      }
    }
    if (this.#stableDelayMs > 0) await delay(this.#stableDelayMs);
    const second = await inspectLock(lockPath);
    if (!second) return false;
    if (second.kind === 'valid_owner') return false;
    if (second.kind !== 'empty' || second.identity !== first.identity) {
      throw new ControlPlaneLockError(
        'lock_tampered',
        'Arquivo de lock vazio do Control Plane mudou durante a reconferência; subida recusada sem mutação.',
      );
    }
    return await this.renameVerifiedAndPublish(cpDir, lockPath, tmpPath, first);
  }

  private async acquireStealGuard(
    cpDir: string,
  ): Promise<{ readonly path: string; readonly dev: number; readonly ino: number } | null> {
    const guardPath = join(cpDir, `.${LOCK_FILE_NAME}.steal`);
    const tryCreate = async (): Promise<{ readonly dev: number; readonly ino: number } | null> => {
      let handle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        handle = await open(guardPath, 'wx', 0o600);
        await handle.writeFile(JSON.stringify({ pid: process.pid }) + '\n', 'utf8');
        await handle.sync();
        const stats = await handle.stat();
        await handle.close();
        handle = undefined;
        return { dev: stats.dev, ino: stats.ino };
      } catch (error) {
        if (handle) await handle.close().catch(() => undefined);
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
        return null;
      }
    };
    const created = await tryCreate();
    if (created) return { path: guardPath, ...created };
    // Guarda já existe: só limpa se pertencer comprovadamente a um PID morto (ESRCH),
    // conferindo a identidade (dev/ino) lida antes do rename — um concorrente que
    // recrie a guarda entre a leitura e o rename nunca tem a guarda viva removida (C9-04).
    try {
      const before = await lstat(guardPath);
      const raw = await readFile(guardPath, 'utf8');
      const parsed = JSON.parse(raw) as { pid?: unknown };
      if (typeof parsed.pid === 'number' && Number.isSafeInteger(parsed.pid) && parsed.pid > 0
        && parsed.pid !== process.pid && this.#probeDead(parsed.pid)) {
        const deadPath = join(cpDir, `.${LOCK_FILE_NAME}.steal.dead.${randomUUID()}`);
        let renamed = true;
        await rename(guardPath, deadPath).catch(() => { renamed = false; });
        if (!renamed) return null;
        let moved;
        try {
          moved = await lstat(deadPath);
        } catch {
          return null;
        }
        if (moved.dev !== before.dev || moved.ino !== before.ino) {
          await link(deadPath, guardPath).catch(() => undefined);
          await rm(deadPath, { force: true }).catch(() => undefined);
          return null;
        }
        await rm(deadPath, { force: true }).catch(() => undefined);
        const recreated = await tryCreate();
        if (recreated) return { path: guardPath, ...recreated };
      }
    } catch {
      // Outro contendente ainda está gravando ou já removeu a guarda.
    }
    return null;
  }

  private async renameVerifiedAndPublish(
    cpDir: string,
    lockPath: string,
    tmpPath: string,
    expected: InspectedLock,
  ): Promise<boolean> {
    // Serializa o roubo de órfão entre contendentes concorrentes: evita que um perdedor
    // mova via `rename` o lock recém-publicado pelo vencedor durante a janela de `confirmPublished`.
    const guard = await this.acquireStealGuard(cpDir);
    if (!guard) return false;
    const guardPath = guard.path;
    try {
      let current;
      try {
        current = await lstat(lockPath);
      } catch {
        return false;
      }
      if (current.dev !== expected.dev || current.ino !== expected.ino) {
        return false;
      }
      const stalePath = join(cpDir, `.${LOCK_FILE_NAME}.stale.${randomUUID()}`);
      try {
        await rename(lockPath, stalePath);
      } catch {
        return false;
      }
      let moved;
      try {
        moved = await lstat(stalePath);
      } catch {
        return false;
      }
      if (moved.dev !== expected.dev || moved.ino !== expected.ino) {
        try {
          await link(stalePath, lockPath);
          await rm(stalePath, { force: true });
        } catch {
          // Best-effort: restauração impossível não libera esta instância.
        }
        return false;
      }
      try {
        await link(tmpPath, lockPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          await rm(stalePath, { force: true }).catch(() => undefined);
          return false;
        }
        try {
          await link(stalePath, lockPath);
          await rm(stalePath, { force: true });
        } catch {
          await rm(stalePath, { force: true }).catch(() => undefined);
        }
        throw new ControlPlaneLockError(
          'lock_io_error',
          'Não foi possível publicar o lock de processo do Control Plane após recuperar o órfão.',
        );
      }
      await rm(stalePath, { force: true }).catch(() => undefined);
      return true;
    } finally {
      // Só remove a guarda se ela ainda for a nossa (mesma identidade publicada).
      try {
        const current = await lstat(guardPath);
        if (current.dev === guard.dev && current.ino === guard.ino) {
          await rm(guardPath, { force: true });
        }
      } catch {
        // Guarda já removida por outro caminho: nada a fazer.
      }
    }
  }
}

export interface ControlPlaneCoreOptions {
  readonly lock?: ControlPlaneProcessLockOptions;
  readonly leases?: Omit<LeaseStoreOptions, 'processLock'>;
  readonly ringSize?: number;
}

export interface ControlPlaneCore {
  readonly lock: ControlPlaneProcessLock;
  readonly leases: ControlPlaneLeaseStore;
  readonly events: EventJournal;
  readonly relay: StreamRelay;
  readonly close: () => Promise<void>;
}

/**
 * Pré-condição da Fase 3 (ADR-0052 §1): adquire o lock de processo como primeira ação,
 * antes de abrir `ControlPlaneLeaseStore`, `EventJournal` ou cunhar um `epoch` servível
 * em `StreamRelay`. Não abre porta nem inicia servidor HTTP.
 */
export async function openControlPlaneCore(
  stateDirectory: string,
  options: ControlPlaneCoreOptions = {},
): Promise<ControlPlaneCore> {
  const lock = await ControlPlaneProcessLock.acquire(stateDirectory, options.lock);
  try {
    const leases = await ControlPlaneLeaseStore.open(stateDirectory, {
      ...options.leases,
      processLock: lock,
    });
    const events = await EventJournal.open(stateDirectory, { processLock: lock });
    const relay = new StreamRelay(options.ringSize ?? DEFAULT_RING_EVENTS);
    return Object.freeze({
      lock,
      leases,
      events,
      relay,
      close: async () => {
        await lock.release();
      },
    });
  } catch (error) {
    await lock.release().catch(() => undefined);
    throw error;
  }
}
