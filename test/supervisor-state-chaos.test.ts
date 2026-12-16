import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdtemp, mkdir, readFile, readdir, readlink, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { readSupervisorStatus } from '../src/runtime-backoff-supervisor.js';

// Offline chaos/recovery suite for the persisted backoff-supervisor state
// at the state root (GUB-005/GUB-017, Frente 85): the life lock
// `runtime-backoff-supervisor.lock` (writer `acquireSupervisorLifeLock`:
// compact JSON {pid, started_at} + '\n', 0600), the status file
// `runtime-backoff-supervisor.json` (writer `writeSupervisorStatus`: pretty
// 2-space JSON + '\n' via temp+rename, 0600) and the metadata-only log
// `runtime-backoff-supervisor.log` (+ single `.1` rotation; writer-only via
// `appendEntry`). The only read-only reader is `runtime supervisor status`
// (text/JSON) through `readSupervisorStatus`, which reads the status file
// and the life lock — and, by confirmed inventory, never reads the log:
// log/.1 vectors below are non-consumption controls (like the write-only
// `discovery/` snapshots excluded in Frente 84), not closure targets. The
// status reader degrades by design and never throws: an invalid/absent
// status file falls back to the live lock (running with the lock pid and
// zero counters) or to zeros; a valid status file whose lock is
// absent/invalid/dead/mismatched still reports its own historical
// counters/timestamps with running=false and pid=null. Content/format
// damage in the status file must degrade to that fallback without emitting
// any forged pid/timestamp/counter; damage in the life lock must never
// fabricate running state. Write paths (start/stop/run, lock
// acquire/remove, log append/rotate, process signalling) are intentionally
// NOT exercised over tampered state. State coherently re-forged in the
// exact writer formats (live pid in both files) is indistinguishable from
// legitimate state for a local reader — documented residue, pinned as a
// control. No real supervisor process, sandbox or git is exercised; chaos
// runs only over copies in a test temp directory, never real `.gubern/`.
//
// The healthy seed uses `process.pid` as the live pid: the reader's
// `running` requires the lock pid to be alive, and the test process is.

const PID = process.pid;
const LOCK_STARTED = '2026-12-15T09:00:00.000Z';
const STARTED = '2026-12-15T10:00:00.000Z';
const LAST_TICK = '2026-12-15T10:05:00.000Z';
const TICK_COUNT = 7;
const SENTINEL = 'CHAOS85SENTINEL';
const FORGED = '987654';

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
  ],
});

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly env: NodeJS.ProcessEnv;
  readonly pathStatus: string;
  readonly pathLock: string;
  readonly pathLog: string;
  readonly pathLog1: string;
}

const zeroOutcomes = { created: 0, replay: 0, 'not-due': 0, exhausted: 0, 'failed-closed': 0 };

function healthyStatus(): Record<string, unknown> {
  return {
    running: true, pid: PID, started_at: STARTED, last_tick_at: LAST_TICK,
    tick_count: TICK_COUNT,
    outcomes: { created: 3, replay: 1, 'not-due': 1, exhausted: 1, 'failed-closed': 1 },
  };
}

function statusPretty(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

function lockCompact(pid: number, startedAt: string): string {
  return JSON.stringify({ pid, started_at: startedAt }) + '\n';
}

function logLine(tickAt: string, outcome: string): string {
  return JSON.stringify({
    tick_at: tickAt,
    dispatch_id: '11111111-1111-4111-8111-111111111111',
    session_id: '22222222-2222-4222-8222-222222222222',
    outcome,
    created_session_id: '33333333-3333-4333-8333-333333333333',
    automatic_attempt_number: 1,
  }) + '\n';
}

async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-supervisor-state-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  const pathStatus = join(state, 'runtime-backoff-supervisor.json');
  const pathLock = join(state, 'runtime-backoff-supervisor.lock');
  const pathLog = join(state, 'runtime-backoff-supervisor.log');
  const pathLog1 = join(state, 'runtime-backoff-supervisor.log.1');
  await writeFile(pathStatus, statusPretty(healthyStatus()), { mode: 0o600 });
  await writeFile(pathLock, lockCompact(PID, LOCK_STARTED), { mode: 0o600 });
  await writeFile(pathLog, logLine(LAST_TICK, 'created'), { mode: 0o600 });
  await writeFile(pathLog1, logLine(LOCK_STARTED, 'not-due'), { mode: 0o600 });
  return {
    root, state,
    env: { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') },
    pathStatus, pathLock, pathLog, pathLog1,
  };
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

interface StatusReading {
  readonly running: boolean;
  readonly pid: number | null;
  readonly started_at: string | null;
  readonly last_tick_at: string | null;
  readonly tick_count: number;
  readonly outcomes: Record<string, number>;
  readonly read_only: boolean;
}

const STATUS_TEXT = ['runtime', 'supervisor', 'status'];
const STATUS_JSON = ['runtime', 'supervisor', 'status', '--output', 'json'];

async function runArgs(fixture: ChaosFixture, args: string[]) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(args, run.io);
  return { run, code };
}

async function statusJson(fixture: ChaosFixture): Promise<StatusReading> {
  const { run, code } = await runArgs(fixture, STATUS_JSON);
  assert.equal(code, 0, run.output().stderr);
  return JSON.parse(run.output().stdout) as StatusReading;
}

async function assertHealthy(fixture: ChaosFixture): Promise<void> {
  const text = await runArgs(fixture, STATUS_TEXT);
  assert.equal(text.code, 0, text.run.output().stderr);
  for (const expected of [
    'Supervisor: em execução | pid ' + PID,
    'Iniciado em: ' + STARTED,
    'Último tick: ' + LAST_TICK + ' | ticks: ' + TICK_COUNT,
    'Desfechos: criadas 3, replay 1, não-devidas 1, esgotadas 1, falhas fechadas 1',
  ]) {
    assert.ok(text.run.output().stdout.includes(expected), 'status sem "' + expected + '"');
  }
  const parsed = await statusJson(fixture);
  assert.deepEqual(parsed, {
    running: true, pid: PID, started_at: STARTED, last_tick_at: LAST_TICK,
    tick_count: TICK_COUNT,
    outcomes: { created: 3, replay: 1, 'not-due': 1, exhausted: 1, 'failed-closed': 1 },
    read_only: true,
  });
}

async function assertStateUnchanged(fixture: ChaosFixture, corrupted: Map<string, string>): Promise<void> {
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);
}

// Status-file damage: the reader must degrade to the live-lock fallback
// (running with the lock pid, zero counters, null timestamps) or zeros —
// never emitting any forged value from the damaged status file.
async function assertStatusDegraded(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
  forbidden: string[] = [],
): Promise<void> {
  await assertHealthy(fixture);
  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  const text = await runArgs(fixture, STATUS_TEXT);
  assert.equal(text.code, 0, text.run.output().stderr);
  assert.ok(text.run.output().stdout.includes('Supervisor: em execução | pid ' + PID), text.run.output().stdout);
  assert.ok(text.run.output().stdout.includes('ticks: 0'));
  const parsed = await statusJson(fixture);
  assert.deepEqual(parsed, {
    running: true, pid: PID, started_at: null, last_tick_at: null, tick_count: 0,
    outcomes: zeroOutcomes, read_only: true,
  });
  for (const marker of forbidden) {
    assert.equal(text.run.output().stdout.includes(marker), false, 'status vazou ' + marker);
  }
  const jsonRun = await runArgs(fixture, STATUS_JSON);
  for (const marker of forbidden) {
    assert.equal(jsonRun.run.output().stdout.includes(marker), false, 'status json vazou ' + marker);
  }
  await assertStateUnchanged(fixture, corrupted);
  await restore();
  await assertHealthy(fixture);
}

// Life-lock damage with a healthy status file: running must never be
// fabricated from the damaged lock (running=false, pid=null); the healthy
// file's historical counters/timestamps are the documented display.
async function assertLockDegraded(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
  forbidden: string[] = [],
): Promise<void> {
  await assertHealthy(fixture);
  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  const text = await runArgs(fixture, STATUS_TEXT);
  assert.equal(text.code, 0, text.run.output().stderr);
  assert.ok(text.run.output().stdout.includes('Supervisor: não em execução'), text.run.output().stdout);
  assert.ok(text.run.output().stdout.includes('Último tick: ' + LAST_TICK + ' | ticks: ' + TICK_COUNT));
  const parsed = await statusJson(fixture);
  assert.equal(parsed.running, false);
  assert.equal(parsed.pid, null);
  assert.equal(parsed.started_at, STARTED);
  assert.equal(parsed.last_tick_at, LAST_TICK);
  assert.equal(parsed.tick_count, TICK_COUNT);
  assert.deepEqual(parsed.outcomes, { created: 3, replay: 1, 'not-due': 1, exhausted: 1, 'failed-closed': 1 });
  for (const marker of forbidden) {
    assert.equal(text.run.output().stdout.includes(marker), false, 'status vazou ' + marker);
  }
  const jsonRun = await runArgs(fixture, STATUS_JSON);
  for (const marker of forbidden) {
    assert.equal(jsonRun.run.output().stdout.includes(marker), false, 'status json vazou ' + marker);
  }
  await assertStateUnchanged(fixture, corrupted);
  await restore();
  await assertHealthy(fixture);
}

async function rewriteRaw(path: string, content: string) {
  const original = await readFile(path);
  await writeFile(path, content, { mode: 0o600 });
  return async () => { await writeFile(path, original, { mode: 0o600 }); };
}

async function rewriteStatusJson(fixture: ChaosFixture, mutate: (value: Record<string, unknown>) => void) {
  const original = await readFile(fixture.pathStatus);
  const value = JSON.parse(original.toString('utf8')) as Record<string, unknown>;
  mutate(value);
  await writeFile(fixture.pathStatus, statusPretty(value), { mode: 0o600 });
  return async () => { await writeFile(fixture.pathStatus, original, { mode: 0o600 }); };
}

async function rewriteLockJson(fixture: ChaosFixture, mutate: (value: Record<string, unknown>) => void) {
  const original = await readFile(fixture.pathLock);
  const value = JSON.parse(original.toString('utf8')) as Record<string, unknown>;
  mutate(value);
  await writeFile(fixture.pathLock, JSON.stringify(value) + '\n', { mode: 0o600 });
  return async () => { await writeFile(fixture.pathLock, original, { mode: 0o600 }); };
}

test('healthy supervisor status is readable in text and JSON', async (t) => {
  const fixture = await seed(t);
  const before = await snapshotTree(fixture.state);
  await assertHealthy(fixture);
  await assertStateUnchanged(fixture, before);
});

// ---------------------------------------------------------------------------
// Status-file content damage (degrades to the live-lock fallback).
// ---------------------------------------------------------------------------

const statusVectors: Record<string, { corrupt: (f: ChaosFixture) => Promise<() => Promise<void>>; forbidden: string[] }> = {
  'JSON truncado': { corrupt: (f) => rewriteRaw(f.pathStatus, '{"running":true,"pid":' + PID), forbidden: [] },
  'não-objeto (array)': { corrupt: (f) => rewriteRaw(f.pathStatus, '[]\n'), forbidden: [] },
  'não-objeto (string)': { corrupt: (f) => rewriteRaw(f.pathStatus, '"status"\n'), forbidden: [] },
  'arquivo vazio': { corrupt: (f) => rewriteRaw(f.pathStatus, ''), forbidden: [] },
  'tick_count removido': { corrupt: (f) => rewriteStatusJson(f, (v) => { delete v.tick_count; }), forbidden: [] },
  'outcomes removido': { corrupt: (f) => rewriteStatusJson(f, (v) => { delete v.outcomes; }), forbidden: [] },
  'campo extra': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.extra = SENTINEL; }), forbidden: [SENTINEL] },
  'running como string': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.running = 'sim'; }), forbidden: ['sim'] },
  'pid zero': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.pid = 0; }), forbidden: [] },
  'pid negativo': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.pid = -5; }), forbidden: ['-5'] },
  'pid fracionário': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.pid = Number(PID) + 0.5; }), forbidden: [] },
  'pid como string forjada': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.pid = FORGED; }), forbidden: [FORGED] },
  'running true com pid nulo e contadores forjados': {
    corrupt: (f) => rewriteStatusJson(f, (v) => { v.pid = null; v.tick_count = 987654; }),
    forbidden: [FORGED],
  },
  'running false com pid não-nulo e contadores forjados': {
    corrupt: (f) => rewriteStatusJson(f, (v) => { v.running = false; v.tick_count = 987654; }),
    forbidden: [FORGED],
  },
  'tick_count negativo': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.tick_count = -1; }), forbidden: ['-1'] },
  'tick_count fracionário': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.tick_count = 7.5; }), forbidden: [] },
  'tick_count como string forjada': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.tick_count = FORGED; }), forbidden: [FORGED] },
  'outcomes sem chave replay': {
    corrupt: (f) => rewriteStatusJson(f, (v) => { delete (v.outcomes as Record<string, unknown>).replay; }),
    forbidden: [],
  },
  'outcomes com chave extra forjada': {
    corrupt: (f) => rewriteStatusJson(f, (v) => { (v.outcomes as Record<string, unknown>).extra = 987654; }),
    forbidden: [FORGED],
  },
  'outcomes contador negativo': {
    corrupt: (f) => rewriteStatusJson(f, (v) => { (v.outcomes as Record<string, unknown>).created = -1; }),
    forbidden: ['-1'],
  },
  'outcomes contador como string forjada': {
    corrupt: (f) => rewriteStatusJson(f, (v) => { (v.outcomes as Record<string, unknown>).created = FORGED; }),
    forbidden: [FORGED],
  },
  'outcomes não-objeto': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.outcomes = []; }), forbidden: [] },
  'started_at só a data': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.started_at = '2026-12-12'; }), forbidden: ['2026-12-12'] },
  'started_at sem milissegundos': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.started_at = '2026-12-15T10:00:00Z'; }), forbidden: ['2026-12-15T10:00:00Z'] },
  'started_at inválido': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.started_at = SENTINEL; }), forbidden: [SENTINEL] },
  'started_at como número forjado': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.started_at = 9876543210; }), forbidden: ['9876543210'] },
  'last_tick_at sem milissegundos': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.last_tick_at = '2026-12-15T10:05:00Z'; }), forbidden: ['2026-12-15T10:05:00Z'] },
  'last_tick_at inválido': { corrupt: (f) => rewriteStatusJson(f, (v) => { v.last_tick_at = 'CHAOS85TICK'; }), forbidden: ['CHAOS85TICK'] },
  'chave tick_count duplicada': {
    corrupt: async (f) => {
      const healthy = statusPretty(healthyStatus());
      return rewriteRaw(f.pathStatus, healthy.replace('"tick_count": ' + TICK_COUNT, '"tick_count": ' + TICK_COUNT + ',\n  "tick_count": 987654'));
    },
    forbidden: [FORGED],
  },
  'formatação compacta em vez da pretty do escritor': {
    corrupt: (f) => rewriteRaw(f.pathStatus, JSON.stringify(healthyStatus()) + '\n'),
    forbidden: [],
  },
  'escape unicode não-canônico em started_at': {
    corrupt: async (f) => {
      const healthy = statusPretty(healthyStatus());
      return rewriteRaw(f.pathStatus, healthy.replace(STARTED, '\\u0032026-12-15T10:00:00.000Z'));
    },
    forbidden: [],
  },
  'número não-canônico (7.0) em tick_count': {
    corrupt: async (f) => {
      const healthy = statusPretty(healthyStatus());
      return rewriteRaw(f.pathStatus, healthy.replace('"tick_count": ' + TICK_COUNT, '"tick_count": 7.0'));
    },
    forbidden: [],
  },
};

for (const [name, vector] of Object.entries(statusVectors)) {
  test('status file chaos degrades to the lock fallback without forged values: ' + name, async (t) => {
    const fixture = await seed(t);
    await assertStatusDegraded(fixture, vector.corrupt, vector.forbidden);
  });
}

// ---------------------------------------------------------------------------
// Status-file structural damage (degrades to the live-lock fallback).
// ---------------------------------------------------------------------------

test('status file as symlink degrades to the lock fallback', async (t) => {
  const fixture = await seed(t);
  await assertStatusDegraded(fixture, async (f) => {
    const original = await readFile(f.pathStatus);
    const target = join(f.root, 'outside-status.json');
    const forged = healthyStatus();
    forged.tick_count = 987654;
    await writeFile(target, statusPretty(forged), { mode: 0o600 });
    await rm(f.pathStatus);
    await symlink(target, f.pathStatus);
    return async () => {
      await rm(f.pathStatus);
      await writeFile(f.pathStatus, original, { mode: 0o600 });
      await rm(target, { force: true });
    };
  }, [FORGED]);
});

test('status file with hardlink degrades to the lock fallback', async (t) => {
  const fixture = await seed(t);
  await assertStatusDegraded(fixture, async (f) => {
    const original = await readFile(f.pathStatus);
    const forged = healthyStatus();
    forged.tick_count = 987654;
    await writeFile(f.pathStatus, statusPretty(forged), { mode: 0o600 });
    const twin = join(f.state, 'runtime-backoff-supervisor-twin.json');
    await link(f.pathStatus, twin);
    return async () => {
      await rm(twin, { force: true });
      await writeFile(f.pathStatus, original, { mode: 0o600 });
    };
  }, [FORGED]);
});

test('status file with broad permissions degrades to the lock fallback', async (t) => {
  const fixture = await seed(t);
  await assertStatusDegraded(fixture, async (f) => {
    const original = await readFile(f.pathStatus);
    const forged = healthyStatus();
    forged.tick_count = 987654;
    await writeFile(f.pathStatus, statusPretty(forged), { mode: 0o600 });
    await chmod(f.pathStatus, 0o644);
    return async () => {
      await chmod(f.pathStatus, 0o600);
      await writeFile(f.pathStatus, original, { mode: 0o600 });
    };
  }, [FORGED]);
});

test('status file above the size ceiling degrades to the lock fallback', async (t) => {
  const fixture = await seed(t);
  await assertStatusDegraded(fixture, async (f) => {
    const restore = await rewriteRaw(f.pathStatus, 'x'.repeat(17 * 1024));
    return restore;
  });
});

test('status path replaced by a directory degrades to the lock fallback', async (t) => {
  const fixture = await seed(t);
  await assertStatusDegraded(fixture, async (f) => {
    const original = await readFile(f.pathStatus);
    await rm(f.pathStatus);
    await mkdir(f.pathStatus, { mode: 0o700 });
    return async () => {
      await rm(f.pathStatus, { recursive: true, force: true });
      await writeFile(f.pathStatus, original, { mode: 0o600 });
    };
  });
});

// ---------------------------------------------------------------------------
// Life-lock damage (never fabricates running state).
// ---------------------------------------------------------------------------

const lockVectors: Record<string, { corrupt: (f: ChaosFixture) => Promise<() => Promise<void>>; forbidden: string[] }> = {
  'JSON truncado': { corrupt: (f) => rewriteRaw(f.pathLock, '{"pid":' + PID + ',"started_at":"2026-'), forbidden: [] },
  'não-objeto (array)': { corrupt: (f) => rewriteRaw(f.pathLock, '[]\n'), forbidden: [] },
  'arquivo vazio': { corrupt: (f) => rewriteRaw(f.pathLock, ''), forbidden: [] },
  'pid removido': { corrupt: (f) => rewriteLockJson(f, (v) => { delete v.pid; }), forbidden: [] },
  'started_at removido': { corrupt: (f) => rewriteLockJson(f, (v) => { delete v.started_at; }), forbidden: [] },
  'campo extra': { corrupt: (f) => rewriteLockJson(f, (v) => { v.extra = SENTINEL; }), forbidden: [SENTINEL] },
  'pid zero': { corrupt: (f) => rewriteLockJson(f, (v) => { v.pid = 0; }), forbidden: [] },
  'pid negativo': { corrupt: (f) => rewriteLockJson(f, (v) => { v.pid = -3; }), forbidden: ['-3'] },
  'pid fracionário': { corrupt: (f) => rewriteLockJson(f, (v) => { v.pid = Number(PID) + 0.5; }), forbidden: [] },
  'pid como string forjada': { corrupt: (f) => rewriteLockJson(f, (v) => { v.pid = FORGED; }), forbidden: [FORGED] },
  'pid nulo': { corrupt: (f) => rewriteLockJson(f, (v) => { v.pid = null; }), forbidden: [] },
  'pid divergente do status': { corrupt: (f) => rewriteLockJson(f, (v) => { v.pid = 987654; }), forbidden: [FORGED] },
  'started_at só a data com pid vivo': {
    corrupt: (f) => rewriteLockJson(f, (v) => { v.started_at = '2026-12-12'; }),
    forbidden: ['2026-12-12'],
  },
  'started_at sem milissegundos com pid vivo': {
    corrupt: (f) => rewriteLockJson(f, (v) => { v.started_at = '2026-12-15T09:00:00Z'; }),
    forbidden: ['2026-12-15T09:00:00Z'],
  },
  'started_at inválido com pid vivo': {
    corrupt: (f) => rewriteLockJson(f, (v) => { v.started_at = SENTINEL; }),
    forbidden: [SENTINEL],
  },
  'chave pid duplicada terminando no pid vivo': {
    corrupt: (f) => rewriteRaw(f.pathLock, '{"pid":987654,"pid":' + PID + ',"started_at":"' + LOCK_STARTED + '"}\n'),
    forbidden: [FORGED],
  },
  'espaçamento pretty em vez do compacto do escritor': {
    corrupt: (f) => rewriteRaw(f.pathLock, JSON.stringify({ pid: PID, started_at: LOCK_STARTED }, null, 2) + '\n'),
    forbidden: [],
  },
  'escape unicode não-canônico em started_at com pid vivo': {
    corrupt: (f) => rewriteRaw(f.pathLock, lockCompact(PID, LOCK_STARTED).replace(LOCK_STARTED, '\\u0032026-12-15T09:00:00.000Z')),
    forbidden: [],
  },
};

for (const [name, vector] of Object.entries(lockVectors)) {
  test('life lock chaos never fabricates running state: ' + name, async (t) => {
    const fixture = await seed(t);
    await assertLockDegraded(fixture, vector.corrupt, vector.forbidden);
  });
}

test('life lock as symlink never fabricates running state', async (t) => {
  const fixture = await seed(t);
  await assertLockDegraded(fixture, async (f) => {
    const original = await readFile(f.pathLock);
    const target = join(f.root, 'outside-lock.lock');
    await writeFile(target, lockCompact(PID, LOCK_STARTED), { mode: 0o600 });
    await rm(f.pathLock);
    await symlink(target, f.pathLock);
    return async () => {
      await rm(f.pathLock);
      await writeFile(f.pathLock, original, { mode: 0o600 });
      await rm(target, { force: true });
    };
  });
});

test('life lock with hardlink never fabricates running state', async (t) => {
  const fixture = await seed(t);
  await assertLockDegraded(fixture, async (f) => {
    const twin = join(f.state, 'runtime-backoff-supervisor-twin.lock');
    await link(f.pathLock, twin);
    return async () => { await rm(twin, { force: true }); };
  });
});

test('life lock with broad permissions never fabricates running state', async (t) => {
  const fixture = await seed(t);
  await assertLockDegraded(fixture, async (f) => {
    await chmod(f.pathLock, 0o644);
    return async () => { await chmod(f.pathLock, 0o600); };
  });
});

test('life lock above the size ceiling never fabricates running state', async (t) => {
  const fixture = await seed(t);
  await assertLockDegraded(fixture, async (f) => rewriteRaw(f.pathLock, 'x'.repeat(5 * 1024)));
});

test('life lock replaced by a directory never fabricates running state', async (t) => {
  const fixture = await seed(t);
  await assertLockDegraded(fixture, async (f) => {
    const original = await readFile(f.pathLock);
    await rm(f.pathLock);
    await mkdir(f.pathLock, { mode: 0o700 });
    return async () => {
      await rm(f.pathLock, { recursive: true, force: true });
      await writeFile(f.pathLock, original, { mode: 0o600 });
    };
  });
});

// ---------------------------------------------------------------------------
// Log/.1 non-consumption controls: no reader consumes them.
// ---------------------------------------------------------------------------

test('forged log and rotation lines are never consumed by status', async (t) => {
  const fixture = await seed(t);
  await assertHealthy(fixture);
  const forgedLine = JSON.stringify({
    tick_at: SENTINEL, dispatch_id: SENTINEL, session_id: SENTINEL,
    outcome: 'created', created_session_id: SENTINEL, automatic_attempt_number: 987654,
  }) + '\n';
  const restoreLog = await rewriteRaw(fixture.pathLog, forgedLine);
  const restoreLog1 = await rewriteRaw(fixture.pathLog1, forgedLine);
  const corrupted = await snapshotTree(fixture.state);
  await assertHealthy(fixture);
  for (const args of [STATUS_TEXT, STATUS_JSON]) {
    const { run, code } = await runArgs(fixture, args);
    assert.equal(code, 0, run.output().stderr);
    assert.equal(run.output().stdout.includes(SENTINEL), false, args.join(' '));
    assert.equal(run.output().stdout.includes(FORGED), false, args.join(' '));
  }
  await assertStateUnchanged(fixture, corrupted);
  await restoreLog();
  await restoreLog1();
  await assertHealthy(fixture);
});

test('log as symlink and oversize are never consumed by status', async (t) => {
  const fixture = await seed(t);
  await assertHealthy(fixture);
  const original = await readFile(fixture.pathLog);
  const target = join(fixture.root, 'outside.log');
  await writeFile(target, SENTINEL + '\n', { mode: 0o600 });
  await rm(fixture.pathLog);
  await symlink(target, fixture.pathLog);
  const corrupted = await snapshotTree(fixture.state);
  await assertHealthy(fixture);
  const text = await runArgs(fixture, STATUS_TEXT);
  assert.equal(text.run.output().stdout.includes(SENTINEL), false);
  await assertStateUnchanged(fixture, corrupted);
  await rm(fixture.pathLog);
  await writeFile(fixture.pathLog, original, { mode: 0o600 });
  await rm(target, { force: true });
  const restoreOversize = await rewriteRaw(fixture.pathLog, logLine(LAST_TICK, 'created'));
  await truncate(fixture.pathLog, 2 * 1024 * 1024);
  await assertHealthy(fixture);
  await restoreOversize();
  await assertHealthy(fixture);
});

// ---------------------------------------------------------------------------
// Absent-state controls and documented residue.
// ---------------------------------------------------------------------------

test('absent status file falls back to the live lock with zero counters', async (t) => {
  const fixture = await seed(t);
  await rm(fixture.pathStatus);
  const before = await snapshotTree(fixture.state);
  const parsed = await statusJson(fixture);
  assert.deepEqual(parsed, {
    running: true, pid: PID, started_at: null, last_tick_at: null, tick_count: 0,
    outcomes: zeroOutcomes, read_only: true,
  });
  await assertStateUnchanged(fixture, before);
});

test('absent life lock reports not-running with the historical counters', async (t) => {
  const fixture = await seed(t);
  await rm(fixture.pathLock);
  const before = await snapshotTree(fixture.state);
  const text = await runArgs(fixture, STATUS_TEXT);
  assert.equal(text.code, 0, text.run.output().stderr);
  assert.ok(text.run.output().stdout.includes('Supervisor: não em execução'));
  assert.ok(text.run.output().stdout.includes('Último tick: ' + LAST_TICK + ' | ticks: ' + TICK_COUNT));
  const parsed = await statusJson(fixture);
  assert.equal(parsed.running, false);
  assert.equal(parsed.pid, null);
  assert.equal(parsed.tick_count, TICK_COUNT);
  await assertStateUnchanged(fixture, before);
});

test('absent status file and life lock read as zeros', async (t) => {
  const fixture = await seed(t);
  await rm(fixture.pathStatus);
  await rm(fixture.pathLock);
  const parsed = await statusJson(fixture);
  assert.deepEqual(parsed, {
    running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0,
    outcomes: zeroOutcomes, read_only: true,
  });
});

test('missing state directory reads as zeros at the reader boundary', async (t) => {
  const fixture = await seed(t);
  const missing = join(fixture.root, 'never-created');
  assert.deepEqual(await readSupervisorStatus(missing), {
    running: false, pid: null, started_at: null, last_tick_at: null, tick_count: 0, outcomes: zeroOutcomes,
  });
});

// Documented residue: status+lock coherently re-forged in the exact writer
// formats with the live pid are indistinguishable from legitimate state for
// a local reader — there is no signature outside the local state. Pinned as
// exact reader behavior, as in Frentes 79–84.
test('coherently re-forged status and lock in writer formats are indistinguishable (documented residue)', async (t) => {
  const fixture = await seed(t);
  const forgedStatus = healthyStatus();
  forgedStatus.tick_count = 42;
  forgedStatus.started_at = '2026-12-16T00:00:00.000Z';
  forgedStatus.last_tick_at = '2026-12-16T00:05:00.000Z';
  (forgedStatus.outcomes as Record<string, number>).created = 42;
  await writeFile(fixture.pathStatus, statusPretty(forgedStatus), { mode: 0o600 });
  await writeFile(fixture.pathLock, lockCompact(PID, '2026-12-16T00:00:00.000Z'), { mode: 0o600 });
  const parsed = await statusJson(fixture);
  assert.equal(parsed.running, true);
  assert.equal(parsed.pid, PID);
  assert.equal(parsed.tick_count, 42);
  assert.equal(parsed.started_at, '2026-12-16T00:00:00.000Z');
  assert.equal(parsed.outcomes.created, 42);
});
