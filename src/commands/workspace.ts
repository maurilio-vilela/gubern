import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { GubernError, assertStateInsideProjectReadOnly, ensureStateInsideProject, loadProject, loadWorkspaces, recordLocalEvent, workspaceStatus, resolveWorkspace, type CliIO, type Workspace } from '../cli-shared.js';
import { discoverWorkspace } from '../workspace-discovery.js';
import { retrieveWorkspaceContext, validateWorkspaceContextSelectionShape } from '../workspace-context.js';
import { inspectWorkspaceRepository } from '../worktree-manager.js';

export async function listWorkspaces(configArg: string | undefined, io: CliIO, output?: string): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  const rows: Array<{ id: string; status: string; authority_domain: string }> = [];
  for (const workspace of workspaces.filter((item) => item.enabled)) {
    rows.push({ id: workspace.id, status: await workspaceStatus(workspace, io.env), authority_domain: workspace.authority_domain });
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({ workspaces: rows, read_only: true }, null, 2) + '\n');
    return;
  }
  io.stdout('WORKSPACE      STATUS            AUTHORITY\n');
  for (const row of rows) {
    io.stdout(row.id.padEnd(14) + ' ' + row.status.padEnd(17) + ' ' + row.authority_domain + '\n');
  }
}

export async function validateWorkspace(workspaceId: string, configArg: string | undefined, io: CliIO, output?: string): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  const rootPath = await resolveWorkspace(workspace, io.env);
  const checks: Record<string, string> = { workspace: 'ok', root: 'ok' };
  if (workspace.kind === 'business_operations') {
    checks.git_repository = 'not-required';
    checks.default_branch = 'not-required';
    checks.state_ignore = 'not-required';
  } else {
    const inspection = await inspectWorkspaceRepository({
      workspace_root: rootPath,
      default_branch: workspace.default_branch,
      state_directory: project.stateDirectory,
    });
    if (!inspection.is_repository) {
      throw new GubernError('Validação falhou: a raiz do workspace ' + workspace.id + ' não está em um repositório Git.');
    }
    if (!inspection.branch_name_valid) {
      throw new GubernError('Validação falhou: default_branch do workspace ' + workspace.id + ' é inválido.');
    }
    if (!inspection.branch_exists) {
      throw new GubernError('Validação falhou: a branch base do workspace ' + workspace.id + ' não existe localmente como commit.');
    }
    if (inspection.state_inside_repository && !inspection.state_ignored) {
      throw new GubernError('Validação falhou: o state_dir fica dentro do repositório do workspace ' + workspace.id
        + ', mas o Git não o ignora; inclua .gubern/ no .gitignore antes de criar worktrees.');
    }
    checks.git_repository = 'ok';
    checks.default_branch = 'ok';
    checks.state_ignore = inspection.state_inside_repository ? 'ok' : 'not-required';
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({ workspace_id: workspace.id, checks, read_only: true }, null, 2) + '\n');
    return;
  }
  const labels: Record<string, string> = {
    workspace: 'workspace', root: 'root', git_repository: 'git repository',
    default_branch: 'default branch', state_ignore: 'state ignore',
  };
  io.stdout(Object.entries(checks).map(([key, value]) => labels[key] + ': ' + value).join('\n') + '\n');
  io.stdout('Validação somente leitura: nada foi gravado e nenhum comando de projeto foi executado.\n');
}

export async function inspectWorkspace(workspaceId: string, configArg: string | undefined, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');

  const rootPath = await resolveWorkspace(workspace, io.env);
  const manifest = await discoverWorkspace({
    id: workspace.id,
    displayName: workspace.display_name,
    kind: workspace.kind,
    authorityDomain: workspace.authority_domain,
    policy: workspace.policy,
    defaultBranch: workspace.default_branch,
    contextSources: workspace.context_sources,
    rootPath,
  });

  await ensureStateInsideProject(project);
  const discoveryDirectory = join(project.stateDirectory, 'discovery');
  await mkdir(discoveryDirectory, { recursive: true, mode: 0o700 });
  const stamp = manifest.generated_at.replace(/[:.]/g, '-');
  const filename = workspace.id + '-' + stamp + '-' + randomUUID().slice(0, 8) + '.json';
  const target = join(discoveryDirectory, filename);
  const temporary = join(discoveryDirectory, '.' + filename + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw new GubernError('Não foi possível salvar o manifesto de descoberta: ' + (error instanceof Error ? error.message : String(error)));
  }

  const manifestPath = relative(project.projectRoot, target).split(sep).join('/');
  io.stdout('Workspace: ' + workspace.display_name + ' (' + workspace.id + ')\n');
  io.stdout('Autoridade: ' + workspace.authority_domain + ' | Política: ' + workspace.policy + '\n');
  io.stdout('Tecnologias: ' + (manifest.technology_hints.join(', ') || 'não identificadas pelos manifests conhecidos') + '\n');
  io.stdout('Arquivos de contexto permitidos: ' + manifest.inventory.context_files + '\n');
  io.stdout('Diretórios analisados: ' + manifest.inventory.directories_scanned + ' | Links simbólicos ignorados: ' + manifest.inventory.skipped_symlinks + '\n');
  io.stdout('Arquivos sensíveis ignorados: ' + manifest.inventory.skipped_sensitive_files + ' | Arquivos grandes ignorados: ' + manifest.inventory.skipped_large_files + '\n');
  io.stdout('Inventário truncado: ' + (manifest.inventory.truncated ? 'sim' : 'não') + '\n');
  for (const file of manifest.context_files) {
    io.stdout('  ' + file.path + ' [' + file.category + ', ' + file.size_bytes + ' bytes]' + (file.title ? ' — ' + file.title : '') + '\n');
  }
  io.stdout('Manifesto: ' + manifestPath + '\n');
  io.stdout('Descoberta somente leitura: nenhum arquivo do workspace foi alterado; conteúdos não foram copiados para o manifesto.\n');
  await recordLocalEvent(project, {
    event_type: 'workspace.discovery.completed',
    workspace_id: workspace.id,
    payload: {
      context_file_count: manifest.inventory.context_files,
      directory_count: manifest.inventory.directories_scanned,
      skipped_sensitive_count: manifest.inventory.skipped_sensitive_files,
      inventory_truncated: manifest.inventory.truncated,
    },
  }, io);
}

export async function retrieveWorkspace(workspaceId: string, files: string[], configArg: string | undefined, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  const rootPath = await resolveWorkspace(workspace, io.env);
  // Shape validation before the full scan (Frente 96): count/duplicates/
  // relative-path/sensitive/extension need no inventory; membership and
  // the 64 KiB ceiling still do and stay in retrieveWorkspaceContext.
  validateWorkspaceContextSelectionShape(files);
  const manifest = await discoverWorkspace({
    id: workspace.id,
    displayName: workspace.display_name,
    kind: workspace.kind,
    authorityDomain: workspace.authority_domain,
    policy: workspace.policy,
    defaultBranch: workspace.default_branch,
    contextSources: workspace.context_sources,
    rootPath,
  });
  const bundle = await retrieveWorkspaceContext({
    workspaceId: workspace.id,
    displayName: workspace.display_name,
    policy: workspace.policy,
    rootPath,
    discoveredFiles: manifest.context_files,
    selectedPaths: files,
  });
  io.stdout(JSON.stringify(bundle, null, 2) + '\n');
  await recordLocalEvent(project, {
    event_type: 'workspace.context.retrieved',
    workspace_id: workspace.id,
    payload: {
      file_count: bundle.files.length,
      total_bytes: bundle.total_bytes,
      redaction_count: bundle.files.reduce((total, file) => total + file.redactions, 0),
    },
  }, io);
  io.stderr('Contexto local recuperado. Conteúdo não foi persistido, enviado a modelos ou usado para executar ações.\n');
}
