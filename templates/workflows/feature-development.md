# Workflow: Feature Development

1. Intake: validate task envelope, workspace membership, risk, deadline and budget.
2. Context: load only approved project docs, ADRs, skills and code areas.
3. Architect: produce design, risks and contract decisions.
4. Plan: create dependency DAG and assign non-overlapping write sets.
5. Dispatch: reserve budget and create worktrees/branches.
6. Execute: run agents as Temporal Activities; stream events; heartbeat long-running tasks.
7. Verify: deterministic lint, typecheck, unit/integration/e2e/security checks.
8. Review: independent reviewer inspects diffs and artifacts.
9. Repair: bounded retry loop; stop after configured attempts or budget.
10. Integrate: merge/rebase only in integration worktree; rerun full suite.
11. Deliver: create PR/report; never auto-deploy production under default policy.
12. Learn: store approved reusable facts/decisions; do not automatically promote untrusted agent output to global memory.
