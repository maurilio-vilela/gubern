import type { ExecutionReport } from './execution-report.js';
import type { GateCheckRecord } from './gate-registry.js';
import type { ReviewRecord } from './review-adapter.js';
import type { TaskPlan } from './task-scheduler.js';

// Local integration evidence evaluation (GUB-009/GUB-010): pure and
// deterministic over already-validated persisted records. It only ever
// blocks or reports missing evidence; it never authorizes integration,
// never transitions the task and never touches branches. See docs/47.

export type IntegrationVerdict = 'blocked' | 'incomplete' | 'no_impeding_evidence';

export interface IntegrationEvaluation {
  readonly task_id: string;
  readonly workspace_id: string;
  readonly risk_level: string;
  readonly task_status: string;
  readonly verdict: IntegrationVerdict;
  readonly reasons: readonly string[];
  readonly gate_check_id: string | null;
  readonly gate_check_status: string | null;
  readonly gate_check_started_at: string | null;
  readonly required_gate_count: number;
  readonly failed_required_gate_ids: readonly string[];
  readonly failed_optional_gate_ids: readonly string[];
  readonly review_id: string | null;
  readonly review_status: string | null;
  readonly review_started_at: string | null;
  readonly blocking_finding_ids: readonly string[];
  readonly report_id: string | null;
  readonly gate_snapshot_binding: 'unavailable';
  readonly integration_authorized: false;
}

export interface IntegrationEvidenceInput {
  readonly plan: TaskPlan;
  readonly gateChecks: readonly GateCheckRecord[];
  readonly reviews: readonly ReviewRecord[];
  readonly reports: readonly ExecutionReport[];
}

const BLOCKED_REASONS = new Set([
  'cross_workspace_evidence',
  'gate_check_workspace_mismatch',
  'gate_check_inconsistent',
  'required_gate_failed',
  'review_workspace_mismatch',
  'review_inconsistent',
  'blocking_review_findings',
  'reviewed_report_mismatch',
]);

function latest<T>(
  records: readonly T[],
  timeOf: (record: T) => string,
  idOf: (record: T) => string,
): T | undefined {
  let best: T | undefined;
  for (const record of records) {
    if (best === undefined) { best = record; continue; }
    const time = timeOf(record);
    const bestTime = timeOf(best);
    if (time > bestTime || (time === bestTime && idOf(record) > idOf(best))) best = record;
  }
  return best;
}

export function evaluateIntegrationEvidence(input: IntegrationEvidenceInput): IntegrationEvaluation {
  const { plan } = input;
  const reasons: string[] = [];
  const add = (code: string): void => { if (!reasons.includes(code)) reasons.push(code); };

  if (plan.status !== 'queued') add('task_not_queued');

  const gateChecks = input.gateChecks.filter((record) => record.task_id === plan.task_id);
  const reviews = input.reviews.filter((record) => record.task_id === plan.task_id);
  const reports = input.reports.filter((record) => record.task_id === plan.task_id);
  if (gateChecks.some((record) => record.workspace_id !== plan.workspace_id)
    || reviews.some((record) => record.workspace_id !== plan.workspace_id)
    || reports.some((record) => record.workspace_id !== plan.workspace_id)) {
    add('cross_workspace_evidence');
  }

  const gate = latest(gateChecks, (record) => record.started_at, (record) => record.check_id);
  const failedRequired: string[] = [];
  const failedOptional: string[] = [];
  if (!gate) {
    add('missing_gate_check');
  } else {
    if (gate.workspace_id !== plan.workspace_id) add('gate_check_workspace_mismatch');
    for (const item of gate.gates) {
      if (item.status === 'completed') continue;
      (item.required ? failedRequired : failedOptional).push(item.gate_id);
    }
    failedRequired.sort();
    failedOptional.sort();
    if (gate.gates.length === 0) add('missing_gate_evidence');
    if (gate.status === 'running') {
      add('gate_check_running');
    } else {
      const inconsistent = gate.finished_at === undefined
        || gate.finished_at < gate.started_at
        || (gate.status === 'passed' && failedRequired.length > 0)
        || (gate.status === 'failed' && failedRequired.length === 0);
      if (inconsistent) add('gate_check_inconsistent');
      if (failedRequired.length > 0) add('required_gate_failed');
    }
  }

  const review = latest(reviews, (record) => record.started_at, (record) => record.review_id);
  const blockingFindings: string[] = [];
  let reviewedReport: ExecutionReport | undefined;
  if (!review) {
    add('missing_review');
  } else {
    if (review.workspace_id !== plan.workspace_id) add('review_workspace_mismatch');
    if (review.status !== 'completed') {
      add('review_not_completed');
    } else {
      if (review.finished_at === undefined || review.finished_at < review.started_at) {
        add('review_inconsistent');
      }
      blockingFindings.push(...review.findings.filter((finding) => finding.blocking).map((finding) => finding.finding_id));
      blockingFindings.sort();
      if (blockingFindings.length > 0) add('blocking_review_findings');
      reviewedReport = input.reports.find((record) => record.report_id === review.report_id);
      if (!reviewedReport) {
        add('reviewed_report_missing');
      } else if (reviewedReport.task_id !== plan.task_id || reviewedReport.workspace_id !== plan.workspace_id) {
        add('reviewed_report_mismatch');
      } else {
        const newestReport = latest(reports, (record) => record.generated_at, (record) => record.report_id);
        if (newestReport !== undefined && newestReport.report_id !== reviewedReport.report_id) {
          add('review_superseded_by_newer_report');
        }
        if (gate && gate.started_at < reviewedReport.generated_at) {
          add('gate_check_predates_reviewed_report');
        }
      }
    }
  }

  const verdict: IntegrationVerdict = reasons.some((code) => BLOCKED_REASONS.has(code))
    ? 'blocked'
    : reasons.length > 0 ? 'incomplete' : 'no_impeding_evidence';

  return {
    task_id: plan.task_id,
    workspace_id: plan.workspace_id,
    risk_level: plan.risk_level,
    task_status: plan.status,
    verdict,
    reasons,
    gate_check_id: gate?.check_id ?? null,
    gate_check_status: gate?.status ?? null,
    gate_check_started_at: gate?.started_at ?? null,
    required_gate_count: gate?.gates.filter((item) => item.required).length ?? 0,
    failed_required_gate_ids: failedRequired,
    failed_optional_gate_ids: failedOptional,
    review_id: review?.review_id ?? null,
    review_status: review?.status ?? null,
    review_started_at: review?.started_at ?? null,
    blocking_finding_ids: blockingFindings,
    report_id: reviewedReport?.report_id ?? null,
    gate_snapshot_binding: 'unavailable',
    integration_authorized: false,
  };
}
