import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { saveRunnerRunRecord, type RunnerRunRecord } from '../src/sandbox-runner.js';
import { saveNewTaskPlan, type TaskPlan } from '../src/task-scheduler.js';

// Offline chaos/recovery suite for the persisted runner runs (GUB-005/GUB-017,
// Frente 81): the listing path (`listRunnerRunRecords`, used by `runner runs`
// and by the recovery inspection behind `doctor`/`alerts`/`recovery plan`)
// read the private records bounded by `readPrivateJsonRecords` (regular file,
// single link, 0600, ≤64 KiB, `run_id`×filename binding) but validated only a
// subset of fields: no closed key set, no canonical timestamps, no
// `status`×`finished_at`×result coherence, and the optional result fields
// (`exit_code`, `signal`, `stdout_bytes`, `stderr_bytes`) unchecked — extra
// fields and incoherent records were emitted as healthy. Corruption,
// truncation or cross-record tampering in `runs/`, in the addressed workspace
// or in any other, must close every existing reading fail-closed: non-zero
// exit, empty stdout and byte-identical state, without exposing another
// workspace's record. The one exception is `doctor`, whose recovery diagnosis
// degrades to not-inspected (exit 0, no pending entries) instead of failing —
// proven as the degraded control below. `alerts` and `recovery plan` surface
// the same inspection failure as a closed reading. Valid-shape relabeling
// (workspace/task swapped to another valid value) cannot be detected by shape
// validation — a coherently forged record is indistinguishable from
// legitimate state for a local reader, and there is no semantic evaluator for
// runner runs like `integration evaluate` — so that residue is documented and
// proven as filter-visible behavior, not demanded as rejection. No `runner
// run` path is exercised over tampered state and no real sandbox is raised;
// the chaos proves the readings, as in Frentes 72/76/77/78/79/80. See
// docs/22/docs/43 and the writer in `src/cli.ts` (`runner run`): `running`
// records carry none of the result fields; terminal records carry all of
// them, with canonical `finished_at` not before `started_at`.

const TASK_A = 'task_11111111-1111-4111-8111-111111111111';
const TASK_B = 'task_22222222-2222-4222-8222-222222222222';
const TASK_ABSENT = 'task_44444444-4444-4444-8444-444444444444';
const RUN_A = '41111111-1111-4111-8111-111111111111';
const RUN_B = '42222222-2222-4222-8222-222222222222';
const RUN_TWIN = '43333333-3333-4333-8333-333333333333';
const SHA = 'a'.repeat(64);
const FIRMVS_SENTINEL = 'CHAOS81FIRMVS';
const DIALOGIX_SENTINEL = 'CHAOS81DIALOGIX';
const JUNK_MARKER = 'CHAOS81JUNKMARKER';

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
  version: 1, platform: 'gubern', workspaces: [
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

function makePlan(taskId: string, workspaceId: string, objective: string): TaskPlan {
  return {
    task_id: taskId,
    workspace_id: workspaceId,
    status: 'queued',
    dependencies: [],
    objective,
    context_refs: [],
    constraints: [],
    acceptance_criteria: ['metadata-only chaos fixture'],
    risk_level: 'L2',
    budget: { max_estimated_cost: 10, currency: 'USD', max_runtime_seconds: 600, max_model_calls: 5 },
    created_at: '2026-12-15T09:00:00.000Z',
  };
}

// Writer-faithful records (`runner run` in src/cli.ts): firmvs RUN_A is the
// `running` shape (no result field at all); dialogix RUN_B is the terminal
// `completed` shape (every result field present).
function runRecordA(): RunnerRunRecord {
  return {
    schema_version: 1, run_id: RUN_A, task_id: TASK_A, workspace_id: 'firmvs',
    profile_id: 'checks', command_sha256: SHA, status: 'running',
    started_at: '2026-12-15T10:00:00.000Z',
  };
}

function runRecordB(): RunnerRunRecord {
  return {
    schema_version: 1, run_id: RUN_B, task_id: TASK_B, workspace_id: 'dialogix',
    profile_id: 'checks', command_sha256: SHA, status: 'completed',
    started_at: '2026-12-15T09:00:00.000Z', finished_at: '2026-12-15T09:01:00.000Z',
    duration_ms: 1000, exit_code: 0, signal: null, stdout_bytes: 10, stderr_bytes: 0,
  };
}

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly runAPath: string;
  readonly runBPath: string;
}

// Seeds healthy evidence through the store APIs themselves: firmvs TASK_A
// with the running RUN_A is the addressed side; dialogix TASK_B with the
// completed RUN_B is the other workspace whose records must never be exposed
// by firmvs readings.
// AUTO-44 (inventário nº 2, GUB-017): fixture compartilhada única do arquivo
// (padrão C9-22/AUTO-34/AUTO-42/AUTO-43) — o seed por vetor custava ~60 ms
// (4 escritas via as APIs do store) × 52 testes sem ganho de cobertura: todo
// vetor restaura os bytes originais via assertChaosCloses (que re-prova a
// leitura saudável após cada restauração, pegando resíduo anterior) e os
// vetores fora dela removem/restauram os próprios arquivos ao fim.
let sharedSeed: Promise<ChaosFixture> | undefined;
after(async () => {
  if (sharedSeed) await rm((await sharedSeed).root, { recursive: true, force: true });
});

function sharedFixture(): Promise<ChaosFixture> {
  sharedSeed ??= seed();
  return sharedSeed;
}

async function seed(): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-runner-runs-chaos-'));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });

  await saveNewTaskPlan(state, makePlan(TASK_A, 'firmvs', FIRMVS_SENTINEL + ' objective'));
  await saveNewTaskPlan(state, makePlan(TASK_B, 'dialogix', DIALOGIX_SENTINEL + ' objective'));
  await saveRunnerRunRecord(state, runRecordA());
  await saveRunnerRunRecord(state, runRecordB());

  return {
    root,
    state,
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
    runAPath: join(state, 'runs', RUN_A + '.json'),
    runBPath: join(state, 'runs', RUN_B + '.json'),
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && !entry.isSymbolicLink()) files.set(relative(directory, path), await readFile(path, 'utf8'));
      else files.set(relative(directory, path), '<non-regular>');
    }
  };
  await walk(directory);
  return files;
}

// Healthy-path assertions covering every runner-run reader below. `doctor`
// is the degraded control: it inspects the same state but reports
// not-inspected instead of failing, so it is asserted separately.
const HEALTHY: Record<string, { args: string[]; includes: string[]; excludes: string[] }> = {
  runsAll: { args: ['runner', 'runs'], includes: [RUN_A, RUN_B, 'firmvs', 'dialogix'], excludes: [] },
  runsFirmvs: { args: ['runner', 'runs', '--workspace', 'firmvs'], includes: [RUN_A, 'firmvs'], excludes: [RUN_B, DIALOGIX_SENTINEL] },
  runsTaskStatus: { args: ['runner', 'runs', '--task', TASK_A, '--status', 'running'], includes: [RUN_A], excludes: [RUN_B] },
  runsJsonFirmvs: { args: ['runner', 'runs', '--workspace', 'firmvs', '--output', 'json'], includes: ['"run_id": "' + RUN_A + '"', '"read_only": true'], excludes: [RUN_B] },
  alerts: { args: ['alerts', '--stale-after', '3600', '--output', 'json'], includes: ['"runner_runs_checked": 2'], excludes: [FIRMVS_SENTINEL, DIALOGIX_SENTINEL] },
  recoveryPlan: { args: ['recovery', 'plan'], includes: [RUN_A, TASK_A], excludes: [RUN_B] },
  doctor: { args: ['doctor'], includes: ['Recuperação local', RUN_A], excludes: [RUN_B] },
};

const RUN_READERS = ['runsAll', 'runsFirmvs', 'runsTaskStatus', 'runsJsonFirmvs', 'alerts', 'recoveryPlan'];

async function runReader(fixture: ChaosFixture, reader: string) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(HEALTHY[reader]!.args, run.io);
  return { run, code };
}

async function assertReaderHealthy(fixture: ChaosFixture, reader: string): Promise<string> {
  const { run, code } = await runReader(fixture, reader);
  assert.equal(code, 0, reader + ': ' + run.output().stderr);
  for (const expected of HEALTHY[reader]!.includes) assert.ok(run.output().stdout.includes(expected), reader + ' sem ' + expected);
  for (const forbidden of HEALTHY[reader]!.excludes) assert.equal(run.output().stdout.includes(forbidden), false, reader + ' vazou ' + forbidden);
  return run.output().stdout;
}

// Doctor over corrupted runs: degradation, not failure — exit 0, explicit
// not-inspected warning, and no pending entry from the tampered set.
async function assertDoctorDegraded(fixture: ChaosFixture): Promise<void> {
  const { run, code } = await runReader(fixture, 'doctor');
  assert.equal(code, 0, 'doctor deveria degradar, não falhar: ' + run.output().stderr);
  assert.ok(run.output().stdout.includes('não foi possível inspecionar'), 'doctor sem degradação explícita');
  for (const forbidden of [RUN_A, RUN_B, TASK_A, TASK_B, FIRMVS_SENTINEL, DIALOGIX_SENTINEL]) {
    assert.equal(run.output().stdout.includes(forbidden), false, 'doctor degradado vazou ' + forbidden);
  }
}

// Runs the healthy reads of the group, applies the corruption, proves every
// fail-closed reader closes (non-zero exit, empty stdout, no record of the
// other workspace exposed, byte-identical state) and `doctor` degrades,
// restores the original bytes and proves the healthy paths again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
): Promise<void> {
  for (const reader of RUN_READERS) await assertReaderHealthy(fixture, reader);
  await assertReaderHealthy(fixture, 'doctor');

  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of RUN_READERS) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 1, reader + ' deveria falhar fechado; stdout=' + JSON.stringify(run.output().stdout));
    assert.equal(run.output().stdout, '', reader);
    assert.notEqual(run.output().stderr, '', reader);
    assert.equal(run.output().stderr.includes(FIRMVS_SENTINEL), false, reader);
    assert.equal(run.output().stderr.includes(DIALOGIX_SENTINEL), false, reader);
  }
  await assertDoctorDegraded(fixture);
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  for (const reader of RUN_READERS) await assertReaderHealthy(fixture, reader);
  await assertReaderHealthy(fixture, 'doctor');
}

async function rewriteJson(path: string, mutate: (value: Record<string, any>) => void): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  const value = JSON.parse(original) as Record<string, any>;
  mutate(value);
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

async function rewriteRaw(path: string, content: string): Promise<() => Promise<void>> {
  const original = await readFile(path, 'utf8');
  await writeFile(path, content, { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

test('healthy runner-run readings are readable and workspace-isolated', async () => {
  const fixture = await sharedFixture();
  for (const reader of Object.keys(HEALTHY)) await assertReaderHealthy(fixture, reader);
});

test('runner runs filtered by an absent task fails soft without writing state', async () => {
  const fixture = await sharedFixture();
  const before = await snapshotTree(fixture.state);
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(['runner', 'runs', '--workspace', 'firmvs', '--task', TASK_ABSENT], run.io);
  assert.equal(code, 0);
  assert.equal(run.output().stdout, 'Nenhuma execução runner corresponde ao filtro.\n');
  assert.deepEqual(await snapshotTree(fixture.state), before);
});

const runVectors: Record<string, (fixture: ChaosFixture) => Promise<() => Promise<void>>> = {
  // Framing / bounds (already closed by readPrivateJsonRecords).
  'JSON truncado': (f) => rewriteRaw(f.runAPath, '{"schema_version":1,"run_id":"4111'),
  'arquivo vazio': (f) => rewriteRaw(f.runAPath, ''),
  'não-objeto (array)': (f) => rewriteRaw(f.runAPath, '[]\n'),
  'não-objeto (string)': (f) => rewriteRaw(f.runAPath, '"execucao"\n'),
  'registro acima de 64 KiB': (f) => rewriteRaw(f.runAPath, 'x'.repeat(64 * 1024 + 1)),
  // Closed shape.
  'campo obrigatório removido': (f) => rewriteJson(f.runAPath, (v) => { delete v.task_id; }),
  'campo extra no registro': (f) => rewriteJson(f.runAPath, (v) => { v.extra = FIRMVS_SENTINEL; }),
  'schema_version divergente': (f) => rewriteJson(f.runAPath, (v) => { v.schema_version = 2; }),
  'run_id divergente do nome do arquivo': (f) => rewriteJson(f.runAPath, (v) => { v.run_id = RUN_B; }),
  'run_id fora do formato': (f) => rewriteJson(f.runAPath, (v) => { v.run_id = 'not-a-uuid'; }),
  'workspace_id fora do formato': (f) => rewriteJson(f.runAPath, (v) => { v.workspace_id = 'Firmvs!'; }),
  'task_id fora do formato': (f) => rewriteJson(f.runAPath, (v) => { v.task_id = 'not a task'; }),
  'profile_id fora do formato': (f) => rewriteJson(f.runAPath, (v) => { v.profile_id = 'Bad Profile!'; }),
  'profile_id vazio': (f) => rewriteJson(f.runAPath, (v) => { v.profile_id = ''; }),
  'command_sha256 fora do formato': (f) => rewriteJson(f.runAPath, (v) => { v.command_sha256 = 'xyz'; }),
  'status inválido': (f) => rewriteJson(f.runAPath, (v) => { v.status = 'passed'; }),
  // Canonical timestamps.
  'started_at inválido': (f) => rewriteJson(f.runAPath, (v) => { v.started_at = 'não é uma data'; }),
  'started_at não-canônico (sem milissegundos)': (f) => rewriteJson(f.runAPath, (v) => { v.started_at = '2026-12-15T10:00:00Z'; }),
  'started_at não-canônico (só a data)': (f) => rewriteJson(f.runAPath, (v) => { v.started_at = '2026-12-15'; }),
  'started_at numérico': (f) => rewriteJson(f.runAPath, (v) => { v.started_at = 1765792800000; }),
  // Running coherence: the writer persists no result field while running.
  'running com finished_at': (f) => rewriteJson(f.runAPath, (v) => { v.finished_at = '2026-12-15T10:00:00.000Z'; }),
  'running com duration_ms': (f) => rewriteJson(f.runAPath, (v) => { v.duration_ms = 5; }),
  'running com exit_code': (f) => rewriteJson(f.runAPath, (v) => { v.exit_code = 0; }),
  'running com signal': (f) => rewriteJson(f.runAPath, (v) => { v.signal = null; }),
  'running com stdout_bytes': (f) => rewriteJson(f.runAPath, (v) => { v.stdout_bytes = 1; }),
  'running com stderr_bytes': (f) => rewriteJson(f.runAPath, (v) => { v.stderr_bytes = 1; }),
  // Terminal coherence on the completed dialogix record.
  'completed sem finished_at': (f) => rewriteJson(f.runBPath, (v) => { delete v.finished_at; }),
  'completed sem duration_ms': (f) => rewriteJson(f.runBPath, (v) => { delete v.duration_ms; }),
  'completed sem exit_code': (f) => rewriteJson(f.runBPath, (v) => { delete v.exit_code; }),
  'completed sem signal': (f) => rewriteJson(f.runBPath, (v) => { delete v.signal; }),
  'completed sem stdout_bytes': (f) => rewriteJson(f.runBPath, (v) => { delete v.stdout_bytes; }),
  'completed sem stderr_bytes': (f) => rewriteJson(f.runBPath, (v) => { delete v.stderr_bytes; }),
  'finished_at anterior a started_at': (f) => rewriteJson(f.runBPath, (v) => { v.finished_at = '2026-12-15T08:59:59.000Z'; }),
  'finished_at não-canônico (sem milissegundos)': (f) => rewriteJson(f.runBPath, (v) => { v.finished_at = '2026-12-15T09:01:00Z'; }),
  'finished_at inválido': (f) => rewriteJson(f.runBPath, (v) => { v.finished_at = 'nunca'; }),
  'duration_ms negativo': (f) => rewriteJson(f.runBPath, (v) => { v.duration_ms = -1; }),
  'duration_ms string': (f) => rewriteJson(f.runBPath, (v) => { v.duration_ms = '1000'; }),
  'duration_ms fracionário': (f) => rewriteJson(f.runBPath, (v) => { v.duration_ms = 1.5; }),
  'exit_code string': (f) => rewriteJson(f.runBPath, (v) => { v.exit_code = '0'; }),
  'completed com exit_code diferente de zero': (f) => rewriteJson(f.runBPath, (v) => { v.exit_code = 3; }),
  'completed com signal': (f) => rewriteJson(f.runBPath, (v) => { v.signal = 'SIGTERM'; }),
  'signal numérico': (f) => rewriteJson(f.runBPath, (v) => { v.signal = 15; }),
  'signal minúsculo': (f) => rewriteJson(f.runBPath, (v) => { v.signal = 'sigterm'; }),
  'stdout_bytes negativo': (f) => rewriteJson(f.runBPath, (v) => { v.stdout_bytes = -1; }),
  'stderr_bytes string': (f) => rewriteJson(f.runBPath, (v) => { v.stderr_bytes = '0'; }),
  // The other workspace's corruption closes the addressed readings too.
  'registro do outro workspace corrompido': (f) => rewriteRaw(f.runBPath, '{"schema_version":1,'),
};

for (const [name, corrupt] of Object.entries(runVectors)) {
  test('runner-runs chaos closes readings: ' + name, async () => {
    const fixture = await sharedFixture();
    await assertChaosCloses(fixture, corrupt);
  });
}

test('runner-runs chaos: conteúdos trocados entre arquivos fecham todas as leituras', async () => {
  const fixture = await sharedFixture();
  const originalA = await readFile(fixture.runAPath, 'utf8');
  const originalB = await readFile(fixture.runBPath, 'utf8');
  await assertChaosCloses(fixture, async () => {
    await writeFile(fixture.runAPath, originalB, { mode: 0o600 });
    await writeFile(fixture.runBPath, originalA, { mode: 0o600 });
    return async () => {
      await writeFile(fixture.runAPath, originalA, { mode: 0o600 });
      await writeFile(fixture.runBPath, originalB, { mode: 0o600 });
    };
  });
});

test('filesystem chaos: symlink, permissões amplas, hardlink, diretório disfarçado e diretório amplo fecham as leituras', async () => {
  const fixture = await sharedFixture();
  const twinPath = join(fixture.state, 'runs', RUN_TWIN + '.json');
  const runsDir = join(fixture.state, 'runs');

  // Symlink no lugar do registro endereçado.
  const originalRun = await readFile(fixture.runAPath, 'utf8');
  await assertChaosCloses(fixture, async () => {
    await rm(fixture.runAPath);
    await symlink(fixture.runBPath, fixture.runAPath);
    return async () => {
      await rm(fixture.runAPath, { force: true });
      await writeFile(fixture.runAPath, originalRun, { mode: 0o600 });
    };
  });

  // Permissões amplas no registro endereçado.
  await assertChaosCloses(fixture, async () => {
    await chmod(fixture.runAPath, 0o644);
    return async () => { await chmod(fixture.runAPath, 0o600); };
  });

  // Hardlink: mesmo inode sob outro nome válido (nlink != 1).
  await assertChaosCloses(fixture, async () => {
    await link(fixture.runAPath, twinPath);
    return async () => { await rm(twinPath, { force: true }); };
  });

  // Diretório com nome de registro.
  await assertChaosCloses(fixture, async () => {
    await mkdir(twinPath);
    return async () => { await rm(twinPath, { recursive: true, force: true }); };
  });

  // Diretório runs/ com permissões amplas.
  await assertChaosCloses(fixture, async () => {
    await chmod(runsDir, 0o755);
    return async () => { await chmod(runsDir, 0o700); };
  });
});

test('arquivos alheios ignorados não quebram nem são expostos pelas leituras', async () => {
  const fixture = await sharedFixture();
  const junkRun = join(fixture.state, 'runs', 'junk_file.json');
  await writeFile(junkRun, JSON.stringify({ marker: JUNK_MARKER }), { mode: 0o600 });
  await writeFile(join(fixture.state, 'runs', 'notes.txt'), JUNK_MARKER, { mode: 0o600 });
  for (const reader of [...RUN_READERS, 'doctor']) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 0, reader + ': ' + run.output().stderr);
    assert.equal(run.output().stdout.includes(JUNK_MARKER), false, reader);
  }
  await rm(junkRun);
  await rm(join(fixture.state, 'runs', 'notes.txt'));
});

// Documented residue (decision 4 of the front definition): a coherently
// relabeled record — workspace/task swapped to other *valid* values, shape
// intact — is indistinguishable from legitimate state for a shape reader, and
// runner runs have no semantic evaluator to close it. What remains provable
// is that the exact filters follow the persisted fields: the relabeled run
// leaves the firmvs filter and appears under dialogix, never leaking into a
// reading that does not ask for it.
test('relabel semanticamente válido é resíduo documentado: filtros exatos seguem os campos persistidos', async () => {
  const fixture = await sharedFixture();
  await assertReaderHealthy(fixture, 'runsFirmvs');

  const restore = await rewriteJson(fixture.runAPath, (v) => {
    v.workspace_id = 'dialogix';
    v.task_id = TASK_B;
  });
  const relabeled = await snapshotTree(fixture.state);

  const firmvs = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['runner', 'runs', '--workspace', 'firmvs'], firmvs.io), 0);
  assert.equal(firmvs.output().stdout, 'Nenhuma execução runner corresponde ao filtro.\n');

  const dialogix = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['runner', 'runs', '--workspace', 'dialogix'], dialogix.io), 0);
  assert.ok(dialogix.output().stdout.includes(RUN_A));
  assert.ok(dialogix.output().stdout.includes(TASK_B));

  assert.deepEqual(await snapshotTree(fixture.state), relabeled);
  await restore();
  await assertReaderHealthy(fixture, 'runsFirmvs');
});
