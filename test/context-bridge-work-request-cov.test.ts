// AUTO-19 (inventário nº 3, GUB-017): ramos não cobertos de
// src/context-bridge-work-request.ts pinados diretamente, SOMENTE TESTES
// (nenhum src/ tocado). Medição da Frente 196-AUTO: 93,55% de linhas na
// união; re-medição nas suítes exercitantes sobre esta árvore: 93,55%,
// faixas JS residuais 54-57, 229-230, 301-302, 307-308, 311-312, 361-375,
// 382-386, 403-404, 465-466, 557-577, 684-685, 782-802, 967-968, 1048-1049,
// 1173-1176, 1183-1187.
//
// Corridas EEXIST (361-375, 557-566, 782-791, 1173-1176): sincronia
// observável via fs.watch — o diretório privado é pré-criado e um registro
// encenado (nome fora do padrão de leitura) é publicado por rename ao
// primeiro tmp aparecer; a criação já passou da listagem inicial e ainda
// está em write/sync, então o link interno falha com EEXIST de forma
// determinística (padrão AUTO-18). Rename mantém nlink=1, que o leitor
// privado exige.
//
// Resíduos honestos (sem gancho de sincronia determinístico; comportamento
// fail-closed pinado pela superfície equivalente):
// - JS 306-312 (guarda de modo/symlink/fora-da-raiz em
//   privateRecordsDirectory): inalcançável pela superfície pública — todo
//   caminho de criação lista antes via readPrivateJsonRecords, que aplica
//   critérios idênticos (diretório, não-symlink, sem bits de grupo/outros)
//   e lança erro PT estável antes do mkdir/lstat; uma mutação cross-process
//   entre a listagem e o lstat seria a única via. Pinadas abaixo as recusas
//   equivalentes nas camadas de listagem (diretório permissivo e symlink
//   pré-criados recusados sem escrita).
// - JS 365-366, 561-562, 786-787 (!raced após EEXIST): não há ponto de
//   sincronia observável entre o link falho e a releitura da corrida para
//   remover o alvo nesse intervalo sem spin flaky; o ramo lança erro PT
//   estável se alguma vez for atingido.
// - JS 367-368 (fingerprint divergente na corrida, só requests): morto por
//   invariante — mesmo request_id implica mesmo par+título (id é hash
//   deles) e o fingerprint é função determinística dos mesmos campos; um
//   alvo com fingerprint adulterado é recusado pelo parser na releitura
//   antes da comparação (pinado abaixo). Nas decisões/planos o divergente
//   na corrida É alcançável (decisão/task_id não entram no id) e pinado.
// - Sub-ramos `if (handle) close` dos catches (382-383, 573-574, 798-799,
//   1183-1184): o handle só existe entre open e close bem-sucedidos; falha
//   de write/sync após o open não tem gatilho determinístico (o tmp é
//   criado O_EXCL privado; /dev/full não é substituível). A metade
//   rm+rethrow é pinada via EACCES no open (diretório somente leitura).
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { watch } from 'node:fs';
import { renameSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  buildContextBridgeWorkRequest,
  buildContextBridgeWorkRequestComment,
  buildContextBridgeWorkRequestPlan,
  buildContextBridgeWorkRequestReview,
  contextBridgeWorkRequestCommentFingerprint,
  contextBridgeWorkRequestReviewFingerprint,
  createContextBridgeWorkRequest,
  createContextBridgeWorkRequestComment,
  createContextBridgeWorkRequestPlan,
  createContextBridgeWorkRequestReview,
  listContextBridgeWorkRequestComments,
  listContextBridgeWorkRequests,
  listContextBridgeWorkRequestPlans,
  listContextBridgeWorkRequestReviews,
} from '../src/context-bridge-work-request.js';

const input = {
  consumer_workspace_id: 'mundo-das-dunas',
  producer_workspace_id: 'dialogix',
  title: 'Revisar contrato de publicação do Dialogix',
  created_at: '2026-12-16T00:00:00.000Z',
};
const HEX_A = 'a'.repeat(64);
const TASK_ID = 'task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31';
const OTHER_TASK_ID = 'task_9b87113b-43cc-45ad-9fe5-6af8f14f2c31';

async function makeState(t: TestContext): Promise<{ root: string; state: string }> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-work-request-cov-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  return { root, state };
}

/** Publishes `staged` within `dir` the moment the child's private tmp appears. */
async function racedCreate<T>(dir: string, targetName: string, staged: unknown, run: () => Promise<T>): Promise<T> {
  const staging = join(dir, '.stage-' + randomUUID() + '.dat');
  writeFileSync(staging, JSON.stringify(staged, null, 2) + '\n', { mode: 0o600 });
  const target = join(dir, targetName);
  let published = false;
  const watcher = watch(dir, (_event, filename) => {
    if (published || filename === null) return;
    const name = filename.toString();
    if (!name.startsWith('.') || !name.endsWith('.tmp')) return;
    published = true;
    try { renameSync(staging, target); } catch { /* child won the race; the result assertion fails loudly */ }
  });
  try {
    return await run();
  } finally {
    watcher.close();
  }
}

// --- wrapOsError (JS 54-57) + privateRecordsDirectory realpath (301-302) ---

test('cov: ENOTDIR on listing is wrapped in stable PT without path or raw code', async (t) => {
  const { root } = await makeState(t);
  const fileState = join(root, 'not-a-directory');
  await writeFile(fileState, 'x', { mode: 0o600 });
  for (const list of [listContextBridgeWorkRequests, listContextBridgeWorkRequestReviews] as const) {
    let caught: unknown;
    try { await list(fileState); } catch (error) { caught = error; }
    assert.ok(caught instanceof Error);
    assert.match(caught.message, /não pôde ser acessado no estado local\./);
    assert.equal(caught.message.includes(root), false);
    assert.equal((caught as NodeJS.ErrnoException).code, undefined);
  }
});

test('cov: create against missing state preserves only ENOENT on the wrapped PT error', async (t) => {
  const { root } = await makeState(t);
  const missing = join(root, 'missing-state');
  let caught: unknown;
  try { await createContextBridgeWorkRequest(missing, buildContextBridgeWorkRequest(input)); } catch (error) { caught = error; }
  assert.ok(caught instanceof Error);
  assert.match(caught.message, /^Diretório de work requests do Context Bridge não pôde ser acessado no estado local\.$/);
  assert.equal((caught as NodeJS.ErrnoException).code, 'ENOENT');
  assert.equal(caught.message.includes(root), false);
});

// --- privateRecordsDirectory guards via the equivalent listing layer (306-312 residue) ---

test('cov: pre-created permissive or symlinked records directory is refused before any writing', async (t) => {
  const { root, state } = await makeState(t);
  const dir = join(state, 'bridge-work-requests');
  await mkdir(dir, { mode: 0o755 });
  await assert.rejects(createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input)), /permissões amplas/);
  assert.deepEqual(await readdir(dir), []);
  await rm(dir, { recursive: true, force: true });

  const outside = join(root, 'outside');
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, dir, 'dir');
  await assert.rejects(createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input)), /permissões amplas/);
  assert.deepEqual(await readdir(outside), []);
});

// --- parseStored* catch branches (229-230, 465-466, 684-685, 1048-1049) ---

async function tamperAndList(
  t: TestContext,
  create: (state: string) => Promise<{ record: { request_id?: string; comment_id?: string } }>,
  dirName: string,
  fileName: (record: { request_id?: string; comment_id?: string }) => string,
  mutate: (stored: Record<string, unknown>) => void,
  list: (state: string) => Promise<unknown>,
  pattern: RegExp,
): Promise<void> {
  const { state } = await makeState(t);
  const created = await create(state);
  const path = join(state, dirName, fileName(created.record));
  const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  mutate(stored);
  await writeFile(path, JSON.stringify(stored, null, 2) + '\n', { mode: 0o600 });
  await assert.rejects(list(state), pattern);
}

test('cov: stored request with invalid pair or edge-whitespace title fails at the parse guard', async (t) => {
  const pattern = /Registro de work request do Context Bridge inválido/;
  await tamperAndList(t,
    async (state) => ({ record: (await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input))).record }),
    'bridge-work-requests', (r) => r.request_id! + '.json',
    (stored) => { stored.title = ' Título adulterado'; },
    listContextBridgeWorkRequests, pattern);
  await tamperAndList(t,
    async (state) => ({ record: (await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest(input))).record }),
    'bridge-work-requests', (r) => r.request_id! + '.json',
    (stored) => { stored.consumer_workspace_id = stored.producer_workspace_id; },
    listContextBridgeWorkRequests, pattern);
});

test('cov: stored review/plan/comment failing the inner validators fail at the parse guards', async (t) => {
  const request = buildContextBridgeWorkRequest(input);
  const review = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: HEX_A, decided_at: '2026-12-16T01:00:00.000Z',
  });
  await tamperAndList(t,
    async (state) => ({ record: (await createContextBridgeWorkRequestReview(state, review)).record }),
    'bridge-work-request-reviews', (r) => r.request_id! + '.json',
    (stored) => { stored.decision = 'accepted-ish'; },
    listContextBridgeWorkRequestReviews, /Registro de decisão de work request do Context Bridge inválido/);

  const plan = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, task_id: TASK_ID,
    request_fingerprint_sha256: HEX_A, review_fingerprint_sha256: 'b'.repeat(64),
    created_at: '2026-12-16T02:00:00.000Z',
  });
  await tamperAndList(t,
    async (state) => ({ record: (await createContextBridgeWorkRequestPlan(state, plan)).record }),
    'bridge-work-request-plans', (r) => r.request_id! + '.json',
    (stored) => { stored.producer_workspace_id = stored.consumer_workspace_id; },
    listContextBridgeWorkRequestPlans, /Registro de vínculo de plano de work request do Context Bridge inválido/);

  const comment = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, sequence: 1, comment: 'Primeiro comentário',
    request_fingerprint_sha256: HEX_A, commented_at: '2026-12-16T03:00:00.000Z',
  });
  await tamperAndList(t,
    async (state) => ({ record: (await createContextBridgeWorkRequestComment(state, comment)).record }),
    'bridge-work-request-comments', (r) => 'comment-' + r.comment_id! + '.json',
    (stored) => { stored.comment = ' comentário adulterado'; },
    listContextBridgeWorkRequestComments, /Registro de comentário de work request do Context Bridge inválido/);
});

// --- fingerprint field guards (403-404, 967-968) ---

test('cov: review and comment fingerprint builders refuse impossible fields directly', () => {
  const validReview = {
    consumer_workspace_id: 'mundo-das-dunas', producer_workspace_id: 'dialogix',
    request_id: HEX_A, decision: 'accepted' as const, request_fingerprint_sha256: HEX_A,
  };
  assert.throws(() => contextBridgeWorkRequestReviewFingerprint(null as never), /Campos de fingerprint da decisão/);
  assert.throws(() => contextBridgeWorkRequestReviewFingerprint({ ...validReview, decision: 'maybe' } as never), /Campos de fingerprint da decisão/);
  assert.throws(() => contextBridgeWorkRequestReviewFingerprint({ ...validReview, request_id: 42 } as never), /Campos de fingerprint da decisão/);
  assert.throws(() => contextBridgeWorkRequestReviewFingerprint({ ...validReview, request_fingerprint_sha256: undefined } as never), /Campos de fingerprint da decisão/);

  const validComment = {
    consumer_workspace_id: 'mundo-das-dunas', producer_workspace_id: 'dialogix',
    request_id: HEX_A, sequence: 1, comment: 'texto', request_fingerprint_sha256: HEX_A,
  };
  assert.throws(() => contextBridgeWorkRequestCommentFingerprint(null as never), /Campos de fingerprint do comentário/);
  assert.throws(() => contextBridgeWorkRequestCommentFingerprint({ ...validComment, sequence: 0 }), /Campos de fingerprint do comentário/);
  assert.throws(() => contextBridgeWorkRequestCommentFingerprint({ ...validComment, comment: 42 } as never), /Campos de fingerprint do comentário/);
  assert.throws(() => contextBridgeWorkRequestCommentFingerprint({ ...validComment, producer_workspace_id: 7 } as never), /Campos de fingerprint do comentário/);
});

// --- create catch cleanup via EACCES at open (382-386, 573-577, 798-802, 1183-1187) ---

test('cov: read-only records directory makes every create fail at open with no tmp leftover', async (t) => {
  const { state } = await makeState(t);
  const request = buildContextBridgeWorkRequest(input);
  const review = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'rejected',
    request_fingerprint_sha256: HEX_A, decided_at: '2026-12-16T01:00:00.000Z',
  });
  const plan = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, task_id: TASK_ID,
    request_fingerprint_sha256: HEX_A, review_fingerprint_sha256: 'b'.repeat(64),
    created_at: '2026-12-16T02:00:00.000Z',
  });
  const comment = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, sequence: 1, comment: 'Primeiro comentário',
    request_fingerprint_sha256: HEX_A, commented_at: '2026-12-16T03:00:00.000Z',
  });
  const cases: readonly { dir: string; run: () => Promise<unknown> }[] = [
    { dir: 'bridge-work-requests', run: () => createContextBridgeWorkRequest(state, request) },
    { dir: 'bridge-work-request-reviews', run: () => createContextBridgeWorkRequestReview(state, review) },
    { dir: 'bridge-work-request-plans', run: () => createContextBridgeWorkRequestPlan(state, plan) },
    { dir: 'bridge-work-request-comments', run: () => createContextBridgeWorkRequestComment(state, comment) },
  ];
  for (const { dir, run } of cases) {
    const path = join(state, dir);
    await mkdir(path, { mode: 0o500 });
    let caught: unknown;
    try { await run(); } catch (error) { caught = error; }
    assert.ok(caught instanceof Error, dir);
    assert.equal((caught as NodeJS.ErrnoException).code, 'EACCES', dir);
    await chmod(path, 0o700);
    assert.deepEqual(await readdir(path), [], dir);
  }
});

// --- EEXIST races via observable synchrony (361-375, 557-566, 782-791, 1173-1176) ---

test('cov: identical request published during create replays as raced created:false', async (t) => {
  const { state } = await makeState(t);
  const record = buildContextBridgeWorkRequest(input);
  const dir = join(state, 'bridge-work-requests');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const result = await racedCreate(dir, record.request_id + '.json', record,
    () => createContextBridgeWorkRequest(state, record));
  assert.equal(result.created, false);
  assert.deepEqual(result.record, record);
  assert.deepEqual(await readdir(dir), [record.request_id + '.json']);
});

test('cov: TTL-divergent request published during create fails closed on the raced reread', async (t) => {
  const { state } = await makeState(t);
  const record = buildContextBridgeWorkRequest({ ...input, ttl_seconds: 60 });
  const staged = buildContextBridgeWorkRequest({ ...input, ttl_seconds: 120 });
  assert.equal(staged.request_id, record.request_id);
  const dir = join(state, 'bridge-work-requests');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await assert.rejects(
    racedCreate(dir, record.request_id + '.json', staged, () => createContextBridgeWorkRequest(state, record)),
    /TTL difere do registro já persistido/);
});

test('cov: fingerprint-tampered request published during create is refused at the parse gate, before comparison', async (t) => {
  const { state } = await makeState(t);
  const record = buildContextBridgeWorkRequest(input);
  const staged = { ...record, fingerprint_sha256: '0'.repeat(64) };
  const dir = join(state, 'bridge-work-requests');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await assert.rejects(
    racedCreate(dir, record.request_id + '.json', staged, () => createContextBridgeWorkRequest(state, record)),
    new RegExp('Registro de work request do Context Bridge inválido: ' + record.request_id));
});

test('cov: identical review published during create replays; divergent review fails closed', async (t) => {
  const request = buildContextBridgeWorkRequest(input);
  const accepted = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: HEX_A, decided_at: '2026-12-16T01:00:00.000Z',
  });
  {
    const { state } = await makeState(t);
    const dir = join(state, 'bridge-work-request-reviews');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const result = await racedCreate(dir, accepted.request_id + '.json', accepted,
      () => createContextBridgeWorkRequestReview(state, accepted));
    assert.equal(result.created, false);
    assert.deepEqual(result.record, accepted);
    assert.deepEqual(await readdir(dir), [accepted.request_id + '.json']);
  }
  {
    const { state } = await makeState(t);
    const rejected = buildContextBridgeWorkRequestReview({ ...accepted, decision: 'rejected' });
    const dir = join(state, 'bridge-work-request-reviews');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await assert.rejects(
      racedCreate(dir, accepted.request_id + '.json', rejected, () => createContextBridgeWorkRequestReview(state, accepted)),
      /Decisão divergente para o mesmo work request/);
  }
});

test('cov: identical plan published during create replays; divergent plan fails closed', async (t) => {
  const request = buildContextBridgeWorkRequest(input);
  const plan = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, task_id: TASK_ID,
    request_fingerprint_sha256: HEX_A, review_fingerprint_sha256: 'b'.repeat(64),
    created_at: '2026-12-16T02:00:00.000Z',
  });
  {
    const { state } = await makeState(t);
    const dir = join(state, 'bridge-work-request-plans');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const result = await racedCreate(dir, plan.request_id + '.json', plan,
      () => createContextBridgeWorkRequestPlan(state, plan));
    assert.equal(result.created, false);
    assert.deepEqual(result.record, plan);
    assert.deepEqual(await readdir(dir), [plan.request_id + '.json']);
  }
  {
    const { state } = await makeState(t);
    const divergent = buildContextBridgeWorkRequestPlan({ ...plan, task_id: OTHER_TASK_ID });
    const dir = join(state, 'bridge-work-request-plans');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await assert.rejects(
      racedCreate(dir, plan.request_id + '.json', divergent, () => createContextBridgeWorkRequestPlan(state, plan)),
      /Plano divergente para o mesmo work request/);
  }
});

test('cov: comment published during create loses the link race and fails closed with no overwrite', async (t) => {
  const { state } = await makeState(t);
  const request = buildContextBridgeWorkRequest(input);
  const comment = buildContextBridgeWorkRequestComment({
    consumer_workspace_id: input.consumer_workspace_id, producer_workspace_id: input.producer_workspace_id,
    request_id: request.request_id, sequence: 1, comment: 'Primeiro comentário',
    request_fingerprint_sha256: HEX_A, commented_at: '2026-12-16T03:00:00.000Z',
  });
  const dir = join(state, 'bridge-work-request-comments');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await assert.rejects(
    racedCreate(dir, 'comment-' + comment.comment_id + '.json', comment,
      () => createContextBridgeWorkRequestComment(state, comment)),
    /Comentário de work request já existe para esta sequência/);
  assert.deepEqual(await listContextBridgeWorkRequestComments(state), [comment]);
  assert.deepEqual(await readdir(dir), ['comment-' + comment.comment_id + '.json']);
});
