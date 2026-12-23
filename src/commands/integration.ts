import { join } from 'node:path';
import { listGateCheckRecords } from '../gate-registry.js';
import { listExecutionReports } from '../execution-report.js';
import { evaluateIntegrationEvidence } from '../integration-evaluation.js';
import { listReviewRecords } from '../review-adapter.js';
import { getTaskPlan } from '../task-scheduler.js';
import {
  GubernError,
  TASK_ID_PATTERN,
  assertStateInsideProjectReadOnly,
  loadProject,
  option,
  type CliIO,
  type ParsedArgs,
} from '../cli-shared.js';

/** Comando `integration` da CLI local (movido de `src/cli.ts` na C9-11, sem mudança de comportamento). */

export async function integrationCommand(args: ParsedArgs, io: CliIO): Promise<void> {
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
