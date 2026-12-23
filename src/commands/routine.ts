import { DurableRoutineRegistry, type RoutineDefinition } from '../routine-registry.js';
import { RoutineEngine } from '../routine-engine.js';
import { readRoutineTickerStatus } from '../routine-ticker.js';
import { FileSecretVault } from '../file-secret-vault.js';
import { createRoutineWebhookServer, listenLoopback } from '../routine-webhook-server.js';
import {
  ROUTINE_KEYS, TEMPLATE_KEYS, assertWorkspace, jsonOutput, onlyOptions, owner, pick, readDefinitionFile, single, webhookPort,
  type GovernanceArgs, type GovernanceContext,
} from '../cli-governance.js';

// `gubern routine ...` (docs/57 §11): a extração C9-16 move o handler de `cli-governance.ts`
// para `src/commands/` sem reescrever — os auxiliares compartilhados de governança continuam
// lá e são importados daqui; a autorização/perexistência continua em `governanceCommand`.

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

