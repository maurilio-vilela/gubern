import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPlanDecompositionDrafts,
  evaluatePlanDecomposition,
  loadPlanDecompositionProposal,
  parsePlanDecompositionProposal,
  type PlanDecomposition,
  type PlanDecompositionProposal,
} from '../src/plan-decomposition.js';
import type { LogicalModelRoute } from '../src/model-routing.js';

// C6-11 (GUB-017): superfície direta de src/plan-decomposition.ts além do
// caminho nominal (test/plan-decomposition.test.ts) e do caos via CLI da
// Frente 94 (test/plan-decompose-workspace-chaos.test.ts). Entradas
// impossíveis/forjadas em parse/evaluate/build/loader devem falhar fechado
// com erro estável em português — nunca TypeError cru do motor nem erro cru
// do SO com caminho absoluto — e invariantes de tamanho/profundidade nas
// bordas exatas (100 passos, 100 dependências, cadeia de 100 níveis, arquivo
// de 256 KiB).

const ROUTES: readonly LogicalModelRoute[] = [
  { profile: 'architecture-planning', capability: 'high_reasoning', candidates: [] },
];

function step(key: string, dependencies: unknown = [], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key,
    objective: 'objetivo de ' + key,
    dependencies,
    risk_level: 'L1',
    acceptance_criteria: ['critério atendido'],
    budget: { max_estimated_cost: 0, currency: 'BRL', max_runtime_seconds: 60 },
    logical_profile: null,
    ...extra,
  };
}

function rawProposal(steps: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { version: 1, objective: 'objetivo geral', workspace_id: 'firmvs', steps, ...extra };
}

function assertStableThrow(fn: () => unknown, pattern: RegExp): Error {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof Error, 'deve lançar Error');
    assert.ok(!(error instanceof TypeError), 'nunca TypeError cru: ' + String(error));
    assert.match((error as Error).message, pattern);
    return error as Error;
  }
  assert.fail('devia ter lançado');
}

async function assertStableReject(promise: Promise<unknown>, pattern: RegExp): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof Error, 'deve rejeitar com Error');
    assert.ok(!(error instanceof TypeError), 'nunca TypeError cru: ' + String(error));
    assert.match((error as Error).message, pattern);
    return error as Error;
  }
  assert.fail('devia ter rejeitado');
}

test('parse: arrays esparsos e dependências fora do padrão de chave falham fechado com erro estável', () => {
  // Buraco em steps: o laço por índice enxerga undefined como passo inválido,
  // em vez de estourar TypeError cru ao ler .key.
  assertStableThrow(
    () => parsePlanDecompositionProposal(rawProposal([step('a'), , step('b')])),
    /Proposta de decomposição inválida: steps\[1\] deve ser um objeto\./,
  );
  // Buraco em acceptance_criteria: some() antigo pulava o buraco e aceitava
  // um critério inexistente; agora cada índice é conferido.
  assertStableThrow(
    () => parsePlanDecompositionProposal(rawProposal([step('a', [], { acceptance_criteria: [, 'x'] })])),
    /steps\[0\]\.acceptance_criteria deve ser uma lista não vazia de textos\./,
  );
  // Buraco em dependencies idem: ['a', , 'b'] não pode virar dependência undefined.
  assertStableThrow(
    () => parsePlanDecompositionProposal(rawProposal([step('a'), step('b'), step('c', ['a', , 'b'])])),
    /steps\[2\]\.dependencies deve ser uma lista de chaves de passo\./,
  );
  // Dependência que não é chave simbólica válida (espaço, maiúscula) morre no
  // parser, não só como "desconhecida" na avaliação.
  for (const bad of [' ', 'Modelo', 'a_b', 'a/b']) {
    assertStableThrow(
      () => parsePlanDecompositionProposal(rawProposal([step('a'), step('b', [bad])])),
      /steps\[1\]\.dependencies deve ser uma lista de chaves de passo\./,
    );
  }
});

test('evaluate: proposta forjada (sem passar pelo parser) falha fechado, sem TypeError cru nem moldagem silenciosa', () => {
  const forged = (steps: unknown, extra: Record<string, unknown> = {}): unknown =>
    rawProposal(steps, extra);
  const cases: [string, unknown][] = [
    ['proposta null', null],
    ['proposta array', []],
    ['steps string', forged('abc')],
    ['steps objeto', forged({ 0: step('a') })],
    ['passo null', forged([null])],
    ['passo esparso', forged([step('a'), , step('b')])],
    ['chaves duplicadas', forged([step('a'), step('a')])],
    ['chave maiúscula', forged([step('A')])],
    ['risco L9', forged([step('a', [], { risk_level: 'L9' })])],
    ['risco numérico', forged([step('a', [], { risk_level: 9 })])],
    ['dependências string', forged([step('a'), step('b', 'a')])],
    ['dependências null', forged([step('a'), step('b', null)])],
    ['dependências número', forged([step('a'), step('b', 3)])],
    ['critérios string', forged([step('a', [], { acceptance_criteria: 'ok' })])],
    ['critérios null', forged([step('a', [], { acceptance_criteria: null })])],
    ['budget negativo com campo extra', forged([step('a', [], { budget: { max_estimated_cost: -5, currency: 'XXX', max_runtime_seconds: 0, evil: 1 } })])],
    ['budget null', forged([step('a', [], { budget: null })])],
    ['objetivo numérico', forged([step('a', [], { objective: 5 })])],
    ['workspace inválido', { version: 1, objective: 't', workspace_id: 'BAD WS', steps: [step('a')] }],
    ['chave de topo extra', forged([step('a')], { evil: true })],
    ['versão 2', forged([step('a')], { version: 2 })],
  ];
  for (const [name, proposal] of cases) {
    const error = assertStableThrow(
      () => evaluatePlanDecomposition(proposal as PlanDecompositionProposal, ROUTES),
      /Proposta de decomposição inválida/,
    );
    assert.ok(error.message.length > 0, name);
  }
  // Uma proposta montada à mão mas conforme o contrato continua avaliando:
  // a revalidação interna não muda bytes para entradas válidas.
  const result = evaluatePlanDecomposition(forged([step('a'), step('b', ['a'])]) as PlanDecompositionProposal, ROUTES);
  assert.deepEqual(result.levels, [['a'], ['b']]);
  assert.equal(result.overall_risk_level, 'L1');
});

test('evaluate: catálogo de rotas impossível falha fechado; entrada não-objeto é ignorada sem crash', () => {
  const proposal = parsePlanDecompositionProposal(rawProposal([step('a')]));
  assertStableThrow(() => evaluatePlanDecomposition(proposal, null as unknown as LogicalModelRoute[]), /catálogo de rotas/);
  assertStableThrow(() => evaluatePlanDecomposition(proposal, { profile: 'x' } as unknown as LogicalModelRoute[]), /catálogo de rotas/);
  // Catálogo vazio é válido quando nenhum passo declara perfil lógico.
  assert.equal(evaluatePlanDecomposition(proposal, []).total_steps, 1);

  const withProfile = parsePlanDecompositionProposal(rawProposal([
    step('a', [], { logical_profile: 'architecture-planning' }),
  ]));
  // Entrada null/esparsa no catálogo não derruba com TypeError: é ignorada e,
  // sem rota correspondente, o perfil segue não catalogado (fail-closed).
  assertStableThrow(() => evaluatePlanDecomposition(withProfile, [null] as unknown as LogicalModelRoute[]), /perfil lógico não catalogado/);
  const ok = evaluatePlanDecomposition(withProfile, [null, ...ROUTES] as unknown as LogicalModelRoute[]);
  const okSparse = evaluatePlanDecomposition(withProfile, [, ...ROUTES] as unknown as LogicalModelRoute[]);
  assert.equal(okSparse.steps[0]!.capability, 'high_reasoning');
  assert.equal(ok.steps[0]!.capability, 'high_reasoning');
  assert.equal(ok.steps[0]!.capability_support, 'unverified');
});

test('evaluate: invariantes de grafo nas bordas — cadeia de 100 níveis, ciclo longo, leque de 99 dependências', () => {
  const chain = Array.from({ length: 100 }, (_, i) => step('s' + i, i === 0 ? [] : ['s' + (i - 1)]));
  const chained = evaluatePlanDecomposition(parsePlanDecompositionProposal(rawProposal(chain)), ROUTES);
  assert.equal(chained.total_steps, 100);
  assert.equal(chained.level_count, 100);
  assert.deepEqual(chained.levels.at(-1), ['s99']);

  const cycle = Array.from({ length: 100 }, (_, i) =>
    step('s' + i, ['s' + ((i + 1) % 100)]));
  assertStableThrow(
    () => evaluatePlanDecomposition(parsePlanDecompositionProposal(rawProposal(cycle)), ROUTES),
    /ciclo detectado/,
  );

  const fan: Record<string, unknown>[] = [step('root')];
  for (let i = 0; i < 98; i++) fan.push(step('s' + i, ['root']));
  fan.push(step('join', fan.slice(1).map((s) => s.key as string)));
  const fanned = evaluatePlanDecomposition(parsePlanDecompositionProposal(rawProposal(fan)), ROUTES);
  assert.equal(fanned.total_steps, 100);
  assert.deepEqual(fanned.levels.at(-1), ['join']);
});

test('parse: tetos de contagem — 101 passos e 101 dependências recusados; exatamente 100 aceitos', () => {
  const manySteps = Array.from({ length: 101 }, (_, i) => step('s' + i));
  assertStableThrow(() => parsePlanDecompositionProposal(rawProposal(manySteps)), /steps deve ser uma lista de 1 a 100 passos\./);
  const exactSteps = Array.from({ length: 100 }, (_, i) => step('s' + i));
  assert.equal(parsePlanDecompositionProposal(rawProposal(exactSteps)).steps.length, 100);

  const manyDeps = [step('root'), step('join', Array.from({ length: 101 }, (_, i) => 'd' + i))];
  assertStableThrow(
    () => parsePlanDecompositionProposal(rawProposal(manyDeps)),
    /steps\[1\]\.dependencies deve ser uma lista de chaves de passo\./,
  );
});

const IDS = [
  'task_11111111-1111-4111-8111-111111111111',
  'task_22222222-2222-4222-8222-222222222222',
  'task_33333333-3333-4333-8333-333333333333',
  'task_44444444-4444-4444-8444-444444444444',
];

function mintFrom(ids: string[]): () => string {
  let next = 0;
  return () => ids[next++]!;
}

function validPair(): { proposal: PlanDecompositionProposal; decomposition: PlanDecomposition } {
  const proposal = parsePlanDecompositionProposal(rawProposal([
    step('a', [], { risk_level: 'L2' }),
    step('b', ['a']),
  ]));
  return { proposal, decomposition: evaluatePlanDecomposition(proposal, ROUTES) };
}

test('build: entradas estruturalmente impossíveis falham com erro estável, nunca TypeError cru', () => {
  const { proposal, decomposition } = validPair();
  assertStableThrow(() => buildPlanDecompositionDrafts(null as unknown as PlanDecompositionProposal, decomposition, mintFrom(IDS)), /Proposta de decomposição inválida/);
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, null as unknown as PlanDecomposition, mintFrom(IDS)), /Proposta de decomposição inválida/);
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, decomposition, mintFrom(IDS), null as unknown as Record<string, string>), /Proposta de decomposição inválida/);
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, { ...decomposition, steps: [null, decomposition.steps[1]] } as unknown as PlanDecomposition, mintFrom(IDS)), /Proposta de decomposição inválida/);
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, { ...decomposition, steps: [decomposition.steps[0], , decomposition.steps[1]] } as unknown as PlanDecomposition, mintFrom(IDS)), /Proposta de decomposição inválida/);
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, { ...decomposition, levels: null } as unknown as PlanDecomposition, mintFrom(IDS)), /os níveis da avaliação divergem/);
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, { ...decomposition, levels: 'ab' } as unknown as PlanDecomposition, mintFrom(IDS)), /os níveis da avaliação divergem/);
});

test('build: mint duplicado só mudando a caixa é duplicado; requested_by/created_at não-string falham fechado', () => {
  const { proposal, decomposition } = validPair();
  assertStableThrow(
    () => buildPlanDecompositionDrafts(proposal, decomposition, mintFrom([IDS[0]!, 'TASK_11111111-1111-4111-8111-111111111111'])),
    /identidade cunhada duplicada/,
  );
  assertStableThrow(
    () => buildPlanDecompositionDrafts(proposal, decomposition, mintFrom(IDS), { requested_by: 123 as unknown as string }),
    /requested_by não pode ser vazio\./,
  );
  assertStableThrow(
    () => buildPlanDecompositionDrafts(proposal, decomposition, mintFrom(IDS), { requested_by: { toString: () => 'op' } as unknown as string }),
    /requested_by não pode ser vazio\./,
  );
  // Objeto cuja coerção textual seria uma data válida não passa pela checagem:
  // created_at precisa ser string antes de qualquer Date.parse.
  assertStableThrow(
    () => buildPlanDecompositionDrafts(proposal, decomposition, mintFrom(IDS), { created_at: { toString: () => '2026-01-01T00:00:00.000Z' } as unknown as string }),
    /created_at inválido para materialização\./,
  );
  assertStableThrow(
    () => buildPlanDecompositionDrafts(proposal, decomposition, mintFrom(IDS), { created_at: 20261216 as unknown as string }),
    /created_at inválido para materialização\./,
  );
});

test('build: avaliação divergente em risco geral, contagem de níveis, nível do passo, perfil ou capacidade é recusada', () => {
  const { proposal, decomposition } = validPair();

  const wrongRisk = structuredClone(decomposition) as any;
  wrongRisk.overall_risk_level = 'L0'; // proposta tem um passo L2
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, wrongRisk, mintFrom(IDS)), /diverge do risco geral/);

  const wrongCount = structuredClone(decomposition) as any;
  wrongCount.level_count = 99;
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, wrongCount, mintFrom(IDS)), /diverge da contagem de níveis/);

  const wrongLevel = structuredClone(decomposition) as any;
  wrongLevel.steps.find((s: any) => s.key === 'b')!.level = 99;
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, wrongLevel, mintFrom(IDS)), /diverge dos níveis declarados/);

  const wrongProfile = structuredClone(decomposition) as any;
  wrongProfile.steps.find((s: any) => s.key === 'a')!.logical_profile = 'architecture-planning';
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, wrongProfile, mintFrom(IDS)), /diverge do perfil lógico/);

  const forgedVerified = structuredClone(decomposition) as any;
  forgedVerified.steps[0]!.capability = 'evil';
  forgedVerified.steps[0]!.capability_support = 'verified';
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, forgedVerified, mintFrom(IDS)), /diverge da capacidade/);

  const forgedAbsent = structuredClone(decomposition) as any;
  forgedAbsent.steps[0]!.capability_support = 'unverified';
  assertStableThrow(() => buildPlanDecompositionDrafts(proposal, forgedAbsent, mintFrom(IDS)), /diverge da capacidade/);

  // E a avaliação honesta segue materializando (nenhum byte muda no caminho válido).
  const result = buildPlanDecompositionDrafts(proposal, decomposition, mintFrom(IDS), { created_at: '2026-01-01T00:00:00.000Z' });
  assert.equal(result.overall_risk_level, 'L2');
  assert.equal(result.level_count, 2);
  assert.deepEqual(result.plans.map((p) => p.task_id), [IDS[0], IDS[1]]);
});

test('loader: raiz/arquivo impossíveis e erro do SO viram erro estável sem caminho absoluto; borda exata de 256 KiB', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-plan-loader-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  // Raiz inexistente: realpath cru vazaria ENOENT com o caminho absoluto.
  const missingRoot = join(root, 'nao-existe');
  const missingError = await assertStableReject(loadPlanDecompositionProposal(missingRoot, 'p.json'), /não encontrada: p\.json\./);
  assert.ok(!missingError.message.includes(missingRoot), 'mensagem não pode vazar o caminho da raiz');

  // Tipos impossíveis nos dois parâmetros: nunca TypeError cru do node:path/fs.
  await assertStableReject(loadPlanDecompositionProposal(123 as unknown as string, 'p.json'), /não encontrada: p\.json\./);
  await assertStableReject(loadPlanDecompositionProposal('', 'p.json'), /não encontrada: p\.json\./);
  await assertStableReject(loadPlanDecompositionProposal('/tm\0p', 'p.json'), /não encontrada: p\.json\./);
  await assertStableReject(loadPlanDecompositionProposal(root, 42 as unknown as string), /Proposta de decomposição inválida/);
  await assertStableReject(loadPlanDecompositionProposal(root, undefined as unknown as string), /Proposta de decomposição inválida/);

  // Arquivo ilegível (permissão): o open cru vazaria EACCES com caminho absoluto.
  if (typeof process.getuid === 'function' && process.getuid() !== 0) {
    const secret = join(root, 'segredo.json');
    await writeFile(secret, JSON.stringify(rawProposal([step('a')])));
    await chmod(secret, 0o000);
    t.after(async () => { await chmod(secret, 0o644).catch(() => {}); });
    const denied = await assertStableReject(loadPlanDecompositionProposal(root, 'segredo.json'), /não pôde ser lida/);
    assert.ok(!denied.message.includes(root), 'mensagem não pode vazar o caminho absoluto');
  }

  // Borda exata do teto de tamanho: 262144 bytes carrega; 262145 recusa fechado.
  const skeleton = (pad: string) =>
    JSON.stringify(rawProposal([step('a', [], { objective: pad })]));
  const baseLength = Buffer.byteLength(skeleton(''), 'utf8');
  const exact = skeleton('x'.repeat(256 * 1024 - baseLength));
  assert.equal(Buffer.byteLength(exact, 'utf8'), 256 * 1024);
  await writeFile(join(root, 'exata.json'), exact);
  const loaded = await loadPlanDecompositionProposal(root, 'exata.json');
  assert.equal(loaded.steps.length, 1);

  await writeFile(join(root, 'acima.json'), exact + ' ');
  await assertStableReject(loadPlanDecompositionProposal(root, 'acima.json'), /arquivo regular não-symlink de até 256 KiB\./);
});
