import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { getTaskPlan } from '../src/task-scheduler.js';
import { readEventLedger } from '../src/event-ledger.js';

const CONFIG = ['version: 1', 'workspace_registry: config/workspaces.yaml', 'state_dir: .gubern', 'default_workspace: null', ''].join('\n');
const REGISTRY = JSON.stringify({
  version: 1,
  platform: 'gubern',
  workspaces: [
    { id: 'gubern', display_name: 'GUBERN', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_GUBERN', default_branch: 'main',
      context_sources: ['AGENTS.md'], policy: 'gubern-engineering', authority_domain: 'gubern_owner', enabled: true },
    { id: 'off', display_name: 'Off', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_OFF', default_branch: 'main',
      context_sources: ['AGENTS.md'], policy: 'off-engineering', authority_domain: 'gubern_owner', enabled: false },
  ],
});

const CEO = ['agent_id: ceo', 'role: ceo', 'sponsor_id: owner-user', 'domain: gubern_owner', 'workspace_id: gubern',
  'department_id: board', 'max_risk_level: L3', 'max_task_cost: 10', 'currency: USD', 'max_turns: 60', 'persona: Direto.', ''].join('\n');
const ROUTINE = ['routine_id: daily-brief', 'workspace_id: gubern', "schedule: '0 9 * * *'", 'time_zone: America/Sao_Paulo', 'template:',
  '  objective: Resumo diário das tarefas', '  acceptance_criteria: [resumo publicado]', '  constraints: [somente leitura]',
  '  risk_level: L1', '  budget: { max_estimated_cost: 1, currency: USD, max_runtime_seconds: 600 }', ''].join('\n');

async function project(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'gubern-cli-governance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY);
  await writeFile(join(root, 'ceo.yaml'), CEO);
  await writeFile(join(root, 'routine.yaml'), ROUTINE);
  return root;
}

async function cli(root: string, argv: string[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, { cwd: root, env: {}, stdout: (v) => { stdout += v; }, stderr: (v) => { stderr += v; } });
  return { code, stdout, stderr };
}

test('agent list on a fresh project is read-only and empty', async (t) => {
  const root = await project(t);
  const result = await cli(root, ['agent', 'list']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Nenhum agente registrado/);
  assert.equal(existsSync(join(root, '.gubern')), false, 'no state created');
});

test('the owner registers and retires an agent; list shows it in text and JSON', async (t) => {
  const root = await project(t);
  const reg = await cli(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user']);
  assert.equal(reg.code, 0, reg.stderr);
  assert.match(reg.stdout, /Agente registrado: ceo/);
  const json = JSON.parse((await cli(root, ['agent', 'list', '--output', 'json'])).stdout);
  assert.equal(json.agents[0].agent_id, 'ceo');
  assert.equal(json.agents[0].status, 'active');
  assert.equal(json.read_only, true);
  assert.match((await cli(root, ['agent', 'list'])).stdout, /ceo\s+ceo\s+gubern/);
  assert.equal((await cli(root, ['agent', 'retire', 'ceo', '--as', 'owner-user'])).code, 0);
  assert.equal(JSON.parse((await cli(root, ['agent', 'list', '--output', 'json'])).stdout).agents[0].status, 'retired');
});

test('agent commands fail closed: missing --as, wrong sponsor, unknown fields, disabled workspace, files outside the project', async (t) => {
  const root = await project(t);
  assert.match((await cli(root, ['agent', 'register', '--file', 'ceo.yaml'])).stderr, /--as/);
  assert.match((await cli(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'someone-else'])).stderr, /not_sponsor/);
  await writeFile(join(root, 'bad.yaml'), CEO + 'can_modify_policy: true\n');
  assert.match((await cli(root, ['agent', 'register', '--file', 'bad.yaml', '--as', 'owner-user'])).stderr, /campo desconhecido/);
  await writeFile(join(root, 'off.yaml'), CEO.replace('workspace_id: gubern', 'workspace_id: off'));
  assert.match((await cli(root, ['agent', 'register', '--file', 'off.yaml', '--as', 'owner-user'])).stderr, /desabilitado/);
  const outside = await mkdtemp(join(tmpdir(), 'gubern-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'ceo.yaml'), CEO);
  assert.match((await cli(root, ['agent', 'register', '--file', join(outside, 'ceo.yaml'), '--as', 'owner-user'])).stderr, /dentro do projeto/);
  await symlink(join(outside, 'ceo.yaml'), join(root, 'link.yaml'));
  assert.match((await cli(root, ['agent', 'register', '--file', 'link.yaml', '--as', 'owner-user'])).stderr, /inválido/);
  assert.match((await cli(root, ['agent', 'list', '--as', 'owner-user'])).stderr, /não aceita --as/);
  assert.equal((await readEventLedger(join(root, '.gubern'))).length, 0, 'nothing reached the ledger');
});

test('routine create, list, pause, resume and tick drive real queued tasks', async (t) => {
  const root = await project(t);
  const created = await cli(root, ['routine', 'create', '--file', 'routine.yaml', '--as', 'owner-user']);
  assert.equal(created.code, 0, created.stderr);
  const listed = JSON.parse((await cli(root, ['routine', 'list', '--output', 'json'])).stdout);
  assert.equal(listed.routines[0].status, 'active');
  assert.equal(listed.routines[0].created_by, 'owner-user');
  assert.equal(listed.supervisor_ticks.tick_count, 0);
  assert.match((await cli(root, ['routine', 'list'])).stdout, /Supervisor: nenhum tick de rotina registrado/);
  assert.equal((await cli(root, ['routine', 'pause', 'daily-brief', '--as', 'owner-user'])).code, 0);
  assert.match((await cli(root, ['routine', 'list'])).stdout, /paused\/operator/);
  assert.equal((await cli(root, ['routine', 'resume', 'daily-brief', '--as', 'owner-user'])).code, 0);
  const tick = await cli(root, ['routine', 'tick', '--output', 'json']);
  assert.equal(tick.code, 0, tick.stderr);
  const report = JSON.parse(tick.stdout);
  // O disparo depende do relógio real: ou nada vence agora, ou o horário vencido vira tarefa queued.
  for (const fired of report.fired) {
    const task = await getTaskPlan(join(root, '.gubern'), fired.task_id);
    assert.equal(task.status, 'queued');
    assert.equal(task.requested_by, 'routine:daily-brief');
  }
  assert.match((await cli(root, ['routine', 'tick'])).stdout, /^Tick: /);
});

test('routine commands fail closed on bad input', async (t) => {
  const root = await project(t);
  assert.match((await cli(root, ['routine', 'create', '--file', 'routine.yaml'])).stderr, /--as/);
  await writeFile(join(root, 'r2.yaml'), ROUTINE.replace("schedule: '0 9 * * *'", "schedule: '@daily'"));
  assert.match((await cli(root, ['routine', 'create', '--file', 'r2.yaml', '--as', 'owner-user'])).stderr, /Cron/);
  await writeFile(join(root, 'r3.yaml'), ROUTINE + 'created_by_type: agent\n');
  assert.match((await cli(root, ['routine', 'create', '--file', 'r3.yaml', '--as', 'owner-user'])).stderr, /campo desconhecido/);
  await writeFile(join(root, 'r4.yaml'), ROUTINE.replace('  risk_level: L1', '  risk_level: L1\n  status: running'));
  assert.match((await cli(root, ['routine', 'create', '--file', 'r4.yaml', '--as', 'owner-user'])).stderr, /campo desconhecido/);
  assert.match((await cli(root, ['routine', 'approve', 'missing', '--as', 'owner-user'])).stderr, /desconhecida/);
  assert.match((await cli(root, ['routine', 'list', '--output', 'yaml'])).stderr, /json/);
  assert.match((await cli(root, ['routine', 'frobnicate'])).stderr, /Uso inválido/);
});

test('memory: the sponsoring owner writes shared notes, sees what the agent sees and removes them', async (t) => {
  const root = await project(t);
  assert.equal((await cli(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user'])).code, 0);
  await writeFile(join(root, 'note.md'), 'Releases só às terças, com changelog revisado.\n');
  const base = ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'rule', '--title', 'Janela de release', '--file', 'note.md'];
  const written = await cli(root, [...base, '--as', 'owner-user']);
  assert.equal(written.code, 0, written.stderr);
  const noteId = /note-[0-9a-f]{32}/.exec(written.stdout)![0];

  const shown = JSON.parse((await cli(root, ['memory', 'show', '--agent', 'ceo', '--as', 'owner-user', '--output', 'json'])).stdout);
  assert.equal(shown.notes.length, 1);
  assert.equal(shown.notes[0].text, 'Releases só às terças, com changelog revisado.');
  assert.equal(shown.notes[0].partition.department_id, 'shared');
  assert.deepEqual(shown.tampered, []);
  assert.match((await cli(root, ['memory', 'show', '--agent', 'ceo', '--as', 'owner-user'])).stdout, /Janela de release/);

  // Só o patrocinador: outro dono não grava nem vê.
  assert.match((await cli(root, [...base, '--as', 'other-owner'])).stderr, /recusada/);
  assert.match((await cli(root, ['memory', 'show', '--agent', 'ceo', '--as', 'other-owner'])).stderr, /patrocinador/);
  assert.match((await cli(root, ['memory', 'remove', noteId, '--as', 'other-owner'])).stderr, /recusada/);

  assert.equal((await cli(root, ['memory', 'remove', noteId, '--as', 'owner-user'])).code, 0);
  assert.equal(JSON.parse((await cli(root, ['memory', 'show', '--agent', 'ceo', '--as', 'owner-user', '--output', 'json'])).stdout).notes.length, 0);
});

test('memory commands fail closed on secrets, bad input and missing identity', async (t) => {
  const root = await project(t);
  assert.equal((await cli(root, ['agent', 'register', '--file', 'ceo.yaml', '--as', 'owner-user'])).code, 0);
  const write = (file: string, extra: string[] = []) => cli(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern',
    '--kind', 'fact', '--title', 'Acesso', '--file', file, '--as', 'owner-user', ...extra]);
  // Credencial falsa montada em tempo de execução (scanners de segredo tratam literais como vazamento).
  await writeFile(join(root, 'secret.md'), ['pass', 'word'].join('') + ': ' + 'y'.repeat(12) + '\n');
  assert.match((await write('secret.md')).stderr, /credencial/);
  await writeFile(join(root, 'ok.md'), 'texto\n');
  assert.match((await cli(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'fact', '--title', 'x', '--file', 'ok.md'])).stderr, /--as/);
  assert.match((await cli(root, ['memory', 'write', '--domain', 'nowhere', '--workspace', 'gubern', '--kind', 'fact', '--title', 'x', '--file', 'ok.md', '--as', 'owner-user'])).stderr, /--domain/);
  assert.match((await cli(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'off', '--kind', 'fact', '--title', 'x', '--file', 'ok.md', '--as', 'owner-user'])).stderr, /desabilitado/);
  assert.match((await write('ok.md', ['--agent', 'ceo'])).stderr, /não aceita --agent/);
  assert.match((await cli(root, ['memory', 'write', '--domain', 'gubern_owner', '--workspace', 'gubern', '--kind', 'gossip', '--title', 'x', '--file', 'ok.md', '--as', 'owner-user'])).stderr, /Tipo de nota/);
  assert.match((await cli(root, ['memory', 'show', '--agent', 'ghost', '--as', 'owner-user'])).stderr, /desconhecido/);
  assert.match((await cli(root, ['memory', 'remove', 'note-' + '0'.repeat(32), '--as', 'owner-user'])).stderr, /desconhecida/);
  const events = await readEventLedger(join(root, '.gubern'));
  assert.equal(events.filter((e) => e.event.event_type.startsWith('memory.')).length, 0, 'no memory event reached the ledger');
});

test('vault: init-key outside the project, generate shows the value once, list is metadata only, remove', async (t) => {
  const root = await project(t);
  const keys = await mkdtemp(join(tmpdir(), 'gubern-vault-keys-'));
  t.after(() => rm(keys, { recursive: true, force: true }));
  const keyPath = join(keys, 'vault.key');
  const env = { GUBERN_VAULT_KEY_FILE: keyPath };
  const run = async (argv: string[], e: NodeJS.ProcessEnv = env) => {
    let stdout = ''; let stderr = '';
    const code = await runCli(argv, { cwd: root, env: e, stdout: (v) => { stdout += v; }, stderr: (v) => { stderr += v; } });
    return { code, stdout, stderr };
  };
  assert.match((await run(['vault', 'init-key', join(root, 'inside.key')])).stderr, /dentro do projeto/);
  const init = await run(['vault', 'init-key', keyPath]);
  assert.equal(init.code, 0, init.stderr);
  assert.match((await run(['vault', 'init-key', keyPath])).stderr, /sobrescrita/);
  assert.equal(existsSync(join(root, '.gubern')), false, 'init-key does not create state');

  const generated = await run(['vault', 'generate', 'routine-webhook/daily-brief', '--workspace', 'gubern', '--domain', 'tenant', '--as', 'owner-user']);
  assert.equal(generated.code, 0, generated.stderr);
  const value = /\n([0-9a-f]{64})\n/.exec(generated.stdout)![1]!;
  const listed = await run(['vault', 'list', '--output', 'json']);
  assert.equal(JSON.parse(listed.stdout).entries[0].ref, 'routine-webhook/daily-brief');
  assert.ok(!listed.stdout.includes(value) && !(await run(['vault', 'list'])).stdout.includes(value), 'value never listed');
  const ledger = JSON.stringify(await readEventLedger(join(root, '.gubern')));
  assert.ok(!ledger.includes(value), 'value never in the ledger');

  assert.match((await run(['vault', 'list'], {})).stderr, /GUBERN_VAULT_KEY_FILE/);
  assert.match((await run(['vault', 'generate', 'x/y', '--workspace', 'gubern', '--domain', 'tenant'])).stderr, /--as/);
  assert.match((await run(['vault', 'generate', 'x/y', '--workspace', 'off', '--domain', 'tenant', '--as', 'owner-user'])).stderr, /desabilitado/);
  assert.match((await run(['vault', 'generate', 'x/y', '--workspace', 'gubern', '--domain', 'tenant', '--as', 'owner-user', '--file', 'ceo.yaml'])).stderr, /não aceita --file/);
  assert.equal((await run(['vault', 'remove', 'routine-webhook/daily-brief', '--as', 'owner-user'])).code, 0);
  assert.match((await run(['vault', 'list'])).stdout, /Cofre vazio/);
});

test('routine serve listens on loopback with the vault and stops on signal', async (t) => {
  const root = await project(t);
  const keys = await mkdtemp(join(tmpdir(), 'gubern-serve-keys-'));
  t.after(() => rm(keys, { recursive: true, force: true }));
  const env = { GUBERN_VAULT_KEY_FILE: join(keys, 'vault.key') };
  assert.match((await cli(root, ['routine', 'serve', '--port', '0'])).stderr, /GUBERN_VAULT_KEY_FILE/);
  assert.match((await cli(root, ['routine', 'serve', '--port', '99999'])).stderr, /--port/);
  let out = '';
  const io = { cwd: root, env, stdout: (v: string) => { out += v; }, stderr: (v: string) => { out += v; } };
  assert.equal(await runCli(['vault', 'init-key', env.GUBERN_VAULT_KEY_FILE], io), 0, out);

  const stop = new AbortController();
  let port = 0;
  const serving = runCli(['routine', 'serve', '--port', '0'], { ...io, signal: stop.signal, onListening: (p) => { port = p; } });
  while (port === 0) await new Promise((r) => setTimeout(r, 10));
  const response = await fetch('http://127.0.0.1:' + port + '/routines/ghost/webhook', { method: 'POST', body: '{}' });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { status: 'rejected' });
  stop.abort();
  assert.equal(await serving, 0, out);
  assert.match(out, /ouvindo em http:\/\/127\.0\.0\.1:/);
  assert.match(out, /ghost rejected malformed|ghost rejected unknown_routine/);
  assert.match(out, /encerrado/);
});
