# ADR-0024 — Reconciliação local assistida e retenção

**Status:** Accepted  
**Data:** 13/12/2026

## Contexto

Os registros locais persistem evidências de sessões e verificações. Uma queda pode deixar
estado `running` e locks no disco, mas o registro não prova que o processo terminou. O GUBERN
precisa ajudar o operador a diagnosticar e decidir sem remover evidência nem assumir
autoridade para retomar tarefas.

## Decisão

- `doctor` agrega registros não finais e locks encontrados; não os classifica como órfãos
  confirmados nem envia sinais para verificar processos.
- `recovery plan` mostra recomendações manuais e não altera estado. Não existe `apply`, ação
  de retomada, expurgo ou limpeza automática.
- Históricos aceitam filtros exatos `--task`, `--status` e `--limit` (1–200, padrão 200).
- Cada categoria aceita até 10.000 entradas por diretório e no máximo 16 MiB por leitura
  agregada; limites individuais permanecem 64 KiB para runtime/runner, 256 KiB para gates,
  1 MiB para review e 16 KiB para lock. Comandos falham fechados ao exceder limites.
- Após varredura validada, `doctor` alerta a partir de 8.000 registros por categoria; filtros
  não reduzem o custo da leitura/validação do diretório.
- Não há expiração nem exclusão automática. A retenção permanece indefinida até o operador
  planejar arquivamento ou remoção explícitos, preservando a cadeia de auditoria aplicável.

## Consequências

- `running` e locks exigem confirmação do operador; PID isolado não prova identidade/vida do
  processo por causa de reutilização de PID.
- Registros não finais, concluídos e auditáveis não são apagados para liberar espaço.
- Ao atingir capacidade de inspeção, o sistema falha fechado e o operador deve planejar
  arquivamento offline antes de remover arquivos.
- Diretórios ausentes são tratados como vazios; diretórios/arquivos inválidos impedem uma
  conclusão segura do diagnóstico.

## Referências

- [Diagnóstico e retenção local](../35-local-recovery-and-retention.md)
- [ADR-0009 — Lifecycle e fila](ADR-0009-task-lifecycle-and-local-queue.md)
- [ADR-0010 — Runner sandboxed](ADR-0010-linux-sandboxed-command-runner.md)
- [ADR-0022 — Persistência durável](ADR-0022-durable-local-file-entries.md)
- [ADR-0023 — Inspeção local](ADR-0023-local-execution-record-inspection.md)
