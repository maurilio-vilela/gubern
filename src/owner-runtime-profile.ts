import { isAllowedEgressHost, type ConnectEgressPolicy } from './egress-policy.js';

/**
 * GUB-008 Fatia 2 — manifesto validado de perfil de dono por runtime (ADR-0039, docs/51).
 *
 * Um perfil descreve como o GUBERN executa o CLI oficial de um fornecedor que foi autenticado
 * pelo próprio dono, sob um usuário Unix dedicado, consumindo a assinatura dele. O manifesto é
 * só metadado: não contém credencial, o GUBERN nunca executa o comando de login (é o runbook do
 * dono) e a custódia da credencial é sempre do próprio CLI. Os comandos fixos por runtime foram
 * verificados no `--help` das versões instaladas (claude 2.1.348, agy 1.5.31; docs/50).
 */

export type OwnerRuntime = 'claude-code' | 'antigravity';

export interface OwnerRuntimeLimits {
  readonly max_concurrency: number;
  readonly max_auto_turns: number;
  readonly on_quota_exhausted: 'pause';
}

export interface OwnerRuntimeProfile {
  readonly id: string;
  readonly runtime: OwnerRuntime;
  readonly owner_id: string;
  readonly unix_user: string;
  readonly executable: string;
  readonly verified_version: string;
  readonly credential_custody: 'cli_managed';
  readonly workspace_ids: readonly string[];
  readonly login_command: readonly string[];
  readonly status_command: readonly string[];
  readonly quota_command: readonly string[] | null;
  readonly invocation_args: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly egress_hosts: readonly string[];
  readonly limits: OwnerRuntimeLimits;
}

interface RuntimeFacts {
  readonly binary: string;
  readonly login: readonly string[];
  readonly status: readonly string[];
  readonly quota: readonly string[] | null;
  readonly print_flag: string;
  readonly required_env: Readonly<Record<string, string>>;
  readonly required_hosts: readonly string[];
}

/** Fatos verificados por versão instalada; mudar exige nova verificação (AGENTS.md). */
export const OWNER_RUNTIME_FACTS: Readonly<Record<OwnerRuntime, RuntimeFacts>> = Object.freeze({
  'claude-code': Object.freeze({
    binary: 'claude',
    login: Object.freeze(['auth', 'login', '--claudeai']),
    status: Object.freeze(['auth', 'status', '--json']),
    quota: null,
    print_flag: '-p',
    required_env: Object.freeze({ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }),
    required_hosts: Object.freeze(['api.anthropic.com']),
  }),
  antigravity: Object.freeze({
    binary: 'agy',
    login: Object.freeze(['login', '--no-browser']),
    status: Object.freeze(['login', '--status']),
    quota: Object.freeze(['usage', '--json']),
    print_flag: '--print',
    required_env: Object.freeze({}),
    required_hosts: Object.freeze([]),
  }),
});

/** Argumentos que contornam permissões, trocam a custódia da credencial ou abrem canal remoto. */
export const FORBIDDEN_OWNER_RUNTIME_ARGS: readonly string[] = Object.freeze([
  '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', 'bypassPermissions',
  '--bare', 'setup-token', '--remote-control', '--remote-agent', '--cloud', '--bg', '--background',
  '--allow-account-switch', 'login', 'logout',
]);

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UNIX_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const ENV_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
const CREDENTIAL_ENV_KEY = /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|CREDENTIAL|PRIVATE_KEY|COOKIE|SESSION)/;
const SECRET_VALUE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|Bearer\s+\S+|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|token|secret)\s*[:=]\s*\S+|https?:\/\/[^/@\s]+:[^/@\s]+@|sk-ant-[A-Za-z0-9_-]+|AIza[0-9A-Za-z_-]{20,}/i;
const EXECUTABLE_ROOTS = ['/usr/', '/bin/', '/sbin/'];
const RESERVED_USERS = new Set(['root', 'daemon', 'bin', 'sys', 'nobody', 'www-data']);
const PROFILE_KEYS = [
  'id', 'runtime', 'owner_id', 'unix_user', 'executable', 'verified_version', 'credential_custody',
  'workspace_ids', 'login_command', 'status_command', 'quota_command', 'invocation_args',
  'environment', 'egress_hosts', 'limits',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function fail(index: number, message: string): never {
  throw new Error(`Perfil de dono ${index}: ${message}`);
}

function safeArg(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && !/[\u0000-\u001f\u007f]/.test(value) && !SECRET_VALUE.test(value);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function stringList(value: unknown, index: number, field: string, min: number, max: number): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max || !value.every(safeArg)) {
    fail(index, `${field} inválido.`);
  }
  return [...value];
}

function parseProfile(value: unknown, index: number): OwnerRuntimeProfile {
  if (!isRecord(value) || !hasExactKeys(value, PROFILE_KEYS)) fail(index, 'campos ausentes ou não reconhecidos.');
  if (typeof value.id !== 'string' || !ID.test(value.id)) fail(index, 'id inválido.');
  if (value.runtime !== 'claude-code' && value.runtime !== 'antigravity') fail(index, 'runtime não suportado.');
  const runtime = value.runtime;
  const facts = OWNER_RUNTIME_FACTS[runtime];
  if (typeof value.owner_id !== 'string' || !ID.test(value.owner_id)) fail(index, 'owner_id inválido.');
  if (typeof value.unix_user !== 'string' || !UNIX_USER.test(value.unix_user) || RESERVED_USERS.has(value.unix_user)) {
    fail(index, 'unix_user inválido ou reservado.');
  }
  // O instalador oficial nativo coloca o binário em ~/.local/bin do usuário dedicado; esse HOME já
  // é montado no sandbox do perfil de dono (docs/51 §13). Qualquer outro caminho fora do sistema é recusado.
  const homeBinary = typeof value.unix_user === 'string' ? `/home/${value.unix_user}/.local/bin/${facts.binary}` : null;
  if (typeof value.executable !== 'string'
    || (value.executable !== homeBinary && !EXECUTABLE_ROOTS.some((root) => (value.executable as string).startsWith(root)))
    || value.executable.split('/').some((segment) => segment === '..' || segment === '.')
    || value.executable.split('/').pop() !== facts.binary) {
    fail(index, `executable precisa ser ${facts.binary} sob /usr, /bin, /sbin ou /home/<unix_user>/.local/bin.`);
  }
  if (typeof value.verified_version !== 'string' || !VERSION.test(value.verified_version)) fail(index, 'verified_version inválida.');
  if (value.credential_custody !== 'cli_managed') fail(index, 'credential_custody deve ser cli_managed.');

  const workspaceIds = stringList(value.workspace_ids, index, 'workspace_ids', 1, 64);
  if (!workspaceIds.every((id) => ID.test(id)) || new Set(workspaceIds).size !== workspaceIds.length) {
    fail(index, 'workspace_ids inválido.');
  }

  const login = stringList(value.login_command, index, 'login_command', 1, 8);
  const status = stringList(value.status_command, index, 'status_command', 1, 8);
  if (!sameList(login, facts.login)) fail(index, `login_command deve ser ${facts.login.join(' ')}.`);
  if (!sameList(status, facts.status)) fail(index, `status_command deve ser ${facts.status.join(' ')}.`);
  let quota: string[] | null = null;
  if (value.quota_command !== null) quota = stringList(value.quota_command, index, 'quota_command', 1, 8);
  if (facts.quota === null ? quota !== null : quota === null || !sameList(quota, facts.quota)) {
    fail(index, facts.quota === null ? 'quota_command ainda não verificado para este runtime; use null.' : `quota_command deve ser ${facts.quota.join(' ')}.`);
  }

  const args = stringList(value.invocation_args, index, 'invocation_args', 1, 64);
  if (args.some((arg) => FORBIDDEN_OWNER_RUNTIME_ARGS.includes(arg) || arg.startsWith('--dangerously'))) {
    fail(index, 'invocation_args contém argumento proibido.');
  }
  if (!args.includes(facts.print_flag)) fail(index, `invocation_args precisa de ${facts.print_flag}.`);
  const format = args.indexOf('--output-format');
  if (format < 0 || !['json', 'stream-json'].includes(args[format + 1] ?? '')) {
    fail(index, 'invocation_args precisa de --output-format json ou stream-json.');
  }
  // Verificado em execução real (2.1.348, docs/52 §8): `-p` com stream-json falha sem `--verbose`.
  if (value.runtime === 'claude-code' && args[format + 1] === 'stream-json' && !args.includes('--verbose')) {
    fail(index, 'Claude Code com --output-format stream-json exige --verbose.');
  }

  if (!isRecord(value.environment) || Object.keys(value.environment).length > 32) fail(index, 'environment inválido.');
  const environment: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value.environment)) {
    if (!ENV_KEY.test(key) || CREDENTIAL_ENV_KEY.test(key)) fail(index, `variável ${key} recusada (credencial fica com o CLI).`);
    if (!safeArg(entry)) fail(index, `valor de ${key} inválido ou sensível.`);
    environment[key] = entry;
  }
  for (const [key, entry] of Object.entries(facts.required_env)) {
    if (environment[key] !== entry) fail(index, `environment precisa de ${key}=${entry}.`);
  }

  const hosts = stringList(value.egress_hosts, index, 'egress_hosts', 1, 16);
  if (!hosts.every((host) => isAllowedEgressHost(host)) || new Set(hosts).size !== hosts.length) {
    fail(index, 'egress_hosts inválido.');
  }
  for (const host of facts.required_hosts) {
    if (!hosts.includes(host)) fail(index, `egress_hosts precisa de ${host}.`);
  }

  const limits = value.limits;
  if (!isRecord(limits) || !hasExactKeys(limits, ['max_concurrency', 'max_auto_turns', 'on_quota_exhausted'])
    || !Number.isInteger(limits.max_concurrency) || (limits.max_concurrency as number) < 1 || (limits.max_concurrency as number) > 2
    || !Number.isInteger(limits.max_auto_turns) || (limits.max_auto_turns as number) < 1 || (limits.max_auto_turns as number) > 10
    || limits.on_quota_exhausted !== 'pause') {
    fail(index, 'limits inválido: concorrência 1–2, até 10 turnos automáticos e pausa ao esgotar a quota.');
  }

  return Object.freeze({
    id: value.id,
    runtime,
    owner_id: value.owner_id,
    unix_user: value.unix_user,
    executable: value.executable,
    verified_version: value.verified_version,
    credential_custody: 'cli_managed',
    workspace_ids: Object.freeze(workspaceIds),
    login_command: Object.freeze(login),
    status_command: Object.freeze(status),
    quota_command: quota === null ? null : Object.freeze(quota),
    invocation_args: Object.freeze(args),
    environment: Object.freeze(environment),
    egress_hosts: Object.freeze(hosts),
    limits: Object.freeze({
      max_concurrency: limits.max_concurrency as number,
      max_auto_turns: limits.max_auto_turns as number,
      on_quota_exhausted: 'pause',
    }),
  });
}

/** Valida o documento inteiro; qualquer desvio rejeita tudo (fail-closed). */
export function parseOwnerRuntimeProfiles(value: unknown): readonly OwnerRuntimeProfile[] {
  if (!isRecord(value) || !hasExactKeys(value, ['version', 'profiles']) || value.version !== 1
    || !Array.isArray(value.profiles) || value.profiles.length > 16) {
    throw new Error('Manifesto de perfis de dono inválido: esperado version: 1 e profiles em lista.');
  }
  const profiles = value.profiles.map(parseProfile);
  if (new Set(profiles.map((p) => p.id)).size !== profiles.length) throw new Error('id de perfil duplicado.');
  // Um usuário Unix por perfil: comprometer um HOME não entrega a conta de outro runtime.
  if (new Set(profiles.map((p) => p.unix_user)).size !== profiles.length) throw new Error('unix_user compartilhado entre perfis.');
  if (new Set(profiles.map((p) => p.owner_id)).size > 1) throw new Error('Perfis de dono precisam ter um único owner_id.');
  return Object.freeze(profiles);
}

/** Política CONNECT (default deny) derivada do perfil para um workspace autorizado dele. */
export function ownerProfileConnectPolicy(
  profile: OwnerRuntimeProfile,
  workspaceId: string,
  policyId: string,
  revision: number,
): ConnectEgressPolicy {
  if (!profile.workspace_ids.includes(workspaceId)) throw new Error('Workspace fora do perfil de dono.');
  if (!ID.test(policyId) || !Number.isInteger(revision) || revision < 1) throw new Error('Política inválida.');
  return Object.freeze({
    policy_id: policyId,
    revision,
    workspace_id: workspaceId,
    profile_id: profile.id,
    mode: 'connect',
    default_action: 'deny',
    hosts: Object.freeze(profile.egress_hosts.map((host) => Object.freeze({
      destination_id: host.replace(/\./g, '-').slice(0, 64),
      host,
      port: 443,
    }))),
  });
}
