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
});
