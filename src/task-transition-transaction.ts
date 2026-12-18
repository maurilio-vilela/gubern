import { appendLedgerEventLocked, withLedgerLock } from './event-ledger.js';
import {
  buildTaskTransitionIntent,
  commitTaskTransitionIntent,
  hashTaskPlanContent,
  publishTaskTransitionIntent,
} from './local-record-transaction.js';
import {
  assertTaskTransitionAllowed,
  getTaskPlan,
  listTaskPlans,
  saveExistingTaskPlan,
  validateTaskEnvelope,
  withTaskPlanLock,
  type TaskPlan,
  type TaskStatus,
} from './task-scheduler.js';

// C8-02 (ADR-0049 §3, Camada 8): protocolo ordenado do par plano+ledger atrás
// de habilitação explícita por chamada — quem quer a transação chama esta
// API; o caminho vigente (`transitionTask` + append no chamador, ADR-0025)
// permanece o padrão desligado e inalterado. A ordem é a do §3:
//   1. validação pura (recusa não deixa intenção nem lock órfão);
//   2. locks em ordem global fixa: tarefa antes do ledger, sempre;
//   3. revalidação sob os locks (o estado do passo 1 pode ter mudado);
//   4. intenção `prepared` durável antes de qualquer efeito;
//   5. efeito 1: rename atômico do plano (mesma escrita vigente);
//   6. efeito 2: evento no ledger com a mesma idempotency key, já com o
//      lock do ledger detido pelo passo 2;
//   7. commit durável do journal — sucesso só é reportado depois dele;
//   8. liberação dos locks em ordem inversa (aninhamento dos `with*`).
// Falha entre os efeitos não é desfeita aqui: o journal fica `prepared` para
// a reconciliação determinística da C8-03 (§4) — nada é inventado nem
// apagado. Replay com a tarefa já no estado alvo segue a semântica vigente
// da ADR-0025 (sem journal, sem escrita): reenviada a intenção por este
// caminho, a convergência passa a ser a reconciliação da C8-03.

export interface TaskTransitionOptions {
  /** Instante da transição (`at`/`updated_at`); padrão: agora. */
  readonly now?: Date;
}

export interface TransactionalTransitionResult {
  readonly previous: TaskPlan;
  readonly current: TaskPlan;
  readonly replay: 'none' | 'idempotent' | 'legacy';
  readonly replay_from: TaskStatus;
  /** `tx_id` do journal criado; `null` no replay puro, que não escreve journal. */
  readonly tx_id: string | null;
  /** Verdadeiro quando o efeito 2 deduplicou um evento já anexado com a mesma chave. */
  readonly ledger_duplicate: boolean;
}

const TARGET_STATUSES = new Set<string>(['ready', 'queued', 'cancelled']);

function readOptions(options: unknown): Date {
  if (options === undefined) return new Date();
  if (typeof options !== 'object' || options === null || Array.isArray(options)
    || Object.keys(options).some((key) => key !== 'now')) {
    throw new Error('Opções da transição transacional inválidas.');
  }
  const now = (options as { readonly now?: unknown }).now;
  if (now === undefined) return new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('Opções da transição transacional inválidas: now deve ser uma data válida.');
  }
  return now;
}

function replayResult(current: TaskPlan): TransactionalTransitionResult {
  const meta = current.last_transition;
  return {
    previous: current,
    current,
    replay: meta ? 'idempotent' : 'legacy',
    replay_from: meta ? meta.from : current.status,
    tx_id: null,
    ledger_duplicate: false,
  };
}

async function assertTransitionPure(
  stateDirectory: string,
  previous: TaskPlan,
  nextStatus: TaskStatus,
): Promise<void> {
  assertTaskTransitionAllowed(
    previous,
    nextStatus,
    nextStatus === 'ready' ? await listTaskPlans(stateDirectory) : undefined,
  );
}

/**
 * Transiciona uma tarefa com o journal de intenção do ADR-0049: valida puro,
 * trava tarefa→ledger, revalida, persiste a intenção `prepared`, aplica
 * plano e evento e só então confirma o journal. Qualquer recusa ou falha
 * propaga erro estável PT — sucesso nunca é reportado antes do commit
 * durável (§3 passo 7), e falha após a intenção deixa o journal `prepared`
 * intacto para a recuperação da C8-03.
 */
export async function transitionTaskTransactional(
  stateDirectory: string,
  taskId: string,
  nextStatus: 'ready' | 'queued' | 'cancelled',
  options?: TaskTransitionOptions,
): Promise<TransactionalTransitionResult> {
  const now = readOptions(options);
  if (typeof nextStatus !== 'string' || !TARGET_STATUSES.has(nextStatus)) {
    throw new Error('Status de destino inválido para transição de tarefa.');
  }
  // Passo 1 — validação pura: só leituras; recusa aqui não toca o disco.
  const first = await getTaskPlan(stateDirectory, taskId);
  if (first.status === nextStatus) return replayResult(first);
  await assertTransitionPure(stateDirectory, first, nextStatus);

  // Passo 2 — locks em ordem fixa (tarefa → ledger); passo 8 é o inverso,
  // garantido pelo aninhamento dos `with*` mesmo sob erro.
  return withTaskPlanLock(stateDirectory, taskId, () =>
    withLedgerLock(stateDirectory, async () => {
      // Passo 3 — revalidação sob os locks sobre o estado corrente.
      const previous = await getTaskPlan(stateDirectory, taskId);
      if (previous.status === nextStatus) return replayResult(previous);
      await assertTransitionPure(stateDirectory, previous, nextStatus);

      const at = now.toISOString();
      const current = validateTaskEnvelope({
        ...previous,
        status: nextStatus,
        updated_at: at,
        last_transition: { from: previous.status, to: nextStatus, at },
      }, taskId);
      const intent = buildTaskTransitionIntent({
        task_id: taskId,
        workspace_id: previous.workspace_id,
        from: previous.status,
        to: nextStatus,
        at,
        // Mesma chave do caminho vigente (ADR-0025): o ledger deduplica o
        // efeito 2 contra reenvios/replays com o mesmo instante.
        idempotency_key: 'task-transition:' + taskId + ':' + nextStatus + ':' + at,
        before_hash: hashTaskPlanContent(previous),
        after_hash: hashTaskPlanContent(current),
        created_at: at,
      });

      // Passo 4 — intenção durável antes de qualquer efeito.
      await publishTaskTransitionIntent(stateDirectory, intent);

      // Passo 5 — efeito 1: plano; conferido contra o hash registrado.
      await saveExistingTaskPlan(stateDirectory, current);
      const written = await getTaskPlan(stateDirectory, taskId);
      if (hashTaskPlanContent(written) !== intent.after_hash) {
        throw new Error('Transição transacional interrompida: plano gravado diverge da intenção.');
      }

      // Passo 6 — efeito 2: evento, com o lock do ledger já detido (passo 2).
      const appended = await appendLedgerEventLocked(stateDirectory, {
        event_type: 'task.lifecycle.transitioned',
        workspace_id: previous.workspace_id,
        occurred_at: at,
        correlation_id: taskId,
        idempotency_key: intent.idempotency_key,
        payload: {
          previous_status: previous.status,
          next_status: nextStatus,
          dependency_count: current.dependencies.length,
        },
      });

      // Passo 7 — commit durável; o retorno abaixo é o primeiro sucesso.
      await commitTaskTransitionIntent(stateDirectory, intent.tx_id);
      return {
        previous,
        current,
        replay: 'none' as const,
        replay_from: previous.status,
        tx_id: intent.tx_id,
        ledger_duplicate: appended.duplicate,
      };
    }));
}
