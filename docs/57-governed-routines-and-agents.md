# 57 — Rotinas e agentes persistentes governados (GUB-018/GUB-022 Fatia 1)

Status: desenho aceito (ADR-0044); núcleo puro (§4, §5), registro durável e motor de disparo (§9) e gatilho por webhook assinado (§10) entregues. Integração com o scheduler de
tarefas, o ledger e a CLI fica para as fatias seguintes (§8).

## 1. Problema

O GUBERN executa tarefas sob demanda. Falta o que torna a operação contínua: rotinas que disparam por
agenda ou evento, e agentes persistentes (CEO e gestores, GUB-018/019) que acordam com contexto e
delegam. Agentes de referência auditados (dossiê `refs/abacusai-bot-gubern-dossier.md` §4) mostram
padrões validados em uso — guardas de rotina, recuperação de disparo perdido, horário silencioso — e
também antipadrões que o GUBERN não pode repetir: subagentes sem gate de permissão, horário calculado
no relógio do host, limites de criação por agente apenas consultivos.

## 2. Invariantes

1. Uma rotina é uma **fábrica de tarefas**: cada disparo vira uma tarefa comum do scheduler (docs/20),
   com o mesmo envelope, autorização, quota e ledger. Rotina não é um caminho paralelo de execução.
2. O nível de autonomia de uma execução de rotina é **fixado na criação** da rotina e é desassistido:
   ações L3/L4 não são executadas; viram pedido de aprovação interativa (docs/56) que expira. Nada
   herda `Full access`.
3. Um agente não altera a própria rotina, a política, o orçamento ou o nível de autonomia. Rotina
   criada por agente nasce pausada até aprovação humana e obedece aos limites bloqueantes da §5.
4. Horário sempre no **fuso IANA da rotina** (o do tenant), nunca no relógio do host.
5. Um disparo é idempotente: a mesma rotina no mesmo minuto agendado gera no máximo uma tarefa
   (`routineRunKey`).
6. Quota do perfil de dono é a quota durável (docs/51 §17): rotina não contorna pausa por esgotamento.
7. Gatilhos externos (webhook) exigem assinatura HMAC com timestamp e nonce, segredo por `secret_ref`;
   corpo nunca vai para o ledger, só o digest.

## 3. Modelo

| Entidade | Campos principais |
|---|---|
| Rotina | `routine_id`, `workspace_id`, dono, `schedule` (cron) ou `trigger` (evento/webhook), `time_zone`, template de tarefa, `autonomy` fixo, `created_by` (humano ou agente), `status` (`active`, `paused`, `pending_approval`) |
| Disparo | `routine_id`, `scheduled_at`, `run_key`, `task_id`, `outcome` |
| Agente persistente | `agent_id`, papel (CEO, gestor, especialista), escopo de delegação, orçamento, rotinas próprias |

Eventos previstos no ledger: `routine.created`, `routine.approved`, `routine.paused`,
`routine.resumed`, `routine.fired`, `routine.skipped`, `routine.run_finished`.

## 4. Agenda (`src/routine-schedule.ts`, entregue)

- Cron estrito de 5 campos; recusa segundos, nomes, `L`, `W`, `#`, `?` e macros `@daily`.
- Dia do mês e da semana restritos ao mesmo tempo combinam por OU.
- `nextRun(schedule, timeZone, after)` calcula no relógio de parede do fuso; sem disparo em 366 dias
  devolve `null` (ex.: `0 0 31 2 *`).
- Horário de verão: horário inexistente (salto) não dispara naquele dia; horário repetido (volta)
  dispara só na primeira ocorrência.
- Fuso só por nome IANA (`America/Sao_Paulo`, `UTC`); abreviações e deslocamentos fixos são recusados.
- Implementação própria sobre `Intl.DateTimeFormat`, sem dependência nova.

## 5. Guardas (`src/routine-guards.ts`, entregue)

| Guarda | Regra |
|---|---|
| Falhas seguidas | 3 falhas (timeout conta) pausam a rotina; sucesso zera; sobreposição e cancelamento são neutros; retomada humana recomeça a contagem |
| Sobreposição | disparo com execução da mesma rotina em andamento é pulado (`skipped_overlap`), nunca empilhado; execução presa há 30 min é dada como `timed_out` |
| Recuperação | só o disparo perdido mais recente, com até 24 h, e só se o próximo estiver a 30 min ou mais |
| Rotina de agente | intervalo mínimo de 10 min entre disparos (bloqueante; varredura de um ciclo de calendário de 4 anos, com encerramento antecipado em padrão denso sustentado) |
| Horário silencioso | no fuso da rotina, pode cruzar a meia-noite; adia alertas não urgentes, nunca prolonga aprovação L3/L4 |

## 6. Agentes persistentes (desenho)

- CEO e gestores são agentes com papel e escopo de delegação explícitos; delegar cria tarefa filha
  com envelope próprio, nunca herda permissões maiores que as do delegante (o oposto do antipadrão
  de subagente sem gate).
- Profundidade de delegação limitada (filho não delega, como no agente de referência) e teto de
  turnos por execução.
- Estado conversacional fica fora do ledger; o ledger recebe decisões e delegações.

## 7. Segurança e multi-tenant

- Rotina pertence a um workspace; disparo valida que o template não sai dele.
- Webhook: HMAC-SHA256 sobre `timestamp.nonce.digest`, janela de 5 min, nonce de uso único, segredo
  por `secret_ref` (docs/54); sem segredo no payload do ledger.
- Sem telemetria externa; nenhum conector administrativo genérico.

## 8. Fatias seguintes

1. ~~Registro durável de rotinas no ledger e motor de disparo (tick)~~ — entregue (§9).
2. ~~Gatilho por webhook assinado~~ — entregue (§10).
3. ~~CLI `gubern routine ...`~~ — entregue (§11).
4. Agentes persistentes CEO/gestor (GUB-018/019) sobre as rotinas.
5. ~~Laço de disparo no supervisor~~ — entregue (§12).

## 9. Registro durável e motor de disparo (Fatia 2, entregue)

- `DurableRoutineRegistry` (`src/routine-registry.ts`): eventos `routine.created`, `approved`,
  `paused`, `resumed`, `fired`, `skipped`, `run_finished` no Event Ledger; estado por replay com
  validação de cada transição. Evento inválido ou forjado (disparo fora da agenda, ator errado,
  aprovação pelo próprio criador, pausa de operador por agente) vira rejeição de auditoria e não muda
  o estado.
- Definição imutável e validada antes de gravar: cron, fuso IANA e o template como envelope de
  tarefa (docs/20). Rotina de agente nasce `pending_approval`, só um dono diferente do criador ativa,
  e o intervalo mínimo é bloqueante.
- `RoutineEngine.tick(now)` (`src/routine-engine.ts`): para cada rotina ativa lê o desfecho das
  tarefas em aberto (`completed`/`failed`/`cancelled`, tarefa sumida conta como falha, 30 min sem fim
  vira `timed_out`), pausa após 3 falhas seguidas, e dispara o horário devido — o mais recente dentro
  de 5 min, senão a recuperação limitada da §5. Horário com a execução anterior aberta é pulado.
- Sem retroativo: só horários depois da criação (dono), aprovação (agente) ou retomada disparam.
- Idempotência e concorrência: Task ID derivado da run key, `saveNewTaskPlan` nunca sobrescreve e os
  eventos do motor têm chave e payload determinísticos. A tarefa é gravada antes do evento; se o
  processo cair entre os dois, o próximo tick adota a tarefa da mesma rotina e completa o evento.
- O motor só cria tarefas `queued` com `requested_by: routine:<id>`; execução, quota, aprovação L3/L4
  e auditoria seguem o caminho normal. Pendente: o laço de tick no supervisor e a CLI (Trilha A).

## 10. Gatilho por webhook assinado (Fatia 3, entregue)

- Rotina pode ter agenda, webhook ou ambos (`schedule: null` = só webhook). O webhook é ligado por
  `webhook_secret_ref`, resolvido no cofre (docs/54) com escopo `{grant_id: routine_id,
  connection_id: 'routine-webhook', workspace_id, domain: 'tenant'}`; o segredo nunca fica na rotina
  nem no ledger (no payload a referência aparece como `webhook_ref`).
- Assinatura `v1=` + HMAC-SHA256 hex sobre
  `gubern.routine-webhook.v1:<routine_id>.<timestamp>.<nonce>.<sha256 do corpo>`; comparação em tempo
  constante. O `routine_id` na mensagem impede reaproveitar uma entrega em outra rotina.
- Janela de ±5 min no timestamp (segundos Unix); corpo até 256 KiB; nonce `[A-Za-z0-9_-]{16,64}` de
  uso único para sempre (a run key deriva dele e fica no ledger).
- Estado: rotina ativa, sem execução aberta (senão `busy`), e rotina de agente com no mínimo 10 min
  entre execuções por webhook (`rate_limited`). Rotina de agente pendente de aprovação é `inactive`.
- O evento `routine.triggered` é gravado antes da tarefa: o replay do ledger decide disputas entre
  entregas concorrentes e só a vencedora cria tarefa. Se o processo cair entre os dois, a reconciliação
  do motor marca a execução como falha depois de 10 min.
- O corpo não é gravado nem repassado à tarefa: só o digest (`delivery_digest`). Conteúdo externo não
  entra no prompt de agente por esta via.
- `webhookHttpStatus`: 202 disparado, 429 ocupado/limitado, 413 corpo grande, 401 para todo o resto —
  a resposta pública não distingue rotina inexistente de assinatura inválida.
- O endpoint HTTP é `gubern routine serve` (§13), com o cofre `FileSecretVault` (ADR-0046/0050); o
  segredo do webhook usa o domínio `tenant` no escopo.
- **Cofre padrão fail-closed (AG-14, implementação aprovada pelo operador em 2026-12-22):**
  `openRoutineWebhookVault` e `handleRoutineWebhookWithVault` (`src/routine-webhook.ts`) conectam
  o webhook diretamente ao `FileSecretVault` cifrado (v1 e v2 pós-rotação de chave mestra,
  ADR-0046/0050) quando `GUBERN_VAULT_KEY_FILE`/`keyPath` está configurado, zerando a chave em
  memória ao encerrar (`dispose()`). Quando a chave não está configurada, tem permissão insegura,
  está dentro do projeto, aponta para symlink ou o cofre está em rotação/adulterado, cai em
  `UnavailableSecretVault` e recusa toda entrega com `secret_unavailable` (HTTP 401 genérico).

## 11. CLI `gubern routine` (Fatia 4, entregue)

`src/commands/routine.ts` (o handler `routineCommand`, extraído de `src/cli-governance.ts` na C9-16, Frente 233-AUTO), despachado por `governanceCommand` em `src/commands/governance.ts` e ligado ao `src/cli.ts` só pelo despacho e pelo HELP; os auxiliares compartilhados de governança e as sondas `assertGovernance*` seguem em `src/cli-governance.ts`:

- `routine list [--output json]` é somente leitura: não cria `.gubern/` num projeto novo e devolve
  `read_only: true`, com as rejeições do replay para auditoria.
- `routine create --file <rotina.yaml> --as <dono>` lê YAML/JSON de até 64 KiB, dentro da raiz do
  projeto, sem seguir link simbólico. Campos desconhecidos (inclusive `created_by_type` ou `status`
  no template) são recusados, e o workspace precisa existir e estar habilitado no registro. Pela CLI
  o criador é sempre o dono informado em `--as`; rotinas de agente nascem pelo runtime, pendentes.
- `routine approve|pause|resume <id> --as <dono>` delegam ao registro, que já aplica as regras de
  quem aprova e de retomada.
- `routine tick [--output json]` roda um tick do motor agora: o mesmo caminho que o laço do
  supervisor vai usar. As tarefas criadas ficam `queued`; nenhuma execução é iniciada.
- `routine serve [--port <n>]` sobe o endpoint do webhook em primeiro plano (§13; porta padrão
  8742, só loopback, precisa de `GUBERN_VAULT_KEY_FILE`).

`--as` identifica o dono no console local; não é autenticação. A CLI local é o console do dono e
os agentes não têm acesso a ela, porque o runtime roda no sandbox só com o worktree da tarefa.

## 12. Laço de disparo no supervisor (Fatia 5, entregue)

`gubern runtime supervisor start` passa a disparar as rotinas também. `src/routine-ticker.ts` usa o
gancho `onTick` que o supervisor de backoff já tinha (docs/41): depois de cada tick de backoff roda
um tick do motor de rotinas, no mesmo processo único, com o mesmo lock de vida, intervalo
(`--interval-ms`, padrão 30 s) e parada graciosa. A lógica de backoff não muda.

- **Só fila:** o tick cria tarefas `queued` e registra desfechos; nenhuma execução começa por ele.
- **Falha não derruba o supervisor:** um tick de rotinas que falha é contado no status, com o
  horário. O registro é reaberto do ledger no tick seguinte; o motor é idempotente (chave por
  horário e tarefa com id determinístico), então repetir é seguro.
- **Status metadata-only:** `.gubern/routine-ticker-status.json` (0600) guarda só contagens e
  horários (ticks, disparos, pulos, desfechos, pausas, falhas), nunca objetivo, erro ou caminho.
  Arquivo ausente ou adulterado é lido como zeros: é observabilidade, não fonte de verdade.
- `gubern routine list` mostra o último tick e as falhas; no JSON, em `supervisor_ticks`.
- `gubern routine tick` continua disponível para disparo manual pelo mesmo caminho.

## 13. Endpoint do webhook: `gubern routine serve` (Fatia 6, entregue)

`src/routine-webhook-server.ts` é só transporte: toda verificação continua em `handleRoutineWebhook`.

- `POST /routines/<routine_id>/webhook` com `x-gubern-timestamp`, `x-gubern-nonce` e
  `x-gubern-signature`. Qualquer outro caminho é 404 e outro método é 405.
- **Só loopback:** escuta em 127.0.0.1 (porta padrão 8742, `--port`), sem opção de outro endereço.
  Receber da internet é decisão do dono, por proxy reverso com TLS.
- **Corpo limitado:** 256 KiB, contados durante a leitura (vale também sem `content-length`). Acima
  disso, 413 e a conexão é fechada, sem chegar ao verificador.
- **Conexões lentas:** 10 s para os cabeçalhos e 15 s para a requisição inteira.
- **Uma entrega por vez** no processo; entre processos o ledger arbitra, como no resto do registro.
- **Resposta pública** `{"status":"accepted"|"rejected"}`, sem o motivo. O motivo vai só para o log
  local do operador (rotina, desfecho e motivo; nunca corpo, assinatura ou segredo). Erro interno
  vira 503.
- Roda em primeiro plano e encerra com SIGTERM/SIGINT, fechando o servidor e zerando a chave do cofre.

Configurar um webhook: `gubern vault generate routine-webhook/<id> --workspace <ws> --domain tenant
--as <dono>` (o valor aparece uma vez, para o emissor), criar a rotina com
`webhook_secret_ref: routine-webhook/<id>` e subir `gubern routine serve`.
