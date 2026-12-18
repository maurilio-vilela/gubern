# ADR-0019 — Proveniência local e avaliação de frescor do Event Ledger

**Estado:** Accepted  
**Data:** 2026-12-12

## Contexto

Uma linha do tempo futura precisa distinguir quando uma fonte observou um estado e quando
o GUBERN recebeu o evento. `recorded_at` sozinho não preserva proveniência upstream nem
permite avaliar idade do estado observado.

## Decisão

Eventos podem incluir `source_system`, `source_event_id`, `connection_id` e
`source_observed_at`. Os quatro campos são opcionais em conjunto, validados com formatos
de identificador restritos e timestamps parseáveis. `source_received_at` é gerado pelo
GUBERN. Os campos são cobertos pela hash do registro e duplicatas idempotentes precisam
coincidir na proveniência.

`gubern ledger freshness --stale-after <seconds>` escolhe a observação recebida mais
recentemente por workspace/sistema/conexão e compara `source_observed_at` com o relógio
local usando o limite passado pelo operador. Não assume um SLA universal.

## Consequências

- Produtores futuros podem preservar proveniência e timestamps sem sobrecarregar payloads.
- O ledger local pode apresentar idade observada e recebida sem acessar sistemas externos.
- A classificação não é prova de saúde, autenticidade ou sincronização; depende da
  identidade/autorização do produtor e da correção do relógio, ainda não implementadas. O
  desenho para os dois pontos está em
  [ADR-0053](ADR-0053-bridge-producer-identity-clock.md) (decisão aceita em 2026-12-17;
  Fases 0–1 autorizadas na Camada 8, Fases 2–3 adiadas para sessão supervisionada futura).
- Os registros antigos seguem válidos e não aparecem na lista de fontes até que tenham os
  campos completos.
- **Adendo Fase 1 (2026-12-18, ADR-0053):** eventos podem carregar `producer_id`
  declarado, independente do grupo de fonte; ele é coberto pela hash, duplicatas
  idempotentes precisam coincidir também nele e o frescor agrupa pelo par
  (produtor, fonte). Ausente projeta `producer_unverified`; presente,
  `producer_declared` — nunca verificado sem a Fase 2 (gate GUB-012).

## Referências

- [Event Ledger local](../18-event-ledger.md)
- [Proveniência e frescor das fontes](../31-event-source-freshness.md)
