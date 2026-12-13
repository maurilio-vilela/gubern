# ADR-0018 — Resumo local agregado do Event Ledger

**Estado:** Accepted  
**Data:** 2026-12-12

## Contexto

O comando `ledger list` retorna registros completos, incluindo metadados allowlisted. Uma
visão operacional frequente precisa de totais e distribuição sem repetir esses registros.
O resumo não deve sugerir autorização ou frescor de fontes externas.

## Decisão

Adicionar `gubern ledger summary [--workspace <id>]`. O comando valida a cadeia existente,
aceita filtros apenas para IDs declarados no registry, e emite somente total, faixa de
horários e contagens por tipo/workspace. Não inclui eventos ou campos de payload.

## Consequências

- A agregação é local e trabalha sobre o ledger limitado a 16 MiB.
- O comando não muda acesso, persistência, retenção, produtores ou verificabilidade.
- `ledger list` continua disponível e sem mudança de semântica; o resumo não é controle de
  acesso nem prova de sincronização/frescor.

## Referências

- [Event Ledger local](../18-event-ledger.md)
- [Resumo do Event Ledger](../30-event-ledger-summary.md)
