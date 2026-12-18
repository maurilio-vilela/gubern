// AUTO-30 (GUB-017, C8-INV nº 4): uncovered branches of
// src/context-bridge-access.ts pinned directly, TESTS ONLY (no src/ touched).
// Baseline measured on the direct suites (context-bridge-access-chaos +
// context-bridge): 94,57% of lines; uncovered JS ranges 145-146, 156-157,
// 163-164, 168-171. The first two are pinned here deterministically:
//
//  - JS 145-146: lstat of <state>/bridge-access.yaml fails with a non-ENOENT
//    OS error (ENOTDIR when the "state directory" is a regular file) and is
//    wrapped by policyReadFailure into the stable PT error, without the OS
//    code or any absolute path, and without creating state.
//  - JS 156-157: the policy file passes the private-file pre-check
//    (mode 0200, so mode & 0o077 === 0) but open(O_RDONLY) fails with
//    EACCES; the failure is wrapped in the same stable PT error, nothing is
//    mutated, and the policy loads normally once readability is restored.
//    Root ignores permission bits, so this pin skips under uid 0 (same
//    honest-skip pattern as test/event-ledger-cov.test.ts).
//
// Honest residue (NOT pinned on purpose, same pattern as AUTO-25/26/27):
// JS 163-164 ("Policy do Context Bridge mudou durante a leitura.") and the
// inner catch at JS 168-171 require replacing the policy file (or failing
// stat/readFile on the open handle) exactly between the lstat pre-check and
// the open/stat of the same load — a concurrent substitution between two
// fs calls with no deterministic synchronization hook. A mutation-loop pin
// would be a timing flake (AUTO-07 lesson), not coverage.
//
// src/skill-integrity.ts (the other half of AUTO-30) measured 95,49% of
// lines on its direct suites; its only uncovered ranges are JS 23
// ("cresceu durante a verificação"), JS 27 and JS 109 ("mudou durante a
// verificação") — the same concurrent-substitution-between-fs-calls class,
// documented in Frente 214-AUTO of docs/34. No deterministic pin exists for
// them without a fault-injection hook; none was invented here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadContextBridgeAccess } from '../src/context-bridge-access.js';

const HEALTHY_YAML = [
  'version: 1',
  'grants:',
  '  - consumer_workspace_id: firmvs',
  '    producer_workspace_id: dialogix',
  '    permission: project.capabilities.read',
  '    status: approved',
  '',
].join('\n');

async function tempDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-bridge-access-cov-'));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });
  return dir;
}

async function rejectsStable(promise: Promise<unknown>): Promise<Error> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, 'must reject with an Error');
  assert.ok(!(caught instanceof TypeError), `raw TypeError leaked: ${caught.message}`);
  assert.match(caught.message, /^Não foi possível ler a policy do Context Bridge\.$/);
  assert.doesNotMatch(caught.message, /(ENOENT|EACCES|ENOTDIR|ELOOP|ERR_INVALID_ARG)/);
  assert.equal((caught as NodeJS.ErrnoException).code, undefined, 'non-ENOENT OS code must not leak');
  return caught;
}

test('cov load: state directory that is a regular file wraps the lstat ENOTDIR in the stable PT error and creates nothing', async (t) => {
  const dir = await tempDir(t);
  const stateAsFile = join(dir, 'state-not-a-directory');
  await writeFile(stateAsFile, 'not a directory\n', { mode: 0o600 });
  const error = await rejectsStable(loadContextBridgeAccess(stateAsFile));
  assert.ok(!error.message.includes(stateAsFile), 'error must not leak the absolute path');
  // Nothing was created inside or beside the file-as-state.
  assert.equal(existsSync(join(stateAsFile, 'bridge-access.yaml')), false);
  assert.deepEqual((await stat(dir)).isDirectory(), true);
});

test('cov load: write-only policy file passes the pre-check but open fails closed with the stable PT error; restoring readability loads it intact', async (t) => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root ignora permissões de arquivo');
    return;
  }
  const dir = await tempDir(t);
  const path = join(dir, 'bridge-access.yaml');
  await writeFile(path, HEALTHY_YAML, { mode: 0o200 });
  try {
    const error = await rejectsStable(loadContextBridgeAccess(dir));
    assert.ok(!error.message.includes(path), 'error must not leak the absolute path');
    // The failed load mutated nothing: same size, still write-only.
    const info = await stat(path);
    assert.equal(info.size, Buffer.byteLength(HEALTHY_YAML));
    assert.equal(info.mode & 0o777, 0o200);
  } finally {
    await chmod(path, 0o600);
  }
  const grants = await loadContextBridgeAccess(dir);
  assert.deepEqual(grants, [{
    consumer_workspace_id: 'firmvs',
    producer_workspace_id: 'dialogix',
    permission: 'project.capabilities.read',
    status: 'approved',
  }]);
});
