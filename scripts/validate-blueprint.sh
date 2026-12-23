#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command -v python3 >/dev/null 2>&1 || { echo "python3 is required" >&2; exit 1; }

python3 - <<'PY' "$ROOT"
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
for path in sorted((root / "contracts").glob("*.schema.json")):
    json.loads(path.read_text(encoding="utf-8"))
    print(f"JSON OK: {path.relative_to(root)}")
required = [
    "README.md", "AGENTS.md", "CONTRIBUTING.md", "docs/00-product-charter.md", "docs/01-architecture.md", "docs/02-runtime-adapters.md",
    "docs/03-office-and-context-bridge.md", "docs/04-security-autonomy.md",
    "docs/05-skills-governance.md", "docs/06-model-routing-and-budgets.md",
    "docs/07-implementation-roadmap.md", "docs/08-authority-and-mcp-access.md",
    "docs/09-name-validation.md", "docs/10-implementation-plan.md",
    "docs/11-initial-backlog.md", "docs/adr/ADR-0001-product-boundary-and-positioning.md",
    "config/workspaces.yaml", "config/runner-profiles.example.yaml",
    "config/model-routing.yaml", "config/autonomy-policy.yaml",
    "package.json", "tsconfig.json", "src/cli.ts", "src/task-scheduler.ts", "src/sandbox-runner.ts", "src/runtime-adapter.ts", "src/workspace-discovery.ts", "src/workspace-context.ts", "src/durable-fs.ts", "src/local-records.ts", "src/recovery-inspection.ts", "test/durable-fs.test.ts", "src/event-ledger.ts", "src/worktree-manager.ts", "test/cli.test.ts", "test/sandbox-runner.test.ts", "test/runtime-adapter.test.ts",
    "docs/13-cli-bootstrap.md", "docs/14-workspace-discovery.md", "docs/15-mundo-das-dunas.md", "docs/16-workspace-context-retrieval.md", "docs/17-business-portfolio-and-commercial-operations.md", "docs/18-event-ledger.md", "docs/19-git-worktrees.md", "docs/adr/ADR-0007-local-event-ledger.md", "docs/adr/ADR-0008-git-worktree-manager.md",
    "docs/20-task-lifecycle-and-scheduler.md", "docs/34-agent-handoff.md", "docs/34-agent-handoff-archive.md", "contracts/runtime-protocol.schema.json", "config/runtime-worker-profile.example.yaml", "docs/21-sandboxed-command-runner.md", "docs/22-runtime-adapter-protocol.md", "docs/23-quality-gates.md", "docs/24-execution-reports.md", "docs/25-project-management.md", "docs/26-independent-review.md", "docs/27-skill-registry.md", "docs/28-local-connector-catalog.md", "docs/29-logical-model-routing-catalog.md", "docs/30-event-ledger-summary.md", "docs/31-event-source-freshness.md", "docs/32-context-bridge-publication-contract.md", "docs/33-context-bridge-local-capabilities-read.md", "docs/35-local-recovery-and-retention.md", "contracts/context-bridge-publication.schema.json", "contracts/context-bridge-access.schema.json", "contracts/context-bridge-capabilities.schema.json", "config/published-capabilities.example.json", "src/context-bridge.ts", "src/context-bridge-access.ts", "test/context-bridge.test.ts", "contracts/model-routing.schema.json", "src/model-routing.ts", "test/model-routing.test.ts", "docs/adr/ADR-0017-local-logical-routing-catalog.md", "docs/adr/ADR-0018-local-event-ledger-summary.md", "docs/adr/ADR-0019-local-event-source-freshness.md", "docs/adr/ADR-0020-local-context-bridge-publication-contract.md", "docs/adr/ADR-0021-local-context-bridge-capabilities-read.md", "docs/adr/ADR-0022-durable-local-file-entries.md", "docs/adr/ADR-0023-local-execution-record-inspection.md", "docs/adr/ADR-0024-read-only-recovery-and-retention.md", "config/context-bridge-publication.example.json", "config/context-bridge-access.example.yaml", "config/connectors.example.yaml", "contracts/connector-registry.schema.json", "src/connector-registry.ts", "test/connector-registry.test.ts", "docs/adr/ADR-0016-local-connector-metadata-catalog.md", "config/skills.example.yaml", "contracts/skill-registry.schema.json", "src/skill-registry.ts", "src/skill-integrity.ts", "test/skill-registry.test.ts", "docs/adr/ADR-0015-local-skill-metadata-registry.md", "config/gates.example.yaml", "config/reviewers.example.yaml", "src/gate-registry.ts", "src/execution-report.ts", "src/review-adapter.ts", "src/review-registry.ts", "test/gate-registry.test.ts", "test/review-adapter.test.ts", "test/review-registry.test.ts", "docs/adr/ADR-0009-task-lifecycle-and-local-queue.md", "docs/adr/ADR-0010-linux-sandboxed-command-runner.md", "docs/adr/ADR-0011-runtime-adapter-protocol.md", "docs/adr/ADR-0013-local-worktree-change-reports.md", "docs/adr/ADR-0014-local-independent-review-protocol.md",
    "docs/adr/ADR-0005-cli-and-local-state.md", "docs/adr/ADR-0006-office-and-connectors.md", "docs/adr/ADR-0012-local-quality-gate-registry.md",
    "docs/adr/ADR-0025-local-task-transition-idempotency.md",
    "docs/adr/ADR-0026-local-context-bridge-metrics-read.md",
    "docs/adr/ADR-0027-durable-local-dispatch-recovery.md",
    "docs/36-context-bridge-local-metrics-read.md", "contracts/context-bridge-metrics.schema.json", "config/published-metrics.example.json",
    "docs/37-durable-local-dispatch-recovery.md",
    "docs/adr/ADR-0028-runtime-retry-after-interrupted.md", "docs/38-runtime-retry-after-interrupted.md",
    "docs/adr/ADR-0029-worker-effect-identity.md", "docs/39-worker-effect-identity.md",
    "docs/adr/ADR-0030-runtime-automatic-retry.md", "docs/40-runtime-automatic-retry.md",
    "docs/adr/ADR-0031-runtime-backoff-supervisor.md", "docs/41-runtime-backoff-supervisor.md",
    "docs/adr/ADR-0032-real-worker-audit-proof.md", "docs/42-real-worker-audit-proof.md", "docs/43-real-worker-qualification.md",
    "docs/adr/ADR-0033-real-bridge-worker.md", "workers/gubern-agent-bridge/gubern-agent-bridge", "test/runtime-real-bridge.test.ts",
    "docs/adr/ADR-0034-sandbox-probe-task-baseline.md",
    "docs/44-authorization-gateway-design.md", "docs/adr/ADR-0035-authorization-gateway.md",
    "contracts/authorization-gateway.schema.json", "src/authorization-gateway.ts", "test/authorization-gateway.test.ts",
    "docs/45-phase2-p1-p10-execution.md", "docs/46-p8-real-automatic-retry.md",
    "docs/47-integration-evaluation.md", "docs/adr/ADR-0036-local-integration-evidence-evaluation.md", "src/integration-evaluation.ts",
    "test/integration-evaluation.test.ts",
    "docs/48-connector-grants-design.md", "docs/adr/ADR-0037-connector-grants.md",
    "contracts/connector-grant.schema.json", "src/connector-grants.ts", "test/connector-grants.test.ts",
    "docs/54-durable-grants-and-vault.md", "docs/adr/ADR-0040-durable-grants-approver-proof.md",
    "src/durable-connector-grants.ts", "src/approver-signature.ts", "src/secret-vault.ts",
    "test/durable-connector-grants.test.ts", "test/approver-signature.test.ts", "test/secret-vault.test.ts",
    "docs/55-remote-control-plane-design.md", "docs/adr/ADR-0041-remote-control-plane.md",
    "docs/adr/ADR-0042-control-plane-event-stream.md", "src/control-plane-leases.ts", "src/control-plane-events.ts",
    "src/control-plane-frames.ts", "test/control-plane-leases.test.ts", "test/control-plane-events.test.ts",
    "test/control-plane-frames.test.ts",
    "src/control-plane-enrollment.ts", "src/control-plane-worker-registry.ts",
    "src/control-plane-request-auth.ts", "src/control-plane-worker-leases.ts",
    "test/control-plane-enrollment.test.ts", "test/control-plane-worker-registry.test.ts",
    "test/control-plane-request-auth.test.ts", "test/control-plane-worker-leases.test.ts",
    "test/control-plane-fatia2b-chaos.test.ts",
    "src/control-plane-http-server.ts", "src/control-plane-api.ts", "src/control-plane-worker-client.ts",
    "test/control-plane-http-server.test.ts", "test/control-plane-api.test.ts",
    "test/control-plane-worker-client.test.ts", "test/control-plane-fatia3-e2e.test.ts",
    "test/fixtures/fake-remote-worker.ts",
    "docs/49-provider-worker-egress-design.md", "docs/adr/ADR-0038-provider-worker-egress-policy.md",
    "contracts/egress-policy.schema.json", "src/egress-policy.ts", "test/egress-policy.test.ts",
    "docs/50-provider-compatibility-spike.md",
    "docs/51-owner-subscription-runtime.md", "docs/adr/ADR-0039-owner-subscription-runtime.md",
    "src/owner-runtime-profile.ts", "test/owner-runtime-profile.test.ts", "contracts/owner-runtime-profile.schema.json",
    "config/owner-runtime-profiles.example.yaml",
    "src/owner-runtime-home.ts", "test/owner-runtime-home.test.ts", "src/owner-runtime-quota.ts", "test/owner-runtime-quota.test.ts",
    "config/owner-runtime-home/claude-code/settings.json", "docs/52-owner-runtime-vps-runbook.md",
    "scripts/run-tests.mjs",
    "test/owner-runtime-runner.test.ts",
    "scripts/owner-runtime-proof.mjs",
    "src/egress-proxy.ts", "test/egress-proxy.test.ts", "scripts/egress-proxy.mjs",
    "workers/gubern-claude-worker/gubern-claude-worker", "test/claude-worker.test.ts", "src/owner-runtime-host.ts", "test/owner-runtime-host.test.ts",
    "src/credential-paths.ts", "test/credential-paths.test.ts", "THIRD_PARTY_NOTICES.md",
    "docs/57-governed-routines-and-agents.md", "docs/adr/ADR-0044-governed-routines-and-agents.md",
    "src/routine-schedule.ts", "src/routine-guards.ts", "test/routine-schedule.test.ts", "test/routine-guards.test.ts",
    "src/routine-registry.ts", "src/routine-engine.ts", "test/routine-engine.test.ts",
    "src/routine-webhook.ts", "test/routine-webhook.test.ts",
    "docs/58-persistent-agents-and-delegation.md", "docs/adr/ADR-0045-persistent-agents-and-delegation.md",
    "src/agent-roster.ts", "src/agent-delegation.ts", "test/agent-roster.test.ts", "test/agent-delegation.test.ts",
    "src/execution-prompt.ts", "test/execution-prompt.test.ts",
    "src/agent-memory.ts", "test/agent-memory.test.ts",
    "src/cli-governance.ts", "test/cli-governance.test.ts",
    "src/routine-ticker.ts", "test/routine-ticker.test.ts",
    "src/file-secret-vault.ts", "test/file-secret-vault.test.ts", "docs/adr/ADR-0046-encrypted-file-vault.md",
    "src/routine-webhook-server.ts", "test/routine-webhook-server.test.ts",
    "src/agent-assignment.ts", "test/agent-assignment.test.ts",
    "src/ceo-conversation.ts", "test/ceo-conversation.test.ts", "test/fixtures/agent-project.ts",
    "src/delegation-proposals.ts", "test/delegation-proposals.test.ts", "docs/adr/ADR-0047-delegation-proposals.md", "docs/adr/ADR-0048-approved-delegation-auto-execution.md", "docs/adr/ADR-0049-local-record-transaction.md", "docs/adr/ADR-0050-vault-master-key-rotation.md", "docs/adr/ADR-0051-grants-sync-incremental-index.md", "docs/adr/ADR-0052-control-plane-process-lock.md", "docs/adr/ADR-0053-bridge-producer-identity-clock.md", "docs/adr/ADR-0054-grants-sync-persisted-checkpoint.md", "docs/adr/ADR-0057-control-plane-loopback-http-and-spool.md",
    "src/durable-owner-quota.ts", "test/durable-owner-quota.test.ts",
    "docs/56-interactive-approval-flow.md", "docs/adr/ADR-0043-interactive-approval-flow.md", "src/approval-flow.ts",
    "test/approval-flow.test.ts",
    "docs/61-authorization-gateway-cli-map.md",
    "scripts/owner-runtime-task.mjs",
    "docs/53-owner-runtime-phase-proof.md",
    "contracts/context-bridge-work-request.schema.json", "config/bridge-work-request.example.json", "src/context-bridge-work-request.ts", "test/context-bridge-work-request.test.ts",
    "config/task-envelope.example.json", "test/task-envelope.test.ts", "test/worktree-manager.test.ts",
    "test/agent-handoff-rotation.test.ts",
]
missing = [p for p in required if not (root / p).is_file()]
if missing:
    raise SystemExit("Missing required files: " + ", ".join(missing))
try:
    import yaml
except ImportError:
    print("YAML validation skipped (PyYAML not installed)")
else:
    for path in sorted((root / "config").glob("*.yaml")):
        yaml.safe_load(path.read_text(encoding="utf-8"))
        print(f"YAML OK: {path.relative_to(root)}")
print("GUBERN documentation structure OK")
PY
