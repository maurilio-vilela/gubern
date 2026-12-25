import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import type { DurableOwnerQuotaGate } from './durable-owner-quota.js';
import { appendLedgerEvent } from './event-ledger.js';
import { inspectRecoveryState, type RecoveryInspection } from './recovery-inspection.js';
import { MAX_CLOCK_TOLERANCE_SECONDS } from './producer-clock.js';

/**
 * Compartilhados da CLI local (Camada 9, C9-10): tipos, erro público, parser
 * de opções, configuração/formação do projeto e helpers de estado movidos
 * de `src/cli.ts` sem mudança de comportamento, para que os comandos em
 * `src/commands/` não importem de volta do ponto de entrada.
 */

export class GubernError extends Error {
  constructor(message: string) { super(message); this.name = 'GubernError'; }
}

// C7-19: nenhum erro cru (código do SO, SyntaxError/TypeError crus, stack ou
// caminho absoluto) chega ao usuário. Mensagens estáveis em PT passam
// intactas; qualquer outra coisa vira um erro genérico e honesto.
const RAW_CLI_ERROR_PATTERN = /\b(ENOENT|EACCES|ENOTDIR|EISDIR|EPERM|ELOOP|EEXIST|ENOSPC|EPIPE|EINVAL|ESRCH|ERR_[A-Z][A-Z_]*)\b|\b(SyntaxError|TypeError|RangeError|ReferenceError|YAMLParseError)\b|(?:^|[\s'"(:\[])\/(?:[\w.+-]+\/)+[\w.+-]*|\bat\s+\S+\s*\(|node:internal|at line \d+, column/;
export function publicErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (RAW_CLI_ERROR_PATTERN.test(message)) {
    return 'Não foi possível concluir o comando devido ao estado local. Verifique os arquivos do projeto e tente novamente.';
  }
  return message;
}

export interface CliIO {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdout: (value: string) => void;
  stderr: (value: string) => void;
  /** Para comandos de longa duração em testes; na CLI real, SIGTERM/SIGINT. */
  signal?: AbortSignal;
  onListening?: (port: number) => void;
  /** Controle de cota do dono, injetado pelo host de assinatura (scripts/owner-runtime-task.mjs). */
  ownerQuota?: {
    readonly gate: DurableOwnerQuotaGate;
    readonly profileId: string;
    /** Idade a partir da qual o supervisor libera, a cada tick, a vaga de uma execução cujo processo caiu. */
    readonly staleExecutionMs?: number;
  };
}
export interface Workspace {
  id: string;
  display_name: string;
  kind: 'software' | 'business_operations';
  root_path_env: string;
  default_branch: string;
  context_sources: string[];
  policy: string;
  authority_domain: 'product_workspace' | 'gubern_owner';
  enabled: boolean;
  connected_workspaces?: string[];
  context_bridge_scopes?: string[];
}
export interface ProjectConfig {
  projectRoot: string;
  workspaceRegistryPath: string;
  stateDirectory: string;
  defaultWorkspace?: string | null;
}
export interface ParsedArgs {
  positionals: string[];
  options: Map<string, string[]>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new GubernError(label + ' deve ser um texto não vazio.');
  return value.trim();
}

export function option(args: ParsedArgs, name: string): string | undefined {
  const values = args.options.get(name);
  if (!values?.length) return undefined;
  if (values.length > 1) throw new GubernError('A opção --' + name + ' só pode ser informada uma vez.');
  return values[0];
}
export function repeated(args: ParsedArgs, name: string): string[] { return args.options.get(name) ?? []; }
export function parseNumber(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new GubernError('--' + name + ' precisa ser numérico.');
  return number;
}

// `--output json` somente leitura (GUB-017, Frente 75): projeta os mesmos
// valores já computados para o texto padrão, sem segunda leitura de estado.
// Valor diferente de `json` falha fechado antes de qualquer saída.
export function jsonOutputOption(args: ParsedArgs, command: string): string | undefined {
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError(command + ' aceita somente --output json.');
  }
  return output;
}

export function validateRisk(value: string | undefined): 'L0' | 'L1' | 'L2' | 'L3' | 'L4' {
  if (!value || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(value)) {
    throw new GubernError('Informe --risk com um dos níveis L0, L1, L2, L3 ou L4.');
  }
  return value as 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
}

// Frente 87 (GUB-017): teto e conjuntos fechados para os dois arquivos de
// configuração que todo comando carrega. O modo do arquivo NÃO é contrato
// do leitor: `init` escreve 0600, mas o registry versionado do repositório
// é 100644 e nenhum dos dois arquivos carrega valor de credencial (nomes
// de variáveis de ambiente e caminhos relativos) — impor 0600 seria falso
// positivo sobre clones legítimos.
const MAX_PROJECT_CONFIG_BYTES = 256 * 1024;
const CONFIG_FIELDS = new Set(['version', 'workspace_registry', 'state_dir', 'default_workspace']);
function meaningfulSegments(pathText: string): string[] {
  return pathText.split(/[\\/]/).filter((segment) => segment !== '' && segment !== '.');
}
function validateConfig(value: unknown, source: string): { workspaceRegistry: string; stateDir: string; defaultWorkspace?: string | null } {
  if (!isRecord(value) || value.version !== 1) throw new GubernError(source + ': esperado objeto com version: 1.');
  for (const field of Object.keys(value)) {
    if (!CONFIG_FIELDS.has(field)) throw new GubernError(source + ': campo desconhecido: ' + field + '.');
  }
  const registry = requireText(value.workspace_registry, source + ': workspace_registry');
  const stateDir = requireText(value.state_dir, source + ': state_dir');
  if (isAbsolute(registry) || registry.split(/[\\/]/).includes('..') || meaningfulSegments(registry).length === 0) {
    throw new GubernError(source + ': workspace_registry deve permanecer relativo à raiz do projeto.');
  }
  if (isAbsolute(stateDir) || stateDir.split(/[\\/]/).includes('..') || meaningfulSegments(stateDir).length === 0) {
    throw new GubernError(source + ': state_dir deve ser um diretório dedicado dentro da raiz do projeto.');
  }
  const defaultWorkspace = value.default_workspace;
  if (defaultWorkspace !== undefined && defaultWorkspace !== null && (typeof defaultWorkspace !== 'string' || defaultWorkspace.trim() === '')) {
    throw new GubernError(source + ': default_workspace deve ser texto não vazio ou null.');
  }
  return { workspaceRegistry: registry, stateDir, ...(defaultWorkspace === undefined ? {} : { defaultWorkspace: defaultWorkspace as string | null }) };
}
const REGISTRY_FIELDS = new Set(['version', 'platform', 'workspaces']);
const WORKSPACE_FIELDS = new Set([
  'id', 'display_name', 'kind', 'root_path_env', 'default_branch', 'context_sources',
  'policy', 'authority_domain', 'enabled', 'connected_workspaces', 'context_bridge_scopes',
]);
function validateRegistry(value: unknown, source: string): Workspace[] {
  if (!isRecord(value) || value.version !== 1 || value.platform !== 'gubern' || !Array.isArray(value.workspaces)) {
    throw new GubernError(source + ': esperado version: 1, platform: gubern e workspaces em lista.');
  }
  for (const field of Object.keys(value)) {
    if (!REGISTRY_FIELDS.has(field)) throw new GubernError(source + ': campo desconhecido no registry: ' + field + '.');
  }
  const ids = new Set<string>();
  const workspaces = value.workspaces.map((item, index) => {
    if (!isRecord(item)) throw new GubernError(source + ': workspaces[' + index + '] deve ser objeto.');
    for (const field of Object.keys(item)) {
      if (!WORKSPACE_FIELDS.has(field)) throw new GubernError(source + ': campo desconhecido em workspaces[' + index + ']: ' + field + '.');
    }
    const id = requireText(item.id, source + ': workspace id');
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id) || ids.has(id)) throw new GubernError(source + ': id inválido ou duplicado: ' + id + '.');
    ids.add(id);
    const kindValue = requireText(item.kind, source + ': kind');
    const authorityValue = requireText(item.authority_domain, source + ': authority_domain');
    if (kindValue !== 'software' && kindValue !== 'business_operations') throw new GubernError(source + ': kind inválido para ' + id + '.');
    if (authorityValue !== 'product_workspace' && authorityValue !== 'gubern_owner') throw new GubernError(source + ': authority_domain inválido para ' + id + '.');
    const kind: Workspace['kind'] = kindValue;
    const authority: Workspace['authority_domain'] = authorityValue;
    if (typeof item.enabled !== 'boolean') throw new GubernError(source + ': enabled precisa ser boolean para ' + id + '.');
    const rootEnv = requireText(item.root_path_env, source + ': root_path_env');
    // Frente 87: o nome da variável é derivado do id (forma de todas as
    // entradas versionadas e de todos os seeds). Um nome divergente
    // apontava status/resolução para a variável de outro workspace.
    const expectedRootEnv = 'GUBERN_WORKSPACE_' + id.toUpperCase().replace(/-/g, '_');
    if (rootEnv !== expectedRootEnv) throw new GubernError(source + ': root_path_env deve ser ' + expectedRootEnv + ' para ' + id + '.');
    if (!Array.isArray(item.context_sources)
      || item.context_sources.some((entry) => typeof entry !== 'string' || entry.trim() === '')
      || new Set(item.context_sources).size !== item.context_sources.length) {
      throw new GubernError(source + ': context_sources precisa ser lista de textos não vazios e únicos para ' + id + '.');
    }
    let contextBridgeScopes: string[] | undefined;
    if (item.context_bridge_scopes !== undefined) {
      if (!Array.isArray(item.context_bridge_scopes)
        || item.context_bridge_scopes.some((entry) => typeof entry !== 'string' || entry.trim() === '')
        || new Set(item.context_bridge_scopes).size !== item.context_bridge_scopes.length) {
        throw new GubernError(source + ': context_bridge_scopes inválido para ' + id + '.');
      }
      contextBridgeScopes = item.context_bridge_scopes as string[];
    }
    let connectedWorkspaces: string[] | undefined;
    if (item.connected_workspaces !== undefined) {
      if (!Array.isArray(item.connected_workspaces)
        || item.connected_workspaces.some((entry) => typeof entry !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(entry) || entry === id)
        || new Set(item.connected_workspaces).size !== item.connected_workspaces.length) {
        throw new GubernError(source + ': connected_workspaces inválido para ' + id + '.');
      }
      connectedWorkspaces = item.connected_workspaces as string[];
    }
    return {
      id,
      display_name: requireText(item.display_name, source + ': display_name'),
      kind,
      root_path_env: rootEnv,
      default_branch: requireText(item.default_branch, source + ': default_branch'),
      context_sources: item.context_sources as string[],
      policy: requireText(item.policy, source + ': policy'),
      authority_domain: authority,
      enabled: item.enabled,
      ...(connectedWorkspaces ? { connected_workspaces: connectedWorkspaces } : {}),
      ...(contextBridgeScopes ? { context_bridge_scopes: contextBridgeScopes } : {}),
    };
  });
  for (const workspace of workspaces) {
    for (const connectedId of workspace.connected_workspaces ?? []) {
      if (!ids.has(connectedId)) throw new GubernError(source + ': workspace ' + workspace.id + ' referencia workspace inexistente: ' + connectedId + '.');
    }
  }
  return workspaces;
}
async function readYaml(filePath: string): Promise<unknown> {
  // Frente 87: mesmo rigor estrutural dos catálogos da raiz do estado
  // (Frente 86) menos o modo — arquivo regular único, sem symlink,
  // aberto com O_NOFOLLOW e reconferido no handle, até 256 KiB.
  const label = basename(filePath);
  let before;
  try { before = await lstat(filePath); }
  catch { throw new GubernError('Não foi possível ler o arquivo de configuração: ' + label + '.'); }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_PROJECT_CONFIG_BYTES) {
    throw new GubernError('Arquivo de configuração inválido (use arquivo regular único de até 256 KiB): ' + label + '.');
  }
  let handle;
  try { handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch { throw new GubernError('Não foi possível ler o arquivo de configuração: ' + label + '.'); }
  let text: string;
  try {
    const after = await handle.stat();
    if (!after.isFile() || after.nlink !== 1 || after.dev !== before.dev || after.ino !== before.ino
      || after.size > MAX_PROJECT_CONFIG_BYTES) {
      throw new GubernError('Arquivo de configuração mudou durante a leitura: ' + label + '.');
    }
    text = await handle.readFile('utf8');
  } finally { await handle.close(); }
  try { return parse(text, { uniqueKeys: true }); }
  catch { throw new GubernError('YAML inválido no arquivo de configuração: ' + label + '.'); }
}
export async function loadProject(cwd: string, configArg?: string): Promise<ProjectConfig> {
  const configPath = resolve(cwd, configArg ?? 'gubern.yaml');
  const config = validateConfig(await readYaml(configPath), basename(configPath));
  const projectRoot = dirname(configPath);
  return {
    projectRoot,
    workspaceRegistryPath: resolve(projectRoot, config.workspaceRegistry),
    stateDirectory: resolve(projectRoot, config.stateDir),
    ...(config.defaultWorkspace === undefined ? {} : { defaultWorkspace: config.defaultWorkspace }),
  };
}
export async function loadWorkspaces(project: ProjectConfig): Promise<Workspace[]> {
  const workspaces = validateRegistry(await readYaml(project.workspaceRegistryPath), basename(project.workspaceRegistryPath));
  // Frente 87: default_workspace órfão era aceito aqui e só falhava
  // muito depois, no ponto de uso; a configuração é inconsistente já
  // no carregamento — fecha todo leitor que carrega o registry.
  if (project.defaultWorkspace != null && !workspaces.some((workspace) => workspace.id === project.defaultWorkspace)) {
    throw new GubernError('default_workspace não está no registry de workspaces: ' + project.defaultWorkspace + '.');
  }
  return workspaces;
}
export async function resolveWorkspace(workspace: Workspace, env: NodeJS.ProcessEnv): Promise<string> {
  const root = env[workspace.root_path_env];
  if (!root || !root.trim()) throw new GubernError('Workspace ' + workspace.id + ' não configurado. Defina ' + workspace.root_path_env + '.');
  if (!isAbsolute(root)) throw new GubernError(workspace.root_path_env + ' deve conter caminho absoluto.');
  let info;
  try { info = await stat(root); } catch { throw new GubernError('Diretório do workspace ' + workspace.id + ' não encontrado.'); }
  if (!info.isDirectory()) throw new GubernError('O caminho do workspace ' + workspace.id + ' não é diretório.');
  return resolve(root);
}
export async function ensureStateInsideProject(project: ProjectConfig): Promise<void> {
  const rootReal = await realpath(project.projectRoot);
  const lexicalRelative = relative(rootReal, project.stateDirectory);
  if (lexicalRelative === '' || lexicalRelative === '..' || lexicalRelative.startsWith('..' + sep) || isAbsolute(lexicalRelative)) {
    throw new GubernError('state_dir deve ser um diretório dedicado dentro da raiz do projeto.');
  }

  // Inspect the nearest existing ancestor before mkdir. This prevents a missing
  // child beneath an external symlink from being created outside the project.
  let existingAncestor = project.stateDirectory;
  while (true) {
    try {
      await lstat(existingAncestor);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(existingAncestor);
      if (parent === existingAncestor) throw new GubernError('Não foi possível localizar a raiz do state_dir.');
      existingAncestor = parent;
    }
  }

  const ancestorReal = await realpath(existingAncestor);
  const ancestorRelative = relative(rootReal, ancestorReal);
  if (ancestorRelative === '..' || ancestorRelative.startsWith('..' + sep) || isAbsolute(ancestorRelative)) {
    throw new GubernError('state_dir resolve para fora da raiz do projeto; gravação bloqueada.');
  }

  await mkdir(project.stateDirectory, { recursive: true, mode: 0o700 });
  const stateReal = await realpath(project.stateDirectory);
  const stateRelative = relative(rootReal, stateReal);
  if (stateRelative === '..' || stateRelative.startsWith('..' + sep) || isAbsolute(stateRelative)) {
    throw new GubernError('state_dir resolve para fora da raiz do projeto; gravação bloqueada.');
  }
}
export async function assertStateInsideProjectReadOnly(project: ProjectConfig): Promise<void> {
  const rootReal = await realpath(project.projectRoot);
  const lexicalRelative = relative(rootReal, project.stateDirectory);
  if (!lexicalRelative || lexicalRelative === '..' || lexicalRelative.startsWith('..' + sep) || isAbsolute(lexicalRelative)) {
    throw new GubernError('state_dir deve ser um diretório dedicado dentro da raiz do projeto.');
  }
  let existingAncestor = project.stateDirectory;
  while (true) {
    try { await lstat(existingAncestor); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(existingAncestor);
      if (parent === existingAncestor) throw new GubernError('Não foi possível localizar a raiz do state_dir.');
      existingAncestor = parent;
    }
  }
  const ancestorReal = await realpath(existingAncestor);
  const ancestorRelative = relative(rootReal, ancestorReal);
  if (ancestorRelative === '..' || ancestorRelative.startsWith('..' + sep) || isAbsolute(ancestorRelative)) {
    throw new GubernError('state_dir resolve para fora da raiz do projeto; leitura bloqueada.');
  }
}

export async function recordLocalEvent(
  project: ProjectConfig,
  event: Parameters<typeof appendLedgerEvent>[1],
  io: CliIO,
): Promise<void> {
  try {
    await ensureStateInsideProject(project);
    await appendLedgerEvent(project.stateDirectory, event);
  } catch (error) {
    io.stderr('Aviso: a operação foi concluída, mas o evento não pôde ser registrado no ledger: '
      + publicErrorMessage(error) + '\n');
  }
}

export const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function loadTaskPlan(project: ProjectConfig, taskId: string): Promise<{ task_id: string; workspace_id: string }> {
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido. Informe o identificador retornado por gubern plan.');
  const filePath = join(project.stateDirectory, 'plans', taskId + '.json');
  let info;
  try { info = await lstat(filePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new GubernError('Plano não encontrado: ' + taskId + '.');
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024 || (info.mode & 0o077) !== 0) {
    throw new GubernError('Arquivo do plano inválido ou com permissões amplas.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(await readFile(filePath, 'utf8')); }
  catch { throw new GubernError('Não foi possível ler o plano selecionado.'); }
  if (!isRecord(parsed) || parsed.task_id !== taskId || typeof parsed.workspace_id !== 'string'
    || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(parsed.workspace_id)) {
    throw new GubernError('Plano não contém identidade de workspace válida.');
  }
  return { task_id: taskId, workspace_id: parsed.workspace_id };
}

export async function resolveTaskWorkspace(project: ProjectConfig, workspaceId: string, io: CliIO): Promise<{ workspace: Workspace; rootPath: string }> {
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  return { workspace, rootPath: await resolveWorkspace(workspace, io.env) };
}

export interface HistoryFilters {
  readonly task_id?: string;
  readonly status?: string;
  readonly workspace_id?: string;
  readonly limit: number;
}
export function parseHistoryFilters(
  args: ParsedArgs, statuses: readonly string[], command: string,
  options: { readonly allowWorkspace?: boolean } = {},
): HistoryFilters {
  const accepted = ['--config', '--task', '--status', '--limit', '--output', ...(options.allowWorkspace ? ['--workspace'] : [])];
  for (const key of args.options.keys()) {
    if (!accepted.includes('--' + key)) {
      throw new GubernError(command + ' aceita somente '
        + accepted.join(', ').replace(/, ([^,]+)$/, ' e $1') + '.');
    }
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError(command + ' aceita somente --output json.');
  }
  const taskId = option(args, 'task');
  if (taskId !== undefined && !/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new GubernError('--task precisa ser um Task ID válido.');
  }
  const status = option(args, 'status');
  if (status !== undefined && !statuses.includes(status)) {
    throw new GubernError('--status inválido para ' + command + ': ' + statuses.join(', ') + '.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para ' + command + '.');
  }
  const limit = parseNumber(option(args, 'limit'), 200, 'limit');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new GubernError('--limit precisa ser inteiro entre 1 e 200.');
  return {
    ...(taskId ? { task_id: taskId } : {}), ...(status ? { status } : {}),
    ...(workspaceId ? { workspace_id: workspaceId } : {}), limit,
  };
}
export function selectHistory<T extends { readonly task_id: string; readonly status: string; readonly workspace_id?: string }>(
  records: readonly T[], filters: HistoryFilters,
): { readonly rows: readonly T[]; readonly matching: number } {
  const selected = records.filter((record) => (!filters.task_id || record.task_id === filters.task_id)
    && (!filters.status || record.status === filters.status)
    && (!filters.workspace_id || record.workspace_id === filters.workspace_id));
  return { rows: selected.slice(0, filters.limit), matching: selected.length };
}

export type RecoveryEntry = { readonly kind: string; readonly id: string; readonly task_id: string; readonly status: string };
export function pendingRecoveryEntries(state: RecoveryInspection): readonly RecoveryEntry[] {
  const runtimeNonterminal = new Set(['starting', 'running', 'waiting']);
  return [
    ...state.runtime.filter((record) => runtimeNonterminal.has(record.status))
      .map((record) => ({ kind: 'runtime', id: record.session_id, task_id: record.task_id, status: record.status })),
    ...state.runner.filter((record) => record.status === 'running')
      .map((record) => ({ kind: 'runner', id: record.run_id, task_id: record.task_id, status: record.status })),
    ...state.gates.filter((record) => record.status === 'running')
      .map((record) => ({ kind: 'gate', id: record.check_id, task_id: record.task_id, status: record.status })),
    ...state.reviews.filter((record) => record.status === 'running')
      .map((record) => ({ kind: 'review', id: record.review_id, task_id: record.task_id, status: record.status })),
  ];
}

export async function loadRecoveryDiagnosis(stateDirectory: string): Promise<RecoveryInspection | undefined> {
  try { return await inspectRecoveryState(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export function clockToleranceOption(args: ParsedArgs): number | undefined {
  const raw = option(args, 'clock-tolerance-seconds');
  if (raw === undefined) return undefined;
  // C9-06: valor em branco (só espaços) não é a tolerância zero que
  // `Number(' ')` produziria — recusar em vez de atribuir ao avaliador uma
  // escolha que ele não declarou.
  if (raw.trim() === '') {
    throw new GubernError('--clock-tolerance-seconds precisa ser um inteiro entre 0 e '
      + String(MAX_CLOCK_TOLERANCE_SECONDS) + ' segundos.');
  }
  const value = parseNumber(raw, Number.NaN, 'clock-tolerance-seconds');
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CLOCK_TOLERANCE_SECONDS) {
    throw new GubernError('--clock-tolerance-seconds precisa ser um inteiro entre 0 e '
      + String(MAX_CLOCK_TOLERANCE_SECONDS) + ' segundos.');
  }
  return value;
}

export async function workspaceStatus(workspace: Workspace, env: NodeJS.ProcessEnv): Promise<string> {
  const root = env[workspace.root_path_env];
  if (!root || !root.trim()) return 'not-configured';
  if (!isAbsolute(root)) return 'path-not-found';
  try { const info = await stat(root); return info.isDirectory() ? 'ready' : 'not-a-directory'; }
  catch { return 'path-not-found'; }
}
