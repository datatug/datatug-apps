import type { QueryCursor, TugQLSchema } from '@dalgo/core';
import type { TypedValue } from '@sneat/datatug-semantic';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../models/definition/query-def';
import type {
  BrowserProviderQueryExecutor,
  BrowserProviderQueryPage,
  BrowserProviderRuntimeBinding,
} from './browser-provider-contract';
import {
  normalizeBrowserProviderProfile,
  type BrowserProviderProfile,
  type BrowserProviderProfileDefinition,
  type BrowserProviderScope,
} from './browser-provider-profile';
import { BrowserProviderQueryService } from './browser-provider-query.service';
import { QUERY_RESULT_PAGE_SIZE } from './query-result-paging';
import type { QueryDispatchPlan, QueryDispatchRequest } from './query-dispatch';

const scope: BrowserProviderScope = {
  principal: 'alice',
  projectRef: { storeId: 'github.com', projectId: 'acme/datatug' },
  environment: 'dev',
};

const schema: TugQLSchema = {
  tables: [{ name: 'customers', fields: ['id', 'name'] }],
};

const profileDefinition = (
  overrides: Partial<BrowserProviderProfileDefinition> = {},
): BrowserProviderProfileDefinition => ({
  id: 'browser-provider-11111111-1111-1111-1111-111111111111',
  providerId: 'postgrest',
  endpoint: 'https://db.example.test/rest/v1',
  resource: 'public.customers',
  schema,
  ...overrides,
});

const profile = (overrides: Partial<BrowserProviderProfileDefinition> = {}): BrowserProviderProfile =>
  normalizeBrowserProviderProfile(profileDefinition(overrides));

const definition = (overrides: Partial<IQueryDef> = {}): IQueryDef => ({
  id: 'queries/customers',
  title: 'Customers',
  request: {
    queryType: QueryType.TugQL,
    representation: 'yaml',
    text: 'from: {name: customers}\nlimit: 1000',
  } as ITextQueryRequest,
  recordsets: [{
    name: 'customers',
    columns: [
      { name: 'id', type: 'integer' },
      { name: 'name', type: 'string' },
    ],
  }],
  ...overrides,
});

const limitedDefinition = (limit: number, overrides: Partial<IQueryDef> = {}): IQueryDef =>
  definition({
    ...overrides,
    request: {
      queryType: QueryType.TugQL,
      representation: 'yaml',
      text: `from: {name: customers}\nlimit: ${limit}`,
    } as ITextQueryRequest,
  });

const page = (
  records: readonly Record<string, unknown>[],
  nextCursor?: readonly unknown[],
): BrowserProviderQueryPage => ({
  records: records.map((data) => ({ key: [] as never, exists: true as const, data })),
  ...(nextCursor ? { nextCursor: { values: nextCursor } satisfies QueryCursor } : {}),
}) as BrowserProviderQueryPage;

const namedRows = (
  from: number,
  count: number,
): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, offset) => ({
    id: from + offset,
    name: `row-${from + offset}`,
  }));

const numberedPage = (rows: readonly (readonly TypedValue[])[]): number[] =>
  rows.map((row) => Number(row[0]?.value));

const deferred = <T>(): {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

const binding = (
  executor: BrowserProviderQueryExecutor,
  capabilities: BrowserProviderRuntimeBinding['capabilities'] = { pagination: 'cursor' },
): BrowserProviderRuntimeBinding => ({
  selectionId: 'provider-runtime-test',
  title: 'PostgREST test',
  scope,
  profile: profile(),
  capabilities,
  executor,
});

const request = (overrides: Partial<QueryDispatchRequest> = {}): QueryDispatchRequest => ({
  projectRef: scope.projectRef,
  principal: scope.principal,
  environment: scope.environment,
  queryId: definition().id,
  definition: definition(),
  target: { kind: 'browser-provider' },
  ...overrides,
});

const plan = (runtime: BrowserProviderRuntimeBinding): QueryDispatchPlan => ({
  projectRef: scope.projectRef,
  definition: definition(),
  target: { kind: 'browser-provider' },
  browserProviderRuntime: runtime,
  environment: scope.environment,
});

const service = new BrowserProviderQueryService();

describe('browser provider query execution', () => {
  it('passes the parsed core StructuredQuery straight to queryWithSignal and preserves declared schema identity', async () => {
    const queries: unknown[] = [];
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        queries.push(query);
        return page([{ id: 1, name: 'Ada' }]);
      },
    };
    const limited = limitedDefinition(2);
    const session = service.start(
      request({ definition: limited }),
      plan(binding(executor)),
    );
    const result = await session.result;
    expect(queries).toHaveLength(1);
    expect(queries[0]).toEqual({
      source: { kind: 'collection', name: 'customers' },
      filters: [],
      orders: [],
      limit: 2,
    });
    expect(result.recordset.columns).toEqual([
      { name: 'id', type: 'integer' },
      { name: 'name', type: 'string' },
    ]);
    expect(result.recordset.rows).toEqual([
      [{ type: 'integer', value: '1' }, { type: 'string', value: 'Ada' }],
    ]);
    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.provenance).toMatchObject({
      source: 'Browser provider postgrest',
      collection: 'public.customers',
      queryId: 'queries/customers',
      mode: 'live',
    });
    expect(result.browserExecution).toEqual({
      runtime: 'browser-provider',
      providerId: 'postgrest',
      profileId: profileDefinition().id,
    });
    await session.dispose();
  });

  it('uses a bounded provider page size while honoring the caller’s total limit', async () => {
    const limits: (number | undefined)[] = [];
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        limits.push(query.limit);
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        if (from >= 300) throw new Error('unexpected provider page');
        return page(namedRows(from, 100), [from + 100]);
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(250) }),
      plan(binding(executor)),
    );
    const result = await session.result;
    expect(result.recordset.rows).toHaveLength(100);
    expect(result.hasMore).toBe(true);
    expect(result.truncated).toBe(false);
    expect(numberedPage(await session.getPage(1))).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(numberedPage(await session.getPage(2))).toEqual(
      Array.from({ length: 50 }, (_, index) => 200 + index),
    );
    expect(limits).toEqual([100, 100, 100]);
    expect((await session.result).truncated).toBe(false);
    await session.dispose();
  });

  it('aborts one later page request and retries the same page on the retained cursor', async () => {
    const limits: (number | undefined)[] = [];
    const cursors: number[] = [];
    let laterAttempts = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query, signal) => {
        limits.push(query.limit);
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        cursors.push(from);
        if (from > 0) {
          laterAttempts++;
          if (laterAttempts === 1) {
            // The first later-page attempt only ever answers by aborting.
            return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
              signal.addEventListener(
                'abort',
                () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })),
                { once: true },
              );
            });
          }
        }
        return page(
          namedRows(from, from === 200 ? 50 : 100),
          from + 100 < 250 ? [from + 100] : undefined,
        );
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(250) }),
      plan(binding(executor)),
    );
    const result = await session.result;
    expect(result.recordset.rows).toHaveLength(100);

    const moving = session.getPage(1);
    await vi.waitFor(() => expect(laterAttempts).toBe(1));
    session.abortPage();
    await expect(moving).rejects.toMatchObject({ name: 'AbortError' });

    // The same session retries the same page with the cursor the aborted
    // attempt never advanced, and still reads page three afterwards.
    expect(numberedPage(await session.getPage(1))).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(numberedPage(await session.getPage(2))).toEqual(
      Array.from({ length: 50 }, (_, index) => 200 + index),
    );
    expect(cursors).toEqual([0, 100, 100, 200]);
    expect(limits).toEqual([100, 100, 100, 100]);
    expect(result.hasMore).toBe(true);
    await session.dispose();
  });

  it('never admits a page whose provider promise resolves just before the page abort', async () => {
    const limits: (number | undefined)[] = [];
    const cursors: number[] = [];
    const held: Array<ReturnType<typeof deferred<BrowserProviderQueryPage>>> = [];
    // Deliberately not `async`: the adapter must hand back the very deferred
    // promise the test resolves, so its `.then` reaction is queued ahead of the
    // abort microtask below. An `async` wrapper would adopt the promise and add
    // a tick, hiding the ordering this regression is about.
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: (query) => {
        limits.push(query.limit);
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        cursors.push(from);
        if (from === 0) return Promise.resolve(page(namedRows(0, 100), [100]));
        if (from === 100 && held.length === 0) {
          const nativePage = deferred<BrowserProviderQueryPage>();
          held.push(nativePage);
          return nativePage.promise;
        }
        return Promise.resolve(page(
          namedRows(from, from === 200 ? 50 : 100),
          from + 100 < 250 ? [from + 100] : undefined,
        ));
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(250) }),
      plan(binding(executor)),
    );
    const first = await session.result;
    const firstRows = Array.from({ length: 100 }, (_, index) => index);
    expect(numberedPage(first.recordset.rows)).toEqual(firstRows);

    const moving = session.getPage(1);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    // Resolve the native provider page first: that queues the abort wrapper's
    // resolution continuation. Aborting on the next microtask then lands after
    // the wrapper settles but before the admission continuation runs.
    held[0].resolve(page(namedRows(100, 100), [200]));
    queueMicrotask(() => session.abortPage());
    await expect(moving).rejects.toMatchObject({ name: 'AbortError' });

    // The cancelled response, its rows and its cursor were not admitted or
    // cached: the retry must reach the provider again with the same cursor.
    expect(numberedPage(first.recordset.rows)).toEqual(firstRows);
    expect(numberedPage(await session.getPage(1))).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(numberedPage(await session.getPage(2))).toEqual(
      Array.from({ length: 50 }, (_, index) => 200 + index),
    );
    expect(cursors).toEqual([0, 100, 100, 200]);
    expect(limits).toEqual([100, 100, 100, 100]);
    const completion = await session.getPageWithMetadata(2);
    expect(completion.totalRows).toBe(250);
    expect(completion.hasMore).toBe(false);
    expect(completion.truncated).toBe(false);
    await session.dispose();
  });

  it('charges an aborted later page to the page budget instead of making the attempt free', async () => {
    let laterAttempts = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query, signal) => {
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        if (from === 0) return page(namedRows(0, 100), [100]);
        laterAttempts++;
        return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })),
            { once: true },
          );
        });
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(250) }),
      plan(binding(executor)),
      { maxPages: 2 },
    );
    await session.result;
    const moving = session.getPage(1);
    await vi.waitFor(() => expect(laterAttempts).toBe(1));
    session.abortPage();
    await expect(moving).rejects.toMatchObject({ name: 'AbortError' });
    // Request one fetched the first page; the aborted attempt is request two,
    // so the two-page budget is spent even though only one page was admitted.
    await expect(session.getPage(1)).rejects.toThrow(/page budget/iu);
    await session.dispose();
  });

  it('calls queryWithSignal through the adapter so private transport state survives', async () => {
    class CouchLikeExecutor {
      readonly #label: string;
      #calls = 0;

      constructor(label: string) {
        this.#label = label;
      }

      get calls(): number {
        return this.#calls;
      }

      async queryWithSignal(): Promise<BrowserProviderQueryPage> {
        this.#calls++;
        // A detached function has no `this`, so this throws before the fix.
        return page([{ id: 1, name: this.#label }]);
      }
    }
    const executor = new CouchLikeExecutor('Ada');
    const session = service.start(
      request(),
      plan(binding(executor as unknown as BrowserProviderQueryExecutor)),
    );
    const result = await session.result;
    expect(executor.calls).toBe(1);
    expect(result.recordset.rows[0]).toEqual([
      { type: 'integer', value: '1' },
      { type: 'string', value: 'Ada' },
    ]);
    await session.dispose();
  });

  it('re-chunks many small provider pages into fixed logical pages without hiding rows', async () => {
    const providerPages: { readonly after?: unknown; readonly returned: number }[] = [];
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        const count = Math.min(20, 250 - from);
        providerPages.push({ after, returned: count });
        const next = from + count;
        return page(namedRows(from, count), next < 250 ? [next] : undefined);
      },
    };
    const session = service.start(request(), plan(binding(executor)));
    const first = await session.result;
    expect(QUERY_RESULT_PAGE_SIZE).toBe(100);
    expect(numberedPage(first.recordset.rows)).toEqual(
      Array.from({ length: 100 }, (_, index) => index),
    );
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    const second = await session.getPage(1);
    expect(second).toHaveLength(100);
    expect(numberedPage(second)).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    const third = await session.getPage(2);
    expect(numberedPage(third)).toEqual(
      Array.from({ length: 50 }, (_, index) => 200 + index),
    );
    expect(await session.getPage(3)).toEqual([]);
    expect(providerPages).toHaveLength(13);
    expect(providerPages.map((entry) => entry.after)).toEqual(
      Array.from({ length: 13 }, (_, index) => index === 0 ? undefined : index * 20),
    );
    await session.dispose();
  });

  it('pages a first provider page larger than one logical page without refetching cached rows', async () => {
    const received: unknown[] = [];
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        received.push(query);
        if (!('startAfter' in query)) return page(namedRows(0, 150));
        throw new Error('unexpected cursor');
      },
    };
    const session = service.start(request(), plan(binding(executor)));
    const first = await session.result;
    expect(numberedPage(first.recordset.rows)).toEqual(
      Array.from({ length: 100 }, (_, index) => index),
    );
    expect(first.hasMore).toBe(true);
    const second = await session.getPage(1);
    expect(numberedPage(second)).toEqual(
      Array.from({ length: 50 }, (_, index) => 100 + index),
    );
    expect(await session.getPage(2)).toEqual([]);
    expect(received).toHaveLength(1);
    await session.dispose();
  });

  it('continues after a first provider page larger than one logical page', async () => {
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        if (!('startAfter' in query)) return page(namedRows(0, 150), [150]);
        return page(namedRows(150, 30));
      },
    };
    const session = service.start(request(), plan(binding(executor)));
    await session.result;
    const second = await session.getPage(1);
    expect(numberedPage(second)).toEqual(
      Array.from({ length: 80 }, (_, index) => 100 + index),
    );
    expect(await session.getPage(2)).toEqual([]);
    await session.dispose();
  });

  it('stops a logical page at the overall row budget with honest metadata', async () => {
    let providerPages = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        providerPages++;
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        return page(namedRows(from, 50), [from + 50]);
      },
    };
    const session = service.start(
      request(),
      plan(binding(executor)),
      { maxRows: 100 },
    );
    const result = await session.result;
    expect(numberedPage(result.recordset.rows)).toEqual(
      Array.from({ length: 100 }, (_, index) => index),
    );
    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(true);
    expect(result.limitations[0]?.policy).toMatch(/budget/u);
    await expect(session.getPage(1)).rejects.toThrow(/row budget/u);
    expect(providerPages).toBe(2);
    await session.dispose();
  });

  it('shares one in-flight logical page and serializes different page indices', async () => {
    const cursors: unknown[] = [];
    const second = deferred<BrowserProviderQueryPage>();
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        const after = query.startAfter?.values[0];
        cursors.push(after);
        if (after === undefined) return page(namedRows(0, 120), [120]);
        if (after === 120) return second.promise;
        if (after === 240) return page(namedRows(240, 120));
        throw new Error('unexpected cursor');
      },
    };
    const session = service.start(
      request(),
      plan(binding(executor)),
      { maxRows: 360 },
    );
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    const pageOne = session.getPage(1);
    const pageOneAgain = session.getPage(1);
    const pageTwo = session.getPage(2);
    await vi.waitFor(() => expect(calls).toBe(2));
    second.resolve(page(namedRows(120, 120), [240]));
    const [one, oneAgain, two] = await Promise.all([pageOne, pageOneAgain, pageTwo]);
    expect(oneAgain).toBe(one);
    expect(numberedPage(one)).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(numberedPage(two)).toEqual(
      Array.from({ length: 100 }, (_, index) => 200 + index),
    );
    expect(calls).toBe(3);
    expect(cursors).toEqual([undefined, 120, 240]);
    const three = await session.getPage(3);
    expect(numberedPage(three)).toEqual(
      Array.from({ length: 60 }, (_, index) => 300 + index),
    );
    const all = [
      ...numberedPage(first.recordset.rows),
      ...numberedPage(one),
      ...numberedPage(two),
      ...numberedPage(three),
    ];
    expect(new Set(all).size).toBe(360);
    expect(calls).toBe(3);
    await session.dispose();
  });

  it('keeps immutable declared columns and maps later reversed records by name', async () => {
    const typedDefinition = definition({
      recordsets: [{
        name: 'customers',
        columns: [
          { name: 'id', type: 'integer' },
          { name: 'name', type: 'string' },
          { name: 'created', type: 'date' },
          { name: 'amount', type: 'decimal' },
        ],
      }],
    });
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        if (!('startAfter' in query)) return page([
          ...namedRows(0, 120),
          { id: 120, name: 'Ada', created: '2026-01-02', amount: '12.50' },
          { id: 121, created: null },
        ], [122]);
        return page([
          // A field outside the saved projection is ignored, not shifted into it.
          { amount: '9.25', created: '2026-02-03', name: 'Grace', id: 122, extra: 'ignored' },
        ]);
      },
    };
    const session = service.start(
      request({ definition: typedDefinition }),
      { ...plan(binding(executor)), definition: typedDefinition },
    );
    const result = await session.result;
    expect(result.recordset.columns).toEqual([
      { name: 'id', type: 'integer' },
      { name: 'name', type: 'string' },
      { name: 'created', type: 'date' },
      { name: 'amount', type: 'decimal' },
    ]);
    const second = await session.getPage(1);
    expect(second[20]).toEqual([
      { type: 'integer', value: '120' },
      { type: 'string', value: 'Ada' },
      { type: 'date', value: '2026-01-02' },
      { type: 'decimal', value: '12.50' },
    ]);
    expect(second[21]).toEqual([
      { type: 'integer', value: '121' },
      { type: 'null', value: null },
      { type: 'null', value: null },
      { type: 'null', value: null },
    ]);
    expect(second[22]).toEqual([
      { type: 'integer', value: '122' },
      { type: 'string', value: 'Grace' },
      { type: 'date', value: '2026-02-03' },
      { type: 'decimal', value: '9.25' },
    ]);
    await session.dispose();
  });

  it('refuses a later value that changes a declared column type', async () => {
    const typedDefinition = definition({
      recordsets: [{
        name: 'customers',
        columns: [{ name: 'id', type: 'integer' }],
      }],
    });
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        if (!('startAfter' in query))
          return page(namedRows(0, 120).map(({ id }) => ({ id })), [120]);
        return page([{ id: true }]);
      },
    };
    const session = service.start(
      request({ definition: typedDefinition }),
      { ...plan(binding(executor)), definition: typedDefinition },
    );
    await session.result;
    await expect(session.getPage(1)).rejects.toThrow(/declared column type/u);
    await session.dispose();
  });

  it('renders native JSON text as a string cell on every page and still honors a real typed cell', async () => {
    const inferredDefinition = definition({ recordsets: undefined });
    const nativeExecutor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) =>
        query.startAfter === undefined
          ? page([{ payload: '{"nested":{"answer":42}}' }], ['next'])
          : page([{ payload: '["a","b"]' }]),
    };
    const nativeSession = service.start(
      request({ definition: inferredDefinition }),
      { ...plan(binding(nativeExecutor)), definition: inferredDefinition },
    );
    const nativeResult = await nativeSession.result;
    expect(nativeResult.recordset.columns).toEqual([
      { name: 'payload', type: 'string' },
    ]);
    expect(nativeResult.recordset.rows).toEqual([
      [{ type: 'string', value: '{"nested":{"answer":42}}' }],
      [{ type: 'string', value: '["a","b"]' }],
    ]);
    // A later provider page keeps the same string cell type; it never becomes
    // an inferred typed cell or a scalar.
    expect(await nativeSession.getPage(1)).toEqual([]);
    await nativeSession.dispose();

    const typedDefinition = definition({
      recordsets: [{
        name: 'customers',
        columns: [{ name: 'typed', type: 'number' }],
      }],
    });
    const typedExecutor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () =>
        page([{ typed: { type: 'number', value: 7 } }]),
    };
    const typedSession = service.start(
      request({ definition: typedDefinition }),
      { ...plan(binding(typedExecutor)), definition: typedDefinition },
    );
    const typedResult = await typedSession.result;
    expect(typedResult.recordset.rows).toEqual([
      [{ type: 'number', value: 7 }],
    ]);
    await typedSession.dispose();
  });

  it('infers a number column when an integer first row is followed by a fractional row', async () => {
    const inferredDefinition = definition({ recordsets: undefined });
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => page([{ amount: 1 }, { amount: 1.5 }]),
    };
    const session = service.start(
      request({ definition: inferredDefinition }),
      { ...plan(binding(executor)), definition: inferredDefinition },
    );
    const result = await session.result;
    expect(result.recordset.columns).toEqual([{ name: 'amount', type: 'number' }]);
    expect(result.recordset.rows).toEqual([
      [{ type: 'number', value: 1 }],
      [{ type: 'number', value: 1.5 }],
    ]);
    await session.dispose();
  });

  it('keeps a native number column usable when the first cursor page holds only integers', async () => {
    const inferredDefinition = definition({ recordsets: undefined });
    let providerPages = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        providerPages++;
        if (!('startAfter' in query))
          return page(
            Array.from({ length: 100 }, (_, index) => ({ amount: index })),
            [100],
          );
        return page([{ amount: 100.5 }]);
      },
    };
    const session = service.start(
      request({ definition: inferredDefinition }),
      { ...plan(binding(executor)), definition: inferredDefinition },
    );
    const result = await session.result;
    expect(result.recordset.columns).toEqual([{ name: 'amount', type: 'number' }]);
    expect(result.recordset.rows[0]).toEqual([{ type: 'number', value: 0 }]);
    expect(result.recordset.rows).toHaveLength(100);
    expect(result.hasMore).toBe(true);
    const second = await session.getPage(1);
    expect(second).toEqual([[{ type: 'number', value: 100.5 }]]);
    expect(providerPages).toBe(2);
    await session.dispose();
  });

  it('keeps an inferred bigint column exact instead of widening it to a double', async () => {
    const inferredDefinition = definition({ recordsets: undefined });
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () =>
        page([{ amount: 9007199254740993n }, { amount: 9007199254740994n }]),
    };
    const session = service.start(
      request({ definition: inferredDefinition }),
      { ...plan(binding(executor)), definition: inferredDefinition },
    );
    const result = await session.result;
    expect(result.recordset.columns).toEqual([{ name: 'amount', type: 'integer' }]);
    expect(result.recordset.rows).toEqual([
      [{ type: 'integer', value: '9007199254740993' }],
      [{ type: 'integer', value: '9007199254740994' }],
    ]);
    await session.dispose();
  });

  it('still refuses a fractional later row under an explicitly typed integer column', async () => {
    const typedDefinition = definition({
      recordsets: [{
        name: 'customers',
        columns: [{ name: 'amount', type: 'integer' }],
      }],
    });
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        if (!('startAfter' in query))
          return page(
            Array.from({ length: 100 }, (_, index) => ({ amount: index })),
            [100],
          );
        return page([{ amount: 100.5 }]);
      },
    };
    const session = service.start(
      request({ definition: typedDefinition }),
      { ...plan(binding(executor)), definition: typedDefinition },
    );
    await session.result;
    await expect(session.getPage(1)).rejects.toThrow(/unsafe integer/u);
    await session.dispose();
  });

  it('refuses a new field on a later page when the first page inferred the schema', async () => {
    const inferredDefinition = definition({ recordsets: undefined });
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        if (!('startAfter' in query)) return page(namedRows(0, 120), [120]);
        return page([{ name: 'Grace', id: 120, surprise: 'new' }]);
      },
    };
    const session = service.start(
      request({ definition: inferredDefinition }),
      { ...plan(binding(executor)), definition: inferredDefinition },
    );
    const result = await session.result;
    expect(result.recordset.columns).toEqual([
      { name: 'id', type: 'number' },
      { name: 'name', type: 'string' },
    ]);
    await expect(session.getPage(1)).rejects.toThrow(/field that was not present/u);
    await session.dispose();
  });

  it('propagates caller abort into the adapter call and never requests another page', async () => {
    let adapterSignal: AbortSignal | undefined;
    const queryWithSignal = vi.fn(async (_query: unknown, signal: AbortSignal) => {
      adapterSignal = signal;
      return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      });
    });
    const parent = new AbortController();
    const session = service.start(
      request({ signal: parent.signal }),
      plan(binding({ queryWithSignal })),
    );
    await vi.waitFor(() => expect(queryWithSignal).toHaveBeenCalledTimes(1));
    parent.abort();
    await expect(session.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(adapterSignal?.aborted).toBe(true);
    await expect(session.getPage(1)).rejects.toMatchObject({ name: 'AbortError' });
    expect(queryWithSignal).toHaveBeenCalledTimes(1);
    await session.dispose();
  });

  it('refuses to start before any adapter I/O when the caller is already aborted', async () => {
    const queryWithSignal = vi.fn(async () => page([]));
    const parent = new AbortController();
    parent.abort();
    const session = service.start(
      request({ signal: parent.signal }),
      plan(binding({ queryWithSignal })),
    );
    await expect(session.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(queryWithSignal).not.toHaveBeenCalled();
    await session.dispose();
  });

  it('truncates a page that exceeds the row budget and does not pretend the result is complete', async () => {
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => page([
        { id: 1, name: 'Ada' },
        { id: 2, name: 'Grace' },
        { id: 3, name: 'Linus' },
      ], [3]),
    };
    const session = service.start(request(), plan(binding(executor)), { maxRows: 2 });
    const result = await session.result;
    expect(result.recordset.rows).toHaveLength(2);
    expect(result.truncated).toBe(true);
    expect(result.hasMore).toBe(false);
    expect(result.limitations[0]?.policy).toMatch(/row budget/u);
    await expect(session.getPage(1)).rejects.toThrow(/cannot continue after a truncated page/u);
    await session.dispose();
  });

  it('stops at the page budget while keeping the honest truncation flag', async () => {
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => page([{ id: 1, name: 'Ada' }], [1]),
    };
    const session = service.start(request(), plan(binding(executor)), { maxPages: 1 });
    const result = await session.result;
    expect(result.truncated).toBe(true);
    expect(result.hasMore).toBe(false);
    expect(result.limitations[0]?.policy).toMatch(/budget/u);
    await expect(session.getPage(1)).rejects.toThrow(/page budget/u);
    await session.dispose();
  });

  it('truncates at the byte budget', async () => {
    const firstRow = { id: 1, name: 'Ada' };
    const bytes = new TextEncoder().encode(JSON.stringify(firstRow)).byteLength;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => page([firstRow, { id: 2, name: 'Grace' }]),
    };
    const session = service.start(request(), plan(binding(executor)), { maxBytes: bytes });
    const result = await session.result;
    expect(result.recordset.rows).toHaveLength(1);
    expect(result.truncated).toBe(true);
    expect(result.limitations[0]?.policy).toMatch(/byte budget/u);
    await session.dispose();
  });

  it('does not offer continuation when the adapter declares no pagination', async () => {
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => page([{ id: 1, name: 'Ada' }], [1]),
    };
    const session = service.start(
      request(),
      plan(binding(executor, { pagination: 'none' })),
    );
    const result = await session.result;
    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(true);
    expect(result.limitations[0]?.policy).toMatch(/does not offer result continuation/u);
    await expect(session.getPage(1)).rejects.toThrow(/does not offer result continuation/u);
    await session.dispose();
  });

  it('preserves 64-bit integers returned by an adapter without crashing the byte estimate', async () => {
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => page([{ id: 9007199254740993n, name: 'Ada' }]),
    };
    const session = service.start(request(), plan(binding(executor)));
    const result = await session.result;
    expect(result.recordset.rows[0]).toEqual([
      { type: 'integer', value: '9007199254740993' },
      { type: 'string', value: 'Ada' },
    ]);
    await session.dispose();
  });

  it('never disposes the shared adapter from a query session and closes later pages', async () => {
    const queryWithSignal = vi.fn(async () => page([{ id: 1, name: 'Ada' }]));
    const dispose = vi.fn();
    const session = service.start(request(), plan(binding({ queryWithSignal, dispose })));
    await session.result;
    await session.dispose();
    await session.dispose();
    await session.cancel();
    expect(dispose).not.toHaveBeenCalled();
    await expect(session.getPage(1)).rejects.toThrow('The browser provider result was closed.');
    expect(queryWithSignal).toHaveBeenCalledTimes(1);
  });

  it('aborts an in-flight continuation on normal disposal after the first page was delivered', async () => {
    let adapterSignal: AbortSignal | undefined;
    let calls = 0;
    const dispose = vi.fn();
    const executor: BrowserProviderQueryExecutor = {
      dispose,
      queryWithSignal: async (query, signal) => {
        calls++;
        if (!('startAfter' in query)) return page(namedRows(0, 120), [120]);
        adapterSignal = signal;
        return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Cancelled', 'AbortError')),
            { once: true },
          );
        });
      },
    };
    const session = service.start(request(), plan(binding(executor)));
    await session.result;
    const pending = session.getPage(1);
    await vi.waitFor(() => expect(calls).toBe(2));
    await session.dispose();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(adapterSignal?.aborted).toBe(true);
    expect(calls).toBe(2);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('keeps concurrent sessions and later queries alive on one shared adapter', async () => {
    let calls = 0;
    const dispose = vi.fn();
    const executor: BrowserProviderQueryExecutor = {
      dispose,
      queryWithSignal: async () => {
        calls++;
        return page([{ id: calls, name: `Ada ${calls}` }]);
      },
    };
    const runtime = binding(executor);
    const first = service.start(request(), plan(runtime));
    const second = service.start(request(), plan(runtime));
    await Promise.all([first.result, second.result]);
    await first.cancel();
    expect(dispose).not.toHaveBeenCalled();
    expect(await second.getPage(0)).toEqual([
      [{ type: 'integer', value: '2' }, { type: 'string', value: 'Ada 2' }],
    ]);
    await second.dispose();
    const third = service.start(request(), plan(runtime));
    const thirdResult = await third.result;
    expect(thirdResult.recordset.rows[0]?.[0]).toEqual({ type: 'integer', value: '3' });
    await third.dispose();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('redacts adapter failures and value details from later-page errors', async () => {
    const adapterFailure = new Error('Bearer secret-token-123 was rejected');
    const failing = service.start(
      request(),
      plan(binding({
        queryWithSignal: async () => Promise.reject(adapterFailure),
      })),
    );
    await expect(failing.result).rejects.toThrow(
      'The browser provider query failed. Check the connection and credentials, then retry.',
    );
    let adapterMessage = '';
    try {
      await failing.result;
    } catch (error) {
      adapterMessage = error instanceof Error ? error.message : String(error);
    }
    expect(adapterMessage).not.toMatch(/secret-token/u);
    await failing.dispose();

    const invalidValue = service.start(
      request(),
      plan(binding({
        queryWithSignal: async () => page([{ id: 'not-an-integer', name: 'Ada' }]),
      })),
    );
    let valueMessage = '';
    try {
      await invalidValue.result;
    } catch (error) {
      valueMessage = error instanceof Error ? error.message : String(error);
    }
    expect(valueMessage).toMatch(/declared column type/u);
    expect(valueMessage).not.toContain('not-an-integer');
    await invalidValue.dispose();
  });

  it('delivers exactly the caller total across short provider pages and never fetches again', async () => {
    const pages: unknown[] = [];
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        pages.push(after);
        return page(namedRows(from, 3), [from + 3]);
      },
    };
    const limited = limitedDefinition(10);
    const session = service.start(
      request({ definition: limited }),
      plan(binding(executor)),
    );
    const result = await session.result;
    expect(numberedPage(result.recordset.rows)).toEqual(
      Array.from({ length: 10 }, (_, index) => index),
    );
    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.limitations).toEqual([]);
    expect(pages).toHaveLength(4);
    expect(await session.getPage(1)).toEqual([]);
    expect(pages).toHaveLength(4);
    await session.dispose();
  });

  it.each([100, 101])(
    'stops exactly at a caller total of %i across a logical page boundary without fetching after completion',
    async (limit) => {
      let calls = 0;
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async (query) => {
          calls++;
          const after = query.startAfter?.values[0];
          const from = typeof after === 'number' ? after : 0;
          return page(namedRows(from, 30), [from + 30]);
        },
      };
      const limited = limitedDefinition(limit);
      const session = service.start(
        request({ definition: limited }),
        plan(binding(executor)),
      );
      const result = await session.result;
      expect(numberedPage(result.recordset.rows)).toEqual(
        Array.from({ length: 100 }, (_, index) => index),
      );
      expect(result.truncated).toBe(false);
      expect(calls).toBe(4);
      if (limit === 100) {
        expect(result.hasMore).toBe(false);
        expect(await session.getPage(1)).toEqual([]);
      } else {
        expect(result.hasMore).toBe(true);
        expect(numberedPage(await session.getPage(1))).toEqual([100]);
        expect(await session.getPage(2)).toEqual([]);
      }
      expect(calls).toBe(4);
      await session.dispose();
    },
  );

  it('ignores provider over-delivery past the caller total without claiming truncation', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => {
        calls++;
        return page(namedRows(0, 25), [25]);
      },
    };
    const limited = limitedDefinition(10);
    const session = service.start(
      request({ definition: limited }),
      plan(binding(executor)),
    );
    const result = await session.result;
    expect(numberedPage(result.recordset.rows)).toEqual(
      Array.from({ length: 10 }, (_, index) => index),
    );
    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.limitations).toEqual([]);
    expect(await session.getPage(1)).toEqual([]);
    expect(calls).toBe(1);
    await session.dispose();
  });

  it.each([250, 300])(
    'marks a safety row stop truthfully and serves every admitted cached row (first page %i)',
    async (physicalRows) => {
      let calls = 0;
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async () => {
          calls++;
          return page(namedRows(0, physicalRows), [physicalRows]);
        },
      };
      const session = service.start(
        request(),
        plan(binding(executor)),
        { maxRows: 250 },
      );
      const result = await session.result;
      expect(numberedPage(result.recordset.rows)).toEqual(
        Array.from({ length: 100 }, (_, index) => index),
      );
      expect(result.hasMore).toBe(true);
      expect(result.truncated).toBe(true);
      expect(result.limitations[0]?.policy).toMatch(/budget/u);
      expect(numberedPage(await session.getPage(1))).toEqual(
        Array.from({ length: 100 }, (_, index) => 100 + index),
      );
      expect(numberedPage(await session.getPage(2))).toEqual(
        Array.from({ length: 50 }, (_, index) => 200 + index),
      );
      await expect(session.getPage(3)).rejects.toThrow(/budget|truncated page/u);
      expect(calls).toBe(1);
      await session.dispose();
    },
  );

  it('marks the page-budget stop truthfully while serving a cached physical-page tail', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => {
        calls++;
        return page(namedRows(0, 250), [250]);
      },
    };
    const session = service.start(
      request(),
      plan(binding(executor)),
      { maxPages: 1 },
    );
    const result = await session.result;
    expect(result.hasMore).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.limitations[0]?.policy).toMatch(/budget/u);
    expect(numberedPage(await session.getPage(1))).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(numberedPage(await session.getPage(2))).toEqual(
      Array.from({ length: 50 }, (_, index) => 200 + index),
    );
    await expect(session.getPage(3)).rejects.toThrow(/page budget/u);
    expect(calls).toBe(1);
    await session.dispose();
  });

  it('marks a no-pagination adapter stop truthfully while serving a cached physical-page tail', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => {
        calls++;
        return page(namedRows(0, 250), [250]);
      },
    };
    const session = service.start(
      request(),
      plan(binding(executor, { pagination: 'none' })),
    );
    const result = await session.result;
    expect(result.hasMore).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.limitations[0]?.policy).toMatch(/does not offer result continuation/u);
    expect(numberedPage(await session.getPage(1))).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(numberedPage(await session.getPage(2))).toEqual(
      Array.from({ length: 50 }, (_, index) => 200 + index),
    );
    await expect(session.getPage(3)).rejects.toThrow(/does not offer result continuation/u);
    expect(calls).toBe(1);
    await session.dispose();
  });

  it('marks the byte-budget stop truthfully while serving every admitted cached row', async () => {
    const encoder = new TextEncoder();
    const rows = namedRows(0, 300);
    const budget = rows.slice(0, 150).reduce(
      (total, row) => total + encoder.encode(JSON.stringify(row)).byteLength,
      0,
    );
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async () => {
        calls++;
        return page(rows, [300]);
      },
    };
    const session = service.start(
      request(),
      plan(binding(executor)),
      { maxBytes: budget },
    );
    const result = await session.result;
    expect(result.recordset.rows).toHaveLength(100);
    expect(result.hasMore).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.limitations[0]?.policy).toMatch(/budget/u);
    expect(numberedPage(await session.getPage(1))).toEqual(
      Array.from({ length: 50 }, (_, index) => 100 + index),
    );
    await expect(session.getPage(2)).rejects.toThrow(/budget|truncated page/u);
    expect(calls).toBe(1);
    await session.dispose();
  });

  it('reports a late safety row stop atomically on the page where it happens', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        if (!('startAfter' in query)) return page(namedRows(0, 120), [120]);
        return page(namedRows(120, 120), [240]);
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(1000) }),
      plan(binding(executor)),
      { maxRows: 150 },
    );
    const first = await session.result;
    expect(numberedPage(first.recordset.rows)).toEqual(
      Array.from({ length: 100 }, (_, index) => index),
    );
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    expect(first.limitations).toEqual([]);
    const second = await session.getPageWithMetadata(1);
    expect(numberedPage(second.rows)).toEqual(
      Array.from({ length: 50 }, (_, index) => 100 + index),
    );
    expect(second.hasMore).toBe(false);
    expect(second.truncated).toBe(true);
    expect(second.totalRows).toBe(150);
    expect(second.limitations[0]?.policy).toMatch(/row budget/u);
    await expect(session.getPageWithMetadata(2)).rejects.toThrow(/budget|truncated page/u);
    expect(calls).toBe(2);
    await session.dispose();
  });

  it('reports a late byte stop on the page where it happens', async () => {
    const encoder = new TextEncoder();
    const rows = namedRows(0, 300);
    const budget = rows.slice(0, 150).reduce(
      (total, row) => total + encoder.encode(JSON.stringify(row)).byteLength,
      0,
    );
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        if (!('startAfter' in query)) return page(namedRows(0, 120), [120]);
        return page(namedRows(120, 120), [240]);
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(1000) }),
      plan(binding(executor)),
      { maxBytes: budget },
    );
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    const second = await session.getPageWithMetadata(1);
    expect(numberedPage(second.rows)).toEqual(
      Array.from({ length: 50 }, (_, index) => 100 + index),
    );
    expect(second.hasMore).toBe(false);
    expect(second.truncated).toBe(true);
    expect(second.totalRows).toBe(150);
    expect(second.limitations[0]?.policy).toMatch(/byte budget/u);
    await expect(session.getPageWithMetadata(2)).rejects.toThrow(/budget|truncated page/u);
    expect(calls).toBe(2);
    await session.dispose();
  });

  it('reports a late page-budget stop while serving every admitted cached row', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        return page(namedRows(from, 120), [from + 120]);
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(1000) }),
      plan(binding(executor)),
      { maxPages: 2 },
    );
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    const second = await session.getPageWithMetadata(1);
    expect(numberedPage(second.rows)).toEqual(
      Array.from({ length: 100 }, (_, index) => 100 + index),
    );
    expect(second.hasMore).toBe(true);
    expect(second.truncated).toBe(true);
    expect(second.totalRows).toBeUndefined();
    expect(second.limitations[0]?.policy).toMatch(/budget/u);
    const third = await session.getPageWithMetadata(2);
    expect(numberedPage(third.rows)).toEqual(
      Array.from({ length: 40 }, (_, index) => 200 + index),
    );
    expect(third.hasMore).toBe(false);
    expect(third.truncated).toBe(true);
    expect(third.totalRows).toBe(240);
    expect(third.limitations[0]?.policy).toMatch(/budget/u);
    await expect(session.getPageWithMetadata(3)).rejects.toThrow(/page budget/u);
    expect(calls).toBe(2);
    await session.dispose();
  });

  it('reports true semantic completion on the final short metadata page', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        return page(namedRows(from, 30), [from + 30]);
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(101) }),
      plan(binding(executor)),
    );
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    const second = await session.getPageWithMetadata(1);
    expect(numberedPage(second.rows)).toEqual([100]);
    expect(second.hasMore).toBe(false);
    expect(second.truncated).toBe(false);
    expect(second.totalRows).toBe(101);
    expect(second.limitations).toEqual([]);
    const third = await session.getPageWithMetadata(2);
    expect(third.rows).toEqual([]);
    expect(third.hasMore).toBe(false);
    expect(third.truncated).toBe(false);
    expect(third.totalRows).toBe(101);
    expect(calls).toBe(4);
    await session.dispose();
  });

  it('reports real provider exhaustion as a complete metadata page', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        if (!('startAfter' in query)) return page(namedRows(0, 100), [100]);
        return page(namedRows(100, 30));
      },
    };
    const session = service.start(
      request({ definition: limitedDefinition(1000) }),
      plan(binding(executor)),
    );
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    const second = await session.getPageWithMetadata(1);
    expect(numberedPage(second.rows)).toEqual(
      Array.from({ length: 30 }, (_, index) => 100 + index),
    );
    expect(second.hasMore).toBe(false);
    expect(second.truncated).toBe(false);
    expect(second.totalRows).toBe(130);
    expect(second.limitations).toEqual([]);
    expect(calls).toBe(2);
    await session.dispose();
  });

  it('reports honest completion when the provider is exhausted below the caller total', async () => {
    let calls = 0;
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        calls++;
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        const next = from + 3;
        return page(namedRows(from, 3), next < 9 ? [next] : undefined);
      },
    };
    const limited = limitedDefinition(10);
    const session = service.start(
      request({ definition: limited }),
      plan(binding(executor)),
    );
    const result = await session.result;
    expect(numberedPage(result.recordset.rows)).toEqual(
      Array.from({ length: 9 }, (_, index) => index),
    );
    expect(result.hasMore).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.limitations).toEqual([]);
    expect(await session.getPage(1)).toEqual([]);
    expect(calls).toBe(3);
    await session.dispose();
  });

  it('follows the parser total-limit contract and refuses zero before any adapter I/O', () => {
    const queryWithSignal = vi.fn(async () => page([]));
    const limited = limitedDefinition(0);
    expect(() => service.start(
      request({ definition: limited }),
      plan(binding({ queryWithSignal })),
    )).toThrow(/positive safe integer/u);
    expect(queryWithSignal).not.toHaveBeenCalled();
  });

  const refusedStart = (
    executor: BrowserProviderQueryExecutor,
    definitionOverride: IQueryDef,
    runtimeProfile: BrowserProviderProfile = profile(),
  ): void => {
    const runtime = binding(executor);
    expect(() => service.start(
      request({ definition: definitionOverride }),
      {
        ...plan({ ...runtime, profile: runtimeProfile }),
        definition: definitionOverride,
      },
    )).toThrow();
  };

  it('refuses an adapter without queryWithSignal before any I/O', () => {
    const query = vi.fn(async () => page([]));
    refusedStart(
      { query } as unknown as BrowserProviderQueryExecutor,
      definition(),
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses raw SQL before any I/O', () => {
    refusedStart({}, definition({
      request: { queryType: QueryType.SQL, text: 'select 1' } as ITextQueryRequest,
    }));
  });

  it('refuses the TugQL text form before any I/O', () => {
    refusedStart({}, definition({
      request: {
        queryType: QueryType.TugQL,
        representation: 'text',
        text: 'from customers',
      } as ITextQueryRequest,
    }));
  });

  it('refuses a joined query before any I/O', () => {
    const joined = profile({
      schema: { tables: [{ schema: 'main', name: 'customers', fields: ['id', 'name'] }] },
    });
    refusedStart({}, definition({
      request: {
        queryType: QueryType.TugQL,
        representation: 'yaml',
        text: 'from:\n  schema: main\n  name: customers\nlimit: 2',
      } as ITextQueryRequest,
    }), joined);
  });

  it('refuses a parameterised query before any I/O', () => {
    refusedStart({}, definition({
      parameters: [{ id: 'id', type: 'string' }],
    }));
  });

  it('refuses a binding from another principal or project before any I/O', () => {
    const queryWithSignal = vi.fn(async () => page([]));
    const runtime = binding({ queryWithSignal });
    expect(() => service.start(
      request({ principal: 'bob' }),
      plan(runtime),
    )).toThrow(/another principal/u);
    expect(() => service.start(
      request({ projectRef: { storeId: 'github.com', projectId: 'other/project' } }),
      plan(runtime),
    )).toThrow(/another principal/u);
    expect(queryWithSignal).not.toHaveBeenCalled();
  });

  describe('configured identity duplicate observation', () => {
    const configuredMetadata = Object.freeze({
      kind: 'postgrest-known-relation' as const,
      identity: Object.freeze({
        column: 'id',
        unique: true as const,
        nonNull: true as const,
        source: 'user-guarantee' as const,
      }),
    });

    const configuredProfile = (
      overrides: Partial<BrowserProviderProfileDefinition> = {},
    ): BrowserProviderProfile =>
      normalizeBrowserProviderProfile(profileDefinition({
        providerId: 'supabase',
        resource: 'customers',
        configuredMetadata,
        ...overrides,
      }));

    const configuredBinding = (
      executor: BrowserProviderQueryExecutor,
      capabilities: BrowserProviderRuntimeBinding['capabilities'] = {
        pagination: 'cursor',
      },
    ): BrowserProviderRuntimeBinding => ({
      ...binding(executor, capabilities),
      profile: configuredProfile(),
    });

    const duplicate = /same identity value twice/u;

    it('refuses a duplicate observed within one page', async () => {
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async () =>
          page([
            { id: 1, name: 'first' },
            { id: 1, name: 'again' },
          ]),
      };
      const session = service.start(
        request({ definition: limitedDefinition(10) }),
        plan(configuredBinding(executor)),
      );
      await expect(session.result).rejects.toThrow(duplicate);
      await session.dispose();
    });

    it('refuses a duplicate observed across a continuation chain', async () => {
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async (query) => {
          const after = query.startAfter?.values[0];
          const from = typeof after === 'number' ? after : 0;
          if (from === 0) return page(namedRows(0, 100), [100]);
          // Row 50 was already admitted on page one.
          return page([{ id: 50, name: 'duplicate' }, { id: 100, name: 'row-100' }]);
        },
      };
      const session = service.start(
        request({ definition: limitedDefinition(150) }),
        plan(configuredBinding(executor)),
      );
      const result = await session.result;
      expect(result.recordset.rows).toHaveLength(100);
      await expect(session.getPage(1)).rejects.toThrow(duplicate);
      await session.dispose();
    });

    it('does not commit a cancelled page identity, so the same-cursor retry stays clean', async () => {
      let laterAttempts = 0;
      const cursors: number[] = [];
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async (query, signal) => {
          const after = query.startAfter?.values[0];
          const from = typeof after === 'number' ? after : 0;
          cursors.push(from);
          if (from === 0) return page(namedRows(0, 100), [100]);
          if (from === 200) return page([{ id: 100, name: 'duplicate' }]);
          laterAttempts++;
          if (laterAttempts === 1) {
            // The first later-page attempt only ever answers by aborting, so
            // it contributes no row and no identity.
            return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
              signal.addEventListener(
                'abort',
                () => reject(Object.assign(new Error('cancelled'), {
                  name: 'AbortError',
                })),
                { once: true },
              );
            });
          }
          return page(namedRows(100, 100), [200]);
        },
      };
      const session = service.start(
        request({ definition: limitedDefinition(250) }),
        plan(configuredBinding(executor)),
      );
      await session.result;

      const moving = session.getPage(1);
      await vi.waitFor(() => expect(laterAttempts).toBe(1));
      session.abortPage();
      await expect(moving).rejects.toMatchObject({ name: 'AbortError' });

      // The retry reads the same cursor and is admitted because the aborted
      // page never contributed identity state or advanced the cursor.
      const retried = await session.getPage(1);
      expect(numberedPage(retried)).toEqual(
        Array.from({ length: 100 }, (_, index) => 100 + index),
      );
      expect(cursors).toEqual([0, 100, 100]);

      // The observed-identity set still catches a duplicate on the next page
      // after that cancelled attempt.
      await expect(session.getPage(2)).rejects.toThrow(duplicate);
      await session.dispose();
    });

    it('scopes observed identities to each independently started query', async () => {
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async () => page([{ id: 1, name: 'shared' }]),
      };
      const runtime = configuredBinding(executor);
      const first = service.start(
        request({ definition: limitedDefinition(10) }),
        plan(runtime),
      );
      const second = service.start(
        request({ definition: limitedDefinition(10) }),
        plan(runtime),
      );
      await expect(first.result).resolves.toBeDefined();
      await expect(second.result).resolves.toBeDefined();
      await first.dispose();
      await second.dispose();
    });

    it('keeps the accepted duplicate behavior for a provider without a configured identity', async () => {
      const executor: BrowserProviderQueryExecutor = {
        queryWithSignal: async () =>
          page([
            { id: 1, name: 'first' },
            { id: 1, name: 'again' },
          ]),
      };
      const session = service.start(
        request({ definition: limitedDefinition(10) }),
        plan(binding(executor)),
      );
      const result = await session.result;
      expect(result.recordset.rows).toHaveLength(2);
      await session.dispose();
    });
  });
});
