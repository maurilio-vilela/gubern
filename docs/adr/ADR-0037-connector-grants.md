# ADR-0037 — Ciclo de vida local de connector grants (GUB-012 Fatia 1)

- **Status:** Accepted
- **Date:** 2026-12-15
- **Documentos afetados:** [docs/48](../48-connector-grants-design.md),
  [docs/08](../08-authority-and-mcp-access.md), [docs/44](../44-authorization-gateway-design.md),
  [ADR-0004](ADR-0004-runtime-and-credential-boundaries.md),
  [ADR-0016](ADR-0016-local-connector-metadata-catalog.md),
  [ADR-0035](ADR-0035-authorization-gateway.md)

## Contexto

O catálogo de conectores é metadata-only e o Authorization Gateway decide sobre grants
recebidos prontos. Não havia regra executável para emitir, revogar ou expirar um grant, nem
para propagar revogação aos caches de decisão. Vault, OAuth, MCP e rede exigem aprovação L4
própria e não fazem parte desta decisão.

## Decisão

1. Um registro local em memória (`ConnectorGrantStore`) é a única origem dos grants entregues
   ao gateway nesta fatia. Ele guarda apenas metadados e `secret_ref` opaco; nunca recebe,
   resolve ou devolve um segredo.
2. Emitir um grant é mudança de controle de acesso e exige confirmação humana vinculada ao
   SHA-256 canônico da emissão (janela ≤ 1 h). O agente beneficiário não pode aprovar o
   próprio grant.
3. O grant precisa casar com o conector do catálogo (id, status `proposed`, workspace e
   domínio de autoridade). Validade máxima de 30 dias; renovação usa novo `grant_id`.
4. Revogação e expiração são terminais e notificam listeners de invalidação antes do retorno;
   falha de listener não desfaz a revogação. O gateway também nega grants revogados ou vencidos
   independentemente do listener.
5. A entrega ao gateway é sempre por workspace (`gatewayGrants(workspace_id)`).
6. A auditoria é append-only e não contém `secret_ref`, segredo nem payload.

## Consequências

- O gateway passa a ter uma fonte de grants com aprovação, vínculo de catálogo e invalidação
  explícita, ainda sem efeitos externos.
- O registro e a auditoria vivem só no processo; persistência, invalidação entre processos,
  vault e OAuth ficam para fatias seguintes, cada uma com aprovação própria.
- A identidade aprovadora é um ID declarado; a prova criptográfica dessa identidade continua
  pendente (mesma limitação da Fatia 1 do GUB-013).
- `GUB-012` permanece parcial.
