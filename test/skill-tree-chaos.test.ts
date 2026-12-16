import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { runCli } from '../src/cli.js';
import { computeSkillDigest } from '../src/skill-integrity.js';

// Caos offline da árvore de skill instalada lida por `skill verify`
// (`computeSkillDigest`, GUB-011/GUB-017, Frente 91 — Camada 2 item g):
// leitor fora da enumeração de artefatos persistidos da Frente 90, agora
// exercitado sobre cópias temporárias no mesmo padrão das Frentes 72 e
// 76–89. Cada vetor prova o comportamento fail-closed real: exit 1,
// `stdout` vazio (salvo o controle honesto de divergência, abaixo) e
// árvore byte-idêntica ao estado pós-mutação, sem novo evento
// `skill.integrity.checked`. Nenhum sandbox/git real é exercitado.
//
// Inventário/sondas antes das correções (sobre a CLI compilada):
// (a) CONFIRMADO — `skill verify` chamava `ensureStateInsideProject`
//     (mkdir) ANTES de carregar o registry: em projeto fresco sem
//     `.gubern/`, o vetor criava o estado e só então falhava. Correção
//     mínima: nenhuma preparação de estado no handler; no caminho válido
//     (confere ou diverge) `recordLocalEvent` já prepara o estado.
// (b) CONFIRMADO — `.envrc` escapava de `sensitivePath` (a regex de `.env`
//     exige `$|[._-]` após o prefixo) e entrava no digest, enquanto `.env`
//     é bloqueado. Correção mínima: `.envrc` em `BLOCKED_BASENAMES`.
// (c) CONTROLE PINADO (semântica existente, não fail-open de verificação):
//     digest divergente acrescenta o evento com `matches: false` e emite
//     as duas linhas em `stdout` ANTES de lançar o erro — o exit continua
//     1 e nenhuma verificação divergente passa.
// (d) CONTROLE PINADO: `recordLocalEvent` é best-effort em todo o CLI
//     (aviso em `stderr`, operação concluída sem evento) — inclusive o
//     `skill verify` íntegro pode retornar 0 sem persistir o evento se o
//     append ao ledger falhar. É lacuna de observabilidade do mecanismo
//     compartilhado, registrada como resíduo; mudar só este handler
//     criaria semântica divergente sem fechar a verificação.
// (e) CONTROLE PINADO: o digest cobre caminhos+conteúdo; diretórios
//     vazios e modos de arquivo não participam do pin (resíduo honesto).

const execFileAsync = promisify(execFile);

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const CONFIG = [
  'version: 1',
  'workspace_registry: config/workspaces.yaml',
  'state_dir: .gubern',
  'default_workspace: null',
  '',
].join('\n');

const REGISTRY = [
  'version: 1',
  'platform: gubern',
  'workspaces:',
  '  - id: firmvs',
  '    display_name: FIRMVS ERP',
  '    kind: business_operations',
  '    root_path_env: GUBERN_WORKSPACE_FIRMVS',
  '    default_branch: main',
  '    context_sources: [AGENTS.md]',
  '    policy: firmvs-engineering',
  '    authority_domain: product_workspace',
  '    enabled: true',
  '',
].join('\n');

interface Fixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly skillDir: string;
  readonly sha256: string;
}

async function seed(t: test.TestContext): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-skill-tree-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG, { mode: 0o644 });
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY, { mode: 0o644 });
  const workspaceRoot = join(root, 'firmvs');
  const skillDir = join(workspaceRoot, '.agents', 'skills', 'base-skill');
  await mkdir(join(skillDir, 'docs'), { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), '# Base skill\n');
  await writeFile(join(skillDir, 'docs', 'guide.md'), 'guia local\n');
  const digest = await computeSkillDigest(skillDir);
  const stateDir = join(root, '.gubern');
  await mkdir(stateDir, { mode: 0o700 });
  await writeFile(join(stateDir, 'skills.yaml'), [
    'version: 1',
    'skills:',
    '  - name: base-skill',
    '    workspace_id: firmvs',
    '    version: "1.2.3"',
    '    commit: null',
    '    sha256: ' + digest.sha256,
    '    license: MIT',
    '    source: local:reviewed',
    '    runtimes: [claude-code]',
    '    dependencies: []',
    '    conflicts: []',
    '    risk: low',
    '    scripts: false',
    '    status: pinned',
    '    approved_by: operator',
    '    approved_at: 2026-12-12T00:00:00Z',
    '',
  ].join('\n'), { mode: 0o600 });
  return { root, env: { GUBERN_WORKSPACE_FIRMVS: workspaceRoot }, skillDir, sha256: digest.sha256 };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      const rel = relative(directory, path);
      const info = await lstat(path);
      const kind = entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'link' : info.isFile() ? 'file' : 'special';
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

interface LedgerEvent {
  readonly event?: { readonly event_type?: string; readonly payload?: Record<string, unknown> };
}

async function skillEvents(fixture: Fixture): Promise<LedgerEvent[]> {
  let content: string;
  try {
    content = await readFile(join(fixture.root, '.gubern', 'events', 'ledger.ndjson'), 'utf8');
  } catch {
    return [];
  }
  return content.trim().split('\n').filter((line) => line !== '')
    .map((line) => JSON.parse(line) as LedgerEvent)
    .filter((entry) => entry.event?.event_type === 'skill.integrity.checked');
}

async function runVerify(fixture: Fixture, args: readonly string[] = ['skill', 'verify', 'firmvs', 'base-skill']) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli([...args], run.io);
  return { run, code };
}

// Vetor de caos: snapshot pós-mutação → verify recusa fechado sem escrever.
async function assertChaosCloses(
  fixture: Fixture,
  args: readonly string[],
  stderr: RegExp,
): Promise<void> {
  const before = await snapshotTree(fixture.root);
  const eventsBefore = (await skillEvents(fixture)).length;
  const { run, code } = await runVerify(fixture, args);
  assert.equal(code, 1, args.join(' ') + ' aceitou vetor: ' + run.output().stdout);
  assert.equal(run.output().stdout, '', args.join(' ') + ' emitiu stdout sob vetor');
  assert.match(run.output().stderr, stderr, args.join(' '));
  assert.deepEqual(await snapshotTree(fixture.root), before, args.join(' ') + ' escreveu estado sob vetor');
  assert.equal((await skillEvents(fixture)).length, eventsBefore, args.join(' ') + ' registrou evento sob vetor');
}

test('skill verify íntegro confere, registra matches=true e ignora diretório vazio/modo (controles pinados)', async (t) => {
  const fixture = await seed(t);
  const healthy = await runVerify(fixture);
  assert.equal(healthy.code, 0, healthy.run.output().stderr);
  assert.match(healthy.run.output().stdout, /SHA-256 confere/);
  const events = await skillEvents(fixture);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.event!.payload!.matches, true);
  assert.equal(events[0]!.event!.payload!.computed_sha256, fixture.sha256);
  // Controle (e): diretório vazio e modo de arquivo fora do digest.
  await mkdir(join(fixture.skillDir, 'vazio'));
  await chmod(join(fixture.skillDir, 'SKILL.md'), 0o755);
  const again = await runVerify(fixture);
  assert.equal(again.code, 0, again.run.output().stderr);
  assert.match(again.run.output().stdout, /SHA-256 confere/);
});

test('skill verify divergente: evento matches=false e stdout antes do exit 1 (controle pinado)', async (t) => {
  const fixture = await seed(t);
  await writeFile(join(fixture.skillDir, 'SKILL.md'), '# Conteúdo trocado\n');
  const before = await snapshotTree(fixture.root);
  const { run, code } = await runVerify(fixture);
  assert.equal(code, 1);
  assert.match(run.output().stdout, /SHA-256 divergente/);
  assert.match(run.output().stdout, new RegExp('Declarado: ' + fixture.sha256));
  assert.match(run.output().stderr, /^Erro: Conteúdo instalado não corresponde ao checksum declarado\./);
  const events = await skillEvents(fixture);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.event!.payload!.matches, false);
  assert.notEqual(events[0]!.event!.payload!.computed_sha256, fixture.sha256);
  // Única escrita é o próprio evento de auditoria (ledger/lock em .gubern).
  const after = await snapshotTree(fixture.root);
  for (const [path, value] of before) {
    if (path === '.gubern' || path.startsWith('.gubern' + '/')) continue;
    assert.equal(after.get(path), value, path + ' mudou além do evento');
  }
});

test('skill verify: symlink de arquivo/diretório interno e raiz symlink recusam fechado', async (t) => {
  const fileLink = await seed(t);
  const outside = join(fileLink.root, 'fora.md');
  await writeFile(outside, 'fora da árvore\n');
  await symlink(outside, join(fileLink.skillDir, 'atalho.md'));
  await assertChaosCloses(fileLink, ['skill', 'verify', 'firmvs', 'base-skill'], /symlink/);

  const dirLink = await seed(t);
  const outsideDir = join(dirLink.root, 'externo');
  await mkdir(outsideDir);
  await writeFile(join(outsideDir, 'segredo.md'), 'externo\n');
  await symlink(outsideDir, join(dirLink.skillDir, 'atalho-dir'), 'dir');
  await assertChaosCloses(dirLink, ['skill', 'verify', 'firmvs', 'base-skill'], /symlink|sensível/);

  const rootLink = await seed(t);
  const realSkills = join(rootLink.root, 'firmvs', '.agents', 'skills');
  const moved = join(rootLink.root, 'skills-movidas');
  await rm(realSkills, { recursive: true });
  await symlink(moved, realSkills, 'dir').catch(async () => {
    await mkdir(moved, { recursive: true });
    await symlink(moved, realSkills, 'dir');
  });
  await assertChaosCloses(rootLink, ['skill', 'verify', 'firmvs', 'base-skill'], /Erro: .+/);
});

test('skill verify: árvore ausente, SKILL.md ausente e diretório trocado por arquivo recusam fechado', async (t) => {
  const missingTree = await seed(t);
  await rm(join(missingTree.root, 'firmvs', '.agents'), { recursive: true });
  await assertChaosCloses(missingTree, ['skill', 'verify', 'firmvs', 'base-skill'], /Erro: .+/);

  const missingManifest = await seed(t);
  await rm(join(missingManifest.skillDir, 'SKILL.md'));
  await assertChaosCloses(missingManifest, ['skill', 'verify', 'firmvs', 'base-skill'], /SKILL\.md na raiz/);

  const fileInstead = await seed(t);
  await rm(fileInstead.skillDir, { recursive: true });
  await writeFile(fileInstead.skillDir, 'não é diretório\n');
  await assertChaosCloses(fileInstead, ['skill', 'verify', 'firmvs', 'base-skill'], /diretório real, sem symlinks/);
});

test('skill verify: caminhos sensíveis (.env, .envrc, secret, .ssh), .git e hard link recusam fechado', async (t) => {
  const dotEnv = await seed(t);
  await writeFile(join(dotEnv.skillDir, '.env'), 'SEGREDO=1\n');
  await assertChaosCloses(dotEnv, ['skill', 'verify', 'firmvs', 'base-skill'], /potencialmente sensível/);

  const dotEnvrc = await seed(t);
  await writeFile(join(dotEnvrc.skillDir, '.envrc'), 'export TOKEN=1\n');
  await assertChaosCloses(dotEnvrc, ['skill', 'verify', 'firmvs', 'base-skill'], /potencialmente sensível/);

  const secretName = await seed(t);
  await writeFile(join(secretName.skillDir, 'docs', 'my-secret-notes.md'), 'notas\n');
  await assertChaosCloses(secretName, ['skill', 'verify', 'firmvs', 'base-skill'], /potencialmente sensível/);

  const sshDir = await seed(t);
  await mkdir(join(sshDir.skillDir, '.ssh'));
  await writeFile(join(sshDir.skillDir, '.ssh', 'config'), 'host x\n');
  await assertChaosCloses(sshDir, ['skill', 'verify', 'firmvs', 'base-skill'], /potencialmente sensível/);

  const dotGit = await seed(t);
  await mkdir(join(dotGit.skillDir, '.git'));
  await writeFile(join(dotGit.skillDir, '.git', 'config'), '[core]\n');
  await assertChaosCloses(dotGit, ['skill', 'verify', 'firmvs', 'base-skill'], /metadados \.git/);

  const hardLink = await seed(t);
  await link(join(hardLink.skillDir, 'SKILL.md'), join(hardLink.skillDir, 'cópia.md'));
  await assertChaosCloses(hardLink, ['skill', 'verify', 'firmvs', 'base-skill'], /hard link/);
});

test('skill verify: entrada especial (FIFO) e profundidade excessiva recusam fechado', async (t) => {
  const fifo = await seed(t);
  await execFileAsync('mkfifo', [join(fifo.skillDir, 'canal')]);
  await assertChaosCloses(fifo, ['skill', 'verify', 'firmvs', 'base-skill'], /entrada especial/);

  const deep = await seed(t);
  let current = deep.skillDir;
  for (let level = 0; level < 18; level += 1) {
    current = join(current, 'n' + level);
    await mkdir(current);
  }
  await writeFile(join(current, 'fundo.md'), 'fundo\n');
  await assertChaosCloses(deep, ['skill', 'verify', 'firmvs', 'base-skill'], /profundidade máxima/);
});

test('skill verify: skill/workspace não registrados e registry ausente recusam sem evento nem escrita', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, ['skill', 'verify', 'firmvs', 'inexistente'], /^Erro: Skill não registrada para o workspace solicitado\./);
  await assertChaosCloses(fixture, ['skill', 'verify', 'outro-workspace', 'base-skill'], /^Erro: Skill não registrada para o workspace solicitado\./);

  const noRegistry = await seed(t);
  await rm(join(noRegistry.root, '.gubern', 'skills.yaml'));
  await assertChaosCloses(noRegistry, ['skill', 'verify', 'firmvs', 'base-skill'], /^Erro: Registry de skills não encontrado\./);
});

test('skill verify em projeto fresco sem .gubern/: erro não cria estado (correção da Frente 91)', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-skill-tree-fresh-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), CONFIG, { mode: 0o644 });
  await writeFile(join(root, 'config', 'workspaces.yaml'), REGISTRY, { mode: 0o644 });
  const before = await snapshotTree(root);
  const run = capture(root, { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs') });
  const code = await runCli(['skill', 'verify', 'firmvs', 'base-skill'], run.io);
  assert.equal(code, 1);
  assert.equal(run.output().stdout, '');
  assert.match(run.output().stderr, /^Erro: Skill não registrada para o workspace solicitado\./);
  await assert.rejects(stat(join(root, '.gubern')));
  assert.deepEqual(await snapshotTree(root), before);
});

test('skill verify íntegro com ledger inapto: exit 0 com aviso (auditoria best-effort pinada como resíduo)', async (t) => {
  const fixture = await seed(t);
  // `events` como arquivo regular: o append do evento falha e
  // `recordLocalEvent` degrada para aviso — semântica compartilhada do CLI.
  await writeFile(join(fixture.root, '.gubern', 'events'), 'ocupado\n');
  const { run, code } = await runVerify(fixture);
  assert.equal(code, 0, run.output().stderr);
  assert.match(run.output().stdout, /SHA-256 confere/);
  assert.match(run.output().stderr, /não pôde ser registrado no ledger/);
  assert.equal((await skillEvents(fixture)).length, 0);
});
