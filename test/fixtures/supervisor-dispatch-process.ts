import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCli } from '../../src/cli.js';
import { DurableOwnerQuotaGate } from '../../src/durable-owner-quota.js';
import { SandboxedNdjsonRuntimeAdapter } from '../../src/runtime-adapter.js';
import type { OwnerRuntimeProfile } from '../../src/owner-runtime-profile.js';
import type { RunnerResult } from '../../src/sandbox-runner.js';

// Supervisor da Etapa 2 em processo próprio, com adapter e sessões reais e host FAKE: registra a
// execução em effects.log e, com HANG=1, fica preso como um worker em curso até o SIGKILL do teste.
const root = process.cwd();
const state = join(root, '.gubern');
const profile = JSON.parse(process.env.GUBERN_FIXTURE_OWNER_PROFILE!) as OwnerRuntimeProfile;
const clockOffsetMs = Number(process.env.GUBERN_FIXTURE_CLOCK_OFFSET_MS ?? '0');
const gate = await DurableOwnerQuotaGate.open(state, {
  registrations: [{ profile, windows: [{ window_id: 'five-hours', window_ms: 18_000_000, max_executions: 5 }] }],
  now: () => new Date(Date.now() + clockOffsetMs),
});
let executions = 0;
process.exitCode = await runCli(['runtime', 'supervisor', 'run', '--interval-ms', '20'], {
  cwd: root, env: process.env, stdout: (v) => { process.stdout.write(v); }, stderr: (v) => { process.stderr.write(v); },
  ownerQuota: { gate, profileId: profile.id, staleExecutionMs: 75 * 60 * 1000 },
}, () => new SandboxedNdjsonRuntimeAdapter({
  execute: async (options): Promise<RunnerResult> => {
    const executionId = `exec-${process.pid}-${executions += 1}`;
    const decision = await gate.recordStart(profile.id, options.task.task_id.replace(/_/g, '-'), executionId, true);
    if (!decision.allowed) throw new Error('quota: ' + decision.reason);
    await appendFile(join(root, 'effects.log'), options.task.task_id + '\n');
    if (process.env.GUBERN_FIXTURE_HANG === '1') await new Promise(() => { setInterval(() => undefined, 1000); });
    await gate.recordFinish(profile.id, executionId);
    return {
      status: 'completed', exit_code: 0, signal: null, duration_ms: 1, stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0,
      command_sha256: '0'.repeat(64),
    };
  },
}));
