import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCli } from '../src/cli.js';
import {
  describePublishedClock, parsePublishedCapabilities, parsePublishedMetrics,
  parsePublishedProjectContext,
} from '../src/context-bridge.js';
import {
  appendLedgerEvent, readEventLedger, summarizeSourceFreshness, verifyEventLedger,
  type LedgerRecord,
} from '../src/event-ledger.js';
import { validateProducerId } from '../src/producer-clock.js';

// ADR-0053 Fase 1 (C8-28..C8-30): producer_id DEclarado é atribuição nomeada,
// nunca verificação — sem assinatura (Fase 2, gate GUB-012/013), a classe é
// producer_declared, distinguível de producer_verified em toda projeção.
function assertStablePt(fn: () => unknown): void {
  assert.throws(fn, (error: unknown) => error instanceof Error
    && !(error instanceof TypeError) && !(error instanceof RangeError)
    && /[a-zà-ÿ]/.test(error.message)
    && !error.message.includes('TypeError') && !error.message.includes('Cannot read')
    && !/^\//.test(error.message));
}

const NOW = new Date('2026-12-18T12:00:00.000Z');
const iso = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();
const pkgBase = {
  version: 1, workspace_id: 'firmvs',
  published_at: iso(0), source_system: 'firmvs-erp', source_updated_at: iso(-60_000),
  classification: 'internal' as const,
};

test('C8-28: pacote v1 sem producer_id segue intacto e unverified; com producer_id válido é declarado', () => {
  const caps = parsePublishedCapabilities({ ...pkgBase, capabilities: ['reports-read'] });
  assert.equal('producer_id' in caps, false);
  const capsDeclared = parsePublishedCapabilities({ ...pkgBase, producer_id: 'erp-sync-1', capabilities: ['reports-read'] });
  assert.equal(capsDeclared.producer_id, 'erp-sync-1');
  const metricsDeclared = parsePublishedMetrics({ ...pkgBase, producer_id: 'erp-sync-1', metrics: [] });
  assert.equal(metricsDeclared.producer_id, 'erp-sync-1');
  const contextDeclared = parsePublishedProjectContext({ ...pkgBase, producer_id: 'erp-sync-1', capabilities: [], metrics: [] });
  assert.equal(contextDeclared.producer_id, 'erp-sync-1');

  const absent = describePublishedClock(caps, NOW);
  assert.equal(absent.producer_id, null);
  assert.equal(absent.producer_classification, 'producer_unverified');
  const declared = describePublishedClock(capsDeclared, NOW);
  assert.equal(declared.producer_id, 'erp-sync-1');
  assert.equal(declared.producer_classification, 'producer_declared');
  // Declarado nunca se disfarça de verificado (Fase 2 é outro gate).
  assert.notEqual(declared.producer_classification, 'producer_verified');
});

test('C8-28: producer_id inválido no pacote falha fechado, sem coerção nem TypeError cru', () => {
  for (const bad of ['ERP-Sync', '-erp', 'erp sync', 'erp_sync', '', 'a'.repeat(65), 42, null, ['erp-sync-1'], {}]) {
    assertStablePt(() => parsePublishedCapabilities({ ...pkgBase, producer_id: bad, capabilities: [] }));
    assertStablePt(() => parsePublishedMetrics({ ...pkgBase, producer_id: bad, metrics: [] }));
    assertStablePt(() => parsePublishedProjectContext({ ...pkgBase, producer_id: bad, capabilities: [], metrics: [] }));
    assertStablePt(() => describePublishedClock(
      { published_at: iso(0), source_updated_at: iso(0), producer_id: bad as never }, NOW,
    ));
    assertStablePt(() => validateProducerId(bad as never));
  }
  assert.equal(validateProducerId(undefined), undefined);
  assert.equal(validateProducerId('a'.repeat(64)), 'a'.repeat(64));
  assert.equal(validateProducerId('1-produtor'), '1-produtor');
});

function ledgerRecord(overrides: Record<string, unknown> = {}): LedgerRecord {
  return {
    sequence: 1, previous_hash: null, record_hash: 'h'.repeat(64),
    event: {
      event_id: '00000000-0000-4000-8000-000000000001', event_type: 'source.snapshot',
      occurred_at: NOW.toISOString(), recorded_at: NOW.toISOString(), source: 'gubern-cli',
      workspace_id: 'firmvs', source_system: 'firmvs-erp', source_event_id: 'sync-1',
      source_observed_at: iso(-60_000), source_received_at: NOW.toISOString(), connection_id: 'finance-readonly',
      actor: { type: 'cli', id: 'gubern-cli' }, payload: {}, ...overrides,
    },
  } as unknown as LedgerRecord;
}

test('C8-29: frescor agrupa pelo par (produtor, fonte) e nomeia declarado × unverified', () => {
  const unverified = ledgerRecord({ source_event_id: 'sync-0', source_observed_at: iso(-30_000) });
  const declaredOld = ledgerRecord({ producer_id: 'erp-sync-1', source_event_id: 'sync-1', source_observed_at: iso(-120_000) });
  const declaredNew = ledgerRecord({ producer_id: 'erp-sync-1', source_event_id: 'sync-2', source_observed_at: iso(-10_000) });
  const entries = summarizeSourceFreshness([unverified, declaredOld, declaredNew], NOW, 3600);
  assert.equal(entries.length, 2);
  const byProducer = new Map(entries.map((e) => [e.producer_id, e]));
  assert.equal(byProducer.get(null)?.producer_classification, 'producer_unverified');
  assert.equal(byProducer.get(null)?.observed_at, iso(-30_000));
  assert.equal(byProducer.get('erp-sync-1')?.producer_classification, 'producer_declared');
  assert.equal(byProducer.get('erp-sync-1')?.observed_at, iso(-10_000)); // o mais recente do par vence
  // Ordem de entrada não muda o agrupamento.
  assert.deepEqual(
    summarizeSourceFreshness([declaredNew, unverified, declaredOld], NOW, 3600).map((e) => e.producer_id),
    entries.map((e) => e.producer_id),
  );
  // Produtor forjado na superfície direta falha fechado, sem TypeError cru.
  assertStablePt(() => summarizeSourceFreshness([ledgerRecord({ producer_id: 42 })], NOW, 3600));
  assertStablePt(() => summarizeSourceFreshness([ledgerRecord({ producer_id: 'ERP Sync' })], NOW, 3600));
});

const SOURCE = {
  source_system: 'firmvs-erp', source_event_id: 'sync-1', source_observed_at: iso(-60_000),
  connection_id: 'finance-readonly',
} as const;

test('C8-29: append grava producer_id coberto pela hash; relitura verifica; adulteração com hash refeito recusa pela forma', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-producer-ledger-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  const { record } = await appendLedgerEvent(state, {
    event_type: 'source.snapshot', workspace_id: 'firmvs', producer_id: 'erp-sync-1', ...SOURCE,
  });
  assert.equal(record.event.producer_id, 'erp-sync-1');
  const records = await readEventLedger(state);
  assert.equal(records[0]?.event.producer_id, 'erp-sync-1');
  assert.deepEqual(await verifyEventLedger(state), {
    valid: true, event_count: 1, head_hash: records[0]!.record_hash,
  });

  // Mesmo conteúdo com produtor inválido na linha gravada (hash encadeado
  // refeito pelo atacante) é recusado pela validação estrutural do leitor.
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const line = JSON.parse((await readFile(ledgerPath, 'utf8')).trim()) as {
    record_hash: string; event: Record<string, unknown>;
  };
  line.event.producer_id = 'ERP Sync';
  // record_hash é sha256 sobre sequence|previous|JSON.stringify(event).
  const { createHash } = await import('node:crypto');
  line.record_hash = createHash('sha256')
    .update(JSON.stringify({ sequence: 1, previous_hash: null, event: line.event }), 'utf8').digest('hex');
  await chmod(ledgerPath, 0o600);
  await writeFile(ledgerPath, JSON.stringify(line) + '\n', { mode: 0o600 });
  await assert.rejects(readEventLedger(state), /Proveniência|Estrutura inválida/);
});

test('C8-29: producer_id inválido recusa antes de escrever; sozinho (sem fonte) é aceito e não entra no frescor', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-producer-ledger-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  for (const bad of ['ERP', 'a b', '', 'a'.repeat(65), 42, ['erp-sync-1']]) {
    await assert.rejects(
      appendLedgerEvent(state, { event_type: 'source.snapshot', producer_id: bad as never, ...SOURCE }),
      (error: unknown) => error instanceof Error && !(error instanceof TypeError)
        && /[a-zà-ÿ]/.test((error as Error).message),
    );
  }
  assert.deepEqual(await readEventLedger(state), []); // nada foi escrito
  const { record } = await appendLedgerEvent(state, { event_type: 'task.created', producer_id: 'erp-sync-1' });
  assert.equal(record.event.producer_id, 'erp-sync-1');
  assert.equal(record.event.source_system, undefined);
  assert.deepEqual(summarizeSourceFreshness(await readEventLedger(state), NOW, 3600), []);
});

test('C8-29: idempotência exige coincidência também no producer_id (ADR-0053 §5)', async (t) => {
  const state = await mkdtemp(join(tmpdir(), 'gubern-producer-ledger-'));
  t.after(async () => rm(state, { recursive: true, force: true }));
  const input = {
    event_type: 'source.snapshot', workspace_id: 'firmvs', producer_id: 'erp-sync-1',
    idempotency_key: 'sync-event-1', ...SOURCE,
  } as const;
  const first = await appendLedgerEvent(state, input);
  const duplicate = await appendLedgerEvent(state, input);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.record.record_hash, first.record.record_hash);
  await assert.rejects(
    appendLedgerEvent(state, { ...input, producer_id: 'erp-sync-2' }),
    /Idempotency key já utilizada com conteúdo diferente/,
  );
  const { producer_id: _omitProducer, ...withoutProducer } = input;
  await assert.rejects(
    appendLedgerEvent(state, withoutProducer),
    /Idempotency key já utilizada com conteúdo diferente/,
  );
  assert.equal((await readEventLedger(state)).length, 1);
});

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

test('C8-28/29 CLI: bridge capabilities e ledger freshness expõem producer_declared; v1 segue producer_unverified', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gubern-producer-cli-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const rootConfig = JSON.stringify({
    version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null,
  });
  const registry = JSON.stringify({
    version: 1, platform: 'gubern', workspaces: [
      {
        id: 'firmvs', display_name: 'FIRMVS', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
        default_branch: 'main', context_sources: ['docs/**'], policy: 'firmvs-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
      {
        id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
        default_branch: 'main', context_sources: ['docs/**'], policy: 'dialogix-engineering',
        authority_domain: 'product_workspace', enabled: true,
      },
    ],
  });
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const producerRoot = join(root, 'dialogix');
  const publicationDirectory = join(producerRoot, '.gubern', 'bridge');
  await mkdir(publicationDirectory, { recursive: true, mode: 0o700 });
  const pkg = {
    ...pkgBase, workspace_id: 'dialogix', producer_id: 'dialogix-prod-1', capabilities: ['ticketing'],
  };
  await writeFile(join(publicationDirectory, 'capabilities.json'), JSON.stringify(pkg), { mode: 0o600 });
  const stateDirectory = join(root, '.gubern');
  await mkdir(stateDirectory, { mode: 0o700 });
  await writeFile(join(stateDirectory, 'bridge-access.yaml'), [
    'version: 1', 'grants:', '  - consumer_workspace_id: firmvs', '    producer_workspace_id: dialogix',
    '    permission: project.capabilities.read', '    status: approved', '',
  ].join('\n'), { mode: 0o600 });
  const env = { GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'), GUBERN_WORKSPACE_DIALOGIX: producerRoot };

  const caps = capture(root, env);
  assert.equal(await runCli(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], caps.io), 0, caps.output().stderr);
  const capsJson = JSON.parse(caps.output().stdout) as Record<string, unknown>;
  assert.equal(capsJson.producer_id, 'dialogix-prod-1');
  assert.equal(capsJson.producer_classification, 'producer_declared');
  assert.equal((capsJson.clock_evaluation as Record<string, unknown>).producer_id, 'dialogix-prod-1');

  // Pacote v1 (sem producer_id) pela mesma CLI: intacto, unverified nomeado.
  await writeFile(
    join(publicationDirectory, 'capabilities.json'),
    JSON.stringify({ ...pkgBase, workspace_id: 'dialogix', capabilities: ['ticketing'] }),
    { mode: 0o600 },
  );
  const capsV1 = capture(root, env);
  assert.equal(await runCli(['bridge', 'capabilities', 'dialogix', '--workspace', 'firmvs'], capsV1.io), 0, capsV1.output().stderr);
  const capsV1Json = JSON.parse(capsV1.output().stdout) as Record<string, unknown>;
  assert.equal(capsV1Json.producer_id, null);
  assert.equal(capsV1Json.producer_classification, 'producer_unverified');

  // Ledger freshness: evento com produtor declarado aparece nomeado.
  await appendLedgerEvent(stateDirectory, {
    event_type: 'source.snapshot', workspace_id: 'firmvs', producer_id: 'erp-sync-1', ...SOURCE,
  });
  const freshness = capture(root, env);
  assert.equal(await runCli(
    ['ledger', 'freshness', '--stale-after', '3600', '--output', 'json'], freshness.io,
  ), 0, freshness.output().stderr);
  const freshnessJson = JSON.parse(freshness.output().stdout) as { sources: Array<Record<string, unknown>> };
  const entry = freshnessJson.sources.find((s) => s.source_system === 'firmvs-erp');
  assert.equal(entry?.producer_id, 'erp-sync-1');
  assert.equal(entry?.producer_classification, 'producer_declared');
});
