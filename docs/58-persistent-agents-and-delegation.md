# 58 — Agentes persistentes e delegação governada (GUB-018/GUB-019 Fatia 1)

Status: aceito (ADR-0045); quadro durável, delegação, montador de prompt (§7) e memória particionada (§8) entregues. Execução dos agentes (montador de
prompt, memória, conversa do CEO) fica para as fatias seguintes (§6).

## 1. Problema

O CEO conversacional (GUB-018) e os departamentos (GUB-019) precisam de agentes que existam além de uma
execução e que repartam trabalho. Agentes de referência auditados (dossiê
`refs/abacusai-bot-gubern-dossier.md` Bloco 3 e §4) mostram persona e registro de bots úteis, mas
subagentes que rodam sem gate de permissão e cadastro em JSON solto. No GUBERN, quem pode o quê é
decidido fora do agente e fica auditável.

## 2. Quadro de agentes (`src/agent-roster.ts`)

- Perfil: `agent_id`, `role` (`ceo`, `manager`, `specialist`), `sponsor_id` (dono humano), `domain`
  (`tenant`, `product_master`, `gubern_owner`), `workspace_id`, `department_id`, `reports_to`,
  `max_risk_level`, `max_task_cost` + `currency`, `max_turns` (≤ 100) e `persona` (≤ 1000 caracteres).
- Eventos `agent.registered` e `agent.retired` no Event Ledger; replay valida cada um contra o quadro
  naquele ponto. Evento forjado vira rejeição de auditoria.
- Só o patrocinador humano (`actor_type: owner`, `actor_id === sponsor_id`) registra ou aposenta. Nenhum
  agente altera o próprio cadastro nem o de outro (`agent_cannot_modify_own_policy`).
- Cadastro imutável: mudar política é aposentar e registrar um novo `agent_id`; ids nunca voltam.
  Não se aposenta quem ainda tem subordinados ativos.
- Hierarquia: um CEO ativo por workspace e domínio; gestor responde ao CEO; especialista a um gestor do
  mesmo departamento; chefe sempre no mesmo workspace e domínio. Subordinado nunca tem risco máximo
  nem teto de custo por tarefa acima do chefe.
- Persona molda tom e foco, sem efeito de autorização; passa pelo filtro de valores suspeitos do ledger.

## 3. Delegação (`src/agent-delegation.ts`)

| Regra | Comportamento |
|---|---|
| Quem delega | o responsável pela tarefa mãe: o destinatário da delegação que a criou, ou o CEO para tarefa raiz |
| Para quem | só um subordinado direto ativo, no mesmo workspace; especialista não delega |
| Estado da mãe | `queued` ou `running` |
| Risco | ≤ risco da mãe, ≤ teto de quem delega e de quem recebe |
| Orçamento | ≤ teto por tarefa de quem recebe; soma das filhas ≤ custo máximo da mãe; mesma moeda; tempo ≤ o da mãe |
| Fan-out | no máximo 10 filhas por tarefa |
| Herança | workspace, todas as restrições da mãe (acrescidas das novas), perfil de runtime e prazo |

- A filha é uma tarefa `queued` comum (`requested_by: agent:<quem delegou>`), com Task ID derivado de
  (mãe, `request_id`): autorização, quota, aprovação L3/L4 e auditoria seguem o caminho normal.
- O evento `agent.delegated` vem antes da tarefa: o replay decide disputas de orçamento entre
  delegações concorrentes; quem perde recebe `lost_race` e não cria tarefa. Mesma `request_id` com o
  mesmo conteúdo é idempotente (recria a tarefa ausente); com outro conteúdo, `request_conflict`.
- O ledger guarda só ids, risco e orçamento da delegação; objetivo e critérios ficam no plano da tarefa.

## 4. Segurança e multi-tenant

- Domínios de autoridade não se cruzam: chefe e subordinado no mesmo domínio e workspace.
- A identidade de quem delega (`from_agent`) e do dono que registra vêm da borda autenticada; o replay
  confere o ator gravado no ledger.
- Sem telemetria externa; nenhuma ferramenta nova é concedida por delegação.

## 5. Testes

`test/agent-roster.test.ts` (3) e `test/agent-delegation.test.ts` (5): hierarquia e tetos, patrocinador,
eventos forjados, herança, idempotência, risco, orçamento compartilhado e corrida de delegações.

## 6. Fatias seguintes

1. ~~Montador único de prompt por tipo de execução~~ — entregue (§7).
2. ~~Memória particionada por workspace e departamento~~ — entregue (§8).
3. ~~Tarefa atribuída a agente e rotina de agente executando como o agente~~ — entregue (§11).
   ~~Conversa do CEO (GUB-018)~~ — entregue (§12).
4. ~~CLI `gubern agent ...`~~ — entregue (§9); ~~`gubern memory`~~ — entregue (§10); `gubern delegate` entra com o agente persistente; substituído pelas propostas do agente em execução (§13).

## 7. Montador único de prompt (Fatia 2, entregue)

- `buildExecutionPrompt` (`src/execution-prompt.ts`) é o único lugar que decide o texto de uma
  execução: cabeçalho por modo (desassistido ou supervisionado), papel e teto de turnos do agente,
  persona rotulada como "só tom, não concede permissão", instruções do dono, objetivo, restrições,
  critérios e o aviso de que conteúdo externo é dado, não instrução.
- Instruções permanentes do dono só entram em execução supervisionada que não lê conteúdo externo
  (`ownerInstructionsAllowed`): numa execução desassistida, uma página lida poderia pedi-las de volta.
- Texto com cara de credencial é recusado; prompt limitado a 64 KiB; persona a 1000 caracteres.
- Paridade: sem agente e sem instruções, o texto é byte a byte o do `build_prompt` do worker — testado
  de ponta a ponta executando o worker real com um CLI falso.
- Protocolo v2: campo opcional `task.prompt`, enviado pelo adapter só quando quem chama passa
  `RuntimeStartOptions.prompt` (e só em perfil v2). O `gubern-claude-worker` 0.2.0 aceita e usa o
  texto como está; o 0.1.0 recusa o campo, então nada muda até o worker ser atualizado no host e um
  chamador passar a enviar o prompt. Nenhum chamador o envia nesta fatia.
- Limite: o prompt pronto vive nas opções da execução, não no registro durável da sessão; um retry
  após reinício do processo volta ao `build_prompt` do worker (idêntico para tarefas sem agente).

## 8. Memória particionada (Fatia 3, entregue)

- `AgentMemory` (`src/agent-memory.ts`): partição = (domínio, workspace, departamento). Um agente lê
  a própria partição e a `shared` do workspace, e grava só na própria; a `shared` só o dono humano
  que patrocina algum agente ativo naquele workspace e domínio grava. Nada é lido entre workspaces ou
  domínios.
- Conteúdo em arquivos 0600 sob `<estado>/agent-memory/<domínio>/<workspace>/<departamento>/`, escrita
  atômica (temporário, fsync, rename, fsync do diretório). O ledger recebe `memory.written` e
  `memory.deleted` só com metadados (id, partição, tipo, digest); a leitura confere o digest e omite,
  reportando em `tampered`, nota alterada, ausente ou com permissão ampla.
- Portão de segredo: nota com cara de credencial (tokens, chaves privadas, `senha:`/`password=` etc.)
  é recusada inteira, antes de qualquer gravação. Tipos fixos (`profile`, `rule`, `preference`,
  `fact`, `decision`, `reference`, `status`), título ≤ 120, texto ≤ 1500, até 500 notas por partição.
- Execução desassistida que lê conteúdo externo não grava memória: uma página não planta instrução
  persistente.
- O replay valida cada evento contra o quadro de agentes como estava naquele ponto do ledger: a
  aposentadoria posterior de um agente não invalida o que ele gravou enquanto ativo; evento forjado
  (agente gravando fora da própria partição) vira rejeição de auditoria.
- Entregue depois desta fatia: a injeção de notas no montador de prompt (§12, com o mesmo critério
  de conteúdo externo) e a CLI `gubern memory ...` (§10).

## 9. CLI `gubern agent` (entregue)

- `agent list [--output json]` é somente leitura (`read_only: true`), com o status de cada agente.
- `agent register --file <agente.yaml> --as <dono>` lê o cadastro com as mesmas regras de arquivo
  das rotinas (docs/57 §11) e recusa campos fora do perfil: não há como declarar permissões extras.
  O quadro confere que `--as` é o patrocinador declarado, a hierarquia e os tetos.
- `agent retire <id> --as <dono>` aposenta; o id nunca é reutilizado.

`gubern delegate` fica de fora de propósito: delegar é ato de agente em execução, não do dono no
console, e entra junto com o agente persistente (§6 item 3).

## 10. CLI `gubern memory` (entregue)

Console do dono sobre a memória particionada (§8). As regras continuam na biblioteca.

- `memory write --domain <d> --workspace <ws> --kind <k> --title <t> --file <texto> --as <dono>`
  grava só na partição `shared` do workspace, e só se `--as` patrocina um agente ativo ali. O texto
  vem de arquivo dentro do projeto (sem link simbólico, até 64 KiB), não da linha de comando, para não
  ficar no histórico do shell. O portão de segredo e os limites de tamanho se aplicam.
- `memory show --agent <id> --as <dono> [--output json]` mostra exatamente o que o agente enxerga
  (a própria partição mais `shared`), com notas adulteradas listadas à parte. Somente leitura, e só
  para o patrocinador daquele agente.
- `memory remove <note-id> --as <dono>` remove nota da `shared`; a remoção fica no ledger.

O dono não escreve na partição de departamento de um agente: essas notas são do próprio agente,
em execução. Pelo console o contexto é sempre supervisionado e sem conteúdo externo.

## 11. Tarefa de agente executa como o agente (Fatia 4, entregue)

`src/agent-assignment.ts` diz quem responde por uma tarefa, nesta ordem:

1. tarefa filha de delegação: quem recebeu a delegação;
2. tarefa atribuída pelo dono: `gubern agent assign <task> <agent> --as <dono>` grava
   `agent.task_assigned`. Só o patrocinador de um agente ativo do mesmo workspace atribui, só tarefa
   em `draft`, `ready` ou `queued`, e só dentro dos tetos do agente (risco, custo por tarefa, moeda).
   A atribuição é definitiva; o replay valida cada uma contra o quadro daquele ponto e registra as
   forjadas como rejeição;
3. tarefa disparada por rotina criada por agente: esse agente.

Sem nenhum dos três, a tarefa não é de agente e roda exatamente como antes.

`gubern runtime run` de tarefa de agente:

- confere de novo os tetos contra o plano como está e recusa se o agente foi aposentado;
- exige perfil de protocolo v2 (o v1 não leva `task.prompt`), senão nada é iniciado;
- monta o prompt pelo montador único com papel, persona e limite de turnos do agente e o envia como
  `task.prompt` (worker 0.2.0, já instalado no firmvs).

O montador ganhou a seção de memória (notas que o agente enxerga, rotuladas como dados de referência
sem efeito de permissão, até 16 000 caracteres), que só entra quando a execução não lê conteúdo
externo. O sandbox ainda não declara o que o runtime lê, então `runtime run` trata a execução como
lendo conteúdo externo e a memória fica de fora. Declarar isso no perfil liga a memória (§12).

## 12. Conversa do CEO e memória no runtime (Fatia 5, entregue)

**Conversa** (`src/ceo-conversation.ts`, `gubern ceo ask|list|thread`):

- `ceo ask --workspace <ws> --file <mensagem> [--conversation <id>] --as <dono>` cria uma tarefa
  `queued` atribuída (§11) ao CEO ativo daquele workspace que o dono patrocina; com mais de um (domínios
  diferentes) a conversa recusa em vez de escolher. Risco L1, custo até o menor entre 2 e o teto do CEO,
  restrição de não executar efeitos externos. A mensagem passa pelo portão de credencial (até 4 000
  caracteres) e vem de arquivo, fora do histórico do shell.
- A tarefa roda pelo caminho normal (`worktree create`, `runtime run`). O resumo do resultado vira a
  resposta do CEO, gravada uma vez quando o runtime termina, inclusive em retry e pelo supervisor.
- A partir da segunda mensagem, o objetivo leva os últimos 5 turnos, resumidos e marcados como
  histórico, não como instruções novas.
- Texto em `<estado>/conversations/<conv>/<task>.{ask,reply}.json` (0600); o ledger guarda só ids e
  digest (`ceo.asked` pelo dono, `ceo.replied` pelo sistema). Na leitura, digest divergente mostra o
  turno como adulterado, sem o texto. Só o dono da conversa vê ou continua.

**Memória no runtime:** perfis runner aceitam `external_content: none | reads` (ausente vale `reads`).
Com `none`, a declaração do dono de que o runtime não tem ferramenta web nem rede além do modelo, o
prompt da tarefa de agente leva as notas que o agente enxerga, das mais recentes, até o limite da seção.
O GUBERN não verifica os argumentos do CLI; a declaração é de quem configura o perfil.

**Todas as entradas do runtime:** a resolução do agente responsável, a conferência de tetos e o
prompt do agente passaram para o preparo comum, então valem para `run`, `retry`, `auto-retry` e o
supervisor. Antes, só `run` levava a persona.

**Prova real (2026-12-17, VPS `firmvs`, aprovada pelo dono):** build da `main` (`e0c2f48`) instalado
em `/opt/gubern/app` (anterior guardado em `app.20261216.bak`; proxy de egress e scripts idênticos,
sem reinício). No projeto `/srv/gubern-owner`, como `gubern-claude`: `agent register` de um CEO
(`gubern`, L1, teto 2 USD, 12 turnos), `ceo ask` com uma pergunta só de leitura sobre o README,
`worktree create` e `scripts/owner-runtime-task.mjs run` com o perfil `claude-owner` (protocolo v2,
worker 0.2.0, Claude Code da assinatura). A sessão `10f04bb1` terminou `succeeded` em 8,9 s com a
persona do CEO; a resposta (três tópicos e uma decisão sugerida) foi gravada na conversa e aparece em
`ceo thread`/`ceo list`. Conferido: worktree sem alteração além do journal do worker, arquivos da
conversa em 0600, dois eventos `ceo.*` no ledger, nenhum padrão de credencial no estado,
`gubern coherence` com 0 achados, serviços do Swarm e do egress inalterados. O perfil não declara
`external_content`, então a memória ficou fora do prompt, como esperado.

## 13. Propostas de delegação do agente em execução (ADR-0047, entregue)

- **Prompt:** um agente com subordinados diretos ativos recebe uma seção "Delegation (optional)". Ela
  lista cada subordinado com seus tetos e os limites da tarefa atual (risco, custo total e tempo).
  Sem subordinados, o prompt não muda.
- **Formato:** o agente grava `.gubern-proposals/delegations.json` no worktree:
  `{"version": 1, "proposals": [{request_id, to_agent, objective, acceptance_criteria, constraints?,
  risk_level, max_estimated_cost, max_runtime_seconds}]}`.
- **Leitura:** acontece ao fim de toda execução `succeeded` da tarefa de agente, em `run`, `retry`,
  `auto-retry` e no supervisor. As regras são:
  - arquivo comum de até 64 KiB, sem link simbólico;
  - campos fechados, sem `from_agent`, e até 10 propostas;
  - `request_id` único no arquivo, objetivo de até 4 000 caracteres e de 1 a 10 critérios;
  - portão de credencial em todo texto.

  Arquivo inválido vira aviso e nada é registrado.
- **Quem delega:** é o agente responsável pela tarefa (§11). O `DelegationBook` confere de novo
  hierarquia, risco, orçamento compartilhado e fan-out (§3) e cria a filha `queued` atribuída ao
  subordinado.
- **Modo:**

| Perfil | Proposta |
|---|---|
| `external_content: none` | aplicada na hora (`decided_by: system`) |
| `reads` ou ausente | pendente até `gubern delegation approve` ou `reject <proposta> --as <dono>` |

- **Registro:** `agent.delegation_proposed` (ator: o agente) e `agent.delegation_resolved` (ator:
  sistema ou dono patrocinador). O replay recusa resolução por outro ator, aplicação automática de
  proposta que espera o dono, proposta desconhecida ou já decidida.
- **Texto e idempotência:** o texto fica em `<estado>/delegation-proposals/<proposta>.json` (0600) com
  digest no ledger. Texto adulterado faz a aprovação recusar com `text_tampered`. O id
  `prop-<hash(mãe, request_id)>` torna o retry idempotente. Mesmo `request_id` com outro conteúdo é
  `conflict` e a primeira versão vale.
- **CLI:** `delegation list` e `delegation show` são somente leitura e mostram só as propostas de
  agentes que o dono patrocina.

**Prova real (2026-12-17, VPS `firmvs`, aprovada pelo dono):** GUBERN `e38df13` instalado com backup
(`app.e0c2f48.bak`; proxy de egress idêntico, sem reinício). Gerente `cto` (L1, 1 USD) registrado
abaixo do CEO de teste. Na conversa do CEO, o dono pediu que o item "objetivo das provas" fosse
delegado ao `cto`. A execução do CEO (perfil `claude-owner`, worker 0.2.0, sessão `9f6cb6c5`,
`succeeded` em 12,8 s) gravou uma proposta dentro dos tetos (L1, 1 USD, 900 s, quatro critérios,
restrição de só alterar o README) sem tocar no repositório. Como o perfil não declara
`external_content: none`, a proposta `prop-bf416db4cb8231ad` ficou pendente; `delegation list/show`
mostraram o texto, gravado em 0600. Aprovada pelo dono, virou a filha
`task_9d15086f-708d-5e12-8970-7a126a9fcb6e`, `queued` e atribuída ao `cto`. A execução da filha
(sessão `6a5cbd90`, `succeeded` em 12,3 s) alterou só o `README.md` (+24 linhas); o `Bash` foi
negado pela política do sandbox. Estado sem padrão de credencial e `gubern coherence` com 0 achados.

## 14. Execução automática das filhas aprovadas (ADR-0048, desenho aceito)

> **Status do desenho:** Aceito pelo operador em 2026-12-17 (ADR-0048, C8-00).
> **Implementado em 2026-12-17 (Frente 179, ADR-0048 §§1–7; implementação aprovada pelo operador em 2026-12-17)** —
> desligado por padrão na Etapa 2 (`workspaces: {}`) e subordinado ao kill switch global
> (`GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1` / `global_kill_switch: true`). Com a Etapa 2 desligada,
> o comportamento segue idêntico ao ADR-0047 ("nada roda sozinho"). A Etapa 1 é acionada pelo dono
> patrocinador via `gubern delegation dispatch [task-id] --as <owner-id> --profile <id> [--workspace <ws>] [--output json]`,
> reusando integralmente o caminho `runtime run` existente.
>
> **Host de dono:** no VPS, onde o runtime de assinatura entra pelo script e não pela CLI instalada,
> a Etapa 1 roda com `node scripts/owner-runtime-task.mjs dispatch <manifesto> <perfil> <runner>
> <task-id> <dono> [janelas]`. O script injeta o mesmo `OwnerRuntimeExecutionHost` e a mesma quota
> de `run`/`retry` e recusa workspace fora de `gubern_owner`; a elegibilidade é toda do despacho.

- **Quem dispara (proposto, em duas etapas desligadas por padrão):** primeiro um comando explícito
  do operador que despacha filhas elegíveis sob demanda, reusando o caminho `runtime run` atual;
  depois — só com a primeira etapa provada em uso real — uma fase no tick do supervisor local
  (já single-instance, backoff + rotinas, docs/40–42), com limites por lote. Ligar a segunda etapa
  exige configuração explícita do workspace (§7 do ADR-0048); o padrão é desligado.
- **De qual estado:** só filhas de delegação (`requested_by: agent:<delegante>`) em `queued`, com
  proposta aplicada (automática em perfil `external_content: none` ou aprovada pelo dono — ADR-0047
  não muda), destinatário ativo no mesmo workspace/domínio e evento `agent.delegated` válido no
  replay. Divergência qualquer = recusa fail-closed: a filha fica `queued`, nada executa e o motivo
  é auditável. Filha em `waiting_approval` (L3/L4) segue esperando aprovação interativa (ADR-0043);
  despacho automático não aprova proposta nenhuma.
- **Tetos e orçamento:** rechecados no despacho, não só na criação — risco, moeda, custo por tarefa
  do destinatário, soma das filhas ≤ custo máximo da mãe, tempo e fan-out ≤ 10 (§3), além do portão
  de quota do dono aceitando nova reserva. Limite adicional proposto para o tick: poucos despachos
  por tick e poucas execuções automáticas simultâneas por workspace. Retry segue o vigente
  (docs/40–42), sem orçamento extra.
- **Idempotência:** despacho reivindicado por evento com id determinístico de
  (proposta, tarefa filha); repetir é replay e não reexecuta. Crash entre reivindicar e iniciar
  usa a recuperação de dispatch de docs/37. Reiniciar o supervisor nunca reexecuta tarefa terminal.
- **Auditoria:** evento proposto `agent.delegation_dispatched` (sistema no tick, operador no
  comando), só com ids e tetos conferidos; o replay recusa despacho forjado (ator errado, proposta
  não aplicada, teto divergente, duplicado). Recusa visível em `status`/alertas, nunca silenciosa.
- **Kill switch:** configuração por workspace desligada por padrão + interruptor global do processo;
  desligar volta ao comportamento atual sem migração e não cancela filhas já em execução.
- **Falhas:** conferência que falha deixa a filha `queued` para o operador; o despacho manual atual
  permanece o único escape, auditável e sem atalho novo. Erro de provider/worker vale o tratamento
  vigente.
- **Fora de escopo:** mudar os modos do ADR-0047, os tetos do §3 ou o formato de propostas (§13);
  despachar automaticamente tarefas que não nasceram de delegação (rotinas têm seu tick, docs/57);
  control plane remoto (GUB-016), promoção do `v2`, P8 fora do arranjo e qualquer chamada nova de
  provider fora do caminho atual. Aprovação automática de propostas ou de portões L3/L4: fora,
  sempre.

Critérios de aceite verificados (Frente 179, `test/delegation-auto-dispatch.test.ts`): suíte de caos
offline do despacho (replay forjado, duplicado, teto divergente, proposta pendente/adulterada,
`waiting_approval` L3/L4 intocada, destinatário aposentado, `DurableOwnerQuotaGate` pausado, tetos
por tick e concorrência por workspace, kill switch global, crash entre reivindicar e iniciar), zero
mudança de comportamento com a Etapa 2 desligada, visibilidade de recusas em `gubern status` e
`gubern alerts` (`delegation_dispatch_blocked`), e execução ponta-a-ponta nas Etapas 1 e 2 usando
exclusivamente runtime/worker FAKE de teste sem nenhuma chamada nova de provider fora do caminho
`runtime run` vigente.

### Reivindicação sem execução

O despacho grava a reivindicação antes de preparar o runtime. Se o preparo falhar sem criar sessão
(por exemplo, sem worktree), o evento `agent.delegation_dispatch_released` a libera e a filha volta a
ser despachável; o motivo `prepare_failed` aparece em `gubern status` e `gubern alerts`. Uma
reivindicação órfã de crash é retomada depois de 10 minutos. O tick desiste após 3 tentativas e deixa
a filha para o dono. Antes desta correção, a filha ficava em replay permanente e só o `runtime run`
manual a executava.

### Prova real da Etapa 1 (2026-12-23, firmvs)

Build `8288010`, anterior à correção acima, com o worker de assinatura real pelo
`scripts/owner-runtime-task.mjs dispatch` e o repositório de teste `owner-sandbox`:

| Verificação | Resultado |
| --- | --- |
| CEO propõe a delegação ao `cto` | sessão `succeeded` em 21 s; proposta `prop-121a4d10ae48c0c9` pendente (perfil lê conteúdo externo) |
| Kill switch `GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1` | nenhum despacho iniciado, quota intocada |
| Despachar tarefa que não é filha | recusada, `not_delegated_child` no ledger |
| Dono aprova e despacha a filha `task_f00fd7b0-…` | 1 despachada; sessão `885579ba-…` `succeeded`, 16 s de runtime, custo estimado de 0,204 USD (teto 1 USD) |
| Escopo no worktree da filha | só `docs/provas.md` criado, além do journal do worker |
| Repetir o mesmo `dispatch` | 0 despachadas, 1 replay, sem sessão nova e sem uso de quota |
| `gubern coherence` | 0 achados |

O worktree da filha foi criado à mão antes do despacho, que não o cria. A quota conferida nesse build
foi a do host de dono, em memória por processo; a ligação abaixo passou a usá-la no despachante. A Etapa 2 foi
provada depois, no fim desta seção.

### Etapa 2 ligada ao supervisor, desligada por padrão

O tick de `gubern runtime supervisor run` despacha filhas elegíveis dos workspaces ligados em
`.gubern/delegation-auto-dispatch.yaml` (modelo: `config/delegation-auto-dispatch.example.yaml`):

```yaml
version: 1
global_kill_switch: false
workspaces:
  - id: gubern
    enabled: false
    runner_profile: claude-owner
    max_dispatches_per_tick: 1
    max_concurrent_children: 1
```

- **Como iniciar com assinatura:** `scripts/owner-runtime-task.mjs supervise <manifesto> <perfil>
  <runner> [janelas]`, em primeiro plano; SIGTERM para depois da execução em curso. Todos os
  workspaces do perfil precisam ser `gubern_owner`. `gubern runtime supervisor start` puro recusa
  iniciar com algum workspace ligado, porque não tem o controle de cota.
- **Cota:** o script usa o `DurableOwnerQuotaGate` em todos os comandos. Execuções manuais e do
  supervisor dividem as janelas, inclusive após reinício. As do supervisor contam como automáticas
  (`max_auto_turns`). Uma execução cujo processo caiu ocupa a vaga por até 75 minutos;
  o supervisor a libera a cada tick, sem precisar reiniciar. Com a cota esgotada, a filha espera com
  uma única recusa (`owner_quota_denied`) e roda quando a janela abre.
- **Queda no meio de uma filha:** ela nunca é repetida sozinha. A sessão sem término conhecido segura
  a vaga de concorrência e as outras filhas são recusadas (`concurrency_limit_reached`) até o dono
  confirmar a parada com `gubern runtime recover <sessão> --confirm-process-stopped yes`. A fila volta
  depois disso, quando a vaga de cota também vencer. Repetir a filha caída é decisão do dono
  (`runtime retry`).
- **Desligar:** `enabled: false` ou `global_kill_switch: true` valem no tick seguinte, sem reiniciar.
  A variável `GUBERN_DELEGATION_AUTO_DISPATCH_KILL` só é lida na partida do processo.
- **Execução em série:** o tick espera cada filha terminar; rotinas e backoff aguardam nesse tempo.
- **Provado até aqui:** testes com adapter falso (`test/supervisor-delegation-dispatch.test.ts`) e a
  prova real abaixo.

### Prova real da Etapa 2 (2026-12-25, firmvs)

Build `9c85d5e`, worker de assinatura real por `scripts/owner-runtime-task.mjs supervise` em primeiro
plano, ciclos de 30 s, lote e concorrência de 1, repositório de teste `owner-sandbox`. O dono aprovou
`prop-0ec1ecbedc857661` (CEO para `cto`) antes da partida:

| Verificação | Resultado |
| --- | --- |
| `global_kill_switch: true` com a filha pendente, 2 ciclos | nenhum despacho, sessão ou recusa nova |
| Kill switch desligado no arquivo, sem reiniciar | o ciclo seguinte criou o worktree e despachou `task_286e1b38-…`; sessão `93405e6d-…` `succeeded` em 19 s, custo estimado de 0,205 USD (teto 1 USD) |
| Mais 2 ciclos ligados | nenhuma sessão ou despacho novo; as duas filhas antigas também não se repetiram |
| `enabled: false` com o supervisor ativo, 1 ciclo | nenhum despacho; não havia filha pendente nesse momento |
| Cota durável | um `auto_turn`, um `start` permitido e um `finish` |
| Escopo no worktree da filha | só `docs/supervisor.md` criado, além do journal do worker |
| SIGTERM | saída 0, sem lock nem processo restante |
| `ledger verify` e `gubern coherence` | 66 eventos íntegros, 0 achados |

A prova terminou com `global_kill_switch: true` e `enabled: false` no arquivo do VPS, sem supervisor
em execução. Não foram exercitados com worker real (os três primeiros só com host falso, em
`test/supervisor-delegation-dispatch.test.ts`): várias filhas na fila, cota esgotada, queda do
processo durante a execução e operação contínua. Manter o supervisor ligado é decisão do dono.
