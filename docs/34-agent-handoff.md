# 34 — Handoff para CLIs e agentes de desenvolvimento

Este guia permite retomar o desenvolvimento em uma sessão limpa, usando qualquer CLI ou
agente que consiga ler arquivos do repositório e executar comandos no shell. Não depende de
plugins, memória de conversa, instruções locais ignoradas pelo Git ou de um provider.

## Leia antes de editar

Na raiz do repositório, leia nesta ordem:

1. `AGENTS.md` e `CONTRIBUTING.md` para regras e comandos verificados.
2. `README.md` para a visão do produto e o mapa da documentação.
3. `docs/00-product-charter.md`, `docs/01-architecture.md` e `docs/04-security-autonomy.md`.
4. `docs/07-implementation-roadmap.md`, `docs/11-initial-backlog.md` e
   `docs/25-project-management.md` para estado e sequenciamento.
5. ADRs aceitos e testes diretamente relacionados à tarefa escolhida.

Os arquivos versionados acima são a fonte compartilhada. `.Codex/`, `.gubern/`, memórias de
agentes e configurações locais são ignorados pelo Git; nunca dependa deles para entender a
política ou o estado do projeto.

## Confira o checkout e o trabalho em andamento

Antes de escolher uma tarefa:

```bash
git status --short --branch
git branch --show-current
git fetch origin
git log -5 --oneline --decorate
git worktree list
```

Não sobrescreva, descarte ou reaproveite mudanças locais que não foram feitas por você.
Confira PRs abertas e o estado de `origin/main` antes de assumir que o backlog ou uma branch
continuam atuais. O checkout principal não é o local de implementação.

## Abra um worktree persistente

Para cada tarefa de escrita, use uma branch e um worktree próprios, criados a partir de
`origin/main`. Substitua `minha-tarefa` por um identificador curto e único:

```bash
mkdir -p .Codex/worktrees
git worktree add .Codex/worktrees/minha-tarefa -b feat/minha-tarefa origin/main
cd .Codex/worktrees/minha-tarefa
```

Nunca use `/tmp` ou outra pasta temporária para worktrees. Nunca permita dois escritores no
mesmo worktree. Se a branch ou o destino já existir, inspecione-os e escolha outro nome; não
remova nem force-recrie trabalho existente. `.Codex/` é persistente localmente, mas ignorado
pelo Git; commits e push da branch são necessários para preservar e compartilhar o resultado.

## Comandos e validação

Requisitos: Node.js 22.16 ou superior. Na raiz do worktree:

```bash
npm install
npm run check
bash ./scripts/validate-blueprint.sh
git diff --check
```

`npm run check` executa typecheck, build e a suíte `node:test`. A CI usa Node.js 22, 24 e 26.
Rode os checks exigidos em `CONTRIBUTING.md` antes do commit. Alterações comportamentais
precisam de testes; mudanças em contratos ou políticas precisam atualizar documentação e ADR
quando aplicável. Não invente flags, IDs de modelo, contratos de provider ou capacidades de
OAuth: verifique documentação oficial e a versão instalada.

## Entrega e retomada

- Faça commits pequenos e verificáveis na branch dedicada; não faça commit direto em `main`.
- Publique a branch e abra uma PR com resumo, checks, riscos e impacto de autorização/workspace.
- Só integre após os checks obrigatórios passarem e dentro da autorização já concedida para
  aquela ação. Aprovação para uma PR não autoriza deploy, migração destrutiva, efeito externo,
  ação financeira ou mudança de acesso.
- Ao encerrar, informe arquivos, commit, testes executados e resultados, decisões, limitações,
  impacto multi-workspace, uso/custo observado e aprovações pendentes.
- Se uma sessão terminar antes da entrega, retome pela branch/worktree e commits publicados;
  confira `git status`, PR e CI. Não confie apenas no histórico do agente anterior.

## Estado atual e próximos candidatos

O core local já cobre planejamento, lifecycle de tarefas, worktrees, runner sandboxed, adapter
de runtime, gates, relatórios, revisão independente, catálogos locais, Context Bridge local e
Event Ledger. Os quatro comandos de histórico (`runtime list`, `runner runs`, `gate checks`,
`review history`) são somente leitura; `runtime list` também exibe o uso reportado pelo worker
quando o registro tem métricas, como dado persistido e estimativa, sem billing manager nem
verificação de custo. Workers de provider, gateway autenticado e dispatch
durável seguem pendentes. `workspace validate <id>` inspeciona prontidão local sem escrita;
software exige Git/branch/ignore e business operations não. GUB-003 está implementado
localmente: schema formal, exemplo, validador runtime e `plan show/list` descrevem o mesmo
Task Envelope; `gubern plan --output json` continua imprimindo somente o envelope persistido.
O planner completo (GUB-004) segue pendente. O Context Bridge lê capabilities e métricas agregadas locais somente
com grants exatos e separados por workspace/permissão; isso não é um gateway autenticado.

### Registro da frente GUB-003

- Branch: `feat/gub-003-envelope-contract`; worktree:
  `.Codex/worktrees/feat-gub-003-envelope-contract`.
- PR: [#27](https://github.com/maurilio-vilela/gubern/pull/27). Os checks remotos do commit de
  implementação passaram em Node.js 22, 24 e 26 e no GitGuardian antes do commit de handoff.
  Confirme o estado atual da PR antes de integrar ou retomá-la.
- A PR #9 não foi alterada pela frente GUB-003; sua reconciliação foi isolada na Frente 2.
- Riscos residuais de GUB-003: envelopes locais malformados ou legados fora do contrato atual
  falham fechados até correção manual; plano e Event Ledger continuam sem transação ACID única;
  planner, dispatch durável, providers, gateway autenticado e control plane remoto seguem
  pendentes.

### Registro da Frente 2

- PR: [#9](https://github.com/maurilio-vilela/gubern/pull/9); branch:
  `docs/mundo-das-dunas-integration-model`; worktree:
  `.Codex/worktrees/docs-mundo-das-dunas-integration-model`.
- O merge `47cd3de` reconcilia a branch com o `main` `106e62d`. A resolução preserva a linha
  GUB-002 do `main` e a expansão GUB-024 da PR. O conteúdo reconciliado fica limitado a
  `README.md`, `docs/11-initial-backlog.md` e
  `docs/23-mundo-das-dunas-domain-and-integration-contract.md`; este handoff é o único registro
  operacional adicional.
- Os gates locais passaram com 104/104 testes, typecheck, build e validação do blueprint. Os
  checks remotos de `47cd3de` passaram em Node.js 22, 24 e 26 e no GitGuardian. O HEAD com este
  handoff também deve estar verde antes da integração da PR.
- A entrega é exclusivamente documental: nenhum módulo, endpoint, runtime ou integração
  Dialogix/FIRMVS passa a ser declarado implementado. Antes de usar o contrato em código, o
  líder técnico do FIRMVS deve validá-lo contra schemas, APIs e módulos reais. A coexistência
  de `docs/23-quality-gates.md` com o novo documento de número 23 permanece uma ambiguidade de
  numeração, sem colisão de arquivo, e não foi alterada nesta frente.
- Nenhuma outra PR aberta foi alterada. Não houve mudança de autorização, isolamento,
  credenciais, dados de clientes ou efeitos externos de negócio.

### Próxima workstream exata

Frente 3: revisar GUB-005 (retomada durable de dispatch/workers), a ADR-0025 e os contratos de
lifecycle/runtime; fechar o desenho e a Definition of Ready antes de implementar a menor fatia
que comprove recuperação consistente após restart. O aceite deve incluir testes de reinício e
replay, idempotência, recuperação de estado interrompido e falha fechada sem duplicar dispatch
ou efeitos. GUB-003 está entregue como dependência de envelope; dispatch durável não autoriza
worker de provider, gateway autenticado ou control plane remoto. GUB-008, GUB-013 e GUB-016
permanecem frentes separadas e exigem suas próprias revisões de autenticação, autoridade e egress.

Use o backlog como fonte de seleção, não esta lista como autorização. Não introduza execução
remota, integração ou mudança de lifecycle antes de revisar as ADRs e os limites de autoridade
aplicáveis.
