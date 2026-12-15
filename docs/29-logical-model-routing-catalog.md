# 29 — Catálogo de perfis lógicos de roteamento

## Comandos

```bash
gubern route list
gubern route validate
gubern route resolve <perfil-logico> [--task <task-id>] [--config <path>] [--output json]
```

`config/model-routing.yaml` descreve cinco perfis lógicos e suas capabilities. Candidate
references são referências opacas opcionais a configuração de adapter/provider; este catálogo
não interpreta seus IDs. `route list` não exibe os valores de candidates. `route validate`
confere schema, perfis esperados, capabilities e regras de segurança obrigatórias.

O `gubern init` cria essa configuração sem candidates, com o conjunto de regras fail-closed.
Arquivos existentes não são sobrescritos.

## Resolução local de perfil (`route resolve`, GUB-014)

`route resolve` é uma avaliação pura e determinística sobre o catálogo local já validado
(`src/route-resolution.ts`): dado um perfil lógico explícito, resolve para a capability do
catálogo e trata os candidates na ordem declarada como referências opacas — o selecionado é o
primeiro e os fallbacks são os seguintes, com motivos estáveis por regra. Nunca seleciona um
provider ou modelo concreto, nunca despacha, nunca executa fallback e nunca persiste reserva:
`dispatch_authorized: false` e `reservation_persisted: false` são constantes da decisão.

Decisões fixadas nesta fatia:

1. **Exibição de candidate refs.** As referências aparecem somente com `--output json`, para o
   operador local (o catálogo é configuração local do operador e `safeReference` já rejeita
   padrões de credencial na carga). A forma texto mostra apenas contadores e a posição ordinal
   (`candidate #1 (ordem do catálogo)`), para permanecer segura em logs. `route list` continua
   omitindo os valores, como antes.
2. **Forma do comando.** `gubern route resolve <perfil-logico> [--task <task-id>] [--config]
   [--output json]`, somente leitura quanto ao estado: sem `--task` nada é lido de `.gubern` e
   nenhum estado é criado; com `--task`, o envelope persistido é lido pela assertiva somente
   leitura. Opções fora do conjunto fechado, repetidas, perfil sintaticamente inválido, perfil
   não catalogado, `--output` diferente de `json` e Task ID inválido falham antes de qualquer
   decisão, com exit não-zero e stdout vazio.
3. **Vinculação por `--task` para budget/risco.** O perfil sozinho basta para resolver a
   capability, com o orçamento declarado **ausente** (`source: "absent"`, valores `null`):
   nenhum teto é inferido. Com `--task`, o orçamento do envelope
   (`max_estimated_cost`/`currency`/`max_runtime_seconds`/`max_model_calls`) é validado e ecoado
   somente como **teto declarado**, junto do `risk_level` e do workspace da tarefa; custo
   permanece `unverified` porque não há tabela de preços versionada, e a reserva permanece
   `none` — teto declarado não é reserva, quota nem fatura (ver `docs/06`).

Estados da decisão (exit `0` somente em `resolved_unverified`):

- `resolved_unverified`: há candidates válidos e nenhuma regra impeditiva. Capability support,
  habilitação do provider e estado de quota são sempre `unverified` — o catálogo não interpreta
  os IDs nem confirma provider instalado/habilitado/autenticado, e nenhuma chamada externa é feita.
- `unresolved`: nenhum candidate declarado (`no_candidates`), sem seleção honesta.
- `blocked`: motivos ordenados e estáveis — `invalid_candidate_set` (duplicados/vazios/espacos),
  `invalid_task_risk_level`, `invalid_task_budget` (qualquer campo do teto fora do contrato do
  envelope; valores inválidos nunca são ecoados como teto) e
  `high_risk_unknown_provider_quota`: tarefas `L3`/`L4` falham fechadas enquanto quota/política
  do provider for desconhecida, aplicando a regra obrigatória do catálogo
  `fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks`. `blocked`
  tem precedência sobre `unresolved` quando ambos se aplicam.

Catálogo inválido continua falhando fechado na carga (schema, perfis exatos, capabilities e
regras obrigatórias), antes de qualquer decisão. As flags do catálogo
(`require_independent_review`, `require_different_runtime_or_model`) são copiadas para a
decisão, sem efeito de execução nesta fatia.

## Limites

- Validação local não confirma que provider/runtime está instalado, habilitado, autenticado ou
  suporta a capability. Não chama API e não seleciona modelo.
- Nenhum dispatch, fallback executado ou reserva de orçamento acontece: `route resolve` apenas
  ordena as referências opacas do catálogo e declara motivos; não contata provider algum.
- Não adicionar IDs de modelo sem verificar a interface e documentação oficial do provider no
  momento da integração.
- Quota oficial, uso observado, custo estimado e billing oficial são métricas distintas; este
  catálogo não as calcula nem as altera.

Schema: [`contracts/model-routing.schema.json`](../contracts/model-routing.schema.json).
