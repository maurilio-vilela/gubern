const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_METRICS = 128;
const MAX_CAPABILITIES = 64;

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
  readonly source_updated_at: string;
  readonly classification: 'public' | 'internal';
  readonly capabilities: readonly string[];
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

export function parsePublishedProjectContext(value: unknown): PublishedProjectContext {
  if (!isRecord(value)) throw new Error('Pacote do Context Bridge precisa ser um objeto.');
  assertKeys(value,
    ['version', 'workspace_id', 'published_at', 'source_system', 'source_updated_at', 'classification', 'capabilities', 'metrics'],
    [], 'Pacote do Context Bridge');
  if (value.version !== 1 || typeof value.workspace_id !== 'string' || !ID.test(value.workspace_id)
    || typeof value.source_system !== 'string' || !ID.test(value.source_system)
    || !isTimestamp(value.published_at) || !isTimestamp(value.source_updated_at)
    || !['public', 'internal'].includes(String(value.classification))) {
    throw new Error('Identidade, proveniência, horário ou classificação inválida no pacote do Context Bridge.');
  }
  if (!Array.isArray(value.capabilities) || value.capabilities.length > MAX_CAPABILITIES
    || value.capabilities.some((item) => typeof item !== 'string' || !ID.test(item))
    || new Set(value.capabilities).size !== value.capabilities.length) {
    throw new Error('Capabilities do Context Bridge inválidas ou duplicadas.');
  }
  if (!Array.isArray(value.metrics) || value.metrics.length > MAX_METRICS) {
    throw new Error('Métricas do Context Bridge inválidas ou acima do limite.');
  }
  const metricIds = new Set<string>();
  const metrics = value.metrics.map((item, index): PublishedMetric => {
    if (!isRecord(item)) throw new Error('Métrica ' + index + ' precisa ser um objeto.');
    assertKeys(item, ['id', 'value', 'status'], ['unit', 'period_start', 'period_end'], 'Métrica ' + index);
    if (typeof item.id !== 'string' || !ID.test(item.id) || metricIds.has(item.id)
      || (item.value !== null && (typeof item.value !== 'number' || !Number.isFinite(item.value)))
      || !['observed', 'estimated', 'unavailable'].includes(String(item.status))
      || (item.status === 'unavailable' ? item.value !== null : item.value === null)
      || (item.unit !== undefined && (typeof item.unit !== 'string' || !ID.test(item.unit)))
      || (item.period_start !== undefined && !isTimestamp(item.period_start))
      || (item.period_end !== undefined && !isTimestamp(item.period_end))
      || (item.period_start !== undefined && item.period_end !== undefined
        && Date.parse(item.period_start) > Date.parse(item.period_end))) {
      throw new Error('Métrica ' + index + ' possui identidade, período ou valor inválido.');
    }
    metricIds.add(item.id);
    return {
      id: item.id,
      value: item.value as number | null,
      status: item.status as PublishedMetric['status'],
      ...(item.unit !== undefined ? { unit: item.unit as string } : {}),
      ...(item.period_start !== undefined ? { period_start: item.period_start as string } : {}),
      ...(item.period_end !== undefined ? { period_end: item.period_end as string } : {}),
    };
  });
  return {
    version: 1,
    workspace_id: value.workspace_id,
    published_at: value.published_at,
    source_system: value.source_system,
    source_updated_at: value.source_updated_at,
    classification: value.classification as PublishedProjectContext['classification'],
    capabilities: [...value.capabilities] as string[],
    metrics,
  };
}
