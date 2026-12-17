import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const MAX_FILES = 2048;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_DEPTH = 16;
const BLOCKED_DIRECTORIES = new Set(['.ssh', '.aws', '.azure', '.kube', '.gnupg', '.docker', '.secrets', 'secrets', 'credentials']);
const BLOCKED_BASENAMES = new Set(['.npmrc', '.netrc', '.pypirc', '.git-credentials', '.envrc', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', 'authorized_keys', 'known_hosts', 'application_default_credentials.json', 'kubeconfig']);

export interface SkillDigest {
  readonly sha256: string;
  readonly file_count: number;
  readonly total_bytes: number;
}

async function readFileBounded(
  handle: Awaited<ReturnType<typeof open>>,
  expectedSize: number,
  expectedMtime: number,
  expectedCtime: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < expectedSize) {
    const buffer = Buffer.alloc(Math.min(64 * 1024, expectedSize - offset));
    const result = await handle.read(buffer, 0, buffer.length, offset);
    if (result.bytesRead === 0) throw new Error('Arquivo da skill foi truncado durante a verificação.');
    chunks.push(buffer.subarray(0, result.bytesRead));
    offset += result.bytesRead;
  }
  const extra = Buffer.alloc(1);
  if ((await handle.read(extra, 0, 1, expectedSize)).bytesRead !== 0) {
    throw new Error('Arquivo da skill cresceu durante a verificação.');
  }
  const after = await handle.stat();
  if (after.size !== expectedSize || after.mtimeMs !== expectedMtime || after.ctimeMs !== expectedCtime) {
    throw new Error('Arquivo da skill mudou durante a verificação.');
  }
  return Buffer.concat(chunks, expectedSize);
}

function withinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function sensitivePath(path: string): boolean {
  const parts = path.split(/[\\/]/);
  const base = basename(path).toLowerCase();
  const extension = extname(base);
  return parts.some((part) => BLOCKED_DIRECTORIES.has(part.toLowerCase()))
    || BLOCKED_BASENAMES.has(base) || /^\.env(?:$|[._-])/i.test(base) || /\.env$/i.test(base)
    || /\.(?:pem|key|p12|pfx|p7b|p7c|jks|keystore)$/i.test(base)
    || /(?:credential|creds|secret|token)/i.test(base);
}

export async function computeSkillDigest(directory: string): Promise<SkillDigest> {
  // C7-11: entrada impossível e erro cru do SO (com caminho absoluto) viram
  // um único erro estável PT; os erros estáveis desta função passam intactos.
  if (typeof directory !== 'string' || directory === '') {
    throw new Error('Diretório da skill inválido.');
  }
  try {
    return await computeSkillDigestInner(directory);
  } catch (error) {
    if (error instanceof Error && !(error as NodeJS.ErrnoException).code) throw error;
    throw new Error('Falha ao inspecionar o diretório da skill.');
  }
}

async function computeSkillDigestInner(directory: string): Promise<SkillDigest> {
  // C7-11: resolve() normaliza barra final, `.`/`..` e caminhos relativos
  // antes da comparação canônica — a recusa de symlink é preservada porque
  // realpath diverge de qualquer componente simbólico.
  const requested = resolve(directory);
  const root = await realpath(requested);
  const rootInfo = await lstat(requested);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || root !== requested) {
    throw new Error('Diretório da skill precisa ser real e sem symlinks.');
  }
  const files: Array<{ path: string; bytes: Buffer }> = [];
  let totalBytes = 0;
  const walk = async (current: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) throw new Error('Skill excede a profundidade máxima de inspeção.');
    const currentInfo = await lstat(current);
    const currentReal = await realpath(current);
    if (!currentInfo.isDirectory() || currentInfo.isSymbolicLink() || currentReal !== current
      || !withinRoot(root, currentReal)) throw new Error('Skill contém diretório substituído ou symlink.');
    const entries = await readdir(currentReal, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const candidate = join(currentReal, entry.name);
      const rel = relative(root, candidate).split(sep).join('/');
      if (sensitivePath(rel)) throw new Error('Skill contém caminho potencialmente sensível; verificação bloqueada.');
      if (entry.name.toLowerCase() === '.git') throw new Error('Skill contém metadados .git; remova-os antes da verificação.');
      if (entry.isSymbolicLink()) throw new Error('Skill contém symlink; verificação bloqueada.');
      if (entry.isDirectory()) { await walk(candidate, depth + 1); continue; }
      if (!entry.isFile()) throw new Error('Skill contém entrada especial; verificação bloqueada.');
      const before = await lstat(candidate);
      if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) {
        throw new Error('Skill contém arquivo não regular ou hard link; verificação bloqueada.');
      }
      if (files.length >= MAX_FILES || before.size > MAX_TOTAL_BYTES - totalBytes) {
        throw new Error('Skill excede os limites de arquivos ou tamanho da verificação.');
      }
      const handle = await open(candidate, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      let bytes: Buffer;
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
          || opened.nlink !== 1 || opened.size !== before.size) {
          throw new Error('Arquivo da skill mudou durante a verificação.');
        }
        bytes = await readFileBounded(handle, before.size, opened.mtimeMs, opened.ctimeMs);
      } finally { await handle.close().catch(() => undefined); }
      totalBytes += bytes.length;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Skill excede o limite de 32 MiB.');
      files.push({ path: rel, bytes });
    }
  };
  await walk(root, 0);
  if (!files.some((file) => file.path === 'SKILL.md')) throw new Error('Skill precisa conter SKILL.md na raiz.');
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file.path, 'utf8').update('\0', 'utf8')
      .update(String(file.bytes.length), 'utf8').update('\0', 'utf8').update(file.bytes);
  }
  return { sha256: hash.digest('hex'), file_count: files.length, total_bytes: totalBytes };
}
