import { serveQueryDockWorker } from '../worker-server';
import { QueryDockRuntimeError } from '../execution-errors';
import type { QueryDockWorkerScope } from '../worker-protocol';
import { createBrowserDuckDbAdapter } from './duckdb-browser';
import { sealNestedWorkers } from './worker-network';

// The official blocking WASM runtime lives directly in this dedicated worker.
declare const self: QueryDockWorkerScope;
sealNestedWorkers(self);
serveQueryDockWorker(self, async (engine, version) => {
  if (engine !== 'duckdb')
    throw new QueryDockRuntimeError(
      'engine',
      'This worker only supports DuckDB.',
      'engine',
    );
  return createBrowserDuckDbAdapter(version);
});
