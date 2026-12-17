import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parse } from 'yaml';

const MAX_CONFIG_BYTES = 128 * 1024;
const PROFILE_CAPABILITIES: Readonly<Record<string, string>> = {
  'architecture-planning': 'high_reasoning',
  'complex-engineering': 'coding_and_tool_use',
  'routine-engineering': 'coding_and_tool_use',
  'tests-and-documentation': 'coding_and_validation',
  'independent-review': 'code_review_and_security_analysis',
};
const REQUIRED_RULES = [
  'provider_and_runtime_must_be_explicitly_enabled',
  'validate_model_capabilities_at_dispatch',
  'never_route_trial_provider_to_real_customer_data',
  'never_route_trial_provider_to_production_business_actions',
  'never_proxy_consumer_subscription_credentials',
  'require_budget_reservation_before_start',
  'require_independent_review_for_security_sensitive_changes',
  'fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
  'record_route_decision_and_fallback_reason',
] as const;

export interface LogicalModelRoute {
  readonly profile: string;
  readonly capability: string;
  readonly candidates: readonly string[];
  readonly require_independent_review?: boolean;
  readonly require_different_runtime_or_model?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function listHasHole(value: readonly unknown[]): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (!(index in value)) return true;
  }
  return false;
}

function wrapOsError(error: unknown, message: string): Error {
  if (error instanceof Error && !(error as NodeJS.ErrnoException).code) return error;
  const stable = new Error(message);
  if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
    (stable as NodeJS.ErrnoException).code = 'ENOENT';
  }
  return stable;
}

function safeReference(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
    && !/(?:Bearer\s+|(?:api[_-]?key|token|secret|password)\s*[:=]|[^/\s@]+:[^/\s@]+@)/i.test(value);
}

export function parseModelRoutingConfig(value: unknown): readonly LogicalModelRoute[] {
  if (!isRecord(value) || Object.keys(value).length !== 3
    || Object.keys(value).some((key) => !['version', 'routes', 'routing_rules'].includes(key))
    || value.version !== 1 || !isRecord(value.routes) || !Array.isArray(value.routing_rules)) {
    throw new Error('Configuração de model routing inválida: esperado version: 1, routes e routing_rules.');
  }
  const routeMap = value.routes as Record<string, unknown>;
  const routeKeys = Object.keys(routeMap);
  const expectedProfiles = Object.keys(PROFILE_CAPABILITIES);
  if (routeKeys.length !== expectedProfiles.length || routeKeys.some((key) => !expectedProfiles.includes(key))) {
    throw new Error('Configuração de model routing precisa declarar exatamente os perfis lógicos suportados.');
  }
  const routes = expectedProfiles.map((profile): LogicalModelRoute => {
    const valueForProfile = routeMap[profile];
    if (!isRecord(valueForProfile)) throw new Error('Rota lógica inválida: ' + profile + '.');
    const allowed = new Set(['capability', 'candidates', 'require_independent_review', 'require_different_runtime_or_model']);
    if (Object.keys(valueForProfile).some((key) => !allowed.has(key))
      || !('capability' in valueForProfile) || !('candidates' in valueForProfile)) {
      throw new Error('Rota ' + profile + ' contém campos ausentes ou não reconhecidos.');
    }
    if (valueForProfile.capability !== PROFILE_CAPABILITIES[profile]
      || !Array.isArray(valueForProfile.candidates) || valueForProfile.candidates.length > 16
      || listHasHole(valueForProfile.candidates)
      || valueForProfile.candidates.some((candidate) => !safeReference(candidate))
      || new Set(valueForProfile.candidates).size !== valueForProfile.candidates.length
      || (valueForProfile.require_independent_review !== undefined && typeof valueForProfile.require_independent_review !== 'boolean')
      || (valueForProfile.require_different_runtime_or_model !== undefined && typeof valueForProfile.require_different_runtime_or_model !== 'boolean')) {
      throw new Error('Capacidade, candidate ou policy inválidos na rota ' + profile + '.');
    }
    return {
      profile,
      capability: valueForProfile.capability as string,
      candidates: [...(valueForProfile.candidates as string[])],
      ...(valueForProfile.require_independent_review === undefined ? {} : { require_independent_review: valueForProfile.require_independent_review }),
      ...(valueForProfile.require_different_runtime_or_model === undefined ? {} : { require_different_runtime_or_model: valueForProfile.require_different_runtime_or_model }),
    };
  });
  if (value.routing_rules.length !== REQUIRED_RULES.length
    || listHasHole(value.routing_rules)
    || value.routing_rules.some((rule) => typeof rule !== 'string' || !REQUIRED_RULES.includes(rule as typeof REQUIRED_RULES[number]))
    || new Set(value.routing_rules).size !== REQUIRED_RULES.length) {
    throw new Error('routing_rules deve conter todas as regras obrigatórias, sem duplicatas ou campos extras.');
  }
  return routes;
}

export async function loadModelRoutingConfig(projectRoot: string): Promise<readonly LogicalModelRoute[]> {
  if (typeof projectRoot !== 'string' || projectRoot.length === 0) {
    throw new Error('Raiz do projeto inválida para model routing.');
  }
  try {
    const root = await realpath(projectRoot);
    const configDirectory = join(root, 'config');
    const directoryInfo = await lstat(configDirectory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || await realpath(configDirectory) !== configDirectory) {
      throw new Error('Diretório config precisa ser local e não pode ser symlink.');
    }
    const path = join(configDirectory, 'model-routing.yaml');
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_CONFIG_BYTES) {
      throw new Error('config/model-routing.yaml deve ser arquivo regular com até 128 KiB.');
    }
    const canonical = await realpath(path);
    const rel = relative(configDirectory, canonical);
    if (rel === '..' || rel.startsWith('..' + sep) || rel !== 'model-routing.yaml') {
      throw new Error('Configuração de model routing resolve para fora do diretório config.');
    }
    const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    let content: string;
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
        || opened.nlink !== 1 || opened.size > MAX_CONFIG_BYTES) {
        throw new Error('Configuração de model routing mudou durante a leitura.');
      }
      content = await handle.readFile('utf8');
    } finally { await handle.close(); }
    let parsed: unknown;
    try { parsed = parse(content, { uniqueKeys: true }); }
    catch { throw new Error('YAML inválido em config/model-routing.yaml.'); }
    return parseModelRoutingConfig(parsed);
  } catch (error) {
    throw wrapOsError(error, 'Configuração de model routing não pôde ser lida.');
  }
}
