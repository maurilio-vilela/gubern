# 47 — Avaliação local de evidência para integração

## Escopo

`gubern integration evaluate <task-id>` avalia somente-leitura os registros
já persistidos de uma tarefa `queued` — gate checks, reviews e relatórios —
e responde deterministicamente se existe evidência impeditiva para uma
futura decisão de integração. É a fatia local de enforcement do GUB-009
(gates) e do GUB-010 (review independente) definida na ADR-0036: o comando
**bloqueia** quando há findings impeditivas; ele nunca autoriza integração,
não executa gates nem reviews, não transiciona a tarefa, não toca branches
nem substitui aprovação humana ou de política exigida pelo nível de risco.

```bash
gubern integration evaluate <task-id> [--config <path>] [--output json]
gubern integration evaluate <task-id> --output json
```

Aceita somente `--config` e `--output json`, cada um no máximo uma vez. O
Task ID é validado antes de qualquer leitura, o estado é acessado pela
assertiva somente leitura (`assertStateInsideProjectReadOnly`) e um projeto
sem estado falha fechado (`Plano não encontrado`) sem criar `.gubern`.
Registro persistido malformado em qualquer uma das listagens (`gate-checks`,
`reviews`, `reports`) falha a avaliação inteira fechada, como nos demais
comandos de histórico.

## Seleção determinística da evidência

Para a tarefa avaliada, o avaliador (`src/integration-evaluation.ts`, função
pura sobre registros já validados) seleciona:

- o gate check mais novo por `started_at`, com desempate determinístico pelo
  maior `check_id` — a ordem de entrada não influencia o resultado;
- a review mais nova por `started_at`, com o mesmo desempate pelo maior
  `review_id`;
- o relatório mais novo da tarefa por `generated_at` (desempate pelo maior
  `report_id`), usado para verificar se o relatório revisado foi superado.

Somente os registros mais novos são avaliados: uma review impeditiva
superada por uma review mais nova e limpa sobre o relatório mais novo não
bloqueia; um gate check antigo aprovado não mascara um gate check mais novo
falho.

## Veredito e motivos

O resultado (`--output json` imprime exatamente este objeto no stdout) tem
`verdict` em `blocked`, `incomplete` ou `no_impeding_evidence`, uma lista
ordenada de códigos de motivo, os IDs e contadores selecionados (sem texto
de findings, sem payloads) e sempre `integration_authorized: false`. Exit
code: `0` somente para `no_impeding_evidence`; os demais vereditos imprimem
o resultado e falham com exit não-zero, no mesmo padrão de `gate check`
falho.

| Código | Classe | Significado |
|---|---|---|
| `task_not_queued` | incomplete | a tarefa não está `queued` (gates/review exigem esse estado) |
| `cross_workspace_evidence` | blocked | há registro da tarefa com `workspace_id` diferente do envelope |
| `missing_gate_check` | incomplete | nenhum gate check persistido para a tarefa |
| `missing_gate_evidence` | incomplete | o gate check selecionado não executou nenhum gate |
| `gate_check_running` | incomplete | o gate check selecionado ainda está `running` (pode ter sido interrompido) |
| `gate_check_workspace_mismatch` | blocked | o gate check selecionado é de outro workspace |
| `gate_check_inconsistent` | blocked | status agregado diverge dos itens, falta `finished_at` ou `finished_at < started_at` |
| `required_gate_failed` | blocked | ao menos um gate com `required: true` não terminou `completed` (a regra de agregação já aplicada por `gate check`) |
| `missing_review` | incomplete | nenhuma review persistida para a tarefa |
| `review_workspace_mismatch` | blocked | a review selecionada é de outro workspace |
| `review_not_completed` | incomplete | a review selecionada não terminou `completed` (`failed`/`protocol_error`/`running`) |
| `review_inconsistent` | blocked | review `completed` sem `finished_at` válido |
| `blocking_review_findings` | blocked | a review selecionada `completed` contém findings com `blocking: true` |
| `reviewed_report_missing` | incomplete | o relatório referenciado pela review não existe mais no estado |
| `reviewed_report_mismatch` | blocked | o relatório revisado pertence a outra tarefa/workspace |
| `review_superseded_by_newer_report` | incomplete | existe relatório da tarefa mais novo que o revisado; a review não cobre o snapshot atual |
| `gate_check_predates_reviewed_report` | incomplete | o gate check selecionado começou antes da geração do relatório revisado |

Gates opcionais (`required: false`) com falha são reportados em
`failed_optional_gate_ids` e nunca bloqueiam, preservando a semântica de
`gate check`. Findings não impeditivas são ignoradas pelo veredito.

## Limite honesto: vínculo gate ↔ snapshot

Gate checks são vinculados à tarefa, mas **não** registram qual relatório ou
`head_commit` estava sob avaliação (`gate_snapshot_binding: "unavailable"`
no resultado, sempre). A regra temporal `gate_check_predates_reviewed_report`
aplica o fechamento conservador possível com os registros atuais — os gates
selecionados precisam ter começado depois da geração do relatório revisado —
mas ela não prova que o worktree não mudou entre o gate check e uma decisão
futura de integração. `no_impeding_evidence` significa apenas ausência dos
bloqueios acima sobre os registros mais novos; não é aprovação, conclusão da
tarefa nem autorização de merge.

## Limites

- Nenhum comando novo de merge/PR é criado e nenhuma autoridade é ampliada:
  `reviewer_id` continua identidade configurada localmente, não autenticada
  por provider (ver `docs/26`), e gates continuam evidência do operador
  local (ver `docs/23`).
- A avaliação não roda gates, reviews, runner, runtime ou provider, não lê
  rede e não escreve estado (nem ledger): é uma projeção somente leitura
  sobre registros existentes.
- PIDs, locks e registros `running` de execuções interrompidas aparecem como
  `incomplete`, nunca são limpos ou recuperados por este comando.
- Decisão de integração (incluindo merge, aprovação por risco L4 e qualquer
  efeito externo) segue exigindo os gates humanos próprios do repositório;
  GUB-013 permanece `PENDENTE DE APROVAÇÃO HUMANA` e não é tocado por este
  comando.
