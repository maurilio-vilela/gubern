# ADR-0036 — Avaliação local determinística de evidência para integração (enforcement somente-bloqueante)

- **Status:** Accepted (somente como avaliação local somente-leitura que bloqueia; não autoriza integração, merge ou qualquer efeito externo)
- **Date:** 2026-12-15
- **Owners:** GUBERN Core
- **Implementation:** Frente 49 (GUB-009/GUB-010). Esta decisão não altera `docs/23`/`docs/26` quanto à execução de gates/reviews, ao sandbox ou à identidade do reviewer; ela adiciona apenas a leitura combinada dos registros persistidos definida em `docs/47`.

## Contexto

Gates obrigatórios já bloqueiam o resultado agregado de `gate check`
(`docs/23`) e findings estruturados de review já carregam a flag `blocking`
(`docs/26`), mas nenhum ponto local combinava as duas evidências: uma
decisão futura de integração não tinha uma leitura determinística única de
"existe evidência impeditiva para esta tarefa?". `docs/26` registrava que
findings impeditivas seriam "evidência para uma futura decisão de
integração" sem aplicar enforcement, e `docs/10` (P3) define que uma
entrega só é elegível para integração quando todos os gates obrigatórios
passarem e as findings impeditivas estiverem resolvidas.

## Decisão

1. **Avaliador puro e determinístico.** `evaluateIntegrationEvidence`
   (`src/integration-evaluation.ts`) recebe o envelope já validado e as
   listas já validadas de gate checks, reviews e relatórios, seleciona o
   registro mais novo por tarefa (desempate determinístico por ID máximo) e
   devolve veredito (`blocked` | `incomplete` | `no_impeding_evidence`),
   códigos de motivo ordenados e metadados mínimos. Nenhum relógio, I/O ou
   aleatoriedade participa da decisão.
2. **Somente bloqueia.** O veredito positivo é `no_impeding_evidence` e o
   resultado carrega sempre `integration_authorized: false`. Não existe
   caminho deste comando para aprovar merge, transicionar a tarefa ou tocar
   branches; exit não-zero para `blocked`/`incomplete`.
3. **Regras conservadoras sobre os registros atuais.** A agregação de gates
   reaplica a regra de `gate check` sobre os itens (obrigatório não
   `completed` bloqueia; opcional falho apenas é reportado) e cruza o
   status persistido com os itens para detectar inconsistência. A review
   selecionada precisa estar `completed` sobre o relatório mais novo da
   tarefa, e o gate check selecionado precisa ter começado depois desse
   relatório.
4. **Limite declarado, não contornado.** Como gate checks não registram o
   snapshot avaliado, o resultado declara `gate_snapshot_binding:
   "unavailable"` sempre; a regra temporal é o fechamento conservador
   possível hoje, não uma prova de vínculo. Vincular gate checks a
   relatório/`head_commit` exigiria mudança de schema do registro e fica
   para frente própria se for necessária.
5. **Listagem de relatórios.** `listExecutionReports`
   (`src/execution-report.ts`) espelha `listGateCheckRecords`/
   `listReviewRecords` sob os mesmos limites de inspeção de registros
   privados, sem criar estado quando ele não existe.

## Consequências

- A pergunta "há evidência impeditiva?" passa a ter resposta local,
  testável e reproduzível por tarefa, consumível por um operador (ou por uma
  futura decisão de integração) sem executar nada.
- O custo em precisão é visível e honesto: reexecutar gates depois de gerar
  um relatório é necessário para sair de
  `gate_check_predates_reviewed_report`, e uma review antiga superada é
  ignorada em favor da mais nova sobre o snapshot mais novo.
- Nenhuma autoridade muda: identidade de reviewer continua não autenticada,
  aprovação humana/política continua exigida para integração, e GUB-013
  (gateway de autorização) permanece `PENDENTE DE APROVAÇÃO HUMANA`, fora
  desta fatia.

## Alternativas consideradas

1. **Bloquear dentro de `gate check`/`review run`:** rejeitada. Cada comando
   enxerga apenas a própria evidência e não o snapshot revisado mais novo;
   acoplar os dois na escrita mudaria lifecycle e eventos de comandos já
   estáveis.
2. **Persistir a avaliação como novo registro/evento no ledger:** rejeitada
   nesta fatia. Seria estado novo derivado de registros mutáveis; a
   projeção somente leitura já é reproduzível e auditável pela CLI, e
   gravar decisão criaria risco de ela ser lida como autorização.
3. **Exigir `finished_at` do gate check posterior à review:** rejeitada como
   regra adicional. A ordem operacional gates→review ou review→gates é
   legítima nos fluxos atuais; o vínculo temporal exigido é apenas gates
   não anteriores ao snapshot revisado.

## Referências

- [Avaliação local de evidência para integração](../47-integration-evaluation.md)
- [Quality gates locais](../23-quality-gates.md), [Reviewer independente local](../26-independent-review.md)
- Código: `src/integration-evaluation.ts`, `src/execution-report.ts` (`listExecutionReports`), `src/cli.ts` (`integration evaluate`); testes: `test/integration-evaluation.test.ts`, `test/cli.test.ts`
