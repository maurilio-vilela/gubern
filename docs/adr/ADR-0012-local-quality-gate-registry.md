# ADR-0012 — Registry local de quality gates

- **Status:** Accepted for the initial P3 slice
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Contexto

O runner Linux e o runtime adapter executam trabalho em worktrees isolados, mas ainda não
havia uma forma reproduzível de registrar verificações determinísticas por workspace nem de
guardar evidência ligada a uma tarefa. A primeira etapa precisa reutilizar a fronteira do
runner e manter aprovação, revisão e integração como decisões separadas.

## Decisão

- O registry local `.gubern/gates.yaml` associa cada gate a um workspace e a um
  `profile_id` já autorizado em `.gubern/runner-profiles.yaml`.
- Gates não declaram comandos próprios. A execução usa executável e argumentos estáticos do
  perfil autorizado.
- `gubern gate check <task-id>` exige tarefa `queued`, DAG elegível e worktree gerenciado;
  executa os gates do workspace em sequência, sob o lock compartilhado do runner/runtime.
- Todos os gates configurados são executados. Falha em gate `required: true` faz o check
  agregado falhar; falha em gate opcional permanece evidência, sem bloquear o agregado.
- Registros em `.gubern/gate-checks/` e eventos do Event Ledger armazenam apenas metadados
  allowlisted. Saída bruta não é persistida.
- Resultado de gate não altera lifecycle, aprovação, branch ou integração. Reviewer
  independente e verificação do conteúdo são etapas futuras; o relatório atual registra
  somente metadados dos arquivos alterados.

## Consequências

- Gates reutilizam Bubblewrap, isolamento de rede, limites e varredura sensível do runner.
- O operador local que edita ambos os registries define os checks e perfis permitidos; não
  há autorização por usuário ou serviço remoto neste slice.
- Interrupção abrupta pode deixar registro `running` e lock residual, que exigem inspeção
  manual antes de nova execução.
- O resultado demonstra somente o código de saída dos perfis configurados; não prova a
  qualidade dos critérios nem substitui revisão independente.

## Documentos relacionados

- [Roadmap de implementação](../07-implementation-roadmap.md)
- [Quality gates locais](../23-quality-gates.md)
- [Runner Linux](../21-sandboxed-command-runner.md)
