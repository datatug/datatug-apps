import { serveQueryDockWorker } from '../worker-server';
import { QueryDockRuntimeError } from '../execution-errors';
import type { QueryDockWorkerScope } from '../worker-protocol';
import { createBrowserPostgresAdapter } from './postgres-browser';
import { sealNestedWorkers } from './worker-network';
declare const self: QueryDockWorkerScope;
sealNestedWorkers(self);
serveQueryDockWorker(self, async (engine, version) => {
  if (engine !== 'postgres')
    throw new QueryDockRuntimeError(
      'engine',
      'This worker only supports PostgreSQL.',
      'engine',
    );
  return createBrowserPostgresAdapter(version);
});
