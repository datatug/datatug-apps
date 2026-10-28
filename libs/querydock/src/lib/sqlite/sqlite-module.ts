import { QUERYDOCK_ENGINE_VERSIONS } from '../engine-versions';
import initSqlite3 from '@sqlite.org/sqlite-wasm';
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
export const QUERYDOCK_SQLITE_VERSION = QUERYDOCK_ENGINE_VERSIONS.sqlite;
export const QUERYDOCK_SQLITE_PACKAGE_VERSION = '3.54.1-build1';
export interface QueryDockSqliteModule {
  readonly sqlite3: Sqlite3Static;
  readonly memory: WebAssembly.Memory;
}
let modulePromise: Promise<QueryDockSqliteModule> | undefined;
/** One official module per dedicated worker realm; repeated Emscripten initialization is unsafe. */
export function loadQueryDockSqliteModule(
  wasmUrl?: string,
): Promise<QueryDockSqliteModule> {
  modulePromise ??= (async () => {
    const memory = new WebAssembly.Memory({ initial: 128, maximum: 2048 });
    const initialize = initSqlite3 as unknown as (options: {
      wasmMemory: WebAssembly.Memory;
      locateFile?: (file: string) => string;
    }) => Promise<Sqlite3Static>;
    const sqlite3 = await initialize({
      wasmMemory: memory,
      ...(wasmUrl
        ? {
            locateFile: (file: string) =>
              file.endsWith('.wasm') ? wasmUrl : file,
          }
        : {}),
    });
    if (sqlite3.version.libVersion !== QUERYDOCK_SQLITE_VERSION)
      throw new Error(
        'Installed SQLite version does not match its pinned adapter.',
      );
    return { sqlite3, memory };
  })();
  modulePromise.catch(() => {
    modulePromise = undefined;
  });
  return modulePromise;
}
