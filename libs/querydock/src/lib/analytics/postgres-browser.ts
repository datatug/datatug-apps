import type { QueryDockEngineAdapter } from '../worker-server';
import { QueryDockRuntimeError } from '../execution-errors';
import {
  createPostgresAdapter,
  POSTGRES_ASSET_DIRECTORY,
} from './postgres-adapter';
import type { PostgresParser } from './postgres-script';
import { sealWorkerNetwork } from './worker-network';
async function asset(url: URL): Promise<ArrayBuffer> {
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok)
    throw new QueryDockRuntimeError(
      'engine',
      'PostgreSQL engine asset failed to load.',
      'engine',
    );
  return response.arrayBuffer();
}
export async function createBrowserPostgresAdapter(
  expectedVersion: string,
): Promise<QueryDockEngineAdapter> {
  if (
    typeof document !== 'undefined' ||
    typeof globalThis.location === 'undefined'
  )
    throw new QueryDockRuntimeError(
      'engine',
      'PostgreSQL must initialize in a dedicated browser worker.',
      'engine',
    );
  const base = new URL(
    `/_querydock/${POSTGRES_ASSET_DIRECTORY}/`,
    globalThis.location.origin,
  );
  const parserURL = new URL('postgres-parser.mjs', base).href;
  const parser: { parse: PostgresParser } = await import(
    /* webpackIgnore: true */ /* @vite-ignore */ parserURL
  );
  const [pgBytes, initBytes, fsBytes] = await Promise.all(
    ['pglite.wasm', 'initdb.wasm', 'pglite.data'].map((file) =>
      asset(new URL(file, base)),
    ),
  );
  const [pgliteWasmModule, initdbWasmModule] = await Promise.all([
    WebAssembly.compile(pgBytes),
    WebAssembly.compile(initBytes),
  ]);
  await parser.parse('SELECT 1'); // Complete the native parser WASM load before sealing the realm.
  const adapter = await createPostgresAdapter(expectedVersion, {
    parse: parser.parse,
    assets: {
      pgliteWasmModule,
      initdbWasmModule,
      fsBundle: new Blob([fsBytes]),
    },
  });
  sealWorkerNetwork(globalThis);
  return adapter;
}
