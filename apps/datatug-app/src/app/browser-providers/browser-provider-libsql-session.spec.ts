import { describe, expect, it } from 'vitest';
import { DOCUMENT_ID, Key, UnsupportedError } from '@dalgo/core';
import { BrowserProviderFailure } from '@datatug/browser-provider';
import {
  startFixtureServer,
  type FixtureResponse,
} from './browser-provider-fixture-server';
import {
  LIBSQL_MESSAGES,
  createLibsqlSession,
  libsqlCredentialHeaders,
  libsqlCredentialsOf,
  libsqlNativeQuery,
  libsqlOrigin,
  libsqlTables,
  type LibsqlRelation,
} from './browser-provider-libsql-session';

const relation: LibsqlRelation = {
  table: 'items',
  fields: ['record_id', 'title', 'amount'],
  identity: 'record_id',
  keyType: 'integer',
};

const token = 'reader-token-for-unit-tests';

/** A Hrana v3 pipeline reply carrying no rows; enough for refusal contracts. */
const emptyPipeline = (): FixtureResponse => ({
  body: {
    baton: null,
    results: [
      {
        type: 'ok',
        response: {
          type: 'execute',
          result: {
            cols: [
              { name: '__dalgo_key' },
              { name: 'title' },
              { name: 'amount' },
            ],
            rows: [],
            affected_row_count: 0,
          },
        },
      },
      { type: 'ok', response: { type: 'close' } },
    ],
  },
});

describe('libSQL endpoint and credential contract', () => {
  it('accepts HTTPS origins and only the exact loopback hosts over plain HTTP', () => {
    expect(libsqlOrigin('https://db.example.com')).toBe('https://db.example.com');
    expect(libsqlOrigin('https://db.example.com/')).toBe('https://db.example.com');
    expect(libsqlOrigin('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    expect(libsqlOrigin('http://localhost:8080/')).toBe('http://localhost:8080');
    for (const rejected of [
      'http://192.168.1.10:8080',
      'http://db.example.com',
      'http://127.0.0.1.example.com:8080',
      'https://db.example.com/v3/pipeline',
      'https://db.example.com/tenant',
      'https://db.example.com?token=secret',
      'https://db.example.com#fragment',
      'https://user:pass@db.example.com',
      'ftp://db.example.com',
      'not a url',
      '',
    ])
      expect(
        () => libsqlOrigin(rejected),
        `${rejected} must be refused`,
      ).toThrow(BrowserProviderFailure);
  });

  it('refuses a missing, multi-line or write-capable token before I/O', () => {
    expect(() => libsqlCredentialHeaders(libsqlCredentialsOf({}))).toThrow(
      LIBSQL_MESSAGES.missingToken,
    );
    expect(() =>
      libsqlCredentialHeaders({ token: 'line1\nline2' }),
    ).toThrow(LIBSQL_MESSAGES.invalidToken);
    const payload = (value: Record<string, unknown>): string =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const writeToken = `${payload({ alg: 'EdDSA', typ: 'JWT' })}.${payload({ a: 'rw' })}.sig`;
    expect(() => libsqlCredentialHeaders({ token: writeToken })).toThrow(
      LIBSQL_MESSAGES.writeCapableToken,
    );
    // An explicit read-only permission and an opaque non-JWT token both pass;
    // the server still decides, and the facade stays read-only either way.
    const readToken = `${payload({ alg: 'EdDSA' })}.${payload({ a: 'ro' })}.sig`;
    expect(libsqlCredentialHeaders({ token: readToken })).toEqual({
      authorization: `Bearer ${readToken}`,
    });
    expect(libsqlCredentialHeaders({ token: 'opaque.tokenless' })).toEqual({
      authorization: 'Bearer opaque.tokenless',
    });
  });

  it('maps the selected columns to an explicit native allowlist without the key', () => {
    const tables = libsqlTables(relation);
    const table = tables['items'];
    expect(table).toBeDefined();
    expect(table?.uniqueKey).toBe(true);
    expect(table?.key).toEqual({ column: 'record_id', type: 'integer' });
    // Non-key columns are conservatively nullable: a sample cannot prove NOT NULL.
    expect(Object.keys(table?.columns ?? {})).toEqual(['title', 'amount']);
    expect(table?.columns['title']).toEqual({ column: 'title', nullable: true });
  });
});

describe('libSQL native query remap', () => {
  it('rewrites only the configured identity in filters and orders without mutating the captured query', () => {
    const cursor = Object.freeze({ values: Object.freeze(['opaque-handle']) });
    const query = Object.freeze({
      source: Object.freeze({ kind: 'collection' as const, name: 'items' }),
      filters: Object.freeze([
        Object.freeze({
          field: 'record_id' as const,
          operator: '>=' as const,
          value: 5,
        }),
        Object.freeze({
          field: 'title' as const,
          operator: '==' as const,
          value: 'x',
        }),
      ]),
      orders: Object.freeze([
        Object.freeze({
          field: 'title' as const,
          direction: 'asc' as const,
        }),
        Object.freeze({
          field: 'record_id' as const,
          direction: 'desc' as const,
        }),
      ]),
      limit: 100,
      startAfter: cursor,
    });
    const snapshot = JSON.stringify(query);
    const remapped = libsqlNativeQuery(query, 'record_id');
    // The captured query — including its opaque cursor handle, limit and
    // source — is passed through and never mutated.
    expect(remapped).not.toBe(query);
    expect(remapped.filters).toEqual([
      { field: DOCUMENT_ID, operator: '>=', value: 5 },
      { field: 'title', operator: '==', value: 'x' },
    ]);
    expect(remapped.orders).toEqual([
      { field: 'title', direction: 'asc' },
      { field: DOCUMENT_ID, direction: 'desc' },
    ]);
    expect(remapped.limit).toBe(100);
    expect(remapped.startAfter).toBe(cursor);
    expect(remapped.source).toBe(query.source);
    expect(JSON.stringify(query)).toBe(snapshot);
  });

  it('leaves a query that never names the identity untouched', () => {
    const query = Object.freeze({
      source: Object.freeze({ kind: 'collection' as const, name: 'items' }),
      filters: Object.freeze([
        Object.freeze({
          field: 'title' as const,
          operator: '==' as const,
          value: 'x',
        }),
      ]),
      orders: Object.freeze([]),
      limit: 10,
    });
    expect(libsqlNativeQuery(query, 'record_id')).toBe(query);
  });
});

describe('libSQL memory-only session', () => {
  it('sends the bearer header, then carries no credential after release', async () => {
    const server = await startFixtureServer(() => emptyPipeline());
    try {
      const session = createLibsqlSession({
        endpoint: server.origin,
        credentials: { token },
        relation,
        maxQueryLimit: 1000,
        identityScope: 'unit-scope',
      });
      try {
        await session.database.queryWithSignal(
          {
            source: { kind: 'collection', name: 'items' },
            filters: [],
            orders: [],
            limit: 1,
          },
          new AbortController().signal,
        );
        // happy-dom issues a real CORS preflight; the provider call is the POST.
        const posts = server.requests.filter((entry) => entry.method === 'POST');
        expect(posts).toHaveLength(1);
        expect(posts[0]?.path).toBe('/v3/pipeline');
        expect(posts[0]?.headers.authorization).toBe(`Bearer ${token}`);
        expect(posts[0]?.headers['content-type']).toBe('application/json');
      } finally {
        session.release();
      }
      // The retained header cell is cleared, so a reuse of this adapter cannot
      // send the old token even if a caller kept a reference.
      await expect(
        session.database.queryWithSignal(
          {
            source: { kind: 'collection', name: 'items' },
            filters: [],
            orders: [],
            limit: 1,
          },
          new AbortController().signal,
        ),
      ).rejects.toThrow();
      expect(server.requests.filter((entry) => entry.method === 'POST')).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('refuses every native mutation before any request', async () => {
    const server = await startFixtureServer(() => emptyPipeline());
    try {
      const session = createLibsqlSession({
        endpoint: server.origin,
        credentials: { token },
        relation,
        maxQueryLimit: 1000,
        identityScope: 'unit-scope',
      });
      try {
        const database = session.database;
        const key = new Key('items', 1);
        const mutations = [
          database.set(key, { title: 'x' }),
          database.insert(key, { title: 'x' }),
          database.update(key, {} as never),
          database.delete(key),
          database.runReadwriteTransaction(async () => undefined),
        ];
        for (const mutation of mutations)
          await expect(mutation).rejects.toBeInstanceOf(UnsupportedError);
        expect(server.requests.filter((entry) => entry.method !== 'OPTIONS')).toHaveLength(0);
      } finally {
        session.release();
      }
    } finally {
      await server.close();
    }
  });

  it('exposes the native facade as read-only', async () => {
    // The session never constructs the managed write facade; the adapter it
    // does construct declares itself read-only.
    const server = await startFixtureServer(() => emptyPipeline());
    try {
      const session = createLibsqlSession({
        endpoint: server.origin,
        credentials: { token },
        relation,
        maxQueryLimit: 1000,
        identityScope: 'unit-scope',
      });
      expect(session.database.readOnly).toBe(true);
      session.release();
    } finally {
      await server.close();
    }
  });
});
