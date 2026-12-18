import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/cli.js';
import { FileSecretVault, VAULT_ROTATED_EVENT, VAULT_ROTATION_STARTED_EVENT } from '../src/file-secret-vault.js';
import { readEventLedger } from '../src/event-ledger.js';

const CONFIG = ['version: 1', 'workspace_registry: config/workspaces.yaml', 'state_dir: .gubern', 'default_workspace: null', ''].join('\n');
const REGISTRY = JSON.stringify({
  version: 1,
  platform: 'gubern',
  workspaces: [
    {
      id: 'gubern',
      display_name: 'GUBERN',
      kind: 'software',
      root_path_env: 'GUBERN_WORKSPACE_GUBERN',
      default_branch: 'main',
      context_sources: ['AGENTS.md'],
      policy: 'gubern-engineering',
      authority_domain: 'gubern_owner',
      enabled: true,
    },
  ],
});

async function setup(t: test.TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'gubern-vault-rotate-cli-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'project');
  const keys = join(base, 'keys');
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(keys, { recursive: true, mode: 0o700 });
  await writeFile(join(root, 'gubern.yaml'), CONFIG);
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY);
  return { base, root, keys, state: join(root, '.gubern') };
}

async function cli(root: string, argv: readonly string[], env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  const code = await runCli([...argv], {
    cwd: root,
    env,
    stdout: (value) => { stdout += value; },
    stderr: (value) => { stderr += value; },
  });
  return { code, stdout, stderr };
}

test('vault rotate pela CLI: recusa sem confirmação, --output inválido e chave insegura sem mutar disco', async (t) => {
  const { root, keys, state } = await setup(t);
  const key1 = join(keys, 'k1.key');
  const key2 = join(keys, 'k2.key');
  assert.equal((await cli(root, ['vault', 'init-key', key1])).code, 0);
  assert.equal((await cli(root, ['vault', 'init-key', key2])).code, 0);
  const env = { GUBERN_VAULT_KEY_FILE: key1 };

  assert.equal((await cli(root, ['vault', 'generate', 'webhook/a', '--workspace', 'gubern', '--domain', 'gubern_owner', '--as', 'owner-user'], env)).code, 0);
  const vaultFile = join(state, 'vault', 'secrets.json');
  const beforeBytes = await readFile(vaultFile, 'utf8');
  const beforeEvents = (await readEventLedger(state)).length;

  // Sem --confirm-rotate yes
  const noConfirm = await cli(root, ['vault', 'rotate', key2, '--as', 'owner-user'], env);
  assert.equal(noConfirm.code, 1);
  assert.equal(noConfirm.stdout, '');
  assert.match(noConfirm.stderr, /--confirm-rotate yes/);

  // Com --confirm-rotate no
  const wrongConfirm = await cli(root, ['vault', 'rotate', key2, '--as', 'owner-user', '--confirm-rotate', 'no'], env);
  assert.equal(wrongConfirm.code, 1);
  assert.equal(wrongConfirm.stdout, '');
  assert.match(wrongConfirm.stderr, /--confirm-rotate yes/);

  // Com --output yaml
  const badOutput = await cli(root, ['vault', 'rotate', key2, '--as', 'owner-user', '--confirm-rotate', 'yes', '--output', 'yaml'], env);
  assert.equal(badOutput.code, 1);
  assert.equal(badOutput.stdout, '');
  assert.match(badOutput.stderr, /--output aceita somente json/);

  // Sem --as
  const noActor = await cli(root, ['vault', 'rotate', key2, '--confirm-rotate', 'yes'], env);
  assert.equal(noActor.code, 1);
  assert.equal(noActor.stdout, '');
  assert.match(noActor.stderr, /--as/);

  // Nova chave com permissão ampla
  await chmod(key2, 0o644);
  const badPerm = await cli(root, ['vault', 'rotate', key2, '--as', 'owner-user', '--confirm-rotate', 'yes'], env);
  assert.equal(badPerm.code, 1);
  assert.equal(badPerm.stdout, '');
  assert.match(badPerm.stderr, /0600/);
  await chmod(key2, 0o600);

  assert.equal(await readFile(vaultFile, 'utf8'), beforeBytes);
  assert.equal((await readEventLedger(state)).length, beforeEvents);
});

test('vault rotate pela CLI: rotaciona v1->v2 em texto e v2->v2 em --output json, sem vazar chave ou segredo e retomando estado misto', async (t) => {
  const { root, keys, state } = await setup(t);
  const key1 = join(keys, 'k1.key');
  const key2 = join(keys, 'k2.key');
  const key3 = join(keys, 'k3.key');
  assert.equal((await cli(root, ['vault', 'init-key', key1])).code, 0);
  assert.equal((await cli(root, ['vault', 'init-key', key2])).code, 0);
  assert.equal((await cli(root, ['vault', 'init-key', key3])).code, 0);

  const key1Hex = (await readFile(key1, 'utf8')).trim();
  const key2Hex = (await readFile(key2, 'utf8')).trim();
  const key3Hex = (await readFile(key3, 'utf8')).trim();

  const gen = await cli(root, ['vault', 'generate', 'webhook/daily', '--workspace', 'gubern', '--domain', 'gubern_owner', '--as', 'owner-user'], { GUBERN_VAULT_KEY_FILE: key1 });
  assert.equal(gen.code, 0, gen.stderr);
  const generatedSecretHex = gen.stdout.match(/[0-9a-f]{64}/)?.[0];
  assert.ok(generatedSecretHex, 'segredo gerado deve aparecer uma única vez no generate');

  // Rotação 1 (texto, v1 -> v2)
  const rot1 = await cli(
    root,
    ['vault', 'rotate', key2, '--as', 'owner-user', '--confirm-rotate', 'yes', '--key-id', 'vk_rot_2'],
    { GUBERN_VAULT_KEY_FILE: key1 },
  );
  assert.equal(rot1.code, 0, rot1.stderr);
  assert.match(rot1.stdout, /vk_rot_2/);
  assert.match(rot1.stdout, /GUBERN_VAULT_KEY_FILE/);
  assert.equal(rot1.stdout.includes(key1Hex), false);
  assert.equal(rot1.stdout.includes(key2Hex), false);
  assert.equal(rot1.stdout.includes(generatedSecretHex), false);
  assert.equal((await stat(key1)).isFile(), true, 'chave antiga não foi apagada');

  // Conferir que o segredo resolve com key2 e mantém o mesmo valor
  const vault2 = await FileSecretVault.open(state, { keyPath: key2, projectRoot: root });
  const scope = { grant_id: 'g1', connection_id: 'c1', workspace_id: 'gubern', domain: 'gubern_owner' } as const;
  assert.ok(await (await vault2.resolve('webhook/daily', scope)).use((v) => v.toString('hex') === generatedSecretHex));

  // Simular crash no meio de uma segunda rotação (k2 -> k3) para provar retomada via CLI --key-id
  await assert.rejects(
    () => vault2.rotateMasterKey({
      newKeyPath: key3,
      ownerId: 'owner-user',
      newKeyId: 'vk_rot_3',
      onStepForTest: (step) => {
        if (step === 'registered') throw new Error('SIMULATED_CRASH');
      },
    }),
    /SIMULATED_CRASH/,
  );
  vault2.dispose();

  // Retomada via CLI com --output json
  const rot2 = await cli(
    root,
    ['vault', 'rotate', key3, '--as', 'owner-user', '--confirm-rotate', 'yes', '--key-id', 'vk_rot_3', '--output', 'json'],
    { GUBERN_VAULT_KEY_FILE: key2 },
  );
  assert.equal(rot2.code, 0, rot2.stderr);
  assert.equal(rot2.stdout.includes(key2Hex), false);
  assert.equal(rot2.stdout.includes(key3Hex), false);
  assert.equal(rot2.stdout.includes(generatedSecretHex), false);

  const parsed = JSON.parse(rot2.stdout) as {
    version: number;
    previous_key_id: string;
    new_key_id: string;
    total_entries: number;
    reencrypted_entries: number;
    resumed: boolean;
    old_key_retained: boolean;
    next_step: string;
  };
  assert.equal(parsed.version, 2);
  assert.equal(parsed.previous_key_id, 'vk_rot_2');
  assert.equal(parsed.new_key_id, 'vk_rot_3');
  assert.equal(parsed.total_entries, 1);
  assert.equal(parsed.reencrypted_entries, 1);
  assert.equal(parsed.resumed, true);
  assert.equal(parsed.old_key_retained, true);
  assert.match(parsed.next_step, /GUBERN_VAULT_KEY_FILE/);

  const vault3 = await FileSecretVault.open(state, { keyPath: key3, projectRoot: root });
  assert.ok(await (await vault3.resolve('webhook/daily', scope)).use((v) => v.toString('hex') === generatedSecretHex));
  vault3.dispose();

  const events = (await readEventLedger(state)).map((r) => r.event.event_type);
  assert.ok(events.includes(VAULT_ROTATION_STARTED_EVENT));
  assert.equal(events.filter((e) => e === VAULT_ROTATED_EVENT).length, 2);
});
