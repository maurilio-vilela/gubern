# ADR-0047 — Agente em execução propõe delegações por arquivo no worktree, aplicadas conforme o perfil

- **Status:** Aceita
- **Data:** 2026-12-17
- **Contexto:** completa a delegação de ADR-0045 (docs/58 §3) com o lado do agente em execução.
  Implementação em `src/delegation-proposals.ts`; contrato em docs/58 §13.

## Contexto

O `DelegationBook` já aplica as regras de delegação: hierarquia, risco e orçamento que só descem e
fan-out limitado. Faltava um caminho para um agente em execução pedir a delegação. O agente roda o
Claude Code dentro do sandbox, sem canal com o plano de controle, e só devolve um resultado no fim.
Um agente que leu conteúdo de fora também pode ter sido induzido, por prompt injection, a propor
trabalho que o dono não pediu.

## Decisão

- **Canal:** o agente grava propostas em `.gubern-proposals/delegations.json` no próprio worktree, no
  mesmo padrão do journal do worker. O protocolo `gubern.runtime.v2` e o worker não mudam.
- **Prompt:** só aparece quando o agente tem subordinados diretos ativos. Ele lista os subordinados e
  os limites da tarefa atual.
- **Leitura:** acontece ao fim de uma execução `succeeded` de tarefa de agente, em `run`, `retry`,
  `auto-retry` e no supervisor. O arquivo tem até 64 KiB, é aberto com `O_NOFOLLOW`, tem campos
  fechados, até 10 propostas e passa pelo portão de credencial.
- **Quem delega:** é sempre o agente responsável pela tarefa, decidido pelo plano de controle. O
  arquivo não tem campo `from_agent`.
- **Aplicação conforme o perfil:**
  - Com `external_content: none`, a proposta é aplicada na hora pelo `DelegationBook`, que confere
    os tetos de novo.
  - Em qualquer outro perfil, ela fica pendente até o dono patrocinador do agente aprovar ou recusar.
- **Registro:**
  - `agent.delegation_proposed`, com o agente como ator, e `agent.delegation_resolved`, com o
    sistema (aplicação automática) ou o dono como ator.
  - O ledger guarda só ids, risco, orçamento, modo e digest. O texto fica em arquivo 0600 sob o
    estado e o digest é conferido antes de delegar.
  - O id da proposta é derivado da tarefa mãe e do `request_id`, então um retry não duplica.
- **CLI:** `gubern delegation list|show|approve|reject --as <dono>`.

## Consequências

- **Autonomia:** um perfil sem conteúdo externo delega sozinho dentro dos tetos. Um perfil que lê
  conteúdo de fora delega só com o dono.
- **Garantia limitada:** o modo depende da declaração `external_content` do perfil, que não é
  verificada. A garantia é a mesma da memória no prompt (docs/58 §12).
- **Nada roda sozinho:** a tarefa filha nasce `queued` e só executa pelo caminho normal do runtime.
  O supervisor não inicia tarefas da fila.
- **Arquivo no worktree:** o arquivo de propostas fica no worktree da tarefa e entra no diff dela
  como o journal do worker.

## Alternativas recusadas

- **Frame novo no protocolo v2:** exigiria uma ferramenta dentro do Claude Code ou o worker
  interpretando a saída do modelo, uma superfície maior e mais frágil.
- **Interpretar o resumo do resultado:** texto livre, ambíguo e fácil de forjar por conteúdo externo.
- **Sempre aplicar ou sempre pedir aprovação:** sempre aplicar expõe à prompt injection; sempre pedir
  aprovação tira a autonomia dos perfis que não leem conteúdo externo.
