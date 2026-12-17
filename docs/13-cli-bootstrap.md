# 13 — Contrato da CLI inicial (GUB-001)

## Objetivo

Entregar uma CLI local utilizável para iniciar o GUBERN, validar o ambiente, consultar
workspaces cadastrados e materializar planos revisáveis. Esta fase não despacha agentes.

## Comandos implementados

Tabela do slice inicial (GUB-001). Comandos acrescentados depois estão no
`--help` e no bloco "Initial command vocabulary" do `README.md`; esta tabela
não é o inventário completo atual da CLI.

| Comando | Comportamento | Efeitos permitidos |
|---|---|---|
| `gubern init` | Cria `gubern.yaml`, um registry vazio quando não existe e `.gubern/plans/` | Cria somente arquivos locais do GUBERN; não sobrescreve `gubern.yaml` |
| `gubern doctor` | Verifica versão do Node, configuração e registry; mostra disponibilidade local dos workspaces | Somente leitura |
| `gubern workspace list` | Lista workspaces habilitados e status da variável de caminho | Somente leitura; não exibe caminhos absolutos |
| `gubern workspace validate <id>` | Valida raiz/state e prerequisitos Git conforme o tipo do workspace | Somente leitura; não cria estado nem exibe caminhos absolutos |
| `gubern plan <objective>` | Valida workspace, risco, critérios e orçamento e salva um Task Envelope | Escreve somente em `.gubern/plans/`; estado inicial `draft`; `--output json` imprime somente o envelope persistido em stdout |
| `gubern plan show <task-id>` | Exibe um envelope completo validado | Somente leitura; JSON sem campos derivados ou caminhos absolutos |
| `gubern plan list` | Lista todos os envelopes em ordem persistida | Somente leitura; array JSON, sem criar estado |
| `gubern runtime list`, `runner runs`, `gate checks`, `review history` | Inspeciona registros locais recentes | Somente leitura; metadados limitados, até 200 itens exibidos |
| `gubern doctor`, `gubern recovery plan` | Diagnostica registros/locks locais e orienta conferência manual | Somente leitura; não tenta inferir processo morto nem reconcilia estado |

Históricos aceitam `--task`, `--status` e `--limit` (1–200, padrão 200); consulte
[diagnóstico e retenção local](35-local-recovery-and-retention.md) para status e limites.

`gubern init` sincroniza os diretórios da configuração inicial após as gravações. As
listagens ajudam a localizar registros `running` após uma interrupção; não removem locks
nem alteram status, tarefas ou evidências.

## Configuração raiz

`gubern.yaml`:

```yaml
version: 1
workspace_registry: config/workspaces.yaml
state_dir: .gubern
default_workspace: null
```

- `workspace_registry` é resolvido em relação ao diretório de `gubern.yaml`.
- `state_dir` deve permanecer dentro da raiz do projeto; symlinks que escapem da raiz são recusados.
- `default_workspace` é opcional; quando não definido, `plan` exige `--workspace`.
- O registry mantém `root_path_env` como referência, não como caminho persistido.
  As variáveis precisam conter caminhos absolutos e não são impressas pela CLI.

## Plano e estado local

`gubern plan` exige `--workspace`, `--risk` e ao menos um `--accept`, salvo se um
workspace padrão estiver configurado. O plano contém ID, objetivo, workspace, risco,
critérios, restrições, referências de contexto, dependências e teto de custo/tempo.

Os arquivos são gravados atomicamente em `.gubern/plans/<task_id>.json`, com modo
`0600`; a pasta local usa modo `0700` em sistemas POSIX. `.gubern/` é ignorado pelo Git.
`--output json` aceita somente o valor `json` e imprime em stdout exatamente o mesmo Task
Envelope persistido, sem texto adicional ou caminho absoluto. Qualquer outro valor, ou a opção
duplicada, é recusado antes de criar o plano. Sem a opção, a saída textual é preservada.

O contrato formal está em `contracts/task-envelope.schema.json`, com exemplo em
`config/task-envelope.example.json`. `validateTaskEnvelope` aplica o mesmo contrato em toda
leitura; testes estruturais verificam conformidade entre schema, validador e fixtures sem
introduzir um validador JSON Schema genérico. `plan show` e `plan list` usam essa validação e
não criam estado local.

## Limites de segurança

- Neste slice inicial não havia shell runner, runtime adapter, Git write ou
  dispatch; runner (`runner`), runtime adapter (`runtime`) e worktrees Git
  (`worktree create`) foram entregues depois — ver `--help` e os guias
  específicos (`docs/21`, `docs/22`).
- Criar ou consultar um plano não executa trabalho.
- O registry é validado antes de listar ou planejar.
- Workspace desabilitado ou inexistente é recusado.
- A raiz do workspace precisa estar configurada e apontar para diretório absoluto existente.
- Falhas de configuração são fail-closed; status de diretório ausente é mostrado sem revelar
  caminho local.
- Neste slice inicial o GUBERN não lia arquivos internos do workspace;
  descoberta e leitura allowlisted de contexto chegaram depois com
  `workspace inspect`/`workspace context` (ver `docs/14` e `docs/16`).

## Critérios de aceite do primeiro slice

1. `init` cria arquivos somente quando ainda não existem.
2. `doctor` identifica configuração válida e sinaliza workspace não configurado.
3. `workspace list` não revela caminho absoluto nem segredo.
4. `plan` exige risco e critérios, persiste `draft` e não executa trabalho.
5. Plano sobre workspace desabilitado ou sem raiz configurada é recusado.
6. Testes cobrem inicialização, validação, persistência, symlink de escape e ausência de dispatch.

## Próximos incrementos

- Avaliar distribuição multiplataforma, completions e atualização.
- Introduzir uma interface de state store antes de adotar SQLite/PostgreSQL.
