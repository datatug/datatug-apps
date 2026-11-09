import { QUERYDOCK_ENGINE_VERSIONS } from '../engine-versions';
import type { Schema } from 'apache-arrow';
import type { DuckDBConfig, ScriptTokens } from '@duckdb/duckdb-wasm';

type Awaitable<T> = T | Promise<T>;

export interface DuckDbVector {
  readonly type: {
    readonly typeId: number;
    readonly scale?: number;
    readonly unit?: number;
    readonly timezone?: string;
  };
  readonly data?: ReadonlyArray<any> | ReadonlyArray<ArrayLike<any>>;
  get(row: number): unknown;
}

export interface DuckDbTable {
  readonly numRows: number;
  readonly schema: any;
  get(index: number): any;
  getChildAt(column: number): DuckDbVector | null;
}

export interface DuckDbRecordBatch {
  readonly numRows: number;
  readonly schema: any;
  getChildAt(column: number): DuckDbVector | null;
}

export interface DuckDbReader extends AsyncIterable<DuckDbRecordBatch> {
  readonly schema: Schema;
}
export interface DuckDbStatement {
  query(...values: unknown[]): Awaitable<DuckDbTable>;
  send(...values: unknown[]): Awaitable<DuckDbReader | Iterable<DuckDbRecordBatch>>;
  close(): Awaitable<void>;
}
export interface DuckDbConnection {
  query(sql: string): Awaitable<DuckDbTable>;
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
