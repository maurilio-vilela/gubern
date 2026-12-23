# 61 — Mapa CLI/Vault/Grants ↔ Authorization Gateway (GUB-013, AG-17)

- **Status:** aprovado para implementação local pelo operador em 2026-12-22 (GUB-013 — ligação local entre `AuthorizationGateway`, `DurableConnectorGrantStore`, `FileSecretVault` e `DurableApprovalFlow`, com cabeamento na CLI após `C9-18` na `main`).
- **ADR:** [ADR-0035](adr/ADR-0035-authorization-gateway.md), [ADR-0040](adr/ADR-0040-durable-grants-approver-proof.md), [ADR-0043](adr/ADR-0043-interactive-approval-flow.md), [ADR-0046](adr/ADR-0046-encrypted-file-vault.md), [ADR-0050](adr/ADR-0050-vault-master-key-rotation.md).
- **Relacionados:** [docs/44](44-authorization-gateway-design.md) (motor local e matriz X1–X12), [docs/54](54-durable-grants-and-vault.md) (grants duráveis e vault), [docs/56](56-interactive-approval-flow.md) (aprovação interativa vinculada).

## 1. Objetivo

Mapear de forma fechada quais comandos da CLI usam grants ou o cofre cifrado (`FileSecretVault`) e exatamente qual decisão do `AuthorizationGateway` (`domain`, `operation`, `risk_level`, `resource`, `scope` e aprovação humana L3/L4) cada operação exige antes de tocar qualquer segredo ou grant.

## 2. Mapa fechado de comandos CLI que tocam grants ou cofre

| Comando CLI | Superfície / Módulo | Domínio (`AuthorityDomain`) | Operação | Piso de risco | Recurso / Escopo exigido | Aprovação humana vinculada |
|---|---|---|---|---|---|---|
| `gubern vault init-key <path>` | `FileSecretVault` (setup local fora do estado) | `gubern_owner` | `write` | `L4` | `vault:master-key` / `vault.key.create` | Operador local (console do dono; nunca agente) |
| `gubern vault list [--output json]` | `FileSecretVault.list()` (somente metadados) | `gubern_owner` | `read` | `L1` | `vault:entries` / `vault.metadata.read` | Não (somente metadados, zero valor em claro) |
| `gubern vault generate <ref> --workspace <ws> --domain <d> --as <dono>` | `FileSecretVault.generate()` | `<d>` (`tenant` \| `product_master` \| `gubern_owner`) | `write` | `L4` | `vault:<ws>:<ref>` / `vault.secret.write` | Obrigatória **L4** (`explicit_human_approval` + ação vinculada; nunca agente) |
| `gubern vault remove <ref> --as <dono>` | `FileSecretVault.remove()` | domínio da entrada | `write` | `L4` | `vault:<ws>:<ref>` / `vault.secret.delete` | Obrigatória **L4** (`explicit_human_approval` + ação vinculada; nunca agente) |
| `gubern vault rotate <new-key> --as <dono> --confirm-rotate yes` | `FileSecretVault.rotateMasterKey()` (ADR-0050) | `gubern_owner` | `write` | `L4` | `vault:master-key` / `vault.key.rotate` | Obrigatória **L4** (`explicit_human_approval` + confirmação explícita; nunca agente) |
| `gubern routine serve [--port <n>]` (resolução de segredo de webhook) | `openRoutineWebhookVault` / `handleRoutineWebhook` | `tenant` | `read` | `L1` | `routine-webhook/<routine_id>` / `routine.webhook.verify` | Não (leitura de escopo fixo `connection_id: 'routine-webhook'`, `domain: 'tenant'`, `SecretLease` zerado em `dispose()`) |
| `gubern grant issue` / emissão de grant durável (AG-18/AG-20) | `DurableConnectorGrantStore.issue()` | `<domain>` da conexão | `write` | `L4` | `grant:<ws>:<connection_id>` / `grant.issue` | Obrigatória **L4** assinada Ed25519 por `ApproverRegistry` (ADR-0040); nunca agente |
| `gubern grant revoke` / revogação de grant durável (AG-18/AG-20) | `DurableConnectorGrantStore.revoke()` | `<domain>` da conexão | `write` | `L2` | `grant:<ws>:<grant_id>` / `grant.revoke` | Não (revogação só reduz acesso e dispara invalidação imediata do cache do gateway) |
| `gubern grant authorize` / resolução autorizada via adaptador (AG-18/AG-19/AG-20) | `AuthorizationVaultAdapter.authorizeAndResolve()` | `<domain>` do pedido | `read` \| `write` | `L0..L4` (conforme regra/piso) | `<resource>` / `<scope>` reduzido pela política | **L3:** `human_approval` vinculada ao `action_hash`; **L4:** `explicit_human_approval` vinculada + assinatura Ed25519 (`DurableApprovalFlow` + `ApproverRegistry`); **nunca** agente |

> Nota: comandos de Context Bridge assinados (ADR-0053 Fase 2, `DurableBridgeProducerRegistry`) continuam não concedendo acesso a grants ou segredos: `producer_verified` é diagnóstico de autoria e nunca substitui uma decisão `allowed` do `AuthorizationGateway`.

## 3. Contrato de integração do adaptador (`AuthorizationVaultAdapter`, AG-18/AG-19)

1. **Ordem estrita (fail-closed):**
   1. `grants.sync()` antes de cada decisão (se o ledger estiver adulterado ou truncado, lança erro e nega sem tocar no cofre).
   2. Revogações aplicadas no replay invalidam imediatamente o cache do `AuthorizationGateway` via `grants.onInvalidate((grantId) => gateway.revokeGrant(grantId))`.
   3. Para ações **L3/L4**, exige aprovação humana vinculada (`action_hash` exato da ação, política, grant e payload) consumida uma única vez via `DurableApprovalFlow` — e em **L4** com assinatura Ed25519 verificada contra `ApproverRegistry`; qualquer aprovação cujo aprovador seja o próprio agente ou ator do tipo `agent` é **sempre negada**.
   4. `gateway.authorize(...)` decide com o snapshot sincronizado de grants ativos. Se `decision.allowed !== true`, retorna imediatamente sem abrir nem chamar o cofre (`vault_resolved: false`).
   5. Somente quando `decision.allowed === true`, resolve o `SecretLease` via `vault.resolve(grant.secret_ref, { grant_id, connection_id, workspace_id, domain })`, executa o callback de consumo controlado (`use(secret)`) e zera o buffer em `finally` (`lease.dispose()`).
2. **Proibição de vazamento:** nenhum segredo em claro, chave privada ou token aparece na decisão, no erro ou na trilha de auditoria.
3. **Matriz X1–X12:** todas as 12 linhas de `docs/44` §5 são exercitadas diretamente sobre o adaptador conectado ao `DurableConnectorGrantStore` + `FileSecretVault` temporário (AG-18), provando que nenhuma negação toca o cofre.

## 4. O que permanece fora de escopo (`PENDENTE DE APROVAÇÃO HUMANA`)

- OAuth real, chamadas MCP/API externas, egress de rede, grants reais de produção ou leitura de cofres/chaves reais do usuário.
- Qualquer aprovação automática por agente para L3/L4 ou auto-elevação de política/orçamento.
- Cabeamento na CLI (`src/commands/`) permanece bloqueado até `C9-18` pousar na `main` (AG-20).
