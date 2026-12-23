import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// C9-28: smoke de empacotamento — npm pack num diretório temporário,
// instalação do tarball em outro diretório temporário e execução do bin
// INSTALADO (node_modules/.bin/gubern, como o npm o expõe). Nunca
// npm publish. O tarball deve conter dist/src/ + package.json e nada mais
// (sem test/, docs/, src/, .omc/, dist/test/ ou arquivos de sessão locais).
// AUTO-38: dist/test/ (testes compilados, peso morto) fica fora do tarball
// por negação em `files`; dist/src/ inteiro e o bin instalado seguem íntegros.

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));

async function run(command: string, args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { cwd, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

test('C9-28: tarball instala e o bin instalado responde --help e doctor', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'gubern-pack-smoke-'));
  t.after(async () => { await rm(scratch, { recursive: true, force: true }); });
  const packDir = join(scratch, 'pack');
  const consumerDir = join(scratch, 'consumer');
  const emptyDir = join(scratch, 'empty');
  await mkdir(packDir, { recursive: true });
  await mkdir(consumerDir, { recursive: true });
  await mkdir(emptyDir, { recursive: true });

  // dist/ precisa existir (a suíte roda após `npm run build`).
  await access(join(root, 'dist', 'src', 'cli.js'));

  const pack = await run('npm', ['pack', '--pack-destination', packDir, '--json'], root);
  assert.equal(pack.code, 0, pack.stderr);
  const parsed = JSON.parse(pack.stdout) as Array<{ filename: string }>;
  assert.equal(parsed.length, 1);
  const tarball = join(packDir, parsed[0]!.filename);

  const listing = await run('tar', ['-tzf', tarball], scratch);
  assert.equal(listing.code, 0, listing.stderr);
  const entries = listing.stdout.split('\n').filter(Boolean);
  assert.ok(entries.includes('package/package.json'), 'tarball contém package.json');
  assert.ok(entries.includes('package/dist/src/cli.js'), 'tarball contém o bin compilado');
  for (const forbidden of ['package/test/', 'package/docs/', 'package/src/', 'package/.omc/', 'package/.github/', 'package/dist/test/']) {
    assert.equal(entries.some((entry) => entry.startsWith(forbidden)), false, `tarball não contém ${forbidden}`);
  }
  assert.equal(entries.some((entry) => entry.includes('.env')), false, 'tarball não vaza .env');

  await writeFile(join(consumerDir, 'package.json'), '{"name":"consumer","private":true,"version":"0.0.0"}\n');
  const install = await run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', tarball], consumerDir);
  assert.equal(install.code, 0, install.stderr || install.stdout);
  const installedBin = join(consumerDir, 'node_modules', '.bin', 'gubern');
  await access(installedBin);

  // O bin instalado é um symlink para dist/src/cli.js: o guard de entrada
  // precisa resolver o symlink (senão sai 0 em silêncio, sem executar nada).
  const help = await run(installedBin, ['--help'], emptyDir);
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /Usage: gubern <command>/);

  // doctor sem gubern.yaml: recusa honesta e estável (exit 1, stderr claro).
  const doctorOutside = await run(installedBin, ['doctor'], emptyDir);
  assert.equal(doctorOutside.code, 1);
  assert.match(doctorOutside.stderr, /Não foi possível ler o arquivo de configuração: gubern\.yaml\./);

  // Caminho feliz: init + doctor pelo bin instalado, num projeto temporário.
  const projectDir = join(scratch, 'project');
  await mkdir(projectDir, { recursive: true });
  const init = await run(installedBin, ['init'], projectDir);
  assert.equal(init.code, 0, init.stderr);
  assert.match(init.stdout, /GUBERN inicializado/);
  const doctor = await run(installedBin, ['doctor'], projectDir);
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /Configuração: válida/);
  assert.match(doctor.stdout, /Doctor concluído\./);

  // O package.json instalado declara o mesmo bin que acabou de rodar.
  const installedPkg = JSON.parse(await readFile(join(consumerDir, 'node_modules', '@gubern', 'cli', 'package.json'), 'utf8')) as { bin?: Record<string, string> };
  assert.equal(installedPkg.bin?.gubern, './dist/src/cli.js');
});
