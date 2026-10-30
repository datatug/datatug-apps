import { describe, expect, it } from 'vitest';
import type { QueryPage, StructuredQuery } from '@dalgo/core';
import { browserProviderAdapterExecutor } from './browser-provider-adapter-executor';
import { queryWithSignalOf } from './browser-provider-test-utils';

const query = {
  source: { kind: 'collection', name: 'rows' },
  filters: [],
  orders: [],
  limit: 10,
} as unknown as StructuredQuery<Record<string, unknown>>;

function executorFor(
  identity:
    | { readonly kind: 'native'; readonly field: string }
    | { readonly kind: 'key'; readonly field: string },
  pages: readonly QueryPage<Record<string, unknown>>[],
  missingFields?: 'null' | 'fail',
): ReturnType<typeof browserProviderAdapterExecutor> {
  let index = 0;
  return browserProviderAdapterExecutor({
    source: {
      queryWithSignal: async () => {
        const page = pages[index++];
        if (!page) throw new Error('unexpected page');
        return page;
      },
    },
    schema: {
      tables: [{ name: 'rows', fields: ['id', 'payload', 'tags', 'typed'] }],
    },
    identity,
    ...(missingFields ? { missingFields } : {}),
    capabilities: { structuredTugQL: true, pagination: 'cursor', maxLimit: 1000 },
    release: () => undefined,
  });
}

const signal = new AbortController().signal;

describe('native browser provider adapter executor', () => {
  it('serializes native JSON objects and arrays instead of inferring a typed cell (CouchDB shape)', async () => {
    const executor = executorFor({ kind: 'native', field: 'id' }, [
      {
        records: [
          {
            key: undefined as never,
            exists: true as const,
            data: {
              id: 'doc-1',
              payload: { nested: { answer: 42 } },
              tags: ['a', 'b'],
              typed: { type: 'number', value: 7 },
            },
          },
        ],
      },
    ]);
    const page = await queryWithSignalOf(executor)(query, signal);
    expect(page.records[0]?.data).toEqual({
      id: 'doc-1',
      payload: '{"nested":{"answer":42}}',
      tags: '["a","b"]',
      typed: '{"type":"number","value":7}',
    });
    expect(page.records[0]?.data['typed']).not.toBe(7);
  });

  it('serializes objects on every page, so the second page keeps the JSON cell type (PostgREST shape)', async () => {
    const executor = executorFor({ kind: 'key', field: 'id' }, [
      {
        records: [
          {
            key: { id: 1 } as never,
            exists: true as const,
            data: { payload: { page: 1 }, tags: [1], typed: { type: 'string', value: 'x' } },
          },
        ],
        nextCursor: { values: [1] } as never,
      },
      {
        records: [
          {
            key: { id: 2 } as never,
            exists: true as const,
            data: { payload: { page: 2 }, tags: [2], typed: { type: 'integer', value: '9' } },
          },
        ],
      },
    ]);
    const first = await queryWithSignalOf(executor)(query, signal);
    const second = await queryWithSignalOf(executor)(query, signal);
    expect(first.records[0]?.data).toEqual({
      id: 1,
      payload: '{"page":1}',
      tags: '[1]',
      typed: '{"type":"string","value":"x"}',
    });
    expect(second.records[0]?.data).toEqual({
      id: 2,
      payload: '{"page":2}',
      tags: '[2]',
      typed: '{"type":"integer","value":"9"}',
    });
  });

  it('keeps selected columns literally named __proto__, constructor and toString as own data', async () => {
    const source = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":"ordinary","toString":"ordinary"}',
    ) as Record<string, unknown>;
    const executor = browserProviderAdapterExecutor({
      source: {
        queryWithSignal: async () =>
          ({
            records: [{ key: { id: 'r1' }, exists: true, data: source }],
          }) as unknown as QueryPage<Record<string, unknown>>,
      },
      schema: {
        tables: [
          {
            name: 'rows',
            fields: ['id', '__proto__', 'constructor', 'toString'],
          },
        ],
      },
      identity: { kind: 'key', field: 'id' },
      capabilities: { structuredTugQL: true, pagination: 'cursor', maxLimit: 1000 },
      release: () => undefined,
    });
    const page = await queryWithSignalOf(executor)(query, signal);
    const data = page.records[0]?.data as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(['id', '__proto__', 'constructor', 'toString']);
    expect(Object.hasOwn(data, '__proto__')).toBe(true);
    expect(data['__proto__']).toBe('{"polluted":true}');
    expect(data['constructor']).toBe('ordinary');
    expect(data['toString']).toBe('ordinary');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
  });

  it('keeps the document null default but fails a missing field for a configured SQL relation', async () => {
    const page = (data: Record<string, unknown>): QueryPage<Record<string, unknown>> =>
      ({
        records: [{ key: { id: 'r1' }, exists: true, data }],
      }) as unknown as QueryPage<Record<string, unknown>>;

    // CouchDB/PostgREST documents may omit a field: the accepted project
    // behavior keeps an explicit NULL.
    const document = executorFor({ kind: 'native', field: 'id' }, [
      page({ id: 'r1', tags: ['a'] }),
    ]);
    expect((await queryWithSignalOf(document)(query, signal)).records[0]?.data).toEqual({
      id: 'r1',
      payload: null,
      tags: '["a"]',
      typed: null,
    });

    // A configured relation promised every selected column; absence is a wrong
    // contract and must not be fabricated as NULL.
    const configured = executorFor(
      { kind: 'key', field: 'id' },
      [page({ tags: ['a'] })],
      'fail',
    );
    await expect(queryWithSignalOf(configured)(query, signal)).rejects.toMatchObject({
      name: 'BrowserProviderInvalidResultError',
    });

    // NULL is a present value and stays NULL even for a configured relation.
    const nullable = executorFor(
      { kind: 'key', field: 'id' },
      [page({ payload: null, tags: null, typed: null })],
      'fail',
    );
    expect((await queryWithSignalOf(nullable)(query, signal)).records[0]?.data).toEqual({
      id: 'r1',
      payload: null,
      tags: null,
      typed: null,
    });
  });
});
