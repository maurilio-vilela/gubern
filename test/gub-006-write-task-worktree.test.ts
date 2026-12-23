import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli } from './fixtures/agent-project.js';

/**
 * C9-24 (Frente 241-AUTO, GUB-006): critério "cada tarefa de escrita possui
 * checkout isolado e rastreável". O envelope da tarefa não tem flag
 * leitura/escrita: TODA execução que toca um checkout exige o worktree
 * gerenciado da tarefa — `runtime run`, `runner run`, `gate check`,
 * `report` e `review run` falham fechados sem ele, antes de qualquer probe
 * de sandbox ou execução. As transições `ready`/`queue` são só metadados
 * (nenhum checkout é tocado) e seguem sem exigência, por desenho; a ordem
 * canônica é queue -> worktree create -> executar (ver main-path-e2e).
 * Com o worktree, o checkout é rastreável: metadados com branch gerenciada
 * e commit base, evento `task.worktree.created` no ledger e o relatório
 * de execução amarrado a worktree_path/branch/base_commit. Nenhum sandbox
 * é necessário: todas as recusas acontecem antes do probe.
 */

const execFileAsync = promisify(execFile);

test('C9-24/GUB-006: nenhuma execução toca checkout sem worktree gerenciado; com worktree, checkout é rastreável', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-gub-006-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const repository = join(root, 'firmvs');
  await mkdir(repository, { recursive: true });
  for (const args of [['init', '--initial-branch=main'], ['config', 'user.name', 'GUBERN Test'], ['config', 'user.email', 'gubern@example.invalid']]) {
    await execFileAsync('git', args, { cwd: repository });
  }
  await writeFile(join(repository, 'README.md'), '# fixture\n');
  await execFileAsync('git', ['add', '.'], { cwd: repository });
  await execFileAsync('git', ['commit', '-m', 'fixture'], { cwd: repository });
  const head = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: repository })).stdout.trim();
  assert.match(head, /^[a-f0-9]{40}$/);
  const env = { GUBERN_WORKSPACE_FIRMVS: repository };

  const initialized = await cli(root, env, ['init']);
  assert.equal(initialized.code, 0, initialized.stderr);
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['README.md'], policy: 'gub-006-test',
      authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  const state = join(root, '.gubern');
  const profileYaml = (id: string, extra: string[] = []): string[] => [
    `  - id: ${id}`, '    executable: /usr/bin/python3', '    args: ["/workspace/worker.py"]', ...extra,
    '    timeout_seconds: 30', '    cpu_seconds: 30', '    memory_mb: 512',
    '    process_limit: 32', '    file_size_mb: 16', '    max_output_bytes: 65536',
  ];
  await writeFile(join(state, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:',
    ...profileYaml('local-v2', ['    protocol_version: 2']),
    ...profileYaml('local-runner'),
    ...profileYaml('local-gate'),
    ...profileYaml('local-reviewer'),
    '',
  ].join('\n'), { mode: 0o600 });
  await writeFile(join(state, 'gates.yaml'), [
    'version: 1', 'gates:', '  - id: fake-gate', '    workspace_id: firmvs',
    '    profile_id: local-gate', '    required: true', '',
  ].join('\n'), { mode: 0o600 });
  await writeFile(join(state, 'reviewers.yaml'), [
    'version: 1', 'reviewers:', '  - id: reviewer-1', '    workspace_id: firmvs',
    '    profile_id: local-reviewer', '',
  ].join('\n'), { mode: 0o600 });

  const planned = await cli(root, env, ['plan', 'Tarefa de escrita do GUB-006', '--workspace', 'firmvs',
    '--risk', 'L1', '--accept', 'Checkout isolado rastreável', '--max-cost', '5', '--currency', 'USD']);
  assert.equal(planned.code, 0, planned.stderr);
  const taskId = /Plano criado: (task_[a-f0-9-]+)/.exec(planned.stdout)![1]!;
  for (const argv of [['task', 'ready', taskId], ['task', 'queue', taskId]]) {
    const r = await cli(root, env, argv);
    assert.equal(r.code, 0, r.stderr);
  }
  const planPath = join(state, 'plans', taskId + '.json');
  const planBytes = await readFile(planPath, 'utf8');
  const noExecutionArtifacts = async (): Promise<void> => {
    for (const dir of ['runs', 'gate-checks', 'reviews', 'runtime-sessions']) {
      const path = join(state, dir);
      if (existsSync(path)) assert.deepEqual(await readdir(path), [], dir + ' deve estar vazio');
    }
    const ledgerPath = join(state, 'events', 'ledger.ndjson');
    if (existsSync(ledgerPath)) {
      const ledger = await readFile(ledgerPath, 'utf8');
      for (const forbidden of ['task.runner.started', 'task.gates.started']) {
        assert.ok(!ledger.includes(forbidden), 'ledger não deve ter ' + forbidden);
      }
    }
    assert.equal(await readFile(planPath, 'utf8'), planBytes, 'plano byte-idêntico após recusa');
  };

  // Sem worktree: as quatro primeiras vias de execução/coleta recusam
  // fechado com a mesma exigência, sem artefato de execução.
  const attempts: Array<{ argv: string[]; message: RegExp }> = [
    { argv: ['runtime', 'run', taskId, '--profile', 'local-v2'], message: /Worktree gerenciado não encontrado\. Execute gubern worktree create/ },
    { argv: ['runner', 'run', taskId, '--profile', 'local-runner'], message: /Worktree gerenciado não encontrado\. Execute gubern worktree create/ },
    { argv: ['gate', 'check', taskId], message: /Worktree gerenciado não encontrado\. Execute gubern worktree create/ },
    { argv: ['report', taskId], message: /Worktree gerenciado não encontrado para a tarefa/ },
  ];
  for (const attempt of attempts) {
    const r = await cli(root, env, attempt.argv);
    assert.equal(r.code, 1, attempt.argv.join(' ') + ': ' + r.stderr);
    assert.equal(r.stdout, '', attempt.argv.join(' ') + ' sem stdout');
    assert.match(r.stderr, attempt.message, attempt.argv.join(' '));
    await noExecutionArtifacts();
  }

  // Com worktree: checkout isolado e rastreável.
  const created = await cli(root, env, ['worktree', 'create', taskId]);
  assert.equal(created.code, 0, created.stderr);
  const stateReal = await realpath(state);
  const expectedWorktree = join(stateReal, 'worktrees', 'firmvs', taskId);
  const metadata = JSON.parse(await readFile(
    join(stateReal, 'worktree-metadata', 'firmvs-' + taskId + '.json'), 'utf8')) as Record<string, string>;
  assert.equal(metadata.task_id, taskId);
  assert.equal(metadata.workspace_id, 'firmvs');
  assert.equal(metadata.branch, 'gubern/firmvs/' + taskId);
  assert.equal(metadata.base_branch, 'main');
  assert.equal(metadata.base_commit, head);
  assert.equal(metadata.worktree_path, expectedWorktree);
  assert.equal(metadata.repository_root, await realpath(repository));
  const porcelain = (await execFileAsync('git', ['worktree', 'list', '--porcelain'], { cwd: repository })).stdout;
  assert.ok(porcelain.includes('worktree ' + expectedWorktree), 'git confirma o worktree gerenciado');
  assert.ok(porcelain.includes('branch refs/heads/gubern/firmvs/' + taskId), 'git confirma a branch gerenciada');
  const listed = await cli(root, env, ['worktree', 'list']);
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, new RegExp('gubern/firmvs/' + taskId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(listed.stdout, /present/);
  const ledger = await readFile(join(stateReal, 'events', 'ledger.ndjson'), 'utf8');
  const createdEvent = ledger.split('\n').find((line) => line.includes('task.worktree.created'));
  assert.ok(createdEvent, 'evento task.worktree.created no ledger');
  assert.ok(createdEvent.includes(metadata.branch) && createdEvent.includes(head),
    'ledger amarra branch e commit base do checkout');

  // O relatório amarra a evidência ao mesmo checkout rastreável.
  await writeFile(join(expectedWorktree, 'mudanca.txt'), 'mudanca do worker\n');
  const reported = await cli(root, env, ['report', taskId]);
  assert.equal(reported.code, 0, reported.stderr);
  const reportId = /Relatório criado: ([0-9a-f-]{36})/.exec(reported.stdout)![1]!;
  const report = JSON.parse(await readFile(join(stateReal, 'reports', reportId + '.json'), 'utf8')) as Record<string, unknown>;
  // O relatório persistido (schema v2, AUTO-39) amarra branch gerenciada,
  // commit base, HEAD e o worktree_path validado do mesmo checkout.
  assert.equal(report.branch, metadata.branch);
  assert.equal(report.base_commit, metadata.base_commit);
  assert.equal(report.head_commit, head);
  assert.equal(report.schema_version, 2);
  assert.equal(report.worktree_path, expectedWorktree);

  // `review run` também é fail-closed sem o registro do worktree: sem os
  // metadados gerenciados, a revisão não inicia mesmo com relatório válido.
  await rm(join(stateReal, 'worktree-metadata', 'firmvs-' + taskId + '.json'));
  const review = await cli(root, env, ['review', 'run', taskId, '--reviewer', 'reviewer-1', '--report', reportId]);
  assert.equal(review.code, 1, review.stderr);
  assert.equal(review.stdout, '');
  assert.match(review.stderr, /Worktree gerenciado não encontrado para a tarefa/);
  const reviewsDir = join(stateReal, 'reviews');
  assert.ok(!existsSync(reviewsDir) || (await readdir(reviewsDir)).length === 0, 'nenhuma revisão criada');
});
