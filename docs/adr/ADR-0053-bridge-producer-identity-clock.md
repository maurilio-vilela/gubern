# ADR-0053 — Identidade do produtor e correção de relógio no Context Bridge

- **Status:** Aceita
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (Camada 8, C8-00).
- **Contexto:** completa ADR-0019 (proveniência local e frescor do Event Ledger), cujas
  Consequências registram o limite honesto: "A classificação não é prova de saúde,
  autenticidade ou sincronização; depende da identidade/autorização do produtor e da
  correção do relógio, ainda não implementadas." O mesmo limite vale, por desenho, para o
  Context Bridge (ADR-0020, docs/32): o pacote declara `workspace_id`, `source_system`,
  `published_at` e `source_updated_at`, e nenhum grant, autorização ou audiência é inferido
  de nenhum deles — mas também nada prova quem publicou nem quanto o relógio de quem
  publicou diverge do relógio de quem lê. Este ADR desenha — sem implementar — os dois
  mecanismos que fechariam essas duas lacunas: identidade verificável do produtor e
  tratamento explícito (nunca silencioso) de desvio de relógio. Gate: qualquer
  autenticação de produtor toca autorização/grants (**GUB-012/GUB-013**); este ADR não
  autoriza código, credencial nem superfície nova.
- **Implementação:** autorizada pelo operador para as Fases 0–1 na Camada 8 (C8-25 a C8-30),
  locais e sem autenticação de produtor. A **Fase 2** (assinatura Ed25519 do produtor e registro
  como relação de grant, sob `GUB-012`) teve **implementação aprovada pelo operador em 2026-12-22**
  (com `C8-25..C8-30` e `C9-06` já integradas à `main`) e foi **entregue nas Frentes 228-AG..230-AG**
  (AG-11..AG-13): assinatura Ed25519 por `key_id` (`src/context-bridge-signature.ts`, schemas JSON
  em `contracts/`), registro durável de produtores como relação de grant no Event Ledger
  (`src/bridge-producer-registry.ts`) e classificação `producer_revoked` em leitura sem reescrita
  de artefatos (`test/bridge-phase2-regression.test.ts`), mantendo 100% de compatibilidade com
  pacotes v1 sem assinatura (`producer_unverified`/`producer_declared`). A **Fase 3** (consumo
  remoto autenticado) permanece **bloqueada** e `PENDENTE DE APROVAÇÃO HUMANA` (depende do gateway
  autenticado completo e transporte remoto).
- **Nota de implementação — Fase 2 (2026-12-23, AG-11..AG-13, aprovação do operador em 2026-12-22):**
  campos aditivos opcionais `key_id` e `signature` nos pacotes do bridge (`capabilities.json`,
  `metrics.json`, publicação consolidada) sobre `gubern.context-bridge.v1:<key_id>:<sha256 canônico>`,
  verificados estritamente por `key_id` contra `DurableBridgeProducerRegistry` (replay de
  `bridge.producer.registered` e `bridge.producer.revoked` no Event Ledger, grants assinados por
  aprovadores do `ApproverRegistry`, sem autoaprovação). Revogar um `key_id` aposenta a chave no
  registro sem reescrever artefatos em disco, avaliando `producer_revoked` na leitura.
  `producerClassificationFor` (caminho sem assinatura) continua emitindo apenas
  `producer_unverified`/`producer_declared`, nunca `producer_verified`.
- **Nota de implementação — Fase 1 (2026-12-18, C8-28..C8-30):** `producer_id` opcional e
  aditivo nos três pacotes do bridge (schemas JSON sincronizados) e como campo de
  proveniência do Event Ledger (independente do grupo `source_*`, coberto pela hash,
  exigido na coincidência de idempotência e espelhado no validador do replay de grants).
  Presente projeta `producer_declared` com o id; ausente (pacotes/eventos v1 intactos)
  projeta `producer_id: null` + `producer_unverified`. O frescor agrupa pelo par
  (produtor, fonte). Nenhuma assinatura, registro ou verificação: `producer_verified`
  não é emitido por código algum — é a Fase 2, sob GUB-012/GUB-013.

## Contexto

Duas superfícies compartilham exatamente a mesma lacuna, com vocabulário diferente:

1. **Context Bridge** (`src/context-bridge.ts`, ADR-0020): o pacote v1 carrega
   `workspace_id` e `source_system` como strings no formato de identificador,
   `published_at` ("quando o produtor publicou") e `source_updated_at` ("quando a fonte
   mudou"), ambos no relógio de quem produziu. O parser confere forma e coerência interna
   de timestamps, mas qualquer processo local capaz de escrever o arquivo declara qualquer
   `workspace_id` — o formato prova sintaxe, não autoria. Docs/32 fixa que nada se infere
   disso para autorização, e está certo; mas, sem identidade, também não há como atribuir
   responsabilidade, revogar um produtor comprometido ou distinguir dois produtores que
   declaram o mesmo `source_system`.
2. **Proveniência do Event Ledger** (ADR-0019, `src/event-ledger.ts`, docs/31): os eventos
   podem carregar `source_system`, `source_event_id`, `connection_id` e
   `source_observed_at` — os quatro validados por formato e cobertos pela hash do registro.
   A hash prova que o registro não foi alterado **depois** de gravado; não prova que quem
   gravou era quem declarou ser. `source_received_at` é gerado localmente e é o único
   timestamp vestido de autoridade local — todo o resto depende do relógio alheio.
3. **Frescor já expõe o sintoma, sem diagnóstico.** `gubern ledger freshness` classifica
   `fresh`/`stale`/`future-dated` comparando `source_observed_at` com o relógio local sob
   um limite explícito do operador (ADR-0019: sem SLA universal presumido; docs/31:
   "desvio de relógio pode produzir estado futuro ou idade inexata"). Um `future-dated`
   hoje é indistinguível de três causas distintas — produtor com relógio adiantado,
   consumidor com relógio atrasado, ou observação forjada deliberadamente futura para
   parecer fresca por mais tempo. As três pedem respostas operacionais opostas, e o estado
   atual nomeia apenas o sintoma.
4. **Work requests já dependem dessa fronteira.** O TTL de pedidos entre workspaces
   (C3-4) carrega `ttl_seconds`/`expires_at` conferidos na avaliação do consumidor: um
   produtor com relógio adiantado encurta a vida útil percebida dos seus pedidos; um
   atrasado estende. Nada disso é silenciosamente errado hoje — é simplesmente uma
   dependência não declarada no contrato, que esta decisão deve declarar e limitar.

Precedentes locais reutilizáveis (nenhum mecanismo novo é proposto do zero):

- **Assinatura Ed25519 de grants** (ADR-0037/0040, `src/approver-signature.ts`): chave,
  `key_id` público não-secreto, assinatura sobre hash canônico e replay rejeitado já são o
  idioma do repositório para "quem aprovou". Autenticar produtor é o mesmo problema com
  outro sujeito — e o mesmo gate (GUB-012).
- **Registro por referência** (`src/connector-grants.ts`): grants nomeiam emissor por
  referência a um registro verificável, nunca por autoasserção do portador.
- **Classificação sem correção no frescor** (ADR-0019): o limite é sempre explícito do
  operador, a idade é sempre relativa ao relógio local, e "vazio" nunca significa "fresco".
  Este desenho herda as três regras e apenas as estende a `published_at`/`expires_at`.

Limites honestos do estado atual, sem os quais este desenho não se justifica:

- **Identidade hoje é sintaxe.** `workspace_id`/`source_system` passam por regex de
  identificador; dois produtores locais distintos são indistinguíveis se declararem o mesmo
  par, e um mesmo produtor é indistinguível de um imitador. Em host único e arquivos
  locais, a pertença ao sistema de arquivos já é uma fronteira real — mas é fronteira de
  sistema operacional, não do contrato, e some no dia em que o pacote atravessar um canal.
- **Nenhum relógio é autoridade sobre o outro.** O consumidor não pode "corrigir" o
  `published_at` alheio (reescrever história declarada destrói auditabilidade), e o
  produtor não pode afirmar o relógio do consumidor. A única coisa que um lado pode
  produzir legitimamente é um par de observações: o que foi declarado e quando foi
  recebido localmente.
- **Autenticidade e correção de relógio são problemas independentes.** Assinar o pacote
  prova autoria, não que o relógio do autor estava certo — um produtor comprometido ou
  mal configurado assina timestamps errados com assinatura válida. Inversamente,
  tolerância de desvio sem identidade é explorável por quem nunca foi produtor. As duas
  metades deste desenho são necessárias e nenhuma cobre a outra.

## Decisão

### 1. Três papéis nomeados — sujeito, produtor e fonte são coisas distintas

O contrato passa a distinguir, em vez de fundir num único par autodeclarado:

- **`workspace_id` (sujeito):** de quem são os dados — como hoje, sem mudança semântica.
  Continua não autorizando nada por si só (docs/32).
- **`producer_id` (autor):** qual produtor publicou — identificado por um id estável
  distinto do workspace (um workspace pode ter vários produtores; um produtor pode servir
  vários workspaces sob grant próprio). Novo campo aditivo, ausente nos Pacotes v1
  existentes, que seguem válidos e avaliados como `producer: unverified` (§4).
- **`source_system` (fonte):** de onde o dado veio dentro do workspace produtor — como
  hoje. Com `producer_id` presente, o par (produtor, fonte) é a unidade de atribuição; sem
  ele, `source_system` sozinho não atribui nada.

Regra de compatibilidade: nenhum pacote v1 é recusado por este ADR; produtos novos
publicam `producer_id` e carregam a classificação de verificação (§4) em toda leitura,
projeção e resumo — a ausência é sempre visível, nunca preenchida por inferência.

### 2. Identidade verificável — assinatura sobre o pacote, registro fora do pacote

- **Forma:** campos novos `producer_id`, `key_id` (chave pública identificada, não-secreta)
  e `signature` sobre o hash canônico do pacote com os campos de assinatura zerados/ausentes
  segundo regra fixa a pinar por teste — mesmo idioma de ADR-0040: a decifragem da
  verificação escolhe a chave só pelo `key_id`; desconhecida/ausente/revogada =
  `producer_unverified`, nunca tentativa cruzada com outra chave.
- **Registro:** quem pode produzir para qual workspace é relação de **grant**, não de
  autoasserção — o registro de produtores verificados vive onde os grants já vivem
  (decisão de implementação sob GUB-012/GUB-013: registry estendido ou o mesmo ledger de
  grants). O pacote carrega a prova; o registro é a autoridade. Pacote assinado com chave
  válida mas sem registro vigente para aquele (produtor, workspace) = `producer_unverified`
  com motivo nomeado, nunca `producer_verified`.
- **Permissões locais ≠ identidade:** neste desenho, dono/permissões do arquivo continuam
  sendo proteção de transporte local (regras já vigentes de leitura de publicação), não
  substituto da assinatura — porque o pacote é, por contrato, um artefato que pode ser
  copiado entre hosts e consumidores (ADR-0020).
- **Revogação e rotação:** revogar um produtor aposenta o `key_id` no registro; pacotes
  antigos assinados continuam legíveis mas passam a avaliar como `producer_revoked`
  (classificação de leitura, nunca reescrita do artefato). Rotação de chave do produtor é
  emissão de novo `key_id` no registro — o desenho da rotação da chave mestra do cofre
  (ADR-0050, decisão aceita em 2026-12-17 com implementação adiada) é parente, não o mesmo problema, e não é reusado por este ADR.

### 3. Relógio — declarar o desvio, nunca corrigi-lo silenciosamente

- **Par de observações obrigatório na fronteira:** toda leitura que avalia idade/expiração
  a partir de timestamp alheio (`published_at`, `source_updated_at`,
  `source_observed_at`, `expires_at`) registra, ao lado do valor declarado, o instante
  local da avaliação/recebimento (`evaluated_at`/`source_received_at` — este último já
  existe no ledger) e o **desvio observado** `declarado − local` em segundos inteiros.
  Nenhum timestamp alheio é reescrito, deslocado ou "normalizado" em nenhum artefato.
- **Tolerância é parâmetro do consumidor, explícito, sem valor universal presumido** —
  herdando ADR-0019: o avaliador declara quantos segundos de desvio futuro tolera antes de
  classificar `future-dated` (e, simetricamente, de desvio passado além do limite de
  frescor, `stale`). Sem tolerância declarada, a classificação é `clock_unverified`
  (o desvio é exibido; o juízo não é fingido). Tolerância é escolha de leitura, nunca
  persistida como política nem derivada do timestamp alheio.
- **Classes finais de relógio** (ortogonais à identidade, §4): `clock_ok` (dentro da
  tolerância declarada), `future-dated` (declarado adiante além da tolerância),
  `stale`/`expired` (regras atuais de idade/TTL, inalteradas), `clock_unverified` (sem
  relógio local de confiança declarado ou sem tolerância). `future-dated` jamais vira
  "fresco por compensação": um `published_at` futuro não empresta juventude ao dado —
  a idade mínima honesta é zero **com a classe `future-dated` anexada**, nunca idade
  negativa disfarçada nem idade zero silenciosa.
- **Expiração de work requests:** `expires_at` permanece um instante declarado pelo
  produtor; a avaliação do consumidor aplica a tolerância declarada (§3) e expõe o desvio
  na projeção somente leitura, sem mutar o registro (precedente C3-4). Pedido expirado sob
  o relógio do consumidor continua recusado para aceite novo; pedido dentro da tolerância
  futura declarada pelo consumidor é decisão registrada do consumidor, não concessão do
  produtor.
- **Relógio monotônico local não resolve o desvio alheio:** medir o próprio relógio com
  fonte monotônica protege contra o próprio salto (NTP), mas nada diz sobre o relógio do
  produtor remoto. Por isso o desenho é par-de-observações (§3), não sincronização —
  sincronizar relógios é trabalho de infraestrutura do host, fora deste contrato.

### 4. As duas classificações são exibidas juntas e nunca se substituem

Toda superfície que hoje projeta `published_at`/idade (brief, freshness, projeções de
bridge) passa a projetar o par **identidade × relógio**:

| | `clock_ok` | `future-dated` | `clock_unverified` |
|---|---|---|---|
| **`producer_verified`** | autoria provada, relógio plausível | autoria provada, relógio do produtor adiante — investigar o produtor, não o dado | autoria provada, sem juízo de relógio possível |
| **`producer_unverified`** | forma válida, autoria não provada — nunca tratar como autenticado | forma válida, autoria não provada e relógio suspeito | estado atual dos pacotes v1, nomeado honestamente |
| **`producer_revoked`** | foi válido; produtor aposentado depois | idem, com desvio exibido | idem |

Nenhuma célula autoriza coisa alguma: classificação é diagnóstico, e autorização continua
sendo o gateway/grants (GUB-012/013) — este ADR não cria nenhuma via de acesso, apenas
torna visíveis duas propriedades que hoje são invisíveis. Em particular,
`producer_verified` + `clock_ok` **não** é permissão de consumo entre workspaces; é o
pré-requisito nomeado para que essa conversa (docs/08, GUB-013) possa acontecer.

### 5. O que esta decisão não muda

- Nada no formato v1 vigente: pacotes e eventos atuais continuam parseáveis e válidos,
  avaliados como `producer_unverified`/`clock_unverified` conforme o caso (§1, §4).
- Nada na hash encadeada do ledger: proveniência nova, quando existir, é campo do evento
  coberto pela hash como os atuais (`source_*`), com idempotência de duplicata exigindo
  coincidência também aí (ADR-0019).
- Nada nos limites de `--stale-after` nem na semântica de `fresh`/`stale` de ADR-0019 —
  apenas se acrescenta a classe `future-dated` já existente à bridge, com tolerância
  declarada (§3) em vez de presumida.
- Nada na ausência de produtores externos autenticados registrada em docs/31: este ADR
  desenha a ausência que falta, não declara que ela acabou.

## Recuperação

| Situação | Comportamento proposto |
|---|---|
| Produtor com relógio adiantado publicando pacotes íntegros | Assinatura verifica; relógio classifica `future-dated` com o desvio exibido; dado não ganha juventude emprestada (§3) |
| Chave de produtor comprometida | Revogação no registro ⇒ leituras novas avaliam `producer_revoked`; artefatos antigos não são reescritos |
| Produtor legítimo sem registro (registro apagado/divergente) | `producer_unverified` com motivo nomeado — nunca verificação por assinatura órfã |
| Consumidor sem relógio confiável (host recém-instalado, NTP divergente) | `clock_unverified` em tudo; idades exibidas com o desvio, sem juízo fingido |
| Pacote v1 pré-existente | Válido, `producer_unverified`; exibido, não migrado em silêncio |
| Assinatura válida, conteúdo adulterado depois | Verificação falha ⇒ `producer_unverified` (motivo `signature_invalid`); pacote recusado onde recusa já existe |
| Dois produtores declarando o mesmo `source_system` | Atribuição pelo par (produtor, fonte); sem `producer_id`, nenhuma atribuição é feita |
| Relógio do consumidor salta durante avaliação | Desvio recalculado por leitura a partir do par de observações; nenhuma classificação persistida fica falsa para sempre |

## Rollout em fases

- **Fase 0 — observação sem identidade:** projeções passam a exibir o par
  declarado × local e o desvio em segundos, com classes `clock_ok`/`future-dated`/
  `clock_unverified` sob tolerância explícita do avaliador, e `producer_unverified`
  nomeado para tudo o que existe hoje. Nenhum campo novo, nenhuma assinatura: só torna
  visível o que já é verdade. Suítes pinando: futuro além da tolerância continua classificado
  (nunca absorvido), vazio continua "sem observações" (nunca "fresco"), pacotes v1 intactos.
- **Fase 1 — `producer_id` declarado:** campo aditivo nos contratos (bridge e proveniência
  do ledger), ainda **sem** verificação criptográfica: só atribuição nomeada
  (`producer_declared`), distinguível de (`producer_verified`) em toda projeção. Prepara o
  terreno sem fingir garantia que ainda não existe.
- **Fase 2 — assinatura e registro (sob aprovação GUB-012/GUB-013 própria):** `key_id` +
  assinatura Ed25519 no idioma de ADR-0040, registro de produtores como relação de grant,
  revogação com classificação `producer_revoked` em leitura. É a única fase que toca o
  gate; as Fases 0–1 são locais e não concedem acesso algum.
- **Fase 3 — consumo remoto autenticado:** fora deste ADR. Só faz sentido depois que o
  gateway/grants (GUB-013) existir de fato; este desenho apenas fixa que, quando existir,
  encontrará identidade e relógio já nomeados, em vez de reinventá-los.

## Questões abertas

1. **Onde vive o registro de produtores:** estender o ledger de grants (ADR-0040) ou
   registry próprio por workspace? Um registro próprio é mais simples localmente, mas
   duplica revogação e auditoria; reusar grants acopla publicação a um gate que ainda não
   foi aprovado para uso real. Decisão da implementação da Fase 2, sob GUB-012.
2. **Tolerância padrão:** esta decisão proíbe valor universal presumido (§3), mas o
   operador vai querer um número na primeira execução. Deve a CLI exigir a tolerância
   explícita (como `--stale-after` hoje) ou oferecer um default com a classe
   `clock_unverified` quando ausente? Inclinar-se para exigir, pelo precedente de ADR-0019.
3. **Quem é o produtor num host único:** no arranjo local atual, produtor e consumidor são
   o mesmo processo/usuário em grande parte — `producer_id` aí é contabilidade
   (qual componente publicou), não fronteira de segurança. O desenho deve declarar
   explicitamente a partir de que transporte (processo distinto? host distinto? canal de
   rede?) a identidade vira garantia, ou a Fase 1 já nasce supervalorizada.
4. **Proveniência do ledger compartilha o desenho?** Este ADR trata bridge e ledger com a
   mesma régua porque a lacuna é a mesma frase de ADR-0019. Se a implementação preferir
   começar só pela bridge (superfície de consumo entre workspaces) e deixar o ledger para
   quando houver produtores externos reais (docs/31), o custo é manter duas classificações
   de relógio por mais uma rodada — aceitável, mas deve ser decisão registrada, não deriva.
5. **Fonte de tempo do consumidor:** tolerância assume um relógio local "o melhor
   disponível". Declarar se o consumidor deve exibir também a fonte do seu relógio
   (wall clock do SO) é barato e honesto; decidir na Fase 0 com evidência de uso.

## Consequências

- Se aceito e implementado, a frase de ADR-0019 — "depende da identidade/autorização do
  produtor e da correção do relógio, ainda não implementadas" — deixa de ser limite
  genérico e vira duas classificações nomeadas em toda projeção: quem publicou
  (`producer_*`) e o quanto o relógio divergiu (`clock_*` + desvio em segundos), sempre
  exibidas, nunca absorvidas.
- O desenho não inventa criptografia nem política nova: assinatura/`key_id` reusam o
  idioma de ADR-0040, tolerância explícita reusa a regra de ADR-0019, e autorização
  continua onde está (gateway/grants, gated). O que muda é que ausência de identidade e
  desvio de relógio passam a ser **visíveis** em vez de silenciosos — inclusive para os
  pacotes v1 que já existem.
- Fora das Fases 0–1 autorizadas, nada muda: qualquer processo local declara qualquer identidade,
  relógios divergentes produzem `future-dated` sem diagnóstico de causa, e o limite
  permanece registrado em ADR-0019/docs/31/docs/32 como conhecido e aceito.

## Alternativas consideradas

- **Corrigir o timestamp do produtor no consumo (normalizar para o relógio local):**
  rejeitada. Destrói a auditabilidade do que foi declarado, fabrica um fato que ninguém
  afirmou, e torna impossível distinguir "produtor adiantado" de "consumidor atrasado"
  depois do fato. O par de observações (§3) preserva os dois lados.
- **Confiar nas permissões/dono do arquivo como identidade:** rejeitada como garantia de
  contrato (aceita como proteção local de transporte, como hoje). O pacote é um artefato
  copiável por desenho (ADR-0020); quem copia carrega as permissões do destino, não a
  autoria da origem.
- **Exigir NTP sincronizado como pré-condição e tratar desvio como erro do host:**
  rejeitada. Sincronismo de relógio é propriedade operacional do host, não do contrato de
  publicação; exigi-lo empurra para fora do sistema exatamente os produtores mal
  configurados que a classificação `future-dated` existe para diagnosticar.
- **Assinatura sem registro (chave autoassinada no pacote):** rejeitada. Prova apenas
  consistência interna ("quem assinou é quem gerou esta chave") — exatamente a
  autoasserção que o problema denuncia, com cerimônia criptográfica em volta. Registro é
  a autoridade; assinatura é a prova (§2).
- **Não fazer nada e tratar `future-dated` como curiosidades do operador:** rejeitada como
  desenho final, aceita como estado fora das Fases 0–1 autorizadas (C8-25 a C8-30). O custo já está medido: TTL de
  work requests encurtado/estendido por relógio alheio sem nome (C3-4), produtores
  indistinguíveis entre si, e um limite de ADR-0019 que nenhum teste pode pinar porque
  nenhuma classificação o nomeia.

## Fora de escopo

- Qualquer código `src/` nesta frente e, até aprovações próprias, as Fases 0–3 como
  implementação integral — a Fase 2 é gate GUB-012/GUB-013; as Fases 0–1, embora locais e
  sem concessão de acesso, também só nascem de esta decisão aceita.
- Sincronização de relógios (NTP/chrony), disciplina de relógio do host e qualquer
  infraestrutura de tempo: o contrato registra e classifica desvio; não o corrige (§3).
- Autorização de consumo entre workspaces, audiência e grants de leitura: continuam nos
  ADR-0020/docs/08 e no gate GUB-013. Identidade verificada é pré-requisito nomeado,
  não permissão (§4).
- Identidade de worker/processo do control plane e qualquer autenticação de canal de rede
  (ADR-0041/0042 sob GUB-016): produtor de pacote de bridge não é worker, e este ADR não
  cria nenhum canal.

## Documentos afetados

- `docs/adr/ADR-0019-local-event-source-freshness.md`: ponteiro na consequência do limite
  de identidade/relógio para este desenho (a decisão de ADR-0019 não muda).
- `docs/31-event-source-freshness.md`: ponteiro nos Limites (relógio local e produtor não
  autenticado) para este desenho.
- `docs/32-context-bridge-publication-contract.md`: ponteiro nos Limites (nenhum grant
  inferido de `workspace_id`) para este desenho.
- `docs/adr/ADR-0020-local-context-bridge-publication-contract.md`: sem mudança necessária
  neste aceite; a ponte em ADR-0019 + docs/31/32 é atualizada nas Fases 0–1 (C8-30).
- `src/context-bridge.ts`, `src/event-ledger.ts`, `src/context-bridge-access.ts`:
  Fases 0–1 na Camada 8 (C8-25 a C8-30); Fases 2–3 adiadas para sessão supervisionada futura.
- `docs/adr/README.md` e `scripts/validate-blueprint.sh`: índice e lista de arquivos
  esperados deste ADR, nesta frente.
