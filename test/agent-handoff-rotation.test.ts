import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// C3-6 (Frente 103): o handoff é lido no início de cada sessão limpa e havia chegado a 657 KiB.
// A rotação move os registros antigos para docs/34-agent-handoff-archive.md. Estes testes fixam
// o contrato da rotação: o handoff continua legível, nenhum registro de frente se perde e os
// gates humanos continuam declarados como PENDENTE DE APROVAÇÃO HUMANA — nunca aprovados nem
// removidos por uma sessão autônoma.

const read = (relativePath: string): Promise<string> =>
  readFile(resolve(process.cwd(), relativePath), 'utf8');

const HANDOFF = 'docs/34-agent-handoff.md';
const ARCHIVE = 'docs/34-agent-handoff-archive.md';
// Política de rotação: arquivar quando o handoff se aproximar de 200 KiB; o teto protege a
// folga até a próxima rotação.
const HANDOFF_MAX_BYTES = 256 * 1024;
const GATES = [
  'Portão P8',
  'GUB-008',
  'GUB-012',
  'GUB-013',
  'GUB-016',
  'GUB-005',
  'Promoção do v2',
  'Migrações destrutivas',
];

test('handoff enxuto: abaixo do teto e com as seções de retomada', async () => {
  const handoff = await read(HANDOFF);
  const bytes = Buffer.byteLength(handoff, 'utf8');
  assert.ok(
    bytes <= HANDOFF_MAX_BYTES,
    `handoff com ${bytes} bytes; rotacionar antes de ${HANDOFF_MAX_BYTES}`,
  );
  for (const heading of [
    '## Leia antes de editar',
    '## Entrega e retomada',
    '### Resumo executivo',
    '### Tabela de gates humanos',
    '### Próxima workstream exata',
  ]) {
    assert.match(handoff, new RegExp(`^${heading}$`, 'm'));
  }
  assert.match(handoff, /^### Regra temporária de orquestração/m);
  assert.match(handoff, /\]\(34-agent-handoff-archive\.md\)/);
});

test('rotação sem perda: cada frente aparece exatamente uma vez entre handoff e arquivo', async () => {
  const [handoff, archive] = await Promise.all([read(HANDOFF), read(ARCHIVE)]);
  // Rótulo completo: sessões paralelas numeraram a mesma base com sufixo distinto
  // (Frente 106 da C4-2 interativa, Frente 106-AUTO da C4-3 headless e Frente NNN-AG da
  // rodada Antigravity são registros diferentes); duplicidade é por rótulo, e a cobertura
  // numérica 2..maior segue exigida.
  const frontLabels = (text: string): string[] =>
    [...text.matchAll(/^#{2,3} (?:Registro da )?Frente (\d+(?:-(?:AUTO|AG))?)/gm)].map((match) => String(match[1]));
  const counts = new Map<string, number>();
  for (const label of [...frontLabels(handoff), ...frontLabels(archive)]) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const numbers = new Set([...counts.keys()].map((label) => Number.parseInt(label, 10)));
  const highest = Math.max(...numbers);
  assert.ok(highest >= 103, `última frente registrada: ${highest}`);
  const problems: string[] = [];
  for (const [label, count] of counts) {
    if (count !== 1) problems.push(`Frente ${label}: ${count} ocorrências`);
  }
  for (let front = 2; front <= highest; front += 1) {
    if (!numbers.has(front)) problems.push(`Frente ${front}: 0 ocorrências`);
  }
  assert.deepEqual(problems, []);
  assert.match(archive, /^### Registro da frente GUB-003$/m);
  assert.match(archive, /^\| Registro \| Frente \| Título \|$/m);
});

test('gates humanos preservados: cada gate com status PENDENTE DE APROVAÇÃO HUMANA', async () => {
  const handoff = await read(HANDOFF);
  const start = handoff.indexOf('### Tabela de gates humanos');
  const end = handoff.indexOf('### Próxima workstream exata');
  assert.ok(start >= 0 && end > start, 'tabela de gates ausente ou fora de ordem');
  const rows = handoff
    .slice(start, end)
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Gate ') && !line.startsWith('| ---'));
  assert.equal(rows.length, GATES.length);
  for (const gate of GATES) {
    const row = rows.find((candidate) => candidate.startsWith(`| ${gate}`));
    assert.ok(row, `gate sem linha na tabela: ${gate}`);
    assert.match(row, /\| PENDENTE DE APROVAÇÃO HUMANA/);
  }
});
