import { getTaskPlan, saveNewTaskPlan, type TaskPlan } from './task-scheduler.js';
import { catchUpRun, overlapDecision, shouldPauseAfterFailures, type RoutineRunOutcome } from './routine-guards.js';
import { nextRun, runsBetween } from './routine-schedule.js';
import { routineTaskId, type DurableRoutineRegistry, type RoutineState } from './routine-registry.js';
import { routineRunKey } from './routine-guards.js';

/**
 * GUB-022 Fatia 2 — motor de disparo de rotinas (docs/57 §9).
 *
 * `tick(now)` é idempotente e seguro com processos concorrentes: o Task ID é derivado da run key
 * (mesma rotina e minuto ⇒ mesma tarefa), `saveNewTaskPlan` nunca sobrescreve e os eventos do motor
 * têm chave de idempotência e payload determinístico. Ordem: grava a tarefa, depois o evento; se o
 * processo cair entre os dois, o próximo tick encontra a tarefa e só completa o evento.
 *
 * O motor não executa nada: cria tarefas `queued` que seguem o caminho normal (autorização, quota,
 * aprovação L3/L4, ledger). Desfechos são lidos do estado da tarefa.
 */

/** Atraso tolerado entre o horário agendado e o tick para um disparo normal. */
export const FIRE_GRACE_MS = 5 * 60_000;

export interface TickReport {
  readonly fired: readonly { readonly routine_id: string; readonly task_id: string; readonly scheduled_at: string }[];
  readonly skipped: readonly { readonly routine_id: string; readonly scheduled_at: string }[];
  readonly finished: readonly { readonly routine_id: string; readonly task_id: string; readonly outcome: RoutineRunOutcome }[];
  readonly paused: readonly string[];
}

const TERMINAL: Readonly<Record<string, RoutineRunOutcome>> = { completed: 'succeeded', failed: 'failed', cancelled: 'cancelled' };

async function readTask(stateDirectory: string, taskId: string): Promise<TaskPlan | null> {
  try {
    return await getTaskPlan(stateDirectory, taskId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || /não encontrad/i.test((error as Error).message)) return null;
    throw error;
  }
}

/** Próximo horário devido: o mais recente dentro da tolerância ou, se não houver, a recuperação limitada. */
export function dueSlot(routine: RoutineState, nowMs: number): number | null {
  if (routine.status !== 'active' || routine.active_since_ms === null) return null;
  const base = Math.max(routine.active_since_ms, routine.last_handled_ms ?? Number.NEGATIVE_INFINITY);
  const { cron } = routine;
  const zone = routine.definition.time_zone;
  const fresh = runsBetween(cron, zone, Math.max(base, nowMs - FIRE_GRACE_MS), nowMs, 10).at(-1);
  if (fresh !== undefined) return fresh;
  return catchUpRun(cron, zone, base, nowMs, nextRun(cron, zone, nowMs));
}

export class RoutineEngine {
  readonly #registry: DurableRoutineRegistry;

  public constructor(registry: DurableRoutineRegistry) {
    this.#registry = registry;
  }

  public async tick(now: Date): Promise<TickReport> {
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) throw new Error('Instante inválido.');
    const report = { fired: [] as TickReport['fired'][number][], skipped: [] as TickReport['skipped'][number][], finished: [] as TickReport['finished'][number][], paused: [] as string[] };
    await this.#registry.sync();
    for (const routine of this.#registry.routines()) {
      if (routine.status !== 'active') continue;
      await this.reconcile(routine, nowMs, report);
      if (routine.status !== 'active') continue;
      const slot = dueSlot(routine, nowMs);
      if (slot === null) continue;
      const open = routine.runs.find((run) => run.outcome === null);
      if (open) {
        await this.#registry.recordSkipped(routine.definition.routine_id, slot, 'overlap');
        report.skipped.push({ routine_id: routine.definition.routine_id, scheduled_at: new Date(slot).toISOString() });
        continue;
      }
      const taskId = await this.createTask(routine, slot, nowMs);
      await this.#registry.recordFired(routine.definition.routine_id, slot);
      report.fired.push({ routine_id: routine.definition.routine_id, task_id: taskId, scheduled_at: new Date(slot).toISOString() });
    }
    return Object.freeze(report);
  }

  /** Lê desfechos das tarefas em aberto, marca timeout e pausa a rotina depois de falhas seguidas. */
  private async reconcile(routine: RoutineState, nowMs: number, report: { finished: TickReport['finished'][number][]; paused: string[] }): Promise<void> {
    const routineId = routine.definition.routine_id;
    for (const run of routine.runs.filter((r) => r.outcome === null)) {
      const task = await readTask(this.#registry.stateDirectory, run.task_id);
      let outcome: RoutineRunOutcome | null = task === null ? 'failed' : TERMINAL[task.status] ?? null;
      if (outcome === null && overlapDecision(run.scheduled_at_ms, nowMs) === 'timed_out_previous') outcome = 'timed_out';
      if (outcome === null) continue;
      await this.#registry.recordFinished(routineId, run.run_key, outcome);
      report.finished.push({ routine_id: routineId, task_id: run.task_id, outcome: run.outcome ?? outcome });
    }
    const summaries = routine.runs.filter((r) => r.outcome !== null)
      .map((r) => ({ scheduled_at_ms: r.scheduled_at_ms, outcome: r.outcome! }));
    if (routine.status === 'active' && shouldPauseAfterFailures(summaries, routine.resumed_at_ms)) {
      const last = routine.runs.filter((r) => r.outcome !== null).at(-1)!;
      await this.#registry.recordFailurePause(routineId, last.run_key);
      report.paused.push(routineId);
    }
  }

  private async createTask(routine: RoutineState, slot: number, nowMs: number): Promise<string> {
    const { definition } = routine;
    const taskId = routineTaskId(routineRunKey(definition.routine_id, slot));
    const requestedBy = 'routine:' + definition.routine_id;
    const t = definition.template;
    const plan: TaskPlan = {
      task_id: taskId,
      workspace_id: definition.workspace_id,
      status: 'queued',
      dependencies: [],
      objective: t.objective,
      context_refs: [...t.context_refs],
      constraints: [...t.constraints],
      acceptance_criteria: [...t.acceptance_criteria],
      risk_level: t.risk_level,
      budget: { ...t.budget },
      created_at: new Date(nowMs).toISOString(),
      requested_by: requestedBy,
      ...(t.runtime_profile === undefined ? {} : { runtime_profile: t.runtime_profile }),
    };
    try {
      await saveNewTaskPlan(this.#registry.stateDirectory, plan);
    } catch (error) {
      const existing = await readTask(this.#registry.stateDirectory, taskId);
      // Tarefa já criada por um tick anterior ou concorrente desta mesma rotina: segue para o evento.
      if (existing === null || existing.requested_by !== requestedBy || existing.workspace_id !== definition.workspace_id) throw error;
    }
    return taskId;
  }
}
