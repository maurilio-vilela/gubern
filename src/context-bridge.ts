import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parse } from 'yaml';
import {
  classifyDeclaredClock, producerClassificationFor, validateProducerId,
  type ClockClassification, type ProducerClassification,
} from './producer-clock.js';

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BASE64_SIGNATURE = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_METRICS = 128;
const MAX_CAPABILITIES = 64;
const MAX_PUBLICATION_BYTES = 256 * 1024;

export interface PublishedCapabilities {
  readonly version: 1;
  readonly workspace_id: string;
  readonly published_at: string;
  readonly source_system: string;
  readonly producer_id?: string;
  readonly key_id?: string;
  readonly signature?: string;
  readonly source_updated_at: string;
  readonly classification: 'public' | 'internal';
  readonly capabilities: readonly string[];
}

export interface PublishedMetric {
  readonly id: string;
  readonly value: number | null;
  readonly unit?: string;
  readonly period_start?: string;
  readonly period_end?: string;
  readonly status: 'observed' | 'estimated' | 'unavailable';
}

export interface PublishedProjectContext {
  readonly version: 1;
  readonly workspace_id: string;
  readonly published_at: string;
  readonly source_system: string;
  readonly producer_id?: string;
  readonly key_id?: string;
  readonly signature?: string;
  readonly source_updated_at: string;
  readonly classification: 'public' | 'internal';
  readonly capabilities: readonly string[];
  readonly metrics: readonly PublishedMetric[];
}

export interface PublishedMetrics {
  readonly version: 1;
  readonly workspace_id: string;
  readonly published_at: string;
  readonly source_system: string;
  readonly producer_id?: string;
  readonly key_id?: string;
  readonly signature?: string;
  readonly source_updated_at: string;
  readonly classification: 'public' | 'internal';
  readonly metrics: readonly PublishedMetric[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const date = new Date(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  return Number.isFinite(date.getTime()) && match !== null
    && date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() + 1 === Number(match[2])
    && date.getUTCDate() === Number(match[3]) && date.getUTCHours() === Number(match[4])
    && date.getUTCMinutes() === Number(match[5]) && date.getUTCSeconds() === Number(match[6]);
}

function assertKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[], label: string): void {
  const allowed = new Set([...required, ...optional]);
  if (required.some((key) => !Object.hasOwn(value, key)) || Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error(label + ' contém campos ausentes ou não reconhecidos.');
  }
}

interface PublicationIdentity {
  readonly version: 1;
  readonly workspace_id: string;
  readonly published_at: string;
  readonly source_system: string;
  readonly producer_id?: string;
  readonly key_id?: string;
  readonly signature?: string;
  readonly source_updated_at: string;
  readonly classification: 'public' | 'internal';
}

function assertPackageIdentity(
  value: Record<string, unknown>, subject: string, expectedWorkspaceId?: string,
): asserts value is Record<string, unknown> & PublicationIdentity {
  if (value.version !== 1 || typeof value.workspace_id !== 'string' || !ID.test(value.workspace_id)
    || (expectedWorkspaceId !== undefined && value.workspace_id !== expectedWorkspaceId)
    || typeof value.source_system !== 'string' || !ID.test(value.source_system)
    || ('producer_id' in value && (typeof value.producer_id !== 'string' || !ID.test(value.producer_id)))
    || !isTimestamp(value.published_at) || !isTimestamp(value.source_updated_at)
    || (value.classification !== 'public' && value.classification !== 'internal')) {
    throw new Error('Identidade, proveniência, horário ou classificação inválida no ' + subject + '.');
  }
  const hasKeyId = 'key_id' in value && value.key_id !== undefined;
  const hasSignature = 'signature' in value && value.signature !== undefined;
  if (hasKeyId || hasSignature) {
    if (!hasKeyId || !hasSignature
      || typeof value.producer_id !== 'string' || !ID.test(value.producer_id)
      || typeof value.key_id !== 'string' || !ID.test(value.key_id)
      || typeof value.signature !== 'string' || !BASE64_SIGNATURE.test(value.signature)
      || Buffer.from(value.signature, 'base64').length !== 64) {
      throw new Error('Assinatura do produtor inválida ou incompleta no ' + subject + '.');
    }
  }
}

function assertCapabilities(
  value: Record<string, unknown>, label: string,
): asserts value is Record<string, unknown> & { capabilities: string[] } {
  if (!Array.isArray(value.capabilities) || value.capabilities.length > MAX_CAPABILITIES) {
    throw new Error(label + ' inválidas ou duplicadas.');
  }
  const seen = new Set<string>();
  for (let index = 0; index < value.capabilities.length; index += 1) {
    if (!Object.hasOwn(value.capabilities, index)) throw new Error(label + ' inválidas ou duplicadas.');
    const item: unknown = value.capabilities[index];
    if (typeof item !== 'string' || !ID.test(item) || seen.has(item)) {
      throw new Error(label + ' inválidas ou duplicadas.');
    }
    seen.add(item);
  }
}

function parseMetricsArray(value: Record<string, unknown>): PublishedMetric[] {
  if (!Array.isArray(value.metrics) || value.metrics.length > MAX_METRICS) {
    throw new Error('Métricas do Context Bridge inválidas ou acima do limite.');
  }
  const metricIds = new Set<string>();
  const metrics: PublishedMetric[] = [];
  for (let index = 0; index < value.metrics.length; index += 1) {
    if (!Object.hasOwn(value.metrics, index)) {
      throw new Error('Métricas do Context Bridge inválidas ou acima do limite.');
    }
    const item: unknown = value.metrics[index];
    if (!isRecord(item)) throw new Error('Métrica ' + index + ' precisa ser um objeto.');
    assertKeys(item, ['id', 'value', 'status'], ['unit', 'period_start', 'period_end'], 'Métrica ' + index);
    if (typeof item.id !== 'string' || !ID.test(item.id) || metricIds.has(item.id)
      || (item.value !== null && (typeof item.value !== 'number' || !Number.isFinite(item.value)))
      || (item.status !== 'observed' && item.status !== 'estimated' && item.status !== 'unavailable')
      || (item.status === 'unavailable' ? item.value !== null : item.value === null)
      || (item.unit !== undefined && (typeof item.unit !== 'string' || !ID.test(item.unit)))
      || (item.period_start !== undefined && !isTimestamp(item.period_start))
      || (item.period_end !== undefined && !isTimestamp(item.period_end))
      || (item.period_start !== undefined && item.period_end !== undefined
        && Date.parse(item.period_start) > Date.parse(item.period_end))) {
      throw new Error('Métrica ' + index + ' possui identidade, período ou valor inválido.');
    }
    metricIds.add(item.id);
    metrics.push({
      id: item.id,
      value: item.value as number | null,
      status: item.status as PublishedMetric['status'],
      ...(item.unit !== undefined ? { unit: item.unit as string } : {}),
      ...(item.period_start !== undefined ? { period_start: item.period_start as string } : {}),
      ...(item.period_end !== undefined ? { period_end: item.period_end as string } : {}),
    });
  }
  return metrics;
}

export function parsePublishedProjectContext(value: unknown): PublishedProjectContext {
  if (!isRecord(value)) throw new Error('Pacote do Context Bridge precisa ser um objeto.');
  assertKeys(value,
    ['version', 'workspace_id', 'published_at', 'source_system', 'source_updated_at', 'classification', 'capabilities', 'metrics'],
    ['producer_id', 'key_id', 'signature'], 'Pacote do Context Bridge');
  assertPackageIdentity(value, 'pacote do Context Bridge');
  assertCapabilities(value, 'Capabilities do Context Bridge');
  return {
    version: 1,
    workspace_id: value.workspace_id,
    published_at: value.published_at,
    source_system: value.source_system,
    ...(value.producer_id !== undefined ? { producer_id: value.producer_id as string } : {}),
    ...(value.key_id !== undefined ? { key_id: value.key_id as string } : {}),
    ...(value.signature !== undefined ? { signature: value.signature as string } : {}),
    source_updated_at: value.source_updated_at,
    classification: value.classification as PublishedProjectContext['classification'],
    capabilities: [...value.capabilities] as string[],
    metrics: parseMetricsArray(value),
  };
}

export function parsePublishedCapabilities(value: unknown, expectedWorkspaceId?: string): PublishedCapabilities {
  if (!isRecord(value)) throw new Error('Pacote de capabilities precisa ser um objeto.');
  assertKeys(value,
    ['version', 'workspace_id', 'published_at', 'source_system', 'source_updated_at', 'classification', 'capabilities'],
    ['producer_id', 'key_id', 'signature'], 'Pacote de capabilities');
  assertPackageIdentity(value, 'pacote de capabilities', expectedWorkspaceId);
  assertCapabilities(value, 'Capabilities');
  return {
    version: 1,
    workspace_id: value.workspace_id,
    published_at: value.published_at,
    source_system: value.source_system,
    ...(value.producer_id !== undefined ? { producer_id: value.producer_id as string } : {}),
    ...(value.key_id !== undefined ? { key_id: value.key_id as string } : {}),
    ...(value.signature !== undefined ? { signature: value.signature as string } : {}),
    source_updated_at: value.source_updated_at,
    classification: value.classification as PublishedCapabilities['classification'],
    capabilities: [...value.capabilities] as string[],
  };
}

export function parsePublishedMetrics(value: unknown, expectedWorkspaceId?: string): PublishedMetrics {
  if (!isRecord(value)) throw new Error('Pacote de métricas do Context Bridge precisa ser um objeto.');
  assertKeys(value,
    ['version', 'workspace_id', 'published_at', 'source_system', 'source_updated_at', 'classification', 'metrics'],
    ['producer_id', 'key_id', 'signature'], 'Pacote de métricas do Context Bridge');
  assertPackageIdentity(value, 'pacote de métricas do Context Bridge', expectedWorkspaceId);
  return {
    version: 1,
    workspace_id: value.workspace_id,
    published_at: value.published_at,
    source_system: value.source_system,
    ...(value.producer_id !== undefined ? { producer_id: value.producer_id as string } : {}),
    ...(value.key_id !== undefined ? { key_id: value.key_id as string } : {}),
    ...(value.signature !== undefined ? { signature: value.signature as string } : {}),
    source_updated_at: value.source_updated_at,
    classification: value.classification as PublishedMetrics['classification'],
    metrics: parseMetricsArray(value),
  };
}

export interface DeclaredClockField {
  readonly declared_at: string;
  readonly deviation_seconds: number;
  readonly clock_classification: ClockClassification;
}

export interface PublishedClockProjection {
  readonly producer_id: string | null;
  readonly producer_classification: ProducerClassification;
  readonly evaluated_at: string;
  readonly clock_tolerance_seconds: number | null;
  readonly published_at: DeclaredClockField;
  readonly source_updated_at: DeclaredClockField;
}

// ADR-0053 Fase 0 (C8-25..C8-27): projeção somente leitura do par
// declarado × local dos dois timestamps do pacote. Não muta nem reescreve o
// artefato; sem tolerância do avaliador, a classe é clock_unverified.
export function describePublishedClock(
  published: { readonly published_at: string; readonly source_updated_at: string; readonly producer_id?: unknown },
  now: Date,
  toleranceSeconds?: number,
): PublishedClockProjection {
  if (!isRecord(published)) {
    throw new Error('Publicação inválida para projeção de relógio.');
  }
  // Fase 1 (C8-28): produtor declarado projetado como declarado (nunca
  // verificado); valor presente fora do formato falha fechado na leitura.
  const producerId = validateProducerId(published.producer_id);
  const publishedClock = classifyDeclaredClock(published.published_at, now, toleranceSeconds);
  const sourceClock = classifyDeclaredClock(published.source_updated_at, now, toleranceSeconds);
  const field = (clock: typeof publishedClock): DeclaredClockField => ({
    declared_at: clock.declared_at,
    deviation_seconds: clock.deviation_seconds,
    clock_classification: clock.clock_classification,
  });
  return {
    producer_id: producerId ?? null,
    producer_classification: producerClassificationFor(producerId),
    evaluated_at: publishedClock.evaluated_at,
    clock_tolerance_seconds: publishedClock.clock_tolerance_seconds,
    published_at: field(publishedClock),
    source_updated_at: field(sourceClock),
  };
}

function wrapPublishedOsError(error: unknown, artifactLabel: string): Error {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof code !== 'string') return error instanceof Error ? error : new Error(artifactLabel + ' inválido.');
  const wrapped = new Error(artifactLabel + ' não pôde ser lido do estado local do workspace.');
  if (code === 'ENOENT') (wrapped as NodeJS.ErrnoException).code = 'ENOENT';
  return wrapped;
}

async function readPublishedArtifact<T>(
  workspaceRoot: string, expectedWorkspaceId: string, fileName: string, artifactLabel: string,
  parseArtifact: (value: unknown, expectedWorkspaceId?: string) => T,
): Promise<T> {
  if (typeof workspaceRoot !== 'string' || workspaceRoot.length === 0
    || typeof expectedWorkspaceId !== 'string' || expectedWorkspaceId.length === 0) {
    throw new Error('Workspace inválido para leitura da publicação do Context Bridge.');
  }
  try {
  const root = await realpath(workspaceRoot);
  const stateDirectory = join(root, '.gubern');
  const stateInfo = await lstat(stateDirectory);
  if (!stateInfo.isDirectory() || stateInfo.isSymbolicLink() || (stateInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório local do workspace inválido para publicação.');
  }
  const publicationDirectory = join(root, '.gubern', 'bridge');
  const directoryInfo = await lstat(publicationDirectory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink() || (directoryInfo.mode & 0o077) !== 0) {
    throw new Error('Diretório de publicação do Context Bridge inválido.');
  }
  const directoryReal = await realpath(publicationDirectory);
  const directoryRelative = relative(root, directoryReal);
  if (directoryRelative === '..' || directoryRelative.startsWith('..' + sep)) {
    throw new Error('Diretório de publicação resolve para fora do workspace.');
  }
  const path = join(directoryReal, fileName);
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_PUBLICATION_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error(artifactLabel + ' inválido; use arquivo regular privado de até 256 KiB.');
  }
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.nlink !== 1 || opened.size > MAX_PUBLICATION_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error(artifactLabel + ' mudou durante a leitura.');
    }
    let value: unknown;
    try {
      const content = await handle.readFile('utf8');
      JSON.parse(content);
      value = parse(content, { uniqueKeys: true });
    }
    catch { throw new Error('JSON/YAML inválido no ' + artifactLabel.toLowerCase() + '.'); }
    return parseArtifact(value, expectedWorkspaceId);
  } finally { await handle.close(); }
  } catch (error) {
    throw wrapPublishedOsError(error, artifactLabel);
  }
}

export async function readPublishedCapabilities(workspaceRoot: string, expectedWorkspaceId: string): Promise<PublishedCapabilities> {
  return readPublishedArtifact(workspaceRoot, expectedWorkspaceId, 'capabilities.json', 'Pacote de capabilities', parsePublishedCapabilities);
}

export async function readPublishedMetrics(workspaceRoot: string, expectedWorkspaceId: string): Promise<PublishedMetrics> {
  return readPublishedArtifact(workspaceRoot, expectedWorkspaceId, 'metrics.json', 'Pacote de métricas', parsePublishedMetrics);
}
