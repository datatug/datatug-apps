import type {
  BrowserProviderFactory,
  BrowserProviderQueryExecutor,
  BrowserProviderStructuredQuery,
  BrowserProviderQueryPage,
} from '@datatug/browser-provider';

export function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`The test requires ${what}.`);
  return value;
}

export function discoveryOf(
  factory: BrowserProviderFactory,
): NonNullable<BrowserProviderFactory['discover']> {
  return required(factory.discover, `${factory.id} discovery`);
}

export function queryWithSignalOf(
  executor: BrowserProviderQueryExecutor,
): (
  query: BrowserProviderStructuredQuery,
  signal: AbortSignal,
) => Promise<BrowserProviderQueryPage> {
  const run = required(executor.queryWithSignal, 'queryWithSignal');
  return (query, signal) => run.call(executor, query, signal);
}
