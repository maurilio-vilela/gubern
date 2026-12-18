import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseApproverRegistry, signGrantApproval, type ApproverRegistry } from '../src/approver-signature.js';
import { createGrantIssuanceApproval, type ConnectorGrantIssuance } from '../src/connector-grants.js';
import type { ConnectorDefinition } from '../src/connector-registry.js';
import { DurableConnectorGrantStore, GRANT_ISSUED_EVENT, GRANT_REVOKED_EVENT } from '../src/durable-connector-grants.js';
import { appendLedgerEvent, readEventLedger } from '../src/event-ledger.js';

// AUTO-14 (inventário nº 3): ramos não cobertos de durable-connector-grants pinados
// diretamente, SOMENTE TESTES (módulo GUB-012 sob gate; nenhum src/ tocado).
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const at = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();
const MINUTE = 60_000;

interface Approver { readonly privateKey: KeyObject; readonly publicBase64: string }

function keyPair(): Approver {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicBase64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}

const OWNER = keyPair();

function makeRegistry(): ApproverRegistry {
  return parseApproverRegistry({
    version: 1,
    approvers: [
      { approver_id: 'owner-user', key_id: 'owner-key-1', public_key_spki_base64: OWNER.publicBase64, revoked_at: null },
    ],
  });
}

function connector(): ConnectorDefinition {
  return {
    id: 'connection-dialogix-a',
    workspace_id: 'workspace-a',
    system_id: 'dialogix',
    display_name: 'Dialogix tenant A',
    interface: 'mcp',
    authority_domain: 'product_workspace',
    data_classification: 'confidential',
    risk_level: 'L2',
    declared_read_actions: ['customer.records.read'],
    declared_write_actions: ['customer.records.write'],
    requires_human_approval: true,
    status: 'proposed',
  };
}

function issuance(overrides: Partial<ConnectorGrantIssuance> = {}): ConnectorGrantIssuance {
  return {
    version: 1,
    grant_id: 'grant-cov-1',
    connection_id: 'connection-dialogix-a',
    secret_ref: 'vault:dialogix/tenant-a/operational',
    not_before: at(-60 * MINUTE),
    expires_at: at(60 * MINUTE),
    issuer: 'https://issuer.dialogix.example',
    audience: 'dialogix-operational',
    resource: 'dialogix://tenant-a/customers',
    provider_scopes: ['customer.records.read'],
    agent_id: 'agent-ceo',
    sponsor_id: 'owner-user',
    domain: 'tenant',
    product_id: 'dialogix',
    tenant_id: 'tenant-a',
    workspace_id: 'workspace-a',
    department_id: 'finance',
    requested_by: 'agent-ceo',
    ...overrides,
  };
}

function signed(target: ConnectorGrantIssuance) {
  const approval = createGrantIssuanceApproval({
    issuance: target,
    approval_id: 'approval-' + target.grant_id,
    approved_by: 'owner-user',
    approved_at: at(-5 * MINUTE),
    expires_at: at(15 * MINUTE),
  });
  return signGrantApproval(approval, 'owner-key-1', OWNER.privateKey);
}

async function freshState(t: test.TestContext): Promise<string> {
  const state = await mkdtemp(join(tmpdir(), 'gubern-auto14-'));
  t.after(async () => {
    await chmod(join(state, 'grants'), 0o700).catch(() => undefined);
    await chmod(join(state, 'grants', 'sync-checkpoint.json'), 0o600).catch(() => undefined);
    await chmod(join(state, 'events', 'ledger.ndjson'), 0o600).catch(() => undefined);
    await rm(state, { recursive: true, force: true });
  });
  return state;
}

function hashRecord(sequence: number, previousHash: string | null, event: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify({ sequence, previous_hash: previousHash, event }), 'utf8')
    .digest('hex');
}

function baseEvent(): Record<string, unknown> {
  return {
    event_id: '00000000-0000-4000-8000-0000000000aa',
    event_type: 'task.plan.updated',
    occurred_at: NOW.toISOString(),
    recorded_at: NOW.toISOString(),
    source: 'gubern-cli',
    workspace_id: 'workspace-a',
    actor: { type: 'system', id: 'test' },
    payload: { note: 'cov' },
  };
}

function validSourceGroup(event: Record<string, unknown>): void {
  event.source_system = 'dialogix';
  event.source_event_id = 'evt-123';
  event.connection_id = 'connection-dialogix-a';
  event.source_observed_at = NOW.toISOString();
  event.source_received_at = NOW.toISOString();
}

// Linha canônica seguinte à cabeça atual do ledger, com hash interno coerente.
async function craftNextLine(
  state: string,
  mutate?: (event: Record<string, unknown>) => void,
  override?: { sequence?: number; previousHash?: string },
): Promise<string> {
  const records = await readEventLedger(state);
  const last = records.at(-1)!;
  const event = baseEvent();
  mutate?.(event);
  const sequence = override?.sequence ?? last.sequence + 1;
  const previousHash = override?.previousHash ?? last.record_hash;
  const record = {
    sequence,
    previous_hash: previousHash,
    event,
    record_hash: hashRecord(sequence, previousHash, event),
  };
  return JSON.stringify(record) + '\n';
}

test('AUTO-14: cauda incremental com forma/proveniência inválida falha fechado sem avançar o cursor', async (t) => {
  const state = await freshState(t);
  const registry = makeRegistry();
  const inc = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: false });
  const g1 = issuance({ grant_id: 'grant-cov-tail' });
  assert.equal((await inc.issue(g1, connector(), signed(g1))).ok, true);

  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const original = await readFile(ledgerPath, 'utf8');
  const seqBefore = inc.syncedSequence;

  const cases: Array<{ name: string; line: () => Promise<string>; pattern: RegExp }> = [
    {
      name: 'event_id fora do formato v4',
      line: () => craftNextLine(state, (e) => { e.event_id = 'nao-e-uuid'; }),
      pattern: /Estrutura inválida no Event Ledger na sequência 2\./,
    },
    {
      name: 'producer_id declarado inválido (ADR-0053 espelhado)',
      line: () => craftNextLine(state, (e) => { e.producer_id = 'BAD ID'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'proveniência parcial (só source_system)',
      line: () => craftNextLine(state, (e) => { e.source_system = 'dialogix'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'source_system inválido no grupo completo',
      line: () => craftNextLine(state, (e) => { validSourceGroup(e); e.source_system = 'Bad_System'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'source_event_id inválido no grupo completo',
      line: () => craftNextLine(state, (e) => { validSourceGroup(e); e.source_event_id = '-evt'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'connection_id inválido no grupo completo',
      line: () => craftNextLine(state, (e) => { validSourceGroup(e); e.connection_id = 'bad id'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'source_observed_at não-data no grupo completo',
      line: () => craftNextLine(state, (e) => { validSourceGroup(e); e.source_observed_at = 'nao-data'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'source_received_at não-canônico no grupo completo',
      line: () => craftNextLine(state, (e) => { validSourceGroup(e); e.source_received_at = '2026-01-01'; }),
      pattern: /Proveniência de fonte inválida na sequência 2\./,
    },
    {
      name: 'linha não-JSON na cauda',
      line: async () => 'isto-nao-e-json\n',
      pattern: /Event Ledger contém JSON inválido na sequência 2\./,
    },
    {
      name: 'linha JSON válida mas não-canônica (espaço após a chave)',
      line: async () => (await craftNextLine(state)).replace('{"sequence":', '{ "sequence": '),
      pattern: /Estrutura inválida no Event Ledger na sequência 2\./,
    },
    {
      name: 'sequência divergente da esperada',
      line: () => craftNextLine(state, undefined, { sequence: 99 }),
      pattern: /Estrutura inválida no Event Ledger na sequência 2\./,
    },
    {
      name: 'chave inesperada no registro do ledger',
      line: async () => {
        const record = JSON.parse((await craftNextLine(state)).trim()) as Record<string, unknown>;
        record.zz_extra = 1;
        return JSON.stringify(record) + '\n';
      },
      pattern: /Estrutura inválida no Event Ledger na sequência 2\./,
    },
    {
      name: 'previous_hash divergente da âncora',
      line: () => craftNextLine(state, undefined, { previousHash: '0'.repeat(64) }),
      pattern: /Quebra na cadeia do Event Ledger na sequência 2\./,
    },
  ];

  for (const c of cases) {
    await writeFile(ledgerPath, original + (await c.line()), { mode: 0o600 });
    await assert.rejects(() => inc.sync(), c.pattern, c.name);
    assert.equal(inc.syncedSequence, seqBefore, c.name + ': cursor não avançou');
    await writeFile(ledgerPath, original, { mode: 0o600 });
    assert.deepEqual(await inc.sync(), { applied: 0, rejected: 0, invalidation_failures: 0 }, c.name + ': restaura limpo');
  }

  // Controle positivo: grupo de proveniência completo + producer_id válido sincroniza.
  const goodLine = await craftNextLine(state, (e) => {
    validSourceGroup(e);
    e.producer_id = 'producer-x';
  });
  await appendFile(ledgerPath, goodLine, 'utf8');
  assert.deepEqual(await inc.sync(), { applied: 0, rejected: 0, invalidation_failures: 0 });
  assert.equal(inc.syncedSequence, seqBefore + 1);
});

async function setupInc(t: test.TestContext): Promise<{
  state: string; inc: DurableConnectorGrantStore; ledgerPath: string; original: string;
}> {
  const state = await freshState(t);
  const registry = makeRegistry();
  const inc = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: false });
  const g1 = issuance({ grant_id: 'grant-cov-inc' });
  assert.equal((await inc.issue(g1, connector(), signed(g1))).ok, true);
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const original = await readFile(ledgerPath, 'utf8');
  return { state, inc, ledgerPath, original };
}

test('AUTO-14: fallback incremental — ledger permissivo, ausente, gigante, âncora sem newline e âncora válida divergente', async (t) => {
  // (a) ledger 0644: trySyncIncremental devolve null e o replay completo recusa permissões amplas.
  {
    const { inc, ledgerPath, original } = await setupInc(t);
    const before = inc.syncTelemetry.full_replays;
    await chmod(ledgerPath, 0o644);
    await assert.rejects(() => inc.sync(), /permissões amplas/);
    assert.equal(inc.syncTelemetry.full_replays, before + 1, 'caiu para replay completo');
    await chmod(ledgerPath, 0o600);
    await writeFile(ledgerPath, original, { mode: 0o600 });
    await inc.sync();
  }
  // (b) ledger removido com cursor estabelecido: divergência nomeada, sem replay silencioso.
  {
    const { inc, ledgerPath, original } = await setupInc(t);
    await rm(ledgerPath);
    await assert.rejects(() => inc.sync(), /Event Ledger divergiu do estado de grants já sincronizado\./);
    await writeFile(ledgerPath, original, { mode: 0o600 });
    await inc.sync();
  }
  // (c) ledger acima de 16 MiB: recusa antes de ler a cauda.
  {
    const { inc, ledgerPath, original } = await setupInc(t);
    await truncate(ledgerPath, 16 * 1024 * 1024 + 1);
    await assert.rejects(() => inc.sync(), /Event Ledger excede o limite máximo de 16 MiB\./);
    await writeFile(ledgerPath, original, { mode: 0o600 });
    await inc.sync();
  }
  // (d) último byte da âncora sem '\n' (mesmo tamanho): cai para replay completo, que recusa truncado.
  {
    const { inc, ledgerPath, original } = await setupInc(t);
    const withoutNewline = original.slice(0, -1) + ' ';
    assert.equal(Buffer.byteLength(withoutNewline), Buffer.byteLength(original));
    await writeFile(ledgerPath, withoutNewline, { mode: 0o600 });
    const before = inc.syncTelemetry.full_replays;
    await assert.rejects(() => inc.sync(), /Event Ledger/);
    assert.equal(inc.syncTelemetry.full_replays, before + 1);
    await writeFile(ledgerPath, original, { mode: 0o600 });
    await inc.sync();
  }
  // (e) âncora substituída por outro registro válido de MESMO tamanho (hash interno coerente,
  // mas divergente do cursor): fallback -> replay completo denuncia divergência de prefixo.
  {
    const { state, inc, ledgerPath, original } = await setupInc(t);
    const records = await readEventLedger(state);
    const head = records[0]!;
    const altEvent = {
      ...head.event,
      payload: { ...head.event.payload, resource: 'dialogix://tenant-a/customerx' },
    } as Record<string, unknown>;
    const altRecord = {
      sequence: head.sequence,
      previous_hash: head.previous_hash,
      event: altEvent,
      record_hash: hashRecord(head.sequence, head.previous_hash, altEvent),
    };
    const altLine = JSON.stringify(altRecord) + '\n';
    assert.equal(Buffer.byteLength(altLine), Buffer.byteLength(original), 'mesmo tamanho do arquivo-âncora único');
    await writeFile(ledgerPath, altLine, { mode: 0o600 });
    const before = inc.syncTelemetry.full_replays;
    await assert.rejects(() => inc.sync(), /divergiu/);
    assert.equal(inc.syncTelemetry.full_replays, before + 1);
    await writeFile(ledgerPath, original, { mode: 0o600 });
    await inc.sync();
  }
  // (f) diretório events substituído por arquivo regular: lstat da cauda falha não-ENOENT,
  // o incremental devolve null e o replay completo recusa sem vazar caminho.
  {
    const { state, inc } = await setupInc(t);
    const before = inc.syncTelemetry.full_replays;
    await rm(join(state, 'events'), { recursive: true, force: true });
    await writeFile(join(state, 'events'), 'nao-pasta', { mode: 0o600 });
    await assert.rejects(() => inc.sync(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes(state), 'sem caminho absoluto na mensagem');
      return true;
    });
    assert.equal(inc.syncTelemetry.full_replays, before + 1);
  }
});

test('AUTO-14: persistence_failed e conflito de idempotência em issue/revoke', async (t) => {
  const registry = makeRegistry();
  // (a) issue com ledger somente-leitura (0400): append falha sem ser idempotência.
  {
    const state = await freshState(t);
    const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });
    const g1 = issuance({ grant_id: 'grant-cov-ro-1' });
    assert.equal((await store.issue(g1, connector(), signed(g1))).reason, 'issued');
    const ledgerPath = join(state, 'events', 'ledger.ndjson');
    await chmod(ledgerPath, 0o400);
    const g2 = issuance({ grant_id: 'grant-cov-ro-2' });
    const failed = await store.issue(g2, connector(), signed(g2));
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, 'persistence_failed');
    assert.equal(store.get('grant-cov-ro-2'), null);
    await chmod(ledgerPath, 0o600);
  }
  // (b) chave de idempotência ocupada por evento forjado rejeitado no replay: issue válido
  // bate no conflito e termina grant_conflict, sem armazenar.
  {
    const state = await freshState(t);
    await appendLedgerEvent(state, {
      event_type: GRANT_ISSUED_EVENT,
      workspace_id: 'workspace-a',
      actor_type: 'owner',
      actor_id: 'owner-user',
      idempotency_key: 'connector-grant-issued:grant-cov-idem',
      payload: { grant_id: 'grant-cov-idem', note: 'forjado' },
    });
    const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });
    assert.deepEqual(store.rejections.map((r) => r.reason), ['malformed']);
    const target = issuance({ grant_id: 'grant-cov-idem' });
    const result = await store.issue(target, connector(), signed(target));
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'grant_conflict');
    assert.equal(store.get('grant-cov-idem'), null);
  }
  // (c) revoke com ledger somente-leitura: persistence_failed e grant segue ativo.
  {
    const state = await freshState(t);
    const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });
    const g1 = issuance({ grant_id: 'grant-cov-ro-revoke' });
    assert.equal((await store.issue(g1, connector(), signed(g1))).reason, 'issued');
    const ledgerPath = join(state, 'events', 'ledger.ndjson');
    await chmod(ledgerPath, 0o400);
    const failed = await store.revoke({ grant_id: 'grant-cov-ro-revoke', revoked_by: 'owner-user', reason: 'rotation' });
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, 'persistence_failed');
    assert.equal(store.statusOf('grant-cov-ro-revoke'), 'active');
    await chmod(ledgerPath, 0o600);
  }
  // (d) [ABERTA] revoke cuja chave foi ocupada por revogação forjada rejeitada no replay:
  // o ramo de conflito devolve already_revoked/ok mesmo com o grant ainda ativo.
  {
    const state = await freshState(t);
    const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });
    const g1 = issuance({ grant_id: 'grant-cov-idem-revoke' });
    assert.equal((await store.issue(g1, connector(), signed(g1))).reason, 'issued');
    await appendLedgerEvent(state, {
      event_type: GRANT_REVOKED_EVENT,
      workspace_id: 'workspace-a',
      actor_type: 'cli',
      actor_id: 'owner-user',
      idempotency_key: 'connector-grant-revoked:grant-cov-idem-revoke',
      payload: {
        grant_id: 'grant-cov-idem-revoke',
        issuance_hash: '0'.repeat(64),
        revoked_at: at(0),
        revoked_by: 'owner-user',
        reason: 'rotation',
      },
    });
    const result = await store.revoke({ grant_id: 'grant-cov-idem-revoke', revoked_by: 'owner-user', reason: 'rotation' });
    assert.equal(result.reason, 'already_revoked');
    assert.equal(result.ok, true);
    assert.equal(store.statusOf('grant-cov-idem-revoke'), 'active', 'comportamento atual pinado [ABERTA]: ok sem revogar');
  }
});

test('AUTO-14: applyIssued rejeita malformed por campo ausente e por emissão inválida ao hashear', async (t) => {
  const state = await freshState(t);
  const registry = makeRegistry();
  const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: false, checkpoint: false });

  // provider_scopes íntegros, mas sem 'issuer' (e demais textos): text() lança -> malformed.
  await appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT,
    workspace_id: 'workspace-a',
    actor_type: 'owner',
    actor_id: 'owner-user',
    payload: {
      grant_id: 'grant-cov-notext',
      provider_scopes: ['customer.records.read'],
      tenant_id: null,
    },
  });
  // Todos os textos presentes, mas domain fora do enum: grantIssuanceHash lança -> malformed.
  await appendLedgerEvent(state, {
    event_type: GRANT_ISSUED_EVENT,
    workspace_id: 'workspace-a',
    actor_type: 'owner',
    actor_id: 'owner-user',
    payload: {
      grant_id: 'grant-cov-badhash',
      connection_id: 'connection-dialogix-a',
      vault_ref: 'vault:dialogix/tenant-a/operational',
      not_before: at(-60 * MINUTE),
      expires_at: at(60 * MINUTE),
      issuer: 'https://issuer.dialogix.example',
      audience: 'dialogix-operational',
      resource: 'dialogix://tenant-a/customers',
      provider_scopes: ['customer.records.read'],
      agent_id: 'agent-ceo',
      sponsor_id: 'owner-user',
      domain: 'bogus-domain',
      product_id: 'dialogix',
      tenant_id: 'tenant-a',
      workspace_id: 'workspace-a',
      department_id: 'finance',
      requested_by: 'agent-ceo',
      issuance_hash: '0'.repeat(64),
      issued_at: at(-5 * MINUTE),
      approval_id: 'approval-grant-cov-badhash',
      approved_by: 'owner-user',
      approved_at: at(-5 * MINUTE),
      approval_expires_at: at(15 * MINUTE),
      approver_key_id: 'owner-key-1',
      approval_signature: 'AAAA',
    },
  });

  const outcome = await store.sync();
  assert.equal(outcome.rejected, 2);
  assert.deepEqual(
    store.rejections.map((r) => [r.grant_id, r.reason]),
    [['grant-cov-notext', 'malformed'], ['grant-cov-badhash', 'malformed']],
  );
  assert.equal(store.get('grant-cov-notext'), null);
  assert.equal(store.get('grant-cov-badhash'), null);
});

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(obj[key])).join(',') + '}';
}

function resealed(doc: Record<string, unknown>): string {
  const payload = {
    schema_version: doc.schema_version,
    ledger_anchor: doc.ledger_anchor,
    registry_fingerprint: doc.registry_fingerprint,
    grants: doc.grants,
    rejections: doc.rejections,
  };
  doc.state_sha256 = createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
  return JSON.stringify(doc, null, 2) + '\n';
}

async function stateWithCheckpoint(t: test.TestContext): Promise<{
  state: string; registry: ApproverRegistry; cpPath: string; cpDir: string; ledgerPath: string; validRaw: string;
}> {
  const state = await freshState(t);
  const registry = makeRegistry();
  const writer = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  const g1 = issuance({ grant_id: 'grant-cov-cp' });
  assert.equal((await writer.issue(g1, connector(), signed(g1))).reason, 'issued');
  const cpDir = join(state, 'grants');
  const cpPath = join(cpDir, 'sync-checkpoint.json');
  const ledgerPath = join(state, 'events', 'ledger.ndjson');
  const validRaw = await readFile(cpPath, 'utf8');
  return { state, registry, cpPath, cpDir, ledgerPath, validRaw };
}

function openCold(state: string, registry: ApproverRegistry): Promise<DurableConnectorGrantStore> {
  return DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
}

test('AUTO-14: checkpoint estruturalmente adulterado é descartado em favor do replay completo', async (t) => {
  const cases: Array<{
    name: string;
    mutate: (doc: Record<string, unknown>) => string;
    expectGrant: boolean;
  }> = [
    {
      name: 'chave de topo inesperada',
      mutate: (doc) => JSON.stringify({ ...doc, zz_extra: 1 }, null, 2) + '\n',
      expectGrant: true,
    },
    {
      name: 'chave de âncora inesperada',
      mutate: (doc) => {
        (doc.ledger_anchor as Record<string, unknown>).zz_extra = 1;
        return JSON.stringify(doc, null, 2) + '\n';
      },
      expectGrant: true,
    },
    {
      name: 'âncora com sequência zero',
      mutate: (doc) => {
        (doc.ledger_anchor as Record<string, unknown>).sequence = 0;
        return JSON.stringify(doc, null, 2) + '\n';
      },
      expectGrant: true,
    },
    {
      name: 'record com domínio inválido (hash da emissão lança na re-verificação)',
      mutate: (doc) => {
        const grants = doc.grants as Array<{ record: Record<string, unknown> }>;
        grants[0]!.record.domain = 'bogus-domain';
        return resealed(doc);
      },
      expectGrant: true,
    },
    {
      name: 'proof com recorded_at anterior à aprovação (janela inválida, assinatura íntegra)',
      mutate: (doc) => {
        const grants = doc.grants as Array<{ proof: Record<string, unknown> }>;
        grants[0]!.proof.recorded_at = at(-10 * MINUTE);
        return resealed(doc);
      },
      expectGrant: true,
    },
  ];

  for (const c of cases) {
    const { state, registry, cpPath, validRaw } = await stateWithCheckpoint(t);
    const doc = JSON.parse(validRaw) as Record<string, unknown>;
    await writeFile(cpPath, c.mutate(doc), { mode: 0o600 });
    const cold = await openCold(state, registry);
    assert.equal(cold.syncTelemetry.checkpoint_loads, 0, c.name);
    assert.equal(cold.syncTelemetry.checkpoint_discards, 1, c.name);
    assert.equal(cold.syncTelemetry.full_replays, 1, c.name);
    assert.equal(cold.statusOf('grant-cov-cp'), c.expectGrant ? 'active' : null, c.name);
  }
});

test('AUTO-14: checkpoint sem âncora verificável no ledger é descartado (ledger ausente ou truncado)', async (t) => {
  // Ledger removido: verifyLedgerAnchor falha no lstat; o replay sobre ledger vazio não inventa grant.
  {
    const { state, registry, ledgerPath } = await stateWithCheckpoint(t);
    await rm(ledgerPath);
    const cold = await openCold(state, registry);
    assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
    assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
    assert.equal(cold.get('grant-cov-cp'), null);
    assert.equal(cold.syncedSequence, 0);
  }
  // Ledger truncado abaixo do synced_byte_offset da âncora.
  {
    const { state, registry, ledgerPath } = await stateWithCheckpoint(t);
    await writeFile(ledgerPath, '', { mode: 0o600 });
    const cold = await openCold(state, registry);
    assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
    assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
    assert.equal(cold.get('grant-cov-cp'), null);
  }
});

test('AUTO-14: varreduras de caminho do checkpoint (diretório amplo, ausente, ilegível)', async (t) => {
  // Diretório grants com permissões amplas: descarte nomeado, replay recupera.
  {
    const { state, registry, cpDir } = await stateWithCheckpoint(t);
    await chmod(cpDir, 0o755);
    const cold = await openCold(state, registry);
    assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
    assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
    assert.equal(cold.statusOf('grant-cov-cp'), 'active');
    await chmod(cpDir, 0o700);
  }
  // Arquivo de checkpoint ausente com diretório presente: sem descarte, replay completo.
  {
    const { state, registry, cpPath } = await stateWithCheckpoint(t);
    await rm(cpPath);
    const cold = await openCold(state, registry);
    assert.equal(cold.syncTelemetry.checkpoint_discards, 0);
    assert.equal(cold.syncTelemetry.checkpoint_loads, 0);
    assert.equal(cold.syncTelemetry.full_replays, 1);
    assert.equal(cold.statusOf('grant-cov-cp'), 'active');
  }
  // Diretório grants sem acesso (0000): o lstat do arquivo falha não-ENOENT -> descarte, replay recupera.
  {
    const { state, registry, cpDir } = await stateWithCheckpoint(t);
    await chmod(cpDir, 0o000);
    try {
      const cold = await openCold(state, registry);
      assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
      assert.equal(cold.statusOf('grant-cov-cp'), 'active');
    } finally {
      await chmod(cpDir, 0o700);
    }
  }
  // Arquivo de checkpoint ilegível (0000): open/read falha -> descarte, replay recupera.
  {
    const { state, registry, cpPath } = await stateWithCheckpoint(t);
    await chmod(cpPath, 0o000);
    try {
      const cold = await openCold(state, registry);
      assert.equal(cold.syncTelemetry.checkpoint_discards, 1);
      assert.equal(cold.statusOf('grant-cov-cp'), 'active');
    } finally {
      await chmod(cpPath, 0o600);
    }
  }
});

test('AUTO-14: checkpoint restaura grant revogado na abertura fria', async (t) => {
  const state = await freshState(t);
  const registry = makeRegistry();
  const writer = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
  const g1 = issuance({ grant_id: 'grant-cov-cp-revoked' });
  assert.equal((await writer.issue(g1, connector(), signed(g1))).reason, 'issued');
  assert.equal((await writer.revoke({ grant_id: 'grant-cov-cp-revoked', revoked_by: 'owner-user', reason: 'rotation' })).reason, 'revoked');

  const cold = await openCold(state, registry);
  assert.equal(cold.syncTelemetry.checkpoint_loads, 1);
  assert.equal(cold.syncTelemetry.checkpoint_discards, 0);
  assert.equal(cold.statusOf('grant-cov-cp-revoked'), 'revoked');
  assert.equal(cold.get('grant-cov-cp-revoked')!.revoked_by, 'owner-user');
});

test('AUTO-14: falha ao persistir checkpoint é best-effort e nunca derruba o sync aplicado', async (t) => {
  const registry = makeRegistry();
  // Diretório grants somente-leitura (0500): a escrita do tmp falha e é engolida.
  {
    const state = await freshState(t);
    const cpDir = join(state, 'grants');
    await mkdir(cpDir, { recursive: true, mode: 0o700 });
    await chmod(cpDir, 0o500);
    try {
      const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
      const g1 = issuance({ grant_id: 'grant-cov-cpfail' });
      const result = await store.issue(g1, connector(), signed(g1));
      assert.equal(result.reason, 'issued');
      assert.equal(store.statusOf('grant-cov-cpfail'), 'active');
      assert.equal(store.syncTelemetry.checkpoint_writes, 0);
      await assert.rejects(() => stat(join(cpDir, 'sync-checkpoint.json')), /ENOENT/);
    } finally {
      await chmod(cpDir, 0o700);
    }
  }
  // Caminho grants como arquivo regular: mkdir da persistência lança e é engolido pelo catch externo.
  {
    const state = await freshState(t);
    await writeFile(join(state, 'grants'), 'nao-pasta', { mode: 0o600 });
    const store = await DurableConnectorGrantStore.open(state, { registry, now: () => NOW, incremental: true, checkpoint: true });
    assert.equal(store.syncTelemetry.checkpoint_discards, 1);
    const g1 = issuance({ grant_id: 'grant-cov-cpfile' });
    const result = await store.issue(g1, connector(), signed(g1));
    assert.equal(result.reason, 'issued');
    assert.equal(store.statusOf('grant-cov-cpfile'), 'active');
    assert.equal(store.syncTelemetry.checkpoint_writes, 0);
  }
});
