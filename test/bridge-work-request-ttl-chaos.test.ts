import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { readEventLedger } from '../src/event-ledger.js';
import { saveNewTaskPlan, type TaskPlan } from '../src/task-scheduler.js';
import {
  CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE,
  buildContextBridgeWorkRequest,
  buildContextBridgeWorkRequestPlan,
  contextBridgeWorkRequestFingerprint,
  createContextBridgeWorkRequest,
  createContextBridgeWorkRequestPlan,
  reviewContextBridgeWorkRequest,
} from '../src/context-bridge-work-request.js';

// Offline chaos/CLI suite for the deterministic local TTL of the persisted
// Context Bridge work requests (GUB-015, Frente 101, Camada 3 C3-4): the CLI
// must validate --ttl-seconds before touching any project state, persist the
// additive ttl/expires pair, emit a metadata-only ledger event without the
// title, replay the same window idempotently and fail closed on divergence;
// an expired request must refuse a NEW accepted review and a FIRST plan
// conversion in the CLI without mutating any byte of the local state while
// every read path stays healthy and read-only; tampered expiry fields in any
// persisted record (of the addressed pair or of a sibling pair) close the
// listing fail-closed and healthy bytes recover; and the replay of an already
// persisted plan link succeeds after expiry without re-evaluating or writing.

const PAIR = { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix' };
const TITLE = 'Pedido TTL CHAOS101 sentinela';
const CREATED = '2026-12-16T00:00:00.000Z';
const EXPIRES = '2026-12-16T01:00:00.000Z';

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

const PERMISSIONS = [
  'project.work_request.create', 'project.work_request.read', 'project.work_request.review',
  'project.work_request.plan', 'project.work_request.comment', 'project.work_request.comment.read',
  'project.work_request.review.read', 'project.work_request.plan.read',
];

interface Fixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
}

async function writeProjectFiles(root: string): Promise<void> {
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern',
    workspaces: [
      workspaceEntry('firmvs', 'FIRMVS ERP', 'GUBERN_WORKSPACE_FIRMVS'),
      workspaceEntry('dialogix', 'Dialogix', 'GUBERN_WORKSPACE_DIALOGIX'),
    ],
  }));
}

async function seedBareProject(t: test.TestContext): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-bridge-ttl-bare-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await writeProjectFiles(root);
  return {
    root,
    state: join(root, '.gubern'),
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') },
  };
}

async function seedProject(t: test.TestContext): Promise<Fixture> {
  const fixture = await seedBareProject(t);
  const state = fixture.state;
  await mkdir(state, { mode: 0o700 });
  const lines = ['version: 1', 'grants:'];
  for (const permission of PERMISSIONS) {
    lines.push('  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
      '    permission: ' + permission, '    status: approved');
    lines.push('  - consumer_workspace_id: dialogix', '    producer_workspace_id: firmvs',
      '    permission: ' + permission, '    status: approved');
  }
  await writeFile(join(state, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  return fixture;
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

async function run(fixture: Fixture, args: readonly string[]) {
  const invocation = capture(fixture.root, fixture.env);
  const code = await runCli([...args], invocation.io);
  return { code, ...invocation.output() };
}

const requestsArgs = ['bridge', 'requests', 'dialogix', '--workspace', 'firmvs', '--output', 'json'];
const requestArgs = (ttl: string) => ['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', TITLE, '--ttl-seconds', ttl, '--output', 'json'];

test('ttl CLI: request persists the window, the ledger carries ttl without the title, replay is idempotent and divergent ttl writes nothing', async (t) => {
  const fixture = await seedProject(t);
  const created = await run(fixture, requestArgs('3600'));
  assert.equal(created.code, 0, created.stderr);
  const record = JSON.parse(created.stdout) as Record<string, unknown>;
  assert.equal(record.request_created, true);
  assert.equal(record.ttl_seconds, 3600);
  assert.equal(
    Date.parse(record.expires_at as string) - Date.parse(record.created_at as string),
    3600 * 1000,
  );
  const expiresAt = record.expires_at as string;

  const ledger = await readEventLedger(fixture.state);
  const events = ledger.filter((entry) => entry.event.event_type === CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE);
  assert.equal(events.length, 1);
  const payload = events[0]!.event.payload;
  assert.equal(Object.hasOwn(payload, 'title'), false);
  assert.equal(payload.ttl_seconds, 3600);
  assert.equal(payload.expires_at, expiresAt);

  const replay = await run(fixture, requestArgs('3600'));
  assert.equal(replay.code, 0, replay.stderr);
  const replayRecord = JSON.parse(replay.stdout) as Record<string, unknown>;
  assert.equal(replayRecord.request_replayed, true);
  assert.equal(replayRecord.request_created, false);
  assert.equal(replayRecord.expires_at, expiresAt);
  assert.equal(replayRecord.created_at, record.created_at);

  const before = await snapshotTree(fixture.state);
  const divergent = await run(fixture, requestArgs('7200'));
  assert.equal(divergent.code, 1);
  assert.equal(divergent.stdout, '');
  assert.match(divergent.stderr, /TTL difere do registro já persistido/);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

test('ttl CLI: invalid --ttl-seconds values fail closed before any project state exists', async (t) => {
  const fixture = await seedBareProject(t);
  const before = await snapshotTree(fixture.root);
  for (const bad of ['0', '-1', 'abc', '1.5', '31536001']) {
    const rejected = await run(fixture, requestArgs(bad));
    assert.equal(rejected.code, 1, bad);
    assert.equal(rejected.stdout, '', bad);
    assert.match(rejected.stderr, /--ttl-seconds deve ser um número inteiro/, bad);
    assert.deepEqual(await snapshotTree(fixture.root), before, bad);
  }
  // The listing command still refuses the option it never accepted.
  const listing = await run(fixture, ['bridge', 'requests', 'dialogix', '--workspace', 'firmvs', '--ttl-seconds', '3600']);
  assert.equal(listing.code, 1);
  assert.equal(listing.stdout, '');
  assert.match(listing.stderr, /bridge requests aceita somente --config, --workspace e --output json/);
  assert.deepEqual(await snapshotTree(fixture.root), before);
});

test('ttl CLI: an expired request refuses a new accepted review without writing, and a rejected decision still records', async (t) => {
  const fixture = await seedProject(t);
  const created = await createContextBridgeWorkRequest(fixture.state, buildContextBridgeWorkRequest({
    ...PAIR, title: TITLE, created_at: '2020-01-01T00:00:00.000Z', ttl_seconds: 60,
  }));
  const requestId = created.record.request_id;

  const before = await snapshotTree(fixture.state);
  const accepted = await run(fixture, [
    'bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', requestId,
    '--decision', 'accepted', '--output', 'json',
  ]);
  assert.equal(accepted.code, 1);
  assert.equal(accepted.stdout, '');
  assert.match(accepted.stderr, /expirado/);
  assert.deepEqual(await snapshotTree(fixture.state), before);

  const rejected = await run(fixture, [
    'bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', requestId,
    '--decision', 'rejected', '--output', 'json',
  ]);
  assert.equal(rejected.code, 0, rejected.stderr);
  const record = JSON.parse(rejected.stdout) as Record<string, unknown>;
  assert.equal(record.decision, 'rejected');
  assert.equal(record.review_created, true);
});

test('ttl CLI: expiry blocks the first plan conversion fail-closed while every read path stays healthy and read-only', async (t) => {
  const fixture = await seedProject(t);
  const created = await createContextBridgeWorkRequest(fixture.state, buildContextBridgeWorkRequest({
    ...PAIR, title: TITLE, created_at: '2020-01-01T00:00:00.000Z', ttl_seconds: 3600,
  }));
  await reviewContextBridgeWorkRequest(fixture.state, {
    ...PAIR, request_id: created.record.request_id, decision: 'accepted', decided_at: '2020-01-01T00:30:00.000Z',
  });
  const requestId = created.record.request_id;

  const before = await snapshotTree(fixture.state);
  const planned = await run(fixture, [
    'bridge', 'request-plan', 'dialogix', '--workspace', 'firmvs', '--request', requestId,
    '--risk', 'L1', '--accept', 'Critério', '--output', 'json',
  ]);
  assert.equal(planned.code, 1);
  assert.equal(planned.stdout, '');
  assert.match(planned.stderr, /expirado/);
  assert.deepEqual(await snapshotTree(fixture.state), before);

  // The deterministic read-only classification keeps listing the expired
  // request with its window, without writing anything.
  const listed = await run(fixture, requestsArgs);
  assert.equal(listed.code, 0, listed.stderr);
  const listing = JSON.parse(listed.stdout) as {
    evaluated_at: string;
    requests: Array<Record<string, unknown>>;
  };
  assert.equal(typeof listing.evaluated_at, 'string');
  assert.equal(listing.requests.length, 1);
  assert.equal(listing.requests[0]!.expired, true);
  assert.equal(listing.requests[0]!.ttl_seconds, 3600);
  assert.equal(listing.requests[0]!.expires_at, '2020-01-01T01:00:00.000Z');
  assert.deepEqual(await snapshotTree(fixture.state), before);

  const decision = await run(fixture, [
    'bridge', 'request-decision', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--output', 'json',
  ]);
  assert.equal(decision.code, 0, decision.stderr);
  const decisionRecord = JSON.parse(decision.stdout) as { decision: { decision: string } | null };
  assert.equal(decisionRecord.decision?.decision, 'accepted');

  const link = await run(fixture, [
    'bridge', 'request-plan-link', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--output', 'json',
  ]);
  assert.equal(link.code, 0, link.stderr);
  assert.match(link.stdout, /null/);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

test('ttl CLI: a request inside a future window accepts and converts through the full happy path', async (t) => {
  const fixture = await seedProject(t);
  const created = await run(fixture, requestArgs('86400'));
  assert.equal(created.code, 0, created.stderr);
  const record = JSON.parse(created.stdout) as Record<string, unknown>;
  const requestId = record.request_id as string;
  assert.equal(record.ttl_seconds, 86400);

  const reviewed = await run(fixture, [
    'bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', requestId,
    '--decision', 'accepted', '--output', 'json',
  ]);
  assert.equal(reviewed.code, 0, reviewed.stderr);
  assert.equal((JSON.parse(reviewed.stdout) as Record<string, unknown>).review_created, true);

  const planned = await run(fixture, [
    'bridge', 'request-plan', 'dialogix', '--workspace', 'firmvs', '--request', requestId,
    '--risk', 'L1', '--accept', 'Critério', '--output', 'json',
  ]);
  assert.equal(planned.code, 0, planned.stderr);
  const plan = JSON.parse(planned.stdout) as Record<string, unknown>;
  assert.equal(plan.plan_created, true);
  assert.equal(plan.plan_replayed, false);
});

test('ttl CLI: tampered expiry fields in any persisted record close the listing fail-closed and healthy bytes recover', async (t) => {
  const fixture = await seedProject(t);
  const created = await createContextBridgeWorkRequest(fixture.state, buildContextBridgeWorkRequest({
    ...PAIR, title: TITLE, created_at: CREATED, ttl_seconds: 3600,
  }));
  // A sibling of the OTHER pair is also validated by the same listing.
  const sibling = await createContextBridgeWorkRequest(fixture.state, buildContextBridgeWorkRequest({
    consumer_workspace_id: 'dialogix', producer_workspace_id: 'firmvs',
    title: 'Pedido irmão TTL CHAOS101', created_at: CREATED, ttl_seconds: 3600,
  }));
  const path = join(fixture.state, 'bridge-work-requests', created.record.request_id + '.json');
  const original = await readFile(path, 'utf8');

  const mutations: Array<{ label: string; mutate: (record: Record<string, unknown>) => void }> = [
    { label: 'somente ttl_seconds', mutate: (record) => { delete record.expires_at; } },
    { label: 'somente expires_at', mutate: (record) => { delete record.ttl_seconds; } },
    { label: 'expires deslocado um segundo', mutate: (record) => { record.expires_at = '2026-12-16T01:00:01.000Z'; } },
    { label: 'ttl como string', mutate: (record) => { record.ttl_seconds = '3600'; } },
    { label: 'chave extra', mutate: (record) => { record.extra_chaos101 = 'EXTRA'; } },
  ];
  for (const chaosCase of mutations) {
    const tampered = JSON.parse(original) as Record<string, unknown>;
    chaosCase.mutate(tampered);
    await writeFile(path, JSON.stringify(tampered, null, 2) + '\n', { mode: 0o600 });
    const closed = await run(fixture, requestsArgs);
    assert.equal(closed.code, 1, chaosCase.label);
    assert.equal(closed.stdout, '', chaosCase.label);
    assert.match(closed.stderr, /work request do Context Bridge inválido/, chaosCase.label);
    await writeFile(path, original, { mode: 0o600 });
    const recovered = await run(fixture, requestsArgs);
    assert.equal(recovered.code, 0, recovered.stderr);
  }

  // A tampered sibling of the other pair closes the addressed listing too.
  const siblingPath = join(fixture.state, 'bridge-work-requests', sibling.record.request_id + '.json');
  const siblingOriginal = await readFile(siblingPath, 'utf8');
  const siblingTampered = JSON.parse(siblingOriginal) as Record<string, unknown>;
  siblingTampered.ttl_seconds = 7200;
  await writeFile(siblingPath, JSON.stringify(siblingTampered, null, 2) + '\n', { mode: 0o600 });
  const closedSibling = await run(fixture, requestsArgs);
  assert.equal(closedSibling.code, 1);
  assert.equal(closedSibling.stdout, '');
  assert.match(closedSibling.stderr, /work request do Context Bridge inválido/);
  await writeFile(siblingPath, siblingOriginal, { mode: 0o600 });
  assert.equal((await run(fixture, requestsArgs)).code, 0);
});

test('ttl CLI: replay of an already persisted plan link succeeds after expiry without re-evaluating or writing', async (t) => {
  const fixture = await seedProject(t);
  const created = await createContextBridgeWorkRequest(fixture.state, buildContextBridgeWorkRequest({
    ...PAIR, title: TITLE, created_at: '2020-01-01T00:00:00.000Z', ttl_seconds: 3600,
  }));
  const reviewed = await reviewContextBridgeWorkRequest(fixture.state, {
    ...PAIR, request_id: created.record.request_id, decision: 'accepted', decided_at: '2020-01-01T00:30:00.000Z',
  });
  const taskId = 'task_11111111-1111-4111-8111-111111111111';
  const plan: TaskPlan = {
    task_id: taskId,
    workspace_id: 'dialogix',
    objective: TITLE,
    status: 'draft',
    dependencies: [],
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['Critério'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 1800 },
    created_at: '2020-01-01T00:45:00.000Z',
    requested_by: 'local-user',
  };
  await saveNewTaskPlan(fixture.state, plan);
  const link = buildContextBridgeWorkRequestPlan({
    ...PAIR, request_id: created.record.request_id, task_id: taskId,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(created.record),
    review_fingerprint_sha256: reviewed.record.fingerprint_sha256,
    created_at: '2020-01-01T00:45:00.000Z',
  });
  await createContextBridgeWorkRequestPlan(fixture.state, link);

  const before = await snapshotTree(fixture.state);
  const replayed = await run(fixture, [
    'bridge', 'request-plan', 'dialogix', '--workspace', 'firmvs', '--request', created.record.request_id,
    '--risk', 'L1', '--accept', 'Critério', '--output', 'json',
  ]);
  assert.equal(replayed.code, 0, replayed.stderr);
  const result = JSON.parse(replayed.stdout) as Record<string, unknown>;
  assert.equal(result.plan_replayed, true);
  assert.equal(result.plan_created, false);
  assert.deepEqual(await snapshotTree(fixture.state), before);
});
