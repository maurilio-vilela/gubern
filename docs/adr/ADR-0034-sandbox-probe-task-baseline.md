# ADR-0034 — Baseline do probe de sandbox por tasks do UID real (correção B3)

- **Status:** Accepted (decisão de correção do baseline do probe; não qualifica worker nem host para a fase 2)
- **Date:** 2026-12-15
- **Owners:** GUBERN Core
- **Implementation:** Frente 22. **Esta decisão corrige somente a contagem do baseline `RLIMIT_NPROC` do probe/runner; ela não executa a fase 2 (P1–P10), não habilita `automatic_retry` em perfil real (Portão P8) e não promove `gubern.runtime.v2` a obrigatório.** A ADR-0029/`docs/39`, a ADR-0032/`docs/42` e `docs/43` §§1–13 permanecem vigentes; `docs/21` é atualizado apenas no caveat da contagem.

## Contexto

O probe (`probeSandboxTools`) e o runner derivados do baseline contando apenas *processos* (threads principais) do UID real em `/proc`, somando a margem configurada (`process_limit`) para o teto `--nproc` do `prlimit`. O kernel, porém, aplica `RLIMIT_NPROC` contando *tasks* (threads incluídas) do UID real. Na Frente 21 (`docs/43` §13.2) essa divergência foi isolada experimentalmente como causa B3: em contêiner limpo o processo Node do código real já tinha 7 tasks no startup (11 após E/S assíncrona) enquanto o baseline por processos era 2 e o teto, 10 — o `bwrap` morria com `Can't fork for pid 1: Resource temporarily unavailable` antes de qualquer comando de projeto, e a réplica fiel do mesmo vetor disparada de um processo Python de 1 thread passava com o mesmo teto. Reprodução limpa idêntica foi refeita no início desta frente antes da correção (`selfTasks=11`, baseline por processos=1, `--nproc=9`, probe vermelho).

## Decisão

1. **Contar tasks.** `getCurrentRealUidProcessCount` (nome histórico mantido por compatibilidade de API) passa a somar, para cada processo cujo UID real (`/proc/<pid>/status`, campo `Uid`) é o UID corrente, o número de entradas numéricas de `/proc/<pid>/task/*`. A margem `process_limit` e o teto `--nproc=<baseline+margem>` permanecem inalterados.
2. **Fail-closed preservado.** UID/EUID 0 continuam recusados; `Uid` ilegível, contagem de tasks vazia para processo do próprio UID, ou `EACCES` em `/proc` de processo do próprio UID (ou de dono indeterminado) continuam lançando erro em vez de subestimar o baseline. Processo que desaparece entre a leitura de `status` e a de `task/` (`ENOENT`) continua sendo ignorado, como antes. `EACCES` de processo de outro UID continua ignorado.
3. **Injeção só para teste.** A função aceita raiz de `/proc` e UID explícitos opcionais (defaults: `/proc` e o UID real corrente) exclusivamente para testes com fixture sintética; nenhum chamador de produção os passa.
4. **Nada mais muda.** Argumentos do sandbox (`bwrap`), limites do `prlimit`, perfis, adapter, scheduler, Task Envelope, wire v1/v2, orçamento/backoff do retry automático e nenhuma autoridade são alterados. Elevar a margem, remover `--nproc`/`--proc`/`--unshare-pid` ou usar `--privileged`/`--pid=host` para forçar verde permanecem proibidos.

## Consequências

- O baseline volta a descrever a mesma grandeza que o kernel limita; um pai multithread (o próprio Node) não consome silenciosamente a margem destinada ao comando sandboxed. No contêiner persistente da Frente 21, o probe pelo código real passou a verde nas duas vias (import de `probeSandboxTools`: `available:true` com baseline de 11 tasks; `gubern runner doctor`: exit 0) e o adapter real executou o bridge instalado atrás do sandbox com sucesso na tentativa inicial (`docs/43` §14). Neste host, E12/S12/B11 executaram o sandbox real em rodadas isoladas e na primeira suíte completa pós-correção, mas sob carga paralela da suíte completa o probe (margem fixa 8) pode falhar fechado de forma intermitente por spikes transitivos de tasks do mesmo UID — limitação best-effort já documentada em `docs/21`, registrada como flake residual neste host.
- O teto `--nproc` derivado fica maior exatamente na medida das threads já existentes do UID (a grandeza real), sem ampliar a margem concedida ao comando: a correção não afrouxa o limite do filho, apenas deixa de subestimar o consumo pré-existente.
- Limite honesto inalterado: a contagem é uma observação instantânea e best-effort de `/proc` (continua não substituindo cgroup `pids.max`, `docs/21`); corridas entre a contagem e o fork continuam possíveis e outros processos do UID ainda podem consumir a margem durante a execução. Verde do probe não é alegação de suporte de sandbox além dos hosts efetivamente executados, não demonstra o checklist inteiro atrás do sandbox e não qualifica worker/host para a fase 2 — GUB-005 permanece parcial.

## Alternativas consideradas

1. **Elevar a margem fixa do probe (8 → valor maior):** rejeitada. Não há valor fixo seguro para pais com qualquer número de threads e mascararia a divergência de grandeza em vez de corrigi-la; foi expressamente proibida na definição da Frente 22.
2. **Ler o campo `Threads:` de `/proc/<pid>/status`:** viável e equivalente em conteúdo, mas a listagem nomeada em `docs/43` §13/handoff era `/proc/<pid>/task/*`; a contagem pelas entradas de `task/` dispensa confiar em um campo derivado e mantém o mesmo ponto de falha já tratado (`ENOENT`/`EACCES`).
3. **Remover `--nproc` do probe ou do runner:** rejeitada. Enfraqueceria o limite efetivo do comando sandboxed para fazer o probe passar — exatamente o atalho que a Frente 22 proíbe.

## Referências

- [Qualificação do worker concreto e do host](../43-real-worker-qualification.md) (§13.2: isolamento de B3; §14: registro desta correção)
- [Runner de comandos sandboxado](../21-sandboxed-command-runner.md) (caveat de `RLIMIT_NPROC` atualizado)
- [ADR-0032 — Critérios de auditoria de worker real e prova da fase 2](ADR-0032-real-worker-audit-proof.md)
- Código: `src/sandbox-runner.ts` (`getCurrentRealUidProcessCount`, `probeSandboxTools`); testes: `test/sandbox-runner.test.ts`
