import { constants as fsConstants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_RECORDS = 10_000;

/** Read bounded private JSON records from a fixed child directory of local state. */
export async function readPrivateJsonRecords(
  stateDirectory: string,
  childDirectory: string,
  idPattern: RegExp,
  maxBytes: number,
): Promise<readonly { readonly id: string; readonly value: unknown }[]> {
  const root = await realpath(stateDirectory);
  const directory = join(root, childDirectory);
  let directoryInfo;
  try { directoryInfo = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório de registros locais inválido ou com permissões amplas: ' + childDirectory + '.');
  }
  const canonical = await realpath(directory);
  if (canonical !== directory) throw new Error('Diretório de registros locais resolve para outro caminho.');
  const names = await readdir(canonical);
  if (names.length > MAX_RECORDS) throw new Error('Diretório de registros excede o limite de inspeção.');
  const output: { id: string; value: unknown }[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!idPattern.test(id)) continue;
    const path = join(canonical, name);
    const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
      || before.size > maxBytes || (before.mode & 0o077) !== 0) {
      throw new Error('Arquivo de registro local inválido ou com permissões amplas: ' + name + '.');
    }
    const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    let content: string;
    try {
      const after = await handle.stat();
      if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.nlink !== 1
        || after.size > maxBytes || (after.mode & 0o077) !== 0) throw new Error('Arquivo mudou durante a leitura: ' + name + '.');
      content = await handle.readFile('utf8');
    } finally { await handle.close(); }
    let value: unknown;
    try { value = JSON.parse(content); }
    catch { throw new Error('Registro JSON local inválido: ' + name + '.'); }
    output.push({ id, value });
  }
  return output;
}
