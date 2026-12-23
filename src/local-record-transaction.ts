import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { syncDirectory } from './durable-fs.js';
import { TASK_ENVELOPE_STATUSES, type TaskStatus } from './task-scheduler.js';

// C8-01 (ADR-0049 §2): journal de intenção write-ahead do par plano+ledger.
// Um arquivo por transação em `<state>/transactions/<tx_id>.json` (0600, sob
// diretório 0700), publicado atomicamente (temporário + fsync + link +
// fsync de diretório, ADR-0022) e lido com validação pura e estrita do
// esquema fechado v1. O journal é metadata-only: ids, par de estados,
// timestamps e hashes do plano — nunca o objetivo ou o contexto da tarefa.
// Protocolo ordenado (§3, C8-02) e recuperação determinística (§4, C8-03)
// vivem no consumidor transacional; a quarentena de journal corrompido
// (§4/§8.4, C8-04) mora aqui ao lado do registro: inspeção tolerante por
// arquivo e marcação por renomeação preservando os bytes — nunca aplicação,
// deleção nem reescrita de evidência.

export const TRANSACTION_INTENT_STATES = ['prepared', 'committed', 'aborted', 'quarantined'] as const;
export type TransactionIntentState = (typeof TRANSACTION_INTENT_STATES)[number];

export const MAX_TRANSACTION_INTENT_BYTES = 16 * 1024;
const MAX_PLAN_CONTENT_BYTES = 1024 * 1024;

const INTENT_KEYS = [
  'tx_id', 'kind', 'task_id', 'workspace_id', 'from', 'to', 'at',
  'idempotency_key', 'before_hash', 'after_hash', 'state', 'created_at',
] as const;
const INTENT_INPUT_KEYS = [
  'task_id', 'workspace_id', 'from', 'to', 'at', 'idempotency_key',
  'before_hash', 'after_hash', 'created_at',
] as const;

const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const TX_ID_PATTERN = /^tx_[0-9a-f]{64}$/;
const STATUSES = new Set<string>(TASK_ENVELOPE_STATUSES);
const STATE_SET = new Set<string>(TRANSACTION_INTENT_STATES);

export interface TaskTransitionIntentInput {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly from: TaskStatus;
  readonly to: TaskStatus;
  readonly at: string;
  readonly idempotency_key: string;
  readonly before_hash: string;
  readonly after_hash: string;
  readonly created_at: string;
}

export interface TaskTransitionIntent extends TaskTransitionIntentInput {
  readonly tx_id: string;
  readonly kind: 'task_transition';
  readonly state: TransactionIntentState;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(field: string): never {
  throw new Error('Intenção de transação inválida: campo ' + field + '.');
}

function hasExactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === allowed.length && keys.every((key) => allowed.includes(key));
}

function readStateDirectory(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    throw new Error('Diretório de estado inválido.');
  }
  return value;
}

function readTaskId(value: unknown): string {
  if (typeof value !== 'string' || !TASK_ID_PATTERN.test(value)) invalid('task_id');
  return value;
}

function readWorkspaceId(value: unknown): string {
  if (typeof value !== 'string' || !WORKSPACE_ID_PATTERN.test(value)) invalid('workspace_id');
  return value;
}

function readStatus(value: unknown, field: 'from' | 'to'): TaskStatus {
  if (typeof value !== 'string' || !STATUSES.has(value)) invalid(field);
  return value as TaskStatus;
}

function readCanonicalTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string') invalid(field);
  const time = Date.parse(value as string);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) invalid(field);
  return value as string;
}

function readIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value
    || value.length > 128 || /[\u0000-\u001f]/.test(value)) invalid(field);
  return value;
}

function readHash(value: unknown, field: string): string {
  if (typeof value !== 'string' || !HASH_PATTERN.test(value)) invalid(field);
  return value;
}

interface IntentTuple {
  readonly kind: 'task_transition';
  readonly task_id: string;
  readonly from: TaskStatus;
  readonly to: TaskStatus;
  readonly at: string;
  readonly idempotency_key: string;
}

function readTuple(value: Record<string, unknown>): IntentTuple {
  if (value.kind !== 'task_transition') invalid('kind');
  const from = readStatus(value.from, 'from');
  const to = readStatus(value.to, 'to');
  if (from === to) invalid('from/to');
  return {
    kind: 'task_transition',
    task_id: readTaskId(value.task_id),
    from,
    to,
    at: readCanonicalTimestamp(value.at, 'at'),
    idempotency_key: readIdentifier(value.idempotency_key, 'idempotency_key'),
  };
}

/**
 * Deriva o `tx_id` deterministamente da tupla `(kind, task_id, from, to, at,
 * idempotency_key)` do ADR-0049 §2: `tx_` + sha256 hex do JSON canônico da
 * tupla. Os hashes do plano não entram na derivação — mesmo `tx_id` com
 * hashes divergentes é conflito na publicação, nunca uma segunda intenção.
 */
export function deriveTaskTransitionTxId(value: unknown): string {
  if (!isRecord(value)) invalid('kind');
  const tuple = readTuple(value);
  const canonical = JSON.stringify([
    tuple.kind, tuple.task_id, tuple.from, tuple.to, tuple.at, tuple.idempotency_key,
  ]);
  return 'tx_' + createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function assertJsonValue(value: unknown, seen: Set<object>, depth: number): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Conteúdo do plano inválido para hash.');
    return;
  }
  if (typeof value !== 'object' || depth > 100) {
    throw new Error('Conteúdo do plano inválido para hash.');
  }
  if (seen.has(value)) throw new Error('Conteúdo do plano inválido para hash.');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) throw new Error('Conteúdo do plano inválido para hash.');
        assertJsonValue(value[index], seen, depth + 1);
      }
      return;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Conteúdo do plano inválido para hash.');
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new Error('Conteúdo do plano inválido para hash.');
    }
    for (const key of Object.keys(value)) {
      assertJsonValue((value as Record<string, unknown>)[key], seen, depth + 1);
    }
  } finally {
    seen.delete(value);
  }
}

/**
 * Hash do conteúdo canônico do arquivo de plano antes/depois da transição
 * (ADR-0049 §2): os mesmos bytes que `savePlanAtomically` grava —
 * `JSON.stringify(plan, null, 2) + '\n'` em UTF-8. Recusa, com erro estável
 * PT, qualquer valor que não seja JSON puro (circular, buraco, função,
 * bigint, número não-finito) ou que exceda o teto de bytes do plano.
 */
export function hashTaskPlanContent(plan: unknown): string {
  if (!isRecord(plan)) throw new Error('Conteúdo do plano inválido para hash.');
  assertJsonValue(plan, new Set(), 0);
  let serialized: string;
  try {
    serialized = JSON.stringify(plan, null, 2) + '\n';
  } catch {
    throw new Error('Conteúdo do plano inválido para hash.');
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PLAN_CONTENT_BYTES) {
    throw new Error('Conteúdo do plano inválido para hash: excede o limite de leitura.');
  }
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

/** Monta a intenção `prepared` a partir da entrada fechada do §2 (puro). */
export function buildTaskTransitionIntent(input: unknown): TaskTransitionIntent {
  if (!isRecord(input) || !hasExactKeys(input, INTENT_INPUT_KEYS)) invalid('esquema');
  const tuple = readTuple({ ...input, kind: 'task_transition' });
  const beforeHash = readHash(input.before_hash, 'before_hash');
  const afterHash = readHash(input.after_hash, 'after_hash');
  if (beforeHash === afterHash) invalid('before_hash/after_hash');
  return Object.freeze({
    tx_id: deriveTaskTransitionTxId(tuple),
    kind: tuple.kind,
    task_id: tuple.task_id,
    workspace_id: readWorkspaceId(input.workspace_id),
    from: tuple.from,
    to: tuple.to,
    at: tuple.at,
    idempotency_key: tuple.idempotency_key,
    before_hash: beforeHash,
    after_hash: afterHash,
    state: 'prepared' as const,
    created_at: readCanonicalTimestamp(input.created_at, 'created_at'),
  });
}

/**
 * Valida estritamente um registro de intenção já lido (puro, sem disco):
 * esquema fechado de 12 campos, tipos/formatos exatos sem coerção, estados
 * do conjunto fechado e `tx_id` conferindo com a derivação da tupla — um
 * journal adulterado na tupla nunca sai daqui como intenção válida.
 */
export function parseTaskTransitionIntent(value: unknown): TaskTransitionIntent {
  if (!isRecord(value) || !hasExactKeys(value, INTENT_KEYS)) invalid('esquema');
  const tuple = readTuple(value);
  if (typeof value.tx_id !== 'string' || !TX_ID_PATTERN.test(value.tx_id)) invalid('tx_id');
  if (value.tx_id !== deriveTaskTransitionTxId(tuple)) invalid('tx_id');
  if (typeof value.state !== 'string' || !STATE_SET.has(value.state)) invalid('state');
  const beforeHash = readHash(value.before_hash, 'before_hash');
  const afterHash = readHash(value.after_hash, 'after_hash');
  if (beforeHash === afterHash) invalid('before_hash/after_hash');
  return Object.freeze({
    tx_id: value.tx_id,
    kind: tuple.kind,
    task_id: tuple.task_id,
    workspace_id: readWorkspaceId(value.workspace_id),
    from: tuple.from,
    to: tuple.to,
    at: tuple.at,
    idempotency_key: tuple.idempotency_key,
    before_hash: beforeHash,
    after_hash: afterHash,
    state: value.state as TransactionIntentState,
    created_at: readCanonicalTimestamp(value.created_at, 'created_at'),
  });
}

function osCode(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function wrapOsError(error: unknown, message: string): never {
  if (osCode(error) !== undefined) throw new Error(message);
  throw error;
}

function notFoundError(): Error {
  const error = new Error('Intenção de transação não encontrada.') as Error & { code?: string };
  error.code = 'ENOENT';
  return error;
}

async function ensureTransactionsDirectory(stateDirectory: string): Promise<string> {
  const directory = join(stateDirectory, 'transactions');
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (osCode(error) !== 'ENOENT') wrapOsError(error, 'Não foi possível preparar o diretório de intenções de transação.');
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await syncDirectory(stateDirectory);
    } catch (mkdirError) {
      if (osCode(mkdirError) !== 'EEXIST') {
        wrapOsError(mkdirError, 'Não foi possível preparar o diretório de intenções de transação.');
      }
    }
    try { info = await lstat(directory); }
    catch (error) { wrapOsError(error, 'Não foi possível preparar o diretório de intenções de transação.'); }
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de intenções de transação inválido ou com permissões amplas.');
  }
  return directory;
}

async function readIntentFile(path: string, txId: string): Promise<TaskTransitionIntent> {
  let before;
  try {
    before = await lstat(path);
  } catch (error) {
    if (osCode(error) === 'ENOENT') throw notFoundError();
    wrapOsError(error, 'Não foi possível ler a intenção de transação.');
  }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || (before.mode & 0o077) !== 0) {
    invalid('arquivo');
  }
  if (before.size > MAX_TRANSACTION_INTENT_BYTES) {
    throw new Error('Intenção de transação inválida: excede o limite de leitura.');
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  let parsed: TaskTransitionIntent;
  try {
    handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.nlink !== 1 || opened.size > MAX_TRANSACTION_INTENT_BYTES
      || (opened.mode & 0o077) !== 0) {
      throw new Error('Intenção de transação inválida: arquivo mudou durante a leitura.');
    }
    const buffer = Buffer.alloc(MAX_TRANSACTION_INTENT_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_TRANSACTION_INTENT_BYTES) {
      throw new Error('Intenção de transação inválida: excede o limite de leitura.');
    }
    const after = await handle.stat();
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino
      || after.nlink !== 1 || after.size !== opened.size || (after.mode & 0o077) !== 0) {
      throw new Error('Intenção de transação inválida: arquivo mudou durante a leitura.');
    }
    let value: unknown;
    try {
      value = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
    } catch {
      throw new Error('Intenção de transação inválida: registro corrompido.');
    }
    parsed = parseTaskTransitionIntent(value);
  } catch (error) {
    if (error instanceof Error && osCode(error) === 'ENOENT' && !(error instanceof SyntaxError)) {
      throw notFoundError();
    }
    wrapOsError(error, 'Não foi possível ler a intenção de transação.');
    throw error;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
  if (parsed.tx_id !== txId) invalid('tx_id');
  return parsed;
}

/**
 * Publica a intenção duravelmente antes de qualquer efeito (ADR-0049 §2/§3
 * passo 4): valida puro primeiro (entrada impossível não toca o disco),
 * grava `0600` com fsync e publica via `link(tmp, target)` — publicação
 * atômica, nunca parcial. Repetir a mesma intenção é idempotente (devolve a
 * registrada); o mesmo `tx_id` com qualquer campo divergente é conflito
 * fail-closed, com o arquivo original preservado para inspeção.
 */
export async function publishTaskTransitionIntent(
  stateDirectory: string,
  intent: unknown,
): Promise<TaskTransitionIntent> {
  const parsed = parseTaskTransitionIntent(intent);
  const state = readStateDirectory(stateDirectory);
  const directory = await ensureTransactionsDirectory(state);
  const target = join(directory, parsed.tx_id + '.json');
  const temporary = join(directory, '.' + parsed.tx_id + '.' + randomUUID() + '.tmp');
  const serialized = JSON.stringify(parsed, null, 2) + '\n';
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(serialized, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await link(temporary, target);
    } catch (error) {
      if (osCode(error) !== 'EEXIST') throw error;
      await rm(temporary, { force: true }).catch(() => undefined);
      // Corrida com o vencedor ainda na janela link→unlink do temporário:
      // o alvo existe completo, mas com nlink=2 até o vencedor remover o
      // temporário dele — a leitura estrita o recusa como arquivo inválido.
      // Esperar a janela passar (limitado) não afrouxa nada: hardlink
      // forjado persiste depois da janela e segue recusado igual.
      let existing: TaskTransitionIntent | undefined;
      for (let attempt = 0; attempt < 50 && existing === undefined; attempt += 1) {
        try {
          existing = await readIntentFile(target, parsed.tx_id);
        } catch (readError) {
          const message = readError instanceof Error ? readError.message : '';
          const transient = message.includes('campo arquivo')
            || message.includes('arquivo mudou durante a leitura');
          if (!transient || attempt === 49) throw readError;
          await delay(10);
        }
      }
      if (existing === undefined) throw new Error('Intenção de transação inválida: campo arquivo.');
      if (JSON.stringify(existing) === JSON.stringify(parsed)) return existing;
      throw new Error('Transação já registrada com conteúdo divergente: ' + parsed.tx_id + '.');
    }
    await rm(temporary, { force: true });
    await syncDirectory(directory);
    return parsed;
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    // Erros estáveis deste módulo (validação, conflito, leitura da existente)
    // passam intactos; só o erro cru do SO vira a mensagem genérica PT.
    if (error instanceof Error && osCode(error) === undefined) throw error;
    wrapOsError(error, 'Não foi possível publicar a intenção de transação.');
  }
}

/**
 * Estatística do diretório de journals para as leituras estritas que não o
 * criam (C9-05): devolve o caminho validado (diretório real, não symlink,
 * sem bits de grupo/outros — o mesmo contrato de `ensure`/`list`), `null`
 * quando ele não existe, e erro estável PT para qualquer hostilidade —
 * ler intenção através de diretório symlink/amplo nunca é aceito em
 * silêncio, nem destrava remoção fora do estado.
 */
async function statTransactionsDirectory(state: string, osMessage: string): Promise<string | null> {
  const directory = join(state, 'transactions');
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (osCode(error) === 'ENOENT') return null;
    wrapOsError(error, osMessage);
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de intenções de transação inválido ou com permissões amplas.');
  }
  return directory;
}

/** Lê e valida estritamente a intenção `<tx_id>.json` (somente leitura). */
export async function loadTaskTransitionIntent(
  stateDirectory: string,
  txId: string,
): Promise<TaskTransitionIntent> {
  if (typeof txId !== 'string' || !TX_ID_PATTERN.test(txId)) invalid('tx_id');
  const state = readStateDirectory(stateDirectory);
  const directory = await statTransactionsDirectory(
    state,
    'Não foi possível ler a intenção de transação.',
  );
  if (directory === null) throw notFoundError();
  return readIntentFile(join(directory, txId + '.json'), txId);
}

const TX_FILE_PATTERN = /^tx_[0-9a-f]{64}\.json$/;
const QUARANTINED_SUFFIX = '.json.quarantined';

/** Nome de arquivo de journal corrompido/adulterado (C8-04): nunca carrega
 * `task_id` confiável — campo adulterado não atribui a pendência a tarefa. */
export interface CorruptTransactionFile {
  readonly filename: string;
  readonly tx_id: string | null;
}

/**
 * Resultado da inspeção somente leitura (C8-04, ADR-0049 §4): intenções
 * válidas, arquivos corrompidos aguardando quarentena e arquivos já
 * quarentenados (evidência preservada, nunca relida como intenção).
 */
export interface TaskTransitionIntentInspection {
  readonly intents: readonly TaskTransitionIntent[];
  readonly corrupt_files: readonly CorruptTransactionFile[];
  readonly quarantined_files: readonly CorruptTransactionFile[];
}

function corruptEntry(filename: string): CorruptTransactionFile {
  const match = filename.match(/^((?:tx_[0-9a-f]{64}))\.json(?:\.quarantined)?$/);
  return Object.freeze({ filename, tx_id: match?.[1] ?? null });
}

/** Lista os nomes do diretório de journals validando-o como a leitura
 * estrita; diretório ausente devolve `null` (listar nunca cria estado). */
async function listTransactionsDirectory(state: string): Promise<string[] | null> {
  const directory = await statTransactionsDirectory(
    state,
    'Não foi possível listar as intenções de transação.',
  );
  if (directory === null) return null;
  try {
    return (await readdir(directory)).sort();
  } catch (error) {
    wrapOsError(error, 'Não foi possível listar as intenções de transação.');
  }
}

/**
 * Lista todas as intenções registradas (somente leitura; C8-03, ADR-0049
 * §4): diretório ausente é lista vazia — listar nunca cria estado. Cada
 * arquivo `<tx_id>.json` é validado estritamente; um `.json` fora do padrão
 * ou um registro corrompido falha fechado, nunca é ignorado em silêncio.
 * Resíduo temporário de publicação (`.tmp`) não é intenção e é ignorado.
 */
export async function listTaskTransitionIntents(
  stateDirectory: string,
): Promise<readonly TaskTransitionIntent[]> {
  const state = readStateDirectory(stateDirectory);
  const names = await listTransactionsDirectory(state);
  if (names === null) return [];
  const directory = join(state, 'transactions');
  const intents: TaskTransitionIntent[] = [];
  for (const name of names) {
    if (TX_FILE_PATTERN.test(name)) {
      intents.push(await readIntentFile(join(directory, name), name.slice(0, -'.json'.length)));
    } else if (name.endsWith('.json')) {
      invalid('arquivo');
    }
  }
  return intents;
}

/**
 * Inspeção tolerante por arquivo (C8-04, somente leitura): o que a listagem
 * estrita recusa como um todo aparece aqui nomeado em `corrupt_files` —
 * JSON ilegível, esquema/tx_id adulterados, nome fora do padrão, modo
 * permissivo, symlink ou tamanho excessivo — sem inventar `task_id` (campo
 * de arquivo adulterado não é confiável) e sem expor o conteúdo. Arquivos
 * `<nome>.json.quarantined` são evidência já quarentenada: listados em
 * `quarantined_files`, nunca relidos. Diretório hostil segue fail-closed
 * para a inspeção inteira; resíduo `.tmp` de publicação é ignorado.
 */
export async function inspectTaskTransitionIntents(
  stateDirectory: string,
): Promise<TaskTransitionIntentInspection> {
  const state = readStateDirectory(stateDirectory);
  const names = await listTransactionsDirectory(state);
  const intents: TaskTransitionIntent[] = [];
  const corrupt: CorruptTransactionFile[] = [];
  const quarantined: CorruptTransactionFile[] = [];
  if (names !== null) {
    const directory = join(state, 'transactions');
    for (const name of names) {
      if (name.endsWith(QUARANTINED_SUFFIX)) {
        quarantined.push(corruptEntry(name));
      } else if (TX_FILE_PATTERN.test(name)) {
        try {
          intents.push(await readIntentFile(join(directory, name), name.slice(0, -'.json'.length)));
        } catch {
          corrupt.push(corruptEntry(name));
        }
      } else if (name.endsWith('.json')) {
        corrupt.push(corruptEntry(name));
      }
    }
  }
  return Object.freeze({
    intents: Object.freeze(intents),
    corrupt_files: Object.freeze(corrupt),
    quarantined_files: Object.freeze(quarantined),
  });
}

function readQuarantineFilename(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128
    || value.includes('/') || value.includes('\\') || value.includes('\0')
    || value === '.' || value === '..'
    || !(value.endsWith('.json') || value.endsWith(QUARANTINED_SUFFIX))) {
    throw new Error('Intenção de transação inválida: campo arquivo.');
  }
  return value;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (osCode(error) === 'ENOENT') return false;
    wrapOsError(error, 'Não foi possível verificar a quarentena da intenção de transação.');
  }
}

/**
 * Marca um arquivo de journal corrompido/adulterado como quarentenado
 * (C8-04, ADR-0049 §4): renomeia `<nome>.json` para `<nome>.json.quarantined`
 * no mesmo diretório **preservando os bytes originais** (nunca apaga,
 * reescreve nem aplica efeito a partir dele) e sincroniza o diretório.
 * Idempotente: arquivo já quarentenado devolve o mesmo nome. Nunca
 * sobrescreve uma quarentena existente — evidência divergente com o mesmo
 * nome-base é erro estável fail-closed com as duas preservadas. O reparo
 * (§8.4) segue fora de escopo: daqui em diante nada destrava sozinho.
 */
export async function quarantineCorruptTaskTransitionIntent(
  stateDirectory: string,
  filename: unknown,
): Promise<string> {
  const name = readQuarantineFilename(filename);
  const state = readStateDirectory(stateDirectory);
  if (name.endsWith(QUARANTINED_SUFFIX)) {
    if (await pathExists(join(state, 'transactions', name))) return name;
    throw notFoundError();
  }
  const directory = await ensureTransactionsDirectory(state);
  const source = join(directory, name);
  const targetName = name + '.quarantined';
  const target = join(directory, targetName);
  let info;
  try {
    info = await lstat(source);
  } catch (error) {
    if (osCode(error) === 'ENOENT') {
      if (await pathExists(target)) return targetName;
      throw notFoundError();
    }
    wrapOsError(error, 'Não foi possível colocar a intenção de transação em quarentena.');
  }
  if (await pathExists(target)) {
    throw new Error('Quarentena já existe para a intenção de transação: ' + name + '.');
  }
  try {
    if (info.isFile() && !info.isSymbolicLink()) {
      // Publicação sem sobrescrita (link+unlink): corrida com outra
      // quarentena do mesmo arquivo perde sem apagar a evidência vencida.
      try {
        await link(source, target);
      } catch (error) {
        if (osCode(error) === 'EEXIST') {
          if (await pathExists(target)) {
            throw new Error('Quarentena já existe para a intenção de transação: ' + name + '.');
          }
        }
        throw error;
      }
      await rm(source);
    } else {
      // Symlink/outro tipo: rename preserva o próprio objeto, sem seguir alvo.
      await rename(source, target);
    }
    await syncDirectory(directory);
  } catch (error) {
    if (error instanceof Error && osCode(error) === undefined) throw error;
    wrapOsError(error, 'Não foi possível colocar a intenção de transação em quarentena.');
  }
  return targetName;
}

/**
 * Quarentena todos os journals corrompidos atualmente no estado (C8-04),
 * em ordem de nome; devolve os nomes quarentenados nesta chamada. Sem
 * diretório de journals é lista vazia, sem criar estado.
 */
export async function quarantineCorruptTaskTransitionIntents(
  stateDirectory: string,
): Promise<readonly CorruptTransactionFile[]> {
  const inspection = await inspectTaskTransitionIntents(stateDirectory);
  const marked: CorruptTransactionFile[] = [];
  for (const file of inspection.corrupt_files) {
    const targetName = await quarantineCorruptTaskTransitionIntent(stateDirectory, file.filename);
    marked.push(Object.freeze({ filename: targetName, tx_id: file.tx_id }));
  }
  return Object.freeze(marked);
}

interface IntentRewriteLock {
  readonly directory: string;
  readonly lockPath: string;
  readonly token: string;
}

// C9-05: serialização das reescritas terminais do journal. Sem ela, duas
// chamadas concorrentes (commit × abort, p.ex.) liam ambas `prepared` e
// renomeavam por cima uma da outra — as duas reportavam sucesso com
// estados terminais contraditórios e o disco guardava o último rename,
// revertendo estado já confirmado. Os chamadores internos detêm os locks
// tarefa→ledger, mas esta API pública não pode depender disso para a
// invariante "terminal nunca volta": a reescrita é serializada por um
// claim exclusivo `link(tmp, lock)` com token aleatório (publicação sem
// sobrescrita, como a própria intenção), retry limitado e — sob o claim —
// re-leitura e re-validação do pré-requisito `prepared`. Crash do dono
// deixa o claim órfão e reescritas seguintes recusam com erro estável
// (fail-closed; destravá-lo é reparo humano, §8.4 — nunca deleção cega).
const REWRITE_LOCK_ATTEMPTS = 200;

async function acquireIntentRewriteLock(
  directory: string,
  txId: string,
  osMessage: string,
): Promise<IntentRewriteLock> {
  const token = randomUUID();
  const lockPath = join(directory, '.' + txId + '.rewrite-lock');
  const temporary = join(directory, '.' + txId + '.' + token + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(token + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    for (let attempt = 0; attempt < REWRITE_LOCK_ATTEMPTS; attempt += 1) {
      try {
        await link(temporary, lockPath);
        await rm(temporary, { force: true }).catch(() => undefined);
        return { directory, lockPath, token };
      } catch (error) {
        if (osCode(error) !== 'EEXIST') throw error;
        if (attempt + 1 < REWRITE_LOCK_ATTEMPTS) await delay(10);
      }
    }
    await rm(temporary, { force: true }).catch(() => undefined);
    throw new Error('Intenção de transação ocupada por outra reescrita: ' + txId + '.');
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    if (error instanceof Error && osCode(error) === undefined) throw error;
    wrapOsError(error, osMessage);
  }
}

async function releaseIntentRewriteLock(lock: IntentRewriteLock): Promise<void> {
  try {
    const content = await readFile(lock.lockPath, 'utf8');
    if (content.trim() !== lock.token) return;
    await rm(lock.lockPath, { force: true });
    await syncDirectory(lock.directory);
  } catch {
    // Limpeza best-effort como os demais rm deste módulo: claim alheio ou
    // já removido nunca é apagado, e falha aqui só deixa o claim órfão
    // fail-closed documentado acima.
  }
}

async function rewriteIntentState(
  stateDirectory: string,
  txId: string,
  targetState: 'committed' | 'aborted' | 'quarantined',
  verb: string,
  osMessage: string,
): Promise<TaskTransitionIntent> {
  if (typeof txId !== 'string' || !TX_ID_PATTERN.test(txId)) invalid('tx_id');
  const state = readStateDirectory(stateDirectory);
  const notPrepared = (): Error => new Error(
    'Intenção de transação não está preparada para ' + verb + ': ' + txId + '.',
  );
  const first = await readIntentFile(join(state, 'transactions', txId + '.json'), txId);
  if (first.state === targetState) return first;
  if (first.state !== 'prepared') throw notPrepared();
  const directory = await ensureTransactionsDirectory(state);
  const lock = await acquireIntentRewriteLock(directory, txId, osMessage);
  const target = join(directory, txId + '.json');
  const temporary = join(directory, '.' + txId + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    // Sob o claim: relê e reconfere — quem venceu a corrida já deixou o
    // journal terminal, e terminal nunca é reescrito por esta via.
    const current = await readIntentFile(target, txId);
    if (current.state === targetState) return current;
    if (current.state !== 'prepared') throw notPrepared();
    const rewritten = parseTaskTransitionIntent({ ...current, state: targetState });
    const serialized = JSON.stringify(rewritten, null, 2) + '\n';
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(serialized, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(directory);
    return rewritten;
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    if (error instanceof Error && osCode(error) === undefined) throw error;
    wrapOsError(error, osMessage);
  } finally {
    await releaseIntentRewriteLock(lock);
  }
}

/**
 * Commit durável da intenção (ADR-0049 §3 passo 7): regrava o registro com
 * `state: committed` atomicamente — temporário 0600 + fsync + rename +
 * fsync de diretório — conservando todos os demais campos validados. É
 * idempotente (intenção já committed é devolvida como está) e fail-closed
 * para qualquer outro estado: `aborted`/`quarantined` nunca voltam a
 * `prepared`/`committed` por esta via.
 */
export async function commitTaskTransitionIntent(
  stateDirectory: string,
  txId: string,
): Promise<TaskTransitionIntent> {
  return rewriteIntentState(
    stateDirectory, txId, 'committed', 'confirmação',
    'Não foi possível confirmar a intenção de transação.',
  );
}

/**
 * Abort durável da intenção (ADR-0049 §4, linha "plano == before_hash e
 * evento ausente"): mesmo regime atômico do commit — idempotente para
 * intenção já aborted e fail-closed para qualquer estado que não
 * `prepared`. Nenhum efeito é aplicado ou desfeito aqui; quem decide abortar
 * é a reconciliação, que prova antes que nada pousou.
 */
export async function abortTaskTransitionIntent(
  stateDirectory: string,
  txId: string,
): Promise<TaskTransitionIntent> {
  return rewriteIntentState(
    stateDirectory, txId, 'aborted', 'aborto',
    'Não foi possível abortar a intenção de transação.',
  );
}

/**
 * Quarentena durável da intenção (ADR-0049 §4, última linha): mesmo regime
 * atômico do commit — idempotente para intenção já quarantined e
 * fail-closed para qualquer estado que não `prepared`. A quarentena nunca
 * apaga nem reescreve o restante do registro: ela só marca para inspeção e
 * trava, o reparo segue fora (§8.4/C8-04).
 */
export async function quarantineTaskTransitionIntent(
  stateDirectory: string,
  txId: string,
): Promise<TaskTransitionIntent> {
  return rewriteIntentState(
    stateDirectory, txId, 'quarantined', 'quarentena',
    'Não foi possível colocar a intenção de transação em quarentena.',
  );
}

/**
 * Remove o arquivo do journal somente se ele ainda for exatamente a
 * intenção esperada (C8-06, ADR-0049 §5): relê e compara campo a campo
 * antes do unlink + fsync de diretório — qualquer divergência devolve
 * `false` sem tocar no arquivo (quem chama já conferiu os recursos e
 * auditou a decisão no ledger; evidence mudada entre a conferência e a
 * remoção nunca é apagada por esta via). Arquivo já ausente devolve
 * `true`: o estado final "journal ausente" já vale, e quem chama confere
 * a auditoria correspondente no ledger antes de relatar a remoção.
 */
export async function removeTaskTransitionIntentIfUnchanged(
  stateDirectory: string,
  expected: unknown,
): Promise<boolean> {
  const wanted = parseTaskTransitionIntent(expected);
  const state = readStateDirectory(stateDirectory);
  const osMessage = 'Não foi possível remover a intenção de transação.';
  // C9-05: o diretório é validado como nas demais leituras estritas —
  // remover através de `transactions` symlink apagava arquivo fora do
  // estado antes de qualquer fsync de diretório denunciar o problema.
  const directory = await statTransactionsDirectory(state, osMessage);
  if (directory === null) return true;
  const target = join(directory, wanted.tx_id + '.json');
  let current: TaskTransitionIntent;
  try {
    current = await readIntentFile(target, wanted.tx_id);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return true;
    throw error;
  }
  if (JSON.stringify(current) !== JSON.stringify(wanted)) return false;
  // Sob o mesmo claim das reescritas (C9-05): reconfere identidade depois
  // de serializar — journal reescrito entre a conferência e o unlink
  // nunca é apagado por esta via.
  const lock = await acquireIntentRewriteLock(directory, wanted.tx_id, osMessage);
  try {
    let reread: TaskTransitionIntent;
    try {
      reread = await readIntentFile(target, wanted.tx_id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return true;
      throw error;
    }
    if (JSON.stringify(reread) !== JSON.stringify(wanted)) return false;
    try {
      await rm(target);
      await syncDirectory(directory);
    } catch (error) {
      if (osCode(error) === 'ENOENT') return true;
      wrapOsError(error, osMessage);
    }
    return true;
  } finally {
    await releaseIntentRewriteLock(lock);
  }
}
