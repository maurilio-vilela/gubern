import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import { access, link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { syncDirectory } from './durable-fs.js';
import { readPrivateJsonRecords } from './local-records.js';
import type { OwnerRuntimeExecutionPlan } from './owner-runtime-home.js';

const execFileAsync = promisify(execFile);
const PROFILE_FILE = 'runner-profiles.yaml';
const MAX_PROFILE_FILE_BYTES = 256 * 1024;
const MAX_PROFILE_COUNT = 64;
const MAX_PROFILE_ARGUMENTS = 64;
const MAX_ARGUMENT_LENGTH = 2048;
const MAX_ARGUMENT_BYTES = 8192;
const SYSTEM_ROOTS = ['/usr', '/bin', '/sbin'];
const TOOL_DIRECTORIES = ['/usr/bin', '/bin', '/usr/local/bin', '/usr/sbin', '/sbin'];
const MAX_WORKSPACE_SCAN_ENTRIES = 50_000;
const MAX_WORKSPACE_SCAN_DEPTH = 32;
const SAFE_ENV_TEMPLATES = new Set(['.env.example', '.env.sample', '.env.template']);
const BLOCKED_EXECUTABLES = new Set([
  'sh', 'bash', 'dash', 'zsh', 'fish', 'ash', 'csh', 'tcsh', 'pwsh', 'powershell',
  'cmd', 'cmd.exe', 'env', 'sudo', 'su', 'doas', 'pkexec', 'mount', 'umount',
  'chroot', 'nsenter', 'unshare', 'bwrap', 'prlimit',
]);

/** Política opt-in de retry automático do perfil (ADR-0030); teto rígido do contrato: 1..3. */
export interface AutomaticRetryPolicy {
  readonly max_automatic_attempts: number;
}

export const AUTOMATIC_RETRY_DEFAULT_MAX_ATTEMPTS = 2;
export const AUTOMATIC_RETRY_MIN_MAX_ATTEMPTS = 1;
export const AUTOMATIC_RETRY_MAX_MAX_ATTEMPTS = 3;

export interface RunnerProfile {
  readonly id: string;
  readonly executable: string;
  readonly args: readonly string[];
  /** Opt-in de protocolo NDJSON do runtime (ADR-0029); ausente significa a versão 1. */
  readonly protocol_version?: 1 | 2;
  /** Opt-in de retry automático (ADR-0030); ausente significa desabilitado. Somente perfis v2 são elegíveis. */
  readonly automatic_retry?: AutomaticRetryPolicy;
  /**
   * Declaração do dono sobre o que o runtime deste perfil lê (docs/58 §12): `none` quando o perfil não
   * dá ao runtime ferramenta web nem rede além do modelo. Ausente vale `reads` (conservador). O GUBERN
   * não verifica os argumentos do CLI; a declaração é responsabilidade de quem configura o perfil.
   */
  readonly external_content?: 'none' | 'reads';
  readonly timeout_seconds: number;
  readonly cpu_seconds: number;
  readonly memory_mb: number;
  readonly process_limit: number;
  readonly file_size_mb: number;
  readonly max_output_bytes: number;
}

export interface SandboxTools {
  readonly bwrap_path: string;
  readonly prlimit_path: string;
}

export interface SandboxProbe {
  readonly available: boolean;
  readonly tools?: SandboxTools;
  readonly detail: string;
}

export type RunnerResultStatus = 'completed' | 'failed' | 'timed_out' | 'output_limit' | 'cancelled' | 'spawn_error';

export interface RunnerResult {
  readonly status: RunnerResultStatus;
  readonly exit_code: number | null;
  readonly signal: string | null;
  readonly duration_ms: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdout_bytes: number;
  readonly stderr_bytes: number;
  readonly command_sha256: string;
}

export interface RunnerRunRecord {
  readonly schema_version: 1;
  readonly run_id: string;
  readonly task_id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly command_sha256: string;
  readonly status: 'running' | RunnerResultStatus;
  readonly started_at: string;
  readonly finished_at?: string;
  readonly duration_ms?: number;
  readonly exit_code?: number | null;
  readonly signal?: string | null;
  readonly stdout_bytes?: number;
  readonly stderr_bytes?: number;
}

export interface RunnerSpawnDependencies {
  readonly spawn_process?: typeof spawn;
  readonly signal_process_group?: (pid: number, signal: NodeJS.Signals) => void;
  readonly stdin_data?: string;
  readonly on_stdout?: (chunk: Buffer) => void;
  readonly abort_signal?: AbortSignal;
  readonly workspace_access?: 'read-write' | 'read-only';
  /**
   * Modo perfil de dono (ADR-0039, docs/51 §12). Ausente = caminho padrão, sem rede e com HOME=/tmp.
   * Presente: o processo precisa rodar como o usuário dedicado do plano, o HOME dele é montado e a
   * rede do namespace é compartilhada, contando com o firewall por UID declarado no plano.
   */
  readonly owner_plan?: OwnerRuntimeExecutionPlan;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWithinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function isIntegerBetween(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function validateProfileId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value);
}

/**
 * Normaliza a política automática de um perfil já construído (ADR-0030):
 * ausente = desabilitado; bloco presente sem o campo = padrão do contrato;
 * qualquer forma inválida falha fechado, nunca é corrigida para o padrão.
 */
export function normalizedAutomaticRetryPolicy(value: unknown): AutomaticRetryPolicy | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || Object.keys(value).some((key) => key !== 'max_automatic_attempts')) {
    throw new Error('Política de retry automático inválida no perfil runner.');
  }
  const maximum = value.max_automatic_attempts === undefined
    ? AUTOMATIC_RETRY_DEFAULT_MAX_ATTEMPTS
    : value.max_automatic_attempts;
  if (!isIntegerBetween(maximum, AUTOMATIC_RETRY_MIN_MAX_ATTEMPTS, AUTOMATIC_RETRY_MAX_MAX_ATTEMPTS)) {
    throw new Error('Política de retry automático inválida no perfil runner.');
  }
  return { max_automatic_attempts: maximum };
}

export function parseRunnerProfiles(value: unknown): readonly RunnerProfile[] {
  // Frente 86 (GUB-005/GUB-017): subconjunto fechado também no nível superior
  // — só `version` e `profiles`, como o exemplo versionado.
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.profiles) || value.profiles.length > MAX_PROFILE_COUNT
    || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'version') || !Object.hasOwn(value, 'profiles')) {
    throw new Error('Registry de runner inválido: esperado version: 1 e profiles em lista.');
  }
  const ids = new Set<string>();
  return value.profiles.map((item, index) => {
    if (!isRecord(item)) throw new Error('Perfil runner ' + index + ' precisa ser um objeto.');
    const allowed = new Set([
      'id', 'executable', 'args', 'timeout_seconds', 'cpu_seconds', 'memory_mb',
      'process_limit', 'file_size_mb', 'max_output_bytes',
    ]);
    const optional = new Set(['protocol_version', 'automatic_retry', 'external_content']);
    if (Object.keys(item).some((key) => !allowed.has(key) && !optional.has(key))
      || [...allowed].some((key) => !Object.hasOwn(item, key))) {
      throw new Error('Perfil runner ' + index + ' contém campos ausentes ou não reconhecidos.');
    }
    if (item.protocol_version !== undefined && item.protocol_version !== 1 && item.protocol_version !== 2) {
      throw new Error('Versão de protocolo inválida no perfil runner ' + index + '.');
    }
    if (item.external_content !== undefined && item.external_content !== 'none' && item.external_content !== 'reads') {
      throw new Error('external_content inválido no perfil runner ' + index + ': use none ou reads.');
    }
    let automaticRetry: AutomaticRetryPolicy | undefined;
    if (item.automatic_retry !== undefined) {
      try {
        automaticRetry = normalizedAutomaticRetryPolicy(item.automatic_retry);
      } catch {
        throw new Error('Política de retry automático inválida no perfil runner ' + index + '.');
      }
    }
    if (!validateProfileId(item.id) || ids.has(item.id)) throw new Error('ID de perfil runner inválido ou duplicado.');
    ids.add(item.id);
    if (typeof item.executable !== 'string' || !isAbsolute(item.executable)
      || item.executable.trim() !== item.executable || item.executable.includes('\u0000')) {
      throw new Error('O executável do perfil ' + item.id + ' precisa ser um caminho absoluto válido.');
    }
    const executableName = item.executable.split(/[\\/]/).at(-1)?.toLowerCase() ?? '';
    if (BLOCKED_EXECUTABLES.has(executableName)) {
      throw new Error('Executável de shell ou de elevação bloqueado no perfil ' + item.id + '.');
    }
    if (!Array.isArray(item.args) || item.args.length > MAX_PROFILE_ARGUMENTS
      || item.args.some((argument) => typeof argument !== 'string'
        || argument.length > MAX_ARGUMENT_LENGTH || argument.includes('\u0000'))) {
      throw new Error('Argumentos inválidos no perfil ' + item.id + '.');
    }
    const args = item.args as string[];
    if (args.reduce((total, argument) => total + Buffer.byteLength(argument, 'utf8'), 0) > MAX_ARGUMENT_BYTES
      || args.some((argument) => /\$\{[^}]*\}|\{\{[^}]*\}\}/.test(argument))) {
      throw new Error('Argumentos excedem os limites ou contêm interpolação dinâmica no perfil ' + item.id + '.');
    }
    if (!isIntegerBetween(item.timeout_seconds, 1, 3600)
      || !isIntegerBetween(item.cpu_seconds, 1, 3600)
      || item.cpu_seconds > item.timeout_seconds
      || !isIntegerBetween(item.memory_mb, 256, 8192)
      || !isIntegerBetween(item.process_limit, 1, 256)
      || !isIntegerBetween(item.file_size_mb, 1, 1024)
      || !isIntegerBetween(item.max_output_bytes, 1024, 1024 * 1024)) {
      throw new Error('Limites inválidos no perfil ' + item.id + '.');
    }
    return {
      id: item.id,
      executable: item.executable,
      args: [...args],
      ...(item.protocol_version !== undefined ? { protocol_version: item.protocol_version as 1 | 2 } : {}),
      ...(automaticRetry !== undefined ? { automatic_retry: automaticRetry } : {}),
      ...(item.external_content !== undefined ? { external_content: item.external_content as 'none' | 'reads' } : {}),
      timeout_seconds: item.timeout_seconds,
      cpu_seconds: item.cpu_seconds,
      memory_mb: item.memory_mb,
      process_limit: item.process_limit,
      file_size_mb: item.file_size_mb,
      max_output_bytes: item.max_output_bytes,
    };
  });
}

export async function loadRunnerProfiles(stateDirectory: string): Promise<readonly RunnerProfile[]> {
  let stateRoot: string;
  try {
    stateRoot = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura em projeto vazio):
    // nenhum perfil configurado, sem criar estado. Os demais chamadores
    // preparam o estado antes e não dependem deste ENOENT. Um estado
    // existente sem `runner-profiles.yaml` continua falhando fechado abaixo.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const profilePath = join(stateRoot, PROFILE_FILE);
  let info;
  try { info = await lstat(profilePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de perfis não encontrado. Execute gubern init e configure .gubern/' + PROFILE_FILE + '.');
    }
    throw error;
  }
  // Frente 86: `nlink=1` e reconferência completa no handle aberto,
  // espelhando reviewers/skills — hardlink para fora do estado é
  // adulteração detectável, não um segundo nome legítimo do catálogo.
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > MAX_PROFILE_FILE_BYTES || (info.mode & 0o077) !== 0) {
    throw new Error('Registry de perfis inválido: use arquivo regular com permissões 0600 e até 256 KiB.');
  }
  const canonicalPath = await realpath(profilePath);
  if (!isWithinRoot(stateRoot, canonicalPath)) throw new Error('Registry de perfis resolve para fora do estado local.');
  const opened = await open(profilePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let content: string;
  try {
    const after = await opened.stat();
    if (!after.isFile() || after.nlink !== 1 || after.dev !== info.dev || after.ino !== info.ino
      || after.size > MAX_PROFILE_FILE_BYTES || (after.mode & 0o077) !== 0) {
      throw new Error('Registry de perfis mudou durante a leitura.');
    }
    content = await opened.readFile('utf8');
  } finally {
    await opened.close();
  }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido no registry de perfis runner.'); }
  const profiles = parseRunnerProfiles(parsed);
  for (const profile of profiles) {
    const executableReal = await realpath(profile.executable).catch(() => {
      throw new Error('Executável não encontrado para o perfil ' + profile.id + '.');
    });
    if (!SYSTEM_ROOTS.some((root) => isWithinRoot(root, executableReal))) {
      throw new Error('Executável do perfil ' + profile.id + ' precisa estar em /usr, /bin ou /sbin; diretórios de usuário não são montados.');
    }
    const executableInfo = await stat(executableReal);
    if (!executableInfo.isFile()) throw new Error('Executável do perfil ' + profile.id + ' não é arquivo regular.');
    await access(executableReal, fsConstants.X_OK);
  }
  return profiles;
}

async function findSystemExecutable(name: string): Promise<string | undefined> {
  for (const directory of TOOL_DIRECTORIES) {
    const candidate = join(directory, name);
    try {
      const canonical = await realpath(candidate);
      const info = await stat(canonical);
      if (info.isFile()) {
        await access(canonical, fsConstants.X_OK);
        return canonical;
      }
    } catch {
      // Continue through the fixed, trusted system directories only.
    }
  }
  return undefined;
}

/**
 * Baseline do teto `RLIMIT_NPROC` para o UID real corrente, em *tasks*.
 * O kernel conta threads (tasks) nesse limite, não apenas processos
 * (threads principais): contar só processos subestima o consumo de um
 * pai multithread — p.ex. o próprio Node — e faz o probe falhar fechado
 * por `EAGAIN` mesmo em host limpo (causa B3, `docs/43` §13.2/ADR-0034).
 * Para cada processo do UID lê-se `count` de `/proc/<pid>/task/*`;
 * qualquer contagem ilegível do próprio UID falha fechado, como antes.
 * Os parâmetros são injetáveis somente para testes com `/proc` fixture.
 */
export async function getCurrentRealUidProcessCount(
  procRoot = '/proc',
  uidOverride?: number,
): Promise<number> {
  const uid = uidOverride ?? process.getuid?.();
  if (uid === undefined || uid === 0 || (uidOverride === undefined && process.geteuid?.() === 0)) {
    throw new Error('O runner exige usuário sem privilégios: UID e EUID devem ser diferentes de zero.');
  }
  // AUTO-03: erro cru do SO na raiz (ENOENT/EACCES/ENOTDIR com caminho
  // absoluto) vira erro estável PT; sem baseline confiável o probe falha
  // fechado em vez de vazar o detalhe do sistema ao usuário.
  let entries: string[];
  try {
    entries = await readdir(procRoot);
  } catch {
    throw new Error('Não foi possível enumerar os processos do sistema para calcular o baseline; limite de processos não pode ser aplicado com segurança.');
  }
  let count = 0;
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const processRoot = join(procRoot, name);
    const statusPath = join(processRoot, 'status');
    let tasks: number;
    try {
      const status = await readFile(statusPath, 'utf8');
      const match = status.match(/^Uid:\s+(\d+)\s/m);
      if (!match) throw new Error('Não foi possível identificar o UID real de um processo do sistema.');
      if (Number(match[1]) !== uid) continue;
      const taskEntries = await readdir(join(processRoot, 'task'));
      tasks = taskEntries.filter((task) => /^\d+$/.test(task)).length;
      if (tasks < 1) {
        throw new Error('Contagem de tarefas do usuário inválida.');
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Processo que morreu entre o readdir e a leitura some do /proc
      // (ENOENT) ou responde ESRCH ao read — não consome mais o limite,
      // então sai da contagem como o ENOENT já fazia. Prova: corrida 2 da
      // caça a flakes C7-28, B11 morreu com ESRCH cru no probe.
      if (code === 'ENOENT' || code === 'ESRCH') continue;
      if (code === 'EACCES') {
        const owner = await stat(processRoot).catch(() => undefined);
        if (owner?.uid === uid || owner === undefined) {
          throw new Error('Não foi possível contar as tarefas do próprio usuário; limite de processos não pode ser aplicado com segurança.');
        }
        continue;
      }
      // AUTO-03: códigos crus restantes do SO (ENOTDIR/EIO/…) viram o mesmo
      // erro estável PT do ramo EACCES próprio; erros nossos sem código
      // (UID não identificado, contagem inválida) passam intactos.
      if (code === undefined) throw error;
      throw new Error('Não foi possível contar as tarefas do próprio usuário; limite de processos não pode ser aplicado com segurança.');
    }
    count += tasks;
  }
  if (count < 1) throw new Error('Contagem de tarefas do usuário inválida.');
  return count;
}

function baseSandboxArguments(worktreePath: string, workspaceAccess: 'read-write' | 'read-only' = 'read-write'): string[] {
  return [
    '--die-with-parent',
    '--new-session',
    '--unshare-user',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--unshare-net',
    '--cap-drop', 'ALL',
    '--clearenv',
    '--ro-bind-try', '/usr', '/usr',
    '--ro-bind-try', '/bin', '/bin',
    '--ro-bind-try', '/sbin', '/sbin',
    '--ro-bind-try', '/lib', '/lib',
    '--ro-bind-try', '/lib64', '/lib64',
    '--dir', '/etc',
    '--ro-bind-try', '/etc/passwd', '/etc/passwd',
    '--ro-bind-try', '/etc/group', '/etc/group',
    '--ro-bind-try', '/etc/nsswitch.conf', '/etc/nsswitch.conf',
    '--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache',
    '--ro-bind-try', '/etc/ssl/certs', '/etc/ssl/certs',
    '--proc', '/proc',
    '--dev', '/dev',
    '--size', '134217728',
    '--tmpfs', '/tmp',
    '--dir', '/workspace',
    workspaceAccess === 'read-only' ? '--ro-bind' : '--bind', worktreePath, '/workspace',
    '--chdir', '/workspace',
    '--setenv', 'HOME', '/tmp',
    '--setenv', 'TMPDIR', '/tmp',
    '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
    '--setenv', 'LANG', 'C.UTF-8',
  ];
}

const OWNER_RESERVED_ENV = new Set(['HOME', 'TMPDIR', 'PATH', 'LANG']);

/**
 * Argumentos de bwrap do perfil de dono: os mesmos do caminho padrão, sem `--unshare-net`, com o
 * HOME do usuário dedicado montado em leitura/escrita, DNS do host em somente leitura e as
 * variáveis do manifesto. Recusa planos que não batem com o perfil ou com o worktree.
 */
export function buildOwnerSandboxArguments(
  worktreePath: string,
  profile: RunnerProfile,
  plan: OwnerRuntimeExecutionPlan,
  workspaceAccess: 'read-write' | 'read-only' = 'read-write',
): readonly string[] {
  if (!isAbsolute(worktreePath)) throw new Error('Worktree precisa ser um caminho absoluto.');
  if (plan.network !== 'uid_firewall_verified') throw new Error('Plano de dono sem firewall por UID verificado.');
  const expected = [profile.executable, ...profile.args];
  if (plan.argv.length !== expected.length || plan.argv.some((arg, index) => arg !== expected[index])) {
    throw new Error('Plano de dono não corresponde ao perfil do runner.');
  }
  if (plan.bwrap_args[4] !== worktreePath) throw new Error('Plano de dono foi gerado para outro worktree.');
  if (!/^\/home\/[a-z_][a-z0-9_-]{0,31}$/.test(plan.home) || plan.home !== `/home/${plan.unix_user}`) {
    throw new Error('HOME do plano de dono inválido.');
  }
  const env: string[] = [];
  for (const [key, value] of Object.entries(plan.environment)) {
    if (OWNER_RESERVED_ENV.has(key) || !/^[A-Z][A-Z0-9_]{0,63}$/.test(key)) throw new Error(`Variável reservada no plano de dono: ${key}.`);
    env.push('--setenv', key, value);
  }
  const base = baseSandboxArguments(worktreePath, workspaceAccess);
  const args: string[] = [];
  for (let i = 0; i < base.length; i += 1) {
    const arg = base[i]!;
    if (arg === '--unshare-net') continue;
    if (arg === '--setenv' && base[i + 1] === 'HOME') {
      args.push('--setenv', 'HOME', plan.home);
      i += 2;
      continue;
    }
    args.push(arg);
    if (arg === '--tmpfs' && base[i + 1] === '/tmp') {
      args.push('/tmp', '--bind', plan.home, plan.home);
      i += 1;
    }
    if (arg === '--dir' && base[i + 1] === '/etc') {
      args.push('/etc', '--ro-bind-try', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind-try', '/etc/hosts', '/etc/hosts');
      i += 1;
    }
  }
  return [...args, ...env, '--', profile.executable, ...profile.args];
}

export function buildSandboxArguments(
  worktreePath: string,
  profile: RunnerProfile,
  workspaceAccess: 'read-write' | 'read-only' = 'read-write',
): readonly string[] {
  if (!isAbsolute(worktreePath)) throw new Error('Worktree precisa ser um caminho absoluto.');
  if (workspaceAccess !== 'read-write' && workspaceAccess !== 'read-only') {
    throw new Error('Modo de acesso ao worktree inválido.');
  }
  return [
    ...baseSandboxArguments(worktreePath, workspaceAccess),
    '--',
    profile.executable,
    ...profile.args,
  ];
}

function buildPrlimitArguments(
  bwrapPath: string,
  worktreePath: string,
  profile: Pick<RunnerProfile, 'cpu_seconds' | 'memory_mb' | 'process_limit' | 'file_size_mb'>,
  command: readonly string[],
  processCountBaseline = 0,
): string[] {
  const memoryBytes = profile.memory_mb * 1024 * 1024;
  const fileBytes = profile.file_size_mb * 1024 * 1024;
  const processCeiling = processCountBaseline + profile.process_limit;
  if (!Number.isSafeInteger(processCeiling) || processCeiling < 2 || processCeiling > 262_144) {
    throw new Error('Limite de processos do runner fora da faixa suportada.');
  }
  return [
    '--cpu=' + profile.cpu_seconds + ':' + profile.cpu_seconds,
    '--as=' + memoryBytes + ':' + memoryBytes,
    '--nproc=' + processCeiling + ':' + processCeiling,
    '--fsize=' + fileBytes + ':' + fileBytes,
    '--nofile=128:128',
    '--',
    bwrapPath,
    ...command,
  ];
}

export async function probeSandboxTools(): Promise<SandboxProbe> {
  if ((typeof process.getuid === 'function' && process.getuid() === 0)
    || (typeof process.geteuid === 'function' && process.geteuid() === 0)) {
    return { available: false, detail: 'Runner bloqueado para UID/EUID 0/root. Configure um usuário local sem privilégios; nenhum comando foi iniciado.' };
  }
  if (process.platform !== 'linux') {
    return { available: false, detail: 'O backend sandboxed inicial requer Linux; nenhum comando foi iniciado.' };
  }
  const bwrap = await findSystemExecutable('bwrap');
  const prlimit = await findSystemExecutable('prlimit');
  if (!bwrap || !prlimit) {
    return {
      available: false,
      detail: 'Dependências ausentes. Instale bubblewrap (bwrap) e util-linux (prlimit); nenhum comando foi iniciado.',
    };
  }
  // AUTO-07: o contrato do probe é relatar disponibilidade, nunca lançar.
  // A contagem de baseline lia /proc fora do try: uma falha transitória ou
  // estável na enumeração (processo do próprio UID ilegível sob carga)
  // escapava como erro em vez de available:false, e quem sondava duas
  // vezes (teste B11, depois o adapter) via a segunda sondagem falhar em
  // vez de recusar fechado pelo caminho normal. Sem baseline confiável o
  // probe segue fail-closed, só que como indisponibilidade honesta;
  // getCurrentRealUidProcessCount direto mantém o erro estável PT.
  let processCountBaseline: number;
  try {
    processCountBaseline = await getCurrentRealUidProcessCount();
  } catch {
    return { available: false, detail: 'Sandbox indisponível ou user namespaces bloqueados: o teste de isolamento falhou. Nenhum comando de projeto foi iniciado.' };
  }
  const directory = await mkdtemp(join(tmpdir(), 'gubern-sandbox-probe-'));
  try {
    const args = buildPrlimitArguments(bwrap, directory, {
      cpu_seconds: 5,
      memory_mb: 512,
      process_limit: 8,
      file_size_mb: 1,
    }, [
      ...baseSandboxArguments(directory),
      '--',
      '/usr/bin/true',
    ], processCountBaseline);
    await execFileAsync(prlimit, args, {
      cwd: directory,
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', TMPDIR: '/tmp', LANG: 'C.UTF-8' },
      timeout: 10_000,
      maxBuffer: 16 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    });
    return { available: true, tools: { bwrap_path: bwrap, prlimit_path: prlimit }, detail: 'Bubblewrap, user/pid/network namespaces e limites prlimit disponíveis.' };
  } catch {
    // C7-19: o erro cru do probe (comando, caminhos, códigos do SO) nunca é
    // embutido no detalhe público; o diagnóstico estável basta ao operador.
    return { available: false, detail: 'Sandbox indisponível ou user namespaces bloqueados: o teste de isolamento falhou. Nenhum comando de projeto foi iniciado.' };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function runnerCommandFingerprint(profile: RunnerProfile): string {
  return createHash('sha256').update(JSON.stringify({ executable: profile.executable, args: profile.args }), 'utf8').digest('hex');
}


function isSensitiveWorkspaceEntry(name: string): boolean {
  const lower = name.toLowerCase();
  if (SAFE_ENV_TEMPLATES.has(lower)) return false;
  if (/^\.env(?:$|[._-])/i.test(name) || /^.+\.env(?:$|[._-])/i.test(name)) return true;
  if (/\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(name)) return true;
  if (/^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa|authorized_keys|\.netrc|\.npmrc|\.pypirc|\.git-credentials|credentials(?:\..+)?|application_default_credentials\.json|kubeconfig)$/i.test(name)) return true;
  return false;
}

function isSensitiveWorkspaceDirectory(name: string): boolean {
  return /^(?:\.ssh|\.aws|\.azure|\.kube|\.gnupg|\.docker|\.secrets|secrets|credentials)$/i.test(name);
}

export async function assertRunnerWorkspaceSafe(worktreePath: string): Promise<void> {
  let visited = 0;
  const findings: string[] = [];
  const visit = async (directory: string, depth: number): Promise<void> => {
    if (depth > MAX_WORKSPACE_SCAN_DEPTH) throw new Error('Worktree excede a profundidade máxima de inspeção do runner.');
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      visited += 1;
      if (visited > MAX_WORKSPACE_SCAN_ENTRIES) {
        throw new Error('Worktree excede o limite de arquivos da inspeção de segurança; runner bloqueado.');
      }
      const candidate = join(directory, entry.name);
      if (isSensitiveWorkspaceEntry(entry.name)
        || (entry.isDirectory() && isSensitiveWorkspaceDirectory(entry.name))) {
        findings.push(relative(worktreePath, candidate).split(sep).join('/'));
        continue;
      }
      // Never follow symlinks while inspecting the tree. The sandbox has no
      // host-home mount, and symlink targets remain constrained to its namespace.
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        await visit(candidate, depth + 1);
      } else if (entry.isFile()) {
        const fileInfo = await lstat(candidate);
        if (fileInfo.nlink > 1) findings.push(relative(worktreePath, candidate).split(sep).join('/') + ' (hard link)');
      }
    }
  };
  await visit(worktreePath, 0);
  if (findings.length > 0) {
    const preview = findings.slice(0, 8).join(', ');
    throw new Error('Worktree contém arquivos/diretórios potencialmente sensíveis; runner bloqueado: '
      + preview + (findings.length > 8 ? ', …' : '') + '. Remova ou mova os itens para fora do worktree.');
  }
}

export async function runSandboxedCommand(
  worktreePath: string,
  profile: RunnerProfile,
  tools: SandboxTools,
  dependencies: RunnerSpawnDependencies = {},
): Promise<RunnerResult> {
  if (process.platform !== 'linux') throw new Error('Execução sandboxed desabilitada fora do Linux.');
  if (dependencies.stdin_data !== undefined
    && Buffer.byteLength(dependencies.stdin_data, 'utf8') > 256 * 1024) {
    throw new Error('Entrada do runner excede o limite de 256 KiB.');
  }
  if (dependencies.abort_signal?.aborted) throw new Error('Execução cancelada antes do início.');
  const canonicalWorktree = await realpath(worktreePath);
  const worktreeInfo = await lstat(worktreePath);
  if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || canonicalWorktree !== worktreePath) {
    throw new Error('Worktree precisa ser um diretório real, sem link simbólico.');
  }
  await assertRunnerWorkspaceSafe(canonicalWorktree);
  const ownerPlan = dependencies.owner_plan;
  if (ownerPlan !== undefined && userInfo().username !== ownerPlan.unix_user) {
    throw new Error('Perfil de dono exige que o runner rode como o usuário dedicado do plano.');
  }
  const sandboxArguments = ownerPlan === undefined
    ? buildSandboxArguments(canonicalWorktree, profile, dependencies.workspace_access)
    : buildOwnerSandboxArguments(canonicalWorktree, profile, ownerPlan, dependencies.workspace_access);
  const processCountBaseline = await getCurrentRealUidProcessCount();
  const spawnProcess = dependencies.spawn_process ?? spawn;
  const child = spawnProcess(tools.prlimit_path, buildPrlimitArguments(
    tools.bwrap_path,
    canonicalWorktree,
    profile,
    sandboxArguments,
    processCountBaseline,
  ), {
    cwd: canonicalWorktree,
    env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: ownerPlan?.home ?? '/tmp', TMPDIR: '/tmp', LANG: 'C.UTF-8' },
    detached: true,
    stdio: [dependencies.stdin_data === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  if (!child.stdout || !child.stderr) {
    child.kill('SIGKILL');
    throw new Error('Não foi possível capturar a saída limitada do processo runner.');
  }
  let stdinError: Error | undefined;
  if (dependencies.stdin_data !== undefined) {
    if (!child.stdin) {
      child.kill('SIGKILL');
      throw new Error('Canal stdin do processo sandbox não foi criado.');
    }
    child.stdin.on('error', (error) => { stdinError = error; });
    child.stdin.end(dependencies.stdin_data, 'utf8');
  }

  const startedAt = Date.now();
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let capturedBytes = 0;
  let termination: 'timed_out' | 'output_limit' | 'cancelled' | null = null;
  let spawnError: Error | undefined;
  let killTimer: NodeJS.Timeout | undefined;
  let timeoutTimer: NodeJS.Timeout | undefined;
  let settled = false;

  const sendSignal = (signal: NodeJS.Signals): void => {
    if (child.pid !== undefined) {
      try {
        if (dependencies.signal_process_group) dependencies.signal_process_group(child.pid, signal);
        else process.kill(-child.pid, signal);
        return;
      } catch {
        // Fall back to the direct child when a process-group signal is unavailable.
      }
    }
    try { child.kill(signal); } catch { /* Process may already have exited. */ }
  };

  const terminate = (reason: 'timed_out' | 'output_limit' | 'cancelled'): void => {
    if (termination !== null || settled) return;
    termination = reason;
    sendSignal('SIGTERM');
    killTimer = setTimeout(() => sendSignal('SIGKILL'), 1000);
    killTimer.unref();
  };

  const onSigint = (): void => terminate('cancelled');
  const onSigterm = (): void => terminate('cancelled');
  const onAbort = (): void => terminate('cancelled');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  dependencies.abort_signal?.addEventListener('abort', onAbort, { once: true });
  if (dependencies.abort_signal?.aborted) onAbort();

  const consume = (destination: Buffer[], chunk: Buffer | string, stream: 'stdout' | 'stderr'): void => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (stream === 'stdout') stdoutBytes += buffer.length;
    else stderrBytes += buffer.length;
    const remaining = Math.max(0, profile.max_output_bytes - capturedBytes);
    const accepted = buffer.subarray(0, remaining);
    if (accepted.length > 0) {
      destination.push(accepted);
      capturedBytes += accepted.length;
      if (stream === 'stdout') dependencies.on_stdout?.(accepted);
    }
    if (stdoutBytes + stderrBytes > profile.max_output_bytes) terminate('output_limit');
  };

  child.stdout.on('data', (chunk: Buffer | string) => consume(stdoutChunks, chunk, 'stdout'));
  child.stderr.on('data', (chunk: Buffer | string) => consume(stderrChunks, chunk, 'stderr'));

  return await new Promise<RunnerResult>((resolveResult) => {
    const cleanup = (): void => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      dependencies.abort_signal?.removeEventListener('abort', onAbort);
    };
    timeoutTimer = setTimeout(() => terminate('timed_out'), profile.timeout_seconds * 1000);
    timeoutTimer.unref();

    child.once('error', (error) => { spawnError = error; });
    child.once('close', (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();
      const status: RunnerResultStatus = spawnError || stdinError ? 'spawn_error'
        : termination ?? (code === 0 ? 'completed' : 'failed');
      resolveResult({
        status,
        exit_code: code,
        signal,
        duration_ms: Date.now() - startedAt,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        stdout_bytes: stdoutBytes,
        stderr_bytes: stderrBytes,
        command_sha256: runnerCommandFingerprint(profile),
      });
    });
  });
}

export async function saveRunnerRunRecord(stateDirectory: string, record: RunnerRunRecord): Promise<string> {
  const stateRoot = await realpath(stateDirectory);
  const directory = join(stateRoot, 'runs');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const directoryInfo = await lstat(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório local de execuções inválido ou com permissões amplas.');
  }
  const directoryReal = await realpath(directory);
  if (!isWithinRoot(stateRoot, directoryReal)) throw new Error('Diretório de execuções resolve para fora do estado local.');
  const target = join(directoryReal, record.run_id + '.json');
  const temporary = join(directoryReal, '.' + record.run_id + '.' + randomUUID() + '.tmp');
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

const RUNNER_RUN_STATUSES = new Set(['running', 'completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error']);
const RUNNER_RUN_BASE_FIELDS = [
  'schema_version', 'run_id', 'task_id', 'workspace_id', 'profile_id', 'command_sha256', 'status', 'started_at',
];
const RUNNER_RUN_RESULT_FIELDS = ['finished_at', 'duration_ms', 'exit_code', 'signal', 'stdout_bytes', 'stderr_bytes'];

// Frente 81 (GUB-005/GUB-017): validação estrita do registro persistido na
// leitura — forma fechada (sem campo extra), timestamps canônicos como os
// que o writer produz via `toISOString()`, e coerência
// status×resultado que `runner run` sempre produz: `running` sem nenhum
// campo de resultado; terminais com todos eles, `finished_at` não anterior
// a `started_at` e `completed` somente com saída limpa. Registro íntegro
// re-forjado de forma coerente (inclusive relabel para workspace/tarefa
// válidos) é indistinguível de estado legítimo para leitor local — o mesmo
// limite das Frentes 79/80; o que fecha é corrupção/adulteração pontual
// detectável.
function isCanonicalTimestamp(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

function validateRunnerRunRecord(value: unknown, id: string): RunnerRunRecord {
  const invalid = (): never => { throw new Error('Registro de execução runner inválido: ' + id + '.'); };
  if (!isRecord(value) || value.schema_version !== 1 || value.run_id !== id
    || typeof value.task_id !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(value.task_id)
    || typeof value.workspace_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value.workspace_id)
    || typeof value.profile_id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(value.profile_id)
    || typeof value.command_sha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(value.command_sha256) || typeof value.status !== 'string'
    || !RUNNER_RUN_STATUSES.has(value.status) || !isCanonicalTimestamp(value.started_at)) invalid();
  const record = value as Record<string, unknown>;
  const allowed = new Set([...RUNNER_RUN_BASE_FIELDS, ...RUNNER_RUN_RESULT_FIELDS]);
  if (Object.keys(record).some((key) => !allowed.has(key))
    || RUNNER_RUN_BASE_FIELDS.some((key) => !(key in record))) invalid();
  if (record.status === 'running') {
    if (RUNNER_RUN_RESULT_FIELDS.some((key) => Object.hasOwn(record, key))) invalid();
  } else {
    if (RUNNER_RUN_RESULT_FIELDS.some((key) => !(key in record))
      || !isCanonicalTimestamp(record.finished_at)
      || Date.parse(record.finished_at as string) < Date.parse(record.started_at as string)
      || !Number.isSafeInteger(record.duration_ms) || (record.duration_ms as number) < 0
      || (record.exit_code !== null && !Number.isSafeInteger(record.exit_code))
      || (record.signal !== null && (typeof record.signal !== 'string' || !/^[A-Z][A-Z0-9_-]{0,31}$/.test(record.signal)))
      || !Number.isSafeInteger(record.stdout_bytes) || (record.stdout_bytes as number) < 0
      || !Number.isSafeInteger(record.stderr_bytes) || (record.stderr_bytes as number) < 0) invalid();
    if (record.status === 'completed' && (record.exit_code !== 0 || record.signal !== null)) invalid();
  }
  return value as unknown as RunnerRunRecord;
}

export async function listRunnerRunRecords(stateDirectory: string): Promise<readonly RunnerRunRecord[]> {
  try {
    await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura, p.ex. `runner runs`
    // em projeto vazio): nenhuma execução registrada, sem criar estado. Os
    // demais chamadores preparam o estado antes e não dependem deste ENOENT.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await readPrivateJsonRecords(stateDirectory, 'runs', /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 64 * 1024);
  return entries.map(({ id, value }) => validateRunnerRunRecord(value, id))
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
}

// AUTO-05 (mesmo protocolo do AUTO-01 no Event Ledger e da C7-17 na fila de
// tarefas): o lock nunca nasce vazio — o detentor grava o payload num
// temporário `<lock>.tmp.<uuid>` e o publica com `link` (atômico, EEXIST se
// já existe); um lock vazio só pode ser resíduo do escritor antigo morto
// entre o `wx` e a gravação do dono, e o contendente o rouba somente quando
// a identidade permanece estável por toda a grace de 250 ms e numa
// reconferência de 30 ms (rename verificado). Vazio instável, permissivo,
// symlink ou malformado não-vazio segue fail-closed sem mutação.
const RUNNER_LOCK_EMPTY_GRACE_MS = 250;
const RUNNER_LOCK_STABLE_MS = 30;
const RUNNER_LOCK_MAX_ATTEMPTS = 4;
const RUNNER_LOCK_BUSY = 'Já existe uma execução runner para esta tarefa. Aguarde ou inspecione o lock residual.';

function delayRunnerLock(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

type EmptyRunnerLockInspection =
  | { readonly kind: 'missing' }
  | { readonly kind: 'occupied' }
  | { readonly kind: 'empty'; readonly identity: string; readonly dev: number; readonly ino: number };

async function inspectEmptyRunnerLock(lockPath: string): Promise<EmptyRunnerLockInspection> {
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
async function stealEmptyRunnerLock(
  lockPath: string,
  first: Extract<EmptyRunnerLockInspection, { kind: 'empty' }>,
): Promise<boolean> {
  await delayRunnerLock(RUNNER_LOCK_STABLE_MS);
  const second = await inspectEmptyRunnerLock(lockPath);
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
async function publishRunnerLock(lockPath: string, payload: string): Promise<{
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

export async function acquireRunnerLock(
  stateDirectory: string,
  workspaceId: string,
  taskId: string,
): Promise<() => Promise<void>> {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)
    || !/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new Error('Identidade inválida para lock de runner.');
  }
  const stateRoot = await realpath(stateDirectory);
  const directory = join(stateRoot, 'runner-locks');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new Error('Diretório de locks do runner inválido ou com permissões amplas.');
  }
  const realDirectory = await realpath(directory);
  if (!isWithinRoot(stateRoot, realDirectory)) throw new Error('Diretório de locks resolve para fora do estado local.');
  const lockPath = join(realDirectory, workspaceId + '-' + taskId + '.lock');
  const payload = JSON.stringify({
    workspace_id: workspaceId,
    task_id: taskId,
    pid: process.pid,
    started_at: new Date().toISOString(),
  }) + '\n';
  for (let attempt = 1; attempt <= RUNNER_LOCK_MAX_ATTEMPTS; attempt += 1) {
    try {
      const acquired = await publishRunnerLock(lockPath, payload);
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
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const inspected = await inspectEmptyRunnerLock(lockPath);
    if (inspected.kind === 'missing') continue;
    if (inspected.kind !== 'empty') throw new Error(RUNNER_LOCK_BUSY);
    await delayRunnerLock(RUNNER_LOCK_EMPTY_GRACE_MS);
    const again = await inspectEmptyRunnerLock(lockPath);
    if (again.kind === 'empty' && again.identity === inspected.identity
      && await stealEmptyRunnerLock(lockPath, again)) {
      continue;
    }
    if (again.kind === 'occupied') throw new Error(RUNNER_LOCK_BUSY);
    // Sumiu (liberado na janela) ou trocou de identidade: retenta publicar
    // dentro do teto de tentativas; esgotado, falha fechado abaixo.
  }
  throw new Error(RUNNER_LOCK_BUSY);
}

export function createRunnerRunId(): string {
  return randomUUID();
}
