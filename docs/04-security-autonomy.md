# 04 — Segurança, autonomia e governança

## Modelo de autonomia por risco

O usuário escolheu autonomia alta. Isso significa automatizar o fluxo normal de trabalho, não remover controles de ações irreversíveis.

| Nível | Ações | Política inicial |
|---|---|---|
| L0 — leitura | Ler docs permitidos, mapear código, análise e plano | Automático |
| L1 — reversível | Editar branch/worktree, gerar testes, documentação e rascunhos | Automático em sandbox |
| L2 — integração não produtiva | Criar branch/PR, executar CI e preparar release notes | Automático com checks obrigatórios |
| L3 — efeito externo | Publicar rede social, enviar campanha, e-mail, alterar CRM real, contratar/comprometer serviço | Aprovação humana antes de executar |
| L4 — crítico | Deploy de produção, migration destrutiva, movimentação de dinheiro, exclusão de dados, mudança de RBAC/secrets | Aprovação humana explícita; operações críticas com confirmação reforçada |

Políticas por workspace podem ser mais restritivas. Nunca permitir que o próprio agente eleve seu nível de autonomia ou altere a política que o governa.

## Controles técnicos
- Isolamento por workspace e `workspace_id` em todas as entidades de negócio.
- RBAC fail-closed: ausência/erro de política significa negar.
- Identidade de agente separada da identidade do usuário humano.
- Tokens de curta duração e escopos mínimos para MCP e workers.
- Secrets fora do prompt, dos logs e do contexto do modelo.
- Allowlist de comandos, executáveis, diretórios, hosts e ferramentas.
- Bloqueio padrão de `.env`, `*.pem`, chaves, credenciais e diretórios de sessão.
- Aprovação vinculada a hash do payload/ação, recurso-alvo, escopo e prazo de validade.
- Idempotency key em efeitos externos; ledger de execução e resultado.
- Auditoria append-only de prompt efetivo, modelo, versão de skill, tools usadas, diffs, testes e decisões.
- Limites de concorrência, tempo, memória, CPU, tokens e custo.

## Regras invioláveis dos projetos

### FIRMVS
- `companyId` deve vir da identidade autenticada, nunca de entrada arbitrária do cliente.
- Classificação E/T/M/T+E e ADR-005 precisam ser respeitados.
- RBAC fail-closed; rotas internas não podem ser expostas pelo edge proxy.
- JWT, revogação, refresh, idempotência, outbox e isolamento são tratados como controles de segurança, não como detalhes opcionais.
- Migrations devem seguir estratégia expand-only/zero-downtime onde aplicável; operações destrutivas requerem aprovação.

### Dialogix
- `companyId` sempre derivado da sessão autenticada; toda query/cache precisa ser tenant-aware.
- Escritas em `Ticket.updatedAt` fora de mensagem devem usar `{ silent: true }`.
- Integração WhatsApp exclusivamente pela camada `channels/` e adaptadores.
- `DESIGN.md` prevalece sobre skills de UI.
- Fuso horário do tenant aplicado em apresentação e regras temporais.

## Agentes revisores

O revisor é independente do executor e preferencialmente usa outro modelo/runtime. Para controles críticos, a revisão por LLM é adicional — nunca substitui testes determinísticos, lint, typecheck, SAST, testes de isolamento multi-tenant e branch protection.


## Domínios de autoridade

A autorização tem três domínios não intercambiáveis: Tenant/empresa, Master específico de
cada produto e GUBERN Owner. O Owner do GUBERN não vira automaticamente Master do FIRMVS
ou Dialogix. A role ADMIN de uma empresa não equivale a Master do SaaS. Consulte
[08 — Modelo de autoridade e acesso MCP](08-authority-and-mcp-access.md).
