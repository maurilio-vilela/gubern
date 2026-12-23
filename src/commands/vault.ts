// `gubern vault ...`: a extração AUTO-40 move o handler de `cli-governance.ts` para
// `src/commands/` sem reescrever — os auxiliares compartilhados de governança continuam
// lá e são importados daqui; autorização e sondas continuam em `governanceCommand`.
import { FileSecretVault, VAULT_KEY_ENV, createVaultKey } from '../file-secret-vault.js';
import type { AuthorityDomain } from '../authorization-gateway.js';
import {
  DOMAINS, assertWorkspace, jsonOutput, onlyOptions, owner, single,
  type GovernanceArgs, type GovernanceContext,
} from '../cli-governance.js';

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
