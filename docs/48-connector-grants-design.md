# 48 — Connector grants: desenho e Fatia 1 local (GUB-012)

- **Estado:** Fatia 1 implementada: ciclo de vida local, em memória, de connector grants
  (emissão aprovada por humano, revogação, expiração, invalidação e auditoria), sem vault,
  OAuth, MCP, rede, CLI ou resolução de segredo. `GUB-012` permanece parcial.
- **ADR:** [ADR-0037](adr/ADR-0037-connector-grants.md)
- **Depende de:** [docs/08](08-authority-and-mcp-access.md) (grants, revogação, controles
  obrigatórios), [ADR-0004](adr/ADR-0004-runtime-and-credential-boundaries.md) (só referências
  de credencial em vault cifrado), [ADR-0016](adr/ADR-0016-local-connector-metadata-catalog.md)
  (catálogo metadata-only) e [docs/44](44-authorization-gateway-design.md) /
  [ADR-0035](adr/ADR-0035-authorization-gateway.md) (gateway que consome os grants).

## 1. Problema

O catálogo de conectores (ADR-0016) descreve conexões sem autenticação, e o Authorization
Gateway (GUB-013 Fatia 1) decide sobre grants declarativos recebidos prontos. Falta a peça
entre os dois: quem cria um grant, sob qual aprovação, com quais vínculos, e como a remoção,
a revogação e a expiração chegam aos caches de decisão de forma explícita.

## 2. Escopo da Fatia 1

Entregue em `contracts/connector-grant.schema.json`, `src/connector-grants.ts` e
`test/connector-grants.test.ts`:

- `ConnectorGrantStore` em memória com `issue`, `revoke`, `revokeConnection`, `sweepExpired`,
  `statusOf`, `gatewayGrants(workspace_id)`, `onInvalidate` e `auditLog`.
- `grantIssuanceHash` (SHA-256 canônico, o mesmo `authorizationPayloadHash` do gateway) e
  `createGrantIssuanceApproval` para a confirmação humana vinculada.

Fora da Fatia 1 (frente própria e aprovação aplicável): vault/cofre real e resolução de
`secret_ref`; OAuth (consentimento, troca de código, refresh, rotação no provider); MCP/API
reais e qualquer rede/egress; persistência do registro e da auditoria; prova criptográfica
da identidade aprovadora; comandos/flags em `src/cli.ts`; health check de conexão;
invalidação entre processos; GUB-008 e GUB-016.

## 3. Regras do motor

| Regra | Comportamento (fail-closed) |
|---|---|
| Forma | Campos exatos; IDs, timestamps UTC canônicos com milissegundos e scopes validados; qualquer desvio → `invalid_issuance`. |
| Segredo em claro | Qualquer valor com aparência de segredo em `secret_ref`, `issuer`, `audience` ou `resource` → `plaintext_secret_denied`; campo extra (ex.: `access_token`) → `invalid_issuance`. Só `secret_ref` opaco é aceito. |
| Catálogo | `connection_id` = `id` do conector; conector `deprecated` → `connector_deprecated`; workspace diferente → `workspace_mismatch`. |
| Domínio | Conector `gubern_owner` só emite grant `gubern_owner` sem tenant; conector `product_workspace` emite `tenant` (com `tenant_id`) ou `product_master` (sem `tenant_id`). Qualquer outra combinação → `domain_mismatch`. ADMIN de tenant nunca vira Master: são domínios e grants distintos. |
| Validade | `expires_at > not_before`, janela ≤ 30 dias, e não pode estar vencida na emissão → `validity_invalid`. Renovação = novo `grant_id`. |
| Aprovação | Emissão é mudança de controle de acesso: exige confirmação `approver_type: human` com `issuance_hash` igual ao hash canônico da emissão, janela ≤ 1 h, `approved_at` não futuro. Ausente → `approval_required`; divergente → `approval_invalid`; vencida → `approval_expired`. Mudar qualquer campo invalida a aprovação. |
| Auto-emissão | `approved_by == agent_id` → `self_issuance_denied` (o agente não concede a si mesmo). |
| Idempotência | Mesmo `grant_id` com mesmo hash → `already_issued` (não reativa grant revogado); hash diferente → `grant_conflict`. |
| Revogação | Terminal e idempotente (`already_revoked`). Motivos fechados: `operator_request`, `security_incident`, `connector_removed`, `policy_change`, `rotation`. Os listeners são chamados antes do retorno; falha de listener não desfaz a revogação e é contada em `invalidation_failures`. |
| Remoção de conexão | `revokeConnection` revoga todos os grants ativos daquela conexão, e só deles. |
| Expiração | `sweepExpired` notifica cada grant vencido uma única vez. Mesmo sem sweep, o gateway nega com `grant_expired`. |
| Isolamento | `gatewayGrants` exige um `workspace_id` e devolve só grants daquele workspace, no formato exato do gateway; grants de outro workspace/tenant nunca aparecem. |
| Auditoria | Append-only, congelada, com operação, grant, conexão, workspace, ator, hash da emissão, resultado e motivo. Nunca contém `secret_ref`, segredo ou payload. |

Scopes do provider (`provider_scopes`) não são capacidades: o gateway continua reduzindo por
política interna (workspace, departamento, ferramenta, finalidade, leitura × escrita). O
teste de integração confirma que um grant com `customer.records.write` não autoriza escrita
quando a política só concede leitura.

## 4. Integração com o Authorization Gateway

`store.onInvalidate((id) => gateway.revokeGrant(id))` liga revogação/expiração à invalidação
explícita do cache de decisões do gateway. Teste: allow → cache hit → revogação →
`cacheEntryCount` 0 → `grant_revoked`.

## 5. Próximas fatias (não autorizadas)

Os itens 1 e 2 e a prova criptográfica da identidade aprovadora foram entregues na Fatia 2
([docs/54](54-durable-grants-and-vault.md), ADR-0040); o cofre cifrado real segue pendente.


1. Persistência append-only do registro e da auditoria em `.gubern/`, com recuperação após
   reinício e invalidação entre processos.
2. Interface de vault: resolução de `secret_ref` só no ponto de execução, sem devolver o valor
   ao agente; cofre cifrado conforme ADR-0004.
3. OAuth real por produto (FIRMVS/Dialogix Master e operacional separados), verificado contra a
   documentação oficial de cada destino, com aprovação L4 exata dos hosts.
4. Comandos CLI (`gubern grant issue/revoke/list`) quando `src/cli.ts` estiver livre.
