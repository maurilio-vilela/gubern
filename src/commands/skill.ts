import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { GubernError, assertStateInsideProjectReadOnly, jsonOutputOption, loadProject, loadWorkspaces, option, recordLocalEvent, resolveWorkspace, type CliIO, type ParsedArgs, type Workspace } from '../cli-shared.js';
import { filterSkillEntries, loadSkillRegistry } from '../skill-registry.js';
import { computeSkillDigest } from '../skill-integrity.js';

export async function skillCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `skill list` é somente leitura (fatia local do GUB-011): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `filterSkillEntries` sobre as skills já
  // validadas por `loadSkillRegistry`, preservando a recusa de skill com
  // workspace não configurado. `verify` valida registry/workspace/árvore
  // antes de qualquer escrita: o estado só é preparado por
  // `recordLocalEvent`, depois do digest calculado (Frente 91).
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('skill list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'skill list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para skill list.');
    }
    await assertStateInsideProjectReadOnly(project);
    const workspaceIds = new Set((await loadWorkspaces(project)).map((workspace) => workspace.id));
    if (workspaceId !== undefined && !workspaceIds.has(workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
    const allSkills = await loadSkillRegistry(project.stateDirectory);
    const unknownWorkspace = allSkills.find((skill) => !workspaceIds.has(skill.workspace_id));
    if (unknownWorkspace) throw new GubernError('Skill ' + unknownWorkspace.name + ' referencia workspace não configurado: ' + unknownWorkspace.workspace_id + '.');
    const skills = filterSkillEntries(allSkills, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        skills: skills.map((skill) => ({
          name: skill.name, workspace_id: skill.workspace_id, status: skill.status,
          risk: skill.risk, scripts: skill.scripts ? true : false,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (skills.length === 0) {
      io.stdout(workspaceId !== undefined && allSkills.length > 0
        ? 'Nenhuma skill corresponde ao filtro.\n'
        : 'Nenhuma skill registrada. Configure .gubern/skills.yaml após revisar origem, pin, checksum e licença.\n');
      return;
    }
    io.stdout('SKILL                  WORKSPACE       STATUS      RISK     SCRIPTS\n');
    for (const skill of skills) {
      io.stdout(skill.name.padEnd(23) + ' ' + skill.workspace_id.padEnd(15) + ' '
        + skill.status.padEnd(11) + ' ' + skill.risk.padEnd(8) + (skill.scripts ? 'yes' : 'no') + '\n');
    }
    io.stdout('Listagem exibe metadados; não instala, carrega ou executa skills.\n');
    return;
  }

  // `skill validate` é somente leitura (fatia local do GUB-011): valida
  // aridade e opções antes de ler, usa a assertiva somente leitura sem
  // criar estado e preserva a recusa de skill com workspace não
  // configurado e a saída existente. Em projeto vazio, `loadSkillRegistry`
  // retorna vazio sem estado (precedente de `skill list`) e o registry é
  // validado com 0 entradas; estado existente sem `skills.yaml` continua
  // falhando fechado sem criar artefato. `verify` segue a mesma ordem:
  // nenhuma escrita antes da validação e do digest (Frente 91).
  if (operation === 'validate') {
    if (args.positionals.length !== 1) {
      throw new GubernError('Uso inválido. Execute gubern skill list, skill validate ou skill verify <workspace> <name>.');
    }
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('skill validate aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'skill validate');
    await assertStateInsideProjectReadOnly(project);
    const skills = await loadSkillRegistry(project.stateDirectory);
    const workspaceIds = new Set((await loadWorkspaces(project)).map((workspace) => workspace.id));
    const unknownWorkspace = skills.find((skill) => !workspaceIds.has(skill.workspace_id));
    if (unknownWorkspace) throw new GubernError('Skill ' + unknownWorkspace.name + ' referencia workspace não configurado: ' + unknownWorkspace.workspace_id + '.');
    if (output === 'json') {
      io.stdout(JSON.stringify({ entries: skills.length, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Registry de skills válido: ' + skills.length + ' entrada(s). Nenhuma skill foi instalada ou executada.\n');
    return;
  }

  const verifying = operation === 'verify';
  if ((!['list', 'validate'].includes(operation ?? '') && !verifying)
    || args.positionals.length !== (verifying ? 3 : 1)
    || args.options.size > (args.options.has('config') ? 1 : 0)) {
    throw new GubernError('Uso inválido. Execute gubern skill list, skill validate ou skill verify <workspace> <name>.');
  }
  // Sem preparação de estado aqui (Frente 91): registry ausente, skill não
  // registrada, workspace desabilitado e erros de árvore falham fechados
  // sem criar `.gubern/`. No caminho válido (confere ou diverge), o evento
  // `skill.integrity.checked` prepara o estado via `recordLocalEvent`.
  const skills = await loadSkillRegistry(project.stateDirectory);
  const workspaceIds = new Set((await loadWorkspaces(project)).map((workspace) => workspace.id));
  const unknownWorkspace = skills.find((skill) => !workspaceIds.has(skill.workspace_id));
  if (unknownWorkspace) throw new GubernError('Skill ' + unknownWorkspace.name + ' referencia workspace não configurado: ' + unknownWorkspace.workspace_id + '.');
  if (verifying) {
    const workspaceId = args.positionals[1]!;
    const name = args.positionals[2]!;
    const skill = skills.find((item) => item.workspace_id === workspaceId && item.name === name);
    if (!skill) throw new GubernError('Skill não registrada para o workspace solicitado.');
    const workspaces = await loadWorkspaces(project);
    const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
    if (!workspace) throw new GubernError('Workspace não habilitado para verificação de skills: ' + workspaceId + '.');
    const workspaceRoot = await realpath(await resolveWorkspace(workspace, io.env));
    let directory = workspaceRoot;
    for (const part of ['.agents', 'skills', skill.name]) {
      directory = join(directory, part);
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) {
        throw new GubernError('Caminho da skill deve ser um diretório real, sem symlinks.');
      }
    }
    const digest = await computeSkillDigest(directory);
    const matches = digest.sha256 === skill.sha256;
    await recordLocalEvent(project, {
      event_type: 'skill.integrity.checked',
      workspace_id: workspaceId,
      correlation_id: skill.name,
      payload: {
        skill_name: skill.name,
        declared_sha256: skill.sha256,
        computed_sha256: digest.sha256,
        matches,
        file_count: digest.file_count,
        total_bytes: digest.total_bytes,
      },
    }, io);
    io.stdout('Skill ' + skill.name + ' | SHA-256 ' + (matches ? 'confere' : 'divergente')
      + ' | arquivos ' + digest.file_count + ' | bytes ' + digest.total_bytes + '\n');
    io.stdout('Declarado: ' + skill.sha256 + '\nCalculado: ' + digest.sha256 + '\n');
    if (!matches) throw new GubernError('Conteúdo instalado não corresponde ao checksum declarado.');
    return;
  }
  if (skills.length === 0) {
    io.stdout('Nenhuma skill registrada. Configure .gubern/skills.yaml após revisar origem, pin, checksum e licença.\n');
    return;
  }
  io.stdout('SKILL                  WORKSPACE       STATUS      RISK     SCRIPTS\n');
  for (const skill of skills) {
    io.stdout(skill.name.padEnd(23) + ' ' + skill.workspace_id.padEnd(15) + ' '
      + skill.status.padEnd(11) + ' ' + skill.risk.padEnd(8) + (skill.scripts ? 'yes' : 'no') + '\n');
  }
  io.stdout('Listagem exibe metadados; não instala, carrega ou executa skills.\n');
}
