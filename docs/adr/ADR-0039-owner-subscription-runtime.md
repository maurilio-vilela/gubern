# ADR-0039 — Runtime por assinatura do dono no VPS (GUB-008)

- **Status:** Accepted (decisão do operador, 2026-12-16)
- **Documentos afetados:** [docs/51](../51-owner-subscription-runtime.md),
  [docs/02](../02-runtime-adapters.md), [docs/49](../49-provider-worker-egress-design.md),
  [docs/50](../50-provider-compatibility-spike.md),
  [ADR-0004](ADR-0004-runtime-and-credential-boundaries.md),
  [ADR-0038](ADR-0038-provider-worker-egress-policy.md)

## Contexto

`docs/50` recomendou chave de API da Console para o primeiro worker de classe B, com cobrança
por token separada da assinatura. O operador decidiu que a orquestração deve consumir os
limites das assinaturas, como o mission-control já faz localmente, e que o Claude Code deve
ser autenticado no VPS.

## Decisão

1. O primeiro provider da classe B é o Claude Code oficial, sem modificação, autenticado pela
   assinatura do dono com `claude auth login --claudeai`, feito pelo próprio dono, via SSH, sob
   um usuário Unix dedicado no VPS dele.
2. O GUBERN nunca lê, copia, persiste, registra ou transmite essa credencial; apenas executa o
   binário como o usuário dedicado. Isso mantém o sentido de ADR-0004 (o orquestrador não
   custodia sessões de CLI) e o estende: a identidade interativa do dono pode residir no VPS
   do dono.
3. Uso restrito a dono único, workspaces `gubern_owner`, sem pool, rotação, compartilhamento,
   exposição como endpoint de modelo ou disparo por tenants/clientes.
4. Limite da assinatura atingido pausa a tarefa; não há fallback automático para chave de API
   ou outra conta.
5. Egress controlado por host (proxy CONNECT ou firewall por UID); o avaliador de ADR-0038
   ganha um modo CONNECT.
6. `claude setup-token` não é usado por padrão; a chave de API da Console vira perfil opcional
   com aprovação explícita.

## Consequências

- Custo marginal zero dentro da quota; o teto passa a ser a quota e o tempo, medidos por
  `usage` e número de execuções.
- `--bare` não pode ser usado; o `HOME` do usuário dedicado precisa ser mínimo e versionado
  para evitar hooks, plugins e instruções não controlados.
- Risco residual de termos aceito pelo operador e revisto a cada mudança das políticas dos
  fornecedores; risco de comprometimento do VPS tratado como risco de conta.
- O mesmo perfil se aplica ao Antigravity; o OpenCode não usa a assinatura da Anthropic.
- A classe B continua bloqueada até as condições de `docs/51` §9.

## Registro de implementação (2026-12-16)

Implementado e provado no VPS do dono para o perfil Claude Code (GUB-008 Fatias 1–8): prova e
checklist em [docs/53](../53-owner-runtime-phase-proof.md). Esta nota não altera a decisão.
