# ADR-0003 — Ciclo de tarefa, isolamento e gates

- **Status:** Accepted as initial execution contract
- **Date:** 2026-12-12

## Decisão

Toda tarefa passa por: intake → plan → authorize → dispatch → execute → verify → review →
integrate → report. O workflow registra transições e eventos; chamadas de runtime e ações
externas são atividades fora da lógica determinística do workflow.

Tarefas com escrita usam branches e worktrees próprias. Não compartilhar write set entre
agentes concorrentes. A integração é uma atividade explícita e condicionada aos gates.

## Gates

Lint, typecheck, tests, build, security checks, policy checks e revisão independente são
configuráveis por workspace. Uma revisão por LLM não substitui testes determinísticos.

## Consequências

- Cada task envelope tem escopo, paths, dependências, critérios, risco, runtime, budget e
  timeout.
- Atividades não idempotentes usam idempotency key e registram o resultado antes de retry.
- Aprovação é vinculada ao hash da ação, alvo e expiração.
