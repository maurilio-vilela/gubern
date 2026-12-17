# ADR-0009 — Lifecycle de tarefas e fila local por dependências

- **Status:** Accepted
- **Date:** 2026-12-12

## Contexto

Planos eram persistidos como drafts, sem estados operacionais, dependências consultáveis ou
fila durável. O próximo passo deve habilitar coordenação local sem simular um runtime que
ainda não existe.

## Decisão

O Task Envelope persiste seu estado no próprio arquivo de plano. A primeira interface
expõe apenas revisão (`draft → ready`), enfileiramento (`ready → queued`) e cancelamento
pré-dispatch. Estados de execução, approval e conclusão são reservados aos componentes
autorizados que serão implementados depois.

Dependências são declaradas na criação com `--depends-on`, limitadas ao mesmo workspace,
e validadas como DAG. O scheduler classifica tarefas queued como elegíveis ou bloqueadas
conforme suas dependências estejam completed; ele não despacha workers.

Transições usam escrita atômica de arquivo e lock exclusivo por tarefa. Eventos metadata-only
são adicionados ao Event Ledger local.

## Consequências

- A CLI oferece listagem, consulta, revisão, queue, cancelamento e inspeção do scheduler.
- Nenhum estado de execução pode ser falsificado por comandos da CLI.
- A fila não tem leases, concorrência, retries ou execução até a entrega do runner/runtime.
- Persistência do plano e Event Ledger ainda não formam uma transação ACID única.
- Lock residual após crash: recuperação automática determinística (C7-16) — o detentor grava
  `{pid, token, acquired_at}` e o contendente rouba o lock somente com PID comprovadamente morto
  (ESRCH), inode/conteúdo reconferidos estáveis; PID vivo, lock corrompido ou qualquer erro
  seguem fail-closed sem mutação (padrão da Frente 98 no Event Ledger). O lock é publicado
  completo via `link(tmp, lock)`, logo nunca nasce vazio (C7-17): um lock vazio estável por
  toda a grace de 250 ms (identidade inalterada na reconferência) é resíduo da antiga janela
  `wx`→dono e é recuperado pelo mesmo rename verificado; vazio instável, com permissões amplas
  ou symlink segue fail-closed.
