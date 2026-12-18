# ADR-0040 — Grants duráveis no Event Ledger com aprovação assinada por Ed25519

- **Status:** Aceita
- **Data:** 2026-12-16
- **Contexto:** GUB-012/GUB-013 Fatia 2; detalhes em [docs/54](../54-durable-grants-and-vault.md).

## Contexto

Os connector grants da Fatia 1 ([ADR-0037](ADR-0037-connector-grants.md)) viviam em memória:
sem recuperação após reinício, sem invalidação entre processos e com aprovação humana não
verificável. O Control Plane (GUB-016) depende de decisões de acesso duráveis e auditáveis.

## Decisão

1. O Event Ledger é a fonte da verdade dos grants: `connector.grant.issued` e
   `connector.grant.revoked`, com idempotency key por grant. O estado em memória é derivado por
   replay e só muda depois da gravação.
2. Cada decisão de acesso é precedida de `sync()`, que aplica revogações gravadas por outros
   processos e invalida os caches registrados. Ledger que não verifica ou prefixo reescrito
   bloqueia as decisões.
3. A emissão exige assinatura Ed25519 do aprovador humano sobre o hash canônico da aprovação,
   verificada com um registro de chaves públicas mantido pelo dono. O replay revalida a
   assinatura, então eventos escritos direto no ledger sem a chave do humano não criam grants.
4. Segredos são resolvidos só no ponto de execução, por uma interface de vault que exige grant
   ativo do mesmo workspace e devolve um lease redigido. Sem vault configurado, nada é resolvido.

## Alternativas consideradas

- **Arquivo próprio de grants:** duplicaria cadeia de hash, lock e retenção que o ledger já tem.
- **HMAC com segredo compartilhado:** o processo verificador teria o mesmo segredo que assina, e
  um agente com acesso ao processo poderia aprovar. A assinatura assimétrica separa os papéis.
- **Canal de invalidação (socket, inotify):** mais rápido, mas outra peça a manter e a proteger;
  o replay no `sync()` já é a ordem total que o ledger garante.

## Consequências

- Revogações chegam a outros processos no próximo `sync()`, não instantaneamente.
- A segurança da aprovação depende de o registro de chaves ficar fora do alcance de escrita dos
  agentes; isso é responsabilidade de quem implanta nesta fatia.
- O custo do `sync()` foi mitigado pela leitura incremental da cauda em memória e pelo checkpoint
  persistido verificável ([ADR-0051](ADR-0051-grants-sync-incremental-index.md) Fases 0–2 e
  [ADR-0054](ADR-0054-grants-sync-persisted-checkpoint.md), implementação aprovada pelo operador em
  2026-12-17, gate GUB-012), preservando integralmente a verificação de cadeia e assinatura Ed25519.
