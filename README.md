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
gubern doctor
gubern workspace list
gubern ledger list --limit 20
gubern ledger verify
gubern plan <objective>
gubern worktree create <task-id>
gubern worktree list
gubern worktree remove <task-id>
gubern task list
gubern task ready <task-id>
gubern task queue <task-id>
gubern task scheduler
gubern runner doctor
gubern runner profiles
gubern runner run <task-id> --profile <id>
gubern gate list
gubern gate check <task-id>
gubern report <task-id>
gubern runtime run <task-id> --profile <id>
gubern runtime status <session-id>
gubern report show <report-id>
gubern run <plan-or-task>
gubern wave status
gubern audit <run-id>
```

Implemented now: `init`, `doctor`, `workspace list/inspect/context`, `plan`,
`ledger list/verify`, `worktree create/list/remove`, local task lifecycle/queue inspection (`task list/show/ready/queue/cancel/scheduler`), a Linux sandboxed static-profile command runner (`runner doctor/profiles/run`), local deterministic quality gates (`gate list/check`), metadata-only worktree reports (`report`/`report show`) and the provider-neutral `gubern.runtime.v1` NDJSON session adapter (`runtime run/status`). Gates reference only fixed runner profiles and record metadata-only evidence; they do not complete or integrate a task. Reports record changed paths, sizes and hashes without copying source contents. The adapter invokes only a fixed local profile and requires an installed worker implementing the protocol; no vendor worker is bundled. Commands such as `run`, `wave` and
independent review remain planned, not implemented.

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
- [Business portfolio and commercial operations](docs/17-business-portfolio-and-commercial-operations.md)
- [Bounded workspace context retrieval](docs/16-workspace-context-retrieval.md)
- [Local Event Ledger](docs/18-event-ledger.md)
- [Task lifecycle and local scheduler](docs/20-task-lifecycle-and-scheduler.md)
- [Sandboxed command runner](docs/21-sandboxed-command-runner.md)
- [Runtime adapter protocol](docs/22-runtime-adapter-protocol.md)
- [Local quality gates](docs/23-quality-gates.md)
- [Local execution reports](docs/24-execution-reports.md)
- [Project management](docs/25-project-management.md)
- [Contribution guide](CONTRIBUTING.md)
- [Initial backlog](docs/11-initial-backlog.md)
- [Architecture decisions](docs/adr/)

## Current status

**Phase:** P2 — isolated execution (sandbox runner and generic runtime protocol delivered; vendor worker pending).  
**Implemented:** `init`, `doctor`, workspace discovery/context, persisted plans, metadata-only
Event Ledger and managed Git worktrees linked to plan IDs, a persisted task lifecycle with dependency-aware local queue, a Linux sandboxed command runner, workspace-scoped deterministic quality gates and metadata-only worktree reports, and the provider-neutral `gubern.runtime.v1` process adapter with start/stream/status/cancel, validated NDJSON events and metadata-only session records. A separately installed local worker is still required; no Claude/OpenCode/Antigravity provider integration is shipped yet. Task states remain controlled by independent review; a worker result does not complete the task. Worktrees use dedicated branches,
are listed and can only be removed when clean; branch history is preserved.  
**Not implemented:** vendor-specific workers/provider integrations, remote workers, independent reviewer/findings registry, durable multi-process dispatch, CEO runtime, Office UI and production integrations.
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
creates a local draft only; it does not dispatch an agent or execute commands.

## Validation

```bash
npm run check
bash ./scripts/validate-blueprint.sh
```

No production credentials, private CLI sessions or customer data belong in this repository.
