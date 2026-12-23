import { constants as fsConstants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  MAX_AUTO_DISPATCH_LIMIT, type DelegationAutoDispatchConfig, type DelegationAutoDispatchWorkspacePolicy,
} from './delegation-auto-dispatch.js';

/**
 * Configuração da Etapa 2 (ADR-0048 §7): `.gubern/delegation-auto-dispatch.yaml`, local e escrita só
 * pelo operador. Arquivo ausente = despacho automático desligado; arquivo inválido = erro, nunca um
 * padrão permissivo.
 */
export const DELEGATION_AUTO_DISPATCH_FILE = 'delegation-auto-dispatch.yaml';
const MAX_FILE_BYTES = 64 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface ConfiguredAutoDispatchWorkspace extends DelegationAutoDispatchWorkspacePolicy {
  /** Perfil de runner usado nas filhas deste workspace. */
  readonly runner_profile: string;
}

export interface ConfiguredAutoDispatch extends DelegationAutoDispatchConfig {
  readonly global_kill_switch: boolean;
  readonly workspaces: Readonly<Record<string, ConfiguredAutoDispatchWorkspace>>;
}

const OFF: ConfiguredAutoDispatch = Object.freeze({ global_kill_switch: false, workspaces: Object.freeze({}) });

function invalid(detail: string): Error {
  return new Error('Configuração de despacho automático inválida (.gubern/' + DELEGATION_AUTO_DISPATCH_FILE + '): ' + detail + '.');
}

function closedObject(value: unknown, allowed: readonly string[], where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid(where + ' deve ser um objeto');
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw invalid(where + ' tem campo não permitido');
  return value as Record<string, unknown>;
}

function limit(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > MAX_AUTO_DISPATCH_LIMIT) {
    throw invalid(field + ' deve ser inteiro de 1 a ' + MAX_AUTO_DISPATCH_LIMIT);
  }
  return value as number;
}

export function parseDelegationAutoDispatchConfig(raw: unknown): ConfiguredAutoDispatch {
  const root = closedObject(raw, ['version', 'global_kill_switch', 'workspaces'], 'raiz');
  if (root.version !== 1) throw invalid('version deve ser 1');
  if (root.global_kill_switch !== undefined && typeof root.global_kill_switch !== 'boolean') {
    throw invalid('global_kill_switch deve ser booleano');
  }
  if (!Array.isArray(root.workspaces)) throw invalid('workspaces deve ser uma lista');
  const workspaces = new Map<string, ConfiguredAutoDispatchWorkspace>();
  for (const item of root.workspaces) {
    const entry = closedObject(item, ['id', 'enabled', 'runner_profile', 'max_dispatches_per_tick', 'max_concurrent_children'], 'workspace');
    if (typeof entry.id !== 'string' || !ID.test(entry.id)) throw invalid('id de workspace inválido');
    if (workspaces.has(entry.id)) throw invalid('workspace repetido');
    if (typeof entry.enabled !== 'boolean') throw invalid('enabled deve ser booleano');
    if (typeof entry.runner_profile !== 'string' || !ID.test(entry.runner_profile)) throw invalid('runner_profile inválido');
    const perTick = limit(entry.max_dispatches_per_tick, 'max_dispatches_per_tick');
    const concurrent = limit(entry.max_concurrent_children, 'max_concurrent_children');
    workspaces.set(entry.id, Object.freeze({
      enabled: entry.enabled,
      runner_profile: entry.runner_profile,
      ...(perTick !== undefined ? { max_dispatches_per_tick: perTick } : {}),
      ...(concurrent !== undefined ? { max_concurrent_children: concurrent } : {}),
    }));
  }
  return Object.freeze({
    global_kill_switch: root.global_kill_switch === true,
    workspaces: Object.freeze(Object.fromEntries(workspaces)),
  });
}

/** Workspaces que o tick pode despachar com esta configuração. */
export function enabledAutoDispatchWorkspaces(config: ConfiguredAutoDispatch): readonly string[] {
  return config.global_kill_switch ? [] : Object.keys(config.workspaces).filter((id) => config.workspaces[id]!.enabled);
}

export async function loadDelegationAutoDispatchConfig(stateDirectory: string): Promise<ConfiguredAutoDispatch> {
  const path = join(stateDirectory, DELEGATION_AUTO_DISPATCH_FILE);
  let info;
  try { info = await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return OFF;
    throw invalid('arquivo indisponível');
  }
  const safe = (item: typeof info): boolean => item.isFile() && item.nlink === 1 && item.size <= MAX_FILE_BYTES && (item.mode & 0o077) === 0;
  if (!safe(info)) throw invalid('use arquivo regular com permissões 0600 e até 64 KiB');
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch(() => { throw invalid('arquivo indisponível'); });
  let content: string;
  try {
    const opened = await handle.stat();
    if (!safe(opened) || opened.dev !== info.dev || opened.ino !== info.ino) throw invalid('o arquivo mudou durante a leitura');
    content = await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
  let parsed: unknown;
  try { parsed = parse(content, { uniqueKeys: true }); }
  catch { throw invalid('YAML malformado'); }
  return parseDelegationAutoDispatchConfig(parsed);
}
