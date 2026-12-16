import { createHash } from 'node:crypto';

export type AuthorityDomain = 'tenant' | 'product_master' | 'gubern_owner';
export type AuthorizationOperation = 'read' | 'write';
export type AuthorizationRiskLevel = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';

export interface AuthorizationPolicyRule {
  readonly connection_id: string;
  readonly tool: string;
  readonly operation: AuthorizationOperation;
  readonly purpose: string;
  readonly risk_level: AuthorizationRiskLevel;
  readonly scopes: readonly string[];
}

export interface AuthorizationPolicy {
  readonly policy_id: string;
  readonly revision: number;
  readonly agent_id: string;
  readonly sponsor_id: string;
  readonly domain: AuthorityDomain;
  readonly product_id: string;
  readonly tenant_id: string | null;
  readonly workspace_id: string;
  readonly department_id: string;
  readonly agent_cannot_modify_own_policy: true;
  readonly rules: readonly AuthorizationPolicyRule[];
}

export interface AuthorizationGrant {
  readonly grant_id: string;
  readonly connection_id: string;
  readonly secret_ref: string;
  readonly status: 'active' | 'revoked';
  readonly not_before: string;
  readonly expires_at: string;
  readonly issuer: string;
  readonly audience: string;
  readonly resource: string;
  readonly provider_scopes: readonly string[];
  readonly agent_id: string;
  readonly sponsor_id: string;
  readonly domain: AuthorityDomain;
  readonly product_id: string;
  readonly tenant_id: string | null;
  readonly workspace_id: string;
  readonly department_id: string;
}

export interface AuthorizationRequest {
  readonly request_id: string;
  readonly origin: string;
  readonly grant_id: string;
  readonly connection_id: string;
  readonly issuer: string;
  readonly audience: string;
  readonly resource: string;
  readonly agent_id: string;
  readonly sponsor_id: string;
  readonly roles: readonly string[];
  readonly domain: AuthorityDomain;
  readonly product_id: string;
  readonly tenant_id: string | null;
  readonly workspace_id: string;
  readonly department_id: string;
  readonly tool: string;
  readonly operation: AuthorizationOperation;
  readonly purpose: string;
  readonly risk_level: AuthorizationRiskLevel;
  readonly scope: string;
  readonly context: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotency_key: string | null;
}

export interface HumanApproval {
  readonly approval_id: string;
  readonly approver_type: 'human';
  readonly approved_by: string;
  readonly approved_at: string;
  readonly expires_at: string;
  readonly risk_level: 'L3' | 'L4';
  readonly mode: 'human_approval' | 'explicit_human_approval';
  readonly payload_hash: string;
  readonly resource: string;
  readonly context: string;
  readonly idempotency_key: string;
  readonly action_hash: string;
}

export interface AuthorizationGatewayInput {
  readonly version: 1;
  readonly policy: AuthorizationPolicy;
  readonly grants: readonly AuthorizationGrant[];
  readonly request: AuthorizationRequest;
  readonly approval?: HumanApproval;
}

export type AuthorizationReason =
  | 'allowed'
  | 'invalid_request'
  | 'policy_missing_or_invalid'
  | 'grant_missing_or_invalid'
  | 'grant_not_found'
  | 'grant_revoked'
  | 'grant_not_yet_valid'
  | 'grant_expired'
  | 'domain_mismatch'
  | 'product_mismatch'
  | 'tenant_mismatch'
  | 'identity_mismatch'
  | 'workspace_mismatch'
  | 'department_mismatch'
  | 'connection_mismatch'
  | 'issuer_mismatch'
  | 'audience_mismatch'
  | 'resource_mismatch'
  | 'tool_or_purpose_denied'
  | 'operation_or_risk_denied'
  | 'scope_denied'
  | 'generic_tool_denied'
  | 'self_policy_modification_denied'
  | 'plaintext_secret_denied'
  | 'approval_required'
  | 'approval_invalid'
  | 'approval_expired'
  | 'internal_error';

export interface AuthorizationDecision {
  readonly allowed: boolean;
  readonly reason: AuthorizationReason;
  readonly payload_hash: string | null;
  readonly effective_scopes: readonly string[];
  readonly cache_hit: boolean;
  readonly audit_sequence: number;
}

export interface AuthorizationAuditEvent {
  readonly sequence: number;
  readonly decided_at: string;
  readonly request_id: string | null;
  readonly agent_id: string | null;
  readonly sponsor_id: string | null;
  readonly connection_id: string | null;
  readonly grant_id: string | null;
  readonly policy_id: string | null;
  readonly workspace_id: string | null;
  readonly department_id: string | null;
  readonly resource: string | null;
  readonly action: string | null;
  readonly payload_hash: string | null;
  readonly result: 'allow' | 'deny';
  readonly reason: AuthorizationReason;
  readonly origin: string | null;
  readonly cache_hit: boolean;
}

export interface AuthorizationGatewayOptions {
  readonly now?: () => Date;
}

export interface CreateHumanApprovalInput {
  readonly request: AuthorizationRequest;
  readonly policy: AuthorizationPolicy;
  readonly grant: AuthorizationGrant;
  readonly approval_id: string;
  readonly approved_by: string;
  readonly approved_at: string;
  readonly expires_at: string;
}

interface CachedAllow {
  readonly grant_id: string;
  readonly payload_hash: string;
  readonly expires_at_ms: number;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ACTION = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+){0,11}$/;
const OPAQUE_KEY = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,63}$/;
const SECRET_REF = /^[A-Za-z][A-Za-z0-9_.:/-]{0,127}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SECRET_VALUE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|Bearer\s+\S+|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|token|secret)\s*[:=]\s*\S+|https?:\/\/[^/@\s]+:[^/@\s]+@/i;
const SECRET_KEY = /(?:^|_)(?:secret|token|password|passwd|api_key|apikey|private_key|access_key|session|cookie|authorization|credentials?)(?:$|_)/i;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_DEPTH = 32;
const MAX_CACHE_ENTRIES = 1024;
const RISK_RANK: Readonly<Record<AuthorizationRiskLevel, number>> = { L0: 0, L1: 1, L2: 2, L3: 3, L4: 4 };

class PlaintextSecretError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.hasOwn(value, key))
    && keys.every((key) => allowed.has(key));
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

function validAction(value: unknown): value is string {
  return typeof value === 'string' && ACTION.test(value);
}

function validTenant(value: unknown): value is string | null {
  return value === null || validId(value);
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_TIMESTAMP.test(value) || !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString() === value;
}

function validText(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512
    || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (SECRET_VALUE.test(value)) throw new PlaintextSecretError('Texto potencialmente sensível recusado.');
  return true;
}

function validSecretRef(value: unknown): value is string {
  return typeof value === 'string' && SECRET_REF.test(value) && !SECRET_VALUE.test(value);
}

function validStringList(value: unknown, validator: (item: unknown) => item is string, allowEmpty = false): value is string[] {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.length <= 64
    && value.every(validator) && new Set(value).size === value.length;
}

function canonicalJson(value: unknown, depth = 0, ancestors = new Set<object>()): string {
  if (depth > MAX_DEPTH) throw new Error('Estrutura JSON excede a profundidade máxima.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('JSON contém número não finito.');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object' || value === null) throw new Error('JSON contém valor não serializável.');
  if (ancestors.has(value)) throw new Error('JSON contém referência circular.');
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item, depth + 1, ancestors)).join(',') + ']';
    if (!isRecord(value)) throw new Error('JSON contém objeto não simples.');
    return '{' + Object.keys(value).sort().map((key) => {
      if (value[key] === undefined) throw new Error('JSON contém valor indefinido.');
      return JSON.stringify(key) + ':' + canonicalJson(value[key], depth + 1, ancestors);
    }).join(',') + '}';
  } finally {
    ancestors.delete(value);
  }
}

function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

function normalizeKey(key: string): string {
  return key.replaceAll('-', '_').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

function isSecretRefKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return normalized === 'secret_ref' || normalized.endsWith('_secret_ref');
}

function assertNoSecretNamedFields(value: Record<string, unknown>): void {
  for (const key of Object.keys(value)) {
    if (!isSecretRefKey(key) && SECRET_KEY.test(normalizeKey(key))) {
      throw new PlaintextSecretError('Campo de segredo em claro recusado.');
    }
  }
}

function inspectPayload(value: unknown, depth = 0, ancestors = new Set<object>()): void {
  if (depth > MAX_DEPTH) throw new Error('Payload excede a profundidade máxima.');
  if (typeof value === 'string') {
    if (SECRET_VALUE.test(value)) throw new PlaintextSecretError('Segredo em claro recusado no payload.');
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Payload contém número não finito.');
    return;
  }
  if (typeof value !== 'object' || value === null) throw new Error('Payload contém valor não serializável.');
  if (ancestors.has(value)) throw new Error('Payload contém referência circular.');
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) inspectPayload(item, depth + 1, ancestors);
      return;
    }
    if (!isRecord(value)) throw new Error('Payload contém objeto não simples.');
    for (const [key, item] of Object.entries(value)) {
      if (isSecretRefKey(key)) {
        if (!validSecretRef(item)) throw new PlaintextSecretError('secret_ref inválido no payload.');
        continue;
      }
      if (SECRET_KEY.test(normalizeKey(key))) {
        throw new PlaintextSecretError('Campo de segredo em claro recusado no payload.');
      }
      inspectPayload(item, depth + 1, ancestors);
    }
  } finally {
    ancestors.delete(value);
  }
}

export function authorizationPayloadHash(payload: unknown): string {
  if (!isRecord(payload)) throw new Error('Payload deve ser um objeto JSON.');
  inspectPayload(payload);
  const canonical = canonicalJson(payload);
  if (Buffer.byteLength(canonical, 'utf8') > MAX_PAYLOAD_BYTES) throw new Error('Payload excede 64 KiB canonicalizado.');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function hasSegment(tool: string, segments: readonly string[]): boolean {
  const parts = tool.split(/[._-]/);
  return segments.some((segment) => parts.includes(segment));
}

function minimumRiskForTool(tool: string, operation: AuthorizationOperation): AuthorizationRiskLevel {
  if (operation !== 'write') return 'L0';
  if (hasSegment(tool, [
    'deploy', 'delete', 'destroy', 'destructive', 'rbac', 'secret', 'secrets', 'credential', 'credentials',
    'role', 'roles', 'grant', 'grants', 'permission', 'permissions', 'money', 'payment', 'billing',
    'charge', 'transfer', 'subscription', 'plan',
  ]) || (hasSegment(tool, ['tenant']) && hasSegment(tool, ['suspend']))) return 'L4';
  if (hasSegment(tool, [
    'publish', 'send', 'email', 'message', 'share', 'invite', 'crm', 'campaign', 'purchase', 'paid',
  ])) return 'L3';
  return 'L0';
}

function parsePolicy(value: unknown): AuthorizationPolicy {
  if (!isRecord(value) || !hasExactKeys(value, [
    'policy_id', 'revision', 'agent_id', 'sponsor_id', 'domain', 'product_id', 'tenant_id',
    'workspace_id', 'department_id', 'agent_cannot_modify_own_policy', 'rules',
  ]) || !validId(value.policy_id) || !Number.isSafeInteger(value.revision)
    || (value.revision as number) < 1 || (value.revision as number) > 1_000_000
    || !validId(value.agent_id) || !validId(value.sponsor_id)
    || !['tenant', 'product_master', 'gubern_owner'].includes(String(value.domain))
    || !validId(value.product_id) || !validTenant(value.tenant_id)
    || !validId(value.workspace_id) || !validId(value.department_id)
    || value.agent_cannot_modify_own_policy !== true || !Array.isArray(value.rules) || value.rules.length > 256) {
    throw new Error('Política de autorização inválida.');
  }
  const ruleIdentities = new Set<string>();
  const rules = value.rules.map((rule): AuthorizationPolicyRule => {
    if (!isRecord(rule) || !hasExactKeys(rule, ['connection_id', 'tool', 'operation', 'purpose', 'risk_level', 'scopes'])
      || !validId(rule.connection_id) || !validAction(rule.tool)
      || !['read', 'write'].includes(String(rule.operation)) || !validId(rule.purpose)
      || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(String(rule.risk_level))
      || !validStringList(rule.scopes, validAction)) {
      throw new Error('Regra de política inválida.');
    }
    const normalized: AuthorizationPolicyRule = {
      connection_id: rule.connection_id,
      tool: rule.tool,
      operation: rule.operation as AuthorizationOperation,
      purpose: rule.purpose,
      risk_level: rule.risk_level as AuthorizationRiskLevel,
      scopes: [...rule.scopes],
    };
    if (RISK_RANK[normalized.risk_level] < RISK_RANK[minimumRiskForTool(normalized.tool, normalized.operation)]) {
      throw new Error('Regra de política rebaixa uma ação protegida por L3/L4.');
    }
    const identity = canonicalJson({
      connection_id: normalized.connection_id,
      tool: normalized.tool,
      operation: normalized.operation,
      purpose: normalized.purpose,
      risk_level: normalized.risk_level,
    });
    if (ruleIdentities.has(identity)) throw new Error('Regra de política ambígua ou duplicada.');
    ruleIdentities.add(identity);
    return normalized;
  });
  return {
    policy_id: value.policy_id,
    revision: value.revision as number,
    agent_id: value.agent_id,
    sponsor_id: value.sponsor_id,
    domain: value.domain as AuthorityDomain,
    product_id: value.product_id,
    tenant_id: value.tenant_id,
    workspace_id: value.workspace_id,
    department_id: value.department_id,
    agent_cannot_modify_own_policy: true,
    rules,
  };
}

function parseGrant(value: unknown): AuthorizationGrant {
  if (!isRecord(value)) throw new Error('Grant inválido.');
  assertNoSecretNamedFields(value);
  if (!hasExactKeys(value, [
    'grant_id', 'connection_id', 'secret_ref', 'status', 'not_before', 'expires_at', 'issuer',
    'audience', 'resource', 'provider_scopes', 'agent_id', 'sponsor_id', 'domain', 'product_id',
    'tenant_id', 'workspace_id', 'department_id',
  ]) || !validId(value.grant_id) || !validId(value.connection_id) || !validSecretRef(value.secret_ref)
    || !['active', 'revoked'].includes(String(value.status))
    || !validTimestamp(value.not_before) || !validTimestamp(value.expires_at)
    || Date.parse(value.expires_at) <= Date.parse(value.not_before)
    || !validText(value.issuer) || !validText(value.audience) || !validText(value.resource)
    || !validStringList(value.provider_scopes, validAction)
    || !validId(value.agent_id) || !validId(value.sponsor_id)
    || !['tenant', 'product_master', 'gubern_owner'].includes(String(value.domain))
    || !validId(value.product_id) || !validTenant(value.tenant_id)
    || !validId(value.workspace_id) || !validId(value.department_id)) {
    throw new Error('Grant de autorização inválido.');
  }
  return {
    grant_id: value.grant_id,
    connection_id: value.connection_id,
    secret_ref: value.secret_ref,
    status: value.status as AuthorizationGrant['status'],
    not_before: value.not_before,
    expires_at: value.expires_at,
    issuer: value.issuer,
    audience: value.audience,
    resource: value.resource,
    provider_scopes: [...value.provider_scopes],
    agent_id: value.agent_id,
    sponsor_id: value.sponsor_id,
    domain: value.domain as AuthorityDomain,
    product_id: value.product_id,
    tenant_id: value.tenant_id,
    workspace_id: value.workspace_id,
    department_id: value.department_id,
  };
}

function parseRequest(value: unknown): AuthorizationRequest {
  if (!isRecord(value)) throw new Error('Requisição inválida.');
  assertNoSecretNamedFields(value);
  if (!hasExactKeys(value, [
    'request_id', 'origin', 'grant_id', 'connection_id', 'issuer', 'audience', 'resource',
    'agent_id', 'sponsor_id', 'roles', 'domain', 'product_id', 'tenant_id', 'workspace_id',
    'department_id', 'tool', 'operation', 'purpose', 'risk_level', 'scope', 'context', 'payload',
    'idempotency_key',
  ]) || !validId(value.request_id) || !validId(value.origin) || !validId(value.grant_id)
    || !validId(value.connection_id) || !validText(value.issuer) || !validText(value.audience)
    || !validText(value.resource) || !validId(value.agent_id) || !validId(value.sponsor_id)
    || !Array.isArray(value.roles) || value.roles.length > 32
    || !value.roles.every((role) => typeof role === 'string' && ROLE.test(role))
    || new Set(value.roles).size !== value.roles.length
    || !['tenant', 'product_master', 'gubern_owner'].includes(String(value.domain))
    || !validId(value.product_id) || !validTenant(value.tenant_id)
    || !validId(value.workspace_id) || !validId(value.department_id)
    || !validAction(value.tool) || !['read', 'write'].includes(String(value.operation))
    || !validId(value.purpose) || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(String(value.risk_level))
    || !validAction(value.scope) || !validText(value.context) || !isRecord(value.payload)
    || !(value.idempotency_key === null || (typeof value.idempotency_key === 'string' && OPAQUE_KEY.test(value.idempotency_key)))) {
    throw new Error('Requisição de autorização inválida.');
  }
  inspectPayload(value.payload);
  const canonical = canonicalJson(value.payload);
  if (Buffer.byteLength(canonical, 'utf8') > MAX_PAYLOAD_BYTES) throw new Error('Payload excede 64 KiB canonicalizado.');
  return {
    request_id: value.request_id,
    origin: value.origin,
    grant_id: value.grant_id,
    connection_id: value.connection_id,
    issuer: value.issuer,
    audience: value.audience,
    resource: value.resource,
    agent_id: value.agent_id,
    sponsor_id: value.sponsor_id,
    roles: [...value.roles] as string[],
    domain: value.domain as AuthorityDomain,
    product_id: value.product_id,
    tenant_id: value.tenant_id,
    workspace_id: value.workspace_id,
    department_id: value.department_id,
    tool: value.tool,
    operation: value.operation as AuthorizationOperation,
    purpose: value.purpose,
    risk_level: value.risk_level as AuthorizationRiskLevel,
    scope: value.scope,
    context: value.context,
    payload: structuredClone(value.payload),
    idempotency_key: value.idempotency_key,
  };
}

function parseApproval(value: unknown): HumanApproval {
  if (!isRecord(value) || !hasExactKeys(value, [
    'approval_id', 'approver_type', 'approved_by', 'approved_at', 'expires_at', 'risk_level', 'mode',
    'payload_hash', 'resource', 'context', 'idempotency_key', 'action_hash',
  ]) || !validId(value.approval_id) || value.approver_type !== 'human' || !validId(value.approved_by)
    || !validTimestamp(value.approved_at) || !validTimestamp(value.expires_at)
    || Date.parse(value.expires_at) <= Date.parse(value.approved_at)
    || !['L3', 'L4'].includes(String(value.risk_level))
    || !['human_approval', 'explicit_human_approval'].includes(String(value.mode))
    || typeof value.payload_hash !== 'string' || !SHA256.test(value.payload_hash)
    || !validText(value.resource) || !validText(value.context)
    || typeof value.idempotency_key !== 'string' || !OPAQUE_KEY.test(value.idempotency_key)
    || typeof value.action_hash !== 'string' || !SHA256.test(value.action_hash)) {
    throw new Error('Aprovação humana inválida.');
  }
  return {
    approval_id: value.approval_id,
    approver_type: 'human',
    approved_by: value.approved_by,
    approved_at: value.approved_at,
    expires_at: value.expires_at,
    risk_level: value.risk_level as HumanApproval['risk_level'],
    mode: value.mode as HumanApproval['mode'],
    payload_hash: value.payload_hash,
    resource: value.resource,
    context: value.context,
    idempotency_key: value.idempotency_key,
    action_hash: value.action_hash,
  };
}

function expectedApprovalMode(riskLevel: AuthorizationRiskLevel): HumanApproval['mode'] | null {
  if (riskLevel === 'L3') return 'human_approval';
  if (riskLevel === 'L4') return 'explicit_human_approval';
  return null;
}

function approvalActionHash(
  request: AuthorizationRequest,
  policy: AuthorizationPolicy,
  grant: AuthorizationGrant,
  approval: Omit<HumanApproval, 'action_hash' | 'payload_hash'>,
  payloadHash: string,
): string {
  return sha256Canonical({
    version: 1,
    request_hash: sha256Canonical(request),
    policy_hash: sha256Canonical(policy),
    grant_hash: sha256Canonical(grant),
    payload_hash: payloadHash,
    approval,
  });
}

/**
 * Hash que fixa uma ação antes da aprovação: pedido, política, grant e payload canonicalizados.
 * Usado pelo fluxo de aprovação interativa para guardar no ledger só o vínculo, nunca o grant.
 */
export function authorizationBindingHash(
  requestInput: AuthorizationRequest,
  policyInput: AuthorizationPolicy,
  grantInput: AuthorizationGrant,
): string {
  const request = parseRequest(requestInput);
  const policy = parsePolicy(policyInput);
  const grant = parseGrant(grantInput);
  return sha256Canonical({
    version: 1,
    request_hash: sha256Canonical(request),
    policy_hash: sha256Canonical(policy),
    grant_hash: sha256Canonical(grant),
    payload_hash: authorizationPayloadHash(request.payload),
  });
}

export function createHumanApproval(input: CreateHumanApprovalInput): HumanApproval {
  const request = parseRequest(input.request);
  const policy = parsePolicy(input.policy);
  const grant = parseGrant(input.grant);
  const mode = expectedApprovalMode(request.risk_level);
  if (!mode || request.idempotency_key === null || !validId(input.approval_id)
    || !validId(input.approved_by) || !validTimestamp(input.approved_at) || !validTimestamp(input.expires_at)
    || Date.parse(input.expires_at) <= Date.parse(input.approved_at)) {
    throw new Error('Dados inválidos para criar confirmação humana vinculada.');
  }
  const payloadHash = authorizationPayloadHash(request.payload);
  const withoutHash: Omit<HumanApproval, 'action_hash' | 'payload_hash'> = {
    approval_id: input.approval_id,
    approver_type: 'human',
    approved_by: input.approved_by,
    approved_at: input.approved_at,
    expires_at: input.expires_at,
    risk_level: request.risk_level as HumanApproval['risk_level'],
    mode,
    resource: request.resource,
    context: request.context,
    idempotency_key: request.idempotency_key,
  };
  return {
    ...withoutHash,
    payload_hash: payloadHash,
    action_hash: approvalActionHash(request, policy, grant, withoutHash, payloadHash),
  };
}

function isGenericTool(tool: string): boolean {
  return hasSegment(tool, ['sql', 'shell'])
    || (hasSegment(tool, ['remote']) && hasSegment(tool, ['exec', 'execute', 'command']))
    || (hasSegment(tool, ['proxy']) && hasSegment(tool, ['admin', 'administrative', 'route']));
}

function isSelfPolicyModification(request: AuthorizationRequest, policy: AuthorizationPolicy): boolean {
  if (request.operation !== 'write') return false;
  if (hasSegment(request.tool, ['policy', 'policies', 'rbac'])) return true;
  if (request.resource === 'gubern:policy:' + policy.policy_id || request.resource === 'policy:' + policy.policy_id) return true;
  if (!hasSegment(request.tool, ['role', 'roles', 'grant', 'grants', 'permission', 'permissions', 'scope', 'scopes'])) return false;
  return request.payload.agent_id === request.agent_id || request.payload.subject_agent_id === request.agent_id;
}

function bindingReason(request: AuthorizationRequest, bound: AuthorizationGrant | AuthorizationPolicy): AuthorizationReason | null {
  if (request.domain !== bound.domain) return 'domain_mismatch';
  if (request.product_id !== bound.product_id) return 'product_mismatch';
  if (request.tenant_id !== bound.tenant_id) return 'tenant_mismatch';
  if (request.agent_id !== bound.agent_id || request.sponsor_id !== bound.sponsor_id) return 'identity_mismatch';
  if (request.workspace_id !== bound.workspace_id) return 'workspace_mismatch';
  if (request.department_id !== bound.department_id) return 'department_mismatch';
  return null;
}

export class AuthorizationGateway {
  readonly #now: () => Date;
  readonly #revokedGrants = new Set<string>();
  readonly #cache = new Map<string, CachedAllow>();
  readonly #audit: AuthorizationAuditEvent[] = [];

  public constructor(options: AuthorizationGatewayOptions = {}) {
    this.#now = options.now ?? (() => new Date());
  }

  public get auditLog(): readonly AuthorizationAuditEvent[] {
    return Object.freeze([...this.#audit]);
  }

  public get cacheEntryCount(): number {
    return this.#cache.size;
  }

  /** Revogação local explícita: remove todo allow cacheado do grant antes de retornar. */
  public revokeGrant(grantId: string): void {
    if (!validId(grantId)) throw new Error('Grant ID inválido.');
    this.#revokedGrants.add(grantId);
    this.invalidateGrantCache(grantId);
  }

  private invalidateGrantCache(grantId: string): void {
    for (const [key, entry] of this.#cache) {
      if (entry.grant_id === grantId) this.#cache.delete(key);
    }
  }

  private purgeExpiredCache(nowMs: number): void {
    for (const [key, entry] of this.#cache) {
      if (entry.expires_at_ms <= nowMs) this.#cache.delete(key);
    }
  }

  private record(
    allowed: boolean,
    reason: AuthorizationReason,
    request: AuthorizationRequest | null,
    policyId: string | null,
    payloadHash: string | null,
    cacheHit: boolean,
    now: Date,
  ): AuthorizationDecision {
    const sequence = this.#audit.length + 1;
    const event: AuthorizationAuditEvent = Object.freeze({
      sequence,
      decided_at: now.toISOString(),
      request_id: request?.request_id ?? null,
      agent_id: request?.agent_id ?? null,
      sponsor_id: request?.sponsor_id ?? null,
      connection_id: request?.connection_id ?? null,
      grant_id: request?.grant_id ?? null,
      policy_id: policyId,
      workspace_id: request?.workspace_id ?? null,
      department_id: request?.department_id ?? null,
      resource: request?.resource ?? null,
      action: request?.tool ?? null,
      payload_hash: payloadHash,
      result: allowed ? 'allow' : 'deny',
      reason,
      origin: request?.origin ?? null,
      cache_hit: cacheHit,
    });
    this.#audit.push(event);
    return Object.freeze({
      allowed,
      reason,
      payload_hash: payloadHash,
      effective_scopes: Object.freeze(allowed && request ? [request.scope] : []),
      cache_hit: cacheHit,
      audit_sequence: sequence,
    });
  }

  public authorize(input: unknown): AuthorizationDecision {
    let request: AuthorizationRequest | null = null;
    let policy: AuthorizationPolicy | null = null;
    let payloadHash: string | null = null;
    let now: Date;
    try {
      now = this.#now();
      if (!Number.isFinite(now.getTime())) throw new Error('Relógio inválido.');
    } catch {
      return this.record(false, 'internal_error', null, null, null, false, new Date(0));
    }
    this.purgeExpiredCache(now.getTime());
    try {
      if (!isRecord(input) || !hasExactKeys(input, ['version', 'request'], ['policy', 'grants', 'approval'])
        || input.version !== 1) throw new Error('Entrada do gateway inválida.');
      request = parseRequest(input.request);
      payloadHash = authorizationPayloadHash(request.payload);
    } catch (error) {
      return this.record(false, error instanceof PlaintextSecretError ? 'plaintext_secret_denied' : 'invalid_request', request, null, payloadHash, false, now);
    }

    try {
      policy = parsePolicy(input.policy);
    } catch (error) {
      return this.record(false, error instanceof PlaintextSecretError ? 'plaintext_secret_denied' : 'policy_missing_or_invalid', request, null, payloadHash, false, now);
    }

    let grants: AuthorizationGrant[];
    try {
      if (!Array.isArray(input.grants) || input.grants.length > 512) throw new Error('Lista de grants inválida.');
      grants = input.grants.map((grant) => parseGrant(grant));
      if (new Set(grants.map((grant) => grant.grant_id)).size !== grants.length) throw new Error('Grant duplicado.');
    } catch (error) {
      return this.record(false, error instanceof PlaintextSecretError ? 'plaintext_secret_denied' : 'grant_missing_or_invalid', request, policy.policy_id, payloadHash, false, now);
    }

    const grant = grants.find((candidate) => candidate.grant_id === request.grant_id);
    if (!grant) return this.record(false, 'grant_not_found', request, policy.policy_id, payloadHash, false, now);
    if (grant.status === 'revoked' || this.#revokedGrants.has(grant.grant_id)) {
      this.invalidateGrantCache(grant.grant_id);
      return this.record(false, 'grant_revoked', request, policy.policy_id, payloadHash, false, now);
    }
    if (Date.parse(grant.not_before) > now.getTime()) {
      return this.record(false, 'grant_not_yet_valid', request, policy.policy_id, payloadHash, false, now);
    }
    if (Date.parse(grant.expires_at) <= now.getTime()) {
      this.invalidateGrantCache(grant.grant_id);
      return this.record(false, 'grant_expired', request, policy.policy_id, payloadHash, false, now);
    }

    let approval: HumanApproval | null = null;
    try {
      if (input.approval !== undefined) {
        try { approval = parseApproval(input.approval); }
        catch (error) {
          return this.record(false, error instanceof PlaintextSecretError ? 'plaintext_secret_denied' : 'approval_invalid', request, policy.policy_id, payloadHash, false, now);
        }
      }
      const cacheKey = sha256Canonical({ request, policy, grant, approval });
      const cached = this.#cache.get(cacheKey);
      if (cached && cached.expires_at_ms > now.getTime()) {
        return this.record(true, 'allowed', request, policy.policy_id, cached.payload_hash, true, now);
      }
      if (cached) this.#cache.delete(cacheKey);

      const grantBinding = bindingReason(request, grant);
      if (grantBinding) return this.record(false, grantBinding, request, policy.policy_id, payloadHash, false, now);
      const policyBinding = bindingReason(request, policy);
      if (policyBinding) return this.record(false, policyBinding, request, policy.policy_id, payloadHash, false, now);
      if (request.connection_id !== grant.connection_id) {
        return this.record(false, 'connection_mismatch', request, policy.policy_id, payloadHash, false, now);
      }
      if (request.issuer !== grant.issuer) return this.record(false, 'issuer_mismatch', request, policy.policy_id, payloadHash, false, now);
      if (request.audience !== grant.audience) return this.record(false, 'audience_mismatch', request, policy.policy_id, payloadHash, false, now);
      if (request.resource !== grant.resource) return this.record(false, 'resource_mismatch', request, policy.policy_id, payloadHash, false, now);
      if (isGenericTool(request.tool)) {
        return this.record(false, 'generic_tool_denied', request, policy.policy_id, payloadHash, false, now);
      }
      if (isSelfPolicyModification(request, policy)) {
        return this.record(false, 'self_policy_modification_denied', request, policy.policy_id, payloadHash, false, now);
      }
      if (RISK_RANK[request.risk_level] < RISK_RANK[minimumRiskForTool(request.tool, request.operation)]) {
        return this.record(false, 'operation_or_risk_denied', request, policy.policy_id, payloadHash, false, now);
      }

      const sameTool = policy.rules.filter((rule) => rule.connection_id === request.connection_id
        && rule.tool === request.tool && rule.purpose === request.purpose);
      if (sameTool.length === 0) {
        return this.record(false, 'tool_or_purpose_denied', request, policy.policy_id, payloadHash, false, now);
      }
      const rule = sameTool.find((candidate) => candidate.operation === request.operation
        && candidate.risk_level === request.risk_level);
      if (!rule) return this.record(false, 'operation_or_risk_denied', request, policy.policy_id, payloadHash, false, now);
      if (!grant.provider_scopes.includes(request.scope) || !rule.scopes.includes(request.scope)) {
        return this.record(false, 'scope_denied', request, policy.policy_id, payloadHash, false, now);
      }

      const approvalMode = expectedApprovalMode(request.risk_level);
      if (approvalMode) {
        if (!approval || request.idempotency_key === null) {
          return this.record(false, 'approval_required', request, policy.policy_id, payloadHash, false, now);
        }
        if (Date.parse(approval.expires_at) <= now.getTime()) {
          this.#cache.delete(cacheKey);
          return this.record(false, 'approval_expired', request, policy.policy_id, payloadHash, false, now);
        }
        if (approval.approved_by === request.agent_id || Date.parse(approval.approved_at) > now.getTime()
          || approval.risk_level !== request.risk_level || approval.mode !== approvalMode
          || approval.payload_hash !== payloadHash || approval.resource !== request.resource
          || approval.context !== request.context || approval.idempotency_key !== request.idempotency_key) {
          return this.record(false, 'approval_invalid', request, policy.policy_id, payloadHash, false, now);
        }
        const expectedHash = approvalActionHash(request, policy, grant, {
          approval_id: approval.approval_id,
          approver_type: approval.approver_type,
          approved_by: approval.approved_by,
          approved_at: approval.approved_at,
          expires_at: approval.expires_at,
          risk_level: approval.risk_level,
          mode: approval.mode,
          resource: approval.resource,
          context: approval.context,
          idempotency_key: approval.idempotency_key,
        }, payloadHash);
        if (approval.action_hash !== expectedHash) {
          return this.record(false, 'approval_invalid', request, policy.policy_id, payloadHash, false, now);
        }
      } else if (approval) {
        return this.record(false, 'approval_invalid', request, policy.policy_id, payloadHash, false, now);
      }

      const expiresAtMs = Math.min(Date.parse(grant.expires_at), approval ? Date.parse(approval.expires_at) : Number.POSITIVE_INFINITY);
      if (this.#cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = this.#cache.keys().next().value;
        if (typeof oldest === 'string') this.#cache.delete(oldest);
      }
      this.#cache.set(cacheKey, {
        grant_id: grant.grant_id,
        payload_hash: payloadHash,
        expires_at_ms: expiresAtMs,
      });
      return this.record(true, 'allowed', request, policy.policy_id, payloadHash, false, now);
    } catch (error) {
      return this.record(false, error instanceof PlaintextSecretError ? 'plaintext_secret_denied' : 'internal_error', request, policy.policy_id, payloadHash, false, now);
    }
  }
}
