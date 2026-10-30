import type { QueryDockExecutionError, QueryDockPane } from './execution';
export type QueryDockErrorCode =
  | 'parameters'
  | 'query'
  | 'initialization_deadline'
  | 'execution_deadline'
  | 'cancelled'
  | 'disposed'
  | 'worker'
  | 'protocol'
  | 'engine';
export class QueryDockRuntimeError
  extends Error
  implements QueryDockExecutionError
{
  constructor(
    readonly pane: QueryDockPane,
    message: string,
    readonly code: QueryDockErrorCode,
    readonly line?: number,
  ) {
    super(message);
    this.name = 'QueryDockRuntimeError';
  }
}
export function executionError(
  error: unknown,
  pane: QueryDockPane,
): QueryDockExecutionError {
  if (error instanceof QueryDockRuntimeError)
    return {
      pane: error.pane,
      message: error.message,
      ...(error.line === undefined ? {} : { line: error.line }),
    };
  const supplied =
    error && typeof error === 'object'
      ? (error as { message?: unknown; line?: unknown })
      : undefined;
  return {
    pane,
    message:
      typeof supplied?.message === 'string'
        ? supplied.message
        : 'Database execution failed.',
    ...(typeof supplied?.line === 'number' &&
    Number.isSafeInteger(supplied.line) &&
    supplied.line > 0
      ? { line: supplied.line }
      : {}),
  };
}
