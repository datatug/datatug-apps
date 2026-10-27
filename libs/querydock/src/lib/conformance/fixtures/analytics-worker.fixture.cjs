/* Real pinned engines and production guards; instrumentation observes only. */
const { parentPort, workerData } = require('node:worker_threads');
const { registerHooks, createRequire } = require('node:module');
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const ts = require(workerData.typescript);
const localRequire = createRequire(workerData.requireAnchor);
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier))
        return next(specifier + '.ts', context);
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith('.ts'))
      return {
        format: 'module',
        source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
        shortCircuit: true,
      };
    return next(url, context);
  },
});
let observing = false;
let observedNative = false;
let wasmStackSample = '';
function observeNativeClock() {
  if (!observing || observedNative) return;
  const stack = new Error().stack || '';
  if (!/wasm-function|wasm:\/\//.test(stack)) return;
  observedNative = true;
  wasmStackSample = stack
    .split('\n')
    .filter((line) => /wasm-function|wasm:\/\//.test(line))
    .slice(0, 2)
    .join('\n');
  parentPort.postMessage({ observation: 'native-executing', wasmStackSample });
}
const actualDateNow = Date.now.bind(Date);
Date.now = () => {
  observeNativeClock();
  return actualDateNow();
};
const actualPerformanceNow = performance.now.bind(performance);
Object.defineProperty(performance, 'now', {
  value: () => {
    observeNativeClock();
    return actualPerformanceNow();
  },
});
(async () => {
  const { serveQueryDockWorker } = await import(workerData.server);
  const { sealWorkerNetwork } = await import(workerData.network);
  serveQueryDockWorker(
    {
      addEventListener(_type, listener) {
        parentPort.on('message', (data) => listener({ data }));
      },
      postMessage(message) {
        parentPort.postMessage(message);
      },
    },
    async (engine, version) => {
      if (engine !== workerData.engine)
        throw new Error('Wrong dedicated engine worker.');
      const started = actualPerformanceNow();
      const before = process.memoryUsage();
      let adapter;
      let wasmBytes;
      if (engine === 'postgres') {
        const { parse } = localRequire('@pgsql/parser/v18');
        await parse('SELECT 1');
        const { createPostgresAdapter } = await import(workerData.postgres);
        adapter = await createPostgresAdapter(version, { parse });
      } else if (engine === 'duckdb') {
        const sdk = localRequire('@duckdb/duckdb-wasm/blocking');
        const root = dirname(
          localRequire.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'),
        );
        const wasm = join(root, 'duckdb-eh.wasm');
        const binding = await sdk.createDuckDB(
          {
            mvp: { mainModule: wasm, mainWorker: '' },
            eh: { mainModule: wasm, mainWorker: '' },
          },
          new sdk.VoidLogger(),
          sdk.NODE_RUNTIME,
        );
        await binding.instantiate(() => undefined);
        wasmBytes = binding.mod.HEAPU8?.buffer.byteLength;
        const { createDuckDbAdapter } = await import(workerData.duckdb);
        adapter = await createDuckDbAdapter(
          {
            open: (config) => binding.open(config),
            getVersion: () => binding.getVersion(),
            tokenize: (sql) => binding.tokenize(sql),
            connect: () => binding.connect(),
            dispose: () => binding.reset(),
          },
          version,
        );
      } else throw new Error('Unsupported test engine.');
      // Identical production seal, after trusted pinned native/parser assets load.
      sealWorkerNetwork(globalThis);
      const after = process.memoryUsage();
      parentPort.postMessage({
        observation: 'initialized',
        engine,
        version: adapter.engineVersion,
        startupMs: actualPerformanceNow() - started,
        workerHeapUsedBytes: after.heapUsed,
        processWideRssBeforeBytes: before.rss,
        processWideRssAfterBytes: after.rss,
        wasmBytes,
        networkSealed: [
          'fetch',
          'XMLHttpRequest',
          'WebSocket',
          'WebTransport',
          'EventSource',
          'importScripts',
        ].every((name) => {
          const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
          return (
            descriptor &&
            descriptor.configurable === false &&
            descriptor.writable === false
          );
        }),
      });
      return {
        ...adapter,
        async createDatabase() {
          const database = await adapter.createDatabase();
          return {
            applySchema: (sql) => database.applySchema(sql),
            applySeed: (seed) => database.applySeed(seed),
            dispose: () => database.dispose(),
            async query(query, sink) {
              parentPort.postMessage({ observation: 'query-entered' });
              observing = true;
              try {
                return await database.query(query, sink);
              } finally {
                observing = false;
              }
            },
          };
        },
      };
    },
  );
})().catch((error) => {
  throw error;
});
