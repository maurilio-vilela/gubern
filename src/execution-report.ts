import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { assertRunnerWorkspaceSafe } from './sandbox-runner.js';
import { syncDirectory } from './durable-fs.js';
import { readPrivateJsonRecords } from './local-records.js';

const execFileAsync = promisify(execFile);
const MAX_GIT_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_CHANGED_PATHS = 10_000;
const MAX_PATH_BYTES = 4096;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_REPORT_BYTES = 16 * 1024 * 1024;

// C7-05 (GUB-017): OS errors on the direct surface become stable PT errors
// without absolute paths; the ENOENT code alone is preserved because the CLI
// maps it to "não encontrado". Stable PT errors (no OS code) pass through.
function wrapOsError(error: unknown, message: string): Error {
  if (error instanceof Error && !(error as NodeJS.ErrnoException).code) return error;
  const stable = new Error(message);
  if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
    (stable as NodeJS.ErrnoException).code = 'ENOENT';
  }
  return stable;
}

function assertStateDirectory(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Diretório de estado local inválido.');
  }
  return value;
}

export interface ReportWorktreeInput {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly worktree_path: string;
  readonly branch: string;
  readonly base_commit: string;
}

export interface ReportFile {
  readonly path: string;
  readonly git_status: string;
  readonly kind: 'file' | 'directory' | 'deleted';
  readonly size_bytes: number;
  readonly sha256: string | null;
}

// AUTO-39 (GUB-017): schema v2 additionally persists the validated
// (realpath-checked at collection) `worktree_path`. Schema v1 reports
// (11 closed keys, no path) remain readable and coexist in listings;
// `collectExecutionReport` only ever emits v2 now.
interface ExecutionReportBase {
  readonly report_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly branch: string;
  readonly base_commit: string;
  readonly head_commit: string;
  readonly generated_at: string;
  readonly changed_file_count: number;
  readonly total_bytes: number;
  readonly files: readonly ReportFile[];
}

export interface ExecutionReportV1 extends ExecutionReportBase {
  readonly schema_version: 1;
}

export interface ExecutionReportV2 extends ExecutionReportBase {
  readonly schema_version: 2;
  readonly worktree_path: string;
}

export type ExecutionReport = ExecutionReportV1 | ExecutionReportV2;

function withinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function safeGitEnvironment(): NodeJS.ProcessEnv {
  return {
    PATH: process.platform === 'win32' ? 'C:\\Windows\\System32;C:\\Program Files\\Git\\cmd' : '/usr/local/bin:/usr/bin:/bin',
    HOME: tmpdir(),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
  };
}

async function git(cwd: string, args: string[]): Promise<string> {
  let result;
  try {
    result = await execFileAsync('git', [
    '-C', cwd,
    '-c', 'core.fsmonitor=false',
    '-c', 'core.untrackedCache=false',
    ...args,
  ], {
    cwd,
    env: safeGitEnvironment(),
    timeout: 20_000,
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
    windowsHide: true,
      encoding: 'utf8',
    });
  } catch {
    throw new Error('Comando Git falhou; relatório bloqueado.');
  }
  return result.stdout;
}

function parsePorcelain(content: string): Map<string, string> {
  const items = new Map<string, string>();
  const chunks = content.split('\0');
  if (chunks.at(-1) !== '') throw new Error('Git retornou status truncado; relatório bloqueado.');
  for (const chunk of chunks.slice(0, -1)) {
    if (chunk.length < 4 || chunk[2] !== ' ') throw new Error('Git retornou status em formato inválido.');
    const status = chunk.slice(0, 2);
    const path = chunk.slice(3);
    if (!path || Buffer.byteLength(path, 'utf8') > MAX_PATH_BYTES || path.includes('\ufffd')) {
      throw new Error('Git retornou caminho inválido ou acima do limite; relatório bloqueado.');
    }
    items.set(path, status.trim() || '??');
    if (items.size > MAX_CHANGED_PATHS) throw new Error('Worktree excede 10.000 caminhos alterados; relatório bloqueado.');
  }
  return items;
}

function parseDiffNames(content: string): Set<string> {
  const chunks = content.split('\0');
  if (chunks.at(-1) !== '') throw new Error('Git retornou diff truncado; relatório bloqueado.');
  const paths = new Set<string>();
  for (const path of chunks.slice(0, -1)) {
    if (!path || Buffer.byteLength(path, 'utf8') > MAX_PATH_BYTES || path.includes('\ufffd')) {
      throw new Error('Git retornou caminho de diff inválido ou acima do limite; relatório bloqueado.');
    }
    paths.add(path);
    if (paths.size > MAX_CHANGED_PATHS) throw new Error('Worktree excede 10.000 caminhos alterados; relatório bloqueado.');
  }
  return paths;
}

function validateRelativePath(path: string): string {
  if (isAbsolute(path) || path.split(/[\\/]/).some((part) => part === '..' || part === '.' || part === '')) {
    throw new Error('Git retornou caminho fora do worktree; relatório bloqueado.');
  }
  return path;
}

function parseExecutionReport(value: unknown): ExecutionReport {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Relatório inválido.');
  const item = value as Record<string, unknown>;
  const isV2 = item.schema_version === 2;
  const expected = new Set([
    'schema_version', 'report_id', 'task_id', 'workspace_id', 'branch', 'base_commit',
    'head_commit', 'generated_at', 'changed_file_count', 'total_bytes', 'files',
  ]);
  if (isV2) expected.add('worktree_path');
  if (Object.keys(item).length !== expected.size || Object.keys(item).some((key) => !expected.has(key))
    || (item.schema_version !== 1 && item.schema_version !== 2)
    || (isV2 && (typeof item.worktree_path !== 'string' || item.worktree_path.length < 1
      || Buffer.byteLength(item.worktree_path, 'utf8') > MAX_PATH_BYTES
      || !isAbsolute(item.worktree_path) || /[\u0000-\u001f\ufffd]/.test(item.worktree_path)))
    || typeof item.report_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.report_id)
    || typeof item.task_id !== 'string' || !/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.task_id)
    || typeof item.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(item.workspace_id)
    || typeof item.branch !== 'string' || item.branch.length < 1 || item.branch.length > 200 || /[\u0000-\u001f]/.test(item.branch)
    || typeof item.base_commit !== 'string' || !/^[a-f0-9]{40,64}$/i.test(item.base_commit)
    || typeof item.head_commit !== 'string' || !/^[a-f0-9]{40,64}$/i.test(item.head_commit)
    || typeof item.generated_at !== 'string' || !Number.isFinite(Date.parse(item.generated_at))
    || new Date(item.generated_at as string).toISOString() !== item.generated_at
    || !Number.isSafeInteger(item.changed_file_count) || (item.changed_file_count as number) < 0
    || (item.changed_file_count as number) > MAX_CHANGED_PATHS
    || !Number.isSafeInteger(item.total_bytes) || (item.total_bytes as number) < 0 || (item.total_bytes as number) > MAX_TOTAL_BYTES
    || !Array.isArray(item.files) || item.files.length !== item.changed_file_count) {
    throw new Error('Estrutura do relatório inválida.');
  }
  const files: ReportFile[] = [];
  let byteTotal = 0;
  const paths = new Set<string>();
  for (let index = 0; index < item.files.length; index += 1) {
    const candidate = item.files[index];
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) throw new Error('Entrada de arquivo no relatório inválida.');
    const entry = candidate as Record<string, unknown>;
    const keys = new Set(['path', 'git_status', 'kind', 'size_bytes', 'sha256']);
    if (Object.keys(entry).length !== keys.size || Object.keys(entry).some((key) => !keys.has(key))
      || typeof entry.path !== 'string' || Buffer.byteLength(entry.path, 'utf8') > MAX_PATH_BYTES
      || typeof entry.git_status !== 'string' || !(/^(?:committed|[MADRCU?]{1,2})$/.test(entry.git_status))
      || typeof entry.kind !== 'string' || !['file', 'directory', 'deleted'].includes(entry.kind)
      || !Number.isSafeInteger(entry.size_bytes) || (entry.size_bytes as number) < 0
      || (entry.size_bytes as number) > MAX_FILE_BYTES
      || (entry.sha256 !== null && (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.sha256)))) {
      throw new Error('Entrada de arquivo no relatório inválida.');
    }
    const path = validateRelativePath(entry.path);
    if (paths.has(path)) throw new Error('Caminho duplicado no relatório.');
    paths.add(path);
    const kind = entry.kind as ReportFile['kind'];
    const size = entry.size_bytes as number;
    const hash = entry.sha256 as string | null;
    if ((kind === 'file' && hash === null) || (kind !== 'file' && (hash !== null || size !== 0))) {
      throw new Error('Hash ou tamanho incompatível com o tipo de arquivo no relatório.');
    }
    byteTotal += size;
    files.push({ path, git_status: entry.git_status, kind, size_bytes: size, sha256: hash });
  }
  if (byteTotal !== item.total_bytes) throw new Error('Total de bytes divergente no relatório.');
  if (isV2) {
    return {
      schema_version: 2,
      report_id: item.report_id,
      task_id: item.task_id,
      workspace_id: item.workspace_id,
      worktree_path: item.worktree_path as string,
      branch: item.branch,
      base_commit: item.base_commit,
      head_commit: item.head_commit,
      generated_at: item.generated_at,
      changed_file_count: item.changed_file_count as number,
      total_bytes: item.total_bytes as number,
      files,
    };
  }
  return {
    schema_version: 1,
    report_id: item.report_id,
    task_id: item.task_id,
    workspace_id: item.workspace_id,
    branch: item.branch,
    base_commit: item.base_commit,
    head_commit: item.head_commit,
    generated_at: item.generated_at,
    changed_file_count: item.changed_file_count as number,
    total_bytes: item.total_bytes as number,
    files,
  };
}

async function describePath(root: string, path: string, gitStatus: string, totalBytes: number): Promise<{ file: ReportFile; total_bytes: number }> {
  const safePath = validateRelativePath(path);
  const candidate = join(root, safePath);
  const lexical = relative(root, candidate);
  if (lexical === '..' || lexical.startsWith('..' + sep) || isAbsolute(lexical)) {
    throw new Error('Caminho de artefato resolve para fora do worktree; relatório bloqueado.');
  }
  let info;
  try { info = await lstat(candidate); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { file: { path: safePath, git_status: gitStatus, kind: 'deleted', size_bytes: 0, sha256: null }, total_bytes: totalBytes };
    }
    throw wrapOsError(error, 'Arquivo alterado não pôde ser inspecionado; relatório bloqueado.');
  }
  if (info.isSymbolicLink()) throw new Error('Arquivo alterado é link simbólico; relatório bloqueado: ' + safePath + '.');
  if (info.isDirectory()) return { file: { path: safePath, git_status: gitStatus, kind: 'directory', size_bytes: 0, sha256: null }, total_bytes: totalBytes };
  if (!info.isFile() || info.nlink > 1) throw new Error('Arquivo alterado não é regular ou possui hard link; relatório bloqueado: ' + safePath + '.');
  if (info.size > MAX_FILE_BYTES || totalBytes + info.size > MAX_TOTAL_BYTES) {
    throw new Error('Arquivos alterados excedem os limites do relatório de 64 MiB por arquivo ou 512 MiB totais.');
  }
  let handle;
  try {
    handle = await open(candidate, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const openedBefore = await handle.stat();
    if (!openedBefore.isFile() || openedBefore.dev !== info.dev || openedBefore.ino !== info.ino) {
      throw new Error('Arquivo mudou durante a leitura do relatório: ' + safePath + '.');
    }
    const bytes = await handle.readFile();
    const openedAfter = await handle.stat();
    const after = await lstat(candidate);
    if (bytes.length !== openedBefore.size || openedAfter.size !== openedBefore.size
      || openedAfter.mtimeMs !== openedBefore.mtimeMs || after.isSymbolicLink()
      || after.dev !== openedBefore.dev || after.ino !== openedBefore.ino) {
      throw new Error('Arquivo mudou durante a leitura do relatório: ' + safePath + '.');
    }
    return {
      file: {
        path: safePath,
        git_status: gitStatus,
        kind: 'file',
        size_bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
      total_bytes: totalBytes + bytes.length,
    };
  } catch (error) {
    throw wrapOsError(error, 'Arquivo alterado não pôde ser lido; relatório bloqueado.');
  } finally { await handle?.close().catch(() => undefined); }
}

function validateReportWorktreeInput(input: unknown): ReportWorktreeInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Entrada do relatório inválida.');
  }
  const item = input as Record<string, unknown>;
  if (typeof item.task_id !== 'string'
    || !/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.task_id)
    || typeof item.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(item.workspace_id)
    || typeof item.branch !== 'string' || item.branch.length < 1 || item.branch.length > 200 || /[\u0000-\u001f]/.test(item.branch)
    || typeof item.base_commit !== 'string' || !/^[a-f0-9]{40,64}$/i.test(item.base_commit)
    || typeof item.worktree_path !== 'string' || item.worktree_path.length === 0) {
    throw new Error('Entrada do relatório inválida.');
  }
  return item as unknown as ReportWorktreeInput;
}

export async function collectExecutionReport(input: ReportWorktreeInput): Promise<ExecutionReport> {
  const validInput = validateReportWorktreeInput(input);
  let worktree: string;
  let rootInfo;
  try {
    worktree = await realpath(validInput.worktree_path);
    rootInfo = await lstat(validInput.worktree_path);
  } catch (error) {
    throw wrapOsError(error, 'Worktree do relatório não pôde ser resolvido.');
  }
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || worktree !== validInput.worktree_path) {
    throw new Error('Worktree do relatório precisa ser um diretório real.');
  }
  try {
    await assertRunnerWorkspaceSafe(worktree);
  } catch (error) {
    throw wrapOsError(error, 'Worktree do relatório não pôde ser inspecionado.');
  }
  const gitRoot = (await git(worktree, ['rev-parse', '--show-toplevel'])).trim();
  let gitRootReal: string;
  try {
    gitRootReal = await realpath(gitRoot);
  } catch {
    throw new Error('Git aponta para outra raiz; relatório bloqueado.');
  }
  if (gitRootReal !== worktree) throw new Error('Git aponta para outra raiz; relatório bloqueado.');
  const headCommit = (await git(worktree, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  if (!/^[a-f0-9]{40,64}$/i.test(headCommit) || !/^[a-f0-9]{40,64}$/i.test(validInput.base_commit)) {
    throw new Error('Revisão Git inválida para relatório.');
  }
  const statuses = parsePorcelain(await git(worktree, [
    'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=all',
  ]));
  const changedPaths = parseDiffNames(await git(worktree, [
    'diff', '--name-only', '-z', '--no-ext-diff', '--no-renames', validInput.base_commit, '--',
  ]));
  for (const path of statuses.keys()) changedPaths.add(path);
  if (changedPaths.size > MAX_CHANGED_PATHS) throw new Error('Worktree excede 10.000 caminhos alterados; relatório bloqueado.');

  const files: ReportFile[] = [];
  let totalBytes = 0;
  for (const path of [...changedPaths].sort()) {
    const result = await describePath(worktree, path, statuses.get(path) ?? 'committed', totalBytes);
    files.push(result.file);
    totalBytes = result.total_bytes;
  }
  return parseExecutionReport({
    schema_version: 2,
    report_id: randomUUID(),
    task_id: validInput.task_id,
    workspace_id: validInput.workspace_id,
    worktree_path: worktree,
    branch: validInput.branch,
    base_commit: validInput.base_commit,
    head_commit: headCommit,
    generated_at: new Date().toISOString(),
    changed_file_count: files.length,
    total_bytes: totalBytes,
    files,
  });
}

export async function saveExecutionReport(stateDirectory: string, report: ExecutionReport): Promise<string> {
  assertStateDirectory(stateDirectory);
  const validatedReport = parseExecutionReport(report);
  const content = JSON.stringify(validatedReport, null, 2) + '\n';
  if (Buffer.byteLength(content, 'utf8') > MAX_REPORT_BYTES) throw new Error('Relatório excede o limite de 16 MiB.');
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    throw wrapOsError(error, 'Diretório de estado local não pôde ser resolvido.');
  }
  const directory = join(stateRoot, 'reports');
  let directoryReal: string;
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const directoryInfo = await lstat(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
      throw new Error('Diretório local de relatórios inválido ou com permissões amplas.');
    }
    directoryReal = await realpath(directory);
  } catch (error) {
    throw wrapOsError(error, 'Diretório local de relatórios não pôde ser preparado.');
  }
  if (!withinRoot(stateRoot, directoryReal)) throw new Error('Diretório de relatórios resolve para fora do estado local.');
  const filename = basename(report.report_id) + '.json';
  const target = join(directoryReal, filename);
  const temporary = join(directoryReal, '.' + report.report_id + '.' + randomUUID() + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw wrapOsError(error, 'Relatório não pôde ser gravado.');
  }
  return target;
}

export async function readExecutionReport(path: string, stateDirectory: string): Promise<ExecutionReport> {
  if (typeof path !== 'string' || path.length === 0) {
    throw new Error('Caminho do relatório inválido.');
  }
  assertStateDirectory(stateDirectory);
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    throw wrapOsError(error, 'Diretório de estado local não pôde ser resolvido.');
  }
  const directory = join(stateRoot, 'reports');
  let directoryReal: string;
  try {
    const directoryInfo = await lstat(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
      throw new Error('Diretório local de relatórios inválido ou com permissões amplas.');
    }
    directoryReal = await realpath(directory);
  } catch (error) {
    throw wrapOsError(error, 'Diretório local de relatórios não pôde ser resolvido.');
  }
  if (!withinRoot(stateRoot, directoryReal)) throw new Error('Diretório de relatórios resolve para fora do estado local.');
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    throw wrapOsError(error, 'Relatório não pôde ser lido.');
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 16 * 1024 * 1024 || (info.mode & 0o077) !== 0) {
    throw new Error('Relatório inválido ou com permissões amplas.');
  }
  let canonical: string;
  try {
    canonical = await realpath(path);
  } catch (error) {
    throw wrapOsError(error, 'Relatório não pôde ser lido.');
  }
  if (!withinRoot(directoryReal, canonical)) throw new Error('Relatório resolve para fora do diretório local.');
  let handle;
  try {
    handle = await open(canonical, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (error) {
    throw wrapOsError(error, 'Relatório não pôde ser lido.');
  }
  let content: string;
  try {
    const opened = await handle.stat();
    const after = await lstat(canonical);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== info.dev || opened.ino !== info.ino
      || after.isSymbolicLink() || after.nlink !== 1 || after.dev !== opened.dev || after.ino !== opened.ino) {
      throw new Error('Relatório mudou durante a leitura.');
    }
    content = await handle.readFile('utf8');
  } catch (error) {
    throw wrapOsError(error, 'Relatório não pôde ser lido.');
  } finally { await handle.close().catch(() => undefined); }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Relatório inválido.');
  }
  const report = parseExecutionReport(parsed);
  // Frente 80 (GUB-010/GUB-017): o leitor único confere o vínculo
  // `report_id`×arquivo como `listExecutionReports` — conteúdo trocado entre
  // arquivos não pode ser emitido sob o ID pedido.
  if (basename(canonical) !== report.report_id + '.json') {
    throw new Error('Registro de relatório inválido: ' + basename(canonical) + '.');
  }
  return report;
}

const REPORT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Bounded validated listing of persisted reports (same private-record
// inspection bounds as gate checks/reviews). Missing state or reports
// directory yields an empty list without creating anything; a malformed
// or mismatched record fails the whole listing closed.
export async function listExecutionReports(stateDirectory: string): Promise<readonly ExecutionReport[]> {
  assertStateDirectory(stateDirectory);
  try {
    await realpath(stateDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw wrapOsError(error, 'Diretório de estado local não pôde ser resolvido.');
  }
  const entries = await readPrivateJsonRecords(stateDirectory, 'reports', REPORT_ID_PATTERN, MAX_REPORT_BYTES);
  return entries.map(({ id, value }) => {
    const report = parseExecutionReport(value);
    if (report.report_id !== id) throw new Error('Registro de relatório inválido: ' + id + '.');
    return report;
  }).sort((a, b) => b.generated_at.localeCompare(a.generated_at) || b.report_id.localeCompare(a.report_id));
}

function assertFingerprintableReport(report: unknown): asserts report is ExecutionReport {
  if (typeof report !== 'object' || report === null || Array.isArray(report)) {
    throw new Error('Relatório inválido.');
  }
}

export function executionReportFingerprint(report: ExecutionReport): string {
  assertFingerprintableReport(report);
  let payload: string | undefined;
  try {
    payload = JSON.stringify(report);
  } catch {
    throw new Error('Relatório inválido.');
  }
  if (typeof payload !== 'string') throw new Error('Relatório inválido.');
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

// AUTO-39: the snapshot deliberately excludes `schema_version` and
// `worktree_path` (provenance, not reviewed content) so a persisted v1
// report still matches a freshly collected v2 snapshot in `review run`;
// the full `executionReportFingerprint` above binds both.
export function executionReportSnapshotFingerprint(report: ExecutionReport): string {
  assertFingerprintableReport(report);
  let payload: string | undefined;
  try {
    payload = JSON.stringify({
      task_id: report.task_id,
      workspace_id: report.workspace_id,
      branch: report.branch,
      base_commit: report.base_commit,
      head_commit: report.head_commit,
      files: report.files,
    });
  } catch {
    throw new Error('Relatório inválido.');
  }
  if (typeof payload !== 'string') throw new Error('Relatório inválido.');
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}
