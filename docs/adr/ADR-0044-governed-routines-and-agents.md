# ADR-0044 — Rotinas como fábrica de tarefas, com agenda no fuso do tenant e guardas bloqueantes (GUB-018/GUB-022)

- **Status:** Aceita
- **Data:** 2026-12-16
- **Contexto:** desenho em [docs/57](../57-governed-routines-and-agents.md); complementa docs/20
  (ciclo de tarefas), ADR-0043 (aprovação interativa) e docs/51 §17 (quota durável).

## Contexto

Operação contínua precisa de rotinas e agentes persistentes. Referências auditadas mostram guardas
úteis (pausa após falhas, recuperação limitada de disparos perdidos, horário silencioso), mas também
horário no relógio do host, limites apenas consultivos e subagentes fora do gate de permissão.

## Decisão

1. Cada disparo de rotina cria uma tarefa comum do scheduler, idempotente por rotina e minuto
   agendado; não existe caminho de execução paralelo.
2. Autonomia fixada na criação e desassistida: L3/L4 viram pedido de aprovação que expira.
3. Agenda por cron estrito de 5 campos, sempre no fuso IANA da rotina, com regra explícita para o
   horário de verão; implementação própria sem dependência nova.
4. Guardas puras e testadas: 3 falhas pausam, sobreposição pula, recuperação só do último disparo em
   24 h, rotina criada por agente com intervalo mínimo de 10 min e aprovação humana antes de ativar.
5. Gatilhos externos exigem HMAC com timestamp e nonce e segredo por `secret_ref`.

## Consequências

- Rotinas herdam autorização, quota, auditoria e retries do caminho já validado de tarefas.
- Dependências: o motor de disparo e a CLI ficam para as fatias seguintes; até lá as guardas são
  biblioteca sem efeito em produção.
- Alternativa rejeitada: biblioteca de cron externa (nova dependência e semânticas de fuso/DST
  implícitas).
