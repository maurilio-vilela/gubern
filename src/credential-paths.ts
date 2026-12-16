import { lstat } from 'node:fs/promises';
import { isAbsolute, join, normalize, relative } from 'node:path';

/**
 * Caminhos de credencial que nunca podem estar ao alcance de um processo de agente (GUB-005/GUB-008).
 *
 * A lista de caminhos foi adaptada de `packages/agent/src/sandbox/secrets.ts` do projeto
 * abacusai-bot (MIT, Copyright (c) 2026 Abacus.AI, Inc.; aviso completo em THIRD_PARTY_NOTICES.md).
 * Diferenças deliberadas: não há exceções (um `.ssh` inteiro conta, inclusive `known_hosts`) nem
 * entradas "perguntáveis", e há entradas próprias do GUBERN (`.env`, `.git-credentials`, tokens de
 * CLIs de forja e de registros de pacote). A credencial de login do próprio runtime
 * (`~/.claude/.credentials.json` do usuário dedicado) é esperada e não está na lista.
 */
export const CREDENTIAL_HOME_PATHS: readonly string[] = Object.freeze([
  '.ssh',
  '.gnupg',
  '.aws',
  '.config/gcloud',
  '.azure',
  '.kube',
  '.docker/config.json',
  '.netrc',
  '.pypirc',
  '.npmrc',
  '.git-credentials',
  '.config/gh',
  '.config/glab-cli',
  '.env',
  '.config/google-chrome',
  '.config/chromium',
  '.config/BraveSoftware',
  '.config/microsoft-edge',
  '.mozilla',
  '.local/share/keyrings',
  '.password-store',
]);

const BIND_FLAGS = new Set(['--bind', '--bind-try', '--ro-bind', '--ro-bind-try', '--dev-bind', '--dev-bind-try']);

function within(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Lista as entradas de credencial presentes em um HOME. Usa `lstat` (um link simbólico conta, mesmo
 * quebrado). Erro de leitura diferente de "não existe" é propagado: sem poder auditar, não executa.
 */
export async function findHomeCredentials(home: string): Promise<readonly string[]> {
  if (!isAbsolute(home)) throw new Error('HOME precisa ser um caminho absoluto.');
  const found: string[] = [];
  for (const entry of CREDENTIAL_HOME_PATHS) {
    try {
      await lstat(join(home, entry));
      found.push(entry);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      throw new Error(`Não foi possível auditar ${entry} no HOME: ${code ?? 'erro desconhecido'}.`);
    }
  }
  return found;
}

/** Origens de todos os binds de uma linha de argumentos do bwrap (para antes do `--`). */
export function bwrapBindSources(args: readonly string[]): readonly string[] {
  const sources: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '--') break;
    if (BIND_FLAGS.has(arg)) {
      const source = args[i + 1];
      if (source === undefined || args[i + 2] === undefined) throw new Error(`Bind incompleto: ${arg}.`);
      sources.push(source);
      i += 2;
    }
  }
  return sources;
}

/**
 * Recusa argumentos de bwrap que montem um caminho de credencial ou um ancestral de um (por exemplo,
 * um HOME inteiro que não seja o HOME dedicado auditado, `/home` ou `/`). `homes` são os HOMEs
 * conhecidos; `auditedHome` é o único HOME que pode ser montado, e só depois de auditado.
 */
export function assertNoCredentialMounts(
  args: readonly string[],
  homes: readonly string[],
  auditedHome?: string,
): void {
  for (const raw of bwrapBindSources(args)) {
    if (!isAbsolute(raw)) throw new Error(`Bind com origem relativa: ${raw}.`);
    const source = normalize(raw).replace(/\/+$/, '') || '/';
    for (const home of homes) {
      if (auditedHome !== undefined && source === normalize(auditedHome)) continue;
      for (const entry of CREDENTIAL_HOME_PATHS) {
        const credential = join(home, entry);
        if (within(source, credential) || within(credential, source)) {
          throw new Error(`Bind expõe caminho de credencial: ${raw}.`);
        }
      }
    }
  }
}
