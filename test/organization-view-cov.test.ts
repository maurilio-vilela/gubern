import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildOrganizationView, renderOrganizationViewHtml,
  type OrganizationViewInput, type OrganizationViewReport,
} from '../src/organization-view.js';
import type { LedgerRecord } from '../src/event-ledger.js';

// AUTO-22 (GUB-017, inventário nº 3): ramos não cobertos de
// organization-view.js pinados diretamente — a ordenação de frescor
// (compareFreshness, JS 108-117) e a seção "fontes sem workspace" do
// renderer (JS 477-489). SOMENTE TESTES, nenhum src/ tocado.
//
// Resíduo honesto: o `return 0` do compareFreshness é inalcançável pela
// superfície pública — a tupla de ordenação inclui workspace_id,
// source_system, connection_id, observed_at e producer_id, e o mapa de
// resumo já deduplica por (workspace, produtor, fonte, conexão) mantendo
// uma única entrada por chave; duas entradas sobreviventes nunca são
// iguais nos cinco campos.

const NOW = new Date('2026-12-18T12:00:00.000Z');

interface SourcedSpec {
  readonly workspaceId?: string;
  readonly producerId?: string;
  readonly sourceSystem: string;
  readonly connectionId: string;
  readonly observedAt: string;
}

function sourcedRecord(sequence: number, spec: SourcedSpec): LedgerRecord {
  const event: Record<string, unknown> = {
    event_id: '00000000-0000-4000-8000-00000000000' + sequence,
    event_type: 'source.synced',
    occurred_at: '2026-12-18T11:00:00.000Z',
    recorded_at: '2026-12-18T11:59:00.000Z',
    source: 'gubern-cli',
    actor: { type: 'cli', id: 'gubern-cli' },
    payload: { nota: 'nunca-projetar' },
    source_system: spec.sourceSystem,
    source_event_id: 'sync-' + sequence,
    source_observed_at: spec.observedAt,
    source_received_at: '2026-12-18T11:59:00.000Z',
    connection_id: spec.connectionId,
  };
  if (spec.workspaceId !== undefined) event.workspace_id = spec.workspaceId;
  if (spec.producerId !== undefined) event.producer_id = spec.producerId;
  return {
    sequence,
    previous_hash: sequence === 1 ? null : 'a'.repeat(64),
    record_hash: String(sequence).repeat(64).slice(0, 64),
    event,
  } as unknown as LedgerRecord;
}

// Seis fontes distintas (chaves de deduplicação distintas) desenhadas para
// exercitar cada nível da tupla de compareFreshness:
// [workspace_id ?? '', source_system, connection_id, observed_at, producer_id ?? ''].
function orderingRecords(): LedgerRecord[] {
  return [
    sourcedRecord(1, { sourceSystem: 'beta', connectionId: 'c1', observedAt: '2026-12-18T09:00:00.000Z' }),
    sourcedRecord(2, { sourceSystem: 'alpha', connectionId: 'c2', observedAt: '2026-12-18T09:00:00.000Z' }),
    sourcedRecord(3, { sourceSystem: 'alpha', connectionId: 'c1', observedAt: '2026-12-18T10:00:00.000Z', producerId: 'prod-z' }),
    sourcedRecord(4, { sourceSystem: 'alpha', connectionId: 'c1', observedAt: '2026-12-18T11:00:00.000Z' }),
    sourcedRecord(5, { sourceSystem: 'alpha', connectionId: 'c1', observedAt: '2026-12-18T11:00:00.000Z', producerId: 'prod-a' }),
    sourcedRecord(6, { workspaceId: 'firmvs', sourceSystem: 'alpha', connectionId: 'c1', observedAt: '2026-12-18T08:00:00.000Z' }),
  ];
}

function orderingInput(records: LedgerRecord[]): OrganizationViewInput {
  return { records, plans: [], agents: [], workspaces: [], now: NOW, staleAfterSeconds: 3600 };
}

test('AUTO-22: frescor ordenado pela tupla completa (workspace, fonte, conexão, observado, produtor), determinístico sob permutação', () => {
  const view = buildOrganizationView(orderingInput(orderingRecords()));
  const tuples = view.unscoped_freshness.map((entry) => [
    entry.source_system, entry.connection_id, entry.observed_at, entry.producer_id,
  ]);
  assert.deepEqual(tuples, [
    // mesmo workspace (null→'') e mesma fonte/conexão: observado decide antes do produtor.
    ['alpha', 'c1', '2026-12-18T10:00:00.000Z', 'prod-z'],
    // mesmo observado: produtor null ('') antes de 'prod-a'.
    ['alpha', 'c1', '2026-12-18T11:00:00.000Z', null],
    ['alpha', 'c1', '2026-12-18T11:00:00.000Z', 'prod-a'],
    // conexão c2 depois de c1; fonte beta por último entre os sem workspace.
    ['alpha', 'c2', '2026-12-18T09:00:00.000Z', null],
    ['beta', 'c1', '2026-12-18T09:00:00.000Z', null],
  ]);
  // A entrada com workspace fica fora da lista sem escopo e no nó firmvs.
  const firmvs = view.workspaces.find((node) => node.workspace_id === 'firmvs');
  assert.ok(firmvs);
  assert.deepEqual(
    firmvs.projects[0]?.freshness.map((entry) => entry.source_system),
    ['alpha'],
  );
  // Permutar os registros de entrada não muda a ordem projetada.
  const reversed = buildOrganizationView(orderingInput([...orderingRecords()].reverse()));
  assert.deepEqual(
    reversed.unscoped_freshness.map((entry) => [
      entry.source_system, entry.connection_id, entry.observed_at, entry.producer_id,
    ]),
    tuples,
  );
});

test('AUTO-22: renderer emite a seção "Fontes sem workspace" com as entradas sem escopo e a omite sob filtro ou sem fontes', () => {
  const view = buildOrganizationView(orderingInput(orderingRecords()));
  const html = renderOrganizationViewHtml(view);
  assert.ok(html.includes('<section id="sem-workspace">'));
  assert.ok(html.includes('Fontes sem workspace'));
  const section = html.slice(html.indexOf('<section id="sem-workspace">'));
  assert.ok(section.includes('alpha/c1'));
  assert.ok(section.includes('beta/c1'));
  assert.ok(section.includes('(prod-z)'));
  assert.ok(section.includes('(prod-a)'));

  const filtered = buildOrganizationView({ ...orderingInput(orderingRecords()), workspaceId: 'firmvs' });
  assert.deepEqual(filtered.unscoped_freshness, []);
  assert.ok(!renderOrganizationViewHtml(filtered).includes('sem-workspace'));

  const empty = buildOrganizationView(orderingInput([]));
  assert.ok(!renderOrganizationViewHtml(empty).includes('sem-workspace'));
});

test('AUTO-22: entrada sem escopo forjada falha fechada no renderer com erro estável PT, sem TypeError cru', () => {
  const view = buildOrganizationView(orderingInput(orderingRecords()));
  const forged = {
    ...view,
    unscoped_freshness: [{ source_system: 42 }],
  } as unknown as OrganizationViewReport;
  assert.throws(() => renderOrganizationViewHtml(forged), (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && error.message === 'Projeção da Organization View inválida.');
});
