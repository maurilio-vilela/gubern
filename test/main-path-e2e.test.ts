import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli, profile } from './fixtures/agent-project.js';
import { DurableAgentRoster } from '../src/agent-roster.js';
import { probeSandboxTools } from '../src/sandbox-runner.js';
import type { RuntimeAdapter, RuntimeStartOptions } from '../src/runtime-adapter.js';

/**
 * C9-23 (Frente 240-AUTO, GUB-017) — ponta a ponta do caminho principal num
 * projeto temporário, com runtime/worker FAKE dos testes: init real ->
 * workspace inspect -> plan -> task ready/queue -> worktree create ->
 * runtime run (adapter em processo que escreve um arquivo no worktree e
 * gera o relatório de execução) -> gate check (perfil sandboxado executando
 * um script fake) -> review run (perfil sandboxado respondendo ao protocolo
 * gubern.review.v1 sem findings) -> integration evaluate -> briefing e
 * org-view. Nenhum provider real, rede ou credencial é tocado; o sandbox
 * exige Linux não-root, como nas suítes sandbox-runner existentes.
 */

const execFileAsync = promisify(execFile);
const OWNER = { type: 'owner', id: 'owner-user' } as const;

const FAKE_GATE = "print('fake-gate ok')\n";
const FAKE_REVIEWER = [
  'import json, sys',
  "req = json.loads(sys.stdin.read().strip().splitlines()[0])",
  "print(json.dumps({'protocol': 'gubern.review.v1', 'type': 'result',",
  "  'review_id': req['review_id'], 'task_id': req['task']['task_id'],",
  "  'reviewer_id': req['reviewer_id'], 'findings': []}))",
  '',
].join('\n');

function fakeAdapter(): () => RuntimeAdapter {
  const sessionId = '00000000-0000-4000-8000-0000000000aa';
  return () => ({
    start: async (options: RuntimeStartOptions) => {
      await writeFile(join(options.worktree_path, 'mudanca.txt'), 'mudanca do worker fake\n');
      return { session_id: sessionId, task_id: options.task.task_id, replayed: false };
    },
    status: async () => ({ schema_version: 1, status: 'succeeded', duration_ms: 1, session_id: sessionId }),
    stream: async function* (handle: { task_id: string }) {
      yield {
        type: 'result',
        result: {
          task_id: handle.task_id, status: 'succeeded', summary: 'Feito pelo worker fake.',
          files_changed: ['mudanca.txt'], artifacts: [], checks: [{ status: 'passed' }], usage: {},
        },
      };
    },
  }) as unknown as RuntimeAdapter;
}

test('C9-23: caminho principal completo em projeto temporário com runtime/worker FAKE', async (t) => {
  const probe = await probeSandboxTools();
  if (!probe.available) return t.skip('Sandbox indisponível neste ambiente: ' + probe.detail);

  const root = await mkdtemp(join(tmpdir(), 'gubern-main-path-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const repository = join(root, 'firmvs');
  await mkdir(repository, { recursive: true });
  for (const args of [['init', '--initial-branch=main'], ['config', 'user.name', 'GUBERN Test'], ['config', 'user.email', 'gubern@example.invalid']]) {
    await execFileAsync('git', args, { cwd: repository });
  }
  await writeFile(join(repository, 'README.md'), '# fixture\n');
  await writeFile(join(repository, 'fake-gate.py'), FAKE_GATE);
  await writeFile(join(repository, 'fake-reviewer.py'), FAKE_REVIEWER);
  await execFileAsync('git', ['add', '.'], { cwd: repository });
  await execFileAsync('git', ['commit', '-m', 'fixture'], { cwd: repository });
  const env = { GUBERN_WORKSPACE_FIRMVS: repository };

  // 1) init real + registry do workspace + workspace inspect.
  const initialized = await cli(root, env, ['init']);
  assert.equal(initialized.code, 0, initialized.stderr);
  assert.match(initialized.stdout, /[Ii]nicializad|gubern\.yaml/);
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['README.md'], policy: 'main-path-e2e',
      authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  const inspected = await cli(root, env, ['workspace', 'inspect', 'firmvs']);
  assert.equal(inspected.code, 0, inspected.stderr);
  assert.match(inspected.stdout, /Descoberta somente leitura/);

  // Perfis: runtime v2 (interceptado pelo adapter fake; nunca executado),
  // gate e reviewer executando scripts fake dentro do sandbox.
  const state = join(root, '.gubern');
  const profileYaml = (id: string, executable: string, args: string[], extra: string[] = []): string[] => [
    `  - id: ${id}`, `    executable: ${executable}`, `    args: [${args.join(', ')}]`, ...extra,
    '    timeout_seconds: 30', '    cpu_seconds: 30', '    memory_mb: 512',
    '    process_limit: 32', '    file_size_mb: 16', '    max_output_bytes: 65536',
  ];
  await writeFile(join(state, 'runner-profiles.yaml'), [
    'version: 1', 'profiles:',
    ...profileYaml('local-v2', '/usr/bin/python3', ['"/workspace/worker.py"'], ['    protocol_version: 2']),
    ...profileYaml('local-gate', '/usr/bin/python3', ['"/workspace/fake-gate.py"']),
    ...profileYaml('local-reviewer', '/usr/bin/python3', ['"/workspace/fake-reviewer.py"']),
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

  // 2) plan -> task ready/queue -> worktree create.
  const planned = await cli(root, env, ['plan', 'Entregar mudanca.txt pelo caminho principal', '--workspace', 'firmvs',
    '--risk', 'L1', '--accept', 'Arquivo criado no worktree isolado', '--max-cost', '5', '--currency', 'USD']);
  assert.equal(planned.code, 0, planned.stderr);
  const taskId = /Plano criado: (task_[a-f0-9-]+)/.exec(planned.stdout)![1]!;
  for (const argv of [['task', 'ready', taskId], ['task', 'queue', taskId], ['worktree', 'create', taskId]]) {
    const r = await cli(root, env, argv);
    assert.equal(r.code, 0, r.stderr);
  }

  // 3) runtime run com adapter FAKE: escreve no worktree; `report` inventaria
  //    as mudanças e persiste o relatório de execução.
  const roster = await DurableAgentRoster.open(state);
  await roster.register(profile(), OWNER);
  const assigned = await cli(root, env, ['agent', 'assign', taskId, 'ceo', '--as', 'owner-user']);
  assert.equal(assigned.code, 0, assigned.stderr);
  const ran = await cli(root, env, ['runtime', 'run', taskId, '--profile', 'local-v2'], fakeAdapter());
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /Resultado do agente: succeeded/);
  const reported = await cli(root, env, ['report', taskId]);
  assert.equal(reported.code, 0, reported.stdout + reported.stderr);
  const reportId = /Relatório criado: ([0-9a-f-]{36})/.exec(reported.stdout)?.[1];
  assert.ok(reportId, reported.stdout);
  assert.match(reported.stdout, /Arquivos alterados: 1 /);
  const report = JSON.parse(await readFile(join(state, 'reports', reportId + '.json'), 'utf8')) as { report_id: string };
  assert.equal(report.report_id, reportId);

  // 4) gate check sandboxado com o script fake. O probe de isolamento do
  //    bwrap falha transitoriamente sob carga (visto no CI `validate (22)`
  //    e localmente ~1/6): nesses passos, uma falha com exatamente esse
  //    detalhe é repetida e só se o probe voltar a responder disponível;
  //    falha determinística do sandbox reprova o probe e o teste se pula
  //    honestamente — o fail-closed do sandbox já é pinado
  //    deterministicamente nas suítes sandbox-runner.
  //    AUTO-45 (Frente 260-AUTO): o retry único sobrevivia à falha —
  //    sonda paralela (16 cópias) reproduziu 1 vermelha com o isolamento
  //    sobrevivendo ao retry, e a sonda do probe isolou a causa no ramo do
  //    exec do bwrap/prlimit (~10% por sondagem sob saturação de 24 cópias;
  //    a enumeração /proc do baseline nunca falhou em 960 chamadas). O
  //    retry passa a ser um laço limitado (até 3 repetições), cada uma
  //    ancorada num probe fresco disponível; se o probe responder
  //    indisponível em qualquer ponto — inclusive no probe final após
  //    esgotar as repetições — o teste se pula honestamente, nunca verde
  //    falso; se o probe disser disponível e o passo seguir falhando com
  //    esse detalhe, o resultado vermelho é devolvido como está.
  const sandboxedStep = async (argv: string[]) => {
    const isIsolationFailure = (r: Awaited<ReturnType<typeof cli>>): boolean =>
      r.code !== 0 && (r.stderr + r.stdout).includes('teste de isolamento falhou');
    let result = await cli(root, env, argv);
    for (let attempt = 0; attempt < 3 && isIsolationFailure(result); attempt += 1) {
      const again = await probeSandboxTools();
      if (!again.available) return { skipped: true as const };
      result = await cli(root, env, argv);
    }
    if (isIsolationFailure(result)) {
      const finalProbe = await probeSandboxTools();
      if (!finalProbe.available) return { skipped: true as const };
    }
    return { skipped: false as const, result };
  };
  const gateStep = await sandboxedStep(['gate', 'check', taskId]);
  if (gateStep.skipped) return t.skip('Sandbox indisponível no gate check (probe de isolamento)');
  const gate = gateStep.result;
  assert.equal(gate.code, 0, gate.stdout + gate.stderr);
  assert.match(gate.stdout, /fake-gate ok/);
  assert.match(gate.stdout, /Resultado: passed/);

  // 5) review run independente com o reviewer fake (sem findings).
  const reviewStep = await sandboxedStep(['review', 'run', taskId, '--reviewer', 'reviewer-1', '--report', report.report_id]);
  if (reviewStep.skipped) return t.skip('Sandbox indisponível no review run (probe de isolamento)');
  const review = reviewStep.result;
  assert.equal(review.code, 0, review.stdout + review.stderr);
  assert.match(review.stdout, /Revisão completed/);
  assert.match(review.stdout, /findings 0/);

  // 6) integration evaluate: veredito determinístico, sem autorizar integração.
  const integration = await cli(root, env, ['integration', 'evaluate', taskId, '--output', 'json']);
  assert.equal(integration.code, 0, integration.stdout + integration.stderr);
  const evaluation = JSON.parse(integration.stdout) as Record<string, unknown>;
  assert.equal(evaluation.verdict, 'no_impeding_evidence');
  assert.equal(evaluation.integration_authorized, false);
  assert.equal(evaluation.report_id, report.report_id);

  // 7) briefing e org-view sobre o mesmo estado local.
  const briefing = await cli(root, env, ['briefing', '--stale-after', '60']);
  assert.equal(briefing.code, 0, briefing.stderr);
  assert.match(briefing.stdout, /Briefing executivo local/);
  assert.match(briefing.stdout, /Tarefas \(fonte task-plans\): 1 /);
  const orgView = await cli(root, env, ['org-view', '--stale-after', '60']);
  assert.equal(orgView.code, 0, orgView.stderr);
  assert.match(orgView.stdout, /Organization View local \(somente leitura/);
  assert.match(orgView.stdout, /Workspace firmvs \(FIRMVS, origem registry, fonte workspace-registry\): 1 tarefa\(s\)/);
});
