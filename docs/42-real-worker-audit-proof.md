# 42 — Auditoria de worker real e prova da fase 2 (desenho)

> **Estado:** desenho phase-1 fechado na Frente 16 pela ADR-0032, como
> entregável do desdobramento da condição pendente de `docs/39` seção 9
> (prova por worker real auditado). **Nada foi implementado, executado ou
> provado por este documento:** nenhum worker real foi qualificado, nenhum
> cenário de fase 2 foi executado, nenhum host com probe verde foi
> confirmado e nenhuma alegação nova de efeitos, sandbox ou suporte é feita
> aqui. GUB-005 permanece parcial. A decisão de critérios está na
> ADR-0032.

## 1. Resultado da menor fatia

Esta frente fecha, somente como **desenho**, a lacuna que `docs/39` seção 9,
`docs/40` seção 10 e `docs/41` seção 10 deixaram explicitamente aberta: uma
prova por worker real auditado continua sendo condição para qualquer
alegação sobre workers efetivos e para habilitar a política automática em
perfis reais — mas nenhum documento versionado definia o que, exatamente,
torna um worker “real auditado”, que evidências a fase 2 deve produzir e
que pré-requisitos de host ela exige.

O desenho abaixo decide:

1. a definição operacional de **worker real auditado**: identidade,
   procedência, versão exata, digest do binário (ou commit de origem),
   caminho/método de instalação, quem auditou e que evidência de auditoria
   é registrada, escopo/limites da revisão e gatilhos de re-auditoria —
   com a distinção explícita entre o worker fake contratual, o worker
   v1/arbitrário, o worker real de classe A (local) e o worker real de
   classe B (provider, GUB-008);
2. critérios adicionais **por classe**, com fronteiras explícitas entre
   elas, e o bloqueio atual da classe B enquanto a GUB-008 não estiver
   definida e aprovada;
3. o checklist de auditoria contra o contrato v2 (ADR-0029/`docs/39`
   §§4–6), sem afrouxar nenhuma regra vigente;
4. os pré-requisitos de host/sandbox e a política do **probe verde**:
   executar a prova real exige probe `bwrap`+`prlimit`+user namespaces
   disponível no host-alvo; probe indisponível é skip honesto registrado,
   nunca convertido em alegação de suporte;
5. o modelo de evidência da fase 2: efeitos observados por
   instrumentação independente da saída da CLI, com o journal do worker
   tratado como cooperação contratual, não como prova do GUBERN;
6. a matriz de cenários da fase 2 (seção 9), rastreada às coberturas fake
   E1–E12, A1–A12 e S1–S12;
7. a Definition of Ready da fase 2 (seção 10), incluindo o portão
   explícito: habilitar retry automático num perfil real é decisão e
   portão próprios, nunca consequência automática do verde desta prova.

## 2. Fronteiras e não objetivos

### Dentro do escopo deste desenho

- Critérios de auditoria e de qualificação, checklist contra o contrato
  v2, política de probe, modelo de evidência, matriz de cenários e
  Definition of Ready da fase 2 — tudo como documento, sem código.
- Definição de fronteiras explícitas entre as classes de worker, e do que
  cada classe **não** autoriza.

### Fora do escopo deste desenho

- **Executar a prova.** Nenhum worker real foi qualificado ou executado,
  nenhum cenário da seção 9 foi rodado e nenhum `.gubern` real foi
  tocado. A fase 2 é frente própria, com Definition of Ready própria
  (seção 10).
- **Implementar GUB-008, autenticação, egress ou qualquer integração de
  provider.** Definir critérios da classe B não autoriza implementá-los:
  os pré-requisitos da classe B pertencem à futura frente de definição
  da GUB-008.
- Qualificar um worker concreto ou um host concreto: isso é a próxima
  frente (qualificação, Frente 17), que preenche o checklist da seção 6
  com evidência real.
- Promover `gubern.runtime.v2` a protocolo obrigatório, declarar GUB-005
  completo, alegar exactly-once fora do worker fake contratual, alegar
  suporte de sandbox neste host ou habilitar retry automático em perfil
  real. Cada uma dessas continua decisão posterior própria.
- Mudanças de Task Envelope, transições do scheduler, perfis de sandbox,
  autoridade, grants, credenciais, RBAC, wire v2 ou reconnect/resume
  (GUB-016) — nada disso é decidido ou alterado aqui.
- Auto-start/serviço de sistema, daemon além do supervisor já decidido,
  consulta externa de idempotência ou qualquer acesso a sistemas
  externos pelo GUBERN.

## 3. Estado atual provado

Na base desta frente (`origin/main` `8bda624`, merge da PR #39):

- Toda a pilha de GUB-005 até o supervisor de backoff está implementada
  **somente sobre o worker fake contratual local**: identidade v2/replay/
  `interrupted` explícito/fencing (ADR-0027), nova tentativa explícita
  singular (ADR-0028), contrato de identidade de efeitos v2 com sessão v4,
  journal cooperativo e reconciliação fail-closed provada pela matriz
  E1–E12 (ADR-0029), retry automático opt-in com orçamento/backoff
  derivados e portão `unknown` provado pela matriz A1–A12 (ADR-0030), e
  supervisor observador-disparador provado pela matriz S1–S12 (ADR-0031).
- O E12 (e o S12, por herança) segue registrado como **indisponível
  neste ambiente**: os binários `/usr/bin/bwrap` e `/usr/bin/prlimit`
  estão presentes, mas `probeSandboxTools` retorna indisponível (criação
  de namespaces sob `RLIMIT_NPROC` falha neste container; `docs/39`
  seção 10). O skip é explícito com o motivo do probe e **não** é uma
  alegação de suporte de sandbox — e nenhum verde do E12/S12 sobre o
  fake é prova por worker real.
- Nenhum worker real foi auditado sob o protocolo v2; nenhum perfil real
  tem a política automática habilitada com base em evidência; workers
  v1/arbitrários seguem sob o limite honesto de `docs/38` seção 8.
- `gubern runner doctor` (ADR-0010/`docs/21`) é a verificação local que
  faz um pequeno teste do sandbox com `/usr/bin/true`; indisponibilidade
  de ferramentas ou user namespaces falha fechado.

## 4. Definição operacional de “worker real auditado”

Um worker é **real auditado**, para fins desta prova, somente quando o
registro de qualificação abaixo estiver completo, com evidência verificável
e metadados-only (nenhum segredo, nenhum dado de cliente):

| # | Critério | Registro exigido |
|---|---|---|
| 1 | **Identidade** | Nome/identificador do worker e da classe (A ou B) |
| 2 | **Procedência/origem** | De onde veio: distribuição oficial, repositório-fonte ou build local documentado |
| 3 | **Versão exata** | Versão reportada pelo próprio worker e conferida com a documentação oficial — sem inventar IDs de modelo, flags ou capacidades |
| 4 | **Digest** | SHA-256 do binário executado; se compilado de fonte, hash do commit de origem + digest do artefato construído |
| 5 | **Instalação** | Caminho absoluto do executável e método de instalação; classe A exige binário sob `/usr`, `/bin` ou `/sbin` (ADR-0010) |
| 6 | **Auditor** | Quem executou a auditoria (operador e/ou frente responsável) e quando |
| 7 | **Evidência de auditoria** | Onde a evidência dos critérios da seção 6 está registrada (documento de qualificação da frente seguinte) |
| 8 | **Escopo/limites da revisão** | O que foi revisado e o que não foi (ex.: código-fonte não revisado em worker de distribuição; superfície de rede não verificada em classe B) |
| 9 | **Gatilhos de re-auditoria** | Mudança de versão ou de digest invalida a qualificação: nova auditoria obrigatória antes de nova prova |

Uma qualificação sem qualquer um desses itens **não** qualifica o worker,
e um worker previamente qualificado cujo digest ou versão mudou volta à
condição de não-auditado (item 9) até nova auditoria.

### 4.1 Distinção das classes de worker

As quatro classes abaixo delimitam exatamente sobre o que a prova da fase 2
pode falar:

- **Worker fake contratual** (implementado, matriz E1–E12/A1–A12/S1–S12):
  implementação de teste do próprio repositório, sem rede, que implementa
  integralmente `docs/39` §§4.2–4.4. Toda garantia vigente vale somente
  para ele. Ele **não** é worker real e nunca será apresentado como tal.
- **Worker v1/arbitrário:** qualquer worker que não implemente o contrato
  v2 integralmente (journal + reconciliação). Permanece sob o limite
  honesto de `docs/38` seção 8; a prova da fase 2 não produz nenhuma
  alegação para ele.
- **Worker real de classe A — local:** executável auditado, instalado
  localmente no host-alvo, operando dentro dos limites de sandbox da
  ADR-0010/ADR-0011/`docs/21` e do protocolo v2. Critérios adicionais na
  seção 5.1.
- **Worker real de classe B — provider (GUB-008):** worker fornecido por
  provider externo, com autenticação, rede/egress e política próprias.
  Critérios adicionais na seção 5.2. **Enquanto a GUB-008 não estiver
  definida e aprovada em frente própria, a classe B não pode ser
  qualificada nem usada na fase 2** — definir seus critérios aqui não
  autoriza implementá-los nem iniciar o spike de compatibilidade.

## 5. Critérios adicionais por classe

### 5.1 Classe A — worker local sem rede e sem credenciais de host

Além do checklist da seção 6, um worker de classe A deve demonstrar:

- **Operação comprovadamente sem rede:** durante toda a prova, o worker
  executa dentro do sandbox da ADR-0010/`docs/21` (namespaces de
  usuário/PID/IPC/UTS/rede isolados; rede não compartilhada; sem sockets
  do host), de modo que nenhuma saída de rede é possível ao worker.
- **Sem credenciais e segredos do host:** nenhum ambiente herdado
  (`--clearenv` com HOME/TMPDIR/PATH/LANG controlados, `docs/21`), nenhum
  diretório pessoal ou arquivo de credenciais montado, varredura de
  `.env`/chaves/`.ssh`/`.aws`/`.kube` etc. bloqueando a execução, e
  dependências verificadas como contidas (somente diretórios de sistema
  em leitura e o worktree em `/workspace` como único diretório
  gravável).
- **Binário auditado sob `/usr`, `/bin` ou `/sbin`** (item 5 da seção 4),
  com digest registrado e re-auditoria gatilhada por mudança.
- O que a classe A **não** cobre: qualquer efeito sobre sistemas
  externos. Um worker de classe A que emitisse tráfego de rede invalidaria
  a própria classe; a prova registra isso como falha de qualificação, não
  como garantia.

### 5.2 Classe B — worker de provider (pré-requisitos da GUB-008)

Tudo nesta subseção é **condição de entrada possuída pela futura frente de
definição da GUB-008**, não pela prova da fase 2 e não por esta frente:

- **Spike de compatibilidade sobre a versão instalada** e a documentação
  oficial do provider — nenhuma interface, modelo, flag ou capacidade
  OAuth é inventada; tudo verificado contra a versão instalada e a
  documentação corrente.
- **Somente autenticação suportada pelo provider:** nunca contornar
  autenticação ou billing do provider; nenhuma interceptação de billing
  sem verificação independente de custo.
- **Política de egress mediada** pelo Connector Manager/vault/grants já
  delineados em `docs/22` e `docs/08`, a definir na frente da GUB-008.

**Estado atual:** a GUB-008 não está definida nem aprovada. Consequência
fail-closed desta definição: até que a frente da GUB-008 seja concluída e
aprovada pelo operador, **nenhum worker de classe B pode ser qualificado,
usado na fase 2 ou apresentado como auditado** — qualquer registro nesse
sentido seria inválido por definição.

## 6. Checklist de auditoria contra o contrato v2

A auditoria do worker real (qualquer classe) verifica, cenário por cenário
da seção 9, que o worker implementa e respeita integralmente o contrato da
ADR-0029/`docs/39` §§4–6, **sem afrouxamento**:

| # | Requisito do contrato v2 | Verificação na prova real |
|---|---|---|
| 1 | `effect_scope` estável em toda a cadeia (`docs/39` §4.1) | O worker recebe o mesmo escopo em todas as tentativas do dispatch e ecoa exatamente esse valor; eco divergente é rejeitado fail-closed |
| 2 | `effect_key` por operação anunciada e validada (`docs/39` §4.2) | Cada efeito externo é anunciado com chave SHA-256 estável por intenção; chave duplicada/malformada e campo v2 em sessão v1 falham fechado |
| 3 | Journal cooperativo metadata-only **antes** do efeito (`docs/39` §4.3) | Intenção registrada em `.gubern-worker/effect-journal.jsonl` (um registro por linha: `effect_key`, `attempt_id`, `phase: started\|completed\|failed`) com persistência durável equivalente a ADR-0022, **antes** da execução do efeito |
| 4 | Desfecho registrado **depois** do efeito; sem desfecho = `unknown` | Registro `completed`/`failed` após o efeito; efeito sem desfecho é tratado como `unknown` por definição |
| 5 | Reconciliação obrigatória no início de tentativa v2 não-inicial (`docs/39` §4.4) | Frame `reconciliation` antes de qualquer `tool`/`result`, reportando exatamente um desfecho por `effect_key` do journal; tardio/inicial/divergente falha fechado |
| 6 | `completed` nunca re-executado | Repetição de efeito reconciliado como `completed` é `protocol_error` |
| 7 | `failed` conhecido re-executado **uma vez** sob a mesma chave | Reexecução única na tentativa nova; segunda reexecução sob a mesma chave falha fechado |
| 8 | `unknown` bloqueia reexecução sem confirmações humanas | Nenhuma reexecução autorizada pelo protocolo; tentativa só prossegue com `--confirm-unknown-effects yes` do retry manual |
| 9 | Frames inválidos fail-closed | Todos os casos de `docs/39` §4.2/§4.4 resultam em `protocol_error` sem alterar tarefa nem reutilizar sessão |
| 10 | Sessão v4 e auditoria `runtime:v4:*` (`docs/39` §5) | `protocol_version: 2`, `effect_scope` persistido, eventos com comparação estrita e resumo de reconciliação persistido/reparado no replay |
| 11 | `effect_attestation` como declaração auditável, não garantia (`docs/39` §6) | O campo reflete somente o que foi contratado e validado nos frames — nunca garantia do GUBERN sobre o mundo externo |
| 12 | Limite honesto | O GUBERN **não lê** o journal como prova, não o inclui em relatórios e **não consulta** sistemas externos: a cooperação do worker é exigida pelo contrato, mas a evidência da fase 2 vem da instrumentação independente (seção 8) |

## 7. Pré-requisitos de host/sandbox e política do probe verde

A execução da fase 2 exige, no host-alvo:

- **Linux com user namespaces habilitados**, usuário local sem
  privilégios (UID/EUID ≠ 0); execução como root é recusada (ADR-0010/
  `docs/21`).
- **`bwrap` e `prlimit` instalados** e funcionais; para classe A, binário
  do worker sob `/usr`, `/bin` ou `/sbin`; worktree como único diretório
  de projeto gravável.
- **Probe verde no host-alvo:** `probeSandboxTools`/`gubern runner
  doctor` disponível **no host onde a prova será executada**. Presença
  dos binários não é probe verde (exatamente o caso deste ambiente de
  desenvolvimento: binários presentes, namespaces indisponíveis sob
  `RLIMIT_NPROC` — caveat documentado em `docs/21`, que o limite de
  processos é *best-effort* sobre a contagem observada do UID).

**Política obrigatória:** executar a prova real **requer** probe verde.
Probe indisponível no host-alvo significa **skip honesto registrado** —
com o motivo técnico do probe — e **nunca** uma alegação de suporte de
sandbox ou de “prova com sandbox real”. Os cenários E12/S12 (worker fake
por trás do sandbox real) **não são** prova por worker real: eles provam o
caminho do adapter, não o worker. Nenhum registro desta frente ou da fase
2 pode converter skip em suporte.

## 8. Modelo de evidência da fase 2

A prova por worker real vale o que a observação independente vale:

- **Efeitos observados independentemente da saída da CLI.** Cada cenário
  da seção 9 conta os efeitos executados pelo worker por instrumentação
  do próprio worker/host (ex.: registros do worker fora do wire) e por
  arquivos de fixture fora dos relatórios da CLI — nunca “a CLI disse que
  não repetiu”.
- **Contagens obrigatórias por cenário:** sessões criadas, spawns/hosts
  chamados, efeitos executados (por `effect_key`), eventos de ledger,
  e **ausência** de sessões, eventos, spawns e efeitos extras.
- **Journal é cooperação, não prova.** O journal em
  `.gubern-worker/effect-journal.jsonl` é exigido do worker contratual
  (seção 6, itens 3–4), mas o GUBERN não o lê como prova e não o consulta:
  as afirmações de não-repetição são sustentadas pela contagem
  independente do efeito, e o journal serve para verificar que o worker
  cumpriu o contrato de cooperação.
- **Aferição pass/fail por cenário**, registrada no documento de
  qualificação/execução da fase 2, com os desvios (qualquer divergência é
  falha do cenário, não exceção).
- **Identidade concreta de worker e host não são inventadas aqui.** Os
  valores concretos (nome, versão, digest, host, probe) são entregas da
  frente de qualificação (Frente 17); esta frente fixa apenas a forma e
  os critérios do registro.

## 9. Matriz de cenários da fase 2

Rastreada às coberturas fake anteriores. **Nenhum verde abaixo existe
hoje:** esta matriz é a exigência, não o registro.

| ID | Cenário da fase 2 (worker real auditado) | Cobertura fake anterior | Evidência real nova exigida | Limite honesto |
|---|---|---|---|---|
| P1 | `interrupted` (por `runtime recover` humano) + `runtime retry` manual sobre worker real v2: efeito `completed` reconciliado **não** é re-executado | E3 (fake contratual); semântica herdada por A7 | Contagem independente de efeitos: mesma `effect_key` executada exatamente uma vez em toda a cadeia; journal com `started` antes do efeito | Vale somente para o worker auditado qualificado; nenhum alegado para v1/arbitrários |
| P2 | Efeito `failed` conhecido é re-executado **exatamente uma vez** sob a mesma `effect_key` na tentativa nova | E4 | Contagem por chave: uma reexecução, e a segunda tentativa de reexecução falha fechado | Só para worker auditado |
| P3 | Reconciliação `unknown` (journal sem desfecho): reexecução bloqueada; só prossegue com `--confirm-unknown-effects yes` | E5, A6, S7 | Resumo de reconciliação persistido; contagem de efeitos `unknown` = 0 sem confirmação humana | Confirmação de `unknown` continua sendo sempre humana, por tentativa |
| P4 | Frames inválidos fail-closed com worker real: eco de escopo divergente, chave duplicada/malformada, reconciliação tardia/inicial, campo v2 em sessão v1 | E6 | `protocol_error` observado sem alterar tarefa nem reutilizar sessão | Proteção contra worker malicioso continua fora do modelo local |
| P5 | Replay/restart/ledger com worker real: repetir `run`/`retry` não gera sessão/spawn/efeito; restart de processo CLI preserva cadeia, journal e auditoria `runtime:v4:*`; divergência em chave `runtime:v4:*` rejeitada | E7, E8, E9, A11, S10 | Contagens de sessões/spawns/efeitos/eventos via instrumentação e fixtures | Fencing e replay valem no modelo local, não contra adulteração externa |
| P6 | Ciclo completo de sessão v4: request v2 com `dispatch_id`/`attempt_id`/`effect_scope`, eventos `started`/`reconciled`/`finished`, resumo e atestado conforme ADR-0029 | E1, E2, E10 | Vetores observados no worker real (escopo estável entre tentativas), metadata-only (nenhum argumento/texto/path de host em registros) | Privacidade metadata-only vale para os registros do GUBERN, não para o interior do worker |
| P7 | Worker real por trás do sandbox real do host-alvo (equivalente real do E12/S12) | E12/S12 (skip registrado neste ambiente) | Probe **verde no host-alvo** pré-requisito; sessão pelo adapter com o worker real atrás de `bwrap`+`prlimit` | Sem probe verde: skip honesto registrado, nunca alegação de suporte; este ambiente continua sem probe |
| P8 | Retry automático habilitado num **perfil real** (bloco `automatic_retry` + supervisor/auto-retry sobre worker real) | A1–A12, S1–S12 (todas sobre fake) | **Portão próprio e explícito:** verde de P1–P7 não habilita nada; habilitar exige decisão registrada do operador com evidência desta matriz | Até lá, perfis reais permanecem somente-manual; nenhum automático sobre worker real é alegado |
| P9 | Compatibilidade: perfil v1 permanece byte-idêntico; sessão v1 nunca recebe campo v2 | E11, E2 (fake) | Worker real v1 (se existir) observado no wire v1 sem reconciliação e sem garantias | Nenhuma garantia de efeitos para v1 — inalterada |
| P10 | Qualificação re-verificada no início da execução: versão e digest do worker confitados com o registro da qualificação | — (inexistente no fake) | Digest/versão conferidos na execução; mudança invalida a prova e gatilha re-auditoria | Prova amarrada à identidade auditada, não ao “nome do worker” |

## 10. Definition of Ready para a fase 2 (execução da prova real)

| Item | Decisão pronta para execução |
|---|---|
| Objetivo observável | Worker real auditado (classe A ou B) executa os cenários P1–P10 no host-alvo com probe verde, com contagens independentes confirmando o checklist da seção 6; qualquer divergência é falha registrada |
| Decisões de entrada | (i) worker concreto + classe escolhidos pela frente de qualificação (Frente 17), com checklist da seção 6 preenchido por evidência real; (ii) **se classe B: a GUB-008 definida e aprovada em frente própria antes** — gate explícito, sem exceção; (iii) host-alvo com probe verde confirmado naquele host; (iv) plano de instrumentação de evidência definido (seção 8) |
| Owner e workspace | GUBERN Core; workspace técnico local `gubern`; nenhum workspace de negócio/tenant acessado |
| Dependências | ADR-0029/`docs/39`, ADR-0030/`docs/40`, ADR-0031/`docs/41`, ADR-0032/`docs/42`, ADR-0010/ADR-0011/`docs/21`/`docs/22`; qualificação da Frente 17 integrada |
| Risco e autoridade | L1 local (classe A); nenhuma mudança de RBAC, grant, credencial, egress ou autoridade; confirmações humanas existentes (`recover`, `retry`) preservadas por tentativa |
| Caminhos permitidos | Harness/testes de execução da prova e fixtures temporárias; **somente se** um gap real de injeção/observação for demonstrado, mudança mínima justificada em `src/` (registrada no ADR/registro da fase 2); exemplos seguros de configuração; documentos afetados |
| Caminhos proibidos | `.gubern` real fora de fixtures, providers/rede (classe A), credenciais/segredos, Task Envelope, transições do scheduler, perfis de sandbox/execução (`src/sandbox-runner.ts`) e **qualquer** mudança de autoridade sem ADR própria; habilitar política automática em perfil real fora do portão P8 |
| Write set esperado | Harness/testes de prova e fixtures; possível `src/` mínimo com gap demonstrado; `config/` de exemplo seguro; documentos (`docs/22`, `docs/39`–`docs/42`, backlog, handoff) |
| Runtime, budget e timeout | A fixar **com o worker concreto** pela fase 2 (limites do perfil, custo e timeouts reais): nenhum valor é decidido nesta frente |
| Conexões/grants/aprovações | Classe A: nenhuma. Classe B: as da definição aprovada da GUB-008. Aprovação explícita do operador para executar a prova e, separadamente, para o portão P8 |
| Critérios e testes | Matriz P1–P10 com evidência independente; gates `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes; P7 sem skip silencioso quando o probe existe |
| Condição de parada | Provar somente o que os cenários observarem, para o worker e o host qualificados. Não alegar exactly-once sobre o mundo externo, não promover o v2, não habilitar automático em perfil real sem o portão P8, não declarar GUB-005 completo |

## 11. Não objetivos e não alegações (espelho das proibições do handoff)

Este desenho **não**:

- promove `gubern.runtime.v2` a protocolo obrigatório (decisão posterior,
  com evidência da prova real);
- implementa GUB-008 (worker de provider), GUB-013 (gateway de
  autorização) ou GUB-016 (reconnect/resume, leases, heartbeats, retomada
  de stdout);
- introduz autenticação, egress, credenciais, vault, grants ou qualquer
  integração de provider — os critérios da classe B não autorizam nada;
- auto-inicia serviço/daemon além do supervisor já decidido (ADR-0031),
  nem cria reconnect/resume;
- consulta idempotência a sistemas externos ou transforma journal/
  reconciliação em consulta externa;
- afirma exactly-once sobre workers arbitrários/v1 ou sobre o mundo
  externo — exatamente-once continua valendo somente para o worker fake
  contratual;
- alega suporte de sandbox neste host (probe indisponível, E12/S12
  registrados como skip honesto);
- declara GUB-005 completo: a prova por worker real auditado continua
  pendente, e esta frente define apenas **os critérios** dessa prova.

## 12. Evolução posterior

- **Frente 17 — qualificação do worker concreto e do host:** executada
  na classe A (local neste host) e concluída como **não qualificado** —
  probe indisponível neste host e nenhum worker real v2 local instalado
  (somente o fake contratual); registro completo, plano de
  instrumentação e Definition of Ready atualizada em `docs/43`. Nenhuma
  alegação desta seção muda.
- **Frente 18 — desbloqueio e requalificação:** tentada e também
  concluída como **não qualificado**, por motivos evidenciados
  distintos por arranjo (`docs/43` seção 10): no VPS substituto
  examinado somente por leitura, `bwrap` ausente e acesso UID 0 (probe
  de código real não executado); nenhum worker real v2 existente nos
  dois hosts — o agente definiu o worker concreto a implementar
  (`gubern-agent-bridge`, `docs/43` seção 10.4), cuja implementação é
  frente própria anterior à requalificação. Nenhuma alegação desta
  seção muda.
- **Frente 19 — implementação do worker definido:** concluída como
  **fonte implementada, não qualificada** — o `gubern-agent-bridge` de
  `docs/43` §10.4 existe como programa real versionado na ADR-0033
  (`workers/gubern-agent-bridge/`), testado diretamente e pelo adapter em
  sessão v4; instalação, auditoria dos 9 itens da §4, checklist da §6 e
  probe verde seguem para a requalificação (Frente 20, `docs/43` §11).
  Nenhuma alegação desta seção muda.
- **Frente 20 — requalificação em contêiner descartável:** tentada em
  contêiner Docker efêmero aprovado (destruído ao final) e concluída
  como **não qualificado** (`docs/43` seção 12): o
  `gubern-agent-bridge` foi instalado sob `/usr/local/bin` no
  contêiner com digest/versão conferidos e comportamento direto
  demonstrado como UID 1000, mas o vetor do probe falhou no
  contêiner (`EAGAIN` sob o teto `--nproc` derivado do `/proc` do
  contêiner; `EPERM` ao montar `/proc` com `--unshare-pid` sobre o
  `/proc` mascarado do Docker) e o probe pelo código real e o adapter
  v4 atrás do sandbox não foram executados lá (Node fora do conjunto
  de pacotes autorizado). Nenhuma alegação desta seção muda; os
  campos da Definition of Ready em `docs/43` §7 seguem PENDENTE até
  a requalificação corretiva (Frente 21 no handoff).
- **Frente 21 — requalificação corretiva em contêiner persistente:**
  tentada no contêiner nomeado `gubern-qual-front21` (mantido UP por
  instrução expressa, não destruído) e concluída como **não
  qualificado** (`docs/43` seção 13): o bridge ficou instalado
  persistentemente sob `/usr/local/bin` no contêiner com
  digest/versão conferidos e comportamento direto demonstrado como
  UID 2000, e os bloqueios do arranjo da Frente 20 foram corrigidos
  (UID dedicado; `/proc` sem mascaramento — vetor fiel completo
  exit 0), mas o probe pelo código real (Node) continuou vermelho
  por causa residual nova (o kernel conta as threads do processo
  Node no `RLIMIT_NPROC`; o baseline do probe conta processos e
  soma a margem fixa 8), com o adapter atrás do sandbox falhando
  fechado nesse portão. Nenhuma alegação desta seção muda; os campos
  da Definition of Ready em `docs/43` §7 seguem PENDENTE até a
  correção do probe em frente própria de código (handoff).
- **Frente 22 — correção do probe por tasks e requalificação parcial:**
  a causa B3 foi corrigida em código (ADR-0034: baseline do probe por
  *tasks* do UID real via `/proc/<pid>/task/*`, margem e fail-closed
  preservados) e o probe pelo código real ficou **verde** no contêiner
  persistente `gubern-qual-front21` (import e `runner doctor`), com a
  tentativa inicial do bridge instalado atrás do sandbox pelo adapter
  real concluída (sessão v4, 1 efeito, journal started→completed) e a
  suíte B1–B11 verde sem skips dentro do contêiner (`docs/43` §14).
  Conclusão: **ainda não qualificado** — reconciliação
  `completed`/`failed`/`unknown`, `effect_attestation` e frames
  inválidos fail-closed *atrás do sandbox* não foram demonstrados no
  contêiner, e os campos da Definition of Ready em `docs/43` §7 seguem
  PENDENTE. Nenhuma alegação desta seção muda.
- **Frente 23 — checklist atrás do sandbox demonstrado:** no mesmo
  contêiner persistente `gubern-qual-front21` (restart limpo, probe
  pelo código real reconferido verde), o bridge **instalado** demonstrou
  atrás do sandbox do contrato, pelo adapter real e com contadores
  independentes por arquivo, reconciliação `completed`/`failed`/
  `unknown` em retry v4 (com portão de confirmação de `unknown` sem
  novo efeito), `effect_attestation` restrita ao retry reconciliado e
  malformados de entrada/args fail-closed sem efeito/journal novo
  (`docs/43` §15). Conclusão: **qualificado somente neste arranjo** —
  os campos worker/host da Definition of Ready em `docs/43` §7
  perderam o PENDENTE com essa ressalva; a fase 2 continua frente
  própria **PENDENTE DE APROVAÇÃO HUMANA** e nenhuma alegação além
  do demonstrado muda.
- **Fase 2 — execução da prova (Trilha B, 2026-12-15):** executada com
  aprovação humana exata, somente no contêiner persistente
  `gubern-qual-front21` (UID 2000, restart limpo, build `fa3524f`).
  Resultado (`docs/45`): **P1–P7 e P10 PASS** com contadores
  independentes por arquivo; **P9 não demonstrável** (nenhum worker
  real v1 existe; sem alegação — wire v1 segue coberto no host sobre o
  fake); **P8 não executado**, preservado como portão humano. Ressalvas:
  P4 usou fixture negativa rotulada atrás do sandbox real (o bridge
  auditado não emite frames malformados de saída); a prova vale somente
  para o bridge 0.1.0 `fdb11cb6…c5b` neste arranjo. Nenhuma promoção
  do v2, nenhum `automatic_retry` em perfil real, nenhuma mudança de
  código/contrato/autoridade. GUB-005 permanece parcial.
- **Fase 2 — execução da prova (registro anterior à execução):** a
  matriz P1–P10 era exigência, não registro (desvio exato em
  `docs/43` seção 9 e em `docs/34-agent-handoff.md`).
- **Portão P8 (automático em perfil real):** **executado em 2026-12-15**
  com aprovação humana exata do operador baseada em `docs/45`, somente
  no contêiner persistente `gubern-qual-front21` — `docs/46`: 4/4
  cenários PASS com contadores independentes (elegibilidade com backoff
  real e `not-due` sem spawn, portão `unknown` que aborta antes dos
  efeitos e termina a cadeia, orçamento esgotado sem nova sessão/spawn,
  supervisor real com `created` no vencimento e parada graciosa por
  SIGTERM de outro processo). Escopo inalterado: somente o bridge
  0.1.0 `fdb11cb6…c5b` neste arranjo; perfis reais fora dele seguem
  somente-manuais; v2 não promovido; nenhum outro gate autorizado.
- **Portão P8 (registro anterior à execução):** era decisão própria do
  operador, com evidência da prova, nunca consequência automática do
  verde.
- **Promoção do v2, GUB-008, GUB-013, GUB-016:** frentes separadas, cada
  uma com definição própria do operador.
