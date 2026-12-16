import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import type { OwnerRuntimeProfile } from './owner-runtime-profile.js';
import { assertNoCredentialMounts, findHomeCredentials } from './credential-paths.js';
import { ownerRuntimeExecutionPlan, type OwnerRuntimeWorker } from './owner-runtime-home.js';
import type { QuotaDecision } from './owner-runtime-quota.js';
import type { RuntimeExecutionHost, RuntimeExecutionOptions } from './runtime-adapter.js';
import { runSandboxedCommand, type RunnerResult } from './sandbox-runner.js';

/**
 * GUB-008 Fatia 7 — host de execução do perfil de dono para o `SandboxedNdjsonRuntimeAdapter`
 * (docs/51 §15). O adapter continua dono do protocolo, da sessão durável e da auditoria; este host só
 * troca *como* o processo roda: exige firewall por UID detectado, monta o plano de dono com o worker,
 * confere que o perfil aprovado do runner é exatamente esse argv e passa pelo controle de quota.
 */

/**
 * O firewall do usuário dedicado descarta (DROP) loopback fora das exceções: a conexão a uma porta
 * local expira em vez de ser recusada. Conexão aceita ou recusada = firewall ausente.
 */
export function detectUidFirewall(port = 22, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolveCheck) => {
    const socket = connect({ host: '127.0.0.1', port });
    const done = (dropped: boolean): void => { socket.destroy(); resolveCheck(dropped); };
    socket.setTimeout(timeoutMs, () => done(true));
    socket.once('connect', () => done(false));
    socket.once('error', () => done(false));
  });
}

/** O que o host usa da quota: o `OwnerQuotaGate` em memória ou o `DurableOwnerQuotaGate`. */
export interface OwnerQuotaController {
  recordStart(profileId: string, taskId: string, executionId: string, automatic: boolean): QuotaDecision | Promise<QuotaDecision>;
  recordFinish(profileId: string, executionId: string): void | Promise<void>;
}

export interface OwnerRuntimeHostOptions {
  readonly profile: OwnerRuntimeProfile;
  readonly worker: OwnerRuntimeWorker;
  readonly quota: OwnerQuotaController;
  /** Turno sem humano no meio (conta para `max_auto_turns`). */
  readonly automatic?: boolean;
  /** Injetáveis só para testes. */
  readonly detect_firewall?: () => Promise<boolean>;
  readonly run?: typeof runSandboxedCommand;
  readonly audit_home?: (home: string) => Promise<readonly string[]>;
}

/** IDs de tarefa do GUBERN (`task_<uuid>`) no formato aceito pelo controle de quota. */
function quotaTaskKey(taskId: string): string {
  return taskId.toLowerCase().replace(/_/g, '-').slice(0, 64);
}

export class OwnerRuntimeExecutionHost implements RuntimeExecutionHost {
  readonly #options: OwnerRuntimeHostOptions;

  public constructor(options: OwnerRuntimeHostOptions) {
    this.#options = options;
  }

  async execute(
    options: RuntimeExecutionOptions,
    requestLine: string,
    signal: AbortSignal,
    onStdout: (chunk: Buffer) => void,
  ): Promise<RunnerResult> {
    const { profile, worker, quota } = this.#options;
    const firewall = await (this.#options.detect_firewall ?? detectUidFirewall)();
    if (!firewall) throw new Error('Firewall por UID não detectado: execução de dono recusada.');
    const plan = ownerRuntimeExecutionPlan({
      profile,
      workspace_id: options.task.workspace_id,
      worktree_path: options.worktree_path,
      firewall_verified: true,
      worker,
    });
    const expected = [options.profile.executable, ...options.profile.args];
    if (expected.length !== plan.argv.length || expected.some((arg, index) => arg !== plan.argv[index])) {
      throw new Error('Perfil do runner não corresponde ao plano do perfil de dono.');
    }
    // O HOME dedicado é montado inteiro: ele só pode conter o login do próprio runtime.
    assertNoCredentialMounts(plan.bwrap_args, [plan.home], plan.home);
    const credentials = await (this.#options.audit_home ?? findHomeCredentials)(plan.home);
    if (credentials.length > 0) {
      throw new Error(`HOME do perfil de dono contém credenciais alheias ao runtime (${credentials.join(', ')}): execução recusada.`);
    }
    const executionId = `exec-${randomUUID()}`;
    const decision = await quota.recordStart(profile.id, quotaTaskKey(options.task.task_id), executionId, this.#options.automatic ?? false);
    if (!decision.allowed) {
      throw new Error(`Quota do perfil de dono: ${decision.reason}${decision.retry_after ? ` até ${decision.retry_after}` : ''}.`);
    }
    try {
      return await (this.#options.run ?? runSandboxedCommand)(options.worktree_path, options.profile, options.sandbox_tools, {
        stdin_data: requestLine,
        on_stdout: onStdout,
        abort_signal: signal,
        owner_plan: plan,
      });
    } finally {
      await quota.recordFinish(profile.id, executionId);
    }
  }
}
