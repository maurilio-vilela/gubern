# ADR-0058 — Decomposição determinística a partir de roteiro estruturado (GUB-004)

- **Status:** Proposta
- **Data:** 2026-12-23
- **Implementação:** `PENDENTE DE APROVAÇÃO HUMANA` — esta ADR é somente desenho
  (Frente 242-AUTO, C9-25). Nenhum código, comando ou formato novo é criado por ela;
  aceitar esta ADR não autoriza implementar: a implementação exige aprovação humana
  própria e exata sobre o desenho aceito.
- **Contexto:** GUB-004 ([docs/11](../11-initial-backlog.md)), seção de decomposição de
  [docs/20](../20-task-lifecycle-and-scheduler.md); depende do desenho vigente de
  proposta estruturada (`src/plan-decomposition.ts`, `gubern plan decompose`) e não o
  substitui.

## Contexto

O GUB-004 pede decomposição de objetivos em tarefas revisáveis antes do dispatch, com
o critério "DAG legível e revisável antes do dispatch". A fatia local já entregue é a
**proposta estruturada v1** fornecida pelo operador (`version`, `objective`,
`workspace_id`, `steps[]` com `key`/`objective`/`dependencies`/`risk_level`/
`acceptance_criteria`/`budget`/`logical_profile` por passo), avaliada somente leitura
e materializável como envelopes `draft` com `--apply` — sempre sem transição,
seleção de provider/modelo ou dispatch. O backlog registra como pendente a
"decomposição automática de objetivos a partir de texto livre".

O custo residual da proposta v1 é repetição: risco, orçamento e perfil lógico
precisam ser redeclarados em cada passo mesmo quando o roteiro inteiro compartilha
os mesmos valores. A única pergunta que esta ADR responde é: dá para um
**roteiro estruturado** — declarado pelo operador, sem texto livre — expandir
deterministicamente para a proposta v1 já existente, reaproveitando avaliador e
materializador sem abrir nenhuma superfície nova de escrita ou dispatch?

## Decisão proposta

### 1. Roteiro estruturado, não texto livre

Um roteiro (`script`) JSON de forma fechada, versão própria `1`, distinto da
proposta v1 para que os dois formatos nunca se confundam:

| Nível | Campos | Regra |
|---|---|---|
| Roteiro | `version`, `objective`, `workspace_id`, `defaults?`, `steps` | conjunto fechado; campo desconhecido falha fechado |
| `defaults` | `risk_level?`, `budget?`, `logical_profile?` | subconjunto dos três campos herdáveis, cada um pelo contrato vigente do envelope |
| Passo | `key`, `objective`, `dependencies?`, `risk_level?`, `acceptance_criteria`, `budget?`, `logical_profile?` | conjunto fechado; `key` simbólica estável e única, `acceptance_criteria` não vazios, obrigatórios e nunca herdados |

Não há texto livre para interpretar: o roteiro é dado estruturado do operador, e
nenhum campo livre vira instrução executável, dependência inferida ou valor inventado.

### 2. Compilador puro e determinístico roteiro → proposta v1

A expansão é uma função pura sobre o roteiro já validado na forma: sem relógio, sem
aleatoriedade, sem variáveis de ambiente, sem leitura de outros arquivos, sem rede e
sem consulta ao catálogo de perfis. Os mesmos bytes de entrada produzem exatamente o
mesmo objeto de proposta v1, na ordem de passos declarada, com os campos resolvidos
em ordem fixa. Em particular:

- **Herança mínima e explícita:** só `risk_level`, `budget` e `logical_profile` são
  herdáveis, e só a partir de `defaults` declarado no próprio roteiro. O sistema
  nunca inventa um padrão: campo obrigatório da proposta v1 ausente no passo e nos
  `defaults` falha fechado na compilação.
- **`objective` e `acceptance_criteria` nunca são herdados nem gerados** — são o
  conteúdo específico de cada passo e continuam responsabilidade do operador.
- **`dependencies` nunca é herdada** (padrão vazio, como hoje): dependência implícita
  por posição ou por herança transformaria ordem de leitura em grafo sem declaração.
- **Ausência ≠ `null`:** campo herdável ausente herda; `logical_profile: null`
  explícito no passo anula o padrão herdado (a proposta v1 aceita `null`); `null` em
  `risk_level`/`budget` é inválido, como na proposta v1.
- **Sem construções de expansão:** nada de repetição, macros, includes, condicionais,
  expressões ou expansão de variáveis nesta proposta. O número de passos expandidos
  é o número literal de passos declarados, limitado pelo mesmo teto vigente (100);
  não existe "bomba de expansão" porque não existe expansão multiplicativa.
  Qualquer construção desse tipo exigiria ADR nova.

### 3. Reuso integral do caminho vigente

O roteiro compilado é uma `PlanDecompositionProposal` v1 comum e segue **somente**
pelo avaliador puro existente (`evaluatePlanDecomposition`): chaves duplicadas,
dependências desconhecidas ou cíclicas, risco/orçamento fora do contrato e perfil
lógico fora do catálogo local continuam falhando fechados onde já falham hoje, com
capability sempre `unverified` e sem selecionar provider/modelo. A compilação não
cunha Task ID, não persiste envelope, não transiciona e não despacha — o preview do
roteiro é a avaliação da proposta compilada, com cada passo já mostrando os valores
efetivos resolvidos (risco, orçamento e perfil herdados ou declarados), para que
nenhuma herança passe despercebida na revisão.

### 4. Carregamento com a mesma disciplina do loader vigente

O arquivo do roteiro é lido com as proteções já provadas para a proposta v1
(Frente 94): dentro da raiz do projeto, arquivo regular não-symlink com `O_NOFOLLOW`
e identidade revalidada no handle, até 256 KiB, UTF-8 fatal, chaves JSON duplicadas
recusadas, `workspace_id` presente no registry configurado. Nenhum include importa
outro arquivo; referências externas (`context_refs`) continuam fora do formato.

### 5. Superfície futura proposta (não implementada)

Aceita esta ADR, a primeira fatia de implementação seria somente leitura —
avaliar um roteiro e mostrar a proposta compilada e sua avaliação
(forma ilustrativa, a confirmar na aprovação: `gubern plan decompose-script
--file <path-dentro-do-projeto> [--output json]`, sem `--apply`). Reusar a
materialização `--apply` existente sobre a proposta compilada seria uma fatia
posterior, com os mesmos limites de hoje: envelopes `draft`, dependências
remapeadas, sem transação ACID alegada, parcial visível em `ledger gaps`/`alerts`,
revisão humana antes de `ready`/`queue`, e `logical_profile` nunca persistido como
`runtime_profile`.

## Alternativas consideradas

- **Texto livre com LLM/NLP:** rejeitada. Decomposição a partir de prosa é
  não-determinística, inventaria dependências, risco e orçamento que o operador
  nunca declarou, e destruiria a trilha auditável que o GUB-004 exige ("DAG
  legível e revisável"). O pendente de texto livre permanece pendente por desenho,
  não por omissão.
- **YAML em vez de JSON:** rejeitada para a primeira fatia — reabriria parser e
  perderia de graça a disciplina já provada do loader JSON (chaves duplicadas,
  UTF-8 fatal, reconferência no handle).
- **Macros/templates/repetições no roteiro:** adiadas. Cada construção de expansão é
  superfície de ambiguidade e de contagem; o ganho sobre `defaults` não justifica
  incluí-las sem evidência de uso. Voltam como ADR própria, se um dia voltarem.
- **Manter só a proposta v1 (status quo):** continua sendo o caminho vigente até
  esta ADR ser aceita e implementada sob aprovação.

## Consequências

- Positivas: roteiros longos declaram risco/orçamento/perfil uma única vez; a
  herança é visível no preview passo a passo; nenhuma semântica nova de grafo,
  escrita ou dispatch entra no sistema — tudo continua passando pelo avaliador e
  pelo materializador já provados.
- Negativas/risco: um segundo formato de entrada para validar e manter; o risco de
  um `defaults` amplo aplicar risco maior ou menor do que o passo merece — mitigado
  pelo preview com valores efetivos por passo, pelo risco geral como máximo dos
  passos e pela revisão humana dos `draft`s antes de `ready`/`queue`, nunca
  eliminado.

## Critérios de aceite para a implementação futura (sob gate)

1. Vetores dourados roteiro → proposta compilada byte-idênticos entre execuções e
   máquinas; permutar campos JSON de entrada não muda a proposta compilada.
2. Vetores inválidos (forma fechada violada, herança ausente onde o campo é
   obrigatório, `null` em campo não anulável, chave duplicada, ciclo após
   compilação) recusam fechados: exit não-zero, `stdout` vazio, árvore
   byte-idêntica — mesmo padrão das suítes de caos das Frentes 77 e 94.
3. Preview nunca cunha Task ID nem cria estado; fatiar `--apply` exige a prova de
   que só envelopa `draft`s pelo caminho existente.
4. `docs/20`, a ajuda da CLI e o backlog são atualizados na mesma PR da
   implementação — e somente então.

## Links

- [docs/11 — backlog (GUB-004)](../11-initial-backlog.md)
- [docs/20 — decomposição estruturada proposta](../20-task-lifecycle-and-scheduler.md)
- [src/plan-decomposition.ts](../../src/plan-decomposition.ts)
- [config/plan-decomposition.example.json](../../config/plan-decomposition.example.json)
