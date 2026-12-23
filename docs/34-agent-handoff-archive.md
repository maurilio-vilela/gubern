# 34 — Arquivo do handoff para CLIs e agentes de desenvolvimento

Este arquivo preserva o histórico antigo do [`docs/34-agent-handoff.md`](34-agent-handoff.md).
A entrada para retomar o trabalho continua sendo o handoff; este arquivo é referência
somente para leitura e não recebe frentes novas.

- **Rotação:** frente 103 (C3-6 da Camada 3), 2026-12-16. O handoff havia chegado a 657.557 bytes
  (9.472 linhas), tamanho que impede a leitura numa sessão limpa.
- **O que foi movido:** o trecho inicial da seção "Estado atual e próximos candidatos" do
  handoff — o registro da frente GUB-003, os registros das Frentes 2 a 87 e os registros da
  Trilha B intercalados nesse trecho (índice abaixo).
- **O que permaneceu no handoff:** preâmbulo, resumo executivo, tabela de gates humanos,
  próxima frente exata, regra temporária de orquestração e os registros da Frente 88 em diante
  (inclusive os da Trilha B).
- **Integridade:** o conteúdo abaixo é cópia integral, por faixa de linhas, do handoff antes da
  rotação — nenhum registro foi alterado, resumido ou apagado. Os textos internos de cada
  registro (inclusive a "próxima frente exata" de então) refletem o momento em que foram
  escritos e não foram atualizados.
- **Como citar:** cite como `docs/34-agent-handoff-archive.md`, seção "Registro da Frente N".
  Referências históricas em `docs/40` a `docs/43` ao handoff, quando tratam de Frentes
  anteriores à 88, apontam para os registros aqui arquivados.

`test/agent-handoff-rotation.test.ts` protege a rotação: cada frente registrada precisa aparecer
exatamente uma vez entre o handoff e este arquivo.

## Índice

| Registro | Frente | Título |
| --- | --- | --- |
| [frente GUB-003](#registro-da-frente-gub-003) | GUB-003 |  |
| [Frente 2](#registro-da-frente-2) | 2 |  |
| [Frente 3/13](#registro-da-frente-313) | 3 |  |
| [Frente 4/13](#registro-da-frente-413) | 4 |  |
| [Frente 5/13](#registro-da-frente-513) | 5 |  |
| [Frente 6/13](#registro-da-frente-613) | 6 |  |
| [Frente 7/13](#registro-da-frente-713) | 7 |  |
| [Frente 8/13](#registro-da-frente-813) | 8 |  |
| [Frente 9/13](#registro-da-frente-913) | 9 |  |
| [Frente 10/13](#registro-da-frente-1013) | 10 |  |
| [Frente 11/13](#registro-da-frente-1113) | 11 |  |
| [Frente 12/13 (integração)](#registro-da-frente-1213-integração) | 12 | integração |
| [Frente 13/13 (desenho do supervisor de backoff)](#registro-da-frente-1313-desenho-do-supervisor-de-backoff) | 13 | desenho do supervisor de backoff |
| [Frente 14/14 (implementação do supervisor de backoff)](#registro-da-frente-1414-implementação-do-supervisor-de-backoff) | 14 | implementação do supervisor de backoff |
| [Frente 15/15 (integração)](#registro-da-frente-1515-integração) | 15 | integração |
| [Frente 16 (desenho da prova por worker real auditado)](#registro-da-frente-16-desenho-da-prova-por-worker-real-auditado) | 16 | desenho da prova por worker real auditado |
| [Frente 17 (qualificação do worker concreto e do host — classe A)](#registro-da-frente-17-qualificação-do-worker-concreto-e-do-host-classe-a) | 17 | qualificação do worker concreto e do host — classe A |
| [Frente 18 (desbloqueio e requalificação tentados — não qualificado)](#registro-da-frente-18-desbloqueio-e-requalificação-tentados-não-qualificado) | 18 | desbloqueio e requalificação tentados — não qualificado |
| [Frente 19 (implementação do worker real `gubern-agent-bridge`)](#registro-da-frente-19-implementação-do-worker-real-gubern-agent-bridge) | 19 | implementação do worker real `gubern-agent-bridge` |
| [Frente 20 (requalificação em contêiner descartável — não qualificado)](#registro-da-frente-20-requalificação-em-contêiner-descartável-não-qualificado) | 20 | requalificação em contêiner descartável — não qualificado |
| [Frente 21 (requalificação corretiva em contêiner persistente — não qualificado)](#registro-da-frente-21-requalificação-corretiva-em-contêiner-persistente-não-qualificado) | 21 | requalificação corretiva em contêiner persistente — não qualificado |
| [Frente 22 (correção do probe por tasks — probe verde, qualificação incompleta)](#registro-da-frente-22-correção-do-probe-por-tasks-probe-verde-qualificação-incompleta) | 22 | correção do probe por tasks — probe verde, qualificação incompleta |
| [Frente 23 (checklist atrás do sandbox demonstrado — qualificado neste arranjo; fase 2 não executada)](#registro-da-frente-23-checklist-atrás-do-sandbox-demonstrado-qualificado-neste-arranjo-fase-2-não-executada) | 23 | checklist atrás do sandbox demonstrado — qualificado neste arranjo; fase 2 não executada |
| [Frente 24 (primeira fatia local do GUB-004 — projeção DAG somente leitura)](#registro-da-frente-24-primeira-fatia-local-do-gub-004-projeção-dag-somente-leitura) | 24 | primeira fatia local do GUB-004 — projeção DAG somente leitura |
| [Frente 25 (filtro somente leitura em `plan list` — segunda fatia local do GUB-004)](#registro-da-frente-25-filtro-somente-leitura-em-plan-list-segunda-fatia-local-do-gub-004) | 25 | filtro somente leitura em `plan list` — segunda fatia local do GUB-004 |
| [Frente 26 (filtro somente leitura em `ledger list` — fatia local do GUB-017)](#registro-da-frente-26-filtro-somente-leitura-em-ledger-list-fatia-local-do-gub-017) | 26 | filtro somente leitura em `ledger list` — fatia local do GUB-017 |
| [Frente 27 (filtro somente leitura em `task list` — terceira fatia local do GUB-004)](#registro-da-frente-27-filtro-somente-leitura-em-task-list-terceira-fatia-local-do-gub-004) | 27 | filtro somente leitura em `task list` — terceira fatia local do GUB-004 |
| [Frente 28 (filtro somente leitura em `worktree list` — fatia local do GUB-006)](#registro-da-frente-28-filtro-somente-leitura-em-worktree-list-fatia-local-do-gub-006) | 28 | filtro somente leitura em `worktree list` — fatia local do GUB-006 |
| [Frente 29 (filtro somente leitura em `gate list` — fatia local do GUB-009)](#registro-da-frente-29-filtro-somente-leitura-em-gate-list-fatia-local-do-gub-009) | 29 | filtro somente leitura em `gate list` — fatia local do GUB-009 |
| [Frente 30 (filtro somente leitura em `review list` — fatia local do GUB-010)](#registro-da-frente-30-filtro-somente-leitura-em-review-list-fatia-local-do-gub-010) | 30 | filtro somente leitura em `review list` — fatia local do GUB-010 |
| [Frente 31 (filtro somente leitura em `skill list` — fatia local do GUB-011)](#registro-da-frente-31-filtro-somente-leitura-em-skill-list-fatia-local-do-gub-011) | 31 | filtro somente leitura em `skill list` — fatia local do GUB-011 |
| [Frente 32 (filtro somente leitura em `runtime list --workspace` — fatia local do GUB-017)](#registro-da-frente-32-filtro-somente-leitura-em-runtime-list---workspace-fatia-local-do-gub-017) | 32 | filtro somente leitura em `runtime list --workspace` — fatia local do GUB-017 |
| [Frente 33 (filtro somente leitura em `runner runs --workspace` — fatia local do GUB-017)](#registro-da-frente-33-filtro-somente-leitura-em-runner-runs---workspace-fatia-local-do-gub-017) | 33 | filtro somente leitura em `runner runs --workspace` — fatia local do GUB-017 |
| [Frente 34 (filtro somente leitura em `gate checks --workspace` — fatia local do GUB-017)](#registro-da-frente-34-filtro-somente-leitura-em-gate-checks---workspace-fatia-local-do-gub-017) | 34 | filtro somente leitura em `gate checks --workspace` — fatia local do GUB-017 |
| [Frente 35 (filtro somente leitura em `review history --workspace` — fatia local do GUB-017)](#registro-da-frente-35-filtro-somente-leitura-em-review-history---workspace-fatia-local-do-gub-017) | 35 | filtro somente leitura em `review history --workspace` — fatia local do GUB-017 |
| [Frente 36 (filtro somente leitura em `plan dag --workspace` — fatia local do GUB-004)](#registro-da-frente-36-filtro-somente-leitura-em-plan-dag---workspace-fatia-local-do-gub-004) | 36 | filtro somente leitura em `plan dag --workspace` — fatia local do GUB-004 |
| [Frente 37 (filtro somente leitura em `task scheduler --workspace` — quarta fatia local do GUB-004)](#registro-da-frente-37-filtro-somente-leitura-em-task-scheduler---workspace-quarta-fatia-local-do-gub-004) | 37 | filtro somente leitura em `task scheduler --workspace` — quarta fatia local do GUB-004 |
| [Frente 38 (leitura somente leitura em `runner profiles` sem criar estado — fatia local do GUB-017)](#registro-da-frente-38-leitura-somente-leitura-em-runner-profiles-sem-criar-estado-fatia-local-do-gub-017) | 38 | leitura somente leitura em `runner profiles` sem criar estado — fatia local do GUB-017 |
| [frente Trilha B — desenho do gateway de autorização (GUB-013)](#registro-da-frente-trilha-b-desenho-do-gateway-de-autorização-gub-013) | Trilha B | — |
| [Frente 39 (leitura somente leitura em `runner doctor` sem criar estado — fatia local do GUB-017)](#registro-da-frente-39-leitura-somente-leitura-em-runner-doctor-sem-criar-estado-fatia-local-do-gub-017) | 39 | leitura somente leitura em `runner doctor` sem criar estado — fatia local do GUB-017 |
| [Frente 40 (leitura somente leitura em `ledger verify` sem criar estado — fatia local do GUB-017)](#registro-da-frente-40-leitura-somente-leitura-em-ledger-verify-sem-criar-estado-fatia-local-do-gub-017) | 40 | leitura somente leitura em `ledger verify` sem criar estado — fatia local do GUB-017 |
| [Frente 41 (leitura somente leitura em `ledger summary` sem criar estado — fatia local do GUB-017)](#registro-da-frente-41-leitura-somente-leitura-em-ledger-summary-sem-criar-estado-fatia-local-do-gub-017) | 41 | leitura somente leitura em `ledger summary` sem criar estado — fatia local do GUB-017 |
| [frente Trilha B — fase 2: matriz P1–P10 executada no contêiner persistente (GUB-005)](#registro-da-frente-trilha-b-fase-2-matriz-p1p10-executada-no-contêiner-persistente-gub-005) | Trilha B | — |
| [Frente 42 (leitura somente leitura em `ledger freshness` sem criar estado — fatia local do GUB-017)](#registro-da-frente-42-leitura-somente-leitura-em-ledger-freshness-sem-criar-estado-fatia-local-do-gub-017) | 42 | leitura somente leitura em `ledger freshness` sem criar estado — fatia local do GUB-017 |
| [Frente 43 (leitura somente leitura em `ledger list` sem criar estado — fatia local do GUB-017)](#registro-da-frente-43-leitura-somente-leitura-em-ledger-list-sem-criar-estado-fatia-local-do-gub-017) | 43 | leitura somente leitura em `ledger list` sem criar estado — fatia local do GUB-017 |
| [Frente 44 (leitura somente leitura em `report show` sem criar estado — fatia local do GUB-017)](#registro-da-frente-44-leitura-somente-leitura-em-report-show-sem-criar-estado-fatia-local-do-gub-017) | 44 | leitura somente leitura em `report show` sem criar estado — fatia local do GUB-017 |
| [Frente 45 (leitura somente leitura em `review show` sem criar estado — fatia local do GUB-017)](#registro-da-frente-45-leitura-somente-leitura-em-review-show-sem-criar-estado-fatia-local-do-gub-017) | 45 | leitura somente leitura em `review show` sem criar estado — fatia local do GUB-017 |
| [Frente 46 (leitura somente leitura em `task show` sem criar estado — fatia local do GUB-004)](#registro-da-frente-46-leitura-somente-leitura-em-task-show-sem-criar-estado-fatia-local-do-gub-004) | 46 | leitura somente leitura em `task show` sem criar estado — fatia local do GUB-004 |
| [Frente 47 (leitura somente leitura em `runtime status` sem criar estado — fatia local do GUB-017)](#registro-da-frente-47-leitura-somente-leitura-em-runtime-status-sem-criar-estado-fatia-local-do-gub-017) | 47 | leitura somente leitura em `runtime status` sem criar estado — fatia local do GUB-017 |
| [frente Trilha B — Portão P8: retry automático em perfil real (GUB-005)](#registro-da-frente-trilha-b-portão-p8-retry-automático-em-perfil-real-gub-005) | Trilha B | — |
| [Frente 48 (leitura somente leitura em `skill validate` sem criar estado — fatia local do GUB-011)](#registro-da-frente-48-leitura-somente-leitura-em-skill-validate-sem-criar-estado-fatia-local-do-gub-011) | 48 | leitura somente leitura em `skill validate` sem criar estado — fatia local do GUB-011 |
| [Frente 49 (avaliação local de evidência para integração — fatias locais do GUB-009/GUB-010)](#registro-da-frente-49-avaliação-local-de-evidência-para-integração-fatias-locais-do-gub-009gub-010) | 49 | avaliação local de evidência para integração — fatias locais do GUB-009/GUB-010 |
| [Frente 50 (resolução local de capabilities e orçamento — fatia do GUB-014)](#registro-da-frente-50-resolução-local-de-capabilities-e-orçamento-fatia-do-gub-014) | 50 | resolução local de capabilities e orçamento — fatia do GUB-014 |
| [Frente 51 (proposta estruturada de decomposição do plano — fatia local do GUB-004)](#registro-da-frente-51-proposta-estruturada-de-decomposição-do-plano-fatia-local-do-gub-004) | 51 | proposta estruturada de decomposição do plano — fatia local do GUB-004 |
| [Frente 52 (diagnóstico local de lacunas legadas auditáveis — fatia do GUB-017)](#registro-da-frente-52-diagnóstico-local-de-lacunas-legadas-auditáveis-fatia-do-gub-017) | 52 | diagnóstico local de lacunas legadas auditáveis — fatia do GUB-017 |
| [Frente 53 (brief local somente leitura do Context Bridge — fatia do GUB-015)](#registro-da-frente-53-brief-local-somente-leitura-do-context-bridge-fatia-do-gub-015) | 53 | brief local somente leitura do Context Bridge — fatia do GUB-015 |
| [Frente 54 (tracing local por `correlation_id` — fatia do GUB-017)](#registro-da-frente-54-tracing-local-por-correlation_id-fatia-do-gub-017) | 54 | tracing local por `correlation_id` — fatia do GUB-017 |
| [Frente 55 (alertas operacionais locais — fatia do GUB-017)](#registro-da-frente-55-alertas-operacionais-locais-fatia-do-gub-017) | 55 | alertas operacionais locais — fatia do GUB-017 |
| [Frente 56 (materialização validada da decomposição em planos draft — GUB-004)](#registro-da-frente-56-materialização-validada-da-decomposição-em-planos-draft-gub-004) | 56 | materialização validada da decomposição em planos draft — GUB-004 |
| [Frente 57 (reserva local persistida de orçamento do roteador — GUB-014)](#registro-da-frente-57-reserva-local-persistida-de-orçamento-do-roteador-gub-014) | 57 | reserva local persistida de orçamento do roteador — GUB-014 |
| [Frente 58 (revisão/edição validada de plano draft — GUB-004)](#registro-da-frente-58-revisãoedição-validada-de-plano-draft-gub-004) | 58 | revisão/edição validada de plano draft — GUB-004 |
| [Frente 59 (baixa/release local auditável da reserva — GUB-014)](#registro-da-frente-59-baixarelease-local-auditável-da-reserva-gub-014) | 59 | baixa/release local auditável da reserva — GUB-014 |
| [Frente 60 (relatório local agregado de custo reportado — GUB-017)](#registro-da-frente-60-relatório-local-agregado-de-custo-reportado-gub-017) | 60 | relatório local agregado de custo reportado — GUB-017 |
| [Frente 61 (consumo parcial local auditável da reserva — GUB-014)](#registro-da-frente-61-consumo-parcial-local-auditável-da-reserva-gub-014) | 61 | consumo parcial local auditável da reserva — GUB-014 |
| [Frente 62 (registro local de work request via Context Bridge — GUB-015)](#registro-da-frente-62-registro-local-de-work-request-via-context-bridge-gub-015) | 62 | registro local de work request via Context Bridge — GUB-015 |
| [Frente 63 (leitura local do work request pelo produtor endereçado — GUB-015)](#registro-da-frente-63-leitura-local-do-work-request-pelo-produtor-endereçado-gub-015) | 63 | leitura local do work request pelo produtor endereçado — GUB-015 |
| [Frente 64 (análise de risco estruturada de plano persistido — GUB-004)](#registro-da-frente-64-análise-de-risco-estruturada-de-plano-persistido-gub-004) | 64 | análise de risco estruturada de plano persistido — GUB-004 |
| [Frente 65 (decisão local do produtor sobre work request — GUB-015)](#registro-da-frente-65-decisão-local-do-produtor-sobre-work-request-gub-015) | 65 | decisão local do produtor sobre work request — GUB-015 |
| [Frente 66 (transformação de pedido aceito em plano draft do líder — GUB-015/GUB-004)](#registro-da-frente-66-transformação-de-pedido-aceito-em-plano-draft-do-líder-gub-015gub-004) | 66 | transformação de pedido aceito em plano draft do líder — GUB-015/GUB-004 |
| [Frente 67 (projeção local somente leitura do teto efetivo da reserva — GUB-014)](#registro-da-frente-67-projeção-local-somente-leitura-do-teto-efetivo-da-reserva-gub-014) | 67 | projeção local somente leitura do teto efetivo da reserva — GUB-014 |
| [Frente 68 (comentário local do produtor endereçado sobre work request — GUB-015)](#registro-da-frente-68-comentário-local-do-produtor-endereçado-sobre-work-request-gub-015) | 68 | comentário local do produtor endereçado sobre work request — GUB-015 |
| [Frente 69 (leitura local dos comentários do pedido pelo par exato — GUB-015)](#registro-da-frente-69-leitura-local-dos-comentários-do-pedido-pelo-par-exato-gub-015) | 69 | leitura local dos comentários do pedido pelo par exato — GUB-015 |
| [Frente 70 (leitura local da decisão do pedido pelo par exato — GUB-015)](#registro-da-frente-70-leitura-local-da-decisão-do-pedido-pelo-par-exato-gub-015) | 70 | leitura local da decisão do pedido pelo par exato — GUB-015 |
| [Frente 71 (leitura local do vínculo de plano do pedido pelo par exato — GUB-015)](#registro-da-frente-71-leitura-local-do-vínculo-de-plano-do-pedido-pelo-par-exato-gub-015) | 71 | leitura local do vínculo de plano do pedido pelo par exato — GUB-015 |
| [Frente 72 (caos/recuperação offline das listagens do Context Bridge — GUB-015/GUB-017, Camada 2 item f)](#registro-da-frente-72-caosrecuperação-offline-das-listagens-do-context-bridge-gub-015gub-017-camada-2-item-f) | 72 | caos/recuperação offline das listagens do Context Bridge — GUB-015/GUB-017, Camada 2 item f |
| [Frente 73 (conformidade estrita contracts/docs/src — GUB-017, Camada 2 item g)](#registro-da-frente-73-conformidade-estrita-contractsdocssrc-gub-017-camada-2-item-g) | 73 | conformidade estrita contracts/docs/src — GUB-017, Camada 2 item g |
| [Frente 74 (ergonomia/observabilidade da CLI — `--output json` em doctor e ledger summary/freshness/list, GUB-017, Camada 2 item h)](#registro-da-frente-74-ergonomiaobservabilidade-da-cli---output-json-em-doctor-e-ledger-summaryfreshnesslist-gub-017-camada-2-item-h) | 74 | ergonomia/observabilidade da CLI — `--output json` em doctor e ledger summary/freshness/list, GUB-017, Camada 2 item h |
| [Frente 75 (ergonomia/observabilidade da CLI — `--output json` agrupado nos diagnósticos read-only restantes, GUB-017, Camada 2 item h)](#registro-da-frente-75-ergonomiaobservabilidade-da-cli---output-json-agrupado-nos-diagnósticos-read-only-restantes-gub-017-camada-2-item-h) | 75 | ergonomia/observabilidade da CLI — `--output json` agrupado nos diagnósticos read-only restantes, GUB-017, Camada 2 item h |
| [Frente 76 (caos offline sobre as reservas de orçamento)](#registro-da-frente-76-caos-offline-sobre-as-reservas-de-orçamento) | 76 | caos offline sobre as reservas de orçamento |
| [Frente 77 (caos offline sobre os planos persistidos)](#registro-da-frente-77-caos-offline-sobre-os-planos-persistidos) | 77 | caos offline sobre os planos persistidos |
| [Frente 78 (caos offline sobre as sessões de runtime persistidas)](#registro-da-frente-78-caos-offline-sobre-as-sessões-de-runtime-persistidas) | 78 | caos offline sobre as sessões de runtime persistidas |
| [Frente 79 (caos offline sobre gate checks e reviews persistidos)](#registro-da-frente-79-caos-offline-sobre-gate-checks-e-reviews-persistidos) | 79 | caos offline sobre gate checks e reviews persistidos |
| [Frente 80 (caos offline sobre execution reports persistidos)](#registro-da-frente-80-caos-offline-sobre-execution-reports-persistidos) | 80 | caos offline sobre execution reports persistidos |
| [Frente 81 (caos offline sobre runner runs persistidos)](#registro-da-frente-81-caos-offline-sobre-runner-runs-persistidos) | 81 | caos offline sobre runner runs persistidos |
| [Frente 82 (caos offline sobre metadados de worktree gerenciado)](#registro-da-frente-82-caos-offline-sobre-metadados-de-worktree-gerenciado) | 82 | caos offline sobre metadados de worktree gerenciado |
| [Frente 83 (caos offline sobre o Event Ledger persistido)](#registro-da-frente-83-caos-offline-sobre-o-event-ledger-persistido) | 83 | caos offline sobre o Event Ledger persistido |
| [Frente 84 (caos offline sobre os locks persistidos da inspeção de recuperação)](#registro-da-frente-84-caos-offline-sobre-os-locks-persistidos-da-inspeção-de-recuperação) | 84 | caos offline sobre os locks persistidos da inspeção de recuperação |
| [Frente 85 (caos offline sobre o estado persistido do supervisor local de backoff)](#registro-da-frente-85-caos-offline-sobre-o-estado-persistido-do-supervisor-local-de-backoff) | 85 | caos offline sobre o estado persistido do supervisor local de backoff |
| [Frente 86 (caos offline sobre os catálogos locais YAML da raiz do estado)](#registro-da-frente-86-caos-offline-sobre-os-catálogos-locais-yaml-da-raiz-do-estado) | 86 | caos offline sobre os catálogos locais YAML da raiz do estado |
| [Frente 87 (caos offline sobre a config raiz e o registry de workspaces)](#registro-da-frente-87-caos-offline-sobre-a-config-raiz-e-o-registry-de-workspaces) | 87 | caos offline sobre a config raiz e o registry de workspaces |
## Estado atual e próximos candidatos — registros arquivados (até a Frente 87)
### Registro da frente GUB-003

- Branch: `feat/gub-003-envelope-contract`; worktree:
  `.Codex/worktrees/feat-gub-003-envelope-contract`.
- PR: [#27](https://github.com/maurilio-vilela/gubern/pull/27). Os checks remotos do commit de
  implementação passaram em Node.js 22, 24 e 26 e no GitGuardian antes do commit de handoff.
  Confirme o estado atual da PR antes de integrar ou retomá-la.
- A PR #9 não foi alterada pela frente GUB-003; sua reconciliação foi isolada na Frente 2.
- Riscos residuais de GUB-003: envelopes locais malformados ou legados fora do contrato atual
  falham fechados até correção manual; plano e Event Ledger continuam sem transação ACID única;
  planner, dispatch durável, providers, gateway autenticado e control plane remoto seguem
  pendentes.

### Registro da Frente 2

- PR: [#9](https://github.com/maurilio-vilela/gubern/pull/9); branch:
  `docs/mundo-das-dunas-integration-model`; worktree:
  `.Codex/worktrees/docs-mundo-das-dunas-integration-model`.
- O merge `47cd3de` reconcilia a branch com o `main` `106e62d`. A resolução preserva a linha
  GUB-002 do `main` e a expansão GUB-024 da PR. O conteúdo reconciliado fica limitado a
  `README.md`, `docs/11-initial-backlog.md` e
  `docs/23-mundo-das-dunas-domain-and-integration-contract.md`; este handoff é o único registro
  operacional adicional.
- Os gates locais passaram com 104/104 testes, typecheck, build e validação do blueprint. Os
  checks remotos de `47cd3de` passaram em Node.js 22, 24 e 26 e no GitGuardian. O HEAD com este
  handoff também deve estar verde antes da integração da PR.
- A entrega é exclusivamente documental: nenhum módulo, endpoint, runtime ou integração
  Dialogix/FIRMVS passa a ser declarado implementado. Antes de usar o contrato em código, o
  líder técnico do FIRMVS deve validá-lo contra schemas, APIs e módulos reais. A coexistência
  de `docs/23-quality-gates.md` com o novo documento de número 23 permanece uma ambiguidade de
  numeração, sem colisão de arquivo, e não foi alterada nesta frente.
- Nenhuma outra PR aberta foi alterada. Não houve mudança de autorização, isolamento,
  credenciais, dados de clientes ou efeitos externos de negócio.

### Registro da Frente 3/13

- Branch: `feat/gub-005-durable-dispatch-recovery`; worktree:
  `.Codex/worktrees/feat-gub-005-durable-dispatch-recovery`.
- PR: [#28](https://github.com/maurilio-vilela/gubern/pull/28). O commit de desenho `e01e36d`
  passou por typecheck, build, 104/104 testes, validação do blueprint e `git diff --check`.
  Confirme os checks remotos do HEAD final desta PR antes de integrá-la.
- A entrega é exclusivamente documental: ADR-0027 e `docs/37-durable-local-dispatch-recovery.md`
  fecham o desenho e a Definition of Ready da menor fatia de recuperação local. A matriz R1–R12
  exige restart real, replay, idempotência, recuperação explícita para `interrupted`, fencing,
  reparo do ledger e prova de ausência de novos dispatches/efeitos.
- Duas revisões independentes somente leitura foram incorporadas: evento `started` antes do host,
  lock de mutação por sessão, `limits` persistidos, autoridade do registro sobre memória/eventos e
  namespace `runtime:v2:*` para não alterar replays históricos da ADR-0025.
- Nenhum código de produção, Task Envelope, protocolo NDJSON, lifecycle, sandbox, lock ou Event
  Ledger foi alterado. Não houve provider worker, rede, credenciais, grants, efeitos externos,
  mudança de autorização ou impacto multi-workspace. Nenhum runtime/provider GUBERN foi executado;
  custo dos modelos do ambiente de desenvolvimento não é instrumentado.
- Riscos residuais: locks residuais e corrupção externa do ledger exigem ação manual; sessões v1
  não finais não recebem migração automática; terminais v1 não deduplicam uma nova chamada v2
  explícita. GUB-005 permanece parcial; retry/reconnect após `interrupted` não pertencem à fatia.

### Registro da Frente 4/13

- Branch: `feat/gub-005-runtime-session-v2-recovery`; worktree:
  `.Codex/worktrees/feat-gub-005-runtime-session-v2-recovery`. A branch partiu de `origin/main`
  em `062cd98`, merge da PR #28 autorizado explicitamente pelo operador e integrado antes desta
  frente. PR da implementação: [#29](https://github.com/maurilio-vilela/gubern/pull/29), a partir
  do commit `5273c27`. Confirme os checks/estado atuais antes de integrá-la.
- Entrega: identidade v2 antes do host, evento `started` durável antes do spawn, replay sem novo
  probe/spawn, `runtime recover --confirm-process-stopped yes`, fencing contra finalização tardia,
  reparo de eventos `runtime:v2:*`, diagnóstico de locks `runtime-session` e contrato
  `contracts/runtime-session.schema.json`. Task Envelope, protocolo NDJSON, transições do scheduler,
  perfis de runner e sandbox não foram alterados.
- Validações locais finais: baseline 104/104 sobre `062cd98`; após a implementação,
  `npm run check` passou com 116/116 testes, typecheck e build verdes;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` passaram.
- A matriz R1–R12 está coberta por testes focados e por dois processos CLI separados com worker
  fake local sem rede. O fixture de restart injeta um host fake no `runCli` e **não exercita
  Bubblewrap**: a execução sandboxed real não foi verificada neste ambiente, onde o probe real de
  Bubblewrap/`prlimit` falhou fechado. Nenhum provider, rede, credencial, grant ou estado real do
  usuário foi acessado; os efeitos ficaram em diretórios temporários de teste.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso cross-workspace novo, nenhum
  grant validado e nenhuma autoridade ampliada. A confirmação de processo parado continua uma
  declaração do operador; PID não participa do fence. GUB-005 permanece parcial.
- Riscos residuais: lock de mutação residual e cadeia de ledger inválida exigem inspeção manual;
  falha de I/O após rename pode deixar ausência ou presença incerta até a releitura; sessões v1 não
  finais exigem reconciliação manual; terminais v1 não deduplicam retroativamente uma chamada v2;
  effects de worker arbitrário não têm exactly-once. Uma revisão independente somente leitura foi
  delegada, mas não pôde concluir por limite de uso do pool Go; a auditoria final foi feita pelo
  agente principal a partir da ADR-0027, do diff e dos testes.

### Registro da Frente 5/13

- Branch: `docs/gub-005-retry-after-interrupted-design`; worktree:
  `.Codex/worktrees/docs-gub-005-retry-after-interrupted`. A branch empilha sobre
  `feat/gub-005-runtime-session-v2-recovery` em `f207941` (Frente 4/PR #29), sem merge: a PR #29
  foi confirmada aberta, `MERGEABLE`, com checks `validate (22)`, `validate (24)`, `validate (26)`
  e GitGuardian verdes em 2026-12-14; integrá-la continua exigindo autorização explícita do
  operador, não concedida nesta frente. A PR desta frente deve usar a branch da Frente 4 como base
  até ela ser integrada.
- Entrega exclusivamente documental (commit `d33f067`): ADR-0028 e
  `docs/38-runtime-retry-after-interrupted.md` fecham o desenho e a Definition of Ready da menor
  fatia de nova tentativa após `interrupted`. Ponteiros atualizados em `docs/37` (seção 9),
  `docs/22`, `docs/11`, `docs/25`, `README.md`, índice de ADRs e lista exigida de
  `scripts/validate-blueprint.sh`. Nenhum código de produção, contrato, protocolo NDJSON, lifecycle,
  sandbox ou ledger foi alterado, e nenhum comando `runtime`/`retry` foi executado sobre estado
  real: a operação desenhada ainda não existe.
- Decisão central: retry é operação separada e singular por sessão anterior `interrupted` válida,
  com o mesmo `request_sha256`, duas confirmações literais frescas
  (`--confirm-process-stopped yes` e `--confirm-unknown-effects yes`), identidade de tentativa v3
  (`attempt_id`/`attempt_number`/`retry_of_session_id`), locks residuais fail-closed sem limpeza e
  auditoria `runtime:v3:*`. `runtime run` nunca retrya implicitamente e passa a relatar a tentativa
  mais recente da cadeia.
- Evidência de exploração: leitura somente leitura com `opencode/deepseek-v4.1-flash-free`
  confirmou, com citações, que o worker recebe só envelope e novo `session_id` (sem `dispatch_id`
  nem chave de efeitos), que `findRuntimeDispatch` é o único ponto de multiplicidade por
  `dispatch_id`, e que os locks de execução/mutação são não bloqueantes e sem limpeza automática
  (ADR-0022/ADR-0024). A primeira delegação ao `explore` falhou por limite da janela Go de 5h; a
  leitura foi refeita pelo modelo free indicado pelo operador, sem leitura de segredos.
- Validações locais: `npm run check` passou com 116/116 testes (typecheck e build incluídos);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` passaram sobre o desenho.
- Impacto de segurança/autorização e multi-workspace: nenhum. Nenhum acesso cross-workspace,
  grant, credencial, rede, provider ou estado real do usuário; nenhuma autoridade ampliada. O
  desenho não autoriza implementação, merge da PR #29, retry automático ou reconnect.
- Riscos residuais: efeitos de worker arbitrário continuam sem exactly-once (a tentativa anterior
  pode ter produzido efeitos desconhecidos que a nova repete — por isso a confirmação separada);
  locks residuais e cadeias inválidas continuam exigindo inspeção manual; a cadeia v3 e os vetores
  de `attempt_id` ainda não têm implementação nem testes. GUB-005 permanece parcial.

### Registro da Frente 6/13

- Branch: `feat/gub-005-runtime-retry-after-interrupted`; worktree:
  `.Codex/worktrees/feat-gub-005-runtime-retry-after-interrupted`, criada de
  `origin/docs/gub-005-retry-after-interrupted-design` (`6693bd5`, Frente 5). PR
  [#31](https://github.com/maurilio-vilela/gubern/pull/31) empilhada nessa base (que empilha a
  PR #29/Frente 4): a PR #29 foi confirmada **aberta, `MERGEABLE` e não integrada**, com checks
  `validate (22)`, `validate (24)`, `validate (26)` e GitGuardian verdes em `f207941`;
  integrá-la (e as demais) continua exigindo autorização explícita do operador, não concedida
  nesta frente. A PR #31 deve manter a branch da Frente 5 como base até a pilha ser integrada
  na ordem #29 → #30 → #31.
- Entrega (commit de implementação `763f697`): `runtime retry` singular com as duas confirmações
  literais `yes`, identidade v3 em cadeia (`attempt_id` determinístico com vetor fixo em teste,
  `attempt_number`, `retry_of_session_id`), `resolveRuntimeAttemptChain` fail-closed (base v2
  única, elos `interrupted`, fingerprint constante), replay do retry e de `runtime run` sobre a
  tentativa mais recente sem probe/spawn, `recover`/`finish`/`status` generalizados para v2/v3,
  auditoria `runtime:v3:*` com comparação estrita no ledger, contrato `sessionV3` e ajuda/uso da
  CLI. Ordem obrigatória da seção 5.2 de `docs/38` seguida no adapter (o CLI valida as flags
  antes de ler a sessão anterior apenas para localizar a tarefa; o adapter revalida tudo nessa
  ordem). Task Envelope, NDJSON, scheduler, perfis/sandbox, ledger histórico e
  `recovery-inspection.ts` não foram alterados.
- Orquestração (regra temporária do operador): as duas primeiras delegações sem modelo fixado
  falharam com o limite de 5h do OpenCode Go; a leitura foi refeita pelo `explore` com
  `opencode/deepseek-v4.1-flash-free` explícito (confirmou write set, matriz N1–N12 e que
  `findRuntimeDispatch` é o único ponto de multiplicidade). Os testes foram escritos pelo
  `general` na reserva free `opencode/mimo-v2.6-flash-free` (a tentativa com
  `muse-ember-1.1-free` falhou por `tool_choice` não suportado no provider); o agente principal
  auditou o diff arquivo a arquivo e refez os gates. Nenhum segredo foi lido ou delegado.
- Validações locais sobre `763f697`: baseline 116/116 sobre `6693bd5`; após a implementação,
  `npm run check` passou com **129/129** testes (typecheck e build incluídos);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` passaram. A matriz N1–N12 está em
  `test/runtime-recovery.test.ts` (+ comparação estrita v3 em `test/event-ledger.test.ts`) e o
  cenário de processo CLI separado (kill real → recover → retry sem confirmações negado →
  retry `yes`/`yes` → replay, sem sessão/efeito duplicados) em `test/runtime-restart.test.ts`.
  O fixture de restart injeta host fake no `runCli` e **não exercita Bubblewrap**: a execução
  sandboxed real continua não verificada neste ambiente (probe real indisponível), como na
  Frente 4. Nos cenários N4/N10/restart o teste remove manualmente o lock de execução
  residual para simular o operador que confirmou o término (o host fake ainda está pendente
  exercitando a corrida tardia contra o fence); a prova de que o retry nunca remove locks
  sozinho é o N8. Checks remotos exibidos na PR #31: GitGuardian `SUCCESS`; o workflow
  `validate` não aparece para PR empilhada fora da `main` (mesmo padrão da PR #30) — confirme-o
  quando a base integrar. Confirme o estado atual da PR antes de integrar.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso cross-workspace, grant,
  credencial, rede, provider ou estado real do usuário; nenhuma autoridade ampliada. O retry
  exige o mesmo fingerprint (`dispatch_id`/`request_sha256`) da sessão anterior e as duas
  declarações literais do operador; locks residuais bloqueiam e permanecem para inspeção.
- Riscos residuais: efeitos de worker arbitrário continuam sem exactly-once (a confirmação
  `--confirm-unknown-effects yes` é a fronteira explícita desse risco); lock de execução
  residual de processo morto exige remoção manual do operador após confirmação; cadeias
  inválidas e ledger corrupto exigem inspeção manual; sessões v1 não são retryable. GUB-005
  permanece parcial.

### Registro da Frente 7/13

- Branch: `docs/worker-effect-identity-design`; worktree:
  `.Codex/worktrees/docs-worker-effect-identity`, empilhada no tip da Frente 6
  (`eda1e83`, branch da PR #31). Commit de desenho: `d448a02`.
- Pilha confirmada em 2026-12-14 via `gh pr view`: PR #29 OPEN, base `main`, `CLEAN`/
  `MERGEABLE`, checks `validate (22/24/26)` e GitGuardian `SUCCESS`; PR #30 OPEN, base na
  branch da #29, `CLEAN`/`MERGEABLE`, GitGuardian `SUCCESS` (sem `validate` no rollup);
  PR #31 OPEN, base na branch da #30, `CLEAN`/`MERGEABLE`, GitGuardian `SUCCESS` (sem
  `validate` no rollup). **Nenhum merge foi executado pela Frente 7:** cada integração
  exige autorização explícita do operador para a ação exata. Ordem de integração:
  #29 → #30 → #31. Revalidar os checks de `validate` das PRs #30/#31 no momento de cada merge.
- A entrega é exclusivamente documental: ADR-0029 e `docs/39` fecham o desenho e a
  Definition of Ready do contrato de identidade durable de efeitos do worker — revisão
  aditiva `gubern.runtime.v2` opt-in por perfil, `effect_scope` estável por dispatch
  entregue ao worker, chaves por operação validadas pelo parser, journal cooperativo do
  worker, reconciliação obrigatória em retry, sessão v4/`runtime:v4:*` e matriz E1–E12.
  A ADR-0011 permanece vigente para o v1 e é sucedida parcialmente apenas quanto ao
  versionamento do protocolo. Nenhum código de produção, schema, Task Envelope, lifecycle,
  sandbox ou ledger foi alterado; nenhum worker/provider foi executado.
- Probe verificado no ambiente desta frente: `/usr/bin/bwrap` e `/usr/bin/prlimit`
  presentes; `npm run check` passou com 129/129 testes e zero skips neste host Linux, o
  que exercita o runner com os binários reais do sandbox. Isso **não** comprova a
  execução pelo adapter com worker fake atrás do sandbox real, que permanece pendente
  como item E12 da Frente 8; nenhum sandbox é declarado suportado além da evidência do
  runner registrada aqui.
- Orquestração: a delegação inicial ao `explore` falhou pelo limite de 5h do OpenCode Go;
  conforme a regra temporária abaixo, a Frente 7 foi executada diretamente pelo agente
  principal free, sem subagentes pagos.
- Riscos residuais: merges da pilha pendentes de autorização explícita; PRs #30/#31 sem
  `validate` remoto no rollup atual; protocolo v2 sem worker real; retry automático
  continua proibido e GUB-005 permanece parcial.

### Registro da Frente 8/13

- Branch: `feat/gub-005-worker-effect-identity`; worktree:
  `.Codex/worktrees/feat-gub-005-worker-effect-identity`, empilhada no tip da Frente 7
  (`7703eab`, branch da PR #32, base empilhada equivalente confirmada). PR:
  [#33](https://github.com/maurilio-vilela/gubern/pull/33), base
  `docs/worker-effect-identity-design`. **Nenhum merge foi executado:** cada integração
  da pilha (#29 → #30 → #31 → #32 → #33) exige autorização explícita do operador para a
  ação exata; revalidar os checks de `validate` das PRs empilhadas no momento de cada merge.
- Entrega: protocolo `gubern.runtime.v2` opt-in por perfil (`protocol_version` opcional,
  ausente = 1, fora do `request_sha256`, comparado contra o registry), `effect_scope`
  canônico estável por dispatch, `effect_key` validada pelo parser, journal cooperativo
  do fake, reconciliação obrigatória como primeiro frame de retry v2 (completed nunca
  reexecutado; failed uma vez; unknown bloqueado), sessão v4 base/retry com
  `runtime:v4:*` incluindo evento próprio `reconciled` reparável a partir do resumo
  persistido na sessão, e `effect_attestation` restrito a retry v4 reconciliado
  terminado por result válido. Perfil v1 mantém o wire byte-idêntico. Decisões fixadas
  em `docs/39` §§4–7 e registro em `docs/39` §10. Exceção mínima registrada: parsing
  opcional de `protocol_version` em `src/sandbox-runner.ts` (sem mudança de execução
  sandboxed) e impressão do protocolo derivado da sessão em `src/cli.ts`.
- Matriz E1–E12 coberta em `test/runtime-effect-identity.test.ts` e no cenário E7/E3 de
  restart real de processo CLI em `test/runtime-restart.test.ts`. Validação local:
  `npm run check` com 145 testes (144 pass, 1 skip registrado do E12), blueprint e
  `git diff --check` verdes. **E12 neste ambiente:** `bwrap`/`prlimit` presentes, mas
  `probeSandboxTools` indisponível (criação de namespaces sob `RLIMIT_NPROC` falha
  contra a contagem do kernel para o UID, invisível no `/proc` do container); o teste
  registra o skip com o motivo, sem alegar suporte de sandbox pelo adapter. Em host com
  probe disponível o mesmo teste executa o fake real atrás do sandbox.
- Orquestração: leituras delegadas ao `explore` free
  (`opencode/deepseek-v4.1-flash-free`, após falha do pool Go por limite de 5h) concluíram
  o handoff e o mapa de código. O lote do adapter delegado ao `general`
  (`opencode/mimo-v2.6-flash-free`) atingiu o limite de passos sem editar arquivos,
  entregando plano preciso por linha; o agente principal implementou os lotes B/C a
  partir dele e auditou cada diff antes de commitar. Nenhum segredo foi enviado a
  subagentes.
- Nenhuma mudança de Task Envelope, transições do scheduler, execução de sandbox,
  RBAC/grants/credenciais/egress ou autoridade; nenhum provider worker, rede ou efeito
  externo. GUB-005 permanece parcial; exatamente-once vale somente para o fake contratual.

### Registro da Frente 9/13

- Branch: `docs/gub-005-front9-integration-handoff`; worktree:
  `.Codex/worktrees/docs-gub-005-front9-integration-handoff`, a partir de `origin/main`
  (`bc699e3`, já integrada). PR deste registro aberta contra a `main`; o merge dela não
  foi autorizado nesta sessão.
- Definição: nenhuma Frente 9/13 estava definida nos documentos versionados. O operador
  definiu nesta sessão que a Frente 9/13 é a integração da pilha #29 → #30 → #31 → #32 →
  #33, sem feature nova, a partir do tip empilhado (#33), com merges sequenciais
  autorizados explicitamente para essas cinco ações exatas e parada imediata em falha ou
  conflito. Nenhum outro merge, push ou apagamento de branch foi autorizado ou executado;
  as branches de origem das PRs permanecem intactas.
- Integração executada com merge commits travados no head exato de cada PR
  (`--match-head-commit`): #29 `f207941` → merge `c5e666e`; #30 `6693bd5` → merge
  `eeec08a`; #31 `eda1e83` → merge `d5421b5`; #32 `7703eab` → merge `cf09724`; #33
  `672538c` → merge `bc699e3`. Cada PR foi retargetada para `main` após o merge da
  anterior (via REST API, porque `gh pr edit` falha no campo depreciado do Projects
  classic). A árvore final da `main` é idêntica à árvore do head da #33
  (`git diff origin/main 672538c` vazio): a integração não alterou conteúdo.
- Validação: antes dos merges, o tip #33 foi validado localmente com `npm run check`
  (145 testes: 144 pass, 1 skip registrado do E12) e blueprint verdes. O workflow
  `Documentation and CLI validation` rodou verde na `main` após cada merge, em Node
  22/24/26 (runs `49421031173`, `49421138778`, `49421257908`, `49421402344`,
  `49421529171`). Antes do retarget, as PRs empilhadas #30–#33 exibiam apenas o
  GitGuardian no rollup (o workflow dispara em PR para `main` e em push para `main`, e
  retarget não redispara); a revalidação completa ocorreu no push pós-merge de cada uma.
- Orquestração: a leitura de handoff, estado git e PRs foi delegada ao `explore` free
  (`opencode/deepseek-v4.1-flash-free`); o agente principal executou a auditoria e todas
  as operações de git/GitHub desta frente. Nenhum segredo foi enviado a subagentes.
- Limites e riscos residuais: nenhuma mudança de código, contrato, autorização,
  multi-workspace, Task Envelope ou autoridade nesta frente — apenas os cinco merges
  autorizados e este registro. GUB-005 permanece parcial e exactly-once vale somente
  para o fake contratual; o E12 segue com skip neste host (probe real
  `bwrap`/`prlimit` indisponível para o adapter), sem alegação de sandbox verificado.
  Retry automático/backoff, reconnect/resume (GUB-016), provider worker (GUB-008) e
  gateway autenticado (GUB-013) seguem fora de escopo e exigem definição própria do
  operador. O checkout principal local estava atrasado em relação a `origin/main` e sujo
  (`AGENTS.md` modificado e `AGENTS.mdOB` não rastreado); não foi tocado nesta frente e
  deve ser reconciliado pelo operador antes de ser reutilizado.

### Registro da Frente 10/13

- Branch: `docs/gub-005-front10-automatic-retry-design`; worktree:
  `.Codex/worktrees/docs-gub-005-front10-automatic-retry-design`, a partir de
  `origin/main` `f445772` (merge da PR #34, head `b2890e9`, autorizado
  explicitamente pelo operador nesta sessão e executado com
  `--match-head-commit` travado nesse head; a branch de origem da PR #34 permanece
  intacta). PR deste desenho aberta contra a `main`; o merge dela não foi
  autorizado nesta sessão.
- Definição: nenhuma Frente 10/13 estava definida nos documentos versionados. O
  operador definiu nesta sessão que a Frente 10/13 é somente o desenho/ADR do
  retry automático (orçamento/backoff), sem implementação, com os limites:
  nenhuma mudança de autoridade/RBAC/grants/Task Envelope; nenhuma alegação de
  exactly-once fora do fake contratual nem de GUB-005 completo; compatibilidade
  v1 intacta; sem rede/provider/egress; aceite pelos gates do repositório; base na
  `main` integrada via merge da PR #34. O checkout principal local (atrasado, com
  `AGENTS.md` modificado e `AGENTS.mdOB` não rastreado) não foi tocado.
- Entrega: `docs/40` e ADR-0030 decidem o significado de “automático” sem daemon
  (decisão derivada dos registros, ocasionada por invocação do control plane),
  elegibilidade somente para cadeias v2 com ponta `interrupted` pós-`recover`,
  orçamento opt-in por perfil em [1, 3] (padrão 2) derivado da cadeia, backoff
  determinístico `min(900s, 30s × 2^(k−1))` sem jitter, portão fail-closed em que
  qualquer efeito `unknown` aborta antes dos efeitos e termina a cadeia, e a
  Definition of Ready/matriz A1–A12 da implementação futura (somente fake local).
  Registros em `README.md`, `scripts/validate-blueprint.sh`, `docs/25` e ponteiros
  em `docs/38`/`docs/39`. Nenhum arquivo de `src/`, `test/`, `contracts/` ou
  `config/` foi alterado e nenhum comando ou flag é alegado como existente.
- Validação: `npm run check` neste worktree com 145 testes (144 pass, 1 skip
  registrado do E12 — probe real `bwrap`/`prlimit` indisponível para o adapter
  neste host, sem alegação de sandbox verificado); `bash
  ./scripts/validate-blueprint.sh` verde incluindo `docs/40`/ADR-0030; `git diff
  --check` verde. O `package-lock.json` gerado pelo `npm install` local deste
  worktree não é versionado e foi removido sem commit.
- Orquestração: a leitura inicial do handoff e do estado git/PRs foi delegada ao
  `explore` free; a definição da frente (objetivo, escopo/limites e base via merge
  da PR #34) foi confirmada com o operador antes de qualquer implementação; o
  agente principal executou a auditoria, as operações de git/GitHub (fetch, merge
  exato da PR #34, worktree dedicado), o desenho e os gates. Nenhum segredo foi
  enviado a subagentes.
- Limites e riscos residuais: esta ADR decide desenho, não autoriza código — o
  retry automático implementado continua inexistente/proibido até frente posterior
  sobre `docs/40` seção 7/8, primeiro sobre o fake local; a prova por worker real
  auditado de `docs/39` §9 continua pendente e o verde futuro sobre o fake não a
  substitui. GUB-005 permanece parcial e exactly-once vale somente para o fake
  contratual; o E12 segue com skip neste host. Promoção de
  `gubern.runtime.v2` a obrigatório, reconnect/resume (GUB-016), provider worker
  (GUB-008), gateway autenticado (GUB-013) e qualquer daemon seguem frentes
  separadas. O checkout principal local continua atrasado e sujo; deve ser
  reconciliado pelo operador antes de ser reutilizado.

### Registro da Frente 11/13

- Branch: `feat/gub-005-front11-automatic-retry`; worktree:
  `.Codex/worktrees/feat-gub-005-front11-automatic-retry`, a partir de
  `origin/main` `a9b5598` (merge da PR #35, head `5630c50`, autorizado
  explicitamente pelo operador nesta sessão e executado com
  `--match-head-commit` travado nesse head; a branch de origem da PR #35
  permanece intacta). PR desta implementação aberta contra a `main`; o merge
  dela não foi autorizado nesta sessão.
- Definição: nenhuma Frente 11/13 estava definida nos documentos versionados. O
  operador definiu nesta sessão que a Frente 11/13 é implementar o retry
  automático sobre o fake local executando `docs/40` seções 7/8 (matriz A1–A12),
  com o write set dessas seções acrescido da exceção mínima de parsing da
  política em `src/sandbox-runner.ts`, nomes fixados (`runtime auto-retry`,
  bloco `automatic_retry.max_automatic_attempts`, marcação
  `retry_trigger: "automatic"`), sem mudança de autoridade/RBAC/grants/Task
  Envelope, sem rede/provider/egress/daemon/reconnect/worker real, e base na
  `main` integrada via merge da PR #35. A continuação nesta mesma sessão (em vez
  do `/new` do Hard Stop) foi instrução expressa do operador. O checkout
  principal local (atrasado, com `AGENTS.md` modificado e `AGENTS.mdOB` não
  rastreado) não foi tocado.
- Entrega: comando `runtime auto-retry` (opções fechadas `--config`/`--profile`,
  sem confirmações manuais) sobre o núcleo compartilhado com o retry manual;
  elegibilidade somente para cadeias v2 com ponta `interrupted` pós-`recover`;
  orçamento opt-in [1, 3] (padrão 2) derivado da cadeia e relido sob lock;
  backoff determinístico sem jitter com relógio injetável no adapter; portão em
  que `unknown` na reconciliação aborta antes de efeitos e termina a cadeia;
  trio estrito de origem automática na sessão v4 de retry e nos payloads
  `runtime:v4:*` (sem mudança de código no Event Ledger); parsing da política
  somente em `RunnerProfile`, com o bloco documentado no exemplo versionado.
  Registro completo em `docs/40` seção 12; ponteiros em `docs/22`, `docs/38`,
  `docs/39`, ADR-0030, `docs/25`, `docs/11`, `README.md` e blueprint/`docs/34`.
- Validação: `npm run check` neste worktree com 157 testes (156 pass, 1 skip
  registrado do E12 — probe real `bwrap`/`prlimit` indisponível para o adapter
  neste host, sem alegação de sandbox verificado ou de worker real);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes. A12 é o
  E12 existente e inalterado. O `package-lock.json` gerado pelo `npm install`
  local deste worktree não é versionado e foi removido sem commit.
- Orquestração: a leitura inicial do handoff, do estado git/PRs e do mapa de
  código foi delegada ao `explore` free (sessão nova); a definição da frente
  (objetivo, write set/exceção, nomes, limites e base via merge da PR #35) foi
  confirmada com o operador antes da implementação; o agente principal executou
  a auditoria, as operações de git/GitHub (fetch, merge exato da PR #35,
  worktree dedicado), a implementação multi-arquivo sequencial, os testes e os
  gates. Nenhum segredo foi enviado a subagentes.
- Limites e riscos residuais: a garantia vale somente para o worker fake
  contratual que implementa journal + reconciliação; workers v1/arbitrários/reais
  seguem sob o limite honesto de `docs/38` seção 8 e `docs/39` seção 6, e a prova
  por worker real auditado de `docs/39` §9 continua pendente — o verde sobre o
  fake não a substitui nem habilita perfis reais. GUB-005 permanece parcial; o
  E12 segue com skip neste host. Promoção de `gubern.runtime.v2` a obrigatório,
  reconnect/resume (GUB-016), daemon/supervisor, provider worker (GUB-008) e
  gateway autenticado (GUB-013) seguem frentes separadas. O checkout principal
  local continua atrasado e sujo; deve ser reconciliado pelo operador antes de
  ser reutilizado.

### Registro da Frente 12/13 (integração)

- Definição: nenhuma Frente 12/13 estava definida nos documentos
  versionados. O operador definiu nesta sessão, antes de qualquer escrita,
  que a Frente 12/13 é integrar a implementação da Frente 11/13 (PR #36) à
  `main` e que a Frente 13/13 é somente desenho da próxima candidata.
- Entrega: merge exato da PR #36
  (`feat/gub-005-front11-automatic-retry`, head
  `d065cf3d8534e44d08d5b279266fa9ae3b3dfee7`) na `main` pelo operador-agente
  com `--match-head-commit` travado nesse head; merge commit `75f60e7`.
  Antes do merge: checks `validate (22)`, `validate (24)`, `validate (26)`
  e GitGuardian verdes na PR e `npm run check` local no worktree da Frente
  11 com 157 testes (156 pass, 1 skip registrado do E12), working tree
  limpo e sincronizado com `origin/...`.
- Orquestração: leitura inicial do handoff (atualizado no worktree da
  Frente 11; o do checkout principal está desatualizado) e do estado
  git/PRs delegada ao `explore` free em sessão nova; o agente principal
  executou a confirmação de definição com o operador, a validação local do
  tip, o merge exato e a criação do worktree da Frente 13/13. Nenhum
  segredo foi enviado a subagentes; o checkout principal (atrasado 27
  commits, com `AGENTS.md` modificado e `AGENTS.mdOB` não rastreado) não
  foi tocado.

### Registro da Frente 13/13 (desenho do supervisor de backoff)

- Branch: `docs/gub-005-front13-backoff-supervisor-design`; worktree:
  `.Codex/worktrees/docs-gub-005-front13-backoff-supervisor-design`, a
  partir de `origin/main` `75f60e7` (merge da PR #36, Frente 12/13).
- Definição: operador fixou nesta sessão que a Frente 13/13 é somente
  desenho (docs), sem código, do daemon/supervisor de fundo que observe o
  vencimento do backoff sem redesenhar orçamento (opt-in [1, 3], padrão 2)
  nem o portão fail-closed de `unknown` da ADR-0030. A candidata nomeada
  pelo operador foi “daemon/supervisor de fundo para vencimento de
  backoff”, a de menor risco entre as candidatas do handoff (não exige
  worker real, não quebra compatibilidade v1 e não introduz
  reconnect/resume).
- Entrega: `docs/41` e ADR-0031 decidem o supervisor como
  observador-disparador que delega 100% ao caminho existente de
  `runtime auto-retry` — descoberta somente leitura de candidatas, tick
  sequencial/determinístico com relógio injetável, ciclo de vida explícito
  com instância única por estado e parada graciosa sem sinalizar workers,
  log local metadata-only fora do Event Ledger, comportamento fail-closed
  em falhas, Definition of Ready e matriz S1–S12 para a implementação
  futura. Ponteiros em `docs/22`, `docs/40`, `docs/11`, `docs/25`,
  `README.md` e blueprint/`docs/34`. Nenhum arquivo de `src/`, `test/`,
  `contracts/` ou `config/` foi alterado; nenhum comando, serviço ou
  processo de fundo foi criado, alegado como existente ou iniciado.
- Validação: ver o fechamento desta sessão (comandos e resultados no
  relatório/commit da frente). Limites residuais: o desenho não implementa
  nem prova nada em runtime — orçamento/backoff/portão continuam os da
  ADR-0030 valendo somente sobre o fake contratual; prova por worker real
  auditado (`docs/39` §9), promoção do v2 a obrigatório, reconnect/resume
  (GUB-016), provider worker (GUB-008) e gateway autenticado (GUB-013)
  seguem frentes separadas. GUB-005 permanece parcial; o E12 segue com
  skip neste host.
- Orquestração: leitura inicial delegada ao `explore` free (sessão nova);
  definição confirmada com o operador antes da implementação/integração
  (duas confirmações: Frentes 12+13 e candidata da 13); o agente principal
  executou diretamente o merge exato da PR #36, o worktree dedicado, o
  desenho multi-documento, a auditoria e os gates, sem delegar escritas
  ao `general` por se tratar de desenho/integração sob contrato, no mesmo
  padrão das Frentes 10/11. A execução das Frentes 12 e 13/13 numa única
  sessão foi instrução expressa do operador. Nenhum segredo foi enviado a
  subagentes.

### Registro da Frente 14/14 (implementação do supervisor de backoff)

- Branch: `feat/gub-005-front14-backoff-supervisor`; worktree:
  `.Codex/worktrees/feat-gub-005-front14-backoff-supervisor`, a partir de
  `origin/main` `dc4e806` (merge da PR #37, Frente 13/13).
- Base/sequência executada nesta sessão, conforme definição confirmada com
  o operador: (4) base reconciliada pela `main` integrada via worktree
  dedicado a partir de `origin/main` pós-merge, sem tocar o checkout
  principal local (atrasado e com `AGENTS.md` modificado/`AGENTS.mdOB`
  não rastreado); (1) merge exato da PR #37
  (`docs/gub-005-front13-backoff-supervisor-design`, head `78a9259`)
  com `--match-head-commit`, após checks da PR verdes e `npm run check`
  local no worktree da Frente 13/13 (157 testes, 156 pass, 1 skip do
  E12); Frente 14/14 = implementação do supervisor de `docs/41` (§§7/8).
  A alternativa de implementar empilhado sobre a branch da PR sem merge
  ficou superada pela base já integrada (nenhuma branch duplicada foi
  criada). As demais candidatas (prova por worker real, promoção do v2,
  reconnect/resume) não foram implementadas nem alegadas: são frentes
  próprias posteriores ao Hard Stop, cada uma com definição própria —
  a prova depende de GUB-008, a promoção depende da evidência da prova,
  e reconnect/resume (GUB-016) exige definição própria de
  autenticação/autoridade/egress.
- Entrega: novo módulo `src/runtime-backoff-supervisor.ts`
  (observador-disparador: enumeração somente leitura determinística,
  vencimento derivado da fórmula da ADR-0030 exportada de
  `runtime-adapter.ts` sem duplicação, delegação síncrona sequencial ao
  núcleo existente de `runtime auto-retry`, lock de vida por estado com
  substituição somente de lock obsoleto de pid morto comprovado, status
  metadata-only, log local metadata-only fora do Event Ledger com
  rotação em um único `.1` ao exceder 1 MiB e parada graciosa que nunca
  sinaliza workers); fiação em `src/cli.ts`
  (`runtime supervisor start|stop|status`, `--interval-ms` operacional
  limitado, comando interno `run` do processo destacado e delegação com
  preparação/auditoria espelhando a invocação manual); testes novos em
  `test/runtime-backoff-supervisor.test.ts` (S1–S11, S11b, integração CLI
  start/status/stop) e fixture de subprocesso
  `test/fixtures/supervisor-loop-process.ts`; registros em `docs/41`
  (§12), `docs/40` (§13 e ponteiro na §10), `docs/22`, `docs/11`,
  `docs/25`, `README.md` e este handoff. Orçamento/backoff/portão,
  contratos/wire v2, scheduler, sandbox e retry manual não foram
  alterados; nenhuma autoridade, grant, credencial ou egress foi criado.
- Validação: matriz do supervisor com 14 testes (13 pass, 1 skip
  explícito do S12 — probe real `bwrap`/`prlimit` indisponível neste
  host, sem alegação de suporte, mesmo padrão do E12); `npm run check`
  completo com 171 testes (169 pass, 2 skip registrados: E12 e S12),
  `bash ./scripts/validate-blueprint.sh` verde e `git diff --check`
  limpo. GUB-005 permanece parcial: exatamente-uma-tentativa e o portão
  valem somente sobre o fake contratual; prova por worker real, promoção
  do v2, reconnect/resume, provider worker (GUB-008), gateway
  autenticado (GUB-013), auto-start/serviço de sistema e a reconciliação
  do checkout principal local seguem pendentes de definições próprias.
- Orquestração: leitura inicial do handoff, do estado git/PRs e do mapa
  de faltantes/sequência delegada ao `explore` free explícito; o
  `general` free explícito implementou o módulo do supervisor e seus
  testes até o limite de passos (entrega parcial auditada: núcleo verde,
  S8/S4/S9/S10 pendentes); o agente principal auditou a entrega,
  depurou sequencialmente o ciclo de vida (timer do intervalo cancelado
  na parada, asserts de corrida nos helpers de teste) e executou a
  fiação CLI, o teste de integração CLI, a documentação e os gates no
  worktree dedicado. Nenhum segredo foi enviado a subagentes.

### Registro da Frente 15/15 (integração)

- Branch: `docs/gub-005-front15-integration-handoff`; worktree:
  `.Codex/worktrees/docs-gub-005-front15-integration-handoff`, a partir de
  `origin/main` `0ccc885` (merge da PR #38, Frente 14/14). PR deste registro
  aberta contra a `main`; o merge dela não foi autorizado nesta sessão.
- Definição: nenhuma frente seguinte estava definida nos documentos
  versionados. O operador definiu nesta sessão, antes de qualquer escrita,
  que a Frente 15/15 é integrar a implementação da Frente 14/14 (PR #38) à
  `main`, sem feature nova: merge exato do head aprovado
  `5127e3c4b1ca770d1e50c4dd2428878725f899ee` com `--match-head-commit`,
  write set limitado a este handoff e sem tocar o checkout principal local
  (atrasado, com `AGENTS.md` modificado e `AGENTS.mdOB` não rastreado).
  Prova por worker real, promoção do v2, reconnect/resume (GUB-016),
  provider worker (GUB-008), gateway autenticado (GUB-013) e
  auto-start/serviço de sistema seguem fora de escopo, dependentes de
  definições próprias.
- Entrega: merge commit `0ccc885fa70aa6f4ff3f9283bebfb4151e19dcec`, pais
  `dc4e806` + `5127e3c`; árvore idêntica à do head da PR #38
  (`d496dc4a290e1cf7ddada06750263421b0a81a13`) — a integração não alterou
  conteúdo. Antes do merge: PR #38 `OPEN`, `MERGEABLE`/`CLEAN`, checks
  `validate (22)`, `validate (24)`, `validate (26)` e GitGuardian verdes;
  a branch de origem permanece intacta.
- Validação: `npm run check` local no worktree da Frente 15/15 sobre
  `0ccc885` com 171 testes (169 pass, 2 skips registrados: E12 e S12 —
  probe real `bwrap`/`prlimit` indisponível neste host, sem alegação de
  sandbox verificado); `bash ./scripts/validate-blueprint.sh` verde; CI
  `Documentation and CLI validation` verde na `main` para `0ccc885`
  (run `49557219533`); `git diff --check` verde sobre este registro. O
  `package-lock.json` gerado pelo `npm install` local deste worktree não é
  versionado e foi removido sem commit.
- Orquestração: a leitura inicial do handoff (versão da PR #38; o do
  checkout principal está desatualizado) e do estado git/PRs foi delegada
  ao `explore` free em sessão nova; a definição da Frente 15/15 foi
  confirmada com o operador antes de qualquer escrita; o agente principal
  executou a revalidação do head exato e dos checks, o merge travado, o
  worktree dedicado, a validação local do tip integrado e este registro.
  Nenhum segredo foi enviado a subagentes.
- Limites e riscos residuais: nenhuma mudança de código, contrato,
  autorização, multi-workspace, Task Envelope ou autoridade nesta
  frente — apenas o merge autorizado e este registro. GUB-005 permanece
  parcial: exatamente-uma-tentativa, retry automático e supervisor valem
  somente sobre o fake contratual; prova por worker real auditado
  (`docs/39` §9), promoção do v2, reconnect/resume, auto-start e
  reconciliação do checkout principal local seguem pendentes de
  definições próprias do operador. Não declarar prova de worker real,
  exactly-once fora do fake, suporte de sandbox neste host nem GUB-005
  completo.

### Registro da Frente 16 (desenho da prova por worker real auditado)

- Branch: `docs/gub-005-front16-real-worker-proof-design`; worktree:
  `.Codex/worktrees/docs-gub-005-front16-real-worker-proof-design`, a partir
  de `origin/main` `8bda624bc7404c4be9e2aaa6bb67b1129c756e41` (merge da
  PR #39). A PR #39 (head exato
  `be977a45f39cfda210449c9c1d2afe085379a371`) foi mergeada nesta sessão de
  retomada por autorização explícita do operador, após a sessão da Frente
  15/15 não a ter autorizado: merge commit `8bda624`, checks das
  `validate (22/24/26)` e GitGuardian verdes na PR. Na `main`, a tentativa
  1 do CI falhou em 1/171 testes no Node 24 (`R5/R3`, contenção de ledger:
  “Event Ledger está sendo atualizado por outro processo”); a árvore do
  merge é idêntica à do head da PR e o rerun dos jobs falhos ficou verde —
  flake intermitente registrado como risco residual, não introduzido por
  um merge docs-only.
- Definição: confirmada com o operador antes de qualquer escrita desta
  frente — fase 1 somente de desenho (documentos), forma `docs/42` + ADR
  própria, critérios para **ambas** as classes de worker (A local sem
  rede/credenciais e B provider/GUB-008, com fronteiras explícitas) e
  política de fase 2 exigindo probe de sandbox verde no host-alvo. A
  execução nesta mesma sessão ocorreu por exceção expressa do operador ao
  limite de uma workstream por sessão.
- Entrega: `docs/42-real-worker-audit-proof.md` (definição operacional de
  “worker real auditado” em 9 critérios de identidade/procedência/versão/
  digest/instalação/auditor/evidência/escopo/re-auditoria, distinção das
  classes fake/v1/A/B, critérios por classe, checklist de 12 itens contra
  o contrato v2, política do probe verde, modelo de evidência independente
  da CLI com o journal como cooperação e não prova, matriz P1–P10
  rastreada a E1–E12/A1–A12/S1–S12 incluindo o portão P8 para retry
  automático em perfil real, Definition of Ready completa da fase 2 e
  não-alegações) e `docs/adr/ADR-0032-real-worker-audit-proof.md` (status
  accepted somente como critérios de desenho; não autoriza fase 2,
  provider/GUB-008, auth/egress/credenciais, promoção do v2 nem mudança
  de autoridade). Ponteiros cirúrgicos sem mudança de status em `docs/39`
  (§9), `docs/40`, `docs/41`, `docs/22`, `docs/11` (GUB-005/GUB-008),
  `docs/25` (GUB-005), `README.md` (mapa) e
  `scripts/validate-blueprint.sh` (documentos obrigatórios, seguindo o
  padrão de `docs/41`/ADR-0031). Nenhum arquivo de `src/`, `test/`,
  `contracts/` ou `config/` foi alterado.
- Validação local no worktree: `npm run check` verde com 171 testes
  (169 pass, 2 skips registrados E12/S12 — o probe real
  `bwrap`/`prlimit` segue indisponível neste host por namespaces sob
  `RLIMIT_NPROC`, sem alegação de sandbox); `bash
  ./scripts/validate-blueprint.sh` verde; `git diff --check` verde sobre
  este registro. O `package-lock.json` gerado pelo `npm install` local
  não é versionado e foi removido sem commit.
- Orquestração: o `explore` em sessão nova leu `docs/39` §9, GUB-008,
  ADR-0028–0031/0011, `docs/21` e a fronteira fake/testes, e fundamentou o
  desenho; o `general` escreveu `docs/42`, ADR-0032 e os ponteiros até o
  limite de passos; o agente principal auditou integralmente os diffs e
  os documentos novos, completou este handoff, executou os gates e o
  git/PR/merge na mesma sessão. Nenhum segredo foi enviado a subagentes.
- Limites e riscos residuais: desenho somente — nenhum worker concreto
  foi qualificado, nenhum host com probe verde foi confirmado e nenhuma
  prova foi executada. GUB-005 permanece parcial: exatamente-uma-
  tentativa, retry automático e supervisor valem somente sobre o fake
  contratual; classe B permanece bloqueada até a GUB-008 ser definida em
  frente própria; neste host o probe segue indisponível (E12/S12 em
  skip honesto); o flake `R5/R3` de contenção de ledger foi observado
  uma vez no CI da `main` (rerun verde na mesma árvore) e deve ser
  monitorado; a reconciliação do checkout principal local (atrasado e
  sujo: `AGENTS.md` modificado, `AGENTS.mdOB` não rastreado) continua
  pendência manual do operador — agentes não descartam essas mudanças.
  Impacto de segurança/autorização e multi-workspace: nenhum — frente
  exclusivamente documental, sem mudança de autoridade, dados, grants ou
  escopo multi-tenant. Não declarar prova de worker real, exactly-once
  fora do fake, suporte de sandbox neste host nem GUB-005 completo.

### Registro da Frente 17 (qualificação do worker concreto e do host — classe A)

- Branch: `docs/gub-005-front17-real-worker-qualification`; worktree:
  `.Codex/worktrees/docs-gub-005-front17-real-worker-qualification`, a
  partir de `origin/main` `e29544e` (merge da PR #40, Frente 16).
- Definição: confirmada com o operador antes de qualquer escrita desta
  frente — classe de entrada **A (local neste host)**, a opção
  recomendada por ser a única que inicia a qualificação sem antes
  exigir a frente própria da GUB-008 (gate da classe B em `docs/42`
  seção 5.2). A sessão executou somente esta frente, com as regras
  permanentes do operador (PR até o merge em `main` na mesma sessão;
  próxima frente exatamente definida neste handoff) e o Hard Stop.
- Resultado: **qualificação NÃO concluída**, por duas causas
  independentes registradas com evidência em `docs/43`: (i) o probe
  real executado pelo código (`probeSandboxTools` do `dist` deste
  worktree) retornou `available: false` neste host — réplica manual do
  mesmo vetor estreitou a falha à criação de namespaces sob o teto
  `--nproc=232` derivado de `/proc` (`Resource temporarily
  unavailable`), sem converter nada em suporte (seção 2 de `docs/43`);
  (ii) nenhum programa worker real que implemente
  `gubern.runtime.v2` está instalado neste host — varredura em `/usr`,
  `/bin`, `/sbin`, `/usr/sbin` e `/usr/local/bin` encontrou apenas
  interpretadores genéricos (`/usr/bin/python3` 3.12.3 e `/usr/bin/node`
  v18.19.1, com digests em `docs/43` §3), o bridge do exemplo ausente e
  CLIs de provider fora de `/usr` rejeitadas no pré-filtro de classe;
  o fake contratual segue sendo o único worker v2 e nunca é worker
  real. Checklist de `docs/42` seção 6 preenchido item a item como
  não demonstrável (§5 de `docs/43`); plano de instrumentação (§6) e
  Definition of Ready da fase 2 com valores concretos de
  runtime/budget/timeouts (§7) fixados, com worker e probe marcados
  PENDENTE.
- Entrega: novo `docs/43-real-worker-qualification.md` (registro de
  `docs/42` seção 4 com os 9 itens e vereditos, evidência metadata-only
  de host/probe/candidatos, checklist da seção 6, plano de
  instrumentação da seção 8, Definition of Ready atualizada e a seção 9
  com o desvio exato); ponteiros de status sem mudança de alegação em
  `docs/42` (§12), `docs/11` (GUB-005), `docs/25` (GUB-005),
  `README.md` e `scripts/validate-blueprint.sh` (seguindo o padrão de
  listagem de `docs/42`). Nenhum arquivo de `src/`, `test/`,
  `contracts/` ou `config/` foi alterado; nenhum comando `runtime`
  sobre estado real foi executado; nenhum `.gubern` real foi tocado;
  nenhum segredo foi lido ou delegado.
- Validação: baseline e pós-mudança com `npm run check` verde (171
  testes: 169 pass, 2 skips registrados E12/S12 — probe indisponível
  neste host, sem alegação de sandbox), `bash
  ./scripts/validate-blueprint.sh` verde e `git diff --check` verde.
  O `package-lock.json` gerado pelo `npm install` local não é
  versionado e foi removido sem commit, no padrão das frentes anteriores.
- Orquestração: o `explore` em sessão nova executou somente a
  conferência barata de git/PRs solicitada (nenhuma PR aberta,
  `origin/main` em `e29544e`, checkout principal atrasado/sujo e não
  tocado); a decisão de classe foi confirmada com o operador antes de
  qualquer escrita; o agente principal executou diretamente a auditoria
  de host/candidatos, a escrita de `docs/43` e ponteiros, os gates e
  git/PR/merge, sem delegar escritas, por se tratar de registro de
  auditoria sob contrato. Nenhum segredo foi enviado a subagentes.
- Limites e riscos residuais: sem worker qualificado e sem probe verde,
  a fase 2 (P1–P10) **não** é executável e nenhuma alegação nova é
  feita — GUB-005 permanece parcial; exactly-once, retry automático e
  supervisor valem somente sobre o fake contratual; classe B permanece
  bloqueada até a definição própria da GUB-008; a reconciliação do
  checkout principal local (atrasado 37 commits e sujo: `AGENTS.md`
  modificado, `AGENTS.mdOB` não rastreado) continua pendência manual
  do operador — agentes não descartam essas mudanças. Impacto de
  segurança/autorização e multi-workspace: nenhum — frente
  exclusivamente documental e de auditoria somente-leitura, sem mudança
  de autoridade, credenciais, dados, grants ou escopo multi-workspace.

### Registro da Frente 18 (desbloqueio e requalificação tentados — não qualificado)

- Branch: `docs/gub-005-front18-requalification`; worktree:
  `.Codex/worktrees/docs-gub-005-front18-requalification`, a partir de
  `origin/main` `53026c6` (merge da PR #41, Frente 17).
- Definição: a Frente 18 já estava definida na seção “Próxima
  workstream exata” deixada pela Frente 17. As decisões de entrada
  foram confirmadas com o operador **antes de qualquer escrita**:
  (1) host substituto = VPS do FIRMVS via `ssh firmvs` **somente
  leitura** (metadados + réplica `prlimit`/`bwrap` com
  `/usr/bin/true`; sem Docker comandos — nenhum foi executado —, sem
  upload de código, sem instalação, sem criação de usuário, sem
  leitura de configuração/credenciais/dados); (2) worker = o operador
  autorizou o agente a **definir qualquer um**, ficando definido o
  `gubern-agent-bridge` da seção 10.4 de `docs/43` (programa Python 3
  biblioteca padrão, classe A, a implementar em frente própria);
  a recomendação de não executar código de teste em VPS de produção
  foi registrada em sessão antes da escolha somente-leitura.
- Evidência do VPS (somente leitura, 2026-12-15; `docs/43` seção
  10.2): Linux `6.8.0-155-generic` x86_64; acesso **UID 0**;
  **`bwrap` ausente** de `/usr/bin`, `/bin` e `/usr/local/bin`
  (`command -v` vazio — a réplica saiu 127 com e sem `--nproc` porque
  o caminho era vazio, sem provar/refutar namespaces);
  `prlimit` 2.39.3 (`util-linux`, SHA-256 em `docs/43`);
  `python3` 3.12.3 e `node` v18.19.1 presentes; user namespaces
  habilitados no kernel (`unprivileged_userns_clone=1`,
  `max_user_namespaces=47686`); nenhum nome de worker/bridge nos
  diretórios de sistema. Para UID 0 o probe real é recusado pelo
  contrato em `src/sandbox-runner.ts` antes de iniciar comando.
- Evidência local refeita: nenhum worker/bridge instalado sob
  `/usr`/`/bin`/`/sbin` (o placeholder do exemplo continua ausente;
  só interpretadores Python 3.12.3/Node v18.19.1 e o fake contratual,
  que nunca é worker real). Conclusão evidenciada nos dois hosts:
  **nenhum candidato existente implementa `gubern.runtime.v2`**;
  checklist de `docs/42` seção 6 segue não demonstrável com worker
  real (`docs/43` seção 10.5).
- Entrega: revisão de `docs/43` (estado, campos worker/host da seção
  7 e nova seção 10 com a evidência, o worker definido e os vereditos,
  preservando o registro histórico da Frente 17); ponteiros de status
  em `docs/42` (seção 12), `docs/11` (GUB-005), `docs/25` (GUB-005) e
  este handoff, com a definição exata da Frente 19 substituindo a da
  Frente 18 abaixo. Nenhum arquivo de `src/`, `test/`, `contracts/`
  ou `config/` foi alterado; nenhum comando `runtime` sobre estado
  real foi executado; nenhum `.gubern` real foi tocado; nenhum
  segredo foi lido ou delegado.
- Validação: baseline sobre `53026c6` e pós-mudança com
  `npm run check` verde (171 testes: 169 pass, 2 skips registrados
  E12/S12 — probe local indisponível, sem alegação de sandbox),
  `bash ./scripts/validate-blueprint.sh` verde e `git diff --check`
  verde. O `package-lock.json` do `npm install` local deste worktree
  não é versionado e foi removido sem commit, no padrão anterior.
- Orquestração: o `explore` em sessão nova executou somente a
  conferência barata de git/PRs pedida (nenhuma PR aberta; checkout
  principal 39 commits atrás e sujo — `AGENTS.md` modificado e
  `AGENTS.mdOB` não rastreado — não tocado); o agente principal leu
  `docs/42`/`docs/43` na `main` integrada, executou a auditoria local
  e o acesso somente-leitura ao VPS (não delegado, por envolver host
  externo de produção), a escrita documental, os gates e
  git/PR/merge na mesma sessão, sem delegar escritas e sem deixar PR
  aberta. As decisões de host/worker foram confirmadas com o operador
  em duas rodadas antes de qualquer escrita.
- Limites e riscos residuais: requalificação **não** concluída —
  nenhum probe verde de código real em nenhum host examinado e
  nenhum worker real instalado/auditado; a fase 2 continua não
  executável e GUB-005 permanece parcial, com exactly-once valendo
  somente para o fake contratual. O VPS do FIRMVS não foi escrita
  nenhuma vez: instalá-lo (`bwrap`, usuário ≠ 0) segue fora de
  escopo e exigiria frente própria sobre host descartável, com
  aprovação exata. A reconciliação do checkout principal local
  continua pendência manual do operador. Impacto de
  segurança/autorização e multi-workspace: nenhum — frente
  documental e de auditoria somente-leitura, sem mudança de
  autoridade, credenciais, dados, grants, código ou escopo
  multi-workspace.

### Registro da Frente 19 (implementação do worker real `gubern-agent-bridge`)

- Branch: `feat/gub-005-front19-real-bridge`; worktree:
  `.Codex/worktrees/feat-gub-005-front19-real-bridge`, a partir de
  `origin/main` `f051c47` (merge da PR #42, Frente 18).
- Definição: a Frente 19 já estava exatamente definida na seção
  “Próxima workstream exata” deixada pela Frente 18. Na sessão autônoma
  de sprint autorizada pelo operador, as decisões de entrada foram
  tomadas conforme essa definição fixada, sem reexploração ampla:
  (1) definição de `docs/43` §10.4 confirmada sem ajuste (nome
  `gubern-agent-bridge`, instalação-alvo `/usr/local/bin/gubern-agent-bridge`,
  Python 3 somente biblioteca padrão, operação única `append-record`,
  efeito-fixture local em `.gubern-worker/effects.ndjson`);
  (2) ADR-0033 conferida como próxima livre após a ADR-0032 e caminho
  do fonte fixado em `workers/gubern-agent-bridge/gubern-agent-bridge`;
  (3) nenhum host de requalificação decidido nesta frente (VPS do
  FIRMVS excluído para instalação/execução).
- Entrega: programa real versionado `gubern-agent-bridge` 0.1.0
  (SHA-256 da fonte em `docs/43` §11.1) implementando integralmente
  `gubern.runtime.v2` para `append-record` — validação fail-closed do
  request, journal `started` com fsync antes do efeito, desfecho com
  fsync depois, reconciliação com um desfecho por chave derivada do
  escopo corrente (`completed` nunca reexecutado, `failed` uma vez,
  `unknown` sem novo efeito); suíte `test/runtime-real-bridge.test.ts`
  (matriz B1–B11: subprocesso direto, adapter em sessão v4 com o
  programa real como worker e sandbox real com skip honesto do probe);
  ADR-0033; registro em `docs/43` §11 (preservando §§1–10) e no campo
  worker da §7; ponteiros em `docs/39` §9, `docs/42` §12, `docs/11`,
  `docs/25`, `docs/22`, `README.md`, índice de ADRs e
  `scripts/validate-blueprint.sh`; exemplo de perfil alinhado ao v2
  (`config/runtime-worker-profile.example.yaml`: `args --protocol
  gubern.runtime.v2`, `protocol_version: 2`), conforme decisão da
  ADR-0033. Nenhum arquivo de `src/` ou `contracts/` foi alterado;
  nenhum comando `runtime` sobre estado real foi executado; nenhum
  `.gubern` real foi tocado; nada foi instalado em host algum.
- Validação: baseline sobre `f051c47` com `npm run check` verde (171
  testes: 169 pass, 2 skips E12/S12); após a implementação, 182 testes
  (179 pass, 3 skips registrados: E12/S12 e o B11 desta frente — probe
  real `bwrap`/`prlimit` indisponível neste host, sem alegação de
  sandbox), `bash ./scripts/validate-blueprint.sh` verde (incluindo
  ADR-0033, a fonte do bridge e o novo teste como obrigatórios) e
  `git diff --check` verde. O `package-lock.json` do `npm install`
  local não é versionado e foi removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma de sprint sem subagentes pagos e sem
  reexploração ampla — leitura direta apenas dos arquivos-alvo
  (`docs/43` §10.4, `docs/39`, parser/adapter v2, fake contratual como
  oráculo, exemplo de perfil) pelo agente principal, que implementou
  sequencialmente o programa, a suíte B1–B11, a ADR e os ponteiros no
  worktree dedicado, auditou os diffs e executou os gates. Nenhum
  segredo foi lido ou enviado a subagente.
- Limites e riscos residuais: implementação concluída **sem**
  qualificação — o bridge não está instalado sob `/usr` nem auditado,
  nenhum probe verde de código real foi obtido em host-alvo e a fase 2
  (P1–P10) continua não executável; GUB-005 permanece parcial e a
  garantia de não repetição vale para o comportamento testado deste
  programa (direto e via adapter), com o journal como cooperação e não
  prova. A reconciliação cobre somente a chave derivada do
  `effect_scope` corrente (ADR-0033); a execução sandboxed real segue
  skip honesto neste host (B11). Classe B (GUB-008), gateway
  autenticado (GUB-013), reconnect/resume (GUB-016), portão P8 e
  promoção do v2 seguem frentes próprias. Impacto de
  segurança/autorização e multi-workspace: nenhum — sem rede,
  credenciais, grants, autoridade nova ou escopo multi-workspace; o
  programa não lê configuração/segredos e o efeito é local ao worktree
  gravável.

### Registro da Frente 20 (requalificação em contêiner descartável — não qualificado)

- Branch: `docs/gub-005-front20-requalification`; worktree:
  `.Codex/worktrees/docs-gub-005-front20-requalification`, a partir de
  `origin/main` `3088830` (merge da PR #43, Frente 19).
- Definição/aprovação: a Frente 20 já estava exatamente definida na
  seção “Próxima workstream exata” deixada pela Frente 19. Nesta
  sessão o operador concedeu **aprovação humana explícita exata
  antes de qualquer escrita**: (1) host-alvo somente um contêiner
  Docker local efêmero criado para esta requalificação e destruído
  ao final (`docker rm -f`), proibido acessar `firmvs`/`dialogix-vps`
  e proibido instalar/escrever em `/usr` do host local; (2) somente
  dentro do contêiner, via `docker exec`, instalar apenas
  `bubblewrap`, `util-linux` e `python3`, criar o usuário não-root
  UID 1000 para o probe e usar as flags de runtime estritamente
  necessárias aos user namespaces do `bwrap` em Docker
  (seccomp/apparmor `unconfined`), registrando literalmente o
  `docker run`; (3) instalar somente no contêiner
  `workers/gubern-agent-bridge/gubern-agent-bridge` em
  `/usr/local/bin/gubern-agent-bridge` validando o SHA-256
  `fdb11cb6…c5b`; (4) entrega com write set estritamente documental,
  destruição do contêiner, gates, CI verde, merge na `main`,
  atualização da `main` local e remoção do worktree. Registro
  completo em `docs/43` §12.
- Resultado: **não qualificado**. O bridge foi instalado no
  contêiner com digest/versão (`0.1.0`) conferidos e exercitado
  **diretamente** (sem sandbox) como UID 1000 — tentativa inicial,
  reconciliações `completed`/`failed`/`unknown` e malformados
  fail-closed demonstrados com efeitos/journal contados por arquivo
  pelo harness (§12.3 de `docs/43`). O sandbox do contrato, porém,
  ficou bloqueado no arranjo aprovado por **duas causas independentes
  registradas com o vetor exato do probe** (§12.2 de `docs/43`):
  (B1) `EAGAIN` ao criar namespaces sob o teto `--nproc=9:9` derivado
  do `/proc` do contêiner (baseline 1), porque a contagem do kernel
  para o UID real 1000 compartilhado com o host (237 processos
  visíveis no host) já excede o teto; e (B2) `EPERM` ao montar
  `/proc` com `--unshare-pid` sobre o `/proc` mascarado do Docker
  (bissecção: remover só `--proc` elimina o erro; nenhum contorno
  fora das flags aprovadas foi tentado — as tentativas
  `--userns=auto`/`keep-id` foram rejeitadas pelo daemon sem criar
  contêiner). Ademais, o probe pelo **código real**
  (`probeSandboxTools`/`gubern runner doctor`) e o adapter v4 atrás
  do sandbox **não foram executados no contêiner**: Node.js estava
  fora do conjunto de pacotes autorizado e ausente no contêiner, e
  réplica fiel do vetor não é probe de código real. Os itens 10–11
  do checklist (`docs/42` §6) seguem demonstrados somente no host
  via adapter sem sandbox real (B7–B10; B11 em skip honesto).
- Entrega: exclusivamente documental — `docs/43` (atualização do
  cabeçalho, campos worker/host da §7 que permanecem **PENDENTE** com
  os bloqueios nomeados, e nova §12 com comando literal, instalação,
  probe/bissecção, cenários diretos com contadores, tabela dos 9
  itens para a instalação efêmera, critérios de aceite e veredito),
  `docs/42` §12, `docs/11` (GUB-005), `docs/25` (GUB-005) e este
  handoff (com a Frente 21 corretiva exatamente definida abaixo).
  Nenhum arquivo de `src/`, `test/`, `contracts/`, `config/`,
  `README.md` ou `scripts/validate-blueprint.sh` foi alterado; o
  contêiner foi destruído e verificado ausente; nenhum comando
  `runtime` sobre estado real foi executado e nenhum `.gubern` real
  foi tocado.
- Validação: baseline sobre `3088830` neste worktree com
  `npm run check` verde (182 testes: 179 pass, 3 skips registrados
  E12/S12/B11 — probe pelo código real indisponível neste host, sem
  alegação de sandbox); pós-mudança com os mesmos 182 testes
  (179 pass, 3 skips), `bash ./scripts/validate-blueprint.sh` verde
  e `git diff --check` limpo. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no
  padrão anterior.
- Orquestração: sessão executada diretamente pelo agente principal
  sob a aprovação exata acima, sem subagentes e sem delegar escritas:
  auditoria/leitura dos arquivos-alvo, operação do contêiner
  descartável (não delegada, por envolver o host local), escrita
  documental, gates e git/PR/merge na mesma sessão. Nenhum segredo
  foi lido ou delegado.
- Limites e riscos residuais: requalificação **não** concluída — a
  instalação existiu somente no contêiner destruído, nenhum probe
  verde de código real foi obtido no arranjo e nenhum checklist foi
  demonstrado atrás do sandbox do contrato; a fase 2 (P1–P10)
  continua não executável e GUB-005 permanece parcial, com
  exactly-once valendo somente para o fake contratual e para o
  comportamento direto/testado do bridge. A frente corretiva exata
  (Frente 21) está definida abaixo e exige **decisão de entrada nova**
  do operador sobre o arranjo (runtime Node do código real no
  host-alvo e ausência do mascaramento de `/proc` que bloqueou B2),
  sem alterar probe/contrato para forçar verde. Impacto de
  segurança/autorização e multi-workspace: nenhum no repositório —
  frente documental e de execução somente dentro do contêiner
  descartável aprovado; nenhuma mudança de autoridade, credenciais,
  grants, dados ou escopo multi-workspace. As flags
  `seccomp=unconfined`/`apparmor=unconfined` valeram somente para o
  contêiner efêmero destruído e não são alegação de suporte.

### Registro da Frente 21 (requalificação corretiva em contêiner persistente — não qualificado)

- Branch: `docs/gub-005-front21-requalification-correction`; worktree:
  `.Codex/worktrees/docs-gub-005-front21-requalification-correction`,
  a partir de `origin/main` `1572a29` (merge da PR #44, Frente 20).
- Definição/aprovação: a Frente 21 já estava exatamente definida na
  seção “Próxima workstream exata” deixada pela Frente 20. Nesta
  sessão o operador concedeu **aprovação humana explícita exata
  antes de qualquer escrita**: (1) host-alvo somente o contêiner
  Docker local **persistente** nomeado `gubern-qual-front21`, da
  imagem `node:22-bookworm-slim`, usando exclusivamente
  `--security-opt systempaths=unconfined --security-opt
  seccomp=unconfined --security-opt apparmor=unconfined` (sem
  `--privileged` e sem `--pid=host`), com usuário dedicado não-root
  `gubernqual` UID 2000 (sem compartilhar o UID 1000 do host),
  **não destruído ao concluir** (mantido para a fase 2), proibidos o
  VPS do FIRMVS, `dialogix-vps`, qualquer host produtivo e qualquer
  escrita em `/usr` do host local; (2) acesso via `docker exec` e
  artefatos via `docker cp` (incluindo o build do repositório para o
  código real), pacotes/runtimes exclusivamente `nodejs` v22 da
  imagem base, `bubblewrap`, `util-linux` e `python3`; (3) instalação
  persistente somente no contêiner de
  `workers/gubern-agent-bridge/gubern-agent-bridge` em
  `/usr/local/bin/gubern-agent-bridge`, com SHA-256 `fdb11cb6…c5b` e
  `--version 0.1.0` conferidos; (4) write set estritamente
  documental, gates, CI verde, merge na `main`, atualização da
  `main` local e remoção do worktree. Registro completo em
  `docs/43` §13.
- Resultado: **não qualificado** — com os bloqueios do *arranjo*
  corrigidos e um bloqueio residual novo isolado. O bridge está
  instalado persistentemente no contêiner nomeado (digest/versão
  reconferidos após restarts; contêiner deixado UP e limpo ao final)
  e foi exercitado **diretamente** (sem sandbox) como UID 2000 —
  tentativa inicial, reconciliações `completed`/`failed`/`unknown`
  e malformados fail-closed demonstrados com efeitos/journal
  contados por arquivo pelo harness (13 execuções do subprocesso
  instalado; §13.3 de `docs/43`). O `/proc` do contêiner não tem as
  submontagens mascaradas da Frente 20 (uma única linha no
  `mountinfo`) e, com o UID 2000 dedicado (baseline 2 processos), a
  **réplica fiel em Python do vetor completo do probe passou**
  (`exit 0` com `--nproc=10`, inclusive `--unshare-pid`+`--proc`) —
  ou seja, **B1** (compartilhamento do UID 1000 do host) e **B2**
  (`EPERM` ao montar `/proc`) do arranjo anterior foram corrigidos.
  O probe pelo **código real**, porém, continuou vermelho nas duas
  vias (`probeSandboxTools` importado e `gubern runner doctor`,
  `available:false` com `--nproc=10`, mesmo pós-restart limpo), e o
  erro completo capturado de um processo Node é
  `bwrap: Can't fork for pid 1: Resource temporarily unavailable`:
  causa residual nova **B3** — o kernel conta *tasks* no
  `RLIMIT_NPROC` (o processo Node tem 7 threads no startup, 11 após
  E/S assíncrona, 8 com `UV_THREADPOOL_SIZE=1` em diagnóstico),
  enquanto o baseline do probe conta *processos* (threads
  principais) e soma a margem fixa 8; a réplica em Python (1 thread,
  mesmo teto) passa, isolando as threads do pai Node. Variantes
  diagnósticas de lançamento não reduziram as threads de startup;
  nenhum teto/argumento do probe foi alterado para forçar verde.
  Efeito secundário: execuções `bwrap` bem-sucedidas deixaram
  monitores zumbis filhos do PID 1 `sleep` (10 contados; a
  tentativa do adapter mediu baseline inflado `--nproc=20`), o que
  não explica a falha limpa inicial e foi mitigado por restart com
  a instalação persistida. O adapter real atrás do sandbox (perfil
  fixture com o executável instalado, `protocol_version: 2`) falhou
  **fechado no portão do probe**, com 0 sessões/efeitos/journal/
  ledger na fixture. Os itens 10–11 do checklist (`docs/42` §6)
  seguem demonstrados somente no host via adapter sem sandbox real
  (B7–B10; B11 em skip honesto).
- Entrega: exclusivamente documental — `docs/43` (atualização do
  cabeçalho, campos worker/host da §7 que permanecem **PENDENTE**
  com B3 nomeado, e nova §13 com comando literal, riscos/limites,
  instalação persistente, probe real/réplica/threads/zumbis,
  cenários diretos, tabela dos 9 itens persistente, tentativa do
  adapter, critérios de aceite e veredito), `docs/42` §12,
  `docs/11` (GUB-005), `docs/25` (GUB-005) e este handoff (com a
  Frente 22 corretiva exatamente definida abaixo). Nenhum arquivo
  de `src/`, `test/`, `contracts/`, `config/`, `README.md` ou
  `scripts/validate-blueprint.sh` foi alterado; o contêiner
  `gubern-qual-front21` **não foi destruído** (deixado UP após
  restart limpo, instalação reconferida); nenhum comando `runtime`
  sobre estado real foi executado e nenhum `.gubern` real foi
  tocado.
- Validação: baseline sobre `1572a29` neste worktree com
  `npm run check` verde (182 testes: 179 pass, 3 skips registrados
  E12/S12/B11 — probe pelo código real indisponível neste host, sem
  alegação de sandbox); pós-mudança com os mesmos 182 testes
  (179 pass, 3 skips), `bash ./scripts/validate-blueprint.sh` verde
  e `git diff --check` limpo. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no
  padrão anterior.
- Orquestração: sessão executada diretamente pelo agente principal
  sob a aprovação exata acima, sem subagentes e sem delegar escritas:
  auditoria/leitura dos arquivos-alvo, operação do contêiner
  persistente (não delegada, por envolver o host local), escrita
  documental, gates e git/PR/merge na mesma sessão. Nenhum segredo
  foi lido ou delegado.
- Limites e riscos residuais: requalificação **não** concluída —
  apesar da instalação persistente conferida no contêiner mantido
  UP, nenhum probe verde de código real foi obtido (B3) e nenhum
  checklist foi demonstrado atrás do sandbox do contrato; a fase 2
  (P1–P10) continua não executável e GUB-005 permanece parcial, com
  exactly-once valendo somente para o fake contratual e para o
  comportamento direto/testado do bridge. A correção de B3 exige
  frente própria de **código** (baseline do probe contar tasks, ou
  desenho equivalente aprovado, com ADR/testes) — fora deste write
  set documental — definida abaixo como Frente 22, a executar sobre
  este mesmo contêiner persistente (restart limpo antes de medir,
  por causa dos zumbis do PID 1 `sleep`). Impacto de
  segurança/autorização e multi-workspace: nenhum no repositório —
  frente documental e de execução somente dentro do contêiner
  persistente aprovado; nenhuma mudança de autoridade, credenciais,
  grants, dados ou escopo multi-workspace. As flags
  `systempaths`/`seccomp`/`apparmor=unconfined` valem somente para
  este contêiner local sem dados/credenciais e não são alegação de
  suporte (riscos registrados em `docs/43` §13.1).

### Registro da Frente 22 (correção do probe por tasks — probe verde, qualificação incompleta)

- Branch: `docs/gub-005-front22-probe-taskcount-correction`; worktree:
  `.Codex/worktrees/docs-gub-005-front22-probe-taskcount-correction`,
  a partir de `origin/main` `eca1f5e` (merge da PR #45, Frente 21).
- Definição/decisões: a Frente 22 já estava exatamente definida na
  seção “Próxima workstream exata” da Frente 21. Executada em sessão
  autônoma de sprint (operador ausente) sob as regras do sprint:
  decisões de entrada registradas sem ampliação — (1) desenho mínimo
  fixado na definição (baseline por *tasks* via `/proc/<pid>/task/*`,
  margem e fail-closed preservados, nenhuma elevação de teto nem
  remoção de `--nproc`/`--proc`/`--unshare-pid`/`--privileged`),
  formalizado na ADR-0034; (2) reutilização somente do contêiner
  persistente local já nomeado
  `gubern-qual-front21` (UID 2000, restart limpo antes de medir,
  nenhum pacote/init adicional, proibidos `firmvs`/`dialogix-vps`/
  host produtivo e escrita em `/usr` do host); (3) write set da
  definição. A Frente 21 concluiu **não qualificado**, portanto a
  aprovação de sprint para a fase 2 (P1–P10) **não** se aplica e
  nenhuma fase 2 foi executada; o Portão P8 permanece intocado.
- Entrega: correção mínima em `getCurrentRealUidProcessCount`
  (`src/sandbox-runner.ts`): soma as entradas de `/proc/<pid>/task/*`
  dos processos do UID real (antes: 1 por processo), preservando
  recusa de UID/EUID 0, erro em `Uid` ilegível, contagem vazia e
  `EACCES` do próprio UID, e `ENOENT`/outro-UID como antes; raiz/UID
  injetáveis só para testes. ADR-0034; caveat de `docs/21`
  atualizado; testes novos de baseline em
  `test/sandbox-runner.test.ts` (tasks por UID com fixture, dois
  fail-closed, UID 0, sanidade no `/proc` real); registro em
  `docs/43` §14 (com reprodução de B3, probe verde, tentativa do
  adapter e veredito), campos worker/host da §7 atualizados mas
  **PENDENTE**, cabeçalho de `docs/43`, ponteiros em `docs/42` §12,
  `docs/11`, `docs/25`, `README.md`, índice de ADRs e
  `scripts/validate-blueprint.sh`. Nenhum outro `src/`, `contracts/`
  ou `config/` foi alterado; nada foi instalado fora do contêiner.
- Evidência no contêiner persistente (restart limpo antes de medir,
  UID 2000, bridge SHA-256 `fdb11cb6…c5b`/`0.1.0` reconferidos):
  **antes** da correção, reproduzida B3 limpa (`selfTasks=11`,
  baseline por processos=1, `--nproc=9`, `available:false`);
  **depois**, probe pelo código real **verde** nas duas vias
  (`probeSandboxTools` importado: baseline por tasks=11,
  `available:true`; `gubern runner doctor` exit 0), suíte B1–B11
  dentro do contêiner com 11 pass / 0 fail / 0 skipped (B11
  executando o sandbox real), e o harness da Frente 21 reexecutado
  com o build corrigido: adapter real com o executável **instalado**
  atrás do sandbox concluiu a tentativa inicial (sessão v4
  `succeeded`, eventos tool/result/session_end, efeitos=1, journal
  `started→completed`, `effect_attestation=none` correto para
  tentativa inicial). No host, E12/S12/B11 deixaram de pular por
  probe e executaram o sandbox real (ver Validação).
- Validação: baseline sobre `eca1f5e` com `npm run check` verde
  (182 testes: 179 pass, 3 skips E12/S12/B11 por probe); pós-correção
  com `npm run check` verde (185 testes: 183 pass, 2 skipped
  registrados sem relação com o probe — E12/S12/B11 executaram o
  sandbox real neste host), blueprint e `git diff --check` verdes.
  O `package-lock.json` do `npm install` local não
  é versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma de sprint sem subagentes pagos e sem
  reexploração ampla — leitura direta do handoff, estado git/PRs,
  backlog e somente os arquivos-alvo (`src/sandbox-runner.ts`,
  `test/sandbox-runner.test.ts`, `docs/21`, `docs/42`/`docs/43` §13,
  ADR-0033 como formato); agente principal implementou, testou,
  operou o contêiner persistente já aprovado (não delegado, por
  envolver o host local) e executou os gates. Nenhum segredo foi
  lido ou delegado.
- Limites e riscos residuais: correção concluída, **qualificação não
  concluída** — reconciliação `completed`/`failed`/`unknown`,
  `effect_attestation` em retry reconciliado e frames malformados
  **atrás do sandbox** não foram demonstrados no contêiner; a §7
  permanece PENDENTE e a fase 2 (P1–P10) continua não executável.
  A contagem de `/proc` segue instantânea/best-effort (não substitui
  cgroup `pids.max`); zumbis do PID 1 `sleep` no contêiner continuam
  exigindo restart antes de medir. **PENDENTE DE APROVAÇÃO HUMANA
  (preservados, não aprovados nem executados):** fase 2 P1–P10
  (só após qualificação completa), Portão P8 (`automatic_retry` em
  perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: a correção reduz uma
  subestimação do teto de processos ao alinhar o baseline à grandeza
  do kernel, sem ampliar margem, caminhos, autoridade ou escopo;
  nenhum acesso cross-workspace, grant, credencial, rede, provider
  ou estado real; efeitos somente em fixtures dentro do contêiner
  local persistente e nos testes locais. Flake residual registrado:
  suítes completas repetidas neste host falharam intermitentemente
  em B11/E12 fechados no probe sob carga paralela do mesmo UID
  (margem fixa 8 vs spikes transitivos; probe isolado verde com
  baseline 1922 tasks) — ver `docs/43` §14.3; a CI da PR é a
  verificação aplicável à integração.

### Registro da Frente 23 (checklist atrás do sandbox demonstrado — qualificado neste arranjo; fase 2 não executada)

- Branch: `docs/gub-005-front23-behind-sandbox-checklist`; worktree:
  `.Codex/worktrees/docs-gub-005-front23-behind-sandbox-checklist`,
  a partir de `origin/main` `b86018d` (merge da PR #46, Frente 22).
- Definição/decisões: a Frente 23 já estava exatamente definida na
  seção “Próxima workstream exata” da Frente 22. Executada em sessão
  autônoma de sprint (operador ausente) sob as regras do sprint,
  decisões de entrada registradas sem ampliação — (1) reutilização
  exclusiva do contêiner persistente nomeado já aprovado
  `gubern-qual-front21` (UID 2000, restart limpo antes de medir,
  nenhum pacote/init/flag adicional, proibidos `firmvs`/
  `dialogix-vps`/host produtivo e escrita em `/usr` do host);
  (2) mecanismo de retry sem forjar registros de sessão: sessão
  `interrupted` real produzida pelo adapter real via lock do ledger +
  `recover` (zero spawn provado por contadores antes da semente,
  padrão B8–B10), semente da tentativa 1 executando o bridge
  instalado diretamente (`completed` determinístico; `failed` via
  `effects.ndjson` como diretório, removido antes do retry; `unknown`
  orgânico por kill após `started` — `SIGSTOP`/`SIGKILL` na 1ª
  tentativa, journal só com `started`, efeitos=0), malformados por
  args inválidos via adapter e stdin via `runSandboxedCommand` real
  com controle válido; (3) write set documental, harness/fixtures
  somente dentro do contêiner. A Frente 21 concluiu **não
  qualificado**, portanto a aprovação de sprint para a fase 2 não se
  aplica; nenhuma fase 2 foi executada e o Portão P8 permanece
  intocado.
- Entrega: registro completo em `docs/43` §15 (pré-condição de probe,
  tabela de cenários com contadores, leitura do checklist §6, tabela
  dos 9 itens revalidada, critérios/veredito e fronteiras), campos
  worker/host da §7 sem PENDENTE **somente neste arranjo** (campo
  Aprovações permanece PENDENTE DE APROVAÇÃO HUMANA), cabeçalho de
  `docs/43`, ponteiros em `docs/42` §12, `docs/11` (GUB-005),
  `docs/25` (GUB-005) e este handoff. Nenhum arquivo de `src/`,
  `test/`, `contracts/` ou `config/` foi alterado; nada foi instalado
  fora do contêiner e o bridge não foi reinstalado.
- Evidência no contêiner persistente (restart limpo, UID 2000):
  probe pelo código real verde (import `available:true`, baseline por
  tasks=12; `gubern runner doctor` exit 0; reconferido verde ao final,
  digest `fdb11cb6…c5b`/`0.1.0` idêntico antes/depois). Inicial atrás
  do sandbox: sessão v4 `succeeded`, attestation `none`, efeitos=1,
  journal `started→completed`. Retries atrás do sandbox pelo adapter
  real: `completed` reconciliado sem reexecução (efeitos=1, journal
  inalterado, attestation `contract worker`); `failed` reexecutado
  uma vez sob a mesma chave (efeitos 0→1, journal
  `started→failed→started→completed`); `unknown` rejeitado sem
  `--confirm-unknown-effects yes` com contadores inalterados e, com
  as duas confirmações, reconciliado sem novo efeito (efeitos=0,
  journal só `started`). Malformados: `--bogus` via adapter →
  sessão `failed`, efeitos=0, journal ausente; stdin malformado
  atrás de `bwrap`/`prlimit` reais → exit 2, stdout=0, sem
  efeito/journal (controle válido no mesmo vetor: `completed`,
  efeitos=1). Ressalva registrada: frames inválidos *emitidos pelo
  worker* atrás do sandbox não são produzíveis pelo bridge via
  adapter; o parser para esses frames segue coberto no host sobre o
  fake (E6), sem alegação atrás do sandbox.
- Validação: baseline sobre `b86018d` neste worktree com
  `npm run check` (185 testes: 183 pass, 1 fail intermitente de B11
  fechado no probe sob carga paralela do host — flake já registrado
  na Frente 22/§14.3 — e 1 skip; arquivo `runtime-real-bridge.test.ts`
  isolado verde 11/11 com B11 executando o sandbox real); pós-mudança
  com `npm run check` verde (185 testes: 183 pass, 2 skipped, 0 fail),
  blueprint e `git diff --check` verdes. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no
  padrão anterior.
- Orquestração: sessão autônoma de sprint sem subagentes pagos e sem
  reexploração ampla — leitura direta do handoff, estado git/PRs,
  backlog e somente os arquivos-alvo (`docs/42`/`docs/43` §§6–7/13–14,
  `test/runtime-real-bridge.test.ts`, APIs de `runtime-adapter`/
  `sandbox-runner`); agente principal implementou o harness somente
  dentro do contêiner, operou o contêiner persistente já aprovado
  (não delegado, por envolver o host local) e executou os gates.
  Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: **qualificado somente neste arranjo** —
  a fase 2 (P1–P10) continua não executada e **PENDENTE DE APROVAÇÃO
  HUMANA**; o Portão P8, GUB-013, GUB-012, GUB-008 e GUB-016 seguem
  preservados como pendentes, não aprovados nem executados. GUB-005
  permanece parcial: exatamente-uma-tentativa vale para o
  comportamento demonstrado deste programa neste arranjo (journal
  como cooperação, não prova isolada); zumbis do PID 1 `sleep` no
  contêiner continuam exigindo restart antes de novas medições; o
  flake B11/E12 sob carga paralela no host segue registrado. Impacto
  de segurança/autorização e multi-workspace: nenhum no repositório —
  frente documental e de execução somente dentro do contêiner local
  persistente já aprovado; nenhuma mudança de autoridade, credenciais,
  grants, dados ou escopo multi-workspace; efeitos somente em
  fixtures dentro do contêiner.

### Registro da Frente 24 (primeira fatia local do GUB-004 — projeção DAG somente leitura)

- Branch: `feat/gub-004-plan-dag`; worktree:
  `.Codex/worktrees/feat-gub-004-plan-dag`, a partir de `origin/main`
  `443399b` (merge da PR #47, Frente 23).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila:
  primeira fatia 100% local e independente do GUB-004 (planner), sem
  decomposição automática, sem proposta de runtime, sem dispatch, sem
  rede/provider/credenciais/grants e sem autoridade nova.
- Entrega: `buildTaskPlanDag` em `src/task-scheduler.ts` (projeção pura e
  determinística: níveis topológicos, desempate por `created_at`/Task ID,
  `blocked_by` com a mesma semântica do scheduler, falha fechada em
  duplicidade, referência ausente, cross-workspace, autorreferência e
  ciclo) e comando somente leitura `gubern plan dag` em `src/cli.ts`
  (forma texto revisável por nível ou `--output json` com
  `{total_tasks, level_count, levels, nodes}`; aceita apenas `--config` e
  `--output json`; reutiliza a leitura validada de `listTaskPlans`, sem
  criar `.gubern`, sem transicionar tarefas e sem despachar). Testes em
  `test/task-envelope.test.ts` (projeção pura e fail-closed) e
  `test/cli.test.ts` (integração: vazio read-only, texto/JSON, objetivo
  iniciado por "dag" continua criando plano, opções inválidas e envelope
  corrompido falham fechados). Ponteiros em `docs/20`, `docs/11`
  (GUB-004), `docs/25` (GUB-004), `README.md` e ajuda da CLI. Nenhum
  contrato em `contracts/`, perfil, scheduler de fila ou autoridade foi
  alterado.
- Validação: baseline sobre `443399b` com `npm run check` verde (185
  testes: 183 pass, 2 skips registrados); pós-implementação com
  `npm run check` verde em reexecução (188 testes: 186 pass, 2 skips —
  registros de probe preexistentes, sem relação com esta frente),
  typecheck e build incluídos; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes ao fechar a frente. O flake B11 sob carga
  paralela do mesmo UID (Frentes 22/23, `docs/43` §14.3) foi reobservado
  em suítes completas desta frente e confirmado verde isolado
  (`runtime-real-bridge.test.ts` 11/11 com o sandbox real) e em suíte
  completa reexecutada. O `package-lock.json` do `npm install` local
  não é versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente os
  arquivos-alvo (`src/task-scheduler.ts`, `src/cli.ts`,
  `test/task-envelope.test.ts`, `test/cli.test.ts`, `docs/20`); agente
  principal implementou sequencialmente e executou os gates. Nenhum
  segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos e proposta de runtime continuam pendentes; a
  projeção não autoriza dispatch nem transição. **PENDENTE DE APROVAÇÃO
  HUMANA (preservados, não aprovados nem executados):** fase 2 P1–P10
  (só após aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000), Portão P8 (`automatic_retry` em
  perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum — leitura local do
  próprio estado, grafo validado na mesma fronteira de workspace já
  existente (cross-workspace falha fechado), nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 25 (filtro somente leitura em `plan list` — segunda fatia local do GUB-004)

- Branch: `feat/gub-004-plan-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-004-plan-list-filter`, a partir de `origin/main`
  `2b9c2b8` (merge da PR #48, Frente 24).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila:
  segunda fatia 100% local e independente do GUB-004 (planner), sem
  decomposição automática, sem proposta de runtime, sem dispatch, sem
  rede/provider/credenciais/grants e sem autoridade nova.
- Entrega: `filterTaskPlans` em `src/task-scheduler.ts` (projeção pura
  sobre os planos já validados por `listTaskPlans`: filtro por `status`
  exato e/ou `workspace_id`, ordem `created_at`/Task ID preservada, falha
  fechada em status ou workspace fora do contrato do envelope) e
  `gubern plan list [--status <status>] [--workspace <id>]` em
  `src/cli.ts` (aceita somente `--config`, `--status` e `--workspace`,
  cada um no máximo uma vez; status validado contra
  `TASK_ENVELOPE_STATUSES`; workspace validado sintaticamente e contra o
  registry configurado, mesmo precedente de `ledger summary`; saída
  continua sendo o array JSON dos envelopes persistidos, sem criar
  `.gubern`, sem transicionar tarefas e sem despachar). Testes em
  `test/task-envelope.test.ts` (projeção pura e fail-closed) e
  `test/cli.test.ts` (integração: vazio filtrado read-only, filtros por
  status/workspace/combinados, persistidos inalterados, status/workspace
  inválidos, workspace fora do registry, opção repetida e opção
  desconhecida falham fechados). Ponteiros em `docs/20`, `docs/11`
  (GUB-004), `docs/25` (GUB-004), `README.md` e ajuda da CLI. Nenhum
  contrato em `contracts/`, perfil, scheduler de fila ou autoridade foi
  alterado; `plan show` e `plan dag` permanecem sem filtro.
- Validação: baseline sobre `2b9c2b8` com `npm run check` verde em
  reexecução (188 testes: 188 pass, 0 skipped; a primeira execução
  completa observou o flake de probe já registrado nas Frentes 22–24,
  confirmado verde isolado e em reexecução); pós-implementação com
  `npm run check` verde (190 testes; uma execução completa com 190 pass
  e a de fechamento com 187 pass + 3 skips de probe E12/S12/B11 sob
  carga paralela do mesmo UID — flake já registrado nas Frentes 22–24,
  com `runtime-real-bridge.test.ts` isolado verde 11/11 executando o
  sandbox real), `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes ao fechar a frente, sem alegação além da
  evidência dos testes. O `package-lock.json` do `npm install`
  local não é versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/task-scheduler.ts`, `src/cli.ts`,
  `test/task-envelope.test.ts`, `test/cli.test.ts`, `docs/20`,
  `docs/11`, `docs/25`); agente principal implementou sequencialmente e
  executou os gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos e proposta de runtime continuam pendentes; o
  filtro não autoriza dispatch nem transição e não altera a validação
  do grafo (um grafo inválido continua bloqueando a leitura antes do
  filtro). **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados
  nem executados):** fase 2 P1–P10 (só após aprovação exata,
  exclusivamente no contêiner persistente `gubern-qual-front21` como
  UID 2000), Portão P8 (`automatic_retry` em perfil real), GUB-013,
  GUB-012, GUB-008 e GUB-016. Impacto de segurança/autorização e
  multi-workspace: nenhum novo acesso — o filtro lê somente o próprio
  estado local já legível por `plan list` sem filtro, com workspace
  exigido no registry configurado; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 26 (filtro somente leitura em `ledger list` — fatia local do GUB-017)

- Branch: `feat/gub-017-ledger-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-017-ledger-list-filter`, a partir de
  `origin/main` `be39fae` (merge da PR #49, Frente 25).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 25: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova.
- Entrega: `filterEventRecords` em `src/event-ledger.ts` (projeção pura
  sobre os registros já verificados por `readEventLedger`: filtro exato
  por `workspace_id` e/ou `event_type`, ordem do ledger preservada,
  falha fechada em workspace/tipo fora do contrato gravável) e
  `gubern ledger list [--limit <n>] [--workspace <id>] [--event-type
  <type>]` em `src/cli.ts` (aceita somente `--config`, `--limit`,
  `--workspace` e `--event-type`, cada um no máximo uma vez; workspace
  validado sintaticamente e contra o registry configurado, mesmo
  precedente de `ledger summary`/`plan list`; tipo validado no formato
  `domínio.acao` gravável; `--limit` aplicado **depois** do filtro, os
  mais recentes que casam; saída aditiva `{total_events,
  filtered_events, returned, records}`, com `total_events` inalterado;
  nenhum evento escrito ou transicionado). Testes em
  `test/event-ledger.test.ts` (projeção pura: nenhum/workspace/tipo/
  combinados/sem casamento, ordem, inválidos fail-closed) e
  `test/cli.test.ts` (integração: sem filtro, por workspace, por tipo,
  combinados com limite, limite após o filtro, sem casamento, workspace
  fora do registry/sintaxe inválida, tipo inválido, opção estranha e
  repetida falham fechados, ledger persistido inalterado). Ponteiros
  em `docs/18`, `docs/11` (GUB-017), `docs/25` (GUB-017), `README.md`
  e ajuda da CLI. Nenhum contrato em `contracts/`, perfil, cadeia de
  hash ou autoridade foi alterado; `ledger summary`/`freshness`/
  `verify` permanecem sem o filtro de tipo.
- Validação: baseline sobre `be39fae` com `npm run check` verde (190
  testes: 189 pass, 1 skip de probe); pós-implementação com
  `npm run check` verde em reexecução (192 testes: 192 pass, 0
  skipped), typecheck e build incluídos — duas execuções completas
  anteriores observaram o flake B11/E12 já registrado nas Frentes
  22–25 (probe fechado sob carga paralela do mesmo UID), confirmado
  verde isolado (`runtime-real-bridge.test.ts` 11/11 com o sandbox
  real; `event-ledger`+`cli` 53/53) e na reexecução completa sem
  alegação além da evidência; `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes. O `package-lock.json` do `npm install`
  local não é versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem
  reexploração ampla — leitura direta do handoff, estado git/PRs,
  backlog e somente os arquivos-alvo (`src/event-ledger.ts`,
  `src/cli.ts`, `test/event-ledger.test.ts`, `test/cli.test.ts`,
  `docs/18`, `docs/11`, `docs/25`); agente principal implementou
  sequencialmente e executou os gates. Nenhum segredo foi lido ou
  delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; o filtro não
  muda a verificação da cadeia (um ledger inválido continua falhando
  antes do filtro) nem cria `.gubern` novo além da preparação de
  estado já existente de `ledgerCommand`. **PENDENTE DE APROVAÇÃO
  HUMANA (preservados, não aprovados nem executados):** fase 2 P1–P10
  (só após aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000), Portão P8 (`automatic_retry`
  em perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum novo acesso — o
  filtro lê somente o próprio ledger local já legível por
  `ledger list` sem filtro, com workspace exigido no registry
  configurado e eventos não escopados excluídos do filtro por
  workspace; nenhuma autoridade, grant, credencial, rede, provider
  ou escrita fora do worktree da frente.

### Registro da Frente 27 (filtro somente leitura em `task list` — terceira fatia local do GUB-004)

- Branch: `feat/gub-004-task-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-004-task-list-filter`, a partir de
  `origin/main` `6b9112f` (merge da PR #50, Frente 26).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 26: terceira fatia 100% local e
  independente do GUB-004 (planner), sem decomposição automática, sem
  proposta de runtime, sem dispatch, sem rede/provider/credenciais/grants
  e sem autoridade nova.
- Entrega: `gubern task list [--status <status>] [--workspace <id>]` em
  `src/cli.ts` (ramo `list` de `manageTasks` somente leitura: aceita
  somente `--config`, `--status` e `--workspace`, cada um no máximo uma
  vez; status validado contra `TASK_ENVELOPE_STATUSES`; workspace
  validado sintaticamente e contra o registry configurado, mesmo
  precedente de `plan list`/`ledger list`; leitura com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** — as demais
  operações de `task` mantêm a preparação de estado existente; reaplica
  `filterTaskPlans` sobre os planos já validados por `listTaskPlans`,
  preservando colunas/ordem, com `Total:` contando as linhas filtradas e
  mensagens distintas para estado vazio (`Nenhuma tarefa persistida no
  GUBERN.`) e filtro sem casamento (`Nenhuma tarefa corresponde ao
  filtro.`); nenhum envelope escrito ou transicionado). Comentário de
  `filterTaskPlans` em `src/task-scheduler.ts` atualizado para o reuso.
  Testes em `test/cli.test.ts` (integração: vazio filtrado read-only sem
  criar `.gubern`, sem filtro, por status, por workspace, combinados,
  sem casamento, persistidos inalterados, status/workspace inválidos,
  workspace fora do registry, opção repetida e desconhecida falham
  fechados, grafo em ciclo continua bloqueando antes do filtro).
  Ponteiros em `docs/20`, `docs/11` (GUB-004), `docs/25` (GUB-004),
  `README.md` e ajuda da CLI. Nenhum contrato em `contracts/`, perfil,
  scheduler de fila ou autoridade foi alterado; `task scheduler`/`show` e
  as transições permanecem como estavam.
- Validação: baseline sobre `6b9112f` com `npm run check` verde (192
  testes: 190 pass, 2 skips de probe); teste focado `task list` verde
  (2/2, incluindo o ciclo pré-existente); pós-implementação com
  `npm run check` verde em reexecução (193 testes: 193 pass, 0 skipped;
  execução de fechamento verde com 191 pass + 2 skips de probe) —
  execuções completas desta frente reobservaram flakes já registrados
  nas Frentes 22–26 (no supervisor, `created` vs `failed-closed`,
  confirmado verde isolado 14/14 com S12 executando o sandbox real; no
  B11 fechado no probe sob carga paralela do mesmo UID, confirmado
  verde isolado 11/11 com o sandbox real), sem alegação além da evidência;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes.
  O `package-lock.json` do `npm install` local não é versionado e é
  removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/cli.ts` `manageTasks`/`listPlanEnvelopes`,
  `src/task-scheduler.ts`, `test/cli.test.ts`, `docs/20`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou
  os gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos e proposta de runtime continuam pendentes; o
  filtro não altera a validação do grafo (um grafo inválido continua
  bloqueando a leitura antes do filtro) e `task list` deixa de criar o
  diretório de estado em projeto vazio, alinhando-se a `plan list` (as
  demais operações de `task` preservam a preparação existente).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados):** fase 2 P1–P10 (só após aprovação exata, exclusivamente
  no contêiner persistente `gubern-qual-front21` como UID 2000), Portão
  P8 (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum
  novo acesso — o filtro lê somente o próprio estado local já legível
  por `task list`/`plan list` sem filtro, com workspace exigido no
  registry configurado; nenhuma autoridade, grant, credencial, rede,
  provider ou escrita fora do worktree da frente.

### Registro da Frente 28 (filtro somente leitura em `worktree list` — fatia local do GUB-006)

- Branch: `feat/gub-006-worktree-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-006-worktree-list-filter`, a partir de
  `origin/main` `6c6c1d8` (merge da PR #51, Frente 27).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 27: fatia 100% local e
  independente do GUB-006 (Git worktree manager), sem escrita/transição/
  dispatch, sem rede/provider/credenciais/grants e sem autoridade nova.
- Entrega: `filterManagedWorktrees` em `src/worktree-manager.ts` (projeção
  pura sobre os registros já validados por `listManagedWorktrees`: filtro
  exato por `workspace_id`, ordem preservada, falha fechada em workspace
  fora do contrato) e `listManagedWorktrees` retorna `[]` quando o
  diretório de estado ainda não existe (`ENOENT`), sem criar estado — os
  chamadores que executam/transicionam preparam o estado antes e não
  dependem desse `ENOENT`; `gubern worktree list [--workspace <id>]` em
  `src/cli.ts` (aceita somente `--config` e `--workspace`, cada um no
  máximo uma vez; workspace validado sintaticamente e contra o registry
  configurado, mesmo precedente de `plan list`/`task list`/`ledger list`;
  leitura com `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** —
  `create`/`remove` mantêm a preparação de estado existente; `lstat` de
  presença somente nos registros filtrados; mensagens distintas para
  estado vazio (`Nenhum worktree gerenciado pelo GUBERN.`) e filtro sem
  casamento (`Nenhum worktree corresponde ao filtro.`); nenhum metadado
  escrito ou transicionado). Testes novos em
  `test/worktree-manager.test.ts` (projeção pura: nenhum/workspace/sem
  casamento/vazio, inválidos fail-closed; listagem vazia sem estado) e em
  `test/cli.test.ts` (integração: vazio filtrado e sem filtro read-only sem
  criar `.gubern`, sem filtro, por workspace, sem casamento, metadados e
  ledger persistidos inalterados, workspace inválido/fora do registry,
  opção repetida e desconhecida falham fechados). Ponteiros em `docs/19`,
  `docs/11` (GUB-006), `docs/25` (GUB-006), `README.md`,
  `scripts/validate-blueprint.sh` (novo arquivo de teste) e ajuda da CLI.
  Nenhum contrato em `contracts/`, perfil, scheduler ou autoridade foi
  alterado; `worktree create`/`remove` permanecem como estavam.
- Validação: baseline sobre `6c6c1d8` com `npm run check` verde (193
  testes: 192 pass, 1 skip de probe registrado); pós-implementação com
  `npm run check` verde (196 testes: 196 pass, 0 skipped), typecheck e
  build incluídos — execuções completas de fechamento reobservaram o
  flake B11 já registrado nas Frentes 22–27 (probe fechado sob carga
  paralela do mesmo UID), confirmado verde isolado
  (`runtime-real-bridge.test.ts` 11/11 com o sandbox real) e na primeira
  execução completa pós-implementação, sem alegação além da evidência;
  testes focados `worktree-manager` + `cli` verdes
  (53/53, com o novo teste de integração executando Git real);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes.
  O `package-lock.json` do `npm install` local não é versionado e é
  removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/worktree-manager.ts`, `src/cli.ts`
  `manageWorktree`, `test/cli.test.ts`, `docs/19`, `docs/11`, `docs/25`);
  agente principal implementou sequencialmente e executou os gates.
  Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-006 permanece parcial como manager
  completo (criação/remoção já existentes sem filtro novo); o filtro não
  altera a validação dos metadados (um registro inválido continua
  bloqueando a leitura antes do filtro) e `worktree list` deixa de criar
  o diretório de estado em projeto vazio, alinhando-se a
  `plan list`/`task list` (as demais operações de `worktree` preservam a
  preparação existente). **PENDENTE DE APROVAÇÃO HUMANA (preservados,
  não aprovados nem executados):** fase 2 P1–P10 (só após aprovação
  exata, exclusivamente no contêiner persistente `gubern-qual-front21`
  como UID 2000), Portão P8 (`automatic_retry` em perfil real), GUB-013,
  GUB-012, GUB-008 e GUB-016. Impacto de segurança/autorização e
  multi-workspace: nenhum novo acesso — o filtro lê somente o próprio
  estado local já legível por `worktree list` sem filtro, com workspace
  exigido no registry configurado; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 29 (filtro somente leitura em `gate list` — fatia local do GUB-009)

- Branch: `feat/gub-009-gate-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-009-gate-list-filter`, a partir de
  `origin/main` `4d270b6` (merge da PR #52, Frente 28).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 28: fatia 100% local e
  independente do GUB-009 (quality gate registry), sem escrita/transição/
  dispatch, sem rede/provider/credenciais/grants e sem autoridade nova.
- Entrega: `filterQualityGates` em `src/gate-registry.ts` (projeção pura
  sobre os gates já validados por `loadQualityGates`: filtro exato por
  `workspace_id`, ordem preservada, falha fechada em workspace fora do
  contrato) e `loadQualityGates` retorna `[]` quando o diretório de estado
  ainda não existe (`ENOENT` do `realpath`), sem criar estado — o caminho
  de `gate check`/`checks` prepara o estado antes e não depende desse
  `ENOENT`; um estado existente sem `gates.yaml` continua falhando fechado
  com o erro de registry não encontrado. `gubern gate list [--workspace
  <id>]` em `src/cli.ts` (ramo `list` de `gateCommand` somente leitura:
  aceita somente `--config` e `--workspace`, cada um no máximo uma vez;
  workspace validado sintaticamente e contra o registry configurado,
  mesmo precedente de `plan list`/`task list`/`worktree list`; leitura com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** —
  `check`/`checks` mantêm a preparação de estado existente; mensagens
  distintas para estado vazio (`Nenhum gate configurado. …`) e filtro sem
  casamento (`Nenhum gate corresponde ao filtro.`); nenhum registry,
  registro de check ou ledger escrito). Testes novos em
  `test/gate-registry.test.ts` (projeção pura: nenhum/workspace/sem
  casamento/vazio, inválidos fail-closed; leitura vazia sem estado) e em
  `test/cli.test.ts` (integração: vazio filtrado e sem filtro read-only sem
  criar `.gubern`, estado sem `gates.yaml` fail-closed, sem filtro, por
  workspace, sem casamento, registry persistido inalterado e nenhum
  `gate-checks` criado, workspace inválido/fora do registry, opção
  repetida e desconhecida falham fechados, `gate check --workspace`
  continua recusado). Ponteiros em `docs/23`, `docs/11` (GUB-009),
  `docs/25` (GUB-009), `README.md` e ajuda da CLI. Nenhum contrato em
  `contracts/`, perfil, scheduler ou autoridade foi alterado;
  `gate check`/`checks` permanecem como estavam.
- Validação: baseline sobre `4d270b6` com `npm run check` (196 testes:
  194 pass, 1 skip de probe e 1 fail do flake S12 do supervisor já
  registrado nas Frentes 22–28, confirmado verde isolado 14/14 com o
  sandbox real); pós-implementação com `npm run check` verde em
  reexecução (199 testes: 197 pass, 2 skips de probe registrados,
  0 fail), typecheck e build incluídos — a primeira execução completa
  pós-implementação observou o flake E12 já registrado (probe fechado sob
  carga paralela do mesmo UID), confirmado verde isolado
  (`runtime-effect-identity` + `gate-registry` 20/20 com o sandbox real;
  `gate list` na CLI 2/2); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e é removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/gate-registry.ts`, `src/cli.ts` `gateCommand`,
  `test/gate-registry.test.ts`, `test/cli.test.ts`, `docs/23`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou os
  gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-009 permanece implementado localmente
  como registry; esta fatia não altera execução de gates nem a validação
  do registry (um registry inválido continua bloqueando a leitura antes
  do filtro) e `gate list` deixa de criar o diretório de estado em
  projeto vazio, alinhando-se a `plan list`/`task list`/`worktree list`
  (`check`/`checks` preservam a preparação existente). **PENDENTE DE
  APROVAÇÃO HUMANA (preservados, não aprovados nem executados):** fase 2
  P1–P10 (só após aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000), Portão P8 (`automatic_retry` em
  perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum novo acesso — o filtro
  lê somente o próprio registry local já legível por `gate list` sem
  filtro, com workspace exigido no registry configurado; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do
  worktree da frente.

### Registro da Frente 30 (filtro somente leitura em `review list` — fatia local do GUB-010)

- Branch: `feat/gub-010-review-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-010-review-list-filter`, a partir de
  `origin/main` `29d8547` (merge da PR #53, Frente 29).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 29: fatia 100% local e
  independente do GUB-010 (independent review), sem escrita/transição/
  dispatch, sem rede/provider/credenciais/grants e sem autoridade nova.
- Entrega: `filterReviewerProfiles` em `src/review-registry.ts` (projeção
  pura sobre os reviewers já validados por `loadReviewerProfiles`: filtro
  exato por `workspace_id`, ordem preservada, falha fechada em workspace
  fora do contrato) e `loadReviewerProfiles` retorna `[]` quando o
  diretório de estado ainda não existe (`ENOENT` do `realpath`), sem criar
  estado — o caminho de `review run` prepara o estado antes e não depende
  desse `ENOENT`; um estado existente sem `reviewers.yaml` continua
  falhando fechado com o erro de registry não encontrado.
  `gubern review list [--workspace <id>]` em `src/cli.ts` (ramo `list` de
  `reviewCommand` somente leitura: aceita somente `--config` e
  `--workspace`, cada um no máximo uma vez; workspace validado
  sintaticamente e contra o registry configurado, mesmo precedente de
  `gate list`; leitura com `assertStateInsideProjectReadOnly`, **sem criar
  `.gubern`** — `run`/`show`/`history` mantêm a preparação de estado
  existente; mensagens distintas para estado vazio (`Nenhum reviewer
  configurado. …`, preservada) e filtro sem casamento (`Nenhum reviewer
  corresponde ao filtro.`); nenhum registry, registro de revisão ou
  ledger escrito). Testes novos em `test/review-registry.test.ts`
  (projeção pura: nenhum/workspace/sem casamento/vazio, inválidos
  fail-closed; leitura vazia sem estado) e em `test/cli.test.ts`
  (integração: vazio filtrado e sem filtro read-only sem criar `.gubern`,
  estado sem `reviewers.yaml` fail-closed, sem filtro, por workspace, sem
  casamento, registry persistido inalterado e nenhum `reviews` criado,
  workspace inválido/fora do registry, opção repetida e desconhecida
  falham fechados, `review run --workspace` continua recusado). Ponteiros
  em `docs/26`, `docs/11` (GUB-010), `docs/25` (GUB-010), `README.md` e
  ajuda da CLI. Nenhum contrato em `contracts/`, perfil, scheduler ou
  autoridade foi alterado; `review run`/`show`/`history` permanecem como
  estavam.
- Validação: baseline sobre `29d8547` com `npm run check` verde (199
  testes: 198 pass, 1 skip de probe); pós-implementação com `npm run
  check` verde (202 testes: 201 pass, 1 skip de probe registrado;
  reexecução final verde com 200 pass + 2 skips de probe — uma execução
  completa intermediária reobservou o flake do supervisor
  `created` vs `failed-closed` já registrado nas Frentes 22–29,
  confirmado verde isolado 14/14 com o sandbox real),
  typecheck e build incluídos; `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes ao fechar a frente. O
  `package-lock.json` do `npm install` local não é versionado e é
  removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/review-registry.ts`, `src/cli.ts`
  `reviewCommand`, `test/review-registry.test.ts`, `test/cli.test.ts`,
  `docs/26`, `docs/11`, `docs/25`); agente principal implementou
  sequencialmente e executou os gates. Nenhum segredo foi lido ou
  delegado.
- Limites e riscos residuais: GUB-010 permanece implementado localmente
  como adapter; esta fatia não altera execução de revisão nem a validação
  do registry (um registry inválido continua bloqueando a leitura antes
  do filtro) e `review list` deixa de criar o diretório de estado em
  projeto vazio, alinhando-se a `gate list`/`worktree list`
  (`run`/`show`/`history` preservam a preparação existente).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados):** fase 2 P1–P10 (só após aprovação exata, exclusivamente
  no contêiner persistente `gubern-qual-front21` como UID 2000), Portão
  P8 (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum
  novo acesso — o filtro lê somente o próprio registry local já legível
  por `review list` sem filtro, com workspace exigido no registry
  configurado; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita fora do worktree da frente.

### Registro da Frente 31 (filtro somente leitura em `skill list` — fatia local do GUB-011)

- Branch: `feat/gub-011-skill-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-011-skill-list-filter`, a partir de
  `origin/main` `6875418` (merge da PR #54, Frente 30).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 30: fatia 100% local e
  independente do GUB-011 (skill registry), sem escrita/transição/
  dispatch, sem rede/provider/credenciais/grants e sem autoridade nova.
- Entrega: `filterSkillEntries` em `src/skill-registry.ts` (projeção
  pura sobre as skills já validadas por `loadSkillRegistry`: filtro
  exato por `workspace_id`, ordem preservada, falha fechada em workspace
  fora do contrato) e `loadSkillRegistry` retorna `[]` quando o
  diretório de estado ainda não existe (`ENOENT` do `realpath`), sem
  criar estado — o caminho de `skill validate`/`verify` prepara o
  estado antes e não depende desse `ENOENT`; um estado existente sem
  `skills.yaml` continua falhando fechado com o erro de registry não
  encontrado. `gubern skill list [--workspace <id>]` em `src/cli.ts`
  (ramo `list` de `skillCommand` somente leitura: aceita somente
  `--config` e `--workspace`, cada um no máximo uma vez; workspace
  validado sintaticamente e contra o registry configurado, mesmo
  precedente de `review list`; leitura com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** —
  `validate`/`verify` mantêm a preparação de estado existente; a
  recusa pré-existente de skill com workspace não configurado é
  preservada e avaliada sobre todas as skills antes do filtro;
  mensagens distintas para estado vazio (`Nenhuma skill registrada.
  …`, preservada) e filtro sem casamento (`Nenhuma skill corresponde
  ao filtro.`); nenhum registry ou ledger de verificação escrito).
  Testes novos em `test/skill-registry.test.ts` (projeção pura:
  nenhum/workspace/sem casamento/vazio, inválidos fail-closed; leitura
  vazia sem estado) e em `test/cli.test.ts` (integração: vazio filtrado
  e sem filtro read-only sem criar `.gubern`, estado sem `skills.yaml`
  fail-closed, sem filtro, por workspace, sem casamento, registry
  persistido inalterado e nenhum ledger criado, workspace
  inválido/fora do registry, opção repetida e desconhecida falham
  fechados, `skill validate --workspace` continua recusado, skill com
  workspace não configurado falha fechado antes do filtro). Ponteiros
  em `docs/27`, `docs/11` (GUB-011), `docs/25` (GUB-011), `README.md` e
  ajuda da CLI. Nenhum contrato em `contracts/`, perfil, scheduler ou
  autoridade foi alterado; `skill validate`/`verify` permanecem como
  estavam.
- Validação: baseline sobre `6875418` com `npm run check` verde (202
  testes: 202 pass, 0 skipped); pós-implementação com `npm run check`
  verde em reexecução (205 testes: 203 pass, 2 skips de probe
  registrados, 0 fail), typecheck e build incluídos — a primeira
  execução completa pós-implementação observou o flake do supervisor
  `created` vs `failed-closed` já registrado nas Frentes 22–30,
  confirmado verde isolado 14/14 com o sandbox real; testes focados
  `skill-registry` + `cli` verdes (60/60); `bash
  ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao
  fechar a frente. O `package-lock.json` do `npm install` local não é
  versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/skill-registry.ts`, `src/cli.ts`
  `skillCommand`, `test/skill-registry.test.ts`, `test/cli.test.ts`,
  `docs/27`, `docs/11`, `docs/25`); agente principal implementou
  sequencialmente e executou os gates. Nenhum segredo foi lido ou
  delegado.
- Limites e riscos residuais: GUB-011 permanece implementado localmente
  como metadata registry; proveniência assinada, revisão semântica e
  instalação continuam pendentes; esta fatia não altera a verificação
  de checksum nem a validação do registry (um registry inválido
  continua bloqueando a leitura antes do filtro) e `skill list` deixa
  de criar o diretório de estado em projeto vazio, alinhando-se a
  `review list`/`gate list` (`validate`/`verify` preservam a
  preparação existente). **PENDENTE DE APROVAÇÃO HUMANA (preservados,
  não aprovados nem executados):** fase 2 P1–P10 (só após aprovação
  exata, exclusivamente no contêiner persistente `gubern-qual-front21`
  como UID 2000), Portão P8 (`automatic_retry` em perfil real), GUB-013,
  GUB-012, GUB-008 e GUB-016. Impacto de segurança/autorização e
  multi-workspace: nenhum novo acesso — o filtro lê somente o próprio
  registry local já legível por `skill list` sem filtro, com workspace
  exigido no registry configurado e skills de outros workspaces
  excluídas do resultado filtrado; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 32 (filtro somente leitura em `runtime list --workspace` — fatia local do GUB-017)

- Branch: `feat/gub-017-runtime-list-filter`; worktree:
  `.Codex/worktrees/feat-gub-017-runtime-list-filter`, a partir de
  `origin/main` `9cb9152` (merge da PR #55, Frente 31).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 31: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova.
- Entrega: `parseHistoryFilters`/`selectHistory` em `src/cli.ts` estendidos
  com `workspace_id` opt-in (`allowWorkspace`, habilitado somente para
  `runtime list` nesta fatia): filtro exato por `workspace_id` combinado a
  `--task`/`--status`, com `--limit` aplicado **depois** de todos os filtros
  (semântica preservada de `selectHistory`); `gubern runtime list
  [--task <id>] [--status <status>] [--limit <n>] [--workspace <id>]` aceita
  somente `--config`/`--task`/`--status`/`--limit`/`--workspace`, cada um no
  máximo uma vez; workspace validado sintaticamente
  (`^[a-z0-9][a-z0-9-]{0,62}$`) e contra o registry configurado, mesmo
  precedente de `skill list`/`review list`; ramo `list` de `runtimeCommand`
  somente leitura com `assertStateInsideProjectReadOnly`, **sem criar
  `.gubern`** (`status`/`recover`/`retry`/`auto-retry`/`run`/`supervisor`
  mantêm a preparação de estado existente); mensagens distintas para estado
  vazio (`Nenhuma Runtime Session registrada.`) e filtro sem casamento
  (`Nenhuma Runtime Session corresponde ao filtro.`); exibição de uso
  reportado pelo worker inalterada. `listRuntimeSessionRecords` em
  `src/runtime-session.ts` retorna `[]` quando o diretório de estado ainda
  não existe (`ENOENT` do `realpath`), sem criar estado — os demais
  chamadores preparam o estado antes e não dependem desse `ENOENT`; um
  estado existente inválido continua falhando fechado na leitura dos
  registros. Teste novo em `test/cli.test.ts` (integração: vazio filtrado e
  sem filtro read-only sem criar `.gubern`, sem filtro, por workspace,
  combinados com `--status`/`--task`, `--limit` após o filtro, sem
  casamento, registros persistidos inalterados, workspace inválido/fora do
  registry, opção repetida e desconhecida e status inválido falham
  fechados, `runner runs --workspace` continua recusado). Ponteiros em
  `docs/22`, `docs/11` (GUB-017), `docs/25` (GUB-017), `README.md` e ajuda
  da CLI. Nenhum contrato em `contracts/`, perfil, scheduler ou autoridade
  foi alterado; `runner runs`/`gate checks`/`review history` permanecem
  sem `--workspace` nesta fatia.
- Validação: baseline sobre `9cb9152` com `npm run check` verde (205
  testes: 203 pass, 2 skips de probe registrados); pós-implementação com
  `npm run check` verde (206 testes: 204 pass, 2 skips de probe
  registrados, 0 fail), typecheck e build incluídos; teste focado `cli`
  verde (55/55); `bash ./scripts/validate-blueprint.sh` e `git diff
  --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e é removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/cli.ts` `parseHistoryFilters`/`selectHistory`/
  `runtimeCommand`, `src/runtime-session.ts`
  `listRuntimeSessionRecords`, `src/local-records.ts`,
  `test/cli.test.ts`, `docs/22`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi
  lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não altera
  a validação dos registros (um registro inválido continua bloqueando a
  leitura antes do filtro) e `runtime list` deixa de criar o diretório de
  estado em projeto vazio, alinhando-se a `skill list`/`review list`/
  `gate list` (as demais operações de `runtime` preservam a preparação
  existente). **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados
  nem executados):** fase 2 P1–P10 (só após aprovação exata, exclusivamente
  no contêiner persistente `gubern-qual-front21` como UID 2000), Portão
  P8 (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum
  novo acesso — o filtro lê somente o próprio estado local já legível por
  `runtime list` sem filtro, com workspace exigido no registry configurado
  e sessões de outros workspaces excluídas do resultado filtrado; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do
  worktree da frente.

### Registro da Frente 33 (filtro somente leitura em `runner runs --workspace` — fatia local do GUB-017)

- Branch: `feat/gub-017-runner-runs-filter`; worktree:
  `.Codex/worktrees/feat-gub-017-runner-runs-filter`, a partir de
  `origin/main` `3f105b1` (merge da PR #56, Frente 32).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 32: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova.
- Entrega: `parseHistoryFilters`/`selectHistory` em `src/cli.ts` estendidos
  com `workspace_id` opt-in (`allowWorkspace`, já habilitado para
  `runtime list` na Frente 32 e agora também para `runner runs` nesta
  fatia): filtro exato por `workspace_id` combinado a
  `--task`/`--status`, com `--limit` aplicado **depois** de todos os filtros
  (semântica preservada de `selectHistory`); `gubern runner runs
  [--task <id>] [--status <status>] [--limit <n>] [--workspace <id>]` aceita
  somente `--config`/`--task`/`--status`/`--limit`/`--workspace`, cada um no
  máximo uma vez; workspace validado sintaticamente
  (`^[a-z0-9][a-z0-9-]{0,62}$`) e contra o registry configurado, mesmo
  precedente de `runtime list`/`skill list`; ramo `runs` de `runnerCommand`
  somente leitura movido para antes de `ensureStateInsideProject`, com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`**
  (`doctor`/`profiles`/`run` mantêm a preparação de estado existente);
  mensagens distintas para estado vazio (`Nenhuma execução runner registrada.`)
  e filtro sem casamento (`Nenhuma execução runner corresponde ao filtro.`);
  tabela de saída inalterada. `listRunnerRunRecords` em
  `src/sandbox-runner.ts` retorna `[]` quando o diretório de estado ainda
  não existe (`ENOENT` do `realpath`), sem criar estado — os demais
  chamadores preparam o estado antes e não dependem desse `ENOENT`; um
  estado existente inválido continua falhando fechado na leitura dos
  registros. Teste novo em `test/cli.test.ts` (integração: vazio filtrado e
  sem filtro read-only sem criar `.gubern`, sem filtro, por workspace,
  combinados com `--status`/`--task`, `--limit` após o filtro, sem
  casamento, registros persistidos inalterados, workspace inválido/fora do
  registry, opção repetida e desconhecida e status inválido falham
  fechados) e asserção do teste de `runtime list` atualizada para
  `gate checks --workspace` como histórico ainda sem o filtro. Ponteiros em
  `docs/35`, `docs/11` (GUB-017), `docs/25` (GUB-017), `README.md` e ajuda
  da CLI. Nenhum contrato em `contracts/`, perfil, scheduler ou autoridade
  foi alterado; `gate checks`/`review history` permanecem sem `--workspace`
  nesta fatia.
- Validação: baseline sobre `3f105b1` com `npm run check` verde (206
  testes: 205 pass, 1 skip de probe registrado); pós-implementação com
  `npm run check` verde (207 testes: 206 pass, 1 skip de probe
  registrado, 0 fail), typecheck e build incluídos; teste focado `cli`
  verde (56/56); `bash ./scripts/validate-blueprint.sh` e `git diff
  --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e é removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/cli.ts` `parseHistoryFilters`/`selectHistory`/
  `runnerCommand`, `src/sandbox-runner.ts` `listRunnerRunRecords`,
  `src/local-records.ts`, `test/cli.test.ts`, `docs/35`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou os
  gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não altera
  a validação dos registros (um registro inválido continua bloqueando a
  leitura antes do filtro) e `runner runs` deixa de criar o diretório de
  estado em projeto vazio, alinhando-se a `runtime list` (as demais
  operações de `runner` preservam a preparação existente).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados):** fase 2 P1–P10 (só após aprovação exata, exclusivamente
  no contêiner persistente `gubern-qual-front21` como UID 2000), Portão
  P8 (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum
  novo acesso — o filtro lê somente o próprio estado local já legível por
  `runner runs` sem filtro, com workspace exigido no registry configurado
  e execuções de outros workspaces excluídas do resultado filtrado; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do
  worktree da frente.

### Registro da Frente 34 (filtro somente leitura em `gate checks --workspace` — fatia local do GUB-017)

- Branch: `feat/gub-017-gate-checks-filter`; worktree:
  `.Codex/worktrees/feat-gub-017-gate-checks-filter`, a partir de
  `origin/main` `e02d181` (merge da PR #57, Frente 33).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 33: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova.
- Entrega: `parseHistoryFilters`/`selectHistory` em `src/cli.ts` estendidos
  com `workspace_id` opt-in (`allowWorkspace`, já habilitado para
  `runtime list` na Frente 32 e `runner runs` na Frente 33 e agora também
  para `gate checks` nesta fatia): filtro exato por `workspace_id`
  combinado a `--task`/`--status`, com `--limit` aplicado **depois** de
  todos os filtros (semântica preservada de `selectHistory`);
  `gubern gate checks [--task <id>] [--status <status>] [--limit <n>]
  [--workspace <id>]` aceita somente `--config`/`--task`/`--status`/
  `--limit`/`--workspace`, cada um no máximo uma vez; workspace validado
  sintaticamente (`^[a-z0-9][a-z0-9-]{0,62}$`) e contra o registry
  configurado, mesmo precedente de `runner runs`/`runtime list`; ramo
  `checks` de `gateCommand` somente leitura movido para antes de
  `ensureStateInsideProject`, com `assertStateInsideProjectReadOnly`,
  **sem criar `.gubern`** (`list`/`check` mantêm a preparação de estado
  existente); mensagens distintas para estado vazio (`Nenhum gate check
  registrado.`) e filtro sem casamento (`Nenhum gate check corresponde ao
  filtro.`); tabela de saída e rodapé inalterados.
  `listGateCheckRecords` em `src/gate-registry.ts` retorna `[]` quando o
  diretório de estado ainda não existe (`ENOENT` do `realpath`), sem
  criar estado — os demais chamadores preparam o estado antes e não
  dependem desse `ENOENT`; um estado existente inválido continua
  falhando fechado na leitura dos registros. Teste novo em
  `test/cli.test.ts` (integração: vazio filtrado e sem filtro read-only
  sem criar `.gubern`, sem filtro, por workspace, combinados com
  `--status`/`--task`, `--limit` após o filtro, sem casamento, registros
  persistidos inalterados, workspace inválido/fora do registry, opção
  repetida e desconhecida e status inválido falham fechados) e asserção
  do teste de `runtime list` atualizada para `review history --workspace`
  como histórico ainda sem o filtro. Ponteiros em `docs/35`, `docs/11`
  (GUB-017), `docs/25` (GUB-017), `README.md` e ajuda da CLI. Nenhum
  contrato em `contracts/`, perfil, scheduler ou autoridade foi
  alterado; `review history` permanece sem `--workspace` nesta fatia.
- Validação: baseline sobre `e02d181` com `npm run check` verde (207
  testes: 206 pass, 1 skip de probe registrado); pós-implementação com
  `npm run check` verde (208 testes: 208 pass, 0 skipped, 0 fail),
  typecheck e build incluídos; teste focado `cli` verde (57/57);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao
  fechar a frente. O `package-lock.json` do `npm install` local não é
  versionado e foi removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/cli.ts` `parseHistoryFilters`/`selectHistory`/
  `gateCommand`, `src/gate-registry.ts` `listGateCheckRecords`,
  `src/local-records.ts`, `test/cli.test.ts`, `docs/35`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou os
  gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a validação dos registros (um registro inválido continua
  bloqueando a leitura antes do filtro) e `gate checks` deixa de criar o
  diretório de estado em projeto vazio, alinhando-se a `runner runs`
  (as demais operações de `gate` preservam a preparação existente).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados):** fase 2 P1–P10 (só após aprovação exata, exclusivamente
  no contêiner persistente `gubern-qual-front21` como UID 2000), Portão
  P8 (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum
  novo acesso — o filtro lê somente o próprio estado local já legível
  por `gate checks` sem filtro, com workspace exigido no registry
  configurado e checks de outros workspaces excluídos do resultado
  filtrado; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita fora do worktree da frente.

### Registro da Frente 35 (filtro somente leitura em `review history --workspace` — fatia local do GUB-017)

- Branch: `feat/gub-017-review-history-filter`; worktree:
  `.Codex/worktrees/feat-gub-017-review-history-filter`, a partir de
  `origin/main` `005a23c` (merge da PR #58, Frente 34).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 34: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova.
- Entrega: `parseHistoryFilters`/`selectHistory` em `src/cli.ts` estendidos
  com `workspace_id` opt-in (`allowWorkspace`, já habilitado para
  `runtime list` na Frente 32, `runner runs` na Frente 33 e `gate checks`
  na Frente 34 e agora também para `review history` nesta fatia): filtro
  exato por `workspace_id` combinado a `--task`/`--status`, com `--limit`
  aplicado **depois** de todos os filtros (semântica preservada de
  `selectHistory`); `gubern review history [--task <id>] [--status
  <status>] [--limit <n>] [--workspace <id>]` aceita somente
  `--config`/`--task`/`--status`/`--limit`/`--workspace`, cada um no
  máximo uma vez; workspace validado sintaticamente
  (`^[a-z0-9][a-z0-9-]{0,62}$`) e contra o registry configurado, mesmo
  precedente de `gate checks`/`runner runs`; ramo `history` de
  `reviewCommand` somente leitura movido para antes de
  `ensureStateInsideProject`, com `assertStateInsideProjectReadOnly`,
  **sem criar `.gubern`** (`list`/`run`/`show` mantêm a preparação de
  estado existente); mensagens distintas para estado vazio (`Nenhuma
  revisão registrada.`) e filtro sem casamento (`Nenhuma revisão
  corresponde ao filtro.`); tabela de saída e rodapé inalterados.
  `listReviewRecords` em `src/review-adapter.ts` retorna `[]` quando o
  diretório de estado ainda não existe (`ENOENT` do `realpath`), sem
  criar estado — os demais chamadores preparam o estado antes e não
  dependem desse `ENOENT`; um estado existente inválido continua
  falhando fechado na leitura dos registros. Teste novo em
  `test/cli.test.ts` (integração: vazio filtrado e sem filtro read-only
  sem criar `.gubern`, sem filtro, por workspace, combinados com
  `--status`/`--task`, `--limit` após o filtro, sem casamento, registros
  persistidos inalterados, workspace inválido/fora do registry, opção
  repetida e desconhecida e status inválido falham fechados) e a
  asserção do teste de `runtime list` que exigia a recusa de
  `review history --workspace` foi removida (os quatro históricos agora
  aceitam o filtro). Ponteiros em `docs/35`, `docs/11` (GUB-017),
  `docs/25` (GUB-017), `README.md` e ajuda da CLI. Nenhum contrato em
  `contracts/`, perfil, scheduler ou autoridade foi alterado.
- Validação: baseline sobre `005a23c` com `npm run check` verde (208
  testes: 208 pass, 0 skipped); pós-implementação com `npm run check`
  verde (209 testes: 208 pass, 1 skip de probe registrado, 0 fail),
  typecheck e build incluídos; `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes ao fechar a frente. O
  `package-lock.json` do `npm install` local não é versionado e é
  removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/cli.ts` `parseHistoryFilters`/`selectHistory`/
  `reviewCommand`, `src/review-adapter.ts` `listReviewRecords`,
  `src/local-records.ts`, `test/cli.test.ts`, `docs/35`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou os
  gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a validação dos registros (um registro inválido continua
  bloqueando a leitura antes do filtro) e `review history` deixa de
  criar o diretório de estado em projeto vazio, alinhando-se a
  `gate checks` (as demais operações de `review` preservam a preparação
  existente). **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados
  nem executados):** fase 2 P1–P10 (só após aprovação exata,
  exclusivamente no contêiner persistente `gubern-qual-front21` como UID
  2000), Portão P8 (`automatic_retry` em perfil real), GUB-013, GUB-012,
  GUB-008 e GUB-016. Impacto de segurança/autorização e multi-workspace:
  nenhum novo acesso — o filtro lê somente o próprio estado local já
  legível por `review history` sem filtro, com workspace exigido no
  registry configurado e revisões de outros workspaces excluídas do
  resultado filtrado; nenhuma autoridade, grant, credencial, rede,
  provider ou escrita fora do worktree da frente.

### Registro da Frente 36 (filtro somente leitura em `plan dag --workspace` — fatia local do GUB-004)

- Branch: `feat/gub-004-plan-dag-filter`; worktree:
  `.Codex/worktrees/feat-gub-004-plan-dag-filter`, a partir de
  `origin/main` `8c48352` (merge da PR #59, Frente 35).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 35: fatia 100% local e
  independente do GUB-004 (planner), sem decomposição automática, sem
  proposta de runtime, sem dispatch, sem rede/provider/credenciais/grants
  e sem autoridade nova.
- Entrega: `gubern plan dag [--output json] [--workspace <id>]` em
  `src/cli.ts` (ramo `showPlanDag` somente leitura: aceita somente
  `--config`, `--output json` e `--workspace`, cada um no máximo uma vez;
  workspace validado sintaticamente (`^[a-z0-9][a-z0-9-]{0,62}$`) e contra
  o registry configurado, mesmo precedente de `plan list`/`task list`;
  leitura com `assertStateInsideProjectReadOnly`, **sem criar `.gubern`**;
  `listTaskPlans` valida o grafo completo **antes** do filtro, e
  `filterTaskPlans` projeta somente o workspace exato sobre os planos já
  validados antes de `buildTaskPlanDag` — como as dependências são
  intra-workspace por essa validação, a projeção filtrada permanece
  fechada; mensagens distintas em texto para estado vazio (`Nenhuma
  tarefa persistida.`, preservada) e filtro sem casamento (`Nenhuma
  tarefa corresponde ao filtro.`), com a segunda linha do estado vazio
  preservada; saída JSON inalterada em forma (`total_tasks` conta o
  filtrado); nenhum envelope escrito ou transicionado). Comentário de
  `filterTaskPlans` em `src/task-scheduler.ts` atualizado para o reuso.
  Testes em `test/cli.test.ts` (atualização da asserção de opção inválida
  de `plan dag --workspace`, agora aceita, para `--status`; teste novo de
  integração: vazio filtrado e sem filtro read-only sem criar `.gubern` em
  texto e JSON, sem filtro, por workspace em texto e JSON com níveis e
  `blocked_by` preservados, sem casamento em texto e JSON, persistidos
  inalterados, workspace inválido/fora do registry, opção repetida,
  desconhecida e `--output` inválido falham fechados, e ciclo no
  workspace **fora** do filtro continua bloqueando a leitura filtrada —
  decisão fixada em teste). Ponteiros em `docs/20`, `docs/11` (GUB-004),
  `docs/25` (GUB-004), `README.md` e ajuda da CLI. Nenhum contrato em
  `contracts/`, perfil, scheduler de fila ou autoridade foi alterado;
  `plan list`/`task list`/`show` permanecem como estavam.
- Validação: baseline sobre `8c48352` com `npm run check` verde (209
  testes: 208 pass, 1 skip de probe registrado); pós-implementação com
  `npm run check` verde (210 testes: 210 pass, 0 skipped, 0 fail),
  typecheck e build incluídos; teste focado `plan dag` verde (2/2);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao
  fechar a frente. O `package-lock.json` do `npm install` local não é
  versionado e foi removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, backlog e somente
  os arquivos-alvo (`src/cli.ts` `showPlanDag`/`listPlanEnvelopes`,
  `src/task-scheduler.ts` `filterTaskPlans`/`buildTaskPlanDag`/
  `listTaskPlans`, `test/cli.test.ts`, `docs/20`, `docs/11`, `docs/25`);
  agente principal implementou sequencialmente e executou os gates.
  Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos e proposta de runtime continuam pendentes; o
  filtro não altera a validação do grafo (um grafo inválido continua
  bloqueando a leitura antes do filtro, inclusive fora do workspace
  filtrado) e não autoriza dispatch nem transição. **PENDENTE DE
  APROVAÇÃO HUMANA (preservados, não aprovados nem executados):** fase 2
  P1–P10 (só após aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000), Portão P8 (`automatic_retry` em
  perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum novo acesso — o filtro
  lê somente o próprio estado local já legível por `plan dag` sem filtro,
  com workspace exigido no registry configurado e planos de outros
  workspaces excluídos da projeção; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 37 (filtro somente leitura em `task scheduler --workspace` — quarta fatia local do GUB-004)

- Branch: `feat/gub-004-task-scheduler-filter`; worktree:
  `.Codex/worktrees/feat-gub-004-task-scheduler-filter`, a partir de
  `origin/main` `85e8f61` (merge da PR #60, Frente 36).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 36: quarta fatia 100% local e
  independente do GUB-004 (planner), sem decomposição automática, sem
  proposta de runtime, sem dispatch, sem rede/provider/credenciais/grants
  e sem autoridade nova. Coordenação com a Trilha B: `claim-human.md` em
  `idle` e nenhuma mensagem `[ABERTA]` em `inbox-sprint.md` no início da
  frente; claim da Trilha A registrado em `.Codex/coord/claim-sprint.md`.
- Entrega: `filterSchedulerQueue` em `src/task-scheduler.ts` (projeção
  pura sobre a fila já validada por `getSchedulerQueue`/`listTaskPlans`:
  filtro exato por `workspace_id`, ordem preservada, falha fechada em
  workspace fora do contrato) e `gubern task scheduler [--workspace
  <id>]` em `src/cli.ts` (ramo `scheduler` de `manageTasks` somente
  leitura, movido para antes de `ensureStateInsideProject`: aceita
  somente `--config` e `--workspace`, cada um no máximo uma vez;
  workspace validado sintaticamente (`^[a-z0-9][a-z0-9-]{0,62}$`) e
  contra o registry configurado, mesmo precedente de
  `plan dag`/`task list`; leitura com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** em
  projeto vazio — as demais operações de `task` mantêm a preparação de
  estado existente; `getSchedulerQueue` valida o grafo completo via
  `listTaskPlans` **antes** do filtro, e como as dependências são
  intra-workspace por essa validação, a fila filtrada permanece
  fechada; mensagens distintas para fila vazia (`Fila vazia. Nenhuma
  tarefa está no estado queued.`, preservada) e filtro sem casamento
  (`Nenhuma tarefa na fila corresponde ao filtro.`), com a segunda
  linha do scheduler preservada nos dois casos; tabela e contadores
  sobre a fila filtrada; nenhum envelope escrito ou transicionado).
  Testes novos em `test/task-envelope.test.ts` (projeção pura:
  nenhum/workspace/sem casamento/vazio, inválidos fail-closed, entrada
  inalterada) e em `test/cli.test.ts` (integração: vazio filtrado e sem
  filtro read-only sem criar `.gubern`, sem filtro, por workspace com
  elegíveis/bloqueadas e `blocked_by` preservados, sem casamento,
  persistidos inalterados, workspace inválido/fora do registry, opção
  repetida e desconhecida falham fechados, e ciclo no workspace **fora**
  do filtro continua bloqueando a leitura filtrada — decisão fixada em
  teste). Ponteiros em `docs/20`, `docs/11` (GUB-004), `docs/25`
  (GUB-004), `README.md` e ajuda da CLI. Nenhum contrato em
  `contracts/`, perfil, semântica da fila/elegibilidade, scheduler de
  fila ou autoridade foi alterado; `task list`/`show` e as transições
  permanecem como estavam.
- Validação: baseline sobre `85e8f61` com `npm run check` verde (210
  testes: 208 pass, 2 skips de probe registrados); pós-implementação
  com `npm run check` verde (212 testes: execuções com 209 pass + 3
  skips e 211 pass + 1 skip de probe registrados, 0 fail), typecheck e
  build incluídos; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes ao fechar a frente. O
  `package-lock.json` do `npm install` local não é versionado e é
  removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `manageTasks`, `src/task-scheduler.ts`
  `getSchedulerQueue`/`filterTaskPlans`, `test/cli.test.ts`,
  `test/task-envelope.test.ts`, `docs/20`, `docs/11`, `docs/25`);
  agente principal implementou sequencialmente e executou os gates.
  Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos e proposta de runtime continuam pendentes; o
  filtro não altera a validação do grafo (um grafo inválido continua
  bloqueando a leitura antes do filtro, inclusive fora do workspace
  filtrado) nem autoriza dispatch ou transição, e `task scheduler`
  deixa de criar o diretório de estado em projeto vazio, alinhando-se
  a `plan list`/`task list`/`plan dag` (as demais operações de `task`
  preservam a preparação existente). **PENDENTE DE APROVAÇÃO HUMANA
  (preservados, não aprovados nem executados):** fase 2 P1–P10 (só após
  aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000), Portão P8 (`automatic_retry` em
  perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum novo acesso — o
  filtro lê somente o próprio estado local já legível por
  `task scheduler` sem filtro, com workspace exigido no registry
  configurado e tarefas de outros workspaces excluídas da fila
  projetada; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita fora do worktree da frente.

### Registro da Frente 38 (leitura somente leitura em `runner profiles` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-runner-profiles-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-runner-profiles-readonly`, a partir de
  `origin/main` `e80280e` (merge da PR #61, Frente 37).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 37: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` ativo (GUB-013 desenho docs-only) com `claimed_paths`
  `docs/44`, `docs/adr/ADR-0035-*`, `docs/08` e
  `scripts/validate-blueprint.sh` — nenhum tocado; hot files ajustados no
  fechamento após `git fetch origin && git rebase origin/main` e merge
  sob `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado
  em `.Codex/coord/claim-sprint.md`.
- Entrega: `loadRunnerProfiles` em `src/sandbox-runner.ts` retorna `[]`
  quando o diretório de estado ainda não existe (`ENOENT` do `realpath`),
  sem criar estado — os demais chamadores (`runner run`, `gate check`,
  `review run`, adapter/supervisor de runtime) preparam o estado antes e
  não dependem desse `ENOENT`; um estado existente sem
  `runner-profiles.yaml` continua falhando fechado com o erro de registry
  não encontrado. `gubern runner profiles` em `src/cli.ts` (ramo
  `profiles` de `runnerCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`: aceita somente `--config`; leitura com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** —
  `doctor`/`run`/`runs` mantêm a preparação/filtros existentes; perfis
  runner não têm `workspace_id`, portanto sem filtro `--workspace` nesta
  fatia; mensagem de vazio preservada; tabela de saída inalterada; nenhum
  registry, registro ou ledger escrito). Testes novos em
  `test/sandbox-runner.test.ts` (leitura vazia sem estado declinado,
  estado existente sem registry fail-closed) e em `test/cli.test.ts`
  (integração: vazio sem filtro read-only sem criar `.gubern`, opção
  estranha `--workspace` e `--config` repetido falham fechados, estado
  sem `runner-profiles.yaml` fail-closed, registry vazio e com perfil
  listados com persistidos inalterados e nenhum artefato criado).
  Ponteiros em `docs/21`, `docs/11` (GUB-017), `docs/25` (GUB-017) e
  ajuda da CLI (sintaxe inalterada). Nenhum contrato em `contracts/`,
  perfil, probe/sandbox ou autoridade foi alterado.
- Validação: baseline sobre `e80280e` com `npm run check` observando o
  flake já registrado do supervisor (`created` vs `failed-closed`);
  pós-implementação com `npm run check` verde (214 testes: 211 pass,
  3 skips de probe registrados, 0 fail), typecheck e build incluídos;
  testes focados `sandbox-runner` + `cli` verdes (78/78);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao
  fechar a frente. O `package-lock.json` do `npm install` local não é
  versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `runnerCommand`, `src/sandbox-runner.ts` `loadRunnerProfiles`,
  `test/cli.test.ts`, `test/sandbox-runner.test.ts`, `docs/21`,
  `docs/11`, `docs/25`); agente principal implementou sequencialmente e
  executou os gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a validação do registry (um registry inválido ou ausente com
  estado existente continua bloqueando a leitura) e `runner profiles`
  deixa de criar o diretório de estado em projeto vazio, alinhando-se a
  `runner runs`/`review list`/`gate list` (as demais operações de
  `runner` preservam a preparação existente). **PENDENTE DE APROVAÇÃO
  HUMANA (preservados, não aprovados nem executados):** fase 2 P1–P10
  (só após aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000), Portão P8 (`automatic_retry` em
  perfil real), GUB-013, GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum novo acesso — a leitura
  acessa somente o próprio registry local já legível por
  `runner profiles` sem esta fatia; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.
### Registro da frente Trilha B — desenho do gateway de autorização (GUB-013)

- Branch: `docs/human-gub013-authz-gateway-design`; worktree:
  `.Codex/worktrees/human-gub013-authz-gateway-design`, a partir de
  `origin/main` `e80280e` (merge da PR #61, Frente 37). PR #62 desta
  frente contra a `main`; merge autorizado expressamente pelo operador
  nesta sessão supervisionada.
- Definição: sessões paralelas com a Trilha A sob `.Codex/coord/`
  (claim-sprint da Frente 37 lido antes de qualquer escrita; nenhum
  `claimed_paths` da Trilha A tocado; write set próprio registrado em
  `claim-human.md` como `active`; aviso em `inbox-sprint.md` para a
  Trilha A não mexer em `docs/08`, `docs/44`, ADR-0035 nem
  `validate-blueprint.sh`). Escolha confirmada com o operador antes de
  escrever: GUB-013 desenho docs-only — sem código, grants, vault,
  provider, rede/egress, segredos ou efeito externo; sem novas flags
  de CLI (`src/cli.ts` intocado).
- Entrega: `docs/44-authorization-gateway-design.md` (ponto único de
  decisão fail-closed, três domínios não intercambiáveis, confirmação
  humana vinculada a hash/recurso/identidade/validade/idempotência,
  matriz mínima de negação cruzada X1–X12, Definition of Ready da
  implementação futura) e `docs/adr/ADR-0035-authorization-gateway.md`
  (accepted somente como critérios de desenho); ponteiros em `docs/08`
  (sem mudança de sentido), `docs/adr/README.md`,
  `scripts/validate-blueprint.sh` (novos obrigatórios),
  `docs/11` (linha GUB-013, status inalterado) e `README.md` (mapa).
  `docs/25` não tem linha GUB-013 e não foi alterado. `docs/44` ocupa
  o número antes citado só como possibilidade para o documento de
  execução da fase 2 — esse documento, quando aprovado, deve usar
  `docs/45` ou superior.
- Validação: `npm run check` verde (212 testes: 210 pass, 2 skips de
  probe preexistentes), `bash ./scripts/validate-blueprint.sh` verde,
  `git diff --check` verde; `package-lock.json` removido sem commit.
  Checks remotos da PR #62 verdes (`validate` 22/24/26, GitGuardian).
- Limites e riscos residuais: desenho somente — nenhuma implementação,
  grant, vault, provider, auth/egress ou mudança de autoridade passa a
  existir; GUB-013 permanece parcial; fase 2 (P1–P10), Portão P8,
  GUB-008, GUB-012 e GUB-016 seguem PENDENTES DE APROVAÇÃO HUMANA.
  Impacto de segurança/autorização e multi-workspace: nenhum — frente
  exclusivamente documental, sem leitura de segredos.

### Registro da Frente 39 (leitura somente leitura em `runner doctor` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-runner-doctor-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-runner-doctor-readonly`, a partir de
  `origin/main` `8e21bb1` (merge da PR #63, Frente 38).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 38: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` ativo (GUB-013 desenho docs-only) com `claimed_paths`
  `docs/44`, `docs/adr/ADR-0035-*`, `docs/08` e
  `scripts/validate-blueprint.sh` — nenhum tocado; hot files ajustados no
  fechamento após `git fetch origin && git rebase origin/main` e merge
  sob `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado
  em `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern runner doctor` em `src/cli.ts` (ramo `doctor` de
  `runnerCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`: aceita somente `--config`, cada opção no
  máximo uma vez via `option()` existente; leitura da localização do
  estado com `assertStateInsideProjectReadOnly`, **sem criar `.gubern`**
  em projeto vazio — o probe `probeSandboxTools` não depende do estado
  local; `run` mantém a preparação de estado existente e
  `profiles`/`runs` mantêm preparação/filtros existentes; mensagens e
  falha fechada do probe inalteradas; nenhum registry, registro ou
  ledger escrito). Teste novo em `test/cli.test.ts` (integração: projeto
  vazio sem criar `.gubern` sob qualquer desfecho do probe, opção
  estranha `--workspace` e `--config` repetido falham fechados sem criar
  estado, estado existente com registry inalterado e nenhum artefato
  criado). Ponteiros em `docs/21`, `docs/11` (GUB-017), `docs/25`
  (GUB-017) e este handoff (sintaxe/ajuda da CLI inalteradas). Nenhum
  contrato em `contracts/`, perfil, probe/sandbox ou autoridade foi
  alterado.
- Validação: baseline sobre `8e21bb1` com `npm run check` verde (214
  testes: 211 pass, 3 skips de probe registrados); pós-implementação com
  `npm run check` verde (215 testes: 212 pass, 3 skips de probe
  registrados, 0 fail), typecheck e build incluídos — execuções completas
  desta frente reobservaram os flakes já registrados nas Frentes 22–38
  (B11/E12 fechados no probe sob carga paralela do mesmo UID e supervisor
  `created` vs `failed-closed`), confirmados verdes isolados
  (`runtime-real-bridge.test.ts` 11 testes sem fail; `runner doctor` na
  CLI 1/1) e na reexecução completa sem alegação além da evidência;
  o desfecho do probe é dependente do host/carga e o teste fixa os
  invariantes de estado sob qualquer desfecho; `bash
  ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao fechar
  a frente. O `package-lock.json` do `npm install` local não é
  versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `runnerCommand`, `test/cli.test.ts`, `docs/21`, `docs/11`, `docs/25`);
  agente principal implementou sequencialmente e executou os gates.
  Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera o probe nem a validação da localização do estado (um
  `state_dir` que escape do projeto continua bloqueando a leitura) e
  `runner doctor` deixa de criar o diretório de estado em projeto vazio,
  alinhando-se a `runner profiles`/`runner runs` (as demais operações de
  `runner` preservam a preparação existente); nenhum suporte de sandbox
  é alegado além da evidência do probe registrado em cada execução.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados):** fase 2 P1–P10 (só após aprovação exata, exclusivamente
  no contêiner persistente `gubern-qual-front21` como UID 2000), Portão
  P8 (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum
  novo acesso — o diagnóstico acessa somente a validação somente leitura
  da localização do próprio estado local e o probe de ferramentas já
  alcançável por `runner doctor`; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 40 (leitura somente leitura em `ledger verify` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-ledger-verify-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-ledger-verify-readonly`, a partir de
  `origin/main` `fa3524f` (merge da PR #64, Frente 39).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada:
  a Frente 21 concluiu não qualificado, logo a aprovação prévia de sprint
  para a fase 2 não se aplica (a qualificação da Frente 23 vale somente
  no arranjo do contêiner persistente). Aplicado o desvio seguro de fila,
  na sugestão exata deixada pela Frente 39: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` em `idle` sem `claimed_paths` e nenhuma mensagem
  `[ABERTA]` em `inbox-sprint.md` no início da frente; claim da Trilha A
  registrado em `.Codex/coord/claim-sprint.md`; hot files ajustados no
  fechamento após `git fetch origin && git rebase origin/main` e merge
  sob `./.Codex/coord/with-merge-lock.sh`.
- Entrega: `gubern ledger verify` em `src/cli.ts` (ramo `verify` de
  `ledgerCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`: aceita somente `--config`; leitura da
  localização do estado com `assertStateInsideProjectReadOnly`, **sem
  criar `.gubern`** em projeto vazio — `list`/`summary`/`freshness`
  mantêm a preparação de estado existente; mensagens e saída inalteradas;
  nenhum evento, registry ou ledger escrito) e `readLedgerContent` em
  `src/event-ledger.ts` retorna `''` quando o diretório de estado ainda
  não existe (`ENOENT` do `realpath`), sem criar estado — mesmo padrão
  já usado para diretório `events/` ou arquivo do ledger ausentes; os
  chamadores que escrevem preparam o estado antes (`appendLedgerEvent`
  resolve o `realpath` do estado antes de ler) e não dependem desse
  `ENOENT`; um ledger existente inválido continua falhando fechado na
  verificação da cadeia. Testes novos em `test/event-ledger.test.ts`
  (leitura/verificação sem estado: ledger vazio válido, nenhum diretório
  criado) e em `test/cli.test.ts` (integração: projeto vazio sem criar
  `.gubern` com saída de ledger vazio, opção estranha `--workspace` e
  `--config` repetido falham fechados sem criar estado, estado existente
  verificado com ledger e diretório inalterados; adulteração continua
  detectada pelo teste pré-existente). Ponteiros em `docs/18`, `docs/11`
  (GUB-017), `docs/25` (GUB-017), ajuda da CLI (`read-only`) e este
  handoff (sintaxe inalterada). Nenhum contrato em `contracts/`, perfil,
  cadeia de hash ou autoridade foi alterado.
- Validação: baseline sobre `fa3524f` com `npm run check` verde (215
  testes: 212 pass, 3 skips de probe registrados); pós-implementação com
  `npm run check` verde (217 testes: 214 pass, 3 skips de probe
  registrados, 0 fail), typecheck e build incluídos — a execução de
  fechamento reobservou o flake B11 já registrado nas Frentes 22–39
  (probe fechado sob carga paralela do mesmo UID), confirmado verde
  isolado (`runtime-real-bridge.test.ts` 11/11 com o sandbox real) e na
  reexecução completa (216 pass, 1 skip, 0 fail), sem alegação além da
  evidência; `bash ./scripts/validate-blueprint.sh` e `git diff --check`
  verdes ao fechar a frente. O `package-lock.json` do `npm install` local
  não é versionado e é removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `ledgerCommand`, `src/event-ledger.ts` `readLedgerContent`,
  `test/cli.test.ts`, `test/event-ledger.test.ts`, `docs/18`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou os
  gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a verificação da cadeia (um ledger inválido continua falhando
  fechado) e `ledger verify` deixa de criar o diretório de estado em
  projeto vazio, alinhando-se a `runner doctor`/`runner profiles`
  (`list`/`summary`/`freshness` preservam a preparação existente); um
  `state_dir` que escape do projeto continua bloqueando a leitura pela
  assertiva somente leitura. **PENDENTE DE APROVAÇÃO HUMANA (preservados,
  não aprovados nem executados):** fase 2 P1–P10 (só após aprovação exata,
  exclusivamente no contêiner persistente `gubern-qual-front21` como UID
  2000), Portão P8 (`automatic_retry` em perfil real), GUB-013, GUB-012,
  GUB-008 e GUB-016. Impacto de segurança/autorização e multi-workspace:
  nenhum novo acesso — a verificação lê somente a própria cadeia local já
  verificável por `ledger verify`; nenhuma autoridade, grant, credencial,
  rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 41 (leitura somente leitura em `ledger summary` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-ledger-summary-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-ledger-summary-readonly`, a partir de
  `origin/main` `8702890` (merge da PR #65, Frente 40).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Frente 21 concluiu não qualificado, logo a aprovação
  prévia de sprint para a fase 2 não se aplica (a qualificação da Frente 23
  vale somente no arranjo do contêiner persistente), e a Trilha B executa a
  fase 2 em frente própria supervisionada — nenhum `claimed_paths` dela
  (`docs/42`, `docs/43`, `docs/45`, `scripts/validate-blueprint.sh`) foi
  tocado. Aplicado o desvio seguro de fila, na sugestão exata deixada pela
  Frente 40: fatia 100% local e independente do GUB-017
  (observabilidade/auditoria), sem tracing distribuído, sem
  produtor/consulta externa, sem rede/provider/credenciais/grants e sem
  autoridade nova. Coordenação com a Trilha B: `claim-human.md` ativo
  (Fase 2 GUB-005 no contêiner `gubern-qual-front21`, aprovação exata do
  operador em sessão supervisionada) com os `claimed_paths` acima —
  nenhum tocado; mensagem `[ABERTA]` de 2026-12-15 21:40 marcada `[LIDA]`
  em `inbox-sprint.md` com resposta em `inbox-human.md`; hot files
  ajustados no fechamento após `git fetch origin && git rebase
  origin/main` e merge sob `./.Codex/coord/with-merge-lock.sh`; claim da
  Trilha A registrado em `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern ledger summary` em `src/cli.ts` (ramo `summary` de
  `ledgerCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`: aceita somente `--config` e `--workspace`,
  cada um no máximo uma vez via `option()` existente e rejeição explícita
  de qualquer outra opção; workspace validado sintaticamente
  (`^[a-z0-9][a-z0-9-]{0,62}$`) e contra o registry configurado como hoje,
  falhando fechado antes da leitura do ledger; leitura da localização do
  estado com `assertStateInsideProjectReadOnly`, **sem criar `.gubern`**
  em projeto vazio — `readEventLedger` sem estado já retorna vazio desde a
  Frente 40, sem mudança em `src/event-ledger.ts`; `list`/`freshness`
  mantêm a preparação de estado existente; saída de ledger vazio e do
  resumo inalteradas; nenhum evento, registry ou ledger escrito; ajuda da
  CLI marcada `(read-only)`). Teste novo em `test/cli.test.ts`
  (integração: projeto vazio sem criar `.gubern` com resumo de ledger
  vazio sem filtro e com `--workspace firmvs`, opção estranha
  `--event-type`/`--limit`, workspace sintaticamente inválido, workspace
  fora do registry e opções repetidas falham fechados sem criar estado,
  estado existente resumido por workspace e sem filtro com ledger e
  diretório inalterados). Ponteiros em `docs/18`, `docs/11` (GUB-017),
  `docs/25` (GUB-017) e este handoff (sintaxe inalterada). Nenhum contrato
  em `contracts/`, perfil, cadeia de hash ou autoridade foi alterado.
- Validação: baseline sobre `8702890` com `npm run check` verde (217
  testes: 215 pass, 2 skips de probe registrados); pós-implementação com
  `npm run check` verde (218 testes: 215 pass, 3 skips de probe
  registrados, 0 fail), typecheck e build incluídos — a primeira execução
  completa pós-implementação reobservou o flake do supervisor
  `created` vs `failed-closed` já registrado nas Frentes 22–40,
  confirmado verde isolado (`runtime-backoff-supervisor.test.ts` 14/14;
  `ledger summary` na CLI 1/1) e na reexecução completa sem alegação além
  da evidência; `bash ./scripts/validate-blueprint.sh` e `git diff
  --check` verdes ao fechar a frente. O `package-lock.json` do `npm
  install` local não é versionado e é removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `ledgerCommand`, `src/event-ledger.ts` `readLedgerContent`/
  `summarizeEventRecords`, `test/cli.test.ts`, `docs/18`, `docs/11`,
  `docs/25`); agente principal implementou sequencialmente e executou os
  gates. Nenhum segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a verificação da cadeia nem o resumo (um ledger inválido
  continua falhando fechado na leitura) e `ledger summary` deixa de criar
  o diretório de estado em projeto vazio, alinhando-se a `ledger verify`
  (`list`/`freshness` preservam a preparação existente); um `state_dir`
  que escape do projeto continua bloqueando a leitura pela assertiva
  somente leitura. **PENDENTE DE APROVAÇÃO HUMANA (preservados, não
  aprovados nem executados pela Trilha A):** fase 2 P1–P10 (só após
  aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000 — executada pela Trilha B em frente
  própria supervisionada, fora desta frente), Portão P8
  (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum novo acesso
  — o resumo lê somente a própria cadeia local já resumível por
  `ledger summary`, com workspace exigido no registry configurado e
  eventos não escopados excluídos do resumo filtrado; nenhuma autoridade,
  grant, credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da frente Trilha B — fase 2: matriz P1–P10 executada no contêiner persistente (GUB-005)

- Branch: `docs/human-gub005-phase2-p1-p10-proof`; worktree:
  `.Codex/worktrees/human-gub005-phase2-proof`, a partir de `origin/main`
  `fa3524f` (merge da PR #64, Frente 39). Rebase final sobre `b571a18`
  (Frente 41). Aprovação humana explícita e exata do operador para
  executar a fase 2 P1–P10 somente no contêiner persistente
  `gubern-qual-front21`, concedida nesta sessão (2026-12-15); o Portão
  P8 **não** foi aprovado nem executado (apropriado somente com esta
  evidência, em decisão separada).
- Entrega: `docs/45-phase2-p1-p10-execution.md` (pré-condições,
  contadores por cenário, vereditos P1–P10, ressalvas e limites),
  ponteiro/execução em `docs/42` §12, registro em `docs/43` §16 e
  cabeçalho, `docs/11`/`docs/25` (GUB-005), `README.md`,
  `scripts/validate-blueprint.sh` (docs/45 obrigatório) e este handoff.
  Nenhum arquivo de `src/`, `test/`, `contracts/` ou `config/` alterado
  (nenhum gap de código demonstrado; nenhuma ADR de código necessária).
- Execução (somente no contêiner, UID 2000, restart limpo, build
  `fa3524f` copiado por `docker cp`): probe verde pelo código real no
  início e no fim (import `available:true`; `runner doctor` exit 0);
  digest `fdb11cb6…c5b`/versão `0.1.0` idênticos antes e depois (P10).
  **P1–P7 e P10 PASS** com contadores independentes por arquivo:
  reconciliação `completed` sem reexecução, `failed` com exatamente uma
  reexecução e segunda tentativa na ponta terminal rejeitada, `unknown`
  bloqueado sem confirmação e reconciliado sem novo efeito; seis vetores
  de frames inválidos em `protocol_error` sem efeito/journal/planos e
  sessão terminal não reutilizável; replay de `run` e de `retry` em
  processos Node separados com `replayed=true` e contadores idênticos;
  divergência em chave `runtime:v4:start:*` rejeitada com ledger
  inalterado; ciclo v4 com `attempt_id`/`attempt_number=2`/
  `retry_of_session_id`, attestation `none`→`contract worker` e
  varredura metadata-only sem texto de objetivo nem path de host.
  **P9 não demonstrável** (nenhum worker real v1 instalado existe;
  wire v1 segue coberto no host sobre o fake; sessão v1 rejeitou campos
  v2 no P4). **P8 não executado**: nenhum `automatic_retry` em perfil
  real, nenhum supervisor/auto-retry sobre worker real.
- Ressalvas: P4 usou fixture negativa rotulada `gubern-phase2-rogue`
  atrás do sandbox real (o bridge auditado não emite frames malformados
  de saída), instalada só no contêiner e removida ao final; prova vale
  somente para o bridge 0.1.0 neste arranjo; journal é cooperação, não
  prova isolada. Harness/fixtures somente dentro do contêiner; contêiner
  mantido UP com o digest do bridge reconferido e a fixture removida.
- Coordenação: Trilha A em Frentes 40/41 durante a execução — nenhum
  `claimed_paths` dela tocado (`docs/43`, `docs/45`, `docs/42`,
  `validate-blueprint.sh` só da Trilha B); aviso em `inbox-sprint.md`;
  hot files (`docs/11`, `docs/25`, `docs/34`, `README.md`) ajustados no
  fechamento após `git fetch origin && git rebase origin/main`; merge
  sob `./.Codex/coord/with-merge-lock.sh` e `claim-human.md` restaurado
  para `idle` ao final.
- Limites e riscos residuais: GUB-005 permanece parcial; nenhuma
  promoção do v2, nenhum provider/rede/credencial/egress, nenhum
  reconnect/resume. **PENDENTE DE APROVAÇÃO HUMANA (preservados):**
  Portão P8 (agora com a evidência de `docs/45` disponível para a
  decisão), GUB-013 (implementação), GUB-012, GUB-008 e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum — prova
  somente em fixtures dentro do contêiner nomeado; nenhum `.gubern`
  real do host, nenhum segredo lido ou delegado.

### Registro da Frente 42 (leitura somente leitura em `ledger freshness` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-ledger-freshness-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-ledger-freshness-readonly`, a partir de
  `origin/main` `b571a18` (merge da PR #66, Frente 41).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" anterior (fase 2 P1–P10)
  está bloqueada por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Frente 21 concluiu não qualificado, logo a aprovação
  prévia de sprint para a fase 2 não se aplica (a qualificação da Frente 23
  vale somente no arranjo do contêiner persistente), e a Trilha B executa a
  fase 2 em frente própria supervisionada — nenhum `claimed_paths` dela
  (`docs/42`, `docs/43`, `docs/45`, `scripts/validate-blueprint.sh`) foi
  tocado. Aplicado o desvio seguro de fila, na sugestão exata deixada pela
  Frente 41: fatia 100% local e independente do GUB-017
  (observabilidade/auditoria), sem tracing distribuído, sem
  produtor/consulta externa, sem rede/provider/credenciais/grants e sem
  autoridade nova. Coordenação com a Trilha B: `claim-human.md` ativo
  (Fase 2 GUB-005 no contêiner `gubern-qual-front21`, aprovação exata do
  operador em sessão supervisionada) com os `claimed_paths` acima —
  nenhum tocado; nenhuma mensagem `[ABERTA]` em `inbox-sprint.md` no início
  da frente; hot files ajustados no fechamento após `git fetch origin`
  (`origin/main` avançou no fechamento com o merge da fase 2 da Trilha B, PR #67 em `ad0da8d`; rebase sobre ela resolveu `docs/25`/`docs/34` preservando os dois registros, com gates reexecutados) e merge sob
  `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado em
  `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern ledger freshness` em `src/cli.ts` (ramo `freshness` de
  `ledgerCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`: aceita somente `--config`, `--stale-after` e
  `--workspace`, cada um no máximo uma vez; `--stale-after` validado como
  inteiro entre 1 e 31536000 e workspace validado sintaticamente
  (`^[a-z0-9][a-z0-9-]{0,62}$`) antes de qualquer leitura; leitura da
  localização do estado com `assertStateInsideProjectReadOnly` e workspace
  exigido no registry configurado, **sem criar `.gubern`** em projeto vazio
  — `readEventLedger` sem estado já retorna vazio desde a Frente 40, sem
  mudança em `src/event-ledger.ts`; `list` mantém a preparação de estado
  existente; saída inalterada (`sources` vazio e `stale_after_seconds`
  ecoado em ledger vazio); nenhum evento, registry ou ledger escrito; ajuda
  da CLI marcada `(read-only)`). Teste novo em `test/cli.test.ts`
  (integração: projeto vazio sem criar `.gubern` sem filtro e com
  `--workspace firmvs`, limiar ausente/fora do intervalo, opção estranha
  `--event-type`/`--limit`, workspace sintaticamente inválido, workspace
  fora do registry e opções repetidas falham fechados sem criar estado,
  estado existente indicado com ledger e diretório inalterados). Ponteiros
  em `docs/18`, `docs/11` (GUB-017), `docs/25` (GUB-017) e este handoff
  (sintaxe inalterada). Nenhum contrato em `contracts/`, perfil,
  cadeia de hash ou autoridade foi alterado.
- Validação: baseline sobre `b571a18` com `npm run check` verde (218
  testes: 216 pass, 2 skips de probe registrados); pós-implementação com
  `npm run check` verde (219 testes: 216 pass, 3 skips de probe
  registrados, 0 fail), typecheck e build incluídos, sem alegação além da
  evidência; `bash ./scripts/validate-blueprint.sh` e `git diff --check`
  verdes. Checks remotos da PR #68 (commit de implementação `7d8298e` e, após o
  rebase sobre `ad0da8d`, o novo head): `validate (22/24/26)` e
  GitGuardian verdes. O
  `package-lock.json` do `npm install` local não é versionado e foi removido
  sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `ledgerCommand`, `src/event-ledger.ts` `summarizeSourceFreshness`,
  `test/cli.test.ts`, `docs/18`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi lido
  ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a verificação da cadeia nem o cálculo de frescor (um ledger
  inválido continua falhando fechado na leitura) e `ledger freshness`
  deixa de criar o diretório de estado em projeto vazio, alinhando-se a
  `ledger verify`/`ledger summary` (`list` preserva a preparação
  existente); um `state_dir` que escape do projeto continua bloqueando a
  leitura pela assertiva somente leitura. **PENDENTE DE APROVAÇÃO HUMANA
  (preservados, não aprovados nem executados pela Trilha A):** fase 2
  P1–P10 (só após aprovação exata, exclusivamente no contêiner persistente
  `gubern-qual-front21` como UID 2000 — executada pela Trilha B em frente
  própria supervisionada, fora desta frente), Portão P8
  (`automatic_retry` em perfil real), GUB-013, GUB-012, GUB-008 e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum novo acesso
  — a indicação lê somente a própria cadeia local já indicável por
  `ledger freshness`, com workspace exigido no registry configurado e
  eventos não escopados excluídos da indicação filtrada; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do
  worktree da frente.

### Registro da Frente 43 (leitura somente leitura em `ledger list` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-ledger-list-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-ledger-list-readonly`, a partir de
  `origin/main` `b2a38a2` (merge da PR #68, Frente 42).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" (Portão P8) está bloqueada
  por aprovação humana e **não** foi aprovada nem executada; a fase 2
  P1–P10 já foi executada pela Trilha B em frente própria supervisionada
  (PR #67). Aplicado o desvio seguro de fila, na sugestão exata deixada pela
  Frente 42: fatia 100% local e independente do GUB-017
  (observabilidade/auditoria), sem tracing distribuído, sem
  produtor/consulta externa, sem rede/provider/credenciais/grants e sem
  autoridade nova. Coordenação com a Trilha B: `claim-human.md` em `idle`
  sem `claimed_paths` e nenhuma mensagem `[ABERTA]` em `inbox-sprint.md`
  no início da frente; claim da Trilha A registrado em
  `.Codex/coord/claim-sprint.md`; hot files ajustados no fechamento após
  `git fetch origin && git rebase origin/main` e merge sob
  `./.Codex/coord/with-merge-lock.sh`.
- Entrega: `gubern ledger list` em `src/cli.ts` (ramo `list` de
  `ledgerCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`, que deixou de ser chamada em `ledgerCommand`
  — os quatro ramos são somente leitura e uma operação inválida também não
  cria estado): aceita somente `--config`, `--limit`, `--workspace` e
  `--event-type`, cada um no máximo uma vez; `--limit` validado como inteiro
  entre 1 e 200, workspace sintaticamente
  (`^[a-z0-9][a-z0-9-]{0,62}$`) e `--event-type` no formato `domínio.acao`
  gravável, todos **antes** de qualquer leitura; leitura da localização do
  estado com `assertStateInsideProjectReadOnly` e workspace exigido no
  registry configurado antes de ler o ledger, **sem criar `.gubern`** em
  projeto vazio — `readEventLedger` sem estado já retorna vazio desde a
  Frente 40, sem mudança em `src/event-ledger.ts`; `--limit` aplicado
  **depois** do filtro exato por workspace/tipo (os mais recentes que
  casam); saída inalterada (`total_events: 0`, `filtered_events: 0`,
  `returned: 0`, `records: []` em ledger vazio); nenhum evento, registry ou
  ledger escrito; ajuda da CLI já marcava `ledger list` como `(read-only)`
  desde a Frente 26 (sintaxe inalterada). Teste novo em `test/cli.test.ts`
  (integração: projeto vazio sem criar `.gubern` sem filtro, com
  `--limit`, `--workspace`, `--event-type` e combinados, conferindo a saída
  de ledger vazio inalterada; limite 0/201, opção estranha `--status`,
  workspace sintaticamente inválido, workspace fora do registry, tipo fora
  do formato e opções repetidas `--limit`/`--workspace`/`--event-type`/
  `--config` falham fechados sem criar estado; estado existente listado por
  workspace com ledger e diretório inalterados). Ponteiros em `docs/18`,
  `docs/11` (GUB-017), `docs/25` (GUB-017) e este handoff (sintaxe
  inalterada). Nenhum contrato em `contracts/`, perfil, cadeia de hash ou
  autoridade foi alterado.
- Validação: baseline sobre `b2a38a2` com `npm run check` observando o
  flake S12 do supervisor já registrado nas Frentes 22–42 (`created` vs
  `failed-closed`), confirmado verde isolado
  (`runtime-backoff-supervisor.test.ts` 14/14 com o sandbox real);
  pós-implementação com `npm run check` verde (220 testes: 218 pass,
  2 skips de probe registrados, 0 fail), typecheck e build incluídos;
  teste focado `cli` verde (66/66); `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `ledgerCommand`, `src/event-ledger.ts` `filterEventRecords`/
  `readEventLedger`, `test/cli.test.ts`, `docs/18`, `docs/11`, `docs/25`);
  agente principal implementou sequencialmente e executou os gates. Nenhum
  segredo foi lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a verificação da cadeia nem o filtro (um ledger inválido continua
  falhando fechado na leitura) e `ledger list` deixa de criar o diretório
  de estado em projeto vazio, alinhando-se aos demais ramos de `ledger`
  (todos agora somente leitura); um `state_dir` que escape do projeto
  continua bloqueando a leitura pela assertiva somente leitura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** Portão P8 (`automatic_retry` em perfil real), GUB-013
  (implementação), GUB-012, GUB-008 e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum novo acesso — a listagem
  lê somente a própria cadeia local já listável por `ledger list`, com
  workspace exigido no registry configurado e eventos não escopados
  excluídos da listagem filtrada; nenhuma autoridade, grant, credencial,
  rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 44 (leitura somente leitura em `report show` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-report-show-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-report-show-readonly`, a partir de
  `origin/main` `6433c1b` (merge da PR #69, Frente 43).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" (Portão P8) está bloqueada
  para a Trilha A por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Trilha B executa o P8 em frente própria supervisionada
  com aprovação humana exata (2026-12-15, somente no contêiner persistente
  `gubern-qual-front21`) — nenhum `claimed_paths` dela
  (`docs/46-p8-real-automatic-retry.md`, `docs/45`, `docs/42`,
  `scripts/validate-blueprint.sh`) foi tocado. Aplicado o desvio seguro de
  fila, na sugestão exata deixada pela Frente 43: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` ativo (Portão P8) com os `claimed_paths` acima —
  nenhum tocado; nenhuma mensagem `[ABERTA]` em `inbox-sprint.md` no início
  da frente; hot files ajustados no fechamento após `git fetch origin`
  (`origin/main` inalterado em `6433c1b`, sem rebase necessário) e merge sob
  `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado em
  `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern report show <report-id>` em `src/cli.ts` (ramo `show` de
  `reportCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`, que passou a ser chamado apenas no ramo de
  criação, após a validação de opções): aceita somente `--config`, no máximo
  uma vez; Report ID UUID validado antes de qualquer leitura; leitura da
  localização do estado com `assertStateInsideProjectReadOnly`, **sem criar
  `.gubern`** em projeto vazio — estado ausente, diretório `reports/` ausente
  ou relatório ausente (`ENOENT` de `readExecutionReport`) falham fechado com
  `Relatório não encontrado: <id>.`, sem criar artefato; um relatório
  existente inválido continua falhando fechado na validação de
  `readExecutionReport`; saída inalterada (JSON do relatório persistido);
  `report <task-id>` (criação) mantém a preparação de estado existente;
  ajuda da CLI marcada `(read-only)`). Sem mudança em
  `src/execution-report.ts`: a conversão de ENOENT para erro limpo é só da
  fronteira CLI do ramo `show`, preservando os demais chamadores.
  Teste novo em `test/cli.test.ts` (integração: projeto vazio sem criar
  `.gubern` com relatório ausente falhando fechado, ID inválido/opção
  estranha/opções repetidas/uso inválido falham fechados sem criar estado,
  estado sem `reports/` falha fechado sem criá-lo, estado existente exibe o
  relatório persistido sem escrever artefato e relatório ausente no mesmo
  estado falha fechado; o teste pré-existente de criação+`show` continua
  cobrindo o caminho feliz completo). Ponteiros em `docs/24`, `docs/11`
  (GUB-017), `docs/25` (GUB-017 e linha do Relatório), `README.md`, ajuda da
  CLI e este handoff (sintaxe inalterada). Nenhum contrato em `contracts/`,
  perfil, validação do relatório ou autoridade foi alterado.
- Validação: baseline sobre `6433c1b` com `npm run check` verde (220
  testes: 217 pass, 3 skips de probe registrados); testes focados
  `report show` + inventário verdes (2/2); pós-implementação com
  `npm run check` verde (221 testes: 219 pass, 2 skips de probe registrados,
  0 fail), typecheck e build incluídos — a execução de fechamento reobservou
  o flake do supervisor `created` vs `failed-closed` já registrado nas
  Frentes 22–43, confirmado verde isolado
  (`runtime-backoff-supervisor.test.ts` 14/14) e na reexecução completa
  (218 pass, 3 skips de probe, 0 fail); `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `reportCommand`, `src/execution-report.ts` `readExecutionReport`,
  `test/cli.test.ts`, `docs/24`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi lido
  ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não altera
  a validação do relatório nem a leitura do `review run` (que continua
  chamando `readExecutionReport` com a preparação existente) e
  `report show` deixa de criar o diretório de estado em projeto vazio,
  alinhando-se aos demais ramos `show`/`list` somente leitura (a criação de
  relatório preserva a preparação existente); um `state_dir` que escape do
  projeto continua bloqueando a leitura pela assertiva somente leitura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** Portão P8 (`automatic_retry` em perfil real — executado
  pela Trilha B em frente própria supervisionada com aprovação exata, fora
  desta frente), GUB-013 (implementação), GUB-012, GUB-008 e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum novo acesso —
  a exibição lê somente o próprio relatório local já exibível por
  `report show`; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita fora do worktree da frente.

### Registro da Frente 45 (leitura somente leitura em `review show` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-review-show-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-review-show-readonly`, a partir de
  `origin/main` `7853b25` (merge da PR #70, Frente 44).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" (Portão P8) está bloqueada
  para a Trilha A por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Trilha B executa o P8 em frente própria supervisionada
  com aprovação humana exata (2026-12-15, somente no contêiner persistente
  `gubern-qual-front21`) — nenhum `claimed_paths` dela
  (`docs/46-p8-real-automatic-retry.md`, `docs/45`, `docs/42`,
  `scripts/validate-blueprint.sh`) foi tocado. Aplicado o desvio seguro de
  fila, na sugestão exata deixada pela Frente 44: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` ativo (Portão P8) com os `claimed_paths` acima —
  nenhum tocado; nenhuma mensagem `[ABERTA]` em `inbox-sprint.md` no início
  da frente; hot files ajustados no fechamento após `git fetch origin`
  (`origin/main` inalterado em `7853b25`, sem rebase necessário) e merge sob
  `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado em
  `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern review show <review-id>` em `src/cli.ts` (ramo `show` de
  `reviewCommand` somente leitura, movido para antes de
  `ensureStateInsideProject`, que passou a ser chamado apenas no ramo `run`,
  após a validação de opções): aceita somente `--config`, no máximo uma vez;
  Review ID UUID validado antes de qualquer leitura; leitura da localização
  do estado com `assertStateInsideProjectReadOnly`, **sem criar `.gubern`**
  em projeto vazio — estado ausente, diretório `reviews/` ausente ou revisão
  ausente (`ENOENT` de `readReviewRecord`) falham fechado com
  `Revisão não encontrada: <id>.`, sem criar artefato; uma revisão existente
  inválida continua falhando fechada na validação de `readReviewRecord`;
  saída inalterada (JSON do registro persistido); `review run` mantém a
  preparação de estado existente; ajuda da CLI marcada `(read-only)` e
  comentários de `list`/`history` alinhados (só `run` prepara estado). Sem
  mudança em `src/review-adapter.ts`: a conversão de ENOENT para erro limpo é
  só da fronteira CLI do ramo `show`, preservando os demais chamadores.
  Teste novo em `test/cli.test.ts` (integração: projeto vazio sem criar
  `.gubern` com revisão ausente falhando fechado, ID inválido/opção
  estranha/opções repetidas/uso inválido falham fechados sem criar estado,
  estado sem `reviews/` falha fechado sem criá-lo, estado existente exibe a
  revisão persistida sem escrever artefato e revisão ausente no mesmo estado
  falha fechada; a criação+exibição via `review run`/`history` segue coberta
  pelos testes pré-existentes). Ponteiros em `docs/26`, `docs/11` (GUB-017),
  `docs/25` (GUB-010 e GUB-017), `README.md`, ajuda da CLI e este handoff
  (sintaxe inalterada). Nenhum contrato em `contracts/`, perfil, validação da
  revisão ou autoridade foi alterado.
- Validação: baseline sobre `7853b25` com `npm run check` verde (221
  testes: 219 pass, 2 skips de probe registrados); testes focados
  `review show` + `report show` verdes (2/2); pós-implementação com
  `npm run check` verde (222 testes: 219 pass, 3 skips de probe registrados,
  0 fail), typecheck e build incluídos — variação de skips de probe já
  registrada nas Frentes 22–44 sob carga paralela do mesmo UID, sem alegação
  além da evidência; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no padrão
  anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `reviewCommand`, `src/review-adapter.ts` `readReviewRecord`,
  `test/cli.test.ts`, `docs/26`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi lido
  ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não altera
  a validação da revisão nem a leitura do `review run` (que continua
  chamando `readReviewRecord` com a preparação existente) e `review show`
  deixa de criar o diretório de estado em projeto vazio, alinhando-se aos
  demais ramos `show`/`list` somente leitura (a execução preserva a
  preparação existente); um `state_dir` que escape do projeto continua
  bloqueando a leitura pela assertiva somente leitura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** Portão P8 (`automatic_retry` em perfil real — executado
  pela Trilha B em frente própria supervisionada com aprovação exata, fora
  desta frente), GUB-013 (implementação), GUB-012, GUB-008 e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum novo acesso —
  a exibição lê somente a própria revisão local já exibível por
  `review show`; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita fora do worktree da frente.

### Registro da Frente 46 (leitura somente leitura em `task show` sem criar estado — fatia local do GUB-004)

- Branch: `feat/gub-004-task-show-readonly`; worktree:
  `.Codex/worktrees/feat-gub-004-task-show-readonly`, a partir de
  `origin/main` `f9ffb17` (merge da PR #72, Frente 45).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" (Portão P8) está bloqueada
  para a Trilha A por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Trilha B executa o P8 em frente própria supervisionada
  com aprovação humana exata (2026-12-15, somente no contêiner persistente
  `gubern-qual-front21`) — nenhum `claimed_paths` dela
  (`docs/46-p8-real-automatic-retry.md`, `docs/45`, `docs/42`,
  `scripts/validate-blueprint.sh`) foi tocado. Aplicado o desvio seguro de
  fila, na sugestão exata deixada pela Frente 45: fatia 100% local e
  independente do GUB-004 (planner), sem decomposição automática, sem
  proposta de runtime, sem dispatch, sem rede/provider/credenciais/grants
  e sem autoridade nova. Coordenação com a Trilha B: `claim-human.md`
  ativo (Portão P8) com os `claimed_paths` acima — nenhum tocado; nenhuma
  mensagem `[ABERTA]` em `inbox-sprint.md` no início da frente; hot files
  ajustados no fechamento após `git fetch origin` e merge sob
  `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado em
  `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern task show <task-id>` em `src/cli.ts` (ramo `show` de
  `manageTasks` somente leitura, movido para antes de
  `ensureStateInsideProject`, que passou a ser chamado apenas para as
  transições `ready`/`queue`/`cancel` e demais usos inválidos restantes):
  aceita somente `--config`, no máximo uma vez (via `loadProject`/`option`);
  Task ID validado com `TASK_ID_PATTERN` antes de qualquer leitura e antes
  da assertiva de estado; leitura da localização do estado com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** em projeto
  vazio — estado ausente, diretório `plans/` ausente ou plano ausente
  falham fechado com a mensagem já limpa `Plano não encontrado: <id>.` de
  `readPlanFile`/`getTaskPlan` (que não cria diretório com `create=false`),
  sem criar artefato; uso inválido de `show` (aridade diferente de 2) falha
  fechado com o `Uso inválido` existente antes da preparação de estado; um
  plano existente inválido continua falhando fechado na validação do
  envelope; saída inalterada (projeção JSON de
  `task_id`/`workspace_id`/`status`/`dependencies`/`created_at`/
  `updated_at`/`risk_level`/`acceptance_count`); transições mantêm a
  preparação de estado existente; ajuda da CLI marcada `(read-only)`. Sem
  mudança em `src/task-scheduler.ts`: `getTaskPlan` já não cria estado e já
  produz a mensagem limpa de ausência. Teste novo em `test/cli.test.ts`
  (integração: projeto vazio sem criar `.gubern` com plano ausente falhando
  fechado, ID inválido/opção estranha/opções repetidas/uso inválido falham
  fechados sem criar estado, estado sem `plans/` falha fechado sem criá-lo,
  estado existente exibe a projeção do plano criado pelo fluxo normal de
  `plan` sem escrever artefato nem transicionar e plano ausente no mesmo
  estado falha fechado; transições seguem cobertas pelos testes
  pré-existentes). Ponteiros em `docs/20`, `docs/11` (GUB-004), `docs/25`
  (GUB-004), `README.md`, ajuda da CLI e este handoff (sintaxe inalterada).
  Nenhum contrato em `contracts/`, perfil, validação do envelope ou
  autoridade foi alterado.
- Validação: baseline sobre `f9ffb17` com `npm run check` observando o
  flake já registrado do supervisor S12 (`created` vs `failed-closed` sob
  carga paralela do mesmo UID, Frentes 22–45), confirmado verde isolado
  (`runtime-backoff-supervisor.test.ts` 14/14); teste focado `task show`
  verde (1/1); pós-implementação com `npm run check` verde (223 testes:
  220 pass, 3 skips de probe registrados, 0 fail), typecheck e build
  incluídos — variação de skips de probe já registrada nas Frentes 22–45
  sob carga paralela do mesmo UID, sem alegação além da evidência;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao
  fechar a frente. O `package-lock.json` do `npm install` local não é
  versionado e foi removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `manageTasks`, `src/task-scheduler.ts` `getTaskPlan`/`readPlanFile`,
  `test/cli.test.ts`, `docs/20`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi lido
  ou delegado.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos e proposta de runtime seguem pendentes; esta
  fatia não altera a validação do envelope nem a leitura do `plan show`
  (que já era somente leitura) e `task show` deixa de criar o diretório de
  estado em projeto vazio, alinhando-se aos demais ramos `show`/`list`
  somente leitura (as transições preservam a preparação existente); um
  `state_dir` que escape do projeto continua bloqueando a leitura pela
  assertiva somente leitura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** Portão P8 (`automatic_retry` em perfil real — executado
  pela Trilha B em frente própria supervisionada com aprovação exata, fora
  desta frente), GUB-013 (implementação), GUB-012, GUB-008 e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum novo acesso —
  a exibição lê somente o próprio plano local já exibível por `task show`;
  nenhuma autoridade, grant, credencial, rede, provider ou escrita fora do
  worktree da frente.

### Registro da Frente 47 (leitura somente leitura em `runtime status` sem criar estado — fatia local do GUB-017)

- Branch: `feat/gub-017-runtime-status-readonly`; worktree:
  `.Codex/worktrees/feat-gub-017-runtime-status-readonly`, a partir de
  `origin/main` `9a13672` (merge da PR #73, Frente 46).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" (Portão P8) está bloqueada
  para a Trilha A por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Trilha B executa o P8 em frente própria supervisionada
  com aprovação humana exata (2026-12-15, somente no contêiner persistente
  `gubern-qual-front21`) — nenhum `claimed_paths` dela
  (`docs/46-p8-real-automatic-retry.md`, `docs/45`, `docs/42`,
  `scripts/validate-blueprint.sh`) foi tocado. Aplicado o desvio seguro de
  fila, na sugestão exata deixada pela Frente 46: fatia 100% local e
  independente do GUB-017 (observabilidade/auditoria), sem tracing
  distribuído, sem produtor/consulta externa, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` ativo (Portão P8) com os `claimed_paths` acima — nenhum
  tocado; nenhuma mensagem `[ABERTA]` em `inbox-sprint.md` no início da
  frente; hot files ajustados no fechamento após `git fetch origin` e
  merge sob `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A
  registrado em `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern runtime status <session-id>` em `src/cli.ts` (ramo
  `status` de `runtimeCommand`, movido para antes de
  `ensureStateInsideProject`, que passou a ser chamado apenas para
  `run`/`recover`/`retry`/`auto-retry`/`supervisor` e demais usos inválidos
  restantes): aceita somente `--config`, no máximo uma vez (via
  `loadProject`/`option`); aridade diferente de 2 falha fechado com o
  `Uso inválido` existente antes da preparação de estado; Session ID
  validado com o padrão UUID `[1-5]` de `src/runtime-session.ts`
  (`SESSION_ID_PATTERN`) antes de qualquer leitura e antes da assertiva
  de estado, com a mensagem já existente `Session ID inválido.`; leitura
  com `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** em
  projeto vazio — estado ausente (`ENOENT` do `realpath` em
  `readRuntimeSessionRecord`), diretório `runtime-sessions/` ausente ou
  sessão ausente falham fechado com a mensagem já limpa `Runtime Session
  não encontrada: <id>.`, sem criar artefato (no ramo CLI, `ENOENT` de
  estado/arquivo ausente é convertido para essa mesma mensagem limpa,
  preservando os demais erros); saída inalterada (JSON do registro
  persistido); `run`/`recover`/`retry`/`auto-retry`/`supervisor` mantêm
  a preparação de estado existente; ajuda da CLI marcada `(read-only)`.
  Sem mudança em `src/runtime-session.ts` ou `src/runtime-adapter.ts`:
  `readRuntimeSessionRecord` já valida o padrão e já produz a mensagem
  limpa de ausência do diretório. Teste novo em `test/cli.test.ts`
  (integração: projeto vazio sem criar `.gubern` com sessão ausente
  falhando fechado, ID inválido/opção estranha/opções repetidas/uso
  inválido falham fechados sem criar estado, estado sem
  `runtime-sessions/` falha fechado sem criá-lo, estado existente exibe
  o JSON da sessão persistida sem escrever artefato e sessão ausente no
  mesmo estado falha fechado com a mesma mensagem limpa; demais
  operações seguem cobertas pelos testes pré-existentes). Ponteiros em
  `docs/22`, `docs/11` (GUB-017), `docs/25` (GUB-017), `README.md`, ajuda
  da CLI e este handoff (sintaxe inalterada). Nenhum contrato em
  `contracts/`, perfil, validação do registro ou autoridade foi alterado.
- Validação: baseline sobre `9a13672` com `npm run check` verde (223
  testes: 221 pass, 2 skips de probe registrados); teste focado
  `runtime status` verde (1/1); pós-implementação com `npm run check`
  verde em reexecução (224 testes: 222 pass, 2 skips de probe
  registrados, 0 fail; uma execução completa anterior observou o flake
  B11 já registrado nas Frentes 22–46, confirmado verde isolado,
  `runtime-real-bridge.test.ts` 11/11 com o sandbox real),
  typecheck e build incluídos — variação de skips de probe já registrada
  nas Frentes 22–46 sob carga paralela do mesmo UID, sem alegação além
  da evidência; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes ao fechar a frente. O `package-lock.json` do
  `npm install` local não é versionado e foi removido sem commit, no
  padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `runtimeCommand`, `src/runtime-session.ts` `readRuntimeSessionRecord`,
  `test/cli.test.ts`, `docs/22`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi
  lido ou delegado.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído e produtores externos seguem pendentes; esta fatia não
  altera a validação do registro de sessão nem a leitura do adapter
  interno e `runtime status` deixa de criar o diretório de estado em
  projeto vazio, alinhando-se aos demais ramos `show`/`list` somente
  leitura (as operações de escrita preservam a preparação existente);
  um `state_dir` que escape do projeto continua bloqueando a leitura
  pela assertiva somente leitura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** Portão P8 (`automatic_retry` em perfil
  real — executado pela Trilha B em frente própria supervisionada com
  aprovação exata, fora desta frente), GUB-013 (implementação), GUB-012,
  GUB-008 e GUB-016. Impacto de segurança/autorização e multi-workspace:
  nenhum novo acesso — a exibição lê somente a própria sessão local já
  exibível por `runtime status`; nenhuma autoridade, grant, credencial,
  rede, provider ou escrita fora do worktree da frente.

### Registro da frente Trilha B — Portão P8: retry automático em perfil real (GUB-005)

- Branch: `docs/human-gub005-gate-p8`; worktree:
  `.Codex/worktrees/human-gub005-gate-p8`, a partir de `origin/main`
  `b2a38a2` (merge da PR #68, Frente 42). Rebase final sobre `6433c1b`
  (Frente 43). **Aprovação humana explícita e exata do operador para o
  Portão P8** com base na evidência de `docs/45` (PR #67), concedida
  nesta sessão (2026-12-15): habilitar e validar `automatic_retry` em
  perfil real **exclusivamente** no arranjo provado. Não aprovados e não
  executados: promoção do v2, GUB-013, GUB-012, GUB-008, GUB-016,
  `firmvs`, `dialogix-vps`, `/usr` do host local.
- Entrega: `docs/46-p8-real-automatic-retry.md` (arranjo, cenários,
  contadores, limites), ponteiros em `docs/45` §5 e `docs/42` §12,
  `docs/11`/`docs/25` (GUB-005), `README.md`,
  `scripts/validate-blueprint.sh` (docs/46 obrigatório) e este handoff.
  Nenhum arquivo de `src/`, `test/`, `contracts/` ou `config/` alterado
  (nenhum gap de código; nenhum perfil versionado ganhou bloco
  `automatic_retry`).
- Execução (somente no contêiner, UID 2000, restart limpo, build
  `b2a38a2` copiado por `docker cp`; probe verde no início e no fim;
  digest `fdb11cb6…c5b`/versão `0.1.0` idênticos antes e depois):
  **4/4 cenários PASS** com contadores independentes por arquivo —
  (A) `not-due` imediato com `delay_seconds=30` e contadores inalterados;
  após o vencimento real, tentativa v4 `retry_trigger=automatic`
  (ordinal 1, budget 2, `attempt_number=2`) com exatamente uma
  reexecução do efeito `failed`, attestation `contract worker`,
  `succeeded`; (B) portão `unknown`: tentativa automática abortada em
  `protocol_error` antes dos efeitos (efeitos=0, journal inalterado),
  nova automática rejeitada na ponta — cadeia terminada; (C) orçamento
  `max=1`: tentativa automática real persistida (zero spawn provado),
  `recover` e nova `autoRetry` → `exhausted` sem sessão/spawn/efeito;
  (D) supervisor real em processo filho (`runSupervisorLoop`, delegate
  real): 57 ticks `not-due` antes do vencimento, 1 `created` no
  vencimento com a automática `succeeded`, status `running=true`,
  parada graciosa por SIGTERM de outro processo (`requestSupervisorStop`
  → exit 0, `running=false`), log metadata-only fora do Event Ledger.
- Coordenação: Trilha A ociosa no início (Frente 42 entregue) e depois
  na Frente 43 — nenhum `claimed_paths` dela tocado; aviso em
  `inbox-sprint.md`; hot files no fechamento após `git fetch origin &&
  git rebase origin/main`; merge sob `./.Codex/coord/with-merge-lock.sh`
  e `claim-human.md` restaurado para `idle` ao final.
- Limites e riscos residuais: a habilitação/prova vale **somente para o
  bridge 0.1.0 neste arranjo**; perfis reais fora do contêiner seguem
  somente-manuais; v2 **não** promovido; GUB-005 permanece parcial;
  journal é cooperação, não prova isolada. **PENDENTE DE APROVAÇÃO
  HUMANA (preservados):** GUB-013 (implementação do desenho de
  `docs/44`), GUB-012, GUB-008, GUB-016 e a promoção do
  `gubern.runtime.v2` a obrigatório. Impacto de segurança/autorização
  e multi-workspace: nenhum — prova somente em fixtures dentro do
  contêiner nomeado; nenhum segredo lido ou delegado.

### Registro da Frente 48 (leitura somente leitura em `skill validate` sem criar estado — fatia local do GUB-011)

- Branch: `feat/gub-011-skill-validate-readonly`; worktree:
  `.Codex/worktrees/feat-gub-011-skill-validate-readonly`, a partir de
  `origin/main` `3bc5a58` (merge da PR #74, Frente 47).
- Definição/decisões: sessão autônoma de sprint (operador ausente) sob as
  regras do sprint. A "Próxima workstream exata" (Portão P8) está bloqueada
  para a Trilha A por aprovação humana e **não** foi aprovada nem executada
  pela Trilha A: a Trilha B executa o P8 em frente própria supervisionada
  com aprovação humana exata (2026-12-15, somente no contêiner persistente
  `gubern-qual-front21`) — nenhum `claimed_paths` dela
  (`docs/46-p8-real-automatic-retry.md`, `docs/45`, `docs/42`,
  `scripts/validate-blueprint.sh`) foi tocado. Aplicado o desvio seguro de
  fila, na sugestão exata deixada pela Frente 47: fatia 100% local e
  independente do GUB-011 (registry de skills), sem instalar/carregar/
  executar skill, sem proveniência/revisão semântica, sem rede/provider/
  credenciais/grants e sem autoridade nova. Coordenação com a Trilha B:
  `claim-human.md` ativo (Portão P8) com os `claimed_paths` acima — nenhum
  tocado; nenhuma mensagem `[ABERTA]` em `inbox-sprint.md` no início da
  frente; hot files ajustados no fechamento após `git fetch origin` e
  rebase sobre a `main` então vigente, com merge sob
  `./.Codex/coord/with-merge-lock.sh`; claim da Trilha A registrado em
  `.Codex/coord/claim-sprint.md`.
- Entrega: `gubern skill validate` em `src/cli.ts` (ramo `validate` de
  `skillCommand`, movido para antes de `ensureStateInsideProject`, que
  passou a ser chamado apenas para `verify` e demais usos inválidos
  restantes): aceita somente `--config`, no máximo uma vez (via
  `loadProject`/`option`); aridade diferente de 1 falha fechado com o
  `Uso inválido` existente antes da preparação de estado; opção estranha
  falha fechado com `skill validate aceita somente --config.` (mensagem
  específica do ramo, substituindo o uso genérico anterior para opções
  como `--workspace` neste ramo); leitura com
  `assertStateInsideProjectReadOnly`, **sem criar `.gubern`** em projeto
  vazio — `loadSkillRegistry` já retorna vazio sem estado (precedente de
  `skill list`, `ENOENT` do `realpath` do diretório de estado) e o
  registry é validado com 0 entradas, com a saída inalterada `Registry de
  skills válido: 0 entrada(s). Nenhuma skill foi instalada ou executada.`;
  estado existente sem `skills.yaml` continua falhando fechado
  (`Registry de skills não encontrado...`) sem criar artefato; preservada
  a recusa de skill com workspace não configurado e a saída existente
  para registry válido; `verify` mantém a preparação de estado existente
  e o registro do evento de integridade no ledger; ajuda da CLI marcada
  `(read-only)`. Sem mudança em `src/skill-registry.ts`: `loadSkillRegistry`
  já retorna vazio sem estado e já falha fechado sem `skills.yaml` em
  estado existente. Teste novo em `test/cli.test.ts` (integração: projeto
  vazio valida 0 entradas sem criar `.gubern`, opção estranha/opções
  repetidas/uso inválido falham fechados sem criar estado, estado sem
  `skills.yaml` falha fechado sem criar artefato, estado existente valida
  1 entrada sem escrever o registry nem criar ledger e skill com
  workspace não configurado falha fechado; asserção pré-existente de
  `skill validate --workspace` atualizada para a mensagem específica do
  ramo; `verify` segue coberto pelos testes pré-existentes). Ponteiros em
  `docs/27`, `docs/11` (GUB-011), `docs/25` (GUB-011), `README.md`, ajuda
  da CLI e este handoff (sintaxe inalterada). Nenhum contrato em
  `contracts/`, schema do registry ou autoridade foi alterado.
- Validação: baseline sobre `3bc5a58` com `npm run check` observando o
  flake já registrado do supervisor S12 (`created` vs `failed-closed` sob
  carga paralela do mesmo UID, Frentes 22–47), confirmado verde isolado
  (`runtime-backoff-supervisor.test.ts` 14/14); testes focados de skill
  verdes (4/4: `skill list and validate`, `skill list filters`, novo
  `skill validate is read-only...`, `skill verify`); pós-implementação
  com `npm run check` verde (225 testes: 222 pass, 3 skips de probe
  registrados, 0 fail — variação de skips de probe já registrada nas
  Frentes 22–47 sob carga paralela do mesmo UID, sem alegação além da
  evidência), typecheck e build incluídos; `bash
  ./scripts/validate-blueprint.sh` e `git diff --check` verdes ao fechar a
  frente. O `package-lock.json` do `npm install` local não é versionado e
  foi removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, coordenação da
  Trilha B, backlog e somente os arquivos-alvo (`src/cli.ts`
  `skillCommand`, `src/skill-registry.ts` `loadSkillRegistry`,
  `test/cli.test.ts`, `docs/27`, `docs/11`, `docs/25`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi
  lido ou delegado.
- Limites e riscos residuais: GUB-011 permanece com proveniência assinada,
  revisão semântica e instalação pendentes; esta fatia não altera o
  schema/validação do registry nem a leitura de `skill list` (que já era
  somente leitura) e `skill validate` deixa de criar o diretório de estado
  em projeto vazio, alinhando-se aos demais ramos somente leitura (as
  operações de escrita, em especial `verify`, preservam a preparação
  existente); um `state_dir` que escape do projeto continua bloqueando a
  leitura pela assertiva somente leitura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** Portão P8 (`automatic_retry` em perfil
  real — executado pela Trilha B em frente própria supervisionada com
  aprovação exata, fora desta frente), GUB-013 (implementação), GUB-012,
  GUB-008 e GUB-016. Impacto de segurança/autorização e multi-workspace:
  nenhum novo acesso — a validação lê somente o próprio registry local de
  skills já validável por `skill validate`; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 49 (avaliação local de evidência para integração — fatias locais do GUB-009/GUB-010)

- Branch: `feat/gub-009-gub-010-integration-evaluation`; worktree:
  `.Codex/worktrees/feat-gub-009-gub-010-integration-evaluation`, a partir de
  `origin/main` `6c38ea0` (merge da PR #75, Frente 48).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, com a fila profunda de alto impacto substituindo a fatia micro
  somente-leitura sugerida pela Frente 48 (`runtime supervisor status`):
  nenhuma PR dedicada a flag/suboperação trivial foi aberta. A próxima
  workstream exata definida no handoff (implementação do GUB-013) segue
  **PENDENTE DE APROVAÇÃO HUMANA (L4)** e não foi aprovada nem executada.
  Escolhida a Camada 1 (d) do sprint: enforcement local do GUB-009/GUB-010 —
  a flag `required` de gates e a flag `blocking` de findings já existiam nos
  registros, mas nenhum ponto local as combinava (`docs/26` registrava o
  enforcement como decisão futura). Coordenação com a Trilha B:
  `claim-human.md` idle no início (nenhum `claimed_paths` a respeitar),
  nenhuma mensagem `[ABERTA]` em `inbox-sprint.md`; claim da Trilha A
  registrado em `.Codex/coord/claim-sprint.md` durante a frente. Sem
  subagentes pagos e sem reexploração ampla — leitura direta do handoff,
  backlog, gestão de projeto e somente os arquivos-alvo (`src/cli.ts`
  gate/review/task/route, `src/gate-registry.ts`, `src/review-adapter.ts`,
  `src/execution-report.ts`, `src/model-routing.ts`, `docs/23`, `docs/26`,
  `docs/29`, `docs/06`, `docs/10`).
- Entrega: novo módulo puro `src/integration-evaluation.ts`
  (`evaluateIntegrationEvidence`: seleção determinística do gate check, da
  review e do relatório mais novos por tarefa — desempate por ID máximo,
  independente da ordem de entrada — com vereditos `blocked`/`incomplete`/
  `no_impeding_evidence`, códigos de motivo ordenados, agregação de gates
  obrigatórios recalculada dos itens, findings impeditivas da review mais
  nova, correlação tarefa/workspace/relatório, regra temporal
  gate-check-posterior-ao-relatório-revisado e relatório revisado ainda o
  mais novo; `gate_snapshot_binding: "unavailable"` e
  `integration_authorized: false` sempre); `listExecutionReports` em
  `src/execution-report.ts` (mesmos limites privados de inspeção dos demais
  históricos, sem criar estado); comando somente-leitura
  `gubern integration evaluate <task-id> [--config] [--output json]` em
  `src/cli.ts` (valida Task ID/opções antes de ler, usa a assertiva somente
  leitura, falha fechado sem criar `.gubern` em projeto vazio e sai
  não-zero salvo em `no_impeding_evidence`, no padrão de `gate check`
  falho). Documentação: novo `docs/47-integration-evaluation.md` e
  ADR-0036 (avaliação somente-bloqueante; nenhuma autoridade ampliada),
  ponteiros em `docs/23`, `docs/26`, `docs/11` (GUB-009/GUB-010),
  `docs/25`, `README.md`, índice de ADRs, `scripts/validate-blueprint.sh` e
  este handoff. Nenhum contrato em `contracts/`, schema de registro, Task
  Envelope, lifecycle, sandbox ou ledger foi alterado.
- Validação: baseline sobre `6c38ea0` com `npm run check` verde (225
  testes); testes puros novos 9/9 (`test/integration-evaluation.test.ts`:
  veredito limpo, gate obrigatório falho vs. opcional, inconsistência
  status/itens e `finished_at`, evidência ausente/`running`/vazia, tarefa
  não-`queued`, findings impeditivas vs. informativas, mismatch de
  workspace, relatório superado/anterior/posterior, seleção determinística
  com empate e review impeditiva superada) e teste de CLI novo verde
  (`integration evaluate is read-only...`: projeto vazio sem criar estado,
  inválidos antes de ler, JSON parseável, incompleto sem evidência e
  bloqueado com gate obrigatório falho, registros inalterados);
  pós-implementação `npm run check` com 235 testes observando os flakes de
  probe já registrados nas Frentes 22–48 sob carga paralela do mesmo UID
  (S12 `created` vs. `failed-closed` na primeira execução completa e B11 na
  seguinte), ambos confirmados verdes isolados
  (`runtime-backoff-supervisor.test.ts` 14/14,
  `runtime-real-bridge.test.ts` 11/11), sem alegação além da evidência;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes.
  O `package-lock.json` do `npm install` local não é versionado e foi
  removido sem commit, no padrão anterior.
- Limites e riscos residuais: GUB-009 permanece sem reviewer/integração
  reais e GUB-010 sem worker auditado/identidade autenticada — esta fatia
  não altera execução de gates/reviews, `reviewer_id` continua identidade
  configurada localmente e o vínculo gate↔snapshot permanece
  `unavailable` por desenho dos registros atuais (a regra temporal é
  conservadora, não prova de vínculo; vincular gate checks a
  relatório/`head_commit` exigiria mudança de schema em frente própria);
  o veredito positivo é apenas ausência de evidência impeditiva, nunca
  aprovação ou autorização de integração, e aprovação humana/política por
  risco continua exigida para qualquer decisão futura.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** implementação do GUB-013 (L4), GUB-012,
  GUB-008, GUB-016 e a promoção do `gubern.runtime.v2` a obrigatório.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso novo —
  a avaliação lê somente registros locais já persistidos da própria tarefa
  e falha fechado em qualquer divergência de workspace; nenhuma autoridade,
  grant, credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 50 (resolução local de capabilities e orçamento — fatia do GUB-014)

- Branch: `feat/gub-014-route-resolve`; worktree:
  `.Codex/worktrees/feat-gub-014-route-resolve`, a partir de `origin/main`
  `9896d80` (merge da PR #76, Frente 49).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, executando a "Próxima workstream exata" deixada pela Frente 49
  (Frente 50 — GUB-014 local, Camada 1c). Nenhuma micro-PR de flag trivial.
  Decisões de entrada registradas antes do código e em `docs/29`:
  (1) candidate refs opacas são exibidas somente com `--output json` ao
  operador local (`safeReference` já rejeita padrões de credencial); a forma
  texto mostra só contadores/posição ordinal e `route list` continua
  omitindo os valores; (2) forma `gubern route resolve <perfil-logico>
  [--task <task-id>] [--config] [--output json]`, somente leitura quanto ao
  estado, sem selecionar provider/modelo concreto nem despachar;
  (3) sem `--task` o orçamento é declarado ausente (nunca inferido); com
  `--task`, o teto do envelope é validado e ecoado somente como teto
  declarado, com custo `unverified` e reserva `none`. Coordenação com a
  Trilha B: `claim-human.md` ativo na Fatia 1 do GUB-013 (aprovação L4 do
  operador, paths exclusivos `contracts/authorization-gateway.schema.json`,
  `src/authorization-gateway.ts`, `test/authorization-gateway.test.ts`,
  `docs/44`, ADR-0035) — nenhum desses paths foi tocado, nem
  `scripts/validate-blueprint.sh` além da validação de fechamento; arquivos
  quentes (`docs/11`/`25`/`34`, `README.md`, `src/cli.ts`) reconciliados via
  fetch/rebase sob merge lock no fechamento. Claim da Trilha A registrado e
  encerrado em `.Codex/coord/claim-sprint.md`; nenhuma mensagem `[ABERTA]`
  pendente em `inbox-sprint.md`. Sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, backlog, gestão de projeto e somente
  os arquivos-alvo (`src/model-routing.ts`, `src/cli.ts` route/integration,
  `src/task-scheduler.ts`, `src/integration-evaluation.ts`,
  `config/model-routing.yaml`, `docs/29`, `docs/20`).
- Entrega: novo módulo puro `src/route-resolution.ts`
  (`resolveLogicalRoute`: perfil lógico resolve deterministicamente para a
  capability do catálogo; candidates na ordem do catálogo como referências
  opacas — selecionado = primeiro, fallbacks = seguintes; revalidação
  defensiva de candidates/risco/budget com motivos ordenados
  `invalid_candidate_set`, `invalid_task_risk_level`, `invalid_task_budget`,
  `high_risk_unknown_provider_quota`, `no_candidates`; capability support,
  habilitação do provider, quota e custo sempre `unverified`;
  `dispatch_authorized: false` e `reservation_persisted: false` constantes);
  comando somente leitura `gubern route resolve` em `src/cli.ts` (opções
  fechadas `--config`/`--task`/`--output json`, validadas antes de ler;
  perfil não catalogado e catálogo inválido falham fechados na carga; sem
  `--task` não cria estado; com `--task` usa a assertiva somente leitura;
  exit `0` somente em `resolved_unverified`, no padrão de
  `integration evaluate`). Documentação: `docs/29` (semântica completa e as
  três decisões), ponteiros em `docs/11` (GUB-014), `docs/25`, `README.md`,
  ajuda da CLI e este handoff. Nenhum contrato em `contracts/`, schema do
  catálogo/envelope, regra obrigatória do catálogo, lifecycle, sandbox ou
  ledger foi alterado.
- Validação: testes puros novos 7/7 (`test/route-resolution.test.ts`:
  resolução sem tarefa com orçamento ausente, teto declarado com tarefa L2,
  `unresolved` sem candidates, bloqueio L3/L4 por quota desconhecida com
  precedência sobre `unresolved`, budget/risco inválidos nunca ecoados como
  teto nem reserva, candidate set inválido, flags copiadas sem mutar
  entradas) e teste de CLI novo verde (`route resolve is read-only...`:
  sem estado não cria `.gubern`, refs somente no JSON, inválidos antes de
  ler, L4 bloqueado em JSON parseável com exit não-zero, planos
  byte-idênticos, catálogo inválido falha fechado); `npm run check` com
  243 testes (240 pass, 3 skipped registrados de probe E12/S12/B11 sob
  carga paralela do mesmo UID — flakes já registrados nas Frentes 22–49,
  sem alegação além da evidência), typecheck e build incluídos;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes.
  O `package-lock.json` do `npm install` local não é versionado e foi
  removido sem commit, no padrão anterior. Checks remotos da PR verdes
  (validate 22/24/26 + GitGuardian) confirmados antes do merge.
- Limites e riscos residuais: GUB-014 permanece parcial — quota oficial,
  reserva persistida, teto efetivo com tabela de preços, validação de
  capability no dispatch e fallback executado continuam pendentes e não
  foram simulados; a resolução é somente local e `unverified` quanto a
  suporte/habilitação/quota/custo, e o veredito positivo nunca autoriza
  dispatch. **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** GUB-012, GUB-008, GUB-016 e a promoção do
  `gubern.runtime.v2` a obrigatório; a implementação do GUB-013 está em
  execução na Trilha B com aprovação L4 explícita em paths exclusivos
  reivindicados, fora desta frente. Impacto de segurança/autorização e
  multi-workspace: nenhum acesso novo — a resolução lê somente o catálogo
  local já carregável por `route list/validate` e, com `--task`, o próprio
  envelope persistido já legível pelas consultas existentes; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do worktree
  da frente.

### Registro da Frente 51 (proposta estruturada de decomposição do plano — fatia local do GUB-004)

- Branch: `feat/gub-004-plan-decomposition`; worktree:
  `.Codex/worktrees/feat-gub-004-plan-decomposition`, a partir de
  `origin/main` `f3d013a` (merge da PR #77, Frente 50). PR:
  [#79](https://github.com/maurilio-vilela/gubern/pull/79).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, executando a "Próxima workstream exata" deixada pela Frente 50
  (Frente 51 — GUB-004 decomposição estruturada, Camada 1a). Nenhuma micro-PR
  de flag trivial. Decisões de entrada registradas antes do código e em
  `docs/20`: (1) a decomposição é estruturada e fornecida pelo operador
  (chaves estáveis, objetivo, dependências por chave, risco, critérios e
  budget por passo; topo com `version: 1`, `objective` e `workspace_id`) —
  decomposição automática a partir de texto livre continua pendente e nunca
  é simulada; (2) a proposta não persiste nada e não cunha Task IDs: passos
  mantêm chaves simbólicas e a criação posterior continua pelo fluxo
  existente `gubern plan` por passo, com revisão humana antes de
  `ready`/`queue`; (3) o perfil lógico por passo é opcional e, quando
  presente, validado contra o catálogo local, com capability sempre
  `unverified` e flags copiadas sem efeito (sem selecionar provider/modelo
  concreto). Coordenação com a Trilha B: `claim-human.md` ativo na Fatia 1
  do GUB-013 (aprovação L4 do operador, paths exclusivos
  `contracts/authorization-gateway.schema.json`,
  `src/authorization-gateway.ts`, `test/authorization-gateway.test.ts`,
  `docs/44`, ADR-0035) — nenhum desses paths foi tocado, nem
  `scripts/validate-blueprint.sh` além da validação local; arquivos quentes
  (`docs/11`/`25`/`34`, `README.md`, `src/cli.ts`) reconciliados via
  fetch/rebase sob merge lock no fechamento. Claim da Trilha A registrado e
  encerrado em `.Codex/coord/claim-sprint.md`; nenhuma mensagem `[ABERTA]`
  pendente em `inbox-sprint.md`. Sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, backlog, gestão e somente os
  arquivos-alvo (`src/task-scheduler.ts`, `src/model-routing.ts`,
  `src/route-resolution.ts`, `src/cli.ts` plan/route, `docs/20`, `docs/29`,
  `contracts/task-envelope.schema.json`).
- Entrega: novo módulo puro `src/plan-decomposition.ts`
  (`parsePlanDecompositionProposal` fail-closed de forma fechada: chave
  única, objetivo/critérios não vazios, risco/budget pelo mesmo contrato do
  envelope, dependências por chave conhecida sem autorreferência;
  `evaluatePlanDecomposition` com níveis topológicos determinísticos —
  ordem de entrada dentro do nível —, ciclo fail-closed, risco geral =
  máximo dos passos, capability/flags do catálogo copiadas com
  `capability_support: unverified|absent` e `dispatch_authorized: false`,
  `envelope_persisted: false`, `task_ids_minted: false` constantes;
  `loadPlanDecompositionProposal` lê somente arquivo regular não-symlink
  dentro do projeto, ≤256 KiB, `O_NOFOLLOW` com identidade revalidada e
  JSON estrito); comando somente leitura `gubern plan decompose --file
  <path> [--config] [--output json]` em `src/cli.ts` (opções fechadas
  validadas antes de ler; `workspace_id` no registry; nunca cria
  `.gubern`, nunca persiste envelope, nunca transiciona/despacha; exit
  não-zero em proposta inválida). Documentação: `docs/20` (seção completa e
  as três decisões), `config/plan-decomposition.example.json`, ponteiros em
  `docs/11` (GUB-004), `docs/25`, `README.md`, ajuda da CLI e este handoff.
  Nenhum contrato em `contracts/`, schema do envelope/catálogo, lifecycle,
  sandbox ou ledger foi alterado.
- Validação: testes puros novos 7/7 (`test/plan-decomposition.test.ts`:
  níveis/risco geral/capability por passo, sem mutar entradas, fail-closed
  em objetivo/critérios ausentes, chave duplicada, dependência desconhecida/
  de si mesmo, ciclo, risco/budget inválidos, campos desconhecidos, perfil
  não catalogado; loader somente dentro do projeto — fora, symlink, JSON
  inválido e diretório falham sem criar estado) e teste de CLI novo verde
  (`plan decompose is read-only...`: sem `.gubern` criado, arquivo
  byte-idêntico, JSON com constantes de não-dispatch/não-persistência,
  inválidos antes/depois de ler falham fechados); `npm run check` com 251
  testes (248 pass, 3 skipped registrados de probe E12/S12/B11 sob carga do
  mesmo UID — flakes já registrados, sem alegação além da evidência; na
  primeira rodada local o E12 falhou e o rerun isolado voltou ao skip
  honesto), typecheck e build incluídos; `bash
  ./scripts/validate-blueprint.sh` e `git diff --check` verdes. O
  `package-lock.json` do `npm install` local não é versionado e foi removido
  sem commit, no padrão anterior. Checks remotos da PR verdes
  (validate 22/24/26 + GitGuardian; validate 26 inicial falhou no B11 de
  probe real e o rerun do job ficou verde na mesma árvore) confirmados
  antes do merge.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática a partir de texto livre, persistência/cunhagem de envelopes a
  partir da proposta, edição de planos existentes e qualquer dispatch
  continuam pendentes e não foram simulados; a proposta é somente local e
  o veredito positivo nunca autoriza criação, transição ou dispatch.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** GUB-012, GUB-008, GUB-016 e a promoção do
  `gubern.runtime.v2` a obrigatório; a implementação do GUB-013 está em
  execução na Trilha B com aprovação L4 explícita em paths exclusivos
  reivindicados, fora desta frente. Impacto de segurança/autorização e
  multi-workspace: nenhum acesso novo — a avaliação lê somente a proposta
  dentro do projeto, o registry e o catálogo local já carregáveis; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do worktree
  da frente.

### Registro da Frente 52 (diagnóstico local de lacunas legadas auditáveis — fatia do GUB-017)

- Branch: `feat/gub-017-audit-gaps`; worktree:
  `.Codex/worktrees/feat-gub-017-audit-gaps`, a partir de `origin/main`
  `cac2a8c` (merge da PR #79, Frente 51). PR:
  [#80](https://github.com/maurilio-vilela/gubern/pull/80).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, executando a "Próxima workstream exata" deixada pela Frente 51
  (Frente 52 — GUB-017 lacunas legadas auditáveis, Camada 1b). Nenhuma
  micro-PR de flag trivial. Decisões de entrada registradas antes do código e
  em `docs/18`: (1) somente leitura quanto ao estado — o diagnóstico nunca
  cria `.gubern`, nunca grava evento de reparo, nunca preenche lacuna
  retroativa (sem retrofabricação de evidência/timestamps) e nunca
  transiciona tarefa/sessão; projeto sem estado relata zero lacunas no padrão
  de `ledger verify/summary`; (2) cada lacuna carrega código estável, os
  identificadores já persistidos envolvidos e as duas fontes comparadas, sem
  copiar payload, objetivo ou conteúdo de plano para a saída; custo/uso não
  é mencionado (nada a rotular `unverified` nesta fatia — nenhum dado de
  billing é exibido); (3) o filtro `--workspace` é exato, validado no
  registry antes de ler e aplicado depois da validação completa das três
  fontes — fonte inválida fora do filtro continua falhando fechada (exit
  não-zero), no padrão de `plan dag --workspace`; lacuna encontrada é achado
  relatado com exit 0. Vínculos fixados a partir dos produtores reais:
  plano↔criação pelo `correlation_id` do evento `task.plan.created`
  (`makePlan` em `src/cli.ts`; o payload não carrega `task_id`) e
  sessão↔início pelo `session_id` do payload do evento
  `task.runtime.session.started` (`startedEvent` em
  `src/runtime-session.ts`); sessões v1 não são auditadas no ledger por
  desenho (ADR-0027/`auditRuntimeSessionReplay` retorna cedo), portanto a
  ausência do início não é lacuna para elas. Coordenação com a Trilha B:
  `claim-human.md` idle no início (Fatia 1 do GUB-013 já integrada na PR #78,
  `ee86428`); nenhum `claimed_path` dela foi tocado (sem
  `contracts/authorization-gateway.schema.json`, `src/authorization-gateway.ts`,
  `test/authorization-gateway.test.ts`, `docs/44` nem ADR-0035); a mensagem
  `[ABERTA]` de 23:01 em `inbox-sprint.md` foi marcada `[LIDA]` e respondida
  em `inbox-human.md`. Arquivos quentes (`docs/11`/`25`/`34`, `README.md`,
  `src/cli.ts`) reconciliados via fetch/rebase sob merge lock no fechamento.
  Claim da Trilha A registrado e encerrado em `.Codex/coord/claim-sprint.md`.
  Sem subagentes pagos — leitura direta do handoff/backlog/gestão e dos
  arquivos-alvo, com um `explore` free (`opencode/deepseek-v4.1-flash-free`,
  após o padrão Go bater o limite de 5h) produzindo o mapa de APIs
  ledger/planos/sessões; implementação direta do agente principal no worktree
  dedicado. Nenhum segredo foi lido ou delegado.
- Entrega: novo módulo puro `src/audit-gaps.ts` (`evaluateAuditGaps` sobre
  `TaskPlan[]` de `listTaskPlans`, `LedgerRecord[]` já verificado por
  `readEventLedger` e `RuntimeSessionRecord[]` de
  `listRuntimeSessionRecords`: códigos `plan_missing_creation_event`,
  `creation_event_without_plan` e `creation_event_workspace_mismatch` no par
  plano↔ledger, `session_missing_start_event` (somente `schema_version>=2`),
  `start_event_without_session`, `session_without_plan` e
  `session_workspace_mismatch` no par sessão↔ledger/plano; duplicatas do
  mesmo vínculo são um único achado; ordenação determinística por
  código/workspace/task/session; contadores por código e por workspace;
  relatório com `read_only: true` e `evidence_backfilled: false` constantes,
  sem payload/objetivo na saída) e comando somente leitura
  `gubern ledger gaps [--config] [--workspace <id>] [--output json]` em
  `src/cli.ts` (opções fechadas e `--output` validados antes de ler; carrega
  e valida integralmente as três fontes antes do filtro; formato humano
  metadata-only e JSON com o relatório). Documentação: contrato completo e
  decisões em `docs/18` (comando e parágrafo do `ledger gaps`) e seção nova
  em `docs/30`; ponteiros em `docs/11` (GUB-017), `docs/25`, `README.md`,
  ajuda da CLI e este handoff. Nenhum contrato em `contracts/`, lifecycle,
  sandbox ou formato do ledger foi alterado; `scripts/validate-blueprint.sh`
  não precisou de alteração (nenhum documento/contrato novo exigido).
- Validação: testes puros novos 5/5 (`test/audit-gaps.test.ts`: projeto
  vazio e trio consistente com zero lacunas, par plano↔criação com dedup,
  mismatches de workspace nos dois pares, sessão v2 sem início com isenção
  v1 e órfãos inversos `start_event_without_session`/`session_without_plan`,
  filtro exato pós-comparação com contadores pré-filtro, ordem determinística
  independente da entrada e não-mutação das entradas, saída sem objetivo/
  payload) e teste de CLI novo verde (`ledger gaps is read-only...`: vazio
  human/JSON sem criar `.gubern`; opções estranhas, `--output` não-json,
  workspace inválido/fora do registry e repetidas falham fechadas sem
  escrita; estado consistente com zero lacunas; estado legado simulado —
  plano persistido com ledger esvaziado — relatado como
  `plan_missing_creation_event` sem o objetivo na saída; referência inversa
  via `appendLedgerEvent` relatada como `creation_event_without_plan`;
  artefatos byte-idênticos após o diagnóstico); `npm run check` com 281
  testes (280 pass, 0 fail, 1 skip registrado de probe E12/S12/B11 na rodada
  limpa; a primeira rodada local e as primeiras rodadas de CI 22/24 exibiram
  os flakes já documentados de probe real sob carga do mesmo UID —
  `failed-closed` vs `created` em S12, spawn recusado em E12/B11 — com
  reruns dos jobs falhos verdes na mesma árvore, sem alegação além da
  evidência); `bash ./scripts/validate-blueprint.sh` e `git diff --check`
  verdes. O `package-lock.json` do `npm install` local não é versionado e
  foi removido sem commit, no padrão anterior.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído, produtores externos, gateway autenticado e alertas externos
  seguem pendentes; as lacunas relatadas exigem reconciliação manual pelo
  operador (nenhum reparo/backfill é oferecido); sessões v1 e eventos
  legados sem `correlation_id`/`session_id` são relatados apenas pelo vínculo
  que carregam (criação sem vínculo vira `creation_event_without_plan` sem
  `task_id`). **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** integração CLI/vault do GUB-013 (Fatia 1 já
  integrada pela Trilha B), GUB-012, GUB-008, GUB-016 e a promoção do
  `gubern.runtime.v2` a obrigatório. Impacto de segurança/autorização e
  multi-workspace: nenhum acesso novo — o diagnóstico lê somente os
  artefatos locais já carregáveis pelas consultas existentes, com filtro
  exato por workspace validado no registry; nenhuma autoridade, grant,
  credencial, rede, provider ou escrita fora do worktree da frente.

### Registro da Frente 53 (brief local somente leitura do Context Bridge — fatia do GUB-015)

- Branch: `feat/gub-015-bridge-brief`; worktree:
  `.Codex/worktrees/feat-gub-015-bridge-brief`, a partir de `origin/main`
  `2d48cde` (merge da PR #80, Frente 52).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, executando a "Próxima workstream exata" deixada pela Frente 52
  (Frente 53 — GUB-015 brief local, Camada 1e). Nenhuma micro-PR de flag
  trivial. Decisões de entrada registradas antes do código e em `docs/33`/
  `docs/36`: (1) fail-closed simétrico — os dois grants exatos
  `project.capabilities.read` e `project.metrics.read` são exigidos antes de
  ler qualquer artefato; qualquer negação (grant ausente/`revoked`, outro par
  consumer/producer, workspace fora do registry/desabilitado) nega o brief
  inteiro com mensagem genérica, sem saída parcial e sem criar estado;
  nenhum grant novo, implícito ou cruzado é criado ou aceito; (2) composição
  sem fabricação — cada seção mantém a proveniência do seu próprio artefato
  validado pelos parsers existentes (proveniências divergentes são exibidas
  separadamente, nunca mescladas); artefato ausente/malformado falha fechado
  antes de saída/auditoria; forma padrão texto revisável, `--output json`
  com seções `capabilities`/`metrics` e
  `reported_data_verification: "unverified"` (métricas/custo reportado pelo
  produtor, com `status` preservado, nunca billing oficial); (3) um único
  evento metadata-only `contextbridge.brief.read` (contagens e proveniência
  dos dois artefatos, sem IDs/valores de métrica nem caminhos), gravado após
  a leitura dos dois artefatos e antes de exibir o brief; nenhuma escrita no
  workspace produtor. Coordenação com a Trilha B: `claim-human.md` ativo na
  Fatia 1 do GUB-012 (aprovação do operador; `claimed_paths`:
  `contracts/connector-grant.schema.json`, `src/connector-grants.ts`,
  `test/connector-grants.test.ts`, `docs/48-connector-grants-design.md`,
  `docs/adr/ADR-0037-connector-grants.md`,
  `scripts/validate-blueprint.sh`) — nenhum desses paths foi tocado
  (`scripts/validate-blueprint.sh` intacto; nenhum documento/contrato novo
  exigido pelo blueprint); a mensagem `[ABERTA]` de 23:20 em
  `inbox-sprint.md` foi marcada `[LIDA]` e respondida em `inbox-human.md`.
  Arquivos quentes (`docs/11`/`25`/`34`, `README.md`, `src/cli.ts`)
  reconciliados via fetch/rebase sob merge lock no fechamento. Claim da
  Trilha A registrado e encerrado em `.Codex/coord/claim-sprint.md`. Sem
  subagentes pagos e sem reexploração ampla — leitura direta do handoff,
  backlog, gestão, coordenação e somente os arquivos-alvo
  (`src/context-bridge.ts`, `src/context-bridge-access.ts`, `src/cli.ts`
  bridge, `test/cli.test.ts`/`test/context-bridge.test.ts`, `docs/33`,
  `docs/36`). Nenhum segredo foi lido ou delegado.
- Entrega: comando somente leitura quanto aos artefatos
  `gubern bridge brief <producer> --workspace <consumer> [--config]
  [--output json]` em `src/cli.ts` (opções fechadas e `--output` validados
  antes de ler; assertiva somente leitura do estado; workspaces exigidos
  habilitados no registry; os dois `authorizeContextBridgeRead` antes de
  `resolveWorkspace`/leitores; `readPublishedCapabilities`+
  `readPublishedMetrics` existentes sem duplicar parsers; ajuda da CLI).
  Documentação: seção “Brief local composto” em `docs/33` (contrato
  completo e as três decisões) e ponteiro em `docs/36`; ponteiros em
  `docs/11` (GUB-015), `docs/25`, `README.md` e este handoff. Nenhum
  contrato em `contracts/`, schema de publicação/policy, parser, lifecycle,
  sandbox ou formato do ledger foi alterado; `bridge capabilities`/`metrics`
  e seus eventos permanecem intactos.
- Validação: baseline sobre `2d48cde` com `npm run check` verde (281
  testes: 278 pass, 3 skips registrados de probe); novo teste de CLI verde
  (`Context Bridge brief composes...`: sem grants/só capabilities/só
  metrics/par invertido/revoked/workspace fora do registry negam sem saída;
  texto padrão e JSON com proveniências separadas — inclusive divergência
  `published_at` entre artefatos preservada por seção —, refs/caminhos fora
  da saída e do ledger; artefato de métricas ausente falha sem saída parcial
  nem novo evento; `--output` não-json, opção estranha, repetida, ausência
  de `--workspace` e IDs inválidos falham fechados; evento
  `contextbridge.brief.read` conferido metadata-only e cadeia verificada);
  `npm run check` pós-implementação com 282 testes (280 pass, 2 skips
  registrados de probe E12/S12/B11 sob carga do mesmo UID — variação de
  skips já registrada nas Frentes 22–52, sem alegação além da evidência);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes. O
  `package-lock.json` do `npm install` local não é versionado e foi removido
  sem commit, no padrão anterior.
- Limites e riscos residuais: GUB-015 permanece parcial — gateway
  autenticado/multiusuário, work requests, publicação de novos artefatos,
  produtores externos e briefs distribuídos/agendados seguem pendentes e
  nenhum foi simulado; este brief só compõe os dois artefatos locais já
  publicados sob grants do operador (não é consentimento OAuth nem fronteira
  para usuários hostis no mesmo filesystem, como em `docs/33`/`docs/36`).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** integração CLI/vault do GUB-013 (Fatia 1 já integrada
  pela Trilha B), GUB-012 (em execução na Trilha B com aprovação própria em
  paths exclusivos reivindicados), GUB-008, GUB-016 e a promoção do
  `gubern.runtime.v2` a obrigatório; fase 2 P1–P10 e Portão P8 foram
  executados pela Trilha B com aprovações exatas próprias (`docs/45`/`46`),
  somente no contêiner persistente nomeado. Impacto de
  segurança/autorização e multi-workspace: nenhum acesso novo — o brief lê
  somente os dois artefatos fixos já legíveis separadamente, sob os dois
  grants exatos já existentes, e grava apenas o evento de auditoria local
  do consumidor; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita no produtor foi criada.

### Registro da Frente 54 (tracing local por `correlation_id` — fatia do GUB-017)

- Branch: `feat/gub-017-ledger-trace`; worktree:
  `.Codex/worktrees/sprint-gub017-ledger-trace`, a partir de `origin/main`
  `80d2c46` (merge da PR #81, Frente 53).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, executando a "Próxima workstream exata" deixada pela Frente 53
  (Frente 54 — GUB-017 tracing local por `correlation_id`, Camada 1b). Nenhuma
  micro-PR de flag trivial. Decisões de entrada registradas antes do código e
  em `docs/18`/`docs/30`: (1) somente leitura quanto ao estado — o trace nunca
  cria `.gubern`, nunca grava evento e nunca transiciona tarefa/sessão;
  projeto sem estado ou correlação sem eventos relata zero eventos com exit 0,
  no padrão de `ledger gaps`; (2) identificação exata e fail-closed —
  `--correlation` obrigatório, validado pelas mesmas regras de identificador
  do ledger (não vazio, sem espaços nas bordas, até 128 caracteres, sem
  controles) e opções fechadas (`--config`/`--correlation`/`--output json`,
  cada uma no máximo uma vez) antes de ler; o ledger é verificado inteiro
  pela cadeia antes do trace e eventos sem `correlation_id` nunca são
  incluídos por inferência; (3) saída metadata-only — por evento:
  `sequence`, `event_type`, `occurred_at`, `recorded_at`, `workspace_id`
  quando persistido e ator (`type`/`id`); contadores por tipo/workspace
  (sem workspace: `unscoped`)/ator, workspaces envolvidos e primeiro/último
  `recorded_at` derivados só dos registros verificados; a duração é derivada
  dos `recorded_at` persistidos do primeiro e do último evento correspondente
  (em ordem de sequência), nunca medida de relógio, e é `null` sem dois
  timestamps válidos e não decrescentes; nenhum payload, objetivo ou conteúdo
  é copiado. Coordenação com a Trilha B: `claim-human.md` ativo na Fatia 1 do
  GUB-012 com aprovação própria (`claimed_paths`:
  `contracts/connector-grant.schema.json`, `src/connector-grants.ts`,
  `test/connector-grants.test.ts`, `docs/48-connector-grants-design.md`,
  `docs/adr/ADR-0037-connector-grants.md`,
  `scripts/validate-blueprint.sh`) — nenhum desses paths foi tocado
  (`scripts/validate-blueprint.sh` intacto; o blueprint verde não exige
  listar os módulos novos desta frente). Claim da Trilha A registrado e
  encerrado em `.Codex/coord/claim-sprint.md`. Sem subagentes pagos e sem
  reexploração ampla — leitura direta do handoff, estado git/PRs, backlog,
  coordenação e somente os arquivos-alvo (`src/event-ledger.ts`,
  `src/audit-gaps.ts` como padrão, `src/cli.ts` ramo `ledger`,
  `test/audit-gaps.test.ts`/`test/cli.test.ts`, `docs/18`, `docs/30`).
  Nenhum segredo foi lido ou delegado.
- Entrega: módulo puro novo `src/ledger-trace.ts`
  (`evaluateLedgerCorrelationTrace` sobre `LedgerRecord[]` já verificado e
  `validateLedgerCorrelationId`, sem duplicar leitura/verificação do ledger)
  e comando somente leitura `gubern ledger trace --correlation <id>
  [--config] [--output json]` em `src/cli.ts` (opção `correlation` no
  conjunto de opções permitidas, assertiva somente leitura, forma texto
  revisável ou JSON com `correlation_id`, `events_checked`, `total_events`,
  primeiro/último `recorded_at`, `duration_seconds`, `workspaces`, contadores
  e `events` metadata-only; ajuda da CLI). Testes: `test/ledger-trace.test.ts`
  (5 puros: seleção exata em ordem com contadores e duração derivada de 150s,
  desconhecido/vazio com zero válido, `unscoped` e evento único com duração
  0, timestamps inválidos/decrescentes com duração `null`, validação
  fail-closed do identificador) e teste de CLI novo (sem estado sem criar
  `.gubern` nos dois formatos; opções ausentes/estranhas/repetidas e
  correlation inválido falham fechados sem saída; estado com plano real e
  eventos anexados devolve só a correlação exata em sequência `[1,2,4]` com
  contadores conferentes e sem o marcador de payload; ledger byte-idêntico
  após o trace; ledger corrompido falha fechado sem saída). Documentação:
  seção do trace em `docs/18` (contrato completo e comandos) e seção em
  `docs/30`; ponteiros em `docs/11` (GUB-017), `docs/25`, `README.md` e este
  handoff. Nenhum contrato em `contracts/`, schema, parser, lifecycle,
  sandbox ou formato do ledger foi alterado; `ledger list/summary/freshness/
  verify/gaps` permanecem intactos.
- Validação: baseline sobre `80d2c46` com `npm run check` verde (282 testes:
  279 pass, 3 skips registrados de probe); testes focados
  `ledger-trace`+`cli` verdes (82/82); `npm run check` pós-implementação em
  reexecução com **288 testes (286 pass, 0 fail, 2 skips registrados de
  probe)**, typecheck e build incluídos — a primeira execução completa
  pós-implementação observou o flake S12 do supervisor (`created` vs
  `failed-closed`) já registrado nas Frentes 22–53, confirmado verde isolado
  (14/14 com o sandbox real), e a segunda o flake E12 fechado no probe sob
  carga do mesmo UID, confirmado verde isolado (15/15), sem alegação além da
  evidência; `bash ./scripts/validate-blueprint.sh` e `git diff --check`
  verdes. O `package-lock.json` do `npm install` local não é versionado e foi
  removido sem commit, no padrão anterior.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing distribuído,
  produtores externos, gateway autenticado, alertas externos/agendados e
  custo/billing verificado seguem pendentes e nenhum foi simulado; a duração
  é derivada somente dos `recorded_at` persistidos dos eventos daquela
  correlação (não mede tempo de execução entre sistemas) e vira `null` quando
  esses timestamps não sustentam derivação. **PENDENTE DE APROVAÇÃO HUMANA
  (preservados, não aprovados nem executados pela Trilha A):** integração
  CLI/vault do GUB-013 (Fatia 1 já integrada pela Trilha B), GUB-012 (em
  execução na Trilha B com aprovação própria em paths exclusivos
  reivindicados), GUB-008, GUB-016 e a promoção do `gubern.runtime.v2` a
  obrigatório; fase 2 P1–P10 e Portão P8 foram executados pela Trilha B com
  aprovações exatas próprias (`docs/45`/`46`), somente no contêiner
  persistente nomeado. Impacto de segurança/autorização e multi-workspace:
  nenhum acesso novo — o trace lê somente o ledger local já verificável por
  `ledger verify`/`list` e projeta metadados dos eventos da correlação
  solicitada; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita foi criada.

### Registro da Frente 55 (alertas operacionais locais — fatia do GUB-017)

- Branch: `feat/gub-017-operational-alerts`; worktree:
  `.Codex/worktrees/sprint-gub017-operational-alerts`, a partir de
  `origin/main` `c1d0558` (merge da PR #83, Frente 54).
- Definição/decisões: sessão autônoma de sprint (Trilha A) sob as regras do
  sprint, executando a "Próxima workstream exata" deixada pela Frente 54
  (Frente 55 — alertas operacionais locais, Camada 1b). Nenhuma micro-PR de
  flag trivial. Decisões de entrada registradas antes do código e em
  `docs/35`/`docs/30`: (1) somente leitura quanto ao estado — o comando
  nunca cria `.gubern`, grava evento, transiciona, remove locks ou sinaliza
  processos; projeto sem estado relata zero alertas com exit 0 e fontes
  vazias declaradas; (2) limiar/opções fail-closed — `--stale-after`
  obrigatório inteiro 1..31536000 e opções fechadas
  (`--config`/`--stale-after`/`--output json`, no máximo uma vez) antes de
  ler; qualquer fonte inválida (inspeção de recuperação, grafo de planos,
  cadeia do ledger, registros de sessão) falha fechado antes dos alertas;
  (3) relógio explícito — o avaliador puro recebe `now` injetável (a CLI
  passa o relógio atual só neste comando, precedente de `ledger freshness`),
  toda idade deriva de timestamps persistidos, timestamp ilegível não gera
  stale por idade (lock segue presente) e nenhum PID é carregado nem usado
  para alegar vida. Coordenação com a Trilha B: `claim-human.md` ativo na
  Fatia 1 do GUB-008 (`claimed_paths`:
  `contracts/egress-policy.schema.json`, `src/egress-policy.ts`,
  `test/egress-policy.test.ts`, `docs/49-provider-worker-egress-design.md`,
  `docs/adr/ADR-0038-provider-worker-egress-policy.md`,
  `docs/adr/README.md`, `scripts/validate-blueprint.sh`) — nenhum desses
  paths foi tocado (`scripts/validate-blueprint.sh` intacto; o blueprint
  verde não exige listar os módulos novos desta frente). Sem subagentes
  pagos — leitura direta do handoff, estado git/PRs, coordenação e somente
  os arquivos-alvo (`src/recovery-inspection.ts`, `src/audit-gaps.ts`,
  `src/event-ledger.ts` frescor, `src/cli.ts` ramos `ledger`/`recovery`,
  `test/audit-gaps.test.ts`, `test/cli.test.ts` gaps/trace). Claim da
  Trilha A registrado e encerrado em `.Codex/coord/claim-sprint.md`.
  Arquivos quentes (`docs/11`/`25`/`34`, `README.md`, `src/cli.ts`)
  reconciliados via fetch/rebase sob merge lock no fechamento.
- Entrega: módulo puro novo `src/operational-alerts.ts`
  (`evaluateOperationalAlerts` sobre `RecoveryInspection`, o relatório de
  `evaluateAuditGaps` e as entradas de `summarizeSourceFreshness`, com
  `now`/limiar injetados; códigos `runtime_session_stale`,
  `runner_run_stale`, `local_lock_present`, `local_lock_stale`,
  `audit_gaps_present` agregado com total e contadores por código,
  `source_stale`/`source_future_dated`; ordenação determinística por código
  e identificadores; contadores por código e das fontes verificadas;
  `read_only: true`; saída sem payload/objetivo/PID) e comando somente
  leitura `gubern alerts --stale-after <s> [--config] [--output json]` em
  `src/cli.ts` (opções fechadas e limiar validados antes de ler; carrega e
  valida integralmente inspeção, planos, ledger verificado e sessões antes
  de compor; forma texto revisável ou JSON; ajuda da CLI; nenhuma escrita,
  remoção de lock ou sinalização). Documentação: seção completa e decisões
  em `docs/35`, ponteiro em `docs/30`; ponteiros em `docs/11` (GUB-017),
  `docs/25`, `README.md` e este handoff. Nenhum contrato em `contracts/`,
  schema, parser, lifecycle, sandbox ou formato do ledger foi alterado;
  `doctor`/`recovery plan`/`ledger gaps|trace|freshness` intactos.
- Validação: baseline sobre `c1d0558` com `npm run check` observando apenas
  o flake de probe já documentado (B11 `Sandbox indisponível ou user
  namespaces bloqueados` sob carga do mesmo UID); testes puros novos 6/6
  (`test/operational-alerts.test.ts`: vazio com contadores declarados;
  sessão/runner stale além do limiar e dentro dele ignorados, terminal
  ignorado; lock presente sempre e stale só com `started_at` legível/opcional
  ausente, sem PID na saída; gaps agregado sem objetivo e fontes
  stale/future-dated/`unscoped`; ordenação determinística independente da
  entrada e não-mutação; relógio/limiar inválidos fail-closed e fronteiras
  1/31536000 aceitas) e teste de CLI novo verde (`alerts is read-only...`:
  sem estado zero nos dois formatos sem criar `.gubern`; ausente/inválido/
  antigão/repetido/opção estranha/`--output` não-json/positional falham
  fechados sem saída; estado legado simulado — plano com ledger esvaziado
  mais fonte externa antiga — relata `audit_gaps_present` agregado e
  `source_stale` sem objetivo/marcador de payload e sem escrita; ledger
  corrompido falha fechado sem saída); `npm run check` pós-implementação
  verde com **312 testes (309 pass, 0 fail, 3 skips registrados de probe)**;
  após o rebase de fechamento sobre `01b67ea` (PR #84 da Trilha B, sem
  conflitos), a reexecução completa ficou verde com **323 testes (320 pass,
  0 fail, 3 skips de probe)** — a primeira reexecução pós-rebase observou o
  flake B11 já documentado, verde na seguinte; `bash
  ./scripts/validate-blueprint.sh` e `git diff --check` verdes, sem
  `package-lock.json` versionado. No CI da PR #85, a primeira rodada
  exibiu os flakes S12/E12 de probe sob carga já documentados nas
  Frentes 22–54 (`failed-closed` vs `created`; spawn recusado), com rerun
  dos jobs falhos verde na mesma árvore (validate 22/24/26 +
  GitGuardian).
- Limites e riscos residuais: GUB-017 permanece parcial — notificações
  externas, agendamento/daemon, escrita/reparo, remoção de locks,
  auto-retry a partir de alertas, tracing distribuído, produtores externos,
  gateway autenticado e custo/billing verificado seguem pendentes e nenhum
  foi simulado; alerta presente é achado diagnóstico (exit 0), não gate, e
  idade de lock/sessão não prova processo morto ou vivo. **PENDENTE DE
  APROVAÇÃO HUMANA (preservados, não aprovados nem executados pela Trilha
  A):** integração CLI/vault do GUB-013 (Fatia 1 já integrada pela Trilha B),
  GUB-012 e GUB-008 (em execução na Trilha B com aprovações próprias em
  paths exclusivos reivindicados), GUB-016 e a promoção do
  `gubern.runtime.v2` a obrigatório; fase 2 P1–P10 e Portão P8 foram
  executados pela Trilha B com aprovações exatas próprias (`docs/45`/`46`),
  somente no contêiner persistente nomeado. Impacto de
  segurança/autorização e multi-workspace: nenhum acesso novo — os alertas
  leem somente diagnósticos locais já legíveis separadamente pelas consultas
  existentes e não escrevem em nenhum workspace; nenhuma autoridade, grant,
  credencial, rede ou provider foi criada.

### Registro da Frente 56 (materialização validada da decomposição em planos draft — GUB-004)

- Branch: `feat/gub-004-plan-materialization`; worktree:
  `.Codex/worktrees/feat-gub-004-plan-materialization`, a partir de
  `origin/main` `ea7a32e` (merge da PR #85, Frente 55). PR
  [#87](https://github.com/maurilio-vilela/gubern/pull/87).
- Definição/decisões de entrada (registradas antes de escrever código, as
  mesmas fixadas na definição da frente): (1) validação completa antes de
  qualquer escrita — a proposta inteira (parser estrito, ciclo, dependências,
  risco/orçamento pelo contrato do envelope, perfil lógico contra o catálogo
  local, `workspace_id` no registry) é avaliada pela avaliação pura existente
  e **todos** os envelopes são construídos e validados por
  `buildPlanDecompositionDrafts`/`validateTaskEnvelope` antes do primeiro
  Task ID ser persistido; proposta inválida não cria estado nem envelope
  parcial conferível; (2) fronteira de escrita mínima e auditável — cada
  envelope nasce `draft` no mesmo workspace com dependências remapeadas por
  chave simbólica (ordem declarada preservada), `context_refs`/`constraints`
  vazios, pelo mesmo formato, persistência por arquivo e evento
  `task.plan.created` (mesma chave `plan:<task-id>`, mesmo payload
  metadata-only) de `gubern plan`, sem sobrescrever arquivo existente e sem
  alegar transação ACID entre planos e ledger — falha de I/O no meio é
  relatada com a contagem já persistida e o parcial segue visível em
  `ledger gaps`/`alerts`; (3) confirmação explícita e irreversível por flag
  — sem `--apply` nada é persistido nem cunhado e a saída de leitura fica
  byte-compatível; a flag é aceita somente sem valor, `--apply=yes` ou
  `--apply yes`, exatamente uma vez (parser ganhou o suporte mínimo a flag
  booleana `BOOLEAN_OPTIONS` apenas para `apply`); valor estranho, repetição
  ou opção desconhecida falham fechados. O grafo de planos já existente é
  revalidado sem criar estado (`listTaskPlans`) antes da preparação de
  escrita; reaplicar a proposta cunha IDs novos (idempotência de reaplicação
  fora de escopo, sempre sem dispatch).
- Entrega: `buildPlanDecompositionDrafts` em `src/plan-decomposition.ts`
  (construtor puro e fail-closed: confere workspace/avaliação contra a
  proposta, cunha IDs únicos validados, remapeia dependências por chave,
  valida cada envelope `draft` e devolve `task_ids_by_key` + planos em ordem
  topológica; o `logical_profile` avaliado **não** é persistido como
  `runtime_profile` nem seleciona provider/modelo); `saveNewTaskPlan` em
  `src/task-scheduler.ts` (revalida o envelope, cria/valida o diretório de
  planos pelo mesmo portão das transições e nunca sobrescreve arquivo
  existente); fiação `--apply` em `src/cli.ts` no ramo `plan decompose`
  reusando `loadPlanDecompositionProposal`, `evaluatePlanDecomposition`, a
  avaliação de workspace no registry já existente, a preparação de estado
  (`ensureStateInsideProject`) e `recordLocalEvent`, com ajuda/example
  atualizados — texto lista o mapa chave→Task ID por nível e o JSON traz
  `materialized`/`envelope_persisted`/`task_ids_minted: true`,
  `dispatch_authorized: false`, `atomic: false`, `task_ids_by_key` e `steps`
  com `status: "draft"` e orçamento `unverified`/`reservation: none`.
  Registro completo em `docs/20` (subseção “Materialização validada”,
  comandos e critérios de aceite) e ponteiros em `docs/11` (GUB-004),
  `docs/25` (GUB-004), `README.md` e este handoff. Nenhum contrato em
  `contracts/`, schema, scheduler de fila, transição ou autoridade foi
  alterado; `scripts/validate-blueprint.sh` ficou intencionalmente intacto
  (reivindicado pela Trilha B e nenhum arquivo novo exigiu listagem).
- Validação: testes puros novos em `test/plan-decomposition.test.ts`
  (remapeamento por chave em ordem topológica, envelopes `draft` validados
  com orçamento sem chaves de verificação, `runtime_profile` ausente,
  não-mutação, e fail-closed para ID cunhado duplicado/inválido, avaliação
  divergente de workspace/dependências e `created_at` inválido) e integração
  em `test/cli.test.ts` (texto e JSON com `--apply`: envelopes persistidos
  com dependências remapeadas no mesmo workspace, dois eventos
  `task.plan.created` conferidos no ledger filtrado, `plan dag` enxergando
  o grafo; ciclo e workspace fora do registry com `--apply` falham sem
  arquivo novo; `--apply` repetido, `--apply=maybe` e opção desconhecida
  falham fechados; raiz limpa com proposta inválida não cria `.gubern`).
  `npm run check` verde com **326 testes (324 pass, 0 fail, 2 skips
  registrados de probe)**; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes, sem `package-lock.json` versionado. No CI da
  PR #87, a primeira rodada falhou só no validate (22) pelo flake B11 de
  probe já documentado em `docs/43` §14.3 (`Sandbox indisponível` na
  execução do bridge atrás de `bwrap`/`prlimit`), com rerun do job falho
  verde na mesma árvore (validate 22/24/26 + GitGuardian).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta apenas do handoff, do estado git/PRs, do claim da
  Trilha B e dos arquivos-alvo (`src/plan-decomposition.ts`, `src/cli.ts`,
  `src/task-scheduler.ts`, testes correspondentes, `docs/20`, `docs/11`,
  `docs/25`, `README.md`); nenhum subagente pago e nenhum segredo lido ou
  delegado. Nenhum `claimed_path` vigente da Trilha B foi tocado
  (`docs/50`-`51`, ADRs, `docs/02`, `docs/49`, `scripts/validate-blueprint.sh`
  intactos); hot files somente neste fechamento, com fetch/rebase e
  merge/pull sob merge lock.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática a partir de texto livre segue pendente; a materialização não
  transiciona para `ready`/`queue`, não reserva orçamento, não seleciona
  runtime/provider/modelo (o perfil lógico continua só avaliado
  `unverified`) e não despacha nada; reaplicação não é idempotente por
  desenho declarado (IDs novos, sempre sem dispatch) e a persistência
  multi-plano não é transacional (parcial de I/O relatado e inspecionável).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** integração CLI/vault do GUB-013, GUB-012 e GUB-008
  (em execução na Trilha B com aprovações próprias em paths exclusivos
  reivindicados), GUB-016 e a promoção do `gubern.runtime.v2` a obrigatório;
  fase 2 P1–P10 e Portão P8 foram executados pela Trilha B com aprovações
  exatas próprias (`docs/45`/`46`), somente no contêiner persistente nomeado.
  Impacto de segurança/autorização e multi-workspace: a escrita fica no
  estado local do próprio projeto, na fronteira de workspace já validada do
  `decompose` (registry configurado), com dependências somente dentro do
  mesmo workspace; nenhuma autoridade, grant, credencial, rede ou provider
  foi criada.

### Registro da Frente 57 (reserva local persistida de orçamento do roteador — GUB-014)

- Branch: `feat/gub-014-route-budget-reservation`; worktree:
  `.Codex/worktrees/sprint-gub014-route-reservation`, a partir de
  `origin/main` `5a6b604` (merge da PR #87, Frente 56).
- Definição/decisões de entrada (registradas antes de escrever código, as
  mesmas fixadas na definição da frente): (1) validação completa antes de
  qualquer escrita — opções fechadas, perfil catalogado, envelope lido pelo
  caminho validado em modo somente leitura e resolução pura
  `resolved_unverified` são pré-condições; sem `--task` nada se reserva
  (nunca inferir) e resolução `blocked`/`unresolved` (L3/L4 por quota
  desconhecida, orçamento inválido, perfil sem candidates) falha fechada
  sem registro, sem evento e sem criar o diretório de reservas; (2)
  semântica honesta — o registro guarda somente metadados (perfil,
  capability, workspace/`task_id`, risco, teto declarado
  custo/moeda/segundos/chamadas, `cost_verification: unverified`,
  `quota_state: unverified`, `declared_ceiling_is_not_official_quota:
  true`); teto declarado não é quota oficial, fatura nem garantia de preço
  e nenhuma referência opaca de candidate é persistida (somente
  `candidate_count`); (3) idempotência auditável — o ID é o SHA-256
  determinístico de `gubern.route-reservation.v1|<task_id>|<perfil>`,
  publicar é exclusivo (temporário `0600` + hard link, nunca sobrescreve),
  repetir a mesma reserva devolve o registro existente sem duplicar
  arquivo nem evento, e divergência de fingerprint canônico para a mesma
  chave falha fechada; a leitura recalcula o fingerprint dos campos
  persistidos, detectando adulteração manual; (4) nenhuma liberação ou
  consumo nesta fatia — sem release, expiração, baixa por uso, fallback
  executado ou dispatch; reservar não autoriza executar.
- Entrega: módulo novo `src/route-budget-reservation.ts` (projeção pura
  `buildRouteBudgetReservation` fail-closed sobre a resolução já validada,
  `routeBudgetReservationFingerprint`/`routeBudgetReservationId`
  determinísticos, validação estrita de leitura com recomputação do
  fingerprint, store privado `route-reservations/` `0700`/`0600` no padrão
  de `local-records`/gate checks com publicação exclusiva por link) e
  comando `gubern route reserve <perfil> --task <task-id> [--output json]`
  em `src/cli.ts` (verbo explícito distinto do `route resolve` somente
  leitura intacto; persiste o registro e o evento metadata-only
  `route.budget_reserved` com chave
  `route-reservation:<reservation_id>` via `recordLocalEvent`; texto ou
  JSON com `reservation_created`/`reservation_replayed`; ajuda da CLI).
  Testes novos em `test/route-budget-reservation.test.ts` (6 puros/store:
  metadados honestos sem candidate refs, recusa de
  blocked/unresolved/sem-tarefa/sem-teto, fingerprint/ID estável e
  divergente por campo, store privado com replay idempotente e recusa de
  divergência, adulteração detectada na leitura, listagem vazia sem estado)
  e integração em `test/cli.test.ts` (inválidos/bloqueados falham antes de
  qualquer escrita sem criar `route-reservations/`; reserva válida persiste
  um único registro `0600` com o evento conferido no ledger; replay
  idêntico sem novo arquivo/evento; divergência por teto alterado falha
  fechada; `route resolve` segue somente leitura). Registro completo em
  `docs/29` (seção “Reserva local persistida do teto declarado”) e
  ponteiros em `docs/11` (GUB-014), `docs/25`, `README.md` e ajuda da CLI.
  Nenhum contrato em `contracts/`, schema, catálogo, scheduler, perfil,
  sandbox ou autoridade foi alterado; `scripts/validate-blueprint.sh`
  ficou intacto (nenhum arquivo novo exigiu listagem e a suíte de blueprint
  verde o confirma).
- Validação: baseline registrada na definição da frente; testes focados
  `route-budget-reservation` + `route-resolution` verdes (13/13) e
  `route reserve`/`route resolve` na CLI verdes (2/2); `npm run check`
  verde com **333 testes (331 pass, 0 fail, 2 skips registrados de probe)**,
  typecheck e build incluídos; `bash ./scripts/validate-blueprint.sh`
  verde e `git diff --check` verde, sem `package-lock.json` versionado.
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta apenas do handoff, do estado git/PRs, do claim da
  Trilha B (idle, nenhum `claimed_path` vigente) e dos arquivos-alvo
  (`src/route-resolution.ts`, `src/local-records.ts`, `src/gate-registry.ts`,
  `src/task-scheduler.ts`, `src/cli.ts`, testes correspondentes, `docs/29`,
  `docs/11`, `docs/25`, `README.md`); nenhum subagente pago e nenhum
  segredo lido ou delegado. Hot files somente neste fechamento, com
  fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-014 permanece `[x]` como catálogo/resolução
  local, agora com a reserva persistida do teto **declarado**; quota
  oficial, preços, teto efetivo, seleção de provider/modelo concreto,
  fallback executado, release/expiração/baixa da reserva e dispatch seguem
  fora de escopo e não foram simulados. Como na materialização da Frente
  56, não há transação ACID entre o arquivo da reserva e o Event Ledger:
  uma falha de I/O entre os dois pode deixar o registro sem o evento
  correspondente (ou o aviso de `recordLocalEvent`), sempre inspecionável
  por `ledger gaps`/`alerts`. **PENDENTE DE APROVAÇÃO HUMANA (preservados,
  não aprovados nem executados pela Trilha A):** integração CLI/vault do
  GUB-013, GUB-012 e GUB-008 (fatia 1 e redesenho já integrados pela Trilha
  B com aprovações próprias; classe B segue bloqueada), GUB-016 e a
  promoção do `gubern.runtime.v2` a obrigatório; fase 2 P1–P10 e Portão P8
  foram executados pela Trilha B com aprovações exatas próprias
  (`docs/45`/`46`), somente no contêiner persistente nomeado. Impacto de
  segurança/autorização e multi-workspace: a escrita fica no estado local
  do próprio projeto (`route-reservations/` privado), vinculada a um
  envelope do próprio workspace já validado; nenhuma autoridade, grant,
  credencial, rede ou provider foi criada e nenhum acesso cross-workspace
  foi aberto.

### Registro da Frente 58 (revisão/edição validada de plano draft — GUB-004)

- Branch: `feat/gub-004-plan-revise`; worktree:
  `.Codex/worktrees/feat-gub-004-plan-revise`, a partir de `origin/main`
  `33ba7f4` (merge da PR #89, Frente 57).
- Definição/decisões: sessão autônoma de sprint (Trilha A, operador
  ausente) executando exatamente a "Próxima workstream exata" deixada
  pela Frente 57. Decisões de entrada fixadas antes do código e registradas
  em `docs/20` (nova seção de revisão): (1) somente `draft` é editável,
  sem transição, dispatch nem reserva — plano ausente, outro estado,
  opção fora do conjunto fechado ou revisão sem campo editável falham
  fechados sem escrita nem evento; (2) validação completa antes da
  escrita — envelope resultante por `validateTaskEnvelope` e grafo inteiro
  com o envelope revisado aplicado em memória, com dependência cancelada
  recusada como na criação; (3) escrita única atômica sob o lock por tarefa
  (`savePlanAtomically`), preservando `task_id`, `workspace_id`, `status:
  draft`, `created_at` e os campos não editados (inclusive
  `runtime_profile`, `requested_by`, `deadline` e
  `budget.max_model_calls`), com `updated_at` novo, e um único evento
  metadata-only `task.plan.revised` (somente nomes de campos alterados e
  contadores; chave de idempotência vinculada ao `updated_at`, para que
  revisões sucessivas do mesmo plano gerem eventos distintos); sem
  transação ACID entre plano e ledger; (4) nenhuma seleção de
  runtime/provider/modelo nem inferência. Semântica fixada: campos
  editáveis nomeados pelas opções de criação (`--objective`, `--risk`,
  `--accept`, `--constraint`, `--context-ref`, `--depends-on`,
  `--max-cost`, `--currency`, `--timeout`); opções simples no máximo uma
  vez; listas presentes substituem o campo inteiro e ausentes o preservam
  (esvaziar lista não é expressível por estas opções — limitação
  explícita); revisão sem alteração efetiva é recusada sem escrita.
- Entrega: projeção pura `buildRevisedTaskPlan` e persistência
  `reviseDraftTaskPlan` em `src/task-scheduler.ts` (pré-checagem de plano
  ausente sem criar estado/lock, lock exclusivo por tarefa, grafo validado
  em memória, única escrita atômica); comando distinto
  `gubern plan revise <task-id>` em `src/cli.ts` (conjunto fechado de
  opções, `--output json` = envelope persistido, ajuda atualizada; a forma
  exata de dois posicionais é o subcomando e qualquer outra forma
  começando por "revise" continua criando plano); testes puros em
  `test/task-envelope.test.ts` (cada campo editável, preservação de
  identidade/workspace/`draft`/`created_at`/`max_model_calls`, entrada
  nunca mutada, recusas por estado, campo inválido, campo não editável,
  duplicidade/autorreferência e no-op) e de integração em
  `test/cli.test.ts` (revisão válida completa persistida com evento
  conferido sem objetivo/critérios no payload, segunda revisão com segundo
  evento, `plan dag` enxergando o grafo, ciclo/dependência ausente/
  cancelada/autorreferência recusados sem escrita, estado ausente sem
  criar `.gubern`, plano não-`draft` recusado, objetivo começando por
  "revise" ainda criando plano); registro em `docs/20` e ponteiros em
  `docs/11` (GUB-004), `docs/25` (GUB-004), `README.md` e este handoff.
  Nenhum arquivo de `contracts/`, `config/` ou
  `scripts/validate-blueprint.sh` foi alterado (este último reivindicado
  pela Trilha B; nenhum documento novo foi criado); nenhum comando além de
  `plan revise`/`plan dag`/`ledger list`/`task ready`/`task cancel` de
  fixture foi executado sobre estado real do usuário.
- Validação: baseline sobre `33ba7f4` com `npm run check` verde (333
  testes: 331 pass, 2 skips registrados); pós-implementação com
  `npm run check` verde (336 testes: 335 pass, 1 skip registrado),
  typecheck incluído; `bash ./scripts/validate-blueprint.sh` verde e
  `git diff --check` limpo. O `package-lock.json` do `npm install` local
  não é versionado e foi removido sem commit, no padrão anterior.
- Orquestração: sessão autônoma sem subagentes pagos e sem reexploração
  ampla — leitura direta do handoff, estado git/PRs, claims de
  `.Codex/coord/` e somente os arquivos-alvo (`src/task-scheduler.ts`,
  `src/cli.ts`, `test/task-envelope.test.ts`, `test/cli.test.ts`,
  `docs/20`, `docs/11`, `docs/25`, `README.md`); agente principal
  implementou sequencialmente e executou os gates. Nenhum segredo foi
  lido ou delegado. A Trilha B seguiu ativa na Fatia 2 do GUB-008
  (PR #90 aberta); nenhum `claimed_path` dela foi tocado, e os arquivos
  quentes compartilhados foram reconciliados no fechamento sob rebase +
  `with-merge-lock.sh`.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos a partir de texto livre continua pendente; a
  revisão não transiciona para `ready` (a transição continua exigindo o
  fluxo existente), não reserva orçamento (a Frente 57 exige resolução
  fresca sobre o envelope revisado) e não pode esvaziar listas por CLI;
  sem transação ACID entre plano e ledger, falha ao registrar o evento
  após a escrita do plano é relatada e visível em `ledger gaps`/`alerts`.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum novo acesso
  — a revisão lê e escreve somente o arquivo do próprio plano `draft`
  dentro do estado local, com workspace imutável e dependências validadas
  na mesma fronteira de workspace (cross-workspace continua recusado);
  nenhuma autoridade, grant, credencial, rede, provider ou escrita fora
  do worktree da frente.

### Registro da Frente 59 (baixa/release local auditável da reserva — GUB-014)

- Branch: `feat/gub-014-route-release`; worktree:
  `.Codex/worktrees/sprint-gub014-route-release`, a partir de `origin/main`
  `8c5115d` (merge da PR #91, Frente 58).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição da Frente 58): (1) compatibilidade de replay da Frente 57
  inviolável — a baixa é um **registro separado** no mesmo diretório privado
  `route-reservations/` (`release-<release_id>.json`, `0600`), vinculado por
  `reservation_id`+fingerprint `gubern.route-reservation.v1`; campo aditivo
  no mesmo registro foi descartado porque mudaria o replay byte-idêntico da
  reserva antiga, e o prefixo `release-` nunca casa o padrão de ID da reserva,
  de modo que as duas listagens se ignoram mutuamente; (2) baixa explícita e
  singular — somente a reserva persistida do mesmo par tarefa+perfil, sem
  resolução fresca, sem exigir envelope atual nem presença no catálogo (o
  vínculo é o fingerprint persistido; envelope revisado/catálogo alterado não
  bloqueiam liberar o teto antigo), sem criar estado quando não há reserva e
  sem TTL/expiração nesta fatia; (3) escrita única auditável no padrão da
  reserva (temporário `0600` + hard link + fsync, um único evento
  metadata-only `route.budget_released` com chave
  `route-release:<release_id>`, `cost_verification`/`quota_state`
  `unverified`, sem candidate refs nem seleção de provider/modelo, sem ACID
  entre registro e ledger); (4) nenhuma inferência — a baixa não consome,
  transfere ou reaproveita teto de outra reserva, não altera envelopes nem a
  resolução, e o replay da reserva antiga continua byte-idêntico depois da
  baixa sem desfazê-la (nova reserva do par somente por invocação nova e
  explícita de `route reserve`).
- Entrega: seção de baixa em `src/route-budget-reservation.ts`
  (`buildRouteBudgetRelease` puro fail-closed com revalidação integral da
  reserva e recomputação do fingerprint, sem mutar a entrada;
  `routeBudgetReleaseId` = SHA-256 de
  `gubern.route-release.v1|<reservation_id>|<fingerprint>`;
  `parseStoredRelease` estrito com recomputação dos dois vínculos —
  reserva por tarefa+perfil e baixa por reserva+fingerprint;
  `listRouteBudgetReleases` e `releaseRouteBudget` com publicação exclusiva
  no mesmo diretório, recusa de reserva ausente/divergente antes de criar
  qualquer diretório e replay idempotente sem duplicar arquivo) e comando
  `gubern route release <perfil> --task <task-id> [--output json]` em
  `src/cli.ts` (opções fechadas `--config`/`--task`/`--output json`, cada uma
  no máximo uma vez; lookup somente leitura pela reserva persistida antes de
  qualquer escrita; evento `route.budget_released` somente na criação;
  texto ou JSON com `release_created`/`release_replayed`; ajuda da CLI; o
  texto de `route reserve` passa a apontar para o verbo de liberação).
  Testes novos em `test/route-budget-reservation.test.ts` (5 puros/store:
  projeção vinculada ao fingerprint sem mutar a reserva, recusas por
  adulteração/estado/timestamp, store privado com reserva byte-idêntica e
  replay mútuo intactos, recusas de ausente/divergente sem criar estado,
  adulteração de baixa detectada sem afetar a listagem de reservas) e
  integração em `test/cli.test.ts` (inválidos e baixa sem reserva em projeto
  vazio falham fechados sem criar `.gubern`; baixa válida persiste um único
  registro `0600` com o evento conferido e a reserva byte-idêntica; replay
  da baixa e da reserva antiga sem novo arquivo/evento; baixa de outra
  tarefa/perfil e reserva adulterada recusadas sem escrita). Registro
  completo em `docs/29` (seção “Baixa local auditável da reserva”) e
  ponteiros em `docs/11` (GUB-014), `docs/25`, `README.md` e ajuda da CLI.
  Nenhum contrato em `contracts/`, schema, catálogo, scheduler, perfil,
  sandbox ou autoridade foi alterado; `scripts/validate-blueprint.sh` ficou
  intacto (nenhum arquivo novo exigiu listagem).
- Validação: `npm run check` verde com **368 testes (366 pass, 0 fail,
  2 skips registrados de probe)**, typecheck e build incluídos;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado.
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff, estado git/PRs, claims de
  `.Codex/coord/` (Trilha B `idle`, PR #92 integrada; mensagens `[ABERTA]`
  da Fatia 3 marcadas `[LIDA]` e respondidas no inbox) e somente os
  arquivos-alvo (`src/route-budget-reservation.ts`, `src/cli.ts`, testes
  correspondentes, `docs/29`, `docs/11`, `docs/25`, `README.md`); nenhum
  subagente pago e nenhum segredo lido ou delegado. Hot files somente neste
  fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-014 permanece `[x]` como catálogo/resolução
  local, agora com o ciclo reserva→baixa fechado localmente; quota oficial,
  teto efetivo com preços, consumo/baixa parcial, expiração/TTL, seleção de
  provider/modelo concreto, fallback executado e dispatch seguem fora de
  escopo e não foram simulados. Como nas frentes anteriores, não há
  transação ACID entre o arquivo da baixa e o Event Ledger: falha de I/O
  entre os dois pode deixar o registro sem o evento (ou o aviso de
  `recordLocalEvent`), sempre inspecionável por `ledger gaps`/`alerts`.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: a escrita fica no
  estado local do próprio projeto (`route-reservations/` privado), vinculada
  a uma reserva já persistida do próprio workspace; nenhuma autoridade,
  grant, credencial, rede ou provider foi criada e nenhum acesso
  cross-workspace foi aberto.

### Registro da Frente 60 (relatório local agregado de custo reportado — GUB-017)

- Branch: `feat/gub-017-runtime-cost-report`; worktree:
  `.Codex/worktrees/sprint-gub017-runtime-cost-report`, a partir de
  `origin/main` `9e183af` (merge da PR #93, Frente 59).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição da Frente 59): (1) nome exato fixado `gubern runtime cost
  [--workspace <id>] [--output json]`, irmão somente leitura do `runtime
  list`; proveniência honesta única — a única fonte é o uso **reportado pelo
  worker** já persistido nas sessões validadas pelo mesmo carregador
  (`listRuntimeSessionRecords`), sem consultar preço, reexecutar sessão ou
  estimar valor; (2) rotulagem rigorosa — todo agregado monetário carrega
  `cost_verification: "unverified"`, `cost_source: "worker_reported"` e
  `official_billing: false`; totais monetários só existem dentro do mesmo
  workspace **e** da mesma moeda, `estimated_cost` sem `currency` é somente
  contado (`estimated_cost_without_currency`) e nunca somado, `currency` sem
  custo é contada à parte, e moeda sozinha não é uso (sessão só com moeda
  conta como `usage_unknown`); (3) sinais honestos por campo — tokens e
  `runtime_seconds` só somam sessões que reportaram cada campo, sempre com o
  contador de reportantes ao lado, e sessão sem nenhum campo de uso é
  `usage_unknown`, nunca custo zero; `complete` só é verdadeiro quando toda
  sessão no escopo reportou o conjunto completo de uso (tokens, custo com
  moeda e `runtime_seconds`) — qualquer ausência, total ou parcial, declara
  `complete: false` (escopo vazio é vacuamente completo); (4) somente leitura
  fail-closed — opções fechadas e workspace exato no registry validados antes
  de ler, sessão inválida falha fechado antes de qualquer saída parcial, sem
  escrita, evento, transição nem criação de estado; projeto sem estado ou
  workspace sem sessões relatam zeros com exit `0`.
- Entrega: módulo puro novo `src/runtime-cost-report.ts`
  (`buildRuntimeCostReport` sobre `RuntimeSessionRecord[]`: validação
  fail-closed de workspace/uso/moeda de todas as sessões carregadas antes da
  agregação, grupos por workspace e por moeda em ordem determinística,
  somas somente intra-moeda/intra-campo com denominadores, sem mutar a
  entrada) e comando somente leitura `gubern runtime cost` em `src/cli.ts`
  (opções fechadas `--config`/`--workspace`/`--output json`, cada uma no
  máximo uma vez; assertiva somente leitura de `state_dir` antes de ler;
  texto ou JSON com o relatório; ajuda da CLI). Testes novos em
  `test/runtime-cost-report.test.ts` (5 puros: agregação workspace/moeda com
  rotulagem, desconhecido/parcial nunca como zero, filtro exato com
  completude relativa ao escopo, vazio honesto/não-mutação/determinismo,
  inválidos fail-closed) e integração em `test/cli.test.ts` (vazio sem criar
  `.gubern` em texto e JSON, texto/JSON com duas moedas e workspace
  dialogix, filtro exato e workspace sem sessões, persistidos inalterados
  sem evento novo, inválidos/opção estranha/repetida/workspace fora do
  registry e sessão inválida persistida falham fechados sem saída parcial).
  Registro em `docs/22` e ponteiros em `docs/11` (GUB-017), `docs/25`,
  `README.md` e ajuda da CLI. Nenhum contrato em `contracts/` ou registro
  persistido novo foi criado (o relatório é projeção, não registro);
  `scripts/validate-blueprint.sh` ficou intacto (nenhum documento obrigatório
  novo e arquivo reivindicado pela Trilha B).
- Validação: baseline sobre `9e183af` com `npm run check` verde (368 testes:
  367 pass, 1 skip de probe); após a implementação, `npm run check` verde
  com **374 testes (373 pass, 0 fail, 1 skip registrado de probe)**,
  typecheck e build incluídos; testes focados do módulo + CLI verdes
  (88/88); `bash ./scripts/validate-blueprint.sh` e `git diff --check`
  verdes no worktree dedicado, sem `package-lock.json` versionado.
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff, estado git/PRs, claims de
  `.Codex/coord/` (Trilha B ativa estabilizando os probes de sandbox em
  `human-sandbox-probe-serial`; mensagem `[ABERTA]` de 03:00 marcada
  `[LIDA]` e respondida no inbox) e somente os arquivos-alvo
  (`src/runtime-cost-report.ts` novo, `src/cli.ts`, testes correspondentes,
  `docs/22`, `docs/11`, `docs/25`, `README.md`); nenhum subagente pago e
  nenhum segredo lido ou delegado. Nenhum `claimed_path` da Trilha B foi
  tocado (`package.json`, `scripts/run-tests.mjs`, `CONTRIBUTING.md`,
  `docs/43`, `scripts/validate-blueprint.sh` intactos); hot files somente
  neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-017 permanece parcial — tracing
  distribuído, produtores externos autenticados e verificação de
  preço/fatura seguem pendentes/gated, e nenhum valor deste relatório é
  billing oficial. As somas monetárias são aritmética crua dos valores
  reportados, na ordem de entrada dentro de cada grupo (sem arredondamento
  inventado por moeda). Importar automaticamente este relatório como
  consumo de uma reserva (`route consume`) **não** foi feito: é decisão de
  frente própria (Frente 61 definida abaixo). **PENDENTE DE APROVAÇÃO
  HUMANA (preservados, não aprovados nem executados pela Trilha A):** fase 2
  P1–P10 em perfil real fora do arranjo qualificado, Portão P8
  (`automatic_retry` em perfil real), GUB-013 (integração CLI/vault),
  GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum — projeção somente
  leitura sobre o próprio estado local já legível por `runtime list`, com
  workspace exigido no registry configurado quando filtrado; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita fora do worktree
  da frente.

### Registro da Frente 61 (consumo parcial local auditável da reserva — GUB-014)

- Branch: `feat/gub-014-route-consume`; worktree:
  `.Codex/worktrees/sprint-gub014-route-consume`, a partir de
  `origin/main` `2c2d58e` (merge da PR #95, Frente 60, já sobre a
  estabilização serial dos probes da PR #94).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição da Frente 60): (1) registro separado append-only por invocação
  — um `consumption-<consumption_id>.json` `0600` no mesmo diretório
  privado `route-reservations/`, vinculado por `reservation_id`+
  fingerprint `gubern.route-reservation.v1` e encadeado por
  `sequence`/`accumulated_before`/`accumulated_after`; reserva e baixa
  nunca são reescritas e as três listagens se ignoram pelos padrões de
  arquivo; repetir o mesmo valor é consumo novo (sequência seguinte),
  nunca replay; (2) teto declarado como limite local fail-closed —
  vínculo somente com a reserva persistida do mesmo par tarefa+perfil (sem
  resolução fresca, catálogo ou envelope), moeda normalizada igual à
  declarada, valor finito positivo, acumulado validado + novo valor nunca
  excede `max_estimated_cost` (exatamente no teto permitido), reserva já
  liberada recusada e reserva ausente sem criar estado; (3) escrita
  append-only auditável — ID determinístico
  `gubern.route-consumption.v1|<reservation_id>|<fingerprint>|<sequence>|<accumulated_before>|<amount>|<currency>`,
  publicação exclusiva (temporário `0600` + hard link + fsync; colisão pelo
  mesmo ID falha fechada sem escrita parcial nem retry automático),
  consumo que não continua exatamente a sequência/acumulado persistidos
  recusado como divergente, cadeia inteira relida e recalculada antes de
  qualquer novo consumo, e um único evento metadata-only
  `route.budget_consumed` (chave `route-consumption:<consumption_id>`,
  `cost_verification`/`quota_state` `unverified`, sem candidate refs);
  (4) nenhuma inferência — consumir não altera reserva/teto/envelope/baixa,
  não libera o restante (`route release` continua o verbo, permitido após
  parciais), não importa `runtime cost` nem uso de worker e não alega
  quota oficial, teto efetivo ou preço verificado.
- Entrega: funções puras/store de consumo em
  `src/route-budget-reservation.ts` (`buildRouteBudgetConsumption` com
  revalidação integral da reserva e da cadeia existente,
  `listRouteBudgetConsumptions` com recomputação de vínculos/sequência/
  acumulado/moeda, `consumeRouteBudget` com recusa de ausente/liberada/
  divergente/stale-chain e publicação exclusiva) e comando
  `gubern route consume <perfil> --task <id> --amount <n> --currency <ISO> [--output json]`
  em `src/cli.ts` (opções fechadas `--config`/`--task`/`--amount`/
  `--currency`/`--output json`, cada uma no máximo uma vez e validadas
  antes de ler; `--amount` em `ALLOWED_OPTIONS`; texto ou JSON com o
  consumo novo, `accumulated_amount`, `remaining_amount` e
  `declared_ceiling`, sempre `unverified`; ajuda da CLI). Testes novos em
  `test/route-budget-reservation.test.ts` (6 puros/store: projeção
  encadeada com normalização de moeda, recusas de valor/moeda/teto/
  timestamp/cadeia adulterada, store com dois consumos + teto exato e
  restante zero, ausente/liberada/divergente/stale-chain sem escrita,
  adulteração de consumo e de reserva detectadas sem afetar as demais
  listagens, listagem vazia sem criar estado; suíte do módulo com 17/17) e
  integração em `test/cli.test.ts` (inválidos em projeto vazio sem criar
  estado, divergente/excedente sem arquivo nem evento, texto/JSON com
  acumulado e restante, reserva byte-idêntica, eventos conferidos, baixa
  após parciais permitida e consumo pós-baixa recusado; suíte CLI com
  84/84). Registro em `docs/29` (seção nova do consumo) e ponteiros em
  `docs/11` (GUB-014), `docs/25`, `README.md` e ajuda da CLI. Nenhum
  contrato em `contracts/` foi criado (consumo é registro interno
  versionado em código, como reserva/baixa) e
  `scripts/validate-blueprint.sh` ficou intacto (nenhum documento
  obrigatório novo; arquivo quente só no fechamento sob merge lock).
- Validação: após a implementação, `npm run check` verde com **381 testes
  (341 paralelos + 40 seriais de sandbox real pelo novo
  `scripts/run-tests.mjs`, 381 pass, 0 fail, 0 skips)**, typecheck e build
  incluídos; `bash ./scripts/validate-blueprint.sh` e `git diff --check`
  verdes no worktree dedicado, sem `package-lock.json` versionado.
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 61 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em idle após a
  PR #94; mensagem `[ABERTA]` de 03:30 marcada `[LIDA]` e respondida no
  inbox, com registro de que os testes novos não sobem bwrap/prlimit
  reais) e somente os arquivos-alvo (`src/route-budget-reservation.ts`,
  `src/cli.ts`, testes correspondentes, `docs/29`, `docs/11`, `docs/25`,
  `README.md`); nenhum subagente pago e nenhum segredo lido ou delegado.
  Nenhum `claimed_path` da Trilha B foi tocado (claim-human em idle de
  qualquer forma); hot files somente neste fechamento, com fetch/rebase e
  merge/pull sob merge lock.
- Limites e riscos residuais: GUB-014 permanece parcial — quota oficial,
  teto efetivo com preços, fallback executado, seleção de provider/modelo
  e dispatch seguem pendentes/gated, e nenhum valor consumido é quota
  oficial. As somas são aritmética crua dos valores explícitos na ordem da
  cadeia (sem arredondamento inventado por moeda). Dois consumos
  concorrentes de valores distintos continuando o mesmo predecessor podem
  ambos publicar, deixando sequência duplicada que a releitura integral
  detecta e recusa nas operações seguintes (falha fechada, nunca
  silenciosa) — registrado em `docs/29`. **PENDENTE DE APROVAÇÃO HUMANA
  (preservados, não aprovados nem executados pela Trilha A):** fase 2
  P1–P10 em perfil real fora do arranjo qualificado, Portão P8
  (`automatic_retry` em perfil real), GUB-013 (integração CLI/vault),
  GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum — consumo explícito do
  operador local contra a própria reserva já persistida do mesmo
  workspace da tarefa registrada; nenhuma autoridade, grant, credencial,
  rede, provider ou escrita fora do worktree da frente foi criada.

### Registro da Frente 62 (registro local de work request via Context Bridge — GUB-015)

- Branch: `feat/gub-015-bridge-work-request`; worktree:
  `.Codex/worktrees/sprint-gub015-bridge-work-request`, a partir de
  `origin/main` `d89603d` (merge da PR #96, Frente 61).
- Definição/decisões de entrada (registradas antes do código, em `docs/33`
  seção “Work request local”, conforme a definição da Frente 61): (1)
  permissão nova e exata `project.work_request.create` (nome já listado em
  `docs/03` §6), separada das permissões de leitura, exigida antes de
  qualquer escrita/registro/evento — grants de leitura, ausentes, revogados,
  par invertido ou workspace fora do registry/desabilitado negam com a mesma
  mensagem genérica, sem criar estado; schema de acesso estendido e grants
  vazios por padrão; (2) persistência somente no estado local do consumidor
  (operador), em `bridge-work-requests/<request_id>.json` privado
  `0700`/`0600` com publicação exclusiva (temporário + hard link + fsync),
  sem resolver nem escrever a raiz do produtor — a leitura posterior pelo
  produtor sob grant exato é a Frente 63 definida abaixo; (3) conteúdo
  metadata-only limitado: par consumidor/produtor, título de 1–160
  caracteres sem espaços nas bordas nem controles, `title_length`, estado
  inicial `pending_local_review`, `dispatch_authorized: false`,
  `plan_created: false`, `created_at` e `fingerprint_sha256` recalculado na
  releitura — sem payload livre além do título, segredo, candidate ref ou
  instrução executável; (4) idempotência determinística: `request_id` =
  SHA-256 de `gubern.context-bridge-work-request.v1|<consumer>|<producer>|<title>`,
  replay do mesmo par+título devolve o registro existente sem novo arquivo
  nem evento (`request_replayed: true`), colisão divergente/adulteração
  falha fechada, e a criação grava um único evento metadata-only
  `contextbridge.work_request.created` **sem o texto do título** (limitação
  explícita: pedidos distintos com o mesmo título exato colidem nesta
  fatia); (5) nenhuma inferência — abrir o pedido não concede grant, não
  publica artefato novo, não cria plano/tarefa, não reserva orçamento e não
  despacha. Sem transação ACID entre registro e ledger, como nas frentes
  anteriores.
- Entrega: módulo novo `src/context-bridge-work-request.ts` (projeção pura
  `buildContextBridgeWorkRequest`/`validateContextBridgeWorkRequestTitle`
  fail-closed, `contextBridgeWorkRequestId`/`...Fingerprint` determinísticos,
  `parseStoredRecord` estrito com recomputação de vínculo e fingerprint,
  store privado com publicação exclusiva e replay);
  `authorizeContextBridgeWorkRequestCreate` em
  `src/context-bridge-access.ts` e permissão nova no tipo/parser;
  contrato `contracts/context-bridge-work-request.schema.json`, exemplo
  seguro `config/bridge-work-request.example.json` (validado como projeção
  exata do construtor puro) e enum estendido em
  `contracts/context-bridge-access.schema.json`; comando
  `gubern bridge request <producer> --workspace <consumer> --title <texto> [--config] [--output json]`
  em `src/cli.ts` (opções fechadas validadas antes de ler/escrever; negação
  antes de `ensureStateInsideProject`, sem criar `.gubern` em projeto
  vazio; texto ou JSON com `request_created`/`request_replayed`; ajuda e
  `--title` no parser). Testes novos: `test/context-bridge-work-request.test.ts`
  (5 puros/store: projeção determinística igual ao exemplo versionado,
  título/par/timestamp inválidos, store privado com replay idempotente e
  segundo título, adulteração/divergência detectadas sem escrita, listagem
  vazia sem estado), exatidão da permissão em `test/context-bridge.test.ts`
  (leitura nunca autoriza create; create nunca autoriza leituras; invertido/
  revogado negam) e integração em `test/cli.test.ts` (`Context Bridge request
  opens...`: vazio sem criar estado, grants de leitura/revogado/invertido/
  fantasma negados sem registro nem evento, inválidos de título/opções antes
  de escrever, válido persiste um único `0600` no consumidor com o evento
  conferido sem o título no ledger e nada na raiz do produtor, replay sem
  novo arquivo/evento, título distinto cria segundo registro, cadeia
  verificada). Registro completo em `docs/33`, ponteiro em `docs/36` e
  ponteiros em `docs/11` (GUB-015), `docs/25`, `README.md`, ajuda da CLI,
  `scripts/validate-blueprint.sh` (arquivos obrigatórios novos) e este
  handoff. `bridge capabilities`/`metrics`/`brief` permanecem intactos.
- Validação: baseline registrada na definição da frente; testes focados
  puros/access verdes (14/14 com o novo módulo) e `Context Bridge` na CLI
  verdes (4/4); `npm run check` verde em duas execuções com **388 testes
  (348 paralelos + 40 seriais de sandbox real pelo
  `scripts/run-tests.mjs`, 388 pass, 0 fail, 0 skips)**, typecheck e build
  incluídos; `bash ./scripts/validate-blueprint.sh` verde (incluindo o
  schema novo) e `git diff --check` verde, sem `package-lock.json`
  versionado (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 62 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, nenhum
  `claimed_path` vigente; nenhuma mensagem `[ABERTA]` pendente) e somente
  os arquivos-alvo (`src/context-bridge-access.ts`, módulo novo, `src/cli.ts`,
  testes correspondentes, `contracts/`/`config/` do Bridge, `docs/33`,
  `docs/36`, `docs/11`, `docs/25`, `README.md`,
  `scripts/validate-blueprint.sh`); nenhum subagente pago e nenhum segredo
  lido ou delegado. Hot files somente neste fechamento, com fetch/rebase e
  merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial — a leitura do
  pedido pelo produtor, gateway autenticado/multiusuário, transformação em
  plano local do líder (GUB-004), comentários/status do produtor,
  expiração/TTL e produtores externos seguem pendentes/gated e nenhum foi
  simulado; o registro não é entregue nem alega entrega. Como nas frentes
  anteriores, não há transação ACID entre o arquivo do pedido e o Event
  Ledger: falha de I/O entre os dois pode deixar o registro sem o evento
  correspondente (ou o aviso), inspecionável nas consultas locais.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso novo
  além do verbo explícito — a escrita fica no estado local do próprio
  operador, vinculada ao par exato consumidor→produtor já validado no
  registry e sob o grant `approved` correspondente; nenhuma autoridade,
  grant, credencial, rede, provider ou escrita no produtor foi criada e
  nenhum acesso cross-workspace foi aberto além do registro endereçado.

### Registro da Frente 63 (leitura local do work request pelo produtor endereçado — GUB-015)

- Branch: `feat/gub-015-bridge-work-requests-read`; worktree:
  `.Codex/worktrees/sprint-gub015-bridge-work-requests-read`, a partir de
  `origin/main` `7542e83` (merge da PR #97, Frente 62).
- Definição/decisões de entrada (registradas antes do código, em `docs/33`
  seção “Leitura local pelo produtor endereçado”, conforme a definição da
  Frente 62): (1) permissão nova e exata `project.work_request.read`, separada
  de `project.work_request.create` e das permissões de leitura existentes —
  o grant de create nunca autoriza a leitura e vice-versa; enum do schema de
  acesso estendido, grants vazios por padrão, e grant ausente/`revoked`, par
  invertido, outro par ou workspace fora do registry/desabilitado negando com
  a mesma mensagem genérica antes de ler qualquer registro; (2) isolamento por
  par exato — seleção pura `selectContextBridgeWorkRequestsForPair` sobre
  `listContextBridgeWorkRequests` já existente (sem duplicar parser/store):
  somente registros cujo par persistido casa exatamente são listados, outros
  pares ficam invisíveis, e como a listagem valida todos os registros antes da
  seleção, um registro adulterado de qualquer par falha fechado antes de
  qualquer saída; (3) somente leitura sem escrita alguma — nunca cria
  `.gubern` em projeto vazio, nunca escreve registro/evento/transição e nunca
  resolve nem lê a raiz do produtor (produtor validado somente no registry);
  com grant aprovado e sem pedidos do par, zero honesto com exit `0` e sem
  criar o diretório de registros; (4) nenhum evento de auditoria da leitura
  (decisão explícita): diferente de capabilities/metrics/brief, que leem
  artefatos externos do produtor, esta listagem lê somente registros locais já
  validados e já auditados na criação — gravar um evento exigiria escrita no
  ledger e quebraria a garantia somente-leitura com persistidos byte-idênticos;
  (5) nenhuma inferência — listar não aceita, comenta, transforma em
  plano/tarefa, reserva orçamento nem despacha; o estado permanece
  `pending_local_review` e o título é exibido somente ao operador local.
- Entrega: permissão `project.work_request.read` em
  `src/context-bridge-access.ts` (`authorizeContextBridgeWorkRequestRead`) e
  no enum de `contracts/context-bridge-access.schema.json`; projeção pura
  `selectContextBridgeWorkRequestsForPair` em
  `src/context-bridge-work-request.ts` (par inválido/igual fail-closed, ordem
  determinística preservada, entrada nunca mutada); comando
  `gubern bridge requests <producer> --workspace <consumer> [--config] [--output json]`
  em `src/cli.ts` (opções fechadas validadas antes de ler, grant exato antes
  de qualquer leitura de registros, `assertStateInsideProjectReadOnly`, nenhum
  `ensureStateInsideProject`, nenhuma resolução da raiz do produtor; texto ou
  JSON `{consumer_workspace_id, producer_workspace_id, request_count, requests}`;
  ajuda e erro de uso atualizados). Testes novos: exatidão da permissão de
  leitura em `test/context-bridge.test.ts` (create nunca autoriza read e
  vice-versa; read nunca implica capabilities/metrics; invertido/`revoked`
  negam), seleção pura em `test/context-bridge-work-request.test.ts` (par exato
  listado em ordem, pares invertido/outro consumidor invisíveis, entrada não
  mutada, par inválido/igual fail-closed, vazio honesto) e integração em
  `test/cli.test.ts` (`Context Bridge requests lists...`: projeto vazio nega
  sem criar `.gubern`; create-only/`revoked`/invertido/fantasma/par igual
  negados sem saída; inválidos de opção/output/repetição/missing `--workspace`
  fail-closed; grant aprovado sem pedidos relata zero sem criar o diretório;
  texto/JSON com dois pedidos do par e o invertido invisível; persistidos
  byte-idênticos após as leituras com o produtor intocado; registro adulterado
  do par invertido falha fechado antes de qualquer saída). Registro em
  `docs/33`, ponteiro em `docs/36` e ponteiros em `docs/11` (GUB-015),
  `docs/25`, `README.md` e ajuda da CLI. Nenhum arquivo novo foi criado
  (`scripts/validate-blueprint.sh` intacto, fora dos `claimed_paths` da
  Trilha B); `bridge capabilities`/`metrics`/`brief`/`request` inalterados.
- Validação: testes focados verdes (módulos do Bridge 16/16; suíte
  `Context Bridge` da CLI 5/5); `npm run check` verde com **391 testes
  (351 paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  391 pass, 0 fail, 0 skips)**, typecheck e build incluídos;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado (removido sem commit,
  no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 63 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, nenhum
  `claimed_path` vigente; nenhuma mensagem `[ABERTA]` pendente) e somente os
  arquivos-alvo (`src/context-bridge-access.ts`,
  `src/context-bridge-work-request.ts`, `src/cli.ts`, testes correspondentes,
  `contracts/context-bridge-access.schema.json`, `docs/33`, `docs/36`,
  `docs/11`, `docs/25`, `README.md`); nenhum subagente pago e nenhum segredo
  lido ou delegado. Nenhum `claimed_path` da Trilha B foi tocado; hot files
  somente neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial — aceitação/rejeição/
  comentários do produtor, transformação do pedido em plano local do líder
  (GUB-004), gateway autenticado/multiusuário, expiração/TTL e produtores
  externos seguem pendentes/gated e nenhum foi simulado; a listagem não marca
  leitura no sentido de negócio e o pedido permanece `pending_local_review`.
  A ausência de evento de leitura é a decisão registrada no item (4): quem
  precisa auditar a abertura já tem `contextbridge.work_request.created`.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso novo além
  do verbo explícito — a leitura fica no estado local do próprio operador,
  filtrada pelo par exato já validado no registry e sob o grant `approved`
  correspondente; nenhuma autoridade, grant, credencial, rede, provider ou
  escrita no produtor foi criada e nenhum acesso cross-workspace foi aberto
  além do registro endereçado.

### Registro da Frente 64 (análise de risco estruturada de plano persistido — GUB-004)

- Branch: `feat/gub-004-plan-risk`; worktree:
  `.Codex/worktrees/sprint-gub004-plan-risk`, a partir de
  `origin/main` `412d400` (merge da PR #98, Frente 63).
- Definição/decisões de entrada (registradas antes do código, em `docs/20`
  seção “Análise de risco estruturada de plano persistido (`plan risk`,
  Frente 64)”, conforme a definição da Frente 63): (1) somente leitura
  fail-closed — nunca cria `.gubern` em projeto vazio, nunca transiciona,
  despacha ou reserva; Task ID validado antes de ler e plano ausente falha
  fechado sem artefato (precedente `plan show`); (2) fonte e determinismo —
  achados somente de campos do envelope validado e do grafo validado
  (`risk_level` frente ao teto declarado `budget.max_estimated_cost`,
  `deadline` frente ao instante de referência, `dependencies`/estados pela
  semântica `blocked_by`, presença de `runtime_profile`), sem peso, limiar,
  probabilidade ou score inventado, com relógio injetável no núcleo puro;
  limiar fixado: `deadline` estritamente anterior à referência está vencido,
  igual à referência ainda não venceu; (3) conjunto fechado de achados com
  severidade local explícita — `dependency_not_completed` (`blocking`, uma
  por dependência não `completed`, na ordem declarada),
  `high_risk_zero_budget_ceiling` (`blocking`, L3/L4 com teto declarado zero
  ou ausente), `high_risk_without_runtime_profile` (`warning`, L3/L4 sem
  perfil ou vazio após trim) e `deadline_overdue` (`warning`; sempre como
  projeção `{task_id, findings, counts}`, nunca autorização, score ou
  alegação de quota/custo — teto declarado `unverified`,
  `dispatch_authorized: false`); (4) grafo/envelope inválido falha fechado
  antes de qualquer saída, inclusive dependência fora do workspace ou
  ausente; (5) nenhuma inferência — diagnosticar não transiciona para
  `ready`, não cria plano, não reserva (`route reserve` continua o verbo
  próprio) e não seleciona runtime/provider/modelo.
- Entrega: projeção pura `buildTaskPlanRisk(plans, taskId, reference)` em
  `src/task-scheduler.ts` (valida Task ID e instante; revalida o grafo via
  `buildTaskPlanDag`, inclusive fora do alvo; ordem fixa dependências →
  teto → perfil → deadline; entrada nunca mutada nem reordenada); comando
  `gubern plan risk <task-id> [--config] [--output json]` em `src/cli.ts`
  (opções fechadas validadas antes de ler, Task ID validado antes de
  `loadProject`, `assertStateInsideProjectReadOnly` + `listTaskPlans` sem
  escrita, relógio atual da CLI projetado como `reference_at`; texto lista
  severidade/código/mensagem por achado; ajuda e erro de uso atualizados);
  roteamento exato de dois posicionais `risk <task-id>` (demais formas
  seguem criando plano). Testes novos: puros em
  `test/task-envelope.test.ts` (plano limpo com lista vazia, determinismo e
  não-mutação; cada achado isolado com severidade e campos, dependência
  `completed`/`failed`, teto positivo em L3 e zero em L2 sem achado, perfil
  presente/branco/ausente, deadline vencido/igual/futuro/nulo; combinação
  com contadores `by_code`; fail-closed para identidade, instante, alvo
  ausente/desconhecido, duplicidade, dependência ausente/cross-workspace,
  ciclo e deadline inválido) e CLI em `test/cli.test.ts`
  (`plan risk diagnoses...`: projeto vazio nega ausente/inválido sem criar
  `.gubern`; plano limpo relata zero honesto; filho L4 com dependência
  draft, teto zero e sem perfil reporta os três achados em texto e JSON;
  deadline passado vira `deadline_overdue` e futuro o remove; opção
  desconhecida/`--output` inválido/repetido e plano ausente com estado
  falham fechados; persistidos byte-idênticos após as leituras; envelope
  adulterado falha fechado). Registro em `docs/20` (seção nova, comandos e
  critérios), ponteiros em `docs/11` (GUB-004), `docs/25`, `README.md` e
  ajuda da CLI. Nenhum arquivo novo foi criado
  (`scripts/validate-blueprint.sh` intacto, fora dos `claimed_paths` da
  Trilha B); `plan dag`/`task ready`/`plan revise` inalterados.
- Validação: testes focados verdes (arquivo puro de envelope 16/16; CLI
  `plan risk` 1/1); `npm run check` verde com **396 testes (356 paralelos +
  40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 396 pass,
  0 fail, 0 skips)**, typecheck e build incluídos;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado (removido sem
  commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 64 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, nenhum
  `claimed_path` vigente; nenhuma mensagem `[ABERTA]` pendente) e somente
  os arquivos-alvo (`src/task-scheduler.ts`, `src/cli.ts`, testes
  correspondentes, `docs/20`, `docs/11`, `docs/25`, `README.md`); nenhum
  subagente pago ou fallback `opencode-go/*` e nenhum segredo lido ou
  delegado. Nenhum `claimed_path` da Trilha B foi tocado; hot files
  somente neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-004 permanece parcial — decomposição
  automática de objetivos a partir de texto livre, scores probabilísticos
  de risco e qualquer transição/reserva/dispatch a partir do diagnóstico
  seguem pendentes/gated e nenhum foi simulado; a projeção é estrutural e
  não suprime achados por estado do próprio plano. **PENDENTE DE APROVAÇÃO
  HUMANA (preservados, não aprovados nem executados pela Trilha A):**
  fase 2 P1–P10 em perfil real fora do arranjo qualificado, Portão P8
  (`automatic_retry` em perfil real), GUB-013 (integração CLI/vault),
  GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum — o
  diagnóstico lê somente planos já validados no estado local do próprio
  operador; dependência cross-workspace continua falhando fechado; nenhuma
  autoridade, grant, credencial, rede, provider ou escrita foi criada e
  nenhum acesso cross-workspace foi aberto.

### Registro da Frente 65 (decisão local do produtor sobre work request — GUB-015)

- Branch: `feat/gub-015-bridge-request-review`; worktree:
  `.Codex/worktrees/sprint-gub015-bridge-request-review`, a partir de
  `origin/main` `c675a35` (merge da PR #99, Frente 64).
- Definição/decisões de entrada (registradas antes do código, em `docs/33`
  seção “Decisão local do produtor sobre o pedido (`bridge request-review`,
  Frente 65)”, conforme a definição da Frente 64): (1) permissão nova e
  exata `project.work_request.review`, separada de create/read e das
  leituras de capabilities/métricas — nenhuma implica outra; enum de
  `contracts/context-bridge-access.schema.json` estendido, grants vazios
  por padrão e autorização exigida **antes** de ler ou decidir, com a mesma
  mensagem genérica para grant ausente/`revoked`, par invertido, outro par
  ou workspace fora do registry/desabilitado; (2) registro append-only
  separado em `bridge-work-request-reviews/<request_id>.json` privado
  (`0700`/`0600`, temporário + hard link + fsync), vinculado por
  `request_id` e `request_fingerprint_sha256` recalculado do pedido do par
  exato, com `decision`, `decided_at`, `dispatch_authorized: false` e
  `plan_created: false` — o pedido original nunca é reescrito e permanece
  `pending_local_review` byte-idêntico; (3) alvo validado na listagem do
  par exato (todos os registros validados antes da seleção): id
  desconhecido, de outro par ou do par invertido e qualquer registro
  adulterado falham fechados antes de qualquer escrita; (4) singularidade:
  só a primeira decisão persiste, repetir a mesma decisão é replay sem
  novo arquivo/evento e decisão divergente falha fechado preservando os
  originais; (5) um único evento metadata-only
  `contextbridge.work_request.reviewed` na primeira decisão, sem o título
  e sem promessa de transação ACID registro↔ledger; (6) nenhuma
  inferência — aceitar/rejeitar não cria plano/tarefa, não reserva, não
  despacha, não concede grant e não resolve nem escreve a raiz do produtor.
  Forma fixada contra a CLI vigente: `gubern bridge request-review
  <producer> --workspace <consumer> --request <id> --decision
  accepted|rejected [--config] [--output json]`, com `--request`/`--decision`
  acrescidos ao conjunto global de opções da CLI.
- Entrega: permissão, enum e `authorizeContextBridgeWorkRequestReview` em
  `src/context-bridge-access.ts` + contrato de acesso; construtor,
  validador, fingerprint, store singular e `reviewContextBridgeWorkRequest`
  (reusa listagem/seleção por par existentes) em
  `src/context-bridge-work-request.ts`, com diretório privado irmão via
  helper compartilhado sem alterar o comportamento de
  `bridge-work-requests/`; comando `bridge request-review` em `src/cli.ts`
  (opções fechadas validadas antes de ler, autorização antes de decidir,
  JSON com `review_created`/`review_replayed`, roteamento exato e ajuda).
  Testes novos: exatidão da permissão em `test/context-bridge.test.ts`
  (create/read/capabilities/metrics nunca implicam review e vice-versa);
  puros/de store em `test/context-bridge-work-request.test.ts`
  (vínculo por fingerprint, persistência privada separada com o original
  byte-idêntico, replay idempotente, divergente fail-closed, alvo ausente/
  de outro par/invertido e pedido ou decisão adulterados fail-closed antes
  de escrever, vazio sem criar estado); CLI em `test/cli.test.ts`
  (create-only/read-only/`revoked`/invertido/fantasma negados, inválidos e
  repetidos fechados, aceite e rejeição persistidos, replay JSON, divergente
  preservando registro/evento, adulterado fechando antes de escrever, evento
  único sem o título). Registro em `docs/33` (seção nova e limites),
  ponteiros em `docs/36`, `docs/11` (GUB-015), `docs/25`, `README.md` e ajuda
  da CLI. Nenhum arquivo novo obrigatório foi criado
  (`scripts/validate-blueprint.sh` intacto, fora dos `claimed_paths` da
  Trilha B); `bridge request`/`bridge requests` inalterados.
- Validação: testes focados verdes (context-bridge + work-request 22/22;
  CLI `request-review` 1/1); `npm run check` verde com **403 testes (363
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 403
  pass, 0 fail, 0 skips)**, typecheck e build incluídos;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado (removido sem
  commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 65 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, nenhum
  `claimed_path` vigente; nenhuma mensagem `[ABERTA]` pendente) e somente
  os arquivos-alvo (`src/context-bridge-access.ts`,
  `src/context-bridge-work-request.ts`, `src/cli.ts`, contrato de acesso,
  testes correspondentes, `docs/33`/`36`/`11`/`25`, `README.md`); nenhum
  subagente pago ou fallback `opencode-go/*` e nenhum segredo lido ou
  delegado. Nenhum `claimed_path` da Trilha B foi tocado; hot files
  somente neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial — transformar o
  pedido aceito em plano local do líder segue pendente (Frente 66 abaixo);
  comentários em texto livre, expiração/TTL, gateway autenticado/
  multiusuário e produtores externos seguem fora; a decisão não muda o
  estado do pedido (`pending_local_review` persistido) nem autoriza
  trabalho. **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e
  GUB-016. Impacto de segurança/autorização e multi-workspace: a única
  autoridade nova é a permissão exata acima, negando por padrão e sem
  implicar nenhuma outra; decisão e pedido moram somente no estado local
  do consumidor, com produtor validado apenas no registry — nenhum acesso
  cross-workspace, grant, credencial, rede, provider ou escrita em raiz de
  produtor foi criado.

### Registro da Frente 66 (transformação de pedido aceito em plano draft do líder — GUB-015/GUB-004)

- Branch: `feat/gub-015-bridge-request-plan`; worktree:
  `.Codex/worktrees/sprint-gub015-bridge-request-plan`, a partir de
  `origin/main` `24baa79` (merge da PR #100, Frente 65).
- Definição/decisões de entrada (registradas antes do código, em `docs/33`
  seção “Transformação em plano local do líder (`bridge request-plan`,
  Frente 66)”, conforme a definição da Frente 65): (1) permissão nova e
  exata `project.work_request.plan`, separada de create/read/review e das
  leituras — decidir não é planejar, nenhuma implica outra; enum de
  `contracts/context-bridge-access.schema.json` estendido, grants vazios
  por padrão e autorização exigida **antes** de ler ou escrever, com a
  mesma mensagem genérica para grant ausente/`revoked`, par invertido,
  outro par ou workspace fora do registry/desabilitado; (2) o plano nasce
  `draft` no workspace **produtor**, `objective` igual ao título delimitado
  do pedido (sem texto livre novo), sem dependências e sem
  `runtime_profile`; risco/aceite são opções explícitas obrigatórias e
  `--max-cost 0`/`--currency BRL`/`--timeout 1800` são apenas os defaults
  já existentes do criador de `gubern plan`; (3) pré-condição verificável:
  pedido e decisão das listagens persistidas (todos os registros validados
  antes da seleção), `accepted` obrigatório do par exato com
  `request_fingerprint_sha256` recalculado igual ao vínculo — rejeitado,
  sem decisão, outro par/invertido ou adulteração de qualquer par falham
  fechados antes de qualquer escrita, pedido+decisão byte-idênticos;
  (4) singularidade e vínculo: registro append-only privado e singular
  `bridge-work-request-plans/<request_id>.json` (`0700`/`0600`, temporário
  + hard link + fsync) com `request_id`, `task_id` e fingerprints do
  pedido e da decisão; plano pelo mesmo formato/persistência exclusiva de
  `gubern plan` (`saveNewTaskPlan`, revalidado) e evento
  `task.plan.created`, mais evento metadata-only único
  `contextbridge.work_request.plan_created` sem o título; repetir com as
  mesmas opções devolve plano+vínculo existentes sem novo arquivo/evento
  e opções divergentes ou fingerprint divergente falham fechados — nunca
  um segundo plano; sem transação ACID plano↔vínculo↔ledger (falha no
  meio relatada como interrupção com parcial inspecionável, no padrão de
  `plan decompose --apply`); (5) nenhuma inferência — sem `ready`/`queue`,
  transição, reserva (teto declarado continua `unverified`), seleção de
  provider/modelo ou dispatch; nenhuma escrita na raiz do produtor.
  Forma fixada: `gubern bridge request-plan <producer> --workspace
  <consumer> --request <id> --risk <L0-L4> --accept <texto> [--constraint
  <texto>] [--max-cost <n>] [--currency <ISO>] [--timeout <s>]
  [--config] [--output json]`.
- Entrega: permissão, enum e `authorizeContextBridgeWorkRequestPlan` em
  `src/context-bridge-access.ts` + contrato de acesso; construtor,
  validador, fingerprint, store singular do vínculo,
  `selectAcceptedContextBridgeWorkRequest` e
  `assertContextBridgeWorkRequestPlanLinkMatches` em
  `src/context-bridge-work-request.ts`; comando `bridge request-plan` em
  `src/cli.ts` (opções fechadas validadas antes de ler, autorização antes
  de ler/escrever, grafo de planos validado antes da escrita, plano antes
  do vínculo, JSON com `plan`+`plan_created`/`plan_replayed`, roteamento
  exato e ajuda). Testes novos: exatidão da permissão em
  `test/context-bridge.test.ts` (create/read/review/capabilities/metrics
  nunca implicam plan e vice-versa); puros/de store em
  `test/context-bridge-work-request.test.ts` (vínculo por fingerprints,
  precondição accepted/par exato/divergência, persistência privada
  singular, replay, tamper fail-closed, vazio sem criar estado); CLI em
  `test/cli.test.ts` (create/read/review-only/`revoked`/invertido/fantasma
  negados sem criar estado, inválidos fechados, pendente/rejeitado/
  desconhecido negados, aceito vira um `draft` no produtor visível em
  `plan show`/`plan dag` com pedido+decisão byte-idênticos e eventos
  únicos sem o título, replay JSON sem duplicar, divergente e adulterado
  fail-closed). Registro em `docs/33` (seção nova e limites), ponteiros em
  `docs/36`, `docs/11` (GUB-015/GUB-004), `docs/25`, `README.md` e ajuda
  da CLI. Nenhum arquivo novo obrigatório foi criado
  (`scripts/validate-blueprint.sh` intacto, fora dos `claimed_paths` da
  Trilha B); `bridge request`/`requests`/`request-review` inalterados.
- Validação: testes focados verdes (context-bridge + work-request 27/27;
  CLI `request-plan` 1/1); `npm run check` verde com **409 testes (369
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 409
  pass, 0 fail, 0 skips)**, typecheck e build incluídos;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado (removido sem
  commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 66 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B ativa na Fatia 4 do
  GUB-008 em `src/sandbox-runner.ts`; mensagem `[ABERTA]` de 03:40 marcada
  `[LIDA]` e respondida em `inbox-human.md`) e somente os arquivos-alvo;
  nenhum subagente pago ou fallback `opencode-go/*` e nenhum segredo lido
  ou delegado. Nenhum `claimed_path` da Trilha B foi tocado; hot files
  somente neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial — comentários em
  texto livre, expiração/TTL, gateway autenticado/multiusuário e
  produtores externos seguem fora; a transformação não muda o estado do
  pedido (`pending_local_review`) nem o da decisão (`accepted`) e não
  autoriza trabalho: o `draft` criado é somente revisável pelo fluxo
  existente. Replay exige as mesmas opções persistidas no plano: plano
  entretanto revisado pelo fluxo existente diverge e falha fechado.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem
  executados pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e
  GUB-016. Impacto de segurança/autorização e multi-workspace: a única
  autoridade nova é a permissão exata acima, negando por padrão e sem
  implicar nenhuma outra; plano e vínculo moram somente no estado local do
  operador, com `workspace_id` do produtor apenas no envelope — nenhum
  acesso cross-workspace novo, grant, credencial, rede, provider ou escrita
  em raiz de produtor foi criado.

### Registro da Frente 67 (projeção local somente leitura do teto efetivo da reserva — GUB-014)

- Branch: `feat/gub-014-route-budget-status`; worktree:
  `.Codex/worktrees/sprint-gub014-route-budget-status`, a partir de
  `origin/main` `01573cf` (merge da PR #102, Frente 66).
- Definição/decisões de entrada (registradas antes do código, em `docs/29`
  seção “Projeção local somente leitura do teto efetivo (`route budget`,
  Frente 67)”, conforme a definição da Frente 66): (1) somente leitura real
  — o verbo compõe somente as listagens já existentes
  (`listRouteBudgetReservations`/`listRouteBudgetReleases`/
  `listRouteBudgetConsumptions`, que validam todos os registros persistidos
  antes da seleção), nunca cria `.gubern` em projeto vazio, nunca escreve
  registro/evento/transição e nunca chama resolução fresca de
  catálogo/envelope; (2) seleção determinística por
  `routeBudgetReservationId(task, perfil)` do par exato informado — reserva
  ausente falha fechado com erro estável sem criar estado e registros de
  outro perfil/tarefa são analisados mas nunca somados ao escopo;
  (3) cadeia de consumos revalidada na projeção (sequência contígua desde 1,
  acumulados coerentes, moeda igual à declarada, vínculo
  `reservation_id`+fingerprint igual ao da reserva, teto nunca excedido) e
  nenhum consumo posterior à baixa (`consumed_at` estritamente após
  `released_at`), com no máximo uma baixa vinculada (fingerprint e ecos
  iguais à reserva): qualquer divergência falha fechado antes da saída;
  (4) projeção sempre rotulada `unverified` com
  `declared_ceiling_is_not_official_quota: true` — teto declarado, acumulado
  local, restante (= teto − acumulado) e estado derivado `reserved`,
  `partially_consumed`, `fully_consumed` ou `released` (restante do momento
  da baixa); (5) nenhuma autoridade nova — sem permissão nova, seleção de
  provider/modelo/candidate, reserva/baixa/consumo novo, importação de uso
  de worker ou dispatch. Forma fixada: `gubern route budget <perfil>
  --task <id> [--config] [--output json]` (opções fechadas validadas antes
  de ler; perfil é referência opaca do par, nunca resolvido contra preços).
- Entrega: projeção pura `buildRouteBudgetStatus` e tipo
  `RouteBudgetStatusProjection` em `src/route-budget-reservation.ts`
  (reparse estrito de reserva/baixas/consumos, reuso de
  `validateConsumptionChain`, seletor por `reservation_id`); comando
  `route budget` em `src/cli.ts` (somente leitura via
  `assertStateInsideProjectReadOnly`, nunca `ensureStateInsideProject`;
  listagens validadas antes da seleção; JSON com a projeção ou texto
  revisável; ajuda e erro de uso atualizados). Testes novos: puros em
  `test/route-budget-reservation.test.ts` (quatro estados, gap de sequência,
  quantia/moeda adulteradas, baixa duplicada/adulterada, reserva adulterada,
  consumo posterior à baixa e invisibilidade de outro par tarefa+perfil) e
  CLI em `test/cli.test.ts` (inválidos e sem reserva em projeto vazio sem
  criar estado; `reserved`/`partially_consumed`/`fully_consumed`/`released`
  com diretório e ledger byte-idênticos após cada leitura; consumo
  adulterado e consumo com timestamp posterior à baixa falham fechados sem
  saída). Registro em `docs/29` (seção nova, lista de comandos e limites),
  ponteiros em `docs/11` (GUB-014), `docs/25`, `README.md` e ajuda da CLI.
  Nenhum arquivo novo obrigatório foi criado
  (`scripts/validate-blueprint.sh` intacto).
- Validação: testes focados verdes (projeção pura e CLI `route budget`);
  `npm run check` verde com **416 testes (376 paralelos + 40 seriais de
  sandbox real pelo `scripts/run-tests.mjs`, 416 pass, 0 fail, 0 skips)** em
  reexecução final — uma rodada intermediária observou 1 falha na fase
  serial (probe de sandbox preexistente, `docs/43` §14.3), verde isolado e
  nas reexecuções completas, sem alegação além da evidência;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado (removido sem
  commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 67 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, sem
  `[ABERTA]` pendente e sem `claimed_paths`) e somente os arquivos-alvo;
  nenhum subagente pago ou fallback `opencode-go/*` e nenhum segredo lido
  ou delegado. Nenhum `claimed_path` da Trilha B foi tocado; hot files
  somente neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-014 permanece parcial como
  catálogo/resolução/reserva/baixa/consumo/projeção locais — quota oficial,
  teto efetivo com preços reais, TTL/expiração, estorno, seleção de
  provider/modelo, fallback executado e importação de uso de worker seguem
  fora. A projeção é derivada somente dos registros locais explícitos: um
  gasto real não registrado por `route consume` não aparece, e o rótulo
  `unverified` é permanente nesta fatia. **PENDENTE DE APROVAÇÃO HUMANA
  (preservados, não aprovados nem executados pela Trilha A):** fase 2
  P1–P10 em perfil real fora do arranjo qualificado, Portão P8
  (`automatic_retry` em perfil real), GUB-013 (integração CLI/vault),
  GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016. Impacto de
  segurança/autorização e multi-workspace: nenhum acesso cross-workspace
  novo, nenhuma permissão/grant/credencial/rede/provider; o comando lê
  somente o estado local já legível pelos verbos `reserve`/`release`/
  `consume` e nunca escreve fora dele.

### Registro da Frente 68 (comentário local do produtor endereçado sobre work request — GUB-015)

- Branch: `feat/gub-015-bridge-request-comment`; worktree:
  `.Codex/worktrees/sprint-gub015-bridge-request-comment`, a partir de
  `origin/main` `b867f23` (merge da PR #103, Frente 67).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição da Frente 67): (1) permissão nova e exata
  `project.work_request.comment`, separada de create/read/review/plan e das
  leituras — comentar não implica nenhuma outra; enum de
  `contracts/context-bridge-access.schema.json` estendido, grants vazios por
  padrão e autorização exigida **antes** de ler ou escrever, com a mesma
  mensagem genérica para grant ausente/`revoked`, par invertido, outro par ou
  workspace fora do registry/desabilitado; (2) pré-condição verificável:
  pedido das listagens persistidas (todos os registros validados antes da
  seleção) endereçado exatamente ao par informado — desconhecido, de outro
  par, invertido ou adulterado falha fechado antes de qualquer escrita, com
  pedido e decisão (se houver) byte-idênticos; comentário permitido com o
  pedido `pending_local_review` ou já decidido, sem nunca alterar esse estado;
  (3) texto delimitado e limitado: valor único de `--comment`, após trim de
  1 a 500 caracteres, sem caracteres de controle nem quebra de linha,
  persistido somente no campo `comment` do registro (nunca no evento);
  (4) registro append-only privado por invocação (repetir o texto é registro
  novo, nunca replay), encadeado por sequência a partir de 1 por pedido e
  vinculado por `request_id` + `request_fingerprint_sha256` recalculado
  (`bridge-work-request-comments/comment-<comment_id>.json`, `0700`/`0600`,
  temporário + hard link + fsync), mais evento metadata-only
  `contextbridge.work_request.commented` sem o texto; (5) nenhuma inferência —
  sem transição do pedido/decisão, sem plano, sem TTL/expiração, sem gateway
  autenticado e sem escrita na raiz do produtor. Forma fixada:
  `gubern bridge request-comment <producer> --workspace <consumer> --request
  <id> --comment <texto> [--config] [--output json]` (opções fechadas
  validadas antes de ler; `--comment` registrado no conjunto global de opções
  da CLI).
- Entrega: permissão e autorizador exato em `src/context-bridge-access.ts` +
  enum em `contracts/context-bridge-access.schema.json`; construtor,
  validador de texto, fingerprint/id determinísticos, store append-only
  encadeado, seletor de cadeia e `commentContextBridgeWorkRequest` (valida
  todas as listagens antes da seleção e antes de escrever) em
  `src/context-bridge-work-request.ts`; comando `bridge request-comment` em
  `src/cli.ts` (autorização antes de ler/escrever; pré-condição do pedido do
  par exato resolvida antes de qualquer escrita, sem criar estado em projeto
  vazio; JSON com o registro acrescido de `comment_created: true` ou texto
  revisável; ajuda e erro de uso atualizados). Testes novos: puros/de store
  em `test/context-bridge-work-request.test.ts` (build/vínculo/limites do
  texto, sequência 1→2 com o mesmo texto sem replay, comentário após decisão
  sem alterar pedido/decisão, alvo fora do par/desconhecido sem escrever,
  lacuna de sequência e adulteração fail-closed, sem estado sem criar nada),
  exatidão da permissão em `test/context-bridge.test.ts` (create/read/
  review/plan/read-refresh nunca implicam comentar e vice-versa) e CLI em
  `test/cli.test.ts` (sem grant/sem estado, inválidos e desconhecido sem
  escrita, primeiro comentário privado com pedido byte-idêntico e evento
  único sem texto/título, repetição como sequência 2, comentário pós-decisão,
  registro adulterado fechando a próxima escrita). Registro em `docs/33`
  (seção nova, item 5 da decisão e limites), ponteiro em `docs/36` e
  ponteiros em `docs/11` (GUB-015), `docs/25`, `README.md` e ajuda da CLI.
  Nenhum arquivo novo obrigatório foi criado
  (`scripts/validate-blueprint.sh` intacto).
- Validação: testes focados verdes (store puro, exatidão de permissão e CLI
  `request-comment`); `npm run check` verde com **423 testes (383 paralelos
  + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 423 pass, 0
  fail, 0 skips)**; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado, sem `package-lock.json`
  versionado (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 68 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, sem
  `[ABERTA]` pendente e sem `claimed_paths`) e somente os arquivos-alvo;
  nenhum subagente pago ou fallback `opencode-go/*` e nenhum segredo lido
  ou delegado. Um desvio operacional foi detectado e corrigido no início:
  as primeiras edições caíram no checkout principal por caminho relativo;
  o diff foi transferido ao worktree dedicado e o checkout principal foi
  restaurado e conferido limpo antes da implementação seguir. Nenhum
  `claimed_path` da Trilha B foi tocado; hot files somente neste fechamento,
  com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial como
  capabilities/métricas/brief/request/requests/review/plan/comment locais —
  leitura dos comentários pelo par, expiração/TTL, edição/remoção de
  comentário, notificações e gateway autenticado/multiusuário seguem fora.
  O texto do comentário é dado do operador persistido somente no registro
  privado local: quem tem acesso ao filesystem lê o arquivo diretamente,
  como nas demais fatias locais; o ledger nunca carrega o texto.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhuma permissão além da exata
  `project.work_request.comment` (vazia por padrão), nenhuma
  credencial/rede/provider; o comando escreve somente no estado local já
  existente sob o grant exato e nunca na raiz do produtor.

### Registro da Frente 69 (leitura local dos comentários do pedido pelo par exato — GUB-015)

- Branch: `feat/gub-015-bridge-request-comments`; worktree:
  `.Codex/worktrees/feat-gub-015-bridge-request-comments`, a partir de
  `origin/main` `45d42db` (merge da PR #104, Frente 68).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição deixada pela Frente 68): (1) permissão nova e exata
  `project.work_request.comment.read` como candidata fixada, separada de
  create/read/review/plan/comment — ler comentários não implica comentar nem
  ser autorizado por nenhuma delas; enum de
  `contracts/context-bridge-access.schema.json` estendido, grants vazios por
  padrão e autorização exigida **antes** de ler qualquer registro, com a mesma
  mensagem genérica para grant ausente/`revoked`, par invertido, outro par ou
  workspace fora do registry/desabilitado; (2) pré-condição verificável:
  pedido das listagens persistidas (todos os registros validados antes da
  seleção) endereçado exatamente ao par informado — pedido de outro par,
  invertido, desconhecido ou adulterado falha fechado antes de qualquer
  saída, e nenhum comentário de outro pedido/par é exposto (seleção pura por
  `request_id`+par sobre os registros já validados, no padrão de
  `bridge requests`); a cadeia de comentários do pedido é revalidada como um
  todo (sequências contíguas desde 1, par e fingerprint únicos, adulteração
  de qualquer comentário — do pedido ou de outro pedido já validado na
  listagem — falha fechado antes da saída); (3) somente leitura real: nunca
  cria `.gubern` em projeto vazio, nunca escreve registro/evento/transição,
  nunca resolve a raiz do produtor e não comenta, decide, planeja nem
  despacha; pedido existente sem comentários relata zero com exit 0;
  (4) nenhuma inferência — sem transição do pedido/decisão/comentários, sem
  plano (isso é `request-plan`, Frente 66), sem gateway autenticado.
  Forma fixada: `gubern bridge request-comments <producer> --workspace
  <consumer> --request <id> [--config] [--output json]` (opções fechadas
  validadas antes de ler; `--request` já registrado no conjunto global de
  opções da CLI).
- Entrega: permissão e autorizador exato em `src/context-bridge-access.ts` +
  enum em `contracts/context-bridge-access.schema.json`; seletor puro
  `selectContextBridgeWorkRequestCommentsForPair` em
  `src/context-bridge-work-request.ts` (pedido do par exato nas listagens já
  validadas como pré-condição; qualquer comentário com o mesmo `request_id`
  sob outro par ou com `request_fingerprint_sha256` divergente do recalculado
  do pedido persistido falha fechado em vez de ser ocultado; cadeia
  revalidada inteira via `validateCommentChain` e retornada em cópia ordenada
  por sequência, sem mutar as entradas); comando `bridge request-comments`
  em `src/cli.ts` (autorização antes de ler; as duas listagens — pedidos e
  comentários — validam todos os registros antes da seleção; somente leitura
  via `assertStateInsideProjectReadOnly`, sem resolver a raiz do produtor;
  JSON com par/`request_id`/`comment_count`/comentários ou texto revisável;
  ajuda e erro de uso atualizados). Testes novos: exatidão da permissão em
  `test/context-bridge.test.ts` (create/read/review/plan/comment nunca
  implicam ler comentários e vice-versa), puros/de store em
  `test/context-bridge-work-request.test.ts` (somente a cadeia do pedido do
  par exato em ordem sem mutar a entrada, outro pedido/par invisível, pedido
  sem comentários vazio honesto, vínculo divergente e lacuna/duplicidade
  fail-closed, composição pelas listagens persistidas com adulteração de
  outro pedido fechando a listagem) e CLI em `test/cli.test.ts` (sem
  grant/sem estado, create/read/review/plan/comment/revogado/invertido/
  fantasma negados, inválidos sem saída, pedido desconhecido fail-closed,
  leitura em texto e JSON sem escrever nada — ledger, pedido e policy
  byte-idênticos, raiz do produtor vazia —, pedido sem comentários zero com
  exit 0, adulteração de outro pedido fechando a leitura). Registro em
  `docs/33` (seção nova e limites), ponteiro em `docs/36` e ponteiros em
  `docs/11` (GUB-015), `docs/25`, `README.md` e ajuda da CLI. Nenhum arquivo
  novo obrigatório foi criado (`scripts/validate-blueprint.sh` intacto).
- Validação: testes focados verdes (permissão, seletor puro/store e CLI
  `request-comments`); `npm run check` verde com **428 testes (388 paralelos
  + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 428 pass, 0
  fail, 0 skips)**; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado, sem `package-lock.json`
  versionado (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 69 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, sem
  `[ABERTA]` pendente e sem `claimed_paths`) e somente os arquivos-alvo;
  nenhum subagente pago ou fallback `opencode-go/*` e nenhum segredo lido
  ou delegado. Nenhum `claimed_path` da Trilha B foi tocado; hot files
  somente neste fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial como
  capabilities/métricas/brief/request/requests/review/plan/comment/
  comments-read locais — leitura da decisão/plano pelo consumidor,
  expiração/TTL, edição/remoção de comentário, notificações e gateway
  autenticado/multiusuário seguem fora. O texto dos comentários é dado do
  operador somente exibido ao par exato autorizado nesta leitura local:
  quem tem acesso ao filesystem lê os arquivos diretamente, como nas demais
  fatias locais; esta leitura nunca grava evento. **PENDENTE DE APROVAÇÃO
  HUMANA (preservados, não aprovados nem executados pela Trilha A):** fase 2
  P1–P10 em perfil real fora do arranjo qualificado, Portão P8
  (`automatic_retry` em perfil real), GUB-013 (integração CLI/vault),
  GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhuma permissão além da exata
  `project.work_request.comment.read` (vazia por padrão), nenhuma
  credencial/rede/provider; o comando somente lê o estado local já
  existente sob o grant exato e nunca resolve nem escreve na raiz do
  produtor.

### Registro da Frente 70 (leitura local da decisão do pedido pelo par exato — GUB-015)

- Branch: `feat/gub-015-bridge-request-decision`; worktree:
  `.Codex/worktrees/feat-gub-015-bridge-request-decision`, a partir de
  `origin/main` `897d9e5` (merge da PR #105, Frente 69).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição deixada pela Frente 69): (1) permissão nova e exata
  `project.work_request.review.read` fixada, separada de
  create/read/review/plan/comment/comment.read — ler a decisão não implica
  decidir, comentar nem ser autorizado por nenhuma delas; enum de
  `contracts/context-bridge-access.schema.json` estendido, grants vazios por
  padrão e autorização exigida **antes** de ler qualquer registro, com a mesma
  mensagem genérica para grant ausente/`revoked`, par invertido, outro par ou
  workspace fora do registry/desabilitado; (2) pré-condição verificável:
  pedido das listagens persistidas (todos os registros validados antes da
  seleção) endereçado exatamente ao par informado e decisão desse mesmo par
  vinculada por `request_id`+fingerprint recalculado do pedido persistido —
  pedido/decisão de outro par, invertido, desconhecido, divergente ou
  adulterado falha fechado antes de qualquer saída, com seleção pura sobre os
  registros já validados no padrão de `bridge requests`/`request-comments`;
  decisão com o mesmo `request_id` sob outro par, com vínculo divergente ou
  duplicada falha fechado em vez de ser ocultada ou escolhida; `accepted` **e**
  `rejected` são decisões legíveis (esta leitura não exige `accepted`);
  (3) somente leitura real: nunca cria `.gubern` em projeto vazio, nunca
  escreve registro/evento/transição, nunca resolve a raiz do produtor e não
  decide, comenta, planeja nem despacha; pedido existente do par exato ainda
  sem decisão relata honestamente a ausência (`decision_count: 0`,
  `decision: null`) com exit 0, sem inferir estado a partir do pedido
  `pending_local_review`, que nunca é reescrito; (4) nenhuma inferência — sem
  transição do pedido/decisão, sem plano (isso é `request-plan`, Frente 66),
  sem gateway autenticado. Forma fixada:
  `gubern bridge request-decision <producer> --workspace <consumer> --request
  <id> [--config] [--output json]` (nome distinguível do verbo de escrita
  `request-review`; opções fechadas validadas antes de ler).
- Entrega: permissão e autorizador exato em `src/context-bridge-access.ts` +
  enum em `contracts/context-bridge-access.schema.json`; seletor puro
  `selectContextBridgeWorkRequestDecisionForPair` em
  `src/context-bridge-work-request.ts` (pedido do par exato nas listagens já
  validadas como pré-condição; qualquer decisão com o mesmo `request_id` sob
  outro par, com `request_fingerprint_sha256` divergente do recalculado do
  pedido persistido ou duplicada falha fechado em vez de ser ocultada/escolhida;
  sem decisão devolve `review: null` honesto; entradas nunca mutadas);
  comando `bridge request-decision` em `src/cli.ts` (autorização antes de ler;
  as duas listagens — pedidos e decisões — validam todos os registros antes da
  seleção; somente leitura via `assertStateInsideProjectReadOnly`, sem resolver
  a raiz do produtor e sem gravar evento — a decisão já foi auditada na escrita,
  Frente 65; JSON com par/`request_id`/`decision_count`/`decision` (registro ou
  `null`) ou texto revisável sem o título; ajuda e erro de uso atualizados).
  Testes novos: exatidão da permissão em `test/context-bridge.test.ts`
  (create/read/review/plan/comment/comment.read e capabilities/metrics nunca
  implicam ler a decisão e vice-versa), puros/de store em
  `test/context-bridge-work-request.test.ts` (somente a decisão do par exato,
  `accepted` e `rejected` legíveis, outro pedido/par invisível, sem decisão
  `null` honesto sem mutar a entrada, vínculo divergente/outro par/duplicidade
  fail-closed, composição pelas listagens persistidas com adulteração de outro
  pedido fechando a listagem) e CLI em `test/cli.test.ts` (sem
  grant/sem estado, create/read/review/plan/comment/comment.read/revogado/
  invertido/fantasma negados, inválidos sem saída, pedido desconhecido
  fail-closed, leitura em texto e JSON sem escrever nada — ledger, pedido,
  policy e diretório de decisões byte-idênticos, raiz do produtor vazia e
  título ausente da saída —, `rejected` legível, pedido sem decisão zero/`null`
  com exit 0, adulteração de outro pedido fechando a leitura). Registro em
  `docs/33` (seção nova e limites), ponteiro em `docs/36` e ponteiros em
  `docs/11` (GUB-015), `docs/25`, `README.md` e ajuda da CLI. Nenhum arquivo
  novo obrigatório foi criado (`scripts/validate-blueprint.sh` intacto).
- Validação: testes focados verdes (permissão, seletor puro/store e CLI
  `request-decision`); `npm run check` verde com **433 testes (393 paralelos
  + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 433 pass, 0
  fail, 0 skips)** — uma rodada intermediária falhou somente no probe E12
  preexistente de sandbox real e a repetição imediata passou em tudo;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado, sem `package-lock.json` versionado (removido sem commit,
  no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 70 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, sem
  `[ABERTA]` pendente e sem `claimed_paths`) e somente os arquivos-alvo;
  a delegação ao `explore` free falhou pelo limite da janela do Go e, sem
  fallback pago permitido neste sprint, a leitura foi refeita diretamente
  pelo agente principal, sem nenhum segredo lido ou delegado. Nenhum
  `claimed_path` da Trilha B foi tocado; hot files somente neste fechamento,
  com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial como
  capabilities/métricas/brief/request/requests/review/decision-read/plan/
  comment/comments-read locais — leitura do vínculo de plano pelo par exato,
  expiração/TTL, edição/remoção de comentário, notificações e gateway
  autenticado/multiusuário seguem fora. Os metadados da decisão (decisão,
  timestamps, fingerprints) são exibidos somente ao par exato autorizado nesta
  leitura local: quem tem acesso ao filesystem lê os arquivos diretamente,
  como nas demais fatias locais; esta leitura nunca grava evento.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhuma permissão além da exata
  `project.work_request.review.read` (vazia por padrão), nenhuma
  credencial/rede/provider; o comando somente lê o estado local já existente
  sob o grant exato e nunca resolve nem escreve na raiz do produtor.

### Registro da Frente 71 (leitura local do vínculo de plano do pedido pelo par exato — GUB-015)

- Branch: `feat/gub-015-bridge-request-plan-link`; worktree:
  `.Codex/worktrees/feat-gub-015-bridge-request-plan-link`, a partir de
  `origin/main` `dba25ea` (merge da PR #106, Frente 70).
- Definição/decisões de entrada (registradas antes do código, conforme a
  definição deixada pela Frente 70): (1) permissão nova e exata
  `project.work_request.plan.read` fixada, separada de
  create/read/review/plan/comment/comment.read/review.read — ler o vínculo
  não implica planejar, decidir, comentar nem ser autorizado por nenhuma
  delas; enum de `contracts/context-bridge-access.schema.json` estendido,
  grants vazios por padrão e autorização exigida **antes** de ler qualquer
  registro, com a mesma mensagem genérica para grant ausente/`revoked`, par
  invertido, outro par ou workspace fora do registry/desabilitado; (2)
  pré-condição verificável: pedido das listagens persistidas (todos os
  registros validados antes da seleção) endereçado exatamente ao par
  informado, com decisão desse mesmo par vinculada por
  `request_id`+fingerprint recalculado do pedido persistido (reuso de
  `selectContextBridgeWorkRequestDecisionForPair` da Frente 70) e, quando um
  vínculo está presente, decisão `accepted` rechecada por
  `assertContextBridgeWorkRequestPlanLinkMatches` — pedido/decisão/vínculo de
  outro par, invertido, desconhecido, divergente ou adulterado falha fechado
  antes de qualquer saída; pedido ainda sem decisão, rejeitado ou aceito
  ainda não transformado relata honestamente a ausência do vínculo
  (`plan_link_count: 0`, `plan_link: null`) com exit 0, sem inferir plano;
  vínculo duplicado/divergente ou presente sem decisão `accepted` falha
  fechado em vez de ser ocultado ou escolhido; (3) somente leitura real:
  nunca cria `.gubern` em projeto vazio, nunca escreve registro/evento/
  transição, nunca resolve a raiz do produtor e não planeja, decide, comenta
  nem despacha; esta leitura emite somente o registro do vínculo (ou
  `null`), nunca o envelope do plano — o `task_id` permite a leitura
  existente `plan show`; (4) nenhuma inferência — sem transição do
  pedido/decisão/vínculo, sem criar plano (isso é `request-plan`, Frente 66),
  sem gateway autenticado. Forma fixada:
  `gubern bridge request-plan-link <producer> --workspace <consumer>
  --request <id> [--config] [--output json]` (nome distinguível do verbo de
  escrita `request-plan`; opções fechadas validadas antes de ler).
- Entrega: permissão e autorizador exato em `src/context-bridge-access.ts` +
  enum em `contracts/context-bridge-access.schema.json`; seletor puro
  `selectContextBridgeWorkRequestPlanLinkForPair` em
  `src/context-bridge-work-request.ts` (reusa
  `selectContextBridgeWorkRequestDecisionForPair` para pedido↔decisão e
  `assertContextBridgeWorkRequestPlanLinkMatches` para vínculo↔pedido/decisão
  sobre as três listagens já validadas; sem vínculo devolve `plan: null`
  honesto nos três estados sem decisão/rejeitado/aceito-não-transformado;
  entradas nunca mutadas); comando `bridge request-plan-link` em
  `src/cli.ts` (autorização antes de ler; as três listagens — pedidos,
  decisões e vínculos — validam todos os registros antes da seleção; somente
  leitura via `assertStateInsideProjectReadOnly`, sem resolver a raiz do
  produtor e sem gravar evento — o vínculo já foi auditado na escrita,
  Frente 66; JSON com par/`request_id`/`plan_link_count`/`plan_link`
  (registro ou `null`) ou texto revisável sem o título; ajuda e erro de uso
  atualizados). Testes novos: exatidão da permissão em
  `test/context-bridge.test.ts` (create/read/review/plan/comment/
  comment.read/review.read e capabilities/metrics nunca implicam ler o
  vínculo e vice-versa), puros/de listagem em
  `test/context-bridge-work-request.test.ts` (somente o vínculo do par exato,
  ausência honesta sem decisão/rejeitado/aceito-não-transformado sem mutar a
  entrada, vínculo divergente/outro par/duplicado/sem decisão aceita
  fail-closed, composição pelas listagens persistidas com adulteração do
  vínculo de outro pedido fechando a leitura) e CLI em `test/cli.test.ts`
  (sem grant/sem estado, create/read/review/plan/comment/comment.read/
  review.read/revogado/invertido/fantasma negados, inválidos sem saída,
  pedido desconhecido fail-closed, leitura em texto e JSON sem escrever
  nada — ledger, pedido, vínculo, policy e diretório de vínculos
  byte-idênticos, raiz do produtor vazia, título ausente da saída e envelope
  do plano nunca emitido —, rejeitado e aceito-não-transformado relatando
  ausência com exit 0, adulteração de outro vínculo fechando a leitura).
  Registro em `docs/33` (seção nova e limites), ponteiro em `docs/36` e
  ponteiros em `docs/11` (GUB-015), `docs/25`, `README.md` e ajuda da CLI.
  Nenhum arquivo novo obrigatório foi criado
  (`scripts/validate-blueprint.sh` intacto).
- Validação: testes focados verdes (permissão, seletor puro/store e CLI
  `request-plan-link`); `npm run check` verde com **438 testes (398
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 438
  pass, 0 fail, 0 skips)**; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado, sem `package-lock.json`
  versionado (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 71 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` (Trilha B em `idle`, sem
  `[ABERTA]` pendente e sem `claimed_paths`) e somente os arquivos-alvo;
  executada diretamente pelo agente principal, sem delegar escritas,
  sem modelo pago e sem nenhum segredo lido ou delegado. Nenhum
  `claimed_path` da Trilha B foi tocado; hot files somente neste fechamento,
  com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial como
  capabilities/métricas/brief/request/requests/review/decision-read/plan/
  comment/comments-read/plan-link-read locais — expiração/TTL, edição/remoção
  de comentário, notificações e gateway autenticado/multiusuário seguem fora.
  Os metadados do vínculo (task_id, timestamps, fingerprints) são exibidos
  somente ao par exato autorizado nesta leitura local: quem tem acesso ao
  filesystem lê os arquivos diretamente, como nas demais fatias locais; esta
  leitura nunca grava evento e nunca emite o envelope do plano.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo qualificado,
  Portão P8 (`automatic_retry` em perfil real), GUB-013 (integração
  CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhuma permissão além da exata
  `project.work_request.plan.read` (vazia por padrão), nenhuma
  credencial/rede/provider; o comando somente lê o estado local já existente
  sob o grant exato e nunca resolve nem escreve na raiz do produtor.

### Registro da Frente 72 (caos/recuperação offline das listagens do Context Bridge — GUB-015/GUB-017, Camada 2 item f)

- Branch: `feat/gub-015-bridge-chaos-recovery`; worktree:
  `.Codex/worktrees/feat-gub-015-bridge-chaos-recovery`, a partir de `origin/main`
  (`2adbb3f`, Frente 71/PR #107). Nenhum `claimed_path` da Trilha B (`claim-human` em
  `idle`, sem `[ABERTA]` pendente) foi tocado; `scripts/validate-blueprint.sh` intacto.
- Entrega: suíte nova `test/context-bridge-chaos.test.ts` (32 testes) sobre os quatro
  diretórios privados persistidos (pedidos, decisões, vínculos de plano e comentários) e os
  seletores puros, sem comando, permissão ou capacidade novos. Cada vetor corrompido prova o
  fechamento honesto das leituras existentes (`bridge requests`/`request-comments`/
  `request-decision`/`request-plan-link`): exit não-zero, `stdout` vazio, estado local
  (ledger, registros e policy) byte-idêntico ao anterior à leitura, nenhum registro de outro
  par/pedido na saída; restaurados os bytes, o caminho íntegro volta a responder com exit 0.
  Matriz: JSON truncado/vazio/não-objeto, fingerprint adulterado, campo obrigatório removido,
  campo extra, título adulterado sem recalcular o vínculo, nomes de arquivo trocados entre
  pedidos, symlink no lugar do registro, permissões amplas de arquivo/diretório, hardlink para
  o mesmo inode, lacuna na cadeia de comentários, adulteração de registro de outro pedido/par
  (a listagem inteira fecha antes da saída), comentário cruzado pedido↔fingerprint, decisão
  divergente ou sob o par invertido, vínculo de pedido rejeitado e vínculo com fingerprint de
  outra decisão; arquivo temporário residual (`.tmp`) e arquivo fora do esquema `<id>.json`
  nunca são expostos como registro válido. Nos seletores puros: decisão/vínculo/comentário
  singular duplicado e vínculo cruzado pedido↔decisão↔plano↔comentário falham fechados.
- Único fail-open encontrado e corrigido: `selectAcceptedContextBridgeWorkRequest` escolhia a
  primeira decisão do par exato (`find`), ignorando silenciosamente segunda decisão divergente
  ou duplicada do mesmo pedido e decisão do mesmo pedido sob outro par. Correção mínima no
  mesmo módulo espelhando o seletor da Frente 70: qualquer decisão com o `request_id` sob outro
  par, com fingerprint divergente ou duplicada falha fechado como divergente antes da seleção;
  ausência/rejeição seguem com a mensagem `sem decisão aceita` existente. Nenhum outro vetor
  falhou aberto; `src/cli.ts` não foi alterado.
- Validação: testes focados verdes (caos + `context-bridge-work-request` +
  `context-bridge`, 77/77); `npm run check` verde com **471 testes (431 paralelos + 40 seriais
  de sandbox real pelo `scripts/run-tests.mjs`, 471 pass, 0 fail, 0 skips)** na rodada final
  sobre a árvore rebasada (a Frente 72 partiu de `2adbb3f` e o rebase final incorporou a
  PR #108 da Trilha B sem conflitos; antes do rebase, 470/470 na mesma árvore-predecessora) —
  uma rodada intermediária falhou 1 teste da fase serial de sandbox real
  sob carga e a rerun imediata passou completa (flake pré-existente de `docs/43` §14.3; nenhum
  caminho de sandbox foi tocado nesta frente); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do sprint — leitura direta
  do handoff (Frente 72 já exatamente definida), estado git/PRs e claims de `.Codex/coord/`
  e somente os arquivos-alvo; executada diretamente pelo agente principal, sem delegar
  escritas, sem modelo pago e sem nenhum segredo lido ou delegado. Hot files somente neste
  fechamento, com fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: GUB-015 permanece parcial como capabilities/métricas/brief/
  request/requests/review/decision-read/plan/comment/comments-read/plan-link-read locais —
  expiração/TTL, edição/remoção de comentário, notificações e gateway autenticado/multiusuário
  seguem fora. O leitor reconhece somente registros privados `<id>.json` e ignora outros nomes
  no diretório (fronteira registrada em `docs/33`): renomear um registro para nome válido do
  esquema falha na conferência nome↔id, mas um nome fora do esquema apenas deixa de ser lido,
  sem diagnóstico — endurecer esse ponto exigiria redesenhar o leitor compartilhado de registros
  locais, fora do escopo mínimo desta frente. Caos de journals/sandbox de runtime segue coberto
  pelas suítes S/E/B existentes.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados pela Trilha A):**
  fase 2 P1–P10 em perfil real fora do arranjo qualificado, Portão P8 (`automatic_retry` em
  perfil real), GUB-013 (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum acesso cross-workspace
  novo, nenhuma permissão nova (grants vazios por padrão), nenhuma credencial/rede/provider; a
  única mudança de código endurece um seletor puro já existente sem ampliar autoridade.

### Registro da Frente 73 (conformidade estrita contracts/docs/src — GUB-017, Camada 2 item g)

- Branch: `feat/gub-017-contract-conformance`; worktree:
  `.Codex/worktrees/sprint-gub017-contract-conformance`, a partir de `origin/main`
  (`e121c97`, Frente 72/PR #109), com rebase de fechamento limpo sobre a Fatia 6 da
  Trilha B (`6339961`, PR #110) sem conflitos. Nenhum `claimed_path` vigente da Trilha B
  foi tocado (Fatia 7 reivindica `workers/gubern-claude-worker/`, `src/owner-runtime-host.ts`,
  `src/owner-runtime-home.ts`, `docs/51`, `scripts/validate-blueprint.sh` e
  `scripts/run-tests.mjs`; esta frente não toca nenhum deles, e `src/cli.ts` ficou intacto).
- Inventário (decisão de entrada 1): os 17 schemas de `contracts/` foram pareados com seus
  parsers runtime em tabela fechada dentro de `test/contract-conformance.test.ts` (schema novo
  sem par falha fechado): `agent-result`↔`runtime-adapter`, `authorization-gateway`,
  `connector-grant(s)`, `connector-registry`, `context-bridge-access`, `context-bridge`
  (capabilities/metrics/publication), `context-bridge-work-request`, `egress-policy`,
  `model-routing`, `owner-runtime-profile`, `review-result`↔`review-adapter`,
  `runtime-protocol`↔`runtime-adapter`+`runtime-session`, `runtime-session`, `skill-registry` e
  `task-envelope`↔`task-scheduler`. Cruzamentos: todo `enum`/`const` string e nome de
  `property` de cada schema presente como literal no parser correspondente, `$refs` internas
  (JSON Pointer, inclusive profundas) resolvíveis, `$id` únicos, `required` ⊆ `properties`,
  sem duplicado em `enum`; os 5 exemplos JSON de `config/` conformam em chaves e `consts`.
  Padrões equivalentes a menos da flag `/i` (IDs/SHA-256) foram conferidos e não são drift.
  Única exceção documentada no teste: a property `audit_event` de `connector-grant` é rótulo
  de schema (`$ref` para def homônima); as properties do próprio def são verificadas.
- Único drift de código corrigido (mínimo): `contracts/agent-result.schema.json` deixava os
  objetos aninhados `checks.items`, `artifacts.items` e `usage` abertos a chaves extras,
  enquanto `validateAgentResult`/`validateUsage` (`src/runtime-adapter.ts`) as recusam com
  `hasOnlyKeys`; adicionado `additionalProperties: false` aos três, sem tocar `src/`.
  Drift documental corrigido: o vocabulário do `README.md` listava `gubern audit` sem
  marcá-lo como planejado (só `run`/`wave` eram marcados); a frase passou a declarar
  `run`, `wave` e `audit` como planejados/não implementados, e o teste fixa exatamente
  esse conjunto planejado. Demais comandos documentados existem no HELP/dispatch; o HELP
  cobre exatamente os 19 top-level despachados (+`help`).
- Comportamento da CLI provado por vetores somente leitura em diretório temporário: erro é
  exit 1 com `stdout` vazio e `Erro: ...` em stderr (comando desconhecido, `ledger trace` sem
  `--correlation`, `alerts` sem `--stale-after`, opção desconhecida e `ledger summary --output
  json` recusado — `summary` aceita somente `--config`/`--workspace` e o HELP não anuncia JSON
  para ele); `--help`/`--version` exit 0; `--output json` documentado retorna JSON parseável
  com marcadores (`alerts.read_only`, `ledger gaps.evidence_backfilled: false`,
  `runtime cost` `unverified`/`official_billing: false`, `plan dag`, `plan list` = `[]`).
- Limite conhecido registrado (sem correção nesta frente): a lista `required` de
  `scripts/validate-blueprint.sh` omite `agent-result`, `review-result`, `runtime-session` e
  `task-envelope`, mas o blueprint valida por glob todo `contracts/*.schema.json` (JSON) e a
  suíte nova inventaria os 17 com parsers; incluir os quatro na lista exige editar o script,
  reivindicado pela Trilha B — fica para quando o arquivo estiver livre.
- Validação pós-rebase sobre `6339961`: testes focados 10/10; `npm run check` verde com
  **486 testes (446 paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  485 pass, 0 fail, 1 skip honesto de probe serial)**; `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes, sem `package-lock.json` versionado (removido sem commit).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do sprint — leitura direta
  do handoff (Frente 73 já exatamente definida), estado git/PRs e claims de `.Codex/coord/`
  e somente os arquivos-alvo; inventário executado por scripts determinísticos locais e
  executada diretamente pelo agente principal, sem delegar escritas, sem modelo pago e sem
  nenhum segredo lido ou delegado. Hot files somente neste fechamento, com fetch/rebase e
  merge/pull sob merge lock.
- Limites e riscos residuais: conformidade estrutural e por literais/contratos observáveis —
  não substitui validador JSON Schema genérico nem prova equivalência semântica campo a campo
  além de enums/consts/propriedades; parsers podem ser mais estritos que o schema em regras
  contextuais (ex.: `review-result` exige path entre os alterados e IDs únicos), o que é
  fail-closed e não drift. GUB-017 permanece parcial (tracing distribuído e produtores
  externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados pela Trilha A):**
  fase 2 P1–P10 em perfil real fora do arranjo qualificado, Portão P8 (`automatic_retry` em
  perfil real), GUB-013 (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada) e
  GUB-016. Impacto de segurança/autorização e multi-workspace: nenhum acesso cross-workspace
  novo, nenhuma permissão/comando novo, nenhuma credencial/rede/provider; o schema ficou mais
  estrito e alinhado ao parser já existente, sem ampliar autoridade.

### Registro da Frente 74 (ergonomia/observabilidade da CLI — `--output json` em doctor e ledger summary/freshness/list, GUB-017, Camada 2 item h)

- Branch: `feat/gub-017-ledger-doctor-json`; worktree:
  `.Codex/worktrees/feat-gub-017-ledger-doctor-json`, a partir de `origin/main`
  (`ec0ed5c`, Frente 73/PR #111, já sobre a Fatia 7 da Trilha B, PR #112). Nenhum
  `claimed_path` vigente da Trilha B foi tocado (`workers/gubern-claude-worker/`,
  `src/owner-runtime-host.ts`, `src/owner-runtime-home.ts`, seus testes,
  `config/owner-runtime-profiles.example.yaml`, `docs/51`,
  `scripts/validate-blueprint.sh` e `scripts/run-tests.mjs` intactos).
- Inventário (decisão de entrada 1): `doctor` aceitava somente `--config` e só
  tinha texto; `ledger summary|freshness|list` aceitavam somente suas opções
  próprias, mas já emitiam JSON por padrão (a saída padrão é esse JSON).
  `gaps`/`trace`/`alerts`/`runtime cost`/`plan`/`route` já aceitavam
  `--output json`. Nenhum dos quatro estava fora do escopo por já aceitar JSON
  explícito — o trio aceita agora sem mudar nenhuma chave.
- Entrega mínima em `src/cli.ts`: (i) `doctor [--config] [--output json]` projeta
  os mesmos valores já computados para o texto, sem segunda leitura de estado —
  `node_version`, `configuration_valid: true`, `registry_workspaces`, `workspaces`
  (somente habilitados, com o mesmo `workspaceStatus`), `recovery` com
  `inspected`/`state_present`, `pending_counts`, `pending_total`/`pending`
  (teto de exibição de 30, o mesmo do texto), `locks_total`/`locks` (teto de 20,
  o mesmo do texto; entradas com `kind`/`name`/`task_id`/`workspace_id`/`pid`/
  `metadata` já persistidos/inspecionados) e `near_capacity`, mais
  `read_only: true`; a inspeção de recuperação foi extraída para
  `collectDoctorRecovery` e o texto padrão é impresso a partir do mesmo
  relatório, byte-idêntico (inclui o ramo `WARN` de inspeção impossível, que no
  JSON vira `inspected: false` com contadores zero honestos); (ii) o trio
  `ledger summary|freshness|list` aceita `--output json` validado e imprime
  exatamente o mesmo JSON da saída padrão — nenhuma chave nova, nenhum campo
  derivado (os testes existentes fazem `deepEqual` da saída padrão); (iii) valor
  diferente de `json` falha fechado antes de qualquer leitura/impressão
  (exit 1, `stdout` vazio, `Erro:` em stderr), no padrão da Frente 73.
- HELP/`README.md`: exemplos dos quatro comandos com `[--output json]` e
  `ledger summary`/`ledger freshness` acrescentados ao vocabulário inicial do
  README (ambos já constam do HELP; o conjunto planejado fixado na Frente 73
  permanece `audit`/`run`/`wave status`). Vetor da Frente 73 que fixava a recusa
  de JSON em `ledger summary` substituído por vetores de recusa de valor
  `yaml` nos quatro comandos e por JSON parseável dos quatro na suíte de
  conformidade.
- Validação no worktree: testes focados `cli` + `contract-conformance`
  (105/105); `npm run check` verde com **496 testes (456 paralelos + 40 seriais
  de sandbox real pelo `scripts/run-tests.mjs`, 496 pass, 0 fail, 0 skips)**;
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes, sem
  `package-lock.json` versionado (removido sem commit, no padrão anterior).
  Cobertura nova: `doctor --output json` sem estado (relatório completo,
  `.gubern` não criado) e com estado (contadores 1/1/1/1, 4 pendentes, 3 locks
  com pid/tarefas conferidos), inválidos de `doctor` sem stdout; equivalência
  byte-idêntica default×explícito e vetor `yaml` nos três comandos ledger.
- Orquestração: sessão autônoma headless da Trilha A sob as regras do sprint —
  leitura direta do handoff (Frente 74 já exatamente definida), estado git/PRs e
  claims de `.Codex/coord/` e somente os arquivos-alvo; executada diretamente
  pelo agente principal, sem delegar escritas, sem modelo pago e sem nenhum
  segredo lido ou delegado. Hot files somente neste fechamento, com fetch/rebase
  e merge/pull sob merge lock.
- Limites e riscos residuais: `doctor --output json` espelha os tetos de
  exibição do texto (30 pendentes/20 locks) com os totais ao lado — quem
  precisar da lista completa usa os históricos filtrados existentes; o trio
  ledger não ganha o marcador `read_only` para não mudar nenhuma chave da saída
  padrão (a honestidade está na projeção sem payload já existente). GUB-017
  permanece parcial (tracing distribuído e produtores externos pendentes).
  Demais comandos somente leitura ainda só têm texto — inventário e agrupamento
  são a definição da Frente 75 abaixo.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados pela Trilha A):**
  fase 2 P1–P10 em perfil real fora do arranjo qualificado, Portão P8 (`automatic_retry` em
  perfil real), GUB-013 (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada,
  Fatias 1–7 integradas pela Trilha B) e GUB-016. Impacto de segurança/autorização e
  multi-workspace: nenhum acesso cross-workspace novo, nenhum comando/permissão/escrita
  novos (grants vazios por padrão), nenhuma credencial/rede/provider; `doctor` continua
  somente leitura sem criar estado e sem executar agente/comando externo.

### Registro da Frente 75 (ergonomia/observabilidade da CLI — `--output json` agrupado nos diagnósticos read-only restantes, GUB-017, Camada 2 item h)

- Branch: `feat/gub-017-readonly-json-diagnostics`; worktree:
  `.Codex/worktrees/feat-gub-017-readonly-json-diagnostics`, a partir de `origin/main`
  (`4f91c5a`, Frente 74/PR #113). Nenhum `claimed_path` vigente da Trilha B foi tocado
  (Fatia 8 do GUB-008 reivindica `scripts/owner-runtime-task.mjs`,
  `config/owner-runtime-profiles.example.yaml`, `config/owner-runtime-home/`,
  `docs/51`, `docs/52`, `docs/53`, ADR-0039, `docs/02`,
  `scripts/validate-blueprint.sh` e `test/owner-runtime-*.test.ts`; todos intactos).
- Inventário (decisão de entrada 1): grupo (a) projeção pura — 20 comandos somente
  leitura que só tinham texto: `workspace list`, `workspace validate <id>`,
  `ledger verify`, `recovery plan`, `runner doctor`, `runner profiles`,
  `runner runs`, `gate list`, `gate checks`, `review list`, `review history`,
  `skill list`, `skill validate`, `route list`, `route validate`, `runtime list`,
  `runtime supervisor status`, `task list`, `task scheduler` e `worktree list`.
  Grupo (b) fora, com motivo: `workspace inspect` (escreve manifesto de descoberta
  e evento), `workspace context` (já emite JSON com conteúdo de arquivos e grava
  evento), `connector list|validate` (prepara estado via
  `ensureStateInsideProject`; não é somente leitura) e `bridge capabilities|metrics`
  (já emitem JSON por padrão e gravam evento no ledger; não são somente leitura).
  Já emitiam JSON por padrão sem aceitar a flag explícita — `plan list`, `plan show`,
  `task show`, `report show`, `review show` e `runtime status` — e saem do escopo
  pelo critério registrado (flag explícita seria cosmética); já aceitavam
  `--output json` e não mudaram: `doctor`, trio `ledger` da Frente 74 e demais
  comandos com JSON documentado (`alerts`, `ledger gaps|trace|summary|freshness|list`,
  `plan dag|decompose|revise|risk`, `route resolve|reserve|release|consume|budget`,
  `bridge brief|request*`, `runtime cost`, `integration evaluate`).
- Entrega mínima em `src/cli.ts`: helper `jsonOutputOption` (valor diferente de
  `json` falha fechado antes de qualquer saída) e `parseHistoryFilters` aceitando
  `--output`; cada comando do grupo (a) projeta os mesmos valores já computados
  para o texto (sem segunda leitura de estado): coleções com as chaves dos campos
  exibidos no texto (`read_only: true`, `matching` nos históricos como o total do
  texto), `workspace validate` espelha as cinco verificações, `ledger verify`
  reporta `event_count`/`head_hash` (`null` no ledger vazio), `recovery plan`
  espelha pendentes (teto de 30) e locks (teto de 20) com a guidance já calculada
  por tipo, `runner doctor` projeta `available`/`detail` do probe já executado,
  `route list` mantém candidates só como contagem (refs seguem somente no
  `route resolve`) e `runtime list` expõe o uso apenas como
  `worker_reported_usage` quando presente. Saída texto padrão byte-idêntica
  (provada pelos testes existentes e por igualdade exata nos testes novos).
- Correção mínima de honestidade read-only descoberta pelo inventário:
  `runtime supervisor status` preparava estado (`ensureStateInsideProject`) só
  para ler; passou à assertiva somente leitura, e `readSupervisorStatus`
  (`src/runtime-backoff-supervisor.ts`) devolve zeros quando o diretório de
  estado ainda não existe (era mascarado pela preparação; a docstring já
  prometia zeros para arquivo ausente). `start`/`stop`/`run` mantêm a
  preparação de estado existente.
- HELP/`README.md`: `[--output json]` nos exemplos/help dos 20 comandos e linha
  `runtime supervisor status` acrescentada ao vocabulário do README.
- Validação no worktree: `npm run check` verde com **498 testes (458 paralelos +
  40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 498 pass, 0 fail,
  0 skips)**; `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes,
  sem `package-lock.json` versionado (removido sem commit, no padrão anterior).
  Cobertura nova: dois testes da Frente 75 em `test/cli.test.ts` (vazio sem
  criar `.gubern` com deepEqual das 17 projeções + recusa de `yaml` nos 20
  comandos; populado com plano/sessões/run/gate/review/route e chaves exatas),
  dez regex de mensagem atualizadas nos testes existentes e vetores
  correspondentes em `test/contract-conformance.test.ts` (recusa de `yaml` nos
  20 comandos e JSON parseável vazio com marcadores).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do sprint —
  leitura direta do handoff (Frente 75 já exatamente definida), estado git/PRs e
  claims de `.Codex/coord/` e somente os arquivos-alvo; executada diretamente
  pelo agente principal, sem delegar escritas, sem modelo pago e sem nenhum
  segredo lido ou delegado. Hot files somente neste fechamento, com
  fetch/rebase e merge/pull sob merge lock.
- Limites e riscos residuais: os cinco comandos que já emitiam JSON por padrão
  (`plan list|show`, `task show`, `report show`, `review show`, `runtime status`)
  continuam sem aceitar `--output` explícito por decisão registrada (sem
  substituto cosmético); JSON novo espelha os tetos de exibição do texto nos
  históricos (`--limit` validado) e em `recovery plan` (30/20 com totais ao
  lado). GUB-017 permanece parcial (tracing distribuído e produtores externos
  pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados pela Trilha A):**
  fase 2 P1–P10 em perfil real fora do arranjo qualificado, Portão P8 (`automatic_retry` em
  perfil real), GUB-013 (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada,
  Fatias 1–7 integradas pela Trilha B; Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum acesso cross-workspace
  novo, nenhum comando/permissão/escrita novos (grants vazios por padrão), nenhuma
  credencial/rede/provider; cada projeção lê somente o que o texto já lia e
  `runtime supervisor status` ficou estritamente mais somente leitura.

### Registro da Frente 76 (caos offline sobre as reservas de orçamento)

- Branch: `feat/gub-014-route-budget-chaos`; worktree:
  `.Codex/worktrees/feat-gub-014-route-budget-chaos`, a partir da `main`
  integrada então vigente (`e2604dc`, Frente 75). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisão de entrada 1 cumprida antes de escrever a suíte):
  os registros persistidos vivem em `route-reservations/` sob o estado
  local — reservas (`<reservation_id>.json`), baixas (`release-<id>.json`)
  e consumos encadeados (`consumption-<id>.json`), todos privados `0600`
  em diretório `0700` e lidos por `readPrivateJsonRecords`
  (`src/local-records.ts`: padrão por tipo, tamanho, symlink, `nlink`,
  permissões e JSON cabem ou fecham a listagem inteira). Os leitores são
  `listRouteBudgetReservations/Releases/Consumptions`
  (`src/route-budget-reservation.ts`, parsers estritos com recomputação de
  `reservation_id`, fingerprint v1, `release_id` e `consumption_id` e
  aritmética da cadeia de consumos por reserva) e o comando somente leitura
  `route budget` (`src/cli.ts`, Frente 67), que compõe a projeção por
  `buildRouteBudgetStatus` revalidando ecos, moeda, teto e a proibição de
  consumo posterior à baixa. Os verbos `route reserve|release|consume`
  (escrita) não foram exercitados sobre estado adulterado: o caos prova as
  leituras existentes, como na Frente 72.
- Entrega: suíte nova determinística e offline
  `test/route-budget-chaos.test.ts` (40 testes), no padrão da Frente 72,
  semeando três pares saudáveis pelos próprios store APIs em diretório
  temporário de teste (nunca sobre `.gubern/` real): A com teto 10 e dois
  consumos parciais, B com teto 20 e um consumo (par alheio), C com consumo
  seguido de baixa explícita. Cada vetor prova o caminho íntegro, aplica a
  corrupção e exige exit não-zero, `stdout` vazio, estado byte-idêntico ao
  estado corrompido (nenhum arquivo/evento criado, nenhum registro de
  outro par vazado) e, após restaurar os bytes originais, o caminho íntegro
  de novo. Vetores: truncamento, arquivo vazio, JSON não-objeto, campo
  obrigatório removido e campo extra em reserva; teto adulterado sem
  recalcular o fingerprint; fingerprint e `reservation_id` divergentes;
  `task_id` trocado pelo de outro par; troca dos nomes de arquivo das
  reservas A/B; fingerprint adulterado na reserva de outro par fechando a
  leitura de A (as listagens validam tudo antes de selecionar); consumo
  truncado, com campo extra, com quantia adulterada sem recalcular o
  vínculo e consumo de outro par adulterado fechando a listagem inteira;
  elo removido (lacuna de sequência), consumo rival duplicando a sequência
  1, consumo vinculado ao fingerprint de outra reserva com `consumption_id`
  recalculado, workspace ecoado divergente, moeda divergente do teto com
  vínculo recalculado, cadeia coerente acima do teto declarado e troca dos
  arquivos de consumo de A/B; baixa truncada, fingerprint e
  `reservation_id` da baixa adulterados, workspace ecoado divergente na
  baixa, segunda baixa divergente para a mesma reserva e consumo com
  timestamp posterior à baixa; symlink, permissões amplas no arquivo e no
  diretório e hardlink para a mesma reserva; e, como controle, arquivos
  temporários residuais e lixo (`rascunho.json`) ignorados sem exposição
  nem escrita. **Nenhum fail-open foi demonstrado**: todos os vetores
  fecharam fail-closed nos leitores/projeção já existentes, portanto
  nenhum arquivo de `src/` foi alterado — nenhum formato persistido,
  fingerprint, semântica de replay/divergência nem seleção de
  provider/modelo mudou (decisões de entrada 3 e 4 cumpridas; quota
  oficial, preços, TTL/expiração e fallback executado seguem fora, gated
  pelo GUB-008).
- Validação no worktree: `npm run check` verde com **538 testes (498
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`, 538
  pass, 0 fail, 0 skips)** — a suíte nova entra na fase paralela porque não
  sobe `bwrap`/`prlimit` reais, logo `scripts/run-tests.mjs` não foi
  alterado; `bash ./scripts/validate-blueprint.sh` (executado, não
  editado) e `git diff --check` verdes, sem `package-lock.json` versionado
  (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 76 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário, suíte da Frente 72 como padrão e o teste de `route budget`
  da Frente 67); executada diretamente pelo agente principal, sem delegar
  escritas, sem modelo pago e sem nenhum segredo lido ou delegado. Hot
  files somente neste fechamento, com fetch/rebase e merge/pull sob merge
  lock, respeitando os `claimed_paths` da Trilha B.
- Limites e riscos residuais: uma cadeia integralmente re-forjada com
  fingerprint e vínculos recalculados de forma coerente é indistinguível
  de estado legítimo para qualquer leitor local — o modelo de ameaça desta
  suíte é adulteração/corrupção pontual detectável, não um atacante com os
  builders e a chave de derivação; timestamps iguais ao da baixa não são
  tratados como consumo posterior (semântica da Frente 67, preservada).
  GUB-014 permanece `[x]` no escopo local já entregue (quota oficial,
  preços e fallback executado pendentes, gated) e GUB-017 permanece
  parcial (tracing distribuído e produtores externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um par não expõe outro), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 77 (caos offline sobre os planos persistidos)

- Branch: `feat/gub-004-task-plan-chaos`; worktree:
  `.Codex/worktrees/feat-gub-004-task-plan-chaos`, a partir da `main`
  integrada então vigente (`6ebfbc1`, Frente 76). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisão de entrada 1 cumprida antes de escrever a suíte):
  os envelopes persistidos vivem em `plans/` sob o estado local — um
  arquivo `<task_id>.json` por plano (diretório `0700`, arquivo `0600`,
  não-symlink, ≤ 1 MiB), lidos por `listTaskPlans`
  (`src/task-scheduler.ts`: cada nome `task_*.json` vira o `task_id`
  esperado de `readPlanFile`/`validateTaskEnvelope` — identidade,
  workspace, estado, risco, orçamento, dependências e metadado de
  transição estritos — e `validateDependencyGraph` fecha grafo inteiro:
  referência ausente, dependência cross-workspace ou ciclo) e pelo leitor
  de envelope único `getTaskPlan` (só o arquivo endereçado).
  `plan list`, `task list`, `plan dag` e `task scheduler` compõem suas
  projeções (inclusive filtradas por `--workspace`/`--status`) somente
  depois da listagem inteira validada; `plan risk` já seguia o mesmo
  padrão. Os verbos de escrita (`plan`, `plan revise`, transições) não
  foram exercitados sobre estado adulterado: o caos prova as leituras
  somente leitura existentes, como nas Frentes 72 e 76.
- Entrega: suíte nova determinística e offline
  `test/task-plan-chaos.test.ts` (43 testes contando controles e
  subtestes), no padrão das Frentes 72 e 76, semeando dois pares saudáveis
  pelo próprio store API (`saveNewTaskPlan`) em diretório temporário de
  teste (nunca sobre `.gubern/` real): firmvs com raiz `draft` e filho
  `queued` dependente, e dialogix com cadeia própria alheia. Cada vetor
  prova o caminho íntegro, aplica a corrupção e exige exit não-zero,
  `stdout` vazio, estado byte-idêntico ao estado corrompido (nenhum
  arquivo/evento criado, nenhum plano do outro workspace vazado em
  `stdout`/`stderr`) e, após restaurar os bytes originais, o caminho
  íntegro de novo — para as sete leituras firmvs (`plan list`
  por workspace e por status, `task list`, `plan dag`,
  `task scheduler`, `plan show`, `task show`). Vetores: envelope truncado,
  vazio, não-objeto, acima de 1 MiB, campo obrigatório removido, campo
  extra, status/risco/objetivo/critérios/`context_refs`/`workspace_id`
  inválidos, `task_id` divergente do nome do arquivo, dependência
  duplicada/autorreferência/formato inválido, `created_at` inválido,
  orçamento com moeda/teto/tempo/campo extra/`max_model_calls` inválidos
  e `last_transition` inconsistente; dependência para tarefa inexistente
  ou removida, dependência cross-workspace, workspace da raiz adulterado
  e ciclo no outro workspace quebrando o grafo; plano do outro workspace
  com campo extra ou truncado e troca dos arquivos firmvs/dialogix
  fechando inclusive as leituras filtradas; symlink, permissões amplas no
  arquivo e no diretório, hardlink divergente, nome `task_*` inválido e
  diretório com nome de plano; e, como controle, arquivos alheios
  (`rascunho.json`, temporário, `notes.txt`) ignorados sem exposição nem
  escrita.
- Fail-open demonstrado e corrigido (decisão de entrada 3): com o grafo
  quebrado (5 vetores) ou com plano do outro workspace adulterado
  (2 vetores), as quatro listagens já fechavam fail-closed, mas
  `plan show`/`task show` — leitores do envelope único via `getTaskPlan`
  — emitiam o envelope endereçado com saída normal. Correção mínima na
  borda CLI dos dois comandos (`src/cli.ts`, caminho reivindicado no
  claim da Trilha A ao demonstrar o vetor): validar a listagem inteira
  (`listTaskPlans`: envelopes + grafo) antes de emitir o envelope
  endereçado, espelhando `plan risk`; plano ausente continua
  `Plano não encontrado: <id>.` e a saída saudável é byte-idêntica à de
  antes (provada pelo controle e pelos testes existentes de
  `cli.test.ts`). Nenhum formato de envelope, semântica de
  grafo/filtros/lifecycle nem `getTaskPlan` dos caminhos de escrita foi
  alterado; decomposição automática de texto livre segue fora.
- Validação no worktree: `npm run check` verde com **581 testes (541
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  581 pass, 0 fail, 0 skips)** — a suíte nova (43 testes) entra na fase
  paralela porque não sobe `bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `test/cli.test.ts` focado
  verde (97 testes) após a correção de borda; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado
  (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 77 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/task-scheduler.ts`/`src/cli.ts`, suítes das
  Frentes 72 e 76 como padrão); executada diretamente pelo agente
  principal, sem delegar escritas, sem modelo pago e sem nenhum segredo
  lido ou delegado. Hot files somente neste fechamento, com
  fetch/rebase e merge/pull sob merge lock, respeitando os
  `claimed_paths` da Trilha B.
- Limites e riscos residuais: uma cadeia integralmente re-forjada com
  envelope e grafo coerentes é indistinguível de estado legítimo para
  qualquer leitor local — o modelo de ameaça desta suíte é
  adulteração/corrupção pontual detectável, não um atacante com os
  builders; `plan show`/`task show` de um plano saudável agora também
  falham quando outro plano persistido está corrupto ou o grafo está
  quebrado (mesma postura já adotada por `plan risk`): prefere-se não
  emitir envelope algum a emitir um destacado de um grafo inválido.
  GUB-004 permanece `[parcial]` no escopo local já entregue
  (decomposição automática de texto livre pendente) e GUB-017 permanece
  parcial (tracing distribuído e produtores externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler um envelope não ignora mais grafo quebrado), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 78 (caos offline sobre as sessões de runtime persistidas)

- Branch: `feat/gub-005-runtime-session-chaos`; worktree:
  `.Codex/worktrees/feat-gub-005-runtime-session-chaos`, a partir da `main`
  integrada então vigente (`227ab75`, Frente 77). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os registros persistidos vivem em `runtime-sessions/` (um arquivo
  `<session_id>.json` por sessão v1–v4, diretório `0700`, arquivo `0600`,
  não-symlink, ≤ 64 KiB), lidos por `listRuntimeSessionRecords`
  (registro a registro via `sessionRecordFromUnknown`: identidade,
  workspace, fingerprint, limites, métricas/custo reportado e coerência
  terminal/interrupted estritos por versão) e pelo leitor único
  `readRuntimeSessionRecord` (só o arquivo endereçado). Os leitores
  somente leitura existentes são `runtime list` (inclusive filtrado por
  `--workspace`/`--task`/`--status`), `runtime cost`, `runtime status`,
  `ledger gaps`, `alerts` (inspeção de recuperação + listagens) e
  `doctor` (inspeção degradante). A validação de cadeia
  (`resolveRuntimeAttemptChain`) só era exercitada pelos caminhos de
  escrita (`retry`/`auto-retry`, supervisor por dispatch isolado, replay
  do adapter) — nenhum leitor somente leitura validava cadeias. Sonda
  descartável pré-correção demonstrou os dois fail-opens abaixo; os verbos
  de escrita sobre estado adulterado não foram exercitados (o caos prova
  as leituras, como nas Frentes 72/76/77).
- Entrega: suíte nova determinística e offline
  `test/runtime-session-chaos.test.ts` (43 testes contando controles e
  subtestes), no padrão das Frentes 72/76/77, semeando duas cadeias
  saudáveis pelo próprio store API (`saveRuntimeSessionRecord`) em
  diretório temporário de teste (nunca sobre `.gubern/` real): firmvs com
  base v2 `interrupted` recuperada e retry v3 `succeeded` com uso/custo
  reportado, e dialogix com base v2 `succeeded` própria. Cada vetor prova
  o caminho íntegro, aplica a corrupção e exige exit não-zero, `stdout`
  vazio, estado byte-idêntico ao estado corrompido (nenhum
  arquivo/evento criado, nenhum conteúdo da outra sessão exposto em
  `stdout`/`stderr` — o erro pode nomear o arquivo corrompido) e, após
  restaurar os bytes originais, o caminho íntegro de novo — para dez
  leitores (`runtime list` puro/por workspace/por tarefa+status,
  `runtime cost` puro/por workspace, `runtime status` da tentativa e da
  sessão alheia, `ledger gaps` puro/por workspace e `alerts`). Vetores:
  JSON truncado, vazio, não-objeto, registro acima de 64 KiB, campo
  obrigatório removido, campo extra, `session_id` divergente do nome,
  `request_sha256` fora do formato, status/workspace inválidos, limites
  fora das faixas ou com campo extra, custo/moeda/tokens reportados
  adulterados, timestamps contraditórios, terminal incompleto e
  `interrupted` com campos terminais; cadeia quebrada individualmente
  parseável (`attempt_number` saltado, `attempt_id` adulterado,
  `retry_of` para sessão alheia, fingerprint/workspace/tarefa da
  tentativa divergentes, elo anterior não-`interrupted`, tentativa
  anterior ao elo, base duplicada do mesmo dispatch e base removida
  deixando tentativa órfã); sessão do outro workspace corrompida ou com
  arquivos trocados; symlink, permissões amplas no arquivo e no
  diretório, hardlink e diretório com nome de sessão; e, como controle,
  arquivos alheios ignorados sem exposição nem escrita. `doctor` é a
  exceção deliberada: corrompida a fonte, degrada para
  `recovery.inspected: false` com exit 0 sem emitir nenhuma sessão
  (provado na suíte).
- Fail-opens demonstrados e corrigidos (decisão de entrada 3): (a) com a
  tentativa firmvs individualmente corrompida, `runtime status` da sessão
  dialogix saudável emitia normalmente — correção mínima na borda CLI de
  `runtime status` (`src/cli.ts`, caminho reivindicado no claim ao
  demonstrar o vetor): validar a listagem inteira (registros + cadeias)
  antes de emitir a sessão endereçada, espelhando `plan show` da Frente
  77; sessão ausente continua não-encontrada e a saída saudável é
  byte-idêntica (provada pelo controle). (b) Com a cadeia quebrada mas
  cada registro parseável, **todos** os leitores emitiam a linhagem
  adulterada — novo `validateRuntimeAttemptChains` em
  `src/runtime-session.ts` (reexportado pelo adapter) chamado por
  `runtime list`, `runtime cost`, `ledger gaps` e na inspeção de
  recuperação (`src/recovery-inspection.ts`): `alerts` falha fechado e
  `doctor` degrada sem emitir pendentes. O supervisor mantém seu
  isolamento por dispatch e os caminhos de escrita (`run`/`recover`/
  `retry`/`auto-retry`, replay) seguem resolvendo apenas o próprio
  dispatch; nenhum formato de sessão v1–v4, semântica de
  replay/cadeia/`blocked_by` nem lifecycle foi alterado.
- Validação no worktree: `npm run check` verde com **624 testes (584
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  624 pass, 0 fail, 0 skips)** — a suíte nova (43 testes) entra na fase
  paralela porque não sobe `bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado
  (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 78 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/runtime-session.ts`/`src/runtime-adapter.ts`/
  `src/recovery-inspection.ts`/`src/cli.ts`, suíte da Frente 77 como
  padrão); executada diretamente pelo agente principal, sem delegar
  escritas, sem modelo pago e sem nenhum segredo lido ou delegado. Hot
  files somente neste fechamento, com fetch/rebase e merge/pull sob
  merge lock, respeitando os `claimed_paths` da Trilha B.
- Limites e riscos residuais: uma cadeia integralmente re-forjada com
  registro e fingerprint coerentes é indistinguível de estado legítimo
  para qualquer leitor local — o modelo de ameaça desta suíte é
  adulteração/corrupção pontual detectável, não um atacante com os
  builders; `runtime status` de uma sessão saudável agora também falha
  quando outra sessão persistida está corrupta ou qualquer cadeia está
  quebrada (mesma postura já adotada por `plan show`/`task show`):
  prefere-se não emitir sessão alguma a emitir uma destacada de um
  conjunto inválido; os custos seguem `unverified` mesmo quando legíveis
  (a suíte não promove nenhum valor reportado a verificado). GUB-005
  permanece `[parcial]` no escopo local já entregue (reconnect/resume,
  promoção do v2 e prova por worker real seguem pendentes) e GUB-017
  permanece parcial (tracing distribuído e produtores externos
  pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler uma sessão não ignora mais cadeia quebrada), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 79 (caos offline sobre gate checks e reviews persistidos)

- Branch: `feat/gub-009-gate-review-chaos`; worktree:
  `.Codex/worktrees/feat-gub-009-gate-review-chaos`, a partir da `main`
  integrada então vigente (`a464e88`, Frente 78). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os registros persistidos vivem em `gate-checks/` (um arquivo
  `<check_id>.json` por check, lido pela listagem
  `listGateCheckRecords`) e em `reviews/` (um arquivo `<review_id>.json`
  por revisão, lido pela listagem `listReviewRecords` e pelo leitor único
  `readReviewRecord`). Os leitores somente leitura existentes são
  `gate checks` (inclusive `--workspace`/`--task`/`--status`),
  `review history` (idem), `review show`, `integration evaluate` (gate
  checks + reviews + reports mais novos por tarefa, sem escrever,
  transicionar nem autorizar — confirmado somente leitura no inventário)
  e os diagnósticos `alerts` (falha fechado) / `doctor` (degrada) via
  inspeção de recuperação. `listReviewRecords` e `validateReviewRecord`
  já eram estritos em forma/findings, mas sem vínculo com o nome do
  arquivo; `listGateCheckRecords` validava apenas poucos campos do topo e
  nenhum item. Sonda descartável pré-correção demonstrou os fail-opens
  abaixo (16/16 vetores de gate aceitos pelo loader; review com
  `review_id` divergente, `finished_at` anterior ao início, conteúdos
  trocados entre workspaces e `show` saudável com irmão truncado todos
  emitidos); os verbos de escrita sobre estado adulterado não foram
  exercitados (o caos prova as leituras, como nas Frentes 72/76/77/78).
- Entrega: suíte nova determinística e offline
  `test/gate-review-chaos.test.ts` (56 testes), no padrão das Frentes
  72/76/77/78, semeando evidência saudável pelos próprios store APIs
  (`saveGateCheckRecord`/`saveReviewRecord`) em diretório temporário de
  teste (nunca sobre `.gubern/` real): firmvs com plano `queued`,
  relatório, review `completed` com finding informativa não impeditiva e
  gate `passed` posterior (obrigatório completo, opcional falho) — o par
  endereçado — e dialogix com gate/review próprios. Cada vetor prova o
  caminho íntegro, aplica a corrupção e exige exit não-zero, `stdout`
  vazio, estado byte-idêntico ao estado corrompido (nenhum
  arquivo/evento criado, nenhum registro/sentinela do outro workspace
  exposto) e, após restaurar os bytes originais, o caminho íntegro de
  novo — para os leitores do grupo afetado (`gate checks` puro/por
  workspace/por tarefa+status, `integration evaluate`, `alerts` para
  gates; `review history` puro/por workspace/por tarefa+status, `review`
  `show` dos dois lados, `integration evaluate`, `alerts` para reviews).
  Vetores de gate: JSON truncado/vazio/não-objeto/acima de 256 KiB,
  campo obrigatório removido ou extra, `check_id` divergente do nome,
  workspace/task/status inválidos, item com status/`required`/sha
  inválidos, campo extra, `gate_id` duplicado, durações/contadores
  negativos, `exit_code` string, `signal` não-string, `passed` com
  obrigatório falho, `failed` sem obrigatório falho, obrigatório
  rebaixado a opcional num check `failed`, terminal sem itens ou sem
  `finished_at`, `finished_at` anterior ao início, `running` com
  `finished_at`, arquivos trocados entre workspaces, symlink, hardlink e
  diretório disfarçado. Vetores de review: truncado/vazio/não-objeto,
  campo removido/extra, `review_id` divergente ou fora do formato,
  workspace/sha inválidos, estado×runner inconsistente, findings em
  review não-`completed`, `finished_at` ausente ou anterior ao início,
  findings com severidade/título/campo extra/`blocking`/duplicata/
  caminho com travessia/resumo com padrão de credencial, conteúdos
  trocados, permissões amplas. Como controles: arquivos alheios com nome
  fora dos padrões são ignorados sem exposição nem escrita, e a
  adulteração semanticamente válida (workspace/task trocados para valores
  válidos, finding promovida a impeditiva) bloqueia `integration
  evaluate` sem nunca liberar (`integration_authorized: false`).
  `doctor` é a exceção deliberada: corrompida qualquer uma das fontes,
  degrada para não-inspecionado com exit 0 sem emitir nenhum registro
  (provado na suíte).
- Fail-opens demonstrados e corrigidos (decisão de entrada 3):
  (a) `listGateCheckRecords` (`src/gate-registry.ts`) aceitava qualquer
  item de gate e qualquer coerência terminal — novo
  `validateGateCheckRecord` com forma fechada do registro e de cada item
  (campos exatos, enums, sha, inteiros não negativos, `gate_id` único),
  vínculo `check_id`×arquivo e coerência que o writer sempre produz
  (`running` sem `finished_at`; terminal com `finished_at >= started_at`,
  ao menos um item, `passed` sem obrigatório falho e `failed` com algum).
  Três fixtures pré-existentes em `test/cli.test.ts` que semeavam
  `passed` sem `finished_at` e sem itens foram atualizadas para a forma
  que o writer produz (nenhum registro legítimo do writer é afetado).
  (b) Reviews: `listReviewRecords` e `readReviewRecord`
  (`src/review-adapter.ts`) não conferiam `review_id`×arquivo — conteúdo
  trocado era emitido sob o ID errado, inclusive do outro workspace —
  e `validateReviewRecord` aceitava `finished_at` anterior a
  `started_at`; ambos corrigidos no validador/leitor. (c) `review show`
  emitia a revisão endereçada mesmo com irmão corrompido — a borda CLI
  (`src/cli.ts`, caminho reivindicado no claim ao demonstrar o vetor)
  valida a listagem inteira antes de emitir, espelhando `plan show` da
  Frente 77 e `runtime status` da Frente 78; revisão ausente com
  listagem válida continua não-encontrada e a saída saudável é
  byte-idêntica. Nenhum formato de registro, semântica de bloqueio
  (`required`/`blocking`), lifecycle nem o avaliador puro de integração
  foram alterados: `gate_check_inconsistent`/`review_inconsistent`
  seguem como defesa em profundidade no núcleo puro, inalcançáveis via
  CLI para registros que o loader agora rejeita.
- Validação no worktree: `npm run check` verde com **680 testes (640
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  680 pass, 0 fail, 0 skips)** — a suíte nova (56 testes) entra na fase
  paralela porque não sobe `bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado
  (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 79 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/gate-registry.ts`/`src/review-adapter.ts`/
  `src/integration-evaluation.ts`/`src/recovery-inspection.ts`/
  `src/cli.ts`, suítes das Frentes 77/78 como padrão); executada
  diretamente pelo agente principal, sem delegar escritas, sem modelo
  pago e sem nenhum segredo lido ou delegado. Hot files somente neste
  fechamento, com fetch/rebase e merge/pull sob merge lock, respeitando
  os `claimed_paths` da Trilha B.
- Limites e riscos residuais: um registro integralmente re-forjado com
  forma e coerência válidas (inclusive relabel com workspace/task válidos
  trocados) é indistinguível de estado legítimo para qualquer leitor
  local de forma — o modelo de ameaça desta suíte é
  adulteração/corrupção pontual detectável, não um atacante com os
  builders; para relabels semanticamente válidas, a fronteira que fecha
  é a semântica: `integration evaluate` bloqueia por divergência de
  workspace/tarefa/finding impeditiva e nunca autoriza integração, como
  provado na suíte. Leitores de uma espécie (`gate checks` diante de
  review corrompida e vice-versa) não são fechados pela corrupção da
  outra espécie fora de `integration evaluate`/`alerts`/`doctor`, que
  compõem as duas — mesmo desenho das frentes anteriores por fonte.
  GUB-009/GUB-010 permanecem nos escopos locais já entregues (worker
  reviewer auditado, identidade autenticada e enforcement real de
  integração seguem pendentes) e GUB-017 permanece parcial (tracing
  distribuído e produtores externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler um registro não ignora mais registro malformado/incoerente,
  trocado ou destacado de listagem inválida), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 80 (caos offline sobre execution reports persistidos)

- Branch: `feat/gub-010-execution-report-chaos`; worktree:
  `.Codex/worktrees/feat-gub-010-execution-report-chaos`, a partir da `main`
  integrada então vigente (`daa76e1`, Frente 79). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os registros persistidos vivem em `reports/` (um arquivo
  `<report_id>.json` por relatório). O parser de forma
  `parseExecutionReport` (`src/execution-report.ts`) já era fechado
  (campos exatos, formatos, coerência contadores×lista e total×soma,
  kind/hash/tamanho por arquivo, duplicatas e travessia de path). A
  listagem `listExecutionReports` já validava a listagem inteira com
  vínculo `report_id`×arquivo via `readPrivateJsonRecords` (arquivo regular
  único, `nlink=1`, `0600`, ≤16 MiB). Os leitores somente leitura são
  `report show` (leitor único `readExecutionReport`) e `integration
  evaluate` (via listagem); `doctor`/`alerts` **não** carregam reports —
  confirmado no inventário (`recovery-inspection.ts` não tem fonte de
  reports) e provado na suíte como controle. O outro uso de
  `readExecutionReport` é o caminho de escrita `review run`, que já confere
  `report_id`×tarefa/workspace na borda CLI e não foi exercitado sobre
  estado adulterado (decisão de entrada 2). Sonda pré-correção (a suíte
  antes das correções) demonstrou os fail-opens abaixo: `report show`
  emitiu o conteúdo dialogix sob o ID firmvs após troca de conteúdos,
  emitiu relatório saudável destacado de irmão corrompido e aceitou
  `generated_at` não-canônico e path com segmento `.`; por inspeção, o
  leitor único também não conferia `nlink=1` (a listagem conferia).
- Entrega: suíte nova determinística e offline
  `test/execution-report-chaos.test.ts` (46 testes), no padrão das Frentes
  72/76/77/78/79, semeando evidência saudável pelos próprios store APIs
  (`saveExecutionReport`/`saveGateCheckRecord`/`saveReviewRecord`) em
  diretório temporário de teste (nunca sobre `.gubern/` real): firmvs com
  plano `queued`, relatório (10:00, um arquivo inventariado), review
  `completed` (10:10) e gate `passed` posterior (10:20) — o trio
  endereçado — e dialogix com plano/report próprios. Cada vetor prova o
  caminho íntegro, aplica a corrupção e exige exit não-zero, `stdout`
  vazio, estado byte-idêntico ao estado corrompido (nenhum
  arquivo/evento criado, nenhum registro/sentinela do outro workspace
  exposto) e, após restaurar os bytes originais, o caminho íntegro de
  novo — para os leitores do grupo (`report show` dos dois lados e
  `integration evaluate`). Vetores: truncado/vazio/não-objeto
  (array/string)/acima de 16 MiB, campo removido/extra, `schema_version`
  divergente, `report_id` divergente ou fora do formato, workspace/task
  fora do formato, branch vazia/acima de 200, commits fora do formato,
  `generated_at` inválido/não-canônico (sem milissegundos, só a data) ou
  numérico, contadores divergentes/negativos/string, total divergente/
  negativo, path traversal/absoluto/com segmento `.`, arquivo duplicado
  com contadores coerentes, `git_status`/`kind` inválidos, file sem sha ou
  com sha fora do formato, directory com sha, tamanho adulterado sem
  recalcular o total, item com campo extra/sem path, conteúdos trocados
  entre arquivos, symlink, permissões amplas, hardlink, diretório
  disfarçado e diretório `reports/` amplo. Como controles: `report show`
  de ID válido ausente falha fechado sem escrita; arquivos alheios com
  nome fora do padrão são ignorados sem exposição nem escrita; `doctor`/
  `alerts` seguem saudáveis com report corrompido (não carregam a espécie);
  e a adulteração semanticamente válida (workspace/task trocados para
  valores válidos, `generated_at` movido para depois do gate) bloqueia
  `integration evaluate` sem nunca liberar (`integration_authorized:
  false`).
- Fail-opens demonstrados e corrigidos (decisão de entrada 3):
  (a) `readExecutionReport` (`src/execution-report.ts`) não conferia
  `report_id`×arquivo nem `nlink=1` — conteúdo trocado era emitido sob o
  ID pedido, inclusive do outro workspace; ambos corrigidos no leitor
  (o vínculo também protege o `review run`, defesa em profundidade sobre
  a conferência já existente na borda). (b) `report show` emitia o
  relatório endereçado mesmo com irmão corrompido/trocado — a borda CLI
  (`src/cli.ts`, caminho reivindicado no claim ao demonstrar o vetor)
  valida a listagem inteira antes de emitir, espelhando `review show` da
  Frente 79, `plan show` da Frente 77 e `runtime status` da Frente 78;
  relatório ausente com listagem válida continua não-encontrado e a saída
  saudável é byte-idêntica. (c) `parseExecutionReport` aceitava
  `generated_at` em qualquer formato que `Date.parse` entendesse e path
  com segmento `.` — o writer sempre produz ISO canônico via
  `toISOString()` (cuja ordem lexical é a usada por `integration
  evaluate`) e paths do Git sem segmentos `.`; ambos passaram a ser
  exigidos no parser (nenhum registro legítimo do writer é afetado).
  Nenhum formato de registro, fingerprint
  (`executionReportFingerprint`/snapshot), lifecycle nem o avaliador puro
  de integração foram alterados.
- Validação no worktree: `npm run check` verde com **726 testes (686
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  726 pass, 0 fail, 0 skips)** — a suíte nova (46 testes) entra na fase
  paralela porque não sobe `bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado
  (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 80 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/execution-report.ts`/`src/local-records.ts`/
  `src/integration-evaluation.ts`/`src/recovery-inspection.ts`/
  `src/cli.ts`, suíte da Frente 79 como padrão); executada diretamente
  pelo agente principal, sem delegar escritas, sem modelo pago e sem
  nenhum segredo lido ou delegado. Hot files somente neste fechamento,
  com fetch/rebase e merge/pull sob merge lock, respeitando os
  `claimed_paths` da Trilha B.
- Limites e riscos residuais: um registro integralmente re-forjado com
  forma e coerência válidas (inclusive relabel com workspace/task válidos
  trocados e hash bem-formado porém errado) é indistinguível de estado
  legítimo para qualquer leitor local de forma — o modelo de ameaça desta
  suíte é adulteração/corrupção pontual detectável, não um atacante com
  os builders; o hash de arquivo não é re-verificável localmente (o
  relatório é um snapshot de worktree que pode legitimamente ter mudado),
  apenas seu formato e a coerência kind/tamanho/hash são conferidos;
  para relabels semanticamente válidas, a fronteira que fecha é a
  semântica: `integration evaluate` bloqueia por divergência de
  workspace/tarefa e por `generated_at` posterior ao gate avaliado e
  nunca autoriza integração, como provado na suíte. Leitores de outras
  espécies (`doctor`/`alerts`) não são fechados pela corrupção de reports
  porque não os carregam — desenho confirmado no inventário, mesmo padrão
  das frentes anteriores por fonte. GUB-010 permanece nos escopos locais
  já entregues (worker reviewer auditado, identidade autenticada e
  enforcement real de integração seguem pendentes) e GUB-017 permanece
  parcial (tracing distribuído e produtores externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler um registro não ignora mais registro malformado/incoerente,
  trocado, com hardlink ou destacado de listagem inválida), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 81 (caos offline sobre runner runs persistidos)

- Branch: `feat/gub-005-runner-runs-chaos`; worktree:
  `.Codex/worktrees/feat-gub-005-runner-runs-chaos`, a partir da `main`
  integrada então vigente (`4f1243a`, Frente 80). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os registros persistidos vivem em `runs/` (um arquivo
  `<run_id>.json` por execução do runner sandboxed), escritos por
  `saveRunnerRunRecord` a partir de `runner run` (`src/cli.ts`): o registro
  `running` não carrega nenhum campo de resultado e todo registro terminal
  carrega `finished_at`, `duration_ms`, `exit_code`, `signal`,
  `stdout_bytes` e `stderr_bytes`. A leitura `listRunnerRunRecords`
  (`src/sandbox-runner.ts`) já era limitada por `readPrivateJsonRecords`
  (arquivo regular único, `nlink=1`, `0600`, ≤64 KiB, vínculo
  `run_id`×arquivo) e conferia um subconjunto de campos. Os leitores
  somente leitura são `runner runs` (puro, por workspace, por
  tarefa+status e `--output json`) e, via inspeção de recuperação
  (`inspectRecoveryState`), `alerts` e `recovery plan` (falham fechados),
  além de `doctor`, que degrada para não-inspecionado sem emitir registros.
  Nenhum caminho de escrita (`runner run`) foi exercitado sobre estado
  adulterado (decisão de entrada 2). Sonda pré-correção (a suíte antes da
  correção) demonstrou os fail-opens abaixo: 24 vetores de 52 passavam —
  campo extra, timestamps não-canônicos, `running` com campos de resultado,
  terminais sem `finished_at`/resultado, `finished_at` anterior ao início e
  opcionais mal tipados/incoerentes (`exit_code` string ou ≠0 em `completed`,
  `signal` com dado, bytes negativos/string) eram emitidos como saudáveis;
  os 28 controles restantes (truncamento, vínculo, filesystem, junk, relabel,
  caminhos íntegros) já fechavam.
- Entrega: suíte nova determinística e offline
  `test/runner-runs-chaos.test.ts` (52 testes), no padrão das Frentes
  72/76/77/78/79/80, semeando evidência saudável pelos próprios store APIs
  (`saveRunnerRunRecord`/`saveNewTaskPlan`) em diretório temporário de teste
  (nunca sobre `.gubern/` real): firmvs com `running` (10:00) e dialogix com
  `completed` (09:00→09:01, resultado limpo completo) — os dois lados
  endereçados. Cada vetor prova o caminho íntegro, aplica a corrupção e
  exige, para `runner runs` puro/workspace/tarefa+status/json, `alerts` e
  `recovery plan`: exit não-zero, `stdout` vazio, estado byte-idêntico ao
  estado corrompido (nenhum arquivo/evento criado, nenhum registro do outro
  workspace exposto); `doctor` degrada (exit 0, aviso explícito de
  não-inspecionado, nenhum pendente/tarefa dos registros adulterados); após
  restaurar os bytes originais, o caminho íntegro de novo. Vetores:
  truncado/vazio/não-objeto (array/string)/acima de 64 KiB, campo
  removido/extra, `schema_version` divergente, `run_id` divergente ou fora
  do formato, workspace/task/profile fora do formato ou vazios,
  `command_sha256` e `status` inválidos, `started_at` inválido/não-canônico
  (sem milissegundos, só a data) ou numérico, `running` com cada campo de
  resultado, terminal sem cada campo de resultado, `finished_at` anterior,
  não-canônico ou inválido, `duration_ms` negativo/string/fracionário,
  `exit_code` string, `completed` com exit≠0 ou com signal, `signal`
  numérico/minúsculo, `stdout_bytes` negativo, `stderr_bytes` string,
  registro do outro workspace corrompido, conteúdos trocados entre arquivos,
  symlink, permissões amplas, hardlink, diretório disfarçado e diretório
  `runs/` amplo. Como controles: `runner runs` filtrado por tarefa ausente
  responde sem casamento sem escrita; arquivos alheios com nome fora do
  padrão são ignorados sem exposição nem escrita; e o relabel
  semanticamente válido (workspace/task trocados para valores válidos) é
  resíduo documentado — sem avaliador semântico para runner runs, os filtros
  exatos passam a seguir os campos persistidos (provado na suíte), sem
  exigir rejeição de forma além do formato.
- Fail-opens demonstrados e corrigidos (decisão de entrada 3):
  `listRunnerRunRecords` valida agora por `validateRunnerRunRecord`
  (`src/sandbox-runner.ts`, espelhando o validador de gate checks da Frente
  79 e o timestamp canônico da Frente 80): conjunto fechado de campos com
  os oito obrigatórios presentes, timestamps ISO canônicos (igualdade com
  `toISOString()`), `running` sem nenhum campo de resultado, terminais com
  todos os campos de resultado tipados (`duration_ms`/bytes inteiros ≥0,
  `exit_code` inteiro ou nulo, `signal` nulo ou nome em caixa alta),
  `finished_at >= started_at` e `completed` somente com `exit_code === 0` e
  `signal` nulo. As fixtures legadas de `completed` mínimo em
  `test/cli.test.ts` (três pontos, caminho reivindicado no claim ao
  demonstrar o vetor) foram alinhadas ao formato que o writer produz.
  Nenhum formato de registro, lifecycle, writer (`saveRunnerRunRecord`
  segue sem validar na escrita; seus chamadores internos produzem a forma
  válida e o leitor fecha) nem a execução sandboxed foram alterados.
- Validação no worktree: `npm run check` verde com **778 testes (738
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  778 pass, 0 fail, 0 skips)** — a suíte nova (52 testes) entra na fase
  paralela porque não sobe `bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 81 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/sandbox-runner.ts`/`src/local-records.ts`/
  `src/recovery-inspection.ts`/`src/operational-alerts.ts`/`src/cli.ts`,
  suíte da Frente 80 como padrão); executada diretamente pelo agente
  principal, sem delegar escritas, sem modelo pago e sem nenhum segredo
  lido ou delegado. Hot files somente neste fechamento, com fetch/rebase e
  merge/pull sob merge lock, respeitando os `claimed_paths` da Trilha B.
- Limites e riscos residuais: um registro integralmente re-forjado com
  forma e coerência válidas (inclusive relabel com workspace/task válidos
  trocados de forma coerente) é indistinguível de estado legítimo para
  qualquer leitor local de forma — o modelo de ameaça desta suíte é
  adulteração/corrupção pontual detectável, não um atacante com os builders;
  não há avaliador semântico de composição para runner runs como o
  `integration evaluate` dos reports, de modo que para relabels
  semanticamente válidas a fronteira demonstrável é apenas a dos filtros
  exatos seguindo os campos persistidos, como provado na suíte. `doctor`
  degrada em vez de falhar por desenho (diagnóstico de recuperação), e os
  provadores de snapshot de worktree que consomem `listManagedWorktrees`
  nos caminhos de escrita não são fechados por esta frente — desenho
  confirmado no inventário. GUB-005 permanece nos escopos locais já
  entregues (retry automático/portão valem somente sobre o fake contratual
  e no arranjo qualificado da Trilha B) e GUB-017 permanece parcial
  (tracing distribuído e produtores externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler a listagem não ignora mais registro com campo extra, timestamp
  não-canônico ou coerência status×resultado quebrada), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 82 (caos offline sobre metadados de worktree gerenciado)

- Branch: `feat/gub-006-worktree-metadata-chaos`; worktree:
  `.Codex/worktrees/feat-gub-006-worktree-metadata-chaos`, a partir da `main`
  integrada então vigente (`6cc426a`, Frente 81). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os registros persistidos vivem em `worktree-metadata/`
  (`<workspace_id>-<task_id>.json` por worktree gerenciado), escritos por
  `writeMetadata` a partir de `createManagedWorktree`
  (`src/worktree-manager.ts`) com exatamente oito campos (`task_id`,
  `workspace_id`, `repository_root`, `worktree_path` absoluto no caminho
  gerenciado `<state>/worktrees/<workspace>/<task>`, `branch` derivada
  `gubern/<workspace>/<task>`, `base_branch`, `base_commit` hex minúsculo
  do Git e `created_at` canônico de `toISOString()`). A leitura
  (`listManagedWorktrees`/`readMetadataFile`) já era limitada (diretório
  `0700` não-simbólico dentro do estado, arquivo regular não-simbólico,
  `0600`, ≤32 KiB, corrida dev/ino conferida, vínculo nome×conteúdo e
  `worktree_path`×caminho gerenciado esperado conferidos na listagem) e
  validava identidade, formatos, branches e revisão/data. O único leitor
  somente leitura é `worktree list` puro/por workspace/JSON; `doctor`,
  `alerts` e `recovery plan` não consomem estes metadados. Os consumidores
  de escrita (`runner run`, gate checks, geração de relatório, review,
  dispatch de runtime) não foram exercitados sobre estado adulterado
  (decisão de entrada 2), embora compartilhem o mesmo validador. Sonda
  pré-correção (a suíte antes da correção) demonstrou os fail-opens abaixo:
  7 vetores de 41 passavam — campo extra (no registro endereçado e no do
  outro workspace), `branch` válida mas divergente de workspace×tarefa,
  `base_commit` maiúsculo, `created_at` não-canônico (sem milissegundos e
  só a data, aceitos via `Date.parse`) e registro com hardlink (`nlink≠1`
  sob nome não-`.json` ignorado pela listagem) eram emitidos como
  saudáveis; os 34 controles restantes (truncamento, vínculo, filesystem,
  junk não-`.json`, relabel, caminhos íntegros) já fechavam.
- Entrega: suíte nova determinística e offline
  `test/worktree-metadata-chaos.test.ts` (41 testes), no padrão das Frentes
  72/76/77/78/79/80/81, semeando evidência saudável por escrita direta
  `0600` no formato exato do writer (`writeMetadata` não é exportado)
  em diretório temporário de teste (nunca sobre `.gubern/` real):
  firmvs com TASK_A (10:00) e dialogix com TASK_B (09:00) — os dois lados
  endereçados. Cada vetor prova o caminho íntegro, aplica a corrupção e
  exige, para `worktree list` puro/por workspace (firmvs e dialogix) e
  JSON puro/filtrado: exit não-zero, `stdout` vazio, estado byte-idêntico
  ao estado corrompido (nenhum arquivo/evento criado, nenhum registro do
  outro workspace exposto); após restaurar os bytes originais, o caminho
  íntegro de novo. Vetores: truncado/vazio/não-objeto
  (array/string)/acima de 32 KiB, campo removido (workspace/branch/
  repository_root/created_at), campo extra, workspace/task divergentes do
  nome do arquivo, workspace/task fora do formato ou numérico,
  `worktree_path` divergente/relativo/com segmento `.`,
  `repository_root` relativo/vazio, branch/base_branch inválidas, branch
  divergente da identidade, `base_commit` fora do formato/curto/
  maiúsculo, `created_at` inválido/não-canônico (sem milissegundos, só a
  data) ou numérico, registro do outro workspace truncado ou com campo
  extra, conteúdos trocados entre arquivos, symlink, permissões amplas,
  hardlink, diretório disfarçado e diretório `worktree-metadata/` amplo.
  Como controles: arquivos não-`.json` (incluindo o temporário do writer)
  são ignorados sem exposição nem escrita; registro renomeado para
  `.json.bak` deixa de ser lido sem escrita; e o relabel coerente
  (workspace/task trocados junto com nome do arquivo, `worktree_path` e
  `branch`) e o `repository_root` absoluto qualquer são resíduos
  documentados (decisão de entrada 4) — sem avaliador semântico para
  metadados de worktree, os filtros exatos passam a seguir os campos
  persistidos (provado na suíte), sem exigir rejeição de forma além do
  formato.
- Fail-opens demonstrados e corrigidos (decisão de entrada 3):
  `readMetadataFile` valida agora conjunto fechado com exatamente os oito
  campos do writer, `nlink=1` no arquivo (lstat, handle aberto e
  pós-leitura, espelhando `local-records.ts`), `created_at` canônico
  (igualdade com `toISOString()`, espelhando as Frentes 80/81),
  `base_commit` hex minúsculo (somente no leitor; o writer do Git já
  produz minúsculo) e `branch` igual à derivada `gubern/<workspace>/<task>`
  que `createManagedWorktree` sempre produz. Nenhum formato de registro,
  lifecycle nem writer foi alterado (`writeMetadata` segue produzindo a
  forma válida e o leitor fecha); `src/cli.ts` não foi tocado — a correção
  ficou no ponto mínimo do validador, que também endurece os consumidores
  de escrita que compartilham `listManagedWorktrees` sem exercitar nenhum
  deles sobre adulteração.
- Validação no worktree: `npm run check` verde com **819 testes (779
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  819 pass, 0 fail, 0 skips)** — a suíte nova (41 testes) entra na fase
  paralela porque não sobe `git`/`bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 82 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/worktree-manager.ts`/`src/cli.ts` e nas fixtures que
  semeiam metadados, suíte da Frente 81 como padrão); executada diretamente
  pelo agente principal, sem delegar escritas, sem modelo pago e sem nenhum
  segredo lido ou delegado. Hot files somente neste fechamento, com
  fetch/rebase e merge/pull sob merge lock, respeitando os `claimed_paths`
  da Trilha B.
- Limites e riscos residuais: um registro integralmente re-forjado com
  forma e coerência válidas (inclusive relabel com workspace/task/nome/
  `worktree_path`/`branch` trocados de forma coerente e `repository_root`
  absoluto qualquer) é indistinguível de estado legítimo para qualquer
  leitor local de forma — o modelo de ameaça desta suíte é
  adulteração/corrupção pontual detectável, não um atacante com os builders;
  não há avaliador semântico de composição para metadados de worktree como
  o `integration evaluate` dos reports, de modo que para relabels
  semanticamente válidas a fronteira demonstrável é apenas a dos filtros
  exatos seguindo os campos persistidos, como provado na suíte. Os
  consumidores de escrita que compartilham `listManagedWorktrees` herdam o
  validador apertado, mas não foram exercitados sobre adulteração nesta
  frente — desenho confirmado no inventário. GUB-006 permanece parcial
  (criar/remover reais e isolamento de checkout seguem os escopos locais já
  entregues) e GUB-017 permanece parcial (tracing distribuído e produtores
  externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler a listagem não ignora mais registro com campo extra, timestamp
  não-canônico, branch divergente, commit maiúsculo ou hardlink), nenhuma
  credencial/rede/provider; o caos rodou somente sobre cópias em diretório
  temporário de teste.

### Registro da Frente 83 (caos offline sobre o Event Ledger persistido)

- Branch: `feat/gub-017-event-ledger-chaos`; worktree:
  `.Codex/worktrees/feat-gub-017-event-ledger-chaos`, a partir da `main`
  integrada então vigente (`246bb4f`, Frente 82). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os eventos vivem em `events/ledger.ndjson` (uma linha JSON por registro,
  escrita por `appendLedgerEvent` em `src/event-ledger.ts`): `LedgerRecord`
  com `sequence` 1..n, `previous_hash` encadeado e
  `record_hash = sha256(JSON.stringify({sequence, previous_hash, event}))`;
  o `event` do writer tem `event_id` UUID v4, `event_type` no formato
  `domínio.acao`, `occurred_at` repassado (só exige parse finito),
  `recorded_at`/`source_received_at` gerados canônicos, `source:
  'gubern-cli'`, proveniência de fonte completa ou ausente (cinco campos),
  `workspace_id`/`correlation_id`/`idempotency_key` validados, `actor`
  `{type, id}` e `payload` escalar limitado (`normalizePayload`: ≤64 chaves
  em formato fechado sem chaves sensíveis, escalares/listas ≤64, strings
  ≤1024 sem padrão suspeito, números finitos). O leitor já limitava o
  arquivo (diretório `events/` `0700` não-simbólico dentro do estado,
  arquivo regular não-simbólico `0600`, ≤16 MiB, corrida dev/ino conferida)
  e verificava JSON, sequência, cadeia e hash. Leitores somente leitura do
  ledger: `ledger verify|list|summary|freshness|gaps|trace` e `alerts`,
  todos via `readEventLedger`/`verifyEventLedger`; `doctor` não lê o ledger
  (consome sessões/runner/gates/reviews/locks da inspeção de recuperação),
  por isso ficou fora da suíte. Os caminhos de escrita
  (`appendLedgerEvent`/`recordLocalEvent`, dispatch de runtime) não foram
  exercitados sobre estado adulterado (decisão de entrada 2). Sonda
  pré-correção (a suíte antes da correção): 28 dos 64 testes passavam
  saudáveis — CRLF, chave JSON duplicada, espaçamento não-canônico e escape
  unicode na linha bruta; campo extra no topo do registro; e, com a cadeia
  integralmente recomputada pelo atacante, evento com campo extra ou
  obrigatório removido, `event_id` malformado, `event_type` fora do formato,
  `workspace_id` malformado/numérico, `actor` com tipo desconhecido, sem id
  ou com campo extra, payload com chave proibida/maiúscula, valor objeto,
  lista de objetos, string >1024 ou número não-finito (`1e999`),
  `recorded_at` não-canônico, `occurred_at` inválido, `source` estrangeira
  e `correlation_id`/`idempotency_key` numéricos eram emitidos como
  saudáveis; registro com hardlink (`nlink≠1`) também. Os demais controles
  (truncamento, JSON inválido/não-objeto, adulteração com hash antigo,
  sequência duplicada/em lacuna/reordenada, linha removida/duplicada,
  `previous_hash`/`record_hash` adulterados, proveniência parcial/numérica/
  inválida, symlink, permissões amplas, `events/` como link/arquivo) já
  fechavam.
- Entrega: suíte nova determinística e offline
  `test/event-ledger-chaos.test.ts` (64 testes), no padrão das Frentes
  72/76/77/78/79/80/81/82, semeando evidência saudável pela própria store
  API (`appendLedgerEvent`) em diretório temporário de teste (nunca sobre
  `.gubern/` real): seq1 firmvs `task.plan.created` com correlação, seq2
  dialogix `task.plan.created`, seq3 firmvs `task.plan.accepted` com
  proveniência de fonte e a mesma correlação, seq4 dialogix
  `review.completed` — os dois lados endereçados. Cada vetor prova, para
  os 12 leitores (`ledger verify` texto/JSON, `list` puro/por
  workspace/JSON/tipo, `summary` puro/por workspace, `freshness` por
  workspace, `gaps` por workspace, `trace` por correlação e `alerts`):
  exit não-zero, `stdout` vazio, estado byte-idêntico ao corrompido
  (nenhum arquivo/evento criado, nenhum evento do outro workspace exposto);
  após restaurar os bytes originais, o caminho íntegro de novo. Vetores:
  linha final truncada/vazia, JSON inválido/não-objeto (array/string) no
  meio, linha gigante acima de 16 MiB, CRLF, BOM, chave duplicada,
  espaçamento e escape unicode não-canônicos; adulteração pontual com o
  hash antigo (payload do outro workspace e do endereçado, ator,
  correlação, `recorded_at`, tipo da última linha); sequência
  duplicada/em lacuna/reordenada, linha removida/duplicada,
  `previous_hash`/`record_hash` adulterados, `record_hash` removido;
  campo extra no topo ou no evento já com o hash antigo; forma inválida
  com a cadeia recomputada de forma coerente (campo extra/removido,
  `event_id`, `event_type`, `workspace_id`, `actor`, payload proibido/
  aninhado/lista de objetos/maiúsculo/longo/não-finito, timestamps,
  `source`, proveniência parcial/numérica/inválida, identificadores
  numéricos); symlink do ledger, hardlink, permissões amplas do arquivo e
  do diretório `events/`, `events/` como symlink ou arquivo regular e
  ledger como diretório. Como controles: ledger ausente e ledger vazio
  leem como ledger vazio saudável, arquivo alheio em `events/` é ignorado
  sem exposição nem escrita, e a reescrita integral e coerente da cadeia
  com eventos de forma válida é resíduo documentado (decisão de entrada
  4) — sem assinatura externa ao estado local, é indistinguível de estado
  legítimo para qualquer leitor local.
- Fail-opens demonstrados e corrigidos (decisão de entrada 3), somente no
  leitor (`validateAndVerifyRecords`/`readLedgerContent` em
  `src/event-ledger.ts`; nenhum formato de registro, cadeia/hash, writer
  nem `src/cli.ts` alterado — `appendLedgerEvent` segue produzindo a forma
  válida e o leitor fecha, o que também endurece os consumidores de
  escrita que compartilham `readEventLedger` sem exercitar nenhum deles
  sobre adulteração): (1) ida-e-volta canônica da linha bruta — a linha
  parseada deve re-serializar exatamente (`JSON.stringify(parsed)` igual à
  linha), fechando CRLF, espaços, chaves duplicadas, escapes e números
  não-canônicos/não-finitos mesmo com o hash recomputado; (2) conjunto
  fechado de quatro campos no topo do registro; (3) `validateLedgerEventShape`
  independente do hash, espelhando os invariantes do writer: conjunto
  fechado de campos obrigatórios/opcionais do evento, `event_id` UUID v4,
  `event_type` e `workspace_id` nos formatos do writer, `source` igual a
  `gubern-cli`, `actor` exatamente `{type, id}` com tipo no enum e id
  identificador válido, `correlation_id`/`idempotency_key` identificadores
  válidos quando presentes, payload espelhando `normalizePayload` (≤64
  chaves no formato fechado sem chaves sensíveis, valores escalares ou
  listas simples ≤64, strings ≤1024 sem padrão suspeito, números finitos),
  `recorded_at`/`source_received_at` canônicos de `toISOString()` e
  proveniência de fonte completa (cinco campos) ou ausente, com tipos e
  formatos conferidos sem coerção de `undefined`; `occurred_at` e
  `source_observed_at` seguem exigindo apenas parse finito, como no
  writer que os repassa; (4) `nlink=1` no arquivo do ledger (lstat, handle
  aberto e pós-leitura, espelhando `local-records.ts`).
- Validação no worktree: `npm run check` verde com **883 testes (843
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  883 pass, 0 fail, 0 skips)** — a suíte nova (64 testes) entra na fase
  paralela porque não sobe `git`/`bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 83 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/event-ledger.ts`/`src/cli.ts`, suíte da Frente 82
  como padrão); executada diretamente pelo agente principal, sem delegar
  escritas, sem modelo pago e sem nenhum segredo lido ou delegado. Hot
  files somente neste fechamento, com fetch/rebase e merge/pull sob merge
  lock, respeitando os `claimed_paths` da Trilha B.
- Limites e riscos residuais: uma reescrita integral e coerente da cadeia
  (recomputar `sequence`/`previous_hash`/`record_hash` de todas as linhas)
  com eventos de forma válida é indistinguível de estado legítimo para
  qualquer leitor local — o modelo de ameaça desta suíte é
  adulteração/corrupção pontual detectável, não um atacante com os
  builders; não há assinatura externa ao estado local. Os consumidores de
  escrita que compartilham `readEventLedger` herdam o validador apertado,
  mas não foram exercitados sobre adulteração nesta frente — desenho
  confirmado no inventário. GUB-017 permanece parcial (tracing distribuído
  e produtores externos pendentes).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar um workspace não expõe outro e
  que ler o ledger não ignora mais forma inválida com hash recomputado,
  linha não-canônica ou hardlink), nenhuma credencial/rede/provider; o
  caos rodou somente sobre cópias em diretório temporário de teste.

### Registro da Frente 84 (caos offline sobre os locks persistidos da inspeção de recuperação)

- Branch: `feat/gub-005-recovery-locks-chaos`; worktree:
  `.Codex/worktrees/feat-gub-005-recovery-locks-chaos`, a partir da `main`
  integrada então vigente (`d6b811e`, Frente 83). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os locks persistidos lidos por `inspectRecoveryState`
  (`src/recovery-inspection.ts`) vivem em três diretórios: `runner-locks/`
  com locks de execução `<workspace>-<task>.lock` (escritor
  `acquireRunnerLock` em `src/sandbox-runner.ts`: JSON compacto
  `{workspace_id, task_id, pid, started_at}` + `\n`, arquivo `0600`),
  `runtime-locks/` com locks de mutação de sessão `<session_id>.lock`
  (escritor em `src/runtime-session.ts`: sete campos
  `RuntimeSessionMutationLock`, `schema_version: 1`, operação
  `finish|recover`) e locks de transição de plano em `plans/`
  (`.<task>.lock`, escritor em `src/task-scheduler.ts`: arquivo **vazio**
  `open(wx, 0o600)`, sem conteúdo). Leitores somente leitura sobre estado
  adulterado: `recovery plan` (texto/JSON), `alerts` (texto/JSON, com
  `--stale-after`) e `doctor` (texto/JSON). Semânticas confirmadas pelo
  inventário, sem presumir: dano estrutural (diretório de locks
  amplo/symlink/arquivo, arquivo symlink/hardlink/permissões amplas,
  tamanho >16 KiB, agregado >16 MiB, contagem >10000) faz a inspeção
  lançar — `recovery plan` e `alerts` falham fechados e `doctor` degrada
  para não-inspecionado (exit 0, `inspected: false`, zero locks) sem
  emitir diagnóstico; dano de conteúdo classificado `invalid`/`empty` é
  emitido somente como diagnóstico degradado por nome, sem campos — é o
  desenho confirmado (`alerts` relata o lock com `lock_metadata` e nunca
  gera stale sem `started_at`). Os caminhos de escrita que
  adquirem/removem locks (`sandbox-runner`, `runtime-session`,
  `task-scheduler`, supervisor) não foram exercitados sobre adulteração
  (decisão de entrada 2). Sonda pré-correção (a suíte antes da correção):
  37 dos 50 testes passavam saudáveis — truncamento, não-objeto, campos
  removidos, pid inválido (zero/negativo/fracionário/string/nulo),
  `started_at` inválido, schema/operação/sessão divergente do lock de
  runtime, conteúdo não-objeto/truncado no lock de plano, todos os vetores
  estruturais e os controles; 13 eram fail-opens emitidos como
  `available`: lock de execução com campo extra ou campo `operation`
  estranho ao escritor, `workspace_id` ou `task_id` divergentes do nome do
  arquivo (inclusive atribuindo o lock firmvs ao dialogix), `started_at`
  não-canônico (só a data, sem milissegundos) em lock de execução e de
  runtime, chave JSON duplicada, espaçamento e escape unicode
  não-canônicos, campo extra no lock do outro workspace e lock de plano
  com conteúdo JSON forjado completo.
- Entrega: suíte nova determinística e offline
  `test/recovery-locks-chaos.test.ts` (50 testes), no padrão das Frentes
  72/76–83, semeando locks saudáveis por escrita direta `0600` no formato
  exato dos escritores em diretório temporário de teste (nunca sobre
  `.gubern/` real): firmvs execução (pid 12345) endereçado, dialogix
  execução (pid 23456) do outro lado, lock de mutação firmvs e lock de
  plano vazio. Leitores exercitados sobre adulteração: `recovery plan`
  texto/JSON, `alerts` texto/JSON e `doctor` texto/JSON. Vetores
  estruturais (10) provam falha fechada em `recovery plan`/`alerts` (exit
  não-zero, `stdout` vazio) e degradação explícita do `doctor` (exit 0,
  não-inspecionado, zero locks, nenhum marcador forjado), com estado
  byte-idêntico ao corrompido e caminho íntegro de novo após restaurar:
  symlink e hardlink do lock de execução, permissões amplas do arquivo e
  do diretório, arquivo >16 KiB, agregado >16 MiB (arquivos esparsos),
  contagem >10000 entradas, `runtime-locks/` como symlink, `plans/` como
  arquivo regular e lock substituído por diretório. Vetores de conteúdo
  (36) provam degradação por nome sem nenhum campo forjado
  (`task_id`/`workspace_id`/`pid`/`started_at` ausentes no diagnóstico,
  sem alerta stale forjado, sentinelas nunca expostas, locks íntegros dos
  dois workspaces intactos): truncamento, não-objeto (array/string/número),
  vazio/espaços, campo removido (pid/workspace/`started_at`/
  `operation_id`), campo extra e `operation` estranha, divergência
  workspace/task do nome do arquivo, pid zero/negativo/fracionário/string/
  nulo, `started_at` só a data/sem milissegundos/inválido, chave duplicada,
  espaçamento e escape não-canônicos, schema/operação/`session_id`
  divergentes no lock de runtime e conteúdo JSON forjado no lock de plano.
  Controles: arquivos alheios nos três diretórios são ignorados sem
  exposição, diretórios de lock ausentes leem zero locks saudáveis e lock
  integralmente re-forjado no formato do escritor para o próprio nome é
  indistinguível (resíduo documentado, decisão de entrada 4).
- Fail-opens demonstrados e corrigidos (decisão de entrada 3), somente no
  leitor (`readLockFile` em `src/recovery-inspection.ts`; nenhum formato
  de lock, nome nem lifecycle alterado; `parseMutationLock` dos caminhos
  de escrita não foi tocado): (1) ida-e-volta canônica do conteúdo com
  parse do conteúdo original — o objeto parseado deve re-serializar
  exatamente (`JSON.stringify(value)` igual ao conteúdo aparado), fechando
  chaves duplicadas, espaçamento e escapes não-canônicos; (2) lock de
  plano somente vazio — qualquer conteúdo não-vazio degrada para `invalid`
  por nome, pois o escritor só cria arquivo vazio; (3) `started_at` só na
  forma canônica de `toISOString()` nos locks de execução e de runtime;
  (4) lock de execução com conjunto exato de quatro campos **e** vínculo
  nome×conteúdo (`workspace_id`/`task_id` iguais aos capturados do nome
  `<workspace>-<task>.lock`) — divergência degrada sem emitir campos,
  inclusive a atribuição cruzada de workspace. O lock de runtime já exigia
  conjunto exato, `schema_version`, operação e nome×`session_id` (controles
  verdes na sonda).
- Validação no worktree: `npm run check` verde com **933 testes (893
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  933 pass, 0 fail, 0 skips)** — a suíte nova (50 testes) entra na fase
  paralela porque não sobe `git`/`bwrap`/`prlimit` reais, logo
  `scripts/run-tests.mjs` não foi alterado; `bash
  ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 84 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/recovery-inspection.ts` e nos escritores de
  `sandbox-runner.ts`/`runtime-session.ts`/`task-scheduler.ts`, suíte da
  Frente 82 como padrão); executada diretamente pelo agente principal, sem
  delegar escritas, sem modelo pago e sem nenhum segredo lido ou delegado.
  Hot files somente neste fechamento, com fetch/rebase e merge/pull sob
  merge lock, respeitando os `claimed_paths` da Trilha B.
- Limites e riscos residuais: um lock integralmente re-forjado com forma
  exata, vínculo nome×conteúdo e conteúdo canônico é indistinguível de
  estado legítimo para qualquer leitor local — o modelo de ameaça desta
  suíte é adulteração/corrupção pontual detectável, não um atacante com os
  builders; não há assinatura externa ao estado local. `pid` segue apenas
  inteiro seguro positivo (o `doctor` declara por desenho que não verifica
  vida do processo; teto de kernel não é invariante do formato). Os
  consumidores de escrita que compartilham os leitores herdam o validador
  apertado, mas não foram exercitados sobre adulteração nesta frente —
  desenho confirmado no inventário. GUB-005 permanece parcial.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (a suíte prova justamente que adulterar o conteúdo de um lock não o
  atribui mais ao outro workspace e que nenhum campo forjado vaza como
  diagnóstico saudável), nenhuma credencial/rede/provider; o caos rodou
  somente sobre cópias em diretório temporário de teste.

### Registro da Frente 85 (caos offline sobre o estado persistido do supervisor local de backoff)

- Branch: `feat/gub-005-supervisor-state-chaos`; worktree:
  `.Codex/worktrees/feat-gub-005-supervisor-state-chaos`, a partir da `main`
  integrada então vigente (`5955005`, Frente 84). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os arquivos de estado do supervisor na raiz do estado são três:
  `runtime-backoff-supervisor.lock` (lock de vida; escritor
  `acquireSupervisorLifeLock`: JSON compacto `{pid, started_at}` + `\n`,
  arquivo `0600`), `runtime-backoff-supervisor.json` (status; escritor
  `writeSupervisorStatus`: JSON pretty de 2 espaços + `\n` via temp+rename,
  `0600`) e `runtime-backoff-supervisor.log` + `.1` (log metadata-only;
  escritor `appendEntry`, rotação em `.1` ao exceder 1 MiB). O único leitor
  somente leitura é `runtime supervisor status` (texto/JSON) via
  `readSupervisorStatus`, que lê **status + lock** e devolve zeros sem
  diretório de estado (Frente 75); por inventário, **nenhum leitor consome
  o log ou a rotação** — são write-only como os snapshots de `discovery/`
  excluídos na Frente 84, e entram na suíte apenas como controles de
  não-consumo. Semânticas confirmadas pelo inventário, sem presumir: o
  `status` nunca lança; status ausente/inválido cai para o fallback do lock
  vivo (running com o pid do lock, contadores zerados) ou zeros; status
  válido com lock ausente/inválido/morto/divergente reporta `running:
  false` e `pid: null` mas preserva contadores/timestamps históricos do
  arquivo (desenho confirmado: é a exibição de último tick após parada).
  Os caminhos de escrita (`start`/`stop`/`run`, aquisição/remoção do lock,
  escrita/rotação do log, sinalização) não foram exercitados sobre
  adulteração (decisão de entrada 2). Sonda pré-correção (a suíte antes da
  correção): 52 dos 68 testes passavam saudáveis — truncamento,
  não-objeto, vazio, campos removidos, pid/contadores inválidos como
  tipo/valor, outcomes incompleto/extra, timestamps inválidos como texto,
  symlink do status e do lock, tetos de tamanho, diretório no lugar do
  arquivo, controles de ausência e os controles de não-consumo do log;
  16 eram fail-opens: no status, coerência `running`×`pid` frouxa
  (`running: true` com `pid: null` e contadores forjados emitidos;
  `running: false` com pid não-nulo idem), `started_at`/`last_tick_at`
  não-canônicos aceitos (`Date.parse` frouxo: só a data, sem
  milissegundos), chave duplicada, formatação compacta em vez da pretty
  do escritor, escape unicode e número `7.0` não-canônicos, arquivo com
  hardlink (`nlink` não conferido) e permissões amplas (modo não
  conferido); no lock, `started_at` só a data/sem milissegundos com pid
  vivo fabricando `running: true`, chave `pid` duplicada terminando no
  pid vivo, espaçamento pretty em vez do compacto e escape unicode.
- Entrega: suíte nova determinística e offline
  `test/supervisor-state-chaos.test.ts` (68 testes), no padrão das Frentes
  72/76–84, semeando o estado saudável por escrita direta nos formatos
  exatos dos escritores em diretório temporário de teste (nunca sobre
  `.gubern/` real): status pretty `0600` (pid = pid vivo do processo de
  teste, ticks/contadores fixos), lock compacto `0600` do mesmo pid e
  linhas de log/rotação no formato de `appendEntry`. Leitor exercitado
  sobre adulteração: `runtime supervisor status` texto/JSON. Vetores de
  conteúdo do status (32) provam degradação explícita para o fallback do
  lock vivo (running com o pid real do lock, timestamps nulos, contadores
  zerados, sentinelas forjadas ausentes, estado byte-idêntico e caminho
  íntegro de novo após restaurar): truncamento, não-objeto, vazio, campo
  removido, campo extra, `running` não-booleano, pid zero/negativo/
  fracionário/string/nulo com `running: true`, `running: false` com pid
  não-nulo, contadores negativos/fracionários/string, outcomes
  incompleto/com chave extra/contador inválido/não-objeto, timestamps
  só-a-data/sem-milissegundos/inválidos/numéricos, chave duplicada,
  formatação compacta, escape unicode e número não-canônico. Vetores
  estruturais do status (5): symlink, hardlink, permissões amplas,
  arquivo acima do teto de 16 KiB e caminho como diretório degradam para
  o mesmo fallback. Vetores do lock de vida (18 de conteúdo + 5
  estruturais) provam que dano nunca fabrica `running: true`: com o
  status saudável, o leitor reporta não-execução com `pid: null`
  preservando só os contadores históricos do arquivo íntegro — truncamento,
  não-objeto, vazio, campos removidos/extra, pid inválido/divergente,
  timestamps não-canônicos com pid vivo, chave duplicada, espaçamento
  pretty, escape unicode, symlink, hardlink, permissões amplas, arquivo
  acima do teto de 4 KiB e caminho como diretório. Controles de
  não-consumo do log (2): linhas forjadas no log e na rotação, log como
  symlink para fora e log esparso de 2 MiB nunca aparecem no status, que
  segue lendo o estado íntegro. Controles de ausência (4): status ausente
  cai para o lock vivo zerado, lock ausente reporta não-execução com os
  contadores históricos, ambos ausentes leem zeros e diretório de estado
  inexistente lê zeros na fronteira do leitor. Resíduo documentado
  (decisão de entrada 4): status+lock integralmente re-forjados nos
  formatos exatos dos escritores com o pid vivo são indistinguíveis de
  estado legítimo — pinado como controle de comportamento exato do
  leitor.
- Fail-opens demonstrados e corrigidos (decisão de entrada 3), somente nos
  leitores de `src/runtime-backoff-supervisor.ts` (nenhum formato de
  lock/status/log, nome nem lifecycle alterado; caminhos de escrita que
  compartilham `readSupervisorLifeLock` herdam o validador apertado, mas
  não foram exercitados sobre adulteração nesta frente): (1) timestamps
  somente na forma canônica de `toISOString()` em `started_at`/
  `last_tick_at` do status e em `started_at` do lock (helper
  `isCanonicalTimestamp`: parse finito + ida-e-volta exata); (2)
  ida-e-volta canônica do conteúdo com o parse do conteúdo original —
  lock: `JSON.stringify(parsed)` igual ao conteúdo aparado (formato
  compacto do escritor); status: `JSON.stringify(parsed, null, 2)` igual
  ao conteúdo sem o `\n` final (formato pretty do escritor) — fechando
  chaves duplicadas, espaçamento/formatação divergente, escapes unicode
  e números não-canônicos nos dois arquivos; (3) coerência `running`×`pid`
  no parser do status — `running: true` exige pid não-nulo e
  `running: false` exige pid nulo, únicos combos que o escritor produz
  (`getSnapshot` com pid real ao rodar e `pid: null` no encerramento);
  (4) rigor estrutural do arquivo de status no leitor, espelhando o lock
  de vida: `nlink=1`, permissões sem grupo/outros (`0600` do escritor),
  teto de tamanho e reconferência dev/ino/modo/tamanho no handle aberto
  com `O_NOFOLLOW`. O `doctor`/`alerts` não leem esses arquivos e não
  foram afetados.
- Validação no worktree: `npm run check` verde com **1001 testes (961
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  1001 pass, 0 fail, 0 skips)** — a suíte nova (68 testes) entra na fase
  paralela porque não sobe `git`/`bwrap`/`prlimit` reais nem inicia
  processo supervisor, logo `scripts/run-tests.mjs` não foi alterado;
  `bash ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 85 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `src/runtime-backoff-supervisor.ts`, na fiação
  `runtime supervisor status` de `src/cli.ts` e nos usos existentes em
  `test/runtime-backoff-supervisor.test.ts`); executada diretamente pelo
  agente principal, sem delegar escritas, sem modelo pago e sem nenhum
  segredo lido ou delegado. Hot files somente neste fechamento, com
  fetch/rebase e merge/pull sob merge lock, respeitando os
  `claimed_paths` da Trilha B.
- Limites e riscos residuais: um estado status+lock integralmente
  re-forjado com forma exata, coerência `running`×`pid` e pid vivo é
  indistinguível de estado legítimo para qualquer leitor local — o modelo
  de ameaça desta suíte é adulteração/corrupção pontual detectável, não um
  atacante com os builders; não há assinatura externa ao estado local.
  `pid` segue apenas inteiro seguro positivo confirmado vivo por
  `kill(pid, 0)`; reutilização de pid por processo alheio não é
  detectável localmente e o desenho já declara que o status fala só do
  supervisor.
  A preservação dos contadores históricos do status íntegro quando o lock
  está ausente/inválido é o desenho confirmado pelo inventário (exibição
  de último tick), não um fail-open: o que se provou é que nenhum valor
  do arquivo adulterado vaza. O log e a rotação seguem write-only — um
  futuro leitor deles exigirá frente própria com este inventário.
  GUB-005 permanece parcial.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (o estado do supervisor é por diretório de estado e a suíte prova que
  adulterar status/lock não fabrica execução nem vaza valores forjados),
  nenhuma credencial/rede/provider; o caos rodou somente sobre cópias em
  diretório temporário de teste.

### Registro da Frente 86 (caos offline sobre os catálogos locais YAML da raiz do estado)

- Branch: `feat/gub-009-catalogs-chaos`; worktree:
  `.Codex/worktrees/feat-gub-009-catalogs-chaos`, a partir da `main`
  integrada então vigente (`d0cad94`, Frente 85). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os quatro catálogos da raiz do estado e seus leitores somente leitura
  são `gates.yaml` → `gate list` (`loadQualityGates`/`parseQualityGates`,
  teto 128 KiB, até 256 gates), `reviewers.yaml` → `review list`
  (`loadReviewerProfiles`/`parseReviewerProfiles`, 128 KiB, 128 reviewers),
  `skills.yaml` → `skill list`/`skill validate`
  (`loadSkillRegistry`/`parseSkillRegistry`, 256 KiB, 512 skills; o
  `validate` compartilha o mesmo loader) e `runner-profiles.yaml` →
  `runner profiles` (`loadRunnerProfiles`/`parseRunnerProfiles` em
  `src/sandbox-runner.ts`, 256 KiB, 64 perfis; o loader também exige que o
  executável de cada perfil resolva dentro de `/usr`/`/bin`/`/sbin` e seja
  executável). Semântica comum confirmada: nenhum dos quatro degrada —
  todos falham fechados (exit não-zero, `stdout` vazio) sobre catálogo
  inválido; diretório de estado ausente lê coleção vazia sem criar estado
  e arquivo ausente em estado existente falha fechado. Os parsers já eram
  estritos por conjunto fechado de campos por item, enums, ids, unicidade
  (gate por workspace×id, reviewer global, skill por workspace×nome com
  grafo de dependências acíclico e intra-workspace, perfil runner global
  com limites/protocol_version/automatic_retry validados) e chaves YAML
  duplicadas lançam via `uniqueKeys: true` — hipótese da Frente 85
  parcialmente refutada no nível superior e no rigor estrutural:
  (a) os quatro parsers toleravam chave **top-level extra** (`version` +
  lista era o mínimo, não o conjunto exato), e (b) `gates.yaml` e
  `runner-profiles.yaml` não conferiam `nlink=1` nem reconferiam
  tamanho/modo no handle aberto, ao contrário de reviewers/skills.
  Tolerâncias benignas confirmadas e não apertadas: `version: 01`/`1.0`
  parseiam como o número 1, escape unicode em string YAML produz a mesma
  string, `sha256` de skill em maiúsculas é normalizado para minúsculas e
  `approved_at` de skill é texto de autoria manual do operador
  (`Date.parse` frouxo, sem escritor `toISOString()` que imponha forma
  canônica). Caminhos de escrita que regravam catálogos (`init`,
  `skill verify`, execuções de gate/review/runtime) não foram
  exercitados sobre adulteração. Sonda pré-correção (a suíte antes das
  correções): 99 dos 108 testes passavam saudáveis — truncamento,
  vazio/não-objeto/escalar, version divergente/ausente/como-string,
  campos removidos/extras por item, ids duplicados, enums/valores
  inválidos (skill risk/status/sha/sem-pin/aprovado sem aprovador/
  dependencies ausentes/circulares/cross-workspace/auto-dependência,
  runner timeout/cpu/memória/protocol_version/automatic_retry/args/
  executáveis), workspace de skill fora do registry (rejeitado na CLI),
  symlink, permissões amplas, tetos de tamanho, diretório no lugar do
  arquivo, controles de ausência e de estado ausente; 6 eram fail-opens:
  hardlink aceito em `gates.yaml` e em `runner-profiles.yaml`, e chave
  top-level extra ignorada nos quatro catálogos (o item saudável era
  emitido normalmente sob o arquivo adulterado).
- Entrega: suíte nova determinística e offline
  `test/catalogs-chaos.test.ts` (108 testes), no padrão das Frentes
  72/76–85, semeando os quatro catálogos saudáveis por escrita direta nos
  formatos dos exemplos versionados (`config/*.example.yaml`, `0600`) em
  diretório temporário de teste (nunca sobre `.gubern/` real). Leitores
  exercitados sobre adulteração: `gate list`, `review list`,
  `skill list` e `runner profiles`, em texto e `--output json`.
  Vetores de conteúdo por família (18 gates + 11 reviewers + 18+5 skills
  + 22+1 runner): truncamento, vazio, documento não-objeto/escalar,
  version divergente/ausente/como-string, chave top-level extra com
  sentinela, campo removido/extra por item, id duplicado (gate no mesmo
  workspace; reviewer global inclusive em outro workspace; skill no
  mesmo workspace; perfil runner), valores/enums inválidos (required
  string/numérico, ids/workspace com maiúsculas, risk/status fora do
  enum, sha256 curto, version+commit nulos, pinned sem aprovação,
  approved_at inválido, scripts como string, runtimes vazio, source com
  credencial embutida, timeout como string/zerado, cpu>timeout, memória
  abaixo do piso, protocol_version 3, automatic_retry acima do teto
  [1,3] ou com campo extra, args com interpolação `${...}` ou
  não-string, executável relativo/de shell bloqueado/inexistente/fora
  dos roots de sistema), grafo de skills (dependência ausente, de si
  mesma, circular, cross-workspace, dependência que também é conflito),
  chave YAML duplicada e indentação com tab. Vetores estruturais por
  família (5): symlink para fora do estado, hardlink, permissões `0644`,
  arquivo acima do teto do loader (128 KiB gates/reviewers, 256 KiB
  skills/runner) e diretório no lugar do arquivo — todos fecham a
  leitura (exit não-zero, `stdout` vazio, estado byte-idêntico) e o
  caminho íntegro lê de novo após restaurar. Controles de ausência por
  família (2): arquivo ausente em estado existente fecha; diretório de
  estado ausente lê a coleção vazia honesta sem criar estado. Controles
  de comportamento exato (3): mesmo id de gate em workspaces distintos,
  perfil runner v2 com `automatic_retry` válido e sha256 de skill em
  maiúsculas leem normalmente. Resíduo documentado (decisão de entrada
  4): catálogo coerentemente re-forjado em forma válida (ex.: gate com
  id forjado bem-formado) é configuração do operador e indistinguível
  de estado legítimo para o leitor local — pinado como controle.
- Fail-opens demonstrados e corrigidos (decisão de entrada 3), somente
  nos parsers/loaders dos quatro catálogos (nenhum formato, nome nem
  lifecycle alterado; caminhos de escrita que compartilham os loaders
  herdam o rigor, mas não foram exercitados sobre adulteração nesta
  frente): (1) conjunto fechado **também no nível superior** nos quatro
  parsers — exatamente `{version, gates|reviewers|skills|profiles}`
  como os exemplos versionados; chave extra (inclusive variante de
  caixa como `Version:`) fecha a leitura em vez de ser ignorada;
  (2) `nlink=1` conferido no `lstat` inicial e reconferência completa
  no handle aberto (`nlink`, tamanho, modo `0600`, dev/ino) em
  `loadQualityGates` e `loadRunnerProfiles`, espelhando o rigor que
  reviewers/skills já aplicavam — hardlink do catálogo passa a fechar
  a leitura nos quatro. O `doctor`/`alerts` não leem os catálogos como
  fonte primária destes vetores e não foram afetados.
- Validação no worktree: `npm run check` verde com **1109 testes (1069
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  1109 pass, 0 fail, 0 skips)** — a suíte nova (108 testes) entra na fase
  paralela porque não sobe `git`/`bwrap`/`prlimit` reais nem inicia
  processo, logo `scripts/run-tests.mjs` não foi alterado;
  `bash ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado (removido
  sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 86 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário nos quatro loaders/parsers, na fiação somente leitura de
  `src/cli.ts` e nos usos existentes em `test/gate-registry.test.ts`,
  `test/review-registry.test.ts`, `test/skill-registry.test.ts` e
  `test/sandbox-runner.test.ts`); executada diretamente pelo agente
  principal, sem delegar escritas, sem modelo pago e sem nenhum segredo
  lido ou delegado. Hot files somente neste fechamento, com
  fetch/rebase e merge/pull sob merge lock, respeitando os
  `claimed_paths` da Trilha B.
- Limites e riscos residuais: catálogo integralmente re-forjado com
  forma, coerência e unicidade válidas é indistinguível de configuração
  legítima do operador para qualquer leitor local — o modelo de ameaça
  desta suíte é corrupção/adulteração pontual detectável, não um
  atacante com os parsers; não há assinatura externa aos catálogos
  locais. `approved_at` de skill segue texto manual validado por
  `Date.parse` (sem escritor canônico); apertar para `toISOString()`
  quebraria registros legítimos já pinados em teste e não fecha nenhum
  vetor de forja além do formato. O `gate list` não exige que o
  `profile_id` referenciado exista em `runner-profiles.yaml` (a
  resolução do perfil é do `gate check`, que carrega os dois catálogos
  e falha fechado lá) — semântica confirmada por inventário, fora do
  escopo desta suíte. Os snapshots write-only de `discovery/` e o
  log/rotação do supervisor seguem excluídos (sem leitor, já registrados
  nas Frentes 84/85). GUB-009/GUB-010/GUB-011 permanecem como registrados
  nos ponteiros de `docs/11`/`docs/25` (enforcement/integração e
  proveniência/instalação seguem frentes próprias).
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace novo
  (o rigor novo fecha adulteração pontual dos catálogos sem emitir item
  forjado, inclusive a chave top-level extra antes ignorada),
  nenhuma credencial/rede/provider; o caos rodou somente sobre cópias em
  diretório temporário de teste.

### Registro da Frente 87 (caos offline sobre a config raiz e o registry de workspaces)

- Branch: `feat/gub-017-workspace-config-chaos`; worktree:
  `.Codex/worktrees/feat-gub-017-workspace-config-chaos`, a partir da `main`
  integrada então vigente (`495f219`, Frente 86). Nenhum `claimed_path` da
  Trilha B (GUB-008 Fatia 8 em `feat/human-gub008-e2e`) foi tocado — em
  especial `scripts/validate-blueprint.sh` foi apenas executado, nunca
  editado.
- Inventário (decisões de entrada 1–4 cumpridas antes de escrever a suíte):
  os dois arquivos e seus leitores são `gubern.yaml` (raiz do projeto,
  `validateConfig` em `src/cli.ts`, escrito pelo `init` com
  `workspace_registry`/`state_dir`/`default_workspace: null` em `0600`) e
  `config/workspaces.yaml` (registry, `validateRegistry`/`loadWorkspaces`;
  o `init` escreve `0600`, mas o arquivo versionado do repositório é
  `100644` no git). Leitores somente leitura exercitados:
  `workspace list` e `workspace validate <id>`, texto e `--output json`
  (o `validate` saudável usa um workspace `business_operations`, sem
  inspeção git); ambos carregam config+registry e falham fechados por
  desenho — nenhuma degradação parcial faz parte da semântica confirmada.
  Os parsers já eram estritos em ids únicos/enums, campos obrigatórios,
  `enabled` booleano, referências de `connected_workspaces` existentes e
  únicas, `workspace_registry`/`state_dir` absolutos ou com segmento
  `..`, e chaves YAML duplicadas via `uniqueKeys: true` — hipótese da
  Frente 86 refutada nesses pontos, confirmada nas bordas: (a) o leitor
  `readYaml` era um `readFile` simples, sem teto de tamanho, sem recusa
  de symlink/hardlink e sem reconferência; (b) os dois parsers toleravam
  chave top-level extra e o registry tolerava campo extra por item;
  (c) `root_path_env` era validado só pelo padrão, sem o vínculo com o
  `id` que todas as entradas versionadas e seeds seguem;
  (d) `default_workspace` órfão, vazio ou com espaços era aceito no
  carregamento e só falhava no ponto de uso; (e) `state_dir: .` era
  aceito pelo `list` (o `validate` já recusava pela asserção de estado);
  (f) `connected_workspaces` aceitava auto-referência e
  `context_sources` aceitava entradas vazias/duplicadas;
  (g) `context_bridge_scopes`, presente no registry versionado, era
  ignorado sem validação. Modo de arquivo NÃO é contrato do leitor:
  impor `0600` quebraria o registry versionado `100644` e os seeds
  legítimos, e nenhum dos dois arquivos carrega valor de credencial
  (nomes de variáveis de ambiente e caminhos relativos) — `0644` pinado
  como controle saudável. Drift adicional demonstrado por sonda: a
  entrada `office` do registry versionado não tinha `default_branch`,
  campo que o parser exige de todas as entradas — o arquivo shipped não
  carregava (`default_branch deve ser um texto não vazio`); corrigido
  adicionando `default_branch: main` àquela entrada, única edição em
  exemplo versionado desta frente (autorizada pela definição quando o
  inventário demonstra drift). Sonda pré-correção (a suíte antes das
  correções): 82 testes, 61 passavam saudáveis; 21 eram fail-opens —
  symlink, hardlink e arquivo >256 KiB aceitos nos dois arquivos; chave
  top-level extra nos dois; variante de caixa `Version:`; `state_dir`
  raiz; `default_workspace` órfão/vazio/com espaços; campo extra no
  item; `root_path_env` divergente ou de outro workspace;
  `context_sources` vazia/duplicada; `connected_workspaces`
  auto-referente; `context_bridge_scopes` como string ou com entrada
  vazia. Caminhos de escrita que regravam config/registry (`init`,
  criação de tarefas/worktrees) não foram exercitados sobre
  adulteração.
- Entrega: suíte nova determinística e offline
  `test/workspace-config-chaos.test.ts` (82 testes), no padrão das
  Frentes 72/76–86, semeando um projeto saudável em formato exato dos
  arquivos versionados (`0600` do `init` não imposto; seeds `0644`)
  em diretório temporário de teste (nunca sobre config real).
  Leitores exercitados sobre adulteração: `workspace list` e
  `workspace validate ops`, em texto e `--output json`. Vetores de
  conteúdo `gubern.yaml` (25): truncamento, vazio, não-objeto/escalar,
  version divergente/como-string/ausente, chave top-level extra/caixa,
  `workspace_registry` removido/número/absoluto/`..`/apontando para a
  própria config, `state_dir` removido/absoluto/`..`/raiz/número,
  `default_workspace` numérico/órfão/vazio/com espaços, chave YAML
  duplicada, tab. Vetores de conteúdo registry (43): análogos +
  `platform` divergente/ausente, `workspaces` não-lista/removido, item
  não-objeto, id duplicado/maiúsculas/com underscore, cada campo
  obrigatório removido, campo extra no item, enums inválidos,
  `enabled` string/numérico, `root_path_env` divergente/de outro
  workspace/fora do padrão, `context_sources` string/vazia/duplicada/
  não-texto, `connected_workspaces` inexistente/duplicado/auto-referente,
  `context_bridge_scopes` string/vazia. Vetores estruturais por arquivo
  (5×2): symlink para cópia saudável, hardlink, >256 KiB, diretório no
  lugar do arquivo, arquivo ausente — todos fecham as duas leituras
  (exit não-zero, `stdout` vazio, árvore byte-idêntica) e o caminho
  íntegro lê de novo após restaurar. Controles de comportamento exato
  (4): `0644` lê normalmente nos dois arquivos; `default_workspace`
  presente no registry lê normalmente; workspace desabilitado não é
  emitido no `list` e o `validate` dele falha fechado; config
  coerentemente re-forjada em forma válida é configuração do operador
  e indistinguível de estado legítimo — pinada como resíduo.
- Fail-opens demonstrados e corrigidos (decisão de entrada 3), somente
  nos parsers/leitor da config e do registry em `src/cli.ts` (nenhum
  formato, nome, lifecycle nem comando novo; caminhos de escrita que
  compartilham os loaders herdam o rigor, mas não foram exercitados
  sobre adulteração nesta frente): (1) `readYaml` endurecido — arquivo
  regular com `nlink=1`, sem symlink, aberto com `O_NOFOLLOW` e
  reconferido no handle (dev/ino/`nlink`/teto de 256 KiB), espelhando
  os loaders de estado sem a regra `0600` (ver inventário);
  (2) conjuntos fechados nos dois níveis — config exatamente
  `{version, workspace_registry, state_dir, default_workspace}`,
  registry exatamente `{version, platform, workspaces}` e item de
  workspace exatamente os 9 campos obrigatórios mais os opcionais
  conhecidos `connected_workspaces`/`context_bridge_scopes` (este
  último agora validado quanto à forma e carregado no tipo);
  (3) `root_path_env` derivado do `id`
  (`GUBERN_WORKSPACE_` + maiúsculas com `-`→`_`); (4)
  `default_workspace` presente no registry (ou `null`/ausente) exigido
  já em `loadWorkspaces`, com string vazia recusada no parser;
  (5) `state_dir`/`workspace_registry` reduzidos só a segmentos `.`
  recusados (raiz do projeto não é diretório dedicado nem registry);
  (6) `connected_workspaces` auto-referente e `context_sources`/
  `context_bridge_scopes` com entrada vazia ou duplicada recusados;
  (7) drift do exemplo versionado: `default_branch: main` na entrada
  `office` de `config/workspaces.yaml`, que passa a carregar (sonda:
  os 6 workspaces listam normalmente).
- Validação no worktree: `npm run check` verde com **1191 testes (1151
  paralelos + 40 seriais de sandbox real pelo `scripts/run-tests.mjs`,
  1191 pass, 0 fail, 0 skips)** — a suíte nova (82 testes) entra na fase
  paralela porque não sobe `git`/`bwrap`/`prlimit` reais nem inicia
  processo (o `validate` exercitado é o de workspace
  `business_operations`, sem inspeção git), logo
  `scripts/run-tests.mjs` não foi alterado;
  `bash ./scripts/validate-blueprint.sh` (executado, não editado) e
  `git diff --check` verdes, sem `package-lock.json` versionado
  (removido sem commit, no padrão anterior).
- Orquestração: sessão autônoma headless da Trilha A sob as regras do
  sprint — leitura direta do handoff (Frente 87 já exatamente definida),
  estado git/PRs e claims de `.Codex/coord/` e somente os arquivos-alvo
  (inventário em `validateConfig`/`validateRegistry`/`readYaml` e na
  fiação somente leitura de `src/cli.ts`, nos seeds existentes de
  `test/cli.test.ts` e das suítes de caos, e no registry versionado);
  a sonda pré-correção e a implementação foram executadas diretamente
  pelo agente principal, sem delegar escritas, sem modelo pago e sem
  nenhum segredo lido ou delegado. Hot files somente neste fechamento,
  com fetch/rebase e merge/pull sob merge lock, respeitando os
  `claimed_paths` da Trilha B.
- Limites e riscos residuais: config integralmente re-forjada com
  forma e coerência válidas é indistinguível de configuração legítima
  do operador para qualquer leitor local — o modelo de ameaça desta
  suíte é corrupção/adulteração pontual detectável, não um atacante
  com os parsers; não há assinatura externa à config local.
  `0644` (e, por desenho do leitor, modos mais amplos) segue legível:
  os arquivos não carregam valores de credencial e o registry é
  distribuído versionado `100644`; apertar modo aqui seria falso
  positivo sem ganho contra adulteração local, que symlink/hardlink/
  teto/conjuntos fechados já fecham onde são detectáveis. O `validate`
  de workspace `software` (com inspeção git real) não é exercitado
  nesta suíte — segue coberto em `test/cli.test.ts`; aqui ele só é
  provado fechado nos vetores de parse, antes de qualquer inspeção.
  `default_workspace` apontando para workspace presente porém
  desabilitado continua aceito no carregamento e falha no ponto de
  uso com "não encontrado ou desabilitado", por desenho confirmado.
  Os snapshots write-only de `discovery/` e o log/rotação do
  supervisor seguem excluídos (sem leitor, já registrados nas Frentes
  84/85). GUB-017 permanece parcial como registrado nos ponteiros de
  `docs/11`/`docs/25`.
  **PENDENTE DE APROVAÇÃO HUMANA (preservados, não aprovados nem executados
  pela Trilha A):** fase 2 P1–P10 em perfil real fora do arranjo
  qualificado, Portão P8 (`automatic_retry` em perfil real), GUB-013
  (integração CLI/vault), GUB-012, GUB-008 (classe B segue bloqueada;
  Fatia 8 em andamento na Trilha B) e GUB-016.
  Impacto de segurança/autorização e multi-workspace: nenhum comando,
  permissão, escrita ou formato novo; nenhum acesso cross-workspace
  novo — o rigor novo fecha adulteração pontual dos dois arquivos que
  todo comando carrega, inclusive o caso em que um `root_path_env`
  divergente apontava status/resolução para a variável de outro
  workspace e um `default_workspace` órfão era emitido como válido;
  nenhuma credencial/rede/provider; o caos rodou somente sobre cópias
  em diretório temporário de teste.


### Registro da Frente 88 (caos offline sobre os catálogos YAML restantes)

- Branch: `feat/gub-017-remaining-catalogs-chaos`; worktree:
  `.Codex/worktrees/feat-gub-017-remaining-catalogs-chaos`, a partir da
  `main` integrada então vigente (`39f7148`, Frente 87). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `src/cli.ts` não
  foi alterado.
- Entrega: suíte determinística de caos/recuperação offline
  (`test/remaining-catalogs-chaos.test.ts`, 126 testes) sobre os três
  arquivos YAML locais restantes com loader próprio —
  `.gubern/connectors.yaml` (`loadConnectorRegistry`),
  `.gubern/bridge-access.yaml` (`loadContextBridgeAccess`) e
  `config/model-routing.yaml` (`loadModelRoutingConfig`) — exercitada
  somente pelos leitores somente leitura confirmados em inventário:
  `connector list|validate` (texto; o comando chama
  `ensureStateInsideProject` antes de ler, que só faz `mkdir` do diretório
  de estado — no-op sobre o estado semeado, registrado como semântica),
  `bridge capabilities|metrics|brief` (JSON; `brief` também texto; em
  sucesso gravam um evento de auditoria no ledger por desenho, em
  corrupção/negação falham antes de qualquer append) e
  `route list|validate|resolve` (texto e `--output json`). Cada vetor
  prova exit não-zero, `stdout` vazio, stderr sem a sentinela e a árvore
  do projeto de teste byte-idêntica (hash, modo, `nlink` e links), com o
  caminho íntegro lendo normalmente antes e depois da restauração.
  Vetores estruturais por arquivo (symlink para fora do caminho, hardlink,
  teto de tamanho do loader — 256 KiB estado, 128 KiB roteamento —,
  diretório no lugar do arquivo, arquivo ausente) mais, nos arquivos da
  raiz do estado, permissões `0644` (os loaders exigem `0600`, como o
  `init` escreve) e, no roteamento, diretório `config/` como symlink
  (recusado pelo loader). Vetores de conteúdo por parser: truncamento,
  vazio, documento não-objeto/escalar, `version` divergente/string/ausente,
  chave top-level extra/variante de caixa, campos removidos/extras,
  ids/duplicatas, enums e domínios inválidos, credencial embutida em
  `display_name`/candidate, chave YAML duplicada (topo e item) e tab.
  Referências cruzadas confirmadas foram exercitadas na CLI: conector
  para workspace inexistente/desabilitado e `authority_domain` divergente
  do registry fecham `connector list|validate`; grant revogado/invertido/
  de outra permissão e producer desabilitado negam todo leitor do bridge
  sem emitir valores.
- Inventário (hipóteses da definição confirmadas ou refutadas antes de
  qualquer escrita; probes executados sobre os parsers compilados):
  (a) REFUTADA — os três loaders já reusavam a infraestrutura estrita
  (arquivo regular, `nlink=1`, abertura `O_NOFOLLOW` reconferida no handle
  com dev/ino/tamanho/modo, teto de bytes, `uniqueKeys`); nenhum deles lia
  via `readFile` simples. (b) CONFIRMADA em dois pontos, corrigidos no
  ponto mínimo do parser e fixados por vetores: `parseConnectorRegistry`
  ignorava chaves TOP-LEVEL extras (o conjunto fechado valia só por item;
  agora o topo é exatamente `{version, connectors}`, como nos outros dois
  catálogos) e `safeReference` de `model-routing.ts` aceitava candidate
  com credencial userinfo (`https://user:pass@host/...` e a forma pura
  `user:pass@host/...` passavam; o padrão de credencial agora também
  rejeita segmento `segmento:segmento@`, a mesma forma que o
  `display_name` de connectors já rejeita). (c) CONFIRMADA com precisão —
  `connector list|validate` e `bridge capabilities|metrics` chamam
  `ensureStateInsideProject` antes de ler; verificado que ela só cria o
  diretório de estado se ausente (nenhum arquivo é criado/regravado),
  logo, com o estado semeado presente, o snapshot byte-idêntico é
  provável sem exercitar criação de estado sobre adulteração.
  (d) `config/autonomy-policy.yaml` e `config/skills-registry.yaml`
  seguem sem loader em `src/` (nenhum leitor somente leitura confirmado;
  famílias excluídas, como os snapshots write-only de `discovery/`).
  Modo do roteamento: `0644` versionado lê normalmente como controle
  explícito — o loader não impõe modo e nenhum candidate carrega valor
  de credencial no formato aceito; exigir `0600` seria falso positivo
  sobre o arquivo shipped, na mesma assimetria da Frente 87.
- Semânticas honestas pinadas como controles (não são fail-opens):
  `parseContextBridgeAccess` é shape-only — um grant bem-formado para par
  fantasma carrega no parser, mas todo leitor CLI resolve os dois
  workspaces no registry (habilitados) e autoriza o par exato, logo o
  grant fantasma sozinho nega o par real e, somado aos grants reais, nada
  altera; `connectors: []` e listas de ações vazias são a forma descritiva
  shipped; o mesmo `id` de conector em dois workspaces é escopado por
  workspace por desenho; `candidates: []` em todos os perfis é a forma
  shipped de `config/model-routing.yaml` e `route resolve` degrada
  explicitamente (`unresolved` impresso + exit não-zero, sem candidate
  forjado), não uma resolução falsa; um catálogo coerentemente
  re-forjado na forma exata aceita é configuração do operador,
  indistinguível para o leitor local — resíduo documentado, como nas
  Frentes 79–87.
- Validações: suíte nova isolada com 126/126 testes verdes;
  `npm run check` verde com 1277 testes na fase paralela + 40 na serial
  (1317 no total, 0 falhas, 0 skips; baseline pré-frente 1191); `bash
  ./scripts/validate-blueprint.sh` e `git diff --check` verdes no worktree
  dedicado; `package-lock.json` do `npm install` local removido sem
  commit. Nenhum teste novo sobe sandbox/git reais (fase paralela de
  `scripts/run-tests.mjs` por descoberta automática, sem registro).
- Impacto de segurança/autorização e multi-workspace: as duas correções
  são apertos fail-closed de forma em parsers locais (nenhum formato,
  nome ou lifecycle de arquivo mudou; nenhum exemplo versionado foi
  editado); nenhum grant, credencial, rede, provider, `.gubern/` real ou
  config do repositório real foi lido ou gravado — o caos rodou somente
  sobre cópias em diretório temporário de teste, e os caminhos de escrita
  dos catálogos/roteamento não foram exercitados sobre adulteração.
- Orquestração: sessão autônoma da Trilha A sem subagentes pagos —
  leitura direta do handoff (Frente 88 já exatamente definida), do estado
  git/PRs e dos três loaders, leitores CLI e suítes irmãs; probes de
  inventário executados pelo agente principal sobre os parsers
  compilados antes das correções; implementação sequencial no worktree
  dedicado (parsers, suíte, ponteiros `docs/11`/`25` e este registro),
  auditoria do diff e gates pelo agente principal. Nenhum segredo foi
  lido ou delegado.
- Riscos residuais: arquivo integralmente re-forjado com forma e
  coerência válidas permanece indistinguível (resíduo acima); condições
  de corrida entre a reconferência no handle e uma escrita local
  concorrente seguem o mesmo modelo dos demais leitores de estado
  (verificação pontual no open, sem lock); `config/autonomy-policy.yaml`
  e `config/skills-registry.yaml` seguem sem leitor (nada a fechar);
  frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 89 (caos offline sobre os artefatos publicados do Context Bridge)

- Branch: `feat/gub-015-published-artifacts-chaos`; worktree:
  `.Codex/worktrees/feat-gub-015-published-artifacts-chaos`, a partir da
  `main` integrada então vigente (`6fb162f`, Frente 88). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `src/cli.ts` e
  nenhum arquivo de `src/` foram alterados.
- Decisões de entrada e inventário (probes executados sobre os parsers e
  leitores compilados antes de qualquer escrita, sem presumir cobertura
  das Frentes 72/88): (1) mapeados os dois artefatos
  (`.gubern/bridge/capabilities.json`/`metrics.json` do produtor lidos por
  `readPublishedCapabilities`/`readPublishedMetrics`), os exemplos
  versionados `config/published-*.example.json`, os schemas
  `contracts/context-bridge-capabilities|metrics|publication.schema.json`
  e os três leitores somente leitura confirmados (`bridge capabilities`
  e `bridge metrics`, sempre JSON; `bridge brief` texto e
  `--output json`); não há escritor no repositório (o produtor publica
  fora de banda), logo nenhuma forma canônica além do schema é imposta.
  (2) caos somente sobre cópias em diretório temporário de teste, com os
  dois artefatos semeados no formato exato dos exemplos e grants exatos
  do consumidor da Frente 88. (3) nenhuma mudança de formato/nome/
  lifecycle — e, como o inventário demonstrou, nenhuma correção foi
  necessária. (4) arquivo coerentemente re-forjado segue indistinguível
  (resíduo controlado).
- Hipóteses confirmadas ou refutadas: (a) CONFIRMADA — o loader já reusa
  a infraestrutura estrita das Frentes 86–88: `lstat` de `.gubern` e de
  `.gubern/bridge` (diretórios, sem symlink, nenhum bit de grupo/outros),
  contenção por `realpath` do diretório de publicação sob a raiz do
  produtor, arquivo regular `nlink=1` sem bits de grupo/outros, teto de
  256 KiB e abertura `O_NOFOLLOW` reconferida no handle
  (dev/ino/nlink/tamanho/modo). (b) REFUTADA como fonte de fail-open — os
  parsers já são fechados: conjuntos exatos de chaves no topo e por
  métrica, `version` estritamente o número 1, `workspace_id` vinculado ao
  produtor esperado no caminho de leitura, `source_system`/`unit`/ids de
  capability e de métrica na forma `ID` estrita (credenciais embutidas
  `https://user:pass@host` e `user:pass@host` recusadas pela forma),
  enums de `classification`/`status`, timestamps de calendário válidos,
  duplicatas de capability/métrica recusadas, tetos de 64/128 itens,
  valores finitos, coerência `unavailable`×`null` e
  `period_start<=period_end`; as trocas entre os dois artefatos fecham
  pelos conjuntos de chaves. Nenhum vetor demonstrou fail-open, logo
  nenhum arquivo de `src/` mudou. (c) CONFIRMADA comando a comando —
  `bridge capabilities|metrics|brief` autorizam o par exato, leem e
  validam os artefatos e só então fazem `ensureStateInsideProject` +
  append do evento de auditoria e imprimem; sobre artefato adulterado
  falham antes de qualquer append ou stdout (provado pelo snapshot
  byte-idêntico da árvore inteira, ledger do consumidor incluído).
  (d) CONFIRMADA — o conteúdo passa por `JSON.parse` e depois pelo parser
  YAML com `uniqueKeys: true`: sintaxe apenas-YAML, âncoras, BOM, lixo
  após o JSON e aninhamento profundo são recusados pelo portão JSON, e
  chaves duplicadas (topo e dentro da métrica) são recusadas pelo parser
  YAML, ambos pinados por vetor.
- Entrega: suíte determinística de caos/recuperação offline
  (`test/published-artifacts-chaos.test.ts`, 159 testes) — estruturais
  10×2 (symlink de arquivo e dos dois diretórios do produtor, hardlink,
  teto de 256 KiB, diretório no lugar do arquivo, arquivo ausente,
  permissões do arquivo e dos diretórios), identidade/proveniência
  43×2 (truncamento, não-objetos, `version`, chaves extras/`__proto__`/
  caixa/duplicadas, `workspace_id` divergente/fantasma/malformado,
  timestamps inválidos e não canônicos além do padrão, `source_system`
  com credencial/forma inválida, `classification`, sintaxe/encoding),
  capabilities 13 e metrics 32 (campos ausentes/extras, itens inválidos,
  tetos/duplicatas, coerências de status×valor×período, troca entre os
  artefatos), exercitada por `bridge capabilities`, `bridge metrics` e
  `bridge brief` texto/JSON conforme a família. Cada vetor prova a
  leitura íntegra antes/depois, exit não-zero sob adulteração, `stdout`
  vazio, stderr sem a sentinela e a árvore do projeto de teste
  byte-idêntica (hash, modo, `nlink`, links e tamanhos).
- Semânticas honestas pinadas como controles (não são fail-opens):
  timestamps sem fração ou com 1–2 dígitos são o padrão contratual dos
  schemas (`(?:\.\d{1,3})?`) e leem normalmente, ao contrário dos
  leitores das Frentes 83–85 cujos escritores emitem `toISOString()`;
  `capabilities: []`/`metrics: []` são publicação vazia legítima (o brief
  imprime `(nenhuma)`); período unilateral e métrica `unavailable` com
  `unit`/período são permitidos pelo `oneOf` do schema (que vincula só
  status×value); `source_updated_at` posterior a `published_at` não tem
  regra de ordem no schema e é dado reportado `unverified` do produtor,
  como todos os campos; `source_system` com 64 caracteres é a fronteira
  válida do `ID`; JSON pretty-printed com newline final lê normalmente;
  artefato coerentemente re-forjado na forma exata é configuração do
  produtor, indistinguível para o leitor local — resíduo, como nas
  Frentes 79–88. `parsePublishedProjectContext` é exportado sem nenhum
  chamador de produção (somente testes o importam; verificado por grep):
  o vínculo `workspace_id`×produtor é responsabilidade de
  `readPublishedArtifact`, pinado por todos os vetores e por um controle
  unitário que documenta a ausência de vínculo no parser puro.
- Validações: suíte nova isolada com 159/159 testes verdes;
  `npm run check` verde com 1436 testes na fase paralela + 40 na serial
  (1476 no total, 0 falhas, 0 skips; baseline pré-frente 1317);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no
  worktree dedicado; `package-lock.json` do `npm install` local removido
  sem commit. Nenhum teste novo sobe sandbox/git reais (fase paralela de
  `scripts/run-tests.mjs` por descoberta automática, sem registro).
- Impacto de segurança/autorização e multi-workspace: nenhum arquivo de
  `src/`, contrato ou exemplo versionado foi alterado; nenhum grant,
  credencial, rede, provider, `.gubern/` real ou host externo foi lido
  ou gravado — o caos rodou somente sobre cópias em diretório temporário
  de teste, e nenhum caminho de escrita/publicação foi exercitado sobre
  adulteração. Os leitores do Context Bridge seguem exigindo grants
  exatos por workspace/permissão da Frente 88.
- Orquestração: sessão autônoma da Trilha A sem subagentes pagos —
  leitura direta do handoff (Frente 89 já exatamente definida), do estado
  git/PRs, de `src/context-bridge.ts`, dos handlers do bridge em
  `src/cli.ts`, dos schemas/exemplos e da suíte irmã da Frente 88; probes
  de inventário executados pelo agente principal sobre os parsers e
  leitores compilados antes da suíte; implementação sequencial no
  worktree dedicado (suíte e ponteiros `docs/11`/`25` e este registro),
  auditoria do diff e gates pelo agente principal. Nenhum segredo foi
  lido ou delegado.
- Riscos residuais: arquivo integralmente re-forjado com forma e
  coerência válidas permanece indistinguível (resíduo acima); condições
  de corrida entre a reconferência no handle e uma escrita concorrente
  do produtor no mesmo inode seguem o modelo dos demais leitores de
  estado (verificação pontual no open, sem lock); o parser combinado
  exportado sem vínculo segue disponível para testes, sem leitor de
  produção que o exerça sobre estado; frentes gated seguem pendentes de
  aprovação própria.

## Frente 98 — C3-1: estabilização determinística do flake R5/R3 do lock do Event Ledger (GUB-017, Camada 3 Bloco A) — 2026-12-16

- **Entrega:** correção da causa raiz do flake intermitente R5/R3 de contenção do Event
  Ledger somente em `src/event-ledger.ts`, com suíte nova de lock em
  `test/event-ledger.test.ts` (4 testes), contrato atualizado em `docs/18-event-ledger.md`
  e registro em `docs/43-real-worker-qualification.md` §17. Nenhum teste removido ou
  afrouxado; `docs/11`/`docs/25` não enumeravam este flake (verificado por busca) e não
  foram alterados. `scripts/validate-blueprint.sh` apenas executado, nunca editado.
- **Causa raiz (sondas pré-fix, reproduzidas antes da correção):** o lock de escrita era
  um arquivo vazio criado com `wx`, sem dono conhecido e sem retry. Sonda local: lock
  órfão vazio rejeita todo append seguinte; 8 appends concorrentes no mesmo processo
  concluíam 1 e rejeitavam 7 na hora. No R5/R3, o SIGKILL do controlador logo após a
  sessão aparecer pode pousar durante o append de `started`, deixando lock órfão
  indistinguível de escritor vivo; o `recover`/replay seguinte herdava o lock morto.
- **Correção:** o detentor grava `{pid, token, acquired_at}` no lock; o contendente
  aguarda escritor vivo até 2 s (polls de 10 ms), substitui lock órfão somente com PID
  comprovadamente morto (ESRCH; EPERM/PID reutilizado/tratado como vivo), inode e
  conteúdo estáveis em reconferência e remoção por rename verificado, e segue
  fail-closed — lock vazio/corrompido estável por >250 ms, PID vivo/próprio ou qualquer
  erro — com a mesma mensagem `Event Ledger está sendo atualizado...`. A liberação só
  remove o lock se o inode ainda é o do detentor. Durabilidade (fsync de arquivo e de
  diretório) e idempotência dentro do lock inalteradas; o conteúdo do lock é dica
  volátil de contenção, nunca autoridade sobre os dados.
- **Validações:** suíte focada `event-ledger` 9/9; `runtime-restart` verde em 5 execuções
  repetidas locais (5/5 cada); `runtime-recovery` + `runtime-effect-identity` +
  `runtime-real-bridge` em série 47/47 (o lock vazio determinístico que essas suítes
  pinam continua fail-closed, só ~250 ms mais lento por ocorrência); `npm run check`
  verde (1506 + 40 testes, 0 falhas, 0 skips); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Segurança, autorização e multi-workspace:** nenhum impacto novo — o lock continua
  local ao diretório de estado de cada workspace, sem rede, sem credencial, sem dispatch
  e sem mudança de permissão/escopo; a substituição de órfão exige prova de morte do PID
  e qualquer dúvida falha fechada. Gates humanos preservados como PENDENTE DE APROVAÇÃO
  HUMANA (GUB-012, GUB-008 fora do arranjo provado do perfil Claude Code por assinatura,
  GUB-016, integração CLI/vault do GUB-013, promoção do v2); nenhum deles aprovado,
  executado ou removido por esta frente.
- **Resíduo honesto:** SIGKILL entre o `wx` e a gravação do dono deixa lock vazio,
  indistinguível do lock simulado pelos testes determinísticos, e segue exigindo remoção
  manual após verificar que não há escritor ativo (`docs/18`); a janela residual é uma
  única escrita, contra read+hash+write+dois fsyncs antes da correção.
- **Próxima frente exata:** Frente 99 — C3-2 (`GUB-014` local: TTL e expiração
  determinística de reservas de orçamento em `route reserve|budget|consume|release`,
  fail-closed, sem preço oficial/rede/dispatch, com caos offline), conforme a fila da
  Camada 3 definida pelo operador. O pedido da Trilha B de opção de CLI em
  `runtime run|retry` para o `OwnerRuntimeExecutionHost` (quando `src/cli.ts` estiver
  livre) permanece registrado e será avaliado após o Bloco A da Camada 3.

## Trilha B — GUB-012/GUB-013 Fatia 2: grants duráveis, prova do aprovador e vault (2026-12-16)

- **Entrega:** `src/durable-connector-grants.ts` (Event Ledger como fonte da verdade; `sync()`
  antes de cada decisão aplica revogações de outros processos e invalida o cache do gateway;
  replay rejeita `connector.grant.issued` sem assinatura válida), `src/approver-signature.ts`
  (registro de chaves Ed25519, assinatura sobre o hash canônico da aprovação; interoperável com
  `openssl pkeyutl -sign -rawin`), `src/secret-vault.ts` (lease redigido, vault padrão recusa),
  `checkIssue`/`restore*` em `src/connector-grants.ts`, `docs/54`, ADR-0040.
- **Validações:** `npm run check` verde (1521 + 40, 0 falhas); blueprint verde; teste com
  revogação gravada por outro processo do sistema.
- **Sem** `src/cli.ts`, rede, OAuth, cofre real ou edição de `src/event-ledger.ts` (só import).
- **Pendente:** cofre cifrado (ADR-0004), comandos `gubern grant ...`, assinatura no
  `HumanApproval` das ações do gateway, índice incremental do `sync()`.

## Frente 99 — C3-2: TTL e expiração determinística de reservas de orçamento (GUB-014, Camada 3 Bloco A) — 2026-12-16

- **Entrega:** suporte opcional/aditivo de expiração local às reservas de orçamento em
  `src/route-budget-reservation.ts` e `src/cli.ts`, com contrato em `docs/29` (seção própria
  da Frente 99), cláusulas GUB-014 em `docs/11`/`docs/25` e suíte nova de caos offline
  `test/route-budget-ttl-chaos.test.ts` (8 testes). Nenhum teste removido ou afrouxado;
  `scripts/validate-blueprint.sh` apenas executado, nunca editado.
- **Semântica:** `gubern route reserve --ttl-seconds <s>` aceita somente inteiro de 1 a
  31536000 (validado na CLI antes de carregar o projeto/criar estado e no construtor puro).
  O registro persiste aditivamente `ttl_seconds` + `expires_at` canônico
  (`created_at + ttl`, ida-e-volta de `toISOString()` na releitura), juntos ou ausentes;
  registros legados sem os campos seguem validando e replaying byte-idênticos e o fingerprint
  v1 permanece somente sobre os campos do teto (a divergência de TTL no replay é verificada
  explicitamente: mesmo TTL devolve o `expires_at` original, TTL diferente ou
  presente/ausente em relação ao persistido falha fechado). Classificação pura e inclusiva na
  fronteira: expirada quando `expires_at <=` instante avaliado; a passagem da janela nunca
  escreve baixa, evento ou débito.
- **Fail-closed nos escritores e na projeção:** consumo no instante ou após `expires_at` é
  recusado no construtor e na loja (mesmo montado à mão — o ID do consumo não cobre
  `consumed_at`); baixa nova no instante ou após é recusada na loja (autoridade de expiração,
  pois o construtor puro não enxerga baixas persistidas), enquanto baixa persistida antes da
  expiração segue replay idempotente após a janela. `route budget` permanece somente leitura
  (zero criação de `.gubern/`, zero escrita), expõe `ttl_seconds`/`expires_at`/`expired`/
  `evaluated_at`, mantém precedência `released > expired > fully_consumed >
  partially_consumed > reserved`, conserva `remaining_amount` como restante aritmético do
  teto e declara quando expirada que esse restante está liberado e não consumível; consumo ou
  baixa timestampados no instante ou após `expires_at` fecham a projeção. Evento `route.budget_reserved`
  registra `ttl_seconds`/`expires_at` somente quando informados.
- **Validações:** suítes focadas verdes (`route-budget-reservation` + `route-budget-chaos` +
  `route-resolution` 66/66; `cli` 97/97; `writer-option-conformance` +
  `local-layers-reverification` + `remaining-catalogs-chaos` + `model-routing` 138/138;
  suíte nova de TTL 8/8); `npm run check` verde (1514 + 40 testes sobre a base da Frente 98,
  0 falhas, 0 skips; contagem final pós-rebase registrada no corpo da PR);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Segurança, autorização e multi-workspace:** nenhum impacto novo — TTL é metadado local
  ao diretório de estado de cada workspace, sem rede, sem credencial, sem preço oficial, sem
  seleção de provider/modelo e sem dispatch; expiração nunca autoriza nem executa nada,
  apenas recusa escritores e classifica em leitura. Gates humanos preservados como
  PENDENTE DE APROVAÇÃO HUMANA (GUB-012, GUB-008 fora do arranjo provado do perfil Claude
  Code por assinatura, GUB-016, integração CLI/vault do GUB-013, promoção do v2); nenhum
  deles aprovado, executado ou removido por esta frente.
- **Resíduo honesto:** a relação exata `expires_at = created_at + ttl_seconds` é exigida na
  releitura, mas o fingerprint é público e sem chave (como o v1 sempre foi): quem edita o
  estado local pode recomputar campos coerentes — a proteção é contra corrupção/divergência
  acidental, não contra editor deliberado do próprio estado, mesmo modelo das Frentes
  57/59/61. Sem avaliações retroativas: `evaluated_at` é sempre o instante da invocação.
- **Próxima frente exata:** Frente 100 — C3-3 (`GUB-014` local: estorno auditável de consumo
  de reserva de orçamento em `gubern route refund`, append-only encadeado, parcial/total sem
  exceder o efetivamente consumido, fail-closed sob reserva liberada/expirada/corrompida,
  idempotência/sequência coerente com `route consume`, reflexão em `route budget` e
  `--output json`, com testes unitários, CLI e caos offline), conforme a fila da Camada 3
  definida pelo operador. O Bloco B (C3-6/C3-7) segue condicional à Trilha B em `idle` sem
  reivindicar `scripts/validate-blueprint.sh` nem a Fatia 8 do GUB-008, e o pedido da Trilha
  B de opção de CLI em `runtime run|retry` permanece registrado para depois do Bloco A.

## Frente 100 — C3-3: estorno auditável de consumo local de reserva de orçamento (GUB-014, Camada 3 Bloco A) — 2026-12-16

- **Entrega:** `gubern route refund <perfil> --task <id> --amount <n> --currency <ISO> [--output json]`
  em `src/route-budget-reservation.ts` e `src/cli.ts`, com contrato em `docs/29` (seção própria
  da Frente 100 e emendas às seções de consumo/projeção), cláusulas GUB-014 em
  `docs/11`/`docs/25`/`README.md` e suítes novas `test/route-budget-refund.test.ts` (9 testes)
  e `test/route-budget-refund-chaos.test.ts` (15 testes). Nenhum teste removido ou afrouxado;
  `scripts/validate-blueprint.sh` apenas executado, nunca editado.
- **Semântica:** cada estorno é um registro separado append-only
  (`refund-<refund_id>.json` `0600` no mesmo `route-reservations/`), vinculado à reserva
  persistida por `reservation_id`+fingerprint v1 e encadeado por sequência própria e
  `refunded_before`/`refunded_after`, com ID determinístico
  `gubern.route-refund.v1|…` e status `refunded_unverified`. Repetir o valor é estorno
  novo, nunca replay (espelhando `route consume`): resubmeter o mesmo registro falha
  fechado porque a cadeia avançou. O total estornado nunca excede o bruto efetivamente
  consumido validado (parcial e total permitidos), a moeda normalizada deve ser a
  declarada, e a cadeia inteira de consumos e estornos é recalculada antes de cada
  escrita. Nenhum consumo é reescrito e nenhum valor é movido; um único evento
  `route.budget_refunded` (chave `route-refund:<refund_id>`) registra os totais locais.
- **Fail-closed:** reserva ausente, já liberada (`route release`) ou expirada no instante
  do estorno (`refunded_at >= expires_at`, fronteira inclusiva da Frente 99, recusada no
  construtor puro e na loja) recusam o estorno sem criar estado — nem em projeto vazio.
  Divergência de fingerprint/ecos/moeda, sequência lacunar, registro adulterado e
  estorno montado sobre instantâneo mais rico que o persistido falham fechados na loja
  antes de qualquer escrita. A CLI valida perfil, tarefa, valor, moeda e opções fechadas
  antes de ler o estado, como em `route consume`.
- **Efeito líquido:** o acumulado efetivo é líquido = bruto consumido − total estornado.
  `route consume` passa a limitar o novo consumo pelo líquido (o teto estornado pode ser
  reconsumido até o teto declarado; o bruto da cadeia pode passar do teto somente pelo
  total já estornado) e expõe `refunded_amount`/`net_consumed_amount` no JSON, no evento
  e no texto quando houver estorno. `route budget` (somente leitura) compõe os estornos,
  revalida a cadeia deles (nunca acima do bruto, nunca após a baixa nem na/após a
  expiração) e expõe `gross_consumed_amount`, `refunded_amount`, `accumulated_amount`
  líquido, `remaining_amount` e `refund_count`; consumo totalmente estornado volta ao
  restante integral permanecendo `partially_consumed` (histórico não se apaga).
  Construtor/projeção sem estornos mantêm o comportamento bruto legado byte-idêntico.
- **Validações:** suítes novas verdes (24/24); irmãs e conformidade verdes
  (`route-budget-reservation` + `route-budget-chaos` + `route-budget-ttl-chaos` +
  `route-resolution` + conformidades de escritor/ajuda/saída/contrato +
  `local-layers-reverification` 108/108; `cli` 97/97); `npm run check` verde
  (1557 + 40 testes, 0 falhas, 0 skips na corrida final — uma corrida intermediária
  exibiu 1 falha serial de probe pré-existente sob carga e outra 1 skip honesto do
  mesmo probe, ambas sem relação com o diff e verdes nas reruns integrais);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Segurança, autorização e multi-workspace:** nenhum impacto novo — o estorno é
  metadado local ao diretório de estado de cada workspace, vinculado ao par exato
  tarefa+perfil, sem rede, sem credencial, sem preço oficial, sem movimentação
  financeira, sem seleção de provider/modelo, sem dispatch e sem mudança de
  permissão/escopo; expiração/baixa continuam apenas recusando escritores e
  classificando em leitura. Gates humanos preservados como PENDENTE DE APROVAÇÃO
  HUMANA (GUB-012, GUB-008 fora do arranjo provado do perfil Claude Code por assinatura,
  GUB-016, integração CLI/vault do GUB-013, promoção do v2); nenhum deles aprovado,
  executado ou removido por esta frente.
- **Resíduo honesto:** a validação de histórico verifica os totais finais
  (estornado ≤ bruto consumido, líquido ≤ teto); a garantia de nunca exceder vale em cada
  escrita, imposta pelos escritores no momento de cada invocação — um histórico montado à
  mão com intercalação temporal impossível pode satisfazer os totais finais, mesmo modelo
  de confiança do estado local das Frentes 57/59/61/99 (o fingerprint é público e sem
  chave: a proteção é contra corrupção/divergência acidental, não contra editor
  deliberado do próprio estado). Sem avaliações retroativas: `refunded_at` é sempre o
  instante da invocação e não entra no ID do estorno.
- **Próxima frente exata:** Frente 101 — C3-4 (`GUB-015` local: TTL e expiração
  determinística de work requests no Context Bridge — `--ttl-seconds`/`expires_at`
  opcional aditivo, pedidos expirados bloqueados fail-closed para aceite/revisão positiva
  (`bridge request-review`) e conversão em plano (`bridge request-plan`), auditáveis em
  leitura somente leitura sem mutar disco, com caos offline e isolamento entre
  workspaces), conforme a fila da Camada 3 definida pelo operador. O Bloco B (C3-6/C3-7)
  segue condicional à Trilha B em `idle` sem reivindicar `scripts/validate-blueprint.sh`
  nem a Fatia 8 do GUB-008, e o pedido da Trilha B de comandos `gubern grant …`
  (integração CLI/vault GUB-012/GUB-013) permanece registrado para depois do Bloco A.

## Trilha B — GUB-016 Fatia 1: desenho do Control Plane remoto (2026-12-16)

- **Entrega:** `docs/55-remote-control-plane-design.md` e ADR-0041 (só documentação).
- **Decisões:** CP autoritativo único; workers discam por HTTPS; enrollment por convite assinado
  (esquema do ADR-0040) e uso único; requisição assinada por Ed25519 sem bearer token; lease com
  `fence` crescente persistido; worker se autoencerra antes de `ttl − margem`, CP declara
  `interrupted` após `ttl + carência`; spool com `seq` e reconnect do fluxo de eventos; eventos
  tardios só auditoria; reinício do CP mantém leases + um TTL; Temporal/PostgreSQL adiados.
- **Validações:** `npm run check` verde; blueprint verde; links conferidos.
- **Próximo:** Fatia 2 (núcleo sem rede, módulos novos, sem `src/cli.ts`). Fatia 3 precisa de
  `src/cli.ts` para comandos de operador; fatia 4 precisa de aprovação de rede do dono.
## Frente 101 — C3-4: TTL e expiração determinística de work requests no Context Bridge (GUB-015, Camada 3 Bloco A) — 2026-12-16

- **Entrega:** `gubern bridge request <producer> --workspace <consumer> --title <texto>
  [--ttl-seconds <s>] [--output json]` em `src/context-bridge-work-request.ts` e
  `src/cli.ts`, com contrato em `docs/33` (seção própria da Frente 101 e emendas às seções
  de create/requests/review/plan/limites), cláusulas GUB-015 em `docs/11`/`docs/25` e usage
  em `README.md`, schema aditivo em `contracts/context-bridge-work-request.schema.json` e
  suítes novas `test/bridge-work-request-ttl.test.ts` (9 testes) e
  `test/bridge-work-request-ttl-chaos.test.ts` (7 testes). Nenhum teste removido ou
  afrouxado — só expectativas do contrato antigo atualizadas (mensagem de opções do
  `bridge request` em `test/cli.test.ts`/`test/writer-option-conformance.test.ts` e JSON
  aditivo de `bridge requests`); `scripts/validate-blueprint.sh` apenas executado, nunca
  editado.
- **Semântica:** `--ttl-seconds` aceita somente inteiro de 1 a 31536000 (validado na CLI
  antes de carregar o projeto/criar estado, com a mesma regularidade textual da Frente 99,
  e no construtor puro). O registro persiste aditivamente `ttl_seconds` + `expires_at`
  canônico (`created_at + ttl`, igualdade exata exigida na releitura), juntos ou ausentes;
  registros legados sem os campos seguem validando e replaying byte-idênticos (o exemplo
  versionado não muda) e `request_id`/fingerprint v1 permanecem somente sobre
  par/título/status (a divergência de TTL no replay é verificada explicitamente: mesmo TTL
  devolve o `expires_at` original, TTL diferente ou presente/ausente falha fechado).
  Classificação pura e inclusiva na fronteira (`contextBridgeWorkRequestExpiredAt`:
  expirada quando `expires_at <=` instante avaliado); a passagem da janela nunca escreve
  baixa, evento ou transição. O evento `contextbridge.work_request.created` registra
  `ttl_seconds`/`expires_at` somente quando informados.
- **Fail-closed nos escritores positivos, leitura intacta:** aceite (`accepted`) novo no
  instante ou após `expires_at` é recusado na revisão orquestrada e na loja de decisões
  (quando o pedido persistido do par exato é encontrado pelo fingerprint recalculado);
  `rejected` continua registrável após a janela e replay de decisão já persistida devolve
  o original mesmo após a janela. A primeira conversão em plano de pedido expirado falha
  fechado antes de qualquer escrita ou criação de estado (`selectAccepted...` aceita o
  instante avaliado opcional, a CLI o impõe após o replay e a loja do vínculo reafirma com
  o `created_at` do link); replay de vínculo já persistido devolve `plan_replayed` sem
  reavaliar a janela. Comentários não são bloqueados (comentar não aceita nem converte).
  `bridge requests` permanece somente leitura (zero criação de `.gubern/`, zero escrita,
  zero evento), expõe `evaluated_at` e `expired` por registro, e expirados seguem
  auditáveis em `bridge requests`/`request-decision`/`request-plan-link`/`brief`.
  Campos de TTL adulterados (só um dos campos, faixa/fração/tipo, `expires_at` divergente,
  forma não canônica) fecham todas as listagens, sem afrouxar invariantes anteriores.
- **Validações:** suítes novas verdes (16/16 após correção de duas asserções dos próprios
  testes subagente — ordenação de chaves e igualdade de arrays — sem divergência de `src/`);
  irmãs verdes (`context-bridge-work-request` + `context-bridge-chaos` + `cli` +
  `writer-option-conformance` no conjunto focado de 179/179); `npm run check` verde
  (1574 + 40 testes, 0 falhas, 0 skips na corrida final — a primeira corrida expôs apenas a
  expectativa antiga da mensagem de opções em `writer-option-conformance`, corrigida);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Segurança, autorização e multi-workspace:** nenhum impacto novo — TTL é metadado local
  ao diretório de estado de cada workspace, sem rede, sem credencial, sem preço oficial,
  sem seleção de provider/modelo e sem dispatch; expiração nunca autoriza nem executa nada,
  apenas recusa aceite/conversão novos e classifica em leitura. Isolamento entre pares é
  pinado em suíte (par invertido não herda expiração nem vínculo). Gates humanos preservados
  como PENDENTE DE APROVAÇÃO HUMANA (GUB-012, GUB-008 fora do arranjo provado do perfil
  Claude Code por assinatura, GUB-016, integração CLI/vault do GUB-013, promoção do v2);
  nenhum deles aprovado, executado ou removido por esta frente.
- **Resíduo honesto:** a relação exata `expires_at = created_at + ttl_seconds` é exigida na
  releitura, mas o fingerprint é público e sem chave (como o v1 sempre foi): quem edita o
  estado local pode recomputar campos coerentes — a proteção é contra corrupção/divergência
  acidental, não contra editor deliberado do próprio estado, mesmo modelo das Frentes
  57/59/61/99. As lojas standalone de decisão/vínculo impõem a expiração quando o pedido
  persistido correspondente é encontrado; o caminho orquestrado/CLI sempre resolve o alvo
  antes. Sem avaliações retroativas: o instante avaliado é sempre o da invocação.
- **Próxima frente exata:** Frente 102 — C3-5 (`GUB-004`/`GUB-015`/`GUB-017` local:
  diagnóstico somente leitura de coerência cruzada planos ↔ vínculos do Context Bridge ↔
  reservas de orçamento ↔ Event Ledger — avaliador e comando/seção somente leitura com
  `--output json`, `read_only: true`, zero criação de `.gubern/` e zero escrita, detectando
  referências órfãs e vínculos divergentes sem auto-reparo), conforme a fila da Camada 3
  definida pelo operador. O Bloco B (C3-6/C3-7) segue condicional à Trilha B em `idle` sem
  reivindicar `scripts/validate-blueprint.sh` nem a Fatia 8 do GUB-008, e os pedidos da
  Trilha B (`gubern grant …` e opção em `runtime run|retry`) permanecem registrados para
  depois do Bloco A.

## Trilha B — GUB-016 Fatia 2a: núcleo de lease e stream do Control Plane (2026-12-16)

- **Entrega:** branch `feat/human-gub016-core`, worktree `.Codex/worktrees/human-gub016-core`.
  `src/control-plane-leases.ts`, `src/control-plane-events.ts`, `src/control-plane-frames.ts`,
  três suítes `test/control-plane-*.test.ts` (22 testes), ADR-0042 e `docs/55` §10 (Fatia 2 dividida
  em 2a entregue e 2b pendente).
- **Decisão e segurança:** fence só cresce e é persistido (fsync + rename + fsync do diretório)
  antes do retorno; renovação só antes do prazo, expiração só após `prazo + carência`; um TTL extra
  por boot, idempotente. Journal por sessão grava cada `seq` uma vez, recusa conteúdo divergente
  sem sobrescrever e valida o arquivo inteiro a cada leitura. Retomada com outro `epoch` ou fora do
  anel recebe `resync`; estouro de fila do assinante entrega um único `resync`. Corpos do worker
  com tamanho conferido antes do parse e conjunto fechado de chaves. Padrões do dossiê
  `refs/abacusai-bot-gubern-dossier.md` (itens 1.4-1.6) reimplementados em clean-room.
- **Validações:** `npm run check` verde (1579 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh`
  verde, cobertura de A4-A8 do docs/55 §12 com relógio injetado.
- **Impacto multi-workspace/autorização:** nenhum estado real de `.gubern/`, porta, segredo ou
  host tocado; `src/cli.ts`/`test/cli.test.ts` intactos. Um único processo de CP por estado (lock
  de processo fica para a Fatia 3).
- **Próximas frentes (ordem acordada com o operador):** regressão de caminhos de credencial no
  sandbox (#9 do dossiê); GUB-012/013 aprovação interativa vinculada; quota durável e classificador
  de falhas (GUB-008/014); GUB-018/022. Recomendação à Trilha A: `check-lost-work` (reuso MIT).

## Trilha B — regressão de caminhos de credencial no runtime do dono (2026-12-16)

- **Entrega:** branch `feat/human-credential-paths`. `src/credential-paths.ts` (lista de caminhos de
  credencial adaptada do abacusai-bot, MIT, aviso em `THIRD_PARTY_NOTICES.md`), auditoria do `HOME`
  dedicado no `OwnerRuntimeExecutionHost` antes de reservar quota e verificação de que os argumentos do
  `bwrap` nunca montam caminho de credencial, ancestral dele ou outro `HOME`. `docs/51` atualizado.
- **Segurança:** `.ssh`, `.gnupg`, `.aws`, tokens de CLI, `.env`, perfis de navegador e keyrings no
  `HOME` dedicado (inclusive link simbólico) recusam a execução; erro ao auditar também recusa. Só o
  login do próprio runtime (`~/.claude/`) é esperado. Sandbox padrão comprovadamente sem `HOME` montado.
- **Validações:** `npm run check` verde (1602 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** nenhum estado real, host ou credencial tocado; `src/cli.ts` e `src/sandbox-runner.ts` intactos.
  No `firmvs`, o `HOME` do usuário dedicado precisa estar limpo para a próxima execução de dono (antes de
  ligar, conferir com o dono; nada foi verificado ou alterado no VPS).
- **Próxima frente:** GUB-012/013 aprovação interativa vinculada (P2 do dossiê).

## Trilha B — GUB-012/GUB-013 Fatia 3: aprovação interativa vinculada (2026-12-16)

- **Entrega:** branch `feat/human-approval-flow`. `src/approval-flow.ts` (`DurableApprovalFlow`),
  `authorizationBindingHash` exportado do gateway, `test/approval-flow.test.ts` (7 testes),
  `docs/56-interactive-approval-flow.md` e ADR-0043.
- **Segurança:** eventos `approval.requested/decided/consumed/expired` no Event Ledger; pedido guarda só o
  hash de vínculo (pedido + política + grant + payload), linhagem e metadados; decisão exige a mesma
  linhagem e o mesmo vínculo, decisor diferente do agente e, em L4, assinatura Ed25519 do registro de
  aprovadores (reverificada no replay — decisão forjada é rejeitada); consumo de uso único por
  `action_hash` exato (idempotência do ledger, atômico entre processos); validade 30 s–15 min, sem
  "permitir sempre". Limite: decisão L3 forjada por quem já escreve no ledger não é detectável.
- **Validações:** `npm run check` verde (1609 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** nenhum estado real, rede ou CLI; `src/cli.ts` intacto. Pedido à Trilha A quando livre:
  comandos `gubern approval list/decide` sobre `DurableApprovalFlow`.
- **Próxima frente:** GUB-008/GUB-014 quota durável entre processos e classificador de falhas de provedor.

## Trilha B — quota do perfil de dono durável entre processos (2026-12-16)

- **Entrega:** branch `feat/human-durable-quota`. `src/durable-owner-quota.ts` (`DurableOwnerQuotaGate`),
  `OwnerQuotaGate.isRunning`, `OwnerQuotaController` no `OwnerRuntimeExecutionHost`,
  `test/durable-owner-quota.test.ts` (6 testes) e `docs/51` §17.
- **Decisão:** eventos `owner.quota.*` no Event Ledger com o instante do relógio da quota; o estado é
  reconstruído reaplicando-os no `OwnerQuotaGate` (regras num só lugar). Inícios concorrentes são
  ordenados pelo lock do ledger; quem perde recebe a negação. Execução órfã liberada por
  `recoverStale` (registrada); fim tardio recusado. Nunca troca de perfil, conta ou credencial.
- **Não feito (deliberado):** classificador do sinal de quota esgotada do CLI — o formato nunca foi
  observado numa execução real e não é presumido; fica pendente em docs/51 §15 até haver amostra.
- **Validações:** `npm run check` verde (1615 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** nenhum estado real, VPS ou CLI tocado; `src/cli.ts` intacto. Ligar `recoverStale` ao
  supervisor e usar o gate durável no `runtime run` dependem da CLI (Trilha A).
- **Próxima frente:** GUB-018/GUB-022 Fatia 1 (P3 do dossiê) — desenho e núcleo de rotinas e agentes
  persistentes governados.

## Trilha B — GUB-018/GUB-022 Fatia 1: rotinas governadas (2026-12-16)

- **Entrega:** branch `feat/human-routines-core`. `src/routine-schedule.ts` (cron estrito de 5 campos
  no fuso IANA, horário de verão explícito), `src/routine-guards.ts` (chave idempotente de disparo,
  pausa após 3 falhas, sobreposição, recuperação limitada, intervalo mínimo para rotina de agente,
  horário silencioso), 12 testes, docs/57 e ADR-0044.
- **Decisão:** rotina é fábrica de tarefas comuns do scheduler; autonomia fixada na criação e
  desassistida (L3/L4 viram pedido de aprovação); rotina criada por agente nasce pausada.
- **Validações:** `npm run check` verde (1627 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** só biblioteca pura e documentação; nenhum efeito em produção, `src/cli.ts` intacto.
- **Próxima frente:** registro durável de rotinas e motor de disparo (docs/57 §8 item 1).

## Trilha B — GUB-022 Fatia 2: registro durável de rotinas e motor de disparo (2026-12-16)

- **Entrega:** branch `feat/human-routine-engine`. `src/routine-registry.ts` (`DurableRoutineRegistry`,
  eventos `routine.*` com replay validado), `src/routine-engine.ts` (`RoutineEngine.tick`), 8 testes e
  docs/57 §9.
- **Decisão:** Task ID derivado da run key, tarefa gravada antes do evento e adotada no próximo tick
  após queda; sem retroativo depois de criação, aprovação ou retomada; motor só cria tarefas `queued`.
- **Validações:** `npm run check` verde (1635 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** biblioteca sem laço ativo; `src/cli.ts` e `src/task-scheduler.ts` intactos.
- **Pendente (Trilha A):** laço de tick no supervisor e CLI `gubern routine ...`.
- **Próxima frente:** gatilho por webhook assinado (docs/57 §8 item 2).

## Trilha B — GUB-022 Fatia 3: gatilho de rotina por webhook assinado (2026-12-16)

- **Entrega:** branch `feat/human-routine-webhook`. `src/routine-webhook.ts` (`handleRoutineWebhook`,
  `signRoutineWebhook`, `webhookHttpStatus`), agenda opcional e `webhook_secret_ref` no registro,
  evento `routine.triggered`, 8 testes e docs/57 §10.
- **Decisão:** HMAC-SHA256 com `routine_id` na mensagem, janela de ±5 min, nonce de uso único,
  segredo só via cofre; evento antes da tarefa para o ledger decidir disputas; corpo nunca gravado nem
  repassado à tarefa. Chaves do ledger evitam `secret`/`body` (`webhook_ref`, `delivery_digest`).
- **Validações:** `npm run check` verde (1643 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** sem endpoint HTTP ainda (Trilha A); cofre padrão `UnavailableSecretVault` recusa tudo.
- **Próxima frente:** agentes persistentes CEO/gestor sobre as rotinas (GUB-018/019, docs/57 §8 item 4).

## Trilha B — GUB-018/GUB-019 Fatia 1: agentes persistentes e delegação (2026-12-16)

- **Entrega:** branch `feat/human-agent-delegation`. `src/agent-roster.ts` (`DurableAgentRoster`),
  `src/agent-delegation.ts` (`DelegationBook`), 8 testes, docs/58 e ADR-0045.
- **Decisão:** só o patrocinador humano registra/aposenta agentes (cadastro imutável, ids não voltam);
  delegação só para subordinado direto, nunca amplia risco nem orçamento, herda restrições; evento
  antes da tarefa para o ledger decidir disputas de orçamento.
- **Validações:** `npm run check` verde (1651 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** biblioteca; sem CLI nem execução de agente ainda; `src/cli.ts` intacto.
- **Próxima frente:** montador único de prompt por tipo de execução (docs/58 §6 item 1).

## Trilha B — GUB-018/GUB-019 Fatia 2: montador único de prompt (2026-12-16)

- **Entrega:** branch `feat/human-execution-prompt`. `src/execution-prompt.ts` (`buildExecutionPrompt`,
  `ownerInstructionsAllowed`), `RuntimeStartOptions.prompt` no adapter (só v2, validado),
  `gubern-claude-worker` 0.2.0 com `task.prompt` opcional, testes (paridade byte a byte com o worker
  real), docs/58 §7 e docs/51 §18.
- **Decisão:** persona rotulada como só tom; instruções do dono só em execução supervisionada sem
  conteúdo externo; campo opcional e retrocompatível — nenhum chamador envia o prompt ainda.
- **Validações:** `npm run check` verde (1658 testes, 0 falhas; 1 flaky da CLI reportado à Trilha A),
  `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** VPS `firmvs` intocado (worker 0.1.0 lá); atualizar o worker exige aprovação explícita.
- **Próxima frente:** memória particionada por workspace e departamento (docs/58 §6 item 2).

## Trilha B — GUB-018/GUB-019 Fatia 3: memória particionada de agentes (2026-12-16)

- **Entrega:** branch `feat/human-agent-memory`. `src/agent-memory.ts` (`AgentMemory`),
  `DurableAgentRoster.sponsors`, 7 testes e docs/58 §8.
- **Decisão:** partição (domínio, workspace, departamento); agente grava só a própria, lê a própria +
  `shared`; `shared` só pelo dono patrocinador; conteúdo em arquivos 0600 com digest no ledger;
  portão de segredo; desassistida com conteúdo externo não grava; replay contra o quadro da época.
- **Validações:** `npm run check` verde (1665 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** biblioteca; sem CLI nem injeção no prompt ainda; `src/cli.ts` intacto.
- **Próxima frente:** agente dono de rotinas e conversa do CEO (docs/58 §6 item 3).

## Trilha B — CLI de governança `gubern routine` e `gubern agent` (2026-12-16)

- **Entrega:** branch `feat/human-cli-governance`. `src/cli-governance.ts`, despacho e HELP em `src/cli.ts`,
  `DurableAgentRoster.all`, 5 testes ponta a ponta e docs/57 §11, docs/58 §9.
- **Decisão:** lógica fora do `cli.ts` (só despacho); `--as <dono>` grava ator `owner`; definição por
  arquivo dentro do projeto, sem link simbólico, campos desconhecidos recusados; `list` somente leitura;
  `routine tick` é o mesmo caminho do laço do supervisor. Feito com a Trilha A parada, com aval do dono.
- **Validações:** `npm run check` verde (1670 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** novos comandos locais; nenhum comando existente mudou; tarefas de rotina ficam `queued`.
- **Próxima frente:** agente dono de rotinas e conversa do CEO (docs/58 §6 item 3).

## Trilha B — GUB-022 Fatia 5: laço de disparo das rotinas no supervisor (2026-12-16)

- **Entrega:** branch `feat/human-routine-ticker`. `src/routine-ticker.ts` (`RoutineTicker`), `onTick` no `runtime supervisor run`,
  status em `routine list`, 4 testes novos, docs/57 §12 e docs/41 §13.
- **Decisão:** reaproveita o gancho `onTick` do supervisor de backoff (processo único, lock, intervalo,
  parada graciosa); backoff intocado; só cria tarefas `queued`; falha contada no status sem derrubar o laço.
- **Validações:** `npm run check` verde (1674 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** `runtime supervisor start` passa a disparar rotinas aprovadas; nenhum comando existente mudou de contrato.
- **Próxima frente:** `gubern memory` (docs/58 §8) e depois o endpoint HTTP do webhook.

## Trilha B — GUB-019: CLI `gubern memory` (2026-12-16)

- **Entrega:** branch `feat/human-cli-memory`. `memoryCommand` em `src/cli-governance.ts`, despacho e HELP em `src/cli.ts`,
  2 testes de ponta a ponta e docs/58 §10.
- **Decisão:** dono grava/remove só na `shared` onde patrocina; `show` só para o patrocinador do agente;
  texto por arquivo (fora do histórico do shell); regras e portão de segredo seguem na biblioteca.
- **Validações:** `npm run check` verde (1676 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** novos comandos locais e opções `--domain`, `--kind`, `--agent`; nenhum contrato existente mudou.
- **Próxima frente:** endpoint HTTP do webhook de rotinas (docs/57 §10).

## Trilha B — ADR-0046: cofre cifrado em arquivo e `gubern vault` (2026-12-17)

- **Entrega:** branch `feat/human-file-vault`. `src/file-secret-vault.ts` (`FileSecretVault`,
  `createVaultKey`), `vaultCommand` em `src/cli-governance.ts`, ADR-0046, 4 testes novos.
- **Decisão:** AES-256-GCM com AAD (ref, workspace, domínio); chave mestra 0600 fora do projeto em
  `GUBERN_VAULT_KEY_FILE`; sem sobrescrita; valor só por `generate`, mostrado uma vez; ledger só metadados.
- **Operação:** worker `gubern-claude-worker` 0.2.0 instalado no firmvs com aprovação do dono (backup
  do 0.1.0 ao lado; hash conferido; `--version` ok). docs/51 atualizado.
- **Validações:** `npm run check` verde (1680 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** novo comando local e novo arquivo de estado `vault/secrets.json`; nenhum contrato existente mudou.
- **Próxima frente:** `gubern routine serve` (endpoint do webhook em loopback) usando este cofre.

## Trilha B — GUB-022 Fatia 6: endpoint do webhook `gubern routine serve` (2026-12-17)

- **Entrega:** branch `feat/human-routine-serve`. `src/routine-webhook-server.ts`, comando
  `routine serve` em `src/cli-governance.ts`, opção `--port`, 3 testes novos e docs/57 §13.
- **Decisão:** só 127.0.0.1 (internet só por proxy reverso com TLS, decisão do dono); corpo de até
  256 KiB contado na leitura; timeouts contra conexão lenta; uma entrega por vez; resposta pública sem
  motivo; segredo resolvido no `FileSecretVault`.
- **Validações:** `npm run check` verde (NNNN testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** novo comando de longa duração; nenhum contrato existente mudou. Nada foi exposto à rede.
- **Próxima frente:** agente persistente dono de rotinas e conversa do CEO (docs/58 §6 item 3).

## Frente 102 — C3-5: diagnóstico somente leitura de coerência cruzada (planos ↔ Context Bridge ↔ reservas de orçamento ↔ Event Ledger) (Camada 3 Bloco A) — 2026-12-17

- **Entrega:** PR #159 mergeada na `main` em `a1ba2cb` (squash; CI validate 22/24/26 + GitGuardian
  verdes). Arquivos novos `src/coherence-diagnostic.ts` (avaliador puro `evaluateCrossCoherence`) e
  `test/coherence-diagnostic.test.ts` (10 testes). **Sem wiring de CLI nesta frente**: `src/cli.ts`
  está em `claimed_paths` da Trilha B; a ligação `gubern coherence` já prototipada foi desligada da
  entrega e salva como patch em `.Codex/coord/c3-5-cli-wiring.patch` (130 linhas), com recado
  `[ABERTA]` em `.Codex/coord/inbox-human.md` pedindo à Trilha B para aplicá-lo quando liberar o
  path (o patch foi feito sobre a base `6691781` e pode precisar de ajuste de contexto).
- **Retomada (não reinício):** trabalho retomado do worktree da Frente 102 (base `6691781`),
  rebased sobre `origin/main` (`251f750`); as superfícies dependentes
  (`context-bridge-work-request`, `event-ledger`, `route-budget-reservation`, `task-scheduler`)
  estavam inalteradas entre base e `main`. Dois defeitos residuais corrigidos na retomada:
  (1) módulo — a chave de dedupe de eventos `route.budget_reserved` sem registro incluía
  `record.sequence`, duplicando findings da mesma reserva lógica (mesma
  `task|fingerprint|profile`); `sequence` removido, consistente com released/consumed/refunded;
  (2) teste — a fixture de plano em workspace errado diverge legitimamente também da reserva de
  orçamento do produtor, e o conjunto esperado passou a incluir
  `route_reservation_workspace_mismatch` (o módulo reporta as duas superfícies corretamente).
- **Semântica:** relatório JSON estável e determinístico (findings ordenados por chaves estáveis,
  contagens com chaves ordenadas, dedupe por chave de registro); totais verificados são globais e
  o filtro de workspace restringe apenas findings/contagens; `read_only: true` e
  `auto_repaired: false` — zero reparo, zero escrita em disco, zero criação de `.gubern/`, zero
  rede, sem importar `node:fs`. Códigos cobertos: vínculo de plano órfão (pedido/revisão/plano/
  evento de ledger ausentes), divergências de par e fingerprint, revisão rejeitada, plano em
  workspace errado, eventos `plan_created` sem vínculo deduplicados, reserva sem plano e sem evento
  de ledger, divergências reserva↔plano (workspace/risco/orçamento), registros de rota órfãos com
  `record_type` e eventos de rota sem registro (um finding por tipo, deduplicado por chave).
- **Validações:** teste focado 10/10; `npm run check` verde (typecheck + fase 1 completa + fase 2
  serial 40/40, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde (apenas executado, nunca
  editado — claimed da Trilha B); `git diff --check` limpo; `package-lock.json` e `.omc/` fora do
  commit.
- **Impacto:** nenhum contrato existente alterado; módulo aditivo, ainda sem chamador no código
  (desligamento intencional da CLI). Gates humanos preservados PENDENTE DE APROVAÇÃO HUMANA
  (GUB-012, GUB-008 fora do arranjo provado, GUB-016, integração CLI/vault do GUB-013, promoção do
  v2) — sem aprovação nem remoção por esta Trilha.
- **Próxima frente exata:** Camada 3 Bloco A CONCLUÍDO (C3-1 #138, C3-2 #140, C3-3 #141,
  C3-4 #143, C3-5 #159). Bloco B condicional: **C3-6** (rotação/arquivamento deste handoff para
  `docs/34-agent-handoff-archive.md`, mantendo aqui as últimas ~10–15 frentes + resumo executivo +
  tabela de gates humanos + orquestração) e depois **C3-7** (re-sonda de caos offline e
  conformidade sobre as superfícies locais novas da Fatia 8 do GUB-008, sem VPS/rede/credenciais) —
  executáveis SOMENTE quando `.Codex/coord/claim-human.md` estiver `status: idle` e não reivindicar
  `scripts/validate-blueprint.sh` nem a Fatia 8. No fechamento desta frente a Trilha B está ativa
  (`gubern routine serve`, claiming `src/cli.ts` e o script de blueprint) → Trilha A em checkpoint
  estável aguardando a condição do Bloco B.

## Frente 103 — C3-6: rotação e arquivamento do handoff (Camada 3 Bloco B) — 2026-12-16

- **Entrega:** `docs/34-agent-handoff.md` reduzido de 657.557 bytes e 9.472 linhas para um
  documento enxuto, com preâmbulo, resumo executivo, tabela de gates humanos, próxima frente
  exata, orquestração e os registros recentes. `docs/34-agent-handoff-archive.md` preserva o
  registro da frente GUB-003, as Frentes 2 a 87 e os registros da Trilha B intercalados, com
  índice próprio; o `README.md` passa a linkar os dois documentos.
- **Integridade:** as 7.319 linhas movidas foram conferidas byte a byte contra o handoff anterior
  à rotação; os registros da Frente 88 em diante permanecem no handoff. Nenhum registro histórico
  foi reescrito ou apagado. As referências antigas em `docs/40` a `docs/43` continuam levando ao
  handoff de entrada, que agora direciona explicitamente ao arquivo para as Frentes anteriores
  à 88.
- **Contrato de rotação:** `test/agent-handoff-rotation.test.ts` fixa o teto de 256 KiB, as
  seções obrigatórias, a ocorrência única de cada frente numerada entre handoff e arquivo e a
  preservação de todos os gates como PENDENTE DE APROVAÇÃO HUMANA. O script de blueprint recebeu
  somente os dois novos caminhos obrigatórios e foi editado com a Trilha B ociosa e sem claim do
  path.
- **Validações:** teste focado `test/agent-handoff-rotation.test.ts` 3/3 verde; `npm run check`
  verde (typecheck + fase 1 com 1696 testes + fase 2 serial com 40, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde (apenas executado, editado com a Trilha B ociosa
  sem claim do path); `git diff --check` limpo; `package-lock.json` e `.omc/` fora do commit.
- **Impacto:** mudança exclusivamente documental e de teste; nenhum módulo de runtime, contrato de
  autorização, comportamento multi-workspace, provider, rede, credencial ou host externo alterado.
- **Próxima frente exata:** **C3-7** — re-sonda de caos offline e conformidade sobre as
  superfícies locais das Fatias 1 a 8 do GUB-008, sem VPS, rede real, credenciais ou hooks
  externos, somente com a Trilha B ociosa e sem os claims proibitivos. Depois dela a Camada 3
  estará esgotada.

## Trilha B — GUB-018/GUB-019 Fatia 4: tarefa de agente executa como o agente (2026-12-17)

- **Entrega:** branch `feat/human-agent-assignment`. `src/agent-assignment.ts` (`AgentAssignments`,
  `responsibleAgent`), seção de memória no montador de prompt, `runtime run` com prompt do agente,
  `gubern agent assign`, 5 testes novos e docs/58 §11.
- **Decisão:** responsável = delegação, senão atribuição do patrocinador, senão rotina criada por agente;
  atribuição definitiva e dentro dos tetos; `runtime run` reconfere tetos, exige v2 e envia `task.prompt`;
  memória fica fora enquanto o sandbox não declara o que o runtime lê.
- **Validações:** `npm run check` verde (1701 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** tarefa sem agente roda igual a antes (prompt ausente); nenhum contrato existente mudou.
- **Próxima frente:** conversa do CEO (GUB-018) e declaração de conteúdo externo no perfil para ligar a memória.

## Frente 104 — C3-7: re-sonda de caos offline e conformidade sobre as superfícies locais das Fatias 1 a 8 do GUB-008 e o registro durável de rotinas (Camada 3 Bloco B) — 2026-12-16

- **Entrega:** PR #162 (squash). Duas suítes novas, sem alteração de `src/`:
  `test/gub008-local-chaos.test.ts` (16 testes) e `test/routine-registry-chaos.test.ts`
  (8 testes). Nenhum defeito demonstrável exigiu correção de código de produção.
- **Régua aplicada (Frentes 72 e 76 a 96):** entrada corrompida, truncada ou hostil e estado
  persistido devem falhar fechados ou ser rejeitados, sem inventar estado válido. Cobertura:
  avaliador de egress (mutações sistemáticas nunca lançam; adulteração de campo perigoso é
  negada; autoridades hostis em CONNECT são negadas), `isPublicAddress` com codificações
  alternativas/hostis, manifesto de perfil de dono, quota durável do dono (JSON inválido,
  hash adulterado, ledger truncado ou reescrito e eventos hostis rejeitados por evento sem
  derrubar o gate), normalização de mounts e auditoria de symlinks de credencial, plano de
  execução do dono (worktree/firewall/worker hostis) e settings versionados; e o
  `DurableRoutineRegistry` (replay sadio, ledger truncado, linha JSON inválida, `record_hash`
  adulterado, evento sem `routine_id`, `routine_id` duplicado, aprovação pelo criador e pausa
  de rotina não ativa).
- **Garantia de offline:** tudo roda em diretórios temporários e funções puras; nenhum
  `.gubern/` real, VPS, rede real, credencial ou hook externo é tocado, e as suítes não
  importam `node:http`, `fetch` ou `child_process`.
- **Validações:** foco 24/24 verde em `node --test` sobre o build; `npm run check` com typecheck
  e fase 1 verdes (1720/1720) e fase 2 em 39/40 — a sonda real `E12` falhou uma vez por
  indisponibilidade transitória do sandbox sob carga do host e passou 15/15 na reexecução
  isolada e verde na CI do mesmo commit (Node 22, 24 e 26); `bash
  ./scripts/validate-blueprint.sh` verde (somente executado — path reivindicado pela Trilha B);
  `git diff --check` limpo; `package-lock.json` e `.omc/` fora do commit.
- **Impacto:** somente testes e documentação; nenhum contrato de runtime, autorização,
  multi-workspace, provider, rede, credencial ou host externo alterado.
- **Próxima frente exata:** nenhuma na Camada 3 (esgotada). A Trilha A para em checkpoint
  estável, sem PR aberta, até o operador definir nova fila local ou aprovar uma frente gated
  específica. Pendência aberta para a Trilha B: aplicar `.Codex/coord/c3-5-cli-wiring.patch`
  quando `src/cli.ts` for liberado.

## Trilha B — GUB-018 Fatia 5: conversa do CEO e memória no runtime (2026-12-17)

- **Entrega:** branch `feat/human-ceo-conversation`. `src/ceo-conversation.ts` (`CeoConversations`), `gubern ceo`,
  `external_content` nos perfis runner, preparo comum do runtime com agente e memória,
  4 testes novos, fixture compartilhada e docs/58 §12.
- **Decisão:** mensagem do dono = tarefa queued atribuída ao CEO que ele patrocina; resposta = resumo do
  resultado, gravada uma vez; texto 0600 com digest no ledger; memória só com `external_content: none`;
  agente, tetos e prompt agora valem em run, retry, auto-retry e supervisor.
- **Validações:** `npm run check` verde (1705 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** campo opcional novo em runner-profiles (retrocompatível); tarefa comum roda igual a antes.
- **Próxima frente:** delegação pelo agente em execução (`gubern delegate` via proposta do worker) ou prova real da conversa no firmvs.

## Trilha B — C3-5: `gubern coherence` ligado na CLI (2026-12-17)

- **Entrega:** branch `feat/human-coherence-cli`. Patch da Trilha A (`.Codex/coord/c3-5-cli-wiring.patch`)
  aplicado sem alteração em `src/cli.ts`; `test/coherence-cli.test.ts` (3 testes: estado ausente sem
  criar nada, leitura real em texto/json sem gravar, opções inválidas falham fechado com stdout vazio).
- **Validações:** `npm run check` verde (1732 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** comando novo somente leitura; nenhum estado, evento ou reparo.

## Trilha B — prova real da conversa do CEO no firmvs (2026-12-17)

- **Entrega:** branch `docs/human-ceo-proof`; só documentação (docs/58 §12, parágrafo "Prova real").
- **Execução aprovada pelo dono:** GUBERN do VPS atualizado para `e0c2f48` com backup; CEO de teste,
  `ceo ask` e `runtime run` reais com o worker 0.2.0 e o perfil `claude-owner`; sessão `succeeded`,
  resposta gravada na conversa.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde.
- **Próxima frente:** delegação pelo agente em execução (canal de proposta do worker).

## Trilha B — GUB-019: propostas de delegação do agente em execução (2026-12-17)

- **Entrega:** branch `feat/human-delegation-proposals`. `src/delegation-proposals.ts`
  (`DelegationProposals`, `readProposalFile`), seção de delegação no montador de prompt, leitura das
  propostas ao fim de toda execução de agente, `gubern delegation list|show|approve|reject`,
  ADR-0047, docs/58 §13 e 4 testes novos.
- **Decisão:** proposta por arquivo no worktree; quem delega é o responsável pela tarefa; aplicada na
  hora com `external_content: none`, senão aguarda o dono patrocinador.
- **Validações:** `npm run check` verde (1736 testes, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde.
- **Impacto:** eventos novos `agent.delegation_proposed`/`agent.delegation_resolved`; tarefas comuns e
  agentes sem subordinados seguem iguais.
- **Próxima frente:** prova real no firmvs com um CEO e um gerente, ou execução automática de filhas aprovadas.

## Trilha B — prova real da delegação no firmvs (2026-12-17)

- **Entrega:** branch `docs/human-delegation-proof`; só documentação (docs/58 §13, parágrafo "Prova real").
- **Execução aprovada pelo dono:** VPS em `e38df13` com backup; CEO propôs delegação ao gerente `cto`,
  proposta pendente aprovada pelo dono, filha executada pelo `cto` alterando só o README.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde.
- **Coordenação:** `src/cli.ts` e `src/cli-governance.ts` liberados para a Trilha A pelo dono.
- **Próxima frente:** execução automática das filhas aprovadas (exige desenho).

## Frente 105 — C4-1: conformidade de opções/saída/HELP dos comandos `agent|routine|memory|ceo|delegation` (GUB-017, Camada 4) — 2026-12-17

- **Entrega:** suíte nova `test/governance-cli-conformance.test.ts` (5 testes) sobre os comandos de
  governança e `coherence`, nas matrizes das Frentes 90–96: leitores em projeto fresco rejeitam
  `--output`/opções estranhas sem criar estado; escritores rejeitam opção estranha, `--as` ausente/
  duplicado, `--domain`/`--workspace`/`--port` inválidos e subcomando/shape inválido sem criar
  `.gubern/`; vetores semeados (agente, rotina, nota, conversa) provam árvore idêntica sob
  `--output yaml` — inclusive `routine tick`, que executava o tick antes de validar a saída — e o
  HELP lista todos os subcomandos. Antes da correção, a suíte demonstrava 3 falhas: `.gubern/`
  criada antes da validação nos escritores e em subcomando desconhecido, e `--output` tardio em
  `memory show`/`ceo thread` mascaredo pelo erro de entidade.
- **Correção mínima (escopo expandido em relação à proposta somente-testes porque `src/cli.ts` foi
  liberado pela Trilha B no merge do #165):** `assertGovernanceInvocation` em `src/cli-governance.ts`
  espelha as checagens sintáticas que os handlers já faziam primeiro e `governanceCommand` em
  `src/cli.ts` a executa (após carregar o registro de workspaces, sem escrita) antes de
  `ensureStateInsideProject`/`assertStateInsideProjectReadOnly`; `routine tick` valida `--output`
  antes de disparar. Nenhuma mensagem muda; precedência nova apenas para combinação de opção
  inválida com entidade/arquivo inválido (erro de opção vence, fail-closed na fronteira). `vault`
  fica fora da validação prévia (gate GUB-012; C4-3).
- **Resíduo honesto:** arquivo inexistente/fora do projeto e entidade inexistente em escritor de
  governança seguem conferidos nos handlers, depois da preparação de estado (`.gubern/` pode ser
  criada nesses vetores, sem evento, plano ou nota); o HELP não ganhou exemplos novos para
  `agent register`/`memory`/`ceo` além das linhas de comando já existentes.
- **Validações:** `npm run check` verde sobre a base pós-#168 (1741 testes na fase
  paralela + 40 na fase serial, 0 falhas), `bash ./scripts/validate-blueprint.sh` verde,
  `git diff --check` limpo. Suítes vizinhas focadas verdes antes do gate completo. O comando
  `delegation` do #167 entrou no validador prévio e nos vetores na mesma frente.
- **Impacto de autorização/multi-workspace:** nenhum novo poder, grant ou efeito; somente ordenação
  de validação local antes da preparação de estado. Partições e patrocínio seguem conferidos nas
  bibliotecas como antes.
- **Próxima frente exata:** Frente 106/C4-2 (ver "Próxima workstream exata").

## Frente 106 — C4-2: caos offline do estado persistido de `CeoConversations`/`AgentMemory` (Camada 4) — 2026-12-17

- **Entrega:** suíte nova `test/agent-state-chaos.test.ts` (27 testes, somente testes, sem
  rede/provider) em diretórios temporários: baselines saudáveis (thread/notas legíveis, arquivos
  de texto em 0600, ledger sem conteúdo de mensagem/nota/resposta); ausência, corrupção JSON,
  oversize (64 KiB/16 KiB) e afrouxamento de permissão (0644/0640) dos arquivos de ask/reply/nota
  marcados `tampered` sem devolver o texto; symlink para cópia externa idêntica recusado; texto
  adulterado e forja com digest reprocessado localmente recusados pela âncora do ledger; matrizes
  de replay forjado — `ceo.asked` (`not_owner`, `malformed`, `out_of_order`, `duplicate_task`,
  `conversation_mismatch`), `ceo.replied` (`not_system`, `unknown_turn`, `duplicate_reply`),
  `memory.written` (`outside_own_partition`, `owner_writes_shared_only`, `not_sponsor`,
  `unknown_agent`, `malformed`) e `memory.deleted` (`unknown_note`, `outside_own_partition`) —
  todos rejeitados sem mutar o estado válido; escrita autorizada com digest divergente e arquivo
  plantado omitida como `tampered`; ledger truncado diverge numa instância já sincronizada e
  `record_hash` adulterado falha a abertura.
- **Correção em `src/`:** nenhuma. Nenhum vetor demonstrou fail-open; a suíte prova ainda que uma
  nota com cara de credencial, forjada de forma coerente (digest válido no ledger e no arquivo),
  é recusada pelo portão de carga `assertNoteAllowed` em `AgentMemory.loadNote`.
- **Resíduo honesto:** arquivo coerentemente re-forjado com forma e digest válidos no ledger
  segue indistinguível sem âncora externa (resíduo herdado das suítes irmãs de caos);
  `readText`/`loadNote` não verificam `nlink` nem o modo de diretórios pais — qualquer desvio aí,
  porém, continua barrado pelo digest do ledger ou omitido como `tampered`, sem devolver conteúdo
  adulterado. A corrida entre `lstat` e leitura sem lock permanece como nas suítes irmãs.
- **Validações:** suíte nova verde em duas execuções direcionadas (27/27) e dentro do gate
  completo; `npm run check` verde (typecheck, build e suíte `node:test`, 0 falhas; fase serial
  40/40), `bash ./scripts/validate-blueprint.sh` verde, `git diff --check` limpo.
- **Impacto de autorização/multi-workspace:** nenhum. Mudança somente em testes; patrocínio,
  partições de memória e pertencimento a workspace seguem conferidos nas bibliotecas como antes,
  sem alteração de fronteira entre tenants/workspaces. `vault` segue fora até a C4-3, sob o gate
  GUB-012.
- **Próxima frente exata:** Frente 107/C4-3 (ver "Próxima workstream exata").
## Frente 106-AUTO — C4-3: caos offline do cofre cifrado e do endpoint de webhook (GUB-012, Camada 4) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, um dia de sprint após a C4-1 (Frente 105).
  A C4-2 permanece com a sessão interativa da Trilha A (PR #170 aberta à data deste registro);
  nenhum arquivo dela foi tocado (`test/agent-state-chaos.test.ts`, `src/ceo-conversation.ts`,
  `src/agent-memory.ts`) e a "Próxima workstream exata" da C4-2 não foi reescrita. `claim-human`
  (Trilha B) estava `idle` com `claimed_paths: []`.
- **Entrega (somente testes, nenhum `src/` alterado):** suíte nova
  `test/vault-webhook-chaos.test.ts` (16 testes) sobre o cofre cifrado em arquivo (ADR-0046) e o
  endpoint `gubern routine serve` (só loopback), tudo em diretórios temporários e porta efêmera em
  127.0.0.1, com valores sintéticos — nenhum segredo real, rede externa ou cofre do operador.
  Vetores do cofre: arquivo truncado/vazio/não-JSON/versão errada/`entries` malformado/campo
  ausente/domínio ou workspace inválido/arquivo acima de 4 MiB recusam em `list`/`resolve`/`put`/
  `remove` sem sobrescrever os bytes corrompidos e sem evento no ledger; flip de um caractere em
  ciphertext, tag ou IV, flip dos rótulos workspace/domínio e troca integral de entradas entre refs
  do mesmo escopo nunca devolvem valor (AAD); symlink no lugar de `secrets.json`, diretório no
  lugar do arquivo e permissão 0640 falham fechados; chave mestra em maiúsculas, com newline dupla,
  truncada, estendida, não-hex, vazia, como diretório ou dentro do estado é recusada, e
  `createVaultKey` nunca sobrescreve a existente; lease descartado e cofre descartado não entregam
  nada, mutação do buffer dentro de `lease.use` não contamina o valor guardado e leases são cópias
  independentes; matriz de `put` inválido (ref/workspace/domínio/owner/valor vazio/valor acima de
  16 KiB/não-Buffer/duplicado) sem mudança de estado nem de ledger, com as fronteiras exatas
  aceitas (16 KiB, ref de 128 caracteres) e rotação por remove+put; oito escritores concorrentes
  em duas instâncias serializam pelo lock e a corrida pela mesma ref tem exatamente um vencedor,
  com o ledger conferindo o total; lock órfão de processo morto é recuperado e lock de processo
  vivo recusa com "Cofre ocupado" sem criar a entrada; `UnavailableSecretVault` sempre recusa e o
  vault em memória copia o buffer do chamador. Vetores do webhook (unidade e HTTP real):
  fronteira exata de ±300 s aceita e ±301 s recusado como `stale_timestamp`, formatos de timestamp
  malformados recusados, assinatura em maiúsculas/truncada/com prefixo errado/zero à esquerda
  recusada, corpo e nonce adulterados após assinar recusados, nonce curto/com espaço/longo demais
  e routine_id fora do formato recusados como `malformed`, reutilização cruzada de assinatura entre
  duas rotinas que compartilham o mesmo segredo recusada (a mensagem amarra o `routine_id`),
  rotina pausada recusa `inactive` e volta a disparar após resume, corpo de exatamente 256 KiB
  dispara e 256 KiB+1 recusa mesmo validamente assinado, replay pelo nonce (idêntico ou com corpo
  novo validamente assinado) recusado e quatro entregas idênticas em paralelo disparam exatamente
  uma vez com um único evento `routine.triggered`; integração com o cofre real em arquivo — entrada
  adulterada, segredo em outro workspace, ref ausente e cofre descartado recusam como
  `secret_unavailable` sem criar tarefa, e o arquivo restaurado volta a verificar (a entrega
  seguinte barra apenas como `busy`, pela run aberta do controle); no servidor HTTP, método errado
  (405), caminho com barra final/dupla/extra/percent-encoded (404), ausência de cabeçalhos,
  assinatura forjada, cabeçalho de assinatura duplicado e query string sem assinatura recusam com
  corpo público genérico sem vazar o motivo, corpo acima do limite é recusado declarado (413) e em
  fluxo chunked sem chegar ao handler, e a entrega válida seguinte dispara normalmente.
- **Fail-open:** nenhum vetor demonstrou fail-open; por isso nenhum `src/` foi alterado, conforme o
  gate GUB-012 desta frente. **Resíduo honesto:** JSON nem sequer parseável no arquivo do cofre faz
  `JSON.parse` vazar o `SyntaxError` cru em vez de `FileVaultError` — continua fail-closed (recusa
  total, bytes preservados, nenhum evento), mas a taxonomia de erro é inconsistente; fica registrado
  para eventual frente própria de endurecimento, sem correção oportunista nesta frente somente-testes.
- **Impacto de autorização/multi-workspace:** nenhum poder novo, grant ou efeito; somente leitura
  comportamental em diretórios temporários. As partições por workspace/domínio do cofre e o
  escopo da resolução do segredo do webhook são exercitados como fronteiras de recusa
  (`secret_unavailable`/`scope_denied` convertidos), sem afrouxar validação alguma.
- **Validações:** suíte nova 16/16 e vizinhas (`file-secret-vault`, `secret-vault`,
  `routine-webhook`, `routine-webhook-server`) 17/17; `npm run check` verde (exit 0; 1757 testes
  na fase paralela + 40 na fase serial, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Próxima frente exata desta fila:** C4-4 — resíduo da C4-1: escritores de governança
  (`agent|routine|memory|ceo|delegation`) sem criar estado prematuro quando arquivo/entidade
  inexistente é conferido depois de `ensureStateInsideProject` (GUB-017); `vault` fora (gate
  GUB-012). A C4-2 segue em paralelo na sessão interativa e não deve ser tocada por esta fila.

## Frente 107-AUTO — C4-4: escritores de governança sem estado prematuro sob arquivo/entidade inexistente (GUB-017, Camada 4) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, após a C4-3 (Frente 106-AUTO, PR #171).
  A C4-2 permanece com a sessão interativa da Trilha A (PR #170 aberta à data deste registro);
  nenhum arquivo dela foi tocado (`test/agent-state-chaos.test.ts`, `src/ceo-conversation.ts`,
  `src/agent-memory.ts` — só importados) e a "Próxima workstream exata" da C4-2 não foi reescrita:
  este registro é append-only. `claim-human` (Trilha B) estava `idle` com `claimed_paths: []`, e
  `src/cli.ts`/`src/cli-governance.ts` constam liberados para a Trilha A no inbox da Trilha B.
- **Entrega:** sonda somente leitura `assertGovernanceTargetsExist` em `src/cli-governance.ts`,
  chamada por `governanceCommand` em `src/cli.ts` após `assertGovernanceInvocation` e antes de
  `ensureStateInsideProject`/`assertStateInsideProjectReadOnly` (`vault` fora, gate GUB-012).
  Arquivo: `assertProjectFile` extraído de `readProjectFile` preservando cada mensagem; a sonda
  confere existência/localização/tipo sem ler o conteúdo. Entidade: só o caso inexistente é
  lançado na sonda, com a mensagem idêntica à do handler — `agent retire` (`roster.get`),
  `agent assign` (formato, agente ativo, patrocinador e plano via `getTaskPlan`, na mesma ordem
  do handler), `routine approve|pause|resume` (`registry.get`), `delegation approve|reject`
  (formato + `proposals.get`), `memory remove` (presença derivada dos eventos
  `memory.written`/`memory.deleted` do ledger, por não haver getter público de nota) e `ceo ask`
  (arquivo; conversa via eventos `ceo.asked`, ou CEO resolvido pelo roster: nenhum/mais de um
  ativo do dono no workspace). Qualquer outra recusa segue nos handlers, inalcançável sem estado
  já existente; leitores, `routine tick` e `routine serve` não sondam. Nenhuma biblioteca em
  `src/` foi alterada e nenhuma mensagem mudou; a precedência nova é apenas entre recusas
  simultâneas (inexistência vence), como na C4-1 para opções. HELP ganha exemplos executáveis de
  `agent register`, `memory write` e `ceo ask` no bloco `Example:`.
- **Testes:** `test/governance-cli-conformance.test.ts` ganha duas suítes — vetores frescos
  (arquivo ausente/fora do projeto nos quatro escritores com `--file` e entidade inexistente nos
  alvos, sempre com árvore idêntica) e semeados (os mesmos vetores com estado criado, mais o
  caminho saudável) — e asserções dos exemplos novos no HELP. Antes da correção, o vetor fresco
  e o HELP falhavam; o semeado já passava (`ensureStateInsideProject` é no-op com estado
  existente) e segue pinado. `test/help-exit-conformance.test.ts` semeia
  `agent-definition.yaml`/`note.md`/`message.md` e substitui `<owner-id>`, para executar os
  exemplos novos do bloco `Example:` na fixture íntegra.
- **Resíduo honesto:** recusas de conteúdo ou de segunda ordem seguem nos handlers depois da
  preparação de estado — YAML malformado, campo desconhecido ou workspace desabilitado dentro
  do arquivo de definição, id duplicado, patrocínio de `memory write` (autorização, não
  existência), conversa de outro dono/workspace ou CEO aposentado em `ceo ask`, proposta já
  decidida ou não patrocinada, rotina em estado errado e tetos/atribuição prévia em
  `agent assign`. Em projeto fresco, esses vetores ainda podem criar `.gubern/` antes de
  recusar (sem evento, plano ou nota).
- **Impacto de autorização/multi-workspace:** nenhum poder novo, grant ou efeito; somente a
  ordenação de uma sonda somente leitura (as bibliotecas abrem o ledger sem criá-lo) antes da
  preparação de estado, fail-closed. Partições e patrocínio seguem conferidos nas bibliotecas.
- **Validações:** suítes focadas verdes (conformidade 7/7, help-exit 11/11 e vizinhas de
  governança; uma falha do flake conhecido "status rico" sob carga paralela, verde isolada 6/6
  e no gate completo); `npm run check` verde (typecheck limpo; 1759 testes na fase paralela +
  40 na fase serial, 0 falhas, exit 0); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Próxima frente exata desta fila:** C4-5 — diagnóstico de coerência cobrindo agentes, rotinas,
  memória e delegação (GUB-017, somente leitura em `src/coherence-diagnostic.ts`). A C4-2 segue
  em paralelo na sessão interativa e não deve ser tocada por esta fila.

## Frente 108-AUTO — C4-5: diagnóstico de coerência cobrindo agentes, rotinas, memória e delegação (GUB-017, Camada 4) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, após a C4-4 (Frente 107-AUTO, PR #172).
  A C4-2 permanece com a sessão interativa da Trilha A (PR #170 aberta à data deste registro):
  `test/agent-state-chaos.test.ts`, `src/ceo-conversation.ts` e `src/agent-memory.ts` não foram
  tocados (só importados), e a "Próxima workstream exata" da C4-2 não foi reescrita — este registro
  é append-only no fim do arquivo. `claim-human` conferido em `idle` antes de editar, push e merge.
- **Entrega:** `evaluateCrossCoherence` (`src/coherence-diagnostic.ts`) ganha a seção
  `agent_surface` e 19 códigos estáveis novos, derivados somente dos eventos já verificados do
  ledger e dos planos já carregados (replay leve do quadro: primeiro `agent.registered` vale,
  `agent.retired` posterior marca), sem abrir nenhuma superfície nova e sem copiar
  objetivo/persona/título/texto para a saída: atribuição de tarefa a agente
  inexistente/aposentado/sem plano/workspace divergente (`agent.task_assigned`); delegação
  executada e proposta de delegação de/para agente inexistente ou de outro workspace, com
  tarefa mãe/filha sem plano (`agent.delegated`, `agent.delegation_proposed`); rotina criada por
  agente inexistente/aposentado/de outro workspace e rotina cujo workspace não consta no registry
  (`routine.created` × `knownWorkspaceIds` opcional); escrita de memória do ator agente
  inexistente ou de outro workspace (`memory.written` — escrita histórica de agente depois
  aposentado é legítima e não é achado); conversa do CEO com agente inexistente ou de outro
  workspace (`ceo.asked`, deduplicada por conversa/agente). Achados novos carregam `agent_id` e,
  conforme a superfície, `routine_id`, `proposal_id`, `note_id` ou `conversation_id`; o filtro de
  workspace segue posterior à validação e os totais conferidos permanecem globais. Saída JSON
  estável com `read_only: true` e `auto_repaired: false` preservados.
- **CLI:** `gubern coherence` carrega os ids do registry quando o arquivo existe (ausência só
  desliga a checagem rotina→workspace; com `--workspace`, a recusa a workspace fora do registry
  segue intacta e registry corrompido continua fail-closed), inclui as contagens da superfície de
  agentes na saída em texto e atualiza a linha do HELP. Nenhum estado é criado ou escrito: o
  diagnóstico continua abrindo somente os carregadores somente leitura já existentes.
- **Testes:** `test/coherence-diagnostic.test.ts` ganha 6 testes (superfície coerente sem achados
  com contagens exatas; vetores de atribuição; vetores de delegação/proposta; vetores de rotina
  inclusive registry desligado sem `knownWorkspaceIds`; memória/conversa CEO com deduplicação e
  histórico aposentado legítimo; filtro de workspace + não vazamento de texto);
  `test/coherence-cli.test.ts` ganha asserção de `agent_surface` no JSON; suíte nova
  `test/coherence-agents-chaos.test.ts` (2) exercita a CLI de ponta a ponta com eventos válidos
  na cadeia apontando para agentes/tarefas/workspaces inexistentes, provando códigos estáveis,
  ausência de vazamento de persona/objetivo/título/digest, filtro por workspace e snapshot do
  estado inalterado.
- **Validações:** suítes focadas verdes (coerência diagnóstico+CLI+caos 21/21;
  help-exit-conformance verde); `npm run check` verde (typecheck limpo; 1767 testes na fase
  paralela + 40 na fase serial, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de escrita, nenhuma
  concessão e nenhuma mudança de autorização; o diagnóstico apenas lê artefatos locais já
  validados e nunca copia conteúdo. Divergência de workspace entre superfícies vira achado
  nomeado em vez de acesso cruzado silencioso. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** nenhuma frente restante na fila da Camada 4 desta sessão
  (C4-3 ✓ PR #171, C4-4 ✓ PR #172, C4-5 ✓ esta frente); a C4-2 segue na sessão interativa da
  Trilha A (PR #170). Parada em checkpoint estável até nova definição do operador ou aprovação
  humana de frente gated específica.

## Frente 109-AUTO — C5-0: integração da PR #170 (C4-2, Frente 106) sobre a main pós-C4-5 — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, fila da Camada 5 definida pelo
  operador em 2026-12-17 (~12:10). `claim-sprint` e `claim-human` conferidos em `idle` (sem
  `claimed_paths`) e nenhum worktree da C4-2 existia, conforme a condição da C5-0. Worktree
  exclusivo `.Codex/worktrees/c5-0-c4-2` na branch `feat/c4-2-agent-state-chaos`.
- **Entrega:** rebase do único commit da PR #170 (`1e68340`, base `d1a0420`/PR #169) sobre
  `origin/main` em `0b9796f` (PR #173). O conflito único em `docs/34-agent-handoff.md` foi
  resolvido preservando todos os registros: a Frente 106 (C4-2) antecede 106-AUTO, 107-AUTO e
  108-AUTO, todos intactos, com as edições de topo da C4-2 auto-mergeadas. `test/agent-state-chaos.test.ts`
  ficou byte-idêntico ao head `1e68340` (diff vazio); nenhum `src/` foi alterado.
- **Correção colateral mínima:** ao integrar 106 e 106-AUTO no mesmo arquivo, o gate completo
  acusou `Frente 106: 2 ocorrências` em `test/agent-handoff-rotation.test.ts`, que contava só o
  número. A contagem passou ao rótulo completo (`\d+(?:-AUTO)?`): duplicidade continua falha por
  rótulo e a cobertura numérica 2..maior frente segue exigida; nenhum registro foi removido ou
  renomeado para acomodar a contagem.
- **Validações:** suíte da C4-2 verde 27/27 isolada e 30/30 somada à rotação (3/3);
  `npm run check` final verde (typecheck limpo; 1794 testes na fase paralela + 40 na serial,
  0 falhas) — corridas intermediárias honestas: a 1ª falhou só no S12 de probe sob carga
  (`runtime-backoff-supervisor`, isolado 14/14 e verde na 2ª corrida) e a 2ª falhou só na
  rotação descrita acima; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de autorização/multi-workspace:** nenhum poder novo, grant ou efeito; entrega
  somente-testes + documentação sobre código já mergeado, sem rede/provider. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração
  CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-1 — flake "status rico" (GUB-017):
  `test/cli-ergonomics-observability.test.ts` (~linha 261) falha sob carga paralela e passa
  isolado; reproduzir sob concorrência, achar a causa raiz e corrigir de forma determinística
  sem remover o teste, sem `skip`, sem só aumentar timeout e sem afrouxar asserções.
## Frente 110-AUTO — C5-1: flake "status rico" eliminado na causa (GUB-017) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, fila da Camada 5 definida pelo
  operador em 2026-12-17 (~12:10). `claim-sprint` e `claim-human` em `idle` (sem
  `claimed_paths`) antes e depois; worktree exclusivo `.Codex/worktrees/c5-1-status-flake`
  na branch `feat/c5-1-status-rich-flake`. Nenhum `src/` alterado.
- **Causa raiz (provada, não hipotetizada):** em `test/cli-ergonomics-observability.test.ts`,
  o teste "status rico" comparava o relatório `alerts` de `gubern status --output json`
  com o de `gubern alerts --output json` removendo apenas `evaluated_at`. As duas
  invocações são sequenciais e cada uma captura o seu `new Date()`; os avaliadores
  (`evaluateOperationalAlerts`, `summarizeSourceFreshness`) derivam
  `age_seconds`/`observed_age_seconds`/`received_age_seconds` como piso em segundos
  entre o carimbo persistido e esse instante. Cruzada a fronteira de 1s entre as duas
  avaliações — provável sob a carga da fase paralela, rara isolado — as idades diferem
  legitimamente e o `deepEqual` falha. Sonda determinística pré-fix (mesma fixture rica,
  sleep de 1,2s entre as chamadas): `age_seconds` 30296315 → 30296316 com todo o resto
  byte-idêntico. Não era relógio do sistema, ordem de testes, estado compartilhado nem
  timeout: era a premissa "mesmo segundo" embutida na asserção.
- **Correção (somente teste, sem afrouxar):** helper `normalizeAlertsByOwnClock` confere
  cada campo de idade presente exatamente contra o `evaluated_at` do próprio relatório
  (mesma fórmula dos avaliadores), pina a presença de cada campo por alerta e mantém o
  `deepEqual` integral de todo o restante (totais, contagens, demais campos de cada
  alerta). Regressão sintética determinística no mesmo teste: dois relatórios a 1,2s de
  distância com idades diferindo de 1 normalizam iguais; uma idade adulterada (99) é
  recusada com erro nomeado. Nenhum `skip`, nenhum timeout alterado, nenhuma asserção
  removida — a comparação ficou mais forte (idades agora conferidas contra o próprio
  relógio de cada relatório, não só por igualdade mútua).
- **Validações:** suíte focada 6/6 verde; 10 cópias paralelas do teste "status rico" sob
  hogs de CPU 10/10 verdes pós-fix (pré-fix, nesta máquina sem saturação da suíte
  completa: 8 cópias paralelas e 6 execuções sob hogs verdes — a reprodução ao vivo
  depende da saturação dos ~1800 testes; o mecanismo está provado pela sonda).
  `npm run check` final verde (typecheck limpo; 1794 paralelos + 38 seriais, 0 falhas,
  2 skips honestos de probe) — a 1ª corrida completa falhou só no probe de sandbox da
  fase serial (teto `--nproc` do UID consumido por hogs de CPU residuais desta própria
  sessão, já encerrados; verdes na reexecução). `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; entrega somente-testes
  sobre comportamento já mergeado, sem rede/provider e sem tocar gates. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-2 — resíduo da C4-4: recusas de segunda ordem
  sem estado prematuro (GUB-017): checagens puras e somente leitura (parse/shape/
  existência/estado lido sem criar o ledger) movidas para antes da preparação de estado
  SOMENTE onde demonstradas; autorização permanece onde está, com a mesma ordem e
  mensagens. Testes primeiro em `test/governance-cli-conformance.test.ts` ou suíte própria.

## Frente 111-AUTO — C5-2: recusas de segunda ordem dos escritores de governança sem estado prematuro (GUB-017, Camada 5) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, fila da Camada 5 definida pelo
  operador em 2026-12-17 (~12:10), após a C5-1 (Frente 110-AUTO, PR #174). `claim-sprint`,
  `claim-sprint-auto` (claim próprio desta sessão) e `claim-human` conferidos antes de editar:
  Trilha B e sessão interativa em `idle`, `claimed_paths` vazios; `docs/58` não reservado.
  Worktree exclusivo `.Codex/worktrees/c5-2-second-order` na branch
  `feat/c5-2-second-order-refusals`.
- **Entrega:** a sonda somente leitura `assertGovernanceTargetsExist` (`src/cli-governance.ts`)
  passa a lançar também as recusas de segunda ordem que são puras ou somente leitura, na mesma
  ordem e com a mesma mensagem do handler, antes de `ensureStateInsideProject` (`vault` fora,
  gate GUB-012): conteúdo das definições — parse YAML (`readDefinitionFile`), campo desconhecido
  (`pick`), workspace desabilitado no arquivo (`assertWorkspace`), forma do perfil
  (`validateAgentProfile`) e da rotina inteira (`validateRoutineDefinition`, com o template e a
  recusa `Rotina sem template.`); corpo puro — nota (`assertNoteAllowed`, exportado e reusado) e
  mensagem do CEO (`assertMessage`, agora exportado de `ceo-conversation.ts` sem mudar a função);
  estado lido sem criar o ledger — id duplicado de agente/rotina, proposta já decidida, rotina em
  estado errado (`Rotina não aguarda aprovação.`/`Pausa inválida.`/`Retomada inválida.`), agente já
  aposentado na aposentadoria repetida, e em `agent assign`: atribuição prévia, tarefa de
  delegação com responsável, plano não atribuível e tetos (`ceilingRejection` exportado e reusado).
  Onde o handler confere patrocínio antes da recusa de estado (assign, register `not_sponsor`,
  delegation), a sonda replica essa ordem com a mensagem idêntica — o handler continua sendo a
  imposição e repete cada checagem; nenhuma biblioteca mudou de comportamento (única edição fora de
  `cli-governance.ts`/`cli.ts` é o `export` de `assertMessage`).
- **Resíduo honesto:** seguem só nos handlers, alcançáveis apenas com estado já existente (sem
  criação prematura em projeto fresco): hierarquia/limites do quadro no registro (CEO duplicado,
  gerente inválido, tetos acima do chefe, limite de agentes/rotinas), dono e workspace da conversa
  continuada e CEO aposentado em `ceo ask`, patrocínio de escrita da memória (`assertCanWrite`),
  aprovador inválido/igual ao criador em `routine approve` e texto de proposta adulterado na
  aprovação de delegação.
- **Testes:** `test/governance-cli-conformance.test.ts` ganha duas suítes — uma fresca (YAML
  malformado nos dois escritores com definição, campo desconhecido, workspace `off` dentro do
  arquivo, papel inválido, patrocinador divergente no registro, rotina sem template/sem objetivo,
  tipo de nota inválido, texto vazio e com cara de credencial, mensagem vazia/do CEO com credencial;
  sempre com a árvore idêntica) e uma semeada (ids duplicados, rotina em estado errado nos três
  verbos, atribuição saudável + já atribuída + teto excedido + plano `running`, proposta rejeitada
  e redecisão recusada com a ordem patrocínio-antes-de-estado pinada, aposentadoria repetida).
  Antes da correção, a suíte fresca falhava provando a criação de `.gubern/` (diff da árvore);
  a semeada já passava e segue pinada.
- **Validações:** suíte focada 9/9 verde (pré-fix: fresca vermelha por mutação da árvore);
  vizinhas verdes (delegation-proposals/agent-assignment/routine-registry/agent-memory/
  ceo-conversation/agent-roster, cli-governance/agent-delegation/cli); `npm run check` verde com
  exit 0 (1796 testes na fase paralela + 40 na serial, 0 falhas); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo, grant ou efeito;
  somente a antecipação de recusas puras/de leitura já existentes, fail-closed, com mensagens e
  ordem preservadas; patrocínio segue conferido nas bibliotecas e repetido nos handlers. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-3 — re-sonda de caos do estado persistido de propostas
  de delegação e de atribuição (GUB-019/GUB-017, somente testes): verificar o que
  `test/delegation-proposals.test.ts` e `test/agent-assignment.test.ts` já cobrem (adulteração,
  replay, forja, ausência, permissão de arquivo, ledger reescrito) e cobrir só lacunas reais em
  suíte nova, em diretórios temporários, sem rede/provider.

## Frente 112-AUTO — C5-3: re-sonda de caos do estado persistido de propostas de delegação e de atribuição (GUB-019/GUB-017, Camada 5) — 2026-12-17

- **Entrega:** suíte nova somente de testes `test/delegation-assignment-chaos.test.ts` (7 testes,
  diretórios temporários, sem rede/provider). Nenhum `src/` alterado: nenhum vetor demonstrou
  fail-open; todas as lacunas re-sondadas já eram fail-closed e ficaram pinadas.
- **Cobertura pré-existente verificada (não refeita):** `test/delegation-proposals.test.ts` —
  parse fechado/limitado/do arquivo de propostas, symlink do arquivo de entrada, aplicação
  automática e modo de aprovação com dono patrocinador, texto adulterado no `objective`,
  resubmissão conflitante, resoluções forjadas por agente e `auto` em proposta de aprovação;
  `test/agent-assignment.test.ts` — persona/tetos na execução, patrocinador único, teto de risco,
  agente desconhecido, uso inválido, atribuição definitiva, drift de custo do plano, aposentadoria,
  forjas por agente e por outro dono em replay, dono por rotina de agente;
  `test/agent-delegation.test.ts` — delegação direta, orçamento compartilhado, corrida concorrente
  e forja com `actor_mismatch`; `test/agent-state-chaos.test.ts` (C4-2) cobre as conversas do CEO
  e a memória particionada, não propostas/atribuições.
- **Lacunas reais cobertas pela suíte nova:** texto persistido da proposta adulterado em campo
  não-objetivo (`to_agent`), ausente, com modo `0644`, trocado por symlink de cópia idêntica e
  com JSON corrompido — nos cinco casos `approve` responde `rejected/text_tampered` sem criar
  tarefa filha e o `details` devolve texto nulo, com a entrada do ledger intacta e o arquivo
  nascendo `0600`; eventos `agent.delegation_proposed` forjados em replay (`not_agent` por ator
  dono e por ator ≠ `from_agent`, `agent_not_active`, `id_mismatch`, `malformed` por modo fora
  do enum, `duplicate` com digest divergente — a primeira versão vale e aprova); eventos
  `agent.delegation_resolved` forjados (`not_sponsor` por outro dono, `auto` pelo dono,
  `outcome` malformado, `unknown_proposal`, `already_resolved`); ledger truncado divergindo em
  instâncias vivas de propostas e de atribuições; eventos `agent.task_assigned` forjados
  (`invalid_task`, `malformed`, `agent_inactive`, `workspace_mismatch`, `already_assigned` e
  atribuição anterior ao registro do agente); `assign()` recusando tarefa filha de delegação e
  precedência do delegado no `responsibleAgent` mesmo havendo `task_assigned` forjado válido no
  ledger; `assign()` recusando plano em estado não atribuível (cancelado, com envelope e
  `last_transition` coerentes) e `currency_mismatch` fail-closed no `responsibleAgent`.
- **Validações:** suíte nova 7/7 e vizinhas verdes (delegation-proposals, agent-assignment,
  agent-delegation — 20/20 no conjunto focado); `npm run check` verde (fases paralela e serial
  completas, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum comportamento, permissão ou
  autonomia alterado — somente testes; as superfícies persistidas de propostas e atribuições
  seguem fail-closed nos vetores re-sondados. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C5-4 — desenho (somente documentação) da execução
  automática das filhas aprovadas (GUB-019): nova seção em `docs/58-persistent-agents-and-delegation.md`
  e ADR novo com status **Proposto** (quem dispara, de qual estado, tetos/orçamento, patrocínio e
  aprovação humana, idempotência, falhas, auditoria no Event Ledger, kill switch, fora de escopo),
  implementação marcada `PENDENTE DE APROVAÇÃO HUMANA`; conferir antes o `claim-human.md` para
  `docs/58`. Não implementar código.

## Frente 113-AUTO — C5-4: desenho (somente documentação) da execução automática das filhas aprovadas (GUB-019, Camada 5) — 2026-12-17

- **Contexto de coordenação:** sessão headless da Trilha A, última frente da fila da Camada 5
  definida pelo operador em 2026-12-17 (~12:10), após C5-0..C5-3 (Frentes 109-AUTO..112-AUTO).
  `claim-human`, `claim-sprint` e `claim-sprint-auto` (claim próprio) conferidos antes de editar:
  Trilha B e sessão interativa em `idle`, `claimed_paths` vazios; `docs/58` não reservado.
  Worktree exclusivo `.Codex/worktrees/c5-4-auto-delegation` na branch
  `feat/c5-4-auto-delegation-design`.
- **Entrega (somente documentação, nenhum `src/`, nenhum teste alterado):** nova seção em
  `docs/58-persistent-agents-and-delegation.md` (nova §14) e ADR-0048 novo com status **Proposto**
  (registrado também em `docs/adr/README.md` e na lista obrigatória de
  `scripts/validate-blueprint.sh`). O desenho cobre: quem dispara (duas etapas desligadas por
  padrão — comando explícito do operador reusando `runtime run`, depois fase no tick do supervisor
  local single-instance, só com a primeira provada); de qual estado (filha de delegação `queued`
  com proposta aplicada, rechecagem fail-closed de hierarquia/workspace/tetos/quota no despacho);
  tetos e orçamento (rechecados no despacho, limites por tick/concorrência propostos, retry vigente);
  patrocínio e aprovação humana preservados (modos do ADR-0047 intactos; `waiting_approval` L3/L4
  segue esperando ADR-0043; despacho automático não aprova proposta); idempotência (evento com id
  determinístico de proposta+tarefa, recuperação de dispatch de docs/37); falhas fail-closed
  deixando a filha `queued` para o operador; auditoria proposta `agent.delegation_dispatched` com
  replay recusando forja/duplicado/teto divergente; kill switch desligado por padrão (workspace +
  global) sem migração ao desligar; fora de escopo explícito (modos ADR-0047, tetos §3, tarefas não
  filhas, GUB-016, promoção do `v2`, P8, aprovação automática de qualquer portão). Implementação
  marcada `PENDENTE DE APROVAÇÃO HUMANA` no ADR e na §14; aceite do ADR é pré-condição de qualquer
  frente de implementação, cujos critérios (caos offline do despacho, zero mudança com o interruptor
  desligado) estão registrados na §14.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo;
  `npm run check` verde (nenhum `src/`/`test/` tocado — relatório na entrega da sessão).
- **Impacto de segurança/autorização e multi-workspace:** nenhum comportamento, permissão ou
  autonomia alterado — desenho somente; o estado vigente segue ADR-0047 ("nada roda sozinho").
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`), e a
  implementação desenhada nesta frente soma-se a essa lista até aprovação humana explícita.
- **Próxima frente exata desta fila:** nenhuma — C5-0..C5-4 concluídas. Fila da Camada 5 esgotada;
  parada em checkpoint estável até nova definição do operador (frente gated específica aprovada ou
  nova fatia local definida). Não há PR aberta desta sessão após o merge desta frente.

## Frente 114-AUTO — C6-01: testes diretos de local-records/durable-fs e recusa fail-closed de travessia e regex com estado (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Entrega:** suíte direta nova `test/local-records.test.ts` (8 testes) para `readPrivateJsonRecords`
  (antes só exercitado indiretamente por suítes de consumidores) e ampliação de
  `test/durable-fs.test.ts` (+2 testes: rejeição de symlink/ausente/vazio e sequência temp+rename+sync
  sem resíduo). Correção mínima fail-closed em `src/local-records.ts`, provada pela sonda antes do fix:
  1) `childDirectory` com separador/`..`/absoluto (ex.: `'../outside'`) lia registros FORA do estado
  local — o `join` normaliza e o check de caminho canônico passava; agora qualquer nome que não seja
  um segmento único é recusado antes do `realpath` (todos os chamadores atuais passam nomes simples
  conferidos: bridge rotas/reservas, reports, gate-checks, reviews, runtime-sessions, runs);
  2) padrão de id com flag `g`/`y` carregava `lastIndex` e descartava registros válidos em silêncio —
  o teste roda sempre a partir de `lastIndex = 0`.
- **Cobertura pinada:** registros válidos e diretório filho ausente (`[]`); travessia
  (`../outside`, `a/../recs`, `..`, `.`, vazio, absoluto, barra final, backslash) recusada; regex `/g`
  sem descarte; permissões amplas de diretório/arquivo, arquivo symlink, hardlink (`nlink != 1`),
  subdiretório `.json` e diretório filho symlink recusados; JSON truncado/vazio/NUL/inválido com
  mensagem estável; fronteira exata de tamanho (`maxBytes` passa, `maxBytes+1` recusa); nomes
  não-JSON/não-correspondentes ignorados com irmão válido, irmão correspondente corrompido falha;
  limite agregado de 16 MiB; `syncDirectory` rejeita symlink para diretório, caminho ausente, vazio e
  arquivo (escrita atômica temp+rename+fsync dos escritores segue coberta pelas suítes de caos
  indiretas, sem vetor novo demonstrado).
- **Validações:** focadas 11/11 (pré-fix a sonda provou a travessia lendo `{"x":9}` fora do estado e o
  descarte pela regex `/g`; pós-fix ambas recusadas/corretas); vizinhos consumidores verdes
  (runner-runs-chaos, context-bridge-chaos, route-budget-chaos, gate-review-chaos,
  execution-report-chaos, runtime-session-chaos — 269/269); `npm run check` verde;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o leitor de registros
  locais deixa de aceitar caminho filho fora do estado e deixa de descartar registros por estado da
  regex do chamador — fail-closed, sem mudança para os chamadores atuais. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-02 — `src/audit-gaps.ts`: diagnóstico sobre ledger
  corrompido/forjado/truncado nunca escreve, nunca lança erro cru, achados estáveis
  (verificar antes `git grep -l audit-gaps test/` e as suítes de Event Ledger/auditoria).

## Frente 115-AUTO — C6-02: diagnóstico de lacunas sobre ledger forjado/corrompido sem erro cru (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/audit-gaps.test.ts` (5 testes —
  vazio/consistente, par plano↔criação com dedupe, mismatches de workspace, sessão v2 sem
  start/exceção v1/órfãs, filtro + não-vazamento + não-mutação); `test/event-ledger-chaos.test.ts`
  fecha o leitor `ledger gaps` (exit 1, stdout vazio, estado byte-idêntico, sem vazamento de
  sentinela) sob toda corrupção/truncamento/forja da cadeia persistida, inclusive com hash
  recomputado; `test/runtime-session-chaos.test.ts` fecha o mesmo leitor sob sessão persistida
  corrompida; `test/operational-alerts.test.ts` consome o relatório indiretamente.
- **Lacuna real provada por sonda (direta, antes do fix):** `evaluateAuditGaps` lançava
  `TypeError` cru ("Cannot read properties of null/undefined …") para entradas estruturalmente
  impossíveis — coleções nulas, entrada nula de plano/sessão/registro, registro sem `event` e
  `payload` nulo/ausente em evento `started` forjado. Via CLI esses formatos já falhavam fechados
  nos carregadores; a superfície direta, porém, vazava erro cru de runtime, contra a régua da C6-02.
- **Entrega:** correção mínima fail-closed em `src/audit-gaps.ts` — coleções ausentes e entradas
  nulas/sem evento lançam `Error` estável PT ("Entradas inválidas para o diagnóstico de lacunas
  de auditoria."), nunca `TypeError`; `payload` não-objeto em `started` é tratado como ausente
  (mesma tolerância já vigente para ids não-string) e vira achado `start_event_without_session`
  sem `session_id`, em vez de lançar. Nenhum descarte silencioso de fonte: descartar um plano/
  sessão/registro mascararia lacunas no diagnóstico. Suíte nova `test/audit-gaps-chaos.test.ts`
  (8 testes): erro estável sem `TypeError` em 9 formatos impossíveis (vermelhos pré-fix, junto
  com o caso de payload nulo); `started` forjado sem `session_id` utilizável (ausente, vazia,
  numérica, payload nulo/string) e sem workspace/correlação; criação forjada sem `correlation_id`
  utilizável com dedupe por `sequence`; duplicados divergentes first-wins determinísticos
  (criação, plano, sessão v1/v2) com contadores incluindo duplicados; tipo de evento exato
  (`accepted` com payload de start não cobre a sessão; caixa diferente é ignorada); canário de
  payload/objetivo nunca vaza; filtro de workspace exclui achado sem workspace; estabilidade sob
  reversão das três coleções, sem mutação da entrada e dedupe sob inundação (1200 forjas → 2
  achados); CLI com plano persistido truncado fecha `ledger gaps` (exit 1, stdout vazio, stderr
  estável, estado byte-idêntico).
- **Validações:** focadas 13/13 (audit-gaps + nova) e vizinhas 35/35 (operational-alerts,
  coherence-diagnostic); pré-fix os 2 testes do hardening falhavam (sonda + reversão do `src/`);
  `npm run check` exit 0 (1821 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o diagnóstico segue
  somente leitura, sem backfill e metadata-only. A única mudança de comportamento é em entradas
  que os carregadores já rejeitam antes da comparação (erro estável em vez de `TypeError` cru na
  superfície direta) e no payload não-objeto de `started` forjado, que passa a ser relatado como
  achado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-03 — `src/ledger-trace.ts`: mesma régua da C6-02 para o
  rastreio do ledger (verificar antes `git grep -l ledger-trace test/`; a camada persistida já é
  coberta por `test/event-ledger-chaos.test.ts`, leitor `trace` incluso — cobrir só lacunas reais
  da superfície direta/do filtro).


## Frente 116-AUTO — C6-03: rastreio do ledger sobre registros forjados sem erro cru (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/ledger-trace.test.ts` (5 testes —
  seleção exata em ordem com contadores/duração derivada, correlação desconhecida/vazia,
  `unscoped` e evento único, timestamps inválidos/decrescentes, validação do ID);
  `test/event-ledger-chaos.test.ts` fecha o leitor `ledger trace` (exit 1, stdout vazio,
  estado byte-idêntico, sem vazamento) sob toda corrupção/truncamento/forja/reencadeamento
  da cadeia persistida, inclusive com hash recomputado; o loader
  `validateAndVerifyRecords` já garante forma/tipos dos registros persistidos.
- **Lacuna real provada por sonda (direta, antes do fix):** `evaluateLedgerCorrelationTrace`
  lançava `TypeError` cru para entradas estruturalmente impossíveis — coleção nula/ausente/
  string, registro nulo/sem evento, evento nulo e `correlation_id` não-string da consulta.
  Pior: evento correspondente forjado com `actor` nulo/ausente/sem campos, `actor.id` numérico,
  `event_type` numérico, `sequence` string, `recorded_at` numérico ou `occurred_at` nulo
  produzia projeção silenciosamente corrompida (ex.: `first_recorded_at: 123`,
  contadores `"undefined:undefined"`), violando os tipos declarados da saída.
- **Entrega:** correção mínima fail-closed em `src/ledger-trace.ts` — coleção não-array e
  qualquer registro sem evento-objeto lançam `Error` estável PT ("Registros inválidos para o
  ledger trace."), antes de qualquer seleção (nada é descartado para montar rastreio parcial);
  `correlation_id` não-string da consulta cai na validação estável já existente; campos
  projetados de evento correspondente (`sequence` finita, `event_type`/`occurred_at`/
  `recorded_at` string, `actor` objeto com `type`/`id` string não-vazios) com tipo impossível
  lançam o mesmo erro estável. Campos não lidos de eventos não correspondentes seguem sem
  validação (ator nulo forjado fora da correlação não derruba o rastreio) e `workspace_id`
  não-string/vazio segue `unscoped`, como antes. Suíte nova `test/ledger-trace-chaos.test.ts`
  (10 testes): erro estável sem `TypeError` nos formatos impossíveis e nas 20 forjas de campo
  (vermelhos pré-fix, junto com o caso de entrada que lançava deixando-a byte-idêntica);
  exatidão da igualdade (caixa, espaço nas bordas do evento forjado, NFC×NFD nunca casam;
  espaço interno casa exatamente); workspace tolerante; ordem da entrada preservada como dada
  (sequências fora de ordem não são reordenadas; duração por posição, nunca por relógio),
  contadores com chaves ordenadas e estabilidade sob reversão; bordas de duração (último
  timestamp inválido, fração de 0,5s); inundação de 1200 forjas com contadores exatos, sem
  vazamento de payload/canário e sem mutação da entrada (inclusive a saída adulterada).
- **Validações:** focadas 24/24 (nova + `ledger-trace` + `event-ledger`) e vizinhas 83/83
  (`event-ledger-chaos`, `audit-gaps` ×2, `operational-alerts`); pré-fix os testes de
  hardening falhavam (sonda + suíte vermelha antes do `src/`); `npm run check`, blueprint e
  `git diff --check` na entrega da sessão.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o rastreio segue
  somente leitura, metadata-only e sem inferência de correlação. A única mudança de
  comportamento é em entradas que o loader já rejeita antes da projeção no caminho
  persistido (erro estável em vez de `TypeError` cru ou saída corrompida na superfície
  direta); nenhum chamador atual afetado (CLI consome só registros verificados).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-04 — `src/recovery-inspection.ts` (verificar antes
  `test/recovery-locks-chaos.test.ts` e `git grep -l recovery-inspection test/`; cobrir só
  lacunas reais). `docs/34` com ~216 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.

## Frente 117-AUTO — C6-04: inspeção de recuperação direta sem erro cru do SO (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/recovery-locks-chaos.test.ts`
  exercita a inspeção via CLI (`recovery plan`, `alerts`, `doctor`): conteúdo das três espécies
  de lock (degradação sem campos forjados), dano estrutural com um filho/espécie por vetor,
  arquivos estranhos ignorados, diretórios de lock ausentes e a re-forja coerente como resíduo
  documentado; `test/runtime-recovery.test.ts` (N8) importa `inspectRecoveryState` uma vez;
  `validateRuntimeAttemptChains` já é coberto direto e via reader `alerts` em
  `test/runtime-session-chaos.test.ts` — cadeia quebrada já fecha a inspeção, não refeito.
- **Lacuna real provada por sonda (direta, antes do fix):** erros crus do SO atravessavam
  `inspectRecoveryState` com caminho absoluto em inglês — `ENOENT` cru do `lstat` para
  diretório de estado ausente (inclusive string vazia), `EACCES` cru do `lstat`/`scandir` para
  estado e diretórios de lock em `0000`, e `EACCES` cru vindo dos `list*Records` via
  `Promise.all` (`runtime-sessions` em `0000`). Todos os demais vetores sondados já falhavam
  fechados ou degradavam corretamente (estado arquivo/symlink/permissões amplas, barra final,
  pai symlink; matriz symlink/hardlink/permissões/diretório/teto por espécie de lock; fronteira
  de 16 KiB; nome de arquivo em caixa alta; `pid` inteiro inseguro; `operation: 'recover'`) —
  pinados sem mudança de comportamento.
- **Entrega:** correção mínima fail-closed em `src/recovery-inspection.ts` — todo erro do SO
  (inclusive o propagado pelos leitores de registros na composição) vira `Error` estável em
  português, sem caminho (`Diretório de estado local não encontrado.` / `inválido ou ilegível`,
  `Diretório local de locks … ilegível`, `Arquivo de lock inválido…` /
  `Lock mudou durante a leitura…`, `Estado local não pôde ser inspecionado.`); o único código
  preservado é o `ENOENT` do diretório de estado, contrato de `loadRecoveryDiagnosis` em
  `src/cli.ts` (distingue estado ausente de ilegível) — `doctor`/`alerts`/`status` mantêm a
  semântica idêntica. Suíte nova `test/recovery-inspection.test.ts` (43 testes): superfície do
  diretório de estado (10), leituras saudáveis `available`/`empty` por espécie sem escrita,
  variante `recover`, caixa alta, `pid` inseguro, fronteira exata de 16 KiB (16384 degrada,
  16385 fecha) (5), matriz estrutural por filho — symlink/arquivo/permissões amplas/`0000` —
  mais o teto de entradas em `runtime-locks` (13), matriz estrutural por espécie —
  symlink/hardlink/permissões amplas/diretório/teto — com snapshot byte-idêntico (15);
  pré-fix, exatamente os 7 testes da classe erro cru estavam vermelhos.
- **Validações:** focados `recovery-inspection` + `recovery-locks-chaos` + `runtime-recovery`
  114/114; `npm run check` exit 0 (1874 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; a inspeção segue
  somente leitura e nunca escreve. A única mudança de comportamento é a forma do erro em
  caminhos que já falhavam fechados (mensagem estável sem vazar caminho absoluto, em vez de
  erro cru do SO na superfície direta). Gates humanos preservados `PENDENTE DE APROVAÇÃO
  HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-05 — `src/runtime-cost-report.ts` (relatórios de
  execução malformados/adulterados, somas e arredondamento determinísticos; NUNCA inventar
  preço oficial; verificar antes `git grep -l runtime-cost-report test/`).
  `docs/34` com ~220 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.


# Arquivo de handoffs rotacionados (verbatim)

## Frente 118-AUTO — C6-05: relatório de custo de runtime determinístico e fail-closed sem coerção (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/runtime-cost-report.test.ts`
  (5 testes — agregação por workspace/moeda com rótulo `unverified`, ausências honestas,
  filtro de workspace, vazio/sem mutação e fail-closed básico); `test/cli.test.ts`
  exercita o leitor `runtime cost` (texto/JSON, filtro, flags estranhas, moeda corrompida
  persistida); `test/runtime-session-chaos.test.ts` já fecha o leitor sob sessões
  persistidas corrompidas; `test/cli-ergonomics-observability.test.ts` compara o custo do
  `status` rico com o comando irmão. O carregador de sessões (`src/runtime-session.ts`) já
  confere `typeof` em custo/moeda — a lacuna era só a superfície direta do construtor.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) coerção silenciosa dos
  campos de padrão — `workspace_id` ausente/`null`/numérico/objeto com `toString` e
  `currency` objeto passavam porque o regex coage a string (`"undefined"` e `"null"`
  casam o padrão de workspace), produzindo relatório com tipos corrompidos;
  `workspaceId` do filtro `null`/numérico/objeto idem (escopo vazio com `complete: true`
  fabricado); (2) coleção não-array lançava `TypeError` cru (`sessions is not iterable`),
  string virava sessões-caractere e entrada `null`/buraco lançava `TypeError` cru;
  (3) somas fora da faixa — tokens somando acima de `MAX_SAFE_INTEGER` viravam imprecisos
  e `estimated_cost` `1e308 + 1e308` virava `Infinity` no total; (4) soma monetária
  dependente da ordem de entrada (`[1e16, 1, 1]` ≠ `[1, 1, 1e16]` em ponto flutuante),
  apesar de o teste nominal afirmar igualdade sob reversão para valores exatos.
  Já eram corretos e foram só pinados: campos inteiros/custo com tipo errado (sem coerção
  numérica), `-0` aceito como zero reportado (paridade com o carregador), validação de
  sessões fora do escopo do filtro, ausência de vazamento de texto estranho ao relatório.
- **Entrega:** correção mínima fail-closed em `src/runtime-cost-report.ts` — coleção
  não-array, opções não-objeto e entradas não-objeto lançam `Error` estável em português
  (nunca `TypeError` cru nem descarte silencioso); `workspace_id`, `currency` e filtro
  conferidos como string antes do regex (mesma semântica do carregador, sem novo poder);
  totais inteiros conferidos a cada soma (`Number.isSafeInteger`) e soma monetária
  conferida finita a cada parcela, ambas com a mensagem estável do campo; soma monetária
  por moeda em ordem canônica ascendente dos valores (determinística sob permutação, sem
  arredondamento e sem preço inventado — continua `unverified`/`worker_reported`/
  `official_billing: false`). Suíte nova `test/runtime-cost-report-chaos.test.ts`
  (9 testes): coleções/opções/entradas estruturalmente impossíveis; matriz de coerção de
  workspace/filtro/moeda; tipos impossíveis de todos os campos de uso; overflow de totais
  inteiros e monetários com a fronteira segura exata válida; invariância por permutação
  com oráculo independente; zeros/`-0`; validação fora do escopo e não-vazamento;
  entrada congelada, inundação de 1200 sessões e mutação da saída sem envenenar reruns.
  Pré-fix, 7 dos 9 testes novos falhavam (sonda + suíte vermelha antes do `src/`).
- **Validações:** focados `runtime-cost-report` + nova 14/14 e vizinha
  `runtime-session-chaos` 43/43; `npm run check`: 1883 paralelos verdes e, na rodada
  serial, 38/40 — S12 (`runtime-backoff-supervisor`) e E12 (`runtime-effect-identity`)
  falharam por contenção de probe bwrap/prlimit do host sob carga, verdes isolados na
  rerun (S12 1/1; E12 3/3), flake já documentado nas frentes anteriores;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o relatório
  segue uma projeção pura, somente leitura e metadata-only sobre sessões já carregadas,
  sem consultar preço, rede ou dispatch e sem tocar autorização. A única mudança de
  comportamento é (a) entradas que o carregador já rejeita antes da agregação no caminho
  persistido passarem a falhar fechadas também na superfície direta, em vez de produzir
  relatório corrompido ou `TypeError` cru; (b) totais fora da faixa segura e somas
  monetárias que transbordam passarem a falhar fechadas em vez de `Infinity`/imprecisão;
  e (c) o total monetário por moeda deixar de depender da ordem de entrada. Nenhum
  chamador atual afetado (a CLI consome só registros validados pelo carregador).
  Objetos hostis com getters que lançam não são representáveis no JSON persistido que
  alimenta o caminho real. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-06 — `src/operational-alerts.ts` (entradas
  extremas/malformadas, limiares nas bordas, determinismo; verificar antes
  `git grep -l operational-alerts test/`). `docs/34` com ~227 KB < 300 KB: a rotação
  C6-25 não dispara nesta passagem.

## Frente 119-AUTO — C6-06: alertas operacionais fail-closed e determinísticos também nos empates (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/operational-alerts.test.ts`
  (6 testes — vazio/contagens, stale além do limiar, locks presente/stale, agregado de
  lacunas e códigos de fonte, ordem determinística nominal, relógio/limiar inválidos);
  `test/cli-ergonomics-observability.test.ts` compara `alerts` com o `status` rico via CLI
  sobre estado real. A lacuna era só a superfície direta do avaliador sob entradas
  malformadas/extremas e empates de ordenação.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `TypeError` cru para
  entrada nula/string, `now` não-`Date` (inclusive objeto falso com `getTime`), coleções
  não-iteráveis e entradas nulas; (2) coleção string contada como sessões-caractere e
  fontes-caractere fabricando `source_future_dated` sem campos; (3) status de fonte
  desconhecido (`unknown`, `FRESH`, número, objeto) rotulado `source_future_dated`;
  (4) `gaps.total_gaps` `NaN`/negativo/objeto suprimindo o alerta de auditoria em silêncio
  e `"2"`/`0.5`/`Infinity`/`2^60` produzindo saída corrompida, com `counts_by_code`
  por referência (mutação externa vazava para a saída); (5) `started_at` numérico ou objeto
  com `toString` coagido por `Date.parse`; (6) empates de chave (mesma sessão/fonte/lock com
  status, idade ou metadado divergentes) mantendo a ordem de entrada — saída dependente da
  permutação. Já corretos e apenas pinados: idade exatamente no limiar não é stale (fronteira
  `>`), piso de segundos, limiares 1 e 31_536_000 nas bordas, idades futuras/extremas exatas.
- **Entrega:** correção mínima fail-closed em `src/operational-alerts.ts` — validações
  prévias, antes de qualquer alerta: entrada e coleções-objeto/`runtime`/`runner`/`locks`/
  `sources` com o erro estável `Entradas inválidas para os alertas operacionais.` (nunca
  `TypeError` cru); `now` como `Date` real (mesma mensagem temporal vigente); status
  conferidos contra os enums dos produtores (sessão de runtime conforme o carregador de
  `runtime-session.ts`, runner, espécie/metadado de lock, status de fonte
  `fresh|stale|future-dated`); identificadores e timestamps como string (opcionais só os que
  o contrato já declara opcionais), idades de fonte inteiras seguras; `total_gaps` inteiro
  seguro ≥ 0 e soma de `counts_by_code` (inteiros seguros ≥ 0) exatamente igual ao total —
  relatório adulterado não suprime nem fabrica o alerta; `counts_by_code` copiado para a
  saída. Ordenação canônica estendida a todos os campos restantes (strings, números e
  último recurso JSON canônico), determinística sob qualquer permutação inclusive nos
  empates. Nenhuma validação de formato novo (ids seguem copiados como persistidos; o
  carregador é a autoridade de formato). Suíte nova `test/operational-alerts-chaos.test.ts`
  (12 testes); pré-fix, 10 falhavam (sonda + suíte vermelha antes do `src/`). Correção
  colateral de fixture em `test/operational-alerts.test.ts`: o status terminal da sessão
  de teste era `completed` (domínio do runner; o carregador de sessões de runtime só admite
  `succeeded` etc.) — trocado para `succeeded`, intenção do teste ("terminal ignorado")
  preservada.
- **Validações:** focados `operational-alerts` (nova+existente) +
  `cli-ergonomics-observability` 24/24; `npm run check` verde (1895 paralelos + 39/40
  seriais com 1 skip honesto de probe, 0 falhas; corrida completa repetida apenas para
  capturar o exit code, ambas verdes — sem flake de probe nesta passagem);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Sonda pós-fix:
  zero `TypeError` cru nos vetores e empates idênticos sob reversão.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; os alertas
  seguem composição pura e somente leitura sobre diagnósticos já validados, sem escrever,
  sem transicionar nada e sem tocar autorização. A única mudança de comportamento é
  entradas que os carregadores/produtores já rejeitam no caminho persistido passarem a
  falhar fechadas também na superfície direta, em vez de `TypeError` cru, coerção silenciosa
  ou saída dependente da ordem de entrada. Nenhum chamador atual afetado (a CLI consome só
  diagnósticos validados). Objetos hostis com getters que lançam não são representáveis no
  JSON persistido que alimenta o caminho real (mesma nota das Frentes 115–118-AUTO). Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-07 — `src/execution-prompt.ts` (saída
  determinística e limitada; nunca inclui segredo, caminho de credencial ou conteúdo
  externo não declarado — `external_content` do perfil; texto hostil não escapa dos
  delimitadores; verificar antes `git grep -l execution-prompt test/`). `docs/34` com
  ~233 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.


## Frente 120-AUTO — C6-07: prompt de execução determinístico, limitado e sem forja de seção (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/execution-prompt.test.ts`
  (5 testes — tarefa simples byte a byte, persona/teto de turnos, instruções do dono só em
  supervisionada sem leitura externa, recusas básicas, memória só sem leitura externa);
  `test/claude-worker.test.ts` pina a paridade byte a byte com o `build_prompt` do worker na
  tarefa simples; `test/ceo-conversation.test.ts` cobre a memória entrando no prompt só para
  perfil `external_content: none`. A lacuna era a superfície direta do montador sob entradas
  malformadas/hostis.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `TypeError` cru para
  entrada nula, `task` ausente/nulo, `constraints` string (`.map` inexistente), entrada nula
  de memória/delegação, `owner_instructions` numérico; (2) `reads_external_content` ausente
  liberava memória e instruções do dono (`!undefined`), e modo desconhecido caía no cabeçalho
  de supervisionada; (3) campos interpolados de agente (`role`/`agent_id`/`department_id`/
  `max_turns`) e de delegação (todos) fora de qualquer checagem — segredo, caminho de
  credencial, quebra de linha forjando seção e coerção via `toString` passavam ao prompt;
  (4) caminhos de credencial em texto livre (`~/.ssh/id_rsa`, `~/.aws/credentials`,
  `~/.config/gh/...`, `.env` solto) passavam pelo `SUSPICIOUS`; (5) evasões do portão de
  segredo que o `agent-memory.ts` já recusava (`ghp_`/`sk-`/`xoxb-`, `senha:`), mais chaves
  `AKIA...`; (6) texto multilinha forjando cabeçalhos de seção (`Objective:`, `Owner standing
  instructions ...`, `When finished, reply ...`) em persona/objetivo/constraints/nota, e
  título de nota com quebra de linha. Já corretos e apenas pinados: determinismo, não-mutação
  da entrada (inclusive congelada) e limites por campo/total. `reports` string iterava
  caracteres produzindo linhas com `undefined` interpolado.
- **Entrega:** correção mínima fail-closed em `src/execution-prompt.ts` — guardas estruturais
  prévias com erro estável em português (nunca `TypeError` cru): entrada/`task` objeto,
  `mode` nos dois valores, `reads_external_content` booleano, `constraints`/
  `acceptance_criteria` arrays (objetivo e critérios com trim não-vazio, espelhando o
  `task-scheduler.ts`; constraints seguem podendo ser vazias como no produtor), agente e
  delegação objetos com teto de turnos espelhando o roster (`MAX_AGENT_TURNS`), nota objeto;
  portões `memoryAllowed`/`ownerInstructionsAllowed` estritos (`=== false`); campos
  interpolados de linha única conferidos (sem controle/quebra, sem segredo/caminho/forja,
  tetos por campo) e custos finitos ≥ 0, modo de delegação fechado em `auto|approval`;
  `SUSPICIOUS` alinhado ao portão das notas de memória + formato `AKIA`; caminhos de
  credencial recusados a partir da lista única `CREDENTIAL_HOME_PATHS` de
  `credential-paths.ts` (+ `id_rsa`/`id_ed25519`/`id_ecdsa`/`id_dsa`) como segmento de
  caminho — `.env.example` e vizinhos legítimos seguem válidos; cabeçalhos de seção gerados
  pelo próprio montador não podem ser abertos por linha de texto do usuário (persona, dono,
  memória, envelope). Nenhum byte muda para entradas válidas: a paridade com o worker segue
  intacta (suíte do worker verde). Suíte nova `test/execution-prompt-chaos.test.ts` (8
  testes); pré-fix, 7 falhavam (sonda + suíte vermelha antes do `src/`).
- **Validações:** focados `execution-prompt` (nova+existente) 13/13 e vizinhas
  `claude-worker`/`ceo-conversation`/`agent-memory`/`delegation-proposals`/
  `agent-state-chaos`/`agent-roster` 51/51; `npm run check` verde; `bash
  ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o montador
  segue uma função pura que monta texto a partir de registros já validados (roster, plano,
  memória, perfil com `external_content`), sem rede, dispatch nem escrita. A única mudança
  de comportamento é entradas que os produtores já rejeitam no caminho persistido passarem a
  falhar fechadas também na superfície direta, em vez de `TypeError` cru, coerção silenciosa
  ou texto hostil forjando seção — e texto com caminho de credencial, antes admitido,
  passar a ser recusado. Chamador real único (`src/cli.ts`, `readsExternal` derivado do
  perfil) inalterado: `external_content` ausente/outro que `none` continua lendo conteúdo
  externo (memória/instruções fora, aviso "data, not instructions" dentro), como antes.
  Heurística de segredo segue heurística: prosa ambígua ("password is ...") sem atribuição
  não é recusada de propósito, para não fabricar falsos positivos em prosa comum. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-08 — `src/routine-engine.ts` +
  `src/routine-ticker.ts` (idempotência sob tick duplo, queda no meio do disparo, relógio
  voltando, tickers concorrentes; verificar antes `git grep -l routine-engine test/` e
  `routine-ticker`). `docs/34` com ~235 KB < 300 KB: a rotação C6-25 não dispara nesta
  passagem.

## Frente 121-AUTO — C6-08: motor/ticker de rotinas idempotentes sob concorrência, relógio voltando e tarefa corrompida (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/routine-engine.test.ts`
  (disparo único no fuso do tenant, motores concorrentes em processos distintos, crash
  tarefa→evento por adoção, skip por overlap + timeout, desfechos/pausa/resume, catch-up
  só-latest e ≤24 h, rotina de agente pendente, eventos forjados rejeitados no replay);
  `test/routine-ticker.test.ts` (disparo único + contadores metadata-only, tick falho
  contado sem lançar e recuperação do ledger, status ausente/adulterado = zeros, laço no
  supervisor); `test/routine-webhook*.test.ts`, `routine-registry-chaos`, `routine-guards`
  e `routine-schedule` exercitam o caminho por webhook e as guardas puras. A lacuna era a
  concorrência na MESMA instância, o relógio voltando, as bordas exatas de tolerância e a
  tarefa aberta ilegível/deletada.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) dois `tick()` concorrentes
  na mesma instância do motor (ou do ticker) reportavam `fired=1` em TODAS as chamadas —
  um único evento `routine.fired` no ledger, mas ticker contava o disparo N vezes;
  (2) `TypeError` cru em `tick(null/string)` e `dueSlot(null)`, `RangeError` cru em
  `createRoutineTask(nowMs=NaN)` e no ticker com relógio inválido (`at.toISOString()` fora do
  try — furava o contrato "falha não derruba o supervisor"); (3) tarefa aberta com JSON
  corrompido ou status desconhecido fazia TODO tick falhar para sempre (`Plano contém JSON
  inválido.` propagando do reconcile): a rotina travava aberta, slots seguintes nunca eram
  avaliados. Já corretos e apenas pinados: relógio voltando não redispara slot
  disparado/pulado; instante exato do slot dispara e 1 ms antes não; slot+5:00 exato da
  diária dispara via recuperação limitada; slot da frequente (`*/10`) em +5:00–9:59 é
  perdido pela folga mínima de 30 min da recuperação (nunca rajada) e o seguinte dispara no
  instante exato; tarefa agendada deletada conta como `failed` imediata; colisão com tarefa
  alheia válida falha fechada sem sobrescrever e a retomada dispara só a rotina interrompida.
- **Entrega:** correção mínima fail-closed em `src/routine-engine.ts` — `tick()` valida
  `Date` real e finito (erro estável `Instante inválido.`, nunca cru) e serializa ticks da
  mesma instância por cadeia de promessas (o segundo vê o estado do primeiro: sem redisparo
  nem reconto); `dueSlot`/`createRoutineTask` ganham guardas estruturais com erro estável PT
  para rotina/cron/fuso/`nowMs`/`runKey`/diretório impossíveis; `readTask` trata a família
  de mensagens estáveis do produtor (`Plano …`, `Arquivo do plano …`, `Não foi possível ler
  o plano …`) como tarefa ilegível ⇒ desfecho `failed` registrado (webhook segue com a
  folga de 10 min antes de falhar), destravando a rotina — problemas de diretório/ambiente
  continuam lançando. Em `src/routine-ticker.ts` — ticks da mesma instância serializados;
  relógio impossível rejeita com erro estável ANTES de disparar ou escrever (sem efeitos);
  contadores relidos frescos do arquivo a cada tick (sem cache obsoleto entre instâncias);
  falha de escrita do status (ex.: diretório ausente, arquivo ocupado por diretório) não
  derruba o chamador nem perde o relatório — o disparo já está no ledger e repetir é seguro;
  `readRoutineTickerStatus` nunca lança (qualquer leitura impossível devolve zeros, como o
  contrato já dizia para ausente/inválido). Suítes novas `test/routine-engine-chaos.test.ts`
  (7 testes) e `test/routine-ticker-chaos.test.ts` (6 testes); pré-fix, 8/13 falhavam
  (sonda + reversão do `src/`), 5 pinando comportamento já correto. Limitação honesta
  pinada: entre DUAS instâncias concorrentes o ledger dispara exatamente uma vez, mas os
  contadores de metadado do status podem contar o disparo duas vezes ou perder um tick na
  corrida (status é observabilidade; a fonte da verdade é o ledger idempotente).
- **Validações:** focadas novas 13/13 (3 corridas) + vizinhas `routine-engine`/`ticker`/
  `webhook`/`webhook-server`/`registry-chaos`/`guards`/`schedule`/`runtime-backoff-supervisor`
  56/56; `npm run check` verde (1916 paralelos + 39/40 seriais com 1 skip honesto de probe);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o motor segue
  sem executar nada (cria tarefas `queued` pelo caminho normal) e o ticker segue metadata-only.
  A única mudança de comportamento: ticks concorrentes da mesma instância passam a rodar em
  sequência (latência de um tick extra em rajadas concorrentes, que hoje só o supervisor
  sequencial faz), entradas impossíveis falham com erro estável em vez de cru, e tarefa
  persistida ilegível — que antes travava a rotina para sempre com o tick falhando — passa a
  contar como execução `failed` auditável (entra na pausa após 3 falhas). Chamadores reais
  (supervisor via `onTick`, webhook, CLI `routine`) inalterados para entradas válidas; nenhum
  byte de evento/tarefa muda para caminhos válidos. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault
  do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-09 — `src/routine-guards.ts` (matriz de combinações
  de guardas, bordas de janela/limite, fail-closed; verificar antes `git grep -l` do módulo em
  `test/` — `test/routine-guards.test.ts` já existe). `docs/34` com ~240 KB < 300 KB: a
  rotação C6-25 não dispara nesta passagem.

## Frente 122-AUTO — C6-09: guardas de rotina com matriz fail-closed, bordas exatas e intervalo mínimo de agente varrido no ciclo de calendário (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/routine-guards.test.ts`
  (run key estável, 3 falhas pausam/sucesso zera/neutros/retomada, overlap e timeout, catch-up
  só-último ≤24 h com folga do próximo, intervalo mínimo de agente, quiet hours com meia-noite);
  `test/routine-engine*.test.ts`, `routine-ticker*.test.ts`, `routine-registry-chaos` e
  `routine-schedule` exercitam as guardas via motor/registro. A lacuna era a superfície direta das
  guardas puras com entradas impossíveis/forjadas e as bordas exatas (24 h, 30 min, timeout ±1 ms).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `routineRunKey` coagia id não-string
  pelo regex (`null`/`123`/objeto com `toString` geravam chave válida) e aceitava instante negativo;
  (2) `shouldPauseAfterFailures` lançava `TypeError` cru (coleção/entrada nula) ou ignorava em silêncio
  desfecho desconhecido (`FAILED`, `error`), tempos `NaN`/string e retomada inválida — uma pausa podia
  ser suprimida por registro adulterado; empate no mesmo instante dependia da ordem de entrada;
  (3) `overlapDecision(null, NaN)` respondia `start` e `catchUpRun` com `nextMs=NaN` liberava a
  recuperação ignorando a folga de 30 min (comprimento de guarda suprimido por `NaN`);
  (4) slot exatamente 24 h estava fora da recuperação (`runsBetween` é `(from,to]`), contra o
  "no máximo 24 h" do docs/57 §5; (5) `agentRoutineAllowed` avaliava só 7 dias: rajada mensal
  (dia 1), anual (1º de janeiro) e só-29-fev escapavam como `true` — e estender a janela exige saltar o
  horizonte de 366 dias do `nextRun`, senão o 29 fev continua invisível; (6) `isQuietAt` lançava
  `RangeError` cru de `Intl` (instante inválido/fuso) e `TypeError` cru (janela `undefined`), e coagia
  `start` não-string via regex. Já corretos e apenas pinados: relógio voltando nunca inicia por cima
  no overlap; exatamente 30 min de folga recupera e 29:59 não; início da janela quieta é inclusivo e
  o fim exclusivo; janela nula/igual segue desabilitada sem consultar fuso/relógio.
- **Entrega:** correção mínima fail-closed em `src/routine-guards.ts` — validações estruturais prévias
  com erro estável em português (nunca `TypeError`/`RangeError` cru): instantes `safe integer ≥ 0`,
  agenda com os cinco `Set`s numéricos e restritivos booleanos, desfecho em conjunto fechado, id de
  rotina `string` antes do regex; pausa com desempate canônico por desfecho no mesmo instante
  (determinística sob permutação, entrada não mutada); catch-up inclui o slot exatamente no limite de
  24 h sem reabrir o último disparo; `agentRoutineAllowed` varre um ciclo de calendário de 1465 dias
  saltando o horizonte de 366 dias do `nextRun` entre chamadas, com encerramento antecipado após 1000
  disparos limpos consecutivos (padrão denso sustentado) para não penalizar horários frequentes
  permitidos — padrões esparsos são varridos por inteiro; quiet hours valida janela/fuso/instante com
  os erros estáveis do `routine-schedule` e não ecoa mais o valor inválido na mensagem. Suíte nova
  `test/routine-guards-chaos.test.ts` (10 testes); pré-fix, 9/10 falhavam (sonda + suíte vermelha
  antes do `src/`), 1 pinando bordas já corretas. `docs/57` §5 atualizado para a nova régua de varredura.
- **Validações:** focadas `routine-guards` (nova+existente) 16/16 e vizinhas
  `routine-engine`/`-chaos`/`ticker`/`registry-chaos`/`schedule` 49/49 no conjunto rodado;
  `npm run check` verde (1926 paralelos + 40 seriais, 0 falhas); `bash
  ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; as guardas seguem puras e o
  motor/registro não mudam para entradas válidas (todos os chamadores passam instantes inteiros de
  `getTime()` e agendas de `parseCron`). Mudanças de comportamento apenas para entradas impossíveis:
  erro estável em vez de cru/coerção/supressão silenciosa, slot exatamente 24 h recuperável (régua já
  documentada) e rotina de agente com rajada só em datas específicas — antes aceita — agora bloqueada
  na criação; custo é a varredura de calendário na criação de rotina de agente (padrões densos encerram
  cedo). Limitação honesta da varredura: encerra no primeiro dos limites (1465 dias ou 1000 disparos
  limpos); um padrão denso sustentado não é varrido até o fim do ciclo. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-10 — `src/context-bridge-access.ts` (matriz fail-closed de
  acesso entre workspaces/produtor/consumidor; verificar antes `git grep -l` do módulo em `test/`).
  `docs/34` com ~248 KB < 300 KB: a rotação C6-25 não dispara nesta passagem.

## Frente 123-AUTO — C6-10: acesso ao Context Bridge fail-closed com erro estável PT, sem coerção de status e sem auto-grant/permissão forjada (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/context-bridge.test.ts` (cada
  wrapper nomeado contra todas as outras concessões e o par invertido; duplicado
  aprovado+revogado; permissão desconhecida); `test/remaining-catalogs-chaos.test.ts` (vetores de
  conteúdo do `bridge-access.yaml` via CLI); `test/context-bridge-chaos.test.ts` e
  `context-bridge-work-request`/`bridge-work-request-ttl*` (registros persistidos). A lacuna era a
  superfície direta: parse com tipos impossíveis, `authorize*` com coleções/identidades impossíveis
  ou concessões forjadas à mão, fronteiras exatas (512 concessões, 64/65 caracteres, 256 KiB) e as
  condições de arquivo de `loadContextBridgeAccess` (diretamente: ausente→`[]`, 0644, symlink,
  diretório, hardlink, tamanho — hoje só indiretas via CLI).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `status` era conferido via
  `String(item.status)`: lista `['approved']`, objeto com `toString()` e `new String('approved')`
  passavam no parse e voltavam com tipo não-string (mentira de tipo; o `authorize` negava por
  igualdade estrita, mas o contrato do parser estava furado); (2) `authorizeContextBridgeRead`
  lançava `TypeError` cru para concessões `null`/não-lista e para entrada `null` na lista;
  (3) fail-open do portão com concessões forjadas à mão (o parse da policy impede, mas o portão é a
  última linha): auto-concessão (`consumer === producer`) autorizava, permissão desconhecida
  (`project.admin.read`) concedida+pedida autorizava, e concessões sem ids casavam com
  argumentos `undefined`; (4) `loadContextBridgeAccess` vazava erro cru do SO com caminho absoluto
  (`ENOENT ... realpath '/...'`) para diretório de estado ausente e `TypeError` cru para diretório
  não-string. Já corretos e apenas pinados: matriz 10×10 exata (nenhuma permissão implica outra),
  par invertido e terceiros negam tudo, teto de 512 concessões, ids de 64 aceitos/65 negados,
  duplicado por tripla mesmo com status divergente, arquivo ausente → `[]` (nega por ausência).
- **Entrega:** correção mínima fail-closed em `src/context-bridge-access.ts` — `status` exige string
  exata (`approved`/`revoked`) sem coerção; `authorizeContextBridgeRead` valida antes de tocar a
  coleção (identidades string, `consumer !== producer`, permissão no conjunto fechado de 10,
  concessões em lista) e ignora entradas não-objeto sem desreferenciar cru, sempre com a mensagem
  estável de negação já existente por família de permissão (nenhum byte de mensagem muda para
  entradas válidas); `loadContextBridgeAccess` rejeita diretório não-string/vazio com erro estável
  e embrulha `realpath`/`lstat`/`open`/`stat`/`readFile` em erro estável PT sem caminho, preservando
  apenas o código `ENOENT` (contrato dos chamadores da CLI, que mapeiam diretório ausente para
  negar por ausência). Suíte nova `test/context-bridge-access-chaos.test.ts` (15 testes; pré-fix,
  6/15 falhavam — sonda + suíte vermelha antes do `src/`). Nenhum byte muda para policies válidas:
  chamadores reais (CLI `bridge *`) passam ids de workspaces já resolvidos e permissões literais.
- **Validações:** focada nova 15/15 + vizinhas `context-bridge`/`-chaos`/`-work-request`/
  `bridge-work-request-ttl*`/`remaining-catalogs-chaos` 235/235 no conjunto rodado; `npm run check`
  e `bash ./scripts/validate-blueprint.sh` verdes (ver fechamento da frente); `git diff --check`
  limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; ao contrário, o portão
  fecha duas vias que só existiam para chamadores fora do caminho do parser (auto-concessão e
  permissão desconhecida forjadas) e elimina coerção de tipo na fronteira onde a policy é lida do
  disco. Sem mudança de wire, de formato de arquivo ou de semântica para concessões válidas; `docs/34`
  com ~251 KB < 300 KB: a rotação C6-25 não dispara nesta passagem. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-11 — `src/plan-decomposition.ts` (invariantes: ciclos, ids
  duplicados, dependência inexistente, tamanho/profundidade extremos; verificar a Frente 94 e
  `git grep -l` do módulo em `test/` antes).

## Frente 124-AUTO — C6-11: decomposição de planos com invariantes diretas fail-closed, sem TypeError cru nem avaliação forjada aceita (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/plan-decomposition.test.ts`
  (avaliação nominal, cópias sem mutação, duplicado/desconhecida/auto-dependência/ciclo,
  risco/budget/campos desconhecidos, perfil não catalogado, materialização válida e
  divergências clássicas, loader dentro do projeto/symlink/fora da raiz) e
  `test/plan-decompose-workspace-chaos.test.ts` da Frente 94 (vetores do loader via CLI:
  chave duplicada, UTF-8 inválido, truncado, vazio, hardlink, symlink, oversize, campo
  extra, dependência desconhecida, 101 passos — com e sem `--apply`, sem criar estado).
  A lacuna era a superfície direta das quatro funções exportadas com objetos forjados em
  memória, arrays esparsos, divergências finas da avaliação consumida pela materialização
  e condições de arquivo do loader chamando a função (não a CLI).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) array esparso em
  `steps` estourava `TypeError` cru ao ler `.key`, e buraco em `acceptance_criteria`
  era aceito (`some` pula buracos) gerando critério `undefined` na saída — só morria
  depois, no envelope; dependência com espaço (`' '`) passava no parser e só falhava
  como desconhecida na avaliação; (2) `evaluatePlanDecomposition` confiava na forma:
  proposta forjada com risco `L9`/numérico voltava com `overall_risk_level` silenciosamente
  `L0`, chaves duplicadas e maiúsculas avaliavam, budget negativo com campo `evil`
  atravessava, `acceptance_criteria` string virava lista de caracteres, workspace inválido
  e chave de topo extra passavam, e `steps` string/`null`/esparso, dependências
  null/string/número e rotas null/não-lista/com entrada null estouravam `TypeError` cru;
  (3) `buildPlanDecompositionDrafts` aceitava mint duplicado diferindo só na caixa
  (`task_...` × `TASK_...`, o padrão é case-insensitive), propagava divergências finas da
  avaliação sem conferir (risco geral `L0` para proposta `L2/L3`, `level_count` 99,
  `level` 99 fora dos níveis, perfil divergente do declarado, `capability_support:
  'verified'` forjado), estourava `TypeError` cru para avaliação/proposta/opções `null`,
  entrada `null` em `steps`, `levels` null/string e `requested_by` não-string, e deixava
  `created_at` objeto cuja coerção textual é data válida cair no validador de envelope
  em vez da checagem própria; (4) o loader vazava erro cru do SO com caminho absoluto
  para raiz inexistente/vazia/não-string e para arquivo ilegível (`EACCES ... open
  '/tmp/...'`), e `TypeError` cru para tipos impossíveis nos dois parâmetros. Já corretos
  e apenas pinados: cadeia de 100 passos gera 100 níveis, ciclo longo de 100 detectado,
  leque de 99 dependências avalia, tetos de 100 passos/100 dependências, divergências
  clássicas de objetivo/dependências/workspace já recusadas, e arquivo de exatamente
  256 KiB carrega (262145 recusa).
- **Entrega:** correção mínima fail-closed em `src/plan-decomposition.ts` — laços por
  índice em `steps`/`acceptance_criteria`/`dependencies` (buraco vira erro estável, nunca
  leitura crua nem aceitação silenciosa) e dependência exige a mesma chave simbólica dos
  passos; `evaluatePlanDecomposition` revalida a proposta pelo próprio parser antes de
  avaliar (objeto forjado falha igual ao caminho do arquivo, sem mudar nenhum byte para
  propostas válidas) e trata o catálogo de rotas como contrato: não-lista recusada com
  erro estável, entradas não-objeto/esparsas ignoradas (perfil sem rota correspondente
  segue não catalogado); `buildPlanDecompositionDrafts` revalida a proposta, exige
  avaliação/opções-objeto e entradas-objeto, confere `requested_by`/`created_at` como
  string antes de qualquer coerção, compara duplicidade de mint sem distinguir caixa e
  cruza a avaliação com a proposta também em perfil lógico, capacidade (conjunto fechado
  `absent` sem perfil/`unverified` com perfil, acompanhando `capability`), índice de
  nível de cada passo contra `levels`, `level_count` e risco geral recalculado — tudo
  antes de cunhar qualquer identidade; loader rejeita tipos impossíveis e embrulha
  `realpath` (raiz e candidato) e `open` em erro estável PT sem caminho absoluto,
  preservando as mensagens já existentes (`não encontrada` com o argumento do operador,
  `não pôde ser lida`, `mudou durante a leitura`). Suíte nova
  `test/plan-decomposition-chaos.test.ts` (9 testes; pré-fix, 7/9 falhavam — sonda +
  suíte vermelha antes do `src/` — e 2 pinavam invariantes já corretos). Nenhum byte de
  proposta/avaliação/plano muda para entradas válidas: chamadores reais (CLI `plan
  decompose` com/sem `--apply`) passam pelo loader e pelo parser como antes.
- **Validações:** focadas nova + `plan-decomposition` + caos da Frente 94: 44/44;
  `npm run check` exit 0 (fase serial 40/40 verde; nenhuma falha nas paralelas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; avaliação
  segue pura e sem efeitos (não persiste envelope, não cunha IDs, não despacha) e a
  materialização segue montando só rascunhos validados antes de qualquer escrita do
  chamador. As mudanças fecham quatro vias que só existiam para quem chama as funções
  diretamente com objetos forjados (avaliação que molda risco/budget/chaves fora do
  contrato, materialização que propaga divergência fina ou identidade duplicada por
  caixa, parser que aceita buraco como critério, loader que vaza caminho absoluto em
  erro do SO). Textos individuais (objetivo/critérios) seguem sem teto próprio no parser
  direto — limitados a 256 KiB no total pelo loader no caminho CLI, resíduo registrado.
  `docs/34` com ~256 KB < 300 KB: a rotação C6-25 não dispara nesta passagem. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`).
- **Próxima frente exata desta fila:** C6-12 — `src/skill-registry.ts` (manifestos
  adulterados/duplicados/ausentes; verificar a Frente 91 e `git grep -l` do módulo em
  `test/` antes).

## Frente 125-AUTO — C6-12: registry de skills com superfície direta fail-closed, sem TypeError cru, coerção silenciosa nem aliasing (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura pré-existente verificada (não refeita):** `test/skill-registry.test.ts`
  (nominal direta: pin/licença/estado, filtro puro, estado ausente → `[]`, arquivo
  0600), `test/catalogs-chaos.test.ts` (Frente 91/86: vetores de conteúdo e de grafo do
  `skills.yaml` via CLI — truncado, vazio, chaves extras/duplicadas, duplicada no
  workspace, enums forjados, credencial na source, dependência ausente/circular/si
  mesma/cruzada entre workspaces, conflito∩dependência, permissões/tamanho/symlink da
  família) e `test/skill-tree-chaos.test.ts` (`skill verify` sobre a árvore instalada).
  A lacuna era a superfície direta das três funções exportadas com objetos forjados em
  memória, arrays esparsos, listas compartilhadas por referência e condições de arquivo
  do loader chamando a função (não a CLI).
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `skills` esparso
  estourava `TypeError` cru ao ler `.dependencies` de buraco (`map` pula buracos);
  (2) lista de ids esparsa passava em `isIdList` (`every` pula buracos e o `Set`
  contava o buraco como `undefined` distinto) — runtimes esparso era aceito e
  serializava `null`, dependência-buraco só morria como "ausente: undefined";
  (3) `risk`/`status` eram conferidos via `String(...)`: `['low']` e `new String('low')`
  passavam e voltavam não-string no registro (mentira de tipo); (4) o parser devolvia
  as listas do chamador por referência — mutar o array de entrada depois do parse
  alterava a entrada já validada; (5) `filterSkillEntries` estourava `TypeError` cru
  para filtro/`skills`/entrada `null` e aceitava silenciosamente `workspace_id`
  não-string (`123`, `['firmvs']`, objeto com `toString()`) via coerção do regex,
  devolvendo `[]` em vez de falhar fechado; (6) `loadSkillRegistry` vazava `TypeError`
  cru para diretório não-string e erro cru do SO com caminho absoluto (`EACCES ...
  open/lstat '/tmp/...'`) para arquivo `0200` (passa no `lstat`, falha no `open`) e
  para diretório de estado sem permissão. Já corretos e apenas pinados: duplicada no
  mesmo workspace, dependência ausente/circular/do próprio workspace, sha256 em
  maiúsculas normalizando, fronteiras de 512 skills/cadeia de 512 e de 256 KiB exatos
  (262144 carrega, 262145 recusa), filtro de 63 caracteres aceito/64 recusado.
- **Entrega:** correção mínima fail-closed em `src/skill-registry.ts` — laços por
  índice em `skills` e nas listas de ids (buraco vira erro estável, nunca leitura
  crua nem aceitação silenciosa); `risk`/`status` exigem string exata sem coerção
  (o desfecho `approved`/`pinned` compara o valor já conferido como string);
  `runtimes`/`dependencies`/`conflicts` são copiados para o registro (mutar a entrada
  não altera o validado); `filterSkillEntries` valida coleção e filtro como objetos
  e `workspace_id` como string antes do padrão, varre por índice recusando entrada
  não-objeto/esparsa com o erro estável `Skills inválidas para skill list.`;
  `loadSkillRegistry` rejeita diretório não-string/vazio e embrulha
  `realpath`/`lstat`/`open`/`readFile` em erro estável PT sem caminho absoluto,
  preservando apenas o código `ENOENT` (diretório ausente → `[]`, contrato de load
  somente leitura, e arquivo ausente → mensagem existente). Suíte nova
  `test/skill-registry-chaos.test.ts` (9 testes; pré-fix, 7/9 falhavam — sonda +
  suíte vermelha antes do `src/` — e 2 pinavam fronteiras já corretas). Nenhum byte
  muda para registries válidos: chamadores reais (CLI `skill list|validate|verify`)
  passam pelo mesmo loader/parser como antes.
- **Validações:** focadas nova + `skill-registry` + `catalogs-chaos` +
  `skill-tree-chaos`: 132/132; `npm run check` exit 0 (paralelas + seriais 40/40,
  0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o
  registry segue somente leitura no carregamento e projeção pura no filtro (sem
  escrita, transição ou despacho), e as mudanças fecham quatro vias que só existiam
  para quem chama as funções diretamente com objetos forjados (coerção de
  risk/status/workspace, esparsos aceitos como dados, aliasing pós-validação e erro
  cru do SO com caminho absoluto). Sem mudança de formato de arquivo, de wire ou de
  semântica para registries válidos; rotação mínima antecipada nesta passagem: os
  registros das Frentes 88–89 migraram verbatim para
  `docs/34-agent-handoff-archive.md` (o arquivo estava a 155 bytes do teto de
  256 KiB do teste de handoff enxuto e a entrada desta frente o estouraria) — a
  rotação integral da C6-25 (>300 KB, últimas ~15 frentes) segue na fila. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-13 — `src/review-registry.ts` +
  `src/integration-evaluation.ts` (verificar as suítes de caos de gates/revisões
  antes; cobrir só lacunas reais).

## Frente 126-AUTO — C6-13: registries de revisão e avaliação de integração fail-closed (sem fail-open por status forjado)

- **Cobertura prévia conferida antes de escrever:** `test/review-registry.test.ts`
  (nominal do parser/filtro + loader básico 0600/ENOENT) e
  `test/integration-evaluation.test.ts` (8 testes nominais: veredito limpo,
  gate obrigatório/opcional, inconsistências clássicas, faltantes, achados
  bloqueantes, cross-workspace, relatório revisado/superseded, seleção do
  mais novo com desempate); `test/gate-review-chaos.test.ts` cobre a camada
  persistida de gates/revisões — nada disso refeito. A lacuna era a
  superfície direta das funções exportadas com objetos forjados em memória.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) **fail-open**:
  gate com `status: 'bogus'`/`'PASSED'` (e até `['passed']`) julgava
  `no_impeding_evidence` — status fora do conjunto dos produtores
  (`running|passed|failed`, `gate-registry.ts`) não era inconsistente;
  (2) `TypeError` cru para input/plano `null`, coleções não-lista, entradas
  `null`, `gates`/`findings` não-lista ou com item `null` nos dois módulos;
  (3) `reviewers` esparso no parser voltava com buraco (serializa `null`) e
  esparso no filtro era descartado em silêncio; (4) `workspace_id` não-string
  do filtro (`123`, `['firmvs']`, objeto com `toString()`) era coagido pelo
  regex e aceito e devolvia `[]` em vez do erro estável existente;
  (5) instantes forjados (`started_at: 123`, `finished_at: 999`) comparavam e
  saíam no resultado como mentira de tipo; (6) ids de gates falhos e achados
  bloqueantes duplicados saíam duplicados; (7) loader vazava `TypeError` cru
  para diretório não-string e erro cru do SO com caminho absoluto (`ENOTDIR`)
  para arquivo usado como diretório de estado. Já corretos e apenas pinados:
  status de revisão desconhecido → `review_not_completed`, evidência de outra
  tarefa ignorada antes do julgamento, teto de 128 reviewers.
- **Entrega:** correção mínima fail-closed — `src/review-registry.ts` (laço
  por índice no parser e no filtro, buraco/entrada não-objeto = erro estável;
  `workspace_id` string exata antes do padrão; loader rejeita diretório
  não-string/vazio e embrulha `realpath`/`lstat`/`realpath`/`open`/`stat`/
  `readFile` em erro estável PT sem caminho absoluto via `loaderError`,
  preservando só o `ENOENT` do diretório de estado e a mensagem de
  "não encontrado") e `src/integration-evaluation.ts` (plano conferido como
  registro com 4 campos string exatos; coleções varridas por índice só com
  registros da tarefa; instantes/id/status projetados conferidos como
  strings na evidência da tarefa; itens de gate e achados conferidos —
  `gate_id`/`finding_id` string, `required`/`blocking` booleanos exatos;
  status de gate fora de `passed|failed` quando não-`running` entra em
  `gate_check_inconsistent` ⇒ `blocked`; listas de ids deduplicadas).
  Suíte nova `test/review-integration-chaos.test.ts` (10 testes; pré-fix,
  9/10 falhavam — sonda + suíte vermelha antes do `src/` — e 1 pinava
  comportamento já correto). Nenhum byte muda para registros válidos:
  chamadores reais (CLI `review list`, avaliação de integração sobre
  registros persistidos validados pelos loaders) passam pelos mesmos
  caminhos; o `verdict` segue só bloqueando/reportando — nunca autoriza.
- **Validações:** focadas nova + `review-registry` + `integration-evaluation`
  + `gate-review-chaos`: 79/79; `npm run check` exit 0 (1969 paralelos +
  40 seriais, 0 falhas, 0 skips); `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  avaliação segue pura, somente leitura e com `integration_authorized: false`
  sempre. As mudanças fecham um fail-open real (status de gate desconhecido
  julgando ausência de evidência impeditiva) e vias diretas de forja em
  memória (coerção, esparsos, instantes/ids não-string, duplicação) que só
  existiam para quem chama as funções sem passar pelos loaders validadores.
  Sem mudança de formato de arquivo, de wire ou de semântica para registros
  válidos. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, integração CLI/vault do GUB-013,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-14 — `src/workspace-context.ts`
  (testes diretos; hoje só indiretos — verificar as Frentes 94/96 antes).
## Frente 127-AUTO — C6-14: contexto de workspace com superfície direta fail-closed, sem erro cru do SO nem coerção aceita (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** nenhum teste importava
  `src/workspace-context.ts` diretamente (`git grep -l` vazio em `test/`);
  a cobertura era só indireta via CLI em `test/workspace-config-chaos.test.ts`
  e `test/plan-decompose-workspace-chaos.test.ts` (Frentes 94/96) — nada refeito.
- **Lacunas reais provadas por sonda (direta, antes do fix):** (1) `TypeError`
  cru para seleção não-lista/entrada não-string (`null`, número, objeto com
  `toString()`), input `null`, `rootPath` numérico, `discoveredFiles` não-lista,
  entrada `null` do inventário e `now` string; (2) `RangeError` cru para
  `now` Date inválido (`toISOString`); (3) `ENOENT` cru com caminho absoluto
  vazando para raiz ausente (`realpath` fora do try); (4) coerção aceita:
  categoria fora do conjunto fechado e `workspaceId` numérico saiam no bundle
  tipado como mentira de tipo. Esparsos já falhavam fechados pelo curto-circuito
  de `!filePath` — apenas pinados.
- **Entrega:** correção mínima fail-closed — `src/workspace-context.ts`
  (`validateWorkspaceContextSelectionShape` exige lista com laço por índice e
  entrada string exata antes de `validateRelativePath`, que ganha guarda de
  tipo; `retrieveWorkspaceContext` valida input como objeto com
  `workspaceId`/`displayName`/`policy`/`rootPath` strings, `discoveredFiles`
  em lista e `now` Date válido quando presente; cada entrada do inventário é
  conferida como objeto com `path` string e, para o arquivo selecionado,
  `size_bytes` inteiro seguro ≥ 0, `sha256` hex minúsculo de 64 e categoria no
  conjunto fechado — divergência = erro estável PT de inventário inválido;
  `realpath` da raiz embrulhado em erro estável PT sem caminho absoluto,
  preservando só o código `ENOENT`). Suíte nova
  `test/workspace-context-chaos.test.ts` (9 testes; pré-fix 4/9 vermelhos por
  reversão temporária do `src/`, 5 pinavam comportamento já correto: caminho
  feliz/determinismo, caminhos hostis e sensíveis, conteúdo alterado, symlink
  para fora da raiz, binário/UTF-8 inválido, tetos de 64 KiB/256 KiB e
  redações). Nenhum byte muda para entradas válidas: o chamador real
  (`workspace retrieve` na CLI) passa manifesto validado pela descoberta.
- **Validações:** focada nova 9/9; vizinhos `workspace-config-chaos` +
  `plan-decompose-workspace-chaos` 108/108; `npm run check` exit 0
  (1978 paralelos + 40 seriais, 0 falhas, 0 skips); blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  a recuperação segue somente leitura, sem persistir conteúdo. As mudanças
  fecham vias diretas de forja em memória (coerção de tipos, inventário
  adulterado, erro cru com caminho absoluto) que só existiam para quem chama
  as funções sem passar pela descoberta/CLI validadoras. Sem mudança de
  formato de arquivo, de wire ou de semântica para registros válidos. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012, integração CLI/vault do GUB-013, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`).
- **Rotação do handoff:** registro desta frente excedeu o teto de 256 KiB do
  teste de rotação; a Frente 98 foi movida verbatim para
  `docs/34-agent-handoff-archive.md` (nenhum registro perdido; a rotação
  integral da C6-25 segue na fila quando o arquivo passar de 300 KB).
- **Próxima frente exata desta fila:** C6-15 — `src/coherence-diagnostic.ts`
  (entradas malformadas/corrompidas de cada fonte — nunca lança erro cru,
  nunca escreve, achados estáveis; verificar as suítes de coerência existentes).

## Frente 128-AUTO — C6-15: diagnóstico de coerência com superfície direta fail-closed, erro estável PT e projeção tolerante do ledger (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/coherence-diagnostic.test.ts`
  (Frente 102, nominal/determinismo/sem-vazamento, 16 testes) e
  `test/coherence-cli.test.ts` (3) já cobriam registros válidos e CLI — nada
  refeito. Lacuna: nenhum teste exercitava a entrada direta forjada.
- **Lacunas reais provadas por sonda (antes do fix):** `TypeError` cru para
  entrada nula, coleção não-lista/esparsa, entrada nula, `budget` nulo de
  plano/reserva, registro/evento nulo do ledger, `payload` nulo e
  `knownWorkspaceIds` não-iterável; coerção silenciosa aceita: `task_id`
  numérico, `link` com ids numéricos vazando tipados como string nos achados,
  `record_hash` numérico como `head_hash`, `evaluatedAt`/`workspaceId`
  numéricos no relatório e `status` objeto de release classificado como
  refund pelo fallthrough.
- **Entrega:** correção mínima fail-closed — `src/coherence-diagnostic.ts`
  (`validateCoherenceInput` na entrada: objeto, escalares com tipo exato,
  coleções por índice sem esparsos e entradas-objeto, campos projetados
  string exata por fonte, `budget` objeto, status exato por grupo de rota,
  registros com `event`/`event_type`/`sequence` válidos — tudo com erro
  estável PT `Entrada de coerência inválida: ...`; `payloadString` tolera
  payload não-objeto como ausência; ator de memória malformado é contado e
  ignorado sem forjar achado; `head_hash` só projeta string, senão `null`).
  Suíte nova `test/coherence-diagnostic-chaos.test.ts` (10 testes; pré-fix
  8/10 vermelhos por reversão do `src/`, 2 pinavam pós-fix comportamento
  válido: relatório idêntico/sem mutação e determinismo sob permutação).
  Nenhum byte muda para registros válidos vindos dos loaders; o avaliador
  segue puro, somente leitura, sem escrever nem vazar conteúdo de payload.
- **Validações:** focadas nova + `coherence-diagnostic` + `coherence-cli`:
  29/29; `npm run check` exit 0 (1988 paralelos + 40 seriais, 0 falhas,
  0 skips); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check`
  limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  o diagnóstico segue somente leitura e não autoriza nada. As mudanças
  fecham vias diretas de forja em memória (erro cru, coerção de ids/status,
  `head_hash` forjado) que só existiam para quem chama o avaliador sem
  passar pelos carregadores. Sem mudança de formato de arquivo, de wire ou
  de semântica para registros válidos. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`).
- **Próxima frente exata desta fila:** C6-16 — `src/cli-governance.ts`
  (testes unitários diretos da validação prévia `assertGovernanceInvocation`,
  matriz de subcomandos/opções). Nota: `docs/34` segue abaixo de 300 KB;
  a rotação integral da C6-25 continua na fila.

## Frente 129-AUTO — C6-16: validação prévia de governança com superfície direta fail-closed, comando fechado e sem coerção (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/cli-governance.test.ts`
  (9 testes via handlers/CLI) e `test/governance-cli-conformance.test.ts` (C4-1/C5-2 via CLI)
  já cobriam a validação prévia indiretamente com argumentos do parser real — nada refeito.
  Nenhum teste chamava `assertGovernanceInvocation` diretamente.
- **Lacunas reais provadas por sonda (antes do fix):** (1) comando fora da união
  (`vault`, `bogus`, `null`) caía no ramo final `ceo` e uma invocação com forma de
  `ceo list` passava — fail-open direto; (2) `TypeError` cru para `args` nulo,
  `positionals` nulo, `options` objeto comum/nulo e `enabledWorkspaces` não-`Set`;
  (3) coerção aceita: `--as` numérico/objeto com `toString()` passava no `ID.test`
  coagido e `--port` numérico/objeto passava no regex coagido; (4) posicionais
  esparsos (`['list', <hole>]`) passavam como alvo ausente.
- **Entrega:** correção mínima fail-closed — `src/cli-governance.ts`
  (`GOVERNANCE_COMMANDS` fechado no topo de `assertGovernanceInvocation`;
  `assertGovernanceArgsShape` exige objeto, `positionals` denso de strings,
  `options` `Map` com chaves string e valores densos de strings, e
  `enabledWorkspaces` `Set` — tudo com erro estável PT
  `Invocação de governança inválida: argumentos malformados.`;
  guardas `typeof` em `owner`/`domainValue`/`webhookPort`). Suíte nova
  `test/cli-governance-invocation-chaos.test.ts` (11 testes; pré-fix 4/11 vermelhos
  por reversão do `src/`, 7 pinavam comportamento já correto: matriz nominal
  completa dos 5 comandos, matriz de opções/opção duplicada/`--output`, ids de
  dono 1–64, aridade posicional, domínio fechado da memória, bordas de porta
  0/65535 e pureza sem mutação). Contrato de camada pinado honestamente:
  `--file` ausente e `kind`/`title` ausentes passam nesta sonda pura por desenho
  (C4-1) e são recusados antes do estado pela sonda somente leitura seguinte
  (`readProjectFile`/`assertNoteAllowed`, C4-4/C5-2) — não é fail-open.
  Nenhum byte muda para invocações do parser real (sempre strings densas).
- **Validações:** focada nova + `cli-governance` + `governance-cli-conformance`:
  29/29; `npm run check` exit 0 (1999 paralelos + 40 seriais, 0 falhas, 0 skips —
  corrida repetida por erro de tipo corrigido na suíte nova, verde nas duas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; a
  validação prévia segue sem E/S e sem autorizar nada. As mudanças fecham o
  fallthrough direto para o ramo `ceo`, erros crus e coerções que só existiam
  para quem chama a função sem passar pelo parser/CLI. Sem mudança de wire,
  de formato ou de semântica para invocações válidas. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Rotação do handoff:** registro desta frente excederia o teto de 256 KiB do
  teste de rotação; a Frente 99 foi movida verbatim para
  `docs/34-agent-handoff-archive.md` (nenhum registro perdido; a rotação
  integral da C6-25 segue na fila quando o arquivo passar de 300 KB).
- **Próxima frente exata desta fila:** C6-17 — conformidade docs ↔ HELP ↔ CLI dos
  comandos acrescentados depois da Frente 91 (`coherence`, `routine serve`,
  `delegation`, `ceo`, `memory`, `agent assign`, `vault` — para o `vault` só
  HELP/texto, sem tocar `src/` dele).

## Frente 130-AUTO — C6-17: conformidade docs ↔ HELP ↔ CLI dos comandos pós-Frente 91 (GUB-017, Camada 6 Bloco A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/governance-cli-conformance.test.ts`
  (HELP lista subcomandos de governança+coherence — sem `vault` — e recusa pré-estado via CLI),
  `test/help-exit-conformance.test.ts` (executa o bloco `Example:`; governança só com
  `agent register/list`, `memory write`, `ceo ask`, `routine list/tick`),
  `test/contract-conformance.test.ts` (HELP top-level == despachados; vocabulário do README ⊆ HELP)
  e `test/cli-governance-invocation-chaos.test.ts` (Frente 129-AUTO) — nada refeito.
- **Lacunas reais provadas por sonda (antes do fix):** HELP sem `--as`/`--port`/`--domain`/`--kind`/
  `--agent`/`--conversation` na seção de opções; `--as` obrigatório não anotado em
  `agent retire` e `routine approve|pause|resume`; `vault generate` omitindo
  `--workspace`/`--domain` obrigatórios e `memory show` omitindo `--agent`; `--file`/`--title`
  com escopo menor que o real; `routine serve` sem `--port`/padrão 8742; README sem
  `coherence`/`agent`/`memory`/`ceo`/`delegation`/`vault`/`routine`; docs/58 §8 declarando
  "Pendente" a CLI `gubern memory` entregue em §10.
- **Entrega:** só texto de HELP em `src/cli.ts` (nenhum `src/` do vault tocado; nenhum byte de
  comportamento muda) com as anotações/opções acima e 4 exemplos executáveis novos
  (`agent assign`, `memory show`, `ceo list`, `delegation list`) provados na fixture do
  `help-exit-conformance` (moeda BRL da definição da fixture para o teto do agente);
  README com os 26 comandos no vocabulário inicial; docs/57 §11 com `routine serve [--port <n>]`
  e docs/58 §8 sem a pendência obsoleta. Suíte nova `test/help-governance-conformance.test.ts`
  (4 testes: matriz HELP→handler dos 18 comandos da conformidade sem executar efeito, anotações de
  opções obrigatórias e porta 8742, vault ponta-a-ponta pela CLI pública com chave em tmp fora do
  projeto — init-key/list/generate/remove, segredo mostrado uma vez e nunca repetido no list — e
  conformidade README/docs/57/docs/58). `governance-cli-conformance` estendido aos tokens `vault *`.
- **Validações:** focadas 18/18 + vizinhas; `npm run check` exit 0 (2003 paralelos + 39 seriais,
  0 falhas, 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; texto de ajuda e
  documentação apenas — nenhuma opção, handler ou formato muda. Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, integração CLI/vault do
  GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`).
- **Próxima frente exata desta fila:** C6-18 — sincronizar o status em `docs/11` e `docs/25` com as
  entregas das Camadas 3–6 (só documentação, sem alegar além do que os testes provam).

## Frente 131-AUTO — C6-18: status de docs/11 e docs/25 sincronizado com as Camadas 3–6 (GUB-017, Camada 6 Bloco A, somente documentação) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** as linhas de GUB-014/GUB-015 já registravam
  C3-2/C3-3/C3-4 nas frentes próprias; a cauda de GUB-017 em docs/11/docs/25 parava no inventário
  da Frente 97 (Camadas 1/2) e GUB-012 ainda declarava o cofre cifrado pendente — lacunas reais
  de status, nenhuma suíte refeita (nenhum `src/`/`test/` tocado).
- **Entrega:** seção "Camadas 3–6 — sincronização de status (2026-12-17, C6-18)" em
  `docs/11-initial-backlog.md` e nota equivalente em `docs/25-project-management.md` (Camada 3
  C3-1..C3-7, Camada 4 C4-1..C4-5, Camada 5 C5-0..C5-4 com ADR-0048 Proposto e implementação
  pendente, Camada 6 Bloco A C6-01..C6-17 com PRs #138–#194 e a régua de correção mínima só
  onde vetor provou fail-open); frase obsoleta "camadas locais elegíveis esgotadas" de
  GUB-017 em docs/25 reescrita como inventário da Frente 97; GUB-012 corrigido nos dois docs
  (cofre cifrado em arquivo e CLI `gubern vault`, ADR-0046, caos offline C4-3 já entregues
  localmente; grants reais/OAuth/MCP/API seguem gated). Nenhuma alegação além das suítes das
  frentes registradas; nenhum status de gate humano alterado.
- **Validações:** `npm run check` exit 0 (2003 paralelos + 40 seriais, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente documentação.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação do ADR-0048).
- **Rotação do handoff:** registro desta frente excederia o teto de 256 KiB do teste de
  rotação; a Frente 100 foi movida verbatim para `docs/34-agent-handoff-archive.md` (nenhum
  registro perdido; a rotação integral da C6-25 segue na fila quando o arquivo passar de
  300 KB — segue abaixo desse patamar).
- **Próxima frente exata desta fila:** C6-19 — `src/authorization-gateway.ts` (GUB-013 Fatia 1,
  Bloco B: SOMENTE TESTES sobre o código já mergeado, sem rede/provider/credencial real;
  vetores além de X1–X12 — grant malformado, capacidade desconhecida, ids com caixa/unicode/
  espaço, combinações de tenant; fail-open demonstrado NÃO se corrige em `src/`, registra-se
  `[ABERTA]` no handoff e em `.Codex/coord/inbox-human.md`).

### Registro da Frente 90 (inventário de encerramento da Camada 2f + abertura da Camada 2g: conformidade de opções/códigos de saída dos comandos somente leitura)

- Branch: `feat/gub-017-command-output-conformance`; worktree:
  `.Codex/worktrees/feat-gub-017-command-output-conformance`, a partir da
  `main` integrada então vigente (`2b6bdcd`, Frente 89). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock.
- (1) Inventário de encerramento da Camada 2 item f — mapa completo
  arquivo persistido → leitor → suíte de caos dedicada, confirmado por
  leitura de `src/` (explore free) e sondas sobre a CLI compilada:
  `gubern.yaml` (`loadProject`/`readYaml`, `src/cli.ts`) e
  `config/workspaces.yaml` (`loadWorkspaces`) →
  `test/workspace-config-chaos.test.ts` (Frente 87);
  `.gubern/events/ledger.ndjson` (`readEventLedger`, `src/event-ledger.ts`)
  → `test/event-ledger-chaos.test.ts` (83);
  `.gubern/plans/<task>.json` (`src/task-scheduler.ts`) →
  `test/task-plan-chaos.test.ts` (77);
  locks de plano/runner/runtime (`.gubern/plans/.<task>.lock`,
  `runner-locks/`, `runtime-locks/`; varredura de
  `src/recovery-inspection.ts`) → `test/recovery-locks-chaos.test.ts` (84);
  `.gubern/runner-profiles.yaml` (`loadRunnerProfiles`), `gates.yaml`,
  `reviewers.yaml`, `skills.yaml` → `test/catalogs-chaos.test.ts` (86);
  `.gubern/connectors.yaml`, `.gubern/bridge-access.yaml`,
  `config/model-routing.yaml` → `test/remaining-catalogs-chaos.test.ts` (88);
  `.gubern/runs/*.json` → `test/runner-runs-chaos.test.ts` (81);
  `.gubern/gate-checks/*.json` + `reviews/*.json` →
  `test/gate-review-chaos.test.ts` (79);
  `.gubern/reports/*.json` → `test/execution-report-chaos.test.ts` (80);
  `.gubern/runtime-sessions/*.json` → `test/runtime-session-chaos.test.ts`
  (78); `.gubern/worktree-metadata/*.json` →
  `test/worktree-metadata-chaos.test.ts` (82);
  `.gubern/route-reservations/*` → `test/route-budget-chaos.test.ts` (76);
  quatro diretórios de work requests do Context Bridge (`src/local-records.ts`)
  → `test/context-bridge-chaos.test.ts` (72);
  status+lock do supervisor → `test/supervisor-state-chaos.test.ts` (85);
  artefatos publicados do produtor → `test/published-artifacts-chaos.test.ts`
  (89). Nenhuma lacuna nesse escopo (artefatos persistidos de estado e
  configuração do plano de controle). Exclusões reconfirmadas com evidência
  de grep em `src/`: snapshots `discovery/` write-only (somente
  mkdir/open/write/rename + evento em `inspectWorkspace`; nenhum leitor),
  log do supervisor write-only (`SUPERVISOR_LOG_FILE` só em append; o
  leitor de status lê apenas status+lock, pinado na Frente 85),
  `config/autonomy-policy.yaml` e `config/skills-registry.yaml` sem loader
  (zero matches em `src/`; só blueprint/docs) e `events/ledger.ndjson.lock`
  write-only (criado `'wx'`, sem caminho de leitura).
  Leitores fora da enumeração (não são artefato persistido do control
  plane: lêem conteúdo de workspace ou arquivo de entrada do operador, sem
  suíte de caos dedicada): árvore de skill instalada
  (`computeSkillDigest`, `skill verify`), arquivo-proposta de
  `plan decompose --file` e fontes varridas por `workspace inspect|context`.
  Registrados como fronteira/resíduo abaixo, não como lacuna silenciosa.
- (2) Abertura da Camada 2 item g — matriz determinística
  (`test/command-output-conformance.test.ts`, 8 testes) sobre fixture rica
  semeada e fixture fresca sem `.gubern/`, cobrindo comando a comando todos
  os somente leitura com `--output` (28 comandos com `--output json`,
  `workspace validate`, trio bridge + leitores de work request, comandos
  que rejeitam `--output` em qualquer forma e os de mensagem genérica).
  Hipótese do handoff CONFIRMADA por sonda e corrigida: `bridge
  capabilities|metrics` nunca liam `--output` — `--output yaml` retornava
  exit 0, emitia stdout e acrescentava o evento de auditoria da leitura.
  Os demais desvios demonstrados nas sondas, corrigidos no ponto mínimo em
  `src/cli.ts`: (b) `workspace inspect|context` sem whitelist de opções —
  `--output` (e qualquer opção do vocabulário global) era ignorado enquanto
  o comando gravava snapshot/evento; agora `inspect` aceita somente
  `--config` e `context` somente `--config`/`--file`, antes de qualquer
  escrita. (c) `connector list|validate` e `skill verify` chamavam
  `ensureStateInsideProject` (`mkdir`) antes de validar operação/opções —
  vetor inválido criava `.gubern/` e só então falhava; a validação foi
  movida para antes da preparação de estado, preservando o caminho válido.
  (a) `bridge capabilities|metrics` ganharam o mesmo padrão de `bridge
  brief`: whitelist `--config`/`--workspace`/`--output` e `--output`
  somente `json`, antes de carregar estado/autorizar/registrar. Cada vetor
  inválido prova exit não-zero, `stdout` vazio, diagnóstico exato em
  `stderr` e árvore byte-idêntica (hash/modo/`nlink`/tamanho); caminhos
  íntegros provam exit 0 e, para `bridge capabilities|metrics`, saída
  padrão byte-idêntica à de `--output json`. Nenhuma saída válida mudou.
- Controles pinados como resíduos honestos (não corrigidos, por não haver
  efeito fail-closed demonstrável): comandos que rejeitam `--output` em
  qualquer forma inclusive `json` (`plan list|show`, `task show`,
  `review show`, `report show`, `runtime status`, `connector
  list|validate`, `skill verify`) — sempre JSON/texto próprio sem a flag,
  recusam fechado; `ledger summary|freshness|list` aceitam `--output json`
  como no-op válido (saída já era JSON) com valores inválidos recusados.
  `runner doctor` íntegro depende do probe real bwrap/prlimit (classe de
  flake S12/E12/B11, `docs/43` §14.3): a suíte exige o vetor inválido
  sempre e aceita, no caminho íntegro, exit 0 com JSON ou o skip honesto
  do probe com `stdout` vazio — primeira rodada completa falhou só nesse
  probe sob carga paralela (diagnóstico `Sandbox indisponível…`), sem
  relação com a correção; a rodada seguinte foi verde integral.
- Validações: suíte nova isolada 8/8; `npm run check` verde com 1444 testes
  na fase paralela + 40 na serial (1484 no total, 0 falhas, 0 skips;
  baseline pré-frente 1476); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json` do
  `npm install` local removido sem commit. Nenhum teste novo sobe
  sandbox/git reais além do probe já existente do `runner doctor` (fase
  paralela de `scripts/run-tests.mjs` por descoberta automática, sem
  registro).
- Impacto de segurança/autorização e multi-workspace: somente
  endurecimento fail-closed de validação de opções — nenhum grant,
  credencial, rede, provider, `.gubern/` real ou host externo foi lido ou
  gravado; os leitores do Context Bridge seguem exigindo grants exatos por
  workspace/permissão, agora sem registrar evento sob `--output` inválido;
  `workspace inspect|context` não gravam snapshot/evento sob opção não
  prevista. Nenhum acesso cross-workspace novo.
- Orquestração: sessão autônoma da Trilha A — leitura direta do handoff
  (Frente 90 já exatamente definida), estado git/PRs e coord; inventário
  arquivo→leitor→suíte e comando→opções→validação delegado ao `explore`
  free (`deepseek-v4.1-flash-free`) em sessão nova; sondas executadas pelo
  agente principal sobre a CLI compilada (fixtures temporárias) antes de
  qualquer escrita; implementação sequencial no worktree dedicado
  (correções em `src/cli.ts`, suíte nova, ponteiros `docs/11`/`25` e este
  registro), auditoria do diff e gates pelo agente principal. Nenhum
  segredo foi lido ou delegado.
- Riscos residuais: divergência de ergonomia dos comandos que rejeitam
  `--output` em qualquer forma (fail-closed, registrada acima); leitores
  fora da enumeração 2f sem suíte de caos dedicada (árvore de skill,
  arquivo-proposta de `plan decompose`, fontes de `workspace inspect|context`
  — candidatos nomeados na Frente 91); matriz de `--output`/opções dos
  comandos escritores não coberta nesta frente (validação existe por
  handler, matriz própria posterior); probe de sandbox do `runner doctor`
  segue flaky sob carga paralela (classe documentada); condições de
  corrida e artefato coerentemente re-forjado seguem os resíduos das
  Frentes 72–89; frentes gated seguem pendentes de aprovação própria.

## Frente 132-AUTO — C6-19: authorization-gateway além de X1–X12, somente testes (GUB-013 Fatia 1, Camada 6 Bloco B) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/authorization-gateway.test.ts` (X1–X12,
  escrita controlada, L3/L4 e binding de aprovação, auto-aprovação, ferramentas genéricas,
  auto-política, segredos em claro e auditoria) — nada refeito. Sonda pré-suíte sobre a superfície
  direta (grant/policy/request forjados, esparsos, coerção por `toString()`, relógio impossível,
  hash de payload) antes de pinar qualquer vetor.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova
  `test/authorization-gateway-chaos.test.ts` (12 testes) pinando o que já nega fail-closed:
  grant malformado (status fora do conjunto, `secret_ref` com espaço, janela vazia, timestamps
  com offset/sem ms/dia inexistente, escopos duplicados/vazios/maiúsculos, chave extra/ausente,
  entrada `null`/texto, lista não-array), id duplicado invalidando a lista, fronteiras de lista
  512 concede/513 nega e de tempo (`not_before` == agora concede, `expires_at` == agora nega);
  ids com caixa/unicode/espaço/comprimento nascem inválidos sem casar por normalização (64 chars é
  o teto válido, 65 é parse inválido) e texto livre com borda suja ou segredo embutido nega;
  combinações cruzadas de tenant/domínio/produto nos três lados e cada campo de vínculo com sua
  razão; capacidade desconhecida/parcial (tool, purpose, escopo só no grant ou só na regra,
  operação/risco sem regra exata, política vazia, >256 regras); estruturas impossíveis e objetos
  com `toString()` negam sem lançar; relógio inválido/não-Date/que lança vira `internal_error`;
  aprovação nas bordas (`approved_at` == agora concede, `expires_at` == agora expira, aprovação em
  L0/extra/`null` nega); NFC×NFD negam por bytes e NFD idêntico concede; payload `__proto__`/
  `constructor` é dado sem poluir protótipo nem vazar à auditoria; hash direto nas bordas exatas de
  64 KiB em bytes (ASCII e `é` 2 bytes), ciclo, BigInt, `undefined`, esparso, profundidade e
  segredo camelCase aninhado; `authorizationBindingHash`/`revokeGrant` com Error estável PT;
  cache não atravessa pedido alterado na mesma instância.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) `authorize` escapa `TypeError` cru
  (sem decisão nem auditoria) quando `grants` é array esparso — o `map` pula o buraco e o `find`
  lê `grant_id` de `undefined` fora dos blocos `try`; (2) `rules` esparsas da política são
  aceitas (hole ignorado, regra válida concede) — sem capacidade extra além da regra presente,
  mas viola a estrutura densa exigida nas demais superfícies; (3) `createHumanApproval(null)` e
  `new AuthorizationGateway(null)` lançam `TypeError` cru em vez do Error estável PT das demais
  validações diretas. Os demais esparsos/coerções sondados negam (alguns via `internal_error`,
  fail-closed) e estão pinados pelo desfecho.
- **Validações:** focadas nova + `authorization-gateway` 36/36; `npm run check` exit 0; blueprint
  verde; `git diff --check` limpo. (Números finais da corrida completa no corpo do commit/PR.)
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes sobre
  o código já mergeado, sem rede, provider ou credencial real. Os três achados `[ABERTA]` são
  robustez de superfície direta (entrada que só existe sem passar por JSON/CLI), não concessão de
  capacidade nova provada. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-20 — `src/connector-grants.ts` +
  `src/durable-connector-grants.ts` + `src/approver-signature.ts` (GUB-012/013, Bloco B: SOMENTE
  TESTES; replay, forja, expiração, ledger adulterado, assinatura Ed25519 inválida; fail-open
  demonstrado registra `[ABERTA]` e não se corrige em `src/`).

### Registro da Frente 91 (conformidade HELP/docs↔CLI e códigos de saída remanescentes dos somente leitura + caos offline da árvore de skill instalada)

- Branch: `feat/gub-017-help-exit-conformance`; worktree:
  `.Codex/worktrees/feat-gub-017-help-exit-conformance`, a partir da
  `main` integrada então vigente (`c6cbe22`, Frente 90). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` reivindicado no claim da Trilha A.
- (1) Conformidade HELP↔handlers (`test/help-exit-conformance.test.ts`,
  4 testes): os exemplos do bloco `Example:` do HELP são extraídos do
  próprio texto em tempo de execução, os opcionais entre colchetes são
  expandidos para a flag real e cada linha executável roda, na ordem,
  contra fixture íntegra temporária (quatro workspaces com grants exatos
  do Context Bridge, artefatos do produtor, proposta de decomposição,
  sessão v2 `running` semeada pela API de store, repositório Git real do
  workspace `firmvs`), provando exit 0 com as opções anunciadas aceitas —
  inclusive a cadeia escritora completa do bridge
  (`request`→`review`→`plan`→`comment`→leitores), `worktree create`,
  `report`, `runtime recover`, criação/`decompose --apply`/`revise` de
  planos. Duas exceções nomeadas e contadas no teste: `runtime
  retry|auto-retry` despacham worker e exigem host/fake injetado no
  processo (a aceitação de `--profile`/confirmações segue provada pelas
  suítes dedicadas `runtime-restart`/`runtime-effect-identity`; a matriz
  de opções dos escritores é a Frente 92) e `runner doctor` vale como
  controle gated pelo probe real (exit 0 ou o skip honesto
  `Sandbox indisponível` com `stdout` vazio, padrão da Frente 90).
  Drift de texto demonstrado e corrigido no HELP (`src/cli.ts`), sem
  mudar nenhuma saída válida: `--profile` omitia `runtime auto-retry`;
  `--file` omitia `plan decompose`; `--task` omitia os comandos `route`
  (alvo, não só filtro de histórico); `workspace inspect` se declarava
  `(read-only source scan)` sem mencionar o snapshot/evento de
  descoberta que grava no estado local. Teste dedicado fixa as quatro
  descrições contra os handlers.
- (2) Códigos de saída remanescentes dos somente leitura (mesma suíte):
  matriz de entidade bem-formada mas inexistente (`plan show`,
  `task show`, `review show`, `plan risk`, `integration evaluate`) e de
  pré-condições ausentes (`workspace validate` desconhecido e software
  sem Git, `workspace inspect|context` de workspace desconhecido,
  `route resolve` perfil não catalogado e `--task` sem plano,
  `route budget` sem `--task` e sem reserva) provando exit 1, `stdout`
  vazio, diagnóstico em `stderr` e árvore byte-idêntica. Controle honesto
  pinado: `integration evaluate` sem evidência imprime o veredito JSON
  em `stdout` e só então sai com exit 1, sem escrever — semântica
  existente preservada. Nenhum fail-open novo encontrado neste item.
- (3) Caos offline da árvore de skill (`test/skill-tree-chaos.test.ts`,
  9 testes): symlink de arquivo/diretório interno e da raiz, árvore
  ausente, troca por arquivo, `SKILL.md` ausente, caminhos sensíveis
  (`.env`, `.envrc`, nome com `secret`, diretório `.ssh`), `.git`,
  hard link, FIFO, profundidade excessiva e skill/workspace não
  registrados fecham `skill verify` com exit 1, `stdout` vazio, estado
  byte-idêntico e nenhum evento `skill.integrity.checked` novo.
  Fail-opens demonstrados por sonda sobre a CLI compilada e corrigidos
  no ponto mínimo: (a) `skill verify` chamava
  `ensureStateInsideProject` (mkdir) antes de carregar o registry — em
  projeto fresco sem `.gubern/`, o vetor criava o estado e só então
  falhava; o handler não prepara mais estado (o caminho válido, confere
  ou diverge, já o faz via `recordLocalEvent`); (b) `.envrc` escapava de
  `sensitivePath` e entrava no digest enquanto `.env` é bloqueado —
  `.envrc` entrou em `BLOCKED_BASENAMES` (`src/skill-integrity.ts`).
  Controles pinados como estão: digest divergente registra o evento
  com `matches: false` e emite as linhas em `stdout` antes do exit 1
  (nenhuma divergência passa); diretórios vazios e modos de arquivo
  fora do digest; auditoria best-effort de `recordLocalEvent` (o
  `verify` íntegro pode retornar 0 com aviso se o append ao ledger
  falhar — lacuna de observabilidade do mecanismo compartilhado,
  registrada como resíduo, não corrigida só neste handler).
- Ajuste de tolerância na suíte da Frente 90
  (`test/command-output-conformance.test.ts`): o caminho íntegro do
  `runner doctor` sonda o probe real duas vezes (padrão e
  `--output json`); sob a carga paralela atual a segunda sonda falhou
  fechada em duas rodadas completas (classe S12/B11). A mesma
  tolerância honesta do probe (exit 0 com JSON parseável ou
  `Sandbox indisponível` com `stdout` vazio) passou a valer para as
  duas sondas; o vetor inválido continua exigido sempre, antes do
  probe. Nenhuma afirmação de conformidade foi afrouxada.
- Validações: suítes novas isoladas 13/13; `npm run check` verde com
  1457 testes na fase paralela + 40 na serial (1497 no total, 0 falhas,
  0 skips; baseline pré-frente 1484) após as duas rodadas do flake do
  probe descritas acima; `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json`
  do `npm install` local removido sem commit. Nenhum teste novo sobe
  sandbox real além do probe já tratado (`runner doctor`); o Git real
  dos exemplos (`workspace validate`, `worktree create`) segue o padrão
  já exercitado em paralelo por `test/cli.test.ts`, sem registro na
  lista serial de `scripts/run-tests.mjs`.
- Impacto de segurança/autorização e multi-workspace: correções
  fail-closed de ordem de validação e de bloqueio de caminho sensível,
  mais texto do HELP — nenhum grant, credencial, rede, provider,
  `.gubern/` real ou host externo foi lido ou gravado; `skill verify`
  continua metadata-only e sem instalar/executar skills, agora sem
  criar estado sob erro; nenhum acesso cross-workspace novo.
- Orquestração: sessão autônoma da Trilha A — leitura direta do handoff
  (Frente 91 já exatamente definida), estado git/PRs e coord; inventário
  HELP→handlers, caminhos de erro e `computeSkillDigest` delegado ao
  `explore` free (`deepseek-v4.1-flash-free`) em sessão nova; sondas
  executadas pelo agente principal sobre a CLI compilada (fixtures
  temporárias) antes de qualquer escrita; implementação sequencial no
  worktree dedicado (correções em `src/cli.ts`/`src/skill-integrity.ts`,
  duas suítes novas, tolerância na suíte da Frente 90, ponteiros
  `docs/11`/`25` e este registro), auditoria do diff e gates pelo agente
  principal. Nenhum segredo foi lido ou delegado.
- Riscos residuais: exemplos `runtime retry|auto-retry` do HELP não
  executados nesta frente (exigem host injetado; cobertura dedicada
  existente e matriz de escritores na Frente 92); auditoria
  best-effort de `recordLocalEvent` compartilhada por todo o CLI;
  digest sem diretórios vazios/modos; leitores fora da enumeração 2f
  ainda sem caos dedicado (`plan decompose --file` como entrada,
  fontes de `workspace inspect|context`) sem fail-open demonstrado no
  inventário estático; probe de sandbox do `runner doctor` segue
  flaky sob carga paralela (classe documentada); condições de corrida
  e artefato coerentemente re-forjado seguem os resíduos das Frentes
  72–90; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 92 (matriz de conformidade de opções/`--output` e códigos de saída dos comandos escritores locais)

- Branch: `feat/gub-017-writer-option-conformance`; worktree:
  `.Codex/worktrees/feat-gub-017-writer-option-conformance`, a partir da
  `main` integrada então vigente (`f605d68`, Frente 91). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` reivindicado no claim da Trilha A.
- Inventário handler a handler e sondas sobre a CLI compilada antes de
  qualquer escrita: hipóteses registradas nas Frentes 90/91 confirmadas
  ou refutadas com evidência — (i) `makePlan` NÃO tinha whitelist fechada:
  `plan ... --status draft --limit 5 --output json` criava plano+evento
  sob exit 0 ignorando as opções; (ii) `runtime retry|auto-retry`
  validavam `--profile`/confirmações ANTES de ler a sessão (ordem
  fail-closed confirmada), mas DEPOIS de `ensureStateInsideProject`;
  (iii) bridge/route writers já recusavam `--output` inválido/opção
  estranha antes de projeto/autorização (controles pinados).
- Fail-opens demonstrados e corrigidos no ponto mínimo (`src/cli.ts`):
  (a) `task ready|queue|cancel`, `worktree create|remove` e `init` não
  tinham validação alguma de opções — `--output yaml` (ou qualquer opção
  global alheia) era ignorado enquanto transição/worktree/scaffold+
  evento eram gravados sob exit 0; agora conjunto fechado (`--config`
  em task/worktree; `--directory` e zero posicionais em `init`),
  validado antes de preparar o estado. (b) `plan` create ganhou a
  whitelist fechada dos seus 11 campos e as validações puras
  (risco/critérios/orçamento/currency) moveram para antes de
  `ensureStateInsideProject` (`validateNewDependencies` segue depois
  da preparação, pois lista o estado). (c) `gate check`, `runner run`,
  `runtime run|recover|retry|auto-retry` e `runtime supervisor
  start|stop|run` preparavam o estado (mkdir de `.gubern/`) antes de
  validar opções/confirmações/`--profile`/`--interval-ms` — a
  preparação desceu para dentro de cada ramo escritor, após as
  validações; `runtime supervisor status` segue somente leitura sem
  preparar. (d) `review run`: a checagem por contagem foi substituída
  pela whitelist `--config|--reviewer|--report` e
  `--reviewer`/`--report`/formato do Report ID passaram a ser
  validados antes da preparação do estado.
- Suíte nova `test/writer-option-conformance.test.ts` (4 testes):
  projeto fresco sem `.gubern/` (29 vetores: nenhum cria estado),
  `init` sem escrita sob vetor inválido (+ controle válido),
  fixture íntegra com plano semeado e repositório Git (20 vetores com
  snapshot byte-idêntico, entidade ainda `draft`, precedências
  opção/confirmação antes de sessão inexistente e `--output` antes do
  par negado do bridge) e controles válidos (envelope JSON do `plan`
  com as mesmas 12 chaves, textos de `task ready`/`worktree create`/
  `remove` inalterados sob exit 0). Nenhum teste novo sobe sandbox
  real; dispatch segue somente pelos fakes/hosts das suítes existentes.
- Validações: suíte nova isolada 4/4; `npm run check` verde com 1461
  testes na fase paralela + 40 na serial (1501 no total, 0 falhas,
  0 skips; baseline pré-frente 1497); `bash ./scripts/validate-blueprint.sh`
  e `git diff --check` verdes no worktree dedicado;
  `package-lock.json` do `npm install` local removido sem commit.
- Impacto de segurança/autorização e multi-workspace: correções
  fail-closed de ordem de validação e conjuntos fechados de opções —
  nenhum grant, credencial, rede, provider, `.gubern/` real ou host
  externo foi lido ou gravado; nenhuma autorização nova foi concedida
  ou consultada antes das recusas (bridge/route seguem com a ordem
  anterior pinada como controle); nenhum acesso cross-workspace novo.
- Orquestração: sessão autônoma da Trilha A — leitura direta do handoff
  (Frente 92 já exatamente definida), estado git/PRs e coord; inventário
  handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova; sondas executadas pelo
  agente principal sobre a CLI compilada (fixtures temporárias) antes
  de qualquer escrita; implementação sequencial no worktree dedicado
  (correções somente em `src/cli.ts`, suíte nova, ponteiros
  `docs/11`/`25` e este registro), auditoria do diff e gates pelo
  agente principal. Nenhum segredo foi lido ou delegado.
- Riscos residuais: vetor de entidade inexistente após a preparação do
  estado segue criando `.gubern/` em escritores cujo corpo prepara o
  estado antes de ler a entidade (ex.: `report <task>` inexistente) —
  fora da definição de vetor inválido desta frente (opções/`--output`/
  campo obrigatório), pinado como comportamento existente;
  `validateNewDependencies` do `plan` create segue após a preparação;
  auditoria best-effort de `recordLocalEvent` compartilhada por todo o
  CLI (registrada desde a Frente 91); leitores `plan decompose --file`
  e fontes de `workspace inspect|context` seguem sem caos dedicado
  (sem fail-open demonstrado); probe de sandbox do `runner doctor`
  segue flaky sob carga paralela (classe documentada); condições de
  corrida e artefato coerentemente re-forjado seguem os resíduos das
  Frentes 72–91; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 93 (ergonomia e observabilidade da CLI local: `status` composto e `--output json` no connector, GUB-017)

- Branch: `feat/gub-017-cli-ergonomics-observability`; worktree:
  `.Codex/worktrees/feat-gub-017-cli-ergonomics-observability`, a partir da
  `main` integrada então vigente (`53cedce`, Frente 92). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` e `src/connector-registry.ts` reivindicados no claim da
  Trilha A.
- Inventário handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova e sondas sobre a CLI
  compilada (projetos fresco e rico em diretório temporário) antes de
  qualquer escrita: (i) não existia visão única somente leitura —
  `doctor` não cobre ledger/gaps/custo, `alerts` exige `--stale-after` e
  relê sessões de runtime além da inspeção, e `ledger gaps|freshness` e
  `runtime cost` cada um relê fontes sobrepostas; (ii) `connector
  list|validate` eram os únicos leitores estruturados somente em texto e
  o caminho válido criava `.gubern/` via `ensureStateInsideProject` antes
  de o loader falhar por catálogo ausente (demonstrado em projeto
  fresco); (iii) os comandos já-JSON que rejeitam `--output`
  (`plan list|show`, `task show`, `review show`, `report show`,
  `runtime status`) seguem pinados como controle das Frentes 75/90 —
  divergência cosmética sem lacuna demonstrada, não alterados.
- Entrega em `src/cli.ts`: (a) novo comando de topo `gubern status
  --stale-after <s> [--output json]`, somente leitura, que valida opções
  fechadas e limiar antes de ler, usa `assertStateInsideProjectReadOnly`
  e lê cada fonte existente uma única vez — registry/workspaces como o
  `doctor`, uma inspeção de recuperação cujas sessões são reusadas (sem
  a segunda leitura de sessões que `alerts` faz), planos, ledger
  verificado e sessões — compondo os mesmos avaliadores puros de
  `ledger gaps`, `ledger freshness`, `alerts` e `runtime cost`, mais
  contadores de tarefas por status e o resumo/head do ledger já
  verificados; achados são exit 0, opção ou fonte inválida falha fechado
  sem stdout parcial (tudo é computado antes de imprimir), projeto sem
  estado relata zeros com `state_present: false`, JSON com
  `read_only: true` e custo herdado do relatório de origem
  (`unverified`, nunca billing oficial); nenhum evento, transição ou
  lock é criado/alterado/removido. (b) `connector list|validate` com
  conjunto fechado `--config`/`--output`, mensagem própria por operação,
  assertiva somente leitura no lugar de `ensureStateInsideProject` e
  projeção JSON aditiva dos mesmos valores (`connectors[]` /
  `entries`, `read_only: true`); texto padrão byte-idêntico nos caminhos
  íntegros. Em `src/connector-registry.ts`: diretório de estado ausente
  devolve o mesmo diagnóstico amigável de catálogo ausente, nunca o
  ENOENT cru do `realpath` (o loader agora é alcançável sem o antigo
  `mkdir` prévio do handler).
- Suíte nova `test/cli-ergonomics-observability.test.ts` (6 testes):
  `status` fresco com zeros exatos (chaves JSON fechadas, `by_status`
  com os 8 estados, nenhuma criação de estado), matriz de vetor
  inválido do `status` em projeto fresco (exit não-zero, `stdout` vazio,
  árvore byte-idêntica), `status` rico com valores conferidos contra os
  comandos irmãos (`ledger gaps`, `runtime cost`, `ledger summary`,
  `alerts` salvo `evaluated_at`, `doctor`), fonte corrompida (ledger e
  plano) fechando sem stdout parcial, connector com texto byte-idêntico
  ao contrato anterior (strings capturadas da CLI pré-edição), JSON
  aditivo, catálogo vazio e projeto fresco sem criar estado. A matriz
  da Frente 90 (`test/command-output-conformance.test.ts`) foi
  atualizada: connector entra em `JSON_SUPPORTED`, sai de
  `OUTPUT_REJECTED` e o vetor fresco passa a esperar o diagnóstico do
  loader sem criação de estado. Exemplos `status` e `connector` foram
  acrescentados ao HELP e são executados pela suíte da Frente 91;
  `README.md` (vocabulário e prosa), `docs/11` (GUB-017) e `docs/25`
  (GUB-017/GUB-012) atualizados como ponteiros.
- Validações: suítes focadas (`cli-ergonomics-observability`,
  `command-output-conformance`, `help-exit-conformance`,
  `contract-conformance`) 28/28; `npm run check` verde com 1467 testes
  na fase paralela + 40 na serial (1507 no total, 0 falhas, 0 skips;
  baseline pré-frente 1501); `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado; `package-lock.json`
  do `npm install` local removido sem commit.
- Impacto de segurança/autorização e multi-workspace: entrega somente
  leitura sobre o estado do projeto configurado, exatamente como
  `doctor`/`alerts`/`ledger gaps`/`runtime cost`; nenhum grant,
  credencial, rede, provider, evento ou host externo foi usado ou
  criado; nenhum filtro de workspace foi adicionado e nenhum acesso
  cross-workspace novo existe (o `status` não resolve raízes de
  workspace além do `stat` já feito pelo `doctor`). O custo composto é
  o relatório `worker_reported`/`unverified` de origem, sem nenhuma
  verificação nova de preço ou billing.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff (Frente 93 já exatamente definida), estado git/PRs e coord;
  inventário delegado ao `explore` free em sessão nova, sem leitura de
  segredos; sondas e implementação sequenciais do agente principal no
  worktree dedicado (duas correções mínimas em `src/cli.ts`, uma no
  loader do connector, suíte nova, atualização da matriz da Frente 90
  e ponteiros), auditoria do diff e gates pelo agente principal.
- Riscos residuais: `alerts` segue relendo sessões além da inspeção
  (o `status` não corrige o comando irmão, apenas não repete o
  padrão); `alerts.evaluated_at` embutido no JSON composto é o
  instante da composição, como no comando de origem; leitores
  `plan decompose --file` e fontes de `workspace inspect|context`
  seguem sem caos dedicado (definidos como Frente 94); o vetor de
  entidade inexistente após a preparação do estado em escritores
  segue o comportamento pinado da Frente 92; condições de corrida e
  artefato coerentemente re-forjado seguem os resíduos das Frentes
  72–92; frentes gated seguem pendentes de aprovação própria.

### Registro da Frente 94 (caos offline dos leitores `plan decompose --file` e das fontes de `workspace inspect|context`, GUB-004/GUB-015/GUB-017)

- Branch: `feat/gub-017-decompose-workspace-chaos`; worktree:
  `.Codex/worktrees/feat-gub-017-decompose-workspace-chaos`, a partir da
  `main` integrada então vigente (`d627256`, Frente 93). Nenhum
  `claimed_path` da Trilha B (Fatia 8 do GUB-008) foi tocado
  (`scripts/validate-blueprint.sh` apenas executado); `docs/11`, `docs/25`
  e este handoff somente no fechamento sob rebase + merge lock;
  `src/cli.ts` não foi alterado.
- Inventário handler a handler delegado ao `explore` free
  (`deepseek-v4.1-flash-free`) em sessão nova e sondas sobre a CLI
  compilada (projeto/workspace temporários) antes de qualquer escrita:
  mapa fonte→leitor→escrita-só-no-válido dos dois leitores refeito sem
  presumir a cobertura das Frentes 72–93. Ordem confirmada nos handlers:
  opções fechadas antes de ler, descoberta/leitura completa antes de
  snapshot/evento/stdout, e nenhum estado criado pelo `plan decompose`
  sem `--apply`.
- Fail-opens demonstrados por sonda e corrigidos nos donos:
  `src/plan-decomposition.ts` — o loader aceitava (exit 0, com
  emissão) proposta com chave JSON duplicada no topo ou no `budget`,
  proposta com byte UTF-8 inválido dentro de string (decodificação com
  substituição silenciosa) e não reconferia o tamanho lido contra o
  `stat` do handle; agora lê bytes, exige `byteLength` igual ao
  `stat`, decodifica com `TextDecoder` fatal e re-parseia com
  `uniqueKeys: true` do YAML após o `JSON.parse` (padrão do loader de
  artefatos do Context Bridge, Frente 89), recusando fechado.
  `src/workspace-discovery.ts` — fonte não-UTF-8 entrava no inventário
  (o contexto jamais a leria de volta) e agora é classificada
  `skipped_unsupported`; arquivo ilegível (leitura) e subdiretório
  ilegível (varredura) eram engolidos com `truncated: false` e agora
  marcam `truncated: true` (contrato de `docs/14`: degradar relatando,
  como os demais limites — nunca inventário completo silencioso);
  `MAX_CANDIDATES` só era checado na entrada de cada diretoria e uma
  única diretoria com 10.050 candidatos terminava com
  `candidate_files: 10052` e `truncated: false` — o laço agora para ao
  exceder o teto e marca truncamento; crescimento entre `stat` e
  leitura vira `skipped_unsupported` + `truncated` (corrida, sem prova
  determinística offline — resíduo registrado).
- Controles pinados como comportamento por desenho, não corrigidos:
  modo do arquivo de proposta (`0644` de entrada do operador; só
  regular/não-symlink/`nlink=1`/teto//raiz são contrato do leitor);
  hardlink dentro da árvore do workspace legível em discovery e
  context (árvore do próprio operador delimitada pela raiz, conteúdo
  re-vinculado por SHA-256 no contexto — distinto dos artefatos de
  estado `nlink=1` das Frentes 72–93); `workspace context` valida a
  seleção só após rodar a descoberta inteira (sem escrita nesse
  caminho — resíduo de ordem); corrida `realpath`→`open` no discovery
  sem reconferência de inode (resíduo); falha de evento via
  `recordLocalEvent` best-effort segue aviso em `stderr` com exit 0
  (padrão compartilhado de escritores desde a Frente 91).
  `src/workspace-context.ts` já era estrito (UTF-8 fatal, SHA/tamanho
  pós-leitura, inode antes/depois) e não foi alterado.
- Suíte nova `test/plan-decompose-workspace-chaos.test.ts` (24
  testes): 11 vetores no loader da proposta via CLI (chave duplicada
  no topo e no `budget`, UTF-8 inválido, truncado, vazio, hardlink,
  symlink, oversize, campo extra, dependência desconhecida, 101
  passos) com exit não-zero, `stdout` vazio e árvore byte-idêntica,
  mais ausente/fora-da-raiz e o mesmo vetor duplicado sob `--apply`
  (nenhum plano/estado criado); discovery com fonte não-UTF-8 fora do
  inventário sem vazar sentinela, ilegível/subdiretório ilegível
  truncados (skip honesto sob uid 0), 10.050 candidatos em uma
  diretoria parados no teto com truncamento, controles de hardlink/
  arquivo grande/symlink de diretório e raiz não-diretório recusando
  sem estado; contexto saudável com evento e seleção inválida
  (não-UTF-8, duplicada, fora do inventário, >64 KiB, ausência de
  `--file`) recusando sem estado, e hardlink na árvore pinado como
  controle. Ponteiros em `docs/11` (GUB-004/GUB-015/GUB-017) e
  `docs/25` (GUB-004/GUB-015/GUB-017) atualizados como cláusulas.
- Validações: suítes focadas (`plan-decompose-workspace-chaos` 24/24;
  `plan-decomposition` + `cli` 106/106); `npm run check` verde com
  1491 testes na fase paralela + 40 na serial (1531 no total, 0
  falhas, 0 skips; baseline pré-frente 1507);
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes
  no worktree dedicado; `package-lock.json` do `npm install` local
  removido sem commit.
- Impacto de segurança/autorização e multi-workspace: nenhum acesso
  cross-workspace novo, nenhum grant, credencial, rede ou provider;
  as correções apenas fecham leituras locais antes ambíguas ou
  silenciosas sobre o próprio projeto/workspace configurado. A
  seleção por `--file` segue exigindo presença no inventário da
  descoberta fresca, e arquivo não-UTF-8 nem chega ao inventário.
- Orquestração: sessão autônoma da Trilha A — leitura direta do
  handoff (Frente 94 já exatamente definida), estado git/PRs e coord;
  inventário delegado ao `explore` free em sessão nova, sem leitura de
  segredos; sondas e implementação sequenciais do agente principal no
  worktree dedicado (duas correções mínimas nos módulos donos, suíte
  nova e ponteiros), auditoria do diff e gates pelo agente principal.
- Riscos residuais: corridas stat→leitura e `realpath`→`open` sem
  prova determinística seguem resíduos pinados (com reconferência de
  tamanho pós-leitura adicionada nos dois donos); artefato
  coerentemente re-forjado segue indistinguível por desenho local;
  ordem de validação do contexto (descoberta completa antes da
  seleção) e o `recordLocalEvent` best-effort seguem pinados;
  escritores que preparam `.gubern/` antes de recusar entidade
  inexistente seguem o resíduo nomeado nas Frentes 92/93 (definido
  como Frente 95); frentes gated seguem pendentes de aprovação
  própria.

## Frente 133-AUTO — C6-20: grants de conector e assinatura Ed25519 além da nominal, somente testes (GUB-012/013, Camada 6 Bloco B) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/connector-grants.test.ts` (emissão
  vinculada ao hash, segredo em claro, janelas, idempotência, revogação, expiração, gateway,
  auditoria), `test/durable-connector-grants.test.ts` (persistência, replay sem assinatura,
  ledger reescrito/corrompido, chave revogada) e `test/approver-signature.test.ts` (troca de
  campo quebra a assinatura, registro básico) — nada refeito. Sonda pré-suíte sobre a superfície
  direta dos três módulos antes de pinar qualquer vetor.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova
  `test/connector-grant-chaos.test.ts` (14 testes) pinando o que já nega fail-closed: bordas
  temporais exatas (TTL de 30 dias concede/no +1 ms nega, `expires_at` == agora nega,
  `not_before` == agora ativa, futuro fica `pending`, aprovação expirando == agora →
  `approval_expired`, janela de 60 min exata passa e +1 ms vira `approval_invalid`, hash de
  aprovação em maiúsculas nega); campos malformados com razões estáveis sem armazenar (issuer
  512 concede/513 nega, 65 escopos, escopo maiúsculo, domínio numérico, mês inexistente,
  segredo em `resource`, credenciais em URL no `issuer`); reemissão de grant revogado/expirado
  devolve o registro existente sem ressuscitar e com hash diverso conflita mesmo revogado;
  memória terminal da revogação (segunda revogação preserva o primeiro motivo/autor, motivo em
  caixa alta negado), guardas de `revokeConnection`/`onInvalidate`/`gatewayGrants` com Error PT;
  `sweepExpired` dispara uma única vez na expiração exata e nunca para revogado; `checkIssue`
  não armazena mas audita; teto de 4096 grants (`capacity_exceeded`); assinatura cruzada entre
  chaves, replay para outra aprovação, chave extra dentro da aprovação e `approved_by` numérico
  negam; registro com 64 aprovadores concede/65 nega, esparso e chave pública com espaço negam,
  dois pares de chave do mesmo aprovador são aceitos; replay durável rejeita emissão com issuer
  adulterado (`issuance_hash_mismatch`, original intacto), revogação de grant inexistente
  (`grant_not_found`), revogação com hash errado e com motivo em caixa alta (`malformed`),
  aceita reemissão duplicada idêntica sem nova rejeição, rejeita replay com aprovação expirada
  na gravação (`approval_window`) deixando o gateway sem grant e negando a autorização;
  entradas malformadas de `issue`/`revoke` duráveis não escrevem no ledger, segunda revogação
  durável é `already_revoked` sem novo evento e `sync()` concorrente aplica uma única vez com
  uma única invalidação.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) escopos esparsos e `domain` objeto
  com `toString()` fazem `issue()` escapar com Error PT "Payload contém valor não
  serializável." sem devolver resultado deny nem registrar auditoria (nada é armazenado);
  (2) timestamp com mês inexistente escapa como `RangeError` cru de `grantIssuanceHash` direto
  e de `parseApproverRegistry` (`revoked_at`) — via `issue()` nega como `invalid_issuance`;
  (3) `verifyGrantApprovalSignature` com registro `null` escapa `TypeError` cru, e com `at`
  inválido ou `revoked_at` forjado não-canônico ignora a revogação da chave (só alcançável com
  registro/relógio forjados pela superfície direta; o registro via parser é conferido);
  (4) `signGrantApproval` coage `keyId` não-string (`123`/`null` casam o regex via `String()`),
  chave `null` escapa `TypeError` cru e assinatura base64 sem padding verifica (mesmos bytes).
  Observação de fronteira pinada sem decisão: `restoreIssued` limpa os campos de revogação e
  não revalida hash/assinatura — é API de chamador confiável e a camada durável verifica antes.
- **Validações:** focadas nova + vizinhas 46/46; `npm run check` com 2029 paralelos verdes e
  seriais 38/40 (B11 de probe `bwrap`/`prlimit` falhou sob carga na corrida completa e passou
  isolado na rerun 1/1 — flake de probe já documentado); blueprint verde; `git diff --check`
  limpo. (A rotação mínima abaixo foi feita depois da corrida completa; a suíte focada do
  handoff é reexecutada no fechamento.)
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes
  sobre o código já mergeado, sem rede, provider ou credencial real e nenhum byte de `src/`
  alterado. Os achados `[ABERTA]` são robustez da superfície direta (entradas que só existem sem
  passar pelo parser/ledger), sem concessão de capacidade nova provada. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Rotação do handoff:** registro desta frente excederia o teto de 256 KiB do teste de
  rotação; a Frente 101 foi movida verbatim para `docs/34-agent-handoff-archive.md` (bytes
  totais conservados; a rotação integral da C6-25 segue na fila quando o arquivo passar de
  300 KB).
- **Próxima frente exata desta fila:** C6-21 — `src/approval-flow.ts` (GUB-012/013 Fatia 3,
  Bloco B: SOMENTE TESTES; estado persistido da aprovação interativa adulterado/duplicado/fora
  de ordem; fail-open demonstrado registra `[ABERTA]` e não se corrige em `src/`).
## Frente 134-AUTO — C6-21: approval-flow sob replay adulterado/duplicado/fora de ordem (Bloco B, somente testes)

- **Cobertura prévia conferida (não refeita):** `test/approval-flow.test.ts` (7 testes: fluxo
  L3 ponta a ponta com gateway/consumo único, L4 com assinatura válida/inválida também no
  replay, decisão forjada de assinatura L4 direta no ledger, linhagem/vínculo/autoaprovação,
  expiração nos dois limites, pedidos inválidos/hash errado, corrida de consumo entre duas
  instâncias). Sondas pré-suíte sobre o replay do `apply()` e a superfície direta antes de pinar.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/approval-flow-chaos.test.ts`
  (11 testes) pinando o que já nega fail-closed: eventos `approval.decided` adulterados no
  replay (vínculo forjado → `binding_mismatch`; decisão do próprio agente → `self_approval`;
  `decided_at` antes do pedido ou == `expires_at` → `approval_window`; `decision` fora do
  conjunto e `action_hash` inválido/maiúsculo → `malformed`; id ausente → `malformed`), sempre
  pendente e nunca consumível; fora de ordem/duplicados (decisão de id inexistente →
  `not_found`, consumo antes de aprovar → `not_approved`, `requested` duplicado →
  `duplicate_request`, segunda decisão → `not_pending` com a primeira vencendo, expiração após
  estado terminal → `not_open`); `approval.requested` forjado fora da envelope (TTL 29 s e
  15 min+1 ms → `ttl_out_of_range`; risco L2, `turn_seq` 0/fracionário/string, hashes
  maiúsculos/curtos, sessão não-UUID → `malformed`, sem registro); fronteira de confiança do
  ledger pinada (pedido forjado bem-formado vira pendente no replay, mas `decide()` recalcula
  o vínculo e nega com `binding_mismatch` — nunca aprova); expiração prematura →
  `premature_expiry`, `expired_at` == `expires_at` aceita, evento `approval.*` desconhecido →
  `unknown_event`; segundo `approval.consumed` forjado → `not_approved` com consumo único
  preservado; L3 ignora assinatura lixo, deny L4 dispensa assinatura, re-pedido idempotente
  preserva linhagem/prazo originais; decisão concorrente idêntica em duas instâncias devolve a
  mesma aprovação (duplicado idempotente do ledger, mesmo `action_hash`) e o consumo continua
  único; ledger truncado a prefixo válido faz o `sync()` da instância viva rejeitar com erro PT
  de divergência e o registro truncado não ressuscita na reabertura; um byte adulterado no
  payload faz a reabertura rejeitar com `Hash inválido`.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) `request(null/undefined)` escapa
  `TypeError` cru (lê `ttl_ms` antes da guarda de tipo); (2) relógio impossível
  (`now` → `Date` NaN) escapa `RangeError` cru de `toISOString()` em `request()`;
  (3) `decide()` L4 com `registry` nulo escapa `TypeError` cru na verificação de assinatura
  (nada é aprovado — o registro segue pendente — mas sem resultado estável; `deny` com
  registro nulo funciona); (4) coerção por `RegExp.test`: `approval_request_id` numérico passa
  na forma pelo `ID` (request → `binding_mismatch` sem registro; decide/consume → `not_found`)
  e `signActionApproval` assina com `keyId` 123/`null` coercionado (a verificação da decisão
  nega depois por `typeof`, fail-closed); (5) `signActionApproval` com chave nula escapa
  `TypeError` cru (chave RSA e `keyId` malformado lançam Error PT estável). Nenhum vetor
  demonstrou concessão de capacidade nova: toda anomalia nega ou não grava.
- **Validações:** focadas 18/18 (nova + nominal); `npm run check` exit 0; blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes
  sobre o código já mergeado, sem rede, provider ou credencial real e nenhum byte de `src/`
  alterado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-22 — `src/control-plane-leases.ts` +
  `src/control-plane-events.ts` + `src/control-plane-frames.ts` (GUB-016 Fatia 2a, Bloco B:
  SOMENTE TESTES; regressão de fencing token, journal truncado/replay, frames
  malformados/excessivos).

## Frente 135-AUTO — C6-22: vetores de leases/events/frames do control plane além da nominal (GUB-016 Fatia 2a, Bloco B)

- **Cobertura prévia conferida (não refeita):** `test/control-plane-leases.test.ts` (9 testes:
  fence crescente, fence velho recusado, bordas de renovação/expiração, grant após
  deadline+grace, recoverAfterBoot idempotente, cancelamento durável, grants concorrentes
  na mesma instância, entrada inválida/estado corrompido), `test/control-plane-events.test.ts`
  (8: seq único/conflito, lacuna, concorrência mesma sessão, frames/journals inválidos,
  resumo tardio, resume/anel, janela de ack, overflow), `test/control-plane-frames.test.ts`
  (4: heartbeat fechado, limites de lote/frame, tamanho antes do parse, complete/artefato).
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/control-plane-chaos.test.ts`
  (17 testes) pinando o que já nega fail-closed: bordas exatas de deadline (heartbeat em
  deadline−1 renova, em deadline → `lease_lapsed`), deadline+grace (expira/vence só em +1 ms),
  TTL MIN/MAX exatos aceitos e abaixo/acima/fracionário/string/NaN → `invalid`; `authorize`
  sem relógio próprio (10 dias após o prazo ainda autoriza até `expireDue` transicionar, e o
  heartbeat já lapseia); estado persistido forjado estruturalmente quebrado (`last_fence` <
  fence corrente, `schema_version` 2, `deadline_ms` string) rejeitado com
  `Registro de lease inválido.`; `recoverAfterBoot` não estende lease `completed`; journal com
  lote fora de ordem (ordenado antes de aplicar), duplicado idêntico no mesmo lote
  (appended 1/duplicates 1), conflito no mesmo lote → `EventConflictError` sem escrever, frame
  de exatamente `MAX_FRAME_BYTES` aceito e +1 → `Frame inválido.`; journal truncado exatamente
  na fronteira de linha relê o prefixo e aceita re-gravar o seq perdido com conteúdo novo;
  linha com seq forjado saltado (hash do frame válido) → `Journal de eventos corrompido.`;
  relay aceita primeiro seq arbitrário (5) como âncora do anel, `resume` com epoch `undefined`
  → `resync/epoch_changed`, afterSeq −1 → `resync/out_of_ring`; assinante na borda exata de
  bytes da fila (== aceita, +1 → um `resync` e fecha); frames: corpo de exatamente
  `MAX_BODY_BYTES` aceito (com padding de espaços), +1 → `too_large`, teto medido em bytes
  multibyte antes do parse, frame de exatamente `MAX_FRAME_BYTES` e lote de exatamente
  `MAX_FRAMES_PER_BATCH`; coerções de frames (`fence` 1.0 aceito, 2^53/string recusados,
  workspace numérico recusado, uuid maiúsculo recusado, chave duplicada no JSON vence a
  última, `type` vazio aceito, `result` array e `bundle_bytes` 1.5 recusados, 0 aceito);
  `__proto__` no fio recusado no topo (conjunto fechado de chaves) e aceito dentro do frame
  sem poluir `Object.prototype`.
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em
  `.Codex/coord/inbox-human.md` para decisão humana):** (1) grants concorrentes entre DUAS
  instâncias do `ControlPlaneLeaseStore` no mesmo diretório concedem ambos `ok` com o mesmo
  fence=1 (a serialização é por instância; o disco fica coerente e só um `lease_id` autoriza
  depois, mas dois leases “vivos” exibem o mesmo fence — regressão de fencing observável);
  (2) o reload de leases aceita inconsistências forjadas no arquivo (`state=active` com
  `ended_reason=completed`/`ended_at` preenchidos, `ttl_ms`/prazo muito além do teto de 300 s
  com heartbeat de 1 ms, `granted_at` não-data, chave top-level extra) — `parseLease` confere
  cada campo isoladamente, sem coerência entre state/ended_*/timings; (3) `worker_id`/
  `workspace_id` `undefined` passam no `grant` por coerção de `RegExp.test` para a string
  `"undefined"` (ID válido), o campo some do JSON persistido e TODA leitura seguinte do
  arquivo falha fechada com `Registro de lease inválido.` (autoenvenenamento do estado);
  (4) superficie direta com TypeError cru: `heartbeat(null)`/`grant(null)` síncronos e
  `authorize(null)` rejeitado, `EventJournal.append` com lote esparso/nulo/item nulo/frame
  circular, `lateEventsSummary` esparso/nulo, `new StreamSubscriber(null)` lê `window` de null,
  `parseHeartbeatBody(null/undefined)`; (5) `EventJournal.read` com limite negativo usa a
  semântica crua de `slice` (limite −1 devolve tudo menos o último evento) e limite fracionário
  trunca; (6) journal tolera linha em branco no meio e chave extra na linha sem reclamar, e a
  truncagem na fronteira não tem âncora de cauda (hash é por frame); (7) frames:
  aninhamento profundo (~100 mil níveis) escapa como `RangeError` cru do `JSON.stringify`
  posterior ao parse em vez de `FrameError` — nunca é aceito, mas sem o código estável.
  Nenhum vetor demonstrou escrita com fence alheio aceita pelo journal/frames nem concessão de
  capacidade nova: toda anomalia nega, não grava, ou apenas envenena o próprio estado local.
- **Validações:** focada 17/17 (3 reruns estáveis, incl. a corrida cross-instance);
  vizinhos leases/events/frames verdes; `npm run check` exit 0; blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes
  sobre o código já mergeado, sem rede, daemon, provider ou credencial real e nenhum byte de
  `src/` alterado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do
  arranjo, GUB-016 além desta fatia local, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-23 — `src/runtime-adapter.ts` (GUB-008, Bloco B:
  SOMENTE TESTES; respostas falsas de provider só com fakes locais).

## Frente 136-AUTO — C6-23: vetores de respostas falsas de provider no runtime adapter (GUB-008, Bloco B, somente testes)

- **Cobertura prévia conferida (não refeita):** `test/runtime-adapter.test.ts` (11 testes: protocolo v1 ponta a ponta, cancelamento, campos desconhecidos/task divergente, resultado final obrigatório, envelopes inválidos, prompt pronto em perfil v1, frame após o resultado, perfil adulterado, probe de sandbox indisponível, worktree fora do gerenciado, frame sem newline final) + suítes vizinhas (`runtime-session-chaos`, `runtime-effect-identity`, `runtime-recovery`, `runtime-real-bridge`, `owner-runtime-host`) que exercitam o adapter indiretamente.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/runtime-adapter-chaos.test.ts` (14 testes) com fake local `RawChunkHost` emitindo bytes arbitrários: linhas malformadas/escalares/`null`/array/objeto vazio/aninhamento de 30 mil colchetes → `protocol_error` sem nunca aceitar resultado e persistido assim; borda exata de linha (65536 bytes aceitos, 65537 → `protocol_error`, >64 KiB sem newline cortado no buffer); `usage` forjado (`1e999` vira Infinity em tokens/custo, negativo, fracionário, moeda minúscula, chave extra, não-objeto) → `protocol_error`; campos forjados do resultado (chave extra, `files_changed` com `../`/absoluto/barra invertida/segmento `.`, `approval_request_id` numérico, `uri` de artefato escapando, `sha256` curto, check com chave extra, status desconhecido) → `protocol_error`, enquanto `approval_request_id: null` e `sha256` maiúsculo seguem aceitos (pinado); `__proto__` extra no frame recusado pelo conjunto fechado de chaves, sem poluir `Object.prototype`; frame `reconciliation` em perfil v1 recusado; divergências do host mapeadas fechadas (`exit_code` 3 com resultado `succeeded` → `failed` com `result_status` auditável, `timed_out`/`output_limit` preservados); framing determinístico (CRLF, linhas em branco, multibyte dividido entre chunks via `StringDecoder`, chaves duplicadas com última vencendo); frame após o resultado final → `protocol_error` mantendo `result_status` persistido; fronteira de inundação (9999 status + resultado = 10000 eventos aceitos, o 10001º → `protocol_error`).
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em `.Codex/coord/inbox-human.md` para decisão humana):** (1) coerção por `String()` nos enums do protocolo: `status` do resultado como array `["succeeded"]` é aceito, a sessão termina `needs_approval` (não sucede), mas `result_status: ["succeeded"]` é persistido e relido como array — corrupção persistida do registro; `status` de check/tool/evento como array também passa (`["passed"]`/`["completed"]`/`["running"]`) e chega aos consumidores do stream tipado como string; (2) erro lançado pelo host vira `spawn_error` correto, mas a mensagem crua (até 500 chars) vai para um `text_delta` do stream — uma mensagem com caminho absoluto de credencial vaza para quem consome os eventos; (3) `RunnerResult` numericamente impossível do host (`duration_ms` NaN/negativo, `exit_code` fracionário) faz a escrita final falhar e a sessão fica eternamente não-terminal (`starting` em memória e no disco, com aviso no stream) em vez de um terminal de erro explícito — `exit_code` 9999, porém, é aceito e persistido; (4) `cancel()` é apenas consultivo para o host: fake que ignora o `AbortSignal` e completa com sucesso faz `cancel()` retornar `succeeded` (o host real de sandbox honra o sinal; o adapter não força `cancelled`); (5) superfície direta com `TypeError` cru: `start(null)`, `stream(null)`, `status(null)`, `cancel(null)` e `retry(id, null)` escapam sem decisão estável. Nenhum vetor demonstrou sucesso forjado: toda anomalia nega, degrada para status pior ou apenas polui o próprio registro local.
- **Validações:** focadas 53/53 (nova + `runtime-adapter.test.ts`); `npm run check` exit 0; blueprint verde; `git diff --check` limpo. (Detalhe de contagens/PR no registro de fechamento em `.Codex/coord/sprint-progress.md` e no inbox.)
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes com fakes locais sobre o código já mergeado, sem rede, provider real, VPS ou credencial e nenhum byte de `src/` alterado. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-008 fora do arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-24 — `src/owner-runtime-quota.ts` + `src/owner-runtime-host.ts` (GUB-008/014, Bloco B: SOMENTE TESTES; concorrência e estado adulterado).
## Frente 137-AUTO — C6-24: vetores de concorrência e estado adulterado da quota/host de runtime do dono (GUB-008/014, Bloco B, somente testes)

- **Cobertura prévia conferida (não refeita):** `test/owner-runtime-quota.test.ts` (8: janelas/concorrência/turnos/pausas/auditoria), `test/owner-runtime-host.test.ts` (6: plano/firewall/mismatch/credenciais no HOME/liberação em erro), `test/durable-owner-quota.test.ts` (6: persistência entre processos, corrida cross-process pela única vaga, exaustão/pausa cruzadas, caps duráveis, recoverStale nominal) e `test/gub008-local-chaos.test.ts` (ledger da quota durável corrompido/adulterado/truncado). Nada disso foi refeito.
- **Entrega (somente testes, nenhum `src/` tocado):** suíte nova `test/owner-runtime-chaos.test.ts` (25 testes) pinando o que já nega fail-closed: bordas exatas de janela (teto em boundary−1 ms com `retry_after` exato, liberado no boundary; relógio voltando mantém o início futuro contando, com retry no futuro), bordas de registro (60 s/31 d/10000 exatos aceitos e vizinhos recusados, 4 janelas sim/5 não, duplicada e chave extra não), execução duplicada com folga de concorrência lança PT sem consumir janela, pause de operador sobrepõe pausa temporizada e o `resume` explícito limpa tudo antes do reset, concorrência do host com duas execuções simultâneas (exatamente um run chega ao runner; o perdedor recebe `concurrency_limit` e a auditoria é `start/deny/finish`), `task_id` hostil com `/` negado pela quota com erro PT estável e sem run, falha de `detect_firewall`/`audit_home` propaga antes de qualquer slot (auditoria vazia), consumidor de stdout que lança ainda registra `finish`, dois `recordStart` concorrentes na mesma instância durável (um vence; o perdedor vira rejeição `start_concurrency_limit` no replay) e `recoverStale` exatamente na idade-limite (em −1 ms nada, no limite libera, de novo nada).
- **Achados `[ABERTA]` (Bloco B — NÃO corrigidos em `src/`, registrados em `.Codex/coord/inbox-human.md` para decisão humana):** (1) coerção por `RegExp.test` no gate em memória: `taskId` numérico/`undefined`/`null`/array é aceito em `canStart`/`recordStart` (auditoria grava o `undefined` cru onde o tipo promete `string|null`), `executionId` numérico também, ator numérico pausa e ator `undefined` passa em `recordHumanTurn`; passam igualmente pela quota durável (`canStart(undefined)` permitido); (2) `register` aceita `window_id` numérico (a decisão de teto devolve o número onde `string` é tipado) e um array de janelas esparso (o `Set` conta o `undefined` do iterador de buracos) — o buraco chega ao laço de janelas como `undefined` e escapa como `TypeError` cru em `canStart`; (3) o perfil registrado é guardado por referência: mutar `limits.max_concurrency` depois do `register` muda a regra em vigor (segunda execução concorrente liberada); (4) superfície direta com erro cru: `register(null)`, `new OwnerQuotaGate(null)`, relógio não-função/string/`Date`NaN (`TypeError`/`RangeError` crus), `DurableOwnerQuotaGate.open` com registro `null`; (5) `automatic` não-booleano é coercitivo (`'yes'` contou como turno automático) e `source` forjado de `reportExhausted` é aceito no gate em memória (pausa); (6) o host confia na veracidade da decisão da quota: controlador forjado com `allowed: 1` ou `allowed: 'false'` executa o run, e decisão `null` escapa como `TypeError` cru; (7) falha de `recordFinish` mascara o desfecho: sucesso vira o erro do finish, e erro do run é substituído (perdido) pelo erro do finish; (8) `quotaTaskKey` trunca em 64 chars após lower/underscore: duas tarefas longas distintas com o mesmo prefixo compartilham o bucket de turnos automáticos (a segunda herda o cap da primeira — direção fail-closed, mas com identidade errada no audit) e um `task_id` `undefined` escapa como `TypeError` cru em `execute` (≠ do `/` hostil, negado limpo); (9) durável: `pause` de perfil desconhecido resolve em silêncio e só aparece como rejeição `invalid` no replay; `reportExhausted` com `source` forjado resolve mas a pausa se perde (`malformed` no replay — sinal de esgotamento perdido, no gate em memória o mesmo forjado pausa); `recordStart` com `executionId` numérico grava evento envenenado no ledger, é rejeitado no replay (`invalid`) e devolve `concurrency_limit` enganoso sem nada ter rodado; `pause` com ator `undefined` morre na validação de payload do ledger a meio da API sem pausar nada. Nenhum vetor demonstrou execução além dos tetos declarados com entradas bem-formadas: os fail-opens são de identidade/coerção da superfície direta e de sinais administrativos perdidos, sempre com o chamador interno confiável do host como fronteira.
- **Validações:** focadas 25/25 na suíte nova (2 corridas) + vizinhos 61/61 (`owner-runtime-chaos`/`quota`/`host`/`durable-owner-quota`/`gub008-local-chaos`); `npm run check` exit 0 completo; blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; somente testes com fakes locais sobre o código já mergeado, sem rede, provider real, VPS ou credencial e nenhum byte de `src/` alterado. Rotação mínima verbatim da Frente 102 ao arquivo para respeitar o teto de 256 KiB do teste do handoff. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-008 fora do arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-016 fatias além da local, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C6-25 — se `docs/34-agent-handoff.md` passar de 300 KB, rotação integral para `docs/34-agent-handoff-archive.md` (mesma régua da C3-6/Frente 103) mantendo as últimas ~15 frentes; hoje ~259 KB (abaixo de 300 KB, mas o teto de teste de 256 KiB exige rotações mínimas verbatim a cada frente que estoure). Se não disparar, a fila C5-2..C6-25 está concluída e a tag final honesta é `<STATUS:DONE>` com os gates humanos preservados como pendentes de aprovação.

## Frente 138-AUTO — C7-01: worktree-manager com erro estável PT e sem coerção de identidade (GUB-017, Camada 7 Bloco 7A)

- **C6-25 verificado sem rotação integral:** `docs/34-agent-handoff.md` estava com 261565 bytes
  (< 300 KB) no início desta frente; a rotação integral para o arquivo NÃO dispara e a fila
  C5-2..C6-25 está concluída. Rotação mínima verbatim da Frente 103 ao arquivo pelo teto de
  256 KiB do teste do handoff, como nas frentes anteriores.
- **Cobertura prévia conferida (não refeita):** `test/worktree-manager.test.ts` (filtro e listagem
  nominais), `test/worktree-metadata-chaos.test.ts` (leitura de metadados corrompidos via CLI),
  `test/cli.test.ts` (worktree create/list/remove ponta a ponta).
- **Entrega:** hardening mínimo fail-closed em `src/worktree-manager.ts` provado por sondas
  pré-fix: `validateIds`/`validateBranchName` exigem string exata (workspace `undefined`/`123`
  e branch numérica passavam pela coerção de `RegExp.test`/`String`); guardas estruturais de
  entrada em create/remove/inspect/list/filter com erro estável PT (nunca `TypeError` cru);
  `createManagedWorktree` valida `now` antes de qualquer efeito (relógio inválido deixava
  antes worktree e branch órfãos com `RangeError` cru); erros do SO
  (realpath/lstat/open/read/mkdir/chmod) e JSON corrompido de metadados embrulhados em erro
  estável PT sem caminho absoluto, preservando o contrato ENOENT de `listManagedWorktrees`
  (estado ausente = `[]`); `inspectWorkspaceRepository` tolera `state_directory` não-string
  (`state_inside_repository=false` em vez de `TypeError` cru); `filterManagedWorktrees` varre
  por índice e recusa esparsos/entradas forjadas e filtro não-string. Suíte nova
  `test/worktree-manager-chaos.test.ts` (9 testes); concorrência pinada: duas criações
  simultâneas da mesma tarefa produzem exatamente um sucesso, um metadado e uma branch.
- **Limitação honesta:** as mensagens de `gitRequired` seguem incluindo o stderr do Git (na
  corrida de criação o perdedor recebe o `fatal:` do Git com o nome da branch, sem caminho
  absoluto); a varredura transversal de erro cru é a frente C7-19.
- **Validações:** focados 9/9; vizinhos 43/43 (`worktree-manager` + `worktree-metadata-chaos`);
  `npm run check` exit 0 (2133 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas
  forjadas da superfície direta passam a recusar fechadas em vez de coercionar identidade ou
  vazar caminhos/erros crus do SO. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais,
  integração CLI/vault do GUB-013, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-02 — `src/workspace-discovery.ts` (Bloco 7A:
  re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).


## Frente 139-AUTO — C7-02: workspace-discovery fail-closed na superfície direta, sem erro cru nem identidade forjada (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/plan-decompose-workspace-chaos.test.ts`
  (Frentes 94/96 via CLI: inspect/context nominais, não-UTF-8, ilegível, 10000 candidatos,
  hardlink, symlink, raiz-arquivo, corrida rename-swap com amarração lstat/handle),
  `test/cli.test.ts` (inspect nominal). Nenhum teste direto de `discoverWorkspace` existia
  além do rename-swap — lacuna real, não redundância.
- **Entrega:** hardening mínimo fail-closed em `src/workspace-discovery.ts` provado por sonda
  pré-fix: validação prévia da entrada (`validateDiscoveryInput`) — input não-objeto, escalares
  não-string/vazios, `id` fora do regex do registry (`^[a-z0-9][a-z0-9-]{0,62}$`), enums
  `kind`/`authorityDomain` fora do conjunto fechado e relógio impossível recusados antes do scan
  com erro estável PT (nunca `TypeError`/`RangeError` cru, nunca coerção para o manifesto);
  `context_sources` varrido por índice (não-lista, esparso e elemento não-string recusados —
  antes o `.map` pulava o buraco e `123.trim` escapava cru), duplicados após normalização
  recusados e segmento `.` (`./docs/**`) recusado em vez de descobrir zero arquivos sem marcar
  truncamento; erros do SO na resolução/leitura da raiz embrulhados em PT sem caminho absoluto
  (`A raiz configurada do workspace não pôde ser resolvida./lida.`), preservando a mensagem
  própria de raiz-não-diretório; título derivado com bytes de controle (ESC/BEL/DEL de heading
  hostil) sanitizado antes do manifesto. Suíte nova `test/workspace-discovery-chaos.test.ts`
  (10 testes, 6 vermelhos pré-fix por reversão do `src/`; controles válidos/sensíveis/limites já
  verdes, pinados sem alteração): matriz estrutural, identidade forjada com borda exata 63/64,
  padrões hostis/duplicados, raiz ausente sem vazar caminho, determinismo sob concorrência de
  scans, sensíveis/symlink/binário/não-UTF-8 sem vazar conteúdo, título sanitizado e tetos de
  arquivo/total/profundidade como truncamento honesto. Lista vazia de fontes segue inventário
  vazio honesto (o registry a permite).
- **Validações:** focados 10/10; vizinhos 133/133 (`workspace-discovery-chaos` +
  `plan-decompose-workspace-chaos` + `cli.test`); `npm run check` exit 0 (2143 paralelos + 40
  seriais, 0 falhas); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas forjadas
  da superfície direta passam a recusar fechadas em vez de coercionar identidade, vazar caminhos
  absolutos ou deixar passar bytes de controle do workspace para o manifesto impresso pelo
  `workspace inspect`. Rotação mínima verbatim da Frente 104 ao arquivo pelo teto de 256 KiB do
  teste do handoff. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh`
  apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 grants reais, integração CLI/vault do GUB-013, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-03 — `src/runtime-backoff-supervisor.ts` (Bloco 7A:
  re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).
## Frente 140-AUTO — C7-03: runtime-backoff-supervisor fail-closed na superfície direta, sem erro cru nem disparo duplicado (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/runtime-backoff-supervisor.test.ts`
  (S1–S12 nominais + CLI sob sandbox real), `test/supervisor-state-chaos.test.ts` (leitura
  persistida adulterada) e `test/routine-ticker.test.ts`. Lacuna real: superfície direta —
  construtor/relógio/deps forjados, coleções impossíveis, resultado forjado do delegado,
  concorrência de ticks na mesma instância e diretórios impossíveis nas funções de ciclo
  de vida.
- **Entrega:** hardening mínimo fail-closed em `src/runtime-backoff-supervisor.ts` provado por
  sonda pré-fix (suíte nova vermelha antes do patch): `validateSupervisorDeps` no construtor
  (deps não-objeto, `stateDirectory` não-string/vazio, delegado/opcionais não-função e `signal`
  nulo/não semelhante a AbortSignal recusados com `Dependências do supervisor são inválidas.`,
  nunca `TypeError` cru); relógio impossível (NaN/negativo/fracionário/não-número/Infinity)
  recusado antes de delegar com `Relógio do supervisor é inválido.`; `shouldStop` que lança
  conta como parada pedida e valor não-booleano estrito não para; coleções de registros/perfis
  não-lista/esparsas/com entrada não-objeto falham fechadas globalmente sem delegar; resultado
  forjado do delegado (desfecho fora do conjunto fechado `attempt`/`not-due`/`exhausted`,
  handle ausente, `session_id` não-string/vazio ou `replayed` não-booleano) vira
  `failed-closed` sem poluir as contagens, com os legítimos preservados; ticks concorrentes
  serializados por instância (a ponta é delegada uma única vez e o segundo tick re-enumera);
  `getSnapshot` forjado recusado com `Snapshot do supervisor é inválido.`; `writeSupervisorStatus`
  valida o status persistido antes de escrever; funções de ciclo de vida com diretório impossível
  não vazam caminho absoluto (`acquire`/`request`/`wait`/`read`), `waitForSupervisorStop` com
  espera impossível é recusada e estado inexistente conta como parado; `run` com intervalo
  impossível é recusado antes do primeiro tick; log indisponível no caminho global devolve o
  resumo `failed_closed_global` sem lançar erro cru. Suíte nova
  `test/runtime-backoff-supervisor-chaos.test.ts` (12 testes).
- **Validações:** focados chaos 12/12 + `supervisor-state-chaos`/`routine-ticker` (84 no total
  com a nova); suíte principal S1–S12 14/14 serial; `npm run check` exit 0 (2155 paralelos +
  40 seriais, 0 falhas); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas forjadas
  da superfície direta passam a recusar fechadas em vez de coercionar identidade, vazar erros
  crus do SO/caminhos ou redisparar a mesma ponta sob concorrência. Nenhum claimed_path da
  Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-04 — `src/gate-registry.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 141-AUTO — C7-04: gate-registry fail-closed na superfície direta, sem traversal pelo `check_id` nem erro cru do SO (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/gate-registry.test.ts` (nominal: parser,
  filtro válido, loader permissões/ENOENT, save+list roundtrip), `test/gate-review-chaos.test.ts`
  (persistido via CLI: trocas de conteúdo/workspace, symlink/permissões/hardlink/diretório
  disfarçado, doctor degrada), `test/review-integration-chaos.test.ts` e
  `test/execution-report-chaos.test.ts` (consumidores). Lacuna real provada por sonda pré-fix:
  `saveGateCheckRecord` com `check_id="../../outside"` escrevia fora do diretório de estado
  (traversal confirmado em disco); `parseQualityGates` aceitava array esparso como nulls
  silenciosos; `filterQualityGates` coagia `workspace_id` não-string via `RegExp.test`
  (array/objeto/número virando filtro silencioso) e vazava `TypeError` cru; loaders vazavam
  `ENOTDIR` cru com caminho absoluto.
- **Entrega:** hardening mínimo fail-closed em `src/gate-registry.ts`:
  `parseQualityGates` itera por índice (buraco = `Gate N precisa ser um objeto.`);
  `filterQualityGates` exige lista, filtro objeto e `workspace_id` string exata antes do regex,
  além de entradas-objeto com `workspace_id` string (erro estável PT, nunca coerção nem
  `TypeError` cru); `saveGateCheckRecord` valida `check_id` como segmento único do contrato de
  leitura (`/^[a-z0-9][a-z0-9-]{0,47}$/i`, o mesmo de `listGateCheckRecords`) antes de qualquer
  fs e pré-serializa o registro (circular recusado sem temporário), embrulhando erros do SO em
  erro estável PT sem caminho; `loadQualityGates`/`listGateCheckRecords` embrulham
  `ENOTDIR`/`EACCES` em PT preservando só o contrato `ENOENT` (estado ausente = `[]`). Suíte nova
  `test/gate-registry-chaos.test.ts` (8 testes, 7 vermelhos pré-fix; o de paridade nas bordas
  48/caixa/UUID verde nos dois lados).
- **Validações:** focados 125/125 (nova + `gate-registry` + `gate-review-chaos` +
  `review-integration-chaos` + `execution-report-chaos`); suíte nova pré-fix 7/8 vermelha com o
  `src/` revertido; `npm run check` exit 0 (2163 paralelos + 40 seriais, 0 falhas); blueprint
  verde; `git diff --check` limpo. Nota honesta: a 1ª rodada de CI da PR falhou nos três nós no
  teste da Frente 97 (`local-layers-reverification`), que espera `inválido` no stderr sob gate
  checks corrompidos — o primeiro embrulho substituía também os erros estáveis PT do
  `local-records`; corrigido para deixar passar todo `Error` estável sem código do SO e embrulhar
  só o erro cru, com `npm run check` completo verde sobre a árvore corrigida antes do merge.
  Rotação mínima verbatim das Frentes 105–106 ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; a escrita de
  evidência de gates não sai mais do diretório `gate-checks` do estado local sob `check_id`
  hostil, e leituras/filtros forjados recusam fechados em vez de coercionar ou vazar erro cru.
  Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-05 — `src/execution-report.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 142-AUTO — C7-05: execution-report fail-closed na superfície direta, sem erro cru do SO nem coerção de `kind`/identidades (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/execution-report-chaos.test.ts`
  (Frente 80 via CLI: persistido corrompido/trocado, symlink/permissões/hardlink, vínculo
  `report_id`×arquivo, integration evaluate) e o `report create` nominal em `cli.test.ts`.
  Lacuna real provada por sonda pré-fix na superfície direta: `executionReportFingerprint(null)`
  hasheava `"null"`, snapshot/`undefined` vazavam `TypeError` cru (circular idem); `list/save/read`
  com diretório `null`/número vazavam `TypeError` cru e estado ausente vazava `ENOENT` com caminho
  absoluto; `read` com JSON corrompido vazava `SyntaxError` cru; `collect(null)`/worktree
  impossível vazava `TypeError`/`ENOENT` cru, `base_commit` em array era coagido pelo regex até o
  git, e o erro do git vazava comando/stderr com caminho; `kind` em array passava por `String()`
  no parser e podia ser persistido coagido.
- **Entrega:** hardening mínimo fail-closed em `src/execution-report.ts`: `kind` exige string exata
  (`typeof` antes do conjunto fechado) e `files` é varrido por índice (esparso recusado); helper
  `wrapOsError` converte erro cru do SO em erro estável PT sem caminho absoluto em
  collect/describe/save/read/list, preservando só o código `ENOENT` (contrato do CLI
  "não encontrado" e o `[]` de listagem sem estado); `collectExecutionReport` valida a entrada
  antes de qualquer efeito (task/workspace/branch/base/worktree sem coerção), embrulha a falha do
  git em `Comando Git falhou; relatório bloqueado.` e devolve o relatório pelo parser fechado;
  `read` embrulha `JSON.parse` em `Relatório inválido.`; fingerprints recusam não-objeto/circular
  com erro estável PT. Suíte nova `test/execution-report-direct-chaos.test.ts` (7 testes, 6
  vermelhos pré-fix; o de esparso já fechava e foi pinado). Nenhum byte muda para entradas válidas.
- **Validações:** focados 57/57 (nova + `execution-report-chaos` + `review-adapter`);
  `npm run check` exit 0 (2170 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 106-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; entradas forjadas da
  superfície direta passam a recusar fechadas em vez de coercionar `kind`/identidades, hashear
  `null` ou vazar caminhos/erros crus do SO e do git. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-06 — `src/review-adapter.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 143-AUTO — C7-06: review-adapter fail-closed na superfície direta, sem vazamento por projeção, coerção de identidade/severity/status nem avanço duplo (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/review-adapter.test.ts` (nominal:
  request/result/independência/persistência), `test/gate-review-chaos.test.ts` (persistido
  via CLI), `test/review-integration-chaos.test.ts` e `test/execution-report-chaos.test.ts`
  (consumidores). Lacuna real provada por sonda pré-fix na superfície direta:
  `buildReviewRequest` serializava a entrada verbatim — campo extra com sentinela no
  topo/task/report/arquivo saía no JSON enviado ao reviewer, ids em array passavam pelo
  `RegExp.test` coagido e eram serializados como array, constraints/critérios/arquivos
  esparsos viravam `null`, `files:[null]`/string eram aceitos e entrada circular vazava
  `TypeError` cru; `parseReviewResult` vazava `TypeError` cru com raw/expected impossíveis
  e devolvia `severity` em array coagida por `String()`; `validateReviewRecord` aceitava
  `status`/`runner_status` em array (registro adulterado lido de volta com o tipo trocado)
  e `findings:[null]` vazava `TypeError` cru no read/list; `assertIndependentReviewer`
  vazava `TypeError` cru e era evadido por identidade/fingerprint em array; save/read/list
  vazavam `ENOENT` cru com caminho absoluto; dois saves finais concorrentes do mesmo
  review avançavam juntos em 8/8 rodadas da sonda.
- **Entrega:** hardening mínimo fail-closed em `src/review-adapter.ts`:
  `buildReviewRequest` serializa por projeção allowlist (só os campos do protocolo, por
  índice, sem `JSON.stringify(input)` verbatim — extras e circulares nunca saem), exige
  `typeof string` antes de todo regex/`includes` e valida cada entrada de `files` (objeto,
  caminho relativo seguro sem segmento `.`/`..`/vazio/controle, `git_status`/`kind`
  fechados, `size_bytes` inteiro seguro, `sha256` hex ou nulo); `parseReviewResult` exige
  raw string e `expected` com ids string e `changed_paths` `Set`, com `severity` string
  exata (sem `String()`); `validateReviewRecord` idem para `status`/`runner_status` e
  embrulha a revalidação de findings (mapa tolerante a entrada não-objeto e
  `JSON.stringify` circular viram erro estável PT, nunca `TypeError` cru);
  `createReviewRecord`/`createInitialReviewRecord` recusam entrada/resultado não-objeto;
  `assertIndependentReviewer` valida escalares string e varre sessões por índice (esparso,
  não-objeto ou campo não-string recusa fechado); save/read/list validam o diretório
  (`typeof string` não-vazio) e embrulham erros do SO em PT sem caminho absoluto
  preservando só o código `ENOENT` (contrato "não encontrada" da CLI); saves do mesmo
  review são serializados por chave diretório+review_id (no avanço duplo concorrente,
  exatamente um vence). Suíte nova `test/review-adapter-chaos.test.ts` (11 testes, 10
  vermelhos pré-fix; o roundtrip verde nos dois lados). Nenhum byte muda para entradas
  válidas (paridade pinada na suíte).
- **Validações:** focados 127/127 (nova + nominal + `gate-review-chaos` +
  `review-integration-chaos` + `execution-report-chaos`); suíte nova pré-fix 10/11
  vermelha com o `src/` revertido; `npm run check` exit 0 (2181 paralelos + 40 seriais,
  0 falhas); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; o JSON
  enviado ao reviewer não carrega mais campos fora do protocolo, identidades/severity/
  status forjados recusam fechados em vez de coercionar ou vazar erro cru com caminho, e
  a transição running→final não avança duas vezes sob concorrência. Nenhum claimed_path
  da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012,
  GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação
  do ADR-0048).
- **Próxima frente exata desta fila:** C7-07 — `src/context-bridge.ts` +
  `src/context-bridge-work-request.ts` (Bloco 7A: re-sonda de entradas
  corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 144-AUTO — C7-07: context-bridge e work-requests fail-closed na superfície direta, sem coerção de enum, sem esparso silencioso, sem erro cru do SO nem leitura na janela do link (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/context-bridge.test.ts` (nominal +
  leitura de publicação), `test/context-bridge-chaos.test.ts` (via CLI),
  `test/context-bridge-work-request.test.ts` + `test/bridge-work-request-ttl(-chaos).test.ts`
  (persistido/TTL), `test/context-bridge-access-chaos.test.ts` (C6-10, módulo irmão, não
  refeito). Lacuna real provada por sonda pré-fix na superfície direta:
  `classification`/`status` de métrica em array ou objeto com `toString` passavam por
  `String()` e eram devolvidos com o tipo trocado; `metrics` esparsa era aceita (buracos
  viraram `null`); `readPublished*` vazava `ENOENT` cru com caminho absoluto e `TypeError`
  cru para raiz não-string; builders/fingerprints/seletores/criações com entrada `null`
  vazavam `TypeError` cru (e fingerprint de campos ausentes hasheava `undefined` em
  silêncio); `contextBridgeWorkRequestExpiredAt` com `expires_at` forjado em array era
  coercionado por `Date.parse`; duas criações concorrentes idênticas falhavam porque o
  perdedor lia o registro na janela entre o `link` e o `rm` do temporário (nlink=2).
- **Entrega:** hardening mínimo fail-closed em `src/context-bridge.ts` (classification e
  status de métrica como string exata sem `String()`; capabilities/metrics por índice
  recusando buracos; `readPublishedArtifact` valida raiz/workspace como string não-vazia
  e embrulha todo erro do SO em PT sem caminho absoluto preservando só o código `ENOENT`,
  contrato da CLI) e em `src/context-bridge-work-request.ts` (guardas estruturais com
  erro estável PT em builders, fingerprints — nenhum campo ausente é hasheado —, seletores
  por índice recusando coleção impossível/esparsa/entrada não-objeto, `expiredAt` com
  `expires_at` timestamp exato, diretório de estado validado e erros do SO embrulhados
  preservando só `ENOENT`; criações serializadas por diretório+espécie via cadeia de
  promessas no mesmo padrão da C7-06 — concorrentes idênticas produzem exatamente um
  registro, uma vencedora e um replay limpo). Suíte nova
  `test/context-bridge-direct-chaos.test.ts` (8 testes, 8 vermelhos pré-fix).
- **Validações:** focada 8/8 (3 rodadas); vizinhos 284/284 (context-bridge, -chaos,
  work-request, TTL, TTL-chaos, access-chaos, coherence, published-artifacts);
  `npm run check` exit 0 (2189 paralelos + 40 seriais, 0 falhas); blueprint verde;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 107-AUTO ao archive
  (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; enums de
  publicação forjados não são mais coercionados a valores válidos, a superfície direta
  não vaza mais erro cru com caminho absoluto nem aceita ausência como fingerprint, e a
  criação concorrente não quebra mais na janela do link. Nenhum claimed_path da Trilha B
  tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-08 — `src/route-budget-reservation.ts`
  (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru;
  inclui o resíduo do histórico com intercalação temporal impossível).


## Frente 145-AUTO — C7-08: route-budget-reservation fail-closed na superfície direta, sem coerção de identidade nos ids, sem TypeError cru e com recusa keyless do histórico temporalmente impossível (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/route-budget-reservation.test.ts` (19),
  `test/route-budget-chaos.test.ts` (30), `test/route-budget-refund.test.ts` (9),
  `test/route-budget-refund-chaos.test.ts` (15), `test/route-budget-ttl-chaos.test.ts` (8) —
  todos via CLI/persistido com entradas bem-tipadas. Lacuna real provada por sonda pré-fix na
  superfície direta: `RegExp.test` coercionava array/objeto/`undefined` nos ids (aliasing da
  chave legítima por coerção); builders, fingerprint, `expiredAt` e stores vazavam `TypeError`
  cru para input/resolução/reserva/coleções `null`, listas esparsas e diretório não-string; a
  projeção aceitava consumo antes de `created_at`, timestamps decrescentes na cadeia e estorno
  intercalado antes do consumo que reverte.
- **Entrega:** hardening mínimo fail-closed em `src/route-budget-reservation.ts` (`typeof`
  string antes dos regexes nos quatro ids e nos campos interpolados — sem aliasing por coerção;
  guardas estruturais com erro estável PT em builders/fingerprint/`expiredAt`/stores/listagens —
  nunca `TypeError` cru; cadeias parseadas por índice, esparso recusado em vez de descartado em
  silêncio; diretório de estado validado e erros do SO embrulhados em PT sem caminho absoluto
  preservando só o `ENOENT` do diretório de estado; `assertTemporalHistory` keyless — evento
  anterior a `created_at`, timestamps decrescentes na cadeia e cumulativo estornado maior que o
  consumido em qualquer instante recusam na projeção, nos escritores de consumo/estorno e na
  baixa (`released_at < created_at`); instantes iguais seguem legítimos, com o consumo contando
  antes do estorno no mesmo milissegundo; teto e expiração mantêm precedência de mensagem sobre
  a checagem temporal nos builders). Suíte nova
  `test/route-budget-reservation-direct-chaos.test.ts` (7 testes, 7 vermelhos pré-fix com o
  `src/` revertido).
- **Resíduo do histórico (item C7-08):** a intercalação temporal impossível **é recusável sem
  chave** — os timestamps persistidos são conferidos entre si (`created_at` ≤ consumos,
  cadeias monotônicas, cumulativo de estornos nunca acima do consumido em qualquer instante).
  O que não se prova sem assinatura é a autoria de um histórico temporalmente coerente forjado;
  isso continua dependendo da integridade do diretório de estado privado, ameaça fora do modelo
  local — nenhum poder novo criado.
- **Validações:** focados 124/124 (nova + as cinco suítes pré-existentes + coerência);
  suíte nova pré-fix 7/7 vermelha com o `src/` revertido; `npm run check` exit 0; blueprint
  verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 108-AUTO ao archive
  (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidades
  forjadas por coerção não aliasam mais chaves legítimas de reserva/consumo/estorno, a
  superfície direta não vaza mais erro cru com caminho, e históricos temporalmente impossíveis
  recusam fechados na projeção e nos escritores. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-09 — `src/task-scheduler.ts` (Bloco 7A: re-sonda de
  entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 146-AUTO — C7-09: task-scheduler fail-closed na superfície direta, sem esparso silencioso, sem coerção de identidade/status e sem sobrescrita concorrente (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/task-envelope.test.ts` (envelope nominal,
  DAG/risco nominais, filtros nominais), `test/task-plan-chaos.test.ts` (persistido via CLI) e as
  suítes consumidoras (delegação, coerência, rotinas) — todas com entradas bem-tipadas. Lacuna
  real provada por sonda pré-fix na superfície direta: listas esparsas aceitas no envelope
  (buraco em `acceptance_criteria`/`context_refs`/`constraints`/`dependencies` passava pelo
  `.some` e serializava `null`); `transitionTask` com `nextStatus` em array persistia
  `status:["ready"]`; `saveNewTaskPlan` concorrente do mesmo id cumpria duas vezes e a segunda
  sobrescrevia a primeira; `filterTaskPlans`/`filterSchedulerQueue` coercionavam `workspace_id`
  em array para `[]` silencioso; DAG/risco/filtros vazavam `TypeError` cru para coleções,
  entradas ou campos impossíveis (`null`, `created_at` numérico, `task_id` em array projetado
  no DAG); estado em arquivo vazava `ENOTDIR` cru com caminho absoluto.
- **Entrega:** hardening mínimo fail-closed em `src/task-scheduler.ts` (`typeof` string exata em
  `validateTaskId` e nos ids de dependências — sem aliasing por coerção; `listHasHole` recusa
  esparsos no envelope em vez de descartar buracos; guarda de `nextStatus` ∈
  {ready, queued, cancelled} antes de lock/IO em `transitionTask`; guardas estruturais com erro
  estável PT em `filterTaskPlans`/`filterSchedulerQueue`/`validateNewDependencies`/
  `buildTaskPlanDag`/`buildTaskPlanRisk` — coleções, entradas, `workspace_id`, `created_at`,
  `dependencies` e `deadline` conferidos antes de uso, mensagens existentes preservadas;
  `saveNewTaskPlan` valida sem ler `plan.task_id` antes do parser e serializa por
  diretório+id (mesma cadeia de `review-adapter`) — concorrentes do mesmo id: exatamente um
  vence, o outro recebe "já existe"; erros do SO embrulhados em PT sem caminho absoluto nem
  código cru, preservando `ENOENT` do diretório de estado e os erros estáveis do módulo).
  Suíte nova `test/task-scheduler-direct-chaos.test.ts` (9 testes, 9 vermelhos pré-fix com o
  `src/` revertido). Resíduo honesto: a corrida entre **processos** distintos no
  `saveNewTaskPlan` ainda pode sobrescrever via `rename` — a serialização é por instância,
  como nas cadeias das Frentes C7-06/C7-07; lock cross-process só existe em
  transição/revisão, e a recuperação de lock órfão é a C7-16 da fila.
- **Validações:** focados 25/25 (nova 9 + `task-envelope` 16); vizinhos 117/117
  (`task-plan-chaos`, `recovery-locks-chaos`, `coherence-diagnostic`, `routine-engine`);
  `npm run check` exit 0; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim
  da Frente 109-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidades e
  status forjados por coerção não executam mais transição nem aliasam planos, o envelope
  direto não aceita mais buracos que virariam `null` persistido, e a criação concorrente não
  sobrescreve mais um plano já gravado. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-10 — `src/model-routing.ts` + `src/route-resolution.ts`
  (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 147-AUTO — C7-10: model-routing + route-resolution fail-closed na superfície direta, sem esparso silencioso, sem candidato/perfil forjado e sem erro cru do SO (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/model-routing.test.ts` (parse nominal, regras/capacidade enfraquecidas, candidato com segredo, loader feliz + symlink), `test/route-resolution.test.ts` (resolução nominal, risco/orçamento/candidatos malformados bem-tipados, cópia de flags), `test/remaining-catalogs-chaos.test.ts` (Frente 88, via CLI) e as suítes consumidoras de route-budget — todas com entradas bem-tipadas vindas do catálogo/envelope validados. Lacunas reais provadas por sonda pré-fix na superfície direta: `parseModelRoutingConfig` aceitava candidates **esparsos** (buraco serializava `null`) e devolvia rotas cujo array de candidates **aliasava** o objeto de entrada; `resolveLogicalRoute` aceitava par perfil/capacidade forjado, `task_id`/`workspace_id` em array/objeto ecoados verbatim, flags de política não-booleanas (`'false'`/`1` passavam), candidatos que o próprio loader recusaria (segredo `token=`, userinfo `user:pass@`, byte de controle, >256 chars, esparso virando fallback `null`) e lançava `TypeError` cru para input/route `null`; `loadModelRoutingConfig` vazava `ENOENT` cru com caminho absoluto e `TypeError` cru para raiz não-string.
- **Entrega:** hardening mínimo fail-closed nos dois módulos. Em `src/model-routing.ts`: `listHasHole` recusa esparsos em candidates e routing_rules (mensagens existentes preservadas); candidates devolvidos são **cópia** (mutar entrada ou rota não reescreve o outro lado); o loader valida a raiz não-string/vazia com erro estável PT e embrulha erros do SO em PT sem caminho absoluto (`wrapOsError` preservando só o código `ENOENT`), passando intactos os erros estáveis do módulo. Em `src/route-resolution.ts`: input/route estruturalmente impossíveis viram resultado `blocked` com razão `invalid_route_input` (nunca `TypeError` cru); perfil fora do conjunto fechado dos 5 perfis ou capacidade divergente do catálogo bloqueiam (`invalid_route_profile`/`invalid_route_capability`, sem ecoar não-string); candidatos passam pela **mesma régua do loader** (`validCandidateRef`: string 1–256, sem controles, sem forma de segredo/userinfo) e por índice sem buracos; identidade da tarefa exige os dois ids string e é ecoada atomicamente (metade forjada apaga os dois, razão `invalid_route_identity`); flags não-booleanas bloqueiam (`invalid_route_policy`) e são emitidas `false`. Suíte nova `test/model-route-direct-chaos.test.ts` (9 testes, 8 vermelhos pré-fix). Nenhum byte muda para entradas válidas do catálogo/envelope (consumidores de route-budget verdes).
- **Validações:** suíte nova 9/9 + `model-routing`/`route-resolution` nominais; vizinhos 170/170 no conjunto focado (`remaining-catalogs-chaos`, `route-budget-reservation-direct-chaos`, `plan-decomposition` + chaos); `npm run check` completo e blueprint antes do merge (ver registro do fechamento no inbox). Rotação mínima verbatim da Frente 110-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; uma rota forjada pela superfície direta não resolve mais como se fosse do catálogo, candidato com forma de segredo não é ecoado como referência selecionada, e o loader não vaza caminhos absolutos do host em erro. `dispatch_authorized`/`reservation_persisted` seguem `false` sempre. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-11 — `src/skill-integrity.ts` (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 148-AUTO — C7-11: skill-integrity fail-closed na superfície direta, erro estável PT sem caminho, variantes sensíveis bloqueadas e limites exatos pinados (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/skill-registry.test.ts` (digest nominal determinístico, `.env` e symlink recusados) e `test/skill-tree-chaos.test.ts` (Frente 91, via CLI `skill verify`: symlink de arquivo/diretório/raiz, FIFO, hard link, profundidade 18, `.env`/`.envrc`/`secret`/`.ssh`/`.git`, ausências e ledger inapto) + `test/cli.test.ts` (verify nominal). Lacunas reais provadas por sonda pré-fix na superfície direta: `computeSkillDigest(null/undefined/número/objeto/array)` vazava `TypeError` cru; diretório ausente, string vazia e arquivo/diretório ilegível vazavam `ENOENT`/`EACCES` cru com caminho absoluto; barra final, `sub/..` e caminho relativo eram recusados espuriamente (`root !== directory` sem normalizar); `prod.env`/`Prod.ENV` (extensão `.env` fora do prefixo), `.GIT` em maiúsculas e `my-creds.json` escapavam do bloqueio de caminho sensível/metadados e entravam no digest. Limites 2048 arquivos/32 MiB/profundidade 16 existiam sem pin direto de borda.
- **Entrega:** hardening mínimo fail-closed em `src/skill-integrity.ts` (nenhum byte muda para a árvore válida do CLI: digest idêntico). Validação prévia de entrada (string não-vazia, erro estável PT) + embrulho único no estilo das frentes recentes (erros estáveis do módulo passam intactos; o resto — SO cru com caminho — vira `Falha ao inspecionar o diretório da skill.`, sem código nem caminho); `resolve()` antes da comparação canônica (barra final/relativo/`..` aceitos, symlink em qualquer componente segue recusado porque `realpath` diverge); `sensitivePath` bloqueia também `*.env` (qualquer prefixo) e `creds` no basename, com controles benignos pinados (`environment.md`, `prod.env.md`, `credit.md` seguem válidos); `.git` comparado sem caixa; `handle.close()` best-effort não mascara erro de leitura. Suíte nova `test/skill-integrity-direct-chaos.test.ts` (11 testes, 4 vermelhos pré-fix: tipos impossíveis, formas canônicas, variantes sensíveis, EACCES cru) pinando ainda: symlink no pai, `SKILL.md` minúsculo/em subdiretório/como diretório, 2048 aceito × 2049 recusado, >32 MiB esparso recusado antes de ler, profundidade 16 aceita × 17 recusada, determinismo sob ordem inversa de criação e `SKILL.md` vazio aceito.
- **Validações:** focados 26/26 (nova 11 + `skill-registry` + `skill-tree-chaos`); `npm run check` exit 0 completo; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 111-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; um chamador direto não obtém mais `TypeError`/caminho absoluto do host nem inclui arquivo `.env`/`creds`/`.GIT` no digest pinado de uma skill, e erro de permissão não vaza a árvore instalada. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-12 — `src/runtime-session.ts` (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 149-AUTO — C7-12: runtime-session fail-closed na superfície direta, sem coerção de identidade/status, sem TypeError cru e sem caminho absoluto vazando (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/runtime-session-chaos.test.ts` (persistido via CLI), `test/runtime-recovery.test.ts`, `test/runtime-restart.test.ts`, `test/runtime-adapter.test.ts`, `test/runtime-effect-identity.test.ts`, `test/runtime-automatic-retry.test.ts` e `test/recovery-inspection.test.ts` — todas com entradas bem-tipadas vindas do parser/escritores validados. Lacunas reais provadas por sonda pré-fix na superfície direta: o parser coercionava `task_id`/`workspace_id` em array pela régua do `String()` (aliasing da chave legítima) e aceitava `runner_status`/`result_status` em array, persistindo o registro com arrays recarregados como válidos; `read`/`list`/`save`/`lockExists`/`recover` vazavam `ENOENT` cru com caminho absoluto e `TypeError` cru para diretório/`sessionId` não-string; `save` vazava `TypeError` cru para registro circular/`null`; predicados (`hasAttemptLineage`, `isRuntimeSessionV4`, `runtimeAttemptNumber`, `isRuntimeSessionTerminal`), `countAutomaticAttempts`, `resolveRuntimeAttemptChain`/`validateRuntimeAttemptChains` (inclusive cadeias esparsas aceitas em silêncio), builders de identidade/escopo/hash de reconciliação e os escritores `appendRuntimeSession*`/`auditRuntimeSessionReplay` vazavam `TypeError` cru para entradas impossíveis; `acquireRuntimeSessionMutationLock` aceitava operação forjadas (`'bogus'`) e gravava lock órfão ilegível antes de recusar na liberação.
- **Entrega:** hardening mínimo fail-closed em `src/runtime-session.ts` (nenhum byte muda para registros válidos). `typeof` string exata em `task_id`/`workspace_id`/`runner_status`/`result_status` no parser e nos campos do lock de mutação (sem aliasing por coerção); guardas estruturais com erro estável PT em predicados, contagem de tentativas automáticas, resolução/validação de cadeias (listas densas de registros, `dispatch_id` string), `runtimeLimits`, builders de dispatch/tentativa/escopo e hash de reconciliação (efeitos densos com `effect_key` string e desfecho no conjunto fechado); `requireSessionId`/`requireStateDirectory` pré-efeito em leitura/listagem/save/locks/recuperação; `wrapOsError` único — erros estáveis do módulo passam intactos, SO cru vira mensagem PT sem caminho absoluto preservando só o `code` original (o `recovery-inspection` distingue erro codificado); leitura de arquivo/sessão ausente vira "não encontrada" com `ENOENT`; `save` valida registro e serialização antes de criar estado; `appendRuntimeSession*`/`auditRuntimeSessionReplay` só aceitam o que o parser fechado aceita (registro forjado recusa antes de tocar o ledger); `acquire` valida sessão/tarefa/workspace/operação ∈ {finish, recover} antes de qualquer escrita — operação forjada não deixa mais lock órfão. Suíte nova `test/runtime-session-direct-chaos.test.ts` (8 testes, 8 vermelhos pré-fix com o `src/` revertido). O pin da C6-23 em `test/runtime-adapter-chaos.test.ts` ("String() coercion … pollutes the persisted record") foi atualizado para o comportamento corrigido: a coerção na camada do adapter (gateado, intocado) agora recusa na persistência — a sessão fica `starting`, sem registro poluído recarregado; o resíduo da coerção no adapter segue `[ABERTA]` do Bloco B.
- **Validações:** focada 8/8; vizinhos 182 no conjunto (direct-chaos + session-chaos + recovery + restart + adapter + effect-identity + automatic-retry + recovery-inspection + backoff-supervisor[+chaos]): 181 verdes, 1 skip honesto de probe; `npm run check` com 1 falha no flake conhecido de probe B11 (`runtime-real-bridge`, bwrap/prlimit sob carga da suíte completa) — verde isolado 11/11 na rerun, sem relação com o módulo; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 112-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidade/status forjados por coerção não aliasam mais sessões legítimas nem são recarregados como válidos, a superfície direta não vaza mais `TypeError` cru nem caminho absoluto do host, e escritores de auditoria não gravam mais eventos a partir de registro que o próprio parser recusaria. Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-13 — `src/routine-registry.ts` + `src/routine-schedule.ts` (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 150-AUTO — C7-13: routine-registry + routine-schedule fail-closed na superfície direta, sem erro cru de Intl/Date, sem coerção de identidade, snapshots destacados e replay cross-workspace recusado (GUB-017, Camada 7 Bloco 7A)

- **Cobertura prévia conferida (não refeita):** `test/routine-schedule.test.ts` (cron estrito,
  fusos IANA, DST, agenda impossível), `test/routine-registry-chaos.test.ts` (persistido:
  truncamento, hash adulterado, duplicado, auto-aprovação, pausa inválida),
  `test/routine-engine(-chaos).test.ts`, `test/routine-ticker(-chaos).test.ts`,
  `test/routine-webhook(-server).test.ts`, `test/routine-guards(-chaos).test.ts` (C6-08/C6-09) e
  `test/vault-webhook-chaos.test.ts` — todos com entradas bem-tipadas vindas do parser/CLI/Motor.
  Lacunas reais provadas por sonda pré-fix na superfície direta: `wallClock` vazava `RangeError`
  cru para instante inválido e fuso inválido e coercionava `null`→época e string de data;
  `nextRun` vazava `TypeError` cru para agenda forjada (`null`, sem Sets, Sets como arrays) e
  varria o horizonte em silêncio para Sets de strings; `runsBetween` fabricava disparos com
  `toMs` `NaN`/string e aceitava `max` fracionário/string por coerção; `routineTaskId(null)`
  vazava `TypeError` cru e `webhookRunKey` hasheava array/`null`/`123` como se fossem o id/nonce
  legítimos (aliasing); `validateRoutineDefinition` vazava `TypeError` cru para
  definição/template `null` e espalhava string de `context_refs` em caracteres;
  `webhookRunRejection` vazava `TypeError` cru para estado forjado; `open` vazava `TypeError` cru
  (`path`, `options.now`) e `ENOTDIR` cru com caminho absoluto, e relógio mentiroso vazava
  `TypeError`/`RangeError`; atores em array passavam pelo `ID.test` coercitivo e vazavam
  `TypeError` cru do ledger; `get`/`routines`/`create` devolviam o estado vivo mutável (status,
  `runs`, Sets de cron saltaram pelo chamador); `recordFinished` com desfecho bogus, corrida
  desconhecida e `recordSkipped` com motivo forjado "sucedia" sem aplicar (rejeição silenciosa no
  replay), `recordFailurePause` aceitava run key forjada; replay aceitava criação com
  `workspace_id` do payload divergente do evento e pausa com `actor` do payload divergente do
  ator do evento; duas aprovações concorrentes "venciam", e o motor relia o objeto vivo para
  saber o desfecho aplicado.
- **Entrega:** hardening mínimo fail-closed em `src/routine-schedule.ts`,
  `src/routine-registry.ts` e no consumidor `src/routine-engine.ts` (nenhum byte de ledger muda
  para entradas válidas). Agenda: `assertScheduleShape` (Sets densos não-vazios com inteiros nas
  faixas de cada campo — domingo 7 forjado recusa em vez de nunca casar — e booleanos de
  restrição), `assertInstantMs` (inteiro seguro dentro do intervalo de `Date`) em
  `wallClock`/`nextRun`/`runsBetween`, fuso validado antes do cache, mensagens de fuso sem ecoar
  valor não-string, `runsBetween` recusando `max` não-inteiro/negativo (0 segue []), candidatura
  além do último instante de `Date` devolve `null` sem `RangeError`. Registro: `typeof` string
  exata em `routineTaskId`, `webhookRunKey` (sem aliasing por coerção), `require`, atores de
  approve/pause/resume e listas por índice (sem buraco) no parser e na definição;
  `validateRoutineDefinition` recusa definição/template/orçamento não-objeto, listas não-lista
  (string não vira caracteres) e relógio não-inteiro com erro estável PT;
  `webhookRunRejection` devolve `malformed` para estado estruturalmente impossível (nunca lança);
  `open` valida diretório/opções/relógio e `#nowMs` embrulha qualquer desvio do relógio em
  `Relógio inválido.` sem vazar a causa; erros do SO na leitura/escrita do ledger embrulhados em
  PT sem caminho preservando só o `code`. Escritores: `recordFinished` valida desfecho fechado e
  formato/existência da execução antes de escrever (a remota já terminada resolve: vale o
  primeiro, semântica preservada); `recordSkipped` valida o motivo literal e o instante;
  `recordFailurePause` exige run existente; `recordTriggered` valida instante seguro e digest
  hex-64 antes de escrever; approve/pause/resume/skip/autopause conferem a rejeição da própria
  sequência no replay e lançam erro estável quando recusados — concorrentes determinísticas:
  exatamente um aprovador vence, creates idênticas seguem uma pela chave de idempotência.
  Leituras devolvem snapshots destacados (`get`/`routines`/`create`/`recordFired`/
  `recordTriggered`): mutar o retorno não pausa, inventa execução nem reescreve o cronograma
  vivo; o motor passou a reler o estado fresco depois de reconciliar (incluindo o desfecho
  efetivamente aplicado que reporta) em vez de depender de aliasing. Replay: evento de criação
  com workspace do payload divergente do evento e qualquer evento `routine.*` com workspace
  divergente da rotina recusam `workspace_mismatch`; campo `actor` presente em pausa/retomada
  confere com o ator do evento (ausente segue compatível com o histórico). Suíte nova
  `test/routine-registry-schedule-direct-chaos.test.ts` (10 testes, 10 vermelhos pré-fix com o
  `src/` revertido).
- **Validações:** focados 91/91 (nova + schedule + registry-chaos + engine/engine-chaos +
  ticker/ticker-chaos + webhook/webhook-server + guards/guards-chaos + vault-webhook-chaos);
  suíte nova pré-fix 10/10 vermelha com o `src/` revertido; `npm run check` exit 0 (2243+40);
  blueprint verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 113-AUTO e
  114-AUTO ao archive (teto de 256 KiB; `docs/34` em 261058 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; identidade e nonce
  forjados por coerção não aliasam mais chaves legítimas de disparo/webhook, estado devolvido não
  pode ser mutado para pausar rotina alheia nem inventar execução ocupada, escritores não
  reportam mais sucesso por evento que o replay recusou, e evento forjado de outro workspace não
  cria nem pausa rotina neste registro. O motor apenas relê o estado que já sincronizava — nenhuma
  regra de disparo, guarda ou teto mudou. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-14 — `src/agent-roster.ts` + `src/agent-assignment.ts`
  (Bloco 7A: re-sonda de entradas corrompidas/hostis, concorrência, bordas e erro cru vazando).

## Frente 151-AUTO — C7-14: roster e atribuição de agentes fail-closed na superfície direta (GUB-017, Camada 7 Bloco 7A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/agent-roster.test.ts` (nominal),
  `test/agent-assignment.test.ts` (nominal + CLI + rotina), `test/agent-state-chaos.test.ts`
  (CEO/memória — não é roster), `test/delegation-assignment-chaos.test.ts` (C5-3, persistido) e
  `test/delegation-proposals.test.ts`. A superfície direta forjada não era exercitada.
- **Sonda pré-fix provou:** `get`/`active`/`all` devolviam os objetos **vivos** do quadro — mutar o
  retorno escalava `max_risk_level` L2→L4, trocava `sponsor_id` e aposentava o agente na instância;
  `validateAgentProfile(null)` e `register`/`retire` com ator `null` vazavam `TypeError` cru;
  `currency: ['USD']` passava pela coerção do `RegExp.test` como se fosse a moeda legítima;
  `ingest(null)`/`ingest({})`, `open(123)`, `ceilingRejection` com plano/orçamento `null` e
  `responsibleAgent(state, null)` vazavam `TypeError` cru; custo `NaN` escapava do teto porque
  `NaN > teto` é falso; `riskRank` ecoava o valor forjado na mensagem (`[object Object]`);
  `requested_by` em array casava o regex do dono de rotina por coerção e nomeava o agente errado.
  Registro concorrente idêntico resolvia dos dois lados com um só evento (idempotente — pinado).
- **Entrega:** hardening mínimo fail-closed em `src/agent-roster.ts` e `src/agent-assignment.ts`
  (nenhum byte de ledger muda para entradas válidas). Roster: `validateAgentProfile` recusa perfil
  não-objeto e confere `currency` como string exata antes do regex; `riskRank` exige string exata e
  falha com mensagem estável sem ecoar o valor; `register`/`retire` validam o ator (objeto com
  `type`/`id` strings) antes de qualquer leitura/escrita; `get`/`active`/`all` devolvem snapshots
  congelados destacados; `ingest` recusa registro estruturalmente impossível (sequência não inteira
  segura, evento ausente) com erro estável sem avançar o cursor; construtor recusa diretório de estado
  não-string/vazio. Atribuição: `assign` exige `typeof` string exata nos três ids antes dos regexes;
  `ceilingRejection` recusa plano/agente/orçamento impossíveis com erro estável e trata custo
  não-finito/não-numérico como `budget_above_agent_ceiling` (nunca passa pelo teto);
  `responsibleAgent` recusa plano impossível antes de abrir os livros e `routineOwner` só casa
  `requested_by` string exata. Suíte nova `test/agent-roster-assignment-direct-chaos.test.ts`
  (9 testes, 8 vermelhos pré-fix com o `src/` original; o de concorrência idêntica já era verde e
  foi pinado).
- **Validações:** focados 49/49 (nova + roster + assignment + state-chaos + delegation-assignment);
  vizinhos agent-delegation/delegation-proposals/ceo/agent-memory/execution-prompt 40/40;
  `npm run check` exit 0 (2252+40); blueprint verde; `git diff --check` limpo. Rotação mínima
  verbatim da Frente 115-AUTO ao archive (teto de 256 KiB; `docs/34` ~257 KB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; mutar o perfil devolvido
  por uma leitura não escala mais risco, orçamento nem patrocinador do agente na instância viva,
  identidade forjada por array/objeto não aliasa ids, moeda, ator nem dono de rotina legítimos, e
  custo impossível não escorrega pelo teto do agente. Nenhuma regra de hierarquia, patente ou teto
  mudou para entradas válidas. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-15 — `src/event-ledger.ts` (leitura/reescrita concorrente
  além da Frente 98; Bloco 7A).

## Frente 152-AUTO — C7-15: Event Ledger fail-closed na superfície direta (sem envenenamento por coerção, sem erro cru do SO) (GUB-017, Camada 7 Bloco 7A) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/event-ledger.test.ts` (nominal, lock da
  Frente 98 — concorrência, roubo de lock órfão, PID vivo, lock vazio/corrompido),
  `test/event-ledger-chaos.test.ts` (persistido forjado: truncamento, hash/cadeia, forma bruta) e
  consumidores (`audit-gaps`, `ledger-trace`, `operational-alerts`, `runtime-session`). A superfície
  direta forjada não era exercitada.
- **Sonda pré-fix provou fail-open com envenenamento:** `event_type`/`workspace_id` em array e
  `occurred_at` numérico passavam pelos regexes/`Date.parse` por coerção e eram persistidos — o
  próprio leitor fechado recusava a escrita (`Estrutura inválida na sequência 1`) e todo append
  seguinte falhava para sempre; `actor_id` em array vazava `TypeError` cru (`value.trim`);
  `summarizeSourceFreshness`/`filterEventRecords`/`summarizeEventRecords` com registros
  nulos/esparsos/forjados vazavam `TypeError` cru, aceitavam filtro em array em silêncio (regex
  coagido, casamento vazio) e ecoavam `workspace_id` não-string no resumo; estado em arquivo vazava
  `ENOTDIR` com caminho absoluto em leitura e append; empate de proveniência no frescor dependia da
  ordem de entrada; lista de payload do chamador ficava aliasada no evento gravado.
- **Entrega:** hardening mínimo fail-closed em `src/event-ledger.ts` (nenhum byte de ledger muda
  para entradas válidas). `appendLedgerEvent` exige input-objeto, diretório string e `typeof` string
  exata em `event_type`/`workspace_id`/`actor_type`/`occurred_at` e nos quatro campos de
  proveniência antes de qualquer escrita — identidade forjada recusa sem tocar o disco;
  `validateIdentifier` confere string exata; `normalizePayload` copia listas por índice (buraco
  recusado, sem aliasing com o chamador). As três superfícies puras conferem a coleção por índice
  (não-lista/buraco/não-objeto = erro estável PT), `now` exige `Date`, `workspace_id` de
  filtro/resumo/frescor exige string exata, proveniência parcial ou com tipo/impossível no frescor
  recusa em vez de comparar via `NaN`, e o desempate do frescor é canônico (recebido, observado, id
  de origem). Leitura e escrita embrulham todo erro do SO em PT sem caminho na mensagem (só o `code` na
  propriedade, contrato dos embrulhos consumidores como o routine-registry), preservando só o
  contrato `ENOENT` de estado ausente (ledger vazio sem criar estado). Suíte nova
  `test/event-ledger-direct-chaos.test.ts` (10 testes, 9 vermelhos pré-fix; leitura durante escritas
  concorrentes já era prefixo-válido e foi pinada). Concorrência idempotente pinada: 5 appends
  simultâneos com a mesma chave runtime v2 geram exatamente um registro.
- **Validações:** focados 10/10 + vizinhos 162/162 (`event-ledger`, `-chaos`, `audit-gaps(-chaos)`,
  `ledger-trace(-chaos)`, `operational-alerts(-chaos)`, `runtime-session(-chaos)`);
  `npm run check` exit 0; blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da
  Frente 116-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; uma identidade forjada
  por array/objeto não é mais gravada no ledger compartilhado (antes envenenava o estado de todos os
  workspaces leitores), e nenhum caminho absoluto do host vaza em erro de leitura/escrita. Nenhuma
  regra de hash/cadeia, idempotência, lock ou formato gravado mudou para entradas válidas. Nenhum
  claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-16 — lock residual após crash da fila de tarefas
  (ADR-0009: "recuperação automática fica para etapa futura"): conferir se já existe; se não,
  recuperação determinística do lock órfão como a Frente 98 fez no ledger (Bloco 7B).

## Frente 153-AUTO — C7-16: lock residual da fila de tarefas recuperado deterministicamente (ADR-0009) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Cobertura prévia conferida antes de escrever:** `test/task-envelope.test.ts`,
  `test/task-plan-chaos.test.ts` e `test/task-scheduler-direct-chaos.test.ts` (C7-09) exercitam
  envelope/transições bem-tipadas e a superfície direta, mas nenhum exercício de lock residual:
  `transitionTask`/`reviseDraftTaskPlan` abriam `.lock` vazio com `wx` e recusavam qualquer
  `EEXIST` — um crash deixava o lock órfão indistinguível de escritor vivo para sempre
  (ADR-0009: "recuperação automática fica para etapa futura"). O padrão da Frente 98 no ledger
  já provava a solução; não existia para a fila de tarefas.
- **Sonda/suíte pré-fix (4 vermelhos):** lock órfão com dono de PID morto bloqueava transição e
  revisão; duas transições concorrentes idênticas faziam a segunda falhar por contenção em vez
  de replay idempotente; a inspeção de recuperação classificava o lock de tarefa com dono
  canônico como `invalid`.
- **Entrega:** helper único de lock por tarefa em `src/task-scheduler.ts` (nenhum byte de plano
  muda para entradas válidas): detentor grava `{pid, token, acquired_at}` logo após o `wx`;
  contendente aguarda escritor vivo até 2 s (polls de 10 ms), rouba somente com PID
  comprovadamente morto (ESRCH — EPERM/PID reutilizado tratam como vivo), inode/conteúdo
  reconferidos estáveis e rename verificado com restauração por `link`; lock
  vazio/corrompido/forjado/symlink/designação divergente falha fechado após grace de 250 ms sem
  mutação; liberação só remove se dev/ino conferem (nunca apaga lock alheio). As duas escritoras
  compartilham o helper. `src/recovery-inspection.ts` passa a classificar o lock de tarefa com
  dono canônico como `available` (pid, `started_at` projetado de `acquired_at`, task_id do nome);
  vazio segue `empty`, demais formas `invalid` sem campos. ADR-0009 atualizado. Suíte nova
  `test/task-lock-recovery.test.ts` (7 testes: órfão morto recuperado nas duas escritoras, vivo/
  próprio fail-closed intocado, 9 variantes malformadas sem roubo, symlink sem seguir o alvo,
  concorrência idêntica serializada com um avanço + um replay, diagnóstico available/empty).
  Resíduo honesto e já pinado: lock vazio (crash entre o `wx` e a gravação do dono) segue
  fail-closed sem roubo — é o escopo da C7-17.
- **Validações:** focados 168/168 (nova + task-scheduler-direct-chaos + task-envelope +
  task-plan-chaos + recovery-inspection + recovery-locks-chaos); `npm run check` exit 0
  (serial 40/40); blueprint verde; `git diff --check` limpo. Rotação mínima verbatim da
  Frente 117-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; um crash durante
  transição/revisão não trava mais a tarefa para sempre, e nenhum caminho de roubo abre para
  PID vivo, próprio, reutilizado ou dono incerto — contenção segue fail-closed com a mesma
  mensagem estável. Nenhuma regra de transição, envelope ou grafo mudou para entradas válidas.
  Nenhum claimed_path da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-17 — resíduo registrado no handoff: "SIGKILL entre o
  `wx` e a gravação do dono deixa lock vazio" — localizar o registro, reproduzir e tratar o
  lock vazio de forma determinística e fail-closed (Bloco 7B).

## Frente 154-AUTO — C7-17: lock vazio da fila de tarefas tratado deterministicamente (nunca nasce vazio; vazio estável recuperado fail-closed) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo localizado (registrado na Frente 153-AUTO):** a C7-16 deixou pinado que um lock
  vazio (SIGKILL entre o `wx` e a gravação do dono `{pid,token,acquired_at}`) seguia
  fail-closed para sempre — indistinguível de um escritor lento, bloqueava transição e
  revisão da tarefa eternamente. O mesmo desenho `wx`→write existe no lock do ledger e em
  outros escritores; o escopo desta frente é o lock de tarefa, onde o resíduo estava
  registrado.
- **Entrega:** em `src/task-scheduler.ts` (nenhum byte de plano muda para entradas válidas),
  o lock passa a ser publicado completo via `link(tmp_<uuid>, lock)` (atômico, `EEXIST` se
  ocupado) — nunca existe lock vazio de um detentor vivo dos escritores atuais, e o tmp é
  removido em sucesso e em contenção. `inspectTaskLock` marca `empty` só para arquivo
  regular 0600, nlink 1, conteúdo exatamente vazio. O contendente rouba o lock vazio somente
  quando a identidade (dev/ino/tamanho/mtime) fica estável por toda a grace de 250 ms e numa
  reconferência de 30 ms, com rename verificado e restauração por `link` em corrida (mesmo
  protocolo do dono morto da C7-16). Vazio instável, com permissões amplas, symlink ou
  conteúdo não-vazio malformado (incl. só-espaços) segue fail-closed sem mutação; o handle
  adquirido é conferido por dev/ino contra o tmp publicado antes de devolver. ADR-0009
  atualizado. Suíte `test/task-lock-recovery.test.ts` atualizada (10 testes: recuperação do
  vazio na transição e na revisão sem resíduo tmp/stale, vazio 0644 fail-closed, dois
  contendentes com exatamente um avanço; variante de só-espaços entra no conjunto
  malformado). Pré-fix: os 2 testes novos de recuperação vermelhos (reversão do `src/`).
- **Validações:** focada 10/10; vizinhos 161/161 (task-scheduler-direct-chaos, task-envelope,
  task-plan-chaos, recovery-inspection, recovery-locks-chaos); `npm run check` exit 0 na
  reexecução (serial 40/40; a 1ª corrida falhou em runtime-backoff-supervisor sob carga —
  14/14 isolado, flake de probe conhecido); blueprint verde; `git diff --check` limpo.
  Rotação mínima verbatim da Frente 118-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo; um crash na
  janela de publicação não trava mais a tarefa para sempre, e nenhum caminho de roubo abre
  para lock instável, permissivo, symlink ou conteúdo malformado — contenção segue
  fail-closed com a mesma mensagem estável. Resíduo honesto fora de escopo: a mesma janela
  `wx`→write existe no lock do Event Ledger (e em outros escritores); tratar fica para frente
  própria com evidência. Nenhum claimed_path da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-18 — resíduo registrado no handoff: "escrita
  in-place que pousa inteiramente depois…" — localizar o registro completo
  (`grep -n 'in-place' docs/34-agent-handoff.md`), avaliar e corrigir se local e sem gate;
  senão documentar (Bloco 7B).

## Frente 155-AUTO — C7-18: escrita in-place concorrente no discovery — dupla leitura reconferida (bytes misturados nunca inventariados; instante vazio coerente documentado) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo localizado (Registro da Frente 96):** escrita in-place que pousa
  inteiramente depois do stat pós-leitura apresenta os bytes coerentes
  anteriores; a sonda original in-place falhou exatamente na janela do
  truncate e foi substituída pela rename-swap. Sem inventário prévio não há
  baseline para o discovery como há no contexto (SHA-256).
- **Sonda pré-fix (writer in-place no mesmo inode, conteúdo A/B de mesmo
  tamanho alternando sem parar, 60 rodadas de `discoverWorkspace` x10
  execuções sobre o módulo atual):** bytes misturados inventariados: **0/600**
  (a reconferência dev/ino/nlink/tamanho/mtime/ctime da Frente 96 sustenta a
  invariante neste filesystem); instante de truncate inventariado como
  arquivo vazio (0 bytes, SHA da string vazia): 6–11 por 60 rodadas em todas
  as execuções — a sequência inteira de leitura cabe na janela
  truncate→write do escritor (na sonda, mesmo processo disputa o threadpool;
  entre processos exige o escritor pausado exatamente aí).
- **Entrega:** em `src/workspace-discovery.ts`, após a leitura posicionada e
  o stat pós-leitura existentes, o discovery relê o handle do início
  (`readHandleFromStart`, leituras posicionadas — `readFile` avança a
  posição) e exige igualdade byte a byte com a primeira leitura mais um
  segundo stat estável; divergência degrada para
  `skipped_unsupported` + `truncated: true` (mesma degradação honesta da
  Frente 96). Isso fecha a leitura misturada por construção (duas leituras
  iguais + stat estável), sem depender da granularidade de timestamp do
  filesystem. Nenhum byte muda para entradas válidas sem escrita concorrente.
  **Resíduo irredutível documentado (não é fail-open):** escritor pausado
  entre truncate e write durante ambas as leituras apresenta um arquivo
  vazio coerente, indistinguível de arquivo genuinamente vazio sem baseline;
  e escrita que pousa inteiramente depois da última reconferência resta um
  snapshot coerente anterior, por desenho. O consumo fecha: `workspace
  context` recusa conteúdo cujo SHA/tamanho diverge do inventário
  (`src/workspace-context.ts`, conferência por hash pré-emissão), então um
  inventário do instante vazio nunca entrega conteúdo errado ao consumidor.
  Suíte `test/plan-decompose-workspace-chaos.test.ts` ganha o teste in-place
  (12 rodadas; invariante: presente = A/B coerente ou o instante vazio
  documentado, ausente ⇒ `truncated: true`) e o cabeçalho registra a sonda
  C7-18; a rename-swap da Frente 96 segue intacta. Sonda temporária removida
  (o teste commitado é a forma estável da mesma sonda).
- **Validações:** focados 37/37 (plan-decompose-workspace-chaos +
  workspace-discovery-chaos) com o teste in-place verde em 3/3 repetições
  isoladas; vizinhos 91/91 (workspace-context-chaos + workspace-config-chaos);
  `npm run check` exit 0 (2273 paralelos + 40 seriais, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
  Rotação mínima verbatim da Frente 119-AUTO ao archive (teto de 256 KiB;
  docs/34 em 257916 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder novo;
  a árvore continua sendo a do próprio workspace do operador, symlink e
  drift seguem degradando como na Frente 96, e a única mudança observável
  sob escrita concorrente é degradar mais (nunca entregar bytes de duas
  escritas). Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado); `node_modules` local do
  worktree foi symlink apenas para build/teste e removido sem commit.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-19 — varredura transversal: nenhum
  comando da CLI expõe erro cru (`SyntaxError`, `ENOENT`, `EACCES`, stack) ao
  usuário — teste de varredura sobre os comandos com estado corrompido;
  corrigir os não-gated (o cofre fica fora: gate GUB-012) (Bloco 7B).
## Frente 156-AUTO — C7-19: varredura transversal de erro cru na CLI — código do SO, SyntaxError/stack e caminho absoluto nunca chegam ao usuário (cofre fora, gate GUB-012) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Sonda pré-fix (45 comandos × cenários: estado JSON corrompido, lixo
  binário, ledger como diretório, diretório de estado 000, config ausente/
  ilegível/YAML inválido, `--file` ausente):** estado corrompido em conteúdo
  já era tratado sem vazamento; os vazamentos reais eram (1) `readYaml` da
  CLI embutindo caminho absoluto + mensagem crua do SO/parser — o erro de
  YAML ainda ecoava trecho do arquivo; (2) erros crus do SO propagados ao
  catch central (`workspace inspect` mkdir, `connector list|validate`
  lstat, `runner profiles|runs` lstat); (3) `--file` ausente em
  agent/routine/memory/ceo vazando `ENOENT ... lstat '/absoluto'`; (4) o
  detalhe do probe do sandbox embutindo o comando/caminhos do erro cru.
- **Entrega (sem tocar no cofre, gate GUB-012):** `src/cli.ts` — `readYaml`
  com mensagens estáveis PT só com o basename (nunca caminho absoluto,
  código do SO ou trecho do arquivo); `validateConfig`/`validateRegistry`
  nomeiam só o basename; sanitizador central `publicErrorMessage` no catch
  de `runCli` e em todos os avisos `Aviso:` de stderr (código do SO,
  `SyntaxError/TypeError/RangeError/YAMLParseError`, framing de stack ou
  caminho absoluto viram um erro genérico honesto; mensagem PT estável
  passa intacta). `src/cli-governance.ts` — `assertProjectFile`/
  `readProjectFile` embrulham lstat/read em
  `Não foi possível ler o arquivo informado.` e `readDefinitionFile`
  embrulha o parse em `Arquivo de definição inválido.` (erros estáveis de
  localização, ex. "dentro do projeto", preservados). `src/sandbox-runner.ts`
  — o detalhe de indisponibilidade do sandbox não embute mais a mensagem
  crua do probe (o probe continua falhando fechado; a 1ª corrida do check
  pegou exatamente esse caso nos pins de `runner doctor`, corrigido na
  fonte, não no sanitizador). Pins atualizados em
  `test/governance-cli-conformance.test.ts` (`/ENOENT/` →
  `/Não foi possível ler o arquivo informado/`; detalhe cru do parser YAML
  → `/Arquivo de definição inválido/`): são a antiga exposição crua agora
  proibida pela C7-19, não afrouxamento.
- **Validações:** suíte nova `test/cli-raw-error-sweep.test.ts` (9 testes;
  6 vermelhos pré-fix por reversão do `src/` — os 3 cenários de conteúdo
  corrompido já eram limpos); sonda independente pós-fix com 0 vazamentos;
  focados 9/9; vizinhos 225/225 (governance, cli-governance, help, cli,
  workspace-config) e sandbox/runtime-restart 22/22; `npm run check` exit 0
  (2282 paralelos + 40 seriais, 0 falhas) na corrida final;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
  Rotação mínima verbatim da Frente 120-AUTO ao archive (teto de 256 KiB;
  docs/34 em ~256 KB após a entrada).
- **Impacto de segurança/autorização e multi-workspace:** nenhum poder
  novo; o operador perde o caminho absoluto e o código cru nas mensagens,
  mas nenhum caminho de decisão muda — toda recusa segue recusa, só que
  dita em português estável. Nenhum comportamento para entradas válidas
  muda. Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado); `node_modules` local
  do worktree foi symlink apenas para build/teste e removido sem commit.
  O cofre (`vault`) ficou fora por gate: o resíduo já conhecido da frente
  própria de taxonomia de erro do cofre segue `PENDENTE DE APROVAÇÃO
  HUMANA` (GUB-012), sem aprová-lo nem removê-lo.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-20 — `docs/23-quality-gates.md`
  (~linha 55, "ainda não existe registry de…"): conferir o que falta;
  implementar se for local e sem gate, senão registrar (Bloco 7B).
## Frente 157-AUTO — C7-20: docs/23 sincronizada — o registry de reviewers independentes já existe (só documentação) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo conferido (`docs/23-quality-gates.md:55`):** a frase "ainda não
  existe registry de reviewers independentes" era falsa: o registry existe
  e é exercitado por suítes (`src/review-registry.ts`, `review
  list/run/show/history` na CLI, `reviewers.yaml` criado pelo `init` com
  `0600`, validação fechada ≤128 reviewers/128 KiB/ids únicos — cobertura
  nominal em `test/review-registry.test.ts` e caos em
  `test/gate-review-chaos.test.ts`). Nada faltava implementar porque nada
  faltava no código: só a documentação estava desatualizada.
- **Entrega (somente `docs/23-quality-gates.md`):** a frase removida e o
  parágrafo substituído pela descrição fiel do registry real (criação pelo
  `init`, subconjunto fechado, limites, comandos `review list/run/show/
  history`, independência exigida no `run`, ponteiro para a docs/47) — sem
  alegar além do que as suítes provam. Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde ("GUBERN
  documentation structure OK"); `npm run check` exit 0 (serial 40/40 na
  corrida final); `git diff --check` limpo. `node_modules` local do
  worktree foi symlink apenas para o check e removido sem commit.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só
  documentação. Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas executado). Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-21 —
  `docs/adr/ADR-0013-local-worktree-change-reports.md` (~linha 34, "não
  implementada"): conferir o que falta; implementar se for local e sem
  gate, senão registrar (Bloco 7B).
## Frente 158-AUTO — C7-21: ADR-0013 sincronizado — a leitura de conteúdo para review já existe como etapa separada (só documentação) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo conferido (`docs/adr/ADR-0013-local-worktree-change-reports.md:32-34`):** o bullet de Consequências dizia que "a leitura do conteúdo para review é uma etapa separada e ainda não implementada" — falso hoje. Evidência: `gubern review run` (src/cli.ts) monta o worktree gerenciado somente-leitura em `/workspace` (`workspace_access: 'read-only'`; `--ro-bind` em `src/sandbox-runner.ts`, pinado em `test/sandbox-runner.test.ts` "reviewer sandbox mounts the task worktree read-only"), falha fechado sem sandbox disponível (probe) e o pedido `gubern.review.v1` (`src/review-adapter.ts`) referencia caminhos/tamanhos/hashes sem copiar conteúdo; `docs/10` marca [x] o protocolo de revisão de conteúdo. A decisão do ADR (relatório metadata-only, sem conteúdo persistido centralmente) não muda.
- **Entrega (somente `docs/adr/ADR-0013-local-worktree-change-reports.md`):** bullet substituído pela descrição fiel da etapa separada já implementada, com o limite honesto preservado: identidade autenticada do worker reviewer e enforcement de findings na integração continuam pendentes (docs/10, sem alegar além do provado). Nenhum `src/` ou teste tocado.
- **Validações:** focados 20/20 (`agent-handoff-rotation` + `sandbox-runner` via `dist/test`); `npm run check` exit 0 (2282 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 121-AUTO ao archive (teto de 256 KiB; docs/34 em ~255 KB após a entrada).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só documentação de um comportamento já existente e provado por suíte. Nenhum `claimed_path` da Trilha B tocado (`scripts/validate-blueprint.sh` apenas executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048).
- **Próxima frente exata desta fila:** C7-22 — `docs/40-runtime-automatic-retry.md` §4.6 ("operação proposta, não implementada"): conferir se é local (GUB-005 local) ou distribuída (gated); só implementar se local e sem gate, senão registrar (Bloco 7B).
## Frente 159-AUTO — C7-22: docs/40 §4.6 sincronizada — a operação de retry automático local já existe (Frente 11/13); só o P8 em perfil real segue gated (só documentação) (GUB-017, Camada 7 Bloco 7B) — 2026-12-17

- **Resíduo conferido (`docs/40-runtime-automatic-retry.md` §4.6):** a seção
  dizia "Operação proposta (não implementada nesta frente)" e "`gubern runtime
  auto-retry` — **não existe no código atual**". Verdade apenas como foto da
  Frente 10/13 (desenho): a operação foi implementada na Frente 11/13 somente
  sobre o worker fake contratual local (registro na própria seção 12 do
  documento; `src/runtime-adapter.ts` núcleo `autoRetry`/`createRetryAttempt`,
  `src/cli.ts` despacho, política `automatic_retry` em `src/sandbox-runner.ts`,
  suíte `test/runtime-automatic-retry.test.ts`) e o supervisor da Frente 14/14
  delega ao mesmo núcleo (seção 13). Classificação do resíduo: a parte local
  (GUB-005 local) já está implementada e provada sobre o fake — nada faltava
  codar; a parte distribuída/real (habilitar `automatic_retry` em perfil real
  fora do arranjo provado, Portão P8) permanece gated e **não** foi tocada.
- **Entrega (somente `docs/40-runtime-automatic-retry.md`):** título e
  parágrafo de abertura da §4.6 reescritos descrevendo o comando real
  (`--config`/`--profile`, confirmações manuais rejeitadas, supervisor
  delegando), com os limites honestos no mesmo parágrafo (P8 fora do arranjo
  provado `PENDENTE DE APROVAÇÃO HUMANA`, GUB-005 parcial); referências
  presentes no §4.3 (nome `automatic_retry` já fixado) e no §4.8 (trio de
  origem já implementado) e as menções "operação proposta" ajustadas. As
  seções históricas (Frentes 10/13 e 11/13, §§9/11/12) ficam intactas. Nenhum
  `src/` ou teste tocado; nenhuma alegação além do provado sobre o fake.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check`
  exit 0 na reexecução (2282 paralelos + 39 seriais, 1 skip honesto; a 1ª
  corrida falhou só no S12 de probe sob carga, verde isolado 14/14);
  `git diff --check` limpo.
  Rotação mínima verbatim da Frente 122-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só
  documentação de comportamento já existente e provado por suíte. Nenhum
  `claimed_path` da Trilha B tocado (`scripts/validate-blueprint.sh` apenas
  executado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8
  fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do
  ADR-0048).
- **Próxima frente exata desta fila:** C7-23 — desenho (só documentação, ADR
  com status **Proposto**, implementação `PENDENTE DE APROVAÇÃO HUMANA`, zero
  código) da transação/consistência entre registros locais (`docs/20`
  ~linha 318: "ainda não existe transação ACID entre eles") (Bloco 7C).
## Frente 160-AUTO — C7-23: transação entre registros locais desenhada no ADR-0049 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/20` §Persistência, ~linha 318):** "cada escrita é atômica
  isoladamente, mas ainda não existe transação ACID entre eles" — o arquivo de plano e o Event
  Ledger são dois recursos locais sem coordenação. A ADR-0025 já registrou as saídas adiadas
  (outbox local / transação única) e mitiga a janela do par canônico por repetição idempotente
  do comando; nada reconcilia divergência na próxima escrita de outro caminho, e o diagnóstico
  de coerência expõe sem reparar.
- **Entrega (somente documentação):** ADR-0049 novo com status **Proposto** — journal de
  intenção write-ahead (`.gubern/transactions/<tx-id>.json`, esquema fechado metadata-only com
  `before_hash`/`after_hash`, `tx_id` determinístico sobre a idempotency key vigente),
  protocolo ordenado (validação pura → locks em ordem global fixa → intenção durável → plano →
  ledger → commit durável), tabela de recuperação determinística por janela de crash
  (abort/roll-forward/quarentena fail-closed, journal adulterado nunca avança), retenção do
  journal, limites honestos (não é ACID: estados intermediários visíveis fora do protocolo,
  vale só onde `fsync` é honrado) e rollout em fases (Fase 0 detecção somente leitura; Fase 1
  só transição de tarefa atrás de habilitação explícita; pares além desse sob evidência própria).
  Implementação `PENDENTE DE APROVAÇÃO HUMANA`; quatro questões abertas registradas no ADR
  (abort vs roll-forward no caso nada-aplicado, retenção, nome/esquema da habilitação, futuro
  comando de reparo de quarentena). Índice em `docs/adr/README.md`, ponteiro em `docs/20` §Persistência
  e entrada na lista do `validate-blueprint.sh` (ninguém reivindicava o script; claims idle
  conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde ("GUBERN documentation
  structure OK"); `npm run check` exit 0 na corrida única (typecheck + paralelos + seriais
  40/40); `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que preserva
  integralmente pares de transição, recusas puras e autorização onde estão — só ordenaria a
  persistência do que já foi decidido. Gates humanos preservados `PENDENTE DE APROVAÇÃO
  HUMANA` (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048 e ADR-0049).
- **Próxima frente exata desta fila:** C7-24 — rotação da chave mestra do cofre (ADR-0046):
  desenho somente documentação, ADR **Proposto**, gate GUB-012, zero código (Bloco 7C).
## Frente 161-AUTO — C7-24: rotação da chave mestra do cofre desenhada no ADR-0050 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/adr/ADR-0046-encrypted-file-vault.md`, Consequências):** "Rotação
  da chave mestra (recifrar tudo) fica para uma fatia futura." Hoje há uma única chave de 32
  bytes fora do projeto/estado (`GUBERN_VAULT_KEY_FILE`, `src/file-secret-vault.ts`), o arquivo
  é `{ version: 1, entries }` sem identificação de chave por entrada, e trocar a chave pelo
  arquivo do operador torna todas as entradas ilegíveis de uma vez — sem recifra nem transição.
- **Entrega (somente documentação):** ADR-0050 novo com status **Proposto** — arquivo
  `version: 2` com `keys` registradas e `key_id` público não-secreto por entrada (a decifragem
  escolhe a chave só pelo `key_id`; desconhecida/ausente = `vault_unavailable`, nunca tentativa
  cruzada), protocolo ordenado (pré-condições puras com as recusas integrais de ADR-0046 →
  lock exclusivo do cofre com indisponibilidade declarada → registrar a chave nova → recifrar
  entrada a entrada com escrita atômica por entrada → aposentar a antiga por último, sem o
  código apagar o arquivo de chave do operador), eventos `vault.key_rotation_started`/`rotated`
  só com metadados, tabela de recuperação por janela de crash (misto nomeado, reexecução
  idempotente, adulterado fail-closed) e migração v1→v2 só na primeira rotação, nunca na
  abertura. Limites honestos no ADR: não recupera chave perdida, não apaga cópias antigas do
  arquivo, não rotaciona outros estados, não endurece a taxonomia de erro do cofre (gate
  próprio). Rollout em fases (Fase 1 API sob aprovação; Fase 2 comando sob aprovação própria
  GUB-012) e quatro questões abertas registradas. Implementação `PENDENTE DE APROVAÇÃO HUMANA`;
  ponteiro em ADR-0046, índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh`
  (ninguém reivindicava o script; claims idle conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que preserva crifra,
  AAD, escopo e eventos de ADR-0046 — só ordenaria a troca da chave que cifra o já decidido.
  O cofre segue sob gate: nenhuma superfície nova é criada por este ADR. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012
  cofre/rotação/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação dos ADR-0048, ADR-0049 e ADR-0050).
- **Próxima frente exata desta fila:** C7-25 — índice incremental do `sync()` de grants
  (`docs/54` ~linha 98): desenho somente documentação, ADR **Proposto**, gate GUB-012, zero
  código (Bloco 7C).
## Frente 162-AUTO — C7-25: índice incremental do `sync()` de grants desenhado no ADR-0051 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/54-durable-grants-and-vault.md` §8 e ADR-0040, Consequências):**
  "`sync()` relê o ledger inteiro (limite de 16 MiB do ledger); índice incremental fica para
  quando o volume pedir" / "O custo do `sync()` cresce com o ledger até haver índice
  incremental." Hoje `syncOnce` (`src/durable-connector-grants.ts`) chama `readEventLedger`
  inteiro a cada decisão (parse + reverificação da cadeia de todos os registros), confere o
  prefixo já sincronizado por `#lastSequence`/`#headHash` e aplica só a cauda
  `records.slice(#lastSequence)` com verificação de assinatura Ed25519/`issuance_hash` por
  evento novo — o custo dominante é reler o histórico para descobrir que quase nada mudou.
- **Entrega (somente documentação):** ADR-0051 novo com status **Proposto** — Fase 1: leitura
  incremental em memória (cursor offset+sequência+`record_hash` no processo que já verificou o
  prefixo, conferência de identidade/tamanho por `stat`, verificação da cadeia a partir da
  âncora, divergência cai no erro fechado vigente; nenhum estado persistido novo). Fase 2
  (checkpoint persistido) registrada só como requisitos para decisão própria: cache descartável
  com âncora sequência+hash no ledger e hash canônico do estado derivado, divergência ⇒ descarte
  e replay completo, nunca confiança no derivado. Rollout condicionado à Fase 0 (medir o custo e
  confirmar que o volume pede); 4 questões abertas (handle mantido vs reaberto, sinal de "nada
  mudou", registro parcial na EOF a pinar por teste, reverificação periódica na Fase 2).
  Implementação `PENDENTE DE APROVAÇÃO HUMANA` (gate GUB-012); ponteiros em ADR-0040 e docs/54
  §8, índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh` (ninguém reivindicava
  o script; claims idle conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 123-AUTO ao archive
  (teto de 256 KiB; docs/34 volta a ~257 KB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que preserva
  integralmente a verificação de assinatura, as recusas do replay e a ordem total do ledger —
  só mudaria como o `sync()` encontra os eventos novos, e só sob aprovação. Nenhum
  `claimed_path` da Trilha B tocado (`scripts/validate-blueprint.sh` apenas editado nesta
  frente por estar livre, como nas C7-23/C7-24). Gates humanos preservados
  `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants/sync/taxonomia de
  erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048, ADR-0049, ADR-0050 e ADR-0051).
- **Próxima frente exata desta fila:** C7-26 — lock de processo do control plane (ADR-0042,
  "fica para a Fatia 3"): desenho somente documentação, ADR **Proposto**, gate GUB-016, zero
  código (Bloco 7C).
## Frente 163-AUTO — C7-26: lock de processo do control plane desenhado no ADR-0052 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (`docs/adr/ADR-0042`, Consequências; `docs/55` §13):** "O CP é o único
  escritor; a serialização é por processo. Dois processos de CP sobre o mesmo estado não são
  suportados (o lock de processo fica para a Fatia 3, junto com o servidor)" / "arquivo + processo
  único limita a um CP". Hoje nada impõe a premissa: dois processos divergem em silêncio (fence
  duplicado entre instâncias registrado na C6-22, journal intercalado, epochs concorrentes).
- **Entrega (somente documentação):** ADR-0052 novo com status **Proposto** — lock único por
  diretório de estado (`.gubern/control-plane/control-plane.lock`, `0600`), publicado completo via
  `link(tmp, lock)` com payload `{pid, token, acquired_at}` (nunca nasce vazio, padrão C7-17),
  adquirido antes de qualquer escrita na subida; contenção = recusa estável sem escrever; roubo de
  órfão só com `ESRCH` comprovado nas duas inspeções + reconferência dev/ino/conteúdo + `rename`
  verificado (régua das Frentes 98/C7-16/C7-17, sem mecanismo novo); PID vivo bloqueia sempre
  (PID reciclado custa disponibilidade, nunca corretude); liberação só com posse conferida
  (dev/ino + token); crash deixa resíduo nomeado resolvido determinísticamente na subida seguinte.
  Semântica de leases/journal/epoch/worker intocada (§5). Rollout em fases (aquisição/recusa →
  roubo → servidor da Fatia 3 sob gate) e 4 questões abertas (esperar vs recusar, `flock` do kernel
  vs arquivo com dono, CP travado sem roubo por relógio, escopo por diretório vs workspace).
  Implementação `PENDENTE DE APROVAÇÃO HUMANA` (gate GUB-016); ponteiros em ADR-0042 e docs/55 §13,
  índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh` (ninguém reivindicava o
  script; claims idle conferidos). Nenhum `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que só tornaria
  explícita a premissa de escritor único que leases/journal/relay já supõem — nenhuma superfície
  nova, nenhuma porta, nenhum worker afetado. Nenhum `claimed_path` da Trilha B tocado
  (`scripts/validate-blueprint.sh` apenas editado nesta frente por estar livre, como nas
  C7-23/C7-24/C7-25). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 grants/sync/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016 servidor/lock de processo, promoção do `v2`, implementação dos ADR-0048, ADR-0049,
  ADR-0050, ADR-0051 e ADR-0052).
- **Próxima frente exata desta fila:** C7-27 — identidade do produtor e correção de relógio no
  Context Bridge (ADR-0019): desenho somente documentação, ADR **Proposto**, zero código (Bloco 7C).
## Frente 164-AUTO — C7-27: identidade do produtor e correção de relógio desenhadas no ADR-0053 (Proposto, zero código) (GUB-017, Camada 7 Bloco 7C) — 2026-12-17

- **Resíduo conferido (ADR-0019, Consequências; docs/31 §Limites; docs/32 §Limites):**
  "A classificação não é prova de saúde, autenticidade ou sincronização; depende da
  identidade/autorização do produtor e da correção do relógio, ainda não implementadas."
  Hoje `workspace_id`/`source_system` são autodeclarados por formato (regex de
  identificador) em `src/context-bridge.ts` e na proveniência `source_*` de
  `src/event-ledger.ts`; `published_at`/`source_observed_at` são relógios alheios aceitos
  como declarados, avaliados contra o relógio local sem tolerância nomeada na bridge.
- **Entrega (somente documentação):** ADR-0053 novo com status **Proposto** — três papéis
  nomeados (sujeito `workspace_id` ≠ autor `producer_id` ≠ fonte `source_system`),
  identidade verificável por assinatura sobre o pacote + registro de produtores como
  relação de grant (idioma de ADR-0040; chave válida sem registro vigente =
  `producer_unverified`, revogado lê `producer_revoked` sem reescrever artefato), e
  relógio por par de observações declarado × local com desvio em segundos sempre exibido,
  tolerância explícita do consumidor (sem SLA universal, régua de ADR-0019) e classes
  `clock_ok`/`future-dated`/`clock_unverified` exibidas juntas às `producer_*` — nenhuma
  célula autoriza acesso. Rollout em fases (0 observação; 1 `producer_id` declarado sem
  verificação; 2 assinatura+registro sob GUB-012/013; 3 consumo remoto fora deste ADR) e
  5 questões abertas. Implementação `PENDENTE DE APROVAÇÃO HUMANA`; ponteiros em ADR-0019,
  docs/31 e docs/32, índice em `docs/adr/README.md` e entrada no `validate-blueprint.sh`
  (claims idle conferidos; script editado por estar livre, como nas C7-23..C7-26). Nenhum
  `src/` ou teste tocado.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` exit 0;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 124-AUTO ao archive
  (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; desenho que tornaria
  visíveis autoria e desvio de relógio sem conceder acesso — autorização continua no
  gateway/grants (GUB-012/GUB-013), a que este ADR não dá nenhuma via. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012
  grants/identidade/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação dos ADR-0048..ADR-0053).
- **Próxima frente exata desta fila:** C7-28 — caça a flakes: `npm run check` 5 vezes
  seguidas registrando tempos; cada falha intermitente vira correção determinística
  (Bloco 7D). CSV: 260578 bytes iniciais < 300 KB, rotação integral C6-25/C7-32 não dispara.
## Frente 165-AUTO — C7-28: caça a flakes (5× `npm run check`) — B11/ESRCH do probe corrigido deterministicamente (GUB-017, Camada 7 Bloco 7D) — 2026-12-17

- **Corridas (worktree da frente, `npm run check` = typecheck + suíte completa):**
  run1 exit 0 (93s) · **run2 exit 1 (104s)** · run3 exit 0 (105s) · run4 exit 0 (105s) ·
  run5 exit 0 (105s). Única falha: `B11 sandbox real` (test/runtime-real-bridge.test.ts)
  com `Error: ESRCH: no such process, read` cru em
  `getCurrentRealUidProcessCount → probeSandboxTools` — o flake de probe
  documentado (S12/E12/B11 sob carga), aqui reproduzido com stack completa.
- **Causa provada pelo stack:** `getCurrentRealUidProcessCount`
  (`src/sandbox-runner.ts`) varre `/proc/<pid>/status` de todos os processos;
  um processo do UID que morre entre o `readdir` e o `readFile` responde
  `ESRCH` (não `ENOENT`), e só `ENOENT` era tolerado — o erro cru vazava do
  probe em vez de virar skip honesto/run normal.
- **Correção mínima (fail-closed preservado):** `ESRCH` passa a `continue`
  como o `ENOENT` já fazia — processo sumido não consome mais
  `RLIMIT_NPROC`, então sair da baseline é correto no instante da aplicação;
  `EACCES` de processo do próprio UID continua lançando a recusa estável, e
  a guarda final `count >= 1` (processo corrente vivo) segue intacta.
- **Testes (+2 em `test/sandbox-runner.test.ts`):** fixture de processo
  sumido (status como symlink pendente → a entrada viva conta sozinha) e
  churn real intercalado (60× spawn `/bin/true` + contagem, nunca lança).
  Nota honesta: isolado, o churn pré-fix também passou — a janela da corrida
  depende da saturação da suíte completa; a prova do mecanismo é o stack da
  corrida 2 acima. Pós-fix o caminho tolerante está pinado deterministicamente.
- **Validações:** focados `nproc baseline` 5/5 e `B11` 1/1;
  `npm run check` final exit 0 (2284 paralelos + 40 seriais, 0 falhas, 105s);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; a baseline
  de `RLIMIT_NPROC` só deixa de contar um processo já morto, e nenhum caminho
  de autorização, probe skip ou execução muda para entradas vivas. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-29 — cobertura: rodar a suíte com
  `node --test --experimental-test-coverage` (sem dependência nova) e registrar
  no handoff os 15 arquivos de `src/` com menor cobertura de linhas (Bloco 7D).

## Frente 166-AUTO — C7-29: inventário de cobertura por arquivo de `src/` (Bloco 7D) — 2026-12-17

- **Método:** `npm run build` + `node --experimental-test-coverage --test`,
  replicando as duas fases de `scripts/run-tests.mjs` (140 arquivos em paralelo;
  os 3 de sandbox real em série com `--test-concurrency=1`), sem dependência
  nova. A rodada de cobertura executou a suíte completa verde (2284 + 40
  testes, 0 falhas). O relatório do Node mede o JS compilado em `dist/`; abaixo,
  cada percentual de linhas é o do `.js` homônimo em `dist/src/` apresentado
  pelo nome do `.ts` em `src/`. A combinação entre as fases é a união das
  linhas executadas (interseção dos conjuntos de linhas não cobertas reportados
  por fase; denominador estimado a partir da fase com mais linhas não cobertas —
  erro de ±1 linha por arredondamento do relatório). Nenhum arquivo de `src/`
  ficou ausente das duas fases; o agregado `all files` da fase 1 (só arquivos
  de `src/`), 94,56% de linhas.
- **15 arquivos de `src/` com menor cobertura de linhas (união das fases):**

  1. `src/worktree-manager.ts` — 87,75%
  2. `src/execution-report.ts` — 91,10%
  3. `src/runtime-session.ts` — 91,23%
  4. `src/cli.ts` — 91,39%
  5. `src/runtime-adapter.ts` — 92,81%
  6. `src/recovery-inspection.ts` — 92,83%
  7. `src/workspace-discovery.ts` — 93,16%
  8. `src/gate-registry.ts` — 93,29%
  9. `src/context-bridge-work-request.ts` — 93,55%
  10. `src/durable-connector-grants.ts` — 93,98%
  11. `src/sandbox-runner.ts` — 94,26%
  12. `src/event-ledger.ts` — 95,04%
  13. `src/route-budget-reservation.ts` — 95,06%
  14. `src/task-scheduler.ts` — 95,12%
  15. `src/skill-integrity.ts` — 95,49%

- **Leitura honesta:** não há arquivo de `src/` com cobertura baixa — o menor
  está em 87,75% e o agregado em 94,56% de linhas. Esta lista é evidência de
  ordenação para o inventário C7-INV (menores primeiro), não alegação de lacuna
  de comportamento em nenhum arquivo. Três dos 15 estão sob gate e qualquer
  cobertura adicional deles segue a régua própria (somente testes/desenho):
  `src/cli.ts`, `src/runtime-adapter.ts` (GUB-008) e
  `src/durable-connector-grants.ts` (GUB-012/GUB-013). Nenhum `src/` ou teste
  foi tocado nesta frente.
- **Validações:** rodada com cobertura verde (2284 + 40, 0 falhas);
  `npm run check` final exit 0 (2284 paralelos + 40 seriais, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  medição e registro. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013
  CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação
  dos ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-30 — conformidade de toda a
  documentação de comandos: cada comando citado em `README.md`,
  `CONTRIBUTING.md` e `docs/13-cli-bootstrap.md` existe no HELP e roda como
  descrito num projeto temporário (Bloco 7D).


## Frente 167-AUTO — C7-30: conformidade de toda a documentação de comandos (README/CONTRIBUTING/docs/13 ↔ HELP/CLI num projeto temporário) (GUB-017, Camada 7 Bloco 7D) — 2026-12-17

- **Cobertura prévia verificada (não refeita):** `contract-conformance`
  (vocabulário do README ⊆ HELP ou planejados `audit`/`run`/`wave status`,
  HELP top-level == despachados, exit codes, `--output json` selecionados),
  `help-exit-conformance` (Examples do HELP executados) e
  `help-governance-conformance` (governança no HELP/README). Lacunas provadas
  por sonda: (1) menções `gubern ...` de CONTRIBUTING\docs/13 nunca conferidas
  contra o HELP; (2) o bloco de vocabulário do README omitia 10 comandos
  implementados — `workspace inspect`, `workspace context`, `task cancel`,
  `integration evaluate`, `route consume`, `route refund`, `route budget`,
  `runtime auto-retry`, `runtime supervisor start/stop` (citei em prosa, mas
  fora do bloco); (3) claims de efeito do docs/13 nunca executados como fluxo;
  (4) bullets present-tense do docs/13 falsos hoje ("Não há shell runner,
  runtime adapter, Git write ou dispatch" e "ainda não lê arquivos internos
  do workspace").
- **Entrega (só texto de docs + suíte; nenhum `src/` tocado):** README ganha
  as 10 linhas no bloco de vocabulário (assinaturas do HELP); docs/13 ganha
  nota de escopo do slice inicial (GUB-001) na tabela e os dois bullets
  reescritos como limites daquele slice, com ponteiros para runner/runtime/
  worktree e `workspace inspect/context` entregues depois. Suíte nova
  `test/command-docs-conformance.test.ts` (5 testes, 3 vermelhos pré-fix):
  cada menção `gubern ...` dos três docs existe no HELP ou é planejado
  declarado; vocabulário do README == HELP implementado (bidirecional, sem
  omissão silenciosa); scripts `npm run` citados ∈ `package.json`, bin do
  `npm link`, `validate-blueprint.sh` existe e a fase serial do CONTRIBUTING
  == `run-tests.mjs` (3 nomes); docs/13 sem as negações present-tense falsas;
  fluxo do docs/13 executado num projeto temporário (`init` cria e não
  sobrescreve `gubern.yaml`, `doctor`/`workspace list`/`validate` exit 0,
  `plan --output json` == arquivo persistido draft, `plan show` == arquivo,
  `plan list` array, históricos `runtime list`/`runner runs`/`gate checks`/
  `review history`/`recovery plan` exit 0).
- **Validações:** focados+vizinhos 23/23 (nova suíte + contract/help-exit/
  help-governance); `npm run check` exit 0 (2289+40, 0 falhas);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  texto de documentação e testes sobre CLI pública com fixture temporária.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-31 — conformidade de HELP de TODOS
  os comandos (C6-17 cobriu só os novos): exemplos executáveis, exit codes e
  `--output json` coerentes (Bloco 7D). CSV: docs/34 abaixo do teto de
  262144 bytes após esta frente; rotação integral C6-25/C7-32 não dispara
  (< 300 KB).
## Frente 168-AUTO — C7-31: conformidade de HELP de TODOS os comandos (exemplos executáveis, exit codes e --output json) (GUB-017, Camada 7 Bloco 7D) — 2026-12-17

- **Cobertura prévia verificada (não refeita):** `help-exit`
  (Examples existentes executados, `runtime retry|auto-retry` pulados
  nomeados, `runner doctor` tolerado pelo probe), `command-output`
  (readers com `--output json` + rejeitadas), `contract` (top-level do
  HELP == despachados, exit 1 selecionados), `help-governance`
  (governança + vault), `writer-option`/`writer-missing` (escritores) e
  `governance-cli` C6-17/C5-2.
- **Lacunas provadas por sonda de texto+execução:** (1) cinco opções
  aceitas pelo parser fora da seção de opções do HELP (`--directory`,
  `--report`, `--reviewer`, `--output`, `--amount`) e `--workspace`
  descrito só para `plan`, embora exigido por bridge, `memory write`,
  `ceo ask` e `vault generate`; (2) obrigatórios sem anotação na linha
  do comando nem em Example — `runner run`/`runtime run` (`--profile`),
  `review run` (`--reviewer`/`--report`), `route
  resolve|reserve|release|consume|refund|budget` (`--task`;
  consume/refund também `--amount`/`--currency`), `workspace context`
  (`--file`) e `routine create` (`--file`); (3) nenhum inventário
  fechado frase a frase (o contract só conferia o top-level) nem matriz
  de despacho/`--output yaml` para todas as frases; (4) leitores que
  aceitam `--output json` sem anunciá-lo (`bridge capabilities|metrics`,
  `memory show`, `ceo list`, `delegation list`).
- **Entrega (só texto do HELP em `src/cli.ts`; nenhum handler tocado):**
  cinco linhas de opção com escopo fiel ao handler, `--workspace` com
  escopo corrigido (plan: fallback de `default_workspace`; bridge/
  memory write/ceo ask/vault generate: required; filtro opcional onde a
  linha do comando diz), anotações de obrigatórios nas 11 frases acima,
  `[--output json]` anunciado nos 5 Examples (executados expandidos
  pelo `help-exit`) e nota **Exit codes** (0 sucesso; 1 recusa/falha com
  diagnóstico em stderr sem stdout — exceto comandos de execução que já
  imprimiram o resultado, como `runner run`/`gate check`/`review run`,
  e o `integration evaluate`, que imprime o veredito antes do exit 1).
  Suíte nova `test/help-all-commands-conformance.test.ts` (6 testes):
  inventário fechado de 106 frases == HELP e opções documentadas ==
  `ALLOWED_OPTIONS` (39); matriz de obrigatórios anotados;
  Example-ou-exceção nomeada (39 frases sem Example, cada uma com suíte
  existente que menciona seus tokens); publicidade de `[--output json]`
  == inventário de 54 frases e disjunta das 41 que rejeitam `--output`;
  matriz de despacho nas 105 frases despacháveis (opção estrangeira →
  exit 1, stdout vazio, diagnóstico da própria frase, nunca
  `Comando desconhecido`; exceção honesta `route validate`, cujo
  handler responde com o uso combinado do `route` — o ramo próprio é
  provado pela matriz `--output`, específica); matriz `--output yaml`
  nas 105 (nenhum handler aceita `yaml` silenciosamente — sonda pré-fix
  idêntica à suíte). `vault list` à parte, com chave temporária fora do
  projeto: `yaml` recusa `--output aceita somente json.` e `json`
  projeta `{entries, read_only}` (só CLI pública; nenhum `src/` do
  cofre tocado).
- **Validações:** focada 6/6 (3 vermelhos pré-fix: opções, anotações,
  publicidade); vizinhos 37/37 + 33/33;
  `npm run check` exit 0; `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum;
  somente texto de HELP e testes sobre a CLI pública com fixture
  temporária. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro,
  GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do
  `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** C7-32 — rotação integral só se
  `docs/34` passar de 300 KB ao abrir a frente (hoje ~256 KB, não
  dispara; conferir o tamanho e declarar verificado); não disparando,
  **C7-INV** — inventário em `.Codex/coord/fila-auto.md` de até 10 itens
  novos com evidência (menores coberturas da C7-29, flakes novos,
  resíduos honestos, promessas não-gated), seguido dos itens AUTO um
  por iteração (Bloco 7E).
## Frente 169-AUTO — C7-INV: inventário AUTO com evidência (4 itens) e C7-32 verificado sem rotação integral (GUB-017, Camada 7 Blocos 7D/7E) — 2026-12-17

- **C7-32 verificado:** `docs/34-agent-handoff.md` abriu esta frente com
  260.714 bytes (< 300 KB) — a rotação integral NÃO dispara. Rotação mínima
  verbatim da Frente 127-AUTO para `docs/34-agent-handoff-archive.md` pelo
  teto de 256 KiB do teste de rotação (handoff em 256.870 bytes antes do
  registro desta frente).
- **Inventário C7-INV** (`.Codex/coord/fila-auto.md`, 4 itens com evidência
  direta, nenhum sob gate além da régua própria): AUTO-01 — janela
  `wx`→`writeFile` do lock do Event Ledger (`src/event-ledger.ts:506-512`,
  `:632-656`; lock vazio após SIGKILL nunca roubável, resíduo da Frente
  154-AUTO) espelhando a publicação via `link` da C7-17; AUTO-02 —
  `saveNewTaskPlan` cross-process (`src/task-scheduler.ts:638-649` +
  `rename` na `:358`; resíduo da Frente 146-AUTO/C7-09); AUTO-03 —
  `readdir(procRoot)` cru da sonda do sandbox
  (`src/sandbox-runner.ts:328` vs `:347-359` da C7-28); AUTO-04 — ramos não
  cobertos de `src/worktree-manager.ts` (87,75%, menor da C7-29). Promessas
  de docs sob gate já desenhadas (ADR-0049..0053) ficaram fora pela régua;
  nenhum `src/` ou teste tocado nesta frente.
- **Validações:** `npm run check` exit 0; `bash ./scripts/validate-blueprint.sh`
  verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  inventário, registro e rotação mínima verbatim do handoff. Gates humanos
  preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado,
  GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do
  arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** AUTO-01 — `src/event-ledger.ts`:
  fechar a janela `wx`→`writeFile` do lock do ledger (publicar o dono via
  `link(tmp,payload)`; roubar lock vazio estável após grace com
  reconferência; suíte direta nova provando lock vazio órfão recuperado e
  lock vivo/instável fail-closed), marcando `- [x]` com o PR.

## Frente 170-AUTO — AUTO-01: lock vazio do Event Ledger recuperado deterministicamente (publicação via link, roubo estável após grace) (GUB-017, Camada 7 Bloco 7E) — 2026-12-17

- **Entrega (`src/event-ledger.ts`):** o detentor do lock do ledger agora
  publica o payload completo `{pid, token, acquired_at}` gravando um
  temporário `<lock>.tmp.<uuid>` (mode 0600) e o linkando atomicamente para
  `ledger.ndjson.lock` — nunca nasce vazio — e confere o handle aberto por
  dev/ino (mesma régua da C7-17 na fila de tarefas). O lock vazio legado
  (SIGKILL entre o `wx` e a gravação do dono, antes incapaz de ser roubado e
  bloqueando todo append para sempre) tem a identidade estável conferida por
  toda a grace de 250 ms e numa reconferência de 30 ms e é removido por
  rename verificado, com restauração best-effort via `link` se a corrida
  mover um lock novo. Vazio instável, com permissões amplas, symlink e
  malformado não-vazio seguem fail-closed sem mutação; dono morto (ESRCH)
  e escritor vivo seguem a régua da Frente 98. Suíte nova
  `test/event-ledger-empty-lock.test.ts` (6 testes, 2 vermelhos pré-fix:
  recuperação do vazio estável e disputa de dois contendentes com exatamente
  um append); o pin antigo "lock vazio fail-closed" de
  `test/event-ledger.test.ts` passou a cobrir só corruptos não-vazios, e os
  helpers R3 de `runtime-recovery`, `runtime-effect-identity` e
  `runtime-real-bridge` (que simulavam escritor ativo com lock vazio)
  passaram a usar dono vivo canônico `{pid: process.pid, ...}`.
- **Validações:** focados ledger 89/89 (nova suíte 6/6) + vizinhos
  runtime-recovery/effect-identity/real-bridge/restart 52/52 + locks de
  recuperação 154/154; `npm run check` completo e
  `bash ./scripts/validate-blueprint.sh` no fechamento (ver registro de CI).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; o conteúdo
  do lock segue dica volátil de contenção, nunca confiança para dados do
  ledger. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora
  do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048..0053).
- **Próxima frente exata desta fila:** AUTO-02 — `src/task-scheduler.ts`:
  `saveNewTaskPlan` atômico entre processos via `link` (EEXIST atômico) em
  vez de `lstat`+`rename`, marcando `- [x]` em `.Codex/coord/fila-auto.md`.
## Frente 171-AUTO — AUTO-02: saveNewTaskPlan atômico entre processos via link (GUB-017, Camada 7 Bloco 7E) — 2026-12-17

- **Entrega (`src/task-scheduler.ts`):** `saveNewTaskPlan` publicava o plano
  novo com checagem `lstat` seguida de `rename` sobre o destino — dois
  processos viam "ausente" e o segundo sobrescrevia o plano do primeiro em
  silêncio (a serialização era só por instância). Agora a publicação é
  exclusiva via `link(temporary, target)`: EEXIST atômico entre processos,
  perdedor recebe o erro estável PT `Plano já existe e não será sobrescrito: <id>.`
  e o temporário é removido; vencedor mantém arquivo e diretório com fsync.
  O `lstat` prévio foi removido (a exclusividade é o link, sem TOCTOU).
  Escritas de transição/revisão seguem com `rename` (sobrescrita legítima).
  Suíte nova `test/task-plan-publish-race.test.ts` (3 testes; cross-process
  com 4 filhos concorrentes e symlink de destino vermelhos pré-fix).
- **Validações:** focada+vizinhos 81/81; `npm run check` exit 0 (2304+40);
  blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; o plano
  publicado continua revalidado por `validateTaskEnvelope` antes da escrita.
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault,
  GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048..0053).
- **Próxima frente exata desta fila:** AUTO-03 — `src/sandbox-runner.ts`:
  embrulhar o `readdir(procRoot)` da sonda de contagem de processos em erro
  estável PT (:328), marcando `- [x]` em `.Codex/coord/fila-auto.md`.
## Frente 172-AUTO — AUTO-03: readdir da raiz do /proc embrulhado em erro estável PT no baseline de processos (GUB-017, Camada 7 Bloco 7E) — 2026-12-17

- **Entrega (`src/sandbox-runner.ts`):** em `getCurrentRealUidProcessCount`,
  o `readdir(procRoot)` da varredura de baseline (`RLIMIT_NPROC`) escapava
  cru (`ENOENT`/`ENOTDIR`/`EACCES` com caminho absoluto) para os chamadores
  (`probeSandboxTools` e o caminho de execução); agora qualquer erro do SO
  na raiz vira o erro estável PT "Não foi possível enumerar os processos do
  sistema para calcular o baseline; limite de processos não pode ser
  aplicado com segurança.", sem código nem caminho. O `throw error` final
  por-processo recebeu a mesma régua: códigos crus restantes (p.ex.
  `ENOTDIR` de `task/` como arquivo, provado por sonda pré-fix) viram o
  erro estável PT já usado no ramo `EACCES` do próprio UID; erros do
  próprio módulo sem código (UID não identificado, contagem inválida)
  passam intactos. Sonda pré-fix provou os três vazamentos (raiz
  inexistente, raiz-arquivo e `task` regular); teste novo em
  `test/sandbox-runner.test.ts` (1 teste, vermelho pré-fix) pina mensagem
  estável, ausência de código/caminho e falha fechada nos três cenários.
  Comportamento para `/proc` saudável inalterado (sonda B11 e suíte
  existente verdes).
- **Validações:** focada `sandbox-runner` 20/20; `npm run check` completo
  exit 0; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check`
  limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; só a
  taxonomia do erro do probe de baseline, que segue fail-closed. Gates
  humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo
  provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora
  do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** AUTO-04 — `src/worktree-manager.ts`:
  re-sondar os ramos não cobertos da menor cobertura de `src/` (87,75% na
  C7-29), cobrindo só lacunas reais de comportamento (régua
  verificação-primeiro; sem lacuna, anotar e passar), marcando `- [x]` em
  `.Codex/coord/fila-auto.md`.
## Frente 173-AUTO — AUTO-04: ramos não cobertos do worktree-manager pinados diretamente (GUB-017, Camada 7 Bloco 7E) — 2026-12-17

- **Entrega (somente testes; nenhum `src/` tocado):** re-sonda
  verificação-primeiro dos 87,75% da C7-29. Cobertura focada nas 11 suítes
  que exercitam o módulo reproduziu exatamente os 87,75% e listou os ramos
  descobertos; sondas pré-fix sobre `dist` provaram que todos os vetores
  alcançáveis já falham fechados com erro estável PT (sem TypeError cru nem
  caminho absoluto, inclusive com byte nulo nos caminhos e tipos impossíveis
  no `inspect`), logo não houve correção em `src/`. Onze testes novos em
  `test/worktree-manager-chaos.test.ts`: diretórios vazios/com byte nulo em
  create/remove/list sem criar estado; segunda criação recusada sem
  sobrescrever; diretório alvo pré-existente; branch gerenciada
  pré-existente; estado dentro do repo não ignorado (com controle positivo
  ignorado); tmp de metadado bloqueado revertendo o worktree; diretório de
  metadados como arquivo; `inspect` com branch inválida/não-string e
  workspace impossível sem lançar; remove direto feliz e segunda remoção
  recusada; lock de remoção com diretório amplo/como arquivo preservando o
  worktree; diretório de metadados amplo e identidade divergente no remove
  sem apagar nada. Cobertura do módulo nas mesmas 11 suítes: 87,75% →
  96,58% (restam só ramos de corrida/falha de disco não alcançáveis
  deterministicamente de fora — já-existe no writeMetadata, mudança durante
  a leitura, worktree criado resolvendo para fora, realpath do toplevel no
  inspect e falha de escrita do lock de remoção — registrados como resíduo
  defensivo, sem teste forçado).
- **Validações:** focados 63/63; `npm run check` completo exit 0;
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum; somente
  testes. Resíduo honesto pinado: a reversão por falha ao registrar
  metadados remove o diretório/worktree, mas a branch `gubern/...` criada
  pelo `git worktree add -b` permanece órfã (retry recusa pela branch
  pré-existente). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013
  CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`,
  implementação dos ADR-0048..0053).
- **Próxima frente exata desta fila:** fila AUTO esgotada (AUTO-01..04
  entregues) — próximo passo é o inventário C7-INV nº 2 (até 10 itens com
  evidência em `.Codex/coord/fila-auto.md`, máx. 4 inventários nesta
  sprint), começando pelos menores% restantes da C7-29 já atualizados por
  esta frente.

## Frente 174-AUTO — C8-00: aceite dos ADR-0048 a ADR-0053 pelo operador (GUB-017, Camada 8 Bloco 8.0, somente documentação) — 2026-12-17

- **Entrega (somente documentação; nenhum `src/`/`test/` tocado):** status dos ADR-0048,
  ADR-0049, ADR-0050, ADR-0051, ADR-0052 e ADR-0053 alterado de `Proposto` para **Aceito**,
  com linha `Aceite: 2026-12-17, pelo operador (Camada 8, C8-00)`; títulos sem "desenho
  proposto, implementação pendente de aprovação humana" e headings `Decisão (proposta)` →
  `Decisão`, sem alterar o sentido dos desenhos. Escopo de implementação registrado em
  cada ADR: ADR-0049 autorizado na Camada 8 (C8-01 a C8-06, só o par plano+ledger local) e
  Fases 0–1 do ADR-0053 autorizadas (C8-25 a C8-30); ADR-0048, ADR-0050, ADR-0051, ADR-0052
  e Fases 2–3 do ADR-0053 **adiados para sessão supervisionada futura**, sem código nesta
  sprint. Índice `docs/adr/README.md` e ponteiros atualizados (ADR-0019, ADR-0040,
  ADR-0042, ADR-0046, docs/20, docs/31, docs/32, docs/54, docs/55, docs/58 §14) e nota da
  Camada 8 em `docs/25`. Frases "enquanto `Proposto`" substituídas pelo escopo acima.
- **Validações:** `bash ./scripts/validate-blueprint.sh` verde; `npm run check` completo no
  fechamento (ver registro de CI); `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum comportamento muda; o
  aceite não promove o `v2`, não habilita grants/cofre como autoridade externa, rede ou
  efeito externo. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção
  do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora
  desta sprint).
- **Próxima frente exata desta fila:** C8-01 — ADR-0049 §2: journal de intenção do par
  plano+ledger (formato mínimo, um arquivo por transação, publicação atômica, validação
  pura e estrita na leitura), com testes primeiro.

## Frente 175-AUTO — C8-01: journal de intenção do par plano+ledger (ADR-0049 §2) (GUB-017, Camada 8 Bloco 8A) — 2026-12-17

- **Entrega (`src/local-record-transaction.ts`, módulo novo; nenhum caminho
  existente alterado):** o registro de intenção do ADR-0049 §2 como peça
  isolada — `buildTaskTransitionIntent` (puro, esquema de entrada fechado de
  9 campos, `state: prepared`), `parseTaskTransitionIntent` (puro e estrito:
  12 campos exatos de `tx_id, kind, task_id, workspace_id, from, to, at,
  idempotency_key, before_hash, after_hash, state, created_at`, tipos/formatos
  sem coerção, timestamps canônicos, hashes `^[0-9a-f]{64}$` distintos,
  estados no conjunto fechado e `tx_id` conferido contra a derivação),
  `deriveTaskTransitionTxId` (`tx_` + sha256 da tupla `(kind, task_id, from,
  to, at, idempotency_key)` do §2 — os hashes ficam fora de propósito: mesmo
  `tx_id` com hash divergente é conflito, não segunda intenção),
  `hashTaskPlanContent` (sha256 dos bytes canônicos `JSON.stringify(plan,
  null, 2) + '\n'` que `savePlanAtomically` grava; recusa valor não-JSON puro
  ou acima de 1 MiB), `publishTaskTransitionIntent` (valida puro antes de
  tocar o disco; diretório `transactions/` 0700 criado/sem symlink/sem
  permissões amplas; arquivo 0600 com fsync publicado via `link(tmp,target)`
  + fsync de diretório; repetição idêntica idempotente; divergente =
  conflito fail-closed com o original preservado) e
  `loadTaskTransitionIntent` (leitura limitada a 16 KiB, `O_NOFOLLOW`,
  identidade dev/ino conferida antes/depois, `nlink` e modo 0600 exigidos;
  ausente preserva só o código `ENOENT`, demais erros viram mensagem
  estável PT sem caminho nem código do SO). Suíte nova
  `test/local-record-transaction.test.ts` (10 testes: determinismo e
  esquema fechado, recusas puras sem TypeError cru, adulteração da tupla,
  hash canônico independente, publicação 0600/0700 sem resíduo e
  metadata-only, conflito divergente, inválido sem tocar o disco,
  concorrência idêntica/divergente com um vencedor, load corrompido/amplo/
  acima do teto e diretório hostil). O protocolo ordenado (§3/C8-02), a
  recuperação (§4/C8-03), a quarentena (§4/C8-04) e a retenção (§5/C8-06)
  não foram tocados nesta frente.
- **Validações:** focada 10/10 (1 vermelha pré-fix no hash de escalares,
  corrigida exigindo registro no topo) + vizinhos 20/20; `npm run check`
  completo com 2326 paralelos verdes e seriais 39/40 (S12, flake de probe
  sob carga — verde isolado 1/1 na reexecução sobre a mesma árvore);
  `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 131-AUTO ao
  archive pelo teto de 256 KiB (handoff em 257714 bytes antes desta entrada).
- **Impacto de segurança/autorização e multi-workspace:** nenhum; módulo
  novo sem chamadores, sem rede, sem credencial e sem efeito externo — só
  persiste metadados (ids, par de estados, timestamps, hashes) sob o estado
  local do workspace. Gates humanos preservados `PENDENTE DE APROVAÇÃO
  HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008
  fora do arranjo, GUB-016, promoção do `v2`, implementação dos
  ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-02 — ADR-0049 §3: protocolo
  ordenado no par plano+ledger (validar puro, travar em ordem fixa
  tarefa→ledger, intenção durável antes dos efeitos, efeitos, commit),
  atrás da habilitação que a C8-02 definir conforme o §7/Fase 1 do ADR.

## Frente 175 — ADR-0052 Fases 1–2: lock de processo do Control Plane e pré-condição da Fase 3 (GUB-016) — 2026-12-17

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-17 (gate GUB-016,
  Fases 1–2 e pré-condição da Fase 3 no código existente; servidor HTTP da Fatia 3 fora desta
  aprovação — nenhuma porta aberta).
- **Entrega (`src/control-plane-lock.ts`, `src/control-plane-leases.ts`,
  `src/control-plane-events.ts`, `test/control-plane-lock.test.ts`):**
  - Fase 1: `ControlPlaneProcessLock` publica `.gubern/control-plane/control-plane.lock` (`0600`)
    via temporário `wx` + `fsync` + `link(tmp, lock)` + `fsync` de diretório com payload estrito
    `{pid, token, acquired_at}`; recusa imediata e estável (`lock_already_acquired` / `lock_held`)
    para reaquisição na mesma instância, segunda instância no mesmo processo ou segundo processo
    real, sem enfileirar nem vazar erros/caminhos crus do SO; `release()` confere `dev`/`ino` e
    `token` antes de remover, nunca apagando posse alheia.
  - Fase 2: roubo determinístico de órfão somente com `ESRCH` em dupla inspeção (identidade e
    dono idênticos) e `rename` verificado para `.stale.<uuid>` + publicação única por `link`;
    PID vivo (inclusive antigo ou reciclado) bloqueia sempre; lock vazio legado só é roubado após
    estabilidade completa na janela de graça + reconferência; symlink (lock ou diretório),
    hardlink (`nlink !== 1`), permissões amplas (`0o077`), diretório no lugar do lock ou payload
    malformado falham fechados (`lock_tampered`) sem mutação.
  - Pré-condição da Fase 3 (sem servidor HTTP): `openControlPlaneCore` adquire o lock como
    primeira ação antes de abrir `ControlPlaneLeaseStore`, `EventJournal` e cunhar `StreamRelay`;
    opção `processLock` em `ControlPlaneLeaseStore.open` e `EventJournal.open` valida posse para
    o mesmo `stateDirectory` e recusa mutações após `release()`.
  - Documentos atualizados: `docs/adr/ADR-0052-control-plane-process-lock.md`,
    `docs/adr/ADR-0042-control-plane-event-stream.md`, `docs/55-remote-control-plane-design.md` e
    rotação mínima verbatim da Frente 90 para `docs/34-agent-handoff-archive.md`.
- **Validações:** suíte nova `test/control-plane-lock.test.ts` (9 testes cobrindo processos
  reais, SIGKILL, corridas de 6 e 4 processos, lock vazio estável/instável, adulterações e
  pré-condição Fase 3) + vizinhas `control-plane-*` 45/45; `npm run check`,
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no worktree dedicado.
- **Impacto de segurança/autorização e multi-workspace:** endurecimento fail-closed do único
  escritor por diretório de estado; nenhuma porta aberta, nenhuma rede, nenhum segredo lido,
  nenhum acesso cross-workspace novo. Gates humanos preservados (`PENDENTE DE APROVAÇÃO HUMANA`
  para servidor HTTP da Fatia 3 / exposição de rede de GUB-016 e demais gates da tabela).
- **Próxima frente desta sessão:** ADR-0050 Fase 1 (rotação da chave mestra do cofre — biblioteca
  `version: 2`, protocolo, crash recovery e migração v1→v2 na primeira rotação).
## Frente 176-AUTO — C8-02: protocolo ordenado do par plano+ledger (ADR-0049 §3) (GUB-017, Camada 8 Bloco 8A) — 2026-12-17

- **Entrega (`src/task-transition-transaction.ts`, módulo novo; primitivas
  equivalentes nos dois registros; `transitionTask`/CLI inalterados):**
  `transitionTaskTransactional` explícita — a habilitação da Fase 1 (§7) é a
  chamada deliberada a esta API, desligada por padrão: sem ela, nenhum
  journal é criado e o comportamento vigente da ADR-0025 segue intacto
  (pinado em teste). O protocolo segue o §3 à risca: (1) validação pura por
  leituras — recusa não deixa intenção, lock, diretório de ledger nem byte
  mudado no plano; (2) locks em ordem global fixa tarefa→ledger via
  `withTaskPlanLock` (scheduler) e `withLedgerLock` (ledger), primitivas
  novas sobre os locks existentes com o mesmo regime de roubo/morte provado;
  (3) revalidação sob os locks; (4) intenção `prepared` durável (C8-01)
  antes de qualquer efeito; (5) efeito 1, o plano, pela mesma escrita
  atômica vigente (`saveExistingTaskPlan` sobre `savePlanAtomically`),
  conferido contra `after_hash` relido do disco; (6) efeito 2, o evento
  `task.lifecycle.transitioned` com a mesma idempotency key/payload do
  caminho vigente, anexado com o lock do ledger já detido
  (`appendLedgerEventLocked` — refatoração equivalente de
  `appendLedgerEvent` em `buildLedgerEvent`/`resolveLedgerEventsDirectory`/
  append sob lock, conferida com `git diff -w` e pelas suítes do ledger);
  (7) commit durável do journal (`commitTaskTransitionIntent` novo:
  temporário 0600 + fsync + rename + fsync de diretório, idempotente,
  fail-closed fora de `prepared`/`committed`) — o retorno de sucesso é a
  primeira coisa depois dele; (8) liberação em ordem inversa pelo
  aninhamento. Replay com a tarefa já no estado alvo devolve a semântica
  vigente (idempotent/legacy) sem escrever journal; falha após a intenção
  (provada com ledger de permissões amplas) deixa o journal `prepared` e o
  plano no estado novo, sem sucesso reportado — a reconciliação é a C8-03.
  Suíte nova `test/task-transition-transaction.test.ts` (8 testes: caminho
  feliz ready e queued com hashes/journal/evento/resíduos conferidos,
  recusas puras sem tocar disco, opções forjadas, falha no efeito 2 sem
  commit, concorrência idêntica com um vencedor/journal/evento, replay pós-
  commit puro, caminho vigente sem journal). A recuperação (§4/C8-03), a
  quarentena (§8.4/C8-04), a suíte de caos por janela (§7/C8-05) e a
  reescrita de `docs/20` (C8-06) não foram tocadas nesta frente.
- **Validações:** focada 8/8; vizinhos 149/149 (ledger, journal C8-01,
  scheduler, envelope, ledger-trace); `npm run check` completo executado
  nesta árvore sem falhas (fase serial 39 verdes + 1 skip honesto E12 de
  probe de sandbox); `bash ./scripts/validate-blueprint.sh` verde;
  `git diff --check` limpo. Rotação mínima verbatim da Frente 132-AUTO ao
  archive pelo teto de 256 KiB (handoff em 257139 bytes antes desta entrada).
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho
  existente muda de comportamento; a API nova só persiste, sob o estado
  local, os metadados do journal e o evento já previsto no caminho vigente,
  sem rede, credencial, efeito externo ou mudança de autorização (quem pode
  transicionar e os pares permitidos são os mesmos da ADR-0009/0025).
  Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do
  arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo,
  GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das
  Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-03 — ADR-0049 §4: recuperação
  determinística na abertura, por janela de crash (abort/roll-forward/
  quarentena conforme a tabela do §4, replay retomando a reconciliação),
  com testes primeiro.
## Frente 176 — ADR-0050 Fase 1: rotação da chave mestra do cofre na biblioteca (GUB-012) — 2026-12-17

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-17 (gate GUB-012,
  ADR-0050 Fase 1 — biblioteca; somente cofres e chaves gerados nos testes em diretório temporário,
  nenhum cofre/chave real tocado).
- **Entrega (`src/file-secret-vault.ts`, `test/vault-key-rotation.test.ts`):**
  - Formato `version: 2` com registro `keys` (`status: active|retired`, `registered_at`,
    `origin: initial|rotation`) e `key_id` público não-secreto por entrada (`generateVaultKeyId`).
  - Migração `version: 1 → 2` exclusivamente na primeira rotação (leituras e `put`/`remove` sobre
    `version: 1` mantêm `version: 1`; cofre vazio rotaciona trivialmente).
  - Decifragem escolhe a chave exclusivamente pelo `key_id` da entrada (nunca tenta outra chave;
    `key_id` desconhecido, `retired` ou estado misto sem `keyId` explícito falham fechados como
    `vault_unavailable`).
  - `rotateMasterKey`: (1) valida pré-condições puras antes de tocar o disco (chave nova sob
    regras integrais de ADR-0046, distinta da antiga, integridade de referências `key_id`);
    (2) adquire lock exclusivo de rotação (`resolve`/`put`/`remove` e nova rotação falham fechado
    imediatamente sem enfileirar); (3) registra a nova chave atomicamente (tmp + `fsync` + `rename`
    + `syncDirectory`) e audita `vault.key_rotation_started` (só metadados); (4) recifra entrada a
    entrada em ordem determinística com novo IV e mesmo AAD, zerando plaintext e gravando
    atomicamente a cada entrada (retomada após crash pula entradas já na nova chave de forma
    idempotente); (5) aposenta a chave antiga (`retired`) sem apagar nem mover o arquivo da chave
    antiga; (6) audita `vault.key_rotated` (só metadados) e zera buffers de chave.
  - Documentos atualizados: `docs/adr/ADR-0050-vault-master-key-rotation.md`,
    `docs/adr/ADR-0046-encrypted-file-vault.md` e rotação mínima verbatim da Frente 91 para
    `docs/34-agent-handoff-archive.md`.
- **Validações:** suíte nova `test/vault-key-rotation.test.ts` (7 testes cobrindo v1→v2, cofre
  vazio, v2→v2, pré-condições, crash pós-registro e meio da recifra, chave antiga errada,
  adulteração de `key_id` e exclusividade concorrente) + vizinhas `file-secret-vault` +
  `vault-webhook-chaos` 26/26; `npm run check`, `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado.
- **Impacto de segurança/autorização e multi-workspace:** escopo por workspace/domínio, AAD e
  fronteira da chave fora do projeto intactos; nenhuma chave real, `.env`, rede ou grant tocados.
  Gates humanos preservados na tabela (`PENDENTE DE APROVAÇÃO HUMANA` para grants reais/OAuth/MCP
  e demais gates).
- **Próxima frente desta sessão:** ADR-0050 Fase 2 — comando de CLI `gubern vault rotate` com
  confirmação explícita no próprio comando e `--output json`.

## Frente 177 — ADR-0050 Fase 2: comando CLI `gubern vault rotate` e estabilização da micro-corrida `nlink` do lock do CP (GUB-012/GUB-016) — 2026-12-17

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-17 (gate GUB-012,
  ADR-0050 Fase 2 — comando CLI com confirmação explícita e `--output json`; somente cofres e
  chaves temporários nos testes).
- **Entrega (`src/cli.ts`, `src/cli-governance.ts`, `test/vault-rotate-cli.test.ts`,
  `test/help-all-commands-conformance.test.ts`, `test/help-governance-conformance.test.ts`,
  `test/governance-cli-conformance.test.ts`):**
  - Novo subcomando `gubern vault rotate <new-key-path> --as <owner-id> --confirm-rotate yes
    [--key-id <id>] [--output json]`: exige `--confirm-rotate yes` e `--as` explícitos, valida
    opções e `--output` antes de abrir o cofre, suporta retomada idempotente via `--key-id`,
    nunca imprime material de chave nem valor de segredo, preserva o arquivo da chave antiga e
    emite instrução explícita (`next_step` / `old_key_retained: true` no JSON) de atualizar
    `GUBERN_VAULT_KEY_FILE` antes do descarte seguro pelo operador.
  - HELP (`src/cli.ts`) e matrizes de conformidade de todos os comandos (`help-all-commands`,
    `help-governance`, `governance-cli`) atualizados com `vault rotate`, `--confirm-rotate` e
    `--key-id`.
  - Estabilização em `src/control-plane-lock.ts` e `test/control-plane-lock.test.ts`: reconferência
    curta na micro-janela transitória `link(tmp, lock) → rm(tmp)` (`nlink === 2` transitório vira
    `lock_held`; hardlink persistente continua `lock_tampered` sem mutação) e `setInterval` no
    teste de lock vazio instável para determinismo sob carga.
  - Documentos atualizados: `docs/adr/ADR-0050-vault-master-key-rotation.md`,
    `docs/adr/ADR-0046-encrypted-file-vault.md` e rotação mínima verbatim da Frente 92 para
    `docs/34-agent-handoff-archive.md`.
- **Validações:** suíte nova `test/vault-rotate-cli.test.ts` + conformidades CLI/HELP +
  `control-plane-lock` 41/41; `npm run check`, `bash ./scripts/validate-blueprint.sh` e
  `git diff --check` verdes no worktree dedicado.
- **Impacto de segurança/autorização e multi-workspace:** nenhuma chave real, `.env`, rede ou
  grant tocados; rotação exige confirmação explícita no comando e só opera sobre o cofre local.
  Gates humanos preservados na tabela (`PENDENTE DE APROVAÇÃO HUMANA`).
- **Próxima frente desta sessão:** ADR-0051 Fase 0 (medição do custo real do `sync()` completo
  para decisão por evidência sobre as Fases 1–2).
## Frente 177-AUTO — C8-03: recuperação determinística do par plano+ledger (ADR-0049 §4) (GUB-017, Camada 8 Bloco 8A) — 2026-12-17

- **Entrega (`src/task-transition-transaction.ts`, `src/local-record-transaction.ts`; `transitionTask`/CLI inalterados):**
  reconciliação do §4 por janela de crash, decidida só por hashes/estados persistidos
  sob os locks tarefa→ledger (ordem do §3): plano==`before_hash` sem evento **aborta**
  (linha 2 da tabela; questão §8.1 resolvida pela proposta do ADR); plano==before com
  evento coerente faz **roll-forward** re-derivando a imagem depois deterministicamente
  (`status`/`updated_at`/`last_transition`), conferindo `after_hash` antes de gravar e
  marcando `committed`; plano==`after_hash` sem evento anexa o evento com a mesma
  idempotency key e commita; plano==after com evento coerente só commita. Qualquer outra
  combinação (plano fora dos dois hashes, evento divergente/duplicado, `after_hash`
  forjado que não confere com a re-derivação, metadado inconsistente) marca
  `quarantined` sem aplicar nem desfazer efeito e trava novas transições da tarefa por
  este caminho com erro estável PT. APIs novas: `recoverTaskTransitionIntent`,
  `recoverPendingTaskTransitionIntents` (lote completo mesmo com quarentena no meio),
  `listTaskTransitionIntents` (somente leitura, não cria o diretório) e
  `abort/quarantineTaskTransitionIntent` (mesmo regime atômico do commit, via
  `rewriteIntentState` equivalente). A abertura de `transitionTaskTransactional`
  reconcilia as pendências da tarefa **antes da própria validação** (sem journals é
  no-op somente leitura — recusas puras da C8-02 intactas) e de novo sob os locks
  (pendência surgida entre abertura e aquisição); o replay da ADR-0025 retoma a mesma
  reconciliação. Ledger ilegível propaga o erro estável sem marcar nada; journal que nem
  parseia falha fechado na leitura — a marcação de quarentena dele é a C8-04. Suíte nova
  `test/task-transition-recovery.test.ts` (15 testes: as cinco linhas da tabela,
  coerência de evento nos dois lados, hash forjado, terminais `already_*`, entradas
  impossíveis, lote com quarentena, listagem sem criar estado, retomada no replay,
  abort-e-segue com novo instante, bloqueio por quarentena, concorrência com um efeito).
  Limitação honesta: repetir a operação abortada com o **mesmo** instante gera o mesmo
  `tx_id` e colide com o journal `aborted` preservado (conflito estável fail-closed);
  com instante novo — o retry real — segue normalmente (pinado em teste).
- **Validações:** focada+vizinhas 33/33; `npm run check` completo verde na
  reexecução sobre a mesma árvore (2359 paralelos + 40 seriais, 0 falhas —
  a 1ª corrida falhou só no E12, flake de probe bwrap/prlimit sob carga do
  host, verde isolado e na reexecução; nenhum `src/` de sandbox tocado);
  `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
  A 1ª rodada de CI (run 50209230721, Node 24) expôs corrida pré-existente da
  publicação concorrente da C8-01 (perdedor lia o alvo na janela
  link→unlink do vencedor, `nlink=2`); a leitura do perdedor passou a esperar
  a janela com teto limitado — hardlink forjado segue recusado — 30/30
  repetições locais do teste de concorrência.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho vigente muda
  de comportamento sem a chamada explícita à API transacional; a recuperação só
  persiste os metadados/efeitos que o protocolo já previa, sob o estado local, sem
  rede, credencial, efeito externo ou mudança de autorização (pares permitidos e
  recusas puras seguem ADR-0009/0025). Gates humanos preservados `PENDENTE DE
  APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008
  fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052
  e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-04 — ADR-0049 §4/§8.4: journal
  corrompido/adulterado em quarentena fail-closed com erro estável (listagem/
  marcação sem inventar estado; comando de reparo fica fora), testes primeiro.


## Frente 178 — ADR-0051 Fases 0–2 e ADR-0054: índice incremental do `sync()` e checkpoint persistido verificável de grants duráveis (GUB-012) — 2026-12-17

- **Aprovação do operador:** implementação aprovada pelo operador em 2026-12-17 (gate GUB-012,
  ADR-0051 Fases 0–2 com desenho próprio da Fase 2 registrado como ADR aceito: `ADR-0054`).
- **Fase 0 (medição empírica pré-implementação, Node.js v24.24.0):**
  100 ev (0,06 MiB): cold `5,76 ms`, warm no-op `3,33 ms` (p95 `4,50 ms`);
  1.000 ev (0,52 MiB): cold `31,61 ms`, warm no-op `25,75 ms` (p95 `32,39 ms`);
  5.000 ev (2,57 MiB): cold `145,78 ms`, warm no-op `126,52 ms` (p95 `167,42 ms`);
  15.000 ev (7,71 MiB): cold `371,79 ms`, warm no-op `409,65 ms` (p95 `787,67 ms`);
  30.000 ev (15,43 MiB): cold **`1.082,02 ms`**, warm no-op **`796,12 ms`** (p95 **`1.166,13 ms`**).
  Evidência comprova que a releitura integral domina a latência por decisão perto do teto de 16 MiB.
- **Entrega (`src/durable-connector-grants.ts`, `test/durable-grants-incremental-sync.test.ts`,
  `docs/adr/ADR-0054-grants-sync-persisted-checkpoint.md`, `docs/adr/ADR-0051-*.md`,
  `docs/adr/ADR-0040-*.md`, `docs/54-durable-grants-and-vault.md`, `docs/adr/README.md`,
  `scripts/validate-blueprint.sh`):**
  - Fase 1 (cauda em memória): cursor `{sequence, record_hash, anchor_offset, anchor_byte_length,
    synced_byte_offset, dev, ino}` reabre `O_NOFOLLOW`, confere a linha âncora a cada `sync()`
    (detectando reescrita de mesmo tamanho), lê somente a cauda com validação estrutural/canônica/
    hash/EOF parcial idêntica ao replay completo e atomicidade de lote; quedas para replay completo
    em encurtamento/troca de inode/divergência de âncora. Ganho medido em 30.000 eventos: warm no-op
    `796,12 ms → 0,35 ms` mediana (`0,78 ms` p95).
  - Fase 2 (`ADR-0054`): checkpoint descartável `<estado>/grants/sync-checkpoint.json` (`0600`,
    diretório `0700`, tmp `wx` + `fsync` + `rename` + `syncDirectory`) com `ledger_anchor`,
    `registry_fingerprint`, `grants` + `proof`, `rejections` e `state_sha256` canônico. Ao abrir,
    confere permissões, `state_sha256`, `registry_fingerprint`, linha âncora no ledger **e
    re-verifica a assinatura Ed25519 de cada grant contra o `ApproverRegistry` atual** antes de
    aceitar; qualquer desvio descarta e faz replay completo. Ganho medido em 30.000 eventos:
    abertura fria `1.082,02 ms → 8,13 ms`.
- **Validações:** suíte nova `test/durable-grants-incremental-sync.test.ts` (5 testes) +
  `durable-connector-grants` + `connector-grant-chaos` 29/29; `npm run check`,
  `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no worktree dedicado.
- **Impacto de segurança/autorização e multi-workspace:** nenhuma redução de garantia
  criptográfica — assinaturas Ed25519 seguem re-verificadas na carga do checkpoint, mudança de
  `ApproverRegistry` invalida o checkpoint, expiração segue dinâmica e nenhum grant real/OAuth/rede
  foi tocado. Gates humanos preservados (`PENDENTE DE APROVAÇÃO HUMANA`).
- **Próxima frente desta sessão:** ADR-0048 (execução automática das filhas de delegação
  aprovadas §1–§7, com runtime/worker FAKE dos testes).
## Frente 178-AUTO — C8-04: journal corrompido/adulterado em quarentena fail-closed (ADR-0049 §4/§8.4) (GUB-017, Camada 8 Bloco 8A) — 2026-12-17

- **Entrega (`src/local-record-transaction.ts`, `src/task-transition-transaction.ts`; suíte nova `test/transaction-journal-quarantine.test.ts`, 10 testes):**
  inspeção somente leitura `inspectTaskTransitionIntents` nomeia por arquivo — sem inventar
  `task_id` nem expor conteúdo — intenções válidas, `corrupt_files` (JSON ilegível,
  esquema/`tx_id` adulterados, nome fora do padrão, modo permissivo, symlink, tamanho
  excessivo) e `quarantined_files` (evidência `<nome>.json.quarantined`, nunca relida como
  intenção); diretório hostil segue fail-closed para a inspeção inteira e resíduo `.tmp` é
  ignorado. `quarantineCorruptTaskTransitionIntent(s)`: marcação por renomeação no mesmo
  diretório **preservando os bytes originais** (link+unlink para arquivo regular,
  rename para symlink/outro tipo sem seguir o alvo; fsync de diretório), idempotente para
  arquivo já quarentenado e fail-closed sem sobrescrita quando já existe quarentena com o
  mesmo nome-base — nunca aplica, apaga nem reescreve evidência; o comando de reparo §8.4
  segue fora de escopo. Integração: `recoverTaskTransitionIntent` devolve
  `{action: 'quarantined', task_id: null, filename}` para journal ilegível (tx_id inválido
  do chamador continua recusado antes de qualquer marcação — regressão pinada da C8-03
  corrigida na frente) e `recoverPendingTaskTransitionIntents` quarentena os corrompidos e
  reconcilia os `prepared` válidos no mesmo lote; a abertura de
  `transitionTaskTransactional` recusa com erro estável PT (`...corrompida em quarentena:
  <arquivo>`) enquanto houver corrompido ou já quarentenado — como o `task_id` de arquivo
  adulterado não é confiável, a pendência não é atribuída a tarefa nenhuma e bloqueia a
  escrita transacional até reparo humano, sem tocar plano/ledger; sob os locks a escritora
  marca a quarentena antes de recusar. `load`/`list` estritos inalterados (fail-closed).
  Nota de implementação no ADR-0049 §4. Caminhos vigentes (`transitionTask`/CLI) inalterados.
- **Validações:** suíte nova 10/10; vizinhas local-record-transaction +
  task-transition-transaction + task-transition-recovery 43/43 com a nova; `npm run check`
  completo verde; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho vigente muda de
  comportamento sem a chamada explícita às APIs transacionais/de recuperação; a quarentena
  só nomeia e preserva evidência local sob o estado, sem rede, credencial, efeito externo
  ou mudança de autorização. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA`
  (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016,
  promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053
  fora desta sprint).
- **Próxima frente exata desta fila:** C8-05 — ADR-0049 suíte de caos: crash simulado em
  cada janela do protocolo §3 + concorrência entre processos, idempotência preservada.

## Frente 179-AUTO — C8-05: suíte de caos por janela de crash e entre processos do par plano+ledger (ADR-0049 §7, GUB-017, Camada 8 Bloco 8A) — 2026-12-18

- **Entrega (`test/transaction-chaos.test.ts` nova, 8 testes; nota de implementação no ADR-0049 §4; somente testes — nenhum `src/` mudou):** fecha os critérios de aceite da Fase 1 (§7) que as suítes C8-01..C8-04 ainda não provavam: W0 crash antes da intenção (resíduo `.tmp` de publish interrompido ignorado pela inspeção/recuperação vazias sem escrever nada, e a transição seguinte converge uma vez com o mesmo `tx_id`); W4 crash após o commit com lock de pid morto plantado (replay puro não toca disco — nem no lock — e a escrita seguinte rouba o lock morto com ESRCH comprovado, liberando ao fim); W5 crash durante a recuperação (evento já anexado, commit-mark pendente) e recuperação repetida idempotente/byte-estável nos terminais `committed`/`aborted`, com retry de instante novo após abort produzindo exatamente um evento; paridade de bytes do caminho válido (só `status`/`updated_at`/`last_transition` mudam no plano, ledger apende uma linha prefixo-fiel, único arquivo novo é o journal, sem lock/tmp residual) e do replay (árvore inteira byte-idêntica); concorrência real entre processos com handshake READY/stdin como no lock do control plane — 4 escritoras sincronizadas na mesma transição = 1 journal `committed`, 1 evento, 1 vencedor `replay:none` e perdedores replay puro; 3 recuperações concorrentes da mesma intenção = 1 commit-mark, 1 evento; e filho real que falha no efeito 2 (ledger permissivo, erro estável PT sem caminho, journal `prepared`, plano no estado novo) recuperado por outro processo até o mesmo ponto (`after_hash` conferido).
- **Validações:** suíte nova 8/8 em 4 corridas repetidas; vizinhas do par + quarentena 51/51 com a nova; `npm run check` completo verde (2391 paralelos + 40 seriais, 0 falhas, skips honestos de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes novos e nota no ADR; nenhum caminho vigente muda de comportamento. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-06 — ADR-0049 §5: retenção dos journals (remoção só com hashes conferidos + janela ADR-0024/docs/35, escrita auditável) e reescrita da seção Persistência de `docs/20`.

## Frente 179 — ADR-0048 §§1–7: execução automática das filhas de delegação aprovadas (implementação aprovada pelo operador em 2026-12-17)

- **Branch / worktree:** `feat/adr-0048-delegation-auto-dispatch` em `.Codex/worktrees/adrs-0048-delegation-auto-dispatch` (a partir da `main` `c55cc7d`, Frente 178).
- **Aprovação:** implementação aprovada pelo operador em 2026-12-17 (incluindo `GUB-012`/`GUB-016` no recorte autorizado). Escopo completo de ADR-0048 §§1–7, exclusivamente com runtime/worker FAKE nos testes — sem nenhuma chamada a provider real, rede, porta ou aprovação automática de propostas/L3/L4.
- **Entrega:**
  - `src/delegation-auto-dispatch.ts`: `DelegationAutoDispatcher`, `DelegationDispatchLedger` (replay anti-forja de `agent.delegation_dispatched` validando ator, delegação, proposta aplicada, tetos de risco/custo/moeda e unicidade), `delegationDispatchId(proposalId, childTaskId)`, `isGlobalKillSwitchActive` (`GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1` ou `config.global_kill_switch`), `resolveWorkspaceAutoDispatchPolicy` (desligado por padrão), rechecagem fail-closed de elegibilidade (somente `queued`, `requested_by: agent:<from>`, proposta `delegated` com integridade de texto verificada, destinatário ativo no mesmo workspace/domínio, tetos de risco/custo/tempo/soma/fan-out, `DurableOwnerQuotaGate` com normalização de `task_id` para slug `[a-z0-9-]`, limites `max_dispatches_per_tick` e `max_concurrent_children`), reivindicação idempotente no ledger antes da execução (`agent.delegation_dispatched`) e auditoria de recusas (`agent.delegation_dispatch_refused`), mais projeção `findBlockedDelegationChildrenFromRecords`.
  - Etapa 1 na CLI (`src/cli.ts`, `src/cli-governance.ts`, `README.md`): `gubern delegation dispatch [task] --as <owner-id> --profile <id> [--workspace <ws>] [--output json]`, reusando integralmente o caminho `runtime run` existente (`prepareRuntimeStart` + adapter + `afterAgentResult` + `auditRuntimeSessionReplay`).
  - Etapa 2 no supervisor (`src/runtime-backoff-supervisor.ts`): gancho opt-in `delegationAutoDispatch` em `RuntimeBackoffSupervisorDeps` (desligado por padrão), chamado ao fim de ticks saudáveis com captura fail-closed.
  - Observabilidade (`src/operational-alerts.ts`, `src/cli.ts`): novo alerta `delegation_dispatch_blocked` com `reason` exposto em `gubern status` e `gubern alerts` sem alterar as chaves de topo de `gubern status --output json`.
  - Documentação: `docs/adr/ADR-0048-approved-delegation-auto-execution.md` (status Implementada §§1–7) e `docs/58-persistent-agents-and-delegation.md` §14.
  - Rotação do handoff: `### Registro da Frente 93` movido verbatim para `docs/34-agent-handoff-archive.md` para manter `docs/34-agent-handoff.md` abaixo de 256 KiB.
- **Validações:** suíte nova `test/delegation-auto-dispatch.test.ts` (5 testes cobrindo §§1–7, caos de replay forjado, crash entre reivindicar e iniciar, quota pausada, limites por tick/concorrência, `status`/`alerts` e ponta-a-ponta CLI Etapa 1 + supervisor Etapa 2 com runtime FAKE), conformidades CLI/HELP/README/governança, `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no worktree dedicado.
- **Impacto de segurança/autorização e multi-workspace:** Etapa 2 desligada por padrão; kill switch global interrompe Etapas 1 e 2 sem apagar auditoria nem cancelar tarefas `running`; nenhuma proposta nem gate L3/L4 é aprovado automaticamente; somente o dono patrocinador pode executar `gubern delegation dispatch`; `agent.delegation_dispatched` grava apenas metadados (sem texto livre). Gates humanos preservados (`PENDENTE DE APROVAÇÃO HUMANA`).
- **Próxima etapa desta sessão:** verificar pré-requisito da ADR-0053 Fase 2 (C8-25..C8-30 na `main`) e executar o fechamento de status e coordenação.

## Frente 180-AUTO — C8-06: retenção dos journals do par plano+ledger e reescrita de `docs/20` §Persistência (ADR-0049 §5, GUB-017, Camada 8 Bloco 8A) — 2026-12-18

- **Entrega (`src/task-transition-transaction.ts`, `src/local-record-transaction.ts`; suíte nova `test/transaction-retention.test.ts`, 14 testes; `docs/20` §Persistência reescrita, nota em `docs/35` e nota de implementação no ADR-0049 §5):** `pruneCompletedTaskTransitionIntents(state, {retention_seconds, now?})` — retenção **explícita por chamada, sem valor universal nem limpeza automática** (ADR-0024/`docs/35`: indefinida até decisão do operador; a questão §8.2 de encurtar a janela segue aberta porque nenhum caminho vigente poda sozinho). Opções impossíveis (sem `retention_seconds`, negativo/fracionário/não-finito/string, `now` inválido, chave extra) recusam com erro estável PT antes de tocar qualquer journal. Por arquivo, em ordem de `tx_id` (depois corrompidos/quarentenados por nome, sem inventar `task_id`): `prepared`/válido `quarantined` ficam `retained/not_completed`; terminais com a janela não decorrida (inclusive `created_at` futuro) ficam `retained/window_not_elapsed` sem auditoria. Sob os locks tarefa→ledger, o terminal só é removido quando os **dois recursos conferem com os hashes registrados** — `committed`: plano em `after_hash` **e** exatamente um evento coerente com a idempotency key; `aborted`: plano em `before_hash` e nenhum evento — senão `retained/resources_do_not_match`; plano ausente/ilegível retém `plan_unverifiable` (nunca remove às cegas). A remoção é escrita auditável: o evento `task.transaction_journal.removed` (payload com os dois hashes, idempotente por `tx_id`) é gravado no ledger **antes** do unlink, que `removeTaskTransitionIntentIfUnchanged` só faz se o arquivo ainda for byte-a-byte a intenção conferida (fsync de diretório); crash entre auditoria e unlink conclui-se por deduplicação na repetição (pinado), e podas concorrentes produzem exatamente um evento de auditoria. Corrompidos e já quarentenados aparecem `retained/corrupt_or_quarantined` com os bytes intactos no mesmo lote em que um `committed` válido é removido. Nenhum caminho vigente (CLI/`transitionTask`) invoca a poda: desligada por padrão, como toda a API transacional. Limite honesto: journal cujo plano seguiu para uma transição posterior não confere mais com o hash registrado e fica retido (fail-closed deliberado) até arquivamento offline pelo operador (`docs/35`).
- **Validações:** suíte nova 14/14; vizinhas do par + quarentena + caos 65/65 com a nova; `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 133-AUTO ao archive (teto de 256 KiB; handoff volta a < 262144 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho vigente muda de comportamento sem chamada explícita à nova API; a poda só apaga journal terminal conferido por hash sob os mesmos locks do protocolo, auditando antes, sem rede, credencial, efeito externo ou mudança de autorização. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-25 — ADR-0053 Fase 0: projeções exibem declarado × local e o desvio em segundos inteiros (Bloco 8F; verificar primeiro o que já existe em `git grep` e no ADR-0053).

## Frente 181-AUTO — C8-25/C8-26/C8-27: ADR-0053 Fase 0 — par declarado × local, desvio em segundos inteiros, classes `clock_*` sob tolerância explícita e `producer_unverified` nomeado (GUB-017, Camada 8 Bloco 8F) — 2026-12-18

- **Entrega (`src/producer-clock.ts` novo; `src/event-ledger.ts`; `src/context-bridge.ts`; `src/cli.ts`; suíte nova `test/producer-clock.test.ts`, 4 testes; pins atualizados em `test/event-ledger.test.ts`, `test/operational-alerts.test.ts`, `test/cli.test.ts` e `test/command-output-conformance.test.ts`; `docs/31` e `docs/32`):** helper puro `classifyDeclaredClock(declared, localNow, tolerance?)` + `validateClockToleranceSeconds` (0..31_536_000 s inteiros seguros; qualquer outro valor — negativo, fracionário, não-string, `NaN` — falha fechado com erro estável PT, nunca `TypeError`/`RangeError` cru). Desvio = declarado − local truncado para segundos inteiros (sub-segundo futuro com tolerância 0 classifica `future-dated` com desvio 0, sem `-0`); a classificação compara em milissegundos (1 ms além da tolerância já é `future-dated`, nunca absorvido). **Sem tolerância declarada, a classe é `clock_unverified`** — o desvio é exibido, o juízo não é fingido; não há valor universal presumido nem persistido. Desvio passado distante é `clock_ok` na classe de relógio: a idade segue governada pelo estado vigente contra `--stale-after` (ADR-0053 §3). `summarizeSourceFreshness` ganha quinto parâmetro opcional de tolerância e projeta aditivamente `evaluated_at`, `observed_deviation_seconds`, `clock_tolerance_seconds` (null sem tolerância), `clock_classification` e `producer_classification: 'producer_unverified'` em cada fonte — o `status` (`fresh`/`stale`/`future-dated`) e os caminhos de alertas/status estão inalterados; lista vazia continua vazia ("sem observações", nunca "fresco" inventado). Na bridge, `describePublishedClock(pacote, now, tolerance?)` projeta somente leitura o par de `published_at` e `source_updated_at` (desvio e classe por campo) com `producer_unverified`, sem mutar nem reescrever o artefato. CLI: `--clock-tolerance-seconds <n>` opcional e fail-closed em `ledger freshness` (topo ganha `clock_tolerance_seconds` determinístico) e em `bridge brief`/`capabilities`/`metrics` (JSON ganha `producer_classification` + `clock_evaluation`; texto do brief ganha a linha produtor/relógio); opção nova documentada no HELP e em `ALLOWED_OPTIONS` (conformidade intacta). O pin byte-idêntico padrão×`--output json` da bridge vira igualdade semântica (avaliação em instantes distintos: `evaluated_at` removido e desvios tolerados a ≤1 s) — comportamento novo honesto, não regressão.
- **Validações:** suíte nova 4/4; focadas producer-clock+ledger+alerts 41/41; vizinhas context-bridge/help/contract/ergonomics 50/50; bridge command-output/published-artifacts/remaining-catalogs 293/293; `npm run check` completo verde (2410 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. docs/34 abaixo do teto de rotação (sem rotação nesta frente).
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de autorização muda — classificação é diagnóstico (ADR-0053 §4): `producer_unverified` nomeia honestamente que nada do que existe hoje é produtor verificado, e nenhuma tolerância concede juventude, frescor ou permissão de consumo. Sem rede, credencial, efeito externo ou escrita nova (projeções somente leitura; a tolerância é escolha de leitura, nunca persistida como política). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-28 — ADR-0053 Fase 1: `producer_id` declarado e aditivo no contrato do bridge (`producer_declared`, distinguível de verificado em toda projeção), seguido de C8-29 (proveniência do ledger) e C8-30 (regressão v1 + ponteiros em docs/31, docs/32 e ADR-0019).

## Frente 180 — Fechamento de status das ADRs aprovadas em 2026-12-17 e bloqueio explícito da ADR-0053 Fases 2–3

- **Branch / worktree:** `docs/adrs-gated-closure` em `.Codex/worktrees/adrs-closure-status` (a partir da `main` `cad8557`, Frente 179).
- **Aprovação:** fechamento da sessão de implementação das ADRs adiadas aprovadas pelo operador em 2026-12-17 (incluindo recortes locais de `GUB-012`/`GUB-016`, sem tocar nenhum item proibido).
- **Entregas integradas na `main` nesta sessão:**
  - **Frente 175 — ADR-0052 (Fases 1–2 + pré-condição Fase 3):** PR `#240` (`33ed846`) — `ControlPlaneProcessLock`, `openControlPlaneCore`, guardas em `ControlPlaneLeaseStore`/`EventJournal`, sem servidor HTTP/porta.
  - **Frente 176 — ADR-0050 (Fase 1):** PR `#242` (`faf4731`) — rotação da chave mestra do cofre (`version: 2`, `key_id`, `:rotate`, retomada de janela de crash, chave antiga preservada).
  - **Frente 177 — ADR-0050 (Fase 2) + estabilização do lock CP:** PR `#244` (`f9914af`) — `gubern vault rotate <new-key-path> --as <owner-id> --confirm-rotate yes [--key-id <id>] [--output json]` + correção de corrida `nlink === 2` no `ControlPlaneProcessLock`.
  - **Frente 178 — ADR-0051 (Fases 0–2) + ADR-0054:** PR `#245` (`c55cc7d`) — medição empírica Fase 0 (`30k ev`: cold `1.082,02 ms` → `8,13 ms`; warm no-op `796,12 ms` → `0,35 ms` mediana / `0,78 ms` p95), Fase 1 cauda em memória e Fase 2 checkpoint descartável com `state_sha256` + re-verificação Ed25519 por grant.
  - **Frente 179 — ADR-0048 (§§1–7):** PR `#248` (`cad8557`) — `src/delegation-auto-dispatch.ts`, `gubern delegation dispatch` (Etapa 1), gancho opt-in no `RuntimeBackoffSupervisor` (Etapa 2, desligado por padrão), kill switch global, alerta `delegation_dispatch_blocked` em `status`/`alerts`, provado ponta-a-ponta exclusivamente com runtime FAKE.
- **Bloqueios explícitos registrados (`ADR-0053`):**
  - **ADR-0053 Fase 2** (assinatura Ed25519 do produtor e registro como relação de grant): aprovada pelo operador em 2026-12-17, porém **não iniciada** porque depende de `C8-25..C8-30` (Fases 0–1 da Trilha A, atualmente em `C8-06`) integradas na `main`.
  - **ADR-0053 Fase 3** (consumo remoto autenticado): **bloqueada por `GUB-013`** (gateway autenticado inexistente).
- **Documentação sincronizada e estabilização:** `docs/25-project-management.md`, `docs/11-initial-backlog.md`, `docs/adr/ADR-0053-bridge-producer-identity-clock.md` e este handoff; adicionalmente, guarda atômica `wx` (`.process.lock.steal`) em `src/control-plane-lock.ts` serializando o roubo de órfão entre contendentes concorrentes para eliminar a corrida POSIX no `rename` durante `confirmPublished` (identificada no CI Node 26).
- **Validações:** `npm run check`, `bash ./scripts/validate-blueprint.sh` e `git diff --check` verdes no worktree dedicado; todos os gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (`test/agent-handoff-rotation.test.ts` verde).
- **Coordenação:** após o merge desta frente, `.Codex/coord/claim-sprint.md` volta para `status: idle` com `claimed_paths: []`.

## Frente 182-AUTO — C8-28/C8-29/C8-30: ADR-0053 Fase 1 — `producer_id` declarado no bridge e na proveniência do ledger, distinguível de verificado (GUB-017, Camada 8 Bloco 8F) — 2026-12-18

- **Entrega (`src/producer-clock.ts`; `src/context-bridge.ts`; `src/event-ledger.ts`; `src/durable-connector-grants.ts` só no validador espelhado; `src/cli.ts`; três schemas JSON do bridge sincronizados; suíte nova `test/producer-identity.test.ts`, 7 testes; pins em `test/event-ledger.test.ts` e `test/operational-alerts.test.ts`; `docs/31`, `docs/32`, adendo em ADR-0019 e nota de implementação no ADR-0053):** `producer_id` opcional e aditivo (`/^[a-z0-9][a-z0-9-]{0,63}$/`, string exata) nos três pacotes v1 do bridge — presente projeta `producer_declared` com o id em `clock_evaluation` e no topo de `bridge capabilities|metrics|brief` (no brief, o texto nomeia capabilities e metrics separadamente); ausente projeta `producer_id: null` + `producer_unverified`, pacotes v1 intactos e byte-compatíveis. Valor presente fora do formato falha fechado com erro estável PT no parser e na projeção direta, nunca por coerção. No ledger (C8-29), `producer_id` é campo de proveniência independente do grupo `source_*` completo-ou-ausente: coberto pela hash, exigido na coincidência da idempotência (mesma chave com produtor diferente/sem produtor recusa) e validado no leitor estruturalmente — linha adulterada com hash refeito mas produtor inválido recusa pela forma; o validador espelhado do replay de grants duráveis aceita o campo novo com a mesma forma. `summarizeSourceFreshness` agrupa pelo par (produtor, fonte) e projeta `producer_id`/`producer_classification`; produtor forjado na superfície direta falha fechado. Nenhuma assinatura, registro ou verificação: `producer_verified` não é emitido por código algum (Fase 2 segue gate GUB-012/GUB-013; o pré-requisito técnico C8-25..C8-30 fica satisfeito com este merge). Regressão v1 pinada nos dois contratos (C8-30).
- **Validações:** suíte nova 7/7; focadas producer-clock+ledger+bridge+alerts 42/42; contract-conformance + durable grants + sync incremental + command-output 33/33; `npm run check` completo verde (exit 0, seriais 40/40); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de autorização muda — `producer_declared` é atribuição nomeada para diagnóstico (ADR-0053 §4), nunca permissão de consumo entre workspaces nem prova de autoria; sem rede, credencial, efeito externo ou escrita nova além do campo aditivo coberto pela hash quando o chamador o declara. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 na sessão supervisionada e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-31 — GUB-023 recorte local somente leitura: desenho curto (doc + ADR Aceito neste recorte) de KPIs derivados só do Event Ledger e registros locais, com fonte e timestamp em cada número.
## Frente 183-AUTO — C8-31..C8-37: GUB-023 recorte local somente leitura — briefing executivo com fonte e timestamp em cada número (GUB-017, Camada 8 Bloco 8G) — 2026-12-18

- **Entrega (`src/executive-briefing.ts` novo; `src/cli.ts` comando `briefing`; ADR-0055 Aceita só neste recorte; `docs/59`; ponteiros em `docs/03`, `docs/11` (linha GUB-023), `docs/25`, `docs/adr/README.md`, `README.md`; suítes novas `test/executive-briefing.test.ts` (5) e `test/executive-briefing-chaos.test.ts` (3); inventários de HELP/comandos atualizados em `test/help-all-commands-conformance.test.ts` (107 frases) e `test/command-output-conformance.test.ts`):** projeção pura `buildExecutiveBriefing` sobre ledger verificado + planos persistidos + alertas operacionais já compostos — KPIs de tarefas por status/workspace, resumo do ledger e frescor de fontes (par declarado × local do ADR-0053), cada seção com `source` e `as_of` e âncora `provenance.ledger_head_hash` determinística (maior `sequence`, desempate pelo hash). Alertas executivos são **derivados** da lista projetada por allowlist (contadores do relatório de entrada ignorados e pinados como forjáveis sem efeito) e validados contra o conjunto fechado de códigos na superfície direta. Filtros fail-closed: workspace por formato + registry, período `[since, until)` sobre `recorded_at`/`created_at` (`since == until` = janela vazia honesta, `since > until` recusa), `--stale-after` obrigatório 1..31536000 e tolerância de relógio só a explícita do avaliador. Vazio projeta `sem_observacoes` (observação mede as fontes de KPI; alertas são estado corrente e não são reescritos pelo período); fonte futura nomeia `future-dated` + desvio em segundos inteiros; payload/objetivo nunca projetam. O comando usa a assertiva somente leitura, não cria estado nem anexa evento; ledger corrompido falha fechado sem stdout e sem escrever (árvore byte-idêntica pinada). HELP ganha a frase `briefing`, Example executável e `--since`/`--until` documentados (documentadas == `ALLOWED_OPTIONS`). Metas/previsões/fontes externas/briefing agendado ficam fora do recorte, `PENDENTE DE APROVAÇÃO HUMANA`.
- **Validações:** suítes novas 8/8; vizinhas help-all (107 frases) + help-exit (Example executado) + contract + command-docs 25/25; command-output 8/8; `npm run check`: paralelos 2429/2429 verdes nas duas corridas, seriais 39/40 com a única falha no flake de probe B11 (`runtime-real-bridge`, sandbox sob carga) — verde isolado 11/11 nas duas verificações, padrão já documentado das Frentes 118/133; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 134-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhuma autorização muda — o briefing é diagnóstico somente leitura sobre registros locais já verificados do próprio projeto; filtro de workspace é leitura, nunca permissão de consumo entre workspaces, e `producer_*` segue classificação diagnóstica do ADR-0053. Sem rede, credencial, efeito externo, servidor ou escrita nova. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 na sessão supervisionada e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-38 — GUB-020 recorte local somente leitura: desenho curto (doc + ADR **Aceito** neste recorte) de projeção organizacional do ledger/frescor + relatório HTML estático local, SEM servidor e SEM porta.

## Frente 184-AUTO — C8-38..C8-43: GUB-020 recorte local somente leitura — Organization View com HTML estático sem servidor/porta (GUB-017, Camada 8 Bloco 8H) — 2026-12-18

- **Entrega (`src/organization-view.ts` novo; `src/cli.ts` comando `org-view`; ADR-0056 Aceita só neste recorte; `docs/60`; ponteiros em `docs/03` §4, `docs/11` (linha GUB-020), `docs/25`, `docs/adr/README.md`, `README.md`; suítes novas `test/organization-view.test.ts` (6) e `test/organization-view-chaos.test.ts` (3); inventários de HELP/comandos atualizados em `test/help-all-commands-conformance.test.ts` (108 frases), `test/command-output-conformance.test.ts` e `test/help-exit-conformance.test.ts` via Example executável):** projeção pura `buildOrganizationView` sobre registry ∪ observados → projeto local invocado (`local-invoked`, fonte `invoked-project`) → tarefas/agentes → frescor do ADR-0053, cada nó com `source`/`as_of` e âncora `provenance.ledger_head_hash`; workspace só observado é nomeado (`origin: observed`, `enabled: null`), fontes sem workspace ficam em `unscoped_freshness`; vazio projeta `sem_observacoes` com nós do registry zerados, futuro nomeia o desvio em segundos inteiros, e objetivo/persona/payload nunca são projetados. O renderer `renderOrganizationViewHtml` gera HTML estático autocontido (nenhum `<script>`, URL externa ou recurso referenciado; todo texto escapado) com drill-down por âncoras (índice → workspace → projeto → tarefas/agentes/frescor, volta ao topo/workspace). `gubern org-view --stale-after <s> [--workspace <id>] [--clock-tolerance-seconds <n>] [--output json]` é somente leitura sem criar estado; `--output html` exige `--output-file <path>` dentro da raiz real do projeto (pai existente, destino ausente ou arquivo regular não-symlink — fora/traversal/symlink recusam fechado antes da projeção, sem escrever nada). Ledger corrompido falha fechado sem stdout e sem gravar o HTML (árvore byte-idêntica pinada). HELP ganha a frase `org-view` (108), Example executável e `--output-file` documentado (documentadas == `ALLOWED_OPTIONS`). UI servida, tempo real por rede e drill-down multi-projeto/remoto ficam fora do recorte, `PENDENTE DE APROVAÇÃO HUMANA`.
- **Validações:** suítes novas 9/9; conformidades help-all (108 frases) + help-exit (Example executado) + command-output + command-docs + contract + briefing 46/46 com as novas; `npm run check` completo exit 0 (paralelos + seriais 40/40, sem falhas); `bash ./scripts/validate-blueprint.sh` verde (`GUBERN documentation structure OK`); `git diff --check` limpo. Rotação mínima verbatim da Frente 135-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhuma autorização muda — a projeção é diagnóstico somente leitura sobre registros locais já verificados do próprio projeto; filtro de workspace é leitura, nunca permissão de consumo entre workspaces, e `producer_*` segue classificação diagnóstica do ADR-0053. Sem rede, credencial, efeito externo ou servidor/porta; a única escrita é o arquivo HTML explicitamente pedido dentro do projeto. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 na sessão supervisionada e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-44 — `docs/25` e `docs/11`: status real de GUB-005/012/016/019/020/023 após a Camada 8; em seguida C8-45 (rotação do handoff se > 300 KB — hoje não dispara) e C8-INV (inventários AUTO nº 2, 3 e 4 em `.Codex/coord/fila-auto.md`).

## Frente 185-AUTO — C8-44/C8-45: status real de GUB-005/012/016/019/020/023 em `docs/25` e `docs/11` após a Camada 8 (só documentação, GUB-017, Camada 8 Bloco 8I) — 2026-12-18

- **Verificação primeiro:** as linhas de GUB-012 (rotação ADR-0050 + ADR-0051/0054), GUB-016 (lock ADR-0052, Frentes 175) e GUB-019 (auto-dispatch ADR-0048, Frente 179) em `docs/25` e `docs/11` já estavam sincronizadas pela Frente 180/PR #250; GUB-020/GUB-023 já estavam corretos nas linhas de `docs/11` e nos bullets de `docs/25` pelas Frentes 183–184 (PRs `#253`/`#254`); as linhas de GUB-005 já diziam parcial local com distribuído/reconnect/`v2` pendentes, sem alegação desatualizada. Nada disso foi refeito.
- **Entrega (somente `docs/25-project-management.md` e `docs/11-initial-backlog.md`):** (1) a nota da Fase 2 do ADR-0053 estava desatualizada nos dois docs ("bloqueada por pré-requisito aguardando `C8-25..C8-30` na `main`") — corrigida: pré-requisito satisfeito com PRs `#251`/`#252`; a implementação segue `PENDENTE DE APROVAÇÃO HUMANA` sob `GUB-012`/`GUB-013` e a Fase 3 permanece bloqueada por `GUB-013`; (2) a intro da Camada 8 em `docs/25` foi posta no passado, registrando a integração do ADR-0049 (C8-01 a C8-06) e dos recortes `GUB-023`/`GUB-020` com seus PRs; (3) linhas de tabela para `GUB-020` e `GUB-023` acrescentadas em `docs/25` (antes só bullets narrativos), espelhando o estado e a evidência de `docs/11`. Nenhum `src/`/`test/` tocado.
- **C8-45 verificado:** `docs/34` estava em 258.009 bytes antes desta entrada (< 300 KB e abaixo do teto de rotação de 262.144 bytes) — a rotação integral não dispara; nenhuma rotação nesta frente além da conferência de tamanho após o registro.
- **Validações:** `npm run check` completo verde (exit 0; 2438 paralelos + 40 seriais, 0 falhas); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — sincronização somente documental de status; nenhum comportamento, autorização ou contrato muda. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 e das Fases 2–3 fora desta sprint).
- **Próxima frente exata desta fila:** C8-INV nº 2 — inventário AUTO em `.Codex/coord/fila-auto.md` (fontes: menor cobertura de `src/` incluindo os módulos novos da Camada 8, flakes, resíduos honestos novos e promessas não gated; um item por iteração; inventário com menos de 3 itens com evidência encerra a reposição).
## Frente 186-AUTO — C8-INV nº 2: inventário AUTO com evidência, 9 itens novos (AUTO-05..AUTO-13); cobertura de `src/` re-medida incluindo os módulos da Camada 8 (GUB-017, Camada 8 Bloco 8I) — 2026-12-18

- **Verificação primeiro:** Camadas 3–8 integradas na `main` até `fd70013` (#255, C8-44/C8-45); `fila-auto.md` tinha AUTO-01..AUTO-04 marcados `[x]` com PRs #234–#237 e nenhuma frente da fila C8 pendente além do C8-INV. Nenhum item abaixo toca módulo sob gate fora da régua somente-testes/desenho.
- **Método/evidência:** rodada completa com `node --experimental-test-coverage --test` nas duas fases de `scripts/run-tests.mjs` (161 arquivos em paralelo + 3 seriais; exit 0 nas duas; método e ressalvas de denominador idênticos aos da Frente 166-AUTO/C7-29; agregado paralelo 94,05% de linhas). Menores uniões: `control-plane-lock.ts` 79,77% (125/~618 não-cobertas), `delegation-auto-dispatch.ts` 86,80% (96/~727), `execution-report.ts` 91,10% (46/~517), `workspace-discovery.ts` 91,27% (37/~424), `local-record-transaction.ts` 92,46% (54/~716), `task-transition-transaction.ts` 93,20% (35/~515); módulos novos `producer-clock.ts` 100% e `executive-briefing.ts` 99,63% não geram item. Resíduos: locks `wx`→`writeFile` em `worktree-manager.ts:486`, `runtime-backoff-supervisor.ts:624`, `sandbox-runner.ts:868` (Frente 154-AUTO) e branch órfã no rollback do worktree-manager (Frente 173-AUTO, `docs/34:2352`). Flakes: R5/R3 no Node 26 do run 50228547746 (#255) e B11 na Frente 183-AUTO, ambos verdes isolados/rerun.
- **Entrega:** inventário nº 2 em `.Codex/coord/fila-auto.md` (arquivo local ignorado pelo git, como no inventário nº 1) com 9 itens no formato da fila — AUTO-05 locks `wx` dos três escritores restantes; AUTO-06 branch órfã no rollback; AUTO-07 caça aos flakes R5/R3+B11 sob carga sem afrouxar; AUTO-08 `control-plane-lock.ts` somente testes; AUTO-09 `delegation-auto-dispatch.ts` somente testes; AUTO-10 `local-record-transaction.ts`; AUTO-11 `task-transition-transaction.ts`; AUTO-12 `execution-report.ts` verificação-primeiro; AUTO-13 `workspace-discovery.ts` verificação-primeiro. Um item por iteração, marcado `[x]` com a PR; inventário com menos de 3 itens com evidência encerraria a reposição — este tem 9. Nenhum `src/`/`test/` tocado.
- **Validações:** rodada de cobertura verde (exit 0 nas duas fases); `npm run check` completo, `bash ./scripts/validate-blueprint.sh` e `git diff --check` na árvore desta frente. Rotação mínima verbatim da Frente 136-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente medição, inventário e registro; nenhum comportamento, autorização ou contrato muda. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-05 — fechar a janela `wx`→`writeFile` nos locks de `src/worktree-manager.ts`, `src/runtime-backoff-supervisor.ts` e `src/sandbox-runner.ts` (publicar via `link(tmp,payload)`; roubar vazio estável após grace com reconferência, espelhando AUTO-01), com suíte direta nova provando crash-na-janela nas três escritoras.

## Frente 187-AUTO — AUTO-05: janela `wx`→`writeFile` fechada nos três locks restantes (worktree-manager, supervisor, runner) via publicação por `link` + roubo de vazio estável (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** os três alvos seguiam `open(lockPath,'wx')` vazio + `writeFile({pid,...})` depois (`acquireWorktreeRemovalLock`, `acquireSupervisorLifeLock`, `acquireRunnerLock`), e o padrão AUTO-01/C7-17 já estava íntegro em `src/event-ledger.ts`/`src/task-scheduler.ts`. Claims idle relidos antes de editar/push/merge; nenhum `claimed_path` da Trilha B tocado.
- **Entrega (`src/sandbox-runner.ts`, `src/runtime-backoff-supervisor.ts`, `src/worktree-manager.ts`; suíte nova `test/lock-wx-window.test.ts` com 11 testes; pin migrado em `test/runtime-recovery.test.ts`):** mesmo protocolo do AUTO-01 nos três módulos — o payload completo é gravado num temporário `<lock>.tmp.<uuid>` (0600, com o `sync` de antes) e publicado via `link` (atômico, `EEXIST` se já existe), de modo que o lock nunca nasce vazio; em contenção, um lock vazio com identidade estável (dev:ino:size:mtimeMs; arquivo regular, não-symlink, nlink 1, sem bits de grupo/outros) é roubado após grace de 250 ms + reconferência de 30 ms por rename verificado e a aquisição retenta (teto de 4 tentativas nos locks single-shot; o supervisor mantém o teto existente de 3 e a classificação dono vivo/morto comprovado via ESRCH). Seguem fail-closed sem mutação e com as mensagens estáveis atuais: lock não-vazio (vivo ou malformado), vazio instável/permissivo/symlink e qualquer erro não-`EEXIST` mapeado como antes. A liberação dos locks de runner/worktree passou a conferir dev/ino antes de remover (nunca apaga lock substituído); a do supervisor mantém a releitura com pid conferido. Payloads byte-idênticos aos anteriores; nenhum byte muda no caminho feliz além da publicação atômica. A suíte nova prova a recuperação do vazio estável, a corrida entre dois contendentes com exatamente um vencedor e os pins fail-closed nos três módulos, incluindo a remoção real de worktree gerenciado com lock vazio residual.
- **Migração de pin honesta:** o teste N8(a) de `test/runtime-recovery.test.ts` semeava um lock de runner vazio esperando bloqueio eterno do retry — exatamente o defeito que o AUTO-05 fecha; migrado para o payload fiel do escritor `acquireRunnerLock` (mesma migração feita no AUTO-01 em `makeStartingV2`), preservando o contrato ainda válido de que um lock residual de escritor vivo bloqueia o retry sem remoção nem escrita.
- **Validações:** suíte nova 11/11 (caminhos de recuperação vermelhos pré-fix); vizinhos dos três módulos 344/344; `npm run check` — 1ª corrida 2448/2449 com a única falha no pin N8 migrado acima, reexecução final exit 0 (2449 paralelos + 40 seriais, 0 falhas, 0 skips); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 137-AUTO ao archive (teto de 256 KiB; total dos dois arquivos inalterado).
- **Impacto de segurança/autorização e multi-workspace:** nenhuma autorização muda — os três locks seguem fail-closed e a única mudança é deixar de prender para sempre um resíduo comprovadamente estável de escritor morto, sem jamais roubar lock ocupado, instável, permissivo ou symlink e sem efeito entre workspaces (cada lock é sempre o do próprio estado/tarefa). Sem rede, credencial real, provider ou efeito externo. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 e das Fases 2–3 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-06 — `src/worktree-manager.ts`: no rollback por falha ao registrar metadados, apagar também a branch `gubern/...` criada pelo `git worktree add -b` desta chamada (evidência/id na fila `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 188-AUTO — AUTO-06: rollback da criação de worktree apaga também a branch criada nesta chamada (GUB-017, C8-INV nº 2) — 2026-12-18

- **Entrega (`src/worktree-manager.ts`; teste novo em `test/worktree-manager-chaos.test.ts`):** resíduo honesto da Frente 173-AUTO/AUTO-04 fechado. Nos dois rollbacks de `createManagedWorktree` (worktree resolveu para fora do estado; falha ao registrar metadados), o helper local `rollbackCreatedWorktree` agora remove o worktree **e apaga a branch `gubern/<workspace>/<task>` criada pelo `git worktree add -b` desta chamada** — mas somente quando `refs/heads/<branch>` ainda aponta exatamente para o `baseCommit` desta chamada (o pré-check provou que a branch não existia antes). Branch divergente ou ilegível é **retida** com nota honesta acrescentada à mensagem de erro estável vigente ("A branch gerenciada foi retida porque não aponta mais para o commit base."), sem apagar trabalho alheio e sem mudar o prefixo das mensagens atuais. Resultado: o retry após falha de metadados converge em vez de recusar para sempre pela branch pré-existente órfã. A remoção normal (`removeManagedWorktree`) segue inalterada — ela não apaga branch, que é o comportamento esperado para trabalho já registrado.
- **Validações:** teste novo vermelho pré-fix (branch sobrevivia ao rollback) e verde pós-fix, incluindo retry convergindo após liberar o tmp bloqueado; suíte do módulo 21/21; vizinhos (worktree-manager, metadata-chaos, lock-wx-window) 75/75; `npm run check` completo verde; `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de autorização muda; a branch apagada é exclusivamente a criada e ainda não divergida por esta chamada (conferência por ponteiro exato antes do `branch -D`, tolerante a falha do Git como os demais rollbacks), sem rede, credencial real, provider ou efeito externo além do repositório local do próprio workspace. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 e das Fases 2–3 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-07 — caçar os flakes sob carga R5/R3 (`test/runtime-restart.test.ts`) + B11 (`test/runtime-real-bridge.test.ts`) sem afrouxar asserção nem timeout (evidência/id na fila `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 189-AUTO — AUTO-07: flakes R5/R3 e B11 sob carga eliminados na causa, sem afrouxar asserção nem timeout (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** o R5/R3 histórico (lock vazio do ledger) já estava fechado duas vezes (Frente 98/C3-1 e AUTO-01); restava a janela do próprio teste em `test/runtime-restart.test.ts`: entre a sessão aparecer e o SIGKILL do grupo, o controlador podia avançar até o spawn, e o worker fake nasce `detached` — sobrevivia ao kill do grupo e escrevia `host-started`/`effects.ndjson` depois da morte do controlador, furando as asserções "sem efeito" e "`starting`" sob carga. No B11, `probeSandboxTools` lia a contagem de baseline do `/proc` fora do `try`: qualquer falha nessa leitura escapava como erro em vez de `available:false`, e a segunda sondagem do adapter no `start()` derrubava o teste que a primeira sondagem tinha liberado (o título do B11 contrata "skip honesto do probe").
- **Entrega (`test/fixtures/runtime-cli-process.ts`; `test/runtime-restart.test.ts`; `src/sandbox-runner.ts`; `test/runtime-real-bridge.test.ts`):** gate opt-in no host fake (`GUBERN_RUNTIME_RESTART_SPAWN_GATE=1` bloqueia `execute()` antes do spawn até existir `<worktree>/spawn-gate` ou o sinal abortar; sem a variável, nenhum byte muda nos demais testes do fixture) e o R5/R3 passa a segurá-lo com uma janela de observação de 1,2 s assertindo que nenhum efeito aparece antes do kill — "após a sessão, antes do efeito" vira garantia do harness, não corrida de relógio; todas as asserções originais intactas. No probe, a contagem de baseline agora é envolvida: falhou, o probe relata indisponibilidade honesta (fail-closed como antes em todos os chamadores); `getCurrentRealUidProcessCount` direto mantém o erro estável PT pinado. No B11, o adapter recebe probe injetado que embrulha a sondagem real e converte a recusa da segunda sondagem no skip honesto contratado; host, limites e asserções de sucesso inalterados.
- **Validações:** R5/R3 vermelho pré-fix de forma determinística (efeito apareceu na janela do gate com o fixture antigo) e verde pós-fix; arquivo `runtime-restart` 5/5; `runtime-real-bridge` 11/11 em repetição (uma corrida intermediária registrou o skip honesto em uma das sondagens, verde nas isoladas seguintes 3/3); sob carga (8 hogs de CPU + 4 cópias paralelas do restart e 2 do bridge) tudo verde; vizinhos `sandbox-runner`+`runtime-adapter` 31/31; `npm run check` completo verde (2450 paralelos + 40 seriais, 0 falhas, 0 skips); blueprint verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum caminho de autorização muda — o probe segue fail-closed (indisponível recusa em todo chamador, nunca executa), o gate existe só no fixture de teste local e nenhum limite de produção (`--nproc`, timeouts, margens) foi alterado. Sem rede, credencial real, provider ou efeito externo. Resíduo honesto: S12/E12 repetem o padrão de sonda dupla (suas falhas de segunda sondagem seguem teste vermelho, não skip) — fora do escopo nomeado do AUTO-07, para inventário futuro. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação dos ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-08 — `src/control-plane-lock.ts` somente testes (79,77% na medição da Frente 186-AUTO; módulo sob gate GUB-016, régua verificação-primeiro).

## Frente 190-AUTO — AUTO-08: ramos não cobertos de `control-plane-lock.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 5 suítes do módulo (`control-plane-lock/-chaos/-leases/-events/-frames`, 49 testes verdes): `src/control-plane-lock.ts` em 81,07% de linhas no JS compilado (faixa da Frente 186-AUTO: 79,77% na união da suíte completa). Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; módulo sob gate GUB-016/ADR-0052 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/control-plane-lock-cov.test.ts`, 19 testes):** diretório de estado inexistente/arquivo/tipo inválido/vazio (três mensagens estáveis de `invalid_state_directory`); opções temporais inválidas do construtor recusadas antes de qualquer efeito; getters `null` em instância não adquirida e `lock_not_held` de `assertHeld`/`assertHeldFor` (instância fresca, diretório irresolúvel, posse removida externamente, disco ilegível 000 no diretório e no arquivo); `cpDir` somente leitura recusando a preparação do temporário e a criação do diretório (`lock_io_error` estável, sem resíduo); lock vazio removido durante a graça e durante a reconferência devolvendo `lock_held` sem publicar nada; lock vazio alterado na reconferência falhando `lock_tampered` sem mutação; órfão substituído na reconferência e dono que "ressuscita" na reconferência (probe injetado) nunca roubados; guarda de roubo com PID morto limpa e permite o roubo, com PID vivo ou ilegível (diretório no lugar) recusa sem mutação; `release()` sob `cpDir` somente leitura resolvendo em silêncio sem apagar posse alheia; `openControlPlaneCore` liberando o lock quando a abertura seguinte (leases) falha. Cobertura do módulo nas 6 suítes: 81,07% → 88,51% de linhas.
- **Resíduo honesto (não pinado de propósito):** restam faixas que só executam com injeção de falha entre duas operações do sistema de arquivos e não têm gancho determinístico — `lstat` pós-`realpath` (97-98), `lstat` do `cpDir` pós-`mkdir` (121-122), estatísticas divergentes na inspeção (158-159/167-168), confirmação de publicação (346-350/362-368/371-380), erro não-`EEXIST` no `link` de publicação (390-391), lock que some entre o `link` e a inspeção (423-433) e o miolo do rename verificado sob corrida (535-580). Piná-las por loop de relógio seria flake (lição do AUTO-07); ficam para uma frente com gancho de falha injetável, se um dia ela existir.
- **Validações:** suíte nova 19/19 (repetições sob carga de CPU verdes após alargar as margens dos pins temporais — um flake em corrida inicial foi corrigido por margem maior, nunca por afrouxar asserção); vizinhas `control-plane-lock`+`-chaos` verdes; `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 139-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o módulo do lock; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (sem roubo de PID vivo, sem publicação parcial, sem apagar posse alheia). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016 Fatia 2b/3 rede/HTTP, GUB-005 distribuído, promoção do `v2`, implementação da Fase 2 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-09 — `src/delegation-auto-dispatch.ts` somente testes (86,80% na medição da Frente 186-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 191-AUTO — AUTO-09: ramos não cobertos de `delegation-auto-dispatch.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição com as suítes existentes do módulo (`delegation-auto-dispatch` + `help-all-commands-conformance`, 11 testes verdes) confirmou os 86,80% de linhas da Frente 186-AUTO, com as 31 faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo sob gate ADR-0048/GUB-012-013 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/delegation-auto-dispatch-cov.test.ts`, 12 testes):** política pura (kill switch por config e por ambiente vence workspace habilitado; `invalid_policy` para limites 0/11/1.5/NaN nos dois tetos; defaults 2/2); guardas do operador (dono inválido — vazio/caixa/espaço/65 chars/não-string — com erro estável PT antes de qualquer efeito, `task_not_found` com e sem filtro de workspace, `not_delegated_child` por `requested_by` adulterado, `status_not_queued` com evento de recusa auditável, `workspace_mismatch` pelo workspace do plano); tetos rechecados no despacho (`ceiling_risk_exceeded` L2×destinatário L1 e pela mãe rebaixada para L1 após delegação L2 legítima, `ceiling_currency_mismatch`, `ceiling_cost_exceeded`, `ceiling_runtime_exceeded`); `authority_domain_mismatch` por destinatário registrado legitimamente com outro patrocinador; replay anti-forja do livro (`batch_index` 0 e `currency` ausente → `malformed`, proposta de outra filha → `proposal_not_applied`, despacho válido achado por `getByDispatchId` com stage/ator/lote conferidos); filha criada direto pelo `DelegationBook` sem proposta → `proposal_not_applied` sem nomear proposta; proposta forjada com `digest` vazio → `proposal_not_applied` nomeando a proposta; integridade estrutural do texto (arquivo 0644, ausente, diretório no lugar e oversized → `proposal_text_tampered` nas quatro filhas); sessão prévia `succeeded` sem reivindicação → replay sem executar; reivindicação já presente com mesmo conteúdo (`duplicate:true`, ator forjado rejeitado no replay) e com conteúdo divergente (erro de idempotência) → replay sem executar nos dois casos; falha não-idempotente no append da reivindicação (diretório de eventos somente leitura via gancho determinístico do quota gate) sobe como erro sem executar nem reivindicar; ledger truncado na cauda → `sync()` do livro diverge com erro estável. Cobertura do módulo nas 3 suítes: 86,80% → 98,62% de linhas.
- **Resíduo honesto (não pinado de propósito):** restam 5 faixas sem caminho determinístico lícito — divergência `lstat`→`stat` na inspeção do texto (296-297, corrida entre duas leituras sem gancho), `delegator_not_found` (648-649; o livro só aceita delegação cujo delegante está ativo no mesmo replay do ledger, logo a entrada sempre existe para o dispatcher), `ceiling_risk_invalid` (664-665; o parser do plano e `validateAgentProfile` já recusam risco fora de L0–L4 a montante das duas entradas do `try`), `ceiling_fanout_exceeded` (678-679; o livro capa filhas em 10 e a guarda é `> 10`) e `ceiling_parent_budget_exceeded` (682-683; a aceitação no livro garante soma das filhas ≤ `parent_max_cost` registrado). Piná-las exigiria afrouxar invariante de outro módulo ou loop de corrida — flake (lição do AUTO-07); ficam registradas como defesas em profundidade já cobertas pelas invariantes a montante.
- **Validações:** suíte nova 12/12 (com repetição verde); cobertura re-medida 98,62% (23 testes nas 3 suítes, 0 falhas); vizinhas `delegation-auto-dispatch` + `delegation-assignment-chaos` + `agent-delegation` 17/17; `npm run check` completo verde (2481 paralelos + 40 seriais, exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 140-AUTO e 141-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o módulo de despacho; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (forjas rejeitadas no replay com razões estáveis, tetos e autoridade rechecados no instante do despacho, idempotência sem reexecução). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-10 — `src/local-record-transaction.ts` (92,46% na medição da Frente 186-AUTO; núcleo do ADR-0049, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 192-AUTO — AUTO-10: ramos não cobertos de `local-record-transaction.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 6 suítes do módulo (`local-record-transaction`, `transaction-chaos`, `transaction-journal-quarantine`, `transaction-retention`, `task-transition-transaction`, `task-transition-recovery`; 65 testes verdes) confirmou os 92,46% de linhas da Frente 186-AUTO, com as 20 faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; o módulo é o núcleo do ADR-0049 (Aceito e implementado nas Frentes 176–180-AUTO, sem gate) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/local-record-transaction-cov.test.ts`, 13 testes):** `hashTaskPlanContent` recusa protótipo não-plano (Date, instância de classe, `Object.create({...})`), chave simbólica própria (no topo e aninhada) e `toJSON` não-enumerável que lança — todos com o erro estável PT sem vazar a mensagem do getter — e aceita objeto de protótipo nulo com o mesmo hash do plano equivalente; acima do teto de 1 MiB recusa com a mensagem própria de limite. `listTaskTransitionIntents` devolve as válidas em ordem de nome ignorando resíduo `.tmp` e arquivo já quarentenado; erros do SO da listagem (`lstat` EACCES com o estado 000; `readdir` EACCES com o diretório 000) viram o embrulho estável sem caminho nem código. `quarantineCorruptTaskTransitionIntent` recusa nome hostil/impossível (vazio, `.`/`..`, traversal, separadores, sem extensão, NUL, >128, não-string) com `campo arquivo` antes de tocar o disco; nome já quarentenado mas ausente devolve ENOENT estável sem criar o diretório; fonte ausente com alvo presente devolve o alvo com bytes intactos e sem alvo é não-encontrada; EACCES ao verificar a quarentena e ao ler a fonte, e o `link` sob diretório 0500, viram os embrulhos estáveis próprios com a fonte preservada. `rewriteIntentState` recusa intenção não preparada por verbo (confirmação/aborto/quarentena) preservando os bytes, e falha de IO ao reescrever sob diretório 0500 embrulha com a mensagem do verbo sem deixar `.tmp` nem mudar o journal. `removeTaskTransitionIntentIfUnchanged` de journal ausente devolve `true` sem criar estado e o `rm` sob diretório 0500 falha embrulhado preservando o arquivo. Cobertura do módulo nas 7 suítes: 92,46% → 99,16% de linhas.
- **Resíduo honesto (não pinado de propósito):** restam somente as três guardas de corrida da leitura estrita em `readIntentFile` — divergência do `stat` pós-`open` (JS 306-307), `bytesRead` acima do teto (311-312) e divergência do `stat` pós-leitura (316-317). Todas exigem mutação do arquivo entre duas operações sem gancho determinístico de injeção; piná-las por loop de escrita concorrente seria flake (lição do AUTO-07). São defesas em profundidade sobre leituras já validadas por `lstat` (modo/nlink/tamanho) antes da abertura.
- **Validações:** suíte nova 13/13 (três repetições verdes); vizinhas 78/78 nas 7 suítes do módulo; `npm run check` completo verde na reexecução (2494 paralelos + 40 seriais, exit 0; a 1ª corrida teve 39/40 seriais só no S12 de `runtime-backoff-supervisor` — flake de probe sob carga já documentado no AUTO-07, módulo intocado pelo diff, verde isolado 14/14); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 142-AUTO ao archive (teto de 256 KiB; docs/34 em 260588 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o journal de transações; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho/código do SO, quarentena sem sobrescrita, remoção só do esperado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-11 — `src/task-transition-transaction.ts` (93,20% na medição da Frente 186-AUTO; núcleo do ADR-0049, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 193-AUTO — AUTO-11: ramos não cobertos de `task-transition-transaction.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 7 suítes do módulo (`task-transition-transaction`, `task-transition-recovery`, `transaction-chaos`, `transaction-journal-quarantine`, `transaction-retention`, `local-record-transaction` + `-cov`; 78 testes verdes) confirmou os 93,20% de linhas da Frente 186-AUTO, com as 11 faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint-auto` relidos idle antes de editar/push/merge; o módulo é o par plano+ledger do ADR-0049 (Aceito e implementado nas Frentes 176–180-AUTO, sem gate) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/task-transition-transaction-cov.test.ts`, 11 testes):** re-derivação impossível (`queued→ready` fora das transições permitidas do envelope) quarenta mesmo com plano==before e evento coerente; plano ausente na reconciliação quarenta sem inventar efeito; plano gigante em JSON compacto (cabe no teto de leitura de 1 MiB, estoura o teto da serialização canônica do hash) quarenta na reconciliação e retém na poda como `resources_do_not_match`, bytes intactos nos dois casos; plano==`after_hash` com metadado divergente da intenção (`updated_at` ≠ `at`) quarenta sem commitar. As janelas "sob os locks" foram pinadas com sincronia real, sem loop de corrida: o teste detém o lock da tarefa, dispara a escritora e espera a contenção observável (atime do lock e/ou `<lock>.tmp.<uuid>` de cada retry da sonda) antes de mutar o estado e só então solta o lock — corrompido surgido sob os locks é quarentenado com bytes preservados antes da recusa, plano intacto; pendência `prepared` surgida sob os locks reconcilia por roll-forward e a transição pedida vira replay idempotente sem journal novo; pendência que quarentena sob os locks recusa a transição com o erro estável de quarentena, sem sobrepor intenção nem tocar o terceiro estado do plano. Na poda, ledger ilegível retém como `resources_do_not_match` com journal e plano byte-idênticos; journal que volta a `prepared` entre a inspeção e a poda sob o lock é retido como `not_completed` e o que diverge do snapshot (`committed→aborted`) como `resources_do_not_match`, sem auditoria inventada. Cobertura do módulo nas 8 suítes: 93,20% → 99,61% de linhas.
- **Resíduo honesto (não pinado de propósito):** resta somente o JS 330-331 — após o efeito 1, o plano relido diverge do `after_hash` registrado. Entre `saveExistingTaskPlan` e o `getTaskPlan` de conferência não há ponto de sincronia (microsegundos sob os dois locks, sem gancho de injeção); mutar o plano nessa janela exigiria loop de escrita concorrente — flake (lição do AUTO-07). É defesa em profundidade sobre uma escrita que acabou de acontecer com o conteúdo conferido contra o hash da intenção.
- **Validações:** suíte nova 11/11 em sete execuções (incluindo quatro cópias paralelas sob carga, todas verdes); vizinhas 89/89 nas 8 suítes do módulo; cobertura re-medida 99,61% (89 testes); `npm run check` completo verde (exit 0; serial 40/40 na cauda); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 143-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o protocolo transacional; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (quarentena sem aplicar nem desfazer, reconciliação só com hashes conferidos, poda só com os dois recursos conferindo). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-12 — `src/execution-report.ts` (91,10% na medição da Frente 186-AUTO; re-sonda dos ramos não cobertos após o hardening da C7-05, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 194-AUTO — AUTO-12: ramos não cobertos de `execution-report.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 8 suítes exercitantes do módulo (`execution-report-chaos`, `execution-report-direct-chaos`, `gate-review-chaos`, `integration-evaluation`, `review-integration-chaos`, `cli`, `command-output-conformance`, `cli-raw-error-sweep`; 242 testes verdes) mediu `src/execution-report.ts` em 90,72% de linhas no JS compilado (faixa 91,10% da união da suíte completa na Frente 186-AUTO), com 23 faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint` relidos idle antes de editar/push/merge; módulo local sem gate (relatórios de worktree) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente, com uma exceção honesta de desenho registrada abaixo: dois ramos provaram-se inalcançáveis pela superfície pública).
- **Entrega (suíte nova `test/execution-report-cov.test.ts`, 12 testes):** `collectExecutionReport` direto sobre repositório git local real em diretório temporário — arquivo rastreado apagado do worktree inventariado como `deleted` com hash nulo; arquivo esparso acima de 64 MiB recusado pelo limite de tamanho antes de ser lido; arquivo alterado modo 000 recusado com erro estável PT de leitura sem vazar caminho; `worktree_path` como arquivo, symlink para o repo e caminho atrás de pai symlink recusados como "diretório real" exigido. `saveExecutionReport`: diretório `reports` permissivo (0755), symlink e arquivo comum recusados fechados sem escrever nada; diretório sem escrita (0500) falha com a mensagem estável própria e não deixa `.tmp` nem alvo. `readExecutionReport`: diretório `reports` permissivo ou symlink recusado antes de tocar o relatório; arquivo afrouxado para 0644 recusado como inválido por permissões amplas com bytes intactos; arquivo modo 000 que passa pela guarda de modo e falha estável no `open`; caminho através de subdiretório 000 falha estável no `lstat` sem vazar caminho; conteúdo renomeado para o nome de outro `report_id` recusado pela vinculação id×arquivo (e o caminho original segue ENOENT, sem mutação dos bytes renomeados).
- **Sonda honesta que mudou o desenho (não pinada como sucesso):** os ramos de caminho inválido em `parsePorcelain` (JS 84-85) e `parseDiffNames` (JS 99-100) provaram-se **inalcançáveis** através de `collectExecutionReport`: os dois gatilhos (caminho > 4096 bytes e nome com U+FFFD pós-decodificação) são pré-emptados por `assertRunnerWorkspaceSafe`, que roda antes de qualquer chamada git — para nomes inválidos, o `lstat` do nome decodificado falha; para árvores profundas, a varredura por caminhos absolutos morre em `ENAMETOOLONG` (PATH_MAX) antes do git. O pin correspondente registra o comportamento real da superfície (recusa estável na inspeção de segurança, antes do git, com nome de byte 0xFF criado/removido por subprocesso com caminhos Buffer). Os parsers seguem como defesa em profundidade.
- **Resíduo honesto (não pinado de propósito):** além dos JS 84-85/99-100 acima, restam o guarda lexical de saída do worktree em `describePath` (189-190, inalcançável após `validateRelativePath` + raiz realpath), os dois guardas de "arquivo mudou durante a leitura" de `describePath` (215-216, 223-224, corrida sem gancho), o `catch` do `realpath(gitRoot)` (284-285) e o regex de `HEAD` inválido (290-291) — ambos exigiriam um `git` falso, impossível sem escrever em `/usr/bin` porque `safeGitEnvironment` fixa o PATH; o `catch` do `realpath(path)` no leitor (413-414, corrida entre `lstat` e `realpath`); o "relatório mudou durante a leitura" (430-431, corrida); e o `catch` pós-`open` do leitor (435-436, sem injeção de falha). Cobertura do módulo nas suítes exercitantes: 90,72% → 96,13% de linhas (254 testes, 0 falhas).
- **Validações:** suíte nova 12/12 em quatro execuções (incluindo três repetições); vizinhas do módulo 140/140; `npm run check` completo verde (2517 paralelos + 39/40 seriais, 1 skip honesto de probe, exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 144-AUTO e 145-AUTO ao archive (teto de 256 KiB; docs/34 em 258830 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o relatório de execução; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (recusas estáveis PT sem caminho/código do SO, nenhuma escrita parcial, remoção só do esperado). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-13 — `src/workspace-discovery.ts` (91,27% na medição da Frente 186-AUTO; re-sonda após C7-02/C7-18, régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 2).

## Frente 195-AUTO — AUTO-13: ramos não cobertos de `workspace-discovery.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 2) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 5 suítes exercitantes do módulo (`workspace-discovery-chaos`, `plan-decompose-workspace-chaos`, `worktree-manager-chaos`, `cli`, `command-output-conformance`; 163 testes verdes) mediu `src/workspace-discovery.ts` em 91,98% de linhas no JS compilado (faixa 91,27% da união da suíte completa na Frente 186-AUTO), com 11 faixas não cobertas mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo local sem gate (descoberta de workspace) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/workspace-discovery-cov.test.ts`, 4 testes):** categoria `reference` (ramo final de `categoryFor`) para `notes.txt` e `guides/deep/page.md` casados por padrões exato e `guides/**`; raiz com modo 000 — o `readdir` da raiz falha com `A raiz configurada do workspace não pôde ser lida.` estável PT, sem caminho nem código do SO (permissão restaurada no `finally`); diretório pai `inner/` com modo 0400 (legível, sem execução) — o `lstat` do filho no recheck do `walk` falha fechado, `truncated=true`, `AGENTS.md` inventariado e `inner/deep/note.md` ausente sem lançar exceção (permissão restaurada); teto `MAX_CONTEXT_FILES` — 405 arquivos sob `docs/**` viram exatamente 400 inventariados (`f000`–`f399`), `candidate_files` 401, `truncated=true`, `directories_scanned` 2. Cobertura do módulo nas suítes exercitantes: 91,98% → 93,40% de linhas (167 testes, 0 falhas).
- **Resíduo honesto (não pinado de propósito):** restam somente guardas de corrida entre enumeração e recheck, sem gancho de sincronia observável — diretório trocado por symlink/não-diretório ou para fora da raiz entre a enumeração e o `lstat`/`realpath` do `walk` (JS 230-232, 235-237), arquivo trocado por symlink/não-arquivo/fora da raiz entre a enumeração e o `lstat`/`realpath` (300-302, 304-307, 310-312), drift de caminho entre os dois `realpath` (323-326), encolhimento entre o `stat` e a leitura (335-338, oscilou entre as duas medições conforme a corrida do teste concorrente já existente), e divergência da releitura reconferida (363-366). Piná-las exigiria loop de mutação concorrente sem ponto de sincronia — flake (lição do AUTO-07); são defesas em profundidade sobre leituras já vinculadas por dev/ino/nlink/tamanho e dupla leitura reconferida (C7-18).
- **Validações:** suíte nova 4/4 em três execuções; vizinhas 37/37 (`workspace-discovery-chaos` + `plan-decompose-workspace-chaos`); `npm run check` completo verde (2521 paralelos + 39/40 seriais, 1 skip honesto de probe, exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 146-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre a descoberta de workspace; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erro estável PT sem caminho/código do SO, truncamento honesto em vez de exceção crua, tetos nomeados). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** C8-INV nº 3 — inventário AUTO nº 3 com evidência em `.Codex/coord/fila-auto.md` (fontes: menor cobertura de `src/` pós-AUTO-05..13, flakes, resíduos honestos, promessas não gated); inventário com menos de 3 itens com evidência encerra a reposição.

## Frente 196-AUTO — C8-INV nº 3: inventário AUTO nº 3 com evidência — 2026-12-18

- **Verificação primeiro:** `fila-auto.md` tinha AUTO-01..13 todos marcados `[x]` (inventários nº 1 e nº 2 esgotados); claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; `docs/34` em 259094 bytes (< 262144; rotação integral da C8-45 segue sem disparar). Medição de cobertura refeita do zero nesta frente (duas fases com `--experimental-test-coverage`, método das Frentes 166/186-AUTO): fase paralela 2520/2521 testes, 94,77% de linhas; a única falha foi o flake conhecido do `control-plane-lock` ("roubo determinístico após SIGKILL", 640 ms), módulo intocado pelo diff — verde no `npm run check` completo desta frente (2521 paralelos + 39/40 seriais, 1 skip honesto de probe, exit 0).
- **Entrega (inventário nº 3 em `.Codex/coord/fila-auto.md`, local; nenhum `src/`/`test/` tocado):** 10 itens com evidência, AUTO-14..23 — menores coberturas pós-AUTO-05..13 (`durable-connector-grants` 90,02% SOMENTE TESTES/gate GUB-012; `runtime-session` 91,42%; `runtime-adapter` 93,00% SOMENTE TESTES/gate GUB-008; `context-bridge-work-request` 93,55%; `file-secret-vault` 93,69% SOMENTE TESTES/gate GUB-012; `recovery-inspection` 92,83% + `gate-registry` 93,29%; `organization-view` 95,34% faixas 108-117/477-489; `cli.ts` 91,48% por invocação direta), o flake recorrente do `control-plane-lock` Fase 2 (falhou nesta medição e nos reruns dos PRs #261/#263/#264, sempre verde na reexecução) e o resíduo S12/E12 do AUTO-07 (sonda dupla → skip honesto como o B11). O menor percentual bruto, `control-plane-lock` 88,51%, coincide faixa a faixa com o resíduo honesto já registrado na Frente 190-AUTO (guardas de corrida sem gancho de injeção) — não vira item novo de pinagem; seu flake vira o AUTO-16.
- **Validações:** `npm run check` completo verde (exit 0; serial com 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo.
- **Impacto de segurança/autorização e multi-workspace:** nenhum — inventário local com evidência; módulos sob gate nomeados com régua somente testes/desenho nos próprios itens. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012, GUB-013 CLI/vault, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-14 — `src/durable-connector-grants.ts` somente testes (90,02% na medição desta frente; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 197-AUTO — AUTO-14: ramos não cobertos de `durable-connector-grants.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 3 suítes exercitantes do módulo (`durable-connector-grants`, `connector-grant-chaos`, `durable-grants-incremental-sync`; 29 testes verdes) reproduziu exatamente os 90,02% de linhas da Frente 196-AUTO, com as faixas não cobertas mapeadas linha a linha no JS compilado antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo sob gate GUB-012 — régua somente testes, **nenhum `src/` tocado**.
- **Entrega (suíte nova `test/durable-connector-grants-cov.test.ts`, 9 testes):** cauda incremental com forma/proveniência inválida (event_id fora do formato, `producer_id` inválido espelhando ADR-0053, proveniência parcial e cada campo do grupo de fonte inválido, linha não-JSON, linha JSON não-canônica, sequência divergente, chave de topo inesperada e `previous_hash` divergente — todos com erro estável PT nomeado e cursor sem avançar; controle positivo com grupo completo + `producer_id` válido sincroniza); fallback incremental (ledger 0644/ausente/acima de 16 MiB, âncora sem `\n` final, âncora substituída por registro válido de mesmo tamanho com hash interno coerente e divergente do cursor, diretório `events` trocado por arquivo — replay completo denuncia, sem caminho absoluto); `persistence_failed` em issue/revoke com ledger 0400 e conflito de idempotência determinístico (evento forjado rejeitado no replay ocupando a chave -> `grant_conflict` no issue); `applyIssued` malformed por campo ausente (`text()` lança) e por domínio inválido ao hashear a emissão; checkpoint estruturalmente adulterado descartado em favor do replay (chave de topo/âncora inesperada, sequência zero da âncora, domínio inválido que faz `grantIssuanceHash` lançar na re-verificação, `recorded_at` anterior à aprovação com assinatura íntegra), checkpoint sem âncora verificável (ledger ausente/truncado -> descarte sem inventar grant), varreduras de caminho (diretório 0755, arquivo ausente sem descarte, diretório 0000 com EACCES no lstat, arquivo 0000 com falha no open) e restauração de grant revogado do checkpoint na abertura fria; persistência de checkpoint best-effort (diretório 0500 e caminho `grants` como arquivo regular nunca derrubam o sync já aplicado). Cobertura do módulo nas suítes exercitantes: 90,02% -> 97,70% de linhas (38 testes, 0 falhas).
- **Achado [ABERTA] para decisão humana (gate GUB-012 proíbe corrigir `src/` nesta frente):** no conflito de idempotência do `revoke` (chave ocupada por revogação forjada rejeitada no replay), o ramo devolve `already_revoked` com `ok=true` mesmo com o grant ainda ativo — pinado como comportamento atual no quarto subcaso de `persistence_failed e conflito de idempotência` da suíte nova.
- **Resíduo honesto (não pinado de propósito):** restam somente guardas de corrida entre `lstat`/`open`/`stat` sem gancho de sincronia observável (JS 479-480, 482-483, 485-486, 512-513, 515-516 na sync incremental; 606-608, 610-612, 620-622 em `refreshCursorFromRecords` — sondados: ledger 0644 e linha em branco extra são recusados antes pelo `readEventLedger`, logo inalcançáveis por essa via; 682-684 na abertura do checkpoint; 876-877 no `verifyLedgerAnchor`) e o descarte por capacidade no restore do checkpoint (727-729, exigiria checkpoint válido com 4097 grants assinados). Piná-las exigiria loop de mutação concorrente sem ponto de sincronia — flake (lição do AUTO-07); são defesas em profundidade com fallback para caminhos já pinados (replay completo/checkpoint descartado).
- **Validações:** suíte nova 9/9 em três execuções; vizinhas do módulo 47/47; `npm run check` completo verde (exit 0; seriais 39/40, 1 skip honesto de probe); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim das Frentes 147-AUTO e 148-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre os grants duráveis; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho, cursor/telemetria nomeados, checkpoint adulterado descartado com replay completo, nenhuma escrita parcial). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-15 — `src/runtime-session.ts` somente testes/ramo (91,42% na medição da Frente 196-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 198-AUTO — AUTO-15: ramos não cobertos de `runtime-session.ts` pinados diretamente, somente testes (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** medição prévia com as 2 suítes diretas do módulo (`runtime-session-chaos`, `runtime-session-direct-chaos`; verdes) mediu `src/runtime-session.ts` em 73,40% de linhas no JS compilado, com as faixas da união da Frente 196-AUTO (58, 83, 254-255, 289-290, 339-356, 388-441, 578-589) mapeadas linha a linha antes de escrever qualquer teste. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo local sem gate (sessões de runtime) — régua verificação-primeiro; **nenhum `src/` tocado** porque nenhum fail-open foi provado (a suíte nova nasceu verde sobre o comportamento vigente).
- **Entrega (suíte nova `test/runtime-session-cov.test.ts`, 7 testes):** retorno direto de `isRuntimeSessionV4` (v2 falso, v4 verdadeiro) e `hasAttemptLineage` com throw estável PT para não-registros; fingerprinter canônico recusando valor não serializável (função na tarefa), valor indefinido e número não finito com erros estáveis nomeados (controle positivo determinístico); guardas de `sessionRecordFromUnknown` exercitadas via `saveRuntimeSessionRecord` (valida antes de qualquer efeito) — campos de protocolo v2 do v4 inválidos (`protocol_version`, `effect_scope`, `effect_attestation` forjado), `finished_at` inválido, sessão não-final com campos terminais, sessão terminal conhecida incompleta (sem `runner_status`), atestado `contract worker` inválido em sessão starting e resumo de reconciliação presente em sessão não-final, com controles positivos salvando e relendo; ramos de erro de `readRuntimeSessionRecord` — diretório 0755, arquivo 0644 e arquivo >64 KiB recusados com mensagens estáveis, arquivo 0000 (open falha) embrulhado sem código/caminho do SO, conteúdo não-JSON nomeado sem vazar `SyntaxError`; ramos de `saveRuntimeSessionRecord` — `runtime-sessions` como arquivo regular (mkdir embrulhado) e diretório pré-criado 0755 recusado sem escrita. Cobertura do módulo nas 3 suítes diretas: 73,40% -> 81,12% de linhas (58 testes, 0 falhas).
- **Resíduo honesto (não pinado de propósito):** restam somente guardas de corrida entre `lstat`/`realpath`/`open`/`stat` sem gancho de sincronia observável — falha do `realpath` do diretório (JS 395-396), arquivo que muda durante a leitura (425-426), falha do `readFile` do handle aberto (430-431), falha do `lstat` do diretório no save (585-586) e falha do `realpath` do diretório no save (595-596). Piná-las exigiria loop de mutação concorrente sem ponto de sincronia — flake (lição do AUTO-07); são defesas em profundidade com fallback para os caminhos já pinados.
- **Validações:** suíte nova 7/7 em três execuções; vizinhas diretas 58/58 e `runtime-recovery`+`runtime-restart` 26/26; `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 149-AUTO ao archive (teto de 256 KiB).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre as sessões de runtime; nenhum comportamento, autorização ou contrato muda. Os pins confirmam o comportamento fail-closed vigente (erros estáveis PT sem caminho absoluto nem código do SO, validações antes de qualquer escrita, nenhuma escrita parcial). Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-16 — `test/control-plane-lock.test.ts` (Fase 2, "roubo determinístico após SIGKILL"): eliminar o flake de timing sob carga sem afrouxar asserção nem timeout, SOMENTE TESTES (módulo GUB-016/ADR-0052 sob gate; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 199-AUTO — AUTO-16: flake da Fase 2 do `control-plane-lock` eliminado por sincronia observável, somente testes (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** evidência do item AUTO-16 em `.Codex/coord/fila-auto.md` (inventário nº 3) e reprodução sob carga antes de escrever: 6 cópias paralelas ×6 da Fase 2 falharam 2/36 no `readdir` final (`control-plane.lock` sobrando), e uma sonda instrumentada da corrida (marcadores síncronos no filho) provou dois mecanismos distintos — (A) o vencedor morria pelo SIGTERM padrão antes de registrar o handler (sinal SIGTERM no `close`, marcador pós-`WON` ausente, lock órfão restante) e (B) um perdedor legítimo recebia `lock_tampered` durante a publicação do vencedor (janela `link(tmp,lock)`→`rm(tmp)` ou inspeção cruzando o `rename` do roubo) e saía com exit 2 sem WON/HELD. Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo sob gate GUB-016/ADR-0052 — régua somente testes, **nenhum `src/` tocado**, nenhuma asserção afrouxada.
- **Entrega (só `test/control-plane-lock.test.ts`):** o helper `runSynchronizedRace` (usado pela corrida de 6 da Fase 1 e pela de 4 da Fase 2) passa a registrar o handler de SIGTERM **antes** de anunciar `WON` — o pai só mata o vencedor depois de ver `WON`, então o handler já está armado e o `release()` roda sempre; perdedor que recebe `lock_tampered` só retenta a aquisição depois de **observar em disco** o lock estável do vencedor (arquivo regular 0600, `nlink=1`, dono parseável com PID vivo distinto do próprio) — condição observável relida até estabilizar, sem margem de tempo nova; sem essa observação o erro segue fatal com stack e exit 2, então adulteração persistente continua falhando alto e nunca vira HELD. A pré-condição do roubo na Fase 2 passa a ser asserida por observação (ESRCH no PID do órfão após o SIGKILL), não presumida do evento `close`.
- **Resíduo honesto:** o módulo pode classificar um perdedor legítimo como `lock_tampered` espúrio (fail-closed — nunca dupla posse, nunca roubo de PID vivo) durante as janelas de publicação acima; o helper de teste reclassifica somente após observar o dono vivo estável em disco. Corrigir essa classificação dentro do módulo é matéria do ADR-0052/GUB-016 sob gate e fica registrado aqui para decisão humana futura, fora desta frente somente-testes.
- **Validações:** arquivo focado 10/10; Fase 2 sob o mesmo regime que reproduziu o flake (6 cópias paralelas ×8) 48/48 e arquivo inteiro em 4 cópias ×3 12/12; vizinhas 51/51 (`control-plane-lock` + `-cov` + `-chaos` + leases/events/frames); `npm run check` completo verde (exit 0); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Rotação mínima verbatim da Frente 150-AUTO ao archive (teto de 256 KiB; docs/34 em 255772 bytes).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes sobre o lock do control plane; nenhum comportamento, autorização ou contrato muda. Os pins mantidos provam que o roubo continua exigindo ESRCH nas duas inspeções e que adulteração persistente segue exit 2 alto no filho. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-17 — `test/runtime-backoff-supervisor.test.ts` (S12) + `test/runtime-effect-identity.test.ts` (E12): converter a falha da segunda sondagem do probe em skip honesto espelhando o B11 do AUTO-07, sem afrouxar asserção de sucesso (evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 200-AUTO — AUTO-17: falha da segunda sondagem do probe em S12/E12 vira skip honesto (espelha B11/AUTO-07), somente testes (GUB-017, C8-INV nº 3) — 2026-12-18

- **Verificação primeiro:** evidência do item AUTO-17 em `.Codex/coord/fila-auto.md` (inventário nº 3) e leitura dos três pontos de sondagem dupla — B11 (`test/runtime-real-bridge.test.ts`, já com o padrão do AUTO-07: probe injetado embrulhando a sondagem real e sentinela no `start()`), S12 (`test/runtime-backoff-supervisor.test.ts:1150`, sondagem real no `autoRetry` dentro do delegate do supervisor) e E12 (`test/runtime-effect-identity.test.ts:609`, novo `start()`). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; **nenhum `src/` tocado**, nenhuma asserção de sucesso afrouxada.
- **Mecanismo provado:** em E12 a segunda sondagem falha dentro de `adapter.start()` (host real) e estourava como falha vermelha; em S12 o erro da segunda sondagem é capturado pelo supervisor como desfecho `failed-closed` no delegate, por isso o flag da segunda sondagem viaja por canal lateral (`secondProbeDetail`): presente, o teste assera o desfecho `failed-closed` honesto (sem sessão nova) e termina em `t.skip` ao final — depois da decomposição honesta com probe indisponível fake, que segue sempre executada e asserida. Ausente o flag, todas as asserções do caminho feliz (`created`, sessão `succeeded` v4, atestado, efeito único, journal) permanecem intactas.
- **Prova determinística da segunda sondagem:** sonda temporária com a segunda sondagem forçada a indisponível (sem tocar os arquivos finais): S12 e E12 reportaram `skipped 2, pass 0, fail 0` com a mensagem honesta, e a decomposição do S12 com probe fake indisponível seguiu verde antes do skip. Restaurado o wrapper real, S12/E12 voltaram a passar no caminho feliz (2/2).
- **Validações:** focados S12+E12 2/2 e arquivos vizinhos completos 29/29 (`runtime-effect-identity` + `runtime-backoff-supervisor`, incluindo B11 na fase serial); `npm run check` completo verde (exit 0; 2537 paralelos + 40 seriais, 0 falhas, 0 skips nesta corrida); `bash ./scripts/validate-blueprint.sh` verde; `git diff --check` limpo. Somente testes (`test/runtime-backoff-supervisor.test.ts`, `test/runtime-effect-identity.test.ts`); docs/34 abaixo do teto de 262144 (sem rotação nesta frente).
- **Impacto de segurança/autorização e multi-workspace:** nenhum — somente testes; o probe segue fail-closed em produção e nenhum comportamento, autorização ou contrato muda. Os pins mantidos provam que a recusa da segunda sondagem nunca cria sessão nem efeito e que o caminho feliz com bwrap/prlimit reais continua integralmente asserido. Gates humanos preservados `PENDENTE DE APROVAÇÃO HUMANA` (P8 fora do arranjo provado, GUB-012 grants reais/OAuth/MCP/API, GUB-013 integração CLI/vault/gateway, GUB-008 fora do arranjo, GUB-016, promoção do `v2`, implementação do ADR-0048/0050/0051/0052 e das Fases 2–3 do ADR-0053 fora desta sprint).
- **Próxima frente exata desta fila:** AUTO-18 — `src/runtime-adapter.ts` somente testes com fakes locais (93,00% na medição da Frente 196-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).

## Frente 201-AUTO — AUTO-18: ramos não cobertos de `runtime-adapter.ts` pinados diretamente, SOMENTE TESTES (GUB-017, C8-INV nº 3) — 2026-12-18
- **Verificação primeiro:** evidência do item AUTO-18 em `.Codex/coord/fila-auto.md` (inventário nº 3) e re-medição completa antes de escrever: `node --experimental-test-coverage --test dist/test/*.test.js` sobre a árvore limpa — 2577 testes, 0 falhas, `runtime-adapter.js` em **92,63%** de linhas (faixas residuais do item + 247-252/568-569/596-597/772-776/789/801-802/807-811/822-823/994-995/1057-1058/1073). Claims `claim-human`/`claim-sprint`/`claim-sprint-auto` relidos idle antes de editar/push/merge; módulo GUB-008 sob gate — régua somente testes, **nenhum `src/` tocado**.
- **Entrega:** suíte nova `test/runtime-adapter-cov.test.ts` (26 testes) — `parseEffectKeys` v2 (ausente/não-lista/membro malformado/>1024/duplicada → protocol_error sem result); catch de `automaticRetryPoliciesMatch` (política com campo desconhecido); getter de política que lança exatamente na leitura do `createRetryAttempt` (2 leituras anteriores sondadas: match + identidade) embrulhado em erro estável PT; `mapRunnerStatus` default via runner `failed`; host padrão do adapter com ferramentas inutilizáveis (`/usr/bin/true` como bwrap/prlimit) → `spawn_error` terminal; worktree symlink/arquivo e sem metadados recusados antes de sessão; envelope >256 KiB → `protocol_error` persistido + rejeição estável; stream/status/cancel/getSession com handle adulterado ou de outra instância (inclui replay não-terminal exigindo recuperação explícita e stream de replay vazio); janelas sob o lock com **sincronia observável** — lock vazio do runner pré-criado + `fs.watch` na primeira publicação do tmp (início da grace de roubo de 250 ms+30 ms) para mutar o registro antes da releitura: dispatch concorrente no `start` (replay sem executar), fingerprint divergente só na releitura, tentativa manual inserida bloqueando o automático na ponta, `recovered_at` futuro → `not-due` na releitura; `finish` com terminal persistido vencendo o resultado tardio do host, identidade divergente bloqueando a finalização (aviso de fence, nenhum terminal presumido), ledger corrompido no append → aviso de auditoria pendente com terminal preservado, e lock de mutação adulterado durante a espera do lock do ledger (dono vivo) → aviso de lock não removido, lock alheio nunca removido.
- **Resíduos honestos (documentados no cabeçalho da suíte, com prova):** JS 491-492 (outcome manual ≠ 'attempt' é guarda defensiva; o caminho manual só retorna 'attempt' ou lança); 519-520 (filename≠session_id é rejeitado na leitura antes da resolução da cadeia — pinado); 568-569 (`recovered_at` ausente/inválido é rejeitado pelo parser de `runtime-session.ts` antes do retry — pinado); 618-625 (exhausted sob o lock: a contagem só cresce com descendentes, mas a checagem de concorrência precede e devolve replay; sem concorrente a contagem é a da checagem pré-lock já coberta em A2/A3); 1073 (catch do release do runner lock no `finally` do finish: o release do AUTO-05 nunca lança — close com catch e remoção com catch interno).
- **Validações:** nova 26/26 ×3 (janelas de grace estáveis); focados 104/104 (adapter+chaos+cov+automatic-retry+effect-identity); `npm run check` exit 0 (2563 paralelos + seriais 39/40, 1 skip honesto de probe); blueprint verde; `git diff --check` limpo. Cobertura do módulo **92,63% → 98,62%** de linhas na união completa pós-suíte (2603 testes na medição; única falha da rodada foi o flake conhecido AUTO-08 do `control-plane-lock-cov`, módulo intocado, verde isolado 19/19) — restam só as 5 faixas residuais acima (491-492, 519-520, 568-569, 618-625, 1073).
- **Próxima frente exata desta fila:** AUTO-19 — `src/context-bridge-work-request.ts` (93,55% na medição da Frente 196-AUTO; régua verificação-primeiro; evidência/id em `.Codex/coord/fila-auto.md`, inventário nº 3).
- **Gates humanos preservados:** PENDENTE DE APROVAÇÃO HUMANA (P8 fora do arranjo provado, GUB-012 cofre/taxonomia de erro, GUB-013 CLI/vault, GUB-008 fora do arranjo — esta frente é somente testes com fakes locais, nenhum `src/` tocado, GUB-016 além da fatia local, promoção do v2, implementação dos ADR-0048..0053 fora do escopo da sprint).
