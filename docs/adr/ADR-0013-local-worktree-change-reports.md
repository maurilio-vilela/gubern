# ADR-0013 — Relatórios locais de mudanças do worktree

- **Status:** Accepted for the initial P2/P3 evidence slice
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Contexto

O runtime e os quality gates precisam produzir evidência verificável sobre o estado do
worktree antes de existir um reviewer ou uma integração de branch. Persistir patches ou
conteúdo integral dos arquivos ampliaria exposição local e conflitaria com os registros
metadata-only existentes.

## Decisão

- `gubern report <task-id>` coleta caminhos modificados desde o `base_commit` do Worktree
  Manager, incluindo commits locais, alterações do working tree e arquivos não rastreados.
- Cada entrada guarda status, tipo, tamanho e hash SHA-256; conteúdo de arquivo e patch não
  são copiados para o relatório nem para o Event Ledger.
- O comando usa somente Git read-only com argumentos fixos, sem shell, sem pager ou diff
  externo e sem configurações globais/sistema.
- O caminho precisa pertencer ao worktree gerenciado; o scanner de sensíveis e o lock
  compartilhado protegem coleta e execução concorrentes.
- Saídas têm limites de caminhos, tamanho por arquivo e tamanho total; links/hardlinks em
  arquivos alterados bloqueiam a coleta.
- `gubern report show` lê somente um report ID validado de `.gubern/reports/`.
- Relatório é evidência de estado no instante da leitura. Não equivale a review, gate,
  aprovação de merge ou confirmação de autoria.

## Consequências

- Um reviewer pode obter um inventário estável de caminhos/tamanhos/hashes sem conteúdo
  persistido centralmente. A leitura do conteúdo para review é uma etapa separada e já
  implementada: `gubern review run <task-id> --reviewer <id> --report <id>` monta o
  worktree gerenciado somente-leitura em `/workspace` no sandbox (`--ro-bind` em
  `src/sandbox-runner.ts`, falhando fechado sem sandbox disponível) e o pedido de revisão
  (`gubern.review.v1`, `src/review-adapter.ts`) referencia caminhos/tamanhos/hashes do
  relatório, sem copiar conteúdo para o pedido, o registro da review ou o Event Ledger.
  A identidade autenticada do worker reviewer e o enforcement de findings na integração
  continuam pendentes (ver [docs/10](../10-implementation-plan.md)); o relatório segue
  sem equivaler a review, gate ou aprovação.
- Arquivos ignorados, diretórios vazios e submódulos não expõem conteúdo como artefatos.
- Worktrees com arquivos sensíveis ou acima dos limites do scanner não geram relatório.
- Após crash, lock ou report parcial requerem inspeção manual; não há cleanup automático.

## Documentos relacionados

- [Git worktrees](../19-git-worktrees.md)
- [Relatórios locais de mudanças](../24-execution-reports.md)
- [Quality gates locais](../23-quality-gates.md)
