import type {
  QueryDockColumn,
  QueryDockCell,
  QueryDockPane,
  QueryDockSchemaTable,
} from './execution';
import { executionError } from './execution-errors';
import { SnapshotError } from './strict-json';
import { bindNamedParameters, type QueryDockBoundQuery } from './parameters';
import { QueryDockResultStream } from './result-stream';
import type { QueryDockEngine, QueryDockSeed } from './snapshot';
import { validateSnapshot } from './snapshot-codec';
import {
  protocolObject,
  validGeneration,
  type QueryDockWorkerReply,
  type QueryDockWorkerScope,
} from './worker-protocol';
export interface QueryDockResultSink {
  columns(columns: readonly QueryDockColumn[]): void;
  /** False means a launch result limit was reached; stop pulling rows immediately. */
  row(row: readonly QueryDockCell[]): boolean;
}
export interface QueryDockDatabase {
  applySchema(sql: string): Promise<void>;
  applySeed(seed: QueryDockSeed): Promise<void>;
  query(
    query: QueryDockBoundQuery,
    sink: QueryDockResultSink,
  ): Promise<{
    readonly changes: number;
    readonly schema?: readonly QueryDockSchemaTable[];
    readonly truncated?: boolean;
  }>;
  dispose(): void | Promise<void>;
}
export interface QueryDockEngineAdapter {
  readonly engine: QueryDockEngine;
  readonly engineVersion: string;
  /** Must return an empty in-memory database, never a prior fiddle's mutable state. */
  createDatabase(): Promise<QueryDockDatabase>;
  dispose(): void | Promise<void>;
}
export type QueryDockAdapterFactory = (
  engine: QueryDockEngine,
  engineVersion: string,
) => Promise<QueryDockEngineAdapter>;
/** Side-effect-free until explicitly installed in a dedicated module worker entry by an engine task. */
export function serveQueryDockWorker(
  scope: QueryDockWorkerScope,
  createAdapter: QueryDockAdapterFactory,
): void {
  let state:
    'empty' | 'initializing' | 'ready' | 'running' | 'complete' | 'cancelled' =
    'empty';
  let generation = 0;
  let aborted = false;
  let terminalSent = false;
  let adapter: QueryDockEngineAdapter | undefined;
  const send = (message: QueryDockWorkerReply): void => {
    if (
      state === 'cancelled' ||
      terminalSent ||
      (aborted && message.op !== 'error')
    )
      return;
    if (message.op === 'complete' || message.op === 'error')
      terminalSent = true;
    scope.postMessage(message);
  };
  const handle = async (value: unknown): Promise<void> => {
    if (terminalSent || !value || typeof value !== 'object') return;
    const data = value as Record<string, unknown>;
    if (!validGeneration(data['generation'])) return;
    if (state !== 'empty' && data['generation'] !== generation) return;
    let pane: QueryDockPane = 'engine';
    try {
      if (data['op'] === 'cancel') {
        protocolObject(value, ['op', 'generation']);
        state = 'cancelled';
        return;
      }
      if (data['op'] === 'initialize') {
        protocolObject(value, ['op', 'generation', 'engine', 'engineVersion']);
        if (
          state !== 'empty' ||
          !['postgres', 'sqlite', 'duckdb'].includes(
            data['engine'] as string,
          ) ||
          typeof data['engineVersion'] !== 'string' ||
          !data['engineVersion'].length ||
          data['engineVersion'].length > 128
        )
          throw new Error('Invalid engine initialization.');
        generation = data['generation'];
        state = 'initializing';
        const initialized = await createAdapter(
          data['engine'] as QueryDockEngine,
          data['engineVersion'],
        );
        if (isCancelled()) {
          await initialized.dispose();
          return;
        }
        adapter = initialized;
        if (
          adapter.engine !== data['engine'] ||
          adapter.engineVersion !== data['engineVersion']
        )
          throw new Error('Loaded engine/version does not match the snapshot.');
        state = 'ready';
        send({
          op: 'initialized',
          generation,
          engine: adapter.engine,
          engineVersion: adapter.engineVersion,
        });
        return;
      }
      protocolObject(value, [
        'op',
        'generation',
        'snapshot',
        ...(Object.hasOwn(data, 'mode') ? ['mode'] : []),
      ]);
      if (Object.hasOwn(data, 'mode') && data['mode'] !== 'explain')
        throw new Error('Invalid run mode.');
      if (data['op'] !== 'run' || state !== 'ready' || !adapter)
        throw new Error('Worker is not ready for a run.');
      state = 'running';
      const snapshot = validateSnapshot(data['snapshot']);
      if (
        snapshot.engine !== adapter.engine ||
        snapshot.engineVersion !== adapter.engineVersion
      )
        throw new Error('Run engine/version does not match initialization.');
      const query = snapshot.queries.find(
        (q) => q.id === snapshot.activeQueryId,
      );
      if (!query) throw new Error('Active query is unavailable.');
      pane = 'parameters';
      const bound = bindNamedParameters(
        query.sql,
        query.parameters,
        snapshot.engine,
      );
      const started = performance.now();
      const stream = new QueryDockResultStream();
      pane = 'engine';
      const database = await adapter.createDatabase();
      try {
        if (isCancelled()) return;
        pane = 'schema';
        await database.applySchema(snapshot.schemaSql);
        if (isCancelled()) return;
        pane = 'seed';
        await database.applySeed(snapshot.seed);
        if (isCancelled()) return;
        pane = 'query';
        send({ op: 'executing', generation });
        const result = await database.query(
          {
            ...bound,
            ...(data['mode'] === 'explain' ? { mode: 'explain' as const } : {}),
          },
          {
            columns: (columns) => {
              if (state !== 'running') return;
              send({
                op: 'columns',
                generation,
                columns: stream.setColumns(columns),
              });
            },
            row: (row) => {
              if (state !== 'running') return false;
              const accepted = stream.addRow(row);
              if (!accepted) return false;
              send({ op: 'rows', generation, rows: [accepted] });
              return true;
            },
          },
        );
        if (isCancelled()) return;
        if (!stream.initialized)
          send({ op: 'columns', generation, columns: stream.setColumns([]) });
        if (!Number.isSafeInteger(result.changes) || result.changes < 0)
          throw new Error('Invalid engine change count.');
        state = 'complete';
        send({
          op: 'complete',
          generation,
          durationMs: Math.max(0, performance.now() - started),
          changes: result.changes,
          truncated: stream.truncated || !!result.truncated,
          ...(result.schema ? { schema: result.schema } : {}),
        });
      } finally {
        await database.dispose();
      }
    } catch (error) {
      if (!isCancelled() && !terminalSent) {
        if (error instanceof SnapshotError && /parameter/i.test(error.message))
          pane = 'parameters';
        aborted = true;
        state = 'complete';
        send({
          op: 'error',
          generation: data['generation'],
          error: executionError(error, pane),
        });
      }
    } finally {
      if ((state === 'complete' || isCancelled()) && adapter) {
        const previous = adapter;
        adapter = undefined;
        try {
          await previous.dispose();
        } catch {
          /* The controller terminates the dedicated worker as the final resource boundary. */
        }
      }
    }
  };
  // A function avoids TypeScript's narrowing of state across awaited adapter callbacks.
  function isCancelled(): boolean {
    return state === 'cancelled' || aborted;
  }
  scope.addEventListener('message', (event) => {
    void handle(event.data);
  });
}
