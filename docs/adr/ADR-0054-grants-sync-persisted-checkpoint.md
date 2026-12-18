# ADR-0054 — Checkpoint persistido com âncora verificável para o `sync()` de grants duráveis (ADR-0051 Fase 2)

- **Status:** Aceita
- **Data:** 2026-12-17
- **Aceite:** 2026-12-17, pelo operador (aprovação registrada para a Fase 2 do ADR-0051 sob gate GUB-012, condicionada a este desenho próprio e à evidência empírica da Fase 0).
- **Contexto:** atende o requisito explícito do [ADR-0051](ADR-0051-grants-sync-incremental-index.md) §3 e §Rollout ("Fase 2 — checkpoint persistido: só com o desenho próprio aceito — formato, hash canônico do estado derivado, concorrência"). A medição da Fase 0 do ADR-0051 (Node.js v24.24.0, ledger até 15,43 MiB / 30.000 eventos) provou que o replay completo custa **1.082,02 ms** na abertura fria (`open()`) e **796,12 ms** (p95 **1.166,13 ms**) em cada `sync()` sem eventos novos. A Fase 1 elimina o custo repetido no mesmo processo; este ADR especifica o checkpoint descartável em disco para eliminar o custo de abertura fria em novos processos sem degradar a prova criptográfica do aprovador (ADR-0040).
- **Implementação:** implementação aprovada pelo operador em 2026-12-17 (gate GUB-012), junto da entrega do ADR-0051 em `src/durable-connector-grants.ts` e `test/durable-grants-incremental-sync.test.ts`.

## Contexto e modelo de adversário

O Event Ledger é append-only e encadeia `record_hash` de cada registro ao anterior (ADR-0018/ADR-0040): conferir o registro na sequência `N` compromete o prefixo `1..N`. Ainda assim, um checkpoint em disco em `<estado>/grants/sync-checkpoint.json` é estado derivado no mesmo diretório de estado:

1. **Adulteração do checkpoint (corrupção, truncamento ou edição sem chave do aprovador):** um atacante local que escreve no arquivo de checkpoint não pode forjar um grant que o replay completo rejeitaria.
2. **Mudança no registro de aprovadores (`ApproverRegistry`):** se o dono revogar uma chave de aprovador ou alterar o registro entre dois processos, um checkpoint gravado sob o registro antigo não pode ser reutilizado silenciosamente.
3. **Reescrita ou truncamento do ledger:** se o ledger foi encurtado, substituído ou reescrito, o checkpoint nunca pode ressuscitar um prefixo morto — a âncora no ledger tem de denunciar divergência ou forçar o replay completo.
4. **Limites honestos preservados:** quem tem acesso de escrita irrestrito ao diretório de estado local continua sujeito às fronteiras já declaradas no ADR-0040 (`docs/54` §5 — o registro de chaves fica fora do alcance dos agentes) e a suprimir eventos antes de chegarem ao processo; o checkpoint nunca é fonte da verdade e qualquer divergência resulta em descarte e replay completo.

## Decisão

### 1. Localização, permissões e natureza descartável

- **Caminho:** `<estado>/grants/sync-checkpoint.json`, sob diretório privado `<estado>/grants/` (`0700`, não-symlink, sem bits de grupo/outros) e arquivo regular `0600` (`nlink === 1`, sem symlink, teto de **8 MiB**).
- **Descartável por contrato:** ausência (`ENOENT`), permissão insegura, symlink, JSON corrompido, tamanho excessivo, `schema_version` desconhecida, `state_sha256` divergente, `registry_fingerprint` divergente, âncora incompatível ou falha de re-verificação de assinatura ⇒ **descartar o checkpoint em memória e executar o replay completo do Event Ledger**. Nenhuma leitura falha por checkpoint corrompido, e nenhum checkpoint corrompido é "reparado" em silêncio antes de um replay completo válido.

### 2. Formato do arquivo (`schema_version: 1`)

```json
{
  "schema_version": 1,
  "ledger_anchor": {
    "sequence": 30000,
    "record_hash": "<64 hex>",
    "anchor_offset": 16181970,
    "anchor_byte_length": 541,
    "synced_byte_offset": 16182511
  },
  "registry_fingerprint": "<sha256 hex canônico do ApproverRegistry>",
  "grants": [
    {
      "record": { "...": "ConnectorGrantRecord completo" },
      "proof": {
        "approval_id": "...",
        "approved_by": "...",
        "approved_at": "...",
        "approval_expires_at": "...",
        "approver_key_id": "...",
        "approval_signature": "...",
        "recorded_at": "..."
      }
    }
  ],
  "rejections": [
    { "sequence": 42, "event_type": "connector.grant.issued", "grant_id": "...", "reason": "..." }
  ],
  "state_sha256": "<sha256 hex canônico>"
}
```

- **`ledger_anchor`:** fixa exatamente qual registro do ledger encerra o prefixo resumido (`sequence >= 1`, `record_hash` 64 hex, `anchor_offset >= 0`, `anchor_byte_length >= 2`, `synced_byte_offset === anchor_offset + anchor_byte_length`, todos inteiros seguros).
- **`registry_fingerprint`:** `SHA-256` sobre a serialização canônica das chaves do `ApproverRegistry` ordenadas por `(approver_id, key_id)` contendo `{ approver_id, key_id, public_key_spki_base64, revoked_at }`. Qualquer adição, remoção ou revogação de chave muda o fingerprint e invalida o checkpoint anterior.
- **`grants`:** array ordenado estritamente por `record.grant_id` (sem duplicatas), contendo cada `ConnectorGrantRecord` derivado (ativo, expirado ou revogado) e a sua prova de emissão (`proof`) originalmente registrada no evento `connector.grant.issued` do ledger (metadados públicos já presentes no ledger, zero segredo).
- **Expiração temporal não é congelada:** o checkpoint persiste apenas os campos imutáveis/revogação do registro; o status efetivo (`pending`/`active`/`expired`/`revoked`) continua derivado dinamicamente na consulta contra o relógio atual (`now`).

### 3. Hash canônico do estado derivado (`state_sha256`)

- `state_sha256` é `SHA-256` UTF-8 sobre a serialização JSON canônica (chaves de objetos ordenadas recursivamente, idêntica a `canonicalJson` do gateway) do objeto fechado `{ schema_version: 1, ledger_anchor, registry_fingerprint, grants, rejections }`.
- Qualquer alteração em um único campo de âncora, fingerprint, grant ou prova muda `state_sha256` e força o descarte do checkpoint.

### 4. Regras de carregamento e verificação na abertura (`open()`)

Antes de aceitar um checkpoint em disco:

1. Validar arquivo e diretório (`0700`/`0600`, regular, `nlink === 1`, sem symlink, `<= 8 MiB`), conjunto fechado de campos e recalcular `state_sha256`.
2. Conferir `registry_fingerprint === fingerprint(registryAtual)`.
3. Inspecionar `<estado>/events/ledger.ndjson` (mesmas regras de segurança e teto de 16 MiB de `readEventLedger`):
   - Se o ledger tiver `size < synced_byte_offset`, descartar o checkpoint e cair para o replay completo (que detecta corrupção ou aplica o ledger real).
   - Ler exatamente `anchor_byte_length` bytes em `anchor_offset` no ledger, validar forma canônica e `hashRecord` da linha âncora e exigir `sequence === ledger_anchor.sequence` e `record_hash === ledger_anchor.record_hash`. Qualquer divergência ⇒ descartar o checkpoint e cair para o replay completo.
4. **Re-verificação criptográfica de emissão por grant (resposta à Questão Aberta 4 do ADR-0051):** para cada entrada em `grants`, recalcular `grantIssuanceHash` a partir do `record`, verificar `approved_by !== agent_id`, verificar a assinatura Ed25519 de `proof` contra o `ApproverRegistry` atual na data `proof.recorded_at` e conferir a janela `[approved_at, approval_expires_at)`. Falha em qualquer entrada ⇒ descartar o checkpoint inteiro e cair para o replay completo.
5. Somente após os passos 1–4 passarem integralmente, restaurar os grants no `ConnectorGrantStore` (incluindo revogações já registradas), posicionar o cursor incremental na âncora (`#lastSequence`, `#headHash`, `#anchorOffset`, `#anchorByteLength`, `#syncedByteOffset`, `#ledgerDev`, `#ledgerIno`) e imediatamente executar `sync()` para aplicar qualquer cauda nova após a âncora!

### 5. Gravação atômica e concorrência entre escritores

- **Quando gravar:** somente **depois** de um `sync()` bem-sucedido que avançou `#lastSequence` e notificou todos os listeners de invalidação (`onInvalidate`). Nunca gravar estado parcial ou antes da notificação.
- **Publicação atômica:** gravar em `<estado>/grants/.sync-checkpoint.<uuid>.tmp` (`wx`, `0600`, `fsync`), fechar, publicar com `rename` sobre `sync-checkpoint.json` e chamar `syncDirectory(<estado>/grants)`. Falha de escrita do checkpoint (ex: diretório somente leitura) não derruba o `sync()` já concluído em memória nem corrompe o checkpoint anterior.
- **Concorrência entre processos:** antes de renomear, se já existir um checkpoint válido em disco com `ledger_anchor.sequence >= this.#lastSequence`, não sobrescrever desnecessariamente. Ainda que uma corrida residual faça um processo atrasado publicar um checkpoint de sequência `M < N`, o próximo processo valida a âncora em `M` (válida no ledger append-only) e sincroniza incrementalmente a cauda `(M, N]` — corretude preservada sem precisar de lock extra no checkpoint.

## Consequências

- A abertura fria (`DurableConnectorGrantStore.open`) sobre um ledger de 30.000 eventos / 15,43 MiB deixa de reler e re-hashear o arquivo inteiro, caindo da casa de ~1 s para poucos milissegundos (ler 1 checkpoint compacto + 1 linha âncora + verificar assinaturas Ed25519 apenas dos grants existentes + ler cauda nova, se houver).
- A segurança criptográfica da emissão (ADR-0040) é **100% preservada**: nenhum grant entra no estado em memória sem assinatura Ed25519 válida verificada contra o `ApproverRegistry` atual.
- Rejeições históricas anteriores ao checkpoint são preservadas como metadado (`rejections`, coberto por `state_sha256`), mantendo paridade integral de observabilidade com o replay completo sem reler o prefixo.

## Documentos afetados

- `docs/adr/ADR-0051-grants-sync-incremental-index.md`: referência a este ADR na Fase 2 e registro dos números da Fase 0.
- `docs/adr/ADR-0040-durable-grants-approver-proof.md` e `docs/54-durable-grants-and-vault.md`: atualização do status do `sync()` incremental e checkpoint.
- `src/durable-connector-grants.ts` e `test/durable-grants-incremental-sync.test.ts`: implementação e suíte de paridade/caos das Fases 1 e 2.
- `docs/adr/README.md` e `scripts/validate-blueprint.sh`: registro deste ADR.
