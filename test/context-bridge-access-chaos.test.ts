// C6-10 (GUB-017): direct chaos surface for src/context-bridge-access.ts.
// Pre-existing coverage (not repeated): test/context-bridge.test.ts pins each
// named permission wrapper against the other grants and the reversed pair;
// test/remaining-catalogs-chaos.test.ts pins bridge-access.yaml content
// vectors through the CLI; test/context-bridge-chaos.test.ts pins the
// persisted work-request records. The gap covered here is the direct surface:
// parse coercions and boundaries, authorize() with impossible or hand-crafted
// inputs (never a raw TypeError, never a silent cross-workspace allow), and
// loadContextBridgeAccess() file conditions with stable errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  authorizeContextBridgeRead,
  authorizeContextBridgeWorkRequestComment,
  authorizeContextBridgeWorkRequestCommentRead,
  authorizeContextBridgeWorkRequestCreate,
  authorizeContextBridgeWorkRequestPlan,
  authorizeContextBridgeWorkRequestPlanRead,
  authorizeContextBridgeWorkRequestRead,
  authorizeContextBridgeWorkRequestReview,
  authorizeContextBridgeWorkRequestReviewRead,
  loadContextBridgeAccess,
  parseContextBridgeAccess,
  type ContextBridgeGrant,
  type ContextBridgePermission,
} from '../src/context-bridge-access.js';

const SENTINEL = 'sentinela-chaos88';
const PERMISSIONS: readonly ContextBridgePermission[] = [
  'project.capabilities.read',
  'project.metrics.read',
  'project.work_request.create',
  'project.work_request.read',
  'project.work_request.review',
  'project.work_request.plan',
  'project.work_request.comment',
  'project.work_request.comment.read',
  'project.work_request.review.read',
  'project.work_request.plan.read',
];

function grant(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    consumer_workspace_id: 'firmvs',
    producer_workspace_id: 'dialogix',
    permission: 'project.capabilities.read',
    status: 'approved',
    ...overrides,
  };
}

function policy(grants: unknown): Record<string, unknown> {
  return { version: 1, grants };
}

/** Asserts a stable PT Error: never a raw TypeError and never echoing the sentinel. */
function assertStableThrow(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof Error, 'must throw an Error');
    assert.ok(!(error instanceof TypeError), `raw TypeError leaked: ${error.message}`);
    assert.match(error.message, pattern);
    assert.ok(!error.message.includes(SENTINEL), `error echoes hostile input: ${error.message}`);
    return true;
  });
}

async function assertStableReject(promise: Promise<unknown>, pattern: RegExp): Promise<Error> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, 'must reject with an Error');
  assert.ok(!(caught instanceof TypeError), `raw TypeError leaked: ${caught.message}`);
  assert.match(caught.message, pattern);
  assert.ok(!caught.message.includes(SENTINEL), `error echoes hostile input: ${caught.message}`);
  return caught;
}

test('chaos parse: status is never coerced through String()', () => {
  const coerced: unknown[] = [
    ['approved'],
    { toString: () => 'approved' },
    new String('approved'),
    1,
    true,
    null,
    undefined,
  ];
  for (const status of coerced) {
    assertStableThrow(() => parseContextBridgeAccess(policy([grant({ status })])), /Grant 0 do Context Bridge inválido\./);
  }
  // The exact strings remain the only accepted statuses.
  assert.equal(parseContextBridgeAccess(policy([grant({ status: 'approved' })]))[0]?.status, 'approved');
  assert.equal(parseContextBridgeAccess(policy([grant({ status: 'revoked' })]))[0]?.status, 'revoked');
  assertStableThrow(() => parseContextBridgeAccess(policy([grant({ status: SENTINEL })])), /Grant 0 do Context Bridge inválido\./);
  assertStableThrow(() => parseContextBridgeAccess(policy([grant({ status: 'Approved' })])), /Grant 0 do Context Bridge inválido\./);
  assertStableThrow(() => parseContextBridgeAccess(policy([grant({ status: ' approved' })])), /Grant 0 do Context Bridge inválido\./);
});

test('chaos parse: structurally impossible policies fail with the stable policy error', () => {
  const impossible: unknown[] = [
    null,
    undefined,
    42,
    SENTINEL,
    [],
    {},
    { grants: [] },
    { version: '1', grants: [] },
    { version: 1.5, grants: [] },
    { version: 1 },
    { version: 1, grants: null },
    { version: 1, grants: {} },
    { version: 1, grants: SENTINEL },
    { version: 1, grants: [], extra: SENTINEL },
    Object.assign(Object.create({ inherited: true }), { version: 1, grants: [] }),
  ];
  for (const value of impossible) {
    assertStableThrow(() => parseContextBridgeAccess(value), /Policy local do Context Bridge inválida\./);
  }
});

test('chaos parse: impossible grant items fail with the stable grant error', () => {
  class GrantLike {}
  const like = new GrantLike();
  Object.assign(like, grant());
  const impossible: unknown[] = [
    null,
    42,
    SENTINEL,
    [],
    like,
    grant({ consumer_workspace_id: undefined }),
    grant({ producer_workspace_id: null }),
    grant({ permission: undefined }),
    grant({ permission: ['project.capabilities.read'] }),
    grant({ permission: new String('project.capabilities.read') }),
    grant({ permission: 'project.capabilities.read ' }),
    grant({ permission: 'PROJECT.CAPABILITIES.READ' }),
    grant({ permission: SENTINEL }),
    grant({ extra: SENTINEL }),
    { consumer_workspace_id: 'firmvs', producer_workspace_id: 'dialogix', permission: 'project.capabilities.read' },
  ];
  for (const item of impossible) {
    assertStableThrow(() => parseContextBridgeAccess(policy([item])), /Grant 0 do Context Bridge inválido\./);
  }
});

test('chaos parse: workspace id boundaries are exact', () => {
  assert.equal(parseContextBridgeAccess(policy([grant({ consumer_workspace_id: 'a' })])).length, 1);
  assert.equal(parseContextBridgeAccess(policy([grant({ consumer_workspace_id: 'a'.repeat(64) })])).length, 1);
  assert.equal(parseContextBridgeAccess(policy([grant({ consumer_workspace_id: '9lives' })])).length, 1);
  const rejected = ['', 'a'.repeat(65), '-firmvs', 'Firmvs', 'firm_vs', 'firm vs', ' firmvs', 'firmvs ', SENTINEL.normalize('NFD').replace(/./g, 'é'), 'fürmvs', 'firmvs\n'];
  for (const id of rejected) {
    assertStableThrow(() => parseContextBridgeAccess(policy([grant({ consumer_workspace_id: id })])), /Grant 0 do Context Bridge inválido\./);
    assertStableThrow(() => parseContextBridgeAccess(policy([grant({ producer_workspace_id: id })])), /Grant 0 do Context Bridge inválido\./);
  }
  // Self-grants never parse, whatever the spelling.
  assertStableThrow(() => parseContextBridgeAccess(policy([grant({ producer_workspace_id: 'firmvs' })])), /Grant 0 do Context Bridge inválido\./);
});

test('chaos parse: grant ceiling, duplicates and input immutability', () => {
  const many = (count: number) => Array.from({ length: count }, (_v, i) => grant({
    consumer_workspace_id: 'c' + i,
    producer_workspace_id: 'p' + i,
  }));
  assert.equal(parseContextBridgeAccess(policy(many(512))).length, 512);
  assertStableThrow(() => parseContextBridgeAccess(policy(many(513))), /Policy local do Context Bridge inválida\./);
  // Same consumer/producer/permission triple is a duplicate even across statuses.
  assertStableThrow(() => parseContextBridgeAccess(policy([grant(), grant({ status: 'revoked' })])), /duplicado/);
  // Same pair under a different permission is a distinct grant.
  assert.equal(parseContextBridgeAccess(policy([grant(), grant({ permission: 'project.metrics.read' })])).length, 2);
  // Parsing never mutates the caller's value and works on frozen input.
  const frozen = Object.freeze({ version: 1, grants: Object.freeze([Object.freeze(grant())]) });
  const before = JSON.stringify(frozen);
  assert.equal(parseContextBridgeAccess(frozen).length, 1);
  assert.equal(JSON.stringify(frozen), before);
});

test('chaos authorize: the full permission matrix is exact for the pair and closed for every other pair', () => {
  for (const permission of PERMISSIONS) {
    const grants = parseContextBridgeAccess(policy([grant({ permission })]));
    assert.doesNotThrow(() => authorizeContextBridgeRead(grants, 'firmvs', 'dialogix', permission), permission);
    for (const other of PERMISSIONS) {
      if (other === permission) continue;
      assert.throws(() => authorizeContextBridgeRead(grants, 'firmvs', 'dialogix', other), /negado/, `${permission} must not imply ${other}`);
    }
    for (const other of PERMISSIONS) {
      assert.throws(() => authorizeContextBridgeRead(grants, 'dialogix', 'firmvs', other), /negado/, `reversed pair must deny ${other}`);
      assert.throws(() => authorizeContextBridgeRead(grants, SENTINEL, 'dialogix', other), /negado/);
      assert.throws(() => authorizeContextBridgeRead(grants, 'firmvs', SENTINEL, other), /negado/);
    }
  }
});

test('chaos authorize: named wrappers delegate to their exact permission only', () => {
  const wrappers = [
    authorizeContextBridgeWorkRequestCreate,
    authorizeContextBridgeWorkRequestRead,
    authorizeContextBridgeWorkRequestReview,
    authorizeContextBridgeWorkRequestPlan,
    authorizeContextBridgeWorkRequestComment,
    authorizeContextBridgeWorkRequestCommentRead,
    authorizeContextBridgeWorkRequestReviewRead,
    authorizeContextBridgeWorkRequestPlanRead,
  ] as const;
  const wrapperPermissions: readonly ContextBridgePermission[] = [
    'project.work_request.create',
    'project.work_request.read',
    'project.work_request.review',
    'project.work_request.plan',
    'project.work_request.comment',
    'project.work_request.comment.read',
    'project.work_request.review.read',
    'project.work_request.plan.read',
  ];
  wrappers.forEach((wrapper, index) => {
    const mine = parseContextBridgeAccess(policy([grant({ permission: wrapperPermissions[index] })]));
    assert.doesNotThrow(() => wrapper(mine, 'firmvs', 'dialogix'));
    // Every other grant in the closed set leaves this wrapper denied.
    for (const other of PERMISSIONS) {
      if (other === wrapperPermissions[index]) continue;
      const foreign = parseContextBridgeAccess(policy([grant({ permission: other })]));
      assert.throws(() => wrapper(foreign, 'firmvs', 'dialogix'), /negado/);
    }
  });
});

test('chaos authorize: impossible collections and entries deny with the stable message, never TypeError', () => {
  const impossibleGrants: unknown[] = [
    null,
    undefined,
    42,
    SENTINEL,
    {},
    [null],
    [undefined],
    [42],
    [SENTINEL],
    [[]],
  ];
  for (const grants of impossibleGrants) {
    assertStableThrow(
      () => authorizeContextBridgeRead(grants as readonly ContextBridgeGrant[], 'firmvs', 'dialogix'),
      /Acesso ao pacote de capabilities negado\./,
    );
  }
  // A valid grant surrounded by impossible entries still authorizes its exact
  // pair/permission and nothing else (entries are skipped, never dereferenced raw).
  const mixed = [null, 42, ...parseContextBridgeAccess(policy([grant()]))] as unknown as readonly ContextBridgeGrant[];
  assert.doesNotThrow(() => authorizeContextBridgeRead(mixed, 'firmvs', 'dialogix'));
  assertStableThrow(() => authorizeContextBridgeRead(mixed, 'dialogix', 'firmvs'), /negado/);
});

test('chaos authorize: impossible identity and permission arguments deny closed', () => {
  const grants = parseContextBridgeAccess(policy([grant()]));
  const badIds: unknown[] = [null, undefined, 42, {}, [], new String('firmvs')];
  for (const id of badIds) {
    assertStableThrow(() => authorizeContextBridgeRead(grants, id as string, 'dialogix'), /negado/);
    assertStableThrow(() => authorizeContextBridgeRead(grants, 'firmvs', id as string), /negado/);
  }
  // Case, whitespace and unicode look-alikes never widen the exact pair.
  for (const id of ['Firmvs', ' firmvs', 'firmvs ', 'firmvs\n', 'fírmvs'.normalize('NFD')]) {
    assertStableThrow(() => authorizeContextBridgeRead(grants, id, 'dialogix'), /negado/);
  }
  const badPermissions: unknown[] = [
    '',
    'project.admin.read',
    'PROJECT.CAPABILITIES.READ',
    'project.capabilities.read ',
    ' project.capabilities.read',
    SENTINEL,
    null,
    42,
    ['project.capabilities.read'],
    // An omitted/undefined permission takes the declared default
    // ('project.capabilities.read'); that is the typed API contract, not a bypass.
  ];
  for (const permission of badPermissions) {
    assertStableThrow(
      () => authorizeContextBridgeRead(grants, 'firmvs', 'dialogix', permission as ContextBridgePermission),
      /negado/,
    );
  }
});

test('chaos authorize: hand-crafted self-grants and unknown permissions never authorize', () => {
  const crafted = (overrides: Partial<ContextBridgeGrant>): ContextBridgeGrant[] => [{
    consumer_workspace_id: 'firmvs',
    producer_workspace_id: 'dialogix',
    permission: 'project.capabilities.read',
    status: 'approved',
    ...overrides,
  }];
  // A self-grant cannot be produced by the parser; the gate itself stays closed even if one is hand-built.
  assertStableThrow(
    () => authorizeContextBridgeRead(crafted({ producer_workspace_id: 'firmvs' }), 'firmvs', 'firmvs'),
    /negado/,
  );
  // An unknown permission is outside the closed set: a crafted matching grant cannot open it.
  assertStableThrow(
    () => authorizeContextBridgeRead(crafted({ permission: 'project.admin.read' as ContextBridgePermission }), 'firmvs', 'dialogix', 'project.admin.read' as ContextBridgePermission),
    /negado/,
  );
  // Missing ids plus undefined arguments must not become an undefined===undefined match.
  const noIds = [{ permission: 'project.capabilities.read', status: 'approved' }] as unknown as readonly ContextBridgeGrant[];
  assertStableThrow(
    () => authorizeContextBridgeRead(noIds, undefined as unknown as string, undefined as unknown as string),
    /negado/,
  );
  // Status variants never widen: only the exact 'approved' string opens.
  for (const status of ['Approved', 'APPROVED', 'approved ', ['approved'], new String('approved'), 1, true] as unknown[]) {
    assertStableThrow(
      () => authorizeContextBridgeRead(crafted({ status: status as ContextBridgeGrant['status'] }), 'firmvs', 'dialogix'),
      /negado/,
    );
  }
});

test('chaos authorize: revoked and empty sets deny; frozen input is never mutated', () => {
  const revoked = parseContextBridgeAccess(policy([grant({ status: 'revoked' })]));
  assertStableThrow(() => authorizeContextBridgeRead(revoked, 'firmvs', 'dialogix'), /capabilities negado/);
  assertStableThrow(() => authorizeContextBridgeRead([], 'firmvs', 'dialogix', 'project.metrics.read'), /métricas do Context Bridge negado/);
  const frozen = Object.freeze(parseContextBridgeAccess(policy([grant()])));
  const before = JSON.stringify(frozen);
  assert.doesNotThrow(() => authorizeContextBridgeRead(frozen, 'firmvs', 'dialogix'));
  assert.equal(JSON.stringify(frozen), before);
});

const HEALTHY_YAML = [
  'version: 1',
  'grants:',
  '  - consumer_workspace_id: firmvs',
  '    producer_workspace_id: dialogix',
  '    permission: project.capabilities.read',
  '    status: approved',
  '',
].join('\n');

async function tempState(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-bridge-access-chaos-'));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });
  return dir;
}

test('chaos load: missing policy is an empty grant set; a healthy private policy loads exactly', async (t) => {
  const dir = await tempState(t);
  assert.deepEqual(await loadContextBridgeAccess(dir), []);
  const path = join(dir, 'bridge-access.yaml');
  await writeFile(path, HEALTHY_YAML, { mode: 0o600 });
  const grants = await loadContextBridgeAccess(dir);
  assert.deepEqual(grants, [{
    consumer_workspace_id: 'firmvs',
    producer_workspace_id: 'dialogix',
    permission: 'project.capabilities.read',
    status: 'approved',
  }]);
  assert.doesNotThrow(() => authorizeContextBridgeRead(grants, 'firmvs', 'dialogix'));
});

test('chaos load: impossible directory arguments fail with a stable error, never a raw TypeError or path', async (t) => {
  const missing = join(tmpdir(), 'gubern-bridge-access-missing-' + SENTINEL);
  const fromMissing = await assertStableReject(loadContextBridgeAccess(missing), /Não foi possível ler a policy do Context Bridge\./);
  // The CLI maps ENOENT on the state directory to deny-by-default; that code is part of the contract.
  assert.equal((fromMissing as NodeJS.ErrnoException).code, 'ENOENT');
  await assertStableReject(loadContextBridgeAccess(''), /inválid/);
  for (const bad of [null, undefined, 42, {}, []] as unknown[]) {
    await assertStableReject(loadContextBridgeAccess(bad as string), /inválid/);
  }
});

test('chaos load: wide permissions, symlinks, directories, hardlinks and oversized policies close closed', async (t) => {
  const dir = await tempState(t);
  const path = join(dir, 'bridge-access.yaml');

  await writeFile(path, HEALTHY_YAML, { mode: 0o644 });
  await assertStableReject(loadContextBridgeAccess(dir), /Policy do Context Bridge inválida; use arquivo regular privado/);

  await chmod(path, 0o600);
  await rm(path);
  const target = join(dir, 'elsewhere.yaml');
  await writeFile(target, HEALTHY_YAML, { mode: 0o600 });
  await symlink(target, path);
  await assertStableReject(loadContextBridgeAccess(dir), /inválida; use arquivo regular privado/);

  await rm(path);
  await mkdir(path);
  await assertStableReject(loadContextBridgeAccess(dir), /inválida; use arquivo regular privado/);
  await rm(path, { recursive: true });

  await writeFile(path, HEALTHY_YAML, { mode: 0o600 });
  await link(path, join(dir, 'second-name.yaml'));
  await assertStableReject(loadContextBridgeAccess(dir), /inválida; use arquivo regular privado/);
  await rm(join(dir, 'second-name.yaml'));

  const oversized = HEALTHY_YAML + '# ' + 'x'.repeat(256 * 1024) + '\n';
  await writeFile(path, oversized, { mode: 0o600 });
  await assertStableReject(loadContextBridgeAccess(dir), /inválida; use arquivo regular privado/);

  // Restoring the healthy private file loads again: refusals leave no poisoned state.
  await writeFile(path, HEALTHY_YAML, { mode: 0o600 });
  assert.equal((await loadContextBridgeAccess(dir)).length, 1);
});

test('chaos load: hostile YAML content closes with the stable errors', async (t) => {
  const dir = await tempState(t);
  const path = join(dir, 'bridge-access.yaml');
  const cases: ReadonlyArray<readonly [string, RegExp]> = [
    ['', /Policy local do Context Bridge inválida\./],
    ['- ' + SENTINEL + '\n', /Policy local do Context Bridge inválida\./],
    ['version: 1\nversion: 1\ngrants: []\n', /YAML inválido na policy do Context Bridge\./],
    ['version: 1\ngrants:\n\t- consumer_workspace_id: firmvs\n', /YAML inválido na policy do Context Bridge\./],
    ['version: 1\ngrants:\n  - consumer_workspace_id: SENTINELA-CHAOS88\n    producer_workspace_id: dialogix\n    permission: project.capabilities.read\n    status: approved\n', /Grant 0 do Context Bridge inválido\./],
    ['version: 1\ngrants:\n  - consumer_workspace_id: firmvs\n    producer_workspace_id: dialogix\n    permission: project.capabilities.read\n    status: [approved]\n', /Grant 0 do Context Bridge inválido\./],
  ];
  for (const [content, pattern] of cases) {
    await writeFile(path, content, { mode: 0o600 });
    await assertStableReject(loadContextBridgeAccess(dir), pattern);
  }
});
