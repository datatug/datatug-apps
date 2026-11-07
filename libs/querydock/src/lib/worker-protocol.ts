import type {
  QueryDockCell,
  QueryDockColumn,
  QueryDockExecutionError,
  QueryDockSchemaTable,
} from './execution';
import type { QueryDockEngine, QueryDockSnapshot } from './snapshot';
import { QueryDockRuntimeError } from './execution-errors';

export type QueryDockWorkerRequest =
  | {
      readonly op: 'initialize';
      readonly generation: number;
      readonly engine: QueryDockEngine;
      readonly engineVersion: string;
    }
  | {
      readonly op: 'run';
      readonly generation: number;
      readonly snapshot: QueryDockSnapshot;
      readonly mode?: 'explain';
    }
  | { readonly op: 'cancel'; readonly generation: number };
export type QueryDockWorkerReply =
  | {
      readonly op: 'executing';
      readonly generation: number;
    }
  | {
      readonly op: 'initialized';
      readonly generation: number;
      readonly engine: QueryDockEngine;
      readonly engineVersion: string;
    }
  | {
      readonly op: 'columns';
      readonly generation: number;
      readonly columns: readonly QueryDockColumn[];
    }
  | {
      readonly op: 'rows';
      readonly generation: number;
      readonly rows: readonly (readonly QueryDockCell[])[];
    }
  | {
      readonly op: 'complete';
      readonly generation: number;
      readonly durationMs: number;
      readonly changes: number;
      readonly truncated: boolean;
      readonly schema?: readonly QueryDockSchemaTable[];
    }
  | {
      readonly op: 'error';
      readonly generation: number;
      readonly error: QueryDockExecutionError;
    };
export interface QueryDockWorkerLike {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
  postMessage(message: QueryDockWorkerRequest): void;
  terminate(): void;
}
export interface QueryDockWorkerScope {
  addEventListener(
    type: 'message',
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  postMessage(message: QueryDockWorkerReply): void;
}
export const validGeneration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
export function protocolObject(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new QueryDockRuntimeError(
      'engine',
      'Invalid worker message.',
      'protocol',
    );
  const data = value as Record<string, unknown>;
  if (
    Object.keys(data).some((key) => !keys.includes(key)) ||
    keys.some((key) => !Object.hasOwn(data, key))
  )
    throw new QueryDockRuntimeError(
      'engine',
      'Invalid worker message fields.',
      'protocol',
    );
  return data;
}
export function validateWorkerError(value: unknown): QueryDockExecutionError {
  const keys =
    value && typeof value === 'object' && Object.hasOwn(value, 'line')
      ? ['pane', 'message', 'line']
      : ['pane', 'message'];
  const data = protocolObject(value, keys);
  if (
    !['schema', 'seed', 'query', 'parameters', 'engine'].includes(
      data['pane'] as string,
    ) ||
    typeof data['message'] !== 'string' ||
    data['message'].length > 16_384 ||
    (Object.hasOwn(data, 'line') &&
      (typeof data['line'] !== 'number' ||
        !Number.isSafeInteger(data['line']) ||
        data['line'] < 1))
  )
    throw new QueryDockRuntimeError(
      'engine',
      'Invalid worker error.',
      'protocol',
    );
  return data as unknown as QueryDockExecutionError;
}
