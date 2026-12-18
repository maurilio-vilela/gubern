# 31 — Proveniência e frescor das fontes no Event Ledger

Eventos recebidos de produtores futuros podem registrar campos estruturados para sistema
de origem, ID opaco do evento, ID da conexão e `source_observed_at`. O próprio GUBERN gera
`source_received_at` no momento em que constrói o evento. Esses campos são parte do evento
encadeado, fora do payload genérico, e participam de sua hash.

`gubern ledger freshness --stale-after <segundos>` seleciona o registro mais recentemente
recebido por combinação de workspace, produtor declarado (quando presente), sistema de
origem e conexão. A saída inclui horários
observado/recebido, idade de ambos e estado `fresh`, `stale` ou `future-dated`. O limite é
obrigatório e explícito (1 segundo a 1 ano); a classificação usa a idade do dado observado
na origem. Com `--workspace`, o ID precisa existir no registry local.

Desde a Fase 0 do ADR-0053 (C8-25..C8-27), cada fonte também projeta o par
declarado × local: `evaluated_at` (relógio local da avaliação),
`observed_deviation_seconds` (declarado − local, truncado para segundos inteiros),
`clock_tolerance_seconds` e `clock_classification`. A tolerância é declarada pelo
avaliador com `--clock-tolerance-seconds <segundos>` (0 a 1 ano, sem valor universal);
sem ela, a classe é `clock_unverified` — o desvio é exibido, o juízo não é fingido.
Com tolerância, declarado adiante além dela é `future-dated`; dentro, `clock_ok`
(a idade passada continua governada pelo estado `fresh`/`stale` contra
`--stale-after`). Nada é corrigido nem reescrito: o artefato e o ledger guardam o
valor declarado original. Desde a Fase 1 do ADR-0053 (C8-29), um evento pode carregar
`producer_id` declarado (campo opcional independente do grupo de fonte, coberto pela hash
e pela idempotência): a fonte projeta `producer_id` e `producer_classification:
producer_declared` quando ele está presente, e `producer_id: null` com
`producer_classification: producer_unverified` quando está ausente. Declarado é
atribuição nomeada, nunca verificação — nenhum produtor é `producer_verified` sem
assinatura e registro (Fase 2, gate GUB-012), e nada aqui concede acesso.

```bash
gubern ledger freshness --stale-after 3600
gubern ledger freshness --stale-after 300 --workspace firmvs
```

## Limites

- A CLI não consulta sistemas de origem nem possui produtores externos autenticados. Uma
  lista vazia significa “sem observações registradas”, não “fonte fresca”.
- O limite passado na consulta é uma escolha operacional, não uma política persistida nem
  um SLA por sistema.
- IDs de sistema, evento e conexão são limitados a caracteres de identificador; o ID do
  evento não é incluído no resumo.
- `source_received_at` é gerado localmente; o horário upstream `source_observed_at` depende
  da confiança e validação do futuro produtor.
- A idade é relativa ao relógio local. Desvio de relógio pode produzir estado futuro ou
  idade inexata.

- O desenho da identidade verificável do produtor e do tratamento explícito do desvio de
  relógio (par declarado × local, tolerância do consumidor, classes `producer_*`/`clock_*`)
  está em [ADR-0053](adr/ADR-0053-bridge-producer-identity-clock.md) (decisão aceita em
  2026-12-17; Fases 0–1 autorizadas na Camada 8, Fases 2–3 adiadas para sessão
  supervisionada futura, gates GUB-012/GUB-013). Nada muda fora das Fases 0–1.
