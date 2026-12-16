import { createHash } from 'node:crypto';
import { constants as fsConstants, type Dirent } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';

export interface WorkspaceDiscoveryInput {
  readonly id: string;
  readonly displayName: string;
  readonly kind: 'software' | 'business_operations';
  readonly authorityDomain: 'product_workspace' | 'gubern_owner';
  readonly policy: string;
  readonly defaultBranch: string;
  readonly contextSources: readonly string[];
  readonly rootPath: string;
}

export interface DiscoveredContextFile {
  readonly path: string;
  readonly category: 'instructions' | 'documentation' | 'skill' | 'reference';
  readonly size_bytes: number;
  readonly sha256: string;
  readonly title?: string;
}

export interface WorkspaceDiscoveryManifest {
  readonly schema_version: 1;
  readonly workspace: {
    readonly id: string;
    readonly display_name: string;
    readonly kind: 'software' | 'business_operations';
    readonly authority_domain: 'product_workspace' | 'gubern_owner';
    readonly policy: string;
    readonly default_branch: string;
  };
  readonly generated_at: string;
  readonly technology_hints: readonly string[];
  readonly inventory: {
    readonly directories_scanned: number;
    readonly candidate_files: number;
    readonly context_files: number;
    readonly skipped_symlinks: number;
    readonly skipped_sensitive_files: number;
    readonly skipped_unsupported_files: number;
    readonly skipped_large_files: number;
    readonly truncated: boolean;
  };
  readonly context_files: readonly DiscoveredContextFile[];
}

const MAX_DEPTH = 12;
const MAX_DIRECTORIES = 2_500;
const MAX_CANDIDATES = 10_000;
const MAX_CONTEXT_FILES = 400;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 3 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  '.md', '.mdx', '.rst', '.txt', '.yaml', '.yml', '.json', '.toml', '.xml', '.ini',
]);
const EXCLUDED_DIRECTORIES = new Set([
  '.git', '.gubern', 'node_modules', 'dist', 'build', 'coverage', 'vendor', 'target',
  '.next', '.turbo', '.cache', '.venv', 'venv', '__pycache__', '.pytest_cache',
  '.idea', '.vscode', '.storage', '.sessions', '.ssh', '.gnupg', 'secrets', 'credentials',
]);
const SENSITIVE_BASENAMES = new Set([
  '.npmrc', '.netrc', '.git-credentials', 'id_rsa', 'id_ed25519', 'known_hosts',
]);
const SENSITIVE_EXTENSIONS = new Set([
  '.pem', '.key', '.p12', '.pfx', '.p7b', '.p7c', '.jks', '.keystore',
]);

function isWithinRoot(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (
    path !== '..'
    && !path.startsWith('..' + sep)
    && !isAbsolute(path)
  );
}

function normalizePattern(pattern: string): string {
  const value = pattern.trim().replace(/\/+$/, '');
  if (
    !value
    || value.startsWith('/')
    || value.includes('\\')
    || value.split('/').includes('..')
    || value.includes('//')
    || (value.includes('*') && !value.endsWith('/**'))
  ) {
    throw new Error('context_sources contém um padrão inválido; use caminho exato ou padrão terminado em /**.');
  }
  return value;
}

function matchesPattern(filePath: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    if (pattern.endsWith('/**')) {
      const prefix = pattern.slice(0, -3).replace(/\/$/, '');
      return filePath.startsWith(prefix + '/');
    }
    return filePath === pattern;
  });
}

function shouldDescend(directoryPath: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    const prefix = pattern.endsWith('/**') ? pattern.slice(0, -3).replace(/\/$/, '') : pattern;
    return prefix === directoryPath
      || prefix.startsWith(directoryPath + '/')
      || directoryPath.startsWith(prefix + '/');
  });
}

function isSensitiveFile(filePath: string): boolean {
  const name = basename(filePath).toLowerCase();
  const extension = extname(name);
  return SENSITIVE_BASENAMES.has(name)
    || SENSITIVE_EXTENSIONS.has(extension)
    || name.startsWith('.env')
    || name.includes('credential')
    || name.includes('secret')
    || name.includes('token');
}

function categoryFor(filePath: string): DiscoveredContextFile['category'] {
  const name = basename(filePath).toLowerCase();
  if (['agents.md', 'claude.md', 'codex.md', 'gemini.md'].includes(name)) return 'instructions';
  if (filePath.includes('/skills/') || filePath.startsWith('.agents/skills/') || filePath.startsWith('.claude/skills/')) return 'skill';
  if (name === 'readme.md' || name === 'design.md' || filePath.startsWith('docs/')) return 'documentation';
  return 'reference';
}

function titleFor(filePath: string, content: string): string | undefined {
  if (!['.md', '.mdx', '.rst'].includes(extname(filePath).toLowerCase())) return undefined;
  const match = content.match(/^\s{0,3}#\s+(.+)$/m);
  return match?.[1]?.trim().slice(0, 160);
}

function technologyHints(rootEntries: readonly Dirent[]): string[] {
  const names = new Set(rootEntries.map((entry) => entry.name));
  const hints: string[] = [];
  if (names.has('package.json')) hints.push('Node.js / JavaScript / TypeScript');
  if (names.has('bun.lock') || names.has('bun.lockb')) hints.push('Bun');
  if (names.has('pnpm-lock.yaml')) hints.push('pnpm');
  if (names.has('yarn.lock')) hints.push('Yarn');
  if (names.has('go.mod')) hints.push('Go');
  if (names.has('pyproject.toml') || names.has('requirements.txt')) hints.push('Python');
  if (names.has('Cargo.toml')) hints.push('Rust');
  if (names.has('composer.json')) hints.push('PHP');
  if (names.has('pom.xml') || names.has('build.gradle') || names.has('build.gradle.kts')) hints.push('JVM');
  if (names.has('Gemfile')) hints.push('Ruby');
  if (names.has('Dockerfile') || names.has('compose.yaml') || names.has('docker-compose.yml')) hints.push('Docker');
  return hints;
}

export async function discoverWorkspace(
  input: WorkspaceDiscoveryInput,
  now = new Date(),
): Promise<WorkspaceDiscoveryManifest> {
  const patterns = input.contextSources.map(normalizePattern);
  const root = await realpath(input.rootPath);
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory()) throw new Error('A raiz configurada do workspace não é um diretório.');

  const rootEntries = await readdir(root, { withFileTypes: true });
  const found: DiscoveredContextFile[] = [];
  const inventory = {
    directories_scanned: 0,
    candidate_files: 0,
    context_files: 0,
    skipped_symlinks: 0,
    skipped_sensitive_files: 0,
    skipped_unsupported_files: 0,
    skipped_large_files: 0,
    truncated: false,
  };
  let totalBytes = 0;
  let stopped = false;

  async function walk(directory: string, relativeDirectory: string, depth: number): Promise<void> {
    if (stopped) return;
    if (depth > MAX_DEPTH || inventory.directories_scanned >= MAX_DIRECTORIES || inventory.candidate_files >= MAX_CANDIDATES) {
      inventory.truncated = true;
      stopped = true;
      return;
    }

    // Re-check each directory before reading it to avoid following a directory
    // that was replaced with a symlink after its parent was enumerated.
    let realDirectory: string;
    try {
      const directoryInfo = await lstat(directory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
        inventory.skipped_symlinks += 1;
        return;
      }
      realDirectory = await realpath(directory);
      if (!isWithinRoot(root, realDirectory)) {
        inventory.skipped_symlinks += 1;
        return;
      }
    } catch {
      inventory.truncated = true;
      return;
    }

    let entries: Dirent[];
    try {
      entries = await readdir(realDirectory, { withFileTypes: true });
    } catch {
      inventory.truncated = true;
      return;
    }
    inventory.directories_scanned += 1;
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (stopped) break;
      const relativePath = relativeDirectory ? relativeDirectory + '/' + entry.name : entry.name;

      if (entry.isSymbolicLink()) {
        inventory.skipped_symlinks += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRECTORIES.has(entry.name.toLowerCase())) continue;
        if (shouldDescend(relativePath, patterns)) {
          await walk(join(realDirectory, entry.name), relativePath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile() || !matchesPattern(relativePath, patterns)) continue;

      inventory.candidate_files += 1;
      if (inventory.candidate_files > MAX_CANDIDATES) {
        inventory.truncated = true;
        stopped = true;
        break;
      }
      if (isSensitiveFile(relativePath)) {
        inventory.skipped_sensitive_files += 1;
        continue;
      }
      if (!TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        inventory.skipped_unsupported_files += 1;
        continue;
      }
      if (found.length >= MAX_CONTEXT_FILES) {
        inventory.truncated = true;
        stopped = true;
        break;
      }

      const fullPath = join(realDirectory, entry.name);
      let handle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        // Bind the open handle to the pre-open lstat (Frente 96): the
        // realpath->open window must not silently inventory whatever the
        // path was swapped to in between. Hardlinks stay allowed (pinned
        // control); only drift between lstat, handle and post-read stat
        // degrades, honestly, to unsupported + truncated.
        const before = await lstat(fullPath);
        if (before.isSymbolicLink()) {
          inventory.skipped_symlinks += 1;
          continue;
        }
        if (!before.isFile()) {
          inventory.skipped_unsupported_files += 1;
          inventory.truncated = true;
          continue;
        }
        const resolved = await realpath(fullPath);
        if (!isWithinRoot(root, resolved)) {
          inventory.skipped_symlinks += 1;
          continue;
        }
        handle = await open(fullPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
        const fileStat = await handle.stat();
        if (!fileStat.isFile() || fileStat.dev !== before.dev || fileStat.ino !== before.ino
          || fileStat.nlink !== before.nlink || fileStat.size !== before.size) {
          inventory.skipped_unsupported_files += 1;
          inventory.truncated = true;
          continue;
        }
        const resolvedAfter = await realpath(fullPath);
        if (resolvedAfter !== resolved || !isWithinRoot(root, resolvedAfter)) {
          inventory.skipped_unsupported_files += 1;
          inventory.truncated = true;
          continue;
        }
        if (fileStat.size > MAX_FILE_BYTES || totalBytes + fileStat.size > MAX_TOTAL_BYTES) {
          inventory.skipped_large_files += 1;
          if (totalBytes + fileStat.size > MAX_TOTAL_BYTES) inventory.truncated = true;
          continue;
        }
        const bytes = await handle.readFile();
        if (bytes.byteLength !== fileStat.size) {
          inventory.skipped_unsupported_files += 1;
          inventory.truncated = true;
          continue;
        }
        const afterRead = await handle.stat();
        if (!afterRead.isFile() || afterRead.dev !== fileStat.dev || afterRead.ino !== fileStat.ino
          || afterRead.nlink !== fileStat.nlink || afterRead.size !== fileStat.size
          || afterRead.mtimeMs !== fileStat.mtimeMs || afterRead.ctimeMs !== fileStat.ctimeMs) {
          inventory.skipped_unsupported_files += 1;
          inventory.truncated = true;
          continue;
        }
        if (bytes.includes(0)) {
          inventory.skipped_unsupported_files += 1;
          continue;
        }
        let content: string;
        try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch {
          inventory.skipped_unsupported_files += 1;
          continue;
        }
        totalBytes += bytes.byteLength;
        const record: {
          path: string;
          category: DiscoveredContextFile['category'];
          size_bytes: number;
          sha256: string;
          title?: string;
        } = {
          path: relativePath,
          category: categoryFor(relativePath),
          size_bytes: bytes.byteLength,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
        const title = titleFor(relativePath, content);
        if (title) record.title = title;
        found.push(record);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ELOOP') inventory.skipped_symlinks += 1;
        else {
          inventory.skipped_unsupported_files += 1;
          inventory.truncated = true;
        }
      } finally {
        if (handle) await handle.close().catch(() => undefined);
      }
    }
  }

  await walk(root, '', 0);
  found.sort((a, b) => a.path.localeCompare(b.path));
  inventory.context_files = found.length;

  return {
    schema_version: 1,
    workspace: {
      id: input.id,
      display_name: input.displayName,
      kind: input.kind,
      authority_domain: input.authorityDomain,
      policy: input.policy,
      default_branch: input.defaultBranch,
    },
    generated_at: now.toISOString(),
    technology_hints: technologyHints(rootEntries),
    inventory,
    context_files: found,
  };
}
