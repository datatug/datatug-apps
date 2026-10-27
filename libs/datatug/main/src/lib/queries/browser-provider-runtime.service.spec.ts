import { describe, expect, it } from 'vitest';
import { BrowserProviderRuntimeRegistry } from './browser-provider-runtime.service';
import {
  normalizeBrowserProviderProfile,
  type BrowserProviderProfileDefinition,
  type BrowserProviderScope,
} from './browser-provider-profile';
import type { BrowserProviderQueryExecutor } from './browser-provider-contract';

const profileDefinition = (
  overrides: Partial<BrowserProviderProfileDefinition> = {},
): BrowserProviderProfileDefinition => ({
  id: 'browser-provider-33333333-3333-3333-3333-333333333333',
  providerId: 'meilisearch',
  endpoint: 'https://search.example.test',
  resource: 'products',
  schema: { tables: [{ name: 'products', fields: ['id', 'title'] }] },
  ...overrides,
});

const scope = (overrides: Partial<BrowserProviderScope> = {}): BrowserProviderScope => ({
  principal: 'alice',
  projectRef: { storeId: 'github.com', projectId: 'acme/datatug' },
  environment: 'dev',
  ...overrides,
});

const executor = (): BrowserProviderQueryExecutor => ({
  queryWithSignal: async () => ({
    records: [{ key: { collection: 'products', id: '1' } as never, exists: true, data: { id: 1, title: 'One' } }],
  }),
} as unknown as BrowserProviderQueryExecutor);

describe('browser provider runtime registry', () => {
  it('resolves a live runtime only inside its principal, project and environment', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const { selectionId } = registry.register({ scope: scope(), profile, executor: executor() });

    expect(registry.candidates(scope())).toEqual([{ selectionId, title: 'meilisearch · products' }]);
    expect(registry.resolve(selectionId, scope())?.profile.id).toBe(profile.id);
    for (const other of [
      scope({ principal: 'bob' }),
      scope({ environment: 'prod' }),
      scope({ projectRef: { storeId: 'github.com', projectId: 'other/datatug' } }),
    ]) {
      expect(registry.candidates(other)).toEqual([]);
      expect(registry.resolve(selectionId, other)).toBeUndefined();
    }
  });

  it('disposes a runtime so later lookups fail', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const handle = registry.register({ scope: scope(), profile, executor: executor() });
    const revision = registry.revision();
    await handle.dispose();
    expect(registry.revision()).toBe(revision + 1);
    expect(registry.resolve(handle.selectionId, scope())).toBeUndefined();
    expect(registry.candidates(scope())).toEqual([]);
    await handle.dispose();
    expect(registry.revision()).toBe(revision + 1);
  });

  it('owns the shared adapter and disposes it exactly once on removal', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const dispose = vi.fn(async () => undefined);
    const shared = { ...executor(), dispose } as BrowserProviderQueryExecutor;
    const handle = registry.register({ scope: scope(), profile, executor: shared });
    expect(registry.resolve(handle.selectionId, scope())?.executor).toBe(shared);
    // Lookups and queries do not own teardown; only removing the runtime does.
    expect(dispose).not.toHaveBeenCalled();
    const first = handle.dispose();
    const second = handle.dispose();
    await Promise.all([first, second]);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(registry.resolve(handle.selectionId, scope())).toBeUndefined();
  });

  it('keeps every adapter published by an updated runtime for one removal', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const firstDispose = vi.fn(async () => undefined);
    const secondDispose = vi.fn(async () => undefined);
    const handle = registry.register({
      scope: scope(),
      profile,
      executor: { ...executor(), dispose: firstDispose } as BrowserProviderQueryExecutor,
    });
    handle.update({
      scope: scope(),
      profile,
      executor: { ...executor(), dispose: secondDispose } as BrowserProviderQueryExecutor,
    });
    expect(registry.resolve(handle.selectionId, scope())?.executor.dispose).toBe(secondDispose);
    await handle.dispose();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(secondDispose).toHaveBeenCalledTimes(1);
  });

  it('refuses to move an existing runtime to another scope', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const handle = registry.register({ scope: scope(), profile, executor: executor() });
    expect(() => handle.update({
      scope: scope({ principal: 'bob' }),
      profile,
      executor: executor(),
    })).toThrow(/cannot move to another principal/u);
    expect(registry.resolve(handle.selectionId, scope())).toBeDefined();
    expect(registry.resolve(handle.selectionId, scope({ principal: 'bob' }))).toBeUndefined();
  });

  it('tightens rather than widens adapter-declared browser budgets', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const handle = registry.register({
      scope: scope(),
      profile,
      executor: executor(),
      capabilities: { maxRows: 10, maxPages: 2, maxBytes: 1024, maxLimit: 5, pagination: 'cursor' },
    });
    expect(registry.resolve(handle.selectionId, scope())?.capabilities).toEqual({
      maxRows: 10,
      maxPages: 2,
      maxBytes: 1024,
      maxLimit: 5,
      pagination: 'cursor',
    });
  });

  it('rejects a registration whose profile or scope is invalid', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    expect(() => registry.register({
      scope: scope({ principal: '' }),
      profile: normalizeBrowserProviderProfile(profileDefinition()),
      executor: executor(),
    })).toThrow(/signed-in principal/u);
    expect(() => registry.register({
      scope: scope(),
      profile: { ...normalizeBrowserProviderProfile(profileDefinition()), providerId: 'Bad Provider' },
      executor: executor(),
    })).toThrow(/Invalid browser provider identity/u);
  });
});
