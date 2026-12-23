// `gubern delegation ...`: a extração AUTO-40 move o handler de `cli-governance.ts` para
// `src/commands/` sem reescrever — os auxiliares compartilhados de governança continuam
// lá e são importados daqui; autorização e sondas continuam em `governanceCommand`.
import { DelegationProposals, type Proposal } from '../delegation-proposals.js';
import { DelegationAutoDispatcher } from '../delegation-auto-dispatch.js';
import {
  TASK_ID, assertWorkspace, jsonOutput, onlyOptions, owner, single,
  type GovernanceArgs, type GovernanceContext,
} from '../cli-governance.js';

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
      ...(ctx.ownerQuota ? { quotaGate: ctx.ownerQuota.gate, quotaProfileId: ctx.ownerQuota.profileId } : {}),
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
