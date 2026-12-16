import type { OwnerRuntimeProfile } from './owner-runtime-profile.js';

/**
 * GUB-008 Fatia 3 — HOME mínimo versionado e plano de execução do perfil de dono (ADR-0039,
 * docs/51 §4–5, docs/52). Funções puras: validam o `settings.json` versionado do Claude Code e
 * montam os argumentos de bwrap e do CLI. Nada é executado, montado ou lido do HOME real aqui;
 * a integração com o runner é uma fatia posterior. Chaves de settings conferidas na documentação
 * oficial do Claude Code (settings-reference, permissions, env-vars).
 */

const UNIX_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const CREDENTIAL_KEY = /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|CREDENTIAL|PRIVATE_KEY|COOKIE|SESSION)/;
const SETTINGS_KEYS = new Set([
  'permissions', 'disableAllHooks', 'enableAllProjectMcpServers', 'skipWebFetchPreflight',
  'cleanupPeriodDays', 'env',
]);
const PERMISSION_KEYS = new Set(['defaultMode', 'disableBypassPermissionsMode', 'denyInsteadOfPrompting', 'allow', 'deny']);

/** Argumentos de endurecimento sempre acrescentados à invocação, por runtime (verificados no --help). */
export const OWNER_RUNTIME_HARDENING_ARGS: Readonly<Record<OwnerRuntimeProfile['runtime'], readonly string[]>> = Object.freeze({
  'claude-code': Object.freeze(['--setting-sources', 'user', '--strict-mcp-config', '--disable-slash-commands']),
  antigravity: Object.freeze(['--sandbox']),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Valida o `~/.claude/settings.json` versionado do usuário dedicado. Só um conjunto fechado de
 * chaves é aceito: nada de hooks, plugins, marketplaces, apiKeyHelper, status line ou MCP de projeto.
 */
export function validateClaudeOwnerSettings(value: unknown): void {
  if (!isRecord(value)) throw new Error('settings.json do perfil de dono inválido.');
  for (const key of Object.keys(value)) {
    if (!SETTINGS_KEYS.has(key)) throw new Error(`Chave não permitida no settings.json: ${key}.`);
  }
  const permissions = value.permissions;
  if (!isRecord(permissions)) throw new Error('permissions obrigatório.');
  for (const key of Object.keys(permissions)) {
    if (!PERMISSION_KEYS.has(key)) throw new Error(`Chave não permitida em permissions: ${key}.`);
  }
  if (permissions.defaultMode !== 'dontAsk') throw new Error('permissions.defaultMode deve ser dontAsk.');
  if (permissions.disableBypassPermissionsMode !== 'disable') throw new Error('permissions.disableBypassPermissionsMode deve ser disable.');
  if (permissions.denyInsteadOfPrompting !== true) throw new Error('permissions.denyInsteadOfPrompting deve ser true.');
  for (const list of ['allow', 'deny'] as const) {
    const rules = permissions[list];
    if (!Array.isArray(rules) || rules.length > 128 || !rules.every((rule) => typeof rule === 'string' && rule.length > 0 && rule.length <= 256)) {
      throw new Error(`permissions.${list} inválido.`);
    }
  }
  if ((permissions.allow as string[]).some((rule) => rule === 'Bash' || rule === 'Bash(*)' || rule.startsWith('mcp__'))) {
    throw new Error('permissions.allow não pode liberar Bash irrestrito nem MCP.');
  }
  if (value.disableAllHooks !== true) throw new Error('disableAllHooks deve ser true.');
  if (value.enableAllProjectMcpServers !== false) throw new Error('enableAllProjectMcpServers deve ser false.');
  if (value.skipWebFetchPreflight !== true) throw new Error('skipWebFetchPreflight deve ser true.');
  if (!Number.isInteger(value.cleanupPeriodDays) || (value.cleanupPeriodDays as number) < 1 || (value.cleanupPeriodDays as number) > 30) {
    throw new Error('cleanupPeriodDays deve ficar entre 1 e 30.');
  }
  const env = value.env;
  if (!isRecord(env)) throw new Error('env obrigatório.');
  for (const [key, entry] of Object.entries(env)) {
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key) || CREDENTIAL_KEY.test(key) || key === 'CLAUDE_CONFIG_DIR' || key === 'ANTHROPIC_BASE_URL') {
      throw new Error(`Variável não permitida em env: ${key}.`);
    }
    if (typeof entry !== 'string' || entry.length > 256) throw new Error(`Valor inválido em env.${key}.`);
  }
  if (env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC !== '1') throw new Error('env precisa de CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1.');
}

export interface OwnerRuntimeExecutionPlan {
  readonly unix_user: string;
  readonly home: string;
  /** Argumentos de bwrap que o runner do perfil de dono acrescenta/substitui no perfil base. */
  readonly bwrap_args: readonly string[];
  /** O perfil de dono só roda com rede filtrada por UID já verificada; nunca rede livre. */
  readonly network: 'uid_firewall_verified';
  readonly argv: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
}

export interface OwnerRuntimeExecutionInput {
  readonly profile: OwnerRuntimeProfile;
  readonly workspace_id: string;
  readonly worktree_path: string;
  readonly firewall_verified: boolean;
  /**
   * Worker gubern.runtime.v2 que envolve o CLI (docs/51 §15). Com ele o argv vira
   * `[worker, --protocol, gubern.runtime.v2, --, <cli>, <args do CLI>]`.
   */
  readonly worker?: OwnerRuntimeWorker;
}

export interface OwnerRuntimeWorker {
  readonly executable: string;
}

/** Workers conhecidos por runtime: só o binário instalado em raiz do sistema. */
export const OWNER_RUNTIME_WORKERS: Readonly<Record<OwnerRuntimeProfile['runtime'], string | null>> = Object.freeze({
  'claude-code': 'gubern-claude-worker',
  antigravity: null,
});

/**
 * Plano de execução de uma tarefa: HOME do usuário dedicado montado em leitura/escrita (a
 * renovação do login escreve ali), worktree em /workspace e argv final com o endurecimento do
 * runtime. Falha fechada se o firewall por UID não estiver verificado, se o workspace não for do
 * perfil ou se o worktree se sobrepuser ao HOME.
 */
export function ownerRuntimeExecutionPlan(input: OwnerRuntimeExecutionInput): OwnerRuntimeExecutionPlan {
  const { profile } = input;
  if (input.firewall_verified !== true) throw new Error('Firewall por UID não verificado: execução recusada.');
  if (!profile.workspace_ids.includes(input.workspace_id)) throw new Error('Workspace fora do perfil de dono.');
  if (!UNIX_USER.test(profile.unix_user)) throw new Error('unix_user inválido.');
  const home = `/home/${profile.unix_user}`;
  const worktree = input.worktree_path;
  if (typeof worktree !== 'string' || !worktree.startsWith('/') || worktree.length > 4096
    || worktree.split('/').some((segment) => segment === '..' || segment === '.')
    || /[\u0000-\u001f]/.test(worktree)) {
    throw new Error('Worktree inválido.');
  }
  const normalized = worktree.replace(/\/+$/, '');
  if (normalized === '' || normalized === home || normalized.startsWith(`${home}/`) || home.startsWith(`${normalized}/`)) {
    throw new Error('Worktree não pode se sobrepor ao HOME do usuário dedicado.');
  }
  const hardening = OWNER_RUNTIME_HARDENING_ARGS[profile.runtime];
  const argv = [profile.executable, ...profile.invocation_args];
  for (let i = 0; i < hardening.length; i += 1) {
    const arg = hardening[i]!;
    const takesValue = arg === '--setting-sources';
    if (!argv.includes(arg)) argv.push(...(takesValue ? [arg, hardening[i + 1]!] : [arg]));
    if (takesValue) i += 1;
  }
  const sourcesAt = argv.indexOf('--setting-sources');
  if (sourcesAt >= 0 && argv[sourcesAt + 1] !== 'user') throw new Error('--setting-sources precisa ser user.');
  if (input.worker !== undefined) {
    const expected = OWNER_RUNTIME_WORKERS[profile.runtime];
    const executable = input.worker.executable;
    if (expected === null || typeof executable !== 'string'
      || !/^\/(?:usr\/(?:local\/)?)?s?bin\/[a-z0-9-]+$/.test(executable) || executable.split('/').pop() !== expected) {
      throw new Error('Worker do perfil de dono inválido.');
    }
    argv.unshift(executable, '--protocol', 'gubern.runtime.v2', '--');
  }
  return Object.freeze({
    unix_user: profile.unix_user,
    home,
    bwrap_args: Object.freeze([
      '--bind', home, home,
      '--bind', normalized, '/workspace',
      '--chdir', '/workspace',
      '--setenv', 'HOME', home,
    ]),
    network: 'uid_firewall_verified',
    argv: Object.freeze(argv),
    environment: Object.freeze({ ...profile.environment }),
  });
}
