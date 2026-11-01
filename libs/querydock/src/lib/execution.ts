import type { QueryDockEngine, QueryDockSnapshot } from './snapshot';
/** Runtime-only contracts: these fields never belong in a saved snapshot. */
export const QUERYDOCK_RUN_LIMITS = Object.freeze({
  initializationMs: 60_000,
  executionMs: 10_000,
  rows: 1000,
  columns: 100,
  cellBytes: 1024 * 1024,
});
export type QueryDockPane =
  'schema' | 'seed' | 'query' | 'parameters' | 'engine';
/** Worker generations are owned by the controller, never supplied by callers. */
export type QueryDockRunPhase = 'initializing' | 'preparing' | 'running';
export interface QueryDockRunRequest {
  readonly snapshot: QueryDockSnapshot;
  /** Runtime-only: plan a single statement without executing it. */
  readonly mode?: 'explain';
  /** Local observer only; never serialized or sent to a worker. No source/parameter data. */
  readonly onPhase?: (phase: QueryDockRunPhase) => void;
}
export interface QueryDockExecutionError {
  readonly pane: QueryDockPane;
  readonly message: string;
  /** Present only when supplied by the selected database engine. */
  readonly line?: number;
}
export interface QueryDockColumn {
  readonly name: string;
  readonly type: string;
}
export type QueryDockCell =
  string | number | bigint | boolean | null | Uint8Array;
export interface QueryDockSchemaTable {
  readonly schema: string;
  readonly name: string;
  readonly kind: 'table' | 'view';
  readonly columns: readonly {
    readonly name: string;
    readonly type: string;
    readonly nullable: boolean;
    readonly primaryKeyPosition: number;
  }[];
}
export interface QueryDockRunResult {
  readonly engine: QueryDockEngine;
  readonly engineVersion: string;
  readonly columns: readonly QueryDockColumn[];
  readonly rows: readonly (readonly QueryDockCell[])[];
  readonly durationMs: number;
  readonly changes: number;
  readonly schema?: readonly QueryDockSchemaTable[];
  readonly truncated: boolean;
}
/** Implemented by the later dedicated-worker lifecycle, separate from the codec. */
export interface QueryDockExecutor {
  run(request: QueryDockRunRequest): Promise<QueryDockRunResult>;
  cancel(): void;
  dispose(): void;
}
