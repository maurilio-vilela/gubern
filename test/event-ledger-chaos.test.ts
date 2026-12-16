import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../src/cli.js';
import { appendLedgerEvent } from '../src/event-ledger.js';

// Offline chaos/recovery suite for the persisted Event Ledger
// (`events/ledger.ndjson`, GUB-017, Frente 83): the read-only readers are
// `ledger verify|list|summary|freshness|gaps|trace` and `alerts`, all fed by
// `readEventLedger`/`verifyEventLedger` (`validateAndVerifyRecords`).
// Corruption, truncation or cross-workspace tampering anywhere in the chain
// — addressed workspace or not — must close every reading fail-closed:
// non-zero exit, empty stdout and byte-identical state, without exposing
// another workspace's event. The write paths (`appendLedgerEvent`,
// `recordLocalEvent`, runtime dispatch) are intentionally NOT exercised over
// tampered state. A fully coherent chain rewrite (recomputing
// `sequence`/`previous_hash`/`record_hash` of every line with otherwise
// writer-shaped events) is indistinguishable for a local reader — there is
// no external signature — so that residue is documented and proven as a
// control, not demanded as rejection (handoff decision 4); shape-invalid
// events are still rejected even with a recomputed hash. Seeding uses the
// real store API (`appendLedgerEvent`) over a test temp directory, never
// over real `.gubern/`, as in Frentes 72/76–82.

const FIRMVS_SENTINEL = 'CHAOS83FIRMVS';
const DIALOGIX_SENTINEL = 'CHAOS83DIALOGIX';
const JUNK_MARKER = 'CHAOS83JUNKMARKER';
const CORR_FIRMVS = 'corr-firmvs-1';
const CORR_DIALOGIX = 'corr-dialogix-1';

function capture(cwd: string, env: NodeJS.ProcessEnv = {}) {
  let stdout = '';
  let stderr = '';
  return {
    io: { cwd, env, stdout: (value: string) => { stdout += value; }, stderr: (value: string) => { stderr += value; } },
    output: () => ({ stdout, stderr }),
  };
}

const rootConfig = JSON.stringify({ version: 1, workspace_registry: 'config/workspaces.yaml', state_dir: '.gubern', default_workspace: null });
const registry = JSON.stringify({
  version: 1, platform: 'gubern', workspaces: [
    {
      id: 'firmvs', display_name: 'FIRMVS ERP', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_FIRMVS',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'firmvs-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
    {
      id: 'dialogix', display_name: 'Dialogix', kind: 'software', root_path_env: 'GUBERN_WORKSPACE_DIALOGIX',
      default_branch: 'main', context_sources: ['AGENTS.md'], policy: 'dialogix-engineering',
      authority_domain: 'product_workspace', enabled: true,
    },
  ],
});

interface ChaosFixture {
  readonly root: string;
  readonly state: string;
  readonly eventsDir: string;
  readonly ledgerPath: string;
  readonly env: NodeJS.ProcessEnv;
}

// Seeds healthy evidence through the real writer API: seq1 firmvs created,
// seq2 dialogix created, seq3 firmvs accepted with source provenance and
// the firmvs correlation, seq4 dialogix review. Tampering the dialogix
// lines (seq2/seq4) must still close firmvs-filtered readings.
async function seed(t: test.TestContext): Promise<ChaosFixture> {
  const root = await mkdtemp(join(tmpdir(), 'gubern-event-ledger-chaos-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await mkdir(join(root, 'firmvs'));
  await mkdir(join(root, 'dialogix'));
  await writeFile(join(root, 'gubern.yaml'), rootConfig);
  await writeFile(join(root, 'config', 'workspaces.yaml'), registry);
  const state = join(root, '.gubern');
  await mkdir(state, { mode: 0o700 });
  await appendLedgerEvent(state, {
    event_type: 'task.plan.created', workspace_id: 'firmvs', correlation_id: CORR_FIRMVS,
    occurred_at: '2026-12-15T10:00:00.000Z', payload: { detail: FIRMVS_SENTINEL },
  });
  await appendLedgerEvent(state, {
    event_type: 'task.plan.created', workspace_id: 'dialogix', correlation_id: CORR_DIALOGIX,
    occurred_at: '2026-12-15T09:00:00.000Z', payload: { detail: DIALOGIX_SENTINEL },
  });
  await appendLedgerEvent(state, {
    event_type: 'task.plan.accepted', workspace_id: 'firmvs', correlation_id: CORR_FIRMVS,
    occurred_at: '2026-12-15T11:00:00.000Z', source_system: 'erp-source', source_event_id: 'SRC-1',
    source_observed_at: '2026-12-15T10:30:00.000Z', connection_id: 'conn-1', payload: { status: 'completed' },
  });
  await appendLedgerEvent(state, {
    event_type: 'review.completed', workspace_id: 'dialogix',
    occurred_at: '2026-12-15T12:00:00.000Z', payload: { status: 'approved' },
  });
  return {
    root, state,
    eventsDir: join(state, 'events'),
    ledgerPath: join(state, 'events', 'ledger.ndjson'),
    env: {
      GUBERN_WORKSPACE_FIRMVS: join(root, 'firmvs'),
      GUBERN_WORKSPACE_DIALOGIX: join(root, 'dialogix'),
    },
  };
}

async function snapshotTree(directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && !entry.isSymbolicLink()) files.set(relative(directory, path), await readFile(path, 'utf8'));
      else files.set(relative(directory, path), '<non-regular>');
    }
  };
  await walk(directory);
  return files;
}

const READERS: Record<string, { args: string[]; includes: string[]; excludes: string[] }> = {
  verify: { args: ['ledger', 'verify'], includes: ['Integridade OK: 4 evento(s)'], excludes: [] },
  verifyJson: { args: ['ledger', 'verify', '--output', 'json'], includes: ['"event_count": 4', '"read_only": true'], excludes: [] },
  listAll: {
    args: ['ledger', 'list', '--output', 'json'],
    includes: [FIRMVS_SENTINEL, DIALOGIX_SENTINEL, '"total_events": 4'], excludes: [],
  },
  listFirmvs: {
    args: ['ledger', 'list', '--workspace', 'firmvs', '--output', 'json'],
    includes: [FIRMVS_SENTINEL, '"filtered_events": 2'], excludes: [DIALOGIX_SENTINEL, CORR_DIALOGIX],
  },
  listDialogix: {
    args: ['ledger', 'list', '--workspace', 'dialogix', '--output', 'json'],
    includes: [DIALOGIX_SENTINEL, '"filtered_events": 2'], excludes: [FIRMVS_SENTINEL, CORR_FIRMVS],
  },
  listFirmvsCreated: {
    args: ['ledger', 'list', '--workspace', 'firmvs', '--event-type', 'task.plan.created', '--output', 'json'],
    includes: [FIRMVS_SENTINEL, '"filtered_events": 1'], excludes: [DIALOGIX_SENTINEL],
  },
  summaryFirmvs: {
    args: ['ledger', 'summary', '--workspace', 'firmvs'],
    includes: ['"total_events": 2', '"firmvs": 2'], excludes: ['"dialogix": 2', DIALOGIX_SENTINEL],
  },
  summaryAll: {
    args: ['ledger', 'summary'],
    includes: ['"total_events": 4', '"firmvs": 2', '"dialogix": 2'], excludes: [],
  },
  freshnessFirmvs: {
    args: ['ledger', 'freshness', '--stale-after', '3600', '--workspace', 'firmvs', '--output', 'json'],
    includes: ['"source_system": "erp-source"', '"connection_id": "conn-1"'], excludes: [DIALOGIX_SENTINEL],
  },
  gapsFirmvs: {
    args: ['ledger', 'gaps', '--workspace', 'firmvs', '--output', 'json'],
    includes: ['"events_checked": 4', '"read_only": true', '"evidence_backfilled": false'], excludes: [DIALOGIX_SENTINEL],
  },
  traceFirmvs: {
    args: ['ledger', 'trace', '--correlation', CORR_FIRMVS, '--output', 'json'],
    includes: ['"correlation_id": "' + CORR_FIRMVS + '"', '"total_events": 2', '"events_checked": 4'],
    excludes: [DIALOGIX_SENTINEL, CORR_DIALOGIX],
  },
  alertsJson: {
    args: ['alerts', '--stale-after', '3600', '--output', 'json'],
    includes: ['"total_alerts":', '"read_only": true'], excludes: [],
  },
};

const READER_NAMES = Object.keys(READERS);

async function runReader(fixture: ChaosFixture, reader: string) {
  const run = capture(fixture.root, fixture.env);
  const code = await runCli(READERS[reader]!.args, run.io);
  return { run, code };
}

async function assertReaderHealthy(fixture: ChaosFixture, reader: string): Promise<string> {
  const { run, code } = await runReader(fixture, reader);
  assert.equal(code, 0, reader + ': ' + run.output().stderr);
  for (const expected of READERS[reader]!.includes) assert.ok(run.output().stdout.includes(expected), reader + ' sem ' + expected);
  for (const forbidden of READERS[reader]!.excludes) assert.equal(run.output().stdout.includes(forbidden), false, reader + ' vazou ' + forbidden);
  return run.output().stdout;
}

// Applies the corruption, proves every reader closes (non-zero exit, empty
// stdout, no sentinel exposed, byte-identical state), restores the original
// bytes and proves the healthy paths again.
async function assertChaosCloses(
  fixture: ChaosFixture,
  corrupt: (fixture: ChaosFixture) => Promise<() => Promise<void>>,
): Promise<void> {
  const restore = await corrupt(fixture);
  const corrupted = await snapshotTree(fixture.state);
  for (const reader of READER_NAMES) {
    const { run, code } = await runReader(fixture, reader);
    assert.equal(code, 1, reader + ' deveria falhar fechado; stdout=' + JSON.stringify(run.output().stdout.slice(0, 200)));
    assert.equal(run.output().stdout, '', reader);
    assert.notEqual(run.output().stderr, '', reader);
    assert.equal(run.output().stderr.includes(FIRMVS_SENTINEL), false, reader);
    assert.equal(run.output().stderr.includes(DIALOGIX_SENTINEL), false, reader);
    assert.equal(run.output().stderr.includes(JUNK_MARKER), false, reader);
  }
  assert.deepEqual(await snapshotTree(fixture.state), corrupted);

  await restore();
  await assertReaderHealthy(fixture, 'verifyJson');
  await assertReaderHealthy(fixture, 'listFirmvs');
}

type AnyRecord = Record<string, any>;

function hashOf(sequence: number, previousHash: string | null, event: unknown): string {
  return createHash('sha256').update(JSON.stringify({ sequence, previous_hash: previousHash, event }), 'utf8').digest('hex');
}

// Recomputes previous_hash/record_hash from `fromIndex` onward, mirroring
// `hashRecord` in src/event-ledger.ts: the attacker's coherent repair.
function rechain(records: AnyRecord[], fromIndex: number): void {
  let previousHash: string | null = fromIndex === 0 ? null : records[fromIndex - 1]!.record_hash as string;
  for (let index = fromIndex; index < records.length; index += 1) {
    records[index]!.previous_hash = previousHash;
    records[index]!.record_hash = hashOf(records[index]!.sequence as number, previousHash, records[index]!.event);
    previousHash = records[index]!.record_hash as string;
  }
}

async function readRecords(fixture: ChaosFixture): Promise<AnyRecord[]> {
  const content = await readFile(fixture.ledgerPath, 'utf8');
  return content.slice(0, -1).split('\n').map((line) => JSON.parse(line) as AnyRecord);
}

function serializeRecords(records: AnyRecord[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + '\n';
}

// Object-level corruption; `rechainFrom` optionally repairs the chain with
// the recomputed hashes so only shape validation can still close it.
function corruptRecords(mutate: (records: AnyRecord[]) => void, rechainFrom?: number) {
  return async (fixture: ChaosFixture): Promise<() => Promise<void>> => {
    const original = await readFile(fixture.ledgerPath, 'utf8');
    const records = await readRecords(fixture);
    mutate(records);
    if (rechainFrom !== undefined) rechain(records, rechainFrom);
    await writeFile(fixture.ledgerPath, serializeRecords(records), { mode: 0o600 });
    return async () => { await writeFile(fixture.ledgerPath, original, { mode: 0o600 }); };
  };
}

// Raw-text corruption of the persisted file.
function corruptRaw(transform: (content: string, lines: string[]) => string) {
  return async (fixture: ChaosFixture): Promise<() => Promise<void>> => {
    const original = await readFile(fixture.ledgerPath, 'utf8');
    const lines = original.slice(0, -1).split('\n');
    await writeFile(fixture.ledgerPath, transform(original, lines), { mode: 0o600 });
    return async () => { await writeFile(fixture.ledgerPath, original, { mode: 0o600 }); };
  };
}

test('healthy ledger readings are readable and workspace-isolated', async (t) => {
  const fixture = await seed(t);
  for (const reader of READER_NAMES) await assertReaderHealthy(fixture, reader);
});

// --- raw corruption -------------------------------------------------------

test('chaos: truncated last line (no final newline) closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((content) => content.slice(0, -24)));
});

test('chaos: blank final line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((content) => content + '\n'));
});

test('chaos: invalid JSON in a middle line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [...lines.slice(0, 1), '{invalid}', ...lines.slice(2)].join('\n') + '\n'));
});

test('chaos: non-object (array) line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [...lines.slice(0, 1), '[]', ...lines.slice(2)].join('\n') + '\n'));
});

test('chaos: non-object (string) line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [...lines.slice(0, 3), '"x"'].join('\n') + '\n'));
});

test('chaos: ledger above the 16 MiB reader ceiling closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((content) => content + 'x'.repeat(16 * 1024 * 1024 + 1) + '\n'));
});

test('chaos: CRLF line endings close every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((content) => content.replaceAll('\n', '\r\n')));
});

test('chaos: BOM prefix closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((content) => '﻿' + content));
});

test('chaos: duplicated JSON key in a line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [
    lines[0]!.replace('{"sequence":1,', '{"sequence":1,"sequence":1,'), ...lines.slice(1),
  ].join('\n') + '\n'));
});

test('chaos: non-canonical spacing in a line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [
    lines[0]!.replace(',"previous_hash"', ', "previous_hash"'), ...lines.slice(1),
  ].join('\n') + '\n'));
});

test('chaos: unicode-escaped payload text closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [
    lines[0]!.replace(FIRMVS_SENTINEL, '\\u0043HAOS83FIRMVS'), ...lines.slice(1),
  ].join('\n') + '\n'));
});

// --- point tampering with the old hash (hash mismatch must close) ---------

test('chaos: payload of the other workspace tampered (old hash) closes even firmvs-filtered readers', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[1]!.event.payload.detail = JUNK_MARKER;
  }));
});

test('chaos: payload tampered with the old hash closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.payload.detail = JUNK_MARKER;
  }));
});

test('chaos: actor tampered with the old hash closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.actor.id = 'mallory';
  }));
});

test('chaos: correlation tampered with the old hash closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.correlation_id = CORR_DIALOGIX;
  }));
});

test('chaos: recorded_at tampered with the old hash closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[2]!.event.recorded_at = '2026-12-15T08:00:00.000Z';
  }));
});

test('chaos: event_type of the last (other-workspace) line tampered closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[3]!.event.event_type = 'review.rejected';
  }));
});

test('chaos: duplicated sequence number closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[1]!.sequence = 1;
  }));
});

test('chaos: sequence gap closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[2]!.sequence = 99;
  }));
});

test('chaos: reordered lines close every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [lines[0], lines[2], lines[1], lines[3]].join('\n') + '\n'));
});

test('chaos: deleted middle line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [lines[0], lines[2], lines[3]].join('\n') + '\n'));
});

test('chaos: duplicated last line closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRaw((_content, lines) => [...lines, lines[3]].join('\n') + '\n'));
});

test('chaos: previous_hash tampered closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[2]!.previous_hash = '0'.repeat(64);
  }));
});

test('chaos: record_hash tampered closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[3]!.record_hash = '0'.repeat(64);
  }));
});

test('chaos: missing record_hash closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    delete records[0]!.record_hash;
  }));
});

test('chaos: extra event field with the old hash closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.extra_field = 'x';
  }));
});

// --- shape-invalid events with a coherently recomputed chain --------------
// The hash no longer protects these: only strict shape validation in the
// reader can close them.

test('chaos: extra top-level field (old hash) closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.extra_field = 123;
  }));
});

test('chaos: extra event field with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.extra_field = 'x';
  }, 0));
});

test('chaos: removed payload with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    delete records[1]!.event.payload;
  }, 1));
});

test('chaos: removed event_id with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    delete records[0]!.event.event_id;
  }, 0));
});

test('chaos: malformed event_id with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.event_id = 'not-a-uuid';
  }, 0));
});

test('chaos: uppercase event_type with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.event_type = 'Task.Created';
  }, 0));
});

test('chaos: dotless event_type with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[3]!.event.event_type = 'reviewcompleted';
  }, 3));
});

test('chaos: malformed workspace_id with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.workspace_id = 'Firmvs_Bad';
  }, 0));
});

test('chaos: numeric workspace_id with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[1]!.event.workspace_id = 123;
  }, 1));
});

test('chaos: unknown actor type with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.actor.type = 'root';
  }, 0));
});

test('chaos: actor without id with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    delete records[0]!.event.actor.id;
  }, 0));
});

test('chaos: actor with extra field and recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.actor.role = 'admin';
  }, 0));
});

test('chaos: forbidden payload key with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.payload.token = 'x';
  }, 0));
});

test('chaos: nested-object payload value with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.payload.detail = { nested: 1 };
  }, 0));
});

test('chaos: array-of-objects payload value with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[2]!.event.payload.status = [{ nested: 1 }];
  }, 2));
});

test('chaos: uppercase payload key with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.payload.Detail = records[0]!.event.payload.detail;
    delete records[0]!.event.payload.detail;
  }, 0));
});

test('chaos: overlong payload string with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.payload.detail = 'y'.repeat(1025);
  }, 0));
});

test('chaos: non-canonical recorded_at with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.recorded_at = '2026-12-15T10:00:00Z';
  }, 0));
});

test('chaos: invalid occurred_at with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.occurred_at = 'not-a-date';
  }, 0));
});

test('chaos: foreign source with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.source = 'evil-cli';
  }, 0));
});

test('chaos: partial source provenance (connection removed) with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    delete records[2]!.event.connection_id;
  }, 2));
});

test('chaos: numeric source_system with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[2]!.event.source_system = 42;
  }, 2));
});

test('chaos: invalid source_observed_at with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[2]!.event.source_observed_at = 'not-a-date';
  }, 2));
});

test('chaos: numeric correlation_id with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.correlation_id = 42;
  }, 0));
});

test('chaos: numeric idempotency_key with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, corruptRecords((records) => {
    records[0]!.event.idempotency_key = 42;
  }, 0));
});

test('chaos: non-finite payload number (1e999) with recomputed chain closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    const original = await readFile(fx.ledgerPath, 'utf8');
    const records = await readRecords(fx);
    records[0]!.event.payload.detail = Number.POSITIVE_INFINITY;
    rechain(records, 0);
    const lines = records.map((record) => JSON.stringify(record));
    lines[0] = lines[0]!.replace('"detail":null', '"detail":1e999');
    await writeFile(fx.ledgerPath, lines.join('\n') + '\n', { mode: 0o600 });
    return async () => { await writeFile(fx.ledgerPath, original, { mode: 0o600 }); };
  });
});

// --- filesystem-level corruption ------------------------------------------

test('chaos: ledger as symlink closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    await rename(fx.ledgerPath, join(fx.eventsDir, 'ledger-real.ndjson'));
    await symlink(join(fx.eventsDir, 'ledger-real.ndjson'), fx.ledgerPath);
    return async () => {
      await rm(fx.ledgerPath, { force: true });
      await rename(join(fx.eventsDir, 'ledger-real.ndjson'), fx.ledgerPath);
    };
  });
});

test('chaos: ledger with an extra hardlink closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    await link(fx.ledgerPath, join(fx.eventsDir, 'ledger-copy.ndjson'));
    return async () => { await rm(join(fx.eventsDir, 'ledger-copy.ndjson'), { force: true }); };
  });
});

test('chaos: wide ledger permissions close every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    await chmod(fx.ledgerPath, 0o644);
    return async () => { await chmod(fx.ledgerPath, 0o600); };
  });
});

test('chaos: wide events directory permissions close every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    await chmod(fx.eventsDir, 0o755);
    return async () => { await chmod(fx.eventsDir, 0o700); };
  });
});

test('chaos: events as symlink closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    const realEvents = join(fx.state, 'events-real');
    await rename(fx.eventsDir, realEvents);
    await symlink(realEvents, fx.eventsDir);
    return async () => {
      await rm(fx.eventsDir, { force: true });
      await rename(realEvents, fx.eventsDir);
    };
  });
});

test('chaos: ledger path as directory closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    await rename(fx.ledgerPath, join(fx.eventsDir, 'ledger-backup.ndjson'));
    await mkdir(fx.ledgerPath, { mode: 0o700 });
    return async () => {
      await rm(fx.ledgerPath, { recursive: true, force: true });
      await rename(join(fx.eventsDir, 'ledger-backup.ndjson'), fx.ledgerPath);
    };
  });
});

test('chaos: events path as regular file closes every reader', async (t) => {
  const fixture = await seed(t);
  await assertChaosCloses(fixture, async (fx) => {
    const realEvents = join(fx.state, 'events-real');
    await rename(fx.eventsDir, realEvents);
    await writeFile(fx.eventsDir, JUNK_MARKER, { mode: 0o600 });
    return async () => {
      await rm(fx.eventsDir, { force: true });
      await rename(realEvents, fx.eventsDir);
    };
  });
});

// --- controls: empty/missing ledger, ignored junk, coherent rewrite -------

test('control: missing ledger file reads as an empty healthy ledger', async (t) => {
  const fixture = await seed(t);
  await rm(fixture.ledgerPath);
  const verify = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['ledger', 'verify', '--output', 'json'], verify.io), 0, verify.output().stderr);
  assert.ok(verify.output().stdout.includes('"event_count": 0'));
  const list = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['ledger', 'list', '--output', 'json'], list.io), 0, list.output().stderr);
  assert.ok(list.output().stdout.includes('"total_events": 0'));
  assert.equal(list.output().stdout.includes(FIRMVS_SENTINEL), false);
});

test('control: empty ledger file reads as an empty healthy ledger', async (t) => {
  const fixture = await seed(t);
  await writeFile(fixture.ledgerPath, '', { mode: 0o600 });
  const verify = capture(fixture.root, fixture.env);
  assert.equal(await runCli(['ledger', 'verify', '--output', 'json'], verify.io), 0, verify.output().stderr);
  assert.ok(verify.output().stdout.includes('"event_count": 0'));
});

test('control: unrelated junk file inside events/ is ignored without exposure or writes', async (t) => {
  const fixture = await seed(t);
  const junkPath = join(fixture.eventsDir, 'notes.txt');
  await writeFile(junkPath, JUNK_MARKER, { mode: 0o600 });
  const before = await snapshotTree(fixture.state);
  const stdout = await assertReaderHealthy(fixture, 'listAll');
  assert.equal(stdout.includes(JUNK_MARKER), false);
  await assertReaderHealthy(fixture, 'verifyJson');
  assert.deepEqual(await snapshotTree(fixture.state), before);
  await rm(junkPath);
});

// Documented residue (handoff decision 4): a complete, coherent rewrite of
// the chain with otherwise writer-shaped events is indistinguishable for a
// local reader — no external signature exists. The suite proves the
// point-tampering vectors above instead of demanding rejection here.
test('control: fully coherent chain rewrite with valid shape is the documented local residue', async (t) => {
  const fixture = await seed(t);
  const rewritten = DIALOGIX_SENTINEL + 'REWRITTEN';
  const original = await readFile(fixture.ledgerPath, 'utf8');
  const records = await readRecords(fixture);
  records[1]!.event.payload.detail = rewritten;
  rechain(records, 1);
  await writeFile(fixture.ledgerPath, serializeRecords(records), { mode: 0o600 });
  try {
    await assertReaderHealthy(fixture, 'verifyJson');
    const list = capture(fixture.root, fixture.env);
    assert.equal(await runCli(['ledger', 'list', '--workspace', 'dialogix', '--output', 'json'], list.io), 0);
    assert.ok(list.output().stdout.includes(rewritten));
  } finally {
    await writeFile(fixture.ledgerPath, original, { mode: 0o600 });
  }
  await assertReaderHealthy(fixture, 'listDialogix');
});
