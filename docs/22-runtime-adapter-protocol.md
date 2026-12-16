# 22 — Protocolo Runtime Adapter local (gubern.runtime.v1)

## Escopo

Este slice entrega a interface de ciclo de vida do runtime e um adapter local de processo:
`SandboxedNdjsonRuntimeAdapter`. Ele inicia um executável fixo autorizado pelo registry
privado do runner, envia um Task Envelope limitado por stdin e recebe eventos JSON Lines
(NDJSON) pela stdout.

O adapter não é um worker de IA e não instala Claude Code, OpenCode, Antigravity ou outro
provider. É a ponte de protocolo entre o GUBERN e um worker local instalado separadamente.
O worker precisa ser explicitamente cadastrado em `.gubern/runner-profiles.yaml`.

## Limites de segurança

Runtime Session records são persistidos com `fsync` do conteúdo, rename atômico e `fsync`
do diretório pai para proteger a entrada após falha abrupta em filesystems que suportam
essa operação.

- O adapter valida que o caminho corresponde ao worktree gerenciado exato da tarefa e possui
  metadados do Worktree Manager; diretórios arbitrários do host são recusados.
- O adapter recarrega o registry privado, verifica executável/args e impede ampliar qualquer
  limite do perfil autorizado. O timeout/CPU também são limitados pelo budget da tarefa.
- O adapter próprio executa o probe de Bubblewrap + `prlimit` e usa somente os binários
  descobertos por esse probe; o chamador não escolhe caminhos de ferramentas do sandbox.
- O processo é executado pelo Bubblewrap + `prlimit` existente: worktree gravável, filesystem
  de sistema somente leitura, rede isolada, ambiente limpo, limites de recursos e timeout.
- O worker recebe apenas o envelope da tarefa e o caminho de trabalho interno `/workspace`.
  O caminho absoluto do host, os tokens do processo GUBERN, cookies, sessões locais e
  variáveis de ambiente do usuário não são enviados.
- A rede do sandbox continua desativada. Um worker que dependa de API/modelo remoto não
  funcionará neste slice. Egress mediado por proxy/conector, grants e credenciais de serviço
  serão tratados no Connector Manager; não habilite rede irrestrita para contornar isso.
- Um perfil declara executável e argumentos fixos. Não há comando, argumento ou variável de
  ambiente dinâmicos provenientes do prompt ou do Task Envelope.
- O worker pode escrever somente dentro do worktree montado em `/workspace`.
- Texto, prompts, argumentos, tool inputs e stdout/stderr brutos não são persistidos na
  sessão nem no Event Ledger. O terminal pode exibir os deltas que o worker envia.
- `result.status = succeeded` encerra somente a sessão. A tarefa permanece `queued`; gates,
  revisão independente e transição de tarefa continuam separados.

## Configurar um worker local

Instale primeiro um executável compatível em um caminho de sistema coberto pelo sandbox
(`/usr`, `/bin` ou `/sbin`). Depois crie `.gubern/runner-profiles.yaml` com base no exemplo:

```bash
cp config/runtime-worker-profile.example.yaml .gubern/runner-profiles.yaml
chmod 600 .gubern/runner-profiles.yaml
gubern runner profiles
```

O exemplo aponta para `/usr/local/bin/gubern-agent-bridge` e declara o protocolo v2. A
fonte desse worker é distribuída neste repositório em `workers/gubern-agent-bridge/`
(ADR-0033), mas **não instalada** por ele: instalar sob `/usr` e auditar é ato posterior
da qualificação (`docs/43`). Substitua pelo worker local que você instalou e auditou. O
caminho deve existir, ser executável e estar nas raízes de sistema permitidas. Não
adicione segredos aos argumentos do perfil.

## Executar e consultar sessão

```bash
gubern runtime run <task-id> --profile local-agent-bridge
gubern runtime status <session-id>
gubern runtime recover <session-id> --confirm-process-stopped yes
gubern runtime retry <session-id> --profile local-agent-bridge --confirm-process-stopped yes --confirm-unknown-effects yes
gubern runtime auto-retry <session-id> --profile local-agent-bridge
```

`runtime status <session-id>` é somente leitura (fatia local do GUB-017): aceita
somente `--config` (no máximo uma vez) e valida aridade e Session ID (UUID `[1-5]`)
antes de ler, sem criar `.gubern` em projeto vazio; estado ausente, diretório de
sessões ausente ou sessão ausente falham fechado sem criar artefato. `run`,
`recover`, `retry`, `auto-retry` e `supervisor` mantêm a preparação de estado
existente.

A tarefa precisa estar `queued`, elegível no DAG e possuir worktree gerenciado. A CLI
mantém o lock exclusivo durante a sessão. Ctrl+C solicita cancelamento do processo e o
sandbox envia SIGTERM/SIGKILL ao grupo. A API do adapter também expõe `start`, `stream`,
`status` e `cancel` para integração posterior com um worker/control plane.

Os registros ficam em `.gubern/runtime-sessions/<session-id>.json`, com ID, tarefa,
workspace, perfil, hash do comando, status, timestamps, duração, exit code e métricas de uso
reportadas. `max_estimated_cost` é transmitido ao worker como teto declarado, mas não existe
interceptação de billing nem verificação independente de custo neste slice; as métricas são
informadas pelo próprio worker. O sandbox não tem rede, então providers remotos não podem ser
usados até existir egress mediado pelo Connector Manager. Os registros não contêm objetivo,
summary, texto, diffs, arquivos, tool arguments ou conteúdo do worker.

Novas sessões usam `schema_version: 2`, com `dispatch_id`, `request_sha256` e os seis `limits`
efetivos. O dispatch é estável por tarefa/revisão enfileirada; o fingerprint cobre envelope limitado,
perfil, comando, limites e `/workspace`. A leitura continua aceitando v1 sem regravá-la. Repetir
`runtime run` reutiliza a sessão v2 e repara eventos sem novo probe/spawn; uma sessão não final exige
reconciliação explícita. O evento `started` é persistido antes do host. O contrato está em
`contracts/runtime-session.schema.json` e a recuperação/fencing estão detalhados em
[`docs/37-durable-local-dispatch-recovery.md`](37-durable-local-dispatch-recovery.md). A política de
nova tentativa explícita após `interrupted` está implementada na ADR-0028 e em
[`docs/38`](38-runtime-retry-after-interrupted.md): `runtime retry` singular com duas
confirmações literais cria uma sessão v3 da cadeia; `runtime run` apenas relata a tentativa
mais recente. O protocolo NDJSON v1 não expõe identidade de dispatch/tentativa nem chave de
idempotência de efeitos ao worker — por isso efeitos continuam sem exactly-once. A revisão
aditiva `gubern.runtime.v2` (escopo de efeitos estável por dispatch, reconciliação do
worker, sessão v4) está desenhada na ADR-0029 e em
[`docs/39`](39-worker-effect-identity.md); sua implementação é frente posterior e perfis v1
permanecem sem garantia de efeitos. O retry automático local opt-in para perfis v2
(orçamento/backoff derivados, portão fail-closed de `unknown`, sem daemon e sem
mudança de wire) está implementado somente sobre o fake contratual local conforme
ADR-0030 e [`docs/40`](40-runtime-automatic-retry.md) seção 12. O supervisor
local observador-disparador do vencimento do backoff — sem redesenhar orçamento
nem portão e sem nenhuma mudança de wire: os comandos
`gubern runtime supervisor start|stop|status` apenas observam o vencimento e
delegam sincronicamente ao mesmo núcleo de `runtime auto-retry` — está na
ADR-0031 e em [`docs/41`](41-runtime-backoff-supervisor.md) seção 12,
implementado sobre o fake contratual local.

`gubern runtime list` é somente leitura e aceita `--workspace <id>` (além de
`--task`/`--status`/`--limit`): o workspace é exato, validado sintaticamente e
contra o registry configurado, combinável com os demais filtros (o `--limit`
vale depois de todos eles) e a leitura não cria estado nem despacha; sem
casamento com o filtro, a saída indica que nenhuma sessão corresponde.

`gubern runtime list` mantém a tabela atual e, para cada registro com pelo menos uma métrica
de uso, exibe uma linha indentada `Uso reportado pelo worker:` com os campos presentes dentre
`input_tokens`, `output_tokens`, `estimated_cost`, `currency` e `runtime_seconds`, no formato
`key=value` separado por ` | `. Sessão sem métricas não gera linha nem zeros. Esses valores são
exatamente o que o próprio worker reportou: `estimated_cost` é uma estimativa informada, não
billing oficial nem controle de quota, e `runtime_seconds` é a duração reportada pelo worker,
não a duração medida pelo GUBERN. A CLI não soma, não calcula preço e não converte moeda.

`gubern runtime cost [--workspace <id>] [--output json]` (Frente 60, GUB-017)
é um relatório local somente leitura que agrega, por workspace e por moeda,
somente o uso já reportado pelo worker e persistido nas sessões validadas pelo
mesmo carregador de `runtime list` — nenhum preço é consultado, nenhuma
sessão é reexecutada e nenhum valor é estimado pelo relatório. Aceita somente
`--config`, `--workspace` e `--output json` (cada um no máximo uma vez,
validados antes de ler); o workspace é exato, sintaticamente válido e exigido
no registry configurado, e sessão inválida continua falhando fechado antes de
qualquer saída parcial. Use a assertiva somente leitura do `state_dir`:
projeto sem estado ou workspace sem sessões no escopo relatam zeros honestos
com exit `0`, sem criar `.gubern`, gravar evento ou transicionar tarefa/sessão.
Todo agregado monetário carrega `cost_verification: "unverified"` e fonte
`worker_reported`, com `official_billing: false` explícito — é dado reportado
pelo worker, nunca billing oficial nem fatura verificada. Totais monetários
existem somente dentro da mesma moeda e do mesmo workspace (grupos por
moeda, nunca um total entre moedas); `estimated_cost` sem `currency` é apenas
contado à parte e nunca somado, assim como `currency` sem custo. Tokens e
`runtime_seconds` só somam sessões que reportaram cada campo, sempre com o
contador de sessões reportantes ao lado; sessão sem uso reportado é contada
como `usage_unknown`, nunca como custo zero. O campo `complete` só é
verdadeiro quando toda sessão no escopo reportou o conjunto completo de uso
(tokens, custo com moeda e `runtime_seconds`); qualquer ausência, total ou
parcial, declara `complete: false`. Grupos de workspace e de moeda são
ordenados deterministicamente e o relatório é uma projeção: nenhum registro
persistido é alterado, inclusive `runtime list`.

## Request enviado ao worker

O processo recebe uma linha JSON no stdin e o canal é fechado logo depois:

```json
{
  "protocol": "gubern.runtime.v1",
  "type": "start",
  "session_id": "7e2c0b8a-23e5-4bb9-aaf5-e7a31d2c9f65",
  "task": {
    "task_id": "task_8f87113b-43cc-45ad-9fe5-6af8f14f2c31",
    "workspace_id": "firmvs",
    "objective": "Implement the approved task",
    "constraints": [],
    "context_refs": ["AGENTS.md"],
    "acceptance_criteria": ["The change is tested"],
    "risk_level": "L1",
    "budget": {
      "max_estimated_cost": 0,
      "currency": "BRL",
      "max_runtime_seconds": 900
    },
    "working_directory": "/workspace"
  }
}
```

O worker não deve tentar ler o stdin como shell, nem inferir permissões que não constam no
envelope. O valor `working_directory` é o caminho dentro do sandbox, nunca o host path.

Perfis que declaram `protocol_version: 2` em `.gubern/runner-profiles.yaml` (ausente = 1)
recebem `gubern.runtime.v2`: o mesmo request acrescido de `dispatch_id`,
`attempt_number`, `effect_scope` e, somente em retry, `attempt_id` (`docs/39` seções 4–5).
O campo não entra no `request_sha256` e é comparado contra o registry aprovado;
perfis v1 recebem o wire acima sem alteração.

## Eventos enviados pelo worker

Cada evento é uma linha JSON terminada em newline. Frames aceitos:

```json
{"type":"status","status":"running"}
{"type":"text_delta","text":"Inspecting the assigned worktree..."}
{"type":"tool","name":"read_file","status":"completed"}
{"type":"usage","usage":{"input_tokens":1200,"output_tokens":300,"runtime_seconds":12}}
{"type":"result","result":{"task_id":"task_UUID","status":"succeeded","summary":"Implemented the change.","checks":[],"artifacts":[],"usage":{"input_tokens":1200,"output_tokens":300}}}
```

- `status`: `starting`, `running` ou `waiting`.
- `text_delta`: trecho de texto limitado a 16 KiB.
- `tool`: nome e estado (`started`, `completed`, `failed`); argumentos de ferramenta não são aceitos.
- `usage`: tokens, custo estimado, moeda e runtime quando o provider os reportar.
- `result`: objeto compatível com `contracts/agent-result.schema.json`, com mesmo `task_id`
  do request. Caminhos de arquivos e artifacts devem ser relativos ao worktree e não podem
  conter segmentos `..`, caminhos absolutos ou separadores Windows.

Somente sob `gubern.runtime.v2` (`docs/39` seção 4): um frame `tool` pode declarar um
efeito externo com `effect_key` SHA-256 (exatamente um frame por execução; sem a chave, a
ferramenta é interna e sem garantia de efeitos); o primeiro frame de uma tentativa de
retry v2 deve ser `reconciliation` com o desfecho (`completed`/`failed`/`unknown`) de cada
chave do journal cooperativo do worker, antes de qualquer `tool`/`result`; e o frame
`result` ecoa `effect_scope` e `effect_keys`. Reexecução de efeito `completed` ou
`unknown` reconciliado, chave duplicada/malformada, eco divergente e reconciliação tardia
são `protocol_error`. Em sessão v1 qualquer campo v2 é rejeitado pelo parser estrito.

O parser impõe 64 KiB por frame, limite de eventos, campos estritos e teto total de saída
definido pelo perfil. Frame inválido, resultado duplicado, tarefa divergente ou ausência de
resultado final tornam a sessão `protocol_error`/falha. O adapter não considera um código
zero sem evento `result` como sucesso.

## Estados e auditoria

Estados da sessão: `starting`, `running`, `waiting`, `succeeded`, `failed`, `blocked`,
`needs_approval`, `cancelled`, `timed_out`, `output_limit`, `spawn_error`, `protocol_error` e,
somente em v2/v3/v4, `interrupted`. Este último é terminal para a sessão, não para a tarefa, e não possui
`finished_at` nem resultado inventado.

O Event Ledger registra `task.runtime.session.started`, `task.runtime.session.finished` e
`task.runtime.session.recovered`, com session/dispatch IDs, profile ID, hash do comando/request,
status, timestamps e metadados allowlisted. As chaves `runtime:v2:*`/`runtime:v3:*` (pelo
`schema_version` da sessão) protegem também ocorrência, ator e correlação contra replay
divergente; as v3 acrescem `attempt_id`, `attempt_number` e `retry_of_session_id` ao payload.
Chaves históricas conservam o comportamento anterior. Sessões despachadas sob perfil v2 usam
`schema_version: 4` com `protocol_version: 2`, `effect_scope` e `effect_attestation`
(`docs/39` seções 5–6); retries v4 registram ainda `task.runtime.session.reconciled`
(`runtime:v4:reconciled:*`, antes do `finished`, com contagens por desfecho e hash agregado
da reconciliação) e persistem o mesmo resumo no registro da sessão para reparo no replay.
O registro de sessão local usa permissão `0600`. `runtime recover` exige a confirmação literal do
operador, não testa PID, não inicia/mata/reconecta worker e não remove o lock de execução;
`runtime retry` exige as duas confirmações literais próprias e também não remove locks.

## O que continua pendente

- Worker compatível fornecido pelo GUBERN ou integração de um provider específico (Claude,
  OpenCode, Antigravity etc.) após validar a interface atual, autenticação e licença.
- Connector Manager, vault, grants, egress proxy/allowlist, credenciais de serviço e budget
  real por provider.
- Worker/daemon durável capaz de reconectar a sessões após reinício do processo CLI.
- Reconnect/resume e retomada de stdout/efeitos após `interrupted`. A
  identidade v2, o replay, a reconciliação explícita e o fencing estão implementados conforme
  ADR-0027 e [`docs/37-durable-local-dispatch-recovery.md`](37-durable-local-dispatch-recovery.md);
  a nova tentativa explícita singular (v3) está implementada conforme ADR-0028/`docs/38`, e o
  retry automático local opt-in para perfis v2 está implementado somente sobre o fake
  contratual conforme ADR-0030/`docs/40`, mas
  nenhuma das fatias prova exactly-once dos efeitos de um worker arbitrário nem conclui GUB-005.
- Identidade durable de efeitos do worker sob o protocolo v2 (ADR-0029/`docs/39`):
  implementada na Frente 8/13 somente para perfis v2 com worker contratual (journal +
  reconciliação), provada com o fake local da matriz E1–E12; nenhum worker real foi
  auditado sob o v2 e nenhuma alegação de idempotência de efeitos se aplica a workers
  v1/arbitrários, que seguem sob o limite de `docs/38` seção 8. Os critérios de auditoria
  do worker real e da prova da fase 2 (definição operacional de worker real auditado,
  classes A local/B provider, checklist v2, probe verde no host-alvo, evidência
  independente da CLI e matriz P1–P10) foram desenhados na Frente 16 em
  [`docs/42-real-worker-audit-proof.md`](42-real-worker-audit-proof.md)/ADR-0032; nenhum
  worker real foi qualificado, nenhuma prova foi executada e a GUB-008 (worker de
  provider) continua pendente de definição própria.
- Verificação de conteúdo/diff por reviewer independente e transição formal da tarefa para
  `completed`. Relatórios metadata-only de mudanças estão descritos em
  [`docs/24-execution-reports.md`](24-execution-reports.md). Gates determinísticos locais estão descritos em
  [`docs/23-quality-gates.md`](23-quality-gates.md).

Este adapter é uma fundação de protocolo local, não uma alegação de suporte a um vendor.
