# 32 — Contrato local de publicação do Context Bridge

O primeiro contrato cobre um pacote de capabilities declaradas e métricas numéricas
agregadas. Ele carrega `workspace_id`, origem, `published_at`, `source_updated_at` e,
desde a Fase 1 do ADR-0053 (C8-28), o `producer_id` opcional declarado pelo publicador
(id de identificador, aditivo: pacotes v1 sem o campo seguem válidos),
classificação, IDs de capability e métricas com valor/unidade/período/status observado,
estimado ou indisponível. Horários devem estar em UTC (`Z`); os arrays e identificadores
têm limites e campos desconhecidos são rejeitados.

O contrato deliberadamente não aceita texto livre, pessoas, registros, contatos, payloads,
tokens, URLs, grants, audiências ou identidades administrativas. `internal` descreve
classificação de dado, mas não autoriza compartilhamento. O pacote não determina quem pode
publicá-lo nem quem pode consumi-lo.

O parser `parsePublishedProjectContext` valida objetos em memória. O exemplo está em
[`config/context-bridge-publication.example.json`](../config/context-bridge-publication.example.json)
e o schema JSON em
[`contracts/context-bridge-publication.schema.json`](../contracts/context-bridge-publication.schema.json).

A leitura local específica de capabilities usa um artefato separado e mais estreito; veja
[`docs/33-context-bridge-local-capabilities-read.md`](33-context-bridge-local-capabilities-read.md).
A leitura local de métricas agregadas reutiliza a mesma validação estrita e as mesmas
proteções de arquivo; veja
[`docs/36-context-bridge-local-metrics-read.md`](36-context-bridge-local-metrics-read.md).

## Limites

- Este contrato não implementa produtor nem persistência. As consultas locais específicas estão
  nos documentos 33 e 36; não há consumo remoto autenticado.
- Nenhum grant, autorização ou audiência é inferido de `workspace_id`, capabilities ou
  classificação.
- Dados fora do formato agregado numérico continuam exigindo outro contrato e análise de
  privacidade antes de qualquer publicação.
- O futuro consumo remoto read-only depende do Authorization Gateway, grants explícitos e
  testes de negação cruzada descritos em [08 — Modelo de autoridade](08-authority-and-mcp-access.md).

- A identidade do produtor é hoje autodeclarada por formato e o relógio do produtor não é
  confrontado com o do consumidor; o desenho dos dois pontos (identidade verificável e
  desvio de relógio declarado, nunca corrigido em silêncio) está em
  [ADR-0053](adr/ADR-0053-bridge-producer-identity-clock.md) (decisão aceita em 2026-12-17;
  Fases 0–1 autorizadas na Camada 8, Fases 2–3 adiadas para sessão supervisionada futura).
  Desde a Fase 0 (C8-25..C8-27), as projeções somente leitura (`bridge brief`,
  `bridge capabilities`, `bridge metrics`) exibem o par declarado × local de
  `published_at` e `source_updated_at` — `evaluated_at`, desvio em segundos inteiros
  por campo e classe `clock_ok`/`future-dated`/`clock_unverified` sob a tolerância
  explícita do avaliador (`--clock-tolerance-seconds`, sem valor universal; ausente
  significa `clock_unverified`) — nomeiam `producer_unverified` (com `producer_id: null`)
  para todo pacote sem produtor declarado e `producer_declared` com o `producer_id` para
  os que o declaram (Fase 1, C8-28): declarado é atribuição nomeada, nunca verificação,
  e nenhuma das duas classes concede consumo ou autorização. O artefato publicado não
  muda: nenhum timestamp é reescrito pela projeção.
