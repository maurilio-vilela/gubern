# 23 — Quality gates locais

## Escopo

O registro local de gates associa verificações determinísticas a um workspace e a perfis
estáticos já autorizados pelo runner. `gubern gate check <task-id>` executa os gates do
workspace no worktree gerenciado da tarefa. O processo continua sandboxed, sem rede, com o
filesystem de sistema em somente leitura e limites definidos no perfil.

O comando exige tarefa `queued`, dependências elegíveis e worktree gerenciado. Um lock
compartilhado com runner/runtime impede escrita concorrente no mesmo worktree. Os gates são
executados em sequência e todos rodam mesmo quando um deles falha. O estado da tarefa não é
alterado; sucesso de gates é evidência para uma futura etapa de revisão, não conclusão nem
integração.

## Configuração

`gubern init` cria `.gubern/gates.yaml` vazio com permissões `0600`. Configure-o com base em
[`config/gates.example.yaml`](../config/gates.example.yaml). Cada item possui:

- `id`: identificador único no workspace;
- `workspace_id`: workspace ao qual a verificação se aplica;
- `profile_id`: referência exata a um perfil autorizado em
  `.gubern/runner-profiles.yaml`;
- `required`: indica se a falha bloqueia o resultado agregado.

O registry rejeita campos extras, IDs duplicados, permissões amplas e arquivos acima de
128 KiB. A configuração não aceita comandos ou argumentos próprios; toda execução usa o
perfil fixo do runner. Perfil ausente ou não autorizado bloqueia o check antes do sandbox.

## Comandos e evidência

```bash
gubern gate list [--workspace <id>]
gubern gate check <task-id>
```

`gate list` é somente leitura: aceita apenas `--config` e `--workspace` (exato,
validado sintaticamente e contra o registry configurado), não cria o estado
quando ele ainda não existe e não escreve registro nem despacha nada. Com
`--workspace`, somente os gates daquele workspace validado são exibidos; um
registry inválido ou ausente num estado existente continua falhando fechado
antes do filtro. `gate check` permanece sem `--workspace` e exige tarefa
`queued` elegível.

O check grava `.gubern/gate-checks/<check-id>.json` com IDs, status, hash do comando,
duração, exit code e contagens de bytes. Nenhum stdout/stderr bruto é persistido. A saída
limitada dos processos pode ser exibida no terminal local. O Event Ledger recebe eventos de
início e resultado agregado com metadados allowlisted.
O registro é renomeado atomicamente e o diretório recebe `fsync` para persistir sua entrada.

Gates obrigatórios que não terminam com código zero resultam em check `failed` e exit code
não-zero da CLI. Gates opcionais também são executados e registrados, mas não bloqueiam o
resultado agregado. A coleta separada de mudanças está descrita em
[`docs/24-execution-reports.md`](24-execution-reports.md).

O registry de reviewers independentes vive em `.gubern/reviewers.yaml`: `gubern init` o cria
vazio (`version: 1`, `reviewers: []`, permissões `0600`) e cada etapa de revisão valida o
arquivo como subconjunto fechado — no máximo 128 reviewers, arquivo de até 128 KiB com
permissões `0600`, identificadores únicos e `workspace_id`/`profile_id` sintaticamente
válidos — falhando fechado em qualquer divergência. Os comandos são `gubern review list`
(somente leitura, com filtro opcional por `--workspace`), `gubern review run <task-id>`,
`gubern review show <review-id>` e `gubern review history`; o `run` exige reviewer
independente em relação ao autor da tarefa e executa somente-leitura pelo perfil
configurado. Semântica de evidência e limites estão em
[`docs/47-integration-evaluation.md`](47-integration-evaluation.md).

`gubern integration evaluate <task-id>` combina somente-leitura o gate check mais novo da tarefa com a review e o relatório mais novos e bloqueia deterministicamente quando há gate obrigatório falho ou evidência ausente/inconsistente; o veredito positivo é apenas ausência de evidência impeditiva e nunca autoriza integração. Semântica completa, códigos de motivo e o limite do vínculo gate↔snapshot em [docs/47](47-integration-evaluation.md).

## Limites

O operador local que controla `.gubern/gates.yaml` e `.gubern/runner-profiles.yaml` escolhe
quais comandos autorizados são considerados gates. O registry não prova que um teste mede
corretamente o aceite e não altera aprovação, estado de tarefa ou branch. O modelo do runner
Linux e seus limites best-effort continuam descritos em
[`docs/21-sandboxed-command-runner.md`](21-sandboxed-command-runner.md).

Se a CLI for encerrada abruptamente, o registro pode permanecer em `running`, tal como os
run records do runner, e o lock pode ficar residual. Confirme que nenhum processo da
execução anterior continua ativo antes de remover manualmente o lock residual; então execute
um novo check. Não remova o lock apenas por idade ou PID isolado.
