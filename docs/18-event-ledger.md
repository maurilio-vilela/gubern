# 18 — Event Ledger local

## Objetivo

O Event Ledger é a linha do tempo auditável do GUBERN. A Organization View e os briefings
do Office serão projeções desse ledger combinadas com estados publicados pelos sistemas
de origem. O ledger não substitui FIRMVS, Dialogix nem qualquer fonte externa.

## Primeiro corte implementado

A CLI registra eventos locais de:
- `workspace.discovery.completed`;
- `workspace.context.retrieved`;
- `task.plan.created`.

Comandos:

```bash
gubern ledger list --limit 20
gubern ledger list --workspace firmvs --event-type task.plan.created --limit 5
gubern ledger summary
gubern ledger summary --workspace firmvs
gubern ledger freshness --stale-after 3600
gubern ledger verify
gubern ledger gaps
gubern ledger gaps --workspace firmvs --output json
gubern ledger trace --correlation task_11111111-1111-4111-8111-111111111111
gubern ledger trace --correlation task_11111111-1111-4111-8111-111111111111 --output json
```

A listagem retorna os eventos mais recentes em JSON. A verificação percorre a cadeia
completa e valida sequência, hash anterior e hash de cada registro. `ledger verify`
é somente leitura: aceita somente `--config`, usa a assertiva somente leitura do
`state_dir` e, em projeto sem estado criado, verifica um ledger vazio válido sem
criar `.gubern` nem escrever o ledger; `ledger summary` é somente leitura:
aceita somente `--config` e `--workspace` (cada um no máximo uma vez), usa a
mesma assertiva somente leitura do `state_dir` e, em projeto sem estado criado,
resume um ledger vazio válido (`total_events: 0`, horários nulos e contagens
vazias) sem criar `.gubern` nem escrever o ledger — `readEventLedger` sem estado
já retorna vazio desde a leitura somente leitura de `ledger verify`;
`ledger freshness` é somente leitura: aceita somente `--config`,
`--stale-after` e `--workspace` (cada um no máximo uma vez), valida o limiar
como inteiro entre 1 e 31536000 e o workspace sintaticamente e contra o
registry configurado antes de ler, usa a mesma assertiva somente leitura do
`state_dir` e, em projeto sem estado criado, retorna `sources` vazio com o
limiar ecoado sem criar `.gubern` nem escrever o ledger; `ledger list`
é somente leitura: aceita somente `--config`, `--limit`, `--workspace` e
`--event-type` (cada um no máximo uma vez), valida o limite como inteiro entre
1 e 200, o workspace sintaticamente e contra o registry configurado e o
`--event-type` no formato `domínio.acao` gravável, todos antes de qualquer
leitura, usa a mesma assertiva somente leitura do `state_dir` e, em projeto
sem estado criado, retorna a saída de ledger vazio inalterada
(`total_events: 0`, `filtered_events: 0`, `returned: 0`, `records: []`) sem
criar `.gubern` nem escrever o ledger. O filtro é exato por workspace e/ou
tipo de evento sobre os registros já verificados, preserva a ordem do ledger
e aplica `--limit` depois do filtro (os mais recentes que casam); workspace
fora do registry configurado ou tipo fora do formato `domínio.acao` gravável
falha fechado, sem escrever eventos.
A saída permanece `{total_events, filtered_events, returned, records}` — total do
ledger, total após o filtro e registros retornados.

`ledger gaps` (Frente 52, GUB-017) é um diagnóstico local somente leitura de
lacunas legadas auditáveis: cruza, sem escrever nada, os planos persistidos
validados, o ledger já verificado pela cadeia e os registros de Runtime
Session já carregáveis, e relata referências pendentes entre os artefatos.
Aceita somente `--config`, `--workspace` e `--output json` (cada um no máximo
uma vez, validados antes de ler); o workspace é exato e conferido contra o
registry configurado, e o filtro é aplicado depois da validação completa das
três fontes — fonte inválida fora do filtro continua falhando fechado (exit
não-zero), enquanto lacuna encontrada é achado relatado com exit 0. Em
projeto sem estado, relata zero lacunas sem criar `.gubern`. Cada achado
carrega um código estável (`plan_missing_creation_event`,
`creation_event_without_plan`, `creation_event_workspace_mismatch`,
`session_missing_start_event`, `start_event_without_session`,
`session_without_plan`, `session_workspace_mismatch`), os identificadores já
persistidos envolvidos e as duas fontes comparadas, com contadores por
código e por workspace; nenhum payload, objetivo ou conteúdo de plano é
copiado para a saída. O vínculo plano↔criação usa o `correlation_id` do
evento `task.plan.created` e o vínculo sessão↔início usa o `session_id` do
payload do evento `task.runtime.session.started`; sessões v1 não são
auditadas no ledger por desenho (ADR-0027), portanto a ausência do evento de
início não é lacuna para elas. O diagnóstico nunca grava evento de reparo,
nunca preenche lacuna retroativamente (sem retrofabricação de evidência ou
timestamps) e nunca transiciona tarefa ou sessão.

`ledger trace` (Frente 54, GUB-017) é um tracing local somente leitura por
`correlation_id` exato: aceita somente `--config`, `--correlation` (obrigatório)
e `--output json` (cada um no máximo uma vez, validados antes de ler), usa a
mesma assertiva somente leitura do `state_dir`, verifica a cadeia inteira por
`readEventLedger` e reúne, em ordem de sequência, os eventos persistidos com
aquele correlation — hoje, em geral, o Task ID gravado pelos produtores
locais. Eventos sem `correlation_id` nunca são incluídos por inferência e a
seleção é igualdade exata, sem filtro adicional. A saída é metadata-only: por
evento, `sequence`, `event_type`, `occurred_at`, `recorded_at`,
`workspace_id` quando persistido e ator (`type`/`id`), além de contadores por
tipo de evento, workspace (eventos sem workspace contam como `unscoped`) e
ator, workspaces envolvidos, primeiro/último `recorded_at` e duração derivada
desses timestamps já persistidos — nunca medida de relógio; sem dois
timestamps válidos e não decrescentes, a duração é `null`. Nenhum payload,
objetivo ou conteúdo é copiado. O identificador do `--correlation` segue as
mesmas regras gravadas no ledger (não vazio, sem espaços nas bordas, até 128
caracteres, sem controles); projeto sem estado ou correlação sem eventos
relata zero eventos com exit 0, sem criar `.gubern`, gravar evento ou
transicionar tarefa/sessão; ledger inválido continua falhando fechado antes
do trace.

`summary` também verifica a cadeia e retorna contagem total, contagens por tipo/workspace e
o primeiro/último horário registrado. O filtro aceita somente IDs sintaticamente válidos
e presentes no registry local de workspaces, falhando fechado antes de qualquer leitura
de estado. A saída nunca inclui registros, payloads, IDs de evento ou hashes.
O resumo é uma projeção local do ledger e não representa sincronização ou frescor de
sistemas externos.

Eventos que carregam proveniência de uma fonte preservam sistema, ID opaco do evento,
workspace, conexão, horário observado na origem e horário local de recebimento. O comando
`freshness` mostra a observação mais recente por fonte/workspace/conexão, sua idade, idade
de recebimento e estado em relação ao limite explícito `--stale-after`. Sem eventos de
snapshot, a lista é vazia e não há evidência de frescor; o comando não consulta a fonte.

## Formato e integridade

O arquivo fica em `.gubern/events/ledger.ndjson`, um evento JSON por linha. Cada registro
contém:
- sequência monotônica;
- evento com ID, tipo, horários de ocorrência/registro, origem, ator e workspace;
- correlation ID e idempotency key quando aplicáveis;
- payload de metadados allowlisted;
- hash SHA-256 do registro e hash anterior.

A cadeia detecta truncamento, alteração acidental, remoção e reordenação de registros.
O arquivo é append-only pela API da CLI, com lock exclusivo local durante a gravação,
permissão restrita, `fsync` após append e `fsync` do diretório para persistir a entrada do
ledger em filesystems que honram sincronização de diretório.

Na reutilização de uma idempotency key, o ledger compara tipo, workspace, proveniência e payload.
Somente para `runtime:v2:start:<session-id>`, `runtime:v2:finish:<session-id>` e
`runtime:v2:recover:<session-id>` ele também exige o mesmo `occurred_at`, `correlation_id` e ator;
`event_id`, `recorded_at`, `source_received_at`, sequência e hashes podem diferir no candidato.
Chaves históricas, incluindo `runtime:start:*`, `runtime:finish:*` e `task-transition:*`,
conservam a comparação anterior e não são migradas retroativamente.

**Limite de segurança:** SHA-256 encadeado oferece evidência de integridade, não assinatura
digital nem imutabilidade contra alguém com permissão para alterar o arquivo e recalcular
toda a cadeia. Para garantias mais fortes serão necessários armazenamento remoto append-only,
assinatura/ancoragem de hashes e controle de acesso no Control Plane.

## Minimização e privacidade

O payload aceita apenas valores escalares e listas simples, com limites de tamanho e
campos bloqueados para segredos e conteúdo pessoal. Não registrar:
- conteúdo de conversas, mensagens ou arquivos;
- nomes, e-mails, telefones ou documentos de viajantes/clientes;
- tokens, senhas, cookies ou credenciais;
- corpos completos de respostas de ferramentas.

Os eventos atuais guardam apenas contagens, IDs de tarefa, risco, orçamento e status
necessários para reconstruir a atividade local. Objetivos e critérios textuais de planos
não são copiados para o ledger.

A redaction de padrões suspeitos é defesa em profundidade, não classificação automática de
dados. Novos produtores de eventos precisam definir payloads pequenos e allowlisted.

## Falhas, concorrência e limites

- O arquivo é limitado a 16 MiB neste primeiro corte; retenção/segmentação serão definidas
  antes de operação contínua.
- Um lock impede dois processos GUBERN de gravarem ao mesmo tempo. O detentor grava
  `{pid, token, acquired_at}` no arquivo de lock; um contendente aguarda escritor vivo
  por até 2 s e só substitui um lock cujo PID está comprovadamente morto, com
  reconferência de inode/conteúdo e remoção por rename verificado.
- Se um processo terminar abruptamente entre criar o lock e gravar o dono, ou deixar um
  lock vazio/corrompido de versão anterior, novas gravações continuam falhando de forma
  segura até a remoção manual após verificar que não há escritor ativo. Lock com PID vivo
  (inclusive reutilizado por outro processo) nunca é substituído automaticamente.
- Se uma gravação de evento falhar após a operação local, a CLI emite um aviso; o evento
  ausente não é apresentado como registrado. Caminhos estritos de runtime (início antes do host e
  reparo de recuperação) propagam ou sinalizam auditoria pendente para nova tentativa por replay.
- O ledger atual é local ao projeto. Ele ainda não recebe eventos de agentes, MCP, SaaS ou
  conectores externos.

## Evolução

A próxima etapa conectará o ledger ao lifecycle de tarefas, runtime adapters, chamadas MCP,
aprovações, sincronizações e heartbeats. Cada evento externo deverá preservar source system,
source event ID, occurred_at, received_at, connection ID, correlation ID e frescor da fonte.
