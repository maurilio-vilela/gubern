import test from 'node:test';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { computeSkillDigest } from '../src/skill-integrity.js';
import { transitionTask } from '../src/task-scheduler.js';

const execFileAsync = promisify(execFile);

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}
const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [{
    id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
    default_branch: 'main', context_sources: ['AGENTS.md', 'docs/**', '.agents/skills/**', '.env'], policy: 'firmvs-engineering',
    authority_domain: 'product_workspace', enabled: true,
  }],
});

async function initializeGitRepository(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  const run = async (args: string[]) => execFileAsync('git', args, {
    cwd: directory,
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
    encoding: 'utf8',
  });
  await run(['init', '--initial-branch=main']);
  await run(['config', 'user.name', 'GUBERN Test']);
  await run(['config', 'user.email', 'gubern-test@example.invalid']);
  await writeFile(join(directory, 'README.md'), '# Test workspace\\n');
  await run(['add', 'README.md']);
  await run(['commit', '-m', 'initial test commit']);
}

async function setup(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  return root;
}

test('init creates configuration and refuses to overwrite it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-init-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const first = capture(root);
  assert.equal(await runCli(['init'], first.io), 0);
  assert.match(first.output().stdout, /GUBERN inicializado/);
  const runnerProfilesPath = join(root, '.gubern', 'runner-profiles.yaml');
  assert.equal(await readFile(runnerProfilesPath, 'utf8'), 'version: 1\nprofiles: []\n');
  assert.equal((await stat(runnerProfilesPath)).mode & 0o777, 0o600);
  const gatesPath = join(root, '.gubern', 'gates.yaml');
  assert.equal(await readFile(gatesPath, 'utf8'), 'version: 1\ngates: []\n');
  assert.equal((await stat(gatesPath)).mode & 0o777, 0o600);
  const reviewersPath = join(root, '.gubern', 'reviewers.yaml');
  assert.equal(await readFile(reviewersPath, 'utf8'), 'version: 1\nreviewers: []\n');
  assert.equal((await stat(reviewersPath)).mode & 0o777, 0o600);
  const skillsPath = join(root, '.gubern', 'skills.yaml');
  assert.equal(await readFile(skillsPath, 'utf8'), 'version: 1\nskills: []\n');
  assert.equal((await stat(skillsPath)).mode & 0o777, 0o600);
  const connectorsPath = join(root, '.gubern', 'connectors.yaml');
  assert.equal(await readFile(connectorsPath, 'utf8'), 'version: 1\nconnectors: []\n');
  assert.equal((await stat(connectorsPath)).mode & 0o777, 0o600);
  const bridgeAccessPath = join(root, '.gubern', 'bridge-access.yaml');
  assert.equal(await readFile(bridgeAccessPath, 'utf8'), 'version: 1\ngrants: []\n');
  assert.equal((await stat(bridgeAccessPath)).mode & 0o777, 0o600);
  const routingPath = join(root, 'config', 'model-routing.yaml');
  assert.match(await readFile(routingPath, 'utf8'), /architecture-planning/);
  assert.equal((await stat(routingPath)).mode & 0o777, 0o600);
  const routing = capture(root);
  assert.equal(await runCli(['route', 'validate'], routing.io), 0);
  assert.match(routing.output().stdout, /dispatch não está implementado/);
  const runnerProfiles = capture(root);
  assert.equal(await runCli(['runner', 'profiles'], runnerProfiles.io), 0);
  assert.match(runnerProfiles.output().stdout, /Nenhum perfil autorizado/);
  assert.match(await readFile(join(root, 'config', 'workspaces.yaml'), 'utf8'), /workspaces: \[\]/);
  const second = capture(root);
  assert.equal(await runCli(['init'], second.io), 1);
  assert.match(second.output().stderr, /não foi sobrescrita/);
});

test('recovery history commands are read-only and report empty local state cleanly', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-recovery-history-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  assert.equal(await runCli(['init'], capture(root).io), 0);
  for (const [command, expected] of [
    [['runtime', 'list'], /Nenhuma Runtime Session/],
    [['runner', 'runs'], /Nenhuma execução runner/],
    [['gate', 'checks'], /Nenhum gate check/],
    [['review', 'history'], /Nenhuma revisão/],
  ] as const) {
    const result = capture(root);
    assert.equal(await runCli([...command], result.io), 0);
    assert.match(result.output().stdout, expected);
    assert.equal(result.output().stderr, '');
  }
});

test('doctor inspects absent local state without creating it', async (t) => {
  const root = await setup(t);
  const result = capture(root);
  assert.equal(await runCli(['doctor'], result.io), 0);
  assert.match(result.output().stdout, /Sem estado local inicializado/);
  await assert.rejects(stat(join(root, '.gubern')));
});

test('doctor --output json projects the same diagnosis read-only and fails closed on invalid output', async (t) => {
  const root = await setup(t);
  const result = capture(root);
  assert.equal(await runCli(['doctor', '--output', 'json'], result.io), 0);
  assert.equal(result.output().stderr, '');
  const report = JSON.parse(result.output().stdout) as {
    read_only: boolean; configuration_valid: boolean; registry_workspaces: number; node_version: string;
    workspaces: Array<{ id: string; status: string }>;
    recovery: {
      inspected: boolean; state_present: boolean;
      pending_counts: Record<string, number>; pending_total: number; pending: unknown[];
      locks_total: number; locks: unknown[]; near_capacity: unknown[];
    };
  };
  assert.equal(report.read_only, true);
  assert.equal(report.configuration_valid, true);
  assert.equal(report.registry_workspaces, 1);
  assert.match(report.node_version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(report.workspaces, [{ id: 'firmvs', status: 'not-configured' }]);
  assert.deepEqual(report.recovery, {
    inspected: true, state_present: false,
    pending_counts: { runtime: 0, runner: 0, gates: 0, reviews: 0 },
    pending_total: 0, pending: [], locks_total: 0, locks: [], near_capacity: [],
  });
  await assert.rejects(stat(join(root, '.gubern')));

  for (const [args, pattern] of [
    [['--output', 'yaml'], /doctor aceita somente --output json/],
    [['--output'], /A opção --output precisa de um valor/],
    [['extra', '--output', 'json'], /doctor aceita somente --config e --output json/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['doctor', ...args], rejected.io), 1);
    assert.equal(rejected.output().stdout, '');
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));
});

test('doctor refuses to inspect local state through an escaping symlink', async (t) => {
  const root = await setup(t);
  const outside = await mkdtemp(join(tmpdir(), 'gubern-doctor-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  await mkdir(join(outside, '.gubern'), { mode: 0o700 });
  await symlink(join(outside, '.gubern'), join(root, '.gubern'));
  const result = capture(root);
  assert.equal(await runCli(['doctor'], result.io), 1);
  assert.match(result.output().stderr, /state_dir resolve para fora da raiz/);
});

test('doctor and recovery plan inspect local execution state without modifying it; history filters select matching records', async (t) => {
  const root = await setup(t);
  const state = join(root, '.gubern');
  const taskA = 'task_11111111-1111-4111-8111-111111111111';
  const taskB = 'task_22222222-2222-4222-8222-222222222222';
  const runtimeA = '31111111-1111-4111-8111-111111111111';
  const runtimeB = '32222222-2222-4222-8222-222222222222';
  const runtimeC = '33333333-3333-4333-8333-333333333333';
  const runA = '41111111-1111-4111-8111-111111111111';
  const runB = '42222222-2222-4222-8222-222222222222';
  const gateA = '51111111-1111-4111-8111-111111111111';
  const gateB = '52222222-2222-4222-8222-222222222222';
  const reviewA = '61111111-1111-4111-8111-111111111111';
  const reviewB = '62222222-2222-4222-8222-222222222222';
  const started = '2026-12-12T12:00:00.000Z';
  const jsonDir = async (name: string) => { const path = join(state, name); await mkdir(path, { recursive: true, mode: 0o700 }); return path; };
  const put = async (directory: string, id: string, value: unknown) =>
    writeFile(join(directory, id + '.json'), JSON.stringify(value), { mode: 0o600 });
  const runtime = await jsonDir('runtime-sessions');
  const runner = await jsonDir('runs');
  const gates = await jsonDir('gate-checks');
  const reviews = await jsonDir('reviews');
  const usage = { input_tokens: 10, output_tokens: 20, estimated_cost: 0.25, currency: 'USD', runtime_seconds: 3 };
  for (const [id, task, status] of [[runtimeA, taskA, 'running'], [runtimeB, taskB, 'succeeded']] as const) {
    await put(runtime, id, {
      schema_version: 1, protocol: 'gubern.runtime.v1', session_id: id, task_id: task,
      workspace_id: 'firmvs', profile_id: 'worker', command_sha256: 'a'.repeat(64), status, started_at: started,
      ...(id === runtimeA ? usage : {}),
    });
  }
  await put(runtime, runtimeC, {
    schema_version: 2, protocol: 'gubern.runtime.v1', session_id: runtimeC, task_id: taskB,
    workspace_id: 'firmvs', profile_id: 'worker', command_sha256: 'a'.repeat(64),
    dispatch_id: 'd'.repeat(64), request_sha256: 'e'.repeat(64),
    limits: { timeout_seconds: 300, cpu_seconds: 240, memory_mb: 2048, process_limit: 64, file_size_mb: 512, max_output_bytes: 262144 },
    status: 'interrupted', started_at: started, recovered_at: started,
    recovery_reason: 'operator_confirmed_process_stopped',
  });
  for (const [id, task, status] of [[runA, taskA, 'running'], [runB, taskB, 'completed']] as const) {
    await put(runner, id, {
      schema_version: 1, run_id: id, task_id: task, workspace_id: 'firmvs', profile_id: 'checks',
      command_sha256: 'b'.repeat(64), status, started_at: started,
      // Frente 81: registro terminal na forma do writer (todos os campos de
      // resultado presentes); `running` não carrega nenhum.
      ...(status === 'completed'
        ? { finished_at: started, duration_ms: 1, exit_code: 0, signal: null, stdout_bytes: 0, stderr_bytes: 0 }
        : {}),
    });
  }
  for (const [id, task, status] of [[gateA, taskA, 'running'], [gateB, taskB, 'passed']] as const) {
    await put(gates, id, {
      schema_version: 1, check_id: id, task_id: task, workspace_id: 'firmvs', status,
      started_at: started,
      ...(status === 'passed' ? { finished_at: started } : {}),
      gates: status === 'passed' ? [{
        gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
        command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 0, signal: null,
        stdout_bytes: 0, stderr_bytes: 0,
      }] : [],
    });
  }
  const reviewRecord = (id: string, task: string, status: 'running' | 'completed') => ({
    schema_version: 1, protocol: 'gubern.review.v1', review_id: id, task_id: task, workspace_id: 'firmvs',
    report_id: '71111111-1111-4111-8111-111111111111', reviewer_id: 'reviewer', profile_id: 'worker',
    command_sha256: 'c'.repeat(64), status, runner_status: status === 'running' ? 'not_started' : 'completed',
    exit_code: status === 'running' ? null : 0, duration_ms: status === 'running' ? 0 : 1,
    started_at: started, ...(status === 'completed' ? { finished_at: started } : {}), findings: [],
  });
  await put(reviews, reviewA, reviewRecord(reviewA, taskA, 'running'));
  await put(reviews, reviewB, reviewRecord(reviewB, taskB, 'completed'));
  const runnerLocks = await jsonDir('runner-locks');
  await writeFile(join(runnerLocks, 'firmvs-' + taskA + '.lock'), JSON.stringify({
    workspace_id: 'firmvs', task_id: taskA, pid: 12345, started_at: started,
  }), { mode: 0o600 });
  const runtimeLocks = await jsonDir('runtime-locks');
  await writeFile(join(runtimeLocks, runtimeC + '.lock'), JSON.stringify({
    schema_version: 1, operation_id: '34444444-4444-4444-8444-444444444444', session_id: runtimeC,
    task_id: taskB, workspace_id: 'firmvs', operation: 'recover', started_at: started,
  }), { mode: 0o600 });
  const planDirectory = await jsonDir('plans');
  const planLock = join(planDirectory, '.' + taskA + '.lock');
  await writeFile(planLock, '', { mode: 0o600 });

  const cases = [
    [['runtime', 'list', '--task', taskA, '--status', 'running'], runtimeA, runtimeB],
    [['runner', 'runs', '--task', taskA, '--status', 'running', '--limit', '1'], runA, runB],
    [['gate', 'checks', '--task', taskA, '--status', 'running'], gateA, gateB],
    [['review', 'history', '--task', taskA, '--status', 'running'], reviewA, reviewB],
  ] as const;
  for (const [command, included, excluded] of cases) {
    const result = capture(root);
    assert.equal(await runCli([...command], result.io), 0);
    assert.match(result.output().stdout, new RegExp(included));
    assert.doesNotMatch(result.output().stdout, new RegExp(excluded));
  }

  const usageList = capture(root);
  assert.equal(await runCli(['runtime', 'list', '--task', taskA, '--status', 'running'], usageList.io), 0);
  assert.match(usageList.output().stdout, new RegExp(runtimeA));
  assert.match(usageList.output().stdout,
    /Uso reportado pelo worker: input_tokens=10 \| output_tokens=20 \| estimated_cost=0\.25 \| currency=USD \| runtime_seconds=3/);
  assert.doesNotMatch(usageList.output().stdout, new RegExp(runtimeB));

  const noUsage = capture(root);
  assert.equal(await runCli(['runtime', 'list', '--task', taskB, '--status', 'succeeded'], noUsage.io), 0);
  assert.match(noUsage.output().stdout, new RegExp(runtimeB));
  assert.doesNotMatch(noUsage.output().stdout, /Uso reportado pelo worker/);
  assert.doesNotMatch(noUsage.output().stdout, /input_tokens|estimated_cost|currency=|runtime_seconds=/);

  const interrupted = capture(root);
  assert.equal(await runCli(['runtime', 'list', '--status', 'interrupted'], interrupted.io), 0);
  assert.match(interrupted.output().stdout, new RegExp(runtimeC));
  assert.doesNotMatch(interrupted.output().stdout, new RegExp(runtimeA));
  assert.doesNotMatch(interrupted.output().stdout, new RegExp(runtimeB));

  const doctor = capture(root);
  assert.equal(await runCli(['doctor'], doctor.io), 0);
  assert.match(doctor.output().stdout, /Registros não finais: runtime 1, runner 1, gates 1, revisões 1/);
  assert.match(doctor.output().stdout, /Locks encontrados: 3/);
  assert.match(doctor.output().stdout, /runtime-session/);
  assert.match(doctor.output().stdout, /podem estar ativos ou ter sido interrompidos/);
  const doctorJson = capture(root);
  assert.equal(await runCli(['doctor', '--output', 'json'], doctorJson.io), 0);
  assert.equal(doctorJson.output().stderr, '');
  const doctorReport = JSON.parse(doctorJson.output().stdout) as {
    read_only: boolean; registry_workspaces: number;
    workspaces: Array<{ id: string; status: string }>;
    recovery: {
      inspected: boolean; state_present: boolean;
      pending_counts: Record<string, number>; pending_total: number;
      pending: Array<{ kind: string; id: string; task_id: string; status: string }>;
      locks_total: number;
      locks: Array<{ kind: string; name: string; task_id?: string; workspace_id?: string; pid?: number; metadata: string }>;
      near_capacity: unknown[];
    };
  };
  assert.equal(doctorReport.read_only, true);
  assert.equal(doctorReport.registry_workspaces, 1);
  assert.deepEqual(doctorReport.workspaces, [{ id: 'firmvs', status: 'not-configured' }]);
  assert.equal(doctorReport.recovery.inspected, true);
  assert.equal(doctorReport.recovery.state_present, true);
  assert.deepEqual(doctorReport.recovery.pending_counts, { runtime: 1, runner: 1, gates: 1, reviews: 1 });
  assert.equal(doctorReport.recovery.pending_total, 4);
  assert.equal(doctorReport.recovery.pending.length, 4);
  assert.ok(doctorReport.recovery.pending.some(
    (entry) => entry.kind === 'runtime' && entry.id === runtimeA && entry.status === 'running' && entry.task_id === taskA));
  assert.equal(doctorReport.recovery.locks_total, 3);
  assert.equal(doctorReport.recovery.locks.length, 3);
  assert.ok(doctorReport.recovery.locks.some((lock) => lock.kind === 'runtime-session' && lock.task_id === taskB));
  assert.ok(doctorReport.recovery.locks.some((lock) => lock.kind === 'execution' && lock.pid === 12345));
  assert.deepEqual(doctorReport.recovery.near_capacity, []);
  const plan = capture(root);
  assert.equal(await runCli(['recovery', 'plan'], plan.io), 0);
  assert.match(plan.output().stdout, /PID isolado não é prova/);
  assert.match(plan.output().stdout, /finalização\/recuperação/);
  assert.match(plan.output().stdout, /não altera estado, não remove locks/);
  assert.equal((await readdir(join(state, 'runner-locks'))).length, 1);
  assert.equal((await readdir(join(state, 'runtime-locks'))).length, 1);
  assert.equal(await readFile(planLock, 'utf8'), '');

  const invalid = capture(root);
  assert.equal(await runCli(['runner', 'runs', '--status', 'unknown'], invalid.io), 1);
  assert.match(invalid.output().stderr, /--status inválido/);
  const badLimit = capture(root);
  assert.equal(await runCli(['runtime', 'list', '--limit', '201'], badLimit.io), 1);
  assert.match(badLimit.output().stderr, /inteiro entre 1 e 200/);
});

test('runtime list filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const emptyMessage = 'Nenhuma Runtime Session registrada.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['runtime', 'list'], ['runtime', 'list', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Registra dialogix/mundo no registry (o setup padrão só traz firmvs) para
  // o filtro por workspace, o sem casamento e o workspace não configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const state = join(root, '.gubern');
  const runtimeDir = join(state, 'runtime-sessions');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const taskA = 'task_11111111-1111-4111-8111-111111111111';
  const taskB = 'task_22222222-2222-4222-8222-222222222222';
  const runtimeA = '31111111-1111-4111-8111-111111111111';
  const runtimeB = '32222222-2222-4222-8222-222222222222';
  const runtimeC = '33333333-3333-4333-8333-333333333333';
  const put = async (id: string, task: string, workspace: string, status: string, started: string) =>
    writeFile(join(runtimeDir, id + '.json'), JSON.stringify({
      schema_version: 1, protocol: 'gubern.runtime.v1', session_id: id, task_id: task,
      workspace_id: workspace, profile_id: 'worker', command_sha256: 'a'.repeat(64), status, started_at: started,
    }), { mode: 0o600 });
  // Datas distintas: a ordenação decrescente põe dialogix primeiro, então o
  // teste de --limit prova que o limite é aplicado depois do filtro.
  await put(runtimeA, taskA, 'firmvs', 'running', '2026-12-12T12:00:00.000Z');
  await put(runtimeB, taskB, 'dialogix', 'succeeded', '2026-12-14T12:00:00.000Z');
  await put(runtimeC, taskB, 'firmvs', 'succeeded', '2026-12-13T12:00:00.000Z');

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['runtime', 'list']);
  assert.match(all, new RegExp(runtimeA));
  assert.match(all, new RegExp(runtimeB));
  assert.match(all, new RegExp(runtimeC));
  const byWorkspace = await listOutput(['runtime', 'list', '--workspace', 'firmvs']);
  assert.match(byWorkspace, new RegExp(runtimeA));
  assert.match(byWorkspace, new RegExp(runtimeC));
  assert.doesNotMatch(byWorkspace, new RegExp(runtimeB));
  const dialogix = await listOutput(['runtime', 'list', '--workspace', 'dialogix']);
  assert.match(dialogix, new RegExp(runtimeB));
  assert.doesNotMatch(dialogix, new RegExp(runtimeA));
  const combinedStatus = await listOutput(['runtime', 'list', '--workspace', 'firmvs', '--status', 'succeeded']);
  assert.match(combinedStatus, new RegExp(runtimeC));
  assert.doesNotMatch(combinedStatus, new RegExp(runtimeA));
  assert.doesNotMatch(combinedStatus, new RegExp(runtimeB));
  const combinedTask = await listOutput(['runtime', 'list', '--workspace', 'firmvs', '--task', taskA]);
  assert.match(combinedTask, new RegExp(runtimeA));
  assert.doesNotMatch(combinedTask, new RegExp(runtimeC));
  const limited = await listOutput(['runtime', 'list', '--workspace', 'firmvs', '--limit', '1']);
  assert.match(limited, new RegExp(runtimeC));
  assert.doesNotMatch(limited, new RegExp(runtimeB));
  assert.match(limited, /Exibindo 1 de 2 sessões correspondentes/);
  assert.equal(await listOutput(['runtime', 'list', '--workspace', 'mundo']), 'Nenhuma Runtime Session corresponde ao filtro.\n');

  // A filtragem não escreve nem remove registros persistidos.
  const before = await readFile(join(runtimeDir, runtimeB + '.json'), 'utf8');
  await listOutput(['runtime', 'list', '--workspace', 'firmvs']);
  assert.equal(await readFile(join(runtimeDir, runtimeB + '.json'), 'utf8'), before);
  assert.equal((await readdir(runtimeDir)).length, 3);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['runtime', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para runtime list/);
  const unknownFilterWorkspace = capture(root, env);
  assert.equal(await runCli(['runtime', 'list', '--workspace', 'unconfigured'], unknownFilterWorkspace.io), 1);
  assert.match(unknownFilterWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['runtime', 'list', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['runtime', 'list', '--risk', 'low'], badOption.io), 1);
  assert.match(badOption.output().stderr, /runtime list aceita somente --config, --task, --status, --limit, --output e --workspace/);
  const badStatus = capture(root, env);
  assert.equal(await runCli(['runtime', 'list', '--workspace', 'firmvs', '--status', 'unknown'], badStatus.io), 1);
  assert.match(badStatus.output().stderr, /--status inválido para runtime list/);
});

test('runtime cost aggregates worker-reported usage read-only with unverified labelling and fails closed', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };

  // Projeto sem estado: relatório de zeros honestos (texto e JSON) sem criar
  // `.gubern`, inclusive com filtro de workspace válido no registry.
  const emptyText = capture(root, env);
  assert.equal(await runCli(['runtime', 'cost'], emptyText.io), 0, emptyText.output().stderr);
  assert.match(emptyText.output().stdout, /cost_verification: unverified/);
  assert.match(emptyText.output().stdout, /official_billing: false/);
  assert.match(emptyText.output().stdout, /Nenhuma Runtime Session no escopo/);
  const emptyJsonRun = capture(root, env);
  assert.equal(await runCli(['runtime', 'cost', '--workspace', 'firmvs', '--output', 'json'], emptyJsonRun.io), 0, emptyJsonRun.output().stderr);
  const emptyReport = JSON.parse(emptyJsonRun.output().stdout) as Record<string, unknown>;
  assert.equal(emptyReport.sessions_checked, 0);
  assert.equal(emptyReport.sessions_in_scope, 0);
  assert.equal(emptyReport.usage_unknown, 0);
  assert.equal(emptyReport.complete, true);
  assert.equal(emptyReport.cost_verification, 'unverified');
  assert.equal(emptyReport.cost_source, 'worker_reported');
  assert.equal(emptyReport.official_billing, false);
  assert.deepEqual(emptyReport.workspaces, []);
  await assert.rejects(stat(join(root, '.gubern')));

  // Registry com dialogix/mundo além do firmvs do setup padrão.
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  }));

  const state = join(root, '.gubern');
  const runtimeDir = join(state, 'runtime-sessions');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const started = '2026-12-12T12:00:00.000Z';
  const put = async (id: string, workspace: string, usage: Record<string, unknown>) =>
    writeFile(join(runtimeDir, id + '.json'), JSON.stringify({
      schema_version: 1, protocol: 'gubern.runtime.v1', session_id: id,
      task_id: 'task_11111111-1111-4111-8111-111111111111',
      workspace_id: workspace, profile_id: 'worker', command_sha256: 'a'.repeat(64),
      status: 'succeeded', started_at: started, ...usage,
    }), { mode: 0o600 });
  const full = (cost: number, currency: string) => ({
    input_tokens: 10, output_tokens: 20, estimated_cost: cost, currency, runtime_seconds: 3,
  });
  await put('31111111-1111-4111-8111-111111111111', 'firmvs', full(0.25, 'USD'));
  await put('32222222-2222-4222-8222-222222222222', 'firmvs', { ...full(2, 'BRL'), input_tokens: 1, output_tokens: 2, runtime_seconds: 1 });
  await put('33333333-3333-4333-8333-333333333333', 'dialogix', full(0.5, 'USD'));
  await put('34444444-4444-4444-8444-444444444444', 'firmvs', {});
  await put('35555555-5555-4555-8555-555555555555', 'firmvs', { estimated_cost: 9 });

  const text = capture(root, env);
  assert.equal(await runCli(['runtime', 'cost'], text.io), 0, text.output().stderr);
  assert.match(text.output().stdout, /cost_verification: unverified; fonte: worker_reported; official_billing: false/);
  assert.match(text.output().stdout, /complete: false/);
  assert.match(text.output().stdout, /workspace=firmvs sessions=4 with_usage=3 usage_unknown=1 input_tokens=11 \(reported: 2\) output_tokens=22 \(reported: 2\) runtime_seconds=4 \(reported: 2\) estimated_cost_without_currency=1 currency_without_estimated_cost=0/);
  assert.match(text.output().stdout, /USD: estimated_cost_total=0\.25 reported_sessions=1 cost_verification=unverified/);
  assert.match(text.output().stdout, /BRL: estimated_cost_total=2 reported_sessions=1 cost_verification=unverified/);
  assert.match(text.output().stdout, /workspace=dialogix sessions=1 with_usage=1 usage_unknown=0/);
  assert.match(text.output().stdout, /ausente nunca é tratado como zero/);

  const before = await readFile(join(runtimeDir, '31111111-1111-4111-8111-111111111111.json'), 'utf8');
  const filtered = capture(root, env);
  assert.equal(await runCli(['runtime', 'cost', '--workspace', 'firmvs', '--output', 'json'], filtered.io), 0, filtered.output().stderr);
  const report = JSON.parse(filtered.output().stdout) as {
    sessions_checked: number; sessions_in_scope: number; usage_unknown: number; complete: boolean;
    workspaces: Array<Record<string, unknown>>;
  };
  assert.equal(report.sessions_checked, 5);
  assert.equal(report.sessions_in_scope, 4);
  assert.equal(report.usage_unknown, 1);
  assert.equal(report.complete, false);
  assert.equal(report.workspaces.length, 1);
  assert.deepEqual(report.workspaces[0]!.costs_by_currency, [
    { currency: 'BRL', estimated_cost_total: 2, sessions_reported: 1 },
    { currency: 'USD', estimated_cost_total: 0.25, sessions_reported: 1 },
  ]);
  // Somente leitura: nenhum arquivo alterado/criado, nenhum evento gravado.
  assert.equal(await readFile(join(runtimeDir, '31111111-1111-4111-8111-111111111111.json'), 'utf8'), before);
  assert.deepEqual(await readdir(state), ['runtime-sessions']);

  const emptyWorkspace = capture(root, env);
  assert.equal(await runCli(['runtime', 'cost', '--workspace', 'mundo', '--output', 'json'], emptyWorkspace.io), 0, emptyWorkspace.output().stderr);
  const emptyFiltered = JSON.parse(emptyWorkspace.output().stdout) as Record<string, unknown>;
  assert.equal(emptyFiltered.sessions_in_scope, 0);
  assert.equal(emptyFiltered.complete, true);
  assert.deepEqual(emptyFiltered.workspaces, []);

  const invalidCases: Array<[string[], RegExp]> = [
    [['runtime', 'cost', '--workspace', 'Firmvs'], /--workspace inválido para runtime cost/],
    [['runtime', 'cost', '--workspace', 'unconfigured'], /Workspace não consta no registry configurado/],
    [['runtime', 'cost', '--workspace', 'firmvs', '--workspace', 'firmvs'], /só pode ser informada uma vez/],
    [['runtime', 'cost', '--output', 'yaml'], /runtime cost aceita somente --output json/],
    [['runtime', 'cost', '--risk', 'low'], /runtime cost aceita somente --config, --workspace e --output json/],
    [['runtime', 'cost', '--limit', '1'], /runtime cost aceita somente --config, --workspace e --output json/],
  ];
  for (const [args, expected] of invalidCases) {
    const invalid = capture(root, env);
    assert.equal(await runCli(args, invalid.io), 1, args.join(' '));
    assert.match(invalid.output().stderr, expected);
    assert.equal(invalid.output().stdout, '');
  }

  // Sessão inválida persistida falha fechado antes de qualquer relatório.
  await put('36666666-6666-4666-8666-666666666666', 'firmvs', { estimated_cost: 1, currency: 'usd' });
  const corrupt = capture(root, env);
  assert.equal(await runCli(['runtime', 'cost'], corrupt.io), 1);
  assert.equal(corrupt.output().stdout, '');
});

test('runner runs filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const emptyMessage = 'Nenhuma execução runner registrada.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['runner', 'runs'], ['runner', 'runs', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Registra dialogix/mundo no registry (o setup padrão só traz firmvs) para
  // o filtro por workspace, o sem casamento e o workspace não configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const state = join(root, '.gubern');
  const runsDir = join(state, 'runs');
  await mkdir(runsDir, { recursive: true, mode: 0o700 });
  const taskA = 'task_11111111-1111-4111-8111-111111111111';
  const taskB = 'task_22222222-2222-4222-8222-222222222222';
  const runA = '41111111-1111-4111-8111-111111111111';
  const runB = '42222222-2222-4222-8222-222222222222';
  const runC = '43333333-3333-4333-8333-333333333333';
  const put = async (id: string, task: string, workspace: string, status: string, started: string) =>
    writeFile(join(runsDir, id + '.json'), JSON.stringify({
      schema_version: 1, run_id: id, task_id: task,
      workspace_id: workspace, profile_id: 'worker', command_sha256: 'a'.repeat(64), status, started_at: started,
      // Frente 81: formato do writer — terminal com todos os campos de
      // resultado; `running` sem nenhum.
      ...(status === 'running'
        ? {}
        : { finished_at: started, duration_ms: 1, exit_code: 0, signal: null, stdout_bytes: 0, stderr_bytes: 0 }),
    }), { mode: 0o600 });
  // Datas distintas: a ordenação decrescente põe dialogix primeiro, então o
  // teste de --limit prova que o limite é aplicado depois do filtro.
  await put(runA, taskA, 'firmvs', 'running', '2026-12-12T12:00:00.000Z');
  await put(runB, taskB, 'dialogix', 'completed', '2026-12-14T12:00:00.000Z');
  await put(runC, taskB, 'firmvs', 'completed', '2026-12-13T12:00:00.000Z');

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['runner', 'runs']);
  assert.match(all, new RegExp(runA));
  assert.match(all, new RegExp(runB));
  assert.match(all, new RegExp(runC));
  const byWorkspace = await listOutput(['runner', 'runs', '--workspace', 'firmvs']);
  assert.match(byWorkspace, new RegExp(runA));
  assert.match(byWorkspace, new RegExp(runC));
  assert.doesNotMatch(byWorkspace, new RegExp(runB));
  const dialogix = await listOutput(['runner', 'runs', '--workspace', 'dialogix']);
  assert.match(dialogix, new RegExp(runB));
  assert.doesNotMatch(dialogix, new RegExp(runA));
  const combinedStatus = await listOutput(['runner', 'runs', '--workspace', 'firmvs', '--status', 'completed']);
  assert.match(combinedStatus, new RegExp(runC));
  assert.doesNotMatch(combinedStatus, new RegExp(runA));
  assert.doesNotMatch(combinedStatus, new RegExp(runB));
  const combinedTask = await listOutput(['runner', 'runs', '--workspace', 'firmvs', '--task', taskA]);
  assert.match(combinedTask, new RegExp(runA));
  assert.doesNotMatch(combinedTask, new RegExp(runC));
  const limited = await listOutput(['runner', 'runs', '--workspace', 'firmvs', '--limit', '1']);
  assert.match(limited, new RegExp(runC));
  assert.doesNotMatch(limited, new RegExp(runB));
  assert.match(limited, /Exibindo 1 de 2 execuções correspondentes/);
  assert.equal(await listOutput(['runner', 'runs', '--workspace', 'mundo']), 'Nenhuma execução runner corresponde ao filtro.\n');

  // A filtragem não escreve nem remove registros persistidos.
  const before = await readFile(join(runsDir, runB + '.json'), 'utf8');
  await listOutput(['runner', 'runs', '--workspace', 'firmvs']);
  assert.equal(await readFile(join(runsDir, runB + '.json'), 'utf8'), before);
  assert.equal((await readdir(runsDir)).length, 3);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['runner', 'runs', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para runner runs/);
  const unknownFilterWorkspace = capture(root, env);
  assert.equal(await runCli(['runner', 'runs', '--workspace', 'unconfigured'], unknownFilterWorkspace.io), 1);
  assert.match(unknownFilterWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['runner', 'runs', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['runner', 'runs', '--risk', 'low'], badOption.io), 1);
  assert.match(badOption.output().stderr, /runner runs aceita somente --config, --task, --status, --limit, --output e --workspace/);
  const badStatus = capture(root, env);
  assert.equal(await runCli(['runner', 'runs', '--workspace', 'firmvs', '--status', 'unknown'], badStatus.io), 1);
  assert.match(badStatus.output().stderr, /--status inválido para runner runs/);
});

test('runner profiles is read-only without creating state and fails closed on invalid options or missing registry', async (t) => {
  const root = await setup(t);
  const emptyMessage = 'Nenhum perfil autorizado. Edite .gubern/runner-profiles.yaml com permissões 0600.\n';

  // Sem estado, `runner profiles` é somente leitura e não cria .gubern.
  const empty = capture(root);
  assert.equal(await runCli(['runner', 'profiles'], empty.io), 0, empty.output().stderr);
  assert.equal(empty.output().stdout, emptyMessage);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha (perfis não têm workspace_id) e --config repetido falham fechados.
  const badOption = capture(root);
  assert.equal(await runCli(['runner', 'profiles', '--workspace', 'firmvs'], badOption.io), 1);
  assert.match(badOption.output().stderr, /runner profiles aceita somente --config/);
  const repeated = capture(root);
  assert.equal(await runCli(['runner', 'profiles', '--config', 'a.yaml', '--config', 'b.yaml'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente sem runner-profiles.yaml continua falhando fechado.
  const state = join(root, '.gubern');
  await mkdir(state, { recursive: true, mode: 0o700 });
  const missing = capture(root);
  assert.equal(await runCli(['runner', 'profiles'], missing.io), 1);
  assert.match(missing.output().stderr, /Registry de perfis não encontrado/);

  // Registry vazio: mensagem de vazio, arquivo inalterado e nenhum outro artefato.
  const profilesPath = join(state, 'runner-profiles.yaml');
  await writeFile(profilesPath, 'version: 1\nprofiles: []\n', { mode: 0o600 });
  const emptyRegistry = capture(root);
  assert.equal(await runCli(['runner', 'profiles'], emptyRegistry.io), 0, emptyRegistry.output().stderr);
  assert.equal(emptyRegistry.output().stdout, emptyMessage);
  assert.equal(await readFile(profilesPath, 'utf8'), 'version: 1\nprofiles: []\n');
  assert.deepEqual(await readdir(state), ['runner-profiles.yaml']);

  // Registry com perfil: listagem preservada, persistido inalterado.
  const profileText = [
    'version: 1',
    'profiles:',
    '  - id: node-tests',
    '    executable: /usr/bin/true',
    '    args: []',
    '    timeout_seconds: 30',
    '    cpu_seconds: 20',
    '    memory_mb: 512',
    '    process_limit: 16',
    '    file_size_mb: 16',
    '    max_output_bytes: 16384',
    '',
  ].join('\n');
  await writeFile(profilesPath, profileText, { mode: 0o600 });
  const listed = capture(root);
  assert.equal(await runCli(['runner', 'profiles'], listed.io), 0, listed.output().stderr);
  assert.match(listed.output().stdout, /node-tests/);
  assert.match(listed.output().stdout, /\/usr\/bin\/true/);
  assert.equal(await readFile(profilesPath, 'utf8'), profileText);
  assert.deepEqual(await readdir(state), ['runner-profiles.yaml']);
});

test('runner doctor is read-only without creating state and fails closed on invalid options', async (t) => {
  const root = await setup(t);
  // O desfecho do probe depende do host e da carga paralela (flake registrado
  // dos testes E12/S12/B11): disponível ⇒ sucesso com a mensagem do sandbox;
  // indisponível ⇒ falha fechada com o detalhe, sem alegação além da evidência.
  // Nos dois casos, nenhum estado é criado nem escrito — esse é o núcleo desta
  // fatia, verificado independentemente do desfecho ambiental do probe.
  const assertDoctorOutcome = (code: number, output: { stdout: string; stderr: string }) => {
    if (code === 0) {
      assert.match(output.stdout, /Sandbox Linux disponível:/);
      assert.match(output.stdout, /Rede isolada, sistema base somente leitura/);
    } else {
      assert.equal(code, 1);
      assert.match(output.stderr, /sandbox|Bubblewrap|prlimit|namespace/i);
    }
  };

  // Sem estado, `runner doctor` não cria .gubern somente para diagnosticar.
  const diagnosed = capture(root);
  assertDoctorOutcome(await runCli(['runner', 'doctor'], diagnosed.io), diagnosed.output());
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha e --config repetido falham fechados, sem criar estado.
  const badOption = capture(root);
  assert.equal(await runCli(['runner', 'doctor', '--workspace', 'firmvs'], badOption.io), 1);
  assert.match(badOption.output().stderr, /runner doctor aceita somente --config/);
  const repeated = capture(root);
  assert.equal(await runCli(['runner', 'doctor', '--config', 'a.yaml', '--config', 'b.yaml'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente: nenhum arquivo escrito ou criado pelo diagnóstico.
  const state = join(root, '.gubern');
  await mkdir(state, { recursive: true, mode: 0o700 });
  const profilesPath = join(state, 'runner-profiles.yaml');
  await writeFile(profilesPath, 'version: 1\nprofiles: []\n', { mode: 0o600 });
  const withState = capture(root);
  assertDoctorOutcome(await runCli(['runner', 'doctor'], withState.io), withState.output());
  assert.equal(await readFile(profilesPath, 'utf8'), 'version: 1\nprofiles: []\n');
  assert.deepEqual(await readdir(state), ['runner-profiles.yaml']);
});

test('gate checks filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const emptyMessage = 'Nenhum gate check registrado.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['gate', 'checks'], ['gate', 'checks', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Registra dialogix/mundo no registry (o setup padrão só traz firmvs) para
  // o filtro por workspace, o sem casamento e o workspace não configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const state = join(root, '.gubern');
  const checksDir = join(state, 'gate-checks');
  await mkdir(checksDir, { recursive: true, mode: 0o700 });
  const taskA = 'task_11111111-1111-4111-8111-111111111111';
  const taskB = 'task_22222222-2222-4222-8222-222222222222';
  const gateA = '51111111-1111-4111-8111-111111111111';
  const gateB = '52222222-2222-4222-8222-222222222222';
  const gateC = '53333333-3333-4333-8333-333333333333';
  const put = async (id: string, task: string, workspace: string, status: string, started: string) =>
    writeFile(join(checksDir, id + '.json'), JSON.stringify({
      schema_version: 1, check_id: id, task_id: task,
      workspace_id: workspace, status, started_at: started,
      ...(status === 'passed' ? { finished_at: started } : {}),
      gates: status === 'passed' ? [{
        gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
        command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 0, signal: null,
        stdout_bytes: 0, stderr_bytes: 0,
      }] : [],
    }), { mode: 0o600 });
  // Datas distintas: a ordenação decrescente põe dialogix primeiro, então o
  // teste de --limit prova que o limite é aplicado depois do filtro.
  await put(gateA, taskA, 'firmvs', 'running', '2026-12-12T12:00:00.000Z');
  await put(gateB, taskB, 'dialogix', 'passed', '2026-12-14T12:00:00.000Z');
  await put(gateC, taskB, 'firmvs', 'passed', '2026-12-13T12:00:00.000Z');

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['gate', 'checks']);
  assert.match(all, new RegExp(gateA));
  assert.match(all, new RegExp(gateB));
  assert.match(all, new RegExp(gateC));
  const byWorkspace = await listOutput(['gate', 'checks', '--workspace', 'firmvs']);
  assert.match(byWorkspace, new RegExp(gateA));
  assert.match(byWorkspace, new RegExp(gateC));
  assert.doesNotMatch(byWorkspace, new RegExp(gateB));
  const dialogix = await listOutput(['gate', 'checks', '--workspace', 'dialogix']);
  assert.match(dialogix, new RegExp(gateB));
  assert.doesNotMatch(dialogix, new RegExp(gateA));
  const combinedStatus = await listOutput(['gate', 'checks', '--workspace', 'firmvs', '--status', 'passed']);
  assert.match(combinedStatus, new RegExp(gateC));
  assert.doesNotMatch(combinedStatus, new RegExp(gateA));
  assert.doesNotMatch(combinedStatus, new RegExp(gateB));
  const combinedTask = await listOutput(['gate', 'checks', '--workspace', 'firmvs', '--task', taskA]);
  assert.match(combinedTask, new RegExp(gateA));
  assert.doesNotMatch(combinedTask, new RegExp(gateC));
  const limited = await listOutput(['gate', 'checks', '--workspace', 'firmvs', '--limit', '1']);
  assert.match(limited, new RegExp(gateC));
  assert.doesNotMatch(limited, new RegExp(gateB));
  assert.match(limited, /Exibindo 1 de 2 checks correspondentes/);
  assert.equal(await listOutput(['gate', 'checks', '--workspace', 'mundo']), 'Nenhum gate check corresponde ao filtro.\n');

  // A filtragem não escreve nem remove registros persistidos.
  const before = await readFile(join(checksDir, gateB + '.json'), 'utf8');
  await listOutput(['gate', 'checks', '--workspace', 'firmvs']);
  assert.equal(await readFile(join(checksDir, gateB + '.json'), 'utf8'), before);
  assert.equal((await readdir(checksDir)).length, 3);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['gate', 'checks', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para gate checks/);
  const unknownFilterWorkspace = capture(root, env);
  assert.equal(await runCli(['gate', 'checks', '--workspace', 'unconfigured'], unknownFilterWorkspace.io), 1);
  assert.match(unknownFilterWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['gate', 'checks', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['gate', 'checks', '--risk', 'low'], badOption.io), 1);
  assert.match(badOption.output().stderr, /gate checks aceita somente --config, --task, --status, --limit, --output e --workspace/);
  const badStatus = capture(root, env);
  assert.equal(await runCli(['gate', 'checks', '--workspace', 'firmvs', '--status', 'unknown'], badStatus.io), 1);
  assert.match(badStatus.output().stderr, /--status inválido para gate checks/);
});

test('review history filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const emptyMessage = 'Nenhuma revisão registrada.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['review', 'history'], ['review', 'history', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Registra dialogix/mundo no registry (o setup padrão só traz firmvs) para
  // o filtro por workspace, o sem casamento e o workspace não configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const state = join(root, '.gubern');
  const reviewsDir = join(state, 'reviews');
  await mkdir(reviewsDir, { recursive: true, mode: 0o700 });
  const taskA = 'task_11111111-1111-4111-8111-111111111111';
  const taskB = 'task_22222222-2222-4222-8222-222222222222';
  const reviewA = '61111111-1111-4111-8111-111111111111';
  const reviewB = '62222222-2222-4222-8222-222222222222';
  const reviewC = '63333333-3333-4333-8333-333333333333';
  const put = async (id: string, task: string, workspace: string, status: 'running' | 'completed', started: string) =>
    writeFile(join(reviewsDir, id + '.json'), JSON.stringify({
      schema_version: 1, protocol: 'gubern.review.v1', review_id: id, task_id: task, workspace_id: workspace,
      report_id: '71111111-1111-4111-8111-111111111111', reviewer_id: 'reviewer', profile_id: 'worker',
      command_sha256: 'c'.repeat(64), status, runner_status: status === 'running' ? 'not_started' : 'completed',
      exit_code: status === 'running' ? null : 0, duration_ms: status === 'running' ? 0 : 1,
      started_at: started, ...(status === 'completed' ? { finished_at: started } : {}), findings: [],
    }), { mode: 0o600 });
  // Datas distintas: a ordenação decrescente põe dialogix primeiro, então o
  // teste de --limit prova que o limite é aplicado depois do filtro.
  await put(reviewA, taskA, 'firmvs', 'running', '2026-12-12T12:00:00.000Z');
  await put(reviewB, taskB, 'dialogix', 'completed', '2026-12-14T12:00:00.000Z');
  await put(reviewC, taskB, 'firmvs', 'completed', '2026-12-13T12:00:00.000Z');

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['review', 'history']);
  assert.match(all, new RegExp(reviewA));
  assert.match(all, new RegExp(reviewB));
  assert.match(all, new RegExp(reviewC));
  const byWorkspace = await listOutput(['review', 'history', '--workspace', 'firmvs']);
  assert.match(byWorkspace, new RegExp(reviewA));
  assert.match(byWorkspace, new RegExp(reviewC));
  assert.doesNotMatch(byWorkspace, new RegExp(reviewB));
  const dialogix = await listOutput(['review', 'history', '--workspace', 'dialogix']);
  assert.match(dialogix, new RegExp(reviewB));
  assert.doesNotMatch(dialogix, new RegExp(reviewA));
  const combinedStatus = await listOutput(['review', 'history', '--workspace', 'firmvs', '--status', 'completed']);
  assert.match(combinedStatus, new RegExp(reviewC));
  assert.doesNotMatch(combinedStatus, new RegExp(reviewA));
  assert.doesNotMatch(combinedStatus, new RegExp(reviewB));
  const combinedTask = await listOutput(['review', 'history', '--workspace', 'firmvs', '--task', taskA]);
  assert.match(combinedTask, new RegExp(reviewA));
  assert.doesNotMatch(combinedTask, new RegExp(reviewC));
  const limited = await listOutput(['review', 'history', '--workspace', 'firmvs', '--limit', '1']);
  assert.match(limited, new RegExp(reviewC));
  assert.doesNotMatch(limited, new RegExp(reviewB));
  assert.match(limited, /Exibindo 1 de 2 revisões correspondentes/);
  assert.equal(await listOutput(['review', 'history', '--workspace', 'mundo']), 'Nenhuma revisão corresponde ao filtro.\n');

  // A filtragem não escreve nem remove registros persistidos.
  const before = await readFile(join(reviewsDir, reviewB + '.json'), 'utf8');
  await listOutput(['review', 'history', '--workspace', 'firmvs']);
  assert.equal(await readFile(join(reviewsDir, reviewB + '.json'), 'utf8'), before);
  assert.equal((await readdir(reviewsDir)).length, 3);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['review', 'history', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para review history/);
  const unknownFilterWorkspace = capture(root, env);
  assert.equal(await runCli(['review', 'history', '--workspace', 'unconfigured'], unknownFilterWorkspace.io), 1);
  assert.match(unknownFilterWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['review', 'history', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['review', 'history', '--risk', 'low'], badOption.io), 1);
  assert.match(badOption.output().stderr, /review history aceita somente --config, --task, --status, --limit, --output e --workspace/);
  const badStatus = capture(root, env);
  assert.equal(await runCli(['review', 'history', '--workspace', 'firmvs', '--status', 'unknown'], badStatus.io), 1);
  assert.match(badStatus.output().stderr, /--status inválido para review history/);
});

test('doctor and workspace list report local readiness without exposing the path', async (t) => {
  const root = await setup(t);
  const localRoot = join(root, 'firmvs');
  const env = { GUBERN_WORKSPACE_FIRMVS: localRoot };
  const doctor = capture(root, env);
  assert.equal(await runCli(['doctor'], doctor.io), 0);
  assert.match(doctor.output().stdout, /firmvs: ready/);
  const list = capture(root, env);
  assert.equal(await runCli(['workspace', 'list'], list.io), 0);
  assert.equal(list.output().stdout.includes(localRoot), false);
});

test('plan requires risk and acceptance, then saves only a draft', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const missing = capture(root, env);
  assert.equal(await runCli(['plan', 'Change CRM search', '--workspace', 'firmvs'], missing.io), 1);
  assert.match(missing.output().stderr, /--risk/);
  const success = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Change CRM search', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Search results are company-scoped', '--constraint', 'Preserve API compatibility',
  ], success.io), 0);
  assert.match(success.output().stdout, /Estado: draft/);
  assert.match(success.output().stdout, /não foi executado/);
  const file = success.output().stdout.match(/Arquivo: (.+)\n/)?.[1];
  assert.ok(file);
  const plan = JSON.parse(await readFile(join(root, file), 'utf8')) as { status: string; workspace_id: string; acceptance_criteria: string[] };
  assert.equal(plan.status, 'draft');
  assert.equal(plan.workspace_id, 'firmvs');
  assert.deepEqual(plan.acceptance_criteria, ['Search results are company-scoped']);
});

test('plan --output json prints only the persisted envelope and rejects other values', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const json = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope with JSON stdout only', '--workspace', 'firmvs', '--risk', 'L0',
    '--accept', 'Stdout is exactly the persisted envelope', '--output', 'json',
  ], json.io), 0);
  const stdout = json.output().stdout;
  const plan = JSON.parse(stdout) as { task_id: string; status: string };
  assert.equal(plan.status, 'draft');
  const persisted = await readFile(join(root, '.gubern', 'plans', plan.task_id + '.json'), 'utf8');
  assert.equal(stdout, persisted);
  assert.deepEqual(plan, JSON.parse(persisted));
  assert.ok(!stdout.includes(root));
  assert.ok(!stdout.includes('Plano criado'));
  assert.ok(!stdout.includes('Arquivo:'));
  const ledger = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  assert.ok(!ledger.includes('Envelope with JSON stdout only'));
  assert.ok(!ledger.includes('Stdout is exactly the persisted envelope'));
  const verify = capture(root);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0);
  const invalid = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Rejected output value', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'x', '--output', 'text',
  ], invalid.io), 1);
  assert.match(invalid.output().stderr, /--output/);
  const duplicate = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Duplicated output option', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'x',
    '--output', 'json', '--output', 'json',
  ], duplicate.io), 1);
  assert.match(duplicate.output().stderr, /uma vez/);
  assert.deepEqual(await readdir(join(root, '.gubern', 'plans')), [plan.task_id + '.json']);
});

test('plan refuses a workspace without a configured root', async (t) => {
  const root = await setup(t);
  const noRoot = capture(root, {});
  assert.equal(await runCli([
    'plan', 'Test workspace boundary', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'No effects',
  ], noRoot.io), 1);
  assert.match(noRoot.output().stderr, /não configurado/);
});

test('blocks state directory symlink escapes', async (t) => {
  const root = await setup(t);
  const outside = await mkdtemp(join(tmpdir(), 'gubern-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern/runtime', default_workspace: null,
  }));
  await symlink(outside, join(root, '.gubern'));
  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') });
  assert.equal(await runCli([
    'plan', 'Must not write outside project', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'No external write',
  ], io.io), 1);
  assert.match(io.output().stderr, /fora da raiz/);
  assert.deepEqual(await readdir(outside), []);
});


test('workspace inspect inventories only allowlisted, non-sensitive context and saves a metadata manifest', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  const outside = await mkdtemp(join(tmpdir(), 'gubern-context-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));

  await mkdir(join(workspaceRoot, 'docs'), { recursive: true });
  await mkdir(join(workspaceRoot, '.agents', 'skills', 'review'), { recursive: true });
  await writeFile(join(workspaceRoot, 'AGENTS.md'), '# Workspace rules\nDo not leak these instructions to terminal output.');
  await writeFile(join(workspaceRoot, 'docs', 'architecture.md'), '# System architecture\nPrivate project notes must not be copied into the report.');
  await writeFile(join(workspaceRoot, '.agents', 'skills', 'review', 'SKILL.md'), '# Review skill\nReview source changes.');
  await writeFile(join(workspaceRoot, 'docs', 'credentials.md'), '# Credentials\nThis file must be excluded.');
  await writeFile(join(workspaceRoot, '.env'), 'API_TOKEN=do-not-read');
  await writeFile(join(workspaceRoot, 'package.json'), '{"name":"firmvs"}');
  await writeFile(join(outside, 'outside.md'), '# Outside\nMust not be traversed.');
  await symlink(outside, join(workspaceRoot, 'docs', 'external'));

  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'inspect', 'firmvs'], io.io), 0);
  const output = io.output().stdout;
  assert.match(output, /Workspace: FIRMVS ERP/);
  assert.match(output, /Node.js \/ JavaScript \/ TypeScript/);
  assert.match(output, /Links simbólicos ignorados: [1-9]/);
  assert.equal(output.includes(workspaceRoot), false);
  assert.equal(output.includes('Private project notes'), false);
  assert.equal(output.includes('API_TOKEN'), false);

  const manifestRelativePath = output.match(/Manifesto: (.+)\n/)?.[1];
  assert.ok(manifestRelativePath);
  const manifestText = await readFile(join(root, manifestRelativePath), 'utf8');
  const manifest = JSON.parse(manifestText) as {
    context_files: Array<{path: string; category: string; sha256: string}>;
    inventory: {skipped_sensitive_files: number; skipped_symlinks: number};
  };
  const paths = manifest.context_files.map((file) => file.path);
  assert.ok(paths.includes('AGENTS.md'));
  assert.ok(paths.includes('docs/architecture.md'));
  assert.ok(paths.includes('.agents/skills/review/SKILL.md'));
  assert.equal(paths.includes('docs/credentials.md'), false);
  assert.equal(paths.includes('.env'), false);
  assert.equal(paths.includes('docs/external/outside.md'), false);
  assert.ok(manifest.context_files.every((file) => /^[a-f0-9]{64}$/.test(file.sha256)));
  assert.ok(manifest.inventory.skipped_sensitive_files >= 2);
  assert.ok(manifest.inventory.skipped_symlinks >= 1);
  assert.equal(manifestText.includes('Private project notes'), false);
  assert.equal(manifestText.includes('API_TOKEN'), false);
});


test('workspace context emits bounded, provenance-tagged content and redacts common secrets', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await mkdir(join(workspaceRoot, 'docs'), { recursive: true });
  await writeFile(
    join(workspaceRoot, 'docs', 'architecture.md'),
    `# System architecture
The workspace has an isolated tenant boundary.
password: "never-print-this-value"
`,
  );

  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'context', 'firmvs', '--file', 'docs/architecture.md'], io.io), 0);
  const output = io.output().stdout;
  const bundle = JSON.parse(output) as {
    schema_version: number;
    total_bytes: number;
    limits: { max_files: number; max_file_bytes: number; max_total_bytes: number };
    files: Array<{ path: string; source_ref: string; sha256: string; redactions: number; content: string }>;
  };
  assert.equal(bundle.schema_version, 1);
  assert.ok(bundle.total_bytes <= bundle.limits.max_total_bytes);
  assert.equal(bundle.files.length, 1);
  assert.equal(bundle.files[0]?.path, 'docs/architecture.md');
  assert.ok(bundle.files[0]?.source_ref?.startsWith('firmvs:docs/architecture.md@sha256:'));
  assert.match(bundle.files[0]?.content ?? '', /isolated tenant boundary/);
  assert.ok(bundle.files[0]?.content?.includes('[REDACTED]'));
  assert.equal(bundle.files[0]?.redactions, 1);
  assert.equal(output.includes('never-print-this-value'), false);
  const ledger = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /workspace.context.retrieved/);
  assert.equal(ledger.includes('never-print-this-value'), false);
  assert.equal(ledger.includes('isolated tenant boundary'), false);
});

test('workspace context refuses files outside the current allowlisted inventory', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await writeFile(join(workspaceRoot, 'private-notes.md'), 'Not allowlisted.');
  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'context', 'firmvs', '--file', 'private-notes.md'], io.io), 1);
  assert.match(io.output().stderr, /não consta no inventário atual/);
  const traversal = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'context', 'firmvs', '--file', '../private.md'], traversal.io), 1);
  assert.match(traversal.output().stderr, /Caminho inválido/);
});


test('workspace registry rejects references to nonexistent connected workspaces', async (t) => {
  const root = await setup(t);
  const invalid = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  invalid.workspaces[0]!.connected_workspaces = ['missing-workspace'];
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify(invalid));
  const io = capture(root);
  assert.equal(await runCli(['workspace', 'list'], io.io), 1);
  assert.match(io.output().stderr, /referencia workspace inexistente/);
});


test('ledger records safe plan metadata, lists events and detects tampering', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Confidential objective that must not enter the event ledger',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], plan.io), 0);

  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const content = await readFile(ledgerPath, 'utf8');
  assert.equal(content.includes('Confidential objective'), false);
  const record = JSON.parse(content.trim()) as {
    sequence: number;
    previous_hash: string | null;
    record_hash: string;
    event: { event_type: string; workspace_id: string; payload: Record<string, unknown> };
  };
  assert.equal(record.sequence, 1);
  assert.equal(record.previous_hash, null);
  assert.match(record.record_hash, /^[a-f0-9]{64}$/);
  assert.equal(record.event.event_type, 'task.plan.created');
  assert.equal(record.event.workspace_id, 'firmvs');
  assert.equal(record.event.payload.risk_level, 'L1');

  const list = capture(root);
  assert.equal(await runCli(['ledger', 'list', '--limit', '1'], list.io), 0);
  assert.ok(list.output().stdout.includes('task.plan.created'));
  const summary = capture(root);
  assert.equal(await runCli(['ledger', 'summary', '--workspace', 'firmvs'], summary.io), 0);
  const summaryOutput = summary.output().stdout;
  assert.match(summaryOutput, /"total_events": 1/);
  assert.match(summaryOutput, /"task\.plan\.created": 1/);
  assert.match(summaryOutput, /"workspace_id": "firmvs"/);
  assert.equal(summaryOutput.includes('records'), false);
  assert.equal(summaryOutput.includes('risk_level'), false);
  const freshnessWithoutThreshold = capture(root);
  assert.equal(await runCli(['ledger', 'freshness'], freshnessWithoutThreshold.io), 1);
  assert.match(freshnessWithoutThreshold.output().stderr, /--stale-after precisa ser um inteiro/);
  const freshness = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600'], freshness.io), 0);
  assert.match(freshness.output().stdout, /"stale_after_seconds": 3600/);
  assert.match(freshness.output().stdout, /"sources": \[\]/);
  const invalidSummary = capture(root);
  assert.equal(await runCli(['ledger', 'summary', '--workspace', 'unknown'], invalidSummary.io), 1);
  assert.match(invalidSummary.output().stderr, /não consta no registry/);
  const verify = capture(root);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0);
  assert.match(verify.output().stdout, /Integridade OK: 1 evento/);

  const tampered = { ...record, event: { ...record.event, payload: { ...record.event.payload, risk_level: 'L4' } } };
  await writeFile(ledgerPath, JSON.stringify(tampered) + String.fromCharCode(10));
  const invalid = capture(root);
  assert.equal(await runCli(['ledger', 'verify'], invalid.io), 1);
  assert.match(invalid.output().stderr, /Hash inválido/);
});

test('ledger verify is read-only without creating state and fails closed on invalid options', async (t) => {
  const root = await setup(t);

  // Sem estado, `ledger verify` não cria .gubern somente para verificar a
  // cadeia: ledger vazio válido, nenhum diretório de estado criado.
  const empty = capture(root);
  assert.equal(await runCli(['ledger', 'verify'], empty.io), 0);
  assert.match(empty.output().stdout, /Integridade OK: 0 evento\(s\) verificado\(s\)\./);
  assert.match(empty.output().stdout, /Hash atual: ledger vazio/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha e --config repetido falham fechados, sem criar estado.
  const badOption = capture(root);
  assert.equal(await runCli(['ledger', 'verify', '--workspace', 'firmvs'], badOption.io), 1);
  assert.match(badOption.output().stderr, /ledger verify aceita somente --config/);
  const repeated = capture(root);
  assert.equal(await runCli(['ledger', 'verify', '--config', 'a.yaml', '--config', 'b.yaml'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente: verifica a cadeia sem escrever o ledger nem criar artefato.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger verify read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], plan.io), 0);
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const before = await readFile(ledgerPath, 'utf8');
  const stateBefore = await readdir(join(root, '.gubern'));
  const verified = capture(root);
  assert.equal(await runCli(['ledger', 'verify'], verified.io), 0);
  assert.match(verified.output().stdout, /Integridade OK: 1 evento\(s\) verificado\(s\)\./);
  assert.match(verified.output().stdout, /Hash atual: [0-9a-f]{64}/);
  assert.equal(await readFile(ledgerPath, 'utf8'), before);
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
});

test('ledger summary is read-only without creating state and fails closed on invalid options', async (t) => {
  const root = await setup(t);

  type Summary = {
    total_events: number; workspace_id: string | null;
    first_recorded_at: string | null; last_recorded_at: string | null;
    by_event_type: Record<string, number>; by_workspace: Record<string, number>;
  };
  const parseSummary = (stdout: string) => JSON.parse(stdout) as Summary;

  // Sem estado, `ledger summary` não cria .gubern somente para resumir a
  // cadeia: ledger vazio válido, nenhum diretório de estado criado.
  const empty = capture(root);
  assert.equal(await runCli(['ledger', 'summary'], empty.io), 0);
  assert.deepEqual(parseSummary(empty.output().stdout), {
    total_events: 0, workspace_id: null, first_recorded_at: null, last_recorded_at: null,
    by_event_type: {}, by_workspace: {},
  });
  const emptyWorkspace = capture(root);
  assert.equal(await runCli(['ledger', 'summary', '--workspace', 'firmvs'], emptyWorkspace.io), 0);
  assert.deepEqual(parseSummary(emptyWorkspace.output().stdout), {
    total_events: 0, workspace_id: 'firmvs', first_recorded_at: null, last_recorded_at: null,
    by_event_type: {}, by_workspace: {},
  });
  // `--output json` explícito não muda nenhuma chave: a saída padrão já é o
  // mesmo JSON (mesma projeção dos registros verificados).
  const explicitJson = capture(root);
  assert.equal(await runCli(['ledger', 'summary', '--output', 'json'], explicitJson.io), 0);
  assert.equal(explicitJson.output().stdout, empty.output().stdout);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha, workspace inválido/fora do registry e opções repetidas
  // falham fechados, sem criar estado.
  for (const [args, pattern] of [
    [['--event-type', 'task.plan.created'], /ledger summary aceita somente --config, --workspace e --output json/],
    [['--limit', '1'], /ledger summary aceita somente --config, --workspace e --output json/],
    [['--output', 'yaml'], /ledger summary aceita somente --output json/],
    [['--workspace', 'Firmvs!'], /--workspace inválido para ledger summary/],
    [['--workspace', 'unknown'], /não consta no registry/],
    [['--workspace', 'firmvs', '--workspace', 'firmvs'], /só pode ser informada uma vez/],
    [['--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['ledger', 'summary', ...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente: resume a cadeia sem escrever o ledger nem criar artefato.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger summary read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], plan.io), 0);
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const before = await readFile(ledgerPath, 'utf8');
  const stateBefore = await readdir(join(root, '.gubern'));
  const summed = capture(root);
  assert.equal(await runCli(['ledger', 'summary', '--workspace', 'firmvs'], summed.io), 0);
  const summary = parseSummary(summed.output().stdout);
  assert.equal(summary.total_events, 1);
  assert.equal(summary.workspace_id, 'firmvs');
  assert.deepEqual(summary.by_event_type, { 'task.plan.created': 1 });
  assert.deepEqual(summary.by_workspace, { firmvs: 1 });
  assert.equal(summed.output().stdout.includes('risk_level'), false);
  const unscoped = capture(root);
  assert.equal(await runCli(['ledger', 'summary'], unscoped.io), 0);
  assert.equal(parseSummary(unscoped.output().stdout).total_events, 1);
  assert.equal(parseSummary(unscoped.output().stdout).workspace_id, null);
  const unknownWorkspace = capture(root);
  assert.equal(await runCli(['ledger', 'summary', '--workspace', 'unknown'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /não consta no registry/);
  assert.equal(await readFile(ledgerPath, 'utf8'), before);
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
});

test('ledger gaps is read-only without creating state, reports legacy gaps and fails closed on invalid options', async (t) => {
  const root = await setup(t);

  type GapsReport = {
    workspace_filter: string | null; plans_checked: number; sessions_checked: number;
    events_checked: number; total_gaps: number;
    counts_by_code: Record<string, number>; counts_by_workspace: Record<string, number>;
    gaps: { code: string; workspace_id?: string; task_id?: string; session_id?: string; sources: string[] }[];
    read_only: boolean; evidence_backfilled: boolean;
  };
  const parseGaps = (stdout: string) => JSON.parse(stdout) as GapsReport;

  // Sem estado: zero lacunas válidas nos dois formatos, sem criar .gubern.
  const emptyJson = capture(root);
  assert.equal(await runCli(['ledger', 'gaps', '--output', 'json'], emptyJson.io), 0);
  const emptyReport = parseGaps(emptyJson.output().stdout);
  assert.equal(emptyReport.total_gaps, 0);
  assert.equal(emptyReport.plans_checked, 0);
  assert.equal(emptyReport.read_only, true);
  assert.equal(emptyReport.evidence_backfilled, false);
  const emptyHuman = capture(root);
  assert.equal(await runCli(['ledger', 'gaps'], emptyHuman.io), 0);
  assert.match(emptyHuman.output().stdout, /somente leitura, sem retrofabricação de evidência/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha, --output não-json, workspace inválido/fora do registry e
  // opções repetidas falham fechados antes de ler, sem criar estado.
  for (const [args, pattern] of [
    [['--limit', '1'], /ledger gaps aceita somente --config, --workspace e --output json/],
    [['--output', 'yaml'], /ledger gaps aceita somente --output json/],
    [['--workspace', 'Firmvs!'], /--workspace inválido para ledger gaps/],
    [['--workspace', 'unknown'], /não consta no registry/],
    [['--workspace', 'firmvs', '--workspace', 'firmvs'], /só pode ser informada uma vez/],
    [['--output', 'json', '--output', 'json'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['ledger', 'gaps', ...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado consistente: plano criado pela CLI tem o evento correspondente e
  // o diagnóstico não escreve nada no estado.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const planned = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger gaps read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], planned.io), 0);
  const consistent = capture(root);
  assert.equal(await runCli(['ledger', 'gaps', '--workspace', 'firmvs', '--output', 'json'], consistent.io), 0);
  const consistentReport = parseGaps(consistent.output().stdout);
  assert.equal(consistentReport.total_gaps, 0);
  assert.equal(consistentReport.plans_checked, 1);
  assert.equal(consistentReport.events_checked, 1);

  // Estado legado simulado: o plano persiste, mas a cadeia volta a ficar
  // vazia; a lacuna é relatada com fonte, sem reparo nem backfill.
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  await writeFile(ledgerPath, '');
  const stateBefore = await readdir(join(root, '.gubern'));
  const legacy = capture(root);
  assert.equal(await runCli(['ledger', 'gaps', '--output', 'json'], legacy.io), 0);
  const legacyReport = parseGaps(legacy.output().stdout);
  assert.equal(legacyReport.total_gaps, 1);
  assert.equal(legacyReport.gaps[0]!.code, 'plan_missing_creation_event');
  assert.equal(legacyReport.gaps[0]!.workspace_id, 'firmvs');
  assert.match(legacyReport.gaps[0]!.task_id ?? '', /^task_/);
  assert.deepEqual(legacyReport.gaps[0]!.sources, ['plan', 'ledger']);
  assert.deepEqual(legacyReport.counts_by_code, { plan_missing_creation_event: 1 });
  assert.equal(legacy.output().stdout.includes('Envelope for ledger gaps'), false);

  // Referência pendente inversa: evento de criação sem plano correspondente.
  const stateDirectory = join(root, '.gubern');
  await appendLedgerEvent(stateDirectory, {
    event_type: 'task.plan.created',
    workspace_id: 'firmvs',
    correlation_id: 'task_99999999-9999-4999-8999-999999999999',
    idempotency_key: 'plan:orphan-ledger-gaps-test',
    payload: { risk_level: 'L1' },
  });
  const orphan = capture(root);
  assert.equal(await runCli(['ledger', 'gaps', '--workspace', 'firmvs', '--output', 'json'], orphan.io), 0);
  const orphanReport = parseGaps(orphan.output().stdout);
  assert.equal(orphanReport.total_gaps, 2);
  assert.deepEqual(orphanReport.counts_by_code, {
    creation_event_without_plan: 1,
    plan_missing_creation_event: 1,
  });
  const orphanHuman = capture(root);
  assert.equal(await runCli(['ledger', 'gaps'], orphanHuman.io), 0);
  assert.match(orphanHuman.output().stdout, /creation_event_without_plan/);

  // Nada foi escrito pelo diagnóstico além dos artefatos do preparo do teste.
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
});

test('ledger trace is read-only without creating state, reports metadata-only trail and fails closed on invalid options or corrupt ledger', async (t) => {
  const root = await setup(t);

  type TraceReport = {
    correlation_id: string; events_checked: number; total_events: number;
    first_recorded_at: string | null; last_recorded_at: string | null;
    duration_seconds: number | null; workspaces: string[];
    counts_by_event_type: Record<string, number>; counts_by_workspace: Record<string, number>;
    counts_by_actor: Record<string, number>;
    events: {
      sequence: number; event_type: string; occurred_at: string; recorded_at: string;
      workspace_id?: string; actor: { type: string; id: string };
    }[];
    read_only: boolean;
  };
  const parseTrace = (stdout: string) => JSON.parse(stdout) as TraceReport;
  const TASK_ID = 'task_33333333-3333-4333-8333-333333333333';

  // Sem estado: correlação desconhecida relata zero eventos nos dois
  // formatos, exit 0, sem criar .gubern.
  const emptyJson = capture(root);
  assert.equal(await runCli(['ledger', 'trace', '--correlation', TASK_ID, '--output', 'json'], emptyJson.io), 0);
  const emptyReport = parseTrace(emptyJson.output().stdout);
  assert.equal(emptyReport.total_events, 0);
  assert.equal(emptyReport.events_checked, 0);
  assert.deepEqual(emptyReport.events, []);
  assert.equal(emptyReport.duration_seconds, null);
  assert.equal(emptyReport.read_only, true);
  const emptyHuman = capture(root);
  assert.equal(await runCli(['ledger', 'trace', '--correlation', TASK_ID], emptyHuman.io), 0);
  assert.match(emptyHuman.output().stdout, /0 evento\(s\)/);
  assert.match(emptyHuman.output().stdout, /Nenhum evento persistido com esta correlação/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha, --output não-json, correlation ausente/inválido/repetida
  // falham fechados antes de ler, sem criar estado.
  for (const [args, pattern] of [
    [[], /ledger trace exige --correlation/],
    [['--correlation'], /precisa de um valor/],
    [['--correlation', ''], /A opção --correlation precisa de um valor/],
    [['--correlation', ' corr'], /Correlation ID inválido para ledger trace/],
    [['--correlation', 'a'.repeat(129)], /Correlation ID inválido para ledger trace/],
    [['--correlation', TASK_ID, '--workspace', 'firmvs'], /ledger trace aceita somente --config, --correlation e --output json/],
    [['--correlation', TASK_ID, '--limit', '1'], /ledger trace aceita somente --config, --correlation e --output json/],
    [['--correlation', TASK_ID, '--output', 'yaml'], /ledger trace aceita somente --output json/],
    [['--correlation', TASK_ID, '--correlation', TASK_ID], /só pode ser informada uma vez/],
    [['--correlation', TASK_ID, '--output', 'json', '--output', 'json'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['ledger', 'trace', ...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
    assert.equal(rejected.output().stdout, '');
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado com eventos: o trace reúne somente a correlação exata, em ordem
  // de sequência, sem payload, e não escreve nada.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const planned = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger trace read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], planned.io), 0);
  const planFiles = await readdir(join(root, '.gubern', 'plans'));
  assert.equal(planFiles.length, 1);
  const taskId = planFiles[0]!.replace(/\.json$/, '');
  const stateDirectory = join(root, '.gubern');
  await appendLedgerEvent(stateDirectory, {
    event_type: 'task.transitioned',
    workspace_id: 'firmvs',
    correlation_id: taskId,
    occurred_at: '2026-12-15T11:00:00.000Z',
    payload: { status: 'ready', marker: 'trace-marker-value-must-not-leak' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'task.transitioned',
    workspace_id: 'firmvs',
    correlation_id: 'task_99999999-9999-4999-8999-999999999999',
    payload: { status: 'ready' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'task.runtime.session.started',
    workspace_id: 'dialogix',
    correlation_id: taskId,
    actor_type: 'agent',
    actor_id: 'worker-1',
    payload: { session_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
  });
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const ledgerBefore = await readFile(ledgerPath, 'utf8');
  const stateBefore = await readdir(join(root, '.gubern'));

  const traced = capture(root);
  assert.equal(await runCli(['ledger', 'trace', '--correlation', taskId, '--output', 'json'], traced.io), 0);
  const report = parseTrace(traced.output().stdout);
  assert.equal(report.correlation_id, taskId);
  assert.equal(report.events_checked, 4);
  assert.equal(report.total_events, 3);
  assert.deepEqual(report.events.map((event) => event.sequence), [1, 2, 4]);
  assert.deepEqual(report.events.map((event) => event.event_type), [
    'task.plan.created', 'task.transitioned', 'task.runtime.session.started',
  ]);
  assert.deepEqual(report.workspaces, ['dialogix', 'firmvs']);
  assert.deepEqual(report.counts_by_event_type, {
    'task.plan.created': 1, 'task.runtime.session.started': 1, 'task.transitioned': 1,
  });
  assert.deepEqual(report.counts_by_workspace, { dialogix: 1, firmvs: 2 });
  assert.deepEqual(report.counts_by_actor, { 'agent:worker-1': 1, 'cli:gubern-cli': 2 });
  assert.equal(report.events[1]!.occurred_at, '2026-12-15T11:00:00.000Z');
  assert.equal(typeof report.duration_seconds, 'number');
  assert.ok(report.duration_seconds! >= 0);
  assert.equal(traced.output().stdout.includes('trace-marker-value-must-not-leak'), false);
  assert.equal(traced.output().stdout.includes('Envelope for ledger trace'), false);

  const tracedHuman = capture(root);
  assert.equal(await runCli(['ledger', 'trace', '--correlation', taskId], tracedHuman.io), 0);
  assert.match(tracedHuman.output().stdout, /3 evento\(s\) \(eventos verificados: 4; somente leitura, sem payload\)/);
  assert.match(tracedHuman.output().stdout, /seq=1 task\.plan\.created workspace=firmvs actor=cli:gubern-cli/);
  assert.match(tracedHuman.output().stdout, /duração derivada:/);
  assert.equal(tracedHuman.output().stdout.includes('trace-marker-value-must-not-leak'), false);

  // Correlação desconhecida com estado existente: zero válido, sem escrita.
  const unknown = capture(root);
  assert.equal(await runCli(['ledger', 'trace', '--correlation', TASK_ID, '--output', 'json'], unknown.io), 0);
  assert.equal(parseTrace(unknown.output().stdout).total_events, 0);

  // Nada foi escrito pelo trace: ledger byte-idêntico e estado inalterado.
  assert.equal(await readFile(ledgerPath, 'utf8'), ledgerBefore);
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);

  // Ledger corrompido falha fechado antes de qualquer saída do trace.
  await writeFile(ledgerPath, 'not-json\n');
  const corrupt = capture(root);
  assert.equal(await runCli(['ledger', 'trace', '--correlation', taskId, '--output', 'json'], corrupt.io), 1);
  assert.match(corrupt.output().stderr, /JSON inválido/);
  assert.equal(corrupt.output().stdout, '');
});

test('alerts is read-only without creating state, composes local diagnostics and fails closed on invalid options or corrupt source', async (t) => {
  const root = await setup(t);

  type AlertsReport = {
    stale_after_seconds: number; evaluated_at: string;
    runtime_sessions_checked: number; runner_runs_checked: number; locks_checked: number;
    audit_gaps_checked: number; sources_checked: number; total_alerts: number;
    counts_by_code: Record<string, number>;
    alerts: {
      code: string; workspace_id?: string; task_id?: string; session_id?: string; run_id?: string;
      total_gaps?: number; counts_by_code?: Record<string, number>;
      source_system?: string; connection_id?: string; source_status?: string;
    }[];
    read_only: boolean;
  };
  const parseAlerts = (stdout: string) => JSON.parse(stdout) as AlertsReport;

  // Sem estado: zero alertas válidos nos dois formatos, sem criar .gubern.
  const emptyJson = capture(root);
  assert.equal(await runCli(['alerts', '--stale-after', '3600', '--output', 'json'], emptyJson.io), 0);
  const emptyReport = parseAlerts(emptyJson.output().stdout);
  assert.equal(emptyReport.total_alerts, 0);
  assert.deepEqual(emptyReport.alerts, []);
  assert.equal(emptyReport.runtime_sessions_checked, 0);
  assert.equal(emptyReport.sources_checked, 0);
  assert.equal(emptyReport.read_only, true);
  const emptyHuman = capture(root);
  assert.equal(await runCli(['alerts', '--stale-after', '3600'], emptyHuman.io), 0);
  assert.match(emptyHuman.output().stdout, /0 alerta\(s\)/);
  assert.match(emptyHuman.output().stdout, /Nenhum alerta operacional local/);
  await assert.rejects(stat(join(root, '.gubern')));

  // Positional estranho, limiar ausente/inválido, --output não-json, opção
  // estranha e opções repetidas falham fechados, sem saída e sem criar estado.
  for (const [args, pattern] of [
    [[], /alerts exige --stale-after/],
    [['extra'], /alerts aceita somente --config, --stale-after e --output json/],
    [['--stale-after', '0'], /--stale-after precisa ser um inteiro entre 1 e 31536000/],
    [['--stale-after', '-1'], /--stale-after precisa ser um inteiro entre 1 e 31536000/],
    [['--stale-after', '31536001'], /--stale-after precisa ser um inteiro entre 1 e 31536000/],
    [['--stale-after', '1.5'], /--stale-after precisa ser um inteiro entre 1 e 31536000/],
    [['--stale-after', 'abc'], /--stale-after precisa ser numérico/],
    [['--stale-after', '3600', '--output', 'yaml'], /alerts aceita somente --output json/],
    [['--stale-after', '3600', '--workspace', 'firmvs'], /alerts aceita somente --config, --stale-after e --output json/],
    [['--stale-after', '3600', '--limit', '1'], /alerts aceita somente --config, --stale-after e --output json/],
    [['--stale-after', '3600', '--stale-after', '3600'], /só pode ser informada uma vez/],
    [['--stale-after', '3600', '--output', 'json', '--output', 'json'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['alerts', ...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
    assert.equal(rejected.output().stdout, '');
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado com lacuna legada simulada (plano persistido, ledger esvaziado) e
  // fonte stale: o agregado de gaps e o alerta de fonte são relatados, sem
  // objetivo/payload na saída e sem escrever nada.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const planned = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for alerts read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], planned.io), 0);
  const stateDirectory = join(root, '.gubern');
  const ledgerPath = join(stateDirectory, 'events', 'ledger.ndjson');
  await writeFile(ledgerPath, '');
  await appendLedgerEvent(stateDirectory, {
    event_type: 'source.snapshot.completed',
    workspace_id: 'firmvs',
    source_system: 'external-system',
    source_event_id: 'obs-1',
    source_observed_at: '2020-01-01T00:00:00.000Z',
    connection_id: 'conn-alerts-test',
    payload: { marker: 'alerts-marker-must-not-leak' },
  });
  const ledgerBefore = await readFile(ledgerPath, 'utf8');
  const stateBefore = await readdir(stateDirectory);

  const reported = capture(root);
  assert.equal(await runCli(['alerts', '--stale-after', '3600', '--output', 'json'], reported.io), 0);
  const report = parseAlerts(reported.output().stdout);
  assert.deepEqual(report.counts_by_code, { audit_gaps_present: 1, source_stale: 1 });
  assert.equal(report.audit_gaps_checked, 1);
  assert.equal(report.sources_checked, 1);
  const gapsAlert = report.alerts.find((alert) => alert.code === 'audit_gaps_present')!;
  assert.equal(gapsAlert.total_gaps, 1);
  assert.deepEqual(gapsAlert.counts_by_code, { plan_missing_creation_event: 1 });
  const sourceAlert = report.alerts.find((alert) => alert.code === 'source_stale')!;
  assert.equal(sourceAlert.source_system, 'external-system');
  assert.equal(sourceAlert.connection_id, 'conn-alerts-test');
  assert.equal(sourceAlert.source_status, 'stale');
  assert.equal(reported.output().stdout.includes('Envelope for alerts'), false);
  assert.equal(reported.output().stdout.includes('alerts-marker-must-not-leak'), false);

  const reportedHuman = capture(root);
  assert.equal(await runCli(['alerts', '--stale-after', '3600'], reportedHuman.io), 0);
  assert.match(reportedHuman.output().stdout, /2 alerta\(s\)/);
  assert.match(reportedHuman.output().stdout, /audit_gaps_present/);
  assert.match(reportedHuman.output().stdout, /source_stale/);
  assert.equal(reportedHuman.output().stdout.includes('alerts-marker-must-not-leak'), false);

  // Nada foi escrito pelos alertas além dos artefatos do preparo do teste.
  assert.equal(await readFile(ledgerPath, 'utf8'), ledgerBefore);
  assert.deepEqual(await readdir(stateDirectory), stateBefore);

  // Fonte corrompida (ledger) falha fechado antes de qualquer saída.
  await writeFile(ledgerPath, 'not-json\n');
  const corrupt = capture(root);
  assert.equal(await runCli(['alerts', '--stale-after', '3600', '--output', 'json'], corrupt.io), 1);
  assert.match(corrupt.output().stderr, /JSON inválido/);
  assert.equal(corrupt.output().stdout, '');
});

test('ledger freshness is read-only without creating state and fails closed on invalid options', async (t) => {
  const root = await setup(t);

  type Freshness = { stale_after_seconds: number; clock_tolerance_seconds: number | null; sources: unknown[] };
  const parseFreshness = (stdout: string) => JSON.parse(stdout) as Freshness;

  // Sem estado, `ledger freshness` não cria .gubern somente para indicar o
  // frescor: ledger vazio válido, nenhum diretório de estado criado.
  const empty = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600'], empty.io), 0);
  assert.deepEqual(parseFreshness(empty.output().stdout), { stale_after_seconds: 3600, clock_tolerance_seconds: null, sources: [] });
  const emptyWorkspace = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600', '--workspace', 'firmvs'], emptyWorkspace.io), 0);
  assert.deepEqual(parseFreshness(emptyWorkspace.output().stdout), { stale_after_seconds: 3600, clock_tolerance_seconds: null, sources: [] });
  const explicitJson = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600', '--output', 'json'], explicitJson.io), 0);
  assert.equal(explicitJson.output().stdout, empty.output().stdout);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha, limiar inválido, workspace inválido/fora do registry e
  // opções repetidas falham fechados, sem criar estado.
  for (const [args, pattern] of [
    [[], /--stale-after precisa ser um inteiro/],
    [['--stale-after', '0'], /--stale-after precisa ser um inteiro/],
    [['--stale-after', '31536001'], /--stale-after precisa ser um inteiro/],
    [['--stale-after', '3600', '--event-type', 'task.plan.created'], /ledger freshness aceita somente --config, --stale-after, --workspace, --clock-tolerance-seconds e --output json/],
    [['--stale-after', '3600', '--limit', '1'], /ledger freshness aceita somente --config, --stale-after, --workspace, --clock-tolerance-seconds e --output json/],
    [['--stale-after', '3600', '--clock-tolerance-seconds', '-1'], /--clock-tolerance-seconds precisa ser um inteiro/],
    [['--stale-after', '3600', '--clock-tolerance-seconds', 'abc'], /--clock-tolerance-seconds precisa ser/],
    [['--stale-after', '3600', '--output', 'yaml'], /ledger freshness aceita somente --output json/],
    [['--stale-after', '3600', '--workspace', 'Firmvs!'], /--workspace inválido para ledger freshness/],
    [['--stale-after', '3600', '--workspace', 'unknown'], /não consta no registry/],
    [['--stale-after', '3600', '--stale-after', '3600'], /só pode ser informada uma vez/],
    [['--stale-after', '3600', '--workspace', 'firmvs', '--workspace', 'firmvs'], /só pode ser informada uma vez/],
    [['--stale-after', '3600', '--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['ledger', 'freshness', ...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente: indica o frescor sem escrever o ledger nem criar artefato.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger freshness read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], plan.io), 0);
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const before = await readFile(ledgerPath, 'utf8');
  const stateBefore = await readdir(join(root, '.gubern'));
  const fresh = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600'], fresh.io), 0);
  assert.deepEqual(parseFreshness(fresh.output().stdout), { stale_after_seconds: 3600, clock_tolerance_seconds: null, sources: [] });
  const freshWorkspace = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600', '--workspace', 'firmvs'], freshWorkspace.io), 0);
  assert.deepEqual(parseFreshness(freshWorkspace.output().stdout), { stale_after_seconds: 3600, clock_tolerance_seconds: null, sources: [] });
  const unknownWorkspace = capture(root);
  assert.equal(await runCli(['ledger', 'freshness', '--stale-after', '3600', '--workspace', 'unknown'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /não consta no registry/);
  assert.equal(await readFile(ledgerPath, 'utf8'), before);
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
});

test('ledger list is read-only without creating state in an empty project', async (t) => {
  const root = await setup(t);

  type Listed = {
    total_events: number;
    filtered_events: number;
    returned: number;
    records: unknown[];
  };
  const parseListed = (stdout: string) => JSON.parse(stdout) as Listed;
  const emptyListing = { total_events: 0, filtered_events: 0, returned: 0, records: [] };

  // Sem estado, `ledger list` não cria .gubern somente para listar:
  // saída de ledger vazio inalterada, com ou sem filtros.
  for (const args of [
    [],
    ['--limit', '5'],
    ['--workspace', 'firmvs'],
    ['--event-type', 'task.plan.created'],
    ['--workspace', 'firmvs', '--event-type', 'task.plan.created', '--limit', '1'],
    ['--output', 'json'],
  ]) {
    const listedRun = capture(root);
    assert.equal(await runCli(['ledger', 'list', ...args], listedRun.io), 0);
    assert.deepEqual(parseListed(listedRun.output().stdout), emptyListing);
  }
  const explicitJson = capture(root);
  assert.equal(await runCli(['ledger', 'list', '--output', 'json'], explicitJson.io), 0);
  const defaultJson = capture(root);
  assert.equal(await runCli(['ledger', 'list'], defaultJson.io), 0);
  assert.equal(explicitJson.output().stdout, defaultJson.output().stdout);
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha, limite inválido, workspace inválido/fora do registry,
  // tipo inválido e opções repetidas falham fechados, sem criar estado.
  for (const [args, pattern] of [
    [['--limit', '0'], /--limit precisa ser um inteiro entre 1 e 200/],
    [['--limit', '201'], /--limit precisa ser um inteiro entre 1 e 200/],
    [['--status', 'draft'], /ledger list aceita somente --config, --limit, --workspace, --event-type e --output json/],
    [['--output', 'yaml'], /ledger list aceita somente --output json/],
    [['--workspace', 'Firmvs!'], /--workspace inválido para ledger list/],
    [['--workspace', 'unknown'], /não consta no registry/],
    [['--event-type', 'task'], /--event-type inválido para ledger list/],
    [['--limit', '1', '--limit', '1'], /só pode ser informada uma vez/],
    [['--workspace', 'firmvs', '--workspace', 'firmvs'], /só pode ser informada uma vez/],
    [['--event-type', 'task.plan.created', '--event-type', 'task.plan.created'], /só pode ser informada uma vez/],
    [['--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli(['ledger', 'list', ...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente: lista sem escrever o ledger nem criar artefato.
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger list read-only',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], plan.io), 0);
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const before = await readFile(ledgerPath, 'utf8');
  const stateBefore = await readdir(join(root, '.gubern'));
  const listedRun = capture(root);
  assert.equal(await runCli(['ledger', 'list', '--workspace', 'firmvs'], listedRun.io), 0);
  assert.equal(parseListed(listedRun.output().stdout).total_events, 1);
  assert.equal(parseListed(listedRun.output().stdout).returned, 1);
  const unknownWorkspace = capture(root);
  assert.equal(await runCli(['ledger', 'list', '--workspace', 'unknown'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /não consta no registry/);
  assert.equal(await readFile(ledgerPath, 'utf8'), before);
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
});

test('ledger list filters by exact workspace and event type without writing events', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Envelope for ledger list filter',
    '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'A safe acceptance criterion',
  ], plan.io), 0);
  const stateDirectory = join(root, '.gubern');
  await appendLedgerEvent(stateDirectory, {
    event_type: 'workspace.discovery.completed', workspace_id: 'firmvs', payload: { fixture_marker: 'discovery' },
  });
  await appendLedgerEvent(stateDirectory, {
    event_type: 'task.plan.created', payload: { fixture_marker: 'unscoped-plan' },
  });
  const ledgerPath = join(stateDirectory, 'events', 'ledger.ndjson');
  const persistedBefore = await readFile(ledgerPath, 'utf8');

  const runList = async (args: string[]) => {
    const result = capture(root);
    const exit = await runCli(['ledger', 'list', ...args], result.io);
    return { exit, ...result.output() };
  };
  const listed = (stdout: string) => JSON.parse(stdout) as {
    total_events: number;
    filtered_events: number;
    returned: number;
    records: { sequence: number; event: { event_type: string; workspace_id?: string } }[];
  };

  const unfiltered = await runList([]);
  assert.equal(unfiltered.exit, 0, unfiltered.stderr);
  assert.deepEqual(
    { total: listed(unfiltered.stdout).total_events, filtered: listed(unfiltered.stdout).filtered_events, returned: listed(unfiltered.stdout).returned },
    { total: 3, filtered: 3, returned: 3 },
  );

  const byWorkspace = await runList(['--workspace', 'firmvs']);
  assert.equal(byWorkspace.exit, 0, byWorkspace.stderr);
  assert.deepEqual(listed(byWorkspace.stdout).records.map((record) => record.sequence), [1, 2]);
  assert.equal(listed(byWorkspace.stdout).filtered_events, 2);
  assert.equal(listed(byWorkspace.stdout).total_events, 3);

  const byType = await runList(['--event-type', 'task.plan.created']);
  assert.equal(byType.exit, 0, byType.stderr);
  assert.deepEqual(listed(byType.stdout).records.map((record) => record.sequence), [1, 3]);

  const combinedLimited = await runList(['--workspace', 'firmvs', '--event-type', 'task.plan.created', '--limit', '1']);
  assert.equal(combinedLimited.exit, 0, combinedLimited.stderr);
  assert.deepEqual(listed(combinedLimited.stdout).records.map((record) => record.sequence), [1]);
  assert.equal(listed(combinedLimited.stdout).filtered_events, 1);

  const latestMatching = await runList(['--event-type', 'task.plan.created', '--limit', '1']);
  assert.equal(latestMatching.exit, 0, latestMatching.stderr);
  assert.deepEqual(listed(latestMatching.stdout).records.map((record) => record.sequence), [3]);
  assert.equal(listed(latestMatching.stdout).filtered_events, 2);

  const noMatch = await runList(['--workspace', 'firmvs', '--event-type', 'task.lifecycle.transitioned']);
  assert.equal(noMatch.exit, 0, noMatch.stderr);
  assert.deepEqual(listed(noMatch.stdout).records, []);
  assert.equal(listed(noMatch.stdout).filtered_events, 0);

  for (const [args, pattern] of [
    [['--workspace', 'unknown'], /não consta no registry/],
    [['--workspace', 'Firmvs!'], /--workspace inválido para ledger list/],
    [['--event-type', 'task'], /--event-type inválido para ledger list/],
    [['--event-type', 'Task.Plan.Created'], /--event-type inválido para ledger list/],
    [['--status', 'draft'], /ledger list aceita somente/],
    [['--workspace', 'firmvs', '--workspace', 'firmvs'], /só pode ser informada uma vez/],
    [['--event-type', 'task.plan.created', '--event-type', 'task.plan.created'], /só pode ser informada uma vez/],
  ] as const) {
    const rejected = await runList([...args]);
    assert.equal(rejected.exit, 1, `${args.join(' ')}: ${rejected.stdout}`);
    assert.match(rejected.stderr, pattern);
  }

  assert.equal(await readFile(ledgerPath, 'utf8'), persistedBefore);
});

test('ledger stores only allowlisted plan metadata', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  const plan = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli([
    'plan', 'Create safe plan', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'No side effects',
  ], plan.io), 0);
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const initial = await readFile(ledgerPath, 'utf8');
  assert.equal(initial.includes('objective'), false);
  assert.equal(initial.includes('acceptance_criteria'), false);
  assert.equal(initial.includes('No side effects'), false);
});

test('Context Bridge reads only published capabilities after an exact local grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const publicationDirectory = join(producerRoot, '.gubern', 'bridge');
  await mkdir(publicationDirectory, { recursive: true, mode: 0o700 });
  const published = await readFile(join(process.cwd(), 'config', 'published-capabilities.example.json'), 'utf8');
  await writeFile(join(publicationDirectory, 'capabilities.json'), published, { mode: 0o600 });
  const stateDirectory = join(root, '.gubern');
  await mkdir(stateDirectory, { mode: 0o700 });
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };

  const denied = capture(root, env);
  assert.equal(await runCli(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], denied.io), 1);
  assert.match(denied.output().stderr, /Acesso ao pacote de capabilities negado/);

  await writeFile(join(stateDirectory, 'bridge-access.yaml'), [
    'version: 1', 'grants:', '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
    '    permission: project.capabilities.read', '    status: approved', '',
  ].join('\n'), { mode: 0o600 });
  const allowed = capture(root, env);
  assert.equal(await runCli(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], allowed.io), 0, allowed.output().stderr);
  assert.equal(allowed.output().stderr, '');
  const output = allowed.output().stdout;
  assert.match(output, /"capabilities": \[/);
  assert.match(output, /ticketing/);
  assert.equal(output.includes('metrics'), false);
  assert.equal(output.includes(producerRoot), false);
  const ledger = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /contextbridge\.capabilities\.read/);
  assert.match(ledger, /dialogix-project/);
  assert.match(ledger, /2026-12-13T11:55:00\.000Z/);
  assert.equal(ledger.includes('ticketing'), false);

  await writeFile(join(stateDirectory, 'bridge-access.yaml'), [
    'version: 1', 'grants:', '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
    '    permission: project.capabilities.read', '    status: revoked', '',
  ].join('\n'), { mode: 0o600 });
  const revoked = capture(root, env);
  assert.equal(await runCli(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], revoked.io), 1);
  assert.match(revoked.output().stderr, /Acesso ao pacote de capabilities negado/);
});

test('Context Bridge reads only published metrics after an exact metrics grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const publicationDirectory = join(producerRoot, '.gubern', 'bridge');
  await mkdir(publicationDirectory, { recursive: true, mode: 0o700 });
  const published = await readFile(join(process.cwd(), 'config', 'published-metrics.example.json'), 'utf8');
  await writeFile(join(publicationDirectory, 'metrics.json'), published, { mode: 0o600 });
  const stateDirectory = join(root, '.gubern');
  await mkdir(stateDirectory, { mode: 0o700 });
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };

  const denied = capture(root, env);
  assert.equal(await runCli(['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'], denied.io), 1);
  assert.match(denied.output().stderr, /Acesso às métricas do Context Bridge negado/);

  await writeFile(join(stateDirectory, 'bridge-access.yaml'), [
    'version: 1', 'grants:', '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
    '    permission: project.capabilities.read', '    status: approved', '',
  ].join('\n'), { mode: 0o600 });
  const capabilitiesOnly = capture(root, env);
  assert.equal(await runCli(['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'], capabilitiesOnly.io), 1);
  assert.match(capabilitiesOnly.output().stderr, /Acesso às métricas do Context Bridge negado/);

  await writeFile(join(stateDirectory, 'bridge-access.yaml'), [
    'version: 1', 'grants:', '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
    '    permission: project.metrics.read', '    status: approved', '',
  ].join('\n'), { mode: 0o600 });
  const allowed = capture(root, env);
  assert.equal(await runCli(['bridge', 'metrics', 'dialogix', '--workspace', 'firmvs'], allowed.io), 0, allowed.output().stderr);
  assert.equal(allowed.output().stderr, '');
  const output = allowed.output().stdout;
  assert.match(output, /"metrics": \[/);
  assert.match(output, /open-issues/);
  assert.equal(output.includes('capabilities'), false);
  assert.equal(output.includes(producerRoot), false);

  const capabilitiesBlocked = capture(root, env);
  assert.equal(await runCli(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], capabilitiesBlocked.io), 1);
  assert.match(capabilitiesBlocked.output().stderr, /Acesso ao pacote de capabilities negado/);

  const reversed = capture(root, env);
  assert.equal(await runCli(['bridge', 'metrics', 'firmvs', '--workspace', 'dialogix'], reversed.io), 1);
  assert.match(reversed.output().stderr, /Acesso às métricas do Context Bridge negado/);

  const ledger = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /contextbridge\.metrics\.read/);
  assert.match(ledger, /"metric_count":2/);
  assert.match(ledger, /dialogix-project/);
  assert.match(ledger, /2026-12-13T11:55:00\.000Z/);
  assert.equal(ledger.includes('open-issues'), false);
  assert.equal(ledger.includes('release-readiness'), false);
  assert.equal(ledger.includes('"value"'), false);

  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0, verify.output().stderr);
  assert.match(verify.output().stdout, /Integridade OK: 1 evento/);
});

test('Context Bridge brief composes capabilities and metrics only with both exact grants', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const publicationDirectory = join(producerRoot, '.gubern', 'bridge');
  await mkdir(publicationDirectory, { recursive: true, mode: 0o700 });
  const publishedCapabilities = await readFile(join(process.cwd(), 'config', 'published-capabilities.example.json'), 'utf8');
  const publishedMetrics = await readFile(join(process.cwd(), 'config', 'published-metrics.example.json'), 'utf8');
  await writeFile(join(publicationDirectory, 'capabilities.json'), publishedCapabilities, { mode: 0o600 });
  await writeFile(join(publicationDirectory, 'metrics.json'), publishedMetrics, { mode: 0o600 });
  const stateDirectory = join(root, '.gubern');
  await mkdir(stateDirectory, { mode: 0o700 });
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const grantFile = async (permissions: Array<'project.capabilities.read' | 'project.metrics.read'>, status = 'approved') => {
    const lines = ['version: 1', 'grants:'];
    for (const permission of permissions) {
      lines.push('  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
        '    permission: ' + permission, '    status: ' + status);
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };
  const brief = async (extra: string[] = []) => {
    const run = capture(root, env);
    const code = await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', ...extra], run.io);
    return { run, code };
  };
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // sem grants (arquivo de policy ainda ausente): nega sem vazar conteúdo
  const noGrants = capture(root, env);
  assertDenied(noGrants, await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'firmvs'], noGrants.io));

  await grantFile(['project.capabilities.read']);
  const capabilitiesOnly = await brief();
  assertDenied(capabilitiesOnly.run, capabilitiesOnly.code);

  await grantFile(['project.metrics.read']);
  const metricsOnly = await brief();
  assertDenied(metricsOnly.run, metricsOnly.code);

  await writeFile(join(stateDirectory, 'bridge-access.yaml'), [
    'version: 1', 'grants:',
    '  - consumer_workspace_id: dialogix', '    producer_workspace_id: firmvs',
    '    permission: project.capabilities.read', '    status: approved',
    '  - consumer_workspace_id: dialogix', '    producer_workspace_id: firmvs',
    '    permission: project.metrics.read', '    status: approved', '',
  ].join('\n'), { mode: 0o600 });
  const reversed = await brief();
  assertDenied(reversed.run, reversed.code);

  await grantFile(['project.capabilities.read', 'project.metrics.read'], 'revoked');
  const revoked = await brief();
  assertDenied(revoked.run, revoked.code);

  await grantFile(['project.capabilities.read', 'project.metrics.read']);
  const ghostConsumer = capture(root, env);
  assertDenied(ghostConsumer, await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'fantasma'], ghostConsumer.io));
  const ghostProducer = capture(root, env);
  assertDenied(ghostProducer, await runCli(['bridge', 'brief', 'fantasma', '--workspace', 'firmvs'], ghostProducer.io));

  const human = await brief();
  assert.equal(human.code, 0, human.run.output().stderr);
  assert.equal(human.run.output().stderr, '');
  assert.match(human.run.output().stdout, /Context Bridge brief: consumer=firmvs producer=dialogix/);
  assert.match(human.run.output().stdout, /ticketing/);
  assert.match(human.run.output().stdout, /public-api/);
  assert.match(human.run.output().stdout, /open-issues: 12 count \(observed\)/);
  assert.match(human.run.output().stdout, /release-readiness: null \(unavailable\)/);
  assert.match(human.run.output().stdout, /unverified/);
  assert.equal(human.run.output().stdout.includes(producerRoot), false);

  const json = await brief(['--output', 'json']);
  assert.equal(json.code, 0, json.run.output().stderr);
  const parsed = JSON.parse(json.run.output().stdout) as Record<string, unknown>;
  assert.equal(parsed.consumer_workspace_id, 'firmvs');
  assert.equal(parsed.producer_workspace_id, 'dialogix');
  assert.equal(parsed.reported_data_verification, 'unverified');
  const capabilitiesSection = parsed.capabilities as Record<string, unknown>;
  assert.deepEqual(capabilitiesSection.capabilities, ['ticketing', 'public-api']);
  assert.equal(capabilitiesSection.source_system, 'dialogix-project');
  assert.equal(capabilitiesSection.classification, 'public');
  const metricsSection = parsed.metrics as Record<string, unknown>;
  assert.equal((metricsSection.metrics as unknown[]).length, 2);
  assert.equal(json.run.output().stdout.includes(producerRoot), false);

  // proveniências divergentes são preservadas por seção, nunca mescladas
  const divergentMetrics = {
    ...JSON.parse(publishedMetrics) as Record<string, unknown>,
    published_at: '2026-12-14T09:30:00.000Z',
    source_updated_at: '2026-12-14T09:00:00.000Z',
  };
  await writeFile(join(publicationDirectory, 'metrics.json'), JSON.stringify(divergentMetrics), { mode: 0o600 });
  const divergent = await brief(['--output', 'json']);
  assert.equal(divergent.code, 0, divergent.run.output().stderr);
  const divergentParsed = JSON.parse(divergent.run.output().stdout) as { capabilities: Record<string, unknown>; metrics: Record<string, unknown> };
  assert.equal(divergentParsed.capabilities.published_at, '2026-12-13T12:00:00.000Z');
  assert.equal(divergentParsed.metrics.published_at, '2026-12-14T09:30:00.000Z');

  // artefato ausente falha fechado sem saída parcial nem novo evento de auditoria
  const ledgerBefore = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  const briefEventsBefore = ledgerBefore.split('contextbridge.brief.read').length - 1;
  assert.equal(briefEventsBefore, 3);
  await rm(join(publicationDirectory, 'metrics.json'));
  const missingArtifact = await brief();
  assert.equal(missingArtifact.code, 1);
  assert.equal(missingArtifact.run.output().stdout, '');
  const ledgerAfter = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfter.split('contextbridge.brief.read').length - 1, briefEventsBefore);

  // opções inválidas falham antes de ler, mesmo com os dois grants aprovados
  const badOutput = capture(root, env);
  assert.equal(await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--output', 'yaml'], badOutput.io), 1);
  assert.match(badOutput.output().stderr, /bridge brief aceita somente --output json/);
  const unknownOption = capture(root, env);
  assert.equal(await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--limit', '1'], unknownOption.io), 1);
  assert.match(unknownOption.output().stderr, /bridge brief aceita somente --config, --workspace, --clock-tolerance-seconds e --output json/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const noWorkspace = capture(root, env);
  assert.equal(await runCli(['bridge', 'brief', 'dialogix'], noWorkspace.io), 1);
  assert.match(noWorkspace.output().stderr, /Informe --workspace/);
  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['bridge', 'brief', 'dialogix', '--workspace', 'Firmvs!'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para bridge brief/);
  const badProducer = capture(root, env);
  assert.equal(await runCli(['bridge', 'brief', 'Dialogix!', '--workspace', 'firmvs'], badProducer.io), 1);
  assert.match(badProducer.output().stderr, /Workspace produtor inválido para bridge brief/);

  const ledger = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /contextbridge\.brief\.read/);
  assert.match(ledger, /"capability_count":2/);
  assert.match(ledger, /"metric_count":2/);
  assert.equal(ledger.includes('ticketing'), false);
  assert.equal(ledger.includes('open-issues'), false);
  assert.equal(ledger.includes('"value"'), false);
  assert.equal(ledger.includes(producerRoot), false);

  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0, verify.output().stderr);
  assert.match(verify.output().stdout, /Integridade OK:/);
});

test('Context Bridge request opens a local work request only with the exact create grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const title = 'Revisar contrato SENTINELA-WR62';
  const request = async (extra: string[] = [], producer = 'dialogix', consumer = 'firmvs', requestTitle = title) => {
    const run = capture(root, env);
    const args = ['bridge', 'request', producer, '--workspace', consumer, '--title', requestTitle, ...extra];
    return { run, code: await runCli(args, run.io) };
  };
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern, registro ou evento.
  const empty = await request();
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };
  const recordsDirectory = join(stateDirectory, 'bridge-work-requests');
  const assertNoRecord = async () => {
    await assert.rejects(stat(recordsDirectory), { code: 'ENOENT' });
    await assert.rejects(readFile(join(stateDirectory, 'events', 'ledger.ndjson')));
  };

  // Grants de leitura nunca autorizam abrir pedido.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.capabilities.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.metrics.read' },
  ]);
  const readOnly = await request();
  assertDenied(readOnly.run, readOnly.code);
  await assertNoRecord();

  // Grant create revogado e par invertido negam sem escrita.
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create', status: 'revoked' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await request()));
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.create' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await request()));
  const ghost = await request([], 'dialogix', 'fantasma');
  assertDenied(ghost.run, ghost.code);
  await assertNoRecord();

  // Com o grant exato aprovado, inválidos falham antes de qualquer escrita.
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' }]);
  const missingTitle = capture(root, env);
  assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs'], missingTitle.io), 1);
  assert.match(missingTitle.output().stderr, /Informe --title/);
  for (const badTitle of [' Título com borda', 'x'.repeat(161), 'com\nquebra']) {
    const bad = await request([], 'dialogix', 'firmvs', badTitle);
    assert.equal(bad.code, 1);
    assert.equal(bad.run.output().stdout, '');
    assert.match(bad.run.output().stderr, /Título do work request inválido/);
  }
  const badOutput = await request(['--output', 'yaml']);
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request aceita somente --output json/);
  const unknownOption = await request(['--limit', '1']);
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request aceita somente --config, --workspace, --title, --ttl-seconds e --output json/);
  const repeatedTitle = capture(root, env);
  assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', title, '--title', title], repeatedTitle.io), 1);
  assert.match(repeatedTitle.output().stderr, /só pode ser informada uma vez/);
  await assertNoRecord();

  // Pedido válido em texto: um único registro privado no consumidor, nada no produtor.
  const created = await request();
  assert.equal(created.code, 0, created.run.output().stderr);
  assert.equal(created.run.output().stderr, '');
  assert.match(created.run.output().stdout, /consumer=firmvs producer=dialogix/);
  assert.match(created.run.output().stdout, /pending_local_review/);
  assert.match(created.run.output().stdout, new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(created.run.output().stdout, /Nenhum plano ou tarefa foi criado/);
  const names = await readdir(recordsDirectory);
  assert.equal(names.length, 1);
  assert.match(names[0]!, /^[a-f0-9]{64}\.json$/);
  const recordPath = join(recordsDirectory, names[0]!);
  assert.equal((await stat(recordPath)).mode & 0o777, 0o600);
  const record = JSON.parse(await readFile(recordPath, 'utf8')) as Record<string, unknown>;
  assert.equal(record.consumer_workspace_id, 'firmvs');
  assert.equal(record.producer_workspace_id, 'dialogix');
  assert.equal(record.title, title);
  assert.equal(record.dispatch_authorized, false);
  assert.equal(record.plan_created, false);
  assert.deepEqual(await readdir(producerRoot), []);
  const ledgerAfterCreate = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfterCreate.split('contextbridge.work_request.created').length - 1, 1);
  assert.equal(ledgerAfterCreate.includes(title), false);
  assert.equal(ledgerAfterCreate.includes(String(record.request_id)), true);

  // Replay exato em JSON: mesmo registro, sem novo arquivo nem evento.
  const replay = await request(['--output', 'json']);
  assert.equal(replay.code, 0, replay.run.output().stderr);
  const replayParsed = JSON.parse(replay.run.output().stdout) as Record<string, unknown>;
  assert.equal(replayParsed.request_created, false);
  assert.equal(replayParsed.request_replayed, true);
  assert.equal(replayParsed.request_id, record.request_id);
  assert.equal(replayParsed.created_at, record.created_at);
  assert.deepEqual(await readdir(recordsDirectory), names);
  assert.equal((await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'))
    .split('contextbridge.work_request.created').length - 1, 1);

  // Título distinto é um pedido novo; a cadeia continua íntegra.
  const second = await request(['--output', 'json'], 'dialogix', 'firmvs', 'Pedido distinto SENTINELA-WR62-B');
  assert.equal(second.code, 0, second.run.output().stderr);
  const secondParsed = JSON.parse(second.run.output().stdout) as Record<string, unknown>;
  assert.equal(secondParsed.request_created, true);
  assert.notEqual(secondParsed.request_id, record.request_id);
  assert.equal((await readdir(recordsDirectory)).length, 2);

  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0, verify.output().stderr);
  assert.match(verify.output().stdout, /Integridade OK: 2 evento\(s\) verificado\(s\)\./);
});

test('Context Bridge requests lists addressed work requests read-only only with the exact read grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requests = async (extra: string[] = [], producer = 'dialogix', consumer = 'firmvs') => {
    const run = capture(root, env);
    const args = ['bridge', 'requests', producer, '--workspace', consumer, ...extra];
    return { run, code: await runCli(args, run.io) };
  };
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await requests();
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };
  const recordsDirectory = join(stateDirectory, 'bridge-work-requests');

  // O grant de create nunca autoriza a leitura; revogado/invertido/fantasma negam.
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await requests()));
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read', status: 'revoked' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await requests()));
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.read' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await requests()));
  const ghost = await requests([], 'dialogix', 'fantasma');
  assertDenied(ghost.run, ghost.code);
  assertDenied(...((r) => [r.run, r.code] as const)(await requests([], 'firmvs', 'firmvs')));
  await assert.rejects(stat(recordsDirectory), { code: 'ENOENT' });

  // Com os grants exatos, inválidos falham fechados sem saída nem escrita.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.create' },
  ]);
  const missingWorkspace = capture(root, env);
  assert.equal(await runCli(['bridge', 'requests', 'dialogix'], missingWorkspace.io), 1);
  assert.match(missingWorkspace.output().stderr, /Informe --workspace/);
  assert.equal(missingWorkspace.output().stdout, '');
  const unknownOption = await requests(['--title', 'x']);
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge requests aceita somente --config, --workspace e --output json/);
  const badOutput = await requests(['--output', 'yaml']);
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge requests aceita somente --output json/);
  const repeatedWorkspace = capture(root, env);
  assert.equal(await runCli(['bridge', 'requests', 'dialogix', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeatedWorkspace.io), 1);
  assert.match(repeatedWorkspace.output().stderr, /só pode ser informada uma vez/);
  await assert.rejects(stat(recordsDirectory), { code: 'ENOENT' });

  // Grant aprovado mas nenhum pedido do par: zero honesto, exit 0, sem criar o diretório.
  const zero = await requests(['--output', 'json']);
  assert.equal(zero.code, 0, zero.run.output().stderr);
  const zeroParsed = JSON.parse(zero.run.output().stdout) as Record<string, unknown>;
  assert.match(String(zeroParsed.evaluated_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  assert.deepEqual({ ...zeroParsed, evaluated_at: 'fixed' }, {
    consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', evaluated_at: 'fixed', request_count: 0, requests: [],
  });
  await assert.rejects(stat(recordsDirectory), { code: 'ENOENT' });

  // Três pedidos abertos pelo verbo existente: dois do par consultado, um do par invertido.
  const open = async (producer: string, consumer: string, title: string) => {
    const run = capture(root, env);
    const code = await runCli(['bridge', 'request', producer, '--workspace', consumer, '--title', title], run.io);
    assert.equal(code, 0, run.output().stderr);
  };
  await open('dialogix', 'firmvs', 'Pedido A SENTINELA-WR63');
  await open('dialogix', 'firmvs', 'Pedido B SENTINELA-WR63');
  await open('firmvs', 'dialogix', 'Pedido invertido SENTINELA-WR63');

  const snapshot = async () => {
    const files = new Map<string, string>();
    files.set('bridge-access.yaml', await readFile(join(stateDirectory, 'bridge-access.yaml'), 'utf8'));
    files.set('events/ledger.ndjson', await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'));
    for (const name of (await readdir(recordsDirectory)).sort()) {
      files.set('bridge-work-requests/' + name, await readFile(join(recordsDirectory, name), 'utf8'));
    }
    return files;
  };
  const before = await snapshot();

  // Texto: somente o par exato, com estado persistido e nenhum pedido invertido.
  const listed = await requests();
  assert.equal(listed.code, 0, listed.run.output().stderr);
  assert.match(listed.run.output().stdout, /consumer=firmvs producer=dialogix \| 2 pedido\(s\)/);
  assert.match(listed.run.output().stdout, /Pedido A SENTINELA-WR63/);
  assert.match(listed.run.output().stdout, /Pedido B SENTINELA-WR63/);
  assert.equal(listed.run.output().stdout.includes('Pedido invertido SENTINELA-WR63'), false);
  assert.match(listed.run.output().stdout, /pending_local_review/);
  assert.match(listed.run.output().stdout, /nenhum pedido foi aceito/);

  // JSON: contagem e registros integrais do par, proveniência preservada.
  const listedJson = await requests(['--output', 'json']);
  assert.equal(listedJson.code, 0, listedJson.run.output().stderr);
  const parsed = JSON.parse(listedJson.run.output().stdout) as {
    consumer_workspace_id: string; producer_workspace_id: string; request_count: number;
    requests: Array<Record<string, unknown>>;
  };
  assert.equal(parsed.consumer_workspace_id, 'firmvs');
  assert.equal(parsed.producer_workspace_id, 'dialogix');
  assert.equal(parsed.request_count, 2);
  assert.deepEqual(parsed.requests.map((record) => record.title).sort(),
    ['Pedido A SENTINELA-WR63', 'Pedido B SENTINELA-WR63']);
  for (const record of parsed.requests) {
    assert.equal(record.status, 'pending_local_review');
    assert.equal(record.dispatch_authorized, false);
    assert.equal(record.plan_created, false);
    assert.equal(record.expired, false);
    assert.equal('ttl_seconds' in record, false);
    assert.equal('expires_at' in record, false);
  }

  // Leitura pura: nenhum persistido mudou (nem ledger, nem registros, nem policy).
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await readdir(producerRoot), []);

  // Registro adulterado de outro par falha fechado antes de qualquer saída.
  const names = await readdir(recordsDirectory);
  for (const name of names) {
    const path = join(recordsDirectory, name);
    const stored = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    if (stored.title === 'Pedido invertido SENTINELA-WR63') {
      await writeFile(path, JSON.stringify({ ...stored, title: 'Título adulterado WR63' }) + '\n');
    }
  }
  const tampered = await requests();
  assert.equal(tampered.code, 1);
  assert.equal(tampered.run.output().stdout, '');
  assert.match(tampered.run.output().stderr, /work request do Context Bridge inválido/);
});


test('Context Bridge request-review records the producer decision only with the exact review grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requestsDirectory = join(stateDirectory, 'bridge-work-requests');
  const reviewsDirectory = join(stateDirectory, 'bridge-work-request-reviews');
  const title = 'Revisar contrato SENTINELA-WR65';
  const review = async (extra: string[] = [], producer = 'dialogix', consumer = 'firmvs', requestId = '0'.repeat(64), decision = 'accepted') => {
    const run = capture(root, env);
    const args = ['bridge', 'request-review', producer, '--workspace', consumer, '--request', requestId, '--decision', decision, ...extra];
    return { run, code: await runCli(args, run.io) };
  };
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await review();
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };
  const assertNoReview = async () => {
    await assert.rejects(stat(reviewsDirectory), { code: 'ENOENT' });
  };

  // Grants de create/read nunca autorizam decidir; revogado/invertido/fantasma negam sem escrita.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
  ]);
  assertDenied(...((r) => [r.run, r.code] as const)(await review()));
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review', status: 'revoked' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await review()));
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.review' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await review()));
  const ghost = await review([], 'dialogix', 'fantasma');
  assertDenied(ghost.run, ghost.code);
  await assertNoReview();

  // Abre um pedido pelo verbo existente (grant create) e captura seus bytes.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
  ]);
  const opened = capture(root, env);
  assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', title], opened.io), 0, opened.output().stderr);
  const requestNames = await readdir(requestsDirectory);
  assert.equal(requestNames.length, 1);
  const requestPath = join(requestsDirectory, requestNames[0]!);
  const requestBytes = await readFile(requestPath, 'utf8');
  const requestRecord = JSON.parse(requestBytes) as Record<string, unknown>;
  const requestId = String(requestRecord.request_id);

  // Inválidos com o grant aprovado falham fechados antes de qualquer escrita.
  const missingRequest = capture(root, env);
  assert.equal(await runCli(['bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--decision', 'accepted'], missingRequest.io), 1);
  assert.match(missingRequest.output().stderr, /Informe --request/);
  const missingDecision = capture(root, env);
  assert.equal(await runCli(['bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', requestId], missingDecision.io), 1);
  assert.match(missingDecision.output().stderr, /Informe --decision/);
  const badRequest = await review([], 'dialogix', 'firmvs', 'xyz');
  assert.equal(badRequest.code, 1);
  assert.equal(badRequest.run.output().stdout, '');
  assert.match(badRequest.run.output().stderr, /--request inválido/);
  const badDecision = await review([], 'dialogix', 'firmvs', requestId, 'maybe');
  assert.equal(badDecision.code, 1);
  assert.match(badDecision.run.output().stderr, /Decisão do work request inválida/);
  const badOutput = await review(['--output', 'yaml'], 'dialogix', 'firmvs', requestId);
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request-review aceita somente --output json/);
  const unknownOption = await review(['--title', 'x'], 'dialogix', 'firmvs', requestId);
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request-review aceita somente --config, --workspace, --request, --decision e --output json/);
  const repeatedDecision = await review(['--decision', 'accepted'], 'dialogix', 'firmvs', requestId);
  assert.equal(repeatedDecision.code, 1);
  assert.match(repeatedDecision.run.output().stderr, /só pode ser informada uma vez/);
  await assertNoReview();

  // Pedido desconhecido (hex válido) falha fechado sem criar registro de decisão.
  const unknown = await review([], 'dialogix', 'firmvs', 'f'.repeat(64));
  assert.equal(unknown.code, 1);
  assert.equal(unknown.run.output().stdout, '');
  assert.match(unknown.run.output().stderr, /não encontrado/);
  await assertNoReview();

  // Aceite em texto: registro separado privado, original byte-idêntico, um evento sem o título.
  const accepted = await review([], 'dialogix', 'firmvs', requestId, 'accepted');
  assert.equal(accepted.code, 0, accepted.run.output().stderr);
  assert.equal(accepted.run.output().stderr, '');
  assert.match(accepted.run.output().stdout, /decisão accepted/);
  assert.match(accepted.run.output().stdout, /Nenhum plano ou tarefa foi criado/);
  assert.deepEqual(await readdir(reviewsDirectory), [requestId + '.json']);
  const reviewPath = join(reviewsDirectory, requestId + '.json');
  assert.equal((await stat(reviewPath)).mode & 0o777, 0o600);
  const reviewRecord = JSON.parse(await readFile(reviewPath, 'utf8')) as Record<string, unknown>;
  assert.equal(reviewRecord.consumer_workspace_id, 'firmvs');
  assert.equal(reviewRecord.producer_workspace_id, 'dialogix');
  assert.equal(reviewRecord.decision, 'accepted');
  assert.equal(reviewRecord.request_fingerprint_sha256, requestRecord.fingerprint_sha256);
  assert.equal(reviewRecord.dispatch_authorized, false);
  assert.equal(reviewRecord.plan_created, false);
  assert.equal(await readFile(requestPath, 'utf8'), requestBytes);
  assert.deepEqual(await readdir(producerRoot), []);
  const ledgerAfterAccept = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfterAccept.split('contextbridge.work_request.reviewed').length - 1, 1);
  assert.equal(ledgerAfterAccept.includes(title), false);

  // Replay da mesma decisão em JSON: mesmo registro, sem novo arquivo nem evento.
  const replay = await review(['--output', 'json'], 'dialogix', 'firmvs', requestId, 'accepted');
  assert.equal(replay.code, 0, replay.run.output().stderr);
  const replayParsed = JSON.parse(replay.run.output().stdout) as Record<string, unknown>;
  assert.equal(replayParsed.review_created, false);
  assert.equal(replayParsed.review_replayed, true);
  assert.equal(replayParsed.request_id, requestId);
  assert.equal(replayParsed.decided_at, reviewRecord.decided_at);
  assert.deepEqual(await readdir(reviewsDirectory), [requestId + '.json']);
  assert.equal((await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'))
    .split('contextbridge.work_request.reviewed').length - 1, 1);

  // Decisão divergente falha fechada: registro e evento permanecem os primeiros.
  const divergent = await review([], 'dialogix', 'firmvs', requestId, 'rejected');
  assert.equal(divergent.code, 1);
  assert.equal(divergent.run.output().stdout, '');
  assert.match(divergent.run.output().stderr, /divergente/);
  assert.equal(await readFile(reviewPath, 'utf8'), JSON.stringify(reviewRecord, null, 2) + '\n');
  assert.equal((await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'))
    .split('contextbridge.work_request.reviewed').length - 1, 1);

  // Um segundo pedido pode ser rejeitado; a cadeia continua íntegra.
  const secondTitle = 'Pedido rejeitado SENTINELA-WR65';
  const openedSecond = capture(root, env);
  assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', secondTitle], openedSecond.io), 0, openedSecond.output().stderr);
  const secondNames = (await readdir(requestsDirectory)).filter((name) => name !== requestNames[0]);
  assert.equal(secondNames.length, 1);
  const secondRecord = JSON.parse(await readFile(join(requestsDirectory, secondNames[0]!), 'utf8')) as Record<string, unknown>;
  const rejected = await review(['--output', 'json'], 'dialogix', 'firmvs', String(secondRecord.request_id), 'rejected');
  assert.equal(rejected.code, 0, rejected.run.output().stderr);
  const rejectedParsed = JSON.parse(rejected.run.output().stdout) as Record<string, unknown>;
  assert.equal(rejectedParsed.review_created, true);
  assert.equal(rejectedParsed.decision, 'rejected');
  assert.equal((await readdir(reviewsDirectory)).length, 2);
  assert.equal((await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'))
    .split('event_type":"contextbridge.work_request.reviewed').length - 1, 2);

  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0, verify.output().stderr);
  assert.match(verify.output().stdout, /Integridade OK:/);

  // Registro adulterado de outro par fecha a decisão antes de qualquer escrita nova.
  const secondStored = JSON.parse(await readFile(join(requestsDirectory, secondNames[0]!), 'utf8')) as Record<string, unknown>;
  await writeFile(join(requestsDirectory, secondNames[0]!), JSON.stringify({ ...secondStored, title: 'Título adulterado WR65' }) + '\n');
  const tampered = await review([], 'dialogix', 'firmvs', requestId, 'accepted');
  assert.equal(tampered.code, 1);
  assert.equal(tampered.run.output().stdout, '');
  assert.match(tampered.run.output().stderr, /work request do Context Bridge inválido/);
  assert.equal((await readdir(reviewsDirectory)).length, 2);
});

test('Context Bridge request-plan turns only an accepted request into one leader draft plan with the exact plan grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requestsDirectory = join(stateDirectory, 'bridge-work-requests');
  const reviewsDirectory = join(stateDirectory, 'bridge-work-request-reviews');
  const linksDirectory = join(stateDirectory, 'bridge-work-request-plans');
  const plansDirectory = join(stateDirectory, 'plans');
  const title = 'Revisar contrato SENTINELA-WR66';
  const planArgs = [
    '--risk', 'L2', '--accept', 'Critério SENTINELA-WR66', '--accept', 'Segundo critério',
    '--constraint', 'Sem dispatch', '--max-cost', '12.5', '--currency', 'brl', '--timeout', '600',
  ];
  const plan = async (extra: string[] = [], producer = 'dialogix', consumer = 'firmvs', requestId = '0'.repeat(64), options = planArgs) => {
    const run = capture(root, env);
    const args = ['bridge', 'request-plan', producer, '--workspace', consumer, '--request', requestId, ...options, ...extra];
    return { run, code: await runCli(args, run.io) };
  };
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await plan();
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };
  const assertNoPlanOrLink = async () => {
    await assert.rejects(stat(plansDirectory), { code: 'ENOENT' });
    await assert.rejects(stat(linksDirectory), { code: 'ENOENT' });
  };

  // Grants de create/read/review nunca autorizam planejar; revogado/invertido/fantasma negam sem escrita.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
  ]);
  assertDenied(...((r) => [r.run, r.code] as const)(await plan()));
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan', status: 'revoked' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await plan()));
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.plan' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await plan()));
  const ghost = await plan([], 'dialogix', 'fantasma');
  assertDenied(ghost.run, ghost.code);
  await assertNoPlanOrLink();

  // Abre três pedidos (aceito, pendente, rejeitado) pelos verbos existentes e captura os bytes.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan' },
  ]);
  const openRequest = async (requestTitle: string) => {
    const opened = capture(root, env);
    assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', requestTitle, '--output', 'json'], opened.io), 0, opened.output().stderr);
    return JSON.parse(opened.output().stdout) as Record<string, unknown>;
  };
  const decide = async (requestId: string, decision: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--decision', decision], run.io), 0, run.output().stderr);
  };
  const acceptedRecord = await openRequest(title);
  const requestId = String(acceptedRecord.request_id);
  const pendingRecord = await openRequest('Pedido pendente SENTINELA-WR66');
  const rejectedRecord = await openRequest('Pedido rejeitado SENTINELA-WR66');
  await decide(requestId, 'accepted');
  await decide(String(rejectedRecord.request_id), 'rejected');
  const requestBytesBefore = await readFile(join(requestsDirectory, requestId + '.json'), 'utf8');
  const reviewBytesBefore = await readFile(join(reviewsDirectory, requestId + '.json'), 'utf8');

  // Inválidos com o grant aprovado falham fechados antes de qualquer escrita de plano/vínculo.
  const missingRequest = capture(root, env);
  assert.equal(await runCli(['bridge', 'request-plan', 'dialogix', '--workspace', 'firmvs', ...planArgs], missingRequest.io), 1);
  assert.match(missingRequest.output().stderr, /Informe --request/);
  const badRequest = await plan([], 'dialogix', 'firmvs', 'xyz');
  assert.equal(badRequest.code, 1);
  assert.match(badRequest.run.output().stderr, /--request inválido/);
  const missingRisk = await plan([], 'dialogix', 'firmvs', requestId, ['--accept', 'Critério']);
  assert.equal(missingRisk.code, 1);
  assert.match(missingRisk.run.output().stderr, /Informe --risk/);
  const missingAccept = await plan([], 'dialogix', 'firmvs', requestId, ['--risk', 'L1']);
  assert.equal(missingAccept.code, 1);
  assert.match(missingAccept.run.output().stderr, /--accept/);
  const badOutput = await plan(['--output', 'yaml'], 'dialogix', 'firmvs', requestId);
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request-plan aceita somente --output json/);
  const unknownOption = await plan(['--title', 'x'], 'dialogix', 'firmvs', requestId);
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request-plan aceita somente/);
  const repeatedRisk = await plan(['--risk', 'L3'], 'dialogix', 'firmvs', requestId);
  assert.equal(repeatedRisk.code, 1);
  assert.match(repeatedRisk.run.output().stderr, /só pode ser informada uma vez/);
  await assertNoPlanOrLink();

  // Pendente, rejeitado e desconhecido negam sem escrita.
  for (const [target, pattern] of [
    [String(pendingRecord.request_id), /sem decisão aceita/],
    [String(rejectedRecord.request_id), /sem decisão aceita/],
    ['f'.repeat(64), /não encontrado/],
  ] as const) {
    const refused = await plan([], 'dialogix', 'firmvs', target);
    assert.equal(refused.code, 1);
    assert.equal(refused.run.output().stdout, '');
    assert.match(refused.run.output().stderr, pattern);
  }
  await assertNoPlanOrLink();

  // Aceito em texto: um plano draft no produtor, vínculo singular privado, originais byte-idênticos.
  const created = await plan([], 'dialogix', 'firmvs', requestId);
  assert.equal(created.code, 0, created.run.output().stderr);
  assert.equal(created.run.output().stderr, '');
  assert.match(created.run.output().stdout, /producer=dialogix/);
  assert.match(created.run.output().stdout, /estado draft/);
  assert.match(created.run.output().stdout, /Nenhuma transição para ready\/queue/);
  const planNames = await readdir(plansDirectory);
  assert.equal(planNames.length, 1);
  assert.match(planNames[0]!, /^task_[0-9a-f-]{36}\.json$/);
  const taskId = planNames[0]!.slice(0, -'.json'.length);
  const planRecord = JSON.parse(await readFile(join(plansDirectory, planNames[0]!), 'utf8')) as Record<string, unknown>;
  assert.equal(planRecord.task_id, taskId);
  assert.equal(planRecord.workspace_id, 'dialogix');
  assert.equal(planRecord.status, 'draft');
  assert.equal(planRecord.objective, title);
  assert.deepEqual(planRecord.dependencies, []);
  assert.equal(planRecord.risk_level, 'L2');
  assert.deepEqual(planRecord.acceptance_criteria, ['Critério SENTINELA-WR66', 'Segundo critério']);
  assert.deepEqual(planRecord.constraints, ['Sem dispatch']);
  assert.deepEqual(planRecord.budget, { max_estimated_cost: 12.5, currency: 'BRL', max_runtime_seconds: 600 });
  assert.equal('runtime_profile' in planRecord, false);
  const linkNames = await readdir(linksDirectory);
  assert.deepEqual(linkNames, [requestId + '.json']);
  const linkPath = join(linksDirectory, linkNames[0]!);
  assert.equal((await stat(linkPath)).mode & 0o777, 0o600);
  const linkRecord = JSON.parse(await readFile(linkPath, 'utf8')) as Record<string, unknown>;
  assert.equal(linkRecord.request_id, requestId);
  assert.equal(linkRecord.task_id, taskId);
  assert.equal(linkRecord.consumer_workspace_id, 'firmvs');
  assert.equal(linkRecord.producer_workspace_id, 'dialogix');
  assert.equal(linkRecord.status, 'draft_plan_created');
  assert.equal(linkRecord.dispatch_authorized, false);
  assert.equal(linkRecord.request_fingerprint_sha256, acceptedRecord.fingerprint_sha256);
  const reviewRecord = JSON.parse(await readFile(join(reviewsDirectory, requestId + '.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(linkRecord.review_fingerprint_sha256, reviewRecord.fingerprint_sha256);
  assert.equal(await readFile(join(requestsDirectory, requestId + '.json'), 'utf8'), requestBytesBefore);
  assert.equal(await readFile(join(reviewsDirectory, requestId + '.json'), 'utf8'), reviewBytesBefore);
  assert.deepEqual(await readdir(producerRoot), []);
  const ledgerAfterCreate = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfterCreate.split('"event_type":"task.plan.created"').length - 1, 1);
  assert.equal(ledgerAfterCreate.split('contextbridge.work_request.plan_created').length - 1, 1);
  assert.equal(ledgerAfterCreate.includes(title), false);

  // O plano draft é visível pelas consultas existentes, sem transição.
  const shown = capture(root, env);
  assert.equal(await runCli(['plan', 'show', taskId], shown.io), 0, shown.output().stderr);
  assert.equal((JSON.parse(shown.output().stdout) as Record<string, unknown>).status, 'draft');
  const dag = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'dialogix', '--output', 'json'], dag.io), 0, dag.output().stderr);
  assert.match(dag.output().stdout, new RegExp(taskId));

  // Replay idêntico em JSON: mesmo plano e vínculo, sem novo arquivo nem evento.
  const replay = await plan(['--output', 'json'], 'dialogix', 'firmvs', requestId);
  assert.equal(replay.code, 0, replay.run.output().stderr);
  const replayParsed = JSON.parse(replay.run.output().stdout) as Record<string, unknown>;
  assert.equal(replayParsed.plan_created, false);
  assert.equal(replayParsed.plan_replayed, true);
  assert.equal(replayParsed.task_id, taskId);
  assert.equal((replayParsed.plan as Record<string, unknown>).task_id, taskId);
  assert.equal((replayParsed.plan as Record<string, unknown>).status, 'draft');
  assert.deepEqual(await readdir(plansDirectory), planNames);
  assert.deepEqual(await readdir(linksDirectory), linkNames);
  const ledgerAfterReplay = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfterReplay.split('"event_type":"task.plan.created"').length - 1, 1);
  assert.equal(ledgerAfterReplay.split('contextbridge.work_request.plan_created').length - 1, 1);

  // Opções divergentes no replay falham fechadas sem duplicar plano nem vínculo.
  const divergent = await plan([], 'dialogix', 'firmvs', requestId,
    ['--risk', 'L3', '--accept', 'Critério SENTINELA-WR66', '--accept', 'Segundo critério', '--constraint', 'Sem dispatch', '--max-cost', '12.5', '--currency', 'BRL', '--timeout', '600']);
  assert.equal(divergent.code, 1);
  assert.equal(divergent.run.output().stdout, '');
  assert.match(divergent.run.output().stderr, /divergente/);
  assert.deepEqual(await readdir(plansDirectory), planNames);
  assert.deepEqual(await readdir(linksDirectory), linkNames);

  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0, verify.output().stderr);
  assert.match(verify.output().stdout, /Integridade OK:/);

  // Vínculo adulterado fecha o replay antes de qualquer escrita nova.
  const storedLink = JSON.parse(await readFile(linkPath, 'utf8')) as Record<string, unknown>;
  await writeFile(linkPath, JSON.stringify({ ...storedLink, task_id: 'task_99999999-9999-4999-8999-999999999999' }) + '\n');
  const tampered = await plan([], 'dialogix', 'firmvs', requestId);
  assert.equal(tampered.code, 1);
  assert.equal(tampered.run.output().stdout, '');
  assert.match(tampered.run.output().stderr, /vínculo de plano de work request do Context Bridge inválido/);
  assert.deepEqual(await readdir(plansDirectory), planNames);
});

test('Context Bridge request-comment appends producer comments only with the exact comment grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requestsDirectory = join(stateDirectory, 'bridge-work-requests');
  const reviewsDirectory = join(stateDirectory, 'bridge-work-request-reviews');
  const commentsDirectory = join(stateDirectory, 'bridge-work-request-comments');
  const title = 'Revisar contrato SENTINELA-WR68';
  const commentText = 'Escopo confirmado SENTINELA-COMENTARIO-WR68';
  const comment = async (extra: string[] = [], producer = 'dialogix', consumer = 'firmvs', requestId = '0'.repeat(64), text = commentText) => {
    const run = capture(root, env);
    const args = ['bridge', 'request-comment', producer, '--workspace', consumer, '--request', requestId, '--comment', text, ...extra];
    return { run, code: await runCli(args, run.io) };
  };
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await comment();
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };
  const assertNoComments = async () => {
    await assert.rejects(stat(commentsDirectory), { code: 'ENOENT' });
  };

  // Grants de create/read/review/plan nunca autorizam comentar; revogado/invertido/fantasma negam sem escrita.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan' },
  ]);
  assertDenied(...((r) => [r.run, r.code] as const)(await comment()));
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment', status: 'revoked' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await comment()));
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.comment' }]);
  assertDenied(...((r) => [r.run, r.code] as const)(await comment()));
  const ghost = await comment([], 'dialogix', 'fantasma');
  assertDenied(ghost.run, ghost.code);
  await assertNoComments();

  // Abre um pedido pelo verbo existente (grant create) e captura seus bytes.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment' },
  ]);
  const opened = capture(root, env);
  assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', title, '--output', 'json'], opened.io), 0, opened.output().stderr);
  const openedRecord = JSON.parse(opened.output().stdout) as Record<string, unknown>;
  const requestId = String(openedRecord.request_id);
  const requestPath = join(requestsDirectory, requestId + '.json');
  const requestBytes = await readFile(requestPath, 'utf8');

  // Inválidos com o grant aprovado falham fechados antes de qualquer escrita.
  const missingRequest = capture(root, env);
  assert.equal(await runCli(['bridge', 'request-comment', 'dialogix', '--workspace', 'firmvs', '--comment', commentText], missingRequest.io), 1);
  assert.match(missingRequest.output().stderr, /Informe --request/);
  const missingComment = capture(root, env);
  assert.equal(await runCli(['bridge', 'request-comment', 'dialogix', '--workspace', 'firmvs', '--request', requestId], missingComment.io), 1);
  assert.match(missingComment.output().stderr, /Informe --comment/);
  const badRequest = await comment([], 'dialogix', 'firmvs', 'xyz');
  assert.equal(badRequest.code, 1);
  assert.equal(badRequest.run.output().stdout, '');
  assert.match(badRequest.run.output().stderr, /--request inválido/);
  for (const badText of ['', 'x'.repeat(501), 'com\nquebra SENTINELA-WR68', ' com borda']) {
    const bad = await comment([], 'dialogix', 'firmvs', requestId, badText);
    assert.equal(bad.code, 1);
    // The empty string is already refused by the option parser; the rest by the validator.
    assert.match(bad.run.output().stderr, /Comentário do work request inválido|--comment precisa de um valor/);
  }
  const badOutput = await comment(['--output', 'yaml'], 'dialogix', 'firmvs', requestId);
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request-comment aceita somente --output json/);
  const unknownOption = await comment(['--title', 'x'], 'dialogix', 'firmvs', requestId);
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request-comment aceita somente/);
  const repeatedComment = await comment(['--comment', 'outro'], 'dialogix', 'firmvs', requestId);
  assert.equal(repeatedComment.code, 1);
  assert.match(repeatedComment.run.output().stderr, /só pode ser informada uma vez/);
  await assertNoComments();

  // Pedido desconhecido (hex válido) falha fechado sem criar registro de comentário.
  const unknown = await comment([], 'dialogix', 'firmvs', 'f'.repeat(64));
  assert.equal(unknown.code, 1);
  assert.equal(unknown.run.output().stdout, '');
  assert.match(unknown.run.output().stderr, /não encontrado/);
  await assertNoComments();

  // Primeiro comentário em texto: registro privado encadeado, pedido byte-idêntico, um evento sem texto/título.
  const first = await comment([], 'dialogix', 'firmvs', requestId);
  assert.equal(first.code, 0, first.run.output().stderr);
  assert.equal(first.run.output().stderr, '');
  assert.match(first.run.output().stdout, /sequência 1/);
  assert.match(first.run.output().stdout, /estado do pedido e da decisão permanece inalterado/);
  const firstNames = await readdir(commentsDirectory);
  assert.equal(firstNames.length, 1);
  assert.match(firstNames[0]!, /^comment-[a-f0-9]{64}\.json$/);
  const firstPath = join(commentsDirectory, firstNames[0]!);
  assert.equal((await stat(firstPath)).mode & 0o777, 0o600);
  const firstRecord = JSON.parse(await readFile(firstPath, 'utf8')) as Record<string, unknown>;
  assert.equal(firstRecord.request_id, requestId);
  assert.equal(firstRecord.consumer_workspace_id, 'firmvs');
  assert.equal(firstRecord.producer_workspace_id, 'dialogix');
  assert.equal(firstRecord.sequence, 1);
  assert.equal(firstRecord.comment, commentText);
  assert.equal(firstRecord.request_fingerprint_sha256, openedRecord.fingerprint_sha256);
  assert.equal(firstRecord.dispatch_authorized, false);
  assert.equal(firstRecord.plan_created, false);
  assert.equal(await readFile(requestPath, 'utf8'), requestBytes);
  assert.deepEqual(await readdir(producerRoot), []);
  const ledgerAfterFirst = await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfterFirst.split('contextbridge.work_request.commented').length - 1, 1);
  assert.equal(ledgerAfterFirst.includes(commentText), false);
  assert.equal(ledgerAfterFirst.includes(title), false);

  // Repetir o mesmo texto é um NOVO comentário (sequência 2), nunca replay.
  const second = await comment(['--output', 'json'], 'dialogix', 'firmvs', requestId);
  assert.equal(second.code, 0, second.run.output().stderr);
  const secondParsed = JSON.parse(second.run.output().stdout) as Record<string, unknown>;
  assert.equal(secondParsed.comment_created, true);
  assert.equal(secondParsed.sequence, 2);
  assert.equal(secondParsed.request_id, requestId);
  assert.notEqual(secondParsed.comment_id, firstRecord.comment_id);
  assert.equal((await readdir(commentsDirectory)).length, 2);
  assert.equal((await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'))
    .split('contextbridge.work_request.commented').length - 1, 2);

  // Decisão do produtor não muda com comentários, e comentar após decidir também funciona.
  const decided = capture(root, env);
  assert.equal(await runCli(['bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', requestId, '--decision', 'accepted'], decided.io), 0, decided.output().stderr);
  const reviewPath = join(reviewsDirectory, requestId + '.json');
  const reviewBytes = await readFile(reviewPath, 'utf8');
  const third = await comment(['--output', 'json'], 'dialogix', 'firmvs', requestId, 'Após a decisão SENTINELA-WR68');
  assert.equal(third.code, 0, third.run.output().stderr);
  assert.equal((JSON.parse(third.run.output().stdout) as Record<string, unknown>).sequence, 3);
  assert.equal(await readFile(requestPath, 'utf8'), requestBytes);
  assert.equal(await readFile(reviewPath, 'utf8'), reviewBytes);
  assert.equal((await readdir(commentsDirectory)).length, 3);
  assert.equal((await readFile(join(stateDirectory, 'events', 'ledger.ndjson'), 'utf8'))
    .split('contextbridge.work_request.commented').length - 1, 3);

  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0, verify.output().stderr);
  assert.match(verify.output().stdout, /Integridade OK:/);

  // Registro de comentário adulterado fecha o próximo comentário antes de qualquer escrita nova.
  const storedFirst = JSON.parse(await readFile(firstPath, 'utf8')) as Record<string, unknown>;
  await writeFile(firstPath, JSON.stringify({ ...storedFirst, comment: 'Texto adulterado WR68' }) + '\n');
  const tampered = await comment([], 'dialogix', 'firmvs', requestId, 'Não deve persistir');
  assert.equal(tampered.code, 1);
  assert.equal(tampered.run.output().stdout, '');
  assert.match(tampered.run.output().stderr, /comentário de work request do Context Bridge inválido/);
  assert.equal((await readdir(commentsDirectory)).length, 3);
});

test('Context Bridge request-comments lists the exact-pair comments read-only only with the exact comment-read grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requestsDirectory = join(stateDirectory, 'bridge-work-requests');
  const commentsDirectory = join(stateDirectory, 'bridge-work-request-comments');
  const ledgerPath = join(stateDirectory, 'events', 'ledger.ndjson');
  const title = 'Revisar contrato SENTINELA-WR69';
  const otherTitle = 'Segundo pedido SENTINELA-WR69-B';
  const readComments = async (args: string[]) => {
    const run = capture(root, env);
    return { run, code: await runCli(args, run.io) };
  };
  const listArgs = (requestId: string, extra: string[] = [], producer = 'dialogix', consumer = 'firmvs') =>
    ['bridge', 'request-comments', producer, '--workspace', consumer, '--request', requestId, ...extra];
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await readComments(listArgs('0'.repeat(64)));
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };

  // Grants de create/read/review/plan/comment nunca autorizam ler comentários; revogado/invertido/fantasma negam.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment' },
  ]);
  const othersDenied = await readComments(listArgs('0'.repeat(64)));
  assertDenied(othersDenied.run, othersDenied.code);
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment.read', status: 'revoked' }]);
  const revoked = await readComments(listArgs('0'.repeat(64)));
  assertDenied(revoked.run, revoked.code);
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.comment.read' }]);
  const inverted = await readComments(listArgs('0'.repeat(64)));
  assertDenied(inverted.run, inverted.code);
  const ghost = await readComments(listArgs('0'.repeat(64), [], 'dialogix', 'fantasma'));
  assertDenied(ghost.run, ghost.code);

  // Abre dois pedidos e comenta neles pelos verbos existentes (grants create/comment).
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment.read' },
  ]);
  const openRequest = async (text: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', text, '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  const opened = await openRequest(title);
  const requestId = String(opened.request_id);
  const requestPath = join(requestsDirectory, requestId + '.json');
  const otherOpened = await openRequest(otherTitle);
  const otherRequestId = String(otherOpened.request_id);
  const addComment = async (target: string, text: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request-comment', 'dialogix', '--workspace', 'firmvs', '--request', target, '--comment', text, '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  await addComment(requestId, 'Primeiro comentário SENTINELA-WR69');
  await addComment(requestId, 'Segundo comentário SENTINELA-WR69');
  await addComment(otherRequestId, 'Comentário do outro pedido SENTINELA-WR69');

  // Inválidos com o grant aprovado falham fechados sem saída.
  const missingRequest = await readComments(['bridge', 'request-comments', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(missingRequest.code, 1);
  assert.match(missingRequest.run.output().stderr, /Informe --request/);
  const missingWorkspace = await readComments(['bridge', 'request-comments', 'dialogix', '--request', requestId]);
  assert.equal(missingWorkspace.code, 1);
  assert.match(missingWorkspace.run.output().stderr, /Informe --workspace/);
  const badRequest = await readComments(listArgs('xyz'));
  assert.equal(badRequest.code, 1);
  assert.equal(badRequest.run.output().stdout, '');
  assert.match(badRequest.run.output().stderr, /--request inválido para bridge request-comments/);
  const badOutput = await readComments(listArgs(requestId, ['--output', 'yaml']));
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request-comments aceita somente --output json/);
  const unknownOption = await readComments(listArgs(requestId, ['--comment', 'x']));
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request-comments aceita somente/);
  const repeatedRequest = await readComments(listArgs(requestId, ['--request', requestId]));
  assert.equal(repeatedRequest.code, 1);
  assert.match(repeatedRequest.run.output().stderr, /só pode ser informada uma vez/);
  // Pedido desconhecido (hex válido) falha fechado sem saída.
  const unknown = await readComments(listArgs('f'.repeat(64)));
  assert.equal(unknown.code, 1);
  assert.equal(unknown.run.output().stdout, '');
  assert.match(unknown.run.output().stderr, /não encontrado/);

  // Leitura em texto: somente a cadeia do pedido do par exato, em sequência.
  const snapshot = async () => ({
    ledger: await readFile(ledgerPath, 'utf8'),
    request: await readFile(requestPath, 'utf8'),
    policy: await readFile(join(stateDirectory, 'bridge-access.yaml'), 'utf8'),
    commentNames: (await readdir(commentsDirectory)).sort(),
  });
  const beforeText = await snapshot();
  const listed = await readComments(listArgs(requestId));
  assert.equal(listed.code, 0, listed.run.output().stderr);
  assert.equal(listed.run.output().stdout.includes('pedido ' + requestId), true);
  assert.match(listed.run.output().stdout, /2 comentário\(s\)/);
  assert.match(listed.run.output().stdout, /1\. Primeiro comentário SENTINELA-WR69/);
  assert.match(listed.run.output().stdout, /2\. Segundo comentário SENTINELA-WR69/);
  assert.equal(listed.run.output().stdout.includes('Comentário do outro pedido'), false);
  assert.deepEqual(await snapshot(), beforeText);
  assert.deepEqual(await readdir(producerRoot), []);

  // Leitura em JSON: contagem e registros completos, pedido do outro par invisível.
  const beforeJson = await snapshot();
  const json = await readComments(listArgs(requestId, ['--output', 'json']));
  assert.equal(json.code, 0, json.run.output().stderr);
  const parsed = JSON.parse(json.run.output().stdout) as Record<string, unknown>;
  assert.equal(parsed.consumer_workspace_id, 'firmvs');
  assert.equal(parsed.producer_workspace_id, 'dialogix');
  assert.equal(parsed.request_id, requestId);
  assert.equal(parsed.comment_count, 2);
  const comments = parsed.comments as Array<Record<string, unknown>>;
  assert.deepEqual(comments.map((record) => record.sequence), [1, 2]);
  assert.deepEqual(comments.map((record) => record.comment), ['Primeiro comentário SENTINELA-WR69', 'Segundo comentário SENTINELA-WR69']);
  assert.equal(comments.every((record) => record.request_id === requestId), true);
  assert.deepEqual(await snapshot(), beforeJson);

  // Pedido existente sem comentários relata zero com exit 0 e não escreve nada.
  const bareOpened = await openRequest('Pedido sem comentários SENTINELA-WR69');
  const bareRequestId = String(bareOpened.request_id);
  const beforeBare = await snapshot();
  const bare = await readComments(listArgs(bareRequestId, ['--output', 'json']));
  assert.equal(bare.code, 0, bare.run.output().stderr);
  const bareParsed = JSON.parse(bare.run.output().stdout) as Record<string, unknown>;
  assert.equal(bareParsed.request_id, bareRequestId);
  assert.equal(bareParsed.comment_count, 0);
  assert.deepEqual(bareParsed.comments, []);
  const afterBare = await snapshot();
  assert.equal(afterBare.ledger, beforeBare.ledger);
  assert.equal(afterBare.policy, beforeBare.policy);
  assert.deepEqual(afterBare.commentNames, beforeBare.commentNames);

  // Registro de comentário adulterado (de outro pedido) fecha a leitura antes de qualquer saída.
  const otherNames = (await readdir(commentsDirectory)).sort();
  let tampered = false;
  for (const name of otherNames) {
    const path = join(commentsDirectory, name);
    const record = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    if (record.request_id === otherRequestId) {
      await writeFile(path, JSON.stringify({ ...record, comment: 'Texto adulterado WR69' }) + '\n');
      tampered = true;
    }
  }
  assert.equal(tampered, true);
  const tamperedRun = await readComments(listArgs(requestId, ['--output', 'json']));
  assert.equal(tamperedRun.code, 1);
  assert.equal(tamperedRun.run.output().stdout, '');
  assert.match(tamperedRun.run.output().stderr, /comentário de work request do Context Bridge inválido/);
});

test('Context Bridge request-decision reads the exact-pair decision read-only only with the exact review-read grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requestsDirectory = join(stateDirectory, 'bridge-work-requests');
  const reviewsDirectory = join(stateDirectory, 'bridge-work-request-reviews');
  const ledgerPath = join(stateDirectory, 'events', 'ledger.ndjson');
  const title = 'Revisar contrato SENTINELA-WR70';
  const readDecision = async (args: string[]) => {
    const run = capture(root, env);
    return { run, code: await runCli(args, run.io) };
  };
  const listArgs = (requestId: string, extra: string[] = [], producer = 'dialogix', consumer = 'firmvs') =>
    ['bridge', 'request-decision', producer, '--workspace', consumer, '--request', requestId, ...extra];
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await readDecision(listArgs('0'.repeat(64)));
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };

  // Grants de create/read/review/plan/comment/comment.read nunca autorizam ler a decisão; revogado/invertido/fantasma negam.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment.read' },
  ]);
  const othersDenied = await readDecision(listArgs('0'.repeat(64)));
  assertDenied(othersDenied.run, othersDenied.code);
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review.read', status: 'revoked' }]);
  const revoked = await readDecision(listArgs('0'.repeat(64)));
  assertDenied(revoked.run, revoked.code);
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.review.read' }]);
  const inverted = await readDecision(listArgs('0'.repeat(64)));
  assertDenied(inverted.run, inverted.code);
  const ghost = await readDecision(listArgs('0'.repeat(64), [], 'dialogix', 'fantasma'));
  assertDenied(ghost.run, ghost.code);

  // Abre três pedidos e decide dois deles pelos verbos existentes (grants create/review/review.read).
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review.read' },
  ]);
  const openRequest = async (text: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', text, '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  const opened = await openRequest(title);
  const requestId = String(opened.request_id);
  const requestPath = join(requestsDirectory, requestId + '.json');
  const otherOpened = await openRequest('Segundo pedido SENTINELA-WR70');
  const otherRequestId = String(otherOpened.request_id);
  const decide = async (target: string, decision: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', target, '--decision', decision, '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  await decide(requestId, 'accepted');
  await decide(otherRequestId, 'rejected');

  // Inválidos com o grant aprovado falham fechados sem saída.
  const missingRequest = await readDecision(['bridge', 'request-decision', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(missingRequest.code, 1);
  assert.match(missingRequest.run.output().stderr, /Informe --request/);
  const missingWorkspace = await readDecision(['bridge', 'request-decision', 'dialogix', '--request', requestId]);
  assert.equal(missingWorkspace.code, 1);
  assert.match(missingWorkspace.run.output().stderr, /Informe --workspace/);
  const badRequest = await readDecision(listArgs('xyz'));
  assert.equal(badRequest.code, 1);
  assert.equal(badRequest.run.output().stdout, '');
  assert.match(badRequest.run.output().stderr, /--request inválido para bridge request-decision/);
  const badOutput = await readDecision(listArgs(requestId, ['--output', 'yaml']));
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request-decision aceita somente --output json/);
  const unknownOption = await readDecision(listArgs(requestId, ['--decision', 'accepted']));
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request-decision aceita somente/);
  const repeatedRequest = await readDecision(listArgs(requestId, ['--request', requestId]));
  assert.equal(repeatedRequest.code, 1);
  assert.match(repeatedRequest.run.output().stderr, /só pode ser informada uma vez/);
  // Pedido desconhecido (hex válido) falha fechado sem saída.
  const unknown = await readDecision(listArgs('f'.repeat(64)));
  assert.equal(unknown.code, 1);
  assert.equal(unknown.run.output().stdout, '');
  assert.match(unknown.run.output().stderr, /não encontrado/);

  // Leitura em texto da decisão aceita: somente o pedido informado, sem o título, sem escrever nada.
  const snapshot = async () => ({
    ledger: await readFile(ledgerPath, 'utf8'),
    request: await readFile(requestPath, 'utf8'),
    policy: await readFile(join(stateDirectory, 'bridge-access.yaml'), 'utf8'),
    reviewNames: (await readdir(reviewsDirectory)).sort(),
  });
  const beforeText = await snapshot();
  const listed = await readDecision(listArgs(requestId));
  assert.equal(listed.code, 0, listed.run.output().stderr);
  assert.match(listed.run.output().stdout, /consumer=firmvs producer=dialogix/);
  assert.equal(listed.run.output().stdout.includes('pedido ' + requestId), true);
  assert.match(listed.run.output().stdout, /decisão accepted/);
  assert.equal(listed.run.output().stdout.includes('SENTINELA-WR70'), false);
  assert.deepEqual(await snapshot(), beforeText);
  assert.deepEqual(await readdir(producerRoot), []);

  // Leitura em JSON: registro completo da decisão aceita.
  const beforeJson = await snapshot();
  const json = await readDecision(listArgs(requestId, ['--output', 'json']));
  assert.equal(json.code, 0, json.run.output().stderr);
  const parsed = JSON.parse(json.run.output().stdout) as Record<string, unknown>;
  assert.equal(parsed.consumer_workspace_id, 'firmvs');
  assert.equal(parsed.producer_workspace_id, 'dialogix');
  assert.equal(parsed.request_id, requestId);
  assert.equal(parsed.decision_count, 1);
  const decision = parsed.decision as Record<string, unknown>;
  assert.equal(decision.decision, 'accepted');
  assert.equal(decision.request_id, requestId);
  assert.equal(decision.consumer_workspace_id, 'firmvs');
  assert.equal(decision.producer_workspace_id, 'dialogix');
  assert.equal(decision.dispatch_authorized, false);
  assert.equal(decision.plan_created, false);
  assert.deepEqual(await snapshot(), beforeJson);

  // A decisão rejeitada do outro pedido também é legível.
  const rejectedJson = await readDecision(listArgs(otherRequestId, ['--output', 'json']));
  assert.equal(rejectedJson.code, 0, rejectedJson.run.output().stderr);
  const rejectedParsed = JSON.parse(rejectedJson.run.output().stdout) as Record<string, unknown>;
  assert.equal(rejectedParsed.decision_count, 1);
  assert.equal((rejectedParsed.decision as Record<string, unknown>).decision, 'rejected');

  // Pedido existente sem decisão relata ausência honesta com exit 0 e não escreve nada.
  const bareOpened = await openRequest('Pedido sem decisão SENTINELA-WR70');
  const bareRequestId = String(bareOpened.request_id);
  const beforeBare = await snapshot();
  const bare = await readDecision(listArgs(bareRequestId, ['--output', 'json']));
  assert.equal(bare.code, 0, bare.run.output().stderr);
  const bareParsed = JSON.parse(bare.run.output().stdout) as Record<string, unknown>;
  assert.equal(bareParsed.request_id, bareRequestId);
  assert.equal(bareParsed.decision_count, 0);
  assert.equal(bareParsed.decision, null);
  const bareText = await readDecision(listArgs(bareRequestId));
  assert.equal(bareText.code, 0, bareText.run.output().stderr);
  assert.match(bareText.run.output().stdout, /sem decisão registrada/);
  const afterBare = await snapshot();
  assert.equal(afterBare.ledger, beforeBare.ledger);
  assert.equal(afterBare.policy, beforeBare.policy);
  assert.deepEqual(afterBare.reviewNames, beforeBare.reviewNames);

  // Registro de decisão adulterado (do outro pedido) fecha a leitura antes de qualquer saída.
  const otherPath = join(reviewsDirectory, otherRequestId + '.json');
  const otherRecord = JSON.parse(await readFile(otherPath, 'utf8')) as Record<string, unknown>;
  await writeFile(otherPath, JSON.stringify({ ...otherRecord, decision: 'accepted' }) + '\n');
  const tamperedRun = await readDecision(listArgs(requestId, ['--output', 'json']));
  assert.equal(tamperedRun.code, 1);
  assert.equal(tamperedRun.run.output().stdout, '');
  assert.match(tamperedRun.run.output().stderr, /decisão de work request do Context Bridge inválido/);
});

test('Context Bridge request-plan-link reads the exact-pair plan link read-only only with the exact plan-read grant', async (t) => {
  const root = await setup(t);
  const producerRoot = join(root, 'dialogix');
  await mkdir(producerRoot);
  const workspaces = JSON.parse(registry) as { workspaces: Array<Record<string, unknown>> };
  workspaces.workspaces.push({
    ...workspaces.workspaces[0], id: 'dialogix', display_name: 'Dialogix', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({ version: 1, platform: 'gubern', ...workspaces }));
  const stateDirectory = join(root, '.gubern');
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };
  const requestsDirectory = join(stateDirectory, 'bridge-work-requests');
  const plansDirectory = join(stateDirectory, 'bridge-work-request-plans');
  const ledgerPath = join(stateDirectory, 'events', 'ledger.ndjson');
  const title = 'Revisar contrato SENTINELA-WR71';
  const readLink = async (args: string[]) => {
    const run = capture(root, env);
    return { run, code: await runCli(args, run.io) };
  };
  const listArgs = (requestId: string, extra: string[] = [], producer = 'dialogix', consumer = 'firmvs') =>
    ['bridge', 'request-plan-link', producer, '--workspace', consumer, '--request', requestId, ...extra];
  const assertDenied = (run: ReturnType<typeof capture>, code: number) => {
    assert.equal(code, 1);
    assert.match(run.output().stderr, /Acesso ao Context Bridge negado/);
    assert.equal(run.output().stdout, '');
  };

  // Projeto sem estado: nega sem criar .gubern.
  const empty = await readLink(listArgs('0'.repeat(64)));
  assertDenied(empty.run, empty.code);
  await assert.rejects(stat(stateDirectory), { code: 'ENOENT' });

  await mkdir(stateDirectory, { mode: 0o700 });
  const grantFile = async (grants: Array<{ consumer: string; producer: string; permission: string; status?: string }>) => {
    const lines = ['version: 1', 'grants:'];
    for (const grant of grants) {
      lines.push('  - consumer_workspace_id: ' + grant.consumer, '    producer_workspace_id: ' + grant.producer,
        '    permission: ' + grant.permission, '    status: ' + (grant.status ?? 'approved'));
    }
    await writeFile(join(stateDirectory, 'bridge-access.yaml'), lines.join('\n') + '\n', { mode: 0o600 });
  };

  // Grants de create/read/review/plan/comment/comment.read/review.read nunca autorizam ler o vínculo; revogado/invertido/fantasma negam.
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.comment.read' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review.read' },
  ]);
  const othersDenied = await readLink(listArgs('0'.repeat(64)));
  assertDenied(othersDenied.run, othersDenied.code);
  await grantFile([{ consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan.read', status: 'revoked' }]);
  const revoked = await readLink(listArgs('0'.repeat(64)));
  assertDenied(revoked.run, revoked.code);
  await grantFile([{ consumer: 'dialogix', producer: 'firmvs', permission: 'project.work_request.plan.read' }]);
  const inverted = await readLink(listArgs('0'.repeat(64)));
  assertDenied(inverted.run, inverted.code);
  const ghost = await readLink(listArgs('0'.repeat(64), [], 'dialogix', 'fantasma'));
  assertDenied(ghost.run, ghost.code);

  // Abre pedidos e decide/transforma dois deles pelos verbos existentes (grants create/review/plan/plan.read).
  await grantFile([
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.create' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.review' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan' },
    { consumer: 'firmvs', producer: 'dialogix', permission: 'project.work_request.plan.read' },
  ]);
  const openRequest = async (text: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request', 'dialogix', '--workspace', 'firmvs', '--title', text, '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  const opened = await openRequest(title);
  const requestId = String(opened.request_id);
  const requestPath = join(requestsDirectory, requestId + '.json');
  const otherOpened = await openRequest('Segundo pedido SENTINELA-WR71');
  const otherRequestId = String(otherOpened.request_id);
  const decide = async (target: string, decision: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request-review', 'dialogix', '--workspace', 'firmvs', '--request', target, '--decision', decision, '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  await decide(requestId, 'accepted');
  await decide(otherRequestId, 'rejected');
  const transform = async (target: string) => {
    const run = capture(root, env);
    assert.equal(await runCli(['bridge', 'request-plan', 'dialogix', '--workspace', 'firmvs', '--request', target,
      '--risk', 'L1', '--accept', 'Critério WR71', '--output', 'json'], run.io), 0, run.output().stderr);
    return JSON.parse(run.output().stdout) as Record<string, unknown>;
  };
  const transformed = await transform(requestId);
  const taskId = String(transformed.task_id);
  const linkPath = join(plansDirectory, requestId + '.json');

  // Inválidos com o grant aprovado falham fechados sem saída.
  const missingRequest = await readLink(['bridge', 'request-plan-link', 'dialogix', '--workspace', 'firmvs']);
  assert.equal(missingRequest.code, 1);
  assert.match(missingRequest.run.output().stderr, /Informe --request/);
  const missingWorkspace = await readLink(['bridge', 'request-plan-link', 'dialogix', '--request', requestId]);
  assert.equal(missingWorkspace.code, 1);
  assert.match(missingWorkspace.run.output().stderr, /Informe --workspace/);
  const badRequest = await readLink(listArgs('xyz'));
  assert.equal(badRequest.code, 1);
  assert.equal(badRequest.run.output().stdout, '');
  assert.match(badRequest.run.output().stderr, /--request inválido para bridge request-plan-link/);
  const badOutput = await readLink(listArgs(requestId, ['--output', 'yaml']));
  assert.equal(badOutput.code, 1);
  assert.match(badOutput.run.output().stderr, /bridge request-plan-link aceita somente --output json/);
  const unknownOption = await readLink(listArgs(requestId, ['--decision', 'accepted']));
  assert.equal(unknownOption.code, 1);
  assert.match(unknownOption.run.output().stderr, /bridge request-plan-link aceita somente/);
  const repeatedRequest = await readLink(listArgs(requestId, ['--request', requestId]));
  assert.equal(repeatedRequest.code, 1);
  assert.match(repeatedRequest.run.output().stderr, /só pode ser informada uma vez/);
  // Pedido desconhecido (hex válido) falha fechado sem saída.
  const unknown = await readLink(listArgs('f'.repeat(64)));
  assert.equal(unknown.code, 1);
  assert.equal(unknown.run.output().stdout, '');
  assert.match(unknown.run.output().stderr, /não encontrado/);

  // Leitura em texto do vínculo: somente o pedido informado, sem o título, sem escrever nada.
  const snapshot = async () => ({
    ledger: await readFile(ledgerPath, 'utf8'),
    request: await readFile(requestPath, 'utf8'),
    link: await readFile(linkPath, 'utf8'),
    policy: await readFile(join(stateDirectory, 'bridge-access.yaml'), 'utf8'),
    planNames: (await readdir(plansDirectory)).sort(),
  });
  const beforeText = await snapshot();
  const listed = await readLink(listArgs(requestId));
  assert.equal(listed.code, 0, listed.run.output().stderr);
  assert.match(listed.run.output().stdout, /consumer=firmvs producer=dialogix/);
  assert.equal(listed.run.output().stdout.includes('pedido ' + requestId), true);
  assert.equal(listed.run.output().stdout.includes('plano ' + taskId), true);
  assert.equal(listed.run.output().stdout.includes('SENTINELA-WR71'), false);
  assert.deepEqual(await snapshot(), beforeText);
  assert.deepEqual(await readdir(producerRoot), []);

  // Leitura em JSON: somente o registro do vínculo, nunca o envelope do plano.
  const beforeJson = await snapshot();
  const json = await readLink(listArgs(requestId, ['--output', 'json']));
  assert.equal(json.code, 0, json.run.output().stderr);
  assert.equal(json.run.output().stdout.includes('SENTINELA-WR71'), false);
  const parsed = JSON.parse(json.run.output().stdout) as Record<string, unknown>;
  assert.equal(parsed.consumer_workspace_id, 'firmvs');
  assert.equal(parsed.producer_workspace_id, 'dialogix');
  assert.equal(parsed.request_id, requestId);
  assert.equal(parsed.plan_link_count, 1);
  const planLink = parsed.plan_link as Record<string, unknown>;
  assert.equal(planLink.request_id, requestId);
  assert.equal(planLink.consumer_workspace_id, 'firmvs');
  assert.equal(planLink.producer_workspace_id, 'dialogix');
  assert.equal(planLink.task_id, taskId);
  assert.equal(planLink.status, 'draft_plan_created');
  assert.equal(planLink.dispatch_authorized, false);
  assert.equal('objective' in planLink, false);
  assert.deepEqual(await snapshot(), beforeJson);

  // Pedido rejeitado relata ausência honesta de vínculo com exit 0.
  const rejectedJson = await readLink(listArgs(otherRequestId, ['--output', 'json']));
  assert.equal(rejectedJson.code, 0, rejectedJson.run.output().stderr);
  const rejectedParsed = JSON.parse(rejectedJson.run.output().stdout) as Record<string, unknown>;
  assert.equal(rejectedParsed.plan_link_count, 0);
  assert.equal(rejectedParsed.plan_link, null);

  // Pedido aceito ainda não transformado também relata ausência honesta.
  const pendingOpened = await openRequest('Pedido aceito não transformado SENTINELA-WR71');
  const pendingRequestId = String(pendingOpened.request_id);
  await decide(pendingRequestId, 'accepted');
  const pendingJson = await readLink(listArgs(pendingRequestId, ['--output', 'json']));
  assert.equal(pendingJson.code, 0, pendingJson.run.output().stderr);
  const pendingParsed = JSON.parse(pendingJson.run.output().stdout) as Record<string, unknown>;
  assert.equal(pendingParsed.plan_link_count, 0);
  assert.equal(pendingParsed.plan_link, null);

  // Pedido existente sem decisão relata ausência honesta com exit 0 e não escreve nada.
  const bareOpened = await openRequest('Pedido sem decisão SENTINELA-WR71');
  const bareRequestId = String(bareOpened.request_id);
  const beforeBare = await snapshot();
  const bare = await readLink(listArgs(bareRequestId, ['--output', 'json']));
  assert.equal(bare.code, 0, bare.run.output().stderr);
  const bareParsed = JSON.parse(bare.run.output().stdout) as Record<string, unknown>;
  assert.equal(bareParsed.request_id, bareRequestId);
  assert.equal(bareParsed.plan_link_count, 0);
  assert.equal(bareParsed.plan_link, null);
  const bareText = await readLink(listArgs(bareRequestId));
  assert.equal(bareText.code, 0, bareText.run.output().stderr);
  assert.match(bareText.run.output().stdout, /sem vínculo de plano registrado/);
  const afterBare = await snapshot();
  assert.equal(afterBare.ledger, beforeBare.ledger);
  assert.equal(afterBare.policy, beforeBare.policy);
  assert.deepEqual(afterBare.planNames, beforeBare.planNames);

  // Registro de vínculo adulterado (de outro pedido transformado) fecha a leitura antes de qualquer saída.
  const fifthOpened = await openRequest('Quinto pedido SENTINELA-WR71');
  const fifthRequestId = String(fifthOpened.request_id);
  await decide(fifthRequestId, 'accepted');
  await transform(fifthRequestId);
  const fifthPath = join(plansDirectory, fifthRequestId + '.json');
  const fifthRecord = JSON.parse(await readFile(fifthPath, 'utf8')) as Record<string, unknown>;
  await writeFile(fifthPath, JSON.stringify({ ...fifthRecord, task_id: 'task_22222222-2222-4222-8222-222222222222' }) + '\n');
  const tamperedRun = await readLink(listArgs(requestId, ['--output', 'json']));
  assert.equal(tamperedRun.code, 1);
  assert.equal(tamperedRun.run.output().stdout, '');
  assert.match(tamperedRun.run.output().stderr, /vínculo de plano de work request do Context Bridge inválido/);
});

test('worktree create isolates a plan in its own branch and remove keeps the branch', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };

  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Implement an isolated test task', '--workspace', 'firmvs',
    '--risk', 'L1', '--accept', 'Worktree is isolated from main',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);

  const create = capture(root, env);
  assert.equal(await runCli(['worktree', 'create', taskId], create.io), 0, create.output().stderr);
  const branch = 'gubern/firmvs/' + taskId;
  assert.ok(create.output().stdout.includes(branch));
  const worktreePath = create.output().stdout.split('\n').find((line) => line.startsWith('Diretório isolado: '))?.slice('Diretório isolado: '.length);
  assert.ok(worktreePath);

  const sourceBranch = await execFileAsync('git', ['branch', '--show-current'], { cwd: workspaceRoot, encoding: 'utf8' });
  assert.equal(sourceBranch.stdout.trim(), 'main');
  const isolatedBranch = await execFileAsync('git', ['branch', '--show-current'], { cwd: worktreePath, encoding: 'utf8' });
  assert.equal(isolatedBranch.stdout.trim(), branch);

  const list = capture(root, env);
  assert.equal(await runCli(['worktree', 'list'], list.io), 0);
  assert.ok(list.output().stdout.includes(taskId));
  assert.ok(list.output().stdout.includes('present'));

  await writeFile(join(worktreePath, 'untracked.txt'), 'Do not silently delete this file.');
  const blockedRemove = capture(root, env);
  assert.equal(await runCli(['worktree', 'remove', taskId], blockedRemove.io), 1);
  assert.match(blockedRemove.output().stderr, /alterações ou arquivos não rastreados/);
  await assert.rejects(readFile(join(root, '.gubern', 'runner-locks', 'firmvs-' + taskId + '.lock')));
  assert.equal(await readFile(join(worktreePath, 'untracked.txt'), 'utf8'), 'Do not silently delete this file.');

  await rm(join(worktreePath, 'untracked.txt'));
  const runnerLocks = join(root, '.gubern', 'runner-locks');
  await mkdir(runnerLocks, { recursive: true, mode: 0o700 });
  await writeFile(join(runnerLocks, 'firmvs-' + taskId + '.lock'), '{"pid":1}', { mode: 0o600 });
  const lockedRemove = capture(root, env);
  assert.equal(await runCli(['worktree', 'remove', taskId], lockedRemove.io), 1);
  assert.match(lockedRemove.output().stderr, /execução runner ativa ou lock residual/);
  await rm(join(runnerLocks, 'firmvs-' + taskId + '.lock'));
  const remove = capture(root, env);
  assert.equal(await runCli(['worktree', 'remove', taskId], remove.io), 0, remove.output().stderr);
  await assert.rejects(readFile(join(worktreePath, 'README.md')));
  const branches = await execFileAsync('git', ['branch', '--list', branch], { cwd: workspaceRoot, encoding: 'utf8' });
  assert.ok(branches.stdout.includes(branch));

  const finalList = capture(root, env);
  assert.equal(await runCli(['worktree', 'list'], finalList.io), 0);
  assert.match(finalList.output().stdout, /Nenhum worktree gerenciado/);
  await assert.rejects(readFile(join(root, '.gubern', 'runner-locks', 'firmvs-' + taskId + '.lock')));
  const ledger = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /task.worktree.created/);
  assert.match(ledger, /task.worktree.removed/);
});

test('worktree list filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };

  // Estado vazio filtrado é somente leitura e não cria .gubern.
  const empty = capture(root, env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'firmvs'], empty.io), 0, empty.output().stderr);
  assert.equal(empty.output().stdout, 'Nenhum worktree gerenciado pelo GUBERN.\n');
  await assert.rejects(stat(join(root, '.gubern')));
  const emptyUnfiltered = capture(root, env);
  assert.equal(await runCli(['worktree', 'list'], emptyUnfiltered.io), 0, emptyUnfiltered.output().stderr);
  assert.equal(emptyUnfiltered.output().stdout, 'Nenhum worktree gerenciado pelo GUBERN.\n');
  await assert.rejects(stat(join(root, '.gubern')));

  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Filter worktree listing task', '--workspace', 'firmvs',
    '--risk', 'L1', '--accept', 'Worktree listing filters by workspace',
  ], plan.io), 0, plan.output().stderr);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const create = capture(root, env);
  assert.equal(await runCli(['worktree', 'create', taskId], create.io), 0, create.output().stderr);

  // Registra também dialogix (sem worktree) para o filtro sem casamento.
  const registryWithSecond = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithSecond);

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['worktree', 'list']);
  assert.ok(all.includes(taskId));
  assert.ok(all.includes('present'));
  const byWorkspace = await listOutput(['worktree', 'list', '--workspace', 'firmvs']);
  assert.ok(byWorkspace.includes(taskId));
  assert.ok(byWorkspace.includes('present'));
  assert.equal(await listOutput(['worktree', 'list', '--workspace', 'dialogix']), 'Nenhum worktree corresponde ao filtro.\n');

  // A filtragem não escreve estado nem ledger.
  const metadataBefore = await readFile(join(root, '.gubern', 'worktree-metadata', 'firmvs-' + taskId + '.json'), 'utf8');
  const ledgerBefore = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  await listOutput(['worktree', 'list', '--workspace', 'firmvs']);
  assert.equal(await readFile(join(root, '.gubern', 'worktree-metadata', 'firmvs-' + taskId + '.json'), 'utf8'), metadataBefore);
  assert.equal(await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8'), ledgerBefore);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para worktree list/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'mundo'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['worktree', 'list', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['worktree', 'list', '--risk', 'L1'], badOption.io), 1);
  assert.match(badOption.output().stderr, /worktree list aceita somente --config, --workspace e --output json/);
});

test('report inventories managed worktree changes with hashes without persisting source contents', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Report isolated changes', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Report paths and hashes only',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const created = capture(root, env);
  assert.equal(await runCli(['worktree', 'create', taskId], created.io), 0, created.output().stderr);
  const worktreePath = created.output().stdout.split('\n').find((line) => line.startsWith('Diretório isolado: '))?.slice('Diretório isolado: '.length);
  assert.ok(worktreePath);
  const source = 'private source payload must not be copied';
  await writeFile(join(worktreePath, 'README.md'), source);
  await writeFile(join(worktreePath, 'result.txt'), 'reportable artifact metadata');

  const reportRun = capture(root, env);
  assert.equal(await runCli(['report', taskId], reportRun.io), 0, reportRun.output().stderr);
  assert.match(reportRun.output().stdout, /Arquivos alterados: 2/);
  const reportId = reportRun.output().stdout.match(/Relatório criado: ([0-9a-f-]+)/)?.[1];
  assert.ok(reportId);
  const recordPath = join(root, '.gubern', 'reports', reportId + '.json');
  const raw = await readFile(recordPath, 'utf8');
  const record = JSON.parse(raw) as {
    files: Array<{path: string; kind: string; size_bytes: number; sha256: string | null}>;
  };
  assert.equal(raw.includes(source), false);
  assert.deepEqual(record.files.map((item) => item.path).sort(), ['README.md', 'result.txt']);
  const readme = record.files.find((item) => item.path === 'README.md');
  assert.equal(readme?.sha256, createHash('sha256').update(source).digest('hex'));
  assert.equal(readme?.size_bytes, Buffer.byteLength(source));
  assert.equal((await stat(recordPath)).mode & 0o777, 0o600);

  const show = capture(root, env);
  assert.equal(await runCli(['report', 'show', reportId], show.io), 0, show.output().stderr);
  assert.match(show.output().stdout, /"path": "result.txt"/);
  const ledger = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /task.report.created/);
  assert.equal(ledger.includes('result.txt'), false);
  assert.equal(ledger.includes(source), false);
  await assert.rejects(readFile(join(root, '.gubern', 'runner-locks', 'firmvs-' + taskId + '.lock')));
});

test('report show is read-only without creating state and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const reportId = '11111111-1111-4111-8111-111111111111';

  // Sem estado, `report show` não cria .gubern somente para mostrar um
  // relatório: relatório ausente falha fechado, sem artefato criado.
  const empty = capture(root);
  assert.equal(await runCli(['report', 'show', reportId], empty.io), 1);
  assert.match(empty.output().stderr, /Relatório não encontrado: 11111111-1111-4111-8111-111111111111/);
  assert.equal(empty.output().stdout, '');
  await assert.rejects(stat(join(root, '.gubern')));

  // ID inválido, opção estranha, opções repetidas e uso inválido falham
  // fechados antes de qualquer leitura, sem criar estado.
  for (const [args, pattern] of [
    [['report', 'show', 'not-a-report-id'], /Report ID inválido/],
    [['report', 'show', reportId, '--workspace', 'firmvs'], /report show aceita somente --config/],
    [['report', 'show', reportId, '--limit', '1'], /report show aceita somente --config/],
    [['report', 'show', reportId, '--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
    [['report'], /Uso inválido/],
    [['report', 'show', reportId, 'extra'], /Uso inválido/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli([...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente sem diretório de relatórios: falha fechado sem criá-lo.
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  const noReports = capture(root);
  assert.equal(await runCli(['report', 'show', reportId], noReports.io), 1);
  assert.match(noReports.output().stderr, /Relatório não encontrado/);
  await assert.rejects(stat(join(root, '.gubern', 'reports')));

  // Estado existente com relatório: exibe o JSON persistido sem escrever
  // artefato; relatório ausente no mesmo estado falha fechado.
  await mkdir(join(root, '.gubern', 'reports'), { recursive: true, mode: 0o700 });
  const record = {
    schema_version: 1,
    report_id: reportId,
    task_id: 'task_22222222-2222-4222-8222-222222222222',
    workspace_id: 'firmvs',
    branch: 'main',
    base_commit: 'a'.repeat(40),
    head_commit: 'b'.repeat(40),
    generated_at: '2026-12-15T00:00:00.000Z',
    changed_file_count: 0,
    total_bytes: 0,
    files: [],
  };
  const recordPath = join(root, '.gubern', 'reports', reportId + '.json');
  await writeFile(recordPath, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  const stateBefore = await readdir(join(root, '.gubern'));
  const shown = capture(root);
  assert.equal(await runCli(['report', 'show', reportId], shown.io), 0, shown.output().stderr);
  assert.deepEqual(JSON.parse(shown.output().stdout), record);
  const missing = capture(root);
  assert.equal(await runCli(['report', 'show', '33333333-3333-4333-8333-333333333333'], missing.io), 1);
  assert.match(missing.output().stderr, /Relatório não encontrado/);
  assert.equal(await readFile(recordPath, 'utf8'), JSON.stringify(record, null, 2) + '\n');
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
  assert.deepEqual(await readdir(join(root, '.gubern', 'reports')), [reportId + '.json']);
});

test('review show is read-only without creating state and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const reviewId = '61111111-1111-4111-8111-111111111111';

  // Sem estado, `review show` não cria .gubern somente para mostrar uma
  // revisão: revisão ausente falha fechado, sem artefato criado.
  const empty = capture(root);
  assert.equal(await runCli(['review', 'show', reviewId], empty.io), 1);
  assert.match(empty.output().stderr, /Revisão não encontrada: 61111111-1111-4111-8111-111111111111/);
  assert.equal(empty.output().stdout, '');
  await assert.rejects(stat(join(root, '.gubern')));

  // ID inválido, opção estranha, opções repetidas e uso inválido falham
  // fechados antes de qualquer leitura, sem criar estado.
  for (const [args, pattern] of [
    [['review', 'show', 'not-a-review-id'], /Review ID inválido/],
    [['review', 'show', reviewId, '--workspace', 'firmvs'], /review show aceita somente --config/],
    [['review', 'show', reviewId, '--limit', '1'], /review show aceita somente --config/],
    [['review', 'show', reviewId, '--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
    [['review'], /Uso inválido/],
    [['review', 'show', reviewId, 'extra'], /Uso inválido/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli([...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente sem diretório de revisões: falha fechado sem criá-lo.
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  const noReviews = capture(root);
  assert.equal(await runCli(['review', 'show', reviewId], noReviews.io), 1);
  assert.match(noReviews.output().stderr, /Revisão não encontrada/);
  await assert.rejects(stat(join(root, '.gubern', 'reviews')));

  // Estado existente com revisão: exibe o JSON persistido sem escrever
  // artefato; revisão ausente no mesmo estado falha fechado.
  await mkdir(join(root, '.gubern', 'reviews'), { recursive: true, mode: 0o700 });
  const record = {
    schema_version: 1, protocol: 'gubern.review.v1', review_id: reviewId,
    task_id: 'task_22222222-2222-4222-8222-222222222222', workspace_id: 'firmvs',
    report_id: '71111111-1111-4111-8111-111111111111', reviewer_id: 'reviewer', profile_id: 'worker',
    command_sha256: 'c'.repeat(64), status: 'completed', runner_status: 'completed',
    exit_code: 0, duration_ms: 1, started_at: '2026-12-15T00:00:00.000Z',
    finished_at: '2026-12-15T00:00:00.000Z', findings: [],
  };
  const recordPath = join(root, '.gubern', 'reviews', reviewId + '.json');
  await writeFile(recordPath, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  const stateBefore = await readdir(join(root, '.gubern'));
  const shown = capture(root);
  assert.equal(await runCli(['review', 'show', reviewId], shown.io), 0, shown.output().stderr);
  assert.deepEqual(JSON.parse(shown.output().stdout), record);
  const missing = capture(root);
  assert.equal(await runCli(['review', 'show', '63333333-3333-4333-8333-333333333333'], missing.io), 1);
  assert.match(missing.output().stderr, /Revisão não encontrada/);
  assert.equal(await readFile(recordPath, 'utf8'), JSON.stringify(record, null, 2) + '\n');
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
  assert.deepEqual(await readdir(join(root, '.gubern', 'reviews')), [reviewId + '.json']);
});

test('task show is read-only without creating state and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const taskId = 'task_11111111-1111-4111-8111-111111111111';

  // Sem estado, `task show` não cria .gubern somente para mostrar uma tarefa:
  // plano ausente falha fechado com a mensagem já limpa, sem artefato criado.
  const empty = capture(root, env);
  assert.equal(await runCli(['task', 'show', taskId], empty.io), 1);
  assert.match(empty.output().stderr, /Plano não encontrado: task_11111111-1111-4111-8111-111111111111/);
  assert.equal(empty.output().stdout, '');
  await assert.rejects(stat(join(root, '.gubern')));

  // ID inválido, opção estranha, opções repetidas e uso inválido falham
  // fechados antes de qualquer leitura, sem criar estado.
  for (const [args, pattern] of [
    [['task', 'show', 'not-a-task-id'], /Task ID inválido/],
    [['task', 'show', taskId, '--workspace', 'firmvs'], /task show aceita somente --config/],
    [['task', 'show', taskId, '--limit', '1'], /task show aceita somente --config/],
    [['task', 'show', taskId, '--status', 'draft'], /task show aceita somente --config/],
    [['task', 'show', taskId, '--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
    [['task', 'show'], /Uso inválido/],
    [['task', 'show', taskId, 'extra'], /Uso inválido/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente sem diretório de planos: falha fechado sem criá-lo.
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  const noPlans = capture(root, env);
  assert.equal(await runCli(['task', 'show', taskId], noPlans.io), 1);
  assert.match(noPlans.output().stderr, /Plano não encontrado/);
  await assert.rejects(stat(join(root, '.gubern', 'plans')));

  // Estado existente com plano persistido (criado pelo fluxo normal de plan):
  // exibe a projeção conhecida sem escrever artefato nem transicionar; plano
  // ausente no mesmo estado falha fechado com a mesma mensagem limpa.
  const create = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Show read-only task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Shown without writing',
  ], create.io), 0, create.output().stderr);
  const createdId = create.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(createdId);
  const persisted = JSON.parse(await readFile(join(root, '.gubern', 'plans', createdId + '.json'), 'utf8')) as Record<string, unknown>;
  const plansBefore = await readdir(join(root, '.gubern', 'plans'));
  const shown = capture(root, env);
  assert.equal(await runCli(['task', 'show', createdId], shown.io), 0, shown.output().stderr);
  assert.deepEqual(JSON.parse(shown.output().stdout), {
    task_id: createdId,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    created_at: persisted.created_at,
    updated_at: null,
    risk_level: 'L1',
    acceptance_count: 1,
  });
  const missing = capture(root, env);
  assert.equal(await runCli(['task', 'show', taskId], missing.io), 1);
  assert.match(missing.output().stderr, /Plano não encontrado/);
  assert.deepEqual(JSON.parse(await readFile(join(root, '.gubern', 'plans', createdId + '.json'), 'utf8')), persisted);
  assert.deepEqual(await readdir(join(root, '.gubern', 'plans')), plansBefore);
});

test('integration evaluate is read-only, blocks deterministically on impeding evidence, and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const taskId = 'task_11111111-1111-4111-8111-111111111111';
  const otherTaskId = 'task_22222222-2222-4222-8222-222222222222';
  const reportId = '51111111-1111-4111-8111-111111111111';
  const reviewId = '71111111-1111-4111-8111-111111111111';
  const sha = 'a'.repeat(64);

  // Sem estado, `integration evaluate` não cria .gubern: tarefa ausente
  // falha fechado, e ID/opções inválidos falham antes de qualquer leitura.
  const empty = capture(root, env);
  assert.equal(await runCli(['integration', 'evaluate', taskId], empty.io), 1);
  assert.match(empty.output().stderr, /Plano não encontrado: task_11111111-1111-4111-8111-111111111111/);
  assert.equal(empty.output().stdout, '');
  await assert.rejects(stat(join(root, '.gubern')));
  for (const [args, pattern] of [
    [['integration', 'evaluate', 'not-a-task-id'], /Task ID inválido/],
    [['integration', 'evaluate', taskId, '--workspace', 'firmvs'], /integration evaluate aceita somente/],
    [['integration', 'evaluate', taskId, '--output', 'yaml'], /--output aceita somente o valor json/],
    [['integration', 'evaluate', taskId, '--output', 'json', '--output', 'json'], /só pode ser informada uma vez/],
    [['integration'], /Uso inválido/],
    [['integration', 'evaluate'], /Uso inválido/],
    [['integration', 'evaluate', taskId, 'extra'], /Uso inválido/],
    [['integration', 'approve', taskId], /Uso inválido/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente com tarefa queued e evidência consistente persistida:
  // gates aprovados após o relatório e review completed sem findings.
  const state = join(root, '.gubern');
  const put = async (dir: string, name: string, value: unknown) => {
    await mkdir(join(state, dir), { recursive: true, mode: 0o700 });
    await writeFile(join(state, dir, name), JSON.stringify(value) + '\n', { mode: 0o600 });
  };
  const putPlan = async (id: string) => put('plans', id + '.json', {
    task_id: id, workspace_id: 'firmvs', objective: 'Evaluate integration evidence',
    status: 'queued', dependencies: [], context_refs: [], constraints: [],
    acceptance_criteria: ['deterministic verdict'], risk_level: 'L2',
    budget: { max_estimated_cost: 0, currency: 'USD', max_runtime_seconds: 60 },
    created_at: '2026-12-15T10:00:00.000Z',
  });
  await putPlan(taskId);
  await putPlan(otherTaskId);
  await put('reports', reportId + '.json', {
    schema_version: 1, report_id: reportId, task_id: taskId, workspace_id: 'firmvs',
    branch: 'feat/example', base_commit: 'b'.repeat(40), head_commit: 'c'.repeat(40),
    generated_at: '2026-12-15T10:30:00.000Z', changed_file_count: 0, total_bytes: 0, files: [],
  });
  await put('reviews', reviewId + '.json', {
    schema_version: 1, protocol: 'gubern.review.v1', review_id: reviewId, task_id: taskId,
    workspace_id: 'firmvs', report_id: reportId, reviewer_id: 'reviewer-1',
    profile_id: 'reviewer-profile', command_sha256: sha, status: 'completed',
    runner_status: 'completed', exit_code: 0, duration_ms: 1,
    started_at: '2026-12-15T11:00:00.000Z', finished_at: '2026-12-15T11:01:00.000Z', findings: [],
  });
  const passedCheckId = '61111111-1111-4111-8111-111111111111';
  await put('gate-checks', passedCheckId + '.json', {
    schema_version: 1, check_id: passedCheckId, task_id: taskId, workspace_id: 'firmvs',
    status: 'passed', started_at: '2026-12-15T12:00:00.000Z', finished_at: '2026-12-15T12:01:00.000Z',
    gates: [{
      gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
      command_sha256: sha, duration_ms: 1, exit_code: 0, signal: null, stdout_bytes: 0, stderr_bytes: 0,
    }],
  });
  const snapshot = async () => JSON.stringify({
    plan: await readFile(join(state, 'plans', taskId + '.json'), 'utf8'),
    checks: await readdir(join(state, 'gate-checks')),
    reviews: await readdir(join(state, 'reviews')),
    reports: await readdir(join(state, 'reports')),
  });
  const before = await snapshot();

  const passed = capture(root, env);
  assert.equal(await runCli(['integration', 'evaluate', taskId], passed.io), 0, passed.output().stderr);
  assert.match(passed.output().stdout, /Veredito: no_impeding_evidence/);
  assert.match(passed.output().stdout, /não autoriza integração/);
  assert.equal(await snapshot(), before);

  const passedJson = capture(root, env);
  assert.equal(await runCli(['integration', 'evaluate', taskId, '--output', 'json'], passedJson.io), 0, passedJson.output().stderr);
  const evaluation = JSON.parse(passedJson.output().stdout) as Record<string, unknown>;
  assert.equal(evaluation.verdict, 'no_impeding_evidence');
  assert.equal(evaluation.integration_authorized, false);
  assert.equal(evaluation.gate_snapshot_binding, 'unavailable');
  assert.equal(evaluation.report_id, reportId);
  assert.deepEqual(evaluation.reasons, []);

  // Tarefa queued sem nenhuma evidência: incompleta, exit não-zero, sem escrita.
  const incomplete = capture(root, env);
  assert.equal(await runCli(['integration', 'evaluate', otherTaskId], incomplete.io), 1);
  assert.match(incomplete.output().stdout, /Veredito: incomplete/);
  assert.match(incomplete.output().stdout, /missing_gate_check, missing_review/);
  assert.match(incomplete.output().stderr, /Avaliação de integração incomplete/);

  // Gate check mais novo com gate obrigatório falho: bloqueio determinístico,
  // também em JSON (stdout permanece parseável apesar do exit não-zero).
  const failedCheckId = '62222222-2222-4222-8222-222222222222';
  await put('gate-checks', failedCheckId + '.json', {
    schema_version: 1, check_id: failedCheckId, task_id: taskId, workspace_id: 'firmvs',
    status: 'failed', started_at: '2026-12-15T13:00:00.000Z', finished_at: '2026-12-15T13:01:00.000Z',
    gates: [{
      gate_id: 'tests', profile_id: 'tests', required: true, status: 'failed',
      command_sha256: sha, duration_ms: 1, exit_code: 1, signal: null, stdout_bytes: 0, stderr_bytes: 0,
    }],
  });
  const blocked = capture(root, env);
  assert.equal(await runCli(['integration', 'evaluate', taskId, '--output', 'json'], blocked.io), 1);
  const blockedEvaluation = JSON.parse(blocked.output().stdout) as Record<string, unknown>;
  assert.equal(blockedEvaluation.verdict, 'blocked');
  assert.deepEqual(blockedEvaluation.reasons, ['required_gate_failed']);
  assert.deepEqual(blockedEvaluation.failed_required_gate_ids, ['tests']);
  assert.match(blocked.output().stderr, /Avaliação de integração blocked: required_gate_failed/);
});

test('route resolve is read-only, resolves deterministically without dispatch or reservation, and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-complex]',
    '    require_independent_review: true',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-a, adapter-b]',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);

  // Sem --task e sem estado: resolve somente contra o catálogo local, sem
  // criar .gubern; refs de candidates aparecem somente no JSON.
  const resolvedText = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'routine-engineering'], resolvedText.io), 0, resolvedText.output().stderr);
  assert.match(resolvedText.output().stdout, /estado resolved_unverified/);
  assert.match(resolvedText.output().stdout, /selecionado: candidate #1/);
  assert.match(resolvedText.output().stdout, /unverified/);
  assert.match(resolvedText.output().stdout, /Orçamento: ausente/);
  assert.match(resolvedText.output().stdout, /reserva: none/);
  assert.doesNotMatch(resolvedText.output().stdout, /adapter-a/);
  await assert.rejects(stat(join(root, '.gubern')));

  const resolvedJson = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'routine-engineering', '--output', 'json'], resolvedJson.io), 0, resolvedJson.output().stderr);
  const resolution = JSON.parse(resolvedJson.output().stdout) as Record<string, unknown>;
  assert.equal(resolution.status, 'resolved_unverified');
  assert.equal(resolution.selected_candidate_ref, 'adapter-a');
  assert.deepEqual(resolution.fallback_candidate_refs, ['adapter-b']);
  assert.equal(resolution.capability_support, 'unverified');
  assert.equal(resolution.quota_state, 'unverified');
  assert.equal(resolution.dispatch_authorized, false);
  assert.equal(resolution.reservation_persisted, false);
  assert.deepEqual(resolution.budget, {
    source: 'absent', max_estimated_cost: null, currency: null,
    max_runtime_seconds: null, max_model_calls: null,
    cost_verification: 'unverified', reservation: 'none',
  });

  // Perfil sem candidates: unresolved honesto, JSON parseável com exit não-zero.
  const unresolved = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'tests-and-documentation', '--output', 'json'], unresolved.io), 1);
  const unresolvedResolution = JSON.parse(unresolved.output().stdout) as Record<string, unknown>;
  assert.equal(unresolvedResolution.status, 'unresolved');
  assert.deepEqual(unresolvedResolution.reasons, ['no_candidates']);
  assert.equal(unresolvedResolution.selected_candidate_ref, null);
  assert.match(unresolved.output().stderr, /Resolução de rota unresolved: no_candidates/);

  // Inválidos falham fechados antes de ler estado; nada é criado.
  const missingTaskId = 'task_11111111-1111-4111-8111-111111111111';
  for (const [args, pattern] of [
    [['route', 'resolve'], /Uso inválido/],
    [['route', 'resolve', 'routine-engineering', 'extra'], /Uso inválido/],
    [['route', 'resolve', 'Routine_Engineering'], /Perfil lógico inválido/],
    [['route', 'resolve', 'unknown-profile'], /Perfil lógico não catalogado: unknown-profile/],
    [['route', 'resolve', 'routine-engineering', '--workspace', 'firmvs'], /route resolve aceita somente/],
    [['route', 'resolve', 'routine-engineering', '--output', 'yaml'], /--output aceita somente o valor json/],
    [['route', 'resolve', 'routine-engineering', '--task', missingTaskId, '--task', missingTaskId], /só pode ser informada uma vez/],
    [['route', 'resolve', 'routine-engineering', '--task', 'not-a-task-id'], /Task ID inválido/],
    [['route', 'resolve', 'routine-engineering', '--task', missingTaskId], /Plano não encontrado: task_11111111-1111-4111-8111-111111111111/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Com --task L2: o teto declarado do envelope é ecoado, sem reserva; o
  // plano persistido permanece byte-idêntico. Com --task L4: bloqueado.
  const state = join(root, '.gubern');
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const putPlan = async (id: string, riskLevel: string) => {
    const content = JSON.stringify({
      task_id: id, workspace_id: 'firmvs', objective: 'Resolve a logical route locally',
      status: 'draft', dependencies: [], context_refs: [], constraints: [],
      acceptance_criteria: ['deterministic resolution'], risk_level: riskLevel,
      budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
      created_at: '2026-12-15T10:00:00.000Z',
    }) + '\n';
    await writeFile(join(state, 'plans', id + '.json'), content, { mode: 0o600 });
    return content;
  };
  const lowRiskId = missingTaskId;
  const highRiskId = 'task_22222222-2222-4222-8222-222222222222';
  const lowRiskBefore = await putPlan(lowRiskId, 'L2');
  const highRiskBefore = await putPlan(highRiskId, 'L4');

  const withTask = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'routine-engineering', '--task', lowRiskId], withTask.io), 0, withTask.output().stderr);
  assert.match(withTask.output().stdout, /Orçamento declarado: 10 USD \| tempo máx\. 600s \| chamadas máx\. 5/);
  assert.match(withTask.output().stdout, /risco L2/);

  const blocked = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'routine-engineering', '--task', highRiskId, '--output', 'json'], blocked.io), 1);
  const blockedResolution = JSON.parse(blocked.output().stdout) as Record<string, unknown>;
  assert.equal(blockedResolution.status, 'blocked');
  assert.deepEqual(blockedResolution.reasons, ['high_risk_unknown_provider_quota']);
  assert.equal((blockedResolution.budget as Record<string, unknown>).reservation, 'none');
  assert.match(blocked.output().stderr, /Resolução de rota blocked: high_risk_unknown_provider_quota/);
  assert.equal(await readFile(join(state, 'plans', lowRiskId + '.json'), 'utf8'), lowRiskBefore);
  assert.equal(await readFile(join(state, 'plans', highRiskId + '.json'), 'utf8'), highRiskBefore);

  // Catálogo inválido continua falhando fechado na carga, sem decisão.
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml.replace('  - validate_model_capabilities_at_dispatch\n', ''));
  const invalidCatalog = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'routine-engineering'], invalidCatalog.io), 1);
  assert.match(invalidCatalog.output().stderr, /routing_rules deve conter/);
  assert.equal(invalidCatalog.output().stdout, '');
});

test('route reserve persists one metadata-only declared-ceiling record, replays idempotently, and fails closed before writing', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-complex]',
    '    require_independent_review: true',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-a, adapter-b]',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const state = join(root, '.gubern');
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const putPlan = async (id: string, riskLevel: string, maxCost = 10) => {
    const content = JSON.stringify({
      task_id: id, workspace_id: 'firmvs', objective: 'Reserve a declared budget ceiling locally',
      status: 'draft', dependencies: [], context_refs: [], constraints: [],
      acceptance_criteria: ['metadata-only reservation'], risk_level: riskLevel,
      budget: { max_estimated_cost: maxCost, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
      created_at: '2026-12-15T10:00:00.000Z',
    }) + '\n';
    await writeFile(join(state, 'plans', id + '.json'), content, { mode: 0o600 });
    return content;
  };
  const taskId = 'task_11111111-1111-4111-8111-111111111111';
  const highRiskId = 'task_22222222-2222-4222-8222-222222222222';
  const missingTaskId = 'task_33333333-3333-4333-8333-333333333333';
  await putPlan(taskId, 'L2');
  await putPlan(highRiskId, 'L4');

  // Inválidos e bloqueados falham fechados antes de qualquer escrita: nenhum
  // diretório de reservas e nenhum evento novo.
  for (const [args, pattern] of [
    [['route', 'reserve', 'routine-engineering'], /exige --task/],
    [['route', 'reserve'], /Uso inválido/],
    [['route', 'reserve', 'routine-engineering', 'extra', '--task', taskId], /Uso inválido/],
    [['route', 'reserve', 'Routine_Engineering', '--task', taskId], /Perfil lógico inválido/],
    [['route', 'reserve', 'unknown-profile', '--task', taskId], /Perfil lógico não catalogado: unknown-profile/],
    [['route', 'reserve', 'routine-engineering', '--task', 'not-a-task-id'], /Task ID inválido/],
    [['route', 'reserve', 'routine-engineering', '--task', missingTaskId], /Plano não encontrado: task_33333333-3333-4333-8333-333333333333/],
    [['route', 'reserve', 'routine-engineering', '--task', taskId, '--workspace', 'firmvs'], /route reserve aceita somente/],
    [['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'yaml'], /--output aceita somente o valor json/],
    [['route', 'reserve', 'routine-engineering', '--task', taskId, '--task', taskId], /só pode ser informada uma vez/],
    [['route', 'reserve', 'routine-engineering', '--task', highRiskId], /Reserva de orçamento recusada: resolução blocked: high_risk_unknown_provider_quota/],
    [['route', 'reserve', 'tests-and-documentation', '--task', taskId], /Reserva de orçamento recusada: resolução unresolved: no_candidates/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
    await assert.rejects(stat(join(state, 'route-reservations')));
  }

  // Reserva válida em texto: um único registro privado metadata-only, sem
  // candidate refs, mais o evento conferido no ledger.
  const createdText = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId], createdText.io), 0, createdText.output().stderr);
  assert.match(createdText.output().stdout, /estado reserved_unverified \| criada/);
  assert.match(createdText.output().stdout, /Teto declarado: 10 USD \| tempo máx\. 600s \| chamadas máx\. 5 \| custo: unverified \| quota: unverified/);
  assert.match(createdText.output().stdout, /não é quota oficial/);
  assert.doesNotMatch(createdText.output().stdout, /adapter-a|adapter-b/);
  const reservationDirectory = join(state, 'route-reservations');
  assert.equal((await stat(reservationDirectory)).mode & 0o077, 0);
  const names = await readdir(reservationDirectory);
  assert.equal(names.length, 1);
  assert.match(names[0]!, /^[a-f0-9]{64}\.json$/);
  const recordPath = join(reservationDirectory, names[0]!);
  assert.equal((await stat(recordPath)).mode & 0o077, 0);
  const record = JSON.parse(await readFile(recordPath, 'utf8')) as Record<string, unknown>;
  assert.equal(record.logical_profile, 'routine-engineering');
  assert.equal(record.capability, 'coding_and_tool_use');
  assert.equal(record.workspace_id, 'firmvs');
  assert.equal(record.task_id, taskId);
  assert.equal(record.risk_level, 'L2');
  assert.equal(record.cost_verification, 'unverified');
  assert.equal(record.quota_state, 'unverified');
  assert.equal(record.declared_ceiling_is_not_official_quota, true);
  assert.equal(record.status, 'reserved_unverified');
  assert.equal(record.candidate_count, 2);
  assert.equal(record.dispatch_authorized, false);
  assert.doesNotMatch(JSON.stringify(record), /adapter-a|adapter-b|selected_candidate|fallback/);
  const ledgerAfterCreate = await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8');
  const createEvents = ledgerAfterCreate.split('\n').filter((line) => line.includes('route.budget_reserved'));
  assert.equal(createEvents.length, 1);
  assert.match(createEvents[0]!, /route-reservation:/);
  assert.doesNotMatch(createEvents[0]!, /adapter-a|Reserve a declared/);

  // Repetição idêntica: devolve o mesmo registro, sem novo arquivo nem evento.
  const replay = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'json'], replay.io), 0, replay.output().stderr);
  const replayed = JSON.parse(replay.output().stdout) as Record<string, unknown>;
  assert.equal(replayed.reservation_id, record.reservation_id);
  assert.equal(replayed.fingerprint_sha256, record.fingerprint_sha256);
  assert.equal(replayed.created_at, record.created_at);
  assert.equal(replayed.reservation_created, false);
  assert.equal(replayed.reservation_replayed, true);
  assert.deepEqual(await readdir(reservationDirectory), names);
  const ledgerAfterReplay = await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerAfterReplay.split('\n').filter((line) => line.includes('route.budget_reserved')).length, 1);

  // Divergência (mesma tarefa/perfil, teto alterado): falha fechada sem
  // registro novo nem evento novo.
  await putPlan(taskId, 'L2', 99);
  const diverged = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId], diverged.io), 1);
  assert.match(diverged.output().stderr, /Reserva divergente/);
  assert.equal(diverged.output().stdout, '');
  assert.deepEqual(await readdir(reservationDirectory), names);
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_reserved')).length, 1);

  // route resolve continua somente leitura: não cria nem altera reservas.
  const resolved = capture(root, env);
  assert.equal(await runCli(['route', 'resolve', 'routine-engineering', '--task', taskId], resolved.io), 0, resolved.output().stderr);
  assert.deepEqual(await readdir(reservationDirectory), names);
});

test('route release persists one explicit auditable release, preserves the reservation, replays idempotently, and fails closed before writing', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-complex]',
    '    require_independent_review: true',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-a, adapter-b]',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const state = join(root, '.gubern');
  const taskId = 'task_11111111-1111-4111-8111-111111111111';
  const otherTaskId = 'task_22222222-2222-4222-8222-222222222222';

  // Inválidos e baixa sem reserva falham fechados em projeto vazio: nenhum
  // estado é criado e nenhum evento é registrado.
  for (const [args, pattern] of [
    [['route', 'release', 'routine-engineering'], /exige --task/],
    [['route', 'release'], /Uso inválido/],
    [['route', 'release', 'routine-engineering', 'extra', '--task', taskId], /Uso inválido/],
    [['route', 'release', 'Routine_Engineering', '--task', taskId], /Perfil lógico inválido/],
    [['route', 'release', 'routine-engineering', '--task', 'not-a-task-id'], /Task ID inválido/],
    [['route', 'release', 'routine-engineering', '--task', taskId, '--workspace', 'firmvs'], /route release aceita somente/],
    [['route', 'release', 'routine-engineering', '--task', taskId, '--output', 'yaml'], /--output aceita somente o valor json/],
    [['route', 'release', 'routine-engineering', '--task', taskId, '--task', taskId], /só pode ser informada uma vez/],
    [['route', 'release', 'routine-engineering', '--task', taskId], /Reserva de orçamento não encontrada para baixa/],
    [['route', 'release', 'unknown-profile', '--task', taskId], /Reserva de orçamento não encontrada para baixa/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
    await assert.rejects(stat(state));
  }

  // Reserva válida pela Frente 57 (fixture), com os bytes capturados.
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const putPlan = async (id: string) => {
    const content = JSON.stringify({
      task_id: id, workspace_id: 'firmvs', objective: 'Release a declared budget ceiling locally',
      status: 'draft', dependencies: [], context_refs: [], constraints: [],
      acceptance_criteria: ['metadata-only reservation'], risk_level: 'L2',
      budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
      created_at: '2026-12-15T10:00:00.000Z',
    }) + '\n';
    await writeFile(join(state, 'plans', id + '.json'), content, { mode: 0o600 });
    return content;
  };
  await putPlan(taskId);
  const reserved = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'json'], reserved.io), 0, reserved.output().stderr);
  const reservationRecord = JSON.parse(reserved.output().stdout) as Record<string, unknown>;
  const reservationDirectory = join(state, 'route-reservations');
  const reservationName = reservationRecord.reservation_id as string + '.json';
  const reservationPath = join(reservationDirectory, reservationName);
  const reservationBytesBefore = await readFile(reservationPath, 'utf8');
  assert.deepEqual(await readdir(reservationDirectory), [reservationName]);

  // Baixa válida em texto: um único registro de baixa privado no mesmo
  // diretório, reserva original byte-idêntica e o evento conferido.
  const releasedText = capture(root, env);
  assert.equal(await runCli(['route', 'release', 'routine-engineering', '--task', taskId], releasedText.io), 0, releasedText.output().stderr);
  assert.match(releasedText.output().stdout, /estado released_unverified \| criada/);
  assert.match(releasedText.output().stdout, /Reserva original preservada sem reescrita/);
  assert.match(releasedText.output().stdout, /custo: unverified \| quota: unverified/);
  assert.doesNotMatch(releasedText.output().stdout, /adapter-a|adapter-b/);
  const namesAfterRelease = (await readdir(reservationDirectory)).sort();
  assert.equal(namesAfterRelease.length, 2);
  const releaseName = namesAfterRelease.find((name) => name.startsWith('release-'))!;
  assert.match(releaseName, /^release-[a-f0-9]{64}\.json$/);
  assert.equal((await stat(join(reservationDirectory, releaseName))).mode & 0o077, 0);
  const releaseRecord = JSON.parse(await readFile(join(reservationDirectory, releaseName), 'utf8')) as Record<string, unknown>;
  assert.equal(releaseRecord.reservation_id, reservationRecord.reservation_id);
  assert.equal(releaseRecord.fingerprint_sha256, reservationRecord.fingerprint_sha256);
  assert.equal(releaseRecord.logical_profile, 'routine-engineering');
  assert.equal(releaseRecord.capability, 'coding_and_tool_use');
  assert.equal(releaseRecord.workspace_id, 'firmvs');
  assert.equal(releaseRecord.task_id, taskId);
  assert.equal(releaseRecord.risk_level, 'L2');
  assert.equal(releaseRecord.status, 'released_unverified');
  assert.equal(releaseRecord.cost_verification, 'unverified');
  assert.equal(releaseRecord.quota_state, 'unverified');
  assert.equal(releaseRecord.dispatch_authorized, false);
  assert.doesNotMatch(JSON.stringify(releaseRecord), /adapter-a|adapter-b|selected_candidate|fallback/);
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);
  const ledgerAfterRelease = await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8');
  const releaseEvents = ledgerAfterRelease.split('\n').filter((line) => line.includes('route.budget_released'));
  assert.equal(releaseEvents.length, 1);
  assert.match(releaseEvents[0]!, /route-release:/);
  assert.doesNotMatch(releaseEvents[0]!, /adapter-a|Release a declared/);

  // Repetição idêntica da baixa: mesmo registro, sem novo arquivo nem evento.
  const replay = capture(root, env);
  assert.equal(await runCli(['route', 'release', 'routine-engineering', '--task', taskId, '--output', 'json'], replay.io), 0, replay.output().stderr);
  const replayed = JSON.parse(replay.output().stdout) as Record<string, unknown>;
  assert.equal(replayed.release_id, releaseRecord.release_id);
  assert.equal(replayed.released_at, releaseRecord.released_at);
  assert.equal(replayed.release_created, false);
  assert.equal(replayed.release_replayed, true);
  assert.deepEqual((await readdir(reservationDirectory)).sort(), namesAfterRelease);
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_released')).length, 1);

  // Reserva antiga continua replaying idêntico depois da baixa: o replay do
  // reserve devolve o registro original sem novo arquivo/evento e não desfaz
  // a baixa persistida.
  const reserveReplay = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'json'], reserveReplay.io), 0, reserveReplay.output().stderr);
  const reserveReplayed = JSON.parse(reserveReplay.output().stdout) as Record<string, unknown>;
  assert.equal(reserveReplayed.reservation_id, reservationRecord.reservation_id);
  assert.equal(reserveReplayed.fingerprint_sha256, reservationRecord.fingerprint_sha256);
  assert.equal(reserveReplayed.created_at, reservationRecord.created_at);
  assert.equal(reserveReplayed.reservation_created, false);
  assert.equal(reserveReplayed.reservation_replayed, true);
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);
  assert.deepEqual((await readdir(reservationDirectory)).sort(), namesAfterRelease);
  const ledgerFinal = await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8');
  assert.equal(ledgerFinal.split('\n').filter((line) => line.includes('route.budget_reserved')).length, 1);
  assert.equal(ledgerFinal.split('\n').filter((line) => line.includes('route.budget_released')).length, 1);

  // Baixa de outra tarefa/perfil sem reserva: falha fechada sem escrita nem
  // evento novo.
  for (const args of [
    ['route', 'release', 'routine-engineering', '--task', otherTaskId],
    ['route', 'release', 'architecture-planning', '--task', taskId],
  ]) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, /Reserva de orçamento não encontrada para baixa/);
    assert.equal(rejected.output().stdout, '');
  }
  assert.deepEqual((await readdir(reservationDirectory)).sort(), namesAfterRelease);
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_released')).length, 1);

  // Reserva adulterada à mão: a baixa falha fechada sem evento novo.
  const tamperedReservation = { ...reservationRecord } as Record<string, unknown>;
  delete tamperedReservation.reservation_created;
  delete tamperedReservation.reservation_replayed;
  tamperedReservation.budget = { ...(reservationRecord.budget as Record<string, unknown>), max_estimated_cost: 999 };
  await writeFile(reservationPath, JSON.stringify(tamperedReservation, null, 2) + '\n', { mode: 0o600 });
  const tampered = capture(root, env);
  assert.equal(await runCli(['route', 'release', 'routine-engineering', '--task', taskId], tampered.io), 1);
  assert.match(tampered.output().stderr, /Registro de reserva de orçamento de rota inválido/);
  assert.equal(tampered.output().stdout, '');
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_released')).length, 1);
});

test('route consume persists chained partial consumptions, preserves reservation bytes, allows release after partials, and fails closed before writing', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-complex]',
    '    require_independent_review: true',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-a, adapter-b]',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const state = join(root, '.gubern');
  const taskId = 'task_11111111-1111-4111-8111-111111111111';

  // Inválidos e consumo sem reserva falham fechados em projeto vazio: nenhum
  // estado é criado e nenhum evento é registrado.
  for (const [args, pattern] of [
    [['route', 'consume', 'routine-engineering'], /exige --task/],
    [['route', 'consume'], /Uso inválido/],
    [['route', 'consume', 'routine-engineering', 'extra', '--task', taskId, '--amount', '1', '--currency', 'USD'], /Uso inválido/],
    [['route', 'consume', 'Routine_Engineering', '--task', taskId, '--amount', '1', '--currency', 'USD'], /Perfil lógico inválido/],
    [['route', 'consume', 'routine-engineering', '--task', 'not-a-task-id', '--amount', '1', '--currency', 'USD'], /Task ID inválido/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--currency', 'USD'], /exige --amount/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '0', '--currency', 'USD'], /número finito maior que zero/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '-1', '--currency', 'USD'], /número finito maior que zero/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', 'abc', '--currency', 'USD'], /número finito maior que zero/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1'], /exige --currency/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'US'], /três letras/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'USD', '--workspace', 'firmvs'], /route consume aceita somente/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'USD', '--output', 'yaml'], /--output aceita somente o valor json/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--amount', '1', '--currency', 'USD'], /só pode ser informada uma vez/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'USD'], /Reserva de orçamento não encontrada para consumo/],
    [['route', 'consume', 'unknown-profile', '--task', taskId, '--amount', '1', '--currency', 'USD'], /Reserva de orçamento não encontrada para consumo/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
    await assert.rejects(stat(state));
  }

  // Reserva válida pela Frente 57 (fixture), com os bytes capturados.
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const planContent = JSON.stringify({
    task_id: taskId, workspace_id: 'firmvs', objective: 'Consume a declared budget ceiling locally',
    status: 'draft', dependencies: [], context_refs: [], constraints: [],
    acceptance_criteria: ['metadata-only reservation'], risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  }) + '\n';
  await writeFile(join(state, 'plans', taskId + '.json'), planContent, { mode: 0o600 });
  const reserved = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'json'], reserved.io), 0, reserved.output().stderr);
  const reservationRecord = JSON.parse(reserved.output().stdout) as Record<string, unknown>;
  const reservationDirectory = join(state, 'route-reservations');
  const reservationPath = join(reservationDirectory, reservationRecord.reservation_id as string + '.json');
  const reservationBytesBefore = await readFile(reservationPath, 'utf8');
  assert.deepEqual(await readdir(reservationDirectory), [reservationRecord.reservation_id as string + '.json']);

  // Moeda divergente, excedente do teto e valor inválido falham fechados:
  // nenhum arquivo de consumo e nenhum evento novo.
  for (const [args, pattern] of [
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'BRL'], /Moeda divergente/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '11', '--currency', 'USD'], /excede o teto declarado/],
    [['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '0', '--currency', 'USD'], /número finito maior que zero/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
    assert.deepEqual(await readdir(reservationDirectory), [reservationRecord.reservation_id as string + '.json']);
  }
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_consumed')).length, 0);

  // Consumo válido em texto (moeda normalizada): um único registro privado
  // append-only, reserva byte-idêntica e o evento conferido.
  const consumedText = capture(root, env);
  assert.equal(await runCli(['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '2.5', '--currency', 'usd'], consumedText.io), 0, consumedText.output().stderr);
  assert.match(consumedText.output().stdout, /estado consumed_unverified \| criada/);
  assert.match(consumedText.output().stdout, /Valor: 2\.5 USD \| acumulado: 2\.5 USD \| restante do teto declarado: 7\.5 USD \| teto declarado: 10 USD \| custo: unverified \| quota: unverified/);
  assert.doesNotMatch(consumedText.output().stdout, /adapter-a|adapter-b/);
  const namesAfterFirst = (await readdir(reservationDirectory)).sort();
  assert.equal(namesAfterFirst.length, 2);
  const firstName = namesAfterFirst.find((name) => name.startsWith('consumption-'))!;
  assert.match(firstName, /^consumption-[a-f0-9]{64}\.json$/);
  assert.equal((await stat(join(reservationDirectory, firstName))).mode & 0o077, 0);
  const firstRecord = JSON.parse(await readFile(join(reservationDirectory, firstName), 'utf8')) as Record<string, unknown>;
  assert.equal(firstRecord.reservation_id, reservationRecord.reservation_id);
  assert.equal(firstRecord.fingerprint_sha256, reservationRecord.fingerprint_sha256);
  assert.equal(firstRecord.logical_profile, 'routine-engineering');
  assert.equal(firstRecord.capability, 'coding_and_tool_use');
  assert.equal(firstRecord.workspace_id, 'firmvs');
  assert.equal(firstRecord.task_id, taskId);
  assert.equal(firstRecord.risk_level, 'L2');
  assert.equal(firstRecord.sequence, 1);
  assert.equal(firstRecord.amount, 2.5);
  assert.equal(firstRecord.currency, 'USD');
  assert.equal(firstRecord.accumulated_before, 0);
  assert.equal(firstRecord.accumulated_after, 2.5);
  assert.equal(firstRecord.status, 'consumed_unverified');
  assert.equal(firstRecord.cost_verification, 'unverified');
  assert.equal(firstRecord.quota_state, 'unverified');
  assert.equal(firstRecord.dispatch_authorized, false);
  assert.doesNotMatch(JSON.stringify(firstRecord), /adapter-a|adapter-b|selected_candidate|fallback/);
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);
  const ledgerAfterFirst = await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8');
  const consumedEvents = ledgerAfterFirst.split('\n').filter((line) => line.includes('route.budget_consumed'));
  assert.equal(consumedEvents.length, 1);
  assert.match(consumedEvents[0]!, /route-consumption:/);
  assert.doesNotMatch(consumedEvents[0]!, /adapter-a|Consume a declared/);

  // Segundo consumo parcial do mesmo valor: consumo novo (sequência 2) que
  // soma sobre o acumulado persistido — nunca replay.
  const consumedJson = capture(root, env);
  assert.equal(await runCli(['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '2.5', '--currency', 'USD', '--output', 'json'], consumedJson.io), 0, consumedJson.output().stderr);
  const secondRecord = JSON.parse(consumedJson.output().stdout) as Record<string, unknown>;
  assert.equal(secondRecord.sequence, 2);
  assert.equal(secondRecord.accumulated_before, 2.5);
  assert.equal(secondRecord.accumulated_after, 5);
  assert.equal(secondRecord.accumulated_amount, 5);
  assert.equal(secondRecord.remaining_amount, 5);
  assert.equal(secondRecord.declared_ceiling, 10);
  assert.equal(secondRecord.consumption_created, true);
  assert.notEqual(secondRecord.consumption_id, firstRecord.consumption_id);
  assert.equal((await readdir(reservationDirectory)).sort().filter((name) => name.startsWith('consumption-')).length, 2);
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_consumed')).length, 2);

  // Excedente sobre o acumulado falha fechado sem arquivo nem evento novo.
  const exceeded = capture(root, env);
  assert.equal(await runCli(['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '5.01', '--currency', 'USD'], exceeded.io), 1);
  assert.match(exceeded.output().stderr, /excede o teto declarado/);
  assert.equal(exceeded.output().stdout, '');
  assert.equal((await readdir(reservationDirectory)).sort().filter((name) => name.startsWith('consumption-')).length, 2);
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_consumed')).length, 2);

  // A baixa continua permitida após consumos parciais; depois dela, consumo
  // é recusado sem escrita nem evento novo.
  const released = capture(root, env);
  assert.equal(await runCli(['route', 'release', 'routine-engineering', '--task', taskId], released.io), 0, released.output().stderr);
  assert.match(released.output().stdout, /estado released_unverified \| criada/);
  const namesAfterRelease = (await readdir(reservationDirectory)).sort();
  assert.equal(namesAfterRelease.length, 4);
  const refused = capture(root, env);
  assert.equal(await runCli(['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '1', '--currency', 'USD'], refused.io), 1);
  assert.match(refused.output().stderr, /já liberada não aceita consumo/);
  assert.equal(refused.output().stdout, '');
  assert.deepEqual((await readdir(reservationDirectory)).sort(), namesAfterRelease);
  assert.equal(await readFile(reservationPath, 'utf8'), reservationBytesBefore);
  assert.equal((await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8')).split('\n').filter((line) => line.includes('route.budget_consumed')).length, 2);
});

test('route budget projects reserved, partial, full and released ceilings read-only and fails closed before writing', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-complex]',
    '    require_independent_review: true',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-a, adapter-b]',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const state = join(root, '.gubern');
  const taskId = 'task_11111111-1111-4111-8111-111111111111';

  // Inválidos e projeção sem reserva falham fechados em projeto vazio:
  // nenhum estado é criado e nenhum evento é registrado.
  for (const [args, pattern] of [
    [['route', 'budget', 'routine-engineering'], /exige --task/],
    [['route', 'budget'], /Uso inválido/],
    [['route', 'budget', 'routine-engineering', 'extra', '--task', taskId], /Uso inválido/],
    [['route', 'budget', 'Routine_Engineering', '--task', taskId], /Perfil lógico inválido/],
    [['route', 'budget', 'routine-engineering', '--task', 'not-a-task-id'], /Task ID inválido/],
    [['route', 'budget', 'routine-engineering', '--task', taskId, '--workspace', 'firmvs'], /route budget aceita somente/],
    [['route', 'budget', 'routine-engineering', '--task', taskId, '--amount', '1'], /route budget aceita somente/],
    [['route', 'budget', 'routine-engineering', '--task', taskId, '--output', 'yaml'], /--output aceita somente o valor json/],
    [['route', 'budget', 'routine-engineering', '--task', taskId, '--task', taskId], /só pode ser informada uma vez/],
    [['route', 'budget', 'routine-engineering', '--task', taskId], /Reserva de orçamento não encontrada para projeção/],
    [['route', 'budget', 'unknown-profile', '--task', taskId], /Reserva de orçamento não encontrada para projeção/],
  ] as const) {
    const rejected = capture(root, env);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
    await assert.rejects(stat(state));
  }

  // Reserva válida pela Frente 57 (fixture): a projeção `reserved` não toca
  // arquivos nem o ledger.
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const planContent = JSON.stringify({
    task_id: taskId, workspace_id: 'firmvs', objective: 'Project a declared budget ceiling locally',
    status: 'draft', dependencies: [], context_refs: [], constraints: [],
    acceptance_criteria: ['metadata-only reservation'], risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T10:00:00.000Z',
  }) + '\n';
  await writeFile(join(state, 'plans', taskId + '.json'), planContent, { mode: 0o600 });
  const reserved = capture(root, env);
  assert.equal(await runCli(['route', 'reserve', 'routine-engineering', '--task', taskId, '--output', 'json'], reserved.io), 0, reserved.output().stderr);
  const reservationRecord = JSON.parse(reserved.output().stdout) as Record<string, unknown>;
  const reservationDirectory = join(state, 'route-reservations');
  const snapshot = async () => ({
    names: (await readdir(reservationDirectory)).sort(),
    ledger: await readFile(join(state, 'events', 'ledger.ndjson'), 'utf8'),
  });
  const afterReserve = await snapshot();

  const reservedBudget = capture(root, env);
  assert.equal(await runCli(['route', 'budget', 'routine-engineering', '--task', taskId, '--output', 'json'], reservedBudget.io), 0, reservedBudget.output().stderr);
  const reservedProjection = JSON.parse(reservedBudget.output().stdout) as Record<string, unknown>;
  assert.equal(reservedProjection.status, 'reserved');
  assert.equal(reservedProjection.declared_ceiling, 10);
  assert.equal(reservedProjection.accumulated_amount, 0);
  assert.equal(reservedProjection.remaining_amount, 10);
  assert.equal(reservedProjection.consumption_count, 0);
  assert.equal(reservedProjection.release_id, null);
  assert.equal(reservedProjection.cost_verification, 'unverified');
  assert.equal(reservedProjection.quota_state, 'unverified');
  assert.equal(reservedProjection.declared_ceiling_is_not_official_quota, true);
  assert.equal(reservedProjection.dispatch_authorized, false);
  assert.equal(reservedProjection.reservation_id, reservationRecord.reservation_id);
  assert.doesNotMatch(reservedBudget.output().stdout, /adapter-a|adapter-b/);
  assert.deepEqual(await snapshot(), afterReserve);

  // Consumo parcial, projeção parcial em texto, consumo até o teto e
  // projeção integral: cada leitura deixa diretório e ledger intactos.
  const firstConsume = capture(root, env);
  assert.equal(await runCli(['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '2.5', '--currency', 'USD'], firstConsume.io), 0, firstConsume.output().stderr);
  const afterFirstConsume = await snapshot();
  const partialBudget = capture(root, env);
  assert.equal(await runCli(['route', 'budget', 'routine-engineering', '--task', taskId], partialBudget.io), 0, partialBudget.output().stderr);
  assert.match(partialBudget.output().stdout, /estado partially_consumed/);
  assert.match(partialBudget.output().stdout, /Teto declarado: 10 USD \| acumulado local: 2\.5 USD \| restante do teto declarado: 7\.5 USD \| consumos locais: 1 \| custo: unverified \| quota: unverified/);
  assert.doesNotMatch(partialBudget.output().stdout, /adapter-a|adapter-b/);
  assert.deepEqual(await snapshot(), afterFirstConsume);

  const secondConsume = capture(root, env);
  assert.equal(await runCli(['route', 'consume', 'routine-engineering', '--task', taskId, '--amount', '7.5', '--currency', 'USD'], secondConsume.io), 0, secondConsume.output().stderr);
  const afterSecondConsume = await snapshot();
  const fullBudget = capture(root, env);
  assert.equal(await runCli(['route', 'budget', 'routine-engineering', '--task', taskId, '--output', 'json'], fullBudget.io), 0, fullBudget.output().stderr);
  const fullProjection = JSON.parse(fullBudget.output().stdout) as Record<string, unknown>;
  assert.equal(fullProjection.status, 'fully_consumed');
  assert.equal(fullProjection.accumulated_amount, 10);
  assert.equal(fullProjection.remaining_amount, 0);
  assert.equal(fullProjection.consumption_count, 2);
  assert.deepEqual(await snapshot(), afterSecondConsume);

  // Baixa explícita: a projeção vira `released` com o restante do momento.
  const released = capture(root, env);
  assert.equal(await runCli(['route', 'release', 'routine-engineering', '--task', taskId], released.io), 0, released.output().stderr);
  const afterRelease = await snapshot();
  const releasedBudget = capture(root, env);
  assert.equal(await runCli(['route', 'budget', 'routine-engineering', '--task', taskId], releasedBudget.io), 0, releasedBudget.output().stderr);
  assert.match(releasedBudget.output().stdout, /estado released/);
  assert.match(releasedBudget.output().stdout, /restante do teto declarado: 0 USD/);
  assert.match(releasedBudget.output().stdout, /Baixa local: [a-f0-9]{64} \| liberada em: /);
  assert.deepEqual(await snapshot(), afterRelease);

  // Consumo adulterado (quantia editada à mão) fecha a projeção antes da
  // saída; consumo com timestamp posterior à baixa também (edição simulada
  // do arquivo: o verbo consume recusa essa escrita pela CLI).
  const consumptionName = afterRelease.names.find((name) => name.startsWith('consumption-'))!;
  const consumptionPath = join(reservationDirectory, consumptionName);
  const consumptionBytes = await readFile(consumptionPath, 'utf8');
  const tamperedConsumption = JSON.parse(consumptionBytes) as Record<string, unknown>;
  tamperedConsumption.amount = 9;
  await writeFile(consumptionPath, JSON.stringify(tamperedConsumption, null, 2) + '\n', { mode: 0o600 });
  const tamperedBudget = capture(root, env);
  assert.equal(await runCli(['route', 'budget', 'routine-engineering', '--task', taskId], tamperedBudget.io), 1);
  assert.match(tamperedBudget.output().stderr, /Registro de consumo de orçamento de rota inválido/);
  assert.equal(tamperedBudget.output().stdout, '');
  await writeFile(consumptionPath, consumptionBytes, { mode: 0o600 });

  const restoredConsumption = JSON.parse(consumptionBytes) as Record<string, unknown>;
  restoredConsumption.consumed_at = '2999-01-01T00:00:00.000Z';
  await writeFile(consumptionPath, JSON.stringify(restoredConsumption, null, 2) + '\n', { mode: 0o600 });
  const postReleaseBudget = capture(root, env);
  assert.equal(await runCli(['route', 'budget', 'routine-engineering', '--task', taskId], postReleaseBudget.io), 1);
  assert.match(postReleaseBudget.output().stderr, /projeção do teto declarado/);
  assert.equal(postReleaseBudget.output().stdout, '');
  await writeFile(consumptionPath, consumptionBytes, { mode: 0o600 });
  assert.deepEqual(await snapshot(), afterRelease);
});

test('plan decompose is read-only, evaluates a structured proposal without persisting, and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: []',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: []',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  const proposal = {
    version: 1,
    objective: 'Entregar a fatia revisável',
    workspace_id: 'firmvs',
    steps: [
      {
        key: 'modelar', objective: 'Modelar o escopo', dependencies: [], risk_level: 'L1',
        acceptance_criteria: ['modelo revisado'],
        budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 1800 },
        logical_profile: 'architecture-planning',
      },
      {
        key: 'implementar', objective: 'Implementar sobre o modelo', dependencies: ['modelar'], risk_level: 'L2',
        acceptance_criteria: ['comportamento verificado'],
        budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600 },
        logical_profile: 'routine-engineering',
      },
    ],
  };
  const proposalPath = join(root, 'proposta.json');
  const proposalContent = JSON.stringify(proposal, null, 2) + '\n';
  await writeFile(proposalPath, proposalContent);

  const text = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json'], text.io), 0, text.output().stderr);
  assert.match(text.output().stdout, /Decomposição proposta \(somente leitura/);
  assert.match(text.output().stdout, /Risco geral: L2/);
  assert.match(text.output().stdout, /modelar \[L1\]/);
  assert.match(text.output().stdout, /capability: high_reasoning \(unverified\)/);
  assert.match(text.output().stdout, /nenhum Task ID cunhado/);
  await assert.rejects(stat(join(root, '.gubern')));
  assert.equal(await readFile(proposalPath, 'utf8'), proposalContent);

  const json = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json', '--output', 'json'], json.io), 0, json.output().stderr);
  const evaluated = JSON.parse(json.output().stdout) as Record<string, unknown>;
  assert.equal(evaluated.overall_risk_level, 'L2');
  assert.equal(evaluated.total_steps, 2);
  assert.deepEqual(evaluated.levels, [['modelar'], ['implementar']]);
  assert.equal(evaluated.dispatch_authorized, false);
  assert.equal(evaluated.envelope_persisted, false);
  assert.equal(evaluated.task_ids_minted, false);
  const steps = evaluated.steps as Record<string, unknown>[];
  assert.equal(steps[0]!.capability, 'high_reasoning');
  assert.equal(steps[0]!.capability_support, 'unverified');
  assert.equal(steps[0]!.require_independent_review, true);
  assert.equal((steps[0]!.budget as Record<string, unknown>).reservation, 'none');
  await assert.rejects(stat(join(root, '.gubern')));

  // Inválidos falham fechados sem criar estado nem tocar o arquivo.
  for (const [args, pattern] of [
    [['plan', 'decompose'], /Informe --file/],
    [['plan', 'decompose', '--file', 'proposta.json', '--file', 'proposta.json'], /só pode ser informada uma vez/],
    [['plan', 'decompose', '--file', 'proposta.json', '--workspace', 'firmvs'], /plan decompose aceita somente/],
    [['plan', 'decompose', '--file', 'proposta.json', '--output', 'yaml'], /plan decompose aceita somente --output json/],
    [['plan', 'decompose', '--file', '../fora.json'], /não encontrada/],
    [['plan', 'decompose', '--file', 'ausente.json'], /não encontrada/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
  }
  await assert.rejects(stat(join(root, '.gubern')));

  const cyclic = structuredClone(proposal);
  cyclic.steps[0]!.dependencies = ['implementar'];
  await writeFile(proposalPath, JSON.stringify(cyclic));
  const cyclicRun = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json'], cyclicRun.io), 1);
  assert.match(cyclicRun.output().stderr, /ciclo detectado/);
  assert.equal(cyclicRun.output().stdout, '');

  const unknownProfile = structuredClone(proposal);
  (unknownProfile.steps[0] as Record<string, unknown>).logical_profile = 'perfil-inexistente';
  await writeFile(proposalPath, JSON.stringify(unknownProfile));
  const unknownRun = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json'], unknownRun.io), 1);
  assert.match(unknownRun.output().stderr, /perfil lógico não catalogado/);

  const wrongWorkspace = structuredClone(proposal);
  wrongWorkspace.workspace_id = 'dialogix';
  await writeFile(proposalPath, JSON.stringify(wrongWorkspace));
  const workspaceRun = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json'], workspaceRun.io), 1);
  assert.match(workspaceRun.output().stderr, /não consta no registry/);
  await assert.rejects(stat(join(root, '.gubern')));
  assert.equal(await readFile(proposalPath, 'utf8'), JSON.stringify(wrongWorkspace));
});

test('plan decompose --apply materializes the evaluated proposal as validated draft plans and fails closed without partial writes on invalid input', async (t) => {
  const routingYaml = [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: []',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: []',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n');
  const proposal = {
    version: 1,
    objective: 'Entregar a fatia revisável',
    workspace_id: 'firmvs',
    steps: [
      {
        key: 'modelar', objective: 'Modelar o escopo', dependencies: [], risk_level: 'L1',
        acceptance_criteria: ['modelo revisado'],
        budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 1800 },
        logical_profile: 'architecture-planning',
      },
      {
        key: 'implementar', objective: 'Implementar sobre o modelo', dependencies: ['modelar'], risk_level: 'L2',
        acceptance_criteria: ['comportamento verificado'],
        budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600 },
        logical_profile: 'routine-engineering',
      },
    ],
  };

  // Forma texto: envelopes draft persistidos, dependências remapeadas, eventos
  // de criação conferidos e DAG enxergando o grafo; nada é despachado.
  const root = await setup(t);
  await writeFile(join(root, 'config', 'model-routing.yaml'), routingYaml);
  await writeFile(join(root, 'proposta.json'), JSON.stringify(proposal, null, 2) + '\n');

  const applied = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json', '--apply'], applied.io), 0, applied.output().stderr);
  assert.match(applied.output().stdout, /Materialização concluída/);
  assert.match(applied.output().stdout, /modelar -> task_/);
  assert.match(applied.output().stdout, /nenhum dispatch/);
  assert.match(applied.output().stdout, /não despacha nada/);
  const minted = [...applied.output().stdout.matchAll(/task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g)].map((match) => match[0]);
  assert.equal(new Set(minted).size, 2);
  const [modelarId, implementarId] = minted as [string, string];

  const modelar = JSON.parse(await readFile(join(root, '.gubern', 'plans', modelarId + '.json'), 'utf8')) as Record<string, any>;
  const implementar = JSON.parse(await readFile(join(root, '.gubern', 'plans', implementarId + '.json'), 'utf8')) as Record<string, any>;
  assert.equal(modelar.status, 'draft');
  assert.equal(modelar.workspace_id, 'firmvs');
  assert.deepEqual(modelar.dependencies, []);
  assert.equal(implementar.status, 'draft');
  assert.deepEqual(implementar.dependencies, [modelarId]);
  assert.equal('runtime_profile' in implementar, false);
  assert.deepEqual((await readdir(join(root, '.gubern', 'plans'))).filter((name) => name.endsWith('.json')).sort(), [modelarId + '.json', implementarId + '.json'].sort());

  const events = capture(root);
  assert.equal(await runCli(['ledger', 'list', '--event-type', 'task.plan.created', '--limit', '20'], events.io), 0, events.output().stderr);
  const ledger = JSON.parse(events.output().stdout) as Record<string, any>;
  assert.equal(ledger.filtered_events, 2);

  const dag = capture(root);
  assert.equal(await runCli(['plan', 'dag', '--output', 'json'], dag.io), 0, dag.output().stderr);
  const projection = JSON.parse(dag.output().stdout) as Record<string, any>;
  assert.deepEqual(projection.levels, [[modelarId], [implementarId]]);
  assert.deepEqual(projection.nodes.find((node: any) => node.task_id === implementarId).dependencies, [modelarId]);

  // Proposta inválida ou workspace fora do registry com --apply: falha fechado
  // sem envelope parcial conferível (nenhum arquivo novo em plans/).
  const cyclic = structuredClone(proposal);
  cyclic.steps[0]!.dependencies = ['implementar'];
  await writeFile(join(root, 'proposta.json'), JSON.stringify(cyclic));
  const cyclicRun = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json', '--apply'], cyclicRun.io), 1);
  assert.match(cyclicRun.output().stderr, /ciclo detectado/);
  assert.equal(cyclicRun.output().stdout, '');
  assert.deepEqual((await readdir(join(root, '.gubern', 'plans'))).filter((name) => name.endsWith('.json')).sort(), [modelarId + '.json', implementarId + '.json'].sort());

  const wrongWorkspace = structuredClone(proposal);
  wrongWorkspace.workspace_id = 'dialogix';
  await writeFile(join(root, 'proposta.json'), JSON.stringify(wrongWorkspace));
  const workspaceRun = capture(root);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json', '--apply'], workspaceRun.io), 1);
  assert.match(workspaceRun.output().stderr, /não consta no registry/);

  // Opções inválidas: repetida, valor estranho e opção desconhecida.
  await writeFile(join(root, 'proposta.json'), JSON.stringify(proposal));
  for (const [args, pattern] of [
    [['plan', 'decompose', '--file', 'proposta.json', '--apply', '--apply'], /só pode ser informada uma vez/],
    [['plan', 'decompose', '--file', 'proposta.json', '--apply=maybe'], /aceita --apply somente/],
    [['plan', 'decompose', '--file', 'proposta.json', '--apply', '--workspace', 'firmvs'], /plan decompose aceita somente/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli([...args], rejected.io), 1, JSON.stringify(args));
    assert.match(rejected.output().stderr, pattern, JSON.stringify(args));
    assert.equal(rejected.output().stdout, '');
  }
  assert.deepEqual((await readdir(join(root, '.gubern', 'plans'))).filter((name) => name.endsWith('.json')).sort(), [modelarId + '.json', implementarId + '.json'].sort());

  // Forma JSON em raiz limpa: mapa chave→task_id, flags honestas, sem dispatch.
  const jsonRoot = await setup(t);
  await writeFile(join(jsonRoot, 'config', 'model-routing.yaml'), routingYaml);
  await writeFile(join(jsonRoot, 'proposta.json'), JSON.stringify(proposal));
  const jsonApplied = capture(jsonRoot);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json', '--apply', '--output', 'json'], jsonApplied.io), 0, jsonApplied.output().stderr);
  const appliedJson = JSON.parse(jsonApplied.output().stdout) as Record<string, any>;
  assert.equal(appliedJson.materialized, true);
  assert.equal(appliedJson.envelope_persisted, true);
  assert.equal(appliedJson.task_ids_minted, true);
  assert.equal(appliedJson.dispatch_authorized, false);
  assert.equal(appliedJson.atomic, false);
  assert.deepEqual(Object.keys(appliedJson.task_ids_by_key), ['modelar', 'implementar']);
  assert.equal(appliedJson.steps[1].dependencies[0], appliedJson.task_ids_by_key.modelar);
  assert.equal(appliedJson.steps[1].status, 'draft');

  // Sem --apply na mesma raiz limpa antes de materializar: nada muda (coberto
  // pela suíte de leitura existente); inválido com --apply em raiz sem estado
  // não cria .gubern.
  const freshRoot = await setup(t);
  await writeFile(join(freshRoot, 'config', 'model-routing.yaml'), routingYaml);
  const freshProposal = structuredClone(proposal);
  freshProposal.workspace_id = 'dialogix';
  await writeFile(join(freshRoot, 'proposta.json'), JSON.stringify(freshProposal));
  const freshRun = capture(freshRoot);
  assert.equal(await runCli(['plan', 'decompose', '--file', 'proposta.json', '--apply'], freshRun.io), 1);
  await assert.rejects(stat(join(freshRoot, '.gubern')));
});

test('runtime status is read-only without creating state and fails closed on invalid input', async (t) => {
  const root = await setup(t);
  const sessionId = '31111111-1111-4111-8111-111111111111';

  // Sem estado, `runtime status` não cria .gubern somente para mostrar uma
  // sessão: sessão ausente falha fechado com a mensagem já limpa, sem
  // artefato criado.
  const empty = capture(root);
  assert.equal(await runCli(['runtime', 'status', sessionId], empty.io), 1);
  assert.match(empty.output().stderr, /Runtime Session não encontrada: 31111111-1111-4111-8111-111111111111/);
  assert.equal(empty.output().stdout, '');
  await assert.rejects(stat(join(root, '.gubern')));

  // ID inválido, opção estranha, opções repetidas e uso inválido falham
  // fechados antes de qualquer leitura, sem criar estado.
  for (const [args, pattern] of [
    [['runtime', 'status', 'not-a-session-id'], /Session ID inválido/],
    [['runtime', 'status', sessionId, '--workspace', 'firmvs'], /runtime status aceita somente --config/],
    [['runtime', 'status', sessionId, '--limit', '1'], /runtime status aceita somente --config/],
    [['runtime', 'status', sessionId, '--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
    [['runtime', 'status'], /Uso inválido/],
    [['runtime', 'status', sessionId, 'extra'], /Uso inválido/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli([...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente sem diretório de sessões: falha fechado sem criá-lo.
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  const noSessions = capture(root);
  assert.equal(await runCli(['runtime', 'status', sessionId], noSessions.io), 1);
  assert.match(noSessions.output().stderr, /Runtime Session não encontrada/);
  await assert.rejects(stat(join(root, '.gubern', 'runtime-sessions')));

  // Estado existente com sessão persistida: exibe o JSON sem escrever
  // artefato; sessão ausente no mesmo estado falha fechado com a mesma
  // mensagem limpa.
  await mkdir(join(root, '.gubern', 'runtime-sessions'), { recursive: true, mode: 0o700 });
  const record = {
    schema_version: 1, protocol: 'gubern.runtime.v1', session_id: sessionId,
    task_id: 'task_11111111-1111-4111-8111-111111111111', workspace_id: 'firmvs',
    profile_id: 'worker', command_sha256: 'a'.repeat(64), status: 'succeeded',
    started_at: '2026-12-12T12:00:00.000Z',
  };
  const recordPath = join(root, '.gubern', 'runtime-sessions', sessionId + '.json');
  await writeFile(recordPath, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  const stateBefore = await readdir(join(root, '.gubern'));
  const shown = capture(root);
  assert.equal(await runCli(['runtime', 'status', sessionId], shown.io), 0, shown.output().stderr);
  assert.deepEqual(JSON.parse(shown.output().stdout), record);
  const missing = capture(root);
  assert.equal(await runCli(['runtime', 'status', '33333333-3333-4333-8333-333333333333'], missing.io), 1);
  assert.match(missing.output().stderr, /Runtime Session não encontrada/);
  assert.equal(await readFile(recordPath, 'utf8'), JSON.stringify(record, null, 2) + '\n');
  assert.deepEqual(await readdir(join(root, '.gubern')), stateBefore);
  assert.deepEqual(await readdir(join(root, '.gubern', 'runtime-sessions')), [sessionId + '.json']);
});

test('report blocks worktrees containing sensitive files and releases its task lock', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Block sensitive report', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Secrets are never inventoried',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const created = capture(root, env);
  assert.equal(await runCli(['worktree', 'create', taskId], created.io), 0, created.output().stderr);
  const worktreePath = created.output().stdout.split('\n').find((line) => line.startsWith('Diretório isolado: '))?.slice('Diretório isolado: '.length);
  assert.ok(worktreePath);
  await writeFile(join(worktreePath, '.env'), 'API_TOKEN=do-not-read');

  const reportRun = capture(root, env);
  assert.equal(await runCli(['report', taskId], reportRun.io), 1);
  assert.match(reportRun.output().stderr, /potencialmente sensíveis/);
  assert.equal(reportRun.output().stdout.includes('API_TOKEN'), false);
  await assert.rejects(readFile(join(root, '.gubern', 'runner-locks', 'firmvs-' + taskId + '.lock')));
});

test('worktree creation rejects plans whose configured workspace is not a Git repository', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Plan for a non-git workspace', '--workspace', 'firmvs',
    '--risk', 'L1', '--accept', 'Worktree creation must fail safely',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);

  const create = capture(root, env);
  assert.equal(await runCli(['worktree', 'create', taskId], create.io), 1);
  assert.match(create.output().stderr, /Git não conseguiu identificar a raiz do repositório/);
});

const firmvsWorkspace = {
  id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
  default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
  authority_domain: 'product_workspace', enabled: true,
};
const mundodunasWorkspace = {
  id: 'mundodunas', display_name: 'Mundo das Dunas', kind: 'business_operations', root_path_env: 'GUBERN_WORKSPACE_MUNDODUNAS',
  default_branch: 'main', context_sources: [], policy: 'dunas-operations',
  authority_domain: 'product_workspace', enabled: true,
};
test('workspace validate reports software readiness without exposing paths or writing state', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const io = capture(root, env);
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], io.io), 0, io.output().stderr);
  const out = io.output().stdout;
  assert.match(out, /workspace: ok/);
  assert.match(out, /root: ok/);
  assert.match(out, /git repository: ok/);
  assert.match(out, /default branch: ok/);
  assert.match(out, /state ignore: not-required/);
  assert.equal(out.includes(workspaceRoot), false);
  assert.equal(io.output().stderr, '');
  assert.equal((await readdir(root)).includes('.gubern'), false);
  const status = await execFileAsync('git', ['status', '--porcelain'], { cwd: workspaceRoot, encoding: 'utf8' });
  assert.equal(status.stdout, '');
});
test('workspace validate fails for unknown, disabled workspaces and missing environment', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await mkdir(workspaceRoot, { recursive: true });
  const unknown = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'validate', 'dialogix'], unknown.io), 1);
  assert.match(unknown.output().stderr, /não encontrado ou desabilitado/);
  assert.equal(unknown.output().stdout, '');
  const missingEnv = capture(root, {});
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], missingEnv.io), 1);
  assert.match(missingEnv.output().stderr, /não configurado/);
  assert.equal(missingEnv.output().stdout, '');
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{ ...firmvsWorkspace, enabled: false }],
  }));
  const disabled = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], disabled.io), 1);
  assert.match(disabled.output().stderr, /não encontrado ou desabilitado/);
  assert.equal(disabled.output().stdout, '');
});
test('workspace validate rejects an escaping state symlink without writing', async (t) => {
  const root = await setup(t);
  const outside = await mkdtemp(join(tmpdir(), 'gubern-workspace-validate-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  await mkdir(join(outside, '.gubern'), { mode: 0o700 });
  await symlink(join(outside, '.gubern'), join(root, '.gubern'));
  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') });
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], io.io), 1);
  assert.match(io.output().stderr, /state_dir resolve para fora da raiz/);
  assert.equal(io.output().stdout, '');
  assert.equal(io.output().stderr.includes(root), false);
});

test('workspace validate fails for a software workspace that is not a Git repository', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const io = capture(root, env);
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], io.io), 1);
  assert.match(io.output().stderr, /não está em um repositório Git/);
  assert.equal(io.output().stdout, '');
  assert.equal(io.output().stderr.includes(join(root, 'firmvs')), false);
  assert.equal((await readdir(root)).includes('.gubern'), false);
});
test('workspace validate fails when the configured default branch does not exist locally', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{ ...firmvsWorkspace, default_branch: 'missing-branch' }],
  }));
  const io = capture(root, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], io.io), 1);
  assert.match(io.output().stderr, /branch base.*não existe localmente como commit/);
  assert.equal(io.output().stdout, '');
});
test('workspace validate reports business operations as not-required without Git', async (t) => {
  const root = await setup(t);
  const businessRoot = join(root, 'mundodunas');
  await mkdir(businessRoot, { recursive: true });
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [firmvsWorkspace, mundodunasWorkspace],
  }));
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_MUNDODUNAS: businessRoot };
  const io = capture(root, env);
  assert.equal(await runCli(['workspace', 'validate', 'mundodunas'], io.io), 0, io.output().stderr);
  const out = io.output().stdout;
  assert.match(out, /workspace: ok/);
  assert.match(out, /root: ok/);
  assert.match(out, /git repository: not-required/);
  assert.match(out, /default branch: not-required/);
  assert.match(out, /state ignore: not-required/);
  assert.equal(out.includes('git repository: ok'), false);
  assert.equal(out.includes(businessRoot), false);
  assert.equal(io.output().stderr, '');
});
test('workspace validate fails when the state directory sits inside the repository and Git does not ignore it', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  await writeFile(join(workspaceRoot, 'gubern.yaml'), rootConfig);
  await mkdir(join(workspaceRoot, 'config'), { recursive: true });
  await writeFile(join(workspaceRoot, 'config', 'workspaces.yaml'), registry);
  const io = capture(workspaceRoot, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], io.io), 1);
  assert.match(io.output().stderr, /o Git não o ignora/);
  assert.equal(io.output().stdout, '');
  assert.equal(io.output().stderr.includes(workspaceRoot), false);
  assert.equal((await readdir(workspaceRoot)).includes('.gubern'), false);
});
test('workspace validate passes when the state directory inside the repository is ignored by Git', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  await writeFile(join(workspaceRoot, '.gitignore'), '.gubern/\n');
  await execFileAsync('git', ['add', '.gitignore'], { cwd: workspaceRoot, encoding: 'utf8' });
  await execFileAsync('git', ['commit', '-m', 'ignore gubern state'], { cwd: workspaceRoot, encoding: 'utf8' });
  await writeFile(join(workspaceRoot, 'gubern.yaml'), rootConfig);
  await mkdir(join(workspaceRoot, 'config'), { recursive: true });
  await writeFile(join(workspaceRoot, 'config', 'workspaces.yaml'), registry);
  await mkdir(join(workspaceRoot, '.gubern'), { recursive: true });
  const stateBefore = await readdir(join(workspaceRoot, '.gubern'));
  const statusBefore = await execFileAsync('git', ['status', '--porcelain'], { cwd: workspaceRoot, encoding: 'utf8' });
  const io = capture(workspaceRoot, { GUBERN_WORKSPACE_FIRMVS: workspaceRoot });
  assert.equal(await runCli(['workspace', 'validate', 'firmvs'], io.io), 0, io.output().stderr);
  const out = io.output().stdout;
  assert.match(out, /git repository: ok/);
  assert.match(out, /default branch: ok/);
  assert.match(out, /state ignore: ok/);
  assert.equal(out.includes(workspaceRoot), false);
  assert.equal(io.output().stderr, '');
  assert.deepEqual(await readdir(join(workspaceRoot, '.gubern')), stateBefore);
  const statusAfter = await execFileAsync('git', ['status', '--porcelain'], { cwd: workspaceRoot, encoding: 'utf8' });
  assert.equal(statusAfter.stdout, statusBefore.stdout);
});


test('task dependencies must exist and stay inside the same workspace', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const missing = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Child task', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Child waits for parent', '--depends-on',
    'task_00000000-0000-4000-8000-000000000001',
  ], missing.io), 1);
  assert.match(missing.output().stderr, /Dependência não encontrada/);

  const parent = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Parent task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Parent can finish',
  ], parent.io), 0);
  const parentId = parent.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(parentId);

  const child = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Child task', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Child waits for parent', '--depends-on', parentId,
  ], child.io), 0, child.output().stderr);
  const childId = child.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(childId);
  const plan = JSON.parse(await readFile(join(root, '.gubern', 'plans', childId + '.json'), 'utf8')) as {
    dependencies: string[];
  };
  assert.deepEqual(plan.dependencies, [parentId]);
});

test('task lifecycle persists reviewed and queued states and scheduler reports dependency blocks', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const parent = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Private parent objective', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Parent accepted',
  ], parent.io), 0);
  const parentId = parent.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(parentId);

  const child = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Private child objective', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Child accepted', '--depends-on', parentId,
  ], child.io), 0);
  const childId = child.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(childId);

  const invalidQueue = capture(root, env);
  assert.equal(await runCli(['task', 'queue', parentId], invalidQueue.io), 1);
  assert.match(invalidQueue.output().stderr, /Transição não permitida/);

  const childReady = capture(root, env);
  assert.equal(await runCli(['task', 'ready', childId], childReady.io), 0);
  const childQueue = capture(root, env);
  assert.equal(await runCli(['task', 'queue', childId], childQueue.io), 0);
  assert.match(childQueue.output().stdout, /Aguardando dependências/);

  const parentReady = capture(root, env);
  assert.equal(await runCli(['task', 'ready', parentId], parentReady.io), 0);
  const parentQueue = capture(root, env);
  assert.equal(await runCli(['task', 'queue', parentId], parentQueue.io), 0);

  const scheduler = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler'], scheduler.io), 0);
  assert.match(scheduler.output().stdout, /eligible/);
  assert.match(scheduler.output().stdout, /blocked/);
  assert.match(scheduler.output().stdout, new RegExp(childId));
  assert.match(scheduler.output().stdout, new RegExp(parentId));
  assert.match(scheduler.output().stdout, /nenhum worker foi iniciado/);

  const show = capture(root, env);
  assert.equal(await runCli(['task', 'show', childId], show.io), 0);
  const details = JSON.parse(show.output().stdout) as { status: string; dependencies: string[] };
  assert.equal(details.status, 'queued');
  assert.deepEqual(details.dependencies, [parentId]);

  const cancel = capture(root, env);
  assert.equal(await runCli(['task', 'cancel', childId], cancel.io), 0);
  assert.match(cancel.output().stdout, /queued → cancelled/);
  const retry = capture(root, env);
  assert.equal(await runCli(['task', 'queue', childId], retry.io), 1);
  assert.match(retry.output().stderr, /Transição não permitida/);

  const ledger = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  assert.match(ledger, /task.lifecycle.transitioned/);
  assert.equal(ledger.includes('Private parent objective'), false);
  assert.equal(ledger.includes('Parent accepted'), false);
});
test('task transitions replay idempotently, repair a missing ledger event and stay metadata-only', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const ledgerPath = join(root, '.gubern', 'events', 'ledger.ndjson');
  const created = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Private replay objective', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Replay accepted',
  ], created.io), 0);
  const taskId = created.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const planFile = join(root, '.gubern', 'plans', taskId + '.json');
  const readPlan = async () => JSON.parse(await readFile(planFile, 'utf8')) as {
    status: string;
    updated_at: string;
    last_transition: { from: string; to: string; at: string };
  };
  const transitionedEvents = async () => (await readFile(ledgerPath, 'utf8')).split('\n')
    .filter((line) => line.includes('task.lifecycle.transitioned') && line.includes(taskId)).length;

  // Simulated interruption: the plan transition is persisted without the ledger append.
  await transitionTask(join(root, '.gubern'), taskId, 'ready');
  const crashed = await readPlan();
  assert.equal(crashed.status, 'ready');
  assert.deepEqual(crashed.last_transition, { from: 'draft', to: 'ready', at: crashed.updated_at });
  assert.equal(await transitionedEvents(), 0);
  const bytesAfterCrash = await readFile(planFile, 'utf8');

  // First repeat repairs the missing ledger event without rewriting the plan.
  const repair = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], repair.io), 0);
  assert.match(repair.output().stdout, /draft → ready \(replay\)/);
  assert.match(repair.output().stdout, /estado inalterado/);
  assert.equal(await transitionedEvents(), 1);
  assert.equal(await readFile(planFile, 'utf8'), bytesAfterCrash);

  // Repeating again dedupes: one event only, plan bytes and timestamps untouched.
  const repeat = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], repeat.io), 0);
  assert.equal(await transitionedEvents(), 1);
  assert.equal(await readFile(planFile, 'utf8'), bytesAfterCrash);

  // queue and cancel follow the same contract.
  const queueTransition = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], queueTransition.io), 0);
  const queuedBytes = await readFile(planFile, 'utf8');
  const queued = await readPlan();
  assert.deepEqual(queued.last_transition, { from: 'ready', to: 'queued', at: queued.updated_at });
  const queueReplay = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], queueReplay.io), 0);
  assert.match(queueReplay.output().stdout, /ready → queued \(replay\)/);
  assert.equal(await transitionedEvents(), 2);
  assert.equal(await readFile(planFile, 'utf8'), queuedBytes);

  const cancelTransition = capture(root, env);
  assert.equal(await runCli(['task', 'cancel', taskId], cancelTransition.io), 0);
  assert.match(cancelTransition.output().stdout, /queued → cancelled\./);
  const cancelledBytes = await readFile(planFile, 'utf8');
  const cancelledReplay = capture(root, env);
  assert.equal(await runCli(['task', 'cancel', taskId], cancelledReplay.io), 0);
  assert.match(cancelledReplay.output().stdout, /queued → cancelled \(replay\)/);
  assert.equal(await transitionedEvents(), 3);
  assert.equal(await readFile(planFile, 'utf8'), cancelledBytes);

  // Ledger stays verifiable, keyed on task/status/updated_at and metadata-only.
  const records = (await readFile(ledgerPath, 'utf8')).split('\n').filter(Boolean)
    .map((line) => JSON.parse(line) as {
      event: { event_type: string; correlation_id: string; idempotency_key: string; payload: Record<string, string | number> };
    })
    .filter((record) => record.event.event_type === 'task.lifecycle.transitioned' && record.event.correlation_id === taskId);
  assert.deepEqual(records.map((record) => ({ key: record.event.idempotency_key, payload: record.event.payload })), [
    {
      key: 'task-transition:' + taskId + ':ready:' + crashed.updated_at,
      payload: { previous_status: 'draft', next_status: 'ready', dependency_count: 0 },
    },
    {
      key: 'task-transition:' + taskId + ':queued:' + queued.updated_at,
      payload: { previous_status: 'ready', next_status: 'queued', dependency_count: 0 },
    },
    {
      key: 'task-transition:' + taskId + ':cancelled:' + (await readPlan()).updated_at,
      payload: { previous_status: 'queued', next_status: 'cancelled', dependency_count: 0 },
    },
  ]);
  const ledger = await readFile(ledgerPath, 'utf8');
  assert.equal(ledger.includes('Private replay objective'), false);
  assert.equal(ledger.includes('Replay accepted'), false);
  const verify = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], verify.io), 0);
  assert.match(verify.output().stdout, /Integridade OK: \d+ evento\(s\) verificado\(s\)\./);
});
test('task transitions accept legacy replay without writing or inventing ledger events', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const created = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Private legacy objective', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Legacy accepted',
  ], created.io), 0);
  const taskId = created.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const planFile = join(root, '.gubern', 'plans', taskId + '.json');
  const legacy = JSON.parse(await readFile(planFile, 'utf8')) as Record<string, unknown>;
  legacy.status = 'queued';
  legacy.updated_at = '2026-01-01T00:00:00.000Z';
  await writeFile(planFile, JSON.stringify(legacy, null, 2) + '\n');
  const legacyBytes = await readFile(planFile, 'utf8');

  const replay = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], replay.io), 0);
  assert.match(replay.output().stdout, /já está queued \(replay legado\)/);
  assert.match(replay.output().stdout, /estado inalterado/);
  assert.match(replay.output().stdout, /auditoria histórica não é reconstruída/);
  assert.equal(await readFile(planFile, 'utf8'), legacyBytes);

  const different = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], different.io), 1);
  assert.match(different.output().stderr, /Transição não permitida/);
  assert.equal(await readFile(planFile, 'utf8'), legacyBytes);

  const ledger = await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  const invented = ledger.split('\n')
    .filter((line) => line.includes('task.lifecycle.transitioned') && line.includes(taskId));
  assert.equal(invented.length, 0);
});
test('malformed last_transition fails closed and never authorizes replay', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const created = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Private malformed objective', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Malformed accepted',
  ], created.io), 0);
  const taskId = created.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const planFile = join(root, '.gubern', 'plans', taskId + '.json');
  await transitionTask(join(root, '.gubern'), taskId, 'ready');
  const corrupt = async (mutate: (meta: Record<string, unknown>) => void) => {
    const parsed = JSON.parse(await readFile(planFile, 'utf8')) as { last_transition: Record<string, unknown> };
    const meta = { ...parsed.last_transition };
    mutate(meta);
    parsed.last_transition = meta;
    await writeFile(planFile, JSON.stringify(parsed, null, 2) + '\n');
  };
  await corrupt((meta) => { meta.to = 'queued'; });
  const mismatch = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], mismatch.io), 1);
  assert.match(mismatch.output().stderr, /metadado de transição inconsistente/);
  await corrupt((meta) => { meta.to = 'ready'; meta.actor = 'someone'; });
  const extra = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], extra.io), 1);
  assert.match(extra.output().stderr, /metadado de transição inconsistente/);
  await corrupt((meta) => { delete meta.actor; meta.at = '2020-01-01T00:00:00.000Z'; });
  const forged = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], forged.io), 1);
  assert.match(forged.output().stderr, /metadado de transição inconsistente/);
  const show = capture(root, env);
  assert.equal(await runCli(['task', 'show', taskId], show.io), 1);
  assert.match(show.output().stderr, /metadado de transição inconsistente/);
});

test('task list validates the dependency graph and rejects cycles', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const first = capture(root, env);
  assert.equal(await runCli([
    'plan', 'First task', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'First acceptance',
  ], first.io), 0);
  const firstId = first.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(firstId);
  const second = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Second task', '--workspace', 'firmvs', '--risk', 'L0',
    '--accept', 'Second acceptance', '--depends-on', firstId,
  ], second.io), 0);
  const secondId = second.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(secondId);

  const firstPath = join(root, '.gubern', 'plans', firstId + '.json');
  const firstPlan = JSON.parse(await readFile(firstPath, 'utf8')) as { dependencies: string[] };
  firstPlan.dependencies = [secondId];
  await writeFile(firstPath, JSON.stringify(firstPlan, null, 2), { mode: 0o600 });

  const list = capture(root, env);
  assert.equal(await runCli(['task', 'list'], list.io), 1);
  assert.match(list.output().stderr, /Ciclo detectado/);
});


test('runner refuses an unapproved profile before invoking any sandbox or worker', async (t) => {
  const root = await setup(t);
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  await writeFile(join(root, '.gubern', 'runner-profiles.yaml'), 'version: 1\nprofiles: []\n', { mode: 0o600 });
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Sandboxed command task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Only a fixed profile may run',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);

  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], ready.io), 0);
  const queue = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], queue.io), 0);

  const unauthorized = capture(root, env);
  assert.equal(await runCli(['runner', 'run', taskId, '--profile', 'unapproved-command'], unauthorized.io), 1);
  assert.match(unauthorized.output().stderr, /Perfil runner não autorizado/);
  await assert.rejects(readdir(join(root, '.gubern', 'runs')));
  await assert.rejects(readdir(join(root, '.gubern', 'runner-locks')));
});

test('gate list shows workspace-scoped deterministic checks and gate check fails closed on unapproved runner profiles', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Run required quality checks', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'All required checks pass',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], ready.io), 0);
  const queued = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], queued.io), 0);
  await writeFile(join(root, '.gubern', 'runner-profiles.yaml'), 'version: 1\nprofiles: []\n', { mode: 0o600 });
  await writeFile(join(root, '.gubern', 'gates.yaml'), [
    'version: 1', 'gates:', '  - id: typecheck', '    workspace_id: firmvs',
    '    profile_id: unapproved-profile', '    required: true', '',
  ].join('\n'), { mode: 0o600 });

  const list = capture(root, env);
  assert.equal(await runCli(['gate', 'list'], list.io), 0);
  assert.match(list.output().stdout, /typecheck\s+firmvs\s+unapproved-profile\s+yes/);
  const check = capture(root, env);
  assert.equal(await runCli(['gate', 'check', taskId], check.io), 1);
  assert.match(check.output().stderr, /perfil runner não autorizado/);
  await assert.rejects(readdir(join(root, '.gubern', 'gate-checks')));
  await assert.rejects(readdir(join(root, '.gubern', 'runner-locks')));
});

test('gate list filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const emptyMessage = 'Nenhum gate configurado. Edite .gubern/gates.yaml e referencie perfis de .gubern/runner-profiles.yaml.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['gate', 'list'], ['gate', 'list', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Estado existente sem gates.yaml continua falhando fechado.
  await mkdir(join(root, '.gubern'), { mode: 0o700 });
  const missingRegistry = capture(root, env);
  assert.equal(await runCli(['gate', 'list'], missingRegistry.io), 1);
  assert.match(missingRegistry.output().stderr, /Registry de gates não encontrado/);

  const gatesPath = join(root, '.gubern', 'gates.yaml');
  await writeFile(gatesPath, [
    'version: 1', 'gates:',
    '  - id: typecheck', '    workspace_id: firmvs', '    profile_id: typecheck', '    required: true',
    '  - id: unit-tests', '    workspace_id: firmvs', '    profile_id: node-tests', '    required: false', '',
  ].join('\n'), { mode: 0o600 });

  // Registra também dialogix (sem gates) para o filtro sem casamento.
  const registryWithSecond = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithSecond);

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['gate', 'list']);
  assert.match(all, /typecheck\s+firmvs\s+typecheck\s+yes/);
  assert.match(all, /unit-tests\s+firmvs\s+node-tests\s+no/);
  const byWorkspace = await listOutput(['gate', 'list', '--workspace', 'firmvs']);
  assert.equal(byWorkspace, all);
  assert.equal(await listOutput(['gate', 'list', '--workspace', 'dialogix']), 'Nenhum gate corresponde ao filtro.\n');

  // A filtragem não escreve o registry nem cria registros de check.
  const gatesBefore = await readFile(gatesPath, 'utf8');
  await listOutput(['gate', 'list', '--workspace', 'firmvs']);
  assert.equal(await readFile(gatesPath, 'utf8'), gatesBefore);
  await assert.rejects(readdir(join(root, '.gubern', 'gate-checks')));

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['gate', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para gate list/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['gate', 'list', '--workspace', 'mundo'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['gate', 'list', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['gate', 'list', '--risk', 'L1'], badOption.io), 1);
  assert.match(badOption.output().stderr, /gate list aceita somente --config, --workspace e --output json/);
  const checkWithWorkspace = capture(root, env);
  assert.equal(await runCli(['gate', 'check', 'task_123', '--workspace', 'firmvs'], checkWithWorkspace.io), 1);
  assert.match(checkWithWorkspace.output().stderr, /gate check aceita somente --config/);
});

test('review list is local and review run fails closed when reviewer profile is not authorized', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Run isolated review', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Review does not edit the worktree',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], ready.io), 0);
  const queued = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], queued.io), 0);
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  await writeFile(join(root, '.gubern', 'runner-profiles.yaml'), 'version: 1\nprofiles: []\n', { mode: 0o600 });
  await writeFile(join(root, '.gubern', 'reviewers.yaml'), [
    'version: 1', 'reviewers:', '  - id: independent-reviewer', '    workspace_id: firmvs',
    '    profile_id: unauthorized-reviewer', '',
  ].join('\n'), { mode: 0o600 });

  const list = capture(root, env);
  assert.equal(await runCli(['review', 'list'], list.io), 0);
  assert.match(list.output().stdout, /independent-reviewer\s+firmvs\s+unauthorized-reviewer/);
  const review = capture(root, env);
  assert.equal(await runCli([
    'review', 'run', taskId, '--reviewer', 'independent-reviewer',
    '--report', '123e4567-e89b-42d3-a456-426614174111',
  ], review.io), 1);
  assert.match(review.output().stderr, /Perfil runner do reviewer não autorizado/);
  await assert.rejects(readdir(join(root, '.gubern', 'reviews')));
  await assert.rejects(readdir(join(root, '.gubern', 'runner-locks')));
});

test('review list filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const emptyMessage = 'Nenhum reviewer configurado. Edite .gubern/reviewers.yaml com permissões 0600.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['review', 'list'], ['review', 'list', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Estado existente sem reviewers.yaml continua falhando fechado.
  await mkdir(join(root, '.gubern'), { mode: 0o700 });
  const missingRegistry = capture(root, env);
  assert.equal(await runCli(['review', 'list'], missingRegistry.io), 1);
  assert.match(missingRegistry.output().stderr, /Registry de reviewers não encontrado/);

  const reviewersPath = join(root, '.gubern', 'reviewers.yaml');
  await writeFile(reviewersPath, [
    'version: 1', 'reviewers:',
    '  - id: reviewer-a', '    workspace_id: firmvs', '    profile_id: review-worker',
    '  - id: reviewer-b', '    workspace_id: firmvs', '    profile_id: security-worker',
    '  - id: reviewer-c', '    workspace_id: dialogix', '    profile_id: review-worker', '',
  ].join('\n'), { mode: 0o600 });

  // Registra também dialogix (já usado acima via env) no registry de workspaces:
  // o setup padrão só traz firmvs; dialogix entra para o filtro sem casamento.
  const registryWithSecond = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithSecond);

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['review', 'list']);
  assert.match(all, /reviewer-a\s+firmvs\s+review-worker/);
  assert.match(all, /reviewer-b\s+firmvs\s+security-worker/);
  assert.match(all, /reviewer-c\s+dialogix\s+review-worker/);
  const byWorkspace = await listOutput(['review', 'list', '--workspace', 'firmvs']);
  assert.match(byWorkspace, /reviewer-a\s+firmvs\s+review-worker/);
  assert.match(byWorkspace, /reviewer-b\s+firmvs\s+security-worker/);
  assert.doesNotMatch(byWorkspace, /reviewer-c/);
  assert.equal(await listOutput(['review', 'list', '--workspace', 'mundo']), 'Nenhum reviewer corresponde ao filtro.\n');

  // A filtragem não escreve o registry nem cria registros de revisão.
  const reviewersBefore = await readFile(reviewersPath, 'utf8');
  await listOutput(['review', 'list', '--workspace', 'firmvs']);
  assert.equal(await readFile(reviewersPath, 'utf8'), reviewersBefore);
  await assert.rejects(readdir(join(root, '.gubern', 'reviews')));

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['review', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para review list/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['review', 'list', '--workspace', 'unconfigured'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['review', 'list', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['review', 'list', '--risk', 'L1'], badOption.io), 1);
  assert.match(badOption.output().stderr, /review list aceita somente --config, --workspace e --output json/);
  const runWithWorkspace = capture(root, env);
  assert.equal(await runCli(['review', 'run', 'task_123', '--reviewer', 'reviewer-a', '--report', '123e4567-e89b-42d3-a456-426614174111', '--workspace', 'firmvs'], runWithWorkspace.io), 1);
  assert.match(runWithWorkspace.output().stderr, /review run aceita --config, --reviewer e --report/);
});

test('skill list and validate read the private metadata registry without installing or running skills', async (t) => {
  const root = await setup(t);
  const registryPath = join(root, '.gubern', 'skills.yaml');
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  await writeFile(registryPath, [
    'version: 1', 'skills:', '  - name: typescript-pro', '    workspace_id: firmvs',
    '    version: 1.0.0', '    commit: null', '    sha256: ' + 'a'.repeat(64),
    '    license: MIT', '    source: https://example.invalid/skill', '    runtimes: [claude-code]',
    '    dependencies: []', '    conflicts: []', '    risk: low', '    scripts: false',
    '    status: proposed', '    approved_by: null', '    approved_at: null', '',
  ].join('\n'), { mode: 0o600 });
  const list = capture(root);
  assert.equal(await runCli(['skill', 'list'], list.io), 0);
  assert.match(list.output().stdout, /typescript-pro\s+firmvs\s+proposed/);
  assert.match(list.output().stdout, /não instala, carrega ou executa/);
  const validate = capture(root);
  assert.equal(await runCli(['skill', 'validate'], validate.io), 0);
  assert.match(validate.output().stdout, /1 entrada/);
  const unknownWorkspaceConfig = (await readFile(registryPath, 'utf8')).replace('workspace_id: firmvs', 'workspace_id: unconfigured');
  await writeFile(registryPath, unknownWorkspaceConfig, { mode: 0o600 });
  const unknownWorkspace = capture(root);
  assert.equal(await runCli(['skill', 'validate'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /workspace não configurado/);
});

test('skill list filters by workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') };
  const emptyMessage = 'Nenhuma skill registrada. Configure .gubern/skills.yaml após revisar origem, pin, checksum e licença.\n';

  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['skill', 'list'], ['skill', 'list', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, emptyMessage);
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Estado existente sem skills.yaml continua falhando fechado.
  await mkdir(join(root, '.gubern'), { mode: 0o700 });
  const missingRegistry = capture(root, env);
  assert.equal(await runCli(['skill', 'list'], missingRegistry.io), 1);
  assert.match(missingRegistry.output().stderr, /Registry de skills não encontrado/);

  const skillEntry = (name: string, workspace: string) => [
    '  - name: ' + name, '    workspace_id: ' + workspace,
    '    version: 1.0.0', '    commit: null', '    sha256: ' + 'a'.repeat(64),
    '    license: MIT', '    source: https://example.invalid/' + name, '    runtimes: [claude-code]',
    '    dependencies: []', '    conflicts: []', '    risk: low', '    scripts: false',
    '    status: proposed', '    approved_by: null', '    approved_at: null',
  ].join('\n');
  const registryPath = join(root, '.gubern', 'skills.yaml');
  await writeFile(registryPath, [
    'version: 1', 'skills:',
    skillEntry('skill-a', 'firmvs'),
    skillEntry('skill-b', 'firmvs'),
    skillEntry('skill-c', 'dialogix'),
    '',
  ].join('\n'), { mode: 0o600 });

  // Registra também dialogix/mundo (o setup padrão só traz firmvs) para o
  // filtro sem casamento e a skill fora do registry configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['skill', 'list']);
  assert.match(all, /skill-a\s+firmvs\s+proposed/);
  assert.match(all, /skill-b\s+firmvs\s+proposed/);
  assert.match(all, /skill-c\s+dialogix\s+proposed/);
  assert.match(all, /não instala, carrega ou executa/);
  const byWorkspace = await listOutput(['skill', 'list', '--workspace', 'firmvs']);
  assert.match(byWorkspace, /skill-a\s+firmvs\s+proposed/);
  assert.match(byWorkspace, /skill-b\s+firmvs\s+proposed/);
  assert.doesNotMatch(byWorkspace, /skill-c/);
  assert.equal(await listOutput(['skill', 'list', '--workspace', 'mundo']), 'Nenhuma skill corresponde ao filtro.\n');

  // A filtragem não escreve o registry nem cria ledger de verificação.
  const registryBefore = await readFile(registryPath, 'utf8');
  await listOutput(['skill', 'list', '--workspace', 'firmvs']);
  assert.equal(await readFile(registryPath, 'utf8'), registryBefore);
  await assert.rejects(readFile(join(root, '.gubern', 'events', 'ledger.ndjson')));

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['skill', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para skill list/);
  const unknownFilterWorkspace = capture(root, env);
  assert.equal(await runCli(['skill', 'list', '--workspace', 'unconfigured'], unknownFilterWorkspace.io), 1);
  assert.match(unknownFilterWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['skill', 'list', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['skill', 'list', '--risk', 'low'], badOption.io), 1);
  assert.match(badOption.output().stderr, /skill list aceita somente --config, --workspace e --output json/);
  const validateWithWorkspace = capture(root, env);
  assert.equal(await runCli(['skill', 'validate', '--workspace', 'firmvs'], validateWithWorkspace.io), 1);
  assert.match(validateWithWorkspace.output().stderr, /skill validate aceita somente --config/);

  // Skill com workspace fora do registry falha fechado antes do filtro.
  await writeFile(registryPath, (registryBefore).replace('workspace_id: dialogix', 'workspace_id: unconfigured'), { mode: 0o600 });
  const unknownSkillWorkspace = capture(root, env);
  assert.equal(await runCli(['skill', 'list', '--workspace', 'firmvs'], unknownSkillWorkspace.io), 1);
  assert.match(unknownSkillWorkspace.output().stderr, /workspace não configurado/);
});

test('skill validate is read-only without creating state and fails closed on invalid input', async (t) => {
  const root = await setup(t);

  // Sem estado, `skill validate` não cria .gubern somente para validar o
  // registry local: registry vazio válido com 0 entradas, sem artefato.
  const empty = capture(root);
  assert.equal(await runCli(['skill', 'validate'], empty.io), 0, empty.output().stderr);
  assert.equal(empty.output().stdout, 'Registry de skills válido: 0 entrada(s). Nenhuma skill foi instalada ou executada.\n');
  await assert.rejects(stat(join(root, '.gubern')));

  // Opção estranha, opção repetida e uso inválido falham fechados antes
  // de qualquer leitura, sem criar estado.
  for (const [args, pattern] of [
    [['skill', 'validate', '--workspace', 'firmvs'], /skill validate aceita somente --config/],
    [['skill', 'validate', '--risk', 'low'], /skill validate aceita somente --config/],
    [['skill', 'validate', '--config', 'a.yaml', '--config', 'b.yaml'], /só pode ser informada uma vez/],
    [['skill', 'validate', 'extra'], /Uso inválido\. Execute gubern skill list/],
  ] as const) {
    const rejected = capture(root);
    assert.equal(await runCli([...args], rejected.io), 1);
    assert.match(rejected.output().stderr, pattern);
  }
  await assert.rejects(stat(join(root, '.gubern')));

  // Estado existente sem skills.yaml continua falhando fechado, sem
  // criar artefato no estado.
  await mkdir(join(root, '.gubern'), { mode: 0o700 });
  const missing = capture(root);
  assert.equal(await runCli(['skill', 'validate'], missing.io), 1);
  assert.match(missing.output().stderr, /Registry de skills não encontrado/);
  assert.deepEqual(await readdir(join(root, '.gubern')), []);

  // Estado existente com registry válido: valida sem escrever o registry
  // nem criar ledger; skill com workspace fora do registry falha fechado.
  const registryPath = join(root, '.gubern', 'skills.yaml');
  await writeFile(registryPath, [
    'version: 1', 'skills:', '  - name: typescript-pro', '    workspace_id: firmvs',
    '    version: 1.0.0', '    commit: null', '    sha256: ' + 'a'.repeat(64),
    '    license: MIT', '    source: https://example.invalid/skill', '    runtimes: [claude-code]',
    '    dependencies: []', '    conflicts: []', '    risk: low', '    scripts: false',
    '    status: proposed', '    approved_by: null', '    approved_at: null', '',
  ].join('\n'), { mode: 0o600 });
  const registryBefore = await readFile(registryPath, 'utf8');
  const valid = capture(root);
  assert.equal(await runCli(['skill', 'validate'], valid.io), 0, valid.output().stderr);
  assert.match(valid.output().stdout, /Registry de skills válido: 1 entrada\(s\)\. Nenhuma skill foi instalada ou executada\./);
  assert.equal(await readFile(registryPath, 'utf8'), registryBefore);
  await assert.rejects(readFile(join(root, '.gubern', 'events', 'ledger.ndjson')));

  await writeFile(registryPath, registryBefore.replace('workspace_id: firmvs', 'workspace_id: unconfigured'), { mode: 0o600 });
  const unknownWorkspace = capture(root);
  assert.equal(await runCli(['skill', 'validate'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /workspace não configurado/);
});

test('skill verify checks canonical workspace content and records metadata-only evidence', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  const skillDir = join(workspaceRoot, '.agents', 'skills', 'local-review');
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), '# Local review\nRead source carefully.\n');
  const digest = await computeSkillDigest(skillDir);
  const registryPath = join(root, '.gubern', 'skills.yaml');
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  await writeFile(registryPath, [
    'version: 1', 'skills:', '  - name: local-review', '    workspace_id: firmvs',
    '    version: 1.0.0', '    commit: null', '    sha256: ' + digest.sha256,
    '    license: MIT', '    source: local:reviewed', '    runtimes: [claude-code]',
    '    dependencies: []', '    conflicts: []', '    risk: low', '    scripts: false',
    '    status: pinned', '    approved_by: operator', '    approved_at: 2026-12-12T00:00:00Z', '',
  ].join('\n'), { mode: 0o600 });
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const verify = capture(root, env);
  assert.equal(await runCli(['skill', 'verify', 'firmvs', 'local-review'], verify.io), 0);
  assert.match(verify.output().stdout, /SHA-256 confere/);
  const ledger = JSON.parse((await readFile(join(root, '.gubern', 'events', 'ledger.ndjson'), 'utf8')).trim());
  assert.equal(ledger.event.event_type, 'skill.integrity.checked');
  assert.equal(ledger.event.payload.matches, true);
  assert.equal(ledger.event.payload.computed_sha256, digest.sha256);
  assert.equal(JSON.stringify(ledger).includes('Read source carefully'), false);

  await writeFile(join(skillDir, 'SKILL.md'), '# Changed content\n');
  const mismatch = capture(root, env);
  assert.equal(await runCli(['skill', 'verify', 'firmvs', 'local-review'], mismatch.io), 1);
  assert.match(mismatch.output().stderr, /não corresponde ao checksum/);
});


test('connector commands validate workspace authority and never claim a live grant', async (t) => {
  const root = await setup(t);
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  const path = join(root, '.gubern', 'connectors.yaml');
  const definition = [
    'version: 1', 'connectors:', '  - id: firmvs-projects', '    workspace_id: firmvs',
    '    system_id: firmvs', '    display_name: FIRMVS project metadata', '    interface: mcp',
    '    authority_domain: product_workspace', '    data_classification: internal', '    risk_level: L1',
    '    declared_read_actions: [projects.list]', '    declared_write_actions: [project.work_request.create]',
    '    requires_human_approval: true', '    status: proposed', '',
  ].join('\n');
  await writeFile(path, definition, { mode: 0o600 });
  const list = capture(root);
  assert.equal(await runCli(['connector', 'list'], list.io), 0);
  assert.match(list.output().stdout, /firmvs-projects\s+firmvs\s+mcp/);
  assert.match(list.output().stdout, /não concede grants/);
  const validate = capture(root);
  assert.equal(await runCli(['connector', 'validate'], validate.io), 0);
  assert.match(validate.output().stdout, /Nenhuma conexão, autenticação ou grant foi testado/);

  await writeFile(path, definition.replace('authority_domain: product_workspace', 'authority_domain: gubern_owner'), { mode: 0o600 });
  const mismatch = capture(root);
  assert.equal(await runCli(['connector', 'validate'], mismatch.io), 1);
  assert.match(mismatch.output().stderr, /diverge do workspace/);
});


test('runtime run refuses an unapproved worker profile before probing or starting a session', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  await mkdir(join(root, '.gubern'), { recursive: true, mode: 0o700 });
  await writeFile(join(root, '.gubern', 'runner-profiles.yaml'), 'version: 1\nprofiles: []\n', { mode: 0o600 });

  const plan = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Run a local agent for customer search', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Worker reports the scoped changes and checks',
  ], plan.io), 0);
  const taskId = plan.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', taskId], ready.io), 0);
  const queue = capture(root, env);
  assert.equal(await runCli(['task', 'queue', taskId], queue.io), 0);

  const runtime = capture(root, env);
  assert.equal(await runCli(['runtime', 'run', taskId, '--profile', 'not-installed'], runtime.io), 1);
  assert.match(runtime.output().stderr, /Perfil runtime não autorizado/);
  await assert.rejects(readdir(join(root, '.gubern', 'runtime-sessions')));
  await assert.rejects(readdir(join(root, '.gubern', 'runner-locks')));
});

test('plan show and plan list print validated envelopes byte-coherent with the persisted files', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const first = capture(root, env);
  assert.equal(await runCli([
    'plan', 'First envelope task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'First is shown',
  ], first.io), 0, first.output().stderr);
  const firstId = first.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(firstId);
  const second = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Second envelope task', '--workspace', 'firmvs', '--risk', 'L0',
    '--accept', 'Second is listed', '--depends-on', firstId,
  ], second.io), 0, second.output().stderr);
  const secondId = second.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(secondId);
  // Objetivos que não são as formas exatas de leitura continuam criando planos.
  const objective = capture(root, env);
  assert.equal(await runCli([
    'plan', 'list workspaces', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'Objective starting with list still creates a plan',
  ], objective.io), 0, objective.output().stderr);
  assert.match(objective.output().stdout, /Plano criado/);

  const show = capture(root, env);
  assert.equal(await runCli(['plan', 'show', secondId!], show.io), 0);
  assert.equal(show.output().stderr, '');
  const persistedSecond = await readFile(join(root, '.gubern', 'plans', secondId + '.json'), 'utf8');
  assert.equal(show.output().stdout, persistedSecond);
  const shown = JSON.parse(show.output().stdout) as Record<string, unknown>;
  assert.equal(shown.task_id, secondId);
  assert.equal(shown.status, 'draft');
  assert.deepEqual(shown.dependencies, [firstId]);

  const list = capture(root, env);
  assert.equal(await runCli(['plan', 'list'], list.io), 0);
  assert.equal(list.output().stderr, '');
  const envelopes = JSON.parse(list.output().stdout) as Array<Record<string, unknown>>;
  const persistedFirst = await readFile(join(root, '.gubern', 'plans', firstId + '.json'), 'utf8');
  const objectiveId = objective.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(objectiveId);
  const persistedObjective = await readFile(join(root, '.gubern', 'plans', objectiveId + '.json'), 'utf8');
  const expected = [JSON.parse(persistedFirst), JSON.parse(persistedSecond), JSON.parse(persistedObjective)]
    .sort((left, right) => String(left.created_at).localeCompare(String(right.created_at))
      || String(left.task_id).localeCompare(String(right.task_id)));
  assert.deepEqual(envelopes, expected);
  assert.ok(envelopes.some((envelope) => envelope.task_id === secondId));
  assert.ok(!list.output().stdout.includes(root));
});

test('plan revise edits a draft plan in place with validated graph and metadata-only event, failing closed without writes on invalid revisions', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const create = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const planPath = (id: string): string => join(root, '.gubern', 'plans', id + '.json');
  const readPlan = async (id: string): Promise<Record<string, any>> =>
    JSON.parse(await readFile(planPath(id), 'utf8')) as Record<string, any>;
  const revisedEvents = async (): Promise<any[]> => {
    const run = capture(root, env);
    assert.equal(await runCli(['ledger', 'list', '--event-type', 'task.plan.revised'], run.io), 0, run.output().stderr);
    return (JSON.parse(run.output().stdout) as { records: Array<{ event: any }> }).records.map((record) => record.event);
  };

  // Sem estado, revisar falha fechado sem criar `.gubern`.
  const noState = capture(root, env);
  assert.equal(await runCli(['plan', 'revise', 'task_11111111-1111-4111-8111-111111111111', '--risk', 'L2'], noState.io), 1);
  assert.match(noState.output().stderr, /Plano não encontrado/);
  await assert.rejects(stat(join(root, '.gubern')));

  const rootId = await create(['plan', 'Root revise task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Root accepted']);
  const childId = await create([
    'plan', 'Child revise task', '--workspace', 'firmvs', '--risk', 'L1',
    '--accept', 'Child accepted', '--depends-on', rootId,
    '--constraint', 'Original constraint', '--context-ref', 'README.md',
    '--max-cost', '5', '--currency', 'BRL', '--timeout', '300',
  ]);
  const cancelledId = await create(['plan', 'Cancellable revise task', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'Cancellable accepted']);
  const cancel = capture(root, env);
  assert.equal(await runCli(['task', 'cancel', cancelledId], cancel.io), 0, cancel.output().stderr);
  const before = await readFile(planPath(childId), 'utf8');
  const createdAt = (JSON.parse(before) as Record<string, any>).created_at;

  // Revisão válida completa: persiste o envelope substituído, o `--output
  // json` é o próprio arquivo persistido e o DAG enxerga o grafo revisado.
  const revised = capture(root, env);
  assert.equal(await runCli([
    'plan', 'revise', childId,
    '--objective', 'Child revise task (revised objective)',
    '--risk', 'L3',
    '--accept', 'Revised criterion one', '--accept', 'Revised criterion two',
    '--constraint', 'Revised constraint',
    '--context-ref', 'docs/20-task-lifecycle-and-scheduler.md',
    '--depends-on', rootId,
    '--max-cost', '12.5', '--currency', 'usd', '--timeout', '600',
    '--output', 'json',
  ], revised.io), 0, revised.output().stderr);
  assert.equal(revised.output().stderr, '');
  const persistedAfter = await readFile(planPath(childId), 'utf8');
  assert.equal(revised.output().stdout, persistedAfter);
  const revisedPlan = JSON.parse(persistedAfter) as Record<string, any>;
  assert.equal(revisedPlan.task_id, childId);
  assert.equal(revisedPlan.workspace_id, 'firmvs');
  assert.equal(revisedPlan.status, 'draft');
  assert.equal(revisedPlan.created_at, createdAt);
  assert.equal(revisedPlan.objective, 'Child revise task (revised objective)');
  assert.equal(revisedPlan.risk_level, 'L3');
  assert.deepEqual(revisedPlan.acceptance_criteria, ['Revised criterion one', 'Revised criterion two']);
  assert.deepEqual(revisedPlan.constraints, ['Revised constraint']);
  assert.deepEqual(revisedPlan.context_refs, ['docs/20-task-lifecycle-and-scheduler.md']);
  assert.deepEqual(revisedPlan.dependencies, [rootId]);
  assert.deepEqual(revisedPlan.budget, { max_estimated_cost: 12.5, currency: 'USD', max_runtime_seconds: 600 });
  assert.equal(typeof revisedPlan.updated_at, 'string');
  assert.ok(Number.isFinite(Date.parse(revisedPlan.updated_at)));
  assert.equal(revisedPlan.last_transition, undefined);

  // O evento é metadata-only: nomes de campos e contadores, nunca o
  // objetivo nem os critérios novos.
  const events = await revisedEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, 'task.plan.revised');
  assert.equal(events[0].workspace_id, 'firmvs');
  assert.equal(events[0].correlation_id, childId);
  assert.deepEqual(events[0].payload.changed_fields, [
    'objective', 'risk_level', 'acceptance_criteria', 'constraints', 'context_refs', 'budget',
  ]);
  assert.equal(events[0].payload.changed_field_count, 6);
  assert.equal(events[0].payload.acceptance_count, 2);
  assert.equal(events[0].payload.dependency_count, 1);
  assert.equal(events[0].payload.objective, undefined);
  const ledgerText = JSON.stringify(events);
  assert.ok(!ledgerText.includes('Child revise task (revised objective)'));
  assert.ok(!ledgerText.includes('Revised criterion one'));

  const dag = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--output', 'json'], dag.io), 0, dag.output().stderr);
  const dagProjection = JSON.parse(dag.output().stdout) as { nodes: Array<Record<string, any>> };
  const childNode = dagProjection.nodes.find((node) => node.task_id === childId);
  assert.ok(childNode);
  assert.deepEqual(childNode.dependencies, [rootId]);
  assert.equal(childNode.objective, 'Child revise task (revised objective)');

  // Segunda revisão do mesmo plano draft registra um segundo evento
  // distinto (a chave não é reutilizada entre revisões).
  const secondRevision = capture(root, env);
  assert.equal(await runCli(['plan', 'revise', childId, '--risk', 'L2'], secondRevision.io), 0, secondRevision.output().stderr);
  assert.match(secondRevision.output().stdout, /Plano revisado: /);
  assert.match(secondRevision.output().stdout, /Campos alterados: risk_level/);
  assert.match(secondRevision.output().stdout, /nenhuma transição, reserva ou dispatch/);
  assert.equal((await revisedEvents()).length, 2);
  assert.equal((await readPlan(childId)).risk_level, 'L2');

  // Toda recusa falha fechada sem escrita no arquivo e sem novo evento.
  const stable = await readFile(planPath(childId), 'utf8');
  const refused: Array<[string[], RegExp]> = [
    [['plan', 'revise', childId], /ao menos um campo editável/],
    [['plan', 'revise', childId, '--risk', 'L2'], /não altera nenhum campo/],
    [['plan', 'revise', childId, '--risk', 'L9'], /Informe --risk/],
    [['plan', 'revise', childId, '--objective', '   '], /--objective não pode ser vazio/],
    [['plan', 'revise', childId, '--accept', '   '], /critério não vazio/],
    [['plan', 'revise', childId, '--max-cost', '-1'], /--max-cost/],
    [['plan', 'revise', childId, '--timeout', '0'], /--timeout/],
    [['plan', 'revise', childId, '--currency', 'US'], /--currency deve conter três letras/],
    [['plan', 'revise', childId, '--workspace', 'firmvs'], /plan revise aceita somente/],
    [['plan', 'revise', childId, '--profile', 'local'], /plan revise aceita somente/],
    [['plan', 'revise', childId, '--risk', 'L2', '--output', 'yaml'], /--output json/],
    [['plan', 'revise', childId, '--risk', 'L1', '--risk', 'L2'], /só pode ser informada uma vez/],
    [['plan', 'revise', childId, '--objective', 'One', '--objective', 'Two'], /só pode ser informada uma vez/],
    [['plan', 'revise', childId, '--depends-on', childId], /não pode depender de si mesma/],
    [['plan', 'revise', childId, '--depends-on', 'task_99999999-9999-4999-8999-999999999999'], /Dependência não encontrada/],
    [['plan', 'revise', childId, '--depends-on', cancelledId], /tarefa cancelada não pode ser dependência/],
    [['plan', 'revise', 'not-a-task-id', '--risk', 'L2'], /Task ID inválido/],
    [['plan', 'revise', 'task_99999999-9999-4999-8999-999999999999', '--risk', 'L2'], /Plano não encontrado/],
  ];
  for (const [args, expected] of refused) {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 1, args.join(' '));
    assert.match(run.output().stderr, expected, args.join(' '));
    assert.equal(await readFile(planPath(childId), 'utf8'), stable, args.join(' '));
  }
  // Ciclo introduzido pela revisão também é recusado sem escrita.
  const rootBefore = await readFile(planPath(rootId), 'utf8');
  const cyclic = capture(root, env);
  assert.equal(await runCli(['plan', 'revise', rootId, '--depends-on', childId], cyclic.io), 1);
  assert.match(cyclic.output().stderr, /Ciclo detectado|Dependência não encontrada/);
  assert.equal(await readFile(planPath(rootId), 'utf8'), rootBefore);
  assert.equal((await revisedEvents()).length, 2);

  // Plano não-draft nunca é editável.
  const readyId = await create(['plan', 'Ready revise task', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'Ready accepted']);
  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', readyId], ready.io), 0, ready.output().stderr);
  const readyBefore = await readFile(planPath(readyId), 'utf8');
  const editReady = capture(root, env);
  assert.equal(await runCli(['plan', 'revise', readyId, '--risk', 'L4'], editReady.io), 1);
  assert.match(editReady.output().stderr, /Somente planos em estado draft/);
  assert.equal(await readFile(planPath(readyId), 'utf8'), readyBefore);

  // Objetivo começando por "revise" (forma não exata) continua criando plano.
  const objectiveRun = capture(root, env);
  assert.equal(await runCli([
    'plan', 'revise the search flow', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'Objective still creates',
  ], objectiveRun.io), 0, objectiveRun.output().stderr);
  assert.match(objectiveRun.output().stdout, /Plano criado/);
});

test('plan list is read-only on empty state and plan show fails closed without creating plans', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const list = capture(root, env);
  assert.equal(await runCli(['plan', 'list'], list.io), 0);
  assert.equal(list.output().stdout, '[]\n');
  assert.equal(list.output().stderr, '');
  await assert.rejects(stat(join(root, '.gubern')));
  const show = capture(root, env);
  assert.equal(await runCli(['plan', 'show', 'task_11111111-1111-4111-8111-111111111111'], show.io), 1);
  assert.match(show.output().stderr, /Plano não encontrado/);
  await assert.rejects(stat(join(root, '.gubern')));
  const malformed = capture(root, env);
  assert.equal(await runCli(['plan', 'show', 'not-a-task-id'], malformed.io), 1);
  assert.match(malformed.output().stderr, /Task ID inválido/);
  await assert.rejects(stat(join(root, '.gubern')));
  await assert.rejects(readdir(join(root, '.gubern', 'plans')));
  const extraOption = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--output', 'json'], extraOption.io), 1);
  assert.match(extraOption.output().stderr, /plan list aceita somente --config, --status e --workspace/);
  const extraShow = capture(root, env);
  assert.equal(await runCli(['plan', 'show', 'task_11111111-1111-4111-8111-111111111111', '--limit', '5'], extraShow.io), 1);
  assert.match(extraShow.output().stderr, /plan show aceita somente --config/);
  await assert.rejects(stat(join(root, '.gubern')));
});

test('plan list filters by status and workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  // Estado vazio filtrado continua somente leitura e sem criar .gubern.
  const empty = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--status', 'draft', '--workspace', 'firmvs'], empty.io), 0, empty.output().stderr);
  assert.equal(empty.output().stdout, '[]\n');
  await assert.rejects(stat(join(root, '.gubern')));

  const create = async (objective: string): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(['plan', objective, '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Listed'], run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const firstId = await create('First filter task');
  const secondId = await create('Second filter task');
  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', firstId], ready.io), 0, ready.output().stderr);

  const listIds = async (args: string[]): Promise<string[]> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return (JSON.parse(run.output().stdout) as Array<Record<string, unknown>>).map((plan) => String(plan.task_id));
  };
  assert.deepEqual([...await listIds(['plan', 'list'])].sort(), [firstId, secondId].sort());
  assert.deepEqual(await listIds(['plan', 'list', '--status', 'draft']), [secondId]);
  assert.deepEqual(await listIds(['plan', 'list', '--status', 'ready']), [firstId]);
  assert.deepEqual([...await listIds(['plan', 'list', '--workspace', 'firmvs'])].sort(), [firstId, secondId].sort());
  assert.deepEqual(await listIds(['plan', 'list', '--workspace', 'firmvs', '--status', 'ready']), [firstId]);
  assert.deepEqual(await listIds(['plan', 'list', '--status', 'queued']), []);
  // A filtragem não escreve nem transiciona os envelopes persistidos.
  const persistedFirst = JSON.parse(await readFile(join(root, '.gubern', 'plans', firstId + '.json'), 'utf8'));
  const persistedSecond = JSON.parse(await readFile(join(root, '.gubern', 'plans', secondId + '.json'), 'utf8'));
  assert.equal(persistedFirst.status, 'ready');
  assert.equal(persistedSecond.status, 'draft');

  const badStatus = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--status', 'approved'], badStatus.io), 1);
  assert.match(badStatus.output().stderr, /--status inválido para plan list/);
  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para plan list/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--workspace', 'dialogix'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--status', 'draft', '--status', 'ready'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['plan', 'list', '--risk', 'L1'], badOption.io), 1);
  assert.match(badOption.output().stderr, /plan list aceita somente --config, --status e --workspace/);
});

test('task list filters by status and workspace read-only and fails closed on invalid filters', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  // Estado vazio filtrado continua somente leitura e sem criar .gubern.
  const empty = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--status', 'draft', '--workspace', 'firmvs'], empty.io), 0, empty.output().stderr);
  assert.equal(empty.output().stdout, 'Nenhuma tarefa persistida no GUBERN.\n');
  await assert.rejects(stat(join(root, '.gubern')));

  const create = async (objective: string): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(['plan', objective, '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Listed'], run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const firstId = await create('First task filter task');
  const secondId = await create('Second task filter task');
  const ready = capture(root, env);
  assert.equal(await runCli(['task', 'ready', firstId], ready.io), 0, ready.output().stderr);

  const listOutput = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return run.output().stdout;
  };
  const all = await listOutput(['task', 'list']);
  assert.ok(all.includes(firstId));
  assert.ok(all.includes(secondId));
  assert.match(all, /Total: 2 tarefa\(s\)\./);
  const draftOnly = await listOutput(['task', 'list', '--status', 'draft']);
  assert.ok(draftOnly.includes(secondId));
  assert.ok(!draftOnly.includes(firstId));
  assert.match(draftOnly, /Total: 1 tarefa\(s\)\./);
  const readyOnly = await listOutput(['task', 'list', '--status', 'ready']);
  assert.ok(readyOnly.includes(firstId));
  assert.ok(!readyOnly.includes(secondId));
  const byWorkspace = await listOutput(['task', 'list', '--workspace', 'firmvs']);
  assert.ok(byWorkspace.includes(firstId));
  assert.ok(byWorkspace.includes(secondId));
  const combined = await listOutput(['task', 'list', '--workspace', 'firmvs', '--status', 'ready']);
  assert.ok(combined.includes(firstId));
  assert.ok(!combined.includes(secondId));
  assert.equal(await listOutput(['task', 'list', '--status', 'queued']), 'Nenhuma tarefa corresponde ao filtro.\n');
  // A filtragem não escreve nem transiciona os envelopes persistidos.
  const persistedFirst = JSON.parse(await readFile(join(root, '.gubern', 'plans', firstId + '.json'), 'utf8'));
  const persistedSecond = JSON.parse(await readFile(join(root, '.gubern', 'plans', secondId + '.json'), 'utf8'));
  assert.equal(persistedFirst.status, 'ready');
  assert.equal(persistedSecond.status, 'draft');

  const badStatus = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--status', 'approved'], badStatus.io), 1);
  assert.match(badStatus.output().stderr, /--status inválido para task list/);
  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para task list/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--workspace', 'dialogix'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--status', 'draft', '--status', 'ready'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--risk', 'L1'], badOption.io), 1);
  assert.match(badOption.output().stderr, /task list aceita somente --config, --status, --workspace e --output json/);

  // O grafo continua validado antes do filtro: um ciclo bloqueia a leitura filtrada.
  const secondPath = join(root, '.gubern', 'plans', secondId + '.json');
  const secondPlan = JSON.parse(await readFile(secondPath, 'utf8')) as { dependencies: string[] };
  secondPlan.dependencies = [firstId];
  await writeFile(secondPath, JSON.stringify(secondPlan, null, 2), { mode: 0o600 });
  const firstPath = join(root, '.gubern', 'plans', firstId + '.json');
  const firstPlan = JSON.parse(await readFile(firstPath, 'utf8')) as { dependencies: string[] };
  firstPlan.dependencies = [secondId];
  await writeFile(firstPath, JSON.stringify(firstPlan, null, 2), { mode: 0o600 });
  const cyclic = capture(root, env);
  assert.equal(await runCli(['task', 'list', '--status', 'draft'], cyclic.io), 1);
  assert.match(cyclic.output().stderr, /Ciclo detectado/);
});

test('plan dag prints a read-only topological projection and fails closed on invalid options', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const empty = capture(root, env);
  assert.equal(await runCli(['plan', 'dag'], empty.io), 0);
  assert.match(empty.output().stdout, /Nenhuma tarefa persistida/);
  await assert.rejects(stat(join(root, '.gubern')));
  const emptyJson = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--output', 'json'], emptyJson.io), 0);
  assert.deepEqual(JSON.parse(emptyJson.output().stdout), { total_tasks: 0, level_count: 0, levels: [], nodes: [] });
  await assert.rejects(stat(join(root, '.gubern')));

  const create = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const firstId = await create(['plan', 'First DAG task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'First level']);
  const secondId = await create([
    'plan', 'Second DAG task', '--workspace', 'firmvs', '--risk', 'L0',
    '--accept', 'Second level', '--depends-on', firstId,
  ]);
  const thirdId = await create([
    'plan', 'Third DAG task', '--workspace', 'firmvs', '--risk', 'L2',
    '--accept', 'Third level', '--depends-on', secondId,
  ]);
  // Objetivo que apenas começa com "dag" continua criando plano.
  const objectiveId = await create([
    'plan', 'dag review notes', '--workspace', 'firmvs', '--risk', 'L0', '--accept', 'Objective still creates',
  ]);

  const text = capture(root, env);
  assert.equal(await runCli(['plan', 'dag'], text.io), 0, text.output().stderr);
  assert.equal(text.output().stderr, '');
  const out = text.output().stdout;
  assert.match(out, /Plano DAG \(somente leitura/);
  assert.match(out, /Nível 0 \(2 tarefas\)/);
  assert.match(out, /Nível 1 \(1 tarefa\)/);
  assert.match(out, /Nível 2 \(1 tarefa\)/);
  assert.ok(out.indexOf(firstId) < out.indexOf(secondId), 'parent precedes child');
  assert.ok(out.indexOf(secondId) < out.indexOf(thirdId), 'child precedes grandchild');
  assert.match(out, new RegExp('bloqueado por: ' + firstId.replace(/[-]/g, '\\-')));
  assert.match(out, /Total: 4 tarefas em 3 níveis/);
  assert.ok(!out.includes(root));

  const json = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--output', 'json'], json.io), 0);
  const dag = JSON.parse(json.output().stdout) as {
    total_tasks: number; level_count: number;
    levels: string[][]; nodes: Array<Record<string, unknown>>;
  };
  assert.equal(dag.total_tasks, 4);
  assert.equal(dag.level_count, 3);
  assert.deepEqual(dag.levels[1], [secondId]);
  assert.deepEqual(dag.levels[2], [thirdId]);
  assert.ok(dag.levels[0]?.includes(firstId) && dag.levels[0]?.includes(objectiveId));
  const second = dag.nodes.find((node) => node.task_id === secondId);
  assert.deepEqual(second?.dependencies, [firstId]);
  assert.deepEqual(second?.blocked_by, [firstId]);
  assert.equal(second?.level, 1);
  // A leitura DAG não altera os envelopes persistidos.
  const persistedSecond = JSON.parse(await readFile(join(root, '.gubern', 'plans', secondId + '.json'), 'utf8'));
  assert.equal(persistedSecond.status, 'draft');

  const badOption = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--status', 'draft'], badOption.io), 1);
  assert.match(badOption.output().stderr, /plan dag aceita somente --config, --output json e --workspace/);
  const badOutput = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--output', 'yaml'], badOutput.io), 1);
  assert.match(badOutput.output().stderr, /plan dag aceita somente --output json/);

  // Envelope corrompido continua falhando fechado pela mesma leitura validada.
  const planFile = join(root, '.gubern', 'plans', firstId + '.json');
  const parsed = JSON.parse(await readFile(planFile, 'utf8')) as Record<string, unknown>;
  parsed.agent_hint = 'bypass';
  await writeFile(planFile, JSON.stringify(parsed, null, 2) + '\n', { mode: 0o600 });
  const corrupt = capture(root, env);
  assert.equal(await runCli(['plan', 'dag'], corrupt.io), 1);
  assert.match(corrupt.output().stderr, /campo desconhecido/);
});

test('plan dag filters by workspace read-only and fails closed on invalid graphs outside the filter', async (t) => {
  const root = await setup(t);
  await mkdir(join(root, 'dialogix'));
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'), USER: 'test-user' };
  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['plan', 'dag'], ['plan', 'dag', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, 'Nenhuma tarefa persistida.\nO plano DAG está vazio; nenhuma execução ou dispatch foi iniciado.\n');
    await assert.rejects(stat(join(root, '.gubern')));
  }
  const emptyJson = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'firmvs', '--output', 'json'], emptyJson.io), 0);
  assert.deepEqual(JSON.parse(emptyJson.output().stdout), { total_tasks: 0, level_count: 0, levels: [], nodes: [] });
  await assert.rejects(stat(join(root, '.gubern')));

  // Registra dialogix/mundo no registry (o setup padrão só traz firmvs) para
  // o filtro por workspace, o sem casamento e o workspace não configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const create = async (objective: string, workspace: string, dependsOn?: string): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli([
      'plan', objective, '--workspace', workspace, '--risk', 'L1', '--accept', 'DAG filter',
      ...(dependsOn ? ['--depends-on', dependsOn] : []),
    ], run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const firmvsA = await create('Firmvs DAG root', 'firmvs');
  const firmvsB = await create('Firmvs DAG child', 'firmvs', firmvsA);
  const dialogixC = await create('Dialogix DAG root', 'dialogix');
  const dialogixD = await create('Dialogix DAG child', 'dialogix', dialogixC);

  const dagJson = async (args: string[]) => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    assert.equal(run.output().stderr, '');
    return JSON.parse(run.output().stdout) as {
      total_tasks: number; level_count: number;
      levels: string[][]; nodes: Array<Record<string, unknown>>;
    };
  };
  assert.equal((await dagJson(['plan', 'dag', '--output', 'json'])).total_tasks, 4);
  const firmvsDag = await dagJson(['plan', 'dag', '--workspace', 'firmvs', '--output', 'json']);
  assert.equal(firmvsDag.total_tasks, 2);
  assert.deepEqual(firmvsDag.levels, [[firmvsA], [firmvsB]]);
  assert.ok(firmvsDag.nodes.every((node) => node.workspace_id === 'firmvs'));
  const firmvsChild = firmvsDag.nodes.find((node) => node.task_id === firmvsB);
  assert.deepEqual(firmvsChild?.blocked_by, [firmvsA]);
  assert.equal(firmvsChild?.level, 1);

  const dialogixText = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'dialogix'], dialogixText.io), 0, dialogixText.output().stderr);
  assert.ok(dialogixText.output().stdout.includes(dialogixC));
  assert.ok(dialogixText.output().stdout.includes(dialogixD));
  assert.ok(!dialogixText.output().stdout.includes(firmvsA));
  assert.ok(!dialogixText.output().stdout.includes(firmvsB));
  assert.match(dialogixText.output().stdout, /Total: 2 tarefas em 2 níveis/);

  const noMatch = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'mundo'], noMatch.io), 0, noMatch.output().stderr);
  assert.equal(noMatch.output().stdout, 'Nenhuma tarefa corresponde ao filtro.\nO plano DAG está vazio; nenhuma execução ou dispatch foi iniciado.\n');
  assert.deepEqual(await dagJson(['plan', 'dag', '--workspace', 'mundo', '--output', 'json']), { total_tasks: 0, level_count: 0, levels: [], nodes: [] });

  // A filtragem não escreve nem transiciona os envelopes persistidos.
  const persistedFirmvsB = JSON.parse(await readFile(join(root, '.gubern', 'plans', firmvsB + '.json'), 'utf8'));
  assert.equal(persistedFirmvsB.status, 'draft');
  assert.deepEqual(persistedFirmvsB.dependencies, [firmvsA]);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para plan dag/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'unconfigured'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'firmvs', '--status', 'draft'], badOption.io), 1);
  assert.match(badOption.output().stderr, /plan dag aceita somente --config, --output json e --workspace/);
  const badOutput = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'firmvs', '--output', 'yaml'], badOutput.io), 1);
  assert.match(badOutput.output().stderr, /plan dag aceita somente --output json/);

  // O grafo completo é validado antes do filtro: um ciclo fora do workspace
  // filtrado continua bloqueando a leitura filtrada.
  const dialogixCPath = join(root, '.gubern', 'plans', dialogixC + '.json');
  const dialogixCPlan = JSON.parse(await readFile(dialogixCPath, 'utf8')) as { dependencies: string[] };
  dialogixCPlan.dependencies = [dialogixD];
  await writeFile(dialogixCPath, JSON.stringify(dialogixCPlan, null, 2) + '\n', { mode: 0o600 });
  const cyclic = capture(root, env);
  assert.equal(await runCli(['plan', 'dag', '--workspace', 'firmvs'], cyclic.io), 1);
  assert.match(cyclic.output().stderr, /Ciclo detectado/);
});

test('plan risk diagnoses one persisted plan read-only and fails closed without creating state', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const ghostId = 'task_99999999-9999-4999-8999-999999999999';

  // Projeto vazio: plano ausente e Task ID inválido falham sem criar estado.
  const emptyAbsent = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', ghostId], emptyAbsent.io), 1);
  assert.equal(emptyAbsent.output().stdout, '');
  assert.match(emptyAbsent.output().stderr, /Plano não encontrado/);
  await assert.rejects(stat(join(root, '.gubern')));
  const emptyInvalid = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', 'not-a-task-id'], emptyInvalid.io), 1);
  assert.match(emptyInvalid.output().stderr, /Task ID inválido/);
  await assert.rejects(stat(join(root, '.gubern')));

  const create = async (args: string[]): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli(args, run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const parentId = await create([
    'plan', 'Risk parent task', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Parent ready',
  ]);
  const childId = await create([
    'plan', 'Risk child task', '--workspace', 'firmvs', '--risk', 'L4',
    '--accept', 'Child ready', '--depends-on', parentId,
  ]);

  const parentFile = join(root, '.gubern', 'plans', parentId + '.json');
  const childFile = join(root, '.gubern', 'plans', childId + '.json');
  const persistedBefore = new Map([
    [parentId, await readFile(parentFile, 'utf8')],
    [childId, await readFile(childFile, 'utf8')],
  ]);

  // Plano limpo (L1, sem dependências, sem deadline): zero honesto.
  const cleanJson = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', parentId, '--output', 'json'], cleanJson.io), 0, cleanJson.output().stderr);
  const clean = JSON.parse(cleanJson.output().stdout) as Record<string, any>;
  assert.equal(clean.task_id, parentId);
  assert.equal(clean.workspace_id, 'firmvs');
  assert.equal(clean.status, 'draft');
  assert.equal(clean.risk_level, 'L1');
  assert.deepEqual(clean.blocked_by, []);
  assert.equal(clean.deadline, null);
  assert.ok(Number.isFinite(Date.parse(clean.reference_at)));
  assert.deepEqual(clean.findings, []);
  assert.deepEqual(clean.counts, { total: 0, blocking: 0, warning: 0, by_code: {} });
  assert.equal(clean.cost_verification, 'unverified');
  assert.equal(clean.dispatch_authorized, false);

  // Filho L4 com teto declarado zero (padrão da criação), sem runtime_profile
  // e dependência ainda draft: três achados do conjunto fechado.
  const childJson = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId, '--output', 'json'], childJson.io), 0, childJson.output().stderr);
  const child = JSON.parse(childJson.output().stdout) as Record<string, any>;
  assert.deepEqual(child.findings.map((finding: any) => finding.code), [
    'dependency_not_completed',
    'high_risk_zero_budget_ceiling',
    'high_risk_without_runtime_profile',
  ]);
  assert.deepEqual(child.findings.map((finding: any) => finding.severity), ['blocking', 'blocking', 'warning']);
  assert.equal(child.findings[0].dependency_id, parentId);
  assert.equal(child.findings[0].dependency_status, 'draft');
  assert.equal(child.findings[1].max_estimated_cost, 0);
  assert.deepEqual(child.blocked_by, [parentId]);
  assert.deepEqual(child.counts, {
    total: 3,
    blocking: 2,
    warning: 1,
    by_code: {
      dependency_not_completed: 1,
      high_risk_zero_budget_ceiling: 1,
      high_risk_without_runtime_profile: 1,
    },
  });

  const childText = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId], childText.io), 0, childText.output().stderr);
  assert.equal(childText.output().stderr, '');
  assert.match(childText.output().stdout, /Análise de risco do plano \(somente leitura/);
  assert.match(childText.output().stdout, new RegExp('Tarefa: ' + childId.replace(/[-]/g, '\\-')));
  assert.match(childText.output().stdout, /Achados: 3 \(bloqueantes: 2, avisos: 1\)/);
  assert.match(childText.output().stdout, /\[blocking\] dependency_not_completed:/);
  assert.match(childText.output().stdout, /\[blocking\] high_risk_zero_budget_ceiling:/);
  assert.match(childText.output().stdout, /\[warning\] high_risk_without_runtime_profile:/);
  assert.match(childText.output().stdout, /não autorizam execução/);

  // Deadline vencido aparece como aviso; deadline futuro remove o achado.
  const childPlan = JSON.parse(await readFile(childFile, 'utf8')) as Record<string, unknown>;
  await writeFile(childFile, JSON.stringify({ ...childPlan, deadline: '2000-01-01T00:00:00.000Z' }, null, 2) + '\n', { mode: 0o600 });
  const overdueJson = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId, '--output', 'json'], overdueJson.io), 0, overdueJson.output().stderr);
  const overdue = JSON.parse(overdueJson.output().stdout) as Record<string, any>;
  assert.deepEqual(overdue.findings.map((finding: any) => finding.code).at(-1), 'deadline_overdue');
  assert.equal(overdue.counts.total, 4);
  assert.equal(overdue.counts.warning, 2);
  await writeFile(childFile, JSON.stringify({ ...childPlan, deadline: '2999-01-01T00:00:00.000Z' }, null, 2) + '\n', { mode: 0o600 });
  const futureJson = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId, '--output', 'json'], futureJson.io), 0, futureJson.output().stderr);
  const future = JSON.parse(futureJson.output().stdout) as Record<string, any>;
  assert.equal(future.counts.total, 3);
  assert.ok(!future.findings.some((finding: any) => finding.code === 'deadline_overdue'));
  // Restaura os persistidos byte-idênticos ao estado anterior aos diagnósticos.
  await writeFile(childFile, persistedBefore.get(childId)!, { mode: 0o600 });

  const badOption = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId, '--workspace', 'firmvs'], badOption.io), 1);
  assert.match(badOption.output().stderr, /plan risk aceita somente --config e --output json/);
  const badOutput = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId, '--output', 'yaml'], badOutput.io), 1);
  assert.match(badOutput.output().stderr, /plan risk aceita somente --output json/);
  const repeatedOutput = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId, '--output', 'json', '--output', 'json'], repeatedOutput.io), 1);
  assert.match(repeatedOutput.output().stderr, /só pode ser informada uma vez/);
  const absentWithState = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', ghostId], absentWithState.io), 1);
  assert.match(absentWithState.output().stderr, /Plano não encontrado/);

  // Nenhuma leitura de risco alterou os envelopes persistidos nem transicionou.
  for (const [id, content] of persistedBefore) {
    assert.equal(await readFile(join(root, '.gubern', 'plans', id + '.json'), 'utf8'), content);
  }

  // Envelope corrompido continua falhando fechado pela leitura validada completa.
  const parsedParent = JSON.parse(await readFile(parentFile, 'utf8')) as Record<string, unknown>;
  await writeFile(parentFile, JSON.stringify({ ...parsedParent, agent_hint: 'bypass' }, null, 2) + '\n', { mode: 0o600 });
  const corrupt = capture(root, env);
  assert.equal(await runCli(['plan', 'risk', childId], corrupt.io), 1);
  assert.match(corrupt.output().stderr, /campo desconhecido/);
});

test('task scheduler filters by workspace read-only and fails closed on invalid graphs outside the filter', async (t) => {
  const root = await setup(t);
  await mkdir(join(root, 'dialogix'));
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'), USER: 'test-user' };
  // Estado vazio filtrado e sem filtro são somente leitura e não criam .gubern.
  for (const args of [['task', 'scheduler'], ['task', 'scheduler', '--workspace', 'firmvs']]) {
    const empty = capture(root, env);
    assert.equal(await runCli(args, empty.io), 0, empty.output().stderr);
    assert.equal(empty.output().stdout, 'Fila vazia. Nenhuma tarefa está no estado queued.\nO scheduler local não inicia agentes nem executa comandos.\n');
    await assert.rejects(stat(join(root, '.gubern')));
  }

  // Registra dialogix/mundo no registry (o setup padrão só traz firmvs) para
  // o filtro por workspace, o sem casamento e o workspace não configurado.
  const registryWithOthers = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: [], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'mundo', display_name: 'Mundo', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_MUNDO',
        default_branch: 'main', context_sources: [], policy: 'mundo-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryWithOthers);

  const create = async (objective: string, workspace: string, dependsOn?: string): Promise<string> => {
    const run = capture(root, env);
    assert.equal(await runCli([
      'plan', objective, '--workspace', workspace, '--risk', 'L1', '--accept', 'Scheduler filter',
      ...(dependsOn ? ['--depends-on', dependsOn] : []),
    ], run.io), 0, run.output().stderr);
    const id = run.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
    assert.ok(id);
    return id;
  };
  const queueTask = async (taskId: string): Promise<void> => {
    const ready = capture(root, env);
    assert.equal(await runCli(['task', 'ready', taskId], ready.io), 0, ready.output().stderr);
    const queued = capture(root, env);
    assert.equal(await runCli(['task', 'queue', taskId], queued.io), 0, queued.output().stderr);
  };
  const firmvsA = await create('Firmvs scheduler root', 'firmvs');
  const firmvsB = await create('Firmvs scheduler child', 'firmvs', firmvsA);
  const dialogixC = await create('Dialogix scheduler root', 'dialogix');
  const dialogixD = await create('Dialogix scheduler child', 'dialogix', dialogixC);
  for (const taskId of [firmvsA, firmvsB, dialogixC, dialogixD]) await queueTask(taskId);

  const unfiltered = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler'], unfiltered.io), 0, unfiltered.output().stderr);
  assert.equal(unfiltered.output().stderr, '');
  for (const taskId of [firmvsA, firmvsB, dialogixC, dialogixD]) {
    assert.ok(unfiltered.output().stdout.includes(taskId), 'unfiltered includes ' + taskId);
  }
  assert.match(unfiltered.output().stdout, /Fila local: 4 tarefa\(s\), 2 elegível\(is\), 2 bloqueada\(s\)\./);
  assert.match(unfiltered.output().stdout, /nenhum worker foi iniciado/);

  const firmvsOnly = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'firmvs'], firmvsOnly.io), 0, firmvsOnly.output().stderr);
  const firmvsOut = firmvsOnly.output().stdout;
  assert.ok(firmvsOut.includes(firmvsA));
  assert.ok(firmvsOut.includes(firmvsB));
  assert.ok(!firmvsOut.includes(dialogixC));
  assert.ok(!firmvsOut.includes(dialogixD));
  assert.match(firmvsOut, /Fila local: 2 tarefa\(s\), 1 elegível\(is\), 1 bloqueada\(s\)\./);
  assert.ok(firmvsOut.includes(firmvsA), 'blocked child names its blocker');

  const noMatch = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'mundo'], noMatch.io), 0, noMatch.output().stderr);
  assert.equal(noMatch.output().stdout, 'Nenhuma tarefa na fila corresponde ao filtro.\nO scheduler local não inicia agentes nem executa comandos.\n');

  // A filtragem não escreve nem transiciona os envelopes persistidos.
  const persistedFirmvsB = JSON.parse(await readFile(join(root, '.gubern', 'plans', firmvsB + '.json'), 'utf8'));
  assert.equal(persistedFirmvsB.status, 'queued');
  assert.deepEqual(persistedFirmvsB.dependencies, [firmvsA]);

  const badWorkspace = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'Firmvs'], badWorkspace.io), 1);
  assert.match(badWorkspace.output().stderr, /--workspace inválido para task scheduler/);
  const unknownWorkspace = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'unconfigured'], unknownWorkspace.io), 1);
  assert.match(unknownWorkspace.output().stderr, /Workspace não consta no registry configurado/);
  const repeated = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'firmvs', '--workspace', 'firmvs'], repeated.io), 1);
  assert.match(repeated.output().stderr, /só pode ser informada uma vez/);
  const badOption = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'firmvs', '--status', 'queued'], badOption.io), 1);
  assert.match(badOption.output().stderr, /task scheduler aceita somente --config, --workspace e --output json/);

  // A fila é derivada da lista completa validada: um ciclo fora do workspace
  // filtrado continua bloqueando a leitura filtrada.
  const dialogixCPath = join(root, '.gubern', 'plans', dialogixC + '.json');
  const dialogixCPlan = JSON.parse(await readFile(dialogixCPath, 'utf8')) as { dependencies: string[] };
  dialogixCPlan.dependencies = [dialogixD];
  await writeFile(dialogixCPath, JSON.stringify(dialogixCPlan, null, 2) + '\n', { mode: 0o600 });
  const cyclic = capture(root, env);
  assert.equal(await runCli(['task', 'scheduler', '--workspace', 'firmvs'], cyclic.io), 1);
  assert.match(cyclic.output().stderr, /Ciclo detectado/);
});

test('plan reads fail closed on corrupted envelopes and recover after manual correction', async (t) => {
  const root = await setup(t);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), USER: 'test-user' };
  const created = capture(root, env);
  assert.equal(await runCli([
    'plan', 'Corruptible envelope', '--workspace', 'firmvs', '--risk', 'L2', '--accept', 'Corruption is rejected',
  ], created.io), 0);
  const taskId = created.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const planFile = join(root, '.gubern', 'plans', taskId + '.json');
  const mutate = async (change: (plan: Record<string, unknown>) => void) => {
    const parsed = JSON.parse(await readFile(planFile, 'utf8')) as Record<string, unknown>;
    change(parsed);
    await writeFile(planFile, JSON.stringify(parsed, null, 2) + '\n', { mode: 0o600 });
  };
  await mutate((plan) => { plan.agent_hint = 'bypass'; });
  const unknownField = capture(root, env);
  assert.equal(await runCli(['plan', 'show', taskId!], unknownField.io), 1);
  assert.match(unknownField.output().stderr, /campo desconhecido/);
  const unknownList = capture(root, env);
  assert.equal(await runCli(['plan', 'list'], unknownList.io), 1);
  assert.match(unknownList.output().stderr, /campo desconhecido/);
  await mutate((plan) => { delete plan.agent_hint; plan.status = 'approved'; });
  const legacyStatus = capture(root, env);
  assert.equal(await runCli(['plan', 'show', taskId!], legacyStatus.io), 1);
  assert.match(legacyStatus.output().stderr, /identidade, estado ou dependências/);
  await mutate((plan) => {
    plan.status = 'draft';
    plan.budget = { ...(plan.budget as Record<string, unknown>), max_estimated_cost: -5 };
  });
  const badBudget = capture(root, env);
  assert.equal(await runCli(['plan', 'list'], badBudget.io), 1);
  assert.match(badBudget.output().stderr, /max_estimated_cost/);
  await mutate((plan) => { (plan.budget as Record<string, unknown>).max_estimated_cost = 0; });
  const recovered = capture(root, env);
  assert.equal(await runCli(['plan', 'list'], recovered.io), 0);
  assert.ok(recovered.output().stdout.includes(taskId!));
});

test('readonly diagnostics --output json projects empty state and fails closed on invalid output (front 75)', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot };
  const jsonCases: Array<{ args: string[]; check: (value: Record<string, unknown>) => void }> = [
    {
      args: ['workspace', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, {
        workspaces: [{ id: 'firmvs', status: 'ready', authority_domain: 'product_workspace' }],
        read_only: true,
      }),
    },
    {
      args: ['workspace', 'validate', 'firmvs', '--output', 'json'],
      check: (value) => assert.deepEqual(value, {
        workspace_id: 'firmvs',
        checks: {
          workspace: 'ok', root: 'ok', git_repository: 'ok', default_branch: 'ok', state_ignore: 'not-required',
        },
        read_only: true,
      }),
    },
    {
      args: ['ledger', 'verify', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { event_count: 0, head_hash: null, read_only: true }),
    },
    {
      args: ['recovery', 'plan', '--output', 'json'],
      check: (value) => assert.deepEqual(value, {
        state_present: false, pending_total: 0, pending: [], locks_total: 0, locks: [], read_only: true,
      }),
    },
    {
      args: ['runner', 'runs', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { runs: [], matching: 0, read_only: true }),
    },
    {
      args: ['runner', 'profiles', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { profiles: [], read_only: true }),
    },
    {
      args: ['gate', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { gates: [], read_only: true }),
    },
    {
      args: ['gate', 'checks', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { checks: [], matching: 0, read_only: true }),
    },
    {
      args: ['review', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { reviewers: [], read_only: true }),
    },
    {
      args: ['review', 'history', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { reviews: [], matching: 0, read_only: true }),
    },
    {
      args: ['skill', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { skills: [], read_only: true }),
    },
    {
      args: ['skill', 'validate', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { entries: 0, read_only: true }),
    },
    {
      args: ['runtime', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { sessions: [], matching: 0, read_only: true }),
    },
    {
      args: ['runtime', 'supervisor', 'status', '--output', 'json'],
      check: (value) => {
        assert.equal(value.read_only, true);
        assert.equal(value.running, false);
        assert.equal(value.pid, null);
        assert.equal(value.tick_count, 0);
      },
    },
    {
      args: ['task', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { tasks: [], read_only: true }),
    },
    {
      args: ['task', 'scheduler', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { queue: [], eligible: 0, blocked: 0, read_only: true }),
    },
    {
      args: ['worktree', 'list', '--output', 'json'],
      check: (value) => assert.deepEqual(value, { worktrees: [], read_only: true }),
    },
  ];
  for (const { args, check } of jsonCases) {
    const result = capture(root, env);
    assert.equal(await runCli(args, result.io), 0, args.join(' ') + ': ' + result.output().stderr);
    assert.equal(result.output().stderr, '');
    check(JSON.parse(result.output().stdout) as Record<string, unknown>);
  }
  // Texto padrão inalterado nos mesmos comandos sem `--output`.
  const text = capture(root, env);
  assert.equal(await runCli(['ledger', 'verify'], text.io), 0);
  assert.equal(text.output().stdout, 'Integridade OK: 0 evento(s) verificado(s).\nHash atual: ledger vazio\n');
  const textList = capture(root, env);
  assert.equal(await runCli(['workspace', 'list'], textList.io), 0);
  assert.equal(textList.output().stdout,
    'WORKSPACE      STATUS            AUTHORITY\nfirmvs         ready             product_workspace\n');
  // Valor diferente de json falha fechado, sem stdout, em cada comando do grupo.
  for (const { args } of [...jsonCases,
    { args: ['runner', 'doctor', '--output', 'json'] },
    { args: ['route', 'list', '--output', 'json'] },
    { args: ['route', 'validate', '--output', 'json'] },
  ]) {
    const bad = capture(root, env);
    const badArgs = args.map((arg, index) => (index === args.length - 1 && arg === 'json' ? 'yaml' : arg));
    assert.equal(await runCli(badArgs, bad.io), 1, badArgs.join(' '));
    assert.equal(bad.output().stdout, '');
    assert.match(bad.output().stderr, /--output json/);
  }
  // Nenhum comando somente leitura criou estado.
  assert.equal((await readdir(root)).includes('.gubern'), false);
});

test('readonly diagnostics --output json projects populated records without new fields (front 75)', async (t) => {
  const root = await setup(t);
  const workspaceRoot = join(root, 'firmvs');
  await initializeGitRepository(workspaceRoot);
  const env = { GUBERN_WORKSPACE_FIRMVS: workspaceRoot, USER: 'test-user' };
  await writeFile(join(root, 'config', 'model-routing.yaml'), [
    'version: 1',
    'routes:',
    '  architecture-planning:',
    '    capability: high_reasoning',
    '    candidates: []',
    '    require_independent_review: true',
    '  complex-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-complex]',
    '    require_independent_review: true',
    '  routine-engineering:',
    '    capability: coding_and_tool_use',
    '    candidates: [adapter-a, adapter-b]',
    '  tests-and-documentation:',
    '    capability: coding_and_validation',
    '    candidates: []',
    '  independent-review:',
    '    capability: code_review_and_security_analysis',
    '    candidates: []',
    '    require_different_runtime_or_model: true',
    'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled',
    '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data',
    '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials',
    '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason',
    '',
  ].join('\n'));
  const created = capture(root, env);
  assert.equal(await runCli([
    'plan', 'JSON projection check', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Projection is stable',
  ], created.io), 0);
  const taskId = created.output().stdout.match(/Plano criado: (task_[a-f0-9-]+)/)?.[1];
  assert.ok(taskId);
  const state = join(root, '.gubern');
  const started = '2026-12-16T12:00:00.000Z';
  const jsonDir = async (name: string) => { const path = join(state, name); await mkdir(path, { recursive: true, mode: 0o700 }); return path; };
  const put = async (directory: string, id: string, value: unknown) =>
    writeFile(join(directory, id + '.json'), JSON.stringify(value), { mode: 0o600 });
  const sessionA = '11111111-1111-4111-8111-111111111111';
  const sessionB = '22222222-2222-4222-8222-222222222222';
  const runtimeDir = await jsonDir('runtime-sessions');
  const usage = { input_tokens: 10, output_tokens: 20, estimated_cost: 0.25, currency: 'USD', runtime_seconds: 3 };
  for (const [id, withUsage] of [[sessionA, true], [sessionB, false]] as const) {
    await put(runtimeDir, id, {
      schema_version: 1, protocol: 'gubern.runtime.v1', session_id: id, task_id: taskId,
      workspace_id: 'firmvs', profile_id: 'worker', command_sha256: 'a'.repeat(64),
      status: 'succeeded', started_at: started, ...(withUsage ? usage : {}),
    });
  }
  const runA = '41111111-1111-4111-8111-111111111111';
  await put(await jsonDir('runs'), runA, {
    schema_version: 1, run_id: runA, task_id: taskId, workspace_id: 'firmvs', profile_id: 'checks',
    command_sha256: 'b'.repeat(64), status: 'completed', started_at: started,
    // Frente 81: formato terminal do writer, com todos os campos de resultado.
    finished_at: started, duration_ms: 1, exit_code: 0, signal: null, stdout_bytes: 0, stderr_bytes: 0,
  });
  const gateA = '51111111-1111-4111-8111-111111111111';
  await put(await jsonDir('gate-checks'), gateA, {
    schema_version: 1, check_id: gateA, task_id: taskId, workspace_id: 'firmvs', status: 'passed',
    started_at: started, finished_at: started,
    gates: [{
      gate_id: 'tests', profile_id: 'tests', required: true, status: 'completed',
      command_sha256: 'a'.repeat(64), duration_ms: 1, exit_code: 0, signal: null,
      stdout_bytes: 0, stderr_bytes: 0,
    }],
  });
  const reviewA = '61111111-1111-4111-8111-111111111111';
  await put(await jsonDir('reviews'), reviewA, {
    schema_version: 1, protocol: 'gubern.review.v1', review_id: reviewA, task_id: taskId, workspace_id: 'firmvs',
    report_id: '71111111-1111-4111-8111-111111111111', reviewer_id: 'reviewer', profile_id: 'worker',
    command_sha256: 'c'.repeat(64), status: 'completed', runner_status: 'completed',
    exit_code: 0, duration_ms: 1, started_at: started, finished_at: started, findings: [],
  });
  const readJson = async (args: string[]) => {
    const result = capture(root, env);
    assert.equal(await runCli(args, result.io), 0, args.join(' ') + ': ' + result.output().stderr);
    assert.equal(result.output().stderr, '');
    return JSON.parse(result.output().stdout) as Record<string, any>;
  };
  const tasks = await readJson(['task', 'list', '--output', 'json']);
  assert.deepEqual(tasks.tasks, [{
    task_id: taskId, workspace_id: 'firmvs', status: 'draft', dependencies_count: 0,
  }]);
  assert.equal(tasks.read_only, true);
  const sessions = await readJson(['runtime', 'list', '--output', 'json']);
  assert.equal(sessions.matching, 2);
  assert.equal(sessions.read_only, true);
  const byId = new Map<string, any>(sessions.sessions.map((session: any) => [session.session_id, session] as [string, any]));
  assert.deepEqual(byId.get(sessionA).worker_reported_usage, usage);
  assert.equal('worker_reported_usage' in byId.get(sessionB), false);
  assert.deepEqual(Object.keys(byId.get(sessionA)).sort(),
    ['session_id', 'started_at', 'status', 'task_id', 'worker_reported_usage', 'workspace_id']);
  const runs = await readJson(['runner', 'runs', '--output', 'json']);
  assert.deepEqual(runs.runs, [{
    run_id: runA, task_id: taskId, workspace_id: 'firmvs', profile_id: 'checks',
    status: 'completed', started_at: started,
  }]);
  const checks = await readJson(['gate', 'checks', '--output', 'json']);
  assert.deepEqual(checks.checks, [{
    check_id: gateA, task_id: taskId, workspace_id: 'firmvs', status: 'passed', started_at: started,
  }]);
  const reviews = await readJson(['review', 'history', '--output', 'json']);
  assert.deepEqual(reviews.reviews, [{
    review_id: reviewA, task_id: taskId, workspace_id: 'firmvs', reviewer_id: 'reviewer',
    status: 'completed', started_at: started,
  }]);
  const routes = await readJson(['route', 'list', '--output', 'json']);
  assert.ok(Array.isArray(routes.profiles) && routes.profiles.length > 0);
  for (const row of routes.profiles) {
    assert.deepEqual(Object.keys(row), ['profile', 'capability', 'candidates', 'review']);
    assert.equal(typeof row.candidates, 'number');
  }
  const validated = await readJson(['route', 'validate', '--output', 'json']);
  assert.equal(validated.profiles, routes.profiles.length);
  assert.equal(validated.candidates, routes.profiles.reduce((total: number, row: any) => total + row.candidates, 0));
  assert.equal(validated.read_only, true);
  // `runner doctor` projeta o probe; neste host o probe real pode estar
  // indisponível e o comando falha fechado sem stdout — comportamento honesto.
  const doctor = capture(root, env);
  const doctorCode = await runCli(['runner', 'doctor', '--output', 'json'], doctor.io);
  if (doctorCode === 0) {
    const probe = JSON.parse(doctor.output().stdout) as Record<string, unknown>;
    assert.equal(probe.available, true);
    assert.equal(typeof probe.detail, 'string');
    assert.equal(probe.read_only, true);
  } else {
    assert.equal(doctor.output().stdout, '');
    assert.match(doctor.output().stderr, /^Erro: /);
  }
});
