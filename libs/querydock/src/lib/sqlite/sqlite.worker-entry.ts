import { serveQueryDockWorker } from '../worker-server';
import type { QueryDockWorkerScope } from '../worker-protocol';
import { createQueryDockSqliteAdapter } from './sqlite-adapter';
import { sealNestedWorkers } from '../analytics/worker-network';
/** Only this dedicated entry starts listening. It never initializes OPFS or a file database. */
sealNestedWorkers(globalThis);
serveQueryDockWorker(
  globalThis as unknown as QueryDockWorkerScope,
  async (engine, version) => {
    if (engine !== 'sqlite')
      throw new Error('This worker accepts only SQLite.');
    return createQueryDockSqliteAdapter(
      version,
      new URL('/_querydock/sqlite3.wasm', globalThis.location.origin).href,
    );
  },
);
