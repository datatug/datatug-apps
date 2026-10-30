import { QueryDockWorkerController } from '../worker-controller';
import type { QueryDockWorkerLike } from '../worker-protocol';
/** No engine import or WASM initialization happens until this factory's first Run. */
export function createQueryDockSqliteExecutor(): QueryDockWorkerController {
  return new QueryDockWorkerController(
    () =>
      new Worker(new URL('./sqlite.worker-entry.ts', import.meta.url), {
        type: 'module',
        name: 'querydock-sqlite',
      }) as unknown as QueryDockWorkerLike,
  );
}
