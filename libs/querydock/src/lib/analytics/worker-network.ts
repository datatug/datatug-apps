/** Seal network capabilities after all trusted, pinned runtime assets have loaded.
 * Only call inside the fresh dedicated engine worker, never the main UI realm.
 * Engine SQL/extension/FS restrictions remain independently required.
 */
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
