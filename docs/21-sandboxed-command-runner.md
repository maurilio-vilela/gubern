# 21 — Runner Linux de comandos sandboxed

## Escopo desta entrega

O runner executa **um perfil de comando estático previamente autorizado** dentro do worktree
gerenciado de uma tarefa. Ele serve para verificações, build e testes em um checkout isolado.
Não despacha agentes, não recebe texto de comando do plano e não muda o estado da tarefa para
`completed`. Um resultado `completed` significa somente que o processo do perfil terminou
com código zero.

Run records usam `fsync` do conteúdo, rename atômico e `fsync` do diretório para persistir a
entrada após falha abrupta em filesystems que honram sincronização de diretório.

## Pré-requisitos

- Linux com namespaces de usuário habilitados.
- Usuário local sem privilégios (UID e EUID diferentes de zero); o runner recusa execução com privilégios de root.
- Bubblewrap (`bwrap`) e util-linux (`prlimit`).
- Binário do perfil instalado em `/usr`, `/bin` ou `/sbin`.
- Dependências do projeto já presentes no worktree; o namespace de rede é isolado.

Execute `gubern runner doctor`. A verificação faz um pequeno teste do sandbox com
`/usr/bin/true`; ela não executa comandos do projeto. Se ferramentas ou user namespaces
estiverem indisponíveis, a execução falha fechada. `gubern runner doctor` é somente
leitura: o probe não depende do estado local, portanto não cria o diretório de estado
em projeto vazio nem escreve registro ou ledger — aceita somente `--config` e falha
fechado em qualquer outra opção; `run` mantém a preparação de estado existente.

## Perfis locais

`gubern init` cria `.gubern/runner-profiles.yaml` com lista vazia e permissões `0600`.
A configuração é local e não deve ser commitada. Somente o operador deve editar esse
arquivo. Um exemplo está em `config/runner-profiles.example.yaml`. `gubern runner profiles`
é somente leitura: não cria o diretório de estado em projeto vazio e não escreve nenhum
registro; um estado existente sem `runner-profiles.yaml` continua falhando fechado.
Perfis runner não têm `workspace_id`, portanto não há filtro `--workspace` nesta operação.

Cada perfil contém exatamente:
- ID curto e único.
- Caminho absoluto de um executável sob `/usr`, `/bin` ou `/sbin`.
- Lista fixa de argumentos; sem interpolação ou valores oriundos do Task Envelope.
- Timeout, CPU e espaço de endereçamento por processo, margem de tasks sobre o UID real,
  tamanho máximo de cada arquivo e bytes totais capturados de stdout/stderr.

Shells e executáveis de elevação (`sh`, `bash`, `sudo`, `env`, `mount`, `nsenter` etc.)
são recusados como executável principal. Um programa como npm pode, internamente, iniciar
processos auxiliares; esses filhos continuam dentro do mesmo sandbox e dos limites do perfil.
Não inclua tokens, senhas ou argumentos secretos no arquivo de perfil.

## Preparar e executar

```bash
gubern plan "Run the FIRMVS test suite" --workspace firmvs --risk L1 --accept "Tests pass in the isolated worktree"
gubern task ready <task-id>
gubern task queue <task-id>
gubern worktree create <task-id>
gubern runner doctor
gubern runner profiles
gubern runner run <task-id> --profile node-tests
```

O runner exige tarefa `queued`, dependências elegíveis, perfil permitido e worktree gerenciado
que resolva exatamente para `.gubern/worktrees/<workspace>/<task-id>`. Não aceita caminho
ou comando fornecido pelo chamador. Uma trava exclusiva por workspace/tarefa impede duas
execuções concorrentes no mesmo worktree; a remoção do worktree é bloqueada enquanto o lock
existir.

## Isolamento aplicado

- Bubblewrap cria namespaces de usuário, PID, IPC, UTS e rede.
- A rede não é compartilhada; sem acesso a rede externa e sem sockets do host montados.
- Somente diretórios de sistema explicitamente montados ficam visíveis e em modo somente
  leitura. Diretórios pessoais e arquivos locais de credenciais não são montados.
- O worktree é montado em `/workspace` como o único diretório de projeto gravável.
- Antes de executar, o runner percorre o worktree sem seguir links simbólicos e bloqueia
  arquivos `.env` reais (templates `.env.example`, `.env.sample` e `.env.template` são permitidos),
  material de chave privada, arquivos de credenciais e diretórios `.ssh`, `.aws`, `.azure`,
  `.kube`, `.gnupg`, `.docker`, `secrets` e `credentials`. Arquivos com mais de um hard link
  também são bloqueados. A varredura tem limite de 50 mil entradas e profundidade 32; exceder
  qualquer limite bloqueia a execução.
- `--clearenv` elimina o ambiente herdado; HOME, TMPDIR, PATH e LANG recebem valores controlados. `/tmp` é um tmpfs novo limitado a 128 MiB.
- Capacidades Linux são removidas.
- `prlimit` define CPU e espaço de endereçamento por processo, `RLIMIT_NPROC` com margem
  sobre a contagem de tasks do UID real observada na inicialização, tamanho máximo de
  cada arquivo e descritores abertos.
- O processo supervisor aplica timeout, captura limitada de saída e envia SIGTERM/SIGKILL
  ao grupo de processos em timeout, cancelamento ou estouro de saída.

## Auditoria e persistência

Cada execução recebe UUID e arquivo privado em `.gubern/runs/<run-id>.json`. O registro
guarda workspace, task ID, perfil, hash SHA-256 do executável+argumentos, status, duração,
código de saída/sinal e contagem de bytes. Os argumentos reais, conteúdo de stdout/stderr,
código-fonte e variáveis do processo não são persistidos. A saída limitada é apresentada
somente no terminal local.

O Event Ledger recebe `task.runner.started` e `task.runner.completed` ou
`task.runner.failed`, com metadados allowlisted. O estado da tarefa permanece `queued`;
o operador/runtime precisa realizar verificação e revisão próprias.

Se o processo GUBERN terminar abruptamente, o registro pode permanecer `running` e o lock
pode ficar residual. A recuperação é manual: confirme que nenhum processo do runner permanece
ativo antes de remover lock. Não faça remoção automática por idade ou PID isolado.

## Limitações e modelo de ameaça

Este é um primeiro backend local Linux, não uma VM descartável nem uma fronteira contra
vulnerabilidades do kernel. O runner não implementa cgroups, quota agregada de disco do worktree,
contagem agregada de memória residente por grupo, limite de PIDs por tarefa, seccomp
customizado, snapshots ou rollback automático do worktree. `RLIMIT_AS` e `RLIMIT_CPU` são
por processo; o timeout supervisionado encerra o grupo. `RLIMIT_FSIZE` limita o tamanho
individual de arquivos, não o consumo total do volume.

`RLIMIT_NPROC` conta *tasks* (processos e threads) pelo UID real do usuário. O runner
observa a contagem inicial de tasks desse UID (`/proc/<pid>/task/*` dos processos do UID,
ADR-0034) e soma a margem configurada em `process_limit`; outros
processos/threads do mesmo usuário podem consumir essa margem durante a execução. Isso é um limite
best-effort de crescimento para processos que herdam esse rlimit, não substitui cgroup
`pids.max`. A semântica de `RLIMIT_NPROC` é definida pelo kernel Linux:
https://man7.org/linux/man-pages/man2/getrlimit.2.html

Não é adequado para executar código hostil de terceiros em um host com credenciais
privilegiadas.

Para código de origem não confiável, use worker dedicado, sem credenciais, com VM/container
descartável, cgroups, quotas e política de rede própria. macOS e Windows ainda não têm backend
implementado; nesses sistemas o runner recusa a execução.
