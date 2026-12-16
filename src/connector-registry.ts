import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

const REGISTRY_FILE = 'connectors.yaml';
const MAX_REGISTRY_BYTES = 256 * 1024;
const MAX_CONNECTORS = 512;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ACTION = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+){0,7}$/;

export interface ConnectorDefinition {
  readonly id: string;
  readonly workspace_id: string;
  readonly system_id: string;
  readonly display_name: string;
  readonly interface: 'api' | 'mcp' | 'browser';
  readonly authority_domain: 'product_workspace' | 'gubern_owner';
  readonly data_classification: 'public' | 'internal' | 'confidential' | 'restricted';
  readonly risk_level: 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
  readonly declared_read_actions: readonly string[];
  readonly declared_write_actions: readonly string[];
  readonly requires_human_approval: boolean;
  readonly status: 'proposed' | 'deprecated';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isActionList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64
    && value.every((item) => typeof item === 'string' && ACTION.test(item))
    && new Set(value).size === value.length;
}

function safeLabel(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
    && !/(?:Bearer\s+|(?:api[_-]?key|token|secret|password)\s*[:=]|https?:\/\/[^/@\s]+:[^/@\s]+@)/i.test(value);
}

export function parseConnectorRegistry(value: unknown): readonly ConnectorDefinition[] {
  if (!isRecord(value) || Object.keys(value).length !== 2
    || Object.keys(value).some((key) => key !== 'version' && key !== 'connectors')
    || value.version !== 1 || !Array.isArray(value.connectors)
    || value.connectors.length > MAX_CONNECTORS) {
    throw new Error('Registry de conectores inválido: esperado version: 1 e connectors em lista.');
  }
  const keys = new Set<string>();
  const allowed = new Set([
    'id', 'workspace_id', 'system_id', 'display_name', 'interface', 'authority_domain',
    'data_classification', 'risk_level', 'declared_read_actions', 'declared_write_actions',
    'requires_human_approval', 'status',
  ]);
  return value.connectors.map((item, index): ConnectorDefinition => {
    if (!isRecord(item) || Object.keys(item).length !== allowed.size
      || Object.keys(item).some((key) => !allowed.has(key))) {
      throw new Error('Conector ' + index + ' contém campos ausentes ou não reconhecidos.');
    }
    if (typeof item.id !== 'string' || !ID.test(item.id)
      || typeof item.workspace_id !== 'string' || !ID.test(item.workspace_id)
      || typeof item.system_id !== 'string' || !ID.test(item.system_id)
      || !safeLabel(item.display_name, 120)
      || !['api', 'mcp', 'browser'].includes(String(item.interface))
      || !['product_workspace', 'gubern_owner'].includes(String(item.authority_domain))
      || !['public', 'internal', 'confidential', 'restricted'].includes(String(item.data_classification))
      || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(String(item.risk_level))
      || !isActionList(item.declared_read_actions) || !isActionList(item.declared_write_actions)
      || item.declared_read_actions.some((action) => (item.declared_write_actions as string[]).includes(action))
      || typeof item.requires_human_approval !== 'boolean'
      || !['proposed', 'deprecated'].includes(String(item.status))) {
      throw new Error('Conector ' + index + ' possui identidade, autoridade ou classificação inválida.');
    }
    const key = item.workspace_id + ':' + item.id;
    if (keys.has(key)) throw new Error('ID de conector duplicado no workspace: ' + key + '.');
    keys.add(key);
    return {
      id: item.id,
      workspace_id: item.workspace_id,
      system_id: item.system_id,
      display_name: item.display_name,
      interface: item.interface as ConnectorDefinition['interface'],
      authority_domain: item.authority_domain as ConnectorDefinition['authority_domain'],
      data_classification: item.data_classification as ConnectorDefinition['data_classification'],
      risk_level: item.risk_level as ConnectorDefinition['risk_level'],
      declared_read_actions: item.declared_read_actions as string[],
      declared_write_actions: item.declared_write_actions as string[],
      requires_human_approval: item.requires_human_approval,
      status: item.status as ConnectorDefinition['status'],
    };
  });
}

export async function loadConnectorRegistry(stateDirectory: string): Promise<readonly ConnectorDefinition[]> {
  // Frente 93: leitores somente leitura (`connector list|validate`) não
  // criam mais o diretório de estado; diretório ausente é o mesmo
  // diagnóstico amigável de arquivo ausente, nunca ENOENT cru do realpath.
  let root;
  try { root = await realpath(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de conectores não encontrado. Execute gubern init e configure .gubern/' + REGISTRY_FILE + '.');
    }
    throw error;
  }
  const path = join(root, REGISTRY_FILE);
  let before;
  try { before = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Registry de conectores não encontrado. Execute gubern init e configure .gubern/' + REGISTRY_FILE + '.');
    }
    throw error;
  }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > MAX_REGISTRY_BYTES || (before.mode & 0o077) !== 0) {
    throw new Error('Registry de conectores inválido: use arquivo regular com permissões 0600 e até 256 KiB.');
  }
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.nlink !== 1 || opened.size > MAX_REGISTRY_BYTES || (opened.mode & 0o077) !== 0) {
      throw new Error('Registry de conectores mudou durante a leitura.');
    }
    content = await handle.readFile('utf8');
  } finally { await handle.close(); }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw new Error('YAML inválido no registry de conectores.'); }
  return parseConnectorRegistry(parsed);
}
