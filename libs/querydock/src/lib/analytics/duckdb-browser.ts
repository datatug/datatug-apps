import type { DuckDBRuntime } from '@duckdb/duckdb-wasm/blocking';
import type * as Blocking from '@duckdb/duckdb-wasm/blocking';
import type { QueryDockEngineAdapter } from '../worker-server';
import { QueryDockRuntimeError } from '../execution-errors';
import { DUCKDB_ASSET_DIRECTORY } from './duckdb-host';
import { createDuckDbAdapter } from './duckdb-adapter';
import { sealWorkerNetwork } from './worker-network';
import { loadVerifiedDuckDbModule, DUCKDB_WASM_URL } from './duckdb-bootstrap';
interface BrowserModule {
  readonly createDuckDB: typeof Blocking.createDuckDB;
  readonly VoidLogger: typeof Blocking.VoidLogger;
  readonly BROWSER_RUNTIME: DuckDBRuntime;
  getPlatformFeatures(): Promise<{ wasmExceptions: boolean }>;
}
/** The engine executes directly in this one dedicated worker: no nested worker survives cancellation. */
export async function createBrowserDuckDbAdapter(
  expectedVersion: string,
): Promise<QueryDockEngineAdapter> {
  if (
    typeof document !== 'undefined' ||
    typeof globalThis.location === 'undefined'
  )
    throw new QueryDockRuntimeError(
      'engine',
      'DuckDB must initialize in a dedicated browser worker.',
      'engine',
    );
  const base = new URL(
    `/_querydock/${DUCKDB_ASSET_DIRECTORY}/`,
    globalThis.location.origin,
  );
  const moduleURL = new URL('duckdb-blocking.mjs', base).href;
  // Trusted deterministic asset prepared from the pinned package; never a caller URL.
  const sdk: BrowserModule = await import(
    /* webpackIgnore: true */ /* @vite-ignore */ moduleURL
  );
  if (!(await sdk.getPlatformFeatures()).wasmExceptions)
    throw new QueryDockRuntimeError(
      'engine',
      'DuckDB requires WebAssembly exception handling in this browser.',
      'engine',
    );
  const verifiedModule = await loadVerifiedDuckDbModule();
  const wasm = DUCKDB_WASM_URL;
  const engine = await sdk.createDuckDB(
    {
      mvp: { mainModule: wasm, mainWorker: '' },
      eh: { mainModule: wasm, mainWorker: '' },
    },
    new sdk.VoidLogger(),
    sdk.BROWSER_RUNTIME,
  );
  // Pinned SDK's browser hook normally fetches and streams directly into WASM.
  // Supply only the already verified module, without another fetch or blob URL.
  // Keep its runtime initialization contract (bindings_browser_base).
  Object.defineProperty(engine, 'instantiateWasm', {
    value: (
      imports: WebAssembly.Imports,
      success: (
        instance: WebAssembly.Instance,
        module: WebAssembly.Module,
      ) => void,
    ) => {
      Object.defineProperty(globalThis, 'DUCKDB_RUNTIME', {
        value: sdk.BROWSER_RUNTIME,
        writable: true,
        configurable: true,
      });
      const instance = new WebAssembly.Instance(verifiedModule, imports);
      success(instance, verifiedModule);
      return instance.exports;
    },
  });
  try {
    await engine.instantiate(() => undefined);
    const adapter = await createDuckDbAdapter(
      {
        open: (config) => engine.open(config),
        getVersion: () => engine.getVersion(),
        tokenize: (sql) => engine.tokenize(sql),
        connect: () => engine.connect(),
        dispose: () => engine.reset(),
      },
      expectedVersion,
    );
    sealWorkerNetwork(globalThis);
    return adapter;
  } catch (error) {
    engine.reset();
    throw error;
  }
}
