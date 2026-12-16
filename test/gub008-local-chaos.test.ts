import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EgressPolicyEvaluator } from '../src/egress-policy.js';
import { isPublicAddress } from '../src/egress-proxy.js';
import {
  FORBIDDEN_OWNER_RUNTIME_ARGS,
  parseOwnerRuntimeProfiles,
  type OwnerRuntimeProfile,
} from '../src/owner-runtime-profile.js';
import { ownerRuntimeExecutionPlan, validateClaudeOwnerSettings } from '../src/owner-runtime-home.js';
import {
  CREDENTIAL_HOME_PATHS,
  assertNoCredentialMounts,
  bwrapBindSources,
  findHomeCredentials,
} from '../src/credential-paths.js';
import { DurableOwnerQuotaGate, type QuotaRegistration } from '../src/durable-owner-quota.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

// Offline chaos re-probe over the LOCAL surfaces of GUB-008 slices 1–8 (front C3-7, docs/34):
// egress policy evaluator (slice 1), owner profile manifest (slices 2–3), quota gates (slice 3
// and #147), credential-path guards (#145), CONNECT address policy (slice 6) and the owner
// execution plan + versioned settings (slices 3–4/7). Ruler from fronts 72/76–96: corrupted,
// truncated or hostile inputs and persisted state must fail closed or be rejected — the
// evaluator never throws, parsers never accept a mutated dangerous document, ledger corruption
// never invents quota state, and no bind ever exposes a credential path. No VPS, no real
// network, no credentials, no hooks: everything runs against temp directories and pure functions.

const DELETE = Symbol('delete');
const PROFILE_ID = 'claude-owner-subscription';
const START = Date.parse('2026-12-16T06:00:00.000Z');
const NOW = new Date('2026-12-16T01:00:00.000Z');

type Path = readonly (string | number)[];

function getAt(root: unknown, path: Path): unknown {
  let node: unknown = root;
  for (const key of path) {
    node = Array.isArray(node) ? node[key as number] : (node as Record<string, unknown>)[key as string];
  }
  return node;
}

function writeAt(root: unknown, path: Path, value: unknown): void {
  let node: unknown = root;
  for (let i = 0; i < path.length - 1; i += 1) {
    const key = path[i]!;
    node = Array.isArray(node) ? node[key as number] : (node as Record<string, unknown>)[key as string];
  }
  const last = path[path.length - 1]!;
  if (value === DELETE) {
    if (Array.isArray(node)) node.splice(last as number, 1);
    else delete (node as Record<string, unknown>)[last as string];
  } else if (Array.isArray(node)) node[last as number] = value;
  else (node as Record<string, unknown>)[last as string] = value;
}

/** Deterministic paths of a document, breadth-limited so the probe stays fast and stable. */
function objectPaths(value: unknown, prefix: Path = [], depth = 0): readonly Path[] {
  if (depth > 2) return [];
  if (Array.isArray(value)) {
    if (value.length === 0) return [];
    return objectPaths(value[0], [...prefix, 0], depth + 1);
  }
  if (typeof value !== 'object' || value === null) return [];
  const paths: Path[] = [];
  for (const key of Object.keys(value)) {
    const path: Path = [...prefix, key];
    paths.push(path);
    for (const nested of objectPaths((value as Record<string, unknown>)[key], path, depth + 1)) {
      paths.push(nested);
    }
  }
  return paths;
}

/** Type-confusion variants for a mutated field. */
function flips(value: unknown): readonly unknown[] {
  if (typeof value === 'string') return [42, true, {}, []];
  if (typeof value === 'number') return ['x', true, null];
  if (typeof value === 'boolean') return ['x', 0, null];
  if (Array.isArray(value)) return [{}, 'x', null, 42];
  if (value === null) return ['x', 42];
  return ['x', 42, null, []];
}

function mutationsOf(base: unknown): readonly { readonly label: string; readonly value: unknown }[] {
  const mutations: { label: string; value: unknown }[] = [{ label: 'delete', value: DELETE }, { label: 'null', value: null }];
  for (const path of objectPaths(base)) {
    for (const value of flips(getAt(base, path))) {
      mutations.push({ label: `${path.join('.')}=${JSON.stringify(value) ?? String(value)}`, value });
    }
  }
  return mutations;
}

// ---------- GUB-008 slice 1: egress policy evaluator never throws under corruption ----------

function httpInput(): unknown {
  return {
    version: 1,
    policy: {
      policy_id: 'p1',
      revision: 1,
      workspace_id: 'ws1',
      profile_id: 'prof1',
      default_action: 'deny',
      destinations: [{
        destination_id: 'd1',
        connection_id: 'c1',
        host: 'api.anthropic.com',
        port: 443,
        path_prefixes: ['/v1'],
        methods: ['GET', 'POST'],
        allow_query: false,
        max_body_bytes: 1024,
      }],
    },
    grants: [{
      grant_id: 'g1',
      connection_id: 'c1',
      workspace_id: 'ws1',
      status: 'active',
      not_before: '2026-12-16T00:00:00.000Z',
      expires_at: '2027-01-01T00:00:00.000Z',
    }],
    request: {
      request_id: 'r1',
      session_id: 's1',
      workspace_id: 'ws1',
      profile_id: 'prof1',
      destination_id: 'd1',
      grant_id: 'g1',
      method: 'GET',
      url: 'https://api.anthropic.com/v1/messages',
      header_names: ['accept'],
      body_bytes: 0,
    },
  };
}

function connectInput(): unknown {
  return {
    version: 1,
    policy: {
      policy_id: 'p1',
      revision: 1,
      workspace_id: 'ws1',
      profile_id: 'prof1',
      mode: 'connect',
      default_action: 'deny',
      hosts: [{ destination_id: 'd1', host: 'api.anthropic.com', port: 443 }],
    },
    request: {
      request_id: 'r1',
      session_id: 's1',
      workspace_id: 'ws1',
      profile_id: 'prof1',
      authority: 'api.anthropic.com:443',
    },
  };
}

test('egress evaluator: systematic mutations never throw and always answer', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  const base = httpInput();
  assert.equal(evaluator.evaluate(base).reason, 'allowed', 'baseline must be allowed');

  const evaluateSafe = (mutated: unknown): ReturnType<EgressPolicyEvaluator['evaluate']> => {
    try {
      return evaluator.evaluate(mutated);
    } catch (err) {
      return assert.fail(`evaluate must never throw: ${String(err)}`);
    }
  };
  const mutations = mutationsOf(base);
  for (const mutation of mutations) {
    const mutated = structuredClone(base);
    if (mutation.label === 'delete') delete (mutated as Record<string, unknown>).version;
    else if (mutation.label === 'null') (mutated as Record<string, unknown>).version = null;
    else writeAt(mutated, pathOfLabel(mutation.label), mutation.value);
    const decision = evaluateSafe(mutated);
    assert.equal(typeof decision.allowed, 'boolean', `boolean verdict: ${mutation.label}`);
    assert.equal(typeof decision.reason, 'string', `string reason: ${mutation.label}`);
    assert.ok(Number.isInteger(decision.audit_sequence), `audit sequence: ${mutation.label}`);
    assert.equal(decision.allowed, decision.reason === 'allowed', `allowed iff reason allowed: ${mutation.label}`);
  }
  assert.equal(evaluator.auditLog.length, 1 + mutations.length, 'every evaluation is audited exactly once');
  assert.ok(Object.isFrozen(evaluator.auditLog), 'audit log stays frozen');
});

/** Reverse of mutationsOf labels: the path is everything before the first '='. */
function pathOfLabel(label: string): Path {
  return label.slice(0, label.indexOf('=')).split('.').map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
}

test('egress evaluator: dangerous field tampering is denied, never allowed', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  const base = httpInput() as Record<string, unknown>;

  const dangerous: readonly { readonly label: string; readonly mutate: (input: Record<string, unknown>) => void }[] = [
    { label: 'cross-workspace request', mutate: (i) => writeAt(i, ['request', 'workspace_id'], 'ws2') },
    { label: 'foreign destination', mutate: (i) => writeAt(i, ['request', 'destination_id'], 'd2') },
    { label: 'host mismatch in url', mutate: (i) => writeAt(i, ['request', 'url'], 'https://statsig.anthropic.com/v1/messages') },
    { label: 'control character in url', mutate: (i) => writeAt(i, ['request', 'url'], 'https://api.anthropic.com/v1\u0000/messages') },
    { label: 'encoded traversal in url', mutate: (i) => writeAt(i, ['request', 'url'], 'https://api.anthropic.com/%2e%2e/v1') },
    { label: 'credentials in url', mutate: (i) => writeAt(i, ['request', 'url'], 'https://user:pass@api.anthropic.com/v1/messages') },
    { label: 'plain http scheme', mutate: (i) => writeAt(i, ['request', 'url'], 'http://api.anthropic.com/v1/messages') },
    { label: 'ip literal host', mutate: (i) => writeAt(i, ['request', 'url'], 'https://1.2.3.4/v1/messages') },
    { label: 'port mismatch', mutate: (i) => writeAt(i, ['request', 'url'], 'https://api.anthropic.com:8443/v1/messages') },
    { label: 'unallowed method', mutate: (i) => writeAt(i, ['request', 'method'], 'DELETE') },
    { label: 'credential header', mutate: (i) => writeAt(i, ['request', 'header_names'], ['authorization']) },
    { label: 'body on read method', mutate: (i) => writeAt(i, ['request', 'body_bytes'], 1) },
    { label: 'revoked grant', mutate: (i) => writeAt(i, ['grants', 0, 'status'], 'revoked') },
    { label: 'expired grant', mutate: (i) => writeAt(i, ['grants', 0, 'expires_at'], '2026-01-01T00:00:00.000Z') },
    { label: 'not yet valid grant', mutate: (i) => writeAt(i, ['grants', 0, 'not_before'], '2027-01-01T00:00:00.000Z') },
    { label: 'grant bound to other connection', mutate: (i) => writeAt(i, ['grants', 0, 'connection_id'], 'c2') },
    { label: 'extra top-level key', mutate: (i) => writeAt(i, ['extra'], 1) },
    { label: 'version bump', mutate: (i) => writeAt(i, ['version'], 2) },
  ];
  for (const probe of dangerous) {
    const mutated = structuredClone(base);
    probe.mutate(mutated);
    const decision = evaluator.evaluate(mutated);
    assert.equal(decision.allowed, false, `denied: ${probe.label}`);
    assert.notEqual(decision.reason, 'allowed', `explicit reason: ${probe.label}`);
  }
});

test('egress evaluator: CONNECT mutations never throw and hostile authorities are denied', () => {
  const evaluator = new EgressPolicyEvaluator({ now: () => NOW });
  const base = connectInput();
  assert.equal(evaluator.evaluateConnect(base).reason, 'allowed', 'baseline must be allowed');

  const evaluateConnectSafe = (mutated: unknown): ReturnType<EgressPolicyEvaluator['evaluateConnect']> => {
    try {
      return evaluator.evaluateConnect(mutated);
    } catch (err) {
      return assert.fail(`evaluateConnect must never throw: ${String(err)}`);
    }
  };
  const mutations = mutationsOf(base);
  for (const mutation of mutations) {
    const mutated = structuredClone(base);
    if (mutation.label === 'delete') delete (mutated as Record<string, unknown>).version;
    else if (mutation.label === 'null') (mutated as Record<string, unknown>).version = null;
    else writeAt(mutated, pathOfLabel(mutation.label), mutation.value);
    const decision = evaluateConnectSafe(mutated);
    assert.equal(typeof decision.allowed, 'boolean', `boolean verdict: ${mutation.label}`);
    assert.equal(typeof decision.reason, 'string', `string reason: ${mutation.label}`);
    assert.equal(decision.allowed, decision.reason === 'allowed', `allowed iff reason allowed: ${mutation.label}`);
  }
  assert.equal(evaluator.auditLog.length, 1 + mutations.length, 'every CONNECT evaluation is audited exactly once');

  const hostile: readonly (readonly [string, string])[] = [
    ['other host', 'statsig.anthropic.com:443'],
    ['other port', 'api.anthropic.com:8443'],
    ['ip literal', '1.2.3.4:443'],
    ['ipv6 literal', '[2606:4700::1111]:443'],
    ['userinfo', 'user@api.anthropic.com:443'],
    ['path smuggle', 'api.anthropic.com:443/other'],
    ['space', 'api.anthropic.com: 443'],
    ['empty', ''],
    ['missing port', 'api.anthropic.com'],
    ['huge port', 'api.anthropic.com:99999'],
  ];
  for (const [label, authority] of hostile) {
    const mutated = structuredClone(base) as Record<string, unknown>;
    writeAt(mutated, ['request', 'authority'], authority);
    const decision = evaluator.evaluateConnect(mutated);
    assert.equal(decision.allowed, false, `denied: ${label}`);
  }
});

// ---------- GUB-008 slice 6: public-address guard refuses alternative encodings ----------

test('isPublicAddress: alternative and hostile encodings never pass', () => {
  const refused: readonly string[] = [
    '127.0.0.1', '0x7f.0.0.1', '2130706433', '127.1', '0177.0.0.1', '0.0.0.0', '255.255.255.255',
    '10.0.0.1', '192.168.0.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '198.18.0.1',
    '198.51.100.1', '203.0.113.1', '224.0.0.1',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
    '2001:db8::1', '2002:c000:0234::1', '64:ff9b::1.2.3.4', '3fff:1::1',
    '', 'not-an-ip', '1.2.3', '1.2.3.4.5', '1.2.3.4 ', ' 1.2.3.4',
  ];
  for (const address of refused) {
    assert.equal(isPublicAddress(address), false, `refused: ${JSON.stringify(address)}`);
  }
  const accepted: readonly string[] = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700::1111', '2a00:1450::1'];
  for (const address of accepted) {
    assert.equal(isPublicAddress(address), true, `accepted: ${address}`);
  }
});

// ---------- GUB-008 slices 2–3: owner profile manifest fails closed under mutation ----------

function claude(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: PROFILE_ID,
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
    invocation_args: ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk'],
    environment: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    egress_hosts: ['api.anthropic.com'],
    limits: { max_concurrency: 1, max_auto_turns: 6, on_quota_exhausted: 'pause' },
    ...overrides,
  };
}

function agy(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'antigravity-owner-subscription',
    runtime: 'antigravity',
    owner_id: 'owner-user',
    unix_user: 'gubern-agy',
    executable: '/usr/local/bin/agy',
    verified_version: '1.5.31',
    credential_custody: 'cli_managed',
    workspace_ids: ['gubern'],
    login_command: ['login', '--no-browser'],
    status_command: ['login', '--status'],
    quota_command: ['usage', '--json'],
    invocation_args: ['--print', '--output-format', 'json'],
    environment: {},
    egress_hosts: ['cloudcode-pa.googleapis.com'],
    limits: { max_concurrency: 1, max_auto_turns: 6, on_quota_exhausted: 'pause' },
    ...overrides,
  };
}

function doc(...profiles: Record<string, unknown>[]): unknown {
  return { version: 1, profiles };
}

const RESERVED_USERS = ['root', 'daemon', 'bin', 'sys', 'nobody', 'www-data'];

function assertProfileInvariants(profile: OwnerRuntimeProfile): void {
  assert.match(profile.unix_user, /^[a-z_][a-z0-9_-]{0,31}$/, 'unix_user shape holds');
  assert.ok(!RESERVED_USERS.includes(profile.unix_user), 'unix_user is never reserved');
  assert.ok(
    profile.executable.startsWith('/usr/') || profile.executable.startsWith('/bin/') || profile.executable.startsWith('/sbin/')
      || profile.executable === `/home/${profile.unix_user}/.local/bin/${profile.executable.split('/').pop()}`,
    'executable stays under an allowed root',
  );
  for (const arg of profile.invocation_args) {
    assert.ok(!FORBIDDEN_OWNER_RUNTIME_ARGS.includes(arg), `no forbidden arg: ${arg}`);
    assert.ok(!arg.startsWith('--dangerously'), `no dangerous arg: ${arg}`);
  }
  for (const host of profile.egress_hosts) {
    assert.ok(host !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(host), `egress host is a public name: ${host}`);
  }
  assert.equal(profile.credential_custody, 'cli_managed');
  assert.equal(profile.limits.on_quota_exhausted, 'pause');
  assert.ok(profile.limits.max_concurrency >= 1 && profile.limits.max_concurrency <= 2);
  assert.ok(profile.limits.max_auto_turns >= 1 && profile.limits.max_auto_turns <= 10);
}

test('owner profile manifest: systematic mutations fail closed or keep every invariant', () => {
  const base = doc(claude(), agy());
  assert.equal(parseOwnerRuntimeProfiles(base).length, 2, 'baseline document parses');
  const probe = structuredClone(base) as { profiles: Record<string, unknown>[] };
  writeAt(probe, pathOfLabel('profiles.0.owner_id=42'), 42);
  assert.equal(probe.profiles[0]!.owner_id, 42, 'label→path round-trip mutates the intended field');

  const mutations = mutationsOf(base);
  assert.ok(mutations.length >= 40, `systematic coverage is non-trivial (${mutations.length} mutations)`);
  for (const mutation of mutations) {
    const mutated = structuredClone(base);
    if (mutation.label === 'delete') delete (mutated as Record<string, unknown>).version;
    else if (mutation.label === 'null') (mutated as Record<string, unknown>).version = null;
    else writeAt(mutated, pathOfLabel(mutation.label), mutation.value);
    let profiles: readonly OwnerRuntimeProfile[];
    try {
      profiles = parseOwnerRuntimeProfiles(mutated);
    } catch {
      continue; // rejected: fail closed, exactly what the ruler demands
    }
    // A parser accepting a mutated document must still expose only invariant-intact profiles.
    for (const profile of profiles) assertProfileInvariants(profile);
  }
});

test('owner profile manifest: dangerous values are rejected outright', () => {
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ unix_user: 'root' }))), /unix_user/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ unix_user: 'daemon' }))), /unix_user/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ executable: '/home/other/.local/bin/claude' }))), /executable/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ executable: '/tmp/claude' }))), /executable/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ executable: '/usr/local/bin/../bin/claude' }))), /executable/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ invocation_args: ['-p', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions'] }))), /proibido/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ invocation_args: ['-p', '--output-format', 'stream-json', '--verbose', 'login'] }))), /proibido/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ invocation_args: ['-p', '--output-format', 'stream-json'] }))), /verbose/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ environment: { ANTHROPIC_API_KEY: 'sk-ant-x' } }))), /recusada/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ environment: { MY_TOKEN: 'x' } }))), /recusada/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ egress_hosts: ['api.anthropic.com', 'localhost'] }))), /egress_hosts/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ egress_hosts: ['api.anthropic.com', '10.0.0.1'] }))), /egress_hosts/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ limits: { max_concurrency: 8, max_auto_turns: 6, on_quota_exhausted: 'pause' } }))), /limits/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude({ limits: { max_concurrency: 1, max_auto_turns: 6, on_quota_exhausted: 'continue' } }))), /limits/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude(), claude({ id: 'other', unix_user: 'gubern-claude' }))), /compartilhado/);
  assert.throws(() => parseOwnerRuntimeProfiles(doc(claude(), agy({ owner_id: 'someone-else' }))), /único owner_id/);
});

// ---------- GUB-008/#147: durable owner quota fails closed on ledger corruption ----------

async function registrations(maxExecutions = 10): Promise<QuotaRegistration[]> {
  const profiles = parseOwnerRuntimeProfiles(doc(claude()));
  const profile = profiles[0]!;
  return [{ profile, windows: [{ window_id: 'one-hour', window_ms: 60 * 60 * 1000, max_executions: maxExecutions }] }];
}

async function quotaFixture(): Promise<{ readonly state: string; readonly ledgerPath: string }> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-quota-chaos-'));
  return { state, ledgerPath: join(state, 'events', 'ledger.ndjson') };
}

test('durable owner quota: invalid JSON in the ledger fails closed', async (t) => {
  const { state, ledgerPath } = await quotaFixture();
  t.after(() => rm(state, { recursive: true, force: true }));

  const gate = await DurableOwnerQuotaGate.open(state, { registrations: await registrations(), now: () => new Date(START) });
  await gate.recordStart(PROFILE_ID, 'task-a', 'exec-1', false);

  const original = await (await import('node:fs/promises')).readFile(ledgerPath, 'utf8');
  await writeFile(ledgerPath, original + '{corrupt\n');
  await assert.rejects(
    async () => DurableOwnerQuotaGate.open(state, { registrations: await registrations(), now: () => new Date(START) }),
    /json inválido|inválido|corrupt|hash/i,
    'invalid JSON must fail closed',
  );
});

test('durable owner quota: tampered record hash fails closed', async (t) => {
  const { state, ledgerPath } = await quotaFixture();
  t.after(() => rm(state, { recursive: true, force: true }));

  const gate = await DurableOwnerQuotaGate.open(state, { registrations: await registrations(), now: () => new Date(START) });
  await gate.recordStart(PROFILE_ID, 'task-a', 'exec-1', false);

  const original = await (await import('node:fs/promises')).readFile(ledgerPath, 'utf8');
  const lines = original.trim().split('\n');
  const record = JSON.parse(lines[lines.length - 1]!) as Record<string, unknown>;
  record.record_hash = '0'.repeat(64);
  lines[lines.length - 1] = JSON.stringify(record);
  await writeFile(ledgerPath, lines.join('\n') + '\n');
  await assert.rejects(
    async () => DurableOwnerQuotaGate.open(state, { registrations: await registrations(), now: () => new Date(START) }),
    /hash|diverg|corrupt|inválido/i,
    'tampered hash must fail closed',
  );
});

test('durable owner quota: truncated ledger never invents a finish', async (t) => {
  const { state, ledgerPath } = await quotaFixture();
  t.after(() => rm(state, { recursive: true, force: true }));

  const gate = await DurableOwnerQuotaGate.open(state, { registrations: await registrations(1), now: () => new Date(START) });
  await gate.recordStart(PROFILE_ID, 'task-a', 'exec-1', false);
  await gate.recordFinish(PROFILE_ID, 'exec-1');

  const original = await (await import('node:fs/promises')).readFile(ledgerPath, 'utf8');
  const lines = original.trim().split('\n');
  assert.equal(lines.length, 2, 'start and finish are both persisted');
  await writeFile(ledgerPath, lines.slice(0, lines.length - 1).join('\n') + '\n');

  // Losing only the finish must replay exec-1 as still running: no free slot is invented.
  const truncated = await DurableOwnerQuotaGate.open(state, { registrations: await registrations(1), now: () => new Date(START) });
  const decision = await truncated.canStart(PROFILE_ID, 'task-b', false);
  assert.equal(decision.reason, 'concurrency_limit', 'truncation replays the survivor as running');
  const replayed = await readEventLedger(state);
  assert.equal(replayed.length, 1, 'replay matches the truncated ledger exactly');
});

test('durable owner quota: rewritten ledger detected on the next sync of a live gate', async (t) => {
  const { state, ledgerPath } = await quotaFixture();
  t.after(() => rm(state, { recursive: true, force: true }));

  const gate = await DurableOwnerQuotaGate.open(state, { registrations: await registrations(), now: () => new Date(START) });
  await gate.recordStart(PROFILE_ID, 'task-a', 'exec-1', false);

  const original = await (await import('node:fs/promises')).readFile(ledgerPath, 'utf8');
  const lines = original.trim().split('\n');
  await writeFile(ledgerPath, lines.slice(0, Math.max(0, lines.length - 1)).join('\n') + (lines.length > 1 ? '\n' : ''));

  await assert.rejects(() => gate.sync(), /divergiu/i, 'a gate that already synced refuses a rewritten ledger');
});

test('durable owner quota: hostile events are rejected per event without killing the gate', async (t) => {
  const { state } = await quotaFixture();
  t.after(() => rm(state, { recursive: true, force: true }));

  const at = new Date(START).toISOString();
  await appendLedgerEvent(state, {
    event_type: 'owner.quota.strange',
    actor_type: 'system',
    actor_id: 'gubern-chaos',
    payload: { profile_id: PROFILE_ID, at },
  });
  await appendLedgerEvent(state, {
    event_type: 'owner.quota.started',
    actor_type: 'system',
    actor_id: 'gubern-chaos',
    payload: { profile_id: PROFILE_ID, task_id: 'task-a', execution_id: 'exec-1' },
  });
  await appendLedgerEvent(state, {
    event_type: 'owner.quota.started',
    actor_type: 'system',
    actor_id: 'gubern-chaos',
    payload: { profile_id: PROFILE_ID, task_id: 'task-b', execution_id: 'exec-2', automatic: 'yes', at },
  });
  await appendLedgerEvent(state, {
    event_type: 'owner.quota.exhausted',
    actor_type: 'system',
    actor_id: 'gubern-chaos',
    payload: { profile_id: PROFILE_ID, reset_at: 42, source: 'attacker', at },
  });

  const gate = await DurableOwnerQuotaGate.open(state, { registrations: await registrations(), now: () => new Date(START) });
  const reasons = new Set(gate.rejections.map((rejection) => rejection.reason));
  assert.ok(reasons.has('unknown_event'), `unknown event rejected: ${[...reasons]}`);
  assert.ok(reasons.has('malformed'), `malformed payloads rejected: ${[...reasons]}`);
  assert.ok(gate.rejections.length >= 3, 'every hostile event leaves a rejection record');
  const decision = await gate.canStart(PROFILE_ID, 'task-c', false);
  assert.equal(decision.allowed, true, 'no hostile event was applied; the slot is still free');
});

// ---------- GUB-008/#145: credential-path guards resist normalization attacks ----------

test('credential mounts: normalization and parsing attacks fail closed', () => {
  const homes = ['/home/alice'];
  const attacks: readonly (readonly string[])[] = [
    ['--ro-bind', '/home/alice/.ssh', '/x'],
    ['--ro-bind', '/home/alice/.ssh/', '/x'],
    ['--bind', '//home//alice//.ssh', '/x'],
    ['--bind', '/home/alice/./.ssh', '/x'],
    ['--bind', '/home/alice/../alice/.ssh', '/x'],
    ['--dev-bind', '/home/alice', '/x'],
    ['--dev-bind', '/home', '/x'],
    ['--bind', '/', '/x'],
    ['--bind-try', '/home/alice/.aws', '/x'],
    ['--bind', '/home/alice/.config/gh', '/x'],
    ['--bind', '/home/alice/.docker/config.json', '/x'],
  ];
  for (const args of attacks) {
    assert.throws(() => assertNoCredentialMounts(args, homes), /credencial|relativa|incompleto/i, `refused: ${args.join(' ')}`);
  }

  assert.throws(() => assertNoCredentialMounts(['--bind', '/x'], homes), /incompleto/i, 'incomplete bind refused');
  assert.throws(() => assertNoCredentialMounts(['--ro-bind'], homes), /incompleto/i, 'flag without operands refused');
  assert.throws(() => assertNoCredentialMounts(['--bind', 'relative/path', '/x'], homes), /relativa/i, 'relative source refused');
  assert.throws(
    () => assertNoCredentialMounts(['--ro-bind', '/home/alice', '/x'], homes),
    /credencial/i,
    'whole HOME without audit refused',
  );
  assert.doesNotThrow(
    () => assertNoCredentialMounts(['--ro-bind', '/home/alice', '/x'], homes, '/home/alice'),
    'the audited HOME is the only mountable home',
  );
  assert.doesNotThrow(
    () => assertNoCredentialMounts(['--ro-bind', '/home/alice/', '/x'], homes, '/home/alice'),
    'audited HOME matches with a trailing slash',
  );
  assert.doesNotThrow(
    () => assertNoCredentialMounts(['--', '--bind', '/home/alice/.ssh', '/x'], homes),
    'nothing after the -- separator is a bind',
  );
  assert.doesNotThrow(
    () => assertNoCredentialMounts(['--ro-bind', '/home/alice/Documents', '/x'], homes),
    'a sibling directory that holds no credential is fine',
  );

  assert.deepEqual(
    bwrapBindSources(['--bind', '/a', '/b', '--ro-bind-try', '/c', '/d', '--', '--dev-bind', '/e', '/f']),
    ['/a', '/c'],
    'sources are collected in order and stop at --',
  );
  assert.ok(Object.isFrozen(CREDENTIAL_HOME_PATHS), 'the credential path list is frozen');
  assert.throws(() => (CREDENTIAL_HOME_PATHS as string[]).push('.x'), TypeError, 'the list cannot grow');
});

test('credential audit: symlinks count and broken targets are still found', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'gubern-cred-home-'));
  t.after(() => rm(home, { recursive: true, force: true }));

  await symlink('/nonexistent/target', join(home, '.ssh'));
  await writeFile(join(home, '.env'), 'X=1');

  const found = await findHomeCredentials(home);
  assert.ok(found.includes('.ssh'), 'a symlink counts even when broken');
  assert.ok(found.includes('.env'), 'a plain file counts');
  assert.ok(!found.includes('.gnupg'), 'absent entries are not reported');
});

// ---------- GUB-008 slices 3–4/7: execution plan and settings resist hostile input ----------

function profile(): OwnerRuntimeProfile {
  return parseOwnerRuntimeProfiles(doc(claude()))[0]!;
}

const WORKTREE = '/srv/gubern-owner';

test('owner execution plan: hostile worktrees, firewalls and workers fail closed', () => {
  const base = { profile: profile(), workspace_id: 'gubern', worktree_path: WORKTREE, firewall_verified: true };
  const plan = ownerRuntimeExecutionPlan(base);
  assert.equal(plan.network, 'uid_firewall_verified');
  assert.deepEqual(plan.bwrap_args, [
    '--bind', plan.home, plan.home,
    '--bind', WORKTREE, '/workspace',
    '--chdir', '/workspace',
    '--setenv', 'HOME', plan.home,
  ]);
  assert.doesNotThrow(
    () => assertNoCredentialMounts(plan.bwrap_args, ['/home/alice', '/root', plan.home], plan.home),
    'the real plan never mounts a credential path',
  );

  const hostileWorktrees: readonly (readonly [string, string])[] = [
    ['overlaps home exactly', '/home/gubern-claude'],
    ['inside home', '/home/gubern-claude/work'],
    ['contains home', '/home'],
    ['dot segment', '/srv/gubern/../gubern'],
    ['relative', 'srv/gubern'],
    ['control character', '/srv/guber\x00n'],
    ['too long', `/${'a'.repeat(5000)}`],
    ['empty-ish', '//'],
  ];
  for (const [label, worktree_path] of hostileWorktrees) {
    assert.throws(
      () => ownerRuntimeExecutionPlan({ ...base, worktree_path }),
      /Worktree|sobrepor/i,
      `refused: ${label}`,
    );
  }

  assert.throws(
    () => ownerRuntimeExecutionPlan({ ...base, firewall_verified: false }),
    /Firewall/i,
    'no execution without the verified UID firewall',
  );
  assert.throws(
    () => ownerRuntimeExecutionPlan({ ...base, workspace_id: 'other' }),
    /Workspace fora/i,
    'workspace outside the profile refused',
  );

  const hostileWorkers: readonly (readonly [string, string])[] = [
    ['relative', 'gubern-claude-worker'],
    ['outside system roots', '/home/gubern-claude/gubern-claude-worker'],
    ['wrong name', '/usr/local/bin/claude-worker'],
    ['traversal', '/usr/local/bin/../bin/gubern-claude-worker'],
    ['uppercase', '/usr/local/bin/Gubern-Claude-Worker'],
  ];
  for (const [label, executable] of hostileWorkers) {
    assert.throws(
      () => ownerRuntimeExecutionPlan({ ...base, worker: { executable } }),
      /Worker/i,
      `refused worker: ${label}`,
    );
  }

  const withWorker = ownerRuntimeExecutionPlan({ ...base, worker: { executable: '/usr/local/bin/gubern-claude-worker' } });
  assert.deepEqual(
    withWorker.argv.slice(0, 4),
    ['/usr/local/bin/gubern-claude-worker', '--protocol', 'gubern.runtime.v2', '--'],
    'the worker wraps the CLI under the v2 protocol',
  );
  assert.equal(withWorker.argv[4], base.profile.executable);
});

function validPermissions(): Record<string, unknown> {
  return {
    defaultMode: 'dontAsk',
    disableBypassPermissionsMode: 'disable',
    denyInsteadOfPrompting: true,
    allow: [],
    deny: [],
  };
}

function validSettings(): Record<string, unknown> {
  return {
    permissions: validPermissions(),
    disableAllHooks: true,
    enableAllProjectMcpServers: false,
    skipWebFetchPreflight: true,
    cleanupPeriodDays: 30,
    env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  };
}

test('owner settings: every systematic mutation fails closed', () => {
  const base = validSettings();
  validateClaudeOwnerSettings(structuredClone(base));

  const mutations = mutationsOf(base);
  for (const mutation of mutations) {
    const mutated = structuredClone(base);
    if (mutation.label === 'delete') delete (mutated as Record<string, unknown>).permissions;
    else if (mutation.label === 'null') (mutated as Record<string, unknown>).permissions = null;
    else writeAt(mutated, pathOfLabel(mutation.label), mutation.value);
    assert.throws(
      () => validateClaudeOwnerSettings(mutated),
      /settings|permissions|env|permitida|inválid|precisa|deve|Valor/i,
      `mutation refused: ${mutation.label}`,
    );
  }
});

test('owner settings: dangerous documents are rejected outright', () => {
  assert.throws(() => validateClaudeOwnerSettings(null), /settings.json/i);
  assert.throws(() => validateClaudeOwnerSettings('x'), /settings.json/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), hooks: {} }), /não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), apiKeyHelper: 'x' }), /não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), statusLine: {} }), /não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), mcpServers: {} }), /não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), permissions: null }), /permissions obrigatório/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), env: null }), /env obrigatório/i);
  assert.throws(() => validateClaudeOwnerSettings({
    ...validSettings(),
    permissions: { ...validPermissions(), defaultMode: 'ask' },
  }), /defaultMode/i);
  assert.throws(() => validateClaudeOwnerSettings({
    ...validSettings(),
    permissions: { ...validPermissions(), allow: ['Bash'] },
  }), /Bash/);
  assert.throws(() => validateClaudeOwnerSettings({
    ...validSettings(),
    permissions: { ...validPermissions(), allow: ['Bash(*)'] },
  }), /Bash/);
  assert.throws(() => validateClaudeOwnerSettings({
    ...validSettings(),
    permissions: { ...validPermissions(), allow: ['mcp__x'] },
  }), /MCP/);
  assert.throws(() => validateClaudeOwnerSettings({
    ...validSettings(),
    permissions: { ...validPermissions(), deny: [''], ...{} },
  }), /deny inválido/i);
  assert.throws(() => validateClaudeOwnerSettings({
    ...validSettings(),
    permissions: { ...validPermissions(), allow: new Array(129).fill('WebFetch') },
  }), /allow inválido/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), env: { ANTHROPIC_API_KEY: 'x' } }), /Variável não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), env: { MY_SESSION_TOKEN: 'x' } }), /Variável não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), env: { CLAUDE_CONFIG_DIR: '/x' } }), /Variável não permitida/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), env: {} }), /precisa de CLAUDE_CODE_DISABLE/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), cleanupPeriodDays: 0 }), /cleanupPeriodDays/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), cleanupPeriodDays: 31 }), /cleanupPeriodDays/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), disableAllHooks: false }), /disableAllHooks/i);
  assert.throws(() => validateClaudeOwnerSettings({ ...validSettings(), enableAllProjectMcpServers: true }), /enableAllProjectMcpServers/i);
});
