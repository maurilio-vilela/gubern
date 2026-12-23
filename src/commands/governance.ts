import { realpath } from 'node:fs/promises';
import {
  assertStateInsideProjectReadOnly, ensureStateInsideProject, loadProject, loadWorkspaces, option,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';
import { afterAgentResult, prepareRuntimeStart } from './runtime.js';
import { routineCommand } from './routine.js';
import { assertGovernanceInvocation, assertGovernanceTargetsExist, type GovernanceContext } from '../cli-governance.js';
import { agentCommand } from './agent.js';
import { memoryCommand } from './memory.js';
import { vaultCommand } from './vault.js';
import { ceoCommand } from './ceo.js';
import { delegationCommand } from './delegation.js';
import { SandboxedNdjsonRuntimeAdapter, auditRuntimeSessionReplay, type RuntimeAdapter } from '../runtime-adapter.js';

// `gubern agent` e `gubern routine` (docs/57 §11, docs/58 §9): a lógica vive em
// `cli-governance.ts`; aqui só o projeto, o estado e o registro de workspaces.
export async function governanceCommand(
  command: 'agent' | 'routine' | 'memory' | 'vault' | 'ceo' | 'delegation',
  args: ParsedArgs,
  io: CliIO,
  createAdapter: () => RuntimeAdapter = () => new SandboxedNdjsonRuntimeAdapter(),
): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const workspaces = await loadWorkspaces(project);
  const ctx: GovernanceContext = {
    projectRoot: await realpath(project.projectRoot),
    stateDirectory: project.stateDirectory,
    cwd: io.cwd,
    enabledWorkspaces: new Set(workspaces.filter((item) => item.enabled).map((item) => item.id)),
    stdout: io.stdout,
    vaultKeyPath: io.env.GUBERN_VAULT_KEY_FILE,
    env: io.env,
    dispatchDelegationChild: async (taskId: string, profileId: string) => {
      const prepared = await prepareRuntimeStart(project, taskId, profileId);
      const adapter = createAdapter();
      const handle = await adapter.start({
        state_directory: project.stateDirectory,
        worktree_path: prepared.worktreePath,
        profile: prepared.profile,
        task: prepared.runtimeTask,
        plan_revision: prepared.planRevision,
        ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
      });
      if (!handle.replayed) {
        for await (const event of adapter.stream(handle)) {
          if (event.type === 'result') {
            await afterAgentResult({ stateDirectory: project.stateDirectory, prepared }, event.result);
          }
        }
      }
      const record = await adapter.status(handle);
      await auditRuntimeSessionReplay(project.stateDirectory, record);
      return { status: record.status, session_id: handle.session_id };
    },
    ...(io.signal ? { signal: io.signal } : {}),
    ...(io.onListening ? { onListening: io.onListening } : {}),
  };
  // C4-1 (GUB-017): invocação sintaticamente inválida falha antes de criar `.gubern/`;
  // `vault` fica fora desta validação prévia (gate GUB-012, vira frente própria).
  if (command !== 'vault') assertGovernanceInvocation(command, args, ctx.enabledWorkspaces);
  // C4-4/C5-2 (GUB-017): arquivo/entidade e recusas puras ou somente leitura de segunda ordem
  // falham antes de criar `.gubern/`; `vault` fora (gate GUB-012).
  if (command !== 'vault') await assertGovernanceTargetsExist(command, args, ctx);
  const readOnly = ['list', 'show', 'init-key', 'thread'].includes(args.positionals[0] ?? '');
  if (readOnly) await assertStateInsideProjectReadOnly(project);
  else await ensureStateInsideProject(project);
  // `routine serve` roda em primeiro plano: SIGTERM/SIGINT encerram com o servidor fechado.
  const stop = new AbortController();
  const onSignal = (): void => { stop.abort(); };
  if (command === 'routine' && args.positionals[0] === 'serve' && !io.signal) {
    process.once('SIGTERM', onSignal);
    process.once('SIGINT', onSignal);
    Object.assign(ctx, { signal: stop.signal });
  }
  try {
  if (command === 'agent') await agentCommand(args, ctx);
  else if (command === 'vault') await vaultCommand(args, ctx);
  else if (command === 'ceo') await ceoCommand(args, ctx);
  else if (command === 'delegation') await delegationCommand(args, ctx);
  else if (command === 'memory') await memoryCommand(args, ctx);
  else await routineCommand(args, ctx);
  } finally {
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);
  }
}
