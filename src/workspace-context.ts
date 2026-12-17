import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';

export interface ContextInventoryFile {
  readonly path: string;
  readonly category: 'instructions' | 'documentation' | 'skill' | 'reference';
  readonly size_bytes: number;
  readonly sha256: string;
}
export interface WorkspaceContextInput {
  readonly workspaceId: string;
  readonly displayName: string;
  readonly policy: string;
  readonly rootPath: string;
  readonly discoveredFiles: readonly ContextInventoryFile[];
  readonly selectedPaths: readonly string[];
  readonly now?: Date;
}
export interface WorkspaceContextBundle {
  readonly schema_version: 1;
  readonly generated_at: string;
  readonly workspace: { readonly id: string; readonly display_name: string; readonly policy: string };
  readonly limits: { readonly max_files: number; readonly max_file_bytes: number; readonly max_total_bytes: number };
  readonly total_bytes: number;
  readonly files: readonly {
    readonly path: string;
    readonly category: ContextInventoryFile['category'];
    readonly source_ref: string;
    readonly sha256: string;
    readonly size_bytes: number;
    readonly redactions: number;
    readonly content: string;
  }[];
}
const MAX_SELECTED_FILES = 10;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024;
const TEXT_EXTENSIONS = new Set(['.md', '.mdx', '.rst', '.txt', '.yaml', '.yml', '.json', '.toml', '.xml', '.ini']);

function isWithinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}
const CONTEXT_CATEGORIES = new Set(['instructions', 'documentation', 'skill', 'reference']);

function validateRelativePath(filePath: string): void {
  if (typeof filePath !== 'string' || !filePath || filePath.trim() !== filePath || isAbsolute(filePath)
    || filePath.includes('\\') || filePath.includes('\0')
    || filePath.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Caminho inválido. Informe um caminho relativo sem segmentos . ou ...');
  }
  const name = filePath.split('/').at(-1)!.toLowerCase();
  const extension = extname(name);
  if (name.startsWith('.env') || name.includes('secret') || name.includes('credential')
    || name.includes('token') || ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore'].includes(extension)) {
    throw new Error('Arquivos sensíveis não podem ser recuperados como contexto.');
  }
  if (!TEXT_EXTENSIONS.has(extension)) throw new Error('Somente arquivos textuais permitidos podem ser recuperados.');
}
export function validateWorkspaceContextSelectionShape(selectedPaths: readonly string[]): void {
  if (!Array.isArray(selectedPaths)) throw new Error('Informe ao menos um --file para recuperar contexto.');
  if (selectedPaths.length === 0) throw new Error('Informe ao menos um --file para recuperar contexto.');
  if (selectedPaths.length > MAX_SELECTED_FILES) throw new Error('O limite é de 10 arquivos por recuperação.');
  if (new Set(selectedPaths).size !== selectedPaths.length) throw new Error('Não repita o mesmo caminho em --file.');
  for (let index = 0; index < selectedPaths.length; index += 1) {
    const filePath: unknown = selectedPaths[index];
    if (typeof filePath !== 'string') throw new Error('Caminho inválido. Informe um caminho relativo sem segmentos . ou ...');
    validateRelativePath(filePath);
  }
}
function redactSecrets(value: string): { content: string; redactions: number } {
  let content = value;
  let redactions = 0;
  content = content.replace(
    /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    (_match, prefix: string) => { redactions += 1; return prefix + '[REDACTED]'; },
  );
  content = content.replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, (_match, prefix: string) => {
    redactions += 1; return prefix + '[REDACTED]';
  });
  content = content.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, () => {
    redactions += 1; return '[REDACTED PRIVATE KEY]';
  });
  return { content, redactions };
}

function stableRootError(error: unknown): Error {
  const wrapped = new Error('Não foi possível localizar a raiz do workspace para recuperar o contexto.');
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'ENOENT') (wrapped as Error & { code?: string }).code = 'ENOENT';
  return wrapped;
}

export async function retrieveWorkspaceContext(input: WorkspaceContextInput): Promise<WorkspaceContextBundle> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)
    || typeof input.workspaceId !== 'string' || typeof input.displayName !== 'string'
    || typeof input.policy !== 'string' || typeof input.rootPath !== 'string' || input.rootPath.trim() === ''
    || !Array.isArray(input.discoveredFiles)
    || (input.now !== undefined && (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())))) {
    throw new Error('Entrada de recuperação de contexto inválida; execute gubern workspace inspect e tente novamente.');
  }
  // Shape first (same diagnostics as the CLI pre-discovery check, Frente 96);
  // inventory membership and the 64 KiB ceiling below still require the
  // freshly discovered inventory.
  validateWorkspaceContextSelectionShape(input.selectedPaths);
  let root: string;
  try {
    root = await realpath(input.rootPath);
  } catch (error) {
    throw stableRootError(error);
  }
  const selected = input.selectedPaths.map((filePath) => {
    let discovered: ContextInventoryFile | undefined;
    for (let index = 0; index < input.discoveredFiles.length; index += 1) {
      const entry: unknown = input.discoveredFiles[index];
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)
        || typeof (entry as { path?: unknown }).path !== 'string') {
        throw new Error('Inventário de contexto inválido; execute gubern workspace inspect e tente novamente.');
      }
      if ((entry as ContextInventoryFile).path === filePath) discovered = entry as ContextInventoryFile;
    }
    if (!discovered) throw new Error('O arquivo solicitado não consta no inventário atual de contexto permitido: ' + filePath);
    if (!Number.isSafeInteger(discovered.size_bytes) || discovered.size_bytes < 0
      || typeof discovered.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(discovered.sha256)
      || !CONTEXT_CATEGORIES.has(discovered.category)) {
      throw new Error('Inventário de contexto inválido; execute gubern workspace inspect e tente novamente.');
    }
    if (discovered.size_bytes > MAX_FILE_BYTES) throw new Error('O arquivo excede o limite de 64 KiB para recuperação: ' + filePath);
    return discovered;
  });
  let totalBytes = 0;
  const files: Array<WorkspaceContextBundle['files'][number]> = [];
  for (const discovered of selected) {
    const fullPath = join(root, discovered.path);
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const before = await lstat(fullPath);
      if (!before.isFile() || before.isSymbolicLink()) throw new Error('O arquivo deixou de ser um arquivo regular.');
      const resolvedBefore = await realpath(fullPath);
      if (!isWithinRoot(root, resolvedBefore)) throw new Error('O caminho resolve para fora da raiz autorizada.');
      handle = await open(fullPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = await handle.stat();
      const resolvedAfter = await realpath(fullPath);
      const after = await lstat(fullPath);
      if (!opened.isFile() || !isWithinRoot(root, resolvedAfter)
        || opened.dev !== before.dev || opened.ino !== before.ino
        || after.isSymbolicLink() || after.dev !== opened.dev || after.ino !== opened.ino) {
        throw new Error('O arquivo mudou durante a recuperação; execute a descoberta novamente.');
      }
      if (opened.size > MAX_FILE_BYTES || totalBytes + opened.size > MAX_TOTAL_BYTES) {
        throw new Error('O limite total de contexto (256 KiB) foi excedido.');
      }
      const bytes = await handle.readFile();
      if (bytes.byteLength !== opened.size || bytes.includes(0)) {
        throw new Error('O arquivo foi alterado ou não é texto válido para recuperação.');
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== discovered.sha256 || bytes.byteLength !== discovered.size_bytes) {
        throw new Error('O conteúdo mudou desde o inventário. Execute gubern workspace inspect e tente novamente.');
      }
      let decoded: string;
      try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new Error('O arquivo não contém texto UTF-8 válido.'); }
      const redacted = redactSecrets(decoded);
      totalBytes += bytes.byteLength;
      files.push({
        path: discovered.path, category: discovered.category,
        source_ref: input.workspaceId + ':' + discovered.path + '@sha256:' + sha256,
        sha256, size_bytes: bytes.byteLength, redactions: redacted.redactions, content: redacted.content,
      });
    } catch (error) {
      if (error instanceof Error && /limite total|mudou desde|não consta|arquivo|Caminho|Somente|sensíveis|UTF-8|texto válido|raiz autorizada|durante a recuperação/.test(error.message)) throw error;
      throw new Error('Não foi possível recuperar o arquivo selecionado; execute a descoberta novamente.');
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }
  return {
    schema_version: 1,
    generated_at: (input.now ?? new Date()).toISOString(),
    workspace: { id: input.workspaceId, display_name: input.displayName, policy: input.policy },
    limits: { max_files: MAX_SELECTED_FILES, max_file_bytes: MAX_FILE_BYTES, max_total_bytes: MAX_TOTAL_BYTES },
    total_bytes: totalBytes,
    files,
  };
}
