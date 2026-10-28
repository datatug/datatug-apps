/** Seal network capabilities after all trusted, pinned runtime assets have loaded.
 * Only call inside the fresh dedicated engine worker, never the main UI realm.
 * Engine SQL/extension/FS restrictions remain independently required.
 */
/** Install before the engine's message server. Safari needs same-origin module
 * imports in worker-src; nested worker creation stays unavailable at runtime. */
export function sealNestedWorkers(scope: object): void {
  function unavailable(): never {
    throw new Error('Nested workers are unavailable in the database engine.');
  }
  for (const name of ['Worker', 'SharedWorker'])
    Object.defineProperty(scope, name, {
      value: unavailable,
      writable: false,
      configurable: false,
    });
}
export function sealWorkerNetwork(scope: object): void {
  const unavailable = (): never => {
    throw new Error('Network access is unavailable during query execution.');
  };
  for (const name of [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'WebTransport',
    'EventSource',
    'importScripts',
  ])
    Object.defineProperty(scope, name, {
      value: unavailable,
      writable: false,
      configurable: false,
    });
}
