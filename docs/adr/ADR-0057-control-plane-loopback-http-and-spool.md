# ADR-0057 — Servidor HTTP do Control Plane em loopback (`node:http`), API de workers v1 e spool durável (GUB-016 Fatia 3)

- **Status:** Aceita
- **Data:** 2026-12-22
- **Aceite:** implementação aprovada pelo operador em 2026-12-22 (gate GUB-016 Fatia 3, **somente loopback**).
- **Contexto:** GUB-016 Fatia 3 ([docs/55](../55-remote-control-plane-design.md) §9–§10); depende de
  [ADR-0041](ADR-0041-remote-control-plane.md), [ADR-0042](ADR-0042-control-plane-event-stream.md)
  e [ADR-0052](ADR-0052-control-plane-process-lock.md).

## Contexto

Com a Fatia 2a (leases fenceados, `EventJournal`, `StreamRelay`, validação de corpos), o lock de
instância única (ADR-0052) e a Fatia 2b (convite de enrollment Ed25519, `WorkerRegistry` por replay
no Event Ledger, autenticação por requisição assinada `gubern.worker-request.v1` e compatibilidade
worker × lease) entregues e verificados, falta o transporte HTTP em **loopback exclusivo** e o
cliente de worker com spool durável para provar queda, reconnect, reinício do CP e eventos tardios
entre processos reais (worker fake em subprocesso).

## Decisão

### 1. Biblioteca HTTP: `node:http` (built-in)
O servidor da Fatia 3 usa **`node:http`** nativo do Node.js (≥ 22.16), sem adicionar dependências
externas (Fastify fica dispensado nesta fatia):
- zero ampliação de superfície de supply chain;
- leitura direta dos bytes brutos do corpo antes do `JSON.parse`, garantindo o SHA-256 exato usado
  na assinatura Ed25519 (`gubern.worker-request.v1`) e recusa imediata `413` antes de alocar além
  de `MAX_BODY_BYTES` (1 MiB);
- coerente com `src/routine-webhook-server.ts` e `src/egress-proxy.ts` já no repositório.

### 2. Isolamento de rede e pré-condição de lock (AG-07)
- Bind **exclusivamente** em `127.0.0.1` com `port: 0` (porta efêmera atribuída pelo SO). Qualquer
  tentativa de configurar host fora de `127.0.0.1` (`0.0.0.0`, `::`, `::1`, hostname) ou porta fixa
  falha fechado antes de abrir socket.
- O servidor só inicia mediante `ControlPlaneProcessLock` (ADR-0052) já adquirido para o mesmo
  `stateDirectory` (ou adquirido atomicamente na abertura e liberado no `close()`). Sem lock válido
  → erro estável sem abrir socket e sem vazar caminhos ou erros crus do SO.
- Nenhum serviço ou daemon fica rodando após os testes; `close()` encerra conexões, fecha o socket
  e libera o lock deterministicamente.
- Exposição de rede real, porta fixa, TLS, DNS, firewall e Fatia 4 (`firmvs`) seguem
  `PENDENTE DE APROVAÇÃO HUMANA`.

### 3. Rotas da API de workers v1 (`docs/55` §9, AG-08)
Todas as rotas abaixo exceto `POST /v1/enroll` exigem cabeçalhos assinados
(`x-gubern-worker-id`, `x-gubern-key-id`, `x-gubern-timestamp`, `x-gubern-nonce`,
`x-gubern-signature`) verificados pelo `WorkerRequestAuthenticator` (janela ±120 s, nonce único,
chave ativa não revogada/rotacionada). Respostas usam JSON fechado e nunca vazam credenciais,
segredos ou dados de outros workspaces/workers.

| Rota | Auth | Comportamento e códigos fechados |
|---|---|---|
| `POST /v1/enroll` | Convite assinado Ed25519 + prova de posse | `201` `{ worker }`; `400` malformed; `401` assinatura/chave/aprovador/expirado; `409` `nonce_reused`/`worker_already_enrolled`; `413` corpo > 1 MiB |
| `POST /v1/leases:acquire` | Assinada | Corpo `{ request_nonce, supported_protocols? }`; idempotente por `(worker_id, request_nonce)`. `200` `{ lease }` ou `{ lease: null, reason }`; `401`/`403`/`413`/`429` |
| `GET /v1/leases/{id}` | Assinada | `200` `{ lease, last_seq }`; `404` se inexistente ou pertencente a outro worker (não revela existência) |
| `POST /v1/leases/{id}:heartbeat` | Assinada + fence | `200` `{ lease }` (inclui `cancel_requested`); `404` outro worker/ausente; `409` `fenced`/`lease_lapsed` |
| `POST /v1/leases/{id}/events` | Assinada | Lote ≤ 256 frames. Lease ativo + fence válido: grava no `EventJournal` e responde `200` `{ ack_seq, duplicate_count }`. Conflito de `seq` → `409` `conflict`. Lease expirado/terminal ou fence vencido do mesmo worker: registra auditoria `task.runtime.late_events` (contagem + hash agregado, sem tocar estado terminal) e responde `409` `{ error: 'fenced', late_events_recorded: true, late_count, late_hash }` |
| `POST /v1/leases/{id}:complete` | Assinada + fence | Valida `result` + `artifact` opcional. `200` `{ lease, idempotent }` (repetição idêntica após `completed` devolve `200` idempotente; divergência ou fence vencido → `409`) |
| `POST /v1/leases/{id}:release` | Assinada + fence | `200` `{ lease }`; `404` outro worker; `409` `fenced` |
| `POST /v1/workers/{id}:rotate-key` | Assinada pela chave atual | `id` da rota deve coincidir com o worker autenticado (`403` caso contrário). `200` `{ worker }`; `401`/`409` |

Limites: corpo ≤ 1 MiB (`413`), lote ≤ 256 frames (`413`), taxa por worker (`429`) e cabeçalhos
malformados/assinatura inválida (`401`) sem mutação de estado.

### 4. Cliente de worker e spool durável (AG-09)
- **Spool local durável:** diretório privado `0700` por sessão; arquivo NDJSON `0600` (`events.ndjson`)
  com `seq` estritamente crescente a partir de 1 e hash SHA-256 canônico por linha, gravado com
  `fsync` antes de tentar envio HTTP; arquivo de cursor (`ack.json`, `0600`, rename atômico + fsync)
  registrando `acked_seq`.
- **Reenvio idempotente:** lê frames com `seq > acked_seq` em lotes ≤ 256, assina cada chamada com
  `nonce` novo e timestamp corrente, e avança `acked_seq` para o `ack_seq` devolvido pelo CP.
- **Reconnect / resume:** após falha de transporte ou reinício do worker, consulta `GET /v1/leases/{id}`:
  - se `state === 'active'` e `fence` igual, ajusta o cursor para `max(acked_seq, last_seq)` e
    reenvia somente os frames faltantes;
  - se `409 fenced` ou lease não-ativo, interrompe execução, envia frames pendentes como tardios e
    só remove o spool após confirmação (`late_events_recorded: true`).

## Alternativas consideradas

- **Fastify:** adicionaria pacote externo e cadeia de dependências para 8 rotas JSON fechadas onde
  precisamos do buffer bruto exato para verificação Ed25519 antes do parse.
- **Socket Unix (UDS):** evitaria TCP local, mas diverge do transporte HTTP/HTTPS contratado para a
  Fatia 4; `127.0.0.1:0` exercita exatamente o mesmo enquadramento HTTP sem expor rede.

## Consequências

- As frentes AG-07 (servidor loopback + guarda de lock), AG-08 (rotas v1), AG-09 (cliente + spool)
  e AG-10 (e2e com worker fake em subprocesso) implementam este contrato sem editar `src/cli.ts`.
- Comandos de operador para subir o servidor em loopback entram apenas na frente de ligação CLI
  (AG-20, após `C9-18` na `main`).
