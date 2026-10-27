import type { QueryCursor, TugQLSchema } from '@dalgo/core';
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
    text: 'from: {name: customers}\nlimit: 2',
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

const page = (
  records: readonly Record<string, unknown>[],
  nextCursor?: readonly unknown[],
): BrowserProviderQueryPage => ({
  records: records.map((data) => ({ key: [] as never, exists: true as const, data })),
  ...(nextCursor ? { nextCursor: { values: nextCursor } satisfies QueryCursor } : {}),
}) as BrowserProviderQueryPage;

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
    const session = service.start(request(), plan(binding(executor)));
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

  it('owns query-bound cursors across several pages without dropping nextCursor', async () => {
    const received: unknown[] = [];
    const executor: BrowserProviderQueryExecutor = {
      queryWithSignal: async (query) => {
        received.push(query);
        if (!('startAfter' in query)) return page([{ id: 1, name: 'Ada' }], [1]);
        const cursor = (query.startAfter as QueryCursor).values[0];
        if (cursor === 1) return page([{ id: 2, name: 'Grace' }], [2]);
        if (cursor === 2) return page([{ id: 3, name: 'Linus' }]);
        throw new Error('unexpected cursor');
      },
    };
    const session = service.start(request(), plan(binding(executor)));
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    expect(await session.getPage(0)).toEqual([
      [{ type: 'integer', value: '1' }, { type: 'string', value: 'Ada' }],
    ]);
    expect(await session.getPage(1)).toEqual([
      [{ type: 'integer', value: '2' }, { type: 'string', value: 'Grace' }],
    ]);
    expect(await session.getPage(2)).toEqual([
      [{ type: 'integer', value: '3' }, { type: 'string', value: 'Linus' }],
    ]);
    await expect(session.getPage(3)).rejects.toThrow(/no further page/u);
    expect(received).toHaveLength(3);
    expect(received[1]).toMatchObject({ startAfter: { values: [1] } });
    expect(received[2]).toMatchObject({ startAfter: { values: [2] } });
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

  it('disposes the adapter once and refuses later pages after normal disposal', async () => {
    const queryWithSignal = vi.fn(async () => page([{ id: 1, name: 'Ada' }], [1]));
    const dispose = vi.fn();
    const session = service.start(request(), plan(binding({ queryWithSignal, dispose })));
    await session.result;
    await session.dispose();
    await session.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(session.getPage(1)).rejects.toThrow('The browser provider result was closed.');
    expect(queryWithSignal).toHaveBeenCalledTimes(1);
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
});
