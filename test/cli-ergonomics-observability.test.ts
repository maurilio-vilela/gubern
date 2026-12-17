import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, chmod, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';
import { GUBERN_RUNTIME_PROTOCOL, saveRuntimeSessionRecord } from '../src/runtime-session.js';
import { saveNewTaskPlan } from '../src/task-scheduler.js';

// Frente 93 (Camada 2 item h, GUB-017): ergonomia e observabilidade da CLI
// local, sobre cópias temporárias (nunca `.gubern/` real).
//
// Inventário e sondas antes da escrita (CLI compilada, projetos fresco e
// rico): (1) não existia visão única somente leitura — `doctor` não cobre
// ledger/gaps/custo, `alerts` exige limiar e relê sessões, `ledger gaps`,
// `ledger freshness` e `runtime cost` cada um relê fontes sobrepostas;
// (2) `connector list|validate` eram os únicos leitores estruturados só
// em texto e, no caminho válido, criavam `.gubern/` via
// `ensureStateInsideProject` antes de o loader falhar por catálogo
// ausente (efeito colateral de escrita demonstrado em projeto fresco);
// (3) os comandos já-JSON que rejeitam `--output` (`plan list|show`,
// `task show`, `review show`, `report show`, `runtime status`) seguem
// pinados como controle das Frentes 75/90 — divergência cosmética sem
// lacuna demonstrada, não corrigida aqui.
//
// Entrega: `gubern status --stale-after <s> [--output json]` composto
// somente leitura (cada fonte existente lida uma vez, mesmos avaliadores
// puros dos comandos irmãos, `read_only: true`, sem evento/escrita) e
// `--output json` aditivo em `connector list|validate` com assertiva
// somente leitura (texto padrão byte-idêntico nos caminhos íntegros).

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const SESSION_A = '88888888-8888-4888-8888-888888888888';

const CONFIG = [
  'version: 1',
  'workspace_registry: config/workspaces.yaml',
  'state_dir: .gubern',
  'default_workspace: null',
  '',
].join('\n');

const REGISTRY = JSON.stringify({
  version: 1,
  platform: 'gubern',
  workspaces: [
    {
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
    {
      id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'dialogix-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

const HEALTHY_CONNECTORS = [
  'version: 1',
  'connectors:',
  '  - id: firmvs-projects',
  '    workspace_id: firmvs',
  '    system_id: firmvs',
  '    display_name: FIRMVS project metadata',
  '    interface: mcp',
  '    authority_domain: product_workspace',
  '    data_classification: internal',
  '    risk_level: L1',
  '    declared_read_actions: [projects.list]',
  '    declared_write_actions: [project.work_request.create]',
  '    requires_human_approval: true',
  '    status: proposed',
  '',
].join('\n');

interface Fixture {
  readonly root: string;
  readonly stateDir: string;
  readonly env: NodeJS.ProcessEnv;
}

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

async function seedBase(t: test.TestContext, prefix: string): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG, { mode: 0o644 });
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY, { mode: 0o644 });
  return {
    root,
    stateDir: join(root, '.gubern'),
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix') },
  };
}

async function seedRich(t: test.TestContext): Promise<Fixture> {
  const fixture = await seedBase(t, 'gubern-ergonomics-rich-');
  await mkdir(fixture.stateDir, { mode: 0o700 });
  await chmod(fixture.stateDir, 0o700);
  await writeFile(join(fixture.stateDir, 'connectors.yaml'), HEALTHY_CONNECTORS, { mode: 0o600 });
  await saveNewTaskPlan(fixture.stateDir, {
    task_id: TASK_A,
    workspace_id: 'firmvs',
    status: 'draft',
    dependencies: [],
    objective: 'status composto fixture',
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['visão única somente leitura'],
    risk_level: 'L1',
    budget: { max_estimated_cost: 10, currency: 'BRL', max_runtime_seconds: 600 },
    created_at: '2026-01-01T00:00:00.000Z',
  });
  await appendLedgerEvent(fixture.stateDir, {
    event_type: 'task.runtime.session.started',
    workspace_id: 'firmvs',
    correlation_id: TASK_A,
    occurred_at: '2026-01-01T00:01:00.000Z',
    payload: { session_id: SESSION_A },
  });
  await saveRuntimeSessionRecord(fixture.stateDir, {
    schema_version: 2,
    protocol: GUBERN_RUNTIME_PROTOCOL,
    session_id: SESSION_A,
    task_id: TASK_A,
    workspace_id: 'firmvs',
    profile_id: 'node-tests',
    command_sha256: 'e'.repeat(64),
    dispatch_id: 'a'.repeat(64),
    request_sha256: 'b'.repeat(64),
    limits: {
      timeout_seconds: 600, cpu_seconds: 600, memory_mb: 512,
      process_limit: 64, file_size_mb: 100, max_output_bytes: 65536,
    },
    status: 'running',
    started_at: '2026-01-01T00:00:00.000Z',
  });
  return fixture;
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      const rel = relative(directory, path);
      const info = await lstat(path);
      const kind = entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'link' : 'file';
      let digest = '';
      if (kind === 'file') digest = createHash('sha256').update(await readFile(path)).digest('hex');
      if (kind === 'link') digest = await readlink(path);
      files.set(rel, kind + '|' + (info.mode & 0o777).toString(8) + '|' + info.nlink + '|' + info.size + '|' + digest);
      if (kind === 'dir') await visit(path);
    }
  };
  await visit(directory);
  return files;
}

async function runArgs(fixture: Fixture, args: readonly string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli([...args], run.io);
  return { run, code };
}

async function assertHealthy(fixture: Fixture, args: readonly string[]): Promise<string> {
  const { run, code } = await runArgs(fixture, args);
  assert.equal(code, 0, args.join(' ') + ' saudável recusou: ' + run.output().stderr);
  return run.output().stdout;
}

async function assertInvalid(fixture: Fixture, args: readonly string[], stderr: RegExp): Promise<void> {
  const before = await snapshotTree(fixture.root);
  const { run, code } = await runArgs(fixture, args);
  assert.notEqual(code, 0, args.join(' ') + ' aceitou vetor inválido: ' + run.output().stdout);
  assert.equal(run.output().stdout, '', args.join(' ') + ' emitiu stdout sob vetor inválido');
  assert.match(run.output().stderr, stderr, args.join(' '));
  assert.deepEqual(await snapshotTree(fixture.root), before, args.join(' ') + ' escreveu/criou estado sob vetor inválido');
}

async function assertNoState(fixture: Fixture): Promise<void> {
  await assert.rejects(
    lstat(fixture.stateDir),
    (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT',
    '`.gubern/` foi criado por leitura',
  );
}

// Frente 110-AUTO (C5-1, GUB-017): causa raiz do flake "status rico".
// `status` e `alerts` são invocações sequenciais, cada uma com seu `now`;
// os avaliadores derivam `age_seconds`/`observed_age_seconds`/
// `received_age_seconds` como piso em segundos entre o carimbo persistido
// e esse `now`. Remover só `evaluated_at` da comparação pressupunha as
// duas avaliações no mesmo segundo — sob carga paralela a fronteira de
// 1s é cruzada entre elas e as idades diferem legitimamente (sonda
// determinística pré-fix: 1,2s entre as chamadas ⇒ `age_seconds` +1, todo
// o resto idêntico). A correção não afrouxa a asserção: cada idade
// presente é conferida exatamente contra o `evaluated_at` do próprio
// relatório (mesma fórmula dos avaliadores em `operational-alerts.ts` e
// `event-ledger.ts`), a presença de cada campo de idade por alerta é
// pinada e todo o restante do relatório segue em `deepEqual` integral.
interface AlertsReportRow {
  readonly age_seconds?: number;
  readonly observed_age_seconds?: number;
  readonly received_age_seconds?: number;
  readonly started_at?: string;
  readonly observed_at?: string;
  readonly received_at?: string;
  readonly [key: string]: unknown;
}

interface AlertsReportForComparison {
  readonly evaluated_at: string;
  readonly alerts: readonly AlertsReportRow[];
  readonly [key: string]: unknown;
}

function normalizeAlertsByOwnClock(report: AlertsReportForComparison): unknown {
  const evaluatedMs = Date.parse(report.evaluated_at);
  assert.ok(Number.isFinite(evaluatedMs), 'evaluated_at ilegível: ' + report.evaluated_at);
  const expectedAge = (stamp: string | undefined, field: string): number => {
    assert.ok(stamp !== undefined, field + ' presente sem carimbo de origem');
    const stampMs = Date.parse(stamp);
    assert.ok(Number.isFinite(stampMs), field + ' com carimbo ilegível: ' + String(stamp));
    return Math.floor((evaluatedMs - stampMs) / 1000);
  };
  const { evaluated_at: _evaluatedAt, alerts, ...rest } = report;
  return {
    ...rest,
    alerts: alerts.map((alert) => {
      if (alert.age_seconds !== undefined) {
        assert.equal(alert.age_seconds, expectedAge(alert.started_at, 'age_seconds'),
          'age_seconds diverge do evaluated_at do próprio relatório');
      }
      if (alert.observed_age_seconds !== undefined) {
        assert.equal(alert.observed_age_seconds, expectedAge(alert.observed_at, 'observed_age_seconds'),
          'observed_age_seconds diverge do evaluated_at do próprio relatório');
      }
      if (alert.received_age_seconds !== undefined) {
        assert.equal(alert.received_age_seconds, expectedAge(alert.received_at, 'received_age_seconds'),
          'received_age_seconds diverge do evaluated_at do próprio relatório');
      }
      const { age_seconds, observed_age_seconds, received_age_seconds, ...row } = alert;
      return {
        ...row,
        age_fields_present: [
          age_seconds !== undefined,
          observed_age_seconds !== undefined,
          received_age_seconds !== undefined,
        ],
      };
    }),
  };
}

type JsonRecord = Record<string, Record<string, unknown>>;

test('status em projeto fresco: zeros honestos, texto e JSON concordam, nenhum estado criado', async (t) => {
  const fixture = await seedBase(t, 'gubern-ergonomics-fresh-');
  const text = await assertHealthy(fixture, ['status', '--stale-after', '3600']);
  assert.ok(text.startsWith('Status local (somente leitura):\n'), text);
  assert.match(text, /Tarefas: 0 \(draft 0, ready 0, queued 0, running 0, waiting_approval 0, completed 0, failed 0, cancelled 0\)/);
  assert.match(text, /estado local ausente/);
  assert.match(text, /Custo reportado pelo worker: 0 sessão\(ões\) no escopo de 0 verificada\(s\); complete: true \(cost_verification: unverified; official_billing: false\)\./);
  const json = JSON.parse(await assertHealthy(fixture, ['status', '--stale-after', '3600', '--output', 'json'])) as unknown as JsonRecord & {
    workspaces: unknown; tasks: { total: number; by_status: Record<string, number> };
    recovery: Record<string, unknown>; ledger: Record<string, unknown>;
  };
  assert.deepEqual(Object.keys(json).sort(), [
    'alerts', 'configuration_valid', 'cost', 'freshness', 'gaps', 'ledger',
    'node_version', 'read_only', 'recovery', 'registry_workspaces', 'tasks', 'workspaces',
  ]);
  assert.equal(json.read_only, true);
  assert.equal(json.configuration_valid, true);
  assert.equal(json.registry_workspaces, 2);
  assert.deepEqual(json.workspaces, [
    { id: 'firmvs', status: 'ready' },
    { id: 'dialogix', status: 'ready' },
  ]);
  assert.deepEqual(json.tasks, {
    total: 0,
    by_status: {
      draft: 0, ready: 0, queued: 0, running: 0,
      waiting_approval: 0, completed: 0, failed: 0, cancelled: 0,
    },
  });
  assert.deepEqual(json.recovery, {
    state_present: false,
    pending_counts: { runtime: 0, runner: 0, gates: 0, reviews: 0 },
    pending_total: 0,
    locks_total: 0,
  });
  assert.equal((json.ledger as { head_hash: unknown }).head_hash, null);
  await assertNoState(fixture);
});

test('status: vetor inválido recusa fechado sem stdout, sem escrita e sem criar estado', async (t) => {
  const vectors: ReadonlyArray<{ readonly args: readonly string[]; readonly stderr: RegExp }> = [
    { args: ['status'], stderr: /^Erro: status exige --stale-after <segundos>\./ },
    { args: ['status', '--stale-after', '3600', '--output', 'yaml'], stderr: /^Erro: status aceita somente --output json\./ },
    { args: ['status', '--stale-after', '0'], stderr: /^Erro: --stale-after precisa ser um inteiro entre 1 e 31536000 segundos\./ },
    { args: ['status', '--stale-after', '31536001'], stderr: /^Erro: --stale-after precisa ser um inteiro entre 1 e 31536000 segundos\./ },
    { args: ['status', '--stale-after', '3600', '--workspace', 'firmvs'], stderr: /^Erro: status aceita somente --config, --stale-after e --output json\./ },
    { args: ['status', 'extra', '--stale-after', '3600'], stderr: /^Erro: status aceita somente --config, --stale-after e --output json\./ },
    { args: ['status', '--stale-after', '3600', '--bogusxyz', 'x'], stderr: /^Erro: Opção desconhecida: --bogusxyz\./ },
  ];
  for (const vector of vectors) {
    const fixture = await seedBase(t, 'gubern-ergonomics-invalid-');
    await assertInvalid(fixture, vector.args, vector.stderr);
    await assertNoState(fixture);
  }
});

test('status rico: compõe os mesmos valores dos comandos irmãos sem segunda fonte de verdade', async (t) => {
  const fixture = await seedRich(t);
  const text = await assertHealthy(fixture, ['status', '--stale-after', '3600']);
  assert.match(text, /^OK firmvs: ready$/m);
  assert.match(text, /Tarefas: 1 \(draft 1, ready 0, queued 0, running 0, waiting_approval 0, completed 0, failed 0, cancelled 0\)/);
  assert.match(text, /Recuperação: pendentes runtime 1, runner 0, gates 0, revisões 0 \(total 1\); locks 0; estado local presente\./);
  assert.match(text, /Ledger: 1 evento\(s\) verificado\(s\); hash atual: [0-9a-f]{64}; lacunas de auditoria: 1\./);
  assert.match(text, /Alertas \(limiar de stale: 3600s\): 2 alerta\(s\); fontes: 0 \(0 não frescas\)\./);
  assert.match(text, /Custo reportado pelo worker: 1 sessão\(ões\) no escopo de 1 verificada\(s\); complete: false \(cost_verification: unverified; official_billing: false\)\./);

  const parsed = JSON.parse(await assertHealthy(fixture, ['status', '--stale-after', '3600', '--output', 'json'])) as {
    workspaces: unknown; tasks: { total: number; by_status: Record<string, number> };
    recovery: { state_present: boolean; pending_counts: unknown; pending_total: number; locks_total: number };
    ledger: { events_checked: number; head_hash: string; summary: unknown };
    gaps: { total_gaps: number; counts_by_code: unknown };
    alerts: AlertsReportForComparison;
    cost: { sessions_checked: number; sessions_in_scope: number; usage_unknown: number; complete: boolean; workspaces: Array<{ workspace_id: string; usage_unknown: number }> };
    read_only: boolean;
  };
  assert.equal(parsed.read_only, true);
  assert.equal(parsed.tasks.total, 1);
  assert.equal(parsed.tasks.by_status.draft, 1);
  assert.deepEqual(parsed.recovery.pending_counts, { runtime: 1, runner: 0, gates: 0, reviews: 0 });
  assert.equal(parsed.ledger.events_checked, 1);
  assert.match(parsed.ledger.head_hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(parsed.gaps.counts_by_code, { plan_missing_creation_event: 1 });
  assert.equal(parsed.cost.usage_unknown, 1);
  assert.equal(parsed.cost.complete, false);
  assert.deepEqual(parsed.cost.workspaces.map((row) => [row.workspace_id, row.usage_unknown]), [['firmvs', 1]]);

  // Mesmos valores dos comandos irmãos (nenhuma fonte nova): gaps e custo
  // são determinísticos; alerts só difere pelo instante de avaliação.
  const siblingGaps = JSON.parse(await assertHealthy(fixture, ['ledger', 'gaps', '--output', 'json'])) as unknown;
  assert.deepEqual(parsed.gaps, siblingGaps);
  const siblingCost = JSON.parse(await assertHealthy(fixture, ['runtime', 'cost', '--output', 'json'])) as unknown;
  assert.deepEqual(parsed.cost, siblingCost);
  const siblingSummary = JSON.parse(await assertHealthy(fixture, ['ledger', 'summary', '--output', 'json'])) as unknown;
  assert.deepEqual(parsed.ledger.summary, siblingSummary);
  const siblingAlerts = JSON.parse(await assertHealthy(fixture, ['alerts', '--stale-after', '3600', '--output', 'json'])) as AlertsReportForComparison;
  assert.deepEqual(
    normalizeAlertsByOwnClock(parsed.alerts),
    normalizeAlertsByOwnClock(siblingAlerts),
  );
  // Regressão determinística da Frente 110-AUTO (C5-1): relatórios a
  // 1,2s de distância têm `age_seconds` diferentes em exatamente 1 e
  // normalizam iguais; uma idade adulterada é recusada pelo próprio
  // relatório, sem depender de relógio nem de carga do host.
  const syntheticStatus: AlertsReportForComparison = {
    evaluated_at: '2026-01-01T00:00:01.200Z',
    stale_after_seconds: 3600,
    alerts: [{ code: 'runtime_session_stale', started_at: '2026-01-01T00:00:00.000Z', age_seconds: 1 }],
  };
  const syntheticSibling: AlertsReportForComparison = {
    evaluated_at: '2026-01-01T00:00:02.400Z',
    stale_after_seconds: 3600,
    alerts: [{ code: 'runtime_session_stale', started_at: '2026-01-01T00:00:00.000Z', age_seconds: 2 }],
  };
  assert.deepEqual(
    normalizeAlertsByOwnClock(syntheticStatus),
    normalizeAlertsByOwnClock(syntheticSibling),
  );
  assert.throws(() => normalizeAlertsByOwnClock({
    evaluated_at: '2026-01-01T00:00:01.200Z',
    stale_after_seconds: 3600,
    alerts: [{ code: 'runtime_session_stale', started_at: '2026-01-01T00:00:00.000Z', age_seconds: 99 }],
  }), /age_seconds diverge do evaluated_at/);
  const doctor = JSON.parse(await assertHealthy(fixture, ['doctor', '--output', 'json'])) as {
    workspaces: unknown; recovery: { pending_counts: unknown };
  };
  assert.deepEqual(parsed.workspaces, doctor.workspaces);
  assert.deepEqual(parsed.recovery.pending_counts, doctor.recovery.pending_counts);
});

test('status: fonte corrompida (ledger ou plano) falha fechado sem stdout parcial', async (t) => {
  const ledgerFixture = await seedRich(t);
  await appendFile(join(ledgerFixture.stateDir, 'events', 'ledger.ndjson'), 'não é uma linha do ledger\n');
  await assertInvalid(ledgerFixture, ['status', '--stale-after', '3600', '--output', 'json'], /^Erro: /);

  const planFixture = await seedRich(t);
  await writeFile(join(planFixture.stateDir, 'plans', TASK_A + '.json'), 'não é JSON\n', { mode: 0o600 });
  await assertInvalid(planFixture, ['status', '--stale-after', '3600'], /^Erro: /);
});

test('connector list|validate: texto byte-idêntico ao contrato anterior e JSON aditivo dos mesmos valores', async (t) => {
  const fixture = await seedRich(t);
  const expectedList =
    'ID                 WORKSPACE       INTERFACE  AUTHORITY          RISK  STATUS\n'
    + 'firmvs-projects     firmvs          mcp        product_workspace  L1    proposed\n'
    + 'Ações declaradas são metadados; catálogo não concede grants nem indica conexão disponível.\n';
  assert.equal(await assertHealthy(fixture, ['connector', 'list']), expectedList);
  assert.equal(
    await assertHealthy(fixture, ['connector', 'validate']),
    'Catálogo local de conectores válido: 1 definição(ões) proposta(s). Nenhuma conexão, autenticação ou grant foi testado.\n',
  );
  const listJson = JSON.parse(await assertHealthy(fixture, ['connector', 'list', '--output', 'json'])) as unknown;
  assert.deepEqual(listJson, {
    connectors: [{
      id: 'firmvs-projects',
      workspace_id: 'firmvs',
      interface: 'mcp',
      authority_domain: 'product_workspace',
      risk_level: 'L1',
      status: 'proposed',
    }],
    read_only: true,
  });
  assert.deepEqual(
    JSON.parse(await assertHealthy(fixture, ['connector', 'validate', '--output', 'json'])) as unknown,
    { entries: 1, read_only: true },
  );

  // Catálogo vazio: texto anterior preservado e projeções JSON vazias honestas.
  await writeFile(join(fixture.stateDir, 'connectors.yaml'), 'version: 1\nconnectors: []\n', { mode: 0o600 });
  assert.equal(
    await assertHealthy(fixture, ['connector', 'list']),
    'Nenhum conector catalogado. Edite .gubern/connectors.yaml após validar o contrato do sistema de destino.\n',
  );
  assert.deepEqual(
    JSON.parse(await assertHealthy(fixture, ['connector', 'list', '--output', 'json'])) as unknown,
    { connectors: [], read_only: true },
  );
  assert.deepEqual(
    JSON.parse(await assertHealthy(fixture, ['connector', 'validate', '--output', 'json'])) as unknown,
    { entries: 0, read_only: true },
  );
});

test('connector: projeto fresco falha com o diagnóstico do loader sem criar estado; vetor inválido recusa fechado', async (t) => {
  const fresh = await seedBase(t, 'gubern-ergonomics-connector-fresh-');
  for (const args of [
    ['connector', 'list'],
    ['connector', 'list', '--output', 'json'],
    ['connector', 'validate', '--output', 'json'],
  ]) {
    const { run, code } = await runArgs(fresh, args);
    assert.equal(code, 1, args.join(' '));
    assert.equal(run.output().stdout, '', args.join(' '));
    assert.match(run.output().stderr, /^Erro: Registry de conectores não encontrado\. Execute gubern init e configure \.gubern\/connectors\.yaml\./, args.join(' '));
    await assertNoState(fresh);
  }

  const rich = await seedRich(t);
  await assertInvalid(rich, ['connector', 'list', '--output', 'yaml'], /^Erro: connector list aceita somente --output json\./);
  await assertInvalid(rich, ['connector', 'validate', '--output', 'yaml'], /^Erro: connector validate aceita somente --output json\./);
  await assertInvalid(rich, ['connector', 'list', '--workspace', 'firmvs'], /^Erro: connector list aceita somente --config e --output json\./);
  await assertInvalid(rich, ['connector', 'validate', '--status', 'x'], /^Erro: connector validate aceita somente --config e --output json\./);
});
