# 52 — Runbook do VPS para perfis de assinatura do dono (GUB-008)

- **Estado:** **executado uma vez** no VPS `firmvs` em 2026-12-16 (só o perfil Claude Code),
  com aprovação L4 do dono para as ações exatas da §8. Antigravity não foi preparado. Cada novo
  host ou mudança continua exigindo aprovação própria.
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
2. Instalar o binário oficial como o usuário dedicado (o instalador nativo do Claude Code usa
   `~/.local/bin/claude`, aceito pelo manifesto) e conferir a versão contra `verified_version`; a
   atualização automática fica desligada por `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
   Atualizar é uma mudança aprovada que repete a verificação de `--help` (`docs/50`).
   Em Ubuntu 24.04, instalar `bubblewrap` e um perfil AppArmor próprio que libere `userns` só para
   `/usr/bin/bwrap` (`kernel.apparmor_restrict_unprivileged_userns=1` bloqueia o sandbox sem isso).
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

## 8. Registro da execução no `firmvs` (2026-12-16)

Levantamento só de leitura antes de qualquer mudança: Ubuntu 24.04.5, acesso root, Docker Swarm
em produção (CRM, MCP e outros serviços), ufw e fail2ban ativos, Node do sistema v18, sem `bwrap`
e com `apparmor_restrict_unprivileged_userns=1`. Regra do dono: nada existente seria alterado,
reiniciado ou removido.

Ações aplicadas (todas aditivas, aprovadas pelo dono para estes itens exatos):

1. `apt-get install --no-upgrade bubblewrap` com needrestart só listando: 1 pacote novo, 0
   atualizados.
2. Usuário de sistema `gubern-claude` (UID 997), senha bloqueada, sem grupos extras, `HOME` `0700`.
3. Perfil AppArmor novo `/etc/apparmor.d/gubern-bwrap` (`userns` só para `/usr/bin/bwrap`).
4. Tabela nftables nova `inet gubern_egress` (`/etc/gubern/egress.nft`), carregada pelo serviço
   novo `gubern-egress.service`: para o UID 997 libera DNS em `127.0.0.53` e TCP 443 para
   endereços públicos e descarta o resto (loopback, redes privadas, link-local, multicast,
   CGNAT). `/etc/nftables.conf`, ufw e Docker não foram tocados.
5. Claude Code 2.1.348 pelo instalador oficial, como o usuário dedicado; Node 22.24.0 oficial em
   `~/.local/opt` (checksum `SHASUMS256` conferido); `settings.json` versionado em
   `~/.claude/settings.json` (`0600`); build do GUBERN em `~/gubern`.

Verificações:

- Firewall, como o usuário dedicado e também dentro do sandbox no modo dono: `api.anthropic.com`
  (443) alcançável; HTTP 80, Ollama (`127.0.0.1:11434`), glances e o próprio VPS bloqueados. Root
  sem restrição; serviços do Swarm em 1/1 depois das mudanças.
- Login feito pelo dono (`claude auth login --claudeai`); `auth status --json` lido só nos campos
  `loggedIn: true`, `authMethod: claude.ai`, `subscriptionType: max`.
- `node scripts/owner-runtime-proof.mjs config/owner-runtime-profiles.example.yaml
  claude-owner-subscription gubern`, como `gubern-claude`: manifesto validado, firewall detectado
  pelo próprio script (conexão a loopback expira), `ownerRuntimeExecutionPlan` e
  `runSandboxedCommand` com `owner_plan`. Resultado: `status: completed`, `exit_code: 0`, cerca de
  2,2 s, 2 turnos, resposta igual à primeira linha do arquivo. `total_cost_usd` informado pelo CLI
  é estimativa; o uso foi contra a assinatura.
- Achado da execução real: `-p` com `--output-format stream-json` exige `--verbose`; o manifesto
  de exemplo foi corrigido e o validador passou a recusar a combinação.

Para desfazer: `systemctl disable --now gubern-egress`, remover a unit e `/etc/gubern`,
`apparmor_parser -R /etc/apparmor.d/gubern-bwrap` e remover o arquivo, `userdel -r gubern-claude`
(apaga também o login), `apt-get remove bubblewrap`.

## 9. Fatia 8 — acréscimos para a prova de ponta a ponta (executados em 2026-12-16)

Todos aditivos e restritos à pegada do GUBERN; nada existente é alterado:

1. `/opt/gubern/node` (cópia do Node 22.24.0 já verificado) e `/opt/gubern/app` (build do GUBERN,
   scripts e worker), de root, sem escrita para outros.
2. `/usr/local/bin/gubern-claude-worker` (worker v2, `docs/51` §15), arquivo novo.
3. `/etc/gubern/owner-runtime-profiles.yaml` (só o perfil Claude Code, com
   `HTTPS_PROXY=http://127.0.0.1:18443`).
4. Usuário de sistema `gubern-egress` (sem login, sem `HOME`) e serviço
   `gubern-egress-proxy.service` com `scripts/egress-proxy.mjs` em `127.0.0.1:18443`, endurecido
   por systemd (`ProtectSystem=strict`, `ProtectHome`, `NoNewPrivileges`, sem capabilities).
5. Tabela `inet gubern_egress` reescrita só para os dois UIDs do GUBERN: `gubern-claude` passa a
   alcançar apenas o proxy em loopback (nem DNS nem internet direta); `gubern-egress` recebe a
   regra pública anterior (DNS local e TCP 443 para endereços públicos).
6. `/srv/gubern-owner` (projeto GUBERN do usuário dedicado, `0700`) com um repositório de teste
   e um workspace `gubern` de `authority_domain: gubern_owner`.

Execução (aprovada pelo dono): itens 1–6 aplicados; serviços do Swarm inalterados. Achados:
- o host não tem rota IPv6 e `api.anthropic.com` resolve primeiro para IPv6: o proxy passou a tentar
  os endereços já verificados em ordem (sem nova resolução);
- depois de um crash do processo do GUBERN o lock do runner fica residual; o retry falha fechado
  até o operador confirmar que não há processos e remover o lock (`docs/23`, `docs/35`).
Prova e checklist: [docs/53](53-owner-runtime-phase-proof.md). Para desfazer a Fatia 8:
`systemctl disable --now gubern-egress-proxy`, remover a unit, restaurar a regra anterior em
`/etc/gubern/egress.nft` e `systemctl restart gubern-egress`, `userdel gubern-egress`, remover
`/opt/gubern`, `/usr/local/bin/gubern-claude-worker`, `/etc/gubern/owner-runtime-profiles.yaml` e
`/srv/gubern-owner`.
