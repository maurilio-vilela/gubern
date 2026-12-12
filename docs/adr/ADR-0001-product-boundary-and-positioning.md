# ADR-0001 — Limites e posicionamento do produto

- **Status:** Accepted as initial product direction
- **Date:** 2026-12-12

## Contexto

A plataforma precisa coordenar múltiplos runtimes, modelos, agentes, workspaces e sistemas
empresariais sem substituir os sistemas de origem ou centralizar autoridade indevida.

## Decisão

GUBERN é um Engineering Execution Control Plane. Seu núcleo governa planejamento,
dispatch, workflows, workspaces, qualidade, auditoria e políticas. Repositórios e SaaS
conectados permanecem donos de seus dados, regras e autorizações.

## Consequências

- CLI `gubern` é a principal interface de operação; web console é complementar.
- O produto permanece provider/runtime-agnostic por contratos e adapters.
- O Office é um workspace com permissões estreitas, não super-administrador.
- Não incluir um modelo ou fornecedor específico na identidade central do produto.
