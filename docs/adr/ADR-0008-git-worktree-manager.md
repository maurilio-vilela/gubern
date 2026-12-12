# ADR-0008 — Git Worktree Manager local e isolamento por tarefa

- **Status:** Accepted
- **Date:** 2026-12-12
- **Owners:** GUBERN Core

## Context

P2 needs an isolated checkout per engineering task before an agent runtime is enabled.
The CLI currently creates draft plans, but there is no managed relationship between a plan,
a dedicated branch and a separate working directory.

## Decision

Implement a local Worktree Manager keyed by an existing GUBERN task ID. It generates
branch names `gubern/<workspace>/<task-id>`, creates worktrees under
`.gubern/worktrees/<workspace>/<task-id>` from the configured local base branch, and
stores restricted metadata under `.gubern/worktree-metadata/`.

Expose `gubern worktree create/list/remove`. Creation/removal use fixed Git argument
arrays via `execFile`, disable checkout hooks, enforce timeouts and avoid shell execution.
Removal requires a clean worktree and preserves the branch. Git worktrees nested inside
a workspace repository are allowed only when the generated path is already ignored.

## Consequences

- Each plan can have an isolated working directory without changing the main checkout.
- The local Event Ledger receives create/remove metadata events.
- The Worktree Manager does not launch agents or project scripts and does not claim to be
  a sandbox. The runner, scheduler, and runtime adapters remain pending in P2.
- Branch deletion, forced removal, automatic pruning and arbitrary path/branch selection
  are not supported.
- A future runner must explicitly prove process, filesystem, network and resource isolation.

## Alternatives considered

1. **Shared checkout:** simpler but permits concurrent agents/tasks to overwrite one another.
2. **Caller-supplied paths/branches:** flexible but expands traversal and collision risk.
3. **Temporary directories without Git worktrees:** loses native Git branch/worktree state
   and complicates review/PR handoff.
4. **Automatic branch deletion during removal:** destroys recoverable task history and is
   intentionally deferred.

## References

- [Architecture](../01-architecture.md)
- [Runtime adapters](../02-runtime-adapters.md)
- [Implementation roadmap](../07-implementation-roadmap.md)
- [Managed Git Worktrees](../19-git-worktrees.md)
