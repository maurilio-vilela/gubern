// AUTO-24 (GUB-017, C8-INV nº 4): ramos não cobertos de `src/sandbox-runner.ts`
// pinados diretamente, SOMENTE TESTES (módulo GUB-008 sob gate; nenhum `src/`
// tocado — régua verificação-primeiro dos inventários AUTO). Fakes locais:
// `/proc` fixture em diretório temporário, `spawn_process` falso, worktrees
// temporários. Nenhum bwrap/prlimit real, rede ou credencial.
//
// Pins comportamentais atuais documentados como [ABERTA] para decisão humana
// (gate proíbe corrigir `src/` nesta frente; mesmo padrão do AUTO-14):
// (1) `saveRunnerRunRecord` não valida `run_id` — um id forjado com `../`
//     grava o JSON fora do diretório de estado (contido aqui dentro do
//     sandbox temporário do teste); caminho de produção usa
//     `createRunnerRunId()`, mas a superfície direta aceita o escape.
// (2) `loadRunnerProfiles` com estado sob um arquivo regular propaga o erro
//     cru do SO (ENOTDIR com caminho absoluto), sem embrulho estável PT.
//
// Resíduos honestos (não pinados de propósito — sem gatilho determinístico):
// - guarda "registry mudou durante a leitura" (re-stat do handle aberto):
//   corrida entre `lstat`/`open`/`stat` sem gancho de sincronia observável;
// - `findSystemExecutable` (catch + retorno `undefined`) e os ramos do probe
//   para root/não-Linux/dependências ausentes/falha de baseline: diretórios
//   de sistema fixos e condições do host (remover `/usr/bin/bwrap` ou trocar
//   de UID está fora do alcance do teste);
// - recuperações de corrida do roubo do lock vazio (`rename`/`lstat` falhos
//   e restauração por divergência de dev/ino): mutação concorrente sem
//   ponto de sincronia — flake (lição do AUTO-07);
// - teto de 50.000 entradas da varredura do worktree: exigiria 50.001
//   arquivos por execução (custo desproporcional na suíte; o ramo é uma
//   contagem monótona simples já exercitada abaixo do teto);
// - `isWithinRoot` do registry: a rejeição de symlink no `lstat` pré-empta
//   qualquer caminho canônico para fora do estado pela superfície pública.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, readFile, rm, writeFile, chmod, link, symlink, readdir, realpath, stat } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {
  assertRunnerWorkspaceSafe,
  buildSandboxArguments,
  getCurrentRealUidProcessCount,
  listRunnerRunRecords,
  loadRunnerProfiles,
  runSandboxedCommand,
  runnerCommandFingerprint,
  saveRunnerRunRecord,
  type RunnerProfile,
  type RunnerResult,
  type RunnerRunRecord,
} from '../src/sandbox-runner.js';

function profile(overrides: Partial<RunnerProfile> = {}): RunnerProfile {
  return {
    id: 'node-tests',
    executable: '/usr/bin/node',
    args: ['--version'],
    timeout_seconds: 30,
    cpu_seconds: 20,
    memory_mb: 1024,
    process_limit: 32,
    file_size_mb: 128,
    max_output_bytes: 16_384,
    ...overrides,
  };
}

async function tempRoot(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => rm(root, { recursive: true, force: true }));
  return root;
}

const TOOLS = { bwrap_path: '/usr/bin/bwrap', prlimit_path: '/usr/bin/prlimit' };

test('nproc baseline: status ilegível (EACCES) do próprio UID falha fechado com erro estável PT', async (t) => {
  const uid = process.getuid?.();
  if (uid === undefined || uid === 0) return t.skip('requer UID real não-zero (root lê arquivo 0000)');
  const proc = await tempRoot(t, 'gubern-sandbox-cov-eacces-own-');
  await mkdir(join(proc, '111', 'task'), { recursive: true });
  await writeFile(join(proc, '111', 'status'), `Uid:\t${uid}\t${uid}\t${uid}\t${uid}\n`);
  await writeFile(join(proc, '111', 'task', '1'), '');
  await chmod(join(proc, '111', 'status'), 0o000);
  const error = await getCurrentRealUidProcessCount(proc, uid).then(
    () => { throw new Error('esperava rejeição do baseline'); },
    (caught: unknown) => caught as NodeJS.ErrnoException,
  );
  assert.equal(error.code, undefined);
  assert.match(error.message, /Não foi possível contar as tarefas do próprio usuário; limite de processos não pode ser aplicado com segurança\./);
  assert.ok(!error.message.includes(proc), `caminho absoluto vazou: ${error.message}`);
});

test('nproc baseline: status ilegível (EACCES) de processo de outro UID é ignorado e o válido conta', async (t) => {
  const uid = process.getuid?.();
  if (uid === undefined || uid === 0) return t.skip('requer UID real não-zero (root lê arquivo 0000)');
  const proc = await tempRoot(t, 'gubern-sandbox-cov-eacces-other-');
  const otherUid = 999_999;
  assert.notEqual(otherUid, uid);
  // 111: ilegível; o dono do diretório é o UID real (≠ uidOverride), então o
  // ramo EACCES de terceiro apenas continua a varredura.
  await mkdir(join(proc, '111', 'task'), { recursive: true });
  await writeFile(join(proc, '111', 'status'), `Uid:\t${otherUid}\n`);
  await chmod(join(proc, '111', 'status'), 0o000);
  // 222: entrada válida do UID alvo com 3 tasks (1 nome não-numérico fora).
  await mkdir(join(proc, '222', 'task'), { recursive: true });
  await writeFile(join(proc, '222', 'status'), `Uid:\t${otherUid}\t${otherUid}\n`);
  await writeFile(join(proc, '222', 'task', '1'), '');
  await writeFile(join(proc, '222', 'task', '2'), '');
  await writeFile(join(proc, '222', 'task', '3'), '');
  await writeFile(join(proc, '222', 'task', 'self'), '');
  assert.equal(await getCurrentRealUidProcessCount(proc, otherUid), 3);
});

test('nproc baseline: entrada numérica como arquivo regular (ENOTDIR) e status como diretório (EISDIR) viram erro estável PT', async (t) => {
  const assertStable = async (promise: Promise<number>, proc: string): Promise<void> => {
    const error = await promise.then(
      () => { throw new Error('esperava rejeição do baseline'); },
      (caught: unknown) => caught as NodeJS.ErrnoException,
    );
    assert.equal(error.code, undefined);
    assert.match(error.message, /Não foi possível contar as tarefas do próprio usuário; limite de processos não pode ser aplicado com segurança\./);
    assert.ok(!error.message.includes(proc), `caminho absoluto vazou: ${error.message}`);
  };
  const procFile = await tempRoot(t, 'gubern-sandbox-cov-entry-file-');
  await writeFile(join(procFile, '111'), 'not-a-directory');
  await assertStable(getCurrentRealUidProcessCount(procFile, 1000), procFile);

  const procDir = await tempRoot(t, 'gubern-sandbox-cov-status-dir-');
  await mkdir(join(procDir, '111', 'status'), { recursive: true });
  await assertStable(getCurrentRealUidProcessCount(procDir, 1000), procDir);
});

test('buildSandboxArguments recusa caminho relativo e modo de acesso fora do conjunto fechado', () => {
  assert.throws(() => buildSandboxArguments('relative/worktree', profile()), /Worktree precisa ser um caminho absoluto\./);
  assert.throws(
    () => buildSandboxArguments('/abs/worktree', profile(), 'exec' as never),
    /Modo de acesso ao worktree inválido\./,
  );
  // Controle positivo: os dois modos válidos seguem montando o worktree.
  assert.ok(buildSandboxArguments('/abs/worktree', profile(), 'read-only').includes('--ro-bind'));
  assert.ok(buildSandboxArguments('/abs/worktree', profile(), 'read-write').includes('--bind'));
});

test('runnerCommandFingerprint é determinístico, hex de 64 chars e sensível a executável/args', () => {
  const base = runnerCommandFingerprint(profile());
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(runnerCommandFingerprint(profile()), base);
  assert.notEqual(runnerCommandFingerprint(profile({ args: ['-v'] })), base);
  assert.notEqual(runnerCommandFingerprint(profile({ executable: '/usr/bin/true' })), base);
});

interface FakeChild {
  child: EventEmitter & {
    stdout: PassThrough | undefined;
    stderr: PassThrough | undefined;
    stdin: PassThrough | null;
    pid: number | undefined;
    kill: (signal?: NodeJS.Signals) => boolean;
  };
  kills: Array<NodeJS.Signals | undefined>;
}

function fakeChild(options: { pid?: number | undefined; stdout?: boolean; stdin?: boolean } = {}): FakeChild {
  const child = new EventEmitter() as FakeChild['child'];
  child.stdout = options.stdout === false ? undefined : new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = options.stdin === false ? null : new PassThrough();
  child.pid = options.pid === undefined ? 4242 : options.pid;
  const kills: FakeChild['kills'] = [];
  child.kill = (signal?: NodeJS.Signals) => { kills.push(signal); return true; };
  return { child, kills };
}

async function realWorktree(t: { after: (fn: () => Promise<void>) => void }, prefix: string): Promise<string> {
  const root = await tempRoot(t, prefix);
  return realpath(root);
}

test('runSandboxedCommand recusa teto de processos fora da faixa antes de qualquer spawn', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const worktree = await realWorktree(t, 'gubern-sandbox-cov-ceiling-');
  let invoked = false;
  const spawnProcess = (() => { invoked = true; throw new Error('must not spawn'); }) as unknown as typeof spawn;
  await assert.rejects(
    runSandboxedCommand(worktree, profile({ process_limit: 300_000 }), TOOLS, { spawn_process: spawnProcess }),
    /Limite de processos do runner fora da faixa suportada\./,
  );
  assert.equal(invoked, false);
});

test('runSandboxedCommand sem stdout no filho mata o processo e falha com mensagem estável', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const worktree = await realWorktree(t, 'gubern-sandbox-cov-nostdout-');
  const { child, kills } = fakeChild({ stdout: false });
  const spawnProcess = (() => child) as unknown as typeof spawn;
  await assert.rejects(
    runSandboxedCommand(worktree, profile(), TOOLS, { spawn_process: spawnProcess }),
    /Não foi possível capturar a saída limitada do processo runner\./,
  );
  assert.deepEqual(kills, ['SIGKILL']);
});

test('runSandboxedCommand com stdin solicitado mas canal ausente mata o processo e falha com mensagem estável', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const worktree = await realWorktree(t, 'gubern-sandbox-cov-nostdin-');
  const { child, kills } = fakeChild({ stdin: false });
  const spawnProcess = (() => child) as unknown as typeof spawn;
  await assert.rejects(
    runSandboxedCommand(worktree, profile(), TOOLS, { spawn_process: spawnProcess, stdin_data: '{}' }),
    /Canal stdin do processo sandbox não foi criado\./,
  );
  assert.deepEqual(kills, ['SIGKILL']);
});

test('runSandboxedCommand abortado após o início termina cancelled; grupo que falha cai para kill direto', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const worktree = await realWorktree(t, 'gubern-sandbox-cov-abort-');
  // AUTO-35: o abort só é disparado DEPOIS do spawn observável. Antes, o
  // teste abortava de imediato e sondava `kills` com orçamento fixo de
  // 400×5ms — mas o kill só pode ocorrer após o spawn (o listener de abort
  // é registrado no trecho síncrono que sucede o spawn), e a cadeia
  // pré-spawn (realpath, inspeção do workspace e a varredura completa de
  // `/proc` do baseline de processos) estica sem limite sob carga: foi
  // esse orçamento fixo que falhou com `[]` sob carga (Frentes 218/232/
  // 246-AUTO; 1 em 3 isolado no host da Trilha B). Aguardar o sinal
  // observável do spawn torna o abort determinístico sem afrouxar
  // asserção nem timeout; se o runner falhar antes do spawn, a corrida
  // expõe o erro real em vez de um `kills` vazio enganoso.
  const abortAfterSpawn = async (
    fake: FakeChild,
    extra: { signal_process_group?: (pid: number, signal: NodeJS.Signals) => void } = {},
  ): Promise<RunnerResult> => {
    let signalSpawn!: () => void;
    const spawned = new Promise<void>((resolve) => { signalSpawn = resolve; });
    const spawnProcess = (() => { signalSpawn(); return fake.child; }) as unknown as typeof spawn;
    const controller = new AbortController();
    const promise = runSandboxedCommand(worktree, profile(), TOOLS, {
      spawn_process: spawnProcess,
      abort_signal: controller.signal,
      ...extra,
    });
    const failure = promise.then(() => null, (error: unknown) => error);
    const spawnedOrFailure = await Promise.race([spawned.then(() => null), failure]);
    if (spawnedOrFailure !== null) throw spawnedOrFailure;
    controller.abort();
    assert.deepEqual(fake.kills, ['SIGTERM']);
    fake.child.emit('close', 0, null);
    return promise;
  };
  // Subcaso 1: signal_process_group lança → fallback para child.kill(SIGTERM).
  {
    const result = await abortAfterSpawn(fakeChild(), {
      signal_process_group: () => { throw new Error('grupo indisponível'); },
    });
    assert.equal(result.status, 'cancelled');
  }
  // Subcaso 2: filho sem pid → sendSignal vai direto ao kill do filho.
  {
    const result = await abortAfterSpawn(fakeChild({ pid: undefined }));
    assert.equal(result.status, 'cancelled');
  }
});

test('runSandboxedCommand classifica erro de spawn do filho e erro de stdin como spawn_error', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const worktree = await realWorktree(t, 'gubern-sandbox-cov-errors-');
  {
    const { child } = fakeChild();
    const spawnProcess = (() => {
      queueMicrotask(() => {
        child.emit('error', new Error('spawn boom'));
        child.emit('close', 1, null);
      });
      return child;
    }) as unknown as typeof spawn;
    const result = await runSandboxedCommand(worktree, profile(), TOOLS, { spawn_process: spawnProcess });
    assert.equal(result.status, 'spawn_error');
  }
  {
    const { child } = fakeChild();
    const spawnProcess = (() => {
      queueMicrotask(() => {
        child.stdin?.emit('error', new Error('stdin boom'));
        child.emit('close', 0, null);
      });
      return child;
    }) as unknown as typeof spawn;
    const result = await runSandboxedCommand(worktree, profile(), TOOLS, {
      spawn_process: spawnProcess,
      stdin_data: '{"ping":true}',
    });
    assert.equal(result.status, 'spawn_error');
  }
});

test('runSandboxedCommand com owner_plan de outro usuário recusa antes de qualquer spawn', async (t) => {
  if (process.platform !== 'linux') return t.skip('Linux sandbox runner only');
  const worktree = await realWorktree(t, 'gubern-sandbox-cov-owner-');
  assert.notEqual(userInfo().username, 'gubern-user-inexistente-xyz');
  let invoked = false;
  const spawnProcess = (() => { invoked = true; throw new Error('must not spawn'); }) as unknown as typeof spawn;
  await assert.rejects(
    runSandboxedCommand(worktree, profile(), TOOLS, {
      spawn_process: spawnProcess,
      owner_plan: { unix_user: 'gubern-user-inexistente-xyz' } as never,
    }),
    /Perfil de dono exige que o runner rode como o usuário dedicado do plano\./,
  );
  assert.equal(invoked, false);
});

test('loadRunnerProfiles recusa executável ausente, fora das raízes de sistema ou não-regular', async (t) => {
  const writeRegistry = async (root: string, executable: string): Promise<void> => {
    await writeFile(join(root, 'runner-profiles.yaml'), [
      'version: 1',
      'profiles:',
      '  - id: node-tests',
      `    executable: ${executable}`,
      '    args: []',
      '    timeout_seconds: 30',
      '    cpu_seconds: 20',
      '    memory_mb: 512',
      '    process_limit: 16',
      '    file_size_mb: 16',
      '    max_output_bytes: 16384',
      '',
    ].join('\n'), { mode: 0o600 });
  };

  const missing = await tempRoot(t, 'gubern-sandbox-cov-exec-missing-');
  await writeRegistry(missing, '/usr/bin/gubern-nao-existe-xyz');
  await assert.rejects(loadRunnerProfiles(missing), /Executável não encontrado para o perfil node-tests\./);

  const userDir = await tempRoot(t, 'gubern-sandbox-cov-exec-userdir-');
  const userExecutable = join(userDir, 'meu-binario');
  await writeFile(userExecutable, '#!/bin/sh\n', { mode: 0o755 });
  await writeRegistry(userDir, userExecutable);
  await assert.rejects(loadRunnerProfiles(userDir), /precisa estar em \/usr, \/bin ou \/sbin/);

  const directory = await tempRoot(t, 'gubern-sandbox-cov-exec-dir-');
  await writeRegistry(directory, '/usr/bin');
  await assert.rejects(loadRunnerProfiles(directory), /Executável do perfil node-tests não é arquivo regular\./);
});

test('loadRunnerProfiles recusa YAML inválido, registry symlink, registry com hardlink e propaga ENOTDIR cru sob arquivo [ABERTA]', async (t) => {
  const yamlRoot = await tempRoot(t, 'gubern-sandbox-cov-yaml-');
  await writeFile(join(yamlRoot, 'runner-profiles.yaml'), 'version: 1\nprofiles:\n\t- id: node-tests\n', { mode: 0o600 });
  await assert.rejects(loadRunnerProfiles(yamlRoot), /YAML inválido no registry de perfis runner\./);

  const linkRoot = await tempRoot(t, 'gubern-sandbox-cov-reglink-');
  const realRegistry = join(linkRoot, 'real.yaml');
  await writeFile(realRegistry, 'version: 1\nprofiles: []\n', { mode: 0o600 });
  await symlink(realRegistry, join(linkRoot, 'runner-profiles.yaml'));
  await assert.rejects(loadRunnerProfiles(linkRoot), /Registry de perfis inválido: use arquivo regular com permissões 0600/);

  const hardlinkRoot = await tempRoot(t, 'gubern-sandbox-cov-reghard-');
  const registryPath = join(hardlinkRoot, 'runner-profiles.yaml');
  await writeFile(registryPath, 'version: 1\nprofiles: []\n', { mode: 0o600 });
  await link(registryPath, join(hardlinkRoot, 'segundo-nome.yaml'));
  await assert.rejects(loadRunnerProfiles(hardlinkRoot), /Registry de perfis inválido: use arquivo regular com permissões 0600/);

  // [ABERTA] comportamento atual: estado sob arquivo regular não é embrulhado
  // em erro estável — o ENOTDIR cru do SO (com caminho) propaga.
  const fileRoot = await tempRoot(t, 'gubern-sandbox-cov-statfile-');
  const filePath = join(fileRoot, 'arquivo');
  await writeFile(filePath, 'x');
  const error = await loadRunnerProfiles(join(filePath, 'sub')).then(
    () => { throw new Error('esperava rejeição do registry'); },
    (caught: unknown) => caught as NodeJS.ErrnoException,
  );
  assert.equal(error.code, 'ENOTDIR');
});

test('assertRunnerWorkspaceSafe recusa profundidade acima do teto e resume achados além de oito com reticências', async (t) => {
  const deep = await tempRoot(t, 'gubern-sandbox-cov-deep-');
  let current = deep;
  for (let depth = 1; depth <= 34; depth += 1) {
    current = join(current, 'd' + depth);
    await mkdir(current);
  }
  await assert.rejects(assertRunnerWorkspaceSafe(deep), /profundidade máxima de inspeção do runner\./);

  const many = await tempRoot(t, 'gubern-sandbox-cov-many-');
  for (let index = 1; index <= 9; index += 1) {
    await writeFile(join(many, `f${index}.env`), 'SEGREDO=1\n');
  }
  const error = await assertRunnerWorkspaceSafe(many).then(
    () => { throw new Error('esperava rejeição da varredura'); },
    (caught: unknown) => caught as Error,
  );
  assert.match(error.message, /potencialmente sensíveis; runner bloqueado:/);
  assert.match(error.message, /, …\. Remova ou mova os itens para fora do worktree\./);
});

function minimalRecord(runId: string): RunnerRunRecord {
  return { run_id: runId } as unknown as RunnerRunRecord;
}

const RUN_ID = '11111111-2222-4333-8444-555555555555';

test('saveRunnerRunRecord recusa runs/ permissivo ou symlink sem escrever nada', async (t) => {
  const permissive = await tempRoot(t, 'gubern-sandbox-cov-saveruns-');
  await mkdir(join(permissive, 'runs'), { mode: 0o755 });
  await assert.rejects(
    saveRunnerRunRecord(permissive, minimalRecord(RUN_ID)),
    /Diretório local de execuções inválido ou com permissões amplas\./,
  );
  assert.deepEqual(await readdir(join(permissive, 'runs')), []);

  const linked = await tempRoot(t, 'gubern-sandbox-cov-savelink-');
  await mkdir(join(linked, 'real-runs'), { mode: 0o700 });
  await symlink(join(linked, 'real-runs'), join(linked, 'runs'));
  await assert.rejects(
    saveRunnerRunRecord(linked, minimalRecord(RUN_ID)),
    /Diretório local de execuções inválido ou com permissões amplas\./,
  );
  assert.deepEqual(await readdir(join(linked, 'real-runs')), []);
});

test('saveRunnerRunRecord limpa o temporário quando a escrita falha (diretório somente leitura e registro circular)', async (t) => {
  const readonlyRoot = await tempRoot(t, 'gubern-sandbox-cov-savero-');
  const runsDir = join(readonlyRoot, 'runs');
  await mkdir(runsDir, { mode: 0o700 });
  await chmod(runsDir, 0o500);
  try {
    await assert.rejects(saveRunnerRunRecord(readonlyRoot, minimalRecord(RUN_ID)));
  } finally {
    await chmod(runsDir, 0o700);
  }
  assert.deepEqual(await readdir(runsDir), []);

  const circularRoot = await tempRoot(t, 'gubern-sandbox-cov-savecirc-');
  const circular: Record<string, unknown> = { run_id: RUN_ID };
  circular.self = circular;
  await assert.rejects(
    saveRunnerRunRecord(circularRoot, circular as unknown as RunnerRunRecord),
    /circular/i,
  );
  assert.deepEqual(await readdir(join(circularRoot, 'runs')), []);
});

test('saveRunnerRunRecord com run_id forjado escapa do estado somente leitura [ABERTA: comportamento atual pinado]', async (t) => {
  // PINADO COMO COMPORTAMENTO ATUAL (gate GUB-008 proíbe corrigir `src/`
  // nesta frente): `run_id` com `../../` grava fora de `runs/` — aqui
  // contido no sandbox temporário controlado pelo teste. Decisão humana
  // registrada em `.Codex/coord/inbox-human.md`.
  const sandbox = await tempRoot(t, 'gubern-sandbox-cov-escape-');
  const state = join(sandbox, 'a', 'state');
  await mkdir(state, { recursive: true });
  const target = await saveRunnerRunRecord(state, minimalRecord('../../../escape'));
  assert.equal(target, join(sandbox, 'escape.json'));
  const persisted = JSON.parse(await readFile(target, 'utf8')) as { run_id: string };
  assert.equal(persisted.run_id, '../../../escape');
});

test('listRunnerRunRecords em estado inexistente devolve vazio sem criar estado', async (t) => {
  const root = await tempRoot(t, 'gubern-sandbox-cov-listmissing-');
  const missing = join(root, 'nao-existe');
  assert.deepEqual(await listRunnerRunRecords(missing), []);
  await assert.rejects(stat(missing));
});
