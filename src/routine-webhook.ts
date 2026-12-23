import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { FileSecretVault, VAULT_KEY_ENV } from './file-secret-vault.js';
import { UnavailableSecretVault, type SecretVault } from './secret-vault.js';
import { webhookRunKey, webhookRunRejection, type DurableRoutineRegistry } from './routine-registry.js';
import { createRoutineTask } from './routine-engine.js';

/**
 * GUB-022 Fatia 3 — gatilho de rotina por webhook assinado (docs/57 §10).
 *
 * Assinatura: `v1=` + HMAC-SHA256 em hex, com o segredo da rotina (resolvido no cofre por
 * `webhook_secret_ref`, nunca guardado na rotina), sobre
 * `gubern.routine-webhook.v1:<routine_id>.<timestamp>.<nonce>.<sha256 do corpo>`. O `routine_id` na
 * mensagem impede reaproveitar uma entrega em outra rotina; o timestamp limita a janela a ±5 min; o
 * nonce é de uso único para sempre (a run key deriva dele e fica no ledger).
 *
 * O corpo não é repassado à tarefa nem gravado: só o digest vai para o ledger. Conteúdo externo não
 * entra no prompt de agente por esta via. Respostas públicas não distinguem o motivo da recusa.
 */

export const WEBHOOK_SIGNATURE_CONTEXT = 'gubern.routine-webhook.v1:';
export const WEBHOOK_MAX_SKEW_MS = 5 * 60_000;
export const WEBHOOK_MAX_BODY_BYTES = 256 * 1024;

export interface WebhookDelivery {
  readonly routine_id: string;
  /** Segundos Unix, como texto de dígitos. */
  readonly timestamp: string;
  readonly nonce: string;
  readonly signature: string;
  readonly body: Buffer;
}

export type WebhookRejectReason =
  | 'malformed'
  | 'body_too_large'
  | 'stale_timestamp'
  | 'unknown_routine'
  | 'not_webhook'
  | 'inactive'
  | 'secret_unavailable'
  | 'bad_signature'
  | 'replay'
  | 'busy'
  | 'rate_limited';

export type WebhookResult =
  | { readonly status: 'fired'; readonly task_id: string }
  | { readonly status: 'rejected'; readonly reason: WebhookRejectReason };

/** Status HTTP sugerido para a resposta pública: o motivo detalhado fica só no retorno interno. */
export function webhookHttpStatus(result: WebhookResult): number {
  if (result.status === 'fired') return 202;
  if (result.reason === 'busy' || result.reason === 'rate_limited') return 429;
  if (result.reason === 'body_too_large') return 413;
  return 401;
}

export function webhookSigningMessage(routineId: string, timestamp: string, nonce: string, bodySha256: string): string {
  return `${WEBHOOK_SIGNATURE_CONTEXT}${routineId}.${timestamp}.${nonce}.${bodySha256}`;
}

/** Assina uma entrega (para emissores e testes). */
export function signRoutineWebhook(secret: Buffer, routineId: string, timestamp: string, nonce: string, body: Buffer): string {
  const digest = createHash('sha256').update(body).digest('hex');
  return 'v1=' + createHmac('sha256', secret).update(webhookSigningMessage(routineId, timestamp, nonce, digest)).digest('hex');
}

const reject = (reason: WebhookRejectReason): WebhookResult => Object.freeze({ status: 'rejected', reason });

/**
 * Verifica e, se válida, dispara a rotina: cria a tarefa `queued` e registra `routine.triggered`.
 * Ordem: formato e janela → rotina ativa com webhook → segredo e assinatura → estado (replay,
 * execução aberta, limite de agente) → tarefa → evento.
 */
export async function handleRoutineWebhook(
  registry: DurableRoutineRegistry,
  vault: SecretVault,
  delivery: WebhookDelivery,
  now: Date,
): Promise<WebhookResult> {
  const nowMs = now.getTime();
  if (!Buffer.isBuffer(delivery.body)) return reject('malformed');
  if (delivery.body.length > WEBHOOK_MAX_BODY_BYTES) return reject('body_too_large');
  if (!/^\d{1,12}$/.test(delivery.timestamp) || !/^v1=[0-9a-f]{64}$/.test(delivery.signature)) return reject('malformed');
  let runKey: string;
  try { runKey = webhookRunKey(delivery.routine_id, delivery.nonce); }
  catch { return reject('malformed'); }
  const signedAtMs = Number(delivery.timestamp) * 1000;
  if (Math.abs(nowMs - signedAtMs) > WEBHOOK_MAX_SKEW_MS) return reject('stale_timestamp');

  await registry.sync();
  const routine = registry.get(delivery.routine_id);
  if (!routine) return reject('unknown_routine');
  const secretRef = routine.definition.webhook_secret_ref;
  if (!secretRef) return reject('not_webhook');
  if (routine.status !== 'active') return reject('inactive');

  const bodySha256 = createHash('sha256').update(delivery.body).digest('hex');
  let lease;
  try {
    lease = await vault.resolve(secretRef, {
      grant_id: routine.definition.routine_id,
      connection_id: 'routine-webhook',
      workspace_id: routine.definition.workspace_id,
      domain: 'tenant',
    });
  } catch {
    return reject('secret_unavailable');
  }
  let valid: boolean;
  try {
    valid = await lease.use((secret) => {
      const expected = Buffer.from(signRoutineWebhook(secret, delivery.routine_id, delivery.timestamp, delivery.nonce, delivery.body));
      const given = Buffer.from(delivery.signature);
      return expected.length === given.length && timingSafeEqual(expected, given);
    });
  } finally {
    lease.dispose();
  }
  if (!valid) return reject('bad_signature');

  const stateReason = webhookRunRejection(routine, runKey, delivery.nonce, signedAtMs);
  if (stateReason !== null) return reject(stateReason as WebhookRejectReason);

  // O evento vem antes da tarefa: o replay do ledger decide disputas entre entregas concorrentes e só
  // a vencedora cria tarefa. Se o processo cair entre os dois, a reconciliação do motor marca a
  // execução como falha depois de `WEBHOOK_TASK_GRACE_MS`.
  try {
    const { duplicate } = await registry.recordTriggered(delivery.routine_id, delivery.nonce, signedAtMs, bodySha256);
    if (duplicate) return reject('replay');
  } catch (error) {
    // Só a recusa pelo replay (outra entrega venceu a disputa) vira `busy`; qualquer outra falha sobe.
    if (error instanceof Error && /recusada pelo replay/.test(error.message)) return reject('busy');
    throw error;
  }
  const taskId = await createRoutineTask(registry.stateDirectory, routine, runKey, nowMs);
  return Object.freeze({ status: 'fired', task_id: taskId });
}

export interface RoutineWebhookVaultOptions {
  readonly keyPath?: string | undefined;
  readonly keyId?: string | undefined;
  readonly projectRoot?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly now?: () => Date;
}

export interface RoutineWebhookVaultHandle {
  readonly vault: SecretVault;
  readonly mode: 'encrypted_file' | 'unavailable';
  readonly configured: boolean;
  readonly reason: 'ready' | 'unconfigured' | 'open_failed';
  dispose(): void;
}

/**
 * Abre o cofre padrão para webhooks de rotina (GUB-022, ADR-0046/0050; aprovação do operador em
 * 2026-12-22): usa `FileSecretVault` quando `keyPath` (ou `GUBERN_VAULT_KEY_FILE`) está configurado
 * e válido; na ausência ou falha de abertura retorna `UnavailableSecretVault` (fail-closed), sem
 * vazar caminhos nem material sensível.
 */
export async function openRoutineWebhookVault(
  stateDirectory: string,
  options: RoutineWebhookVaultOptions = {},
): Promise<RoutineWebhookVaultHandle> {
  const effectiveKeyPath = options.keyPath !== undefined
    ? options.keyPath
    : (options.env ? options.env[VAULT_KEY_ENV] : process.env[VAULT_KEY_ENV]);
  if (typeof effectiveKeyPath !== 'string' || effectiveKeyPath.trim().length === 0) {
    return Object.freeze({
      vault: new UnavailableSecretVault(),
      mode: 'unavailable',
      configured: false,
      reason: 'unconfigured',
      dispose() { /* sem chave em memória */ },
    });
  }
  try {
    const vault = await FileSecretVault.open(stateDirectory, {
      keyPath: effectiveKeyPath,
      ...(options.keyId !== undefined ? { keyId: options.keyId } : {}),
      ...(options.projectRoot !== undefined ? { projectRoot: options.projectRoot } : {}),
      ...(options.now !== undefined ? { now: options.now } : {}),
    });
    return Object.freeze({
      vault,
      mode: 'encrypted_file',
      configured: true,
      reason: 'ready',
      dispose() { vault.dispose(); },
    });
  } catch {
    return Object.freeze({
      vault: new UnavailableSecretVault(),
      mode: 'unavailable',
      configured: false,
      reason: 'open_failed',
      dispose() { /* falha fechada sem chave em memória */ },
    });
  }
}

/**
 * Resolve o segredo do webhook usando o cofre cifrado padrão (`FileSecretVault`, ADR-0046/0050)
 * com fallback fail-closed (`UnavailableSecretVault`) e zera a chave em memória ao terminar.
 */
export async function handleRoutineWebhookWithVault(
  registry: DurableRoutineRegistry,
  delivery: WebhookDelivery,
  now: Date,
  vaultOptions: RoutineWebhookVaultOptions = {},
): Promise<WebhookResult> {
  const handle = await openRoutineWebhookVault(registry.stateDirectory, vaultOptions);
  try {
    return await handleRoutineWebhook(registry, handle.vault, delivery, now);
  } finally {
    handle.dispose();
  }
}
