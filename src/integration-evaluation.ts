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

const INVALID_PLAN_MESSAGE = 'Plano inválido para avaliação de integração.';
const INVALID_EVIDENCE_MESSAGE = 'Evidência inválida para avaliação de integração.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Coleção por índice: não-lista, buraco esparso ou entrada não-objeto é
// estruturalmente impossível e falha fechada com erro estável — nunca
// `TypeError` cru, descarte silencioso de buraco nem leitura de propriedade
// de `null`. Só registros da tarefa entram na avaliação.
function matchingRecords<T extends { readonly task_id: string }>(
  records: readonly T[],
  taskId: string,
): T[] {
  if (!Array.isArray(records)) throw new Error(INVALID_EVIDENCE_MESSAGE);
  const matched: T[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!isRecord(record)) throw new Error(INVALID_EVIDENCE_MESSAGE);
    if (record.task_id === taskId) matched.push(record as T);
  }
  return matched;
}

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
  const rawInput: unknown = input;
  if (!isRecord(rawInput) || !isRecord(rawInput.plan)
    || typeof rawInput.plan.task_id !== 'string' || typeof rawInput.plan.workspace_id !== 'string'
    || typeof rawInput.plan.status !== 'string' || typeof rawInput.plan.risk_level !== 'string') {
    throw new Error(INVALID_PLAN_MESSAGE);
  }
  const plan = rawInput.plan as TaskPlan;
  const reasons: string[] = [];
  const add = (code: string): void => { if (!reasons.includes(code)) reasons.push(code); };

  if (plan.status !== 'queued') add('task_not_queued');

  const gateChecks = matchingRecords(input.gateChecks, plan.task_id);
  const reviews = matchingRecords(input.reviews, plan.task_id);
  const reports = matchingRecords(input.reports, plan.task_id);
  // Instantes projetados e comparados (seleção do mais novo, ordens e
  // campos da saída) precisam ser strings exatas: número/objeto forjado nem
  // compara lexicograficamente nem sai no resultado como mentira de tipo.
  for (const record of gateChecks) {
    if (typeof record.started_at !== 'string'
      || (record.finished_at !== undefined && typeof record.finished_at !== 'string')) {
      throw new Error(INVALID_EVIDENCE_MESSAGE);
    }
  }
  for (const record of reviews) {
    if (typeof record.started_at !== 'string'
      || (record.finished_at !== undefined && typeof record.finished_at !== 'string')) {
      throw new Error(INVALID_EVIDENCE_MESSAGE);
    }
  }
  for (const record of reports) {
    if (typeof record.report_id !== 'string' || typeof record.generated_at !== 'string') {
      throw new Error(INVALID_EVIDENCE_MESSAGE);
    }
  }
  if (gateChecks.some((record) => record.workspace_id !== plan.workspace_id)
    || reviews.some((record) => record.workspace_id !== plan.workspace_id)
    || reports.some((record) => record.workspace_id !== plan.workspace_id)) {
    add('cross_workspace_evidence');
  }

  const gate = latest(gateChecks, (record) => record.started_at, (record) => record.check_id);
  let failedRequired: string[] = [];
  let failedOptional: string[] = [];
  if (!gate) {
    add('missing_gate_check');
  } else {
    if (typeof gate.check_id !== 'string' || typeof gate.status !== 'string' || !Array.isArray(gate.gates)) {
      throw new Error(INVALID_EVIDENCE_MESSAGE);
    }
    if (gate.workspace_id !== plan.workspace_id) add('gate_check_workspace_mismatch');
    for (let index = 0; index < gate.gates.length; index += 1) {
      const item = gate.gates[index];
      if (!isRecord(item) || typeof item.gate_id !== 'string' || typeof item.required !== 'boolean') {
        throw new Error(INVALID_EVIDENCE_MESSAGE);
      }
      if (item.status === 'completed') continue;
      (item.required ? failedRequired : failedOptional).push(item.gate_id);
    }
    failedRequired = [...new Set(failedRequired)].sort();
    failedOptional = [...new Set(failedOptional)].sort();
    if (gate.gates.length === 0) add('missing_gate_evidence');
    if (gate.status === 'running') {
      add('gate_check_running');
    } else {
      // Status fora do conjunto dos produtores (`running|passed|failed`) é
      // registro inconsistente e bloqueia — nunca "sem evidência impeditiva".
      const inconsistent = (gate.status !== 'passed' && gate.status !== 'failed')
        || gate.finished_at === undefined
        || gate.finished_at < gate.started_at
        || (gate.status === 'passed' && failedRequired.length > 0)
        || (gate.status === 'failed' && failedRequired.length === 0);
      if (inconsistent) add('gate_check_inconsistent');
      if (failedRequired.length > 0) add('required_gate_failed');
    }
  }

  const review = latest(reviews, (record) => record.started_at, (record) => record.review_id);
  let blockingFindings: string[] = [];
  let reviewedReport: ExecutionReport | undefined;
  if (!review) {
    add('missing_review');
  } else {
    if (typeof review.review_id !== 'string' || typeof review.status !== 'string') {
      throw new Error(INVALID_EVIDENCE_MESSAGE);
    }
    if (review.workspace_id !== plan.workspace_id) add('review_workspace_mismatch');
    if (review.status !== 'completed') {
      add('review_not_completed');
    } else {
      if (review.finished_at === undefined || review.finished_at < review.started_at) {
        add('review_inconsistent');
      }
      if (!Array.isArray(review.findings)) throw new Error(INVALID_EVIDENCE_MESSAGE);
      for (let index = 0; index < review.findings.length; index += 1) {
        const finding = review.findings[index];
        if (!isRecord(finding) || typeof finding.finding_id !== 'string' || typeof finding.blocking !== 'boolean') {
          throw new Error(INVALID_EVIDENCE_MESSAGE);
        }
        if (finding.blocking) blockingFindings.push(finding.finding_id);
      }
      blockingFindings = [...new Set(blockingFindings)].sort();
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
