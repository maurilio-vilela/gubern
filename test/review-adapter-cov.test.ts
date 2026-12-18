// AUTO-31 (GUB-017, Frente 215-AUTO): ramos não cobertos de src/review-adapter.ts
// pinados diretamente, SOMENTE TESTES (nenhum src/ tocado). Medição inicial nas
// suítes exercitantes (review-adapter, review-adapter-chaos, review-integration-chaos,
// gate-review-chaos, review-registry; 85 testes verdes): 95,58% de linhas no JS
// compilado; faixas 152-153, 166-167, 345-346, 370-371, 384-388, 404-405, 413-414,
// 420-421, 432-433.
//
// Resíduo honesto (não pinado de propósito): a guarda "Diretório de reviews resolve
// para fora do estado local" do save (JS 345-346) exige que `realpath(directory)`
// escape da raiz DEPOIS de o `lstat` ter aceito um diretório não-simbólico 0700, e
// "Arquivo de review mudou durante a leitura" (JS 420-421) exige trocar o arquivo
// entre o `lstat` e o `stat` do handle aberto — substituição concorrente entre
// duas chamadas de fs sem gancho de sincronia determinística (mesmo padrão dos
// resíduos AUTO-25/26/27/29/30). Pin por corrida seria flake, não cobertura.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildReviewRequest,
  createInitialReviewRecord,
  createReviewRecord,
  parseReviewResult,
  readReviewRecord,
  saveReviewRecord,
  type ReviewRecord,
  type ReviewRequest,
} from '../src/review-adapter.js';
import type { RunnerResult } from '../src/sandbox-runner.js';

const taskId = 'task_123e4567-e89b-42d3-a456-426614174000';
const reportId = '123e4567-e89b-42d3-a456-426614174001';
const reviewId = '123e4567-e89b-42d3-a456-426614174002';

function request(): ReviewRequest {
  return {
    protocol: 'gubern.review.v1',
    type: 'review',
    review_id: reviewId,
    reviewer_id: 'independent-reviewer',
    task: {
      task_id: taskId,
      workspace_id: 'firmvs',
      objective: 'Review this bounded engineering change',
      constraints: [],
      acceptance_criteria: ['No tenant boundary regression'],
      risk_level: 'L1',
    },
    report: {
      report_id: reportId,
      base_commit: 'a'.repeat(40),
      head_commit: 'b'.repeat(40),
      files: [{ path: 'src/feature.ts', git_status: 'M', kind: 'file', size_bytes: 30, sha256: 'c'.repeat(64) }],
    },
    working_directory: '/workspace',
  };
}

function result(overrides: Partial<RunnerResult> = {}): RunnerResult {
  return {
    status: 'completed', exit_code: 0, signal: null, duration_ms: 500,
    stdout: '', stderr: '', stdout_bytes: 0, stderr_bytes: 0, command_sha256: 'd'.repeat(64),
    ...overrides,
  };
}

function initialRecord(): ReviewRecord {
  return createInitialReviewRecord({
    review_id: reviewId, task_id: taskId, workspace_id: 'firmvs', report_id: reportId,
    reviewer_id: 'independent-reviewer', profile_id: 'review-worker',
    command_sha256: 'd'.repeat(64), started_at: '2026-12-12T12:00:00.000Z',
  });
}

function finalRecord(): ReviewRecord {
  return createReviewRecord({
    review_id: reviewId, task_id: taskId, workspace_id: 'firmvs', report_id: reportId,
    reviewer_id: 'independent-reviewer', profile_id: 'review-worker',
    command_sha256: 'd'.repeat(64), started_at: '2026-12-12T12:00:00.000Z',
    result: result(),
  });
}

async function makeState(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-review-cov-'));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  return state;
}

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

test('AUTO-31: buildReviewRequest recusa pedido serializado acima de 256 KiB (JS 152-153)', () => {
  const files = Array.from({ length: 10_000 }, (_, index) => ({
    path: `src/module-${index}.ts`, git_status: 'M', kind: 'file' as const, size_bytes: 30, sha256: 'c'.repeat(64),
  }));
  assert.throws(
    () => buildReviewRequest({ ...request(), report: { ...request().report, files } }),
    /Review Request excede 256 KiB/,
  );
});

test('AUTO-31: parseReviewResult recusa saída bruta não-string (JS 166-167)', () => {
  const expected = {
    review_id: reviewId, task_id: taskId, reviewer_id: 'independent-reviewer',
    changed_paths: new Set(['src/feature.ts']),
  };
  for (const raw of [123, null, undefined, {}, []]) {
    assert.throws(
      () => parseReviewResult(raw as never, expected),
      /Resultado do reviewer inválido/,
      `raw=${String(raw)}`,
    );
  }
  // JSON inválido é recusado com o erro estável próprio.
  assert.throws(
    () => parseReviewResult('{isto não é json', expected),
    /Resposta do reviewer não é JSON válido/,
  );
  // JSON válido que não é objeto também é recusado na guarda seguinte.
  for (const raw of ['123', '"texto"', '[1,2]', 'null', 'true']) {
    assert.throws(
      () => parseReviewResult(raw, expected),
      /Resultado do reviewer inválido/,
      `raw=${raw}`,
    );
  }
});

test('AUTO-31: save de registro final sem registro running prévio é recusado (JS 370-371)', async (t) => {
  const state = await makeState();
  t.after(async () => rm(join(state, '..'), { recursive: true, force: true }));
  await assert.rejects(
    saveReviewRecord(state, finalRecord()),
    /precisa começar em running/,
  );
  // Nenhum arquivo de registro foi publicado pela tentativa recusada.
  await assert.rejects(readReviewRecord(state, reviewId), /não pôde ser lido|ENOENT|inválido/);
});

test('AUTO-31: falha de escrita na publicação é embrulhada sem resíduo .tmp (JS 384-388)', async (t) => {
  if (isRoot) { t.skip('uid 0 ignora permissões do diretório'); return; }
  const state = await makeState();
  t.after(async () => {
    await chmod(join(state, 'reviews'), 0o700).catch(() => undefined);
    await rm(join(state, '..'), { recursive: true, force: true });
  });
  await saveReviewRecord(state, initialRecord());
  await chmod(join(state, 'reviews'), 0o500);
  await assert.rejects(
    saveReviewRecord(state, finalRecord()),
    (error: unknown) => {
      assert.match((error as Error).message, /não pôde ser gravado/);
      assert.equal((error as Error).message.includes(state), false);
      return true;
    },
  );
  const entries = await readdir(join(state, 'reviews'));
  assert.deepEqual(entries.filter((entry) => entry.endsWith('.tmp')), []);
  await chmod(join(state, 'reviews'), 0o700);
  // O registro running permanece intacto e o avanço converge após restaurar o acesso.
  assert.equal((await readReviewRecord(state, reviewId)).status, 'running');
  await saveReviewRecord(state, finalRecord());
  assert.equal((await readReviewRecord(state, reviewId)).status, 'completed');
});

test('AUTO-31: leitura recusa diretório de reviews com permissões amplas (JS 404-405)', async (t) => {
  if (isRoot) { t.skip('uid 0 ignora permissões do diretório'); return; }
  const state = await makeState();
  t.after(async () => {
    await chmod(join(state, 'reviews'), 0o700).catch(() => undefined);
    await rm(join(state, '..'), { recursive: true, force: true });
  });
  await saveReviewRecord(state, initialRecord());
  await chmod(join(state, 'reviews'), 0o755);
  await assert.rejects(
    readReviewRecord(state, reviewId),
    /Diretório de reviews inválido ou com permissões amplas/,
  );
  await chmod(join(state, 'reviews'), 0o700);
  assert.equal((await readReviewRecord(state, reviewId)).status, 'running');
});

test('AUTO-31: leitura recusa arquivo de registro com permissões amplas (JS 420-421)', async (t) => {
  if (isRoot) { t.skip('uid 0 ignora permissões do arquivo'); return; }
  const state = await makeState();
  t.after(async () => rm(join(state, '..'), { recursive: true, force: true }));
  const path = await saveReviewRecord(state, initialRecord());
  await chmod(path, 0o644);
  await assert.rejects(
    readReviewRecord(state, reviewId),
    /Arquivo de review inválido ou com permissões amplas/,
  );
  await chmod(path, 0o600);
  assert.equal((await readReviewRecord(state, reviewId)).status, 'running');
});

test('AUTO-31: leitura recusa arquivo de registro com JSON inválido (JS 432-433)', async (t) => {
  const state = await makeState();
  t.after(async () => rm(join(state, '..'), { recursive: true, force: true }));
  const path = await saveReviewRecord(state, initialRecord());
  await writeFile(path, '{isto não é json', 'utf8');
  await assert.rejects(
    readReviewRecord(state, reviewId),
    /Arquivo de review contém JSON inválido/,
  );
});
