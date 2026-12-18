# ADR-0051 — Índice incremental do `sync()` de grants duráveis

- **Status:** Aceita
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (Camada 8, C8-00); implementação aprovada pelo operador em 2026-12-17 (Fases 0, 1 e 2 sob gate GUB-012, com desenho próprio da Fase 2 aceito em [ADR-0054](ADR-0054-grants-sync-persisted-checkpoint.md)).
- **Contexto:** completa ADR-0040 (grants duráveis no Event Ledger com aprovação assinada por
  Ed25519, GUB-012/GUB-013 Fatia 2), que registra em Consequências: "O custo do `sync()` cresce
  com o ledger até haver índice incremental." `docs/54` §8 repete o resíduo: "`sync()` relê o
  ledger inteiro (limite de 16 MiB do ledger); índice incremental fica para quando o volume
  pedir." Este ADR especifica e entrega a medição (Fase 0), a leitura incremental da cauda em
  memória com âncora conferida (Fase 1) e o checkpoint persistido verificável (Fase 2 / ADR-0054)
  sem enfraquecer nenhuma verificação que o replay completo faz. Gate **GUB-012**: implementação
  aprovada pelo operador em 2026-12-17.
- **Implementação:** Fases 0, 1 e 2 implementadas em 2026-12-17 com aprovação explícita do operador
  em `src/durable-connector-grants.ts`, desenhada a Fase 2 em
  [ADR-0054](ADR-0054-grants-sync-persisted-checkpoint.md) e provada em
  `test/durable-grants-incremental-sync.test.ts`.

## Contexto

`DurableConnectorGrants` (`src/durable-connector-grants.ts`) reconstrói e mantém o
`ConnectorGrantStore` em memória por replay do Event Ledger, que é a fonte da verdade: emissão e
revogação são gravadas primeiro no ledger e só então aplicadas. Cada decisão de acesso é
precedida de `sync()` — inclusive dentro de `issue()` e `revoke()` — para aplicar revogações
gravadas por outros processos e invalidar os caches registrados (notificação aos consumidores do
gateway).

O `sync()` atual (`syncOnce`) é O(ledger) a cada chamada:

1. `readEventLedger` lê o arquivo inteiro (teto de 16 MiB em `src/event-ledger.ts`), faz o parse
   de todos os registros e reverifica a cadeia de hashes e a integridade de cada registro;
2. confere o prefixo já sincronizado (`#lastSequence`/`#headHash` em memória): ledger mais curto
   ou hash divergente na posição sincronizada é reescrita — erro fechado
   ("Event Ledger divergiu do estado de grants já sincronizado");
3. aplica **só os eventos novos** (`records.slice(#lastSequence)`), verificando assinatura
   Ed25519, `issuance_hash`, workspace e regras do motor de grants por evento — rejeitados são
   contados e lembrados em `#rejections` (memória do processo; reiniciar perde esse histórico,
   comportamento vigente que este desenho não muda).

Chamadas concorrentes no mesmo processo compartilham a leitura em curso (`#syncing`). O custo
dominante não é aplicar eventos novos — é **relê, reparsear e reverificar o histórico inteiro
para descobrir que quase nada mudou**, antes de cada decisão. Com o teto de 16 MiB isso é no
máximo dezenas de milhares de registros, mas é trabalho repetido por decisão, por processo.

Limites honestos do estado atual, sem os quais este desenho não se justifica:

- **O replay completo é também a reverificação completa.** Hoje, um processo novo re-verifica
  assinatura e `issuance_hash` de *todos* os grants históricos ao subir. Qualquer índice que
  pule o histórico troca essa reverificação por confiança em algum artefato derivado — este
  desenho precisa dizer exatamente em quê, e com que âncora de verificação, ou não vale a pena.
- **A âncora disponível é forte.** O hash de cada registro do ledger encadeia o anterior
  (`record_hash` sobre o conteúdo, incluindo o hash do predecessor — a verificação em
  `validateAndVerifyRecords`). O hash do registro de sequência N **compromete-se com todo o
  prefixo** até N: conferir o registro N confere, por construção, a história inteira antes dele.
  É essa propriedade que torna um checkpoint verificável possível sem reler o prefixo.
- **O ledger é append-only e nunca reescrito legitimamente.** Desencurtar, trocar um byte do
  meio ou truncar a cauda são exatamente as adulterações que o replay completo detecta hoje; o
  caminho incremental tem de detectá-las pelo menos tão bem, não "na maioria dos casos".
- **Estado derivado persistido é estado confiável a mais.** Um checkpoint/snapshot em disco pode
  ser adulterado por quem escreve no estado — o mesmo adversário que o replay completo enfrenta
  ao ler um ledger forjado. Por isso (§3) o artefato derivado nunca é fonte da verdade: é cache
  com âncora no ledger, descartável e reconstruível pelo replay completo.

## Decisão

### 1. Escopo — acelerar a descoberta do que mudou, nada mais muda

O índice incremental muda **como** o `sync()` encontra os eventos novos; não muda o que conta
como evento válido. Permanecem intocados: a ordem total do ledger, a verificação de assinatura
Ed25519 e de `issuance_hash` de todo evento **novo** aplicado, as regras do motor de
`connector-grants`, as recusas do replay (rejeitados contados, nunca aplicados silenciosamente),
a notificação de invalidação aos consumidores, o compartilhamento de chamadas concorrentes no
mesmo processo e o teto de 16 MiB como limite do ledger (um ledger acima do teto continua
recusado no caminho completo; no incremental, a cauda acima do checkpoint também é limitada —
§4).

### 2. Fase 1 — leitura incremental em memória, sem estado persistido novo

Dentro de um processo, o `sync()` já sabe `#lastSequence` e `#headHash`. A Fase 1 acrescenta o
**offset em bytes** do fim do prefixo já verificado e passa a ler só a cauda:

1. Abrir o arquivo do ledger uma vez (handle mantido ou reaberto a cada `sync()` — escolha da
   implementação, §8) e conferir o `stat`: tamanho menor que o offset, ou identidade do arquivo
   (device/inode) diferente da memorizada ⇒ o prefixo mudou por fora — cair para o replay
   completo, que recusa divergência como hoje.
2. Ler a partir do offset. Se não há bytes novos, o `sync()` termina sem parse nem verificação
   de cadeia — o caso comum (decidir sem nada novo gravado) deixa de ser O(ledger).
3. Com bytes novos: parsear os registros completos da cauda, reverificar a cadeia **a partir do
   registro âncora** (o último já sincronizado: sequência e `record_hash` conferidos) e aplicar
   os eventos de grant como hoje. Registro parcial na EOF (escritor no meio de um append
   concorrente) não é erro novo nem sucesso silencioso: replica-se a semântica que o replay
   completo já tem para esse caso, pinada por teste antes de codar (§8) — nunca aplicar metade
   de um registro.
4. Qualquer divergência — âncora não confere, sequência salta, cauda não verifica — é o erro
   fechado vigente ("divergiu"), nunca um replay parcial aplicado.

A Fase 1 **não cria estado persistido novo** e não pede confiança nova: o cursor (offset,
sequência, hash) vive só em memória do processo que já verificou o prefixo. Processo novo
continua pagando o replay completo na primeira sincronização — a Fase 1 acelera as decisões
seguintes do mesmo processo, que é onde o custo se repete.

### 3. Fase 2 — checkpoint persistido com âncora verificável (exige desenho próprio)

Para o processo novo não reler o histórico, seria preciso persistir, além do cursor, o **estado
derivado** do replay (os registros de grants já aplicados). Este ADR **não** aprova esse desenho
fechado; registra os requisitos que ele terá de satisfazer numa decisão própria:

- O checkpoint é cache descartável, gravado atomicamente (`local-records`/`durable-fs`) **depois**
  de um replay completo bem-sucedido, contendo no mínimo: sequência e `record_hash` do último
  registro sincronizado, offset em bytes correspondente, e um hash canônico do estado derivado
  persistido.
- Ao carregar, o processo **reconcere o checkpoint com o ledger** antes de confiar nele: ler o
  registro na posição do checkpoint e conferir sequência + `record_hash` (a âncora compromete o
  prefixo inteiro, §Contexto) e recomputar o hash canônico do estado derivado. Âncora ou hash
  divergente ⇒ descartar o checkpoint e fazer o replay completo — nunca "reparar" o checkpoint
  em silêncio, nunca aplicar a cauda sobre um estado derivado não conferido.
- O checkpoint nunca avança além do que foi aplicado e notificado: crash entre aplicar a cauda e
  gravar o checkpoint só faz o próximo processo recomeçar do checkpoint anterior **cuja âncora
  ainda confere**; se o ledger foi reescrito nesse meio-tempo, a âncora denuncia.
- Escritores concorrentes do checkpoint: escrita atômica por construção (rename sobre o anterior);
  um checkpoint mais antigo que o ledger é apenas um ponto de partida mais atrás — o replay
  incremental a partir dele continua correto, só que menos curto.

### 4. Determinismo e limites preservados

- A cauda lida incrementalmente tem o mesmo teto de leitura do caminho completo na prática: se
  a cauda após o checkpoint exceder o limite configurável de leitura incremental (a definir na
  implementação, com o mesmo espírito do teto de 16 MiB), cai-se para o replay completo — que
  recusa ledger acima do teto como hoje. Nenhum caminho novo aumenta o teto vigente.
- Rejeições da cauda se comportam como hoje (contadas, com o motivo, sem aplicar). Rejeições do
  histórico anterior ao checkpoint **não** são re-derivadas no caminho incremental de processo
  novo — limitação já existente hoje (o histórico de rejeições é só da memória do processo) e
  assim declarada, não uma regressão nova.
- Expiração e estado temporal dos grants continuam avaliados na decisão (o motor já separa
  estado persistido de avaliação no instante): snapshot algum congela "válido agora".

## Recuperação

| Situação | Comportamento proposto |
|---|---|
| Crash entre replay e gravação do checkpoint (Fase 2) | Checkpoint anterior continua âncora válida ou denuncia divergência; nunca estado pela metade |
| Checkpoint adulterado/corrompido | Hash canônico ou âncora não confere ⇒ descartar e replay completo (fail-closed por descarte, não por confiança) |
| Ledger reescrito/truncado sob um checkpoint | Âncora (sequência+hash na posição) diverge ⇒ erro fechado vigente; checkpoint não ressuscita prefixo morto |
| Dois processos, checkpoints de instantes diferentes | Vale o de âncora mais recente que conferir; o outro é só um ponto de partida mais atrás |
| Cauda com registro parcial (append concorrente) | Semântica do replay atual, pinada por teste (§8); nunca aplicar registro pela metade |

## Rollout em fases

- **Fase 0 — evidência (executada em 2026-12-17, Node.js v24.24.0):** medições sobre o
  `sync()` completo antes da implementação (5 grants assinados + eventos encadeados até perto do
  teto de 16 MiB):
  - 100 eventos (0,06 MiB): abertura fria `5,76 ms`, `sync()` no-op mediana `3,33 ms` (p95 `4,50 ms`)
  - 1.000 eventos (0,52 MiB): abertura fria `31,61 ms`, `sync()` no-op mediana `25,75 ms` (p95 `32,39 ms`)
  - 5.000 eventos (2,57 MiB): abertura fria `145,78 ms`, `sync()` no-op mediana `126,52 ms` (p95 `167,42 ms`)
  - 15.000 eventos (7,71 MiB): abertura fria `371,79 ms`, `sync()` no-op mediana `409,65 ms` (p95 `787,67 ms`)
  - 30.000 eventos (15,43 MiB): abertura fria **`1.082,02 ms`**, `sync()` no-op mediana **`796,12 ms`** (p95 **`1.166,13 ms`**)
  Os números confirmam que a releitura integral domina a latência por decisão e justificam as
  Fases 1 e 2.
- **Fase 1 — cauda em memória (implementada em 2026-12-17):** cursor em memória com offset da
  âncora + verificação da linha âncora a cada `sync()` + leitura apenas da cauda nova com
  validação estrutural/canônica/cadeia/EOF idêntica ao replay completo. Medição pós-implementação
  em 30.000 eventos (15,43 MiB): `sync()` no-op caiu de `796,12 ms` para **`0,35 ms`** mediana
  (`0,78 ms` p95).
- **Fase 2 — checkpoint persistido (desenhada em [ADR-0054](ADR-0054-grants-sync-persisted-checkpoint.md)
  e implementada em 2026-12-17):** checkpoint descartável `<estado>/grants/sync-checkpoint.json`
  (`0600`) com âncora conferida no ledger, `registry_fingerprint`, `state_sha256` canônico e
  re-verificação Ed25519 por grant antes da aceitação. Medição pós-implementação em 30.000
  eventos: abertura fria caiu de `1.082,02 ms` para **`8,13 ms`**.

## Questões abertas

1. **Handle mantido vs. reaberto a cada `sync()`:** manter o arquivo aberto simplifica o offset,
   mas um handle sobre um arquivo substituído (rotação externa) lia o inode errado — a
   conferência de identidade por `stat` no caminho §2.1 cobre, ou o custo de reabrir é o preço
   honesto? A suíte existente de adulteração decide.
2. **Sinal de "nada mudou" sem ler nada:** `stat` (tamanho/identidade) basta para pular a
   leitura, ou é preciso reler a âncora a cada `sync()` para denunciar reescrita de mesmo
   tamanho? Relê-la é um registro, não o ledger — mas muda o custo do caso comum.
3. **Registro parcial na EOF:** qual é exatamente a semântica vigente do replay completo quando
   outro processo está no meio de um append? O caminho incremental a replica, mas a resposta
   precisa ser pinada por teste antes de qualquer implementação — é comportamento observável,
   não detalhe.
4. **Reverificação periódica do histórico (Fase 2):** um checkpoint âncora-testeado dispensa
   re-verificar assinaturas históricas para sempre, confiando na âncora de hash? ADR próprio da
   Fase 2 precisa responder com o modelo de adversário explícito (quem escreve no estado já
   forja ledger inteiro hoje, mas esbarra nas assinaturas de emissão ao aplicar).

## Consequências

- Se aceito e implementado por fases, decidir acesso deixa de custar uma releitura integral do
  ledger por chamada: o caso comum (nada novo, ou só cauda curta) vira leitura da cauda a partir
  de uma âncora verificada, e a detecção de reescrita continua apoiada no encadeamento de hashes
  — a mesma propriedade que o replay completo já usa para denunciar divergência de prefixo.
- A Fase 1 não introduz superfície nem confiança novas: é o mesmo cursor que `syncOnce` já
  mantém, estendido com o offset. A Fase 2, se um dia aprovada, é a única que persiste estado
  derivado — e por isso exige desenho e aprovação próprios, com descarte-e-replay-completo como
  resposta a qualquer divergência.
- Nada muda com o aceite: a implementação segue adiada para sessão supervisionada futura, e
  `sync()` continua relendo o ledger inteiro, com o custo
  registrado em ADR-0040 e `docs/54` §8 como limite conhecido e aceito.

## Alternativas consideradas

- **Confiar em `mtime`/tamanho como "nada mudou":** rejeitada. Tamanho igual não implica conteúdo
  igual (reescrita de mesmo tamanho), e `mtime` é relógio de quem escreve — a âncora de hash é a
  verificação honesta e custa um registro, não o ledger.
- **Índice em banco embutido (SQLite e congêneres):** rejeitada por escopo. Dependência nova,
  formato binário opaco e uma segunda fonte de verdade para reconciliar — compra velocidade com
  superfície que o problema (teto de 16 MiB) não justifica.
- **Checkpoint que dispensa conferir a âncora no ledger:** rejeitada. Seria passar a confiar no
  arquivo derivado em vez do ledger que é a fonte da verdade; adulterar o checkpoint viraria um
  caminho de forja que o replay completo não tem.
- **Snapshot que re-verifica todas as assinaturas a cada carga:** rejeitada como desenho da Fase
  2 — é o replay completo com nome novo. A questão real (questão aberta 4) é quais verificações
  a âncora de hash dispensa legitimamente, e isso se decide com evidência, não por pressa.

## Fora de escopo

- Qualquer código `src/` nesta frente e, até aprovação própria, as Fases 1 e 2 — grants duráveis
  e sua superfície são gate GUB-012.
- Aumentar o teto de 16 MiB do ledger, compactação/rotação do ledger e qualquer mudança na
  semântica de aplicação, rejeição ou invalidação de grants.
- Endurecimento da taxonomia de erro de grants duráveis (resíduos `[ABERTA]` registrados sob
  gate próprio, Frentes 132–137-AUTO) e qualquer mudança no cofre, no gateway de autorização ou
  na integração CLI/vault (GUB-013).

## Documentos afetados

- `docs/adr/ADR-0040-durable-grants-approver-proof.md`: ponteiro para este ADR na consequência
  do custo do `sync()` (a decisão de ADR-0040 não muda).
- `docs/54-durable-grants-and-vault.md`: ponteiro na §8 (limites e próximas fatias) para este
  desenho, condicionado à evidência da Fase 0.
- `src/durable-connector-grants.ts`, `test/durable-grants-incremental-sync.test.ts` e
  `docs/adr/ADR-0054-grants-sync-persisted-checkpoint.md`: Fases 0, 1 e 2 entregues (implementação
  aprovada pelo operador em 2026-12-17, gate GUB-012).
- `docs/adr/README.md` e `scripts/validate-blueprint.sh`: índice e lista de arquivos esperados
  deste ADR, nesta frente.
