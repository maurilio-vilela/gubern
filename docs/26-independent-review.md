# 26 — Reviewer independente local

## Escopo

`gubern review run <task-id> --reviewer <id> --report <report-id>` inicia um processo
reviewer separado para um relatório específico. O CLI valida que a tarefa está `queued` e
elegível, que o reviewer está autorizado para o workspace, que o relatório pertence à tarefa
e que o worktree ainda corresponde ao snapshot de arquivos reportado.

O processo é iniciado pelo runner Linux em sandbox separado, sem rede, ambiente herdado ou
credenciais de host. O worktree é montado como `/workspace` somente para leitura. O processo
recebe por stdin o Task Envelope e os metadados do relatório, e pode ler o código do próprio
workspace. A saída precisa respeitar `gubern.review.v1`; findings só podem citar paths
presentes no relatório selecionado.
Findings estruturados são salvos por rename atômico e `fsync` do diretório pai; a CLI só
apresenta o registro como persistido após essa sincronização.

## Configuração e independência

`gubern init` cria `.gubern/reviewers.yaml` vazio com permissões `0600`. Configure uma
identidade local ligada ao workspace e a um perfil estático do runner, usando
[`config/reviewers.example.yaml`](../config/reviewers.example.yaml). O executável deve ser um
worker instalado e auditado que implemente o protocolo. Nenhum provider ou modelo vem
incluído.

Se a tarefa tiver Runtime Sessions, o CLI rejeita reviewer que reutilize o ID/perfil do
executor ou o mesmo hash de executável+argumentos. O registry `reviewer_id` é uma identidade
configurada pelo operador local; não é autenticação independente emitida por um provider. O
worker deve usar a identidade/credencial separada que o operador configurou por mecanismo
oficial. Essa credencial não é fornecida pelo GUBERN. Como a rede do sandbox está desligada,
workers que dependam de LLM remoto aguardam Connector Manager e egress mediado.

## Resultado e autoridade

```bash
gubern review list [--workspace <id>]
gubern review run <task-id> --reviewer <id> --report <report-id>
gubern review show <review-id>
```

`review list --workspace <id>` é somente leitura: valida o workspace no registry
configurado, aplica o filtro exato sobre os reviewers já validados por
`loadReviewerProfiles` e não cria estado em projeto vazio — `run` mantém a
preparação de estado existente. Estado existente sem `reviewers.yaml`
continua falhando fechado.

`review show <review-id>` é somente leitura: aceita somente `--config` (no
máximo uma vez) e valida o Review ID UUID antes de qualquer leitura, sem
criar `.gubern` em projeto vazio; estado ausente ou revisão ausente falha
fechado sem criar artefato. A execução (`review run`) mantém a preparação de
estado existente.

O worker retorna somente findings estruturados: ID, severidade, título, path, linha opcional,
resumo curto e flag `blocking`. A saída completa do processo não é persistida. O registro
privado em `.gubern/reviews/` guarda os findings validados e metadados do processo; o Event
Ledger registra contagens, IDs e status, sem textos dos findings.

O reviewer não recebe canal de escrita: `/workspace` é read-only, o perfil é fixo, não há
campo de aprovação no protocolo, e o resultado não muda lifecycle ou branch. Findings
impeditivas são evidência para uma futura decisão de integração. A avaliação local somente-leitura
`gubern integration evaluate <task-id>` aplica esse bloqueio sobre os registros mais novos (gate check,
review e relatório mais novos da tarefa) sem alterar a tarefa nem aplicar enforcement no merge; o veredito
positivo é apenas ausência de evidência impeditiva. Semântica completa em [docs/47](47-integration-evaluation.md).
Não existe merge ou aprovação automática.

## Limites e recuperação

- Process separation e fingerprint distinto não provam que um provider usa modelo/conta
  diferente. `reviewer_id` sozinho não é identidade autenticada.
- O sandbox depende do backend Linux Bubblewrap + `prlimit` e de usuário sem privilégios.
- Request e stdout têm limite de 256 KiB/1 MiB conforme runner/profile; resposta fora do
  schema, com path fora do relatório ou identidade divergente é `protocol_error`.
- Crash abrupto pode deixar o registro `running` e lock residual; inspecione o processo antes
  de remover manualmente lock. Não remova por idade ou PID isolado.
- Reviewer é uma fonte de findings, não substitui gates determinísticos, revisão humana
  exigida por policy ou autorização vinculada à ação.
