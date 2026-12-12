# ADR-0010 — Runner Linux com Bubblewrap e prlimit

- **Status:** Accepted
- **Date:** 2026-12-12

## Contexto

O GUBERN já possuía planos, estados de tarefa, Git worktrees e fila local, mas ainda não
podia executar nem mesmo uma verificação de build/teste com limites previsíveis. O primeiro
runner precisa evitar comandos arbitrários oriundos de prompts ou Task Envelopes.

## Decisão

A primeira entrega é um runner de comandos estáticos no Linux:
- perfis locais privados com executável absoluto e argumentos fixos;
- executáveis limitados a diretórios de sistema montados em somente leitura;
- Bubblewrap para namespace de usuário/PID/IPC/UTS/rede, filesystem mínimo e worktree RW;
- util-linux `prlimit` para CPU/espaço de endereçamento por processo, tamanho individual de
  arquivos, descritores e margem best-effort de `RLIMIT_NPROC` sobre a contagem inicial do UID real;
- timeout, cancelamento do grupo, limite agregado de saída e auditoria metadata-only;
- exclusão mútua por tarefa/workspace para proteger o worktree.

A rede fica isolada por padrão. O runner não herda o ambiente do usuário, não recebe comando
dinâmico, não lê secrets do host e não instala dependências. O processo do perfil termina
com status próprio, mas não marca a tarefa completa.

## Consequências

- O backend inicial é Linux-only, exige usuário local com UID/EUID diferentes de zero e falha fechado sem bwrap, prlimit ou namespaces disponíveis.
- Executar npm ou outra ferramenta pode iniciar subprocessos, que permanecem no sandbox.
- `RLIMIT_NPROC` é contabilizado pelo UID real, não por tarefa; o runner soma a margem do perfil à contagem inicial, sujeita à atividade concorrente desse UID. Não substitui cgroup `pids.max`.
- `RLIMIT_CPU` e `RLIMIT_AS` são por processo; `RLIMIT_FSIZE` é por arquivo. Não substituem cgroups ou quotas agregadas de RAM e disco.
- Lock e run record podem ficar residuais após encerramento abrupto e exigem reconciliação manual.
- O runner não é uma VM descartável e não é certificado contra escapes de kernel; código
  hostil exige worker dedicado sem credenciais e isolamento adicional.
- Dispatch de agentes, runtime adapter, streaming, usage capture e conclusão de tarefas
  continuam fora deste slice.
