// `gubern agent ...`: a extração AUTO-40 move o handler de `cli-governance.ts` para
// `src/commands/` sem reescrever — os auxiliares compartilhados de governança continuam
// lá e são importados daqui; autorização e sondas continuam em `governanceCommand`.
import { DurableAgentRoster, type AgentProfile } from '../agent-roster.js';
import { AgentAssignments } from '../agent-assignment.js';
import {
  AGENT_KEYS, assertWorkspace, jsonOutput, onlyOptions, owner, pick, readDefinitionFile, single,
  type GovernanceArgs, type GovernanceContext,
} from '../cli-governance.js';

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
