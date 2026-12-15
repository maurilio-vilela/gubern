import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { LogicalModelRoute } from './model-routing.js';
import { TASK_ENVELOPE_RISK_LEVELS, type TaskPlanBudget } from './task-scheduler.js';

// Structured plan decomposition proposal (GUB-004, local slice): a pure,
// fail-closed evaluator over an operator-supplied structured proposal. Steps
// keep symbolic keys (never Task IDs), dependencies are by key, and the
// result is a reviewable proposal only: nothing is persisted, no envelope is
// minted, no state is transitioned and nothing is dispatched. A logical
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
  if (!Array.isArray(value.acceptance_criteria) || value.acceptance_criteria.length === 0
    || value.acceptance_criteria.some((item) => typeof item !== 'string' || !item.trim())) {
    fail(label + '.acceptance_criteria deve ser uma lista não vazia de textos.');
  }
  let dependencies: readonly string[] = [];
  if (value.dependencies !== undefined) {
    if (!Array.isArray(value.dependencies) || value.dependencies.length > MAX_DEPENDENCIES
      || value.dependencies.some((item) => typeof item !== 'string' || !item)) {
      fail(label + '.dependencies deve ser uma lista de chaves de passo.');
    }
    if (new Set(value.dependencies).size !== value.dependencies.length) {
      fail(label + '.dependencies contém duplicidade.');
    }
    if (value.dependencies.includes(key)) {
      fail(label + ' depende de si mesmo.');
    }
    dependencies = [...value.dependencies];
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
  const steps = value.steps.map((step, index) => parseStep(step, index));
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
  const byKey = new Map(proposal.steps.map((step) => [step.key, step]));
  for (const step of proposal.steps) {
    for (const dependencyKey of step.dependencies) {
      if (!byKey.has(dependencyKey)) {
        fail('dependência desconhecida ' + JSON.stringify(dependencyKey) + ' no passo ' + step.key + '.');
      }
    }
    if (step.logical_profile !== null && !routes.some((route) => route.profile === step.logical_profile)) {
      fail('perfil lógico não catalogado no passo ' + step.key + ': ' + step.logical_profile + '.');
    }
  }

  const levelByKey = new Map<string, number>();
  let pending = [...proposal.steps];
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
  for (const step of proposal.steps) {
    if (RISK_ORDER.indexOf(step.risk_level) > RISK_ORDER.indexOf(overallRiskLevel)) {
      overallRiskLevel = step.risk_level;
    }
  }

  const routeByProfile = new Map(routes.map((route) => [route.profile, route]));
  const orderByKey = new Map(proposal.steps.map((step, index) => [step.key, index]));
  const steps: PlanDecompositionStepProposal[] = proposal.steps.map((step) => {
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
    objective: proposal.objective,
    workspace_id: proposal.workspace_id,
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

// Loads a proposal file strictly inside the project: a regular
// non-symlink file with a size ceiling, read without following symlinks and
// revalidated against the canonical project root. Reads nothing else and
// creates no state.
export async function loadPlanDecompositionProposal(
  projectRoot: string,
  fileArg: string,
): Promise<PlanDecompositionProposal> {
  const root = await realpath(projectRoot);
  const candidate = isAbsolute(fileArg) ? resolve(fileArg) : resolve(root, fileArg);
  let before;
  try { before = await lstat(candidate); }
  catch { throw new Error('Proposta de decomposição não encontrada: ' + fileArg + '.'); }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_PROPOSAL_BYTES) {
    throw new Error('Proposta de decomposição deve ser arquivo regular não-symlink de até 256 KiB.');
  }
  const canonical = await realpath(candidate);
  const rel = relative(root, canonical);
  if (rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Proposta de decomposição resolve para fora do projeto.');
  }
  const handle = await open(candidate, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let content: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.nlink !== 1 || opened.size > MAX_PROPOSAL_BYTES) {
      throw new Error('Proposta de decomposição mudou durante a leitura.');
    }
    content = await handle.readFile('utf8');
  } finally { await handle.close(); }
  let parsed: unknown;
  try { parsed = JSON.parse(content); }
  catch { throw new Error('Proposta de decomposição contém JSON inválido.'); }
  return parsePlanDecompositionProposal(parsed);
}
