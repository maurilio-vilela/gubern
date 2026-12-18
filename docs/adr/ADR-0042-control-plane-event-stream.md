# ADR-0042 — Núcleo de lease e stream de eventos do Control Plane (GUB-016 Fatia 2a)

- **Status:** Aceita
- **Data:** 2026-12-16
- **Contexto:** GUB-016 Fatia 2a; desenho em [docs/55](../55-remote-control-plane-design.md) §6, §7 e §9;
  padrões avaliados no dossiê `refs/abacusai-bot-gubern-dossier.md` (Bloco 1, itens 1.4-1.6, reimplementados
  em clean-room).

## Contexto

O ADR-0041 fixou lease fenceado, autoencerramento do worker e eventos por `seq`, mas não como o CP
guarda e reentrega o stream, nem como protege a si mesmo de um assinante lento ou de um corpo
malformado. Sem essas regras, um reinício do CP pode produzir retomada silenciosamente incompleta e
um assinante lento pode consumir memória sem limite.

## Decisão

1. **Lease por arquivo de tarefa** (`.gubern/control-plane/leases/<workspace>--<task>.json`, `0600`),
   gravado com fsync + rename + fsync do diretório antes de o lease ser devolvido. O arquivo guarda
   `last_fence`; o `fence` só cresce, mesmo depois de expiração ou conclusão. Intervalo de heartbeat
   = TTL/3 e carência = 2 × intervalo; TTL entre 3 s e 300 s (padrão 30 s). Renovação só antes do
   prazo; expiração só depois de `prazo + carência`. Depois de um boot, cada lease ativo ganha um
   único TTL, idempotente por `boot_id`. Cancelamento é durável no lease e entregue no heartbeat.
2. **Journal de eventos por sessão** (`.gubern/control-plane/events/<session>.ndjson`, `0600`): uma
   linha por `seq` com hash SHA-256 canônico do frame. `seq` repetido com o mesmo hash é ignorado;
   com hash diferente é conflito e nada é sobrescrito. Lote com lacuna grava só o prefixo contíguo.
   O journal é validado inteiro a cada leitura (sequência contígua desde 1, hash coerente, linha
   final completa); qualquer desvio falha fechado.
3. **Retomada com `epoch`.** O relay em memória tem um `epoch` aleatório por processo e um anel dos
   últimos eventos por sessão. Retomada com outro `epoch` ou fora do anel recebe `resync`, e o
   cliente relê o journal; nunca há retomada silenciosamente incompleta.
4. **Assinante limitado.** Cada assinante tem janela de acks (padrão 64) e tetos de fila (10.000
   eventos, 8 MiB). Estouro descarta a fila e entrega um único `resync`, depois o assinante fecha.
5. **Corpo do worker validado antes de qualquer efeito.** Tamanho ≤ 1 MiB conferido antes do parse,
   conjunto fechado de chaves por rota, lote ≤ 256 frames, frame ≤ 64 KiB com `type` string, `seq`
   único no lote; manifesto de artefato só com `bundle_sha256` e `bundle_bytes`.
6. **Eventos tardios** (fence vencido) entram na auditoria só como contagem e hash agregado.

## Consequências

- O CP é o único escritor; a serialização é por processo. Dois processos de CP sobre o mesmo
  estado não são suportados (o lock de processo fica para a Fatia 3, junto com o servidor).
  Desenho do lock de processo (recusa na subida, roubo só com dono morto comprovado) em
  [ADR-0052](ADR-0052-control-plane-process-lock.md) (decisão aceita em 2026-12-17;
  implementação adiada para sessão supervisionada futura, gate GUB-016) — esta decisão
  não muda; ele será implementado junto do servidor da Fatia 3.
- A Fatia 2b entrega identidade do worker (registro por replay, convite assinado, verificação de
  requisição) e cobre A1, A2, A3 e A9 do docs/55 §12.
- Nada aqui abre porta, lê segredo ou altera `src/cli.ts`.
