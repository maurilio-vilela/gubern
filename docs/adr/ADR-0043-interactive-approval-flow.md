# ADR-0043 — Aprovação interativa vinculada, durável e de uso único (GUB-012/GUB-013 Fatia 3)

- **Status:** Aceita
- **Data:** 2026-12-16
- **Contexto:** desenho em [docs/56](../56-interactive-approval-flow.md); complementa ADR-0035 (gateway) e
  ADR-0040 (grants duráveis e aprovador Ed25519).

## Contexto

O gateway valida uma confirmação humana vinculada ao `action_hash`, mas faltava o fluxo que a
produz: pedido, resposta, prova de quem aprovou e garantia de que a mesma aprovação não serve duas
vezes. Agentes de referência auditados aprovam por id de pedido sem hash dos argumentos, oferecem
"permitir sempre" e aceitam espera infinita; nada disso é aceitável aqui.

## Decisão

1. O Event Ledger registra `approval.requested`, `approval.decided`, `approval.consumed` e
   `approval.expired`; o estado é reconstruído por replay em `DurableApprovalFlow`.
2. O pedido guarda só o hash de vínculo (pedido + política + grant + payload), a linhagem
   (`session_id`, `incarnation`, `turn_seq`) e metadados de exibição.
3. A decisão exige a mesma linhagem, o mesmo vínculo recalculado e decisor diferente do agente;
   aprovar L4 exige assinatura Ed25519 de aprovador registrado, verificada também no replay.
4. A aprovação gera a `HumanApproval` do gateway; o consumo é de uso único por `action_hash` exato,
   garantido pela chave de idempotência do ledger.
5. Validade de 30 s a 15 min, sem "permitir sempre", sem espera infinita.

## Consequências

- O Control Plane (ADR-0041/0042) pode transmitir `approval.requested` e devolver a decisão sem
  inventar formato próprio.
- CLI, card de UI e ligação automática no adapter ficam para frentes seguintes.
- Decisão L3 forjada por quem já escreve no ledger não é detectável; L4 é.
