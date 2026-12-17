# 40 — Retry automático local com orçamento e backoff

> **Estado:** desenho e Definition of Ready fechados na Frente 10/13 pela ADR-0030;
> menor fatia implementada na Frente 11/13 somente sobre o worker fake contratual
> local (registro na seção 12). Nenhuma prova por worker real, daemon ou alegação
> nova de efeitos foi feita; GUB-005 permanece parcial.

## 1. Resultado da menor fatia

Esta frente fecha a decisão que `docs/39` seção 9 deixou explicitamente aberta: um
retry automático ainda exigiria decisão própria de orçamento/backoff e prova por
worker real auditado — nada disso estava decidido ali.

O desenho abaixo decide:

1. o significado exato de “automático” num control plane local **sem daemon**:
   a decisão de criar a nova tentativa é automática (orçamento, backoff e
   elegibilidade derivados dos registros persistidos), mas ela só é executada quando
   o control plane local é invocado — nenhum processo de fundo nasce, acorda ou
   despacha sozinho;
2. quem pode ser retryado automaticamente: somente cadeias sob o protocolo
   `gubern.runtime.v2` com worker contratual (ADR-0029); sessões e perfis v1 nunca
   são elegíveis, e o comportamento v1 permanece byte-idêntico ao atual;
3. o orçamento: opt-in por perfil, com teto rígido no contrato, derivado da cadeia
   persistida (sem arquivo-contador e sem nenhuma autoridade nova);
4. o backoff: determinístico, sem jitter, calculado de `recovered_at` da ponta da
   cadeia e de relógio injetável em teste;
5. o gate de efeitos: reconciliação com qualquer efeito `unknown` jamais é aceita
   automaticamente — a tentativa automática aborta na reconciliação, antes de
   qualquer efeito, e a cadeia termina em erro de protocolo, sem reutilização;
6. a matriz de aceite (seção 8) e a Definition of Ready (seção 7) da frente futura
   de implementação, incluindo o limite honesto: provar com o fake local não
   satisfaz a condição de prova por worker real auditado de `docs/39` seção 9 para
   nenhuma alegação sobre workers reais.

O retry manual existente (`runtime retry`, ADR-0028) não muda em nada: continua
sendo o único caminho implementado, continua exigindo as duas declarações literais
do operador por tentativa, e continua disponível para qualquer cadeia elegível —
inclusive quando o retry automático está desabilitado, não devido, esgotado ou
bloqueado por erro de protocolo.

## 2. Fronteiras e não objetivos

### Dentro do escopo deste desenho

- Elegibilidade automática sobre cadeias de tentativas já definidas (ADR-0027,
  ADR-0028 e ADR-0029): mesma resolução de cadeia, mesmo fingerprint
  `request_sha256`, mesmos locks, mesmo fencing, mesma ordem fail-closed.
- Orçamento de tentativas automáticas por dispatch, opt-in por perfil v2, com
  teto rígido e contagem derivada dos registros persistidos.
- Backoff determinístico entre a declaração de término registrada em
  `runtime recover` e a criação da tentativa automática.
- As regras de reconciliação da ADR-0029 aplicadas sem afrouxamento: `completed`
  nunca é reexecutado, `failed` conhecido pode ser reexecutado uma vez sob a mesma
  `effect_key`, e `unknown` nunca prossegue automaticamente.
- Auditoria metadata-only das tentativas automáticas no namespace `runtime:v4:*`.

### Fora do escopo

- Qualquer daemon, scheduler de fundo, supervisor, lease, heartbeat, reconnect ou
  resume de stdout/processo (GUB-016 ou decisão posterior própria). “Automático”
  aqui não significa “desassistido em segundo plano”.
- Retry automático de sessões v1, de qualquer terminal conhecido que não seja a
  ponta `interrupted` da cadeia, ou de sessões não finais.
- Aceitar efeitos `unknown` sem operador: nenhuma confirmação é inferida, reusada
  ou dispensada para esse fim. A confirmação de término já registrada pelo
  `runtime recover` da ponta é a única declaração herdada, e apenas como fato
  registrado sobre a sessão anterior — nunca como aceitação de efeitos
  desconhecidos, como já fixado em `docs/37` seção 5.2 e na ADR-0028.
- Inferir morte de processo por PID, timestamp ou lock residual; remover locks;
  enviar sinais (ADR-0024/ADR-0027, mantidas).
- Troca de perfil, comando, limites, diretório de trabalho ou revisão do plano como
  “retry automático” (continuaria sendo um novo dispatch, não um retry).
- Promoção de `gubern.runtime.v2` a protocolo obrigatório de novos perfis: decisão
  posterior, a tomar com evidência de worker real (ADR-0029/`docs/39` seção 9).
- Provider worker real, gateway autenticado, rede/egress, credenciais, grants,
  execução remota, consulta externa de idempotência, mudanças no Task Envelope,
  nas transições do scheduler, nos perfis de sandbox ou no wire v2 (GUB-008,
  GUB-013 e GUB-016 continuam frentes separadas).
- Declarar exactly-once fora do worker fake contratual, ou GUB-005 completo.

## 3. Estado atual provado

Na base desta frente (`origin/main` pós-integração da Frente 9/13):

- O único retry implementado é o explícito e singular da ADR-0028: o operador
  confirma literalmente o término do processo anterior e a aceitação de efeitos
  desconhecidos, e nasce no máximo uma nova tentativa por sessão anterior
  `interrupted` válida, com o mesmo `request_sha256` (`docs/38`).
- Para perfis v2, a ADR-0029 implementou identidade durable de efeitos: escopo
  estável por dispatch, `effect_key` por operação, journal cooperativo do worker e
  reconciliação obrigatória no início de toda tentativa que não é a primeira.
  Com qualquer `unknown` reconciliado, a tentativa só prossegue com as
  confirmações humanas do retry manual; o texto vigente registra ainda que
  “retry automático permanece proibido mesmo com reconciliação completa”
  (`docs/39` seção 4.4) — pela ausência desta decisão e da prova por worker real,
  não por uma impossibilidade do mecanismo sob o fake contratual.
- `interrupted` só é persistido por `runtime recover`, que exige a declaração
  literal `--confirm-process-stopped yes` do operador sobre a sessão específica
  (`docs/37` seção 5.2; ADR-0027). Nenhuma operação infere término por PID,
  timestamp ou resíduo de lock.
- Não existe daemon, fila de retry pelo scheduler nem qualquer despacho sem
  comando explícito do operador (`docs/38` seção 2). A tarefa de uma sessão
  `interrupted` permanece `queued` e pode ser re-despachada somente pelas vias já
  decididas; nenhuma transição do scheduler é tocada por este desenho.
- A contagem de tentativas já é derivada dos registros persistidos na resolução da
  cadeia (`docs/38` seção 4.2): não existe arquivo-contador, e qualquer
  multiplicidade ilegítima, elo ausente/duplicado, ciclo ou fingerprint não
  constante falha fechado antes de probe e de host.
- O E12 (sessão pelo adapter real atrás de `bwrap`+`prlimit`) segue registrado
  como indisponível neste ambiente, com skip explícito e sem alegação de suporte
  de sandbox (`docs/39` seção 10). Nada neste desenho depende de alegar o contrário.

## 4. Contrato proposto

### 4.1 O que “automático” significa aqui

Automático é a **decisão**: dados a ponta da cadeia, a política do perfil e o
instante da invocação, o control plane decide sozinho — sem nova declaração do
operador por tentativa — se pode criar exatamente uma nova tentativa, apenas
registra o resultado, ou falha fechado. Automático **não** é a execução em
segundo plano: na ausência de daemon (fora do escopo, seção 2), a tentativa só
nasce no instante em que o operador invoca a operação da seção 4.6. Se
a invocação ocorrer antes do backoff devido, a resposta é informativa e
nenhuma escrita acontece (seção 4.4).

Esta leitura é deliberada: ela entrega o valor operacional do retry automático
(nenhuma confirmação repetida por tentativa, orçamento e espera decididos pelo
control plane) sem inventar um supervisor, sem transformar relógio em autoridade
e sem acoplar esta fatia ao reconnect/resume de GUB-016.

### 4.2 Elegibilidade pré-dispatch (todas fail-closed)

Uma tentativa automática só pode ser criada se **todas** as condições abaixo
forem verdadeiras no momento da criação, relidas sob o lock de execução:

| # | Condição | Fonte |
|---|---|---|
| 1 | Cadeia válida do `dispatch_id` (ADR-0028/ADR-0029): exatamente uma base, elos íntegros, fingerprint e `effect_scope` constantes onde aplicável | `docs/38` §4.2, `docs/39` §5 |
| 2 | A ponta da cadeia está `interrupted`, com `recovered_at` e `recovery_reason` persistidos — portanto o término do processo anterior já foi declarado por um operador em `runtime recover` | ADR-0027/`docs/37` §5.2 |
| 3 | O perfil resolve `protocol_version: 2` no registry aprovado e produz o mesmo `request_sha256` da ponta; qualquer sessão v1 na base da cadeia torna o dispatch inelegível | ADR-0029 (§10: comparação contra o registry) |
| 4 | Existe bloco de política automática válido no perfil (seção 4.3); ausente = desabilitado | seção 4.3 |
| 5 | A contagem derivada de tentativas automáticas da cadeia é menor que o orçamento do perfil (seção 4.3) | seção 4.3 |
| 6 | O instante da invocação é maior ou igual a `recovered_at` + backoff devido (seção 4.4); relógio anterior a `recovered_at` nunca é devido | seção 4.4 |
| 7 | Cadeia do ledger válida, sem lock de mutação residual da ponta e com o lock de execução por tarefa adquirível (resíduo aborta sem remoção) | ADR-0027/ADR-0028 |
| 8 | O probe de sandbox está disponível no passo de criação, exatamente como no retry manual | ADR-0028 §5.2 |

Qualquer condição falsa aborta **antes** de sessão nova, probe (salvo o passo 8,
na ordem), evento ou host, sem remover locks e sem alterar tarefa, sessão anterior
ou ledger. Nenhuma condição é suprida por heurística: em particular, a condição 3
existe porque, sem o contrato v2, não há reconciliação possível no início da
tentativa — e aceitar `unknown` automaticamente está proibido (seção 4.6).

### 4.3 Orçamento: opt-in por perfil, teto rígido, contagem derivada

- O retry automático é **opt-in por perfil v2**: somente perfis que declararem um
  bloco de política dedicado (`automatic_retry`, nome e forma fixados pela
  Frente 11/13 — seção 12) podem criar tentativas automáticas. Perfil sem o
  bloco é idêntico ao comportamento atual: apenas o retry manual.
- O único parâmetro configurável pelo perfil é o orçamento:
  `max_automatic_attempts`, inteiro em **[1, 3]**, com padrão **2** quando o bloco
  está presente sem o campo. Fora do intervalo, não inteiro, campo desconhecido no
  bloco ou bloco malformado tornam a política inválida: o dispatch fica
  inelegível e falha fechado — nunca “usa o padrão por cima” de uma política
  inválida.
- O teto de 3 é do **contrato**, não do perfil: nenhum perfil, configuração ou
  workspace pode autorizar mais tentativas automáticas por dispatch do que o
  contrato permite, e o validador da política rejeita valores acima do teto antes
  de qualquer criação. O padrão conservador (2) existe para que a primeira
  implementação prove o mecanismo com a menor exposição.
- A contagem é **derivada da cadeia**: número de sessões da cadeia marcadas como
  criadas automaticamente (seção 4.7), relido sob o lock de execução antes de
  criar a próxima — o mesmo padrão “sem arquivo-contador” da ADR-0028. Tentativas
  manuais não consomem o orçamento automático nem o restauram: o orçamento é por
  `dispatch_id` (mesma revisão, mesmo request), monotônico ao longo da cadeia e
  nunca reseta. Repetir invocações humanas entre tentativas automáticas não
  devolve orçamento; somente uma nova revisão/dispatch — fora desta fatia —
  começa um orçamento novo.
- Orçamento esgotado falha fechado com instrução para o caminho manual existente
  (`runtime retry` da ponta `interrupted`, com suas duas confirmações). O retry
  manual permanece sempre disponível: o orçamento automático limita apenas o
  automático, jamais a decisão humana.

### 4.4 Backoff determinístico, sem jitter e sem relógio-autoridade

- Para a *k*-ésima tentativa automática do dispatch (*k* = contagem derivada + 1),
  o atraso exigido é `min(900s, 30s × 2^(k−1))`: 30s, 60s, 120s para *k* = 1, 2, 3.
  Os parâmetros (base 30s, fator 2, teto 900s) são fixos do contrato nesta fatia —
  não são configuráveis por perfil, justamente para não multiplicar a superfície
  de política antes de haver evidência de worker real.
- O vencimento é `recovered_at` da ponta `interrupted` somado ao atraso de *k*.
  Invocação em instante anterior é “ainda não devido”: resposta metadata-only com
  o instante devido, sem sessão, sem probe, sem lock de execução e sem host.
- Não há jitter: a decisão deve ser reproduzível em replay, em restart de
  processo e em teste com relógio injetado (a implementação deve aceitar relógio
  injetável no mesmo padrão dos testes atuais, nunca o relógio do host como
  única fonte de verdade testável). Um `recovered_at` no futuro em relação ao
  relógio da invocação é simplesmente “não devido”, jamais uma prova de qualquer
  coisa sobre o processo anterior.
- Não há expiração temporal da elegibilidade apenas pelo passar do tempo: uma
  ponta `interrupted` antiga continua exigindo cadeia válida, locks livres,
  fingerprint idêntico e orçamento — as mesmas guardas de qualquer retry. Criar
  uma janela de expiração exigiria outra decisão (com GUB-016), não esta.

### 4.5 O que não muda

- `runtime run` continua replay/idempotência e nunca retrya, automática ou
  manualmente (`docs/38` seção 6 estendida por esta decisão: `run` sobre uma
  ponta `interrupted` continua apontando as vias existentes, nunca despachando).
- `runtime retry` manual continua byte-idêntico em flags, confirmações, ordem e
  replay. A operação automática é separada e não aceita as flags de
  confirmação do manual (seção 4.6).
- Nenhuma sessão existente é reescrita; leitores continuam aceitando v1–v4
  estritamente. A forma exata de marcar “criada automaticamente” é decisão da
  frente de implementação (seção 4.7), com vetores fixos obrigatórios, no padrão
  aditivo das ADR-0027/0028/0029.

### 4.6 Operação (implementada na Frente 11/13 sobre o fake local)

`gubern runtime auto-retry <session-id> --profile <id>` **existe no código
atual**: foi implementada na Frente 11/13 somente sobre o worker fake
contratual local (registro na seção 12), com a lista fechada de opções
`--config`/`--profile` (flags de confirmação manual rejeitadas) espelhando o
padrão de `runtime run`/`runtime retry`, e `--profile` obrigatório produzindo
o mesmo `request_sha256` da ponta. O supervisor da Frente 14/14 delega a este
mesmo núcleo (seção 13). Habilitar `automatic_retry` em perfil real fora do
arranjo provado (Portão P8) segue `PENDENTE DE APROVAÇÃO HUMANA`; GUB-005
permanece parcial. Duas ausências são parte do contrato, não lacunas:

- **Sem `--confirm-process-stopped`:** a operação só é elegível sobre uma ponta
  já `interrupted`, ou seja, o término do processo anterior daquela sessão já foi
  declarado e persistido por `runtime recover`. Pedir a declaração de novo não
  provaria nada novo e confundiria as fronteiras das ADR-0027/0028.
- **Sem `--confirm-unknown-effects`:** aceitar efeitos desconhecidos é exatamente
  o que o automático nunca faz. Se a reconciliação trouxer qualquer `unknown`, a
  tentativa aborta antes dos efeitos (seção 4.7) e o caminho volta a ser o
  retry manual com as duas declarações humanas.

Ordem obrigatória da criação (mesma espinha fail-closed do retry manual,
`docs/38` seção 5.2, com os passos próprios inseridos):

1. validar opções fechadas, plano, DAG, workspace, worktree, perfil (incluindo
   `protocol_version: 2` e a política automática válida) e limites;
2. ler estritamente a sessão indicada e resolver a cadeia do `dispatch_id`;
   cadeia inválida, ponta não `interrupted` ou perfil v1 abortam sem escrita;
3. se já existe tentativa criada automaticamente daquela ponta, é replay:
   retornar essa sessão e reparar somente eventos dela, sem probe nem host —
   nunca uma segunda tentativa automática da mesma ponta;
4. derivar contagem e orçamento; esgotado aborta sem escrita e aponta o retry
   manual;
5. derivar o backoff; não devido aborta sem escrita, sem probe e sem lock de
   execução, retornando o instante devido;
6. verificar a cadeia do ledger e a ausência de lock de mutação residual da ponta
   (somente leitura de existência, sem adquirir nem remover);
7. adquirir o lock de execução por tarefa e, sob o lock, reler cadeia, contagem,
   orçamento e vencimento (concorrente perde para a tentativa já criada);
8. sondar o sandbox; indisponível libera o lock sem criar sessão nem chamar o
   worker;
9. derivar a identidade da nova tentativa como um retry v4 normal (mesmo
   `attempt_id` determinístico, mesmo `effect_scope`, `attempt_number` seguinte),
   marcando-a como automática (seção 4.7); criar e sincronizar a sessão
   `starting`;
10. acrescentar o evento `started` durável antes do host; falha impede o host e a
    sessão permanece como evidência recuperável, como no retry manual;
11. somente então chamar o host e finalizar sob o lock de mutação da sessão nova,
    com o fence da ADR-0027.

### 4.7 Reconciliação dentro da tentativa automática

As regras da ADR-0029 valem sem alteração, com uma consequência nova para o caso
`unknown`:

- A tentativa automática é um retry v4: o worker contratual deve emitir o frame
  `reconciliation` antes de qualquer `tool`/`result`, e o parser estrito já
  rejeita eco divergente, chave duplicada/malformada, reconciliação tardia e
  campo v2 fora de lugar (`protocol_error`) — nada disso muda.
- `unknown = 0`: a tentativa prossegue como qualquer retry v2 — `completed` não é
  reexecutado (repetição é `protocol_error` sob o mesmo `effect_key`), `failed`
  conhecido pode ser reexecutado uma vez sob a mesma chave, e o término por
  `result` válido registra o resumo e o atestado exatamente como na ADR-0029.
- `unknown > 0`: **não há caminho automático**. A tentativa é finalizada em
  `protocol_error` antes de qualquer efeito aceito, com o `reconciliation_summary`
  persistido para auditoria e `effect_attestation: none` (mesma regra fixada na
  Frente 8 para términos `protocol_error` após reconciliar). Como terminal
  conhecido que não é `interrupted`, essa sessão também não é retryável — nem
  automática nem manualmente (ADR-0028): a cadeia daquele dispatch termina ali e
  o restante é inspeção manual e, se for o caso, nova revisão/dispatch, fora
  desta fatia. Nenhum estado “bloqueado” novo é persistido para expressar isso:
  deriva-se dos registros (a ponta não está `interrupted`).
- Frames inválidos, ausência do frame obrigatório ou divergência de escopo seguem
  o mesmo destino fail-closed, consumindo a tentativa criada quando ela já
  existe. O orçamento conta sessões automáticas **criadas**, tenham terminado por
  `result` válido, por `interrupted` posterior ou por `protocol_error` — não há
  reembolso de orçamento por desfecho, nem estorno por falha de append já
  persistida.

Em outras palavras: a Frente 7/8 já provou (com o fake) que o portão de
reconciliação barra efeitos `unknown` dentro da sessão; este desenho apenas
remove a conclusão “logo, automático é proibido” para o caso `unknown = 0`
sob orçamento — decisão que esta ADR substitui prospectivamente, sem
reinterpretar nenhum registro e sem enfraquecer o portão.

### 4.8 Auditoria e marcação de origem

- As tentativas automáticas são sessões de retry v4 normais quanto a forma,
  namespace (`runtime:v4:*`), comparação estrita, fence e reparo determinístico
  (`reconciled` incluído). Nenhuma chave histórica muda de significado.
- A origem automática deve ser distinguível de forma auditável e derivável:
  campo metadata-only na sessão e nos payloads
  `started`/`finished`/`recovered`/`reconciled` da tentativa (na implementação
  da Frente 11/13, o trio `retry_trigger: "automatic"` mais o ordinal
  automático e o orçamento vigente — seção 12),
  presente **somente** nas sessões criadas pela operação automática e ausente nas
  manuais e em v1–v3. A forma exata (campo opcional estrito na v4, novo namespace
  ou combinação) é decisão da implementação, com duas obrigações: nunca exigir o
  campo de registros já persistidos, e fazer o ledger rejeitar inconsistência
  entre o campo da sessão e o payload quando ambos existem.
- Respostas “não devido” e “orçamento esgotado” são leituras sem escrita: nenhum
  evento novo é appendado por elas, no mesmo padrão read-only de `doctor`/
  `recovery plan` — a trilha auditável dos fatos continua sendo sessão + ledger
  das tentativas efetivamente criadas.
- Nenhum payload carrega objetivo, critérios, prompt, summary, texto, argumentos
  de ferramenta, paths do host, credenciais ou conteúdo do worker (ADR-0011
  mantida).

## 5. Efeitos do worker e limite honesto

| Garantia | Quem sustenta | Limite |
|---|---|---|
| No máximo uma tentativa automática nova por ponta `interrupted`, com o mesmo request | Lock de execução + reconsulta sob o lock + replay por ponta + derivação da cadeia | Processos fora do GUBERN podem adulterar arquivos; fora do modelo de ameaça local |
| Orçamento e backoff aplicados sem arquivo-contador nem confiança em relógio de parede como prova | Derivação dos registros persistidos + fórmulas fixas do contrato | Relógio do host só decide “devido/não devido”; nunca prova término nem efeito |
| Não repetição de efeito `completed`; `failed` reexecutável uma vez sob a mesma chave | Worker contratual v2 (journal + reconciliação) sob parser estrito | Só para worker que implemente `docs/39` §4.3/§4.4; provado apenas com o fake local da matriz da seção 8 |
| Nenhum efeito `unknown` executado por tentativa automática | Portão de reconciliação em sessão (adapter) + limite da ADR-0029 | A tentativa automática pode nascer e abortar em `protocol_error`; o custo é a tentativa e o orçamento, nunca o efeito repetido |
| Efeitos exactly-once/at-most-once de worker arbitrário, v1 ou real sem auditoria | **Ninguém** | `docs/38` §8 e `docs/39` §6 continuam valendo; esta frente não cria nenhuma alegação nova |

## 6. Segurança, autoridade e multi-workspace

- **Nenhuma mudança de autoridade:** nenhum grant, credencial, RBAC, Task
  Envelope, orçamento de modelo, política de autonomia ou permissão de agente é
  criado ou alterado. O bloco de política automática vive na definição local do
  perfil de runner — arquivo do operador, fora do repositório — e passa pela
  mesma validação contra o registry aprovado que `protocol_version` já passa
  (ADR-0029); valores fora do contrato falham fechado. Agentes não podem
  auto-autorizar retry automático: sem o opt-in do perfil, a operação automática
  não existe para aquele dispatch, e nenhum segredo é lido para decidi-la.
- **Término continua declaração humana registrada**, não inferência: a única
  declaração herdada é a do `runtime recover` da ponta, persistida e auditável.
  Aceitação de efeitos desconhecidos continua exigindo operador, por tentativa,
  somente no caminho manual.
- **Sem rede, provider, egress ou consulta externa:** a tentativa automática usa
  exatamente o mesmo host local, o mesmo sandbox e o mesmo wire v2 do retry
  manual. Nenhum efeito externo novo é introduzido pelo GUBERN; efeitos do worker
  continuam sob o journal/reconciliação do próprio worker.
- **Multi-workspace/tenancy:** nenhum impacto. A política é por perfil de
  workspace técnico já aprovado, a contagem é por `dispatch_id` dentro do estado
  local do workspace, e nenhum dado de outro workspace/tenant é acessado. O
  perfil continua vinculado ao mesmo `request_sha256`: trocar a política no
  meio de uma cadeia muda o fingerprint e falha fechado como novo dispatch, não
  como retry.

## 7. Definition of Ready para a frente de implementação

| Item | Decisão pronta para implementação |
|---|---|
| Objetivo observável | Ponta `interrupted` de cadeia v2 (pós-`recover`), com política válida, orçamento restante e backoff vencido, cria exatamente uma tentativa automática v4 com o mesmo request; não devido/esgotado/v1/`unknown` falham fechados sem repetir efeito nem escrever fora da tentativa criada |
| Owner e workspace | GUBERN Core; workspace técnico local `gubern`; nenhum workspace de negócio/tenant é acessado |
| Dependências | ADR-0030/`docs/40` integrados; ADR-0029/`docs/39`, ADR-0028/`docs/38`, ADR-0027/`docs/37`, ADR-0025, ADR-0024, ADR-0022, ADR-0011 |
| Risco e autoridade | L1 local; opt-in por perfil com teto rígido; nenhuma confirmação nova e nenhuma remoção das existentes; nenhuma mudança de RBAC, grant, credencial, egress ou autoridade |
| Dados/caminhos permitidos | Código e testes do core; `.gubern/runtime-sessions`, locks e ledger somente em fixtures temporárias; journal do worker fake somente nos worktrees de fixture. Nenhum `.env`, sessão de CLI ou dado de cliente |
| Caminhos proibidos | Providers/redes, configurações privadas, worktrees de usuário, estados reais `.gubern`, daemon/serviços de fundo, journal fora das fixtures |
| Write set esperado | `src/runtime-adapter.ts`, `src/runtime-session.ts`, `src/cli.ts`, `src/event-ledger.ts`, `contracts/runtime-session.schema.json`, `config/runtime-worker-profile.example.yaml` (somente o bloco de política automática no exemplo), testes focados (`runtime-effect-identity`, `runtime-recovery`, `runtime-restart`, `runtime-adapter`, `event-ledger`, `cli`) e documentos afetados (`docs/22`, `docs/38`, `docs/39`, `docs/40`, backlog, handoff) |
| Write set excluído | `contracts/task-envelope.schema.json`, `contracts/runtime-protocol.schema.json` (o wire v2 não muda), transições de `src/task-scheduler.ts`, execução e perfis de sandbox em `src/sandbox-runner.ts` além do parsing já existente de `protocol_version`, providers, conectores, APIs remotas, `runtime run` e `runtime retry` manual além do estritamente necessário para compartilhar a resolução de cadeia |
| Runtime, budget e timeout | Node.js 22.16+ e `node:test`, sem provider/tokens/custo; worker fake contratual local sem rede; relógio injetável para backoff; processo CLI separado em pelo menos um cenário |
| Conexões/grants/aprovações | Nenhuma conexão ou grant. Push/PR pelo fluxo normal; merge desta frente de desenho é pré-requisito de base, não efeito da implementação |
| Critérios e testes | Matriz da seção 8 sobre o fake local, `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes; E12 sem skip silencioso quando o probe existe |
| Condição de parada | Entregar somente retry automático local opt-in sobre cadeias v2, com orçamento/backoff derivados e portão `unknown` fail-closed. Não introduzir daemon/reconnect, não implementar para v1, não alegar exactly-once fora do fake contratual, não declarar prova por worker real nem GUB-005 completo |

## 8. Matriz obrigatória de aceite da implementação futura

| ID | Cenário e prova exigida |
|---|---|
| A1 | Feliz: cadeia v2 cuja ponta retry está `interrupted` pós-`recover`, política válida (padrão 2), backoff vencido sob relógio injetado → exatamente uma sessão automática v4, mesmo `dispatch_id`/`request_sha256`/`effect_scope`, `started` durável antes do host, uma chamada ao host, sem nenhuma flag de confirmação |
| A2 | Não devido: invocação antes de `recovered_at` + atraso → resposta informativa com o instante devido; zero sessão, evento, probe, lock de execução ou host observados |
| A3 | Orçamento derivado: contagem de automáticas na cadeia + padrão/teto do perfil decidem sem arquivo-contador; ao esgotar, falha fechado apontando o retry manual; tentativa manual interposta não devolve orçamento; política inválida (fora de [1,3], campo desconhecido, bloco malformado) torna o dispatch inelegível sem “corrigir” para o padrão |
| A4 | Replay e concorrência: repetir a invocação sobre a mesma ponta retorna a tentativa automática já criada (reparando só eventos dela); dois processos concorrentes produzem no máximo uma sessão e um spawn |
| A5 | v1 nunca: perfil/sessão v1, campo v2 em sessão v1 e perfil v2 sem bloco de política → nenhuma criação automática; caminhos manuais e wire v1 byte-idênticos ao estado atual |
| A6 | Portão `unknown`: fake contratual reconcilia `unknown > 0` → tentativa finalizada em `protocol_error` antes de qualquer efeito aceito (contagem de efeitos no fake = 0 para as chaves `unknown`), resumo persistido, `effect_attestation: none`, ponta terminal não retryável |
| A7 | Semântica v2 herdada: `completed` reconciliado não repete (contagem no fake); `failed` conhecido reexecuta uma vez sob a mesma `effect_key`; eco de escopo divergente e frames inválidos seguem `protocol_error` |
| A8 | Guardas herdadas: fingerprint/política divergente da cadeia, cadeia inválida, ledger inválido e locks residuais (execução ou mutação da ponta) abortam antes de escrita/probe/host, sem remover lock; a ordem execução → mutação é preservada |
| A9 | Término herdado, nunca inferido: ponta sem `recovered_at` (não `interrupted` via `recover`) é inelegível mesmo com relógio futuro; a declaração do `recover` nunca é tratada como aceitação de `unknown`; late finish da tentativa anterior continua barrado pelo fence |
| A10 | Auditoria e privacidade: marcação de origem consistente entre sessão e payloads `runtime:v4:*` (comparação estrita, divergência rejeitada); nenhum argumento de ferramenta, texto, diff, path de host ou credencial em registros/eventos; chaves históricas e replay ADR-0025 intactos; registros v1–v4 antigos nunca regravados |
| A11 | Restart e determinismo: processo CLI separado preserva cadeia, contagem derivada, vencimento e journal do fake; repetir `run`/`retry`/operação automática não gera sessão/spawn/efeito extra; relógio injetado torna devido/não devido reproduzível |
| A12 | Sandbox real pelo adapter: cenário com worker fake atrás do probe `bwrap`+`prlimit` reais quando o probe existe (sem skip silencioso); indisponibilidade é registrada com o motivo, nunca convertida em alegação de suporte — e nenhum verde desta matriz é apresentado como prova por worker real auditado |

Todo teste deve afirmar também a ausência de sessões, eventos, spawns e efeitos
extras — contagem observada por instrumentação do host/worker fake e arquivos de
fixture, não só pela saída da CLI.

## 9. Critérios de aceite desta Frente 10/13 (somente desenho)

1. `docs/40` e ADR-0030 decidem, sem deixar lacuna operacional: significado de
   automático sem daemon, elegibilidade, orçamento com teto, backoff
   determinístico, portão `unknown`, operação proposta e sua ordem, marcação de
   origem auditável, Definition of Ready e matriz A1–A12 para a implementação.
2. Nenhum arquivo de `src/`, `test/`, `contracts/` ou `config/` é alterado; nenhum
   comando, flag, schema ou política é alegado como existente.
3. Limites confirmados com o operador preservados por escrito: sem mudança de
   autoridade/RBAC/grants/Task Envelope; sem exactly-once fora do fake contratual
   e sem GUB-005 completo; compatibilidade v1 intacta; sem rede/provider/egress;
   gates `npm run check`, `bash ./scripts/validate-blueprint.sh` e
   `git diff --check` verdes.
4. Blueprint, README, backlog (`docs/25`) e este desenho registram a frente, e
   `docs/34-agent-handoff.md` é atualizado com o registro da Frente 10/13 e a
   próxima workstream exata, em commit/PR próprios, com parada ao concluir esta
   única frente.

## 10. Evolução posterior

- **Implementação sobre o fake local:** executada na Frente 11/13 (registro na
  seção 12), sem ampliar escopo — opt-in por perfil v2, orçamento/backoff
  derivados, portão `unknown` fail-closed, nenhum daemon.
- **Prova por worker real auditado:** continua sendo a condição de `docs/39`
  seção 9 para qualquer alegação sobre workers efetivos e para habilitar a
  política automática em perfis reais; o verde de A1–A12 sobre o fake não a
  substitui. Provider worker segue GUB-008.
- **Promoção de `gubern.runtime.v2` a obrigatório** para novos perfis: decisão
  posterior, com evidência de worker real — não tomada aqui.
- **Supervisor de fundo, reconnect/resume, leases, heartbeats e retomada
  de stdout:** GUB-016 ou decisão própria para reconnect/resume, leases,
  heartbeats e retomada de stdout. O supervisor observador-disparador do
  vencimento foi desenhado na Frente 13/13 e implementado na Frente 14/14
  somente sobre o fake local (ADR-0031/`docs/41` seção 12), delegando a
  este núcleo sem redesenhar orçamento, teto e portão `unknown`;
  reconnect/resume, leases, heartbeats e retomada de stdout seguem fora
  dele.
- **Gateway autenticado:** GUB-013, frente separada; nada aqui autentica,
  concede ou expõe o control plane.

- **Ponteiro da Frente 16:** os critérios da prova por worker real
  auditado — condição desta seção 10 e de `docs/39` seção 9 — foram
  desenhados em `docs/42`/ADR-0032 (definição operacional de worker real
  auditado, classes A/B, checklist v2, probe verde no host-alvo, evidência
  independente da CLI, matriz P1–P10 e Definition of Ready da fase 2). A
  prova continua pendente; nenhum verde de A1–A12 sobre o fake a substitui
  e nenhum cenário da fase 2 foi executado.

## 11. Registro da Frente 10/13

- Base: `main` integrada após o merge autorizado da PR #34
  (`f445772`, registro da Frente 9/13; head `b2890e9`), em branch/worktree
  dedicados `docs/gub-005-front10-automatic-retry-design`. O checkout principal
  local (atrasado e com `AGENTS.md` modificado/`AGENTS.mdOB` não rastreado) não
  foi tocado.
- Definição fixada pelo operador nesta sessão: desenho/ADR do retry automático
  (orçamento/backoff), sem código, com os limites da seção 9 item 3 e base na
  `main` integrada via merge da PR #34 — nenhuma Frente 10/13 constava dos
  documentos versionados antes desta frente.
- Entrega: este documento, a ADR-0030, e os registros em blueprint, README,
  `docs/25`, `docs/38`/`docs/39` (apenas ponteiros) e `docs/34`. Nenhum código,
  schema, contrato executável, perfil ou teste foi alterado.
- Validação e limites residuais: ver o registro da Frente 10/13 em
  `docs/34-agent-handoff.md`. GUB-005 permanece parcial; exactly-once continua
  valendo somente para o fake contratual; o E12 segue sem alegação de sandbox
  verificado; retry automático implementado, prova por worker real, promoção do
  v2, reconnect/resume (GUB-016), provider worker (GUB-008) e gateway
  autenticado (GUB-013) continuam fora desta fatia.

## 12. Registro da implementação (Frente 11/13)

- Base integrada confirmada: merge autorizado da PR #35 (`a9b5598`, head
  `5630c50`) antes da implementação; a ADR-0030 isolada não autorizava código —
  a implementação foi definida e autorizada pelo operador como a Frente 11/13,
  executando as seções 7/8 sem ampliar escopo.
- Comando `gubern runtime auto-retry <session-id> --profile <id>` (opções
  fechadas `--config`/`--profile`; flags de confirmação manuais são rejeitadas),
  sobre a mesma preparação de `runtime run`/`runtime retry`. O adapter ganhou
  `autoRetry` sobre o núcleo compartilhado `createRetryAttempt` com o retry
  manual — cadeia, fingerprint, replay, ledger, locks, probe, identidade v4,
  `started` antes do host e fencing são os mesmos caminhos; o manual mantém
  flags, mensagens e semântica inalterados.
- Elegibilidade exatamente como na seção 4.2: ponta `interrupted` (logo, término
  declarado em `runtime recover`), perfil v2 aprovado com o mesmo request,
  política presente; resultados `not-due` e `exhausted` são devolvidos sem
  escrita/probe/host, e v1/política ausente ou inválida falham fechados. A
  contagem deriva das sessões `retry_trigger: "automatic"` da cadeia e é relida
  sob o lock de execução, junto do vencimento; o relógio do adapter é injetável
  (padrão: relógio real) e usado em `started_at`/`reconciled_at`/`finished_at`.
- Política no perfil: parsing ocorreu somente em `RunnerProfile`
  (`src/sandbox-runner.ts`), como exceção mínima registrada — sem qualquer
  mudança de execução sandboxed. Bloco ausente = desabilitado; bloco presente
  sem `max_automatic_attempts` = padrão 2; inteiro fora de [1, 3], campo
  desconhecido ou bloco malformado rejeitam o registry (fail-closed, nunca
  “corrigido para o padrão”). O adapter compara a política pedida com a do
  perfil aprovado no registry, no mesmo ponto em que já comparava
  `protocol_version`; o exemplo versionado documenta o bloco em comentário.
- Marcação de origem: trio opcional e estrito (`retry_trigger`,
  `automatic_attempt_number`, `automatic_retry_budget`) somente na sessão v4 de
  retry automática, validado em `runtime-session.ts` e em
  `contracts/runtime-session.schema.json` (`sessionV4Retry`, com cláusula
  condicional), e refletido nos payloads `runtime:v4:*` via `attemptPayload`.
  Registros manuais e históricos não ganham campos; nenhum código novo foi
  necessário no Event Ledger — a comparação estrita existente já rejeita
  divergência de payload em chave duplicada (provado em A10).
- Portão `unknown`: em `validateEffectState`, uma tentativa automática que
  reconcilia qualquer `unknown` lança erro de protocolo no frame de
  reconciliação, antes de qualquer efeito aceito; o término persiste o resumo
  com `effect_attestation: none` e a ponta terminal não é retryável por nenhuma
  via. Para tentativas manuais, a semântica de `unknown` da ADR-0029 não mudou.
- Matriz: A1–A10 em `test/runtime-automatic-retry.test.ts` (fake contratual com
  journal anterior ao efeito e relógio injetado; contagens de sessões/eventos/
  probe/host/efeitos observadas por instrumentação), parsing da política em
  `test/sandbox-runner.test.ts`, e A11 em `test/runtime-restart.test.ts` (processo
  CLI separado de verdade, com relógio injetado apenas pela fixture de teste via
  variável de ambiente e bloco de política no perfil da fixture). A12 é o E12
  existente e inalterado: neste ambiente o probe real segue indisponível, o skip
  é explícito e nenhuma alegação de sandbox ou de worker real é feita.
- Validação local da frente: `npm run check` com 157 testes (156 pass, 1 skip
  registrado do E12 neste ambiente), typecheck e build verdes;
  `validate-blueprint.sh` e `git diff --check` verdes.
- GUB-005 permanece parcial: a garantia de não repetição vale somente para o
  worker fake contratual que implementa journal + reconciliação; workers
  v1/arbitrários/reais seguem sob o limite honesto de `docs/38` seção 8 e
  `docs/39` seção 6. Daemon/reconnect/resume (GUB-016), prova por worker real
  auditado, promoção do v2 a obrigatório, provider worker (GUB-008) e gateway
  autenticado (GUB-013) continuam fora desta fatia.

## 13. Supervisor do vencimento (Frente 14/14)

- O supervisor local observador-disparador (ADR-0031/`docs/41`) foi
  implementado após a integração do desenho (PR #37), delegando
  integralmente a este núcleo compartilhado de `auto-retry`: nenhuma
  fórmula de orçamento/backoff, contagem ou portão `unknown` foi
  alterada ou duplicada — a única mudança em `src/runtime-adapter.ts`
  foi exportar a fórmula de atraso existente para reuso pelo módulo do
  supervisor. Registro completo, comandos `runtime supervisor
  start|stop|status` e matriz S1–S12 em `docs/41` seção 12.
