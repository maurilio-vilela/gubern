import { randomUUID } from 'node:crypto';
import { lstat, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DurableRoutineRegistry } from './routine-registry.js';
import { RoutineEngine, type TickReport } from './routine-engine.js';

/**
 * Laço de disparo das rotinas dentro do supervisor local (docs/57 §12).
 *
 * O supervisor de backoff (docs/41) já tem processo único por estado, lock de vida, parada graciosa
 * e intervalo. Este módulo pega carona no gancho `onTick` dele: a cada tick do supervisor roda um tick
 * do motor de rotinas. Não muda nenhuma decisão de backoff.
 *
 * Falha de um tick de rotinas não derruba o supervisor (mesmo padrão `failed-closed` do backoff): é
 * contada no status com o horário, e o próximo tick tenta de novo a partir do ledger. O motor é
 * idempotente (chave de execução por horário, tarefa com id determinístico), então repetir é seguro.
 *
 * O status é metadata-only: contagens e horários, nunca objetivo de tarefa, texto de erro ou caminho.
 */

const STATUS_FILE = 'routine-ticker-status.json';
const MAX_STATUS_BYTES = 16 * 1024;

export interface RoutineTickerStatus {
  readonly last_tick_at: string | null;
  readonly tick_count: number;
  readonly fired: number;
  readonly skipped: number;
  readonly finished: number;
  readonly paused: number;
  readonly failures: number;
  readonly last_failure_at: string | null;
}

const EMPTY: RoutineTickerStatus = {
  last_tick_at: null, tick_count: 0, fired: 0, skipped: 0, finished: 0, paused: 0, failures: 0, last_failure_at: null,
};

const COUNTERS = ['tick_count', 'fired', 'skipped', 'finished', 'paused', 'failures'] as const;

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;
}

/** Status validado; ausente ou inválido devolve zeros (é observabilidade, não fonte de verdade). */
export async function readRoutineTickerStatus(stateDirectory: string): Promise<RoutineTickerStatus> {
  try {
    const path = join(stateDirectory, STATUS_FILE);
    const info = await lstat(path);
    if (!info.isFile() || info.size > MAX_STATUS_BYTES) return EMPTY;
    const value = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    if (typeof value !== 'object' || value === null) return EMPTY;
    for (const key of COUNTERS) if (!Number.isSafeInteger(value[key]) || (value[key] as number) < 0) return EMPTY;
    for (const key of ['last_tick_at', 'last_failure_at']) if (value[key] !== null && !isTimestamp(value[key])) return EMPTY;
    const status = {} as Record<string, unknown>;
    for (const key of Object.keys(EMPTY)) status[key] = value[key];
    return status as unknown as RoutineTickerStatus;
  } catch {
    // Observabilidade apenas: qualquer leitura impossível (ausente, corrompida, sem permissão)
    // devolve zeros — nunca erro cru nem caminho do host para quem exibe o status.
    return EMPTY;
  }
}

async function writeStatus(stateDirectory: string, status: RoutineTickerStatus): Promise<void> {
  const root = await realpath(stateDirectory);
  const temporary = join(root, '.' + STATUS_FILE + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(status, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, join(root, STATUS_FILE));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export interface RoutineTickerOptions {
  readonly stateDirectory: string;
  readonly now?: () => Date;
}

export class RoutineTicker {
  readonly #stateDirectory: string;
  readonly #now: () => Date;
  #engine: RoutineEngine | null = null;
  #chain: Promise<unknown> = Promise.resolve();

  public constructor(options: RoutineTickerOptions) {
    this.#stateDirectory = options.stateDirectory;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * Ticks da mesma instância são serializados: chamadas concorrentes rodam uma após a outra,
   * sem recontar o mesmo disparo nem perder contadores por leitura/escrita entrelaçadas.
   * Instâncias/processos distintos seguem protegidos no disparo pela idempotência do motor.
   */
  public tick(): Promise<TickReport | null> {
    const run = () => this.#tickOnce();
    const result = this.#chain.then(run, run);
    this.#chain = result.then(() => undefined, () => undefined);
    return result;
  }

  /** Um tick: devolve o relatório, ou `null` se falhou (a falha fica só contada no status). */
  async #tickOnce(): Promise<TickReport | null> {
    const at = this.#now();
    // Relógio impossível é erro do chamador: falha fechada e estável antes de qualquer
    // disparo ou escrita — nunca `RangeError`/`TypeError` cru escapando do ticker.
    if (!(at instanceof Date) || !Number.isFinite(at.getTime())) throw new Error('Instante inválido.');
    let report: TickReport | null = null;
    try {
      // Registro aberto uma vez e mantido: cada tick do motor faz `sync()` incremental no ledger.
      this.#engine ??= new RoutineEngine(await DurableRoutineRegistry.open(this.#stateDirectory, { now: this.#now }));
      report = await this.#engine.tick(at);
    } catch {
      // Registro pode ter ficado com estado parcial: reabre do ledger no próximo tick.
      this.#engine = null;
    }
    // Contadores são lidos frescos do arquivo (outra instância pode ter escrito entre ticks);
    // o status é metadado de observabilidade — o ledger é a fonte da verdade do disparo.
    const status = await readRoutineTickerStatus(this.#stateDirectory);
    const next: RoutineTickerStatus = report
      ? {
        ...status,
        last_tick_at: at.toISOString(),
        tick_count: status.tick_count + 1,
        fired: status.fired + report.fired.length,
        skipped: status.skipped + report.skipped.length,
        finished: status.finished + report.finished.length,
        paused: status.paused + report.paused.length,
      }
      : { ...status, last_tick_at: at.toISOString(), tick_count: status.tick_count + 1, failures: status.failures + 1, last_failure_at: at.toISOString() };
    try {
      await writeStatus(this.#stateDirectory, next);
    } catch {
      // Persistência do status falhou (ex.: diretório ainda ausente): não derruba quem chamou
      // nem perde o relatório — o disparo já está no ledger e o próximo tick tenta de novo.
      this.#engine = null;
    }
    return report;
  }
}
