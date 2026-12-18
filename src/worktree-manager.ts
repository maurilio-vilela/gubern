import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { syncDirectory } from './durable-fs.js';

const execFileAsync = promisify(execFile);
const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_METADATA_BYTES = 32 * 1024;
const GIT_TIMEOUT_MS = 20_000;

export interface ManagedWorktree {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly repository_root: string;
  readonly worktree_path: string;
  readonly branch: string;
  readonly base_branch: string;
  readonly base_commit: string;
  readonly created_at: string;
}

export interface CreateWorktreeInput {
  readonly state_directory: string;
  readonly workspace_id: string;
  readonly workspace_root: string;
  readonly task_id: string;
  readonly base_branch: string;
  readonly now?: Date;
}

export interface RemoveWorktreeInput {
  readonly state_directory: string;
  readonly workspace_id: string;
  readonly workspace_root: string;
  readonly task_id: string;
}

interface GitResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

function withinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function validateIds(workspaceId: unknown, taskId: unknown): void {
  if (typeof workspaceId !== 'string' || !WORKSPACE_ID_PATTERN.test(workspaceId)) throw new Error('Workspace inválido para operação de worktree.');
  if (typeof taskId !== 'string' || !TASK_ID_PATTERN.test(taskId)) throw new Error('Task ID inválido. Use um identificador criado por gubern plan.');
}

function validateBranchName(branch: unknown, label: string): void {
  if (typeof branch !== 'string' || !branch || branch.length > 200 || branch.startsWith('-') || branch.includes('..')
    || branch.endsWith('/') || branch.endsWith('.') || branch.includes('//')
    || /[\u0000-\u0020~^:?*\\[]/.test(branch) || branch.includes('@{')) {
    throw new Error(label + ' inválido.');
  }
}

async function git(cwd: string, args: string[], disableHooks = false): Promise<GitResult> {
  const prefix = disableHooks
    ? ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null')]
    : [];
  try {
    const result = await execFileAsync('git', [...prefix, '-C', cwd, ...args], {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    });
    return { stdout: result.stdout.trim(), stderr: result.stderr.trim(), code: 0 };
  } catch (error) {
    const details = error as NodeJS.ErrnoException & { stdout?: string | Buffer; stderr?: string | Buffer; code?: number | string };
    const code = typeof details.code === 'number' ? details.code : 1;
    return {
      stdout: Buffer.isBuffer(details.stdout) ? details.stdout.toString('utf8').trim() : String(details.stdout ?? '').trim(),
      stderr: Buffer.isBuffer(details.stderr) ? details.stderr.toString('utf8').trim() : String(details.stderr ?? '').trim(),
      code,
    };
  }
}

async function gitRequired(cwd: string, args: string[], label: string, disableHooks = false): Promise<string> {
  const result = await git(cwd, args, disableHooks);
  if (result.code !== 0) {
    const reason = result.stderr || result.stdout || 'código de saída ' + result.code;
    throw new Error('Git não conseguiu ' + label + ': ' + reason);
  }
  return result.stdout;
}

function isOsError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error;
}

async function ensurePrivateDirectory(path: string, root: string): Promise<string> {
  try {
    await mkdir(path, { recursive: true, mode: 0o700 });
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Diretório gerenciado de worktrees inválido.');
    const resolved = await realpath(path);
    if (!withinRoot(root, resolved)) throw new Error('Diretório gerenciado resolve para fora do estado local.');
    await chmod(resolved, 0o700);
    return resolved;
  } catch (error) {
    if (isOsError(error)) throw new Error('Diretório gerenciado de worktrees inválido ou indisponível.');
    throw error;
  }
}

function metadataPath(stateRoot: string, workspaceId: string, taskId: string): string {
  return join(stateRoot, 'worktree-metadata', workspaceId + '-' + taskId + '.json');
}

async function writeMetadata(stateRoot: string, metadata: ManagedWorktree): Promise<void> {
  const directory = await ensurePrivateDirectory(join(stateRoot, 'worktree-metadata'), stateRoot);
  const filename = basename(metadataPath(stateRoot, metadata.workspace_id, metadata.task_id));
  const target = join(directory, filename);
  const temporary = join(directory, '.' + filename + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(metadata, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    try {
      await lstat(target);
      throw new Error('Já existem metadados para esta tarefa; não serão sobrescritos.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const targetInfo = await lstat(directory);
    if (!targetInfo.isDirectory() || targetInfo.isSymbolicLink()) throw new Error('Diretório de metadados mudou durante a gravação.');
    await rename(temporary, target);
    await syncDirectory(dirname(target));
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    if (isOsError(error)) throw new Error('Não foi possível registrar os metadados do worktree.');
    throw error;
  }
}

async function readMetadataFile(path: string, stateRoot: string): Promise<ManagedWorktree> {
  const directoryPath = join(stateRoot, 'worktree-metadata');
  let directoryInfo: Awaited<ReturnType<typeof lstat>>;
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    directoryInfo = await lstat(directoryPath);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
      throw new Error('Diretório de metadados de worktree inválido ou com permissões amplas.');
    }
    const directoryReal = await realpath(directoryPath);
    if (!withinRoot(stateRoot, directoryReal)) throw new Error('Metadados de worktree resolvem para fora do estado local.');
    info = await lstat(path);
  } catch (error) {
    if (isOsError(error)) throw new Error('Metadados de worktree indisponíveis.');
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > MAX_METADATA_BYTES || (info.mode & 0o077) !== 0) {
    throw new Error('Metadados de worktree inválidos ou com permissões amplas.');
  }
  let raw: string;
  try {
    const handle = await open(path, 'r');
    try {
      const opened = await handle.stat();
      const after = await lstat(path);
      if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== info.dev || opened.ino !== info.ino
        || after.isSymbolicLink() || after.nlink !== 1 || after.dev !== opened.dev || after.ino !== opened.ino) {
        throw new Error('Metadados de worktree mudaram durante a leitura.');
      }
      raw = await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (isOsError(error)) throw new Error('Metadados de worktree indisponíveis.');
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw!);
  } catch {
    throw new Error('Metadados de worktree inválidos.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Metadados de worktree inválidos.');
  const item = value as Record<string, unknown>;
  // Forma fechada do writer (`createManagedWorktree`): exatamente os oito
  // campos, branch derivada de workspace×tarefa, base_commit hex minúsculo
  // do Git e created_at canônico de `toISOString()`. Campo extra, timestamp
  // não-canônico ou branch divergente fecham a leitura (Frente 82).
  const expectedKeys = new Set([
    'task_id', 'workspace_id', 'repository_root', 'worktree_path',
    'branch', 'base_branch', 'base_commit', 'created_at',
  ]);
  if (Object.keys(item).length !== expectedKeys.size || Object.keys(item).some((key) => !expectedKeys.has(key))) {
    throw new Error('Metadados de worktree inválidos.');
  }
  if (typeof item.workspace_id !== 'string' || typeof item.task_id !== 'string') throw new Error('Metadados de worktree sem identidade.');
  validateIds(item.workspace_id, item.task_id);
  if (typeof item.repository_root !== 'string' || !isAbsolute(item.repository_root)
    || typeof item.worktree_path !== 'string' || !isAbsolute(item.worktree_path)
    || typeof item.branch !== 'string' || typeof item.base_branch !== 'string'
    || typeof item.base_commit !== 'string' || typeof item.created_at !== 'string') {
    throw new Error('Metadados de worktree incompletos.');
  }
  validateBranchName(item.branch, 'Branch');
  validateBranchName(item.base_branch, 'Branch base');
  if (item.branch !== 'gubern/' + item.workspace_id + '/' + item.task_id) {
    throw new Error('Branch de metadados de worktree inválida.');
  }
  if (!/^[a-f0-9]{40,64}$/.test(item.base_commit)
    || !Number.isFinite(Date.parse(item.created_at))
    || new Date(item.created_at).toISOString() !== item.created_at) {
    throw new Error('Metadados de worktree contêm revisão ou data inválida.');
  }
  return item as unknown as ManagedWorktree;
}

function parseWorktreeList(content: string): Array<{ path: string; branch?: string }> {
  const entries: Array<{ path: string; branch?: string }> = [];
  let current: { path?: string; branch?: string } = {};
  for (const line of content.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current.path) entries.push({ path: current.path, ...(current.branch ? { branch: current.branch } : {}) });
      current = { path: line.slice('worktree '.length) };
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
    } else if (line === '') {
      if (current.path) entries.push({ path: current.path, ...(current.branch ? { branch: current.branch } : {}) });
      current = {};
    }
  }
  if (current.path) entries.push({ path: current.path, ...(current.branch ? { branch: current.branch } : {}) });
  return entries;
}

export async function createManagedWorktree(input: CreateWorktreeInput): Promise<ManagedWorktree> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Entrada de criação de worktree inválida.');
  if (typeof input.state_directory !== 'string' || !input.state_directory
    || typeof input.workspace_root !== 'string' || !input.workspace_root) {
    throw new Error('Diretórios de estado ou workspace inválidos para criar worktree.');
  }
  if (input.now !== undefined && (!(input.now instanceof Date) || Number.isNaN(input.now.getTime()))) {
    throw new Error('Data de criação do worktree inválida.');
  }
  validateIds(input.workspace_id, input.task_id);
  validateBranchName(input.base_branch, 'Branch base');
  const stateRoot = await realpath(input.state_directory).catch(() => { throw new Error('Diretório de estado local inválido ou indisponível.'); });
  const workspaceRoot = await realpath(input.workspace_root).catch(() => { throw new Error('Diretório do workspace inválido ou indisponível.'); });
  const repositoryRoot = await realpath(await gitRequired(workspaceRoot, ['rev-parse', '--show-toplevel'], 'identificar a raiz do repositório'));
  const baseCommit = await gitRequired(repositoryRoot, ['rev-parse', '--verify', 'refs/heads/' + input.base_branch + '^{commit}'], 'localizar a branch base');
  if (!/^[a-f0-9]{40,64}$/i.test(baseCommit)) throw new Error('Git retornou um commit base inválido.');

  const metadataDirectory = await ensurePrivateDirectory(join(stateRoot, 'worktree-metadata'), stateRoot);
  const metadataFile = join(metadataDirectory, input.workspace_id + '-' + input.task_id + '.json');
  try {
    await lstat(metadataFile);
    throw new Error('Já existem metadados para esta tarefa; nenhuma alteração foi feita.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      if (isOsError(error)) throw new Error('Não foi possível verificar o estado local do worktree.');
      throw error;
    }
  }
  const worktreesRoot = await ensurePrivateDirectory(join(stateRoot, 'worktrees'), stateRoot);
  const workspaceWorktrees = await ensurePrivateDirectory(join(worktreesRoot, input.workspace_id), worktreesRoot);
  const targetPath = join(workspaceWorktrees, input.task_id);
  try {
    await lstat(targetPath);
    throw new Error('Já existe um diretório para esta tarefa; nenhuma alteração foi feita.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      if (isOsError(error)) throw new Error('Não foi possível verificar o estado local do worktree.');
      throw error;
    }
  }
  if (await gitRequired(repositoryRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/gubern/' + input.workspace_id + '/' + input.task_id], 'verificar a branch gerenciada')) {
    throw new Error('A branch gerenciada para esta tarefa já existe.');
  }

  const relativeTarget = relative(repositoryRoot, targetPath);
  if (withinRoot(repositoryRoot, targetPath)) {
    const ignored = await git(repositoryRoot, ['check-ignore', '-q', '--', relativeTarget]);
    if (ignored.code !== 0) throw new Error('O diretório de worktrees fica dentro do repositório, mas não é ignorado pelo Git. Inclua .gubern/ no .gitignore antes de continuar.');
  }

  const branch = 'gubern/' + input.workspace_id + '/' + input.task_id;
  const worktreeList = parseWorktreeList(await gitRequired(repositoryRoot, ['worktree', 'list', '--porcelain'], 'listar worktrees'));
  if (worktreeList.some((item) => item.branch === branch)) throw new Error('A branch já está associada a outro worktree.');

  await gitRequired(repositoryRoot, ['worktree', 'add', '-b', branch, targetPath, baseCommit], 'criar o worktree', true);
  const worktreeReal = await realpath(targetPath);
  // Rollback (AUTO-06): a branch nasceu nesta chamada (`-b` acima; o pre-check
  // provou que ela nao existia antes). Remove o worktree e, somente se a
  // branch ainda apontar exatamente para baseCommit, apaga tambem a branch —
  // divergente ou ilegivel e retida (nunca apagar trabalho alheio); o retorno
  // false vira nota honesta na mensagem de erro.
  const rollbackCreatedWorktree = async (): Promise<boolean> => {
    await git(repositoryRoot, ['worktree', 'remove', worktreeReal], true);
    const current = await git(repositoryRoot, ['rev-parse', '--verify', 'refs/heads/' + branch + '^{commit}'], true);
    if (current.code !== 0 || current.stdout.toLowerCase() !== baseCommit.toLowerCase()) return false;
    const deleted = await git(repositoryRoot, ['branch', '-D', branch], true);
    return deleted.code === 0;
  };
  if (!withinRoot(stateRoot, worktreeReal)) {
    const branchReverted = await rollbackCreatedWorktree();
    throw new Error('O worktree criado resolveu para fora do estado local; criação revertida.'
      + (branchReverted ? '' : ' A branch gerenciada foi retida porque não aponta mais para o commit base.'));
  }

  const metadata: ManagedWorktree = {
    task_id: input.task_id,
    workspace_id: input.workspace_id,
    repository_root: repositoryRoot,
    worktree_path: worktreeReal,
    branch,
    base_branch: input.base_branch,
    base_commit: baseCommit,
    created_at: (input.now ?? new Date()).toISOString(),
  };
  try {
    await writeMetadata(stateRoot, metadata);
  } catch (error) {
    const branchReverted = await rollbackCreatedWorktree();
    throw new Error('Worktree criado, mas não foi possível registrar seus metadados; diretório revertido. '
      + (error instanceof Error ? error.message : String(error))
      + (branchReverted ? '' : ' A branch gerenciada foi retida porque não aponta mais para o commit base.'));
  }
  return metadata;
}

export interface InspectWorkspaceRepositoryInput {
  readonly workspace_root: string;
  readonly default_branch: string;
  readonly state_directory: string;
}

export interface WorkspaceRepositoryInspection {
  readonly is_repository: boolean;
  readonly branch_name_valid: boolean;
  readonly branch_exists: boolean;
  readonly state_inside_repository: boolean;
  readonly state_ignored: boolean;
}

/**
 * Read-only readiness inspection for `gubern workspace validate`. It reuses the same
 * Git helpers, argument style and limits as createManagedWorktree (no shell, hooks
 * disabled, bounded timeout/buffer), never writes to the workspace or to local state,
 * and returns metadata-only booleans so the CLI can compose messages without paths
 * or Git stderr.
 */
export async function inspectWorkspaceRepository(
  input: InspectWorkspaceRepositoryInput,
): Promise<WorkspaceRepositoryInspection> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Entrada de inspeção de workspace inválida.');
  const workspaceRoot = await realpath(input.workspace_root).catch(() => undefined);
  if (!workspaceRoot) throw new Error('Não foi possível resolver o diretório do workspace para inspeção.');
  const branchNameValid = (() => {
    try { validateBranchName(input.default_branch, 'Branch base'); return true; } catch { return false; }
  })();
  const toplevel = await git(workspaceRoot, ['rev-parse', '--show-toplevel'], true);
  if (toplevel.code !== 0 || !toplevel.stdout) {
    return { is_repository: false, branch_name_valid: branchNameValid, branch_exists: false, state_inside_repository: false, state_ignored: false };
  }
  const repositoryRoot = await realpath(toplevel.stdout).catch(() => undefined);
  if (!repositoryRoot) {
    return { is_repository: false, branch_name_valid: branchNameValid, branch_exists: false, state_inside_repository: false, state_ignored: false };
  }
  const branchCommit: GitResult = branchNameValid
    ? await git(repositoryRoot, ['rev-parse', '--verify', 'refs/heads/' + input.default_branch + '^{commit}'], true)
    : { stdout: '', stderr: '', code: 1 };
  const branchExists = branchCommit.code === 0 && /^[a-f0-9]{40,64}$/i.test(branchCommit.stdout);
  let statePath = typeof input.state_directory === 'string' ? input.state_directory : '';
  try { statePath = await realpath(input.state_directory); } catch { /* read-only: state may not exist yet; keep the lexical path */ }
  const stateInsideRepository = withinRoot(repositoryRoot, statePath);
  let stateIgnored = false;
  if (stateInsideRepository) {
    const relativeState = relative(repositoryRoot, statePath) || '.';
    const ignored = await git(repositoryRoot, ['check-ignore', '-q', '--', relativeState], true);
    stateIgnored = ignored.code === 0;
  }
  return {
    is_repository: true,
    branch_name_valid: branchNameValid,
    branch_exists: branchExists,
    state_inside_repository: stateInsideRepository,
    state_ignored: stateIgnored,
  };
}

export async function listManagedWorktrees(stateDirectory: string): Promise<readonly ManagedWorktree[]> {
  if (typeof stateDirectory !== 'string' || !stateDirectory) throw new Error('Diretório de estado inválido para listar worktrees.');
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura em projeto vazio):
    // nenhum worktree gerenciado, sem criar estado. Os demais chamadores
    // preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    if (isOsError(error)) throw new Error('Diretório de estado local indisponível.');
    throw error;
  }
  const directory = join(stateRoot, 'worktree-metadata');
  let entries: string[];
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) throw new Error('Diretório de metadados de worktree inválido.');
    const directoryReal = await realpath(directory);
    if (!withinRoot(stateRoot, directoryReal)) throw new Error('Diretório de metadados resolve para fora do estado local.');
    entries = await readdir(directoryReal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    if (isOsError(error)) throw new Error('Diretório de metadados de worktree indisponível.');
    throw error;
  }
  const records: ManagedWorktree[] = [];
  for (const name of entries.filter((entry) => entry.endsWith('.json')).sort()) {
    if (name.includes('/') || name.includes('\\')) throw new Error('Nome de metadados de worktree inválido.');
    const path = join(directory, name);
    const metadata = await readMetadataFile(path, stateRoot);
    const expectedName = metadata.workspace_id + '-' + metadata.task_id + '.json';
    if (name !== expectedName) throw new Error('Nome do arquivo de metadados não corresponde à tarefa.');
    const expectedPath = join(stateRoot, 'worktrees', metadata.workspace_id, metadata.task_id);
    if (metadata.worktree_path !== expectedPath) throw new Error('Caminho de worktree registrado não corresponde ao estado local.');
    records.push(metadata);
  }
  return records;
}

export interface ManagedWorktreeListFilter {
  readonly workspace_id?: string;
}

// Filtro somente leitura de `worktree list --workspace` (fatia local do
// GUB-006): projeção pura sobre os registros já validados por
// `listManagedWorktrees`; não escreve estado, não transiciona nem despacha,
// preserva a ordem dos registros e falha fechada em workspace fora do
// contrato. Um registro inválido continua bloqueando a leitura antes do
// filtro, pois a validação ocorre em `listManagedWorktrees`.
export function filterManagedWorktrees(
  records: readonly ManagedWorktree[],
  filter: ManagedWorktreeListFilter = {},
): readonly ManagedWorktree[] {
  if (!Array.isArray(records)) throw new Error('Registros de worktree inválidos para filtro.');
  if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) {
    throw new Error('Filtro de workspace inválido para worktree list.');
  }
  if (filter.workspace_id !== undefined
    && (typeof filter.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(filter.workspace_id))) {
    throw new Error('Filtro de workspace inválido para worktree list.');
  }
  const selected: ManagedWorktree[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const candidate: unknown = records[index];
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      throw new Error('Registros de worktree inválidos para filtro.');
    }
    const record = candidate as ManagedWorktree;
    if (typeof record.workspace_id !== 'string') {
      throw new Error('Registros de worktree inválidos para filtro.');
    }
    if (filter.workspace_id === undefined || record.workspace_id === filter.workspace_id) selected.push(record);
  }
  return selected;
}

async function acquireWorktreeRemovalLock(
  stateRoot: string,
  workspaceId: string,
  taskId: string,
): Promise<() => Promise<void>> {
  const directory = join(stateRoot, 'runner-locks');
  let info: Awaited<ReturnType<typeof lstat>>;
  let realDirectory: string;
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
      throw new Error('Diretório de locks do runner inválido ou com permissões amplas.');
    }
    realDirectory = await realpath(directory);
  } catch (error) {
    if (isOsError(error)) throw new Error('Não foi possível adquirir o lock de remoção do worktree.');
    throw error;
  }
  if (!withinRoot(stateRoot, realDirectory)) throw new Error('Diretório de locks resolve para fora do estado local.');
  const lockPath = join(realDirectory, workspaceId + '-' + taskId + '.lock');
  const payload = JSON.stringify({
    workspace_id: workspaceId,
    task_id: taskId,
    operation: 'worktree-remove',
    pid: process.pid,
    started_at: new Date().toISOString(),
  }) + '\n';
  for (let attempt = 1; attempt <= WORKTREE_LOCK_MAX_ATTEMPTS; attempt += 1) {
    try {
      const acquired = await publishWorktreeLock(lockPath, payload);
      let released = false;
      return async (): Promise<void> => {
        if (released) return;
        released = true;
        await acquired.handle.close().catch(() => undefined);
        try {
          const current = await lstat(lockPath);
          if (current.dev === acquired.dev && current.ino === acquired.ino) {
            await rm(lockPath, { force: true });
          }
        } catch { /* lock já removido ou substituído: nunca apagar o lock alheio */ }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        // Contenção: classifica abaixo (vazio estável é recuperável, AUTO-05).
      } else if (isOsError(error)) {
        throw new Error('Não foi possível adquirir o lock de remoção do worktree.');
      } else {
        throw error;
      }
    }
    const inspected = await inspectEmptyWorktreeLock(lockPath);
    if (inspected.kind === 'missing') continue;
    if (inspected.kind !== 'empty') throw new Error(WORKTREE_LOCK_BUSY);
    await delayWorktreeLock(WORKTREE_LOCK_EMPTY_GRACE_MS);
    const again = await inspectEmptyWorktreeLock(lockPath);
    if (again.kind === 'empty' && again.identity === inspected.identity
      && await stealEmptyWorktreeLock(lockPath, again)) {
      continue;
    }
    if (again.kind === 'occupied') throw new Error(WORKTREE_LOCK_BUSY);
    // Sumiu (liberado na janela) ou trocou de identidade: retenta publicar
    // dentro do teto de tentativas; esgotado, falha fechado abaixo.
  }
  throw new Error(WORKTREE_LOCK_BUSY);
}

// AUTO-05 (mesmo protocolo do AUTO-01 no Event Ledger e da C7-17 na fila de
// tarefas): o lock nunca nasce vazio — o detentor grava o payload num
// temporário `<lock>.tmp.<uuid>` e o publica com `link` (atômico, EEXIST se
// já existe); um lock vazio só pode ser resíduo do escritor antigo morto
// entre o `wx` e a gravação do dono, e o contendente o rouba somente quando
// a identidade permanece estável por toda a grace de 250 ms e numa
// reconferência de 30 ms (rename verificado). Vazio instável, permissivo,
// symlink ou malformado não-vazio segue fail-closed sem mutação.
const WORKTREE_LOCK_EMPTY_GRACE_MS = 250;
const WORKTREE_LOCK_STABLE_MS = 30;
const WORKTREE_LOCK_MAX_ATTEMPTS = 4;
const WORKTREE_LOCK_BUSY = 'A tarefa possui execução runner ativa ou lock residual; não remova o worktree até inspecionar o lock.';

function delayWorktreeLock(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

type EmptyWorktreeLockInspection =
  | { readonly kind: 'missing' }
  | { readonly kind: 'occupied' }
  | { readonly kind: 'empty'; readonly identity: string; readonly dev: number; readonly ino: number };

async function inspectEmptyWorktreeLock(lockPath: string): Promise<EmptyWorktreeLockInspection> {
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
async function stealEmptyWorktreeLock(
  lockPath: string,
  first: Extract<EmptyWorktreeLockInspection, { kind: 'empty' }>,
): Promise<boolean> {
  await delayWorktreeLock(WORKTREE_LOCK_STABLE_MS);
  const second = await inspectEmptyWorktreeLock(lockPath);
  if (second.kind !== 'empty' || second.identity !== first.identity) return false;
  const stalePath = lockPath + '.stale.' + randomUUID();
  try { await rename(lockPath, stalePath); }
  catch { return false; }
  let moved: Awaited<ReturnType<typeof lstat>>;
  try { moved = await lstat(stalePath); }
  catch { return false; }
  if (moved.dev !== first.dev || moved.ino !== first.ino) {
    try { await link(stalePath, lockPath); await rm(stalePath, { force: true }); }
    catch { /* best effort: restauração impossível não adquire este lock */ }
    return false;
  }
  await rm(stalePath, { force: true }).catch(() => undefined);
  return true;
}

// AUTO-05: publica o payload completo via link(tmp, lock); `EEXIST` do link é
// a contenção. Em qualquer falha o temporário é removido e o lock alheio
// nunca é tocado.
async function publishWorktreeLock(lockPath: string, payload: string): Promise<{
  readonly handle: Awaited<ReturnType<typeof open>>;
  readonly dev: number;
  readonly ino: number;
}> {
  const tmpPath = lockPath + '.tmp.' + randomUUID();
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(tmpPath, 'wx', 0o600);
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    const tmpStat = await handle.stat();
    await link(tmpPath, lockPath);
    await rm(tmpPath, { force: true }).catch(() => undefined);
    return { handle, dev: tmpStat.dev, ino: tmpStat.ino };
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function removeManagedWorktree(input: RemoveWorktreeInput): Promise<ManagedWorktree> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Entrada de remoção de worktree inválida.');
  if (typeof input.state_directory !== 'string' || !input.state_directory
    || typeof input.workspace_root !== 'string' || !input.workspace_root) {
    throw new Error('Diretórios de estado ou workspace inválidos para remover worktree.');
  }
  validateIds(input.workspace_id, input.task_id);
  const stateRoot = await realpath(input.state_directory).catch(() => { throw new Error('Diretório de estado local inválido ou indisponível.'); });
  const releaseLock = await acquireWorktreeRemovalLock(stateRoot, input.workspace_id, input.task_id);
  try {
    const metadataFile = metadataPath(stateRoot, input.workspace_id, input.task_id);
    const metadata = await readMetadataFile(metadataFile, stateRoot);
    if (metadata.workspace_id !== input.workspace_id || metadata.task_id !== input.task_id) {
      throw new Error('Metadados não correspondem à tarefa solicitada.');
    }
    const workspaceRoot = await realpath(input.workspace_root).catch(() => { throw new Error('Diretório do workspace inválido ou indisponível.'); });
    const repositoryRoot = await realpath(await gitRequired(workspaceRoot, ['rev-parse', '--show-toplevel'], 'identificar a raiz do repositório'));
    if (repositoryRoot !== metadata.repository_root) throw new Error('O workspace aponta para um repositório diferente do worktree registrado.');
    const worktreeParent = join(stateRoot, 'worktrees', input.workspace_id);
    const parentInfo = await lstat(worktreeParent).catch(() => { throw new Error('Diretório pai do worktree inválido.'); });
    if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) throw new Error('Diretório pai do worktree inválido.');
    const worktreeParentReal = await realpath(worktreeParent);
    if (!withinRoot(stateRoot, worktreeParentReal)) throw new Error('Diretório pai do worktree resolve para fora do estado local.');
    const expectedPath = join(worktreeParentReal, input.task_id);
    if (metadata.worktree_path !== expectedPath) throw new Error('Caminho registrado não corresponde ao caminho gerenciado.');
    const worktreeInfo = await lstat(expectedPath).catch(() => { throw new Error('Diretório do worktree inválido.'); });
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink()) throw new Error('Diretório do worktree inválido.');
    const worktreePath = await realpath(expectedPath);
    if (!withinRoot(stateRoot, worktreePath)) throw new Error('Worktree resolve para fora do estado local.');

    const registered = parseWorktreeList(await gitRequired(repositoryRoot, ['worktree', 'list', '--porcelain'], 'validar o registro do worktree'));
    const entry = registered.find((item) => item.path === worktreePath);
    if (!entry || entry.branch !== metadata.branch) throw new Error('Git não confirma que este diretório pertence ao worktree gerenciado esperado.');
    const status = await gitRequired(worktreePath, ['status', '--porcelain', '--untracked-files=all'], 'verificar alterações locais');
    if (status) throw new Error('Worktree possui alterações ou arquivos não rastreados. Faça commit ou limpe os arquivos antes de remover; nada foi apagado.');
    await gitRequired(repositoryRoot, ['worktree', 'remove', worktreePath], 'remover o worktree', true);
    await rm(metadataFile);
    return metadata;
  } finally {
    await releaseLock();
  }
}
