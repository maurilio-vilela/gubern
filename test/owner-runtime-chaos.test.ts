import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseOwnerRuntimeProfiles, type OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan } from '../src/owner-runtime-home.js';
import { OwnerQuotaGate, type QuotaWindow } from '../src/owner-runtime-quota.js';
import { DurableOwnerQuotaGate, type QuotaRegistration } from '../src/durable-owner-quota.js';
import { OwnerRuntimeExecutionHost, type OwnerQuotaController } from '../src/owner-runtime-host.js';
import type { RuntimeExecutionOptions } from '../src/runtime-adapter.js';
import type { RunnerResult, RunnerSpawnDependencies } from '../src/sandbox-runner.js';

// C6-24 (GUB-008/014, Bloco B): vetores de concorrência e estado adulterado sobre
// owner-runtime-quota + owner-runtime-host (+ durable-owner-quota) além das suítes
// nominais. SOMENTE TESTES: nenhum src/ é alterado nesta frente; comportamentos que
// demonstram fail-open ou erro cru ficam pinados como observados e registrados como
// [ABERTA] para decisão humana no handoff/inbox.

const HOUR = 60 * 60 * 1000;
const START = new Date('2026-12-16T06:00:00.000Z');
const WORKER = { executable: '/usr/local/bin/gubern-claude-worker' };
const WORKTREE = '/srv/gubern/.gubern/worktrees/gubern/task_00000000-0000-4000-8000-000000000001';
const TASK_ID = 'task_00000000-0000-4000-8000-000000000001';

async function claudeProfile(): Promise<OwnerRuntimeProfile> {
  const profiles = parseOwnerRuntimeProfiles(parse(await readFile('config/owner-runtime-profiles.example.yaml', 'utf8')));
  return profiles.find((profile) => profile.runtime === 'claude-code')!;
}

/** Perfil clonado e mutável, para variar limites sem tocar o manifesto parseado. */
async function mutableProfile(limits?: Record<string, unknown>): Promise<OwnerRuntimeProfile> {
  const clone = JSON.parse(JSON.stringify(await claudeProfile())) as OwnerRuntimeProfile;
  if (limits) Object.assign(clone.limits, limits);
  return clone;
}

function gateAt(start: Date = START): { gate: OwnerQuotaGate; setNow: (d: Date) => void } {
  let now = start;
  return { gate: new OwnerQuotaGate({ now: () => now }), setNow: (d: Date) => { now = d; } };
}

test('window edge is exact: ceiling at boundary-1ms with exact retry_after, allowed at the boundary', async () => {
  const { gate, setNow } = gateAt();
  await gate.register(await claudeProfile(), [{ window_id: 'w1', window_ms: HOUR, max_executions: 1 }]);
  gate.recordStart('claude-owner-subscription', 'task-a', 'e1', false);
  gate.recordFinish('claude-owner-subscription', 'e1');
  setNow(new Date(START.getTime() + HOUR - 1));
  const before = gate.canStart('claude-owner-subscription', 'task-a', false);
  assert.deepEqual({ ...before }, {
    allowed: false, reason: 'window_ceiling', window_id: 'w1',
    retry_after: new Date(START.getTime() + HOUR).toISOString(),
  });
  setNow(new Date(START.getTime() + HOUR));
  assert.equal(gate.canStart('claude-owner-subscription', 'task-a', false).allowed, true,
    'a start exactly one window old no longer counts (strict >)');
});

test('clock going backwards keeps future starts inside the window (fail-closed)', async () => {
  const { gate, setNow } = gateAt(new Date('2026-12-16T08:00:00.000Z'));
  await gate.register(await claudeProfile(), [{ window_id: 'w1', window_ms: HOUR, max_executions: 1 }]);
  gate.recordStart('claude-owner-subscription', 'task-a', 'e1', false);
  gate.recordFinish('claude-owner-subscription', 'e1');
  setNow(new Date('2026-12-16T06:00:00.000Z'));
  const decision = gate.canStart('claude-owner-subscription', 'task-a', false);
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'window_ceiling');
  assert.equal(decision.retry_after, '2026-12-16T09:00:00.000Z', 'retry is computed from the future start, never in the past');
});

test('registration bounds are exact at every edge', async () => {
  const profile = await claudeProfile();
  const ok = (windows: QuotaWindow[]) => new OwnerQuotaGate().register(profile, windows);
  const bad = (windows: unknown) => assert.throws(
    () => new OwnerQuotaGate().register(profile, windows as QuotaWindow[]), /Janelas de quota inválidas\./);
  ok([{ window_id: 'w1', window_ms: 60_000, max_executions: 1 }]);
  bad([{ window_id: 'w1', window_ms: 59_999, max_executions: 1 }]);
  ok([{ window_id: 'w1', window_ms: 31 * 24 * HOUR, max_executions: 1 }]);
  bad([{ window_id: 'w1', window_ms: 31 * 24 * HOUR + 1, max_executions: 1 }]);
  ok([{ window_id: 'w1', window_ms: HOUR, max_executions: 10_000 }]);
  bad([{ window_id: 'w1', window_ms: HOUR, max_executions: 10_001 }]);
  bad([{ window_id: 'w1', window_ms: HOUR, max_executions: 0 }]);
  bad([{ window_id: 'w1', window_ms: HOUR + 0.5, max_executions: 1 }]);
  ok([1, 2, 3, 4].map((i) => ({ window_id: `w${i}`, window_ms: HOUR, max_executions: 1 })));
  bad([1, 2, 3, 4, 5].map((i) => ({ window_id: `w${i}`, window_ms: HOUR, max_executions: 1 })));
  bad([
    { window_id: 'w1', window_ms: HOUR, max_executions: 1 },
    { window_id: 'w1', window_ms: HOUR, max_executions: 1 },
  ]);
  bad([{ window_id: 'w1', window_ms: HOUR, max_executions: 1, extra: true }]);
  bad([{ window_id: 'W1', window_ms: HOUR, max_executions: 1 }]);
  bad([{ window_id: 'w'.repeat(65), window_ms: HOUR, max_executions: 1 }]);
});

test('[ABERTA] register coerces a numeric window_id and sparse windows poison later decisions', async () => {
  const profile = await claudeProfile();
  const numeric = new OwnerQuotaGate({ now: () => START });
  numeric.register(profile, [{ window_id: 123, window_ms: HOUR, max_executions: 1 } as unknown as QuotaWindow]);
  numeric.recordStart('claude-owner-subscription', 'task-a', 'e1', false);
  numeric.recordFinish('claude-owner-subscription', 'e1');
  const ceiling = numeric.canStart('claude-owner-subscription', 'task-a', false);
  assert.equal(ceiling.reason, 'window_ceiling');
  assert.equal(ceiling.window_id as unknown, 123, 'decision carries the coerced number where a string is typed');

  const sparse = new OwnerQuotaGate({ now: () => START });
  const windows = [{ window_id: 'w1', window_ms: HOUR, max_executions: 3 }] as QuotaWindow[];
  windows.length = 2; // buraco esparso: every/map pulam, o Set conta o undefined do iterador
  sparse.register(profile, windows);
  assert.throws(() => sparse.canStart('claude-owner-subscription', 'task-a', false), TypeError,
    'the hole reaches the window loop as undefined and escapes as a raw TypeError');
});

test('[ABERTA] quota identities coerce through RegExp.test: non-string task/execution/actor are accepted', async () => {
  const { gate } = gateAt();
  await gate.register(await claudeProfile(), [{ window_id: 'w1', window_ms: HOUR, max_executions: 10 }]);
  for (const taskId of [123, undefined, null, ['task-a']] as unknown[]) {
    assert.equal(gate.canStart('claude-owner-subscription', taskId as string, false).allowed, true,
      `taskId ${JSON.stringify(taskId)} coerces to a valid ID string`);
  }
  const started = gate.recordStart('claude-owner-subscription', undefined as unknown as string, 123 as unknown as string, false);
  assert.equal(started.allowed, true);
  const startEvent = gate.auditLog.find((event) => event.event === 'start');
  assert.equal(startEvent?.task_id, undefined, 'audit carries the raw undefined where a string|null is typed');
  assert.equal(startEvent?.execution_id, 123 as unknown as string);
  gate.pause('claude-owner-subscription', 123 as unknown as string);
  assert.equal(gate.canStart('claude-owner-subscription', 'task-a', false).reason, 'paused_by_operator');
  gate.resume('claude-owner-subscription', 'owner-user');
  gate.recordHumanTurn('claude-owner-subscription', 'task-a', undefined as unknown as string); // não lança
});

test('[ABERTA] the registered profile is kept by reference: post-register limit mutation changes enforcement', async () => {
  const profile = await mutableProfile({ max_concurrency: 1 });
  const { gate } = gateAt();
  gate.register(profile, [{ window_id: 'w1', window_ms: HOUR, max_executions: 10 }]);
  (profile.limits as { max_concurrency: number }).max_concurrency = 99;
  assert.equal(gate.recordStart('claude-owner-subscription', 'task-a', 'e1', false).allowed, true);
  assert.equal(gate.recordStart('claude-owner-subscription', 'task-b', 'e2', false).allowed, true,
    'second concurrent start passes only because the caller mutated the registered profile object');
});

test('[ABERTA] direct surface raw errors: null profile/options and impossible clocks escape as TypeError/RangeError', async () => {
  const profile = await claudeProfile();
  assert.throws(() => new OwnerQuotaGate().register(null as never, [{ window_id: 'w1', window_ms: HOUR, max_executions: 1 }]), TypeError);
  assert.throws(() => new OwnerQuotaGate(null as never).canStart('x', 'task-a', false), TypeError);
  assert.throws(() => new OwnerQuotaGate({ now: 42 as never }).canStart(profile.id, 'task-a', false), TypeError);
  assert.throws(() => new OwnerQuotaGate({ now: () => new Date(Number.NaN) }).canStart('x', 'task-a', false), RangeError);
  assert.throws(() => new OwnerQuotaGate({ now: () => '2026-12-16' as never }).canStart('x', 'task-a', false), TypeError);
});

test('duplicate execution id under concurrency headroom throws PT and does not consume a window slot', async () => {
  const profile = await mutableProfile({ max_concurrency: 5 });
  const { gate } = gateAt();
  gate.register(profile, [{ window_id: 'w1', window_ms: HOUR, max_executions: 2 }]);
  assert.equal(gate.recordStart(profile.id, 'task-a', 'e1', false).allowed, true);
  assert.throws(() => gate.recordStart(profile.id, 'task-b', 'e1', false), /Execution ID inválido ou repetido\./);
  assert.equal(gate.recordStart(profile.id, 'task-b', 'e2', false).allowed, true, 'the rejected duplicate consumed nothing');
});

test('[ABERTA] automatic flag coerces truthiness; forged exhaustion source applies on the memory gate', async () => {
  const profile = await mutableProfile({ max_concurrency: 5, max_auto_turns: 1 });
  const { gate } = gateAt();
  gate.register(profile, [{ window_id: 'w1', window_ms: HOUR, max_executions: 10 }]);
  assert.equal(gate.recordStart(profile.id, 'task-a', 'e1', 'yes' as unknown as boolean).allowed, true);
  assert.equal(gate.canStart(profile.id, 'task-a', true).reason, 'auto_turn_cap',
    "the string 'yes' counted as an automatic turn");
  gate.reportExhausted(profile.id, null, 'hacker' as never);
  assert.equal(gate.canStart(profile.id, 'task-b', false).reason, 'paused_quota_exhausted',
    'the memory gate accepts any source string and pauses anyway (the durable gate loses this signal)');
  assert.throws(() => gate.reportExhausted(profile.id, 1893456000000 as never, 'runtime'), /resetAt inválido\./);
});

test('operator pause overrides a timed quota pause and resume clears everything before the reset', async () => {
  const { gate } = gateAt();
  await gate.register(await claudeProfile(), [{ window_id: 'w1', window_ms: HOUR, max_executions: 3 }]);
  gate.reportExhausted('claude-owner-subscription', '2026-12-16T07:00:00.000Z', 'runtime');
  gate.pause('claude-owner-subscription', 'owner-user');
  assert.deepEqual({ ...gate.canStart('claude-owner-subscription', 'task-a', false) },
    { allowed: false, reason: 'paused_by_operator', window_id: null, retry_after: null });
  gate.resume('claude-owner-subscription', 'owner-user');
  assert.equal(gate.canStart('claude-owner-subscription', 'task-a', false).allowed, true,
    'explicit resume also drops the still-pending quota reset');
});

// ---------- host ----------

interface HostSetup {
  host: OwnerRuntimeExecutionHost;
  quota: OwnerQuotaGate;
  options: RuntimeExecutionOptions;
  calls: RunnerSpawnDependencies[];
}

async function hostSetup(overrides: {
  quota?: OwnerQuotaController;
  run?: (deps: RunnerSpawnDependencies) => Promise<RunnerResult>;
  detect?: () => Promise<boolean>;
  auditHome?: (home: string) => Promise<readonly string[]>;
  automatic?: boolean;
  taskId?: string;
} = {}): Promise<HostSetup> {
  const profile = await claudeProfile();
  const quota = new OwnerQuotaGate({ now: () => START });
  quota.register(profile, [{ window_id: 'w1', window_ms: 5 * HOUR, max_executions: 100 }]);
  const plan = ownerRuntimeExecutionPlan({ profile, workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true, worker: WORKER });
  const calls: RunnerSpawnDependencies[] = [];
  const run = overrides.run ?? (async () => ({ status: 'completed', exit_code: 0 }) as RunnerResult);
  const host = new OwnerRuntimeExecutionHost({
    profile, worker: WORKER, quota: overrides.quota ?? quota,
    automatic: overrides.automatic ?? false,
    detect_firewall: overrides.detect ?? (async () => true),
    audit_home: overrides.auditHome ?? (async () => []),
    run: (async (_w: string, _p: unknown, _t: unknown, deps: RunnerSpawnDependencies) => {
      calls.push(deps);
      return run(deps);
    }) as never,
  });
  const options = {
    worktree_path: WORKTREE,
    task: { task_id: overrides.taskId ?? TASK_ID, workspace_id: 'gubern' },
    profile: { executable: plan.argv[0], args: plan.argv.slice(1) },
    sandbox_tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  } as unknown as RuntimeExecutionOptions;
  return { host, quota, options, calls };
}

test('host concurrency: two simultaneous executes run exactly once, the loser is denied by quota', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { host, quota, options, calls } = await hostSetup({
    run: async () => { await gate; return { status: 'completed', exit_code: 0 } as RunnerResult; },
  });
  const signal = new AbortController().signal;
  const settled = Promise.allSettled([
    host.execute(options, 'x\n', signal, () => undefined),
    host.execute(options, 'x\n', signal, () => undefined),
  ]);
  // Espera determinística: o perdedor só é negado depois que o vencedor ocupa a vaga;
  // liberar antes disso permitiria que o segundo encontrasse a vaga já livre.
  const deadline = Date.now() + 10_000;
  while (!quota.auditLog.some((e) => e.event === 'deny') && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  release();
  const results = await settled;
  assert.equal(calls.length, 1, 'the losing execute never reaches the runner');
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.match(rejected.reason.message, /Quota do perfil de dono: concurrency_limit\./);
  assert.deepEqual(quota.auditLog.map((e) => `${e.event}:${e.reason}`),
    ['start:allowed', 'deny:concurrency_limit', 'finish:null']);
});

test('[ABERTA] host trusts quota decision truthiness: forged allowed values run, null decision escapes raw', async () => {
  for (const allowed of [1, 'false'] as unknown[]) {
    const forged: OwnerQuotaController = {
      recordStart: async () => ({ allowed }) as never,
      recordFinish: async () => undefined,
    };
    const { host, options, calls } = await hostSetup({ quota: forged });
    const result = await host.execute(options, 'x\n', new AbortController().signal, () => undefined);
    assert.equal(result.status, 'completed', `allowed=${JSON.stringify(allowed)} (truthy non-boolean) proceeded to run`);
    assert.equal(calls.length, 1);
  }
  const nullDecision: OwnerQuotaController = {
    recordStart: async () => null as never,
    recordFinish: async () => undefined,
  };
  const { host, options } = await hostSetup({ quota: nullDecision });
  await assert.rejects(host.execute(options, 'x\n', new AbortController().signal, () => undefined), TypeError);
});

test('[ABERTA] recordFinish failure replaces both a successful result and the original run error', async () => {
  const failingFinish = (inner: OwnerQuotaGate): OwnerQuotaController => ({
    recordStart: (...args) => inner.recordStart(...args),
    recordFinish: async () => { throw new Error('ledger exploded'); },
  });
  const hostWithQuota = async (setup: HostSetup, quota: OwnerQuotaController) => new OwnerRuntimeExecutionHost({
    profile: await claudeProfile(), worker: WORKER, quota,
    detect_firewall: async () => true, audit_home: async () => [],
    run: (async (_w: string, _p: unknown, _t: unknown, deps: RunnerSpawnDependencies) => {
      setup.calls.push(deps);
      return { status: 'completed', exit_code: 0 } as RunnerResult;
    }) as never,
  });
  // sucesso substituído pelo erro de finish
  const setupOk = await hostSetup({});
  const host1 = await hostWithQuota(setupOk, failingFinish(setupOk.quota));
  await assert.rejects(host1.execute(setupOk.options, 'x\n', new AbortController().signal, () => undefined), /ledger exploded/);
  // erro do run substituído pelo erro de finish (o original se perde)
  const quota2 = new OwnerQuotaGate({ now: () => START });
  quota2.register(await claudeProfile(), [{ window_id: 'w1', window_ms: 5 * HOUR, max_executions: 100 }]);
  const host2 = new OwnerRuntimeExecutionHost({
    profile: await claudeProfile(), worker: WORKER, quota: failingFinish(quota2),
    detect_firewall: async () => true, audit_home: async () => [],
    run: (async () => { throw new Error('run-error'); }) as never,
  });
  await assert.rejects(host2.execute(setupOk.options, 'x\n', new AbortController().signal, () => undefined), /ledger exploded/);
});

test('[ABERTA] host direct surface: null options and undefined task_id escape as raw TypeErrors', async () => {
  const { host, options, calls } = await hostSetup({});
  await assert.rejects(host.execute(null as never, 'x\n', new AbortController().signal, () => undefined), TypeError);
  const noTask = { ...options, task: { task_id: undefined, workspace_id: 'gubern' } } as unknown as RuntimeExecutionOptions;
  await assert.rejects(host.execute(noTask, 'x\n', new AbortController().signal, () => undefined), TypeError,
    'quotaTaskKey dereferences toLowerCase before any validation');
  assert.equal(calls.length, 0);
});

test('host denies a hostile task_id through quota with a stable PT error and never runs', async () => {
  const { host, options, calls } = await hostSetup({ taskId: '../../etc/passwd' });
  await assert.rejects(host.execute(options, 'x\n', new AbortController().signal, () => undefined),
    /Quota do perfil de dono: unknown_profile\./);
  assert.equal(calls.length, 0);
});

test('[ABERTA] quotaTaskKey truncation collides distinct long tasks into one auto-turn bucket', async () => {
  const profile = await mutableProfile({ max_auto_turns: 1 });
  const quota = new OwnerQuotaGate({ now: () => START });
  quota.register(profile, [{ window_id: 'w1', window_ms: 5 * HOUR, max_executions: 100 }]);
  const plan = ownerRuntimeExecutionPlan({ profile: await claudeProfile(), workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true, worker: WORKER });
  const host = new OwnerRuntimeExecutionHost({
    profile, worker: WORKER, quota, automatic: true,
    detect_firewall: async () => true, audit_home: async () => [],
    run: (async () => ({ status: 'completed', exit_code: 0 })) as never,
  });
  const optionsFor = (taskId: string) => ({
    worktree_path: WORKTREE,
    task: { task_id: taskId, workspace_id: 'gubern' },
    profile: { executable: plan.argv[0], args: plan.argv.slice(1) },
    sandbox_tools: { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' },
  }) as unknown as RuntimeExecutionOptions;
  const base = `task_${'a'.repeat(70)}`;
  await host.execute(optionsFor(`${base}1111`), 'x\n', new AbortController().signal, () => undefined);
  await assert.rejects(
    host.execute(optionsFor(`${base}2222`), 'x\n', new AbortController().signal, () => undefined),
    /auto_turn_cap/,
    'a different task sharing the truncated 64-char key inherits the first task\'s exhausted bucket');
  const keys = new Set(quota.auditLog.map((event) => event.task_id));
  assert.equal(keys.size, 1, 'audit shows a single truncated key for both tasks');
});

test('host propagates firewall/audit-home failures before any quota slot is taken', async () => {
  const noNet = await hostSetup({ detect: async () => { throw new Error('net exploded'); } });
  await assert.rejects(noNet.host.execute(noNet.options, 'x\n', new AbortController().signal, () => undefined), /net exploded/);
  assert.equal(noNet.quota.auditLog.length, 0);
  assert.equal(noNet.calls.length, 0);
  const noFs = await hostSetup({ auditHome: async () => { throw new Error('fs exploded'); } });
  await assert.rejects(noFs.host.execute(noFs.options, 'x\n', new AbortController().signal, () => undefined), /fs exploded/);
  assert.equal(noFs.quota.auditLog.length, 0);
});

test('host still records finish when the stdout consumer throws', async () => {
  const { host, quota, options } = await hostSetup({
    run: async (deps) => { deps.on_stdout!(Buffer.from('hi')); return { status: 'completed', exit_code: 0 } as RunnerResult; },
  });
  await assert.rejects(
    host.execute(options, 'x\n', new AbortController().signal, () => { throw new Error('consumer exploded'); }),
    /consumer exploded/);
  assert.deepEqual(quota.auditLog.map((e) => e.event), ['start', 'finish'], 'the slot was released by the finally block');
});

// ---------- durable gate ----------

async function withDurable(fn: (gate: DurableOwnerQuotaGate, dir: string, setNow: (ms: number) => void) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-owner-quota-chaos-'));
  let now = START.getTime();
  const registrations = async (): Promise<QuotaRegistration[]> => [{
    profile: await claudeProfile(),
    windows: [{ window_id: 'five-hours', window_ms: 5 * HOUR, max_executions: 10 }],
  }];
  const gate = await DurableOwnerQuotaGate.open(dir, { registrations: await registrations(), now: () => new Date(now) });
  try { await fn(gate, dir, (ms) => { now = ms; }); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test('durable same-instance concurrent starts: exactly one wins, loser recorded as start_concurrency_limit', () => withDurable(async (gate) => {
  const [a, b] = await Promise.all([
    gate.recordStart('claude-owner-subscription', 'task-a', 'exec-a', false),
    gate.recordStart('claude-owner-subscription', 'task-b', 'exec-b', false),
  ]);
  assert.equal([a, b].filter((d) => d.allowed).length, 1);
  assert.equal([a, b].find((d) => !d.allowed)?.reason, 'concurrency_limit');
  assert.deepEqual(gate.rejections.map((r) => r.reason), ['start_concurrency_limit']);
}));

test('[ABERTA] durable pause of an unknown profile resolves silently and only surfaces as a replay rejection', () => withDurable(async (gate) => {
  await gate.pause('nope-profile', 'owner-user');
  assert.equal((await gate.canStart('claude-owner-subscription', 'task-a', false)).allowed, true);
  assert.deepEqual(gate.rejections.map((r) => `${r.event_type}:${r.reason}`), ['owner.quota.paused:invalid']);
}));

test('[ABERTA] durable reportExhausted with a forged source resolves but the pause signal is lost', () => withDurable(async (gate) => {
  await gate.reportExhausted('claude-owner-subscription', null, 'hacker' as never);
  assert.equal((await gate.canStart('claude-owner-subscription', 'task-a', false)).allowed, true,
    'the exhaustion pause never took effect although the API call resolved');
  assert.deepEqual(gate.rejections.map((r) => `${r.event_type}:${r.reason}`), ['owner.quota.exhausted:malformed']);
}));

test('[ABERTA] durable recordStart coerces a numeric execution id into a poisoned ledger event', () => withDurable(async (gate) => {
  const decision = await gate.recordStart('claude-owner-subscription', 'task-a', 123 as unknown as string, false);
  assert.deepEqual({ ...decision }, { allowed: false, reason: 'concurrency_limit', window_id: null, retry_after: null },
    'the misleading concurrency denial hides the malformed-id rejection');
  assert.deepEqual(gate.rejections.map((r) => `${r.event_type}:${r.reason}`), ['owner.quota.started:invalid'],
    'the invalid started event was written to the ledger and rejected on replay');
  assert.equal(gate.auditLog.some((e) => e.event === 'start'), false, 'nothing ever ran');
}));

test('durable recoverStale releases exactly at the age bound and only once', () => withDurable(async (gate, _dir, setNow) => {
  await gate.recordStart('claude-owner-subscription', 'task-a', 'exec-1', false);
  setNow(START.getTime() + 59_999);
  assert.deepEqual(await gate.recoverStale(60_000, 'owner-user'), []);
  setNow(START.getTime() + 60_000);
  assert.deepEqual(await gate.recoverStale(60_000, 'owner-user'), ['exec-1']);
  assert.deepEqual(await gate.recoverStale(60_000, 'owner-user'), [], 'second sweep releases nothing more');
}));

test('[ABERTA] durable pause with undefined actor dies in ledger payload validation, half-way through the API', () => withDurable(async (gate) => {
  await assert.rejects(gate.pause('claude-owner-subscription', undefined as unknown as string), /Payload aceita somente valores escalares/);
  assert.equal((await gate.canStart('claude-owner-subscription', 'task-a', false)).allowed, true,
    'nothing was paused: the rejection happened before any event reached the ledger');
}));

test('[ABERTA] durable open with a null registration entry escapes as a raw TypeError; undefined task is allowed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-owner-quota-chaos-'));
  try {
    await assert.rejects(
      DurableOwnerQuotaGate.open(dir, { registrations: [null] as never, now: () => START }), TypeError);
  } finally { await rm(dir, { recursive: true, force: true }); }
  await withDurable(async (gate) => {
    assert.equal((await gate.canStart('claude-owner-subscription', undefined as unknown as string, false)).allowed, true);
  });
});
