import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableRoutineRegistry, type RoutineDefinition } from '../src/routine-registry.js';
import { RoutineTicker, readRoutineTickerStatus } from '../src/routine-ticker.js';
import { readEventLedger } from '../src/event-ledger.js';

// C6-08 (GUB-017): o ticker sob ticks concorrentes, relógio impossível/voltando e
// persistência de status impossível — disparo exatamente uma vez (ledger), contadores
// por instância sem perda, e nunca erro cru escapando do laço do supervisor.

const DEFINITION: RoutineDefinition = {
  routine_id: 'daily-brief',
  workspace_id: 'gubern',
  schedule: '0 9 * * *',
  time_zone: 'America/Sao_Paulo',
  created_by_type: 'owner',
  created_by: 'owner-user',
  template: {
    objective: 'Resumo diário do estado das tarefas',
    acceptance_criteria: ['resumo publicado no ledger'],
    constraints: ['somente leitura'],
    context_refs: [],
    risk_level: 'L1',
    budget: { max_estimated_cost: 1, currency: 'USD', max_runtime_seconds: 600 },
  },
};

async function setup(t: test.TestContext): Promise<{ dir: string; clock: { now: () => Date; set: (v: string) => void } }> {
  const dir = await mkdtemp(join(tmpdir(), 'gubern-routine-ticker-chaos-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let current = new Date('2026-12-16T10:00:00.000Z');
  const clock = { now: () => current, set: (v: string) => { current = new Date(v); } };
  await (await DurableRoutineRegistry.open(dir, { now: clock.now })).create(DEFINITION);
  return { dir, clock };
}

async function firedEvents(dir: string): Promise<number> {
  return (await readEventLedger(dir)).filter((r) => r.event.event_type === 'routine.fired').length;
}

test('ticks concorrentes na mesma instância: serializados, um disparo, contadores exatos', async (t) => {
  const { dir, clock } = await setup(t);
  clock.set('2026-12-16T12:01:00.000Z');
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  const reports = await Promise.all([ticker.tick(), ticker.tick(), ticker.tick(), ticker.tick(), ticker.tick()]);
  assert.deepEqual(reports.map((r) => r?.fired.length), [1, 0, 0, 0, 0]);
  assert.equal(await firedEvents(dir), 1);
  const status = await readRoutineTickerStatus(dir);
  assert.equal(status.tick_count, 5);
  assert.equal(status.fired, 1);
  assert.equal(status.failures, 0);
});

test('ticks concorrentes em duas instâncias: ledger dispara uma vez; status continua do arquivo', async (t) => {
  const { dir, clock } = await setup(t);
  clock.set('2026-12-16T12:01:00.000Z');
  const a = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  const b = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  await Promise.all([a.tick(), b.tick()]);
  assert.equal(await firedEvents(dir), 1, 'o disparo é exatamente um entre instâncias concorrentes');
  const afterRace = await readRoutineTickerStatus(dir);
  // Metadado apenas: as duas instâncias podem contar o mesmo disparo único do ledger
  // (fired=2) ou perder uma contagem de tick na corrida — o invariante é o ledger: 1 evento.
  assert.ok(afterRace.fired === 1 || afterRace.fired === 2, `fired de metadado na corrida: ${afterRace.fired}`);
  assert.equal(afterRace.failures, 0);
  assert.ok(afterRace.tick_count === 1 || afterRace.tick_count === 2, 'snapshot válido; metadado pode perder uma contagem na corrida entre processos');
  // Sequencial outra vez: os contadores continuam do arquivo, sem cache obsoleto.
  clock.set('2026-12-16T12:02:00.000Z');
  assert.equal((await a.tick())?.fired.length, 0);
  const continued = await readRoutineTickerStatus(dir);
  assert.equal(continued.tick_count, afterRace.tick_count + 1);
  assert.equal(continued.fired, afterRace.fired, 'tick sequencial posterior não reconta o disparo');
  assert.equal(await firedEvents(dir), 1);
});

test('relógio impossível do ticker: rejeição estável antes de disparar ou escrever, sem RangeError cru', async (t) => {
  const { dir, clock } = await setup(t);
  clock.set('2026-12-16T12:01:00.000Z');
  for (const now of [() => new Date(Number.NaN), () => 'agora' as unknown as Date, () => null as unknown as Date]) {
    const ticker = new RoutineTicker({ stateDirectory: dir, now });
    try {
      await ticker.tick();
      assert.fail('tick com relógio impossível deve rejeitar');
    } catch (error) {
      assert.ok(error instanceof Error);
      assert.notEqual((error as Error).constructor.name, 'RangeError');
      assert.notEqual((error as Error).constructor.name, 'TypeError');
      assert.match((error as Error).message, /Instante inválido/);
    }
  }
  assert.equal(await firedEvents(dir), 0);
  assert.equal((await readRoutineTickerStatus(dir)).tick_count, 0, 'nada foi contado nem disparado');
  // Corrigido o relógio, o mesmo estado dispara o slot normalmente.
  const healthy = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  assert.equal((await healthy.tick())?.fired.length, 1);
  assert.equal(await firedEvents(dir), 1);
});

test('persistência de status impossível não derruba o tick nem duplica o disparo', async (t) => {
  const { dir, clock } = await setup(t);
  // Arquivo de status ocupado por um diretório: a escrita falha, a leitura devolve zeros.
  await mkdir(join(dir, 'routine-ticker-status.json'));
  assert.equal((await readRoutineTickerStatus(dir)).tick_count, 0);
  clock.set('2026-12-16T12:01:00.000Z');
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  const report = await ticker.tick();
  assert.equal(report?.fired.length, 1, 'o relatório do disparo é devolvido mesmo sem gravar o status');
  assert.equal(await firedEvents(dir), 1);
  clock.set('2026-12-16T12:02:00.000Z');
  assert.equal((await ticker.tick())?.fired.length, 0, 'repetir é seguro: sem duplicar');
  assert.equal(await firedEvents(dir), 1);

  // Diretório de estado ainda inexistente: tick resolve sem erro cru com caminho do host.
  const missing = join(dir, 'ainda', 'não-existe');
  const orphan = new RoutineTicker({ stateDirectory: missing, now: clock.now });
  const orphanReport = await orphan.tick();
  assert.deepEqual(orphanReport?.fired, []);
  assert.equal((await readRoutineTickerStatus(missing)).tick_count, 0);
});

test('relógio voltando no ticker: não redispara e os contadores seguem monotônicos', async (t) => {
  const { dir, clock } = await setup(t);
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  clock.set('2026-12-16T12:01:00.000Z');
  assert.equal((await ticker.tick())?.fired.length, 1);
  clock.set('2026-12-16T11:00:00.000Z');
  assert.equal((await ticker.tick())?.fired.length, 0);
  clock.set('2026-12-16T12:02:00.000Z');
  assert.equal((await ticker.tick())?.fired.length, 0);
  const status = await readRoutineTickerStatus(dir);
  assert.equal(status.tick_count, 3);
  assert.equal(status.fired, 1);
  assert.equal(status.failures, 0);
  assert.equal(await firedEvents(dir), 1);
});

test('ticks concorrentes falhando contam uma falha por tick serializado', async (t) => {
  const { dir, clock } = await setup(t);
  clock.set('2026-12-16T12:01:00.000Z');
  const ticker = new RoutineTicker({ stateDirectory: dir, now: clock.now });
  assert.ok(await ticker.tick());
  const events = join(dir, 'events');
  const ledger = join(events, (await readdir(events)).find((name) => name.endsWith('.ndjson'))!);
  const intact = await readFile(ledger, 'utf8');
  await appendFile(ledger, '{"não":"válido"}\n');
  const reports = await Promise.all([ticker.tick(), ticker.tick(), ticker.tick()]);
  assert.deepEqual(reports, [null, null, null]);
  let status = await readRoutineTickerStatus(dir);
  assert.equal(status.failures, 3);
  assert.equal(status.tick_count, 4);
  await writeFile(ledger, intact);
  clock.set('2026-12-16T12:03:00.000Z');
  assert.ok(await ticker.tick(), 'recupera do ledger quando ele volta a ser legível');
  status = await readRoutineTickerStatus(dir);
  assert.equal(status.failures, 3);
  assert.equal(status.tick_count, 5);
});
