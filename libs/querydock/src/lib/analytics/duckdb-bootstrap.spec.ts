import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadVerifiedDuckDbModule,
  DUCKDB_WASM_URL,
  DUCKDB_WASM_BYTES,
} from './duckdb-bootstrap';
afterEach(() => vi.unstubAllGlobals());
describe('trusted DuckDB bootstrap', () => {
  it('uses only the pinned URL with no credentials/referrer and rejects missing CDN', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(loadVerifiedDuckDbModule()).rejects.toThrow('download failed');
    expect(fetcher).toHaveBeenCalledWith(
      DUCKDB_WASM_URL,
      expect.objectContaining({
        credentials: 'omit',
        referrer: '',
        referrerPolicy: 'no-referrer',
        mode: 'cors',
        redirect: 'error',
      }),
    );
  });
  it('rejects excess decoded bytes and cancels the source before compilation', async () => {
    const cancel = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(DUCKDB_WASM_BYTES));
              c.enqueue(new Uint8Array(1));
            },
            cancel,
          }),
        ),
      ),
    );
    await expect(loadVerifiedDuckDbModule()).rejects.toThrow('exceeded');
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('rejects wrong full-size bytes before any compilation or instantiation', async () => {
    const compile = vi.fn(),
      instantiate = vi.fn();
    vi.stubGlobal('WebAssembly', { compile, instantiate });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response(new Uint8Array(DUCKDB_WASM_BYTES))),
    );
    await expect(loadVerifiedDuckDbModule()).rejects.toThrow('integrity');
    expect(compile).not.toHaveBeenCalled();
    expect(instantiate).not.toHaveBeenCalled();
  });
  it('rejects truncated bodies', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('short')));
    await expect(loadVerifiedDuckDbModule()).rejects.toThrow('wrong size');
  });
});
