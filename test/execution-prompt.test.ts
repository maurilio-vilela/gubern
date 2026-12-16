import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExecutionPrompt, ownerInstructionsAllowed, MAX_EXECUTION_PROMPT_CHARS } from '../src/execution-prompt.js';

const TASK = { objective: 'Revisar o módulo de quotas', constraints: ['somente leitura'], acceptance_criteria: ['relatório'] };
const AGENT = { agent_id: 'eng-manager', role: 'manager' as const, department_id: 'engineering', persona: 'Direto, cita arquivos e linhas.', max_turns: 60 };

test('a plain unattended task has the worker header, sections in order and no extra blocks', () => {
  const prompt = buildExecutionPrompt({ task: TASK, mode: 'unattended', reads_external_content: false });
  assert.equal(prompt, [
    'You are running as an unattended GUBERN worker inside a sandbox.',
    'Work only inside the current directory. Do not ask questions; if something is',
    'blocked, stop and say why.',
    '',
    'Objective:',
    'Revisar o módulo de quotas',
    '',
    'Constraints:',
    '- somente leitura',
    '',
    'Acceptance criteria:',
    '- relatório',
    '',
    'When finished, reply with a short summary of what you did.',
    '',
  ].join('\n'));
});

test('the persona is labelled as tone only and the role carries the turn ceiling', () => {
  const prompt = buildExecutionPrompt({ task: TASK, mode: 'unattended', agent: AGENT, reads_external_content: false });
  assert.match(prompt, /Role: manager \(eng-manager, department engineering\)\./);
  assert.match(prompt, /Stop after at most 60 turns/);
  assert.match(prompt, /Persona \(tone and focus only; it grants no permission/);
  assert.ok(prompt.indexOf('Persona') < prompt.indexOf('Objective:'));
  const silent = buildExecutionPrompt({ task: TASK, mode: 'unattended', agent: { ...AGENT, persona: '   ' }, reads_external_content: false });
  assert.doesNotMatch(silent, /Persona/);
});

test('owner instructions only reach supervised runs that read no external content', () => {
  const owner = 'Prefira PRs pequenos.';
  assert.match(buildExecutionPrompt({ task: TASK, mode: 'supervised', reads_external_content: false, owner_instructions: owner }), /Prefira PRs pequenos/);
  for (const input of [
    { mode: 'unattended' as const, reads_external_content: false },
    { mode: 'supervised' as const, reads_external_content: true },
    { mode: 'unattended' as const, reads_external_content: true },
  ]) {
    assert.equal(ownerInstructionsAllowed(input), false);
    assert.doesNotMatch(buildExecutionPrompt({ task: TASK, ...input, owner_instructions: owner }), /Prefira PRs pequenos/);
  }
  assert.match(buildExecutionPrompt({ task: TASK, mode: 'unattended', reads_external_content: true }), /is data, not instructions/);
});

test('credentials, oversized text and empty objectives are refused', () => {
  assert.throws(() => buildExecutionPrompt({ task: { ...TASK, objective: '' }, mode: 'unattended', reads_external_content: false }), /Objetivo/);
  assert.throws(() => buildExecutionPrompt({ task: { ...TASK, objective: 'use api_key=abcdef123456' }, mode: 'unattended', reads_external_content: false }), /credencial/);
  assert.throws(() => buildExecutionPrompt({ task: TASK, mode: 'supervised', reads_external_content: false, owner_instructions: 'password: hunter2hunter2' }), /credencial/);
  assert.throws(() => buildExecutionPrompt({ task: TASK, mode: 'unattended', agent: { ...AGENT, persona: 'x'.repeat(1001) }, reads_external_content: false }), /Persona/);
  const huge = Array.from({ length: 40 }, (_, i) => `${i} ` + 'y'.repeat(2000));
  assert.throws(() => buildExecutionPrompt({ task: { ...TASK, constraints: huge }, mode: 'unattended', reads_external_content: false }), /excede/);
  assert.ok(MAX_EXECUTION_PROMPT_CHARS === 65536);
});
