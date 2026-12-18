import {
  appendLedgerEventLocked,
  readEventLedger,
  withLedgerLock,
  type LedgerEvent,
} from './event-ledger.js';
import {
  abortTaskTransitionIntent,
  buildTaskTransitionIntent,
  commitTaskTransitionIntent,
  hashTaskPlanContent,
  inspectTaskTransitionIntents,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  quarantineCorruptTaskTransitionIntent,
  quarantineTaskTransitionIntent,
  removeTaskTransitionIntentIfUnchanged,
  type TaskTransitionIntent,
  type TaskTransitionIntentInspection,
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
// a reconciliação determinística (§4, C8-03, abaixo) — nada é inventado nem
// apagado. A abertura desta escritora reconcilia as pendências da tarefa
// antes da própria validação e o replay da ADR-0025 retoma essa mesma
// reconciliação, em vez de só devolver o estado alvo com o journal aberto.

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

// C8-03 (ADR-0049 §4): recuperação determinística por janela de crash. Só
// hashes e estados persistidos decidem — nunca o relógio isolado — e a
// imagem "depois" é re-derivada deterministicamente do plano em
// `before_hash` (a transição só muda status/updated_at/last_transition),
// conferida contra `after_hash` antes de qualquer escrita. Qualquer
// combinação fora da tabela (§4, última linha) vai a quarentena: marca o
// journal, não aplica nem desfaz efeito nenhum e trava a tarefa para
// escritas seguintes por este caminho até reparo explícito futuro (§8.4).
// Journal que nem parseia (corrompido/adulterado no disco) vai à quarentena
// da C8-04: arquivo renomeado para `<nome>.json.quarantined` com os bytes
// originais preservados, pendência nomeada na inspeção e erro estável —
// nunca aplicado, apagado nem reescrito; `task_id` de campo adulterado não
// é confiável, então a pendência não é atribuída a tarefa nenhuma.

export type TaskTransitionRecoveryAction =
  | 'committed' | 'aborted' | 'quarantined'
  | 'already_committed' | 'already_aborted' | 'already_quarantined';

export interface TaskTransitionRecoveryOutcome {
  /** `null` somente para arquivo `.json` fora do padrão `<tx_id>.json`. */
  readonly tx_id: string | null;
  /** `null` para journal corrompido/adulterado (C8-04): nenhum campo dele é confiável. */
  readonly task_id: string | null;
  readonly action: TaskTransitionRecoveryAction;
  /** Nome do arquivo já quarentenado; presente só na quarentena de corrompido. */
  readonly filename?: string;
}

function transitionEventCoherent(
  event: LedgerEvent,
  intent: TaskTransitionIntent,
  dependencyCount: number,
): boolean {
  const payload = event.payload;
  return event.event_type === 'task.lifecycle.transitioned'
    && event.workspace_id === intent.workspace_id
    && event.correlation_id === intent.task_id
    && event.occurred_at === intent.at
    && Object.keys(payload).length === 3
    && payload.previous_status === intent.from
    && payload.next_status === intent.to
    && payload.dependency_count === dependencyCount;
}

function rederiveAfterPlan(plan: TaskPlan, intent: TaskTransitionIntent): TaskPlan | null {
  if (plan.status !== intent.from) return null;
  try {
    return validateTaskEnvelope({
      ...plan,
      status: intent.to,
      updated_at: intent.at,
      last_transition: { from: intent.from, to: intent.to, at: intent.at },
    }, intent.task_id);
  } catch {
    return null;
  }
}

function appendTransitionEventLocked(
  stateDirectory: string,
  intent: TaskTransitionIntent,
  dependencyCount: number,
): Promise<{ readonly duplicate: boolean }> {
  return appendLedgerEventLocked(stateDirectory, {
    event_type: 'task.lifecycle.transitioned',
    workspace_id: intent.workspace_id,
    occurred_at: intent.at,
    correlation_id: intent.task_id,
    idempotency_key: intent.idempotency_key,
    payload: {
      previous_status: intent.from,
      next_status: intent.to,
      dependency_count: dependencyCount,
    },
  });
}

/**
 * Reconcilia uma intenção presumindo os locks tarefa→ledger já detidos pelo
 * chamador (ordem global do §3): relê o journal, classifica plano e evento
 * por hash/idempotency key e aplica exatamente a linha correspondente da
 * tabela do §4. Ledger ilegível propaga o erro estável dele sem marcar
 * nada — estado desconhecido por falha de leitura não vira quarentena
 * inventada; journal ilegível nem chega aqui (a recuperação o quarentena
 * na camada de registro, C8-04, sem atribuir-lhe tarefa).
 */
async function reconcileIntentLocked(
  stateDirectory: string,
  txId: string,
): Promise<TaskTransitionRecoveryOutcome> {
  const intent = await loadTaskTransitionIntent(stateDirectory, txId);
  if (intent.state !== 'prepared') {
    return {
      tx_id: intent.tx_id,
      task_id: intent.task_id,
      action: ('already_' + intent.state) as TaskTransitionRecoveryAction,
    };
  }
  const quarantined = async (): Promise<TaskTransitionRecoveryOutcome> => {
    await quarantineTaskTransitionIntent(stateDirectory, txId);
    return { tx_id: intent.tx_id, task_id: intent.task_id, action: 'quarantined' };
  };

  let current: TaskPlan;
  try {
    current = await getTaskPlan(stateDirectory, intent.task_id);
  } catch {
    return quarantined();
  }
  if (current.workspace_id !== intent.workspace_id) return quarantined();
  let currentHash: string;
  try {
    currentHash = hashTaskPlanContent(current);
  } catch {
    return quarantined();
  }
  const events = (await readEventLedger(stateDirectory))
    .filter((record) => record.event.idempotency_key === intent.idempotency_key)
    .map((record) => record.event);

  if (currentHash === intent.before_hash) {
    if (current.status !== intent.from) return quarantined();
    if (events.length === 0) {
      await abortTaskTransitionIntent(stateDirectory, txId);
      return { tx_id: intent.tx_id, task_id: intent.task_id, action: 'aborted' };
    }
    if (events.length !== 1) return quarantined();
    const derived = rederiveAfterPlan(current, intent);
    if (derived === null || hashTaskPlanContent(derived) !== intent.after_hash) {
      return quarantined();
    }
    if (!transitionEventCoherent(events[0]!, intent, derived.dependencies.length)) {
      return quarantined();
    }
    await saveExistingTaskPlan(stateDirectory, derived);
    const written = await getTaskPlan(stateDirectory, intent.task_id);
    if (hashTaskPlanContent(written) !== intent.after_hash) return quarantined();
    await commitTaskTransitionIntent(stateDirectory, txId);
    return { tx_id: intent.tx_id, task_id: intent.task_id, action: 'committed' };
  }

  if (currentHash === intent.after_hash) {
    const meta = current.last_transition;
    if (current.status !== intent.to || current.updated_at !== intent.at
      || meta === undefined || meta.from !== intent.from || meta.to !== intent.to
      || meta.at !== intent.at) {
      return quarantined();
    }
    if (events.length === 0) {
      await appendTransitionEventLocked(stateDirectory, intent, current.dependencies.length);
      await commitTaskTransitionIntent(stateDirectory, txId);
      return { tx_id: intent.tx_id, task_id: intent.task_id, action: 'committed' };
    }
    if (events.length === 1
      && transitionEventCoherent(events[0]!, intent, current.dependencies.length)) {
      await commitTaskTransitionIntent(stateDirectory, txId);
      return { tx_id: intent.tx_id, task_id: intent.task_id, action: 'committed' };
    }
    return quarantined();
  }

  return quarantined();
}

/**
 * Recupera uma intenção (§4) adquirindo os locks em ordem fixa tarefa→
 * ledger — a mesma do protocolo §3, nunca a inversa. Intenção já terminal é
 * devolvida como `already_*` sem nenhum efeito; `prepared` incompatível com
 * o estado persistido é marcada `quarantined` e devolvida como tal (quem
 * chama decide se isso é erro — a abertura da transição recusa).
 */
export async function recoverTaskTransitionIntent(
  stateDirectory: string,
  txId: string,
): Promise<TaskTransitionRecoveryOutcome> {
  if (typeof txId !== 'string' || !/^tx_[0-9a-f]{64}$/.test(txId)) {
    throw new Error('Intenção de transação inválida: campo tx_id.');
  }
  let intent: TaskTransitionIntent;
  try {
    intent = await loadTaskTransitionIntent(stateDirectory, txId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') throw error;
    // C8-04: journal corrompido/adulterado não é roll-forward nem abort —
    // quarentena preservando os bytes, sem atribuir tarefa ou efeito.
    const filename = await quarantineCorruptTaskTransitionIntent(stateDirectory, txId + '.json');
    return { tx_id: txId, task_id: null, action: 'quarantined', filename };
  }
  return withTaskPlanLock(stateDirectory, intent.task_id, () =>
    withLedgerLock(stateDirectory, () => reconcileIntentLocked(stateDirectory, txId)));
}

function corruptJournalError(filename: string): Error {
  return new Error(
    'Transição recusada: intenção de transação corrompida em quarentena: ' + filename + '.',
  );
}

/**
 * Recusa fail-closed enquanto houver journal corrompido (ainda não marcado
 * ou já quarentenado): o `task_id` dele não é confiável, logo a pendência
 * não pode ser atribuída a uma tarefa — bloqueia a escrita transacional
 * até reparo humano (§8.4, fora de escopo), nunca em silêncio.
 */
function assertNoCorruptJournals(inspection: TaskTransitionIntentInspection): void {
  const blocked = inspection.corrupt_files[0] ?? inspection.quarantined_files[0];
  if (blocked) throw corruptJournalError(blocked.filename);
}

/**
 * Reconcilia todas as intenções `prepared` do estado, em ordem de `tx_id`;
 * uma quarentena não interrompe as demais. Sem diretório de journals é
 * lista vazia, sem criar estado. Journals corrompidos/adulterados são
 * quarentenados primeiro (C8-04, bytes preservados, `task_id: null`) e os
 * válidos seguem para a reconciliação do §4 no mesmo lote.
 */
export async function recoverPendingTaskTransitionIntents(
  stateDirectory: string,
): Promise<readonly TaskTransitionRecoveryOutcome[]> {
  const inspection = await inspectTaskTransitionIntents(stateDirectory);
  const outcomes: TaskTransitionRecoveryOutcome[] = [];
  for (const file of inspection.corrupt_files) {
    const filename = await quarantineCorruptTaskTransitionIntent(stateDirectory, file.filename);
    outcomes.push({ tx_id: file.tx_id, task_id: null, action: 'quarantined', filename });
  }
  for (const intent of inspection.intents) {
    if (intent.state !== 'prepared') continue;
    outcomes.push(await recoverTaskTransitionIntent(stateDirectory, intent.tx_id));
  }
  return outcomes;
}

function quarantinedIntentError(txId: string | null): Error {
  return new Error(
    'Transição recusada: intenção de transação em quarentena para esta tarefa: '
    + (txId ?? 'de arquivo corrompido') + '.',
  );
}

/**
 * Transiciona uma tarefa com o journal de intenção do ADR-0049: valida puro,
 * trava tarefa→ledger, revalida, persiste a intenção `prepared`, aplica
 * plano e evento e só então confirma o journal. Qualquer recusa ou falha
 * propaga erro estável PT — sucesso nunca é reportado antes do commit
 * durável (§3 passo 7), e falha após a intenção deixa o journal `prepared`
 * intacto para a recuperação do §4. Na abertura, antes da própria validação,
 * pendências da tarefa são reconciliadas (§4) e uma intenção em quarentena
 * recusa a transição com erro estável, sem tocar plano nem ledger além da
 * marcação já feita pela reconciliação.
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

  // Abertura (§4): reconciliar pendências da tarefa antes da própria
  // validação — sem journals é no-op somente leitura (nenhum diretório é
  // criado); quarentena, nova ou preexistente, recusa fail-closed.
  let opening = first;
  {
    const inspection = await inspectTaskTransitionIntents(stateDirectory);
    assertNoCorruptJournals(inspection);
    const intents = inspection.intents;
    const quarantinedIntent = intents.find(
      (intent) => intent.task_id === taskId && intent.state === 'quarantined',
    );
    if (quarantinedIntent) throw quarantinedIntentError(quarantinedIntent.tx_id);
    const pending = intents.filter(
      (intent) => intent.task_id === taskId && intent.state === 'prepared',
    );
    if (pending.length > 0) {
      for (const intent of pending) {
        const outcome = await recoverTaskTransitionIntent(stateDirectory, intent.tx_id);
        if (outcome.action === 'quarantined') throw quarantinedIntentError(outcome.tx_id);
      }
      opening = await getTaskPlan(stateDirectory, taskId);
    }
  }
  if (opening.status === nextStatus) return replayResult(opening);
  await assertTransitionPure(stateDirectory, opening, nextStatus);

  // Passo 2 — locks em ordem fixa (tarefa → ledger); passo 8 é o inverso,
  // garantido pelo aninhamento dos `with*` mesmo sob erro.
  return withTaskPlanLock(stateDirectory, taskId, () =>
    withLedgerLock(stateDirectory, async () => {
      // Passo 3 — revalidação sob os locks sobre o estado corrente.
      let previous = await getTaskPlan(stateDirectory, taskId);
      if (previous.status === nextStatus) return replayResult(previous);
      // Pendência surgida entre a abertura e a aquisição dos locks (escritor
      // morto entre a intenção e os efeitos): reconciliar com os locks já
      // detidos, nunca sobrepor uma segunda intenção a uma `prepared`.
      {
        const inspection = await inspectTaskTransitionIntents(stateDirectory);
        if (inspection.corrupt_files.length > 0) {
          // Sob os locks, a escritora marca a quarentena antes de recusar
          // (C8-04): bytes preservados, nenhum efeito aplicado.
          for (const file of inspection.corrupt_files) {
            await quarantineCorruptTaskTransitionIntent(stateDirectory, file.filename);
          }
          throw corruptJournalError(inspection.corrupt_files[0]!.filename);
        }
        assertNoCorruptJournals(inspection);
        const intents = inspection.intents;
        const quarantinedIntent = intents.find(
          (intent) => intent.task_id === taskId && intent.state === 'quarantined',
        );
        if (quarantinedIntent) throw quarantinedIntentError(quarantinedIntent.tx_id);
        const pending = intents.filter(
          (intent) => intent.task_id === taskId && intent.state === 'prepared',
        );
        if (pending.length > 0) {
          for (const intent of pending) {
            const outcome = await reconcileIntentLocked(stateDirectory, intent.tx_id);
            if (outcome.action === 'quarantined') {
              throw quarantinedIntentError(outcome.tx_id);
            }
          }
          previous = await getTaskPlan(stateDirectory, taskId);
          if (previous.status === nextStatus) return replayResult(previous);
        }
      }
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

// C8-06 (ADR-0049 §5): retenção e limpeza dos journals. Só intenções
// terminais `committed`/`aborted` são removíveis, e somente quando os dois
// recursos conferem com os hashes registrados (plano em `after_hash` com o
// evento coerente único, ou em `before_hash` sem evento, conforme o estado)
// E a janela explícita desta chamada decorreu desde `created_at`.
// `prepared`/`quarantined` e arquivos corrompidos nunca são removidos por
// esta via — aparecem como retidos, com os bytes intactos. Não há valor
// universal nem limpeza automática (ADR-0024/docs/35: retenção indefinida
// até decisão explícita do operador): `retention_seconds` é obrigatório em
// cada chamada, e nenhum caminho vigente invoca a poda sozinho. A remoção
// é escrita auditável: o evento `task.transaction_journal.removed` entra
// no ledger (idempotente por tx_id) ANTES do unlink do journal — crash
// entre os dois deixa auditoria+pendência, e a repetição deduplica o
// evento e conclui a remoção exatamente uma vez.

export interface TaskTransitionJournalRetentionOptions {
  /** Janela mínima de retenção em segundos, desde `created_at`; explícita por chamada. */
  readonly retention_seconds: number;
  /** Relógio da avaliação; padrão: agora. */
  readonly now?: Date;
}

export type TaskTransitionJournalRetentionReason =
  | 'not_completed'
  | 'window_not_elapsed'
  | 'resources_do_not_match'
  | 'plan_unverifiable'
  | 'corrupt_or_quarantined';

export interface TaskTransitionJournalRetentionOutcome {
  readonly tx_id: string | null;
  /** `null` para arquivo corrompido/quarentenado: nenhum campo dele é confiável. */
  readonly task_id: string | null;
  /** Nome do arquivo; presente só para corrompido/quarentenado (C8-04). */
  readonly filename?: string;
  readonly action: 'removed' | 'retained';
  readonly reason: TaskTransitionJournalRetentionReason | null;
}

const RETENTION_EVENT_TYPE = 'task.transaction_journal.removed';

function retentionKey(txId: string): string {
  return 'task-transaction-journal-retention:' + txId;
}

function readRetentionOptions(options: unknown): { readonly retentionMs: number; readonly now: Date } {
  const invalidOptions = (): never => {
    throw new Error('Opções de retenção de intenções inválidas.');
  };
  if (typeof options !== 'object' || options === null || Array.isArray(options)) invalidOptions();
  const keys = Object.keys(options as Record<string, unknown>);
  if (keys.length === 0 || keys.length > 2
    || keys.some((key) => key !== 'retention_seconds' && key !== 'now')) {
    invalidOptions();
  }
  const record = options as { readonly retention_seconds?: unknown; readonly now?: unknown };
  const seconds = record.retention_seconds;
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 0
    || seconds > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
    invalidOptions();
  }
  let now = new Date();
  if (record.now !== undefined) {
    if (!(record.now instanceof Date) || !Number.isFinite(record.now.getTime())) {
      throw new Error('Opções de retenção de intenções inválidas: now deve ser uma data válida.');
    }
    now = record.now;
  }
  return { retentionMs: (seconds as number) * 1000, now };
}

function retainedOutcome(
  intent: TaskTransitionIntent,
  reason: TaskTransitionJournalRetentionReason,
): TaskTransitionJournalRetentionOutcome {
  return { tx_id: intent.tx_id, task_id: intent.task_id, action: 'retained', reason };
}

/** Confere os dois recursos contra o journal (§5): plano pelo hash registrado
 * e ledger pela chave de idempotência com coerência integral do evento. */
async function retentionResourcesMatch(
  stateDirectory: string,
  intent: TaskTransitionIntent,
): Promise<'match' | 'plan_unverifiable' | 'resources_do_not_match'> {
  let current: TaskPlan;
  try {
    current = await getTaskPlan(stateDirectory, intent.task_id);
  } catch {
    return 'plan_unverifiable';
  }
  if (current.workspace_id !== intent.workspace_id) return 'resources_do_not_match';
  let currentHash: string;
  try {
    currentHash = hashTaskPlanContent(current);
  } catch {
    return 'resources_do_not_match';
  }
  let events: LedgerEvent[];
  try {
    events = (await readEventLedger(stateDirectory))
      .filter((record) => record.event.idempotency_key === intent.idempotency_key)
      .map((record) => record.event);
  } catch {
    return 'resources_do_not_match';
  }
  if (intent.state === 'committed') {
    if (currentHash !== intent.after_hash || events.length !== 1) return 'resources_do_not_match';
    return transitionEventCoherent(events[0]!, intent, current.dependencies.length)
      ? 'match' : 'resources_do_not_match';
  }
  // aborted: nada pousou — plano de volta/preso em before_hash e evento ausente.
  return currentHash === intent.before_hash && events.length === 0
    ? 'match' : 'resources_do_not_match';
}

/**
 * Poda um journal terminal presumindo os locks tarefa→ledger já detidos:
 * relê o journal, reconfere os recursos e só então audita (evento durável)
 * e remove o arquivo se ele continuar idêntico ao conferido. Journal que
 * sumiu sob os locks só é relatado removido quando a auditoria dele já
 * está no ledger (poda concorrente que venceu a corrida); sem auditoria,
 * ausência não vira remoção inventada.
 */
async function pruneIntentLocked(
  stateDirectory: string,
  snapshot: TaskTransitionIntent,
  now: Date,
): Promise<TaskTransitionJournalRetentionOutcome> {
  let intent: TaskTransitionIntent;
  try {
    intent = await loadTaskTransitionIntent(stateDirectory, snapshot.tx_id);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw error;
    const audited = (await readEventLedger(stateDirectory))
      .some((record) => record.event.idempotency_key === retentionKey(snapshot.tx_id));
    return audited
      ? { tx_id: snapshot.tx_id, task_id: snapshot.task_id, action: 'removed', reason: null }
      : retainedOutcome(snapshot, 'resources_do_not_match');
  }
  if (intent.state !== 'committed' && intent.state !== 'aborted') {
    return retainedOutcome(intent, 'not_completed');
  }
  if (JSON.stringify(intent) !== JSON.stringify(snapshot)) {
    return retainedOutcome(intent, 'resources_do_not_match');
  }
  const verdict = await retentionResourcesMatch(stateDirectory, intent);
  if (verdict !== 'match') return retainedOutcome(intent, verdict);
  await appendLedgerEventLocked(stateDirectory, {
    event_type: RETENTION_EVENT_TYPE,
    workspace_id: intent.workspace_id,
    occurred_at: now.toISOString(),
    correlation_id: intent.task_id,
    idempotency_key: retentionKey(intent.tx_id),
    payload: {
      tx_id: intent.tx_id,
      journal_state: intent.state,
      before_hash: intent.before_hash,
      after_hash: intent.after_hash,
    },
  });
  const removed = await removeTaskTransitionIntentIfUnchanged(stateDirectory, intent);
  return removed
    ? { tx_id: intent.tx_id, task_id: intent.task_id, action: 'removed', reason: null }
    : retainedOutcome(intent, 'resources_do_not_match');
}

/**
 * Retenção dos journals concluídos (§5): devolve o desfecho por arquivo —
 * intenções válidas em ordem de `tx_id`, depois corrompidos e quarentenados
 * por nome (C8-04), sempre sem inventar `task_id` para pendência ilegível.
 * Opções inválidas recusam antes de qualquer leitura de poda; sem diretório
 * de journals é lista vazia, sem criar estado. Nenhum journal é apagado sem
 * conferência de hashes, janela decorrida e auditoria prévia no ledger.
 */
export async function pruneCompletedTaskTransitionIntents(
  stateDirectory: string,
  options: TaskTransitionJournalRetentionOptions,
): Promise<readonly TaskTransitionJournalRetentionOutcome[]> {
  const { retentionMs, now } = readRetentionOptions(options);
  const inspection = await inspectTaskTransitionIntents(stateDirectory);
  const outcomes: TaskTransitionJournalRetentionOutcome[] = [];
  for (const intent of inspection.intents) {
    if (intent.state !== 'committed' && intent.state !== 'aborted') {
      outcomes.push(retainedOutcome(intent, 'not_completed'));
      continue;
    }
    const createdMs = Date.parse(intent.created_at);
    if (!Number.isFinite(createdMs) || now.getTime() - createdMs < retentionMs) {
      outcomes.push(retainedOutcome(intent, 'window_not_elapsed'));
      continue;
    }
    outcomes.push(await withTaskPlanLock(stateDirectory, intent.task_id, () =>
      withLedgerLock(stateDirectory, () => pruneIntentLocked(stateDirectory, intent, now))));
  }
  for (const file of inspection.corrupt_files) {
    outcomes.push({
      tx_id: file.tx_id, task_id: null, filename: file.filename,
      action: 'retained', reason: 'corrupt_or_quarantined',
    });
  }
  for (const file of inspection.quarantined_files) {
    outcomes.push({
      tx_id: file.tx_id, task_id: null, filename: file.filename,
      action: 'retained', reason: 'corrupt_or_quarantined',
    });
  }
  return Object.freeze(outcomes);
}
