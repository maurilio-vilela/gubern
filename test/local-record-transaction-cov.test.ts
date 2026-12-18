import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  abortTaskTransitionIntent,
  buildTaskTransitionIntent,
  commitTaskTransitionIntent,
  hashTaskPlanContent,
  listTaskTransitionIntents,
  publishTaskTransitionIntent,
  quarantineCorruptTaskTransitionIntent,
  quarantineTaskTransitionIntent,
  removeTaskTransitionIntentIfUnchanged,
  type TaskTransitionIntent,
  type TaskTransitionIntentInput,
} from '../src/local-record-transaction.js';

// AUTO-10 (GUB-017, inventário nº 2/C8-INV): ramos não cobertos de
// src/local-record-transaction.ts (92,46% de linhas na medição da Frente
// 186-AUTO) pinados diretamente, nos moldes das Frentes 190/191-AUTO. Régua
// verificação-primeiro: comportamento vigente fail-closed é pinado como
// está; fail-open provado seria corrigido no mínimo — nenhum foi provado
// nesta suíte (ver resíduo honesto na Frente 192-AUTO de docs/34).

const TASK_ID = 'task_33333333-3333-4333-8333-333333333333';
const AT = '2026-12-17T10:00:00.000Z';
const BEFORE_HASH = 'a'.repeat(64);
const AFTER_HASH = 'b'.repeat(64);
const MISSING_TX = 'tx_' + 'e'.repeat(64);
const MISSING_FILE = MISSING_TX + '.json';

const input = (overrides: Partial<TaskTransitionIntentInput> = {}): TaskTransitionIntentInput => ({
  task_id: TASK_ID,
  workspace_id: 'firmvs',
  from: 'draft',
  to: 'ready',
  at: AT,
  idempotency_key: 'task-transition:' + TASK_ID + ':ready:' + AT,
  before_hash: BEFORE_HASH,
  after_hash: AFTER_HASH,
  created_at: AT,
  ...overrides,
});

async function stateDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tx-cov-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

function txDir(state: string): string {
  return join(state, 'transactions');
}

async function ensureTxDir(state: string): Promise<string> {
  const dir = txDir(state);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  return dir;
}

function assertStablePt(error: unknown, pattern: RegExp): boolean {
  assert.ok(error instanceof Error, 'deve ser Error, não ' + String(error));
  assert.match(error.message, pattern);
  assert.doesNotMatch(error.message, /ENOENT|EACCES|EPERM|SyntaxError|\n\s+at |TypeError|RangeError/);
  return true;
}

function skipIfRoot(t: test.TestContext): boolean {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root ignora permissões');
    return true;
  }
  return false;
}

test('AUTO-10: hashTaskPlanContent recusa protótipo não-plano, símbolo próprio e toJSON que lança; aceita protótipo nulo', () => {
  class PlanoFalso { readonly a = 1; }
  const symbolKeyed: Record<string, unknown> = { a: 1 };
  Object.defineProperty(symbolKeyed, Symbol('marca'), { value: 1, enumerable: true });
  const withThrowingToJson: Record<string, unknown> = { a: 1 };
  Object.defineProperty(withThrowingToJson, 'toJSON', {
    value: () => { throw new Error('boom-tojson'); },
  });
  const bad: unknown[] = [
    { nested: new Date(AT) },
    { nested: new PlanoFalso() },
    { nested: Object.create({ herdado: 1 }) },
    symbolKeyed,
    { nested: symbolKeyed },
    withThrowingToJson,
  ];
  for (const candidate of bad) {
    assert.throws(
      () => hashTaskPlanContent(candidate),
      (error: unknown) => {
        assertStablePt(error, /^Conteúdo do plano inválido para hash\.$/);
        assert.doesNotMatch((error as Error).message, /boom-tojson/);
        return true;
      },
    );
  }
  // Protótipo nulo é JSON puro aceito: mesmo hash do objeto plano equivalente.
  const nullProto: Record<string, unknown> = Object.create(null);
  nullProto.a = 1;
  nullProto.b = { c: [1, 2] };
  assert.equal(hashTaskPlanContent(nullProto), hashTaskPlanContent({ a: 1, b: { c: [1, 2] } }));
});

test('AUTO-10: hashTaskPlanContent acima do teto de 1 MiB recusa com a mensagem própria de limite', () => {
  assert.throws(
    () => hashTaskPlanContent({ a: 'x'.repeat(1024 * 1024) }),
    (error: unknown) => {
      assertStablePt(error, /^Conteúdo do plano inválido para hash: excede o limite de leitura\.$/);
      return true;
    },
  );
});

test('AUTO-10: list devolve as intenções válidas em ordem de nome e ignora resíduo .tmp e quarentenado', async (t) => {
  const state = await stateDir(t);
  const first = buildTaskTransitionIntent(input());
  const second = buildTaskTransitionIntent(input({ at: '2026-12-17T10:00:01.000Z' }));
  await publishTaskTransitionIntent(state, first);
  await publishTaskTransitionIntent(state, second);
  const dir = txDir(state);
  await writeFile(join(dir, '.' + first.tx_id + '.tmp'), 'resíduo', { mode: 0o600 });
  await writeFile(join(dir, MISSING_FILE + '.quarantined'), 'evidência', { mode: 0o600 });
  const expected = [first, second].sort((x, y) => (x.tx_id < y.tx_id ? -1 : 1));
  assert.deepEqual(await listTaskTransitionIntents(state), expected);
});

test('AUTO-10: erros do SO na listagem do diretório viram erro estável PT sem caminho nem código', async (t) => {
  if (skipIfRoot(t)) return;
  // lstat do diretório de journals falha (EACCES) -> embrulho da listagem.
  const state = await stateDir(t);
  await ensureTxDir(state);
  try {
    await chmod(state, 0o000);
    await assert.rejects(listTaskTransitionIntents(state), (error: unknown) => {
      assertStablePt(error, /^Não foi possível listar as intenções de transação\.$/);
      assert.doesNotMatch((error as Error).message, new RegExp(state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      return true;
    });
  } finally {
    await chmod(state, 0o700);
  }
  // Diretório presente mas ilegível (000 passa no modo, readdir falha) -> mesmo embrulho.
  try {
    await chmod(txDir(state), 0o000);
    await assert.rejects(listTaskTransitionIntents(state), (error: unknown) => {
      assertStablePt(error, /^Não foi possível listar as intenções de transação\.$/);
      assert.doesNotMatch((error as Error).message, new RegExp(state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      return true;
    });
  } finally {
    await chmod(txDir(state), 0o700);
  }
  assert.deepEqual(await listTaskTransitionIntents(state), []);
});

test('AUTO-10: quarentena recusa nome de arquivo hostil/impossível antes de tocar o disco', async (t) => {
  const state = await stateDir(t);
  const bad: unknown[] = [
    '', '.', '..', '../fora.json', 'pasta/arquivo.json', 'pasta\\arquivo.json',
    'sem-extensao', 'arquivo.json.bak', 'arquivo.txt', 'nulo\0aqui.json',
    'x'.repeat(200) + '.json', 42, null, undefined, [MISSING_FILE], { nome: MISSING_FILE },
  ];
  for (const candidate of bad) {
    await assert.rejects(
      quarantineCorruptTaskTransitionIntent(state, candidate),
      (error: unknown) => { assertStablePt(error, /^Intenção de transação inválida: campo arquivo\.$/); return true; },
      'candidato: ' + String(candidate),
    );
  }
  await assert.rejects(lstat(txDir(state)), /ENOENT/);
});

test('AUTO-10: nome já quarentenado mas ausente devolve ENOENT estável sem criar o diretório', async (t) => {
  const state = await stateDir(t);
  await assert.rejects(
    quarantineCorruptTaskTransitionIntent(state, MISSING_FILE + '.quarantined'),
    (error: unknown) => {
      assertStablePt(error, /^Intenção de transação não encontrada\.$/);
      assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
      return true;
    },
  );
  await assert.rejects(lstat(txDir(state)), /ENOENT/);
});

test('AUTO-10: fonte ausente com alvo já quarentenado devolve o alvo; sem alvo é não-encontrada', async (t) => {
  const state = await stateDir(t);
  // Sem fonte nem alvo: não-encontrada (o diretório é preparado, nada mais nasce).
  await assert.rejects(
    quarantineCorruptTaskTransitionIntent(state, MISSING_FILE),
    (error: unknown) => {
      assertStablePt(error, /^Intenção de transação não encontrada\.$/);
      assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
      return true;
    },
  );
  assert.deepEqual(await readdir(txDir(state)), []);
  // Alvo já quarentenado (corrida vencida por outra chamada): devolve o nome, bytes intactos.
  const dir = txDir(state);
  const targetPath = join(dir, MISSING_FILE + '.quarantined');
  await writeFile(targetPath, 'bytes-sentinela-quarentena', { mode: 0o600 });
  assert.equal(await quarantineCorruptTaskTransitionIntent(state, MISSING_FILE), MISSING_FILE + '.quarantined');
  assert.equal(await readFile(targetPath, 'utf8'), 'bytes-sentinela-quarentena');
  assert.deepEqual(await readdir(dir), [MISSING_FILE + '.quarantined']);
});

test('AUTO-10: EACCES ao verificar quarentena e ao ler a fonte viram os embrulhos estáveis próprios', async (t) => {
  if (skipIfRoot(t)) return;
  const state = await stateDir(t);
  const dir = await ensureTxDir(state);
  try {
    // 0400 (só leitura, sem atravessar): o lstat interno falha EACCES nos dois caminhos.
    await chmod(dir, 0o400);
    await assert.rejects(
      quarantineCorruptTaskTransitionIntent(state, MISSING_FILE + '.quarantined'),
      (error: unknown) => {
        assertStablePt(error, /^Não foi possível verificar a quarentena da intenção de transação\.$/);
        return true;
      },
    );
    await assert.rejects(
      quarantineCorruptTaskTransitionIntent(state, MISSING_FILE),
      (error: unknown) => {
        assertStablePt(error, /^Não foi possível colocar a intenção de transação em quarentena\.$/);
        return true;
      },
    );
  } finally {
    await chmod(dir, 0o700);
  }
  assert.deepEqual(await readdir(dir), []);
});

test('AUTO-10: link da quarentena sob diretório somente leitura falha embrulhado, fonte intacta', async (t) => {
  if (skipIfRoot(t)) return;
  const state = await stateDir(t);
  const dir = await ensureTxDir(state);
  const sourcePath = join(dir, MISSING_FILE);
  await writeFile(sourcePath, 'bytes-sentinela-fonte', { mode: 0o600 });
  try {
    await chmod(dir, 0o500);
    await assert.rejects(
      quarantineCorruptTaskTransitionIntent(state, MISSING_FILE),
      (error: unknown) => {
        assertStablePt(error, /^Não foi possível colocar a intenção de transação em quarentena\.$/);
        return true;
      },
    );
  } finally {
    await chmod(dir, 0o700);
  }
  assert.equal(await readFile(sourcePath, 'utf8'), 'bytes-sentinela-fonte');
  assert.deepEqual(await readdir(dir), [MISSING_FILE]);
});

test('AUTO-10: rewrite de intenção não preparada recusa por verbo e preserva os bytes', async (t) => {
  const state = await stateDir(t);
  const intent = buildTaskTransitionIntent(input());
  await publishTaskTransitionIntent(state, intent);
  const path = join(txDir(state), intent.tx_id + '.json');
  await abortTaskTransitionIntent(state, intent.tx_id);
  const abortedBytes = await readFile(path, 'utf8');
  await assert.rejects(commitTaskTransitionIntent(state, intent.tx_id), (error: unknown) => {
    assertStablePt(error, new RegExp('não está preparada para confirmação: ' + intent.tx_id + '\\.$'));
    return true;
  });
  assert.equal(await readFile(path, 'utf8'), abortedBytes);

  const other = buildTaskTransitionIntent(input({ at: '2026-12-17T10:00:02.000Z' }));
  await publishTaskTransitionIntent(state, other);
  const otherPath = join(txDir(state), other.tx_id + '.json');
  await commitTaskTransitionIntent(state, other.tx_id);
  const committedBytes = await readFile(otherPath, 'utf8');
  for (const [run, verb] of [
    [() => quarantineTaskTransitionIntent(state, other.tx_id), 'quarentena'],
    [() => abortTaskTransitionIntent(state, other.tx_id), 'aborto'],
  ] as const) {
    await assert.rejects(run(), (error: unknown) => {
      assertStablePt(error, new RegExp('não está preparada para ' + verb + ': ' + other.tx_id + '\\.$'));
      return true;
    });
  }
  assert.equal(await readFile(otherPath, 'utf8'), committedBytes);
});

test('AUTO-10: falha de IO ao reescrever o estado embrulha com a mensagem do verbo e não deixa resíduo', async (t) => {
  if (skipIfRoot(t)) return;
  const state = await stateDir(t);
  const intent = buildTaskTransitionIntent(input());
  await publishTaskTransitionIntent(state, intent);
  const dir = txDir(state);
  const path = join(dir, intent.tx_id + '.json');
  const beforeBytes = await readFile(path, 'utf8');
  try {
    await chmod(dir, 0o500);
    await assert.rejects(commitTaskTransitionIntent(state, intent.tx_id), (error: unknown) => {
      assertStablePt(error, /^Não foi possível confirmar a intenção de transação\.$/);
      assert.doesNotMatch((error as Error).message, new RegExp(state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      return true;
    });
  } finally {
    await chmod(dir, 0o700);
  }
  assert.equal(await readFile(path, 'utf8'), beforeBytes);
  assert.deepEqual(await readdir(dir), [intent.tx_id + '.json']);
});

test('AUTO-10: removeIfUnchanged de journal ausente devolve true sem criar estado', async (t) => {
  const state = await stateDir(t);
  const intent = buildTaskTransitionIntent(input());
  // Sem diretório de journals: já vale o estado final "ausente".
  assert.equal(await removeTaskTransitionIntentIfUnchanged(state, intent), true);
  await assert.rejects(lstat(txDir(state)), /ENOENT/);
  // Diretório presente mas arquivo ausente: idem, diretório segue vazio.
  await ensureTxDir(state);
  assert.equal(await removeTaskTransitionIntentIfUnchanged(state, intent), true);
  assert.deepEqual(await readdir(txDir(state)), []);
});

test('AUTO-10: rm sob diretório somente leitura falha embrulhado e preserva o journal', async (t) => {
  if (skipIfRoot(t)) return;
  const state = await stateDir(t);
  const intent: TaskTransitionIntent = buildTaskTransitionIntent(input());
  await publishTaskTransitionIntent(state, intent);
  const dir = txDir(state);
  const path = join(dir, intent.tx_id + '.json');
  const beforeBytes = await readFile(path, 'utf8');
  try {
    await chmod(dir, 0o500);
    await assert.rejects(removeTaskTransitionIntentIfUnchanged(state, intent), (error: unknown) => {
      assertStablePt(error, /^Não foi possível remover a intenção de transação\.$/);
      assert.doesNotMatch((error as Error).message, new RegExp(state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      return true;
    });
  } finally {
    await chmod(dir, 0o700);
  }
  assert.equal(await readFile(path, 'utf8'), beforeBytes);
});
