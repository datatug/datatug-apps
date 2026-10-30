/** Only this pinned public engine asset may cross the trusted bootstrap boundary. */
export const DUCKDB_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-eh.wasm';
export const DUCKDB_WASM_BYTES = 35_913_747;
export const DUCKDB_WASM_SHA256 =
  '3abdec74989dcc54d2f2ea5621f611f3c45db1e7dff2f408476014d82beb2029';

/** Bound decoded bytes before hashing. Fetch SRI alone buffers the response before
 * exposing its body, so it cannot enforce this decoded-byte bound. No WASM is
 * compiled or instantiated until Web Crypto has verified the complete digest.
 * Worker termination also cancels this request; the timer bounds standalone use.
 */
export async function loadVerifiedDuckDbModule(): Promise<WebAssembly.Module> {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 55_000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(DUCKDB_WASM_URL, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      referrer: '',
      mode: 'cors',
      redirect: 'error',
      signal: abort.signal,
    });
    if (!response.ok || response.status !== 200 || !response.body)
      throw new Error(
        'DuckDB engine download failed. Retry to download again.',
      );
    reader = response.body.getReader();
    const bytes = new Uint8Array(DUCKDB_WASM_BYTES);
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > bytes.byteLength - length)
        throw new Error('DuckDB engine download exceeded its pinned size.');
      bytes.set(value, length);
      length += value.byteLength;
    }
    if (length !== bytes.byteLength)
      throw new Error('DuckDB engine download has the wrong size.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    if (hex !== DUCKDB_WASM_SHA256)
      throw new Error(
        'DuckDB engine integrity verification failed. Retry to download again.',
      );
    return await WebAssembly.compile(bytes);
  } finally {
    clearTimeout(timeout);
    abort.abort();
    await reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}
