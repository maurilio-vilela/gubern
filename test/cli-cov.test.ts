import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { saveGateCheckRecord, type GateCheckRecord } from '../src/gate-registry.js';
import { createRunnerRunId, saveRunnerRunRecord } from '../src/sandbox-runner.js';
import { computeSkillDigest } from '../src/skill-integrity.js';
import { resolveLogicalRoute } from '../src/route-resolution.js';
import { buildRouteBudgetReservation, reserveRouteBudget } from '../src/route-budget-reservation.js';
import { DurableAgentRoster } from '../src/agent-roster.js';
import { AgentMemory } from '../src/agent-memory.js';
import { PROPOSAL_FILE } from '../src/delegation-proposals.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';
import { cli, profile, project } from './fixtures/agent-project.js';

// AUTO-23 (GUB-017, C8-INV nº 3): ramos de despacho/erro de src/cli.ts pinados
// por invocação direta de runCli, sem subprocesso (as suítes de conformidade
// C7-19/C7-31 pinam HELP/saídas via subprocesso, não instrumentado). Medição
// da união direta (42 suítes runCli + suítes via fixture agent-project):
// cli.js 90,17% de linhas antes desta suíte. SOMENTE TESTES, nenhum src/
// tocado; nenhum fail-open provado — cada guarda devolveu o erro estável PT
// já contratado, só não exercitado por invocação direta.
//
// Resíduos honestos (não pinados aqui, com motivo):
// - JS 593-594 (configuração mudou durante a leitura) e 684-685 (raiz do
//   state_dir inalcançável): corridas sem ponto de sincronia observável.
// - JS 939-940 (doctor com >30 registros não finais) e 988-990 já pinado o
//   ramo sem estado; o ramo >30 exige 31 registros de recuperação.
// - JS 2071-2163 (corpo do `runner run`), 2303-2377 (corpo do `gate check`),
//   2472-2500 (taskRuntimeRecords), 2648-2794 (corpo do `review run`):
//   executam comando real em sandbox (probe bwrap/prlimit + worker); a
//   disciplina desta frente é invocação direta sem subprocesso/sandbox real.
//   As guardas pré-execução desses comandos estão pinadas abaixo.
// - JS 3265-3266 (buildRouteBudgetReservation no reserve): o builder só
//   falha com resolução já recusada antes, pelo mesmo contrato.
// - JS 4429-4446/4477-4480 (persistência do request-plan): exigem fluxo
//   bridge completo até a transformação em plano; as guardas de opção do
//   comando estão pinadas.
// - JS 5177-5252 (waitForSupervisorReady/delegateSupervisorAutoRetry):
//   spawn do supervisor destacado a partir de process.argv[1]; invocação
//   direta lançaria o próprio processo de teste como supervisor.
// - JS 5696-5739 (status do supervisor em execução/com ticks): só o ramo
//   "não em execução" é pinado; estado vivo exige supervisor real.
// - JS 6817-6818 (guarda de invocação como script): inalcançável sem
//   subprocesso, por desenho desta frente.
// - Partes `producer=`/`request=`/`record=` das linhas de achado da
//   coerência (JS 1863-1872): exigem achados bridge/agent específicos;
//   workspace/task/reservation/event estão pinados.

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (v: string) => { stdout += v; }, stderr: (v: string) => { stderr += v; } },
    out: () => ({ stdout, stderr }),
  };
}

async function run(root: string, env: NodeJS.ProcessEnv, argv: string[], adapter?: () => RuntimeAdapter) {
  const c = capture(root, env);
  const code = adapter ? await runCli(argv, c.io, adapter) : await runCli(argv, c.io);
  return { code, ...c.out() };
}

const TASK = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const UUID_A = '61111111-1111-4111-8111-111111111111';
const UUID_B = '62222222-2222-4222-8222-222222222222';
const SHA = 'a'.repeat(64);
const OWNER = { type: 'owner', id: 'owner-user' } as const;

const registryYaml = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [{
    id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
    default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'cli-cov-test', authority_domain: 'product_workspace', enabled: true,
  }],
});

/** Projeto inicializado via CLI (init) com registry de um workspace; estado em .gubern/. */
async function initProject(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'firmvs'), { recursive: true });
  const init = await run(root, {}, ['init']);
  assert.equal(init.code, 0, init.stderr);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryYaml);
  return { root, env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') }, state: join(root, '.gubern') };
}

// AUTO-49 (C9-INV nº 3, método C9-22/AUTO-34 adaptado a mutação sequencial):
// diagnóstico medido — project() ≈204ms medianos (git+arquivos ≈20ms;
// plan/ready/queue ≈23-29ms cada; worktree create ≈54ms) ×10 chamadas
// ≈2,0s dos ~3,2s do arquivo (14 testes, somatório dos durações ≈3,0s);
// initProject ≈10ms, intocado. Os dez usos de project() são estritamente
// sequenciais (conferidos um a um: plan-file-guards usa cada fixture e
// descarta antes do próximo; worktree-mismatch só usa fx2 depois de
// terminar fx; os demais usam um único fx), então um único template
// construído via project() real + snapshot cp serve a todos: cada chamada
// restaura os bytes pristinos NO MESMO root (rm+cp ≈20-40ms), o que mantém
// válidos os caminhos absolutos embutidos (metadados .git/worktrees, plano,
// worktree gerenciado) — sonda prévia: sha256 de toda a árvore idêntico
// antes/depois do restore, modos preservados (plano 0600, estado 0700) e
// worktree create verde pós-restore. Nenhuma asserção muda; os caminhos
// felizes de setup seguem executados na construção do template.
let sharedTemplate: { fixture: Awaited<ReturnType<typeof project>>; snapshot: string } | undefined;

after(async () => {
  if (!sharedTemplate) return;
  await rm(sharedTemplate.fixture.root, { recursive: true, force: true });
  await rm(sharedTemplate.snapshot, { recursive: true, force: true });
});

async function sharedProject() {
  sharedTemplate ??= await (async () => {
    const fixture = await project({ after: () => undefined } as unknown as test.TestContext);
    const snapshot = fixture.root + '-snapshot';
    await cp(fixture.root, snapshot, { recursive: true });
    return { fixture, snapshot };
  })();
  await rm(sharedTemplate.fixture.root, { recursive: true, force: true });
  await cp(sharedTemplate.snapshot, sharedTemplate.fixture.root, { recursive: true });
  return sharedTemplate.fixture;
}

async function planFile(state: string, taskId: string, overrides: Record<string, unknown> = {}) {
  await mkdir(join(state, 'plans'), { recursive: true, mode: 0o700 });
  const plan = {
    task_id: taskId, workspace_id: 'firmvs', objective: 'cli cov fixture', status: 'draft',
    dependencies: [], context_refs: [], constraints: [], acceptance_criteria: ['x'], risk_level: 'L1',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600 },
    created_at: '2026-12-15T10:00:00.000Z', ...overrides,
  };
  const path = join(state, 'plans', taskId + '.json');
  await writeFile(path, JSON.stringify(plan) + '\n', { mode: 0o600 });
  return { plan, path };
}

test('AUTO-23: bridge subcommand guards fail closed on options/arguments before any state', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-bridge-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const cases: ReadonlyArray<readonly [string[], RegExp]> = [
    [['bridge', 'brief'], /Uso inválido\. Execute gubern bridge brief/],
    [['bridge', 'brief', 'firmvs', '--bogus', 'x'], /Opção desconhecida: --bogus/],
    [['bridge', 'brief', 'firmvs', '--workspace', 'consumer', '--title', 'x'], /bridge brief aceita somente/],
    [['bridge', 'brief', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge brief aceita somente --output json/],
    [['bridge', 'brief', 'firmvs'], /Informe --workspace/],
    [['bridge', 'brief', 'firmvs', '--workspace', 'BAD!'], /--workspace inválido para bridge brief/],
    [['bridge', 'brief', 'BAD!', '--workspace', 'consumer'], /Workspace produtor inválido para bridge brief/],
    [['bridge', 'brief', 'firmvs', '--workspace', 'consumer', '--clock-tolerance-seconds', 'abc'], /--clock-tolerance-seconds precisa ser numérico/],
    [['bridge', 'brief', 'firmvs', '--workspace', 'consumer', '--clock-tolerance-seconds', '-1'], /--clock-tolerance-seconds precisa ser um inteiro entre 0 e/],
    [['bridge', 'request'], /Uso inválido\. Execute gubern bridge request/],
    [['bridge', 'request', 'firmvs', '--workspace', 'consumer', '--title', 'Titulo', '--output', 'yaml'], /bridge request aceita somente --output json/],
    [['bridge', 'request', 'firmvs', '--title', 'Titulo'], /Informe --workspace/],
    [['bridge', 'request', 'firmvs', '--workspace', 'BAD!', '--title', 'Titulo'], /--workspace inválido para bridge request/],
    [['bridge', 'request', 'BAD!', '--workspace', 'consumer', '--title', 'Titulo'], /Workspace produtor inválido para bridge request/],
    [['bridge', 'request', 'firmvs', '--workspace', 'consumer'], /Informe --title/],
    [['bridge', 'request', 'firmvs', '--workspace', 'consumer', '--title', 'Titulo', '--ttl-seconds', 'abc'], /--ttl-seconds deve ser um número inteiro/],
    [['bridge', 'request', 'firmvs', '--workspace', 'consumer', '--title', 'Titulo', '--ttl-seconds', '0'], /--ttl-seconds deve ser um número inteiro/],
    [['bridge', 'request', 'firmvs', '--workspace', 'firmvs', '--title', 'Titulo'], /Acesso ao Context Bridge negado/],
    [['bridge', 'requests', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge requests aceita somente --output json/],
    [['bridge', 'requests', 'firmvs'], /Informe --workspace/],
    [['bridge', 'requests', 'firmvs', '--workspace', 'BAD!'], /--workspace inválido para bridge requests/],
    [['bridge', 'requests', 'BAD!', '--workspace', 'consumer'], /Workspace produtor inválido para bridge requests/],
    [['bridge', 'requests', 'firmvs', '--workspace', 'firmvs'], /Acesso ao Context Bridge negado/],
    [['bridge', 'request-review', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge request-review aceita somente --output json/],
    [['bridge', 'request-review', 'firmvs', '--workspace', 'consumer'], /Informe --request/],
    [['bridge', 'request-review', 'firmvs', '--workspace', 'consumer', '--request', 'nope'], /--request inválido para bridge request-review/],
    [['bridge', 'request-review', 'firmvs', '--workspace', 'consumer', '--request', 'a'.repeat(64)], /Informe --decision/],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge request-plan aceita somente --output json/],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'BAD!'], /--workspace inválido para bridge request-plan/],
    [['bridge', 'request-plan', 'BAD!', '--workspace', 'consumer'], /Workspace produtor inválido para bridge request-plan/],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'consumer'], /Informe --request/],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'consumer', '--request', 'nope'], /--request inválido para bridge request-plan/],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'consumer', '--request', 'a'.repeat(64)], /Informe --risk/],
    [['bridge', 'request-plan', 'firmvs', '--workspace', 'consumer', '--request', 'a'.repeat(64), '--risk', 'L1'], /Informe ao menos um critério/],
    [['bridge', 'request-comment', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge request-comment aceita somente --output json/],
    [['bridge', 'request-comment', 'firmvs', '--workspace', 'consumer'], /Informe --request/],
    [['bridge', 'request-comment', 'firmvs', '--workspace', 'consumer', '--request', 'nope'], /--request inválido para bridge request-comment/],
    [['bridge', 'request-comment', 'firmvs', '--workspace', 'consumer', '--request', 'a'.repeat(64)], /Informe --comment/],
    [['bridge', 'request-comments', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge request-comments aceita somente --output json/],
    [['bridge', 'request-comments', 'firmvs', '--workspace', 'consumer', '--request', 'nope'], /--request inválido para bridge request-comments/],
    [['bridge', 'request-decision', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge request-decision aceita somente --output json/],
    [['bridge', 'request-decision', 'firmvs', '--workspace', 'consumer', '--request', 'nope'], /--request inválido para bridge request-decision/],
    [['bridge', 'request-decision', 'firmvs', '--workspace', 'firmvs', '--request', 'a'.repeat(64)], /Acesso ao Context Bridge negado/],
    [['bridge', 'request-plan-link', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge request-plan-link aceita somente --output json/],
    [['bridge', 'request-plan-link', 'firmvs', '--workspace', 'consumer', '--request', 'nope'], /--request inválido para bridge request-plan-link/],
    [['bridge', 'request-plan-link', 'firmvs', '--workspace', 'firmvs', '--request', 'a'.repeat(64)], /Acesso ao Context Bridge negado/],
    [['bridge', 'capabilities', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge capabilities aceita somente --output json/],
    [['bridge', 'metrics', 'firmvs', '--workspace', 'consumer', '--output', 'yaml'], /bridge metrics aceita somente --output json/],
    [['bridge', 'bogus', 'firmvs', '--workspace', 'consumer'], /Uso inválido\. Execute gubern bridge capabilities/],
    [['bridge', 'requests'], /Uso inválido\. Execute gubern bridge requests/],
    [['bridge', 'request-review'], /Uso inválido\. Execute gubern bridge request-review/],
    [['bridge', 'request-plan'], /Uso inválido\. Execute gubern bridge request-plan/],
    [['bridge', 'request-comment'], /Uso inválido\. Execute gubern bridge request-comment/],
    [['bridge', 'request-comments'], /Uso inválido\. Execute gubern bridge request-comments/],
    [['bridge', 'request-decision'], /Uso inválido\. Execute gubern bridge request-decision/],
    [['bridge', 'request-plan-link'], /Uso inválido\. Execute gubern bridge request-plan-link/],
    [['bridge', 'request-review', 'firmvs', '--workspace', 'BAD!'], /--workspace inválido para bridge request-review/],
    [['bridge', 'request-review', 'BAD!', '--workspace', 'consumer'], /Workspace produtor inválido para bridge request-review/],
    [['bridge', 'request-comment', 'firmvs', '--workspace', 'BAD!'], /--workspace inválido para bridge request-comment/],
    [['bridge', 'request-comment', 'BAD!', '--workspace', 'consumer'], /Workspace produtor inválido para bridge request-comment/],
    [['bridge', 'request-plan-link', 'firmvs', '--workspace', 'BAD!'], /--workspace inválido para bridge request-plan-link/],
    [['bridge', 'request-plan-link', 'BAD!', '--workspace', 'consumer'], /Workspace produtor inválido para bridge request-plan-link/],
  ];
  for (const [argv, pattern] of cases) {
    const r = await run(root, {}, argv);
    assert.equal(r.code, 1, argv.join(' ') + ' :: ' + r.stdout + r.stderr);
    assert.match(r.stderr, pattern, argv.join(' '));
    assert.equal(r.stdout, '', argv.join(' '));
  }
});

test('AUTO-23: usage and option guards of top-level commands fail closed', async (t) => {
  const { root, env } = await initProject(t);
  const cases: ReadonlyArray<readonly [string[], RegExp]> = [
    [['ledger', 'bogus'], /Uso inválido\. Execute gubern ledger list/],
    [['connector', 'bogus'], /Uso inválido\. Execute gubern connector list/],
    [['route', 'bogus'], /Uso inválido\. Execute gubern route list/],
    [['task', 'bogus', TASK], /Uso inválido\. Execute gubern task list/],
    [['task'], /Uso inválido\. Execute gubern task list/],
    [['worktree', 'bogus', TASK], /Uso inválido\. Execute gubern worktree create/],
    [['worktree'], /Uso inválido\. Execute gubern worktree create/],
    [['gate', 'bogus'], /Uso inválido\. Execute gubern gate list ou gate check/],
    [['review', 'bogus'], /Uso inválido\. Execute gubern review list/],
    [['skill', 'bogus'], /Uso inválido\. Execute gubern skill list/],
    [['report'], /Uso inválido\. Execute gubern report <task-id>/],
    [['integration', 'evaluate'], /Uso inválido\. Execute gubern integration evaluate/],
    [['runtime', 'supervisor', 'bogus'], /Uso inválido\. Execute gubern runtime supervisor start, stop ou status/],
    [['runtime', 'supervisor', 'start', '--interval-ms', 'abc'], /--interval-ms precisa de um inteiro/],
    [['runtime', 'supervisor', 'start', '--interval-ms', '5'], /--interval-ms precisa estar entre 10 e 3600000/],
    [['runtime', 'supervisor', 'status', '--interval-ms', '100'], /não é permitida em runtime supervisor status/],
    [['briefing', '--stale-after', '0'], /--stale-after precisa ser um inteiro entre 1 e 31536000/],
    [['briefing'], /briefing exige --stale-after/],
    [['briefing', '--stale-after', '60', '--workspace', 'BAD!'], /--workspace inválido para briefing/],
    [['briefing', '--stale-after', '60', '--workspace', 'nope'], /não consta no registry/],
    [['org-view', '--stale-after', '99999999999'], /--stale-after precisa ser um inteiro entre 1 e 31536000/],
    [['org-view', '--stale-after', '60', '--workspace', 'BAD!'], /--workspace inválido para org-view/],
    [['org-view', '--stale-after', '60', '--workspace', 'nope'], /não consta no registry/],
    [['org-view', '--stale-after', '60', '--output', 'yaml'], /org-view aceita somente --output json ou --output html/],
    [['org-view', '--stale-after', '60', '--output', 'html'], /exige --output-file/],
    [['status', '--stale-after', '60', '--workspace', 'nope'], /status aceita somente --config, --stale-after e --output json/],
    [['coherence', '--workspace', 'nope'], /não consta no registry/],
    [['alerts', '--stale-after', '0'], /--stale-after precisa ser um inteiro/],
    [['gate', 'checks', '--stale-after', '60'], /gate checks aceita somente/],
    [['gate', 'checks', '--status', 'bogus'], /--status inválido para gate checks/],
    [['gate', 'checks', '--limit', '0'], /--limit precisa ser inteiro entre 1 e 200/],
    [['review', 'history', '--workspace', 'BAD!'], /--workspace inválido para review history/],
    [['route', 'release'], /Uso inválido\. Execute gubern route release/],
    [['route', 'release', 'BAD!', '--task', TASK], /Perfil lógico inválido/],
    [['route', 'release', 'routine-engineering'], /route release exige --task/],
    [['route', 'release', 'routine-engineering', '--task', 'nope'], /Task ID inválido/],
    [['route', 'reserve', 'routine-engineering'], /route reserve exige --task/],
    [['ledger', 'freshness', '--stale-after', '60', '--workspace', 'BAD!'], /--workspace inválido para ledger freshness/],
  ];
  for (const [argv, pattern] of cases) {
    const r = await run(root, env, argv);
    assert.equal(r.code, 1, argv.join(' ') + ' :: ' + r.stdout + r.stderr);
    assert.match(r.stderr, pattern, argv.join(' '));
    assert.equal(r.stdout, '', argv.join(' '));
  }
  const sup = await run(root, env, ['runtime', 'supervisor', 'status']);
  assert.equal(sup.code, 0, sup.stderr);
  assert.match(sup.stdout, /Supervisor: não em execução/);

  // Stop sem estado local: diagnóstico honesto, sem criar .gubern/.
  const bare = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-sup-'));
  t.after(async () => rm(bare, { recursive: true, force: true }));
  await mkdir(join(bare, 'config'), { recursive: true });
  await writeFile(join(bare, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null }));
  await writeFile(join(bare, 'config', 'workspaces.yaml'), registryYaml);
  const stop = await run(bare, {}, ['runtime', 'supervisor', 'stop']);
  assert.equal(stop.code, 1, stop.stdout + stop.stderr);
  assert.match(stop.stderr, /Nenhum supervisor em execução para este estado/);
});

test('AUTO-23: state_dir at the project root is refused by both state guards', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-state-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'firmvs'), { recursive: true });
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.', default_workspace: null }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryYaml);
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const readOnly = await run(root, env, ['gate', 'list']);
  assert.equal(readOnly.code, 1, readOnly.stdout + readOnly.stderr);
  assert.match(readOnly.stderr, /state_dir deve ser um diretório dedicado/);
  const writing = await run(root, env, ['plan', 'Objetivo qualquer', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Critério']);
  assert.equal(writing.code, 1, writing.stdout + writing.stderr);
  assert.match(writing.stderr, /state_dir deve ser um diretório dedicado/);
});

test('AUTO-23: text projections pin source/alert/finding lines (briefing, org-view, coherence, doctor, recovery, inspect)', async (t) => {
  const { root, env, state } = await initProject(t);
  // Briefing: fonte sem escopo + alerta runner stale (task+age) + alerta de
  // delegação bloqueada (task+reason), todos em modo texto.
  const runId = createRunnerRunId();
  await saveRunnerRunRecord(state, {
    schema_version: 1, run_id: runId, task_id: TASK, workspace_id: 'firmvs', profile_id: 'p1',
    command_sha256: SHA, status: 'running', started_at: new Date(Date.now() - 7200_000).toISOString(),
  });
  const twoHoursAgo = new Date(Date.now() - 7200_000).toISOString();
  await appendLedgerEvent(state, {
    event_type: 'source.snapshot', source_system: 'probe-sys', source_event_id: 's1',
    source_observed_at: new Date(Date.now() - 60_000).toISOString(), connection_id: 'conn-1',
  });
  const { path: planPath } = await planFile(state, TASK, { status: 'queued', risk_level: 'L1', requested_by: 'agent:ceo' });
  void planPath;
  await appendLedgerEvent(state, {
    event_type: 'agent.delegation_dispatch_refused', workspace_id: 'firmvs', correlation_id: TASK,
    // AUTO-37: o escritor real grava como system/owner com proposal_id no formato prop-<hex>.
    actor_type: 'system', actor_id: 'gubern-delegation-supervisor',
    payload: { child_task_id: TASK, reason: 'risk_above_parent', proposal_id: 'prop-' + '0'.repeat(16) },
  });
  const briefing = await run(root, env, ['briefing', '--stale-after', '60']);
  assert.equal(briefing.code, 0, briefing.stderr);
  assert.match(briefing.stdout, /fonte unscoped:probe-sys:conn-1 status=fresh classe=clock_unverified desvio=-60s produtor=producer_unverified/);
  assert.match(briefing.stdout, /runner_run_stale workspace=firmvs task=task_11111111-1111-4111-8111-111111111111 age=7200s/);
  assert.match(briefing.stdout, /delegation_dispatch_blocked workspace=firmvs task=task_11111111-1111-4111-8111-111111111111 reason=risk_above_parent/);
  const org = await run(root, env, ['org-view', '--stale-after', '60']);
  assert.equal(org.code, 0, org.stderr);
  assert.match(org.stdout, /fonte sem-workspace probe-sys:conn-1 status=fresh/);

  // Coherence text: reserva órfã após apagar o plano (dois achados).
  const { root: root2, env: env2, state: state2 } = await initProject(t);
  const { path } = await planFile(state2, TASK_B, { risk_level: 'L2', budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 } });
  const plan = JSON.parse(await readFile(path, 'utf8')) as never;
  const route = { profile: 'routine-engineering', capability: 'coding_and_tool_use', candidates: ['adapter-a'] };
  const rec = buildRouteBudgetReservation({ resolution: resolveLogicalRoute({ route, task: plan }), reserved_at: '2026-12-16T01:30:00.000Z' });
  await reserveRouteBudget(state2, rec);
  await rm(path);
  const coherence = await run(root2, env2, ['coherence']);
  assert.equal(coherence.code, 0, coherence.stderr);
  assert.match(coherence.stdout, /route_reservation_missing_plan workspace=firmvs task=task_22222222-2222-4222-8222-222222222222 reservation=[0-9a-f]{64} sources=route_reservation,plan/);
  assert.match(coherence.stdout, /route_reservation_missing_ledger_event .* event=route\.budget_reserved sources=route_reservation,ledger/);
  assert.match(coherence.stdout, /Diagnóstico somente leitura/);

  // Doctor: raiz ausente vira path-not-found honesto (catch de workspaceStatus).
  const doctor = await run(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'missing-dir') }, ['doctor']);
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /path-not-found/);

  // Workspace inspect: raiz ausente/arquivo recusam; sucesso emite o fecho;
  // diretório de descoberta somente leitura cai no catch nomeado.
  const missing = await run(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'missing-dir') }, ['workspace', 'inspect', 'firmvs']);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /Diretório do workspace firmvs não encontrado/);
  const fileRoot = await run(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'gubern.yaml') }, ['workspace', 'inspect', 'firmvs']);
  assert.equal(fileRoot.code, 1);
  assert.match(fileRoot.stderr, /não é diretório/);
  const ok = await run(root, env, ['workspace', 'inspect', 'firmvs']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /Manifesto: \.gubern\/discovery\/firmvs-/);
  assert.match(ok.stdout, /Descoberta somente leitura/);
  const discovery = join(state, 'discovery');
  await chmod(discovery, 0o500);
  try {
    const blocked = await run(root, env, ['workspace', 'inspect', 'firmvs']);
    assert.equal(blocked.code, 1, blocked.stdout);
    // A mensagem do catch embute o erro do SO (com caminho) e o sanitizador
    // público a troca pelo genérico estável PT, sem vazar caminho/código.
    assert.match(blocked.stderr, /Não foi possível concluir o comando devido ao estado local/);
    assert.doesNotMatch(blocked.stderr, /EACCES|ENOENT|\/home\/|\/tmp\//);
  } finally {
    await chmod(discovery, 0o700);
  }
  void twoHoursAgo;
});

test('AUTO-23: recovery plan without state is honest; skill list text pins the table', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-rec-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryYaml);
  const recovery = await run(root, {}, ['recovery', 'plan']);
  assert.equal(recovery.code, 0, recovery.stderr);
  assert.match(recovery.stdout, /Nenhum estado local inicializado; nenhuma ação recomendada\./);

  const { root: root2, env, state } = await initProject(t);
  const skillDir = join(root2, 'firmvs', '.agents', 'skills', 'base-skill');
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), '# Base skill\n');
  const digest = await computeSkillDigest(skillDir);
  await writeFile(join(state, 'skills.yaml'), [
    'version: 1', 'skills:', '  - name: base-skill', '    workspace_id: firmvs', '    version: "1.2.3"',
    '    commit: null', '    sha256: ' + digest.sha256, '    license: MIT', '    source: local:reviewed',
    '    runtimes: [claude-code]', '    dependencies: []', '    conflicts: []', '    risk: low',
    '    scripts: false', '    status: pinned', '    approved_by: operator', '    approved_at: 2026-12-12T00:00:00Z', '',
  ].join('\n'), { mode: 0o600 });
  const list = await run(root2, env, ['skill', 'list']);
  assert.equal(list.code, 0, list.stderr);
  assert.match(list.stdout, /SKILL +WORKSPACE +STATUS +RISK +SCRIPTS\nbase-skill +firmvs +pinned +low +no\n/);
  assert.match(list.stdout, /Listagem exibe metadados; não instala, carrega ou executa skills\./);
});

test('AUTO-23: gate checks footer and history limit pins', async (t) => {
  const { root, env, state } = await initProject(t);
  const mk = (checkId: string): GateCheckRecord => ({
    schema_version: 1, check_id: checkId, task_id: TASK, workspace_id: 'firmvs',
    status: 'running', started_at: '2026-12-15T10:20:00.000Z', gates: [],
  });
  await saveGateCheckRecord(state, mk(UUID_A));
  await saveGateCheckRecord(state, mk(UUID_B));
  const r = await run(root, env, ['gate', 'checks', '--limit', '1']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Exibindo 1 de 2 checks correspondentes\./);
});

test('AUTO-23: plan file guards (missing, wide perms, corrupt) and save catch', async (t) => {
  const missing = await sharedProject();
  const notFound = await cli(missing.root, missing.env, ['worktree', 'create', 'task_99999999-9999-4999-8999-999999999999']);
  assert.equal(notFound.code, 1, notFound.stdout);
  assert.match(notFound.stderr, /Plano não encontrado/);

  const wide = await sharedProject();
  const planPath = join(wide.state, 'plans', wide.taskId + '.json');
  await chmod(planPath, 0o644);
  const widePerms = await cli(wide.root, wide.env, ['worktree', 'create', wide.taskId]);
  assert.equal(widePerms.code, 1, widePerms.stdout);
  assert.match(widePerms.stderr, /permissões amplas/);

  const corrupt = await sharedProject();
  await writeFile(join(corrupt.state, 'plans', corrupt.taskId + '.json'), 'not json\n', { mode: 0o600 });
  const bad = await cli(corrupt.root, corrupt.env, ['worktree', 'create', corrupt.taskId]);
  assert.equal(bad.code, 1, bad.stdout);
  assert.doesNotMatch(bad.stderr, /TypeError/);
  assert.match(bad.stderr, /inválid|JSON|plano/i);

  const locked = await sharedProject();
  const plansDir = join(locked.state, 'plans');
  await chmod(plansDir, 0o500);
  try {
    const save = await cli(locked.root, locked.env, ['plan', 'Novo plano qualquer', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Critério único']);
    assert.equal(save.code, 1, save.stdout);
    assert.match(save.stderr, /Não foi possível concluir o comando devido ao estado local/);
    assert.doesNotMatch(save.stderr, /EACCES|\/home\/|\/tmp\//);
  } finally {
    await chmod(plansDir, 0o700);
  }
});

test('AUTO-23: executor guards — not-queued, blocked-by-dependency, unauthorized profile/reviewer, missing worktree', async (t) => {
  const fx = await sharedProject();
  const draft = await cli(fx.root, fx.env, ['plan', 'Plano rascunho para guardas', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Critério', '--max-cost', '5', '--currency', 'USD']);
  assert.equal(draft.code, 0, draft.stderr);
  const draftId = /Plano criado: (task_[a-f0-9-]+)/.exec(draft.stdout)![1]!;

  const runtimeDraft = await cli(fx.root, fx.env, ['runtime', 'run', draftId, '--profile', 'local-v2']);
  assert.equal(runtimeDraft.code, 1);
  assert.match(runtimeDraft.stderr, /precisa estar queued antes de iniciar um runtime/);
  const gateDraft = await cli(fx.root, fx.env, ['gate', 'check', draftId]);
  assert.equal(gateDraft.code, 1);
  assert.match(gateDraft.stderr, /precisa estar queued antes de executar gates/);
  const reviewDraft = await cli(fx.root, fx.env, ['review', 'run', draftId, '--reviewer', 'ghost', '--report', UUID_A]);
  assert.equal(reviewDraft.code, 1);
  assert.match(reviewDraft.stderr, /precisa estar queued antes de iniciar a revisão/);
  const runnerDraft = await cli(fx.root, fx.env, ['runner', 'run', draftId, '--profile', 'local-v1']);
  assert.equal(runnerDraft.code, 1);
  assert.match(runnerDraft.stderr, /precisa estar queued/);

  await writeFile(join(fx.state, 'reviewers.yaml'), 'version: 1\nreviewers: []\n', { mode: 0o600 });
  const reviewGhost = await cli(fx.root, fx.env, ['review', 'run', fx.taskId, '--reviewer', 'ghost', '--report', UUID_A]);
  assert.equal(reviewGhost.code, 1);
  assert.match(reviewGhost.stderr, /Reviewer não autorizado para o workspace firmvs/);

  const runnerGhost = await cli(fx.root, fx.env, ['runner', 'run', fx.taskId, '--profile', 'ghost-profile']);
  assert.equal(runnerGhost.code, 1);
  assert.match(runnerGhost.stderr, /Perfil runner não autorizado: ghost-profile/);

  // Tarefa queued sem worktree gerenciado: runtime recusa antes do probe.
  const noWt = await cli(fx.root, fx.env, ['plan', 'Plano sem worktree', '--workspace', 'firmvs', '--risk', 'L1', '--accept', 'Critério', '--max-cost', '5', '--currency', 'USD']);
  const noWtId = /Plano criado: (task_[a-f0-9-]+)/.exec(noWt.stdout)![1]!;
  for (const argv of [['task', 'ready', noWtId], ['task', 'queue', noWtId]] as const) {
    const r = await cli(fx.root, fx.env, [...argv]);
    assert.equal(r.code, 0, r.stderr);
  }
  const runtimeNoWt = await cli(fx.root, fx.env, ['runtime', 'run', noWtId, '--profile', 'local-v2']);
  assert.equal(runtimeNoWt.code, 1);
  assert.match(runtimeNoWt.stderr, /Worktree gerenciado não encontrado\. Execute gubern worktree create/);

  // Gate apontando perfil inexistente recusa; depois, com perfil válido e
  // worktree substituído por arquivo, recusa por não-correspondência.
  const gatesPath = join(fx.state, 'gates.yaml');
  await writeFile(gatesPath, ['version: 1', 'gates:', '  - id: types', '    workspace_id: firmvs', '    profile_id: ghost-profile', '    required: true', ''].join('\n'), { mode: 0o600 });
  const gateProfile = await cli(fx.root, fx.env, ['gate', 'check', fx.taskId]);
  assert.equal(gateProfile.code, 1);
  assert.match(gateProfile.stderr, /referencia perfil runner não autorizado: ghost-profile/);
  await writeFile(gatesPath, ['version: 1', 'gates:', '  - id: types', '    workspace_id: firmvs', '    profile_id: local-v1', '    required: true', ''].join('\n'), { mode: 0o600 });
  const worktreeDir = join(fx.state, 'worktrees', 'firmvs', fx.taskId);
  await rm(worktreeDir, { recursive: true, force: true });
  await writeFile(worktreeDir, 'not a directory\n', { mode: 0o600 });
  const gateMismatch = await cli(fx.root, fx.env, ['gate', 'check', fx.taskId]);
  assert.equal(gateMismatch.code, 1);
  assert.match(gateMismatch.stderr, /não corresponde ao diretório gerenciado esperado; gates bloqueados/);

  // Dependência não satisfeita (adulteração do plano queued): os três
  // executores recusam e `task queue` projeta a espera em texto (JS 5943).
  const taskPath = join(fx.state, 'plans', fx.taskId + '.json');
  const plan = JSON.parse(await readFile(taskPath, 'utf8')) as { dependencies: string[] };
  plan.dependencies = [draftId];
  await writeFile(taskPath, JSON.stringify(plan) + '\n', { mode: 0o600 });
  for (const [argv, pattern] of [
    [['runtime', 'run', fx.taskId, '--profile', 'local-v2'], /Tarefa bloqueada por dependências/],
    [['gate', 'check', fx.taskId], /Tarefa bloqueada por dependências/],
    [['runner', 'run', fx.taskId, '--profile', 'local-v1'], /Tarefa bloqueada por dependências/],
  ] as const) {
    const r = await cli(fx.root, fx.env, [...argv]);
    assert.equal(r.code, 1, argv.join(' ') + ' :: ' + r.stdout + r.stderr);
    assert.match(r.stderr, pattern);
  }
  const queued = await cli(fx.root, fx.env, ['task', 'queue', fx.taskId]);
  assert.equal(queued.code, 0, queued.stderr);
  assert.match(queued.stdout, /Aguardando dependências: /);
});

test('AUTO-23: worktree mismatch and resolve-outside guards (runner, runtime, report, gate)', async (t) => {
  const fx = await sharedProject();
  const worktreeDir = join(fx.state, 'worktrees', 'firmvs', fx.taskId);
  await rm(worktreeDir, { recursive: true, force: true });
  await writeFile(worktreeDir, 'not a directory\n', { mode: 0o600 });
  const runner = await cli(fx.root, fx.env, ['runner', 'run', fx.taskId, '--profile', 'local-v1']);
  assert.equal(runner.code, 1);
  assert.match(runner.stderr, /não corresponde ao diretório gerenciado esperado; execução bloqueada/);
  const runtimeMismatch = await cli(fx.root, fx.env, ['runtime', 'run', fx.taskId, '--profile', 'local-v2']);
  assert.equal(runtimeMismatch.code, 1);
  assert.match(runtimeMismatch.stderr, /não corresponde ao diretório gerenciado esperado; runtime bloqueado/);

  const fx2 = await sharedProject();
  const stateRoot = fx2.state;
  const wsDir = join(stateRoot, 'worktrees', 'firmvs');
  const outside = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-outside-'));
  t.after(async () => rm(outside, { recursive: true, force: true }));
  await mkdir(join(outside, fx2.taskId), { recursive: true });
  await rm(wsDir, { recursive: true, force: true });
  await symlink(outside, wsDir, 'dir');
  const runtime = await cli(fx2.root, fx2.env, ['runtime', 'run', fx2.taskId, '--profile', 'local-v2']);
  assert.equal(runtime.code, 1, runtime.stdout);
  assert.match(runtime.stderr, /resolve para fora do estado local; runtime bloqueado/);
  const report = await cli(fx2.root, fx2.env, ['report', fx2.taskId]);
  assert.equal(report.code, 1, report.stdout);
  assert.match(report.stderr, /resolve para fora do estado local/);
  await writeFile(join(fx2.state, 'gates.yaml'), ['version: 1', 'gates:', '  - id: types', '    workspace_id: firmvs', '    profile_id: local-v1', '    required: true', ''].join('\n'), { mode: 0o600 });
  const gate = await cli(fx2.root, fx2.env, ['gate', 'check', fx2.taskId]);
  assert.equal(gate.code, 1, gate.stdout);
  assert.match(gate.stderr, /resolve para fora do estado local; gates bloqueados/);
});

test('AUTO-23: fake adapter streaming pins result projections; malformed proposals warn without changing outcome', async (t) => {
  const fx = await sharedProject();
  const roster = await DurableAgentRoster.open(fx.state);
  await roster.register(profile(), OWNER);
  const assigned = await cli(fx.root, fx.env, ['agent', 'assign', fx.taskId, 'ceo', '--as', 'owner-user']);
  assert.equal(assigned.code, 0, assigned.stderr);

  const sessionId = '00000000-0000-4000-8000-0000000000aa';
  const streaming = (sink: RuntimeStartOptions[], proposalFile?: string): (() => RuntimeAdapter) => () => ({
    start: async (options: RuntimeStartOptions) => {
      sink.push(options);
      if (proposalFile !== undefined) {
        await mkdir(join(options.worktree_path, '.gubern-proposals'), { recursive: true });
        await writeFile(join(options.worktree_path, PROPOSAL_FILE), proposalFile);
      }
      return { session_id: sessionId, task_id: options.task.task_id, replayed: false };
    },
    status: async () => ({ schema_version: 1, status: 'succeeded', duration_ms: 1, session_id: sessionId }),
    stream: async function* (handle: { task_id: string }) {
      yield { type: 'text_delta', text: 'olá ' };
      yield { type: 'tool', name: 'busca', status: 'ok' };
      yield {
        type: 'result',
        result: {
          task_id: handle.task_id, status: 'succeeded', summary: 'Feito.',
          files_changed: ['a.txt'], artifacts: [],
          checks: [{ status: 'passed' }, { status: 'failed' }], usage: {},
        },
      };
    },
  }) as unknown as RuntimeAdapter;

  const sink: RuntimeStartOptions[] = [];
  const c = capture(fx.root, fx.env);
  const code = await runCli(['runtime', 'run', fx.taskId, '--profile', 'local-v2-closed'], c.io, streaming(sink));
  const { stdout, stderr } = c.out();
  assert.equal(code, 0, stdout + stderr);
  assert.match(stdout, /olá /);
  assert.match(stderr, /\[tool\] busca — ok/);
  assert.match(stdout, /Resultado do agente: succeeded\nFeito\./);
  assert.match(stdout, /Arquivos informados: 1/);
  assert.match(stdout, /Checks reportados: 2 \| aprovados: 1/);

  const c2 = capture(fx.root, fx.env);
  const code2 = await runCli(['runtime', 'run', fx.taskId, '--profile', 'local-v2-closed'], c2.io, streaming([], 'não é json'));
  assert.equal(code2, 0, c2.out().stdout + c2.out().stderr);
  assert.match(c2.out().stderr, /Aviso: propostas de delegação não registradas/);
});

test('AUTO-23: CEO reply is recorded from the run result; unwritable conversation warns without changing outcome', async (t) => {
  const fx = await sharedProject();
  const roster = await DurableAgentRoster.open(fx.state);
  await roster.register(profile(), OWNER);
  await writeFile(join(fx.root, 'msg.md'), 'Qual deve ser o foco da semana?\n');
  const asked = await cli(fx.root, fx.env, ['ceo', 'ask', '--workspace', 'firmvs', '--file', 'msg.md', '--as', 'owner-user']);
  assert.equal(asked.code, 0, asked.stderr);
  const conversationId = /conversa (conv-[0-9a-f]{16})/.exec(asked.stdout)![1]!;
  const ceoTaskId = /Tarefa (task_[0-9a-f-]+)/.exec(asked.stdout)![1]!;
  assert.equal((await cli(fx.root, fx.env, ['worktree', 'create', ceoTaskId])).code, 0);

  const sessionId = '00000000-0000-4000-8000-0000000000bb';
  const fullFake = (): RuntimeAdapter => ({
    start: async (options: RuntimeStartOptions) => ({ session_id: sessionId, task_id: options.task.task_id, replayed: false }),
    status: async () => ({ schema_version: 1, status: 'succeeded', duration_ms: 1, session_id: sessionId }),
    stream: async function* (handle: { task_id: string }) {
      yield {
        type: 'result',
        result: { task_id: handle.task_id, status: 'succeeded', summary: 'Foco: estabilizar o faturamento.', checks: [], artifacts: [], usage: {} },
      };
    },
  }) as unknown as RuntimeAdapter;

  const ok = await cli(fx.root, fx.env, ['runtime', 'run', ceoTaskId, '--profile', 'local-v2'], fullFake);
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, new RegExp('Resposta gravada na conversa ' + conversationId));

  // Segunda tarefa na mesma conversa, com o diretório somente leitura: a
  // resposta não grava, o desfecho da execução não muda (catch de recordCeoReply).
  await writeFile(join(fx.root, 'msg2.md'), 'E depois disso?\n');
  const asked2 = await cli(fx.root, fx.env, ['ceo', 'ask', '--workspace', 'firmvs', '--file', 'msg2.md', '--conversation', conversationId, '--as', 'owner-user']);
  assert.equal(asked2.code, 0, asked2.stderr);
  const ceoTaskId2 = /Tarefa (task_[0-9a-f-]+)/.exec(asked2.stdout)![1]!;
  assert.equal((await cli(fx.root, fx.env, ['worktree', 'create', ceoTaskId2])).code, 0);
  const convDir = join(fx.state, 'conversations', conversationId);
  await chmod(convDir, 0o500);
  try {
    const blocked = await cli(fx.root, fx.env, ['runtime', 'run', ceoTaskId2, '--profile', 'local-v2'], fullFake);
    assert.equal(blocked.code, 0, blocked.stdout + blocked.stderr);
    assert.match(blocked.stderr, /Aviso: a resposta não foi gravada na conversa/);
  } finally {
    await chmod(convDir, 0o700);
  }
});

test('AUTO-23: agent memory notes enter the execution prompt (memory loop)', async (t) => {
  const fx = await sharedProject();
  const roster = await DurableAgentRoster.open(fx.state);
  await roster.register(profile(), OWNER);
  const assigned = await cli(fx.root, fx.env, ['agent', 'assign', fx.taskId, 'ceo', '--as', 'owner-user']);
  assert.equal(assigned.code, 0, assigned.stderr);
  const memory = await AgentMemory.open(fx.state);
  await memory.write(
    { type: 'agent', id: 'ceo' },
    { domain: 'gubern_owner', workspace_id: 'firmvs', department_id: 'board' },
    { kind: 'preference', title: 'Janela de deploy', text: 'Deploy só às terças.' },
    { mode: 'supervised', reads_external_content: false },
  );
  const sink: RuntimeStartOptions[] = [];
  const capturing = (): RuntimeAdapter => ({
    start: async (options: RuntimeStartOptions) => { sink.push(options); throw new Error('captured-start'); },
  }) as unknown as RuntimeAdapter;
  const r = await cli(fx.root, fx.env, ['runtime', 'run', fx.taskId, '--profile', 'local-v2-closed'], capturing);
  assert.equal(r.code, 1);
  assert.match(sink[0]?.prompt ?? '', /Janela de deploy/);
});

test('AUTO-23: init fails closed when config directory is read-only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-init-'));
  const configDir = join(root, 'config');
  await mkdir(configDir, { recursive: true });
  await chmod(configDir, 0o500);
  try {
    const r = await run(root, {}, ['init']);
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stderr, /Erro:/);
    assert.doesNotMatch(r.stderr, /TypeError|EACCES/);
  } finally {
    await chmod(configDir, 0o700);
    await rm(root, { recursive: true, force: true });
  }
  void t;
});

test('AUTO-23: route reserve/consume text with TTL; tampered reservation fails closed in consume/refund/release', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-cov-route-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'firmvs'), { recursive: true });
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), registryYaml);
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
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') };
  const state = join(root, '.gubern');
  await planFile(state, TASK, { risk_level: 'L2', budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 } });

  const reserved = await run(root, env, ['route', 'reserve', 'routine-engineering', '--task', TASK, '--ttl-seconds', '3600']);
  assert.equal(reserved.code, 0, reserved.stdout + reserved.stderr);
  assert.match(reserved.stdout, /Reserva de orçamento local \| perfil routine-engineering/);
  assert.match(reserved.stdout, /Expiração local determinística: expira em .* \| ttl 3600s/);

  const consumed = await run(root, env, ['route', 'consume', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD']);
  assert.equal(consumed.code, 0, consumed.stdout + consumed.stderr);
  assert.match(consumed.stdout, /Consumo parcial de reserva de orçamento local/);

  const dir = join(state, 'route-reservations');
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json'));
  assert.ok(names.length >= 1, 'reserva persistida');
  for (const name of names) {
    const storedPath = join(dir, name);
    const stored = JSON.parse(await readFile(storedPath, 'utf8')) as { budget?: { max_estimated_cost: unknown } };
    if (stored.budget !== undefined) stored.budget.max_estimated_cost = 'adulterado';
    await writeFile(storedPath, JSON.stringify(stored) + '\n', { mode: 0o600 });
  }
  for (const argv of [
    ['route', 'consume', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD'],
    ['route', 'refund', 'routine-engineering', '--task', TASK, '--amount', '1', '--currency', 'USD'],
    ['route', 'release', 'routine-engineering', '--task', TASK],
  ]) {
    const r = await run(root, env, argv);
    assert.equal(r.code, 1, argv.join(' ') + ' :: ' + r.stdout);
    assert.equal(r.stdout, '', argv.join(' '));
    assert.doesNotMatch(r.stderr, /TypeError/);
  }
});
