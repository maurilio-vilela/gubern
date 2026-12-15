# ADR-0030 — Retry automático local com orçamento e backoff (desenho)

- **Status:** Accepted
- **Date:** 2026-12-14
- **Owners:** GUBERN Core
- **Implementation:** Desenho fechado na Frente 10/13; nenhuma implementação autorizada ou executada por esta ADR isolada — a frente de implementação futura executará a Definition of Ready e a matriz de aceite de `docs/40`, primeiro apenas com o worker fake contratual local. Escopo, contrato e critérios estão em [Retry automático local com orçamento e backoff](../40-runtime-automatic-retry.md). Esta ADR sucede prospectivamente apenas a conclusão de `docs/39` seção 4.4 (“retry automático permanece proibido mesmo com reconciliação completa”) para o caso decidido abaixo; a ADR-0029/`docs/39` permanecem integralmente vigentes quanto a protocolo v2, reconciliação e limite de efeitos.

## Contexto

A ADR-0028 instituiu a nova tentativa **explícita e singular** após `interrupted`
(sessão v3 em cadeia, duas confirmações literais do operador, mesmo
`request_sha256`), e a ADR-0029 acrescentou a identidade durable de efeitos do
worker (protocolo v2 opt-in, sessão v4, journal cooperativo e reconciliação
obrigatória no início do retry). Com reconciliação completa sob o fake
contratual, o maquinário para uma nova tentativa sem repetir efeitos
`completed` existe — mas `docs/39` seção 9 fixou que um retry automático ainda
exigiria decisão própria de orçamento/backoff e prova por worker real auditado,
e nada disso estava decidido. Na prática, cada nova tentativa continua exigindo
uma presença humana completa por elo da cadeia, mesmo quando a reconciliação já
provou que nenhum efeito anterior se repetirá.

Não há daemon, supervisor nem fila de retry no estado atual (`docs/38` seção 2),
e término de processo nunca é inferido por PID, timestamp ou lock residual
(ADR-0024/ADR-0027). Qualquer desenho de “automático” que ignore essas duas
restrições inventariam uma arquitetura que o repositório não tem.

## Decisão

Adotar, como desenho da próxima evolução de GUB-005, um retry automático
**local, opt-in por perfil v2, com orçamento e backoff derivados da cadeia
persistida e portão de reconciliação fail-closed**, desenhado em `docs/40`. Esta
ADR decide a política; a implementação é uma frente posterior e não está
autorizada por esta decisão isolada.

1. **“Automático” é a decisão, não um processo de fundo.** A criação da nova
   tentativa dispensa nova declaração do operador por elo porque elegibilidade,
   orçamento e vencimento são derivados dos registros persistidos — mas só
   acontece quando o control plane local é invocado. Nenhum daemon, scheduler de
   fundo, lease, heartbeat, reconnect ou resume é introduzido ou pressuposto
   (GUB-016 continua frente separada).
2. **Somente cadeias v2 com worker contratual.** Tentativa automática exige
   cadeia válida (ADR-0028/0029), perfil com `protocol_version: 2` aprovado,
   mesmo `request_sha256`/`effect_scope`, e ponta `interrupted` com
   `recovered_at`/`recovery_reason` persistidos. Sessões e perfis v1 nunca são
   elegíveis e permanecem byte-idênticos; `runtime run` e o `runtime retry`
   manual não mudam.
3. **Término herdado registrado, efeitos desconhecidos nunca herdados.** A
   única declaração reutilizada é a de término já registrada pelo
   `runtime recover` da ponta `interrupted` — fato auditável sobre aquela
   sessão. Aceitação de efeitos `unknown` nunca é inferida, reusada ou
   dispensada: a operação automática não aceita nem pede a confirmação de
   efeitos desconhecidos (ADR-0028/`docs/38` §5.1 mantidas para o caminho
   manual).
4. **Orçamento opt-in com teto rígido, contado da cadeia.** Sem bloco de política
   no perfil, não há automático. Com o bloco, `max_automatic_attempts` é inteiro
   em [1, 3] (padrão 2); qualquer valor fora disso, campo desconhecido ou bloco
   malformado invalida a política e torna o dispatch inelegível (fail-closed).
   A contagem deriva das sessões automáticas já persistidas na cadeia, relida sob
   o lock de execução: sem arquivo-contador, sem reset por tentativas manuais
   interpostas, sem reembolso por desfecho. Esgotado o orçamento, resta o retry
   manual — que o orçamento automático jamais limita.
5. **Backoff determinístico e teto-temporal fixos.** O atraso da *k*-ésima
   tentativa automática é `min(900s, 30s × 2^(k−1))` sobre o `recovered_at` da
   ponta, sem jitter e sem parâmetros por perfil nesta fatia. Antes do
   vencimento, a invocação apenas informa, sem escrita, probe, lock de execução
   ou host. Relógio decide somente “devido/não devido” — nunca prova término
   nem efeito — e a implementação futura deve usar relógio injetável em teste.
6. **Portão `unknown` sem afrouxamento.** Valem integralmente as regras da
   ADR-0029 dentro da tentativa automática (reconciliação obrigatória antes de
   efeitos, parser estrito, fence, `effect_attestation`). Com `unknown = 0`, a
   tentativa prossegue como retry v2 normal. Com qualquer `unknown`, ela termina
   em `protocol_error` **antes de qualquer efeito aceito**, com resumo persistido
   e atestado `none`; por ser terminal conhecido não `interrupted`, a sessão não
   é retryável por nenhuma via (ADR-0028) e nenhum estado “bloqueado” novo é
   persistido — a inelegibilidade deriva dos registros. Esta substituição é
   prospectiva e estreita: levanta a proibição de `docs/39` §4.4 apenas para o
   caso `unknown = 0` sob orçamento/backoff decididos aqui, e apenas como
   desenho até a implementação provar A1–A12 sobre o fake.
7. **Singularidade e replay herdados.** No máximo uma tentativa automática nova
   por ponta; repetir a invocação sobre a mesma ponta é replay da tentativa já
   criada, sem probe/spawn/evento duplicado. Locks residuais, ledger inválido,
   fingerprint ou política divergentes e probe indisponível abortam antes do
   host, sem remoção de locks e sem alteração da tarefa — a mesma espinha
   fail-closed da ADR-0028, acrescida apenas dos passos derivados de orçamento e
   vencimento.
8. **Auditoria de origem derivável, sem reinterpretar o passado.** Tentativas
   automáticas são retries v4 normais em forma, namespace `runtime:v4:*`,
   comparação estrita e reparo; apenas a marcação de origem automática
   (proposta como campo metadata-only consistente entre sessão e payloads,
   presente somente nelas) é nova, com a forma exata fixada pela implementação
   sob vetores fixos e sem nunca ser exigida de registros existentes. Respostas
   “não devido” e “esgotado” não appendam eventos.

Nenhuma mudança de Task Envelope, transições do scheduler, wire v2, perfis de
sandbox, grants, credenciais, rede ou autoridade está decidida nesta ADR. A
promoção de `gubern.runtime.v2` a obrigatório, a prova por worker real auditado
e qualquer daemon/reconnect continuam decisões posteriores próprias.

## Consequências

- Um operador poderá, após um único `runtime recover` bem-sucedido sobre uma
  cadeia v2, deixar o control plane criar as tentativas seguintes dentro do
  orçamento e do backoff do perfil — sem repetir declarações por elo, mas também
  sem nenhum processo autônomo: cada criação continua acontecendo numa invocação
  local explícita, auditável e limitada.
- A garantia de efeitos não aumenta em nada: continua valendo exatamente o que a
  ADR-0029 prova com o fake contratual. O que muda é apenas quem decide criar a
  tentativa quando a reconciliação já demonstrou `unknown = 0` em sessão — e,
  quando demonstra `unknown > 0`, o automático é o primeiro a parar.
- GUB-005 permanece parcial: implementação, prova por worker real auditado,
  promoção do protocolo v2 a obrigatório, reconnect/resume (GUB-016), provider
  worker (GUB-008) e gateway autenticado (GUB-013) continuam pendentes e exigem
  frentes próprias.
- O custo principal passa a ser de relógio e política: toda invocação automática
  precisa reler cadeia, contagem, política e vencimento sob lock, e qualquer
  divergência vira falha fechada — aceitável no modelo local, inaceitável se um
  dia for lido como “o relógio autorizou”.

## Alternativas consideradas

1. **Daemon/supervisor que despacha sozinho ao vencer o backoff:** rejeitada
   nesta fatia. Não existe daemon no repositório; criá-lo é a decisão de
   GUB-016 (leases, heartbeats, supervisão), não um detalhe de retry. O desenho
   deixa o vencimento observável por invocação para que um futuro supervisor,
   se existir, o respeite sem redesenhar orçamento nem portão.
2. **Aceitar automaticamente também o caso `unknown` (com orçamento):**
   rejeitada. Seria exatamente a transferência silenciosa da aceitação de
   efeitos desconhecidos que a ADR-0028 reservou ao operador, por tentativa.
   O automático pode gastar uma tentativa para descobrir `unknown` em sessão,
   mas não pode executá-lo nem contorná-lo.
3. **Inferir término por PID/idade do lock/timestamp para dispensar o
   `recover` prévio:** rejeitada (ADR-0024/ADR-0027). Sem `interrupted`
   persistido por declaração humana, não há ponta elegível — ponto final.
4. **Orçamento apenas contido no perfil, sem teto do contrato:** rejeitada.
   Um perfil adulterado ou malformado poderia autorizar tentativas ilimitadas.
   O teto [1, 3] com falha fechada fora dele mantém o erro de configuração do
   lado seguro e auditável.
5. **Backoff com jitter aleatório ou configurável por perfil:** rejeitado nesta
   fatia. Sem daemon e sem evidência de worker real, aleatoriedade só
   destruiria reprodutibilidade de replay/teste; parâmetros fixos e pequenos
   provam o mecanismo antes de justificarem uma superfície de política maior.
6. **Incluir sessões/perfis v1 com reconciliação “best effort”:** rejeitada. O
   wire v1 não carrega reconciliação nem `effect_key`; qualquer automático sobre
   v1 repetiria efeitos sem portão algum. v1 continua somente manual.
7. **Reusar as flags do retry manual na operação automática:** rejeitada. Pedir
   `--confirm-unknown-effects yes` a um comando “automático” ou reintroduz o
   humano por elo (anula a fatia) ou normaliza aceitar `unknown` (viola o item
   6). A ausência das duas flags é parte do contrato.
8. **Arquivo-contador persistido para orçamento/vencimento:** rejeitado, pelo
   mesmo motivo da ADR-0028: uma segunda autoridade divergente da cadeia de
   sessões. Contagem e vencimento derivam dos registros sob o lock de execução.
9. **Adiar qualquer desenho até existir worker real:** rejeitada como desenho,
   aceita como limite de alegação (mesma postura da ADR-0029). O orçamento, o
   backoff e o portão fecham agora sobre o fake contratual; nenhuma habilitação
   em perfil real será alegada sem a auditoria de worker real de `docs/39` §9.

## Referências

- [Retry automático local com orçamento e backoff](../40-runtime-automatic-retry.md)
- [Identidade durable de efeitos do worker](../39-worker-effect-identity.md)
- [Nova tentativa local após `interrupted`](../38-runtime-retry-after-interrupted.md)
- [Recuperação durable de dispatch local](../37-durable-local-dispatch-recovery.md)
- [Protocolo Runtime Adapter local](../22-runtime-adapter-protocol.md)
- [ADR-0011 — Protocolo NDJSON de Runtime Adapter local](ADR-0011-runtime-adapter-protocol.md)
- [ADR-0022 — Persistência durável de arquivos locais](ADR-0022-durable-local-file-entries.md)
- [ADR-0024 — Reconciliação local assistida e retenção](ADR-0024-read-only-recovery-and-retention.md)
- [ADR-0025 — Idempotência de transições locais de tarefas](ADR-0025-local-task-transition-idempotency.md)
- [ADR-0027 — Recuperação durable de dispatch local após reinício](ADR-0027-durable-local-dispatch-recovery.md)
- [ADR-0028 — Nova tentativa explícita após `interrupted`](ADR-0028-runtime-retry-after-interrupted.md)
- [ADR-0029 — Identidade durable de efeitos do worker](ADR-0029-worker-effect-identity.md)
