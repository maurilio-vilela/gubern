// `gubern ceo ...`: a extração AUTO-40 move o handler de `cli-governance.ts` para
// `src/commands/` sem reescrever — os auxiliares compartilhados de governança continuam
// lá e são importados daqui; autorização e sondas continuam em `governanceCommand`.
import { CeoConversations } from '../ceo-conversation.js';
import { getTaskPlan } from '../task-scheduler.js';
import {
  assertWorkspace, jsonOutput, onlyOptions, owner, readProjectFile, single,
  type GovernanceArgs, type GovernanceContext,
} from '../cli-governance.js';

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
