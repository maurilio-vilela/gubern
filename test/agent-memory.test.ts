import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, rm, mkdtemp, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableAgentRoster, type AgentProfile } from '../src/agent-roster.js';
import { AgentMemory, SHARED_DEPARTMENT, type MemoryPartition } from '../src/agent-memory.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

const OWNER = { type: 'owner', id: 'owner-user' } as const;
const SUPERVISED = { mode: 'supervised', reads_external_content: false } as const;
const ENG: MemoryPartition = { domain: 'tenant', workspace_id: 'gubern', department_id: 'engineering' };
const OPS: MemoryPartition = { ...ENG, department_id: 'ops' };
const SHARED: MemoryPartition = { ...ENG, department_id: SHARED_DEPARTMENT };

function agent(overrides: Partial<AgentProfile>): AgentProfile {
  return {
    agent_id: 'ceo', role: 'ceo', sponsor_id: 'owner-user', domain: 'tenant', workspace_id: 'gubern',
    department_id: 'board', reports_to: null, max_risk_level: 'L3', max_task_cost: 10, currency: 'USD',
    max_turns: 60, persona: '', ...overrides,
  };
}

async function withOrg(fn: (state: string, memory: AgentMemory) => Promise<void>) {
  const state = await mkdtemp(join(tmpdir(), 'gubern-agent-memory-'));
  try {
    const roster = await DurableAgentRoster.open(state);
    await roster.register(agent({}), OWNER);
    await roster.register(agent({ agent_id: 'eng-manager', role: 'manager', department_id: 'engineering', reports_to: 'ceo' }), OWNER);
    await roster.register(agent({ agent_id: 'ops-manager', role: 'manager', department_id: 'ops', reports_to: 'ceo' }), OWNER);
    await roster.register(agent({ agent_id: 'ceo-other', domain: 'product_master', workspace_id: 'gubern' }), OWNER);
    await fn(state, await AgentMemory.open(state));
  } finally {
    await rm(state, { recursive: true, force: true });
  }
}

const note = (title: string, text = 'Preferimos PRs pequenos e revisados.') => ({ kind: 'preference', title, text });

test('agents write only their own partition and read it plus the workspace shared notes', () => withOrg(async (_state, memory) => {
  await memory.write({ type: 'agent', id: 'eng-manager' }, ENG, note('Estilo de PR'), SUPERVISED);
  await memory.write({ type: 'agent', id: 'ops-manager' }, OPS, note('Janela de deploy', 'Deploy só às terças.'), SUPERVISED);
  await memory.write(OWNER, SHARED, note('Missão', 'Entregar com segurança.'), SUPERVISED);

  const eng = await memory.read({ type: 'agent', id: 'eng-manager' });
  assert.deepEqual(eng.notes.map((n) => n.title), ['Estilo de PR', 'Missão']);
  assert.deepEqual(eng.tampered, []);
  const ops = await memory.read({ type: 'agent', id: 'ops-manager' });
  assert.deepEqual(ops.notes.map((n) => n.title), ['Janela de deploy', 'Missão']);

  await assert.rejects(memory.write({ type: 'agent', id: 'eng-manager' }, OPS, note('Invasão'), SUPERVISED), /outside_own_partition/);
  await assert.rejects(memory.write({ type: 'agent', id: 'eng-manager' }, SHARED, note('Invasão'), SUPERVISED), /outside_own_partition/);
  await assert.rejects(memory.write({ type: 'agent', id: 'ceo-other' }, { ...ENG, domain: 'product_master', department_id: 'engineering' }, note('Cruzado'), SUPERVISED), /outside_own_partition/);
  const other = await memory.read({ type: 'agent', id: 'ceo-other' });
  assert.deepEqual(other.notes, [], 'another authority domain sees nothing');
}));

test('owners write only shared notes of workspaces they sponsor', () => withOrg(async (_state, memory) => {
  await assert.rejects(memory.write(OWNER, ENG, note('x'), SUPERVISED), /owner_writes_shared_only/);
  await assert.rejects(memory.write({ type: 'owner', id: 'stranger' }, SHARED, note('x'), SUPERVISED), /not_sponsor/);
  await assert.rejects(memory.write(OWNER, { ...SHARED, workspace_id: 'other-ws' }, note('x'), SUPERVISED), /not_sponsor/);
}));

test('the secret gate refuses the whole note; limits and kinds are enforced', () => withOrg(async (state, memory) => {
  const eng = { type: 'agent', id: 'eng-manager' } as const;
  // Valores falsos montados em tempo de execução: nenhum literal com formato de credencial no repositório
  // (scanners de segredo tratam o texto do teste como vazamento).
  const fake = 'x'.repeat(16);
  const shapes = [
    ['token: api', 'key=', fake].join('_').replace('_key=_', '_key='),
    ['Bear', 'er '].join('') + fake,
    ['sen', 'ha: '].join('') + fake,
    ['-----BEGIN RSA PRI', 'VATE KEY-----'].join(''),
    'use ' + ['gh', 'p_'].join('') + fake + 'abcde',
  ];
  for (const text of shapes) {
    await assert.rejects(memory.write(eng, ENG, note('t', text), SUPERVISED), /credencial/, text);
  }
  await assert.rejects(memory.write(eng, ENG, note('t', 'x'.repeat(1501)), SUPERVISED), /Texto/);
  await assert.rejects(memory.write(eng, ENG, { kind: 'gossip', title: 't', text: 'x' }, SUPERVISED), /Tipo/);
  await assert.rejects(memory.write(eng, ENG, note('t\nmulti'), SUPERVISED), /Título/);
  assert.equal((await readEventLedger(state)).filter((r) => r.event.event_type.startsWith('memory.')).length, 0);
}));

test('unattended runs that read external content cannot write memory', () => withOrg(async (_state, memory) => {
  const eng = { type: 'agent', id: 'eng-manager' } as const;
  await assert.rejects(memory.write(eng, ENG, note('x'), { mode: 'unattended', reads_external_content: true }), /conteúdo externo/);
  assert.match(await memory.write(eng, ENG, note('ok'), { mode: 'unattended', reads_external_content: false }), /^note-[0-9a-f]{32}$/);
}));

test('content lives in 0600 files, the ledger keeps only metadata, and tampering is detected', () => withOrg(async (state, memory) => {
  const eng = { type: 'agent', id: 'eng-manager' } as const;
  const id = await memory.write(eng, ENG, note('Segredo de negócio', 'Margem alvo de 40%.'), SUPERVISED);
  const ledger = JSON.stringify(await readEventLedger(state));
  assert.equal(ledger.includes('Margem alvo'), false);
  assert.equal(ledger.includes('Segredo de negócio'), false);
  const path = join(state, 'agent-memory', 'tenant', 'gubern', 'engineering', id + '.json');
  assert.equal((await stat(path)).mode & 0o777, 0o600);

  const stored = JSON.parse(await readFile(path, 'utf8'));
  stored.text = 'Margem alvo de 90%.';
  await writeFile(path, JSON.stringify(stored), { mode: 0o600 });
  const read = await (await AgentMemory.open(state)).read(eng);
  assert.deepEqual(read.notes, []);
  assert.deepEqual(read.tampered, [id]);
}));

test('removal follows write rules; forged memory events are rejected on replay', () => withOrg(async (state, memory) => {
  const eng = { type: 'agent', id: 'eng-manager' } as const;
  const id = await memory.write(eng, ENG, note('Temporária'), SUPERVISED);
  await assert.rejects(memory.remove({ type: 'agent', id: 'ops-manager' }, id), /outside_own_partition/);
  await memory.remove(eng, id);
  assert.deepEqual((await memory.read(eng)).notes, []);
  assert.deepEqual(await readdir(join(state, 'agent-memory', 'tenant', 'gubern', 'engineering')), []);

  await appendLedgerEvent(state, {
    event_type: 'memory.written', workspace_id: 'gubern', actor_type: 'agent', actor_id: 'ops-manager',
    payload: { note_id: 'note-' + 'a'.repeat(32), domain: 'tenant', workspace: 'gubern', department: 'engineering', kind: 'fact', digest: 'b'.repeat(64) },
  });
  const fresh = await AgentMemory.open(state);
  assert.deepEqual(fresh.rejections.map((r) => r.reason), ['outside_own_partition']);
}));

test('a later retirement does not invalidate notes the agent wrote while active', () => withOrg(async (state, memory) => {
  const roster = await DurableAgentRoster.open(state);
  await roster.register(agent({ agent_id: 'temp-specialist', role: 'specialist', department_id: 'engineering', reports_to: 'eng-manager' }), OWNER);
  const fresh = await AgentMemory.open(state);
  await fresh.write({ type: 'agent', id: 'temp-specialist' }, ENG, note('Antes de sair', 'Documentei o módulo de quotas.'), SUPERVISED);
  await roster.retire('temp-specialist', OWNER);
  const later = await AgentMemory.open(state);
  assert.deepEqual(later.rejections, []);
  assert.deepEqual((await later.read({ type: 'agent', id: 'eng-manager' })).notes.map((n) => n.title), ['Antes de sair']);
  await assert.rejects(later.read({ type: 'agent', id: 'temp-specialist' }), /aposentado/);
  void memory;
}));
