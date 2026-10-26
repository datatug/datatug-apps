import { QUERYDOCK_ENGINE_VERSIONS } from '../engine-versions';
import type { Table, RecordBatch, Schema } from 'apache-arrow';
import type { DuckDBConfig, ScriptTokens } from '@duckdb/duckdb-wasm';

type Awaitable<T> = T | Promise<T>;
export interface DuckDbReader extends AsyncIterable<RecordBatch> {
  readonly schema: Schema;
}
export interface DuckDbStatement {
  query(...values: unknown[]): Awaitable<Table>;
  send(...values: unknown[]): Awaitable<DuckDbReader | Iterable<RecordBatch>>;
  close(): Awaitable<void>;
}
export interface DuckDbConnection {
  query(sql: string): Awaitable<Table>;
  prepare(sql: string): Awaitable<DuckDbStatement>;
  cancelSent(): Awaitable<boolean>;
  close(): Awaitable<void>;
}
/** The same adapter is tested with the real blocking WASM binding in Node. */
export interface DuckDbHost {
  open(config: DuckDBConfig): Awaitable<void>;
  getVersion(): Awaitable<string>;
  tokenize(sql: string): Awaitable<ScriptTokens>;
  connect(): Awaitable<DuckDbConnection>;
  dispose(): Awaitable<void>;
}
export const DUCKDB_PACKAGE_VERSION = '1.33.1-dev57.0';
/** Verified from getVersion() on the exact published WASM package, not its npm version. */
export const DUCKDB_ENGINE_VERSION = QUERYDOCK_ENGINE_VERSIONS.duckdb;
export const DUCKDB_ASSET_DIRECTORY = `engines/duckdb/${DUCKDB_PACKAGE_VERSION}`;
