# Contributing to GUBERN

## Development setup

Use Node.js 22.16 or newer. From the repository root:

```bash
npm install
```

## Required checks

Before committing a code or contract change, run:

```bash
npm run check
bash ./scripts/validate-blueprint.sh
```

`npm run check` runs TypeScript typechecking, builds the CLI and runs the Node `node:test`
suite through `scripts/run-tests.mjs` in two phases: every test file in parallel except the
three that start real `bwrap`/`prlimit` sandboxes, then those three serially
(`runtime-backoff-supervisor`, `runtime-effect-identity`, `runtime-real-bridge`). Their probe's
`--nproc` ceiling is the UID's task count plus a fixed margin (ADR-0034), so concurrent test
processes used to make S12/E12/B11 fail closed intermittently. A new test file that starts a real
sandbox must be added to that list. The blueprint script validates JSON contracts, YAML examples and required project
documents. The project does not currently define a separate formatter or linter command.

## Change workflow

For a new CLI or agent session, start with [the agent handoff](docs/34-agent-handoff.md),
then read the source-of-truth docs and inspect the remote branch/PR state before selecting a
backlog item. Shared policy lives in tracked files; do not assume another tool's private
memory or `.Codex/` contents are available.

- Start from the accepted product/architecture documents and the relevant ADR. Add an ADR
  when a change introduces a new security boundary, protocol, persistence contract or major
  dependency.
- Use the backlog in `docs/11-initial-backlog.md` and phase criteria in
  `docs/07-implementation-roadmap.md` to scope work. Every task needs an owner, bounded
  write set, acceptance criteria, risk and relevant checks.
- Keep task changes isolated in a dedicated branch and Git worktree under
  `.Codex/worktrees/`. Never use `/tmp` for worktrees and never share a writable worktree
  between concurrent executors.
- Add or update tests for behavior changes. Keep local runtime state, generated output and
  credentials out of commits.
- Operator-facing CLI changes: update the operator guide in `README.md` (and
  `docs/13`) in the same PR and execute every new example in a temporary
  project, following `test/operator-guide-c9-26.test.ts`. Automation must
  parse `--output json`, never the human-readable text.
- Create a commit only after checks pass. Report the commit, changed files, checks, security
  and workspace impact, observed usage/cost, and unresolved risks.

## Authority and safety

Workspace data remains owned by its source system. Do not add implicit cross-workspace
access, copy provider sessions, or place `.env`, tokens, private keys or customer data in the
repository. Production, external, destructive, financial and access-control changes require
human approval for the exact action. See `docs/04-security-autonomy.md` and the accepted
ADRs for the full policy.

## Persistent local workspace

This repository uses the ignored `.Codex/` directory for project-local development support:
Git worktrees go under `.Codex/worktrees/`, local skills under `.Codex/skills/`, and local
agent definitions under `.Codex/agents/`. Never use `/tmp` for worktree storage. Keep shared
rules in the tracked root `AGENTS.md` and this guide; do not put secrets or provider sessions
in `.Codex/`.
