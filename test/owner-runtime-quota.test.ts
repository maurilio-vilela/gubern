import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOwnerRuntimeProfiles, type OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { OwnerQuotaGate, type QuotaWindow } from '../src/owner-runtime-quota.js';

const HOUR = 60 * 60 * 1000;

function profile(limits = { max_concurrency: 1, max_auto_turns: 2, on_quota_exhausted: 'pause' }): OwnerRuntimeProfile {
  return parseOwnerRuntimeProfiles({
    version: 1,
    profiles: [{
      id: 'claude-owner-subscription',
      runtime: 'claude-code',
      owner_id: 'owner-user',
      unix_user: 'gubern-claude',
      executable: '/usr/local/bin/claude',
      verified_version: '2.1.348',
      credential_custody: 'cli_managed',
      workspace_ids: ['gubern'],
      login_command: ['auth', 'login', '--claudeai'],
      status_command: ['auth', 'status', '--json'],
      quota_command: null,
      invocation_args: ['-p', '--output-format', 'json'],
      environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      egress_hosts: ['api.anthropic.com'],
      limits,
    }],
  })[0]!;
}

const WINDOWS: QuotaWindow[] = [{ window_id: 'five-hours', window_ms: 5 * HOUR, max_executions: 3 }];

function setup(windows: QuotaWindow[] = WINDOWS, limits?: Parameters<typeof profile>[0]) {
  let now = new Date('2026-12-16T00:00:00.000Z');
  const gate = new OwnerQuotaGate({ now: () => now });
  gate.register(profile(limits), windows);
  return {
    gate,
    advance: (ms: number) => { now = new Date(now.getTime() + ms); },
    run: (task: string, id: string, automatic = false) => {
      const decision = gate.recordStart('claude-owner-subscription', task, id, automatic);
      if (decision.allowed) gate.recordFinish('claude-owner-subscription', id);
      return decision;
    },
  };
}

test('window ceiling blocks with a retry time and frees up as the window slides', () => {
  const { gate, advance, run } = setup();
  assert.equal(run('task-a', 'e1').reason, 'allowed');
  advance(HOUR);
  assert.equal(run('task-a', 'e2').reason, 'allowed');
  assert.equal(run('task-a', 'e3').reason, 'allowed');
  const blocked = gate.canStart('claude-owner-subscription', 'task-a', false);
  assert.deepEqual({ ...blocked }, { allowed: false, reason: 'window_ceiling', window_id: 'five-hours', retry_after: '2026-12-16T05:00:00.000Z' });
  advance(4 * HOUR);
  assert.equal(run('task-a', 'e4').reason, 'allowed');
});

test('several windows apply together (5 h and weekly)', () => {
  const { run, advance } = setup([
    { window_id: 'five-hours', window_ms: 5 * HOUR, max_executions: 10 },
    { window_id: 'weekly', window_ms: 7 * 24 * HOUR, max_executions: 2 },
  ]);
  assert.equal(run('task-a', 'e1').reason, 'allowed');
  assert.equal(run('task-a', 'e2').reason, 'allowed');
  advance(6 * HOUR);
  const decision = run('task-a', 'e3');
  assert.equal(decision.reason, 'window_ceiling');
  assert.equal(decision.window_id, 'weekly');
});

test('concurrency limit holds while an execution runs', () => {
  const { gate } = setup();
  assert.equal(gate.recordStart('claude-owner-subscription', 'task-a', 'e1', false).allowed, true);
  assert.equal(gate.canStart('claude-owner-subscription', 'task-b', false).reason, 'concurrency_limit');
  gate.recordFinish('claude-owner-subscription', 'e1');
  assert.equal(gate.canStart('claude-owner-subscription', 'task-b', false).allowed, true);
  assert.throws(() => gate.recordFinish('claude-owner-subscription', 'e1'));
});

test('automatic turns are capped per task until a human intervenes', () => {
  const { gate, run } = setup([{ window_id: 'five-hours', window_ms: 5 * HOUR, max_executions: 100 }]);
  assert.equal(run('task-a', 'e1', true).reason, 'allowed');
  assert.equal(run('task-a', 'e2', true).reason, 'allowed');
  assert.equal(run('task-a', 'e3', true).reason, 'auto_turn_cap');
  assert.equal(run('task-b', 'e4', true).reason, 'allowed');
  assert.equal(run('task-a', 'e5', false).reason, 'allowed');
  gate.recordHumanTurn('claude-owner-subscription', 'task-a', 'owner-user');
  assert.equal(run('task-a', 'e6', true).reason, 'allowed');
});

test('exhaustion with a known reset pauses until then; a later signal never shortens it', () => {
  const { gate, advance, run } = setup();
  gate.reportExhausted('claude-owner-subscription', '2026-12-16T03:00:00.000Z', 'runtime');
  gate.reportExhausted('claude-owner-subscription', '2026-12-16T01:00:00.000Z', 'runtime');
  const paused = gate.canStart('claude-owner-subscription', 'task-a', false);
  assert.deepEqual({ ...paused }, { allowed: false, reason: 'paused_quota_exhausted', window_id: null, retry_after: '2026-12-16T03:00:00.000Z' });
  advance(3 * HOUR);
  assert.equal(run('task-a', 'e1').reason, 'allowed');
});

test('exhaustion without reset or an operator pause only ends by explicit resume', () => {
  const { gate, advance } = setup();
  gate.reportExhausted('claude-owner-subscription', null, 'runtime');
  gate.reportExhausted('claude-owner-subscription', '2026-12-16T01:00:00.000Z', 'runtime');
  advance(30 * 24 * HOUR);
  const decision = gate.canStart('claude-owner-subscription', 'task-a', false);
  assert.equal(decision.reason, 'paused_quota_exhausted');
  assert.equal(decision.retry_after, null);
  gate.resume('claude-owner-subscription', 'owner-user');
  assert.equal(gate.canStart('claude-owner-subscription', 'task-a', false).allowed, true);
  gate.pause('claude-owner-subscription', 'owner-user');
  assert.equal(gate.canStart('claude-owner-subscription', 'task-a', false).reason, 'paused_by_operator');
});

test('fails closed on unknown profiles, bad windows and bad reset times; no fallback is ever offered', () => {
  const { gate } = setup();
  assert.equal(gate.canStart('other-profile', 'task-a', false).reason, 'unknown_profile');
  assert.throws(() => gate.register(profile(), WINDOWS), /já registrado/);
  const fresh = new OwnerQuotaGate();
  assert.throws(() => fresh.register(profile(), []), /Janelas/);
  assert.throws(() => fresh.register(profile(), [{ window_id: 'x', window_ms: 1000, max_executions: 1 }]), /Janelas/);
  assert.throws(() => gate.reportExhausted('claude-owner-subscription', 'soon', 'runtime'), /resetAt/);
  assert.throws(() => gate.reportExhausted('claude-owner-subscription', '2026-12-15T00:00:00.000Z', 'runtime'), /resetAt/);
  const reasons = new Set(gate.auditLog.map((e) => e.reason));
  assert.ok(![...reasons].some((r) => r !== null && /fallback|api_key/.test(r)));
});

test('audit is append-only, frozen and ordered', () => {
  const { gate, run } = setup();
  run('task-a', 'e1', true);
  gate.reportExhausted('claude-owner-subscription', null, 'operator');
  gate.canStart('claude-owner-subscription', 'task-a', false);
  const log = gate.auditLog;
  assert.deepEqual(log.map((e) => e.event), ['auto_turn', 'start', 'finish', 'exhausted', 'deny']);
  assert.deepEqual(log.map((e) => e.sequence), [1, 2, 3, 4, 5]);
  assert.ok(Object.isFrozen(log) && log.every((e) => Object.isFrozen(e)));
});
