import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEventLedger } from '../src/event-ledger.js';
import {
  buildTaskTransitionIntent,
  hashTaskPlanContent,
  inspectTaskTransitionIntents,
  listTaskTransitionIntents,
  loadTaskTransitionIntent,
  publishTaskTransitionIntent,
  quarantineCorruptTaskTransitionIntent,
  quarantineCorruptTaskTransitionIntents,
  type TaskTransitionIntent,
} from '../src/local-record-transaction.js';
import {
  recoverPendingTaskTransitionIntents,
  recoverTaskTransitionIntent,
  transitionTaskTransactional,
} from '../src/task-transition-transaction.js';
import {
  getTaskPlan,
  saveNewTaskPlan,
  type TaskPlan,
} from '../src/task-scheduler.js';

// C8-04 (ADR-0049 §4 última linha / §8.4, Camada 8): journal corrompido ou
// adulterado vai a quarentena fail-closed com erro estável — nunca é
// aplicado, apagado nem reescrito; os bytes originais são preservados sob
// `<nome>.quarantined` para inspeção, e a pendência fica visível na
// inspeção somente leitura. O comando de reparo §8.4 segue fora de escopo.

const ID = 'task_11111111-1111-4111-8111-111111111111';
const OTHER = 'task_22222222-2222-4222-8222-222222222222';
const AT = '2026-12-17T10:00:00.000Z';

const plan = (overrides: Record<string, unknown> = {}): TaskPlan => ({
  task_id: ID,
  workspace_id: 'firmvs',
  objective: 'Objetivo direto',
  status: 'draft',
  dependencies: [],
  context_refs: ['docs/readme.md'],
  constraints: [],
  acceptance_criteria: ['critério verificável'],
  risk_level: 'L1',
  budget: { max_estimated_cost: 1, currency: 'BRL', max_runtime_seconds: 60 },
  created_at: '2026-12-15T00:00:00.000Z',
  ...overrides,
} as TaskPlan);

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'journal-quarantine-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

let seq = 0;
function intentFor(before: TaskPlan, patch: Record<string, unknown> = {}): TaskTransitionIntent {
  seq += 1;
  const after = { ...before, status: 'ready', updated_at: AT } as TaskPlan;
  return buildTaskTransitionIntent({
    task_id: before.task_id,
    workspace_id: before.workspace_id,
    from: before.status,
    to: 'ready',
    at: AT,
    idempotency_key: 'task-transition:' + before.task_id + ':ready:' + AT + ':' + seq,
    before_hash: hashTaskPlanContent(before),
    after_hash: hashTaskPlanContent(after),
    created_at: AT,
    ...patch,
  });
}

async function publishCorrupt(
  state: string,
  intent: TaskTransitionIntent,
  mutate: (raw: string) => string,
): Promise<{ path: string; bytes: Buffer }> {
  const dir = join(state, 'transactions');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, intent.tx_id + '.json');
  const bytes = Buffer.from(mutate(JSON.stringify(intent, null, 2) + '\n'), 'utf8');
  await writeFile(path, bytes, { mode: 0o600 });
  return { path, bytes };
}

function assertStablePt(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, 'esperava Error estável');
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, /ENOENT|EACCES|SyntaxError|\n\s+at |\/tmp\/|node:internal/);
  return true;
}

test('C8-04: inspeção lista corrompido/adulterado sem inventar tarefa, e load/list seguem estritos', async (t) => {
  const state = await stateDir(t);
  const broken = intentFor(plan());
  const { bytes } = await publishCorrupt(state, broken, () => '{{{não é json');
  const tampered = intentFor(plan({ task_id: OTHER, objective: 'outro' }));
  await publishCorrupt(state, tampered, (raw) => raw.replace('"state": "prepared"', '"state": "prepared",\n  "extra": 1'));
  const good = intentFor(plan({ task_id: OTHER, objective: 'outro 2' }));
  await publishTaskTransitionIntent(state, good);
  await writeFile(join(state, 'transactions', 'foo.json'), '{}\n', { mode: 0o600 });

  const inspection = await inspectTaskTransitionIntents(state);
  assert.deepEqual(inspection.intents.map((i) => i.tx_id), [good.tx_id]);
  assert.deepEqual(
    inspection.corrupt_files.map((c) => [c.filename, c.tx_id]).sort(),
    [
      ['foo.json', null],
      [broken.tx_id + '.json', broken.tx_id],
      [tampered.tx_id + '.json', tampered.tx_id],
    ].sort(),
  );
  assert.deepEqual(inspection.quarantined_files, []);
  // Compatibilidade: load e list continuam fail-closed estritos.
  await assert.rejects(
    loadTaskTransitionIntent(state, broken.tx_id),
    (e: unknown) => assertStablePt(e, /inválid|corrompid/i),
  );
  await assert.rejects(listTaskTransitionIntents(state), (e: unknown) => assertStablePt(e, /inválid|corrompid/i));
  assert.ok(bytes.length > 0);
});

test('C8-04: quarentena preserva os bytes originais, é idempotente e nunca sobrescreve evidência', async (t) => {
  const state = await stateDir(t);
  const broken = intentFor(plan());
  const { path, bytes } = await publishCorrupt(state, broken, () => '{{{não é json');
  const filename = broken.tx_id + '.json';

  const marked = await quarantineCorruptTaskTransitionIntent(state, filename);
  assert.equal(marked, filename + '.quarantined');
  await assert.rejects(lstat(path));
  const kept = await readFile(join(state, 'transactions', marked));
  assert.deepEqual(kept, bytes);

  // Idempotente: remarcar o já quarentenado devolve o mesmo nome, bytes intactos.
  assert.equal(await quarantineCorruptTaskTransitionIntent(state, marked), marked);
  assert.deepEqual(await readFile(join(state, 'transactions', marked)), bytes);

  const inspection = await inspectTaskTransitionIntents(state);
  assert.deepEqual(inspection.corrupt_files, []);
  assert.deepEqual(inspection.quarantined_files, [{ filename: marked, tx_id: broken.tx_id }]);

  // Um segundo arquivo com o mesmo nome-base não sobrescreve a quarentena.
  await publishCorrupt(state, broken, () => 'segunda evidência');
  await assert.rejects(
    quarantineCorruptTaskTransitionIntent(state, filename),
    (e: unknown) => assertStablePt(e, /quarentena/i),
  );
  assert.deepEqual(await readFile(join(state, 'transactions', marked)), bytes);
  assert.equal(await readFile(path, 'utf8'), 'segunda evidência');
});

test('C8-04: tx_id divergente do nome do arquivo e modo permissivo são corrompidos', async (t) => {
  const state = await stateDir(t);
  const mismatched = intentFor(plan());
  const dir = join(state, 'transactions');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const other = intentFor(plan({ task_id: OTHER }));
  await writeFile(join(dir, mismatched.tx_id + '.json'), JSON.stringify(other) + '\n', { mode: 0o600 });

  const permissive = intentFor(plan({ task_id: OTHER, objective: 'x' }));
  await publishTaskTransitionIntent(state, permissive);
  await chmod(join(dir, permissive.tx_id + '.json'), 0o644);

  const inspection = await inspectTaskTransitionIntents(state);
  assert.deepEqual(inspection.intents, []);
  assert.deepEqual(
    inspection.corrupt_files.map((c) => c.tx_id).sort(),
    [mismatched.tx_id, permissive.tx_id].sort(),
  );
});

test('C8-04: symlink de journal é corrompido e quarentenado sem tocar o alvo', async (t) => {
  const state = await stateDir(t);
  const intent = intentFor(plan());
  const dir = join(state, 'transactions');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = join(state, 'alvo.txt');
  await writeFile(target, 'conteúdo fora do journal\n', { mode: 0o600 });
  const path = join(dir, intent.tx_id + '.json');
  await symlink(target, path);

  const inspection = await inspectTaskTransitionIntents(state);
  assert.deepEqual(inspection.corrupt_files, [{ filename: intent.tx_id + '.json', tx_id: intent.tx_id }]);

  const marked = await quarantineCorruptTaskTransitionIntent(state, intent.tx_id + '.json');
  assert.ok((await lstat(join(dir, marked))).isSymbolicLink());
  assert.equal(await readFile(target, 'utf8'), 'conteúdo fora do journal\n');
});

test('C8-04: diretório transactions hostil (symlink) falha fechado sem renomear nada', async (t) => {
  const state = await stateDir(t);
  const elsewhere = join(state, 'elsewhere');
  await mkdir(elsewhere, { mode: 0o700 });
  await writeFile(join(elsewhere, 'foo.json'), '{}\n', { mode: 0o600 });
  await symlink(elsewhere, join(state, 'transactions'));

  await assert.rejects(inspectTaskTransitionIntents(state), (e: unknown) => assertStablePt(e, /diretório/i));
  await assert.rejects(
    quarantineCorruptTaskTransitionIntent(state, 'foo.json'),
    (e: unknown) => assertStablePt(e, /diretório|permiss|inválid/i),
  );
  assert.deepEqual(await readdir(elsewhere), ['foo.json']);
});

test('C8-04: recoverPending quarentena o corrompido e reconcilia os demais no mesmo lote', async (t) => {
  const state = await stateDir(t);
  const before = plan();
  await saveNewTaskPlan(state, before);
  const abortable = intentFor(before);
  await publishTaskTransitionIntent(state, abortable);
  const broken = intentFor(plan({ task_id: OTHER }));
  const { bytes } = await publishCorrupt(state, broken, () => 'não-json');

  const outcomes = await recoverPendingTaskTransitionIntents(state);
  const corruptOutcome = outcomes.find((o) => o.tx_id === broken.tx_id);
  assert.ok(corruptOutcome);
  assert.equal(corruptOutcome.action, 'quarantined');
  assert.equal(corruptOutcome.task_id, null);
  assert.equal(corruptOutcome.filename, broken.tx_id + '.json.quarantined');
  assert.deepEqual(
    await readFile(join(state, 'transactions', broken.tx_id + '.json.quarantined')),
    bytes,
  );
  const abortOutcome = outcomes.find((o) => o.tx_id === abortable.tx_id);
  assert.equal(abortOutcome?.action, 'aborted');
  assert.equal(abortOutcome?.task_id, ID);
});

test('C8-04: recover de tx corrompido devolve quarantined com task_id null', async (t) => {
  const state = await stateDir(t);
  const broken = intentFor(plan());
  await publishCorrupt(state, broken, (raw) => raw.replace('"from": "draft"', '"from": "inexistente"'));

  const outcome = await recoverTaskTransitionIntent(state, broken.tx_id);
  assert.equal(outcome.action, 'quarantined');
  assert.equal(outcome.task_id, null);
  assert.equal(outcome.tx_id, broken.tx_id);
  assert.deepEqual((await readdir(join(state, 'transactions'))).sort(), [broken.tx_id + '.json.quarantined']);
});

test('C8-04: transição sobre qualquer tarefa é recusada com corrompido em quarentena, sem tocar plano/ledger', async (t) => {
  const state = await stateDir(t);
  const mine = plan();
  const other = plan({ task_id: OTHER, objective: 'outra tarefa' });
  await saveNewTaskPlan(state, mine);
  await saveNewTaskPlan(state, other);
  const broken = intentFor(plan({ task_id: OTHER, objective: 'outra tarefa' }));
  const { bytes } = await publishCorrupt(state, broken, () => '{{{');

  // Antes da marcação: recusa estável nomeando o arquivo, plano intacto.
  await assert.rejects(
    transitionTaskTransactional(state, ID, 'ready', { now: new Date(AT) }),
    (e: unknown) => assertStablePt(e, /corrompid/i),
  );
  assert.equal((await getTaskPlan(state, ID)).status, 'draft');
  assert.deepEqual(await readEventLedger(state), []);

  // A recuperação marca a quarentena; a recusa permanece (fail-closed).
  await quarantineCorruptTaskTransitionIntents(state);
  assert.deepEqual(
    await readFile(join(state, 'transactions', broken.tx_id + '.json.quarantined')),
    bytes,
  );
  await assert.rejects(
    transitionTaskTransactional(state, ID, 'ready', { now: new Date(AT) }),
    (e: unknown) => assertStablePt(e, /corrompid/i),
  );
  assert.equal((await getTaskPlan(state, ID)).status, 'draft');
  assert.deepEqual(await readEventLedger(state), []);
});

test('C8-04: sem diretório de journals a inspeção é vazia e nada é criado', async (t) => {
  const state = await stateDir(t);
  assert.deepEqual(await inspectTaskTransitionIntents(state), {
    intents: [],
    corrupt_files: [],
    quarantined_files: [],
  });
  assert.deepEqual(await quarantineCorruptTaskTransitionIntents(state), []);
  await assert.rejects(lstat(join(state, 'transactions')));
});

test('C8-04: quarentenas concorrentes do mesmo arquivo não perdem evidência', async (t) => {
  const state = await stateDir(t);
  const broken = intentFor(plan());
  const { bytes } = await publishCorrupt(state, broken, () => 'evidência única');
  const filename = broken.tx_id + '.json';

  const results = await Promise.allSettled([
    quarantineCorruptTaskTransitionIntent(state, filename),
    quarantineCorruptTaskTransitionIntent(state, filename),
    quarantineCorruptTaskTransitionIntent(state, filename),
  ]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  assert.deepEqual(await readFile(join(state, 'transactions', filename + '.quarantined')), bytes);
  const names = await readdir(join(state, 'transactions'));
  assert.deepEqual(names.sort(), [filename + '.quarantined']);
});
