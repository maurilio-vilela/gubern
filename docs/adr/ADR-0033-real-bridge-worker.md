# ADR-0033 — Worker real `gubern-agent-bridge` de classe A (implementação)

- **Status:** Accepted (decisão de implementação do worker definido em `docs/43` seção 10.4)
- **Date:** 2026-12-15
- **Owners:** GUBERN Core
- **Implementation:** Frente 19. **Esta decisão implementa o programa-fonte do worker; ela não o qualifica, não o instala em host algum e não executa a prova da fase 2.** Qualificação/auditoria (9 itens de `docs/42` seção 4), instalação sob `/usr` e probe verde no host-alvo são a Frente 20. A ADR-0029/`docs/39` (protocolo v2), a ADR-0032/`docs/42` (critérios da prova) e `docs/43` §§1–10 (registro honesto de não qualificação) permanecem vigentes; esta ADR não altera wire, sessão, orçamento/backoff, sandbox ou autoridade.

## Contexto

As Frentes 16–18 fecharam os critérios da prova por worker real (`docs/42`/ADR-0032) e tentaram qualificar um worker concreto de classe A neste host e num VPS substituto examinado somente por leitura (`docs/43` §§2–3 e §10): nenhum programa instalado implementava `gubern.runtime.v2` — o único worker v2 existente era o fake contratual de teste, excluído por definição. A Frente 18 então **definiu** o worker a implementar (`docs/43` §10.4): `gubern-agent-bridge`, programa Python 3 somente biblioteca padrão, classe A, uma única operação estável `append-record` cujo efeito-fixture é o acréscimo de uma linha metadata-only a `.gubern-worker/effects.ndjson` no worktree gravável — diante de nenhum sistema externo. Faltava implementar esse programa como fonte real versionada — não fixture de teste — para que uma frente posterior possa instalá-lo sob `/usr`, auditá-lo item a item e só então executar a fase 2.

## Decisão

Implementar o `gubern-agent-bridge` exatamente na especificação de `docs/43` §10.4, como programa único versionado em `workers/gubern-agent-bridge/gubern-agent-bridge`:

1. **Forma.** Python 3 somente biblioteca padrão (`hashlib`, `json`, `os`, `re`, `sys`), `#!/usr/bin/python3`, executável; `--version` auto-reporta `gubern-agent-bridge 0.1.0`; os únicos argumentos aceitos no modo worker são nenhum ou `--protocol gubern.runtime.v2` — qualquer outro argumento falha fechado (exit 2, sem stdout).
2. **Operação e chave.** Uma única operação estável, `append-record`. `effect_key = SHA-256(effect_scope ":" "append-record")`, ecoada no frame `tool` e no `result`; `effect_scope` é ecoado no `result`.
3. **Journal cooperativo antes do efeito.** Antes do efeito, grava `{"effect_key", "attempt_id", "phase": "started"}` em `.gubern-worker/effect-journal.jsonl` com flush+fsync; depois do efeito, grava `completed`/`failed` com flush+fsync (`attempt_id` do journal = `session_id` na tentativa inicial e `attempt_id` do request no retry). O efeito-fixture é uma linha metadata-only (`effect_key`, `operation`, `session_id`) em `.gubern-worker/effects.ndjson`. Journal malformado na leitura falha fechado sem frames nem efeito.
4. **Validação fail-closed do request.** Uma única linha NDJSON; objeto com somente os campos do wire v2 do adapter; `protocol` exatamente `gubern.runtime.v2`; `session_id`/`task_id`/`workspace_id` texto válido; `dispatch_id`/`effect_scope` SHA-256 minúsculo; `attempt_number` inteiro ≥ 1, sem `attempt_id` na tentativa 1 e com `attempt_id` SHA-256 no retry; tarefa com somente os campos conhecidos e `working_directory: "/workspace"`. Qualquer divergência: exit 2, nenhum frame, nenhum journal, nenhum efeito.
5. **Reconciliação no retry.** Com `attempt_number > 1`, o primeiro frame é sempre `reconciliation` com **um** desfecho para a chave derivada do `effect_scope` corrente, derivado do journal (último registro vence; só `started` = `unknown`; ausência de entrada para a chave = `unknown`, fail-closed). `completed` nunca é reexecutado (sem frame `tool`; a chave entra no `result`); `failed` é reexecutado uma vez sob a mesma chave; `unknown` não produz efeito nem frame `tool` e a chave fica fora do `result`. A reconciliação cobre somente a chave do dispatch corrente: registros de outros dispatches no mesmo journal não entram no frame.
6. **Tentativa inicial com estado prévio.** Se o journal já contém a chave derivada na tentativa 1, o bridge falha fechado (exit 2): o adapter nunca respawna uma tentativa inicial do mesmo dispatch (replay não chama o host), logo estado prévio ali é ambíguo por construção.
7. **Falha do efeito.** Erro local ao registrar o efeito (ou o `started`) produz journal `failed` em best-effort e falha reportada in-band: frame `tool` com `status: failed` e `result` com `status: failed`, exit 0; a chave não entra em `effect_keys`. Falhas de entrada/journal são exit 2 sem frames.
8. **Exemplo de perfil alinhado.** `config/runtime-worker-profile.example.yaml` passa a declarar o bridge ao protocolo v2 (`args: ["--protocol", "gubern.runtime.v2"]`, `protocol_version: 2`), e `docs/22` registra que a fonte é distribuída neste repositório enquanto a **instalação** sob `/usr/local/bin` continua ato posterior, da requalificação. Nenhum outro exemplo, perfil real ou default muda.

## Consequências

- Existe, pela primeira vez, um programa worker v2 real e versionado além do fake contratual: a Frente 20 pode instalá-lo sob `/usr` num host descartável com probe verde, registrar versão/digest/auditor nos termos de `docs/42` §4 e demonstrar o checklist da §6 item a item — sem redefinir o worker.
- A prova comportamental deste programa está nos testes diretos de subprocesso e pela execução via adapter em sessão v4 (`test/runtime-real-bridge.test.ts`, matriz B1–B11), com o fake contratual como oráculo de comportamento; a execução sandboxed real pelo adapter é verde somente onde `probeSandboxTools` estiver verde — neste host de implementação ela registra skip honesto com o motivo, sem alegação de suporte.
- O limite honesto não muda: o journal é cooperação do worker, não prova; nenhuma alegação de exactly-once sai dos testes diretos e via adapter deste programa, e GUB-005 permanece parcial. Esta ADR não qualifica o worker para a fase 2, não executa P1–P10, não instala nada e não toca probe/runner/adapter/Task Envelope/autoridade.
- O custo de manter um worker real é deliberado: qualquer mudança na fonte invalida versão/digest e exige re-auditoria na qualificação (gatilho de `docs/42` §4 item 9).

## Alternativas consideradas

1. **Worker em Node.js/TypeScript versionado:** rejeitada. `docs/43` §10.4 fixou Python 3 somente biblioteca padrão com `#!/usr/bin/python3` (presente nos dois hosts examinados nas Frentes 17/18), e a definição já estava tomada antes desta frente; trocar a linguagem reabriria a definição sem ganho para o efeito-fixture local.
2. **Múltiplas operações genéricas (ferramenta arbitrária do envelope):** rejeitada. O escopo definido é a menor fatia demonstrável — uma operação estável com efeito local observável e nenhum sistema externo. Generalizar exigiria identidade de operações/argumentos que o protocolo v2 deliberadamente não persiste (ADR-0011).
3. **Reconciliar todas as chaves presentes no journal:** rejeitada. O journal é por worktree e pode acumular chaves de dispatches anteriores já terminais; o contrato que o bridge honra é o do seu `effect_scope` corrente. Reportar chaves alheias poluiria a reconciliação do dispatch e a auditoria da sessão.
4. **Tratar ausência de entrada no journal (retry) como "nunca executado" e executar:** rejeitada por fail-closed. O bridge sempre grava `started` antes do efeito, logo a ausência é indistinguível de perda de estado; executar repetiria o risco que a classe `unknown` existe para bloquear.

## Referências

- [Qualificação do worker concreto e do host](../43-real-worker-qualification.md) (§10.4: definição; §11: registro desta implementação)
- [Identidade durable de efeitos do worker](../39-worker-effect-identity.md)
- [Auditoria de worker real e prova da fase 2](../42-real-worker-audit-proof.md)
- [Protocolo Runtime Adapter local](../22-runtime-adapter-protocol.md)
- [ADR-0029 — Identidade durable de efeitos do worker](ADR-0029-worker-effect-identity.md)
- [ADR-0032 — Critérios de auditoria de worker real e prova da fase 2](ADR-0032-real-worker-audit-proof.md)
- Fonte do programa: `workers/gubern-agent-bridge/gubern-agent-bridge`; testes: `test/runtime-real-bridge.test.ts`
