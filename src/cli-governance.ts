import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { DurableAgentRoster, validateAgentProfile, type AgentProfile } from './agent-roster.js';
import { AgentAssignments, ceilingRejection } from './agent-assignment.js';
import { DelegationBook } from './agent-delegation.js';
import { CeoConversations, assertMessage, CEO_ASKED_EVENT } from './ceo-conversation.js';
import { readEventLedger } from './event-ledger.js';
import { DelegationProposals, type Proposal } from './delegation-proposals.js';
import { DelegationAutoDispatcher, isGlobalKillSwitchActive } from './delegation-auto-dispatch.js';
import { getTaskPlan } from './task-scheduler.js';
import { DurableRoutineRegistry, validateRoutineDefinition, type RoutineDefinition } from './routine-registry.js';
import { RoutineEngine } from './routine-engine.js';
import { readRoutineTickerStatus } from './routine-ticker.js';
import { AgentMemory, assertNoteAllowed, MEMORY_DELETED_EVENT, MEMORY_WRITTEN_EVENT, SHARED_DEPARTMENT } from './agent-memory.js';
import type { AuthorityDomain } from './authorization-gateway.js';
import { FileSecretVault, VAULT_KEY_ENV, createVaultKey } from './file-secret-vault.js';
import { createRoutineWebhookServer, listenLoopback } from './routine-webhook-server.js';

/**
 * Comandos de governança da CLI local (docs/57 §11, docs/58 §9): `gubern agent ...` e
 * `gubern routine ...` sobre o quadro de agentes e o registro de rotinas.
 *
 * Identidade: a CLI local é o console do dono. Ações de dono exigem `--as <owner-id>`, gravado no
 * ledger como ator `owner`; as bibliotecas conferem que esse dono é o patrocinador do agente (ou um
 * dono diferente do agente criador, na aprovação de rotina). Agentes não têm acesso a esta CLI: o
 * runtime roda no sandbox, só com o worktree da tarefa montado.
 */

export interface GovernanceArgs {
  readonly positionals: readonly string[];
  readonly options: ReadonlyMap<string, readonly string[]>;
}

export interface GovernanceContext {
  readonly projectRoot: string;
  readonly stateDirectory: string;
  readonly cwd: string;
  /** Workspaces habilitados no registro do projeto. */
  readonly enabledWorkspaces: ReadonlySet<string>;
  readonly stdout: (value: string) => void;
  readonly now?: () => Date;
  /** Caminho da chave do cofre (`GUBERN_VAULT_KEY_FILE` do ambiente da CLI). */
  readonly vaultKeyPath?: string | undefined;
  /** Encerra comandos de longa duração (`routine serve`); a CLI liga a SIGTERM/SIGINT. */
  readonly signal?: AbortSignal;
  /** Chamado quando o servidor está ouvindo, com a porta efetiva. */
  readonly onListening?: (port: number) => void;
  /** Ambiente do processo da CLI (usado pelo kill switch de ADR-0048 §7). */
  readonly env?: NodeJS.ProcessEnv;
  /** Executor do caminho `runtime run` existente para `gubern delegation dispatch` (ADR-0048 Etapa 1). */
  readonly dispatchDelegationChild?: (
    taskId: string,
    profileId: string,
  ) => Promise<{ readonly status: string; readonly session_id: string | null }>;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DEFAULT_WEBHOOK_PORT = 8742;
const MAX_FILE_BYTES = 64 * 1024;

function single(args: GovernanceArgs, name: string): string | undefined {
  const values = args.options.get(name);
  if (!values?.length) return undefined;
  if (values.length > 1) throw new Error('A opção --' + name + ' só pode ser informada uma vez.');
  return values[0];
}

function onlyOptions(args: GovernanceArgs, allowed: readonly string[], usage: string): void {
  for (const key of args.options.keys()) {
    if (!allowed.includes(key)) throw new Error(usage + ' não aceita --' + key + '.');
  }
}

function owner(args: GovernanceArgs): string {
  const id = single(args, 'as');
  if (typeof id !== 'string' || !id || !ID.test(id)) throw new Error('Informe o dono que executa a ação com --as <owner-id>.');
  return id;
}

function jsonOutput(args: GovernanceArgs): boolean {
  const output = single(args, 'output');
  if (output !== undefined && output !== 'json') throw new Error('--output aceita somente json.');
  return output === 'json';
}

/**
 * Confere existência/localização/tipo de um arquivo de entrada dentro da raiz do projeto, sem lê-lo
 * (sonda prévia C4-4 e leitura dos handlers compartilham exatamente as mesmas mensagens).
 */
async function assertProjectFile(ctx: GovernanceContext, path: string | undefined): Promise<string> {
  if (!path) throw new Error('Informe o arquivo com --file <caminho>.');
  const absolute = resolve(ctx.cwd, path);
  const rel = relative(ctx.projectRoot, absolute);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error('O arquivo de definição deve ficar dentro do projeto.');
  let info;
  try { info = await lstat(absolute); }
  catch { throw new Error('Não foi possível ler o arquivo informado.'); }
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) throw new Error('Arquivo de definição inválido.');
  return absolute;
}

/** Lê um arquivo de entrada dentro da raiz do projeto, sem seguir link simbólico, até 64 KiB. */
async function readProjectFile(ctx: GovernanceContext, path: string | undefined): Promise<string> {
  const absolute = await assertProjectFile(ctx, path);
  try { return await readFile(absolute, 'utf8'); }
  catch { throw new Error('Não foi possível ler o arquivo informado.'); }
}

/** Lê um arquivo YAML/JSON de definição com as regras de `readProjectFile`. */
async function readDefinitionFile(ctx: GovernanceContext, path: string | undefined): Promise<Record<string, unknown>> {
  const text = await readProjectFile(ctx, path);
  let value: unknown;
  try { value = parse(text) as unknown; }
  catch { throw new Error('Arquivo de definição inválido.'); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('A definição deve ser um objeto.');
  return value as Record<string, unknown>;
}

function assertWorkspace(ctx: Pick<GovernanceContext, 'enabledWorkspaces'>, workspaceId: unknown): void {
  if (typeof workspaceId !== 'string' || !ctx.enabledWorkspaces.has(workspaceId)) {
    throw new Error('Workspace inexistente ou desabilitado no registro do projeto: ' + String(workspaceId) + '.');
  }
}

function pick<T>(value: Record<string, unknown>, keys: readonly string[], label: string): T {
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length) throw new Error(label + ' com campo desconhecido: ' + extra.join(', ') + '.');
  return value as T;
}

const AGENT_KEYS = ['agent_id', 'role', 'sponsor_id', 'domain', 'workspace_id', 'department_id', 'reports_to',
  'max_risk_level', 'max_task_cost', 'currency', 'max_turns', 'persona'];

export async function agentCommand(args: GovernanceArgs, ctx: GovernanceContext): Promise<void> {
  if (args.positionals[0] === 'assign' && args.positionals.length === 3) {
    onlyOptions(args, ['config', 'as'], 'agent assign');
    const actor = owner(args);
    const [, taskId, agentId] = args.positionals as [string, string, string];
    const assignments = await AgentAssignments.open(ctx.stateDirectory);
    await assignments.assign(taskId, agentId, actor);
    ctx.stdout('Tarefa ' + taskId + ' atribuída a ' + agentId + '. Ao rodar, executa com a persona e os tetos do agente; a atribuição é definitiva.\n');
    return;
  }
  const [operation, target, ...rest] = args.positionals;
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  if (operation === 'list' && target === undefined) {
    onlyOptions(args, ['config', 'output'], 'agent list');
    const roster = await DurableAgentRoster.open(ctx.stateDirectory);
    const agents = roster.all();
    if (jsonOutput(args)) {
      ctx.stdout(JSON.stringify({ agents: agents.map((a) => ({ ...a.profile, status: a.status })), rejections: roster.rejections, read_only: true }, null, 2) + '\n');
      return;
    }
    if (!agents.length) { ctx.stdout('Nenhum agente registrado.\n'); return; }
    ctx.stdout('AGENT               ROLE        WORKSPACE       DEPARTMENT      REPORTS_TO          RISK  STATUS\n');
    for (const { profile: p, status } of agents) {
      ctx.stdout(p.agent_id.padEnd(19) + ' ' + p.role.padEnd(11) + ' ' + p.workspace_id.padEnd(15) + ' ' + p.department_id.padEnd(15) + ' '
        + (p.reports_to ?? '-').padEnd(19) + ' ' + p.max_risk_level.padEnd(5) + ' ' + status + '\n');
    }
    if (roster.rejections.length) ctx.stdout(roster.rejections.length + ' evento(s) de agente recusado(s) no replay (auditoria).\n');
    return;
  }
  if (operation === 'register' && target === undefined) {
    onlyOptions(args, ['config', 'file', 'as'], 'agent register');
    const actor = owner(args);
    const raw = await readDefinitionFile(ctx, single(args, 'file'));
    const profile = pick<AgentProfile>({ reports_to: null, persona: '', ...raw }, AGENT_KEYS, 'Agente');
    assertWorkspace(ctx, profile.workspace_id);
    const roster = await DurableAgentRoster.open(ctx.stateDirectory);
    await roster.register(profile, { type: 'owner', id: actor });
    ctx.stdout('Agente registrado: ' + profile.agent_id + ' (' + profile.role + ', patrocinado por ' + actor + '). Cadastro imutável.\n');
    return;
  }
  if (operation === 'retire' && target !== undefined) {
    onlyOptions(args, ['config', 'as'], 'agent retire');
    const actor = owner(args);
    const roster = await DurableAgentRoster.open(ctx.stateDirectory);
    await roster.retire(target, { type: 'owner', id: actor });
    ctx.stdout('Agente aposentado: ' + target + '. O id não pode ser reutilizado.\n');
    return;
  }
  if (operation === 'assign' && target !== undefined) {
    // `agent assign <task-id> <agent-id> --as <dono>`: o segundo id vem de `rest`.
    throw new Error('Uso inválido: gubern agent assign <task-id> <agent-id> --as <dono>.');
  }
  throw new Error('Uso inválido. Execute gubern agent list|register --file <f> --as <dono>|retire <id> --as <dono>|assign <task-id> <agent-id> --as <dono>.');
}

const ROUTINE_KEYS = ['routine_id', 'workspace_id', 'schedule', 'time_zone', 'webhook_secret_ref', 'template'];
const TEMPLATE_KEYS = ['objective', 'acceptance_criteria', 'constraints', 'context_refs', 'risk_level', 'budget', 'runtime_profile'];

export async function routineCommand(args: GovernanceArgs, ctx: GovernanceContext): Promise<void> {
  const [operation, target, ...rest] = args.positionals;
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  const now = ctx.now ?? (() => new Date());
  if (operation === 'list' && target === undefined) {
    onlyOptions(args, ['config', 'output'], 'routine list');
    const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, { now });
    const routines = registry.routines();
    const ticker = await readRoutineTickerStatus(ctx.stateDirectory);
    if (jsonOutput(args)) {
      ctx.stdout(JSON.stringify({
        routines: routines.map((r) => ({
          routine_id: r.definition.routine_id, workspace_id: r.definition.workspace_id, status: r.status,
          pause_reason: r.pause_reason, schedule: r.definition.schedule, time_zone: r.definition.time_zone,
          webhook: Boolean(r.definition.webhook_secret_ref), created_by: r.definition.created_by,
          runs: r.runs.length, open_runs: r.runs.filter((run) => run.outcome === null).length,
        })),
        rejections: registry.rejections,
        supervisor_ticks: ticker,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (!routines.length) { ctx.stdout('Nenhuma rotina registrada.\n'); return; }
    ctx.stdout('ROUTINE             WORKSPACE       STATUS            SCHEDULE          TIME_ZONE            RUNS\n');
    for (const r of routines) {
      ctx.stdout(r.definition.routine_id.padEnd(19) + ' ' + r.definition.workspace_id.padEnd(15) + ' '
        + (r.status + (r.pause_reason ? '/' + r.pause_reason : '')).padEnd(17) + ' ' + (r.definition.schedule ?? 'webhook').padEnd(17) + ' '
        + r.definition.time_zone.padEnd(20) + ' ' + r.runs.length + '\n');
    }
    ctx.stdout(ticker.last_tick_at
      ? 'Supervisor: último tick ' + ticker.last_tick_at + ', ' + ticker.tick_count + ' tick(s), ' + ticker.fired + ' disparo(s), '
        + ticker.failures + ' falha(s)' + (ticker.last_failure_at ? ' (última ' + ticker.last_failure_at + ')' : '') + '.\n'
      : 'Supervisor: nenhum tick de rotina registrado; inicie com gubern runtime supervisor start.\n');
    return;
  }
  if (operation === 'create' && target === undefined) {
    onlyOptions(args, ['config', 'file', 'as'], 'routine create');
    const actor = owner(args);
    const raw = pick<Record<string, unknown>>(await readDefinitionFile(ctx, single(args, 'file')), ROUTINE_KEYS, 'Rotina');
    assertWorkspace(ctx, raw.workspace_id);
    if (typeof raw.template !== 'object' || raw.template === null || Array.isArray(raw.template)) throw new Error('Rotina sem template.');
    const template = pick<RoutineDefinition['template']>({ constraints: [], context_refs: [], ...(raw.template as Record<string, unknown>) }, TEMPLATE_KEYS, 'Template');
    const definition: RoutineDefinition = {
      routine_id: raw.routine_id as string,
      workspace_id: raw.workspace_id as string,
      schedule: (raw.schedule ?? null) as string | null,
      time_zone: raw.time_zone as string,
      webhook_secret_ref: (raw.webhook_secret_ref ?? null) as string | null,
      // Pela CLI, quem cria é o dono; rotinas de agente nascem pelo runtime e ficam pendentes.
      created_by_type: 'owner',
      created_by: actor,
      template,
    };
    const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, { now });
    await registry.create(definition);
    ctx.stdout('Rotina criada e ativa: ' + definition.routine_id + '. Disparos só a partir de agora; nenhum retroativo.\n');
    return;
  }
  if (['approve', 'pause', 'resume'].includes(operation ?? '') && target !== undefined) {
    onlyOptions(args, ['config', 'as'], 'routine ' + operation);
    const actor = owner(args);
    const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, { now });
    if (operation === 'approve') await registry.approve(target, actor);
    if (operation === 'pause') await registry.pause(target, actor);
    if (operation === 'resume') await registry.resume(target, actor);
    ctx.stdout('Rotina ' + target + ': ' + ({ approve: 'aprovada e ativa', pause: 'pausada', resume: 'retomada' } as Record<string, string>)[operation!] + '.\n');
    return;
  }
  if (operation === 'tick' && target === undefined) {
    onlyOptions(args, ['config', 'output'], 'routine tick');
    const outputJson = jsonOutput(args);
    const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, { now });
    const report = await new RoutineEngine(registry).tick(now());
    if (outputJson) { ctx.stdout(JSON.stringify(report, null, 2) + '\n'); return; }
    ctx.stdout('Tick: ' + report.fired.length + ' disparo(s), ' + report.skipped.length + ' pulado(s), '
      + report.finished.length + ' desfecho(s) registrado(s), ' + report.paused.length + ' rotina(s) pausada(s).\n');
    for (const f of report.fired) ctx.stdout('  disparada ' + f.routine_id + ' → ' + f.task_id + ' (agendada ' + f.scheduled_at + ', queued)\n');
    for (const p of report.paused) ctx.stdout('  pausada ' + p + ' após falhas seguidas; retome com gubern routine resume ' + p + ' --as <dono>\n');
    return;
  }
  if (operation === 'serve' && target === undefined) {
    onlyOptions(args, ['config', 'port'], 'routine serve');
    const rawPort = String(webhookPort(args));
    const vault = await FileSecretVault.open(ctx.stateDirectory, { keyPath: ctx.vaultKeyPath ?? '', projectRoot: ctx.projectRoot });
    const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, { now });
    const server = createRoutineWebhookServer({
      registry, vault, now,
      // Log local do operador: rotina, desfecho e motivo; nunca corpo, assinatura ou segredo.
      onResult: (routineId, result) => ctx.stdout(now().toISOString() + ' ' + routineId + ' '
        + (result.status === 'fired' ? 'fired ' + result.task_id : 'rejected ' + result.reason) + '\n'),
    });
    try {
      const port = await listenLoopback(server, Number(rawPort));
      ctx.stdout('Webhook de rotinas ouvindo em http://127.0.0.1:' + port + '/routines/<routine-id>/webhook (só loopback).\n'
        + 'Para receber da internet, use um proxy reverso com TLS apontando para esta porta.\n');
      ctx.onListening?.(port);
      await new Promise<void>((resolve) => {
        if (ctx.signal?.aborted) { resolve(); return; }
        ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      vault.dispose();
    }
    ctx.stdout('Webhook de rotinas encerrado.\n');
    return;
  }
  throw new Error('Uso inválido. Execute gubern routine list|create --file <f> --as <dono>|approve|pause|resume <id> --as <dono>|tick|serve [--port <n>].');
}

const DOMAINS: readonly AuthorityDomain[] = ['tenant', 'product_master', 'gubern_owner'];
// Pelo console o dono não está numa execução desassistida nem lendo conteúdo externo.
const OWNER_CONSOLE = { mode: 'supervised', reads_external_content: false } as const;

/**
 * `gubern memory` (docs/58 §10): o dono grava e remove notas só na partição `shared` de um workspace
 * onde patrocina agente ativo, e vê o que um agente que ele patrocina enxerga. Notas de departamento
 * são escritas pelos próprios agentes, em execução; não há como o dono escrever por eles.
 */
export async function memoryCommand(args: GovernanceArgs, ctx: GovernanceContext): Promise<void> {
  const [operation, target, ...rest] = args.positionals;
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  const now = ctx.now ?? (() => new Date());
  if (operation === 'write' && target === undefined) {
    onlyOptions(args, ['config', 'domain', 'workspace', 'kind', 'title', 'file', 'as'], 'memory write');
    const actor = owner(args);
    const domain = domainValue(args);
    const workspace = single(args, 'workspace');
    assertWorkspace(ctx, workspace);
    const text = (await readProjectFile(ctx, single(args, 'file'))).replace(/\s+$/, '');
    const memory = await AgentMemory.open(ctx.stateDirectory, { now });
    const noteId = await memory.write(
      { type: 'owner', id: actor },
      { domain, workspace_id: workspace!, department_id: SHARED_DEPARTMENT },
      { kind: single(args, 'kind') ?? '', title: single(args, 'title') ?? '', text },
      OWNER_CONSOLE,
    );
    ctx.stdout('Nota gravada: ' + noteId + ' em ' + domain + '/' + workspace + '/' + SHARED_DEPARTMENT + '.\n');
    return;
  }
  if (operation === 'show' && target === undefined) {
    onlyOptions(args, ['config', 'agent', 'as', 'output'], 'memory show');
    const actor = owner(args);
    const agentId = single(args, 'agent');
    if (!agentId || !ID.test(agentId)) throw new Error('Informe o agente com --agent <agent-id>.');
    const roster = await DurableAgentRoster.open(ctx.stateDirectory);
    const profile = roster.active(agentId);
    if (!profile) throw new Error('Agente desconhecido ou aposentado.');
    if (profile.sponsor_id !== actor) throw new Error('Somente o dono patrocinador vê a memória do agente.');
    const memory = await AgentMemory.open(ctx.stateDirectory, { now });
    const { notes, tampered } = await memory.read({ type: 'agent', id: agentId });
    if (jsonOutput(args)) {
      ctx.stdout(JSON.stringify({ agent_id: agentId, notes, tampered, read_only: true }, null, 2) + '\n');
      return;
    }
    if (!notes.length) ctx.stdout('Nenhuma nota visível para ' + agentId + '.\n');
    for (const note of notes) {
      ctx.stdout(note.note_id + '  ' + note.partition.department_id + '  ' + note.kind + '  ' + note.written_at + '  ' + note.written_by + '\n'
        + '  ' + note.title + '\n' + note.text.split('\n').map((line) => '    ' + line).join('\n') + '\n');
    }
    if (tampered.length) ctx.stdout('ATENÇÃO: ' + tampered.length + ' nota(s) com arquivo ausente ou adulterado foram omitidas: ' + tampered.join(', ') + '\n');
    return;
  }
  if (operation === 'remove' && target !== undefined) {
    onlyOptions(args, ['config', 'as'], 'memory remove');
    const actor = owner(args);
    const memory = await AgentMemory.open(ctx.stateDirectory, { now });
    await memory.remove({ type: 'owner', id: actor }, target);
    ctx.stdout('Nota removida: ' + target + '. O registro da remoção fica no ledger.\n');
    return;
  }
  throw new Error('Uso inválido. Execute gubern memory write --domain <d> --workspace <ws> --kind <k> --title <t> --file <f> --as <dono>|show --agent <id> --as <dono>|remove <note-id> --as <dono>.');
}

/**
 * `gubern vault` (ADR-0046): cofre cifrado em arquivo. A chave mestra fica fora do projeto, em
 * `GUBERN_VAULT_KEY_FILE`. Nenhum comando lê valor de segredo da linha de comando: `generate` cria um
 * valor aleatório e o mostra uma única vez, para o dono configurar no emissor.
 */
export async function vaultCommand(args: GovernanceArgs, ctx: GovernanceContext): Promise<void> {
  const [operation, target, ...rest] = args.positionals;
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  const open = () => FileSecretVault.open(ctx.stateDirectory, { keyPath: ctx.vaultKeyPath ?? '', projectRoot: ctx.projectRoot, ...(ctx.now ? { now: ctx.now } : {}) });
  if (operation === 'init-key' && target !== undefined) {
    onlyOptions(args, ['config'], 'vault init-key');
    await createVaultKey(target, [ctx.projectRoot, ctx.stateDirectory]);
    ctx.stdout('Chave do cofre criada (0600): ' + target + '\nExporte ' + VAULT_KEY_ENV + '=' + target
      + ' e guarde uma cópia de segurança fora desta máquina: sem a chave, os segredos não podem ser lidos.\n');
    return;
  }
  if (operation === 'list' && target === undefined) {
    onlyOptions(args, ['config', 'output'], 'vault list');
    const vault = await open();
    try {
      const entries = await vault.list();
      if (jsonOutput(args)) { ctx.stdout(JSON.stringify({ entries, read_only: true }, null, 2) + '\n'); return; }
      if (!entries.length) { ctx.stdout('Cofre vazio.\n'); return; }
      ctx.stdout('REF                                      WORKSPACE       DOMAIN          CREATED_BY\n');
      for (const e of entries) ctx.stdout(e.ref.padEnd(40) + ' ' + e.workspace_id.padEnd(15) + ' ' + e.domain.padEnd(15) + ' ' + e.created_by + '\n');
    } finally { vault.dispose(); }
    return;
  }
  if (operation === 'generate' && target !== undefined) {
    onlyOptions(args, ['config', 'workspace', 'domain', 'as'], 'vault generate');
    const actor = owner(args);
    const domain = single(args, 'domain') as AuthorityDomain | undefined;
    if (!domain || !DOMAINS.includes(domain)) throw new Error('Informe --domain tenant|product_master|gubern_owner.');
    const workspace = single(args, 'workspace');
    assertWorkspace(ctx, workspace);
    const vault = await open();
    try {
      const value = await vault.generate(target, workspace!, domain, actor);
      ctx.stdout('Segredo criado em ' + target + ' (' + domain + '/' + workspace + '). Valor, mostrado só agora:\n'
        + value.toString('hex') + '\nConfigure-o no emissor; o GUBERN não o exibe de novo.\n');
      value.fill(0);
    } finally { vault.dispose(); }
    return;
  }
  if (operation === 'remove' && target !== undefined) {
    onlyOptions(args, ['config', 'as'], 'vault remove');
    const actor = owner(args);
    const vault = await open();
    try { await vault.remove(target, actor); } finally { vault.dispose(); }
    ctx.stdout('Segredo removido: ' + target + '. A remoção fica no ledger.\n');
    return;
  }
  if (operation === 'rotate' && target !== undefined) {
    onlyOptions(args, ['config', 'as', 'confirm-rotate', 'key-id', 'output'], 'vault rotate');
    const isJson = jsonOutput(args);
    const actor = owner(args);
    if (single(args, 'confirm-rotate') !== 'yes') {
      throw new Error('Rotação da chave mestra exige --confirm-rotate yes após criar a nova chave fora do projeto.');
    }
    const newKeyId = single(args, 'key-id');
    const vault = await open();
    try {
      const result = await vault.rotateMasterKey({
        newKeyPath: target,
        ownerId: actor,
        ...(newKeyId !== undefined ? { newKeyId } : {}),
      });
      const nextStep = 'Atualize ' + VAULT_KEY_ENV + ' para a nova chave antes de descartar a chave antiga com segurança; o arquivo antigo não foi removido.';
      if (isJson) {
        ctx.stdout(JSON.stringify({ ...result, old_key_retained: true, next_step: nextStep }, null, 2) + '\n');
        return;
      }
      ctx.stdout(
        'Chave mestra do cofre rotacionada (version ' + result.version + ').\n'
        + 'Chave anterior (retired): ' + result.previous_key_id + '\n'
        + 'Chave nova (active): ' + result.new_key_id + '\n'
        + 'Entradas: ' + result.reencrypted_entries + ' recifradas, ' + result.skipped_entries
        + ' puladas, ' + result.total_entries + ' no total' + (result.resumed ? ' (retomada).' : '.') + '\n'
        + nextStep + '\n',
      );
    } finally { vault.dispose(); }
    return;
  }
  throw new Error('Uso inválido. Execute gubern vault init-key <caminho-absoluto>|list|generate <ref> --workspace <ws> --domain <d> --as <dono>|remove <ref> --as <dono>|rotate <caminho-nova-chave> --as <dono> --confirm-rotate yes [--key-id <id>] [--output json].');
}

/**
 * `gubern ceo` (docs/58 §12): o dono conversa com o CEO do workspace. Cada mensagem vira uma tarefa
 * queued atribuída ao CEO; a resposta é o resultado da execução, gravada quando o runtime termina.
 */
export async function ceoCommand(args: GovernanceArgs, ctx: GovernanceContext): Promise<void> {
  const [operation, target, ...rest] = args.positionals;
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  const now = ctx.now ?? (() => new Date());
  if (operation === 'ask' && target === undefined) {
    onlyOptions(args, ['config', 'workspace', 'file', 'conversation', 'as'], 'ceo ask');
    const actor = owner(args);
    const workspace = single(args, 'workspace');
    assertWorkspace(ctx, workspace);
    const message = (await readProjectFile(ctx, single(args, 'file'))).replace(/\s+$/, '');
    const conversations = await CeoConversations.open(ctx.stateDirectory, { now });
    const conversation = single(args, 'conversation');
    const asked = await conversations.ask({
      workspace_id: workspace!, owner_id: actor, message, ...(conversation !== undefined ? { conversation_id: conversation } : {}),
    });
    ctx.stdout('Mensagem enviada ao CEO ' + asked.agent_id + ' na conversa ' + asked.conversation_id + '.\n'
      + 'Tarefa ' + asked.task_id + ' (queued, atribuída ao CEO). Para obter a resposta:\n'
      + '  gubern worktree create ' + asked.task_id + '\n'
      + '  gubern runtime run ' + asked.task_id + ' --profile <perfil-v2>\n'
      + 'Depois: gubern ceo thread ' + asked.conversation_id + ' --as ' + actor + '\n');
    return;
  }
  if (operation === 'list' && target === undefined) {
    onlyOptions(args, ['config', 'as', 'output'], 'ceo list');
    const actor = owner(args);
    const list = (await CeoConversations.open(ctx.stateDirectory, { now })).list(actor);
    if (jsonOutput(args)) { ctx.stdout(JSON.stringify({ conversations: list, read_only: true }, null, 2) + '\n'); return; }
    if (!list.length) { ctx.stdout('Nenhuma conversa sua com um CEO.\n'); return; }
    for (const c of list) ctx.stdout(c.conversation_id + '  CEO ' + c.agent_id + '  ' + c.turns + ' mensagem(ns)\n');
    return;
  }
  if (operation === 'thread' && target !== undefined) {
    onlyOptions(args, ['config', 'as', 'output'], 'ceo thread');
    const actor = owner(args);
    const turns = await (await CeoConversations.open(ctx.stateDirectory, { now })).thread(target, actor);
    const statuses = await Promise.all(turns.map(async (turn) => (await getTaskPlan(ctx.stateDirectory, turn.task_id).catch(() => null))?.status ?? 'missing'));
    if (jsonOutput(args)) {
      ctx.stdout(JSON.stringify({ conversation_id: target, turns: turns.map((turn, i) => ({ ...turn, task_status: statuses[i] })), read_only: true }, null, 2) + '\n');
      return;
    }
    turns.forEach((turn, i) => {
      if (turn.tampered) { ctx.stdout('#' + turn.seq + ' ATENÇÃO: texto ausente ou adulterado; omitido (tarefa ' + turn.task_id + ').\n\n'); return; }
      ctx.stdout('#' + turn.seq + ' Dono (' + turn.asked_at + '):\n' + indent(turn.message) + '\n');
      ctx.stdout(turn.reply
        ? 'CEO (' + turn.reply.status + ', ' + turn.reply.replied_at + '):\n' + indent(turn.reply.text) + '\n\n'
        : 'CEO: sem resposta ainda (tarefa ' + turn.task_id + ', ' + statuses[i] + ').\n\n');
    });
    return;
  }
  throw new Error('Uso inválido. Execute gubern ceo ask --workspace <ws> --file <mensagem> [--conversation <id>] --as <dono>|list --as <dono>|thread <conversa> --as <dono>.');
}

function indent(text: string): string {
  return text.split('\n').map((line) => '  ' + line).join('\n');
}

/**
 * `gubern delegation` (docs/58 §13): propostas de delegação feitas por agentes em execução. Lista e
 * detalhe são somente leitura; aprovar ou recusar é do dono patrocinador do agente que propôs.
 */
export async function delegationCommand(args: GovernanceArgs, ctx: GovernanceContext): Promise<void> {
  const [operation, target, ...rest] = args.positionals;
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  if (operation === 'list' && target === undefined) {
    onlyOptions(args, ['config', 'as', 'output'], 'delegation list');
    const actor = owner(args);
    const proposals = (await DelegationProposals.open(ctx.stateDirectory)).list(actor);
    if (jsonOutput(args)) { ctx.stdout(JSON.stringify({ proposals, read_only: true }, null, 2) + '\n'); return; }
    if (!proposals.length) { ctx.stdout('Nenhuma proposta de delegação dos seus agentes.\n'); return; }
    for (const p of proposals) ctx.stdout(proposalLine(p) + '\n');
    return;
  }
  if (operation === 'show' && target !== undefined) {
    onlyOptions(args, ['config', 'as', 'output'], 'delegation show');
    const { proposal, text } = await (await DelegationProposals.open(ctx.stateDirectory)).details(target, owner(args));
    if (jsonOutput(args)) { ctx.stdout(JSON.stringify({ proposal, text, tampered: text === null, read_only: true }, null, 2) + '\n'); return; }
    ctx.stdout(proposalLine(proposal) + '\n');
    if (!text) { ctx.stdout('ATENÇÃO: texto ausente ou adulterado; a proposta não pode ser aprovada.\n'); return; }
    ctx.stdout('Objetivo:\n' + text.objective.split('\n').map((l) => '  ' + l).join('\n') + '\n');
    ctx.stdout('Critérios de aceite:\n' + text.acceptance_criteria.map((c) => '  - ' + c).join('\n') + '\n');
    if (text.constraints.length) ctx.stdout('Restrições:\n' + text.constraints.map((c) => '  - ' + c).join('\n') + '\n');
    return;
  }
  if ((operation === 'approve' || operation === 'reject') && target !== undefined) {
    onlyOptions(args, ['config', 'as'], 'delegation ' + operation);
    const proposals = await DelegationProposals.open(ctx.stateDirectory);
    const decided = operation === 'approve' ? await proposals.approve(target, owner(args)) : await proposals.reject(target, owner(args));
    ctx.stdout(decided.status === 'delegated'
      ? 'Proposta ' + decided.proposal_id + ' aprovada: tarefa filha ' + decided.child_task_id + ' (queued, do agente ' + decided.to_agent + ').\n'
      : 'Proposta ' + decided.proposal_id + ' recusada (' + (decided.reason ?? 'rejected') + '); nenhuma tarefa criada.\n');
    return;
  }
  if (operation === 'dispatch') {
    onlyOptions(args, ['config', 'as', 'profile', 'workspace', 'output'], 'delegation dispatch');
    const isJson = jsonOutput(args);
    const actor = owner(args);
    const profileId = single(args, 'profile');
    if (!profileId || !profileId.trim()) throw new Error('delegation dispatch exige --profile <id>.');
    const workspace = single(args, 'workspace');
    if (workspace !== undefined) assertWorkspace(ctx, workspace);
    if (target !== undefined && !TASK_ID.test(target)) throw new Error('Task ID inválido para delegation dispatch.');
    if (!ctx.dispatchDelegationChild) {
      throw new Error('Executor de runtime indisponível para delegation dispatch.');
    }
    const dispatcher = await DelegationAutoDispatcher.open(ctx.stateDirectory, {
      config: { global_kill_switch: false, workspaces: {} },
      ...(ctx.env ? { env: ctx.env } : {}),
      ...(ctx.now ? { now: ctx.now } : {}),
      executor: async (candidate) => ctx.dispatchDelegationChild!(candidate.child_task_id, profileId.trim()),
    });
    const batch = await dispatcher.dispatchByOperator({
      owner_id: actor,
      ...(target !== undefined ? { task_id: target } : {}),
      ...(workspace !== undefined ? { workspace_id: workspace } : {}),
    });
    if (isJson) {
      ctx.stdout(JSON.stringify(batch, null, 2) + '\n');
      return;
    }
    if (batch.kill_switch_active) {
      ctx.stdout('Kill switch global ativo: nenhum despacho de delegação foi iniciado.\n');
      return;
    }
    ctx.stdout(
      'Despacho de delegação (Etapa 1): '
      + batch.dispatched.length + ' despachada(s), '
      + batch.replayed.length + ' replay(s), '
      + batch.refused.length + ' recusada(s).\n',
    );
    for (const item of batch.dispatched) {
      ctx.stdout('  OK ' + item.child_task_id + ' (' + item.to_agent + ') sessão ' + (item.session_id ?? '-') + ' [' + item.runtime_status + ']\n');
    }
    for (const item of batch.refused) {
      ctx.stdout('  RECUSADA ' + item.child_task_id + ' (' + item.reason + ')\n');
    }
    return;
  }
  throw new Error('Uso inválido. Execute gubern delegation list --as <dono>|show <proposta> --as <dono>|approve <proposta> --as <dono>|reject <proposta> --as <dono>|dispatch [task-id] --as <dono> --profile <id> [--workspace <ws>] [--output json].');
}

function proposalLine(p: Proposal): string {
  return p.proposal_id + '  ' + p.status.padEnd(9) + ' ' + p.from_agent + ' -> ' + p.to_agent + '  ' + p.risk_level + '  '
    + p.max_estimated_cost + '  mãe ' + p.parent_task_id
    + (p.child_task_id ? '  filha ' + p.child_task_id : '') + (p.reason ? '  motivo ' + p.reason : '')
    + (p.status === 'pending' ? (p.mode === 'approval' ? '  (aguarda o dono)' : '  (aplicação automática pendente)') : '');
}

function domainValue(args: GovernanceArgs): AuthorityDomain {
  const domain = single(args, 'domain') as AuthorityDomain | undefined;
  if (typeof domain !== 'string' || !domain || !DOMAINS.includes(domain)) throw new Error('Informe --domain tenant|product_master|gubern_owner.');
  return domain;
}

function webhookPort(args: GovernanceArgs): number {
  const rawPort = single(args, 'port') ?? String(DEFAULT_WEBHOOK_PORT);
  if (typeof rawPort !== 'string' || !/^\d{1,5}$/.test(rawPort) || Number(rawPort) > 65_535) throw new Error('--port precisa ser um inteiro entre 0 e 65535.');
  return Number(rawPort);
}

/**
 * Validação sintática prévia dos comandos de governança (C4-1, GUB-017): espelha as checagens sem
 * E/S de estado que cada handler já faz primeiro (`onlyOptions`, `--as`, `--output`, enums/formatos e
 * pertencimento ao registro de workspaces), para que uma invocação inválida falhe fechada antes de
 * `ensureStateInsideProject` criar `.gubern/` (Frentes 90–96: nenhum escritor cria estado sob opção
 * inválida/entidade ausente). Os handlers repetem as mesmas checagens por construção; arquivo e
 * entidade são conferidos na sonda somente leitura seguinte (`assertGovernanceTargetsExist`, C4-4),
 * também antes da preparação de estado.
 */
const GOVERNANCE_COMMANDS = ['agent', 'routine', 'memory', 'ceo', 'delegation'] as const;

/**
 * Forma estrutural da invocação direta (C6-16, GUB-017): quem chama fora do parser da CLI não pode
 * vazar `TypeError` cru nem coerção (`ID.test`/`RegExp.test` sobre número/objeto com `toString()`)
 * para dentro das checagens, nem esconder um alvo num buraco de array esparso. O parser real sempre
 * produz `string[]`/`Map<string, string[]>` densos, então isto é no-op para a CLI.
 */
function assertGovernanceArgsShape(
  args: GovernanceArgs,
  enabledWorkspaces: ReadonlySet<string>,
): void {
  const invalid = (): never => { throw new Error('Invocação de governança inválida: argumentos malformados.'); };
  if (typeof args !== 'object' || args === null) invalid();
  if (!(enabledWorkspaces instanceof Set)) invalid();
  const { positionals, options } = args as GovernanceArgs;
  if (!Array.isArray(positionals)) invalid();
  for (let i = 0; i < positionals.length; i += 1) {
    if (!(i in positionals) || typeof positionals[i] !== 'string') invalid();
  }
  if (!(options instanceof Map)) invalid();
  for (const [key, values] of options) {
    if (typeof key !== 'string' || !Array.isArray(values)) invalid();
    for (let i = 0; i < values.length; i += 1) {
      if (!(i in values) || typeof values[i] !== 'string') invalid();
    }
  }
}

export function assertGovernanceInvocation(
  command: 'agent' | 'routine' | 'memory' | 'ceo' | 'delegation',
  args: GovernanceArgs,
  enabledWorkspaces: ReadonlySet<string>,
): void {
  // Conjunto fechado de comandos (C6-16): valor fora da união — inclusive `vault`, que a CLI
  // mantém fora desta sonda pelo gate GUB-012 — falha fechado em vez de cair no ramo `ceo`.
  if (!(GOVERNANCE_COMMANDS as readonly string[]).includes(command as string)) {
    throw new Error('Uso inválido. Execute gubern --help.');
  }
  assertGovernanceArgsShape(args, enabledWorkspaces);
  const ctx = { enabledWorkspaces };
  const [operation, target, ...rest] = args.positionals;
  if (command === 'agent') {
    if (operation === 'assign' && args.positionals.length === 3) {
      onlyOptions(args, ['config', 'as'], 'agent assign');
      owner(args);
      return;
    }
    if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
    if (operation === 'list' && target === undefined) {
      onlyOptions(args, ['config', 'output'], 'agent list');
      jsonOutput(args);
      return;
    }
    if (operation === 'register' && target === undefined) {
      onlyOptions(args, ['config', 'file', 'as'], 'agent register');
      owner(args);
      single(args, 'file');
      return;
    }
    if (operation === 'retire' && target !== undefined) {
      onlyOptions(args, ['config', 'as'], 'agent retire');
      owner(args);
      return;
    }
    if (operation === 'assign' && target !== undefined) {
      throw new Error('Uso inválido: gubern agent assign <task-id> <agent-id> --as <dono>.');
    }
    throw new Error('Uso inválido. Execute gubern agent list|register --file <f> --as <dono>|retire <id> --as <dono>|assign <task-id> <agent-id> --as <dono>.');
  }
  if (command === 'routine') {
    if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
    if (operation === 'list' && target === undefined) {
      onlyOptions(args, ['config', 'output'], 'routine list');
      jsonOutput(args);
      return;
    }
    if (operation === 'create' && target === undefined) {
      onlyOptions(args, ['config', 'file', 'as'], 'routine create');
      owner(args);
      single(args, 'file');
      return;
    }
    if (['approve', 'pause', 'resume'].includes(operation ?? '') && target !== undefined) {
      onlyOptions(args, ['config', 'as'], 'routine ' + operation);
      owner(args);
      return;
    }
    if (operation === 'tick' && target === undefined) {
      onlyOptions(args, ['config', 'output'], 'routine tick');
      jsonOutput(args);
      return;
    }
    if (operation === 'serve' && target === undefined) {
      onlyOptions(args, ['config', 'port'], 'routine serve');
      webhookPort(args);
      return;
    }
    throw new Error('Uso inválido. Execute gubern routine list|create --file <f> --as <dono>|approve|pause|resume <id> --as <dono>|tick|serve [--port <n>].');
  }
  if (command === 'memory') {
    if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
    if (operation === 'write' && target === undefined) {
      onlyOptions(args, ['config', 'domain', 'workspace', 'kind', 'title', 'file', 'as'], 'memory write');
      owner(args);
      domainValue(args);
      assertWorkspace(ctx, single(args, 'workspace'));
      single(args, 'kind');
      single(args, 'title');
      single(args, 'file');
      return;
    }
    if (operation === 'show' && target === undefined) {
      onlyOptions(args, ['config', 'agent', 'as', 'output'], 'memory show');
      owner(args);
      const agentId = single(args, 'agent');
      if (!agentId || !ID.test(agentId)) throw new Error('Informe o agente com --agent <agent-id>.');
      jsonOutput(args);
      return;
    }
    if (operation === 'remove' && target !== undefined) {
      onlyOptions(args, ['config', 'as'], 'memory remove');
      owner(args);
      return;
    }
    throw new Error('Uso inválido. Execute gubern memory write --domain <d> --workspace <ws> --kind <k> --title <t> --file <f> --as <dono>|show --agent <id> --as <dono>|remove <note-id> --as <dono>.');
  }
  if (command === 'delegation') {
    if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
    if (operation === 'list' && target === undefined) {
      onlyOptions(args, ['config', 'as', 'output'], 'delegation list');
      owner(args);
      jsonOutput(args);
      return;
    }
    if (operation === 'show' && target !== undefined) {
      onlyOptions(args, ['config', 'as', 'output'], 'delegation show');
      owner(args);
      jsonOutput(args);
      return;
    }
    if ((operation === 'approve' || operation === 'reject') && target !== undefined) {
      onlyOptions(args, ['config', 'as'], 'delegation ' + operation);
      owner(args);
      return;
    }
    if (operation === 'dispatch') {
      onlyOptions(args, ['config', 'as', 'profile', 'workspace', 'output'], 'delegation dispatch');
      owner(args);
      const profileId = single(args, 'profile');
      if (!profileId || !profileId.trim()) throw new Error('delegation dispatch exige --profile <id>.');
      const workspace = single(args, 'workspace');
      if (workspace !== undefined) assertWorkspace(ctx, workspace);
      if (target !== undefined && !TASK_ID.test(target)) throw new Error('Task ID inválido para delegation dispatch.');
      jsonOutput(args);
      return;
    }
    throw new Error('Uso inválido. Execute gubern delegation list --as <dono>|show <proposta> --as <dono>|approve <proposta> --as <dono>|reject <proposta> --as <dono>|dispatch [task-id] --as <dono> --profile <id> [--workspace <ws>] [--output json].');
  }
  if (rest.length) throw new Error('Uso inválido. Execute gubern --help.');
  if (operation === 'ask' && target === undefined) {
    onlyOptions(args, ['config', 'workspace', 'file', 'conversation', 'as'], 'ceo ask');
    owner(args);
    assertWorkspace(ctx, single(args, 'workspace'));
    single(args, 'file');
    single(args, 'conversation');
    return;
  }
  if (operation === 'list' && target === undefined) {
    onlyOptions(args, ['config', 'as', 'output'], 'ceo list');
    owner(args);
    jsonOutput(args);
    return;
  }
  if (operation === 'thread' && target !== undefined) {
    onlyOptions(args, ['config', 'as', 'output'], 'ceo thread');
    owner(args);
    jsonOutput(args);
    return;
  }
  throw new Error('Uso inválido. Execute gubern ceo ask --workspace <ws> --file <mensagem> [--conversation <id>] --as <dono>|list --as <dono>|thread <conversa> --as <dono>.');
}

const TASK_ID = /^task_[0-9a-f-]{36}$/i;
const PROPOSAL_ID = /^prop-[0-9a-f]{16}$/;
const CONVERSATION_ID = /^conv-[0-9a-f]{16}$/;

/**
 * Sonda somente leitura dos alvos dos escritores de governança (C4-4, resíduo da C4-1, GUB-017):
 * arquivo de definição e entidade nomeada são conferidos antes de `ensureStateInsideProject`, para
 * que vetor inválido não crie `.gubern/` em projeto fresco. Só o caso "inexistente" é lançado aqui,
 * com a mesma mensagem do handler; qualquer outra recusa (estado da entidade, tetos, dono da
 * conversa...) segue no handler, que repete a checagem por construção — o que só é alcançável com
 * estado já existente. Leitores, `routine tick` e `routine serve` não têm alvo e retornam sem
 * sondar; `vault` nem chega aqui (gate GUB-012). As bibliotecas abrem o ledger em modo somente
 * leitura (`readEventLedger` devolve vazio sem estado criado), então sondar entidade em projeto
 * fresco não cria nada.
 *
 * C5-2 (GUB-017, resíduo da C4-4): recusas de segunda ordem que são puras ou somente leitura —
 * parse/shape do arquivo de definição (`readDefinitionFile`/`pick`/`assertWorkspace` e os
 * validadores exportados das bibliotecas), corpo de nota (`assertNoteAllowed`) e de mensagem
 * (`assertMessage`), id duplicado, proposta já decidida, rotina em estado errado, aposentadoria
 * repetida e atribuição prévia/estado/tetos — também são lançadas aqui, na mesma ordem e com a
 * mesma mensagem do caminho do handler, antes da preparação de estado. Onde o handler confere
 * patrocínio antes da recusa de estado (assign, register, delegation), a sonda replica essa ordem
 * com a mensagem idêntica; o handler continua sendo a imposição. O restante (hierarquia e limites
 * do quadro, dono/workspace da conversa continuada, CEO aposentado, `assertCanWrite` da memória)
 * segue só no handler, alcançável apenas com estado já existente.
 */
export async function assertGovernanceTargetsExist(
  command: 'agent' | 'routine' | 'memory' | 'ceo' | 'delegation',
  args: GovernanceArgs,
  ctx: GovernanceContext,
): Promise<void> {
  const [operation, target] = args.positionals;
  if (command === 'agent') {
    if (operation === 'assign' && args.positionals.length === 3) {
      const actor = owner(args);
      const [, taskId, agentId] = args.positionals as [string, string, string];
      if (!TASK_ID.test(taskId) || !ID.test(agentId)) throw new Error('Atribuição inválida.');
      const agent = (await DurableAgentRoster.open(ctx.stateDirectory)).active(agentId);
      if (!agent) throw new Error('Agente desconhecido ou aposentado.');
      if (agent.sponsor_id !== actor) throw new Error('Somente o dono patrocinador atribui tarefas ao agente.');
      // Segunda ordem (C5-2), na ordem do handler: atribuição prévia, delegação, plano, estado e tetos.
      if ((await AgentAssignments.open(ctx.stateDirectory)).assigned(taskId) !== null) {
        throw new Error('A tarefa já foi atribuída; a atribuição é definitiva.');
      }
      if ((await DelegationBook.open(ctx.stateDirectory)).assignee(taskId) !== null) {
        throw new Error('Tarefa de delegação já tem responsável.');
      }
      const plan = await getTaskPlan(ctx.stateDirectory, taskId);
      if (!['draft', 'ready', 'queued'].includes(plan.status)) {
        throw new Error('Só tarefas em draft, ready ou queued podem ser atribuídas.');
      }
      const ceiling = ceilingRejection(plan, agent);
      if (ceiling !== null) throw new Error('Atribuição recusada: ' + ceiling + '.');
      return;
    }
    if (operation === 'register' && target === undefined) {
      // Conteúdo (C5-2): parse, campos conhecidos, workspace do arquivo e forma do perfil são
      // checagens puras do handler antes de qualquer estado; duplicidade lê o quadro sem criá-lo.
      const actor = owner(args);
      const raw = await readDefinitionFile(ctx, single(args, 'file'));
      const profile = pick<AgentProfile>({ reports_to: null, persona: '', ...raw }, AGENT_KEYS, 'Agente');
      assertWorkspace(ctx, profile.workspace_id);
      validateAgentProfile(profile);
      if (actor !== profile.sponsor_id) throw new Error('Registro de agente recusado: not_sponsor.');
      const roster = await DurableAgentRoster.open(ctx.stateDirectory);
      if (roster.get(profile.agent_id)) throw new Error('Registro de agente recusado: duplicate_id.');
    } else if (operation === 'retire' && target !== undefined) {
      const roster = await DurableAgentRoster.open(ctx.stateDirectory);
      const agent = roster.get(target);
      if (!agent || agent.status !== 'active') throw new Error('Aposentadoria recusada: unknown_or_retired.');
    }
    return;
  }
  if (command === 'routine') {
    if (operation === 'create' && target === undefined) {
      // Conteúdo (C5-2): parse, campos conhecidos, workspace do arquivo, template e a definição
      // inteira são checagens puras do handler; duplicidade lê o registro sem criá-lo.
      const actor = owner(args);
      const raw = pick<Record<string, unknown>>(await readDefinitionFile(ctx, single(args, 'file')), ROUTINE_KEYS, 'Rotina');
      assertWorkspace(ctx, raw.workspace_id);
      if (typeof raw.template !== 'object' || raw.template === null || Array.isArray(raw.template)) throw new Error('Rotina sem template.');
      const template = pick<RoutineDefinition['template']>({ constraints: [], context_refs: [], ...(raw.template as Record<string, unknown>) }, TEMPLATE_KEYS, 'Template');
      const definition: RoutineDefinition = {
        routine_id: raw.routine_id as string,
        workspace_id: raw.workspace_id as string,
        schedule: (raw.schedule ?? null) as string | null,
        time_zone: raw.time_zone as string,
        webhook_secret_ref: (raw.webhook_secret_ref ?? null) as string | null,
        created_by_type: 'owner',
        created_by: actor,
        template,
      };
      validateRoutineDefinition(definition, (ctx.now ?? (() => new Date()))().getTime());
      const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, ctx.now ? { now: ctx.now } : {});
      if (registry.get(definition.routine_id)) throw new Error('Rotina já existe: ' + definition.routine_id + '.');
    } else if (['approve', 'pause', 'resume'].includes(operation ?? '') && target !== undefined) {
      const registry = await DurableRoutineRegistry.open(ctx.stateDirectory, ctx.now ? { now: ctx.now } : {});
      const routine = registry.get(target);
      if (!routine) throw new Error('Rotina desconhecida: ' + target + '.');
      // Estado errado (C5-2): mesma ordem do registro — o estado precede o aprovador no approve.
      if (operation === 'approve' && routine.status !== 'pending_approval') throw new Error('Rotina não aguarda aprovação.');
      if (operation === 'pause' && routine.status !== 'active') throw new Error('Pausa inválida.');
      if (operation === 'resume' && routine.status !== 'paused') throw new Error('Retomada inválida.');
    }
    return;
  }
  if (command === 'memory') {
    if (operation === 'write' && target === undefined) {
      // Corpo (C5-2): tipo/título/texto são puros na biblioteca, antes do patrocínio da partição.
      const text = (await readProjectFile(ctx, single(args, 'file'))).replace(/\s+$/, '');
      assertNoteAllowed(single(args, 'kind') ?? '', single(args, 'title') ?? '', text);
    }
    else if (operation === 'remove' && target !== undefined) {
      // Sem getter público de nota: presença derivada dos eventos written/deleted do ledger.
      let present = false;
      for (const record of await readEventLedger(ctx.stateDirectory)) {
        if (record.event.payload.note_id !== target) continue;
        if (record.event.event_type === MEMORY_WRITTEN_EVENT) present = true;
        else if (record.event.event_type === MEMORY_DELETED_EVENT) present = false;
      }
      if (!present) throw new Error('Nota desconhecida.');
    }
    return;
  }
  if (command === 'delegation') {
    if ((operation === 'approve' || operation === 'reject') && target !== undefined) {
      if (!PROPOSAL_ID.test(target)) throw new Error('Proposta ou dono inválido.');
      const actor = owner(args);
      const proposals = await DelegationProposals.open(ctx.stateDirectory);
      const proposal = proposals.get(target);
      if (!proposal) throw new Error('Proposta desconhecida.');
      // Decidida (C5-2) depois do patrocínio, como no handler (`pendingFor`).
      const roster = await DurableAgentRoster.open(ctx.stateDirectory);
      if (roster.get(proposal.from_agent)?.profile.sponsor_id !== actor) {
        throw new Error('Somente o dono patrocinador do agente decide a proposta.');
      }
      if (proposal.status !== 'pending') throw new Error('A proposta já foi decidida (' + proposal.status + ').');
    } else if (operation === 'dispatch' && target !== undefined) {
      if (!isGlobalKillSwitchActive(undefined, ctx.env)) {
        await getTaskPlan(ctx.stateDirectory, target);
      }
    }
    return;
  }
  if (operation === 'ask' && target === undefined) {
    const actor = owner(args);
    // Corpo (C5-2): a mensagem é conferida antes da conversa, como em `CeoConversations.ask`.
    assertMessage((await readProjectFile(ctx, single(args, 'file'))).replace(/\s+$/, ''));
    const conversation = single(args, 'conversation');
    if (conversation !== undefined) {
      if (!CONVERSATION_ID.test(conversation)) throw new Error('Conversa inválida.');
      const records = await readEventLedger(ctx.stateDirectory);
      if (!records.some((r) => r.event.event_type === CEO_ASKED_EVENT && r.event.payload.conversation === conversation)) {
        throw new Error('Conversa desconhecida.');
      }
      return;
    }
    const workspace = single(args, 'workspace');
    const roster = await DurableAgentRoster.open(ctx.stateDirectory);
    const candidates = roster.all().filter((a) => a.status === 'active' && a.profile.role === 'ceo'
      && a.profile.workspace_id === workspace && a.profile.sponsor_id === actor);
    if (!candidates.length) throw new Error('Nenhum CEO ativo seu neste workspace; registre um com gubern agent register.');
    if (candidates.length > 1) throw new Error('Mais de um CEO seu neste workspace (domínios diferentes); a conversa não escolhe por você.');
  }
}
