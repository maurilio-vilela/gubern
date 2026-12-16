import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from '../src/cli.js';

// Frente 73 (Camada 2 item g, GUB-017): conformidade estrita entre contracts/, docs/ e src/.
// Cada schema versionado é cruzado com o parser runtime correspondente (enums, consts e
// nomes de propriedades como literais no código), com os exemplos de config/ e com a
// superfície observável da CLI (HELP, vocabulário do README e códigos de saída).
// Os testes rodam a partir de dist/test/; os arquivos ficam na raiz do repositório.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const readRepo = (relative: string): Promise<string> => readFile(join(repoRoot, relative), 'utf8');

// Inventário fechado: schema novo exige nova linha aqui (par schema↔parser), sem presumir cobertura.
const PAIRS: Record<string, string[]> = {
  'agent-result.schema.json': ['src/runtime-adapter.ts'],
  'authorization-gateway.schema.json': ['src/authorization-gateway.ts'],
  'connector-grant.schema.json': ['src/connector-grants.ts'],
  'connector-registry.schema.json': ['src/connector-registry.ts'],
  'context-bridge-access.schema.json': ['src/context-bridge-access.ts'],
  'context-bridge-capabilities.schema.json': ['src/context-bridge.ts'],
  'context-bridge-metrics.schema.json': ['src/context-bridge.ts'],
  'context-bridge-publication.schema.json': ['src/context-bridge.ts'],
  'context-bridge-work-request.schema.json': ['src/context-bridge-work-request.ts'],
  'egress-policy.schema.json': ['src/egress-policy.ts'],
  'model-routing.schema.json': ['src/model-routing.ts'],
  'owner-runtime-profile.schema.json': ['src/owner-runtime-profile.ts'],
  'review-result.schema.json': ['src/review-adapter.ts'],
  'runtime-protocol.schema.json': ['src/runtime-adapter.ts', 'src/runtime-session.ts'],
  'runtime-session.schema.json': ['src/runtime-session.ts'],
  'skill-registry.schema.json': ['src/skill-registry.ts'],
  'task-envelope.schema.json': ['src/task-scheduler.ts'],
};

type Json = Record<string, unknown>;

async function loadSchema(name: string): Promise<Json> {
  return JSON.parse(await readRepo(`contracts/${name}`)) as Json;
}

function walk(node: unknown, path: string, visit: (path: string, value: Json) => void): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => walk(item, `${path}[${index}]`, visit));
    return;
  }
  if (node !== null && typeof node === 'object') {
    visit(path, node as Json);
    for (const [key, value] of Object.entries(node as Json)) walk(value, `${path}.${key}`, visit);
  }
}

test('inventário de schemas é fechado e cada par schema↔parser existe', async () => {
  const { readdir } = await import('node:fs/promises');
  const onDisk = (await readdir(join(repoRoot, 'contracts')))
    .filter((name) => name.endsWith('.schema.json')).sort();
  assert.deepEqual(onDisk, Object.keys(PAIRS).sort());
  for (const sources of Object.values(PAIRS)) {
    for (const source of sources) await access(join(repoRoot, source));
  }
});

test('cada schema é JSON válido com $schema/title/$id únicos e $refs internas resolvíveis', async () => {
  const ids = new Set<string>();
  for (const name of Object.keys(PAIRS)) {
    const schema = await loadSchema(name);
    assert.equal(typeof schema['$schema'], 'string', `${name}: $schema ausente`);
    assert.equal(typeof schema.title, 'string', `${name}: title ausente`);
    assert.equal(typeof schema['$id'], 'string', `${name}: $id ausente`);
    assert.equal(ids.has(schema['$id'] as string), false, `${name}: $id duplicado`);
    ids.add(schema['$id'] as string);
    walk(schema, '$', (path, node) => {
      const ref = node['$ref'];
      if (typeof ref === 'string' && ref.startsWith('#/')) {
        // JSON Pointer local (ex.: #/$defs/decision/properties/reason): cada segmento resolve.
        let target: unknown = schema;
        for (const segment of ref.slice(2).split('/')) {
          const key = segment.replaceAll('~1', '/').replaceAll('~0', '~');
          target = (target as Json)?.[key];
          if (target === undefined) break;
        }
        assert.notEqual(target, undefined, `${name} ${path}: ref não resolvível ${ref}`);
      }
      if (Array.isArray(node.enum)) {
        const values = node.enum.map(String);
        assert.equal(new Set(values).size, values.length, `${name} ${path}: enum com duplicado`);
      }
      const properties = node.properties as Json | undefined;
      if (properties && Array.isArray(node.required)) {
        for (const required of node.required as string[]) {
          assert.notEqual(properties[required], undefined, `${name} ${path}: required ${required} sem property`);
        }
      }
    });
  }
});

test('todo objeto tipado com properties é fechado (additionalProperties false), exceto mapas livres', async () => {
  // Mapas livres legítimos (patternProperties/propertyNames e objetos sem properties,
  // validados contextualmente pelo parser) não são objetos com conjunto fixo de chaves.
  // Vetor que motivou a correção da Frente 73: agent-result checks/artifacts/usage
  // aceitavam chaves extras no schema enquanto validateAgentResult/validateUsage as recusam.
  for (const name of Object.keys(PAIRS)) {
    const schema = await loadSchema(name);
    walk(schema, '$', (path, node) => {
      if (node.type !== 'object' || !node.properties) return;
      if (node.patternProperties || node.propertyNames) return;
      assert.equal(node.additionalProperties, false, `${name} ${path}: objeto com properties sem additionalProperties:false`);
    });
  }
});

test('enums, consts e propriedades de cada schema aparecem como literais no parser correspondente', async () => {
  for (const [name, sources] of Object.entries(PAIRS)) {
    const schema = await loadSchema(name);
    const code = (await Promise.all(sources.map(readRepo))).join('\n');
    walk(schema, '$', (path, node) => {
      if (Array.isArray(node.enum)) {
        for (const value of node.enum) {
          if (typeof value !== 'string') continue;
          assert.ok(code.includes(`'${value}'`) || code.includes(`"${value}"`),
            `${name} ${path}: enum ${value} ausente em ${sources.join(', ')}`);
        }
      }
      if (typeof node.const === 'string') {
        assert.ok(code.includes(node.const), `${name} ${path}: const ${node.const} ausente em ${sources.join(', ')}`);
      }
      const properties = node.properties as Json | undefined;
      if (properties) {
        for (const [prop, propSchema] of Object.entries(properties)) {
          // Rótulo de schema: property que é só $ref para def homônima (ex.: audit_event
          // de connector-grant, cujo def é verificado pelas próprias properties dele).
          const ref = (propSchema as Json)['$ref'];
          if (ref === `#/$defs/${prop}`) continue;
          assert.ok(code.includes(prop), `${name} ${path}: property ${prop} ausente em ${sources.join(', ')}`);
        }
      }
    });
  }
});

test('exemplos JSON de config/ conformam às chaves e consts dos schemas correspondentes', async () => {
  const examples: Array<[string, string]> = [
    ['config/published-capabilities.example.json', 'context-bridge-capabilities.schema.json'],
    ['config/published-metrics.example.json', 'context-bridge-metrics.schema.json'],
    ['config/context-bridge-publication.example.json', 'context-bridge-publication.schema.json'],
    ['config/task-envelope.example.json', 'task-envelope.schema.json'],
    ['config/bridge-work-request.example.json', 'context-bridge-work-request.schema.json'],
  ];
  for (const [examplePath, schemaName] of examples) {
    const example = JSON.parse(await readRepo(examplePath)) as Json;
    const schema = await loadSchema(schemaName);
    const properties = schema.properties as Json;
    for (const key of Object.keys(example)) {
      assert.notEqual(properties[key], undefined, `${examplePath}: chave ${key} fora de ${schemaName}`);
    }
    for (const required of schema.required as string[]) {
      assert.ok(required in example, `${examplePath}: required ${required} ausente`);
    }
    for (const [key, value] of Object.entries(properties)) {
      const expected = (value as Json).const;
      if (expected !== undefined && key in example) {
        assert.deepEqual(example[key], expected, `${examplePath}: ${key} diverge do const do schema`);
      }
    }
  }
});

test('blueprint valida todo contracts/*.schema.json por glob, mesmo fora da lista required', async () => {
  const blueprint = await readRepo('scripts/validate-blueprint.sh');
  assert.ok(blueprint.includes('(root / "contracts").glob("*.schema.json")'),
    'validate-blueprint.sh deve validar por glob todo schema versionado');
});

function helpPhrases(help: string): string[] {
  const section = help.split('Plan options:')[0] ?? '';
  const phrases: string[] = [];
  for (const line of section.split('\n')) {
    if (!/^ {2}[a-z]/.test(line)) continue;
    // A frase do comando são os tokens minúsculos iniciais; a descrição começa com maiúscula
    // e placeholders (<id>, --flag) encerram a frase.
    const words: string[] = [];
    for (const token of line.trim().split(/\s+/)) {
      if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
      words.push(token);
    }
    if (words.length > 0) phrases.push(words.join(' '));
  }
  return phrases;
}

test('HELP lista exatamente os comandos despachados pela CLI (top-level)', async () => {
  const cliSource = await readRepo('src/cli.ts');
  const dispatched = new Set(
    [...cliSource.matchAll(/command === '([a-z-]+)'/g)].map((match) => match[1]),
  );
  dispatched.add('help');
  const captured = { stdout: '', stderr: '' };
  const code = await runCli(['--help'], {
    cwd: repoRoot, env: {},
    stdout: (value: string) => { captured.stdout += value; },
    stderr: (value: string) => { captured.stderr += value; },
  });
  assert.equal(code, 0);
  const helpTop = new Set(helpPhrases(captured.stdout).map((phrase) => phrase.split(' ')[0]));
  assert.deepEqual([...helpTop].sort(), [...dispatched].sort());
});

test('vocabulário do README só contém comandos do HELP ou planejados declarados como tal', async () => {
  const readme = await readRepo('README.md');
  const captured = { stdout: '' };
  await runCli(['--help'], {
    cwd: repoRoot, env: {},
    stdout: (value: string) => { captured.stdout += value; },
    stderr: () => undefined,
  });
  const helpSet = new Set(helpPhrases(captured.stdout));
  const block = readme.split('## Initial command vocabulary')[1]?.split('```')[1] ?? '';
  const vocabulary: string[] = [];
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('gubern ')) continue;
    const words: string[] = [];
    for (const token of trimmed.split(/\s+/).slice(1)) {
      if (!/^[a-z][a-z0-9-]*$/.test(token)) break;
      // Comandos têm 1–2 palavras; a terceira só existe em `runtime supervisor <acao>`.
      // Valores de argumento minúsculos (ex.: routine-engineering) não são comando.
      if (words.length === 2 && !(words[0] === 'runtime' && words[1] === 'supervisor')) break;
      words.push(token);
    }
    if (words.length > 0) vocabulary.push(words.join(' '));
  }
  const planned = vocabulary.filter((command) => !helpSet.has(command)).sort();
  assert.deepEqual(planned, ['audit', 'run', 'wave status']);
  const plannedSentence = readme.split('\n').find((line) => line.includes('remain planned')) ?? '';
  for (const command of ['`run`', '`wave`', '`audit`']) {
    assert.ok(plannedSentence.includes(command), `README deve declarar ${command} como planejado/não implementado`);
  }
});

async function setupProject(t: test.TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-conformance-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await writeFile(join(root, 'gubern.yaml'), JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null,
  }));
  await writeFile(join(root, 'config', 'workspaces.yaml'), JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [{
      id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    }],
  }));
  return root;
}

function capture(cwd: string) {
  const output = { stdout: '', stderr: '' };
  return {
    io: {
      cwd, env: {},
      stdout: (value: string) => { output.stdout += value; },
      stderr: (value: string) => { output.stderr += value; },
    },
    output,
  };
}

test('códigos de saída da CLI: erro é 1 com stdout vazio e diagnóstico em stderr, sem saída parcial', async (t) => {
  const vectors: Array<{ args: string[]; stderr: RegExp }> = [
    { args: ['nope-cmd'], stderr: /^Erro: Comando desconhecido/ },
    { args: ['ledger', 'trace'], stderr: /^Erro: ledger trace exige --correlation/ },
    { args: ['alerts'], stderr: /^Erro: alerts exige --stale-after/ },
    { args: ['workspace', 'validate', 'firmvs', '--bogus', 'x'], stderr: /^Erro: Opção desconhecida: --bogus\./ },
    // Frente 74: --output só aceita o valor json nos quatro comandos; outro
    // valor é recusado fechado antes de qualquer saída (stdout vazio).
    { args: ['doctor', '--output', 'yaml'], stderr: /^Erro: doctor aceita somente --output json/ },
    { args: ['ledger', 'summary', '--output', 'yaml'], stderr: /^Erro: ledger summary aceita somente --output json/ },
    { args: ['ledger', 'freshness', '--stale-after', '60', '--output', 'yaml'], stderr: /^Erro: ledger freshness aceita somente --output json/ },
    { args: ['ledger', 'list', '--output', 'yaml'], stderr: /^Erro: ledger list aceita somente --output json/ },
    // Frente 75: mesmo padrão nos diagnósticos somente leitura agrupados.
    { args: ['workspace', 'list', '--output', 'yaml'], stderr: /^Erro: workspace list aceita somente --output json/ },
    { args: ['workspace', 'validate', 'firmvs', '--output', 'yaml'], stderr: /^Erro: workspace validate aceita somente --output json/ },
    { args: ['ledger', 'verify', '--output', 'yaml'], stderr: /^Erro: ledger verify aceita somente --output json/ },
    { args: ['recovery', 'plan', '--output', 'yaml'], stderr: /^Erro: recovery plan aceita somente --output json/ },
    { args: ['runner', 'runs', '--output', 'yaml'], stderr: /^Erro: runner runs aceita somente --output json/ },
    { args: ['runner', 'profiles', '--output', 'yaml'], stderr: /^Erro: runner profiles aceita somente --output json/ },
    { args: ['runner', 'doctor', '--output', 'yaml'], stderr: /^Erro: runner doctor aceita somente --output json/ },
    { args: ['route', 'validate', '--output', 'yaml'], stderr: /^Erro: route validate aceita somente --output json/ },
    { args: ['gate', 'list', '--output', 'yaml'], stderr: /^Erro: gate list aceita somente --output json/ },
    { args: ['gate', 'checks', '--output', 'yaml'], stderr: /^Erro: gate checks aceita somente --output json/ },
    { args: ['review', 'list', '--output', 'yaml'], stderr: /^Erro: review list aceita somente --output json/ },
    { args: ['review', 'history', '--output', 'yaml'], stderr: /^Erro: review history aceita somente --output json/ },
    { args: ['skill', 'list', '--output', 'yaml'], stderr: /^Erro: skill list aceita somente --output json/ },
    { args: ['skill', 'validate', '--output', 'yaml'], stderr: /^Erro: skill validate aceita somente --output json/ },
    { args: ['route', 'list', '--output', 'yaml'], stderr: /^Erro: route list aceita somente --output json/ },
    { args: ['runtime', 'list', '--output', 'yaml'], stderr: /^Erro: runtime list aceita somente --output json/ },
    { args: ['runtime', 'supervisor', 'status', '--output', 'yaml'], stderr: /^Erro: runtime supervisor status aceita somente --output json/ },
    { args: ['task', 'list', '--output', 'yaml'], stderr: /^Erro: task list aceita somente --output json/ },
    { args: ['task', 'scheduler', '--output', 'yaml'], stderr: /^Erro: task scheduler aceita somente --output json/ },
    { args: ['worktree', 'list', '--output', 'yaml'], stderr: /^Erro: worktree list aceita somente --output json/ },
  ];
  for (const vector of vectors) {
    const root = await setupProject(t);
    const { io, output } = capture(root);
    assert.equal(await runCli(vector.args, io), 1, vector.args.join(' '));
    assert.equal(output.stdout, '', `${vector.args.join(' ')}: erro não deve produzir stdout`);
    assert.match(output.stderr, vector.stderr);
  }
  const root = await setupProject(t);
  const help = capture(root);
  assert.equal(await runCli(['--help'], help.io), 0);
  assert.equal(help.output.stderr, '');
  assert.match(help.output.stdout, /Commands:/);
  const version = capture(root);
  assert.equal(await runCli(['--version'], version.io), 0);
  assert.match(version.output.stdout, /^gubern \d+\.\d+\.\d+\n$/);
});

test('--output json documentado retorna JSON parseável com os marcadores de honestidade', async (t) => {
  const root = await setupProject(t);
  const runJson = async (args: string[]): Promise<Json> => {
    const { io, output } = capture(root);
    assert.equal(await runCli(args, io), 0, args.join(' '));
    assert.equal(output.stderr, '');
    return JSON.parse(output.stdout) as Json;
  };
  const alerts = await runJson(['alerts', '--stale-after', '60', '--output', 'json']);
  assert.equal(alerts.read_only, true);
  assert.equal(alerts.total_alerts, 0);
  const gaps = await runJson(['ledger', 'gaps', '--output', 'json']);
  assert.equal(gaps.read_only, true);
  assert.equal(gaps.evidence_backfilled, false);
  const cost = await runJson(['runtime', 'cost', '--output', 'json']);
  assert.equal(cost.cost_verification, 'unverified');
  assert.equal(cost.official_billing, false);
  assert.equal(cost.read_only, true);
  const dag = await runJson(['plan', 'dag', '--output', 'json']);
  assert.ok(Array.isArray(dag.levels));
  // Frente 74: doctor e o trio ledger aceitam --output json como projeção dos
  // mesmos valores; o trio já emitia esse JSON por padrão (nenhuma chave nova).
  const doctor = await runJson(['doctor', '--output', 'json']);
  assert.equal(doctor.read_only, true);
  assert.equal(doctor.configuration_valid, true);
  assert.equal((doctor.recovery as Json).state_present, false);
  const summary = await runJson(['ledger', 'summary', '--output', 'json']);
  assert.equal(summary.total_events, 0);
  const freshness = await runJson(['ledger', 'freshness', '--stale-after', '60', '--output', 'json']);
  assert.equal(freshness.stale_after_seconds, 60);
  assert.deepEqual(freshness.sources, []);
  const listed = await runJson(['ledger', 'list', '--output', 'json']);
  assert.equal(listed.total_events, 0);
  assert.deepEqual(listed.records, []);
  // Frente 75: diagnósticos somente leitura agrupados projetam os mesmos
  // valores do texto; em projeto vazio, coleções vazias honestas.
  const workspaces = await runJson(['workspace', 'list', '--output', 'json']);
  assert.deepEqual(workspaces.workspaces, [{ id: 'firmvs', status: 'not-configured', authority_domain: 'product_workspace' }]);
  assert.equal(workspaces.read_only, true);
  const verified = await runJson(['ledger', 'verify', '--output', 'json']);
  assert.deepEqual(verified, { event_count: 0, head_hash: null, read_only: true });
  const recovery = await runJson(['recovery', 'plan', '--output', 'json']);
  assert.deepEqual(recovery, {
    state_present: false, pending_total: 0, pending: [], locks_total: 0, locks: [], read_only: true,
  });
  for (const [args, key] of [
    [['runner', 'runs'], 'runs'],
    [['runner', 'profiles'], 'profiles'],
    [['gate', 'list'], 'gates'],
    [['gate', 'checks'], 'checks'],
    [['review', 'list'], 'reviewers'],
    [['review', 'history'], 'reviews'],
    [['skill', 'list'], 'skills'],
    [['task', 'list'], 'tasks'],
    [['worktree', 'list'], 'worktrees'],
  ] as const) {
    const projected = await runJson([...args, '--output', 'json']);
    assert.deepEqual(projected[key], [], args.join(' '));
    assert.equal(projected.read_only, true);
  }
  const skillValidated = await runJson(['skill', 'validate', '--output', 'json']);
  assert.deepEqual(skillValidated, { entries: 0, read_only: true });
  const sessions = await runJson(['runtime', 'list', '--output', 'json']);
  assert.deepEqual(sessions, { sessions: [], matching: 0, read_only: true });
  const supervisor = await runJson(['runtime', 'supervisor', 'status', '--output', 'json']);
  assert.equal(supervisor.read_only, true);
  assert.equal(supervisor.running, false);
  const scheduler = await runJson(['task', 'scheduler', '--output', 'json']);
  assert.deepEqual(scheduler, { queue: [], eligible: 0, blocked: 0, read_only: true });
  const list = capture(root);
  assert.equal(await runCli(['plan', 'list'], list.io), 0);
  assert.equal(list.output.stdout, '[]\n');
});
