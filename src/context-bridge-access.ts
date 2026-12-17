import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_POLICY_BYTES = 256 * 1024;
const MAX_GRANTS = 512;

export type ContextBridgePermission = 'project.capabilities.read' | 'project.metrics.read' | 'project.work_request.create' | 'project.work_request.read' | 'project.work_request.review' | 'project.work_request.plan' | 'project.work_request.comment' | 'project.work_request.comment.read' | 'project.work_request.review.read' | 'project.work_request.plan.read';

const PERMISSIONS: readonly ContextBridgePermission[] = ['project.capabilities.read', 'project.metrics.read', 'project.work_request.create', 'project.work_request.read', 'project.work_request.review', 'project.work_request.plan', 'project.work_request.comment', 'project.work_request.comment.read', 'project.work_request.review.read', 'project.work_request.plan.read'];

export interface ContextBridgeGrant {
  readonly consumer_workspace_id: string;
  readonly producer_workspace_id: string;
  readonly permission: ContextBridgePermission;
  readonly status: 'approved' | 'revoked';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function parseContextBridgeAccess(value: unknown): readonly ContextBridgeGrant[] {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.grants) || value.grants.length > MAX_GRANTS
    || Object.keys(value).some((key) => key !== 'version' && key !== 'grants')) {
    throw new Error('Policy local do Context Bridge inválida.');
  }
  const pairs = new Set<string>();
  return value.grants.map((item, index): ContextBridgeGrant => {
    if (!isRecord(item) || Object.keys(item).length !== 4
      || Object.keys(item).some((key) => !['consumer_workspace_id', 'producer_workspace_id', 'permission', 'status'].includes(key))
      || typeof item.consumer_workspace_id !== 'string' || !ID.test(item.consumer_workspace_id)
      || typeof item.producer_workspace_id !== 'string' || !ID.test(item.producer_workspace_id)
      || item.consumer_workspace_id === item.producer_workspace_id
      || !PERMISSIONS.includes(item.permission as ContextBridgePermission)
      || typeof item.status !== 'string' || !['approved', 'revoked'].includes(item.status)) {
      throw new Error('Grant ' + index + ' do Context Bridge inválido.');
    }
    const key = item.consumer_workspace_id + ':' + item.producer_workspace_id + ':' + item.permission;
    if (pairs.has(key)) throw new Error('Grant duplicado no Context Bridge.');
    pairs.add(key);
    return {
      consumer_workspace_id: item.consumer_workspace_id,
      producer_workspace_id: item.producer_workspace_id,
      permission: item.permission as ContextBridgePermission,
      status: item.status as ContextBridgeGrant['status'],
    };
  });
}

function bridgeAccessDeniedMessage(permission: string): string {
  return permission === 'project.metrics.read'
    ? 'Acesso às métricas do Context Bridge negado.'
    : PERMISSIONS.slice(2).includes(permission as ContextBridgePermission)
      ? 'Acesso ao work request do Context Bridge negado.'
      : 'Acesso ao pacote de capabilities negado.';
}

export function authorizeContextBridgeRead(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
  permission: ContextBridgePermission = 'project.capabilities.read',
): void {
  // Fail closed on impossible inputs before touching the collection: a
  // hand-built self-grant, an unknown permission or a non-string identity
  // must deny with the stable message, never match by equality accident
  // (undefined === undefined) or leak a raw TypeError.
  if (typeof consumerWorkspaceId !== 'string' || typeof producerWorkspaceId !== 'string'
    || consumerWorkspaceId === producerWorkspaceId
    || !PERMISSIONS.includes(permission)
    || !Array.isArray(grants)) {
    throw new Error(bridgeAccessDeniedMessage(permission));
  }
  const allowed = grants.some((grant) => grant !== null && typeof grant === 'object'
    && grant.consumer_workspace_id === consumerWorkspaceId
    && grant.producer_workspace_id === producerWorkspaceId && grant.permission === permission
    && grant.status === 'approved');
  if (!allowed) {
    throw new Error(bridgeAccessDeniedMessage(permission));
  }
}

// Opening a work request (GUB-015, Frente 62) uses its own exact grant, never a read
// grant: capabilities/metrics authorization must not silently become write authority.
export function authorizeContextBridgeWorkRequestCreate(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.create');
}

// Listing the requests addressed to a producer (GUB-015, Frente 63) is a third,
// separate authority: the create grant never implies it and it never implies create.
export function authorizeContextBridgeWorkRequestRead(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.read');
}

// Deciding a request addressed to a producer (GUB-015, Frente 65) is a fourth,
// separate authority: deciding is neither opening nor listing, and no other
// work-request grant implies it.
export function authorizeContextBridgeWorkRequestReview(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.review');
}

// Turning an accepted request into a leader draft plan (GUB-015, Frente 66) is a
// fifth, separate authority: deciding is not planning, and no other work-request
// grant implies it.
export function authorizeContextBridgeWorkRequestPlan(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.plan');
}

// Commenting on a request addressed to a producer (GUB-015, Frente 68) is a
// sixth, separate authority: commenting is neither opening, listing, deciding
// nor planning, and no other work-request grant implies it.
export function authorizeContextBridgeWorkRequestComment(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.comment');
}

// Reading the comments of a request addressed to a producer (GUB-015,
// Frente 69) is a seventh, separate authority: reading comments is neither
// commenting on them nor opening, listing, deciding or planning, and no
// other work-request grant implies it.
export function authorizeContextBridgeWorkRequestCommentRead(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.comment.read');
}

// Reading the decision of a request addressed to a producer (GUB-015,
// Frente 70) is an eighth, separate authority: reading the decision is
// neither deciding nor opening, listing, planning or commenting, and no
// other work-request grant implies it.
export function authorizeContextBridgeWorkRequestReviewRead(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.review.read');
}

// Reading the plan link of a request addressed to a producer (GUB-015,
// Frente 71) is a ninth, separate authority: reading the link is neither
// planning nor deciding, opening, listing, commenting or reading comments
// or the decision, and no other work-request grant implies it.
export function authorizeContextBridgeWorkRequestPlanRead(
  grants: readonly ContextBridgeGrant[], consumerWorkspaceId: string, producerWorkspaceId: string,
): void {
  authorizeContextBridgeRead(grants, consumerWorkspaceId, producerWorkspaceId, 'project.work_request.plan.read');
}

function policyReadFailure(error: unknown): NodeJS.ErrnoException {
  // Stable message without OS text or absolute paths; ENOENT keeps its code
  // because CLI callers map a missing state directory to deny-by-default.
  const failure = new Error('Não foi possível ler a policy do Context Bridge.') as NodeJS.ErrnoException;
  if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') failure.code = 'ENOENT';
  return failure;
}

export async function loadContextBridgeAccess(stateDirectory: string): Promise<readonly ContextBridgeGrant[]> {
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) {
    throw new Error('Diretório de estado do Context Bridge inválido.');
  }
  let root: string;
  try { root = await realpath(stateDirectory); }
  catch (error) { throw policyReadFailure(error); }
  const path = join(root, 'bridge-access.yaml');
  let before;
  try { before = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw policyReadFailure(error);
  }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_POLICY_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Policy do Context Bridge inválida; use arquivo regular privado de até 256 KiB.');
  }
  let handle;
  try { handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch (error) { throw policyReadFailure(error); }
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1
      || opened.size > MAX_POLICY_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error('Policy do Context Bridge mudou durante a leitura.');
    }
    content = await handle.readFile('utf8');
  } catch (error) {
    if (error instanceof Error && error.message === 'Policy do Context Bridge mudou durante a leitura.') throw error;
    throw policyReadFailure(error);
  } finally { await handle.close(); }
  let value: unknown;
  try { value = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido na policy do Context Bridge.'); }
  return parseContextBridgeAccess(value);
}
