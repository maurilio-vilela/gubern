# ADR-0023 — Inspeção local de registros de execução

**Status:** Accepted  
**Data:** 13/12/2026

## Contexto

Encerramentos abruptos podem deixar sessões, execuções, checks ou revisões com status
`running`. A CLI permitia consultar alguns itens apenas quando o operador já conhecia seu
ID. A inicialização criava diretórios e configurações sem sincronizar as entradas dos
diretórios após a criação.

## Decisão

- `gubern runtime list`, `runner runs`, `gate checks` e `review history` listam até 200
  registros recentes, ordenados por início; a leitura total é limitada a 10.000 arquivos.
- O histórico exibe somente IDs, workspace, perfil/reviewer, status e horário. Não imprime
  stdout/stderr, achados, payloads ou conteúdo do agente.
- As listagens são somente leitura. Registros `running` podem indicar interrupção, mas
  nenhum lock, status ou tarefa é alterado ou recuperado automaticamente.
- Arquivos são lidos de diretórios privados, com tamanho limitado, sem symlinks/hardlinks,
  e JSON/identidades/status passam por validação antes de serem exibidos.
- `gubern init` sincroniza os diretórios criados após gravar as configurações, em ordem
  folha-raiz, incluindo `plans/`, `.gubern/`, `config/` e a raiz do projeto.

## Consequências

- O operador localiza registros após reinício sem conhecer seu ID.
- Listagens falham fechadas diante de arquivos locais inválidos ou permissões amplas.
- `fsync` de diretório depende do suporte do filesystem; erro significa que a persistência
  após queda não pode ser garantida.
- Locks residuais seguem exigindo inspeção e ação manual conforme a política existente.

## Referências

- [Runtime adapter](../22-runtime-adapter-protocol.md)
- [Sandbox runner](../21-sandboxed-command-runner.md)
- [Quality gates](../23-quality-gates.md)
- [Independent review](../26-independent-review.md)
- [Persistência durável](ADR-0022-durable-local-file-entries.md)
