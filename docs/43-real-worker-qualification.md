# 43 — Qualificação do worker concreto e do host (Frente 17, classe A)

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
| Worker concreto | **PENDENTE — não qualificado:** programa que implemente integralmente `gubern.runtime.v2` (journal + reconciliação, `docs/39` §§4–6), instalado sob `/usr`, `/bin` ou `/sbin`, com nome, procedência, versão auto-reportada conferida, digest SHA-256 (§4 item 4) e checklist §5 demonstrado item a item. Interpretadores genéricos e o fake de teste **não** satisfazem este campo |
| Host-alvo | Este host em 2026-12-15: Linux `7.0.0-42-generic` x86_64, UID 1000, `bwrap` 0.12.0 e `prlimit` 2.39.3 presentes (§2) — **probe VERMELHO/indisponível** (`available: false`, motivo na §2). Host substituto só conta com a mesma evidência re-colhida nele |
| Runtime/perfil e limites (os do exemplo vigente em `config/runtime-worker-profile.example.yaml`, a materializar num perfil real só na frente da fase 2) | `protocol_version: 2`; `timeout_seconds: 1800`; `cpu_seconds: 1200`; `memory_mb: 4096`; `process_limit: 64`; `file_size_mb: 512`; `max_output_bytes: 1048576`. **Sem** bloco `automatic_retry` (P8 é portão separado — abaixo) |
| Budget/custo | Classe A local: nenhum custo de provider/billing; nenhum valor monetário é afirmado. O uso reportado pelo worker, se houver métricas, é registrado metadata-only como dado do worker, sem verificação de custo |
| Timeouts | Os do perfil acima; nenhum timeout adicional é decidido aqui |
| Instrumentação | Seção 6 deste documento (contadores independentes + P10) |
| Aprovações | Explícita do operador para executar a fase 2; separadamente, decisão do **portão P8** para qualquer retry automático em perfil real — verde de P1–P7 não habilita nada |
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
