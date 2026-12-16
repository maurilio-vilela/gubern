# 02 — Runtimes, CLIs e execução

## Princípio

GUBERN controla tarefas e políticas; cada fornecedor continua responsável pela própria autenticação, quota e execução do agente. O adapter não deve capturar tokens privados, exportar cookies ou fingir ser um endpoint de modelo.

## Claude

- Uso local interativo: executar o Claude Code original, com login feito pelo próprio usuário.
- Automação contínua/headless: preferir Claude Agent SDK ou API oficial com chave e faturamento apropriados.
- Não transformar a autenticação de Claude Max em gateway, pool de workers ou proxy para outras aplicações.
- Separar perfil `claude-local-subscription` de `anthropic-api-service`; o segundo pode rodar em VPS com credencial de serviço e orçamento dedicado.
- Perfil `claude-owner-subscription` (ADR-0039, `docs/51`): o Claude Code oficial, logado pelo próprio dono no VPS dele sob usuário dedicado, executado pelo GUBERN sem que o orquestrador leia ou guarde a credencial; dono único, sem pool, pausa ao atingir o limite. É o primeiro provider previsto da classe B; `anthropic-api-service` fica opcional, com aprovação explícita. Provado de ponta a ponta em 2026-12-16 ([docs/53](53-owner-runtime-phase-proof.md)).

## Antigravity

- Adapter invoca o CLI original em modo headless ou ACP, conforme a interface suportada pela versão instalada.
- `agy usage --json` é a fonte de telemetria de quota quando disponível na versão instalada.
- Permissões devem usar allowlists por ferramenta e diretório. Não usar flags que aprovem automaticamente todas as ações em repositórios sensíveis.
- Não exportar a autenticação/cache para dentro do GUBERN nem disponibilizar o login como proxy de modelo.
- Configurar modelo e esforço por perfil, validando os valores aceitos com `agy --help` e a documentação vigente. Não hardcode IDs não confirmados.

## OpenCode

- Adapter preferencial via ACP ou API HTTP do servidor OpenCode.
- NVIDIA NIM e outros providers são configurados no próprio OpenCode com credenciais de provider; GUBERN apenas referencia o perfil já configurado.
- Usar `session_id` e IDs de mensagens/tarefas para correlação; nunca assumir que uma resposta de agente é estruturada sem validação.
- Capturar uso/tokens quando retornado pelo runtime/provider; custo estimado não deve ser apresentado como fatura oficial.

## Agentty

Agentty é opcional como estação local de desenvolvimento, interface de sessões, worktrees e monitoramento. Não é o orquestrador durável nem requisito para workers do VPS. Não fazer do seu banco interno ou de formatos de sessão privados dependência crítica do GUBERN.

## Worker local e worker VPS

### Worker local (fase inicial)
- Serviço local sob systemd ou processo supervisionado.
- Mantém conexão outbound autenticada ao control plane.
- Só recebe tarefas destinadas aos diretórios e runtimes allowlisted.
- Cada tarefa de código usa um Git worktree e branch próprios.
- Limites de CPU/RAM/concurrency e timeout por execução.

### Worker VPS (fase posterior)
- Container ou VM isolada por classe de risco.
- Secrets via Docker Secrets, secret manager ou systemd credentials.
- Preferir API keys/identidades de serviço dos provedores para execução 24/7.
- Não presumir que login de assinatura de consumidor pode ser usado headlessly, agrupado ou compartilhado no servidor.

## Sandbox e Git

1. Criar branch com nome derivado de `task_id`.
2. Criar worktree fora do checkout principal.
3. Montar somente diretórios necessários.
4. Bloquear `.env`, chaves, arquivos de sessão e diretórios sensíveis por padrão.
5. Rodar comandos em allowlist; pedir elevação de privilégio quando necessário.
6. Registrar diff, comandos, saídas de teste e artefatos.
7. Descartar worktree só após persistir artefatos e resultado.

Nunca permitir dois agentes com escrita concorrente no mesmo worktree. Dependências entre tarefas são expressas no DAG; integrações concorrentes usam branches separadas e uma etapa explícita de merge/rebase.


## Managed Git worktrees

Antes de existir um runtime de agente, a CLI pode preparar isolamento por tarefa:

- cada plano usa um branch gerado `gubern/<workspace>/<task-id>`;
- cada branch tem um checkout em `.gubern/worktrees/<workspace>/<task-id>`;
- criação parte do commit da branch base configurada, sem mover o checkout principal;
- metadados locais registram o repositório, branch, commit-base e data de criação;
- remoção só é permitida quando não há alterações rastreadas nem arquivos não rastreados;
- a branch é preservada após a remoção do diretório.

O Worktree Manager sozinho não é um sandbox. A primeira camada executável foi adicionada em
`src/sandbox-runner.ts`: perfis estáticos autorizados são executados no Linux via Bubblewrap
e `prlimit`, com namespaces de usuário/PID/IPC/UTS/rede, sistema base somente leitura,
worktree gravável, ambiente limpo, timeout, limites de saída e auditoria metadata-only.

Essa camada executa comandos fixos de build/teste, não um runtime de agente. Não aceita
comando ou argumento vindo do Task Envelope, não instala dependências nem dá acesso de rede
ao processo. O registro de um perfil com exit code zero não marca a tarefa como concluída.
O contrato local de sessão e o adapter de processo `gubern.runtime.v1` foram adicionados em
`src/runtime-adapter.ts`. Um worker local precisa implementar o protocolo NDJSON; veja
`docs/22-runtime-adapter-protocol.md`. Ainda não há worker/vendor incluído para Claude,
OpenCode ou Antigravity. O processo continua Linux-only, com rede isolada, sem credenciais do
host e sem estado `completed` automático. O backend exige Bubblewrap, util-linux, namespaces
de usuário funcionais e usuário local não-root; consulte `docs/21-sandboxed-command-runner.md`.
