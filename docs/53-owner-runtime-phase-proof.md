# 53 — Prova de ponta a ponta do perfil de assinatura do dono (GUB-008)

- **Data:** 2026-12-16. **Host:** VPS `firmvs` (Ubuntu 24.04.5), preparado conforme `docs/52` §8–§9
  com aprovação do dono para cada conjunto de ações.
- **Perfil:** `claude-owner-subscription` (Claude Code 2.1.348, login `claude.ai` de assinatura feito
  pelo dono), worker `gubern-claude-worker` 0.1.0, runner `claude-owner` (protocolo v2).
- **Caminho:** `gubern runtime run`/`runtime retry` reais (`runCli`) com o
  `SandboxedNdjsonRuntimeAdapter` usando o `OwnerRuntimeExecutionHost` (`scripts/owner-runtime-task.mjs`),
  sandbox no modo dono, firewall por UID e proxy CONNECT por nome de host.
- **Workspace:** `gubern` (`authority_domain: gubern_owner`) apontando para um repositório de teste
  em `/srv/gubern-owner/repos/owner-sandbox`.

## 1. Cenários executados

| # | Cenário | Resultado observado |
|---|---|---|
| A | Tarefa L1 "criar `HELLO.md` com uma linha", `runtime run` | Sessão `4c203abc` v4 `succeeded` em 12,5 s; worktree só com `HELLO.md` = `hello from GUBERN` (mais o journal do worker); `Bash` negado sem pergunta (`denyInsteadOfPrompting`); uso persistido: 64.214 tokens de entrada (com cache), 364 de saída, `runtime_seconds` 12, estimativa do CLI 0,049 USD (sem cobrança por token na assinatura). |
| B | Segunda tarefa, processo do GUBERN morto com SIGKILL aos 6 s | Worker e CLI encerrados junto (`--die-with-parent`), nenhum processo remanescente; sessão `027275c4` não final; journal só com `started`. |
| C | `runtime recover --confirm-process-stopped yes` | Sessão `027275c4` → `interrupted`; evento `task.runtime.session.recovered`. |
| D | `runtime retry` sem remover o lock residual | Recusado: "Já existe uma execução runner para esta tarefa" (fail-closed). Lock removido manualmente após confirmar zero processos do usuário, conforme `docs/23`/`docs/35`. |
| E | `runtime retry --confirm-process-stopped yes --confirm-unknown-effects yes` | Tentativa 2 (`df93cac1`), mesmo `dispatch_id` e `effect_scope`; frame `reconciliation` com o efeito `unknown`; **não repetido** (249 ms, CLI não chamado, nenhum arquivo criado); `effect_attestation: contract worker`; evento `task.runtime.session.reconciled`. |

Egress (auditoria do proxy): o CLI abriu túneis só para `api.anthropic.com:443` e
`platform.claude.com:443`; tentativas de teste para `example.com` foram `policy_denied`. Do usuário
do runtime, acesso direto à internet, DNS direto, Ollama e demais serviços locais ficaram bloqueados.
Nenhum padrão de credencial (`sk-ant-`, `oauth`, `access_token`, `refresh_token`) aparece em
`.gubern/` do projeto.

## 2. Checklist `docs/42` §6 (contrato v2)

| # | Requisito | Evidência |
|---|---|---|
| 1 | `effect_scope` estável | Real: tentativas 1 e 2 da cadeia B–E com o mesmo `effect_scope` (`3f9d7eb3…`) e `dispatch_id`. |
| 2 | `effect_key` anunciada e validada | Real: cenário A anunciou a chave uma vez no `tool completed` e a ecoou em `effect_keys`; o adapter aceitou. Anúncio duplicado é recusado pelo adapter (motivo do `started` sem chave). |
| 3 | Journal antes do efeito | Real: cenário B deixou `started` gravado com fsync antes de qualquer efeito. |
| 4 | Desfecho depois do efeito | Real: cenário A gravou `completed` após o CLI terminar. |
| 5 | Reconciliação no início do retry | Real: cenário E emitiu `reconciliation` antes do `result`. |
| 6 | `completed` nunca re-executado | Teste local (`test/claude-worker.test.ts`); não exercitado em execução real (exigiria tentativa `interrupted` após `completed`). |
| 7 | `failed` re-executado uma vez | Teste local (`test/claude-worker.test.ts`); não exercitado em execução real. |
| 8 | `unknown` exige confirmações humanas | Real: retry só com as duas confirmações; o efeito `unknown` não foi repetido. |
| 9 | Frames inválidos fail-closed | Testes locais do worker (argumentos, request, estado prévio) e do adapter (contrato existente). |
| 10 | Sessão v4 e auditoria | Real: `schema_version` 4 nas três sessões; ledger com `started`, `recovered`, `reconciled`, `finished`. |
| 11 | `effect_attestation` como declaração | Real: `contract worker` na tentativa reconciliada; `none` nas demais. |
| 12 | Limite honesto | O GUBERN não lê o journal como prova; a reconciliação é declaração cooperativa do worker. |

## 3. Condições de desbloqueio (`docs/51` §9) e ADR-0038

1. VPS com usuário dedicado e login do dono: **cumprida** (`docs/52` §8).
2. Binário oficial, versão fixada, atualização desligada: **cumprida** (2.1.348 em
   `~/.local/bin`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`).
3. Proxy CONNECT ou firewall por UID: **cumprida, os dois** (proxy por nome de host e runtime sem
   rede própria além do proxy).
4. `HOME` mínimo versionado e montagem pelo bwrap: **cumprida**.
5. Pausa por limite, teto de turnos e métrica de uso: **cumprida** no processo (`OwnerQuotaGate`,
   uso persistido na sessão); persistência da quota entre processos e detecção do sinal de quota
   esgotada do CLI ficam pendentes.
6. Checklist com evidência real e aprovação: **cumprida** (seção 2, aprovação do dono nesta frente).

Custo verificável (ADR-0038/`docs/49` §5): para este perfil não há cobrança por token; o registro
é o uso de tokens e a estimativa do CLI, declarados como estimativa. A classe B fica **liberada só
para o perfil `claude-owner-subscription`** em workspaces `gubern_owner`; qualquer outro runtime ou
conta exige prova própria.

## 4. Limites e pendências

- `runtime run` pela CLI instalada ainda usa o adapter padrão; o host de dono entra pelo script até
  existir opção de CLI (depende de `src/cli.ts`, da Trilha A).
- Estado da quota em memória por processo; sinal de quota esgotada do CLI não verificado.
- Lock residual após crash exige remoção manual documentada.
- Antigravity sem worker nem preparo no VPS.
- Firewall verificado por detecção (loopback descartado), não por leitura das regras.
