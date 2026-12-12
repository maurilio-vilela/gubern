# ADR-0011 — Protocolo NDJSON de Runtime Adapter local

- **Status:** Accepted
- **Date:** 2026-12-12

## Contexto

O GUBERN já possui um runner Linux sandboxed e lifecycle/queue persistente. O próximo passo
precisa separar o ciclo de vida de uma sessão de agente da execução de comandos estáticos,
sem inventar flags ou contratos não verificados de Claude, OpenCode ou Antigravity.

## Decisão

Entregar o contrato local `gubern.runtime.v1` usando processo fixo + NDJSON:
- Task Envelope limitado é enviado por stdin; o caminho interno do sandbox é `/workspace`.
- O worker transmite status, text deltas, tool summaries, usage e um Agent Result final.
- O parser valida tipos, chaves, comprimentos, task ID, paths e número de eventos.
- O adapter expõe `start`, `stream`, `status` e `cancel`.
- O adapter valida o worktree gerenciado, recarrega o registry privado e compara executável/args/limites; o chamador não escolhe binários de sandbox.
- O adapter executa o próprio probe do sandbox, sem confiar em caminhos fornecidos por um chamador.
- O processo utiliza o sandbox existente, sem rede, sem ambiente herdado e sem credenciais do
  host. Só executável e argumentos fixos de um perfil local são permitidos; CPU/timeout são limitados pelo budget da tarefa.
- Sessões são persistidas como metadados; prompt, texto, diffs, tool args e stdout brutos
  não são armazenados.
- O Agent Result não altera o estado da tarefa nem substitui gates/revisão independente.

Nenhum worker/provider específico é incluído nesta decisão; o binário é instalado e autorizado
separadamente. A integração com APIs remotas exige Connector Manager e egress mediado por
política, nunca uma abertura irrestrita do sandbox.

## Consequências

- O protocolo é versionado e coberto por JSON Schema e testes de contrato.
- A primeira implementação é local/síncrona do ponto de vista da CLI; `status` consulta o
  registro persistido depois que a execução termina.
- O adapter adquire o lock de execução; chamadas diretas à API não podem ignorar a exclusão mútua.
- Ctrl+C e a interface do adapter suportam cancelamento da sessão ativa.
- Workers remotos, reconnect após restart, provider adapters, credentials/vault, egress mediado e
  custo billing-grade ficam pendentes. `max_estimated_cost` é enviado como informação de budget,
  mas não é aplicado por um billing manager nesta entrega.
- A tarefa permanece `queued` após a sessão; só quality gates e revisão autorizada podem
  permitir sua conclusão.
