import { QUERYDOCK_ENGINE_VERSIONS } from '../engine-versions';
import type { DuckDBConfig, ScriptTokens } from '@duckdb/duckdb-wasm';

type Awaitable<T> = T | Promise<T>;
export type DuckDbField = {
  readonly name: string;
  readonly type: {
    readonly typeId: number;
    readonly scale?: number;
    readonly unit?: number;
    readonly timezone?: string;
    readonly toString: () => string;
  };
};
export type DuckDbSchema = { readonly fields: readonly DuckDbField[] };
export type DuckDbVector = {
  readonly type: DuckDbField['type'];
  readonly data: readonly { readonly length: number; readonly values?: unknown }[];
  get(row: number): unknown;
};
export type DuckDbTable = {
  readonly numRows: number;
  readonly schema: DuckDbSchema;
  getChildAt(column: number): DuckDbVector | undefined;
  get(row: number): Record<string, unknown> | undefined;
};
export interface DuckDbReader extends AsyncIterable<DuckDbTable> {
  readonly schema: DuckDbSchema;
}
export interface DuckDbStatement {
  query(...values: unknown[]): Awaitable<DuckDbTable>;
  send(...values: unknown[]): Awaitable<DuckDbReader | Iterable<DuckDbTable>>;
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
