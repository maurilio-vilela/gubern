# ADR-0014 — Protocolo local de revisão independente

- **Status:** Accepted for the local review adapter slice
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Contexto

Quality gates e relatórios produzem evidência, mas não verificam a semântica do conteúdo.
Uma etapa reviewer precisa ser separada do executor e ter leitura do código sem autoridade
para alterar o worktree, aprovar integração ou mudar estado da tarefa.

## Decisão

- O reviewer é um processo local separado, escolhido por identidade de reviewer e perfil
  estático autorizados em `.gubern/reviewers.yaml` e `.gubern/runner-profiles.yaml`.
- O CLI exige tarefa `queued`/elegível, worktree gerenciado e um relatório explícito cujo
  snapshot de caminhos/hashes ainda corresponda ao worktree.
- A sessão usa o sandbox Linux existente com `/workspace` montado `ro-bind`, rede isolada,
  ambiente limpo, limites e lock compartilhado. O Task Envelope e metadados do relatório são
  enviados por stdin no protocolo `gubern.review.v1`.
- Para tarefas com sessão executora registrada, identidade/profile ID e fingerprint do
  comando do reviewer devem ser diferentes dos executores observados.
- O resultado tem apenas findings estruturados, com path limitado aos arquivos reportados.
  Registros locais privados persistem os findings; Event Ledger persiste somente metadados.
- O reviewer não possui método de aprovação, edição, merge ou transição de lifecycle.

## Consequências

- `reviewer_id` é um identificador configurado localmente, não uma identidade autenticada
  pelo provider; o operador precisa configurar uma credencial separada por mecanismo oficial.
- A rede do sandbox fica desabilitada. Um provider remoto exige Connector Manager e egress
  mediado, fora deste slice.
- A separação de perfil/fingerprint não prova que o modelo/conta é distinto se um worker local
  ignorar sua configuração; isso precisa ser garantido e auditado pelo operador.
- Um resultado de review não muda estado de tarefa; gates e integração seguem etapas
  independentes.

## Documentos relacionados

- [Reviewer independente local](../26-independent-review.md)
- [Security and autonomy](../04-security-autonomy.md)
- [Runtime adapter protocol](../22-runtime-adapter-protocol.md)
