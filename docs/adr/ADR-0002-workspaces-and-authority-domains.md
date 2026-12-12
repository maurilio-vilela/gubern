# ADR-0002 — Workspaces e domínios de autoridade

- **Status:** Accepted as security boundary
- **Date:** 2026-12-12

## Contexto

GUBERN precisa trabalhar com FIRMVS, Dialogix e Escritório. O Escritório pode precisar de
informação e ações administrativas nos produtos, mas as identidades não podem ser
fundidas ou elevadas implicitamente.

## Decisão

Manter três domínios independentes: (1) Tenant/empresa; (2) Master específico do FIRMVS ou
Dialogix; (3) GUBERN Owner. Todo grant é vinculado ao produto, recurso OAuth, audience,
scopes e identidade de origem. O Context Bridge começa com leitura publicada e criação de
work request.

## Consequências

- Dialogix Master não administra FIRMVS e vice-versa.
- GUBERN Owner administra GUBERN e as conexões autorizadas, não os consoles dos produtos.
- A role ADMIN de empresa não implica Master do SaaS.
- O endpoint operacional e o endpoint Master de cada produto têm recursos/audiences e
  tokens separados.
- Ações de alto risco precisam de aprovação humana vinculada à operação exata.
