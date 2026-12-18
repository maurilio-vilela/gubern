# 60 — Organization View local somente leitura (GUB-020, recorte)

Este documento fixa o contrato do recorte local e somente leitura do GUB-020
(ADR-0056, Aceita pelo operador em 2026-12-18 só neste recorte): uma projeção
organizacional derivada **apenas** do registry de workspaces configurado, dos planos
persistidos validados, do quadro de agentes reconstruído do Event Ledger verificado e
dos eventos do ledger — mais um relatório HTML **estático** gerado localmente, sem
servidor e sem porta. Nenhum estado é criado; nenhum texto livre (objetivo de plano,
persona de agente, payload de evento) é projetado.

## Comando

```bash
gubern org-view --stale-after <segundos> [--workspace <id>] \
  [--clock-tolerance-seconds <n>] [--output json]
gubern org-view --stale-after <segundos> [--workspace <id>] \
  [--clock-tolerance-seconds <n>] --output html --output-file <caminho-no-projeto>
```

- `--stale-after` é obrigatório (inteiro 1..31536000), como em `alerts`/`status`/
  `briefing`: não há SLA universal presumido.
- `--workspace` exige formato válido e presença no registry configurado.
- `--clock-tolerance-seconds` segue a regra do ADR-0053: ausente significa
  `clock_unverified` (o desvio é exibido, o juízo não é fingido); presente é a
  tolerância explícita do avaliador para classificar `future-dated`.
- `--output html` exige `--output-file` dentro da raiz real do projeto (diretório pai
  existente; destino ausente ou arquivo regular não-symlink). `--output-file` sem
  `--output html`, `--output` com outro valor ou opção não prevista: exit 1, nenhuma
  saída em stdout e nenhuma escrita — a validação precede a projeção.

## Saída (`gubern.organization-view.v1`)

```json
{
  "id": "gubern.organization-view.v1",
  "read_only": true,
  "evaluated_at": "<instante da avaliação>",
  "workspace_id": "firmvs | null",
  "stale_after_seconds": 3600,
  "clock_tolerance_seconds": null,
  "observation": "com_observacoes | sem_observacoes",
  "provenance": {
    "ledger_events_checked": 0, "ledger_head_hash": "<sha256 | null>",
    "task_plans_checked": 0, "agents_checked": 0,
    "sources_checked": 0, "workspaces_checked": 0
  },
  "project": {
    "id": "local-invoked", "label": "Projeto local invocado",
    "source": "invoked-project", "as_of": "<evaluated_at>",
    "task_total": 0, "agent_total": 0, "ledger_total_events": 0
  },
  "workspaces": [
    {
      "workspace_id": "firmvs", "display_name": "FIRMVS ERP",
      "kind": "software | null", "enabled": true,
      "origin": "registry | observed",
      "source": "workspace-registry | observed-records", "as_of": "<evaluated_at>",
      "ledger": { "source": "event-ledger", "as_of": "…",
                  "total_events": 0, "last_recorded_at": null },
      "freshness_by_status": { "fresh": 0, "stale": 0, "future-dated": 0 },
      "projects": [
        {
          "id": "local-invoked", "label": "Projeto local invocado",
          "source": "invoked-project", "as_of": "<evaluated_at>",
          "tasks": { "source": "task-plans", "as_of": "…", "total": 0,
                     "by_status": { "…": 0 },
                     "items": [ { "task_id": "…", "status": "…", "created_at": "…",
                                  "risk_level": "…", "requested_by": null } ] },
          "agents": { "source": "agent-roster", "as_of": "…", "total": 0,
                      "active": 0, "retired": 0,
                      "items": [ { "agent_id": "…", "role": "…", "status": "…",
                                   "department_id": "…", "reports_to": null } ] },
          "freshness": [ "…SourceFreshnessEntry do ADR-0053…" ]
        }
      ]
    }
  ],
  "unscoped_freshness": [ "…fontes sem workspace_id…" ]
}
```

Regras de leitura:

- Cada nó carrega `source` e `as_of`; nenhum número é exibido sem a fonte local de onde
  derivou e sem o instante contra o qual foi avaliado. Workspaces são a união do
  registry configurado com os ids observados em planos/eventos/agentes sob o filtro,
  em ordem canônica; observado sem registry aparece com `origin: "observed"`, o próprio
  id como nome e `enabled: null`.
- Uma invocação enxerga um único projeto (a raiz invocada): o nó `local-invoked` nomeia
  essa fatia por workspace, sem inventar projetos remotos nem caminhos.
- `observation: "sem_observacoes"` quando não há planos, eventos nem agentes sob o
  filtro — os nós do registry aparecem zerados; ausência é nomeada, nunca saúde
  presumida. Fonte com relógio futuro aparece com `status: "future-dated"`,
  `clock_classification: "future-dated"` (sob tolerância declarada) e o desvio em
  `observed_deviation_seconds` — nomeado, nunca absorvido nem corrigido. Fontes sem
  `workspace_id` ficam em `unscoped_freshness`, nunca atribuídas a um workspace.

## Relatório HTML (estático, autocontido)

Com `--output html --output-file <path>`, o comando grava um único arquivo HTML e
imprime só a confirmação com o caminho relativo ao projeto. O arquivo:

- não tem `<script>`, CDN, URL externa nem qualquer recurso referenciado — só
  HTML/CSS inline; abrir o arquivo não executa nada nem contata rede;
- escapa todo texto interpolado (`&<>"'`), inclusive nomes do registry;
- navega por âncoras no próprio arquivo: índice de workspaces → workspace → projeto
  local invocado → tarefas, agentes (por departamento) e frescor, com links de volta
  ao workspace e ao topo;
- mostra frescor e fonte em cada nó, e "Sem observações locais sob o filtro informado"
  quando não há nada sob o filtro.

## Fora do contrato

UI servida ou em tempo real, drill-down multi-projeto/remoto, estações e conectores
como nós de primeira classe, histórico navegável e qualquer escrita além do arquivo
HTML pedido são o restante do GUB-020 e permanecem `PENDENTE DE APROVAÇÃO HUMANA`.
Este comando não cria `.gubern/`, não anexa evento ao ledger, não transiciona tarefa e
não remove lock; ledger corrompido falha fechado sem stdout parcial e sem gravar o HTML.
