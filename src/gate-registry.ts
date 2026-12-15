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
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.gates) || value.gates.length > MAX_GATES) {
    throw new Error('Registry de gates inválido: esperado version: 1 e gates em lista.');
  }
  const keys = new Set<string>();
  return value.gates.map((item, index) => {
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
    return {
      id: item.id,
      workspace_id: item.workspace_id,
      profile_id: item.profile_id,
      required: item.required,
    };
  });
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
  if (filter.workspace_id !== undefined && !WORKSPACE_ID_PATTERN.test(filter.workspace_id)) {
    throw new Error('Filtro de workspace inválido para gate list.');
  }
  return gates.filter((gate) => filter.workspace_id === undefined || gate.workspace_id === filter.workspace_id);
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
    throw error;
  }
  const path = join(stateRoot, REGISTRY_FILE);
  let before;
  try { before = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de gates não encontrado. Execute gubern init e configure .gubern/' + REGISTRY_FILE + '.');
    }
    throw error;
  }
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_REGISTRY_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Registry de gates inválido: use arquivo regular com permissões 0600 e até 128 KiB.');
  }
  const opened = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let content: string;
  try {
    const after = await opened.stat();
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino) throw new Error('Registry de gates mudou durante a leitura.');
    content = await opened.readFile('utf8');
  } finally { await opened.close(); }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido no registry de gates.'); }
  return parseQualityGates(parsed);
}

export function createGateCheckId(): string { return randomUUID(); }

export async function saveGateCheckRecord(stateDirectory: string, record: GateCheckRecord): Promise<string> {
  const stateRoot = await realpath(stateDirectory);
  const directory = join(stateRoot, 'gate-checks');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryInfo = await lstat(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório local de gate checks inválido ou com permissões amplas.');
  }
  const directoryReal = await realpath(directory);
  if (!isWithinRoot(stateRoot, directoryReal)) throw new Error('Diretório de gate checks resolve para fora do estado local.');
  const target = join(directoryReal, record.check_id + '.json');
  const temporary = join(directoryReal, '.' + record.check_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(record, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return target;
}

export async function listGateCheckRecords(stateDirectory: string): Promise<readonly GateCheckRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `gate checks`
    // em projeto vazio): nenhum gate check registrado, sem criar estado. Os
    // demais chamadores preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await readPrivateJsonRecords(stateDirectory, 'gate-checks', /^[a-z0-9][a-z0-9-]{0,47}$/i, 256 * 1024);
  const statuses = new Set(['running', 'passed', 'failed']);
  return entries.map(({ id, value }) => {
    if (!isRecord(value) || value.schema_version !== 1 || value.check_id !== id
      || typeof value.task_id !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(value.task_id)
      || typeof value.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value.workspace_id)
      || typeof value.status !== 'string' || !statuses.has(value.status)
      || typeof value.started_at !== 'string' || !Number.isFinite(Date.parse(value.started_at))
      || !Array.isArray(value.gates)) throw new Error('Registro de gate check inválido: ' + id + '.');
    return value as unknown as GateCheckRecord;
  }).sort((a, b) => b.started_at.localeCompare(a.started_at));
}
