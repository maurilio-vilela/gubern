# 24 — Relatórios locais de mudanças

## Escopo

`gubern report <task-id>` inventaria as mudanças do worktree gerenciado da tarefa desde o
commit base registrado pelo Worktree Manager até o estado atual. Inclui commits feitos na
branch, alterações staged/unstaged e arquivos não rastreados. A coleta é somente leitura e
usa chamadas Git fixas sem shell, sem filtros/diffs externos e com configuração global e de
sistema desativada.

O relatório contém branch, commits base/head e, para cada caminho alterado, status Git,
tipo, tamanho e SHA-256. Não copia conteúdo dos arquivos. `gubern report show <report-id>`
valida e exibe o JSON privado salvo em `.gubern/reports/`. É somente leitura: aceita
somente `--config` (no máximo uma vez) e valida o Report ID UUID antes de qualquer
leitura, sem criar `.gubern` em projeto vazio; estado ausente ou relatório ausente
falha fechado sem criar artefato. A criação (`report <task-id>`) mantém a preparação
de estado existente.
O report é escrito com `fsync` do arquivo, rename atômico e `fsync` do diretório antes de
ser informado como salvo.

## Proteções e limites

- A tarefa precisa ter worktree registrado, no caminho gerenciado esperado e dentro do
  state directory. O comando compartilha o lock por workspace/tarefa com runner, runtime,
  gates e remoção do worktree.
- Antes da coleta, o scanner do runner rejeita arquivos/diretórios sensíveis e worktrees que
  excedem os limites de inspeção. Links simbólicos ou hard links em caminhos alterados são
  bloqueados.
- Cada arquivo tem limite de 64 MiB; o total de conteúdo hasheado fica limitado a 512 MiB;
  são aceitos até 10.000 caminhos e 16 MiB por relatório. A coleta falha fechada em caso de
  mudança concorrente detectada durante a leitura.
- Só arquivos não ignorados, conhecidos pelo Git como alterados desde o commit base, são
  incluídos. Diretórios vazios e arquivos ignorados não são artefatos do relatório.
- O relatório e o Event Ledger recebem apenas metadados. O ledger não recebe nomes de
  arquivo; registra ID, hash do relatório, contagem e bytes.

O relatório não é um diff textual, não valida qualidade nem aceita conteúdo binário para
distribuição. Os hashes são evidência de integridade dos arquivos locais no instante da
leitura; não provam autoria, revisão ou segurança. Reviewer independente, findings
estruturados e transição formal da tarefa continuam separados.

## Comandos

```bash
gubern report <task-id>
gubern report show <report-id>
```
