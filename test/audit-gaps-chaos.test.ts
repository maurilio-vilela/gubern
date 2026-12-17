import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { evaluateAuditGaps } from '../src/audit-gaps.js';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import type { LedgerRecord } from '../src/event-ledger.js';
import type { RuntimeSessionRecord } from '../src/runtime-session.js';
import type { TaskPlan } from '../src/task-scheduler.js';

// Offline chaos suite for the audit-gaps diagnostic over forged ledger
// records (GUB-017, Camada 6 C6-02). The persisted-ledger corruption layer
// (truncated/forged/tampered chain closing every reader, including
// `ledger gaps`) is already proven by test/event-ledger-chaos.test.ts, and
// corrupt persisted sessions by test/runtime-session-chaos.test.ts; here
// only the gaps evaluator's own surface is probed: forged in-memory events
// without usable identity, duplicate divergent artifacts, and structurally
// impossible entries, which must never surface a raw runtime error, never
// write, and keep findings stable and metadata-only.

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const UNKNOWN_TASK = 'task_99999999-9999-4999-8999-999999999999';
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UNKNOWN_SESSION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CANARY = 'CANARY-C6-02-PAYLOAD';
const INVALID_INPUT = /Entradas inválidas para o diagnóstico de lacunas de auditoria\./;

function plan(overrides: Partial<TaskPlan> = {}): TaskPlan {
  return {
    task_id: TASK,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'legacy objective ' + CANARY,
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['criterion'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    created_at: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function record(sequence: number, event: Record<string, unknown>): LedgerRecord {
  return {
    sequence,
    previous_hash: sequence === 1 ? null : 'hash-' + String(sequence - 1),
    record_hash: 'hash-' + String(sequence),
    event: {
      event_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee' + String(sequence),
      event_type: 'task.plan.created',
      occurred_at: '2026-12-15T10:00:00.000Z',
      recorded_at: '2026-12-15T10:00:00.000Z',
      source: 'gubern-cli',
      actor: { type: 'cli', id: 'test' },
      payload: {},
      correlation_id: TASK,
      workspace_id: 'firmvs',
      ...event,
    },
  } as unknown as LedgerRecord;
}

function started(sequence: number, payload: unknown, extra: Record<string, unknown> = {}): LedgerRecord {
  return record(sequence, {
    event_type: 'task.runtime.session.started',
    payload,
    ...extra,
  });
}

function session(overrides: Record<string, unknown> = {}): RuntimeSessionRecord {
  return {
    protocol: 'gubern.runtime.v1',
    schema_version: 2,
    session_id: SESSION,
    task_id: TASK,
    workspace_id: 'firmvs',
    profile_id: 'profile',
    command_sha256: 'a'.repeat(64),
    started_at: '2026-12-15T11:00:00.000Z',
    dispatch_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    request_sha256: 'b'.repeat(64),
    limits: {
      timeout_seconds: 60, cpu_seconds: 60, memory_mb: 512, process_limit: 64,
      file_size_mb: 16, max_output_bytes: 65536,
    },
    status: 'running',
    ...overrides,
  } as unknown as RuntimeSessionRecord;
}

function assertStableInvalidInput(run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error instanceof TypeError, false, 'erro cru de runtime vazou: ' + String(error));
    assert.match(error.message, INVALID_INPUT);
    assert.equal(error.message.includes('Cannot read'), false);
    return true;
  });
}

test('audit gaps chaos: structurally impossible entries fail closed with a stable error, never a raw TypeError', () => {
  const cases: Record<string, () => unknown> = {
    'null input': () => evaluateAuditGaps(null as never),
    'null plans': () => evaluateAuditGaps({ plans: null, records: [], sessions: [] } as never),
    'null records': () => evaluateAuditGaps({ plans: [], records: null, sessions: [] } as never),
    'null sessions': () => evaluateAuditGaps({ plans: [], records: [], sessions: null } as never),
    'null plan entry': () => evaluateAuditGaps({ plans: [null], records: [], sessions: [] } as never),
    'null session entry': () => evaluateAuditGaps({ plans: [], records: [], sessions: [null] } as never),
    'null record entry': () => evaluateAuditGaps({ plans: [], records: [null], sessions: [] } as never),
    'record without event': () => evaluateAuditGaps({
      plans: [], records: [{ sequence: 1, previous_hash: null, record_hash: 'h' }], sessions: [],
    } as never),
    'record with null event': () => evaluateAuditGaps({
      plans: [],
      records: [{ sequence: 1, previous_hash: null, record_hash: 'h', event: null }],
      sessions: [],
    } as never),
  };
  for (const [name, run] of Object.entries(cases)) {
    assertStableInvalidInput(run);
    void name;
  }
});

test('audit gaps chaos: forged started events without a usable session_id are findings without identity', () => {
  for (const payload of [{}, { session_id: '' }, { session_id: 42 }, null, undefined, 'junk']) {
    const report = evaluateAuditGaps({
      plans: [],
      records: [started(1, payload)],
      sessions: [],
    });
    assert.deepEqual(report.gaps, [{
      code: 'start_event_without_session',
      workspace_id: 'firmvs',
      task_id: TASK,
      sources: ['ledger', 'session'],
    }], 'payload=' + JSON.stringify(payload));
    assert.equal('session_id' in report.gaps[0]!, false);
  }

  // Without workspace/correlation either, the finding carries only the
  // session identity it could read and no workspace count.
  const bare = evaluateAuditGaps({
    plans: [],
    records: [started(7, { session_id: UNKNOWN_SESSION }, { workspace_id: undefined, correlation_id: undefined })],
    sessions: [],
  });
  assert.deepEqual(bare.gaps, [{
    code: 'start_event_without_session',
    session_id: UNKNOWN_SESSION,
    sources: ['ledger', 'session'],
  }]);
  assert.deepEqual(bare.counts_by_workspace, {});
});

test('audit gaps chaos: forged creation events without a usable correlation are deduped by sequence', () => {
  for (const correlation of [undefined, null, '', 123]) {
    const report = evaluateAuditGaps({
      plans: [],
      records: [record(3, { correlation_id: correlation })],
      sessions: [],
    });
    assert.deepEqual(report.gaps, [{
      code: 'creation_event_without_plan',
      workspace_id: 'firmvs',
      sources: ['ledger', 'plan'],
    }], 'correlation=' + JSON.stringify(correlation));
  }

  const twoSequences = evaluateAuditGaps({
    plans: [],
    records: [record(1, { correlation_id: undefined }), record(2, { correlation_id: undefined })],
    sessions: [],
  });
  assert.equal(twoSequences.total_gaps, 2);
  assert.deepEqual(twoSequences.counts_by_code, { creation_event_without_plan: 2 });

  const sameSequence = evaluateAuditGaps({
    plans: [],
    records: [record(1, { correlation_id: undefined }), record(1, { correlation_id: undefined })],
    sessions: [],
  });
  assert.equal(sameSequence.total_gaps, 1);
});

test('audit gaps chaos: duplicate artifacts resolve first-wins deterministically, counts still include every entry', () => {
  const creationFirmvs = record(1, { correlation_id: TASK, workspace_id: 'firmvs' });
  const creationEvil = record(2, { correlation_id: TASK, workspace_id: 'evil' });

  // The earliest creation event in the array decides the workspace check.
  const firstMatches = evaluateAuditGaps({
    plans: [plan()], records: [creationFirmvs, creationEvil], sessions: [],
  });
  assert.equal(firstMatches.total_gaps, 0);
  const firstMismatches = evaluateAuditGaps({
    plans: [plan()], records: [creationEvil, creationFirmvs], sessions: [],
  });
  assert.deepEqual(firstMismatches.gaps.map((gap) => gap.code), ['creation_event_workspace_mismatch']);

  // A duplicated plan id keeps the first plan; the duplicate is still counted.
  const duplicatePlan = evaluateAuditGaps({
    plans: [plan(), plan({ workspace_id: 'evil' })],
    records: [creationFirmvs],
    sessions: [],
  });
  assert.equal(duplicatePlan.plans_checked, 2);
  assert.equal(duplicatePlan.total_gaps, 0);

  // A duplicated session id keeps the first record: a leading v1 exempts
  // the pair, a leading v2 does not.
  const v1First = evaluateAuditGaps({
    plans: [plan()],
    records: [creationFirmvs],
    sessions: [session({ schema_version: 1 }), session({ schema_version: 2 })],
  });
  assert.equal(v1First.sessions_checked, 2);
  assert.equal(v1First.total_gaps, 0);
  const v2First = evaluateAuditGaps({
    plans: [plan()],
    records: [creationFirmvs],
    sessions: [session({ schema_version: 2 }), session({ schema_version: 1 })],
  });
  assert.deepEqual(v2First.gaps.map((gap) => gap.code), ['session_missing_start_event']);
});

test('audit gaps chaos: only the exact audited event types satisfy a plan or a session', () => {
  // A started-shaped payload on another event type does not cover the session.
  const accepted = evaluateAuditGaps({
    plans: [plan()],
    records: [
      record(1, { correlation_id: TASK, workspace_id: 'firmvs' }),
      record(2, {
        event_type: 'task.plan.accepted', correlation_id: TASK, workspace_id: 'firmvs',
        payload: { session_id: SESSION },
      }),
    ],
    sessions: [session()],
  });
  assert.deepEqual(accepted.gaps.map((gap) => gap.code), ['session_missing_start_event']);

  // Event-type matching is exact; a case variant is just another event.
  const uppercase = evaluateAuditGaps({
    plans: [plan()],
    records: [record(1, { event_type: 'Task.Plan.Created', correlation_id: TASK, workspace_id: 'firmvs' })],
    sessions: [],
  });
  assert.deepEqual(uppercase.gaps.map((gap) => gap.code), ['plan_missing_creation_event']);
});

test('audit gaps chaos: forged payload content never leaks and the workspace filter drops workspace-less findings', () => {
  const report = evaluateAuditGaps({
    plans: [plan()],
    records: [
      record(1, { correlation_id: UNKNOWN_TASK, workspace_id: 'firmvs', payload: { detail: CANARY } }),
      started(2, { session_id: UNKNOWN_SESSION, secret_canary: CANARY }),
      record(3, { correlation_id: undefined, workspace_id: undefined }),
    ],
    sessions: [],
  });
  const rendered = JSON.stringify(report);
  assert.equal(rendered.includes(CANARY), false);
  assert.equal(rendered.includes('legacy objective'), false);
  // plan_missing_creation_event (firmvs) + the two orphan events (firmvs)
  // + the workspace-less creation: four findings, three counted by workspace.
  assert.equal(report.total_gaps, 4);
  assert.deepEqual(report.counts_by_workspace, { firmvs: 3 });

  const filtered = evaluateAuditGaps({
    plans: [],
    records: [record(1, { correlation_id: undefined, workspace_id: undefined })],
    sessions: [],
    workspaceId: 'firmvs',
  });
  assert.equal(filtered.workspace_filter, 'firmvs');
  assert.equal(filtered.events_checked, 1);
  assert.equal(filtered.total_gaps, 0);
  assert.deepEqual(filtered.counts_by_workspace, {});
});

test('audit gaps chaos: findings are stable under input reversal, inputs are not mutated, and dedupe scales', () => {
  const input = {
    plans: [plan(), plan({
      task_id: UNKNOWN_TASK, workspace_id: 'dialogix', objective: 'other ' + CANARY,
    })],
    records: [
      record(1, { correlation_id: TASK, workspace_id: 'firmvs' }),
      started(2, { session_id: UNKNOWN_SESSION }),
      record(3, { correlation_id: UNKNOWN_TASK, workspace_id: 'dialogix' }),
    ],
    sessions: [session(), session({ session_id: UNKNOWN_SESSION, task_id: UNKNOWN_TASK, workspace_id: 'dialogix' })],
  };
  const snapshot = JSON.stringify(input);
  const forward = evaluateAuditGaps(input);
  const reversed = evaluateAuditGaps({
    plans: [...input.plans].reverse(),
    records: [...input.records].reverse(),
    sessions: [...input.sessions].reverse(),
  });
  assert.deepEqual(reversed.gaps, forward.gaps);
  assert.deepEqual(reversed.counts_by_code, forward.counts_by_code);
  assert.equal(JSON.stringify(input), snapshot);

  const floodStarted: LedgerRecord[] = [];
  const floodCreation: LedgerRecord[] = [];
  for (let sequence = 1; sequence <= 600; sequence += 1) {
    floodStarted.push(started(sequence, { session_id: UNKNOWN_SESSION }));
    floodCreation.push(record(sequence + 600, { correlation_id: UNKNOWN_TASK, workspace_id: 'firmvs' }));
  }
  const flooded = evaluateAuditGaps({
    plans: [], records: [...floodStarted, ...floodCreation], sessions: [],
  });
  assert.equal(flooded.events_checked, 1200);
  assert.deepEqual(flooded.counts_by_code, {
    creation_event_without_plan: 1,
    start_event_without_session: 1,
  });
});

// --- CLI surface: a corrupt plan source closes `ledger gaps` read-only ---

const rootConfig = JSON.stringify({
  version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null,
});
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [{
    id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
    default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
    authority_domain: 'product_workspace', enabled: true,
  }],
});

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.set(relative(directory, path), await readFile(path, 'utf8'));
    }
  };
  await walk(directory);
  return files;
}

test('audit gaps chaos at the CLI: truncated plan file closes ledger gaps with empty stdout and no writes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-audit-gaps-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  await appendLedgerEvent(state, {
    event_type: 'task.plan.created', workspace_id: 'firmvs', correlation_id: TASK,
    occurred_at: '2026-12-15T10:00:00.000Z', payload: { detail: 'healthy' },
  });

  const healthy = capture(root);
  assert.equal(await runCli(['ledger', 'gaps', '--output', 'json'], healthy.io), 0, healthy.output().stderr);
  const healthyReport = JSON.parse(healthy.output().stdout) as { events_checked: number; read_only: boolean };
  assert.equal(healthyReport.events_checked, 1);
  assert.equal(healthyReport.read_only, true);

  const plansDir = join(state, 'plans');
  await mkdir(plansDir, { mode: 0o700 });
  await writeFile(join(plansDir, TASK + '.json'), '{"task_id":"' + TASK + '","objective":"trunc', { mode: 0o600 });
  const corrupted = await snapshotTree(state);
  const rejected = capture(root);
  assert.equal(await runCli(['ledger', 'gaps', '--output', 'json'], rejected.io), 1);
  assert.equal(rejected.output().stdout, '');
  assert.match(rejected.output().stderr, /Plano contém JSON inválido\./);
  assert.equal(rejected.output().stderr.includes('trunc'), false);
  assert.deepEqual(await snapshotTree(state), corrupted);
});
