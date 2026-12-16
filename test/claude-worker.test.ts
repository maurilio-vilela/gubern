import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildExecutionPrompt } from '../src/execution-prompt.js';

const WORKER = resolve('workers/gubern-claude-worker/gubern-claude-worker');
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const SCOPE = sha('scope');
const KEY = sha(`${SCOPE}:claude-run`);

const FAKE_CLAUDE = `#!/usr/bin/python3
import json, os, sys
prompt = sys.stdin.read()
log = os.environ["FAKE_LOG"]
with open(log, "a") as handle:
    handle.write(json.dumps({"argv": sys.argv[1:], "prompt": prompt}) + "\\n")
mode = os.environ.get("FAKE_MODE", "success")
if mode == "noresult":
    print("not json at all")
    sys.exit(0)
print(json.dumps({"type": "system", "subtype": "init"}))
if mode == "success":
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "Created hello.txt", "num_turns": 2,
                      "total_cost_usd": 0.0123, "usage": {"input_tokens": 10, "cache_read_input_tokens": 90, "cache_creation_input_tokens": 5, "output_tokens": 7}}))
    sys.exit(0)
print(json.dumps({"type": "result", "subtype": "success", "is_error": True, "result": "Not logged in", "usage": {}}))
sys.exit(1)
`;

async function setup(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-claude-worker-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  await mkdir(bin);
  const claude = join(bin, 'claude');
  await writeFile(claude, FAKE_CLAUDE);
  await chmod(claude, 0o755);
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  return { root, claude, cwd, log: join(root, 'calls.jsonl') };
}

function request(attempt = 1): string {
  return JSON.stringify({
    protocol: 'gubern.runtime.v2',
    type: 'start',
    session_id: 'session-1',
    dispatch_id: sha('dispatch'),
    attempt_number: attempt,
    effect_scope: SCOPE,
    ...(attempt > 1 ? { attempt_id: sha(`attempt-${attempt}`) } : {}),
    task: {
      task_id: 'task_00000000-0000-4000-8000-000000000001',
      workspace_id: 'gubern',
      objective: 'Create hello.txt containing hi',
      constraints: ['Do not touch other files'],
      context_refs: [],
      acceptance_criteria: ['hello.txt exists'],
      risk_level: 'L1',
      budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 60 },
      working_directory: '/workspace',
    },
  }) + '\n';
}

function run(env: { claude: string; cwd: string; log: string }, input: string, mode = 'success', args?: string[]) {
  const result = spawnSync(WORKER, args ?? ['--protocol', 'gubern.runtime.v2', '--', env.claude, '-p', '--output-format', 'stream-json', '--verbose'], {
    cwd: env.cwd, input, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', FAKE_LOG: env.log, FAKE_MODE: mode },
  });
  const frames = result.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
  return { status: result.status, frames, stderr: result.stderr };
}

async function calls(log: string): Promise<Array<{ argv: string[]; prompt: string }>> {
  if (!existsSync(log)) return [];
  return (await readFile(log, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function journal(cwd: string): Promise<string[]> {
  return (await readFile(join(cwd, '.gubern-worker', 'effect-journal.jsonl'), 'utf8')).split('\n').filter(Boolean)
    .map((line) => (JSON.parse(line) as { phase: string }).phase);
}

test('initial attempt runs the CLI once and reports tool, usage and a succeeded result', async (t) => {
  const env = await setup(t);
  const { status, frames } = run(env, request());
  assert.equal(status, 0);
  assert.deepEqual(frames.map((f) => f.type), ['tool', 'tool', 'usage', 'result']);
  assert.deepEqual(frames[0], { type: 'tool', name: 'claude-run', status: 'started' });
  assert.deepEqual(frames[1], { type: 'tool', name: 'claude-run', status: 'completed', effect_key: KEY });
  assert.deepEqual(frames[2]!.usage, { runtime_seconds: 0, input_tokens: 105, output_tokens: 7, estimated_cost: 0.0123, currency: 'USD' });
  const result = frames[3] as { result: { status: string; summary: string; task_id: string }; effect_scope: string; effect_keys: string[] };
  assert.equal(result.result.status, 'succeeded');
  assert.equal(result.result.summary, 'Created hello.txt');
  assert.equal(result.effect_scope, SCOPE);
  assert.deepEqual(result.effect_keys, [KEY]);
  assert.deepEqual(await journal(env.cwd), ['started', 'completed']);
  const [call] = await calls(env.log);
  assert.deepEqual(call!.argv, ['-p', '--output-format', 'stream-json', '--verbose']);
  assert.match(call!.prompt, /Create hello\.txt containing hi/);
  assert.match(call!.prompt, /- Do not touch other files/);
  assert.match(call!.prompt, /- hello\.txt exists/);
});

test('CLI errors become a failed result without the effect key; stderr is never forwarded', async (t) => {
  for (const mode of ['error', 'noresult']) {
    const env = await setup(t);
    const { status, frames } = run(env, request(), mode);
    assert.equal(status, 0);
    const result = frames.at(-1) as { result: { status: string; summary: string }; effect_keys: string[] };
    assert.equal(result.result.status, 'failed');
    assert.match(result.result.summary, /^claude-run failed: Not logged in$|^claude-run produced no result event/);
    assert.deepEqual(result.effect_keys, []);
    assert.equal((frames[1] as { status: string }).status, 'failed');
    assert.deepEqual(await journal(env.cwd), ['started', 'failed']);
  }
});

test('retries reconcile from the journal: completed and unknown are never repeated, failed runs once more', async (t) => {
  const env = await setup(t);
  run(env, request(), 'success');
  const completed = run(env, request(2));
  assert.deepEqual(completed.frames[0], { type: 'reconciliation', effects: [{ effect_key: KEY, outcome: 'completed' }] });
  assert.deepEqual((completed.frames[1] as { effect_keys: string[] }).effect_keys, [KEY]);
  assert.equal((await calls(env.log)).length, 1);

  const failedEnv = await setup(t);
  run(failedEnv, request(), 'error');
  const retried = run(failedEnv, request(2), 'success');
  assert.deepEqual(retried.frames[0], { type: 'reconciliation', effects: [{ effect_key: KEY, outcome: 'failed' }] });
  assert.equal((retried.frames.at(-1) as { result: { status: string } }).result.status, 'succeeded');
  assert.equal((await calls(failedEnv.log)).length, 2);

  const unknownEnv = await setup(t);
  await mkdir(join(unknownEnv.cwd, '.gubern-worker'));
  await writeFile(join(unknownEnv.cwd, '.gubern-worker', 'effect-journal.jsonl'),
    JSON.stringify({ effect_key: KEY, attempt_id: 'session-1', phase: 'started' }) + '\n');
  const unknown = run(unknownEnv, request(2));
  assert.deepEqual(unknown.frames[0], { type: 'reconciliation', effects: [{ effect_key: KEY, outcome: 'unknown' }] });
  assert.deepEqual((unknown.frames[1] as { effect_keys: string[] }).effect_keys, []);
  assert.equal((await calls(unknownEnv.log)).length, 0);
});

test('fails closed on bad arguments, bad requests and prior state on the initial attempt', async (t) => {
  const env = await setup(t);
  assert.equal(run(env, request(), 'success', ['--protocol', 'gubern.runtime.v2']).status, 2);
  assert.equal(run(env, request(), 'success', ['--protocol', 'gubern.runtime.v2', '--', '/bin/sh', '-c', 'id']).status, 2);
  assert.equal(run(env, request(), 'success', ['--', env.claude]).status, 2);
  const bad = JSON.parse(request()) as Record<string, unknown>;
  for (const mutate of [
    (r: Record<string, unknown>) => { r.protocol = 'gubern.runtime.v1'; },
    (r: Record<string, unknown>) => { r.extra = true; },
    (r: Record<string, unknown>) => { (r.task as Record<string, unknown>).working_directory = '/'; },
    (r: Record<string, unknown>) => { (r.task as Record<string, unknown>).budget = { max_runtime_seconds: 0 }; },
  ]) {
    const copy = structuredClone(bad);
    mutate(copy);
    assert.equal(run(env, JSON.stringify(copy) + '\n').status, 2);
  }
  assert.equal((await calls(env.log)).length, 0);
  run(env, request());
  const again = run(env, request());
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already contains this effect/);
  assert.equal((await calls(env.log)).length, 1);
  const version = spawnSync(WORKER, ['--version'], { encoding: 'utf8' });
  assert.equal(version.stdout, 'gubern-claude-worker 0.2.0\n');
});

function requestWith(taskPatch: Record<string, unknown>): string {
  const base = JSON.parse(request()) as { task: Record<string, unknown> };
  base.task = { ...base.task, ...taskPatch };
  return JSON.stringify(base) + '\n';
}

test('worker prompt without task.prompt is byte-identical to the TypeScript builder (parity)', async (t) => {
  const env = await setup(t);
  assert.equal(run(env, request()).status, 0);
  const [call] = await calls(env.log);
  const expected = buildExecutionPrompt({
    task: { objective: 'Create hello.txt containing hi', constraints: ['Do not touch other files'], acceptance_criteria: ['hello.txt exists'] },
    mode: 'unattended',
    reads_external_content: false,
  });
  assert.equal(call!.prompt, expected);
});

test('0.2.0 uses task.prompt verbatim when present and rejects an invalid one without running the CLI', async (t) => {
  const env = await setup(t);
  const prompt = 'Custom assembled prompt\nObjective:\nCreate hello.txt containing hi\n';
  assert.equal(run(env, requestWith({ prompt })).status, 0);
  const [call] = await calls(env.log);
  assert.equal(call!.prompt, prompt);

  const other = await setup(t);
  for (const bad of ['', '   ', 'x'.repeat(65537), 'a\u0000b', 42]) {
    const result = run(other, requestWith({ prompt: bad }));
    assert.notEqual(result.status, 0, JSON.stringify(bad).slice(0, 20));
  }
  assert.deepEqual(await calls(other.log), [], 'the CLI never ran');
});
