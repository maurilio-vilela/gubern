import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { runCli } from '../../src/cli.js';
import {
  SandboxedNdjsonRuntimeAdapter,
  type RuntimeExecutionHost,
  type RuntimeExecutionOptions,
} from '../../src/runtime-adapter.js';
import { runnerCommandFingerprint, type RunnerResult } from '../../src/sandbox-runner.js';

class LocalFakeWorkerHost implements RuntimeExecutionHost {
  async execute(
    options: RuntimeExecutionOptions,
    requestLine: string,
    signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    const started = Date.now();
    const args = options.profile.args.map((argument) => argument.startsWith('/workspace/')
      ? join(options.worktree_path, argument.slice('/workspace/'.length)) : argument);
    return new Promise<RunnerResult>((resolve, reject) => {
      const child = spawn(options.profile.executable, args, {
        cwd: options.worktree_path,
        env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: options.worktree_path, LANG: 'C.UTF-8' },
        shell: false,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const terminate = (): void => {
        if (!child.pid) return;
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ }
      };
      signal.addEventListener('abort', terminate, { once: true });
      child.once('error', reject);
      child.stdout.on('data', (chunk: Buffer) => onStdout(chunk));
      child.stderr.on('data', () => undefined);
      child.once('close', (exitCode) => {
        signal.removeEventListener('abort', terminate);
        resolve({
          status: signal.aborted ? 'cancelled' : exitCode === 0 ? 'completed' : 'failed',
          exit_code: exitCode,
          signal: null,
          duration_ms: Date.now() - started,
          stdout: '',
          stderr: '',
          stdout_bytes: 0,
          stderr_bytes: 0,
          command_sha256: runnerCommandFingerprint(options.profile),
        });
      });
      child.stdin.end(requestLine, 'utf8');
    });
  }
}

const fakeProbe = async () => ({
  available: true,
  tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  detail: 'fake local worker host; Bubblewrap is not exercised by this fixture',
});

const fakeNowMs = Number(process.env.GUBERN_RUNTIME_RESTART_FAKE_NOW_MS);

void runCli(
  process.argv.slice(2),
  {},
  () => new SandboxedNdjsonRuntimeAdapter(
    new LocalFakeWorkerHost(),
    fakeProbe,
    () => new Date(Number.isFinite(fakeNowMs) && fakeNowMs > 0 ? fakeNowMs : Date.now()).toISOString(),
  ),
).then((code) => { process.exitCode = code; });
