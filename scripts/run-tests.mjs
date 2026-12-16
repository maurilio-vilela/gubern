// Executa a suíte em duas fases (docs/43 §14.3, ADR-0034).
// Fase 1: todos os arquivos em paralelo, exceto os que sobem bwrap/prlimit reais.
// Fase 2: esses arquivos em série, sem outros processos de teste do mesmo UID. O teto `--nproc`
// do probe é a contagem de tasks do UID mais uma margem fixa; processos de teste concorrentes
// consumiam essa margem e faziam S12/E12/B11 falharem fechados de forma intermitente. O limite
// de produção não muda: só a ordem em que os testes rodam.
import { readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const dir = 'dist/test';
const REAL_SANDBOX = [
  'runtime-backoff-supervisor.test.js',
  'runtime-effect-identity.test.js',
  'runtime-real-bridge.test.js',
];
for (const name of REAL_SANDBOX) {
  if (!existsSync(`${dir}/${name}`)) {
    console.error(`run-tests: arquivo de sandbox real ausente: ${dir}/${name}`);
    process.exit(1);
  }
}
const all = readdirSync(dir).filter((name) => name.endsWith('.test.js')).sort();
const parallel = all.filter((name) => !REAL_SANDBOX.includes(name)).map((name) => `${dir}/${name}`);
const serial = REAL_SANDBOX.map((name) => `${dir}/${name}`);

function run(args) {
  const result = spawnSync(process.execPath, ['--test', ...args], { stdio: 'inherit' });
  return result.status ?? 1;
}

const first = run(parallel);
const second = run(['--test-concurrency=1', ...serial]);
process.exit(first !== 0 ? first : second);
