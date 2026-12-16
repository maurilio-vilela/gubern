# 41 — Supervisor local de vencimento de backoff

> **Estado:** desenho e Definition of Ready fechados na Frente 13/13 pela
> ADR-0031 e implementados sobre o fake contratual local na Frente 14/14
> (registro na seção 12). O supervisor só existe enquanto processo iniciado
> explicitamente pelo operador; nenhum auto-start ou serviço de sistema foi
> criado. GUB-005 permanece parcial.

## 1. Resultado da menor fatia

Esta frente fecha, como **desenho**, a lacuna que `docs/40` seção 10 deixou
explicitamente para decisão própria: um supervisor de fundo que observe o
vencimento do backoff do retry automático **sem redesenhar orçamento nem
portão** da ADR-0030.

O desenho abaixo decide:

1. o significado exato de “supervisor” num control plane local: um processo
   de fundo, iniciado e parado explicitamente pelo operador, que apenas
   **observa** pontas elegíveis e **dispara** a criação de tentativas pelo
   mesmo caminho já implementado de `runtime auto-retry` (ADR-0030/`docs/40`
   seção 12) — ele não decide elegibilidade, orçamento, vencimento nem
   efeitos por conta própria;
2. que nenhuma autoridade nova nasce com ele: sem bloco `automatic_retry`
   válido no perfil v2 não há o que observar; o teto [1, 3] (padrão 2), o
   backoff determinístico `min(900s, 30s × 2^(k−1))` e o portão fail-closed
   de efeitos `unknown` continuam sendo exatamente os da ADR-0030;
3. o ciclo de vida: início/parada explícitos pelo operador, instância única
   por diretório de estado, parada graciosa entre ticks ou antes da criação,
   e restart que re-deriva tudo dos registros persistidos;
4. a fronteira de escrita: o tick é leitura na maior parte do tempo e não
   appenda nada ao Event Ledger; a única escrita possível é a sessão
   automática que o caminho delegado criar, com a mesma auditoria de origem
   (`retry_trigger: "automatic"`) de hoje;
5. o que continua proibido mesmo com supervisor: inferir término de
   processo, recuperar (`recover`) uma sessão, aceitar efeitos `unknown`,
   remover locks, enviar sinais, retomar stdout/processo (GUB-016) ou
   despachar perfis v1/sem política;
6. a matriz de aceite (seção 8) e a Definition of Ready (seção 7) da frente
   futura de implementação, incluindo o limite honesto: provar com o fake
   contratual local não satisfaz a condição de prova por worker real
   auditado de `docs/39` seção 9 para nenhuma alegação sobre workers reais.

O `runtime auto-retry` invocado pelo operador não muda em nada: continua
existindo, continua sendo a via manual de disparar a mesma criação, e uma
invocação do operador concorrendo com um tick do supervisor resolve-se pelo
lock de execução e pelo replay por ponta já provados (no máximo uma
tentativa por ponta `interrupted`).

## 2. Fronteiras e não objetivos

### Dentro do escopo deste desenho

- Um processo supervisor local, de vida finita e escopo de um único
  workspace/estado local, que enumera pontas de cadeia candidatas, calcula
  “devido/não devido” com a fórmula da ADR-0030 e, somente quando devido,
  delega a criação ao núcleo compartilhado do retry automático.
- Ciclo de vida explícito (iniciar, parar, consultar estado) com nomes de
  trabalho propostos na seção 4.6 — nenhum deles existe no código atual.
- Instância única, parada graciosa, comportamento em crash/restart do
  próprio supervisor e observabilidade metadata-only das ações do tick.
- Herança integral, sem afrouxamento, de elegibilidade, orçamento, backoff,
  reconciliação, locks, fencing e marcação de origem de ADR-0027/0028/0029
  e ADR-0030.

### Fora do escopo

- Qualquer redesenho de orçamento (teto, padrão, contagem derivada),
  de backoff (base, fator, teto, jitter) ou do portão `unknown` — são
  contrato vigente (`docs/40` seções 4.3, 4.4 e 4.7), não parâmetros deste
  desenho.
- Auto-start em boot/login, serviço de sistema (systemd, launchd, cron ou
  equivalente) e qualquer instalação persistente: o supervisor só existe
  entre um início explícito do operador e sua parada ou morte. Persistir
  um serviço é decisão operacional posterior própria.
- `recover` automático, inferência de término por PID, idade de lock ou
  timestamp, remoção de locks residuais, envio de sinais a workers,
  leases/heartbeats de worker, reconnect/resume e retomada de
  stdout/processo (GUB-016 ou decisão posterior própria).
- Despacho paralelo de várias tentativas pelo supervisor, fila própria de
  trabalhos durável, ou qualquer segunda autoridade de contagem/vencimento
  (arquivo-contador, fila de “devidos”, flag persistida de devido).
- Retry automático de sessões v1, de terminais que não sejam a ponta
  `interrupted`, ou de qualquer ponta sem política automática válida.
- Promoção de `gubern.runtime.v2` a obrigatório, prova por worker real
  auditado, provider worker (GUB-008), gateway autenticado (GUB-013),
  rede/egress, credenciais, execução remota, consulta externa de
  idempotência e qualquer mudança de autoridade/RBAC/grants/Task Envelope.
- Declarar exactly-once fora do worker fake contratual, ou GUB-005
  completo.

## 3. Estado atual provado

Na base desta frente (`origin/main` com a Frente 11/13 integrada pelo merge
da PR #36, `75f60e7`):

- O retry automático está implementado somente como invocação explícita:
  `gubern runtime auto-retry <session-id> --profile <id>` cria no máximo uma
  tentativa automática v4 por ponta `interrupted` pós-`recover`, com
  orçamento/backoff derivados da cadeia relidos sob o lock de execução e
  portão `unknown` fail-closed (`docs/40` seção 12). Fora da invocação, o
  vencimento do backoff não é observado por ninguém: nenhum processo de
  fundo nasce, acorda ou despacha sozinho.
- Os desfechos sem escrita já existem e são reutilizáveis como vocabulário
  do tick: `not-due` (com o instante devido) e `exhausted` não criam
  sessão, evento, probe nem host; replay por ponta retorna a tentativa já
  criada sem novo spawn (`docs/40` seções 4.4–4.6).
- Terminação continua sendo declaração humana registrada: só
  `runtime recover` com `--confirm-process-stopped yes` persiste
  `interrupted`/`recovered_at` (ADR-0027/`docs/37` §5.2). O relógio de
  parede decide apenas “devido/não devido” na invocação;
  ele nunca prova término nem efeito, e `recovered_at` no futuro é
  simplesmente “não devido”.
- Não existe daemon, supervisor, fila de retry do scheduler, lease nem
  heartbeat no repositório (`docs/38` seção 2, `docs/40` seção 2). Locks
  residuais abortam sem remoção e processos fora do GUBERN não são
  sinalizados nem têm morte inferida (ADR-0024/ADR-0027).
- A contagem de tentativas automáticas deriva das sessões persistidas da
  cadeia (`retry_trigger: "automatic"`), sem arquivo-contador (ADR-0030
  item 4). O E12 segue com skip explícito neste host, sem alegação de
  sandbox verificado (`docs/40` seção 12).

## 4. Contrato proposto

### 4.1 O que o supervisor é — e o que ele nunca é

O supervisor é um **observador-disparador**: ele substitui apenas o
“alguém invocou o comando” pelo “o vencimento foi observado num tick”,
delegando 100% da decisão e da criação ao caminho existente. Ele nunca é:

- uma autoridade de elegibilidade — cadeia, perfil v2, política, orçamento
  e vencimento são re-derivados, sob o lock de execução, pela mesma rotina
  que a invocação manual usa; um tick nunca cria nada por um caminho que a
  invocação manual não criaria naquele instante;
- uma autoridade de término — a ponta só é candidata porque já está
  `interrupted` por um `recover` humano anterior; o supervisor não tem
  operação de parada de processo, não lê PID de worker e não transforma
  idade de lock ou de timestamp em declaração de morte;
- uma autoridade de efeitos — aceitação de `unknown` continua exigindo o
  operador, por tentativa, somente no retry manual (ADR-0028); se a
  tentativa disparada pelo tick reconciliar qualquer `unknown`, ela termina
  em `protocol_error` antes de qualquer efeito aceito, exatamente como na
  invocação manual (`docs/40` seção 4.7);
- um dono de estado paralelo — nenhum cursor, fila persistida ou
  “próximo tick devido” do supervisor é autoridade sobre orçamento ou
  vencimento; tudo é re-derivado dos registros a cada tick e a cada
  criação.

Em uma frase: **o supervisor pode acordar o control plane; só o control
plane decide, e só com as regras que já existem.**

### 4.2 Descoberta de candidatas (somente leitura)

A cada tick, o supervisor enumera, em modo somente leitura, as pontas de
cadeia do workspace cujo **estado persistido** já sinaliza candidatura:

1. sessão ponta de uma cadeia válida com estado `interrupted` e
   `recovered_at`/`recovery_reason` persistidos;
2. perfil resolvido no registry aprovado é `protocol_version: 2` e produz o
   mesmo `request_sha256` da ponta;
3. existe bloco `automatic_retry` válido no perfil (ausente/inválido =
   nunca candidata, sem “correção” para o padrão);
4. orçamento derivado restante (contagem de automáticas da cadeia menor
   que o orçamento vigente) — esgotado não é candidata a disparo, apenas a
   registro de desfecho no log do supervisor (seção 4.5).

A enumeração é uma triagem barata para não delegar disparos inúteis; ela
**não** é a decisão. Cadeia malformada ou ledger inválido na enumeração é
falha fechada global do tick (seção 4.6): o supervisor não dispara nada
naquele tick até que o operador corrija o estado pelas vias existentes.
Falha de elegibilidade restrita a um dispatch (ex.: fingerprint divergente
daquele dispatch) é registrada para aquele dispatch e não bloqueia a
observação dos demais — a criação delegada continua falhando fechada por
si mesma se for tentada.

A ordem de observação é determinística — por `recovered_at` crescente e,
em empate, por identificador do dispatch/sessão — para que o comportamento
do tick seja reproduzível em teste e auditável em log. Nenhuma prioridade
de negócio, peso ou política nova entra nesta fatia.

### 4.3 Tick: observação, vencimento e disparo delegado

- O intervalo entre ticks é fixo do processo supervisor (nome de trabalho:
  verificação a cada 30s, revisto apenas com evidência de custo local);
  ele é um parâmetro operacional do observador, não do contrato de
  backoff, e não altera nenhum atraso devido.
- Para cada candidata, o supervisor calcula `due_at = recovered_at +
  min(900s, 30s × 2^(k−1))` com `k` derivado da cadeia, usando relógio
  injetável em teste (nunca o relógio do host como única fonte testável).
  `agora < recovered_at` é “não devido”; avançar o relógio só muda
  “devido/não devido”, nunca prova término nem efeito.
- Não devido: nenhuma delegação, nenhuma escrita no control plane; apenas
  observação (possivelmente silenciosa no log, ver seção 4.5).
- Devido: o supervisor delega **sincronicamente** à criação automática
  existente para aquela sessão ponta — a mesma função/caminho de
  `runtime auto-retry` — que relê cadeia, contagem, orçamento e vencimento
  sob o lock de execução, sonda o sandbox, deriva a identidade v4 com a
  marcação de origem e persiste `started` antes do host. O tick só
  prossegue depois que essa criação termina (sucesso, replay, `exhausted`,
  erro de protocolo ou falha fechada); o supervisor não despacha
  tentativas em paralelo nem mantém workers “em voo” por conta própria.
- Repetir o tick sobre a mesma ponta é inócuo por construção: o replay da
  operação automática retorna a tentativa já criada sem probe, spawn ou
  evento duplicado, e uma ponta que já não está `interrupted` sai da
  enumeração.
- Um tick processa as candidatas em sequência até o fim da lista ou até
  uma parada graciosa ser observada entre criações (seção 4.4); candidatas
  restantes são reobservadas no tick seguinte, sem perda — nada do estado
  do supervisor é autoridade sobre o que falta.

### 4.4 Ciclo de vida: instância única, parada graciosa, crash

- **Início explícito.** O supervisor nasce de um comando explícito do
  operador (nome de trabalho na seção 4.6), vinculado a exatamente um
  diretório de estado local e à sua configuração/registry de perfis. Ele
  roda com os mesmos privilégios da sessão do operador: sem usuário de
  serviço (`root`/daemon), sem rede, sem credenciais, sem grants novos.
- **Instância única por estado.** Um lock de vida mantido pelo processo
  supervisor garante no máximo um supervisor por diretório de estado;
  uma segunda tentativa de início falha fechada sem perturbar o processo
  em execução. O mecanismo exato (lock de arquivo mantido por toda a vida
  do processo, liberado pelo sistema na morte do processo) é decisão da
  frente de implementação, com duas obrigações: nunca inferir morte de
  **worker** a partir deste lock, e nunca remover um lock alheio para
  “assumir” o papel.
- **Parada graciosa.** O comando de parada sinaliza o próprio supervisor
  (processo do GUBERN), que a observa entre ticks e entre criações: o
  sinal nunca é repassado a workers. Uma criação já delegada e aceita pelo
  núcleo (depois do `started` durável) não é interrompida pelo supervisor;
  ela termina ou vira evidência recuperável pelas vias existentes
  (`recover` humano), como qualquer sessão órfã. Antes do `started`
  durável, a parada simplesmente não dispara mais nada.
- **Crash do supervisor.** A morte do processo não altera tarefa, sessão,
  ledger nem locks de execução/mutação de workers — ela apenas deixa de
  observar vencimentos. Não há lease de worker nem heartbeat a expirar
  nesta fatia. Ao reiniciar, o supervisor reenumera e re-deriva tudo dos
  registros persistidos; nenhum “devido” anterior ao crash é presumido.
- **Concorrência com o operador.** Invocação manual de `auto-retry` e tick
  devido sobre a mesma ponta competem pelo mesmo lock de execução e pelo
  mesmo replay: no máximo uma tentativa automática nasce, venha de onde
  vier o disparo. O supervisor não tem precedência nem cancela invocações
  do operador.

### 4.5 Auditoria e observabilidade do supervisor

- O tick **não appenda eventos ao Event Ledger**. A trilha auditável dos
  fatos continua sendo sessão + ledger das tentativas efetivamente
  criadas, com a marcação de origem existente — o supervisor não inventa
  um segundo ledger de verdade.
- O supervisor mantém um log local próprio, metadata-only, no estado do
  workspace (fora do Event Ledger), registrando por ocorrência observada:
  instante do tick, `dispatch_id`/sessão ponta, desfecho (`due`,
  `not-due`, `exhausted`, `created` com o id da sessão criada, `replay`,
  ou código de falha fechada) e, em criações, o ordinal automático. Nada
  de prompt, objetivo, argumentos de ferramenta, texto de worker, paths do
  host, credenciais ou conteúdo de journal nesse log (ADR-0011 mantida).
  Rotação/retenção desse log é decisão operacional da implementação,
  limitada e local; ele nunca é lido como autoridade por nenhuma decisão.
- Consulta de estado do supervisor (nome de trabalho: `status`) relata
  somente metadados do próprio processo supervisor — em execução ou não,
  instante do último tick, contagens de desfechos — sem prometer nada
  sobre workers, sessões ou efeitos.
- Respostas `not-due`/`exhausted` observadas no tick são leituras sem
  escrita no control plane, no mesmo padrão já decidido para a invocação
  manual (`docs/40` seção 4.8).

### 4.6 Operação (fixada na implementação, Frente 14/14)

A lista fechada de opções foi fixada pela frente de implementação
espelhando o padrão de `runtime run`/`retry`/`auto-retry`:

- `gubern runtime supervisor start [--config <path>] [--interval-ms <n>]`
  — inicia o observador vinculado ao estado/configuração correntes como
  processo destacado; falha fechada se já houver instância para aquele
  estado. `--interval-ms` (10–3600000, padrão 30000) é apenas o intervalo
  operacional entre ticks (§4.3), nunca um decreto de vencimento. Sem
  flags de confirmação de término ou de efeitos desconhecidos: o
  supervisor não tem o que confirmar. O processo destacado executa o
  comando interno `runtime supervisor run` com as mesmas opções, que não
  é uma operação adicional de operador.
- `gubern runtime supervisor stop` — pede parada graciosa do supervisor do
  estado corrente (seção 4.4); nunca sinaliza workers.
- `gubern runtime supervisor status` — leitura metadata-only do processo
  supervisor (seção 4.5).

Duas ausências são parte do contrato, não lacunas: não há flag para
“forçar vencido” (vencimento é derivado, não decretável) e não há flag
para aceitar `unknown` (o portão é da ADR-0030 e o supervisor não o toca).

Ordem obrigatória de um tick devido (espinha existente, sem passo novo de
autoridade):

1. enumerar candidatas somente-leitura (seção 4.2), em ordem determinística;
2. para cada candidata, derivar vencimento; não devido encerra a observação
   daquela ponta sem delegação nem escrita;
3. devido delega sincronicamente à criação automática existente, que
   executa sua própria ordem fail-closed completa (`docs/40` seção 4.6,
   passos 1–11): validação, resolução de cadeia, replay por ponta,
   orçamento, vencimento sob lock, ledger/locks, probe, sessão `starting`,
   `started` antes do host, fence;
4. registrar o desfecho apenas no log local do supervisor (seção 4.5);
5. observar parada graciosa entre criações; parado, o tick termina sem
   disparar o restante.

### 4.7 Falhas: o que o tick faz quando algo está errado

| Falha | Comportamento do supervisor |
|---|---|
| Ledger/cadeia globalmente inválido na enumeração | Tick inteiro falha fechado: nenhum disparo; estado intacto; aguarda correção pelo operador nas vias existentes |
| Dispatch inelegível isolado (fingerprint/política/chain daquele dispatch) | Desfecho registrado para aquele dispatch; demais candidatas seguem; a criação delegada, se tentada, falha fechada por si mesma |
| Lock de execução residual ou probe indisponível | Igual à invocação manual: aborta sem criar sessão, sem remover lock, sem chamar worker; desfecho `failed-closed` no log |
| Orçamento esgotado | Sem escrita no control plane; a ponta sai da enumeração de disparo (continua o retry manual disponível ao operador) |
| Reconciliação com `unknown > 0` na tentativa disparada | Portão da ADR-0030: `protocol_error` antes de efeitos, resumo persistido, `effect_attestation: none`; ponta terminal não retryável |
| Relógio anterior a `recovered_at` (skew) | “Não devido”, jamais prova de qualquer coisa sobre o processo anterior |
| Crash/morte do supervisor | Nenhuma escrita; invocações manuais seguem funcionando; restart re-deriva tudo |

Em nenhum caso o supervisor “tenta de novo mais forte”: reobservação só
acontece no tick seguinte, e toda criação continua revalidando tudo sob
lock no instante em que acontece.

## 5. Efeitos do worker e limite honesto

| Garantia | Quem sustenta | Limite |
|---|---|---|
| No máximo uma tentativa automática nova por ponta `interrupted`, com o mesmo request — também via tick | Lock de execução + reconsulta sob o lock + replay por ponta (existentes) | Processos fora do GUBERN podem adulterar arquivos; fora do modelo de ameaça local |
| Orçamento, teto e backoff idênticos aos da invocação manual | Derivação dos registros persistidos + fórmulas fixas da ADR-0030 | O supervisor não tem parâmetros próprios de orçamento/backoff; relógio só decide “devido/não devido” |
| Não repetição de efeito `completed`; `failed` reexecutável uma vez sob a mesma chave | Worker contratual v2 (journal + reconciliação) sob parser estrito | Só para worker que implemente `docs/39` §4.3/§4.4; provado apenas com o fake local da matriz da seção 8 |
| Nenhum efeito `unknown` executado por tentativa disparada pelo tick | Portão de reconciliação em sessão (adapter) + limite da ADR-0029 | A tentativa pode nascer e abortar em `protocol_error`; o custo é a tentativa e o orçamento, nunca o efeito repetido |
| Observação pontual do vencimento sem operador presente | Processo supervisor em execução (enquanto vivo) | Se o supervisor morre ou nunca foi iniciado, o vencimento só é observado na próxima invocação/tick — idêntico ao comportamento atual |
| Efeitos exactly-once/at-most-once de worker arbitrário, v1 ou real sem auditoria | **Ninguém** | `docs/38` §8 e `docs/39` §6 continuam valendo; esta frente não cria nenhuma alegação nova |

## 6. Segurança, autoridade e multi-workspace

- **Nenhuma mudança de autoridade:** nenhum grant, credencial, RBAC, Task
  Envelope, orçamento de modelo, política de autonomia ou permissão de
  agente é criado ou alterado. O supervisor roda como o próprio operador,
  na sessão dele, sem usuário de serviço, sem rede e sem segredos: o opt-in
  continua morando exclusivamente no bloco `automatic_retry` do perfil v2
  aprovado no registry (ADR-0030), e o supervisor não o amplia, não o
  substitui e não o contorna. Agentes não podem iniciar o supervisor como
  forma de auto-autorizar qualquer coisa — iniciar/parar são atos do
  operador, e mesmo iniciado ele só dispara o que a invocação manual já
  dispararia.
- **Término e efeitos desconhecidos continuam humanos:** a única declaração
  herdada é a do `runtime recover` da ponta; o supervisor não declara
  término, não aceita `unknown` e não pede nem dispensa confirmações. O
  retry manual com suas duas declarações permanece disponível e
  intocado.
- **Sem rede, provider, egress ou sinais:** o tick é leitura local mais
  delegação ao host local já existente, com o mesmo sandbox e o mesmo wire
  v2. Nenhum socket, serviço de sistema, acesso remoto ou sinal a processo
  de worker é introduzido. O lock de vida do supervisor (seção 4.4) é
  sobre o próprio processo supervisor — jamais sobre workers.
- **Fail-closed em toda fronteira:** estado corrompido, política inválida,
  lock residual, probe indisponível ou segunda instância abortam sem
  escrita indevida e sem remoção de locks alheios; o supervisor nunca
  “assume” um papel por ausência de lock.
- **Multi-workspace/tenancy:** nenhum impacto novo. Cada supervisor é
  vinculado a exatamente um diretório de estado/configuração de workspace;
  ele nunca enumera nem dispara em outro workspace/tenant, e a contagem e
  o vencimento continuam por `dispatch_id` dentro do estado daquele
  workspace. Supervisores de workspaces distintos são processos
  independentes; o mesmo estado nunca tem duas instâncias.

## 7. Definition of Ready para a frente de implementação

| Item | Decisão pronta para implementação |
|---|---|
| Objetivo observável | Supervisor local opt-in, iniciado pelo operador, observa pontas `interrupted` de cadeias v2 com política válida; ao vencer o backoff, dispara a criação automática existente exatamente uma vez por ponta (mesmo request/identidade/marcação da invocação manual); não devido, esgotado, v1/sem política, estado inválido ou `unknown` falham fechados sem escrita indevida |
| Owner e workspace | GUBERN Core; workspace técnico local `gubern`; nenhum workspace de negócio/tenant é acessado |
| Dependências | ADR-0031/`docs/41` integrados; ADR-0030/`docs/40` (orçamento/backoff/portão implementados), ADR-0029/`docs/39`, ADR-0028/`docs/38`, ADR-0027/`docs/37`, ADR-0025, ADR-0024, ADR-0022, ADR-0011 |
| Risco e autoridade | L1 local com processo de fundo iniciado pelo operador; nenhuma autoridade nova, nenhum auto-start, nenhuma credencial/rede/sinal; instância única por estado; parada graciosa sem tocar workers |
| Dados/caminhos permitidos | Código e testes do core; supervisor vinculável somente a estados em fixtures temporárias nos testes; log local metadata-only dentro do estado da fixture. Nenhum `.env`, sessão de CLI ou dado de cliente |
| Caminhos proibidos | Estados reais `.gubern` fora de fixtures, serviços de sistema/boot, rede/providers, journals fora das fixtures, worktrees de usuário, qualquer escrita do tick fora da sessão que a delegação criar |
| Write set esperado | Novo módulo do supervisor e sua fiação em `src/runtime-adapter.ts`/`src/cli.ts` somente para delegar ao núcleo existente e expor start/stop/status, testes focados novos (`runtime-backoff-supervisor`) e ajustes mínimos nos testes de adapter/CLI/restart, documentos afetados (`docs/22`, `docs/40`, `docs/41`, backlog, handoff) e blueprint |
| Write set excluído | Orçamento/backoff/portão (`automatic_retry`, fórmulas e `validateEffectState` da ADR-0030), `contracts/task-envelope.schema.json`, `contracts/runtime-protocol.schema.json` (wire v2 não muda), transições de `src/task-scheduler.ts`, execução/perfis de sandbox em `src/sandbox-runner.ts`, `runtime run` e `runtime retry` manual além do estritamente necessário para compartilhar o núcleo |
| Runtime, budget e timeout | Node.js 22.16+ e `node:test`, sem provider/tokens/custo; worker fake contratual local sem rede; relógios e intervalo de tick injetáveis em teste; supervisor real em subprocesso nos cenários de ciclo de vida |
| Conexões/grants/aprovações | Nenhuma conexão ou grant. Push/PR pelo fluxo normal; merge deste desenho é pré-requisito de base, não efeito da implementação |
| Critérios e testes | Matriz da seção 8 sobre o fake local, `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes; S12 sem skip silencioso quando o probe existe |
| Condição de parada | Entregar somente o observador-disparador sobre o caminho existente, com orçamento/backoff/portão herdados. Não introduzir auto-start/serviço, `recover` automático, inferência de término, fila/cursor-autoridade, paralelismo por tick, reconnect/resume, não implementar para v1, não alegar exactly-once fora do fake contratual, não declarar prova por worker real nem GUB-005 completo |

## 8. Matriz obrigatória de aceite da implementação futura

| ID | Cenário e prova exigida |
|---|---|
| S1 | Feliz: ponta `interrupted` v2 pós-`recover`, política válida, backoff vencido sob relógio injetado → tick dispara exatamente uma sessão automática v4 (mesmo `dispatch_id`/`request_sha256`/`effect_scope`, `started` durável antes do host, uma chamada ao host, marcação `retry_trigger: "automatic"`), sem nenhuma invocação manual |
| S2 | Não devido não escreve: tick antes de `recovered_at` + atraso (incl. relógio anterior a `recovered_at`) → zero sessão, evento no ledger, probe, lock de execução ou host; apenas observação/`not-due` no log do supervisor |
| S3 | Tick repetido é replay: ticks seguintes sobre a mesma ponta retornam/não recriam a tentativa já criada; zero spawn/evento/efeito extra observados por instrumentação |
| S4 | Instância única: iniciar um segundo supervisor para o mesmo estado falha fechado sem perturbar o primeiro; supervisores de estados distintos coexistem sem se enumerar |
| S5 | Concorrência operador × tick: invocação manual de `auto-retry` e tick devido simultâneos sobre a mesma ponta produzem no máximo uma sessão e um spawn |
| S6 | Esgotado/inelegível sem escrita: orçamento derivado esgotado, perfil v1 ou sem bloco, política inválida → nenhuma criação; ledger e sessões inalterados; retry manual continua disponível |
| S7 | Portão `unknown` herdado: fake reconcilia `unknown > 0` na tentativa disparada pelo tick → `protocol_error` antes de qualquer efeito aceito (contagem de efeitos no fake = 0 para as chaves `unknown`), resumo persistido, `effect_attestation: none`, ponta terminal não retryável |
| S8 | Guardas herdadas: cadeia/ledger inválidos (globais: tick inteiro não dispara), fingerprint/política divergente daquele dispatch, locks residuais abortam antes de escrita/host sem remover lock; lock de vida jamais remove lock de worker |
| S9 | Ciclo de vida: `stop` entre ticks não dispara nada depois; `stop` durante a observação não inicia criação; criação já aceita (após `started`) não é interrompida nem sinalizada pelo supervisor; morte abrupta do supervisor não altera sessão/ledger/tarefa |
| S10 | Restart re-deriva: supervisor morto e reiniciado reenumera do estado persistido, honra orçamento/backoff derivados (sem presumir vencimento pré-crash) e não duplica tentativas criadas antes do crash |
| S11 | Auditoria/privacidade/isolamento: log do supervisor e `status` metadata-only (nenhum prompt, argumento, texto, path de host ou credencial); tick sem disparo não appenda ao ledger; supervisor de um estado jamais enumera/dispara em outro |
| S12 | Sandbox real pelo adapter: cenário com worker fake atrás do probe `bwrap`+`prlimit` reais quando o probe existe (sem skip silencioso); indisponibilidade registrada com o motivo, nunca convertida em alegação de suporte — e nenhum verde desta matriz é apresentado como prova por worker real auditado |

Todo teste deve afirmar também a ausência de sessões, eventos, spawns e
efeitos extras — contagem observada por instrumentação do host/worker fake
e arquivos de fixture, não só pela saída da CLI ou do log do supervisor.

## 9. Critérios de aceite desta Frente 13/13 (somente desenho)

1. `docs/41` e ADR-0031 decidem, sem deixar lacuna operacional: significado
   de supervisor como observador-disparador, descoberta de candidatas,
   tick/vencimento delegados, ciclo de vida com instância única e parada
   graciosa, auditoria metadata-only, comportamento em falhas, relação com
   a invocação manual, Definition of Ready e matriz S1–S12 para a
   implementação — tudo sem redesenhar orçamento, backoff ou portão da
   ADR-0030.
2. Nenhum arquivo de `src/`, `test/`, `contracts/` ou `config/` é alterado;
   nenhum comando, flag, serviço ou processo é alegado como existente.
3. Limites confirmados com o operador preservados por escrito: sem mudança
   de autoridade/RBAC/grants/Task Envelope; sem auto-start/serviço de
   sistema; sem `recover`/inferência de término; sem exactly-once fora do
   fake contratual e sem GUB-005 completo; compatibilidade v1 intacta; sem
   rede/provider/egress/sinais; gates `npm run check`,
   `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes.
4. Blueprint, README, backlog (`docs/11`, `docs/25`) e este desenho
   registram a frente, `docs/22`/`docs/40` ganham apenas ponteiros, e
   `docs/34-agent-handoff.md` é atualizado com o registro da integração da
   PR #36 (Frente 12/13) e desta Frente 13/13, em commit/PR próprios, com
   parada ao concluir esta frente final da numeração.

## 10. Evolução posterior

- **Implementação do supervisor:** executada na Frente 14/14 sobre o fake
  contratual local (registro na seção 12), somente após este desenho
  integrado e definição expressa do operador — a ADR-0031 isolada não
  autorizou código.
- **Prova por worker real auditado:** continua sendo a condição de
  `docs/39` seção 9 para qualquer alegação sobre workers efetivos e para
  habilitar a política automática em perfis reais; o verde de S1–S12 sobre
  o fake não a substitui. Provider worker segue GUB-008.
- **Promoção de `gubern.runtime.v2` a obrigatório:** decisão posterior,
  com evidência de worker real — não tomada aqui.
- **Reconnect/resume, leases, heartbeats e retomada de stdout:** GUB-016
  ou decisão própria; um supervisor de workers vivos seria essa decisão,
  não uma extensão natural deste observador de vencimento.
- **Auto-start/serviço de sistema:** decisão operacional posterior própria,
  se um dia fizer sentido; este desenho não instala nem pressupõe nenhum.
- **Gateway autenticado:** GUB-013, frente separada; nada aqui autentica,
  concede ou expõe o control plane.

## 11. Registro da Frente 13/13

- Base: `main` integrada após o merge autorizado da PR #36 (`75f60e7`, head
  `d065cf3`; Frente 12/13 desta sessão, com `--match-head-commit` travado
  nesse head e checks verdes), em branch/worktree dedicados
  `docs/gub-005-front13-backoff-supervisor-design`. O checkout principal
  local (atrasado e com `AGENTS.md` modificado/`AGENTS.mdOB` não
  rastreado) não foi tocado.
- Definição fixada pelo operador nesta sessão: Frente 12/13 = integrar a
  PR #36; Frente 13/13 = somente desenho (docs) do daemon/supervisor de
  fundo que observe o vencimento do backoff sem redesenhar orçamento
  (opt-in [1, 3], padrão 2) nem o portão fail-closed de `unknown` — nenhuma
  Frente 12/13 constava dos documentos versionados antes desta sessão.
- Entrega: este documento, a ADR-0031, e os registros em blueprint, README,
  `docs/11`, `docs/25`, `docs/34` e ponteiros em `docs/22`/`docs/40`.
  Nenhum código, schema, contrato executável, perfil ou teste foi
  alterado; nenhum processo de fundo foi criado ou iniciado.
- Validação e limites residuais: ver os registros das Frentes 12/13 e
  13/13 em `docs/34-agent-handoff.md`. GUB-005 permanece parcial;
  exactly-once continua valendo somente para o fake contratual; o E12
  segue sem alegação de sandbox verificado; implementação do supervisor,
  prova por worker real, promoção do v2, reconnect/resume (GUB-016),
  provider worker (GUB-008) e gateway autenticado (GUB-013) continuam
  fora desta fatia.

## 12. Registro da implementação (Frente 14/14)

- Base: `main` integrada após o merge autorizado da PR #37 (`dc4e806`, head
  `78a9259`; checks `validate (22)`, `validate (24)`, `validate (26)` e
  GitGuardian verdes e `npm run check` local do worktree da Frente 13/13
  verde antes do merge, com `--match-head-commit` travado), em
  branch/worktree dedicados `feat/gub-005-front14-backoff-supervisor`. O
  checkout principal local (atrasado e com `AGENTS.md`
  modificado/`AGENTS.mdOB` não rastreado) não foi tocado. A implementação
  foi definida e autorizada pelo operador nesta sessão executando as
  seções 7/8 — a ADR-0031 isolada não autorizava código.
- Entrega: novo módulo `src/runtime-backoff-supervisor.ts` (enumeração
  somente leitura por dispatch com ordem determinística, vencimento
  derivado pela fórmula exportada da ADR-0030 sem duplicação, delegação
  síncrona sequencial ao núcleo existente de `runtime auto-retry`, lock
  de vida por estado, status metadata-only e log local metadata-only com
  rotação em um único arquivo `.1` ao exceder 1 MiB) e fiação mínima em
  `src/cli.ts` (`runtime supervisor start|stop|status`, além do comando
  interno `run` do processo destacado iniciado por `start`). A única
  alteração em `src/runtime-adapter.ts` foi exportar
  `automaticRetryDelaySeconds`; orçamento, backoff, portão `unknown`,
  `validateEffectState`, contratos/wire v2, scheduler, sandbox e retry
  manual não foram alterados (write set excluído da seção 7 respeitado).
- Ciclo de vida como implementado: `start` verifica instância viva no
  lock, destaca o processo, aguarda o anúncio de prontidão após adquirir
  o lock e só então reporta sucesso; segunda instância com pid vivo
  falha fechada. Lock obsoleto somente é substituído quando o pid do
  próprio supervisor está comprovadamente morto (ESRCH) — nunca lock de
  worker, nunca lock de pid vivo. `stop` sinaliza apenas o pid do
  supervisor registrado no lock; o sinal é observado entre
  ticks/criações, nunca repassado a workers, e criação já aceita termina
  pelas vias existentes. `status` relata apenas metadados do supervisor
  (execução, pid, início, último tick, contagens de desfechos).
- Matriz: S1–S11 e S11b (rotação do log) mais o teste de integração CLI
  `start/status/stop` em `test/runtime-backoff-supervisor.test.ts`, sobre
  o fake contratual local com relógio injetado e contagens observadas por
  instrumentação. S12 segue o padrão do E12: neste host o probe real
  `bwrap`/`prlimit` está indisponível (user namespaces bloqueados), o
  skip é explícito com o motivo registrado e nenhuma alegação de
  sandbox verificado ou de prova por worker real é feita; em ambiente
  com o probe, o cenário S12 exercita o caminho real pelo adapter.
- Segurança, autoridade e multi-workspace: nenhuma autoridade nova — sem
  bloco `automatic_retry` válido no perfil v2 aprovado não há candidatura,
  e o supervisor só dispara o que a invocação manual dispararia naquele
  instante, revalidado sob o lock de execução pelo núcleo delegado. Cada
  supervisor é vinculado a exatamente um diretório de estado; nenhum
  outro workspace/tenant é enumerado, e nenhum segredo é lido, enviado a
  subagentes ou escrito em log/status (somente ids opacos de
  dispatch/sessão e contagens).
- GUB-005 permanece parcial: a garantia vale somente para o worker fake
  contratual; prova por worker real auditado (`docs/39` §9), promoção do
  v2 a obrigatório, reconnect/resume (GUB-016), provider worker
  (GUB-008), gateway autenticado (GUB-013), auto-start/serviço de sistema
  e exactly-once fora do fake continuam fora desta fatia e exigem
  definições próprias.

**Ponteiro da Frente 16:** os critérios da prova por worker real auditado
— condição registrada nesta seção e em `docs/39` seção 9 — foram
desenhados em `docs/42`/ADR-0032 (definição operacional de worker real
auditado, classes A/B, checklist v2, probe verde no host-alvo, evidência
independente da CLI, matriz P1–P10 e Definition of Ready da fase 2). A
prova continua pendente; nenhum verde de S1–S12 sobre o fake a substitui
e nenhum cenário da fase 2 foi executado.

## 13. Rotinas no mesmo processo (docs/57 §12)

O `runtime supervisor run` passa um `onTick` que, depois de cada tick de backoff, roda um tick do
motor de rotinas governadas. O gancho já existia; nenhuma decisão de backoff, desfecho, log ou
status deste supervisor mudou. O estado das rotinas fica em arquivo próprio
(`routine-ticker-status.json`) e uma falha de rotina não interrompe o laço.
