import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

const REGISTRY_FILE = 'skills.yaml';
const MAX_REGISTRY_BYTES = 256 * 1024;
const MAX_SKILLS = 512;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/i;

export interface SkillEntry {
  readonly name: string;
  readonly workspace_id: string;
  readonly version: string | null;
  readonly commit: string | null;
  readonly sha256: string;
  readonly license: string;
  readonly source: string;
  readonly runtimes: readonly string[];
  readonly dependencies: readonly string[];
  readonly conflicts: readonly string[];
  readonly risk: 'low' | 'medium' | 'high';
  readonly scripts: boolean;
  readonly status: 'proposed' | 'approved' | 'pinned' | 'deprecated';
  readonly approved_by: string | null;
  readonly approved_at: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
    && !/(?:Bearer\s+|(?:api[_-]?key|token|secret|password)\s*[:=]|https?:\/\/[^/@\s]+:[^/@\s]+@)/i.test(value);
}

function isIdList(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > 64) return false;
  // Laço por índice (C6-12): `every`/`Set` toleram buracos em arrays
  // esparsos forjados — buraco lê `undefined` aqui e falha fechado.
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index++) {
    const item: unknown = value[index];
    if (typeof item !== 'string' || !ID.test(item) || seen.has(item)) return false;
    seen.add(item);
  }
  return true;
}

export function parseSkillRegistry(value: unknown): readonly SkillEntry[] {
  // Frente 86 (GUB-011/GUB-017): subconjunto fechado também no nível superior
  // — só `version` e `skills`, como o exemplo versionado.
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.skills) || value.skills.length > MAX_SKILLS
    || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'version') || !Object.hasOwn(value, 'skills')) {
    throw new Error('Registry de skills inválido: esperado version: 1 e skills em lista.');
  }
  const byKey = new Map<string, SkillEntry>();
  const allowed = new Set([
    'name', 'workspace_id', 'version', 'commit', 'sha256', 'license', 'source', 'runtimes',
    'dependencies', 'conflicts', 'risk', 'scripts', 'status', 'approved_by', 'approved_at',
  ]);
  // Laço por índice (C6-12): `map` pula buracos de array esparso e
  // devolveria entradas indefinidas lidas cruas no grafo abaixo.
  const entries: SkillEntry[] = [];
  for (let index = 0; index < value.skills.length; index++) {
    const item = value.skills[index];
    if (!isRecord(item) || Object.keys(item).length !== allowed.size
      || Object.keys(item).some((key) => !allowed.has(key))) {
      throw new Error('Skill ' + index + ' contém campos ausentes ou não reconhecidos.');
    }
    const nullableText = (field: unknown, max: number) => field === null || boundedText(field, max);
    if (typeof item.name !== 'string' || !ID.test(item.name)
      || typeof item.workspace_id !== 'string' || !ID.test(item.workspace_id)
      || !nullableText(item.version, 128) || !nullableText(item.commit, 64)
      || (item.version === null && item.commit === null)
      || (item.commit !== null && (typeof item.commit !== 'string' || !/^[a-f0-9]{40,64}$/i.test(item.commit)))
      || typeof item.sha256 !== 'string' || !SHA256.test(item.sha256)
      || !boundedText(item.license, 128) || !boundedText(item.source, 2048)
      || !isIdList(item.runtimes) || item.runtimes.length === 0
      || !isIdList(item.dependencies) || !isIdList(item.conflicts)
      || item.dependencies.some((id) => (item.conflicts as string[]).includes(id))
      // C6-12: string exata, sem coerção — `String(['low']) === 'low'`
      // aceitava array/String object e devolvia tipo mentiroso no registro.
      || typeof item.risk !== 'string' || !['low', 'medium', 'high'].includes(item.risk)
      || typeof item.scripts !== 'boolean'
      || typeof item.status !== 'string' || !['proposed', 'approved', 'pinned', 'deprecated'].includes(item.status)
      || !nullableText(item.approved_by, 128) || !nullableText(item.approved_at, 64)
      || (item.approved_at !== null && (typeof item.approved_at !== 'string' || !Number.isFinite(Date.parse(item.approved_at))))
      || ((item.status === 'approved' || item.status === 'pinned')
        && (!boundedText(item.approved_by, 128) || !boundedText(item.approved_at, 64)))) {
      throw new Error('Skill ' + index + ' possui pin, licença, compatibilidade ou estado inválido.');
    }
    const entry: SkillEntry = {
      name: item.name,
      workspace_id: item.workspace_id,
      version: item.version as string | null,
      commit: item.commit as string | null,
      sha256: item.sha256.toLowerCase(),
      license: item.license,
      source: item.source,
      // C6-12: cópias — o registro nunca compartilha a lista do chamador.
      runtimes: [...(item.runtimes as string[])],
      dependencies: [...(item.dependencies as string[])],
      conflicts: [...(item.conflicts as string[])],
      risk: item.risk as SkillEntry['risk'],
      scripts: item.scripts,
      status: item.status as SkillEntry['status'],
      approved_by: item.approved_by as string | null,
      approved_at: item.approved_at as string | null,
    };
    const key = entry.workspace_id + ':' + entry.name;
    if (byKey.has(key)) throw new Error('Skill duplicada no workspace: ' + key + '.');
    byKey.set(key, entry);
    entries.push(entry);
  }
  for (const entry of entries) {
    for (const related of [...entry.dependencies, ...entry.conflicts]) {
      if (!byKey.has(entry.workspace_id + ':' + related)) {
        throw new Error('Skill ' + entry.name + ' referencia skill ausente no workspace: ' + related + '.');
      }
    }
    if (entry.conflicts.includes(entry.name) || entry.dependencies.includes(entry.name)) {
      throw new Error('Skill não pode depender de si mesma ou conflitar consigo: ' + entry.name + '.');
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string): void => {
    if (visiting.has(key)) throw new Error('Dependência circular no registry de skills: ' + key + '.');
    if (visited.has(key)) return;
    visiting.add(key);
    const entry = byKey.get(key);
    for (const dependency of entry?.dependencies ?? []) visit(entry!.workspace_id + ':' + dependency);
    visiting.delete(key);
    visited.add(key);
  };
  for (const key of byKey.keys()) visit(key);
  return entries;
}

export interface SkillListFilter {
  readonly workspace_id?: string;
}

const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

// Filtro somente leitura de `skill list --workspace` (fatia local do
// GUB-011): projeção pura sobre as skills já validadas por
// `loadSkillRegistry`; não escreve estado, não transiciona nem despacha,
// preserva a ordem e falha fechada em workspace fora do contrato. Um
// registry inválido continua bloqueando a leitura antes do filtro, pois a
// validação ocorre em `loadSkillRegistry`.
export function filterSkillEntries(
  skills: readonly SkillEntry[],
  filter: SkillListFilter = {},
): readonly SkillEntry[] {
  // C6-12: tipos impossíveis falham fechados com erro estável — o regex
  // coagia não-strings (`123`, `['firmvs']`, objeto com toString) e um
  // filtro/skills null estourava TypeError cru na leitura.
  if (!Array.isArray(skills) || !isRecord(filter)) {
    throw new Error('Skills inválidas para skill list.');
  }
  if (filter.workspace_id !== undefined
    && (typeof filter.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(filter.workspace_id))) {
    throw new Error('Filtro de workspace inválido para skill list.');
  }
  const projected: SkillEntry[] = [];
  for (let index = 0; index < skills.length; index++) {
    const skill: unknown = skills[index];
    if (!isRecord(skill)) throw new Error('Skills inválidas para skill list.');
    if (filter.workspace_id === undefined || skill.workspace_id === filter.workspace_id) {
      projected.push(skill as unknown as SkillEntry);
    }
  }
  return projected;
}

export async function loadSkillRegistry(stateDirectory: string): Promise<readonly SkillEntry[]> {
  // C6-12: diretório impossível falha fechado com erro estável, sem o
  // TypeError cru do `realpath` nem caminho absoluto de erro do SO.
  if (typeof stateDirectory !== 'string' || stateDirectory.length === 0) {
    throw new Error('Registry de skills inválido: diretório de estado inválido.');
  }
  let root: string;
  try {
    root = await realpath(stateDirectory);
  } catch (error) {
    // Estado ainda não criado (leitura somente leitura em projeto vazio):
    // nenhuma skill configurada, sem criar estado. Os demais chamadores
    // preparam o estado antes e não dependem deste ENOENT. Um estado
    // existente sem `skills.yaml` continua falhando fechado abaixo.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('Registry de skills inválido: diretório de estado não pôde ser lido.');
  }
  const path = join(root, REGISTRY_FILE);
  let before;
  try { before = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de skills não encontrado. Execute gubern init e configure .gubern/' + REGISTRY_FILE + '.');
    }
    throw new Error('Registry de skills inválido: arquivo não pôde ser lido.');
  }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_REGISTRY_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Registry de skills inválido: use arquivo regular com permissões 0600 e até 256 KiB.');
  }
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch {
    throw new Error('Registry de skills inválido: arquivo não pôde ser aberto.');
  }
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.nlink !== 1 || opened.size > MAX_REGISTRY_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error('Registry de skills mudou durante a leitura.');
    }
    try {
      content = await handle.readFile('utf8');
    } catch {
      throw new Error('Registry de skills mudou durante a leitura.');
    }
  } finally { await handle.close(); }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido no registry de skills.'); }
  return parseSkillRegistry(parsed);
}
