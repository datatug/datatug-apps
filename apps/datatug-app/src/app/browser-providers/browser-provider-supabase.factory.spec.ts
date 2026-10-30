import { describe, expect, it } from 'vitest';
import {
  BrowserProviderFailure,
  type BrowserProviderConnectionRequest,
} from '@datatug/browser-provider';
import {
  supabaseBrowserProviderFactory,
  supabaseBrowserProviderInternals,
} from './browser-provider-supabase.factory';
import {
  base64Url,
  startFixtureServer,
  type FixtureRequest,
  type FixtureResponse,
} from './browser-provider-fixture-server';
import { queryWithSignalOf } from './browser-provider-test-utils';

const credentials = {
  apiKey: 'sb_publishable_test_key',
  bearer: 'user-access-token',
};

const schema = {
  tables: [{ name: 'orders', fields: ['id', 'title', 'amount', 'nullable'] }],
};

const configuredMetadata = {
  kind: 'postgrest-known-relation' as const,
  identity: {
    column: 'id',
    unique: true as const,
    nonNull: true as const,
    source: 'user-guarantee' as const,
  },
};

const configuredRequest = (
  endpoint: string,
  overrides: Record<string, unknown> = {},
): BrowserProviderConnectionRequest =>
  ({
    endpoint,
    credentials,
    signal: new AbortController().signal,
    resource: 'orders',
    schema,
    configuredMetadata,
    ...overrides,
  }) as unknown as BrowserProviderConnectionRequest;

const rows = [
  { id: 7, title: 'Seven', amount: 1.5, nullable: null },
  { id: 8, title: 'Eight', amount: 2.25, nullable: 'set' },
];

function supabaseHandler(options: {
  readonly rows?: readonly Record<string, unknown>[] | string;
  readonly status?: number;
} = {}): (request: FixtureRequest) => FixtureResponse | undefined {
  return (request) => {
    const url = new URL(request.path, 'http://fixture');
    if (url.pathname === '/rest/v1/orders' && request.method === 'GET') {
      if (options.status !== undefined)
        return {
          status: options.status,
          body: { message: 'SECRET_VENDOR_BODY https://fixture' },
        };
      // Behave like PostgREST: honour the requested order and row limit so the
      // adapter's own over-delivery guard is not exercised by a bad fixture.
      const order = url.searchParams.get('order')?.split('.')[0];
      const direction = url.searchParams.get('order')?.split('.')[1];
      const limit = Number(url.searchParams.get('limit') ?? '1000');
      const source = options.rows ?? rows;
      if (typeof source === 'string') return { body: source };
      const ordered = order
        ? [...source].sort((left, right) => {
            const compared = String(left[order]).localeCompare(
              String(right[order]),
              'en',
              { numeric: true },
            );
            return direction === 'desc' ? -compared : compared;
          })
        : [...source];
      return { body: ordered.slice(0, Math.max(limit, 0)) };
    }
    // The API root deliberately 404s: any OpenAPI/discovery/admin request is
    // observable as a failure and as a non-relation path in `requests`.
    return undefined;
  };
}

const gets = (server: { readonly requests: readonly FixtureRequest[] }) =>
  server.requests.filter((entry) => entry.method === 'GET');

/** Real browser CORS preflights are allowed; every other request is not. */
const nonPreflight = (server: { readonly requests: readonly FixtureRequest[] }) =>
  server.requests.filter((entry) => entry.method !== 'OPTIONS');

const expectNoRequests = (server: {
  readonly requests: readonly FixtureRequest[];
}) => expect(server.requests).toHaveLength(0);

describe('configured Supabase production factory', () => {
  it('declares configured metadata and offers no discovery action or call', () => {
    expect(supabaseBrowserProviderFactory.id).toBe('supabase');
    expect(supabaseBrowserProviderFactory.configuredMetadata).toBe(
      'postgrest-known-relation',
    );
    expect(supabaseBrowserProviderFactory.discovery).toBeUndefined();
    expect(supabaseBrowserProviderFactory.discover).toBeUndefined();
    expect(supabaseBrowserProviderFactory.summary.length).toBeLessThanOrEqual(300);
  });

  it('refuses missing or malformed configuration before any provider I/O', async () => {
    const server = await startFixtureServer(supabaseHandler());
    try {
      // Fixture startup itself must never probe the provider.
      expectNoRequests(server);
      const endpoint = `${server.origin}/rest/v1`;
      const invalid = (overrides: Record<string, unknown>) => {
        const attempt = supabaseBrowserProviderFactory.testConnection(
          configuredRequest(endpoint, overrides),
        );
        // Check the zero-request invariant as soon as this case rejects, so a
        // later case can never mask a request made by an earlier one.
        return attempt.catch((error: unknown) => {
          expectNoRequests(server);
          throw error;
        });
      };

      await expect(invalid({ configuredMetadata: undefined })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          error.kind === 'invalid' &&
          /known table|guarantee/iu.test(error.message),
      );
      await expect(
        invalid({
          configuredMetadata: { ...configuredMetadata, kind: 'discovered' },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      await expect(
        invalid({
          configuredMetadata: {
            ...configuredMetadata,
            identity: { ...configuredMetadata.identity, source: 'discovered' },
          },
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          /owner/iu.test(error.message),
      );
      await expect(
        invalid({
          configuredMetadata: {
            ...configuredMetadata,
            identity: { ...configuredMetadata.identity, unique: 'yes' },
          },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      await expect(
        invalid({
          configuredMetadata: {
            kind: 'postgrest-known-relation',
            identity: { ...configuredMetadata.identity, column: 'order-id' },
          },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      await expect(
        invalid({ configuredMetadata: configuredMetadata, resource: 'order-items' }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      await expect(
        invalid({
          schema: {
            tables: [
              { name: 'orders', fields: ['id', 'title'] },
              { name: 'archive', fields: ['id'] },
            ],
          },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      await expect(
        invalid({ schema: { tables: [{ name: 'orders', fields: ['title'] }] } }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          /identity/iu.test(error.message),
      );
      await expect(
        invalid({
          schema: { tables: [{ name: 'orders', fields: ['id', 'order-id'] }] },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      await expect(
        invalid({
          configuredMetadata: {
            ...configuredMetadata,
            options: { schema: 'private' },
          },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });

      // No request of ANY method (including CORS OPTIONS) reached the fixture.
      expectNoRequests(server);
    } finally {
      await server.close();
    }
  });

  it('refuses sb_secret_ and elevated service-role keys in either field before I/O', async () => {
    const serviceRole = `header.${base64Url(JSON.stringify({ role: 'service_role' }))}.signature`;
    for (const input of [
      { apiKey: 'sb_secret_synthetic', bearer: 'user-token' },
      { apiKey: 'sb_publishable_test_key', bearer: 'sb_secret_synthetic' },
      { apiKey: serviceRole, bearer: 'user-token' },
    ]) {
      // Each rejected key case owns a fresh fixture, whose startup does no probe.
      const server = await startFixtureServer(supabaseHandler());
      try {
        expectNoRequests(server);
        await expect(
          supabaseBrowserProviderFactory.testConnection({
            ...configuredRequest(`${server.origin}/rest/v1`),
            credentials: input,
          }),
        ).rejects.toSatisfy(
          (error: unknown) =>
            error instanceof BrowserProviderFailure && error.kind === 'invalid',
        );
        // No request of ANY method (including CORS OPTIONS) reached the fixture.
        expectNoRequests(server);
      } finally {
        await server.close();
      }
    }
  });

  it('tests one known relation with one bounded ordered read and no OpenAPI call', async () => {
    const server = await startFixtureServer(supabaseHandler());
    try {
      await supabaseBrowserProviderFactory.testConnection(
        configuredRequest(`${server.origin}/rest/v1`),
      );
      expect(gets(server)).toHaveLength(1);
      const [request] = gets(server);
      expect(request?.path.startsWith('/rest/v1/orders?')).toBe(true);
      const url = new URL(request?.path ?? '/', 'http://fixture');
      expect(url.searchParams.get('select')).toBe('*');
      expect(url.searchParams.get('order')).toBe('id.asc');
      expect(url.searchParams.get('limit')).toBe('1');
      // Never the API root/OpenAPI document, an admin endpoint or a scan.
      expect(
        server.requests.filter(
          (entry) => entry.path === '/rest/v1' || entry.path === '/rest/v1/',
        ),
      ).toHaveLength(0);
      // A real CORS preflight may be present, but every other request must be
      // the one bounded relation GET: no other method and no other path.
      expect(nonPreflight(server)).toHaveLength(1);
      expect(nonPreflight(server)).toEqual([
        expect.objectContaining({
          method: 'GET',
          path: expect.stringMatching(/^\/rest\/v1\/orders\?/u),
        }),
      ]);
      expect(request?.headers['apikey']).toBe('sb_publishable_test_key');
      expect(request?.headers['authorization']).toBe('Bearer user-access-token');
    } finally {
      await server.close();
    }
  });

  it('treats an empty access result as success and never claims the table is empty', async () => {
    const server = await startFixtureServer(supabaseHandler({ rows: [] }));
    try {
      await expect(
        supabaseBrowserProviderFactory.testConnection(
          configuredRequest(`${server.origin}/rest/v1`),
        ),
      ).resolves.toBeUndefined();
      expect(gets(server)).toHaveLength(1);
      expect(supabaseBrowserProviderInternals.safeMessages).not.toHaveProperty(
        'empty',
      );
    } finally {
      await server.close();
    }
  });

  it('fails Test and direct Connect when a visible row omits a selected non-identity column', async () => {
    const server = await startFixtureServer(
      supabaseHandler({ rows: [{ id: 7, amount: 1.5, nullable: null }] }),
    );
    try {
      const endpoint = `${server.origin}/rest/v1`;
      // `title` is selected but the nonempty row does not carry it: the same
      // bounded read is validated, so Test cannot report success.
      await expect(
        supabaseBrowserProviderFactory.testConnection(
          configuredRequest(endpoint),
        ),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          error.kind === 'invalid' &&
          /cannot use|selected column/iu.test(error.message),
      );
      expect(nonPreflight(server)).toHaveLength(1);

      // Direct Connect validates its own read the same way and creates nothing.
      await expect(
        supabaseBrowserProviderFactory.connect(configuredRequest(endpoint)),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure && error.kind === 'invalid',
      );
      expect(nonPreflight(server)).toHaveLength(2);
      expect(
        nonPreflight(server).every(
          (entry) =>
            entry.method === 'GET' &&
            entry.path.startsWith('/rest/v1/orders?'),
        ),
      ).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('accepts a visible selected NULL and restores the key-owned identity', async () => {
    const server = await startFixtureServer(
      supabaseHandler({
        rows: [{ id: 9, title: null, amount: null, nullable: null }],
      }),
    );
    try {
      const endpoint = `${server.origin}/rest/v1`;
      await expect(
        supabaseBrowserProviderFactory.testConnection(
          configuredRequest(endpoint),
        ),
      ).resolves.toBeUndefined();

      const candidate = await supabaseBrowserProviderFactory.connect(
        configuredRequest(endpoint),
      );
      const page = await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'orders' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      // NULL is present and stays a NULL; the identity comes from record.key.id.
      expect(page.records[0]?.data).toEqual({
        id: 9,
        title: null,
        amount: null,
        nullable: null,
      });
      await candidate.dispose?.();
    } finally {
      await server.close();
    }
  });

  it('refuses a schema or database qualifier on the configured table before any request', async () => {
    const server = await startFixtureServer(supabaseHandler());
    try {
      expectNoRequests(server);
      const endpoint = `${server.origin}/rest/v1`;
      for (const qualified of [
        { name: 'orders', schema: 'private', fields: ['id', 'title'] },
        { name: 'orders', database: 'analytics', fields: ['id', 'title'] },
      ]) {
        const request = configuredRequest(endpoint, {
          schema: { tables: [qualified] },
        });
        for (const call of [
          () => supabaseBrowserProviderFactory.testConnection(request),
          () => supabaseBrowserProviderFactory.connect(request),
        ]) {
          await expect(call()).rejects.toSatisfy(
            (error: unknown) =>
              error instanceof BrowserProviderFailure &&
              error.kind === 'invalid' &&
              /default PostgREST profile|schema or database|qualifier/iu.test(
                error.message,
              ),
          );
          expectNoRequests(server);
        }
      }
      expectNoRequests(server);
    } finally {
      await server.close();
    }
  });

  it('refuses oversized or duplicate selected columns in direct Test and Connect before I/O', async () => {
    const server = await startFixtureServer(supabaseHandler());
    try {
      expectNoRequests(server);
      const endpoint = `${server.origin}/rest/v1`;
      const oversized = [
        'id',
        ...Array.from({ length: 256 }, (_, index) => `c${index}`),
      ];
      for (const fields of [oversized, ['id', 'title', 'title']]) {
        const request = configuredRequest(endpoint, {
          schema: { tables: [{ name: 'orders', fields }] },
        });
        for (const call of [
          () => supabaseBrowserProviderFactory.testConnection(request),
          () => supabaseBrowserProviderFactory.connect(request),
        ]) {
          await expect(call()).rejects.toSatisfy(
            (error: unknown) =>
              error instanceof BrowserProviderFailure &&
              error.kind === 'invalid' &&
              /at most 256|declared twice|duplicate/iu.test(error.message),
          );
          expectNoRequests(server);
        }
      }
      expectNoRequests(server);
    } finally {
      await server.close();
    }
  });

  it('maps 401, 403, 404, 400 and unreachable failures to safe messages', async () => {
    for (const [status, pattern] of [
      [401, /HTTP 401/u],
      [403, /HTTP 403|not allowed to read the configured table/iu],
      [404, /HTTP 404|does not expose the configured table/iu],
      [400, /HTTP 400|rejected the configured table/iu],
    ] as const) {
      const server = await startFixtureServer(supabaseHandler({ status }));
      try {
        await expect(
          supabaseBrowserProviderFactory.testConnection(
            configuredRequest(`${server.origin}/rest/v1`),
          ),
        ).rejects.toSatisfy(
          (error: unknown) =>
            error instanceof BrowserProviderFailure &&
            pattern.test(error.message) &&
            !error.message.includes('SECRET_VENDOR_BODY') &&
            !error.message.includes(server.origin),
        );
      } finally {
        await server.close();
      }
    }

    const server = await startFixtureServer(supabaseHandler());
    const endpoint = `${server.origin}/rest/v1`;
    await server.close();
    await expect(
      supabaseBrowserProviderFactory.testConnection(
        configuredRequest(endpoint),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BrowserProviderFailure &&
        error.kind === 'network' &&
        /CORS/u.test(error.message),
    );
  });

  it('refuses a NULL or unsafe response identity instead of rounding or dropping the row', async () => {
    // The unsafe token is raw JSON text so the test file itself never carries a
    // JavaScript number literal that has already lost precision.
    for (const body of [
      [{ id: null, title: 'Null identity' }],
      '[{"id":9007199254740993,"title":"Unsafe identity"}]',
    ] as const) {
      const server = await startFixtureServer(supabaseHandler({ rows: body }));
      try {
        await expect(
          supabaseBrowserProviderFactory.testConnection(
            configuredRequest(`${server.origin}/rest/v1`),
          ),
        ).rejects.toSatisfy(
          (error: unknown) =>
            error instanceof BrowserProviderFailure &&
            // A NULL identity reaches the adapter's row check (invalid); an
            // unsafe numeric token is refused before parsing and surfaces via
            // the adapter's redacted read failure. Both must fail safely.
            (error.kind === 'invalid' || error.kind === 'network') &&
            /identity|precision|round-trip|losslessly/iu.test(error.message),
        );
      } finally {
        await server.close();
      }
    }
  });

  it('connects through a repeated bounded read, restores key-owned identity and clears headers on dispose', async () => {
    const server = await startFixtureServer(supabaseHandler());
    try {
      const candidate = await supabaseBrowserProviderFactory.connect(
        configuredRequest(`${server.origin}/rest/v1`),
      );
      // Connect itself repeats the same known-relation access.
      expect(gets(server)).toHaveLength(1);
      const page = await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'orders' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      expect(page.records.map((record) => record.data)).toEqual([
        { id: 7, title: 'Seven', amount: 1.5, nullable: null },
        { id: 8, title: 'Eight', amount: 2.25, nullable: 'set' },
      ]);
      expect(gets(server)).toHaveLength(2);
      expect(
        gets(server).every((entry) =>
          entry.path.startsWith('/rest/v1/orders?'),
        ),
      ).toBe(true);
      // Only the relation GET (plus an optional real CORS preflight) may exist.
      expect(nonPreflight(server)).toHaveLength(2);
      expect(
        nonPreflight(server).every(
          (entry) =>
            entry.method === 'GET' &&
            entry.path.startsWith('/rest/v1/orders?'),
        ),
      ).toBe(true);

      await candidate.dispose?.();
      await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'orders' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      const afterDispose = gets(server).at(-1);
      expect(afterDispose?.headers['apikey']).toBeUndefined();
      expect(afterDispose?.headers['authorization']).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it('fails a missing selected column while preserving own NULL and native JSON', async () => {
    const server = await startFixtureServer(
      supabaseHandler({
        rows: [
          {
            id: 7,
            amount: 1.5,
            nullable: null,
            payload: { type: 'number', value: 7, nested: { ok: true } },
          },
        ],
      }),
    );
    try {
      const candidate = await supabaseBrowserProviderFactory.connect(
        configuredRequest(`${server.origin}/rest/v1`, {
          schema: {
            tables: [
              { name: 'orders', fields: ['id', 'amount', 'nullable', 'payload'] },
            ],
          },
        }),
      );
      const page = await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'orders' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      expect(page.records[0]?.data).toEqual({
        id: 7,
        amount: 1.5,
        nullable: null,
        payload: '{"type":"number","value":7,"nested":{"ok":true}}',
      });
      expect(
        (page.records[0]?.data as Record<string, unknown>)['payload'],
      ).not.toBe(7);
      await candidate.dispose?.();

      const missing = await supabaseBrowserProviderFactory
        .connect(configuredRequest(`${server.origin}/rest/v1`))
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      // `title` is selected but the visible row does not carry it: a configured
      // SQL relation must fail its own Connect read instead of fabricating a
      // NULL (and instead of only failing a later executor query).
      expect(missing).toBeInstanceOf(BrowserProviderFailure);
      expect((missing as BrowserProviderFailure).kind).toBe('invalid');
    } finally {
      await server.close();
    }
  });

  it('uses a fresh non-secret identity scope per session without leaking credentials into cursors', async () => {
    const server = await startFixtureServer(supabaseHandler());
    try {
      const cursors: string[] = [];
      for (let attempt = 0; attempt < 2; attempt++) {
        const candidate = await supabaseBrowserProviderFactory.connect(
          configuredRequest(`${server.origin}/rest/v1`),
        );
        const page = await queryWithSignalOf(candidate.executor)(
          {
            source: { kind: 'collection', name: 'orders' },
            filters: [],
            orders: [],
            limit: 25,
          },
          new AbortController().signal,
        );
        const cursor = page.nextCursor?.values[0];
        expect(typeof cursor).toBe('string');
        cursors.push(String(cursor));
        await candidate.dispose?.();
      }
      expect(cursors[0]).not.toBe(cursors[1]);
      for (const cursor of cursors) {
        expect(cursor).not.toContain('sb_publishable_test_key');
        expect(cursor).not.toContain('user-access-token');
      }
    } finally {
      await server.close();
    }
  });
});
