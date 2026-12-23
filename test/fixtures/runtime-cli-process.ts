import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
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
    // AUTO-07: gate opt-in do harness. Com GUBERN_RUNTIME_RESTART_SPAWN_GATE=1,
    // execute() bloqueia antes do spawn até o teste criar <worktree>/spawn-gate
    // (ou o sinal abortar), tornando determinístico o estado "sessão e evento
    // started persistidos, nenhum efeito ainda" que o R5/R3 mata no meio.
    // Sem a variável, nenhum byte muda para os demais testes deste fixture.
    if (process.env.GUBERN_RUNTIME_RESTART_SPAWN_GATE === '1') {
      // C9-21: marcador observável de entrada no gate — o teste espera este
      // sinal em vez de segurar uma janela fixa torcendo para o controlador
      // já ter chegado ao bloqueio.
      writeFileSync(join(options.worktree_path, 'spawn-gated'), '1');
      const gatePath = join(options.worktree_path, 'spawn-gate');
      while (!existsSync(gatePath)) {
        if (signal.aborted) {
          return {
            status: 'cancelled',
            exit_code: null,
            signal: null,
            duration_ms: Date.now() - started,
            stdout: '',
            stderr: '',
            stdout_bytes: 0,
            stderr_bytes: 0,
            command_sha256: runnerCommandFingerprint(options.profile),
          };
        }
        await new Promise((resolve) => { setTimeout(resolve, 5); });
      }
    }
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
