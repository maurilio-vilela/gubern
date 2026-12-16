# ADR-0041 — Control Plane remoto: workers por canal de saída, leases fenceados e autoencerramento

- **Status:** Aceita
- **Data:** 2026-12-16
- **Contexto:** GUB-016 Fatia 1; desenho completo em [docs/55](../55-remote-control-plane-design.md).

## Contexto

O GUBERN despacha workers como filhos do processo de CLI. Para distribuir tarefas a workers
remotos (começando pelo runtime do dono no VPS, ADR-0039) é preciso decidir quem é autoridade,
como um worker prova identidade, quando uma tentativa deixa de ser dele e como queda de rede e
reinícios não duplicam efeitos nem alteram estados terminais.

## Decisão

1. **Um CP autoritativo** é o único escritor de tarefas, sessões, leases, ledger e grants.
   Workers discam para ele por HTTPS; o host do worker não abre porta.
2. **Identidade do worker por Ed25519** gerada no host. Enrollment só com convite assinado pelo
   aprovador humano (esquema do ADR-0040), uso único e escopo fechado (domínio, workspaces,
   perfis, concorrência). O registro de workers é derivado do Event Ledger por replay.
3. **Toda requisição do worker é assinada** (forma canônica com hash do corpo, timestamp e
   `nonce`); sem bearer token.
4. **Lease com `fence` estritamente crescente por tarefa**, persistido antes da resposta. Toda
   escrita do worker é fenceada pela identidade persistida, como no ADR-0027.
5. **Prazos em duração.** O worker se autoencerra antes de `ttl − margem` sem renovação; o CP só
   declara `interrupted` após `ttl + carência`. Expiração não é tratada como prova de término:
   v1 continua exigindo confirmações humanas (ADR-0028), v2 reconcilia pelo journal (ADR-0029).
6. **Eventos com `seq` e spool durável no worker**, gravados uma vez no CP por `(session_id, seq)`.
   Reconnect retoma o fluxo de eventos dentro do lease; o processo do runtime nunca é retomado.
   Eventos de lease fenceado viram só auditoria.
7. **Reinício do CP** mantém leases persistidos com acréscimo único de um TTL.
8. **Persistência inicial com os primitivos de arquivo existentes** e um único CP, atrás de
   interfaces. Temporal e PostgreSQL ([docs/10](../10-implementation-plan.md)) ficam adiados até
   haver mais de um CP ou carga medida.

## Alternativas consideradas

- **CP conectando no worker (SSH/porta no host):** exigiria porta de entrada e credencial do CP
  em cada host; contraria o canal de saída da P5.
- **Bearer token por worker:** simples, mas um vazamento permite se passar pelo worker, e o
  token trafega em toda requisição.
- **Expiração do lease como prova de término:** errado sob partição de rede; geraria execução
  dupla.
- **Temporal desde já:** daria retry, heartbeat e replay prontos, mas traria infraestrutura e uma
  segunda fonte de verdade antes de existir carga; os primitivos atuais já cobrem um CP.

## Consequências

- A segurança de "não executar duas vezes" é operacional (autoencerramento) somada à
  reconciliação v2; perfis v1 continuam dependentes de confirmação humana após perda de lease.
- Cada exposição de rede do CP exige aprovação do dono para a ação exata.
- A troca futura para banco ou motor de workflow muda a implementação das interfaces, não a API.
