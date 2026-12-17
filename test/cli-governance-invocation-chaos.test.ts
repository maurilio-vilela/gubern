import test from 'node:test';
import assert from 'node:assert/strict';
import { assertGovernanceInvocation, type GovernanceArgs } from '../src/cli-governance.js';

/**
 * C6-16 (GUB-017): testes diretos de `assertGovernanceInvocation` — antes, a validação prévia
 * só era exercitada indiretamente pela CLI (`test/cli-governance.test.ts` e a conformidade
 * C4-1/C5-2), sempre com argumentos produzidos pelo parser. Aqui a matriz de
 * subcomandos/opções é chamada com forjas estruturais e coerções que o parser nunca
 * produziria; nada disto toca disco, rede ou estado.
 */

type AnyArgs = GovernanceArgs;

const WS: ReadonlySet<string> = new Set(['gubern', 'platform']);

function args(positionals: readonly string[], options: Record<string, string | string[]> = {}): AnyArgs {
  return {
    positionals,
    options: new Map(Object.entries(options).map(([key, value]) => [key, Array.isArray(value) ? value : [value]])),
  };
}

function call(command: unknown, value: unknown, ...rest: unknown[]): void {
  assertGovernanceInvocation(
    command as 'agent',
    value as AnyArgs,
    (rest.length ? rest[0] : WS) as ReadonlySet<string>,
  );
}

/** Falha fechada e estável: `Error` comum (nunca `TypeError` cru), mensagem PT esperada. */
function fails(command: unknown, value: unknown, pattern: RegExp, ...rest: unknown[]): void {
  assert.throws(
    () => call(command, value, ...rest),
    (error: unknown) => {
      assert.ok(error instanceof Error, 'deve ser Error');
      assert.ok(!(error instanceof TypeError), `não pode vazar TypeError: ${String(error)}`);
      assert.match(error.message, pattern);
      return true;
    },
  );
}

const SHAPE = /Invocação de governança inválida/;
const USAGE = /Uso inválido/;
const OWNER = /Informe o dono/;
const OUTPUT = /--output aceita somente json/;
const ONCE = /só pode ser informada uma vez/;
const PORT = /--port precisa ser um inteiro/;

test('happy paths of every subcommand pass the direct probe', () => {
  const ok: Array<[string, AnyArgs]> = [
    ['agent', args(['list'])],
    ['agent', args(['list'], { config: 'gubern.yaml', output: 'json' })],
    ['agent', args(['register'], { file: 'agent.yaml', as: 'owner-1' })],
    ['agent', args(['retire', 'agent-1'], { as: 'a' })],
    ['agent', args(['assign', 'task_1', 'agent-1'], { as: 'o'.repeat(64) })],
    ['routine', args(['list'], { output: 'json' })],
    ['routine', args(['create'], { file: 'routine.yaml', as: 'owner1' })],
    ['routine', args(['approve', 'daily-brief'], { as: 'owner1' })],
    ['routine', args(['pause', 'daily-brief'], { as: 'owner1' })],
    ['routine', args(['resume', 'daily-brief'], { as: 'owner1' })],
    ['routine', args(['tick'])],
    ['routine', args(['tick'], { output: 'json' })],
    ['routine', args(['serve'])],
    ['routine', args(['serve'], { port: '0' })],
    ['routine', args(['serve'], { port: '65535' })],
    ['memory', args(['write'], { domain: 'tenant', workspace: 'gubern', kind: 'decision', title: 't', file: 'n.md', as: 'owner1' })],
    ['memory', args(['write'], { domain: 'product_master', workspace: 'platform', kind: 'k', title: 't', file: 'f', as: 'owner1' })],
    ['memory', args(['write'], { domain: 'gubern_owner', workspace: 'gubern', kind: 'k', title: 't', file: 'f', as: 'owner1' })],
    ['memory', args(['show'], { agent: 'agent-1', as: 'owner1', output: 'json' })],
    ['memory', args(['remove', 'note-1'], { as: 'owner1' })],
    ['delegation', args(['list'], { as: 'owner1' })],
    ['delegation', args(['show', 'prop-0123456789abcdef'], { as: 'owner1', output: 'json' })],
    ['delegation', args(['approve', 'prop-0123456789abcdef'], { as: 'owner1' })],
    ['delegation', args(['reject', 'prop-0123456789abcdef'], { as: 'owner1' })],
    ['ceo', args(['ask'], { workspace: 'gubern', file: 'msg.md', as: 'owner1' })],
    ['ceo', args(['ask'], { workspace: 'gubern', file: 'msg.md', conversation: 'conv-0123456789abcdef', as: 'owner1' })],
    ['ceo', args(['list'], { as: 'owner1' })],
    ['ceo', args(['thread', 'conv-0123456789abcdef'], { as: 'owner1' })],
  ];
  for (const [command, value] of ok) {
    assert.doesNotThrow(() => call(command, value), `${command} ${value.positionals.join(' ')}`);
  }
});

test('unknown or forged command fails closed instead of falling into the ceo branch', () => {
  // Antes da C6-16, qualquer comando fora da união caía no ramo final (`ceo`) e uma
  // invocação com forma de `ceo list` passava; `vault` é mantido fora desta sonda pela CLI.
  for (const command of ['vault', 'bogus', '', 'AGENT', 'agent ', ' ceo', null, undefined, 123, {}, []]) {
    fails(command, args(['list'], { as: 'owner1' }), USAGE);
  }
});

test('structurally impossible args/workspaces fail with stable PT error, never raw TypeError', () => {
  for (const value of [null, undefined, 'agent list', 42, true]) {
    fails('agent', value, SHAPE);
  }
  for (const positionals of [null, undefined, 'list', 1, {}]) {
    fails('agent', { positionals, options: new Map() }, SHAPE);
  }
  for (const options of [null, undefined, {}, [], 'config', 1]) {
    fails('agent', { positionals: ['list'], options }, SHAPE);
  }
  for (const workspaces of [null, undefined, ['gubern'], 'gubern', { has: () => true }, 1]) {
    fails('agent', args(['list']), SHAPE, workspaces);
  }
  // Valor de opção que não é lista de strings (o parser real só produz esse formato).
  fails('agent', { positionals: ['list'], options: new Map([['output', 'json']]) }, SHAPE);
  fails('agent', { positionals: ['list'], options: new Map([[7, ['json']]]) }, SHAPE);
  fails('agent', { positionals: ['list'], options: new Map([['output', [7]]]) }, SHAPE);
});

test('sparse arrays and non-string entries never pass as absent positions/options', () => {
  const sparseTail = ['list', ,] as unknown[];
  fails('agent', { positionals: sparseTail, options: new Map() }, SHAPE);
  const sparseMiddle = ['assign', , 'agent-1'] as unknown[];
  fails('agent', { positionals: sparseMiddle, options: new Map([['as', ['owner1']]]) }, SHAPE);
  const sparseValues = [,] as unknown[];
  fails('agent', { positionals: ['retire', 'agent-1'], options: new Map([['as', sparseValues]]) }, SHAPE);
  for (const entry of [123, null, undefined, {}, [], true]) {
    fails('agent', { positionals: [entry], options: new Map() }, SHAPE);
    fails('agent', { positionals: ['retire', entry], options: new Map([['as', ['owner1']]]) }, SHAPE);
  }
});

test('coerced scalars are refused: numeric/object --as and --port, object workspace/output', () => {
  // `ID.test(123)` e `/^\d+$/.test(8742)` coagiriam para string antes da C6-16.
  for (const as of [123, { toString: (): string => 'owner1' }, ['owner1'], true]) {
    fails('agent', { positionals: ['retire', 'agent-1'], options: new Map([['as', [as]]]) }, SHAPE);
  }
  for (const port of [8742, { toString: (): string => '8742' }, ['8742'], null]) {
    fails('routine', { positionals: ['serve'], options: new Map([['port', [port]]]) }, SHAPE);
  }
  // Já falhavam fechados por comparação estrita — pinados (agora pela forma estrutural).
  fails('agent', { positionals: ['list'], options: new Map([['output', [{ toString: (): string => 'json' }]]]) }, SHAPE);
  fails('memory', { positionals: ['write'], options: new Map([['domain', ['tenant']], ['workspace', [{ toString: (): string => 'gubern' }]], ['kind', ['k']], ['title', ['t']], ['file', ['f']], ['as', ['owner1']]]) }, SHAPE);
});

test('option matrix: unknown, duplicated and wrong-value options fail per subcommand', () => {
  const cases: Array<[string, AnyArgs, RegExp]> = [
    ['agent', args(['list'], { as: 'owner1' }), /agent list não aceita --as/],
    ['agent', args(['list'], { file: 'f' }), /agent list não aceita --file/],
    ['agent', args(['register'], { file: 'f' }), OWNER],
    ['agent', args(['register'], { file: ['a', 'b'], as: 'owner1' }), ONCE],
    ['agent', args(['retire', 'x'], { as: ['owner1', 'owner2'] }), ONCE],
    ['agent', args(['list'], { output: ['json', 'json'] }), ONCE],
    ['agent', args(['list'], { output: 'text' }), OUTPUT],
    ['agent', args(['list'], { output: 'JSON' }), OUTPUT],
    ['agent', args(['list'], { output: '' }), OUTPUT],
    ['routine', args(['serve'], { port: ['1', '2'] }), ONCE],
    ['routine', args(['tick'], { as: 'owner1' }), /routine tick não aceita --as/],
    ['routine', args(['approve', 'r'], { as: 'owner1', output: 'json' }), /routine approve não aceita --output/],
    ['memory', args(['show'], { as: 'owner1' }), /Informe o agente/],
    ['memory', args(['show'], { agent: 'AGENTE', as: 'owner1' }), /Informe o agente/],
    ['memory', args(['show'], { agent: 'agent-1' }), OWNER],
    ['delegation', args(['list'], {}), OWNER],
    ['delegation', args(['approve', 'p'], { as: 'owner1', output: 'json' }), /delegation approve não aceita --output/],
    ['ceo', args(['ask'], { file: 'f', as: 'owner1' }), /Workspace inexistente/],
    ['ceo', args(['list'], {}), OWNER],
    ['ceo', args(['list'], { workspace: 'gubern', as: 'owner1' }), /ceo list não aceita --workspace/],
  ];
  for (const [command, value, pattern] of cases) fails(command, value, pattern);
});

test('owner id matrix: closed id pattern, no case/unicode/space coercion', () => {
  for (const as of ['', 'Owner1', 'OWNER', 'owner_1', ' owner1', 'owner1 ', 'owner 1', 'dono-ção', '-owner1', 'o'.repeat(65), 'a/b', '..']) {
    fails('agent', args(['retire', 'x'], { as }), OWNER);
  }
  for (const as of ['a', '0', 'owner-1', 'a'.repeat(64), 'owner-']) {
    assert.doesNotThrow(() => call('agent', args(['retire', 'x'], { as })), as);
  }
});

test('positional matrix: arity, unknown subcommands and case fail closed', () => {
  const cases: Array<[string, AnyArgs]> = [
    ['agent', args([])],
    ['agent', args(['LIST'])],
    ['agent', args(['list', 'extra'])],
    ['agent', args(['register', 'extra'])],
    ['agent', args(['retire'])],
    ['agent', args(['retire', 'x', 'extra'])],
    ['agent', args(['assign'])],
    ['agent', args(['assign', 'task_1'])],
    ['agent', args(['assign', 'task_1', 'agent-1', 'extra'], { as: 'owner1' })],
    ['agent', args(['unknown'])],
    ['routine', args([])],
    ['routine', args(['list', 'extra'])],
    ['routine', args(['approve'])],
    ['routine', args(['tick', 'extra'])],
    ['routine', args(['serve', 'extra'])],
    ['routine', args(['destroy', 'x'], { as: 'owner1' })],
    ['memory', args([])],
    ['memory', args(['remove'])],
    ['memory', args(['show', 'extra'], { agent: 'a', as: 'owner1' })],
    ['delegation', args([])],
    ['delegation', args(['show'], { as: 'owner1' })],
    ['delegation', args(['approve'], { as: 'owner1' })],
    ['delegation', args(['decide', 'p'], { as: 'owner1' })],
    ['ceo', args([])],
    ['ceo', args(['thread'], { as: 'owner1' })],
    ['ceo', args(['ask', 'extra'], { workspace: 'gubern', file: 'f', as: 'owner1' })],
  ];
  for (const [command, value] of cases) fails(command, value, USAGE);
});

test('memory write matrix: closed domain set, enabled workspace, required options', () => {
  const base = { workspace: 'gubern', kind: 'k', title: 't', file: 'f', as: 'owner1' };
  for (const domain of ['', 'owner', 'TENANT', 'product-master', 'gubern', 'owner1 ']) {
    fails('memory', args(['write'], { ...base, domain }), /Informe --domain/);
  }
  fails('memory', args(['write'], { ...base }), /Informe --domain/);
  for (const workspace of ['', 'unknown-ws', 'GUBERN', ' gubern']) {
    fails('memory', args(['write'], { domain: 'tenant', kind: 'k', title: 't', file: 'f', as: 'owner1', workspace }), /Workspace inexistente/);
  }
  // Camada seguinte (sonda somente leitura C4-4/C5-2, antes do estado na CLI) recusa
  // --file ausente (`readProjectFile`) e kind/title inválidos (`assertNoteAllowed`);
  // esta sonda pura só confere duplicidade dessas opções — contrato pinado, não fail-open.
  for (const missing of ['kind', 'title', 'file'] as const) {
    const options: Record<string, string> = { domain: 'tenant', workspace: 'gubern', kind: 'k', title: 't', file: 'f', as: 'owner1' };
    delete options[missing];
    assert.doesNotThrow(() => call('memory', args(['write'], options)), `sem --${missing} passa nesta camada`);
  }
  assert.doesNotThrow(() => call('routine', args(['create'], { as: 'owner1' })), 'sem --file passa nesta camada (sonda seguinte recusa)');
  assert.doesNotThrow(() => call('agent', args(['register'], { as: 'owner1' })), 'sem --file passa nesta camada (sonda seguinte recusa)');
  fails('memory', args(['write'], { domain: 'tenant', workspace: 'gubern', kind: ['a', 'b'], title: 't', file: 'f', as: 'owner1' }), ONCE);
});

test('routine serve port matrix: exact integer bounds as strings only', () => {
  for (const port of ['65536', '99999', '123456', '-1', '8742.5', 'abc', '', ' 8742', '8742 ', '0x10', '+80']) {
    fails('routine', args(['serve'], { port }), PORT);
  }
  for (const port of ['0', '1', '80', '8742', '65535', '00080']) {
    assert.doesNotThrow(() => call('routine', args(['serve'], { port })), port);
  }
  // Única opção de serve além de --config.
  fails('routine', args(['serve'], { as: 'owner1' }), /routine serve não aceita --as/);
});

test('probe is pure: forged and valid calls do not mutate args or workspace set', () => {
  const value = args(['write'], { domain: 'tenant', workspace: 'gubern', kind: 'k', title: 't', file: 'f', as: 'owner1' });
  const snapshot = JSON.stringify([...value.options.entries()]);
  const workspaces = new Set(['gubern']);
  assert.doesNotThrow(() => call('memory', value, workspaces));
  fails('memory', args(['write'], { domain: 'tenant', workspace: 'off', kind: 'k', title: 't', file: 'f', as: 'owner1' }), /Workspace inexistente/, workspaces);
  assert.equal(JSON.stringify([...value.options.entries()]), snapshot);
  assert.deepEqual([...workspaces], ['gubern']);
  assert.deepEqual(value.positionals, ['write']);
});
