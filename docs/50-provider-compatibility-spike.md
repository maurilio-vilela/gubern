# 50 — Spike de compatibilidade dos providers (GUB-008, somente leitura)

- **Estado:** spike documental concluído para Claude Code, Antigravity e OpenCode, os três
  runtimes previstos na orquestração (`docs/01`, `docs/02`, `docs/07`). Recomenda o primeiro
  provider da classe B. **A classe B continua bloqueada** (`docs/49` §5): este documento cumpre
  só parte da condição 2 (spike) e não autoriza execução.
- **Data:** 2026-12-16
- **Depende de:** [docs/02](02-runtime-adapters.md), [docs/22](22-runtime-adapter-protocol.md),
  [docs/49](49-provider-worker-egress-design.md), [ADR-0004](adr/ADR-0004-runtime-and-credential-boundaries.md),
  [ADR-0038](adr/ADR-0038-provider-worker-egress-policy.md).

## 1. Método e limites

- **Local, somente leitura:** `command -v`, `--version` e `--help` (incluindo subcomandos) dos
  três CLIs instalados. Nenhum login, chave, chamada de modelo, leitura de configuração,
  cache, keyring ou arquivo de sessão.
- **Documentação oficial vigente:** code.claude.com e platform.claude.com (Anthropic),
  antigravity.google (Google), opencode.ai (docs V2, compatíveis com a v2.5.1). URLs na seção 6.
- O que não foi encontrado na documentação está marcado como **não documentado** e não deve
  ser assumido. Nenhuma flag abaixo foi exercitada além de `--help`.

| CLI | Binário | Versão |
|---|---|---|
| Claude Code | `~/.local/bin/claude` | 2.1.348 |
| Antigravity | `~/.local/bin/agy` | 1.5.31 |
| OpenCode | `~/.opencode/bin/opencode` | v2.5.1 |

Os binários ficam no home do usuário, fora das raízes permitidas pelo runner (`/usr`, `/bin`,
`/sbin`, `docs/22`). Usá-los no sandbox exigirá instalação auditada sob essas raízes.

## 2. Critérios (derivados de `docs/49` §5 e ADR-0004)

1. **Modo não interativo** com saída estruturada (JSON/NDJSON).
2. **Autenticação de serviço** (chave/identidade de serviço) permitida pelos termos para
   execução automatizada, sem login de consumidor compartilhado, copiado ou usado como proxy.
3. **Egress mediável:** proxy HTTP(S) e CA própria suportados, hosts conhecidos e tráfego não
   essencial desligável.
4. **Custo verificável** de forma independente do valor reportado pelo próprio worker.
5. **Permissões para execução sem humano:** negar por padrão o que exigiria confirmação.

## 3. Resultados por provider

### 3.1 Claude Code

| Critério | Evidência |
|---|---|
| Não interativo | `-p/--print`, `--output-format text\|json\|stream-json`, `--input-format stream-json`, `--json-schema`, `--no-session-persistence`, `--bare` (local `--help`). |
| Auth de serviço | `--bare` só aceita `ANTHROPIC_API_KEY` ou `apiKeyHelper` via `--settings`; nunca lê OAuth/keychain nem `CLAUDE_CODE_OAUTH_TOKEN` (`--help` + headless docs). Termos: produtos/automação devem usar chave da Claude Console ou provider de nuvem; é vedado rotear requisições com credenciais Free/Pro/Max/Ultra em nome de terceiros; pré-instalar em infraestrutura de agentes hospedada exige Commercial Terms. |
| Egress | `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` (sem SOCKS), `NODE_EXTRA_CA_CERTS`, mTLS opcional, `ANTHROPIC_BASE_URL` para gateway. Hosts essenciais: `api.anthropic.com`; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` desliga atualização, telemetria, error reporting e feature flags (o preflight do WebFetch ainda vai a `api.anthropic.com` salvo `skipWebFetchPreflight`). |
| Custo | `--output-format json` traz `usage` e `total_cost_usd`, que é **estimativa do cliente**, não fatura; `--max-budget-usd` (só `-p`) usa essa estimativa. Verificação independente: Usage & Cost API / Usage & Cost Analytics API da organização, com Admin key, agrupada por `api_key_id`/`workspace_id`, atraso ~30 min e custo diário. Não disponível em plano Team nem conta individual. |
| Permissões | `--permission-mode` (`default`/`manual`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`), `--permission-prompts none`, `--allowedTools`/`--disallowedTools`, `--tools`, `--restricted`. Desde v2.1.302 um `-p` sem modo nega o que pediria aprovação. |

### 3.2 Antigravity (`agy`)

| Critério | Evidência |
|---|---|
| Não interativo | `--print`, `--output-format text\|json\|stream-json`, `--input-format stream-json`, `--json-schema`, `--print-timeout`, subcomando `acp` (local `--help`). |
| Auth de serviço | Padrão é OAuth Google no keyring. Para headless/CI a documentação prevê `GEMINI_API_KEY` com `modelProvider: gemini` no `settings.json` ou ADC (`AGY_ADC_AUTH=true`); chave de service account **não documentada**. Termos vedam usar tokens OAuth fora do runtime oficial, usar o harness como proxy de modelo e compartilhar/pool de direitos entre usuários; permitem o harness sem modificação via ACP e headless. |
| Egress | Hosts documentados (Google OAuth, `cloudcode-pa`/`daily-cloudcode-pa`, `aicode`, `businessaicode*`, updater em `run.app` e `storage.googleapis.com`). **`HTTPS_PROXY` e CA própria para o tráfego do agente: não documentados**; `sandboxProxy` vale só para comandos de terminal. Telemetria é toggle da conta, sem chave em settings. |
| Custo | `agy usage --json` dá quota restante por grupo de modelos (indisponível com chave Gemini); `--output-format json` dá tokens. Custo monetário: **não documentado**. |
| Permissões | `--mode accept-edits\|auto\|plan`, `--sandbox`, `--settings`; `--dangerously-skip-permissions` é proibido pela política de `docs/02`. |

### 3.3 OpenCode

| Critério | Evidência |
|---|---|
| Não interativo | `opencode run --format json` (NDJSON), `--archived`, `serve` (API v2), `acp`, `--standalone` (local `--help`). Campos de custo no NDJSON: **não documentados**. |
| Auth de serviço | Chave de provider por variável de ambiente (ex.: `ANTHROPIC_API_KEY`) com `--standalone`, ou `{env:VAR}` no config; conta salva tem precedência sobre a variável, então o ambiente do worker não pode ter auth persistida. A credencial pertence ao provider configurado (Anthropic, NIM etc.), cujos termos se aplicam. |
| Egress | `HTTP(S)_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `baseURL` por provider; `"update": "disable"`, `"share": "disabled"`. Catálogo de modelos vem de `models.dev`, sem forma documentada de desligar na V2 (host extra a permitir ou bloquear). |
| Custo | `opencode stats --cost` local, derivado do próprio runtime; a verificação independente depende do console do provider por trás. |
| Permissões | `permissions` com `{action, resource, effect}`, última regra vence, padrão `ask`; `run --auto` aprova tudo que não for negado. Comportamento de `ask` em `run` sem `--auto`: **não documentado**. |

## 4. Recomendação: primeiro provider da classe B

> **Substituída em 2026-12-16** por [docs/51](51-owner-subscription-runtime.md) e ADR-0039: por
> decisão do operador, o primeiro provider é o Claude Code autenticado pela assinatura do dono
> no VPS dele. A análise abaixo continua válida para o perfil opcional `anthropic-api-service`.

**Claude Code em modo `--bare -p`, autenticado por chave de serviço da Claude Console**
(perfil `anthropic-api-service` de `docs/02`). É o único dos três que hoje atende os cinco
critérios com documentação explícita: autenticação de serviço sem login, proxy e CA
documentados, tráfego não essencial desligável, verificação de custo independente via API da
organização e negação por padrão em execução sem humano.

Ordem sugerida para os demais, sem compromisso:

2. **OpenCode**, com provider de chave de serviço: proxy documentado; pendências são o host
   `models.dev`, os campos de custo do NDJSON e o comportamento de `ask` em `run`.
3. **Antigravity**, bloqueado para a classe B até haver suporte documentado a proxy/CA para o
   tráfego do agente. Segue válido para uso interativo do operador (`docs/02`).

O perfil de assinatura do Claude Code (`claude-local-subscription`) continua apenas
interativo: os termos não o permitem como worker automatizado multiusuário.

## 5. Questões abertas antes da execução (não autorizadas aqui)

1. **Injeção de credencial × proxy:** com `HTTPS_PROXY` (túnel CONNECT) o proxy não altera
   cabeçalhos sem interceptar TLS; o Claude Code envia `x-api-key` a partir do ambiente. O
   caminho compatível com ADR-0038 é `ANTHROPIC_BASE_URL` apontando para um gateway local que
   recebe um placeholder e injeta a chave do vault. Isso exige: ler por inteiro a página de LLM
   gateway da Anthropic; e ajustar o avaliador de egress, que hoje nega `x-api-key` vindo do
   worker, para avaliar a saída do gateway e não a entrada.
2. **Conta e termos:** confirmar organização na Claude Console com Commercial Terms, workspace
   e chave dedicados ao worker e acesso à Usage & Cost (Analytics) API para conferir custo.
3. **Instalação auditada** do binário sob `/usr` com versão fixada e atualização desligada.
4. **Política de egress concreta:** `api.anthropic.com:443` e os caminhos efetivamente usados,
   a confirmar no gateway; demais hosts de `network-config` negados.
5. Páginas ainda não lidas por inteiro: LLM gateway, sandboxing e reference de env vars
   (`DISABLE_AUTOUPDATER`/`DISABLE_UPDATES` não confirmados).

## 6. Fontes

- Anthropic: `code.claude.com/docs/en/authentication`, `/headless`, `/legal-and-compliance`,
  `/network-config`, `/env-vars`, `/data-usage`, `/cli-reference`, `/permission-modes`,
  `/agent-sdk/cost-tracking`; `platform.claude.com/docs/en/manage-claude/usage-cost-api` e
  `/usage-cost-analytics-api`.
- Google: `antigravity.google/docs/cli/install`, `/docs/cli/headless`, `/docs/cli/reference`,
  `/docs/cli/commands/usage`, `/docs/cli/credits`, `/docs/business/networking`, `/terms`.
- OpenCode: `opencode.ai/docs/cli/providers`, `/docs/config`, `/docs/network`,
  `/docs/providers`, `/docs/cli/commands`, `/docs/permissions`, `/docs/troubleshooting`.
