import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import type { ConnectorGrantRecord, ConnectorGrantStatus } from '../src/connector-grants.js';
import {
  InMemorySecretVault,
  SecretLease,
  SecretVaultError,
  UnavailableSecretVault,
  resolveGrantSecret,
  type GrantSource,
} from '../src/secret-vault.js';

const VALUE = Buffer.from('fixture-value-not-a-real-secret');

function record(overrides: Partial<ConnectorGrantRecord> = {}): ConnectorGrantRecord {
  return {
    grant_id: 'grant-operational',
    connection_id: 'connection-dialogix-a',
    secret_ref: 'vault:dialogix/tenant-a/operational',
    not_before: '2026-12-16T09:00:00.000Z',
    expires_at: '2026-12-16T11:00:00.000Z',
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
    issuance_hash: 'a'.repeat(64),
    issued_at: '2026-12-16T09:00:00.000Z',
    requested_by: 'agent-ceo',
    approved_by: 'owner-user',
    revoked_at: null,
    revoked_by: null,
    revocation_reason: null,
    ...overrides,
  };
}

function source(entry: ConnectorGrantRecord | null, status: ConnectorGrantStatus | null): GrantSource & { syncs: number } {
  const state = {
    syncs: 0,
    async sync() { state.syncs += 1; },
    get: () => entry,
    statusOf: () => status,
  };
  return state;
}

function vault(): InMemorySecretVault {
  const memory = new InMemorySecretVault();
  memory.put('vault:dialogix/tenant-a/operational', VALUE, 'workspace-a', 'tenant');
  return memory;
}

async function reason(promise: Promise<unknown>): Promise<string> {
  try { await promise; } catch (error) { if (error instanceof SecretVaultError) return error.reason; throw error; }
  return 'resolved';
}

test('an active grant resolves to a lease that never serializes its value', async () => {
  const grants = source(record(), 'active');
  const lease = await resolveGrantSecret(grants, vault(), 'grant-operational', 'workspace-a');
  assert.equal(grants.syncs, 1, 'the durable registry is synced before resolving');
  assert.equal(await lease.use((value) => value.equals(VALUE)), true);
  const rendered = [JSON.stringify(lease), String(lease), `${lease}`, inspect(lease), JSON.stringify({ lease })];
  for (const text of rendered) assert.ok(!text.includes('fixture-value'), text);
  lease.dispose();
  assert.equal(lease.disposed, true);
  assert.equal(await reason(lease.use(() => 1)), 'lease_disposed');
});

test('dispose zeroes the buffer seen by use', async () => {
  const lease = new SecretLease('vault:x', VALUE);
  let seen: Buffer | null = null;
  await lease.use((value) => { seen = value; });
  lease.dispose();
  assert.equal(seen!.every((byte) => byte === 0), true);
  assert.equal(VALUE.toString(), 'fixture-value-not-a-real-secret', 'the caller copy is untouched');
});

test('resolution fails closed for missing, foreign, inactive grants and scope mismatches', async () => {
  assert.equal(await reason(resolveGrantSecret(source(null, null), vault(), 'grant-operational', 'workspace-a')), 'grant_not_found');
  assert.equal(await reason(resolveGrantSecret(source(record(), 'active'), vault(), 'grant-operational', 'workspace-b')), 'scope_denied');
  for (const status of ['revoked', 'expired', 'pending'] as const) {
    assert.equal(await reason(resolveGrantSecret(source(record(), status), vault(), 'grant-operational', 'workspace-a')), 'grant_inactive');
  }
  assert.equal(await reason(resolveGrantSecret(source(record(), 'active'), vault(), '../etc', 'workspace-a')), 'invalid_ref');
  const otherDomain = new InMemorySecretVault();
  otherDomain.put('vault:dialogix/tenant-a/operational', VALUE, 'workspace-a', 'product_master');
  assert.equal(await reason(resolveGrantSecret(source(record(), 'active'), otherDomain, 'grant-operational', 'workspace-a')), 'scope_denied');
  assert.equal(await reason(resolveGrantSecret(source(record({ secret_ref: 'vault:missing' }), 'active'), vault(), 'grant-operational', 'workspace-a')), 'ref_not_found');
});

test('the default vault resolves nothing', async () => {
  assert.equal(await reason(resolveGrantSecret(source(record(), 'active'), new UnavailableSecretVault(), 'grant-operational', 'workspace-a')), 'vault_unavailable');
});
