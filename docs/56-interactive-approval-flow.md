# 56 — Fluxo de aprovação interativa vinculada (GUB-012/GUB-013 Fatia 3)

- **Status:** implementado como módulo local (`src/approval-flow.ts`), sem CLI, rede ou UI.
- **Decisão:** [ADR-0043](adr/ADR-0043-interactive-approval-flow.md).
- **Relacionados:** [docs/44](44-authorization-gateway-design.md) (gateway e `action_hash`),
  [docs/54](54-durable-grants-and-vault.md) (grants duráveis e registro de aprovadores Ed25519),
  [docs/55](55-remote-control-plane-design.md) (eventos que o Control Plane vai transmitir).
- **Origem dos padrões:** dossiê `refs/abacusai-bot-gubern-dossier.md` §2.5, §2.6 e N6-N8 (linhagem do
  pedido e conjunto fechado de decisões, reimplementados em clean-room; os antipadrões foram invertidos).

## 1. Problema

O gateway (docs/44) aceita uma `HumanApproval` vinculada ao `action_hash`, mas não define como o
pedido chega ao humano, como a resposta é validada nem como a mesma aprovação deixa de servir
depois de usada. Sem isso, uma aprovação pode ser reaproveitada até vencer, uma resposta pode
chegar para um pedido de outra sessão ou de um processo que já reiniciou, e uma decisão L4 não tem
prova de quem a deu.

## 2. Ciclo de vida

| Evento no Event Ledger | Quem grava | Chave de idempotência | Efeito |
|---|---|---|---|
| `approval.requested` | agente/runtime | `approval-requested:<id>` | pedido `pending` com vínculo, linhagem e validade (30 s a 15 min) |
| `approval.decided` | humano (via ferramenta do dono) | `approval-decided:<id>` | `approved` (com `action_hash`) ou `denied`; uma única vez |
| `approval.consumed` | gateway, ao executar | `approval-consumed:<id>` | `consumed`; uso único entre processos |
| `approval.expired` | gateway/varredura | `approval-expired:<id>` | `expired`; só depois da validade |

Estados: `pending → approved → consumed`, `pending → denied`, `pending|approved → expired`. Não há
"permitir sempre" nem "para esta sessão": cada execução L3/L4 pede e consome a sua aprovação.

## 3. Regras (fail-closed)

1. **Vínculo sem segredo.** O pedido guarda `binding_hash` = SHA-256 canônico de pedido, política,
   grant e payload (`authorizationBindingHash`), além de metadados para o card (workspace, domínio,
   risco, recurso, ferramenta, operação, agente). Grant e payload nunca vão para o ledger.
2. **Linhagem.** O pedido fixa `session_id`, `incarnation` (identidade do processo que pediu) e
   `turn_seq`. A decisão precisa trazer a mesma linhagem; resposta para outra sessão, para um
   processo reiniciado ou para outro turno é recusada (`lineage_mismatch`).
3. **Mesma ação.** Quem decide reapresenta pedido, política e grant; o vínculo recalculado precisa
   ser idêntico (`binding_mismatch`). A aprovação concedida é a `HumanApproval` do gateway, com o
   `action_hash` completo do docs/44 e validade igual à do pedido.
4. **Sem autoaprovação.** O agente que pediu não decide (`self_approval`).
5. **L4 assinado.** Aprovar L4 exige assinatura Ed25519 de um aprovador do registro (o mesmo do
   ADR-0040) sobre `gubern.action-approval.v1:` + hash canônico de `{approval_request_id,
   binding_hash, expires_at, risk_level, workspace_id, resource, decision, approved_by}`. O replay
   verifica de novo: decisão L4 injetada no ledger sem a chave do humano é rejeitada. Negar não exige
   assinatura.
6. **Uma decisão, um uso.** A chave de idempotência do ledger torna a decisão e o consumo atômicos
   entre processos: dois consumidores simultâneos produzem exatamente um `consumed`. Consumo exige
   o `action_hash` exato aprovado.
7. **Validade finita.** No máximo 15 min, sem "zero = infinito". Depois do prazo, decidir ou consumir
   grava `approval.expired` e falha (`approval_expired`). Prazos são conferidos com instantes do
   próprio payload; o `recorded_at` do ledger só decide revogação de chave do aprovador.

## 4. Limites e próximos passos

- Uma decisão L3 gravada diretamente por quem tem escrita no ledger é aceita no replay (L3 não exige
  assinatura); a escrita no ledger continua sendo fronteira de confiança, como no ADR-0040.
- Fora desta fatia: comandos de CLI (`src/cli.ts`, Trilha A), card de aprovação (GUB-020), transmissão
  pelo Control Plane (GUB-016 Fatia 3) e ligação automática `request → decide → consume` dentro do
  adapter de runtime.
