# ADR-0022 — Persistência durável de arquivos locais

**Estado:** Accepted  
**Data:** 2026-12-13

## Contexto

Estados de tarefas e evidências já escrevem o conteúdo do arquivo e usam rename atômico.
Em filesystems POSIX, isso protege leitores contra conteúdo parcial, mas sem sincronizar o
diretório pai a nova entrada pode não persistir após falha de energia ou kernel.

## Decisão

Adicionar `syncDirectory`, que abre o diretório sem seguir symlink e chama `fsync`. Depois
de rename atômico de estados/evidências ou append no Event Ledger, sincronizar o diretório
que contém a entrada. Manter também o `fsync` do conteúdo antes de rename/retorno.

Aplicar a planos, metadados de worktree, runtime sessions/run records, quality gates,
execution reports, review records e Event Ledger.

## Consequências

- Uma gravação só é reportada como persistida depois da sincronização do diretório pai.
- Sistemas de arquivos que não suportam `fsync` de diretório podem retornar erro após a
  alteração já ter sido renomeada; o chamador deve tratar o resultado como incerto.
- `fsync` não protege contra falha do hardware, caches que ignoram flush, corrupção física,
  exclusão manual nem ausência de backup/replicação.
- Os locks transitórios permanecem sujeitos a resíduos após encerramento abrupto; nenhuma
  limpeza automática foi adicionada.

## Referências

- [Task lifecycle](../20-task-lifecycle-and-scheduler.md)
- [Event Ledger](../18-event-ledger.md)
- [Managed worktrees](../19-git-worktrees.md)
- [Quality gates](../23-quality-gates.md)
- [Execution reports](../24-execution-reports.md)
- [Independent review](../26-independent-review.md)
- [Runtime adapter](../22-runtime-adapter-protocol.md)
