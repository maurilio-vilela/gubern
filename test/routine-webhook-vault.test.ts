import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  FileSecretVault,
  VAULT_KEY_ENV,
  createVaultKey,
} from '../src/file-secret-vault.js';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';
import {
  handleRoutineWebhook,
  handleRoutineWebhookWithVault,
  openRoutineWebhookVault,
  signRoutineWebhook,
  webhookHttpStatus,
  type WebhookDelivery,
} from '../src/routine-webhook.js';
import { getTaskPlan } from '../src/task-scheduler.js';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const TS = String(Math.floor(NOW.getTime() / 1000));

function makeRoutine(overrides: Partial<RoutineDefinition> = {}): RoutineDefinition {
  return {
    routine_id: 'deploy-check',
    workspace_id: 'firmvs',
    schedule: null,
    time_zone: 'UTC',
    webhook_secret_ref: 'routine-webhook/deploy-check',
    created_by_type: 'owner',
    created_by: 'owner-maurilio',
    template: {
      objective: 'Verificar deploy notificado',
      acceptance_criteria: ['relatório gerado'],
      constraints: ['somente leitura'],
      context_refs: [],
      risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 300 },
    },
    ...overrides,
  };
}

function makeDelivery(secret: Buffer, nonce: string, overrides: Partial<WebhookDelivery> = {}): WebhookDelivery {
  const base = {
    routine_id: overrides.routine_id ?? 'deploy-check',
    timestamp: overrides.timestamp ?? TS,
    nonce,
    body: overrides.body ?? Buffer.from('{"release":"v1"}'),
  };
  return {
    ...base,
    signature: overrides.signature ?? signRoutineWebhook(secret, base.routine_id, base.timestamp, base.nonce, base.body),
  };
}

async function createTempEnv(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-ag14-webhook-vault-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const state = join(project, '.gubern');
  const keysDir = join(base, 'keys');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await mkdir(keysDir, { recursive: true, mode: 0o700 });
  const keyPath = join(keysDir, 'master-v1.key');
  await createVaultKey(keyPath, [project]);
  const registry = await DurableRoutineRegistry.open(state, { now: () => new Date('2026-12-22T11:00:00.000Z') });
  await registry.create(makeRoutine());
  return { base, project, state, keysDir, keyPath, registry };
}

test('AG-14: webhook resolve segredo via FileSecretVault cifrado (v1 e pós-rotação v2 ADR-0050)', async (t) => {
  const { project, state, keysDir, keyPath, registry } = await createTempEnv(t);

  // Grava segredo no cofre cifrado v1 (apenas temporário no teste)
  const adminVault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  const secret = await adminVault.generate('routine-webhook/deploy-check', 'firmvs', 'tenant', 'owner-maurilio');
  adminVault.dispose();

  // Disparo via handleRoutineWebhookWithVault com GUBERN_VAULT_KEY_FILE isolado no objeto env
  const fired1 = await handleRoutineWebhookWithVault(
    registry,
    makeDelivery(secret, 'nonce-ag14-0000000001'),
    NOW,
    { projectRoot: project, env: { [VAULT_KEY_ENV]: keyPath } },
  );
  assert.equal(fired1.status, 'fired');
  assert.equal(webhookHttpStatus(fired1), 202);
  const task1 = await getTaskPlan(state, (fired1 as { task_id: string }).task_id);
  assert.equal(task1.status, 'queued');
  assert.equal(task1.workspace_id, 'firmvs');

  // Conclui tarefa anterior para permitir novo disparo após rotação da chave mestra (ADR-0050)
  const planPath = join(state, 'plans', task1.task_id + '.json');
  const plan = JSON.parse(await (await import('node:fs/promises')).readFile(planPath, 'utf8'));
  plan.status = 'completed';
  await writeFile(planPath, JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
  await chmod(planPath, 0o600);
  // Avança engine para reconciliar conclusão do run anterior
  const { RoutineEngine } = await import('../src/routine-engine.js');
  await new RoutineEngine(registry).tick(NOW);

  // Rotaciona a chave mestra para v2 (ADR-0050)
  const keyPathV2 = join(keysDir, 'master-v2.key');
  await createVaultKey(keyPathV2, [project]);
  const rotator = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  const rotated = await rotator.rotateMasterKey({
    newKeyPath: keyPathV2,
    ownerId: 'owner-maurilio',
    initialKeyId: 'vk_v1',
    newKeyId: 'vk_v2',
  });
  rotator.dispose();
  assert.equal(rotated.version, 2);

  // Chave antiga aposentada falha fechado (secret_unavailable / HTTP 401)
  const deniedOldKey = await handleRoutineWebhookWithVault(
    registry,
    makeDelivery(secret, 'nonce-ag14-0000000002'),
    NOW,
    { keyPath, keyId: 'vk_v1', projectRoot: project },
  );
  assert.deepEqual(deniedOldKey, { status: 'rejected', reason: 'secret_unavailable' });
  assert.equal(webhookHttpStatus(deniedOldKey), 401);

  // Nova chave mestra v2 resolve o mesmo segredo e dispara normalmente
  const fired2 = await handleRoutineWebhookWithVault(
    registry,
    makeDelivery(secret, 'nonce-ag14-0000000003'),
    NOW,
    { keyPath: keyPathV2, keyId: 'vk_v2', projectRoot: project },
  );
  assert.equal(fired2.status, 'fired');
  assert.equal(webhookHttpStatus(fired2), 202);
});

test('AG-14: cofre não configurado, chave insegura, symlink ou dentro do projeto falham fechado (UnavailableSecretVault)', async (t) => {
  const { base, project, state, keysDir, keyPath, registry } = await createTempEnv(t);
  const adminVault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  const secret = await adminVault.generate('routine-webhook/deploy-check', 'firmvs', 'tenant', 'owner-maurilio');
  adminVault.dispose();

  // 1. Sem variável de ambiente e sem keyPath -> unconfigured, fail-closed
  const hUnconfigured = await openRoutineWebhookVault(state, { projectRoot: project, env: {} });
  assert.equal(hUnconfigured.mode, 'unavailable');
  assert.equal(hUnconfigured.configured, false);
  assert.equal(hUnconfigured.reason, 'unconfigured');
  assert.deepEqual(
    await handleRoutineWebhook(registry, hUnconfigured.vault, makeDelivery(secret, 'nonce-ag14-unconf001'), NOW),
    { status: 'rejected', reason: 'secret_unavailable' },
  );

  // 2. Chave inexistente -> open_failed, fail-closed
  const hMissing = await openRoutineWebhookVault(state, {
    keyPath: join(keysDir, 'does-not-exist.key'),
    projectRoot: project,
  });
  assert.equal(hMissing.mode, 'unavailable');
  assert.equal(hMissing.reason, 'open_failed');

  // 3. Chave com permissão 0644 -> open_failed, fail-closed
  const insecureKey = join(keysDir, 'insecure.key');
  await createVaultKey(insecureKey, [project]);
  await chmod(insecureKey, 0o644);
  const hInsecure = await openRoutineWebhookVault(state, { keyPath: insecureKey, projectRoot: project });
  assert.equal(hInsecure.mode, 'unavailable');
  assert.equal(hInsecure.reason, 'open_failed');

  // 4. Symlink para chave válida -> open_failed, fail-closed
  const linkKey = join(keysDir, 'link.key');
  await symlink(keyPath, linkKey);
  const hSymlink = await openRoutineWebhookVault(state, { keyPath: linkKey, projectRoot: project });
  assert.equal(hSymlink.mode, 'unavailable');
  assert.equal(hSymlink.reason, 'open_failed');

  // 5. Chave colocada dentro do projeto -> open_failed, fail-closed
  const insideProjectKey = join(project, 'leaked.key');
  await writeFile(insideProjectKey, 'a'.repeat(64) + '\n', { mode: 0o600 });
  const hInside = await openRoutineWebhookVault(state, { keyPath: insideProjectKey, projectRoot: project });
  assert.equal(hInside.mode, 'unavailable');
  assert.equal(hInside.reason, 'open_failed');

  // 6. Após dispose(), handle aberto passa a recusar com secret_unavailable
  const hReady = await openRoutineWebhookVault(state, { keyPath, projectRoot: project });
  assert.equal(hReady.mode, 'encrypted_file');
  assert.equal(hReady.configured, true);
  assert.equal(hReady.reason, 'ready');
  hReady.dispose();
  assert.deepEqual(
    await handleRoutineWebhook(registry, hReady.vault, makeDelivery(secret, 'nonce-ag14-disposed1'), NOW),
    { status: 'rejected', reason: 'secret_unavailable' },
  );

  // 7. Isolamento multi-workspace: segredo do workspace dialogix não valida rotina do workspace firmvs
  const crossVault = await FileSecretVault.open(state, { keyPath, projectRoot: project });
  const otherSecret = await crossVault.generate('routine-webhook/other-ws', 'dialogix', 'tenant', 'owner-maurilio');
  crossVault.dispose();
  await registry.create(makeRoutine({ routine_id: 'cross-ws', workspace_id: 'firmvs', webhook_secret_ref: 'routine-webhook/other-ws' }));
  const crossResult = await handleRoutineWebhookWithVault(
    registry,
    makeDelivery(otherSecret, 'nonce-ag14-crossws01', { routine_id: 'cross-ws' }),
    NOW,
    { keyPath, projectRoot: project },
  );
  assert.deepEqual(crossResult, { status: 'rejected', reason: 'secret_unavailable' });
  assert.equal(webhookHttpStatus(crossResult), 401);

  void base;
});
