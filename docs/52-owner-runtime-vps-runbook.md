# 52 — Runbook do VPS para perfis de assinatura do dono (GUB-008)

- **Estado:** runbook de preparação, **não executado**. Cada passo com efeito no VPS exige
  aprovação L4 do operador para o host exato. Nenhum comando aqui foi rodado por agente.
- **Depende de:** [docs/51](51-owner-subscription-runtime.md), [ADR-0039](adr/ADR-0039-owner-subscription-runtime.md),
  `config/owner-runtime-profiles.example.yaml`, `config/owner-runtime-home/`.

## 1. Princípios

- Um **usuário Unix por runtime** (`gubern-claude`, `gubern-agy`), sem sudo, sem login por senha,
  com `HOME` em modo `0700`. O processo do control plane do GUBERN roda com **outro** usuário e
  não tem permissão de leitura nesses `HOME`.
- O **login é feito pelo dono**, por SSH, como o usuário dedicado. O GUBERN nunca executa login,
  nunca lê o armazenamento de credencial e nunca copia o `HOME` para outro lugar (backup incluso).
- O worker de cada runtime roda **como o usuário dedicado** (serviço systemd com `User=`), então o
  sandbox e o firewall por UID se aplicam a ele.

## 2. Preparação (operador, com aprovação L4)

1. Criar os usuários de sistema dedicados, sem shell interativo além do necessário para o login
   inicial, e `HOME` `0700`.
2. Instalar os binários oficiais sob `/usr/local/bin` na versão fixada no manifesto
   (`verified_version`) e desligar a atualização automática; atualizar é uma mudança aprovada que
   repete a verificação de `--help` (`docs/50`).
3. Copiar os arquivos versionados de `config/owner-runtime-home/<runtime>/` para o `HOME` do
   usuário (ver §4). Esses arquivos não contêm segredo.
4. Disco cifrado, SSH só por chave, sem `AllowAgentForwarding`, sem chaves do dono no VPS.

## 3. Login do dono

Como o usuário dedicado, numa sessão SSH do próprio dono:

- Claude Code: `claude auth login --claudeai` (assinatura; **não** `--console`, **não**
  `setup-token`). Conferir com `claude auth status --json`.
- Antigravity: `agy login --no-browser` (cola-se o código de autorização). Conferir com
  `agy login --status` (código de saída 0 quando autenticado).

O GUBERN só consome o resultado do comando de status como booleano (autenticado ou não), sem
gravar a saída.

## 4. `HOME` mínimo versionado

- Claude Code: `config/owner-runtime-home/claude-code/settings.json` vai para
  `~/.claude/settings.json` do usuário dedicado. A execução usa `--setting-sources user` para que
  configurações de projeto ou locais do worktree não sejam carregadas, `--strict-mcp-config` sem
  servidores e `--disable-slash-commands`. `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` vem do
  manifesto.
- Antigravity: sem arquivo versionado nesta fatia (chaves de `settings.json` do `agy` ainda não
  verificadas); a execução usa `--mode plan` e `--sandbox` do manifesto.
- O plano de montagem (`src/owner-runtime-home.ts`) define o que o sandbox monta: o `HOME` do
  usuário em `/home/<usuario>` com leitura e escrita (a renovação do login escreve ali), o
  worktree da tarefa em `/workspace`, e nada mais do `HOME` real de outros usuários.

## 5. Rede

- Firewall por UID (nftables, cadeia `output` com `meta skuid`) liberando só os `egress_hosts`
  do perfil na porta 443, resolvidos por um resolvedor controlado, e negando o resto, inclusive
  faixas privadas, loopback de outros serviços e metadata. Alternativa: proxy CONNECT local que
  aplica `EgressPolicyEvaluator.evaluateConnect` com a política gerada por
  `ownerProfileConnectPolicy`.
- O sandbox do perfil de dono deixa de usar `--unshare-net` **somente** quando o firewall por
  UID estiver ativo e verificado; sem isso, a execução falha fechada.
  O runner (`owner_plan`, `docs/51` §12) não verifica as regras sozinho: o operador confirma o
  firewall antes de habilitar o worker e repete a confirmação a cada mudança de regra.

## 6. Operação

- Quota: `OwnerQuotaGate` aplica os tetos por janela declarados pelo operador (ex.: 5 h e
  semanal), concorrência e turnos automáticos; ao esgotar, pausa sem fallback. Antigravity pode
  alimentar o reset com `agy usage --json` quando o formato for verificado.
- Atualização de versão: parar o worker, atualizar, repetir a verificação de `--help`, ajustar
  `verified_version` por PR.

## 7. Incidente e revogação

1. Parar os serviços dos workers.
2. Como o usuário dedicado: `claude auth logout` / `agy logout`.
3. Na conta do fornecedor, revogar sessões e dispositivos.
4. Investigar com a auditoria do GUBERN (metadados apenas) e os logs do sistema.
5. Só religar após novo login do dono e revisão do incidente.
