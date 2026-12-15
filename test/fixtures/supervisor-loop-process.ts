import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SandboxedNdjsonRuntimeAdapter,
  type RuntimeExecutionHost,
  type RuntimeExecutionOptions,
  type RuntimeStartOptions,
} from '../../src/runtime-adapter.js';
import { runSupervisorLoop } from '../../src/runtime-backoff-supervisor.js';
import { loadRunnerProfiles, type RunnerResult } from '../../src/sandbox-runner.js';
import type { RuntimeAgentTask } from '../../src/runtime-session.js';

/**
 * Fixture de subprocesso para os cenários de ciclo de vida do supervisor
 * (docs/41 §4.4): roda `runSupervisorLoop` sobre um estado de teste com host
 * fake contratual e relógio injetado, anuncia o pid em stdout e termina
 * graciosamente ao receber SIGTERM/SIGINT.
 */

class ScriptedV2WorkerHost implements RuntimeExecutionHost {
  async execute(
    options: RuntimeExecutionOptions,
    requestLine: string,
    _signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    const request = JSON.parse(requestLine) as Record<string, unknown>;
    const emit = (frame: unknown): void => { onStdout(Buffer.from(JSON.stringify(frame) + '\n')); };
    const scope = String(request.effect_scope);
    emit({ type: 'reconciliation', effects: [] });
    emit({
      type: 'result',
      result: {
        task_id: String((request.task as Record<string, unknown>).task_id),
        status: 'succeeded',
        summary: 'fixture worker completed',
        checks: [],
        artifacts: [],
        usage: {},
      },
      effect_scope: scope,
      effect_keys: [],
    });
    void options;
    return {
      status: 'completed', exit_code: 0, signal: null, duration_ms: 5,
      stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'f'.repeat(64),
    };
  }
}

const fakeProbe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fixture fake local worker host; Bubblewrap is not exercised by this fixture',
});

const stateDirectory = process.env.GUBERN_SUPERVISOR_FIXTURE_STATE_DIR;
const taskFile = process.env.GUBERN_SUPERVISOR_FIXTURE_TASK_FILE;
const fakeNowMs = Number(process.env.GUBERN_SUPERVISOR_FIXTURE_NOW_MS);

if (!stateDirectory || !taskFile) {
  console.error('Fixture exige GUBERN_SUPERVISOR_FIXTURE_STATE_DIR e GUBERN_SUPERVISOR_FIXTURE_TASK_FILE.');
  process.exit(2);
}

const nowMs = Number.isFinite(fakeNowMs) && fakeNowMs > 0 ? fakeNowMs : Date.now();
const { task, plan_revision: planRevision } = JSON.parse(readFileSync(taskFile!, 'utf8')) as {
  task: Record<string, unknown>;
  plan_revision: string;
};

const adapter = new SandboxedNdjsonRuntimeAdapter(
  new ScriptedV2WorkerHost(),
  fakeProbe,
  () => new Date(nowMs).toISOString(),
);

const profiles = await loadRunnerProfiles(stateDirectory!);

const optionsFor = (profileId: string): RuntimeStartOptions => {
  const profile = profiles.find((item) => item.id === profileId);
  if (!profile) throw new Error('Perfil do registro não encontrado na fixture do supervisor: ' + profileId);
  return {
    state_directory: stateDirectory!,
    worktree_path: join(stateDirectory!, 'worktrees', String(task.workspace_id), String(task.task_id)),
    profile,
    task: task as unknown as RuntimeAgentTask,
    plan_revision: planRevision,
  };
};

await runSupervisorLoop({
  stateDirectory: stateDirectory!,
  delegate: async (previous) => {
    const result = await adapter.autoRetry(previous.session_id, optionsFor(previous.profile_id));
    if (result.outcome === 'attempt' && !result.handle.replayed) {
      for await (const _event of adapter.stream(result.handle)) { /* drena até o término */ }
    }
    return result;
  },
  now: () => nowMs,
  onReady: (pid) => { process.stdout.write('ready ' + pid + '\n'); },
}).then(() => { process.exitCode = 0; }, (error) => {
  console.error('Fixture do supervisor falhou: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
