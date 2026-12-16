import type { AuthorizationGrant } from './authorization-gateway.js';

/**
 * GUB-008 Fatia 1 — avaliador local, determinístico e fail-closed de política de egress.
 *
 * O sandbox continua sem rede. Este módulo decide, por requisição e por salto, se um futuro
 * proxy mediado poderia encaminhar uma chamada de um worker de provider (classe B). Não abre
 * socket, não resolve DNS, não lê credenciais e não executa a requisição. Credenciais são
 * injetadas pelo proxy a partir de `secret_ref`; o worker nunca envia cabeçalhos de credencial.
 */

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const PATH_PREFIX = /^\/(?:[A-Za-z0-9._~-]+\/?)*$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const HEADER_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const READ_METHODS = ['GET', 'HEAD'] as const;
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
const ALL_METHODS: readonly string[] = [...READ_METHODS, ...WRITE_METHODS];
const MAX_DESTINATIONS = 64;
const MAX_URL_LENGTH = 2048;
export const MAX_EGRESS_BODY_BYTES = 8 * 1024 * 1024;
const FORBIDDEN_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'api-key',
  'x-goog-api-key', 'x-amz-security-token', 'forwarded', 'x-forwarded-for', 'x-forwarded-host',
  'x-real-ip', 'host',
]);
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.arpa'];
const BLOCKED_HOSTS = new Set(['localhost', 'metadata', 'metadata.google.internal']);

export type EgressMethod = typeof READ_METHODS[number] | typeof WRITE_METHODS[number];

export interface EgressDestination {
  readonly destination_id: string;
  readonly connection_id: string;
  readonly host: string;
  readonly port: number;
  readonly path_prefixes: readonly string[];
  readonly methods: readonly EgressMethod[];
  readonly allow_query: boolean;
  readonly max_body_bytes: number;
}

export interface EgressPolicy {
  readonly policy_id: string;
  readonly revision: number;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly default_action: 'deny';
  readonly destinations: readonly EgressDestination[];
}

export interface EgressRequest {
  readonly request_id: string;
  readonly session_id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly destination_id: string;
  readonly grant_id: string;
  readonly method: string;
  readonly url: string;
  readonly header_names: readonly string[];
  readonly body_bytes: number;
}

export interface EgressInput {
  readonly version: 1;
  readonly policy: EgressPolicy;
  readonly grants: readonly AuthorizationGrant[];
  readonly request: EgressRequest;
}

export type EgressReason =
  | 'allowed'
  | 'invalid_input'
  | 'policy_invalid'
  | 'workspace_mismatch'
  | 'profile_mismatch'
  | 'destination_not_allowed'
  | 'url_invalid'
  | 'scheme_denied'
  | 'credentials_in_url_denied'
  | 'host_denied'
  | 'host_mismatch'
  | 'port_mismatch'
  | 'path_denied'
  | 'query_denied'
  | 'method_denied'
  | 'header_denied'
  | 'body_too_large'
  | 'grant_missing'
  | 'grant_revoked'
  | 'grant_not_yet_valid'
  | 'grant_expired'
  | 'grant_mismatch';

export interface EgressDecision {
  readonly allowed: boolean;
  readonly reason: EgressReason;
  readonly destination_id: string | null;
  readonly audit_sequence: number;
}

export interface EgressAuditEvent {
  readonly sequence: number;
  readonly decided_at: string;
  readonly request_id: string | null;
  readonly session_id: string | null;
  readonly workspace_id: string | null;
  readonly profile_id: string | null;
  readonly policy_id: string | null;
  readonly destination_id: string | null;
  readonly grant_id: string | null;
  readonly method: EgressMethod | 'CONNECT' | null;
  readonly host: string | null;
  readonly result: 'allow' | 'deny';
  readonly reason: EgressReason;
}

/**
 * Modo CONNECT (ADR-0039): para runtimes que falam TLS de ponta a ponta com o fornecedor
 * (perfil de assinatura do dono), o proxy só enxerga `host:porta`. Não há caminho, método,
 * cabeçalho nem grant a avaliar: a credencial fica sob custódia do próprio CLI.
 */
export interface ConnectEgressHost {
  readonly destination_id: string;
  readonly host: string;
  readonly port: number;
}

export interface ConnectEgressPolicy {
  readonly policy_id: string;
  readonly revision: number;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly mode: 'connect';
  readonly default_action: 'deny';
  readonly hosts: readonly ConnectEgressHost[];
}

export interface ConnectEgressRequest {
  readonly request_id: string;
  readonly session_id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
  readonly authority: string;
}

export interface ConnectEgressInput {
  readonly version: 1;
  readonly policy: ConnectEgressPolicy;
  readonly request: ConnectEgressRequest;
}

export interface EgressEvaluatorOptions {
  readonly now?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

function validInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function uniqueList<T>(value: unknown, item: (entry: unknown) => entry is T, min: number, max: number): value is T[] {
  return Array.isArray(value) && value.length >= min && value.length <= max
    && value.every(item) && new Set(value).size === value.length;
}

/** Nome DNS público e exato em ASCII minúsculo: sem curinga, IP literal, porta, IDN ou nomes internos. */
export function isAllowedEgressHost(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 253 || value !== value.toLowerCase()) return false;
  if (value.startsWith('xn--') || value.includes('.xn--')) return false;
  const labels = value.split('.');
  if (labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label))) return false;
  if (/^[0-9]+$/.test(labels[labels.length - 1]!)) return false;
  if (BLOCKED_HOSTS.has(value) || BLOCKED_HOST_SUFFIXES.some((suffix) => value.endsWith(suffix))) return false;
  return true;
}

function validPathPrefix(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && PATH_PREFIX.test(value) && !value.includes('//')
    && !value.split('/').some((segment) => segment === '.' || segment === '..');
}

function validMethod(value: unknown): value is EgressMethod {
  return typeof value === 'string' && ALL_METHODS.includes(value);
}

function parseDestination(value: unknown): EgressDestination {
  if (!isRecord(value) || !hasExactKeys(value, [
    'destination_id', 'connection_id', 'host', 'port', 'path_prefixes', 'methods', 'allow_query', 'max_body_bytes',
  ]) || !validId(value.destination_id) || !validId(value.connection_id) || !isAllowedEgressHost(value.host)
    || value.port !== 443 || !uniqueList(value.path_prefixes, validPathPrefix, 1, 32)
    || !uniqueList(value.methods, validMethod, 1, ALL_METHODS.length) || typeof value.allow_query !== 'boolean'
    || !validInt(value.max_body_bytes, 0, MAX_EGRESS_BODY_BYTES)) {
    throw new Error('Destino de egress inválido.');
  }
  return value as unknown as EgressDestination;
}

function parsePolicy(value: unknown): EgressPolicy {
  if (!isRecord(value) || !hasExactKeys(value, [
    'policy_id', 'revision', 'workspace_id', 'profile_id', 'default_action', 'destinations',
  ]) || !validId(value.policy_id) || !validInt(value.revision, 1, Number.MAX_SAFE_INTEGER)
    || !validId(value.workspace_id) || !validId(value.profile_id) || value.default_action !== 'deny'
    || !Array.isArray(value.destinations) || value.destinations.length > MAX_DESTINATIONS) {
    throw new Error('Política de egress inválida.');
  }
  const destinations = value.destinations.map(parseDestination);
  if (new Set(destinations.map((d) => d.destination_id)).size !== destinations.length) {
    throw new Error('destination_id duplicado.');
  }
  return value as unknown as EgressPolicy;
}

function parseRequest(value: unknown): EgressRequest {
  if (!isRecord(value) || !hasExactKeys(value, [
    'request_id', 'session_id', 'workspace_id', 'profile_id', 'destination_id', 'grant_id', 'method', 'url',
    'header_names', 'body_bytes',
  ]) || !validId(value.request_id) || !validId(value.session_id) || !validId(value.workspace_id)
    || !validId(value.profile_id) || !validId(value.destination_id) || !validId(value.grant_id)
    || typeof value.method !== 'string' || typeof value.url !== 'string' || value.url.length > MAX_URL_LENGTH
    || !Array.isArray(value.header_names) || value.header_names.length > 64
    || !value.header_names.every((name) => typeof name === 'string')
    || !validInt(value.body_bytes, 0, Number.MAX_SAFE_INTEGER)) {
    throw new Error('Requisição de egress inválida.');
  }
  return value as unknown as EgressRequest;
}

function parseConnectPolicy(value: unknown): ConnectEgressPolicy {
  if (!isRecord(value) || !hasExactKeys(value, [
    'policy_id', 'revision', 'workspace_id', 'profile_id', 'mode', 'default_action', 'hosts',
  ]) || !validId(value.policy_id) || !validInt(value.revision, 1, Number.MAX_SAFE_INTEGER)
    || !validId(value.workspace_id) || !validId(value.profile_id) || value.mode !== 'connect'
    || value.default_action !== 'deny' || !Array.isArray(value.hosts) || value.hosts.length > MAX_DESTINATIONS) {
    throw new Error('Política CONNECT inválida.');
  }
  const hosts = value.hosts.map((entry): ConnectEgressHost => {
    if (!isRecord(entry) || !hasExactKeys(entry, ['destination_id', 'host', 'port'])
      || !validId(entry.destination_id) || !isAllowedEgressHost(entry.host) || entry.port !== 443) {
      throw new Error('Host CONNECT inválido.');
    }
    return entry as unknown as ConnectEgressHost;
  });
  if (new Set(hosts.map((h) => h.destination_id)).size !== hosts.length
    || new Set(hosts.map((h) => h.host)).size !== hosts.length) {
    throw new Error('Host CONNECT duplicado.');
  }
  return value as unknown as ConnectEgressPolicy;
}

function parseConnectRequest(value: unknown): ConnectEgressRequest {
  if (!isRecord(value) || !hasExactKeys(value, ['request_id', 'session_id', 'workspace_id', 'profile_id', 'authority'])
    || !validId(value.request_id) || !validId(value.session_id) || !validId(value.workspace_id)
    || !validId(value.profile_id) || typeof value.authority !== 'string' || value.authority.length > 260) {
    throw new Error('Requisição CONNECT inválida.');
  }
  return value as unknown as ConnectEgressRequest;
}

interface AuditSubject {
  readonly request_id: string | null;
  readonly session_id: string | null;
  readonly workspace_id: string | null;
  readonly profile_id: string | null;
  readonly policy_id: string | null;
  readonly destination_id: string | null;
  readonly grant_id: string | null;
  readonly method: EgressMethod | 'CONNECT' | null;
  readonly host: string | null;
}

function pathAllowed(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => {
    if (prefix === '/') return true;
    const base = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    return path === base || path.startsWith(base + '/');
  });
}

export class EgressPolicyEvaluator {
  readonly #now: () => Date;
  readonly #audit: EgressAuditEvent[] = [];

  public constructor(options: EgressEvaluatorOptions = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  public get auditLog(): readonly EgressAuditEvent[] {
    return Object.freeze([...this.#audit]);
  }

  /** Decide um único salto; redirects exigem nova avaliação com a nova URL. Nunca lança. */
  public evaluate(input: unknown): EgressDecision {
    const now = this.#now();
    if (!isRecord(input) || !hasExactKeys(input, ['version', 'policy', 'grants', 'request']) || input.version !== 1
      || !Array.isArray(input.grants)) {
      return this.record('invalid_input', null, null, null, null, now);
    }
    let request: EgressRequest;
    try { request = parseRequest(input.request); }
    catch { return this.record('invalid_input', null, null, null, null, now); }
    let policy: EgressPolicy;
    try { policy = parsePolicy(input.policy); }
    catch { return this.record('policy_invalid', request, null, null, null, now); }

    const deny = (reason: EgressReason, destination: EgressDestination | null = null, host: string | null = null) =>
      this.record(reason, request, policy, destination, host, now);

    if (request.workspace_id !== policy.workspace_id) return deny('workspace_mismatch');
    if (request.profile_id !== policy.profile_id) return deny('profile_mismatch');
    const destination = policy.destinations.find((d) => d.destination_id === request.destination_id);
    if (!destination) return deny('destination_not_allowed');

    // Controles, espaço, barra invertida, travessia codificada e segmentos `.`/`..` brutos são
    // recusados antes do parser, que normalizaria a travessia e esconderia a tentativa.
    if (/[\x00-\x20\x7f\\]/.test(request.url) || /%(?:2e|2f|5c|00)/i.test(request.url)
      || /\/\.{1,2}(?=[/?#]|$)/.test(request.url)) {
      return deny('url_invalid', destination);
    }
    let url: URL;
    try { url = new URL(request.url); }
    catch { return deny('url_invalid', destination); }
    if (url.protocol !== 'https:') return deny('scheme_denied', destination);
    if (url.username !== '' || url.password !== '' || /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(request.url)) {
      return deny('credentials_in_url_denied', destination);
    }
    const host = url.hostname;
    if (!isAllowedEgressHost(host)) return deny('host_denied', destination);
    if (host !== destination.host) return deny('host_mismatch', destination, host);
    if (url.port !== '' && Number(url.port) !== destination.port) return deny('port_mismatch', destination, host);
    if (url.hash !== '' || !pathAllowed(url.pathname, destination.path_prefixes)) {
      return deny('path_denied', destination, host);
    }
    if (url.search !== '' && !destination.allow_query) return deny('query_denied', destination, host);
    if (!validMethod(request.method) || !destination.methods.includes(request.method)) {
      return deny('method_denied', destination, host);
    }
    if (request.header_names.some((name) => !HEADER_NAME.test(name) || FORBIDDEN_HEADERS.has(name))) {
      return deny('header_denied', destination, host);
    }
    if (request.body_bytes > destination.max_body_bytes
      || ((READ_METHODS as readonly string[]).includes(request.method) && request.body_bytes > 0)) {
      return deny('body_too_large', destination, host);
    }

    const matches = (input.grants as unknown[]).filter((g): g is AuthorizationGrant =>
      isRecord(g) && g.grant_id === request.grant_id);
    if (matches.length === 0) return deny('grant_missing', destination, host);
    if (matches.length > 1) return deny('grant_mismatch', destination, host);
    const grant = matches[0]!;
    if (grant.connection_id !== destination.connection_id || grant.workspace_id !== policy.workspace_id) {
      return deny('grant_mismatch', destination, host);
    }
    if (grant.status !== 'active') return deny('grant_revoked', destination, host);
    const nowMs = now.getTime();
    if (typeof grant.not_before !== 'string' || !UTC_TIMESTAMP.test(grant.not_before)
      || typeof grant.expires_at !== 'string' || !UTC_TIMESTAMP.test(grant.expires_at)) {
      return deny('grant_mismatch', destination, host);
    }
    if (Date.parse(grant.not_before) > nowMs) return deny('grant_not_yet_valid', destination, host);
    if (Date.parse(grant.expires_at) <= nowMs) return deny('grant_expired', destination, host);

    return this.record('allowed', request, policy, destination, host, now);
  }

  /**
   * Decide um túnel CONNECT `host:porta`. Só host público exato da allowlist e porta 443.
   * Nunca lança; o proxy precisa ainda validar o IP resolvido antes de conectar.
   */
  public evaluateConnect(input: unknown): EgressDecision {
    const now = this.#now();
    const empty: AuditSubject = {
      request_id: null, session_id: null, workspace_id: null, profile_id: null, policy_id: null,
      destination_id: null, grant_id: null, method: 'CONNECT', host: null,
    };
    if (!isRecord(input) || !hasExactKeys(input, ['version', 'policy', 'request']) || input.version !== 1) {
      return this.append('invalid_input', empty, now);
    }
    let request: ConnectEgressRequest;
    try { request = parseConnectRequest(input.request); }
    catch { return this.append('invalid_input', empty, now); }
    const base: AuditSubject = {
      ...empty,
      request_id: request.request_id,
      session_id: request.session_id,
      workspace_id: request.workspace_id,
      profile_id: request.profile_id,
    };
    let policy: ConnectEgressPolicy;
    try { policy = parseConnectPolicy(input.policy); }
    catch { return this.append('policy_invalid', base, now); }
    const withPolicy: AuditSubject = { ...base, policy_id: policy.policy_id };
    if (request.workspace_id !== policy.workspace_id) return this.append('workspace_mismatch', withPolicy, now);
    if (request.profile_id !== policy.profile_id) return this.append('profile_mismatch', withPolicy, now);

    const match = /^([^:@\s/[\]]+):([0-9]{1,5})$/.exec(request.authority);
    if (!match) return this.append('url_invalid', withPolicy, now);
    const host = match[1]!.toLowerCase();
    const port = Number(match[2]);
    if (!isAllowedEgressHost(host)) return this.append('host_denied', withPolicy, now);
    const entry = policy.hosts.find((candidate) => candidate.host === host);
    if (!entry) return this.append('destination_not_allowed', { ...withPolicy, host }, now);
    const subject: AuditSubject = { ...withPolicy, host, destination_id: entry.destination_id };
    if (port !== entry.port) return this.append('port_mismatch', subject, now);
    return this.append('allowed', subject, now);
  }

  private record(
    reason: EgressReason,
    request: EgressRequest | null,
    policy: EgressPolicy | null,
    destination: EgressDestination | null,
    host: string | null,
    now: Date,
  ): EgressDecision {
    return this.append(reason, {
      request_id: request?.request_id ?? null,
      session_id: request?.session_id ?? null,
      workspace_id: request?.workspace_id ?? null,
      profile_id: request?.profile_id ?? null,
      policy_id: policy?.policy_id ?? null,
      destination_id: destination?.destination_id ?? null,
      grant_id: request?.grant_id ?? null,
      method: request && validMethod(request.method) ? request.method : null,
      host: host ?? destination?.host ?? null,
    }, now);
  }

  private append(reason: EgressReason, subject: AuditSubject, now: Date): EgressDecision {
    const sequence = this.#audit.length + 1;
    const allowed = reason === 'allowed';
    this.#audit.push(Object.freeze({
      sequence,
      decided_at: now.toISOString(),
      ...subject,
      result: allowed ? 'allow' : 'deny',
      reason,
    }));
    return Object.freeze({ allowed, reason, destination_id: subject.destination_id, audit_sequence: sequence });
  }
}
