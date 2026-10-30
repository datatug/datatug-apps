import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DeviceBrowserProviderProfiles,
  type StoredBrowserProviderProfile,
} from './browser-provider-profiles';
import {
  browserProviderScopeKey,
  normalizeBrowserProviderProfile,
  type BrowserProviderProfileDefinition,
  type BrowserProviderScope,
} from './browser-provider-profile';
import { BrowserProviderRuntimeRegistry } from './browser-provider-runtime.service';

const profileDefinition = (
  overrides: Partial<BrowserProviderProfileDefinition> = {},
): BrowserProviderProfileDefinition => ({
  id: 'browser-provider-22222222-2222-2222-2222-222222222222',
  providerId: 'couchdb',
  endpoint: 'https://couch.example.test',
  resource: 'orders',
  schema: { tables: [{ name: 'orders', fields: ['id', 'total'] }] },
  ...overrides,
});

const scope = (overrides: Partial<BrowserProviderScope> = {}): BrowserProviderScope => ({
  principal: 'alice',
  projectRef: { storeId: 'github.com', projectId: 'acme/datatug' },
  environment: 'dev',
  ...overrides,
});

const configuredMetadata = Object.freeze({
  kind: 'postgrest-known-relation' as const,
  identity: Object.freeze({
    column: 'id',
    unique: true as const,
    nonNull: true as const,
    source: 'user-guarantee' as const,
  }),
});

const configuredDefinition = (
  overrides: Partial<BrowserProviderProfileDefinition> = {},
): BrowserProviderProfileDefinition =>
  profileDefinition({
    id: 'browser-provider-33333333-3333-3333-3333-333333333333',
    providerId: 'supabase',
    endpoint: 'https://project.supabase.co/rest/v1',
    resource: 'orders',
    schema: {
      tables: [{ name: 'orders', fields: ['id', 'title', 'amount'] }],
    },
    configuredMetadata,
    ...overrides,
  });

describe('device-local browser provider profiles', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  it('reopens a saved profile under the same scope without credentials or an executor', async () => {
    const store = new DeviceBrowserProviderProfiles();
    const saved = await store.save(scope(), profileDefinition(), 0);
    expect(saved.revision).toBe(1);
    expect(saved.profile.endpoint).toBe('https://couch.example.test/');

    const reopened = await new DeviceBrowserProviderProfiles().read(scope(), profileDefinition().id);
    expect(reopened.profile).toEqual(saved.profile);
    expect(reopened.profile).not.toHaveProperty('token');
    expect(reopened.profile).not.toHaveProperty('executor');
    // A fresh registry has no runtime: closing the page loses memory-only credentials.
    const registry = new BrowserProviderRuntimeRegistry();
    expect(registry.candidates(scope())).toEqual([]);
    expect(registry.resolve('provider-runtime-previous-page', scope())).toBeUndefined();
  });

  it('isolates profiles by principal, project, environment and project revision', async () => {
    const store = new DeviceBrowserProviderProfiles();
    await store.save(scope(), profileDefinition(), 0);
    expect(await store.list(scope())).toHaveLength(1);
    for (const other of [
      scope({ principal: 'bob' }),
      scope({ environment: 'prod' }),
      scope({ projectRef: { storeId: 'github.com', projectId: 'other/datatug' } }),
      scope({ projectRef: { storeId: 'github.com', projectId: 'acme/datatug', branch: 'release' } }),
    ]) {
      expect(await store.list(other)).toEqual([]);
      await expect(store.read(other, profileDefinition().id)).rejects.toThrow('unavailable');
    }
    expect(browserProviderScopeKey(scope())).not.toBe(
      browserProviderScopeKey(scope({ principal: 'bob' })),
    );
  });

  it('keeps the creation instant and refuses a stale revision', async () => {
    const store = new DeviceBrowserProviderProfiles();
    const created = await store.save(scope(), {
      ...profileDefinition(),
      createdAt: '1990-01-01T00:00:00Z',
    } as BrowserProviderProfileDefinition, 0);
    expect(created.profile.createdAt).not.toBe('1990-01-01T00:00:00Z');
    expect(Number.isFinite(Date.parse(created.profile.createdAt))).toBe(true);
    const edited = await store.save(scope(), { ...profileDefinition(), resource: 'orders/2026' }, 1);
    expect(edited.profile.createdAt).toBe(created.profile.createdAt);
    expect(edited.revision).toBe(2);
    await expect(
      store.save(scope(), profileDefinition(), 1),
    ).rejects.toThrow('changed in another tab');
  });

  it('rejects credential-bearing endpoints and unknown secret fields', async () => {
    const store = new DeviceBrowserProviderProfiles();
    await expect(store.save(scope(), profileDefinition({
      endpoint: 'https://user:password@couch.example.test',
    }), 0)).rejects.toThrow(/must not contain user information/u);
    await expect(store.save(scope(), profileDefinition({
      endpoint: 'https://couch.example.test/?token=secret',
    }), 0)).rejects.toThrow(/query or fragment secrets/u);
    await expect(store.save(scope(), profileDefinition({
      endpoint: 'http://couch.example.test',
    }), 0)).rejects.toThrow(/HTTPS/u);
    await expect(store.save(scope(), profileDefinition({
      ...(profileDefinition() as unknown as Record<string, unknown>),
      token: 'secret',
    } as unknown as BrowserProviderProfileDefinition), 0)).rejects.toThrow(/cannot store credentials/u);
    await expect(store.save(scope(), profileDefinition({
      providerId: 'Bad Provider',
    }), 0)).rejects.toThrow(/Invalid browser provider identity/u);
  });

  it('validates the allowlisted schema before persisting', () => {
    expect(() => normalizeBrowserProviderProfile(profileDefinition({
      schema: { tables: [] },
    }))).toThrow(/allowlisted tables/u);
    expect(() => normalizeBrowserProviderProfile(profileDefinition({
      schema: { tables: [{ name: 'orders', fields: [] }] },
    }))).toThrow(/1 to 256 fields/u);
    expect(() => normalizeBrowserProviderProfile(profileDefinition({
      schema: { tables: [{ name: 'orders', fields: ['id', 'id'] }] },
    }))).toThrow(/declared twice/u);
  });

  it('removes a profile only at its current revision', async () => {
    const store = new DeviceBrowserProviderProfiles();
    const saved = await store.save(scope(), profileDefinition(), 0);
    await expect(
      store.remove(scope(), saved.profile.id, saved.revision + 1),
    ).rejects.toThrow('changed in another tab');
    await store.remove(scope(), saved.profile.id, saved.revision);
    expect(await store.list(scope())).toEqual([]);
  });

  it('keeps stored records free of memory-only credentials', async () => {
    const store = new DeviceBrowserProviderProfiles();
    const saved: StoredBrowserProviderProfile = await store.save(scope(), profileDefinition(), 0);
    expect(JSON.stringify(saved)).not.toMatch(/token|password|credential|authorization/iu);
  });

  it('round-trips the configured identity contract through IndexedDB and a runtime binding', async () => {
    const store = new DeviceBrowserProviderProfiles();
    const saved = await store.save(scope(), configuredDefinition(), 0);
    expect(saved.revision).toBe(1);
    expect(saved.profile.configuredMetadata).toEqual(configuredMetadata);
    expect(saved.profile.schema).toEqual({
      tables: [{ name: 'orders', fields: ['id', 'title', 'amount'] }],
    });

    // A different storage instance (as after a page reload) reads the same
    // bytes rather than a shallow in-memory copy.
    const reopened = await new DeviceBrowserProviderProfiles().read(
      scope(),
      saved.profile.id,
    );
    expect(reopened).toEqual(saved);
    expect(reopened.profile.createdAt).toBe(saved.profile.createdAt);
    expect(JSON.stringify(reopened)).not.toMatch(
      /apiKey|bearer|access-token|session-secret|authorization/iu,
    );

    const registry = new BrowserProviderRuntimeRegistry();
    const handle = registry.register({
      scope: scope(),
      profile: reopened.profile,
      executor: { queryWithSignal: async () => ({ records: [] }) },
    });
    expect(
      registry.resolve(handle.selectionId, scope())?.profile.configuredMetadata,
    ).toEqual(configuredMetadata);
    await handle.dispose();
  });

  it('strictly validates the nested configured identity contract', () => {
    const invalid = (
      overrides: Partial<BrowserProviderProfileDefinition>,
      pattern: RegExp,
    ) =>
      expect(() =>
        normalizeBrowserProviderProfile(configuredDefinition(overrides)),
      ).toThrow(pattern);

    invalid({ configuredMetadata: undefined }, /requires one known table/iu);
    invalid(
      {
        configuredMetadata: {
          kind: 'postgrest-known-relation',
          identity: { ...configuredMetadata.identity },
          options: { schema: 'private' },
        } as never,
      },
      /unknown settings/iu,
    );
    invalid(
      {
        configuredMetadata: {
          kind: 'postgrest-known-relation',
          identity: {
            ...configuredMetadata.identity,
            headers: { authorization: 'secret' },
          },
        } as never,
      },
      /identity cannot store unknown settings/iu,
    );
    invalid(
      { configuredMetadata: [configuredMetadata] as never },
      /metadata is invalid/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...configuredMetadata,
          kind: 'discovered',
        } as never,
      },
      /kind is invalid/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...configuredMetadata,
          identity: { ...configuredMetadata.identity, source: 'discovered' },
        } as never,
      },
      /owner guarantee/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...configuredMetadata,
          identity: { ...configuredMetadata.identity, unique: false },
        } as never,
      },
      /UNIQUE and NOT NULL/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...configuredMetadata,
          identity: { ...configuredMetadata.identity, nonNull: 'yes' },
        } as never,
      },
      /UNIQUE and NOT NULL/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...configuredMetadata,
          identity: { ...configuredMetadata.identity, column: 'order-id' },
        },
      },
      /simple column name/iu,
    );
    invalid(
      {
        schema: { tables: [{ name: 'orders', fields: ['title', 'amount'] }] },
      },
      /Select the identity column/iu,
    );
    invalid(
      {
        schema: {
          tables: [
            { name: 'orders', fields: ['id'] },
            { name: 'archive', fields: ['id'] },
          ],
        },
      },
      /exactly one known table/iu,
    );
    invalid(
      {
        schema: { tables: [{ name: 'archive', fields: ['id'] }] },
      },
      /must match the selected resource/iu,
    );
    invalid(
      { resource: 'order-items' },
      /must match the selected resource|simple table name/iu,
    );
    invalid(
      { schema: { tables: [{ name: 'orders', fields: ['id', 'order-id'] }] } },
      /simple column names/iu,
    );
    expect(() =>
      normalizeBrowserProviderProfile(
        configuredDefinition({ providerId: 'postgrest' }),
      ),
    ).toThrow(/not supported by this browser provider/iu);
  });

  it('refuses schema or database qualifiers for a configured profile without losing them for legacy providers', async () => {
    for (const qualifier of [
      { schema: 'private' },
      { database: 'analytics' },
    ] as const) {
      const definition = configuredDefinition({
        schema: {
          tables: [{ name: 'orders', fields: ['id', 'title'], ...qualifier }],
        },
      });
      // The qualified table is refused rather than silently reduced to the
      // default PostgREST table that the browser cannot actually address.
      expect(() => normalizeBrowserProviderProfile(definition)).toThrow(
        /default profile|schema or database|qualifier/iu,
      );
      const store = new DeviceBrowserProviderProfiles();
      await expect(store.save(scope(), definition, 0)).rejects.toThrow(
        /default profile|schema or database|qualifier/iu,
      );
      expect(await store.list(scope())).toEqual([]);
    }

    // A metadata-discovering provider keeps its qualifiers unchanged.
    const legacy = normalizeBrowserProviderProfile(
      profileDefinition({
        providerId: 'postgrest',
        schema: {
          tables: [
            {
              name: 'orders',
              schema: 'public',
              database: 'analytics',
              fields: ['id', 'total'],
            },
          ],
        },
      }),
    );
    expect(legacy.schema.tables[0]).toMatchObject({
      schema: 'public',
      database: 'analytics',
    });
  });

  it('refuses to bind a qualified configured profile into a runtime and keeps a legacy qualifier', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const normalized = normalizeBrowserProviderProfile(configuredDefinition());
    const qualified = {
      ...normalized,
      schema: {
        tables: [{ name: 'orders', schema: 'private', fields: ['id', 'title'] }],
      },
    };
    expect(() =>
      registry.register({
        scope: scope(),
        profile: qualified,
        executor: { queryWithSignal: async () => ({ records: [] }) },
      }),
    ).toThrow(/default profile|schema or database|qualifier/iu);
    expect(registry.candidates(scope())).toEqual([]);

    const legacy = normalizeBrowserProviderProfile(
      profileDefinition({
        providerId: 'postgrest',
        schema: {
          tables: [{ name: 'orders', schema: 'public', fields: ['id', 'total'] }],
        },
      }),
    );
    const handle = registry.register({
      scope: scope(),
      profile: legacy,
      executor: { queryWithSignal: async () => ({ records: [] }) },
    });
    expect(
      registry.resolve(handle.selectionId, scope())?.profile.schema.tables[0]
        ?.schema,
    ).toBe('public');
    await handle.dispose();
  });

  it('keeps legacy metadata-discovered profiles compatible', () => {
    const normalized = normalizeBrowserProviderProfile(profileDefinition());
    expect(normalized.configuredMetadata).toBeUndefined();
    expect(() =>
      normalizeBrowserProviderProfile(
        profileDefinition({ configuredMetadata }),
      ),
    ).toThrow(/not supported by this browser provider/iu);
  });

  it('stores a native libSQL identity with its owner-declared storage class', async () => {
    const nativeMetadata = Object.freeze({
      kind: 'libsql-known-relation' as const,
      identity: Object.freeze({
        column: 'record_id',
        type: 'integer' as const,
        unique: true as const,
        nonNull: true as const,
        source: 'user-guarantee' as const,
      }),
    });
    const definition = configuredDefinition({
      providerId: 'libsql',
      endpoint: 'http://127.0.0.1:8080',
      resource: 'items',
      schema: {
        tables: [{ name: 'items', fields: ['record_id', 'title', 'amount'] }],
      },
      configuredMetadata: nativeMetadata,
    });
    const normalized = normalizeBrowserProviderProfile(definition);
    expect(normalized.configuredMetadata).toEqual(nativeMetadata);
    expect(normalized.endpoint).toBe('http://127.0.0.1:8080/');
    // The exact selected order survives normalization.
    expect(normalized.schema.tables[0]?.fields).toEqual([
      'record_id',
      'title',
      'amount',
    ]);

    const store = new DeviceBrowserProviderProfiles();
    const saved = await store.save(scope(), definition, 0);
    expect(saved.profile.configuredMetadata).toEqual(nativeMetadata);
    expect(saved.profile.providerId).toBe('libsql');

    const invalid = (overrides: Partial<BrowserProviderProfileDefinition>, pattern: RegExp) =>
      expect(() =>
        normalizeBrowserProviderProfile({ ...definition, ...overrides }),
      ).toThrow(pattern);

    invalid({ configuredMetadata: undefined }, /known table/iu);
    // A foreign configured kind is refused, not reinterpreted.
    invalid(
      { configuredMetadata: configuredMetadata as never },
      /kind is invalid/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...nativeMetadata,
          identity: { ...nativeMetadata.identity, type: 'boolean' },
        } as never,
      },
      /text, integer or real/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...nativeMetadata,
          identity: { ...nativeMetadata.identity, type: undefined },
        } as never,
      },
      /text, integer or real/iu,
    );
    invalid(
      {
        configuredMetadata: {
          ...nativeMetadata,
          identity: { ...nativeMetadata.identity, headers: {} },
        } as never,
      },
      /unknown settings/iu,
    );
    // PostgREST's kind has no storage class, and a libSQL kind is refused for
    // a provider that does not declare it.
    expect(() =>
      normalizeBrowserProviderProfile(
        configuredDefinition({
          configuredMetadata: {
            ...configuredMetadata,
            identity: { ...configuredMetadata.identity, type: 'integer' },
          } as never,
        }),
      ),
    ).toThrow(/unknown settings/iu);
    expect(() =>
      normalizeBrowserProviderProfile(
        configuredDefinition({ configuredMetadata: nativeMetadata as never }),
      ),
    ).toThrow(/kind is invalid/iu);
  });
});
