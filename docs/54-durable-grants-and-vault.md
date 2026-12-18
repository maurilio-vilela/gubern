# 54 — Grants duráveis, prova do aprovador e interface de vault (GUB-012/GUB-013 Fatia 2)

- **Estado:** implementado localmente: grants persistidos no Event Ledger com replay,
  invalidação entre processos, assinatura Ed25519 do aprovador humano e interface de vault que
  falha fechado. Sem cofre cifrado real, OAuth, MCP, rede nem CLI. `GUB-012` e `GUB-013`
  permanecem parciais.
- **ADR:** [ADR-0040](adr/ADR-0040-durable-grants-approver-proof.md)
- **Continua:** [docs/48](48-connector-grants-design.md) §5 itens 1 e 2 e a prova de identidade
  aprovadora que a Fatia 1 deixou de fora; [docs/44](44-authorization-gateway-design.md)
  (gateway); [docs/18](18-event-ledger.md) (ledger); [ADR-0004](adr/ADR-0004-runtime-and-credential-boundaries.md).

## 1. Problema

Na Fatia 1 o registro de grants vivia na memória de um processo: um reinício perdia emissões e
revogações, uma revogação em um processo não chegava ao cache do gateway em outro, e a
aprovação humana era só um campo `approved_by` que qualquer processo podia preencher. Também
não havia ponto definido para transformar `secret_ref` em segredo.

## 2. Módulos

| Módulo | Papel |
|---|---|
| `src/durable-connector-grants.ts` | `DurableConnectorGrantStore`: o Event Ledger é a fonte da verdade; emissão e revogação gravam primeiro e aplicam por replay; `sync()` antes de cada decisão. |
| `src/approver-signature.ts` | Registro de aprovadores (chaves públicas Ed25519), assinatura e verificação da aprovação de emissão. |
| `src/secret-vault.ts` | `SecretVault`, `SecretLease` redigido, `UnavailableSecretVault` (padrão), `InMemorySecretVault` (testes) e `resolveGrantSecret`. |
| `src/connector-grants.ts` | Ganha `checkIssue` (avaliar sem gravar), `get`, `restoreIssued` e `restoreRevoked`; regras da Fatia 1 inalteradas. |

## 3. Persistência no Event Ledger

- `connector.grant.issued`: todos os campos do registro, com `secret_ref` gravado como
  `vault_ref` (o ledger recusa chaves de payload com `secret`; o valor é só a referência opaca),
  mais `approval_id`, `approved_by`, `approved_at`, `approval_expires_at`, `approver_key_id` e
  `approval_signature`. Idempotency key `connector-grant-issued:<grant_id>`.
- `connector.grant.revoked`: `grant_id`, `issuance_hash`, `revoked_at`, `revoked_by`, `reason`.
  Idempotency key `connector-grant-revoked:<grant_id>`.
- A emissão só entra na memória depois de gravada; uma falha de gravação devolve
  `persistence_failed` sem estado parcial. Duas emissões concorrentes do mesmo `grant_id` são
  serializadas pela idempotency key: a segunda vira `already_issued` (mesmo hash) ou
  `grant_conflict`.
- Expiração não é gravada: deriva do relógio e de `expires_at`, igual em todos os processos.

## 4. Replay e invalidação entre processos

`sync()` lê e verifica o ledger inteiro (cadeia de hash) e aplica os eventos após a última
sequência vista. Se o ledger não verifica, ou se o prefixo já sincronizado mudou, `sync()` lança
erro e nenhuma decisão é tomada (fail-closed). Uma revogação aplicada no replay notifica os
consumidores registrados em `onInvalidate`, como `gateway.revokeGrant`, então outro processo
invalida o próprio cache no próximo `sync()`. O contrato do chamador é sincronizar antes de cada
decisão: entre um `sync()` e a decisão, uma revogação ainda não lida não é vista.

Um `connector.grant.issued` só é aceito no replay se:
1. o hash recalculado da emissão bate com `issuance_hash` da aprovação;
2. o `workspace_id` do evento é o da emissão e o aprovador não é o próprio agente;
3. a assinatura verifica com a chave do registro, do mesmo `approver_id`, não revogada antes de
   `recorded_at`;
4. `recorded_at` está dentro da janela da aprovação.

Eventos que falham ficam em `rejections` (sequência, tipo, grant e motivo) e não entram no
estado; não travam o resto do replay. Revogação não exige assinatura: revogar só reduz acesso.

## 5. Prova do aprovador

- Mensagem assinada: `gubern.grant-approval.v1:` + SHA-256 canônico da aprovação inteira, que
  já fixa o hash exato da emissão. Qualquer campo alterado invalida a assinatura.
- Registro JSON: `{ "version": 1, "approvers": [{ "approver_id", "key_id",
  "public_key_spki_base64", "revoked_at" }] }`, só Ed25519, `key_id` único. Uma chave com
  `revoked_at` continua validando apenas o que foi gravado antes dessa data.
- A chave privada fica com o humano. Assinatura com OpenSSL 3 (verificada contra o módulo):
  `openssl pkeyutl -sign -rawin -inkey approver.pem -in message.bin -out signature.bin`, com
  `message.bin` produzido por `grantApprovalSigningMessage`. Chave pública para o registro:
  `openssl pkey -in approver.pem -pubout -outform DER | base64 -w0`.
- O registro precisa ficar fora do alcance de escrita dos agentes (por exemplo um arquivo do
  dono, só leitura para o processo do GUBERN). O GUBERN recebe o registro já carregado e não
  verifica permissões de arquivo nesta fatia.

## 6. Vault

`resolveGrantSecret(grants, vault, grant_id, workspace_id)` sincroniza o registro, exige grant
existente, do mesmo workspace e com status `active`, e só então chama `vault.resolve(secret_ref,
escopo)`. O valor vem num `SecretLease`: só é entregue dentro de `use()`, aparece como
`[redacted]` em `JSON.stringify`, `String()` e `inspect`, e é zerado em `dispose()`. O vault
padrão é `UnavailableSecretVault`, que recusa tudo com `vault_unavailable`. O
`InMemorySecretVault` prende cada referência a workspace e domínio e existe para testes.

## 7. Testes

- `test/durable-connector-grants.test.ts` (10): persistência e reinício; emissão sem assinatura
  válida não grava nada; regras do motor mantidas; revogação por outra instância invalida o
  cache do gateway após `sync()`; revogação gravada por **outro processo do sistema** chega a
  este; replay rejeita eventos injetados (escopo ampliado, assinatura reaproveitada, assinatura
  nula, chave fora do registro); chave revogada; conflito de `grant_id`; ledger reescrito e
  ledger corrompido falham fechado.
- `test/approver-signature.test.ts` (4) e `test/secret-vault.test.ts` (4).
- `test/connector-grants.test.ts`: +1 para `checkIssue`/`restore*`.

## 8. Limites e próximas fatias

- `sync()` incremental em memória e checkpoint persistido verificável entregues pelo
  [ADR-0051](adr/ADR-0051-grants-sync-incremental-index.md) (Fases 0–2, evidência empírica em
  30.000 eventos / 15,43 MiB: no-op `796,12 ms → 0,35 ms`, abertura fria `1.082,02 ms → 8,13 ms`)
  e [ADR-0054](adr/ADR-0054-grants-sync-persisted-checkpoint.md), com aprovação do operador em
  2026-12-17 (gate GUB-012). O limite de 16 MiB do ledger e a re-verificação Ed25519 por grant
  seguem inalterados.
- Revogação não autentica o autor (`revoked_by` é declarado); só reduz acesso.
- O `HumanApproval` das ações no gateway (docs/44) ainda não usa assinatura; o mesmo registro
  pode ser aplicado lá numa próxima fatia.
- Cofre cifrado real (ADR-0004), OAuth, MCP/API, health check e comandos `gubern grant ...`
  (dependem de `src/cli.ts`) continuam pendentes.
