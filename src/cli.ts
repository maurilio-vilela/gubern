#!/usr/bin/env node
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import {
  GubernError, TASK_ID_PATTERN, assertStateInsideProjectReadOnly, ensureStateInsideProject,
  isRecord, jsonOutputOption, loadProject, loadTaskPlan, loadWorkspaces, option, parseNumber,
  clockToleranceOption, parseHistoryFilters, publicErrorMessage, recordLocalEvent, repeated, requireText, resolveTaskWorkspace, selectHistory, workspaceStatus,
  resolveWorkspace, validateRisk, loadRecoveryDiagnosis, pendingRecoveryEntries,
  type CliIO, type ParsedArgs, type ProjectConfig, type RecoveryEntry, type Workspace,
} from './cli-shared.js';
import {
  decomposePlan, listPlanEnvelopes, makePlan, revisePlan, showPlanDag, showPlanEnvelope, showPlanRisk,
} from './commands/plan.js';
import { manageTasks } from './commands/task.js';
import { gateCommand } from './commands/gate.js';
import { reviewCommand } from './commands/review.js';
import { integrationCommand } from './commands/integration.js';
import { manageWorktree } from './commands/worktree.js';
import { recoveryCommand } from './commands/recovery.js';
import { runnerCommand } from './commands/runner.js';
import { runtimeCommand } from './commands/runtime.js';
import { doctor } from './commands/doctor.js';
import { ledgerCommand } from './commands/ledger.js';
import { alertsCommand } from './commands/alerts.js';
import { statusCommand } from './commands/status.js';
import { reportCommand } from './commands/report.js';
import { connectorCommand } from './commands/connector.js';
import { contextBridgeCommand } from './commands/bridge.js';
import { governanceCommand } from './commands/governance.js';
import { briefingCommand } from './commands/briefing.js';
import { orgViewCommand } from './commands/org-view.js';
import { coherenceCommand } from './commands/coherence.js';
import { listWorkspaces, validateWorkspace, inspectWorkspace, retrieveWorkspace } from './commands/workspace.js';
import { skillCommand } from './commands/skill.js';
import { routeCommand } from './commands/route.js';
import { initialize } from './commands/init.js';
import { createGateCheckId, filterQualityGates, listGateCheckRecords, loadQualityGates, saveGateCheckRecord, type GateCheckItem, type GateCheckRecord } from './gate-registry.js';
import { collectExecutionReport, executionReportFingerprint, executionReportSnapshotFingerprint, listExecutionReports, readExecutionReport, saveExecutionReport } from './execution-report.js';
import { evaluateIntegrationEvidence } from './integration-evaluation.js';
import { assertIndependentReviewer, buildReviewRequest, createInitialReviewRecord, createReviewId, createReviewRecord, listReviewRecords, parseReviewResult, readReviewRecord, saveReviewRecord } from './review-adapter.js';
import { filterReviewerProfiles, loadReviewerProfiles } from './review-registry.js';
import { filterSkillEntries, loadSkillRegistry } from './skill-registry.js';
import { computeSkillDigest } from './skill-integrity.js';
import { loadConnectorRegistry } from './connector-registry.js';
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
// ADR-0053 Fase 0: tolerância de relógio é escolha explícita do avaliador;
// ausente = clock_unverified em toda projeção (sem default universal).
// `doctor --output json` (GUB-017, Frente 74) é projeção somente leitura dos
// mesmos valores impressos no texto padrão — sem segunda inspeção de estado,
// sem campos derivados novos além dos totais já exibidos/truncados no texto e
// com o marcador `read_only` dos comandos irmãos. O dispatch valida a opção
// antes de qualquer leitura/impressão; a saída texto permanece byte-idêntica.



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

// Frente 95 (GUB-017): leitura de sessão para os escritores de runtime
// antes de preparar o estado. Estado ausente (`realpath` ENOENT) vira o
// mesmo diagnóstico de sessão não encontrada, sem criar `.gubern/`;
// formato inválido e demais erros propagam como antes.


// `integration evaluate` é somente leitura (fatias locais do GUB-009/
// GUB-010): combina os registros já persistidos de gate checks, reviews e
// relatórios pelo avaliador puro de `integration-evaluation.ts` e falha
// fechada (exit não-zero) quando há evidência impeditiva ou ausente. Não
// executa gates/review, não transiciona a tarefa, não toca branches e
// nunca autoriza integração; ver docs/47.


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
