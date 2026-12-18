# ADR-0049 — Transação entre registros locais

- **Status:** Aceita
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (Camada 8, C8-00).
- **Contexto:** completa ADR-0009, ADR-0022 e ADR-0025 (`docs/20` §Persistência: "cada escrita é
  atômica isoladamente, mas ainda não existe transação ACID entre eles"). Hoje cada registro local
  (arquivo de plano, Event Ledger, reservas, atribuições, revisões) é gravado com escrita atômica
  isolada — temporário + `fsync` + rename + `fsync` de diretório (ADR-0022) — sob locks por
  recurso, mas nenhuma escrita coordena dois recursos: um encerramento abrupto entre a gravação de
  um e a do outro deixa o estado local divergente. Este ADR desenha — sem implementar — uma
  transação local com journal de intenção write-ahead para o par canônico (plano + ledger), sem
  tocar autorização, sem abranger efeitos externos e explicitando onde o desenho para.
- **Implementação:** autorizada pelo operador para a Camada 8 (C8-01 a C8-06), restrita ao par
  plano+ledger local desenhado aqui, sem efeitos externos. O comportamento vigente (ADR-0025)
  permanece em vigor até cada fatia entrar.

## Contexto

O par canônico é a transição de tarefa: arquivo `.gubern/plans/<task-id>.json` + evento no Event
Ledger. A ADR-0025 já mitiga a janela mais comum: a transição grava `updated_at` e o metadado
estrito `last_transition` no próprio plano e repetir o comando com a tarefa já no estado alvo é
replay idempotente que deduplica ou preenche o evento ausente usando a mesma idempotency key. A
própria ADR-0025 registra as alternativas adiadas — "outbox local de eventos pendentes" e "transação
única plano+ledger" — como fora do escopo daquela fatia.

Limites honestos do estado atual, sem os quais este desenho não se justifica:

- A convergência por replay (ADR-0025) depende de o operador **repetir o mesmo comando**; nada,
  por si só, detecta a divergência na próxima escrita de outro caminho.
- O diagnóstico de coerência (`gubern coherence`, Frente 102) **expõe** divergência em somente
  leitura, mas não repara: reparar segue manual, sem procedimento determinístico definido.
- A janela existe em princípio em toda escritora que grava em dois ou mais registros locais em
  sequência; cada par tem hoje mitigação própria (replay, revalidação no replay do ledger,
  diagnóstico), nenhuma coordenação comum nem semântica de crash definida.
- Não há "antes/depois" persistido da operação: sem intenção registrada antes dos efeitos, uma
  recuperação posterior não distingue "crash antes de aplicar" de "crash depois de aplicar" senão
  por inferência sobre o estado atual — inferência que falha quando um terceiro escritor tocou o
  recurso no meio.

## Decisão

### 1. Escopo da primeira fatia — um par, a fronteira antes de qualquer efeito externo

- A transação proposta cobre **somente** a transição de tarefa (plano + evento no ledger), porque
  é o par documentado (`docs/20`, ADR-0025) e o de forma mais estreita: uma transição real muda
  apenas `status`, `updated_at` e `last_transition` no plano — o restante do envelope é intocado,
  o que torna "antes/depois" enumerável (§3).
- Cada par adicional (reserva de rota + ledger, atribuição + ledger, registro de revisão + ledger,
  etc.) exige fatia própria com evidência própria de lacuna; nenhum é autorizado por este ADR.
- A fronteira da transação termina **antes** de qualquer efeito externo: despacho, provider,
  worker e runtime não entram. Recuperar dispatch continua sendo o desenho de docs/37/ADR-0027,
  complementar e não substituído.

### 2. Journal de intenção — um arquivo por transação, write-ahead, mínimo

- Antes de aplicar qualquer efeito, a escritora grava duravelmente um registro de intenção em
  `.gubern/transactions/<tx-id>.json` (`0600`, escrita atômica durável da ADR-0022: temporário +
  `fsync` + rename + `fsync` de diretório), com esquema fechado v1:
  `tx_id`, `kind` (`task_transition`), `task_id`, `workspace_id`, `from`, `to`, `at`,
  `idempotency_key`, `before_hash`, `after_hash`, `state`
  (`prepared` → `committed` | `aborted` | `quarantined`), `created_at`.
- `before_hash`/`after_hash` são hashes do conteúdo canônico do arquivo de plano antes e depois
  da transição. O journal **não** copia objetivo, critérios de aceite ou contexto — mesmo
  princípio metadata-only do ledger (ADR-0025); ele guarda só ids, pares de estado, timestamps
  e hashes. A "imagem depois" completa não é persistida no journal: ela é re-derivável de forma
  determinística aplicando `from → to` + `at`/`last_transition` sobre o plano em `before_hash`
  (§4), exatamente porque a transição só muda esses campos.
- `tx_id` é derivado deterministamente de `(kind, task_id, from, to, at, idempotency_key)` —
  a mesma base da idempotency key vigente (ADR-0025). O mesmo `tx_id` com payload divergente
  (hashes ou par de estados diferentes) é **conflito fail-closed**: recusa auditável, nenhum
  efeito aplicado, journal preservado para inspeção.

### 3. Protocolo ordenado — validar puro, travar em ordem fixa, intenção antes de efeito

1. **Validação pura** (leituras e checagens, sem preparar estado nem tocar disco) — mesmo
   princípio das recusas de segunda ordem (C5-2): recusa pura não deixa intenção nem lock órfão.
2. **Aquisição de locks em ordem global fixa** (locks por recurso existentes são reutilizados):
   lock da tarefa antes do lock do ledger, sempre; nunca a ordem inversa em nenhum caminho.
3. **Revalidação sob os locks** (o estado lido no passo 1 pode ter mudado).
4. **Intenção durável**: gravar o journal em `prepared` (§2) e sincronizar arquivo + diretório
   antes de qualquer efeito. Daqui em diante a operação é recuperável deterministicamente (§4).
5. **Efeito 1 — plano**: rename atômico do plano com `status`/`updated_at`/`last_transition`,
   `fsync` de arquivo e de diretório (ADR-0022).
6. **Efeito 2 — ledger**: append do evento com a mesma idempotency key, deduplicado pelo ledger
   como hoje; `fsync` conforme ADR-0022.
7. **Commit durável**: regravamentos do journal com `state: committed` (atomicamente, como o
   passo 4). **Sucesso só é reportado após este passo.**
8. Liberação dos locks em ordem inversa.

Nenhum passo aplica efeito antes de o passo anterior estar durável: é write-ahead à moda local,
sem prometer atomicidade instantânea entre arquivos (§6).

### 4. Recuperação determinística — roll-forward, abort ou quarentena, nunca invenção

Na abertura de qualquer escritora sobre os mesmos recursos (antes da própria validação) e na
inspeção somente leitura (que apenas **lista** pendências, sem reparar), intenções `prepared`
são reconciliadas assim, nesta ordem — todas as conferências são sobre hashes e estados
persistidos, nunca sobre relógio isolado:

| Situação encontrada | Ação proposta |
|---|---|
| Crash antes da intenção durável | Nada a recuperar: nenhum efeito foi aplicado (passo 4 precede todos os efeitos); a operação simplesmente não aconteceu. |
| Plano == `before_hash` e evento ausente no ledger | **Abort**: marcar `aborted`; nenhum estado mudou e nada muda. (Questão aberta §8: abort automático vs. roll-forward neste caso.) |
| Plano == `before_hash` e evento presente e coerente | Aplicar o efeito 1 (re-derivar a imagem depois), conferir `after_hash`, marcar `committed`. |
| Plano == `after_hash` e evento ausente | Anexar o evento (mesma idempotency key), marcar `committed`. |
| Plano == `after_hash` e evento presente e coerente | Marcar `committed` (os dois efeitos já pousaram; faltou só o passo 7). |
| Qualquer outra combinação (plano fora dos dois hashes, evento divergente, journal com hash/schema inválido, transição posterior sobre a mesma tarefa) | **Quarentena fail-closed**: journal marcado `quarantined`, escritas sobre aquela tarefa recusadas com erro estável, pendência visível no diagnóstico. Nenhuma aplicação automática; reparo só por comando explícito futuro (§8), nunca por deleção silenciosa. |

- Roll-forward só roda com os locks livres ou com dono comprovadamente morto, reutilizando os
  protocolos de lock existentes (dono `{pid, token, acquired_at}` e roubo apenas com `ESRCH`
  comprovado + reconferência — Frentes 98, C7-16, C7-17); lock de origem desconhecida ou instável
  é fail-closed como hoje.
- Repetir o comando do operador com a tarefa já no estado alvo (replay da ADR-0025) passa a
  **retomar a reconciliação do journal** em vez de só deduplicar o evento: mesmo `tx_id`, mesmos
  passos idempotentes, nenhum efeito duplicado. Os dois mecanismos convergem para o mesmo ponto.
- Intenção adulterada (hash do journal não confere, campos fora do esquema fechado, ids com
  coerção) nunca é roll-forward: cai em quarentena. Adulterar o journal para forjar um passado
  não pode produzir estado novo.
- **Implementação (C8-03, 2026-12-17):** a tabela acima está implementada para o par
  plano+ledger atrás da API transacional da C8-02 — reconciliação sob os locks
  tarefa→ledger na abertura da escritora transacional e nas recuperações explícitas
  (`recoverTaskTransitionIntent`/`recoverPendingTaskTransitionIntents`), com a linha
  "nada aplicado" resolvida como **abort** (a proposta desta seção, §8 item 1) e a
  última linha como quarentena marcada sem aplicar/desfazer efeito. Journal que nem
  parseia falha fechado na leitura sem marcação inventada; marcá-lo é a C8-04.
- **Implementação (C8-04, 2026-12-17):** journal corrompido/adulterado (JSON ilegível,
  esquema/tx_id divergentes, nome fora do padrão, modo permissivo, symlink, tamanho
  excessivo) é quarentenado sem aplicação, deleção ou reescrita: o arquivo é renomeado
  para `<nome>.json.quarantined` no mesmo diretório preservando os bytes originais
  (link+unlink para arquivo regular, rename para symlink/outro tipo; nunca sobrescreve
  quarentena existente) e a pendência fica visível nomeada em
  `inspectTaskTransitionIntents` (somente leitura) e nos desfechos de recuperação com
  `task_id: null` — campo de arquivo adulterado não é confiável, logo a pendência não é
  atribuída a tarefa nenhuma e bloqueia a escrita transacional com erro estável até o
  reparo humano (§8.4, fora de escopo). A marcação ocorre em
  `quarantineCorruptTaskTransitionIntent(s)`, em `recoverTaskTransitionIntent`/
  `recoverPendingTaskTransitionIntents` (o lote reconcilia os válidos no mesmo passo) e,
  sob os locks, na abertura da escritora transacional. `load`/`list` estritos seguem
  fail-closed como antes.
- **Implementação (C8-05, 2026-12-17):** suíte de caos
  `test/transaction-chaos.test.ts` (8 testes, somente testes — nenhum `src/`
  mudou) fecha os critérios da Fase 1 do §7: crash antes da intenção
  (resíduo `.tmp` ignorado, escrita seguinte converge uma vez), crash
  depois do commit com lock de pid morto (replay puro não toca disco; a
  escrita seguinte rouba o lock morto com ESRCH comprovado), crash
  durante a recuperação e recuperação repetida byte-idempotente nos
  terminais, corrida real entre processos — quatro escritoras na mesma
  transição e três recuperações da mesma intenção produzem um journal
  `committed` e um evento —, falha real no efeito 2 em um processo
  recuperada por outro processo, e paridade de bytes (o caminho válido
  muda só `status`/`updated_at`/`last_transition` do plano, apende uma
  linha prefixo-fiel ao ledger e cria o journal; o replay não muda um
  byte na árvore inteira).

### 5. Retenção e limpeza do journal

- Intenções `committed`/`aborted` só são removíveis depois que ambos os recursos conferirem com
  os hashes registrados **e** decorrida a janela de retenção dos mecanismos de retenção vigentes
  (ADR-0024/`docs/35`); `prepared`/`quarantined` nunca são removidos automaticamente.
- A limpeza, quando implementada, é ela mesma uma escrita auditável (evento no ledger) — apagar
  evidência de transação não pode ser invisível.
- **Implementação (C8-06, 2026-12-18):** `pruneCompletedTaskTransitionIntents` implementa esta
  seção sem valor universal nem automação: `retention_seconds` é obrigatório em cada chamada
  (decisão explícita do operador, na linha da ADR-0024 — retenção indefinida até decisão
  explícita; a questão §8.2 sobre encurtar a janela segue em aberto porque nenhuma chamada
  vigente encurta nada). Sob os locks tarefa→ledger, o journal terminal só é removido quando o
  plano confere com o hash registrado (`after_hash` com evento coerente único para
  `committed`; `before_hash` sem evento para `aborted`) e a janela decorreu desde
  `created_at`; plano ausente/ilegível retém como `plan_unverifiable`, divergência como
  `resources_do_not_match`, e `prepared`/`quarantined`/corrompidos como retidos nomeados com os
  bytes intactos. A auditoria é o evento `task.transaction_journal.removed` com os dois hashes,
  idempotente por `tx_id`, gravado **antes** do unlink (se o arquivo mudar após a conferência,
  a remoção inversa por `removeTaskTransitionIntentIfUnchanged` recusa e o journal fica). A
  seção §Persistência de `docs/20` foi reescrita na mesma frente.

### 6. Limites honestos — isto não é ACID e não finge ser

- Sem transação de verdade entre arquivos: há estados intermediários visíveis a leitores que não
  participam do protocolo (ex.: plano já no estado novo, evento ainda ausente, entre os passos 5
  e 6). O que o desenho compra é **recuperação determinística e auditável** desses estados, não
  sua invisibilidade.
- Vale para filesystems que honram `fsync` de arquivo e de diretório (limites da ADR-0022):
  caches que ignoram flush, falha de hardware e corrupção física ficam fora.
- Custo: duas sincronizações extras por transição (journal entrada + commit) e um arquivo por
  transição até a retenção expirar. Em troca, a janela deixa de depender de o operador repetir o
  comando certo.
- Disponibilidade: tarefa em quarentena bloqueia escritas sobre ela até reparo explícito —
  fail-closed deliberado, visível no diagnóstico, nunca silencioso.

### 7. Rollout proposto (cada etapa, evidência própria)

- **Fase 0 — detecção somente leitura:** a inspeção/coerência lista intenções pendentes e
  divergências plano↔ledger sem escrever nada; prova de que o diagnóstico enxerga as janelas
  atuais (inclusive as de pares fora desta fatia).
- **Fase 1 — transição de tarefa:** protocolo do §3 atrás de habilitação explícita por workspace
  (desligada = comportamento atual da ADR-0025, que já é dégradé seguro). Critérios de aceite da
  frente de implementação: suíte de caos com crash/falha injetada **entre cada par de passos**
  (antes/depois da intenção, do plano, do evento, do commit) provando a tabela do §4; journal
  forjado/adulterado sempre em quarentena; concorrência com duas instâncias sem efeito duplicado;
  nenhum byte muda no caminho válido além do próprio journal; `npm run check` e blueprint verdes;
  `docs/20` atualizada na mesma PR.
- **Fase 2+ — um par por vez:** só com lacuna evidenciada em teste (nunca por simetria presumida)
  e com o mesmo ritual de janela de crash. Pares sob gate humano (cofre GUB-012, grants reais,
  efeitos de provider GUB-008, control plane GUB-016) nunca entram por este ADR.

### 8. Questões abertas para a aprovação humana

Estas decisões **não** são tomadas por este desenho; registram-se para a frente que for autorizada:

1. No caso "nada aplicado" (§4, linha 2): abort automático da intenção ou roll-forward da
   operação que o operador já comandou? (Este ADR propõe abort por ser o vazio mais seguro,
   mas o custo é o operador repetir o comando — que o replay da ADR-0025 já torna seguro.)
2. Janela de retenção das intenções concluídas (§5) e quem pode encurtá-la.
3. Nome e esquema exatos da habilitação por workspace (Fase 1) e seu padrão (proposto: desligada).
4. Se um comando explícito de reparo de quarentena será autorizado algum dia, seu contrato
   (quem pode, o que exige, como audita) — fora de escopo aqui, que só desenha a quarentena.

## Consequências

- **Se aceito e implementado:** a transição de tarefa ganha semântica de crash definida —
  ou não aconteceu (abort), ou acontece por inteiro na próxima reconciliação (roll-forward), ou
  para visível e trancada (quarentena) — em vez de depender de repetição manual do comando certo.
- **Se aceito e não implementado:** nada muda; o ADR fica como o desenho registrado, igual ao
  tratamento dado a alternativas adiadas na ADR-0025.
- **Risco principal:** complexidade de recuperação mal testada trancando estado legítimo — mitigado
  por desligado-por-padrão, quarentena fail-closed, Fase 0 somente leitura antes de qualquer
  escrita nova, e pela exigência de prova por janela de crash antes de ligar.
- **Nada muda em autorização:** quem pode transicionar, quais pares são permitidos e as recusas
  puras continuam exatamente onde estão (ADR-0009/ADR-0025); a transação só ordena a persistência
  do que já foi decidido.

## Alternativas consideradas

- **Manter só o replay da ADR-0025 (status quo):** é o comportamento atual e continua sendo o
  fallback com a Fase 1 desligada. Recusada como resposta final apenas porque a convergência
  depende de o operador repetir o comando e não cobre divergências detectadas por outros caminhos.
- **Loja transacional única (todos os registros num só meio, ex.: arquivo único ou banco embutido):**
  daria atomicidade de verdade, mas é migração em bloco: quebra os registros por arquivo atuais,
  a cadeia de auditoria do ledger, os locks por recurso e todo o acervo de suítes que os provam;
  recusada neste desenho por custo/risco desproporcionais ao problema provado.
- **Two-phase commit com prepare por recurso:** preparações persistidas em cada recurso somam
  estados e protocolos de lock cruzado sem ganho sobre o journal único, dada a fronteira única e
  local; recusada por complexidade sem benefício nesta escala.
- **Lock global único + escritas sequenciais (sem journal):** serializa escritores, mas não
  resolve crash entre escritas — o lock morre com o processo e a divergência permanece; recusada
  porque trata concorrência e ignora a janela de crash, que é o problema.

## Fora de escopo

- Qualquer efeito externo (dispatch, provider, worker, rede) e sua recuperação (docs/37/ADR-0027).
- Pares de recursos além de plano+ledger, e qualquer par sob gate humano (GUB-012, GUB-013,
  GUB-008, GUB-016, promoção do `v2`).
- Mudanças de autorização, de pares de transição permitidos, da idempotency key vigente ou do
  formato do Event Ledger além do campo já deduplicado por ela.
- Backfill de intenções para registros legados: legado segue pelas regras da ADR-0025, sem
  auditoria retroativa inventada.
- O comando explícito de reparo de quarentena (§8.4) — desenho futuro, se autorizado.

## Documentos afetados

- `docs/20-task-lifecycle-and-scheduler.md` §Persistência (ponteiro atualizado no aceite, C8-00;
  seção reescrita na C8-06, após a implementação correspondente).
- ADR-0009 (lifecycle e fila), ADR-0022 (persistência durável), ADR-0025 (idempotência de
  transições — este desenho generaliza as alternativas ali adiadas), ADR-0024/`docs/35`
  (retenção), docs/37/ADR-0027 (recuperação de dispatch, complementar).
