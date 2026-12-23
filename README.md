# GUBERN

**Governing work across engineering and business operations**
**Tagline:** Governed execution. Connected operations.

GUBERN combines an engineering control plane with an executive operating Office. The owner
works through a virtual CEO who coordinates department managers and project leads, while
GUBERN orchestrates agents, repositories, productivity tools, workflows and connected
business systems under explicit permissions and audit.

> Working identity selected on 12 December 2026. Trademark and domain clearance are
> still pending; see [name validation](docs/09-name-validation.md).

## Product principles

1. **Plan before execution.** Objectives become scoped tasks with dependencies, owners,
   acceptance criteria, risk levels and budgets.
2. **One authority per boundary.** A task receives only the workspace, repository, tools
   and credentials explicitly granted to it.
3. **Parallelism without shared writes.** Independent tasks use separate branches and
   Git worktrees; integration is an explicit stage.
4. **Deterministic gates decide delivery.** Tests, type checks, security checks, policy
   checks and independent review are required according to risk.
5. **Runtimes keep their own identity.** GUBERN invokes supported CLIs/SDKs/APIs and does
   not extract private sessions, copy cookies or turn consumer subscriptions into a proxy.
6. **Human authority remains explicit.** External, destructive, financial, production
   and access-control effects require an approval bound to the exact action.
7. **Audit by default.** Plans, dispatches, tool calls, approvals, artifacts, tests,
   costs/usage and final outcomes are correlated and reviewable.

## What GUBERN is

- A governed control plane for engineering and business operations.
- An executive Office where the owner interacts with a virtual CEO.
- A department and project-agent hierarchy with queues, briefings and approvals.
- A work hub for connected productivity tools, business applications, MCP servers and APIs.
- A CLI-first core (`gubern`) with an Office web experience as a first-class interface.
- A portfolio system for three distinct business fronts: Mundo das Dunas tourism, Dialogix SaaS and FIRMVS SaaS.
- Separate engineering workspaces and commercial operations for Dialogix/FIRMVS, coordinated by the GUBERN Office.
- A platform that can start locally and grow into durable, distributed workers.

## What GUBERN is not

- A model, chatbot or generic prompt wrapper.
- A replacement for Claude Code, Antigravity, OpenCode, Git, CI or the source systems.
- A shared credential pool or a proxy for consumer subscription accounts.
- An implicit super-admin for FIRMVS or Dialogix.
- A system that lets an agent approve its own risky action or rewrite its own policy.

## Initial command vocabulary

```bash
gubern init
gubern doctor [--output json]
gubern status --stale-after <seconds> [--output json]
gubern workspace list [--output json]
gubern workspace validate <workspace-id> [--output json]
gubern workspace inspect <workspace-id>
gubern workspace context <workspace-id> --file <path>
gubern ledger list --limit 20 [--workspace <id>] [--event-type <type>] [--output json]
gubern ledger summary [--workspace <id>] [--output json]
gubern ledger freshness --stale-after <seconds> [--output json]
gubern ledger verify [--output json]
gubern ledger gaps [--workspace <id>] [--output json]
gubern ledger trace --correlation <id> [--output json]
gubern alerts --stale-after <seconds> [--output json]
gubern briefing --stale-after <seconds> [--workspace <id>] [--since <iso>] [--until <iso>] [--output json]
gubern org-view --stale-after <seconds> [--workspace <id>] [--output json]
gubern org-view --stale-after <seconds> --output html --output-file <path-inside-project>
gubern plan <objective> [--output json]
gubern plan show <task-id>
gubern plan list [--status <status>] [--workspace <id>]
gubern plan dag [--output json] [--workspace <id>]
gubern plan decompose --file <path-inside-project> [--apply] [--output json]
gubern plan revise <task-id> [--objective <text>] [--risk <L0-L4>] [--accept <text>] [--output json]
gubern plan risk <task-id> [--output json]
gubern worktree create <task-id>
gubern worktree list [--workspace <id>] [--output json]
gubern worktree remove <task-id>
gubern task list [--status <status>] [--workspace <id>] [--output json]
gubern task show <task-id>
gubern task ready <task-id>
gubern task queue <task-id>
gubern task scheduler [--workspace <id>] [--output json]
gubern task cancel <task-id>
gubern runner doctor [--output json]
gubern runner profiles [--output json]
gubern runner runs [--workspace firmvs] [--output json]
gubern runner run <task-id> --profile <id>
gubern gate list [--workspace firmvs] [--output json]
gubern gate checks [--workspace firmvs] [--output json]
gubern gate check <task-id>
gubern report <task-id>
gubern review list [--workspace firmvs] [--output json]
gubern review history [--workspace firmvs] [--output json]
gubern review run <task-id> --reviewer <id> --report <report-id>
gubern skill list [--workspace firmvs] [--output json]
gubern skill validate [--output json]
gubern skill verify firmvs golang-pro
gubern connector list [--output json]
gubern connector validate [--output json]
gubern coherence [--workspace <id>] [--output json]
gubern agent list [--output json]
gubern agent register --file <definition.yaml> --as <owner-id>
gubern agent retire <id> --as <owner-id>
gubern agent assign <task-id> <agent-id> --as <owner-id>
gubern memory write --domain <d> --workspace <ws> --kind <k> --title <t> --file <f> --as <owner-id>
gubern memory show --agent <id> --as <owner-id> [--output json]
gubern memory remove <note-id> --as <owner-id>
gubern ceo ask --workspace <ws> --file <message> [--conversation <id>] --as <owner-id>
gubern ceo list --as <owner-id> [--output json]
gubern ceo thread <id> --as <owner-id> [--output json]
gubern delegation list --as <owner-id> [--output json]
gubern delegation show <id> --as <owner-id> [--output json]
gubern delegation approve <id> --as <owner-id>
gubern delegation reject <id> --as <owner-id>
gubern delegation dispatch [task-id] --as <owner-id> --profile <id> [--workspace <ws>] [--output json]
gubern vault init-key <absolute-path-outside-project>
gubern vault list [--output json]
gubern vault generate <ref> --workspace <ws> --domain <d> --as <owner-id>
gubern vault remove <ref> --as <owner-id>
gubern vault rotate <absolute-path-outside-project> --as <owner-id> --confirm-rotate yes [--key-id <id>] [--output json]
gubern routine list [--output json]
gubern routine create --file <definition.yaml> --as <owner-id>
gubern routine approve <id> --as <owner-id>
gubern routine pause <id> --as <owner-id>
gubern routine resume <id> --as <owner-id>
gubern routine tick [--output json]
gubern routine serve [--port <n>]
gubern route list [--output json]
gubern route validate [--output json]
gubern route resolve routine-engineering [--task <task-id>] [--output json]
gubern route reserve routine-engineering --task <task-id> [--output json]
gubern route release routine-engineering --task <task-id> [--output json]
gubern route consume <profile> --task <task-id> --amount <n> --currency <ISO>
gubern route refund <profile> --task <task-id> --amount <n> --currency <ISO>
gubern route budget <profile> --task <task-id> [--output json]
gubern bridge capabilities <producer> --workspace <consumer>
gubern bridge metrics <producer> --workspace <consumer>
gubern bridge brief <producer> --workspace <consumer> [--output json]
gubern bridge request <producer> --workspace <consumer> --title <text> [--ttl-seconds <s>] [--output json]
gubern bridge requests <producer> --workspace <consumer> [--output json]
gubern bridge request-review <producer> --workspace <consumer> --request <id> --decision accepted|rejected [--output json]
gubern bridge request-plan <producer> --workspace <consumer> --request <id> --risk <L0-L4> --accept <text> [--constraint <text>] [--max-cost <n>] [--currency <ISO>] [--timeout <s>] [--output json]
gubern bridge request-comment <producer> --workspace <consumer> --request <id> --comment <text> [--output json]
gubern bridge request-comments <producer> --workspace <consumer> --request <id> [--output json]
gubern bridge request-decision <producer> --workspace <consumer> --request <id> [--output json]
gubern bridge request-plan-link <producer> --workspace <consumer> --request <id> [--output json]
gubern runtime run <task-id> --profile <id>
gubern runtime status <session-id>
gubern runtime recover <session-id> --confirm-process-stopped yes
gubern runtime retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes
gubern runtime auto-retry <session-id> --profile <id>
gubern runtime supervisor start
gubern runtime supervisor stop
gubern runtime list [--workspace firmvs] [--output json]
gubern runtime cost [--workspace firmvs] [--output json]
gubern runtime supervisor status [--output json]
gubern recovery plan [--output json]
gubern integration evaluate <task-id>
gubern report show <report-id>
gubern review show <review-id>
gubern run <plan-or-task>
gubern wave status
gubern audit <run-id>
```

Implemented now: `init`, `doctor`, `workspace list/inspect/context/validate`, `plan` with `plan show/list`,
`ledger list/verify`, `worktree create/list/remove`, local task lifecycle/queue inspection (`task list/show/ready/queue/cancel/scheduler`; `task show` read-only without creating state), a Linux sandboxed static-profile command runner (`runner doctor/profiles/run/runs`), deterministic quality gates (`gate list/check/checks`), metadata-only worktree reports (`report`/`report show` read-only without creating state), a local independent-review adapter (`review list/run/show/history`; `review show` read-only without creating state), and a workspace-scoped skills metadata registry with local content verification (`skill list/validate/verify`; `skill validate` read-only without creating state), plus a metadata-only workspace-scoped connector catalog (`connector list/validate`), and logical model routing metadata validation (`route list/validate`) plus read-only local route resolution (`route resolve`, capability/candidates as opaque unverified references, declared budget ceiling only with `--task`, never dispatch) and a local persisted declared-ceiling reservation (`route reserve`, one private metadata-only record per task+profile with an auditable fingerprint, `route.budget_reserved` ledger event, cost/quota always `unverified`, never official quota, no candidate/provider selection or dispatch) plus its explicit local release (`route release`, a separate private metadata-only release record bound by reservation id+fingerprint without rewriting the reservation, one `route.budget_released` ledger event, idempotent replay, no expiry, consumption or dispatch) and auditable partial consumption of the declared ceiling (`route consume <profile> --task <id> --amount <n> --currency <ISO>`, one append-only private record per explicit invocation chained by sequence/accumulated amount against the persisted declared ceiling, currency must equal the declared one, exactly-at-ceiling allowed and excess refused fail-closed, released/absent reservations refused, one `route.budget_consumed` ledger event, cost/quota always `unverified`, no worker-usage import, provider selection or dispatch) plus an auditable partial refund of effectively consumed amount (`route refund <profile> --task <id> --amount <n> --currency <ISO>`, one append-only private record per explicit invocation chained by sequence/refunded total against the persisted reservation, never above the gross consumed amount, released/expired/absent reservations refused fail-closed, one `route.budget_refunded` ledger event, no consumption rewritten and no money moved, cost/quota always `unverified`, no worker-usage import, provider selection or dispatch; thereafter consumption and projection use the net amount = gross − refunded, with refunded headroom re-consumable to the declared ceiling) plus a read-only effective-ceiling projection (`route budget <profile> --task <id>`, composes only the persisted reservation/release/consumption/refund records of the exact pair through the already-validated listings, revalidates the consumption and refund chains and refuses post-release or post-expiry consumptions/refunds, reports the locally accumulated net amount alongside gross consumed and refunded totals, the remaining declared ceiling and the derived state always `unverified`, and never writes a record, event or state). The reviewer runs in a separate process with a read-only worktree and returns structured findings; no reviewer worker/provider is bundled or configured by default. The skills registry does not install or execute skill content; `skill verify` compares its declared checksum against the bounded local tree. The connector catalog has only proposed/deprecated states and does not authenticate or grant access. The route catalog validates logical profiles and policy rules without selecting or invoking a provider. Gates and reviews do not complete or integrate a task. The provider-neutral `gubern.runtime.v1` adapter (`runtime run/status/list/recover`) also requires a separately installed worker; new sessions use the local v2 record for stable dispatch identity, idempotent replay and explicit `interrupted` reconciliation without changing the wire protocol. `runtime status` is read-only without creating state. Recovery inspection through doctor/recovery plan and history filters are read-only; `gubern status --stale-after <seconds> [--output json]` composes one read-only local view (workspace readiness, task counts, recovery/locks, verified ledger summary, audit gaps, freshness, operational alerts and worker-reported cost labelled `unverified`) without creating state or writing events. The connector catalog listings (`connector list|validate`) are likewise read-only and accept the same additive `--output json` projection. See the [local recovery and retention guide](docs/35-local-recovery-and-retention.md). Commands such as `run`, `wave` and `audit` remain planned, not implemented.

## Operator guide — local views, vault rotation and delegation dispatch

Conventions for every command below: run from an initialized project root
(`gubern init`, or pass `--config <path>`), with workspace roots exported as
absolute `GUBERN_WORKSPACE_*` variables; start with `gubern doctor`. Where
listed, `--output json` is the only accepted value — automation should parse
JSON, never the human text (at this stage that text is emitted in Portuguese).
Every example in this section was executed in a temporary project
(`test/operator-guide-c9-26.test.ts`); vault keys and runtime workers in those
runs were temporary files and fakes, never real credentials or providers.

### Executive briefing (read-only, ADR-0055)

```bash
gubern briefing --stale-after 3600 [--workspace <id>] [--since <iso-8601>] [--until <iso-8601>] [--output json]
```

`--stale-after <seconds>` is required. `--since` (inclusive) / `--until`
(exclusive) select a period over ledger `recorded_at` and plan `created_at`;
`--clock-tolerance-seconds` is an optional declared-clock tolerance (absent
means `clock_unverified`, there is no universal default). Every number carries
its `source` and `as_of` (task plans, the verified Event Ledger, operational
alerts). With no local observations the briefing reports
`"observation": "sem_observacoes"` and zeros — never "healthy" or on-target
claims. No external source, forecast, goal or scheduled delivery is involved:

```text
Briefing executivo local (somente leitura; avaliado em 2026-12-23T08:25:05.031Z):
  Sem observações locais sob o filtro informado (nenhum plano, evento ou alerta local).
  Tarefas (fonte task-plans): 0 (draft=0, ready=0, queued=0, running=0, waiting_approval=0, completed=0, failed=0, cancelled=0).
  Event Ledger (fonte event-ledger): 0 evento(s).
```

### Organization view (read-only, static HTML, ADR-0056)

```bash
gubern org-view --stale-after 3600 [--workspace <id>] [--output json]
gubern org-view --stale-after 3600 --output html --output-file org-view.html
```

`--stale-after <seconds>` is required. Text and `--output json` create no
state. The HTML form requires `--output-file` **inside the project root**
(paths outside are refused) and writes exactly that one file: a single
self-contained report with no `<script>`, no external URL/CDN resource, no
server or port — open it from disk. All user-derived text is HTML-escaped.

### Cross-coherence (read-only diagnostic, never repairs)

```bash
gubern coherence [--workspace <id>] [--output json]
```

Cross-checks local plans, Context Bridge links, budget reservations/releases/
consumptions/refunds, the Event Ledger, agents, assignments, delegations,
routines, memory and CEO conversations. Findings are printed with stable
codes and their sources; fixing them is manual — the command creates,
changes and repairs nothing, and exits `0` even when findings exist (it is a
diagnostic, not a gate; use `gubern doctor`/`status` for the operational
view):

```text
Coerência cruzada local (somente leitura): 0 achado(s) (planos 0; ...; estado local presente).
Diagnóstico somente leitura: nenhum arquivo, evento ou estado foi criado, alterado ou reparado.
```

### Vault master-key rotation (local file vault, ADR-0050)

Master-key files must live **outside the project and outside the state
directory**, be `0600`, and contain 32 random bytes in hex; the active key is
selected by `GUBERN_VAULT_KEY_FILE`. Rotation re-encrypts every entry to a new
master key — it does not change the secret values themselves (rotate those at
their issuers separately) and cannot reach copies outside the live state:

```bash
gubern vault init-key /path/outside-the-project/k1.key   # keep a backup of every key outside this machine
gubern vault init-key /path/outside-the-project/k2.key
export GUBERN_VAULT_KEY_FILE=/path/outside-the-project/k1.key
gubern vault generate webhook/daily --workspace <ws> --domain <domain> --as <owner-id>  # secret value shown once
gubern vault rotate /path/outside-the-project/k2.key --as <owner-id> --confirm-rotate yes [--key-id <id>] [--output json]
export GUBERN_VAULT_KEY_FILE=/path/outside-the-project/k2.key
gubern vault list
```

Without the exact `--confirm-rotate yes` (or `--as <owner-id>`) the rotation
is refused **before** anything is mutated; an insecure new key (for example
mode `0644`) is likewise refused. The old key file is never deleted or moved
by GUBERN: switch `GUBERN_VAULT_KEY_FILE` to the new key, confirm
`gubern vault list` works, and only then retire the old file yourself. If a
rotation is interrupted, re-run it with the **same** new key file (and the
same `--key-id`, if one was used) to resume idempotently; a mixed state
refuses a different key id. This covers the local file vault only — real
provider credentials, OAuth and grants remain separate human-gated work
(GUB-012).

### Delegation dispatch (ADR-0048)

During a runtime run an agent may propose delegations. With a profile whose
`external_content` is `none` the proposal mode is `auto` (a queued child task
is created); otherwise it is `approval` (a pending proposal waits for the
owner). Dispatch never approves anything:

```bash
gubern delegation list --as <owner-id> [--output json]
gubern delegation show <proposal-id> --as <owner-id> [--output json]
gubern delegation approve <proposal-id> --as <owner-id>   # approving only queues the child task
gubern delegation reject <proposal-id> --as <owner-id>
gubern worktree create <child-task-id>                    # every checkout-touching execution requires it
gubern delegation dispatch [<child-task-id>] --as <owner-id> --profile <id> [--workspace <ws>] [--output json]
```

`dispatch` (Etapa 1) is the explicit operator command: it reuses the normal
`runtime run` path — ceilings and risk are rechecked fail-closed at dispatch
time, agent tasks require a protocol-v2 profile, and without a task id it
dispatches every eligible queued child in scope. Repeating the same command
is an idempotent replay; the worker is not started twice. To stop all
dispatches immediately, set `GUBERN_DELEGATION_AUTO_DISPATCH_KILL=1` (the
legacy `GUBERN_DELEGATION_AUTO_DISPATCH_DISABLED=1` is also accepted): the
command then reports `kill_switch_active: true` with zero dispatches, and
unset the variable to resume.

Honest boundary: the Etapa 2 tick hook exists in the library
(`RuntimeBackoffSupervisor` `delegationAutoDispatch`, off by default,
per-workspace ceilings via programmatic config), but the CLI
`runtime supervisor start` today wires backoff retries and routines only —
there is no CLI flag that enables automatic tick dispatch. The worked
example in `test/operator-guide-c9-26.test.ts` uses a FAKE in-process runtime
adapter; a real dispatch needs your own configured runtime profile and worker
(none is bundled). Alerts/status surface blocked delegation children
(`delegation_dispatch_blocked`) instead of silently dropping them.

## Documentation map

- [Product charter](docs/00-product-charter.md)
- [Logical architecture](docs/01-architecture.md)
- [Runtime adapters and execution](docs/02-runtime-adapters.md)
- [Office workspace and Context Bridge](docs/03-office-and-context-bridge.md)
- [Security and autonomy](docs/04-security-autonomy.md)
- [Skills and MCP governance](docs/05-skills-governance.md)
- [Model routing and budgets](docs/06-model-routing-and-budgets.md)
- [Implementation roadmap](docs/07-implementation-roadmap.md)
- [Authority model](docs/08-authority-and-mcp-access.md)
- [Name validation](docs/09-name-validation.md)
- [Implementation plan](docs/10-implementation-plan.md)
- [CLI bootstrap contract](docs/13-cli-bootstrap.md)
- [Workspace discovery](docs/14-workspace-discovery.md)
- [Mundo das Dunas business workspace](docs/15-mundo-das-dunas.md)
- [Mundo das Dunas domain and integration contract](docs/23-mundo-das-dunas-domain-and-integration-contract.md)
- [Business portfolio and commercial operations](docs/17-business-portfolio-and-commercial-operations.md)
- [Bounded workspace context retrieval](docs/16-workspace-context-retrieval.md)
- [Local Event Ledger](docs/18-event-ledger.md)
- [Event Ledger summary](docs/30-event-ledger-summary.md)
- [Event source provenance and freshness](docs/31-event-source-freshness.md)
- [Context Bridge publication and local read contracts](docs/32-context-bridge-publication-contract.md)
- [Context Bridge local capabilities read](docs/33-context-bridge-local-capabilities-read.md)
- [Context Bridge local metrics read](docs/36-context-bridge-local-metrics-read.md)
- [Task lifecycle and local scheduler](docs/20-task-lifecycle-and-scheduler.md)
- [Sandboxed command runner](docs/21-sandboxed-command-runner.md)
- [Runtime adapter protocol](docs/22-runtime-adapter-protocol.md)
- [Local quality gates](docs/23-quality-gates.md)
- [Local execution reports](docs/24-execution-reports.md)
- [Independent review](docs/26-independent-review.md)
- [Local skill registry](docs/27-skill-registry.md)
- [Local connector catalog](docs/28-local-connector-catalog.md)
- [Logical model routing catalog](docs/29-logical-model-routing-catalog.md)
- [Project management](docs/25-project-management.md)
- [Contribution guide](CONTRIBUTING.md)
- [Cross-tool agent handoff](docs/34-agent-handoff.md)
- [Agent handoff archive](docs/34-agent-handoff-archive.md)
- [Local recovery and retention](docs/35-local-recovery-and-retention.md)
- [Durable local dispatch recovery — design and Definition of Ready](docs/37-durable-local-dispatch-recovery.md)
- [Explicit retry after interrupted — ADR-0028 design, Definition of Ready and implementation](docs/38-runtime-retry-after-interrupted.md)
- [Worker effect identity — ADR-0029 protocol v2 design, Definition of Ready and implementation](docs/39-worker-effect-identity.md)
- [Automatic retry budget/backoff — ADR-0030 design, Definition of Ready and fake-local implementation](docs/40-runtime-automatic-retry.md)
- [Local backoff due-time supervisor — ADR-0031 design, Definition of Ready and fake-local implementation](docs/41-runtime-backoff-supervisor.md)
- [Real worker audit proof criteria — ADR-0032 design for the pending phase-2 proof](docs/42-real-worker-audit-proof.md)
- [Real worker qualification attempt — Fronts 17/18 class-A records: not qualified (no green probe, no real local v2 worker installed); Front 19 implements the defined `gubern-agent-bridge` source (ADR-0033), still unqualified; Front 22 fixes the probe baseline to count tasks (ADR-0034), probe green by real code in the persistent container and installed bridge run behind the sandbox on the initial attempt, full behind-sandbox checklist still pending — not qualified](docs/43-real-worker-qualification.md)
- [Authorization gateway — ADR-0035 design only: single fail-closed decision point, bound human confirmation, X1–X12 cross-denial matrix; no implementation, grants, vault, provider or external effect](docs/44-authorization-gateway-design.md)
- [Phase-2 execution — P1–P10 matrix run with exact human approval only in the persistent `gubern-qual-front21` container: P1–P7/P10 PASS with independent counters, P9 not demonstrable (no real v1 worker exists), P8 preserved as a pending human gate; valid only for bridge 0.1.0 in this arrangement](docs/45-phase2-p1-p10-execution.md)
- [Gate P8 — automatic retry on the real worker, executed with exact human approval only in the same persistent container: 4/4 scenarios PASS (eligibility/backoff, unknown gate, exhausted budget, supervisor with graceful stop); real profiles outside the container remain manual-only and v2 is not promoted](docs/46-p8-real-automatic-retry.md)
- [Local integration evidence evaluation — read-only deterministic block on failed required gates or blocking review findings over the newest persisted records; never authorizes integration](docs/47-integration-evaluation.md)
- [Initial backlog](docs/11-initial-backlog.md)
- [Architecture decisions](docs/adr/)

## Current status

**Phase:** P4 — local gates, review, skills, connector and logical routing catalogs, plus the first durable local dispatch-recovery slice, explicit single retry, opt-in automatic retry after `interrupted` and an operator-started local backoff-due supervisor delegating to that automatic-retry core; authenticated integrations, reconnect and provider workers pending.
**Implemented:** `init`, `doctor`, workspace discovery/context/readiness validation, persisted plans, metadata-only
Event Ledger and managed Git worktrees linked to plan IDs, a persisted task lifecycle with dependency-aware local queue, a Linux sandboxed command runner, workspace-scoped deterministic quality gates, metadata-only worktree reports and a read-only local review adapter with structured findings, a workspace-scoped skills registry with content verification, a proposed connector catalog, a strict local Context Bridge publication contract, an allowlist-gated local read for published capabilities and aggregate metrics, and local Runtime Session v2 replay/recovery with fencing, plus explicit single retry creating chained v3 attempts after `interrupted` and opt-in automatic retry (derived budget/backoff with a fail-closed unknown-effects gate) creating chained v4 attempts for protocol-v2 profiles, plus an operator-started local backoff-due supervisor (`runtime supervisor start|stop|status`, single instance per state, metadata-only local log) that observes due time and delegates synchronously to the same automatic-retry core, all proven only with the contractual fake worker. Reviewer and runtime workers are not bundled or configured by default; no Claude/OpenCode/Antigravity provider integration is shipped yet. Task state remains controlled independently; worker/reviewer results do not complete the task. Context Bridge grants are empty by default; this local CLI check is not an authenticated multi-user gateway. Worktrees use dedicated branches,
are listed and can only be removed when clean; branch history is preserved.
**Not implemented:** audited reviewer worker/provider identity, vendor-specific runtime workers, proof by an audited real runtime-v2 worker (and therefore mandatory v2 promotion), remote workers, reconnect/resume after `interrupted`, task transition/branch integration gates, CEO runtime, Office UI and production integrations.
**Repository:** private GitHub repository; license remains intentionally undecided.

## Local CLI development

Requirements: Node.js 22.16 or newer; Node.js 26 LTS is the recommended baseline.

```bash
npm install
npm run check
npm run build
npm link
```

After linking, run `gubern init` in a project root. Configure workspace roots through
`GUBERN_WORKSPACE_*`, then run `gubern doctor` and `gubern workspace list`. `gubern plan`
creates a local draft only; it does not dispatch an agent or execute commands. With `--output json`, it prints only the persisted task envelope as JSON on stdout (identical to `.gubern/plans/<task-id>.json`); the only accepted value is `json`.

## Validation

```bash
npm run check
bash ./scripts/validate-blueprint.sh
```

No production credentials, private CLI sessions or customer data belong in this repository.
