# 25 — Gestão local do projeto

## Fontes de verdade

- `docs/00-product-charter.md` define missão e fronteiras do produto.
- `docs/01-architecture.md` e os ADRs aceitos definem contratos e decisões técnicas.
- `docs/07-implementation-roadmap.md` define fases e critérios de passagem.
- `docs/11-initial-backlog.md` define épicos, outputs verificáveis e Definition of Ready/Done.
- `AGENTS.md` e `CONTRIBUTING.md` definem as regras de execução e validação no repositório.

Não mantenha um segundo backlog concorrente. Atualize esses documentos junto com cada
incremento que altera status, dependências ou critérios de aceite.

## Status atual

**Fase:** P2 — execução isolada, com gates locais e relatórios metadata-only adicionados.

| Fatia | Estado | Evidência |
|---|---|---|
| GUB-009 quality gate registry | Implementado localmente | `gubern gate list/check`, perfis estáticos, lock compartilhado e registros metadata-only |
| Relatório do worktree | Implementado localmente | `gubern report/show`, caminhos, status Git, tamanhos e SHA-256 sem copiar conteúdo |
| GUB-010 revisão independente | Próximo | Identidade/processo de reviewer separado, worktree em somente leitura e findings estruturados |
| Integração Git e transição formal | Pendente | Depende de gates e revisão; ainda sem aprovação/merge automático |
| Worker de provider | Pendente | Requer spike de compatibilidade, autenticação suportada e egress mediado |

Os resultados de gates e relatórios não autorizam merge, não mudam o estado da tarefa e não
substituem revisão do conteúdo. O limite aprovado para GUB-010 é: reviewer separado do
executor, acesso somente de leitura ao diff/worktree, findings estruturados e nenhuma
permissão de edição, aprovação de integração ou transição de tarefa.

## Planejamento de cada fatia

Antes de implementar:

1. Selecione o item do backlog e escreva o resultado observável e os critérios de aceite.
2. Confirme workspace, autoridade, caminhos permitidos, dependências, risco e necessidade de
   aprovação.
3. Inspecione o código, testes, contrato e ADR aplicáveis; escolha um write set pequeno.
4. Registre ou atualize o ADR quando alterar limites de autoridade, protocolo, persistência
   ou dependências.

Ao concluir:

1. Rode os checks correspondentes à implementação e à documentação.
2. Atualize backlog/roadmap/status e documentação de configuração, sem marcar trabalho
   apenas planejado como entregue.
3. Revise isolamento, permissões, dados persistidos e efeitos externos.
4. Faça commit verificado e reporte hash, arquivos, comandos/resultados, autorização,
   impacto multi-workspace, uso/custo e riscos restantes.

## Estado local e dados

`.gubern/` é ignorado pelo Git e pode conter planos, locks, resultados e relatórios locais.
Não inclua sua configuração privada em commits. Os exemplos versionados em `config/` não
devem conter paths pessoais, credenciais ou dados de clientes. A ausência de um arquivo
local de configuração deve falhar de forma clara; não invente caminhos de workspace.
