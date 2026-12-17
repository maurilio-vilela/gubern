import type { RuntimeSessionRecord } from './runtime-session.js';

// Relatório local agregado de custo reportado (GUB-017, Frente 60): projeção
// pura e somente leitura sobre as sessões de runtime já carregadas e
// validadas pelo mesmo carregador de `runtime list`. A única fonte é o uso
// reportado pelo worker persistido na sessão — nenhum preço é consultado,
// nenhuma sessão é reexecutada e nenhum valor é estimado aqui. Todo valor
// monetário é dado reportado não verificado (`cost_verification:
// 'unverified'`, fonte `worker_reported`, `official_billing: false`):
// nenhuma fonte local verifica preço ou fatura. Totais monetários existem
// somente dentro da mesma moeda; `estimated_cost` sem `currency` nunca é
// somado (só contado à parte) e campo de uso ausente é desconhecido, nunca
// zero — tokens/tempo só somam sessões que os reportaram, com o denominador
// ao lado. `complete` só é verdadeiro quando toda sessão no escopo reportou
// o conjunto completo de uso (tokens, custo com moeda e `runtime_seconds`);
// qualquer ausência, total ou parcial, torna o relatório incompleto. Campos
// de padrão são conferidos como string antes do regex (sem coerção), totais
// inteiros fora da faixa segura e somas monetárias que transbordam falham
// fechados, e a soma monetária usa ordem canônica ascendente dos valores —
// determinística sob qualquer ordem de entrada, sem arredondamento inventado.

const WORKSPACE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export interface RuntimeCostCurrencyTotal {
  readonly currency: string;
  readonly estimated_cost_total: number;
  readonly sessions_reported: number;
}

export interface RuntimeCostWorkspaceReport {
  readonly workspace_id: string;
  readonly sessions_total: number;
  readonly sessions_with_usage: number;
  readonly usage_unknown: number;
  readonly input_tokens_reported: number;
  readonly input_tokens_total: number;
  readonly output_tokens_reported: number;
  readonly output_tokens_total: number;
  readonly runtime_seconds_reported: number;
  readonly runtime_seconds_total: number;
  readonly estimated_cost_without_currency: number;
  readonly currency_without_estimated_cost: number;
  readonly costs_by_currency: readonly RuntimeCostCurrencyTotal[];
}

export interface RuntimeCostReport {
  readonly workspace_filter: string | null;
  readonly sessions_checked: number;
  readonly sessions_in_scope: number;
  readonly sessions_with_usage: number;
  readonly usage_unknown: number;
  readonly complete: boolean;
  readonly cost_verification: 'unverified';
  readonly cost_source: 'worker_reported';
  readonly official_billing: false;
  readonly workspaces: readonly RuntimeCostWorkspaceReport[];
  readonly read_only: true;
}

function fail(message: string): never {
  throw new Error(message);
}

function validateIntegerField(value: number | undefined, field: string): void {
  if (value === undefined) return;
  if (!Number.isSafeInteger(value) || value < 0) {
    fail('Campo de uso reportado inválido no relatório de custo: ' + field + '.');
  }
}

function validateSessionUsage(session: RuntimeSessionRecord): void {
  if (typeof session.workspace_id !== 'string' || !WORKSPACE_ID_PATTERN.test(session.workspace_id)) {
    fail('Sessão de runtime com workspace_id inválido no relatório de custo.');
  }
  validateIntegerField(session.input_tokens, 'input_tokens');
  validateIntegerField(session.output_tokens, 'output_tokens');
  validateIntegerField(session.runtime_seconds, 'runtime_seconds');
  if (session.estimated_cost !== undefined
    && (typeof session.estimated_cost !== 'number' || !Number.isFinite(session.estimated_cost) || session.estimated_cost < 0)) {
    fail('Campo de uso reportado inválido no relatório de custo: estimated_cost.');
  }
  if (session.currency !== undefined
    && (typeof session.currency !== 'string' || !CURRENCY_PATTERN.test(session.currency))) {
    fail('Campo de uso reportado inválido no relatório de custo: currency.');
  }
}

interface WorkspaceAccumulator {
  workspace_id: string;
  sessions_total: number;
  sessions_with_usage: number;
  usage_unknown: number;
  input_tokens_reported: number;
  input_tokens_total: number;
  output_tokens_reported: number;
  output_tokens_total: number;
  runtime_seconds_reported: number;
  runtime_seconds_total: number;
  estimated_cost_without_currency: number;
  currency_without_estimated_cost: number;
  costs_by_currency: Map<string, number[]>;
  sessions_with_complete_usage: number;
}

function hasAnyUsage(session: RuntimeSessionRecord): boolean {
  return session.input_tokens !== undefined || session.output_tokens !== undefined
    || session.estimated_cost !== undefined || session.runtime_seconds !== undefined;
}

function hasCompleteUsage(session: RuntimeSessionRecord): boolean {
  return session.input_tokens !== undefined && session.output_tokens !== undefined
    && session.estimated_cost !== undefined && session.currency !== undefined
    && session.runtime_seconds !== undefined;
}

export function buildRuntimeCostReport(
  sessions: readonly RuntimeSessionRecord[],
  options: { readonly workspaceId?: string } = {},
): RuntimeCostReport {
  if (!Array.isArray(sessions)) {
    fail('Coleção de sessões inválida no relatório de custo.');
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('Opções inválidas para o relatório de custo.');
  }
  const workspaceId = options.workspaceId;
  if (workspaceId !== undefined
    && (typeof workspaceId !== 'string' || !WORKSPACE_ID_PATTERN.test(workspaceId))) {
    fail('Workspace inválido para o relatório de custo.');
  }
  // Validação fail-closed de todas as sessões carregadas, antes de qualquer
  // agregação: sessão inválida nunca produz relatório parcial.
  for (const session of sessions) {
    if (session === null || typeof session !== 'object' || Array.isArray(session)) {
      fail('Sessão de runtime inválida no relatório de custo.');
    }
    validateSessionUsage(session);
  }

  const groups = new Map<string, WorkspaceAccumulator>();
  let sessionsInScope = 0;
  let sessionsWithUsage = 0;
  let usageUnknown = 0;
  let completeSessions = 0;

  for (const session of sessions) {
    if (workspaceId !== undefined && session.workspace_id !== workspaceId) continue;
    sessionsInScope += 1;
    const withUsage = hasAnyUsage(session);
    const completeUsage = hasCompleteUsage(session);
    if (withUsage) sessionsWithUsage += 1; else usageUnknown += 1;
    if (completeUsage) completeSessions += 1;

    let group = groups.get(session.workspace_id);
    if (group === undefined) {
      group = {
        workspace_id: session.workspace_id,
        sessions_total: 0,
        sessions_with_usage: 0,
        usage_unknown: 0,
        input_tokens_reported: 0,
        input_tokens_total: 0,
        output_tokens_reported: 0,
        output_tokens_total: 0,
        runtime_seconds_reported: 0,
        runtime_seconds_total: 0,
        estimated_cost_without_currency: 0,
        currency_without_estimated_cost: 0,
        costs_by_currency: new Map(),
        sessions_with_complete_usage: 0,
      };
      groups.set(session.workspace_id, group);
    }
    group.sessions_total += 1;
    if (withUsage) group.sessions_with_usage += 1; else group.usage_unknown += 1;
    if (completeUsage) group.sessions_with_complete_usage += 1;
    if (session.input_tokens !== undefined) {
      group.input_tokens_reported += 1;
      group.input_tokens_total += session.input_tokens;
      if (!Number.isSafeInteger(group.input_tokens_total)) {
        fail('Campo de uso reportado inválido no relatório de custo: input_tokens.');
      }
    }
    if (session.output_tokens !== undefined) {
      group.output_tokens_reported += 1;
      group.output_tokens_total += session.output_tokens;
      if (!Number.isSafeInteger(group.output_tokens_total)) {
        fail('Campo de uso reportado inválido no relatório de custo: output_tokens.');
      }
    }
    if (session.runtime_seconds !== undefined) {
      group.runtime_seconds_reported += 1;
      group.runtime_seconds_total += session.runtime_seconds;
      if (!Number.isSafeInteger(group.runtime_seconds_total)) {
        fail('Campo de uso reportado inválido no relatório de custo: runtime_seconds.');
      }
    }
    if (session.estimated_cost !== undefined && session.currency !== undefined) {
      const currencyValues = group.costs_by_currency.get(session.currency) ?? [];
      currencyValues.push(session.estimated_cost);
      group.costs_by_currency.set(session.currency, currencyValues);
    } else if (session.estimated_cost !== undefined) {
      group.estimated_cost_without_currency += 1;
    } else if (session.currency !== undefined) {
      group.currency_without_estimated_cost += 1;
    }
  }

  const workspaces: RuntimeCostWorkspaceReport[] = [...groups.values()]
    .sort((left, right) => (left.workspace_id < right.workspace_id ? -1 : left.workspace_id > right.workspace_id ? 1 : 0))
    .map((group) => ({
      workspace_id: group.workspace_id,
      sessions_total: group.sessions_total,
      sessions_with_usage: group.sessions_with_usage,
      usage_unknown: group.usage_unknown,
      input_tokens_reported: group.input_tokens_reported,
      input_tokens_total: group.input_tokens_total,
      output_tokens_reported: group.output_tokens_reported,
      output_tokens_total: group.output_tokens_total,
      runtime_seconds_reported: group.runtime_seconds_reported,
      runtime_seconds_total: group.runtime_seconds_total,
      estimated_cost_without_currency: group.estimated_cost_without_currency,
      currency_without_estimated_cost: group.currency_without_estimated_cost,
      costs_by_currency: [...group.costs_by_currency.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([currency, values]) => {
          // Ordem canônica ascendente: o total não depende da ordem de
          // entrada (a soma em ponto flutuante não é associativa).
          const ordered = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          let estimatedCostTotal = 0;
          for (const value of ordered) {
            estimatedCostTotal += value;
            if (!Number.isFinite(estimatedCostTotal)) {
              fail('Campo de uso reportado inválido no relatório de custo: estimated_cost.');
            }
          }
          return {
            currency,
            estimated_cost_total: estimatedCostTotal,
            sessions_reported: values.length,
          };
        }),
    }));

  return {
    workspace_filter: workspaceId ?? null,
    sessions_checked: sessions.length,
    sessions_in_scope: sessionsInScope,
    sessions_with_usage: sessionsWithUsage,
    usage_unknown: usageUnknown,
    complete: completeSessions === sessionsInScope,
    cost_verification: 'unverified',
    cost_source: 'worker_reported',
    official_billing: false,
    workspaces,
    read_only: true,
  };
}
