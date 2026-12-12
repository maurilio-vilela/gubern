# 05 — Skills, MCPs e conhecimento operacional

## Estratégia de skills

Skill é um pacote versionado de instruções e recursos com `SKILL.md`, podendo conter `references/`, `scripts/`, `examples/` e `resources/`. O GUBERN mantém catálogo e política; não precisa reimplementar o formato de skills de cada CLI.

### Layout recomendado por projeto

```text
.agents/skills/<skill-name>/SKILL.md   # fonte compartilhada/canônica
.claude/skills/<skill-name>/SKILL.md  # espelho para compatibilidade quando exigido
```

Antigravity usa `.agents/skills` como local padrão. OpenCode reconhece `.agents/skills` e `.claude/skills`. Claude Code mantém seu próprio caminho de skills; preservar o espelhamento já adotado no FIRMVS é razoável, com validação automatizada para evitar drift.

### Precedência
1. Segurança, autorização e políticas do GUBERN.
2. `AGENTS.md`, ADRs, regras do projeto e `DESIGN.md` do Dialogix.
3. Critérios de aceite e instruções específicas da tarefa.
4. Skills aplicáveis.

Uma skill nunca pode substituir, enfraquecer ou contornar uma regra superior.

## Inventário FIRMVS para migração

Manter escopo FIRMVS:
- golang-pro
- go-concurrency-patterns
- prisma-expert
- docker-expert
- github-actions-debugger
- shellcheck-configuration
- database-migrations-sql-migrations
- api-security-best-practices
- auth-implementation-patterns
- ghost-qa
- bash-defensive-patterns
- better-accessibility
- read-all-adrs (Claude-only, conforme configuração atual)

MCPs/plugins relevantes a registrar como conectores separados de skills:
- chrome-devtools-mcp
- oh-my-claudecode (OMC)
- cartographer
- claude-mem-cowork
- Cloudflare
- LinkedIn MCP
- Resend
- Sentry

Remover duplicatas/aliases no registry (por exemplo, entradas duplicadas de OMC/cartographer/chrome-devtools), preservando os nomes e identificadores reais das instalações.

## Inventário Dialogix para migração

Skills específicas:
- deploy-dialogix
- integrar-agente
- frontend-dialogix
- proposta-comercial

Skills de stack:
- astro
- shadcn
- tanstack-query-expert
- zustand-store-ts
- zod-validation-expert
- typescript-pro
- react-patterns
- react-best-practices
- i18n-localization
- better-accessibility
- ui-ux-pro-max
- ui-styling
- frontend-design
- theme-factory
- canvas-design
- security-audit

MCP/automação de QA:
- Playwright isolado
- Chrome DevTools isolado
- Cartographer
- OMC
- Claude memory

`DESIGN.md` continua sendo a fonte de verdade do design. Skills de UI são auxiliares, não autoridade de design.

## Registro, integridade e ciclo de vida

O registry local mantém metadados em `.gubern/skills.yaml`. `gubern skill verify <workspace> <name>` compara o SHA-256 registrado com a árvore local em `.agents/skills/<name>` sem executar seu conteúdo. A verificação não autentica origem/aprovador e não instala skills. Veja [docs/27-skill-registry.md](27-skill-registry.md).

Cada skill no registry precisa de:
- `name`, `scope`, `version`, `source`, `commit` ou tag;
- `sha256` do conteúdo fixado;
- licença e permissões de redistribuição;
- runtimes compatíveis;
- skills dependentes/conflitantes;
- categoria de risco e se pode executar scripts;
- estado: proposed, approved, pinned, deprecated;
- data e pessoa/agente que aprovou.

Não instalar automaticamente uma skill descoberta na internet. Fazer revisão de conteúdo, scripts, dependências e licença; depois fixar a versão.

## Ponytail

Avaliar Ponytail como skill de eficiência (YAGNI, reutilização, menor solução suficiente). Qualquer ferramenta de eficiência deve ser avaliada em tarefas representativas do próprio portfólio; resultados publicados pelo autor de uma ferramenta não provam ganhos em Go, Svelte, React ou nos repositórios conectados. Rodar primeiro num conjunto controlado e comparar qualidade, segurança, retrabalho e tempo.

Regra de segurança: “mínimo código” não significa remover validação, tratamento de erro, autorização, observabilidade, acessibilidade ou testes. Em lógica de dinheiro, permissões, parsing, concorrência, multi-tenancy e integrações externas, reduzir complexidade acidental e manter testes de risco.

## Memória e MCP

Skills ensinam como trabalhar; MCPs dão acesso a ferramentas/dados. Não misturar os conceitos. Cada MCP precisa de servidor, owner, scopes, classificação dos dados, allowlist de métodos, timeout, audit log e limite de taxa.


## Propriedade e autoridade

O registry de skills do GUBERN não concede acesso por si só. Uma skill pode instruir um
agente a usar uma ferramenta, mas a autorização efetiva é validada pelo gateway e pelo
servidor de destino em cada chamada. Skills não podem conter credenciais nem instruções que
contornem escopos, confirmação humana ou isolamento entre workspaces.
