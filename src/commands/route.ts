import { join, resolve } from 'node:path';
import { GubernError, TASK_ID_PATTERN, assertStateInsideProjectReadOnly, ensureStateInsideProject, jsonOutputOption, loadProject, option, recordLocalEvent, type CliIO, type ParsedArgs } from '../cli-shared.js';
import { loadModelRoutingConfig } from '../model-routing.js';
import { resolveLogicalRoute } from '../route-resolution.js';
import { ROUTE_BUDGET_RESERVATION_MAX_TTL_SECONDS, ROUTE_CONSUMPTION_EVENT_TYPE, ROUTE_REFUND_EVENT_TYPE, ROUTE_RELEASE_EVENT_TYPE, ROUTE_RESERVATION_EVENT_TYPE, buildRouteBudgetConsumption, buildRouteBudgetRefund, buildRouteBudgetRelease, buildRouteBudgetReservation, buildRouteBudgetStatus, consumeRouteBudget, listRouteBudgetConsumptions, listRouteBudgetRefunds, listRouteBudgetReleases, listRouteBudgetReservations, refundRouteBudget, releaseRouteBudget, reserveRouteBudget, routeBudgetReservationId } from '../route-budget-reservation.js';
import { getTaskPlan } from '../task-scheduler.js';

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

export async function routeCommand(args: ParsedArgs, io: CliIO): Promise<void> {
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
