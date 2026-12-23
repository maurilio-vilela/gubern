#!/usr/bin/env node
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { createGateCheckId, filterQualityGates, listGateCheckRecords, loadQualityGates, saveGateCheckRecord, type GateCheckItem, type GateCheckRecord } from './gate-registry.js';
import { collectExecutionReport, executionReportFingerprint, executionReportSnapshotFingerprint, listExecutionReports, readExecutionReport, saveExecutionReport } from './execution-report.js';
import { evaluateIntegrationEvidence } from './integration-evaluation.js';
import { assertIndependentReviewer, buildReviewRequest, createInitialReviewRecord, createReviewId, createReviewRecord, listReviewRecords, parseReviewResult, readReviewRecord, saveReviewRecord } from './review-adapter.js';
import { filterReviewerProfiles, loadReviewerProfiles } from './review-registry.js';
import { filterSkillEntries, loadSkillRegistry } from './skill-registry.js';
import { computeSkillDigest } from './skill-integrity.js';
import { loadConnectorRegistry } from './connector-registry.js';
import { agentCommand, assertGovernanceInvocation, assertGovernanceTargetsExist, ceoCommand, delegationCommand, memoryCommand, routineCommand, vaultCommand, type GovernanceContext } from './cli-governance.js';
import { RoutineTicker } from './routine-ticker.js';
import { responsibleAgent } from './agent-assignment.js';
import { DurableAgentRoster, type AgentProfile } from './agent-roster.js';
import { buildExecutionPrompt, MAX_MEMORY_SECTION_CHARS, type ExecutionMemoryNote } from './execution-prompt.js';
import { AgentMemory } from './agent-memory.js';
import { CeoConversations } from './ceo-conversation.js';
import { DelegationProposals, readProposalFile, type ProposalMode } from './delegation-proposals.js';
import { findBlockedDelegationChildrenFromRecords } from './delegation-auto-dispatch.js';
import { loadModelRoutingConfig } from './model-routing.js';
import { resolveLogicalRoute } from './route-resolution.js';
import { ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS, ROUTE_CONSUMPTION_EVENT_TYPE, ROUTE_REFUND_EVENT_TYPE, ROUTE_RELEASE_EVENT_TYPE, ROUTE_RESERVATION_EVENT_TYPE, buildRouteBudgetConsumption, buildRouteBudgetRefund, buildRouteBudgetRelease, buildRouteBudgetReservation, buildRouteBudgetStatus, consumeRouteBudget, listRouteBudgetConsumptions, listRouteBudgetRefunds, listRouteBudgetReleases, listRouteBudgetReservations, refundRouteBudget, releaseRouteBudget, reserveRouteBudget, routeBudgetReservationId } from './route-budget-reservation.js';
import { buildPlanDecompositionDrafts, evaluatePlanDecomposition, loadPlanDecompositionProposal } from './plan-decomposition.js';
import { authorizeContextBridgeRead, authorizeContextBridgeWorkRequestComment, authorizeContextBridgeWorkRequestCommentRead, authorizeContextBridgeWorkRequestCreate, authorizeContextBridgeWorkRequestPlan, authorizeContextBridgeWorkRequestPlanRead, authorizeContextBridgeWorkRequestRead, authorizeContextBridgeWorkRequestReview, authorizeContextBridgeWorkRequestReviewRead, loadContextBridgeAccess, type ContextBridgePermission } from './context-bridge-access.js';
import { describePublishedClock, readPublishedCapabilities, readPublishedMetrics } from './context-bridge.js';
import { MAX_CLOCK_TOLERANCE_SECONDS } from './producer-clock.js';
import { assertContextBridgeWorkRequestNotExpiredAt, assertContextBridgeWorkRequestPlanLinkMatches, buildContextBridgeWorkRequest, buildContextBridgeWorkRequestPlan, commentContextBridgeWorkRequest, CONTEXT_BRIDGE_WORK_REQUEST_COMMENTED_EVENT_TYPE, CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE, CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS, CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE, CONTEXT_BRIDGE_WORK_REQUEST_REVIEWED_EVENT_TYPE, contextBridgeWorkRequestExpiredAt, contextBridgeWorkRequestFingerprint, createContextBridgeWorkRequest, createContextBridgeWorkRequestPlan, listContextBridgeWorkRequestComments, listContextBridgeWorkRequestPlans, listContextBridgeWorkRequestReviews, listContextBridgeWorkRequests, reviewContextBridgeWorkRequest, selectAcceptedContextBridgeWorkRequest, selectContextBridgeWorkRequestCommentsForPair, selectContextBridgeWorkRequestDecisionForPair, selectContextBridgeWorkRequestPlanLinkForPair, selectContextBridgeWorkRequestsForPair, validateContextBridgeWorkRequestComment, validateContextBridgeWorkRequestDecision, validateContextBridgeWorkRequestTitle } from './context-bridge-work-request.js';
import { inspectRecoveryState, type LocalLockDiagnostic, type RecoveryInspection } from './recovery-inspection.js';
import { syncDirectory } from './durable-fs.js';
import { discoverWorkspace } from './workspace-discovery.js';
import { retrieveWorkspaceContext, validateWorkspaceContextSelectionShape } from './workspace-context.js';
import { createManagedWorktree, filterManagedWorktrees, inspectWorkspaceRepository, listManagedWorktrees, removeManagedWorktree } from './worktree-manager.js';
import { evaluateAuditGaps } from './audit-gaps.js';
import { evaluateCrossCoherence } from './coherence-diagnostic.js';
import { evaluateLedgerCorrelationTrace, validateLedgerCorrelationId } from './ledger-trace.js';
import { evaluateOperationalAlerts } from './operational-alerts.js';
import { buildExecutiveBriefing } from './executive-briefing.js';
import { buildOrganizationView, renderOrganizationViewHtml } from './organization-view.js';
import { buildRuntimeCostReport } from './runtime-cost-report.js';
import { appendLedgerEvent, filterEventRecords, readEventLedger, summarizeEventRecords, summarizeSourceFreshness, verifyEventLedger } from './event-ledger.js';
import { TASK_ENVELOPE_STATUSES, buildTaskPlanDag, buildTaskPlanRisk, filterSchedulerQueue, filterTaskPlans, getSchedulerQueue, getTaskPlan, listTaskPlans, reviseDraftTaskPlan, saveNewTaskPlan, transitionTask, validateNewDependencies, validateTaskEnvelope, type TaskPlan, type TaskPlanRevision, type TaskStatus } from './task-scheduler.js';
import {
  acquireRunnerLock,
  createRunnerRunId,
  listRunnerRunRecords,
  loadRunnerProfiles,
  probeSandboxTools,
  runnerCommandFingerprint,
  runSandboxedCommand,
  saveRunnerRunRecord,
  type RunnerRunRecord,
} from './sandbox-runner.js';
import {
  SandboxedNdjsonRuntimeAdapter,
  auditRuntimeSessionReplay,
  isRuntimeSessionTerminal,
  listRuntimeSessionRecords,
  readRuntimeSessionRecord,
  recoverRuntimeSession,
  validateRuntimeAttemptChains,
  type DurableRuntimeSessionRecord,
  type RuntimeAgentTask,
  type RuntimeAdapter,
  type RuntimeAutoRetryResult,
  type RuntimeSessionHandle,
  type AgentResult,
} from './runtime-adapter.js';
import {
  SUPERVISOR_TICK_INTERVAL_MS,
  readSupervisorStatus,
  requestSupervisorStop,
  runSupervisorLoop,
  waitForSupervisorStop,
} from './runtime-backoff-supervisor.js';

const VERSION = '0.1.0';
const HELP = [
  'GUBERN — Engineering Execution Control Plane',
  '',
  'Usage: gubern <command> [options]',
  '',
  'Commands:',
  '  init                    Initialize GUBERN in the current directory',
  '  doctor                  Validate Node.js, configuration and workspace registry',
  '  status                  Show composed read-only local status (workspaces, tasks, recovery, ledger, alerts, cost)',
  '  coherence               Diagnose cross-coherence of local plans, Context Bridge links, budget reservations, ledger, agents, routines, memory and delegation (read-only; never repairs)',
  '  workspace list          List configured workspaces and local availability',
  '  workspace inspect <id>  Discover allowlisted context files (read-only source scan; discovery snapshot/event written to local state)',
  '  workspace context <id>  Read selected allowlisted files with provenance and strict size limits (--file <path> required, repeatable)',
  '  workspace validate <id> Validate local workspace readiness (root, Git, state) without writing',
  '  ledger list              List recent local audit events, optionally filtered by --workspace/--event-type (read-only)',
  '  ledger summary           Summarize local audit events without payloads (read-only)',
  '  ledger freshness         Show source observation age against a supplied threshold (read-only)',
  '  ledger verify            Verify the local hash-chained event ledger (read-only)',
  '  ledger gaps              Report legacy audit gaps across plans, ledger and runtime sessions (read-only; never backfills evidence)',
  '  ledger trace             Trace verified local events by exact correlation ID, metadata-only (read-only)',
  '  alerts                   Report local operational alerts from recovery, audit gaps and source freshness (read-only; never writes or removes locks)',
  '  briefing                 Show the local executive briefing: task/ledger KPIs with source and timestamp, source freshness and executive alerts derived from operational alerts (read-only; never creates state)',
  '  org-view                 Show the local organization view: workspaces to the invoked local project to tasks/agents and source freshness, with source and timestamp per node (read-only; --output html writes a static report file inside the project, no server or port)',
  '  worktree create <task>   Create an isolated Git worktree for a draft plan',
  '  worktree list            List worktrees managed by GUBERN, optionally filtered by --workspace (read-only)',
  '  worktree remove <task>   Remove a clean managed worktree (keeps its branch)',
  '  task list                List persisted tasks and lifecycle states, optionally filtered by --status/--workspace (read-only)',
  '  task show <task>         Show one task and its dependencies (read-only)',
  '  task ready <task>        Mark a reviewed draft as ready',
  '  task queue <task>        Put a ready task in the dependency-aware queue',
  '  task cancel <task>       Cancel a draft, ready or queued task',
  '  task scheduler           Inspect eligible and dependency-blocked queued tasks, optionally filtered by --workspace (read-only)',
  '  runner doctor            Verify Linux sandbox and resource-limit prerequisites',
  '  runner profiles          List locally authorized static command profiles',
  '  runner run <task>        Run a fixed command profile in the task worktree (--profile <id> required)',
  '  runner runs              List recent runner execution metadata, optionally filtered by --workspace (read-only)',
  '  gate list                List configured deterministic quality gates, optionally filtered by --workspace (read-only)',
  '  gate check <task>        Run workspace gates in the managed task worktree',
  '  gate checks              List recent quality gate check metadata, optionally filtered by --workspace (read-only)',
  '  integration evaluate <task> Evaluate persisted gate/review evidence for a task (read-only; never authorizes integration)',
  '  report <task>            Create a metadata-only worktree change report',
  '  report show <report-id>  Show a stored change report (read-only)',
  '  review list              List configured independent reviewers, optionally filtered by --workspace (read-only)',
  '  review run <task>        Run a read-only reviewer for a specific report (--reviewer <id> --report <report-id> required)',
  '  review show <review-id>  Show a stored review and findings (read-only)',
  '  review history           List recent review metadata, optionally filtered by --workspace (read-only)',
  '  skill list               List approved and proposed workspace skill metadata, optionally filtered by --workspace (read-only)',
  '  skill validate           Validate the private local skill registry (read-only)',
  '  skill verify <ws> <name> Verify installed .agents/skills content against its pinned SHA-256',
  '  connector list          List proposed workspace-scoped connector definitions',
  '  connector validate      Validate the private local connector catalog',
  '  agent list              List registered persistent agents and their status (read-only)',
  '  agent register          Register an agent from a definition file, as its sponsoring owner (--as)',
  '  agent retire <id>       Retire an agent; its id is never reused (--as)',
  '  agent assign <task> <agent> Assign a task to an agent you sponsor; it then runs with that agent\'s persona and ceilings (--as)',
  '  memory write            Write an owner note to a workspace shared memory partition (--as)',
  '  memory show             Show the notes an agent you sponsor can read (--agent <id> --as required; read-only)',
  '  memory remove <note>    Remove an owner note from shared memory (--as)',
  '  ceo ask                 Send a message to your workspace CEO; it becomes a queued task assigned to the CEO (--as)',
  '  ceo list                List your conversations with CEOs (read-only; --as)',
  '  ceo thread <id>         Show a conversation: your messages and the CEO replies (read-only; --as)',
  '  delegation list         List delegation proposals made by your agents during runs (read-only; --as)',
  '  delegation show <id>    Show a delegation proposal with its objective (read-only; --as)',
  '  delegation approve <id> Approve a pending delegation proposal; it becomes a queued subtask (--as)',
  '  delegation reject <id>  Reject a pending delegation proposal (--as)',
  '  delegation dispatch [task] Dispatch approved queued delegation child task(s) via the runtime path (--as --profile required; [--workspace <ws>] [--output json])',
  '  vault init-key <path>   Create the vault master key (0600) outside the project',
  '  vault list              List vault entries, metadata only (read-only; needs GUBERN_VAULT_KEY_FILE)',
  '  vault generate <ref>    Generate a random secret, store it encrypted and show it once (--workspace <ws> --domain <d> --as required)',
  '  vault remove <ref>      Remove a vault entry (--as)',
  '  vault rotate <path>     Re-encrypt vault entries to a new master key (--as --confirm-rotate yes required; [--key-id <id>] [--output json])',
  '  routine list            List governed routines, status and runs (read-only)',
  '  routine create          Create an owner routine from a definition file (--file <path> and --as required)',
  '  routine approve <id>    Approve a routine proposed by an agent (--as)',
  '  routine pause <id>      Pause a routine (--as)',
  '  routine resume <id>     Resume a paused routine (--as)',
  '  routine tick            Run one firing tick now; due slots become queued tasks',
  '  routine serve           Serve signed routine webhooks on 127.0.0.1 [--port <n>] (foreground port 8742 default; needs GUBERN_VAULT_KEY_FILE)',
  '  route list              List logical model routes without candidate IDs',
  '  route validate          Validate routing policy metadata; does not dispatch',
  '  route resolve <profile> Resolve a logical profile against the local catalog (read-only; never dispatches or reserves) ([--task <task-id>])',
  '  route reserve <profile> Persist a local metadata-only budget reservation for a task (declared ceiling; optional --ttl-seconds local expiry; unverified quota/cost; never dispatches) (--task <task-id> required)',
  '  route release <profile> Release a persisted local budget reservation for a task (explicit; unverified; never dispatches) (--task <task-id> required)',
  '  route consume <profile> Record an explicit partial consumption of a persisted declared ceiling (append-only; unverified; never dispatches) (--task <task-id>, --amount <number> and --currency <ISO> required)',
  '  route refund <profile>  Record an explicit partial refund of a persisted declared-ceiling consumption (append-only; unverified; never dispatches) (--task <task-id>, --amount <number> and --currency <ISO> required)',
  '  route budget <profile>  Project the effective declared ceiling of a persisted reservation (read-only; unverified; never dispatches) (--task <task-id> required)',
  '  bridge capabilities <producer> Read explicitly published capabilities for a workspace',
  '  bridge metrics <producer>      Read explicitly published aggregate metrics for a workspace',
  '  bridge brief <producer>        Read published capabilities and metrics for a workspace (both exact grants required)',
  '  bridge request <producer>      Open a local work request for a workspace (exact grant required; optional --ttl-seconds local expiry; never dispatches)',
  '  bridge requests <producer>     List local work requests addressed to a workspace (exact grant required; read-only, never writes)',
  '  bridge request-review <producer> Accept or reject a pending local work request (exact review grant required; never creates a plan or dispatches)',
  '  bridge request-plan <producer>   Turn an accepted local work request into a leader draft plan (exact plan grant required; never transitions or dispatches)',
  '  bridge request-comment <producer> Append a local producer comment to a work request (exact comment grant required; never changes its state or dispatches)',
  '  bridge request-comments <producer> List the comments of a local work request (exact comment-read grant required; read-only, never writes)',
  '  bridge request-decision <producer> Read the persisted decision of a local work request (exact review-read grant required; read-only, never writes)',
  '  bridge request-plan-link <producer> Read the persisted plan link of a local work request (exact plan-read grant required; read-only, never writes)',
  '  runtime run <task>       Run an authorized NDJSON agent worker in the sandbox (--profile <id> required)',
  '  runtime status <session> Show a persisted Runtime Session record (read-only)',
  '  runtime recover <session> Mark a v2/v3 session interrupted after explicit operator confirmation',
  '  runtime retry <session>  Dispatch one new attempt from an interrupted v2/v3 session (explicit confirmations)',
  '  runtime auto-retry <session> Dispatch one automatic attempt from an interrupted v2 session (profile opt-in budget/backoff)',
  '  runtime supervisor start Start the local supervisor for this state: backoff retries and routine ticks (operator-initiated, single instance)',
  '  runtime supervisor stop  Request graceful stop of that supervisor (never signals workers)',
  '  runtime supervisor status Show metadata-only status of that supervisor',
  '  runtime list             List recent Runtime Session metadata, optionally filtered by --workspace (read-only)',
  '  runtime cost             Aggregate worker-reported usage/cost by workspace and currency (read-only; unverified, never official billing)',
  '  recovery plan            Show a read-only manual reconciliation plan',
  '  plan <objective>        Create a reviewable plan (does not execute it)',
  '  plan show <task-id>      Print one persisted task envelope as JSON (read-only)',
  '  plan list                Print persisted task envelopes as a JSON array, optionally filtered by --status/--workspace (read-only)',
  '  plan dag                 Print a read-only topological DAG projection by level, optionally filtered by --workspace (review before dispatch)',
  '  plan decompose --file <path> Evaluate a structured decomposition proposal inside the project (read-only unless --apply)',
  '                               With --apply, persist the evaluated steps as draft plans (explicit confirmation; never dispatches)',
  '  plan revise <task-id>    Revise one draft plan in place with named fields only (validated; never transitions or dispatches)',
  '  plan risk <task-id>      Print a read-only structural risk projection of one persisted plan (never transitions, reserves or dispatches)',
  '  help                    Show this help',
  '',
  'Plan options:',
  '  --workspace <id>        Target workspace (plan: required unless default_workspace is set; bridge, memory write, ceo ask and vault generate: required; optional filter where the command says so)',
  '  --risk <L0-L4>          Risk level of the intended work (required)',
  '  --accept <text>         Acceptance criterion (repeatable; at least one required)',
  '  --constraint <text>     Constraint for the plan (repeatable)',
  '  --context-ref <ref>     Allowed context reference (repeatable)',
  '  --depends-on <task-id>  Task dependency (repeatable; same workspace only)',
  '  --profile <id>          Fixed local profile (runner run/runtime run/runtime retry/runtime auto-retry only)',
  '  --reviewer <id>         Independent reviewer ID (review run only; required there)',
  '  --report <id>           Stored change-report ID (review run only; required there)',
  '  --file <path>           File in the latest allowlisted inventory (repeatable; workspace context), decomposition proposal (plan decompose), or definition/message/note inside the project (agent register, routine create, memory write, ceo ask)',
  '  --limit <number>        Max rows: histories default 200, ledger default 20 (max: 200)',
  '  --task <task-id>        Filter runtime/runner/gate/review histories by task ID; target task for route commands',
  '  --status <status>       Filter those histories, plan list and task list by exact domain status',
  '  --confirm-process-stopped <yes> Confirm the previous runtime process stopped (runtime recover/retry)',
  '  --confirm-unknown-effects <yes> Accept repetition of unknown prior effects (runtime retry only)',
  '  --confirm-rotate <yes>  Confirm vault master-key rotation after creating the new key outside the project (vault rotate only)',
  '  --key-id <id>           Public key identifier for vault master-key rotation or resumption (vault rotate only)',
  '  --interval-ms <n>       Supervisor tick interval in milliseconds (runtime supervisor start only; default: 30000)',
  '  --stale-after <seconds> Mark stale observations/runs/locks above this age (required for ledger freshness, alerts, status, briefing and org-view)',
  '  --output-file <path>    HTML report destination inside the project (org-view --output html only; paths outside the project are refused)',
  '  --since <iso>           Period start inclusive for briefing (recorded_at of ledger events, created_at of task plans; requires a valid ISO timestamp)',
  '  --until <iso>           Period end exclusive for briefing ([since, until); a since equal to until is an honest empty period)',
  '  --clock-tolerance-seconds <seconds> Declared-clock future tolerance declared by the evaluator (ledger freshness, briefing and bridge brief/capabilities/metrics only; absent means clock_unverified, no universal default)',
  '  --event-type <type>     Filter ledger list by exact event type (e.g. task.plan.created)',
  '  --correlation <id>      Trace ledger events by exact correlation ID (required by ledger trace)',
  '  --max-cost <number>     Maximum estimated cost (default: 0)',
  '  --currency <ISO>        Currency for the budget (default: BRL)',
  '  --amount <number>       Amount to consume or refund (route consume and route refund only; required there)',
  '  --timeout <seconds>     Maximum runtime (default: 1800)',
  '  --objective <text>      Revised objective (plan revise only, draft plans only)',
  '  --title <text>          Work request title, 1-160 chars (bridge request only) or memory note title (memory write only)',
  '  --as <owner-id>         Owning user executing a governance action (agent/memory/ceo/delegation/vault/routine writers)',
  '  --domain <domain>       Authority domain tenant|product_master|gubern_owner (memory write and vault generate only)',
  '  --kind <kind>           Memory note kind (memory write only)',
  '  --agent <id>            Agent whose visible memory is shown (memory show only)',
  '  --conversation <id>     Existing CEO conversation to continue (ceo ask only)',
  '  --port <n>              Loopback port (routine serve only; default: 8742)',
  '  --request <id>          Work request ID (bridge request-review/request-plan/request-comment/request-comments/request-decision/request-plan-link only)',
  '  --decision <decision>   Producer decision accepted|rejected (bridge request-review only)',
  '  --comment <text>        Producer comment, 1-500 chars (bridge request-comment only)',
  '  --ttl-seconds <s>       Optional local expiry window in seconds, 1-31536000 (route reserve and bridge request only)',
  '  --apply                 Persist evaluated plan decomposition as draft plans (plan decompose only; explicit confirmation)',
  '  --output <format>       Output format (only the value json is accepted; commands that do not accept --output reject it)',
  '  --directory <path>      Target directory (init only; default: current directory)',
  '  --config <path>         Configuration file (default: ./gubern.yaml)',
  '',
  'Notes:',
  '  Only the exact forms "plan list", "plan show <task-id>", "plan dag", "plan risk <task-id>" and "plan decompose --file <path>" (without --apply) are read-only plan commands;',
  '  "plan revise <task-id>" edits one draft plan in place and never transitions or dispatches; "plan risk <task-id>" only diagnoses and never transitions, reserves or dispatches; any other arguments after "plan" are treated as the objective.',
  '  Exit codes: 0 on success; 1 on refusal or failure, with the diagnostic on stderr and no stdout \u2014 execution commands that already printed their result may have written it to stdout before exiting 1 (for example runner run, gate check and review run); integration evaluate likewise prints its verdict before exiting 1.',
  '',
  'Example:',
  '  gubern workspace context mundo-das-dunas --file README.md --file policies/operations.md',
  '  gubern doctor [--output json]',
  '  gubern status --stale-after 3600 [--output json]',
  '  gubern coherence [--workspace firmvs] [--output json]',
  '  gubern ledger list --limit 20 [--workspace firmvs] [--event-type task.plan.created] [--output json]',
  '  gubern ledger summary --workspace firmvs [--output json]',
  '  gubern ledger freshness --stale-after 3600 [--output json]',
  '  gubern bridge capabilities dialogix --workspace mundo-das-dunas [--output json]',
  '  gubern bridge metrics dialogix --workspace mundo-das-dunas [--output json]',
  '  gubern bridge brief dialogix --workspace mundo-das-dunas [--output json]',
  '  gubern bridge request dialogix --workspace mundo-das-dunas --title "Revisar contrato" [--output json]',
  '  gubern bridge requests dialogix --workspace mundo-das-dunas [--output json]',
  '  gubern bridge request-review dialogix --workspace mundo-das-dunas --request <id> --decision accepted [--output json]',
  '  gubern bridge request-plan dialogix --workspace mundo-das-dunas --request <id> --risk L1 --accept "Criterion" [--output json]',
  '  gubern bridge request-comment dialogix --workspace mundo-das-dunas --request <id> --comment "Text" [--output json]',
  '  gubern bridge request-comments dialogix --workspace mundo-das-dunas --request <id> [--output json]',
  '  gubern bridge request-decision dialogix --workspace mundo-das-dunas --request <id> [--output json]',
  '  gubern bridge request-plan-link dialogix --workspace mundo-das-dunas --request <id> [--output json]',
  '  gubern ledger verify [--output json]',
  '  gubern ledger gaps [--workspace firmvs] [--output json]',
  '  gubern ledger trace --correlation <task-id> [--output json]',
  '  gubern alerts --stale-after 3600 [--output json]',
  '  gubern briefing --stale-after 3600 [--workspace firmvs] [--output json]',
  '  gubern org-view --stale-after 3600 [--workspace firmvs] [--output json]',
  '  gubern worktree create task_11111111-1111-4111-8111-111111111111',
  '  gubern worktree list [--workspace firmvs] [--output json]',
  '  gubern task list [--status draft] [--workspace firmvs] [--output json]',
  '  gubern task scheduler [--workspace firmvs] [--output json]',
  '  gubern runner doctor [--output json]',
  '  gubern runner profiles [--output json]',
  '  gubern runner runs [--workspace firmvs] [--output json]',
  '  gubern gate list [--workspace firmvs] [--output json]',
  '  gubern gate checks [--workspace firmvs] [--output json]',
  '  gubern report <task-id>',
  '  gubern review list [--workspace firmvs] [--output json]',
  '  gubern review history [--workspace firmvs] [--output json]',
  '  gubern runtime status <session-id>',
  '  gubern runtime recover <session-id> --confirm-process-stopped yes',
  '  gubern runtime retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes',
  '  gubern runtime auto-retry <session-id> --profile <id>',
  '  gubern runtime supervisor status [--output json]',
  '  gubern runtime list [--workspace firmvs] [--output json]',
  '  gubern runtime list --task task_11111111-1111-4111-8111-111111111111 --status running --limit 20 [--output json]',
  '  gubern runtime cost [--workspace firmvs] [--output json]',
  '  gubern recovery plan [--output json]',
  '  gubern workspace list [--output json]',
  '  gubern workspace validate firmvs [--output json]',
  '  gubern skill list [--workspace firmvs] [--output json]',
  '  gubern skill validate [--output json]',
  '  gubern connector list [--output json]',
  '  gubern connector validate [--output json]',
  '  gubern agent list [--output json]',
  '  gubern agent register --file agent-definition.yaml --as <owner-id>',
  '  gubern agent assign <task-id> help-ceo --as <owner-id>',
  '  gubern memory write --domain gubern_owner --workspace firmvs --kind rule --title "Janela de releases" --file note.md --as <owner-id>',
  '  gubern memory show --agent help-ceo --as <owner-id> [--output json]',
  '  gubern ceo ask --workspace firmvs --file message.md --as <owner-id>',
  '  gubern ceo list --as <owner-id> [--output json]',
  '  gubern delegation list --as <owner-id> [--output json]',
  '  gubern routine list [--output json]',
  '  gubern routine tick [--output json]',
  '  gubern route list [--output json]',
  '  gubern route validate [--output json]',
  '  gubern plan "Implement contact search" --workspace dialogix --risk L1 --accept "Results are company-scoped" [--output json]',
  '  gubern plan show task_11111111-1111-4111-8111-111111111111',
  '  gubern plan list [--status draft] [--workspace firmvs]',
  '  gubern plan dag [--output json] [--workspace firmvs]',
  '  gubern plan decompose --file plano-proposta.json [--output json]',
  '  gubern plan decompose --file plano-proposta.json --apply [--output json]',
  '  gubern plan revise task_11111111-1111-4111-8111-111111111111 --risk L2 --accept "Revised criterion" [--output json]',
  '  gubern plan risk task_11111111-1111-4111-8111-111111111111 [--output json]',
  '',
  'Context retrieval is local, allowlisted and bounded; file contents are not persisted by that command.',
  'The local Event Ledger stores metadata-only events with a SHA-256 hash chain; it does not dispatch agents.',
  'The runner executes only fixed profiles inside a Linux sandbox; the runtime adapter accepts only the versioned gubern.runtime.v1 NDJSON protocol and does not grant host credentials or network access.',
].join('\n') + '\n';

class GubernError extends Error {
  constructor(message: string) { super(message); this.name = 'GubernError'; }
}

// C7-19: nenhum erro cru (código do SO, SyntaxError/TypeError crus, stack ou
// caminho absoluto) chega ao usuário. Mensagens estáveis em PT passam
// intactas; qualquer outra coisa vira um erro genérico e honesto.
const RAW_CLI_ERROR_PATTERN = /\b(ENOENT|EACCES|ENOTDIR|EISDIR|EPERM|ELOOP|EEXIST|ENOSPC|EPIPE|EINVAL|ESRCH|ERR_[A-Z][A-Z_]*)\b|\b(SyntaxError|TypeError|RangeError|ReferenceError|YAMLParseError)\b|(?:^|[\s'"(:\[])\/(?:[\w.+-]+\/)+[\w.+-]*|\bat\s+\S+\s*\(|node:internal|at line \d+, column/;
function publicErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (RAW_CLI_ERROR_PATTERN.test(message)) {
    return 'Não foi possível concluir o comando devido ao estado local. Verifique os arquivos do projeto e tente novamente.';
  }
  return message;
}

interface CliIO {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdout: (value: string) => void;
  stderr: (value: string) => void;
  /** Para comandos de longa duração em testes; na CLI real, SIGTERM/SIGINT. */
  signal?: AbortSignal;
  onListening?: (port: number) => void;
}
interface Workspace {
  id: string;
  display_name: string;
  kind: 'software' | 'business_operations';
  root_path_env: string;
  default_branch: string;
  context_sources: string[];
  policy: string;
  authority_domain: 'product_workspace' | 'gubern_owner';
  enabled: boolean;
  connected_workspaces?: string[];
  context_bridge_scopes?: string[];
}
interface ProjectConfig {
  projectRoot: string;
  workspaceRegistryPath: string;
  stateDirectory: string;
  defaultWorkspace?: string | null;
}
interface ParsedArgs {
  positionals: string[];
  options: Map<string, string[]>;
}

const ALLOWED_OPTIONS = new Set([
  'config', 'directory', 'workspace', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on',
  'max-cost', 'currency', 'timeout', 'file', 'limit', 'stale-after', 'profile', 'report', 'reviewer',
  'task', 'status', 'output', 'confirm-process-stopped', 'confirm-unknown-effects', 'interval-ms', 'event-type', 'correlation',
  'apply', 'objective', 'amount', 'title', 'request', 'decision', 'comment', 'ttl-seconds', 'as',
  'domain', 'kind', 'agent', 'port', 'conversation', 'confirm-rotate', 'key-id', 'clock-tolerance-seconds',
  'since', 'until', 'output-file',
]);

// Options that may be given as a bare flag (`--apply`); a value is still
// accepted (`--apply=yes` or `--apply yes`) and validated by the command.
const BOOLEAN_OPTIONS = new Set(['apply']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new GubernError(label + ' deve ser um texto não vazio.');
  return value.trim();
}
function parseArgs(tokens: string[]): ParsedArgs {
  const positionals: string[] = [];
  const options = new Map<string, string[]>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (!token.startsWith('--')) { positionals.push(token); continue; }
    const [name, inline] = token.slice(2).split('=', 2);
    if (!ALLOWED_OPTIONS.has(name!)) throw new GubernError('Opção desconhecida: --' + name + '.');
    let value = inline;
    if (value === undefined) {
      const next = tokens[i + 1];
      if ((!next || next.startsWith('--')) && BOOLEAN_OPTIONS.has(name!)) {
        value = 'true';
      } else {
        if (!next || next.startsWith('--')) throw new GubernError('A opção --' + name + ' precisa de um valor.');
        value = next;
        i += 1;
      }
    }
    const values = options.get(name!) ?? [];
    values.push(value);
    options.set(name!, values);
  }
  return { positionals, options };
}
function option(args: ParsedArgs, name: string): string | undefined {
  const values = args.options.get(name);
  if (!values?.length) return undefined;
  if (values.length > 1) throw new GubernError('A opção --' + name + ' só pode ser informada uma vez.');
  return values[0];
}
function repeated(args: ParsedArgs, name: string): string[] { return args.options.get(name) ?? []; }
function parseNumber(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new GubernError('--' + name + ' precisa ser numérico.');
  return number;
}
// ADR-0053 Fase 0: tolerância de relógio é escolha explícita do avaliador;
// ausente = clock_unverified em toda projeção (sem default universal).
function clockToleranceOption(args: ParsedArgs): number | undefined {
  const raw = option(args, 'clock-tolerance-seconds');
  if (raw === undefined) return undefined;
  // C9-06: valor em branco (só espaços) não é a tolerância zero que
  // `Number(' ')` produziria — recusar em vez de atribuir ao avaliador uma
  // escolha que ele não declarou.
  if (raw.trim() === '') {
    throw new GubernError('--clock-tolerance-seconds precisa ser um inteiro entre 0 e '
      + String(MAX_CLOCK_TOLERANCE_SECONDS) + ' segundos.');
  }
  const value = parseNumber(raw, Number.NaN, 'clock-tolerance-seconds');
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CLOCK_TOLERANCE_SECONDS) {
    throw new GubernError('--clock-tolerance-seconds precisa ser um inteiro entre 0 e '
      + String(MAX_CLOCK_TOLERANCE_SECONDS) + ' segundos.');
  }
  return value;
}
interface HistoryFilters {
  readonly task_id?: string;
  readonly status?: string;
  readonly workspace_id?: string;
  readonly limit: number;
}
function parseHistoryFilters(
  args: ParsedArgs, statuses: readonly string[], command: string,
  options: { readonly allowWorkspace?: boolean } = {},
): HistoryFilters {
  const accepted = ['--config', '--task', '--status', '--limit', '--output', ...(options.allowWorkspace ? ['--workspace'] : [])];
  for (const key of args.options.keys()) {
    if (!accepted.includes('--' + key)) {
      throw new GubernError(command + ' aceita somente '
        + accepted.join(', ').replace(/, ([^,]+)$/, ' e $1') + '.');
    }
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError(command + ' aceita somente --output json.');
  }
  const taskId = option(args, 'task');
  if (taskId !== undefined && !/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new GubernError('--task precisa ser um Task ID válido.');
  }
  const status = option(args, 'status');
  if (status !== undefined && !statuses.includes(status)) {
    throw new GubernError('--status inválido para ' + command + ': ' + statuses.join(', ') + '.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para ' + command + '.');
  }
  const limit = parseNumber(option(args, 'limit'), 200, 'limit');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new GubernError('--limit precisa ser inteiro entre 1 e 200.');
  return {
    ...(taskId ? { task_id: taskId } : {}), ...(status ? { status } : {}),
    ...(workspaceId ? { workspace_id: workspaceId } : {}), limit,
  };
}
// `--output json` somente leitura (GUB-017, Frente 75): projeta os mesmos
// valores já computados para o texto padrão, sem segunda leitura de estado.
// Valor diferente de `json` falha fechado antes de qualquer saída.
function jsonOutputOption(args: ParsedArgs, command: string): string | undefined {
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError(command + ' aceita somente --output json.');
  }
  return output;
}
function selectHistory<T extends { readonly task_id: string; readonly status: string; readonly workspace_id?: string }>(
  records: readonly T[], filters: HistoryFilters,
): { readonly rows: readonly T[]; readonly matching: number } {
  const selected = records.filter((record) => (!filters.task_id || record.task_id === filters.task_id)
    && (!filters.status || record.status === filters.status)
    && (!filters.workspace_id || record.workspace_id === filters.workspace_id));
  return { rows: selected.slice(0, filters.limit), matching: selected.length };
}
function validateRisk(value: string | undefined): 'L0' | 'L1' | 'L2' | 'L3' | 'L4' {
  if (!value || !['L0', 'L1', 'L2', 'L3', 'L4'].includes(value)) {
    throw new GubernError('Informe --risk com um dos níveis L0, L1, L2, L3 ou L4.');
  }
  return value as 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
}
// Frente 87 (GUB-017): teto e conjuntos fechados para os dois arquivos de
// configuração que todo comando carrega. O modo do arquivo NÃO é contrato
// do leitor: `init` escreve 0600, mas o registry versionado do repositório
// é 100644 e nenhum dos dois arquivos carrega valor de credencial (nomes
// de variáveis de ambiente e caminhos relativos) — impor 0600 seria falso
// positivo sobre clones legítimos.
const MAX_PROJECT_CONFIG_BYTES = 256 * 1024;
const CONFIG_FIELDS = new Set(['version', 'workspace_registry', 'state_dir', 'default_workspace']);
function meaningfulSegments(pathText: string): string[] {
  return pathText.split(/[\\/]/).filter((segment) => segment !== '' && segment !== '.');
}
function validateConfig(value: unknown, source: string): { workspaceRegistry: string; stateDir: string; defaultWorkspace?: string | null } {
  if (!isRecord(value) || value.version !== 1) throw new GubernError(source + ': esperado objeto com version: 1.');
  for (const field of Object.keys(value)) {
    if (!CONFIG_FIELDS.has(field)) throw new GubernError(source + ': campo desconhecido: ' + field + '.');
  }
  const registry = requireText(value.workspace_registry, source + ': workspace_registry');
  const stateDir = requireText(value.state_dir, source + ': state_dir');
  if (isAbsolute(registry) || registry.split(/[\\/]/).includes('..') || meaningfulSegments(registry).length === 0) {
    throw new GubernError(source + ': workspace_registry deve permanecer relativo à raiz do projeto.');
  }
  if (isAbsolute(stateDir) || stateDir.split(/[\\/]/).includes('..') || meaningfulSegments(stateDir).length === 0) {
    throw new GubernError(source + ': state_dir deve ser um diretório dedicado dentro da raiz do projeto.');
  }
  const defaultWorkspace = value.default_workspace;
  if (defaultWorkspace !== undefined && defaultWorkspace !== null && (typeof defaultWorkspace !== 'string' || defaultWorkspace.trim() === '')) {
    throw new GubernError(source + ': default_workspace deve ser texto não vazio ou null.');
  }
  return { workspaceRegistry: registry, stateDir, ...(defaultWorkspace === undefined ? {} : { defaultWorkspace: defaultWorkspace as string | null }) };
}
const REGISTRY_FIELDS = new Set(['version', 'platform', 'workspaces']);
const WORKSPACE_FIELDS = new Set([
  'id', 'display_name', 'kind', 'root_path_env', 'default_branch', 'context_sources',
  'policy', 'authority_domain', 'enabled', 'connected_workspaces', 'context_bridge_scopes',
]);
function validateRegistry(value: unknown, source: string): Workspace[] {
  if (!isRecord(value) || value.version !== 1 || value.platform !== 'gubern' || !Array.isArray(value.workspaces)) {
    throw new GubernError(source + ': esperado version: 1, platform: gubern e workspaces em lista.');
  }
  for (const field of Object.keys(value)) {
    if (!REGISTRY_FIELDS.has(field)) throw new GubernError(source + ': campo desconhecido no registry: ' + field + '.');
  }
  const ids = new Set<string>();
  const workspaces = value.workspaces.map((item, index) => {
    if (!isRecord(item)) throw new GubernError(source + ': workspaces[' + index + '] deve ser objeto.');
    for (const field of Object.keys(item)) {
      if (!WORKSPACE_FIELDS.has(field)) throw new GubernError(source + ': campo desconhecido em workspaces[' + index + ']: ' + field + '.');
    }
    const id = requireText(item.id, source + ': workspace id');
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id) || ids.has(id)) throw new GubernError(source + ': id inválido ou duplicado: ' + id + '.');
    ids.add(id);
    const kindValue = requireText(item.kind, source + ': kind');
    const authorityValue = requireText(item.authority_domain, source + ': authority_domain');
    if (kindValue !== 'software' && kindValue !== 'business_operations') throw new GubernError(source + ': kind inválido para ' + id + '.');
    if (authorityValue !== 'product_workspace' && authorityValue !== 'gubern_owner') throw new GubernError(source + ': authority_domain inválido para ' + id + '.');
    const kind: Workspace['kind'] = kindValue;
    const authority: Workspace['authority_domain'] = authorityValue;
    if (typeof item.enabled !== 'boolean') throw new GubernError(source + ': enabled precisa ser boolean para ' + id + '.');
    const rootEnv = requireText(item.root_path_env, source + ': root_path_env');
    // Frente 87: o nome da variável é derivado do id (forma de todas as
    // entradas versionadas e de todos os seeds). Um nome divergente
    // apontava status/resolução para a variável de outro workspace.
    const expectedRootEnv = 'GUBERN_WORKSPACE_' + id.toUpperCase().replace(/-/g, '_');
    if (rootEnv !== expectedRootEnv) throw new GubernError(source + ': root_path_env deve ser ' + expectedRootEnv + ' para ' + id + '.');
    if (!Array.isArray(item.context_sources)
      || item.context_sources.some((entry) => typeof entry !== 'string' || entry.trim() === '')
      || new Set(item.context_sources).size !== item.context_sources.length) {
      throw new GubernError(source + ': context_sources precisa ser lista de textos não vazios e únicos para ' + id + '.');
    }
    let contextBridgeScopes: string[] | undefined;
    if (item.context_bridge_scopes !== undefined) {
      if (!Array.isArray(item.context_bridge_scopes)
        || item.context_bridge_scopes.some((entry) => typeof entry !== 'string' || entry.trim() === '')
        || new Set(item.context_bridge_scopes).size !== item.context_bridge_scopes.length) {
        throw new GubernError(source + ': context_bridge_scopes inválido para ' + id + '.');
      }
      contextBridgeScopes = item.context_bridge_scopes as string[];
    }
    let connectedWorkspaces: string[] | undefined;
    if (item.connected_workspaces !== undefined) {
      if (!Array.isArray(item.connected_workspaces)
        || item.connected_workspaces.some((entry) => typeof entry !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(entry) || entry === id)
        || new Set(item.connected_workspaces).size !== item.connected_workspaces.length) {
        throw new GubernError(source + ': connected_workspaces inválido para ' + id + '.');
      }
      connectedWorkspaces = item.connected_workspaces as string[];
    }
    return {
      id,
      display_name: requireText(item.display_name, source + ': display_name'),
      kind,
      root_path_env: rootEnv,
      default_branch: requireText(item.default_branch, source + ': default_branch'),
      context_sources: item.context_sources as string[],
      policy: requireText(item.policy, source + ': policy'),
      authority_domain: authority,
      enabled: item.enabled,
      ...(connectedWorkspaces ? { connected_workspaces: connectedWorkspaces } : {}),
      ...(contextBridgeScopes ? { context_bridge_scopes: contextBridgeScopes } : {}),
    };
  });
  for (const workspace of workspaces) {
    for (const connectedId of workspace.connected_workspaces ?? []) {
      if (!ids.has(connectedId)) throw new GubernError(source + ': workspace ' + workspace.id + ' referencia workspace inexistente: ' + connectedId + '.');
    }
  }
  return workspaces;
}
async function readYaml(filePath: string): Promise<unknown> {
  // Frente 87: mesmo rigor estrutural dos catálogos da raiz do estado
  // (Frente 86) menos o modo — arquivo regular único, sem symlink,
  // aberto com O_NOFOLLOW e reconferido no handle, até 256 KiB.
  const label = basename(filePath);
  let before;
  try { before = await lstat(filePath); }
  catch { throw new GubernError('Não foi possível ler o arquivo de configuração: ' + label + '.'); }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_PROJECT_CONFIG_BYTES) {
    throw new GubernError('Arquivo de configuração inválido (use arquivo regular único de até 256 KiB): ' + label + '.');
  }
  let handle;
  try { handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch { throw new GubernError('Não foi possível ler o arquivo de configuração: ' + label + '.'); }
  let text: string;
  try {
    const after = await handle.stat();
    if (!after.isFile() || after.nlink !== 1 || after.dev !== before.dev || after.ino !== before.ino
      || after.size > MAX_PROJECT_CONFIG_BYTES) {
      throw new GubernError('Arquivo de configuração mudou durante a leitura: ' + label + '.');
    }
    text = await handle.readFile('utf8');
  } finally { await handle.close(); }
  try { return parse(text, { uniqueKeys: true }); }
  catch { throw new GubernError('YAML inválido no arquivo de configuração: ' + label + '.'); }
}
async function loadProject(cwd: string, configArg?: string): Promise<ProjectConfig> {
  const configPath = resolve(cwd, configArg ?? 'gubern.yaml');
  const config = validateConfig(await readYaml(configPath), basename(configPath));
  const projectRoot = dirname(configPath);
  return {
    projectRoot,
    workspaceRegistryPath: resolve(projectRoot, config.workspaceRegistry),
    stateDirectory: resolve(projectRoot, config.stateDir),
    ...(config.defaultWorkspace === undefined ? {} : { defaultWorkspace: config.defaultWorkspace }),
  };
}
async function loadWorkspaces(project: ProjectConfig): Promise<Workspace[]> {
  const workspaces = validateRegistry(await readYaml(project.workspaceRegistryPath), basename(project.workspaceRegistryPath));
  // Frente 87: default_workspace órfão era aceito aqui e só falhava
  // muito depois, no ponto de uso; a configuração é inconsistente já
  // no carregamento — fecha todo leitor que carrega o registry.
  if (project.defaultWorkspace != null && !workspaces.some((workspace) => workspace.id === project.defaultWorkspace)) {
    throw new GubernError('default_workspace não está no registry de workspaces: ' + project.defaultWorkspace + '.');
  }
  return workspaces;
}
async function resolveWorkspace(workspace: Workspace, env: NodeJS.ProcessEnv): Promise<string> {
  const root = env[workspace.root_path_env];
  if (!root || !root.trim()) throw new GubernError('Workspace ' + workspace.id + ' não configurado. Defina ' + workspace.root_path_env + '.');
  if (!isAbsolute(root)) throw new GubernError(workspace.root_path_env + ' deve conter caminho absoluto.');
  let info;
  try { info = await stat(root); } catch { throw new GubernError('Diretório do workspace ' + workspace.id + ' não encontrado.'); }
  if (!info.isDirectory()) throw new GubernError('O caminho do workspace ' + workspace.id + ' não é diretório.');
  return resolve(root);
}
async function ensureStateInsideProject(project: ProjectConfig): Promise<void> {
  const rootReal = await realpath(project.projectRoot);
  const lexicalRelative = relative(rootReal, project.stateDirectory);
  if (lexicalRelative === '' || lexicalRelative === '..' || lexicalRelative.startsWith('..' + sep) || isAbsolute(lexicalRelative)) {
    throw new GubernError('state_dir deve ser um diretório dedicado dentro da raiz do projeto.');
  }

  // Inspect the nearest existing ancestor before mkdir. This prevents a missing
  // child beneath an external symlink from being created outside the project.
  let existingAncestor = project.stateDirectory;
  while (true) {
    try {
      await lstat(existingAncestor);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(existingAncestor);
      if (parent === existingAncestor) throw new GubernError('Não foi possível localizar a raiz do state_dir.');
      existingAncestor = parent;
    }
  }

  const ancestorReal = await realpath(existingAncestor);
  const ancestorRelative = relative(rootReal, ancestorReal);
  if (ancestorRelative === '..' || ancestorRelative.startsWith('..' + sep) || isAbsolute(ancestorRelative)) {
    throw new GubernError('state_dir resolve para fora da raiz do projeto; gravação bloqueada.');
  }

  await mkdir(project.stateDirectory, { recursive: true, mode: 0o700 });
  const stateReal = await realpath(project.stateDirectory);
  const stateRelative = relative(rootReal, stateReal);
  if (stateRelative === '..' || stateRelative.startsWith('..' + sep) || isAbsolute(stateRelative)) {
    throw new GubernError('state_dir resolve para fora da raiz do projeto; gravação bloqueada.');
  }
}
async function assertStateInsideProjectReadOnly(project: ProjectConfig): Promise<void> {
  const rootReal = await realpath(project.projectRoot);
  const lexicalRelative = relative(rootReal, project.stateDirectory);
  if (!lexicalRelative || lexicalRelative === '..' || lexicalRelative.startsWith('..' + sep) || isAbsolute(lexicalRelative)) {
    throw new GubernError('state_dir deve ser um diretório dedicado dentro da raiz do projeto.');
  }
  let existingAncestor = project.stateDirectory;
  while (true) {
    try { await lstat(existingAncestor); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(existingAncestor);
      if (parent === existingAncestor) throw new GubernError('Não foi possível localizar a raiz do state_dir.');
      existingAncestor = parent;
    }
  }
  const ancestorReal = await realpath(existingAncestor);
  const ancestorRelative = relative(rootReal, ancestorReal);
  if (ancestorRelative === '..' || ancestorRelative.startsWith('..' + sep) || isAbsolute(ancestorRelative)) {
    throw new GubernError('state_dir resolve para fora da raiz do projeto; leitura bloqueada.');
  }
}
async function initialize(directory: string, io: CliIO): Promise<void> {
  const root = resolve(directory);
  await mkdir(root, { recursive: true });
  const configPath = join(root, 'gubern.yaml');
  const registryPath = join(root, 'config', 'workspaces.yaml');
  const stateDir = join(root, '.gubern');
  const configText = 'version: 1\nworkspace_registry: config/workspaces.yaml\nstate_dir: .gubern\ndefault_workspace: null\n';
  try { await writeFile(configPath, configText, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new GubernError('Já existe gubern.yaml; configuração não foi sobrescrita.');
    throw error;
  }
  await mkdir(join(root, 'config'), { recursive: true });
  try { await writeFile(registryPath, 'version: 1\nplatform: gubern\nworkspaces: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const project: ProjectConfig = { projectRoot: root, workspaceRegistryPath: registryPath, stateDirectory: stateDir };
  await ensureStateInsideProject(project);
  await mkdir(join(stateDir, 'plans'), { recursive: true, mode: 0o700 });
  const runnerProfilesPath = join(stateDir, 'runner-profiles.yaml');
  try { await writeFile(runnerProfilesPath, 'version: 1\nprofiles: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const gatesPath = join(stateDir, 'gates.yaml');
  try { await writeFile(gatesPath, 'version: 1\ngates: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const reviewersPath = join(stateDir, 'reviewers.yaml');
  try { await writeFile(reviewersPath, 'version: 1\nreviewers: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const skillsPath = join(stateDir, 'skills.yaml');
  try { await writeFile(skillsPath, 'version: 1\nskills: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const connectorsPath = join(stateDir, 'connectors.yaml');
  try { await writeFile(connectorsPath, 'version: 1\nconnectors: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const bridgeAccessPath = join(stateDir, 'bridge-access.yaml');
  try { await writeFile(bridgeAccessPath, 'version: 1\ngrants: []\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const routingPath = join(root, 'config', 'model-routing.yaml');
  const routingText = [
    'version: 1', '# Logical profiles only. Add opaque candidate references only after provider verification.',
    'routes:', '  architecture-planning:', '    capability: high_reasoning', '    candidates: []',
    '    require_independent_review: true', '  complex-engineering:', '    capability: coding_and_tool_use',
    '    candidates: []', '    require_independent_review: true', '  routine-engineering:',
    '    capability: coding_and_tool_use', '    candidates: []', '  tests-and-documentation:',
    '    capability: coding_and_validation', '    candidates: []', '  independent-review:',
    '    capability: code_review_and_security_analysis', '    candidates: []',
    '    require_different_runtime_or_model: true', 'routing_rules:',
    '  - provider_and_runtime_must_be_explicitly_enabled', '  - validate_model_capabilities_at_dispatch',
    '  - never_route_trial_provider_to_real_customer_data', '  - never_route_trial_provider_to_production_business_actions',
    '  - never_proxy_consumer_subscription_credentials', '  - require_budget_reservation_before_start',
    '  - require_independent_review_for_security_sensitive_changes',
    '  - fail_closed_when_provider_policy_or_quota_state_is_unknown_for_high_risk_tasks',
    '  - record_route_decision_and_fallback_reason', '',
  ].join('\n');
  try { await writeFile(routingPath, routingText, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  await syncDirectory(join(stateDir, 'plans'));
  await syncDirectory(stateDir);
  await syncDirectory(join(root, 'config'));
  await syncDirectory(root);
  io.stdout('GUBERN inicializado em ' + root + '\n');
  io.stdout('Configuração: gubern.yaml\nEstado local: .gubern/\n');
  io.stdout('Configure os caminhos GUBERN_WORKSPACE_* e execute gubern doctor.\n');
}
// `doctor --output json` (GUB-017, Frente 74) é projeção somente leitura dos
// mesmos valores impressos no texto padrão — sem segunda inspeção de estado,
// sem campos derivados novos além dos totais já exibidos/truncados no texto e
// com o marcador `read_only` dos comandos irmãos. O dispatch valida a opção
// antes de qualquer leitura/impressão; a saída texto permanece byte-idêntica.
interface DoctorRecoveryReport {
  readonly inspected: boolean;
  readonly state_present: boolean;
  readonly pending_counts: {
    readonly runtime: number; readonly runner: number; readonly gates: number; readonly reviews: number;
  };
  readonly pending: readonly RecoveryEntry[];
  readonly locks: readonly LocalLockDiagnostic[];
  readonly near_capacity: readonly { readonly directory: string; readonly records: number }[];
}

async function doctor(configArg: string | undefined, io: CliIO, output?: string): Promise<void> {
  const version = process.versions.node.split('.').map(Number);
  if ((version[0] ?? 0) < 22 || ((version[0] ?? 0) === 22 && (version[1] ?? 0) < 16)) {
    throw new GubernError('Node.js ' + process.versions.node + ' não é suportado; use Node.js 22.16 ou superior.');
  }
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  await assertStateInsideProjectReadOnly(project);
  const enabled = workspaces.filter((item) => item.enabled);
  const statuses: Array<{ id: string; status: string }> = [];
  for (const workspace of enabled) {
    statuses.push({ id: workspace.id, status: await workspaceStatus(workspace, io.env) });
  }
  const recovery = await collectDoctorRecovery(project);
  if (output === 'json') {
    io.stdout(JSON.stringify({
      node_version: process.versions.node,
      configuration_valid: true,
      registry_workspaces: workspaces.length,
      workspaces: statuses,
      recovery: {
        inspected: recovery.inspected,
        state_present: recovery.state_present,
        pending_counts: recovery.pending_counts,
        pending_total: recovery.pending.length,
        pending: recovery.pending.slice(0, 30),
        locks_total: recovery.locks.length,
        locks: recovery.locks.slice(0, 20).map((lock) => ({
          kind: lock.kind,
          name: lock.name,
          ...(lock.task_id !== undefined ? { task_id: lock.task_id } : {}),
          ...(lock.workspace_id !== undefined ? { workspace_id: lock.workspace_id } : {}),
          ...(lock.pid !== undefined ? { pid: lock.pid } : {}),
          metadata: lock.metadata,
        })),
        near_capacity: recovery.near_capacity,
      },
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Node.js: ' + process.versions.node + ' OK\n');
  io.stdout('Configuração: válida\nRegistry: ' + workspaces.length + ' workspace(s)\n');
  for (const entry of statuses) {
    io.stdout((entry.status === 'ready' ? 'OK ' : 'WARN ') + entry.id + ': ' + entry.status + '\n');
  }
  printRecoveryDiagnosis(recovery, io);
  io.stdout('Doctor concluído. Nenhum agente ou comando externo foi executado.\n');
}

type RecoveryEntry = { readonly kind: string; readonly id: string; readonly task_id: string; readonly status: string };
function pendingRecoveryEntries(state: RecoveryInspection): readonly RecoveryEntry[] {
  const runtimeNonterminal = new Set(['starting', 'running', 'waiting']);
  return [
    ...state.runtime.filter((record) => runtimeNonterminal.has(record.status))
      .map((record) => ({ kind: 'runtime', id: record.session_id, task_id: record.task_id, status: record.status })),
    ...state.runner.filter((record) => record.status === 'running')
      .map((record) => ({ kind: 'runner', id: record.run_id, task_id: record.task_id, status: record.status })),
    ...state.gates.filter((record) => record.status === 'running')
      .map((record) => ({ kind: 'gate', id: record.check_id, task_id: record.task_id, status: record.status })),
    ...state.reviews.filter((record) => record.status === 'running')
      .map((record) => ({ kind: 'review', id: record.review_id, task_id: record.task_id, status: record.status })),
  ];
}

async function loadRecoveryDiagnosis(stateDirectory: string): Promise<RecoveryInspection | undefined> {
  try { return await inspectRecoveryState(stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function collectDoctorRecovery(project: ProjectConfig): Promise<DoctorRecoveryReport> {
  const zeroCounts = { runtime: 0, runner: 0, gates: 0, reviews: 0 };
  let state: RecoveryInspection | undefined;
  try { state = await loadRecoveryDiagnosis(project.stateDirectory); }
  catch {
    return { inspected: false, state_present: false, pending_counts: zeroCounts, pending: [], locks: [], near_capacity: [] };
  }
  if (!state) {
    return { inspected: true, state_present: false, pending_counts: zeroCounts, pending: [], locks: [], near_capacity: [] };
  }
  return {
    inspected: true,
    state_present: true,
    pending_counts: {
      runtime: state.runtime.filter((item) => ['starting', 'running', 'waiting'].includes(item.status)).length,
      runner: state.runner.filter((item) => item.status === 'running').length,
      gates: state.gates.filter((item) => item.status === 'running').length,
      reviews: state.reviews.filter((item) => item.status === 'running').length,
    },
    pending: pendingRecoveryEntries(state),
    locks: state.locks,
    near_capacity: [
      ['runtime-sessions', state.runtime.length], ['runs', state.runner.length],
      ['gate-checks', state.gates.length], ['reviews', state.reviews.length],
    ].filter(([, count]) => Number(count) >= 8_000)
      .map(([directory, records]) => ({ directory: String(directory), records: Number(records) })),
  };
}

function printRecoveryDiagnosis(report: DoctorRecoveryReport, io: CliIO): void {
  if (!report.inspected) {
    io.stdout('WARN recuperação local: não foi possível inspecionar registros/locks; verifique permissões e integridade local.\n');
    return;
  }
  io.stdout('\nRecuperação local (somente leitura):\n');
  if (!report.state_present) { io.stdout('  Sem estado local inicializado.\n'); return; }
  const { pending } = report;
  io.stdout('  Registros não finais: runtime ' + report.pending_counts.runtime
    + ', runner ' + report.pending_counts.runner
    + ', gates ' + report.pending_counts.gates
    + ', revisões ' + report.pending_counts.reviews + '.\n');
  if (pending.length > 0) {
    io.stdout('  Os estados abaixo podem estar ativos ou ter sido interrompidos; confirme antes de agir:\n');
    for (const entry of pending.slice(0, 30)) {
      io.stdout('  ' + entry.kind.padEnd(8) + entry.status.padEnd(16) + entry.id + ' | ' + entry.task_id + '\n');
    }
    if (pending.length > 30) io.stdout('  Exibindo 30 de ' + pending.length + ' registros não finais.\n');
  }
  for (const entry of report.near_capacity) {
    io.stdout('  WARN ' + entry.directory + ' contém ' + entry.records + ' registros; aproxime-se do limite de inspeção (10.000).\n');
  }
  io.stdout('  Locks encontrados: ' + report.locks.length + ' (podem ser ativos ou residuais).\n');
  for (const lock of report.locks.slice(0, 20)) io.stdout('  lock ' + lock.kind + ' ' + (lock.task_id ?? lock.name)
    + (lock.workspace_id ? ' | ' + lock.workspace_id : '')
    + (lock.pid ? ' | pid ' + lock.pid : '') + ' | metadados ' + lock.metadata + '\n');
  if (report.locks.length > 20) io.stdout('  Exibindo 20 de ' + report.locks.length + ' locks encontrados.\n');
  if (pending.length === 0 && report.locks.length === 0) io.stdout('  Nenhum registro não final ou lock encontrado.\n');
  io.stdout('  Doctor não verifica se um PID está vivo nem altera/remove registros ou locks.\n');
}

async function recoveryCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 1 || args.positionals[0] !== 'plan'
    || [...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('Uso inválido. Execute gubern recovery plan [--config <path>] [--output json].');
  }
  const output = jsonOutputOption(args, 'recovery plan');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const state = await loadRecoveryDiagnosis(project.stateDirectory);
  if (output === 'json') {
    const pending = state ? pendingRecoveryEntries(state) : [];
    const locks = state ? state.locks.slice(0, 20).map((lock) => ({
      name: lock.name,
      kind: lock.kind,
      ...(lock.task_id !== undefined ? { task_id: lock.task_id } : {}),
      ...(lock.workspace_id !== undefined ? { workspace_id: lock.workspace_id } : {}),
      ...(lock.pid !== undefined ? { pid: lock.pid } : {}),
      ...(lock.started_at !== undefined ? { started_at: lock.started_at } : {}),
      guidance: lock.kind === 'task-transition'
        ? 'confirme que nenhuma transição local ainda está em andamento antes de considerar limpeza manual.'
        : lock.kind === 'runtime-session'
          ? 'confirme se a finalização/recuperação ainda está ativa; o resíduo bloqueia mutações e não é removido automaticamente.'
          : 'confirme o processo e a tarefa; PID isolado não é prova de identidade nem de lock residual.',
    })) : [];
    io.stdout(JSON.stringify({
      state_present: state !== undefined,
      pending_total: pending.length,
      pending: pending.slice(0, 30),
      locks_total: state ? state.locks.length : 0,
      locks,
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Plano de reconciliação manual (somente leitura):\n');
  if (!state) { io.stdout('Nenhum estado local inicializado; nenhuma ação recomendada.\n'); return; }
  const pending = pendingRecoveryEntries(state);
  if (pending.length === 0 && state.locks.length === 0) {
    io.stdout('Nenhum registro não final ou lock encontrado; nenhuma ação recomendada.\n');
    return;
  }
  io.stdout('1. Confirme no host se cada execução/processo ainda está ativo; status persistido não comprova interrupção.\n');
  pending.slice(0, 30).forEach((entry, index) => io.stdout((index + 2) + '. ' + entry.kind + ' ' + entry.id
    + ' (' + entry.status + ', tarefa ' + entry.task_id
    + '): compare o registro, o estado da tarefa e as evidências antes de decidir o próximo passo.\n'));
  if (pending.length > 30) io.stdout('Exibindo 30 de ' + pending.length + ' registros; use os filtros dos históricos para consultar outros.\n');
  for (const lock of state.locks.slice(0, 20)) {
    const owner = lock.pid ? 'pid ' + lock.pid + (lock.started_at ? ', iniciado ' + lock.started_at : '') : 'sem PID verificável';
    const guidance = lock.kind === 'task-transition'
      ? 'confirme que nenhuma transição local ainda está em andamento antes de considerar limpeza manual.'
      : lock.kind === 'runtime-session'
        ? 'confirme se a finalização/recuperação ainda está ativa; o resíduo bloqueia mutações e não é removido automaticamente.'
        : 'confirme o processo e a tarefa; PID isolado não é prova de identidade nem de lock residual.';
    io.stdout('  Lock ' + lock.name + ' (' + owner + '): ' + guidance + '\n');
  }
  if (state.locks.length > 20) io.stdout('Exibindo 20 de ' + state.locks.length + ' locks encontrados.\n');
  io.stdout('Este comando não altera estado, não remove locks e não marca tarefas como concluídas.\n');
}
async function workspaceStatus(workspace: Workspace, env: NodeJS.ProcessEnv): Promise<string> {
  const root = env[workspace.root_path_env];
  if (!root || !root.trim()) return 'not-configured';
  if (!isAbsolute(root)) return 'path-not-found';
  try { const info = await stat(root); return info.isDirectory() ? 'ready' : 'not-a-directory'; }
  catch { return 'path-not-found'; }
}
async function listWorkspaces(configArg: string | undefined, io: CliIO, output?: string): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  const rows: Array<{ id: string; status: string; authority_domain: string }> = [];
  for (const workspace of workspaces.filter((item) => item.enabled)) {
    rows.push({ id: workspace.id, status: await workspaceStatus(workspace, io.env), authority_domain: workspace.authority_domain });
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({ workspaces: rows, read_only: true }, null, 2) + '\n');
    return;
  }
  io.stdout('WORKSPACE      STATUS            AUTHORITY\n');
  for (const row of rows) {
    io.stdout(row.id.padEnd(14) + ' ' + row.status.padEnd(17) + ' ' + row.authority_domain + '\n');
  }
}

async function validateWorkspace(workspaceId: string, configArg: string | undefined, io: CliIO, output?: string): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  const rootPath = await resolveWorkspace(workspace, io.env);
  const checks: Record<string, string> = { workspace: 'ok', root: 'ok' };
  if (workspace.kind === 'business_operations') {
    checks.git_repository = 'not-required';
    checks.default_branch = 'not-required';
    checks.state_ignore = 'not-required';
  } else {
    const inspection = await inspectWorkspaceRepository({
      workspace_root: rootPath,
      default_branch: workspace.default_branch,
      state_directory: project.stateDirectory,
    });
    if (!inspection.is_repository) {
      throw new GubernError('Validação falhou: a raiz do workspace ' + workspace.id + ' não está em um repositório Git.');
    }
    if (!inspection.branch_name_valid) {
      throw new GubernError('Validação falhou: default_branch do workspace ' + workspace.id + ' é inválido.');
    }
    if (!inspection.branch_exists) {
      throw new GubernError('Validação falhou: a branch base do workspace ' + workspace.id + ' não existe localmente como commit.');
    }
    if (inspection.state_inside_repository && !inspection.state_ignored) {
      throw new GubernError('Validação falhou: o state_dir fica dentro do repositório do workspace ' + workspace.id
        + ', mas o Git não o ignora; inclua .gubern/ no .gitignore antes de criar worktrees.');
    }
    checks.git_repository = 'ok';
    checks.default_branch = 'ok';
    checks.state_ignore = inspection.state_inside_repository ? 'ok' : 'not-required';
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({ workspace_id: workspace.id, checks, read_only: true }, null, 2) + '\n');
    return;
  }
  const labels: Record<string, string> = {
    workspace: 'workspace', root: 'root', git_repository: 'git repository',
    default_branch: 'default branch', state_ignore: 'state ignore',
  };
  io.stdout(Object.entries(checks).map(([key, value]) => labels[key] + ': ' + value).join('\n') + '\n');
  io.stdout('Validação somente leitura: nada foi gravado e nenhum comando de projeto foi executado.\n');
}

async function recordLocalEvent(
  project: ProjectConfig,
  event: Parameters<typeof appendLedgerEvent>[1],
  io: CliIO,
): Promise<void> {
  try {
    await ensureStateInsideProject(project);
    await appendLedgerEvent(project.stateDirectory, event);
  } catch (error) {
    io.stderr('Aviso: a operação foi concluída, mas o evento não pôde ser registrado no ledger: '
      + publicErrorMessage(error) + '\n');
  }
}

async function ledgerCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `ledger verify`/`summary`/`freshness`/`list` são somente leitura (fatias
  // locais do GUB-017): validam as opções antes de ler, usam a assertiva
  // somente leitura sem criar estado e não escrevem evento nem ledger.
  if (operation === 'verify' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('ledger verify aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'ledger verify');
    await assertStateInsideProjectReadOnly(project);
    const result = await verifyEventLedger(project.stateDirectory);
    if (output === 'json') {
      io.stdout(JSON.stringify({
        event_count: result.event_count,
        head_hash: result.head_hash ?? null,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    io.stdout('Integridade OK: ' + result.event_count + ' evento(s) verificado(s).\n');
    io.stdout('Hash atual: ' + (result.head_hash ?? 'ledger vazio') + '\n');
    return;
  }
  if (operation === 'summary' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('ledger summary aceita somente --config, --workspace e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger summary aceita somente --output json.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger summary.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const records = await readEventLedger(project.stateDirectory);
    io.stdout(JSON.stringify(summarizeEventRecords(records, workspaceId), null, 2) + '\n');
    return;
  }
  if (operation === 'freshness' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'stale-after', 'workspace', 'output', 'clock-tolerance-seconds'].includes(key))) {
      throw new GubernError('ledger freshness aceita somente --config, --stale-after, --workspace, --clock-tolerance-seconds e --output json.');
    }
    const clockTolerance = clockToleranceOption(args);
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger freshness aceita somente --output json.');
    }
    const threshold = parseNumber(option(args, 'stale-after'), Number.NaN, 'stale-after');
    if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
      throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger freshness.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const records = await readEventLedger(project.stateDirectory);
    const evaluatedAt = new Date();
    const sources = summarizeSourceFreshness(records, evaluatedAt, threshold, workspaceId, clockTolerance);
    io.stdout(JSON.stringify({
      stale_after_seconds: threshold,
      clock_tolerance_seconds: clockTolerance ?? null,
      sources,
    }, null, 2) + '\n');
    return;
  }

  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'limit', 'workspace', 'event-type', 'output'].includes(key))) {
      throw new GubernError('ledger list aceita somente --config, --limit, --workspace, --event-type e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger list aceita somente --output json.');
    }
    const limit = parseNumber(option(args, 'limit'), 20, 'limit');
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new GubernError('--limit precisa ser um inteiro entre 1 e 200.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger list.');
    }
    const eventType = option(args, 'event-type');
    if (eventType !== undefined && !/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,4}$/.test(eventType)) {
      throw new GubernError('--event-type inválido para ledger list: informe um tipo exato no formato domínio.acao.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const records = await readEventLedger(project.stateDirectory);
    const filtered = filterEventRecords(records, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
      ...(eventType !== undefined ? { event_type: eventType } : {}),
    });
    const selected = filtered.slice(-limit);
    io.stdout(JSON.stringify({
      total_events: records.length,
      filtered_events: filtered.length,
      returned: selected.length,
      records: selected,
    }, null, 2) + '\n');
    return;
  }
  // `ledger gaps` (GUB-017, Frente 52) é somente leitura: valida as opções
  // fechadas antes de ler, carrega e valida integralmente as três fontes já
  // legíveis (planos, ledger verificado e sessões de runtime) e só então
  // aplica o filtro exato de workspace sobre as lacunas. Lacuna encontrada é
  // achado relatado (exit 0); somente opção inválida ou fonte inválida
  // falham fechado. Nenhuma evidência é retrofabricada nem evento gravado.
  if (operation === 'gaps' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('ledger gaps aceita somente --config, --workspace e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger gaps aceita somente --output json.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para ledger gaps.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const plans = await listTaskPlans(project.stateDirectory);
    const records = await readEventLedger(project.stateDirectory);
    const sessions = await listRuntimeSessionRecords(project.stateDirectory);
    // Frente 78 (GUB-005/GUB-017): a cadeia de tentativas faz parte da fonte
    // validada integralmente antes de qualquer lacuna ser composta.
    validateRuntimeAttemptChains(sessions);
    const report = evaluateAuditGaps({
      plans, records, sessions,
      ...(workspaceId !== undefined ? { workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify(report, null, 2) + '\n');
      return;
    }
    io.stdout('Lacunas de auditoria: ' + report.total_gaps + ' gap(s) '
      + '(planos verificados: ' + report.plans_checked
      + '; sessões verificadas: ' + report.sessions_checked
      + '; eventos verificados: ' + report.events_checked
      + '; somente leitura, sem retrofabricação de evidência).\n');
    for (const gap of report.gaps) {
      const parts: string[] = [gap.code];
      if (gap.workspace_id !== undefined) parts.push('workspace=' + gap.workspace_id);
      if (gap.task_id !== undefined) parts.push('task=' + gap.task_id);
      if (gap.session_id !== undefined) parts.push('session=' + gap.session_id);
      parts.push('sources=' + gap.sources.join(','));
      io.stdout('  ' + parts.join(' ') + '\n');
    }
    return;
  }
  // `ledger trace` (GUB-017, Frente 54) é somente leitura: valida as opções
  // fechadas e o correlation antes de ler, verifica a cadeia inteira por
  // `readEventLedger` e projeta somente metadados dos eventos com aquele
  // correlation exato. Correlação sem eventos é achado válido (exit 0);
  // somente opção inválida ou ledger inválido falham fechado. Nenhum evento
  // é gravado e nenhum estado é criado.
  if (operation === 'trace' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'correlation', 'output'].includes(key))) {
      throw new GubernError('ledger trace aceita somente --config, --correlation e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('ledger trace aceita somente --output json.');
    }
    const correlationId = option(args, 'correlation');
    if (correlationId === undefined) {
      throw new GubernError('ledger trace exige --correlation <id>.');
    }
    validateLedgerCorrelationId(correlationId);
    await assertStateInsideProjectReadOnly(project);
    const records = await readEventLedger(project.stateDirectory);
    const trace = evaluateLedgerCorrelationTrace(records, correlationId);
    if (output === 'json') {
      io.stdout(JSON.stringify(trace, null, 2) + '\n');
      return;
    }
    io.stdout('Trace da correlação ' + trace.correlation_id + ': ' + trace.total_events
      + ' evento(s) (eventos verificados: ' + trace.events_checked
      + '; somente leitura, sem payload).\n');
    if (trace.total_events === 0) {
      io.stdout('  Nenhum evento persistido com esta correlação.\n');
      return;
    }
    io.stdout('  primeiro recorded_at: ' + trace.first_recorded_at
      + '; último recorded_at: ' + trace.last_recorded_at
      + '; duração derivada: ' + (trace.duration_seconds === null ? 'não derivável' : String(trace.duration_seconds) + 's')
      + '.\n');
    for (const event of trace.events) {
      const parts: string[] = ['seq=' + String(event.sequence), event.event_type];
      if (event.workspace_id !== undefined) parts.push('workspace=' + event.workspace_id);
      parts.push('actor=' + event.actor.type + ':' + event.actor.id);
      parts.push('occurred_at=' + event.occurred_at, 'recorded_at=' + event.recorded_at);
      io.stdout('  ' + parts.join(' ') + '\n');
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern ledger list, gubern ledger summary, gubern ledger freshness, gubern ledger verify, gubern ledger gaps ou gubern ledger trace.');
}

// `alerts` (GUB-017, Frente 55) é somente leitura quanto ao estado: valida
// as opções fechadas e o limiar antes de ler, carrega integralmente as
// fontes já legíveis (inspeção de recuperação, planos, ledger verificado e
// registros de sessão) e compõe os alertas sem escrever nada — nunca cria
// `.gubern`, grava evento, transiciona, remove locks ou sinaliza processos.
// Projeto sem estado relata zero alertas (exit 0); alerta encontrado é
// achado relatado, e somente opção ou fonte inválida falham fechado.
async function alertsCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'stale-after', 'output'].includes(key))) {
    throw new GubernError('alerts aceita somente --config, --stale-after e --output json.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('alerts exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('alerts aceita somente --output json.');
  }
  await assertStateInsideProjectReadOnly(project);
  const inspection = await loadRecoveryDiagnosis(project.stateDirectory);
  const recovery: RecoveryInspection = inspection ?? { runtime: [], runner: [], gates: [], reviews: [], locks: [] };
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const sessions = await listRuntimeSessionRecords(project.stateDirectory);
  const now = new Date();
  const report = evaluateOperationalAlerts({
    recovery,
    gaps: evaluateAuditGaps({ plans, records, sessions }),
    sources: summarizeSourceFreshness(records, now, threshold),
    delegationBlocked: findBlockedDelegationChildrenFromRecords(plans, records),
    now,
    staleAfterSeconds: threshold,
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(report, null, 2) + '\n');
    return;
  }
  io.stdout('Alertas operacionais: ' + report.total_alerts + ' alerta(s) '
    + '(limiar de stale: ' + report.stale_after_seconds + 's; sessões de runtime verificadas: '
    + report.runtime_sessions_checked + '; execuções runner verificadas: '
    + report.runner_runs_checked + '; locks verificados: ' + report.locks_checked
    + '; lacunas de auditoria: ' + report.audit_gaps_checked
    + '; fontes verificadas: ' + report.sources_checked
    + '; somente leitura, sem escrita nem remoção de locks).\n');
  for (const alert of report.alerts) {
    const parts: string[] = [alert.code];
    if (alert.workspace_id !== undefined) parts.push('workspace=' + alert.workspace_id);
    if (alert.task_id !== undefined) parts.push('task=' + alert.task_id);
    if (alert.session_id !== undefined) parts.push('session=' + alert.session_id);
    if (alert.run_id !== undefined) parts.push('run=' + alert.run_id);
    if (alert.status !== undefined) parts.push('status=' + alert.status);
    if (alert.started_at !== undefined) parts.push('started_at=' + alert.started_at);
    if (alert.age_seconds !== undefined) parts.push('age=' + String(alert.age_seconds) + 's');
    if (alert.lock_kind !== undefined) parts.push('lock=' + alert.lock_kind + ':' + (alert.lock_name ?? ''));
    if (alert.lock_metadata !== undefined) parts.push('lock_metadata=' + alert.lock_metadata);
    if (alert.total_gaps !== undefined) {
      parts.push('total_gaps=' + String(alert.total_gaps));
      for (const [code, count] of Object.entries(alert.counts_by_code ?? {})) {
        parts.push('gap=' + code + ':' + String(count));
      }
    }
    if (alert.source_system !== undefined) parts.push('source=' + alert.source_system + ':' + (alert.connection_id ?? ''));
    if (alert.observed_age_seconds !== undefined) parts.push('observed_age=' + String(alert.observed_age_seconds) + 's');
    if (alert.received_age_seconds !== undefined) parts.push('received_age=' + String(alert.received_age_seconds) + 's');
    if (alert.reason !== undefined) parts.push('reason=' + alert.reason);
    io.stdout('  ' + parts.join(' ') + '\n');
  }
  if (report.total_alerts === 0) io.stdout('  Nenhum alerta operacional local.\n');
}

// `briefing` (GUB-023 recorte local, ADR-0055, C8-33) é somente leitura:
// valida opções fechadas e limiar antes de ler, usa a assertiva somente
// leitura sem criar estado e compõe a projeção pura de
// `buildExecutiveBriefing` sobre os mesmos avaliadores de `alerts`
// (recuperação, lacunas e frescor). Nenhum evento é anexado e nenhum plano
// é transicionado; ledger corrompido falha fechado sem stdout parcial.
async function briefingCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'workspace', 'stale-after', 'since', 'until', 'clock-tolerance-seconds', 'output'].includes(key))) {
    throw new GubernError('briefing aceita somente --config, --workspace, --stale-after, --since, --until, --clock-tolerance-seconds e --output json.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('briefing exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = jsonOutputOption(args, 'briefing');
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para briefing.');
  }
  const clockTolerance = clockToleranceOption(args);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  if (workspaceId !== undefined) {
    const workspaces = await loadWorkspaces(project);
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
  }
  const inspection = await loadRecoveryDiagnosis(project.stateDirectory);
  const recovery: RecoveryInspection = inspection ?? { runtime: [], runner: [], gates: [], reviews: [], locks: [] };
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const sessions = await listRuntimeSessionRecords(project.stateDirectory);
  const now = new Date();
  const alerts = evaluateOperationalAlerts({
    recovery,
    gaps: evaluateAuditGaps({ plans, records, sessions }),
    sources: summarizeSourceFreshness(records, now, threshold),
    delegationBlocked: findBlockedDelegationChildrenFromRecords(plans, records),
    now,
    staleAfterSeconds: threshold,
  });
  const since = option(args, 'since');
  const until = option(args, 'until');
  const briefing = buildExecutiveBriefing({
    records,
    plans,
    alerts,
    now,
    staleAfterSeconds: threshold,
    ...(clockTolerance !== undefined ? { clockToleranceSeconds: clockTolerance } : {}),
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(until !== undefined ? { until } : {}),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(briefing, null, 2) + '\n');
    return;
  }
  io.stdout('Briefing executivo local (somente leitura; avaliado em ' + briefing.evaluated_at + '):\n');
  if (briefing.observation === 'sem_observacoes') {
    io.stdout('  Sem observações locais sob o filtro informado (nenhum plano, evento ou alerta local).\n');
  }
  const statusParts = TASK_ENVELOPE_STATUSES.map((status) => status + '=' + briefing.tasks.by_status[status]);
  io.stdout('  Tarefas (fonte task-plans): ' + briefing.tasks.total + ' (' + statusParts.join(', ') + ').\n');
  io.stdout('  Event Ledger (fonte event-ledger): ' + briefing.ledger.total_events + ' evento(s)'
    + (briefing.ledger.last_recorded_at !== null ? '; último registro em ' + briefing.ledger.last_recorded_at : '') + '.\n');
  io.stdout('  Fontes verificadas: ' + briefing.freshness.length + '.\n');
  for (const source of briefing.freshness) {
    io.stdout('    fonte ' + (source.workspace_id ?? 'unscoped') + ':' + source.source_system + ':' + source.connection_id
      + ' status=' + source.status + ' classe=' + source.clock_classification
      + ' desvio=' + source.observed_deviation_seconds + 's produtor=' + source.producer_classification + '.\n');
  }
  io.stdout('  Alertas executivos (fonte operational-alerts): ' + briefing.executive_alerts.total + '.\n');
  for (const alert of briefing.executive_alerts.alerts) {
    const parts = [alert.code, 'workspace=' + (alert.workspace_id ?? 'unscoped')];
    if (alert.task_id !== undefined) parts.push('task=' + alert.task_id);
    if (alert.age_seconds !== undefined) parts.push('age=' + String(alert.age_seconds) + 's');
    if (alert.reason !== undefined) parts.push('reason=' + alert.reason);
    io.stdout('    ' + parts.join(' ') + '\n');
  }
}

// `org-view` (GUB-020 recorte local, ADR-0056, C8-38..C8-42) é somente
// leitura: valida opções fechadas, limiar e o caminho de saída antes de
// projetar, usa a assertiva somente leitura sem criar estado e compõe a
// projeção pura de `buildOrganizationView` (registry ∪ observados →
// projeto local invocado → tarefas/agentes → frescor ADR-0053). O único
// arquivo escrito é o HTML explicitamente pedido com `--output html
// --output-file <caminho dentro do projeto>` — estático, autocontido, sem
// servidor e sem porta; caminho fora do projeto, symlink ou diretório
// pai inexistente recusa fechado antes de qualquer escrita.
function insideProjectRelative(rootReal: string, candidate: string): string | null {
  const rel = relative(rootReal, candidate);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null;
  return rel;
}

async function resolveOrgViewOutputFile(
  project: ProjectConfig, cwd: string, raw: string,
): Promise<{ readonly target: string; readonly displayPath: string }> {
  const refuse = (): never => {
    throw new GubernError('--output-file precisa ser um arquivo dentro do projeto, com diretório pai existente.');
  };
  if (raw.trim() === '') refuse();
  const rootReal = await realpath(project.projectRoot);
  const lexical = isAbsolute(raw) ? resolve(raw) : resolve(cwd, raw);
  const lexicalRel = insideProjectRelative(rootReal, lexical);
  if (lexicalRel === null || lexicalRel === '') refuse();
  let parentReal: string;
  try {
    parentReal = await realpath(dirname(lexical));
  } catch {
    return refuse();
  }
  const parentRel = insideProjectRelative(rootReal, parentReal);
  if (parentRel === null) refuse();
  const target = join(parentReal, basename(lexical));
  const displayPath = relative(rootReal, target);
  if (displayPath === '' || displayPath === '..' || displayPath.startsWith('..' + sep) || isAbsolute(displayPath)) refuse();
  try {
    const info = await lstat(target);
    // C9-08: destino existente precisa ser arquivo regular único — um
    // hardlink (nlink > 1) truncaria, através do mesmo inode, um arquivo
    // fora do projeto apontado pelo outro nome.
    if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) refuse();
  } catch (error) {
    if (error instanceof GubernError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') refuse();
  }
  return { target, displayPath };
}

async function orgViewCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'workspace', 'stale-after', 'clock-tolerance-seconds', 'output', 'output-file'].includes(key))) {
    throw new GubernError('org-view aceita somente --config, --workspace, --stale-after, --clock-tolerance-seconds, --output json|html e --output-file.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('org-view exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json' && output !== 'html') {
    throw new GubernError('org-view aceita somente --output json ou --output html.');
  }
  const outputFile = option(args, 'output-file');
  if (output === 'html' && outputFile === undefined) {
    throw new GubernError('org-view --output html exige --output-file <caminho dentro do projeto>.');
  }
  if (output !== 'html' && outputFile !== undefined) {
    throw new GubernError('--output-file só é aceito com --output html.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para org-view.');
  }
  const clockTolerance = clockToleranceOption(args);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  if (workspaceId !== undefined && !workspaces.some((workspace) => workspace.id === workspaceId)) {
    throw new GubernError('Workspace não consta no registry configurado.');
  }
  const destination = output === 'html'
    ? await resolveOrgViewOutputFile(project, io.cwd, outputFile!)
    : null;
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const agents = (await DurableAgentRoster.open(project.stateDirectory)).all();
  const view = buildOrganizationView({
    records,
    plans,
    agents,
    workspaces: workspaces.map((workspace) => ({
      id: workspace.id, display_name: workspace.display_name, kind: workspace.kind, enabled: workspace.enabled,
    })),
    now: new Date(),
    staleAfterSeconds: threshold,
    ...(clockTolerance !== undefined ? { clockToleranceSeconds: clockTolerance } : {}),
    ...(workspaceId !== undefined ? { workspaceId } : {}),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(view, null, 2) + '\n');
    return;
  }
  if (output === 'html') {
    const html = renderOrganizationViewHtml(view);
    await writeFile(destination!.target, html, { encoding: 'utf8', mode: 0o600 });
    io.stdout('Relatório HTML da Organization View gravado em ' + destination!.displayPath
      + ' (somente leitura; avaliado em ' + view.evaluated_at + ').\n');
    return;
  }
  io.stdout('Organization View local (somente leitura; avaliada em ' + view.evaluated_at + '):\n');
  if (view.observation === 'sem_observacoes') {
    io.stdout('  Sem observações locais sob o filtro informado (nenhum plano, evento ou agente local).\n');
  }
  io.stdout('  Projeto local invocado (fonte invoked-project): ' + view.project.task_total
    + ' tarefa(s), ' + view.project.agent_total + ' agente(s), '
    + view.project.ledger_total_events + ' evento(s) no ledger.\n');
  for (const node of view.workspaces) {
    const projeto = node.projects[0]!;
    io.stdout('  Workspace ' + node.workspace_id + ' (' + node.display_name + ', origem ' + node.origin
      + ', fonte ' + node.source + '): ' + projeto.tasks.total + ' tarefa(s), '
      + projeto.agents.total + ' agente(s), ' + node.ledger.total_events + ' evento(s); frescor fresco='
      + node.freshness_by_status.fresh + ' stale=' + node.freshness_by_status.stale
      + ' future-dated=' + node.freshness_by_status['future-dated'] + '.\n');
  }
  for (const source of view.unscoped_freshness) {
    io.stdout('    fonte sem-workspace ' + source.source_system + ':' + source.connection_id
      + ' status=' + source.status + ' classe=' + source.clock_classification
      + ' desvio=' + source.observed_deviation_seconds + 's produtor=' + source.producer_classification + '.\n');
  }
}

// `status` (GUB-017, Frente 93 — Camada 2 item h) é a visão composta
// somente leitura do estado local: valida opções fechadas e limiar antes
// de ler, usa a assertiva somente leitura sem criar estado e lê cada
// fonte existente uma única vez — registry/workspaces (como `doctor`),
// inspeção de recuperação (sessões reusadas dela, sem a segunda leitura
// de `alerts`), planos, ledger verificado e sessões — compondo os mesmos
// avaliadores puros de `ledger gaps`, `ledger freshness`, `alerts` e
// `runtime cost`. Nenhuma fonte de verdade nova, nenhum evento, transição
// ou lock criado/alterado/removido; achados são exit 0 e somente opção ou
// fonte inválida falham fechado, sem stdout parcial (tudo é computado
// antes de imprimir). Projeto sem estado relata zeros honestos com
// `state_present: false`. O custo sai rotulado `unverified` pelo relatório
// de origem, nunca como billing oficial.
async function statusCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'stale-after', 'output'].includes(key))) {
    throw new GubernError('status aceita somente --config, --stale-after e --output json.');
  }
  const staleAfter = option(args, 'stale-after');
  if (staleAfter === undefined) {
    throw new GubernError('status exige --stale-after <segundos>.');
  }
  const threshold = parseNumber(staleAfter, Number.NaN, 'stale-after');
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 31_536_000) {
    throw new GubernError('--stale-after precisa ser um inteiro entre 1 e 31536000 segundos.');
  }
  const output = jsonOutputOption(args, 'status');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const statuses: Array<{ id: string; status: string }> = [];
  for (const workspace of workspaces.filter((item) => item.enabled)) {
    statuses.push({ id: workspace.id, status: await workspaceStatus(workspace, io.env) });
  }
  const inspection = await loadRecoveryDiagnosis(project.stateDirectory);
  const recovery: RecoveryInspection = inspection ?? { runtime: [], runner: [], gates: [], reviews: [], locks: [] };
  const plans = await listTaskPlans(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const sessions = inspection?.runtime ?? await listRuntimeSessionRecords(project.stateDirectory);
  validateRuntimeAttemptChains(sessions);
  const now = new Date();
  const gaps = evaluateAuditGaps({ plans, records, sessions });
  const sources = summarizeSourceFreshness(records, now, threshold);
  const alerts = evaluateOperationalAlerts({
    recovery,
    gaps,
    sources,
    delegationBlocked: findBlockedDelegationChildrenFromRecords(plans, records),
    now,
    staleAfterSeconds: threshold,
  });
  const cost = buildRuntimeCostReport(sessions);
  const pending = pendingRecoveryEntries(recovery);
  const pendingCounts = {
    runtime: pending.filter((entry) => entry.kind === 'runtime').length,
    runner: pending.filter((entry) => entry.kind === 'runner').length,
    gates: pending.filter((entry) => entry.kind === 'gate').length,
    reviews: pending.filter((entry) => entry.kind === 'review').length,
  };
  const tasksByStatus: Record<string, number> = {};
  for (const status of TASK_ENVELOPE_STATUSES) tasksByStatus[status] = 0;
  for (const plan of plans) tasksByStatus[plan.status] = (tasksByStatus[plan.status] ?? 0) + 1;
  if (output === 'json') {
    io.stdout(JSON.stringify({
      node_version: process.versions.node,
      configuration_valid: true,
      registry_workspaces: workspaces.length,
      workspaces: statuses,
      tasks: { total: plans.length, by_status: tasksByStatus },
      recovery: {
        state_present: inspection !== undefined,
        pending_counts: pendingCounts,
        pending_total: pending.length,
        locks_total: recovery.locks.length,
      },
      ledger: {
        events_checked: records.length,
        head_hash: records.at(-1)?.record_hash ?? null,
        summary: summarizeEventRecords(records),
      },
      gaps,
      freshness: { stale_after_seconds: threshold, sources },
      alerts,
      cost,
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Status local (somente leitura):\n');
  io.stdout('Node.js: ' + process.versions.node + ' | Configuração: válida | Registry: '
    + workspaces.length + ' workspace(s)\n');
  for (const entry of statuses) {
    io.stdout((entry.status === 'ready' ? 'OK ' : 'WARN ') + entry.id + ': ' + entry.status + '\n');
  }
  if (statuses.length === 0) io.stdout('Workspaces habilitados: nenhum.\n');
  io.stdout('Tarefas: ' + plans.length + ' ('
    + TASK_ENVELOPE_STATUSES.map((status) => status + ' ' + String(tasksByStatus[status])).join(', ') + ')\n');
  io.stdout('Recuperação: pendentes runtime ' + pendingCounts.runtime
    + ', runner ' + pendingCounts.runner + ', gates ' + pendingCounts.gates
    + ', revisões ' + pendingCounts.reviews + ' (total ' + pending.length
    + '); locks ' + recovery.locks.length
    + '; estado local ' + (inspection !== undefined ? 'presente' : 'ausente') + '.\n');
  const staleSources = sources.filter((source) => source.status !== 'fresh').length;
  io.stdout('Ledger: ' + records.length + ' evento(s) verificado(s); hash atual: '
    + (records.at(-1)?.record_hash ?? 'ledger vazio')
    + '; lacunas de auditoria: ' + gaps.total_gaps + '.\n');
  io.stdout('Alertas (limiar de stale: ' + threshold + 's): ' + alerts.total_alerts
    + ' alerta(s); fontes: ' + sources.length + ' (' + staleSources + ' não frescas).\n');
  io.stdout('Custo reportado pelo worker: ' + cost.sessions_in_scope
    + ' sessão(ões) no escopo de ' + cost.sessions_checked
    + ' verificada(s); complete: ' + String(cost.complete)
    + ' (cost_verification: unverified; official_billing: false).\n');
  io.stdout('Status somente leitura: nenhum arquivo, evento, transição ou lock foi criado, alterado ou removido.\n');
}

// `coherence` (GUB-004/GUB-015/GUB-017, Frente 102 — C3-5) é somente leitura:
// valida as opções fechadas e a forma do workspace antes de carregar o
// projeto, verifica o workspace contra o registry, lê e valida integralmente
// planos, vínculos/decisões do Context Bridge, reservas/baixas/consumos/
// estornos e a cadeia do Event Ledger e só então compõe o diagnóstico. É um
// diagnóstico do operador local sobre o próprio estado (somente IDs e
// workspaces, sem payload, objetivo, título ou comentário), como `status` e
// `ledger gaps`: nenhum evento é gravado, nenhum estado é criado e nada é
// reparado automaticamente. Achados são exit 0; opção inválida ou fonte
// corrompida falham fechado com stdout vazio.
async function coherenceCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 0
    || [...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
    throw new GubernError('coherence aceita somente --config, --workspace e --output json.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para coherence.');
  }
  const output = jsonOutputOption(args, 'coherence');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  // C4-5: os ids do registry alimentam a checagem rotina→workspace; registry
  // ausente só desliga essa checagem (com --workspace, a recusa abaixo segue).
  let knownWorkspaceIds: readonly string[] | undefined;
  try {
    knownWorkspaceIds = (await loadWorkspaces(project)).map((workspace) => workspace.id);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || workspaceId !== undefined) throw error;
  }
  if (workspaceId !== undefined && knownWorkspaceIds !== undefined
    && !knownWorkspaceIds.some((id) => id === workspaceId)) {
    throw new GubernError('Workspace não consta no registry configurado.');
  }
  let statePresent = true;
  try { await lstat(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    statePresent = false;
  }
  const plans = await listTaskPlans(project.stateDirectory);
  const requests = await listContextBridgeWorkRequests(project.stateDirectory);
  const reviews = await listContextBridgeWorkRequestReviews(project.stateDirectory);
  const planLinks = await listContextBridgeWorkRequestPlans(project.stateDirectory);
  const reservations = await listRouteBudgetReservations(project.stateDirectory);
  const releases = await listRouteBudgetReleases(project.stateDirectory);
  const consumptions = await listRouteBudgetConsumptions(project.stateDirectory);
  const refunds = await listRouteBudgetRefunds(project.stateDirectory);
  const records = await readEventLedger(project.stateDirectory);
  const report = evaluateCrossCoherence({
    plans,
    requests,
    reviews,
    planLinks,
    reservations,
    releases,
    consumptions,
    refunds,
    records,
    evaluatedAt: new Date().toISOString(),
    statePresent,
    ...(workspaceId !== undefined ? { workspaceId } : {}),
    ...(knownWorkspaceIds !== undefined ? { knownWorkspaceIds } : {}),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(report, null, 2) + '\n');
    return;
  }
  io.stdout('Coerência cruzada local (somente leitura): ' + report.total_findings + ' achado(s)'
    + ' (planos ' + report.plans_checked
    + '; pedidos ' + report.context_bridge.requests_checked
    + ', decisões ' + report.context_bridge.reviews_checked
    + ', vínculos ' + report.context_bridge.plan_links_checked
    + '; reservas ' + report.route_budget.reservations_checked
    + ', baixas ' + report.route_budget.releases_checked
    + ', consumos ' + report.route_budget.consumptions_checked
    + ', estornos ' + report.route_budget.refunds_checked
    + '; eventos ' + report.ledger.events_checked
    + '; agentes ' + report.agent_surface.agents_checked
    + ', atribuições ' + report.agent_surface.assignments_checked
    + ', delegações ' + report.agent_surface.delegations_checked
    + ', propostas ' + report.agent_surface.delegation_proposals_checked
    + ', rotinas ' + report.agent_surface.routines_checked
    + ', memórias ' + report.agent_surface.memory_writes_checked
    + ', conversas do CEO ' + report.agent_surface.ceo_conversations_checked
    + '; estado local ' + (report.state_present ? 'presente' : 'ausente') + ').\n');
  for (const finding of report.findings) {
    const parts: string[] = [finding.code];
    if (finding.workspace_id !== undefined) parts.push('workspace=' + finding.workspace_id);
    if (finding.producer_workspace_id !== undefined) parts.push('producer=' + finding.producer_workspace_id);
    if (finding.task_id !== undefined) parts.push('task=' + finding.task_id);
    if (finding.request_id !== undefined) parts.push('request=' + finding.request_id);
    if (finding.reservation_id !== undefined) parts.push('reservation=' + finding.reservation_id);
    if (finding.record_type !== undefined) parts.push('record=' + finding.record_type);
    if (finding.event_type !== undefined) parts.push('event=' + finding.event_type);
    parts.push('sources=' + finding.sources.join(','));
    io.stdout('  ' + parts.join(' ') + '\n');
  }
  io.stdout('Diagnóstico somente leitura: nenhum arquivo, evento ou estado foi criado, alterado ou reparado.\n');
}

const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function loadTaskPlan(project: ProjectConfig, taskId: string): Promise<{ task_id: string; workspace_id: string }> {
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido. Informe o identificador retornado por gubern plan.');
  const filePath = join(project.stateDirectory, 'plans', taskId + '.json');
  let info;
  try { info = await lstat(filePath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new GubernError('Plano não encontrado: ' + taskId + '.');
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024 || (info.mode & 0o077) !== 0) {
    throw new GubernError('Arquivo do plano inválido ou com permissões amplas.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(await readFile(filePath, 'utf8')); }
  catch { throw new GubernError('Não foi possível ler o plano selecionado.'); }
  if (!isRecord(parsed) || parsed.task_id !== taskId || typeof parsed.workspace_id !== 'string'
    || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(parsed.workspace_id)) {
    throw new GubernError('Plano não contém identidade de workspace válida.');
  }
  return { task_id: taskId, workspace_id: parsed.workspace_id };
}

// Frente 95 (GUB-017): leitura de sessão para os escritores de runtime
// antes de preparar o estado. Estado ausente (`realpath` ENOENT) vira o
// mesmo diagnóstico de sessão não encontrada, sem criar `.gubern/`;
// formato inválido e demais erros propagam como antes.
async function readRuntimeSessionRecordOrMissing(
  stateDirectory: string,
  sessionId: string,
): Promise<Awaited<ReturnType<typeof readRuntimeSessionRecord>>> {
  try {
    return await readRuntimeSessionRecord(stateDirectory, sessionId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new GubernError('Runtime Session não encontrada: ' + sessionId + '.');
    }
    throw error;
  }
}

async function resolveTaskWorkspace(project: ProjectConfig, workspaceId: string, io: CliIO): Promise<{ workspace: Workspace; rootPath: string }> {
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  return { workspace, rootPath: await resolveWorkspace(workspace, io.env) };
}

async function runnerCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `runner runs` é somente leitura (fatia local do GUB-017, estendendo os
  // filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. As demais operações mantêm a preparação de
  // estado existente abaixo.
  if (operation === 'runs' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, ['running', 'completed', 'failed', 'timed_out', 'output_limit', 'cancelled', 'spawn_error'], 'runner runs', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listRunnerRunRecords(project.stateDirectory);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        runs: records.map((record) => ({
          run_id: record.run_id, task_id: record.task_id, workspace_id: record.workspace_id,
          profile_id: record.profile_id, status: record.status, started_at: record.started_at,
        })),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhuma execução runner corresponde ao filtro.\n'
        : 'Nenhuma execução runner registrada.\n');
      return;
    }
    io.stdout('RUN                                  TASK                              WORKSPACE       PROFILE          STATUS       STARTED\n');
    for (const record of records) io.stdout(record.run_id.padEnd(37) + record.task_id.padEnd(34)
      + record.workspace_id.padEnd(16) + record.profile_id.padEnd(17) + record.status.padEnd(13) + record.started_at + '\n');
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' execuções correspondentes.\n');
    return;
  }

  // `runner profiles` é somente leitura (fatia local do GUB-017): valida as
  // opções antes de ler, usa a assertiva somente leitura sem criar estado e
  // não despacha nem transiciona. Perfis runner não têm `workspace_id`,
  // portanto não há filtro `--workspace` nesta fatia. `run` mantém a
  // preparação de estado existente abaixo.
  if (operation === 'profiles' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('runner profiles aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'runner profiles');
    await assertStateInsideProjectReadOnly(project);
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    if (output === 'json') {
      io.stdout(JSON.stringify({
        profiles: profiles.map((profile) => ({
          id: profile.id, executable: profile.executable, timeout_seconds: profile.timeout_seconds,
          cpu_seconds: profile.cpu_seconds, memory_mb: profile.memory_mb,
          process_limit: profile.process_limit, file_size_mb: profile.file_size_mb,
          max_output_bytes: profile.max_output_bytes,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (profiles.length === 0) {
      io.stdout('Nenhum perfil autorizado. Edite .gubern/runner-profiles.yaml com permissões 0600.\n');
      return;
    }
    io.stdout('PROFILE          EXECUTABLE                 TIMEOUT  CPU  RAM(MB)  PIDS+ FILE(MB)  OUTPUT(B)\n');
    for (const profile of profiles) {
      io.stdout(profile.id.padEnd(16) + ' ' + profile.executable.padEnd(26) + ' '
        + String(profile.timeout_seconds).padEnd(8) + ' ' + String(profile.cpu_seconds).padEnd(4) + ' '
        + String(profile.memory_mb).padEnd(8) + ' ' + String(profile.process_limit).padEnd(5) + ' '
        + String(profile.file_size_mb).padEnd(9) + ' ' + profile.max_output_bytes + '\n');
    }
    return;
  }

  // `runner doctor` é somente leitura (fatia local do GUB-017): o probe não
  // depende do estado local, portanto valida as opções antes de sondar, usa
  // a assertiva somente leitura sem criar estado e não escreve registro nem
  // ledger. `run` mantém a preparação de estado existente abaixo.
  if (operation === 'doctor' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('runner doctor aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'runner doctor');
    await assertStateInsideProjectReadOnly(project);
    const probe = await probeSandboxTools();
    if (!probe.available) throw new GubernError(probe.detail);
    if (output === 'json') {
      io.stdout(JSON.stringify({ available: probe.available, detail: probe.detail, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Sandbox Linux disponível: ' + probe.detail + '\n');
    io.stdout('Rede isolada, sistema base somente leitura, worktree gravável e limites de processo ativos.\n');
    return;
  }

  if (operation === 'run' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile'].includes(key)) throw new GubernError('A opção --' + key + ' não é permitida em runner run.');
    }
    const taskId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de executar um perfil runner.');
    const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
    if (!scheduled?.eligible) {
      throw new GubernError('Tarefa bloqueada por dependências: ' + (scheduled?.blocked_by.join(', ') ?? 'não elegível') + '.');
    }

    // Frente 95 (GUB-017): estado só é preparado após validar a tarefa.
    await ensureStateInsideProject(project);
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) throw new GubernError('Perfil runner não autorizado: ' + profileId + '. Consulte gubern runner profiles.');

    const stateRoot = await realpath(project.stateDirectory);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado. Execute gubern worktree create ' + taskId + '.');
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; execução bloqueada.');
    }
    const worktreeReal = await realpath(expectedPath);
    const worktreeRelative = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || worktreeRelative === '..'
      || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
      throw new GubernError('Worktree resolve para fora do estado local; execução bloqueada.');
    }

    const probe = await probeSandboxTools();
    if (!probe.available || !probe.tools) throw new GubernError(probe.detail);
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const runId = createRunnerRunId();
      const startedAt = new Date().toISOString();
      const commandSha256 = runnerCommandFingerprint(profile);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.runner.started',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'runner:start:' + runId,
        payload: {
          run_id: runId,
          profile_id: profile.id,
          command_sha256: commandSha256,
          timeout_seconds: profile.timeout_seconds,
          memory_mb: profile.memory_mb,
          process_limit: profile.process_limit,
          output_limit_bytes: profile.max_output_bytes,
        },
      });
      const initialRecord: RunnerRunRecord = {
        schema_version: 1,
        run_id: runId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        profile_id: profile.id,
        command_sha256: commandSha256,
        status: 'running',
        started_at: startedAt,
      };
      const runPath = await saveRunnerRunRecord(project.stateDirectory, initialRecord);
      const result = await runSandboxedCommand(worktreeReal, profile, probe.tools);
      const finishedAt = new Date().toISOString();
      const finalRecord: RunnerRunRecord = {
        ...initialRecord,
        status: result.status,
        finished_at: finishedAt,
        duration_ms: result.duration_ms,
        exit_code: result.exit_code,
        signal: result.signal,
        stdout_bytes: result.stdout_bytes,
        stderr_bytes: result.stderr_bytes,
      };
      try { await saveRunnerRunRecord(project.stateDirectory, finalRecord); }
      catch (error) {
        io.stderr('Aviso: resultado executado, mas o registro final não foi atualizado: '
          + publicErrorMessage(error) + '\n');
      }
      try {
        await appendLedgerEvent(project.stateDirectory, {
          event_type: result.status === 'completed' ? 'task.runner.completed' : 'task.runner.failed',
          workspace_id: plan.workspace_id,
          correlation_id: taskId,
          idempotency_key: 'runner:finish:' + runId,
          payload: {
            run_id: runId,
            profile_id: profile.id,
            run_status: result.status,
            duration_ms: result.duration_ms,
            exit_code: result.exit_code,
            signal: result.signal,
            stdout_bytes: result.stdout_bytes,
            stderr_bytes: result.stderr_bytes,
          },
        });
      } catch (error) {
        io.stderr('Aviso: resultado executado, mas o evento final não foi registrado: '
          + publicErrorMessage(error) + '\n');
      }

      io.stdout('Runner ' + result.status + ' | tarefa ' + taskId + ' | perfil ' + profile.id + '\n');
      io.stdout('Run ID: ' + runId + ' | duração: ' + result.duration_ms + ' ms | exit code: '
        + (result.exit_code === null ? 'null' : result.exit_code) + '\n');
      io.stdout('Registro: ' + relative(project.projectRoot, runPath).split(sep).join('/') + '\n');
      io.stdout('A tarefa permanece queued; o resultado do perfil não conclui a tarefa nem faz dispatch de agente.\n');
      if (result.stdout) io.stdout(result.stdout);
      if (result.stderr) io.stderr(result.stderr);
      if (result.status !== 'completed') throw new GubernError('Execução runner terminou com estado ' + result.status + '.');
    } finally {
      await releaseLock().catch((error) => {
        io.stderr('Aviso: lock runner não removido automaticamente: '
          + publicErrorMessage(error) + '\n');
      });
    }
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern runner doctor, profiles, runs ou run <task-id> --profile <id>.');
}

async function gateCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `gate list` é somente leitura (fatia local do GUB-009): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `filterQualityGates` sobre os gates já validados
  // por `loadQualityGates`. `check`/`checks` mantêm a preparação de estado
  // existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('gate list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'gate list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para gate list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allGates = await loadQualityGates(project.stateDirectory);
    const gates = filterQualityGates(allGates, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        gates: gates.map((gate) => ({
          id: gate.id, workspace_id: gate.workspace_id, profile_id: gate.profile_id, required: gate.required,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (gates.length === 0) {
      io.stdout(workspaceId !== undefined && allGates.length > 0
        ? 'Nenhum gate corresponde ao filtro.\n'
        : 'Nenhum gate configurado. Edite .gubern/gates.yaml e referencie perfis de .gubern/runner-profiles.yaml.\n');
      return;
    }
    io.stdout('GATE                 WORKSPACE       PROFILE          REQUIRED\n');
    for (const gate of gates) {
      io.stdout(gate.id.padEnd(21) + ' ' + gate.workspace_id.padEnd(15) + ' '
        + gate.profile_id.padEnd(20) + (gate.required ? 'yes' : 'no') + '\n');
    }
    return;
  }

  // `gate checks` é somente leitura (fatia local do GUB-017, estendendo os
  // filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. `check` mantém a preparação de estado
  // existente abaixo.
  if (operation === 'checks' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, ['running', 'passed', 'failed'], 'gate checks', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listGateCheckRecords(project.stateDirectory);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        checks: records.map((record) => ({
          check_id: record.check_id, task_id: record.task_id, workspace_id: record.workspace_id,
          status: record.status, started_at: record.started_at,
        })),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhum gate check corresponde ao filtro.\n'
        : 'Nenhum gate check registrado.\n');
      return;
    }
    io.stdout('CHECK                                TASK                              WORKSPACE       STATUS   STARTED\n');
    for (const record of records) io.stdout(record.check_id.padEnd(37) + record.task_id.padEnd(34)
      + record.workspace_id.padEnd(16) + record.status.padEnd(9) + record.started_at + '\n');
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' checks correspondentes.\n');
    io.stdout('Checks em running podem ter sido interrompidos; nenhuma recuperação automática é executada.\n');
    return;
  }

  if (operation !== 'check' || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern gate list ou gate check <task-id>.');
  }
  if (args.options.size > (args.options.has('config') ? 1 : 0)) throw new GubernError('gate check aceita somente --config.');

  if (operation === 'check' && args.positionals.length === 2) {
    const taskId = args.positionals[1]!;
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de executar gates.');
    const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
    if (!scheduled?.eligible) {
      throw new GubernError('Tarefa bloqueada por dependências: ' + (scheduled?.blocked_by.join(', ') ?? 'não elegível') + '.');
    }
    // Frente 95 (GUB-017): estado só é preparado após validar a tarefa;
    // o catálogo de gates é lido em seguida, como antes.
    await ensureStateInsideProject(project);
    const gates = await loadQualityGates(project.stateDirectory);
    const workspaceGates = gates.filter((gate) => gate.workspace_id === plan.workspace_id);
    if (workspaceGates.length === 0) throw new GubernError('Nenhum gate configurado para o workspace ' + plan.workspace_id + '.');
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    const profileIds = new Set(profiles.map((profile) => profile.id));
    for (const gate of workspaceGates) {
      if (!profileIds.has(gate.profile_id)) {
        throw new GubernError('Gate ' + gate.id + ' referencia perfil runner não autorizado: ' + gate.profile_id + '.');
      }
    }

    const stateRoot = await realpath(project.stateDirectory);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado. Execute gubern worktree create ' + taskId + '.');
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; gates bloqueados.');
    }
    const worktreeReal = await realpath(expectedPath);
    const worktreeRelative = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || worktreeRelative === '..'
      || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
      throw new GubernError('Worktree resolve para fora do estado local; gates bloqueados.');
    }

    const probe = await probeSandboxTools();
    if (!probe.available || !probe.tools) throw new GubernError(probe.detail);
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const checkId = createGateCheckId();
      const startedAt = new Date().toISOString();
      let record: GateCheckRecord = {
        schema_version: 1,
        check_id: checkId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        status: 'running',
        started_at: startedAt,
        gates: [],
      };
      const recordPath = await saveGateCheckRecord(project.stateDirectory, record);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.gates.started',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'gates:start:' + checkId,
        payload: { check_id: checkId, gate_count: workspaceGates.length },
      });
      io.stdout('Quality gates | tarefa ' + taskId + ' | check ' + checkId + '\n');
      for (const gate of workspaceGates) {
        const profile = profiles.find((item) => item.id === gate.profile_id)!;
        const result = await runSandboxedCommand(worktreeReal, profile, probe.tools);
        const item: GateCheckItem = {
          gate_id: gate.id,
          profile_id: gate.profile_id,
          required: gate.required,
          status: result.status,
          command_sha256: result.command_sha256,
          duration_ms: result.duration_ms,
          exit_code: result.exit_code,
          signal: result.signal,
          stdout_bytes: result.stdout_bytes,
          stderr_bytes: result.stderr_bytes,
        };
        record = { ...record, gates: [...record.gates, item] };
        await saveGateCheckRecord(project.stateDirectory, record);
        io.stdout('Gate ' + gate.id + ': ' + result.status + ' | perfil ' + gate.profile_id
          + ' | ' + result.duration_ms + ' ms | exit ' + (result.exit_code === null ? 'null' : result.exit_code) + '\n');
        if (result.stdout) io.stdout(result.stdout);
        if (result.stderr) io.stderr(result.stderr);
      }
      const failedRequired = record.gates.filter((item) => item.required && item.status !== 'completed').length;
      const status = failedRequired === 0 ? 'passed' : 'failed';
      record = { ...record, status, finished_at: new Date().toISOString() };
      await saveGateCheckRecord(project.stateDirectory, record);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: status === 'passed' ? 'task.gates.passed' : 'task.gates.failed',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'gates:finish:' + checkId,
        payload: {
          check_id: checkId,
          gate_count: record.gates.length,
          failed_required_count: failedRequired,
          gate_ids: record.gates.map((item) => item.gate_id),
          run_statuses: record.gates.map((item) => item.status),
        },
      });
      io.stdout('Resultado: ' + status + ' | evidência: ' + relative(project.projectRoot, recordPath).split(sep).join('/') + '\n');
      io.stdout('O resultado dos gates não altera o estado da tarefa nem integra branches.\n');
      if (status === 'failed') throw new GubernError('Um ou mais gates obrigatórios falharam.');
    } finally {
      await releaseLock().catch((error) => io.stderr('Aviso: lock runner não removido automaticamente: '
        + (error instanceof Error ? error.message : String(error)) + '\n'));
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern gate list ou gate check <task-id>.');
}

async function reportCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `report show` é somente leitura (fatia local do GUB-017): valida opção e
  // Report ID antes de ler, usa a assertiva somente leitura sem criar estado
  // e falha fechado (sem artefato) quando estado/relatório não existem. A
  // criação (`report <task-id>`) mantém a preparação de estado existente.
  if (operation === 'show' && args.positionals.length === 2) {
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('report show aceita somente --config.');
    }
    const reportId = args.positionals[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId)) {
      throw new GubernError('Report ID inválido.');
    }
    await assertStateInsideProjectReadOnly(project);
    // Frente 80 (GUB-010/GUB-017): como `review show` (Frente 79), `plan
    // show` (Frente 77) e `runtime status` (Frente 78), validar a listagem
    // inteira antes de emitir o registro endereçado — relatório saudável
    // não pode ser emitido destacado de um conjunto
    // corrompido/trocado. Relatório ausente com listagem válida segue
    // não-encontrado abaixo.
    await listExecutionReports(project.stateDirectory);
    let record;
    try {
      record = await readExecutionReport(join(project.stateDirectory, 'reports', reportId + '.json'), project.stateDirectory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GubernError('Relatório não encontrado: ' + reportId + '.');
      }
      throw error;
    }
    io.stdout(JSON.stringify(record, null, 2) + '\n');
    return;
  }
  if (operation && args.positionals.length === 1) {
    if (args.options.size > (args.options.has('config') ? 1 : 0)) throw new GubernError('report aceita somente --config.');
    const taskId = operation;
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    // Frente 95 (GUB-017): estado só é preparado após validar a tarefa.
    await ensureStateInsideProject(project);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado para a tarefa ' + taskId + '.');
    const stateRoot = await realpath(project.stateDirectory);
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; relatório bloqueado.');
    }
    const worktreeReal = await realpath(expectedPath);
    const worktreeRelative = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || worktreeRelative === '..'
      || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
      throw new GubernError('Worktree resolve para fora do estado local; relatório bloqueado.');
    }
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const report = await collectExecutionReport({
        task_id: taskId,
        workspace_id: plan.workspace_id,
        worktree_path: worktreeReal,
        branch: managed.branch,
        base_commit: managed.base_commit,
      });
      const reportPath = await saveExecutionReport(project.stateDirectory, report);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.report.created',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-report:' + report.report_id,
        payload: {
          report_id: report.report_id,
          report_sha256: executionReportFingerprint(report),
          changed_file_count: report.changed_file_count,
          total_bytes: report.total_bytes,
        },
      });
      io.stdout('Relatório criado: ' + report.report_id + '\n');
      io.stdout('Arquivos alterados: ' + report.changed_file_count + ' | bytes inventariados: ' + report.total_bytes + '\n');
      io.stdout('Evidência: ' + relative(project.projectRoot, reportPath).split(sep).join('/') + '\n');
      io.stdout('O relatório contém caminhos, tamanhos e hashes; conteúdo dos arquivos não foi copiado.\n');
    } finally {
      await releaseLock().catch((error) => io.stderr('Aviso: lock runner não removido automaticamente: '
        + (error instanceof Error ? error.message : String(error)) + '\n'));
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern report <task-id> ou report show <report-id>.');
}

async function taskRuntimeRecords(stateDirectory: string, taskId: string) {
  const directory = join(stateDirectory, 'runtime-sessions');
  let info;
  try { info = await lstat(directory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) {
    throw new GubernError('Diretório de sessões runtime inválido ou com permissões amplas.');
  }
  const names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
  if (names.length > 10_000) throw new GubernError('Registry local de sessões excede o limite de leitura.');
  const records = [];
  for (const name of names) {
    const sessionId = name.slice(0, -'.json'.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      throw new GubernError('Nome inválido no registry local de Runtime Sessions.');
    }
    const record = await readRuntimeSessionRecord(stateDirectory, sessionId);
    if (record.task_id === taskId) records.push(record);
  }
  return records;
}

async function reviewCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `review list` é somente leitura (fatia local do GUB-010): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `filterReviewerProfiles` sobre os reviewers já
  // validados por `loadReviewerProfiles`. `run` mantém a preparação
  // de estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('review list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'review list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para review list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allReviewers = await loadReviewerProfiles(project.stateDirectory);
    const reviewers = filterReviewerProfiles(allReviewers, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        reviewers: reviewers.map((reviewer) => ({
          id: reviewer.id, workspace_id: reviewer.workspace_id, profile_id: reviewer.profile_id,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (reviewers.length === 0) {
      io.stdout(workspaceId !== undefined && allReviewers.length > 0
        ? 'Nenhum reviewer corresponde ao filtro.\n'
        : 'Nenhum reviewer configurado. Edite .gubern/reviewers.yaml com permissões 0600.\n');
      return;
    }
    io.stdout('REVIEWER                     WORKSPACE       PROFILE\n');
    for (const reviewer of reviewers) {
      io.stdout(reviewer.id.padEnd(29) + ' ' + reviewer.workspace_id.padEnd(15) + ' ' + reviewer.profile_id + '\n');
    }
    return;
  }

  // `review history` é somente leitura (fatia local do GUB-017, estendendo
  // os filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. `run` mantém a preparação de estado
  // existente abaixo.
  if (operation === 'history' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, ['running', 'completed', 'failed', 'protocol_error'], 'review history', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listReviewRecords(project.stateDirectory);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        reviews: records.map((record) => ({
          review_id: record.review_id, task_id: record.task_id, workspace_id: record.workspace_id,
          reviewer_id: record.reviewer_id, status: record.status, started_at: record.started_at,
        })),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhuma revisão corresponde ao filtro.\n'
        : 'Nenhuma revisão registrada.\n');
      return;
    }
    io.stdout('REVIEW                               TASK                              WORKSPACE       REVIEWER         STATUS       STARTED\n');
    for (const record of records) io.stdout(record.review_id.padEnd(37) + record.task_id.padEnd(34)
      + record.workspace_id.padEnd(16) + record.reviewer_id.padEnd(17) + record.status.padEnd(13) + record.started_at + '\n');
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' revisões correspondentes.\n');
    io.stdout('Revisões em running podem ter sido interrompidas; nenhuma recuperação automática é executada.\n');
    return;
  }

  // `review show` é somente leitura (fatia local do GUB-017): valida opção e
  // Review ID antes de ler, usa a assertiva somente leitura sem criar estado
  // e falha fechado (sem artefato) quando estado/revisão não existem. `run`
  // mantém a preparação de estado existente.
  if (operation === 'show' && args.positionals.length === 2) {
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('review show aceita somente --config.');
    }
    const reviewId = args.positionals[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reviewId)) {
      throw new GubernError('Review ID inválido.');
    }
    await assertStateInsideProjectReadOnly(project);
    // Frente 79 (GUB-010/GUB-017): como `plan show` (Frente 77) e
    // `runtime status` (Frente 78), validar a listagem inteira antes de
    // emitir o registro endereçado — revisão saudável não pode ser emitida
    // destacada de um conjunto com registro corrompido/trocado. Revisão
    // ausente com listagem válida segue não-encontrada abaixo.
    await listReviewRecords(project.stateDirectory);
    let record;
    try {
      record = await readReviewRecord(project.stateDirectory, reviewId);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GubernError('Revisão não encontrada: ' + reviewId + '.');
      }
      throw error;
    }
    io.stdout(JSON.stringify(record, null, 2) + '\n');
    return;
  }

  if (operation === 'run' && args.positionals.length === 2) {
    if ([...args.options.keys()].some((key) => !['config', 'reviewer', 'report'].includes(key))) {
      throw new GubernError('review run aceita --config, --reviewer e --report.');
    }
    const taskId = args.positionals[1]!;
    const reviewerId = requireText(option(args, 'reviewer'), '--reviewer');
    const reportId = requireText(option(args, 'report'), '--report');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId)) {
      throw new GubernError('Report ID inválido.');
    }
    const plan = await getTaskPlan(project.stateDirectory, taskId);
    if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de iniciar a revisão.');
    const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
    if (!scheduled?.eligible) throw new GubernError('Tarefa bloqueada por dependências; revisão não iniciada.');
    const reviewers = await loadReviewerProfiles(project.stateDirectory);
    const reviewer = reviewers.find((item) => item.id === reviewerId && item.workspace_id === plan.workspace_id);
    if (!reviewer) throw new GubernError('Reviewer não autorizado para o workspace ' + plan.workspace_id + '.');
    const profiles = await loadRunnerProfiles(project.stateDirectory);
    const profile = profiles.find((item) => item.id === reviewer.profile_id);
    if (!profile) throw new GubernError('Perfil runner do reviewer não autorizado: ' + reviewer.profile_id + '.');
    const report = await readExecutionReport(join(project.stateDirectory, 'reports', reportId + '.json'), project.stateDirectory);
    if (report.report_id !== reportId || report.task_id !== taskId || report.workspace_id !== plan.workspace_id) {
      throw new GubernError('O relatório não corresponde à tarefa/workspace solicitados.');
    }
    // Frente 95 (GUB-017): estado só é preparado após validar tarefa,
    // reviewer, perfil e relatório endereçados.
    await ensureStateInsideProject(project);
    const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
      item.task_id === taskId && item.workspace_id === plan.workspace_id);
    if (!managed) throw new GubernError('Worktree gerenciado não encontrado para a tarefa.');
    const stateRoot = await realpath(project.stateDirectory);
    const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
    const worktreeInfo = await lstat(expectedPath);
    if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
      throw new GubernError('Worktree não corresponde ao caminho gerenciado esperado; revisão bloqueada.');
    }
    const worktreeReal = await realpath(expectedPath);
    const relativeWorktree = relative(stateRoot, worktreeReal);
    if (worktreeReal !== expectedPath || relativeWorktree === '..'
      || relativeWorktree.startsWith('..' + sep) || isAbsolute(relativeWorktree)) {
      throw new GubernError('Worktree resolve para fora do estado local; revisão bloqueada.');
    }
    const probe = await probeSandboxTools();
    if (!probe.available || !probe.tools) throw new GubernError(probe.detail);
    const releaseLock = await acquireRunnerLock(project.stateDirectory, plan.workspace_id, taskId);
    try {
      const currentReport = await collectExecutionReport({
        task_id: taskId, workspace_id: plan.workspace_id, worktree_path: worktreeReal,
        branch: managed.branch, base_commit: managed.base_commit,
      });
      if (executionReportSnapshotFingerprint(currentReport) !== executionReportSnapshotFingerprint(report)) {
        throw new GubernError('Worktree mudou desde o relatório selecionado; gere um novo relatório antes da revisão.');
      }
      const previousRuntimeSessions = await taskRuntimeRecords(project.stateDirectory, taskId);
      const commandHash = runnerCommandFingerprint(profile);
      try { assertIndependentReviewer(reviewer.id, profile.id, commandHash, previousRuntimeSessions); }
      catch (error) { throw new GubernError(error instanceof Error ? error.message : 'Reviewer não independente.'); }
      const reviewId = createReviewId();
      const requestLine = buildReviewRequest({
        protocol: 'gubern.review.v1',
        type: 'review',
        review_id: reviewId,
        reviewer_id: reviewer.id,
        task: {
          task_id: plan.task_id,
          workspace_id: plan.workspace_id,
          objective: String(plan.objective ?? ''),
          constraints: Array.isArray(plan.constraints) ? plan.constraints as string[] : [],
          acceptance_criteria: Array.isArray(plan.acceptance_criteria) ? plan.acceptance_criteria as string[] : [],
          risk_level: String(plan.risk_level ?? ''),
        },
        report: {
          report_id: report.report_id,
          base_commit: report.base_commit,
          head_commit: report.head_commit,
          files: report.files,
        },
        working_directory: '/workspace',
      });
      const startedAt = new Date().toISOString();
      const initialRecord = createInitialReviewRecord({
        review_id: reviewId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        report_id: report.report_id,
        reviewer_id: reviewer.id,
        profile_id: profile.id,
        command_sha256: commandHash,
        started_at: startedAt,
      });
      const recordPath = await saveReviewRecord(project.stateDirectory, initialRecord);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: 'task.review.started',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-review:start:' + reviewId,
        payload: {
          review_id: reviewId,
          report_id: report.report_id,
          reviewer_id: reviewer.id,
          profile_id: profile.id,
        },
      });
      const result = await runSandboxedCommand(worktreeReal, profile, probe.tools, {
        stdin_data: requestLine,
        workspace_access: 'read-only',
      });
      let findings = [] as ReturnType<typeof parseReviewResult>;
      let protocolError = false;
      if (result.status === 'completed' && result.exit_code === 0) {
        try {
          findings = parseReviewResult(result.stdout, {
            review_id: reviewId,
            task_id: taskId,
            reviewer_id: reviewer.id,
            changed_paths: new Set(report.files.map((file) => file.path)),
          });
        } catch {
          protocolError = true;
        }
      }
      const record = createReviewRecord({
        review_id: reviewId,
        task_id: taskId,
        workspace_id: plan.workspace_id,
        report_id: report.report_id,
        reviewer_id: reviewer.id,
        profile_id: profile.id,
        command_sha256: commandHash,
        started_at: startedAt,
        result,
        findings,
        protocol_error: protocolError,
      });
      await saveReviewRecord(project.stateDirectory, record);
      await appendLedgerEvent(project.stateDirectory, {
        event_type: record.status === 'completed' ? 'task.review.completed' : 'task.review.failed',
        workspace_id: plan.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-review:finish:' + reviewId,
        payload: {
          review_id: reviewId,
          report_id: report.report_id,
          reviewer_id: reviewer.id,
          review_status: record.status,
          finding_count: record.findings.length,
          blocking_count: record.findings.filter((finding) => finding.blocking).length,
        },
      });
      io.stdout('Revisão ' + record.status + ' | ID ' + reviewId + ' | findings ' + record.findings.length + '\n');
      io.stdout('Registro: ' + relative(project.projectRoot, recordPath).split(sep).join('/') + '\n');
      io.stdout('O reviewer não pode editar o worktree, aprovar integração ou alterar o estado da tarefa.\n');
      if (record.status !== 'completed') throw new GubernError('Reviewer terminou sem resultado válido: ' + record.status + '.');
    } finally {
      await releaseLock().catch((error) => io.stderr('Aviso: lock runner não removido automaticamente: '
        + (error instanceof Error ? error.message : String(error)) + '\n'));
    }
    return;
  }
  throw new GubernError('Uso inválido. Execute gubern review list, run <task-id> --reviewer <id> --report <id> ou show <review-id>.');
}

async function skillCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `skill list` é somente leitura (fatia local do GUB-011): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `filterSkillEntries` sobre as skills já
  // validadas por `loadSkillRegistry`, preservando a recusa de skill com
  // workspace não configurado. `verify` valida registry/workspace/árvore
  // antes de qualquer escrita: o estado só é preparado por
  // `recordLocalEvent`, depois do digest calculado (Frente 91).
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('skill list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'skill list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para skill list.');
    }
    await assertStateInsideProjectReadOnly(project);
    const workspaceIds = new Set((await loadWorkspaces(project)).map((workspace) => workspace.id));
    if (workspaceId !== undefined && !workspaceIds.has(workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
    const allSkills = await loadSkillRegistry(project.stateDirectory);
    const unknownWorkspace = allSkills.find((skill) => !workspaceIds.has(skill.workspace_id));
    if (unknownWorkspace) throw new GubernError('Skill ' + unknownWorkspace.name + ' referencia workspace não configurado: ' + unknownWorkspace.workspace_id + '.');
    const skills = filterSkillEntries(allSkills, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        skills: skills.map((skill) => ({
          name: skill.name, workspace_id: skill.workspace_id, status: skill.status,
          risk: skill.risk, scripts: skill.scripts ? true : false,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (skills.length === 0) {
      io.stdout(workspaceId !== undefined && allSkills.length > 0
        ? 'Nenhuma skill corresponde ao filtro.\n'
        : 'Nenhuma skill registrada. Configure .gubern/skills.yaml após revisar origem, pin, checksum e licença.\n');
      return;
    }
    io.stdout('SKILL                  WORKSPACE       STATUS      RISK     SCRIPTS\n');
    for (const skill of skills) {
      io.stdout(skill.name.padEnd(23) + ' ' + skill.workspace_id.padEnd(15) + ' '
        + skill.status.padEnd(11) + ' ' + skill.risk.padEnd(8) + (skill.scripts ? 'yes' : 'no') + '\n');
    }
    io.stdout('Listagem exibe metadados; não instala, carrega ou executa skills.\n');
    return;
  }

  // `skill validate` é somente leitura (fatia local do GUB-011): valida
  // aridade e opções antes de ler, usa a assertiva somente leitura sem
  // criar estado e preserva a recusa de skill com workspace não
  // configurado e a saída existente. Em projeto vazio, `loadSkillRegistry`
  // retorna vazio sem estado (precedente de `skill list`) e o registry é
  // validado com 0 entradas; estado existente sem `skills.yaml` continua
  // falhando fechado sem criar artefato. `verify` segue a mesma ordem:
  // nenhuma escrita antes da validação e do digest (Frente 91).
  if (operation === 'validate') {
    if (args.positionals.length !== 1) {
      throw new GubernError('Uso inválido. Execute gubern skill list, skill validate ou skill verify <workspace> <name>.');
    }
    if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
      throw new GubernError('skill validate aceita somente --config e --output json.');
    }
    const output = jsonOutputOption(args, 'skill validate');
    await assertStateInsideProjectReadOnly(project);
    const skills = await loadSkillRegistry(project.stateDirectory);
    const workspaceIds = new Set((await loadWorkspaces(project)).map((workspace) => workspace.id));
    const unknownWorkspace = skills.find((skill) => !workspaceIds.has(skill.workspace_id));
    if (unknownWorkspace) throw new GubernError('Skill ' + unknownWorkspace.name + ' referencia workspace não configurado: ' + unknownWorkspace.workspace_id + '.');
    if (output === 'json') {
      io.stdout(JSON.stringify({ entries: skills.length, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Registry de skills válido: ' + skills.length + ' entrada(s). Nenhuma skill foi instalada ou executada.\n');
    return;
  }

  const verifying = operation === 'verify';
  if ((!['list', 'validate'].includes(operation ?? '') && !verifying)
    || args.positionals.length !== (verifying ? 3 : 1)
    || args.options.size > (args.options.has('config') ? 1 : 0)) {
    throw new GubernError('Uso inválido. Execute gubern skill list, skill validate ou skill verify <workspace> <name>.');
  }
  // Sem preparação de estado aqui (Frente 91): registry ausente, skill não
  // registrada, workspace desabilitado e erros de árvore falham fechados
  // sem criar `.gubern/`. No caminho válido (confere ou diverge), o evento
  // `skill.integrity.checked` prepara o estado via `recordLocalEvent`.
  const skills = await loadSkillRegistry(project.stateDirectory);
  const workspaceIds = new Set((await loadWorkspaces(project)).map((workspace) => workspace.id));
  const unknownWorkspace = skills.find((skill) => !workspaceIds.has(skill.workspace_id));
  if (unknownWorkspace) throw new GubernError('Skill ' + unknownWorkspace.name + ' referencia workspace não configurado: ' + unknownWorkspace.workspace_id + '.');
  if (verifying) {
    const workspaceId = args.positionals[1]!;
    const name = args.positionals[2]!;
    const skill = skills.find((item) => item.workspace_id === workspaceId && item.name === name);
    if (!skill) throw new GubernError('Skill não registrada para o workspace solicitado.');
    const workspaces = await loadWorkspaces(project);
    const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
    if (!workspace) throw new GubernError('Workspace não habilitado para verificação de skills: ' + workspaceId + '.');
    const workspaceRoot = await realpath(await resolveWorkspace(workspace, io.env));
    let directory = workspaceRoot;
    for (const part of ['.agents', 'skills', skill.name]) {
      directory = join(directory, part);
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) {
        throw new GubernError('Caminho da skill deve ser um diretório real, sem symlinks.');
      }
    }
    const digest = await computeSkillDigest(directory);
    const matches = digest.sha256 === skill.sha256;
    await recordLocalEvent(project, {
      event_type: 'skill.integrity.checked',
      workspace_id: workspaceId,
      correlation_id: skill.name,
      payload: {
        skill_name: skill.name,
        declared_sha256: skill.sha256,
        computed_sha256: digest.sha256,
        matches,
        file_count: digest.file_count,
        total_bytes: digest.total_bytes,
      },
    }, io);
    io.stdout('Skill ' + skill.name + ' | SHA-256 ' + (matches ? 'confere' : 'divergente')
      + ' | arquivos ' + digest.file_count + ' | bytes ' + digest.total_bytes + '\n');
    io.stdout('Declarado: ' + skill.sha256 + '\nCalculado: ' + digest.sha256 + '\n');
    if (!matches) throw new GubernError('Conteúdo instalado não corresponde ao checksum declarado.');
    return;
  }
  if (skills.length === 0) {
    io.stdout('Nenhuma skill registrada. Configure .gubern/skills.yaml após revisar origem, pin, checksum e licença.\n');
    return;
  }
  io.stdout('SKILL                  WORKSPACE       STATUS      RISK     SCRIPTS\n');
  for (const skill of skills) {
    io.stdout(skill.name.padEnd(23) + ' ' + skill.workspace_id.padEnd(15) + ' '
      + skill.status.padEnd(11) + ' ' + skill.risk.padEnd(8) + (skill.scripts ? 'yes' : 'no') + '\n');
  }
  io.stdout('Listagem exibe metadados; não instala, carrega ou executa skills.\n');
}

// `connector list|validate` (GUB-017, Frente 93) são leitores do catálogo
// local: conjunto fechado `--config`/`--output` validado antes de ler e
// assertiva somente leitura — antes, o caminho válido chamava
// `ensureStateInsideProject` e criava `.gubern/` em projeto fresco antes
// de o loader falhar por catálogo ausente. `--output json` projeta os
// mesmos valores do texto padrão, sem segunda leitura; o texto permanece
// byte-idêntico nos caminhos íntegros (catálogo presente, vazio ou não).
// `gubern agent` e `gubern routine` (docs/57 §11, docs/58 §9): a lógica vive em
// `cli-governance.ts`; aqui só o projeto, o estado e o registro de workspaces.
async function governanceCommand(
  command: 'agent' | 'routine' | 'memory' | 'vault' | 'ceo' | 'delegation',
  args: ParsedArgs,
  io: CliIO,
  createAdapter: () => RuntimeAdapter = () => new SandboxedNdjsonRuntimeAdapter(),
): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const workspaces = await loadWorkspaces(project);
  const ctx: GovernanceContext = {
    projectRoot: await realpath(project.projectRoot),
    stateDirectory: project.stateDirectory,
    cwd: io.cwd,
    enabledWorkspaces: new Set(workspaces.filter((item) => item.enabled).map((item) => item.id)),
    stdout: io.stdout,
    vaultKeyPath: io.env.GUBERN_VAULT_KEY_FILE,
    env: io.env,
    dispatchDelegationChild: async (taskId: string, profileId: string) => {
      const prepared = await prepareRuntimeStart(project, taskId, profileId);
      const adapter = createAdapter();
      const handle = await adapter.start({
        state_directory: project.stateDirectory,
        worktree_path: prepared.worktreePath,
        profile: prepared.profile,
        task: prepared.runtimeTask,
        plan_revision: prepared.planRevision,
        ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
      });
      if (!handle.replayed) {
        for await (const event of adapter.stream(handle)) {
          if (event.type === 'result') {
            await afterAgentResult({ stateDirectory: project.stateDirectory, prepared }, event.result);
          }
        }
      }
      const record = await adapter.status(handle);
      await auditRuntimeSessionReplay(project.stateDirectory, record);
      return { status: record.status, session_id: handle.session_id };
    },
    ...(io.signal ? { signal: io.signal } : {}),
    ...(io.onListening ? { onListening: io.onListening } : {}),
  };
  // C4-1 (GUB-017): invocação sintaticamente inválida falha antes de criar `.gubern/`;
  // `vault` fica fora desta validação prévia (gate GUB-012, vira frente própria).
  if (command !== 'vault') assertGovernanceInvocation(command, args, ctx.enabledWorkspaces);
  // C4-4/C5-2 (GUB-017): arquivo/entidade e recusas puras ou somente leitura de segunda ordem
  // falham antes de criar `.gubern/`; `vault` fora (gate GUB-012).
  if (command !== 'vault') await assertGovernanceTargetsExist(command, args, ctx);
  const readOnly = ['list', 'show', 'init-key', 'thread'].includes(args.positionals[0] ?? '');
  if (readOnly) await assertStateInsideProjectReadOnly(project);
  else await ensureStateInsideProject(project);
  // `routine serve` roda em primeiro plano: SIGTERM/SIGINT encerram com o servidor fechado.
  const stop = new AbortController();
  const onSignal = (): void => { stop.abort(); };
  if (command === 'routine' && args.positionals[0] === 'serve' && !io.signal) {
    process.once('SIGTERM', onSignal);
    process.once('SIGINT', onSignal);
    Object.assign(ctx, { signal: stop.signal });
  }
  try {
  if (command === 'agent') await agentCommand(args, ctx);
  else if (command === 'vault') await vaultCommand(args, ctx);
  else if (command === 'ceo') await ceoCommand(args, ctx);
  else if (command === 'delegation') await delegationCommand(args, ctx);
  else if (command === 'memory') await memoryCommand(args, ctx);
  else await routineCommand(args, ctx);
  } finally {
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);
  }
}

async function connectorCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];
  if (!['list', 'validate'].includes(operation ?? '') || args.positionals.length !== 1) {
    throw new GubernError('Uso inválido. Execute gubern connector list ou connector validate.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('connector ' + operation + ' aceita somente --config e --output json.');
  }
  const output = jsonOutputOption(args, 'connector ' + operation);
  await assertStateInsideProjectReadOnly(project);
  const connectors = await loadConnectorRegistry(project.stateDirectory);
  const workspaces = await loadWorkspaces(project);
  for (const connector of connectors) {
    const workspace = workspaces.find((item) => item.id === connector.workspace_id && item.enabled);
    if (!workspace) throw new GubernError('Conector ' + connector.id + ' referencia workspace inexistente ou desabilitado.');
    if (workspace.authority_domain !== connector.authority_domain) {
      throw new GubernError('Domínio de autoridade do conector ' + connector.id + ' diverge do workspace configurado.');
    }
  }
  if (operation === 'validate') {
    if (output === 'json') {
      io.stdout(JSON.stringify({ entries: connectors.length, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Catálogo local de conectores válido: ' + connectors.length + ' definição(ões) proposta(s). Nenhuma conexão, autenticação ou grant foi testado.\n');
    return;
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      connectors: connectors.map((connector) => ({
        id: connector.id,
        workspace_id: connector.workspace_id,
        interface: connector.interface,
        authority_domain: connector.authority_domain,
        risk_level: connector.risk_level,
        status: connector.status,
      })),
      read_only: true,
    }, null, 2) + '\n');
    return;
  }
  if (connectors.length === 0) {
    io.stdout('Nenhum conector catalogado. Edite .gubern/connectors.yaml após validar o contrato do sistema de destino.\n');
    return;
  }
  io.stdout('ID                 WORKSPACE       INTERFACE  AUTHORITY          RISK  STATUS\n');
  for (const connector of connectors) {
    io.stdout(connector.id.padEnd(19) + ' ' + connector.workspace_id.padEnd(15) + ' '
      + connector.interface.padEnd(10) + ' ' + connector.authority_domain.padEnd(18) + ' '
      + connector.risk_level.padEnd(5) + ' ' + connector.status + '\n');
  }
  io.stdout('Ações declaradas são metadados; catálogo não concede grants nem indica conexão disponível.\n');
}

// `integration evaluate` é somente leitura (fatias locais do GUB-009/
// GUB-010): combina os registros já persistidos de gate checks, reviews e
// relatórios pelo avaliador puro de `integration-evaluation.ts` e falha
// fechada (exit não-zero) quando há evidência impeditiva ou ausente. Não
// executa gates/review, não transiciona a tarefa, não toca branches e
// nunca autoriza integração; ver docs/47.
async function integrationCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];
  if (operation !== 'evaluate' || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern integration evaluate <task-id>.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('integration evaluate aceita somente --config e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const taskId = args.positionals[1]!;
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  await assertStateInsideProjectReadOnly(project);
  const plan = await getTaskPlan(project.stateDirectory, taskId);
  const evaluation = evaluateIntegrationEvidence({
    plan,
    gateChecks: await listGateCheckRecords(project.stateDirectory),
    reviews: await listReviewRecords(project.stateDirectory),
    reports: await listExecutionReports(project.stateDirectory),
  });
  if (output === 'json') {
    io.stdout(JSON.stringify(evaluation, null, 2) + '\n');
  } else {
    io.stdout('Avaliação de integração | tarefa ' + evaluation.task_id + ' | workspace ' + evaluation.workspace_id
      + ' | risco ' + evaluation.risk_level + ' | estado ' + evaluation.task_status + '\n');
    io.stdout('Veredito: ' + evaluation.verdict + '\n');
    io.stdout('Motivos: ' + (evaluation.reasons.length > 0 ? evaluation.reasons.join(', ') : 'nenhum') + '\n');
    io.stdout(evaluation.gate_check_id === null
      ? 'Gate check: nenhum registrado para a tarefa\n'
      : 'Gate check: ' + evaluation.gate_check_id + ' (' + evaluation.gate_check_status + ', ' + evaluation.gate_check_started_at
      + ') | obrigatórios: ' + evaluation.required_gate_count
      + ' | obrigatórios com falha: ' + (evaluation.failed_required_gate_ids.join(', ') || 'nenhum')
      + ' | opcionais com falha: ' + (evaluation.failed_optional_gate_ids.join(', ') || 'nenhum') + '\n');
    io.stdout(evaluation.review_id === null
      ? 'Review: nenhuma registrada para a tarefa\n'
      : 'Review: ' + evaluation.review_id + ' (' + evaluation.review_status + ', ' + evaluation.review_started_at
      + ') | findings impeditivas: ' + (evaluation.blocking_finding_ids.join(', ') || 'nenhuma') + '\n');
    io.stdout(evaluation.report_id === null
      ? 'Relatório revisado: nenhum vinculado\n'
      : 'Relatório revisado: ' + evaluation.report_id + '\n');
    io.stdout('Vínculo gate↔snapshot do relatório: unavailable (gate checks não registram o relatório/head avaliado; a regra temporal de docs/47 foi aplicada).\n');
    io.stdout('Esta avaliação não autoriza integração, não altera a tarefa nem branches e não substitui gates, revisão ou aprovação exigidos por política.\n');
  }
  if (evaluation.verdict !== 'no_impeding_evidence') {
    throw new GubernError('Avaliação de integração ' + evaluation.verdict + ': ' + evaluation.reasons.join(', ') + '.');
  }
}

// `route resolve` é somente leitura quanto ao estado (GUB-014): resolve um
// perfil lógico contra o catálogo local já validado pelo avaliador puro de
// `route-resolution.ts`, opcionalmente vinculado a um envelope persistido
// para declarar teto de orçamento e risco. Nunca seleciona provider/modelo
// concreto, nunca despacha, nunca persiste reserva e rotula capability,
// habilitação, quota e custo como `unverified`; ver docs/29.
async function routeResolveCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern route resolve <perfil-logico> [--task <task-id>].');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'task')) {
    throw new GubernError('route resolve aceita somente --config, --task e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const profile = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(profile)) throw new GubernError('Perfil lógico inválido.');
  const taskId = option(args, 'task');
  if (taskId !== undefined && !TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  const routes = await loadModelRoutingConfig(project.projectRoot);
  const route = routes.find((candidate) => candidate.profile === profile);
  if (!route) throw new GubernError('Perfil lógico não catalogado: ' + profile + '.');
  let task = null;
  if (taskId !== undefined) {
    await assertStateInsideProjectReadOnly(project);
    task = await getTaskPlan(project.stateDirectory, taskId);
  }
  const resolution = resolveLogicalRoute({ route, task });
  if (output === 'json') {
    io.stdout(JSON.stringify(resolution, null, 2) + '\n');
  } else {
    io.stdout('Resolução de rota | perfil ' + resolution.logical_profile + ' | capability ' + resolution.capability
      + ' | estado ' + resolution.status + '\n');
    io.stdout('Motivos: ' + (resolution.reasons.length > 0 ? resolution.reasons.join(', ') : 'nenhum') + '\n');
    io.stdout('Candidates: ' + resolution.candidate_count
      + (resolution.selected_candidate_ref === null ? '' : ' | selecionado: candidate #1 (ordem do catálogo) | fallbacks: ' + resolution.fallback_candidate_refs.length) + '\n');
    io.stdout('Capability, habilitação do provider e quota: unverified (nenhuma chamada externa foi feita).\n');
    io.stdout(resolution.budget.source === 'absent'
      ? 'Orçamento: ausente (sem --task; nenhum teto foi inferido) | custo: unverified | reserva: none\n'
      : 'Orçamento declarado: ' + resolution.budget.max_estimated_cost + ' ' + resolution.budget.currency
        + ' | tempo máx. ' + resolution.budget.max_runtime_seconds + 's | chamadas máx. ' + (resolution.budget.max_model_calls ?? 'não declarado')
        + ' | custo: unverified | reserva: none\n');
    if (resolution.task_id !== null) {
      io.stdout('Tarefa: ' + resolution.task_id + ' | workspace ' + resolution.workspace_id + ' | risco ' + resolution.risk_level + '\n');
    }
    io.stdout('Candidate refs são exibidas somente em --output json. Nenhum provider/modelo foi selecionado nem contatado, nenhum dispatch ou reserva foi feito e nenhuma referência foi tratada como suporte verificado.\n');
  }
  if (resolution.status !== 'resolved_unverified') {
    throw new GubernError('Resolução de rota ' + resolution.status + ': ' + resolution.reasons.join(', ') + '.');
  }
}

// `route reserve` (GUB-014, Frente 57) é o verbo explícito que persiste a
// reserva local do teto *declarado* de uma tarefa para um perfil lógico já
// resolvido deterministicamente: valida catálogo, envelope e resolução pura
// antes de qualquer escrita, grava um único registro metadata-only privado
// (sem candidate refs, sem provider/modelo concreto) e um evento no ledger.
// Repetir a mesma reserva devolve o registro existente sem duplicar arquivo
// nem evento; divergência para a mesma chave falha fechada. Reservar não
// autoriza dispatch nem baixa por uso; a liberação explícita é o verbo
// separado `route release`. Opcionalmente, `--ttl-seconds` (Frente 99)
// persiste a janela determinística local `expires_at`: reserva expirada
// não aceita consumo nem baixa nova e é apenas classificada como expirada
// pela projeção somente leitura, sem nenhuma escrita automática; ver
// docs/29.
async function routeReserveCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern route reserve <perfil-logico> --task <task-id> [--ttl-seconds <segundos>] [--output json].');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'task' && key !== 'ttl-seconds')) {
    throw new GubernError('route reserve aceita somente --config, --task, --ttl-seconds e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const profile = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(profile)) throw new GubernError('Perfil lógico inválido.');
  const taskId = option(args, 'task');
  if (taskId === undefined) {
    throw new GubernError('route reserve exige --task <task-id>: sem tarefa não há teto declarado e nada se reserva.');
  }
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const ttlText = option(args, 'ttl-seconds');
  let ttlSeconds: number | undefined;
  if (ttlText !== undefined) {
    if (!/^[0-9]+$/.test(ttlText)) {
      throw new GubernError('--ttl-seconds deve ser um número inteiro de segundos entre 1 e ' + ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS + '.');
    }
    ttlSeconds = Number(ttlText);
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS) {
      throw new GubernError('--ttl-seconds deve ser um número inteiro de segundos entre 1 e ' + ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS + '.');
    }
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  const routes = await loadModelRoutingConfig(project.projectRoot);
  const route = routes.find((candidate) => candidate.profile === profile);
  if (!route) throw new GubernError('Perfil lógico não catalogado: ' + profile + '.');
  await assertStateInsideProjectReadOnly(project);
  const task = await getTaskPlan(project.stateDirectory, taskId);
  const resolution = resolveLogicalRoute({ route, task });
  if (resolution.status !== 'resolved_unverified') {
    throw new GubernError('Reserva de orçamento recusada: resolução ' + resolution.status + ': ' + resolution.reasons.join(', ') + '.');
  }
  let record;
  try {
    record = buildRouteBudgetReservation({
      resolution,
      reserved_at: new Date().toISOString(),
      ...(ttlSeconds !== undefined ? { ttl_seconds: ttlSeconds } : {}),
    });
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  await ensureStateInsideProject(project);
  let result;
  try {
    result = await reserveRouteBudget(project.stateDirectory, record);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (result.created) {
    await recordLocalEvent(project, {
      event_type: ROUTE_RESERVATION_EVENT_TYPE,
      workspace_id: result.record.workspace_id,
      correlation_id: result.record.task_id,
      idempotency_key: 'route-reservation:' + result.record.reservation_id,
      payload: {
        logical_profile: result.record.logical_profile,
        capability: result.record.capability,
        risk_level: result.record.risk_level,
        budget_max: result.record.budget.max_estimated_cost,
        budget_currency: result.record.budget.currency,
        timeout_seconds: result.record.budget.max_runtime_seconds,
        max_model_calls: result.record.budget.max_model_calls,
        candidate_count: result.record.candidate_count,
        ...(result.record.expires_at !== undefined
          ? { ttl_seconds: result.record.ttl_seconds, expires_at: result.record.expires_at }
          : {}),
        cost_verification: 'unverified',
        quota_state: 'unverified',
        fingerprint_sha256: result.record.fingerprint_sha256,
      },
    }, io);
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...result.record,
      reservation_created: result.created,
      reservation_replayed: !result.created,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Reserva de orçamento local | perfil ' + result.record.logical_profile
    + ' | capability ' + result.record.capability
    + ' | estado ' + result.record.status
    + (result.created ? ' | criada' : ' | já existente (replay idempotente)') + '\n');
  io.stdout('Tarefa: ' + result.record.task_id + ' | workspace ' + result.record.workspace_id
    + ' | risco ' + result.record.risk_level + ' | registro ' + result.record.reservation_id + '\n');
  io.stdout('Teto declarado: ' + result.record.budget.max_estimated_cost + ' ' + result.record.budget.currency
    + ' | tempo máx. ' + result.record.budget.max_runtime_seconds + 's'
    + ' | chamadas máx. ' + (result.record.budget.max_model_calls ?? 'não declarado')
    + ' | custo: unverified | quota: unverified\n');
  if (result.record.expires_at !== undefined) {
    io.stdout('Expiração local determinística: expira em ' + result.record.expires_at
      + ' | ttl ' + result.record.ttl_seconds + 's | reserva expirada não aceita consumo nem baixa nova e é apenas classificada em route budget, sem escrita automática.\n');
    io.stdout('Teto declarado não é quota oficial, fatura nem garantia de preço. Nenhum candidate/provider/modelo foi persistido ou selecionado, nenhum dispatch foi autorizado e não há baixa por uso; a liberação explícita antes da expiração é o verbo route release.\n');
  } else {
    io.stdout('Teto declarado não é quota oficial, fatura nem garantia de preço. Nenhum candidate/provider/modelo foi persistido ou selecionado, nenhum dispatch foi autorizado e sem TTL informado não há expiração nem baixa por uso; a liberação explícita é o verbo route release.\n');
  }
}

// `route release` (GUB-014, Frente 59) é o verbo explícito e singular que
// libera localmente uma reserva persistida pela Frente 57 quando o trabalho
// não será mais despachado contra aquele teto declarado: a baixa é um
// registro separado vinculado à reserva por id+fingerprint persistidos (sem
// resolução fresca, sem tocar o envelope nem o catálogo), nunca reescreve a
// reserva e nunca autoriza dispatch; ver docs/29.
async function routeReleaseCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern route release <perfil-logico> --task <task-id> [--output json].');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'task')) {
    throw new GubernError('route release aceita somente --config, --task e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const profile = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(profile)) throw new GubernError('Perfil lógico inválido.');
  const taskId = option(args, 'task');
  if (taskId === undefined) {
    throw new GubernError('route release exige --task <task-id>: a baixa é singular por reserva de uma tarefa.');
  }
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const reservationId = routeBudgetReservationId(taskId, profile);
  let stored;
  try {
    stored = (await listRouteBudgetReservations(project.stateDirectory))
      .find((candidate) => candidate.reservation_id === reservationId);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (!stored) {
    throw new GubernError('Reserva de orçamento não encontrada para baixa: tarefa ' + taskId + ', perfil ' + profile + '.');
  }
  let release;
  try {
    release = buildRouteBudgetRelease({ reservation: stored, released_at: new Date().toISOString() });
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  await ensureStateInsideProject(project);
  let result;
  try {
    result = await releaseRouteBudget(project.stateDirectory, release);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (result.created) {
    await recordLocalEvent(project, {
      event_type: ROUTE_RELEASE_EVENT_TYPE,
      workspace_id: result.record.workspace_id,
      correlation_id: result.record.task_id,
      idempotency_key: 'route-release:' + result.record.release_id,
      payload: {
        logical_profile: result.record.logical_profile,
        capability: result.record.capability,
        risk_level: result.record.risk_level,
        reservation_id: result.record.reservation_id,
        fingerprint_sha256: result.record.fingerprint_sha256,
        cost_verification: 'unverified',
        quota_state: 'unverified',
      },
    }, io);
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...result.record,
      release_created: result.created,
      release_replayed: !result.created,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Baixa de reserva de orçamento local | perfil ' + result.record.logical_profile
    + ' | capability ' + result.record.capability
    + ' | estado ' + result.record.status
    + (result.created ? ' | criada' : ' | já existente (replay idempotente)') + '\n');
  io.stdout('Tarefa: ' + result.record.task_id + ' | workspace ' + result.record.workspace_id
    + ' | risco ' + result.record.risk_level + ' | reserva ' + result.record.reservation_id
    + ' | baixa ' + result.record.release_id + '\n');
  io.stdout('Reserva original preservada sem reescrita; custo: unverified | quota: unverified.\n');
  io.stdout('Teto declarado liberado continua não sendo quota oficial, fatura nem garantia de preço. Nenhum candidate/provider/modelo foi persistido ou selecionado, nenhum dispatch foi autorizado e não há baixa por uso; reserva com TTL expirada não aceita baixa nova e é apenas classificada em route budget.\n');
}

// `route consume` (GUB-014, Frente 61) é o verbo explícito e append-only que
// registra um consumo parcial local do teto *declarado* contra uma reserva já
// persistida: cada invocação é um consumo distinto vinculado por
// reservation_id+fingerprint persistidos (sem resolução fresca, catálogo nem
// envelope), a moeda deve ser a declarada (normalizada) e o acumulado
// líquido validado (bruto menos estornado, Frente 100) mais o novo valor
// nunca excede o teto — valor exatamente no teto é permitido. Consumir não
// altera reserva, baixa, estornos nem envelope, não libera o restante
// (isso é `route release`), não importa dado de worker e nunca autoriza
// dispatch; ver docs/29.
async function routeConsumeCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern route consume <perfil-logico> --task <task-id> --amount <valor> --currency <ISO> [--output json].');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'task' && key !== 'amount' && key !== 'currency')) {
    throw new GubernError('route consume aceita somente --config, --task, --amount, --currency e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const profile = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(profile)) throw new GubernError('Perfil lógico inválido.');
  const taskId = option(args, 'task');
  if (taskId === undefined) {
    throw new GubernError('route consume exige --task <task-id>: o consumo é contra a reserva de uma tarefa.');
  }
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const amountText = option(args, 'amount');
  if (amountText === undefined || amountText.trim() === '') {
    throw new GubernError('route consume exige --amount <valor>: sem valor explícito nada se consome.');
  }
  const amount = Number(amountText);
  if (!Number.isFinite(amount) || amount <= 0) throw new GubernError('--amount deve ser um número finito maior que zero.');
  const currencyText = option(args, 'currency');
  if (currencyText === undefined || currencyText.trim() === '') {
    throw new GubernError('route consume exige --currency <ISO>: a moeda deve ser a declarada na reserva.');
  }
  const currency = currencyText.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const reservationId = routeBudgetReservationId(taskId, profile);
  let stored;
  let consumptions;
  let refunds;
  let releases;
  try {
    stored = (await listRouteBudgetReservations(project.stateDirectory))
      .find((candidate) => candidate.reservation_id === reservationId);
    consumptions = (await listRouteBudgetConsumptions(project.stateDirectory))
      .filter((candidate) => candidate.reservation_id === reservationId);
    refunds = (await listRouteBudgetRefunds(project.stateDirectory))
      .filter((candidate) => candidate.reservation_id === reservationId);
    releases = await listRouteBudgetReleases(project.stateDirectory);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (!stored) {
    throw new GubernError('Reserva de orçamento não encontrada para consumo: tarefa ' + taskId + ', perfil ' + profile + '.');
  }
  if (releases.some((candidate) => candidate.reservation_id === reservationId)) {
    throw new GubernError('Reserva de orçamento já liberada não aceita consumo: ' + reservationId + '.');
  }
  let consumption;
  try {
    consumption = buildRouteBudgetConsumption({
      reservation: stored, consumptions, refunds, amount, currency, consumed_at: new Date().toISOString(),
    });
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  await ensureStateInsideProject(project);
  let result;
  try {
    result = await consumeRouteBudget(project.stateDirectory, consumption);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  await recordLocalEvent(project, {
    event_type: ROUTE_CONSUMPTION_EVENT_TYPE,
    workspace_id: result.record.workspace_id,
    correlation_id: result.record.task_id,
    idempotency_key: 'route-consumption:' + result.record.consumption_id,
    payload: {
      logical_profile: result.record.logical_profile,
      capability: result.record.capability,
      risk_level: result.record.risk_level,
      reservation_id: result.record.reservation_id,
      consumption_id: result.record.consumption_id,
      sequence: result.record.sequence,
      amount: result.record.amount,
      currency: result.record.currency,
      accumulated_amount: result.accumulated_amount,
      refunded_amount: result.refunded_amount,
      net_consumed_amount: result.net_consumed_amount,
      remaining_amount: result.remaining_amount,
      fingerprint_sha256: result.record.fingerprint_sha256,
      cost_verification: 'unverified',
      quota_state: 'unverified',
    },
  }, io);
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...result.record,
      consumption_created: true,
      accumulated_amount: result.accumulated_amount,
      refunded_amount: result.refunded_amount,
      net_consumed_amount: result.net_consumed_amount,
      remaining_amount: result.remaining_amount,
      declared_ceiling: stored.budget.max_estimated_cost,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Consumo parcial de reserva de orçamento local | perfil ' + result.record.logical_profile
    + ' | capability ' + result.record.capability
    + ' | estado ' + result.record.status + ' | criada\n');
  io.stdout('Tarefa: ' + result.record.task_id + ' | workspace ' + result.record.workspace_id
    + ' | risco ' + result.record.risk_level + ' | reserva ' + result.record.reservation_id
    + ' | consumo ' + result.record.consumption_id + ' | sequência ' + result.record.sequence + '\n');
  io.stdout('Valor: ' + result.record.amount + ' ' + result.record.currency
    + ' | acumulado: ' + result.accumulated_amount + ' ' + result.record.currency
    + (result.refunded_amount > 0
      ? ' | estornado: ' + result.refunded_amount + ' ' + result.record.currency
        + ' | consumo líquido: ' + result.net_consumed_amount + ' ' + result.record.currency
      : '')
    + ' | restante do teto declarado: ' + result.remaining_amount + ' ' + result.record.currency
    + ' | teto declarado: ' + stored.budget.max_estimated_cost + ' ' + stored.budget.currency
    + ' | custo: unverified | quota: unverified\n');
  io.stdout('Reserva, baixa, estornos e envelope preservados sem reescrita. Teto declarado continua não sendo quota oficial, fatura nem garantia de preço; nenhum dado de worker foi importado, nenhum candidate/provider/modelo foi persistido ou selecionado e nenhum dispatch foi autorizado. A liberação do restante é o verbo route release.\n');
}

// `route refund` (GUB-014, Frente 100, C3-3) é o verbo explícito e
// append-only que registra um estorno parcial local de consumo já
// efetivamente registrado contra uma reserva ativa persistida: cada
// invocação é um estorno distinto vinculado por reservation_id+fingerprint
// persistidos (sem resolução fresca, catálogo nem envelope), a moeda deve
// ser a declarada (normalizada) e o total estornado nunca excede o bruto
// efetivamente consumido — estorno total é permitido. Estornar não
// reescreve consumo, reserva, baixa nem envelope, não libera a reserva
// (isso é `route release`), não move dinheiro, não importa dado de worker
// e nunca autoriza dispatch; ver docs/29.
async function routeRefundCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern route refund <perfil-logico> --task <task-id> --amount <valor> --currency <ISO> [--output json].');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'task' && key !== 'amount' && key !== 'currency')) {
    throw new GubernError('route refund aceita somente --config, --task, --amount, --currency e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const profile = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(profile)) throw new GubernError('Perfil lógico inválido.');
  const taskId = option(args, 'task');
  if (taskId === undefined) {
    throw new GubernError('route refund exige --task <task-id>: o estorno é contra a reserva de uma tarefa.');
  }
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const amountText = option(args, 'amount');
  if (amountText === undefined || amountText.trim() === '') {
    throw new GubernError('route refund exige --amount <valor>: sem valor explícito nada se estorna.');
  }
  const amount = Number(amountText);
  if (!Number.isFinite(amount) || amount <= 0) throw new GubernError('--amount deve ser um número finito maior que zero.');
  const currencyText = option(args, 'currency');
  if (currencyText === undefined || currencyText.trim() === '') {
    throw new GubernError('route refund exige --currency <ISO>: a moeda deve ser a declarada na reserva.');
  }
  const currency = currencyText.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const reservationId = routeBudgetReservationId(taskId, profile);
  let stored;
  let consumptions;
  let refunds;
  let releases;
  try {
    stored = (await listRouteBudgetReservations(project.stateDirectory))
      .find((candidate) => candidate.reservation_id === reservationId);
    consumptions = (await listRouteBudgetConsumptions(project.stateDirectory))
      .filter((candidate) => candidate.reservation_id === reservationId);
    refunds = (await listRouteBudgetRefunds(project.stateDirectory))
      .filter((candidate) => candidate.reservation_id === reservationId);
    releases = await listRouteBudgetReleases(project.stateDirectory);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (!stored) {
    throw new GubernError('Reserva de orçamento não encontrada para estorno: tarefa ' + taskId + ', perfil ' + profile + '.');
  }
  if (releases.some((candidate) => candidate.reservation_id === reservationId)) {
    throw new GubernError('Reserva de orçamento já liberada não aceita estorno: ' + reservationId + '.');
  }
  let refund;
  try {
    refund = buildRouteBudgetRefund({
      reservation: stored, consumptions, refunds, amount, currency, refunded_at: new Date().toISOString(),
    });
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  await ensureStateInsideProject(project);
  let result;
  try {
    result = await refundRouteBudget(project.stateDirectory, refund);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  await recordLocalEvent(project, {
    event_type: ROUTE_REFUND_EVENT_TYPE,
    workspace_id: result.record.workspace_id,
    correlation_id: result.record.task_id,
    idempotency_key: 'route-refund:' + result.record.refund_id,
    payload: {
      logical_profile: result.record.logical_profile,
      capability: result.record.capability,
      risk_level: result.record.risk_level,
      reservation_id: result.record.reservation_id,
      refund_id: result.record.refund_id,
      sequence: result.record.sequence,
      amount: result.record.amount,
      currency: result.record.currency,
      refunded_amount: result.refunded_amount,
      gross_consumed_amount: result.gross_consumed_amount,
      net_consumed_amount: result.net_consumed_amount,
      remaining_amount: result.remaining_amount,
      fingerprint_sha256: result.record.fingerprint_sha256,
      cost_verification: 'unverified',
      quota_state: 'unverified',
    },
  }, io);
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...result.record,
      refund_created: true,
      refunded_amount: result.refunded_amount,
      gross_consumed_amount: result.gross_consumed_amount,
      net_consumed_amount: result.net_consumed_amount,
      remaining_amount: result.remaining_amount,
      declared_ceiling: stored.budget.max_estimated_cost,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Estorno parcial de consumo de reserva de orçamento local | perfil ' + result.record.logical_profile
    + ' | capability ' + result.record.capability
    + ' | estado ' + result.record.status + ' | criada\n');
  io.stdout('Tarefa: ' + result.record.task_id + ' | workspace ' + result.record.workspace_id
    + ' | risco ' + result.record.risk_level + ' | reserva ' + result.record.reservation_id
    + ' | estorno ' + result.record.refund_id + ' | sequência ' + result.record.sequence + '\n');
  io.stdout('Valor estornado: ' + result.record.amount + ' ' + result.record.currency
    + ' | total estornado: ' + result.refunded_amount + ' ' + result.record.currency
    + ' | bruto efetivamente consumido: ' + result.gross_consumed_amount + ' ' + result.record.currency
    + ' | consumo líquido: ' + result.net_consumed_amount + ' ' + result.record.currency
    + ' | restante do teto declarado: ' + result.remaining_amount + ' ' + result.record.currency
    + ' | teto declarado: ' + stored.budget.max_estimated_cost + ' ' + stored.budget.currency
    + ' | custo: unverified | quota: unverified\n');
  io.stdout('Reserva, consumos, baixa e envelope preservados sem reescrita. Teto declarado continua não sendo quota oficial, fatura nem garantia de preço; nenhum valor foi movido, nenhum dado de worker foi importado, nenhum candidate/provider/modelo foi persistido ou selecionado e nenhum dispatch foi autorizado. A liberação da reserva é o verbo route release.\n');
}

// `route budget` (GUB-014, Frente 67) é a projeção somente leitura do teto
// efetivo de uma reserva já persistida: compõe reserva/baixa/consumos do par
// perfil+tarefa exato a partir somente das listagens validadas existentes
// (nenhuma resolução fresca, nenhum catálogo, nenhum envelope), relata o
// acumulado local, o restante do teto declarado e o estado derivado sempre
// `unverified`, e nunca escreve registro, evento ou transição nem cria
// estado em projeto vazio; ver docs/29.
async function routeBudgetCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern route budget <perfil-logico> --task <task-id> [--output json].');
  }
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'task')) {
    throw new GubernError('route budget aceita somente --config, --task e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const profile = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(profile)) throw new GubernError('Perfil lógico inválido.');
  const taskId = option(args, 'task');
  if (taskId === undefined) {
    throw new GubernError('route budget exige --task <task-id>: a projeção é singular por reserva de uma tarefa.');
  }
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const reservationId = routeBudgetReservationId(taskId, profile);
  let stored;
  let releases;
  let consumptions;
  let refunds;
  try {
    stored = (await listRouteBudgetReservations(project.stateDirectory))
      .find((candidate) => candidate.reservation_id === reservationId);
    releases = await listRouteBudgetReleases(project.stateDirectory);
    consumptions = await listRouteBudgetConsumptions(project.stateDirectory);
    refunds = await listRouteBudgetRefunds(project.stateDirectory);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (!stored) {
    throw new GubernError('Reserva de orçamento não encontrada para projeção do teto declarado: tarefa ' + taskId + ', perfil ' + profile + '.');
  }
  let projection;
  try {
    projection = buildRouteBudgetStatus({ reservation: stored, releases, consumptions, refunds, evaluated_at: new Date().toISOString() });
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : String(error));
  }
  if (output === 'json') {
    io.stdout(JSON.stringify(projection, null, 2) + '\n');
    return;
  }
  io.stdout('Projeção do teto declarado da reserva | perfil ' + projection.logical_profile
    + ' | capability ' + projection.capability
    + ' | estado ' + projection.status + '\n');
  io.stdout('Tarefa: ' + projection.task_id + ' | workspace ' + projection.workspace_id
    + ' | risco ' + projection.risk_level + ' | reserva ' + projection.reservation_id + '\n');
  io.stdout('Teto declarado: ' + projection.declared_ceiling + ' ' + projection.currency
    + ' | acumulado local: ' + projection.accumulated_amount + ' ' + projection.currency
    + ' | restante do teto declarado: ' + projection.remaining_amount + ' ' + projection.currency
    + ' | consumos locais: ' + projection.consumption_count
    + (projection.refund_count > 0
      ? ' | bruto efetivamente consumido: ' + projection.gross_consumed_amount + ' ' + projection.currency
        + ' | estornado local: ' + projection.refunded_amount + ' ' + projection.currency
        + ' | estornos locais: ' + projection.refund_count
      : '')
    + ' | custo: unverified | quota: unverified\n');
  if (projection.release_id !== null) {
    io.stdout('Baixa local: ' + projection.release_id + ' | liberada em: ' + projection.released_at + '\n');
  }
  if (projection.expires_at !== null) {
    io.stdout('Expiração local determinística: expira em ' + projection.expires_at
      + ' | ttl ' + projection.ttl_seconds + 's | avaliada em ' + projection.evaluated_at + ' | '
      + (projection.status === 'expired'
        ? 'expirada: restante do teto declarado liberado e não consumível; consumo e baixa nova recusados.\n'
        : 'não expirada no momento da avaliação.\n'));
  }
  io.stdout('Projeção somente leitura dos registros locais persistidos: nenhum arquivo, evento, reserva, baixa, consumo ou estorno foi criado ou alterado. Teto declarado continua não sendo quota oficial, fatura nem garantia de preço; nenhum dado de worker foi importado, nenhum candidate/provider/modelo foi persistido ou selecionado e nenhum dispatch foi autorizado.\n');
}

async function routeCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  if (args.positionals[0] === 'resolve') { await routeResolveCommand(args, io); return; }
  if (args.positionals[0] === 'reserve') { await routeReserveCommand(args, io); return; }
  if (args.positionals[0] === 'release') { await routeReleaseCommand(args, io); return; }
  if (args.positionals[0] === 'consume') { await routeConsumeCommand(args, io); return; }
  if (args.positionals[0] === 'refund') { await routeRefundCommand(args, io); return; }
  if (args.positionals[0] === 'budget') { await routeBudgetCommand(args, io); return; }
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];
  if (!['list', 'validate'].includes(operation ?? '') || args.positionals.length !== 1
    || [...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('Uso inválido. Execute gubern route list, route validate, route resolve <perfil-logico>, route reserve <perfil-logico> --task <task-id> [--ttl-seconds <segundos>], route release <perfil-logico> --task <task-id>, route consume <perfil-logico> --task <task-id> --amount <valor> --currency <ISO>, route refund <perfil-logico> --task <task-id> --amount <valor> --currency <ISO> ou route budget <perfil-logico> --task <task-id>.');
  }
  const output = jsonOutputOption(args, 'route ' + operation);
  const routes = await loadModelRoutingConfig(project.projectRoot);
  if (operation === 'validate') {
    const candidates = routes.reduce((total, route) => total + route.candidates.length, 0);
    if (output === 'json') {
      io.stdout(JSON.stringify({ profiles: routes.length, candidates, read_only: true }, null, 2) + '\n');
      return;
    }
    io.stdout('Policy de roteamento válida: ' + routes.length + ' perfil(is), ' + candidates
      + ' candidate(s). Nenhum provider/modelo foi contatado ou validado; dispatch não está implementado.\n');
    return;
  }
  const rows = routes.map((route) => ({
    profile: route.profile,
    capability: route.capability,
    candidates: route.candidates.length,
    review: route.require_independent_review || route.require_different_runtime_or_model ? 'required' : 'optional',
  }));
  if (output === 'json') {
    io.stdout(JSON.stringify({ profiles: rows, read_only: true }, null, 2) + '\n');
    return;
  }
  io.stdout('PROFILE                 CAPABILITY                       CANDIDATES  REVIEW\n');
  for (const row of rows) {
    io.stdout(row.profile.padEnd(24) + ' ' + row.capability.padEnd(32) + ' '
      + String(row.candidates).padEnd(11) + ' ' + row.review + '\n');
  }
  io.stdout('Candidate IDs são omitidos; nenhum provider é selecionado ou invocado.\n');
}

// `bridge brief` (GUB-015, Frente 53) compõe numa única leitura auditável
// os dois artefatos já publicados e já legíveis separadamente
// (`bridge capabilities`/`bridge metrics`): as duas permissões exatas são
// exigidas antes de ler qualquer artefato (fail-closed simétrico), cada
// seção mantém a proveniência do seu próprio artefato validado e nenhum
// valor é inventado ou preenchido. Ver docs/33 e docs/36.
async function contextBridgeBriefCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge brief <producer> --workspace <consumer> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output', 'clock-tolerance-seconds'].includes(key))) {
    throw new GubernError('bridge brief aceita somente --config, --workspace, --clock-tolerance-seconds e --output json.');
  }
  const clockTolerance = clockToleranceOption(args);
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge brief aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge brief.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge brief.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try {
    authorizeContextBridgeRead(grants, consumer.id, producer.id, 'project.capabilities.read');
    authorizeContextBridgeRead(grants, consumer.id, producer.id, 'project.metrics.read');
  } catch { throw new GubernError(denied); }
  const producerRoot = await resolveWorkspace(producer, io.env);
  const capabilities = await readPublishedCapabilities(producerRoot, producer.id);
  const metrics = await readPublishedMetrics(producerRoot, producer.id);
  await ensureStateInsideProject(project);
  await appendLedgerEvent(project.stateDirectory, {
    event_type: 'contextbridge.brief.read',
    workspace_id: consumer.id,
    payload: {
      producer_workspace_id: producer.id,
      capability_count: capabilities.capabilities.length,
      metric_count: metrics.metrics.length,
      capabilities_classification: capabilities.classification,
      metrics_classification: metrics.classification,
      capabilities_source_system: capabilities.source_system,
      metrics_source_system: metrics.source_system,
      capabilities_source_updated_at: capabilities.source_updated_at,
      metrics_source_updated_at: metrics.source_updated_at,
      capabilities_publication_time: capabilities.published_at,
      metrics_publication_time: metrics.published_at,
    },
  });
  const evaluatedAt = new Date();
  const capabilitiesClock = describePublishedClock(capabilities, evaluatedAt, clockTolerance);
  const metricsClock = describePublishedClock(metrics, evaluatedAt, clockTolerance);
  if (output === 'json') {
    io.stdout(JSON.stringify({
      consumer_workspace_id: consumer.id,
      producer_workspace_id: producer.id,
      reported_data_verification: 'unverified',
      producer_id: capabilitiesClock.producer_id,
      producer_classification: capabilitiesClock.producer_classification,
      clock_evaluation: {
        evaluated_at: capabilitiesClock.evaluated_at,
        clock_tolerance_seconds: capabilitiesClock.clock_tolerance_seconds,
        capabilities: capabilitiesClock,
        metrics: metricsClock,
      },
      capabilities: {
        published_at: capabilities.published_at,
        source_system: capabilities.source_system,
        source_updated_at: capabilities.source_updated_at,
        classification: capabilities.classification,
        capabilities: capabilities.capabilities,
      },
      metrics: {
        published_at: metrics.published_at,
        source_system: metrics.source_system,
        source_updated_at: metrics.source_updated_at,
        classification: metrics.classification,
        metrics: metrics.metrics,
      },
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Context Bridge brief: consumer=' + consumer.id + ' producer=' + producer.id + '\n');
  io.stdout('Capabilities (' + capabilities.source_system + ', ' + capabilities.classification
    + ', published_at=' + capabilities.published_at
    + ', source_updated_at=' + capabilities.source_updated_at + '):\n');
  if (capabilities.capabilities.length === 0) io.stdout('  (nenhuma)\n');
  for (const capability of capabilities.capabilities) io.stdout('  - ' + capability + '\n');
  io.stdout('Metrics (' + metrics.source_system + ', ' + metrics.classification
    + ', published_at=' + metrics.published_at
    + ', source_updated_at=' + metrics.source_updated_at + '):\n');
  if (metrics.metrics.length === 0) io.stdout('  (nenhuma)\n');
  for (const metric of metrics.metrics) {
    const value = metric.value === null ? 'null' : String(metric.value);
    const unit = metric.unit !== undefined ? ' ' + metric.unit : '';
    const period = metric.period_start !== undefined && metric.period_end !== undefined
      ? ' period=' + metric.period_start + '/' + metric.period_end : '';
    io.stdout('  - ' + metric.id + ': ' + value + unit + ' (' + metric.status + ')' + period + '\n');
  }
  const producerLabel = (clock: typeof capabilitiesClock): string => clock.producer_classification
    + (clock.producer_id !== null ? ':' + clock.producer_id : '');
  io.stdout('Producer capabilities=' + producerLabel(capabilitiesClock) + ' metrics=' + producerLabel(metricsClock) + '; clock capabilities published_at deviation='
    + String(capabilitiesClock.published_at.deviation_seconds) + 's (' + capabilitiesClock.published_at.clock_classification
    + '), metrics published_at deviation=' + String(metricsClock.published_at.deviation_seconds) + 's ('
    + metricsClock.published_at.clock_classification + '), evaluated_at=' + capabilitiesClock.evaluated_at + '.\n');
  io.stdout('Dados reportados pelo produtor, com status preservado; nenhuma verificação de custo/billing foi executada (unverified).\n');
}

// `bridge request` (GUB-015, Frente 62) abre um work request local explícito
// do consumidor para o produtor: exige o grant exato
// `project.work_request.create` antes de qualquer escrita, persiste somente no
// estado local do consumidor (nunca na raiz do produtor), grava um único
// evento metadata-only sem o título e nunca cria plano/tarefa nem despacha.
// Ver docs/33.
async function contextBridgeRequestCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request <producer> --workspace <consumer> --title <texto> [--ttl-seconds <segundos>] [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'title', 'ttl-seconds', 'output'].includes(key))) {
    throw new GubernError('bridge request aceita somente --config, --workspace, --title, --ttl-seconds e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request.');
  }
  const titleOption = option(args, 'title');
  if (titleOption === undefined) throw new GubernError('Informe --title com o título do work request.');
  let title: string;
  try { title = validateContextBridgeWorkRequestTitle(titleOption); }
  catch (error) { throw new GubernError(error instanceof Error ? error.message : 'Título do work request inválido.'); }
  const ttlText = option(args, 'ttl-seconds');
  let ttlSeconds: number | undefined;
  if (ttlText !== undefined) {
    if (!/^[0-9]+$/.test(ttlText)) {
      throw new GubernError('--ttl-seconds deve ser um número inteiro de segundos entre 1 e ' + CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS + '.');
    }
    ttlSeconds = Number(ttlText);
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS) {
      throw new GubernError('--ttl-seconds deve ser um número inteiro de segundos entre 1 e ' + CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS + '.');
    }
  }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestCreate(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  const record = buildContextBridgeWorkRequest({
    consumer_workspace_id: consumer.id,
    producer_workspace_id: producer.id,
    title,
    created_at: new Date().toISOString(),
    ...(ttlSeconds !== undefined ? { ttl_seconds: ttlSeconds } : {}),
  });
  await ensureStateInsideProject(project);
  const result = await createContextBridgeWorkRequest(project.stateDirectory, record);
  if (result.created) {
    await appendLedgerEvent(project.stateDirectory, {
      event_type: CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE,
      workspace_id: consumer.id,
      payload: {
        producer_workspace_id: producer.id,
        request_id: result.record.request_id,
        status: result.record.status,
        title_length: result.record.title_length,
        dispatch_authorized: false,
        plan_created: false,
        ...(result.record.expires_at !== undefined
          ? { ttl_seconds: result.record.ttl_seconds, expires_at: result.record.expires_at }
          : {}),
        fingerprint_sha256: result.record.fingerprint_sha256,
      },
    });
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...result.record,
      request_created: result.created,
      request_replayed: !result.created,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Work request do Context Bridge | consumer=' + result.record.consumer_workspace_id
    + ' producer=' + result.record.producer_workspace_id
    + ' | estado ' + result.record.status
    + (result.created ? ' | criado' : ' | já existente (replay idempotente)') + '\n');
  io.stdout('Título: ' + result.record.title + ' | registro ' + result.record.request_id + '\n');
  if (result.record.expires_at !== undefined) {
    io.stdout('Expiração local determinística: expira em ' + result.record.expires_at
      + ' | ttl ' + result.record.ttl_seconds + 's | pedido expirado não aceita aceite nem conversão em plano e permanece auditável em leitura somente leitura, sem escrita automática.\n');
  }
  io.stdout('Nenhum plano ou tarefa foi criado e nenhum dispatch foi autorizado; o pedido aguarda revisão local do produtor.\n');
}

// `bridge requests` (GUB-015, Frente 63) lists, read-only, the local work
// requests addressed to one producer: it requires the exact, separate
// `project.work_request.read` grant before reading anything and never writes —
// no record, no ledger event, no state creation and no producer-root access.
// Listing never accepts, comments on, plans or dispatches a request.
// Ver docs/33.
async function contextBridgeRequestsCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge requests <producer> --workspace <consumer> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
    throw new GubernError('bridge requests aceita somente --config, --workspace e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge requests aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge requests.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge requests.');
  }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestRead(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  // listContextBridgeWorkRequests validates every persisted record before the
  // exact-pair selection: a tampered record of any pair fails closed here,
  // before any output. Nothing is written and the producer root is not resolved.
  const records = await listContextBridgeWorkRequests(project.stateDirectory);
  const selected = selectContextBridgeWorkRequestsForPair(records, consumer.id, producer.id);
  // Deterministic read-only expiry classification (Frente 101): evaluated at
  // the invocation instant, never persisted; expired requests stay listed
  // and auditable here without any write, event or state creation.
  const evaluatedAt = new Date().toISOString();
  if (output === 'json') {
    io.stdout(JSON.stringify({
      consumer_workspace_id: consumer.id,
      producer_workspace_id: producer.id,
      evaluated_at: evaluatedAt,
      request_count: selected.length,
      requests: selected.map((record) => ({
        ...record,
        expired: contextBridgeWorkRequestExpiredAt(record, evaluatedAt),
      })),
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Work requests do Context Bridge | consumer=' + consumer.id + ' producer=' + producer.id
    + ' | ' + selected.length + ' pedido(s)\n');
  if (selected.length === 0) io.stdout('  (nenhum)\n');
  for (const record of selected) {
    io.stdout('  - ' + record.title + ' | estado ' + record.status
      + ' | registro ' + record.request_id + ' | criado em ' + record.created_at
      + (contextBridgeWorkRequestExpiredAt(record, evaluatedAt)
        ? ' | expirada em ' + record.expires_at
        : '') + '\n');
  }
  io.stdout('Leitura somente local: nenhum pedido foi aceito, transformado em plano ou despachado; o estado permanece pending_local_review.\n');
}

// `bridge request-review` (GUB-015, Frente 65) records the addressed
// producer's decision over one pending local work request: it requires the
// exact, separate `project.work_request.review` grant before deciding or
// writing, persists a separate append-only decision record bound to the
// request fingerprint, never rewrites the original request and never creates
// a plan/task, reserves budget or dispatches. Ver docs/33.
async function contextBridgeRequestReviewCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request-review <producer> --workspace <consumer> --request <request-id> --decision accepted|rejected [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'request', 'decision', 'output'].includes(key))) {
    throw new GubernError('bridge request-review aceita somente --config, --workspace, --request, --decision e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request-review aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request-review.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request-review.');
  }
  const requestOption = option(args, 'request');
  if (requestOption === undefined) throw new GubernError('Informe --request com o request_id do work request.');
  if (!/^[a-f0-9]{64}$/.test(requestOption)) {
    throw new GubernError('--request inválido para bridge request-review.');
  }
  const decisionOption = option(args, 'decision');
  if (decisionOption === undefined) throw new GubernError('Informe --decision com accepted ou rejected.');
  let decision: ReturnType<typeof validateContextBridgeWorkRequestDecision>;
  try { decision = validateContextBridgeWorkRequestDecision(decisionOption); }
  catch (error) { throw new GubernError(error instanceof Error ? error.message : 'Decisão do work request inválida.'); }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestReview(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  await ensureStateInsideProject(project);
  // reviewContextBridgeWorkRequest validates every persisted request, finds
  // the target in the exact pair and binds the decision to its recomputed
  // fingerprint before writing anything; the original request file is never
  // rewritten and the producer root is not resolved.
  const result = await reviewContextBridgeWorkRequest(project.stateDirectory, {
    consumer_workspace_id: consumer.id,
    producer_workspace_id: producer.id,
    request_id: requestOption,
    decision,
    decided_at: new Date().toISOString(),
  });
  if (result.created) {
    await appendLedgerEvent(project.stateDirectory, {
      event_type: CONTEXT_BRIDGE_WORK_REQUEST_REVIEWED_EVENT_TYPE,
      workspace_id: consumer.id,
      payload: {
        producer_workspace_id: producer.id,
        request_id: result.record.request_id,
        decision: result.record.decision,
        dispatch_authorized: false,
        plan_created: false,
        request_fingerprint_sha256: result.record.request_fingerprint_sha256,
        fingerprint_sha256: result.record.fingerprint_sha256,
      },
    });
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...result.record,
      review_created: result.created,
      review_replayed: !result.created,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Decisão de work request do Context Bridge | consumer=' + result.record.consumer_workspace_id
    + ' producer=' + result.record.producer_workspace_id
    + ' | decisão ' + result.record.decision
    + (result.created ? ' | registrada' : ' | já existente (replay idempotente)') + '\n');
  io.stdout('Pedido: ' + result.record.request_id + ' | decidido em ' + result.record.decided_at + '\n');
  io.stdout('Nenhum plano ou tarefa foi criado, nenhum orçamento foi reservado e nenhum dispatch foi autorizado; o pedido original permanece pending_local_review.\n');
}

// `bridge request-plan` (GUB-015, Frente 66) transforms one accepted local
// work request of the exact pair into a leader `draft` plan in the producer
// workspace: it requires the exact, separate `project.work_request.plan`
// grant before reading or writing, revalidates request and accepted decision
// from the persisted listings, persists the envelope through the same
// `gubern plan` format/event and a singular append-only link record, and
// never transitions, reserves budget or dispatches. Ver docs/33.
async function contextBridgeRequestPlanCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request-plan <producer> --workspace <consumer> --request <request-id> --risk <L0-L4> --accept <texto> [--constraint <texto>] [--max-cost <n>] [--currency <ISO>] [--timeout <s>] [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'request', 'risk', 'accept', 'constraint', 'max-cost', 'currency', 'timeout', 'output'].includes(key))) {
    throw new GubernError('bridge request-plan aceita somente --config, --workspace, --request, --risk, --accept, --constraint, --max-cost, --currency, --timeout e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request-plan aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request-plan.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request-plan.');
  }
  const requestOption = option(args, 'request');
  if (requestOption === undefined) throw new GubernError('Informe --request com o request_id do work request.');
  if (!/^[a-f0-9]{64}$/.test(requestOption)) {
    throw new GubernError('--request inválido para bridge request-plan.');
  }
  const risk = validateRisk(option(args, 'risk'));
  const criteria = repeated(args, 'accept');
  if (criteria.length === 0 || criteria.some((item) => !item.trim())) throw new GubernError('Informe ao menos um critério não vazio com --accept.');
  const constraints = repeated(args, 'constraint');
  const maxCost = parseNumber(option(args, 'max-cost'), 0, 'max-cost');
  const timeout = parseNumber(option(args, 'timeout'), 1800, 'timeout');
  if (maxCost < 0 || !Number.isInteger(timeout) || timeout < 1) throw new GubernError('Orçamento e timeout precisam ser valores válidos e não negativos.');
  const currency = (option(args, 'currency') ?? 'BRL').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestPlan(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  // Every persisted request, decision and link is validated by its listing
  // before any selection; the accepted-decision precondition and the link
  // binding are checked against fingerprints recomputed from the persisted
  // records. Nothing is written in this phase (and no state is created).
  const requests = await listContextBridgeWorkRequests(project.stateDirectory);
  const reviews = await listContextBridgeWorkRequestReviews(project.stateDirectory);
  const links = await listContextBridgeWorkRequestPlans(project.stateDirectory);
  const { request, review } = selectAcceptedContextBridgeWorkRequest(requests, reviews, consumer.id, producer.id, requestOption);
  const existingLink = links.find((link) => link.request_id === request.request_id);
  if (existingLink) {
    assertContextBridgeWorkRequestPlanLinkMatches(existingLink, request, review);
    const plan = await getTaskPlan(project.stateDirectory, existingLink.task_id);
    const divergent = plan.workspace_id !== producer.id
      || plan.objective !== request.title
      || plan.risk_level !== risk
      || JSON.stringify(plan.acceptance_criteria) !== JSON.stringify(criteria)
      || JSON.stringify(plan.constraints) !== JSON.stringify(constraints)
      || plan.budget.max_estimated_cost !== maxCost
      || plan.budget.currency !== currency
      || plan.budget.max_runtime_seconds !== timeout
      || plan.dependencies.length !== 0;
    if (divergent) {
      throw new GubernError('Plano divergente para o mesmo work request: o plano já persistido difere das opções informadas (' + existingLink.task_id + ').');
    }
    if (output === 'json') {
      io.stdout(JSON.stringify({
        ...existingLink,
        plan,
        plan_created: false,
        plan_replayed: true,
      }, null, 2) + '\n');
      return;
    }
    io.stdout('Plano draft do work request do Context Bridge | consumer=' + consumer.id
      + ' producer=' + producer.id
      + ' | plano ' + plan.task_id + ' | já existente (replay idempotente)\n');
    io.stdout('Pedido: ' + request.request_id + ' | objetivo: ' + plan.objective + '\n');
    io.stdout('Nenhum novo plano foi criado, nenhuma transição, reserva ou dispatch foi executado; o plano permanece draft para revisão local.\n');
    return;
  }
  // Deterministic expiry (Frente 101): the FIRST conversion of an accepted
  // request already expired at the invocation instant fails closed before
  // any writing or state creation; an existing link replayed above without
  // re-evaluation. Reading the expired request stays allowed everywhere.
  const evaluatedAt = new Date().toISOString();
  try {
    assertContextBridgeWorkRequestNotExpiredAt(request, evaluatedAt);
  } catch (error) {
    throw new GubernError(error instanceof Error ? error.message : 'Work request expirado.');
  }
  // First transformation: the existing plan graph is validated before any
  // writing, the envelope is built and validated in memory, then persisted
  // by the same exclusive writer as `gubern plan`; only then is the singular
  // link persisted. There is no ACID transaction across plan, link and
  // ledger: a mid-flow failure is reported with the persisted partial state.
  await listTaskPlans(project.stateDirectory);
  const taskId = 'task_' + randomUUID();
  const plan: TaskPlan = validateTaskEnvelope({
    task_id: taskId,
    workspace_id: producer.id,
    objective: request.title,
    status: 'draft',
    dependencies: [],
    context_refs: [],
    constraints,
    acceptance_criteria: criteria,
    risk_level: risk,
    budget: { max_estimated_cost: maxCost, currency, max_runtime_seconds: timeout },
    created_at: new Date().toISOString(),
    requested_by: io.env.USER ?? io.env.USERNAME ?? 'local-user',
  }, taskId);
  await ensureStateInsideProject(project);
  try {
    await saveNewTaskPlan(project.stateDirectory, plan);
  } catch (error) {
    throw new GubernError('Não foi possível salvar o plano draft do work request: '
      + (error instanceof Error ? error.message : String(error)));
  }
  const link = buildContextBridgeWorkRequestPlan({
    consumer_workspace_id: consumer.id,
    producer_workspace_id: producer.id,
    request_id: request.request_id,
    task_id: plan.task_id,
    request_fingerprint_sha256: contextBridgeWorkRequestFingerprint(request),
    review_fingerprint_sha256: review.fingerprint_sha256,
    created_at: new Date().toISOString(),
  });
  let linkResult: Awaited<ReturnType<typeof createContextBridgeWorkRequestPlan>>;
  try {
    linkResult = await createContextBridgeWorkRequestPlan(project.stateDirectory, link);
    if (!linkResult.created) {
      throw new Error('o vínculo já persistido diverge do plano recém-criado');
    }
    await appendLedgerEvent(project.stateDirectory, {
      event_type: 'task.plan.created',
      workspace_id: producer.id,
      correlation_id: plan.task_id,
      idempotency_key: 'plan:' + plan.task_id,
      payload: {
        risk_level: plan.risk_level,
        acceptance_count: plan.acceptance_criteria.length,
        budget_max: plan.budget.max_estimated_cost,
        budget_currency: plan.budget.currency,
        timeout_seconds: plan.budget.max_runtime_seconds,
        dependency_count: plan.dependencies.length,
      },
    });
    await appendLedgerEvent(project.stateDirectory, {
      event_type: CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE,
      workspace_id: consumer.id,
      payload: {
        producer_workspace_id: producer.id,
        request_id: linkResult.record.request_id,
        task_id: plan.task_id,
        status: linkResult.record.status,
        dispatch_authorized: false,
        request_fingerprint_sha256: linkResult.record.request_fingerprint_sha256,
        review_fingerprint_sha256: linkResult.record.review_fingerprint_sha256,
        fingerprint_sha256: linkResult.record.fingerprint_sha256,
      },
    });
  } catch (error) {
    throw new GubernError('Transformação interrompida após persistir o plano draft ' + plan.task_id
      + ': ' + (error instanceof Error ? error.message : String(error))
      + ' Não há transação ACID entre plano, vínculo e ledger; inspecione o estado parcial com ledger gaps/alerts antes de prosseguir.');
  }
  if (output === 'json') {
    io.stdout(JSON.stringify({
      ...linkResult.record,
      plan,
      plan_created: true,
      plan_replayed: false,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Plano draft do work request do Context Bridge | consumer=' + consumer.id
    + ' producer=' + producer.id
    + ' | plano ' + plan.task_id + ' | criado\n');
  io.stdout('Pedido: ' + request.request_id + ' | objetivo: ' + plan.objective
    + ' | risco ' + plan.risk_level + ' | estado draft\n');
  io.stdout('Nenhuma transição para ready/queue, reserva de orçamento ou dispatch foi executado; revise o plano draft pelo fluxo existente.\n');
}

// `bridge request-comment` (GUB-015, Frente 68) appends the addressed
// producer's bounded text comment to one local work request of the exact
// pair (pending or already decided): it requires the exact, separate
// `project.work_request.comment` grant before reading or writing, persists
// a new append-only chained record per invocation (repeating the text is a
// new comment, never a replay) and a metadata-only ledger event without the
// comment text. It never changes the request or decision state, creates no
// plan, reserves budget or dispatches. Ver docs/33.
async function contextBridgeRequestCommentCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request-comment <producer> --workspace <consumer> --request <request-id> --comment <texto> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'request', 'comment', 'output'].includes(key))) {
    throw new GubernError('bridge request-comment aceita somente --config, --workspace, --request, --comment e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request-comment aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request-comment.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request-comment.');
  }
  const requestOption = option(args, 'request');
  if (requestOption === undefined) throw new GubernError('Informe --request com o request_id do work request.');
  if (!/^[a-f0-9]{64}$/.test(requestOption)) {
    throw new GubernError('--request inválido para bridge request-comment.');
  }
  const commentOption = option(args, 'comment');
  if (commentOption === undefined) throw new GubernError('Informe --comment com o texto do comentário.');
  let comment: string;
  try { comment = validateContextBridgeWorkRequestComment(commentOption); }
  catch (error) { throw new GubernError(error instanceof Error ? error.message : 'Comentário do work request inválido.'); }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestComment(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  // commentContextBridgeWorkRequest validates every persisted request and
  // comment before selecting the target in the exact pair and before writing
  // anything; the target must exist there (unknown/other-pair/inverted ids
  // fail closed) and the original request and any decision are never
  // rewritten. Only after that precondition passes is state ensured.
  const result = await commentContextBridgeWorkRequest(project.stateDirectory, {
    consumer_workspace_id: consumer.id,
    producer_workspace_id: producer.id,
    request_id: requestOption,
    comment,
    commented_at: new Date().toISOString(),
  });
  await appendLedgerEvent(project.stateDirectory, {
    event_type: CONTEXT_BRIDGE_WORK_REQUEST_COMMENTED_EVENT_TYPE,
    workspace_id: consumer.id,
    payload: {
      producer_workspace_id: producer.id,
      request_id: result.record.request_id,
      comment_id: result.record.comment_id,
      sequence: result.record.sequence,
      comment_length: result.record.comment_length,
      dispatch_authorized: false,
      plan_created: false,
      request_fingerprint_sha256: result.record.request_fingerprint_sha256,
      fingerprint_sha256: result.record.fingerprint_sha256,
    },
  });
  if (output === 'json') {
    io.stdout(JSON.stringify({ ...result.record, comment_created: true }, null, 2) + '\n');
    return;
  }
  io.stdout('Comentário de work request do Context Bridge | consumer=' + result.record.consumer_workspace_id
    + ' producer=' + result.record.producer_workspace_id
    + ' | sequência ' + result.record.sequence + ' | registrado\n');
  io.stdout('Pedido: ' + result.record.request_id + ' | comentário: ' + result.record.comment + '\n');
  io.stdout('O estado do pedido e da decisão permanece inalterado; nenhum plano ou tarefa foi criado e nenhum dispatch foi autorizado.\n');
}

// `bridge request-comments` (GUB-015, Frente 69) lists, read-only, the
// comments of one local work request of the exact pair: it requires the
// exact, separate `project.work_request.comment.read` grant before reading
// anything and never writes — no record, no ledger event, no state creation
// and no producer-root access. Listing never comments, decides, plans or
// dispatches. Ver docs/33.
async function contextBridgeRequestCommentsCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request-comments <producer> --workspace <consumer> --request <request-id> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'request', 'output'].includes(key))) {
    throw new GubernError('bridge request-comments aceita somente --config, --workspace, --request e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request-comments aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request-comments.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request-comments.');
  }
  const requestOption = option(args, 'request');
  if (requestOption === undefined) throw new GubernError('Informe --request com o request_id do work request.');
  if (!/^[a-f0-9]{64}$/.test(requestOption)) {
    throw new GubernError('--request inválido para bridge request-comments.');
  }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestCommentRead(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  // Both listings validate every persisted request and comment (including
  // each per-request chain) before the exact-pair selection: a tampered
  // record of any pair or request fails closed here, before any output.
  // Nothing is written and the producer root is not resolved.
  const requests = await listContextBridgeWorkRequests(project.stateDirectory);
  const comments = await listContextBridgeWorkRequestComments(project.stateDirectory);
  const { comments: selected } = selectContextBridgeWorkRequestCommentsForPair(
    requests, comments, consumer.id, producer.id, requestOption,
  );
  if (output === 'json') {
    io.stdout(JSON.stringify({
      consumer_workspace_id: consumer.id,
      producer_workspace_id: producer.id,
      request_id: requestOption,
      comment_count: selected.length,
      comments: selected,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Comentários de work request do Context Bridge | consumer=' + consumer.id + ' producer=' + producer.id
    + ' | pedido ' + requestOption + ' | ' + selected.length + ' comentário(s)\n');
  if (selected.length === 0) io.stdout('  (nenhum)\n');
  for (const record of selected) {
    io.stdout('  - ' + record.sequence + '. ' + record.comment
      + ' | registro ' + record.comment_id + ' | comentado em ' + record.commented_at + '\n');
  }
  io.stdout('Leitura somente local: nenhum comentário foi registrado, nenhum pedido foi decidido, transformado em plano ou despachado.\n');
}

// `bridge request-decision` (GUB-015, Frente 70) reads, read-only, the
// persisted producer decision over one local work request of the exact pair
// (accepted or rejected, or honest absence when none was persisted): it
// requires the exact, separate `project.work_request.review.read` grant
// before reading anything and never writes — no record, no ledger event, no
// state creation and no producer-root access. Reading never decides,
// comments, plans or dispatches. Ver docs/33.
async function contextBridgeRequestDecisionCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request-decision <producer> --workspace <consumer> --request <request-id> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'request', 'output'].includes(key))) {
    throw new GubernError('bridge request-decision aceita somente --config, --workspace, --request e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request-decision aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request-decision.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request-decision.');
  }
  const requestOption = option(args, 'request');
  if (requestOption === undefined) throw new GubernError('Informe --request com o request_id do work request.');
  if (!/^[a-f0-9]{64}$/.test(requestOption)) {
    throw new GubernError('--request inválido para bridge request-decision.');
  }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestReviewRead(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  // Both listings validate every persisted request and decision before the
  // exact-pair selection: a tampered record of any pair or request fails
  // closed here, before any output. Nothing is written and the producer root
  // is not resolved.
  const requests = await listContextBridgeWorkRequests(project.stateDirectory);
  const reviews = await listContextBridgeWorkRequestReviews(project.stateDirectory);
  const { review } = selectContextBridgeWorkRequestDecisionForPair(
    requests, reviews, consumer.id, producer.id, requestOption,
  );
  if (output === 'json') {
    io.stdout(JSON.stringify({
      consumer_workspace_id: consumer.id,
      producer_workspace_id: producer.id,
      request_id: requestOption,
      decision_count: review === null ? 0 : 1,
      decision: review,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Decisão de work request do Context Bridge | consumer=' + consumer.id + ' producer=' + producer.id
    + ' | pedido ' + requestOption + ' | ' + (review === null ? 'sem decisão registrada' : 'decisão ' + review.decision) + '\n');
  if (review === null) {
    io.stdout('  (nenhuma decisão registrada para este pedido)\n');
  } else {
    io.stdout('  - decisão ' + review.decision + ' | decidido em ' + review.decided_at
      + ' | registro ' + review.fingerprint_sha256 + '\n');
  }
  io.stdout('Leitura somente local: nenhum pedido foi decidido ou alterado, nenhum plano foi criado e nenhum dispatch foi autorizado.\n');
}

// `bridge request-plan-link` (GUB-015, Frente 71) reads, read-only, the
// persisted plan link of one local work request of the exact pair (or the
// honest absence when none was persisted): it requires the exact, separate
// `project.work_request.plan.read` grant before reading anything and never
// writes — no record, no ledger event, no state creation and no
// producer-root access. Reading emits only the link record, never the plan
// envelope (the task_id allows the existing `plan show`); it never plans,
// decides, comments or dispatches. Ver docs/33.
async function contextBridgeRequestPlanLinkCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const denied = 'Acesso ao Context Bridge negado.';
  if (args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge request-plan-link <producer> --workspace <consumer> --request <request-id> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'request', 'output'].includes(key))) {
    throw new GubernError('bridge request-plan-link aceita somente --config, --workspace, --request e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('bridge request-plan-link aceita somente --output json.');
  }
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(consumerId)) {
    throw new GubernError('--workspace inválido para bridge request-plan-link.');
  }
  const producerId = args.positionals[1]!;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(producerId)) {
    throw new GubernError('Workspace produtor inválido para bridge request-plan-link.');
  }
  const requestOption = option(args, 'request');
  if (requestOption === undefined) throw new GubernError('Informe --request com o request_id do work request.');
  if (!/^[a-f0-9]{64}$/.test(requestOption)) {
    throw new GubernError('--request inválido para bridge request-plan-link.');
  }
  if (consumerId === producerId) throw new GubernError(denied);
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === producerId && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  let grants: Awaited<ReturnType<typeof loadContextBridgeAccess>>;
  try { grants = await loadContextBridgeAccess(project.stateDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    grants = [];
  }
  try { authorizeContextBridgeWorkRequestPlanRead(grants, consumer.id, producer.id); }
  catch { throw new GubernError(denied); }
  // All three listings validate every persisted request, decision and link
  // before the exact-pair selection: a tampered record of any pair or
  // request fails closed here, before any output. Nothing is written and
  // the producer root is not resolved.
  const requests = await listContextBridgeWorkRequests(project.stateDirectory);
  const reviews = await listContextBridgeWorkRequestReviews(project.stateDirectory);
  const links = await listContextBridgeWorkRequestPlans(project.stateDirectory);
  const { plan } = selectContextBridgeWorkRequestPlanLinkForPair(
    requests, reviews, links, consumer.id, producer.id, requestOption,
  );
  if (output === 'json') {
    io.stdout(JSON.stringify({
      consumer_workspace_id: consumer.id,
      producer_workspace_id: producer.id,
      request_id: requestOption,
      plan_link_count: plan === null ? 0 : 1,
      plan_link: plan,
    }, null, 2) + '\n');
    return;
  }
  io.stdout('Vínculo de plano de work request do Context Bridge | consumer=' + consumer.id + ' producer=' + producer.id
    + ' | pedido ' + requestOption + ' | ' + (plan === null ? 'sem vínculo de plano registrado' : 'plano ' + plan.task_id) + '\n');
  if (plan === null) {
    io.stdout('  (nenhum vínculo de plano registrado para este pedido)\n');
  } else {
    io.stdout('  - plano ' + plan.task_id + ' | criado em ' + plan.created_at
      + ' | registro ' + plan.fingerprint_sha256 + '\n');
  }
  io.stdout('Leitura somente local: nenhum plano foi criado ou alterado, nenhum pedido foi decidido e nenhum dispatch foi autorizado.\n');
}

async function contextBridgeCommand(args: ParsedArgs, io: CliIO): Promise<void> {
  const operation = args.positionals[0];
  if (operation === 'brief') { await contextBridgeBriefCommand(args, io); return; }
  if (operation === 'request') { await contextBridgeRequestCommand(args, io); return; }
  if (operation === 'requests') { await contextBridgeRequestsCommand(args, io); return; }
  if (operation === 'request-review') { await contextBridgeRequestReviewCommand(args, io); return; }
  if (operation === 'request-plan') { await contextBridgeRequestPlanCommand(args, io); return; }
  if (operation === 'request-comment') { await contextBridgeRequestCommentCommand(args, io); return; }
  if (operation === 'request-comments') { await contextBridgeRequestCommentsCommand(args, io); return; }
  if (operation === 'request-decision') { await contextBridgeRequestDecisionCommand(args, io); return; }
  if (operation === 'request-plan-link') { await contextBridgeRequestPlanLinkCommand(args, io); return; }
  if ((operation !== 'capabilities' && operation !== 'metrics') || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern bridge capabilities <producer> --workspace <consumer>,'
      + ' gubern bridge metrics <producer> --workspace <consumer>,'
      + ' gubern bridge brief <producer> --workspace <consumer> [--output json],'
      + ' gubern bridge request <producer> --workspace <consumer> --title <texto> [--ttl-seconds <segundos>] [--output json],'
      + ' gubern bridge requests <producer> --workspace <consumer> [--output json],'
      + ' gubern bridge request-review <producer> --workspace <consumer> --request <request-id> --decision accepted|rejected [--output json] ou'
      + ' gubern bridge request-plan <producer> --workspace <consumer> --request <request-id> --risk <L0-L4> --accept <texto> [--output json] ou'
      + ' gubern bridge request-comment <producer> --workspace <consumer> --request <request-id> --comment <texto> [--output json] ou'
      + ' gubern bridge request-comments <producer> --workspace <consumer> --request <request-id> [--output json] ou'
      + ' gubern bridge request-decision <producer> --workspace <consumer> --request <request-id> [--output json] ou'
      + ' gubern bridge request-plan-link <producer> --workspace <consumer> --request <request-id> [--output json].');
  }
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output', 'clock-tolerance-seconds'].includes(key))) {
    throw new GubernError(`bridge ${operation} aceita somente --config, --workspace, --clock-tolerance-seconds e --output json.`);
  }
  const clockTolerance = clockToleranceOption(args);
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError(`bridge ${operation} aceita somente --output json.`);
  }
  const permission: ContextBridgePermission = operation === 'metrics' ? 'project.metrics.read' : 'project.capabilities.read';
  const denied = operation === 'metrics' ? 'Acesso às métricas do Context Bridge negado.' : 'Acesso ao pacote de capabilities negado.';
  const consumerId = option(args, 'workspace');
  if (!consumerId) throw new GubernError('Informe --workspace com o workspace consumidor.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  // Frente 95 (GUB-017): nenhuma preparação aqui — workspace/grants são
  // validados antes da leitura, e o estado só é preparado após a leitura
  // publicada, para o evento de auditoria (ramos abaixo).
  const workspaces = await loadWorkspaces(project);
  const consumer = workspaces.find((workspace) => workspace.id === consumerId && workspace.enabled);
  const producer = workspaces.find((workspace) => workspace.id === args.positionals[1] && workspace.enabled);
  if (!consumer || !producer) throw new GubernError(denied);
  const grants = await loadContextBridgeAccess(project.stateDirectory);
  try { authorizeContextBridgeRead(grants, consumer.id, producer.id, permission); }
  catch { throw new GubernError(denied); }
  const producerRoot = await resolveWorkspace(producer, io.env);
  if (operation === 'metrics') {
    const published = await readPublishedMetrics(producerRoot, producer.id);
    await ensureStateInsideProject(project);
    await appendLedgerEvent(project.stateDirectory, {
      event_type: 'contextbridge.metrics.read',
      workspace_id: consumer.id,
      payload: {
        producer_workspace_id: producer.id,
        metric_count: published.metrics.length,
        classification: published.classification,
        source_system: published.source_system,
        source_updated_at: published.source_updated_at,
        publication_time: published.published_at,
      },
    });
    const clock = describePublishedClock(published, new Date(), clockTolerance);
    io.stdout(JSON.stringify({
      consumer_workspace_id: consumer.id,
      producer_workspace_id: producer.id,
      producer_id: clock.producer_id,
      producer_classification: clock.producer_classification,
      clock_evaluation: clock,
      published_at: published.published_at,
      source_system: published.source_system,
      source_updated_at: published.source_updated_at,
      classification: published.classification,
      metrics: published.metrics,
    }, null, 2) + '\n');
    return;
  }
  const published = await readPublishedCapabilities(producerRoot, producer.id);
  await ensureStateInsideProject(project);
  await appendLedgerEvent(project.stateDirectory, {
    event_type: 'contextbridge.capabilities.read',
    workspace_id: consumer.id,
    payload: {
      producer_workspace_id: producer.id,
      capability_count: published.capabilities.length,
      classification: published.classification,
      source_system: published.source_system,
      source_updated_at: published.source_updated_at,
      publication_time: published.published_at,
    },
  });
  const clock = describePublishedClock(published, new Date(), clockTolerance);
  io.stdout(JSON.stringify({
    consumer_workspace_id: consumer.id,
    producer_workspace_id: producer.id,
    producer_id: clock.producer_id,
    producer_classification: clock.producer_classification,
    clock_evaluation: clock,
    published_at: published.published_at,
    source_system: published.source_system,
    source_updated_at: published.source_updated_at,
    classification: published.classification,
    capabilities: published.capabilities,
  }, null, 2) + '\n');
}

interface PreparedRuntimeStart {
  readonly runtimeTask: RuntimeAgentTask;
  readonly profile: Awaited<ReturnType<typeof loadRunnerProfiles>>[number];
  readonly worktreePath: string;
  readonly planRevision: string;
  /** Agente responsável (docs/58 §11), ou null para tarefa comum. */
  readonly agent: AgentProfile | null;
  /** Prompt do montador único para tarefa de agente; ausente em tarefa comum. */
  readonly prompt?: string;
  readonly memoryNotes: number;
  /** Propostas de delegação desta execução: aplicadas na hora ou à espera do dono (docs/58 §13). */
  readonly delegationMode?: ProposalMode;
}

/** Validações somente leitura de plano/DAG/perfil/worktree compartilhadas por `runtime run` e `runtime retry` (docs/38 seção 5.2 passo 1). */
async function prepareRuntimeStart(
  project: ProjectConfig,
  taskId: string,
  profileId: string,
): Promise<PreparedRuntimeStart> {
  const plan = await getTaskPlan(project.stateDirectory, taskId);
  if (plan.status !== 'queued') throw new GubernError('A tarefa precisa estar queued antes de iniciar um runtime de agente.');
  const scheduled = (await getSchedulerQueue(project.stateDirectory)).find((item) => item.task_id === taskId);
  if (!scheduled?.eligible) {
    throw new GubernError('Tarefa bloqueada por dependências: ' + (scheduled?.blocked_by.join(', ') ?? 'não elegível') + '.');
  }

  const runtimeTask: RuntimeAgentTask = {
    task_id: plan.task_id,
    workspace_id: plan.workspace_id,
    objective: plan.objective,
    constraints: [...plan.constraints],
    context_refs: [...plan.context_refs],
    acceptance_criteria: [...plan.acceptance_criteria],
    risk_level: plan.risk_level as RuntimeAgentTask['risk_level'],
    budget: {
      max_estimated_cost: plan.budget.max_estimated_cost,
      currency: plan.budget.currency,
      max_runtime_seconds: Math.min(plan.budget.max_runtime_seconds, 3600),
    },
  };

  const profiles = await loadRunnerProfiles(project.stateDirectory);
  const configuredProfile = profiles.find((item) => item.id === profileId);
  if (!configuredProfile) throw new GubernError('Perfil runtime não autorizado: ' + profileId + '. Consulte gubern runner profiles.');
  const timeout = Math.min(configuredProfile.timeout_seconds, runtimeTask.budget.max_runtime_seconds);
  const profile = {
    ...configuredProfile,
    timeout_seconds: timeout,
    cpu_seconds: Math.min(configuredProfile.cpu_seconds, timeout),
  };

  const stateRoot = await realpath(project.stateDirectory);
  const managed = (await listManagedWorktrees(project.stateDirectory)).find((item) =>
    item.task_id === taskId && item.workspace_id === plan.workspace_id);
  if (!managed) throw new GubernError('Worktree gerenciado não encontrado. Execute gubern worktree create ' + taskId + '.');
  const expectedPath = join(stateRoot, 'worktrees', plan.workspace_id, taskId);
  const worktreeInfo = await lstat(expectedPath);
  if (!worktreeInfo.isDirectory() || worktreeInfo.isSymbolicLink() || managed.worktree_path !== expectedPath) {
    throw new GubernError('Worktree não corresponde ao diretório gerenciado esperado; runtime bloqueado.');
  }
  const worktreeReal = await realpath(expectedPath);
  const worktreeRelative = relative(stateRoot, worktreeReal);
  if (worktreeReal !== expectedPath || worktreeRelative === '..'
    || worktreeRelative.startsWith('..' + sep) || isAbsolute(worktreeRelative)) {
    throw new GubernError('Worktree resolve para fora do estado local; runtime bloqueado.');
  }

  const planRevision = plan.updated_at ?? (plan.last_transition === undefined ? plan.created_at : undefined);
  if (!planRevision) throw new GubernError('Não foi possível determinar a revisão enfileirada do plano.');
  // Tarefa de agente (docs/58 §11–§12), em toda entrada do runtime (run, retry, auto-retry e supervisor):
  // tetos conferidos de novo contra o plano, protocolo v2 obrigatório e prompt com papel e persona. A
  // memória do agente só entra quando o perfil declara `external_content: none`.
  const agent = await responsibleAgent(project.stateDirectory, plan);
  if (!agent) return { runtimeTask, profile, worktreePath: worktreeReal, planRevision, agent: null, memoryNotes: 0 };
  if (profile.protocol_version !== 2) {
    throw new GubernError('A tarefa é do agente ' + agent.agent_id + ' e exige um perfil de protocolo v2; nada foi iniciado.');
  }
  const readsExternal = profile.external_content !== 'none';
  const delegationMode: ProposalMode = readsExternal ? 'approval' : 'auto';
  const reports = (await DurableAgentRoster.open(project.stateDirectory)).all()
    .filter((a) => a.status === 'active' && a.profile.reports_to === agent.agent_id && a.profile.workspace_id === agent.workspace_id)
    .map((a) => ({ agent_id: a.profile.agent_id, role: a.profile.role, max_risk_level: a.profile.max_risk_level, max_task_cost: a.profile.max_task_cost, currency: a.profile.currency }));
  const delegation = reports.length ? {
    reports, task_risk_level: plan.risk_level, task_max_cost: plan.budget.max_estimated_cost, task_currency: plan.budget.currency,
    task_max_runtime_seconds: plan.budget.max_runtime_seconds, mode: delegationMode,
  } : null;
  const memory = readsExternal ? [] : await agentMemoryForPrompt(project.stateDirectory, agent.agent_id);
  const prompt = buildExecutionPrompt({ task: runtimeTask, mode: 'unattended', agent, reads_external_content: readsExternal, memory, delegation });
  return { runtimeTask, profile, worktreePath: worktreeReal, planRevision, agent, prompt, memoryNotes: memory.length, delegationMode };
}

interface AfterResultContext {
  readonly stateDirectory: string;
  readonly prepared: PreparedRuntimeStart;
}

/**
 * Depois do resultado de uma execução (todas as entradas do runtime): grava a resposta de conversa do
 * CEO e, em tarefa de agente concluída com sucesso, lê as propostas de delegação do worktree
 * (docs/58 §13). A execução já está persistida; falhas aqui viram aviso sem mudar o desfecho.
 */
async function afterAgentResult(after: AfterResultContext, result: AgentResult, io?: CliIO): Promise<void> {
  await recordCeoReply(after.stateDirectory, result.task_id, result.status, result.summary, io);
  const { agent, delegationMode, worktreePath } = after.prepared;
  if (!agent || delegationMode === undefined || result.status !== 'succeeded') return;
  try {
    const proposals = await readProposalFile(worktreePath);
    if (proposals === null || !proposals.length) return;
    const plan = await getTaskPlan(after.stateDirectory, result.task_id);
    const outcomes = await (await DelegationProposals.open(after.stateDirectory)).intake({
      parent_task_id: result.task_id, workspace_id: plan.workspace_id, from_agent: agent.agent_id, mode: delegationMode, proposals,
    });
    for (const o of outcomes) {
      io?.stdout('Proposta de delegação ' + o.proposal_id + ' (' + o.request_id + '): '
        + (o.status === 'delegated' ? 'tarefa filha ' + o.child_task_id
          : o.status === 'pending' ? 'aguarda o dono (gubern delegation approve ' + o.proposal_id + ' --as <dono>)'
            : 'recusada (' + (o.reason ?? o.status) + ')') + '\n');
    }
  } catch (error) {
    io?.stderr('Aviso: propostas de delegação não registradas: ' + publicErrorMessage(error) + '\n');
  }
}

/**
 * Tarefa de conversa do CEO (docs/58 §12): o resumo do resultado vira a resposta gravada. A execução já
 * terminou e está persistida; uma falha aqui é avisada sem mudar o desfecho do runtime.
 */
async function recordCeoReply(stateDirectory: string, taskId: string, status: string, summary: string, io?: CliIO): Promise<void> {
  const conversations = await CeoConversations.open(stateDirectory);
  const conversationId = conversations.conversationOf(taskId);
  if (conversationId === null) return;
  try {
    await conversations.recordReply(taskId, status, summary);
    io?.stdout('Resposta gravada na conversa ' + conversationId + '. Veja com gubern ceo thread ' + conversationId + ' --as <dono>.\n');
  } catch (error) {
    io?.stderr('Aviso: a resposta não foi gravada na conversa ' + conversationId + ': ' + publicErrorMessage(error) + '\n');
  }
}

/** Notas que o agente enxerga, das mais recentes, até caber na seção de memória do prompt. */
async function agentMemoryForPrompt(stateDirectory: string, agentId: string): Promise<ExecutionMemoryNote[]> {
  const { notes } = await (await AgentMemory.open(stateDirectory)).read({ type: 'agent', id: agentId });
  const chosen: ExecutionMemoryNote[] = [];
  let size = 0;
  for (const note of [...notes].reverse()) {
    const cost = note.title.length + note.text.length + 64;
    if (size + cost > MAX_MEMORY_SECTION_CHARS - 200) break;
    size += cost;
    chosen.push({ kind: note.kind, title: note.title, text: note.text, department_id: note.partition.department_id });
  }
  return chosen.reverse();
}

async function streamRuntimeEvents(adapter: RuntimeAdapter, handle: RuntimeSessionHandle, io: CliIO, after?: AfterResultContext): Promise<void> {
  for await (const event of adapter.stream(handle)) {
    if (event.type === 'text_delta') io.stdout(event.text);
    else if (event.type === 'tool') io.stderr('[tool] ' + event.name + ' — ' + event.status + '\n');
    else if (event.type === 'result') {
      io.stdout('\nResultado do agente: ' + event.result.status + '\n');
      io.stdout(event.result.summary + '\n');
      if (after !== undefined) await afterAgentResult(after, event.result, io);
      if (event.result.files_changed?.length) {
        io.stdout('Arquivos informados: ' + event.result.files_changed.length + '\n');
      }
      if (event.result.checks.length) {
        io.stdout('Checks reportados: ' + event.result.checks.length
          + ' | aprovados: ' + event.result.checks.filter((item) => item.status === 'passed').length + '\n');
      }
    }
  }
}

/** Intervalo operacional do tick do supervisor (docs/41 §4.3): parâmetro do observador, nunca do contrato de backoff. */
function parseSupervisorIntervalMs(args: ParsedArgs): number {
  const raw = option(args, 'interval-ms');
  if (raw === undefined) return SUPERVISOR_TICK_INTERVAL_MS;
  if (!/^\d+$/.test(raw)) {
    throw new GubernError('A opção --interval-ms precisa de um inteiro em milissegundos.');
  }
  const intervalMs = Number(raw);
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 10 || intervalMs > 3_600_000) {
    throw new GubernError('A opção --interval-ms precisa estar entre 10 e 3600000 milissegundos.');
  }
  return intervalMs;
}

/**
 * Delegação do tick do supervisor ao núcleo existente de `runtime auto-retry`
 * (docs/41 §4.1/§4.3): prepara plano/perfil/worktree como a invocação manual,
 * drena a execução até o término e audita o replay — sem nenhuma decisão nova.
 */
async function delegateSupervisorAutoRetry(
  project: ProjectConfig,
  adapter: RuntimeAdapter,
  previous: DurableRuntimeSessionRecord,
): Promise<RuntimeAutoRetryResult> {
  const prepared = await prepareRuntimeStart(project, previous.task_id, previous.profile_id);
  const result = await adapter.autoRetry(previous.session_id, {
    state_directory: project.stateDirectory,
    worktree_path: prepared.worktreePath,
    profile: prepared.profile,
    task: prepared.runtimeTask,
    plan_revision: prepared.planRevision,
    ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
  });
  if (result.outcome !== 'attempt') return result;
  const handle = result.handle;
  if (handle.replayed) {
    const replayedRecord = await adapter.status(handle);
    if (!isRuntimeSessionTerminal(replayedRecord)) {
      throw new Error('A tentativa automática existente permanece não final; nenhum probe, sessão ou worker foi iniciado por esta delegação.');
    }
    await auditRuntimeSessionReplay(project.stateDirectory, replayedRecord);
    return result;
  }
  for await (const event of adapter.stream(handle)) {
    // Drena até o término; o tick só prossegue depois da criação concluída. Resposta de conversa do CEO é gravada.
    if (event.type === 'result') await afterAgentResult({ stateDirectory: project.stateDirectory, prepared }, event.result);
  }
  const record = await adapter.status(handle);
  await auditRuntimeSessionReplay(project.stateDirectory, record);
  return result;
}

/** Aguarda o anúncio de prontidão do processo supervisor destacado (lock adquirido). */
function waitForSupervisorReady(child: ChildProcess): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout?.off('data', onStdout);
      child.stderr?.off('data', onStderr);
      child.off('error', onError);
      child.off('close', onClose);
    };
    const settleReject = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onStdout = (chunk: Buffer): void => {
      stdout = (stdout + chunk.toString('utf8')).slice(-65_536);
      const match = /SUPERVISOR_READY (\d+)/.exec(stdout);
      if (match && !settled) {
        settled = true;
        cleanup();
        resolve(Number(match[1]));
      }
    };
    const onStderr = (chunk: Buffer): void => {
      stderr = (stderr + chunk.toString('utf8')).slice(-65_536);
    };
    const onError = (error: Error): void => settleReject(error);
    const onClose = (code: number | null): void => settleReject(new GubernError(
      'Processo do supervisor saiu antes de iniciar (code ' + code + ')'
      + (stderr.trim() ? ': ' + stderr.trim().slice(-500) : '') + '.',
    ));
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      settleReject(new GubernError('Supervisor não iniciou dentro de 10s'
        + (stderr.trim() ? ': ' + stderr.trim().slice(-500) : '') + '.'));
    }, 10_000);
    child.stdout?.on('data', onStdout);
    child.stderr?.on('data', onStderr);
    child.on('error', onError);
    child.on('close', onClose);
  });
}

async function runtimeCommand(
  args: ParsedArgs,
  io: CliIO,
  createAdapter: () => RuntimeAdapter,
): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `runtime list` é somente leitura (fatia local do GUB-017, estendendo os
  // filtros de histórico com --workspace): valida as opções e o workspace
  // antes de ler, usa a assertiva somente leitura sem criar estado e não
  // despacha nem transiciona. As demais operações mantêm a preparação de
  // estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    const filters = parseHistoryFilters(args, [
      'starting', 'running', 'waiting', 'succeeded', 'failed', 'blocked', 'needs_approval',
      'cancelled', 'timed_out', 'output_limit', 'spawn_error', 'protocol_error', 'interrupted',
    ], 'runtime list', { allowWorkspace: true });
    await assertStateInsideProjectReadOnly(project);
    if (filters.workspace_id !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === filters.workspace_id)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const all = await listRuntimeSessionRecords(project.stateDirectory);
    // Frente 78 (GUB-005/GUB-017): cadeia quebrada fecha antes de qualquer
    // projeção filtrada (inclusive --workspace/--task/--status) ser composta.
    validateRuntimeAttemptChains(all);
    const { rows: records, matching } = selectHistory(all, filters);
    if (option(args, 'output') === 'json') {
      io.stdout(JSON.stringify({
        sessions: records.map((record) => {
          const usage: Record<string, unknown> = {};
          for (const key of ['input_tokens', 'output_tokens', 'estimated_cost', 'currency', 'runtime_seconds'] as const) {
            if (record[key] !== undefined) usage[key] = record[key];
          }
          return {
            session_id: record.session_id, task_id: record.task_id, workspace_id: record.workspace_id,
            status: record.status, started_at: record.started_at,
            ...(Object.keys(usage).length > 0 ? { worker_reported_usage: usage } : {}),
          };
        }),
        matching,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(filters.workspace_id !== undefined && all.length > 0
        ? 'Nenhuma Runtime Session corresponde ao filtro.\n'
        : 'Nenhuma Runtime Session registrada.\n');
      return;
    }
    io.stdout('SESSION                              TASK                              WORKSPACE       STATUS          STARTED\n');
    for (const record of records) {
      io.stdout(record.session_id.padEnd(37) + record.task_id.padEnd(34)
        + record.workspace_id.padEnd(16) + record.status.padEnd(16) + record.started_at + '\n');
      const usage = (['input_tokens', 'output_tokens', 'estimated_cost', 'currency', 'runtime_seconds'] as const)
        .filter((key) => record[key] !== undefined)
        .map((key) => key + '=' + record[key]);
      if (usage.length > 0) io.stdout('  Uso reportado pelo worker: ' + usage.join(' | ') + '\n');
    }
    if (matching > records.length) io.stdout('Exibindo ' + records.length + ' de ' + matching + ' sessões correspondentes.\n');
    io.stdout('Sessões não finais podem ter sido interrompidas; nenhuma recuperação automática é executada.\n');
    return;
  }

  // `runtime cost` (GUB-017, Frente 60) é somente leitura: valida as opções
  // fechadas e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e compõe o relatório agregado somente do uso reportado pelo
  // worker já persistido nas sessões validadas por
  // `listRuntimeSessionRecords`. Todo valor monetário sai rotulado
  // `unverified`/`worker_reported` (nunca billing oficial), moedas distintas
  // nunca são somadas e sessão sem uso é contada como desconhecida, nunca
  // como custo zero. Sessão inválida falha fechado antes do relatório, sem
  // saída parcial; nenhum evento é gravado e nenhuma tarefa transiciona.
  if (operation === 'cost' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('runtime cost aceita somente --config, --workspace e --output json.');
    }
    const output = option(args, 'output');
    if (output !== undefined && output !== 'json') {
      throw new GubernError('runtime cost aceita somente --output json.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para runtime cost.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const sessions = await listRuntimeSessionRecords(project.stateDirectory);
    // Frente 78 (GUB-005/GUB-017): nenhum custo é agregado de cadeia quebrada.
    validateRuntimeAttemptChains(sessions);
    const report = buildRuntimeCostReport(sessions, {
      ...(workspaceId !== undefined ? { workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify(report, null, 2) + '\n');
      return;
    }
    io.stdout('Relatório de custo reportado pelo worker: ' + report.sessions_in_scope
      + ' sessão(ões) no escopo de ' + report.sessions_checked + ' verificada(s) '
      + '(cost_verification: unverified; fonte: worker_reported; official_billing: false; '
      + 'complete: ' + String(report.complete)
      + '; somente leitura, sem billing oficial).\n');
    for (const workspace of report.workspaces) {
      io.stdout('  workspace=' + workspace.workspace_id
        + ' sessions=' + String(workspace.sessions_total)
        + ' with_usage=' + String(workspace.sessions_with_usage)
        + ' usage_unknown=' + String(workspace.usage_unknown)
        + ' input_tokens=' + String(workspace.input_tokens_total) + ' (reported: ' + String(workspace.input_tokens_reported) + ')'
        + ' output_tokens=' + String(workspace.output_tokens_total) + ' (reported: ' + String(workspace.output_tokens_reported) + ')'
        + ' runtime_seconds=' + String(workspace.runtime_seconds_total) + ' (reported: ' + String(workspace.runtime_seconds_reported) + ')'
        + ' estimated_cost_without_currency=' + String(workspace.estimated_cost_without_currency)
        + ' currency_without_estimated_cost=' + String(workspace.currency_without_estimated_cost) + '\n');
      for (const currency of workspace.costs_by_currency) {
        io.stdout('    ' + currency.currency + ': estimated_cost_total=' + String(currency.estimated_cost_total)
          + ' reported_sessions=' + String(currency.sessions_reported)
          + ' cost_verification=unverified\n');
      }
    }
    if (report.workspaces.length === 0) io.stdout('  Nenhuma Runtime Session no escopo.\n');
    if (!report.complete) {
      io.stdout('  complete=false: há sessão(ões) sem uso reportado completo no escopo; '
        + 'ausente nunca é tratado como zero.\n');
    }
    return;
  }

  // `runtime status` é somente leitura (fatia local do GUB-017): valida
  // aridade, opção e Session ID antes de ler, usa a assertiva somente
  // leitura sem criar estado e falha fechado (sem artefato) quando
  // estado/sessão não existem. `run`/`recover`/`retry`/`auto-retry`/
  // `supervisor` mantêm a preparação de estado existente abaixo.
  if (operation === 'status') {
    if (args.positionals.length !== 2) {
      throw new GubernError('Uso inválido. Execute gubern runtime run <task-id> --profile <id>, status <session-id>, recover <session-id> --confirm-process-stopped yes, retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes, auto-retry <session-id> --profile <id> ou supervisor start|stop|status.');
    }
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('runtime status aceita somente --config.');
    }
    const sessionId = args.positionals[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      throw new GubernError('Session ID inválido.');
    }
    await assertStateInsideProjectReadOnly(project);
    // Frente 78 (GUB-005/GUB-017): mesma correção de borda da Frente 77 no
    // `plan show` — a listagem inteira (registros + cadeias de tentativas) é
    // validada antes de emitir a sessão endereçada, fechando sessão corrompida
    // de outro workspace ou cadeia quebrada em vez de emitir saída parcial.
    // A saída saudável é byte-idêntica à leitura do arquivo endereçado.
    const sessions = await listRuntimeSessionRecords(project.stateDirectory);
    validateRuntimeAttemptChains(sessions);
    const record = sessions.find((item) => item.session_id === sessionId);
    if (!record) {
      throw new GubernError('Runtime Session não encontrada: ' + sessionId + '.');
    }
    io.stdout(JSON.stringify(record, null, 2) + '\n');
    return;
  }

  // `runtime supervisor status` é somente leitura (GUB-017, Frente 75):
  // não prepara estado. As demais operações escritoras preparam o estado
  // somente depois de validar opções/confirmações (Frente 92), para que um
  // vetor inválido não crie `.gubern/` em projeto fresco.
  if (operation === 'supervisor' && args.positionals.length === 2 && args.positionals[1] === 'status') {
    await assertStateInsideProjectReadOnly(project);
  }

  if (operation === 'recover' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'confirm-process-stopped'].includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime recover.');
      }
    }
    // Frente 95 (GUB-017): confirmação e sessão validadas antes de
    // preparar o estado; `recoverRuntimeSession` revalida ambos ao gravar.
    const confirmation = option(args, 'confirm-process-stopped');
    if (confirmation !== 'yes') {
      throw new GubernError('Recuperação exige --confirm-process-stopped yes após confirmar que o processo anterior terminou.');
    }
    const sessionId = args.positionals[1]!;
    await readRuntimeSessionRecordOrMissing(project.stateDirectory, sessionId);
    await ensureStateInsideProject(project);
    const record = await recoverRuntimeSession(
      project.stateDirectory,
      sessionId,
      confirmation,
    );
    io.stdout('Runtime Session recuperada: ' + record.session_id + ' | estado: interrupted\n');
    io.stdout('Recovered at: ' + record.recovered_at + '\n');
    io.stdout('Nenhum worker foi iniciado, morto ou reconectado; a tarefa e os locks de execução não foram alterados.\n');
    return;
  }

  if (operation === 'retry' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile', 'confirm-process-stopped', 'confirm-unknown-effects'].includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime retry.');
      }
    }
    const confirmProcessStopped = option(args, 'confirm-process-stopped');
    if (confirmProcessStopped !== 'yes') {
      throw new GubernError('Retry exige --confirm-process-stopped yes após confirmar que o processo anterior terminou.');
    }
    const confirmUnknownEffects = option(args, 'confirm-unknown-effects');
    if (confirmUnknownEffects !== 'yes') {
      throw new GubernError('Retry exige --confirm-unknown-effects yes para aceitar a repetição de efeitos anteriores desconhecidos.');
    }
    const previousSessionId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    // Frente 95 (GUB-017): sessão e preparo validados antes do estado.
    const previous = await readRuntimeSessionRecordOrMissing(project.stateDirectory, previousSessionId);
    const prepared = await prepareRuntimeStart(project, previous.task_id, profileId);
    await ensureStateInsideProject(project);
    const adapter = createAdapter();
    const handle = await adapter.retry(previousSessionId, {
      state_directory: project.stateDirectory,
      worktree_path: prepared.worktreePath,
      profile: prepared.profile,
      task: prepared.runtimeTask,
      plan_revision: prepared.planRevision,
      ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
      confirm_process_stopped: confirmProcessStopped,
      confirm_unknown_effects: confirmUnknownEffects,
    });
    io.stdout((handle.replayed ? 'Replay de Runtime Session: ' : 'Nova tentativa de Runtime Session: ')
      + handle.session_id + ' | sessão anterior: ' + previousSessionId + '\n');
    const retryRecord = await adapter.status(handle);
    io.stdout('Protocolo: gubern.runtime.v' + (retryRecord.schema_version === 4 ? 2 : 1) + ' | perfil: ' + prepared.profile.id + '\n');

    const replayedRecord = handle.replayed ? await adapter.status(handle) : undefined;
    if (replayedRecord && !isRuntimeSessionTerminal(replayedRecord)) {
      io.stdout('A tentativa existente permanece não final; nenhum probe, sessão ou worker foi iniciado.\n');
      io.stdout('Após confirmar que o processo terminou, use gubern runtime recover ' + handle.session_id
        + ' --confirm-process-stopped yes.\n');
      throw new GubernError('Runtime Session não final requer reconciliação explícita.');
    }

    await streamRuntimeEvents(adapter, handle, io, { stateDirectory: project.stateDirectory, prepared });

    const record = await adapter.status(handle);
    await auditRuntimeSessionReplay(project.stateDirectory, record);
    io.stdout('\nSessão: ' + record.status + ' | duração: ' + (record.duration_ms ?? 0) + ' ms\n');
    io.stdout('Registro: .gubern/runtime-sessions/' + handle.session_id + '.json\n');
    io.stdout('A tarefa permanece queued; resultado do agente não substitui gates nem revisão independente.\n');
    if (record.status === 'interrupted') {
      io.stdout('A incerteza foi preservada; nenhum novo dispatch foi iniciado por esta chamada.\n');
      io.stdout('Após confirmar que o processo terminou e aceitar efeitos desconhecidos, use gubern runtime retry '
        + record.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes.\n');
      throw new GubernError('Runtime Session interrupted; recupere a tentativa mais recente antes de um novo retry explícito.');
    }
    if (!isRuntimeSessionTerminal(record)) {
      throw new GubernError('Persistência do terminal não confirmada; recupere a sessão explicitamente após inspecionar o processo.');
    }
    if (record.status !== 'succeeded') {
      throw new GubernError('Runtime terminou com estado ' + record.status + '.');
    }
    return;
  }

  if (operation === 'auto-retry' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile'].includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime auto-retry; confirmações manuais não se aplicam ao retry automático.');
      }
    }
    const previousSessionId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    // Frente 95 (GUB-017): sessão e preparo validados antes do estado.
    const previous = await readRuntimeSessionRecordOrMissing(project.stateDirectory, previousSessionId);
    const prepared = await prepareRuntimeStart(project, previous.task_id, profileId);
    await ensureStateInsideProject(project);
    const adapter = createAdapter();
    const result = await adapter.autoRetry(previousSessionId, {
      state_directory: project.stateDirectory,
      worktree_path: prepared.worktreePath,
      profile: prepared.profile,
      task: prepared.runtimeTask,
      plan_revision: prepared.planRevision,
      ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
    });
    if (result.outcome === 'not-due') {
      io.stdout('Retry automático ainda não devido para a sessão ' + result.previous.session_id
        + ': tentativa automática ' + result.automatic_attempt_number + '/' + result.max_automatic_attempts
        + ' a partir de ' + result.due_at + ' (atraso de ' + result.delay_seconds + 's após a recuperação).\n');
      io.stdout('Nenhuma sessão, evento, probe ou worker foi iniciado.\n');
      return;
    }
    if (result.outcome === 'exhausted') {
      io.stdout('Orçamento de retry automático esgotado para a sessão ' + result.previous.session_id
        + ': ' + result.automatic_attempts + '/' + result.max_automatic_attempts + ' tentativas automáticas já criadas.\n');
      throw new GubernError('Use gubern runtime retry ' + result.previous.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes para decidir manualmente.');
    }
    const handle = result.handle;
    io.stdout((handle.replayed ? 'Replay de tentativa automática de Runtime Session: ' : 'Nova tentativa automática de Runtime Session: ')
      + handle.session_id + ' | sessão anterior: ' + previousSessionId + '\n');
    const autoRecord = await adapter.status(handle);
    io.stdout('Protocolo: gubern.runtime.v' + (autoRecord.schema_version === 4 ? 2 : 1) + ' | perfil: ' + prepared.profile.id + '\n');

    const replayedRecord = handle.replayed ? await adapter.status(handle) : undefined;
    if (replayedRecord && !isRuntimeSessionTerminal(replayedRecord)) {
      io.stdout('A tentativa automática existente permanece não final; nenhum probe, sessão ou worker foi iniciado.\n');
      io.stdout('Após confirmar que o processo terminou, use gubern runtime recover ' + handle.session_id
        + ' --confirm-process-stopped yes.\n');
      throw new GubernError('Runtime Session não final requer reconciliação explícita.');
    }

    await streamRuntimeEvents(adapter, handle, io, { stateDirectory: project.stateDirectory, prepared });

    const record = await adapter.status(handle);
    await auditRuntimeSessionReplay(project.stateDirectory, record);
    io.stdout('\nSessão: ' + record.status + ' | duração: ' + (record.duration_ms ?? 0) + ' ms\n');
    io.stdout('Registro: .gubern/runtime-sessions/' + handle.session_id + '.json\n');
    io.stdout('A tarefa permanece queued; resultado do agente não substitui gates nem revisão independente.\n');
    if (record.status === 'interrupted') {
      io.stdout('A incerteza foi preservada; nenhum novo dispatch foi iniciado por esta chamada.\n');
      io.stdout('Após confirmar que o processo terminou, recupere a tentativa mais recente e invoque novamente '
        + 'gubern runtime auto-retry ou gubern runtime retry ' + record.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes.\n');
      throw new GubernError('Runtime Session interrupted; recupere a tentativa mais recente antes de um novo retry.');
    }
    if (!isRuntimeSessionTerminal(record)) {
      throw new GubernError('Persistência do terminal não confirmada; recupere a sessão explicitamente após inspecionar o processo.');
    }
    if (record.status !== 'succeeded') {
      throw new GubernError('Runtime terminou com estado ' + record.status + '.');
    }
    return;
  }

  if (operation === 'run' && args.positionals.length === 2) {
    for (const key of args.options.keys()) {
      if (!['config', 'profile'].includes(key)) throw new GubernError('A opção --' + key + ' não é permitida em runtime run.');
    }
    const taskId = args.positionals[1]!;
    const profileId = requireText(option(args, 'profile'), '--profile');
    // Frente 95 (GUB-017): preparo somente leitura antes do estado.
    const prepared = await prepareRuntimeStart(project, taskId, profileId);
    await ensureStateInsideProject(project);
    if (prepared.agent) {
      io.stdout('Agente responsável: ' + prepared.agent.agent_id + ' (' + prepared.agent.role + ')'
        + (prepared.memoryNotes > 0 ? ' | ' + prepared.memoryNotes + ' nota(s) de memória no prompt' : '') + '\n');
    }
    const adapter = createAdapter();
    const handle = await adapter.start({
      state_directory: project.stateDirectory,
      worktree_path: prepared.worktreePath,
      profile: prepared.profile,
      task: prepared.runtimeTask,
      plan_revision: prepared.planRevision,
      ...(prepared.prompt !== undefined ? { prompt: prepared.prompt } : {}),
    });
    io.stdout((handle.replayed ? 'Replay de Runtime Session: ' : 'Runtime Session: ') + handle.session_id + ' | tarefa: ' + taskId + '\n');
    const runRecord = await adapter.status(handle);
    io.stdout('Protocolo: gubern.runtime.v' + (runRecord.schema_version === 4 ? 2 : 1) + ' | perfil: ' + prepared.profile.id + '\n');

    const replayedRecord = handle.replayed ? await adapter.status(handle) : undefined;
    if (replayedRecord && !isRuntimeSessionTerminal(replayedRecord)) {
      io.stdout('A sessão existente permanece não final; nenhum probe, sessão ou worker foi iniciado.\n');
      io.stdout('Após confirmar que o processo terminou, use gubern runtime recover ' + handle.session_id
        + ' --confirm-process-stopped yes.\n');
      throw new GubernError('Runtime Session não final requer reconciliação explícita.');
    }

    await streamRuntimeEvents(adapter, handle, io, { stateDirectory: project.stateDirectory, prepared });

    const record = await adapter.status(handle);
    await auditRuntimeSessionReplay(project.stateDirectory, record);
    io.stdout('\nSessão: ' + record.status + ' | duração: ' + (record.duration_ms ?? 0) + ' ms\n');
    io.stdout('Registro: .gubern/runtime-sessions/' + handle.session_id + '.json\n');
    io.stdout('A tarefa permanece queued; resultado do agente não substitui gates nem revisão independente.\n');
    if (record.status === 'interrupted') {
      io.stdout('A incerteza foi preservada; nenhum novo dispatch foi iniciado por runtime run.\n');
      io.stdout('Após confirmar que o processo terminou e aceitar efeitos desconhecidos, use gubern runtime retry '
        + record.session_id + ' --profile ' + prepared.profile.id
        + ' --confirm-process-stopped yes --confirm-unknown-effects yes.\n');
      throw new GubernError('Runtime Session interrupted; retry exige o comando explícito runtime retry.');
    }
    if (!isRuntimeSessionTerminal(record)) {
      throw new GubernError('Persistência do terminal não confirmada; recupere a sessão explicitamente após inspecionar o processo.');
    }
    if (record.status !== 'succeeded') {
      throw new GubernError('Runtime terminou com estado ' + record.status + '.');
    }

    return;
  }

  if (operation === 'supervisor' && args.positionals.length === 2) {
    const subOperation = args.positionals[1]!;
    if (!['start', 'stop', 'status', 'run'].includes(subOperation)) {
      throw new GubernError('Uso inválido. Execute gubern runtime supervisor start, stop ou status.');
    }
    const allowedOptions = subOperation === 'status'
      ? ['config', 'output']
      : subOperation === 'stop'
        ? ['config']
        : ['config', 'interval-ms'];
    for (const key of args.options.keys()) {
      if (!allowedOptions.includes(key)) {
        throw new GubernError('A opção --' + key + ' não é permitida em runtime supervisor ' + subOperation + '.');
      }
    }

    if (subOperation === 'status') {
      jsonOutputOption(args, 'runtime supervisor status');
      const status = await readSupervisorStatus(project.stateDirectory);
      if (option(args, 'output') === 'json') {
        io.stdout(JSON.stringify({ ...status, read_only: true }, null, 2) + '\n');
        return;
      }
      const outcomes = status.outcomes;
      const summary = 'criadas ' + outcomes.created + ', replay ' + outcomes.replay
        + ', não-devidas ' + outcomes['not-due'] + ', esgotadas ' + outcomes.exhausted
        + ', falhas fechadas ' + outcomes['failed-closed'];
      if (!status.running) {
        io.stdout('Supervisor: não em execução\n');
        if (status.tick_count > 0 || status.last_tick_at !== null) {
          io.stdout('Último tick: ' + (status.last_tick_at ?? '—') + ' | ticks: ' + status.tick_count + ' | desfechos: ' + summary + '\n');
        }
        return;
      }
      io.stdout('Supervisor: em execução | pid ' + status.pid + '\n');
      io.stdout('Iniciado em: ' + (status.started_at ?? '—') + '\n');
      io.stdout('Último tick: ' + (status.last_tick_at ?? 'ainda sem tick concluído') + ' | ticks: ' + status.tick_count + '\n');
      io.stdout('Desfechos: ' + summary + '\n');
      io.stdout('O status fala somente do processo supervisor; nenhuma informação sobre workers ou efeitos é prometida.\n');
      return;
    }

    if (subOperation === 'stop') {
      // Frente 95 (GUB-017): sem estado não há supervisor — mesmo
      // diagnóstico de `requestSupervisorStop`, sem criar `.gubern/`.
      // Com estado, a preparação é no-op e os diagnósticos originais
      // (pid morto, lock inválido) permanecem em `requestSupervisorStop`.
      try {
        await realpath(project.stateDirectory);
      } catch {
        throw new GubernError('Nenhum supervisor em execução para este estado (lock de vida ausente ou inválido).');
      }
      await ensureStateInsideProject(project);
      let pid: number;
      try {
        pid = await requestSupervisorStop(project.stateDirectory);
      } catch (error) {
        throw new GubernError(error instanceof Error ? error.message : String(error));
      }
      if (!await waitForSupervisorStop(project.stateDirectory, 10_000)) {
        throw new GubernError('Supervisor (pid ' + pid + ') não parou dentro de 10s; consulte gubern runtime supervisor status. Nenhum worker foi sinalizado.');
      }
      io.stdout('Supervisor parado: pid ' + pid + '\n');
      io.stdout('A parada foi graciosa e observada pelo próprio supervisor; nenhum worker foi sinalizado.\n');
      return;
    }

    const intervalMs = parseSupervisorIntervalMs(args);
    await ensureStateInsideProject(project);

    if (subOperation === 'start') {
      const existing = await readSupervisorStatus(project.stateDirectory);
      if (existing.running) {
        throw new GubernError('Já existe um supervisor em execução para este estado (pid ' + existing.pid
          + '); segunda instância falhou fechado. Consulte runtime supervisor status.');
      }
      const entryPoint = process.argv[1] ? resolve(process.argv[1]) : '';
      if (!entryPoint || entryPoint.includes('\u0000')) {
        throw new GubernError('Não foi possível localizar o executável do GUBERN para iniciar o supervisor.');
      }
      const childArgs = ['runtime', 'supervisor', 'run'];
      const configValue = option(args, 'config');
      if (configValue !== undefined) childArgs.push('--config', configValue);
      childArgs.push('--interval-ms', String(intervalMs));
      const child = spawn(process.execPath, [entryPoint, ...childArgs], {
        cwd: io.cwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
      const pid = await waitForSupervisorReady(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      io.stdout('Supervisor iniciado: pid ' + pid + ' | intervalo ' + intervalMs + ' ms\n');
      io.stdout('Use gubern runtime supervisor status para consultar e runtime supervisor stop para parar graciosamente.\n');
      return;
    }

    // `run` é o processo destacado iniciado por `start`: foreground até a parada graciosa.
    const adapter = createAdapter();
    // Rotinas governadas (docs/57 §12): um tick do motor depois de cada tick de backoff, no mesmo
    // processo único. Só cria tarefas queued; falhas ficam contadas no status das rotinas.
    const routineTicker = new RoutineTicker({ stateDirectory: project.stateDirectory });
    await runSupervisorLoop({
      stateDirectory: project.stateDirectory,
      intervalMs,
      delegate: (previous) => delegateSupervisorAutoRetry(project, adapter, previous),
      onReady: (pid) => { io.stdout('SUPERVISOR_READY ' + pid + '\n'); },
      onTick: async () => { await routineTicker.tick(); },
    });
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern runtime run <task-id> --profile <id>, status <session-id>, recover <session-id> --confirm-process-stopped yes, retry <session-id> --profile <id> --confirm-process-stopped yes --confirm-unknown-effects yes, auto-retry <session-id> --profile <id> ou supervisor start|stop|status.');
}

async function manageTasks(args: ParsedArgs, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, option(args, 'config'));
  const operation = args.positionals[0];

  // `task list` é somente leitura (terceira fatia local do GUB-004, reusando
  // `filterTaskPlans` de `plan list`): valida as opções e o workspace antes
  // de ler, usa a assertiva somente leitura sem criar estado e não escreve,
  // transiciona nem despacha. As demais operações mantêm a preparação de
  // estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'status', 'workspace', 'output'].includes(key))) {
      throw new GubernError('task list aceita somente --config, --status, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'task list');
    const status = option(args, 'status');
    if (status !== undefined && !(TASK_ENVELOPE_STATUSES as readonly string[]).includes(status)) {
      throw new GubernError('--status inválido para task list: ' + TASK_ENVELOPE_STATUSES.join(', ') + '.');
    }
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para task list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allPlans = await listTaskPlans(project.stateDirectory);
    const plans = filterTaskPlans(allPlans, {
      ...(status !== undefined ? { status: status as TaskStatus } : {}),
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        tasks: plans.map((plan) => ({
          task_id: plan.task_id, workspace_id: plan.workspace_id, status: plan.status,
          dependencies_count: plan.dependencies.length,
        })),
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (plans.length === 0) {
      io.stdout((status !== undefined || workspaceId !== undefined) && allPlans.length > 0
        ? 'Nenhuma tarefa corresponde ao filtro.\n'
        : 'Nenhuma tarefa persistida no GUBERN.\n');
      return;
    }
    io.stdout('TASK ID                 WORKSPACE       STATUS          DEPENDENCIES\n');
    for (const plan of plans) {
      io.stdout(plan.task_id.padEnd(24) + ' ' + plan.workspace_id.padEnd(15) + ' '
        + plan.status.padEnd(15) + String(plan.dependencies.length) + '\n');
    }
    io.stdout('Total: ' + plans.length + ' tarefa(s).\n');
    return;
  }

  // `task scheduler` é somente leitura (quarta fatia local do GUB-004):
  // valida as opções e o workspace antes de ler, usa a assertiva somente
  // leitura sem criar estado e não escreve, transiciona nem despacha. As
  // demais operações mantêm a preparação de estado existente abaixo.
  if (operation === 'scheduler' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('task scheduler aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'task scheduler');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para task scheduler.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    // `getSchedulerQueue` lê por `listTaskPlans`, que valida o grafo completo
    // antes do filtro: um grafo inválido fora do workspace filtrado continua
    // falhando fechado. Como as dependências são intra-workspace por essa
    // validação, a fila filtrada permanece fechada.
    const allQueue = await getSchedulerQueue(project.stateDirectory);
    const queue = filterSchedulerQueue(allQueue, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    if (output === 'json') {
      io.stdout(JSON.stringify({
        queue: queue.map((item) => ({
          task_id: item.task_id, workspace_id: item.workspace_id,
          eligible: item.eligible, blocked_by: item.blocked_by,
        })),
        eligible: queue.filter((item) => item.eligible).length,
        blocked: queue.filter((item) => !item.eligible).length,
        read_only: true,
      }, null, 2) + '\n');
      return;
    }
    if (queue.length === 0) {
      io.stdout(workspaceId !== undefined && allQueue.length > 0
        ? 'Nenhuma tarefa na fila corresponde ao filtro.\n'
        : 'Fila vazia. Nenhuma tarefa está no estado queued.\n');
      io.stdout('O scheduler local não inicia agentes nem executa comandos.\n');
      return;
    }
    io.stdout('TASK ID                 WORKSPACE       QUEUE STATUS   BLOCKED BY\n');
    for (const item of queue) {
      io.stdout(item.task_id.padEnd(24) + ' ' + item.workspace_id.padEnd(15) + ' '
        + (item.eligible ? 'eligible' : 'blocked').padEnd(15) + (item.blocked_by.join(', ') || '—') + '\n');
    }
    io.stdout('Fila local: ' + queue.length + ' tarefa(s), ' + queue.filter((item) => item.eligible).length
      + ' elegível(is), ' + queue.filter((item) => !item.eligible).length + ' bloqueada(s).\n');
    io.stdout('Elegibilidade não equivale a execução: nenhum worker foi iniciado.\n');
    return;
  }

  // `task show` é somente leitura (fatia local do GUB-004): valida opção e
  // Task ID antes de ler, usa a assertiva somente leitura sem criar estado e
  // falha fechado (sem artefato) quando estado/plano não existem. As
  // transições mantêm a preparação de estado existente.
  if (operation === 'show') {
    if (args.positionals.length !== 2) {
      throw new GubernError('Uso inválido. Execute gubern task list, show <task-id>, ready <task-id>, queue <task-id>, cancel <task-id> ou scheduler.');
    }
    if ([...args.options.keys()].some((key) => key !== 'config')) {
      throw new GubernError('task show aceita somente --config.');
    }
    const taskId = args.positionals[1]!;
    if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
    await assertStateInsideProjectReadOnly(project);
    // Frente 77 (GUB-004/GUB-017): o chaos offline demonstrou que ler só o
    // envelope endereçado emitia saída com o grafo quebrado ou com outro
    // plano adulterado, enquanto as listagens fechavam. Como `plan risk`,
    // `task show` valida a listagem inteira (envelopes + grafo) antes de
    // emitir o plano endereçado; `getTaskPlan` dos caminhos de escrita
    // permanece inalterado.
    const plans = await listTaskPlans(project.stateDirectory);
    const plan = plans.find((item) => item.task_id === taskId);
    if (!plan) throw new GubernError('Plano não encontrado: ' + taskId + '.');
    io.stdout(JSON.stringify({
      task_id: plan.task_id,
      workspace_id: plan.workspace_id,
      status: plan.status,
      dependencies: plan.dependencies,
      created_at: plan.created_at,
      updated_at: plan.updated_at ?? null,
      risk_level: plan.risk_level,
      acceptance_count: Array.isArray(plan.acceptance_criteria) ? plan.acceptance_criteria.length : 0,
    }, null, 2) + '\n');
    return;
  }

  if (!['ready', 'queue', 'cancel'].includes(operation ?? '') || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern task list, show <task-id>, ready <task-id>, queue <task-id>, cancel <task-id> ou scheduler.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config')) {
    throw new GubernError('task ' + operation + ' aceita somente --config.');
  }
  if (['ready', 'queue', 'cancel'].includes(operation ?? '') && args.positionals.length === 2) {
    const taskId = args.positionals[1]!;
    // Frente 95 (GUB-017): plano endereçado validado (mesmo leitor da
    // transição) antes de preparar o estado.
    await getTaskPlan(project.stateDirectory, taskId);
    await ensureStateInsideProject(project);
    const nextStatus = operation === 'ready' ? 'ready' : operation === 'queue' ? 'queued' : 'cancelled';
    const transition = await transitionTask(project.stateDirectory, taskId, nextStatus);
    const current = transition.current;
    if (transition.replay === 'legacy') {
      io.stdout('Tarefa ' + taskId + ': já está ' + current.status + ' (replay legado); estado inalterado.\n');
      io.stdout('Plano anterior a este controle não registra a transição original; auditoria histórica não é reconstruída.\n');
    } else {
      await recordLocalEvent(project, {
        event_type: 'task.lifecycle.transitioned',
        workspace_id: current.workspace_id,
        correlation_id: taskId,
        idempotency_key: 'task-transition:' + taskId + ':' + current.status + ':' + current.updated_at,
        payload: {
          previous_status: transition.replay_from,
          next_status: current.status,
          dependency_count: current.dependencies.length,
        },
      }, io);
      if (transition.replay === 'idempotent') {
        io.stdout('Tarefa ' + taskId + ': ' + transition.replay_from + ' → ' + current.status
          + ' (replay); estado inalterado; evento reenviado ao ledger com a mesma idempotency key.\n');
      } else {
        io.stdout('Tarefa ' + taskId + ': ' + transition.replay_from + ' → ' + current.status + '.\n');
      }
    }
    if (current.status === 'queued') {
      const queue = await getSchedulerQueue(project.stateDirectory);
      const item = queue.find((entry) => entry.task_id === taskId);
      if (item && !item.eligible) {
        io.stdout('Aguardando dependências: ' + item.blocked_by.join(', ') + '.\n');
      } else {
        io.stdout('Elegível na fila local; nenhum agente ou processo foi iniciado.\n');
      }
    }
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern task list, show <task-id>, ready <task-id>, queue <task-id>, cancel <task-id> ou scheduler.');
}

async function manageWorktree(args: ParsedArgs, io: CliIO): Promise<void> {
  const operation = args.positionals[0];
  const project = await loadProject(io.cwd, option(args, 'config'));

  // `worktree list` é somente leitura (fatia local do GUB-006): valida as
  // opções e o workspace antes de ler, usa a assertiva somente leitura sem
  // criar estado e aplica `lstat` somente nos registros filtrados. Cria/
  // remove mantêm a preparação de estado existente abaixo.
  if (operation === 'list' && args.positionals.length === 1) {
    if ([...args.options.keys()].some((key) => !['config', 'workspace', 'output'].includes(key))) {
      throw new GubernError('worktree list aceita somente --config, --workspace e --output json.');
    }
    const output = jsonOutputOption(args, 'worktree list');
    const workspaceId = option(args, 'workspace');
    if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
      throw new GubernError('--workspace inválido para worktree list.');
    }
    await assertStateInsideProjectReadOnly(project);
    if (workspaceId !== undefined) {
      const workspaces = await loadWorkspaces(project);
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new GubernError('Workspace não consta no registry configurado.');
      }
    }
    const allRecords = await listManagedWorktrees(project.stateDirectory);
    const records = filterManagedWorktrees(allRecords, {
      ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
    });
    const rows: Array<{ task_id: string; workspace_id: string; branch: string; status: string }> = [];
    for (const record of records) {
      let status = 'missing';
      try {
        const info = await lstat(record.worktree_path);
        status = info.isDirectory() && !info.isSymbolicLink() ? 'present' : 'invalid';
      } catch { status = 'missing'; }
      rows.push({ task_id: record.task_id, workspace_id: record.workspace_id, branch: record.branch, status });
    }
    if (output === 'json') {
      io.stdout(JSON.stringify({ worktrees: rows, read_only: true }, null, 2) + '\n');
      return;
    }
    if (records.length === 0) {
      io.stdout(workspaceId !== undefined && allRecords.length > 0
        ? 'Nenhum worktree corresponde ao filtro.\n'
        : 'Nenhum worktree gerenciado pelo GUBERN.\n');
      return;
    }
    io.stdout('TASK ID                 WORKSPACE       BRANCH                                      STATUS\n');
    for (const row of rows) {
      io.stdout(row.task_id.padEnd(24) + ' ' + row.workspace_id.padEnd(15) + ' '
        + row.branch.padEnd(43) + ' ' + row.status + '\n');
    }
    return;
  }

  if ((operation !== 'create' && operation !== 'remove') || args.positionals.length !== 2) {
    throw new GubernError('Uso inválido. Execute gubern worktree create <task-id>, list ou remove <task-id>.');
  }
  if ([...args.options.keys()].some((key) => key !== 'config')) {
    throw new GubernError('worktree ' + operation + ' aceita somente --config.');
  }
  if ((operation === 'create' || operation === 'remove') && args.positionals.length === 2) {
    const taskId = args.positionals[1]!;
    const plan = await loadTaskPlan(project, taskId);
    const { workspace, rootPath } = await resolveTaskWorkspace(project, plan.workspace_id, io);
    // Frente 95 (GUB-017): estado só é preparado após plano/workspace.
    await ensureStateInsideProject(project);
    if (operation === 'create') {
      const record = await createManagedWorktree({
        state_directory: project.stateDirectory,
        workspace_id: workspace.id,
        workspace_root: rootPath,
        task_id: plan.task_id,
        base_branch: workspace.default_branch,
      });
      await recordLocalEvent(project, {
        event_type: 'task.worktree.created',
        workspace_id: workspace.id,
        correlation_id: taskId,
        idempotency_key: 'worktree:create:' + taskId,
        payload: { branch: record.branch, base_branch: record.base_branch, base_commit: record.base_commit },
      }, io);
      io.stdout('Worktree criado para ' + taskId + '\n');
      io.stdout('Workspace: ' + workspace.id + ' | Branch: ' + record.branch + '\n');
      io.stdout('Diretório isolado: ' + record.worktree_path + '\n');
      io.stdout('Base: ' + record.base_branch + ' (' + record.base_commit + ')\n');
      io.stdout('Nenhum agente foi iniciado e nenhum comando de projeto foi executado.\n');
      return;
    }

    const record = await removeManagedWorktree({
      state_directory: project.stateDirectory,
      workspace_id: workspace.id,
      workspace_root: rootPath,
      task_id: taskId,
    });
    await recordLocalEvent(project, {
      event_type: 'task.worktree.removed',
      workspace_id: workspace.id,
      correlation_id: taskId,
      idempotency_key: 'worktree:remove:' + taskId,
      payload: { branch: record.branch },
    }, io);
    io.stdout('Worktree removido: ' + taskId + '\n');
    io.stdout('A branch ' + record.branch + ' foi preservada.\n');
    return;
  }

  throw new GubernError('Uso inválido. Execute gubern worktree create <task-id>, list ou remove <task-id>.');
}

async function inspectWorkspace(workspaceId: string, configArg: string | undefined, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');

  const rootPath = await resolveWorkspace(workspace, io.env);
  const manifest = await discoverWorkspace({
    id: workspace.id,
    displayName: workspace.display_name,
    kind: workspace.kind,
    authorityDomain: workspace.authority_domain,
    policy: workspace.policy,
    defaultBranch: workspace.default_branch,
    contextSources: workspace.context_sources,
    rootPath,
  });

  await ensureStateInsideProject(project);
  const discoveryDirectory = join(project.stateDirectory, 'discovery');
  await mkdir(discoveryDirectory, { recursive: true, mode: 0o700 });
  const stamp = manifest.generated_at.replace(/[:.]/g, '-');
  const filename = workspace.id + '-' + stamp + '-' + randomUUID().slice(0, 8) + '.json';
  const target = join(discoveryDirectory, filename);
  const temporary = join(discoveryDirectory, '.' + filename + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, target);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw new GubernError('Não foi possível salvar o manifesto de descoberta: ' + (error instanceof Error ? error.message : String(error)));
  }

  const manifestPath = relative(project.projectRoot, target).split(sep).join('/');
  io.stdout('Workspace: ' + workspace.display_name + ' (' + workspace.id + ')\n');
  io.stdout('Autoridade: ' + workspace.authority_domain + ' | Política: ' + workspace.policy + '\n');
  io.stdout('Tecnologias: ' + (manifest.technology_hints.join(', ') || 'não identificadas pelos manifests conhecidos') + '\n');
  io.stdout('Arquivos de contexto permitidos: ' + manifest.inventory.context_files + '\n');
  io.stdout('Diretórios analisados: ' + manifest.inventory.directories_scanned + ' | Links simbólicos ignorados: ' + manifest.inventory.skipped_symlinks + '\n');
  io.stdout('Arquivos sensíveis ignorados: ' + manifest.inventory.skipped_sensitive_files + ' | Arquivos grandes ignorados: ' + manifest.inventory.skipped_large_files + '\n');
  io.stdout('Inventário truncado: ' + (manifest.inventory.truncated ? 'sim' : 'não') + '\n');
  for (const file of manifest.context_files) {
    io.stdout('  ' + file.path + ' [' + file.category + ', ' + file.size_bytes + ' bytes]' + (file.title ? ' — ' + file.title : '') + '\n');
  }
  io.stdout('Manifesto: ' + manifestPath + '\n');
  io.stdout('Descoberta somente leitura: nenhum arquivo do workspace foi alterado; conteúdos não foram copiados para o manifesto.\n');
  await recordLocalEvent(project, {
    event_type: 'workspace.discovery.completed',
    workspace_id: workspace.id,
    payload: {
      context_file_count: manifest.inventory.context_files,
      directory_count: manifest.inventory.directories_scanned,
      skipped_sensitive_count: manifest.inventory.skipped_sensitive_files,
      inventory_truncated: manifest.inventory.truncated,
    },
  }, io);
}

async function retrieveWorkspace(workspaceId: string, files: string[], configArg: string | undefined, io: CliIO): Promise<void> {
  const project = await loadProject(io.cwd, configArg);
  const workspaces = await loadWorkspaces(project);
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  const rootPath = await resolveWorkspace(workspace, io.env);
  // Shape validation before the full scan (Frente 96): count/duplicates/
  // relative-path/sensitive/extension need no inventory; membership and
  // the 64 KiB ceiling still do and stay in retrieveWorkspaceContext.
  validateWorkspaceContextSelectionShape(files);
  const manifest = await discoverWorkspace({
    id: workspace.id,
    displayName: workspace.display_name,
    kind: workspace.kind,
    authorityDomain: workspace.authority_domain,
    policy: workspace.policy,
    defaultBranch: workspace.default_branch,
    contextSources: workspace.context_sources,
    rootPath,
  });
  const bundle = await retrieveWorkspaceContext({
    workspaceId: workspace.id,
    displayName: workspace.display_name,
    policy: workspace.policy,
    rootPath,
    discoveredFiles: manifest.context_files,
    selectedPaths: files,
  });
  io.stdout(JSON.stringify(bundle, null, 2) + '\n');
  await recordLocalEvent(project, {
    event_type: 'workspace.context.retrieved',
    workspace_id: workspace.id,
    payload: {
      file_count: bundle.files.length,
      total_bytes: bundle.total_bytes,
      redaction_count: bundle.files.reduce((total, file) => total + file.redactions, 0),
    },
  }, io);
  io.stderr('Contexto local recuperado. Conteúdo não foi persistido, enviado a modelos ou usado para executar ações.\n');
}

async function makePlan(args: ParsedArgs, io: CliIO): Promise<void> {
  // Conjunto fechado de opções antes de qualquer efeito local (Frente 92):
  // opção global alheia ao comando não é ignorada enquanto plano+evento
  // seriam gravados.
  if ([...args.options.keys()].some((key) => !['config', 'workspace', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on', 'max-cost', 'currency', 'timeout', 'output'].includes(key))) {
    throw new GubernError('plan aceita somente --config, --workspace, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency, --timeout e --output json.');
  }
  // Recusa --output antes de qualquer efeito local; somente 'json' é aceito.
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') throw new GubernError('--output aceita somente o valor json.');
  const objective = args.positionals.join(' ').trim();
  if (!objective) throw new GubernError('Informe o objetivo como primeiro argumento de gubern plan.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  const workspaces = await loadWorkspaces(project);
  const workspaceId = option(args, 'workspace') ?? project.defaultWorkspace ?? undefined;
  if (!workspaceId) throw new GubernError('Informe --workspace ou configure default_workspace.');
  const workspace = workspaces.find((item) => item.id === workspaceId && item.enabled);
  if (!workspace) throw new GubernError('Workspace ' + workspaceId + ' não encontrado ou desabilitado.');
  await resolveWorkspace(workspace, io.env);
  // Validações puras de campos antes de preparar o estado (Frente 92):
  // risco/critérios/orçamento malformados não criam `.gubern/`.
  const risk = validateRisk(option(args, 'risk'));
  const dependencies = repeated(args, 'depends-on');
  const criteria = repeated(args, 'accept');
  if (criteria.length === 0 || criteria.some((item) => !item.trim())) throw new GubernError('Informe ao menos um critério não vazio com --accept.');
  const maxCost = parseNumber(option(args, 'max-cost'), 0, 'max-cost');
  const timeout = parseNumber(option(args, 'timeout'), 1800, 'timeout');
  if (maxCost < 0 || !Number.isInteger(timeout) || timeout < 1) throw new GubernError('Orçamento e timeout precisam ser valores válidos e não negativos.');
  const currency = (option(args, 'currency') ?? 'BRL').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
  // Frente 95 (GUB-017): dependências validadas antes de preparar o estado.
  await validateNewDependencies(project.stateDirectory, workspace.id, dependencies);
  await ensureStateInsideProject(project);
  const id = 'task_' + randomUUID();
  const plan = {
    task_id: id,
    workspace_id: workspace.id,
    objective,
    status: 'draft',
    dependencies,
    context_refs: repeated(args, 'context-ref'),
    constraints: repeated(args, 'constraint'),
    acceptance_criteria: criteria,
    risk_level: risk,
    budget: { max_estimated_cost: maxCost, currency, max_runtime_seconds: timeout },
    created_at: new Date().toISOString(),
    requested_by: io.env.USER ?? io.env.USERNAME ?? 'local-user',
  };
  const plansDir = join(project.stateDirectory, 'plans');
  await mkdir(plansDir, { recursive: true, mode: 0o700 });
  const target = join(plansDir, id + '.json');
  const temp = join(plansDir, '.' + id + '.tmp');
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temp, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(plan, null, 2) + '\n', 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, target);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await rm(temp, { force: true }).catch(() => undefined);
    throw new GubernError('Não foi possível salvar o plano: ' + (error instanceof Error ? error.message : String(error)));
  }
  if (output === 'json') io.stdout(JSON.stringify(plan, null, 2) + '\n');
  else io.stdout('Plano criado: ' + id + '\nWorkspace: ' + workspace.id + ' | Risco: ' + risk + ' | Estado: draft\n');
  await recordLocalEvent(project, {
    event_type: 'task.plan.created',
    workspace_id: workspace.id,
    correlation_id: id,
    idempotency_key: 'plan:' + id,
    payload: {
      risk_level: risk,
      acceptance_count: criteria.length,
      budget_max: maxCost,
      budget_currency: currency,
      timeout_seconds: timeout,
      dependency_count: dependencies.length,
    },
  }, io);
  if (output !== 'json') io.stdout('Arquivo: .gubern/plans/' + id + '.json\nO plano não foi executado.\n');
}

function assertPlanReadOptions(args: ParsedArgs, command: string): void {
  if ([...args.options.keys()].some((key) => key !== 'config')) {
    throw new GubernError(command + ' aceita somente --config.');
  }
}
async function showPlanEnvelope(args: ParsedArgs, io: CliIO): Promise<void> {
  assertPlanReadOptions(args, 'plan show');
  const taskId = args.positionals[1]!;
  if (!TASK_ID_PATTERN.test(taskId)) throw new GubernError('Task ID inválido.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  // Frente 77 (GUB-004/GUB-017): mesma correção de borda do `task show` —
  // a listagem inteira (envelopes + grafo) é validada antes de emitir o
  // envelope endereçado, fechando grafo quebrado ou plano adulterado de
  // outro workspace em vez de emitir saída parcial.
  const plans = await listTaskPlans(project.stateDirectory);
  const plan = plans.find((item) => item.task_id === taskId);
  if (!plan) throw new GubernError('Plano não encontrado: ' + taskId + '.');
  io.stdout(JSON.stringify(plan, null, 2) + '\n');
}
async function listPlanEnvelopes(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => !['config', 'status', 'workspace'].includes(key))) {
    throw new GubernError('plan list aceita somente --config, --status e --workspace.');
  }
  const status = option(args, 'status');
  if (status !== undefined && !(TASK_ENVELOPE_STATUSES as readonly string[]).includes(status)) {
    throw new GubernError('--status inválido para plan list: ' + TASK_ENVELOPE_STATUSES.join(', ') + '.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para plan list.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  if (workspaceId !== undefined) {
    const workspaces = await loadWorkspaces(project);
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
  }
  const plans = filterTaskPlans(await listTaskPlans(project.stateDirectory), {
    ...(status !== undefined ? { status: status as TaskStatus } : {}),
    ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
  });
  io.stdout(JSON.stringify(plans, null, 2) + '\n');
}
// `plan decompose` avalia uma proposta estruturada fornecida pelo operador,
// com chaves simbólicas e dependências por chave, contra o catálogo local.
// Sem `--apply` é somente leitura quanto ao estado: nunca persiste envelope,
// nunca cunha Task ID, nunca transiciona e nunca despacha. Com `--apply`
// (Frente 56), a proposta já avaliada é materializada como envelopes `draft`
// pelo mesmo formato, persistência e evento de criação de `gubern plan` —
// ainda sem transição, seleção de provider/modelo ou dispatch; ver docs/20.
async function decomposePlan(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'file' && key !== 'output' && key !== 'apply')) {
    throw new GubernError('plan decompose aceita somente --config, --file, --output json e --apply.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan decompose aceita somente --output json.');
  }
  const applyOption = option(args, 'apply');
  if (applyOption !== undefined && applyOption !== 'true' && applyOption !== 'yes') {
    throw new GubernError('plan decompose aceita --apply somente como flag explícita sem valor (ou --apply=yes).');
  }
  const apply = applyOption !== undefined;
  const file = option(args, 'file');
  if (!file) throw new GubernError('Informe --file com a proposta estruturada dentro do projeto.');
  const project = await loadProject(io.cwd, option(args, 'config'));
  const proposal = await loadPlanDecompositionProposal(project.projectRoot, file);
  const workspaces = await loadWorkspaces(project);
  if (!workspaces.some((workspace) => workspace.id === proposal.workspace_id)) {
    throw new GubernError('Workspace da proposta não consta no registry configurado: ' + proposal.workspace_id + '.');
  }
  const routes = await loadModelRoutingConfig(project.projectRoot);
  const decomposition = evaluatePlanDecomposition(proposal, routes);
  if (apply) {
    // Frente 56: validação completa antes de qualquer escrita. A avaliação
    // pura acima já rejeita parser/ciclo/dependências/risco/orçamento/perfil;
    // o construtor valida e cunha todos os envelopes `draft` (remapeando as
    // dependências por chave) antes do primeiro arquivo ser gravado. O
    // estado existente também é lido e validado sem criar nada; só então o
    // estado é preparado e os planos são persistidos em ordem topológica,
    // cada um com o mesmo evento `task.plan.created` de `gubern plan`.
    const materialization = buildPlanDecompositionDrafts(proposal, decomposition, () => 'task_' + randomUUID(), {
      requested_by: io.env.USER ?? io.env.USERNAME ?? 'local-user',
    });
    await assertStateInsideProjectReadOnly(project);
    await listTaskPlans(project.stateDirectory);
    await ensureStateInsideProject(project);
    const persisted: string[] = [];
    try {
      for (const plan of materialization.plans) {
        await saveNewTaskPlan(project.stateDirectory, plan);
        persisted.push(plan.task_id);
        await recordLocalEvent(project, {
          event_type: 'task.plan.created',
          workspace_id: plan.workspace_id,
          correlation_id: plan.task_id,
          idempotency_key: 'plan:' + plan.task_id,
          payload: {
            risk_level: plan.risk_level,
            acceptance_count: plan.acceptance_criteria.length,
            budget_max: plan.budget.max_estimated_cost,
            budget_currency: plan.budget.currency,
            timeout_seconds: plan.budget.max_runtime_seconds,
            dependency_count: plan.dependencies.length,
          },
        }, io);
      }
    } catch (error) {
      throw new GubernError('Materialização interrompida após persistir ' + persisted.length + ' de '
        + materialization.plans.length + ' plano(s) draft: ' + (error instanceof Error ? error.message : String(error))
        + ' Não há transação ACID entre planos e ledger; inspecione o estado parcial com ledger gaps/alerts antes de prosseguir.');
    }
    if (output === 'json') {
      io.stdout(JSON.stringify({
        objective: decomposition.objective,
        workspace_id: decomposition.workspace_id,
        overall_risk_level: decomposition.overall_risk_level,
        total_steps: decomposition.total_steps,
        level_count: decomposition.level_count,
        levels: decomposition.levels,
        materialized: true,
        envelope_persisted: true,
        task_ids_minted: true,
        dispatch_authorized: false,
        atomic: false,
        task_ids_by_key: materialization.task_ids_by_key,
        steps: materialization.steps,
      }, null, 2) + '\n');
      return;
    }
    const lines = [
      'Materialização concluída (planos draft persistidos; nenhum dispatch):',
      'Objetivo: ' + decomposition.objective.replace(/\s+/g, ' ').trim(),
      'Workspace: ' + decomposition.workspace_id + ' | Risco geral: ' + decomposition.overall_risk_level
        + ' | Passos: ' + decomposition.total_steps + ' em ' + decomposition.level_count
        + (decomposition.level_count === 1 ? ' nível.' : ' níveis.'),
    ];
    for (let level = 0; level < decomposition.level_count; level += 1) {
      lines.push('Nível ' + level + ':');
      for (const step of materialization.steps.filter((item) => item.level === level)) {
        const declared = decomposition.steps.find((item) => item.key === step.key)!;
        lines.push('  - ' + step.key + ' -> ' + step.task_id + ' [draft · ' + step.risk_level + '] '
          + declared.objective.replace(/\s+/g, ' ').trim());
        lines.push('    depende de: ' + (step.dependencies.length > 0 ? step.dependencies.join(', ') : '-')
          + ' | perfil: ' + (step.logical_profile ?? '-')
          + ' | capability: ' + (step.capability ?? '-') + ' (' + step.capability_support + ')'
          + ' | custo: unverified | reserva: none');
      }
    }
    lines.push('Revise os planos draft e transicione para ready/queue somente pelo fluxo existente; esta materialização não despacha nada.');
    lines.push('Sem transação ACID entre planos e ledger: uma falha de I/O no meio pode deixar estado parcial, visível em ledger gaps/alerts.');
    io.stdout(lines.join('\n') + '\n');
    return;
  }
  if (output === 'json') {
    io.stdout(JSON.stringify(decomposition, null, 2) + '\n');
    return;
  }
  const lines = [
    'Decomposição proposta (somente leitura; nenhum envelope persistido, nenhum Task ID cunhado, nenhum dispatch):',
    'Objetivo: ' + decomposition.objective.replace(/\s+/g, ' ').trim(),
    'Workspace: ' + decomposition.workspace_id + ' | Risco geral: ' + decomposition.overall_risk_level
      + ' | Passos: ' + decomposition.total_steps + ' em ' + decomposition.level_count
      + (decomposition.level_count === 1 ? ' nível.' : ' níveis.'),
  ];
  for (let level = 0; level < decomposition.level_count; level += 1) {
    lines.push('Nível ' + level + ':');
    for (const step of decomposition.steps.filter((item) => item.level === level)) {
      lines.push('  - ' + step.key + ' [' + step.risk_level + '] ' + step.objective.replace(/\s+/g, ' ').trim());
      lines.push('    depende de: ' + (step.dependencies.length > 0 ? step.dependencies.join(', ') : '-')
        + ' | perfil: ' + (step.logical_profile ?? '-')
        + ' | capability: ' + (step.capability ?? '-') + ' (' + step.capability_support + ')'
        + ' | orçamento declarado: ' + step.budget.max_estimated_cost + ' ' + step.budget.currency
        + ' | custo: unverified | reserva: none');
    }
  }
  lines.push('Revise a proposta e crie cada passo depois pelo fluxo existente gubern plan; esta avaliação não cria tarefas.');
  io.stdout(lines.join('\n') + '\n');
}
// `plan revise <task-id>` (Frente 58, GUB-004): edita um único plano ainda
// `draft` pelos campos nomeados das opções de criação já existentes (mais
// `--objective`, nomeado porque o positional é o Task ID). Opções de campo
// simples no máximo uma vez; listas (`--accept`, `--depends-on`,
// `--constraint`, `--context-ref`) substituem o campo inteiro quando
// presentes — limpar uma lista para vazia não é expressível por estas
// opções e o campo é preservado quando a opção está ausente. Workspace,
// identidade, estado e `created_at` nunca são editáveis; nenhuma transição,
// reserva de orçamento ou dispatch acontece aqui.
async function revisePlan(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => !['config', 'output', 'objective', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on', 'max-cost', 'currency', 'timeout'].includes(key))) {
    throw new GubernError('plan revise aceita somente --config, --output json, --objective, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency e --timeout.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan revise aceita somente --output json.');
  }
  const taskId = args.positionals[1]!;
  if (!/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new GubernError('Task ID inválido.');
  }
  const editable = ['objective', 'risk', 'accept', 'constraint', 'context-ref', 'depends-on', 'max-cost', 'currency', 'timeout'];
  if (!editable.some((name) => args.options.has(name))) {
    throw new GubernError('Informe ao menos um campo editável com --objective, --risk, --accept, --constraint, --context-ref, --depends-on, --max-cost, --currency ou --timeout.');
  }
  const revision: TaskPlanRevision = {};
  const mutableRevision = revision as {
    objective?: string;
    risk_level?: string;
    acceptance_criteria?: string[];
    dependencies?: string[];
    constraints?: string[];
    context_refs?: string[];
    budget?: { max_estimated_cost?: number; currency?: string; max_runtime_seconds?: number };
  };
  const objective = option(args, 'objective');
  if (objective !== undefined) {
    if (!objective.trim()) throw new GubernError('--objective não pode ser vazio.');
    mutableRevision.objective = objective;
  }
  const risk = option(args, 'risk');
  if (risk !== undefined) mutableRevision.risk_level = validateRisk(risk);
  if (args.options.has('accept')) {
    const criteria = repeated(args, 'accept');
    if (criteria.length === 0 || criteria.some((item) => !item.trim())) {
      throw new GubernError('Informe ao menos um critério não vazio com --accept.');
    }
    mutableRevision.acceptance_criteria = criteria;
  }
  if (args.options.has('depends-on')) mutableRevision.dependencies = repeated(args, 'depends-on');
  if (args.options.has('constraint')) mutableRevision.constraints = repeated(args, 'constraint');
  if (args.options.has('context-ref')) mutableRevision.context_refs = repeated(args, 'context-ref');
  const maxCost = option(args, 'max-cost');
  const currencyOption = option(args, 'currency');
  const timeout = option(args, 'timeout');
  if (maxCost !== undefined || currencyOption !== undefined || timeout !== undefined) {
    const budget: { max_estimated_cost?: number; currency?: string; max_runtime_seconds?: number } = {};
    if (maxCost !== undefined) {
      const value = parseNumber(maxCost, 0, 'max-cost');
      if (value < 0) throw new GubernError('--max-cost precisa ser um número finito não negativo.');
      budget.max_estimated_cost = value;
    }
    if (currencyOption !== undefined) {
      const currency = currencyOption.toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new GubernError('--currency deve conter três letras.');
      budget.currency = currency;
    }
    if (timeout !== undefined) {
      const value = parseNumber(timeout, 1800, 'timeout');
      if (!Number.isInteger(value) || value < 1) throw new GubernError('--timeout precisa ser um inteiro positivo.');
      budget.max_runtime_seconds = value;
    }
    mutableRevision.budget = budget;
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const result = await reviseDraftTaskPlan(project.stateDirectory, taskId, mutableRevision);
  const current = result.current;
  await recordLocalEvent(project, {
    event_type: 'task.plan.revised',
    workspace_id: current.workspace_id,
    correlation_id: taskId,
    idempotency_key: 'task-plan-revised:' + taskId + ':' + current.updated_at,
    payload: {
      changed_fields: [...result.changed_fields],
      changed_field_count: result.changed_fields.length,
      risk_level: current.risk_level,
      acceptance_count: current.acceptance_criteria.length,
      dependency_count: current.dependencies.length,
    },
  }, io);
  if (output === 'json') {
    io.stdout(JSON.stringify(current, null, 2) + '\n');
    return;
  }
  io.stdout('Plano revisado: ' + taskId + '\n');
  io.stdout('Workspace: ' + current.workspace_id + ' | Risco: ' + current.risk_level + ' | Estado: draft\n');
  io.stdout('Campos alterados: ' + result.changed_fields.join(', ') + '\n');
  io.stdout('O plano revisado permanece draft; nenhuma transição, reserva ou dispatch foi executada.\n');
}
async function showPlanDag(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output' && key !== 'workspace')) {
    throw new GubernError('plan dag aceita somente --config, --output json e --workspace.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan dag aceita somente --output json.');
  }
  const workspaceId = option(args, 'workspace');
  if (workspaceId !== undefined && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspaceId)) {
    throw new GubernError('--workspace inválido para plan dag.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  if (workspaceId !== undefined) {
    const workspaces = await loadWorkspaces(project);
    if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
      throw new GubernError('Workspace não consta no registry configurado.');
    }
  }
  // `listTaskPlans` valida o grafo completo antes do filtro: um grafo
  // inválido fora do workspace filtrado continua falhando fechado.
  const allPlans = await listTaskPlans(project.stateDirectory);
  const plans = filterTaskPlans(allPlans, workspaceId !== undefined ? { workspace_id: workspaceId } : {});
  const dag = buildTaskPlanDag(plans);
  if (output === 'json') {
    io.stdout(JSON.stringify(dag, null, 2) + '\n');
    return;
  }
  if (dag.total_tasks === 0) {
    io.stdout(workspaceId !== undefined && allPlans.length > 0
      ? 'Nenhuma tarefa corresponde ao filtro.\nO plano DAG está vazio; nenhuma execução ou dispatch foi iniciado.\n'
      : 'Nenhuma tarefa persistida.\nO plano DAG está vazio; nenhuma execução ou dispatch foi iniciado.\n');
    return;
  }
  const lines = ['Plano DAG (somente leitura; nenhuma execução ou dispatch):'];
  for (let level = 0; level < dag.level_count; level += 1) {
    const ids = dag.levels[level]!;
    lines.push('Nível ' + level + ' (' + ids.length + (ids.length === 1 ? ' tarefa' : ' tarefas') + '):');
    for (const node of dag.nodes.filter((item) => item.level === level)) {
      const objective = node.objective.replace(/\s+/g, ' ').trim();
      lines.push('  - ' + node.task_id + ' [' + node.workspace_id + ' · ' + node.status + ' · ' + node.risk_level + '] ' + objective);
      lines.push('    depende de: ' + (node.dependencies.length > 0 ? node.dependencies.join(', ') : '-'));
      lines.push('    bloqueado por: ' + (node.blocked_by.length > 0 ? node.blocked_by.join(', ') : '-'));
    }
  }
  lines.push('Total: ' + dag.total_tasks + (dag.total_tasks === 1 ? ' tarefa' : ' tarefas') + ' em ' + dag.level_count + (dag.level_count === 1 ? ' nível.' : ' níveis.'));
  io.stdout(lines.join('\n') + '\n');
}
// `plan risk <task-id>` (Frente 64, GUB-004): diagnóstico somente leitura
// dos riscos estruturais de um plano persistido (ver docs/20). Núcleo puro
// em `buildTaskPlanRisk`; aqui somente opções fechadas, leitura validada
// (`listTaskPlans` valida envelopes e grafo antes de qualquer saída) e
// formatação — nenhuma escrita, transição, reserva ou dispatch.
async function showPlanRisk(args: ParsedArgs, io: CliIO): Promise<void> {
  if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
    throw new GubernError('plan risk aceita somente --config e --output json.');
  }
  const output = option(args, 'output');
  if (output !== undefined && output !== 'json') {
    throw new GubernError('plan risk aceita somente --output json.');
  }
  const taskId = args.positionals[1]!;
  if (!/^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new GubernError('Task ID inválido.');
  }
  const project = await loadProject(io.cwd, option(args, 'config'));
  await assertStateInsideProjectReadOnly(project);
  const plans = await listTaskPlans(project.stateDirectory);
  const risk = buildTaskPlanRisk(plans, taskId, new Date());
  if (output === 'json') {
    io.stdout(JSON.stringify(risk, null, 2) + '\n');
    return;
  }
  const lines = [
    'Análise de risco do plano (somente leitura; nenhuma transição, reserva ou dispatch):',
    'Tarefa: ' + risk.task_id,
    'Workspace: ' + risk.workspace_id + ' | Estado: ' + risk.status + ' | Risco: ' + risk.risk_level,
    'Referência: ' + risk.reference_at,
    'Bloqueado por: ' + (risk.blocked_by.length > 0 ? risk.blocked_by.join(', ') : '-'),
    'Achados: ' + risk.counts.total + ' (bloqueantes: ' + risk.counts.blocking + ', avisos: ' + risk.counts.warning + ')',
  ];
  if (risk.findings.length === 0) lines.push('Nenhum achado estrutural.');
  for (const finding of risk.findings) {
    lines.push('  - [' + finding.severity + '] ' + finding.code + ': ' + finding.message);
  }
  lines.push('Achados são diagnóstico local e não autorizam execução; o teto de custo declarado permanece unverified e nenhuma reserva foi feita.');
  io.stdout(lines.join('\n') + '\n');
}
export async function runCli(
  argv: string[],
  overrides: Partial<CliIO> = {},
  createRuntimeAdapter: () => RuntimeAdapter = () => new SandboxedNdjsonRuntimeAdapter(),
): Promise<number> {
  const io: CliIO = {
    cwd: overrides.cwd ?? process.cwd(),
    env: overrides.env ?? process.env,
    stdout: overrides.stdout ?? ((value) => process.stdout.write(value)),
    stderr: overrides.stderr ?? ((value) => process.stderr.write(value)),
    ...(overrides.signal ? { signal: overrides.signal } : {}),
    ...(overrides.onListening ? { onListening: overrides.onListening } : {}),
  };
  try {
    if (argv.length === 0 || argv.includes('--help') || argv[0] === 'help') { io.stdout(HELP); return 0; }
    if (argv[0] === '--version' || argv[0] === '-V') { io.stdout('gubern ' + VERSION + '\n'); return 0; }
    const command = argv[0];
    const args = parseArgs(argv.slice(1));
    if (command === 'init') {
      if (args.positionals.length > 0 || [...args.options.keys()].some((key) => key !== 'directory')) {
        throw new GubernError('init aceita somente --directory.');
      }
      await initialize(option(args, 'directory') ?? io.cwd, io); return 0;
    }
    if (command === 'doctor') {
      if (args.positionals.length || [...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
        throw new GubernError('doctor aceita somente --config e --output json.');
      }
      const output = option(args, 'output');
      if (output !== undefined && output !== 'json') {
        throw new GubernError('doctor aceita somente --output json.');
      }
      await doctor(option(args, 'config'), io, output);
      return 0;
    }
    if (command === 'status') { await statusCommand(args, io); return 0; }
    if (command === 'coherence') { await coherenceCommand(args, io); return 0; }
    if (command === 'workspace' && args.positionals.join(' ') === 'list') {
      if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
        throw new GubernError('workspace list aceita somente --config e --output json.');
      }
      await listWorkspaces(option(args, 'config'), io, jsonOutputOption(args, 'workspace list'));
      return 0;
    }
    if (command === 'workspace' && args.positionals[0] === 'inspect' && args.positionals.length === 2) {
      if ([...args.options.keys()].some((key) => key !== 'config')) {
        throw new GubernError('workspace inspect aceita somente --config.');
      }
      await inspectWorkspace(args.positionals[1]!, option(args, 'config'), io);
      return 0;
    }
    if (command === 'workspace' && args.positionals[0] === 'context' && args.positionals.length === 2) {
      if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'file')) {
        throw new GubernError('workspace context aceita somente --config e --file.');
      }
      await retrieveWorkspace(args.positionals[1]!, repeated(args, 'file'), option(args, 'config'), io);
      return 0;
    }
    if (command === 'workspace' && args.positionals[0] === 'validate' && args.positionals.length === 2) {
      if ([...args.options.keys()].some((key) => key !== 'config' && key !== 'output')) {
        throw new GubernError('workspace validate aceita somente --config e --output json.');
      }
      await validateWorkspace(args.positionals[1]!, option(args, 'config'), io, jsonOutputOption(args, 'workspace validate'));
      return 0;
    }
    if (command === 'ledger') { await ledgerCommand(args, io); return 0; }
    if (command === 'alerts') { await alertsCommand(args, io); return 0; }
    if (command === 'briefing') { await briefingCommand(args, io); return 0; }
    if (command === 'org-view') { await orgViewCommand(args, io); return 0; }
    if (command === 'worktree') { await manageWorktree(args, io); return 0; }
    if (command === 'task') { await manageTasks(args, io); return 0; }
    if (command === 'runner') { await runnerCommand(args, io); return 0; }
    if (command === 'gate') { await gateCommand(args, io); return 0; }
    if (command === 'report') { await reportCommand(args, io); return 0; }
    if (command === 'review') { await reviewCommand(args, io); return 0; }
    if (command === 'skill') { await skillCommand(args, io); return 0; }
    if (command === 'connector') { await connectorCommand(args, io); return 0; }
    if (command === 'agent' || command === 'routine' || command === 'memory' || command === 'vault' || command === 'ceo' || command === 'delegation') { await governanceCommand(command, args, io, createRuntimeAdapter); return 0; }
    if (command === 'integration') { await integrationCommand(args, io); return 0; }
    if (command === 'route') { await routeCommand(args, io); return 0; }
    if (command === 'bridge') { await contextBridgeCommand(args, io); return 0; }
    if (command === 'runtime') { await runtimeCommand(args, io, createRuntimeAdapter); return 0; }
    if (command === 'recovery') { await recoveryCommand(args, io); return 0; }
    if (command === 'plan') {
      // As formas exatas ["list"], ["show", <task-id>], ["dag"],
      // ["risk", <task-id>], ["decompose"] e ["revise", <task-id>] são
      // comandos de plano (leitura, salvo `decompose --apply` e a edição
      // `draft` de `revise`); qualquer outro positional continua sendo o
      // objetivo de criação do plano.
      if (args.positionals.length === 1 && args.positionals[0] === 'list') { await listPlanEnvelopes(args, io); return 0; }
      if (args.positionals.length === 1 && args.positionals[0] === 'dag') { await showPlanDag(args, io); return 0; }
      if (args.positionals.length === 1 && args.positionals[0] === 'decompose') { await decomposePlan(args, io); return 0; }
      if (args.positionals.length === 2 && args.positionals[0] === 'show') { await showPlanEnvelope(args, io); return 0; }
      if (args.positionals.length === 2 && args.positionals[0] === 'revise') { await revisePlan(args, io); return 0; }
      if (args.positionals.length === 2 && args.positionals[0] === 'risk') { await showPlanRisk(args, io); return 0; }
      await makePlan(args, io);
      return 0;
    }
    throw new GubernError('Comando desconhecido ou uso inválido. Execute gubern --help.');
  } catch (error) {
    io.stderr('Erro: ' + publicErrorMessage(error) + '\n');
    return 1;
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked && import.meta.url === pathToFileURL(invoked).href) {
  runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
