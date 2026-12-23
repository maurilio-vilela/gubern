import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { appendFile, link, lstat, open, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import { verifyEventLedger, type LedgerVerification } from './event-ledger.js';
import { automaticRetryDelaySeconds, type RuntimeAutoRetryResult } from './runtime-adapter.js';
import {
  countAutomaticAttempts,
  listRuntimeSessionRecords,
  resolveRuntimeAttemptChain,
  type DurableRuntimeSessionRecord,
  type RuntimeSessionRecord,
} from './runtime-session.js';
import {
  loadRunnerProfiles,
  normalizedAutomaticRetryPolicy,
  type AutomaticRetryPolicy,
  type RunnerProfile,
} from './sandbox-runner.js';

/**
 * Supervisor local de vencimento de backoff (docs/41 §4, ADR-0031).
 *
 * Observador-disparador: enumera pontas `interrupted` de cadeias v2 com
 * política automática válida e, somente quando o backoff derivado da
 * ADR-0030 vence, delega a criação sincronicamente ao núcleo existente de
 * `runtime auto-retry`. O tick não inventa elegibilidade, orçamento,
 * vencimento, término nem aceitação de efeitos `unknown`; a única escrita
 * possível é a sessão criada pelo caminho delegado, e a auditoria própria
 * do supervisor é um log local metadata-only fora do Event Ledger.
 */

export const SUPERVISOR_TICK_INTERVAL_MS = 30_000;
/** Teto do log local do supervisor antes da rotação para um único arquivo .1 (docs/41 §4.5). */
export const SUPERVISOR_LOG_MAX_BYTES = 1_048_576;

const SUPERVISOR_LOCK_FILE = 'runtime-backoff-supervisor.lock';
// AUTO-41: reconferências da janela `link(tmp, lock) -> rm(tmp)` do lock de
// vida (padrão `transient_link` do control-plane-lock); persistindo nlink>1
// após as tentativas, a leitura segue recusando fail-closed sem mutação.
const SUPERVISOR_LOCK_TRANSIENT_LINK_ATTEMPTS = 4;
const SUPERVISOR_LOCK_TRANSIENT_LINK_MS = 20;
const SUPERVISOR_STATUS_FILE = 'runtime-backoff-supervisor.json';
const SUPERVISOR_LOG_FILE = 'runtime-backoff-supervisor.log';
const MAX_SUPERVISOR_LOCK_BYTES = 4 * 1024;
const MAX_SUPERVISOR_STATUS_BYTES = 16 * 1024;
const SUPERVISOR_STALE_LOCK_ATTEMPTS = 3;
const SUPERVISOR_STOP_POLL_MS = 100;

/** Desfechos observados pelo tick (docs/41 §4.5). */
export type SupervisorOutcome = 'created' | 'replay' | 'not-due' | 'exhausted' | 'failed-closed';

const SUPERVISOR_OUTCOMES: readonly SupervisorOutcome[] = ['created', 'replay', 'not-due', 'exhausted', 'failed-closed'];

/** Ocorrência metadata-only do log do supervisor: nunca prompt, path de host, credencial ou conteúdo de journal. */
export interface SupervisorLogEntry {
  readonly tick_at: string;
  readonly dispatch_id: string | null;
  readonly session_id: string | null;
  readonly outcome: SupervisorOutcome;
  readonly created_session_id?: string;
  readonly automatic_attempt_number?: number;
}

/** Estado do processo supervisor; fala apenas do próprio supervisor, nunca de workers/sessões/efeitos. */
export interface RuntimeBackoffSupervisorStatus {
  readonly running: boolean;
  readonly pid: number | null;
  readonly started_at: string | null;
  readonly last_tick_at: string | null;
  readonly tick_count: number;
  readonly outcomes: Record<SupervisorOutcome, number>;
}

/** Resumo de um tick: entradas registradas no log e se o tick terminou por parada graciosa. */
export interface SupervisorTickSummary {
  readonly tick_at: string;
  readonly entries: readonly SupervisorLogEntry[];
  readonly stopped: boolean;
  readonly failed_closed_global: boolean;
}

export interface RuntimeBackoffSupervisorDeps {
  readonly stateDirectory: string;
  /** Criação automática existente (`runtime auto-retry`): recebe a ponta candidata e revalida tudo sob lock. */
  readonly delegate: (previous: DurableRuntimeSessionRecord) => Promise<RuntimeAutoRetryResult>;
  /** Epoch ms; default Date.now. Nunca prova término: só decide devido/não devido. */
  readonly now?: () => number;
  readonly listRecords?: () => Promise<readonly RuntimeSessionRecord[]>;
  readonly loadProfiles?: () => Promise<readonly RunnerProfile[]>;
  readonly verifyLedger?: () => Promise<LedgerVerification>;
  readonly shouldStop?: () => boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly signal?: AbortSignal;
  /** Gancho opcional pós-tick (usado pelo ciclo de vida para persistir status). */
  readonly onTick?: (summary: SupervisorTickSummary) => void | Promise<void>;
  /**
   * Fase opcional do ADR-0048 (Etapa 2): despacho automático de filhas de delegação aprovadas.
   * Desligada por padrão (undefined); quando fornecida, executa no fim de ticks saudáveis sem
   * alterar o ciclo de backoff/rotinas e falha fechada em caso de erro.
   */
  readonly delegationAutoDispatch?: (stopRequested: () => boolean) => Promise<void>;
}

interface Candidate {
  readonly tip: DurableRuntimeSessionRecord;
  readonly chain: readonly DurableRuntimeSessionRecord[];
  readonly policy: AutomaticRetryPolicy;
  readonly ordinal: number;
  readonly automaticAttempts: number;
  readonly dueMs: number;
  readonly recoveredMs: number;
  readonly exhausted: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Forma exata de `toISOString()` — a única que os escritores do supervisor produzem (Frente 85). */
function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function zeroOutcomes(): Record<SupervisorOutcome, number> {
  return { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 };
}

const SUPERVISOR_DEPS_MESSAGE = 'Dependências do supervisor são inválidas.';
const SUPERVISOR_CLOCK_MESSAGE = 'Relógio do supervisor é inválido.';
const SUPERVISOR_STATE_DIR_MESSAGE = 'Diretório de estado do supervisor é inválido.';
const SUPERVISOR_STATE_DIR_UNRESOLVED_MESSAGE = 'Diretório de estado do supervisor não pôde ser resolvido.';

/** Diretório de estado exige string não vazia exata (sem coerção) — erro estável PT, nunca TypeError cru (C7-03). */
function assertSupervisorStateDirectory(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(SUPERVISOR_STATE_DIR_MESSAGE);
  }
  return value;
}

function isValidClockMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Dependências estruturalmente impossíveis recusadas no construtor, antes de qualquer efeito (C7-03). */
function validateSupervisorDeps(deps: unknown): RuntimeBackoffSupervisorDeps {
  if (!isRecord(deps)
    || typeof deps.stateDirectory !== 'string' || deps.stateDirectory.length === 0
    || typeof deps.delegate !== 'function'
    || (deps.now !== undefined && typeof deps.now !== 'function')
    || (deps.listRecords !== undefined && typeof deps.listRecords !== 'function')
    || (deps.loadProfiles !== undefined && typeof deps.loadProfiles !== 'function')
    || (deps.verifyLedger !== undefined && typeof deps.verifyLedger !== 'function')
    || (deps.shouldStop !== undefined && typeof deps.shouldStop !== 'function')
    || (deps.sleep !== undefined && typeof deps.sleep !== 'function')
    || (deps.onTick !== undefined && typeof deps.onTick !== 'function')
    || (deps.signal !== undefined && (!isRecord(deps.signal)
      || typeof deps.signal.addEventListener !== 'function'
      || typeof deps.signal.aborted !== 'boolean'))) {
    throw new Error(SUPERVISOR_DEPS_MESSAGE);
  }
  return deps as unknown as RuntimeBackoffSupervisorDeps;
}

/** Coleção densa de objetos exigida na enumeração global; qualquer buraco/não-objeto falha fechado (C7-03). */
function assertDenseRecordCollection(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new Error('Coleção do supervisor é inválida.');
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index) || !isRecord(value[index])) {
      throw new Error('Coleção do supervisor é inválida.');
    }
  }
  return value as readonly Record<string, unknown>[];
}

/**
 * Resultado do delegado conferido antes de contar/logar: conjunto fechado de
 * desfechos do núcleo de retry e, para `attempt`, handle com session_id
 * string não vazia e `replayed` booleano exato. Forjado vira `failed-closed`.
 */
function validateDelegateResult(result: unknown): RuntimeAutoRetryResult | null {
  if (!isRecord(result)) return null;
  if (result.outcome === 'attempt') {
    const handle = result.handle;
    if (!isRecord(handle) || typeof handle.session_id !== 'string' || handle.session_id.length === 0
      || typeof handle.replayed !== 'boolean') {
      return null;
    }
    return result as unknown as RuntimeAutoRetryResult;
  }
  if (result.outcome === 'not-due' || result.outcome === 'exhausted') {
    return isRecord(result.previous) ? result as unknown as RuntimeAutoRetryResult : null;
  }
  return null;
}

/** Overrides de snapshot: mesma consistência do status persistido, sem coerção (C7-03). */
function validateSnapshotOverrides(value: unknown): { readonly running: boolean; readonly pid: number | null; readonly started_at: string | null } {
  if (!isRecord(value) || typeof value.running !== 'boolean'
    || (value.pid !== null && (!Number.isSafeInteger(value.pid) || (value.pid as number) < 1))
    || (value.running && value.pid === null) || (!value.running && value.pid !== null)
    || (value.started_at !== null && !isCanonicalTimestamp(value.started_at))) {
    throw new Error('Snapshot do supervisor é inválido.');
  }
  return value as { readonly running: boolean; readonly pid: number | null; readonly started_at: string | null };
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

interface SupervisorLifeLock {
  readonly pid: number;
  readonly started_at: string;
}

function parseSupervisorLifeLock(value: unknown): SupervisorLifeLock {
  if (!isRecord(value) || Object.keys(value).length !== 2
    || !Object.hasOwn(value, 'pid') || !Object.hasOwn(value, 'started_at')
    || !Number.isSafeInteger(value.pid) || (value.pid as number) < 1
    || !isCanonicalTimestamp(value.started_at)) {
    throw new Error('Conteúdo do lock do supervisor é inválido.');
  }
  return { pid: value.pid as number, started_at: value.started_at as string };
}

/**
 * Lê o lock de vida do supervisor do estado; lança quando ausente, ilegível, linkado ou com formato inválido.
 * AUTO-41: quando `nlink > 1` é a única anomalia, pode ser a micro-janela
 * legítima entre o `link(tmp, lock)` e o `rm(tmp)` de um vencedor ainda
 * publicando; reconfere após espera curta (padrão `transient_link` do
 * control-plane-lock e a janela do local-record-transaction) em vez de
 * classificar o payload válido recém-publicado como ilegível. Persistindo
 * `nlink > 1` (hardlink forjado), lança as mesmas mensagens fail-closed
 * sem mutação alguma — nenhum desfecho vira fail-open.
 */
async function readSupervisorLifeLock(stateRoot: string): Promise<SupervisorLifeLock> {
  const lockPath = join(stateRoot, SUPERVISOR_LOCK_FILE);
  for (let attempt = 0; ; attempt += 1) {
    const info = await lstat(lockPath);
    if (!info.isFile() || info.isSymbolicLink()
      || info.size > MAX_SUPERVISOR_LOCK_BYTES || (info.mode & 0o077) !== 0) {
      throw new Error('Lock do supervisor inválido ou com permissões amplas.');
    }
    if (info.nlink !== 1) {
      if (attempt >= SUPERVISOR_LOCK_TRANSIENT_LINK_ATTEMPTS) {
        throw new Error('Lock do supervisor inválido ou com permissões amplas.');
      }
      await delaySupervisorLock(SUPERVISOR_LOCK_TRANSIENT_LINK_MS);
      continue;
    }
    const handle = await open(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    let content = '';
    let transientLink = false;
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino
        || opened.size > MAX_SUPERVISOR_LOCK_BYTES || (opened.mode & 0o077) !== 0) {
        throw new Error('Lock do supervisor mudou durante a leitura.');
      }
      if (opened.nlink !== 1) {
        transientLink = true;
      } else {
        content = await handle.readFile('utf8');
      }
    } finally {
      await handle.close();
    }
    if (transientLink) {
      if (attempt >= SUPERVISOR_LOCK_TRANSIENT_LINK_ATTEMPTS) {
        throw new Error('Lock do supervisor mudou durante a leitura.');
      }
      await delaySupervisorLock(SUPERVISOR_LOCK_TRANSIENT_LINK_MS);
      continue;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(content); }
    catch { throw new Error('Lock do supervisor contém JSON inválido.'); }
    // Ida-e-volta canônica do escritor compacto (Frente 85, padrão da Frente 84):
    // fecha chaves duplicadas, espaçamento e escapes não-canônicos.
    if (JSON.stringify(parsed) !== content.trim()) {
      throw new Error('Lock do supervisor não está na forma canônica do escritor.');
    }
    return parseSupervisorLifeLock(parsed);
  }
}

function parseSupervisorStatus(value: unknown): RuntimeBackoffSupervisorStatus {
  const keys = ['running', 'pid', 'started_at', 'last_tick_at', 'tick_count', 'outcomes'];
  if (!isRecord(value) || Object.keys(value).length !== keys.length
    || keys.some((key) => !Object.hasOwn(value, key))
    || typeof value.running !== 'boolean'
    || (value.pid !== null && (!Number.isSafeInteger(value.pid) || (value.pid as number) < 1))
    || (value.running && value.pid === null) || (!value.running && value.pid !== null)
    || (value.started_at !== null && !isCanonicalTimestamp(value.started_at))
    || (value.last_tick_at !== null && !isCanonicalTimestamp(value.last_tick_at))
    || !Number.isSafeInteger(value.tick_count) || (value.tick_count as number) < 0
    || !isRecord(value.outcomes)) {
    throw new Error('Status do supervisor é inválido.');
  }
  const outcomes = zeroOutcomes();
  for (const outcome of SUPERVISOR_OUTCOMES) {
    const count: unknown = (value.outcomes as Record<string, unknown>)[outcome];
    if (!Number.isSafeInteger(count) || (count as number) < 0) {
      throw new Error('Contagem de desfechos do supervisor é inválida.');
    }
    outcomes[outcome] = count as number;
  }
  if (Object.keys(value.outcomes).length !== SUPERVISOR_OUTCOMES.length) {
    throw new Error('Contagem de desfechos do supervisor é inválida.');
  }
  return {
    running: value.running,
    pid: value.pid as number | null,
    started_at: value.started_at as string | null,
    last_tick_at: value.last_tick_at as string | null,
    tick_count: value.tick_count as number,
    outcomes,
  };
}

/**
 * Classe do observador-disparador. O tick re-deriva tudo dos registros
 * persistidos; nenhuma contagem, fila ou cursor próprio é autoridade.
 */
export class RuntimeBackoffSupervisor {
  private readonly stateDirectory: string;
  private readonly delegate: (previous: DurableRuntimeSessionRecord) => Promise<RuntimeAutoRetryResult>;
  private readonly now: () => number;
  private readonly listRecords: () => Promise<readonly RuntimeSessionRecord[]>;
  private readonly loadProfiles: () => Promise<readonly RunnerProfile[]>;
  private readonly verifyLedger: () => Promise<LedgerVerification>;
  private readonly shouldStop: () => boolean;
  private readonly signal: AbortSignal | undefined;
  private readonly sleep: ((ms: number) => Promise<void>) | undefined;
  private readonly onTick: ((summary: SupervisorTickSummary) => void | Promise<void>) | undefined;
  private readonly delegationAutoDispatch: ((stopRequested: () => boolean) => Promise<void>) | undefined;

  private readonly stopPromise: Promise<void>;
  private resolveStop: () => void = () => undefined;
  private stopRequested = false;

  private tickCount = 0;
  private lastTickAt: string | null = null;
  private readonly outcomes = zeroOutcomes();
  private rootPromise?: Promise<string>;
  private tickChain: Promise<void> = Promise.resolve();

  constructor(deps: RuntimeBackoffSupervisorDeps) {
    validateSupervisorDeps(deps);
    this.stateDirectory = deps.stateDirectory;
    this.delegate = deps.delegate;
    this.now = deps.now ?? Date.now;
    this.listRecords = deps.listRecords ?? (() => listRuntimeSessionRecords(deps.stateDirectory));
    this.loadProfiles = deps.loadProfiles ?? (() => loadRunnerProfiles(deps.stateDirectory));
    this.verifyLedger = deps.verifyLedger ?? (() => verifyEventLedger(deps.stateDirectory));
    this.shouldStop = deps.shouldStop ?? (() => false);
    this.signal = deps.signal;
    this.sleep = deps.sleep;
    this.onTick = deps.onTick;
    this.delegationAutoDispatch = deps.delegationAutoDispatch;
    this.stopPromise = new Promise<void>((resolve) => { this.resolveStop = resolve; });
    deps.signal?.addEventListener('abort', () => this.stop(), { once: true });
  }

  private async stateRoot(): Promise<string> {
    this.rootPromise ??= realpath(this.stateDirectory).catch(() => {
      throw new Error(SUPERVISOR_STATE_DIR_UNRESOLVED_MESSAGE);
    });
    return this.rootPromise;
  }

  private nowMsChecked(): number {
    const value = this.now();
    if (!isValidClockMs(value)) {
      throw new Error(SUPERVISOR_CLOCK_MESSAGE);
    }
    return value;
  }

  private isStopRequested(): boolean {
    if (this.stopRequested || this.signal?.aborted === true) return true;
    try {
      return this.shouldStop() === true;
    } catch {
      // Predicado de parada quebrado é parada pedida (fail-closed), nunca erro cru.
      return true;
    }
  }

  /** Marca parada graciosa; o tick em curso termina e o loop sai entre ticks/criações. */
  stop(): void {
    this.stopRequested = true;
    this.resolveStop();
  }

  /** Snapshot metadata-only do próprio supervisor (nunca de workers/sessões/efeitos). */
  getSnapshot(overrides: { readonly running: boolean; readonly pid: number | null; readonly started_at: string | null }): RuntimeBackoffSupervisorStatus {
    const valid = validateSnapshotOverrides(overrides);
    return {
      running: valid.running,
      pid: valid.pid,
      started_at: valid.started_at,
      last_tick_at: this.lastTickAt,
      tick_count: this.tickCount,
      outcomes: { ...this.outcomes },
    };
  }

  private async appendEntry(entry: SupervisorLogEntry): Promise<void> {
    const root = await this.stateRoot();
    const logPath = join(root, SUPERVISOR_LOG_FILE);
    try {
      const info = await lstat(logPath);
      if (info.isFile() && info.size > SUPERVISOR_LOG_MAX_BYTES) {
        await rename(logPath, logPath + '.1');
        await syncDirectory(root);
      }
    } catch { /* log ainda não existe ou não pôde ser inspecionado; a escrita abaixo decide */ }
    try {
      await appendFile(logPath, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
    } catch {
      throw new Error('Log do supervisor não pôde ser gravado.');
    }
  }

  private countOutcome(outcome: SupervisorOutcome): void {
    this.outcomes[outcome] += 1;
  }

  private async logOutcome(
    tickAt: string,
    dispatchId: string | null,
    sessionId: string | null,
    outcome: SupervisorOutcome,
    extras: { readonly createdSessionId?: string; readonly automaticAttemptNumber?: number } = {},
  ): Promise<SupervisorLogEntry> {
    const entry: SupervisorLogEntry = {
      tick_at: tickAt,
      dispatch_id: dispatchId,
      session_id: sessionId,
      outcome,
      ...(extras.createdSessionId === undefined ? {} : { created_session_id: extras.createdSessionId }),
      ...(extras.automaticAttemptNumber === undefined ? {} : { automatic_attempt_number: extras.automaticAttemptNumber }),
    };
    await this.appendEntry(entry);
    this.countOutcome(outcome);
    return entry;
  }

  /**
   * Um tick: enumeração somente leitura, vencimento derivado e, se devido,
   * delegação síncrona em sequência. Nunca appenda ao Event Ledger.
   */
  async tickOnce(): Promise<SupervisorTickSummary> {
    // Ticks concorrentes na mesma instância são serializados: o segundo só
    // enumera depois que o primeiro termina, sem redisparar a mesma ponta
    // nem recontar desfechos (C7-03).
    const run = this.tickChain.then(() => this.tickOnceInner());
    this.tickChain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async tickOnceInner(): Promise<SupervisorTickSummary> {
    const tickAt = new Date(this.nowMsChecked()).toISOString();
    if (this.isStopRequested()) {
      return { tick_at: tickAt, entries: [], stopped: true, failed_closed_global: false };
    }
    this.tickCount += 1;
    this.lastTickAt = tickAt;

    const entries: SupervisorLogEntry[] = [];

    // (a) Fail-closed global: enumeração, ledger e registry precisam estar íntegros.
    let records: readonly RuntimeSessionRecord[];
    let profiles: readonly RunnerProfile[];
    try {
      records = await this.listRecords();
      assertDenseRecordCollection(records);
      await this.verifyLedger();
      profiles = await this.loadProfiles();
      assertDenseRecordCollection(profiles);
    } catch {
      try {
        const entry = await this.logOutcome(tickAt, null, null, 'failed-closed');
        return { tick_at: tickAt, entries: [entry], stopped: false, failed_closed_global: true };
      } catch {
        // Log indisponível no caminho global: resumo fechado sem erro cru (C7-03).
        return { tick_at: tickAt, entries: [], stopped: false, failed_closed_global: true };
      }
    }

    // (b) Agrupa registros duráveis por dispatch e resolve a cadeia por dispatch (falha isolada não bloqueia os demais).
    const dispatchIds = new Set<string>();
    for (const record of records) {
      if (record.schema_version !== 1) dispatchIds.add(record.dispatch_id);
    }
    const chains = new Map<string, readonly DurableRuntimeSessionRecord[]>();
    for (const dispatchId of [...dispatchIds].sort()) {
      try {
        const chain = resolveRuntimeAttemptChain(records, dispatchId);
        if (chain) chains.set(dispatchId, chain);
      } catch {
        const latest = records
          .filter((record) => record.schema_version !== 1 && record.dispatch_id === dispatchId)
          .sort((left, right) => right.started_at.localeCompare(left.started_at))[0];
        entries.push(await this.logOutcome(tickAt, dispatchId, latest?.session_id ?? null, 'failed-closed'));
      }
    }

    // (c)-(e) Elegibilidade de ponta, perfil e política; candidatos recebem vencimento derivado.
    const candidates: Candidate[] = [];
    for (const [dispatchId, chain] of chains) {
      const tip = chain.at(-1)!;
      if (tip.schema_version !== 4 || tip.status !== 'interrupted') continue;
      const recoveredMs = Date.parse(tip.recovered_at ?? '');
      if (!Number.isFinite(recoveredMs) || tip.recovery_reason === undefined) {
        entries.push(await this.logOutcome(tickAt, dispatchId, tip.session_id, 'failed-closed'));
        continue;
      }
      const profile = profiles.find((item) => item.id === tip.profile_id);
      if (!profile || profile.protocol_version !== 2) {
        entries.push(await this.logOutcome(tickAt, dispatchId, tip.session_id, 'failed-closed'));
        continue;
      }
      let policy: AutomaticRetryPolicy | undefined;
      try {
        policy = normalizedAutomaticRetryPolicy(profile.automatic_retry);
      } catch {
        entries.push(await this.logOutcome(tickAt, dispatchId, tip.session_id, 'failed-closed'));
        continue;
      }
      if (!policy) continue;
      const automaticAttempts = countAutomaticAttempts(chain);
      const ordinal = automaticAttempts + 1;
      candidates.push({
        tip,
        chain,
        policy,
        ordinal,
        automaticAttempts,
        dueMs: recoveredMs + automaticRetryDelaySeconds(ordinal) * 1000,
        recoveredMs,
        exhausted: automaticAttempts >= policy.max_automatic_attempts,
      });
    }

    // (g) Ordem determinística: recovered_at asc, depois dispatch_id, depois session_id.
    candidates.sort((left, right) => left.recoveredMs - right.recoveredMs
      || left.tip.dispatch_id.localeCompare(right.tip.dispatch_id)
      || left.tip.session_id.localeCompare(right.tip.session_id));

    // (f)/(h) Processa em sequência; parada graciosa é observada antes de cada candidata (inclusive antes de delegar).
    const nowMs = this.nowMsChecked();
    let stopped = false;
    for (const candidate of candidates) {
      if (this.isStopRequested()) { stopped = true; break; }
      const { tip } = candidate;
      if (candidate.exhausted) {
        entries.push(await this.logOutcome(tickAt, tip.dispatch_id, tip.session_id, 'exhausted'));
        continue;
      }
      if (nowMs < candidate.dueMs) {
        entries.push(await this.logOutcome(tickAt, tip.dispatch_id, tip.session_id, 'not-due'));
        continue;
      }
      try {
        const result = validateDelegateResult(await this.delegate(tip));
        if (result === null) {
          entries.push(await this.logOutcome(tickAt, tip.dispatch_id, tip.session_id, 'failed-closed'));
        } else if (result.outcome === 'attempt') {
          entries.push(await this.logOutcome(tickAt, tip.dispatch_id, tip.session_id,
            result.handle.replayed ? 'replay' : 'created',
            {
              createdSessionId: result.handle.session_id,
              ...(result.handle.replayed ? {} : { automaticAttemptNumber: candidate.ordinal }),
            }));
        } else {
          entries.push(await this.logOutcome(tickAt, tip.dispatch_id, tip.session_id, result.outcome));
        }
      } catch {
        entries.push(await this.logOutcome(tickAt, tip.dispatch_id, tip.session_id, 'failed-closed'));
      }
    }
    if (!stopped && !this.isStopRequested() && this.delegationAutoDispatch) {
      try {
        await this.delegationAutoDispatch(() => this.isStopRequested());
      } catch {
        entries.push(await this.logOutcome(tickAt, null, null, 'failed-closed'));
      }
    }
    if (!stopped && this.isStopRequested()) stopped = true;
    return { tick_at: tickAt, entries, stopped, failed_closed_global: false };
  }

  /** Loop de ticks; o intervalo é parâmetro do observador, nunca do contrato de backoff. */
  async run(intervalMs: number = SUPERVISOR_TICK_INTERVAL_MS): Promise<void> {
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 0) {
      throw new Error('Intervalo do supervisor é inválido.');
    }
    for (;;) {
      const summary = await this.tickOnce();
      await this.onTick?.(summary);
      if (this.isStopRequested()) return;
      await this.waitInterval(intervalMs);
      if (this.isStopRequested()) return;
    }
  }

  private async waitInterval(intervalMs: number): Promise<void> {
    if (this.sleep) {
      await this.sleep(intervalMs);
      return;
    }
    // O timer precisa ser cancelado quando a parada vence a corrida: um
    // setTimeout referenciado pendente manteria o processo vivo até o fim
    // do intervalo mesmo depois que o loop já terminou graciosamente.
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, intervalMs); });
    await Promise.race([waited, this.stopPromise]);
    clearTimeout(timer);
  }
}

// AUTO-05 (mesmo protocolo do AUTO-01 no Event Ledger e da C7-17 na fila de
// tarefas): o lock nunca nasce vazio — o detentor grava o payload num
// temporário `<lock>.tmp.<uuid>` e o publica com `link` (atômico, EEXIST se
// já existe); um lock vazio só pode ser resíduo do escritor antigo morto
// entre o `wx` e a gravação do dono, e o contendente o rouba somente quando
// a identidade permanece estável por toda a grace de 250 ms e numa
// reconferência de 30 ms (rename verificado). Antes, o lock vazio caía no
// "ilegível ou inválido" eterno. Vazio instável, permissivo, symlink ou
// malformado não-vazio segue fail-closed sem mutação.
const SUPERVISOR_LOCK_EMPTY_GRACE_MS = 250;
const SUPERVISOR_LOCK_STABLE_MS = 30;

function delaySupervisorLock(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

type EmptySupervisorLockInspection =
  | { readonly kind: 'missing' }
  | { readonly kind: 'occupied' }
  | { readonly kind: 'empty'; readonly identity: string; readonly dev: number; readonly ino: number };

async function inspectEmptySupervisorLock(lockPath: string): Promise<EmptySupervisorLockInspection> {
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(lockPath);
  } catch {
    return { kind: 'missing' };
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size !== 0
    || (info.mode & 0o077) !== 0) {
    return { kind: 'occupied' };
  }
  return {
    kind: 'empty',
    identity: info.dev + ':' + info.ino + ':' + info.size + ':' + info.mtimeMs,
    dev: info.dev,
    ino: info.ino,
  };
}

// AUTO-05: rouba um lock vazio estável pelo rename verificado (espelha
// stealEmptyLedgerLock do AUTO-01).
async function stealEmptySupervisorLock(
  lockPath: string,
  first: Extract<EmptySupervisorLockInspection, { kind: 'empty' }>,
): Promise<boolean> {
  await delaySupervisorLock(SUPERVISOR_LOCK_STABLE_MS);
  const second = await inspectEmptySupervisorLock(lockPath);
  if (second.kind !== 'empty' || second.identity !== first.identity) return false;
  const stalePath = lockPath + '.stale.' + randomUUID();
  try { await rename(lockPath, stalePath); }
  catch { return false; }
  let moved: Awaited<ReturnType<typeof lstat>>;
  try { moved = await lstat(stalePath); }
  catch { return false; }
  if (moved.dev !== first.dev || moved.ino !== first.ino) {
    try { await link(stalePath, lockPath); await rm(stalePath, { force: true }); }
    catch { /* best effort: restauração impossível segue contendendo */ }
    return false;
  }
  await rm(stalePath, { force: true }).catch(() => undefined);
  return true;
}

/**
 * Adquire o lock de vida do supervisor (instância única por estado). Lock de
 * pid vivo falha fechado; lock obsoleto de pid morto comprovado (ESRCH) é
 * substituído — e somente o lock do próprio supervisor, nunca lock de worker.
 */
export async function acquireSupervisorLifeLock(
  stateDirectory: string,
  pid: number = process.pid,
): Promise<() => Promise<void>> {
  assertSupervisorStateDirectory(stateDirectory);
  if (!Number.isSafeInteger(pid) || pid < 1) {
    throw new Error('PID inválido para o lock de vida do supervisor.');
  }
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch {
    throw new Error(SUPERVISOR_STATE_DIR_UNRESOLVED_MESSAGE);
  }
  const lockPath = join(stateRoot, SUPERVISOR_LOCK_FILE);
  for (let attempt = 1; attempt <= SUPERVISOR_STALE_LOCK_ATTEMPTS; attempt += 1) {
    // AUTO-05: payload completo em temporário publicado via link (nunca
    // nasce vazio); EEXIST do link é a contenção classificada abaixo.
    const lock: SupervisorLifeLock = { pid, started_at: new Date().toISOString() };
    const tmpPath = lockPath + '.tmp.' + randomUUID();
    let tmpHandle: Awaited<ReturnType<typeof open>> | undefined;
    let contention = false;
    try {
      try {
        tmpHandle = await open(tmpPath, 'wx', 0o600);
      } catch {
        throw new Error('Lock de vida do supervisor não pôde ser adquirido.');
      }
      try {
        await tmpHandle.writeFile(JSON.stringify(lock) + '\n', 'utf8');
        await tmpHandle.sync();
      } catch {
        await tmpHandle.close().catch(() => undefined);
        await rm(tmpPath, { force: true }).catch(() => undefined);
        throw new Error('Lock de vida do supervisor não pôde ser gravado.');
      }
      await tmpHandle.close();
      tmpHandle = undefined;
      try {
        await link(tmpPath, lockPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw new Error('Lock de vida do supervisor não pôde ser adquirido.');
        }
        contention = true;
      }
      await rm(tmpPath, { force: true }).catch(() => undefined);
    } catch (error) {
      if (tmpHandle) await tmpHandle.close().catch(() => undefined);
      await rm(tmpPath, { force: true }).catch(() => undefined);
      throw error;
    }
    if (!contention) {
      await syncDirectory(stateRoot);
      let released = false;
      return async (): Promise<void> => {
        if (released) return;
        released = true;
        try {
          const owner = await readSupervisorLifeLock(stateRoot);
          if (owner.pid !== pid) return;
        } catch {
          return;
        }
        await rm(lockPath).catch(() => undefined);
        await syncDirectory(stateRoot).catch(() => undefined);
      };
    }
    // Contenção: dono válido vivo recusa; morto comprovado é substituído;
    // ilegível só é recuperável se for o resíduo vazio estável do escritor
    // antigo (AUTO-05); qualquer outro caso segue fail-closed sem remover.
    let owner: SupervisorLifeLock;
    try {
      owner = await readSupervisorLifeLock(stateRoot);
    } catch {
      const inspected = await inspectEmptySupervisorLock(lockPath);
      if (inspected.kind === 'missing') continue;
      if (inspected.kind === 'empty') {
        await delaySupervisorLock(SUPERVISOR_LOCK_EMPTY_GRACE_MS);
        const again = await inspectEmptySupervisorLock(lockPath);
        if (again.kind === 'empty' && again.identity === inspected.identity
          && await stealEmptySupervisorLock(lockPath, again)) {
          continue;
        }
        // Sumiu, trocou de identidade ou virou ocupado durante a grace: a
        // próxima tentativa republica ou classifica o dono atual, sempre
        // dentro do teto de tentativas; esgotado, falha fechado abaixo.
        continue;
      }
      throw new Error('Lock do supervisor ilegível ou inválido; falha fechada sem remover o lock.');
    }
    if (pidAlive(owner.pid)) {
      throw new Error('Já existe um supervisor em execução para este estado (pid ' + owner.pid
        + '); segunda instância falhou fechado.');
    }
    await rm(lockPath);
    await syncDirectory(stateRoot);
    continue;
  }
  throw new Error('Não foi possível adquirir o lock de vida do supervisor; falha fechada após tentativas com lock obsoleto.');
}

/** Escrita atômica do status metadata-only do supervisor (temp + rename + sync). */
export async function writeSupervisorStatus(
  stateDirectory: string,
  status: RuntimeBackoffSupervisorStatus,
): Promise<void> {
  assertSupervisorStateDirectory(stateDirectory);
  const parsedStatus = parseSupervisorStatus(status);
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch {
    throw new Error(SUPERVISOR_STATE_DIR_UNRESOLVED_MESSAGE);
  }
  const target = join(stateRoot, SUPERVISOR_STATUS_FILE);
  const temporary = join(stateRoot, '.' + SUPERVISOR_STATUS_FILE + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(parsedStatus, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(stateRoot);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Leitura validada do status: `running` só é verdadeiro com pid não-nulo,
 * igual ao pid do lock e vivo. Arquivo ausente/inválido devolve zeros
 * (com o pid do lock vivo, se houver).
 */
export async function readSupervisorStatus(stateDirectory: string): Promise<RuntimeBackoffSupervisorStatus> {
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) {
    return { running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0, outcomes: zeroOutcomes() };
  }
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch {
    // Estado ainda não criado: status zerado sem criar diretório (leitura).
    return { running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0, outcomes: zeroOutcomes() };
  }
  let fileStatus: RuntimeBackoffSupervisorStatus | undefined;
  try {
    const statusPath = join(stateRoot, SUPERVISOR_STATUS_FILE);
    const info = await lstat(statusPath);
    // Mesmo rigor estrutural do lock de vida (Frente 85): arquivo regular
    // único (nlink 1), sem permissões de grupo/outros, teto de tamanho.
    if (info.isFile() && !info.isSymbolicLink() && info.nlink === 1
      && info.size <= MAX_SUPERVISOR_STATUS_BYTES && (info.mode & 0o077) === 0) {
      const handle = await open(statusPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.nlink !== 1
          || opened.size > MAX_SUPERVISOR_STATUS_BYTES || (opened.mode & 0o077) !== 0) {
          throw new Error('Status do supervisor mudou durante a leitura.');
        }
        const content = await handle.readFile('utf8');
        const parsed: unknown = JSON.parse(content);
        // Ida-e-volta canônica do escritor pretty de `writeSupervisorStatus`:
        // fecha chaves duplicadas, formatação e escapes/números não-canônicos.
        if (JSON.stringify(parsed, null, 2) !== content.trimEnd()) {
          throw new Error('Status do supervisor não está na forma canônica do escritor.');
        }
        fileStatus = parseSupervisorStatus(parsed);
      } finally {
        await handle.close();
      }
    }
  } catch {
    fileStatus = undefined;
  }
  let lock: SupervisorLifeLock | undefined;
  try {
    lock = await readSupervisorLifeLock(stateRoot);
  } catch {
    lock = undefined;
  }
  const lockAlive = lock !== undefined && pidAlive(lock.pid);
  if (fileStatus === undefined) {
    return lockAlive
      ? { running: true, pid: lock!.pid, started_at: null, last_tick_at: null, tick_count: 0, outcomes: zeroOutcomes() }
      : { running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0, outcomes: zeroOutcomes() };
  }
  const running = fileStatus.running && fileStatus.pid !== null
    && lock !== undefined && lock.pid === fileStatus.pid && pidAlive(fileStatus.pid);
  return {
    running,
    pid: running ? fileStatus.pid : null,
    started_at: fileStatus.started_at,
    last_tick_at: fileStatus.last_tick_at,
    tick_count: fileStatus.tick_count,
    outcomes: fileStatus.outcomes,
  };
}

/**
 * Pede parada graciosa sinalizando apenas o próprio supervisor registrado no
 * lock de vida — nunca workers, nunca o processo que pede a parada.
 */
export async function requestSupervisorStop(stateDirectory: string): Promise<number> {
  assertSupervisorStateDirectory(stateDirectory);
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch {
    throw new Error('Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).');
  }
  let lock: SupervisorLifeLock;
  try {
    lock = await readSupervisorLifeLock(stateRoot);
  } catch {
    throw new Error('Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).');
  }
  if (!pidAlive(lock.pid)) {
    throw new Error('O supervisor registrado no lock (pid ' + lock.pid + ') já está morto; nada a sinalizar.');
  }
  if (lock.pid === process.pid) {
    throw new Error('O processo atual é o próprio supervisor; use a parada interna do loop.');
  }
  process.kill(lock.pid, 'SIGTERM');
  return lock.pid;
}

/** Aguarda o supervisor terminar (lock ausente ou pid do lock morto); false em timeout. */
export async function waitForSupervisorStop(stateDirectory: string, timeoutMs: number = 10_000): Promise<boolean> {
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
    throw new Error('Espera do supervisor é inválida.');
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let stateRoot: string;
    try {
      stateRoot = await realpath(stateDirectory);
    } catch {
      // Estado inexistente não tem supervisor em execução.
      return true;
    }
    let stopped: boolean;
    try {
      const lock = await readSupervisorLifeLock(stateRoot);
      stopped = !pidAlive(lock.pid);
    } catch {
      stopped = true;
    }
    if (stopped) return true;
    if (Date.now() >= deadline) return false;
    await new Promise<void>((resolve) => { setTimeout(resolve, SUPERVISOR_STOP_POLL_MS); });
  }
}

export interface SupervisorLoopOptions extends RuntimeBackoffSupervisorDeps {
  readonly intervalMs?: number;
  readonly onReady?: (pid: number) => void | Promise<void>;
}

/**
 * Ciclo de vida completo: lock de vida, status running, handlers de sinal
 * (SIGTERM/SIGINT → parada graciosa, uma vez, nunca repassados a workers),
 * loop de ticks com status persistido a cada tick e, ao final, status
 * encerrado preservando contagens e liberação do lock. Erro de aquisição
 * propaga sem registrar handlers.
 */
export async function runSupervisorLoop(options: SupervisorLoopOptions): Promise<void> {
  const { intervalMs, onReady, ...deps } = options;
  const pid = process.pid;
  const releaseLock = await acquireSupervisorLifeLock(deps.stateDirectory, pid);
  const startedAt = new Date().toISOString();
  const supervisor = new RuntimeBackoffSupervisor({
    ...deps,
    onTick: async (summary) => {
      await writeSupervisorStatus(deps.stateDirectory, supervisor.getSnapshot({ running: true, pid, started_at: startedAt }));
      await deps.onTick?.(summary);
    },
  });
  const signals: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];
  const handleSignal = (): void => { supervisor.stop(); };
  try {
    for (const signal of signals) process.on(signal, handleSignal);
    await writeSupervisorStatus(deps.stateDirectory, supervisor.getSnapshot({ running: true, pid, started_at: startedAt }));
    await onReady?.(pid);
    await supervisor.run(intervalMs);
  } finally {
    for (const signal of signals) process.removeListener(signal, handleSignal);
    await writeSupervisorStatus(deps.stateDirectory, supervisor.getSnapshot({ running: false, pid: null, started_at: startedAt }))
      .catch(() => undefined);
    await releaseLock().catch(() => undefined);
  }
}
