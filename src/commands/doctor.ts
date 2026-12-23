import {
  GubernError, assertStateInsideProjectReadOnly, loadProject, loadRecoveryDiagnosis, loadWorkspaces,
  pendingRecoveryEntries, workspaceStatus,
  type CliIO, type ProjectConfig, type RecoveryEntry,
} from '../cli-shared.js';
import type { LocalLockDiagnostic, RecoveryInspection } from '../recovery-inspection.js';

interface DoctorRecoveryReport {
  readonly inspected: boolean;
  readonly state_present: boolean;
  readonly pending_counts: {
    readonly runtime: number; readonly runner: number; readonly gates: number; readonly reviews: number;
  };
  readonly pending: readonly RecoveryEntry[];
  readonly locks: readonly LocalLockDiagnostic[];
  readonly near_capacity: readonly { readonly directory: string; readonly records: number }[];
}

export async function doctor(configArg: string | undefined, io: CliIO, output?: string): Promise<void> {
  const version = process.versions.node.split('.').map(Number);
  if ((version[0] ?? 0) < 22 || ((version[0] ?? 0) === 22 && (version[1] ?? 0) < 16)) {
    throw new GubernError('Node.js ' + process.versions.node + ' não é suportado; use Node.js 22.16 ou superior.');
  }
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  await assertStateInsideProjectReadOnly(project);
  const enabled = workspaces.filter((item) => item.enabled);
  const statuses: Array<{ id: string; status: string }> = [];
  for (const workspace of enabled) {
    statuses.push({ id: workspace.id, status: await workspaceStatus(workspace, io.env) });
  }
  const recovery = await collectDoctorRecovery(project);
  if (output === 'json') {
    io.stdout(JSON.stringify({
      node_version: process.versions.node,
      configuration_valid: true,
      registry_workspaces: workspaces.length,
      workspaces: statuses,
      recovery: {
        inspected: recovery.inspected,
        state_present: recovery.state_present,
        pending_counts: recovery.pending_counts,
        pending_total: recovery.pending.length,
        pending: recovery.pending.slice(0, 30),
        locks_total: recovery.locks.length,
        locks: recovery.locks.slice(0, 20).map((lock) => ({
          kind: lock.kind,
          name: lock.name,
          ...(lock.task_id !== undefined ? { task_id: lock.task_id } : {}),
          ...(lock.workspace_id !== undefined ? { workspace_id: lock.workspace_id } : {}),
          ...(lock.pid !== undefined ? { pid: lock.pid } : {}),
          metadata: lock.metadata,
        })),
        near_capacity: recovery.near_capacity,
      },
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Node.js: ' + process.versions.node + ' OK\n');
  io.stdout('Configuração: válida\nRegistry: ' + workspaces.length + ' workspace(s)\n');
  for (const entry of statuses) {
    io.stdout((entry.status === 'ready' ? 'OK ' : 'WARN ') + entry.id + ': ' + entry.status + '\n');
  }
  printRecoveryDiagnosis(recovery, io);
  io.stdout('Doctor concluído. Nenhum agente ou comando externo foi executado.\n');
}


async function collectDoctorRecovery(project: ProjectConfig): Promise<DoctorRecoveryReport> {
  const zeroCounts = { runtime: 0, runner: 0, gates: 0, reviews: 0 };
  let state: RecoveryInspection | undefined;
  try { state = await loadRecoveryDiagnosis(project.stateDirectory); }
  catch {
    return { inspected: false, state_present: false, pending_counts: zeroCounts, pending: [], locks: [], near_capacity: [] };
  }
  if (!state) {
    return { inspected: true, state_present: false, pending_counts: zeroCounts, pending: [], locks: [], near_capacity: [] };
  }
  return {
    inspected: true,
    state_present: true,
    pending_counts: {
      runtime: state.runtime.filter((item) => ['starting', 'running', 'waiting'].includes(item.status)).length,
      runner: state.runner.filter((item) => item.status === 'running').length,
      gates: state.gates.filter((item) => item.status === 'running').length,
      reviews: state.reviews.filter((item) => item.status === 'running').length,
    },
    pending: pendingRecoveryEntries(state),
    locks: state.locks,
    near_capacity: [
      ['runtime-sessions', state.runtime.length], ['runs', state.runner.length],
      ['gate-checks', state.gates.length], ['reviews', state.reviews.length],
    ].filter(([, count]) => Number(count) >= 8_000)
      .map(([directory, records]) => ({ directory: String(directory), records: Number(records) })),
  };
}

function printRecoveryDiagnosis(report: DoctorRecoveryReport, io: CliIO): void {
  if (!report.inspected) {
    io.stdout('WARN recuperação local: não foi possível inspecionar registros/locks; verifique permissões e integridade local.\n');
    return;
  }
  io.stdout('\nRecuperação local (somente leitura):\n');
  if (!report.state_present) { io.stdout('  Sem estado local inicializado.\n'); return; }
  const { pending } = report;
  io.stdout('  Registros não finais: runtime ' + report.pending_counts.runtime
    + ', runner ' + report.pending_counts.runner
    + ', gates ' + report.pending_counts.gates
    + ', revisões ' + report.pending_counts.reviews + '.\n');
  if (pending.length > 0) {
    io.stdout('  Os estados abaixo podem estar ativos ou ter sido interrompidos; confirme antes de agir:\n');
    for (const entry of pending.slice(0, 30)) {
      io.stdout('  ' + entry.kind.padEnd(8) + entry.status.padEnd(16) + entry.id + ' | ' + entry.task_id + '\n');
    }
    if (pending.length > 30) io.stdout('  Exibindo 30 de ' + pending.length + ' registros não finais.\n');
  }
  for (const entry of report.near_capacity) {
    io.stdout('  WARN ' + entry.directory + ' contém ' + entry.records + ' registros; aproxime-se do limite de inspeção (10.000).\n');
  }
  io.stdout('  Locks encontrados: ' + report.locks.length + ' (podem ser ativos ou residuais).\n');
  for (const lock of report.locks.slice(0, 20)) io.stdout('  lock ' + lock.kind + ' ' + (lock.task_id ?? lock.name)
    + (lock.workspace_id ? ' | ' + lock.workspace_id : '')
    + (lock.pid ? ' | pid ' + lock.pid : '') + ' | metadados ' + lock.metadata + '\n');
  if (report.locks.length > 20) io.stdout('  Exibindo 20 de ' + report.locks.length + ' locks encontrados.\n');
  if (pending.length === 0 && report.locks.length === 0) io.stdout('  Nenhum registro não final ou lock encontrado.\n');
  io.stdout('  Doctor não verifica se um PID está vivo nem altera/remove registros ou locks.\n');
}
