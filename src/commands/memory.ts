// `gubern memory ...`: a extração AUTO-40 move o handler de `cli-governance.ts` para
// `src/commands/` sem reescrever — os auxiliares compartilhados de governança continuam
// lá e são importados daqui; autorização e sondas continuam em `governanceCommand`.
import { DurableAgentRoster } from '../agent-roster.js';
import { AgentMemory, SHARED_DEPARTMENT } from '../agent-memory.js';
import {
  ID, assertWorkspace, domainValue, jsonOutput, onlyOptions, owner, readProjectFile, single,
  type GovernanceArgs, type GovernanceContext,
} from '../cli-governance.js';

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
