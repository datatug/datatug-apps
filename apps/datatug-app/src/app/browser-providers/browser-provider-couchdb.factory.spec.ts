import { describe, expect, it } from 'vitest';
import { BrowserProviderFailure } from '@datatug/browser-provider';
import {
  couchDbBrowserProviderFactory,
  couchDbBrowserProviderInternals,
} from './browser-provider-couchdb.factory';
import {
  startFixtureServer,
  type FixtureRequest,
  type FixtureResponse,
} from './browser-provider-fixture-server';
import {
  discoveryOf,
  queryWithSignalOf,
} from './browser-provider-test-utils';

const DATABASE_INFO = {
  db_name: 'app',
  doc_count: 2,
  doc_del_count: 0,
  update_seq: '9-test',
  compact_running: false,
  sizes: { active: 1, external: 1, file: 1 },
};

const INDEXES = {
  total_rows: 3,
  indexes: [
    {
      ddoc: '_design/status-id',
      name: 'status-id-index',
      type: 'json',
      def: {
        fields: [
          { field: 'status', dir: 'asc' },
          { field: '_id', dir: 'asc' },
        ],
      },
    },
    {
      ddoc: null,
      name: '_all_docs',
      type: 'special',
      def: { fields: [{ field: '_id', dir: 'asc' }] },
    },
    {
      ddoc: '_design/partial',
      name: 'partial-index',
      type: 'json',
      def: {
        fields: [
          { field: 'status', dir: 'asc' },
          { field: '_id', dir: 'asc' },
        ],
        partial_filter_selector: { status: 'open' },
      },
    },
  ],
};

const SAMPLE_ROWS = {
  total_rows: 2,
  offset: 0,
  rows: [
    {
      id: 'a',
      doc: { _id: 'a', _rev: '1-a', title: 'Alpha', status: 'open', nullable: null },
    },
    {
      id: 'b',
      doc: { _id: 'b', _rev: '1-b', title: 'Beta', status: 'closed', nullable: 'set' },
    },
  ],
};

const DOCUMENTS = [
  { _id: 'a', _rev: '1-a', title: 'Alpha', status: 'open', extra: 'not selected' },
  { _id: 'b', _rev: '1-b', title: 'Beta', status: 'closed', extra: 'not selected' },
];

function couchHandler(options: {
  readonly documents?: readonly Record<string, unknown>[];
  readonly unauthorized?: boolean;
} = {}): (request: FixtureRequest) => FixtureResponse | undefined {
  return (request) => {
    const url = new URL(request.path, 'http://fixture');
    if (options.unauthorized)
      return {
        status: 401,
        body: { error: 'unauthorized', reason: 'SECRET_VENDOR_BODY https://fixture' },
      };
    if (request.method === 'GET' && url.pathname === '/app')
      return { body: DATABASE_INFO };
    if (request.method === 'GET' && url.pathname === '/app/_index')
      return { body: INDEXES };
    if (request.method === 'GET' && url.pathname === '/app/_all_docs')
      return { body: SAMPLE_ROWS };
    if (request.method === 'POST' && url.pathname === '/app/_find')
      return { body: { docs: options.documents ?? DOCUMENTS } };
    return undefined;
  };
}

const credentials = {
  username: 'reader',
  password: 'password',
};

const request = (
  endpoint: string,
  signal: AbortSignal = new AbortController().signal,
) => ({ endpoint, credentials, signal });

describe('CouchDB production factory', () => {
  it('maps the address to exactly one database name', () => {
    expect(couchDbBrowserProviderInternals.couchDatabaseName('https://host/app')).toBe('app');
    expect(() => couchDbBrowserProviderInternals.couchDatabaseName('https://host')).toThrow(
      BrowserProviderFailure,
    );
    expect(() => couchDbBrowserProviderInternals.couchDatabaseName('https://host/_utils')).toThrow(
      BrowserProviderFailure,
    );
    expect(() =>
      couchDbBrowserProviderInternals.couchDatabaseName('https://host/app/extra'),
    ).toThrow(BrowserProviderFailure);
  });

  it('admits only complete, non-partial JSON indexes ending in _id', () => {
    const discovery = { status: 'available' as const, total: 3, indexes: INDEXES.indexes.map((index) => ({
      ddoc: index.ddoc,
      name: index.name,
      type: index.type,
      fields: index.def.fields.map((field) => ({
        field: field.field,
        direction: field.dir as 'asc' | 'desc' | null,
      })),
      partial: index.ddoc === '_design/partial',
      partitioned: null,
    })) };
    const permitted = couchDbBrowserProviderInternals.couchPermittedIndexes(discovery);
    expect(permitted).toEqual([
      {
        ddoc: '_design/status-id',
        name: 'status-id-index',
        fields: [
          { field: 'status', direction: 'asc' },
          { field: '_id', direction: 'asc' },
        ],
      },
    ]);
  });

  it('tests the real adapter against a loopback database with Basic auth', async () => {
    const server = await startFixtureServer(couchHandler());
    try {
      await couchDbBrowserProviderFactory.testConnection(
        request(`${server.origin}/app`),
      );
      const info = server.requests.find(
        (entry) => entry.method === 'GET' && entry.path === '/app',
      );
      expect(info?.headers['authorization']).toBe(
        `Basic ${Buffer.from('reader:password').toString('base64')}`,
      );
    } finally {
      await server.close();
    }
  });

  it('surfaces a safe auth failure without the vendor body, URL or credentials', async () => {
    const server = await startFixtureServer(couchHandler({ unauthorized: true }));
    try {
      const endpoint = `${server.origin}/app`;
      await expect(
        couchDbBrowserProviderFactory.testConnection(request(endpoint)),
      ).rejects.toMatchObject({ name: 'BrowserProviderFailure', kind: 'auth' });
      await expect(
        couchDbBrowserProviderFactory.testConnection(request(endpoint)),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof BrowserProviderFailure &&
          !error.message.includes('SECRET_VENDOR_BODY') &&
          !error.message.includes(server.origin),
      );
    } finally {
      await server.close();
    }
  });

  it('discovers one configured collection with clearly sampled fields and never lists other databases', async () => {
    const server = await startFixtureServer(couchHandler());
    try {
      const resources = await discoveryOf(couchDbBrowserProviderFactory)(
        request(`${server.origin}/app`),
      );
      expect(resources).toHaveLength(1);
      expect(resources[0]?.resource).toBe('app');
      expect(resources[0]?.label).toContain('fields sampled from 2 documents');
      expect(resources[0]?.schema.tables).toEqual([
        {
          name: 'app',
          fields: ['_id', '_rev', 'nullable', 'status', 'title'],
        },
      ]);
      expect(server.requests.some((entry) => entry.path.includes('_all_dbs'))).toBe(false);
      expect(
        server.requests.some((entry) => entry.path.startsWith('/app/_all_docs?include_docs=true&limit=20')),
      ).toBe(true);
      expect(server.requests.some((entry) => entry.path === '/app/_index')).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('connects with described indexes, keeps native _id and drops unselected fields', async () => {
    const server = await startFixtureServer(couchHandler());
    try {
      const candidate = await couchDbBrowserProviderFactory.connect({
        ...request(`${server.origin}/app`),
        resource: 'app',
        schema: {
          tables: [{ name: 'app', fields: ['_id', 'title', 'status'] }],
        },
      });
      const page = await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'app' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      expect(page.records.map((record) => record.data)).toEqual([
        { _id: 'a', title: 'Alpha', status: 'open' },
        { _id: 'b', title: 'Beta', status: 'closed' },
      ]);
      const find = server.requests
        .filter((entry) => entry.method === 'POST')
        .at(-1);
      expect(find?.body).not.toContain('fields');
      expect(find?.headers['authorization']).toContain('Basic ');

      await candidate.dispose?.();
      await candidate.dispose?.();
      await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'app' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      const afterDispose = server.requests
        .filter((entry) => entry.method === 'POST')
        .at(-1);
      expect(afterDispose?.headers['authorization']).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it('renders CouchDB JSON object and array values as JSON text, not a typed scalar', async () => {
    const server = await startFixtureServer(
      couchHandler({
        documents: [
          {
            _id: 'a',
            title: 'Alpha',
            payload: { type: 'number', value: 7, nested: { ok: true } },
            tags: ['x', 'y'],
          },
        ],
      }),
    );
    try {
      const candidate = await couchDbBrowserProviderFactory.connect({
        ...request(`${server.origin}/app`),
        resource: 'app',
        schema: {
          tables: [{ name: 'app', fields: ['_id', 'payload', 'tags'] }],
        },
      });
      const page = await queryWithSignalOf(candidate.executor)(
        {
          source: { kind: 'collection', name: 'app' },
          filters: [],
          orders: [],
          limit: 25,
        },
        new AbortController().signal,
      );
      expect(page.records[0]?.data).toEqual({
        _id: 'a',
        payload: '{"type":"number","value":7,"nested":{"ok":true}}',
        tags: '["x","y"]',
      });
      await candidate.dispose?.();
    } finally {
      await server.close();
    }
  });

  it('refuses a collection without _id instead of producing rows with no identity', async () => {
    const server = await startFixtureServer(couchHandler());
    try {
      await expect(
        couchDbBrowserProviderFactory.connect({
          ...request(`${server.origin}/app`),
          resource: 'app',
          schema: { tables: [{ name: 'app', fields: ['title'] }] },
        }),
      ).rejects.toMatchObject({ kind: 'invalid' });
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('respects an already-aborted connect before any provider I/O', async () => {
    const server = await startFixtureServer(couchHandler());
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(
        couchDbBrowserProviderFactory.connect({
          endpoint: `${server.origin}/app`,
          credentials,
          resource: 'app',
          schema: { tables: [{ name: 'app', fields: ['_id', 'title'] }] },
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(server.requests).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  it('turns an unreachable or CORS-refused browser request into an honest safe failure', async () => {
    const server = await startFixtureServer(couchHandler());
    const endpoint = `${server.origin}/app`;
    await server.close();
    await expect(
      couchDbBrowserProviderFactory.testConnection(request(endpoint)),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BrowserProviderFailure &&
        error.kind === 'network' &&
        /CORS/u.test(error.message),
    );
  });
});
