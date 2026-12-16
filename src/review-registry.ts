import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { parse } from 'yaml';

const REGISTRY_FILE = 'reviewers.yaml';
const MAX_REGISTRY_BYTES = 128 * 1024;
const MAX_REVIEWERS = 128;

export interface ReviewerProfile {
  readonly id: string;
  readonly workspace_id: string;
  readonly profile_id: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function withinRoot(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function validId(value: unknown, max = 48): value is string {
  return typeof value === 'string' && new RegExp('^[a-z0-9][a-z0-9-]{0,' + (max - 1) + '}$').test(value);
}

export function parseReviewerProfiles(value: unknown): readonly ReviewerProfile[] {
  // Frente 86 (GUB-010/GUB-017): subconjunto fechado também no nível superior
  // — só `version` e `reviewers`, como os exemplos versionados.
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.reviewers) || value.reviewers.length > MAX_REVIEWERS
    || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'version') || !Object.hasOwn(value, 'reviewers')) {
    throw new Error('Registry de reviewers inválido: esperado version: 1 e reviewers em lista.');
  }
  const ids = new Set<string>();
  return value.reviewers.map((item, index) => {
    if (!isRecord(item)) throw new Error('Reviewer ' + index + ' precisa ser um objeto.');
    const allowed = new Set(['id', 'workspace_id', 'profile_id']);
    if (Object.keys(item).length !== allowed.size || Object.keys(item).some((key) => !allowed.has(key))) {
      throw new Error('Reviewer ' + index + ' contém campos ausentes ou não reconhecidos.');
    }
    if (!validId(item.id) || !validId(item.workspace_id, 63) || !validId(item.profile_id)) {
      throw new Error('Identidade ou workspace inválido no reviewer ' + index + '.');
    }
    if (ids.has(item.id)) throw new Error('Identidade de reviewer duplicada: ' + item.id + '.');
    ids.add(item.id);
    return { id: item.id, workspace_id: item.workspace_id, profile_id: item.profile_id };
  });
}

export interface ReviewerListFilter {
  readonly workspace_id?: string;
}

const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

// Filtro somente leitura de `review list --workspace` (fatia local do
// GUB-010): projeção pura sobre os reviewers já validados por
// `loadReviewerProfiles`; não escreve estado, não transiciona nem despacha,
// preserva a ordem e falha fechada em workspace fora do contrato. Um
// registry inválido continua bloqueando a leitura antes do filtro, pois a
// validação ocorre em `loadReviewerProfiles`.
export function filterReviewerProfiles(
  reviewers: readonly ReviewerProfile[],
  filter: ReviewerListFilter = {},
): readonly ReviewerProfile[] {
  if (filter.workspace_id !== undefined && !WORKSPACE_ID_PATTERN.test(filter.workspace_id)) {
    throw new Error('Filtro de workspace inválido para review list.');
  }
  return reviewers.filter((reviewer) => filter.workspace_id === undefined || reviewer.workspace_id === filter.workspace_id);
}

export async function loadReviewerProfiles(stateDirectory: string): Promise<readonly ReviewerProfile[]> {
  let root: string;
  try {
    root = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura em projeto vazio):
    // nenhum reviewer configurado, sem criar estado. Os demais chamadores
    // preparam o estado antes e não dependem deste ENOENT. Um estado
    // existente sem `reviewers.yaml` continua falhando fechado abaixo.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const path = join(root, REGISTRY_FILE);
  let before;
  try { before = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de reviewers não encontrado. Execute gubern init e configure .gubern/' + REGISTRY_FILE + '.');
    }
    throw error;
  }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_REGISTRY_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Registry de reviewers inválido: use arquivo regular com permissões 0600 e até 128 KiB.');
  }
  const canonical = await realpath(path);
  if (!withinRoot(root, canonical)) throw new Error('Registry de reviewers resolve para fora do estado local.');
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size > MAX_REGISTRY_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error('Registry de reviewers mudou durante a leitura.');
    }
    content = await handle.readFile('utf8');
  } finally { await handle.close(); }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido no registry de reviewers.'); }
  return parseReviewerProfiles(parsed);
}
