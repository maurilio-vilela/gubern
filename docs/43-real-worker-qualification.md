# 43 — Qualificação do worker concreto e do host (Frentes 17, 18, 20, 21, 22 e 23, classe A)

> **Estado:** registro da Frente 17, executada sobre a `main` `e29544e`
> pela classe **A (local neste host)**, classe escolhida pelo operador
> antes de qualquer escrita desta frente. **Resultado: qualificação NÃO
> concluída — nenhum worker real de classe A foi qualificado para a
> fase 2.** Há duas causas independentes, cada uma suficiente: (i) o
> probe de sandbox está **indisponível neste host** (`probeSandboxTools`
> executado nesta frente retornou `available: false`); e (ii) **nenhum
> programa worker real que implemente `gubern.runtime.v2` foi encontrado
> instalado neste host** — o único worker v2 existente continua sendo o
> fake contratual de teste, que por definição (`docs/42` seção 4.1) nunca
> é worker real. Nenhuma prova foi executada, nenhum sandbox é alegado
> como suportado neste host, exactly-once continua valendo somente para
> o fake contratual e GUB-005 permanece parcial. Este documento preenche
> o registro de `docs/42` seção 4 e o checklist da seção 6 com a
> evidência real colhida, fixa o plano de instrumentação da seção 8 e a
> Definition of Ready atualizada da fase 2, e define o desvio exato
> necessário (§9) — a fase 2 **não** está executável ainda.
>
> **Atualização da Frente 18 (§10):** o desbloqueio foi tentado e a
> requalificação **também não foi concluída**, por motivos diferentes
> dos da Frente 17 em cada host: no VPS substituto examinado somente
> por leitura (`ssh firmvs`, decisão do operador), o `bwrap` está
> ausente dos diretórios de sistema e o acesso é como UID 0 — para
> quem o probe é recusado por contrato — de modo que o probe pelo
> código real **não foi executado** lá; e nenhum programa worker real
> v2 existente foi encontrado instalado nem lá nem neste host. Nesta
> frente o agente **definiu** o worker concreto a implementar
> (`gubern-agent-bridge`, §10.4), cuja implementação é frente própria
> (Frente 19 no handoff) anterior a qualquer requalificação. Nenhuma
> alegação muda: sem probe verde de código real e sem worker real
> instalado/auditado, a fase 2 continua **não executável**.
>
> **Atualização da Frente 19 (§11):** o worker definido na §10.4 foi
> **implementado** como programa real versionado
> (`workers/gubern-agent-bridge/gubern-agent-bridge`, ADR-0033), com
> testes diretos e pelo adapter em sessão v4 sobre o próprio programa —
> mas **não instalado nem qualificado**: faltam a instalação sob `/usr`
> num host-alvo com probe verde e a auditoria completa (Frente 20).
> Nenhuma alegação muda: a fase 2 continua **não executável**.
>
> **Atualização da Frente 20 (§12):** a requalificação foi tentada num
> **contêiner Docker descartável aprovado** (criado só para esta
> frente e destruído ao final), onde o bridge foi instalado sob
> `/usr/local/bin` com digest/versão conferidos e comportamento
> **direto** demonstrado como UID 1000 — mas o vetor do probe falhou
> no contêiner (`EAGAIN` sob o teto `--nproc` derivado do `/proc` do
> contêiner; `EPERM` ao montar `/proc` com `--unshare-pid` sobre o
> `/proc` mascarado do Docker) e o probe pelo **código real**
> (`probeSandboxTools`/`gubern runner doctor`) e o adapter v4 atrás
> do sandbox **não** foram executados no contêiner (Node.js fora do
> conjunto de pacotes autorizado). Conclusão: **não qualificado**;
> nenhuma alegação muda e a fase 2 continua **não executável**.
>
> **Atualização da Frente 21 (§13):** a requalificação corretiva foi
> tentada num **contêiner Docker local persistente nomeado**
> (`gubern-qual-front21`, imagem `node:22-bookworm-slim`, flags
> `systempaths`/`seccomp`/`apparmor=unconfined` sem `--privileged` nem
> `--pid=host`, usuário dedicado `gubernqual` UID 2000 — mantido **UP,
> não destruído**, por instrução expressa), com Node v22 da imagem base,
> `bwrap`/`prlimit`/`python3` aprovados e o bridge instalado em
> `/usr/local/bin` (digest/versão conferidos). Os bloqueios do arranjo
> da Frente 20 foram corrigidos nele — **B1** (UID 2000 dedicado, sem
> compartilhar o UID 1000 do host) e **B2** (`/proc` sem submontagens
> mascaradas; vetor fiel completo em Python exit 0) — mas o probe pelo
> **código real** (Node) continuou vermelho por causa residual nova
> (**B3**: o kernel conta *tasks* — o processo Node tem 7 threads no
> startup, 11 após E/S assíncrona — enquanto o baseline do probe conta
> *processos* e soma a margem fixa 8; `Can't fork for pid 1: EAGAIN`) e
> o adapter atrás do sandbox falhou fechado nesse portão. Comportamento
> direto do programa instalado demonstrado sem sandbox. Conclusão:
> **não qualificado**; a fase 2 continua **não executável** e a correção
> (código do probe) é frente própria definida no handoff.
>
> **Atualização da Frente 22 (§14):** a correção do probe foi
> implementada (ADR-0034: baseline por *tasks* do UID real) e o probe
> pelo **código real** ficou **verde** no mesmo contêiner persistente
> (import e `runner doctor`), com a tentativa inicial do bridge
> **instalado** atrás do sandbox do contrato pelo adapter real
> concluída (sessão v4 `succeeded`, 1 efeito, journal
> `started→completed`) e B1–B11 verdes sem skips dentro do contêiner.
> Conclusão: **ainda não qualificado** — reconciliação, attestation e
> malformados *atrás do sandbox* não foram demonstrados no contêiner;
> a fase 2 continua **não executável**.
>
> **Atualização da Frente 23 (§15):** o restante do checklist foi
> demonstrado **atrás do sandbox do contrato** no mesmo contêiner
> persistente, com o bridge **instalado**, pelo adapter real (host e
> probe reais, sem injeção): reconciliação `completed`/`failed`/
> `unknown` em retry v4 com contadores independentes coerentes,
> `effect_attestation` restrita ao retry reconciliado, portão de
> confirmação de `unknown` sem novo efeito e malformados de
> entrada/args fail-closed sem efeito nem journal novo. Os campos
> worker/host da §7 perderam o PENDENTE **somente neste arranjo**;
> a fase 2 (P1–P10) e o Portão P8 seguem **PENDENTE DE APROVAÇÃO
> HUMANA** — não executados nem promovidos nesta frente.
>
> **Atualização da fase 2 (§16):** a matriz P1–P10 foi **executada**
> em 2026-12-15 com aprovação humana exata, neste mesmo contêiner
> persistente: **P1–P7 e P10 PASS** com contadores independentes,
> **P9 não demonstrável** (nenhum worker real v1 existe) e **P8
> preservado** como portão humano, não executado nem habilitado.
> Registro completo em `docs/45`; nenhuma alegação das §§1–15 muda.

## 1. Decisão de entrada, método e limites da auditoria

- **Decisão de entrada (confirmada com o operador antes de qualquer
  escrita):** classe **A — local neste host**. A classe B (provider,
  GUB-008) não foi escolhida; se o fosse, a Frente 17 não começaria pela
  qualificação, pois o gate de `docs/42` seção 5.2 exige antes a frente
  própria de definição da GUB-008 concluída e aprovada. Nada de
  provider, rede, autenticação, egress ou credencial foi usado ou
  auditado nesta frente.
- **Método (somente leitura, metadata-only):** execução de
  `probeSandboxTools` a partir do `dist` construído neste worktree
  (`npm run build`); réplica manual do mesmo vetor `prlimit`+`bwrap`
  somente para estreitar a causa do probe (seção 2); varredura de
  executáveis em `/usr/bin`, `/bin`, `/sbin`, `/usr/sbin` e
  `/usr/local/bin` por nomes de worker/bridge do GUBERN e por
  candidatos a interpretador/agente; `command -v`, listagens com
  caminho/tamanho, `--version` dos binários de sistema examinados,
  SHA-256 dos binários relevantes e pertencimento a pacote (`dpkg -S`)
  quando disponível. Nenhum `.env`, token, cookie, chave, configuração
  de provider ou estado de `.gubern` real foi lido, impresso ou copiado.
- **Escopo e limites da revisão (também é o item 8 do registro de
  `docs/42` seção 4):** foram revisados o host-alvo e os programas
  candidatos pré-filtrados por forma de worker (bridge do exemplo de
  configuração, interpretadores usados pelo E12 e CLIs de agente no
  `PATH`); o código-fonte interno de interpretadores do sistema
  (Python/Node) **não** foi revisado linha a linha, e as CLIs de
  provider encontradas no diretório pessoal foram rejeitadas pelo
  pré-filtro de caminho/classe **sem serem executadas** e sem leitura
  de suas configurações/autenticação. Versões citadas são as
  reportadas pelos próprios binários instalados (`--version`),
  conferidas com o pertencimento de pacote local; não houve consulta a
  documentação online de nenhum worker candidato, porque nenhum
  programa worker candidato a conferir foi encontrado (§3). A
  varredura não audita cada binário de `/usr/bin` individualmente:
  ela cobre os diretórios inteiros por nome e os candidatos plausíveis
  por papel, que é o recorte proporcional a esta frente.

## 2. Host-alvo e resultado do probe (metadata-only)

Host-alvo desta frente: **este host Linux**, onde a fase 2 seria
executada se qualificado.

| Item | Evidência colhida nesta frente |
|---|---|
| Sistema/arquitetura | `Linux 7.0.0-42-generic x86_64` (`uname -srm`) |
| Usuário | UID `1000` (≠ 0; execução como root é recusada pela ADR-0010/`docs/21`) |
| User namespaces (kernel) | `kernel.unprivileged_userns_clone = 1`; `user.max_user_namespaces = 55127` |
| `bwrap` | `/usr/bin/bwrap`, bubblewrap `0.12.0`, pacote `bubblewrap`, SHA-256 `8d4629686bf51c0a062a1f8a5753d7b29e95c5c81e20499dd2310f7921023140` |
| `prlimit` | `/usr/bin/prlimit`, util-linux `2.39.3`, pacote `util-linux`, SHA-256 `17064f67e650d6152a6902b013aab496b54c87587c8eea6f5023aafee6154069` |
| Contagem visível de processos do UID | 225 processos visíveis em `/proc` para o UID (`ps -u`); o probe derivou baseline 224 (teto impresso no seu detalhe `--nproc=232:232` menos o `process_limit: 8` fixo do probe em `src/sandbox-runner.ts`) |
| `RLIMIT_NPROC` da shell | `55127` (`ulimit -u`) — não é o limite que o probe aplica; o probe aplica baseline + 8 via `prlimit` |
| **`probeSandboxTools` (código real, `dist` desta frente)** | **`available: false`** — detalhe: “Sandbox indisponível ou user namespaces bloqueados: Command failed: /usr/bin/prlimit --cpu=5:5 --as=536870912:536870912 --nproc=232:232 --fsize=1048576:1048576 --nofile=128:128 -- /usr/bin/bwrap --die-with-parent --new-session --unshare-user --unshare-pid --unshare-ipc --unshare-uts --unshar.” (o detalhe é truncado pelo próprio código em 240 caracteres, `src/sandbox-runner.ts`) |

Estreitamento da causa (réplica manual somente-leitura do mesmo vetor
do probe, em diretório temporário de teste, executando apenas
`/usr/bin/true`):

- com **todos** os argumentos do `prlimit` do probe, incluindo
  `--nproc=232:232`: `bwrap: Creating new namespace failed: Resource
  temporarily unavailable`, saída 1;
- com o **mesmo** vetor `bwrap` e **sem** o teto `--nproc`: saída 0.

Leitura: a criação de namespaces falha (`EAGAIN`) sob o teto de
processos que o probe deriva de `/proc` neste ambiente, embora a
contagem visível (224/225) esteja muito abaixo de `RLIMIT_NPROC`
(55127). A explicação consistente com o caveat já documentado em
`docs/21` e com as Frentes 8/14/16 é a de que a contagem do kernel para
o UID real — em ambiente containerizado, potencialmente incluindo
processos do mesmo usuário fora do namespace de PID visível — já
excede o teto baseline+8 calculado sobre `/proc`. Esta frente registra
essa explicação como inferência forte, não como contagem do host
diretamente observada (a contagem host-wide do UID não é acessível
daqui). Consequência operacional, sem ambiguidade:

- **o probe está indisponível neste host para o contrato vigente** e,
  portanto, **não há probe verde**;
- o sucesso da réplica sem o teto `--nproc` **não** converte o probe em
  verde e **não** é alegação de suporte de sandbox: o probe, seus
  limites e os perfis de runner são o contrato; alterá-los (elevar o
  teto de processos, outra fonte de baseline) é mudança de código/
  configuração fora do escopo desta frente;
- o baseline local reforça o mesmo fato pelos testes: `npm run check`
  com 171 testes (169 pass, 2 skips registrados E12/S12 com o motivo
  do probe), sem alegação de sandbox pelo adapter.

Sem probe verde no host-alvo, a política de `docs/42` seção 7 manda
registrar o skip honesto com o motivo e **não** qualificar o worker
para a fase 2. É o que acontece aqui, pela causa (i).

## 3. Varredura de candidatos a worker real de classe A

Um worker, para esta prova, é o **programa** que lê o request NDJSON
do GUBERN e implementa o protocolo — não o interpretador que por
acaso executaria um script. Examinados por esse critério:

| Candidato examinado | Evidência | Disposição |
|---|---|---|
| `/usr/local/bin/gubern-agent-bridge` (executável do perfil de exemplo em `config/runtime-worker-profile.example.yaml`) | **Ausente** neste host (nenhum executável `gubern*`/`*worker*`/`agent-bridge` em `/usr/bin`, `/bin`, `/sbin`, `/usr/sbin`, `/usr/local/bin`) | O placeholder do exemplo não é um worker instalado; nada a auditar |
| Fake contratual (`ContractualFakeHost` em `test/runtime-effect-identity.test.ts` e `fake-worker.py` gravado pelo teste E12) | Implementa o v2 para os testes; o executável do E12 é `/usr/bin/python3` rodando um script de fixture gravado no worktree pelo próprio teste | **Excluído por definição** (`docs/42` seção 4.1): o fake contratual de teste nunca é apresentado como worker real; o script não é um programa instalado sob `/usr`, `/bin` ou `/sbin` |
| `/usr/bin/python3` → `python3.12` | Python `3.12.3`, pacote `python3-minimal`, SHA-256 de `/usr/bin/python3.12`: `e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f` | Interpretador genérico instalado em `/usr`, mas **não é um worker**: sozinho não lê request NDJSON do GUBERN, não escreve journal, não reconcilia (§5). Rejeitado como worker; permanece apenas como o interpretador que o E12 usa para a fixture fake |
| `/usr/bin/node` | Node `v18.19.1`, pacote `nodejs`, SHA-256: `f3f93db342d5ac5bb61656d0599a603a73779e98befd9342171e550002725f4d` | Idem: interpretador genérico, **não é um worker** v2. (O `node` do `PATH` via version manager do usuário não está sob `/usr`, `/bin` ou `/sbin` e também não é um worker; não foi tratado como candidato.) |
| CLIs de agente no diretório pessoal (`~/.opencode/bin/opencode`, `~/.local/bin/claude` → `~/.local/share/claude/versions/2.1.347`) | Apenas caminho/tipo observados por listagem; não executadas, nenhuma configuração/autenticação lida | **Rejeitadas no pré-filtro de classe A**: fora de `/usr`, `/bin`, `/sbin` (item 5 de `docs/42` seção 4) e, por natureza, workers de provider com rede/credenciais — no máximo classe B, bloqueada pelo gate da GUB-008. Sem evidência alguma de implementação de `gubern.runtime.v2` |
| `*agent*` de sistema em `/usr/bin` (`gpg-agent`, `ssh-agent`, `pkttyagent`, `spice-vdagent` etc.) | Somente nomes da varredura | Daemons de sistema sem relação com o protocolo NDJSON de tarefas do GUBERN; não são candidatos a worker |

**Conclusão da seção:** nenhum programa instalado neste host pode ser
apresentado como “o worker concreto” da Frente 17. A causa (ii) é
independente da causa (i): mesmo com probe verde, não haveria worker
real v2 de classe A para colocar atrás do sandbox.

## 4. Registro de qualificação (`docs/42` seção 4) — preenchido com o resultado real

| # | Critério de `docs/42` §4 | Estado nesta frente |
|---|---|---|
| 1 | Identidade (nome/classe) | **Falhou por ausência de objeto:** classe pretendida A; nenhum programa worker real v2 instalado para nomear (§3) |
| 2 | Procedência/origem | Pacotes dos interpretadores e das ferramentas de sandbox registrados em §2/§3 (`dpkg -S`); a procedência de um worker real v2 é inexistente porque nenhum foi encontrado |
| 3 | Versão exata | Binários de sistema examinados com suas versões auto-reportadas (§2/§3); a versão de um worker v2 e sua conferência com documentação oficial **permanecem pendentes** — não há objeto a conferir |
| 4 | Digest SHA-256 | Registrados para `bwrap`, `prlimit`, `python3.12` e `/usr/bin/node` (§2/§3); o digest de um worker real v2 **não existe** nesta frente |
| 5 | Instalação (caminho; classe A sob `/usr`, `/bin`, `/sbin`) | Interpretadores atendem ao caminho; nenhum programa worker está instalado nesses diretórios (§3) |
| 6 | Auditor | Agente principal (arquitetura/git/QA) da Frente 17, sobre a `main` `e29544e`, em 2026-12-15; conferência barata de git delegada ao `explore` em sessão nova, sem leitura de segredos |
| 7 | Evidência de auditoria | Este documento (`docs/43`): probe executado pelo código real, réplica de estreitamento, varredura e versões/digests acima |
| 8 | Escopo/limites da revisão | Declarados na seção 1 (sem revisão de fonte dos interpretadores, sem execução/leitura de CLIs de provider, sem docs online de candidato inexistente) |
| 9 | Gatilhos de re-auditoria | Qualquer mudança de versão/digest invalida uma qualificação futura; nesta frente não há qualificação vigente a invalidar — um candidato futuro nascerá não-auditado e exigirá esta seção inteira preenchida |

Um registro com qualquer item incompleto **não qualifica** o worker
(`docs/42` seção 4). Aqui faltam os itens 1–5 e 9 quanto a um worker
real v2, além do probe verde exigido pela seção 7.

## 5. Checklist contra o contrato v2 (`docs/42` seção 6) — item a item

A auditoria verifica, para o worker real candidato, os 12 requisitos
de `docs/39` §§4–6. Como nenhum programa worker real v2 está instalado
(§3), **nenhum item é demonstrável**; a tabela registra o motivo por
item, sem afrouxar o contrato:

| # | Requisito | Verificação esperada (`docs/42` §6) | Observado nesta frente |
|---|---|---|---|
| 1 | `effect_scope` estável ecoado pelo worker | Mesmo escopo em toda a cadeia, eco exato | **Não demonstrável:** nenhum programa instalado recebe request v2 |
| 2 | `effect_key` por operação anunciada/validada | Chave SHA-256 estável por intenção; duplicada/malformada rejeitada | **Não demonstrável:** idem |
| 3 | Journal cooperativo antes do efeito | `.gubern-worker/effect-journal.jsonl` com `started` durável pré-efeito | **Não demonstrável:** somente a fixture fake grava journal (teste), o que não conta como worker real |
| 4 | Desfecho depois do efeito; sem desfecho = `unknown` | `completed`/`failed` pós-efeito | **Não demonstrável:** idem ao item 3 |
| 5 | Reconciliação no início da tentativa não-inicial | Frame `reconciliation` primeiro, um desfecho por chave | **Não demonstrável:** nenhum worker real emite frames |
| 6 | `completed` nunca re-executado | Repetição = `protocol_error` | **Não demonstrável:** idem |
| 7 | `failed` re-executado uma vez sob a mesma chave | Uma reexecução; segunda falha fechada | **Não demonstrável:** idem |
| 8 | `unknown` bloqueia sem confirmação humana | Só `--confirm-unknown-effects yes` explícito | **Não demonstrável:** idem (a regra permanece vigente sobre o fake) |
| 9 | Frames inválidos fail-closed | `protocol_error` sem alterar tarefa/sessão | **Não demonstrável:** nenhum parser real de worker para exercitar; o parser do GUBERN segue coberto sobre o fake (E6) |
| 10 | Sessão v4 / `runtime:v4:*` | `protocol_version: 2`, escopo persistido, eventos estritos | **Não demonstrável com worker real:** sessões v4 só observadas sobre o fake (E1–E12) |
| 11 | `effect_attestation` como declaração auditável | Reflete só o contratado/validado nos frames | **Não demonstrável com worker real:** idem ao item 10 |
| 12 | Limite honesto (journal é cooperação, não prova) | Evidência vem de instrumentação independente (§6) | **Aplicável e preservado:** nenhuma leitura do journal fake é apresentada aqui como prova de worker real |

Critérios adicionais da classe A (`docs/42` seção 5.1) — operação sem
rede e sem credenciais do host dentro do sandbox, binário auditado
sob `/usr`/`/bin`/`/sbin` — ficam **não demonstrados** pela conjugação
das causas (i) e (ii): sem probe verde não há sandbox real para
demonstrá-los, e sem programa worker não há binário a auditar.

## 6. Plano de instrumentação de evidência da fase 2 (`docs/42` seção 8)

Plano fixado para a fase 2 executar sem redefinir critérios, quando
existirem worker qualificado e probe verde. Princípio inegociável:
**efeitos contam-se por observação independente da saída da CLI**; o
journal do worker é cooperação contratual verificada (§5, itens 3–4),
nunca a fonte da afirmação de não-repetição.

- **Arranjo:** cada cenário P1–P10 roda num root de fixture temporário
  próprio (workspace técnico `gubern`, worktree de fixture, perfis em
  arquivo privado do root de teste), fora de qualquer `.gubern` real.
- **Contadores obrigatórios por cenário**, registrados em tabela
  pass/fail no documento de execução da fase 2:
  1. **sessões criadas** — entradas em `runtime-sessions/` do root da
     fixture, conferidas contra os `session_id`s observados;
  2. **spawns/hosts chamados** — contador do lado do worker gravado no
     único diretório gravável do sandbox (ex.: arquivo de contagem em
     `.gubern-worker/`), lido pelo harness após cada tentativa — é
     escrita do worker, mas **não** é saída/relatório da CLI;
  3. **efeitos executados por `effect_key`** — linhas do registro de
     efeitos do worker na fixture, agrupadas por chave, comparadas ao
     journal apenas para checar a cooperação do contrato;
  4. **eventos de ledger** — eventos `runtime:v4:*` do Event Ledger da
     fixture (contagem e sequência), incluindo a ausência esperada de
     eventos novos em replay;
  5. **ausências** — nenhuma sessão, spawn, efeito ou evento além dos
     previstos para o cenário; divergência em qualquer contador é
     **falha do cenário**, não exceção.
- **Identidade amarrada (P10):** antes da primeira execução, o harness
  recalcula o SHA-256 do executável do perfil e a versão auto-reportada
  e os confere com o registro de qualificação vigente; divergência
  aborta a prova e gatilha re-auditoria (§4, item 9).
- **Probe amarrado (P7):** a fase 2 só começa com
  `probeSandboxTools`/`gubern runner doctor` verde **no host-alvo
  registrado**; sem ele, o cenário é skip honesto com o motivo, nunca
  verde.
- **Replay/restart (P5):** repetir `run`/`retry` e reiniciar o processo
  CLI entre tentativas, relendo os quatro contadores a cada passo para
  provar ausência de sessão/spawn/efeito/evento novo.

## 7. Definition of Ready da fase 2 — atualizada com valores concretos

Atualiza a seção 10 de `docs/42` com os valores que esta frente pôde
fixar. Os campos marcados **PENDENTE** são exatamente o bloqueio: a
fase 2 não está pronta enquanto qualquer um deles persistir.

| Item | Valor concreto |
|---|---|
| Objetivo observável | Worker real auditado executa P1–P10 (`docs/42` §9) no host-alvo com probe verde, com os contadores da seção 6 confirmando o checklist da seção 5; divergência = falha registrada |
| Classe | **A** (local, sem rede, sem credenciais) — decisão de entrada da Frente 17, mantida para a fase 2 |
| Worker concreto | **PENDENTE — não qualificado, mas agora nomeado para implementação:** `gubern-agent-bridge` definido pelo agente na Frente 18 (§10.4) — programa Python 3 (biblioteca padrão) a implementar integralmente `gubern.runtime.v2` (journal + reconciliação, `docs/39` §§4–6) em frente própria (Frente 19), a instalar sob `/usr` e auditar na requalificação (Frente 20), com nome, procedência, versão auto-reportada conferida, digest SHA-256 (§4 item 4) e checklist §5 demonstrado item a item. Até lá, nenhum programa instalado satisfaz este campo; interpretadores genéricos e o fake de teste **não** o satisfazem. **Atualização da Frente 19:** a fonte do programa existe e está testada (§11), mas ele continua **não instalado e não auditado** — este campo permanece PENDENTE até a requalificação (Frente 20) **Atualização da Frente 20:** o programa foi **instalado uma única vez sob `/usr/local/bin` num contêiner Docker descartável aprovado**, com digest `fdb11cb6…c5b` e versão `0.1.0` conferidos e comportamento **direto** (sem sandbox) demonstrado como UID 1000 (§12); a instalação foi **destruída com o contêiner** e o comportamento atrás do sandbox do contrato, o probe pelo código real e os itens de adapter v4 no contêiner **não** foram demonstrados — este campo permanece **PENDENTE/não qualificado** até a requalificação corretiva num host-alvo persistente (§12) **Atualização da Frente 21:** o programa foi **instalado persistentemente sob `/usr/local/bin` no contêiner nomeado `gubern-qual-front21` (mantido UP, não destruído)**, com o mesmo digest `fdb11cb6…c5b`/versão `0.1.0` conferidos após restart e comportamento **direto** demonstrado como UID 2000 (§13); o comportamento atrás do sandbox do contrato e os itens de adapter v4 no contêiner **não** foram demonstrados (probe pelo código real vermelho por B3, §13.2) — este campo permanece **PENDENTE/não qualificado** (§13) **Atualização da Frente 22:** a correção B3 do probe (ADR-0034) não altera o programa nem seu digest; a tentativa inicial do programa **instalado** foi executada atrás do sandbox do contrato pelo adapter real no contêiner persistente (sessão v4, efeito único, §14), mas reconciliação/attestation/malformados atrás do sandbox não foram demonstrados — este campo permanece **PENDENTE/não qualificado** (§14) **Atualização da Frente 23 (§15):** reconciliação `completed`/`failed`/`unknown`, `effect_attestation` e malformados de entrada/args do programa **instalado** foram demonstrados atrás do sandbox do contrato pelo adapter real no mesmo contêiner persistente (§15); este campo perde o PENDENTE **somente neste arranjo** (digest/versão inalterados), sem executá-lo como fase 2 — a execução P1–P10 permanece frente própria **PENDENTE DE APROVAÇÃO HUMANA** |
| Host-alvo | **PENDENTE nos arranjos examinados.** Este host (§2): probe VERMELHO/indisponível (`available: false` executado). VPS substituto examinado só por leitura na Frente 18 (§10.2): Linux `6.8.0-155-generic` x86_64, acesso UID 0, `prlimit` 2.39.3 presente e **`bwrap` ausente** de `/usr/bin`, `/bin` e `/usr/local/bin` — probe pelo código real não executado lá (UID 0 é recusado pelo probe e nenhum código foi enviado ao host). **Contêiner descartável da Frente 20 (§12):** Debian 12, UID 1000 criado no contêiner, `bwrap` 0.8.0/`prlimit` 2.38.1/`python3` 3.11.2 presentes, mas o vetor exato do probe falhou (`EAGAIN` sob `--nproc` derivado do `/proc` do contêiner; `EPERM` ao montar `/proc` com `--unshare-pid` sobre o `/proc` mascarado do Docker) e o probe pelo código real não foi executado lá (Node fora do conjunto autorizado); o contêiner foi destruído. O host da requalificação/fase 2 precisa de usuário ≠ 0, `bwrap`/`prlimit` sob os diretórios do probe, runtime do código real presente e probe verde **executado pelo código real** nele. **Atualização da Frente 21 (§13) — quarto arranjo examinado, ainda PENDENTE:** contêiner persistente `gubern-qual-front21` (Debian 12/`node:22-bookworm-slim`, UID 2000 dedicado, Node v22.24.0/`bwrap` 0.8.0/`prlimit` 2.38.1/`python3` 3.11.2, mantido UP): B1/B2 do arranjo anterior corrigidos (vetor fiel completo exit 0), mas o probe **pelo código real** (Node) segue VERMELHO por B3 (`Can't fork for pid 1: EAGAIN` — tasks do Node vs baseline por processos +8) e o adapter atrás do sandbox falhou fechado no portão do probe; o host da requalificação/fase 2 continua precisando de probe verde **executado pelo código real** nele — correção do probe é frente própria de código (handoff). **Atualização da Frente 22 (§14) — probe verde obtido, qualificação ainda PENDENTE:** no mesmo contêiner persistente `gubern-qual-front21`, após a correção por tasks (ADR-0034) e restart limpo, o probe pelo código real retornou `available:true` (import) e `gubern runner doctor` exit 0, e o adapter real executou o bridge instalado atrás do sandbox na tentativa inicial; o campo permanece **PENDENTE** porque o checklist completo atrás do sandbox (reconciliação/attestation/malformados) não foi demonstrado no contêiner (§14) **Atualização da Frente 23 (§15):** no mesmo contêiner persistente, após restart limpo, o probe pelo código real foi reconferido verde (import `available:true`, baseline por tasks=12; `gubern runner doctor` exit 0) e o checklist completo atrás do sandbox foi demonstrado (§15); este campo perde o PENDENTE **somente neste arranjo** — qualquer mudança de digest/versão/host/arranjo re-exige re-auditoria (item 9/P10), e executar a fase 2 nele segue **PENDENTE DE APROVAÇÃO HUMANA** |
| Runtime/perfil e limites (os do exemplo vigente em `config/runtime-worker-profile.example.yaml`, a materializar num perfil real só na frente da fase 2) | `protocol_version: 2`; `timeout_seconds: 1800`; `cpu_seconds: 1200`; `memory_mb: 4096`; `process_limit: 64`; `file_size_mb: 512`; `max_output_bytes: 1048576`. **Sem** bloco `automatic_retry` (P8 é portão separado — abaixo) |
| Budget/custo | Classe A local: nenhum custo de provider/billing; nenhum valor monetário é afirmado. O uso reportado pelo worker, se houver métricas, é registrado metadata-only como dado do worker, sem verificação de custo |
| Timeouts | Os do perfil acima; nenhum timeout adicional é decidido aqui |
| Instrumentação | Seção 6 deste documento (contadores independentes + P10) |
| Aprovações | **PENDENTE DE APROVAÇÃO HUMANA** (Frente 23, §15): aprovação explícita e exata do operador para executar a fase 2 neste arranjo; separadamente, decisão do **portão P8** para qualquer retry automático em perfil real — verde de P1–P7 não habilita nada, e a qualificação da Frente 23 não os aprova nem os executa |
| Caminhos proibidos | `.gubern` real fora de fixtures; qualquer segredo; mudanças de Task Envelope, scheduler, `src/sandbox-runner.ts` ou autoridade sem gap demonstrado e ADR própria; declarar a prova, exactly-once fora do fake ou GUB-005 completo |
| Condição de parada | Provar somente o que os cenários observarem, para o worker/host registrados; sem probe verde, registrar o skip e parar |

## 8. O que esta frente não fez (fronteiras)

- Nenhuma execução da prova (P1–P10 é a fase 2); nenhum comando
  `runtime` sobre estado real; nenhum `.gubern` real tocado.
- Nenhuma mudança em `src/`, `test/`, `contracts/` ou `config/`;
  nenhum perfil real criado; nenhum worker implementado, adaptado ou
  instalado; nenhuma elevação de teto de processos ou alteração do
  probe/runner.
- Nenhum provider, autenticação, egress, credencial ou GUB-008
  (classe B segue bloqueada até sua frente própria); nenhuma promoção
  do v2 a obrigatório; nenhum `automatic_retry` habilitado em perfil
  real (P8 intocado); nenhum reconnect/resume (GUB-016); nenhum
  auto-start/serviço de sistema.
- Nenhuma alegação de suporte de sandbox neste host — pelo contrário:
  o probe foi executado e falhou fechado, como registrado na §2.

## 9. Desvio exato necessário antes da fase 2

A Frente 17 foi concluída **sem** qualificar worker/host, pelas causas
(i) e (ii) da seção inicial. A definição exata da próxima frente está
em `docs/34-agent-handoff.md` (“Próxima workstream exata”): uma frente
de **desbloqueio e requalificação** que, com decisão de entrada do
operador, produza (a) probe verde evidenciado num host-alvo nomeado e
(b) um worker real de classe A nomeado/instalado e auditável nos
termos das seções 4–5 — ou conclua honestamente, com a mesma
evidência, que um dos dois é inviável naquele arranjo, parando sem
alegações. Somente com o registro refeito e verde é que a fase 2
(matriz P1–P10, Definition of Ready da seção 7 já concretizada) fica
executável, em frente própria posterior. Se o desbloqueio exigir
implementar um worker/bridge real novo, isso é uma frente própria de
implementação a definir antes da requalificação — esta frente não a
autoriza nem a desenha.

## 10. Registro da Frente 18 — desbloqueio tentado e não concluído

A Frente 18 executou o desvio da §9 com as decisões de entrada
confirmadas com o operador **antes de qualquer escrita** e concluiu,
com evidência re-colhida, que a requalificação **não** se completou em
nenhum dos dois arranjos examinados. O registro histórico da Frente 17
(§§1–9) permanece intacto; esta seção é o registro novo.

### 10.1 Decisões de entrada da Frente 18 (confirmadas antes de escrever)

- **Host substituto:** VPS do FIRMVS acessível pelo atalho `ssh firmvs`,
  **somente leitura** — metadados e réplica `prlimit`/`bwrap` com
  `/usr/bin/true`; sem subir código, sem instalar nada, sem criar
  usuário, sem ler configuração/credenciais e **sem tocar nos
  containers Docker nem em configurações afins** (nenhum comando
  Docker foi executado). A recomendação registrada em sessão foi não
  usar VPS de produção para executar código de teste; o operador
  optou explicitamente pelo modo somente-leitura acima.
- **Worker:** o operador autorizou o agente a **definir qualquer um**
  para o desbloqueio. Definição fixada na §10.4. Como nenhum programa
  existente implementa o protocolo (§10.3), essa definição vira
  **frente própria de implementação (Frente 19)**, anterior à
  requalificação — a Frente 18 não implementa código, conforme o
  handoff. A classe B continua fora (gate de `docs/42` seção 5.2).

### 10.2 Host substituto — evidência somente-leitura (metadata-only)

Método: comandos remotos de leitura via `ssh firmvs` em 2026-12-15 —
`uname`, `id -u`, `command -v`, `--version` auto-reportado, SHA-256
dos binários, pertencimento de pacote (`dpkg -S`), sysctls de user
namespaces, contagem de processos do UID em `/proc` e a réplica do
vetor do probe (`prlimit` + `bwrap` + `/usr/bin/true`, com e sem
`--nproc`). Nenhum hostname, IP, nome de usuário ou configuração foi
registrado ou lido; apenas o UID numérico.

| Item | Evidência colhida nesta frente |
|---|---|
| Sistema/arquitetura | `Linux 6.8.0-155-generic x86_64` (`uname -srm`) |
| Usuário do acesso | **UID 0** (`id -u`) — o probe recusa UID/EUID 0 antes de iniciar qualquer comando (`src/sandbox-runner.ts`, `probeSandboxTools`); a execução do probe real como usuário sem privilégios exigiria um arranjo de acesso que esta frente não criou nem pediu |
| `bwrap` | **Ausente:** `command -v bwrap` vazio; `/usr/bin/bwrap`, `/bin/bwrap` e `/usr/local/bin/bwrap` inexistentes (`ls` — nenhum dos três caminhos). O probe só procura `bwrap`/`prlimit` em `/usr/bin`, `/bin`, `/usr/local/bin`, `/usr/sbin`, `/sbin` (`TOOL_DIRECTORIES`) |
| `prlimit` | `/usr/bin/prlimit`, `2.39.3` (util-linux), pacote `util-linux`, SHA-256 `126ce96f87d718eb0660fc3772de85ff21381a418512bd0bce78d0087cb0d12f` |
| `python3` / `node` de sistema | `/usr/bin/python3` → `python3.12`, Python `3.12.3`, SHA-256 `6aadb2fdb67d93edade833a074619e6be6b060d25ef47b0cebb6f0aa952bd410` (o valor difere do binário local da §10.3, embora a versão auto-reportada seja a mesma 3.12.3); `/usr/bin/node` `v18.19.1`, SHA-256 `f3f93db342d5ac5bb61656d0599a603a73779e98befd9342171e550002725f4d` |
| User namespaces (kernel) | `kernel.unprivileged_userns_clone = 1`; `user.max_user_namespaces = 47686`; `ulimit -u` (via bash) `47686` |
| Contagem do UID em `/proc` | 230 processos do UID 0 no instante da coleta (teto da réplica: 230 + 8 = 238) — apenas aritmética da réplica, pois para UID 0 o código real do probe nem chega à contagem |
| **Réplica `prlimit`+`bwrap`+`/usr/bin/true`** | **Não executada:** com e sem `--nproc`, `prlimit` saiu 127 (`failed to execute : No such file or directory`) porque o caminho de `bwrap` era vazio. A réplica, portanto, **não prova nem refuta** namespaces neste host; prova somente a ausência do binário |
| Nomes de worker/bridge | Nenhum nome `gubern*`/`*worker*`/`agent-bridge` em `/usr/local/bin`, `/usr/bin`, `/bin`, `/sbin`, `/usr/sbin` |

Leitura, sem ambiguidade: neste arranjo o probe pelo código real não
pode ficar verde — falta o `bwrap` (cuja instalação seria escrita em
host de produção, fora do escopo somente-leitura aprovado) e o acesso
é UID 0 (recusado pelo contrato do probe). Instalar pacotes, criar
usuário ou enviar código ao VPS são ações de outra frente, sobre host
descartável/não-produtivo e com aprovação exata — não foram feitas.

### 10.3 Worker — nenhum candidato existente nos dois hosts

Varredura refeita nesta frente, pelos mesmos critérios da §3:

- **Neste host:** nenhum `gubern*`/`*worker*`/`agent-bridge` nos
  diretórios de sistema; `/usr/local/bin/gubern-agent-bridge` (o
  placeholder do perfil de exemplo) continua ausente; `/usr/bin/python3`
  3.12.3 (SHA-256 de `/usr/bin/python3.12`:
  `e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f`) e
  `/usr/bin/node` v18.19.1 (SHA-256 idêntico ao do VPS) seguem
  interpretadores genéricos, não workers; o fake contratual continua
  excluído por definição. Baseline desta frente inalterado: 171
  testes, 169 pass, 2 skips E12/S12 pelo probe local.
- **No VPS substituto:** a varredura por nome (§10.2) também não
  encontrou programa algum; os únicos interpretadores são os mesmos
  Python 3.12.3/Node v18.19.1 de sistema.

Conclusão evidenciada: **nenhum candidato existente satisfaz** os
critérios (1) e (2) de aceite da Frente 18 — não há, nos dois hosts
examinados, um programa real de classe A que implemente
`gubern.runtime.v2`. O protocolo nasceu neste repositório
(`docs/39`); fora dele não há produto pronto que o fale.

### 10.4 Worker definido pelo agente (a implementar — não qualificado)

Com a autorização registrada na §10.1 (“defina qualquer um”), o
worker concreto da requalificação fica assim fixado como
**especificação**; ele não existe como programa instalado neste
momento e nada aqui o apresenta como qualificado:

| Campo | Definição para a frente de implementação |
|---|---|
| Nome/classe | `gubern-agent-bridge`, classe **A** (local, sem rede, sem credenciais de host) — o mesmo nome/caminho do perfil de exemplo versionado |
| Forma | Programa único Python 3 somente com biblioteca padrão, `#!/usr/bin/python3` (3.12.3 presente nos dois hosts examinados), sem dependências de terceiros, sem rede, sem leitura de segredos/configurações |
| Instalação-alvo (só na requalificação) | `/usr/local/bin/gubern-agent-bridge` executável sob `/usr`, no host de requalificação — nunca instalado no VPS de produção do FIRMVS por esta frente |
| Protocolo | Lê um request NDJSON de stdin e implementa integralmente `gubern.runtime.v2` (`docs/39` §§4–6): ecoa `effect_scope`; deriva `effect_key = SHA-256(effect_scope ":" operação)` com identificador de operação estável único (`append-record`); grava `started` com `fsync` em `.gubern-worker/effect-journal.jsonl` **antes** do efeito; executa **um** efeito local controlado e observável (acréscimo de uma linha metadata-only a `.gubern-worker/effects.ndjson` no worktree gravável do sandbox — nenhum sistema externo); grava `completed`/`failed` com `fsync` depois; emite frame `tool` com a `effect_key` e frame `result` ecoando `effect_scope`/`effect_keys`; em tentativa não-inicial, emite primeiro o frame `reconciliation` lendo o journal (um desfecho por chave; `completed` nunca reexecutado; `failed` uma vez sob a mesma chave; `unknown` sem novo efeito); falha fechado em entrada malformada/duplicada. Este efeito é o efeito-fixture da prova — não é efeito externo de negócio |
| Procedência/versão/digest | A nascer na implementação: versão auto-reportada do próprio programa e SHA-256 do executável instalável serão registrados na requalificação (Frente 20) com a auditoria da §4 inteira |

### 10.5 Vereditos atualizados (§§4–5) e critérios de aceite da Frente 18

- **Registro de `docs/42` seção 4:** itens 1–5 e 9 continuam **não
  preenchidos** quanto a qualquer programa instalado (o objeto
  definido na §10.4 ainda não é um programa); item 6 (auditor) e item 7
  (evidência) passam a incluir esta seção; item 8 ganha os limites da
  §10.1/§10.2 (somente leitura no VPS, sem fonte de interpretadores
  revisada, sem execução de CLIs de provider). Nada é qualificado.
- **Checklist de `docs/42` seção 6 (§5):** os 12 itens continuam **não
  demonstráveis com worker real**; a definição da §10.4 é o contrato
  que a implementação deverá satisfazer item a item na requalificação.
- **Critérios de aceite da Frente 18:** (1) probe verde executado —
  **não obtido** (motivos exatos na §10.2; requalificação
  expressamente não concluída, sem alegação de suporte); (2) worker
  concreto existente — **conclusão evidenciada de inexistência** nos
  dois hosts (§10.3), com o worker definido para implementação
  (§10.4); (3) checklist demonstrado — **não demonstrável** sem worker
  real, registrado item a item pela mesma tabela da §5; (4) §7 sem
  PENDENTE — **não**: os bloqueios remanescentes estão nomeados com
  exatidão nos campos worker/host; (5) nenhuma afirmação proibida —
  nenhuma prova executada, nenhum exactly-once fora do fake, nenhum
  suporte de sandbox alegado, GUB-005 parcial; (6) gates verdes no
  worktree dedicado (registrados no handoff desta frente).

### 10.6 O que esta frente não fez (fronteiras)

- Nenhuma escrita no VPS além das sessões SSH de leitura aprovadas:
  nenhum upload de código, nenhuma instalação de pacote/`bwrap`,
  nenhuma criação de usuário, nenhum comando Docker, nenhuma leitura
  de configuração, credencial ou dado de cliente.
- Nenhuma implementação do bridge definido na §10.4 (é a Frente 19),
  nenhuma execução da prova P1–P10 (fase 2), nenhum comando `runtime`
  sobre estado real, nenhum `.gubern` real tocado, nenhum segredo
  lido ou delegado a subagente.
- Nenhuma mudança em `src/`, `test/`, `contracts/` ou `config/`;
  nenhuma elevação de teto de processos ou alteração de probe/runner;
  nenhuma promoção do v2 a obrigatório; P8, GUB-008, GUB-013 e
  GUB-016 intocados.

## 11. Registro da Frente 19 — implementação do `gubern-agent-bridge`

A Frente 19 implementou o worker definido na §10.4 como **programa real
versionado** (ADR-0033), sem instalá-lo em host algum e sem qualquer
alegação nova de qualificação. O registro histórico das §§1–10 permanece
intacto; esta seção é o registro novo.

### 11.1 O programa

| Campo | Valor entregue |
|---|---|
| Fonte | `workers/gubern-agent-bridge/gubern-agent-bridge` (programa único, executável, versionado neste repositório) |
| Forma | Python 3 somente biblioteca padrão (`hashlib`, `json`, `os`, `re`, `sys`), `#!/usr/bin/python3`; `py_compile` limpo; sem rede, sem credenciais/segredos, sem dependências de terceiros (auditoria textual de imports no teste B6) |
| Versão auto-reportada | `gubern-agent-bridge 0.1.0` via `--version` (únicos args do modo worker: nenhum ou `--protocol gubern.runtime.v2`; qualquer outro falha fechado) |
| Digest SHA-256 da fonte | `fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b` (da fonte congelada desta frente; qualquer edição posterior invalida o valor e exige re-registro na requalificação) |
| Operação/efeito | `append-record` única; `effect_key = SHA-256(effect_scope ":" "append-record")`; efeito-fixture = uma linha metadata-only em `.gubern-worker/effects.ndjson` no worktree gravável, nenhum sistema externo |
| Journal | `.gubern-worker/effect-journal.jsonl`, registros `{effect_key, attempt_id, phase}` metadata-only; `started` com flush+fsync **antes** do efeito; desfecho com flush+fsync depois; sem desfecho = `unknown`; journal malformado falha fechado |
| Reconciliação | Em `attempt_number > 1`, frame `reconciliation` primeiro e único por chave derivada do escopo corrente (último registro do journal vence; ausência de entrada = `unknown` fail-closed): `completed` nunca reexecutado, `failed` uma vez sob a mesma chave, `unknown` sem novo efeito |
| Instalação/procedência | **Não instalado** em host algum (nem neste, nem no VPS do FIRMVS); instalação-alvo continua `/usr/local/bin/gubern-agent-bridge`, ato exclusivo da Frente 20 |

Decisões completas (validação fail-closed campo a campo, tentativa inicial
com estado prévio no journal, falha de efeito reportada in-band, exemplo
de perfil alinhado ao v2) estão fixadas na ADR-0033.

### 11.2 Evidência comportamental sobre o próprio programa

Matriz B1–B11 em `test/runtime-real-bridge.test.ts`, com o comportamento
do fake contratual (`test/runtime-effect-identity.test.ts`) como oráculo:

- **Diretos (subprocesso NDJSON):** tentativa inicial com `started` antes
  da linha de efeito e frames `tool`/`result` v2 (B1); retry com
  `completed` reconciliando primeiro, sem novo `tool` nem novo efeito
  (B2); retry com `failed` reexecutando exatamente uma vez sob a mesma
  chave (B3); journal só com `started` tratado como `unknown` sem novo
  efeito (B4); malformados (JSON inválido, `protocol` v1, sem/malformado
  `effect_scope`, retry sem `attempt_id`, stdin vazio) fail-closed sem
  efeito nem journal (B5); `--version`, argumento desconhecido e
  auditoria de imports (B6).
- **Pelo adapter:** `runtime run` v4 com o programa real como worker via
  host injetado (B7), e retry v4 após `interrupted` reconciliando
  `completed` (B8), `failed` (B9) e `unknown` (B10) produzidos pelo
  próprio programa — inclusive `effect_attestation: contract worker` e
  os resumos auditados nas reconciliações; a execução sandboxed real
  (B11) roda somente onde `probeSandboxTools` estiver verde e, neste
  host de implementação, registra o skip honesto com o motivo do probe
  (padrão E12/S12), sem alegação de sandbox.

Esta evidência cobre o comportamento **deste programa** em teste; ela não
é a auditoria da §4 nem o checklist da §5/`docs/42` §6 demonstrados num
host com probe verde — esses continuam pendentes da requalificação.

### 11.3 O que esta frente não fez (fronteiras)

- Nenhuma instalação sob `/usr` em host algum, nenhuma escrita fora do
  worktree dedicado, nenhum comando `runtime` sobre estado real, nenhum
  `.gubern` real tocado, nenhum segredo lido ou delegado.
- Nenhuma qualificação/auditoria do worker (Frente 20), nenhuma
  execução de P1–P10 (fase 2), nenhuma mudança de probe/runner, adapter,
  Task Envelope, scheduler, perfis de sandbox ou autoridade; nenhuma
  promoção do v2 a obrigatório, nenhum `automatic_retry` em perfil real
  (P8), nenhum provider/rede/credencial/egress (GUB-008/GUB-013), nenhum
  reconnect/resume (GUB-016).
- Nenhuma alegação de exactly-once fora dos testes diretos e via adapter
  deste programa, nenhum suporte de sandbox alegado neste host e
  GUB-005 permanece parcial.

## 12. Registro da Frente 20 — requalificação em contêiner descartável tentada e não concluída

A Frente 20 executou a requalificação definida no handoff sob
**aprovação humana explícita exata do operador, antes de qualquer
escrita**, e concluiu que ela **não se completou** no arranjo
aprovado: o bridge foi instalado e exercitado diretamente num
contêiner Docker descartável, mas o sandbox do contrato não pôde ser
demonstrado nele e o probe pelo código real não foi executado nele.
O registro histórico das §§1–11 permanece intacto; esta seção é o
registro novo. Nenhuma alegação muda: sem probe verde pelo código
real num host-alvo persistente e sem o checklist atrás do sandbox do
contrato, a fase 2 continua **não executável** e GUB-005 permanece
parcial.

### 12.1 Arranjo aprovado, comando exato e instalação efêmera

Limites aprovados e cumpridos nesta frente: host-alvo **somente** um
contêiner Docker local efêmero criado para esta requalificação e
destruído ao final (`docker rm -f`); **proibido** acessar `firmvs` ou
`dialogix-vps` (nenhum acesso foi feito) e proibido instalar/escrever
em `/usr` do host `nb-mauriliovilela` (nenhuma escrita em `/usr` do
host foi feita); acesso e pacotes somente **dentro** do contêiner via
`docker exec`, instalando apenas `bubblewrap`, `util-linux` e
`python3` (dependências automáticas do apt), criando o usuário
não-root UID 1000 para o probe e usando somente as flags de runtime
estritamente necessárias aos user namespaces do `bwrap` em Docker;
instalação aprovada somente dentro do contêiner, com o SHA-256
conferido. Write set estritamente documental: este documento
(`docs/43`, inclusive a §7), `docs/42` §12, `docs/11`, `docs/25` e
`docs/34-agent-handoff.md` (com a próxima frente exata definida).

Comando `docker run` exato do contêiner usado (registrado
literalmente conforme a aprovação):

```bash
docker run -d --name gubern-front20-requal --security-opt seccomp=unconfined --security-opt apparmor=unconfined debian:bookworm-slim sleep infinity
```

- Imagem: `debian:bookworm-slim`, digest
  `sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e`;
  contêiner `gubern-front20-requal` (`7f4b040ab9ef…`), sistema
  `Debian GNU/Linux 12 (bookworm)`, kernel do host
  `Linux 7.0.0-42-generic x86_64` (`uname -srm` dentro do contêiner).
- Tentativas suplementares de arranjo, registradas sem insistência:
  dois `docker run` com `--userns=auto` e com
  `--userns=keep-id:uid=1000,gid=1000` (mesmas demais flags/imagem)
  foram rejeitados pelo daemon com `invalid USER mode` (saída 125) e
  **não criaram contêiner algum**; nenhuma outra variante foi tentada
  — em particular, nem `--privileged` nem `--pid=host`, que não estavam
  no conjunto aprovado e contornariam a restrição de `/proc`
  mascarado em vez de demonstrar o contrato.
- Pacotes (via `docker exec`, `apt-get update` +
  `apt-get install -y --no-install-recommends bubblewrap util-linux python3`):

  | Item | Evidência no contêiner |
  |---|---|
  | `bwrap` | `/usr/bin/bwrap`, bubblewrap `0.8.0` (`0.8.0-2+deb12u1`), pacote `bubblewrap`, SHA-256 `85580dd52ed366ece8844e90fa75ac7c4de8802963071344e123221fb9f6f11e` |
  | `prlimit` | `/usr/bin/prlimit`, util-linux `2.38.1` (`2.38.1-5+deb12u4`), pacote `util-linux`, SHA-256 `c8c5b515524d968b1296d062028a1eaf5eaf5d3c9d090a9db4824dc2f0845e71` |
  | `python3` | `/usr/bin/python3` → `python3.11`, Python `3.11.2`, pacote `python3-minimal`/`python3`, SHA-256 `9bee109da0dce17a7c9eeaca9f420cc6770a9fe143b9382d73bd22fe59b21a5f` |
  | `node`/`nodejs` | **ausentes** no contêiner (`command -v` vazio) — fora do conjunto de pacotes autorizado; ver §12.2 |

- Usuário: `useradd -m -u 1000 -s /bin/sh probe` →
  `uid=1000(probe) gid=1000(probe)`; todas as execuções do probe e do
  bridge foram como esse usuário (`docker exec --user 1000:1000`).
- Instalação aprovada (somente no contêiner):
  `docker cp workers/gubern-agent-bridge/gubern-agent-bridge gubern-front20-requal:/usr/local/bin/gubern-agent-bridge`,
  `chmod 0755`; SHA-256 no contêiner
  `fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b`
  (idêntico ao da fonte e ao registrado na §11.1) e
  `--version` → `gubern-agent-bridge 0.1.0`.
- Destruição: ao final, `docker rm -f gubern-front20-requal` (e
  nenhum contêiner `gubern-front20-requal-userns` existia); a
  listagem posterior por esse nome retornou vazia. Fixtures, scripts
  de harness e workspaces de demonstração viviam somente dentro do
  contêiner e foram destruídos com ele; nenhum perfil real foi
  versionado.

### 12.2 Probe no contêiner: código real não executado; vetor fiel bloqueado por duas causas independentes

**O probe pelo código real (`probeSandboxTools`/`gubern runner
doctor`, a partir do build deste repositório) não foi executado no
contêiner.** O padrão do código anterior exige um runtime Node.js
para rodar esse código, e Node.js está **fora** do conjunto de
pacotes cuja instalação foi autorizada para o contêiner (§12.1);
instalá-lo ou copiá-lo para dentro teria excedido a aprovação.
Portanto **nenhum probe verde pelo código real é alegado** neste
arranjo, e a réplica abaixo — por mais fiel que seja ao vetor — não
converte nada em verde, no mesmo padrão honesto das §§2/10. No host,
o código real segue como antes: o baseline desta frente no worktree
dedicado sobre a `main` `3088830` registrou `probeSandboxTools`
indisponível (`available: false`, tetos derivados `--nproc=252` no
E12 e `--nproc=255` no B11 daquela execução; 182 testes, 179 pass,
3 skips E12/S12/B11), sem alegação de sandbox.

Foi executado como UID 1000, dentro do contêiner, uma **réplica fiel
em Python do vetor exato** de `probeSandboxTools`
(`src/sandbox-runner.ts`): baseline = contagem de processos do UID
1000 em `/proc` do contêiner (**1**), teto `--nproc=9:9`
(baseline + o `process_limit: 8` fixo do probe), demais limites
idênticos (`--cpu=5:5`, `--as=536870912:536870912`,
`--fsize=1048576:1048576`, `--nofile=128:128`) e os mesmos argumentos
de `baseSandboxArguments`, executando `/usr/bin/true` num diretório
temporário do tipo `gubern-sandbox-probe-*`. Sysctls observados no
contêiner: `kernel.unprivileged_userns_clone=1`,
`user.max_user_namespaces=55127`. Resultados:

| Execução (UID 1000, no contêiner) | Resultado |
|---|---|
| Vetor exato do probe (`prlimit` com `--nproc=9:9` + `bwrap` completo + `/usr/bin/true`) | **exit 1** — `bwrap: Creating new namespace failed: Resource temporarily unavailable` |
| Mesmo vetor **sem** `--nproc` | **exit 1** — `bwrap: Can't mount proc on /newroot/proc: Operation not permitted` |
| `prlimit` (com `--nproc=9:9`) + `/usr/bin/true` direto, sem `bwrap` | exit 0 (nenhum clone de namespace envolvido) |
| Argumentos completos do `bwrap` **sem** `--proc` (e sem `prlimit`) | exit 0 |
| `bwrap` mínimo com `--unshare-user --unshare-pid` **sem** `--proc` | exit 0 |
| `bwrap` mínimo só com `--unshare-user` **com** `--proc /proc` | exit 0 |
| `bwrap` mínimo com `--unshare-user --unshare-pid` **com** `--proc /proc` (+`--dev /dev`) | **exit 1** — `Can't mount proc on /newroot/proc: Operation not permitted` |

Estreitamento (bissecção somente-leitura do mesmo vetor, executando
apenas `/usr/bin/true`, como nas frentes anteriores): remover
individualmente `--cap-drop ALL`, `--size`/`--tmpfs`, `--new-session`
ou `--die-with-parent` **não** mudou o `EPERM` de montar `/proc`;
remover só `--proc` o elimina. Leitura, com as duas causas
independentes e cada uma suficiente:

- **(B1) Teto `--nproc` (`EAGAIN` na criação de namespaces).** O
  baseline derivado do `/proc` **do contêiner** é 1 (teto 9), mas a
  contagem do kernel para o UID real 1000 — que no arranjo aprovado
  é o mesmo UID 1000 do host (237 processos visíveis do UID no
  `/proc` do host no instante da coleta, fora do `/proc` do
  contêiner) — já excede esse teto quando o `bwrap` clona
  namespaces sob `prlimit`. É a mesma classe de explicação já
  registrada nas §§2/10 para este host, agora com baseline de
  contêiner em vez de baseline de host; registrada como inferência
  forte a partir dos contadores observados e do `EAGAIN`, não como
  contagem do kernel diretamente lida. Elevar o teto ou trocar a
  fonte do baseline seria mudar o probe/o contrato — **não** foi
  feito.
- **(B2) `--unshare-pid` + `--proc /proc` (`EPERM` ao montar
  `/proc`).** Sem o teto, a criação de namespaces passa, mas montar
  um `proc` novo para o PID namespace aninhado é negado no
  contêiner: o `/proc` do contêiner carrega sobreposições mascaradas
  do Docker (visíveis no `mountinfo` do contêiner, ex.:
  `/proc/bus`, `/proc/fs`, `/proc/irq` e arquivos `/null` em
  `/proc/kcore` etc.), condição sob a qual o kernel recusa montar
  `proc` revelador num namespace de PID descendente. É uma
  propriedade do **arranjo Docker**, não uma prova sobre hosts sem
  esse mascaramento — e nenhum contorno (`--privileged`,
  `--pid=host`, remoção de `--proc` ou de `--unshare-pid` do
  contrato) foi usado para alegar suporte, porque cada um alteraria
  o sandbox do contrato ou excederia as flags aprovadas.

Consequência, sem ambiguidade: **não há probe verde neste arranjo**
— nem pelo código real (não executado no contêiner), nem pela
réplica fiel (bloqueada por B1 e, isolada dela, por B2). Os sucessos
diagnósticos (sem `--nproc`, sem `--proc`, sem `prlimit`) **não**
convertem o probe em verde nem são alegação de suporte de sandbox,
pelo mesmo critério das §§2/10.

### 12.3 Bridge instalado: identidade efêmera e comportamento direto (sem sandbox)

Registro dos 9 itens de `docs/42` §4 **para a instalação efêmera
desta frente** (preenchido quanto ao objeto que existiu no
contêiner; a conclusão de qualificação está em §12.4):

| # | Critério de `docs/42` §4 | Estado nesta frente (contêiner efêmero) |
|---|---|---|
| 1 | Identidade | `gubern-agent-bridge`, classe **A** — programa instalado em `/usr/local/bin/gubern-agent-bridge` somente dentro do contêiner descartável (§12.1) |
| 2 | Procedência | Fonte versionada `workers/gubern-agent-bridge/gubern-agent-bridge` neste repositório (Frente 19/ADR-0033, §11.1), copiada por `docker cp`; ferramentas de sistema por pacotes Debian registrados em §12.1 (`dpkg -S`) |
| 3 | Versão exata | `gubern-agent-bridge 0.1.0` auto-reportada e conferida no contêiner; `bwrap` 0.8.0, `prlimit` 2.38.1, Python 3.11.2 auto-reportados |
| 4 | Digest SHA-256 | Bridge `fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b` conferido dentro do contêiner (== §11.1); digests das ferramentas em §12.1 |
| 5 | Instalação | `/usr/local/bin/gubern-agent-bridge` executável **somente no contêiner efêmero, já destruído** — não é uma instalação num host-alvo persistente da fase 2 |
| 6 | Auditor | Agente principal (arquitetura/git/QA) da Frente 20, sobre a `main` `3088830`, em 2026-12-15; execução direta pelo agente principal, sem subagentes e sem segredos |
| 7 | Evidência | Esta seção: comandos de instalação/digest/versão, réplica do probe e bissecção (§12.2), cenários diretos com contadores (§12.3) |
| 8 | Escopo/limites | Sem revisão linha a linha da fonte além da auditoria já registrada (B6/§11.2), sem probe pelo código real nem adapter no contêiner, sem sandbox do contrato (B1/B2), sem rede/credenciais/provider; fixtures somente nos workspaces temporários do contêiner |
| 9 | Re-auditoria | A própria **destruição** do contêiner, qualquer mudança de digest/versão/arranjo/host ou do runtime Python invalida este registro para fins de fase 2; uma fase 2 exigirá instalação persistente re-auditada num host-alvo nomeado |

Comportamento **direto** (subprocesso, **sem** sandbox e sem adapter)
do programa instalado, como UID 1000, com escopo-fixture
`effect_scope = b*64` (chave esperada independente
`SHA-256(escopo ":" "append-record")` =
`f2a433677ee934b133ab4a1e4f8db251d35239fd4f389e8295f77b9343abb0f3`).
Contadores lidos pelo harness após cada execução, fora dos frames do
worker: linhas de `.gubern-worker/effects.ndjson` (efeitos por chave),
fases/linhas de `.gubern-worker/effect-journal.jsonl`,
`.gubern-worker` ausente nos malformados, e **0** sessões de runtime,
**0** spawns de host do adapter e **0** eventos de ledger no
contêiner — nenhum estado `.gubern` de runtime foi criado; o harness
executou o bridge instalado **12** vezes como subprocesso direto
(5 cenários com frames abaixo, 5 entradas malformadas, 1 argumento
inválido, 1 `--version`):

| Cenário direto no contêiner | Observado (frames = subprocessos; efeitos/journal = arquivos lidos pelo harness) |
|---|---|
| Tentativa inicial | exit 0; frames `tool` (completed, chave esperada) + `result` (succeeded, escopo ecoado, `effect_keys=[chave]`); journal `started→completed`; **efeitos=1** |
| Retry com `completed` | exit 0; primeiro frame `reconciliation` (`completed`), sem `tool`; journal inalterado (2 linhas); **efeitos=1** (sem repetição) |
| Inicial com efeito forçado a falhar (`effects.ndjson` como diretório) | exit 0; `tool`/`result` failed; journal `started→failed`; **efeitos=0** |
| Retry sobre `failed` (diretório removido) | exit 0; `reconciliation` (`failed`) primeiro, depois `tool` completed; journal `started→failed→started→completed`; **efeitos=1** sob a mesma chave |
| Retry sobre journal só com `started` (`unknown`) | exit 0; `reconciliation` (`unknown`) primeiro, sem `tool`; journal inalterado (1 linha); **efeitos=0** |
| Malformados: JSON inválido, `protocol` v1, stdin vazio, sem `effect_scope`, retry sem `attempt_id` | todos exit 2, stdout vazio, **`.gubern-worker` não criado** |
| `--bogus` / `--version` | exit 2 sem stdout / exit 0 com `gubern-agent-bridge 0.1.0` |

Leitura contra o checklist da §5 (`docs/42` §6), **somente no
âmbito direto neste contêiner**: os itens 1–9 ficaram demonstrados
**diretamente e sem sandbox** (eco de escopo no `result`; chave por
operação conferida contra o valor independente e escopo malformado
rejeitado; journal `started` antes do desfecho no arquivo;
desfecho/`unknown` pelo journal; reconciliação como primeiro frame
com um desfecho por chave; `completed` sem novo efeito; `failed`
uma vez; `unknown` sem novo efeito no nível do bridge; entradas
malformadas fail-closed no programa). Os itens 4, 8 e 9 têm ainda a
contraparte de adapter no host (B8–B10/E5–E6, sem sandbox real), que
este contêiner **não** reproduziu. Os itens **10 (sessão v4 /
`runtime:v4:*`) e 11 (`effect_attestation`) não foram demonstrados
no contêiner**: sem Node não houve adapter, sessão ou ledger nele
(contadores zero acima); no host eles seguem demonstrados somente
via adapter com hosts/probe injetados (B7–B10), com o B11 de sandbox
real em skip honesto pelo probe do host. Item 12 preservado: o
journal é cooperação do worker; a contagem de efeitos acima veio dos
arquivos de efeito lidos pelo harness após os subprocessos, nunca da
saída autodeclarada da CLI — e nada disso é apresentado como prova
atrás do sandbox do contrato, que B1/B2 bloquearam. Nenhuma rede ou
credencial foi usada nestes cenários (programa sem módulos de
rede/segredos, auditoria B6 da §11.2); operação **sem rede atrás do
sandbox** (namespace de rede do contrato) permanece não demonstrada
neste arranjo.

### 12.4 Critérios de aceite da Frente 20 e veredito

- **(1) Host nomeado + instalação aprovada com digest/versão
  conferidos:** cumprido **para o contêiner efêmero nomeado** desta
  frente (§12.1), com o contêiner destruído ao final — uma instalação
  destruída não qualifica host algum para a fase 2.
- **(2) Probe verde pelo código real, ou bloqueio honesto:** probe
  pelo código real **não executado** no contêiner (Node fora do
  conjunto autorizado) e réplica fiel do vetor **bloqueada** por duas
  causas independentes nomeadas (B1 `EAGAIN` sob `--nproc`; B2
  `EPERM` em `--unshare-pid`+`--proc` sobre o `/proc` mascarado do
  Docker), §12.2. Nenhuma alegação de sandbox.
- **(3) Tabela dos 9 itens completa e checklist demonstrado atrás do
  sandbox com contadores:** tabela preenchida para a instalação
  efêmera (§12.3); checklist demonstrado **somente direto, sem
  sandbox e sem adapter** nos itens 1–9, e **não** demonstrado no
  contêiner nos itens 10–11 e em nenhum item **atrás do sandbox do
  contrato** (B1/B2). Contadores independentes coerentes dentro do
  âmbito direto declarado (efeitos/journal por arquivo; sessões,
  spawns de host e eventos de ledger zero no contêiner).
- **(4) §7 sem PENDENTE somente se (1)–(3) verdes:** **não** — os
  campos worker/host da §7 permanecem **PENDENTE** com os bloqueios
  nomeados (instalação destruída, probe verde pelo código real não
  obtido no contêiner, sandbox do contrato bloqueado).
- **(5) Gates:** baseline e pós-mudança registrados em
  `docs/34-agent-handoff.md` (frente documental; contagens de testes
  inalteradas, sem `package-lock.json` versionado).

**Veredito: não qualificado.** A Frente 20 deixa evidência nova e
útil — a instalação aprovada confere digest/versão e o programa
instalado se comporta conforme o contrato v2 em execução direta
numa imagem Debian limpa como UID 1000 — mas não fecha nenhum dos
dois bloqueios que as Frentes 17/18 já haviam nomeado no host
(probe verde pelo código real; demonstração atrás do sandbox do
contrato), apenas os reproduz num arranjo Docker efêmero por causas
adicionais e independentes (B1/B2). A fase 2 (P1–P10) continua não
executável e nenhuma frente posterior está autorizada por este
registro.

### 12.5 O que esta frente não fez (fronteiras)

- Nenhum acesso a `firmvs`, `dialogix-vps` ou qualquer host
  produtivo; nenhuma instalação/escrita em `/usr` do host local
  `nb-mauriliovilela`; nenhuma elevação que alterasse probe, tetos
  de processos, argumentos de sandbox ou qualquer contrato — as
  variantes executadas foram diagnósticas e rotuladas como tais.
- Nenhuma mudança em `src/`, `test/`, `contracts/`, `config/`,
  `README.md` ou `scripts/validate-blueprint.sh`; nenhum perfil real
  versionado; nenhum comando `runtime` sobre estado real e nenhum
  `.gubern` real tocado; nenhum segredo lido ou delegado.
- Nenhuma execução de P1–P10 (fase 2), nenhum `automatic_retry` em
  perfil real (P8 intocado), nenhuma promoção do v2 a obrigatório,
  nenhum provider/rede/credencial/egress (GUB-008/GUB-013), nenhum
  reconnect/resume (GUB-016), nenhum auto-start/serviço de sistema.
- A frente corretiva exata está definida em
  `docs/34-agent-handoff.md` (“Próxima workstream exata”): uma nova
  requalificação somente com decisão de entrada nova do operador
  sobre o arranjo (runtime Node do código real presente no host-alvo
  descartável/persistente aprovado **e** ausência do mascaramento de
  `/proc` em contêiner — ou arranjo equivalente aprovado — sem
  alterar probe/contrato), antes de qualquer alegação de qualificado.
  (Era a definição executada pela Frente 21, registrada na §13.)

## 13. Registro da Frente 21 — requalificação corretiva em contêiner persistente tentada e não concluída

A Frente 21 executou a requalificação corretiva definida no handoff
sob **aprovação humana explícita exata do operador, antes de qualquer
escrita**, e concluiu que ela **não se completou**: os bloqueios do
*arranjo* da Frente 20 (B1/B2) foram corrigidos no novo arranjo
aprovado e a instalação do bridge é **persistente** (o contêiner foi
mantido UP por instrução expressa), mas o probe pelo **código real**
continuou vermelho por causa residual nova e isolada (B3) e o adapter
atrás do sandbox não pôde demonstrar o checklist. O registro
histórico das §§1–12 permanece intacto; esta seção é o registro novo.
Nenhuma alegação muda: sem probe verde pelo código real e sem o
checklist atrás do sandbox do contrato, a fase 2 continua **não
executável** e GUB-005 permanece parcial.

### 13.1 Arranjo aprovado, comando literal, riscos/limites e instalação persistente

Limites aprovados e cumpridos nesta frente: host-alvo **somente** o
contêiner Docker local **persistente nomeado** abaixo (criado para
esta requalificação e **mantido UP ao final**, para a fase 2 — não
destruído); **proibido** acessar o VPS do FIRMVS, `dialogix-vps` ou
qualquer host produtivo (nenhum acesso foi feito) e proibido escrever
em `/usr` do host local `nb-mauriliovilela` (nenhuma escrita em `/usr`
do host foi feita — toda instalação ocorreu dentro do contêiner);
acesso via `docker exec` e artefatos via `docker cp`, incluindo o
build do repositório necessário ao código real; pacotes/runtimes
somente `nodejs` v22 da imagem base, `bubblewrap`, `util-linux` e
`python3` (§13.1); instalação aprovada somente dentro do contêiner,
com o SHA-256 conferido (§13.1). Write set estritamente documental:
este documento (`docs/43`, inclusive a §7), `docs/42` §12, `docs/11`,
`docs/25` e `docs/34-agent-handoff.md` (com a próxima frente exata
definida). `README.md` fora do write set; nenhum fixture, perfil real
ou `package-lock.json` versionado.

Comando `docker run` exato do contêiner (registrado literalmente
conforme a aprovação; `--privileged` e `--pid=host` **não** usados):

```bash
docker run -d --name gubern-qual-front21 --security-opt systempaths=unconfined --security-opt seccomp=unconfined --security-opt apparmor=unconfined node:22-bookworm-slim sleep infinity
```

- Imagem: `node:22-bookworm-slim`, digest
  `sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070`;
  contêiner `gubern-qual-front21` (`ec55b8c1eca0…` na criação),
  `Debian GNU/Linux 12 (bookworm)`, kernel do host
  `Linux 7.0.0-42-generic x86_64`. O run foi aceito pelo daemon
  (exit 0); `docker inspect` posterior lista
  `Privileged=false`, `PidMode` vazio (sem host) e
  `SecurityOpt=["seccomp=unconfined","apparmor=unconfined"]` — o
  efeito observável de `systempaths=unconfined` neste arranjo é o
  `/proc` **sem submontagens mascaradas** relatado na §13.2 (uma
  única linha de montagem `/proc` no `mountinfo`), ao contrário do
  `/proc` mascarado da Frente 20.
- **Riscos e limites do arranjo (registrados, sem alegação de
  suporte):** `seccomp=unconfined`/`apparmor=unconfined` enfraquecem
  o isolamento do próprio contêiner — aceitável somente porque ele é
  local, sem volumes/socket do host montados, sem credenciais e com
  dados apenas de fixture; o contêiner tem a rede padrão do Docker
  (usada somente pelo `apt` dos pacotes aprovados — a operação sem
  rede *atrás do sandbox do contrato* é o namespace do `bwrap`, não
  demonstrada nesta frente, §13.2); o UID 2000 interno não tem
  remapeamento de user namespace no `docker run` aprovado (não
  compartilhar o UID 1000 do host era o requisito, cumprido: o
  baseline do probe dentro do contêiner foi 2 processos); o PID 1 é
  `sleep infinity`, que **não colhe processos zumbis** — execuções
  `bwrap` bem-sucedidas da bissecção deixaram monitores `bwrap`
  zumbis filhos do PID 1 (10 contados em uma medição; efeito
  secundário registrado na §13.2), removíveis por `docker restart`
  com a instalação persistida (conferido duas vezes).
- Usuário: `useradd -m -u 2000 -s /bin/sh gubernqual` dentro do
  contêiner → `uid=2000(gubernqual) gid=2000(gubernqual)`; todas as
  execuções do probe, do bridge e do harness no contêiner foram como
  esse usuário (`docker exec --user gubernqual:gubernqual`).
- Pacotes (via `docker exec`, `apt-get update` +
  `apt-get install -y --no-install-recommends bubblewrap util-linux python3`;
  dependências automáticas do apt):

  | Item | Evidência no contêiner |
  |---|---|
  | `node`/`nodejs` | `/usr/local/bin/node`, **v22.24.0** (`node --version`), SHA-256 `72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e` — da imagem base oficial, sem instalação adicional |
  | `bwrap` | `/usr/bin/bwrap`, bubblewrap `0.8.0`, pacote `bubblewrap`, SHA-256 `85580dd52ed366ece8844e90fa75ac7c4de8802963071344e123221fb9f6f11e` |
  | `prlimit` | `/usr/bin/prlimit`, util-linux `2.38.1`, pacote `util-linux`, SHA-256 `c8c5b515524d968b1296d062028a1eaf5eaf5d3c9d090a9db4824dc2f0845e71` |
  | `python3` | `/usr/bin/python3` → `python3.11`, Python `3.11.2`, pacote `python3-minimal`/`python3`, SHA-256 de `/usr/bin/python3.11` `9bee109da0dce17a7c9eeaca9f420cc6770a9fe143b9382d73bd22fe59b21a5f` |

- Build do repositório copiado para dentro do contêiner (build no
  host a partir da `main` `1572a29`, baseline §13.4; nenhum
  `npm install` dentro do contêiner): `docker cp` de `package.json`,
  `dist/`, `node_modules/yaml` (única dependência de runtime) e da
  fonte do bridge para `/home/gubernqual/gubern/`, propriedade do
  `gubernqual`. Scripts de harness/bissecção e fixtures viveram
  somente dentro do contêiner (home do `gubernqual`); nenhum perfil
  real foi versionado.
- Instalação persistente aprovada (somente no contêiner):
  `docker cp workers/gubern-agent-bridge/gubern-agent-bridge gubern-qual-front21:/usr/local/bin/gubern-agent-bridge`,
  `chmod 0755`; SHA-256 no contêiner
  `fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b`
  (idêntico ao da fonte e ao registrado na §11.1) e `--version` →
  `gubern-agent-bridge 0.1.0`. A instalação **persistiu** a dois
  `docker restart` executados para limpar zumbis de medição
  (digest/versão reconferidos após cada um). Ao final desta frente o
  contêiner foi deixado **UP e limpo** pelo último restart, com a
  instalação reconferida — **não destruído**, por instrução expressa
  da aprovação, para a fase 2/frente corretiva seguinte.

### 13.2 Probe no contêiner: código real vermelho por B3; arranjo B1/B2 corrigido (vetor fiel verde)

**O probe pelo código real (`probeSandboxTools` importado do `dist`
copiado e `gubern runner doctor` via CLI, ambos como `gubernqual`
UID 2000 no contêiner) retornou indisponível nas duas vias**, mesmo
após restart com o estado de processos limpo (somente o `sh` do
`docker exec` como UID 2000 antes do Node):

- `probeSandboxTools`: `{"available":false,"detail":"Sandbox
  indisponível ou user namespaces bloqueados: Command failed:
  /usr/bin/prlimit --cpu=5:5 --as=536870912:536870912
  --nproc=10:10 … -- /usr/bin/bwrap …"}` (baseline 2 processos +
  margem fixa 8 do probe; detalhe truncado pelo próprio código).
- `gubern runner doctor`: exit 1 com o mesmo detalhe
  (`Erro: Sandbox indisponível … --nproc=10:10 …`), a partir de uma
  fixture mínima de projeto (`gubern.yaml`) somente dentro do
  contêiner.

Réplica do vetor exato do probe disparada **de um processo Node**
capturou o stderr completo que o detalhe truncado esconde:
`bwrap: Can't fork for pid 1: Resource temporarily unavailable`
(`EAGAIN`), com `baseline=2`, `--nproc=10` e
`nodeThreadsViaProc=7` (threads do próprio processo Node em
`/proc/self/task` já no startup, antes da threadpool). Medições de
threads do processo Node no contêiner: **7** no startup; **11** após
uma operação de E/S assíncrona (threadpool libuv populada:
`node, DelayedTaskSche, node×5, libuv-worker×4`); **8** com o
diagnóstico `UV_THREADPOOL_SIZE=1`. Variantes diagnósticas de
lançamento (`--single-threaded`, `--efficiency-mode`, desligar
compilação concorrente do V8) **não** reduziram as 7 threads de
startup nem fizeram o vetor passar — registradas como diagnóstico,
não como alteração de contrato nem alegação.

Em contraste, a **réplica fiel do mesmo vetor disparada de Python**
(processo de 1 thread, mesmos limites `--nproc=10:10` derivados do
baseline 2 e mesmos argumentos de `baseSandboxArguments`, executando
`/usr/bin/true`), como UID 2000 após restart limpo: **vetor exato
exit 0**; sem `--nproc` exit 0; `prlimit` direto exit 0; argumentos
completos sem `--proc` exit 0; mínimo `--unshare-user` com `--proc`
exit 0; mínimo `--unshare-user --unshare-pid` com `--proc` exit 0 —
inclusive com `prlimit --nproc` de 10 a 1024 sobre esse mínimo.
Sysctls no contêiner: `kernel.unprivileged_userns_clone=1`,
`user.max_user_namespaces=55127`. O `mountinfo` do contêiner tem
**uma única** linha de montagem `/proc` (a principal), sem as
sobreposições mascaradas da Frente 20, e a contagem de processos do
UID 2000 dentro do contêiner era 2 (sh + processo medidor).

Leitura, com as três causas separadas:

- **(B1 corrigido) Compartilhamento de UID.** O teto `--nproc` não
  é mais consumido por centenas de processos do UID 1000 do host
  (causa da Frente 20): com UID 2000 dedicado, o baseline é 2 e o
  mesmo teto 10 comporta o vetor fiel completo quando o processo
  pai tem 1 thread (Python, exit 0).
- **(B2 corrigido) `/proc` mascarado.** Montar `proc` para o PID
  namespace aninhado não é mais negado: o vetor completo com
  `--unshare-pid` + `--proc /proc` passa em Python (exit 0), e o
  `mountinfo` confirma o `/proc` sem submontagens no arranjo
  `systempaths=unconfined` aprovado. Nenhum contorno
  (`--privileged`, `--pid=host`, remoção de `--proc`/`--unshare-pid`)
  foi usado ou necessário para essa leitura.
- **(B3 residual, nova) Threads do processo-pai Node vs baseline
  por processos.** O kernel aplica `RLIMIT_NPROC` contando *tasks*
  (threads inclusas) do UID real; `getCurrentRealUidProcessCount`
  (`src/sandbox-runner.ts`) conta apenas *processos* (entradas
  numéricas de `/proc`, i.e. threads principais) e o probe soma a
  margem fixa `process_limit: 8`. O processo Node do código real já
  nasce com 7 tasks (11 após a E/S assíncrona que o próprio probe
  faz), todas do mesmo UID 2000: somadas ao `sh` envolvente e ao
  `prlimit`/`bwrap`, elas consomem quase todo o teto 10 antes de o
  `bwrap` clonar o monitor e o PID 1 aninhado — daí o
  `Can't fork for pid 1: EAGAIN`, mesmo com baseline limpo de
  processos e sem zumbis. A réplica em Python (1 thread, mesmo teto)
  passa, o que isola a contagem de threads do pai Node como a
  variável causal; registrada como inferência forte a partir dos
  contadores observados e do `EAGAIN` capturado, não como leitura
  direta do contador do kernel. Corrigir a contagem (contar tasks)
  ou a margem é mudança em `src/`/contrato do probe — **fora** do
  write set documental desta frente e não autorizada na aprovação;
  **não** foi feita, nem o teto foi elevado para forçar verde.
- **Efeito secundário observado (zumbis/PID 1).** Cada execução
  `bwrap` bem-sucedida da bissecção deixou um monitor zumbi filho
  do PID 1 `sleep` (que não colhe órfãos): 10 zumbis do UID 2000
  contados após a bissecção, inflando o baseline por processos
  (a tentativa do adapter na §13.4 mediu `--nproc=20`, baseline
  12). Isso **não** explica a primeira falha do probe pós-restart
  limpo (baseline 2, zero zumbis antes), mas degradaria medições
  subsequentes; foi mitigado por `docker restart` (instalação
  persistente reconferida). Num host com init real os zumbis são
  colhidos pelo PID 1; no contêiner persistente, reiniciar antes de
  medir é o procedimento até a frente corretiva prover init/arranjo
  próprio, se aprovado.

Consequência, sem ambiguidade: **não há probe verde pelo código real
neste arranjo** — as duas vias reais falham fechadas e a causa é B3,
isolada por contraste com a réplica fiel verde. Os sucessos da
réplica em Python provam que B1/B2 do *arranjo* foram corrigidos;
**não** convertem o probe em verde nem são alegação de suporte de
sandbox pelo código real, pelo mesmo critério das §§2/10/12.

### 13.3 Bridge instalado persistente: identidade e comportamento direto (sem sandbox)

Registro dos 9 itens de `docs/42` §4 **para a instalação persistente
desta frente** (preenchido quanto ao objeto que existe no contêiner
nomeado mantido UP; a conclusão de qualificação está em §13.4):

| # | Critério de `docs/42` §4 | Estado nesta frente (contêiner persistente) |
|---|---|---|
| 1 | Identidade | `gubern-agent-bridge`, classe **A** — programa instalado em `/usr/local/bin/gubern-agent-bridge` somente dentro do contêiner nomeado `gubern-qual-front21` (§13.1) |
| 2 | Procedência | Fonte versionada `workers/gubern-agent-bridge/gubern-agent-bridge` neste repositório (Frente 19/ADR-0033, §11.1), copiada por `docker cp`; ferramentas de sistema por pacotes Debian e Node da imagem base oficial registrados em §13.1 (`dpkg -S`) |
| 3 | Versão exata | `gubern-agent-bridge 0.1.0` auto-reportada e conferida no contêiner (inclusive após restarts); Node v22.24.0, `bwrap` 0.8.0, `prlimit` 2.38.1, Python 3.11.2 auto-reportados |
| 4 | Digest SHA-256 | Bridge `fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b` conferido dentro do contêiner (== §11.1); digests das ferramentas e do Node em §13.1 |
| 5 | Instalação | `/usr/local/bin/gubern-agent-bridge` executável **somente no contêiner persistente nomeado, mantido UP ao final** — instalação persistente para a fase 2/frente corretiva, mas **não** um host com probe verde pelo código real (§13.2), nem host produtivo, nem `/usr` do host local |
| 6 | Auditor | Agente principal (arquitetura/git/QA) da Frente 21, sobre a `main` `1572a29`, em 2026-12-15; execução direta pelo agente principal, sem subagentes e sem segredos |
| 7 | Evidência | Esta seção: comando literal e instalação (§13.1), probe real/réplica/bissecção de threads (§13.2), cenários diretos com contadores (§13.3) e tentativa do adapter (§13.4) |
| 8 | Escopo/limites | Sem revisão linha a linha da fonte além da auditoria já registrada (B6/§11.2), sem sandbox do contrato (B3), sem rede/credenciais/provider; fixtures somente na home do `gubernqual` dentro do contêiner |
| 9 | Re-auditoria | Qualquer mudança de digest/versão/arranjo/host ou do runtime Python/Node invalida este registro para fins de fase 2 (a fase 2 reconfere digest/versão — P10); restart por si só não invalidou (instalação reconferida), mas zumbis acumulados exigem restart antes de novas medições |

Comportamento **direto** (subprocesso, **sem** sandbox e sem adapter)
do programa instalado, como UID 2000, com escopo-fixture
`effect_scope = b*64` (chave esperada independente
`SHA-256(escopo ":" "append-record")` =
`f2a433677ee934b133ab4a1e4f8db251d35239fd4f389e8295f77b9343abb0f3`).
Contadores lidos pelo harness após cada execução, fora dos frames do
worker: linhas de `.gubern-worker/effects.ndjson` (efeitos por chave),
fases/linhas de `.gubern-worker/effect-journal.jsonl`,
`.gubern-worker` ausente nos malformados, e **0** sessões de runtime
no root direto — nenhum estado `.gubern` de runtime foi criado; o
harness executou o bridge instalado **13** vezes como subprocesso
direto (5 cenários com frames abaixo, 6 entradas malformadas, 1
argumento inválido, 1 `--version`):

| Cenário direto no contêiner | Observado (frames = subprocessos; efeitos/journal = arquivos lidos pelo harness) |
|---|---|
| Tentativa inicial | exit 0; frames `tool` (completed, chave esperada) + `result` (succeeded, escopo ecoado, `effect_keys=[chave]`); journal `started→completed`; **efeitos=1** |
| Retry com `completed` | exit 0; primeiro frame `reconciliation` (`completed`), sem `tool`; journal inalterado (2 linhas); **efeitos=1** (sem repetição) |
| Inicial com efeito forçado a falhar (`effects.ndjson` como diretório) | exit 0; `tool`/`result` failed; journal `started→failed`; **efeitos=0** |
| Retry sobre `failed` (diretório removido) | exit 0; `reconciliation` (`failed`) primeiro, depois `tool` completed; journal `started→failed→started→completed`; **efeitos=1** sob a mesma chave |
| Retry sobre journal só com `started` (`unknown`) | exit 0; `reconciliation` (`unknown`) primeiro, sem `tool`; journal inalterado (1 linha); **efeitos=0** |
| Malformados: JSON inválido, `protocol` v1, sem `effect_scope`, `effect_scope` malformado, retry sem `attempt_id`, stdin vazio | todos exit 2, stdout vazio, **`.gubern-worker` não criado** |
| `--bogus` / `--version` | exit 2 sem stdout / exit 0 com `gubern-agent-bridge 0.1.0` |

Leitura contra o checklist da §5 (`docs/42` §6), **somente no
âmbito direto neste contêiner**: os itens 1–9 ficaram demonstrados
**diretamente e sem sandbox** como UID 2000 (mesma leitura da §12.3,
agora sobre a instalação persistente). Os itens **10 (sessão v4 /
`runtime:v4:*`) e 11 (`effect_attestation`) não foram demonstrados
atrás do sandbox no contêiner**: a tentativa pelo adapter falhou
fechada no portão do probe antes de criar sessão (§13.4). Item 12
preservado: o journal é cooperação do worker; a contagem de efeitos
veio dos arquivos lidos pelo harness após os subprocessos, nunca da
saída autodeclarada — e nada disso é apresentado como prova atrás do
sandbox do contrato, que B3 bloqueou. Operação **sem rede atrás do
sandbox** (namespace de rede do contrato) permanece não demonstrada
neste arranjo.

### 13.4 Adapter real atrás do sandbox: tentativa fail-closed no portão do probe; critérios e veredito

Foi tentado, somente dentro do contêiner e como UID 2000, o adapter
real `SandboxedNdjsonRuntimeAdapter` (host sandboxed e probe reais
do `dist` copiado, sem injeção de host/probe) com perfil fixture de
estado próprio (worktree gerenciado + metadados + `runner-profiles.yaml`
0600, no padrão da suíte B11): executável
`/usr/local/bin/gubern-agent-bridge` (o programa **instalado**),
`args ["--protocol","gubern.runtime.v2"]`, `protocol_version: 2`,
limites do padrão B11. Resultado: `start` **falhou fechado** —
`Sandbox indisponível … Command failed: /usr/bin/prlimit …
--nproc=20:20 …` (baseline 12 processos naquele ponto da sequência,
inflado pelos zumbis da bissecção registrados na §13.2; a falha é a
mesma B3 medida limpa com baseline 2/`--nproc=10`) — antes de criar
sessão, spawn ou efeito. Contadores após a tentativa, lidos da
fixture: **sessões=0, efeitos do worker ausentes, journal ausente,
ledger ausente**. Como o adapter exige o probe também para derivar
tentativas, nenhuma cadeia v4 atrás do sandbox é alcançável no
contêiner enquanto o probe pelo código real estiver vermelho; os
itens 10–11 do checklist no contêiner seguem não demonstrados (no
host, apenas via adapter com host/probe injetados — B7–B10, §11.2).

- **(1) Host persistente nomeado + instalação aprovada com
  digest/versão conferidos:** cumprido para o contêiner nomeado
  mantido UP (§13.1) — mas uma instalação persistente num host sem
  probe verde pelo código real **não qualifica** o worker para a
  fase 2.
- **(2) Probe verde pelo código real, ou bloqueio honesto:** probe
  pelo código real **executado e vermelho** nas duas vias
  (`probeSandboxTools` e `gubern runner doctor`, §13.2), com o erro
  completo capturado (`Can't fork for pid 1: EAGAIN`) e a causa
  isolada por contraste (réplica fiel em Python verde no mesmo
  arranjo/teto; threads do Node medidas; variantes de lançamento
  diagnósticas sem efeito). Nenhuma alegação de sandbox.
- **(3) Tabela dos 9 itens completa e checklist demonstrado atrás do
  sandbox com contadores:** tabela preenchida para a instalação
  persistente (§13.3); checklist demonstrado **somente direto, sem
  sandbox e sem adapter** nos itens 1–9, e **não** demonstrado no
  contêiner nos itens 10–11 e em nenhum item **atrás do sandbox do
  contrato** (B3). Tentativa do adapter real registrada fail-closed
  com contadores zero coerentes (§13.4).
- **(4) §7 sem PENDENTE somente se (1)–(3) verdes:** **não** — os
  campos worker/host da §7 permanecem **PENDENTE** com o bloqueio
  residual nomeado (B3: contagem de tasks do kernel vs baseline por
  processos do probe, a corrigir em frente própria de código).
- **(5) Gates:** baseline e pós-mudança registrados em
  `docs/34-agent-handoff.md` (frente documental; contagens de testes
  inalteradas, sem `package-lock.json` versionado).

**Veredito: não qualificado.** A Frente 21 corrige os dois bloqueios
do *arranjo* nomeados na Frente 20 — o UID dedicado elimina o
compartilhamento do UID 1000 do host (B1) e o `/proc` sem
mascaramento elimina o `EPERM` de montar `proc` (B2), ambos
evidenciados pelo vetor fiel completo verde no contêiner — e deixa
uma instalação persistente conferida num contêiner nomeado mantido
UP. O que continua faltando é exatamente o probe verde **pelo código
real**, agora por causa residual isolada e nomeada (B3): o binário
Node que executa o probe consome, em threads do mesmo UID, a margem
de processos que o probe lhe concede. A correção é de código
(contagem de tasks no baseline do probe, com ADR/testes próprios) —
fora do write set documental desta frente — e está definida como
frente exata no handoff, a executar sobre este mesmo contêiner
persistente (restart limpo antes de medir, conforme §13.2). A fase 2
(P1–P10) continua não executável.

### 13.5 O que esta frente não fez (fronteiras)

- Nenhum acesso ao VPS do FIRMVS, a `dialogix-vps` ou a qualquer host
  produtivo; nenhuma instalação/escrita em `/usr` do host local
  `nb-mauriliovilela`; nenhum `--privileged`/`--pid=host`; nenhuma
  elevação de teto de processos, alteração de argumentos do sandbox
  ou de qualquer contrato — as variantes executadas
  (`UV_THREADPOOL_SIZE`, flags do V8, tetos de `prlimit` da
  bissecção) foram **diagnósticas** e rotuladas como tais, nunca
  apresentadas como verde.
- Nenhuma mudança em `src/`, `test/`, `contracts/`, `config/`,
  `README.md` ou `scripts/validate-blueprint.sh`; nenhum perfil
  real versionado (perfil real só como fixture dentro do
  contêiner); nenhum comando `runtime` sobre estado real do host e
  nenhum `.gubern` real tocado; nenhum segredo lido ou delegado.
- Nenhuma execução de P1–P10 (fase 2), nenhum `automatic_retry` em
  perfil real (P8 intocado), nenhuma promoção do v2 a obrigatório,
  nenhum provider/rede/credencial/egress (GUB-008/GUB-013), nenhum
  reconnect/resume (GUB-016), nenhum auto-start/serviço de sistema.
- O contêiner `gubern-qual-front21` **não foi destruído**: foi
  reiniciado pela última vez para limpar os zumbis de medição e
  deixado UP com a instalação persistente reconferida, conforme a
  aprovação. A frente corretiva exata (correção do probe em frente
  própria de código sobre este contêiner persistente) está definida
  em `docs/34-agent-handoff.md` (“Próxima workstream exata”).

## 14. Registro da Frente 22 — correção do probe por tasks: probe verde pelo código real, qualificação ainda não concluída

A Frente 22 executou a frente de código exata definida no handoff
(correção mínima do probe + requalificação sobre o contêiner
persistente `gubern-qual-front21` mantido UP), em sessão autônoma de
sprint do operador (operador ausente; decisões de entrada registradas
abaixo, nenhuma implícita além da definição já fixada na Frente 21).
O registro histórico das §§1–13 permanece intacto; esta seção é o
registro novo. **Nenhuma alegação de fase 2:** P1–P10 não foram
executados, o Portão P8 não foi promovido e GUB-005 permanece parcial.

Decisões de entrada registradas (conforme a definição da frente):

1. **Desenho mínimo aprovado pela definição:** baseline do probe
   passando a contar *tasks* do UID real via `/proc/<pid>/task/*`
   (o exemplo fixado na definição da Frente 22), preservando o
   fail-closed de contagens ilegíveis; margem fixa, argumentos do
   sandbox (`--nproc`/`--proc`/`--unshare-pid`) e ausência de
   `--privileged`/`--pid=host` inalterados. Decisão formalizada na
   ADR-0034 (a correção toca o caveat de `docs/21`, atualizado).
2. **Contêiner:** reutilizado somente o contêiner persistente local
   já nomeado/aprovado nas Frentes 21–22 (`gubern-qual-front21`,
   UID 2000 `gubernqual`, Node v22 da imagem, `bwrap`, `prlimit`,
   `python3`), com restart limpo antes de cada medição (zumbis do
   PID 1 `sleep`, §13.2) e digest/versão do bridge reconferidos
   (item seguinte). Nenhum pacote/init adicional foi instalado;
   nenhum acesso a `firmvs`, `dialogix-vps`, host produtivo ou
   `/usr` do host local.
3. **Write set:** `src/sandbox-runner.ts` (somente a contagem do
   baseline), `test/sandbox-runner.test.ts` (testes do probe/baseline),
   ADR-0034, `docs/21` (caveat), este documento (§§7/14 e cabeçalho),
   `docs/42` §12, `docs/11`, `docs/25`, `README.md`, índice de ADRs,
   `scripts/validate-blueprint.sh` e o handoff. Artefatos de execução
   (build copiado, fixtures, harness) viveram somente dentro do
   contêiner, fora do repositório.

### 14.1 Reprodução de B3 antes da correção (evidência de regressão)

Com o build pré-correção da `main` copiado para dentro do contêiner
(`docker cp` de `dist/`+`package.json`, propriedade do `gubernqual`),
após restart limpo e como UID 2000:

- `selfTasks=11` (entradas de `/proc/self/task` do processo Node que
  media), baseline por processos=1 (a contagem antiga via somente o
  próprio processo como thread principal), teto derivado `--nproc=9:9`;
- `probeSandboxTools` importado do `dist`: `available:false` com o
  detalhe do `prlimit … --nproc=9:9 …` truncado pelo código — a mesma
  B3 da Frente 21 reproduzida limpa, antes da correção.

### 14.2 Correção implementada (ADR-0034)

`getCurrentRealUidProcessCount` (`src/sandbox-runner.ts`, nome
histórico mantido) soma agora, para cada processo do UID real
identificado em `/proc/<pid>/status`, as entradas numéricas de
`/proc/<pid>/task/*`. Preservados: recusa de UID/EUID 0; erro em
`Uid` ilegível; erro em contagem vazia de processo do próprio UID;
erro em `EACCES` do próprio UID (ou dono indeterminado); `ENOENT`
(contagem vazia por corrida de saída) e `EACCES` de outro UID como
ignorar/continuar, como antes. Raiz de `/proc` e UID injetáveis
somente para testes com fixture; nenhum chamador de produção os
passa. Testes novos em `test/sandbox-runner.test.ts`: contagem de
tasks multi-thread somente do UID (fixture sintética 3+1, outro UID
excluído), fail-closed em task/ vazio e em `Uid` ausente, recusa de
UID 0, e sanidade no `/proc` real. Nenhum outro arquivo de `src/`
foi alterado.

### 14.3 Probe verde pelo código real no contêiner persistente

Após a correção, com o novo build copiado para dentro do contêiner e
restart limpo antes de medir, como UID 2000, **sem** variáveis/flags
diagnósticas de threads:

- Import de `probeSandboxTools` do `dist` corrigido:
  `selfTasks=11`, `taskCountBaseline=11`, resultado
  `{"available":true,"tools":{"bwrap_path":"/usr/bin/bwrap","prlimit_path":"/usr/bin/prlimit"},"detail":"Bubblewrap, user/pid/network namespaces e limites prlimit disponíveis."}`
  — o baseline por tasks (11) substitui o baseline por processos (1)
  da §14.1 sob o mesmo processo Node pai.
- `gubern runner doctor` (CLI real, fixture mínima pré-existente no
  contêiner): exit 0, “Sandbox Linux disponível … Rede isolada,
  sistema base somente leitura, worktree gravável e limites de
  processo ativos.”
- Suíte B1–B11 dentro do contêiner (`node --test
  dist/test/runtime-real-bridge.test.js` como UID 2000, após restart
  limpo): **11 pass, 0 fail, 0 skipped** — incluindo B11 (bridge real
  atrás de `bwrap`/`prlimit` reais) executado, não mais skip honesto.
- No host local deste worktree, E12/S12/B11 executaram o sandbox
  real em rodadas isoladas dos três arquivos e na primeira suíte
  completa pós-correção (`npm run check`: 185 testes, 183 pass,
  2 skipped sem relação com o probe); em suítes completas repetidas
  sob carga paralela do mesmo UID, B11/E12 falharam de forma
  intermitente **fechados no probe** (`--nproc` derivado de ~1900
  tasks do host, margem fixa 8 consumida por spikes transitivos de
  processos de teste concorrentes), enquanto o probe isolado no
  mesmo host retornou `available:true` (baseline 1922 tasks).
  Registra-se como flake residual de carga deste host, coerente com
  o limite best-effort de `docs/21` (outros processos do UID podem
  consumir a margem) — distinto do verde determinístico observado
  no contêiner isolado e sem alegação de suporte além dos ambientes
  efetivamente executados e registrados. O resultado da CI é a
  verificação aplicável à integração.

Este é o primeiro probe verde **pelo código real** em qualquer
arranjo examinado (Frentes 17–21). Ele corrige B3; não é, por si só,
a qualificação do worker para a fase 2 (critérios de aceite abaixo).

### 14.4 Adapter real com o programa instalado atrás do sandbox (tentativa inicial)

Somente dentro do contêiner, como UID 2000, após restart limpo, o
harness pré-existente da Frente 21 (`adapter-attempt.mjs` na home do
`gubernqual`, fixture de estado próprio recriada pelo harness) foi
reexecutado contra o build corrigido: `SandboxedNdjsonRuntimeAdapter`
real (host sandboxed e probe reais, sem injeção), perfil fixture com
o executável **instalado** `/usr/local/bin/gubern-agent-bridge`,
`args ["--protocol","gubern.runtime.v2"]`, `protocol_version: 2`,
`process_limit: 64` (padrão B11). Resultado:

- `start` OK (sessão `1ebc5bf8-a749-4b33-a667-0f274cafe797`); eventos
  `tool`, `result`, `session_end` drenados;
- contadores lidos pelo harness após a execução: sessões=1, efeitos
  do worker presentes, journal presente, ledger presente;
- linhas de efeito = **1** (`append-record`, mesma `effect_key` do
  journal); journal `started→completed` com `fsync` do programa
  (arquivo lido após o subprocesso, não a saída autodeclarada);
- registro de sessão: `schema_version=4`, `status=succeeded`,
  `protocol_version=2`, `effect_scope` persistido,
  `effect_attestation=none` (correto para tentativa inicial — a
  attestation só existe em retry v4 reconciliado);
- identidade reconferida no contêiner após os restarts:
  SHA-256 `fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b`
  (idêntico à fonte e à §11.1) e `--version` → `0.1.0`. Nenhum digest
  de programa, pacote ou runtime mudou nesta frente; a correção foi
  somente no probe do `dist` copiado.

Leitura item a item do checklist (`docs/42` §6) **neste arranjo**:
eco de escopo/chave por operação e journal pré-efeito demonstrados
atrás do sandbox do contrato na tentativa inicial, e a sessão v4
demonstrada atrás do sandbox (item 10 parcialmente: sessão v4 sim;
`runtime:v4:*` e `effect_attestation` de retry reconciliado, não).
**Não demonstrados atrás do sandbox neste contêiner:** reconciliação
`completed`/`failed`/`unknown` do worker (item correspondente),
`effect_attestation` em retry v4 reconciliado e frames malformados
fail-closed atrás do sandbox. Esses comportamentos seguem
demonstrados apenas diretamente (sem sandbox) e via adapter com
host injetado nas suítes B7–B10/E1–E12/A1–A12/S1–S12 — sem converter
essa evidência em alegação sobre o sandbox do contrato.
Os 9 itens de `docs/42` §4 revalidados para a instalação persistente
inalterada permanecem como registrados na §13.3 (digest/versão
reconferidos acima; nenhuma mudança de fonte/instalação nesta
frente), com o item 5 (instalação) agora acrescido do probe verde
pelo código real no mesmo contêiner (§14.3).

### 14.5 Critérios de aceite da Frente 22 e veredito

- **(1) B3 reproduzido limpo antes da correção; correção mínima com
  testes verdes:** cumprido — §14.1 (mesmos sintomas medidos da
  §13.2) e §14.2 (baseline por tasks, fail-closed preservado, suíte
  do runner verde com os 3 testes novos).
- **(2) Probe verde pelo código real no contêiner, ou bloqueio
  honesto:** **probe verde cumprido** nas duas vias reais (import e
  CLI doctor, sem hacks de threads), §14.3.
- **(3) Checklist da §6 demonstrado item a item atrás do sandbox com
  contadores, e tabela dos 9 itens revalidada:** **não cumprido por
  inteiro** — demonstrados atrás do sandbox apenas a tentativa
  inicial completa (escopo/chave/journal/efeito único) e a sessão
  v4; reconciliação, attestation e malformados atrás do sandbox
  **não** foram demonstrados (§14.4). A tabela dos 9 itens foi
  revalidada sem mudança de objeto (§14.4).
- **(4) §7 sem PENDENTE somente se (1)–(3) verdes:** não — os campos
  worker/host da §7 permanecem **PENDENTE** com o bloqueio restante
  nomeado (checklist completo atrás do sandbox), atualizados com o
  probe verde e a tentativa inicial atrás do sandbox.
- **(5) Gates:** `npm run check`, `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` no worktree dedicado (resultados no handoff),
  sem `package-lock.json` versionado.

**Veredito: não qualificado (progresso parcial decisivo).** A causa
B3 foi eliminada por correção de código auditável (ADR-0034) e o
contêiner persistente nomeado passou a ter probe verde pelo código
real, com o bridge instalado executado atrás do sandbox do contrato
na tentativa inicial. Falta demonstrar, no mesmo arranjo e com o
programa instalado, o restante do checklist atrás do sandbox
(reconciliação `completed`/`failed`/`unknown`, `effect_attestation`
e malformados fail-closed) antes de qualquer remoção de PENDENTE da
§7 ou execução da fase 2. A frente seguinte exata está definida no
handoff; fase 2 (P1–P10) e Portão P8 seguem decisões humanas
separadas, não executadas nem promovidas nesta frente.

### 14.6 O que esta frente não fez (fronteiras)

- Nenhuma execução da matriz P1–P10 (fase 2), nenhum `automatic_retry`
  em perfil real (P8 intocado e **PENDENTE DE APROVAÇÃO HUMANA**),
  nenhuma promoção do v2 a obrigatório, nenhum provider/rede/
  credencial/egress (GUB-008/GUB-013/GUB-012), nenhum
  reconnect/resume (GUB-016), nenhum auto-start/serviço de sistema.
- Nenhum acesso a `firmvs`, `dialogix-vps` ou host produtivo; nenhuma
  escrita em `/usr` do host local; nenhuma instalação fora do
  contêiner nomeado (o bridge já instalado não foi reinstalado nem
  alterado); nenhum pacote/init adicional no contêiner; nenhum
  `--privileged`/`--pid=host`; nenhuma elevação de margem nem
  remoção de argumentos do sandbox para forçar verde.
- Nenhuma mudança além de `getCurrentRealUidProcessCount` em `src/`;
  adapter, scheduler, Task Envelope, perfis, contratos e autoridade
  intocados. Nenhum comando `runtime` sobre estado real do host e
  nenhum `.gubern` real tocado; nenhum segredo lido ou delegado.
- O contêiner `gubern-qual-front21` **não foi destruído**: foi
  reiniciado limpo antes de cada medição e deixado UP ao final com a
  instalação persistente reconferida. Seus zumbis de monitor `bwrap`
  sob o PID 1 `sleep` continuam exigindo restart antes de novas
  medições (§13.2). A frente seguinte exata está definida em
  `docs/34-agent-handoff.md` (“Próxima workstream exata”).

## 15. Registro da Frente 23 — checklist atrás do sandbox demonstrado (qualificado neste arranjo; fase 2 não executada)

A Frente 23 executou a frente exata definida no handoff da Frente 22:
demonstrar, somente dentro do contêiner persistente local
`gubern-qual-front21` e com o `gubern-agent-bridge` **instalado**
atrás do sandbox **do contrato** pelo adapter real, os itens que a
Frente 22 deixara sem demonstração atrás do sandbox — sem executar a
fase 2 (P1–P10), sem promover o Portão P8 e sem declarar GUB-005
completo. O registro histórico das §§1–14 permanece intacto.

Decisões de entrada registradas (sessão autônoma de sprint, operador
ausente; nenhuma ampliação da definição da frente):

1. **Arranjo:** reutilizado exclusivamente o contêiner persistente
   nomeado já aprovado (`gubern-qual-front21`, UID 2000
   `gubernqual`), com restart limpo antes de medir (zumbis do PID 1
   `sleep`, §13.2) e digest/versão do bridge reconferidos antes e
   depois. Nenhum pacote, init ou flag adicional
   (`--privileged`/`--pid=host` proibidos e não usados); nenhum acesso
   a `firmvs`, `dialogix-vps`, host produtivo ou `/usr` do host local;
   nenhuma VM nova.
2. **Mecanismo de retry sem forjar registros de sessão:** a sessão
   `interrupted` foi produzida pelo **adapter real** — `start` com o
   lock do ledger presente persiste a sessão v4 `starting` e falha ao
   anexar o evento `started` (mesmo padrão determinístico das suítes
   B8–B10 do repositório); removido o lock, `recover` com confirmação
   literal leva a ponta a `interrupted`. Antes da semente, os
   contadores provam **zero spawn** (sessões=1, efeitos=0, journal
   ausente). A semente da tentativa 1 reproduz, executando o **próprio
   bridge instalado diretamente**, os estados que uma tentativa 1
   deixa — os mesmos que a tentativa inicial atrás do sandbox já
   demonstrou deixar (§14.4 e §15.2 inicial): `completed`
   determinístico; `failed` forçando o append do efeito a falhar
   (`effects.ndjson` como diretório, padrão B3, removido antes do
   retry); `unknown` por tentativa **orgânica** — subprocesso direto
   observado pelo journal, `SIGSTOP`+`SIGKILL` assim que `started`
   apareceu (1ª tentativa, efeitos=0), ou seja, o estado de um worker
   morto após `started` e sem desfecho. O comportamento sob prova
   atrás do sandbox é o **retry** (reconciliação, attestation,
   portões) pelo adapter real com host/probe reais e sem injeção.
   Malformados: args inválidos via perfil pelo adapter e stdin
   malformado via `runSandboxedCommand` real, com controle válido no
   mesmo vetor. Frames malformados *emitidos pelo worker* atrás do
   sandbox não são produzíveis pelo bridge instalado via adapter
   (um request válido nunca os gera); o parser do GUBERN para frames
   inválidos de saída segue coberto no host sobre o fake (E6) e **não**
   é alegado como demonstrado atrás do sandbox.
3. **Write set:** predominantemente documental (`docs/43`, `docs/42`
   §12, `docs/11`, `docs/25`, handoff); harness/fixtures somente
   dentro do contêiner, fora do repositório. Nenhum arquivo de
   `src/`, `test/`, `contracts/` ou `config/` foi alterado; o bridge
   não foi reinstalado nem alterado.

### 15.1 Pré-condição: probe verde reconferido no contêiner limpo

Após restart limpo e cópia do build vigente da `main` para dentro do
contêiner, como UID 2000: digest do bridge
`fdb11cb6144e221961fedef219bd77c90a24ebce391f901986cff70b48ab8c5b` e
versão `0.1.0` conferidos; `probeSandboxTools` importado retornou
`available:true` (baseline por tasks=12, `bwrap`/`prlimit` reais) e
`gubern runner doctor` exit 0. Os cenários §15.2 executaram em
sequência nessa sessão limpa (cada `start`/`retry` do adapter
re-executa o probe real); ao final, probe reconferido verde e digest
idêntico.

### 15.2 Cenários atrás do sandbox (contadores lidos por arquivo)

Harness somente dentro do contêiner, como UID 2000, perfil fixture
com o executável **instalado** `/usr/local/bin/gubern-agent-bridge`,
`args ["--protocol","gubern.runtime.v2"]`, `protocol_version: 2`,
`process_limit: 64`. Contadores após cada passo: sessões em
`runtime-sessions/`, linhas de efeitos e fases do journal em
`.gubern-worker/` do worktree da fixture, linhas do ledger da
fixture — nunca a saída autodeclarada.

| Cenário | Observado atrás do sandbox |
|---|---|
| Inicial (linha de base) | sessão v4 `succeeded`, eventos `tool→result→session_end`, `effect_attestation=none`; sessões=1, efeitos=1, journal `started→completed`, ledger=2 linhas |
| Retry sobre `completed` | sessão `interrupted` real (ledger=2, efeitos=0, sem journal) → semente direta `started→completed` (efeitos=1) → retry: eventos `reconciliation→result→session_end`, `succeeded`, `effect_attestation=contract worker`, `completed_count=1`; efeitos=1 e journal inalterados (nunca reexecutado); sessões=2, ledger=5 |
| Retry sobre `failed` | semente direta com efeito forçado a falhar (journal `started→failed`, efeitos=0; diretório removido) → retry: `reconciliation→tool→result→session_end`, `succeeded`, `contract worker`, `failed_count=1`; exatamente uma reexecução sob a mesma chave: efeitos=1, journal `started→failed→started→completed`; sessões=2, ledger=5 |
| Retry sobre `unknown` | semente orgânica `started` sem desfecho nem efeito (kill após `started`); sem `--confirm-unknown-effects yes` o retry foi **rejeitado no portão** com contadores inalterados (sessões=1, efeitos=0); com as duas confirmações: `reconciliation→result→session_end`, `succeeded`, `contract worker`, `unknown_count=1`/`completed_count=0`; efeitos=0 e journal inalterado (`started`); sessões=2, ledger=5 |
| Args inválidos (`--bogus` no perfil) | adapter atrás do sandbox: sessão `failed`, evento `session_end`; sessões=1, efeitos=0, journal ausente — fail-closed sem efeito novo |
| Stdin malformado (direto atrás de `bwrap`/`prlimit` reais) | controle válido no mesmo vetor: `completed`, efeitos=1, journal `started→completed`; JSON inválido, protocolo v1, sem `effect_scope` e retry sem `attempt_id`: todos `failed` exit 2, stdout=0 bytes, efeitos=0, journal ausente |

### 15.3 Leitura do checklist (`docs/42` §6) atrás do sandbox

Itens 1–8 demonstrados atrás do sandbox do contrato com o programa
instalado: escopo estável ecoado e persistido (1), chave derivada por
operação validada (2), journal `started` durável antes do efeito (3),
desfecho pós-efeito e ausência de desfecho como `unknown` (4),
reconciliação como primeiro frame do retry com um desfecho por chave
(5), `completed` nunca reexecutado (6), `failed` reexecutado uma vez
sob a mesma chave (7) e `unknown` bloqueando sem as confirmações
literais e sem novo efeito (8). Item 9: entradas malformadas (frames
de entrada e args) fail-closed atrás do sandbox sem efeito/journal
novo, com a ressalva registrada na decisão 2 para frames inválidos
*de saída*. Item 10: sessão v4 com `effect_scope` persistido e
auditoria `runtime:v4:*` (ledger da fixture contado por arquivo:
2 linhas após a interrupção, 5 após cada retry reconciliado). Item
11: `effect_attestation=none` na inicial e `contract worker` somente
nos retries reconciliados terminados por result válido. Item 12
preservado: o journal é cooperação do worker; a evidência de
não-repetição vem dos arquivos contados pelo harness. A operação sem
rede atrás do sandbox decorre do vetor do contrato
(`--unshare-net`, §14.3/`docs/21`) somado à auditoria de imports do
bridge sem rede (B6) — nenhuma alegação além desse arranjo.

### 15.4 Tabela dos 9 itens (`docs/42` §4) revalidada

Instalação persistente e objeto inalterados desde a §13.3 (digest
`fdb11cb6…c5b`, versão `0.1.0`, fonte versionada da Frente 19/ADR-0033,
instalação somente no contêiner nomeado mantido UP). Acrescenta-se
agora: item 5 (instalação) também com probe verde pelo código real
reconfirmado (§15.1) e checklist atrás do sandbox demonstrado
(§15.2–15.3); item 6 (auditor) passa a registrar também o agente
principal da Frente 23, em sessão autônoma de sprint sem subagentes
pagos e sem segredos em 2026-12-15; item 9 (re-auditoria) inalterado —
qualquer mudança de digest/versão/arranjo invalida este registro para
fins de fase 2, que reconfere P10 antes de executar.

### 15.5 Critérios de aceite e veredito

- **(1) Probe verde reconferido ou bloqueio nomeado:** cumprido —
  §15.1 (restart limpo; import e doctor verdes pelo código real).
- **(2) Reconciliação/attestation/malformados atrás do sandbox com
  contadores coerentes, ou bloqueio:** cumprido com a ressalva
  explícita do item 9 para frames de saída (§15.2–15.3) — nenhum
  contador divergiu em nenhum passo.
- **(3) Tabela dos 9 itens revalidada:** cumprido — §15.4.
- **(4) §7 sem PENDENTE somente se verdes:** cumprido somente neste
  arranjo — os campos worker/host da §7 perderam o PENDENTE com a
  ressalva "somente neste arranjo"; o campo Aprovações permanece
  **PENDENTE DE APROVAÇÃO HUMANA**.
- **(5) Gates:** `npm run check`,
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` no
  worktree dedicado (resultados no handoff), sem `package-lock.json`
  versionado.

**Veredito: qualificado neste arranjo.** O worker concreto
`gubern-agent-bridge` **instalado** no contêiner persistente nomeado
demonstrou, atrás do sandbox do contrato pelo adapter real, o
checklist v2 completo ao alcance do programa (reconciliação nos três
desfechos, attestation restrita, portões de confirmação e
malformados de entrada/args fail-closed), com probe verde pelo código
real reconferido na mesma sessão limpa. Isto **não** executa a fase 2:
a matriz P1–P10 continua frente própria **PENDENTE DE APROVAÇÃO
HUMANA**, o Portão P8 continua decisão humana separada com a evidência
da prova, e GUB-005 permanece parcial — exatamente-uma-tentativa vale
para o comportamento demonstrado deste programa neste arranjo, com o
journal como cooperação e não prova isolada.

### 15.6 O que esta frente não fez (fronteiras)

- Nenhuma execução da matriz P1–P10 (fase 2, **PENDENTE DE APROVAÇÃO
  HUMANA**), nenhuma habilitação de `automatic_retry` em perfil real
  (Portão P8 intocado e **PENDENTE DE APROVAÇÃO HUMANA**), nenhuma
  promoção do v2 a obrigatório, nenhum provider/rede/credencial/
  egress (GUB-008/GUB-013/GUB-012), nenhum reconnect/resume (GUB-016).
- Nenhum acesso a `firmvs`, `dialogix-vps` ou host produtivo; nenhuma
  escrita em `/usr` do host local; nenhuma instalação fora do
  contêiner nomeado; nenhum pacote/init/flag adicional no contêiner.
- Nenhuma mudança de probe, adapter, scheduler, Task Envelope, perfis,
  contratos ou autoridade; nenhum comando `runtime` sobre estado real
  do host e nenhum `.gubern` real tocado; nenhum segredo lido ou
  delegado.
- O contêiner `gubern-qual-front21` **não foi destruído**: foi
  reiniciado limpo antes da medição e deixado UP ao final com a
  instalação reconferida (digest idêntico). Seus zumbis de monitor sob
  o PID 1 `sleep` continuam exigindo restart antes de novas medições
  (§13.2); nesta sequência única sem restart entre cenários nenhum
  probe falhou, sem converter isso em alegação de suporte além do
  arranjo executado. A frente seguinte exata está definida em
  `docs/34-agent-handoff.md` (“Próxima workstream exata”).

## 16. Registro da fase 2 — matriz P1–P10 executada neste arranjo (Trilha B, 2026-12-15)

Com **aprovação humana explícita e exata** do operador, a fase 2 foi
executada somente neste contêiner persistente (restart limpo, UID 2000,
build da `main` `fa3524f`), pelo adapter real com o bridge **instalado**
atrás do sandbox do contrato e contadores independentes lidos por
arquivo a cada passo. Resultado: **P1–P7 e P10 PASS** (reconciliação
`completed`/`failed`/`unknown`, seis vetores de frames inválidos em
`protocol_error`, replay/restart sem nova sessão/spawn/efeito,
divergência em chave `runtime:v4:*` rejeitada, ciclo v4 completo
metadata-only, probe verde reconferido no início e no fim, digest
`fdb11cb6…c5b`/versão `0.1.0` idênticos antes e depois); **P9 não
demonstrável** — nenhum worker real v1 existe (sem alegação; o wire v1
permanece coberto no host sobre o fake); **P8 não executado** — o
Portão P8 permanece **PENDENTE DE APROVAÇÃO HUMANA** com a evidência
registrada, sem nenhum `automatic_retry` em perfil real. Ressalva: os
vetores de frames inválidos *emitidos pelo worker* usaram uma fixture
negativa rotulada atrás do sandbox real (o bridge auditado não os
produz), removida ao final. A evidência completa, os contadores por
cenário e os limites estão em **`docs/45-phase2-p1-p10-execution.md`**.
Nenhuma alegação das §§1–15 muda: a qualificação e a prova valem
**somente neste arranjo**, o journal é cooperação e não prova isolada,
GUB-005 permanece parcial e a promoção do v2, GUB-008, GUB-012,
GUB-013 e GUB-016 seguem frentes separadas com aprovações próprias.

## 16. Estabilização dos probes S12/E12/B11 na suíte (2026-12-16)

A falha intermitente registrada na §14.3 (probe fechado sob carga paralela do mesmo UID) passou a
deixar o `main` vermelho na maioria dos pushes da CI. A causa é a da §14.3: o `node --test`
executava todos os arquivos em paralelo, e os processos dos outros arquivos consumiam a margem
fixa de 8 tasks do teto `--nproc` derivado. Correção, só no harness: `npm test` passa a usar
`scripts/run-tests.mjs`, que roda primeiro todos os arquivos exceto os três com sandbox real e,
depois, esses três em série (`--test-concurrency=1`). Nenhum teste foi removido ou marcado como
skip, e a margem, os argumentos de `bwrap`/`prlimit` e o fail-closed do probe não mudam
(ADR-0034 continua valendo). Num host com outros processos ativos do mesmo UID o flake ainda
pode ocorrer, como previsto no limite best-effort de `docs/21`.

## 17. Estabilização determinística do lock do Event Ledger (R5/R3, 2026-12-16)

O flake intermitente R5/R3 de `test/runtime-restart.test.ts` (observado nas Frentes
69/74/81/88/90/94/95 e reobservado pela Trilha B no Node 22) tinha causa no lock de escrita
do ledger: arquivo vazio criado com `wx`, sem dono conhecido e sem retry. Sob carga, um
append concorrente era rejeitado na hora; pior, um SIGKILL durante o append de `started`
— janela que o R5/R3 acerta ao matar o controlador logo após a sessão aparecer — deixava
um lock órfão indistinguível de escritor vivo, e toda gravação seguinte (`recover`, replay
de retry) falhava fechada.

Correção (Frente 98/C3-1, somente `src/event-ledger.ts`): o detentor grava
`{pid, token, acquired_at}`; o contendente aguarda escritor vivo até 2 s (polls de 10 ms),
substitui lock órfão somente com PID comprovadamente morto (ESRCH), inode/conteúdo
estáveis em reconferência e rename verificado, e segue fail-closed — lock
vazio/corrompido estável, PID vivo/próprio/reutilizado ou qualquer erro — com a mesma
mensagem de contenção. A liberação só remove o lock se o inode ainda é o do detentor.
Nenhum teste foi removido ou afrouxado; os invariantes de durabilidade (fsync de arquivo
e de diretório) e a checagem de idempotência dentro do lock não mudam, e o conteúdo do
lock é apenas dica volátil de contenção, nunca autoridade sobre os dados do ledger.

Validação: suíte nova de lock em `test/event-ledger.test.ts` (8 appends concorrentes
serializados com cadeia válida; órfão de PID morto substituído; PID vivo/próprio e lock
vazio/corrompido fail-closed sem mutação); `runtime-restart` verde em 5 execuções
repetidas locais; as suítes que pinam o lock vazio determinístico (`runtime-recovery`,
`runtime-effect-identity`, `runtime-real-bridge`) verdes sem alteração. Resíduo honesto:
um SIGKILL entre o `wx` e a gravação do dono deixa lock vazio — indistinguível do lock
simulado pelos testes determinísticos — e segue exigindo remoção manual (`docs/18`); a
janela residual é uma única escrita, contra read+hash+write+dois fsyncs antes da correção.
