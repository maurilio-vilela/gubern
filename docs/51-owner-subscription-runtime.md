# 51 — Runtime por assinatura do dono no VPS (GUB-008, redesenho)

- **Estado:** desenho aprovado pelo operador em 2026-12-16. Fatias 2 e 3 implementadas (seções
  10–11): modo CONNECT, manifesto de perfil, HOME mínimo, plano de execução e controle de quota;
  sem VPS, login ou execução. Substitui a
  recomendação de `docs/50` §4 (chave de API da Console como primeiro provider). A classe B
  continua bloqueada até as condições da seção 8.
- **ADR:** [ADR-0039](adr/ADR-0039-owner-subscription-runtime.md)
- **Depende de:** [docs/02](02-runtime-adapters.md), [docs/22](22-runtime-adapter-protocol.md),
  [docs/49](49-provider-worker-egress-design.md), [docs/50](50-provider-compatibility-spike.md),
  [ADR-0004](adr/ADR-0004-runtime-and-credential-boundaries.md).

## 1. Decisão do operador

O GUBERN foi concebido para orquestrar Claude Code, Antigravity e OpenCode **dentro dos
limites das assinaturas** do dono, não por cobrança por token. A chave de API da Console
(`anthropic-api-service`) deixa de ser o primeiro provider e fica como perfil opcional, só
com aprovação explícita. O primeiro provider da classe B passa a ser o **Claude Code oficial,
autenticado pela assinatura do próprio dono, rodando no VPS do dono**.

## 2. Modelo (padrão do mission-control)

O mission-control já opera assim na máquina local: um runner chama o `claude` oficial, que
usa a autenticação feita pelo próprio dono; a aplicação nunca toca a credencial; persona por
`--append-system-prompt`; trava anti-loop por teto de turnos automáticos sem humano. O GUBERN
leva o mesmo padrão ao VPS:

1. **Usuário Unix dedicado** no VPS (ex.: `gubern-claude`), com `HOME` próprio, sem shell
   interativo para outros usuários e sem agent forwarding de SSH.
2. **Login feito pelo dono, uma vez, via SSH**, como esse usuário: `claude auth login --claudeai`
   (opção verificada no `--help` da 2.1.348). A credencial fica no armazenamento do próprio CLI
   nesse `HOME`; o CLI cuida da renovação.
3. **O GUBERN nunca lê, copia, persiste, registra ou transmite a credencial.** Ele só executa o
   binário oficial, sem modificação, como esse usuário, e lê de `claude auth status --json`
   apenas campos allowlisted de estado (logado ou não, tipo de autenticação). A saída inteira é
   tratada como sensível e não é gravada.
4. **Revogação:** `claude auth logout` executado pelo dono, mais a revogação de sessões na
   conta. O runbook fica na fatia de implementação.

`claude setup-token` **não** é o padrão: gera um token de longa duração que teria de viver no
ambiente ou no vault do GUBERN, o que coloca a credencial da assinatura sob custódia do
orquestrador. Só pode ser reconsiderado com ADR própria.

## 3. Regras de uso (termos e ADR-0004)

- **Dono único:** a assinatura é do operador e usada só para o trabalho dele, nos workspaces
  de autoridade `gubern_owner`. Nenhum tenant, cliente ou usuário final do Dialogix/FIRMVS
  dispara execução nesse perfil, direta ou indiretamente.
- **Sem pool, rotação ou compartilhamento** de contas; sem expor o CLI como endpoint de modelo,
  gateway ou proxy para outras aplicações (`docs/02`).
- **Limite atingido = pausa:** a tarefa volta à fila com motivo explícito. Não há fallback
  automático para chave de API, outra conta ou outro provider sem aprovação humana.
- **Teto de turnos automáticos** entre agentes sem humano (o mission-control usa 6), além dos
  limites de tempo e processo do runner.
- Os limites de uso são compartilhados com o uso interativo do dono; o scheduler precisa
  respeitar isso (prioridade e concorrência baixas por padrão).

## 4. Execução do CLI

- Modo não interativo: `-p`, `--output-format json|stream-json`, `--append-system-prompt`,
  `--permission-mode`, `--allowedTools`/`--disallowedTools`, `--mcp-config` e
  `--strict-mcp-config`, `--no-session-persistence` (todos no `--help` da 2.1.348).
- **`--bare` não serve aqui:** ele ignora OAuth e só aceita chave de API. Sem `--bare`, o CLI
  carrega hooks, plugins, skills e `CLAUDE.md` do ambiente. Por isso o `HOME` do usuário
  dedicado é mínimo e versionado pelo GUBERN (settings sem plugins, sem hooks externos, MCP só
  por `--mcp-config` estrito), e o worktree da tarefa é a única pasta de projeto adicionada.
- Permissões: negar por padrão o que pediria aprovação; allowlist de ferramentas por perfil;
  nunca `--dangerously-skip-permissions` nem `bypassPermissions` fora de sandbox sem rede.
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` em toda execução.

## 5. Sandbox e egress

- O runner Bubblewrap continua sendo o contêiner. Novidade: o `HOME` do usuário dedicado é
  montado com leitura e escrita (necessária para a renovação do login) **pelo bwrap**, sem que
  o processo GUBERN leia o conteúdo.
- Como o CLI fala TLS de ponta a ponta com a Anthropic, **não há injeção de credencial**. O
  controle de egress passa a ser por **host**, não por caminho:
  - opção A: proxy `HTTPS_PROXY` em modo CONNECT com allowlist de `host:443`;
  - opção B: firewall por UID (nftables) liberando só os hosts permitidos, o que também serve a
    runtimes sem suporte documentado a proxy, como o Antigravity.
- Allowlist inicial a confirmar na execução real: `api.anthropic.com` e os hosts de renovação
  OAuth da documentação de rede (`platform.claude.com`, `claude.ai`); todo o resto negado.
- O avaliador de ADR-0038 precisa de um **modo CONNECT** (decide só host e porta e dispensa as
  regras de caminho e cabeçalho, que o proxy não enxerga). É a primeira fatia de código.

## 6. Custo e consumo

Não há custo por chamada: o teto é a quota da assinatura. O GUBERN registra o `usage` (tokens)
do JSON de cada execução como métrica operacional, nunca como fatura. O "custo verificável" de
`docs/49` §5, para este perfil, passa a ser **consumo de quota e número de execuções** por
tarefa, com teto de turnos e de tempo. A forma oficial de consultar a quota restante pelo CLI
ainda precisa ser verificada na versão instalada.

## 7. Outros runtimes no mesmo perfil

O padrão é genérico: **um perfil de dono por runtime**, cada um com usuário Unix próprio (um
VPS comprometido não entrega as três contas de uma vez pelo mesmo `HOME`) e um manifesto
verificado na versão instalada com: comando de login do dono, comando de status, fonte de
quota, hosts de egress, flags não interativas e restrições dos termos. O scheduler trata a
quota de cada runtime como recurso escasso e pausa ao esgotá-la.

- **Antigravity:** os termos permitem o harness oficial sem modificação em modo headless e
  ACP e proíbem pool de direitos e uso dos tokens OAuth fora do runtime oficial; o perfil de
  dono único se aplica. O bloqueio de `docs/50` (proxy não documentado) cai com a opção B da
  seção 5. `agy usage --json` dá a quota.
- **OpenCode:** não usa a assinatura da Anthropic (OAuth de assinatura em harness de
  terceiros não é permitido pelos termos da Anthropic); fica com providers próprios ou chave
  de API, com aprovação separada.

## 8. Riscos residuais (reduzidos, não zerados)

- **Termos:** a documentação descreve o uso automatizado da assinatura por scripts do próprio
  assinante (CI com `setup-token`), mas não trata explicitamente de um orquestrador em VPS. O
  risco aceito pelo operador é o de a Anthropic ou o Google restringirem esse uso; o perfil se
  mantém dentro do que está documentado (binário oficial, dono único, sem pool, sem proxy de
  modelo) e deve ser revisto a cada mudança de termos.
- **Comprometimento do VPS** equivale a acesso à conta do dono: usuário dedicado, disco
  cifrado, SSH só por chave, sem forwarding, logout e revogação como resposta a incidente.
- **Quota compartilhada** com o uso interativo: pode atrasar tarefas; nunca contornar.

## 9. Condições para desbloquear este perfil

1. VPS com usuário dedicado e login do dono feito por ele (`claude auth login --claudeai`).
2. Binário oficial instalado sob raiz permitida, versão fixada, atualização desligada.
3. Modo CONNECT do avaliador ou firewall por UID implementado e testado.
4. `HOME` mínimo versionado (settings, permissões, MCP) e montagem pelo bwrap.
5. Pausa por limite, teto de turnos e métrica de `usage` implementados.
6. Checklist de `docs/42` §6 preenchido com evidência real e aprovação L4 da execução.

## 10. Fatia 2 implementada (código local)

- `EgressPolicyEvaluator.evaluateConnect` (`src/egress-policy.ts`, `contracts/egress-policy.schema.json`
  `connect_*`): política `mode: connect`, default deny, hosts públicos exatos e únicos na porta
  443; a autoridade `host:porta` é validada antes de qualquer decisão (sem userinfo, colchetes,
  caminho ou espaço), com host normalizado para minúsculas e as mesmas recusas de IP literal,
  metadata e nomes internos. Auditoria compartilhada, com `method: CONNECT` e só o host.
- `parseOwnerRuntimeProfiles` e `ownerProfileConnectPolicy` (`src/owner-runtime-profile.ts`,
  `contracts/owner-runtime-profile.schema.json`, `config/owner-runtime-profiles.example.yaml`):
  - runtimes `claude-code` e `antigravity`; `credential_custody: cli_managed` obrigatório;
  - comandos de login, status e quota fixados aos verificados no `--help` instalado (`claude
    auth login --claudeai`, `claude auth status --json`; `agy login --no-browser`, `agy login
    --status`, `agy usage --json`); quota do Claude Code fica `null` até ser verificada;
  - executável do runtime sob `/usr`, `/bin` ou `/sbin`, versão fixada;
  - um `unix_user` por perfil (nunca root) e um único `owner_id` no manifesto;
  - argumentos proibidos (bypass de permissões, `--bare`, `setup-token`, canais remotos,
    troca de conta, login/logout) e obrigatórios (modo print e `--output-format json|stream-json`);
  - nenhuma variável de credencial (`*TOKEN*`, `*API_KEY*`, `*SECRET*`…) nem valor com
    aparência de segredo; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` obrigatório no Claude Code;
  - concorrência 1–2, até 10 turnos automáticos, `on_quota_exhausted: pause`;
  - política CONNECT derivada só para workspaces do próprio perfil.
- O `config/providers.example.yaml` (modo `native_cli_login`) continua como catálogo genérico de
  contas; o manifesto de dono é o contrato executável deste perfil.

Próximas fatias: proxy/firewall por UID efetivo, `HOME` mínimo versionado e montagem pelo bwrap,
pausa por quota no scheduler, integração com a CLI (quando `src/cli.ts` estiver livre) e o
runbook do VPS.

## 11. Fatia 3 implementada (código local)

- `config/owner-runtime-home/claude-code/settings.json` + `validateClaudeOwnerSettings`
  (`src/owner-runtime-home.ts`): conjunto fechado de chaves conferidas na documentação oficial —
  `permissions.defaultMode: dontAsk`, `disableBypassPermissionsMode: disable`,
  `denyInsteadOfPrompting: true`, `disableAllHooks: true`, `enableAllProjectMcpServers: false`,
  `skipWebFetchPreflight: true`, `cleanupPeriodDays` 1–30 e `env` sem credencial, sem
  `CLAUDE_CONFIG_DIR`/`ANTHROPIC_BASE_URL` e com `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
  Hooks, plugins, marketplaces, `apiKeyHelper`, status line, `Bash` irrestrito e MCP são recusados.
- `ownerRuntimeExecutionPlan`: falha fechada sem firewall por UID verificado; monta só
  `/home/<unix_user>` (leitura/escrita, para a renovação do login) e o worktree em `/workspace`,
  sem sobreposição; acrescenta `--setting-sources user --strict-mcp-config
  --disable-slash-commands` (Claude Code) ou `--sandbox` (Antigravity).
- `OwnerQuotaGate` (`src/owner-runtime-quota.ts`): tetos por janela declarados pelo operador,
  concorrência e turnos automáticos do perfil, zerados por intervenção humana; quota esgotada
  pausa até o reset informado (nunca encurtado) ou até `resume` do operador; nenhum fallback.
- Runbook do VPS: [docs/52](52-owner-runtime-vps-runbook.md) (não executado).

Pendente: integração com o scheduler/CLI quando a Trilha A liberar `src/task-scheduler.ts`/`src/cli.ts`;
detecção do sinal de quota esgotada de cada CLI, que exige verificação em execução real.

## 12. Fatia 4 implementada: modo dono no `sandbox-runner`

- `runSandboxedCommand` aceita `owner_plan` (um `OwnerRuntimeExecutionPlan`). Sem ele, nada muda:
  rede isolada e `HOME=/tmp`, como antes; o probe também não muda.
- Com ele, `buildOwnerSandboxArguments` reaproveita os argumentos padrão (namespaces de usuário,
  PID, IPC e UTS, `--cap-drop ALL`, `--clearenv`, sistema base somente leitura, `/tmp` em tmpfs,
  limites do `prlimit`) e só muda quatro pontos: retira `--unshare-net`, monta
  `/home/<unix_user>` em leitura/escrita, aponta `HOME` para ele, monta `/etc/resolv.conf` e
  `/etc/hosts` em somente leitura e injeta as variáveis do manifesto (sem sobrescrever `HOME`,
  `PATH`, `TMPDIR` ou `LANG`).
- Falha fechada se o processo não roda como o `unix_user` do plano, se o plano não declara o
  firewall por UID, se o argv do plano difere do perfil do runner, se o plano foi gerado para outro
  worktree ou se o `HOME` não é `/home/<unix_user>`.
- Como o `HOME` dedicado é montado inteiro, o `OwnerRuntimeExecutionHost` o audita antes de
  reservar quota (`src/credential-paths.ts`): a presença de `.ssh`, `.gnupg`, `.aws`,
  `.config/gcloud`, `.azure`, `.kube`, `.docker/config.json`, `.netrc`, `.pypirc`, `.npmrc`,
  `.git-credentials`, `.config/gh`, `.env`, perfis de navegador, keyrings ou `.password-store` (inclusive
  como link simbólico) recusa a execução; só o login do próprio runtime (`~/.claude/`) é esperado.
  Erro ao auditar também recusa. Os argumentos do `bwrap` são conferidos para nunca montarem um
  caminho de credencial, seu ancestral ou outro `HOME`. Lista adaptada do abacusai-bot (MIT, aviso em
  `THIRD_PARTY_NOTICES.md`).
- Verificado com `bwrap` real neste host: comando de teste dentro do sandbox enxergou o `HOME`
  dedicado, a variável do manifesto e o DNS. Nenhum CLI de fornecedor foi executado.
- Limite honesto: `firewall_verified` é uma declaração de quem monta o plano; o GUBERN não
  inspeciona as regras do nftables (exigiria privilégio). Sem o firewall de fato, o namespace tem
  a mesma rede do usuário dedicado.

## 13. Fatia 5: prova real no VPS

Primeira execução real do perfil `claude-owner-subscription`: GUBERN no VPS do dono, como o
usuário dedicado, Claude Code 2.1.348 com login da assinatura, sandbox no modo dono atrás do
firewall por UID, tarefa só de leitura concluída (registro completo em `docs/52` §8). Mudanças de
código decorrentes: o manifesto aceita o executável em `/home/<unix_user>/.local/bin/<binário>`
(local do instalador nativo, dentro do `HOME` já montado) e recusa `stream-json` sem `--verbose`;
`scripts/owner-runtime-proof.mjs` reproduz a prova e recusa rodar se o loopback for alcançável.

Continua pendente: ligar quota e plano ao scheduler e à CLI; filtro por nome de host (proxy
CONNECT), porque o firewall atual libera qualquer endereço público na porta 443; Antigravity.

## 14. Fatia 6: proxy CONNECT por nome de host

- `src/egress-proxy.ts` (`createEgressProxy`): servidor HTTP que só aceita `CONNECT`. Cada túnel é
  decidido pelo `EgressPolicyEvaluator.evaluateConnect` com a política de
  `ownerProfileConnectPolicy` (host exato do perfil, porta 443, default deny). Depois da decisão o
  nome é resolvido uma vez; se **qualquer** endereço não for público (loopback, privado, CGNAT,
  link-local/metadata, multicast, faixas de documentação, NAT64, 6to4) o túnel é recusado; senão a
  conexão vai para o endereço já verificado, sem segunda resolução (fecha o DNS rebinding apontado
  como risco residual na Fatia 1). Sem TLS terminado, sem leitura ou injeção de credencial.
- Auditoria congelada e só de metadados por túnel: `tunnel_opened`, `policy_denied`,
  `resolve_failed`, `non_public_address`, `upstream_failed`, `method_not_allowed`.
- `scripts/egress-proxy.mjs`: daemon que escuta só em `127.0.0.1`, imprime uma linha JSON por
  evento (para o journald) e encerra limpo em `SIGTERM`.
- Com o proxy, o firewall do usuário do runtime passa a liberar só a porta do proxy em loopback;
  o egress público fica com o usuário do proxy (`docs/52` §5).

## 15. Fatia 7: worker v2 sobre o Claude Code e host de dono no adapter

- `workers/gubern-claude-worker/gubern-claude-worker` (Python, só biblioteca padrão, mesmo padrão do
  `gubern-agent-bridge`, ADR-0033): valida o request `gubern.runtime.v2` de forma fail-closed,
  monta o prompt a partir de objetivo, restrições e critérios de aceite, grava `started` com fsync
  no journal cooperativo, executa a operação única `claude-run` (o CLI recebido depois de `--`,
  sem flags acrescentadas), grava o desfecho e emite `tool`, `usage` e `result`. No retry,
  reconcilia pelo journal: `completed` e `unknown` não repetem, `failed` repete uma vez. A chave é
  anunciada uma vez só, no desfecho. Stderr do CLI nunca é repassado.
- `usage`: `input_tokens` soma entrada, cache lido e cache criado; `output_tokens`;
  `runtime_seconds` inteiro; `estimated_cost` em USD é o `total_cost_usd` **estimado** pelo CLI —
  com login de assinatura não há cobrança por token, o consumo real é da quota.
- `ownerRuntimeExecutionPlan(..., worker)`: argv vira `[gubern-claude-worker, --protocol,
  gubern.runtime.v2, --, <claude>, ...]`; o worker precisa estar em raiz do sistema e ser o
  conhecido do runtime (Antigravity ainda não tem worker).
- `OwnerRuntimeExecutionHost` (`src/owner-runtime-host.ts`): `RuntimeExecutionHost` para o
  `SandboxedNdjsonRuntimeAdapter`. Exige firewall detectado (`detectUidFirewall`: conexão a
  loopback expira), confere que o perfil aprovado do runner é exatamente o argv do plano, reserva
  e libera a vaga no `OwnerQuotaGate` e roda com `owner_plan`. O adapter continua dono do
  protocolo, da sessão durável, do lock e da auditoria; `runCli` já aceita o adapter injetado, sem
  mudança em `src/cli.ts`.
- Pendente: sinal de quota esgotada do CLI (formato não verificado; hoje vira `failed`). Só será
  classificado depois de capturado numa execução real; nenhum formato de erro do fornecedor é presumido.

## 16. Fatia 8: tarefa real pelo `runtime run`

`scripts/owner-runtime-task.mjs`:
- `runner-profile` imprime o perfil de runner cujo argv é exatamente o do plano de dono com o
  worker (o host recusa qualquer divergência);
- `run` executa `gubern runtime run <task> --profile <runner>` pelo `runCli` real com o
  `SandboxedNdjsonRuntimeAdapter` usando o `OwnerRuntimeExecutionHost`, depois de recusar
  workspace fora de `authority_domain: gubern_owner` (ADR-0039). As janelas de quota vêm do
  operador; o estado da quota é durável entre processos com o `DurableOwnerQuotaGate` (§17).

O manifesto de exemplo passa a usar `--permission-mode acceptEdits` (o worker precisa editar o
worktree; com `denyInsteadOfPrompting` do `settings.json`, ferramentas fora disso são negadas, não
perguntadas) e `HTTPS_PROXY` para o proxy local da Fatia 6.

Executado em 2026-12-16: tarefa real concluída, interrupção, recuperação e retry reconciliado no
`firmvs` ([docs/53](53-owner-runtime-phase-proof.md)). As condições da §9 estão cumpridas para
este perfil, com as pendências listadas em `docs/53` §4.

## 17. Quota durável entre processos

- `DurableOwnerQuotaGate` (`src/durable-owner-quota.ts`) grava cada mudança da quota como evento
  `owner.quota.*` no Event Ledger (`started`, `finished`, `abandoned`, `exhausted`, `paused`,
  `resumed`, `human_turn`) com o instante do relógio da quota, e reconstrói o estado reaplicando os
  eventos no `OwnerQuotaGate` com o relógio posicionado em cada instante: as regras continuam num só
  lugar.
- Disputa entre processos: o lock do ledger ordena os inícios; um início só vale se o replay o aceita
  nessa ordem, e quem perde recebe a negação (o evento fica registrado como rejeição de auditoria).
- Pausa por quota esgotada, pausa do operador, tetos por janela e turnos automáticos valem para todos
  os processos; um sinal inválido (reset no passado, perfil desconhecido) é recusado antes de gravar.
- Execução que caiu sem registrar o fim é liberada por `recoverStale(maxAgeMs, actor)` (mínimo 1 min,
  acima da duração máxima do runner), registrada como `owner.quota.abandoned`; um fim tardio é recusado.
- O `OwnerRuntimeExecutionHost` aceita o gate em memória ou o durável (`OwnerQuotaController`).
- Pendente: classificar o sinal de esgotamento do CLI (ver §15) e ligar a varredura `recoverStale` ao
  supervisor quando a integração com a CLI estiver livre.

## 18. Worker 0.2.0: prompt pronto opcional

- `gubern-claude-worker` 0.2.0 aceita `task.prompt` (opcional, até 64 KiB, sem NUL, não vazio) e o usa
  como está; sem ele, o prompt é o mesmo de antes. O adapter só o envia quando quem chama passa
  `RuntimeStartOptions.prompt`, e nenhum chamador o faz ainda.
- Em 2026-12-17, com aprovação explícita do dono, o host `firmvs` passou do 0.1.0 para o 0.2.0 em
  `/usr/local/bin/gubern-claude-worker` (sha256 `9c90acd2…8552807`, igual ao do repositório). O 0.1.0
  ficou em `gubern-claude-worker.0.1.0.bak`; nada mais no host mudou. Conferido com `--version`. Uma
  tarefa real com `task.prompt` no VPS ainda não foi executada.
