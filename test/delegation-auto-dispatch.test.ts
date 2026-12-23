import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DelegationBook, delegatedTaskId } from '../src/agent-delegation.js';
import { DurableAgentRoster } from '../src/agent-roster.js';
import { DelegationProposals, type ProposedDelegation } from '../src/delegation-proposals.js';
import {
  DELEGATION_AUTO_DISPATCH_KILL_ENV,
  DELEGATION_DISPATCHED_EVENT,
  DELEGATION_DISPATCH_REFUSED_EVENT,
  DELEGATION_DISPATCH_RELEASED_EVENT,
  DelegationAutoDispatcher,
  DelegationDispatchLedger,
  delegationDispatchId,
  findBlockedDelegationChildrenFromRecords,
  ORPHAN_CLAIM_AFTER_MS,
  resolveWorkspaceAutoDispatchPolicy,
  type DelegationAutoDispatchConfig,
  type DelegationDispatchExecutor,
} from '../src/delegation-auto-dispatch.js';
import { DurableOwnerQuotaGate } from '../src/durable-owner-quota.js';
import type { OwnerRuntimeProfile } from '../src/owner-runtime-profile.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';
import { evaluateAuditGaps } from '../src/audit-gaps.js';
import { evaluateOperationalAlerts } from '../src/operational-alerts.js';
import { RuntimeBackoffSupervisor } from '../src/runtime-backoff-supervisor.js';
import { getTaskPlan, listTaskPlans, type TaskPlan } from '../src/task-scheduler.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';
import { GUBERN_RUNTIME_PROTOCOL, saveRuntimeSessionRecord, type RuntimeSessionRecord } from '../src/runtime-session.js';
import { cli, profile, project } from './fixtures/agent-project.js';

const OWNER = { type: 'owner', id: 'owner-user' } as const;
const WORKSPACE = 'firmvs';

function makeProposal(overrides: Partial<ProposedDelegation> = {}): ProposedDelegation {
  return {
    request_id: 'child-req-1',
    to_agent: 'cto',
    objective: 'Executar diagnóstico automatizado seguro.',
    acceptance_criteria: ['Relatório técnico validado'],
    constraints: [],
    risk_level: 'L1',
    max_estimated_cost: 2,
    max_runtime_seconds: 600,
    ...overrides,
  };
}

function fakeOwnerProfile(): OwnerRuntimeProfile {
  return {
    id: 'owner-sub',
    runtime: 'claude-code',
    owner_id: 'owner-user',
    unix_user: 'gubern_owner_sub',
    executable: '/usr/local/bin/claude',
    verified_version: '2.1.348',
    credential_custody: 'cli_managed',
    workspace_ids: [WORKSPACE],
    login_command: ['auth', 'login', '--claudeai'],
    status_command: ['auth', 'status', '--json'],
    quota_command: null,
    invocation_args: ['-p'],
    environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    egress_hosts: ['api.anthropic.com'],
    limits: { max_concurrency: 1, max_auto_turns: 2, on_quota_exhausted: 'pause' },
  };
}

async function overwritePlan(stateDirectory: string, plan: TaskPlan): Promise<void> {
  await writeFile(join(stateDirectory, 'plans', plan.task_id + '.json'), JSON.stringify(plan, null, 2) + '\n', { mode: 0o600 });
}

function fakeCliAdapter(executed: string[]): () => RuntimeAdapter {
  let seq = 0;
  return () => ({
    start: async (options: RuntimeStartOptions) => {
      seq += 1;
      executed.push(options.task.task_id);
      const sessionId = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
      return { session_id: sessionId, task_id: options.task.task_id, replayed: false };
    },
    status: async (handle: { session_id: string }) => ({
      schema_version: 1,
      status: 'succeeded',
      duration_ms: 5,
      session_id: handle.session_id,
    }),
    stream: async function* (handle: { task_id: string }) {
      yield {
        type: 'result',
        result: { task_id: handle.task_id, status: 'succeeded', summary: 'Concluído via fake.', checks: [], artifacts: [], usage: {} },
      };
    },
  }) as unknown as RuntimeAdapter;
}

async function setupDelegatedFixture(t: test.TestContext, options: {
  readonly mode?: 'auto' | 'approval';
  readonly approve?: boolean;
  readonly proposals?: readonly ProposedDelegation[];
} = {}) {
  const fixture = await project(t);
  const roster = await DurableAgentRoster.open(fixture.state);
  await roster.register(profile(), OWNER);
  await roster.register(profile({
    agent_id: 'cto',
    role: 'manager',
    department_id: 'engineering',
    reports_to: 'ceo',
    max_risk_level: 'L1',
    max_task_cost: 3,
  }), OWNER);
  assert.equal((await cli(fixture.root, fixture.env, ['agent', 'assign', fixture.taskId, 'ceo', '--as', 'owner-user'])).code, 0);

  const proposals = await DelegationProposals.open(fixture.state);
  const items = options.proposals ?? [makeProposal()];
  const mode = options.mode ?? 'auto';
  const intake = await proposals.intake({
    parent_task_id: fixture.taskId,
    workspace_id: WORKSPACE,
    from_agent: 'ceo',
    mode,
    proposals: items,
  });

  const childIds: string[] = [];
  for (const outcome of intake) {
    if (mode === 'approval' && options.approve) {
      const approved = await proposals.approve(outcome.proposal_id, 'owner-user');
      assert.equal(approved.status, 'delegated');
      childIds.push(approved.child_task_id!);
    } else if (outcome.child_task_id) {
      childIds.push(outcome.child_task_id);
    }
  }
  return { ...fixture, childIds, proposalIds: intake.map((i) => i.proposal_id) };
}

test('ADR-0048 §1/§7: desligado por padrão na Etapa 2; kill switch global bloqueia Etapas 1 e 2 sem apagar auditoria', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  const executed: string[] = [];
  const executor: DelegationDispatchExecutor = async (candidate) => {
    executed.push(candidate.child_task_id);
    return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000001' };
  };

  // Configuração vazia (padrão): Etapa 2 desligada não despacha ninguém
  const defaultDispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: { global_kill_switch: false, workspaces: {} },
    executor,
  });
  const tickOff = await defaultDispatcher.dispatchTick();
  assert.equal(tickOff.dispatched.length, 0);
  assert.equal(executed.length, 0);
  assert.equal(resolveWorkspaceAutoDispatchPolicy({ global_kill_switch: false, workspaces: {} }, WORKSPACE, {}).allowed, false);

  // Kill switch global via variável de ambiente bloqueia mesmo com workspace ligado
  const enabledConfig: DelegationAutoDispatchConfig = {
    global_kill_switch: false,
    workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } },
  };
  const killedDispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: enabledConfig,
    env: { [DELEGATION_AUTO_DISPATCH_KILL_ENV]: '1' },
    executor,
  });
  const tickKilled = await killedDispatcher.dispatchTick();
  assert.equal(tickKilled.dispatched.length, 0);
  assert.equal(tickKilled.kill_switch_active, true);
  assert.equal(executed.length, 0);

  const opKilled = await killedDispatcher.dispatchByOperator({ owner_id: 'owner-user', task_id: childId });
  assert.equal(opKilled.dispatched.length, 0);
  assert.equal(opKilled.kill_switch_active, true);
  assert.equal(executed.length, 0);
});

test('ADR-0048 §2/§3: elegibilidade rechecada fail-closed (L3/L4 waiting_approval, proposta pendente/adulterada, destinatário aposentado; aprovada despacha)', async (t) => {
  // Caso 1: proposta em modo approval NÃO despacha enquanto pendente; depois de aprovada pelo dono, despacha (§2/§3)
  const fPending = await setupDelegatedFixture(t, { mode: 'approval', approve: false });
  const ranPending: string[] = [];
  const dPending = await DelegationAutoDispatcher.open(fPending.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } } },
    executor: async (c) => { ranPending.push(c.child_task_id); return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000009' }; },
  });
  const resPending = await dPending.dispatchTick();
  assert.equal(ranPending.length, 0);
  assert.equal(resPending.dispatched.length, 0);

  const f1 = await setupDelegatedFixture(t, { mode: 'approval', approve: true });
  const ran1: string[] = [];
  const d1 = await DelegationAutoDispatcher.open(f1.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } } },
    executor: async (c) => { ran1.push(c.child_task_id); return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000010' }; },
  });
  const res1 = await d1.dispatchTick();
  assert.deepEqual(ran1, [f1.childIds[0]!], 'filha aprovada pelo dono patrocinador deve despachar');
  assert.equal(res1.dispatched.length, 1);

  // Caso 2: destinatário (cto) aposentado recusa fail-closed
  const f2 = await setupDelegatedFixture(t);
  const roster2 = await DurableAgentRoster.open(f2.state);
  await roster2.retire('cto', OWNER);
  const ran2: string[] = [];
  const d2 = await DelegationAutoDispatcher.open(f2.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } } },
    executor: async (c) => { ran2.push(c.child_task_id); return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000011' }; },
  });
  const res2 = await d2.dispatchTick();
  assert.equal(ran2.length, 0);
  assert.equal(res2.refused[0]?.reason, 'assignee_not_active');

  // Caso 3: filha em waiting_approval (L3/L4) nunca é aprovada nem despachada; texto da proposta adulterado recusa
  const f3 = await setupDelegatedFixture(t, {
    proposals: [
      makeProposal({ request_id: 'r-waiting', objective: 'Tarefa que espera aprovação humana.' }),
      makeProposal({ request_id: 'r-tampered', objective: 'Tarefa com texto adulterado.' }),
    ],
  });
  const waitingId = f3.childIds[0]!;
  const tamperedId = f3.childIds[1]!;
  const tamperedPropId = f3.proposalIds[1]!;
  const waitingPlan = await getTaskPlan(f3.state, waitingId);
  await overwritePlan(f3.state, { ...waitingPlan, status: 'waiting_approval' });
  const propFile = join(f3.state, 'delegation-proposals', tamperedPropId + '.json');
  const rawProp = await readFile(propFile, 'utf8');
  await writeFile(propFile, rawProp.replace('adulterado', 'MODIFICADO'), { mode: 0o600 });

  const ran3: string[] = [];
  const d3 = await DelegationAutoDispatcher.open(f3.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 5, max_concurrent_children: 5 } } },
    executor: async (c) => { ran3.push(c.child_task_id); return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000012' }; },
  });
  const res3 = await d3.dispatchTick();
  assert.equal(ran3.length, 0);
  assert.equal((await getTaskPlan(f3.state, waitingId)).status, 'waiting_approval');
  assert.equal(res3.refused.some((r) => r.child_task_id === tamperedId && r.reason === 'proposal_text_tampered'), true);

  // Caso 4: ator owner não-patrocinador é recusado na Etapa 1
  const f4 = await setupDelegatedFixture(t);
  const d4 = await DelegationAutoDispatcher.open(f4.state, {
    config: { global_kill_switch: false, workspaces: {} },
    executor: async () => ({ status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000013' }),
  });
  const res4 = await d4.dispatchByOperator({ owner_id: 'other-owner', task_id: f4.childIds[0]! });
  assert.equal(res4.dispatched.length, 0);
  assert.equal(res4.refused[0]?.reason, 'not_sponsor');
});

test('ADR-0048 §4: tetos por tick, concorrência por workspace e DurableOwnerQuotaGate pausado recusam deixando filha queued', async (t) => {
  const fixture = await setupDelegatedFixture(t, {
    proposals: [
      makeProposal({ request_id: 'batch-1', max_estimated_cost: 1 }),
      makeProposal({ request_id: 'batch-2', max_estimated_cost: 1 }),
      makeProposal({ request_id: 'batch-3', max_estimated_cost: 1 }),
    ],
  });

  // 1. Quota gate pausado impede qualquer despacho
  const quotaGate = await DurableOwnerQuotaGate.open(fixture.state, {
    registrations: [{ profile: fakeOwnerProfile(), windows: [{ window_id: 'hourly', window_ms: 3_600_000, max_executions: 10 }] }],
  });
  await quotaGate.pause('owner-sub', 'owner-user');

  const ran: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(fixture.state, {
    config: {
      global_kill_switch: false,
      workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 1, max_concurrent_children: 1 } },
    },
    quotaGate,
    quotaProfileId: 'owner-sub',
    executor: async (c) => {
      ran.push(c.child_task_id);
      return { status: 'succeeded', session_id: `00000000-0000-4000-8000-${String(ran.length).padStart(12, '0')}` };
    },
  });

  const blockedByQuota = await dispatcher.dispatchTick();
  assert.equal(blockedByQuota.dispatched.length, 0);
  assert.equal(blockedByQuota.refused.every((r) => r.reason === 'owner_quota_denied'), true);
  assert.equal(ran.length, 0);

  // 2. Retoma quota -> respeita estritamente max_dispatches_per_tick = 1
  await quotaGate.resume('owner-sub', 'owner-user');
  const tick1 = await dispatcher.dispatchTick();
  assert.equal(tick1.dispatched.length, 1);
  assert.equal(ran.length, 1);

  // 3. Simula 1 filha já em estado `running` -> max_concurrent_children = 1 bloqueia o próximo tick
  const firstPlan = await getTaskPlan(fixture.state, tick1.dispatched[0]!.child_task_id);
  await overwritePlan(fixture.state, { ...firstPlan, status: 'running' });
  const tickBlockedByConcurrency = await dispatcher.dispatchTick();
  assert.equal(tickBlockedByConcurrency.dispatched.length, 0);
  assert.equal(tickBlockedByConcurrency.refused.some((r) => r.reason === 'concurrency_limit_reached'), true);
  assert.equal(ran.length, 1);
});

test('ADR-0048 §5/§6: idempotência, crash entre reivindicar e iniciar, replay anti-forja e visibilidade em status/alerts', async (t) => {
  const fixture = await setupDelegatedFixture(t);
  const childId = fixture.childIds[0]!;
  const propId = fixture.proposalIds[0]!;
  const expectedDispId = delegationDispatchId(propId, childId);
  assert.equal(delegationDispatchId(propId, childId), expectedDispId);

  // 1. Injeta eventos forjados de agent.delegation_dispatched no ledger -> replay rejeita todos!
  await appendLedgerEvent(fixture.state, {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'agent',
    actor_id: 'ceo',
    payload: {
      dispatch_id: expectedDispId, proposal_id: propId, child_task_id: childId,
      parent_task_id: fixture.taskId, from_agent: 'ceo', to_agent: 'cto',
      risk_level: 'L1', max_estimated_cost: 2, currency: 'USD', stage: 'tick', batch_index: 1, batch_limit: 2,
    },
  });
  await appendLedgerEvent(fixture.state, {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'system',
    actor_id: 'gubern-delegation-supervisor',
    payload: {
      dispatch_id: expectedDispId, proposal_id: propId, child_task_id: childId,
      parent_task_id: fixture.taskId, from_agent: 'ceo', to_agent: 'cto',
      risk_level: 'L3', max_estimated_cost: 2, currency: 'USD', stage: 'tick', batch_index: 1, batch_limit: 2,
    },
  });

  const auditLedger = await DelegationDispatchLedger.open(fixture.state);
  assert.equal(auditLedger.getByChild(childId), null, 'despachos forjados não entram no estado');
  assert.deepEqual(auditLedger.rejections.map((r) => r.reason), ['actor_not_allowed', 'ceiling_mismatch']);

  // 2. Simula recusa de despacho (destinatário aposentado) -> visível em operational-alerts e `gubern status`!
  const roster = await DurableAgentRoster.open(fixture.state);
  await roster.retire('cto', OWNER);
  const dRefuse = await DelegationAutoDispatcher.open(fixture.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } } },
    executor: async () => ({ status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000099' }),
  });
  const refusedTick = await dRefuse.dispatchTick();
  assert.equal(refusedTick.refused[0]?.reason, 'assignee_not_active');

  const records = await readEventLedger(fixture.state);
  assert.equal(records.some((r) => r.event.event_type === DELEGATION_DISPATCH_REFUSED_EVENT), true);
  const plans = await listTaskPlans(fixture.state);
  const blocked = findBlockedDelegationChildrenFromRecords(plans, records);
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0]!.task_id, childId);
  assert.equal(blocked[0]!.reason, 'assignee_not_active');

  const alerts = evaluateOperationalAlerts({
    recovery: { runtime: [], runner: [], gates: [], reviews: [], locks: [] },
    gaps: evaluateAuditGaps({ plans, records, sessions: [] }),
    sources: [],
    delegationBlocked: blocked,
    now: new Date(),
    staleAfterSeconds: 3600,
  });
  assert.equal(alerts.counts_by_code.delegation_dispatch_blocked, 1);

  const statusRes = await cli(fixture.root, fixture.env, ['status', '--stale-after', '3600', '--output', 'json']);
  assert.equal(statusRes.code, 0, statusRes.stderr);
  const statusJson = JSON.parse(statusRes.stdout) as { alerts: { counts_by_code: Record<string, number> } };
  assert.equal(statusJson.alerts.counts_by_code.delegation_dispatch_blocked, 1);

  const alertsRes = await cli(fixture.root, fixture.env, ['alerts', '--stale-after', '3600']);
  assert.equal(alertsRes.code, 0, alertsRes.stderr);
  assert.match(alertsRes.stdout, /delegation_dispatch_blocked/);
  assert.match(alertsRes.stdout, /reason=assignee_not_active/);
});

const RELEASE_CONFIG = {
  global_kill_switch: false,
  workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } },
};
const saveFailedSession = (state: string, taskId: string) => saveRuntimeSessionRecord(state, {
  schema_version: 1,
  protocol: GUBERN_RUNTIME_PROTOCOL,
  session_id: '00000000-0000-4000-8000-0000000000ab',
  task_id: taskId,
  workspace_id: WORKSPACE,
  profile_id: 'local-v1',
  command_sha256: '0'.repeat(64),
  status: 'failed',
  started_at: new Date().toISOString(),
} as unknown as RuntimeSessionRecord);
const okExecution = { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000077' };
const eventsOf = async (state: string, type: string) => (await readEventLedger(state)).filter((r) => r.event.event_type === type);

test('ADR-0048 §5: preparo que falha sem criar sessão libera a reivindicação e a filha volta a ser despachável', async (t) => {
  const f = await setupDelegatedFixture(t);
  let calls = 0;
  const dispatcher = await DelegationAutoDispatcher.open(f.state, {
    config: RELEASE_CONFIG,
    executor: async () => {
      calls += 1;
      if (calls === 1) throw new Error('SEM_WORKTREE');
      return okExecution;
    },
  });
  const first = await dispatcher.dispatchTick();
  assert.deepEqual(first.dispatched, []);
  assert.equal(first.refused[0]?.reason, 'prepare_failed');
  const blocked = findBlockedDelegationChildrenFromRecords(await listTaskPlans(f.state), await readEventLedger(f.state));
  assert.equal(blocked[0]?.reason, 'prepare_failed', 'a falha aparece em status/alerts');

  const second = await dispatcher.dispatchTick();
  assert.equal(second.dispatched.length, 1);
  const third = await dispatcher.dispatchTick();
  assert.equal(third.replayed.length, 1);
  assert.equal(calls, 2);
  const ledger = await DelegationDispatchLedger.open(f.state);
  assert.deepEqual(ledger.rejections, []);
  assert.equal(ledger.getByChild(f.childIds[0]!)?.attempt, 2);
});

test('ADR-0048 §5: o tick desiste após 3 preparos falhos, sem regravar recusa; o dono ainda despacha e vê o erro', async (t) => {
  const f = await setupDelegatedFixture(t);
  let fail = true;
  let calls = 0;
  const dispatcher = await DelegationAutoDispatcher.open(f.state, {
    config: RELEASE_CONFIG,
    executor: async () => {
      calls += 1;
      if (fail) throw new Error('SEM_WORKTREE');
      return okExecution;
    },
  });
  for (let i = 0; i < 3; i += 1) await dispatcher.dispatchTick();
  const before = (await readEventLedger(f.state)).length;
  assert.equal((await dispatcher.dispatchTick()).refused[0]?.reason, 'dispatch_attempts_exhausted');
  assert.equal((await readEventLedger(f.state)).length, before);
  assert.equal(calls, 3);

  const byOwner = { owner_id: 'owner-user', task_id: f.childIds[0]! };
  await assert.rejects(() => dispatcher.dispatchByOperator(byOwner), /SEM_WORKTREE/);
  fail = false;
  assert.equal((await dispatcher.dispatchByOperator(byOwner)).dispatched.length, 1);
  assert.equal((await dispatcher.dispatchByOperator(byOwner)).replayed.length, 1);
  assert.equal(calls, 5);
});

test('ADR-0048 §5: reivindicação órfã de um crash espera o prazo antes de ser retomada', async (t) => {
  const f = await setupDelegatedFixture(t);
  // Crash real: o processo some depois da reivindicação, sem gravar a liberação.
  const hung = await DelegationAutoDispatcher.open(f.state, { config: RELEASE_CONFIG, executor: () => new Promise(() => undefined) });
  void hung.dispatchTick();
  while ((await eventsOf(f.state, DELEGATION_DISPATCHED_EVENT)).length === 0) await new Promise((r) => setTimeout(r, 5));

  let calls = 0;
  const executor = async () => { calls += 1; return okExecution; };
  const early = await DelegationAutoDispatcher.open(f.state, { config: RELEASE_CONFIG, executor });
  assert.equal((await early.dispatchTick()).replayed.length, 1);
  assert.equal(calls, 0);

  const later = await DelegationAutoDispatcher.open(f.state, {
    config: RELEASE_CONFIG, executor, now: () => new Date(Date.now() + ORPHAN_CLAIM_AFTER_MS + 1000),
  });
  assert.equal((await later.dispatchTick()).dispatched.length, 1);
  assert.equal(calls, 1);
  assert.equal((await eventsOf(f.state, DELEGATION_DISPATCH_RELEASED_EVENT))[0]?.event.payload.reason, 'orphan_claim');
});

test('ADR-0048 §5: falha depois da sessão criada nunca libera a reivindicação, nem com liberação gravada por fora', async (t) => {
  const f = await setupDelegatedFixture(t);
  const child = f.childIds[0]!;
  let calls = 0;
  const dispatcher = await DelegationAutoDispatcher.open(f.state, {
    config: RELEASE_CONFIG,
    executor: async () => {
      calls += 1;
      await saveFailedSession(f.state, child);
      throw new Error('FALHA_APOS_SESSAO');
    },
  });
  await assert.rejects(() => dispatcher.dispatchTick(), /FALHA_APOS_SESSAO/);
  assert.equal((await eventsOf(f.state, DELEGATION_DISPATCH_RELEASED_EVENT)).length, 0);

  const claim = (await DelegationDispatchLedger.open(f.state)).getByChild(child)!;
  await appendLedgerEvent(f.state, {
    event_type: DELEGATION_DISPATCH_RELEASED_EVENT, workspace_id: WORKSPACE, actor_type: 'system', actor_id: 'x',
    payload: { dispatch_id: claim.dispatch_id, proposal_id: claim.proposal_id, child_task_id: child, attempt: 1, reason: 'prepare_failed', stage: 'tick' },
  });
  assert.equal((await dispatcher.dispatchTick()).replayed.length, 1);
  assert.equal(calls, 1);
});

test('ADR-0048 §6: o replay rejeita liberação forjada', async (t) => {
  const f = await setupDelegatedFixture(t);
  const child = f.childIds[0]!;
  const dispatcher = await DelegationAutoDispatcher.open(f.state, { config: RELEASE_CONFIG, executor: async () => okExecution });
  await dispatcher.dispatchTick();
  const claim = (await DelegationDispatchLedger.open(f.state)).getByChild(child)!;
  const base = { dispatch_id: claim.dispatch_id, proposal_id: claim.proposal_id, child_task_id: child, attempt: 1, reason: 'prepare_failed', stage: 'tick' };
  const forge = (actor_type: 'agent' | 'owner' | 'system', actor_id: string, payload: Record<string, string | number>) => appendLedgerEvent(f.state, {
    event_type: DELEGATION_DISPATCH_RELEASED_EVENT, workspace_id: WORKSPACE, actor_type, actor_id, payload,
  });
  await forge('agent', 'cto', base);
  await forge('owner', 'outro-dono', base);
  await forge('system', 'x', { ...base, attempt: 2 });
  await forge('system', 'x', { ...base, reason: 'qualquer' });
  const ledger = await DelegationDispatchLedger.open(f.state);
  assert.deepEqual(ledger.rejections.map((r) => r.reason), ['actor_not_allowed', 'not_sponsor', 'no_active_claim', 'malformed']);
  assert.equal(ledger.getByChild(child)?.released, null);
});

test('ADR-0048 ponta-a-ponta: Etapa 1 (CLI delegation dispatch) e Etapa 2 (RuntimeBackoffSupervisor.tickOnce) com runtime FAKE', async (t) => {
  // Etapa 1 pela CLI `gubern delegation dispatch` com adapter FAKE
  const f1 = await setupDelegatedFixture(t);
  const child1 = f1.childIds[0]!;
  // Cria o worktree da tarefa filha (pré-requisito do caminho existente `runtime run`)
  assert.equal((await cli(f1.root, f1.env, ['worktree', 'create', child1])).code, 0);

  const cliExecuted: string[] = [];
  const dispatchCli = await cli(
    f1.root,
    f1.env,
    ['delegation', 'dispatch', child1, '--as', 'owner-user', '--profile', 'local-v2-closed', '--output', 'json'],
    fakeCliAdapter(cliExecuted),
  );
  assert.equal(dispatchCli.code, 0, dispatchCli.stderr);
  const parsed = JSON.parse(dispatchCli.stdout) as { dispatched: Array<{ child_task_id: string }>; replayed: unknown[] };
  assert.equal(parsed.dispatched.length, 1);
  assert.equal(parsed.dispatched[0]!.child_task_id, child1);
  assert.deepEqual(cliExecuted, [child1]);

  // Repetição do mesmo comando é replay idempotente sem chamar o adapter de novo
  const replayCli = await cli(
    f1.root,
    f1.env,
    ['delegation', 'dispatch', child1, '--as', 'owner-user', '--profile', 'local-v2-closed', '--output', 'json'],
    fakeCliAdapter(cliExecuted),
  );
  assert.equal(replayCli.code, 0, replayCli.stderr);
  const parsedReplay = JSON.parse(replayCli.stdout) as { dispatched: unknown[]; replayed: Array<{ child_task_id: string }> };
  assert.equal(parsedReplay.dispatched.length, 0);
  assert.equal(parsedReplay.replayed.length, 1);
  assert.deepEqual(cliExecuted, [child1]);

  // Etapa 2 integrada ao RuntimeBackoffSupervisor.tickOnce()
  const f2 = await setupDelegatedFixture(t);
  const child2 = f2.childIds[0]!;
  const supExecuted: string[] = [];
  const autoDispatcher = await DelegationAutoDispatcher.open(f2.state, {
    config: { global_kill_switch: false, workspaces: { [WORKSPACE]: { enabled: true, max_dispatches_per_tick: 2, max_concurrent_children: 2 } } },
    executor: async (c) => {
      supExecuted.push(c.child_task_id);
      return { status: 'succeeded', session_id: '00000000-0000-4000-8000-000000000055' };
    },
  });
  const supervisor = new RuntimeBackoffSupervisor({
    stateDirectory: f2.state,
    delegate: async () => { throw new Error('não deveria fazer auto-retry sem sessões interrupted'); },
    delegationAutoDispatch: async () => { await autoDispatcher.dispatchTick(); },
  });
  await supervisor.tickOnce();
  assert.deepEqual(supExecuted, [child2]);
  // Segundo tick é replay no-op: nunca reexecuta
  await supervisor.tickOnce();
  assert.deepEqual(supExecuted, [child2]);

  // Conferência de que nenhum texto livre (objective) vazou no evento agent.delegation_dispatched
  const dispatchEvents = (await readEventLedger(f2.state))
    .map((r) => r.event)
    .filter((e) => e.event_type === DELEGATION_DISPATCHED_EVENT);
  assert.equal(dispatchEvents.length, 1);
  assert.equal(JSON.stringify(dispatchEvents[0]).includes('Executar diagnóstico'), false);
});

// AUTO-37 (Frente 251-AUTO): resíduos (c)/(d)/(e) da revisão C9-01 (Frente 218-AUTO),
// cada um com o vetor que falhava antes da correção mínima fail-closed.

test('AUTO-37 (i) replay: batch_limit acima do teto e batch_index acima do limite rejeitam como malformed', async (t) => {
  const f = await setupDelegatedFixture(t);
  const childId = f.childIds[0]!;
  const propId = f.proposalIds[0]!;
  const base = {
    dispatch_id: delegationDispatchId(propId, childId),
    proposal_id: propId,
    child_task_id: childId,
    parent_task_id: f.taskId,
    from_agent: 'ceo',
    to_agent: 'cto',
    risk_level: 'L1',
    max_estimated_cost: 2,
    currency: 'USD',
    stage: 'tick',
    batch_index: 1,
    batch_limit: 2,
  };
  const forged = {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'system',
    actor_id: 'gubern-delegation-supervisor',
  } as const;
  await appendLedgerEvent(f.state, { ...forged, payload: { ...base, batch_limit: 11 } });
  await appendLedgerEvent(f.state, { ...forged, payload: { ...base, batch_index: 3, batch_limit: 2 } });
  const audit = await DelegationDispatchLedger.open(f.state);
  assert.deepEqual(audit.rejections.map((r) => r.reason), ['malformed', 'malformed']);
  assert.equal(audit.getByChild(childId), null);
});

test('AUTO-37 (i) replay: despacho gravado antes de a proposta virar delegated é rejeitado mesmo com o estado final válido', async (t) => {
  const f = await setupDelegatedFixture(t, { mode: 'approval' });
  const propId = f.proposalIds[0]!;
  const childId = delegatedTaskId(f.taskId, 'child-req-1');
  // A delegação direta grava agent.delegated antes do despacho forjado; a resolução
  // delegated da proposta só vem depois, com a aprovação do dono abaixo.
  const book = await DelegationBook.open(f.state);
  const direct = await book.delegate({
    parent_task_id: f.taskId,
    request_id: 'child-req-1',
    from_agent: 'ceo',
    to_agent: 'cto',
    objective: 'Executar diagnóstico automatizado seguro.',
    acceptance_criteria: ['Relatório técnico validado'],
    constraints: [],
    context_refs: [],
    risk_level: 'L1',
    max_estimated_cost: 2,
    max_runtime_seconds: 600,
  });
  assert.equal(direct.status, 'delegated');
  await appendLedgerEvent(f.state, {
    event_type: DELEGATION_DISPATCHED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: 'system',
    actor_id: 'gubern-delegation-supervisor',
    payload: {
      dispatch_id: delegationDispatchId(propId, childId),
      proposal_id: propId,
      child_task_id: childId,
      parent_task_id: f.taskId,
      from_agent: 'ceo',
      to_agent: 'cto',
      risk_level: 'L1',
      max_estimated_cost: 2,
      currency: 'USD',
      stage: 'tick',
      batch_index: 1,
      batch_limit: 2,
    },
  });
  const proposals = await DelegationProposals.open(f.state);
  const approved = await proposals.approve(propId, 'owner-user');
  assert.equal(approved.status, 'delegated');
  assert.equal(approved.child_task_id, childId);
  const audit = await DelegationDispatchLedger.open(f.state);
  assert.equal(audit.getByChild(childId), null);
  assert.deepEqual(audit.rejections.map((r) => r.reason), ['proposal_not_yet_applied']);
});

test('AUTO-37 (ii) Etapa 1 grava batch_limit igual ao lote tentado no workspace, não o teto genérico', async (t) => {
  const f = await setupDelegatedFixture(t, {
    proposals: [makeProposal(), makeProposal({ request_id: 'child-req-2' })],
  });
  assert.equal(f.childIds.length, 2);
  const executed: string[] = [];
  const dispatcher = await DelegationAutoDispatcher.open(f.state, {
    config: RELEASE_CONFIG,
    executor: async (candidate) => {
      executed.push(candidate.child_task_id);
      return okExecution;
    },
  });
  const result = await dispatcher.dispatchByOperator({ owner_id: 'owner-user' });
  assert.deepEqual([...executed].sort(), [...f.childIds].sort());
  assert.equal(result.dispatched.length, 2);
  const audit = await DelegationDispatchLedger.open(f.state);
  assert.deepEqual(audit.rejections, []);
  const records = [audit.getByChild(f.childIds[0]!), audit.getByChild(f.childIds[1]!)];
  assert.deepEqual(records.map((r) => r?.batch_limit), [2, 2]);
  assert.deepEqual(records.map((r) => r?.batch_index).sort(), [1, 2]);
});

test('AUTO-37 (iii) recusa repetida no tick não é re-auditada, mas segue nomeada no resultado', async (t) => {
  const f = await setupDelegatedFixture(t);
  const roster = await DurableAgentRoster.open(f.state);
  await roster.retire('cto', OWNER);
  const dispatcher = await DelegationAutoDispatcher.open(f.state, {
    config: RELEASE_CONFIG,
    executor: async () => okExecution,
  });
  const first = await dispatcher.dispatchTick();
  const second = await dispatcher.dispatchTick();
  assert.equal(first.refused[0]?.reason, 'assignee_not_active');
  assert.equal(second.refused[0]?.reason, 'assignee_not_active');
  const events = (await readEventLedger(f.state))
    .filter((r) => r.event.event_type === DELEGATION_DISPATCH_REFUSED_EVENT
      && r.event.payload.child_task_id === f.childIds[0]);
  assert.equal(events.length, 1);
});

test('AUTO-37 (iv) findBlocked: ator de agente, reason hostil e proposal_id forjado não projetam', async (t) => {
  const f = await setupDelegatedFixture(t);
  const childId = f.childIds[0]!;
  const propId = f.proposalIds[0]!;
  const refusedBy = (actorType: 'system' | 'agent', reason: string, proposal: string) => appendLedgerEvent(f.state, {
    event_type: DELEGATION_DISPATCH_REFUSED_EVENT,
    workspace_id: WORKSPACE,
    actor_type: actorType,
    actor_id: actorType === 'system' ? 'gubern-delegation-supervisor' : 'cto',
    payload: { child_task_id: childId, proposal_id: proposal, reason, stage: 'tick' },
  });
  await refusedBy('system', 'assignee_not_active', 'forged-proposal');
  let blocked = findBlockedDelegationChildrenFromRecords(await listTaskPlans(f.state), await readEventLedger(f.state));
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0]?.reason, 'assignee_not_active');
  assert.equal(blocked[0]?.proposal_id, null);

  await refusedBy('system', 'proposal_text_tampered', propId);
  blocked = findBlockedDelegationChildrenFromRecords(await listTaskPlans(f.state), await readEventLedger(f.state));
  assert.equal(blocked[0]?.reason, 'proposal_text_tampered');
  assert.equal(blocked[0]?.proposal_id, propId);

  await refusedBy('agent', 'owner_quota_denied', propId);
  await refusedBy('system', 'X'.repeat(200), propId);
  blocked = findBlockedDelegationChildrenFromRecords(await listTaskPlans(f.state), await readEventLedger(f.state));
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0]?.reason, 'proposal_text_tampered');
  assert.equal(blocked[0]?.proposal_id, propId);
});
