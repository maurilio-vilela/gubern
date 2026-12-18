# ADR-0052 — Lock de processo do Control Plane

- **Status:** Aceita
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (Camada 8, C8-00); implementação aprovada pelo operador em 2026-12-17 (Fases 1–2 e pré-condição da Fase 3 no código existente; servidor HTTP da Fatia 3 fora desta aprovação).
- **Contexto:** completa ADR-0042 (GUB-016 Fatia 2a), que registra em Consequências: "O CP é o
  único escritor; a serialização é por processo. Dois processos de CP sobre o mesmo estado não
  são suportados (o lock de processo fica para a Fatia 3, junto com o servidor)." `docs/55` §13
  repete o limite: "arquivo + processo único limita a um CP". Este ADR define o lock que transforma
  esse limite declarado em recusa explícita na subida: um segundo processo sobre o mesmo diretório
  de estado falha fechado antes de escrever qualquer lease ou journal, em vez de divergir em
  silêncio. Gate **GUB-016**: a implementação das Fases 1–2 e da pré-condição no núcleo foi
  aprovada pelo operador em 2026-12-17; o servidor HTTP da Fatia 3 segue pendente de aprovação
  humana própria (nenhuma porta é aberta).
- **Implementação:** Fases 1 e 2 e pré-condição da Fase 3 implementadas (aprovação do operador em
  2026-12-17) em `src/control-plane-lock.ts` (`ControlPlaneProcessLock`, `openControlPlaneCore`),
  com guarda opcional `processLock` em `src/control-plane-leases.ts` e `src/control-plane-events.ts`,
  cobertas por `test/control-plane-lock.test.ts`. O servidor HTTP da Fatia 3 (abertura de porta em
  loopback) segue **PENDENTE DE APROVAÇÃO HUMANA** (gate GUB-016).

## Contexto

O núcleo da Fatia 2a assume um único processo escritor sobre `.gubern/control-plane/`:

1. **Leases** (`src/control-plane-leases.ts`): um arquivo por tarefa gravado com
   fsync + rename + fsync do diretório; o `fence` só cresce e é a proteção contra escritor
   atrasado. A invariante "fence monotonicamente crescente por tarefa" só vale se um único
   escritor concede fences — dois processos lendo o mesmo `last_fence` podem conceder o mesmo
   fence a dois workers (a sondagem da C6-22 registrou exatamente esse comportamento entre duas
   instâncias em memória; entre processos o efeito é o mesmo, só que persistido).
2. **Journal de eventos** (`src/control-plane-events.ts`): appends NDJSON validados inteiros a
   cada leitura. Dois escritores intercalando appends produziriam um arquivo que a própria
   validação recusa — ou pior, um prefixo contíguo aceito que mistura dois escritores.
3. **Relay em memória** (`StreamRelay`): o `epoch` é aleatório por processo e existe justamente
   para que retomada de outro processo receba `resync`. Um segundo processo servindo o mesmo
   estado com epoch próprio quebraria a semântica de retomada sem nenhuma recusa observável.

O repositório já tem dois precedentes locais de lock com recuperação determinística, e este
desenho os segue em vez de inventar um terceiro mecanismo:

- **Lock por tarefa do scheduler** (ADR-0009, Frentes C7-16/C7-17 em `src/task-scheduler.ts`):
  dono `{pid, token, acquired_at}` publicado completo via `link(tmp, lock)` — nunca nasce vazio;
  roubo somente com PID comprovadamente morto (`ESRCH` em `kill(pid, 0)`) e reconferência por
  `lstat` (dev/ino/conteúdo) dos dois lados; liberação conferida por dev/ino. Lock vazio
  estável (resíduo de escritor antigo) é roubável; vazio instável, permissivo ou symlink é
  fail-closed sem mutação.
- **Lock do Event Ledger** (Frente 98): mesmo esqueleto — publicar completo, roubar só com dono
  morto provado e reconferência, nunca sobrescrever um lock vivo.

Limites honestos do estado atual, sem os quais este desenho não se justifica:

- **Hoje a recusa não existe.** Dois processos de CP sobre o mesmo estado divergem em silêncio:
  fences duplicados, journal intercalado, epochs concorrentes. O limite está documentado, mas
  nada o impõe — quem sobe o segundo processo descobre pela corrupção, não por um erro.
- **O estado é arquivo local, por desenho.** ADR-0041 fixa "um CP autoritativo" e `docs/55` §13
  registra que arquivo + processo único limita a um CP. Este lock protege um diretório de estado
  num único host/sistema de arquivos; nada aqui promete exclusão entre hosts nem sobre NFS —
  esse é outro problema, explicitamente fora de escopo (§Fora de escopo).
- **PID vivo não prova posse viva legítima.** Um processo reutilizando um PID morto herda o
  número, não o token. Por isso a regra de segurança é assimétrica (§2): PID vivo bloqueia
  sempre (custa disponibilidade, nunca corretude); PID morto comprovado é a única via de roubo.
- **Um CP travado segurando o lock bloqueia a subida do próximo para sempre.** Recusa honesta é
  preferível a roubo por relógio: `docs/55` §6 já registra que expiração não prova que o
  processo parou. Intervenção do operador (matar o travado) é o caminho declarado, não um
  timeout de roubo escondido.

## Decisão

### 1. Escopo — um escritor por diretório de estado, recusado na subida

O lock cobre o **diretório de estado do CP** (`.gubern/control-plane/`), não cada lease ou
journal: a unidade de exclusão é o processo autoritativo inteiro, como manda o ADR-0041.
Adquirir o lock é a **primeira ação** do processo do CP, antes de aceitar requisição, conceder
lease ou tocar o journal; não adquirir é erro estável de subida (nunca estado parcial, nunca
"servir mesmo assim"). A aquisição falhando por lock vivo, o processo sai sem escrever — em
particular sem consumir fences, sem appends e sem cunhar `epoch` servível.

### 2. Forma do lock — arquivo único publicado completo, dono conferível

- **Caminho:** `.gubern/control-plane/control-plane.lock`, criado `0600` dentro do diretório de
  estado (já privado). Um lock por diretório de estado; dois diretórios distintos são dois CPs
  legítimos e independentes.
- **Publicação:** payload completo em temporário no mesmo diretório (`wx`, `0600`, `fsync`) e
  publicação com `link(tmp, lockpath)` — atômico, falha com `EEXIST` se já existe, nunca nasce
  vazio (padrão C7-17 estendido do lock por tarefa para o lock de processo).
- **Payload:** `{pid, token, acquired_at}` — `token` aleatório por aquisição (conferência de
  posse na liberação e no roubo), `acquired_at` para diagnóstico. Nada de segredo, hostname ou
  identidade de worker no payload: o lock prova posse de processo, não adiciona superfície.
- **Aquisição concorrente no mesmo processo:** uma segunda aquisição pela mesma instância é
  recusada (o CP sobe uma vez); uma segunda instância no mesmo processo que tente adquirir
  encontra o lock com PID próprio vivo e se recusa igual a qualquer outro contendente.

### 3. Contenção — recusar, nunca enfileirar nem roubar de PID vivo

Com lock publicado existente, a subida **recusa** com erro estável nomeando o fato (há outro CP
sobre este estado), sem esperar, sem enfileirar e sem tentar derrubar o dono. Espera com
backoff é questão aberta (§Questões abertas 1), não parte da proposta: o comportamento
determinístico mínimo é "um sobe, o outro sai".

A única exceção é o **roubo de lock órfão**, com a mesma régua das Frentes 98/C7-16/C7-17:

1. Inspecionar o lock (`lstat` sem seguir symlink; symlink, permissões amplas ou conteúdo
   malformado = fail-closed sem mutação, como hoje no lock por tarefa).
2. Roubar somente se `kill(pid, 0)` lança `ESRCH` (dono comprovadamente morto) nas **duas**
   inspeções, com dev/ino/conteúdo idênticos entre elas — reconferência que fecha a corrida de
   "outro processo roubou e reliberou entre as inspeções".
3. Mover o lock órfão para um nome `.stale.<uuid>` com `rename` verificado e publicar o próprio
   com `link`; se a publicação falha porque outro contendente venceu, restaurar o órfão com
   `link` (nunca sobrescrever) e recusar a subida.
4. PID vivo — inclusive um PID reutilizado por processo alheio — **bloqueia sempre**. O custo é
   disponibilidade após um crash em que o SO reciclou o PID; a alternativa (roubar de PID vivo
   por idade do `acquired_at`) compraria disponibilidade com corretude, e está rejeitada (§Alternativas).

Lock vazio estável (só pode ser resíduo de escritor anterior a este desenho) segue o tratamento
já pinado no lock por tarefa: roubável após graça + reconferência de identidade; vazio
instável/permissivo/symlink, fail-closed (§8 da implementação futura decide os tempos, com teste).

### 4. Liberação e crash

- **Encerramento limpo:** remover o lock somente conferindo posse — `lstat` dev/ino iguais aos
  da aquisição **e** payload com o próprio `token`. Se o arquivo atual não é o nosso (fomos
  roubados por engano comprovado do §3, ou o operador removeu), não remover o alheio: sair em
  silêncio quanto ao lock, nunca apagar a posse de outro.
- **Crash (SIGKILL, queda de energia):** o arquivo fica como resíduo nomeado — é exatamente o
  caso que o §3 resolve determinísticamente na próxima subida, sem intervenção manual e sem
  janela de "quem remove primeiro ganha" fora da reconferência.
- **Reinício do mesmo processo lógico** (novo PID, lock órfão do PID anterior): o caminho é o
  roubo do §3 — uma subida, uma recusa possível se outro contendente venceu, nunca duas posses.

### 5. O que o lock não muda

- Nada na semântica de leases: `fence` continua só crescendo no arquivo; o lock apenas garante
  que **um** processo lê/escreve `last_fence` por vez — a premissa que a regra atual já supõe.
- Nada no journal: appends continuam validados inteiros a cada leitura; o lock elimina a fonte
  concorrente, não relaxa a validação.
- Nada no `epoch`/relay: reiniciar o CP continua trocando o epoch e forçando `resync`; o lock só
  impede que dois epochs sirvam o mesmo estado ao mesmo tempo.
- Workers não são afetados: o lock é do processo do CP, sobre o estado local; o canal de saída
  do worker e o autoencerramento por lease (ADR-0041) não ganham nem perdem nada.

## Recuperação

| Situação | Comportamento proposto |
|---|---|
| Crash do CP com lock publicado | Arquivo órfão com PID morto ⇒ próxima subida rouba pelo §3 (dupla inspeção + `rename` verificado) e sobe uma única vez |
| Segundo CP sobe com o primeiro vivo | Recusa estável na subida, antes de qualquer escrita; o primeiro processo não é tocado |
| PID do dono reciclado por processo alheio | Subida recusada (PID vivo bloqueia) — disponibilidade sacrificada, corretude preservada; operador remove o resíduo manualmente se reconhecer o crash |
| Crash no meio da publicação | `link` é atômico: ou o lock existe completo ou não existe; lock vazio só de escritor antigo, tratado pelo §3 |
| Lock adulterado (symlink, permissão ampla, payload forjado com PID vivo) | Fail-closed sem mutação — nunca publicado por cima, nunca removido por roubo |
| CP travado (vivo, sem progredir) segurando o lock | Subida seguinte recusada indefinidamente até intervenção do operador; nenhum roubo por relógio |
| Disco/FS não suportando `link` ou `rename` verificado | Subida recusada com erro estável — o lock não degrada para "sem lock" |

## Rollout em fases

- **Fase 1 — aquisição e recusa (implementada em 2026-12-17):** lock publicado completo na subida
  do CP (`ControlPlaneProcessLock`), recusa estável para o segundo processo/instância e liberação
  conferida por posse (`dev`/`ino`/`token`). Suíte `test/control-plane-lock.test.ts` provando duas
  instâncias/processos reais e corrida de 6 processos com 1 vencedor.
- **Fase 2 — roubo determinístico (implementada em 2026-12-17):** órfão com PID morto (`ESRCH` +
  dupla inspeção + `rename` verificado), lock vazio estável após graça + reconferência e
  adulterações fail-closed sem mutação, seguindo a régua das Frentes 98/C7-16/C7-17.
- **Fase 3 — servidor da Fatia 3 (pré-condição implementada; servidor HTTP pendente de aprovação):**
  a pré-condição de lock ativo já existe no código (`openControlPlaneCore` e opção `processLock`
  em `ControlPlaneLeaseStore.open` e `EventJournal.open`); o servidor HTTP do CP (abertura de
  porta) segue fora desta aprovação (gate GUB-016).

## Questões abertas

1. **Recusar seco vs. esperar com teto:** a proposta recusa na subida (§3). Um segundo processo
   sob supervisão (systemd) poderia esperar alguns segundos pelo lock órfão em vez de sair e
   reiniciar — mas espera muda a semântica observável de "um sobe, o outro sai" e precisa de
   teto, jitter e teste de corrida próprios. Fica para a implementação decidir com evidência.
2. **`flock` do kernel vs. arquivo com dono:** um lock advisory do kernel (`flock`) é liberado
   pelo SO na morte do processo — elimina o roubo por `ESRCH` e a classe PID-reutilizado. Mas
   Node não expõe `flock`; exigiria dependência nativa ou processo auxiliar, duas superfícies a
   justificar sob gate. A proposta fica com o mecanismo que o repositório já prova (§Contexto);
   se a Fatia 3 um dia adotar helper nativo por outro motivo, este §3 precisa ser refeito.
3. **CP vivo-mas-travado:** nenhum heartbeat no payload está proposto — relógio de frescor
   reintroduz roubo de processo lento sob carga, que é exatamente a falha que o `fence` existe
   para não cometer com workers. Confirmar que intervenção manual é aceitável para o operador
   do serviço futuro, ou desenhar heartbeat com prova de progresso (não de relógio) em ADR próprio.
4. **Escopo por diretório vs. por workspace:** `.gubern/control-plane/` já agrupa leases de todos
   os workspaces num CP; o lock por diretório segue esse agrupamento. Se um dia houver um CP
   por workspace, o lock desce um nível — decisão da Fatia 3, não deste ADR.

## Consequências

- Se aceito e implementado, a frase de ADR-0042 — "dois processos de CP sobre o mesmo estado não
  são suportados" — deixa de ser aviso em prosa e vira comportamento: o segundo processo recebe
  uma recusa estável **antes** de poder conceder fence duplicado, intercalar o journal ou servir
  epoch concorrente. A premissa "um único escritor" ganha um dono verificável em disco.
- O desenho não inventa mecanismo novo: reutiliza a régua já provada em dois locks do repositório
  (publicar completo com `link`, roubar só com morte comprovada + reconferência, liberar só com
  posse conferida), e herda os limites honestos deles — em particular, disponibilidade perdida
  quando o PID é reciclado, declarada em vez de escondida atrás de um timeout.
- Nada muda com o aceite: a implementação segue adiada para sessão supervisionada futura, e dois processos sobre o mesmo estado continuam divergindo em
  silêncio, com o registro em ADR-0042 como limite conhecido e aceito.

## Alternativas consideradas

- **`flock` advisory do kernel mantido pelo processo:** rejeitada nesta decisão (não para
  sempre). É o mecanismo mais forte — o SO libera na morte, sem PID reutilizado nem roubo —
  mas o runtime não o expõe e adotá-lo só para este lock custaria dependência nativa ou
  subprocesso auxiliar sob gate. Registrada como questão aberta 2 para a Fatia 3 reavaliar.
- **Lockfile ingênuo `{pid}` criado com `wx` e removido no `exit`:** rejeitada. Nasce vazio
  (registra a janela que a C7-17 eliminou no lock por tarefa), rouba por relógio ou por
  "PID não é nosso" sem reconferência, e perde a posse na corrida entre concorrentes — é o
  desenho que as Frentes 98/C7-16/C7-17 já refizeram duas vezes neste repositório.
- **Eleição por lease do próprio CP:** rejeitada. Confunde duas autoridades: o lease fenceado é
  a relação CP↔worker (ADR-0041), com TTL, heartbeat e expiração que não provam morte
  (`docs/55` §6). Usá-lo para eleger o CP importaria a semântica errada para o problema errado.
- **Lock por `mkdir` (diretório como sentinela):** rejeitada. A atomicidade é a mesma do `link`,
  mas não carrega dono conferível (`{pid, token, acquired_at}`) sem um arquivo dentro — que
  reintroduz a janela de publicação que o `link` elimina.
- **Não fazer nada e confiar no operador/systemd para instância única:** rejeitada como desenho
  final, aceita como estado até a implementação em sessão supervisionada futura. O custo de não fazer nada já está medido em
  ADR-0042 e na C6-22 (fence duplicado entre instâncias); a Fatia 3 sobe um servidor, e servidor
  sem guarda de instância é onde o erro vira incidente operacional.

## Fora de escopo

- Qualquer código `src/` nesta frente e, até aprovação própria, as Fases 1–3 — o control plane e
  seu servidor são gate GUB-016. Este ADR não autoriza o servidor da Fatia 3, identidade de
  worker, nem nenhuma abertura de porta.
- Exclusão mútua entre hosts, sobre NFS ou qualquer FS de rede: o estado do CP é arquivo local
  (§Contexto) e este lock não promete o que o FS não dá.
- Mudança semântica em leases, journal, relay/`epoch` ou no canal do worker (§5).
- Roubo por idade/frescor do lock, heartbeat de posse e qualquer automação de intervenção sobre
  CP travado (questão aberta 3).

## Documentos afetados

- `docs/adr/ADR-0042-control-plane-event-stream.md`: ponteiro na consequência do escritor único
  para este desenho (a decisão de ADR-0042 não muda).
- `docs/55-remote-control-plane-design.md`: ponteiro no risco "Escala" (§13) para este desenho,
  condicionado à Fatia 3.
- `src/control-plane-lock.ts`, `src/control-plane-leases.ts`, `src/control-plane-events.ts` e
  `test/control-plane-lock.test.ts`: Fases 1–2 e pré-condição da Fase 3 entregues (implementação
  aprovada pelo operador em 2026-12-17, sem abertura de porta).
- `docs/adr/README.md` e `scripts/validate-blueprint.sh`: índice e lista de arquivos esperados
  deste ADR, nesta frente.
