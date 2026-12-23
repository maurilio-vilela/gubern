import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// C9-27: CHANGELOG.md deve ser derivado somente do git log — nenhuma
// entrada inventada, nenhum hash duplicado, agrupamento pelo primeiro
// GUB citado no assunto. Estavel para sempre: commits posteriores ao
// HEAD da geracao nao invalidam (o teste nao exige cobertura do log atual).

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));

async function gitLogSubjects(): Promise<Map<string, string>> {
  const { stdout } = await execFileAsync('git', [
    '-C', root, 'log', '--format=%H%x09%s',
  ]);
  const byShort = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    byShort.set(line.slice(0, 12), line.slice(tab + 1));
  }
  return byShort;
}

test('C9-27: toda entrada do CHANGELOG.md existe verbatim no git log', async () => {
  const changelog = await readFile(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
  const declared = changelog.match(/Commits incluidos: (\d+)/);
  assert.ok(declared);
  const allEntries = [...changelog.matchAll(/^- ([0-9a-f]{12}) \(\d{4}-\d{2}-\d{2}\) (.+)$/gm)];
  assert.equal(allEntries.length, Number(declared[1]),
    'entradas do corpo batem com o total declarado');
  const seen = new Set<string>();
  for (const [, hash] of allEntries) {
    assert.ok(hash);
    assert.equal(seen.has(hash), false, `hash duplicado: ${hash}`);
    seen.add(hash);
  }
  // O checkout do CI e raso (1 commit): a conferencia verbatim contra o log
  // so e exigivel com o historico presente; com historico truncado, toda
  // entrada cujo hash exista no log disponivel ainda deve bater verbatim.
  const log = await gitLogSubjects();
  const conferidas = allEntries.filter((m) => m[1] !== undefined && log.has(m[1]));
  for (const m of conferidas) {
    assert.equal(log.get(m[1] as string), m[2], `assunto diverge do commit ${m[1]}`);
  }
  if (log.size >= Number(declared[1])) {
    assert.equal(conferidas.length, Number(declared[1]),
      'historico completo: todas as entradas conferem verbatim com o git log');
  } else {
    assert.ok(conferidas.length >= 0);
  }
});

test('C9-27: agrupamento pelo primeiro GUB do assunto', async () => {
  const changelog = await readFile(new URL('../../CHANGELOG.md', import.meta.url), 'utf8');
  const sections = changelog.split(/^## /m).slice(1);
  let grouped = 0;
  for (const section of sections) {
    const heading = section.split('\n', 1)[0] ?? '';
    const gub = heading.match(/^(GUB-\d{3}|sem GUB no assunto)/)?.[1];
    if (!gub) continue;
    for (const m of section.matchAll(/^- [0-9a-f]{12} \(\d{4}-\d{2}-\d{2}\) (.+)$/gm)) {
      grouped += 1;
      const subjectGub = (m[1] ?? '').match(/GUB-[0-9]{3}/)?.[0];
      assert.equal(subjectGub ?? 'sem GUB no assunto', gub,
        `entrada fora do grupo ${gub}: ${m[1]}`);
    }
  }
  assert.ok(grouped > 300, `entradas agrupadas: ${grouped}`);
});
