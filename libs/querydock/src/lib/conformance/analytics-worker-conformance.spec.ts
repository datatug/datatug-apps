import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { QueryDockWorkerController } from '../worker-controller';
import { validateSnapshot } from '../snapshot-codec';
import type { QueryDockParameter, QueryDockSnapshot } from '../snapshot';
import type {
  QueryDockWorkerLike,
  QueryDockWorkerRequest,
} from '../worker-protocol';

const require = createRequire(import.meta.url);
const versions = { postgres: '18.6', duckdb: '1.5.4' } as const;
type Engine = keyof typeof versions;
interface Observation {
  observation: 'initialized';
  engine: Engine;
  version: string;
  startupMs: number;
  workerHeapUsedBytes: number;
  processWideRssBeforeBytes: number;
  processWideRssAfterBytes: number;
  wasmBytes?: number;
  networkSealed: boolean;
  executionDeadlineElapsedMs?: number;
}
const observations = new Map<Engine, Observation>();
const controllers: QueryDockWorkerController[] = [];
const allWorkers: NativeWorker[] = [];
class NativeWorker implements QueryDockWorkerLike {
  onmessage: QueryDockWorkerLike['onmessage'] = null;
  onerror: QueryDockWorkerLike['onerror'] = null;
  onmessageerror: QueryDockWorkerLike['onmessageerror'] = null;
  readonly requests: QueryDockWorkerRequest[] = [];
  readonly worker: Worker;
  readonly nativeExecuting: Promise<void>;
  #native: (() => void) | undefined;
  nativeStack = '';
  initializedAt: number | undefined;
  startup: Observation | undefined;
  termination: Promise<number> | undefined;
  constructor(readonly engine: Engine) {
    this.nativeExecuting = new Promise((resolve) => {
      this.#native = resolve;
    });
    this.worker = new Worker(
      new URL('./fixtures/analytics-worker.fixture.cjs', import.meta.url),
      {
        workerData: {
          engine,
          typescript: require.resolve('typescript'),
          requireAnchor: import.meta.url,
          server: new URL('../worker-server.ts', import.meta.url).href,
          network: new URL('../analytics/worker-network.ts', import.meta.url)
            .href,
          postgres: new URL('../analytics/postgres-adapter.ts', import.meta.url)
            .href,
          duckdb: new URL('../analytics/duckdb-adapter.ts', import.meta.url)
            .href,
        },
      },
    );
    allWorkers.push(this);
    this.worker.on('message', (data: unknown) => {
      if (data && typeof data === 'object' && 'observation' in data) {
        const observation = data as
          | Observation
          | { observation: 'native-executing'; wasmStackSample: string }
          | { observation: 'query-entered' };
        if (observation.observation === 'initialized') {
          this.startup = observation;
          if (!observations.has(engine)) observations.set(engine, observation);
        } else if (observation.observation === 'native-executing') {
          this.nativeStack = observation.wasmStackSample;
          this.#native?.();
        }
        return;
      }
      if (
        data &&
        typeof data === 'object' &&
        'op' in data &&
        data.op === 'initialized'
      )
        this.initializedAt = performance.now();
      this.onmessage?.({ data });
    });
    this.worker.on('error', (error) => this.onerror?.(error));
    this.worker.on('messageerror', (error) => this.onmessageerror?.(error));
  }
  postMessage(message: QueryDockWorkerRequest): void {
    this.requests.push(message);
    this.worker.postMessage(message);
  }
  terminate(): void {
    this.termination ??= this.worker.terminate();
  }
}
function setup(engine: Engine) {
  const workers: NativeWorker[] = [];
  const controller = new QueryDockWorkerController(() => {
    const worker = new NativeWorker(engine);
    workers.push(worker);
    return worker;
  });
  controllers.push(controller);
  return { controller, workers };
}
function snapshot(
  engine: Engine,
  sql: string,
  parameters: Readonly<Record<string, QueryDockParameter>> = {},
  overrides: Partial<QueryDockSnapshot> = {},
): QueryDockSnapshot {
  return validateSnapshot({
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine,
    engineVersion: versions[engine],
    title: 'Real worker conformance',
    schemaSql: 'CREATE TABLE boats(id INTEGER PRIMARY KEY, label TEXT);',
    seed: {
      format: 'sql',
      sql: "INSERT INTO boats VALUES(1,'Aurora'),(2,'Endeavour');",
    },
    queries: [{ id: 'query', name: 'Query', sql, parameters }],
    activeQueryId: 'query',
    ...overrides,
  });
}
const infinite: Record<Engine, string> = {
  postgres: 'DO $loop$ BEGIN LOOP PERFORM 1; END LOOP; END $loop$;',
  duckdb:
    'WITH RECURSIVE n(i) AS (SELECT 1::BIGINT UNION ALL SELECT (i + 1) % 1000000 FROM n) SELECT sum(i) FROM n;',
};
async function nativeStarted(worker: NativeWorker): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      worker.nativeExecuting,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('No actual WASM clock callback observed.')),
          20_000,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  expect(worker.nativeStack).toMatch(/wasm-function|wasm:\/\//);
}
async function remainsBusy(pending: Promise<unknown>): Promise<void> {
  let settled = false;
  void pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  // A bounded negative observation proves the native query is still unfinished,
  // while the test/UI-side event loop remains available to cancel it.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(settled).toBe(false);
}
async function exited(worker: NativeWorker): Promise<void> {
  await expect(worker.termination).resolves.toBe(1);
}
afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.dispose();
  for (const worker of allWorkers.splice(0)) {
    worker.terminate();
    await worker.termination;
  }
});
afterAll(() => {
  const report = [...observations.values()].map((observation) => ({
    ...observation,
    nodeVersion: process.version,
    note: 'Node process-wide RSS includes the test host and other workers; worker heap and optional WASM buffer sizes are observations, never browser/total-memory ceilings. Adapter startup excludes later fixture preparation.',
  }));
  for (const observation of report)
    console.info(
      'QUERYDOCK_NATIVE_WORKER_OBSERVATION',
      JSON.stringify(observation),
    );
  const destination = process.env['QUERYDOCK_CONFORMANCE_OBSERVATIONS'];
  if (destination)
    writeFileSync(destination, JSON.stringify(report, null, 2) + '\n');
});

describe('real PostgreSQL and DuckDB worker conformance', () => {
  for (const engine of ['postgres', 'duckdb'] as const)
    describe(engine, () => {
      it('executes real pinned SQL, preserves typed native values and enforces the worker network seal', async () => {
        const { controller, workers } = setup(engine);
        const result = await controller.run({
          snapshot: snapshot(
            engine,
            'SELECT :label::TEXT, :n::INTEGER + :n::INTEGER AS total, :flag::BOOLEAN, :empty::TEXT FROM boats WHERE id=1;',
            {
              label: { type: 'string', value: "x'); DROP TABLE boats; --" },
              n: { type: 'number', value: 7 },
              flag: { type: 'boolean', value: true },
              empty: { type: 'null', value: null },
            },
          ),
        });
        expect(result.engine).toBe(engine);
        expect(result.engineVersion).toBe(versions[engine]);
        expect(result.rows).toEqual([
          ["x'); DROP TABLE boats; --", 14, true, null],
        ]);
        expect(result.truncated).toBe(false);
        expect(result.schema?.some((table) => table.name === 'boats')).toBe(
          true,
        );
        expect(workers[0].startup).toMatchObject({
          engine,
          version: versions[engine],
          networkSealed: true,
        });
        expect(workers[0].startup?.startupMs).toBeGreaterThan(0);
        expect(workers[0].startup?.workerHeapUsedBytes).toBeGreaterThan(0);
        await exited(workers[0]);
      }, 30_000);
      it('isolates each fresh fixture from prior mutations and fixture edits', async () => {
        const { controller, workers } = setup(engine);
        const mutated = await controller.run({
          snapshot: snapshot(
            engine,
            'DELETE FROM boats WHERE id=1; SELECT COUNT(*) FROM boats;',
          ),
        });
        expect(mutated.rows).toEqual([['1']]);
        expect(mutated.changes).toBe(1);
        await exited(workers[0]);
        const restored = await controller.run({
          snapshot: snapshot(engine, 'SELECT COUNT(*) FROM boats;'),
        });
        expect(restored.rows).toEqual([['2']]);
        await exited(workers[1]);
        const edited = await controller.run({
          snapshot: snapshot(
            engine,
            'SELECT label FROM boats ORDER BY id;',
            {},
            {
              seed: {
                format: 'sql',
                sql: "INSERT INTO boats VALUES(9,'Independent');",
              },
            },
          ),
        });
        expect(edited.rows).toEqual([['Independent']]);
        await exited(workers[2]);
        expect(workers.map((worker) => worker.requests[0].generation)).toEqual([
          1, 2, 3,
        ]);
      }, 30_000);
      it('cancels a still-running native unbounded query, confirms worker exit and recovers', async () => {
        const { controller, workers } = setup(engine);
        const pending = controller.run({
          snapshot: snapshot(engine, infinite[engine]),
        });
        const cancelled = expect(pending).rejects.toMatchObject({
          code: 'cancelled',
        });
        await nativeStarted(workers[0]);
        await remainsBusy(pending);
        controller.cancel();
        await cancelled;
        await exited(workers[0]);
        expect(workers[0].onmessage).toBeNull();
        const recovery = await controller.run({
          snapshot: snapshot(engine, 'SELECT 42::INTEGER;'),
        });
        expect(recovery.rows).toEqual([[42]]);
        await exited(workers[1]);
      }, 30_000);
      it('enforces the actual ten-second execution deadline and recovers in a fresh worker', async () => {
        const { controller, workers } = setup(engine);
        const pending = controller.run({
          snapshot: snapshot(engine, infinite[engine]),
        });
        const failed = expect(pending).rejects.toMatchObject({
          code: 'execution_deadline',
        });
        await nativeStarted(workers[0]);
        await failed;
        const elapsed = performance.now() - (workers[0].initializedAt ?? NaN);
        expect(elapsed).toBeGreaterThanOrEqual(9_990);
        // Startup is excluded; tolerate substantial CI scheduling jitter while
        // still rejecting a regression that raises the execution budget to 20s.
        expect(elapsed).toBeLessThan(18_000);
        const observation = observations.get(engine);
        if (observation) observation.executionDeadlineElapsedMs = elapsed;
        await exited(workers[0]);
        expect(
          (
            await controller.run({
              snapshot: snapshot(engine, 'SELECT 9::INTEGER;'),
            })
          ).rows,
        ).toEqual([[9]]);
        await exited(workers[1]);
      }, 35_000);
      it('caps actual result rows at 1000 and labels the displayed prefix', async () => {
        const { controller, workers } = setup(engine);
        const result = await controller.run({
          snapshot: snapshot(
            engine,
            'SELECT i FROM generate_series(0,1001) AS g(i) ORDER BY i;',
          ),
        });
        expect(result.rows).toHaveLength(1000);
        expect(String(result.rows[0][0])).toBe('0');
        expect(String(result.rows[999][0])).toBe('999');
        expect(result.truncated).toBe(true);
        await exited(workers[0]);
      }, 30_000);
      it('caps actual result columns at 100 while retaining the matching row prefix', async () => {
        const { controller, workers } = setup(engine);
        const result = await controller.run({
          snapshot: snapshot(
            engine,
            'SELECT ' +
              Array.from({ length: 101 }, (_, i) => `${i} AS c${i}`).join(','),
          ),
        });
        expect(result.columns).toHaveLength(100);
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]).toHaveLength(100);
        expect(result.columns[99].name).toBe('c99');
        expect(result.truncated).toBe(true);
        await exited(workers[0]);
      }, 30_000);
      it('enforces the exact serialized-cell byte budget and rejects oversized UTF-8 rows', async () => {
        const { controller, workers } = setup(engine);
        const exact = await controller.run({
          snapshot: snapshot(
            engine,
            "SELECT CASE i WHEN 0 THEN repeat('a',1048574) ELSE 'x' END AS text FROM generate_series(0,1) AS g(i) ORDER BY i;",
          ),
        });
        expect(exact.rows).toHaveLength(1);
        expect((exact.rows[0][0] as string).length).toBe(1048574);
        expect(exact.truncated).toBe(true);
        await exited(workers[0]);
        const oversized = await controller.run({
          snapshot: snapshot(engine, "SELECT repeat('é',600000);"),
        });
        expect(oversized.rows).toEqual([]);
        expect(oversized.truncated).toBe(true);
        await exited(workers[1]);
      }, 30_000);
      it('fences wrong engine versions before fixture/query admission and permits a correct retry', async () => {
        const { controller, workers } = setup(engine);
        await expect(
          controller.run({
            snapshot: snapshot(
              engine,
              'SELECT 1',
              {},
              { engineVersion: '0.0.invalid' },
            ),
          }),
        ).rejects.toMatchObject({ pane: 'engine' });
        expect(workers[0].requests.map((request) => request.op)).toEqual([
          'initialize',
        ]);
        await exited(workers[0]);
        expect(
          (
            await controller.run({
              snapshot: snapshot(engine, 'SELECT 5::INTEGER'),
            })
          ).rows,
        ).toEqual([[5]]);
        await exited(workers[1]);
      }, 30_000);
      it('keeps actual file/device/network/extension fences active inside the dedicated worker', async () => {
        const { controller, workers } = setup(engine);
        const denied =
          engine === 'postgres'
            ? [
                "SELECT pg_read_file('/dev/null')",
                "SELECT pg_read_file('/etc/passwd')",
                "COPY (SELECT 1) TO PROGRAM 'locale -a'",
                'CREATE EXTENSION dblink',
              ]
            : [
                "SELECT * FROM read_csv('/etc/passwd')",
                "SELECT * FROM read_csv('https://example.invalid/data.csv')",
                'INSTALL httpfs',
                'SET enable_external_access=true',
              ];
        for (const sql of denied) {
          await expect(
            controller.run({ snapshot: snapshot(engine, sql) }),
            sql,
          ).rejects.toMatchObject({ pane: 'query' });
          await exited(workers.at(-1) as NativeWorker);
        }
        const privateCheck =
          engine === 'postgres'
            ? "SELECT pg_read_file('PG_VERSION')"
            : "SELECT current_setting('enable_external_access'), current_setting('memory_limit')";
        const result = await controller.run({
          snapshot: snapshot(engine, privateCheck),
        });
        expect(result.rows).toEqual(
          engine === 'postgres' ? [['18\n']] : [[false, '128.0 MiB']],
        );
        await exited(workers.at(-1) as NativeWorker);
      }, 45_000);
    });
});
