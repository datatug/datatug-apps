import { describe, expect, it } from 'vitest';
import { parseTugQLYaml } from '@dalgo/core';
import {
  BrowserProviderFailure,
  type BrowserProviderConnectRequest,
  type BrowserProviderConnectionRequest,
  type BrowserProviderStructuredQuery,
} from '@datatug/browser-provider';
import {
  libsqlBrowserProviderFactory,
  libsqlBrowserProviderInternals,
} from './browser-provider-libsql.factory';
import {
  startFixtureServer,
  type FixtureRequest,
  type FixtureResponse,
} from './browser-provider-fixture-server';
import { queryWithSignalOf } from './browser-provider-test-utils';

const credentials = { token: 'reader-token-for-unit-tests' };

const schema = {
  tables: [
    {
      name: 'items',
      fields: ['record_id', 'title', 'amount', 'nullable'],
    },
  ],
};

const configuredMetadata = {
  kind: 'libsql-known-relation' as const,
  identity: {
    column: 'record_id',
    type: 'integer' as const,
    unique: true as const,
    nonNull: true as const,
    source: 'user-guarantee' as const,
  },
};

const request = (
  endpoint: string,
  overrides: Record<string, unknown> = {},
): BrowserProviderConnectionRequest =>
  ({
    endpoint,
    credentials,
    signal: new AbortController().signal,
    resource: 'items',
    schema,
    configuredMetadata,
    ...overrides,
  }) as unknown as BrowserProviderConnectionRequest;

const connectRequest = (
  endpoint: string,
  overrides: Record<string, unknown> = {},
): BrowserProviderConnectRequest =>
  request(endpoint, overrides) as unknown as BrowserProviderConnectRequest;

type Scalar =
  | { readonly type: 'null' }
  | { readonly type: 'integer'; readonly value: string }
  | { readonly type: 'float'; readonly value: number | null }
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'blob'; readonly base64: string };

interface FakeRow {
  readonly record_id: Scalar;
  readonly title: Scalar;
  readonly amount: Scalar;
  readonly nullable: Scalar;
}

const int = (value: number): Scalar => ({ type: 'integer', value: String(value) });
const text = (value: string): Scalar => ({ type: 'text', value });
const real = (value: number): Scalar => ({ type: 'float', value });
const nil = (): Scalar => ({ type: 'null' });

const nativeRows: readonly FakeRow[] = [
  {
    record_id: int(1),
    title: text('One'),
    amount: real(0.25),
    nullable: nil(),
  },
  { record_id: int(2), title: text('Two'), amount: real(0.5), nullable: text('set') },
  { record_id: int(3), title: text('Three'), amount: real(1), nullable: text('') },
];

const projection = ['__dalgo_key', 'title', 'amount', 'nullable'] as const;

interface HranaBody {
  readonly baton: unknown;
  readonly requests: readonly {
    readonly type: string;
    readonly stmt?: {
      readonly sql: string;
      readonly args: readonly Scalar[];
      readonly want_rows: boolean;
    };
  }[];
}

const executeResult = (
  rows: readonly (readonly Scalar[])[],
  names: readonly string[] = projection,
): FixtureResponse => ({
  body: {
    baton: null,
    results: [
      {
        type: 'ok',
        response: {
          type: 'execute',
          result: {
            cols: names.map((name) => ({ name })),
            rows,
            affected_row_count: 0,
          },
        },
      },
      { type: 'ok', response: { type: 'close' } },
    ],
  },
});

const inBandError = (code: string): FixtureResponse => ({
  body: {
    baton: null,
    results: [
      { type: 'error', error: { code, message: 'SECRET_VENDOR_SQL_DETAIL' } },
      { type: 'ok', response: { type: 'close' } },
    ],
  },
});

const orderedVectors = (rows: readonly FakeRow[]): readonly (readonly Scalar[])[] =>
  [...rows]
    .sort((left, right) => keyOf(left) - keyOf(right))
    .map((row) => [row.record_id, row.title, row.amount, row.nullable]);

const keyOf = (row: FakeRow): number =>
  row.record_id.type === 'integer' ? Number(row.record_id.value) : NaN;

function hranaHandler(options: {
  readonly rows?: readonly FakeRow[];
  readonly error?: string;
  readonly status?: number;
} = {}): (request: FixtureRequest) => FixtureResponse | undefined {
  return (fixture) => {
    if (fixture.method !== 'POST' || fixture.path !== '/v3/pipeline')
      return undefined;
    if (options.status !== undefined)
      return { status: options.status, body: { message: 'SECRET_VENDOR_BODY' } };
    if (options.error !== undefined) return inBandError(options.error);
    const body = JSON.parse(fixture.body) as HranaBody;
    const statement = body.requests.find((entry) => entry.type === 'execute');
    if (!statement?.stmt) return inBandError('MALFORMED');
    const args = statement.stmt.args;
    const limit = Number(/LIMIT (\d+)/u.exec(statement.stmt.sql)?.[1] ?? '0');
    // The compiled keyset passes the last key as a positional argument; this
    // really continues after it instead of repeating the first page.
    const last = args.at(-1);
    const after =
      last && last.type !== 'null' && 'value' in last && last.value !== undefined
        ? Number(last.value)
        : undefined;
    const remaining = (options.rows ?? nativeRows).filter(
      (row) => after === undefined || Number.isNaN(after) || keyOf(row) > after,
    );
    return executeResult(
      orderedVectors(remaining).slice(0, Math.max(limit, 0)),
    );
  };
}

/**
 * A real Hrana HTTP endpoint that answers the compiled native SQL's exact
 * shapes: an optional `record_id >= ?` filter followed by the keyset's `> ?`
 * continuation, ordered and sliced to the requested LIMIT. It exists only to
 * carry the real adapter's compiled request; the compilation under test is the
 * installed adapter's.
 */
function hranaRangeHandler(
  rows: readonly FakeRow[],
): (request: FixtureRequest) => FixtureResponse | undefined {
  return (fixture) => {
    if (fixture.method !== 'POST' || fixture.path !== '/v3/pipeline')
      return undefined;
    const body = JSON.parse(fixture.body) as HranaBody;
    const statement = body.requests.find((entry) => entry.type === 'execute');
    if (!statement?.stmt) return inBandError('MALFORMED');
    const sql = statement.stmt.sql;
    const args = statement.stmt.args;
    const integerArg = (index: number): number | undefined => {
      const arg = args[index];
      return arg?.type === 'integer' ? Number(arg.value) : undefined;
    };
    const hasBound = /WHERE t\."record_id" >= \?/u.test(sql);
    const bound = hasBound ? integerArg(0) : undefined;
    const after = hasBound
      ? args.length > 1
        ? integerArg(args.length - 1)
        : undefined
      : integerArg(0);
    const limit = Number(/LIMIT (\d+)/u.exec(sql)?.[1] ?? '0');
    const remaining = rows.filter(
      (row) =>
        (bound === undefined || keyOf(row) >= bound) &&
        (after === undefined || keyOf(row) > after),
    );
    return executeResult(
      orderedVectors(remaining).slice(0, Math.max(limit, 0)),
    );
  };
}

const selects = (server: { readonly requests: readonly FixtureRequest[] }): FixtureRequest[] =>
  server.requests.filter(
    (entry) =>
      entry.method === 'POST' && entry.body.includes('"type":"execute"'),
  );

/** happy-dom issues a real CORS preflight; only the provider calls count. */
const calls = (server: {
  readonly requests: readonly FixtureRequest[];
}): FixtureRequest[] =>
  server.requests.filter((entry) => entry.method !== 'OPTIONS');

describe('configured libSQL production factory', () => {
  it('declares native configured metadata, one secret credential and no discovery', () => {
    expect(libsqlBrowserProviderFactory.id).toBe('libsql');
    expect(libsqlBrowserProviderFactory.configuredMetadata).toBe(
      'libsql-known-relation',
    );
    expect(libsqlBrowserProviderFactory.discovery).toBeUndefined();
    expect(libsqlBrowserProviderFactory.discover).toBeUndefined();
    expect(libsqlBrowserProviderFactory.credentials).toEqual([
      {
        id: 'token',
        label: 'Read-only bearer token',
        secret: true,
        required: true,
        placeholder: 'A short-lived reader token (a: "ro")',
      },
    ]);
    // A declared adapter page bound that matches the runtime's own 100-row
    // logical page while leaving the caller's semantic limit separate.
    expect(libsqlBrowserProviderFactory.capabilities).toEqual({
      structuredTugQL: true,
      pagination: 'cursor',
      maxLimit: 1000,
    });
  });

  it('refuses missing or malformed configuration before any provider I/O', async () => {
    const server = await startFixtureServer(hranaHandler());
    try {
      expect(calls(server)).toHaveLength(0);
      const invalid = (overrides: Record<string, unknown>, pattern?: RegExp) => {
        const attempt = libsqlBrowserProviderFactory.testConnection(
          request(server.origin, overrides),
        );
        return attempt.catch((error: unknown) => {
          expect(calls(server), 'a refused contract must not reach the server').toHaveLength(0);
          expect(error).toBeInstanceOf(BrowserProviderFailure);
          if (pattern) expect((error as Error).message).toMatch(pattern);
          throw error;
        });
      };
      const cases: readonly [Record<string, unknown>, RegExp][] = [
        [{ configuredMetadata: undefined }, /known table/iu],
        [
          {
            configuredMetadata: {
              ...configuredMetadata,
              kind: 'postgrest-known-relation',
            },
          },
          /known table/iu,
        ],
        [
          {
            configuredMetadata: {
              ...configuredMetadata,
              identity: { ...configuredMetadata.identity, type: 'boolean' },
            },
          },
          /text, integer or real/iu,
        ],
        [
          {
            configuredMetadata: {
              ...configuredMetadata,
              identity: { ...configuredMetadata.identity, type: undefined },
            },
          },
          /text, integer or real/iu,
        ],
        [
          {
            configuredMetadata: {
              ...configuredMetadata,
              identity: { ...configuredMetadata.identity, unique: false },
            },
          },
          /owner guarantee|explicit guarantee/iu,
        ],
        [
          {
            configuredMetadata: {
              ...configuredMetadata,
              identity: {
                ...configuredMetadata.identity,
                source: 'discovered',
              },
            },
          },
          /owner guarantee|explicit guarantee/iu,
        ],
        [
          {
            configuredMetadata: {
              ...configuredMetadata,
              identity: { ...configuredMetadata.identity, headers: {} },
            },
          },
          /known table/iu,
        ],
        [{ schema: { tables: [{ name: 'items', fields: ['title'] }] } }, /selected column/iu],
        [
          {
            schema: {
              tables: [{ name: 'items', fields: ['record_id', 'title', 'title'] }],
            },
          },
          /declared twice/iu,
        ],
        [
          {
            schema: {
              tables: [
                { name: 'items', schema: 'main', fields: ['record_id', 'title'] },
              ],
            },
          },
          /simple table name/iu,
        ],
        [
          {
            schema: {
              tables: [
                { name: 'items', fields: ['record_id', '__proto__'] },
              ],
            },
          },
          /__proto__/iu,
        ],
        [{ resource: 'items; drop table items' }, /simple table name/iu],
        [{ credentials: { token: 'bad\ntoken' } }, /one line/iu],
        [
          { credentials: { token: 'jwt.eyJhIjoicncifQ.signature' } },
          /read-only/iu,
        ],
      ];
      for (const [overrides, pattern] of cases) {
        await expect(invalid(overrides, pattern)).rejects.toBeInstanceOf(
          BrowserProviderFailure,
        );
      }
      // Origin restrictions are repeated at the provider boundary.
      for (const endpoint of [
        'http://10.0.0.5:8080',
        'https://db.example.com/tenant',
        'https://db.example.com?token=secret',
        'https://user:pass@db.example.com',
      ])
        await expect(
          libsqlBrowserProviderFactory.testConnection(
            request(endpoint),
          ),
        ).rejects.toBeInstanceOf(BrowserProviderFailure);
      expect(calls(server)).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('reads exactly one bounded ordered page for Test, without metadata discovery', async () => {
    const server = await startFixtureServer(hranaHandler());
    try {
      await libsqlBrowserProviderFactory.testConnection(request(server.origin));
      expect(calls(server)).toHaveLength(1);
      const [read] = selects(server);
      expect(read?.method).toBe('POST');
      expect(read?.path).toBe('/v3/pipeline');
      expect(read?.headers.authorization).toBe(
        `Bearer ${credentials.token}`,
      );
      const body = JSON.parse(read?.body ?? '{}') as HranaBody;
      expect(body.baton).toBeNull();
      expect(body.requests.map((entry) => entry.type)).toEqual([
        'execute',
        'close',
      ]);
      const sql = body.requests[0]?.stmt?.sql ?? '';
      expect(sql).toContain('FROM "items" AS t');
      expect(sql).toContain('"record_id" AS "__dalgo_key"');
      expect(sql).toContain('"title" AS "title"');
      expect(sql).toContain('ORDER BY t."record_id" ASC NULLS FIRST');
      expect(sql).toMatch(/LIMIT 1$/u);
      expect(body.requests[0]?.stmt?.want_rows).toBe(true);
      // Never metadata discovery, PRAGMA, sqlite_master or a second statement.
      for (const entry of calls(server)) {
        expect(entry.body.toLowerCase()).not.toContain('pragma');
        expect(entry.body.toLowerCase()).not.toContain('sqlite_master');
      }
    } finally {
      await server.close();
    }
  });

  it('maps a bad token and an unreachable server to safe, credential-free failures', async () => {
    for (const status of [401, 403]) {
      const server = await startFixtureServer(hranaHandler({ status }));
      try {
        const error = await libsqlBrowserProviderFactory
          .testConnection(request(server.origin))
          .catch((failure: unknown) => failure);
        expect(error).toBeInstanceOf(BrowserProviderFailure);
        expect((error as BrowserProviderFailure).kind).toBe('auth');
        expect((error as Error).message).not.toContain(credentials.token);
        expect((error as Error).message).not.toMatch(/SECRET_VENDOR/iu);
      } finally {
        await server.close();
      }
    }
    const closed = await libsqlBrowserProviderFactory
      .testConnection(request('http://127.0.0.1:1'))
      .catch((failure: unknown) => failure);
    expect(closed).toBeInstanceOf(BrowserProviderFailure);
    expect((closed as BrowserProviderFailure).kind).toBe('network');
  });

  it('refuses a selected column the relation does not have without echoing the vendor error', async () => {
    const server = await startFixtureServer(hranaHandler({ error: 'SQLITE_ERROR' }));
    try {
      const error = await libsqlBrowserProviderFactory
        .testConnection(request(server.origin))
        .catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(BrowserProviderFailure);
      expect((error as BrowserProviderFailure).kind).toBe('invalid');
      expect((error as Error).message).toMatch(/selected column/iu);
      expect((error as Error).message).not.toMatch(/SECRET_VENDOR|SQLITE/iu);
    } finally {
      await server.close();
    }
  });

  it('connects after one read and serves strict ordered projection with keyset paging', async () => {
    const server = await startFixtureServer(hranaHandler());
    try {
      const candidate = await libsqlBrowserProviderFactory.connect(
        connectRequest(server.origin),
      );
      expect(calls(server)).toHaveLength(1);
      const query = queryWithSignalOf(candidate.executor);
      const first = await query(
        {
          source: { kind: 'collection', name: 'items' },
          filters: [],
          orders: [],
          limit: 2,
        },
        new AbortController().signal,
      );
      expect(first.records.map((record) => record.data)).toEqual([
        { record_id: 1, title: 'One', amount: 0.25, nullable: null },
        { record_id: 2, title: 'Two', amount: 0.5, nullable: 'set' },
      ]);
      // Every non-empty page carries a cursor; only an empty page ends a stream.
      expect(first.nextCursor?.values).toHaveLength(1);
      expect(typeof first.nextCursor?.values[0]).toBe('string');

      const second = await query(
        {
          source: { kind: 'collection', name: 'items' },
          filters: [],
          orders: [],
          limit: 2,
          startAfter: first.nextCursor,
        },
        new AbortController().signal,
      );
      expect(second.records.map((record) => record.data)).toEqual([
        { record_id: 3, title: 'Three', amount: 1, nullable: '' },
      ]);
      expect(second.nextCursor?.values).toHaveLength(1);

      const end = await query(
        {
          source: { kind: 'collection', name: 'items' },
          filters: [],
          orders: [],
          limit: 2,
          startAfter: second.nextCursor,
        },
        new AbortController().signal,
      );
      // The empty page is honest end-of-data and carries no cursor.
      expect(end.records).toEqual([]);
      expect(end.nextCursor).toBeUndefined();

      // The cursor is single-use: replaying the first page's handle is refused
      // before any request.
      const beforeReplay = calls(server).length;
      const replay = query(
        {
          source: { kind: 'collection', name: 'items' },
          filters: [],
          orders: [],
          limit: 2,
          startAfter: first.nextCursor,
        },
        new AbortController().signal,
      );
      await expect(replay).rejects.toThrow();
      expect(calls(server)).toHaveLength(beforeReplay);

      await candidate.dispose?.();
      // After disposal the token is gone: a later query cannot reach the server.
      const afterDispose = calls(server).length;
      await expect(
        query(
          {
            source: { kind: 'collection', name: 'items' },
            filters: [],
            orders: [],
            limit: 2,
          },
          new AbortController().signal,
        ),
      ).rejects.toThrow();
      expect(calls(server)).toHaveLength(afterDispose);
    } finally {
      await server.close();
    }
  });

  it('reads an ordinary saved YAML filter and order over the native identity through the real compiler', async () => {
    const rows: readonly FakeRow[] = [1, 2, 3, 4, 5].map((sequence) => ({
      record_id: int(sequence),
      title: text(`R${sequence}`),
      amount: real(sequence / 2),
      nullable: sequence % 2 === 0 ? nil() : text(`n${sequence}`),
    }));
    const server = await startFixtureServer(hranaRangeHandler(rows));
    try {
      const candidate = await libsqlBrowserProviderFactory.connect(
        connectRequest(server.origin),
      );
      expect(calls(server)).toHaveLength(1);
      const parsed = parseTugQLYaml(
        [
          'from: {name: items}',
          'where: {op: ">=", left: {field: record_id}, right: {value: 2}}',
          'orderBy: [{field: record_id}]',
          'limit: 2',
          '',
        ].join('\n'),
        schema,
        { maxLimit: 1000 },
      );
      // The ordinary saved YAML names the selected identity column; the
      // adapter's own key field must never be written into the person's query.
      expect(parsed.filters).toEqual([
        { field: 'record_id', operator: '>=', value: 2 },
      ]);
      expect(parsed.orders).toEqual([
        { field: 'record_id', direction: 'asc' },
      ]);
      const captured = parsed as BrowserProviderStructuredQuery;
      const snapshot = JSON.stringify(captured);
      try {
        const query = queryWithSignalOf(candidate.executor);
        const first = await query(captured, new AbortController().signal);
        // RED before the vendor-boundary remap: the installed native compiler
        // refuses `record_id` as a field outside its non-key allowlist before
        // any request. GREEN: the real compile runs and the page is the
        // ordered native subset.
        expect(first.records.map((record) => record.data)).toEqual([
          { record_id: 2, title: 'R2', amount: 1, nullable: null },
          { record_id: 3, title: 'R3', amount: 1.5, nullable: 'n3' },
        ]);
        expect(first.nextCursor?.values).toHaveLength(1);
        expect(
          JSON.stringify(captured),
          'the captured query must never be mutated by the vendor remap',
        ).toBe(snapshot);
        const [firstRequest] = selects(server).slice(-1);
        const firstStatement = (
          JSON.parse(firstRequest?.body ?? '{}') as HranaBody
        ).requests[0]?.stmt;
        const firstSql = firstStatement?.sql ?? '';
        // The real SQL addresses the native key column, not a mapped field and
        // not the adapter's internal key symbol.
        expect(firstSql).toContain('WHERE t."record_id" >= ?');
        expect(firstSql).toContain('ORDER BY t."record_id" ASC NULLS FIRST');
        expect(firstSql).not.toContain('__name__');
        expect(firstStatement?.args).toEqual([int(2)]);

        const second = await query(
          Object.freeze({
            ...captured,
            startAfter: first.nextCursor,
          }),
          new AbortController().signal,
        );
        expect(second.records.map((record) => record.data)).toEqual([
          { record_id: 4, title: 'R4', amount: 2, nullable: null },
          { record_id: 5, title: 'R5', amount: 2.5, nullable: 'n5' },
        ]);
        // The opaque cursor handle is forwarded unchanged and continues after
        // the previous page's last native key: no repeat, no loss.
        const [secondRequest] = selects(server).slice(-1);
        const secondStatement = (
          JSON.parse(secondRequest?.body ?? '{}') as HranaBody
        ).requests[0]?.stmt;
        expect(secondStatement?.args).toEqual([int(2), int(3)]);
        expect(
          new Set(
            [...first.records, ...second.records].map(
              (record) => record.data['record_id'],
            ),
          ),
        ).toEqual(new Set([2, 3, 4, 5]));

        const end = await query(
          Object.freeze({
            ...captured,
            startAfter: second.nextCursor,
          }),
          new AbortController().signal,
        );
        expect(end.records).toEqual([]);
        expect(end.nextCursor).toBeUndefined();
      } finally {
        await candidate.dispose?.();
      }
    } finally {
      await server.close();
    }
  });

  it('refuses unsupported query shapes before I/O', async () => {
    const server = await startFixtureServer(hranaHandler());
    try {
      const candidate = await libsqlBrowserProviderFactory.connect(
        connectRequest(server.origin),
      );
      try {
        const query = queryWithSignalOf(candidate.executor);
        const before = calls(server).length;
        const signal = new AbortController().signal;
        for (const unsupported of [
          { source: { kind: 'collection', name: 'other' }, filters: [], orders: [], limit: 2 },
          { source: { kind: 'collection', name: 'items', parent: 'x' }, filters: [], orders: [], limit: 2 },
          { source: { kind: 'collection', name: 'items' }, filters: [], orders: [], limit: 2, offset: 2 },
          {
            source: { kind: 'collection', name: 'items' },
            filters: [],
            orders: [],
            limit: 2,
            projection: ['title'],
          },
          {
            source: { kind: 'collection', name: 'items' },
            filters: [{ field: 'title', operator: 'in', value: ['One'] }],
            orders: [],
            limit: 2,
          },
          { source: { kind: 'collection', name: 'items' }, filters: [], orders: [], limit: 5000 },
        ]) {
          await expect(
            query(unsupported as never, signal),
          ).rejects.toThrow();
        }
        expect(calls(server)).toHaveLength(before);
      } finally {
        await candidate.dispose?.();
      }
    } finally {
      await server.close();
    }
  });

  it('passes the caller’s own abort signal to the adapter and refuses an already-aborted call', async () => {
    const server = await startFixtureServer(hranaHandler());
    try {
      const candidate = await libsqlBrowserProviderFactory.connect(
        connectRequest(server.origin),
      );
      try {
        const query = queryWithSignalOf(candidate.executor);
        const before = calls(server).length;
        const aborted = new AbortController();
        aborted.abort();
        await expect(
          query(
            {
              source: { kind: 'collection', name: 'items' },
              filters: [],
              orders: [],
              limit: 2,
            },
            aborted.signal,
          ),
        ).rejects.toThrow();
        // An aborted caller never issues a request, so no credential is used.
        expect(calls(server)).toHaveLength(before);
      } finally {
        await candidate.dispose?.();
      }
    } finally {
      await server.close();
    }
  });

  it('refuses blob, unsafe integer and duplicate identity pages instead of coercing them', async () => {
    // A BLOB value in a selected column is refused by the adapter.
    const blobServer = await startFixtureServer(() =>
      executeResult([
        [int(1), { type: 'blob', base64: 'AP8Q' }, real(0.25), nil()],
      ]),
    );
    try {
      const error = await libsqlBrowserProviderFactory
        .testConnection(request(blobServer.origin))
        .catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(BrowserProviderFailure);
      expect((error as BrowserProviderFailure).kind).toBe('invalid');
      expect((error as Error).message).toMatch(/BLOB|binary/iu);
    } finally {
      await blobServer.close();
    }

    // An unsafe 64-bit integer value and an unsafe identity are both refused.
    for (const row of [
      [int(1), text('One'), { type: 'integer', value: '9223372036854775807' }, nil()],
      [{ type: 'integer', value: '9007199254740993' }, text('One'), real(1), nil()],
    ] as readonly (readonly Scalar[])[]) {
      const server = await startFixtureServer(() => executeResult([row]));
      try {
        const error = await libsqlBrowserProviderFactory
          .testConnection(request(server.origin))
          .catch((failure: unknown) => failure);
        expect(error).toBeInstanceOf(BrowserProviderFailure);
        expect((error as BrowserProviderFailure).kind).toBe('invalid');
        expect((error as Error).message).toMatch(/64-bit|exactly/iu);
      } finally {
        await server.close();
      }
    }

    // Two rows with the same identity contradict the owner's guarantee. The
    // bounded limit-1 Test row is safe, so the refusal belongs to the query:
    // that is exactly the "a sample cannot prove uniqueness" boundary.
    const duplicate = await startFixtureServer(
      hranaHandler({
        rows: [
          nativeRows[0] as FakeRow,
          { ...(nativeRows[0] as FakeRow), title: text('Duplicate') },
        ],
      }),
    );
    try {
      const candidate = await libsqlBrowserProviderFactory.connect(
        connectRequest(duplicate.origin),
      );
      try {
        const error = await queryWithSignalOf(candidate.executor)(
          {
            source: { kind: 'collection', name: 'items' },
            filters: [],
            orders: [],
            limit: 2,
          },
          new AbortController().signal,
        ).catch((failure: unknown) => failure);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/same identity|duplicate/iu);
      } finally {
        await candidate.dispose?.();
      }
    } finally {
      await duplicate.close();
    }
  });

  it('keeps the exact selected column order and excludes a field that was not selected', async () => {
    const server = await startFixtureServer(() =>
      executeResult([[int(1), text('One'), nil()]], [
        '__dalgo_key',
        'title',
        'nullable',
      ]),
    );
    try {
      await libsqlBrowserProviderFactory.testConnection(
        request(server.origin, {
          schema: {
            tables: [
              {
                name: 'items',
                fields: ['title', 'record_id', 'nullable'],
              },
            ],
          },
        }),
      );
      const [read] = selects(server);
      const sql =
        (JSON.parse(read?.body ?? '{}') as HranaBody).requests[0]?.stmt?.sql ??
        '';
      // The projection follows the person's order after the key alias.
      expect(sql.indexOf('"title" AS "title"')).toBeLessThan(
        sql.indexOf('"nullable" AS "nullable"'),
      );
      expect(sql).not.toContain('"amount"');
      expect(libsqlBrowserProviderInternals.maxQueryLimit).toBe(1000);
    } finally {
      await server.close();
    }
  });
});
