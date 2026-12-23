import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import { parseUnambiguousInstantMs } from './producer-clock.js';

/**
 * GUB-023 (AG-15, aprovação do operador em 2026-12-22) — metas locais definidas pelo operador
 * em arquivo versionado (`version: 1`), somente leitura e com esquema fechado.
 *
 * Limites honestos preservados (ADR-0055, docs/59):
 * - Nenhuma fonte externa, previsão/forecast ou envio agendado.
 * - Métricas restritas ao conjunto fechado derivável dos registros locais verificados
 *   (`task-plans`, `event-ledger`, `operational-alerts`, `event-ledger-freshness`).
 * - Leitura fail-closed: arquivo regular dentro da raiz do projeto, sem symlink, `nlink === 1`,
 *   até 64 KiB, chaves únicas e sem campos extras ou segredos em claro.
 */

export const EXECUTIVE_GOALS_VERSION = 1 as const;
export const MAX_GOALS_FILE_BYTES = 64 * 1024;
export const MAX_EXECUTIVE_GOALS = 64;
export const MAX_GOAL_TARGET = 1_000_000_000;

export const EXECUTIVE_GOAL_METRICS = [
  'tasks_completed',
  'tasks_failed_max',
  'ledger_events_min',
  'alerts_max',
  'stale_sources_max',
] as const;

export type ExecutiveGoalMetric = (typeof EXECUTIVE_GOAL_METRICS)[number];
export type ExecutiveGoalDirection = 'at_least' | 'at_most';

export const EXECUTIVE_GOAL_METRIC_DIRECTION: Readonly<Record<ExecutiveGoalMetric, ExecutiveGoalDirection>> = Object.freeze({
  tasks_completed: 'at_least',
  tasks_failed_max: 'at_most',
  ledger_events_min: 'at_least',
  alerts_max: 'at_most',
  stale_sources_max: 'at_most',
});

export const EXECUTIVE_GOAL_METRIC_SOURCE: Readonly<Record<ExecutiveGoalMetric, string>> = Object.freeze({
  tasks_completed: 'task-plans',
  tasks_failed_max: 'task-plans',
  ledger_events_min: 'event-ledger',
  alerts_max: 'operational-alerts',
  stale_sources_max: 'event-ledger-freshness',
});

export interface ExecutiveGoalDefinition {
  readonly goal_id: string;
  readonly workspace_id: string | null;
  readonly metric: ExecutiveGoalMetric;
  readonly direction: ExecutiveGoalDirection;
  readonly target: number;
  readonly label: string;
  readonly defined_by: string;
  readonly defined_at: string;
  readonly period_start?: string;
  readonly period_end?: string;
}

export interface ExecutiveGoalsDocument {
  readonly version: 1;
  readonly goals: readonly ExecutiveGoalDefinition[];
}

export interface LoadedExecutiveGoals {
  readonly document: ExecutiveGoalsDocument;
  readonly source_path: string;
  readonly sha256: string;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const WORKSPACE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const DOC_REQUIRED_KEYS = ['version', 'goals'] as const;
const GOAL_REQUIRED_KEYS = [
  'goal_id',
  'workspace_id',
  'metric',
  'direction',
  'target',
  'label',
  'defined_by',
  'defined_at',
] as const;
const GOAL_OPTIONAL_KEYS = ['period_start', 'period_end'] as const;
const METRIC_SET = new Set<string>(EXECUTIVE_GOAL_METRICS);
const FORBIDDEN_LABEL_PATTERN = /(https?:\/\/|Bearer\s+[A-Za-z0-9._~+\/-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*\S+)/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertAllowedKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
  label: string,
): void {
  const allowed = new Set([...required, ...optional]);
  if (required.some((key) => !Object.hasOwn(value, key))
    || Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error(label + ' contém campos ausentes ou não reconhecidos.');
  }
}

function validateLabel(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Rótulo da meta inválido.');
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 120 || trimmed !== value
    || /[\u0000-\u001f\u007f]/.test(value) || FORBIDDEN_LABEL_PATTERN.test(value)) {
    throw new Error('Rótulo da meta inválido ou contém conteúdo proibido.');
  }
  return value;
}

/**
 * Valida um documento versionado de metas locais do operador (fail-closed, erro estável PT).
 * Se `allowedWorkspaces` for fornecido, recusa qualquer `workspace_id` ausente do registro.
 */
export function parseExecutiveGoals(
  value: unknown,
  allowedWorkspaces?: ReadonlySet<string>,
): ExecutiveGoalsDocument {
  if (!isPlainRecord(value)) {
    throw new Error('Documento de metas locais precisa ser um objeto.');
  }
  assertAllowedKeys(value, DOC_REQUIRED_KEYS, [], 'Documento de metas locais');
  if (value.version !== EXECUTIVE_GOALS_VERSION) {
    throw new Error('Versão do documento de metas locais inválida; esperado version: 1.');
  }
  if (!Array.isArray(value.goals) || value.goals.length === 0 || value.goals.length > MAX_EXECUTIVE_GOALS) {
    throw new Error('Lista de metas locais inválida ou fora do limite (1..64).');
  }

  const seenIds = new Set<string>();
  const goals: ExecutiveGoalDefinition[] = [];
  for (let index = 0; index < value.goals.length; index += 1) {
    if (!Object.hasOwn(value.goals, index)) {
      throw new Error('Lista de metas locais inválida ou esparsa.');
    }
    const raw: unknown = value.goals[index];
    if (!isPlainRecord(raw)) {
      throw new Error('Meta ' + index + ' precisa ser um objeto.');
    }
    assertAllowedKeys(raw, GOAL_REQUIRED_KEYS, GOAL_OPTIONAL_KEYS, 'Meta ' + index);

    if (typeof raw.goal_id !== 'string' || !ID.test(raw.goal_id)) {
      throw new Error('Identificador goal_id inválido na meta ' + index + '.');
    }
    if (seenIds.has(raw.goal_id)) {
      throw new Error('Identificador goal_id duplicado no documento de metas: ' + raw.goal_id + '.');
    }

    if (raw.workspace_id !== null
      && (typeof raw.workspace_id !== 'string' || !WORKSPACE_ID.test(raw.workspace_id))) {
      throw new Error('Workspace inválido na meta ' + raw.goal_id + '.');
    }
    if (raw.workspace_id !== null && allowedWorkspaces && !allowedWorkspaces.has(raw.workspace_id)) {
      throw new Error('Workspace da meta fora do registro configurado: ' + raw.workspace_id + '.');
    }

    if (typeof raw.metric !== 'string' || !METRIC_SET.has(raw.metric)) {
      throw new Error('Métrica desconhecida ou não permitida na meta ' + raw.goal_id + '.');
    }
    const metric = raw.metric as ExecutiveGoalMetric;
    const expectedDirection = EXECUTIVE_GOAL_METRIC_DIRECTION[metric];
    if (raw.direction !== expectedDirection) {
      throw new Error('Direção incompatível com a métrica ' + metric + ' na meta ' + raw.goal_id + '.');
    }

    if (typeof raw.target !== 'number' || !Number.isSafeInteger(raw.target)
      || raw.target < 0 || raw.target > MAX_GOAL_TARGET) {
      throw new Error('Alvo numérico inválido na meta ' + raw.goal_id + '.');
    }

    const label = validateLabel(raw.label);

    if (typeof raw.defined_by !== 'string' || !ID.test(raw.defined_by)) {
      throw new Error('Autor defined_by inválido na meta ' + raw.goal_id + '.');
    }
    if (parseUnambiguousInstantMs(raw.defined_at) === null) {
      throw new Error('Instante defined_at inválido ou ambíguo na meta ' + raw.goal_id + '.');
    }

    let periodStartMs: number | null = null;
    let periodEndMs: number | null = null;
    if (raw.period_start !== undefined) {
      periodStartMs = parseUnambiguousInstantMs(raw.period_start);
      if (periodStartMs === null) {
        throw new Error('Instante period_start inválido ou ambíguo na meta ' + raw.goal_id + '.');
      }
    }
    if (raw.period_end !== undefined) {
      periodEndMs = parseUnambiguousInstantMs(raw.period_end);
      if (periodEndMs === null) {
        throw new Error('Instante period_end inválido ou ambíguo na meta ' + raw.goal_id + '.');
      }
    }
    if (periodStartMs !== null && periodEndMs !== null && periodStartMs > periodEndMs) {
      throw new Error('Período inválido (period_start > period_end) na meta ' + raw.goal_id + '.');
    }

    seenIds.add(raw.goal_id);
    goals.push(Object.freeze({
      goal_id: raw.goal_id,
      workspace_id: raw.workspace_id,
      metric,
      direction: expectedDirection,
      target: raw.target,
      label,
      defined_by: raw.defined_by,
      defined_at: raw.defined_at as string,
      ...(raw.period_start !== undefined ? { period_start: raw.period_start as string } : {}),
      ...(raw.period_end !== undefined ? { period_end: raw.period_end as string } : {}),
    }));
  }

  return Object.freeze({
    version: EXECUTIVE_GOALS_VERSION,
    goals: Object.freeze(goals),
  });
}

function wrapGoalsOsError(error: unknown): Error {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code !== 'string') {
    return error instanceof Error ? error : new Error('Arquivo de metas locais inválido.');
  }
  const wrapped = new Error('Não foi possível ler o arquivo de metas locais.');
  if (code === 'ENOENT') (wrapped as NodeJS.ErrnoException).code = 'ENOENT';
  return wrapped;
}

/**
 * Lê e valida um arquivo YAML/JSON versionado de metas locais dentro da raiz do projeto,
 * sem seguir symlink, exigindo `nlink === 1` e tamanho <= 64 KiB (somente leitura).
 */
export async function readExecutiveGoalsFile(
  projectRoot: string,
  filePath: string,
  allowedWorkspaces?: ReadonlySet<string>,
): Promise<LoadedExecutiveGoals> {
  if (typeof projectRoot !== 'string' || projectRoot.length === 0
    || typeof filePath !== 'string' || filePath.trim().length === 0
    || /[\u0000-\u001f]/.test(filePath)) {
    throw new Error('Caminho do arquivo de metas locais inválido.');
  }
  try {
    const rootReal = await realpath(projectRoot);
    const candidate = resolve(rootReal, filePath);
    const relCandidate = relative(rootReal, candidate);
    if (relCandidate === '' || relCandidate === '..' || relCandidate.startsWith('..' + sep) || isAbsolute(relCandidate)) {
      throw new Error('Arquivo de metas locais deve permanecer dentro da raiz do projeto.');
    }

    const before = await lstat(candidate);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_GOALS_FILE_BYTES) {
      throw new Error('Arquivo de metas locais inválido; use arquivo regular sem links de até 64 KiB.');
    }
    const candidateReal = await realpath(candidate);
    const relReal = relative(rootReal, candidateReal);
    if (relReal === '' || relReal === '..' || relReal.startsWith('..' + sep) || isAbsolute(relReal)) {
      throw new Error('Arquivo de metas locais resolve para fora da raiz do projeto.');
    }

    const handle = await open(candidateReal, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
        || opened.nlink !== 1 || opened.size > MAX_GOALS_FILE_BYTES) {
        throw new Error('Arquivo de metas locais mudou durante a leitura.');
      }
      const rawText = await handle.readFile('utf8');
      let parsed: unknown;
      try {
        parsed = parse(rawText, { uniqueKeys: true });
      } catch {
        throw new Error('YAML/JSON inválido no arquivo de metas locais.');
      }
      const document = parseExecutiveGoals(parsed, allowedWorkspaces);
      const sha256 = createHash('sha256').update(rawText, 'utf8').digest('hex');
      return Object.freeze({
        document,
        source_path: relReal.split(sep).join('/'),
        sha256,
      });
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw wrapGoalsOsError(error);
  }
}
