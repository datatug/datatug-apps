/** The portable runnable payload. Publication receipts and results stay outside it. */
export type QueryDockEngine = 'postgres' | 'sqlite' | 'duckdb';
export type QueryDockParameter =
  | { readonly type: 'string'; readonly value: string }
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'boolean'; readonly value: boolean }
  | { readonly type: 'null'; readonly value: null };
export interface QueryDockQuery {
  readonly id: string;
  readonly name: string;
  readonly sql: string;
  readonly parameters: Readonly<Record<string, QueryDockParameter>>;
}
export interface QueryDockTableSeed {
  readonly table: string;
  readonly fileName: string;
  readonly content: string;
  /** Input column names in destination order; source bytes remain untouched. */
  readonly columns: readonly string[];
}
export type QueryDockSeed =
  | { readonly format: 'sql'; readonly sql: string }
  | { readonly format: 'json'; readonly tables: readonly QueryDockTableSeed[] }
  | { readonly format: 'csv'; readonly tables: readonly QueryDockTableSeed[] };
export interface QueryDockSnapshot {
  readonly format: 'querydock-fiddle/1';
  readonly language: 'sql';
  readonly engine: QueryDockEngine;
  readonly engineVersion: string;
  readonly title: string;
  readonly schemaSql: string;
  readonly seed: QueryDockSeed;
  readonly queries: readonly QueryDockQuery[];
  readonly activeQueryId: string;
}
export const SNAPSHOT_MAX_BYTES = 512 * 1024;
export const SEED_MAX_BYTES = 384 * 1024;
export const PARAMETER_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const QUERY_ID = /^[A-Za-z0-9_-]{1,128}$/;
