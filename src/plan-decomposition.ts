import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import type { LogicalModelRoute } from './model-routing.js';
import { TASK_ENVELOPE_RISK_LEVELS, validateTaskEnvelope, type TaskPlan, type TaskPlanBudget } from './task-scheduler.js';

// Structured plan decomposition proposal (GUB-004, local slice): a pure,
// fail-closed evaluator over an operator-supplied structured proposal. Steps
// keep symbolic keys (never Task IDs), dependencies are by key, and evaluation
// alone persists nothing, mints no envelope and dispatches nothing. Only the
// explicit materialization builder below (`--apply` in the CLI) turns an
// already-evaluated proposal into `draft` TaskPlan envelopes — still without
// transitions, provider/model selection or dispatch (see docs/20). A logical
// profile per step, when present, is resolved against the already-validated
// local catalog only for its capability and policy flags, always
// `unverified` (see docs/29); no concrete provider/model is selected.
// Free-text/auto decomposition is out of scope and never simulated.

const MAX_PROPOSAL_BYTES = 256 * 1024;
const MAX_STEPS = 100;
const MAX_DEPENDENCIES = 100;
const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const STEP_KEY_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const PROFILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const RISK_LEVELS = new Set<string>(TASK_ENVELOPE_RISK_LEVELS);
const RISK_ORDER: readonly string[] = TASK_ENVELOPE_RISK_LEVELS;
const ALLOWED_BUDGET_KEYS = new Set(['max_estimated_cost', 'currency', 'max_runtime_seconds', 'max_model_calls']);
const ALLOWED_TOP_KEYS = new Set(['version', 'objective', 'workspace_id', 'steps']);
const ALLOWED_STEP_KEYS = new Set([
  'key', 'objective', 'dependencies', 'risk_level', 'acceptance_criteria', 'budget', 'logical_profile',
]);

export interface PlanDecompositionStep {
  readonly key: string;
  readonly objective: string;
  readonly dependencies: readonly string[];
  readonly risk_level: string;
  readonly acceptance_criteria: readonly string[];
  readonly budget: TaskPlanBudget;
  readonly logical_profile: string | null;
}

export interface PlanDecompositionProposal {
  readonly version: 1;
  readonly objective: string;
  readonly workspace_id: string;
  readonly steps: readonly PlanDecompositionStep[];
}

export interface PlanDecompositionStepProposal {
  readonly key: string;
  readonly objective: string;
  readonly dependencies: readonly string[];
  readonly level: number;
  readonly risk_level: string;
  readonly acceptance_criteria: readonly string[];
  readonly budget: TaskPlanBudget & {
    readonly cost_verification: 'unverified';
    readonly reservation: 'none';
  };
  readonly logical_profile: string | null;
  readonly capability: string | null;
  readonly capability_support: 'unverified' | 'absent';
  readonly require_independent_review: boolean | null;
  readonly require_different_runtime_or_model: boolean | null;
}

export interface PlanDecomposition {
  readonly objective: string;
  readonly workspace_id: string;
  readonly overall_risk_level: string;
  readonly total_steps: number;
  readonly level_count: number;
  readonly levels: readonly (readonly string[])[];
  readonly steps: readonly PlanDecompositionStepProposal[];
  readonly dispatch_authorized: false;
  readonly envelope_persisted: false;
  readonly task_ids_minted: false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error('Proposta de decomposição inválida: ' + message);
}

function nonEmptyText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(label + ' deve ser um texto não vazio.');
  return value;
}

function parseBudget(budget: unknown, label: string): TaskPlanBudget {
  if (!isRecord(budget)) fail(label + '.budget deve ser um objeto.');
  for (const key of Object.keys(budget)) {
    if (!ALLOWED_BUDGET_KEYS.has(key)) fail(label + '.budget contém campo desconhecido ' + JSON.stringify(key) + '.');
  }
  for (const key of ['max_estimated_cost', 'currency', 'max_runtime_seconds']) {
    if (budget[key] === undefined) fail(label + '.budget exige max_estimated_cost, currency e max_runtime_seconds.');
  }
  if (typeof budget.max_estimated_cost !== 'number' || !Number.isFinite(budget.max_estimated_cost) || budget.max_estimated_cost < 0) {
    fail(label + '.budget.max_estimated_cost deve ser um número finito não negativo.');
  }
  if (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency)) {
    fail(label + '.budget.currency deve conter exatamente três letras maiúsculas.');
  }
  if (typeof budget.max_runtime_seconds !== 'number' || !Number.isInteger(budget.max_runtime_seconds) || budget.max_runtime_seconds < 1) {
    fail(label + '.budget.max_runtime_seconds deve ser um inteiro positivo.');
  }
  if (budget.max_model_calls !== undefined
    && (typeof budget.max_model_calls !== 'number' || !Number.isInteger(budget.max_model_calls) || budget.max_model_calls < 1)) {
    fail(label + '.budget.max_model_calls deve ser um inteiro positivo.');
  }
  return {
    max_estimated_cost: budget.max_estimated_cost,
    currency: budget.currency,
    max_runtime_seconds: budget.max_runtime_seconds,
    ...(budget.max_model_calls === undefined ? {} : { max_model_calls: budget.max_model_calls }),
  };
}

function parseStep(value: unknown, index: number): PlanDecompositionStep {
  const label = 'steps[' + index + ']';
  if (!isRecord(value)) fail(label + ' deve ser um objeto.');
  for (const key of Object.keys(value)) {
    if (!ALLOWED_STEP_KEYS.has(key)) fail(label + ' contém campo desconhecido ' + JSON.stringify(key) + '.');
  }
  for (const key of ['key', 'objective', 'risk_level', 'acceptance_criteria', 'budget']) {
    if (value[key] === undefined) fail(label + ' exige o campo ' + key + '.');
  }
  if (typeof value.key !== 'string' || !STEP_KEY_PATTERN.test(value.key)) {
    fail(label + '.key deve ser uma chave simbólica estável (minúscula, dígitos e hífens).');
  }
  const key = value.key;
  const objective = nonEmptyText(value.objective, label + '.objective');
  if (typeof value.risk_level !== 'string' || !RISK_LEVELS.has(value.risk_level)) {
    fail(label + '.risk_level deve ser um entre L0, L1, L2, L3 e L4.');
  }
  if (!Array.isArray(value.acceptance_criteria) || value.acceptance_criteria.length === 0) {
    fail(label + '.acceptance_criteria deve ser uma lista não vazia de textos.');
  }
  for (let index = 0; index < value.acceptance_criteria.length; index++) {
    const criterion: unknown = value.acceptance_criteria[index];
    if (typeof criterion !== 'string' || !criterion.trim()) {
      fail(label + '.acceptance_criteria deve ser uma lista não vazia de textos.');
    }
  }
  let dependencies: readonly string[] = [];
  if (value.dependencies !== undefined) {
    if (!Array.isArray(value.dependencies) || value.dependencies.length > MAX_DEPENDENCIES) {
      fail(label + '.dependencies deve ser uma lista de chaves de passo.');
    }
    const collected: string[] = [];
    for (let index = 0; index < value.dependencies.length; index++) {
      const item: unknown = value.dependencies[index];
      if (typeof item !== 'string' || !STEP_KEY_PATTERN.test(item)) {
        fail(label + '.dependencies deve ser uma lista de chaves de passo.');
      }
      collected.push(item);
    }
    if (new Set(collected).size !== collected.length) {
      fail(label + '.dependencies contém duplicidade.');
    }
    if (collected.includes(key)) {
      fail(label + ' depende de si mesmo.');
    }
    dependencies = collected;
  }
  let logicalProfile: string | null = null;
  if (value.logical_profile !== undefined && value.logical_profile !== null) {
    if (typeof value.logical_profile !== 'string' || !PROFILE_PATTERN.test(value.logical_profile)) {
      fail(label + '.logical_profile deve ser um perfil lógico válido ou null.');
    }
    logicalProfile = value.logical_profile;
  }
  return {
    key,
    objective,
    dependencies,
    risk_level: value.risk_level,
    acceptance_criteria: [...value.acceptance_criteria],
    budget: parseBudget(value.budget, label),
    logical_profile: logicalProfile,
  };
}

// Parses and structurally validates an operator-supplied proposal. Graph
// rules (unknown dependency, cycle) and catalog rules are checked by
// `evaluatePlanDecomposition`; every failure is fail-closed.
export function parsePlanDecompositionProposal(value: unknown): PlanDecompositionProposal {
  if (!isRecord(value)) fail('a proposta deve ser um objeto JSON.');
  for (const key of Object.keys(value)) {
    if (!ALLOWED_TOP_KEYS.has(key)) fail('campo desconhecido ' + JSON.stringify(key) + '.');
  }
  if (value.version !== 1) fail('version deve ser 1.');
  const objective = nonEmptyText(value.objective, 'objective');
  if (typeof value.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(value.workspace_id)) {
    fail('workspace_id deve ser um identificador de workspace válido.');
  }
  if (!Array.isArray(value.steps) || value.steps.length === 0 || value.steps.length > MAX_STEPS) {
    fail('steps deve ser uma lista de 1 a ' + MAX_STEPS + ' passos.');
  }
  const steps: PlanDecompositionStep[] = [];
  for (let index = 0; index < value.steps.length; index++) {
    steps.push(parseStep(value.steps[index], index));
  }
  const seen = new Set<string>();
  for (const step of steps) {
    if (seen.has(step.key)) fail('chave de passo duplicada: ' + step.key + '.');
    seen.add(step.key);
  }
  return { version: 1, objective, workspace_id: value.workspace_id, steps };
}

export function evaluatePlanDecomposition(
  proposal: PlanDecompositionProposal,
  routes: readonly LogicalModelRoute[],
): PlanDecomposition {
  // A avaliação revalida a proposta no mesmo contrato do parser: quem chama
  // evaluate diretamente com um objeto forjado (risco fora do conjunto,
  // chaves duplicadas, budget adulterado) falha fechado igual ao loader.
  const validated = parsePlanDecompositionProposal(proposal);
  if (!Array.isArray(routes)) fail('o catálogo de rotas deve ser uma lista.');
  const byKey = new Map(validated.steps.map((step) => [step.key, step]));
  for (const step of validated.steps) {
    for (const dependencyKey of step.dependencies) {
      if (!byKey.has(dependencyKey)) {
        fail('dependência desconhecida ' + JSON.stringify(dependencyKey) + ' no passo ' + step.key + '.');
      }
    }
    if (step.logical_profile !== null && !routes.some((route) => isRecord(route) && route.profile === step.logical_profile)) {
      fail('perfil lógico não catalogado no passo ' + step.key + ': ' + step.logical_profile + '.');
    }
  }

  const levelByKey = new Map<string, number>();
  let pending = [...validated.steps];
  while (pending.length > 0) {
    const remaining: PlanDecompositionStep[] = [];
    let progressed = false;
    for (const step of pending) {
      if (!step.dependencies.every((dependencyKey) => levelByKey.has(dependencyKey))) {
        remaining.push(step);
        continue;
      }
      const level = step.dependencies.length === 0
        ? 0
        : 1 + Math.max(...step.dependencies.map((dependencyKey) => levelByKey.get(dependencyKey)!));
      levelByKey.set(step.key, level);
      progressed = true;
    }
    if (!progressed) {
      fail('ciclo detectado entre os passos: ' + remaining.map((step) => step.key).join(', ') + '.');
    }
    pending = remaining;
  }

  let overallRiskLevel = RISK_ORDER[0]!;
  for (const step of validated.steps) {
    if (RISK_ORDER.indexOf(step.risk_level) > RISK_ORDER.indexOf(overallRiskLevel)) {
      overallRiskLevel = step.risk_level;
    }
  }

  const routeByProfile = new Map<string, LogicalModelRoute>();
  for (const route of routes) {
    if (isRecord(route) && typeof route.profile === 'string') {
      routeByProfile.set(route.profile, route as unknown as LogicalModelRoute);
    }
  }
  const orderByKey = new Map(validated.steps.map((step, index) => [step.key, index]));
  const steps: PlanDecompositionStepProposal[] = validated.steps.map((step) => {
    const route = step.logical_profile === null ? undefined : routeByProfile.get(step.logical_profile);
    return {
      key: step.key,
      objective: step.objective,
      dependencies: [...step.dependencies],
      level: levelByKey.get(step.key)!,
      risk_level: step.risk_level,
      acceptance_criteria: [...step.acceptance_criteria],
      budget: { ...step.budget, cost_verification: 'unverified' as const, reservation: 'none' as const },
      logical_profile: step.logical_profile,
      capability: route?.capability ?? null,
      capability_support: route ? 'unverified' as const : 'absent' as const,
      require_independent_review: route ? (route.require_independent_review ?? false) : null,
      require_different_runtime_or_model: route ? (route.require_different_runtime_or_model ?? false) : null,
    };
  }).sort((left, right) => left.level - right.level
    || orderByKey.get(left.key)! - orderByKey.get(right.key)!);

  const levels: string[][] = Array.from({ length: (steps.at(-1)?.level ?? -1) + 1 }, () => []);
  for (const step of steps) levels[step.level]!.push(step.key);

  return {
    objective: validated.objective,
    workspace_id: validated.workspace_id,
    overall_risk_level: overallRiskLevel,
    total_steps: steps.length,
    level_count: levels.length,
    levels,
    steps,
    dispatch_authorized: false,
    envelope_persisted: false,
    task_ids_minted: false,
  };
}

export interface PlanDecompositionMaterializedStep {
  readonly key: string;
  readonly task_id: string;
  readonly level: number;
  readonly status: 'draft';
  readonly dependencies: readonly string[];
  readonly risk_level: string;
  readonly logical_profile: string | null;
  readonly capability: string | null;
  readonly capability_support: 'unverified' | 'absent';
  readonly budget: TaskPlanBudget & {
    readonly cost_verification: 'unverified';
    readonly reservation: 'none';
  };
}

export interface PlanDecompositionMaterialization {
  readonly workspace_id: string;
  readonly overall_risk_level: string;
  readonly total_steps: number;
  readonly level_count: number;
  readonly levels: readonly (readonly string[])[];
  readonly steps: readonly PlanDecompositionMaterializedStep[];
  readonly task_ids_by_key: Readonly<Record<string, string>>;
  readonly plans: readonly TaskPlan[];
}

const TASK_ID_PATTERN = /^task_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Builds the `draft` envelopes for an already-evaluated proposal (Frente 56):
// pure and fail-closed — every envelope is constructed and validated against
// the Task Envelope contract *before* the caller persists anything, so an
// invalid mint, a mismatched evaluation or an inconsistent dependency fails
// here with zero writes. Dependencies keep their declared order and are
// remapped from symbolic keys to the minted Task IDs of the same workspace.
// Caller persists in the returned topological order and must report a
// possible mid-way I/O failure honestly (no ACID claim across plans/ledger).
export function buildPlanDecompositionDrafts(
  proposal: PlanDecompositionProposal,
  decomposition: PlanDecomposition,
  mintTaskId: () => string,
  options: { readonly requested_by?: string; readonly created_at?: string } = {},
): PlanDecompositionMaterialization {
  if (!isRecord(options)) fail('as opções de materialização devem ser um objeto.');
  const validatedProposal = parsePlanDecompositionProposal(proposal);
  if (!isRecord(decomposition)) fail('a avaliação deve ser um objeto.');
  if (decomposition.workspace_id !== validatedProposal.workspace_id) {
    fail('a avaliação não corresponde ao workspace da proposta.');
  }
  if (decomposition.dispatch_authorized !== false || decomposition.envelope_persisted !== false
    || decomposition.task_ids_minted !== false) {
    fail('a avaliação declara efeitos que esta materialização não aceita.');
  }
  const createdAt = options.created_at ?? new Date().toISOString();
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) fail('created_at inválido para materialização.');
  const requestedBy = options.requested_by;
  if (requestedBy !== undefined && (typeof requestedBy !== 'string' || !requestedBy.trim())) fail('requested_by não pode ser vazio.');

  const proposalByKey = new Map(validatedProposal.steps.map((step) => [step.key, step]));
  if (!Array.isArray(decomposition.steps) || decomposition.steps.length !== validatedProposal.steps.length) {
    fail('a avaliação não cobre todos os passos da proposta.');
  }
  const seenKeys = new Set<string>();
  for (const step of decomposition.steps) {
    const candidate: unknown = step;
    if (!isRecord(candidate)) fail('a avaliação diverge dos passos da proposta.');
    const declared = proposalByKey.get(step.key);
    if (!declared || seenKeys.has(step.key)) fail('a avaliação diverge dos passos da proposta.');
    seenKeys.add(step.key);
    if (declared.objective !== step.objective || declared.risk_level !== step.risk_level
      || declared.dependencies.length !== step.dependencies.length
      || declared.dependencies.some((dependency, index) => dependency !== step.dependencies[index])) {
      fail('a avaliação diverge das dependências declaradas no passo ' + step.key + '.');
    }
    if (declared.logical_profile !== step.logical_profile) {
      fail('a avaliação diverge do perfil lógico declarado no passo ' + step.key + '.');
    }
    if (declared.logical_profile === null
      ? step.capability_support !== 'absent' || step.capability !== null
      : step.capability_support !== 'unverified' || typeof step.capability !== 'string') {
      fail('a avaliação diverge da capacidade declarada no passo ' + step.key + '.');
    }
  }
  if (!Array.isArray(decomposition.levels) || decomposition.levels.some((level) => !Array.isArray(level))) {
    fail('os níveis da avaliação divergem dos passos da proposta.');
  }
  const flatLevels = decomposition.levels.flat();
  if (flatLevels.length !== seenKeys.size || flatLevels.some((key) => !seenKeys.has(key))
    || new Set(flatLevels).size !== flatLevels.length) {
    fail('os níveis da avaliação divergem dos passos da proposta.');
  }

  if (decomposition.level_count !== decomposition.levels.length) {
    fail('a avaliação diverge da contagem de níveis da proposta.');
  }
  let expectedOverallRisk = RISK_ORDER[0]!;
  for (const declared of validatedProposal.steps) {
    if (RISK_ORDER.indexOf(declared.risk_level) > RISK_ORDER.indexOf(expectedOverallRisk)) {
      expectedOverallRisk = declared.risk_level;
    }
  }
  if (decomposition.overall_risk_level !== expectedOverallRisk) {
    fail('a avaliação diverge do risco geral da proposta.');
  }
  const levelIndexByKey = new Map<string, number>();
  decomposition.levels.forEach((levelKeys, levelIndex) => {
    for (const levelKey of levelKeys) levelIndexByKey.set(levelKey, levelIndex);
  });
  for (const step of decomposition.steps) {
    if (step.level !== levelIndexByKey.get(step.key)) {
      fail('a avaliação diverge dos níveis declarados no passo ' + step.key + '.');
    }
  }

  const taskIdByKey = new Map<string, string>();
  for (const step of decomposition.steps) {
    const taskId = mintTaskId();
    if (typeof taskId !== 'string' || !TASK_ID_PATTERN.test(taskId)) {
      fail('identidade cunhada inválida para o passo ' + step.key + '.');
    }
    const normalizedTaskId = taskId.toLowerCase();
    if ([...taskIdByKey.values()].some((existing) => existing.toLowerCase() === normalizedTaskId)) {
      fail('identidade cunhada duplicada para o passo ' + step.key + '.');
    }
    taskIdByKey.set(step.key, taskId);
  }

  const steps: PlanDecompositionMaterializedStep[] = decomposition.steps.map((step) => {
    const declared = proposalByKey.get(step.key)!;
    const dependencies = declared.dependencies.map((dependencyKey) => {
      const dependencyId = taskIdByKey.get(dependencyKey);
      if (!dependencyId) fail('dependência não remapeada ' + JSON.stringify(dependencyKey) + ' no passo ' + step.key + '.');
      return dependencyId;
    });
    return {
      key: step.key,
      task_id: taskIdByKey.get(step.key)!,
      level: step.level,
      status: 'draft' as const,
      dependencies,
      risk_level: declared.risk_level,
      logical_profile: declared.logical_profile,
      capability: step.capability,
      capability_support: step.capability_support,
      budget: { ...declared.budget, cost_verification: 'unverified' as const, reservation: 'none' as const },
    };
  });
  for (const step of steps) {
    if (step.dependencies.includes(step.task_id)) {
      fail('passo ' + step.key + ' dependeria de si mesmo após o remapeamento.');
    }
  }

  const plans: TaskPlan[] = decomposition.steps.map((step) => {
    const declared = proposalByKey.get(step.key)!;
    const materialized = steps.find((item) => item.key === step.key)!;
    const plan: TaskPlan = {
      task_id: materialized.task_id,
      workspace_id: validatedProposal.workspace_id,
      objective: declared.objective,
      status: 'draft',
      dependencies: [...materialized.dependencies],
      context_refs: [],
      constraints: [],
      acceptance_criteria: [...declared.acceptance_criteria],
      risk_level: declared.risk_level,
      budget: { ...declared.budget },
      created_at: createdAt,
      ...(requestedBy === undefined ? {} : { requested_by: requestedBy }),
    };
    validateTaskEnvelope(plan, plan.task_id);
    return plan;
  });

  return {
    workspace_id: validatedProposal.workspace_id,
    overall_risk_level: decomposition.overall_risk_level,
    total_steps: steps.length,
    level_count: decomposition.level_count,
    levels: decomposition.levels.map((level) => [...level]),
    steps,
    task_ids_by_key: Object.fromEntries(decomposition.steps.map((step) => [step.key, taskIdByKey.get(step.key)!])),
    plans,
  };
}

// Loads a proposal file strictly inside the project: a regular
// non-symlink file with a size ceiling, read without following symlinks and
// revalidated against the canonical project root. Reads nothing else and
// creates no state.
export async function loadPlanDecompositionProposal(
  projectRoot: string,
  fileArg: string,
): Promise<PlanDecompositionProposal> {
  if (typeof fileArg !== 'string') {
    throw new Error('Proposta de decomposição inválida: o arquivo deve ser um texto.');
  }
  if (typeof projectRoot !== 'string' || projectRoot === '') {
    throw new Error('Proposta de decomposição não encontrada: ' + fileArg + '.');
  }
  let root: string;
  try { root = await realpath(projectRoot); }
  catch { throw new Error('Proposta de decomposição não encontrada: ' + fileArg + '.'); }
  const candidate = isAbsolute(fileArg) ? resolve(fileArg) : resolve(root, fileArg);
  let before;
  try { before = await lstat(candidate); }
  catch { throw new Error('Proposta de decomposição não encontrada: ' + fileArg + '.'); }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_PROPOSAL_BYTES) {
    throw new Error('Proposta de decomposição deve ser arquivo regular não-symlink de até 256 KiB.');
  }
  let canonical: string;
  try { canonical = await realpath(candidate); }
  catch { throw new Error('Proposta de decomposição não encontrada: ' + fileArg + '.'); }
  const rel = relative(root, canonical);
  if (rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Proposta de decomposição resolve para fora do projeto.');
  }
  let handle;
  try { handle = await open(candidate, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch { throw new Error('Proposta de decomposição não pôde ser lida: ' + fileArg + '.'); }
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.nlink !== 1 || opened.size > MAX_PROPOSAL_BYTES) {
      throw new Error('Proposta de decomposição mudou durante a leitura.');
    }
    const bytes = await handle.readFile();
    if (bytes.byteLength !== opened.size) {
      throw new Error('Proposta de decomposição mudou durante a leitura.');
    }
    try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('Proposta de decomposição não é UTF-8 válido.'); }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Proposta de decomposição')) throw error;
    throw new Error('Proposta de decomposição mudou durante a leitura.');
  } finally { await handle.close(); }
  let parsed: unknown;
  try {
    JSON.parse(content);
    parsed = parse(content, { uniqueKeys: true });
  }
  catch { throw new Error('Proposta de decomposição contém JSON inválido.'); }
  return parsePlanDecompositionProposal(parsed);
}
