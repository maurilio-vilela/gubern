import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GubernError, ensureStateInsideProject, type CliIO, type ProjectConfig } from '../cli-shared.js';
import { doctor } from '../commands/doctor.js';
import { syncDirectory } from '../durable-fs.js';

export async function initialize(directory: string, io: CliIO): Promise<void> {
  const root = resolve(directory);
  await mkdir(root, { recursive: true });
  const configPath = join(root, 'gubern.yaml');
  const registryPath = join(root, 'config', 'workspaces.yaml');
  const stateDir = join(root, '.gubern');
  const configText = 'version: 1\nworkspace_registry: config/workspaces.yaml\nstate_dir: .gubern\ndefault_workspace: null\n';
  try { await writeFile(configPath, configText, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new GubernError('Já existe gubern.yaml; configuração não foi sobrescrita.');
    throw error;
  }
  await mkdir(join(root, 'config'), { recursive: true });
  try { await writeFile(registryPath, 'version: 1\nplatform: gubern\nworkspaces: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const project: ProjectConfig = { projectRoot: root, workspaceRegistryPath: registryPath, stateDirectory: stateDir };
  await ensureStateInsideProject(project);
  await mkdir(join(stateDir, 'plans'), { recursive: true, mode: 0o700 });
  const runnerProfilesPath = join(stateDir, 'runner-profiles.yaml');
  try { await writeFile(runnerProfilesPath, 'version: 1\nprofiles: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const gatesPath = join(stateDir, 'gates.yaml');
  try { await writeFile(gatesPath, 'version: 1\ngates: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const reviewersPath = join(stateDir, 'reviewers.yaml');
  try { await writeFile(reviewersPath, 'version: 1\nreviewers: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const skillsPath = join(stateDir, 'skills.yaml');
  try { await writeFile(skillsPath, 'version: 1\nskills: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const connectorsPath = join(stateDir, 'connectors.yaml');
  try { await writeFile(connectorsPath, 'version: 1\nconnectors: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const bridgeAccessPath = join(stateDir, 'bridge-access.yaml');
  try { await writeFile(bridgeAccessPath, 'version: 1\ngrants: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const routingPath = join(root, 'config', 'model-routing.yaml');
  const routingText = [
    'version: 1', '# Logical profiles only. Add opaque candidate references only after provider verification.',
    'routes:', '  architecture-planning:', '    capability: high_reasoning', '    candidates: []',
    '    require_independent_review: true', '  complex-engineering:', '    capability: coding_and_tool_use',
    '    candidates: []', '    require_independent_review: true', '  routine-engineering:',
    '    capability: coding_and_tool_use', '    candidates: []', '  tests-and-documentation:',
    '    capability: coding_and_validation', '    candidates: []', '  independent-review:',
    '    capability: code_review_and_security_analysis', '    candidates: []',
    '    require_different_runtime_or_model: true', 'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled', '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data', '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials', '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason', '',
  ].join('\n');
  try { await writeFile(routingPath, routingText, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  await syncDirectory(join(stateDir, 'plans'));
  await syncDirectory(stateDir);
  await syncDirectory(join(root, 'config'));
  await syncDirectory(root);
  io.stdout('GUBERN inicializado em ' + root + '\n');
  io.stdout('Configuração: gubern.yaml\nEstado local: .gubern/\n');
  io.stdout('Configure os caminhos GUBERN_WORKSPACE_* e execute gubern doctor.\n');
}
