import type { QueryDockEngine } from './snapshot';
import { QueryDockWorkerController } from './worker-controller';
import type { QueryDockWorkerLike } from './worker-protocol';
/** Creating an executor loads no engine. Only its first Run creates the selected dedicated worker. */
export function createQueryDockExecutor(
  engine: QueryDockEngine,
): QueryDockWorkerController {
  return new QueryDockWorkerController(() => {
    let worker: Worker;
    switch (engine) {
      case 'postgres':
        worker = new Worker(
          new URL('./analytics/postgres.worker.ts', import.meta.url),
          { type: 'module', name: 'querydock-postgres' },
        );
        break;
      case 'duckdb':
        worker = new Worker(
          new URL('./analytics/duckdb.worker.ts', import.meta.url),
          { type: 'module', name: 'querydock-duckdb' },
        );
        break;
      case 'sqlite':
        worker = new Worker(
          new URL('./sqlite/sqlite.worker-entry.ts', import.meta.url),
          { type: 'module', name: 'querydock-sqlite' },
        );
        break;
    }
    return worker as unknown as QueryDockWorkerLike;
  });
}
