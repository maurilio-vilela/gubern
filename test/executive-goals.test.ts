import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  EXECUTIVE_GOALS_VERSION,
  MAX_GOALS_FILE_BYTES,
  parseExecutiveGoals,
  readExecutiveGoalsFile,
} from '../src/executive-goals.js';

function validGoal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    goal_id: 'firmvs-completed-q4',
    workspace_id: 'firmvs',
    metric: 'tasks_completed',
    direction: 'at_least',
    target: 10,
    label: 'Concluir 10 tarefas governadas no FIRMVS',
    defined_by: 'owner-maurilio',
    defined_at: '2026-12-22T12:00:00.000Z',
    ...overrides,
  };
}

test('AG-15: parseExecutiveGoals aceita documento version: 1 válido (global e por workspace, com período)', () => {
  const doc = parseExecutiveGoals({
    version: 1,
    goals: [
      validGoal({ period_start: '2026-12-01T00:00:00Z', period_end: '2026-12-31T23:59:59Z' }),
      validGoal({
        goal_id: 'global-zero-stale',
        workspace_id: null,
        metric: 'stale_sources_max',
        direction: 'at_most',
        target: 0,
        label: 'Zero fontes desatualizadas na operação',
      }),
      validGoal({
        goal_id: 'dialogix-alerts-cap',
        workspace_id: 'dialogix',
        metric: 'alerts_max',
        direction: 'at_most',
        target: 2,
        label: 'No máximo 2 alertas ativos no Dialogix',
      }),
    ],
  }, new Set(['firmvs', 'dialogix']));

  assert.equal(doc.version, EXECUTIVE_GOALS_VERSION);
  assert.equal(doc.goals.length, 3);
  assert.equal(doc.goals[0]?.goal_id, 'firmvs-completed-q4');
  assert.equal(doc.goals[0]?.period_start, '2026-12-01T00:00:00Z');
  assert.equal(doc.goals[1]?.workspace_id, null);
  assert.equal(doc.goals[2]?.target, 2);
});

test('AG-15: parseExecutiveGoals falha fechado em versão errada, campos extras (forecast/external/schedule), direção incompatível e timestamps ambíguos', () => {
  const allowed = new Set(['firmvs']);
  const cases: Array<[string, unknown]> = [
    ['não-objeto', null],
    ['versão 2', { version: 2, goals: [validGoal()] }],
    ['lista vazia', { version: 1, goals: [] }],
    ['campo extra forecast', { version: 1, goals: [validGoal({ forecast: true })] }],
    ['campo extra external_url', { version: 1, goals: [validGoal({ external_url: 'https://example.test' })] }],
    ['campo extra schedule no topo', { version: 1, schedule: '0 9 * * *', goals: [validGoal()] }],
    ['direção invertida', { version: 1, goals: [validGoal({ metric: 'tasks_completed', direction: 'at_most' })] }],
    ['métrica inventada', { version: 1, goals: [validGoal({ metric: 'revenue_mrr', direction: 'at_least' })] }],
    ['alvo negativo', { version: 1, goals: [validGoal({ target: -1 })] }],
    ['alvo float', { version: 1, goals: [validGoal({ target: 1.5 })] }],
    ['goal_id duplicado', { version: 1, goals: [validGoal(), validGoal()] }],
    ['workspace fora do registry', { version: 1, goals: [validGoal({ workspace_id: 'desconhecido' })] }],
    ['defined_at naive sem zona', { version: 1, goals: [validGoal({ defined_at: '2026-12-22T12:00:00' })] }],
    ['defined_at impossível 30 fev', { version: 1, goals: [validGoal({ defined_at: '2026-02-30T12:00:00Z' })] }],
    ['period_start > period_end', {
      version: 1,
      goals: [validGoal({ period_start: '2026-12-31T00:00:00Z', period_end: '2026-12-01T00:00:00Z' })],
    }],
    ['label com URL externa', { version: 1, goals: [validGoal({ label: 'Ver https://bi.externo.example' })] }],
    ['label com segredo', { version: 1, goals: [validGoal({ label: 'Bearer supersecrettoken123' })] }],
  ];
  for (const [name, input] of cases) {
    assert.throws(
      () => parseExecutiveGoals(input, allowed),
      (error: unknown) => error instanceof Error && !(error instanceof TypeError) && /[a-zà-ÿ]/.test(error.message),
      name,
    );
  }
});

test('AG-15: readExecutiveGoalsFile lê YAML/JSON dentro do projeto e recusa symlink, hardlink, escape, chaves duplicadas e oversize', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'gubern-ag15-goals-'));
  t.after(async () => rm(base, { recursive: true, force: true }));
  const project = join(base, 'project');
  const outside = join(base, 'outside.yaml');
  await mkdir(join(project, 'config'), { recursive: true });

  const yamlContent = [
    'version: 1',
    'goals:',
    '  - goal_id: firmvs-completed-q4',
    '    workspace_id: firmvs',
    '    metric: tasks_completed',
    '    direction: at_least',
    '    target: 5',
    '    label: Meta local do operador',
    '    defined_by: owner-maurilio',
    '    defined_at: 2026-12-22T12:00:00.000Z',
    '',
  ].join('\n');

  const validFile = join(project, 'config', 'goals.yaml');
  await writeFile(validFile, yamlContent, 'utf8');
  await writeFile(outside, yamlContent, 'utf8');

  const loaded = await readExecutiveGoalsFile(project, 'config/goals.yaml', new Set(['firmvs']));
  assert.equal(loaded.source_path, 'config/goals.yaml');
  assert.match(loaded.sha256, /^[0-9a-f]{64}$/);
  assert.equal(loaded.document.goals[0]?.target, 5);

  // Escape para fora do projeto
  await assert.rejects(() => readExecutiveGoalsFile(project, '../outside.yaml'), /raiz do projeto/);

  // Symlink dentro do projeto apontando para fora ou dentro
  const linkPath = join(project, 'config', 'goals-link.yaml');
  await symlink(outside, linkPath);
  await assert.rejects(() => readExecutiveGoalsFile(project, 'config/goals-link.yaml'), /inválido|raiz do projeto/);

  // Hardlink (nlink > 1)
  const hardlinkPath = join(project, 'config', 'goals-hardlink.yaml');
  await link(outside, hardlinkPath);
  await assert.rejects(() => readExecutiveGoalsFile(project, 'config/goals-hardlink.yaml'), /sem links/);

  // Chave duplicada no YAML
  const dupPath = join(project, 'config', 'goals-dup.yaml');
  await writeFile(dupPath, yamlContent + 'version: 1\n', 'utf8');
  await assert.rejects(() => readExecutiveGoalsFile(project, 'config/goals-dup.yaml'), /YAML\/JSON inválido/);

  // Oversize (> 64 KiB)
  const bigPath = join(project, 'config', 'goals-big.yaml');
  await writeFile(bigPath, 'a'.repeat(MAX_GOALS_FILE_BYTES + 1), 'utf8');
  await assert.rejects(() => readExecutiveGoalsFile(project, 'config/goals-big.yaml'), /64 KiB/);
});
