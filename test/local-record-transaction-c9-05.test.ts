import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  abortTaskTransitionIntent,
  buildTaskTransitionIntent,
  commitTaskTransitionIntent,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  quarantineTaskTransitionIntent,
  removeTaskTransitionIntentIfUnchanged,
  type TaskTransitionIntentInput,
} from '../src/local-record-transaction.js';

// C9-05 (ADR-0049 §3/§4/§5): revisão adversarial do journal de intenção.
// (1) Reescritas terminais concorrentes pela API pública (commit × abort ×
// quarantine, sem os locks tarefa→ledger do chamador) jamais podem ter
// sucesso simultâneo com estados contraditórios: exatamente uma vence, o
// disco é o estado da vencedora e a perdedora recebe o erro estável de
// "não preparada" — estado terminal nunca é revertido por esta via.
// (2) A leitura estrita (`load`) valida o diretório `transactions` como a
// listagem e a publicação: dir symlink ou com modo amplo é recusado, e a
// remoção condicional nunca apaga arquivo fora do estado por dir symlink.

const TASK_ID = 'task_33333333-3333-4333-8333-333333333333';
const AT = '2026-12-23T10:00:00.000Z';

const input = (overrides: Partial<TaskTransitionIntentInput> = {}): TaskTransitionIntentInput => ({
  task_id: TASK_ID,
  workspace_id: 'firmvs',
  from: 'draft',
  to: 'ready',
  at: AT,
  idempotency_key: 'task-transition:' + TASK_ID + ':ready:' + AT,
  before_hash: 'a'.repeat(64),
  after_hash: 'b'.repeat(64),
  created_at: AT,
  ...overrides,
});

const stateDir = async (): Promise<string> => mkdtemp(join(tmpdir(), 'tx-c905-'));

async function published(key: string) {
  const state = await stateDir();
  const intent = buildTaskTransitionIntent(input({ idempotency_key: key }));
  await publishTaskTransitionIntent(state, intent);
  return { state, intent };
}

test('C9-05: commit e abort concorrentes — exatamente um vence, disco é o da vencedora', async () => {
  const { state, intent } = await published('race-commit-abort');
  const [commit, abort] = await Promise.allSettled([
    commitTaskTransitionIntent(state, intent.tx_id),
    abortTaskTransitionIntent(state, intent.tx_id),
  ]);
  const fulfilled = [commit, abort].filter((r) => r.status === 'fulfilled');
  assert.equal(fulfilled.length, 1, 'apenas uma reescrita terminal pode ter sucesso');
  const loser = commit.status === 'rejected' ? commit : abort;
  assert.equal(loser.status, 'rejected');
  assert.match((loser as PromiseRejectedResult).reason.message, /não está preparada/u);
  const disk = JSON.parse(
    await readFile(join(state, 'transactions', intent.tx_id + '.json'), 'utf8'),
  ) as { state: string };
  assert.equal(disk.state, commit.status === 'fulfilled' ? 'committed' : 'aborted');
});

test('C9-05: commit e quarantine concorrentes — exatamente um vence', async () => {
  const { state, intent } = await published('race-commit-quarantine');
  const [commit, quarantine] = await Promise.allSettled([
    commitTaskTransitionIntent(state, intent.tx_id),
    quarantineTaskTransitionIntent(state, intent.tx_id),
  ]);
  assert.equal(
    [commit, quarantine].filter((r) => r.status === 'fulfilled').length,
    1,
  );
  const disk = JSON.parse(
    await readFile(join(state, 'transactions', intent.tx_id + '.json'), 'utf8'),
  ) as { state: string };
  assert.equal(disk.state, commit.status === 'fulfilled' ? 'committed' : 'quarantined');
});

test('C9-05: commits concorrentes idempotentes — ambos têm sucesso, disco committed', async () => {
  const { state, intent } = await published('race-commit-commit');
  const [a, b] = await Promise.allSettled([
    commitTaskTransitionIntent(state, intent.tx_id),
    commitTaskTransitionIntent(state, intent.tx_id),
  ]);
  assert.equal(a.status, 'fulfilled');
  assert.equal(b.status, 'fulfilled');
  assert.equal((await loadTaskTransitionIntent(state, intent.tx_id)).state, 'committed');
});

test('C9-05: load recusa diretório transactions symlink ou com modo amplo', async () => {
  const { state, intent } = await published('dir-symlink');
  const alias = await stateDir();
  await symlink(join(state, 'transactions'), join(alias, 'transactions'), 'dir');
  await assert.rejects(loadTaskTransitionIntent(alias, intent.tx_id), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /Diretório de intenções de transação inválido/u);
    return true;
  });

  await chmod(join(state, 'transactions'), 0o755);
  await assert.rejects(loadTaskTransitionIntent(state, intent.tx_id), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /Diretório de intenções de transação inválido/u);
    return true;
  });
});

test('C9-05: removeIfUnchanged via diretório symlink recusa e preserva o arquivo externo', async () => {
  const { state, intent } = await published('rm-symlink');
  const alias = await stateDir();
  await symlink(join(state, 'transactions'), join(alias, 'transactions'), 'dir');
  await assert.rejects(removeTaskTransitionIntentIfUnchanged(alias, intent), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /Diretório de intenções de transação inválido/u);
    return true;
  });
  const preserved = JSON.parse(
    await readFile(join(state, 'transactions', intent.tx_id + '.json'), 'utf8'),
  ) as { tx_id: string };
  assert.equal(preserved.tx_id, intent.tx_id);
});
