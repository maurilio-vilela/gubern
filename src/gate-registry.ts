import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { parse } from 'yaml';
import { syncDirectory } from './durable-fs.js';
import type { RunnerResultStatus } from './sandbox-runner.js';
import { readPrivateJsonRecords } from './local-records.js';

const REGISTRY_FILE = 'gates.yaml';
const MAX_REGISTRY_BYTES = 128 * 1024;
const MAX_GATES = 256;

export interface QualityGate {
  readonly id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly required: boolean;
}

export interface GateCheckItem {
  readonly gate_id: string;
  readonly profile_id: string;
  readonly required: boolean;
  readonly status: RunnerResultStatus;
  readonly command_sha256: string;
  readonly duration_ms: number;
  readonly exit_code: number | null;
  readonly signal: string | null;
  readonly stdout_bytes: number;
  readonly stderr_bytes: number;
}

export interface GateCheckRecord {
  readonly schema_version: 1;
  readonly check_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly status: 'running' | 'passed' | 'failed';
  readonly started_at: string;
  readonly finished_at?: string;
  readonly gates: readonly GateCheckItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWithinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value);
}

export function parseQualityGates(value: unknown): readonly QualityGate[] {
  // Frente 86 (GUB-009/GUB-017): subconjunto fechado também no nível superior
  // — só `version` e `gates`, como os exemplos versionados; chave extra
  // (inclusive variante de caixa) fecha a leitura em vez de ser ignorada.
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.gates) || value.gates.length > MAX_GATES
    || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'version') || !Object.hasOwn(value, 'gates')) {
    throw new Error('Registry de gates inválido: esperado version: 1 e gates em lista.');
  }
  const keys = new Set<string>();
  // C7-04: laço por índice — `map` pula buracos de array esparso e devolveria
  // nulls aceitos em silêncio; buraco vira erro estável como entrada inválida.
  const parsedGates: QualityGate[] = [];
  for (let index = 0; index < value.gates.length; index += 1) {
    const item: unknown = value.gates[index];
    if (!isRecord(item)) throw new Error('Gate ' + index + ' precisa ser um objeto.');
    const allowed = new Set(['id', 'workspace_id', 'profile_id', 'required']);
    if (Object.keys(item).length !== allowed.size || Object.keys(item).some((key) => !allowed.has(key))) {
      throw new Error('Gate ' + index + ' contém campos ausentes ou não reconhecidos.');
    }
    if (!validId(item.id) || !validId(item.workspace_id) || !validId(item.profile_id)
      || typeof item.required !== 'boolean') {
      throw new Error('Identidade ou required inválido no gate ' + index + '.');
    }
    const key = item.workspace_id + ':' + item.id;
    if (keys.has(key)) throw new Error('ID de gate duplicado no workspace ' + item.workspace_id + '.');
    keys.add(key);
    parsedGates.push({
      id: item.id,
      workspace_id: item.workspace_id,
      profile_id: item.profile_id,
      required: item.required,
    });
  }
  return parsedGates;
}

export interface QualityGateListFilter {
  readonly workspace_id?: string;
}

const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

// Filtro somente leitura de `gate list --workspace` (fatia local do
// GUB-009): projeção pura sobre os gates já validados por
// `loadQualityGates`; não escreve estado, não transiciona nem despacha,
// preserva a ordem dos gates e falha fechada em workspace fora do contrato.
// Um registry inválido continua bloqueando a leitura antes do filtro, pois
// a validação ocorre em `loadQualityGates`.
export function filterQualityGates(
  gates: readonly QualityGate[],
  filter: QualityGateListFilter = {},
): readonly QualityGate[] {
  // C7-04: superfície direta fail-closed — sem coerção via RegExp.test
  // (array/objeto/número virariam filtro silencioso) e sem TypeError cru
  // para coleção/filtro/entradas estruturalmente impossíveis.
  if (!Array.isArray(gates)) throw new Error('Lista de gates inválida para gate list.');
  if (!isRecord(filter)) throw new Error('Filtro de workspace inválido para gate list.');
  if (filter.workspace_id !== undefined
    && (typeof filter.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(filter.workspace_id))) {
    throw new Error('Filtro de workspace inválido para gate list.');
  }
  const filtered: QualityGate[] = [];
  for (let index = 0; index < gates.length; index += 1) {
    const gate: unknown = gates[index];
    if (!isRecord(gate) || typeof gate.workspace_id !== 'string') {
      throw new Error('Gate ' + index + ' inválido para gate list.');
    }
    if (filter.workspace_id === undefined || gate.workspace_id === filter.workspace_id) {
      filtered.push(gate as unknown as QualityGate);
    }
  }
  return filtered;
}

export async function loadQualityGates(stateDirectory: string): Promise<readonly QualityGate[]> {
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura em projeto vazio):
    // nenhum gate configurado, sem criar estado. Os demais chamadores
    // preparam o estado antes e não dependem deste ENOENT. Um estado
    // existente sem `gates.yaml` continua falhando fechado abaixo.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    // C7-04: demais erros do SO (ENOTDIR/EACCES) viram erro estável PT sem
    // caminho absoluto; só o ENOENT do diretório de estado é contrato.
    throw new Error('Registry de gates inválido: estado local ilegível.');
  }
  const path = join(stateRoot, REGISTRY_FILE);
  let before;
  try { before = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de gates não encontrado. Execute gubern init e configure .gubern/' + REGISTRY_FILE + '.');
    }
    throw new Error('Registry de gates inválido: estado local ilegível.');
  }
  // Frente 86: `nlink=1` e reconferência completa no handle aberto,
  // espelhando reviewers/skills — hardlink para fora do estado é
  // adulteração detectável, não um segundo nome legítimo do catálogo.
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_REGISTRY_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Registry de gates inválido: use arquivo regular com permissões 0600 e até 128 KiB.');
  }
  let opened: Awaited<ReturnType<typeof open>>;
  try { opened = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch { throw new Error('Registry de gates inválido: estado local ilegível.'); }
  let content: string;
  try {
    const after = await opened.stat();
    if (!after.isFile() || after.nlink !== 1 || after.dev !== before.dev || after.ino !== before.ino
      || after.size > MAX_REGISTRY_BYTES || (after.mode & 0o077) !== 0) throw new Error('Registry de gates mudou durante a leitura.');
    content = await opened.readFile('utf8');
  } finally { await opened.close(); }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido no registry de gates.'); }
  return parseQualityGates(parsed);
}

export function createGateCheckId(): string { return randomUUID(); }

const GATE_CHECK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/i;

export async function saveGateCheckRecord(stateDirectory: string, record: GateCheckRecord): Promise<string> {
  // C7-04: `check_id` é usado como nome de arquivo — sem segmento único do
  // contrato de leitura (`listGateCheckRecords`), '../' escaparia do
  // diretório de gate checks. Validação pré-efeito, antes de qualquer fs;
  // a serialização prévia recusa registro circular sem criar temporário.
  if (!isRecord(record) || typeof record.check_id !== 'string'
    || !GATE_CHECK_ID_PATTERN.test(record.check_id)) {
    throw new Error('Registro de gate check inválido: check_id fora do contrato.');
  }
  let payload: string;
  try { payload = JSON.stringify(record, null, 2) + '\n'; }
  catch { throw new Error('Registro de gate check inválido: conteúdo não serializável.'); }
  let stateRoot: string;
  try { stateRoot = await realpath(stateDirectory); }
  catch { throw new Error('Registro de gate check inválido: estado local ilegível.'); }
  const directory = join(stateRoot, 'gate-checks');
  let directoryReal: string;
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const directoryInfo = await lstat(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
      throw new Error('Diretório local de gate checks inválido ou com permissões amplas.');
    }
    directoryReal = await realpath(directory);
    if (!isWithinRoot(stateRoot, directoryReal)) throw new Error('Diretório de gate checks resolve para fora do estado local.');
  } catch (error) {
    // C7-04: erros estáveis PT sem código do SO passam intactos (os desta
    // função e os de durable-fs); o restante vira um único erro estável.
    if (error instanceof Error && !(error as NodeJS.ErrnoException).code) throw error;
    throw new Error('Falha ao gravar registro de gate check no estado local.');
  }
  const target = join(directoryReal, record.check_id + '.json');
  const temporary = join(directoryReal, '.' + record.check_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    // C7-04: erros estáveis PT sem código do SO passam intactos; o restante
    // (SO cru com caminho absoluto) vira um único erro estável, sem vazar caminho.
    if (error instanceof Error && !(error as NodeJS.ErrnoException).code) throw error;
    throw new Error('Falha ao gravar registro de gate check no estado local.');
  }
  return target;
}

const GATE_ITEM_STATUSES = new Set(['completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error']);
const GATE_ITEM_FIELDS = new Set([
  'gate_id', 'profile_id', 'required', 'status', 'command_sha256',
  'duration_ms', 'exit_code', 'signal', 'stdout_bytes', 'stderr_bytes',
]);

// Frente 79 (GUB-009/GUB-017): validação estrita do registro persistido na
// leitura — forma fechada do registro e de cada item, vínculo com o nome do
// arquivo e coerência terminal que o writer (`gate check`) sempre produz:
// `running` sem `finished_at`; `passed`/`failed` com `finished_at` não
// anterior a `started_at`, ao menos um item, e veredito derivado dos itens
// obrigatórios. Registro íntegro re-forjado de forma coerente é
// indistinguível de estado legítimo para leitor local (mesmo limite das
// Frentes 77/78); o que fecha é corrupção/adulteração pontual detectável.
function validateGateCheckRecord(value: unknown, id: string): GateCheckRecord {
  const invalid = (): never => { throw new Error('Registro de gate check inválido: ' + id + '.'); };
  if (!isRecord(value) || value.schema_version !== 1 || value.check_id !== id
    || typeof value.task_id !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(value.task_id)
    || typeof value.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value.workspace_id)
    || typeof value.status !== 'string' || !['running', 'passed', 'failed'].includes(value.status)
    || typeof value.started_at !== 'string' || !Number.isFinite(Date.parse(value.started_at))
    || !Array.isArray(value.gates) || value.gates.length > MAX_GATES) invalid();
  const topFields = new Set(['schema_version', 'check_id', 'task_id', 'workspace_id', 'status', 'started_at', 'finished_at', 'gates']);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !topFields.has(key))
    || ['schema_version', 'check_id', 'task_id', 'workspace_id', 'status', 'started_at', 'gates']
      .some((key) => !(key in record))) invalid();
  if (record.finished_at !== undefined
    && (typeof record.finished_at !== 'string' || !Number.isFinite(Date.parse(record.finished_at)))) invalid();
  const gateIds = new Set<string>();
  let failedRequired = 0;
  for (const item of record.gates as unknown[]) {
    if (!isRecord(item) || Object.keys(item).length !== GATE_ITEM_FIELDS.size
      || Object.keys(item).some((key) => !GATE_ITEM_FIELDS.has(key))
      || !validId(item.gate_id) || gateIds.has(item.gate_id)
      || !validId(item.profile_id) || typeof item.required !== 'boolean'
      || typeof item.status !== 'string' || !GATE_ITEM_STATUSES.has(item.status)
      || typeof item.command_sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.command_sha256)
      || !Number.isSafeInteger(item.duration_ms) || (item.duration_ms as number) < 0
      || (item.exit_code !== null && !Number.isSafeInteger(item.exit_code))
      || (item.signal !== null && (typeof item.signal !== 'string' || !/^[A-Z][A-Z0-9_-]{0,31}$/.test(item.signal)))
      || !Number.isSafeInteger(item.stdout_bytes) || (item.stdout_bytes as number) < 0
      || !Number.isSafeInteger(item.stderr_bytes) || (item.stderr_bytes as number) < 0) invalid();
    const validItem = item as Record<string, unknown>;
    gateIds.add(validItem.gate_id as string);
    if (validItem.required === true && validItem.status !== 'completed') failedRequired += 1;
  }
  const gates = record.gates as unknown[];
  if (record.status === 'running') {
    if (record.finished_at !== undefined) invalid();
  } else {
    if (record.finished_at === undefined || gates.length === 0
      || Date.parse(record.finished_at as string) < Date.parse(record.started_at as string)) invalid();
    if (record.status === 'passed' && failedRequired > 0) invalid();
    if (record.status === 'failed' && failedRequired === 0) invalid();
  }
  return value as unknown as GateCheckRecord;
}

export async function listGateCheckRecords(stateDirectory: string): Promise<readonly GateCheckRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `gate checks`
    // em projeto vazio): nenhum gate check registrado, sem criar estado. Os
    // demais chamadores preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    // C7-04: demais erros do SO viram erro estável PT sem caminho absoluto.
    throw new Error('Estado local de gate checks ilegível.');
  }
  let entries: Awaited<ReturnType<typeof readPrivateJsonRecords>>;
  try {
    entries = await readPrivateJsonRecords(stateDirectory, 'gate-checks', /^[a-z0-9][a-z0-9-]{0,47}$/i, 256 * 1024);
  } catch (error) {
    // C7-04: erros estáveis PT já emitidos por local-records (sem código do
    // SO) passam intactos — contratos de substring dos consumidores valem;
    // só o erro cru do SO (ENOTDIR/EACCES com caminho absoluto, p.ex.
    // quando o estado é um arquivo) vira um único erro estável.
    if (error instanceof Error && !(error as NodeJS.ErrnoException).code) throw error;
    throw new Error('Estado local de gate checks ilegível.');
  }
  return entries.map(({ id, value }) => validateGateCheckRecord(value, id))
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
}
