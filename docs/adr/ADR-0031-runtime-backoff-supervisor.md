# ADR-0031 — Supervisor local de vencimento de backoff (desenho)

- **Status:** Accepted
- **Date:** 2026-12-15
- **Owners:** GUBERN Core
- **Implementation:** Desenho fechado na Frente 13/13; nenhuma implementação executada nesta frente — esta ADR isolada não autoriza código, processo de fundo ou serviço. Escopo, contrato e critérios estão em [Supervisor local de vencimento de backoff](../41-runtime-backoff-supervisor.md). A ADR-0030/`docs/40` (orçamento, backoff e portão do retry automático, já implementados sobre o fake contratual) permanecem integralmente vigentes e intocados por esta decisão.

## Contexto

A ADR-0030 instituiu o retry automático local opt-in para perfis v2
(orçamento [1, 3] derivado da cadeia, backoff determinístico sem jitter,
portão fail-closed de efeitos `unknown`), implementado na Frente 11/13 e
integrado à `main` pelo merge da PR #36 (Frente 12/13). Naquele desenho,
“automático” foi deliberadamente a **decisão**, não um processo de fundo:
a tentativa só nasce quando o operador invoca `runtime auto-retry`, e a
ADR-0030 rejeitou explicitamente nesta fatia um daemon/supervisor que
despachasse sozinho ao vencer o backoff, deixando registrado que um
futuro supervisor, se existisse, deveria respeitá-la sem redesenhar
orçamento nem portão (`docs/40` seção 10).

O custo dessa fronteira é operacional: ninguém observa o vencimento entre
invocações. Uma ponta `interrupted` cujo backoff venceu às 03:00 só ganha
a tentativa seguinte quando um humano lembrar de invocar o comando —
embora elegibilidade, orçamento e “devido” sejam todos deriváveis dos
registros persistidos, sem nenhuma declaração nova do operador.

Ao mesmo tempo, as restrições que motivaram a rejeição original continuam
valendo integralmente: não existe daemon no repositório, término de
processo nunca é inferido por PID, timestamp ou lock residual
(ADR-0024/ADR-0027), aceitação de efeitos `unknown` é sempre do operador
por tentativa (ADR-0028), e nenhuma garantia de efeitos cresce além do
worker fake contratual (ADR-0029/`docs/39`). Um desenho de supervisor que
ignore qualquer uma dessas restrições inventaria uma autoridade que o
repositório não tem.

## Decisão

Adotar, como desenho da evolução seguinte de GUB-005, um supervisor local
**observador-disparador**: um processo de fundo, iniciado e parado
explicitamente pelo operador, restrito a um único estado local, que
observa pontas elegíveis e, somente quando o backoff derivado vencer,
dispara a criação pelo mesmo caminho já implementado de
`runtime auto-retry` — desenhado em `docs/41`. Esta ADR decide o desenho;
a implementação é uma frente posterior e não está autorizada por esta
decisão isolada.

1. **Supervisor dispara; só o caminho existente decide.** Elegibilidade
   (cadeia válida, perfil v2 aprovado com o mesmo request, ponta
   `interrupted` pós-`recover`, política válida, orçamento restante),
   vencimento, reconciliação e portão `unknown` são re-derivados e
   revalidados, sob o lock de execução, pela mesma rotina da invocação
   manual. O tick nunca cria nada que uma invocação manual naquele
   instante não criaria, e nunca mantém lógica própria de criação.
2. **Nenhuma autoridade nova.** Sem bloco `automatic_retry` válido no
   perfil, não há candidatura; o teto [1, 3] (padrão 2), a contagem
   derivada sem arquivo-contador, o backoff `min(900s, 30s × 2^(k−1))`
   sem jitter e o portão `unknown` fail-closed são exatamente os da
   ADR-0030. Nenhum grant, credencial, RBAC, Task Envelope, rede, egress
   ou permissão de agente é criado ou alterado.
3. **Término continua declaração humana registrada.** O supervisor não
   executa `recover`, não infere morte por PID/idade de lock/timestamp,
   não remove locks e não sinaliza processos de worker. A única declaração
   herdada continua sendo a do `runtime recover` da ponta.
4. **Ciclo de vida explícito e instância única.** O supervisor nasce de
   comando explícito do operador, sem auto-start em boot/login e sem
   serviço de sistema nesta fatia, com os privilégios da sessão do
   operador. Um lock de vida do próprio processo garante no máximo uma
   instância por diretório de estado (segunda instância falha fechada);
   parada graciosa é observada entre ticks/criações e nunca é repassada a
   workers; crash do supervisor não altera tarefa, sessão, ledger ou
   locks, e um restart re-deriva tudo dos registros persistidos.
5. **Tick é leitura; escrita só pela delegação.** Ticks sem disparo não
   appendam ao Event Ledger nem criam sessão, probe ou host. A única
   escrita possível é a tentativa automática criada pelo caminho delegado,
   com a marcação de origem existente. O supervisor mantém apenas um log
   local metadata-only dos desfechos observados — nunca lido como
   autoridade por decisão alguma.
6. **Singularidade herdada sob concorrência.** Invocação manual do
   operador e tick devido sobre a mesma ponta resolvem-se pelo lock de
   execução e pelo replay por ponta já provados: no máximo uma tentativa
   automática por ponta, venha de onde vier o disparo. O supervisor
   despacha sincronicamente e em sequência — sem paralelismo por tick,
   sem fila persistida e sem cursor-autoridade.
7. **Concorrência de falhas é fail-closed nos dois sentidos.** Estado
   globalmente inválido faz o tick inteiro não disparar; inelegibilidade
   isolada de um dispatch não bloqueia a observação dos demais. Relógio
   anterior a `recovered_at` é simplesmente “não devido”. Reobservação só
   no tick seguinte — nunca insistência mais forte.

Nenhuma mudança de Task Envelope, transições do scheduler, wire v2,
perfis de sandbox, orçamento/backoff/portão da ADR-0030, grants,
credenciais, rede ou autoridade está decidida nesta ADR. A implementação
do supervisor, a prova por worker real auditado, a promoção do protocolo
v2 a obrigatório e qualquer reconnect/resume (GUB-016) continuam decisões
posteriores próprias.

## Consequências

- Um operador poderá iniciar o supervisor uma única vez e deixar que
  vencimentos sejam observados e disparados pelo control plane dentro do
  orçamento/backoff/portão já vigentes — sem nenhuma invocação manual por
  elo e sem nenhuma autoridade nova: terminação continua declarada por
  humano no `recover`, e `unknown` continua parando o automático.
- A garantia de efeitos não aumenta em nada: continua valendo exatamente o
  que a ADR-0029 prova com o fake contratual. O que muda é apenas quem
  acorda o control plane quando o vencimento chega — nunca quem decide.
- Um processo de fundo passa a existir no modelo, com custos novos e
  explícitos: unicidade de instância, parada graciosa, log local e o risco
  de um operador esquecer um supervisor parado como se estivesse vivo (ou
  vivo como se estivesse parado) — mitigados por `status` metadata-only e
  pela regra de que morte do supervisor apenas devolve o comportamento
  atual (observação somente sob invocação).
- GUB-005 permanece parcial: implementação do supervisor, prova por worker
  real auditado, promoção do protocolo v2 a obrigatório, reconnect/resume
  (GUB-016), provider worker (GUB-008) e gateway autenticado (GUB-013)
  continuam pendentes e exigem frentes próprias.

## Alternativas consideradas

1. **Supervisor com lógica própria de criação/identidade:** rejeitada.
   Duplicaria a espinha fail-closed do retry automático e criaria uma
   segunda autoridade divergente sobre elegibilidade e efeitos. O desenho
   delega 100% ao núcleo existente.
2. **Fila persistida de “devidos” ou arquivo de agendamento pelo
   supervisor:** rejeitada, pelo mesmo motivo do arquivo-contador da
   ADR-0028/ADR-0030: vencimento e orçamento derivam dos registros a cada
   tick/criação; um cursor persistido seria uma segunda fonte de verdade
   capaz de envelhecer em silêncio.
3. **Cron/serviço de sistema invocando `auto-retry` periodicamente:**
   rejeitada nesta fatia. Daria “fundo” sem ciclo de vida auditável:
   instâncias sobrepostas, nenhum `status`/`stop` do observador e
   auto-start implícito incompatível com o início explícito decidido.
   Persistir serviço, se um dia fizer sentido, é decisão operacional
   própria posterior.
4. **Supervisor que também executa `recover` ao suspeitar de morte:**
   rejeitada (ADR-0024/ADR-0027). Suspeita por PID, idade ou ausência não
   é declaração de término; sem `interrupted` humano persistido não há
   ponta candidata — ponto final.
5. **Supervisor aceitando `unknown` “só desta vez” para não travar a
   cadeia:** rejeitada. Seria exatamente a transferência silenciosa da
   aceitação de efeitos desconhecidos reservada ao operador (ADR-0028). O
   tick dispara a tentativa; o portão existente é quem para nela.
6. **Tick paralelo por dispatch (várias tentativas simultâneas):**
   rejeitada nesta fatia. A criação existente é síncrona sob lock de
   execução; paralelismo inventaria contenção e ordenação novas sem
   evidência de necessidade. Sequencial e determinístico primeiro.
7. **Adiar qualquer desenho até existir worker real:** rejeitada como
   desenho, aceita como limite de alegação (mesma postura da
   ADR-0029/0030). O observador fecha agora sobre o fake contratual;
   nenhuma habilitação em perfil real será alegada sem a auditoria de
   worker real de `docs/39` §9.

## Referências

- [Supervisor local de vencimento de backoff](../41-runtime-backoff-supervisor.md)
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
- [ADR-0030 — Retry automático local com orçamento e backoff](ADR-0030-runtime-automatic-retry.md)
