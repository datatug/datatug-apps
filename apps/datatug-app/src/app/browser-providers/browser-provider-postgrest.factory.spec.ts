import { describe, expect, it } from 'vitest';
import { BrowserProviderFailure } from '@datatug/browser-provider';
import {
  postgrestBrowserProviderFactory,
  postgrestBrowserProviderInternals,
} from './browser-provider-postgrest.factory';
import {
  base64Url,
  startFixtureServer,
  type FixtureRequest,
  type FixtureResponse,
} from './browser-provider-fixture-server';
import {
  discoveryOf,
  queryWithSignalOf,
} from './browser-provider-test-utils';

const PRIMARY_KEY = 'Note:\n This is a Primary Key.<pk/>';

function openApi(): Record<string, unknown> {
  return {
    swagger: '2.0',
    info: { title: 'PostgREST API', version: '12.2' },
    paths: {
      '/orders': { get: {} },
      '/composite': { get: {} },
      '/no_id': { get: {} },
      '/missing_fields': { get: {} },
      '/write_only': { post: {} },
    },
    definitions: {
      orders: {
        required: ['id', 'title', 'amount'],
        properties: {
          id: { type: 'integer', format: 'integer', description: PRIMARY_KEY },
          title: { type: 'string' },
          amount: { type: 'number', format: 'double precision' },
          nullable: { type: 'string' },
        },
      },
      composite: {
        required: ['a', 'b'],
        properties: {
          a: { type: 'integer', description: PRIMARY_KEY },
          b: { type: 'integer', description: PRIMARY_KEY },
          id: { type: 'integer' },
        },
      },
      no_id: {
        properties: {
          title: { type: 'string' },
        },
      },
      write_only: {
        properties: {
          id: { type: 'integer', description: PRIMARY_KEY },
        },
      },
    },
  };
}

function postgrestHandler(options: {
  readonly rows?: readonly Record<string, unknown>[] | string;
  readonly unauthorized?: boolean;
  readonly metadata?: Record<string, unknown>;
} = {}): (request: FixtureRequest) => FixtureResponse | undefined {
  return (request) => {
    const url = new URL(request.path, 'http://fixture');
    if (options.unauthorized)
      return {
        status: 401,
        body: { message: 'SECRET_VENDOR_BODY https://fixture' },
      };
    if (
      (url.pathname === '/rest/v1' || url.pathname === '/rest/v1/') &&
      request.method === 'GET'
    )
      return { body: options.metadata ?? openApi() };
    if (url.pathname === '/rest/v1/orders' && request.method === 'GET')
      return {
        body: options.rows ?? [
          { id: 7, title: 'Seven', amount: 1.5, nullable: null, extra: 'not selected' },
          { id: 8, title: 'Eight', amount: 2.25, nullable: 'set', extra: 'not selected' },
        ],
      };
    return undefined;
  };
}

const credentials = {
  apiKey: 'sb_publishable_test_key',
  bearer: 'user-access-token',
};

const request = (
  endpoint: string,
  signal: AbortSignal = new AbortController().signal,
) => ({ endpoint, credentials, signal });

const schema = {
  tables: [{ name: 'orders', fields: ['id', 'title', 'amount', 'nullable'] }],
};

describe('PostgREST production factory', () => {
  it('recognises an elevated JWT role without retaining it', () => {
    const token = `header.${base64Url(JSON.stringify({ role: 'service_role' }))}.signature`;
    expect(postgrestBrowserProviderInternals.elevatedRole(token)).toBe('service_role');
    expect(
      postgrestBrowserProviderInternals.elevatedRole(
        `header.${base64Url(JSON.stringify({ role: 'authenticated' }))}.signature`,
      ),
    ).toBeUndefined();
    expect(postgrestBrowserProviderInternals.elevatedRole('opaque-key')).toBeUndefined();
  });

  it('refuses a service-role key before any provider I/O', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      const serviceRole = `header.${base64Url(JSON.stringify({ role: 'service_role' }))}.signature`;
      await expect(
        postgrestBrowserProviderFactory.testConnection({
          endpoint: `${server.origin}/rest/v1`,
          credentials: { apiKey: serviceRole, bearer: 'user-token' },
          signal: new AbortController().signal,
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          error.kind === 'invalid' &&
          /service-role/iu.test(error.message),
      );
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('tests the real adapter with publishable-key and bearer headers', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      await postgrestBrowserProviderFactory.testConnection(
        request(`${server.origin}/rest/v1`),
      );
      const discovery = server.requests.find(
        (entry) =>
          entry.method === 'GET' &&
          (entry.path === '/rest/v1' || entry.path === '/rest/v1/'),
      );
      expect(discovery?.headers['apikey']).toBe('sb_publishable_test_key');
      expect(discovery?.headers['authorization']).toBe('Bearer user-access-token');
    } finally {
      await server.close();
    }
  });

  it('surfaces a safe auth failure without the vendor body or URL', async () => {
    const server = await startFixtureServer(postgrestHandler({ unauthorized: true }));
    try {
      const endpoint = `${server.origin}/rest/v1`;
      await expect(
        postgrestBrowserProviderFactory.testConnection(request(endpoint)),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          error.kind === 'auth' &&
          !error.message.includes('SECRET_VENDOR_BODY') &&
          !error.message.includes(server.origin),
      );
    } finally {
      await server.close();
    }
  });

  it('discovers only declared, readable, uniquely identifiable relations', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      const resources = await discoveryOf(postgrestBrowserProviderFactory)(
        request(`${server.origin}/rest/v1`),
      );
      expect(resources.map((resource) => resource.resource)).toEqual(['orders']);
      expect(resources[0]?.label).toContain('declared primary key');
      expect(resources[0]?.schema.tables).toEqual([
        { name: 'orders', fields: ['id', 'title', 'amount', 'nullable'] },
      ]);
      const discovery = server.requests.find(
        (entry) =>
          entry.method === 'GET' &&
          (entry.path === '/rest/v1' || entry.path === '/rest/v1/'),
      );
      expect(discovery?.headers['accept']).toContain('application/openapi+json');
    } finally {
      await server.close();
    }
  });

  it('never reports unavailable metadata as an empty database', async () => {
    const server = await startFixtureServer(
      postgrestHandler({ metadata: { swagger: '2.0', paths: {} } }),
    );
    try {
      await expect(
        discoveryOf(postgrestBrowserProviderFactory)(
          request(`${server.origin}/rest/v1`),
        ),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          /not evidence that the database is empty/u.test(error.message),
      );
    } finally {
      await server.close();
    }
  });

  it('connects through the real adapter, restores the key-owned id column and drops unselected fields', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      const candidate = await postgrestBrowserProviderFactory.connect({
        ...request(`${server.origin}/rest/v1`),
        resource: 'orders',
        schema,
      });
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
      const query = server.requests.find(
        (entry) =>
          entry.method === 'GET' &&
          entry.path.startsWith('/rest/v1/orders'),
      );
      expect(query?.headers['apikey']).toBe('sb_publishable_test_key');
      expect(query?.headers['authorization']).toBe('Bearer user-access-token');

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
      const afterDispose = server.requests
        .filter(
          (entry) =>
            entry.method === 'GET' &&
            entry.path.startsWith('/rest/v1/orders'),
        )
        .at(-1);
      expect(afterDispose?.headers['apikey']).toBeUndefined();
      expect(afterDispose?.headers['authorization']).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it('refuses a composite-primary-key relation rather than silently losing row identity', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      await expect(
        postgrestBrowserProviderFactory.connect({
          ...request(`${server.origin}/rest/v1`),
          resource: 'composite',
          schema: {
            tables: [{ name: 'composite', fields: ['id', 'a', 'b'] }],
          },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
    } finally {
      await server.close();
    }
  });

  it('refuses a selected column the server does not declare', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      await expect(
        postgrestBrowserProviderFactory.connect({
          ...request(`${server.origin}/rest/v1`),
          resource: 'orders',
          schema: {
            tables: [{ name: 'orders', fields: ['id', 'title', 'invented'] }],
          },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
    } finally {
      await server.close();
    }
  });

  it('propagates an unsafe-precision response instead of an empty success', async () => {
    const server = await startFixtureServer(
      postgrestHandler({
        rows: '[{"id":1,"title":"Unsafe","huge":9007199254740993}]',
      }),
    );
    try {
      const candidate = await postgrestBrowserProviderFactory.connect({
        ...request(`${server.origin}/rest/v1`),
        resource: 'orders',
        schema,
      });
      await expect(
        queryWithSignalOf(candidate.executor)(
          {
            source: { kind: 'collection', name: 'orders' },
            filters: [],
            orders: [],
            limit: 25,
          },
          new AbortController().signal,
        ),
      ).rejects.toBeInstanceOf(Error);
    } finally {
      await server.close();
    }
  });

  it('respects an already-aborted discovery before any provider I/O', async () => {
    const server = await startFixtureServer(postgrestHandler());
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(
        discoveryOf(postgrestBrowserProviderFactory)({
          endpoint: `${server.origin}/rest/v1`,
          credentials,
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('turns an unreachable or CORS-refused browser request into an honest safe failure', async () => {
    const server = await startFixtureServer(postgrestHandler());
    const endpoint = `${server.origin}/rest/v1`;
    await server.close();
    await expect(
      postgrestBrowserProviderFactory.testConnection(request(endpoint)),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BrowserProviderFailure &&
        error.kind === 'network' &&
        /CORS/u.test(error.message),
    );
  });
});
