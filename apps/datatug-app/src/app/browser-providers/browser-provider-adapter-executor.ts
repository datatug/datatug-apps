import type { QueryPage, StructuredQuery, TugQLSchema } from '@dalgo/core';
import type {
  BrowserProviderCapabilities,
  BrowserProviderQueryExecutor,
} from '@datatug/browser-provider';

/**
 * How a modern TS adapter exposes the identity of a row.
 *
 * - `native`: the identity is already a document field (`_id` for CouchDB).
 * - `key`: the adapter keeps the identity only in `record.key` and removes it
 *   from `record.data` (PostgREST's configured id column).
 */
export type BrowserProviderRecordIdentity =
  | { readonly kind: 'native'; readonly field: string }
  | { readonly kind: 'key'; readonly field: string };

export interface BrowserProviderAdapterPageSource {
  /**
   * Called through the adapter object: real adapters keep transport state in
   * private fields and rely on their receiver.
   */
  queryWithSignal(
    query: StructuredQuery<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<QueryPage<Record<string, unknown>>>;
}

export interface BrowserProviderAdapterExecutorOptions {
  readonly source: BrowserProviderAdapterPageSource;
  /** The exact allowlist the person selected for this profile. */
  readonly schema: TugQLSchema;
  readonly identity: BrowserProviderRecordIdentity;
  readonly capabilities: BrowserProviderCapabilities;
  /** Clears memory-only credentials; called exactly once by the runtime. */
  readonly release: () => void;
}

interface AdapterRecord {
  readonly key?: { readonly id?: unknown };
  readonly data?: unknown;
}

const own = (value: object, key: string): boolean => Object.hasOwn(value, key);

/**
 * Converts a modern TS adapter page into the browser runtime's structural page
 * contract without losing the adapter's identity:
 *
 * - output is restricted to the selected metadata allowlist, in that order;
 * - a missing allowlisted field is an explicit null, never an invented value;
 * - a `key`-owned identity column is restored from `record.key.id` (PostgREST
 *   removes it from `data`), while a native `_id` is kept as the document has it;
 * - vendor values are passed through unchanged: this layer never turns a first
 *   page's whole number into an integer type or a decimal into a float.
 *
 * Cancellation, cursors and vendor query compilation stay in the adapter.
 */
export function browserProviderAdapterExecutor(
  options: BrowserProviderAdapterExecutorOptions,
): BrowserProviderQueryExecutor {
  const tables = new Map(options.schema.tables.map((table) => [table.name, table]));
  for (const table of options.schema.tables) {
    if (!table.fields.includes(options.identity.field))
      throw new Error(
        `The browser provider metadata for ${table.name} must include the ${options.identity.field} identity field.`,
      );
  }
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    options.release();
  };
  const executor: BrowserProviderQueryExecutor = {
    queryWithSignal: async (query, signal) => {
      if (signal.aborted) throw abortError();
      const source = query.source;
      if (source.kind !== 'collection' || source.parent !== undefined)
        throw unsupported('This browser provider supports one flat collection per query.');
      const table = tables.get(source.name);
      if (!table)
        throw unsupported('This browser provider query names a table outside its selected metadata.');
      const page = await options.source.queryWithSignal(query, signal);
      if (!page || !Array.isArray(page.records))
        throw invalidResult();
      const records = page.records.map((raw) => {
        const record = raw as unknown as AdapterRecord;
        const data = record.data;
        if (!data || typeof data !== 'object' || Array.isArray(data))
          throw invalidResult();
        const source = data as Readonly<Record<string, unknown>>;
        const keyId = record.key?.id;
        if (
          options.identity.kind === 'key' &&
          typeof keyId !== 'string' &&
          typeof keyId !== 'number'
        )
          throw invalidResult();
        const projected: Record<string, unknown> = {};
        for (const field of table.fields) {
          if (field === options.identity.field && options.identity.kind === 'key') {
            projected[field] = keyId;
            continue;
          }
          projected[field] = own(source, field) ? source[field] : null;
        }
        // A key-owned identity must never disagree with the row body when a
        // provider (or a future adapter) starts including it again.
        if (
          options.identity.kind === 'key' &&
          own(source, options.identity.field) &&
          source[options.identity.field] !== keyId
        )
          throw invalidResult();
        return Object.freeze({ data: Object.freeze(projected) });
      });
      return Object.freeze({
        records: Object.freeze(records),
        ...(page.nextCursor !== undefined
          ? { nextCursor: page.nextCursor }
          : {}),
      }) as QueryPage<Record<string, unknown>>;
    },
    capabilities: options.capabilities,
    dispose: () => {
      release();
    },
  };
  return Object.freeze(executor);
}

const abortError = (): Error => {
  const error = new Error('The browser provider query was cancelled.');
  error.name = 'AbortError';
  return error;
};

const unsupported = (message: string): Error =>
  Object.assign(new Error(message), { name: 'BrowserProviderUnsupportedError' });

const invalidResult = (): Error =>
  Object.assign(
    new Error('The browser provider returned a row this page cannot use.'),
    { name: 'BrowserProviderInvalidResultError' },
  );
