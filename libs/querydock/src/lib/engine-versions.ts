/** Actual engine versions, separate from package versions; safe to import without loading WASM. */
export const QUERYDOCK_ENGINE_VERSIONS = Object.freeze({
  postgres: '18.6',
  sqlite: '3.54.1',
  duckdb: '1.5.4',
});
