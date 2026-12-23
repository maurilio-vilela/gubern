import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import {
  buildContextBridgeWorkRequest,
  buildContextBridgeWorkRequestComment,
  buildContextBridgeWorkRequestPlan,
  buildContextBridgeWorkRequestReview,
  commentContextBridgeWorkRequest,
  contextBridgeWorkRequestFingerprint,
  createContextBridgeWorkRequest,
  createContextBridgeWorkRequestPlan,
  listContextBridgeWorkRequestComments,
  listContextBridgeWorkRequests,
  reviewContextBridgeWorkRequest,
  selectAcceptedContextBridgeWorkRequest,
  selectContextBridgeWorkRequestCommentsForPair,
  selectContextBridgeWorkRequestDecisionForPair,
  selectContextBridgeWorkRequestPlanLinkForPair,
} from '../src/context-bridge-work-request.js';

// Chaotic/offline recovery suite for the persisted Context Bridge work-request
// listings (GUB-015/GUB-017, Frente 72): every persisted record of the four
// private directories is validated by its listing before any selection, so a
// corrupted, truncated or cross-bound record — of the addressed request or of
// any other pair/request — must close every existing read fail-closed: exit
// non-zero, empty stdout and byte-identical local state. The healthy path
// stays readable and the pure selectors reject duplicate or divergent singular
// records instead of silently picking the first match. No new command,
// permission or capability is introduced here; this suite only proves the
// fail-closed behaviour of the readers that already exist. See docs/33.

const TS = '2026-12-16T01:00:00.000Z';
const TASK_ID = 'task_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TITLE_A = 'Pedido A CHAOS72 sentinela';
const TITLE_B = 'Pedido B CHAOS72 sentinela';
const TITLE_C = 'Pedido invertido CHAOS72 sentinela';
const COMMENT_A1 = 'Comentário A1 CHAOS72';
const COMMENT_A2 = 'Comentário A2 CHAOS72';
const COMMENT_B1 = 'Comentário B1 CHAOS72';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const workspaceEntry = (id: string, display: string, envName: string) => ({
  id, display_name: display, kind: 'software', root_path_env: envName,
  default_branch: 'main', context_sources: ['AGENTS.md'], policy: id + '-engineering',
  authority_domain: 'product_workspace', enabled: true,
});

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly requestA: string;
  readonly requestB: string;
  readonly requestC: string;
  readonly requestPathA: string;
  readonly requestPathB: string;
  readonly requestPathC: string;
  readonly reviewPathA: string;
  readonly planPathA: string;
  readonly commentPathA1: string;
  readonly commentPathA2: string;
  readonly commentPathB1: string;
  readonly fingerprintA: string;
  readonly reviewFingerprintA: string;
}

// Seeds one healthy project through the store APIs themselves: two requests of
// the firmvs->dialogix pair (A accepted with plan link and two comments, B
// rejected with one comment) and one inverted-pair request (C).
// One shared healthy fixture for the whole file (AUTO-43, pattern
// C9-22/AUTO-34/AUTO-42): every vector below restores the exact original
// bytes through assertChaosCloses — which re-proves the healthy read after
// each restore — and the two vectors that add/truncate files restore them
// explicitly, so the shared state is healthy at the start of every test.
// Re-seeding per subtest cost ~200-300 ms each in store transactions.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  const fixture = await sharedSeed?.catch(() => undefined);
  if (fixture) await rm(fixture.root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= seed();
  return sharedSeed;
}

async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-chaos-'));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern',
    workspaces: [
      workspaceEntry('firmvs', 'FIRMVS ERP', 'GUBERN_WORKSPACE_FIRMVS'),
      workspaceEntry('dialogix', 'Dialogix', 'GUBERN_WORKSPACE_DIALOGIX'),
    ],
  }));
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const permissions = [
    'project.work_request.create', 'project.work_request.read', 'project.work_request.review',
    'project.work_request.plan', 'project.work_request.comment', 'project.work_request.comment.read',
    'project.work_request.review.read', 'project.work_request.plan.read',
  ];
  const lines = ['version: 1', 'grants:'];
  for (const permission of permissions) {
    lines.push('  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
      '    permission: ' + permission, '    status: approved');
    lines.push('  - consumer_workspace_id: dialogix', '    producer_workspace_id: firmvs',
      '    permission: ' + permission, '    status: approved');
  }
  await writeFile(join(state, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });

  const pair = { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix' };
  const createdA = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...pair, title: TITLE_A, created_at: TS,
  }));
  const createdB = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    ...pair, title: TITLE_B, created_at: TS,
  }));
  const createdC = await createContextBridgeWorkRequest(state, buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs', title: TITLE_C, created_at: TS,
  }));
  const reviewA = await reviewContextBridgeWorkRequest(state, {
    ...pair, request_id: createdA.record.request_id, decision: 'accepted', decided_at: TS,
  });
  await reviewContextBridgeWorkRequest(state, {
    ...pair, request_id: createdB.record.request_id, decision: 'rejected', decided_at: TS,
  });
  const linkA = buildContextBridgeWorkRequestPlan({
    ...pair,
    request_id: createdA.record.request_id,
    task_id: TASK_ID,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(createdA.record),
    review_fingerprint_sha256: reviewA.record.fingerprint_sha256,
    created_at: TS,
  });
  await createContextBridgeWorkRequestPlan(state, linkA);
  const commentA1 = await commentContextBridgeWorkRequest(state, {
    ...pair, request_id: createdA.record.request_id, comment: COMMENT_A1, commented_at: TS,
  });
  const commentA2 = await commentContextBridgeWorkRequest(state, {
    ...pair, request_id: createdA.record.request_id, comment: COMMENT_A2, commented_at: TS,
  });
  const commentB1 = await commentContextBridgeWorkRequest(state, {
    ...pair, request_id: createdB.record.request_id, comment: COMMENT_B1, commented_at: TS,
  });

  return {
    root,
    state,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot },
    requestA: createdA.record.request_id,
    requestB: createdB.record.request_id,
    requestC: createdC.record.request_id,
    requestPathA: join(state, 'bridge-work-requests', createdA.record.request_id + '.json'),
    requestPathB: join(state, 'bridge-work-requests', createdB.record.request_id + '.json'),
    requestPathC: join(state, 'bridge-work-requests', createdC.record.request_id + '.json'),
    reviewPathA: join(state, 'bridge-work-request-reviews', createdA.record.request_id + '.json'),
    planPathA: join(state, 'bridge-work-request-plans', createdA.record.request_id + '.json'),
    commentPathA1: join(state, 'bridge-work-request-comments', 'comment-' + commentA1.record.comment_id + '.json'),
    commentPathA2: join(state, 'bridge-work-request-comments', 'comment-' + commentA2.record.comment_id + '.json'),
    commentPathB1: join(state, 'bridge-work-request-comments', 'comment-' + commentB1.record.comment_id + '.json'),
    fingerprintA: contextBridgeWorkRequestFingerprint(createdA.record),
    reviewFingerprintA: reviewA.record.fingerprint_sha256,
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.set(relative(directory, path), await readFile(path, 'utf8'));
      else files.set(relative(directory, path), '<non-regular>');
    }
  };
  await walk(directory);
  return files;
}

async function readCommand(fixture: ChaosFixture, args: string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(args, run.io);
  return { run, code };
}

const requestsArgs = ['bridge', 'requests', 'dialogix', '--workspace', 'firmvs', '--output', 'json'];
const commentsArgs = (requestId: string) => ['bridge', 'request-comments', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--output', 'json'];
const decisionArgs = (requestId: string) => ['bridge', 'request-decision', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--output', 'json'];
const planLinkArgs = (requestId: string) => ['bridge', 'request-plan-link', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--output', 'json'];

// Runs the healthy read, applies the corruption, proves the closed failure
// (non-zero exit, empty stdout, byte-identical state, no sentinel leakage),
// restores the original bytes and proves the healthy path again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  args: string[],
  healthySentinel: string,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
  forbiddenSentinels: string[] = [],
): Promise<void> {
  const healthy = await readCommand(fixture, args);
  assert.equal(healthy.code, 0, healthy.run.output().stderr);
  assert.match(healthy.run.output().stdout, new RegExp(healthySentinel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  const closed = await readCommand(fixture, args);
  assert.equal(closed.code, 1);
  assert.equal(closed.run.output().stdout, '');
  assert.notEqual(closed.run.output().stderr, '');
  for (const sentinel of forbiddenSentinels) {
    assert.equal(closed.run.output().stdout.includes(sentinel), false);
    assert.equal(closed.run.output().stderr.includes(sentinel), false);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  const again = await readCommand(fixture, args);
  assert.equal(again.code, 0, again.run.output().stderr);
  assert.match(again.run.output().stdout, new RegExp(healthySentinel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

function flipHex(value: string): string {
  return (value[0] === '0' ? '1' : '0') + value.slice(1);
}

test('chaos control: every healthy read succeeds, stays read-only and isolates pairs', async (t) => {
  const fixture = await sharedFixture();
  const before = await snapshotTree(fixture.state);

  const listed = await readCommand(fixture, requestsArgs);
  assert.equal(listed.code, 0, listed.run.output().stderr);
  const parsed = JSON.parse(listed.run.output().stdout) as { request_count: number; requests: Array<{ title: string }> };
  assert.equal(parsed.request_count, 2);
  assert.deepEqual(parsed.requests.map((record) => record.title).sort(), [TITLE_A, TITLE_B].sort());
  assert.equal(listed.run.output().stdout.includes(TITLE_C), false);

  const inverted = await readCommand(fixture, ['bridge', 'requests', 'firmvs', '--workspace', 'dialogix', '--output', 'json']);
  assert.equal(inverted.code, 0, inverted.run.output().stderr);
  assert.match(inverted.run.output().stdout, new RegExp(TITLE_C.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(inverted.run.output().stdout.includes(TITLE_A), false);

  const comments = await readCommand(fixture, commentsArgs(fixture.requestA));
  assert.equal(comments.code, 0, comments.run.output().stderr);
  assert.match(comments.run.output().stdout, /Comentário A1 CHAOS72/);
  assert.match(comments.run.output().stdout, /Comentário A2 CHAOS72/);
  assert.equal(comments.run.output().stdout.includes(COMMENT_B1), false);

  const decision = await readCommand(fixture, decisionArgs(fixture.requestA));
  assert.equal(decision.code, 0, decision.run.output().stderr);
  assert.match(decision.run.output().stdout, /accepted/);

  const planLink = await readCommand(fixture, planLinkArgs(fixture.requestA));
  assert.equal(planLink.code, 0, planLink.run.output().stderr);
  assert.match(planLink.run.output().stdout, new RegExp(TASK_ID.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  assert.deepEqual(await snapshotTree(fixture.state), before);
  assert.deepEqual(await readdir(join(fixture.root, 'dialogix')), []);
});

test('chaos: malformed work-request files close the listing before any output', async (t) => {
  const cases: Array<{ name: string; mutate: (original: string) => string }> = [
    {
      name: 'JSON truncado pela metade',
      mutate: (original) => original.slice(0, Math.floor(original.length / 2)),
    },
    {
      name: 'arquivo vazio',
      mutate: () => '',
    },
    {
      name: 'JSON válido mas não-objeto',
      mutate: () => '[1, 2, 3]\n',
    },
    {
      name: 'campo obrigatório removido',
      mutate: (original) => {
        const record = JSON.parse(original) as Record<string, unknown>;
        delete record.title_length;
        return JSON.stringify(record, null, 2) + '\n';
      },
    },
    {
      name: 'campo extra',
      mutate: (original) => {
        const record = JSON.parse(original) as Record<string, unknown>;
        record.sentinel_extra = 'EXTRA72';
        return JSON.stringify(record, null, 2) + '\n';
      },
    },
    {
      name: 'fingerprint adulterado',
      mutate: (original) => {
        const record = JSON.parse(original) as Record<string, unknown>;
        record.fingerprint_sha256 = flipHex(record.fingerprint_sha256 as string);
        return JSON.stringify(record, null, 2) + '\n';
      },
    },
    {
      name: 'título adulterado sem recalcular vínculo',
      mutate: (original) => {
        const record = JSON.parse(original) as Record<string, unknown>;
        record.title = 'Título adulterado CHAOS72';
        return JSON.stringify(record, null, 2) + '\n';
      },
    },
  ];
  for (const chaosCase of cases) {
    await t.test(chaosCase.name, async (t2) => {
      const fixture = await sharedFixture();
      const original = await readFile(fixture.requestPathA, 'utf8');
      await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
        await writeFile(fixture.requestPathA, chaosCase.mutate(original), { mode: 0o600 });
        await assert.rejects(listContextBridgeWorkRequests(fixture.state));
        return async () => { await writeFile(fixture.requestPathA, original, { mode: 0o600 }); };
      }, [TITLE_B]);
    });
  }
});

test('chaos: swapping two request filenames breaks the id binding and closes', async (t) => {
  const fixture = await sharedFixture();
  const originalA = await readFile(fixture.requestPathA, 'utf8');
  const originalB = await readFile(fixture.requestPathB, 'utf8');
  await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
    await writeFile(fixture.requestPathA, originalB, { mode: 0o600 });
    await writeFile(fixture.requestPathB, originalA, { mode: 0o600 });
    return async () => {
      await writeFile(fixture.requestPathA, originalA, { mode: 0o600 });
      await writeFile(fixture.requestPathB, originalB, { mode: 0o600 });
    };
  });
});

test('chaos: residual temporary and stray files are never exposed as records', async (t) => {
  const fixture = await sharedFixture();
  const fake = buildContextBridgeWorkRequest({
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
    title: 'Registro fantasma CHAOS72', created_at: TS,
  });
  const directory = join(fixture.state, 'bridge-work-requests');
  const temporary = join(directory, '.' + fake.request_id + '.11111111-1111-4111-8111-111111111111.tmp');
  const stray = join(directory, 'rascunho.json');
  await writeFile(temporary, JSON.stringify(fake, null, 2) + '\n', { mode: 0o600 });
  await writeFile(stray, JSON.stringify({ sentinel: 'STRAY72' }) + '\n', { mode: 0o600 });

  const listed = await readCommand(fixture, requestsArgs);
  assert.equal(listed.code, 0, listed.run.output().stderr);
  assert.equal(listed.run.output().stdout.includes('Registro fantasma CHAOS72'), false);
  assert.equal(listed.run.output().stdout.includes('STRAY72'), false);
  assert.equal(listed.run.output().stdout.includes(fake.request_id), false);
  const parsed = JSON.parse(listed.run.output().stdout) as { request_count: number };
  assert.equal(parsed.request_count, 2);
  assert.deepEqual(
    (await listContextBridgeWorkRequests(fixture.state)).map((record) => record.request_id).sort(),
    [fixture.requestA, fixture.requestB, fixture.requestC].sort(),
  );
  await rm(temporary);
  await rm(stray);
});

test('chaos: symlink, wide permissions and hardlink record files close the listing', async (t) => {
  await t.test('arquivo substituído por symlink', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.requestPathA, 'utf8');
    const outside = join(fixture.root, 'outside.json');
    await writeFile(outside, original, { mode: 0o600 });
    await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
      await rm(fixture.requestPathA);
      await symlink(outside, fixture.requestPathA);
      return async () => {
        await rm(fixture.requestPathA);
        await writeFile(fixture.requestPathA, original, { mode: 0o600 });
      };
    });
  });

  await t.test('arquivo com permissões amplas', async (t2) => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
      await chmod(fixture.requestPathA, 0o644);
      return async () => { await chmod(fixture.requestPathA, 0o600); };
    });
  });

  await t.test('diretório de registros com permissões amplas', async (t2) => {
    const fixture = await sharedFixture();
    const directory = join(fixture.state, 'bridge-work-requests');
    await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
      await chmod(directory, 0o755);
      return async () => { await chmod(directory, 0o700); };
    });
  });

  await t.test('segundo nome por hardlink para o mesmo inode', async (t2) => {
    const fixture = await sharedFixture();
    const twin = join(fixture.state, 'bridge-work-requests', 'f'.repeat(64) + '.json');
    await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
      await link(fixture.requestPathA, twin);
      return async () => { await rm(twin); };
    });
  });
});

test('chaos: tampering an other-pair record closes the addressed listing', async (t) => {
  const fixture = await sharedFixture();
  const original = await readFile(fixture.requestPathC, 'utf8');
  const tampered = JSON.parse(original) as Record<string, unknown>;
  tampered.fingerprint_sha256 = flipHex(tampered.fingerprint_sha256 as string);
  await assertChaosCloses(fixture, requestsArgs, TITLE_A, async () => {
    await writeJson(fixture.requestPathC, tampered);
    return async () => { await writeFile(fixture.requestPathC, original, { mode: 0o600 }); };
  }, [TITLE_C, TITLE_B]);
});

test('chaos: comment chain corruption closes the comments read', async (t) => {
  await t.test('elo removido deixa sequência com lacuna', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.commentPathA1, 'utf8');
    await assertChaosCloses(fixture, commentsArgs(fixture.requestA), COMMENT_A1, async () => {
      await rm(fixture.commentPathA1);
      await assert.rejects(listContextBridgeWorkRequestComments(fixture.state));
      return async () => { await writeFile(fixture.commentPathA1, original, { mode: 0o600 }); };
    }, [COMMENT_B1]);
  });

  await t.test('campo extra no comentário de outro pedido fecha a listagem inteira', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.commentPathB1, 'utf8');
    const tampered = JSON.parse(original) as Record<string, unknown>;
    tampered.sentinel_extra = 'EXTRA72';
    await assertChaosCloses(fixture, commentsArgs(fixture.requestA), COMMENT_A1, async () => {
      await writeJson(fixture.commentPathB1, tampered);
      return async () => { await writeFile(fixture.commentPathB1, original, { mode: 0o600 }); };
    }, [COMMENT_B1]);
  });

  await t.test('comentário truncado', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.commentPathA2, 'utf8');
    await assertChaosCloses(fixture, commentsArgs(fixture.requestA), COMMENT_A1, async () => {
      await writeFile(fixture.commentPathA2, original.slice(0, 40), { mode: 0o600 });
      return async () => { await writeFile(fixture.commentPathA2, original, { mode: 0o600 }); };
    });
  });

  await t.test('comentário do pedido A vinculado ao fingerprint do pedido B', async (t2) => {
    const fixture = await sharedFixture();
    const cross = buildContextBridgeWorkRequestComment({
      consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
      request_id: fixture.requestA, sequence: 3, comment: 'Comentário cruzado CHAOS72',
      request_fingerprint_sha256: 'b'.repeat(64), commented_at: TS,
    });
    const path = join(fixture.state, 'bridge-work-request-comments', 'comment-' + cross.comment_id + '.json');
    await assertChaosCloses(fixture, commentsArgs(fixture.requestA), COMMENT_A1, async () => {
      await writeJson(path, cross);
      return async () => { await rm(path); };
    }, ['Comentário cruzado CHAOS72', COMMENT_B1]);
  });
});

test('chaos: divergent or other-pair decisions close the decision read', async (t) => {
  await t.test('decisão com fingerprint de outro pedido', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.reviewPathA, 'utf8');
    const divergent = buildContextBridgeWorkRequestReview({
      consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
      request_id: fixture.requestA, decision: 'accepted',
      request_fingerprint_sha256: 'b'.repeat(64), decided_at: TS,
    });
    await assertChaosCloses(fixture, decisionArgs(fixture.requestA), 'accepted', async () => {
      await writeJson(fixture.reviewPathA, divergent);
      return async () => { await writeFile(fixture.reviewPathA, original, { mode: 0o600 }); };
    });
  });

  await t.test('decisão do mesmo pedido sob o par invertido', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.reviewPathA, 'utf8');
    const inverted = buildContextBridgeWorkRequestReview({
      consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs',
      request_id: fixture.requestA, decision: 'accepted',
      request_fingerprint_sha256: fixture.fingerprintA, decided_at: TS,
    });
    await assertChaosCloses(fixture, decisionArgs(fixture.requestA), 'accepted', async () => {
      await writeJson(fixture.reviewPathA, inverted);
      return async () => { await writeFile(fixture.reviewPathA, original, { mode: 0o600 }); };
    });
  });

  await t.test('decisão truncada', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.reviewPathA, 'utf8');
    await assertChaosCloses(fixture, decisionArgs(fixture.requestA), 'accepted', async () => {
      await writeFile(fixture.reviewPathA, original.slice(0, 30), { mode: 0o600 });
      return async () => { await writeFile(fixture.reviewPathA, original, { mode: 0o600 }); };
    });
  });
});

test('chaos: divergent plan links close the plan-link read', async (t) => {
  await t.test('vínculo do pedido rejeitado B', async (t2) => {
    const fixture = await sharedFixture();
    const healthyB = await readCommand(fixture, planLinkArgs(fixture.requestB));
    assert.equal(healthyB.code, 0, healthyB.run.output().stderr);
    assert.match(healthyB.run.output().stdout, /null/);
    const requests = await listContextBridgeWorkRequests(fixture.state);
    const requestB = requests.find((record) => record.request_id === fixture.requestB)!;
    const reviews = await readFile(fixture.reviewPathA, 'utf8');
    assert.equal(reviews.includes(fixture.requestB), false);
    // The builder binds the link to B's own rejected decision fingerprint,
    // recomputed here from the persisted rejection through a fresh review
    // projection with identical decision fields.
    const rejectedB = buildContextBridgeWorkRequestReview({
      consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
      request_id: fixture.requestB, decision: 'rejected',
      request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(requestB), decided_at: TS,
    });
    const linkB = buildContextBridgeWorkRequestPlan({
      consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
      request_id: fixture.requestB, task_id: TASK_ID,
      request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(requestB),
      review_fingerprint_sha256: rejectedB.fingerprint_sha256,
      created_at: TS,
    });
    const path = join(fixture.state, 'bridge-work-request-plans', fixture.requestB + '.json');
    await assertChaosCloses(fixture, planLinkArgs(fixture.requestB), 'null', async () => {
      await writeJson(path, linkB);
      return async () => { await rm(path); };
    }, [TASK_ID]);
  });

  await t.test('vínculo de A com fingerprint de outra decisão', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.planPathA, 'utf8');
    const cross = buildContextBridgeWorkRequestPlan({
      consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix',
      request_id: fixture.requestA, task_id: TASK_ID,
      request_fingerprint_sha256: fixture.fingerprintA,
      review_fingerprint_sha256: 'c'.repeat(64), created_at: TS,
    });
    await assertChaosCloses(fixture, planLinkArgs(fixture.requestA), TASK_ID, async () => {
      await writeJson(fixture.planPathA, cross);
      return async () => { await writeFile(fixture.planPathA, original, { mode: 0o600 }); };
    });
  });

  await t.test('vínculo truncado', async (t2) => {
    const fixture = await sharedFixture();
    const original = await readFile(fixture.planPathA, 'utf8');
    await assertChaosCloses(fixture, planLinkArgs(fixture.requestA), TASK_ID, async () => {
      await writeFile(fixture.planPathA, original.slice(0, 30), { mode: 0o600 });
      return async () => { await writeFile(fixture.planPathA, original, { mode: 0o600 }); };
    });
  });
});

test('chaos: pure selectors reject duplicate or cross-bound singular records', () => {
  const pair = { consumer_workspace_id: 'mundo-das-dunas', producer_workspace_id: 'dialogix' };
  const request = buildContextBridgeWorkRequest({ ...pair, title: 'Pedido puro CHAOS72', created_at: TS });
  const fingerprint = contextBridgeWorkRequestFingerprint(request);
  const accepted = buildContextBridgeWorkRequestReview({
    ...pair, request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: fingerprint, decided_at: TS,
  });
  const rejected = buildContextBridgeWorkRequestReview({
    ...pair, request_id: request.request_id, decision: 'rejected',
    request_fingerprint_sha256: fingerprint, decided_at: TS,
  });
  const otherPairAccepted = buildContextBridgeWorkRequestReview({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'mundo-das-dunas',
    request_id: request.request_id, decision: 'accepted',
    request_fingerprint_sha256: fingerprint, decided_at: TS,
  });

  // A duplicated singular decision is ambiguous state, never "first wins":
  // neither an accepted+rejected pair nor a same-pair review shadowed by an
  // other-pair one may silently authorize planning.
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [accepted, rejected], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [rejected, accepted], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [accepted, accepted], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [otherPairAccepted, accepted], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [otherPairAccepted], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /sem decisão aceita/);
  assert.throws(() => selectAcceptedContextBridgeWorkRequest(
    [request], [rejected], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /sem decisão aceita/);

  assert.throws(() => selectContextBridgeWorkRequestDecisionForPair(
    [request], [accepted, rejected], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
  assert.throws(() => selectContextBridgeWorkRequestDecisionForPair(
    [request], [accepted, accepted], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);

  const link = buildContextBridgeWorkRequestPlan({
    ...pair, request_id: request.request_id, task_id: TASK_ID,
    request_fingerprint_sha256: fingerprint, review_fingerprint_sha256: accepted.fingerprint_sha256,
    created_at: TS,
  });
  assert.throws(() => selectContextBridgeWorkRequestPlanLinkForPair(
    [request], [accepted], [link, link], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);

  const comment1 = buildContextBridgeWorkRequestComment({
    ...pair, request_id: request.request_id, sequence: 1, comment: 'Um CHAOS72',
    request_fingerprint_sha256: fingerprint, commented_at: TS,
  });
  const crossComment = buildContextBridgeWorkRequestComment({
    ...pair, request_id: request.request_id, sequence: 2, comment: 'Dois CHAOS72',
    request_fingerprint_sha256: 'd'.repeat(64), commented_at: TS,
  });
  assert.throws(() => selectContextBridgeWorkRequestCommentsForPair(
    [request], [comment1, comment1], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ));
  assert.throws(() => selectContextBridgeWorkRequestCommentsForPair(
    [request], [comment1, crossComment], pair.consumer_workspace_id, pair.producer_workspace_id, request.request_id,
  ), /divergente/);
});

test('chaos: directory listing helpers stay private after a closed read', async (t) => {
  const fixture = await sharedFixture();
  const original = await readFile(fixture.requestPathB, 'utf8');
  await writeFile(fixture.requestPathB, original.slice(0, 20), { mode: 0o600 });
  const closed = await readCommand(fixture, requestsArgs);
  assert.equal(closed.code, 1);
  assert.equal(closed.run.output().stdout, '');
  for (const directory of ['bridge-work-requests', 'bridge-work-request-reviews', 'bridge-work-request-plans', 'bridge-work-request-comments']) {
    assert.equal((await stat(join(fixture.state, directory))).mode & 0o077, 0, directory);
    for (const name of await readdir(join(fixture.state, directory))) {
      assert.equal((await stat(join(fixture.state, directory, name))).mode & 0o077, 0, directory + '/' + name);
    }
  }
  await writeFile(fixture.requestPathB, original, { mode: 0o600 });
});
