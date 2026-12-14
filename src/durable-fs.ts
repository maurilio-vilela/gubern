import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';

/** Persist directory-entry changes after an atomic rename or append-file creation. */
export async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory,
    fsConstants.O_RDONLY | (fsConstants.O_DIRECTORY ?? 0) | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    if (!(await handle.stat()).isDirectory()) throw new Error('Caminho de sincronização não é um diretório.');
    await handle.sync();
  } finally { await handle.close(); }
}
