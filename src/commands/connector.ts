import { loadConnectorRegistry } from '../connector-registry.js';
import {
  GubernError, assertStateInsideProjectReadOnly, jsonOutputOption, loadProject, loadWorkspaces, option,
  type CliIO, type ParsedArgs,
} from '../cli-shared.js';

// `connector list|validate` (GUB-017, Frente 93) são leitores do catálogo
// local: conjunto fechado `--config`/`--output` validado antes de ler e
// assertiva somente leitura — antes, o caminho válido chamava
// `ensureStateInsideProject` e criava `.gubern/` em projeto fresco antes
// de o loader falhar por catálogo ausente. `--output json` projeta os
// mesmos valores do texto padrão, sem segunda leitura; o texto permanece
// byte-idêntico nos caminhos íntegros (catálogo presente, vazio ou não).
export async function connectorCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];
  if (!['list', 'validate'].includes(operation ?? '') || args.positionals.length !== 1) {
    throw new GubernError('Uso inválido. Execute gubern connector list ou connector validate.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('connector ' + operation + ' aceita somente --config e --output json.');
  }
  const output = jsonOutputOption(args, 'connector ' + operation);
  await assertStateInsideProjectReadOnly(project);
  const connectors = await loadConnectorRegistry(project.stateDirectory);
  const workspaces = await loadWorkspaces(project);
  for (const connector of connectors) {
    const workspace = workspaces.find((item) => item.id === connector.workspace_id && item.enabled);
    if (!workspace) throw new GubernError('Conector ' + connector.id + ' referencia workspace inexistente ou desabilitado.');
    if (workspace.authority_domain !== connector.authority_domain) {
      throw new GubernError('Domínio de autoridade do conector ' + connector.id + ' diverge do workspace configurado.');
    }
  }
  if (operation === 'validate') {
    if (output === 'json') {
      io.stdout(JSON.stringify({ entries: connectors.length, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Catálogo local de conectores válido: ' + connectors.length + ' definição(ões) proposta(s). Nenhuma conexão, autenticação ou grant foi testado.\n');
    return;
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      connectors: connectors.map((connector) => ({
        id: connector.id,
        workspace_id: connector.workspace_id,
        interface: connector.interface,
        authority_domain: connector.authority_domain,
        risk_level: connector.risk_level,
        status: connector.status,
      })),
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  if (connectors.length === 0) {
    io.stdout('Nenhum conector catalogado. Edite .gubern/connectors.yaml após validar o contrato do sistema de destino.\n');
    return;
  }
  io.stdout('ID                 WORKSPACE       INTERFACE  AUTHORITY          RISK  STATUS\n');
  for (const connector of connectors) {
    io.stdout(connector.id.padEnd(19) + ' ' + connector.workspace_id.padEnd(15) + ' '
      + connector.interface.padEnd(10) + ' ' + connector.authority_domain.padEnd(18) + ' '
      + connector.risk_level.padEnd(5) + ' ' + connector.status + '\n');
  }
  io.stdout('Ações declaradas são metadados; catálogo não concede grants nem indica conexão disponível.\n');
}
