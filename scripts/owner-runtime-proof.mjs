// GUB-008 — prova real do runner em modo dono (docs/51 §13, docs/52 §8).
// Uso, como o usuário dedicado, a partir de um build do GUBERN:
//   node scripts/owner-runtime-proof.mjs <manifesto.yaml> <profile-id> <workspace-id>
// Executa uma tarefa só de leitura num worktree descartável e imprime apenas metadados.
// Nunca lê nem imprime a credencial do CLI.
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { parse } from 'yaml';
import { parseOwnerRuntimeProfiles } from '../dist/src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan } from '../dist/src/owner-runtime-home.js';
import { probeSandboxTools, runSandboxedCommand } from '../dist/src/sandbox-runner.js';

const [manifestPath, profileId, workspaceId] = process.argv.slice(2);
if (!manifestPath || !profileId || !workspaceId) {
  console.error('uso: owner-runtime-proof.mjs <manifesto.yaml> <profile-id> <workspace-id>');
  process.exit(2);
}

/** O firewall por UID descarta (DROP) tráfego para loopback: a conexão expira em vez de ser recusada. */
function loopbackIsDropped(port = 22, timeoutMs = 3000) {
  return new Promise((resolveCheck) => {
    const socket = connect({ host: '127.0.0.1', port });
    const done = (dropped) => { socket.destroy(); resolveCheck(dropped); };
    socket.setTimeout(timeoutMs, () => done(true));
    socket.once('connect', () => done(false));
    socket.once('error', () => done(false));
  });
}

const profile = parseOwnerRuntimeProfiles(parse(await readFile(manifestPath, 'utf8'))).find((p) => p.id === profileId);
if (!profile) throw new Error('Perfil não encontrado no manifesto.');
const firewallVerified = await loopbackIsDropped();
if (!firewallVerified) throw new Error('Firewall por UID não detectado (loopback alcançável); execução recusada.');
const worktree = await realpath(await mkdtemp('/tmp/gubern-owner-proof-'));
try {
  await writeFile(`${worktree}/README.txt`, 'GUBERN owner proof line one\nsecond line\n');
  const plan = ownerRuntimeExecutionPlan({ profile, workspace_id: workspaceId, worktree_path: worktree, firewall_verified: true });
  const probe = await probeSandboxTools();
  if (!probe.available || !probe.tools) throw new Error(probe.detail);
  const runnerProfile = {
    id: profile.id, executable: plan.argv[0], args: plan.argv.slice(1), timeout_seconds: 180,
    cpu_seconds: 120, memory_mb: 65536, process_limit: 128, file_size_mb: 64, max_output_bytes: 1024 * 1024,
  };
  const result = await runSandboxedCommand(worktree, runnerProfile, probe.tools, {
    owner_plan: plan,
    stdin_data: 'Read the file README.txt in the current directory and reply with exactly its first line, nothing else.',
  });
  // json: um objeto; stream-json: NDJSON cujo último evento `type: result` traz o resultado.
  let final = null;
  for (const line of result.stdout.split('\n').reverse()) {
    try { const event = JSON.parse(line); if (event?.type === 'result') { final = event; break; } } catch { /* linha parcial */ }
  }
  console.log(JSON.stringify({
    profile_id: profile.id, status: result.status, exit_code: result.exit_code, duration_ms: result.duration_ms,
    result: final?.result ?? null, is_error: final?.is_error ?? null, num_turns: final?.num_turns ?? null,
    total_cost_usd_estimate: final?.total_cost_usd ?? null,
    stdout_bytes: result.stdout_bytes, stderr_head: result.stderr.slice(0, 300),
  }, null, 1));
} finally {
  await rm(worktree, { recursive: true, force: true });
}
