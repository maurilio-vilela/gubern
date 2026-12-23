import { randomUUID } from 'node:crypto';
import {
  GubernError, assertStateInsideProjectReadOnly, ensureStateInsideProject, clockToleranceOption, loadProject,
  loadWorkspaces, option, parseNumber, recordLocalEvent, repeated, requireText, resolveWorkspace, validateRisk,
  type CliIO, type ParsedArgs, type Workspace,
} from '../cli-shared.js';
import { authorizeContextBridgeRead, authorizeContextBridgeWorkRequestComment, authorizeContextBridgeWorkRequestCommentRead, authorizeContextBridgeWorkRequestCreate, authorizeContextBridgeWorkRequestPlan, authorizeContextBridgeWorkRequestPlanRead, authorizeContextBridgeWorkRequestRead, authorizeContextBridgeWorkRequestReview, authorizeContextBridgeWorkRequestReviewRead, loadContextBridgeAccess, type ContextBridgePermission } from '../context-bridge-access.js';
import { describePublishedClock, readPublishedCapabilities, readPublishedMetrics } from '../context-bridge.js';
import { assertContextBridgeWorkRequestNotExpiredAt, assertContextBridgeWorkRequestPlanLinkMatches, buildContextBridgeWorkRequest, buildContextBridgeWorkRequestPlan, commentContextBridgeWorkRequest, CONTEXT_BRIDGE_WORK_REQUEST_COMMENTED_EVENT_TYPE, CONTEXT_BRIDGE_WORK_REQUEST_EVENT_TYPE, CONTEXT_BRIDGE_WORK_REQUEST_MAX_TTL_SECONDS, CONTEXT_BRIDGE_WORK_REQUEST_PLAN_CREATED_EVENT_TYPE, CONTEXT_BRIDGE_WORK_REQUEST_REVIEWED_EVENT_TYPE, contextBridgeWorkRequestExpiredAt, contextBridgeWorkRequestFingerprint, createContextBridgeWorkRequest, createContextBridgeWorkRequestPlan, listContextBridgeWorkRequestComments, listContextBridgeWorkRequestPlans, listContextBridgeWorkRequestReviews, listContextBridgeWorkRequests, reviewContextBridgeWorkRequest, selectAcceptedContextBridgeWorkRequest, selectContextBridgeWorkRequestCommentsForPair, selectContextBridgeWorkRequestDecisionForPair, selectContextBridgeWorkRequestPlanLinkForPair, selectContextBridgeWorkRequestsForPair, validateContextBridgeWorkRequestComment, validateContextBridgeWorkRequestDecision, validateContextBridgeWorkRequestTitle } from '../context-bridge-work-request.js';
import { MAX_CLOCK_TOLERANCE_SECONDS } from '../producer-clock.js';
import { appendLedgerEvent } from '../event-ledger.js';
import { getTaskPlan, listTaskPlans, saveNewTaskPlan, validateTaskEnvelope, type TaskPlan } from '../task-scheduler.js';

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

export async function contextBridgeCommand(args: ParsedArgs, io: CliIO): Promise<void> {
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
