// Mede a duração de cada arquivo de teste (C9-19): um processo `node --test`
// por arquivo, em sequência, sem concorrência — o número de cada arquivo não é
// distorcido por carga paralela e é comparável entre execuções na mesma máquina.
// Não é um gate: registra tempos e falhas em JSON para a fila C9-20..C9-22.
// Uso: npm run build && node scripts/measure-test-durations.mjs [--out arq.json] [--top N] [--filter trecho]
import { readdirSync, existsSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const outPath = opt('--out', null);
const topN = Number.parseInt(opt('--top', '15'), 10);
const filter = opt('--filter', '');

const dir = 'dist/test';
if (!existsSync(dir)) {
  console.error(`measure-test-durations: ${dir} ausente; rode 'npm run build' antes.`);
  process.exit(1);
}
const files = readdirSync(dir)
  .filter((name) => name.endsWith('.test.js') && name.includes(filter))
  .sort();
if (files.length === 0) {
  console.error('measure-test-durations: nenhum arquivo .test.js em dist/test.');
  process.exit(1);
}

const results = [];
for (const [index, name] of files.entries()) {
  const t0 = performance.now();
  const run = spawnSync(process.execPath, ['--test', `${dir}/${name}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 300_000,
  });
  const ms = Math.round(performance.now() - t0);
  const tap = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  const count = (label) => {
    // Reporter spec emite "ℹ tests N"; TAP emite "# tests N" — aceitar ambos.
    const m = tap.match(new RegExp(`^[#ℹ] ${label} (\\d+)$`, 'm'));
    return m ? Number.parseInt(m[1], 10) : null;
  };
  const entry = {
    file: name,
    ms,
    status: run.error?.code === 'ETIMEDOUT' ? 'timeout' : (run.status ?? 1) === 0 ? 'pass' : 'fail',
    tests: count('tests'),
    pass: count('pass'),
    fail: count('fail'),
  };
  results.push(entry);
  console.error(`[${index + 1}/${files.length}] ${name} ${(ms / 1000).toFixed(2)}s ${entry.status} (${entry.pass ?? '?'}/${entry.tests ?? '?'} pass)`);
}

const sorted = [...results].sort((a, b) => b.ms - a.ms);
const totalMs = results.reduce((sum, r) => sum + r.ms, 0);
console.log(`\nTop ${topN} mais lentos (sequencial, 1 processo/arquivo):`);
console.log('  #  arquivo'.padEnd(62) + 'segundos  testes');
sorted.slice(0, topN).forEach((r, i) => {
  const label = `${i + 1}`.padStart(3);
  console.log(`${label}  ${r.file}`.padEnd(62) + `${(r.ms / 1000).toFixed(2).padStart(8)}  ${r.pass ?? '?'}/${r.tests ?? '?'} ${r.status === 'pass' ? '' : r.status}`);
});
const failures = sorted.filter((r) => r.status !== 'pass');
console.log(`\n${files.length} arquivos; soma sequencial ${(totalMs / 1000).toFixed(1)}s; falhas/timeouts: ${failures.length}`);
for (const r of failures) console.log(`  FALHA ${r.file} (${(r.ms / 1000).toFixed(2)}s, ${r.status})`);

if (outPath) {
  writeFileSync(outPath, JSON.stringify({
    generated_at: new Date().toISOString(),
    node: process.version,
    files: results.length,
    total_ms: totalMs,
    sorted,
  }, null, 2) + '\n');
  console.log(`\nJSON escrito em ${outPath}`);
}
