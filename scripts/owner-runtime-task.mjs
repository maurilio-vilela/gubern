// GUB-008 Fatia 8 — tarefa real do GUBERN pelo `runtime run` com o host de dono (docs/51 §16, docs/53).
//
//   node scripts/owner-runtime-task.mjs runner-profile <manifesto.yaml> <profile-id> <runner-id>
//     imprime o perfil de runner (YAML) cujo argv é exatamente o do plano de dono com o worker.
//   node scripts/owner-runtime-task.mjs run <manifesto.yaml> <profile-id> <runner-id> <task-id> [janelas]
//     roda `gubern runtime run <task-id> --profile <runner-id>` no projeto do diretório atual,
//     com o SandboxedNdjsonRuntimeAdapter usando o OwnerRuntimeExecutionHost. `janelas` no formato
//     `five-hours=18000:20,weekly=604800:200` (segundos:execuções); padrão `five-hours=18000:20`.
//   node scripts/owner-runtime-task.mjs retry <manifesto.yaml> <profile-id> <runner-id> <session-id> [janelas]
//     roda `gubern runtime retry <session-id> --profile <runner-id> --confirm-process-stopped yes
//     --confirm-unknown-effects yes` com o mesmo host. As confirmações são do operador que invoca o
//     comando (ADR-0028); o worker reconcilia pelo journal antes de qualquer efeito.
//   node scripts/owner-runtime-task.mjs dispatch <manifesto.yaml> <profile-id> <runner-id> <task-id> <owner-id> [janelas]
//     roda `gubern delegation dispatch <task-id> --as <owner-id> --profile <runner-id>` (ADR-0048 Etapa 1)
//     com o mesmo host: a filha aprovada passa por toda a elegibilidade do despacho e executa pelo
//     caminho de `runtime run`. Exige a tarefa explícita, para conferir o workspace antes.
//
// Executar como o usuário dedicado do perfil. Recusa workspace fora de `gubern_owner` (ADR-0039).
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { runCli } from '../dist/src/cli.js';
import { parseOwnerRuntimeProfiles } from '../dist/src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan } from '../dist/src/owner-runtime-home.js';
import { DurableOwnerQuotaGate } from '../dist/src/durable-owner-quota.js';
import { OwnerRuntimeExecutionHost } from '../dist/src/owner-runtime-host.js';
import { SandboxedNdjsonRuntimeAdapter } from '../dist/src/runtime-adapter.js';

const WORKER = { executable: '/usr/local/bin/gubern-claude-worker' };
const [command, manifestPath, profileId, runnerId, taskId, ...rest] = process.argv.slice(2);
// `dispatch` leva o dono antes das janelas; `supervise` não tem tarefa; os demais, só as janelas.
const ownerId = command === 'dispatch' ? rest[0] : undefined;
const windowsText = command === 'dispatch' ? rest[1] : command === 'supervise' ? taskId : rest[0];
// Acima da duração máxima de uma sessão (3600 s): só libera a vaga de um processo que caiu.
const STALE_EXECUTION_MS = 75 * 60 * 1000;

function fail(message) {
  console.error(message);
  process.exit(2);
}

if (!['runner-profile', 'run', 'retry', 'dispatch', 'supervise'].includes(command) || !manifestPath || !profileId || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(runnerId ?? '')) {
  fail('uso: owner-runtime-task.mjs runner-profile|run|retry|dispatch <manifesto.yaml> <profile-id> <runner-id> [<task-id> [<owner-id>] [janelas]]\n     owner-runtime-task.mjs supervise <manifesto.yaml> <profile-id> <runner-id> [janelas]');
}
const profile = parseOwnerRuntimeProfiles(parse(await readFile(manifestPath, 'utf8'))).find((p) => p.id === profileId);
if (!profile) fail('Perfil não encontrado no manifesto.');

if (command === 'runner-profile') {
  // O argv não depende do worktree; um caminho qualquer fora do HOME serve para montar o plano.
  const plan = ownerRuntimeExecutionPlan({
    profile, workspace_id: profile.workspace_ids[0], worktree_path: '/srv/plan-only', firewall_verified: true, worker: WORKER,
  });
  const quote = (value) => JSON.stringify(value);
  process.stdout.write([
    `  - id: ${runnerId}`,
    `    executable: ${quote(plan.argv[0])}`,
    `    args: [${plan.argv.slice(1).map(quote).join(', ')}]`,
    '    protocol_version: 2',
    '    timeout_seconds: 900',
    '    cpu_seconds: 900',
    '    memory_mb: 8192',
    '    process_limit: 128',
    '    file_size_mb: 64',
    '    max_output_bytes: 1048576',
    '',
  ].join('\n'));
  process.exit(0);
}

const config = parse(await readFile('gubern.yaml', 'utf8'));
const registry = parse(await readFile(join(config.workspace_registry), 'utf8'));
// O supervisor pode iniciar qualquer tarefa dos workspaces do perfil; os demais comandos, só a da tarefa.
let workspaceIds = profile.workspace_ids;
if (command !== 'supervise') {
  let planTaskId = taskId;
  if (command === 'retry') {
    if (!/^[0-9a-f-]{36}$/.test(taskId ?? '')) fail('session-id inválido.');
    planTaskId = JSON.parse(await readFile(join(config.state_dir, 'runtime-sessions', `${taskId}.json`), 'utf8')).task_id;
  }
  if (!/^task_[0-9a-f-]{36}$/.test(planTaskId ?? '')) fail('task-id inválido.');
  if (command === 'dispatch' && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(ownerId ?? '')) fail('owner-id inválido.');
  const plan = parse(await readFile(join(config.state_dir, 'plans', `${planTaskId}.json`), 'utf8'));
  workspaceIds = [plan.workspace_id];
}
for (const id of workspaceIds) {
  if (registry.workspaces.find((item) => item.id === id)?.authority_domain !== 'gubern_owner') {
    fail('O perfil de dono só executa em workspace com authority_domain gubern_owner (ADR-0039).');
  }
}

const windows = (windowsText ?? 'five-hours=18000:20').split(',').map((entry) => {
  const match = entry.match(/^([a-z0-9-]+)=(\d+):(\d+)$/);
  if (!match) fail('Janela de quota inválida: ' + entry);
  return { window_id: match[1], window_ms: Number(match[2]) * 1000, max_executions: Number(match[3]) };
});
// Cota no Event Ledger: vale entre processos e reinícios, então execução manual e supervisor dividem o limite.
const quota = await DurableOwnerQuotaGate.open(resolve(config.state_dir), { registrations: [{ profile, windows }] });
await quota.recoverStale(STALE_EXECUTION_MS, 'owner-runtime-task');
const auditedBefore = quota.auditLog.length;
const host = new OwnerRuntimeExecutionHost({ profile, worker: WORKER, quota, automatic: command === 'supervise' });
const cliArgs = command === 'supervise'
  ? ['runtime', 'supervisor', 'run']
  : command === 'run'
  ? ['runtime', 'run', taskId, '--profile', runnerId]
  : command === 'dispatch'
    ? ['delegation', 'dispatch', taskId, '--as', ownerId, '--profile', runnerId]
    : ['runtime', 'retry', taskId, '--profile', runnerId, '--confirm-process-stopped', 'yes', '--confirm-unknown-effects', 'yes'];
const code = await runCli(cliArgs, { ownerQuota: { gate: quota, profileId: profile.id, staleExecutionMs: STALE_EXECUTION_MS } }, () => new SandboxedNdjsonRuntimeAdapter(host));
process.stdout.write(JSON.stringify({ quota_audit: quota.auditLog.slice(auditedBefore).map(({ event, reason }) => ({ event, reason })) }) + '\n');
process.exit(code);
